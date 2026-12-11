/**
 * Who may see what through the MCP server.
 *
 * A user's AI connection has its own per-area settings (ai_scopes). For family members
 * the user manages (their own linked member, plus anyone they are a guardian of) those
 * settings apply directly. For everyone else, the AI gets the lower of the user's own
 * setting and what that member's managers shared with this user (ai_shares).
 */

export const BUCKETS = ['emergency', 'profile', 'records', 'vitals', 'schedule', 'documents'] as const;
export type Bucket = (typeof BUCKETS)[number];

/** Areas the AI can only ever read. */
export const READ_ONLY_BUCKETS: ReadonlySet<Bucket> = new Set(['emergency', 'documents']);

export type Access = 'read' | 'write';
/** 0 = none, 1 = read, 2 = write. */
export type Level = 0 | 1 | 2;

export const LEVEL: Record<Access, Level> = { read: 1, write: 2 };

export function isBucket(v: unknown): v is Bucket {
  return typeof v === 'string' && (BUCKETS as readonly string[]).includes(v);
}

/**
 * Validates a `{ bucket: 'read' | 'write' | 'none' }` map from a request body.
 * Read-only areas are capped at read. Returns null when the shape is wrong.
 */
export function parseScopeMap(value: unknown): Partial<Record<Bucket, Access>> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Partial<Record<Bucket, Access>> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (!isBucket(k)) return null;
    if (v === 'none' || v === null || v === undefined) continue;
    if (v !== 'read' && v !== 'write') return null;
    out[k] = READ_ONLY_BUCKETS.has(k) ? 'read' : v;
  }
  return out;
}

export interface MemberRef {
  id: string;
  name: string;
}

export interface Principal {
  userId: string;
  email: string;
  /** Client label for the activity log: OAuth client name or token label. */
  client: string;
  ownMemberId: string | null;
  own: Partial<Record<Bucket, Level>>;
  /** Members whose own-level access applies (linked member + guardianships). */
  managed: Set<string>;
  /** memberId → bucket → level shared with this user. */
  shares: Map<string, Partial<Record<Bucket, Level>>>;
  members: MemberRef[];
}

/** Why a principal could not be loaded, for the MCP error message. */
export type PrincipalError = 'no_user' | 'ai_disabled' | 'not_set_up';

export async function loadPrincipal(
  db: D1Database,
  userId: string,
  client: string,
): Promise<Principal | PrincipalError> {
  const user = await db
    .prepare('SELECT id, email, family_member_id, ai_enabled, ai_setup_at FROM users WHERE id = ?')
    .bind(userId)
    .first<{ id: string; email: string; family_member_id: string | null; ai_enabled: number; ai_setup_at: string | null }>();
  if (!user) return 'no_user';
  if (!user.ai_enabled) return 'ai_disabled';
  if (!user.ai_setup_at) return 'not_set_up';

  const [scopes, guardianOf, shares, members] = await db.batch([
    db.prepare('SELECT bucket, access FROM ai_scopes WHERE user_id = ?').bind(userId),
    db.prepare('SELECT family_member_id FROM member_guardians WHERE user_id = ?').bind(userId),
    db.prepare('SELECT family_member_id, bucket, access FROM ai_shares WHERE grantee_user_id = ?').bind(userId),
    db.prepare('SELECT id, name FROM family_members ORDER BY name COLLATE NOCASE'),
  ]);

  const own: Partial<Record<Bucket, Level>> = {};
  for (const r of scopes.results as { bucket: string; access: Access }[]) {
    if (isBucket(r.bucket)) own[r.bucket] = LEVEL[r.access] ?? 0;
  }
  const managed = new Set<string>((guardianOf.results as { family_member_id: string }[]).map((r) => r.family_member_id));
  if (user.family_member_id) managed.add(user.family_member_id);

  const shareMap = new Map<string, Partial<Record<Bucket, Level>>>();
  for (const r of shares.results as { family_member_id: string; bucket: string; access: Access }[]) {
    if (!isBucket(r.bucket)) continue;
    const m = shareMap.get(r.family_member_id) ?? {};
    m[r.bucket] = LEVEL[r.access] ?? 0;
    shareMap.set(r.family_member_id, m);
  }

  return {
    userId: user.id,
    email: user.email,
    client,
    ownMemberId: user.family_member_id,
    own,
    managed,
    shares: shareMap,
    members: members.results as unknown as MemberRef[],
  };
}

/** Effective level for one member and area. */
export function levelFor(p: Principal, memberId: string, bucket: Bucket): Level {
  const own = p.own[bucket] ?? 0;
  if (p.managed.has(memberId)) return own;
  const shared = p.shares.get(memberId)?.[bucket] ?? 0;
  return Math.min(own, shared) as Level;
}

/**
 * The emergency card is readable with the emergency area, or with both profile and
 * records (it is a subset of those two).
 */
export function canReadEmergency(p: Principal, memberId: string): boolean {
  return (
    levelFor(p, memberId, 'emergency') >= 1 ||
    (levelFor(p, memberId, 'profile') >= 1 && levelFor(p, memberId, 'records') >= 1)
  );
}

/** Every area this principal can reach for a member, with its level. */
export function accessSummary(p: Principal, memberId: string): Partial<Record<Bucket, Access>> {
  const out: Partial<Record<Bucket, Access>> = {};
  for (const b of BUCKETS) {
    const l = b === 'emergency' ? (canReadEmergency(p, memberId) ? 1 : 0) : levelFor(p, memberId, b);
    if (l === 2) out[b] = 'write';
    else if (l === 1) out[b] = 'read';
  }
  return out;
}

/** Members the AI can see anything about. */
export function visibleMembers(p: Principal): MemberRef[] {
  return p.members.filter((m) => Object.keys(accessSummary(p, m.id)).length > 0);
}

/** Members the user manages, for the sharing settings. */
export async function managedMemberIds(db: D1Database, userId: string): Promise<Set<string>> {
  const [linked, guardianOf] = await db.batch([
    db.prepare('SELECT family_member_id FROM users WHERE id = ? AND family_member_id IS NOT NULL').bind(userId),
    db.prepare('SELECT family_member_id FROM member_guardians WHERE user_id = ?').bind(userId),
  ]);
  return new Set(
    [...linked.results, ...guardianOf.results].map((r) => (r as { family_member_id: string }).family_member_id),
  );
}

import { Hono } from 'hono';
import type { Ctx } from '../types';
import { nowIso, uuid } from '../db';
import { BUCKETS, managedMemberIds, parseScopeMap, type Access, type Bucket } from '../ai/access';
import { mcpUrl, mintAiToken, oauthHelpers } from '../ai/oauth';

// The signed-in user's AI settings: what their own AI connection may do, their
// connections and tokens, and what other family members' AI may see about the people
// they manage. Mounted under `secured`, so sessionAuth has run.
const app = new Hono<Ctx>();

const MAX_TOKENS = 10;

async function userAi(db: D1Database, userId: string) {
  return db
    .prepare('SELECT ai_enabled, ai_setup_at, family_member_id FROM users WHERE id = ?')
    .bind(userId)
    .first<{ ai_enabled: number; ai_setup_at: string | null; family_member_id: string | null }>();
}

type ScopeMap = Partial<Record<Bucket, Access>>;

function toMap(rows: { bucket: string; access: Access }[]): ScopeMap {
  const out: ScopeMap = {};
  for (const r of rows) if ((BUCKETS as readonly string[]).includes(r.bucket)) out[r.bucket as Bucket] = r.access;
  return out;
}

app.get('/', async (c) => {
  const userId = c.get('userId');
  const db = c.env.DB;
  const me = await userAi(db, userId);
  const managed = [...(await managedMemberIds(db, userId))];
  const placeholders = managed.map(() => '?').join(',') || "''";

  const [scopes, tokens, members, others, shares, activity, aboutMine] = await db.batch([
    db.prepare('SELECT bucket, access FROM ai_scopes WHERE user_id = ?').bind(userId),
    db.prepare('SELECT id, label, hint, created_at, last_used_at FROM ai_tokens WHERE user_id = ? ORDER BY created_at DESC').bind(userId),
    db.prepare(`SELECT id, name, color FROM family_members WHERE id IN (${placeholders}) ORDER BY name COLLATE NOCASE`).bind(...managed),
    db.prepare(
      `SELECT u.id, u.email, u.ai_enabled, fm.name AS name, fm.color AS color
         FROM users u LEFT JOIN family_members fm ON fm.id = u.family_member_id
        WHERE u.id != ? ORDER BY COALESCE(fm.name, u.email) COLLATE NOCASE`,
    ).bind(userId),
    db.prepare(`SELECT family_member_id, grantee_user_id, bucket, access FROM ai_shares WHERE family_member_id IN (${placeholders})`).bind(...managed),
    db.prepare(
      `SELECT a.id, a.client, a.tool, a.access, a.ok, a.created_at, fm.name AS member_name
         FROM ai_activity a LEFT JOIN family_members fm ON fm.id = a.family_member_id
        WHERE a.user_id = ? ORDER BY a.created_at DESC LIMIT 30`,
    ).bind(userId),
    db.prepare(
      `SELECT a.id, a.tool, a.access, a.created_at, fm.name AS member_name, COALESCE(ofm.name, u.email) AS by_name
         FROM ai_activity a
         JOIN users u ON u.id = a.user_id
         LEFT JOIN family_members ofm ON ofm.id = u.family_member_id
         LEFT JOIN family_members fm ON fm.id = a.family_member_id
        WHERE a.user_id != ? AND a.ok = 1 AND a.family_member_id IN (${placeholders})
        ORDER BY a.created_at DESC LIMIT 30`,
    ).bind(userId, ...managed),
  ]);

  const shareRows = shares.results as { family_member_id: string; grantee_user_id: string; bucket: string; access: Access }[];
  const managedOut = (members.results as { id: string; name: string; color: string | null }[]).map((m) => {
    const byGrantee: Record<string, ScopeMap> = {};
    // Shares to the user themselves are moot once they manage the member (own settings apply).
    for (const s of shareRows.filter((r) => r.family_member_id === m.id && r.grantee_user_id !== userId)) {
      (byGrantee[s.grantee_user_id] ??= {})[s.bucket as Bucket] = s.access;
    }
    return { ...m, is_you: m.id === me?.family_member_id, shares: byGrantee };
  });

  let connections: { id: string; client: string; created_at: string }[] = [];
  if (me?.ai_enabled) {
    try {
      const grants = await oauthHelpers(c.env).listUserGrants(userId);
      connections = grants.items.map((g) => ({
        id: g.id,
        client: (g.metadata?.clientName as string) || g.clientId,
        created_at: new Date(g.createdAt * 1000).toISOString(),
      }));
    } catch (e) {
      console.error('listUserGrants failed', e);
    }
  }

  return c.json({
    enabled: !!me?.ai_enabled,
    setup_at: me?.ai_setup_at ?? null,
    mcp_url: mcpUrl(c.env),
    scopes: toMap(scopes.results as { bucket: string; access: Access }[]),
    tokens: tokens.results,
    connections,
    managed: managedOut,
    family: (others.results as { id: string; email: string; ai_enabled: number; name: string | null; color: string | null }[]).map((u) => ({
      user_id: u.id,
      name: u.name ?? u.email,
      email: u.email,
      color: u.color,
      ai_enabled: !!u.ai_enabled,
    })),
    activity: activity.results,
    activity_about_mine: aboutMine.results,
  });
});

/** Saves what the user's own AI may do. The first save finishes setup. */
app.put('/scopes', async (c) => {
  const userId = c.get('userId');
  const me = await userAi(c.env.DB, userId);
  if (!me?.ai_enabled) return c.json({ error: 'An admin needs to turn on AI for you first.' }, 403);
  const body = (await c.req.json().catch(() => ({}))) as { scopes?: unknown };
  const scopes = parseScopeMap(body.scopes);
  if (!scopes) return c.json({ error: 'scopes must map each area to none, read or write' }, 400);
  // An empty map after setup withdraws all access; the first save must choose something.
  if (!Object.keys(scopes).length && !me.ai_setup_at) return c.json({ error: 'Choose at least one area.' }, 400);
  const ts = nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM ai_scopes WHERE user_id = ?').bind(userId),
    ...Object.entries(scopes).map(([bucket, access]) =>
      c.env.DB.prepare('INSERT INTO ai_scopes (user_id, bucket, access, updated_at) VALUES (?, ?, ?, ?)').bind(userId, bucket, access, ts),
    ),
    c.env.DB.prepare('UPDATE users SET ai_setup_at = COALESCE(ai_setup_at, ?), updated_at = ? WHERE id = ?').bind(ts, ts, userId),
  ]);
  return c.json({ ok: true, scopes });
});

/** Creates a personal token. The token is returned once and only its hash is kept. */
app.post('/tokens', async (c) => {
  const userId = c.get('userId');
  const me = await userAi(c.env.DB, userId);
  if (!me?.ai_enabled || !me.ai_setup_at) return c.json({ error: 'Finish AI setup first.' }, 403);
  const body = (await c.req.json().catch(() => ({}))) as { label?: unknown };
  const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 60) : 'AI app';
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM ai_tokens WHERE user_id = ?').bind(userId).first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_TOKENS) return c.json({ error: `You can have up to ${MAX_TOKENS} tokens. Revoke one first.` }, 400);
  const { token, hash, hint } = await mintAiToken();
  const id = uuid();
  const ts = nowIso();
  await c.env.DB.prepare('INSERT INTO ai_tokens (id, user_id, label, token_hash, hint, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, userId, label, hash, hint, ts)
    .run();
  return c.json({ id, label, hint, created_at: ts, last_used_at: null, token }, 201);
});

app.delete('/tokens/:id', async (c) => {
  await c.env.DB.prepare('DELETE FROM ai_tokens WHERE id = ? AND user_id = ?').bind(c.req.param('id'), c.get('userId')).run();
  return c.json({ ok: true });
});

/** Disconnects an OAuth client (ChatGPT, claude.ai, …). */
app.delete('/connections/:id', async (c) => {
  await oauthHelpers(c.env).revokeGrant(c.req.param('id'), c.get('userId'));
  return c.json({ ok: true });
});

/**
 * Replaces what other users' AI may do with one family member's data.
 * Body: { grantees: { [userId]: { [bucket]: 'read' | 'write' | 'none' } } }.
 * Only the member's linked user and their guardians may change this.
 */
app.put('/shares/:memberId', async (c) => {
  const userId = c.get('userId');
  const memberId = c.req.param('memberId');
  if (!(await managedMemberIds(c.env.DB, userId)).has(memberId)) {
    return c.json({ error: "Only this person or their guardian can change what's shared." }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as { grantees?: unknown };
  if (!body.grantees || typeof body.grantees !== 'object' || Array.isArray(body.grantees)) {
    return c.json({ error: 'grantees is required' }, 400);
  }
  const valid = new Set(
    ((await c.env.DB.prepare('SELECT id FROM users WHERE id != ?').bind(userId).all<{ id: string }>()).results).map((r) => r.id),
  );
  const rows: [string, Bucket, Access][] = [];
  for (const [grantee, map] of Object.entries(body.grantees as Record<string, unknown>)) {
    // A manager's own share is moot (their own settings apply); drop it rather than fail.
    if (grantee === userId) continue;
    if (!valid.has(grantee)) return c.json({ error: 'Unknown family member account.' }, 400);
    const scopes = parseScopeMap(map);
    if (!scopes) return c.json({ error: 'Each person maps areas to none, read or write.' }, 400);
    for (const [b, a] of Object.entries(scopes)) rows.push([grantee, b as Bucket, a as Access]);
  }
  const ts = nowIso();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM ai_shares WHERE family_member_id = ?').bind(memberId),
    ...rows.map(([grantee, bucket, access]) =>
      c.env.DB.prepare(
        `INSERT INTO ai_shares (family_member_id, grantee_user_id, bucket, access, updated_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).bind(memberId, grantee, bucket, access, c.get('userEmail'), ts),
    ),
  ]);
  return c.json({ ok: true });
});

export default app;

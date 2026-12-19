/**
 * Private items (migrations/0008_private_items.sql).
 *
 * A row with is_private = 1 is visible only to the people who manage its family member:
 * the user linked to that member and the member's guardians. Admins get no exception.
 * Routes filter lists with visibleSql() and look rows up by id with loadVisible(), which
 * treats a hidden row exactly like a missing one.
 */

/** Members a user manages: their own linked member plus anyone they are a guardian of. */
const MANAGED_SUBQUERY = `SELECT family_member_id FROM users WHERE id = ? AND family_member_id IS NOT NULL
                          UNION SELECT family_member_id FROM member_guardians WHERE user_id = ?`;

/** SQL condition (and its binds) that is true when `alias` is visible to the user. */
export function visibleSql(alias: string, userId: string): { sql: string; binds: unknown[] } {
  return {
    sql: `(${alias}.is_private = 0 OR ${alias}.family_member_id IN (${MANAGED_SUBQUERY}))`,
    binds: [userId, userId],
  };
}

/**
 * Visibility for documents (alias `d`) LEFT JOINed to their record (alias `r`). Each flag
 * is checked against its own row's member: a private record hides its documents from
 * everyone who doesn't manage the record's member, even when the document is unfiled or
 * filed under someone else (possible for documents uploaded before 0008).
 */
export function documentVisibleSql(d: string, r: string, userId: string): { sql: string; binds: unknown[] } {
  const doc = visibleSql(d, userId);
  return {
    sql: `(${doc.sql} AND (COALESCE(${r}.is_private, 0) = 0 OR ${r}.family_member_id IN (${MANAGED_SUBQUERY})))`,
    binds: [...doc.binds, userId, userId],
  };
}

export async function managedMemberIds(db: D1Database, userId: string): Promise<Set<string>> {
  const { results } = await db.prepare(MANAGED_SUBQUERY).bind(userId, userId).all<{ family_member_id: string }>();
  return new Set(results.map((r) => r.family_member_id));
}

export async function managesMember(db: D1Database, userId: string, memberId: string | null | undefined): Promise<boolean> {
  if (!memberId) return false;
  const row = await db
    .prepare(`SELECT 1 AS ok FROM (${MANAGED_SUBQUERY}) WHERE family_member_id = ?`)
    .bind(userId, userId, memberId)
    .first();
  return !!row;
}

/**
 * Reads is_private from a request body. Returns undefined when absent, 0 or 1 when valid,
 * and null when the value is not a boolean (or 0/1).
 */
export function parsePrivate(v: unknown): 0 | 1 | null | undefined {
  if (v === undefined) return undefined;
  if (v === true || v === 1 || v === '1' || v === 'true') return 1;
  if (v === false || v === 0 || v === '0' || v === 'false' || v === null) return 0;
  return null;
}

export const PRIVATE_FORBIDDEN =
  'Only the person this belongs to, or their guardian, can make it private.';

type PrivateTable = 'records' | 'documents' | 'vitals' | 'schedule_items' | 'alerts';

/**
 * A row's member and privacy when the user may see it, or null when it is missing or
 * private to someone else (callers answer 404 either way, so ids don't leak).
 */
export async function loadVisible(
  db: D1Database,
  table: PrivateTable,
  id: string,
  userId: string,
): Promise<{ family_member_id: string | null; is_private: number } | null> {
  const join = table === 'documents' ? 'LEFT JOIN records r ON r.id = t.record_id' : '';
  const v = table === 'documents' ? documentVisibleSql('t', 'r', userId) : visibleSql('t', userId);
  return db
    .prepare(`SELECT t.family_member_id, t.is_private FROM ${table} t ${join} WHERE t.id = ? AND ${v.sql}`)
    .bind(id, ...v.binds)
    .first<{ family_member_id: string | null; is_private: number }>();
}

/**
 * Validates an is_private value on a create or update. Returns an error response tuple
 * when the value is malformed, or when the user tries to make private an item for a
 * member they don't manage.
 */
export async function checkPrivate(
  db: D1Database,
  userId: string,
  memberId: string | null | undefined,
  value: unknown,
): Promise<{ value: 0 | 1 | undefined } | { error: string; status: 400 | 403 }> {
  const p = parsePrivate(value);
  if (p === null) return { error: 'is_private must be true or false', status: 400 };
  if (p === 1 && !(await managesMember(db, userId, memberId))) {
    return { error: PRIVATE_FORBIDDEN, status: 403 };
  }
  return { value: p };
}

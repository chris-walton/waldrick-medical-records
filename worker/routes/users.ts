import { Hono } from 'hono';
import type { Ctx } from '../types';
import { nowIso, pick, setClause, uuid } from '../db';

// Admin-only (requireAdmin runs in index.ts). Manages who may sign in.
const CREATE_FIELDS = ['email', 'role', 'family_member_id'] as const;
const UPDATE_FIELDS = ['role', 'family_member_id'] as const;
const ROLES = new Set(['admin', 'member']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const app = new Hono<Ctx>();

const SELECT = `SELECT u.id, u.email, u.role, u.family_member_id, u.invited_by, u.last_login_at,
                       u.created_at, fm.name AS family_member_name
                  FROM users u LEFT JOIN family_members fm ON fm.id = u.family_member_id`;

async function memberExists(db: D1Database, id: unknown): Promise<boolean> {
  if (id === null || id === undefined || id === '') return true;
  if (typeof id !== 'string') return false;
  return !!(await db.prepare('SELECT 1 FROM family_members WHERE id = ?').bind(id).first());
}

async function adminCount(db: D1Database): Promise<number> {
  const row = await db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").first<{ n: number }>();
  return row?.n ?? 0;
}

app.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(`${SELECT} ORDER BY u.email`).all();
  return c.json(results);
});

app.post('/', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = pick(body, CREATE_FIELDS);
  const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
  if (!EMAIL_RE.test(email)) return c.json({ error: 'Enter a valid email address.' }, 400);
  const role = data.role ?? 'member';
  if (!ROLES.has(role as string)) return c.json({ error: 'role must be admin or member' }, 400);
  const memberId = data.family_member_id || null;
  if (!(await memberExists(c.env.DB, memberId))) {
    return c.json({ error: 'Unknown family member.' }, 400);
  }
  const exists = await c.env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first();
  if (exists) return c.json({ error: `${email} is already invited.` }, 409);

  const id = uuid();
  const ts = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO users (id, email, role, family_member_id, invited_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(id, email, role, memberId, c.get('userEmail'), ts, ts)
    .run();
  return c.json(await c.env.DB.prepare(`${SELECT} WHERE u.id = ?`).bind(id).first(), 201);
});

app.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = pick(body, UPDATE_FIELDS);
  if (Object.keys(data).length === 0) return c.json({ error: 'Nothing to update' }, 400);

  const current = await c.env.DB.prepare('SELECT role FROM users WHERE id = ?')
    .bind(id)
    .first<{ role: string }>();
  if (!current) return c.json({ error: 'Not found' }, 404);

  if (data.role !== undefined) {
    if (!ROLES.has(data.role as string)) return c.json({ error: 'role must be admin or member' }, 400);
    if (current.role === 'admin' && data.role !== 'admin') {
      if (id === c.get('userId')) return c.json({ error: "You can't remove your own admin role." }, 400);
      if ((await adminCount(c.env.DB)) <= 1) return c.json({ error: 'Keep at least one admin.' }, 400);
    }
  }
  if (data.family_member_id !== undefined) {
    data.family_member_id = data.family_member_id || null;
    if (!(await memberExists(c.env.DB, data.family_member_id))) {
      return c.json({ error: 'Unknown family member.' }, 400);
    }
  }

  const { clause, values } = setClause({ ...data, updated_at: nowIso() });
  await c.env.DB.prepare(`UPDATE users SET ${clause} WHERE id = ?`).bind(...values, id).run();
  return c.json(await c.env.DB.prepare(`${SELECT} WHERE u.id = ?`).bind(id).first());
});

app.delete('/:id', async (c) => {
  const id = c.req.param('id');
  if (id === c.get('userId')) return c.json({ error: "You can't remove yourself." }, 400);
  const row = await c.env.DB.prepare('SELECT role FROM users WHERE id = ?')
    .bind(id)
    .first<{ role: string }>();
  if (!row) return c.json({ error: 'Not found' }, 404);
  if (row.role === 'admin' && (await adminCount(c.env.DB)) <= 1) {
    return c.json({ error: 'Keep at least one admin.' }, 400);
  }
  // sessions cascade, so a removed user is signed out immediately.
  await c.env.DB.prepare('DELETE FROM users WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

export default app;

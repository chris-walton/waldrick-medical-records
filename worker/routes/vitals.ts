import { Hono } from 'hono';
import type { Ctx } from '../types';
import { nowIso, pick, setClause, uuid } from '../db';
import { checkPrivate, loadVisible, visibleSql } from '../privacy';

type Kind = 'bp' | 'hr' | 'weight';
const KINDS: readonly Kind[] = ['bp', 'hr', 'weight'];

const VALUE_FIELDS = [
  'measured_at',
  'systolic',
  'diastolic',
  'pulse',
  'weight_kg',
  'height_cm',
  'waist_cm',
  'notes',
  'is_private',
] as const;
const CREATE_FIELDS = ['family_member_id', 'kind', ...VALUE_FIELDS] as const;

// Plausible physiological bounds. Anything outside is almost certainly a typo
// (e.g. weight entered in grams), so reject instead of storing it.
const BOUNDS: Record<string, [number, number, boolean]> = {
  systolic: [40, 300, true],
  diastolic: [20, 200, true],
  pulse: [20, 250, true],
  weight_kg: [0.5, 500, false],
  height_cm: [30, 250, false],
  waist_cm: [20, 300, false],
};

const MEASURED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

/** Validates and coerces numeric/date fields in place. Returns an error message or null. */
function normalise(data: Record<string, unknown>): string | null {
  for (const [key, [min, max, integer]] of Object.entries(BOUNDS)) {
    if (!(key in data)) continue;
    const v = data[key];
    if (v === null || v === '') {
      data[key] = null;
      continue;
    }
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) return `${key} must be between ${min} and ${max}`;
    // Two decimals so lb/in values survive the round trip through metric storage.
    data[key] = integer ? Math.round(n) : Math.round(n * 100) / 100;
  }
  if ('measured_at' in data) {
    const s = String(data.measured_at ?? '').slice(0, 16);
    if (!MEASURED_AT.test(s)) return 'measured_at must be YYYY-MM-DDTHH:MM';
    data.measured_at = s;
  }
  if ('notes' in data && data.notes !== null) data.notes = String(data.notes);
  return null;
}

function checkRequired(kind: Kind, row: Record<string, unknown>): string | null {
  if (kind === 'bp') {
    if (row.systolic == null || row.diastolic == null) return 'systolic and diastolic are required';
    if (Number(row.diastolic) >= Number(row.systolic)) return 'diastolic must be below systolic';
  } else if (kind === 'hr') {
    if (row.pulse == null) return 'pulse is required';
  } else if (row.weight_kg == null) {
    return 'weight_kg is required';
  }
  return null;
}

const app = new Hono<Ctx>();

app.get('/', async (c) => {
  const familyMemberId = c.req.query('familyMemberId');
  if (!familyMemberId) return c.json({ error: 'familyMemberId is required' }, 400);
  const kind = c.req.query('kind');
  const visible = visibleSql('v', c.get('userId'));
  let sql = `SELECT v.* FROM vitals v WHERE v.family_member_id = ? AND ${visible.sql}`;
  const binds: unknown[] = [familyMemberId, ...visible.binds];
  if (kind) {
    sql += ' AND v.kind = ?';
    binds.push(kind);
  }
  sql += ' ORDER BY v.measured_at ASC';
  const { results } = await c.env.DB.prepare(sql).bind(...binds).all();
  return c.json(results);
});

app.post('/', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = pick<Record<string, unknown>>(body, CREATE_FIELDS);
  if (!data.family_member_id) return c.json({ error: 'family_member_id is required' }, 400);
  if (!KINDS.includes(data.kind as Kind)) return c.json({ error: 'kind must be bp, hr or weight' }, 400);
  if (!data.measured_at) return c.json({ error: 'measured_at is required' }, 400);
  const err = normalise(data) ?? checkRequired(data.kind as Kind, data);
  if (err) return c.json({ error: err }, 400);
  const priv = await checkPrivate(c.env.DB, c.get('userId'), data.family_member_id as string, data.is_private);
  if ('error' in priv) return c.json({ error: priv.error }, priv.status);

  // Weight readings take height and waist from the member profile unless the caller sends
  // them, so each reading keeps the measurements current when it was taken.
  if (data.kind === 'weight' && (data.height_cm === undefined || data.waist_cm === undefined)) {
    const profile = await c.env.DB.prepare('SELECT height_cm, waist_cm FROM family_members WHERE id = ?')
      .bind(data.family_member_id)
      .first<{ height_cm: number | null; waist_cm: number | null }>();
    if (!profile) return c.json({ error: 'Family member not found' }, 404);
    if (data.height_cm === undefined) data.height_cm = profile.height_cm;
    if (data.waist_cm === undefined) data.waist_cm = profile.waist_cm;
  }

  const id = uuid();
  const ts = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO vitals
       (id, family_member_id, kind, measured_at, systolic, diastolic, pulse, weight_kg, height_cm, waist_cm, notes, is_private, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      data.family_member_id,
      data.kind,
      data.measured_at,
      data.systolic ?? null,
      data.diastolic ?? null,
      data.pulse ?? null,
      data.weight_kg ?? null,
      data.height_cm ?? null,
      data.waist_cm ?? null,
      data.notes ?? null,
      priv.value ?? 0,
      ts,
      ts,
    )
    .run();
  const row = await c.env.DB.prepare('SELECT * FROM vitals WHERE id = ?').bind(id).first();
  return c.json(row, 201);
});

app.patch('/:id', async (c) => {
  const id = c.req.param('id');
  if (!(await loadVisible(c.env.DB, 'vitals', id, c.get('userId')))) return c.json({ error: 'Not found' }, 404);
  const existing = await c.env.DB.prepare('SELECT * FROM vitals WHERE id = ?')
    .bind(id)
    .first<Record<string, unknown>>();
  if (!existing) return c.json({ error: 'Not found' }, 404);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = pick<Record<string, unknown>>(body, VALUE_FIELDS);
  if (Object.keys(data).length === 0) return c.json({ error: 'No updatable fields' }, 400);
  if ('is_private' in data) {
    const priv = await checkPrivate(c.env.DB, c.get('userId'), existing.family_member_id as string, data.is_private);
    if ('error' in priv) return c.json({ error: priv.error }, priv.status);
    data.is_private = priv.value;
  }
  const err = normalise(data) ?? checkRequired(existing.kind as Kind, { ...existing, ...data });
  if (err) return c.json({ error: err }, 400);
  const { clause, values } = setClause({ ...data, updated_at: nowIso() });
  await c.env.DB.prepare(`UPDATE vitals SET ${clause} WHERE id = ?`)
    .bind(...values, id)
    .run();
  const row = await c.env.DB.prepare('SELECT * FROM vitals WHERE id = ?').bind(id).first();
  return c.json(row);
});

app.delete('/:id', async (c) => {
  const id = c.req.param('id');
  if (!(await loadVisible(c.env.DB, 'vitals', id, c.get('userId')))) return c.json({ error: 'Not found' }, 404);
  await c.env.DB.prepare('DELETE FROM vitals WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

export default app;

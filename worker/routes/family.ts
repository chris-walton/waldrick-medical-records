import { Hono } from 'hono';
import type { Ctx } from '../types';
import { nowIso, pick, setClause, uuid } from '../db';

const FIELDS = [
  'name',
  'date_of_birth',
  'sex',
  'blood_type',
  'relationship',
  'notes',
  'color',
  'height_cm',
  'waist_cm',
] as const;
// photo_r2_key is deliberately not client-writable: a future photo route would serve
// whatever R2 key it holds, including another member's documents.

const HEIGHT_ERROR = 'Height must be between 30 and 250 cm (1 ft to 8 ft 2 in).';

/** A plausible height in cm (rounded), null for blank, or undefined when out of range. */
function parseHeight(v: unknown): number | null | undefined {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 30 && n <= 250 ? Math.round(n * 100) / 100 : undefined;
}

const WAIST_ERROR = 'Waist must be between 20 and 300 cm (8 to 118 in).';

/** A plausible waist in cm (rounded), null for blank, or undefined when out of range. */
function parseWaist(v: unknown): number | null | undefined {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 20 && n <= 300 ? Math.round(n * 100) / 100 : undefined;
}

const app = new Hono<Ctx>();

app.get('/', async (c) => {
  const { results } = await c.env.DB.prepare(
    'SELECT * FROM family_members ORDER BY name COLLATE NOCASE',
  ).all();
  return c.json(results);
});

app.post('/', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = pick(body, FIELDS);
  if (!data.name || typeof data.name !== 'string') {
    return c.json({ error: 'name is required' }, 400);
  }
  const height = parseHeight(data.height_cm);
  if (height === undefined) return c.json({ error: HEIGHT_ERROR }, 400);
  const waist = parseWaist(data.waist_cm);
  if (waist === undefined) return c.json({ error: WAIST_ERROR }, 400);
  const id = uuid();
  const ts = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO family_members
       (id, name, date_of_birth, sex, blood_type, relationship, notes, color, height_cm, waist_cm, photo_r2_key, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      data.name,
      data.date_of_birth ?? null,
      data.sex ?? null,
      data.blood_type ?? null,
      data.relationship ?? null,
      data.notes ?? null,
      data.color ?? null,
      height,
      waist,
      null,
      ts,
      ts,
    )
    .run();
  const row = await c.env.DB.prepare('SELECT * FROM family_members WHERE id = ?').bind(id).first();
  return c.json(row, 201);
});

app.get('/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM family_members WHERE id = ?')
    .bind(c.req.param('id'))
    .first();
  if (!row) return c.json({ error: 'Not found' }, 404);
  return c.json(row);
});

app.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = pick(body, FIELDS);
  if (Object.keys(data).length === 0) return c.json({ error: 'No updatable fields' }, 400);
  if ('height_cm' in data) {
    const height = parseHeight(data.height_cm);
    if (height === undefined) return c.json({ error: HEIGHT_ERROR }, 400);
    data.height_cm = height as never;
  }
  if ('waist_cm' in data) {
    const waist = parseWaist(data.waist_cm);
    if (waist === undefined) return c.json({ error: WAIST_ERROR }, 400);
    data.waist_cm = waist as never;
  }
  const { clause, values } = setClause({ ...data, updated_at: nowIso() });
  await c.env.DB.prepare(`UPDATE family_members SET ${clause} WHERE id = ?`)
    .bind(...values, id)
    .run();
  const row = await c.env.DB.prepare('SELECT * FROM family_members WHERE id = ?').bind(id).first();
  if (!row) return c.json({ error: 'Not found' }, 404);
  return c.json(row);
});

app.delete('/:id', async (c) => {
  const id = c.req.param('id');
  // Remove the member's document objects from R2 first (DB rows cascade-delete).
  const { results } = await c.env.DB.prepare(
    'SELECT r2_key FROM documents WHERE family_member_id = ?',
  )
    .bind(id)
    .all<{ r2_key: string }>();
  for (const doc of results) {
    await c.env.DOCS.delete(doc.r2_key);
  }
  await c.env.DB.prepare('DELETE FROM family_members WHERE id = ?').bind(id).run();
  return c.json({ ok: true });
});

export default app;

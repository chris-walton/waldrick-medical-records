import { Hono } from 'hono';
import type { Ctx } from '../types';
import { nowIso, pick, setClause, uuid } from '../db';
import { checkPrivate, loadVisible, visibleSql } from '../privacy';

const CREATE_FIELDS = [
  'family_member_id',
  'record_type_id',
  'title',
  'event_date',
  'date_precision',
  'provider',
  'location',
  'status',
  'data_json',
  'notes',
  'is_private',
] as const;

const UPDATE_FIELDS = [
  'record_type_id',
  'title',
  'event_date',
  'date_precision',
  'provider',
  'location',
  'status',
  'data_json',
  'notes',
  'is_private',
] as const;

type DatePrecision = 'day' | 'month' | 'year';
const PRECISIONS: readonly DatePrecision[] = ['day', 'month', 'year'];

function normalisePrecision(value: unknown): DatePrecision {
  return PRECISIONS.includes(value as DatePrecision) ? (value as DatePrecision) : 'day';
}

// Store event_date as a full ISO date, snapped to the start of the known period so
// month/year-only records don't imply a day they didn't specify. Leaves unparseable
// values untouched and null as null.
function normaliseEventDate(value: unknown, precision: DatePrecision): string | null {
  if (value === undefined || value === null || value === '') return null;
  const m = String(value).match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
  if (!m) return String(value);
  const [, y, mo = '01', d = '01'] = m;
  if (precision === 'year') return `${y}-01-01`;
  if (precision === 'month') return `${y}-${mo}-01`;
  return `${y}-${mo}-${d}`;
}

const SELECT = `
  SELECT r.*,
         rt.key   AS record_type_key,
         rt.label AS record_type_label,
         rt.icon  AS record_type_icon,
         fm.name  AS family_member_name
  FROM records r
  JOIN record_types rt ON rt.id = r.record_type_id
  JOIN family_members fm ON fm.id = r.family_member_id`;

// data_json may arrive as an object; store it as a JSON string.
function normaliseDataJson(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

const app = new Hono<Ctx>();

app.get('/', async (c) => {
  const familyMemberId = c.req.query('familyMemberId');
  const typeKey = c.req.query('typeKey');
  const visible = visibleSql('r', c.get('userId'));
  const where: string[] = [visible.sql];
  const binds: unknown[] = [...visible.binds];
  if (familyMemberId) {
    where.push('r.family_member_id = ?');
    binds.push(familyMemberId);
  }
  if (typeKey) {
    where.push('rt.key = ?');
    binds.push(typeKey);
  }
  let sql = SELECT + ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY COALESCE(r.event_date, r.created_at) DESC';
  const { results } = await c.env.DB.prepare(sql)
    .bind(...binds)
    .all();
  return c.json(results);
});

app.post('/', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = pick<Record<string, unknown>>(body, CREATE_FIELDS);
  if (!data.family_member_id) return c.json({ error: 'family_member_id is required' }, 400);
  if (!data.record_type_id) return c.json({ error: 'record_type_id is required' }, 400);
  if (!data.title || typeof data.title !== 'string')
    return c.json({ error: 'title is required' }, 400);
  const priv = await checkPrivate(c.env.DB, c.get('userId'), data.family_member_id as string, data.is_private);
  if ('error' in priv) return c.json({ error: priv.error }, priv.status);

  const id = uuid();
  const ts = nowIso();
  const precision = normalisePrecision(data.date_precision);
  await c.env.DB.prepare(
    `INSERT INTO records
       (id, family_member_id, record_type_id, title, event_date, date_precision, provider, location, status, data_json, notes, is_private, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      data.family_member_id,
      data.record_type_id,
      data.title,
      normaliseEventDate(data.event_date, precision),
      precision,
      data.provider ?? null,
      data.location ?? null,
      data.status ?? null,
      normaliseDataJson(data.data_json),
      data.notes ?? null,
      priv.value ?? 0,
      ts,
      ts,
    )
    .run();
  const row = await c.env.DB.prepare(`${SELECT} WHERE r.id = ?`).bind(id).first();
  return c.json(row, 201);
});

app.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const existing = await loadVisible(c.env.DB, 'records', id, c.get('userId'));
  if (!existing) return c.json({ error: 'Not found' }, 404);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const data = pick<Record<string, unknown>>(body, UPDATE_FIELDS);
  if ('is_private' in data) {
    const priv = await checkPrivate(c.env.DB, c.get('userId'), existing.family_member_id, data.is_private);
    if ('error' in priv) return c.json({ error: priv.error }, priv.status);
    data.is_private = priv.value;
  }
  if ('data_json' in data) data.data_json = normaliseDataJson(data.data_json);
  if ('date_precision' in data) data.date_precision = normalisePrecision(data.date_precision);
  if ('event_date' in data) {
    data.event_date = normaliseEventDate(data.event_date, normalisePrecision(data.date_precision));
  }
  if (Object.keys(data).length === 0) return c.json({ error: 'No updatable fields' }, 400);
  const { clause, values } = setClause({ ...data, updated_at: nowIso() });
  await c.env.DB.prepare(`UPDATE records SET ${clause} WHERE id = ?`)
    .bind(...values, id)
    .run();
  const row = await c.env.DB.prepare(`${SELECT} WHERE r.id = ?`).bind(id).first();
  if (!row) return c.json({ error: 'Not found' }, 404);
  return c.json(row);
});

app.delete('/:id', async (c) => {
  const id = c.req.param('id');
  const db = c.env.DB;
  const existing = await loadVisible(db, 'records', id, c.get('userId'));
  if (!existing) return c.json({ error: 'Not found' }, 404);
  // Deleting a record clears documents.record_id (ON DELETE SET NULL), which is what
  // hid documents on a private record. First mark them private and file them under the
  // record's member (documents from before 0010 may be unfiled or filed elsewhere), so
  // the same people can still see them. Same batch, so it's all or nothing.
  await db.batch([
    ...(existing.is_private
      ? [
          db
            .prepare('UPDATE documents SET is_private = 1, family_member_id = ? WHERE record_id = ?')
            .bind(existing.family_member_id, id),
        ]
      : []),
    db.prepare('DELETE FROM records WHERE id = ?').bind(id),
  ]);
  return c.json({ ok: true });
});

export default app;

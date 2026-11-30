import { Hono } from 'hono';
import type { Ctx } from '../types';
import { bodyLimit } from 'hono/body-limit';
import { nowIso, uuid } from '../db';

interface DocRow {
  id: string;
  r2_key: string;
  filename: string;
  content_type: string | null;
}

function safeName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || 'file';
}

/** Largest document accepted, in bytes. */
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

// Types a browser renders without running script. Anything else (HTML, SVG, XML,
// JavaScript, unknown) is served as a download so it can't execute on this origin
// with the user's Access session.
const INLINE_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/heic',
  'image/heif',
  'text/plain',
]);

/** Lower-cased `type/subtype` with parameters dropped, or null if it isn't one. */
function normaliseContentType(value: string | null | undefined): string | null {
  const t = (value ?? '').split(';')[0].trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(t) ? t : null;
}

function documentHeaders(storedType: string | null, filename: string): Headers {
  const type = normaliseContentType(storedType);
  const inline = type !== null && INLINE_TYPES.has(type);
  let contentType = 'application/octet-stream';
  if (inline) contentType = type === 'text/plain' ? 'text/plain; charset=utf-8' : type;
  const headers = new Headers({
    'Content-Type': contentType,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeName(filename)}"`,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  });
  // Sandbox everything except PDFs: Chrome's PDF viewer will not load inside a
  // sandboxed document. PDFs can't run script on this origin.
  if (type !== 'application/pdf') {
    headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  }
  return headers;
}

const app = new Hono<Ctx>();

app.get('/', async (c) => {
  const familyMemberId = c.req.query('familyMemberId');
  const recordId = c.req.query('recordId');
  const where: string[] = [];
  const binds: unknown[] = [];
  if (familyMemberId) {
    where.push('d.family_member_id = ?');
    binds.push(familyMemberId);
  }
  if (recordId) {
    where.push('d.record_id = ?');
    binds.push(recordId);
  }
  let sql = `
    SELECT d.*, fm.name AS family_member_name
    FROM documents d
    LEFT JOIN family_members fm ON fm.id = d.family_member_id`;
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ' ORDER BY d.uploaded_at DESC';
  const { results } = await c.env.DB.prepare(sql)
    .bind(...binds)
    .all();
  return c.json(results);
});

app.post(
  '/',
  bodyLimit({
    // Leave room for the multipart boundaries and the other form fields.
    maxSize: MAX_UPLOAD_BYTES + 64 * 1024,
    onError: (c) => c.json({ error: 'File is larger than 25 MB.' }, 413),
  }),
  async (c) => {
    const body = await c.req.parseBody();
    const file = body['file'];
    if (!(file instanceof File)) {
      return c.json({ error: 'Expected a multipart form field named "file".' }, 400);
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return c.json({ error: 'File is larger than 25 MB.' }, 413);
    }
    const contentType = normaliseContentType(file.type);
    const familyMemberId =
      typeof body['familyMemberId'] === 'string' && body['familyMemberId']
        ? (body['familyMemberId'] as string)
        : null;
    const recordId =
      typeof body['recordId'] === 'string' && body['recordId'] ? (body['recordId'] as string) : null;

    const id = uuid();
    const key = `docs/${familyMemberId ?? 'unfiled'}/${id}-${safeName(file.name)}`;
    await c.env.DOCS.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: contentType ?? 'application/octet-stream' },
    });

    const ts = nowIso();
    await c.env.DB.prepare(
      `INSERT INTO documents
         (id, family_member_id, record_id, r2_key, filename, content_type, size_bytes, uploaded_by, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        id,
        familyMemberId,
        recordId,
        key,
        file.name,
        contentType,
        file.size,
        c.get('userEmail'),
        ts,
      )
      .run();
    const row = await c.env.DB.prepare('SELECT * FROM documents WHERE id = ?').bind(id).first();
    return c.json(row, 201);
  },
);

app.get('/:id', async (c) => {
  const row = await c.env.DB.prepare(
    'SELECT id, r2_key, filename, content_type FROM documents WHERE id = ?',
  )
    .bind(c.req.param('id'))
    .first<DocRow>();
  if (!row) return c.json({ error: 'Not found' }, 404);
  const obj = await c.env.DOCS.get(row.r2_key);
  if (!obj) return c.json({ error: 'File missing from storage' }, 404);
  return new Response(obj.body, { headers: documentHeaders(row.content_type, row.filename) });
});

app.delete('/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT r2_key FROM documents WHERE id = ?')
    .bind(c.req.param('id'))
    .first<{ r2_key: string }>();
  if (row) {
    await c.env.DOCS.delete(row.r2_key);
    await c.env.DB.prepare('DELETE FROM documents WHERE id = ?').bind(c.req.param('id')).run();
  }
  return c.json({ ok: true });
});

export default app;

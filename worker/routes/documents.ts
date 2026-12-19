import { Hono } from 'hono';
import type { Ctx } from '../types';
import { bodyLimit } from 'hono/body-limit';
import { nowIso, uuid } from '../db';
import { PRIVATE_FORBIDDEN, documentVisibleSql, loadVisible, managesMember, parsePrivate } from '../privacy';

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
  // A document is hidden when it is private or its record is (see documentVisibleSql).
  const visible = documentVisibleSql('d', 'r', c.get('userId'));
  const where: string[] = [visible.sql];
  const binds: unknown[] = [...visible.binds];
  if (familyMemberId) {
    where.push('d.family_member_id = ?');
    binds.push(familyMemberId);
  }
  if (recordId) {
    where.push('d.record_id = ?');
    binds.push(recordId);
  }
  let sql = `
    SELECT d.id, d.family_member_id, d.record_id, d.r2_key, d.filename, d.content_type,
           d.size_bytes, d.uploaded_by, d.uploaded_at, fm.name AS family_member_name,
           d.is_private, COALESCE(r.is_private, 0) AS record_is_private
    FROM documents d
    LEFT JOIN family_members fm ON fm.id = d.family_member_id
    LEFT JOIN records r ON r.id = d.record_id`;
  sql += ' WHERE ' + where.join(' AND ');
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
    const userId = c.get('userId');
    let isPrivate = parsePrivate(body['isPrivate']);
    if (isPrivate === null) return c.json({ error: 'isPrivate must be true or false' }, 400);
    if (recordId) {
      const rec = await loadVisible(c.env.DB, 'records', recordId, userId);
      if (!rec) return c.json({ error: 'Record not found.' }, 404);
      if (rec.family_member_id !== familyMemberId) {
        return c.json({ error: 'The record belongs to a different family member.' }, 400);
      }
      // Documents on a private record are private too.
      if (rec.is_private) isPrivate = 1;
    }
    if (isPrivate === 1 && !(await managesMember(c.env.DB, userId, familyMemberId))) {
      return c.json({ error: PRIVATE_FORBIDDEN }, 403);
    }

    const id = uuid();
    const key = `docs/${familyMemberId ?? 'unfiled'}/${id}-${safeName(file.name)}`;
    await c.env.DOCS.put(key, await file.arrayBuffer(), {
      httpMetadata: { contentType: contentType ?? 'application/octet-stream' },
    });

    const ts = nowIso();
    await c.env.DB.prepare(
      `INSERT INTO documents
         (id, family_member_id, record_id, r2_key, filename, content_type, size_bytes, uploaded_by, is_private, uploaded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        isPrivate ?? 0,
        ts,
      )
      .run();
    const row = await c.env.DB.prepare('SELECT * FROM documents WHERE id = ?').bind(id).first();
    return c.json(row, 201);
  },
);

app.get('/:id', async (c) => {
  if (!(await loadVisible(c.env.DB, 'documents', c.req.param('id'), c.get('userId')))) {
    return c.json({ error: 'Not found' }, 404);
  }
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

/** Body: { is_private: boolean }. Only the member's managers may change it. */
app.patch('/:id', async (c) => {
  const id = c.req.param('id');
  const userId = c.get('userId');
  const existing = await loadVisible(c.env.DB, 'documents', id, userId);
  if (!existing) return c.json({ error: 'Not found' }, 404);
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const isPrivate = parsePrivate(body.is_private);
  if (isPrivate === undefined || isPrivate === null) return c.json({ error: 'is_private must be true or false' }, 400);
  if (isPrivate === 1 && !(await managesMember(c.env.DB, userId, existing.family_member_id))) {
    return c.json({ error: PRIVATE_FORBIDDEN }, 403);
  }
  await c.env.DB.prepare('UPDATE documents SET is_private = ? WHERE id = ?').bind(isPrivate, id).run();
  return c.json(await c.env.DB.prepare('SELECT * FROM documents WHERE id = ?').bind(id).first());
});

app.delete('/:id', async (c) => {
  if (!(await loadVisible(c.env.DB, 'documents', c.req.param('id'), c.get('userId')))) {
    return c.json({ error: 'Not found' }, 404);
  }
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

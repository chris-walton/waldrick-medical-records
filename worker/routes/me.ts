import { Hono } from 'hono';
import type { Ctx } from '../types';
import { managedMemberIds } from '../privacy';
import { nowIso, uuid } from '../db';

const app = new Hono<Ctx>();

app.get('/', async (c) => {
  const row = await c.env.DB.prepare(
    `SELECT u.family_member_id, fm.name AS family_member_name
       FROM users u LEFT JOIN family_members fm ON fm.id = u.family_member_id
      WHERE u.id = ?`,
  )
    .bind(c.get('userId'))
    .first<{ family_member_id: string | null; family_member_name: string | null }>();
  return c.json({
    email: c.get('userEmail'),
    role: c.get('userRole'),
    family_member_id: row?.family_member_id ?? null,
    family_member_name: row?.family_member_name ?? null,
    // Members whose items this user can mark private (and see when private).
    managed_member_ids: [...(await managedMemberIds(c.env.DB, c.get('userId')))],
    dev: c.env.DEV_MODE === 'true',
  });
});

/** Dashboard widget types. Mirrors DashboardWidgetType in src/app/core/models.ts. */
const WIDGET_TYPES = new Set(['bp', 'weight', 'hr', 'emergency', 'medications', 'schedule']);
/** Mirrors MAX_WIDGETS in src/app/features/dashboard/dashboard.ts. */
const MAX_WIDGETS = 24;

interface Widget {
  id: string;
  type: string;
  member_id: string;
}

app.get('/dashboard', async (c) => {
  const row = await c.env.DB.prepare('SELECT dashboard_json FROM users WHERE id = ?')
    .bind(c.get('userId'))
    .first<{ dashboard_json: string | null }>();
  let widgets: Widget[] = [];
  try {
    widgets = row?.dashboard_json ? (JSON.parse(row.dashboard_json) as Widget[]) : [];
  } catch {
    widgets = [];
  }
  // Drop widgets for family members who have since been removed.
  const { results } = await c.env.DB.prepare('SELECT id FROM family_members').all<{ id: string }>();
  const members = new Set(results.map((r) => r.id));
  return c.json({ widgets: widgets.filter((w) => members.has(w.member_id)) });
});

/** Replaces the user's widget list. Body: { widgets: [{ id?, type, member_id }] }. */
app.put('/dashboard', async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { widgets?: unknown };
  if (!Array.isArray(body.widgets)) return c.json({ error: 'widgets must be a list' }, 400);
  if (body.widgets.length > MAX_WIDGETS) return c.json({ error: `Up to ${MAX_WIDGETS} widgets.` }, 400);
  const { results } = await c.env.DB.prepare('SELECT id FROM family_members').all<{ id: string }>();
  const members = new Set(results.map((r) => r.id));
  const widgets: Widget[] = [];
  for (const raw of body.widgets as Record<string, unknown>[]) {
    // Whitelist the fields; anything else in the body is dropped.
    const type = raw?.type;
    const memberId = raw?.member_id;
    if (typeof type !== 'string' || !WIDGET_TYPES.has(type)) return c.json({ error: 'Unknown widget type.' }, 400);
    if (typeof memberId !== 'string' || !members.has(memberId)) return c.json({ error: 'Unknown family member.' }, 400);
    const id = typeof raw.id === 'string' && /^[\w-]{1,64}$/.test(raw.id) ? raw.id : uuid();
    widgets.push({ id, type, member_id: memberId });
  }
  await c.env.DB.prepare('UPDATE users SET dashboard_json = ?, updated_at = ? WHERE id = ?')
    .bind(JSON.stringify(widgets), nowIso(), c.get('userId'))
    .run();
  return c.json({ widgets });
});

export default app;

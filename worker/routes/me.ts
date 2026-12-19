import { Hono } from 'hono';
import type { Ctx } from '../types';
import { managedMemberIds } from '../privacy';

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

export default app;

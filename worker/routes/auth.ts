import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import type { Ctx } from '../types';
import { nowIso, uuid } from '../db';
import { SESSION_COOKIE, SESSION_DAYS, hashToken, newToken, type UserRow } from '../auth';

// Public routes (mounted before sessionAuth): the login page needs them while signed out.
const app = new Hono<Ctx>();

/** Public Supabase settings for the login page. Both values are designed to be public. */
app.get('/config', (c) => {
  return c.json({
    supabaseUrl: c.env.SUPABASE_URL || '',
    configured: !!(c.env.SUPABASE_URL && c.env.SUPABASE_PUBLISHABLE_KEY),
  });
});

interface SupabaseUser {
  email?: string;
  app_metadata?: { provider?: string; providers?: string[] };
}

/**
 * Exchanges a Supabase access token (from the Google sign-in redirect) for a
 * CorgiCare session cookie. The token is checked by asking Supabase for its user,
 * so it works with both legacy and asymmetric JWT signing keys. Only invited emails
 * (and OWNER_EMAIL, created as the first admin) get a session.
 */
app.post('/session', async (c) => {
  if (!c.env.SUPABASE_URL || !c.env.SUPABASE_PUBLISHABLE_KEY) {
    return c.json({ error: 'Sign-in is not configured (SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY).' }, 500);
  }
  const body = (await c.req.json().catch(() => ({}))) as { access_token?: unknown };
  const accessToken = typeof body.access_token === 'string' ? body.access_token : '';
  if (!accessToken) return c.json({ error: 'access_token is required' }, 400);

  const res = await fetch(`${c.env.SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: c.env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return c.json({ error: 'Google sign-in could not be verified. Try again.' }, 401);
  const sbUser = (await res.json()) as SupabaseUser;

  // We don't need the Supabase session once we've read the email; revoke it.
  c.executionCtx.waitUntil(
    fetch(`${c.env.SUPABASE_URL}/auth/v1/logout?scope=local`, {
      method: 'POST',
      headers: { apikey: c.env.SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${accessToken}` },
    }).catch(() => undefined),
  );

  const providers = sbUser.app_metadata?.providers ?? [sbUser.app_metadata?.provider];
  const email = sbUser.email?.trim().toLowerCase();
  if (!email || !providers.includes('google')) {
    return c.json({ error: 'Please sign in with a Google account.' }, 403);
  }

  const ts = nowIso();
  const owner = c.env.OWNER_EMAIL?.trim().toLowerCase();
  if (owner && email === owner) {
    await c.env.DB.prepare(
      `INSERT INTO users (id, email, role, created_at, updated_at) VALUES (?, ?, 'admin', ?, ?)
       ON CONFLICT(email) DO NOTHING`,
    )
      .bind(uuid(), email, ts, ts)
      .run();
  }

  const user = await c.env.DB.prepare(
    'SELECT id, email, role, family_member_id FROM users WHERE email = ?',
  )
    .bind(email)
    .first<UserRow>();
  if (!user) {
    return c.json({ error: 'not_invited', email }, 403);
  }

  const token = newToken();
  const expires = new Date(Date.now() + SESSION_DAYS * 86_400_000).toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(user.id, ts),
    c.env.DB.prepare(
      'INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
    ).bind(await hashToken(token), user.id, ts, expires),
    c.env.DB.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(ts, user.id),
  ]);

  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_DAYS * 86_400,
  });
  return c.json({ email: user.email, role: user.role });
});

app.post('/logout', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await hashToken(token)).run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true });
  return c.json({ ok: true });
});

export default app;

import { createMiddleware } from 'hono/factory';
import { getCookie } from 'hono/cookie';
import type { Context } from 'hono';
import type { Ctx, Role } from './types';
import { nowIso, uuid } from './db';

export const SESSION_COOKIE = 'cc_session';
export const SESSION_DAYS = 365;

const LOOPBACK_IPS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

export interface UserRow {
  id: string;
  email: string;
  role: Role;
  family_member_id: string | null;
}

/** SHA-256 hex of a session token; only the hash is stored in D1. */
export async function hashToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** 32 random bytes, base64url. */
export function newToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/** True when the DEV_MODE bypass may be used for this request (loopback client only). */
function devBypass(c: Context<Ctx>): boolean | 'refuse' {
  if (c.env.DEV_MODE !== 'true') return false;
  // Refuse the bypass unless the caller is on this machine, so a DEV_MODE var set by
  // mistake on the deployed Worker fails closed instead of disabling auth. wrangler dev
  // rewrites the URL and Host to the custom domain, so check the client IP instead:
  // Cloudflare's edge always overwrites cf-connecting-ip, and it is never loopback there.
  if (!LOOPBACK_IPS.has(c.req.header('cf-connecting-ip') ?? '')) return 'refuse';
  return true;
}

/**
 * Local dev: act as DEV_USER_EMAIL, created as an admin on first use. The dev user is
 * also made a guardian of every family member (new ones too, on the next request), so
 * features that need a managed member, like private items, work under `pnpm dev`.
 */
async function devUser(c: Context<Ctx>): Promise<UserRow> {
  const email = (c.env.DEV_USER_EMAIL || 'dev@localhost').toLowerCase();
  const ts = nowIso();
  const db = c.env.DB;
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id, email, role, created_at, updated_at) VALUES (?, ?, 'admin', ?, ?)
         ON CONFLICT(email) DO NOTHING`,
      )
      .bind(uuid(), email, ts, ts),
    db
      .prepare(
        `INSERT OR IGNORE INTO member_guardians (family_member_id, user_id, created_at)
         SELECT fm.id, u.id, ? FROM family_members fm, users u WHERE u.email = ?`,
      )
      .bind(ts, email),
  ]);
  return (await db.prepare('SELECT id, email, role, family_member_id FROM users WHERE email = ?')
    .bind(email)
    .first<UserRow>())!;
}

/**
 * The signed-in user from the cc_session cookie (or the DEV_MODE user), null when
 * signed out, or 'refuse' when DEV_MODE is set on a non-loopback request.
 */
export async function sessionUser(c: Context<Ctx>): Promise<UserRow | null | 'refuse'> {
  const dev = devBypass(c);
  if (dev === 'refuse') {
    console.error('DEV_MODE is set but the request is not from loopback; refusing it.');
    return 'refuse';
  }
  if (dev) return devUser(c);
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  return c.env.DB.prepare(
    `SELECT u.id, u.email, u.role, u.family_member_id
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.expires_at > ?`,
  )
    .bind(await hashToken(token), nowIso())
    .first<UserRow>();
}

/**
 * Authenticates every protected /api request from the cc_session cookie that
 * POST /api/auth/session issues after a Supabase Google sign-in. Puts the user's
 * email, id and role on the context. In local dev (DEV_MODE=true, from .dev.vars
 * only, and only from a loopback client IP) the cookie check is skipped and
 * DEV_USER_EMAIL is used as an admin.
 */
export const sessionAuth = createMiddleware<Ctx>(async (c, next) => {
  const user = await sessionUser(c);
  if (user === 'refuse') return c.json({ error: 'Server misconfigured.' }, 500);
  if (!user) return c.json({ error: 'Not signed in.' }, 401);

  c.set('userEmail', user.email);
  c.set('userId', user.id);
  c.set('userRole', user.role);
  await next();
});

/** Only admins may continue. Mount after sessionAuth. */
export const requireAdmin = createMiddleware<Ctx>(async (c, next) => {
  if (c.get('userRole') !== 'admin') {
    return c.json({ error: 'Only a family admin can do that.' }, 403);
  }
  await next();
});

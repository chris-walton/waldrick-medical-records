import { Hono, type Context } from 'hono';
import {
  AuthorizationError,
  CimdFetchError,
  OAuthProvider,
  type ConsentDescription,
  type OAuthHelpers,
  type ResolveExternalTokenResult,
} from '@cloudflare/workers-oauth-provider';
import type { Bindings, Ctx } from '../types';
import { hashToken, newToken, sessionUser } from '../auth';
import { nowIso } from '../db';
import { mcpApiHandler, type McpProps } from './mcp';

/** Prefix of personal AI tokens, so they are recognisable in a client's config. */
export const AI_TOKEN_PREFIX = 'cc_ai_';

/** A new personal token and the values stored for it. */
export async function mintAiToken(): Promise<{ token: string; hash: string; hint: string }> {
  const token = AI_TOKEN_PREFIX + newToken();
  return { token, hash: await hashToken(token), hint: token.slice(-4) };
}

/** The canonical MCP URL. Tokens are issued for this one resource. */
export function mcpUrl(env: Bindings): string {
  return `${env.PUBLIC_ORIGIN.replace(/\/+$/, '')}/mcp`;
}

export function oauthHelpers(env: Bindings): OAuthHelpers {
  return (env as Bindings & { OAUTH_PROVIDER: OAuthHelpers }).OAUTH_PROVIDER;
}

// --- consent page (/oauth/authorize) ---

const esc = (v: string) => v.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

function page(title: string, body: string, status = 200, headers = new Headers()): Response {
  headers.set('Content-Type', 'text/html; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; form-action 'self' https: http://localhost:* http://127.0.0.1:*; frame-ancestors 'none'");
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · CorgiCare</title>
<style>
  :root { color-scheme: light; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f8fbfa;
         font: 16px/1.5 'Plus Jakarta Sans', ui-sans-serif, system-ui, sans-serif; color: #162336; }
  main { width: min(440px, calc(100% - 32px)); background: #fff; border: 1px solid #d8e4e0;
         border-radius: 20px; padding: 28px; box-shadow: 0 10px 30px rgba(15, 92, 91, 0.08); }
  .badge { display: block; width: 72px; height: 72px; margin: 0 auto 12px; }
  h1 { font: 700 1.35rem/1.25 'Bricolage Grotesque', ui-sans-serif, system-ui, sans-serif; margin: 0 0 12px; text-align: center; }
  p { margin: 0 0 12px; color: #445567; }
  strong { color: #162336; }
  .warn { background: #fef3e6; color: #9a5612; border-radius: 12px; padding: 10px 12px; }
  .row { display: flex; gap: 10px; margin-top: 20px; }
  button, .btn { flex: 1; font: 600 1rem/1 inherit; padding: 14px; border-radius: 999px; cursor: pointer;
           border: 1px solid #0f5c5b; text-align: center; text-decoration: none; }
  .allow { background: #0f5c5b; color: #fff; }
  .allow:hover { background: #0b4645; }
  .deny { background: #fff; color: #0f5c5b; }
  button:focus-visible, .btn:focus-visible { outline: 3px solid #c7e8df; outline-offset: 2px; }
</style></head><body><main>
<img class="badge" src="/brand/corgicare-badge.webp" alt="">
${body}
</main></body></html>`,
    { status, headers },
  );
}

function consentPage(d: ConsentDescription, handle: string, email: string): string {
  const name = esc(d.clientName);
  const origin = d.clientDomain
    ? `Published by <strong>${esc(d.clientDomain)}</strong>.`
    : 'This app registered itself, so its name is not verified.';
  return `<h1>Connect ${name} to CorgiCare?</h1>
<p>${origin} Access will be sent to <strong>${esc(d.redirectHost)}</strong>.</p>
${d.redirectIsLoopback ? '<p class="warn"><strong>This sends access to an app on your computer.</strong> Continue only if you just started connecting from it.</p>' : ''}
<p>It will act as <strong>${esc(email)}</strong>, limited to what you chose on the CorgiCare AI page and what your family shares with you. You can change that, or disconnect, at any time.</p>
<form method="post">
  <input type="hidden" name="handle" value="${esc(handle)}">
  <div class="row">
    <button class="deny" name="decision" value="deny">Cancel</button>
    <button class="allow" name="decision" value="approve">Allow</button>
  </div>
</form>`;
}

async function aiReady(env: Bindings, userId: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT ai_enabled, ai_setup_at FROM users WHERE id = ?')
    .bind(userId)
    .first<{ ai_enabled: number; ai_setup_at: string | null }>();
  return !!row?.ai_enabled && !!row.ai_setup_at;
}

function notReady(): Response {
  return page(
    'Set up AI first',
    `<h1>Set up AI in CorgiCare first</h1>
<p>Before an AI app can connect, choose what it may see on the AI page. If you don't see the setup there, ask a family admin to turn AI on for you.</p>
<div class="row"><a class="btn allow" href="/ai">Open the AI page</a></div>`,
    403,
  );
}

function authError(e: unknown): Response {
  if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
  if (e instanceof AuthorizationError || e instanceof CimdFetchError) {
    const msg = e instanceof AuthorizationError ? e.description : 'This app could not be verified.';
    return page('Connection failed', `<h1>That didn't work</h1><p>${esc(msg ?? 'The request was not valid.')}</p><p>Start connecting again from your AI app.</p>`, 400);
  }
  throw e;
}

/** Signed-in user, or a redirect to the login page that returns here afterwards. */
async function userOrLogin(c: Context<Ctx>) {
  const user = await sessionUser(c);
  if (user === 'refuse') return { response: c.text('Server misconfigured.', 500) };
  if (!user) {
    const url = new URL(c.req.url);
    return { response: c.redirect(`/login?next=${encodeURIComponent(url.pathname + url.search)}`, 302) };
  }
  return { user };
}

export const consent = new Hono<Ctx>();

consent.get('/authorize', async (c) => {
  const { user, response } = await userOrLogin(c);
  if (!user) return response;
  if (!(await aiReady(c.env, user.id))) return notReady();
  try {
    const oauth = oauthHelpers(c.env);
    const request = await oauth.parseAuthRequest(c.req.raw);
    const details = await oauth.describeConsent(request);
    const tx = await oauth.beginConsent(request);
    return page(`Connect ${details.clientName}`, consentPage(details, tx.handle, user.email), 200, tx.headers);
  } catch (e) {
    return authError(e);
  }
});

consent.post('/authorize', async (c) => {
  const { user, response } = await userOrLogin(c);
  if (!user) return response;
  if (!(await aiReady(c.env, user.id))) return notReady();
  try {
    const oauth = oauthHelpers(c.env);
    const form = await c.req.raw.clone().formData();
    const handle = String(form.get('handle') ?? '');
    if (form.get('decision') !== 'approve') {
      const denied = await oauth.denyConsent(c.req.raw, handle);
      return new Response(null, { status: 302, headers: denied.headers });
    }
    const approved = await oauth.approveConsent(c.req.raw, handle);
    const client = await oauth.lookupClient(approved.request.clientId);
    const clientName = client?.clientName || new URL(approved.request.redirectUri).hostname;
    const props: McpProps = { userId: user.id, client: clientName };
    const { redirectTo } = await oauth.completeAuthorization({
      request: approved.request,
      userId: user.id,
      metadata: { clientName, connectedAt: nowIso() },
      scope: approved.request.scope,
      props,
    });
    approved.headers.set('Location', redirectTo);
    return new Response(null, { status: 302, headers: approved.headers });
  } catch (e) {
    return authError(e);
  }
});

// --- provider ---

/** Personal tokens from the AI page, for clients that take a pasted bearer token. */
async function resolvePersonalToken({ token, env }: { token: string; env: Bindings }): Promise<ResolveExternalTokenResult | null> {
  if (!token.startsWith(AI_TOKEN_PREFIX)) return null;
  const row = await env.DB.prepare('SELECT id, user_id, label FROM ai_tokens WHERE token_hash = ?')
    .bind(await hashToken(token))
    .first<{ id: string; user_id: string; label: string }>();
  if (!row) return null;
  await env.DB.prepare('UPDATE ai_tokens SET last_used_at = ? WHERE id = ?').bind(nowIso(), row.id).run();
  const props: McpProps = { userId: row.user_id, client: row.label };
  return { props, audience: mcpUrl(env) };
}

let cached: { origin: string; provider: OAuthProvider<Bindings> } | null = null;

/**
 * The Worker's fetch handler: OAuthProvider serves OAuth discovery, client
 * registration and the token endpoint, sends /mcp to the MCP handler once the bearer
 * token checks out, and passes everything else to the Hono app. Built on first use
 * because the resource URL comes from PUBLIC_ORIGIN.
 */
export function providerFor(env: Bindings, defaultHandler: ExportedHandler<Bindings>): OAuthProvider<Bindings> {
  if (cached?.origin === env.PUBLIC_ORIGIN) return cached.provider;
  const origin = env.PUBLIC_ORIGIN.replace(/\/+$/, '');
  const provider = new OAuthProvider<Bindings>({
    apiRoute: '/mcp',
    apiHandler: mcpApiHandler as unknown as ExportedHandler<Bindings> & { fetch: NonNullable<ExportedHandler<Bindings>['fetch']> },
    defaultHandler,
    authorizeEndpoint: `${origin}/oauth/authorize`,
    tokenEndpoint: `${origin}/oauth/token`,
    clientRegistrationEndpoint: `${origin}/oauth/register`,
    scopesSupported: ['corgicare'],
    resourceMetadata: { resource: `${origin}/mcp`, resource_name: 'CorgiCare' },
    clientIdMetadataDocumentEnabled: true,
    accessTokenTTL: 3600,
    // Stay connected while the app is in use; a connection idle for 30 days signs out.
    refreshTokenTTL: 30 * 86_400,
    refreshTokenIdleTTL: 30 * 86_400,
    resolveExternalToken: resolvePersonalToken,
  });
  cached = { origin: env.PUBLIC_ORIGIN, provider };
  return provider;
}

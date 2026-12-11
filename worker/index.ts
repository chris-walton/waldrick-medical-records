import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';
import type { Ctx } from './types';
import { requireAdmin, sessionAuth } from './auth';
import auth from './routes/auth';
import users from './routes/users';
import me from './routes/me';
import family from './routes/family';
import recordTypes from './routes/record-types';
import records from './routes/records';
import schedule from './routes/schedule';
import documents from './routes/documents';
import alerts from './routes/alerts';
import vitals from './routes/vitals';
import ai from './routes/ai';
import { consent, providerFor } from './ai/oauth';
import type { Bindings } from './types';

// /api/auth/* is public (the login page uses it while signed out). Everything else
// requires the cc_session cookie (sessionAuth in auth.ts); /api/users is admin-only.
// csrf() rejects form-encoded, multipart and text/plain writes unless they come from
// this origin (Sec-Fetch-Site or Origin), since a browser sends the session cookie on
// those cross-site requests without a CORS preflight.
const secured = new Hono<Ctx>();
secured.use('*', sessionAuth);
secured.route('/me', me);
secured.route('/family', family);
secured.route('/record-types', recordTypes);
secured.route('/records', records);
secured.route('/schedule', schedule);
secured.route('/documents', documents);
secured.route('/alerts', alerts);
secured.route('/vitals', vitals);
secured.route('/ai', ai);
secured.use('/users/*', requireAdmin);
secured.use('/users', requireAdmin);
secured.route('/users', users);

const api = new Hono<Ctx>();
api.use('*', csrf());
api.route('/auth', auth);
api.route('/', secured);

const app = new Hono<Ctx>();
app.route('/api', api);
// OAuth consent page for AI apps (ChatGPT, claude.ai, …). The rest of OAuth (discovery,
// client registration, /oauth/token) and the /mcp endpoint are served by OAuthProvider
// in ai/oauth.ts, which wraps this app.
app.route('/oauth', consent);

app.onError((err, c) => {
  // Deliberate rejections from middleware (csrf() throws a 403) keep their status.
  if (err instanceof HTTPException) {
    return c.json({ error: err.message || 'Request rejected' }, err.status);
  }
  console.error('API error:', err);
  return c.json({ error: 'Internal error' }, 500);
});

// Unknown /api/* paths return JSON 404; everything else falls back to the built SPA
// static assets. (wrangler only routes /api/* to the Worker via run_worker_first, so
// the asset fallback here is defensive.)
app.notFound((c) => {
  const path = new URL(c.req.url).pathname;
  if (path.startsWith('/api/') || path.startsWith('/oauth/')) {
    return c.json({ error: 'Unknown API route' }, 404);
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

export default {
  fetch(request: Request, env: Bindings, ctx: ExecutionContext) {
    // OAuth tokens are bound to PUBLIC_ORIGIN/mcp, and the library compares that with
    // the request URL. Serve the AI endpoints as PUBLIC_ORIGIN on every hostname (the
    // second custom domain, and wrangler dev, which rewrites the URL to a route).
    const url = new URL(request.url);
    if (/^\/(mcp(\/|$)|oauth\/|\.well-known\/oauth-)/.test(url.pathname)) {
      const canonical = new URL(url.pathname + url.search, env.PUBLIC_ORIGIN);
      if (canonical.origin !== url.origin) request = new Request(canonical, request);
    }
    return providerFor(env, app).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Bindings>;

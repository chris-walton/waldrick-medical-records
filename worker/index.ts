import { Hono } from 'hono';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';
import type { Ctx } from './types';
import { accessAuth } from './auth';
import me from './routes/me';
import family from './routes/family';
import recordTypes from './routes/record-types';
import records from './routes/records';
import schedule from './routes/schedule';
import documents from './routes/documents';
import alerts from './routes/alerts';
import vitals from './routes/vitals';

// Every /api request is authenticated by Cloudflare Access (see auth.ts).
// csrf() rejects form-encoded, multipart and text/plain writes unless they come from
// this origin (Sec-Fetch-Site or Origin), since a browser sends the Access cookie on
// those cross-site requests without a CORS preflight.
const api = new Hono<Ctx>();
api.use('*', csrf());
api.use('*', accessAuth);
api.route('/me', me);
api.route('/family', family);
api.route('/record-types', recordTypes);
api.route('/records', records);
api.route('/schedule', schedule);
api.route('/documents', documents);
api.route('/alerts', alerts);
api.route('/vitals', vitals);

const app = new Hono<Ctx>();
app.route('/api', api);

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
  if (new URL(c.req.url).pathname.startsWith('/api/')) {
    return c.json({ error: 'Unknown API route' }, 404);
  }
  return c.env.ASSETS.fetch(c.req.raw);
});

export default app;

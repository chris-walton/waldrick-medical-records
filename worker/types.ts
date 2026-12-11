/** Worker runtime bindings, configured in wrangler.jsonc. */
export interface Bindings {
  DB: D1Database;
  DOCS: R2Bucket;
  ASSETS: Fetcher;
  /** Supabase project URL, e.g. https://abcd.supabase.co (public). */
  SUPABASE_URL: string;
  /** Supabase publishable (anon) key (public). */
  SUPABASE_PUBLISHABLE_KEY: string;
  /** OAuth grants, clients and tokens for AI apps (workers-oauth-provider). */
  OAUTH_KV: KVNamespace;
  /**
   * Canonical origin for the MCP server, e.g. https://corgicare.waldricks.family.
   * AI apps connect to `${PUBLIC_ORIGIN}/mcp`, and OAuth tokens are issued for it.
   */
  PUBLIC_ORIGIN: string;
  /** Email that becomes the first admin on its first sign-in (wrangler secret). */
  OWNER_EMAIL?: string;
  // Local-dev-only (set in .dev.vars, never on a deployed Worker):
  DEV_MODE?: string;
  DEV_USER_EMAIL?: string;
}

export type Role = 'admin' | 'member';

/** Values set on the Hono context by middleware. */
export interface Variables {
  userEmail: string;
  userId: string;
  userRole: Role;
}

export type Ctx = { Bindings: Bindings; Variables: Variables };

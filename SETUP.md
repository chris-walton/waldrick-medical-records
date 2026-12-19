# Setup & Deployment Runbook

CorgiCare (repo and Cloudflare resources named `waldrick-*`) is a single Cloudflare Worker that serves an Angular SPA **and**
a `/api/*` JSON API, backed by **D1** (database), **R2** (documents) and **Google sign-in
through Supabase** (authentication), limited to invited Gmail addresses.

This runbook takes you from a fresh clone to a deployed app behind Google sign-in.

---

## Prerequisites

- **Node 20+** and **pnpm** (this project uses pnpm; a `pnpm-workspace.yaml` approves the
  native build scripts — esbuild, workerd, sharp — so `pnpm install` runs them without
  prompting. If you ever see an "ignored build scripts" notice, run `pnpm approve-builds`.)
- A **Cloudflare account** (Free tier works for D1/R2 at small scale — confirm current limits).
- A **Supabase project** (Free tier is fine; only Supabase Auth is used, no Supabase database
  tables) and a **Google Cloud** project for the OAuth client — see step 6.
- The zones **`waldrickservices.com`** and **`waldricks.family`** must be active in this same
  Cloudflare account (the app is served at **`medical.waldrickservices.com`** and
  **`corgicare.waldricks.family`** via Workers Custom Domains — see step 5).
  There must be **no pre-existing CNAME** on either hostname; Cloudflare creates
  the DNS records and TLS certificates automatically on deploy.
- Wrangler is installed as a dev dependency — run it with `pnpm exec wrangler …`.
- Authenticate wrangler once: `pnpm exec wrangler login`.

---

## 1. Install

```bash
pnpm install
```

## 2. Create the D1 database

```bash
pnpm exec wrangler d1 create waldrick-medical
```

Copy the printed `database_id` into **`wrangler.jsonc`**, replacing
`REPLACE_WITH_D1_DATABASE_ID`.

## 3. Create the R2 bucket

```bash
pnpm exec wrangler r2 bucket create waldrick-medical-docs
```

(The bucket name already matches `wrangler.jsonc`. Change both together if you rename it.)

### 3b. Create the KV namespace for AI connections

The AI (MCP) server at `/mcp` stores OAuth clients, grants and tokens for ChatGPT and claude.ai
in Workers KV:

Nothing to do by hand: the `OAUTH_KV` binding in `wrangler.jsonc` has no `id`, so the first
`pnpm run deploy` creates the namespace and wrangler binds it from then on. To pin it
explicitly (or if your wrangler is too old to provision it), create it and add its `id`:

```bash
pnpm exec wrangler kv namespace create waldrick-medical-oauth
```

`PUBLIC_ORIGIN` in `vars` must be one of the custom
domains: AI apps connect to `PUBLIC_ORIGIN/mcp`, and its tokens are valid only for that URL.

## 4. Apply the database migrations

Local (for development) and remote (for production):

```bash
pnpm db:migrate:local     # applies to the local dev D1
pnpm db:migrate:remote    # applies to the real D1
```

Migrations live in `migrations/` and are applied in order. `0002_seed_record_types.sql`
seeds the seven built-in record types (immunization, medication, allergy, condition,
lab result, visit, vitals). `0005_add_vitals.sql` adds the `vitals` table (blood pressure,
heart rate and weight readings) and `family_members.height_cm`; run the migrate commands again after
pulling it. `0007_ai_access.sql` adds AI access: `users.ai_enabled` / `ai_setup_at`, guardians
(`member_guardians`), per-user AI settings (`ai_scopes`), family sharing (`ai_shares`), personal
tokens (`ai_tokens`) and the AI activity log (`ai_activity`). `0008_member_waist.sql` adds
`family_members.waist_cm` and seeds each member's height and waist from their newest weight
reading; new weight readings now copy the profile's height and waist. `0009_dashboard_widgets.sql` adds
`users.dashboard_json`, the dashboard widgets each person chose (blood pressure, weight, heart
rate, emergency card, medications, coming up), saved per user so they follow them across devices.
`0010_private_items.sql` adds `is_private` to `records`, `documents`, `vitals`,
`schedule_items` and `alerts`. A private item is visible only to the user linked to its family
member and that member's guardians (Settings → Family access), in the app and through `/mcp`;
admins get no exception. Run `pnpm db:migrate:remote` before deploying code that includes it.

## 5. First deploy

Deploy once so the Worker and its Custom Domains exist (sign-in is configured in the next
step; until then the login page says sign-in isn't set up and the API refuses everything). Because `wrangler.jsonc` declares the `medical.waldrickservices.com` and
`corgicare.waldricks.family` Custom Domains, this deploy also creates the DNS records and
provisions the TLS certificates automatically:

```bash
pnpm run deploy    # builds the Angular app, then `wrangler deploy`
# (use `pnpm run deploy`, not `pnpm deploy` — the latter is a built-in pnpm command)
```

The app will be reachable at **`https://medical.waldrickservices.com`** and
**`https://corgicare.waldricks.family`** once the certificates finish provisioning (usually a minute or two; it can take longer on first issuance).
`wrangler.jsonc` sets `workers_dev: false` and `preview_urls: false`, so there is no
`workers.dev` or preview URL: their origins aren't in Supabase's redirect allow list.

## 6. Set up Google sign-in (Supabase)

Sign-in flow: the login page sends the browser to Supabase's Google sign-in. Supabase sends it
back to `/auth/callback` with an access token, which the page posts to `POST /api/auth/session`.
The Worker asks Supabase who the token belongs to, checks the email against the `users` table
(invited people) or `OWNER_EMAIL`, and sets its own `cc_session` cookie (HttpOnly, Secure,
SameSite=Lax, 1 year, set by `SESSION_DAYS` in `worker/auth.ts`). Every other `/api` call needs that cookie. Supabase's own session is
revoked straight away; it's only used to prove the Google account.

1. **Supabase project.** At <https://supabase.com/dashboard> create a project (any name, e.g.
   `corgicare`; pick a region near you; the database password isn't used by this app). Open
   **Authentication → Sign In / Providers → Google** and copy the **Callback URL**,
   `https://<project-ref>.supabase.co/auth/v1/callback`. You need it in Google Cloud.
   Leave that page open.
2. **Google Cloud project and OAuth client** (from scratch):
   1. Go to <https://console.cloud.google.com> and sign in with your Google account. Accept the
      terms if asked. No billing account is needed.
   2. Project picker (top bar) → **New project**. Name it `CorgiCare`, location *No organization*
      (or your org) → **Create**, then select the new project in the picker.
   3. Menu → **APIs & Services → OAuth consent screen** (opens **Google Auth Platform**) →
      **Get started**:
      - **App information:** App name `CorgiCare`, User support email = your Gmail.
      - **Audience:** *External* (anyone with a Google account can reach the consent screen;
        the app itself only admits invited emails).
      - **Contact information:** your email. Agree to the policy → **Create**.
   4. **Branding** (left nav). Google won't let you publish until this page is complete:
      - **App home page:** `https://corgicare.waldricks.family`
      - **Privacy policy link:** `https://corgicare.waldricks.family/privacy`
      - **Terms of service link:** `https://corgicare.waldricks.family/terms`
      - Both are public static pages (`public/privacy.html`, `public/terms.html`; Workers static
        assets serve `/privacy` from `privacy.html`). Deploy before Google reviews them.
      - **Authorized domains:** `waldricks.family`, `waldrickservices.com` and
        `<project-ref>.supabase.co`.
      - **Developer contact information:** your email.
      - Skip the logo: uploading one makes Google require brand verification before it's shown.
      - **Save**.
   5. **Data Access** → **Add or remove scopes**: tick `openid`, `.../auth/userinfo.email` and
      `.../auth/userinfo.profile` → **Update** → **Save**. These are non-sensitive, so no Google
      verification is needed.
   6. **Audience** → **Publish app** → confirm, so it's *In production*. (While it's in
      *Testing*, only Gmail addresses listed under **Test users**, up to 100, can sign in.)
   7. **Clients** → **Create client** → Application type *Web application*, name
      `CorgiCare (Supabase)`. Under **Authorized redirect URIs** add the Supabase Callback URL
      from step 1. **Authorized JavaScript origins** can stay empty. → **Create**.
   8. Copy the **Client ID** and **Client secret** (download the JSON too: newer consoles show
      the secret only once). No Google APIs need enabling.
3. **Supabase Google provider.** Back on Supabase → **Authentication → Sign In / Providers →
   Google**: enable it, paste the Google **Client ID** and **Client secret** → **Save**.
4. **Supabase redirect allow list.** **Authentication → URL Configuration**: set **Site URL**
   to `https://corgicare.waldricks.family` and add these **Redirect URLs**:
   - `https://corgicare.waldricks.family/auth/callback`
   - `https://medical.waldrickservices.com/auth/callback`
   - `http://localhost:4200/auth/callback` and `http://localhost:8787/auth/callback` (local)
5. **Worker settings.** In `wrangler.jsonc` `vars`, set `SUPABASE_URL`
   (`https://<project-ref>.supabase.co`) and `SUPABASE_PUBLISHABLE_KEY` (Supabase → **Project
   Settings → API Keys**, the publishable/anon key). Both are public by design.
6. **First admin.** Set your own Gmail as the owner. It's a secret so the address stays out of
   the repo:

   ```bash
   pnpm exec wrangler secret put OWNER_EMAIL     # e.g. you@gmail.com
   ```

   The first time that account signs in it's created as an admin. After that, invite everyone
   else in the app (step 8).
7. **Apply the users/sessions migration** if you haven't: `pnpm db:migrate:remote` (adds
   `users` and `sessions`, from `migrations/0006_users_and_sessions.sql`).

## 7. Redeploy

```bash
pnpm run deploy
```

Visit the URL: you land on the CorgiCare login page. **Sign in with Google** with the
`OWNER_EMAIL` account and the app loads.

If this deployment was previously behind **Cloudflare Access**, delete that Access
application (Zero Trust → Access → Applications) now, otherwise everyone has to sign in twice
and invited people who aren't in the Access policy are blocked before they reach the login page.

## 8. Invite the family

**Settings → Family access** (admins only) lists every family member:

- Type a family member's Gmail address and press **Invite**. They can sign in straight away;
  no email is sent, so tell them the URL.
- Link your own account to your family member with **This is…** under *Not linked to a family
  member*.
- Change someone's **Role** to *Admin* to let them manage access too. Members see and edit all
  family records but can't open Family access. You can't demote or remove yourself, and there's
  always at least one admin.
- **Remove access** deletes the user and their sessions, so they're signed out immediately.
- Turn on **AI** for anyone who may connect ChatGPT, Claude or Gemini. Turning it off stops
  their connected apps on the next request.
- Pick **Guardians** for a family member (for example both parents for a child). Guardians
  decide what other people's AI may see about that member. A member's own linked login always
  decides for themselves.

## 9. AI (MCP server)

Each user sets this up on the **AI** page: choose what their AI may read or write (emergency
card, profile, health records, vitals, schedule & alerts, documents), then follow the
ChatGPT / Claude / Gemini guide. ChatGPT and claude.ai connect with OAuth: the app opens
`/oauth/authorize`, the user signs in with Google and approves. Claude Code and Gemini CLI can
use a **personal token** (`cc_ai_…`, stored as a SHA-256) instead.

What a user's AI can do is worked out on every call (`worker/ai/access.ts`):

- For themselves and anyone they're a guardian of: their own AI settings.
- For anyone else: the lower of their own settings and what that person's managers shared with
  them on **AI → Family sharing**. Nothing is shared by default; **Emergency card for everyone**
  is the one-click emergency preset.
- The AI can add and edit, never delete. Every call is logged in `ai_activity` and shown on the
  AI page, including other people's AI reading records you manage.

---

## Local development

Locally the Worker uses a **dev bypass** so you don't need Supabase: when `DEV_MODE=true` it
skips the session cookie and treats the request as `DEV_USER_EMAIL`, created as an admin in
the local `users` table on first use and made a guardian of every family member, so it can use
private items. This is configured in **`.dev.vars`** (gitignored) and is
never present on the deployed Worker. The bypass only works when `cf-connecting-ip` is a
loopback address, which is true under `wrangler dev` and never on Cloudflare's edge (it always
sets that header to the real client IP). Anywhere else the Worker answers every `/api` request
with a 500, so a `DEV_MODE` var set by mistake in the dashboard fails closed.

```bash
# .dev.vars  (already created for you)
DEV_MODE=true
DEV_USER_EMAIL=you@example.com
```

Two ways to run locally:

```bash
# A) Full stack in one process — wrangler serves the built SPA + API on :8787
pnpm build
pnpm worker:dev            # http://localhost:8787

# B) Fast Angular iteration — ng serve on :4200 proxies /api to wrangler on :8787
pnpm dev                   # runs `ng serve` + `wrangler dev` together
#   → open http://localhost:4200  (see proxy.conf.json)
```

Handy database commands:

```bash
pnpm db:tables:local
pnpm exec wrangler d1 execute waldrick-medical --local --command "SELECT * FROM record_types"
```

To try the AI server locally, add `PUBLIC_ORIGIN=http://localhost:8787` to `.dev.vars` (KV
runs locally without a real namespace id), set up AI on `http://localhost:8787/ai`, create a
personal token, and point an MCP client (or `curl` with `Authorization: Bearer cc_ai_…`) at
`http://localhost:8787/mcp`.

---

## Verifying end-to-end

1. Add a **family member**.
2. On their detail page → **Immunizations** tab → add one (vaccine type, date received, where,
   dose/lot).
3. **Schedule** tab → add an item with a **past** due date and a type → it appears as an
   **urgent** alert on the Dashboard and Alerts page.
4. Use the alert's / schedule row's **✓** to mark it done — a completed record is logged and
   the alert clears.
5. **Documents** tab → upload a file, then open it (it streams back from R2).
6. **Vitals** tab → add a blood pressure reading (e.g. 126/92) → it plots on the chart and,
   with **Show categories** on, is labelled *Stage 2 hypertension*. Set the member's height
   in **Edit**, add two weights, and turn on **Show BMI & weight class** to see BMI, the
   shaded weight classes and the healthy-weight range. The BP reading's pulse also appears
   on the **Heart rate** card, where **Add heart rate** logs one on its own.
7. **Dashboard** → **Add a widget** → *Blood pressure* for yourself → it shows the latest
   reading and a chart; switch **1M / 3M / 1Y / All**, then use its **+** to log a reading and
   watch it update. Remove it from the widget's **⋮** menu.
   **Keep private** switch shows on every dialog. Add a record with it on: it shows a lock, and
   another user who doesn't manage that member (query `/api/records` with their session) doesn't
   see it.
8. **AI** page → **Get started** → choose access → **Create a token** → run the Claude Code or
   Gemini CLI command (or add the connector in ChatGPT / claude.ai) and ask for your emergency
   card. The request appears under **Activity**.

---

## Extending: tracking more than shots

The data model is generic. To track a new kind of record (dental, vision, therapy,
insurance…), go to **Settings → Add a record type**: give it a label, a
[Material icon](https://fonts.google.com/icons) name, and optional extra fields. New records of
that type immediately get a dynamic form and their own view — no code or schema change.
"Immunization" is just the first built-in type (records with `record_type.key = 'immunization'`).

---

## Architecture at a glance

| Concern        | Where |
| -------------- | ----- |
| SPA + API host | One Worker. `wrangler.jsonc` `assets.run_worker_first` sends `/api/*` and the AI paths (`/mcp`, `/oauth/*`, `/.well-known/oauth-*`) to the Worker; everything else is static assets, with `not_found_handling: "single-page-application"` for deep links. |
| API            | Hono app in `worker/index.ts`, routes in `worker/routes/*.ts`. |
| Auth           | Google sign-in through Supabase (step 6). `worker/routes/auth.ts` (public: `/api/auth/config`, `/session`, `/logout`) checks the Supabase token with Supabase's `/auth/v1/user`, admits only `users` rows or `OWNER_EMAIL`, and sets the `cc_session` cookie; D1 stores only its SHA-256. `sessionAuth` in `worker/auth.ts` guards every other `/api` route; `requireAdmin` guards `/api/users`. Dev bypass guarded by `DEV_MODE` and a loopback-client check. `csrf()` runs first and rejects cross-site form, multipart and text/plain writes. The SPA's `authGuard` sends signed-out visitors to `/login`; the SPA shell itself is static and holds no data. |
| Database       | D1 (`DB` binding). Schema in `migrations/0001_init.sql` plus later migrations. |
| Vitals         | Blood pressure, heart rate and weight readings in the `vitals` table (metric units; `measured_at` is wall-clock `YYYY-MM-DDTHH:MM`). Categories are computed in the browser by `src/app/core/health-metrics.ts`: 2025 AHA/ACC blood pressure stages (or 2024 ESC categories via the US/Europe toggle), WHO/CDC adult BMI, CDC BMI-for-age percentiles for ages 2–19 (`cdc-bmi-lms.ts`, generated from CDC's `bmiagerev.csv`), NICE waist-to-height ratio, resting heart rate ranges (AHA for adults, PALS by age for children). |
| Documents      | R2 (`DOCS` binding). Bytes in R2, metadata rows in D1. Uploads are capped at 25 MB. Only PDFs, raster images and plain text open inline; anything else (HTML, SVG and so on) downloads as `application/octet-stream`, so it can't run script on the app's origin. |
| Security headers | `public/_headers` sets the CSP, `X-Frame-Options`, `nosniff` and `Referrer-Policy` on the SPA. The CSP allows no inline script, so the production build turns off critical-CSS inlining (`optimization.styles.inlineCritical: false` in `angular.json`). |
| AI (MCP)       | `worker/ai/`. `@cloudflare/workers-oauth-provider` wraps the Hono app (OAuth discovery, client registration, `/oauth/token`; state in `OAUTH_KV`) and sends `/mcp` to an `@modelcontextprotocol/server` handler once the bearer token checks out. `/oauth/authorize` is the consent page in `worker/ai/oauth.ts`, using the `cc_session` cookie. Tools reuse the `worker/routes/*` handlers for validation, after a permission check in `worker/ai/access.ts`. |
| Frontend       | Angular 22 (standalone + signals) with Angular Material. `src/app/`. |
| PWA            | `public/site.webmanifest` (icons, including maskable ones) plus Angular's service worker (`@angular/service-worker`, configured in `ngsw-config.json`, enabled in production builds only, so `pnpm dev` on :4200 has none). It caches only the app shell, brand images and Google Fonts; it has no `dataGroups`, so `/api/*` (medical data) is never cached, and `navigationUrls` excludes `/api/**`, `/oauth/**`, `/mcp`, `/privacy` and `/terms` so document links, the AI consent page and the legal pages still reach the server. `src/app/core/pwa.service.ts` shows *Install app* in the account menu when the browser offers it and a *New version* dialog (*Refresh* / *Later*) when a new deploy is ready. `public/_headers` serves `ngsw-worker.js` and `ngsw.json` with `Cache-Control: no-cache` and gives the worker its own CSP that allows the font hosts. To test locally: `pnpm build && pnpm worker:dev`, then open :8787 (service workers need `localhost` or HTTPS). |

Visibility is **household-shared**: any invited user sees every family member's records in the
app. Only admins manage who can sign in. AI access is narrower: see step 9.

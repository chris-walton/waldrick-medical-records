# Setup & Deployment Runbook

CorgiCare (repo and Cloudflare resources named `waldrick-*`) is a single Cloudflare Worker that serves an Angular SPA **and**
a `/api/*` JSON API, backed by **D1** (database), **R2** (documents) and **Cloudflare
Access** (authentication).

This runbook takes you from a fresh clone to a deployed, Access-protected app.

---

## Prerequisites

- **Node 20+** and **pnpm** (this project uses pnpm; a `pnpm-workspace.yaml` approves the
  native build scripts — esbuild, workerd, sharp — so `pnpm install` runs them without
  prompting. If you ever see an "ignored build scripts" notice, run `pnpm approve-builds`.)
- A **Cloudflare account** (Free tier works for D1/R2 at small scale — confirm current limits)
  with **Zero Trust** enabled for Cloudflare Access.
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
pulling it.

## 5. First deploy

Deploy once so the Worker and its Custom Domain exist (Access is attached to the domain in the
next step). Because `wrangler.jsonc` declares the `medical.waldrickservices.com` and
`corgicare.waldricks.family` Custom Domains, this deploy also creates the DNS records and
provisions the TLS certificates automatically:

```bash
pnpm run deploy    # builds the Angular app, then `wrangler deploy`
# (use `pnpm run deploy`, not `pnpm deploy` — the latter is a built-in pnpm command)
```

The app will be reachable at **`https://medical.waldrickservices.com`** and
**`https://corgicare.waldricks.family`** once the certificates finish provisioning (usually a minute or two; it can take longer on first issuance).
`wrangler.jsonc` sets `workers_dev: false` and `preview_urls: false`, so there is no
`workers.dev` or preview URL: those would sit outside Cloudflare Access.

## 6. Protect it with Cloudflare Access

1. In the **Zero Trust dashboard** → **Access → Applications → Add an application →
   Self-hosted**.
2. Set the application domain to **`medical.waldrickservices.com`** (the Custom Domain from
   step 5), then **Add public hostname** for **`corgicare.waldricks.family`** on the same
   application. Both hostnames must live on one application: the Worker verifies a single
   `POLICY_AUD`, so a hostname on a separate Access application gets 401s from `/api/*`, and a
   hostname with no Access application serves the SPA shell to anyone.
3. Add a **policy** allowing your household (e.g. an *Emails* rule listing each person's
   email, or an *Email domain* rule).
4. Still in the application (**Access controls → Applications → Edit**), open the
   **Additional settings** tab (labelled **Advanced settings** in older dashboards) and scroll
   to **Cookie settings**. Set **SameSite attribute** to
   **Lax** (not Strict, which can cause redirect loops) and turn on **HttpOnly**. Access
   defaults to SameSite None. The Worker also rejects cross-site form posts (`csrf()` in
   `worker/index.ts`), but Lax stops the browser sending the Access cookie on them at all.
5. After creating it, open the application's **settings** and copy the **Application Audience
   (AUD) tag**.
6. In **`wrangler.jsonc`** set:
   - `POLICY_AUD` → the AUD tag
   - `TEAM_DOMAIN` → `https://<your-team-name>.cloudflareaccess.com`

   These are non-secret identifiers, so keeping them in `wrangler.jsonc` `vars` is fine.

## 7. Redeploy

```bash
pnpm run deploy
```

Visit the URL — you'll be redirected to your identity provider by Access, and after signing
in the app loads. The Worker independently validates the Access JWT on every `/api` request
(`worker/auth.ts`), so the API can't be reached without a valid Access session.

---

## Local development

Cloudflare Access only runs in front of the deployed Worker, so locally the Worker uses a
**dev bypass**: when `DEV_MODE=true` it skips JWT verification and treats the request as
authenticated by `DEV_USER_EMAIL`. This is configured in **`.dev.vars`** (gitignored) and is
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
| SPA + API host | One Worker. `wrangler.jsonc` `assets.run_worker_first: ["/api/*"]` sends only API calls to the Worker; everything else is static assets, with `not_found_handling: "single-page-application"` for deep links. |
| API            | Hono app in `worker/index.ts`, routes in `worker/routes/*.ts`. |
| Auth           | `worker/auth.ts` — validates the `Cf-Access-Jwt-Assertion` JWT with `jose` against `${TEAM_DOMAIN}/cdn-cgi/access/certs`, checking issuer + `POLICY_AUD`. Dev bypass guarded by `DEV_MODE` and a loopback-client check. `csrf()` runs first and rejects cross-site form, multipart and text/plain writes. |
| Database       | D1 (`DB` binding). Schema in `migrations/0001_init.sql` plus later migrations. |
| Vitals         | Blood pressure, heart rate and weight readings in the `vitals` table (metric units; `measured_at` is wall-clock `YYYY-MM-DDTHH:MM`). Categories are computed in the browser by `src/app/core/health-metrics.ts`: 2025 AHA/ACC blood pressure stages (or 2024 ESC categories via the US/Europe toggle), WHO/CDC adult BMI, CDC BMI-for-age percentiles for ages 2–19 (`cdc-bmi-lms.ts`, generated from CDC's `bmiagerev.csv`), NICE waist-to-height ratio, resting heart rate ranges (AHA for adults, PALS by age for children). |
| Documents      | R2 (`DOCS` binding). Bytes in R2, metadata rows in D1. Uploads are capped at 25 MB. Only PDFs, raster images and plain text open inline; anything else (HTML, SVG and so on) downloads as `application/octet-stream`, so it can't run script on the app's origin. |
| Security headers | `public/_headers` sets the CSP, `X-Frame-Options`, `nosniff` and `Referrer-Policy` on the SPA. The CSP allows no inline script, so the production build turns off critical-CSS inlining (`optimization.styles.inlineCritical: false` in `angular.json`). |
| Frontend       | Angular 22 (standalone + signals) with Angular Material. `src/app/`. |

Visibility is **household-shared**: any Access-authorized user sees every family member's
records.

# CorgiCare (Waldrick Medical Records)

Branded as **CorgiCare** (brand source: `docs/corgicare-brand-package/`). The repo, Worker, D1, R2 and domain keep their `waldrick-*` names.

A private, family medical-records tool. Track immunizations, an immunization/appointment
schedule, documents and alerts — broken down by family member, and extensible to any kind of
health record (medications, allergies, conditions, labs, dental, vision…), not just shots.

Runs as a **single Cloudflare Worker** that serves an **Angular** single-page app and a
`/api/*` JSON API, backed by:

- **D1** — SQLite database (family members, records, schedule, documents metadata, alerts)
- **R2** — document/file storage (scans, PDFs, images)
- **Supabase Auth** — Google sign-in, limited to Gmail addresses invited in Settings

## Features

- **Family members** — a profile per person; all records are scoped to a member.
- **Immunizations** — type, date received, where, plus dose/lot details.
- **Schedule** — what's due (boosters, checkups, refills); mark done to auto-log a record.
- **Alerts** — auto-generated from overdue/upcoming schedule items, plus manual alerts.
- **Documents** — upload to R2, download, attach to a member.
- **Extensible record types** — add new categories from Settings (label, icon, custom fields)
  with no code changes. Immunizations are just the first built-in type.
- **Family access** — admins invite each family member by Gmail and choose who else is an admin.
- **Private items** — a record, document, vitals reading, schedule item or alert can be kept
  private ("Keep private"). Only that person and their guardians see it; the rest of the family,
  admins included, and their AI apps don't.
- **AI** — an MCP server at `/mcp` lets ChatGPT, Claude or Gemini read and add records. Admins
  choose who may use it; each person picks what their AI can see and what it shares with the
  rest of the family's AI (for example an emergency card).
- **Installable app (PWA)** — install from the browser (account menu → *Install app* in
  Chrome/Edge, or *Share → Add to Home Screen* on iPhone) and it opens in its own window.

## Tech stack

Angular 22 (standalone components, signals, Angular Material) · Cloudflare Workers · Hono ·
D1 · R2 · Supabase Auth (Google sign-in).

## Quick start

```bash
pnpm install
# configure Cloudflare resources — see SETUP.md
pnpm dev           # ng serve (:4200) + wrangler dev (:8787), with a local auth bypass
```

Full provisioning and deployment steps — creating D1/R2, applying migrations, and setting up
Google sign-in through Supabase — are in **[SETUP.md](./SETUP.md)**.

## Project layout

```
src/app/            Angular app (core/, shared/, features/*)
worker/             Worker API: index.ts, auth.ts, db.ts, routes/*, ai/ (MCP server + OAuth)
migrations/         D1 schema + seed
wrangler.jsonc      Worker config: ASSETS, D1 (DB), R2 (DOCS), Supabase vars
proxy.conf.json     Dev proxy: ng serve → wrangler /api
pnpm-workspace.yaml pnpm build-script approvals (esbuild, workerd, …)
```

# Architecture

## Runtime

- **Next.js 16 App Router + TypeScript**: server components by default, route handlers under `app/api`.
- **Supabase**: Auth (SSR with `@supabase/ssr`, publishable key + RLS), PostgreSQL (migrations in `supabase/migrations/`),
  private Storage buckets (import staging, supplier attachments, evidence).
- **IMDS Tracker**: `private/imds-tracker.html` + `private/shared-master-sync.js`, served by `app/imds-tracker/route.ts`
  behind the same login. Its UI is approved; changes are fixes and integration only.
- Libraries: ExcelJS (workbook preview/export), Decimal.js (mass), Vitest (unit), Playwright (E2E + contrast audit).

## Modules (one login, one shell)

| Module | Route | Main code |
|---|---|---|
| Judgement: Judge table (Miko, decks per Error Type, piles To Judge / Waiting TMA / Judged, auto-judge panel), All cases, G-CATS Detail for TMA | `/judgement` | `components/judgement-workspace.tsx`, `lib/judgement/*` |
| Daily G-CATS Update (import, preview, commit, SharePoint fetch) | `/daily-update` | `components/import-workbook.tsx`, `app/api/imports/*` |
| Supplier Pre-check / Self-check | `/supplier-precheck` | `components/supplier-selfcheck.tsx`, `app/api/self-check/*`, `app/api/prechecks/*` |
| Follow-up & Campaigns (Tracker · Judgement · Custom) | `/follow-up` (Tracker → Follow-up uses the same hub) | `components/outreach/*`, `lib/outreach/*`, `lib/comm/quick.ts`, `lib/followup/*`, `app/api/automation/*`, `app/api/comm` |
| Substance References (CAS / GADSL / TSZ) | `/substances` | `lib/reference-data.ts`, `lib/cas.ts` |
| Judgement Rules: flow charts + error types & sources | `/rules` | `components/flow-library.tsx`, `lib/judgement/flows.ts` |
| Settings (account, judgement, tracker, team & access, system) | `/settings` | `components/settings-tabs.tsx` |
| IMDS Tracker (purple) | `/imds-tracker` | `private/*`, `app/api/imds-master/*` |

Command palette: Ctrl/⌘ K (modules, part / CAS / supplier search, theme).

## Judgement logic

- `lib/judgement/engine.ts`: deterministic checks (mass with Decimal.js, comments, HOLD guardrails).
- `lib/judgement/flows.ts`: G-CATS Manual Flow Ver.7 charts; `flowChart()` draws them for the Rules page by running
  the same code with every answer.
- `lib/judgement/auto.ts`: rule family per Error Type (`detectKind`) and the recommendation with its steps.
- `lib/judgement/review.ts`, `piles.ts`, `deck.ts`: what each card still needs and which pile it is in.
- Final OK/NG: a person, or auto-judge for owner-enabled families only (`docs/RULE_COVERAGE.md`). Error Type 19 is always HOLD.

## Main data flows

1. **Daily import**: upload to private staging → server finds the Error Log sheet/header → preview keeps raw row JSON
   (`raw_source`, keys `<header> [col N]`) → person commits → RPC merges source fields into the register.
   Identity is `code`; a row TMA has not coded yet gets the same key its code will have: Download Date (YYYYMMDD) +
   `No.` padded to 3 digits (`lib/judgement/source-key.ts`). Rows missing from a later export are kept; website edits
   are protected by per-field override flags.
2. **Judging**: card answers → `/api/judgement/*` re-runs the rules → save writes the AO–AW fields, change log and
   audit event → optional `EXCEL_UPSERT` job in `sync_outbox` for Power Automate.
3. **TMA package**: `/api/judgement/detail` builds the G-CATS Detail per part number (JSON or Excel). A person types the
   TMA-approved result into G-CATS; nothing is sent by the app.
4. **Tracker**: MD System / master uploads → `imds_master_*` tables → outbox → Power Automate writes the Excel Super
   Master; Excel edits come back through `/api/imds-master/sync-from-excel`.
5. **Supplier**: self-check parses the supplier's file, predicts the G-CATS checks, stores confirmations; follow-up
   e-mails go through one payload (`lib/followup/payload.ts`) to the e-mail flow.
6. **Automatic follow-ups**: Vercel Cron (24 daily jobs) → `/api/cron/followups` → per automation (`schedule.ts`):
   reminder to the TMMIN PIC, then `scheduled-run.ts` renders the template server-side (`render.ts`), resolves contacts
   from the Directory strata (`directory.ts`), adds PDF / Excel, the Tracker's saved Executive summary PDF (summary e-mails) and standard files
   (`library.ts`, unchanged) and hands each e-mail to the flow.

## API groups (`app/api`)

| Group | Purpose | Who |
|---|---|---|
| `access/*`, `auth/forgot`, `admin/*` | Access requests, password help, approvals, roles, notification recipients | Public forms (rate-limited) / admin |
| `imports/*`, `sharepoint/*` | Staged daily import, preview, commit, history; read-only SharePoint fetch | preparer / admin |
| `judgement/*` | evaluate, auto, autorun, bulk, memory, escalations, history, detail | internal roles per route |
| `register/*`, `approvals/finalize`, `tasks`, `evidence/*` | Register edits and export, finalisation RPC, tasks, private evidence | internal roles |
| `self-check/*`, `prechecks/*` | Supplier self-check and pre-check workflow | supplier (own code) / internal review |
| `followups`, `automation/*`, `suppliers/contacts` | Follow-ups, Power Automate dispatch / status / test, PIC directory | internal roles |
| `imds-master/*` | Tracker data, MD System import, master import/export, Excel reverse sync, automations (status / preview / draft / test reminder / send now), standard files | internal roles; reverse sync by shared secret |
| `cron/followups` | Weekly automatic follow-up (runs only on the saved WIB day/hour, once per slot) | Vercel Cron with `CRON_SECRET` |
| `reference` | CAS → GADSL / TSZ lookup | authenticated |

Routes check identity and role; RLS enforces record access. The service-role key is used only in server routes that
must create accounts or accept the Excel reverse sync.

## Trust boundaries

- No service-role key or Microsoft secret reaches the browser.
- CONFIDENTIAL and UNKNOWN sources are blocked at upload and must never enter code, prompts, tests or logs.
- Suppliers are isolated by `supplier_code` on their profile (RLS) and see only Self-check.
- No connection to IMDS, G-CATS, GXATS or MD System; no automatic SEND/ACCEPT. Microsoft Graph mail send and SharePoint
  write-back are not implemented (SharePoint fetch is read-only, `docs/SHAREPOINT_SETUP.md`).
- Power Automate: the app only hands off JSON; HTTP 202 means "handed off", not "delivered".

## Deployment

Vercel (web) + Supabase (data). `Dockerfile` / `docker-compose.yml` package the web app only for future self-hosting;
a Supabase-compatible Auth / PostgreSQL / Storage endpoint is still needed. Setup steps: `docs/PANDUAN_SETUP_LENGKAP_ID.md`.

## Communication foundation (`lib/comm`, used by Follow-up & Campaigns)

A channel- and provider-independent layer that the Tracker and other modules can call. IMDS is the first integration
(`lib/comm/imds.ts`); a training invitation works without any IMDS data.

| Piece | File | Notes |
| --- | --- | --- |
| Domain | `lib/comm/types.ts` | Campaign, versioned template revision, contact, consent (channel + purpose), file version, run → job → attempt. |
| Render and validation | `lib/comm/render.ts` | `{key}` for e-mail, `{{n}}` + parameter map for WhatsApp; required variables name field and recipient. |
| Approval | `lib/comm/approval.ts` | Hashes template, audience, files, schedule + limits, values and channel separately, so the UI can say what changed. The sender approves (owner decision 2026-11-29). The official WhatsApp API needs the provider's approval of the same revision. |
| Eligibility | `lib/comm/eligibility.ts` | No recorded consent needed; opt-out (withdrawn consent, STOP suppression) blocks; cross-channel cooldown, caps, cost cap. Runs when queuing and again right before dispatch. |
| Schedule | `lib/comm/schedule.ts` | Once, recurring, or relative to a campaign value (H-1); IANA time zone, quiet hours, skip dates; missed slots are reported, not sent late. |
| Outbox and worker | `lib/comm/outbox.ts`, `store.ts`, `supabase-store.ts` | Unique run per campaign + slot, stable idempotency key, atomic claim with a fencing token (`comm_claim_jobs`), hand-off recorded before the request, UNKNOWN for ambiguous results, no blind retry. |
| Providers | `lib/comm/providers/*` | Adapter interface; `MockProvider` for tests; `WhatsAppCloudProvider` (Cloud API, Graph version pinned by `COMM_WA_GRAPH_VERSION`, default v23.0, contract-tested with a stubbed fetch only). |
| Webhooks | `lib/comm/webhook.ts`, `app/api/comm/webhooks/whatsapp` | `X-Hub-Signature-256` over the raw body; dedup on message id + status; forward-only status (read implies delivered). |
| Quick send | `lib/comm/quick.ts`, `/api/comm` action `quick-send` | Message + recipients (or every IMDS supplier) → approved, active campaign; test (only to me), blast now (planned at once, e-mail handed to Power Automate in the same request) or schedule (once / weekly). |
| E-mail provider | `lib/comm/providers/power-automate-email.ts` | The supplier e-mail flow (payload v2); 202 = handed off. |
| API and UI | `app/api/comm`, `app/api/comm/worker`, `components/outreach/*` | Hub: scope (Tracker / Judgement / Custom) → Who needs follow-up · Email · WhatsApp · Templates → Manual or Automate (sender, recipients, message & drag-and-drop files, test → blast → schedule, your automations). Templates: settings key `outreach_templates` (`lib/outreach/templates.ts`); Tracker e-mail templates and rules stay in `followup_config` (`tracker-automations.tsx`, `tracker-rules.tsx`). Recipients from the database: `recipient-picker.tsx`. The purple Tracker (`private/shared-master-sync.js`) shows the same menu and sends WhatsApp → Automate through `quick-send`. |

Schema: `supabase/migrations/20261129010000_communication_foundation.sql` (additive; rollback = drop the `comm_*` objects).

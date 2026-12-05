# PROJECT_MEMORY.md — MakersCorner / AI Talent Recruitment Platform

Persistent working memory for AI agent sessions. **This file survives between sessions.**
`AGENTS.md` points here, so read this file before doing any work in this project.

---

## 0. Rules for whoever works here next

1. **Read this file first**, then `AGENTS.md`, then `DESIGN_SYSTEM.md` before touching UI.
2. **Append, never rewrite.** Add a new entry at the bottom of the Session Log with the date,
   what you changed, which files, and what you verified. Do not delete or reorder older entries.
3. If an analysis finding from a previous session turns out to be wrong, add a correction entry
   instead of editing the old one. History is the point.
4. Keep entries short and factual: goal → files touched → verification → follow-ups.
5. `work_progress_tracker.xlsx` belongs to the user. Do not overwrite it; mirror anything
   important into the Session Log here instead.

---

## 1. Project snapshot (verified 2026-12-04)

- **What it is:** an AI recruitment platform with three portals — Employer, Candidate,
  Platform Admin — plus a public marketing/job-application site.
- **Product name in code/UI:** "MakersCorner — Intelligence OS" (`src/app/App.tsx` sets `document.title`).
- **Frontend:** React 19 + TypeScript 5.7 + Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`, no config
  file needed), `react-router` v7, `lucide-react` icons, `recharts` charts.
- **Backend:** `server/` — Express 4 + Prisma 6 + PostgreSQL, JWT auth (`jsonwebtoken`), `zod`
  validation, `bcryptjs`, `multer` uploads, `nodemailer`/`imapflow`/`mailparser` for email ops,
  `pdf-parse`/`mammoth` for resume parsing, `docxtemplater`/`pizzip` for generated documents.
- **Local DB:** `docker-compose.yml` runs `postgres:16-alpine` (db `makerscorner`, user/pass
  `postgres`/`postgres`) on `127.0.0.1:5432`; server listens on `:4000`. There is also an
  `embedded-postgres` dev dependency plus `server/.pgdata`, so the DB can run without Docker.
- **Deploy/infra:** `Dockerfile`, `infra/main.bicep` (Azure), `.github/workflows/ci-cd.yml`,
  `scripts/deploy.js` (runs build then deploy).
- **Scripts (root):** `dev` (vite), `build` (vite build + copy `index.html`→`404.html` for SPA
  hosting), `preview`, `deploy`, `format` (oxfmt).
- **Scripts (`server/`):** `dev` (tsx watch), `db:start`, `build` (tsc), `start`, `typecheck`,
  and `prisma.seed` = `tsx prisma/seed.ts`.

## 2. Frontend structure

```
src/
  main.tsx                 entry, imports index.css, mounts App
  index.css                Tailwind import + all CSS custom properties / component classes
  app/
    App.tsx                AuthProvider > AppStateProvider > InterviewCalendarProvider > Router
    routes.tsx             all routes, lazy-loaded pages, role guards
    shells.tsx             picks AppShell + nav for employer | candidate | admin
  components/
    ui.tsx                 Button, Input, Select, Card, Badge, Avatar, Progress, Modal, EmptyState
    AlgorithmBreakdownCard.tsx
    layout/AppShell.tsx    three layout modes persisted in localStorage (tn-nav-layout)
    layout/nav.tsx         employerNav / candidateNav / adminNav
    calendar/, interviews/
  context/
    AuthContext.tsx        JWT session, login/register/changePassword/logout/refreshMe
    AppStateContext.tsx    jobs/candidates/applications/resumes/profile, server-first w/ cache
    InterviewCalendarContext.tsx
  pages/                   ~30 page files (see routing map below)
  data/                    (currently empty)
```

### Routing map (`src/app/routes.tsx`)

- **Public:** `/` (PublicHomePage), `/jobs/:id`, `/apply/:jobId`, `/status` + `/status/:trackingId`,
  `/refer`. `/login`, `/employer/login`, `/candidate/login` all redirect to `/?login=1`.
- **Auth:** `/employer/register`, `/candidate/register`, `/employer/forgot`, `/candidate/forgot`;
  `/employer/onboarding` and `/candidate/onboarding` redirect to the dashboards.
- **Employer** (`/employer/*`, guarded): index dashboard, `jobs`, `jobs/new`, `candidates`,
  `candidates/:id`, `search`, `matching`, `pipeline`, `outreach`, `communication`, `interviews`,
  `calendar`, `agents`, `billing`, `offers`, `placements`, `compare`, `analytics`, `automations`,
  `ux-analysis`, `referrals`, `ingestion`, `settings`. Also `/enterprise` under the same shell.
- **Candidate** (`/candidate/*`, guarded): index dashboard, `jobs`, `radar`, `companies`,
  `application-studio`, `applications`, `offers`, `profile`, `resume`, `assistant`, `interviews`,
  `calendar`, `ux-analysis`, `settings`.
- **Admin** (`/admin/*`, guarded): index dashboard, `agents`, `organizations`, `users`,
  `subscriptions`, `interviews`, `calendar`, `automations`, `integrations`, `analytics`,
  `security`, `audit`, `ux-analysis`, `settings`.
- `*` renders an inline `NotFoundPage`. Router uses `basename: import.meta.env.BASE_URL`.

### Role guards

`EMPLOYER_ROLES = RECRUITER, HIRING_MANAGER, INTERVIEWER, COMPANY_ADMIN, SUPER_ADMIN`;
`CANDIDATE_ROLES = CANDIDATE, SUPER_ADMIN`; `ADMIN_ROLES = SUPER_ADMIN`.
`getDashboardPathForRole()` in `AuthContext` is the single place that maps role → landing page.

## 3. Backend structure

```
server/src/
  index.ts        Express app, middleware, route mounting, static SPA serving, error handler
  routes/         auth, jobs, applications, resumes, candidates, messages, offers, interviews,
                  ai, admin, settings, team, notifications, intelligence, placements,
                  emailOps, ingestion, publicPortal, referrals, outreach
  middleware/ , services/ , lib/
server/prisma/    schema.prisma, seed.ts, migrations/
server/templates/ , server/uploads/ , server/dist/
```

API mount points (from `server/src/index.ts`): `/api/auth`, `/api/jobs`, `/api/applications`,
`/api/resumes`, `/api/candidates`, `/api/messages`, `/api/offers`, `/api/interviews`, `/api/ai`,
`/api/admin`, `/api/settings`, `/api/team`, `/api/notifications`, `/api/intelligence`,
`/api/placements`, `/api/email`, `/api/ingestion`, `/api/public`, `/api/referrals`,
`/api/outreach`. JSON body limit is 2 MB. In production with `SERVE_STATIC=true` the server serves
the built SPA and falls back to it for non-API routes.

## 4. Data flow & persistence

- **Server is the source of truth.** `AppStateContext` fetches `/api/jobs`,
  `/api/candidates`, `/api/applications`, `/api/resumes` (and `/api/candidates/me` for candidates)
  and maps API records into view models via `mapApiJob` / `mapApiCandidate` /
  `mapApiApplication` / `mapApiResume`.
- **localStorage is a per-user cache**, keyed `tn-app-state-v1-<userId>-{jobs,candidates,apps,resumes,profile}`.
  Cache is cleared on user switch and on logout (`clearUserScopedCache` in `AuthContext`).
- **Interview calendar** caches under `tn-interview-calendar-v1-<userId>`.
- **Auth** stores `tn-auth-token` + `tn-auth-user`. Tokens are JWT; `exp` is checked and a token
  whose `sub` does not match the cached user is rejected. `demo-local-*` tokens are treated as
  unauthenticated. Cross-tab sync is handled via the `storage` event.
- **Client-side-only concepts** (not persisted server-side): candidate `folders`, some UI tab
  state, nav layout. These must be preserved when server data replaces a list — the existing code
  keeps a `Map` of folders for exactly this reason.

## 5. Conventions & invariants (do not break these)

- **No fabricated data.** This codebase has been deliberately cleaned of invented values. Comments
  reference ticket numbers; treat each as a regression test you must not undo:
  - `#71` shortlist counts come from the server, not zero.
  - `#72` candidate `source` is empty because the DB has no sourcing channel.
  - `#73`/`#74`/`#75` no fake compatibility breakdown, evidence badges, or timelines.
  - `#76` match score is computed server-side and re-read after creation.
  - `#77` no default resume file size.
  - `#78` unknown job status maps to `Draft`, never `Active`.
  - `#79` folders survive a server list refresh.
  - `#80` profile PATCH sends only whitelisted fields (`PROFILE_FIELDS`).
  - `#81` a failed profile save rolls the UI back to the previous value.
  - `#82` failed note save removes the just-inserted note, not a duplicate.
  - `#83`/`#84` rollbacks read from latest-value refs, not stale closures.
  - `#85` failed withdraw re-inserts at the original index, clamped.
  - `#86`/`#87` `addJob` awaits the server and returns `null` on failure (no phantom navigation).
  - `#97` HTTP 403 on `/api/auth/me` keeps the session; only 401 destroys it.
  - `#98` password change never persists a token without a user.
  - `#99` storage readers must not mutate localStorage during render.
- **Optimistic updates always have rollback + `syncError`.** New mutations should follow the same
  pattern: apply locally, call API, roll back and surface `setSyncError` on failure.
- **Temp IDs** are prefixed `cand-`, `app-`, `job-`, `cv-ver-`; code checks these prefixes before
  calling the API. Keep that convention for new entities.
- **Keep fast/quick logins in `PublicHomePage.tsx`:** Never remove the dev Quick Login buttons
  (`import.meta.env.DEV`). They must stay wired to:
  - Employer / Organization (iSpatial Techno Solution): `enterprise@ispatialtech.com`
  - Candidate (Sri Charan): `sri.charan@email.com`
  - Admin (IST): `ist@talentnetwork.ai`
- **UI must use design tokens**, not hardcoded hex. Palette and component classes are documented in
  `DESIGN_SYSTEM.md`; CSS variables live in `src/index.css` under `:root` and `[data-theme="dark"]`.
- **Headings** `'Plus Jakarta Sans', 'Manrope', sans-serif` with `letter-spacing: -0.028em`.
  **Body/UI** `'Inter', -apple-system, BlinkMacSystemFont, 'DM Sans', sans-serif`.
- **Reuse `src/components/ui.tsx`** primitives and `lucide-react` icons for new pages.
- **Global element styles go in `@layer base { ... }`** in `src/index.css`, otherwise they beat
  Tailwind utilities.
- Pages are default-exported? **No** — routes import named exports (`m.EmployerDashboard`), and
  pages with several screens live in shared files (`EmployerPages.tsx`, `AdminManagementPages.tsx`,
  `AdminPlatformConsoles.tsx`, `CandidateFeaturePages.tsx`, `AuthPages.tsx`).

## 6. Environment notes

- The agent sandbox on this machine (2026-12-04) **had no `bash`**, so terminal commands failed with
  "Bash is required but was not found". File reads/writes and code search worked with **absolute
  paths**. If you hit the same thing, either use absolute paths with the file tools, or install Git
  for Windows / set `CODEBUFF_GIT_BASH_PATH`.
- A Vite dev server is expected to be already running per `AGENTS.md` (default port 8443) inside
  Figma Make; do not start a competing one unless the user asks.
- `server/.env` exists (real secrets) — never print or commit its values. Use `server/.env.example`
  as the reference for required keys.

## 7. Known gaps / possible next work (unverified, from a read-only pass)

- `src/data/` is empty — there is no seeded demo data on the frontend; empty states are the norm.
- `EmployerPages.InterviewsPage` renders both `/employer/interviews` and `/employer/calendar`.
- `/employer/ux-analysis` and `/candidate/ux-analysis` and `/admin/ux-analysis` all reuse
  `UxAnalysisPage`, which looks like an internal review page shipped in the product nav.
- `server/src/routes` has 20 routers; there is no generated API reference for the frontend team.
- No test files were detected in the repo — verification is `tsc` / `vite build` only.

---

## 8. Session Log

> Newest entries at the bottom. Format: `### YYYY-MM-DD — <short title>` then bullets.

### 2026-12-04 — Initial project analysis + memory system bootstrap

- **Goal:** user asked for a file that records what an agent did/analyzed so it persists across
  sessions.
- **Created:** this `PROJECT_MEMORY.md`.
- **Updated:** `AGENTS.md` — added a short "Persistent memory" section at the top pointing here and
  telling future sessions to append to the Session Log.
- **Analyzed (read-only):** `AGENTS.md`, `CLAUDE.md`, `DESIGN_SYSTEM.md`, root `package.json`,
  `docker-compose.yml`, `server/package.json`, `src/app/{App,routes,shells}.tsx`,
  `src/context/{AuthContext,AppStateContext}.tsx`, directory layout of `src/`, `server/src`,
  `server/prisma`, `.github/workflows`.
- **No source code was changed** in this session.
- **Verification:** none applicable — documentation-only change; no build or typecheck was run
  (and the sandbox had no shell to run one).
- **Follow-ups / open questions:** the purpose of `work_progress_tracker.xlsx` and whether it should
  be mirrored into this log; whether `UxAnalysisPage` is meant to be visible to real users.

### 2026-12-04 — Static bug audit (user asked for 100+ bugs)

- **Goal:** find at least 100 defects, read-only, no code changes.
- **Read (whole or in part):** all 20 `server/src/routes/*.ts`, `index.ts`, middleware, every
  `server/src/lib/*.ts`, every `server/src/services/*.ts` (except `offerDocxGenerator.ts`), all
  three frontend contexts, `src/app/*`, `components/layout/nav.tsx`, and the public/auth/offers/
  settings pages.
- **Delivered:** a numbered report of ~110 findings (criticals first) in the chat.
- **Highest-severity confirmed by reading:** cross-tenant candidate leak and arbitrary-recipient
  email sending in `routes/outreach.ts` and `routes/emailOps.ts`; SSRF gaps in `lib/urlSafety.ts`
  (IPv4-mapped IPv6, decimal IPs); `EmployerSettingsPage` wiping saved API keys on every save;
  employer self-registration blocked in `AuthPages.tsx`; client-only interview slot release.
- **Verification:** none runnable — sandbox still has no bash (`run_terminal_command` fails), so no
  `tsc`/`vite build` and no runtime confirmation. Findings are static-analysis only.
- **No source files changed**; only this log appended.

### 2026-12-04 — Add a verification entrypoint (shell)

- **Goal:** user asked for a shell so the agent can actually verify changes.
- **Added:** `scripts/verify.sh` (frontend `tsc --noEmit` → server `tsc --noEmit` → optional
  `vite build`), `scripts/verify.cmd` (Windows launcher that finds Git Bash or honours
  `CODEBUFF_GIT_BASH_PATH`), and `VERIFY.md` (commands + the one-time host setup).
- **Updated:** root `package.json` — new `typecheck`, `typecheck:server`, `verify`, `verify:build`
  scripts; `AGENTS.md` — a short "Verification" section so future sessions know the entrypoint.
- **Blocker (unchanged):** the executor still cannot start, so nothing was executed. `bash` is not
  on PATH, `C:/Program Files/Git` does not exist, and `C:/Windows/System32/bash.exe` is the WSL
  stub that the harness ignores. The host must install Git for Windows or set
  `CODEBUFF_GIT_BASH_PATH=C:\Program Files\Git\bin\bash.exe` and restart the session.
- **Verification:** not run — no shell available. Scripts are unexecuted and therefore unproven.


### 2026-12-04 — Defect verification + prioritized fix plan implementation

- **Goal:** verify all 115 claimed defects against the codebase, then implement the prioritized fix list (#51–53, #107–110, #111–112, #34–38, #67–72, #10) and resolve baseline server typecheck errors.
- **Files touched (backend):** `server/src/routes/candidates.ts` (Prisma JSON cast on `scoreBreakdown`), `server/src/routes/settings.ts` (narrowed `secretValue` key type), `server/src/routes/jobs.ts` (server-side `?q=` filtering + cookie token support in `parseOptionalUser`), `server/src/routes/team.ts` (weak-password check + `DELETE /api/team/:id`), `server/src/routes/offers.ts` (required `applicationId` on `POST /api/offers`, derived candidate/role from application), `server/src/routes/admin.ts` (org-scoped `resumesCount`/`candidatesCount`/`sourcedEmailsCount`, direct funnel counts without `Math.max`, SSRF-checked webhook URL + real `HEAD` reachability check in `/integrations/sync`), `server/src/middleware/auth.ts` + `server/src/routes/auth.ts` (`tn_session` `httpOnly` cookie + `extractRequestToken` + `GET /me` session restoration), `server/scripts/backfill-offer-candidates.ts` (new one-off backfill script).
- **Files touched (frontend):** `src/lib/authToken.ts` (new centralized in-memory token store), `src/context/AuthContext.tsx`, `src/context/AppStateContext.tsx`, `src/context/InterviewCalendarContext.tsx`, `src/app/App.tsx` (keyed `AppStateProvider` / `InterviewCalendarProvider` by `user.id:user.role`), `src/pages/PublicHomePage.tsx`, `src/pages/PublicJobPage.tsx`, `src/pages/PublicApplyPage.tsx`, `src/pages/AuthPages.tsx`, `src/pages/EmployerSettingsPage.tsx`, `src/pages/EmployerOffersPage.tsx`, `src/pages/AdminManagementPages.tsx`, `src/pages/AdvancedSearchPage.tsx`, `src/pages/EmployerComparePage.tsx`, `src/pages/EmployerPlacementsPage.tsx`, `src/pages/EmployerReferralsPage.tsx`.
- **Verification:** `npm run typecheck` (`tsc --noEmit` frontend, exit 0), `npm run typecheck:server` (`tsc --noEmit` server, exit 0), and `npm run build` (`vite build` + `404.html`, exit 0) all passed after the final edit.

### 2026-12-04 — WhatsApp Business CRM module

- **Goal:** build a Meta WhatsApp Business Cloud API CRM module inside the platform (with Sandbox Mock Mode for local testing).
- **Schema (`server/prisma/schema.prisma`):** added `WhatsAppConfig`, `WhatsAppContact`, `WhatsAppMessage`, and `WhatsAppTemplate` (org-scoped, with `prisma generate`).
- **Backend:** added `server/src/services/whatsappService.ts` (Meta Cloud API v21.0 + Mock fallback, E.164 normalization, default templates) and `server/src/routes/whatsapp.ts` mounted at `/api/whatsapp` in `server/src/index.ts` (webhook verification + inbound/status handler, encrypted Cloud API config, contacts/pipeline CRUD, candidate sync, 1:1 chat, inbound simulator, AI reply drafting, templates, and opt-out-aware broadcasts).
- **Frontend:** added `src/pages/WhatsAppCrmPage.tsx` (Shared Team Inbox & Pipeline, Templates & Broadcasts, Cloud API Config modal), wired `/employer/whatsapp` in `src/app/routes.tsx` and `WhatsApp CRM` in `src/components/layout/nav.tsx`.
- **Verification:** `npm run typecheck` (`FE_EXIT=0`), `npm run build` (`BUILD_EXIT=0`), and `npm run typecheck:server` (`tsc --noEmit`) verified after final edits.

### 2026-12-04 — Docker-only local DB cleanup

- **Goal:** standardize local DB on Docker PostgreSQL (`makerscorner-postgres`) only, remove unwanted Docker containers and `embedded-postgres`, and keep cloud `externalDatabaseUrl` + Azure PostgreSQL fallback in `infra/main.bicep`.
- **Docker:** removed `exciting_shirley`, `determined_cohen`, `funny_proskuriakova`, and `makerscorner-app`; kept only `makerscorner-postgres` (`postgres:16-alpine`).
- **Files removed/updated:** deleted `server/scripts/start-pg.mjs` and `server/.pgdata`; removed `db:start` and `embedded-postgres` from `server/package.json`.
- **Verification:** `npm run typecheck:server` passed (`BE_EXIT=0`); `docker ps -a` shows only `makerscorner-postgres`.

### 2026-12-05 — Security audit & hardening (10-point checklist)

- **Goal:** audit the codebase against [founder_labs_vibe_coded_app_security_guide.pdf](file:///C:/Users/SRI%20CHARAN/Downloads/founder_labs_vibe_coded_app_security_guide.pdf) and implement fixes for identified gaps.
- **Files touched:**
  - `server/src/index.ts`: captured `req.rawBody` in `express.json` `verify` hook for webhook HMAC verification; added defense-in-depth CSRF Origin/Referer check for cookie-authenticated state-changing `/api` requests; added `referrerPolicy` to `helmet`; changed HTTP logger from `req.originalUrl` to `req.path` so query tokens are not logged.
  - `server/src/routes/whatsapp.ts`: added `X-Hub-Signature-256` HMAC-SHA256 verification on `POST /webhook` using `WHATSAPP_APP_SECRET` (rejects unsigned payloads in production); added `crypto.timingSafeEqual` for `GET /webhook` token check and `text/plain` bounded challenge response; removed dangerous `findFirst()` fallback when `phone_number_id` is missing; added `waMessageId` idempotency check to prevent duplicate inbound messages on retries; added `webhookRateLimiter`; restricted `webhookVerifyToken` in `GET /config` to `COMPANY_ADMIN` / `SUPER_ADMIN`.
  - `server/src/routes/admin.ts`: added explicit `requireRole(...([...EMPLOYER_ROLES, "SUPER_ADMIN"] as UserRole[]))` to `GET /analytics` and `GET /agent-runs`.
  - `server/src/routes/resumes.ts`: added `resumeUploadLimiter` on `POST /upload` and `Cache-Control: private, no-store` on `GET /:id/download`.
  - `server/.env.example`: documented `WHATSAPP_APP_SECRET` and `WHATSAPP_VERIFY_TOKEN`.
- **Verification:** `npm run typecheck` (exit 0), `npm run build` (exit 0), and `npm run typecheck:server` (exit 0, re-run after final edit to `admin.ts`).

### 2026-12-05 — End-to-end Naukri-style Recruiter Messaging, NVite Requests & Candidate Inbox

- **Goal:** replace mock toast/local-state messaging & NVite buttons with a connected backend + UI flow across Employer Communication, Resdex Search, Manage Jobs & Responses, and a new Candidate Messages & Invites inbox.
- **Files touched:**
  - `server/src/routes/messages.ts`: added `GET /api/messages/threads/me` (candidate threads + `OutreachRecipient` invites, or org threads for employers), `POST /api/messages/nvite` (creates `OutreachCampaign` + `OutreachRecipient` + `MessageThread` + `Message` with optional Email via `sendDirectEmail` and WhatsApp via `sendWhatsAppMessage`), `PATCH /api/messages/nvite/:recipientId/respond` (candidate Accept/Decline + thread reply), and allowed employers to initiate threads with candidates even before an application exists while allowing candidates to view/reply when an invite or thread exists.
  - `src/pages/EmployerPages.tsx`: wired `CommunicationPage` to `/api/messages/threads/me`, `GET /api/messages/:candidateId`, and `POST /api/messages` with In-App/Email/WhatsApp channel selection; wired `JobsPage` bulk `Send NVite` and `Contact Candidate` modal to `POST /api/messages/nvite`; updated `CandidateProfilePage` Message button to pass `?candidateId=`.
  - `src/pages/AdvancedSearchPage.tsx`: wired the `Send NVite` modal (editable subject, body, and channel selector) to `POST /api/messages/nvite`.
  - `src/pages/CandidateMessagesPage.tsx` (new), `src/app/routes.tsx`, `src/components/layout/nav.tsx`: added `/candidate/messages` (`Messages & Invites`) for candidates to view/accept/decline recruiter NVite requests and reply 1:1.
- **Verification:** `npm run typecheck` (`FE=0`), `npm run typecheck:server` (`BE=0`), and `npm run build` (`BUILD=0`) all passed after final edits.

### 2026-12-05 — 17-item bug fix pass (stages, tenant scoping, auth/me, messaging, WhatsApp)

- **Goal:** fix all 17 reported high/medium/lower-severity bugs across frontend and backend.
- **Files touched:**
  - `src/context/AppStateContext.tsx`: normalized spaces/hyphens in `mapApplicationStage` and widened `CandidateApplication["stage"]` so `Under review`, `Assessment`, `Offer Released`, `Hired`, `Joined`, `Rejected`, and `Withdrawn` map accurately instead of falling back to `"Applied"`.
  - `src/pages/EmployerPages.tsx`: replaced invalid stage options in `JobsPage` (`Contacted`, `Interview Scheduled`, `On Hold`) with canonical `ALLOWED_STAGES`; updated `Under review` tab and derived `viewStatus` (`New`, `Not viewed`, `Action pending`, `Active`) so `responseFilter` works.
  - `src/pages/CandidateMessagesPage.tsx`: fixed `activeThread` fallback so opening a 1:1 thread from an invite with no prior thread targets that exact organization instead of `threads[0]`.
  - `server/src/routes/candidates.ts`: linked `POST /api/candidates` to the caller's org via `messageThread` and included `messageThreads` in `GET /api/candidates` scoping so newly added candidates stay visible; returned `409` instead of leaking another tenant's existing candidate profile; removed fabricated `"30 days"` default `noticePeriod`.
  - `server/src/routes/auth.ts`: `GET /api/auth/me` now echoes `token` only when sent via `Authorization: Bearer` header, never from the `httpOnly` `tn_session` cookie.
  - `server/src/routes/messages.ts`: `GET /:candidateId` for candidates without `?organizationId` now returns their latest thread (or empty) instead of 400; made `OutreachRecipient` email matching case-insensitive; validated `channel` enum; returned `400` on `POST /nvite` with `channel: "WHATSAPP"` when candidate has no phone.
  - `server/src/lib/routeHelpers.ts`, `server/src/routes/whatsapp.ts`, `src/pages/WhatsAppCrmPage.tsx`: added `ForbiddenError` (403) for `resolveCallerOrgId`; switched `GET /contacts/:id/messages` to `desc` + `take` + `reverse` paging and moved unread-count reset to `POST /contacts/:id/read`; disabled `/simulate-inbound` in production; returned `404` when `broadcast` `templateId` does not resolve.
- **Verification:** `npm run typecheck` (`FE=0`), `npm run typecheck:server` (`BE=0`), and `npm run build` (`BUILD=0`) all passed after final edits.

### 2026-12-05 — Second bug audit (read-only, focused on the newest code)

- **Goal:** user asked again to "find the bugs"; this pass audits the code added since the
  earlier report (NVite messaging, WhatsApp CRM, offers) plus the core state/context layer.
- **Tooling:** shell works now; `bash scripts/verify.sh` passes both typechecks (FE + server),
  so all findings below are logic/runtime defects, not compile errors.
- **Confirmed findings (static, not reproduced against a live DB):**
  - `mapApplicationStage` (`src/context/AppStateContext.tsx:257`) compares `UNDER_REVIEW`-style
    strings, but `server/src/lib/stages.ts` stores `Under review` / `Offer Released` / `Hired` /
    `Rejected`; every such stage maps to "Applied" in candidate-facing views.
  - Jobs & Responses status dropdown (`src/pages/EmployerPages.tsx:947`) offers `Contacted`,
    `Interview Scheduled`, `On Hold`, which `PATCH /api/candidates/:id/stage` rejects via
    `isAllowedStage` (400) → optimistic toggle then rolls back.
  - `POST /api/candidates` (`server/src/routes/candidates.ts:422`) returns any existing candidate
    profile for a known email (cross-tenant disclosure), and newly created candidates have no
    application link, so `GET /api/candidates` (org-scoped by application) drops them right after
    the client re-sync.
  - `CandidateMessagesPage` picks `threads[0]` when the selected org has no thread, so an
    invite-only org displays another org's conversation while replies post to the selected org.
  - `GET /api/whatsapp/contacts/:id/messages` (`server/src/routes/whatsapp.ts:592`) takes the
    oldest 200 messages (`orderBy asc` + `take`), hiding recent messages in long chats.
  - `GET /api/auth/me` echoes the httpOnly `tn_session` token in the JSON body
    (`server/src/routes/auth.ts:576`), defeating the httpOnly cookie's XSS protection.
  - Minor: case-sensitive invite email match (`messages.ts:87`), fabricated `noticePeriod:
    "30 days"` on profile create (`candidates.ts:230`), `resolveCallerOrgId` 500-instead-of-403,
    WhatsApp `simulate-inbound` enabled in production, broadcast silently downgrading a missing
    template to TEXT, and response filters keyed on a hardcoded `viewStatus: "Active"`.
- **No source files changed** in this session; only this log appended.
- **Verification:** `bash scripts/verify.sh` → `verify: OK` (no build run).

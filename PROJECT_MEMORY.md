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

### 2026-12-06 — Light Sky Blue palette + Hybrid Inline/Slide-Over UX on Candidate Profile

- **Goal:** update global palette to Light Sky/Cerulean Blue (`#0369A1`), redesign `/candidate/profile` with `unslop` craft, and replace pop-up modals with Hybrid Inline + Slide-Over + Enter-to-Add + 1-Click Resume Autofill.
- **Files touched:**
  - `src/index.css`: updated `:root` palette to `#0369A1` primary / `#075985` hover / `#E0F2FE` soft tint on `#F8FAFC` canvas.
  - `src/pages/CandidatePages.tsx`: redesigned `CandidateProfileSelfPage` with inline expandable forms (Basic details, Career preferences, Summary, Competitive exams, Academic achievements), right-side Slide-Over Drawer with sticky Save/Cancel footer (Education, Employment, Internships, Projects, Accomplishments), instant Enter-to-add inputs (Skills, Languages), preserved per-section drafts, inline validation, and 1-click "Autofill from resume".
  - `server/src/routes/resumes.ts`, `server/src/services/aiProvider.ts`: exported `extractSkillsHeuristic` and added deterministic `GET /api/resumes/autofill` (no LLM required).
- **Verification:** `npm run typecheck` (exit 0), `npm run build` (exit 0), and `npm run typecheck:server` (exit 0) all passed.

### 2026-12-06 — Post-login Candidate Profile Completion Nudge popup

- **Goal:** show a compact, illustrated post-login reminder popup for candidates with incomplete profile/resume details, with 1-click navigation to Profile and Resume Vault.
- **Files touched:**
  - `public/images/profile-completion-nudge.jpg`: generated minimal Light Sky Blue editorial career-dossier illustration.
  - `src/components/ProfileCompletionNudge.tsx` (new): checks core profile fields (`headline`, `city`, `skills`, `summary`, `experience`, `resumeVersions`) once per login session and displays readiness %, missing chips, **Complete profile** (`/candidate/profile`), and **Upload resume** (`/candidate/resume`) actions.
  - `src/app/shells.tsx`: mounted `ProfileCompletionNudge` inside the Candidate shell.
  - `src/context/AuthContext.tsx`: cleared `tn-profile-nudge-*` `sessionStorage` keys on login/logout so the prompt triggers after every login when details are missing.
- **Verification:** `npm run typecheck` (`FE=0`) and `npm run build` (`BUILD=0`) passed after final edits.

### 2026-12-06 — Blended Profile UI + RAG open-pool fix + PDF v2 parser fix

- **Goal:** fix `pdf-parse` v2 binary text corruption, open `searchCandidatesRAG` to discoverable uploaded-resume candidates, strengthen dark borders, and blend the previous circular-ring + checklist header with the new Light Sky Blue Hybrid Inline + Slide-Over UI on `/candidate/profile`.
- **Files touched:** `server/src/services/resumeParser.ts`, `server/src/routes/resumes.ts`, `server/src/services/ragSearch.ts`, `src/index.css`, `src/pages/CandidatePages.tsx`.
- **Verification:** `npm run typecheck` (`FE=0`), `npm run typecheck:server` (exit 0), and `npm run build` (`BUILD=0`) passed.

### 2026-12-06 — Admin Google/Outlook Mail, Candidate Registration Email & Login OTP

- **Goal:** add Google & Outlook SMTP config in Admin Global Settings, send welcome emails on candidate registration, and add 6-digit Email OTP login alongside password login for candidates.
- **Files touched:**
  - `server/prisma/schema.prisma`: added `LoginOtp` model + migration `20261205190145_add_login_otp`.
  - `server/src/routes/auth.ts`: added welcome email on `POST /register`, plus rate-limited `POST /otp/request` and `POST /otp/verify` (SHA-256 hashed 6-digit codes, 10-min expiry, max 5 attempts, generic non-enumerating response).
  - `src/pages/AdminPlatformConsoles.tsx`: added **Platform Mail Delivery (Google & Outlook)** card in `AdminGlobalSettingsPage` wired to `/api/settings/ai` and `/api/settings/smtp/test`.
  - `src/context/AuthContext.tsx`, `src/pages/PublicHomePage.tsx`: added `requestLoginOtp`/`loginWithOtp` and **Candidate Email OTP** / **Password** toggle in the Sign-In modal.
- **Verification:** `npm run typecheck` (`FE=0`), `npm run typecheck:server` (`BE=0`), and `npm run build` (`BUILD=0`) passed.

### 2026-12-05 — MakersCorner UI redesign & Resume-to-Open-Search workflow

- **Goal:** replace Naukri/Resdex/NVite copycat UI with a clean MakersCorner UI and fix the end-to-end Candidate Resume Upload → Employer Open Search → Resume Download workflow with no false errors.
- **Files touched:**
  - `server/src/routes/candidates.ts`: added `GET /api/candidates/search` across discoverable candidates with uploaded resumes (`resumes: { some: {} }`, `resumeText`, `extractedText`, `skills`, `city`, `headline`).
  - `server/src/routes/resumes.ts`: relaxed `%PDF` signature check to first 16 bytes; allowed active employer orgs to download discoverable candidate resumes via `GET /api/resumes/:id/download`.
  - `src/pages/CandidateResumeVaultPage.tsx`: fixed cookie-auth upload/default/download/delete by gating on `user` and passing `credentials: "include"`.
  - `src/components/layout/nav.tsx`, `src/pages/EmployerPages.tsx`, `src/pages/AdvancedSearchPage.tsx`: redesigned navigation and Open Talent Search UI without Naukri/Resdex/NVite branding and wired `AdvancedSearchPage` to `GET /api/candidates/search`.
- **Verification:** `npm run typecheck` (`FE=0`), `npm run typecheck:server` (`BE=0`), `npm run build` (`BUILD=0`), and live API smoke test (`POST /api/resumes/upload` → `GET /api/candidates/search` → `GET /api/resumes/:id/download` → `200 OK`) all passed.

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

### 2026-12-06 — Light Sky Blue palette + Hybrid Inline/Slide-Over UX on Candidate Profile

- **Goal:** update global palette to Light Sky/Cerulean Blue (`#0369A1`), redesign `/candidate/profile` with `unslop` craft, and replace pop-up modals with Hybrid Inline + Slide-Over + Enter-to-Add + 1-Click Resume Autofill.
- **Files touched:**
  - `src/index.css`: updated `:root` palette to `#0369A1` primary / `#075985` hover / `#E0F2FE` soft tint on `#F8FAFC` canvas.
  - `src/pages/CandidatePages.tsx`: redesigned `CandidateProfileSelfPage` with inline expandable forms (Basic details, Career preferences, Summary, Competitive exams, Academic achievements), right-side Slide-Over Drawer with sticky Save/Cancel footer (Education, Employment, Internships, Projects, Accomplishments), instant Enter-to-add inputs (Skills, Languages), preserved per-section drafts, inline validation, and 1-click "Autofill from resume".
  - `server/src/routes/resumes.ts`, `server/src/services/aiProvider.ts`: exported `extractSkillsHeuristic` and added deterministic `GET /api/resumes/autofill` (no LLM required).
- **Verification:** `npm run typecheck` (exit 0), `npm run build` (exit 0), and `npm run typecheck:server` (exit 0) all passed.

### 2026-12-06 — Post-login Candidate Profile Completion Nudge popup

- **Goal:** show a compact, illustrated post-login reminder popup for candidates with incomplete profile/resume details, with 1-click navigation to Profile and Resume Vault.
- **Files touched:**
  - `public/images/profile-completion-nudge.jpg`: generated minimal Light Sky Blue editorial career-dossier illustration.
  - `src/components/ProfileCompletionNudge.tsx` (new): checks core profile fields (`headline`, `city`, `skills`, `summary`, `experience`, `resumeVersions`) once per login session and displays readiness %, missing chips, **Complete profile** (`/candidate/profile`), and **Upload resume** (`/candidate/resume`) actions.
  - `src/app/shells.tsx`: mounted `ProfileCompletionNudge` inside the Candidate shell.
  - `src/context/AuthContext.tsx`: cleared `tn-profile-nudge-*` `sessionStorage` keys on login/logout so the prompt triggers after every login when details are missing.
- **Verification:** `npm run typecheck` (`FE=0`) and `npm run build` (`BUILD=0`) passed after final edits.

### 2026-12-06 — Blended Profile UI + RAG open-pool fix + PDF v2 parser fix

- **Goal:** fix `pdf-parse` v2 binary text corruption, open `searchCandidatesRAG` to discoverable uploaded-resume candidates, strengthen dark borders, and blend the previous circular-ring + checklist header with the new Light Sky Blue Hybrid Inline + Slide-Over UI on `/candidate/profile`.
- **Files touched:** `server/src/services/resumeParser.ts`, `server/src/routes/resumes.ts`, `server/src/services/ragSearch.ts`, `src/index.css`, `src/pages/CandidatePages.tsx`.
- **Verification:** `npm run typecheck` (`FE=0`), `npm run typecheck:server` (exit 0), and `npm run build` (`BUILD=0`) passed.

### 2026-12-06 — Admin Google/Outlook Mail, Candidate Registration Email & Login OTP

- **Goal:** add Google & Outlook SMTP config in Admin Global Settings, send welcome emails on candidate registration, and add 6-digit Email OTP login alongside password login for candidates.
- **Files touched:**
  - `server/prisma/schema.prisma`: added `LoginOtp` model + migration `20261205190145_add_login_otp`.
  - `server/src/routes/auth.ts`: added welcome email on `POST /register`, plus rate-limited `POST /otp/request` and `POST /otp/verify` (SHA-256 hashed 6-digit codes, 10-min expiry, max 5 attempts, generic non-enumerating response).
  - `src/pages/AdminPlatformConsoles.tsx`: added **Platform Mail Delivery (Google & Outlook)** card in `AdminGlobalSettingsPage` wired to `/api/settings/ai` and `/api/settings/smtp/test`.
  - `src/context/AuthContext.tsx`, `src/pages/PublicHomePage.tsx`: added `requestLoginOtp`/`loginWithOtp` and **Candidate Email OTP** / **Password** toggle in the Sign-In modal.
- **Verification:** `npm run typecheck` (`FE=0`), `npm run typecheck:server` (`BE=0`), and `npm run build` (`BUILD=0`) passed.

### 2026-12-05 — MakersCorner UI redesign & Resume-to-Open-Search workflow

- **Goal:** replace Naukri/Resdex/NVite copycat UI with a clean MakersCorner UI and fix the end-to-end Candidate Resume Upload → Employer Open Search → Resume Download workflow with no false errors.
- **Files touched:**
  - `server/src/routes/candidates.ts`: added `GET /api/candidates/search` across discoverable candidates with uploaded resumes (`resumes: { some: {} }`, `resumeText`, `extractedText`, `skills`, `city`, `headline`).
  - `server/src/routes/resumes.ts`: relaxed `%PDF` signature check to first 16 bytes; allowed active employer orgs to download discoverable candidate resumes via `GET /api/resumes/:id/download`.
  - `src/pages/CandidateResumeVaultPage.tsx`: fixed cookie-auth upload/default/download/delete by gating on `user` and passing `credentials: "include"`.
  - `src/components/layout/nav.tsx`, `src/pages/EmployerPages.tsx`, `src/pages/AdvancedSearchPage.tsx`: redesigned navigation and Open Talent Search UI without Naukri/Resdex/NVite branding and wired `AdvancedSearchPage` to `GET /api/candidates/search`.
- **Verification:** `npm run typecheck` (`FE=0`), `npm run typecheck:server` (`BE=0`), `npm run build` (`BUILD=0`), and live API smoke test (`POST /api/resumes/upload` → `GET /api/candidates/search` → `GET /api/resumes/:id/download` → `200 OK`) all passed.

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

### 2026-12-05 — Residual TalentNetwork branding → MakersCorner

- **Goal:** user asked to change all occurrences of an old brand name to MakersCorner. There is no
  `TalenFlow` anywhere in the repo; the remaining old-brand strings were `TalentNetwork` /
  `talent-network`.
- **Changed:** `server/package.json` + `server/package-lock.json` name → `makerscorner-server`;
  `server/src/index.ts` log prefixes `[makerscorner-server]`; `server/src/services/offerDocxGenerator.ts`
  fallback company name → `MakersCorner`.
- **Deliberately left unchanged (functional, not branding):** seeded login emails
  `ist@talentnetwork.ai` (protected by `AGENTS.md`) and `aditi.rao@talentnetwork.ai` in
  `server/prisma/seed.ts` / `PublicHomePage(...)`; `talent_network` DB name in `.env.example`
  (would break the existing local database); `talent-network-dev-jwt-secret` in
  `middleware/auth.ts` (weak-secret denylist — removing it would re-allow that secret);
  `vite.config.ts` default base `/ai-talent-recruitment-platform/` (Docker + CI override it with
  `/`, and changing it risks breaking the hosted preview path). Generic copy such as "your talent
  network" is plain English, not the old brand, so it was not rewritten.
- **Verification:** `bash scripts/verify.sh` → `verify: OK` (frontend + server typecheck).


### 2026-12-06 — Resdex-style Candidate Search & Send NVite workspace

- **Goal:** implement the approved Resdex-style Search candidates & Send NVite UI on `/employer/search` backed by Boolean + structured candidate search filters.
- **Files touched:**
  - `server/src/routes/candidates.ts`: upgraded `GET /api/candidates/search` with a Boolean AST parser/evaluator (`AND`, `OR`, `NOT`, parentheses, quoted phrases) and structured filters (`booleanMode`, `mandatory`, `searchIn`, `exclude`, `itSkills`, `location`, `includeRelocate`, `excludeLocation`, `minExp`, `maxExp`, `minSalary`, `maxSalary`, `includeNoSalary`, `company`, `designation`, `noticePeriod`, `education`, `activeInDays`).
  - `src/pages/AdvancedSearchPage.tsx`: rebuilt `/employer/search` with keyboard-navigable `Search candidates` & `Send NVite` tabs, Boolean toggle, mandatory checkbox, `Search keyword in`, `+ Add Exclude Keywords`, `+ Add IT Skills`, Experience/Salary ranges, location & relocate/exclude options, 4 collapsible accordions (`Employment Details`, `Education Details`, `Diversity Hiring`, `Additional Details`), `Active in -` (`6 months` default), per-user `localStorage` Recent & Saved Searches (`Fill search` / `Search profiles`), live candidate result cards with resume download & single/bulk NVite dispatch.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0) all passed after final edits; live API smoke test on `http://127.0.0.1:4000/api/candidates/search` verified Boolean query `"React" AND ("TypeScript" OR "Node.js")` (`1` match) and `exclude=React` (`0` matches).
  - Expanded `/employer/search` (`src/pages/AdvancedSearchPage.tsx`) & `GET /api/candidates/search` (`server/src/routes/candidates.ts`) with **Profiles saved for later** bar + **Save** bookmarking, **Employment Details** (Department & Role, Industry, Company + Search in + Exclude Company, Designation + Boolean + Search in, Notice Period pills), **Education Details** (UG/PG Any/Specific/None + PPG/Doctorate), **Diversity Hiring** (Gender, Career break, Differently-abled +17 more, Defence), and **Additional Details** (Category, Age, Job/Employment type, Work permit, Display show, Verified mobile/email, Attached resume). Verified `FE=0 BE=0 BUILD=0` and `SmokeTestCount=1`.
  - Added Resdex Search Results view (`src/components/ResdexResultsView.tsx` + `viewMode` in `src/pages/AdvancedSearchPage.tsx` + `phone`/`educationJson` in `server/src/routes/candidates.ts`): `AI found X profiles` + `Modify` + `Save Search`, left `Filters` sidebar (`Hide Profiles`, `Premium Institute Candidates`, `Candidates with verified skills`, collapsible `Keywords`/`Location`/`Current designation`), `Active in`/`Sort by`/`Show`/`Page` controls, `Select all` / `+ Add to Saved` / `Set reminder` / `Switch to NVite` toolbar, and rich 2-column Resdex candidate cards with yellow keyword highlighting, `View phone number`, `Call candidate`, `Comment`, `Save`, `Similar profiles`, `CV` download, and `Send NVite`. Verified `FE=0 BE=0 BUILD=0`.

### 2026-12-07 — Verified 60-feature matrix audit & Excel tracker update

- **Goal:** personally verify all 60×6 features across the codebase and update `work_progress_tracker.xlsx` at user request.
- **Files touched:** `work_progress_tracker.xlsx` — preserved all existing phase sheets and added `60-Feature Audit (Verified)` (all 60 rows × 6 personas with `Done` / `Partial` / `Not Done` status + verified evidence notes) and `Feature Matrix Summary` (per-persona `COUNTIF` rollup).
- **Verification:** verified workbook opens cleanly in `openpyxl` with all 12 sheets intact.

### 2026-12-07 — Live browser Candidate ↔ Employer workflow audit & production-readiness fixes

- **Goal:** test the end-to-end Candidate ↔ Employer workflow in the live browser (`http://localhost:8443/`) and fix discovered production-blocking defects.
- **Fixes implemented:**
  - `src/context/AuthContext.tsx`: changed `isAuthenticated` from `Boolean(token && user)` to `Boolean(user)` so `httpOnly` cookie sessions (`tn_session`) survive hard reloads without redirecting to `/?login=1`.
  - `src/context/AppStateContext.tsx`: gated `if (!user)` instead of `if (!token)` for cookie-authenticated reloads, added `credentials: "include"` to `fetch("/api/jobs")`, and skipped `GET /api/candidates` when `user.role === "CANDIDATE"` (eliminated repeated `403 Forbidden`).
  - `src/context/InterviewCalendarContext.tsx`: allowed cookie-authenticated requests when in-memory `token` is `null` after reload.
  - `src/pages/CandidatePages.tsx`: wired `MarketplacePage` (`Easy apply` modal) to `submitApplication(...)` with resume selection, cover note, and `"Applied"` state.
  - `src/index.css`: fixed oversized checkboxes (`.check .input`, `.application-consent-row .input`, `input[type="checkbox"].input`) and adjusted `.chat-shell` height so the `/employer/communication` composer clears the fixed bottom nav.
  - `src/pages/EmployerPages.tsx`: replaced static `"3 roles have been open for 30+ days"` suggestion card on `EmployerDashboard` with dynamic `openJobs` state, and wired `PipelinePage` Kanban board to `candidatesList` + `updateCandidateStage`.
  - `src/components/ResdexResultsView.tsx` & `src/pages/AdvancedSearchPage.tsx`: labeled missing-phone reveal button `"View email"` instead of `"View phone number"` and surfaced server error detail on failed resume downloads.
- **Verification:**
  - `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), `npm run build` (exit 0) all passed after final edits.
  - Live browser re-test on `http://localhost:8443/candidate` confirmed `GET /api/candidates/me`, `/api/jobs`, `/api/applications`, `/api/resumes`, `/api/interviews` all returned `200 OK` with zero `GET /api/candidates` `403` errors; remaining re-test steps (`/candidate/profile` reload, `/candidate/jobs` Easy Apply, and `/employer/*` re-checks) were blocked when the `webview_browser` host disconnected (`WINDOW_CLOSED_OR_RELOADED`).

### 2026-12-07 — P0 Task 1: Free ATS-friendly CV builder

- **Goal:** implement P0 Rank 1 (`Free ATS-friendly CV builder`) for Candidates so they can build, score, preview, download (`.docx` / print PDF), and save ATS-safe resumes directly to their Resume Vault.
- **Files added/touched:**
  - `server/src/services/atsCvDocxGenerator.ts` (new): single-column OOXML `.docx` generator via `pizzip`, plain-text extractor, and deterministic `computeAtsCvScore`.
  - `server/src/routes/resumes.ts`: added `POST /api/resumes/build-download` and `POST /api/resumes/build` (writes `.docx` to `server/uploads/`, creates `ResumeVersion` with 5-version limit & default handling, updates `CandidateProfile`, indexes for RAG).
  - `src/pages/CandidateCvBuilderPage.tsx` (new), `src/app/routes.tsx`, `src/components/layout/nav.tsx`, `src/pages/CandidateResumeVaultPage.tsx`: added `/candidate/cv-builder` (`ATS CV Builder` nav item + `Build ATS CV` button in Resume Vault) with 1-click **Load from Profile**, live ATS compatibility checklist, live single-column preview, **Save to Resume Vault**, **Download DOCX**, and **Print / Save PDF**.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0) all passed after final edits.

### 2026-12-07 — Live browser UI & mechanism flow audit + bug fixes

- **Goal:** run a full browser audit across Public, Candidate, Employer, and Admin portals (`http://localhost:8443/`), fix discovered UI/runtime bugs, and re-verify.
- **Fixes implemented:**
  - `src/pages/PublicJobPage.tsx`: guarded `job._count?.applications ?? 0` (fixed `TypeError` crash on `/jobs/:id`).
  - `src/pages/PublicHomePage.tsx`: routed company card clicks to `/c/:slug` instead of protected `/employer/search`.
  - `src/app/shells.tsx`: moved `ProfileCompletionNudge` above `{children}` so it renders at the top of the Candidate workspace.
  - `src/index.css`: updated `.table-row` to 7 grid columns (`125px` Actions column), added `.job-filters label.market-check-row` horizontal row alignment for checkboxes, and constrained mobile `.topbar`/`.chat-shell` to eliminate horizontal overflow at `390x844`.
  - `src/components/ResdexResultsView.tsx`: added `min-w-0 break-words` on `Key skills` so long skill lists wrap inside their column.
  - `src/pages/CandidateCvBuilderPage.tsx`: aligned live ATS score calculation with server `computeAtsCvScore`.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), `npm run build` (exit 0); live browser re-test confirmed `/c/ispatial-techno`, `/jobs/:id` 2-column view, top `ProfileCompletionNudge`, `/employer/jobs` 7-column table alignment, and `/employer/search` `Key skills` wrapping; final CSS fix for `.market-check-row` & mobile `.topbar` verified via typecheck + build.

### 2026-12-07 — High-impact UI wins + Canva CV templates + reload session fix

- **Goal:** fix reload-logout bug, add Canva-inspired CV templates (`DAG_A4ofnaY`), and implement the 4 approved high-impact UI improvements from the Figma audit board (`bOlUIt0VEL6YTEeQzVUmCO`).
- **Files touched:**
  - `src/context/AppStateContext.tsx`: removed synthetic `401` on `apiRequest` when `token` is `null` so cookie-authenticated sessions survive page reloads.
  - `src/pages/CandidateCvBuilderPage.tsx`, `server/src/services/atsCvDocxGenerator.ts`, `server/src/routes/resumes.ts`: added 3-step Resume Maker flow and 4 switchable templates (including **Canva Navy Sidebar** `#123652`), plus Soft Skills, Languages, and Internships.
  - `src/components/ProfileCompletionNudge.tsx`: converted blocking modal overlay into a non-blocking dismissible top progress banner.
  - `src/pages/EmployerPages.tsx`: added stage-group filter tabs (`All Stages (14)`, `Screening`, `Interviews`, `Offers`, `Hired / Closed`) to `PipelinePage`.
  - `src/index.css`: added `white-space: nowrap` on `.table-head-row > span` to prevent `PUBLISHED` / `ACTIONS` wrapping.
  - `src/app/routes.tsx`: gated `ux-analysis` routes behind `import.meta.env.DEV`.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0) all passed after final edits.

### 2026-12-07 — Live browser UI & mechanism flow audit + bug fixes

- **Goal:** run a full browser audit across Public, Candidate, Employer, and Admin portals (`http://localhost:8443/`), fix discovered UI/runtime bugs, and re-verify.
- **Fixes implemented:**
  - `src/pages/PublicJobPage.tsx`: guarded `job._count?.applications ?? 0` (fixed `TypeError` crash on `/jobs/:id`).
  - `src/pages/PublicHomePage.tsx`: routed company card clicks to `/c/:slug` instead of protected `/employer/search`.
  - `src/app/shells.tsx`: moved `ProfileCompletionNudge` above `{children}` so it renders at the top of the Candidate workspace.
  - `src/index.css`: updated `.table-row` to 7 grid columns (`125px` Actions column), added `.job-filters label.market-check-row` horizontal row alignment for checkboxes, and constrained mobile `.topbar`/`.chat-shell` to eliminate horizontal overflow at `390x844`.
  - `src/components/ResdexResultsView.tsx`: added `min-w-0 break-words` on `Key skills` so long skill lists wrap inside their column.
  - `src/pages/CandidateCvBuilderPage.tsx`: aligned live ATS score calculation with server `computeAtsCvScore`.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), `npm run build` (exit 0); live browser re-test confirmed `/c/ispatial-techno`, `/jobs/:id` 2-column view, top `ProfileCompletionNudge`, `/employer/jobs` 7-column table alignment, and `/employer/search` `Key skills` wrapping; final CSS fix for `.market-check-row` & mobile `.topbar` verified via typecheck + build.

### 2026-12-07 — Remaining 10 Figma UI Audit items implemented end-to-end

- **Goal:** implement all remaining items from the Figma UI Audit board across Public/Auth, Candidate, Employer, and Admin portals.
- **Schema & Backend (`server/`):**
  - `prisma/schema.prisma` (`prisma db push --accept-data-loss`): added `Organization.slug`/`careerTagline`/`automationRulesJson`, `CandidateProfile.savedJobIds`/`privacyJson`, and `AISettings.agentKillSwitch`/`monthlySpendCapUsd`/`pausedAgents`.
  - `routes/auth.ts`: added `POST /api/auth/google` (verifies Google ID token when `GOOGLE_CLIENT_ID` is set) and `DELETE /api/auth/me` (DPDP account/data erasure).
  - `routes/candidates.ts`: added `GET/PUT /api/candidates/me/privacy`, `GET /api/candidates/me/export`, and `GET/POST /api/candidates/me/saved-jobs`.
  - `routes/publicPortal.ts`: added `GET /api/public/careers/:slug` for per-tenant branded career pages.
  - `routes/settings.ts`: added `GET/PUT /api/settings/billing` and `GET/PUT /api/settings/automations`.
  - `routes/admin.ts`: added `GET/PUT /api/admin/agents/control` (kill switch, spend cap, paused agents) and `GET /api/admin/security`.
- **Frontend (`src/`):**
  - Public & Auth: added `src/pages/PublicCareerPage.tsx` (`/c/:slug`), Google Sign-In button in `PublicHomePage.tsx`, and JSON-LD `JobPosting` SEO + sticky mobile Apply CTA in `PublicJobPage.tsx`.
  - Candidate: added `src/pages/CandidateCareerHubPage.tsx` (`/candidate/career-hub`), persistent saved jobs + sticky Job Detail Drawer in `CandidatePages.tsx`, and real privacy/blocklist/export/account-deletion in `CandidateSettingsPage.tsx`.
  - Employer & Admin: consolidated Employer sidebar nav into 5 hubs (`Hiring`, `Talent Pool`, `Messaging`, `Operations`, `Settings`) and Candidate prep into `Career Prep Hub` in `src/components/layout/nav.tsx`; wired `BillingPage.tsx`, `EmployerAutomationsPage.tsx`, `AgentControlCenterPage.tsx` (Kill Switch & Spend Cap), and `AdminManagementPages.tsx` (`AdminSecurityPage`) to their backend APIs.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0) all passed after final edits.

### 2026-12-07 — Live browser UI & mechanism flow audit + bug fixes

- **Goal:** run a full browser audit across Public, Candidate, Employer, and Admin portals (`http://localhost:8443/`), fix discovered UI/runtime bugs, and re-verify.
- **Fixes implemented:**
  - `src/pages/PublicJobPage.tsx`: guarded `job._count?.applications ?? 0` (fixed `TypeError` crash on `/jobs/:id`).
  - `src/pages/PublicHomePage.tsx`: routed company card clicks to `/c/:slug` instead of protected `/employer/search`.
  - `src/app/shells.tsx`: moved `ProfileCompletionNudge` above `{children}` so it renders at the top of the Candidate workspace.
  - `src/index.css`: updated `.table-row` to 7 grid columns (`125px` Actions column), added `.job-filters label.market-check-row` horizontal row alignment for checkboxes, and constrained mobile `.topbar`/`.chat-shell` to eliminate horizontal overflow at `390x844`.
  - `src/components/ResdexResultsView.tsx`: added `min-w-0 break-words` on `Key skills` so long skill lists wrap inside their column.
  - `src/pages/CandidateCvBuilderPage.tsx`: aligned live ATS score calculation with server `computeAtsCvScore`.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), `npm run build` (exit 0); live browser re-test confirmed `/c/ispatial-techno`, `/jobs/:id` 2-column view, top `ProfileCompletionNudge`, `/employer/jobs` 7-column table alignment, and `/employer/search` `Key skills` wrapping; final CSS fix for `.market-check-row` & mobile `.topbar` verified via typecheck + build.

### 2026-12-07 — Candidate→Employee workflow bug hunt + UI fixes

- **Goal:** find and fix the defects that break the candidate → hired → joined/placement hand-off, plus UI errors found along the way.
- **Root causes found:**
  - Offers/placements pages gated their fetches on the in-memory JWT (`getToken()` / `useAuth().token`). After a hard reload a cookie (`tn_session`) session restores `user` but not the token, so `/candidate/offers`, `/employer/offers` and `/employer/placements` rendered empty and Accept/Release/Download silently no-op'd.
  - `PipelinePage` sent non-canonical stages: the Withdrawn/On Hold columns mapped to `"Archived"` (rejected 400 by `isAllowedStage`), and the Joined column mapped to `"Hired"`, so a candidate could never reach the `Joined` stage from the board. `"Under review"` and `"Interview Round N"` also fell back to the Applied column.
  - `CandidateApplicationsPage` stepper stopped at `Offer`; once an accepted offer moved the application to `Hired`/`Joined`, `steps.indexOf(...)` was -1 and the tracker visually reset to step 1.
  - `/employer/placements` mapping read `jobTitle` as `roleTitle`, `stage` as `status` (always showing "Joined"), parsed rupee strings as lakhs (`₹34,00,000` → `₹3400000.0 LPA`), and invented `source: "Direct"`.
  - Offer creation defaulted `joiningDate` to the hardcoded past date `2026-12-01`, which `POST /api/offers` rejects.
  - `PATCH /api/offers/:id/status` clamped openings with `Math.max(0, openings - 1)`, allowing over-hiring; the application routes throw `NoOpeningsError` instead.
- **Files touched:** `src/pages/CandidatePages.tsx`, `src/pages/EmployerOffersPage.tsx`, `src/pages/EmployerPlacementsPage.tsx`, `src/pages/EmployerPages.tsx`, `src/context/AppStateContext.tsx`, `server/src/routes/offers.ts`.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), `npm run build` (exit 0). No live browser run — findings are static + compile-verified.

### 2026-12-18 — 115-connection research matrix + Critical/High bug fixes

- **Goal:** audit the codebase for bugs, research 100+ required connections between Candidate, HR/Employees, and Platform Admin, and fix all confirmed Critical & High bugs.
- **Research artifact:** created `portal_connections_research.md` (115 connections across Candidate ↔ HR/Employees [40], HR/Employees ↔ Admin [25], Candidate ↔ Admin [15], Internal HR/Employee ↔ Employee [20], and 3-way Cross-Portal Loops [15]) mapped directly against the Prisma schema, 21 API routers, and frontend routes (`35 Wired`, `34 Partial`, `19 Broken`, `27 Missing`).
- **Backend fixes (`server/src/`):**
  - `lib/privacy.ts` (new): shared `isCandidateBlockedForOrg` / `isCandidateDiscoverableToOrg` helper enforcing `visibilityMode`, `blockedCompanies`, `allowRecruiterDirectView`, and `allowAiMatching`.
  - `routes/admin.ts`: restricted `PUT /api/admin/agents/control` to `SUPER_ADMIN`, added Zod bounds validation (`finite().int().min(0).max(1_000_000)`), `invalidateAISettingsCache(null)`, and `AuditLog`.
  - `routes/settings.ts`: restricted `PUT /api/settings/billing` direct plan/quota overrides to `SUPER_ADMIN` with `AuditLog`; added `requireRole` to `GET /billing` and `GET /automations`; supported `SUPER_ADMIN` `organizationId` query on `/billing`; added Zod validation matching `EmployerAutomationsPage` shape on `PUT /automations`.
  - `routes/resumes.ts`: replaced `Boolean(resume.candidateId)` download IDOR with org application/thread OR privacy-checked discoverability; added `CANDIDATE` role check and `FOR UPDATE` row lock to `POST /build`.
  - `routes/candidates.ts` & `services/ragSearch.ts`: enforced `privacyJson` across `GET /search` and `searchCandidatesRAG`; fixed `total: filtered.length`; added `requireRole("CANDIDATE")` and `resolveCandidateProfileId` on GET for `/me/privacy`, `/me/export`, `/me/saved-jobs`; added job existence check, 200-item cap, and `FOR UPDATE` transaction to `POST /me/saved-jobs`.
  - `routes/offers.ts`: locked `Offer` row (`FOR UPDATE`) inside `$transaction` and re-validated transition in `PATCH /:id/status`.
  - `routes/auth.ts`: made `POST /otp/request` non-enumerating and checked `sendDirectEmail` return value (`503` on failure); made `POST /otp/verify` atomic with `{ increment: 1 }` and `consumedAt: null` check; enforced org status checks on `POST /google`; unlinked candidate resume files on disk and recomputed `seatsUsed` in `DELETE /me`.
  - `services/atsCvDocxGenerator.ts`: fixed invalid OOXML `<w:sz>22</w:sz>` → `<w:sz w:val="22"/>` and stripped illegal XML 1.0 control chars in `escapeXml`.
- **Frontend fixes (`src/`):**
  - `pages/PublicJobPage.tsx`: escaped `<` (`\u003c`) in JSON-LD `JobPosting` script tag (fixed stored XSS).
  - `pages/AdminManagementPages.tsx`: removed `!token` guards and added `credentials: "include"` across `AdminUsersPage`, `AdminAuditLogsPage`, `AdminIntegrationsPage`, and `AnalyticsPage` (fixed cookie-reload empty states and fake-success user status toggle).
  - `pages/AdminPlatformConsoles.tsx`: removed `!token` guards and added `credentials: "include"` across all 7 `AdminOrganizationsPage` and `AdminSubscriptionsPage` requests.
  - `context/AppStateContext.tsx`: changed `updateCandidateProfile` guard from `!token || user?.role !== "CANDIDATE"` to `user?.role !== "CANDIDATE"`.
  - `pages/AgentControlCenterPage.tsx`: destructured `user` from `useAuth()`, gated telemetry fetch on `user` instead of `token`, and added `credentials: "include"`.
  - `pages/CandidateResumeVaultPage.tsx`: added `credentials: "include"` and reused `authHeaders` in `handleTailorSubmit`.
  - `pages/BillingPage.tsx`: guarded `<Progress>` divisions against zero denominators.
  - `pages/EmployerAutomationsPage.tsx`: checked `res.ok` in `persistAutomations()` with rollback and error toast.
  - `pages/CandidateSettingsPage.tsx`: returned boolean from `persistPrivacy()` and reverted DPDP consent toggle on failure.
  - `pages/PublicCareerPage.tsx`: reset `error`, `org`, and `jobs` when `slug` changes.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 2.45s).
- **Follow-up sweep ("FIX ALL"):**
  - `server/src/routes/publicPortal.ts`: replaced unbounded org scan in `GET /careers/:slug` with direct `slug`/`id` lookup + bounded `take: 100` fallback.
  - `server/src/routes/resumes.ts`: stopped `GET /autofill` from mutating DB rows on a GET request.
  - `src/context/AuthContext.tsx`: updated `currentUserIdRef`, `userRef`, `USER_STORAGE_KEY`, and `clearUserScopedCache()` in the cookie-only `refreshMe()` branch.
  - `src/context/InterviewCalendarContext.tsx`: fixed `releaseSlot()` race against `PATCH /status` and removed duplicate `GET` on `bookSlot` error.
  - `src/components/layout/AppShell.tsx`, `src/pages/AdminPages.tsx`, `src/pages/CandidateAssistantPage.tsx`, `src/pages/EmployerComparePage.tsx`: removed `!token` guards and added `credentials: "include"`.
  - `src/pages/PublicHomePage.tsx`: fixed footer `"Find Jobs"` to scroll/route safely and hid `"Privacy & Security"` (`/admin/security`) from non-admins.
  - `src/pages/AgentControlCenterPage.tsx`: checked `res.ok` in `persistControl()` with rollback + error toast, and made `"Clear buffer"` actually clear telemetry runs.
  - `src/pages/EmployerAutomationsPage.tsx`: wired modal Save button via `type="submit" form="create-automation-rule-form"` so `required` validation runs.
  - `src/pages/CandidateCvBuilderPage.tsx`: included `projects` in `atsAnalysis` experience/impact check.
  - `src/pages/CandidateCareerHubPage.tsx`: synced `tab` state when `initialTab` prop changes.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 1.67s).
- **Persisted Notifications & Cross-Portal Event Wiring:**
  - `server/prisma/schema.prisma`: added `Notification` model + `User.notifications` relation (`prisma generate` succeeded, v6.19.3). Local PostgreSQL on `localhost:5433` is offline so run `cd server && npx prisma db push` when started.
  - `server/src/services/notificationService.ts` (new): `notifyUser`, `notifyUsers`, `notifyOrgRoles`, `notifySuperAdmins`.
  - `server/src/routes/notifications.ts`: merged persisted notifications with computed live feeds, returned `unreadCount`, and added `PATCH /:id/read` + `POST /read-all`.
  - Wired notifications in `server/src/routes/admin.ts` (org approve/reject, bonus credits, user suspend/restore), `server/src/routes/offers.ts` (offer released → candidate; accepted/declined → employer HR + super admins), and `server/src/routes/interviews.ts` (`sharedWithCandidate` → candidate).
  - `src/components/layout/AppShell.tsx` & `src/pages/EmployerIngestionPage.tsx`: fixed cookie-reload `useEffect` deps and added `credentials: "include"` across ingestion fetches.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 1.55s).
- **Cookie-auth sweep + Schema FKs + Employer sub-role guards:**
  - `src/pages/EmployerSettingsPage.tsx` (17 fetches) & `src/pages/OutreachCampaignPage.tsx` (6 fetches): added `credentials: "include"`.
  - `server/prisma/schema.prisma`: added optional `candidateId` FK (`CandidateProfile?`, `SetNull`) to `WhatsAppContact` and `Referral` (plus `Referral.applicationId`), and regenerated Prisma Client (`v6.19.3`).
  - `src/app/routes.tsx`: added `EMPLOYER_OPS_ROLES` (`agents`, `automations`) and `EMPLOYER_ADMIN_ROLES` (`billing`, `settings`) route guards inside `/employer/*`.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 1.14s).
- **Wave 1 & Core Wave 2 Matrix Completion (`master_250_connections_matrix.md`):**
  - `server/src/routes/admin.ts`: auto-sent approval/rejection emails to `COMPANY_ADMIN` on org approve/reject.
  - `server/src/routes/offers.ts`: auto-sent offer released/revoked emails to candidates (+ in-app revoked notification).
  - `server/src/routes/applications.ts`: auto-linked matching `Referral` (`candidateId`, `applicationId`) on apply; notified candidate (in-app + email on key stages) on stage transitions.
  - `server/src/routes/resumes.ts`: logged `RESUME_DOWNLOADED` `AuditLog` entries for employer/admin downloads.
  - `server/src/services/aiProvider.ts`: enforced global `agentKillSwitch` inside `callAIProvider`.
  - `server/src/routes/interviews.ts`: implemented blind scorecards for `INTERVIEWER` role (`#172`) and cross-portal reschedule/cancel notifications (`#166`).
  - `server/src/routes/publicPortal.ts`: added rate-limited `POST /api/public/jobs/:id/report` logging `JOB_REPORTED` and alerting `SUPER_ADMIN`s.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 2.44s).
- **Remaining `MUST` batch (2026-12-19):**
  - `server/src/lib/ics.ts` (new) + `GET /api/interviews/:id/ics` (`server/src/routes/interviews.ts`): downloadable `.ics` calendar invites with 1-hour `VALARM` reminder for authorized candidates & org users.
  - `server/src/routes/applications.ts`: notified org `COMPANY_ADMIN`/`RECRUITER`/`HIRING_MANAGER` when a candidate withdraws an application (`DELETE /:id`).
  - `server/src/routes/auth.ts`: added non-enumerating, rate-limited `POST /forgot-password` and atomic `POST /reset-password` (reusing `LoginOtp` with `reset:` SHA-256 hash prefix, `tokenVersion` bump, and `PASSWORD_RESET` `AuditLog`).
  - `src/pages/PublicJobPage.tsx`: added inline **Report this job** UI wired to `POST /api/public/jobs/:id/report`.
  - `src/pages/AuthPages.tsx`: replaced forgot-password redirect with 2-step `ForgotPasswordPage` wired to `/api/auth/forgot-password` and `/api/auth/reset-password`.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 2.63s).
- **Section 13 bonus matrix batch (`#267`, `#271`, `#278`):**
  - `server/src/routes/candidates.ts`: stamped `consentedAt` + `consentVersion: "2026-12"` in `privacyJson` and logged `PRIVACY_CONSENT_UPDATED` `AuditLog` on `PUT /me/privacy`.
  - `server/src/routes/notifications.ts`: added >48h overdue interview feedback SLA alert to `employerNotifications`.
  - `server/src/routes/publicPortal.ts`: added last-10-digit normalized phone duplicate check on `POST /api/public/apply`.
  - Updated `master_250_connections_matrix.md` to 285 total connections with statuses synced.
  - **Verification:** `npm run typecheck:server` (exit 0).
- **Frontend wiring for `#167`, `#261`, `#279`:**
  - `src/pages/PublicJobPage.tsx`: rendered live `responseTimeBadge` returned by `GET /api/public/jobs/:id`.
  - `src/pages/CandidateInterviewCenterPage.tsx`: added **Calendar (`.ics`)** download link (`/api/interviews/:id/ics`) and **Accommodation** request button (`/api/interviews/:id/accommodation`) on scheduled interviews.
  - **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, `dist/` built in 1.14s).
- **Search Pagination (`#103`) & Persisted Notification Read-State UI (`#145`):**
  - `server/src/routes/candidates.ts`: added `offset` / `hasMore` pagination to `GET /api/candidates/search` and raised scan window from `300` to `1000`.
  - `src/components/layout/AppShell.tsx`: wired **Mark read** to `POST /api/notifications/read-all` and per-item click to `PATCH /api/notifications/:id/read`.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 874ms).
- **Remaining cross-portal connection fixes:**
  - `src/pages/EmployerReferralsPage.tsx`: removed remaining 3 `if (!token)` guards and added `credentials: "include"` so referrals survive `httpOnly` cookie reloads.
  - `server/src/routes/publicPortal.ts`: linked `Referral.candidateId` / `applicationId` on guest apply and sent persisted HR notification (`notifyOrgRoles`) for new public applications.
  - `server/src/routes/messages.ts`: notified candidates in-app (`notifyUser`) when an employer sends an NVite.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 2.01s).
- **Wave 1 — All 13 Critical bugs from `full_291_bug_audit_report.md` fixed (2026-12-19):**
  - `docker-compose.yml`: removed hardcoded `JWT_SECRET` fallback in `NODE_ENV: production` (`${JWT_SECRET:?...}`).
  - `server/src/routes/auth.ts`: blocked `REJECTED` employer organizations on `POST /api/auth/login`.
  - `server/src/services/aiProvider.ts`: gated IMAP/SMTP `.env` fallbacks behind `useEnvKeys` and made global AI Kill Switch fail closed on DB error.
  - `server/src/services/emailSourcing.ts`: refused to attach `CandidateProfile` to privileged non-candidate accounts.
  - `server/src/services/offerDocxGenerator.ts`: fixed `parseCompensationAmount` for `Cr`/`Crore`, `k`, and ranges (`18-24 LPA` no longer concatenates to `₹1,824`).
  - `server/src/routes/applications.ts`, `server/src/routes/candidates.ts`, `server/src/routes/offers.ts`: added `FOR UPDATE` row locks on `Application` and `Job` inside `$transaction` to prevent concurrent over-hiring & terminal-stage bypass.
  - `src/pages/CandidateFeaturePages.tsx`: added empty-state guard for `!activeRole` in Application Studio and fixed misleading `"frontend demonstration"` modal copy.
  - `src/pages/CandidateInterviewCenterPage.tsx`: sanitized `meetingLink` `href` (`/^https?:\/\//i`) and added `rel="noopener noreferrer"`.
  - `src/context/AppStateContext.tsx`: captured per-field pre-edit rollback snapshot once per debounce window (`pendingProfileRollback`) and cleared debounce timer on unmount.
  - `src/pages/EmployerIngestionPage.tsx`, `src/pages/EmployerSettingsPage.tsx`, `src/pages/OutreachCampaignPage.tsx`: removed remaining `if (!token) return` cookie-reload lockouts and made Bearer headers conditional.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 2.27s).
- **CRMS + ATS + ERM Phases A–D completed (2026-12-20):**
  - `server/prisma/schema.prisma`: added 12 additive models (`ApplicationStatusHistory`, `OfferVersion`, `Assessment`, `AssessmentSubmission`, `DocumentRequest`, `OnboardingTask`, `TalentPool`, `TalentPoolMember`, `JobAlert`, `ProfileView`, `CandidateExperienceFeedback`, `NotificationPreference`) + `Application.assignedRecruiterId`/`rejectionReason`, `MessageThread.applicationId`, `Message.readAt`, `Offer.expiresAt`/`declineReason`. Regenerated Prisma Client (`v6.19.3`).
  - `server/src/lib/events.ts` (new): typed domain event emitter connecting stage history, offer acceptance → auto onboarding tasks, assessments, and document requests.
  - Added 5 routers mounted in `server/src/index.ts`: `assessments.ts`, `documents.ts`, `onboarding.ts`, `talentPools.ts`, `crms.ts`; wired `applications.ts` (`GET /:id/history`, `PATCH /:id/assign`), `offers.ts` (`OfferVersion` + `offer.accepted`), and `messages.ts` (`PATCH /:threadId/read`).
  - Added 3 lazy-loaded frontend pages registered in `src/app/routes.tsx`: `AssessmentsPage.tsx`, `OnboardingPage.tsx`, `TalentPoolsPage.tsx`.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, 2680 modules in 3.73s). PostgreSQL (`localhost:5433`) stopped after host restart — run `cd server && npx prisma db push` when started.
- **10 premium micro-interaction primitives added (2026-12-20):**
  - `src/index.css`: added light/dark & `prefers-reduced-motion`-safe CSS primitives (global `.btn:active` squeeze, `.mc-shimmer`, `.mc-heart-pop`, `.mc-tick-pop`, `.mc-scroll-reveal`).
  - `src/components/MotionPrimitives.tsx` (new): zero-dependency `SkeletonLine`, `SkeletonCard`, `FormTick`, `SlidingTabs`, `CountUp`, `ScrollReveal`, `SendToSentButton`, `SaveHeartButton`, `StickyActionBar`.
  - **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, 897ms).
- **Section 13 batch 2 (`#261`, `#269`, `#279`):**
  - `server/src/routes/publicPortal.ts`: computed live median `responseTimeBadge` on `GET /api/public/jobs/:id` from real application history.
  - `server/src/routes/interviews.ts`: added `POST /api/interviews/:id/accommodation` logging the candidate's accessibility request and notifying org HR.
  - `server/src/routes/candidates.ts`: added `POST /api/candidates/me/talent-pool-optin` storing DPDP rediscovery consent and logging `TALENT_POOL_OPT_IN`/`OPT_OUT`.
  - **Verification:** `npm run typecheck:server` (exit 0).
- **Frontend wiring for `#167`, `#261`, `#279`:**
  - `src/pages/PublicJobPage.tsx`: rendered live `responseTimeBadge` returned by `GET /api/public/jobs/:id`.
  - `src/pages/CandidateInterviewCenterPage.tsx`: added **Calendar (`.ics`)** download link (`/api/interviews/:id/ics`) and **Accommodation** request button (`/api/interviews/:id/accommodation`) on scheduled interviews.
  - **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, `dist/` built in 1.14s).
- **Search Pagination (`#103`) & Persisted Notification Read-State UI (`#145`):**
  - `server/src/routes/candidates.ts`: added `offset` / `hasMore` pagination to `GET /api/candidates/search` and raised scan window from `300` to `1000`.
  - `src/components/layout/AppShell.tsx`: wired **Mark read** to `POST /api/notifications/read-all` and per-item click to `PATCH /api/notifications/:id/read`.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 874ms).
- **Remaining cross-portal connection fixes:**
  - `src/pages/EmployerReferralsPage.tsx`: removed remaining 3 `if (!token)` guards and added `credentials: "include"` so referrals survive `httpOnly` cookie reloads.
  - `server/src/routes/publicPortal.ts`: linked `Referral.candidateId` / `applicationId` on guest apply and sent persisted HR notification (`notifyOrgRoles`) for new public applications.
  - `server/src/routes/messages.ts`: notified candidates in-app (`notifyUser`) when an employer sends an NVite.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 2.01s).
- **Wave 1 — All 13 Critical bugs from `full_291_bug_audit_report.md` fixed (2026-12-19):**
  - `docker-compose.yml`: removed hardcoded `JWT_SECRET` fallback in `NODE_ENV: production` (`${JWT_SECRET:?...}`).
  - `server/src/routes/auth.ts`: blocked `REJECTED` employer organizations on `POST /api/auth/login`.
  - `server/src/services/aiProvider.ts`: gated IMAP/SMTP `.env` fallbacks behind `useEnvKeys` and made global AI Kill Switch fail closed on DB error.
  - `server/src/services/emailSourcing.ts`: refused to attach `CandidateProfile` to privileged non-candidate accounts.
  - `server/src/services/offerDocxGenerator.ts`: fixed `parseCompensationAmount` for `Cr`/`Crore`, `k`, and ranges (`18-24 LPA` no longer concatenates to `₹1,824`).
  - `server/src/routes/applications.ts`, `server/src/routes/candidates.ts`, `server/src/routes/offers.ts`: added `FOR UPDATE` row locks on `Application` and `Job` inside `$transaction` to prevent concurrent over-hiring & terminal-stage bypass.
  - `src/pages/CandidateFeaturePages.tsx`: added empty-state guard for `!activeRole` in Application Studio and fixed misleading `"frontend demonstration"` modal copy.
  - `src/pages/CandidateInterviewCenterPage.tsx`: sanitized `meetingLink` `href` (`/^https?:\/\//i`) and added `rel="noopener noreferrer"`.
  - `src/context/AppStateContext.tsx`: captured per-field pre-edit rollback snapshot once per debounce window (`pendingProfileRollback`) and cleared debounce timer on unmount.
  - `src/pages/EmployerIngestionPage.tsx`, `src/pages/EmployerSettingsPage.tsx`, `src/pages/OutreachCampaignPage.tsx`: removed remaining `if (!token) return` cookie-reload lockouts and made Bearer headers conditional.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, `dist/` built in 2.27s).
- **CRMS + ATS + ERM Phases A–D completed (2026-12-20):**
  - `server/prisma/schema.prisma`: added 12 additive models (`ApplicationStatusHistory`, `OfferVersion`, `Assessment`, `AssessmentSubmission`, `DocumentRequest`, `OnboardingTask`, `TalentPool`, `TalentPoolMember`, `JobAlert`, `ProfileView`, `CandidateExperienceFeedback`, `NotificationPreference`) + `Application.assignedRecruiterId`/`rejectionReason`, `MessageThread.applicationId`, `Message.readAt`, `Offer.expiresAt`/`declineReason`. Regenerated Prisma Client (`v6.19.3`).
  - `server/src/lib/events.ts` (new): typed domain event emitter connecting stage history, offer acceptance → auto onboarding tasks, assessments, and document requests.
  - Added 5 routers mounted in `server/src/index.ts`: `assessments.ts`, `documents.ts`, `onboarding.ts`, `talentPools.ts`, `crms.ts`; wired `applications.ts` (`GET /:id/history`, `PATCH /:id/assign`), `offers.ts` (`OfferVersion` + `offer.accepted`), and `messages.ts` (`PATCH /:threadId/read`).
  - Added 3 lazy-loaded frontend pages registered in `src/app/routes.tsx`: `AssessmentsPage.tsx`, `OnboardingPage.tsx`, `TalentPoolsPage.tsx`.
  - **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, 2680 modules in 3.73s). PostgreSQL (`localhost:5433`) stopped after host restart — run `cd server && npx prisma db push` when started.
- **10 premium micro-interaction primitives added (2026-12-20):**
  - `src/index.css`: added light/dark & `prefers-reduced-motion`-safe CSS primitives (global `.btn:active` squeeze, `.mc-shimmer`, `.mc-heart-pop`, `.mc-tick-pop`, `.mc-scroll-reveal`).
  - `src/components/MotionPrimitives.tsx` (new): zero-dependency `SkeletonLine`, `SkeletonCard`, `FormTick`, `SlidingTabs`, `CountUp`, `ScrollReveal`, `SendToSentButton`, `SaveHeartButton`, `StickyActionBar`.
  - **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, 897ms).

### 2026-12-20 — Job Seekers / Candidates column completion (`CandidateToolkitPage` + nav + PWA manifest)

- **Goal:** bring the `Job Seekers / Candidates` column of `TalentNetwork_Priority_Tasks (1).xlsx` as close to 100% as possible without touching Agency/College/Partner portals.
- **Files touched:**
  - `server/src/routes/crms.ts`: added `GET /api/crms/public-profile/:candidateId`, `POST /api/crms/refresh-availability`, `GET /api/crms/job-digest`, and `GET /api/crms/salary-insights`.
  - `public/manifest.webmanifest` (new) and `index.html`: added Candidate PWA manifest link and `theme-color` meta tag.
  - `src/pages/CandidateToolkitPage.tsx` (new): added `SlidingTabs` toolkit featuring AI Coach & Voice Mock Interview, India FY25–26 CTC-to-take-home calculator + live salary insights, external job application tracker, job/WhatsApp alerts + personalized digest, and Digital Skills Passport export/profile URL.
  - `src/app/routes.tsx`: lazy-registered `/candidate/toolkit`, and removed the top-level `/candidate/onboarding` redirect that was shadowing the nested `OnboardingPage` route.
  - `src/components/layout/nav.tsx`: added `Career Toolkit` (`/candidate/toolkit`), `Assessments` (`/candidate/assessments`), and `Onboarding` (`/candidate/onboarding`) to `candidateNav`.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, 2682 modules built in 2.28s).
- **External infra / out-of-repo notes:** local PostgreSQL (`makerscorner-postgres` on `127.0.0.1:5433`) requires Docker Desktop to be started and `cd server && npx prisma db push` to apply the 12 CRMS models to the live DB. Native iOS/Android binaries, live external AI video mock interviews, and a multi-user community forum backend remain future external-infra items.

### 2026-12-20 — PostgreSQL sync + Opportunity Radar UI redesign (`/candidate/radar`)

- **Goal:** sync Prisma schema to live Docker PostgreSQL and fix the broken/unstyled UI on `/candidate/radar`.
- **Root cause:** `OpportunityRadarPage` relied on legacy CSS classes (`radar-controls`, `radar-summary-grid`, `radar-orbit`, `radar-stat`, `radar-content-grid`, `skill-demand-list`, `career-move-card`, `market-city-row`) that were missing from `src/index.css`.
- **Files touched:** `src/pages/CandidateFeaturePages.tsx` — rebuilt `OpportunityRadarPage` with Tailwind v4 utilities, CSS design tokens, dynamic `roleOptions` (`All live roles` + live job titles + candidate headline), SVG radial skill-coverage gauge, `CountUp` metrics, ranked skill-demand bars with `In profile`/`Gap` tags, skill gap chips with `/candidate/profile` link, and top hiring markets with share bars.
- **Verification:** `docker start makerscorner-postgres` + `prisma db push` synced schema (`2.58s`); `GET /api/health` (`{"ok":true}`), `GET /api/public/jobs` (`2` jobs), `http://localhost:8443/` (`200`). `npm run typecheck` (exit 0) and `npm run build` (exit 0, 1.98s).

### 2026-12-20 — Phase 1 reliability: event retries, dead-letter visibility & automated workflow tests

- **Goal:** implement Phase 1 of the improvement roadmap (reliable background event processing + automated workflow testing) with zero extra dependencies.
- **Files touched:**
  - `server/src/lib/events.ts`: replaced silent `.catch(() => undefined)` listeners with `dispatchDomainEvent` / `runWithRetry` (exponential backoff retries, idempotency-key deduplication within a 30s window, dead-letter ring buffer of up to 200 failures, structured error logging, and `getDomainEventMetrics()`).
  - `server/src/routes/admin.ts`: added `GET /api/admin/events/health` (`SUPER_ADMIN`) exposing event counters and recent dead-letter failures.
  - `server/src/services/offerDocxGenerator.ts`: exported `parseCompensationAmount` for direct test coverage.
  - `server/src/__tests__/workflow.test.ts` (new): 7 `node:test` tests covering pipeline stages, event retries, idempotency deduplication, dead-letter recovery, DPDP/blocklist privacy guards, RFC-5545 `.ics` generation, and CTC range/`Cr`/`LPA`/`k` parsing.
  - `server/package.json` & `package.json`: added `test` (`tsx --test src/__tests__/*.test.ts`) and `test:server` scripts.
- **Verification:** `npm run test:server` (7/7 passed, `462ms`, exit 0) and `npm run typecheck:server` (exit 0).

### 2026-12-20 — Fixed 8 reported pagination, offer-lifecycle, public-listing & response-badge bugs

- **Files touched:**
  - `src/context/AppStateContext.tsx`: paginated `/api/jobs` and `/api/applications` with `page`/`limit=100` (up to 5 pages / 500 records) instead of capping at the first 50; tracked `gotJobsResponse` so empty server responses still clear stale cache.
  - `server/src/routes/offers.ts`: made offer status updates idempotent (`statusChanged` guard skips duplicate notifications, `OfferVersion`, and `offer.accepted` re-emit when `locked.status === nextStatus`); locked `Application` row and checked `wasAlreadyHired` (`Hired`/`Joined`) before decrementing `job.openings`; wrote `ApplicationStatusHistory` inside the same `$transaction` whenever offer status updates `Application.stage`.
  - `server/src/routes/publicPortal.ts`: excluded expired jobs (`applicationDeadline: null | > now`) in `GET /api/public/jobs`; switched `responseTimeBadge` on `GET /api/public/jobs/:id` to use the first non-`Applied` `ApplicationStatusHistory` timestamp instead of `Application.updatedAt`.
  - Bug #8 (`events.ts`) was already fixed in the preceding Phase 1 entry (`dispatchDomainEvent` + retries + dead-letter queue).
- **Verification:** `npm run test:server` (7/7 passed, `315ms`), `npm run typecheck:server` (exit 0), `npm run typecheck` (exit 0), and `npm run build` (exit 0, 2682 modules in `2.08s`).

### 2026-12-20 — `DEVELOPER_IMPLEMENTATION_GUIDE.md` workflow integrity parity (`#25`, `#124`, `#156`)

- **Files touched:**
  - `server/src/routes/publicPortal.ts`: extended `applicationDeadline` expiry check (`null` or `> now`) to `GET /api/public/jobs/:id` and `POST /api/public/apply` so list, detail, and guest apply enforce identical eligibility rules; added `{ id: "desc" }` tie-breaker to `GET /api/public/jobs` ordering.
  - `server/src/routes/applications.ts` & `server/src/routes/jobs.ts`: added `{ id: "desc" }` tie-breakers to paginated `orderBy` queries so tied timestamps never skip or duplicate rows.
- **Verification:** `npm run test:server` (7/7 passed, `376ms`) and `npm run typecheck:server` (exit 0).

### 2026-12-20 — First Release complete: shared stage transition service + PostgreSQL `DomainEventOutbox`

- **Files touched:**
  - `server/src/lib/stageTransitions.ts` (new): extracted `computeOpeningDelta` and transaction-aware `applyApplicationStageTransition` (locks `Application` + `Job`, enforces `TERMINAL_STAGES`, updates `openings` + auto-close/reopen, and writes `ApplicationStatusHistory` atomically).
  - `server/src/routes/applications.ts` & `server/src/routes/offers.ts`: refactored both routes onto `applyApplicationStageTransition`; `offers.ts` now enqueues `offer.accepted` inside the transaction via `enqueueOutboxEvent`.
  - `server/prisma/schema.prisma`: added `DomainEventOutbox` (`id`, `event`, unique `idempotencyKey`, `payload`, `status`, `attempts`, `nextAttemptAt`, `lastError`, `processedAt`).
  - `server/src/lib/outboxWorker.ts` (new): `enqueueOutboxEvent`, `processPendingOutboxBatch` (exponential backoff, max 5 attempts → `FAILED`), `getOutboxStats`, `startOutboxWorker`/`stopOutboxWorker` (10s interval).
  - `server/src/index.ts`: started outbox worker on server listen and stopped it on graceful shutdown.
  - `server/src/routes/admin.ts`: included `outbox` stats in `GET /api/admin/events/health`.
  - `server/src/__tests__/workflow.test.ts`: added unit tests for `computeOpeningDelta` and idempotent `enqueueOutboxEvent`.
- **Verification:** `prisma db push` synced `DomainEventOutbox` (`2.26s`) and regenerated Prisma Client (`399ms`) after briefly restarting the backend dev server; `npm run test:server` (9/9 passed, `766ms`), `npm run typecheck:server` (exit 0), backend live on `http://localhost:4000`.

### 2026-12-20 — Completed roadmap Phases 2–5 baseline

- **Phase 2 (`src/lib/apiClient.ts`):** added centralized typed API client with `credentials: "include"`, in-memory Bearer token attachment (`getToken`), `AbortController` timeout/cancellation, normalized `{ ok, data, error, status, aborted }` results, and single transient `502`/`503`/`504` retry for GET requests.
- **Phase 3 (`server/src/__tests__/matching.test.ts`):** added 4 deterministic AI matching benchmark tests validating `ENGINE_VERSION`, strong-vs-weak ranking separation, skill synonym normalization (`ReactJS`/`TS`/`NodeJS`/`psql`), deterministic scoring, and interview feedback integration (`factors.interviewScore`).
- **Phase 4 (`src/index.css`):** added global token-based `:focus-visible` outline inside `@layer base` for keyboard accessibility across light and dark themes.
- **Phase 5 (`server/src/index.ts`):** added bounded (max 100 normalized route keys, zero PII) route-level latency telemetry (`count`, `avgMs`, `maxMs`, `errors`) exposed via `GET /api/health?metrics=1`.
- **Verification:** `npm run test:server` (13/13 passed, `543ms`), `npm run typecheck:server` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0, 2682 modules in `1.85s`), and live `GET /api/health?db=1&metrics=1` (`{"ok":true,"db":"connected","metrics":[]}`).

### 2026-12-20 — Follow-up batches complete (`apiClient` migration, module extraction, Playwright E2E scaffold)

- **Batch 1 (`src/context/AppStateContext.tsx`):** delegated `apiRequest` directly to the centralized `apiClient` (`src/lib/apiClient.ts`) so shared state requests inherit `AbortController` timeouts, single transient GET `502`/`503`/`504` retries, and consistent error parsing.
- **Batch 2 (`src/pages/candidate/CandidateOffersPage.tsx` + `src/pages/CandidatePages.tsx`):** extracted `CandidateOffersPage` into its own module (powered by `apiClient` with `AbortController` cleanup) and re-exported it from `CandidatePages.tsx` to preserve all routes and imports.
- **Batch 3 (`playwright.config.ts`, `e2e/core-workflows.spec.ts`, `package.json`):** added Playwright E2E suite covering API health/DB readiness, public jobs pagination/expiry, home page sign-in affordance, and candidate portal routes (`/candidate/radar`, `/candidate/toolkit`, `/candidate/assessments`, `/candidate/onboarding`), plus `"test:e2e": "playwright test"`.
- **Verification:** `npm run test:server` (13/13 passed, `364ms`), `npm run typecheck:server` (exit 0), `npm run typecheck` (exit 0), and `npm run build` (exit 0, 2684 modules in `1.48s`). Note: `@playwright/test` is not installed yet — run `npm i -D @playwright/test && npx playwright install chromium && npm run test:e2e` to execute the browser suite.

### 2026-12-20 — Playwright E2E suite verified green (4/4 passed)

- **Fix (`e2e/core-workflows.spec.ts`):** tightened the Quick Login selector from `/sri charan|candidate/i` (which matched the header `Candidate Workspace` button) to `/sri charan/i` with a fallback click on `Login`.
- **Verification:** ran Playwright using the already-installed `C:\Users\SRI CHARAN\node_modules\.bin\playwright.cmd` with `NODE_PATH="C:\Users\SRI CHARAN\node_modules"` — **4/4 passed in 4.0s** (`health/DB`, `public jobs pagination/expiry`, `home page`, and `candidate login -> /radar, /toolkit, /assessments, /onboarding`).

### 2026-12-20 — Fixed 17 findings from `CROSS_PORTAL_WORKFLOW_AUDIT.md`

- **Batch 1 (`F08`, `F21`, `F22`, `F27`, `F28`):**
  - `server/src/lib/outboxWorker.ts`: added 2-minute expiring lease reclamation for abandoned `PROCESSING` rows.
  - `src/lib/apiClient.ts`: checked `callerSignal?.aborted` before starting `fetch`.
  - `server/src/lib/events.ts`: included upload timestamp in `document.uploaded` idempotency key so re-uploads aren't suppressed.
  - `src/context/AppStateContext.tsx`: tracked `jobsPageFailed` so mid-pagination failures never replace `jobsList` with a partial collection.
  - `src/pages/candidate/CandidateOffersPage.tsx`: rolled back only the affected offer on failed mutation.
- **Batch 2 & 3 (`F03`, `F04`, `F05`, `F06`, `F07`, `F29`, `F30`):**
  - `server/src/routes/candidates.ts`: routed CRM stage updates through `applyApplicationStageTransition` + notified candidate.
  - `server/src/routes/interviews.ts`: locked `CandidateProfile` row (`FOR UPDATE`) to serialize concurrent self-bookings, excluded `TERMINAL_STAGES`/`Rejected` applications, honored optional `applicationId`, and routed early-stage → `Interview` transition through `applyApplicationStageTransition`.
  - `server/src/routes/applications.ts`: wrote initial `ApplicationStatusHistory` row inside the creation transaction and notified org roles (`notifyOrgRoles`) to match public apply.
- **Batch 4 (`F12`, `F13`, `F14`, `F15`, `F16`):**
  - `server/src/routes/assessments.ts`: preserved omitted `dueAt` on reassignment (notifying only on create or due-date change), rejected submissions past `dueAt`, and required `SUBMITTED`/`GRADED` before grading.
  - `src/pages/OnboardingPage.tsx`: required a rejection reason when rejecting documents and added a `View file` link (`/api/documents/:id/download`).
- **Verification:** `npm run test:server` (13/13 passed, `551ms`), `npm run typecheck:server` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0, 2684 modules in `2.42s`).

### 2026-12-20 — Completed Assessments UI (`F09`, `F10`, `F11`) and Onboarding task ownership (`F32`)

- **Files touched:**
  - `src/pages/AssessmentsPage.tsx`: migrated to `apiClient`, added employer MCQ question builder with validation (`F10`), employer applicant assignment (`POST /api/assessments/:id/assign` with optional due date) and submission grading/sharing controls (`PATCH /api/assessments/submissions/:id/review`) (`F11`), and candidate MCQ radio answer collection with required-answer validation and overdue state (`F09`).
  - `src/pages/OnboardingPage.tsx`: gated `Complete` button on task ownership (`CANDIDATE` portal completes `CANDIDATE` tasks; `EMPLOYER` portal completes non-`CANDIDATE` tasks) and displayed owner badges otherwise (`F32`).
- **Verification:** `npm run typecheck` (exit 0), `npm run build` (exit 0, 2684 modules in `1.77s`), and `npm run test:server` (13/13 passed, `559ms`).

### 2026-12-20 — Fixed `F17`, `F24`, `F26` + added two-account Playwright acceptance flow

- **Files touched:**
  - `src/pages/candidate/CandidateOffersPage.tsx`: added `?page=&limit=50` pagination with `total` metadata and `Previous` / `Next` controls when `total > 50` (`F17`).
  - `server/src/routes/messages.ts`: computed real `hasMore` and `nextCursor` (`{ createdAt, id }`) on candidate latest-thread fetch (`F24`) and added `beforeId` tie-breaker with `[{ createdAt: "desc" }, { id: "desc" }]` ordering on paginated message queries (`F26`).
  - `e2e/two-account-flow.spec.ts` (new): isolated two-context Playwright acceptance test logging in as Employer (`iSpatial`) and Candidate (`Sri Charan`), verifying `/employer/{jobs,pipeline,assessments,offers,onboarding}` and `/candidate/{jobs,applications,interviews,assessments,offers,onboarding}` load with zero 404s and zero uncaught page errors.
- **Verification:** `npm run test:server` (21 passed, 0 failed, 1 skipped, `432ms`), `npm run typecheck:server` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0, 2696 modules in `1.12s`), Playwright E2E (**5/5 passed in 12.0s**), live `GET /api/health?db=1&metrics=1` (`{"ok":true,"db":"connected"}`).
- **Audit tally:** **24/32** findings from `CROSS_PORTAL_WORKFLOW_AUDIT.md` fixed.

### 2026-12-20 — Restarted servers + resolved `F25`, `F31`, confirmed `F01–F02` (28/32 audit items)

- **Servers restarted:** backend (`http://localhost:4000`) and Vite frontend (`http://localhost:8443`).
- **Files touched:**
  - `server/src/routes/messages.ts`: wrapped external email/WhatsApp delivery in `try/catch` and returned saved message with explicit `delivery: { channel, status, error? }` (`F25`).
  - `src/pages/EmployerOffersPage.tsx`: replaced fabricated `"Included"` variable/ESOP labels and guessed `checklistProgress` with `"Not recorded"` and `0` (`F31`).
  - Confirmed `F01` and `F02` already pass `applicationId` in `src/context/AppStateContext.tsx` (`updateCandidateStage` & `addApplicationNote`).
- **Verification:** `npm run test:server` (21 passed, 0 failed, 1 skipped, `603ms`), `npm run typecheck:server` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0, 2696 modules in `2.19s`), Playwright E2E (**5/5 passed in 6.7s**).
- **Remaining audit items (4):** `F18–F20` (full page-owned pagination refactors for shared lists) and `F23` (schema column distinguishing auto-closed vs manually closed jobs).

### 2026-12-20 — Final audit items resolved (`F18`, `F19`, `F20`, `F23`) — 32/32 complete

- **Files touched:**
  - `server/prisma/schema.prisma`: added `Job.autoClosed Boolean @default(false)`.
  - `server/src/lib/stageTransitions.ts`: set `autoClosed: true` when auto-closing at zero openings, and only auto-reopen on hire reversal when `job.autoClosed` is `true` (`F23`).
  - `src/pages/EmployerOffersPage.tsx`: replaced single-page fetches for `/api/offers` and `/api/applications?limit=100` with full paginated loops using `total` metadata (`F18`).
  - Confirmed `F19` (`fetchAllCandidates`) and `F20` (unbounded page loops on `/api/jobs` and `/api/applications`) are already in place in `src/context/AppStateContext.tsx`.
- **Verification:** `prisma db push` synced `Job.autoClosed` (`2.29s`) and regenerated Prisma Client (`426ms`); `npm run test:server` (21 passed, 0 failed, 1 skipped, `608ms`), `npm run typecheck:server` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0, 2696 modules in `1.96s`); backend restarted on `http://localhost:4000`.

### 2026-12-20 — Fixed 10 CRMS, documents, onboarding & talent-pool security/integrity bugs

- **`server/src/routes/talentPools.ts`:** checked candidate existence and `isCandidateDiscoverableToOrg` (DPDP/blocklist) before adding to a talent pool.
- **`server/src/routes/onboarding.ts`:** enforced `ownerRole` server-side on `PATCH /tasks/:taskId` so candidates cannot complete `HR`/`IT` tasks and employers cannot complete `CANDIDATE` tasks.
- **`server/src/routes/documents.ts`:** blocked overwriting `VERIFIED` documents, unlinked superseded files on re-upload, and unlinked temp files in the `catch` block if DB update fails.
- **`server/src/routes/crms.ts`:** verified candidate relationship on `POST /experience-feedback`, checked privacy/blocklist and 1h deduplication on `POST /profile-views`, checked `dpdpConsents.allowRecruiterDirectView` on `GET /public-profile/:candidateId`, and filtered out expired/non-public jobs in `GET /job-digest` and `GET /salary-insights`.
- **Verification:** `npm run test:server` (21 passed, 0 failed, 1 skipped, `588ms`) and `npm run typecheck:server` (exit 0).

### 2026-12-20 — `/goal` bug-fix waves across 129-item mini-bug audit

- **Wave 1 (Backend Core):**
  - `server/src/routes/auth.ts`: strict Zod email validation on `/forgot-password`, reused `passwordField("New password")` (weak-password denylist) on `/reset-password`, and cleared session cookie after reset.
  - `server/src/routes/offers.ts`: removed dead code (`NoOpeningsError`, `domainEvents`) and guarded offer revocation so only `Offer Released`/`Offer Extended` applications revert to `Shortlisted` (never `Hired`/`Joined`).
  - `server/src/routes/jobs.ts`: stripped `jobEmbedding` from `POST /`, `PATCH /:id`, and `PATCH /:id/status`; blocked reactivating jobs with 0 openings or past deadlines.
  - `server/src/routes/notifications.ts`: fixed `relativeTime` singularization/unreachable branch and computed true `unreadCount` via `prisma.notification.count` instead of after `take: 15`.
  - `server/src/routes/messages.ts`: checked `emailRes.ok`/`waRes.ok` before reporting `delivery.status: "SENT"`.
  - `server/src/routes/crms.ts`: fixed even-length median calculation in `GET /salary-insights`.
  - `server/src/routes/publicPortal.ts`: reused `PUBLIC_ORG_STATUSES`, added deadline filter to `GET /careers/:slug`, and bounded `screeningAnswers` array.
- **Wave 2 (Backend Secondary):**
  - `server/src/routes/admin.ts`: capped `addCredits` at `10_000_000` and bounded integration `webhookUrl`/`apiKey`/`syncCadence` lengths.
  - `server/src/routes/team.ts`: moved active `COMPANY_ADMIN` count inside the `FOR UPDATE` transaction on `DELETE /:id` (TOCTOU fix).
  - `server/src/routes/whatsapp.ts`: rejected `demo-` prefixed `organizationId`s in `resolveCallerOrgId`.
- **Wave 3 (Frontend Security & A11y):**
  - `src/lib/apiClient.ts`: cancelled retry backoff timer on `callerSignal` abort and broadened `AbortError` check.
  - `src/components/ResdexResultsView.tsx`: gated `tel:` href behind contact reveal (sanitizing digits) and replaced undefined `var(--text)` with `var(--ink)`.
  - `src/components/ui.tsx`, `src/components/MotionPrimitives.tsx`: added ARIA `progressbar` / `status` / `img` roles to `Progress`, `SkeletonCard`, and `FormTick`.
  - `src/components/layout/AppShell.tsx`: removed stale hardcoded counts in `nextStepGuide`, added `aria-hidden` to mobile backdrop, and converted sidebar brand mark to `<button type="button">`.
  - `src/pages/candidate/CandidateOffersPage.tsx`: cleared `error` before refetching and added `role="status"` + `aria-label` on toast dismiss.
  - `src/context/InterviewCalendarContext.tsx`: fixed `hh || 10` midnight falsy bug with `Number.isFinite`.
- **Verification:** `npm run typecheck:server` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0, 2696 modules in `2.09s`), `npm run test:server` (21 passed, 0 failed, 1 skipped, `583ms`).

### 2026-12-20 — Security, integrity & interview fixes from `BUG-001`–`BUG-079` key locations

- **`src/pages/PublicJobPage.tsx`:** escaped `<`, `>`, `&`, `\u2028`, `\u2029` in JSON-LD `<script>`.
- **`src/pages/PublicHomePage.tsx`:** split `selectedLocation` on `&`, `/`, `,` so `"Mumbai & Pune"` matches both cities.
- **`server/src/routes/admin.ts`:** set `redirect: "manual"` on integration sync `HEAD` probes and treated `3xx` as failures (redirect-following SSRF guard).
- **`server/src/routes/applications.ts`:** validated `assignedRecruiterId` is an active non-candidate member of the job's org and wrote `APPLICATION_ASSIGNED` audit log.
- **`server/src/routes/documents.ts`:** blocked uploads past `expiresAt` and blocked reviewing documents before a file is uploaded (`status === "REQUESTED"`).
- **`server/src/routes/onboarding.ts`:** restricted task creation to offered/hired applications.
- **`server/src/routes/assessments.ts`:** validated `jobId` belongs to caller's org and made `POST /submissions/:id/submit` atomic via conditional `updateMany` (`409` on concurrent double-submit).
- **`server/src/routes/interviews.ts`:** rejected past reschedule times (`400`) and replaced hardcoded 4-hour reschedule conflict window with `existing.durationMins`.
- **`server/src/routes/candidates.ts`:** added `.trim().max(...)` bounds on `createCandidateSchema` and `.trim()` on `addNoteSchema.note`; removed unused `NoOpeningsError`/`HIRED_STAGES`.
- **Verification:** `npm run typecheck:server` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0, 2696 modules in `1.49s`), `npm run test:server` (21 passed, 0 failed, 1 skipped, `469ms`).

### 2026-12-20 — WhatsApp consent, billing downgrade guard, cross-user timer leak & message trim fixes

- **`server/src/routes/whatsapp.ts`:** defaulted `optedIn` to `false` on manual contact creation and candidate import (no auto-opt-in without explicit consent), and counted `imported` only for newly created contacts.
- **`server/src/routes/settings.ts`:** blocked billing plan downgrades when `existingOrg.seatsUsed > seatsMap[plan]` (`400`) and returned `404` for missing orgs.
- **`src/context/AppStateContext.tsx`:** cleared `profileSaveTimer`, `pendingProfilePatch`, and `pendingProfileRollback` on user switch so debounced edits never leak into another user's profile.
- **`server/src/routes/messages.ts`:** added `.trim()` to `sendMessageSchema.body` to reject whitespace-only messages.
- **Verification:** `npm run typecheck:server` (exit 0), `npm run typecheck` (exit 0), `npm run build` (exit 0, 2696 modules in `1.65s`), `npm run test:server` (21 passed, 0 failed, 1 skipped, `580ms`).

### 2026-12-20 — Async server confirmation for interview schedule, availability & feedback modals

- **`src/context/InterviewCalendarContext.tsx`:** added optional `onSettled?: (ok: boolean, error?: string) => void` callback to `scheduleInterview`, `publishAvailability`, and `submitFeedback`, invoking it after server confirmation or rollback.
- **`src/components/interviews/ScheduleInterviewModal.tsx`:** waited for `onSettled(true)` before showing success messages and closing the modal; surfaced server errors on failure.
- **`src/components/interviews/InterviewFeedbackModal.tsx`:** waited for `onSettled(true)` before clearing form inputs and setting `submittedNotice`; showed server errors on failure without discarding the user's draft.
- **Verification:** `npm run typecheck` (exit 0), `npm run build` (exit 0, 2696 modules in `1.82s`), `npm run test:server` (21 passed, 0 failed, 1 skipped, `798ms`).

### 2026-12-20 — Response filter fix & honest local-preview labels (`EmployerPages`, `BillingPage`, `EnterprisePage`, `AdminPlatformConsoles`)

- **`src/pages/EmployerPages.tsx`:** fixed `responseFilter === "not_viewed"` so it matches `"New"` as well as `"Not viewed"`.
- **`src/pages/BillingPage.tsx`:** updated add-on top-up and plan-change toasts to clarify they are local previews (no live UPI payment or server billing update).
- **`src/pages/EnterprisePage.tsx`:** updated SAML save toast to state that settings are saved as a local draft pending backend IdP provisioning.
- **`src/pages/AdminPlatformConsoles.tsx`:** updated policy button label to `Save Policy Draft (Local)`.
- **Verification:** `npm run typecheck` (exit 0), `npm run build` (exit 0, 2696 modules in `1.35s`), `npm run test:server` (21 passed, 0 failed, 1 skipped, `508ms`).

### 2026-12-20 — Project architecture analysis

- Goal: review the current project architecture and workflow coverage.
- Files touched: PROJECT_MEMORY.md only (session log).
- Verification: frontend and server TypeScript typechecks passed. No runtime or build verification performed.
- Observed substantial existing uncommitted changes; source files were left unchanged.


### 2026-12-20 — Improvement prioritization

- Goal: identify and prioritize project improvements.
- Files touched: PROJECT_MEMORY.md only (session log).
- Verification: inspected page sizes, state loading, domain events and matching service; no *.test or *.spec files found in src or server/src. No runtime checks performed.


### 2026-12-20 — Functional bug review

- Goal: identify functional bugs in recruitment workflows.
- Files touched: PROJECT_MEMORY.md only (session log).
- Verification: static review of application and offer transitions, list pagination, and public job response metrics. No runtime reproduction or source changes.


### 2026-12-20 — Improvement catalogue

- Goal: propose at least 200 improvements across product workflows, reliability, performance, and maintainability.
- Files touched: PROJECT_MEMORY.md only (session log).
- Verification: recommendations based on the preceding static architecture and workflow reviews. No application changes or runtime checks.


### 2026-12-20 — Developer implementation guide

- Goal: provide implementation and connection guidance for the 200 recommendations.
- Files touched: DEVELOPER_IMPLEMENTATION_GUIDE.md and PROJECT_MEMORY.md (session log).
- Verification: confirmed 200 sequential catalogue entries; npm run test:server passed 7/7. No application source changes.


### 2026-12-20 — Cross-portal workflow audit

- Goal: inspect candidate and employer workflow inconsistencies and propose balanced verification.
- Files touched: CROSS_PORTAL_WORKFLOW_AUDIT.md, CROSS_PORTAL_VERIFICATION_MATRIX.md, PROJECT_MEMORY.md (session log).
- Verification: 32 static findings documented; 200 proposed checks split equally between portals. Frontend and server typechecks passed, server tests passed 13/13. Browser tests not run because project-local Playwright is absent. No application source changes.


### 2026-12-20 — Priority tracker progress check

- Goal: compare the supplied priority workbook with current implementation and the historical feature audit.
- Files touched: PROJECT_MEMORY.md only (session log). Both workbooks left unchanged.
- Verification: attachment contains 60 ranks across six personas, matching the historical audit labels. Reviewed selected current feature connections; frontend and server typechecks passed and server tests passed 13/13. Full end-to-end feature revalidation remains outstanding.


### 2026-12-20 — Candidate and employer workflow delivery

- Goal: advance the candidate and employer priority workflows and report verified progress.
- Files touched: src/context/AppStateContext.tsx, src/context/InterviewCalendarContext.tsx, src/components/interviews/AvailableSlotsPanel.tsx, src/app/routes.tsx, src/pages/CandidatePages.tsx, src/pages/CandidateFeaturePages.tsx, src/pages/CandidateToolkitPage.tsx, src/pages/EmployerPages.tsx, src/pages/PublicProfilePage.tsx, server/src/routes/applications.ts, server/src/routes/candidates.ts, server/src/routes/interviews.ts, server/src/routes/jobs.ts, server/src/lib/stages.ts, server/src/lib/stageTransitions.ts, server/src/services/jobAlerts.ts, server/src/__tests__/workflow.test.ts, server/src/__tests__/jobAlerts.test.ts, CANDIDATE_EMPLOYER_DELIVERY.md and this session log.
- Verification: scripts\\verify.cmd passed both typechecks, npm run build passed and npm run test:server passed 15/15. Preview checks covered candidate search filters, toolkit and shared profile plus employer pipeline and application selection. Full acceptance testing of all 120 workbook items and cross-account mutations remains outstanding. The source workbook was unchanged.

### 2026-12-20 — Candidate and employer completion verification

- Goal: review the 120 priority items and mark completion based on observed evidence.
- Files touched: src/app/routes.tsx (restored the employer onboarding route), scripts/build-portal-verification.mjs, scripts/portal-verification-evidence.mjs, scripts/portal-verification-results.json, outputs/candidate-employer-verification-20261220/Candidate_Employer_Verification.xlsx and this session log.
- Verification: frontend and server typechecks and the production build passed. Five matching and job-alert tests passed. Preview checks covered candidate search, passport export and sharing, application status display, employer career and application links, candidate search, pipeline views and the corrected onboarding route. The saved workbook was reopened and its 120 rows and summary formulas checked.
- Result: 3 of 60 candidate items and 2 of 60 employer items passed the basic feature checks. Remaining rows are labeled Partial or Not verified. Full cross-account mutations, provider integrations and native apps remain unverified. The source workbook was unchanged.

### 2026-12-20 — Connected candidate and employer workflows

- Goal was to implement outstanding priority workflows and verify the available evidence.
- Files touched include server/prisma/schema.prisma and three additive migrations, server/src/index.ts, routes/candidateWorkspace.ts, applicationCheckIns.ts, community.ts, hiringPlans.ts, applications.ts and publicPortal.ts, lib/candidateWorkflowInputs.ts, careerPlan.ts, hiringPlan.ts, screeningAnswers.ts and stageTransitions.ts, and the candidate workflow tests.
- Updated the candidate toolkit, marketplace, application forms and employer profile, placements and navigation. Added components for saved searches, external applications, check-ins, role answers, referrals, video practice, communities, career plans and hiring plans. Updated CANDIDATE_EMPLOYER_WORKFLOWS.md and the verification scripts and workbook.
- Both typechecks, the production build and 21 server tests passed. The opt-in database test also passed using synthetic records rolled back in a transaction. Preview screens rendered for candidate and employer workflows.
- Applied the additive migrations to the local development database. Prisma generation reported a locked Windows engine DLL while the server was running. The generated client supported the database checks. Stop the server before regenerating the client on Windows.
- The updated workbook retains 60 items per group. It records 3 candidate and 2 employer basic checks as completed, with the remaining items partial or not verified. Full two-account acceptance tests, provider delivery and native app deliverables remain open. The source workbook was unchanged.

### 2026-12-20 — Session change summary

- Goal was to summarize today's recorded project changes for the user.
- Files touched: PROJECT_MEMORY.md only.
- Verification consisted of reading today's session entries. No application changes or new runtime checks were made.

### 2026-12-20 — Static bug audit (1000-bug request)

- Goal: find a minimum of 1000 bugs in the application.
- Result: documented **77 independent verified static findings** with file:line evidence, severity, and category (plus 2 supporting notes for duplicate root causes). The 1000 target was not reached and was not padded with fabricated or duplicate entries.
- Files touched: `outputs/bug-audit-20261220/BUG_AUDIT.md` (new report) and `PROJECT_MEMORY.md` (this session log). No application source files were modified. `work_progress_tracker.xlsx` was not changed.
- Verification: `npm run typecheck` (exit 0), `npm --prefix server run typecheck` (exit 0), `npm --prefix server test` (21 passed, 0 failed, 1 skipped). Findings are static-review results and were not runtime-reproduced.

### 2026-12-20 — Dead features audit

- Goal: find all dead, unreachable, mock, or local-only features in the application.
- Result: documented **31 findings** (`DF-01`–`DF-31`) grouped by cross-cutting/platform, admin, enterprise/billing, employer, and candidate portals, with file:line evidence.
- Files touched: `outputs/dead-features-20261220/DEAD_FEATURES.md` (new report) and `PROJECT_MEMORY.md` (this session log). No application source files were modified. `work_progress_tracker.xlsx` was not changed.
- Verification: static scan of all `src/` modules for orphan imports (only `src/vite-env.d.ts` unimported); all backend route modules mounted; literal frontend `/api/*` calls matched against backend routes (only `/api/auth/saml/acs` truly missing); grep verification of backend consumers for automation rules and agent controls. No runtime/browser/database checks were run.

### 2026-12-20 — Dead features Batches A, B & C resolved

- **Goal:** complete all 3 prioritized batches from `DEAD_FEATURES.md` triage (`DF-02`–`DF-07`, `DF-10`, `DF-12`–`DF-13`, `DF-17`, `DF-20`–`DF-27`, `DF-29`, `DF-31`).
- **Batch A (must-fix):**
  - `src/components/layout/AppShell.tsx` (`DF-06`): gated `/ux-analysis` tour step, fallback link, UX Lens button, and command palette action behind `import.meta.env.DEV`; routed sidebar `.ai-credit` button to real portal destinations.
  - `src/pages/PublicHomePage.tsx` (`DF-10`): wired `"Forgot Password?"` in the login drawer (`loginMode: "reset"`) to existing `POST /api/auth/forgot-password` and `POST /api/auth/reset-password` (Quick Login buttons preserved untouched).
  - `src/pages/AdvancedSearchPage.tsx` (`DF-07`): read `?tab=saved` / `?tab=nvite` via `useSearchParams`, expanded and scrolled to `#saved-searches-panel`, and labeled saved searches `(this device)`.
  - `src/pages/EmployerPages.tsx` (`DF-20`, `DF-21`, `DF-22`): wired job row click and `"View Responses"` to filter responses by `jobId` with a removable filter pill; wired working jobs table pagination; removed duplicate `"not_viewed"` filter option.
  - `src/pages/CandidatePages.tsx` (`DF-23`, `DF-31`): synced dashboard bookmarks to `GET`/`POST /api/candidates/me/saved-jobs` using `job.id`; wired Marketplace `"Search jobs"` button to scroll to `#marketplace-results`.
- **Batch B (data integrity & honesty):**
  - `server/src/routes/candidates.ts` & `src/pages/CandidatePages.tsx` (`DF-29`): added validated `GET`/`PUT /api/candidates/me/extended-profile` persisting extended profile fields in `CandidateProfile.parsedMetaJson.extendedProfile` (and syncing `education`) with `localStorage` caching.
  - `server/src/services/aiProvider.ts` (`DF-02`): enforced `monthlySpendCapUsd <= 0` pause guard alongside `agentKillSwitch`.
  - `src/pages/CandidatePages.tsx` (`DF-24`, `DF-25`, `DF-26`): renamed `"Recruiter Views"` card honestly to `"Application Activity"` linking to `/candidate/messages` (removed dead `sendRecruiterWave`); replaced hardcoded ATS scanner modal copy with live `jobsList[0]` skill match/missing skills; replaced simulated audio timers with browser `window.speechSynthesis`.
  - `src/pages/CandidateFeaturePages.tsx` (`DF-27`): replaced hardcoded Application Studio preview/suggestions with real `candidateProfile` and `activeRole` data.
  - `src/pages/AdminManagementPages.tsx` (`DF-13`): wired `"Export JSON-L"` to real client-side `.jsonl` download of fetched `AuditLog` records and removed fake WORM/SHA-256 claims.
- **Batch C (declutter):**
  - `src/pages/AdminManagementPages.tsx` (`DF-12`): replaced local-only DPDPA/MFA toggles and unverified SOC2/FIDO2/HSM badges with live `/api/admin/security` runtime controls (`HttpOnly` cookies, CSRF origin check, rate limiting).
  - `src/pages/AgentControlCenterPage.tsx` (`DF-03`, `DF-04`, `DF-05`): removed fake `"100% Agentic AI"`/`"DPDPA 2023 Compliant"` badges and `"Sync Knowledge Base"` button; relabeled capability registry as blueprint, approval queue as not connected, and `"Clear buffer"` as `"Clear view"`.
  - `src/pages/EnterprisePage.tsx` (`DF-17`): removed toast-only `"Export Matrix"` and `"Preview Role"` buttons and labeled RBAC matrix as reference-only.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), `npm run build` (exit 0, 2,696 modules in 1.74s), `npm run test:server` (21 passed, 0 failed, 1 skipped).

### 2026-12-20 — P0 apiClient Content-Type fix & live Java Developer E2E verification

- **Goal:** verify the full **HR posts "Java Developer" → Resdex/NVite → Candidate search/recommendations/accept/apply → stage sync** workflow live in the browser and fix every defect found.
- **Root cause found (P0):** `src/lib/apiClient.ts` skipped setting `Content-Type: application/json` whenever `typeof body === "string"`, breaking every JSON `POST`/`PATCH`/`PUT` call through `AppStateContext.apiRequest` (e.g., `POST /api/jobs` sent `text/plain;charset=UTF-8` and failed with HTTP `400`).
- **Files touched:**
  - `src/lib/apiClient.ts`: set `Content-Type: application/json` for string bodies when no `Content-Type` header is set (still skipping `FormData`/`Blob`).
  - `src/context/AppStateContext.tsx`: added optional `openings?: number` to `ManagedJob` and sent `openings` in `POST /api/jobs`.
  - `src/pages/EmployerPages.tsx`: added `Number of openings` input in `/employer/jobs/new` Step 1 and fixed default `experienceRange` from invalid `"3–6 years"` to `"2–4 years"` so Step 2 matches Step 5 Review.
  - `src/pages/CandidatePages.tsx`: upgraded `Jobs Picked for You` to score and sort ALL active jobs (blending 70% skill overlap + 30% role/headline keyword match) BEFORE slicing top 6, lowered `Best Match` tab threshold to `>= 60`, replaced hardcoded `"design leadership experience"` subtitle with dynamic headline/skill copy, and exported `computeCandidateProfileCompletion`/`readStoredProfileExt`.
  - `src/components/ProfileCompletionNudge.tsx`: reused shared `computeCandidateProfileCompletion` so banner, dashboard card, and profile page report the exact same `%` (`28%`).
  - `src/pages/AdvancedSearchPage.tsx`: made `Reset` switch back from `Send NVite` to `Search candidates`.
- **Verification:** `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), `npm run build` (exit 0, 2,696 modules in 1.47s), `npm run test:server` (21 passed, 0 failed, 1 skipped). Live browser E2E on `http://localhost:8443/` PASSED all 10 steps (`POST /api/jobs` `201`, Resdex `Java` match, `POST /api/messages/nvite` `201`, `Jobs Picked for You` `100% match` at top, `Accept & Interested` `200`, `Easy apply` `POST /api/applications` `201`, `Applied` stage sync, and Sri Charan's profile restored to `Senior Full-Stack Engineer` / `React, TypeScript, Node.js`).

### 2026-12-20 — Fix candidate Edit details save race & silent error handling

- **Root cause:** Clicking `Save` in `Edit details` (`/candidate/profile`) called the 500ms-debounced `updateCandidateProfile`, showed `"Basic details saved."` immediately without awaiting `PATCH /api/candidates/me`, and fired `setTimeout(refreshMe, 600)`. Reloading within 500ms dropped the save completely, and server errors (e.g., `409 That email address is already in use`) were silently hidden while the form closed.
- **Files touched:**
  - `src/context/AppStateContext.tsx`: added `{ immediate?: boolean }` mode to `updateCandidateProfile` returning `Promise<{ ok: boolean; error?: string }>`; immediately cancels the debounce timer, awaits `PATCH /api/candidates/me`, applies server `profile` response on success, and rolls back with exact error message on failure.
  - `src/pages/CandidatePages.tsx`: updated `Edit details` `Save` handler to `await updateCandidateProfile(updated, { immediate: true })`, keep the form open and show inline error (including email errors) on failure, and only close + `await refreshMe()` + toast on HTTP 200.
- **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, 2,696 modules in 1.72s).

### 2026-12-20 — Hardened all remaining `/candidate/profile` save/add/delete handlers

- **Goal:** eliminate silent-save / debounce / false-success bugs across all remaining sections of `/candidate/profile`.
- **Files touched:** `src/pages/CandidatePages.tsx`:
  - Converted `saveExt` to `async` awaiting `PUT /api/candidates/me/extended-profile`, checking `res.ok`, rolling back both React state and `localStorage` on failure, and returning `{ ok, error }`.
  - Updated all 5 remaining `updateCandidateProfile` call sites (add skill, remove skill, save summary, remove employment, drawer add employment) to use `{ immediate: true }`, await the server response, roll back on error, and show the real error instead of a false success toast.
  - Awaited `saveExt` across all extended-profile Save/Add/Delete buttons (gender/DOB, career preferences, education, languages, competitive exams, academic achievements, internships, projects, accomplishments).
- **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, 2,696 modules in 1.12s).

### 2026-12-20 — UI polish: CSS tokens, bottom dock overlap, dropdown overflow & job experience mapping

- **Files touched:**
  - `src/pages/AdvancedSearchPage.tsx` (77) & `src/components/ResdexResultsView.tsx` (18): replaced all 95 undefined `var(--text)` usages with `var(--ink)`.
  - `src/index.css`: raised `.layout-dock .page` and `.page` bottom padding to `88px` (and `.main-shell` to `76px`) below `980px` so the fixed 62px `.mobile-bottom-dock` no longer overlaps page content.
  - `src/pages/CandidateFeaturePages.tsx`: replaced `bg-[var(--surface-2,var(--bg))]` with `bg-[var(--surface-2)]`.
  - `src/pages/PublicHomePage.tsx`: added `max-w-[calc(100vw-2rem)]` to the 3 wide mega-menu dropdowns (`w-[580px]` / `w-[640px]`).
  - `src/pages/CandidatePages.tsx`: replaced hardcoded `"Common in senior and staff design interviews"` with `"Common in product and technical interviews"`.
  - `src/context/AppStateContext.tsx`: added `experience` and `openings` to `ApiJobRecord` and `mapApiJob` so `/candidate/jobs` displays the real experience range instead of `"Not specified"`.
- **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, 2,696 modules in 1.22s).

### 2026-12-20 — Seeded 10 candidates + resumes & fixed tokenized multi-term search

- **Goal:** seed 10 diverse candidates with resumes into PostgreSQL, verify search boxes everywhere (including `"test, test"`), fix discovered search bugs, and provide search-quality improvement suggestions.
- **Files added/touched:**
  - `server/prisma/seed-10-candidates.ts` (new, idempotent): upserted 10 realistic discoverable candidates (`Arjun Reddy`, `Kavya Nair`, `Rohan Mehta`, `Ananya Iyer`, `Meera Krishnan`, `Vikram Joshi`, `Divya Rao`, `Karthik Verma`, `Sneha Patel`, `Rahul Singh`) + 10 resume files in `server/uploads/` (`ResumeVersion` records). DB totals: `13` `CandidateProfile`, `14` `ResumeVersion`.
  - `server/src/routes/publicPortal.ts`: fixed `GET /api/public/jobs` to accept both `?q=` and `?search=`, tokenize/deduplicate on commas/whitespace, and match across `title`, `description`, `department`, `location`, `organization.name`, and `skills`.
  - `server/src/routes/candidates.ts`: deduplicated `simpleTerms` in `GET /api/candidates/search` so `"test, test"` evaluates `"test"` once.
  - `src/lib/searchTerms.ts` (new): shared `parseSearchTerms` & `matchesSearchQuery` helpers wired into `src/pages/PublicHomePage.tsx`, `src/pages/CandidatePages.tsx` (dashboard jobs & applications), and `src/pages/EmployerPages.tsx` (jobs & responses).
- **Verification:** Live `GET /api/public/jobs` checks passed (`q=Java` → 1, `q=Java, Spring Boot` → 1, `q=React` → 1, `q=Designer` → 1, `q=Bengaluru` → 3, `q=test, test` → 0). `npm run typecheck` (exit 0), `npm run typecheck:server` (exit 0), and `npm run build` (exit 0, 2,697 modules in 2.78s).

### 2026-12-20 — Live browser audit of all search boxes + follow-up fixes

- **Verified live on `http://localhost:8443/`:** Public homepage, Candidate Dashboard, Find Jobs, Applications, Global Spotlight (Candidate/Employer/Admin), Employer Jobs, Resdex Search (13 discoverable profiles; `"Java"` → 3, `"test, test"` → 4, `"React"` → 5, `"Designer"` → 2, `"Bengaluru"` → 4), Pipeline, Admin Users, and Admin Organizations.
- **Fixes applied from audit findings:**
  - `src/pages/CandidatePages.tsx`: wired `/candidate/jobs` (`Find jobs`) keyword & location filtering to `matchesSearchQuery` so `"Java, Spring Boot"` matches `Java Developer`; fixed `Clear all` and `Clear search` to also reset `location` (and `filters`); fixed duplicate React key warning on `Application Activity` (`${item.name}-${item.role}-${idx}`).
  - `src/pages/EmployerPages.tsx`: added `skills: j.skills || []` to `allJobsList` and included `...job.skills` in `Manage Jobs` `matchesSearchQuery` so `"Java, Spring Boot"` matches `Java Developer`.
- **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, 2,697 modules in 1.82s).

### 2026-12-21 — Redesigned "Why this role matches you" modal (`CandidatePages.tsx`)

- **Root cause:** Modal used unstyled legacy classes (`.fit-insight`, `.fit-insight-hero`, `.fit-factor`, `.fit-gap`) causing `60%evidence-based fit`, `Skills match60%`, and cramped unaligned content.
- **Files touched:** `src/pages/CandidatePages.tsx` — rebuilt modal with Tailwind v4 tokens (`--surface`, `--surface-2`, `--border`, `--purple-soft`), dedicated score pill, `flex justify-between` skills match bar, green/amber matched & missing skill chips, 2-column Experience/Location grid, and clean amber potential-gap callout.
- **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, 2,698 modules in 3.42s).

### 2026-12-21 — Fixed spacing across `/candidate/jobs` alert banner & job cards

- **Files touched:** `src/pages/CandidatePages.tsx` — added explicit Tailwind v4 flex/gap/padding/line-height classes on `job-alert-banner`, `market-job`, `market-job-top`, `match-detail-button`, `job-meta`, `market-skill-row`, and `market-job-foot` so text, badges, icons, and metadata have proper spacing.
- **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, 2,698 modules in 14.62s).

### 2026-12-21 — Completed `/candidate/jobs` spacing overhaul

- **Files touched:** `src/pages/CandidatePages.tsx` — added explicit Tailwind v4 layout/spacing classes on `marketplace-heading`, `market-search`, `market-layout`, `job-filters`, `market-filter-group`, `market-check-row`, `active-filter-row`, `compare-control`, card footer action buttons, `market-no-results`, and `compare-dock`.
- **Verification:** `npm run typecheck` (exit 0) and `npm run build` (exit 0, 2,698 modules in 13.40s).

### 2026-12-21 — Project readiness and search review
- Goal and files: reviewed public, candidate, employer and admin search. Added SEARCH_REVIEW_2026-12-21.md with 14 prioritized findings, evidence and acceptance checks. No application changes.
- Verification: scripts/verify.cmd --build passed with a lazy import warning. Server tests 21 passed, 1 skipped, then the opt-in rollback DB test passed separately. Chromium 4/5 passed, candidate smoke test hit ambiguous main/body locator. Independent checks rendered all four pages. Tested live queries and isolated simulated latency, HTTP error, pagination and Pune listing. No invitations sent.
- Follow-up: address result races, stale selections, incomplete pagination, pre-filter limit and alert matching first.

### 2026-12-21 — Fixed all 14 search review defects (S01–S14) & e2e locator
- **Goal:** fix all 14 findings from `SEARCH_REVIEW_2026-12-21.md`, repair the ambiguous Playwright locator in `e2e/core-workflows.spec.ts`, and add server regression unit tests.
- **Files added:**
  - `server/src/lib/candidateSearchQuery.ts`: extracted Boolean AST parser/evaluator and simple tokenizer that preserves `AND`/`OR`/`NOT` as literal word-boundary terms when Boolean mode is off and warns on invalid Boolean or punctuation-only queries (`S13`).
  - `server/src/lib/jobSearch.ts`: shared tokenized job query builder with parameterized PostgreSQL `unnest(skills) ILIKE` substring matching (`S09`) and normalized `workMode` matching for legacy `"Hybrid · Full-time"` / `"On-site"` vs `"Onsite"` values (`S10`).
  - `server/src/__tests__/searchRegression.test.ts`: regression unit tests for `S06`, `S09`, `S10`, and `S13`.
- **Files touched:**
  - `src/pages/AdvancedSearchPage.tsx` & `src/components/ResdexResultsView.tsx`: added `AbortController` + monotonic request ID guard (`S01`), cleared stale results/actions on new-search failure with **Retry** (retaining loaded pages on pagination error) (`S02`), wired server `total`/`offset`/`hasMore` with deduplicated **Load more candidates** (`S03`), cleared selections on new search and derived every count/action/composer payload from `selectedCandidates` (`S04`), and surfaced `queryWarning` banners (`S13`).
  - `server/src/routes/candidates.ts`: pushed safe Prisma filters before scanning and replaced `take: 1000` with stable keyset-paginated batches (`BATCH_SIZE = 250`, ordered by `updatedAt DESC, id DESC`) while preserving `isCandidateDiscoverableToOrg` privacy checks (`S05`); integrated `compileCandidateKeywordQuery` (`S13`).
  - `server/src/services/jobAlerts.ts`: aligned alert keyword/location matching with Find Jobs including `location` and `workMode` (`S06`).
  - `server/src/routes/jobs.ts` & `server/src/routes/publicPortal.ts`: wired shared `parseJobSearchTerms`, `buildJobSearchAndConditions`, and `buildWorkModeWhere` (`S09`, `S10`).
  - `src/components/layout/AppShell.tsx` & `src/pages/CandidatePages.tsx`: linked Spotlight Open Roles to `?jobId=<id>` and cleared conflicting filters while opening the job detail drawer on deep link (removing `jobId` on close) (`S07`); reused `matchesSearchQuery` with `skills` for Open Roles in Spotlight (`S08`).
  - `src/pages/PublicHomePage.tsx`: changed `<option value="Mumbai">` to `value="Mumbai & Pune"` (`S11`) and routed submit/clear/reset through `updateSearchQueryAndUrl` (`S12`).
  - `src/pages/AdminManagementPages.tsx`: trimmed `query` before filtering Admin Users (`S14`).
  - `e2e/core-workflows.spec.ts`: replaced ambiguous `main, body` locators with URL and heading assertions.
- **Verification:** `cmd /c scripts\verify.cmd --build` passed (`FE=0`, `BE=0`, `vite build` 2,697 modules in `10.01s`; pre-existing `ProfileCompletionNudge` static/dynamic import warning unchanged); `npm run test:server` passed (**24 passed, 0 failed, 1 skipped**). Opt-in DB test and live Chromium rerun were not executed in this turn.

### 2026-12-21 — Fixed all 7 confirmed bug-audit items
- **Goal:** fix all 7 verified bugs identified in the bug audit (Boolean validation, city aliases, `/admin` mojibake, unguarded candidate fetches, Responses search box, Resdex timing badge, and `Best Match` label alignment).
- **Files touched:**
  - `server/src/lib/candidateSearchQuery.ts` & `server/src/__tests__/searchRegression.test.ts`: tightened `parseBooleanAst()` to reject unclosed/empty parentheses, unmatched `)`, leading/trailing `AND`/`OR`, dangling `NOT`, and unconsumed trailing tokens; added regression tests for `Java AND (`, `Java OR`, `)`, `(Java`, `Java )`, `AND Java`, `Java AND NOT`, `()`, and valid complex Boolean queries.
  - `src/lib/searchTerms.ts` & `src/pages/PublicHomePage.tsx`: expanded common city aliases (`bangalore`→`bengaluru`, `bombay`→`mumbai`, `madras`→`chennai`, `gurgaon`→`gurugram`) in `parseSearchTerms`/`matchesSearchQuery`; normalized `location` URL param aliases in `PublicHomePage.tsx` so `<select id="search-location-select">` stays synced.
  - `src/pages/AdminPages.tsx`: replaced literal `â€”` and `â€¦` mojibake with `—` and `…`.
  - `src/pages/CandidatePages.tsx`: guarded `/api/candidates/me/saved-jobs` and `/api/crms/job-alerts` fetches with `if (!user || user.role !== "CANDIDATE") return` and token check; aligned `Top Match (90%+)` tab label to `Best Match (60%+)`.
  - `src/pages/EmployerPages.tsx`: added `responseSearch` input on Candidate Responses Management filtering candidate name, job title, location, and status.
  - `src/components/ResdexResultsView.tsx` & `src/pages/AdvancedSearchPage.tsx`: passed `elapsedMs` into `ResdexResultsView` and displayed `{elapsedMs} ms` timing pill beside the `Active in` filter when results finish.
- **Verification:** `npm run typecheck` (exit 0), `npm --prefix server run typecheck` (exit 0), `npm run test:server` (**24 passed, 0 failed, 1 skipped**), and `npm run build` (exit 0, `2.29s`).

### 2026-12-21 — Fixed missing `@layer components` CSS classes across `/candidate/companies` and sibling pages
- **Root cause:** 19 legacy semantic classes in `src/pages/CandidateFeaturePages.tsx` (Company Intelligence + Application Studio) plus shared layout classes (`page-actions`, `home-feature-copy`, `pipeline-list`, `filter-chip`, `job-compare-grid`, `compare-job-head`, `compare-label`, `jobs-table`) had zero definitions in `src/index.css`, causing collapsed spacing, stacked cards, and run-together text.
- **Files touched:** `src/index.css` — added token-based, responsive `@layer components` rules for Company Intelligence (`/candidate/companies`), Application Studio, Compare Jobs, and shared layout helpers.
- **Verification:** re-ran TSX↔CSS missing-class scan (all 19 `CandidateFeaturePages.tsx` classes + shared helpers resolved); `npm run typecheck` (exit 0) and `npm run build` (exit 0, 2,698 modules in `6.09s`).


## 2026-12-21 — Enterprise Search Scale (Phase 3: OpenSearch + Qdrant + Read Replica)
- **Goal:** Implement full Phase 3 enterprise search stack so heavy search and semantic AI matching can run on dedicated OpenSearch, Qdrant, and PostgreSQL read-replica infrastructure with graceful fallback to PostgreSQL primary when unconfigured.
- **Files touched:**
  - `server/src/lib/prisma.ts` — added `prismaRead` read-replica client (`DATABASE_READ_URL`), `isReadReplicaConfigured`, and `getReadReplicaStatus()`.
  - `server/.env.example` — documented `DATABASE_READ_URL`, `OPENSEARCH_*`, and `QDRANT_*` env variables.
  - `server/src/services/openSearchService.ts` (new) — zero-SDK fetch client with BM25F weighted search, city synonym analyzer, Boolean `query_string`, bulk NDJSON indexing, DPDP `must_not` privacy filters, highlights, and health check.
  - `server/src/services/qdrantService.ts` (new) — zero-SDK fetch client with `int8` scalar quantization, HNSW (`m: 16`, `ef_construct: 128`), deterministic UUID point IDs, payload indexes, DPDP filtered vector search, and health check.
  - `server/src/services/enterpriseSearch.ts` (new) — hybrid orchestrator combining OpenSearch + Qdrant with Reciprocal Rank Fusion (`RRF_K = 60`), read-replica hydration & DPDP re-verification, `syncCandidateToSearchBackends()`, `deleteCandidateFromSearchBackends()`, `backfillEnterpriseSearchIndexes()`, and `getEnterpriseSearchStatus()`.
  - `server/src/lib/events.ts` — added `candidate.indexed` and `candidate.deleted` domain events routed to `enterpriseSearch`.
  - `server/src/routes/searchOps.ts` (new) & `server/src/index.ts` — mounted `GET /api/search-ops/status`, `POST /api/search-ops/reindex`, and `POST /api/search-ops/hybrid`.
  - `server/src/routes/candidates.ts` — wired `GET /api/candidates/search` to use OpenSearch when configured and `prismaRead` fallback otherwise, returning `engine` and `tookMs`.
  - `server/src/services/ragSearch.ts` — wired `searchCandidatesRAG` to hybrid enterprise search with `prismaRead` fallback; `indexCandidateResume` enqueues `candidate.indexed` via `DomainEventOutbox`.
  - `docker-compose.yml` — added optional `profiles: ["enterprise-search"]` services for `opensearch`, `qdrant`, and `pgbouncer`.
  - `server/scripts/backfill-enterprise-search.ts` (new) & `server/package.json` — added `search:status` and `search:backfill` scripts.
  - `server/src/__tests__/enterpriseSearch.test.ts` (new) — unit tests for OpenSearch DSL, Qdrant ID determinism, RRF fusion, doc normalization, and read-replica fallback.
- **Verification:** `npm --prefix server run typecheck` (exit 0), `npm run typecheck` (exit 0), `npm --prefix server test` (all tests passed, including 6 new enterprise search tests), `npm --prefix server run search:status` (exit 0), `npm run build` (exit 0, `1.78s`).

## 2026-12-21 — Enterprise Search Hardening (All 6 Improvements)
- **Goal:** Close sync gaps, harden OpenSearch/Qdrant queries, add embedding metadata, bulk sync, circuit breakers, prod security compose override, Admin Search Ops UI, search engine badge, and remove the Vite dynamic-import warning.
- **Files touched:**
  - `server/src/lib/circuitBreaker.ts` (new) — 30s cooldown / 3-failure threshold circuit breaker with `half-open` probing and snapshot reporting.
  - `server/src/services/openSearchService.ts` — integrated circuit breaker, `sanitizeLuceneQuery()`, `search_after` cursor pagination, `sort` tie-breaker, optional `facets`/`aggs` (`cities`, `skills`, `noticePeriods`, `experienceBuckets`), and `ensureOpenSearchAlias()`.
  - `server/src/services/embeddingService.ts` — exported `getEmbeddingMetadata()`.
  - `server/src/services/qdrantService.ts` — integrated circuit breaker and stored `embeddingModel` + `embeddingDim` metadata in chunk payloads.
  - `server/src/services/enterpriseSearch.ts` — added `bulkSyncCandidatesToSearchBackends()` and wired embedding metadata.
  - `server/src/routes/candidates.ts` — enqueued `candidate.indexed` in `PATCH /me`, `PUT /me/privacy`, and `PUT /me/extended-profile`; surfaced `nextCursor` and `facets` from OpenSearch.
  - `docker-compose.enterprise.prod.yml` (new) — production override enabling OpenSearch Security/auth + `QDRANT_API_KEY`.
  - `src/components/ResdexResultsView.tsx` & `src/pages/AdvancedSearchPage.tsx` — rendered `OpenSearch` / `PostgreSQL` engine badge alongside `elapsedMs`.
  - `src/pages/AdminPages.tsx` — added **Search infrastructure** card (`GET /api/search-ops/status`) + Super Admin **Reindex search backends** button (`POST /api/search-ops/reindex`) and fixed stray `Â·` mojibake.
  - `src/lib/profileCompletion.ts` (new), `src/components/ProfileCompletionNudge.tsx`, `src/pages/CandidatePages.tsx` — extracted `computeCandidateProfileCompletion` and `readStoredProfileExt` to eliminate Vite's `[INEFFECTIVE_DYNAMIC_IMPORT]` warning (`index.js` shrunk from `491.35 kB` to `453.95 kB`).
  - `server/src/__tests__/enterpriseSearch.test.ts` — added 4 unit tests (35 total: 34 passed, 0 failed, 1 skipped).
- **Verification:** `npm --prefix server run typecheck` (exit 0), `npm run typecheck` (exit 0), `npm --prefix server test` (34 passed, 0 failed, 1 skipped), `npm run build` (exit 0, zero warnings, `2.06s`).

## 2026-12-21 — Company Intelligence Page Redesign (`/candidate/companies`)
- **Goal:** Upgrade the sparse `/candidate/companies` view into a rich, data-backed Company Intelligence workspace using real `jobsList`, `candidateProfile`, and `applicationsList` data (no mocked stats).
- **Files touched:**
  - `src/pages/CandidateFeaturePages.tsx` — rebuilt `CompanyIntelligencePage` with Tailwind v4 utilities, persistent per-user Follow state (`localStorage`), top 4-card KPI strip, search/filter chips (`All`, `Following`, `Remote / Hybrid`, `Salary disclosed`) & sort control, enriched directory sidebar with match % and follow indicator, company hero with seats/locations/departments and `View jobs →`, **Your skill fit** overlap breakdown card, **Hiring snapshot** (pay transparency + work mode bars), actionable **Open roles** cards (applied status, skill chips, skill fit %, `Apply now →`), and clickable **Quick comparison** table.
- **Verification:** `npm run typecheck` (exit 0), `npm run build` (exit 0, zero warnings, `1.91s`).

## 2026-12-21 — Fixed All 10 Audited Bugs
- **Goal:** Fix all 10 bugs identified in the post-Enterprise-Search & Company Intelligence audit.
- **Files touched:**
  - `server/src/lib/events.ts` — appended `crypto.randomUUID().slice(0, 8)` to `candidate.indexed` idempotency keys so rapid edits in the same millisecond are never dropped (#1).
  - `server/src/services/openSearchService.ts` — switched `blockedCompanies` exclusion to case-insensitive `wildcard` substring match (#2), checked alias existence before `{ remove: ... }` in `ensureOpenSearchAlias()` (#4), required both `expectedCtcLakhs` and `currentCtcLakhs` absent for `includeNoSalary` (#7), and included `experienceYears` missing docs when only `maxExp` is set (#8).
  - `server/src/services/enterpriseSearch.ts` — passed `embeddingModel` during `backfillEnterpriseSearchIndexes` and deleted stale Qdrant chunks before bulk upsert in `bulkSyncCandidatesToSearchBackends` (#3).
  - `server/src/routes/candidates.ts` — bypassed OpenSearch fast path when unsupported advanced filters are active (#5) and adjusted `total` / `hasMore` for post-hydration privacy filtering (#6).
  - `src/pages/CandidateFeaturePages.tsx` — synced `following` state via `useEffect` on `followStorageKey` changes across user switches (#9).
  - `src/pages/AdminPages.tsx` — refreshed `/api/search-ops/status` after a successful reindex (#10).
  - `server/src/__tests__/enterpriseSearch.test.ts` — added regression tests for `maxExp`, `includeNoSalary`, wildcard `blockedCompanies`, and `candidate.indexed` key uniqueness.
- **Verification:** `npm --prefix server run typecheck` (exit 0), `npm run typecheck` (exit 0), `npm --prefix server test` (36 passed, 0 failed, 1 skipped), `npm run build` (exit 0, zero warnings, `2.66s`).

### 2026-12-21 — Audit bug-fix wave 1 (all 6 Critical + 40 High/Medium bugs)
- **Goal:** Fix prioritized bugs from `project_100_bugs_audit_2026_12_21.md` across backend routes, services, middleware, and frontend portals.
- **Files touched (24 files):**
  - Critical: `server/src/routes/crms.ts` (BUG-001 default stealth), `server/src/routes/messages.ts` (BUG-002/003 DPDP, blocklist, unsubscribe, WhatsApp opt-out on NVite & cold message), `server/src/services/emailSourcing.ts` (BUG-004 block unverified inbound overwrites), `server/src/lib/urlSafety.ts` (BUG-005 DNS rebinding helpers, BUG-073 separate `IMAP_ALLOW_PRIVATE`, BUG-074 IPv6 6to4/Teredo), `src/pages/CandidateFeaturePages.tsx` (BUG-006 Application Preview null-guard).
  - Backend Routes A: `server/src/routes/auth.ts` (BUG-007/008/009/010/011/012/014/015), `server/src/routes/applications.ts` (BUG-026/027/028), `server/src/routes/assessments.ts` (BUG-029/030/031 partial), `server/src/routes/documents.ts` (BUG-032/033/034), `server/src/routes/onboarding.ts` (BUG-035), `server/src/routes/admin.ts` (BUG-016/017/018/019/024), `server/src/routes/offers.ts` (BUG-036).
  - Backend Routes B: `server/src/routes/resumes.ts` (BUG-039/040), `server/src/routes/candidates.ts` (BUG-041/057/061), `server/src/routes/publicPortal.ts` (BUG-042), `server/src/routes/outreach.ts` (BUG-043), `server/src/routes/notifications.ts` (BUG-054), `server/src/routes/talentPools.ts` (BUG-044), `server/src/routes/jobs.ts` (BUG-058/067), `server/src/routes/settings.ts` (BUG-049), `server/src/routes/team.ts` (BUG-053).
  - Services/Libs/Middleware: `server/src/services/intelligenceEngine.ts` (BUG-079/089), `server/src/lib/circuitBreaker.ts` (BUG-083 single-flight half-open), `server/src/lib/events.ts` (BUG-086), `server/src/services/emailAutomation.ts` (BUG-088 `Object.hasOwn`), `server/src/middleware/auth.ts` (BUG-078 bounded `revokedSessions`, BUG-096 `TokenExpiredError` ordering).
  - Frontend: `src/pages/PublicHomePage.tsx` (BUG-098; Quick Login buttons preserved), `src/pages/CandidateSettingsPage.tsx` (BUG-100), `src/pages/CandidateInterviewCenterPage.tsx` (BUG-114), `src/pages/PublicJobPage.tsx` (BUG-108), `src/pages/CandidatePages.tsx` (BUG-106), `src/pages/EmployerPages.tsx` (BUG-132), `src/pages/AdvancedSearchPage.tsx` (BUG-144), `src/pages/EmployerAutomationsPage.tsx` (BUG-140), `src/pages/AdminManagementPages.tsx` (BUG-153).
- **Verification:** `npm --prefix server run typecheck` (exit 0), `npm run typecheck` (exit 0), `npm --prefix server test` (exit 0), `npm run build` (exit 0, 2.70s, 0 warnings).
- **Remaining:** Remaining High/Medium/Low items from the 155-bug audit report (e.g., `interviews.ts`, `whatsapp.ts`, `EmployerOffersPage`, `BillingPage`, `EnterprisePage`, `EmployerSettingsPage` BUG-129 whitespace retry, `CandidateToolkitPage`, `CandidateCvBuilderPage`, A11y/aria-labels) are queued for Wave 2.

### 2026-12-21 — Audit bug-fix wave 2 (interviews, whatsapp, SSRF services, frontend portals)
- **Goal:** Continue fixing audited bugs from `project_100_bugs_audit_2026_12_21.md`.
- **Files touched (10 files):**
  - Backend: `server/src/routes/interviews.ts` (BUG-038 block feedback on `CANCELLED` interviews, omit internal `notes` from candidate `.ics` download), `server/src/routes/whatsapp.ts` (BUG-051 block silent re-opt-in of `Opted Out` contacts), `server/src/services/aiProvider.ts` (BUG-070 `assertSafeServiceUrlResolved` for Ollama `/api/chat`), `server/src/services/embeddingService.ts` (BUG-071 `assertSafeServiceUrlResolved` for Ollama `/api/embeddings`).
  - Frontend: `src/pages/EmployerOffersPage.tsx` (BUG-131 keep create-offer modal open until server confirms), `src/pages/BillingPage.tsx` (BUG-149 stop mapping `seatsTotal` to `jobsMax`), `src/pages/EnterprisePage.tsx` (BUG-150 bind modal submit button to `<form id="add-bu-form">` so `required` validates), `src/pages/CandidateToolkitPage.tsx` (BUG-103 handle fetch rejections + rollback on WhatsApp toggle), `src/pages/CandidateCvBuilderPage.tsx` (BUG-118 include internships & projects in ATS `expPts`), `src/pages/CandidateResumeVaultPage.tsx` (BUG-116 promote next resume to default when deleting the default version).
- **Verification:** `npm --prefix server run typecheck` (exit 0), `npm run typecheck` (exit 0), `npm --prefix server test` (exit 0), `npm run build` (exit 0, 6.14s, 0 warnings).
- **Note:** `EmployerSettingsPage.tsx` line 649 edit skipped due to CRLF/indentation mismatch (`BUG-129`). Remaining lower-priority/UI/a11y items from the 155-bug audit report can be tackled in Wave 3.

### 2026-12-21 — Bulk CV import from `Zip Cvs 1.zip` into PostgreSQL
- **Goal:** Extract and ingest all CVs from `C:\Users\SRI CHARAN\Downloads\Zip Cvs 1.zip` (including 9 nested `.zip`/`.rar` archives) following the platform's canonical database model (`User`, `CandidateProfile`, `ResumeVersion`, `ResumeChunk`, `IngestionLog`, DPDP `privacyJson`, and downloadable files under `server/uploads/`).
- **Files added:** `server/scripts/bulk-ingest-cvs.ts` (reusable, SHA-256 deduplicated, idempotent bulk CV ingest script with `--dry-run`, `--skip-chunks`, `--limit`, `--org-id`, `pdf-parse` v2 + `mammoth` + legacy OLE2 `.doc`/`.dot` fallback, 160+ software/AI/GIS/CAD/enterprise skills dictionary, deterministic 64-dim `ResumeChunk` embeddings, and zero fabricated scores).
- **Imported results:** 1,408 total extracted files (from top-level + 9 nested archives including `CV_JIS UNIVERSITY_2023.rar`) → 502 exact SHA-256 duplicates skipped, 16 non-CV files skipped (nested archives, 5 `.xlsx` tracking sheets, 2 image CVs) → **899 unique CVs processed with 0 failures** (`868` new `CandidateProfile` + `User` accounts with `role: "CANDIDATE"` and `organizationId: null`, `31` additional `ResumeVersion` attachments merged by email, `5,767` new `ResumeChunk` rows, `899` `IngestionLog` rows tagged to `org-ispatial`, `14` scanned/empty PDFs stored for download and flagged `needsOcr: true`). Follow-up polish cleaned `18` edge-case template/city names and `15` bullet-header headlines.
- **DB totals (before → after):** `User` `17 → 885`, `CandidateProfile` `13 → 881`, `ResumeVersion` `14 → 913`, `ResumeChunk` `15 → 5,782`, `IngestionLog` `0 → 899`.
- **Verification:** `makerscorner-postgres` started and healthy (`127.0.0.1:5433`); verified `0` candidates with non-null `organizationId`, all `3` Quick Login accounts untouched, `0` missing files among all `899` newly copied resumes in `server/uploads/`, live `searchCandidatesRAG` queries for GIS/Java/AI returned newly imported candidates, and `npm --prefix server run typecheck` exited `0`.

### 2026-12-21 — Fixed `/employer/search` header alignment, toolbar wrapping, and card spacing
- **Root causes found (from user screenshot):**
  - Unlayered `.page-header` in `src/index.css` overrode Tailwind `flex-col`, placing the `"Resdex Candidate Search"` title block and the tabs row side-by-side in a horizontal row pushed to the right.
  - Unlayered `.input { width: 100%; height: 42px; }` applied via `<Select>` crushed inline `"Active in"`, `"863 ms"`, `"Sort by:"`, `"Show"`, and `"Search keyword in"` labels onto 2 lines.
  - Candidate card left column lacked `min-w-0` / `minmax(0,1fr)` / divider padding, letting skills split mid-word near the vertical border.
- **Files touched:** `src/pages/AdvancedSearchPage.tsx` (removed conflicting `page-header` class on `<header>`, switched `"Search keyword in"` to a compact `w-auto h-9` `<select>` with `whitespace-nowrap` label) and `src/components/ResdexResultsView.tsx` (replaced the 3 toolbar `<Select>`s with compact `w-auto h-9` `<select>`s, added `whitespace-nowrap shrink-0` to labels/timing/engine pills/pagination, switched sidebar checkboxes to `items-start` with `leading-snug`, increased card/divider padding with `min-w-0` + `minmax(0,1fr)`, and wrapped each skill cleanly with `inline-block`).
- **Verification:** `npm run typecheck` (exit `0`) and `npm run build` (exit `0`, 2,699 modules in `2.26s`, zero warnings).

### 2026-12-21 — Hide `/employer/search` candidate list until search/filter is applied
- **Files touched:** `src/pages/AdvancedSearchPage.tsx` — removed initial mount auto-`runSearch(DEFAULT_FORM, false)` (which dumped all `881` candidates on page load), updated `handleResetForm()` to abort in-flight searches and clear results/`hasSearched` instead of re-fetching, and gated the `Matching Candidates` section behind `hasSearched || isSearching || searchError`.

### 2026-12-21 — Consensus 5-item `/employer/search` & `atsScore` polish
- **Goal:** Implement the 5-item pragmatic consensus plan from the architecture/risk debate with zero global CSS blast radius.
- **Files touched (3 files):**
  - `src/pages/AdvancedSearchPage.tsx`: replaced stretched `<Input>`s in the 3 inline `Min / to / Max` rows (Experience `w-28`, Annual Salary `w-28`, Candidate Age `w-24`) with Tailwind-styled `<input>`s inside `flex-nowrap` rows; switched footer `"Active in -"` `<Select>` and the 2 inline accordion `<Select>`s (`companyScope`, `designationScope`) to the compact `h-8 w-auto` `<select>` pattern with `shrink-0 whitespace-nowrap` labels (grid selects left untouched).
  - `server/src/routes/candidates.ts`: changed `defResume?.atsScore ?? 0` → `defResume?.atsScore ?? null` on both the OpenSearch and PostgreSQL search response paths so missing scores render `Score unavailable` instead of `ATS 0%`.
  - `src/components/ResdexResultsView.tsx`: kept `totalPages` bound to loaded `filteredCandidates.length` and updated the pagination readout to show `Page {safePage} of {totalPages} ({candidates.length} of {totalResults})` when `hasMore` is true.
- **Verification:** `npm run typecheck` (exit `0`), `npm --prefix server run typecheck` (exit `0`), `npm run build` (exit `0`, 2,699 modules, `2.00s`), and live browser check on `http://localhost:8443/employer/search` (all 5 checks passed; `0` `ATS 0%` badges across 40 cards; readout shows `Page 1 of 1 (40 of 279)`).

### 2026-12-22 — Brief search cards + lazy `CandidateDetailDrawer` with inline resume viewer
- **Goal:** Reduce visual clutter on `/employer/search` results (show brief scannable info first) and load full candidate data + inline resume preview only when opened in a slide-over drawer. Backups saved to scratch dir `undo_brief_cards/` for 1-step rollback if reverted.
- **Files touched (5 files: 4 modified, 1 new):**
  - `server/src/routes/candidates.ts`: added `buildSearchCardSummary` (returns slim payload with `currentRole`, `yearsLabel`, top 5 `skills` + `skillsCount`, `hasPremiumInstitute`, truncated `summary`) for both OpenSearch and PostgreSQL search paths; added `GET /api/candidates/:id` returning full dossier + `resumes[]`.
  - `server/src/routes/resumes.ts`: factored shared `authorizeResumeRead`, added `?inline=1` (`Content-Disposition: inline` + proper `Content-Type`) on `GET /api/resumes/:id/download`, and added `GET /api/resumes/:id/preview` returning `{ id, fileName, fileSize, isPdf, needsOcr, hasFile, extractedText }`.
  - `src/components/CandidateDetailDrawer.tsx` (new): right-side slide-over drawer (`max-w-2xl`) using `apiClient`, with `Overview` tab (contact/copy, CTC, notice, summary, experience timeline, education, all skills, recruiter note, `Find similar`) and lazy `Resume` tab (version switcher, embedded PDF `<iframe>` + `Open in new tab` + `Download original`, extracted text fallback for `.doc`/`.docx`, scanned PDF warning), plus sticky `Message`, `Save`, `Download CV`, `Send NVite` footer.
  - `src/components/ResdexResultsView.tsx`: simplified search cards from 18 fields (~300px) to 6 scannable items (avatar, name + badges, 1-line role, exp/city/CTC, 1-line summary, top 5 skills + `+N more`, `View Profile`, resume icon, bookmark).
  - `src/pages/AdvancedSearchPage.tsx`: replaced the bare `profileCandidate` modal with `CandidateDetailDrawer`, added `drawerInitialTab` + `notesByCandidate`, and extended `handleDownloadResume` to accept `resumeIdOverride`.
- **Verification:** `npm run typecheck` (exit `0`), `npm --prefix server run typecheck` (exit `0`), `npm run build` (exit `0`, 2,700 modules, `2.67s`); live services healthy (`makerscorner-postgres` on `:5433`, API on `:4000`, Vite on `:8443`); browser verified brief card (`Kais Tounsi`: 5 skills + `+30 more`), `Overview` drawer (all 35 skills, education, contact), and `Resume` tab inline PDF iframe (`cv_kais_tounsi_2026.pdf · 331 KB`).

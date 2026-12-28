# MakersCorner API Reference (Key Endpoints)

All authenticated endpoints accept either the `httpOnly` `tn_session` cookie or `Authorization: Bearer <token>`.

## Health & SEO
- `GET /api/health` — Basic health status
- `GET /api/health/live` — Liveness probe
- `GET /api/health/ready` — Readiness probe (`dbLatencyMs`, `outboxPending`, `outboxFailed`, `emailFailures24h`)
- `GET /api/public/sitemap.xml` — Dynamic XML sitemap for active jobs

## Auth, MFA, Sessions & Data Rights (`/api/auth`)
- `POST /login`, `POST /register`, `POST /logout`, `GET /me`
- `POST /otp/request`, `POST /otp/verify`
- `GET /mfa/status`, `POST /mfa/setup`, `POST /mfa/enable`, `POST /mfa/disable`
- `GET /sessions`, `DELETE /sessions/:id`, `POST /sessions/revoke-all`
- `GET /me/export`, `GET /me/deletion-request`, `POST /me/deletion-request`, `DELETE /me/deletion-request`

## Candidates (`/api/candidates`)
- `GET /me`, `PATCH /me`, `GET/PUT /me/extended-profile`
- `PUT /me/privacy` (records `ConsentEvent`), `GET /me/consent-history`
- `GET/PUT /me/workspace-items` (`todosJson`, `followedCompanies`)
- `GET /search` (Boolean + structured search)

## Jobs & AI (`/api/jobs`, `/api/ai`)
- `GET /api/jobs`, `POST /api/jobs`, `GET /api/jobs/export.csv`
- `POST /api/ai/jd-quality` (bias/inclusive-language & readability analyzer)

## Settings, Business Units, Webhooks & API Keys (`/api/settings`)
- `GET/POST/DELETE /business-units`
- `GET/PUT /security-policy` (`requireMfa`, `strictDpdp`, `sessionTimeoutMins`)
- `GET/POST/PATCH/DELETE /webhooks`, `GET /webhooks/:id/deliveries`, `POST /webhooks/:id/test`
- `GET/POST/DELETE /api-keys` (raw key shown once; SHA-256 stored)
- `GET /automations/runs`, `POST /automations/dry-run`

## Admin & Operations (`/api/admin`, `/api/ops`)
- `GET /api/admin/ai-usage` (cost, tokens, cap %, provider breakdown)
- `GET/POST /api/admin/approvals`, `PATCH /api/admin/approvals/:id`
- `GET/POST /api/admin/prompts`, `PATCH /api/admin/prompts/:id/activate`
- `GET /api/admin/audit-logs/export` (hash-chained JSONL)
- `GET /api/admin/feature-flags`, `PUT/DELETE /api/admin/feature-flags/:key`
- `GET/POST /api/admin/credits/ledger`
- `GET /api/ops/outbox`, `POST /api/ops/outbox/:id/retry`, `POST /api/ops/outbox/retry-all-failed`
- `GET /api/ops/costs`, `GET /api/ops/retention-preview`, `GET /api/ops/backup-status`

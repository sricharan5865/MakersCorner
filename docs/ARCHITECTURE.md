# MakersCorner Architecture Map

## Overview
MakersCorner is a multi-portal AI talent recruitment platform built as a single-repository TypeScript stack:

- **Frontend (`src/`):** React 19, Vite 8, Tailwind CSS v4, React Router v7, Recharts, Lucide icons.
- **Backend (`server/src/`):** Express 4, Prisma 6, PostgreSQL 16 (`makerscorner-postgres`), Zod validation, Nodemailer/IMAPFlow, Meta WhatsApp Cloud API v21.0, optional OpenSearch / Qdrant / Ollama / Gemini / OpenAI / Claude integrations.

## Portals
- **Public (`/`):** Landing page, job details (`/jobs/:id`), public apply (`/apply/:jobId`), status page (`/status`), dynamic sitemap (`/api/public/sitemap.xml`).
- **Candidate (`/candidate/*`):** Dashboard, jobs, tracker, offers, resume vault, ATS CV builder, messages & NVite inbox, interview center, settings (TOTP 2FA, sessions, consent history, export & deletion).
- **Employer (`/employer/*`):** Dashboard, jobs & CSV export, open talent search, matching, pipeline, outreach, WhatsApp CRM, communication, interviews, offers, referrals, placements, automations, enterprise governance (BUs, security policy), settings (webhooks, API keys).
- **Admin (`/admin/*`):** Organizations, users, AI agent control center (real usage telemetry, approval queue, prompt registry), integrations, security & feature flags, hash-chained audit ledger export, ops console (`/api/ops/*`).

## Key Security & Reliability Controls
- **Authentication:** `httpOnly` `tn_session` cookie + optional Bearer JWT, persistent `RevokedToken` table, `UserSession` device tracking, RFC 6238 TOTP MFA with recovery codes, CSRF Origin/Referer checks.
- **SSRF Defense:** `assertSafeServiceUrlResolved` + `pinnedRequest` DNS socket pinning blocking private IPv4/IPv6, RFC 2765 IPv4-translated, NAT64, 6to4, and cloud metadata endpoints.
- **AI Governance:** Monthly `AiUsageLog` spend caps (80% alert, 100% hard block), `pausedAgents` enforcement (`AGENT_PAUSED`), human approval queue (`AgentApproval`), versioned `PromptTemplate` registry, PII redaction (`piiRedactor.ts`).
- **Data Privacy:** Partial-merge `PUT /me/privacy` with immutable `ConsentEvent` history, self-serve JSON export (`GET /api/auth/me/export`), 30-day scheduled deletion requests (`DeletionRequest`).
- **Boot Validation:** `validateServerConfig()` fails fast in production when secrets or DB URL are missing/weak.

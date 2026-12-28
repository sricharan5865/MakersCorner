# Incident & Operations Runbooks

## Backup & Disaster Recovery (`IMP-108`)
- **Targets:** RPO 15 minutes, RTO 60 minutes (requires automated WAL archiving / snapshots enabled in hosting).
- **Manual Backup:**
  ```bash
  pg_dump "$DATABASE_URL" --format=custom --file=backup-$(date +%Y%m%d-%H%M).dump
  ```
- **Restore Drill:**
  ```bash
  pg_restore --clean --if-exists --dbname="$STAGING_DATABASE_URL" backup-YYYYMMDD-HHMM.dump
  ```
- **Verify:** `GET /api/ops/backup-status` (`SUPER_ADMIN`) confirms connectivity, latency, and live row counts.

## Outbox Backlog / Dead-Letter Queue (`IMP-118`)
1. Check `GET /api/health/ready` (`outboxPending`, `outboxFailed`).
2. Inspect failing rows via `GET /api/ops/outbox?status=FAILED`.
3. Fix underlying dependency (SMTP, OpenSearch, Qdrant, webhook host).
4. Re-queue single event via `POST /api/ops/outbox/:id/retry` or bulk via `POST /api/ops/outbox/retry-all-failed`.

## Email Delivery Failures
1. Check `emailFailures24h` on `/status` or `GET /api/health/ready`.
2. Verify SMTP credentials in Admin Global Settings and run `POST /api/settings/smtp/test`.
3. Confirm DNS records (SPF, DKIM, DMARC) for the sender domain.

## AI Spend Spike / Runaway Agent
1. Inspect `GET /api/admin/ai-usage` and `GET /api/ops/costs`.
2. Pause the specific agent via `pausedAgents` or toggle the global `agentKillSwitch` in Admin Settings.
3. Review recent `AgentApproval` and `AutomationRun` records.

## Elevated 5xx Rate
1. Check server logs filtered by `X-Request-Id`.
2. Confirm DB health (`GET /api/health/ready`).
3. Roll back the last deployment if correlated with a release.

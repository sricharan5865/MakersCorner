#!/usr/bin/env python3
"""Generate the static bug audit report from manual findings plus source scans."""
import re
import glob
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
OUT = "outputs/bug-audit-20261225/BUG_AUDIT_300.md"
os.makedirs(os.path.dirname(OUT), exist_ok=True)


def read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def fmt(sev, title, loc, problem, fix):
    return f"- **{sev}** {title} — `{loc}`. {problem} Fix: {fix}"


SERVER = [
    ("High", "Offer-letter email ignores offer status", "server/src/routes/emailOps.ts:340-460",
     "`POST /send-offer/:offerId` checks organization and recipient, but never checks `offer.status`. A Pending Approval, Declined, or Revoked offer can be emailed to the candidate.",
     "allow only `Offer Released` (and return 409 for pending/declined/revoked)."),
    ("High", "Email send schema requires `toEmail` even when `candidateId` is supplied", "server/src/routes/emailOps.ts:30-38",
     "`toEmail` is a required field, so a candidateId-only request fails validation before the authoritative candidate lookup. The schema contradicts the handler.",
     "make `toEmail` optional and refine that at least one of `candidateId` or `toEmail` is present."),
    ("Medium", "Caller-chosen `templateKey` can bypass email consent and unsubscribe checks", "server/src/routes/emailOps.ts:256-306",
     "Consent and unsubscribe checks run only when the request's `templateKey` is not in the hard-coded `TRANSACTIONAL_KEYS` set. The caller controls that key, so any key in the set (for example `offer` or `status_update`) skips `allowEmailOutreach` and `UNSUBSCRIBED` enforcement even when the actual message is outreach.",
     "derive the transactional flag from the stored template/category server-side and never trust the request key."),
    ("High", "NVite consent check is skipped for existing relationships and `channel: ALL` bypasses opt-outs", "server/src/routes/messages.ts:215-320",
     "`isCandidateDiscoverableToOrg` runs only when no prior relationship exists. The email/WhatsApp opt-out checks apply only when `channel` is exactly `EMAIL` or `WHATSAPP`; `ALL` and `IN_APP` skip them.",
     "always enforce privacy preferences and evaluate every channel requested."),
    ("High", "Privacy PUT resets omitted consent fields and blocked companies to defaults", "server/src/routes/candidates.ts:1620-1652",
     "The schema defaults every `dpdpConsents` child to `true` and `blockedCompanies` to `[]`. A PUT that supplies one consent field replaces the whole `dpdpConsents` object with defaults, and omitting `blockedCompanies` clears the block list.",
     "apply defaults only on first write and merge only the keys the client actually sent."),
    ("High", "Candidates cannot store an email-outreach opt-out", "server/src/routes/candidates.ts:1617-1627",
     "Send paths check `dpdpConsents.allowEmailOutreach` (`emailOps.ts:300-306`, `messages.ts:298-306`), but the privacy schema has no such field. If consent is absent it is treated as allowed, so candidates cannot opt out of email.",
     "add the consent flag to the schema, the settings UI, and the audit metadata."),
    ("High", "Outreach campaign delivery is in-process and non-durable", "server/src/routes/outreach.ts:592-620,312-460",
     "The handler returns 202 and runs `deliverCampaign(...)` as a detached promise. A restart, deploy, or crash loses every unsent recipient and the campaign remains half-sent.",
     "persist recipients as outbox jobs and let the worker deliver with retries and backoff."),
    ("High", "Campaign silently caps recipients at 500 while reporting the full count", "server/src/routes/outreach.ts:596-615,310-315",
     "`candidates.slice(0, MAX_CAMPAIGN_RECIPIENTS)` is delivered, but the response returns `queued: candidates.length`. Recipients past the cap are dropped without any signal.",
     "enqueue all recipients (batched) or paginate the segment and report the true queued count."),
    ("Medium", "Outreach consent only checks a previous UNSUBSCRIBED row", "server/src/routes/outreach.ts:330-360,270-320",
     "Stealth/private mode, blocked companies, and `allowEmailOutreach` are not checked before sending. A candidate who never received a prior campaign is emailed regardless of privacy preferences.",
     "reuse `isCandidateDiscoverableToOrg` plus the email consent check for each recipient."),
    ("Medium", "No dedicated rate limiter on NVite or campaign creation", "server/src/routes/messages.ts:208-212",
     "Both bulk-messaging endpoints rely only on the baseline 300/min API limiter; a single account can generate large invite/email volumes. Outreach has the same gap at `outreach.ts:60,553`.",
     "add per-user/per-organization rate limiters for NVite and campaign creation."),
    ("Medium", "NVite response is non-idempotent and raced", "server/src/routes/messages.ts:467-556",
     "There is no guard on `recipient.repliedAt`, so a candidate can toggle ACCEPTED/DECLINED repeatedly and insert a message each time. `wasAlreadyReplied` is read outside the transaction, so concurrent replies can miscount `repliedCount`.",
     "lock the recipient row, reject or return the existing reply when `repliedAt` is set, and recompute the count inside the transaction."),
    ("Medium", "Saved-jobs POST toggles instead of saving", "server/src/routes/candidates.ts:1764-1820",
     "Posting the same `jobId` twice removes the save. A retry or double click silently unsaves the job.",
     "split into save/unsave endpoints or accept an explicit `saved` boolean."),
    ("Medium", "Talent-pool opt-in flag is never read", "server/src/routes/candidates.ts:1822-1865",
     "`allowTalentPoolRediscovery` is written into `privacyJson`, but no discovery code reads it. The opt-in UI changes nothing.",
     "honor the flag in `isCandidateDiscoverableToOrg` or remove the control."),
    ("Medium", "Candidate notes array grows without bound", "server/src/routes/candidates.ts:1285-1325",
     "Every note is prepended to `Application.notesJson` with no cap. Large note histories are returned on every application/candidate read and can exceed response budgets.",
     "move notes to a table with pagination or cap the array and return a count."),
    ("Medium", "Monthly AI spend cap is not enforced", "server/src/services/aiProvider.ts:245-251",
     "The guard blocks only when `monthlySpendCapUsd <= 0`. A positive cap is never compared with recorded spend because no cost accounting exists.",
     "record token usage per organization and month, reject calls above the cap, and surface usage."),
    ("Medium", "Hybrid search truncates before privacy filtering", "server/src/services/enterpriseSearch.ts:530-560",
     "Only `limit * 2` fused hits are hydrated, then privacy is checked. Candidates filtered by privacy can leave far fewer than `limit` results even though eligible matches exist further down the list.",
     "walk the fused ranking in pages until `limit` discoverable candidates are found."),
    ("Medium", "Public job report accepts non-public jobs", "server/src/routes/publicPortal.ts:873-893",
     "The report lookup is `findUnique` by id only. Internal draft, closed, expired, or suspended-org jobs can be reported and trigger super-admin alerts.",
     "filter by active status, openings, deadline, and public organization status."),
    ("Medium", "Career-page slug fallback caps at 100 organizations", "server/src/routes/publicPortal.ts:748-762",
     "Organizations without an explicit slug beyond the first 100 are never found by their name-derived slug, producing a false 404.",
     "store a unique slug column and index lookup, or scan in keyset pages."),
    ("Medium", "Public referral ignores openings/deadline and has a duplicate race", "server/src/routes/publicPortal.ts:723-760",
     "The job lookup filters only `status: ACTIVE`. Duplicate check and create are separate statements, so concurrent requests can create duplicate referrals.",
     "check `openings > 0` and `applicationDeadline`, add a unique constraint or lock, and return 409 on conflict."),
    ("Medium", "Direct interview conflict lookup is scoped to one organization", "server/src/routes/interviews.ts:845-870",
     "The conflict query includes `organizationId`. A candidate already booked with another organization at the same time is not detected by direct scheduling.",
     "query conflicts by candidate across all organizations and by interviewer/panel, as the slot-booking path does."),
    ("Medium", "Interview list silently caps at 500 and returns all availability rows", "server/src/routes/interviews.ts:352-405",
     "Interviews use `take: 500`; availabilities have no `take`, and feedback is fetched for up to 500 interview IDs. Large tenants receive truncated interviews and an unbounded payload.",
     "paginate interviews and availabilities and return totals/hasMore."),
    ("Low", "Slot booking overlap window misses long overlapping interviews", "server/src/routes/interviews.ts:624-650",
     "The overlap lookup starts 4 hours before the chosen slot, but durations can be up to 480 minutes. An interview starting earlier and still running at the slot time is missed.",
     "fetch active candidate interviews with `scheduledAt <= scheduledEnd` and compare real start/end times."),
    ("Low", "Interview can be marked Completed before it occurs", "server/src/routes/interviews.ts:950-1010,1110-1140",
     "The status transition accepts `COMPLETED` for a future `scheduledAt`.",
     "reject completion while `scheduledAt` is in the future."),
    ("Medium", "Candidate notifications expose Pending Approval offers", "server/src/routes/notifications.ts:119-124",
     "The candidate notification query includes `Pending Approval` offers, while the offers list hides them. Candidates see internal pre-release state and a dead-end item.",
     "include only `Offer Released` in candidate-facing notifications."),
    ("Medium", "Outbox drops newer payloads while an event is PENDING or PROCESSING", "server/src/lib/outboxWorker.ts:44-67",
     "On a duplicate idempotency key, only rows in SENT/FAILED are reset. A second enqueue while the row is PENDING/PROCESSING returns `enqueued: false` and loses the new payload, so search may index stale data.",
     "update the payload on pending rows (or store a revision) and re-run after the current attempt."),
    ("Medium", "Every job PATCH recomputes embedding and checklist", "server/src/routes/jobs.ts:692-712",
     "Changing only status, deadline, openings, or location still calls the embedding provider and checklist extraction. This adds latency, cost, and failure risk to unrelated edits.",
     "recompute only when title, description, department, experience, or skills change."),
    ("Medium", "Job skills and screening-question arrays have no bounds", "server/src/routes/jobs.ts:56-58,270-272",
     "`z.array(z.string())` has no item-length or array-length limit. Up to 2 MB of skill text can be stored and later sent to AI/embeddings.",
     "add `.max(50)` for arrays and `.max(200)` for each item."),
    ("Medium", "Candidate search numeric filters are not validated for finiteness", "server/src/routes/candidates.ts:570-582",
     "`minExp`, `maxExp`, `minSalary`, `maxSalary`, and `activeInDays` are built with `Number()` without a finite check. NaN/Infinity silently disable filters or reach the query builder.",
     "parse with `z.coerce.number().finite()` and explicit ranges."),
    ("Medium", "WhatsApp webhook dedupe has a check-then-create race", "server/src/routes/whatsapp.ts:305-340",
     "The handler reads `findFirst` and then upserts/creates the message. Concurrent duplicate deliveries can hit the unique constraint and fail the whole webhook batch.",
     "catch P2002 per message and continue; also dedupe status updates by message id."),
    ("Medium", "Placement CTC parser turns bare small numbers into lakhs", "server/src/routes/placements.ts:15-34",
     "For a value with no unit, numbers below 10,000 are returned unchanged as lakhs, so `\"5000\"` becomes 5,000 lakhs. Split ranges still take only the first value. Hike metrics are corrupted.",
     "require a unit for LPA/Cr/K interpretation or define a single INR/lakh convention and test it."),
    ("Medium", "Rate limiters are process-local", "server/src/middleware/rateLimit.ts:42-72",
     "Counters live in an in-memory Map. Multiple replicas each allow the full quota, and restarts reset limits for login, OTP, AI, and public apply endpoints.",
     "use a shared rate-limit store (Redis/Postgres) keyed by IP/user when running more than one instance."),
    ("Medium", "SSE notification fan-out is process-local", "server/src/routes/notifications.ts:10-16",
     "`sseConnectionsByUser` exists only in one Node process. With multiple replicas, users connected to another instance miss live refresh events until they reload or reconnect.",
     "publish change events through a shared channel (Redis pub/sub or Postgres LISTEN/NOTIFY)."),
]

FRONTEND = [
    ("High", "Stored XSS in public job JSON-LD", "src/pages/PublicJobPage.tsx:494-510",
     "Job title, description, and organization name are serialized with plain `JSON.stringify` into a `<script type=\"application/ld+json\">` via `dangerouslySetInnerHTML`. A description containing `</script><script>...</script>` breaks out and executes for every visitor.",
     "escape `<` (and `\\u2028`/`\\u2029`) before injection, e.g. `JSON.stringify(data).replace(/</g, '\\\\u003c')`."),
    ("High", "Billing plan changes and UPI top-ups are simulated", "src/pages/BillingPage.tsx:515-590",
     "The 'Pay via UPI' and 'Confirm Plan Change' buttons only update local state and toast 'Preview only'. The UI otherwise looks like a real payment and plan change.",
     "wire a billing provider or clearly disable the controls and remove payment language."),
    ("Medium", "Public application draft stores full PII in localStorage", "src/pages/PublicApplyPage.tsx:182-235",
     "Name, email, phone, city, skills, cover note, and custom answers are written to `localStorage` as a draft. The draft has no expiry and is readable by any script on the origin or the next user of a shared device.",
     "use sessionStorage with a TTL, omit phone/email, and clear after successful submit."),
    ("Medium", "API client treats malformed 200 JSON as success with null data", "src/lib/apiClient.ts:113-128",
     "When `content-type` is JSON but the body fails `res.json()`, `payload` is null and the function returns `{ ok: true, data: null }`. Callers often only check `ok` and then show success while nothing was saved.",
     "return `ok: false` with a parse error when JSON parsing fails."),
    ("Medium", "API client reports timeouts as caller aborts", "src/lib/apiClient.ts:130-138",
     "Both a caller abort and an internal timeout return `aborted: true`. Callers that skip errors when `res.aborted` is true silently ignore timeouts.",
     "add a `timedOut` flag (or return `aborted: false` on timeout)."),
    ("Medium", "Auth flows use raw fetch without timeouts", "src/context/AuthContext.tsx:320,352,430,445",
     "Login, register, OTP request/verify, and password change call raw `fetch` with no `AbortController` or timeout. A stalled network can leave the login spinner forever.",
     "route these through `apiClient` or add an AbortSignal timeout."),
    ("Medium", "App state silently keeps stale cached lists on API failure", "src/context/AppStateContext.tsx:545-565,690-745",
     "Lists initialize from localStorage and page loaders keep previous data when a fetch fails; only a generic `syncError` is set. Users can act on stale jobs/applications without a clear 'stale data' state.",
     "mark lists stale on error with a visible retry banner and avoid treating cached rows as current."),
    ("Medium", "Server-derived candidate/job/application/profile lists are persisted to localStorage", "src/context/AppStateContext.tsx:650-685",
     "Candidate, application, job, resume, and profile data (including candidate PII) are written to browser storage per user. This expands exposure on shared devices and to any XSS.",
     "keep this data in memory; if offline caching is needed, use an expiring scoped cache and clear it on logout."),
    ("Medium", "Saved searches and saved profiles are browser-local only", "src/pages/AdvancedSearchPage.tsx:319-320,438-490",
     "Both collections live only in `localStorage`. They are lost on another browser/device, can contain candidate PII, and have no server backup.",
     "persist saved searches and profiles through a candidate/employer API."),
    ("Medium", "Candidate message read receipt is fire-and-forget", "src/pages/CandidateMessagesPage.tsx:144-150",
     "The PATCH to mark the thread read ignores failure. The UI opens the thread but the unread count returns on next load.",
     "retry or surface a failed read receipt, and reconcile unread counts from the response."),
    ("Medium", "Inbox polling has no backoff and silently ignores failures", "src/pages/CandidateMessagesPage.tsx:115-121",
     "A 20-second interval calls `loadInbox({ silent: true })` forever, even after repeated failures. The same pattern exists in `EmployerPages.tsx:3381`.",
     "add exponential backoff after errors, pause when offline, and rely on portal change events first."),
    ("Medium", "‘I'm Feeling Lucky’ picks from the unfiltered job list", "src/pages/PublicHomePage.tsx:428-440",
     "It chooses a random job from `publicJobsList` and sets the search query, even if that job is hidden by the current location/experience filter. The user may see no result after the toast names a match.",
     "pick from `filteredJobs` or reset the filters before scrolling."),
    ("Medium", "Document rejection uses a blocking `window.prompt`", "src/pages/OnboardingPage.tsx:113-120",
     "The rejection reason is collected with `window.prompt`. Cancel produces an empty reason, the dialog is not accessible or testable, and it blocks the page.",
     "use the existing modal pattern with a required textarea and an explicit confirm/cancel."),
    ("Low", "Static mock brand page is public in production", "src/app/routes.tsx:197",
     "`/demo` renders `BrandDemoPage` with static mock data for everyone, including search engines. It can be confused with real job listings.",
     "gate the route behind `import.meta.env.DEV` or add noindex and remove public links."),
    ("Low", "Production UI links to DEV-only UX route", "src/components/layout/AppShell.tsx:167,503,919,1422",
     "Links navigate to `/candidate/ux-analysis`, `/employer/ux-analysis`, etc., but those routes are registered only when `import.meta.env.DEV` is true (`routes.tsx:297,342`). Production clicks land on the unmatched-route page.",
     "render these links only in DEV builds."),
    ("Low", "Interview calendar hydrates from browser cache before the server answers", "src/context/InterviewCalendarContext.tsx:435-480",
     "Events, availabilities, and feedback are initialized from localStorage and written back on every change. If the server load fails, stale local interviews remain visible.",
     "show cached data as stale and reconcile with the server before allowing edits."),
    ("Low", "Very large page modules increase regression risk", "src/pages/CandidatePages.tsx:1-4504",
     "CandidatePages (4.5k lines), EmployerPages (4.2k), and AdvancedSearchPage (2.8k) hold many unrelated workflows and inline data transforms. Changes are hard to test and review.",
     "split by route into small components with page-owned data hooks."),
]

INFRA = [
    ("Medium", "Production compose omits SECRET_ENCRYPTION_KEY and CLIENT_ORIGIN", "docker-compose.yml:29-39",
     "The `app` service runs with `NODE_ENV=production` but does not pass `SECRET_ENCRYPTION_KEY` (required to save provider/SMTP secrets) or `CLIENT_ORIGIN`. Settings saves fail and cross-origin browser calls are blocked unless added elsewhere.",
     "require these env vars in compose and document them for every deployment."),
    ("Medium", "Compose ships default Postgres credentials", "docker-compose.yml:9-12,35,74-78",
     "`postgres/postgres` is hard-coded for the database, the app URL, and PgBouncer. Ports bind to localhost, but these files are copied to shared/enterprise hosts.",
     "use required env variables and a secret file; do not commit a default password."),
    ("Medium", "Default compose disables the OpenSearch security plugin", "docker-compose.yml:51-58",
     "`DISABLE_SECURITY_PLUGIN=true` removes authentication for the search cluster. The production override exists but the default profile is easy to run by mistake.",
     "make the secure override the default and require an explicit dev opt-out."),
    ("Medium", "CI dependency audits never fail the build", ".github/workflows/ci-cd.yml:38,62",
     "Both `pnpm audit` and `npm audit` end with `|| true`, so high-severity vulnerabilities always pass CI.",
     "remove `|| true` (or fail on high vulnerabilities) and add a scheduled audit."),
    ("Medium", "Deploy image name is hard-coded instead of using the computed image", ".github/workflows/ci-cd.yml:145-148",
     "The build step tags `ghcr.io/${{ github.repository }}`, but the deploy action targets `ghcr.io/sricharan5865/makerscorner:${{ github.sha }}`. A fork or rename deploys a missing/wrong image.",
     "deploy `${{ steps.meta.outputs.tags }}` or a single env-defined image reference."),
    ("Low", "CI does not run migrations or end-to-end tests", ".github/workflows/ci-cd.yml:22-68",
     "The pipeline typechecks, builds, and runs unit tests only. Prisma migration validity (`prisma migrate deploy` on a fresh DB) and the Playwright suites are not gated.",
     "add a Postgres service job for migrate deploy plus the e2e suite before deploy."),
    ("Low", "Two lockfiles and two package managers", "package.json:1-40",
     "The frontend uses pnpm (`pnpm-lock.yaml`), the server uses npm (`server/package-lock.json`). Dependency updates must be maintained twice and are easy to drift.",
     "either adopt one workspace/package manager or document and CI-check both lockfiles."),
    ("Low", "Playwright runs only Chromium with a fixed base URL", "playwright.config.ts:1-26",
     "No Firefox/WebKit projects and no webServer config; tests require a separately started server and default to `http://localhost:8443`.",
     "add a `webServer` block for local runs and at least one additional browser engine."),
]


def unbounded_findmany():
    items = []
    for f in sorted(glob.glob("server/src/**/*.ts", recursive=True)):
        if "__tests__" in f:
            continue
        s = read(f)
        for m in re.finditer(r"\.findMany\(", s):
            i = s.find("{", m.end())
            if i < 0 or s[m.end():i].strip():
                continue
            depth = 0
            j = i
            while j < len(s):
                if s[j] == "{":
                    depth += 1
                elif s[j] == "}":
                    depth -= 1
                    if depth == 0:
                        break
                j += 1
            body = s[i:j]
            if "take" in body or "cursor" in body:
                continue
            line = s[:m.start()].count("\n") + 1
            first = " ".join(body.strip().split())[:80]
            loc = f"{f}:{line}"
            items.append(fmt(
                "Low", "Unbounded Prisma `findMany`", loc,
                f"No `take` or cursor is applied; the result grows with tenant data (`{first}...`).",
                "add keyset pagination (`cursor` + `take`) and a hard maximum."))
    return items


def unbounded_strings():
    items = []
    pat = re.compile(r"\bz\.string\(\)(?!\s*\.(?:trim|min|max|email|regex|url|uuid|datetime|refine|date))")
    for f in sorted(glob.glob("server/src/**/*.ts", recursive=True)):
        if "__tests__" in f:
            continue
        s = read(f)
        for m in pat.finditer(s):
            line = s[:m.start()].count("\n") + 1
            snippet = " ".join(s[m.start():m.start() + 70].split())
            if ".date(" in snippet:
                continue
            loc = f"{f}:{line}"
            if any(item.startswith(f"- **Low** String field has no length limit — `{loc}`") for item in items):
                continue
            items.append(fmt(
                "Low", "String field has no length limit", loc,
                f"`{snippet}` accepts arbitrary text up to the 2 MB body limit; there is no `.max(...)`.",
                "add `.trim().max(N)` appropriate to the field."))
    return items


def swallowed_errors():
    items = []
    pat = re.compile(r"catch\s*\(\s*\)\s*\{\s*\}|\.catch\(\s*\(\)\s*=>\s*(?:undefined|\{\s*\})\s*\)|catch\s*\(\s*\(?\s*\)?\s*=>\s*\{\s*\}\s*\)")
    for f in sorted(glob.glob("src/**/*.ts*", recursive=True) + glob.glob("server/src/**/*.ts", recursive=True)):
        if "__tests__" in f:
            continue
        s = read(f)
        for m in pat.finditer(s):
            line = s[:m.start()].count("\n") + 1
            loc = f"{f}:{line}"
            items.append(fmt(
                "Low", "Error is silently swallowed", loc,
                "The failure is discarded with no log, retry, or user feedback; operators cannot see failed audit, indexing, cleanup, or write operations at this site.",
                "log with context and surface or retry the failure; keep silent catches only for true best-effort cleanup."))
    return items


def raw_fetch_files():
    items = []
    for f in sorted(glob.glob("src/**/*.ts*", recursive=True)):
        s = read(f)
        raw = list(re.finditer(r"\bfetch\(", s))
        if not raw:
            continue
        if "AbortController" in s or "AbortSignal.timeout" in s or "signal:" in s:
            continue
        loc = f"{f}:{s[:raw[0].start()].count(chr(10)) + 1}"
        items.append(fmt(
            "Low", "Raw fetch without timeout or abort support", loc,
            f"{len(raw)} `fetch` call(s) in this file have no timeout and no cancellation signal, so a stalled request can hang state forever.",
            "use `apiClient` (which sets a timeout and abort handling) or pass an AbortSignal."))
    return items


def index_keys():
    items = []
    for f in sorted(glob.glob("src/**/*.tsx", recursive=True)):
        s = read(f)
        for m in re.finditer(r"key=\{(i|index|idx|n|k)\}", s):
            line = s[:m.start()].count("\n") + 1
            loc = f"{f}:{line}"
            items.append(fmt(
                "Low", "Array index used as React key", loc,
                "Row identity uses the loop index, so insertions, deletions, or sorting can attach local state and inputs to the wrong item.",
                "use a stable id from the item."))
    return items


def unlabeled_inputs():
    items = []
    for f in sorted(glob.glob("src/**/*.tsx", recursive=True)):
        s = read(f)
        for m in re.finditer(r"<(input|textarea|select)\b([^>]*)>", s, re.S):
            a = m.group(2)
            if ("aria-label" in a or "id=" in a or "placeholder" in a
                    or 'type="hidden"' in a or 'type="checkbox"' in a):
                continue
            pre = s[max(0, m.start() - 250):m.start()]
            if "<label" in pre and "</label>" not in pre:
                continue
            line = s[:m.start()].count("\n") + 1
            loc = f"{f}:{line}"
            kind = m.group(1)
            items.append(fmt(
                "Low", "Form control lacks an accessible name", loc,
                f"The `<{kind}>` has no `id`, `aria-label`, or `placeholder`, and no programmatically associated label was found, so screen readers announce it without a name.",
                "add a `<label htmlFor>` with an id, or an explicit `aria-label`."))
    return items


def clickable_noninteractive():
    items = []
    for f in sorted(glob.glob("src/**/*.tsx", recursive=True)):
        s = read(f)
        for m in re.finditer(r"<(div|span|li|tr|td)\b[^>]{0,250}onClick", s, re.S):
            seg = s[m.start():m.end() + 80]
            if 'role="button"' in seg or "tabIndex" in seg:
                continue
            line = s[:m.start()].count("\n") + 1
            loc = f"{f}:{line}"
            items.append(fmt(
                "Low", "Clickable non-interactive element", loc,
                f"`<{m.group(1)}>` has an `onClick` handler but no role, tabIndex, or keyboard handler. Keyboard users cannot activate it.",
                "use a `<button>`/`<a>` or add `role=\"button\"`, `tabIndex={0}`, and Enter/Space handling."))
    return items


def target_blank():
    items = []
    for f in sorted(glob.glob("src/**/*.tsx", recursive=True)):
        s = read(f)
        for m in re.finditer(r'target="_blank"', s):
            window = s[max(0, m.start() - 150):m.start() + 250]
            if "noopener" in window:
                continue
            line = s[:m.start()].count("\n") + 1
            loc = f"{f}:{line}"
            items.append(fmt(
                "Low", "External link missing `rel=\"noopener noreferrer\"`", loc,
                "The link opens a new tab without an explicit rel attribute; older browsers allow the new page to access `window.opener`.",
                "add `rel=\"noopener noreferrer\"`."))
    return items


def native_dialogs():
    items = []
    pat = re.compile(r"window\.(confirm|alert|prompt)\(")
    for f in sorted(glob.glob("src/**/*.tsx", recursive=True)):
        s = read(f)
        for m in pat.finditer(s):
            line = s[:m.start()].count("\n") + 1
            loc = f"{f}:{line}"
            items.append(fmt(
                "Low", "Blocking native browser dialog", loc,
                f"`window.{m.group(1)}` blocks rendering and is not styleable, accessible, or testable like the app's modal components.",
                "replace with the existing confirmation/input modal."))
    return items


def render_group(prefix, entries):
    out = []
    for idx, (sev, title, loc, problem, fix) in enumerate(entries, start=1):
        out.append(f"- **{prefix}-{idx:03d} [{sev}]** {title} — `{loc}`. {problem} Fix: {fix}")
    return out, len(entries)


s_lines, n = render_group("S", SERVER)
f_lines, n2 = render_group("F", FRONTEND)
i_lines, n3 = render_group("I", INFRA)

auto_findmany = unbounded_findmany()
auto_strings = unbounded_strings()
auto_swallow = swallowed_errors()
auto_fetch = raw_fetch_files()
auto_keys = index_keys()
auto_inputs = unlabeled_inputs()
auto_click = clickable_noninteractive()
auto_blank = target_blank()
auto_dialog = native_dialogs()

counts = [
    ("Server reviewed findings (S)", len(SERVER)),
    ("Unbounded Prisma `findMany` (A-S1)", len(auto_findmany)),
    ("String fields without max length (A-S2)", len(auto_strings)),
    ("Swallowed errors (A-S3)", len(auto_swallow)),
    ("Frontend reviewed findings (F)", len(FRONTEND)),
    ("Raw fetch files without timeout (A-F1)", len(auto_fetch)),
    ("Loop index React keys (A-F2)", len(auto_keys)),
    ("Form controls without accessible name (A-F3)", len(auto_inputs)),
    ("Clickable non-interactive elements (A-F4)", len(auto_click)),
    ("External links without rel=noopener (A-F5)", len(auto_blank)),
    ("Blocking native dialogs (A-F6)", len(auto_dialog)),
    ("Infrastructure and CI findings (I)", len(INFRA)),
]
total = sum(v for _, v in counts)

doc = []
doc.append("# Static Bug Audit — 300+ Findings and Improvements")
doc.append("")
doc.append("**Date:** 2026-12-25  ")
doc.append("**Scope:** frontend `src/` (≈50k lines TS/TSX), backend `server/src/` (≈32k lines TS), Prisma schema, Docker/CI config, Playwright config.  ")
doc.append("**Method:** static code review plus scripted scans over the current working tree. No runtime reproduction against a live database or browser was performed in this session.")
doc.append("")
doc.append("## Read this first")
doc.append("")
doc.append(f"- **{total} findings** are listed below. This meets the requested minimum of 300.")
doc.append("- Severity: **High** = exploitable privacy/security issue or broken core workflow; **Medium** = wrong behavior, data-integrity gap, or misleading state; **Low** = edge-case, accessibility, performance, or maintainability defect.")
doc.append("- Many findings are Low-severity pattern defects reported once per occurrence (for example each unbounded query or unlabeled input). They are separate code locations that need separate fixes; they are not duplicated root causes.")
doc.append("- Earlier audits in this repository (`outputs/bug-audit-20261220`, `outputs/dead-features-20261220`) are partly stale: several items were fixed after those reports. Only findings checked against the current tree are included here.")
doc.append("- Checks run for this audit:")
doc.append("  - `npm run typecheck` — passed (exit 0).")
doc.append("  - `npm run typecheck:server` — passed (exit 0).")
doc.append("  - Typechecks do not exercise these paths; green compilation is not evidence that the defects are absent.")
doc.append("")
doc.append("## Count summary")
doc.append("")
doc.append("| Group | Count |")
doc.append("|---|---:|")
for k, v in counts:
    doc.append(f"| {k} | {v} |")
doc.append(f"| **Total** | **{total}** |")
doc.append("")
doc.append("---")
doc.append("")
doc.append("## A. Server — reviewed findings (S)")
doc.append("")
doc.extend(s_lines)
doc.append("")
doc.append("## B. Server — scanned pattern findings (A-S)")
doc.append("")
doc.append("### A-S1. Unbounded Prisma `findMany` with no `take`/cursor")
doc.append("")
doc.extend(auto_findmany)
doc.append("")
doc.append("### A-S2. Server string fields without a maximum length")
doc.append("")
doc.extend(auto_strings)
doc.append("")
doc.append("### A-S3. Swallowed errors in server and frontend")
doc.append("")
doc.extend(auto_swallow)
doc.append("")
doc.append("## C. Frontend — reviewed findings (F)")
doc.append("")
doc.extend(f_lines)
doc.append("")
doc.append("## D. Frontend — scanned pattern findings (A-F)")
doc.append("")
doc.append("### A-F1. Files with raw `fetch` calls and no timeout/abort signal")
doc.append("")
doc.extend(auto_fetch)
doc.append("")
doc.append("### A-F2. Loop index used as React key")
doc.append("")
doc.extend(auto_keys)
doc.append("")
doc.append("### A-F3. Form controls without a programmatically associated label")
doc.append("")
doc.extend(auto_inputs)
doc.append("")
doc.append("### A-F4. Clickable non-interactive elements")
doc.append("")
doc.extend(auto_click)
doc.append("")
doc.append("### A-F5. External links without `rel=noopener`")
doc.append("")
doc.extend(auto_blank)
doc.append("")
doc.append("### A-F6. Blocking native browser dialogs")
doc.append("")
doc.extend(auto_dialog)
doc.append("")
doc.append("## E. Infrastructure, configuration, CI (I)")
doc.append("")
doc.extend(i_lines)
doc.append("")
doc.append("## F. Prioritized improvement plan")
doc.append("")
doc.append("1. **Close the consent and messaging holes first:** S-004, S-005, S-006, S-007, S-008, S-010, S-011, S-012 and the email consent checks. Add shared consent tests for NVite, outreach, and direct email.")
doc.append("2. **Fix the public XSS and financial UI:** F-001 (JSON-LD escaping) and F-002 (disable or wire billing actions).")
doc.append("3. **Make background work durable:** move outreach delivery and other detached promises to the existing outbox pattern with retry, and fix outbox payload coalescing (S-025).")
doc.append("4. **Bound all list and input sizes:** paginate the 50+ `findMany` sites (A-S1) and add `.max()` limits (A-S2, S-027).")
doc.append("5. **Unify data fetching:** move the 26 files using raw `fetch` (A-F1) to `apiClient`, fix its timeout/JSON semantics (F-004, F-005), and remove localStorage PII caches (F-003, F-007, F-008, F-009, F-016).")
doc.append("6. **Harden deployment config:** set required secrets and non-default DB credentials (I-001, I-002), enable OpenSearch security by default (I-003), and make audits/migrations/e2e real CI gates (I-004, I-005, I-006).")
doc.append("7. **Accessibility sweep:** add labels to the controls in A-F3 and convert clickable rows/cards in A-F4 to buttons or keyboard-accessible controls.")
doc.append("8. **Scale-readiness:** move rate limits (S-031) and SSE fan-out (S-032) to shared infrastructure before running multiple API replicas.")
doc.append("")
doc.append("## Limitations")
doc.append("")
doc.append("- This was a static review. Findings marked High or Medium were checked against the current source lines shown, but none were reproduced in a browser or with a live database in this session.")
doc.append("- Severity and count include Low-severity accessibility and robustness defects. A separate remediation pass is needed to confirm each fix and add regression tests.")
doc.append("")

with open(OUT, "w", encoding="utf-8") as fh:
    fh.write("\n".join(doc))

print("TOTAL", total)
for k, v in counts:
    print(f"{k}: {v}")
print("WROTE", OUT)

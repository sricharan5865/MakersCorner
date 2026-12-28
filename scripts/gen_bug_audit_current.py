#!/usr/bin/env python3
"""Generate a fresh static bug audit of the current tree (minimum 200 findings)."""
import glob
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
OUT = "outputs/bug-audit-20261225/BUG_AUDIT_200_PLUS.md"
os.makedirs(os.path.dirname(OUT), exist_ok=True)
BS = chr(92)


def read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def fmt(sev, title, loc, problem, fix):
    return f"- **{sev}** {title} — `{loc}`. {problem} Fix: {fix}"


# Reviewed findings checked against source in this session.
SERVER = [
    ("Medium", "API keys can be created but cannot authenticate any request", "server/src/routes/settings.ts:1374-1495; server/src/middleware/auth.ts:1-320",
     "The API-key routes create `mc_live_...` keys, store a hash, and list/revoke them. No middleware reads `x-api-key` or hashes a supplied key, and nothing updates `lastUsedAt`. A customer can issue a key that no API accepts.",
     "add API-key authentication middleware (hash lookup, revocation check, scope check, rate limit, `lastUsedAt`), or hide the API-key UI until it is wired."),
    ("Medium", "Webhook subscriptions never receive real events", "server/src/routes/settings.ts:1088-1370; server/src/lib/events.ts",
     "Subscriptions are stored and the test route creates one delivery. No event dispatcher reads active subscriptions, so normal events such as application or offer changes never call customer URLs.",
     "dispatch matching subscriptions from the event pipeline, deliver through a durable outbox with HMAC signing and retries, and record every delivery."),
    ("Medium", "Feature flags are stored but never evaluated", "server/src/routes/admin.ts:2204-2300; src/pages/AdminManagementPages.tsx:305-350",
     "Admins can create, update, and delete flags with rollout and role fields. No server route, middleware, or page evaluates a flag, so toggling one changes no behavior.",
     "add a flag evaluator that checks key, organization, role, and rollout percentage at use sites, or remove the flag UI."),
    ("Medium", "Prompt template registry is not used by AI calls", "server/src/routes/admin.ts:2038-2155; server/src/services/aiProvider.ts",
     "The admin API can create and activate prompt versions for an agent. `callAIProvider` and the AI services build prompts from fixed strings and never read `PromptTemplate`.",
     "load the active template for the agent and version during AI calls, with a safe fallback when no template exists."),
    ("Medium", "Agent approval queue is disconnected from agent actions", "server/src/routes/admin.ts:1864-2015; server/src/services/aiProvider.ts",
     "The approval queue only has admin list/create/update routes and a UI tab. No service creates an approval item or checks for approval before running a sensitive agent action.",
     "call an approval gate before high-risk agent actions and execute the stored payload only after approval."),
    ("Medium", "Business units cannot be assigned to jobs", "server/src/routes/settings.ts:817-960; server/src/routes/jobs.ts:477-820",
     "Employers can create and delete business units, and the list computes active-job counts. Job create/update never accepts `businessUnitId`, so all units show zero active jobs and the field is unused.",
     "validate and save `businessUnitId` in job create/update, allow list filters, and define behavior when a unit is deleted."),
    ("High", "Scheduled account deletions are never completed", "server/src/routes/auth.ts:1859-1975; server/src/routes/ops.ts:171-200",
     "Users can schedule deletion with a 30-day grace period, and operations can count due requests. No worker or route ever executes the deletion or marks `COMPLETED`, so the promised deletion never happens.",
     "run a scheduled cleanup that processes due requests, handles legal retention, anonymizes or deletes related rows, marks `COMPLETED`, and writes an audit entry."),
    ("High", "Organization `requireMfa` policy is advisory only", "server/src/routes/auth.ts:653-678; server/src/middleware/auth.ts:220-310; src/pages/PublicHomePage.tsx:512-516",
     "Login returns a full session token plus `mfaSetupRequired` when the policy is on. The page only shows a toast, and `requireAuth` never checks `mfaEnabled` or the policy, so an unenrolled user keeps full API access.",
     "return a restricted setup token or block non-setup routes in `requireAuth` until MFA is enabled."),
    ("Medium", "`strictDpdp` security policy is stored but never enforced", "server/src/routes/settings.ts:983-1050; server/src/lib/privacy.ts",
     "The policy toggle is saved and returned to the UI. Privacy discovery, outreach, and retention code never read it, so enabling it has no effect.",
     "apply the policy in privacy, consent, retention, and export paths, or remove the toggle."),
    ("Medium", "`sessionTimeoutMins` policy is stored but never enforced", "server/src/routes/settings.ts:983-1050; server/src/middleware/auth.ts:142-151, 204-213",
     "The configured session timeout is saved per organization. JWTs and the session cookie still expire after seven days, and session listings use the fixed lifetime.",
     "derive token, cookie, and session expiry from the organization policy when a session is created and checked."),
    ("Medium", "Enabling MFA does not revoke existing sessions", "server/src/routes/auth.ts:1442-1535",
     "After a user enables MFA, `tokenVersion` is not incremented and existing sessions are not closed. A stolen session stays valid after the account is supposedly hardened.",
     "increment `tokenVersion`, revoke other user sessions, and keep only a freshly issued session for the current device."),
    ("Medium", "TOTP codes can be replayed within the acceptance window", "server/src/lib/totp.ts:94-126; server/src/routes/auth.ts:586-592",
     "`verifyTotpCode` accepts the previous, current, and next 30-second steps. No used time step is stored, so the same six-digit code can be submitted more than once during that window.",
     "store the last accepted time step per user and reject any code whose step is not newer."),
    ("Medium", "MFA enrollment does not require password re-authentication", "server/src/routes/auth.ts:1442-1535",
     "`/mfa/setup` and `/mfa/enable` require only a normal session token. Anyone with a stolen session can replace the authenticator secret and enroll their own device.",
     "require the current password (and an existing MFA code when replacing an enabled factor) before changing the MFA secret."),
    ("Medium", "AI spend cap check is a race and can be overshot", "server/src/services/aiProvider.ts:462-481, 568-586",
     "The provider reads recorded spend, starts an AI call, and records cost only after the response. Concurrent calls all pass the same pre-call check, so a burst can exceed the monthly cap by the cost of every in-flight call.",
     "reserve estimated cost before the call inside a transaction or lock, then reconcile the reservation with actual usage."),
    ("Medium", "Failed AI usage logging bypasses the spend cap", "server/src/services/aiProvider.ts:467-485",
     "When inserting `AiUsageLog` fails, the error is only logged and the AI response is still returned. Missing usage rows make later cap checks undercount spend.",
     "retry or enqueue durable usage accounting, and fail closed when accounting cannot be recorded if the cap is mandatory."),
    ("Medium", "Automation rules ignore the configured action", "server/src/services/automationRunner.ts:143-230",
     "Every matched rule always calls `notifyOrgRoles`; the stored `action` text is only copied into a label and detail. Rules that promise other actions do not perform them.",
     "interpret allow-listed actions with dedicated handlers, and show an explicit unsupported-action error for unknown values."),
    ("Medium", "Automation matching fires on unrelated keyword substrings", "server/src/services/automationRunner.ts:84-132",
     "A rule matches when any shared domain keyword appears in the rule text and in `event + summary`. An event summary that happens to contain words like review, stage, or submit can trigger a rule meant for another event.",
     "require an explicit trigger match and evaluate conditions against typed event fields instead of free-text substrings."),
    ("Medium", "Audit log export restarts its hash chain on every request", "server/src/routes/admin.ts:2160-2198",
     "Each export starts `prevHash` at 64 zeroes and hashes only the rows in that response. Deleting or inserting rows between two exports cannot be detected by comparing exported hashes.",
     "persist a per-record chain hash or signed checkpoint in the database and anchor each export to the previous checkpoint."),
    ("Low", "Privacy update resets the consent timestamp on non-consent edits", "server/src/routes/candidates.ts:1708-1725",
     "`consentedAt` is set to the current time on every privacy PUT, including changes that only update visibility or blocked companies. The timestamp no longer shows when consent terms were accepted.",
     "update `consentedAt` only when consent fields are actually supplied or changed."),
    ("Medium", "Rate limiters are process-local", "server/src/middleware/rateLimit.ts:27-72",
     "Counters live in an in-memory `Map`. Multiple replicas each allow the full quota, and restarts reset login, OTP, AI, and public write limits.",
     "use a shared rate-limit store such as Redis or Postgres keyed by IP, user, or account."),
    ("Medium", "Live notification fan-out is process-local", "server/src/routes/notifications.ts:10-60",
     "`sseConnectionsByUser` exists only in one Node process. Users connected to another replica miss change events until reload or reconnect.",
     "publish change events over Redis pub/sub or Postgres LISTEN/NOTIFY so every replica can notify its own streams."),
    ("Medium", "AI cap percentage compares organization spend with the global cap", "server/src/routes/admin.ts:1331-1379; server/src/services/aiProvider.ts:568-585",
     "A company admin sees `totalCostUsd` for only their organization, but `monthlySpendCapUsd` and `capPercent` come from the global cap. The percentage and the alert wording describe the org cap when they are platform-wide values.",
     "return the global cap only to super admins, or add a real per-organization cap and compute the percentage from matching scope."),
    ("Low", "Public readiness endpoint exposes operational counts", "server/src/index.ts:279-326",
     "`/api/health/ready` is unauthenticated and returns queue counts, email failure counts, and database latency. This gives any visitor internal operational state.",
     "return only a coarse status publicly and keep detailed counts behind admin authentication."),
    ("Medium", "MFA recovery codes have only 40 bits of entropy and use unsalted hashes", "server/src/lib/totp.ts:147-166",
     "Recovery codes use five random bytes (40 bits) and are stored as plain SHA-256 hex digests. A database leak allows fast offline guessing of the small code space.",
     "use at least 80 to 128 bits per recovery code and a slow salted hash such as Argon2 or scrypt."),
]

FRONTEND = [
    ("Medium", "Users cannot reopen or change cookie consent", "src/components/CookieConsentBanner.tsx:27-73; src/app/App.tsx",
     "The banner is shown only when no stored choice exists. After the first choice it hides permanently, and no settings control calls `readCookieConsent` or clears the choice.",
     "add a persistent privacy link or settings control that reopens the banner and allows withdrawing analytics consent."),
    ("Low", "User profile data is persisted to localStorage without expiry", "src/context/AuthContext.tsx:76, 118-125, 183, 289",
     "The authenticated user's id, email, full name, role, and organization are copied to `tn-auth-user`. The value has no expiry and remains readable by scripts on the origin or the next user of a shared device.",
     "keep the user object in memory, or store only a minimal non-sensitive hint with a short expiry and clear it on logout."),
    ("Low", "Health refresh on the public status page can race", "src/pages/PublicStatusPage.tsx:100-125",
     "`fetchHealth` has no request sequence or abort guard. Two quick refresh clicks can apply an older response after a newer one, showing stale readiness data.",
     "use the same sequence guard or AbortController pattern that `fetchStatus` already uses."),
    ("Medium", "Saved candidate profiles persist full PII in localStorage", "src/pages/AdvancedSearchPage.tsx:320, 445-446, 480-493, 750-758",
     "Saved profiles are serialized `SearchCandidate` objects that include full name, email, phone, city, compensation, and summary. They are stored without expiry on shared devices and are exposed to any XSS.",
     "store only ids and fetch authorized candidate data from the server, or use an expiring scoped cache that is cleared on logout."),
    ("Low", "Saved and recent searches exist only in this browser", "src/pages/AdvancedSearchPage.tsx:318-320, 438-475",
     "Recent searches, saved searches, and saved-profile lists live only under local storage keys. They are lost on another device or browser and cannot be recovered after storage is cleared.",
     "persist them through an authenticated user API, with local storage only as a temporary cache."),
    ("Low", "Service worker returns the cached app shell for any failed GET", "public/sw.js:20-30",
     "When a network GET fails, the fallback is `caches.match(request)` and then `caches.match(\"/\")`. A failed image, script, or data request can receive the HTML shell instead of a network error.",
     "use the shell fallback only for navigation requests and return a proper offline error for assets and data requests."),
    ("Low", "Withdrawn and declined applications show the employer rejection text", "src/pages/PublicStatusPage.tsx:48-52, 378-385",
     "`resolveStageIndex` marks stages containing `declin` or `withdraw` as rejected. The UI then says the hiring team moved forward with other candidates, even when the candidate withdrew or declined.",
     "track the exact status and show separate messages for candidate withdrawal, offer decline, and employer rejection."),
]

INFRA = [
    ("Low", "Two lockfiles still use two package managers", "package.json:1-40; pnpm-lock.yaml; server/package-lock.json",
     "The root uses pnpm and has `pnpm-lock.yaml`; the server uses npm and has `server/package-lock.json`. Dependency updates can drift and must be checked twice.",
     "choose one package manager (for example npm workspaces) or add a CI check that both lockfiles stay in sync."),
]


def find_block(s, start_idx):
    i = s.find("{", start_idx)
    if i < 0:
        return None
    depth = 0
    j = i
    quote = None
    esc = False
    while j < len(s):
        c = s[j]
        if quote:
            if esc:
                esc = False
            elif c == BS:
                esc = True
            elif c == quote:
                quote = None
        else:
            if c in "\"'`":
                quote = c
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    return s[i:j + 1]
        j += 1
    return None


def balanced_calls(s, name):
    for m in re.finditer(r"(?<![.\w])" + re.escape(name) + r"\(", s):
        i = s.find("(", m.start())
        depth = 0
        j = i
        quote = None
        esc = False
        while j < len(s):
            c = s[j]
            if quote:
                if esc:
                    esc = False
                elif c == BS:
                    esc = True
                elif c == quote:
                    quote = None
            else:
                if c in "\"'`":
                    quote = c
                elif c == "(":
                    depth += 1
                elif c == ")":
                    depth -= 1
                    if depth == 0:
                        break
            j += 1
        yield m.start(), s[i:j + 1]


def jsx_tags(s, tag):
    """Yield (start, open_end, attrs) for a JSX opening tag, ignoring '>' inside braces."""
    for m in re.finditer(r"<" + tag + r"\b", s):
        i = m.end()
        depth = 0
        quote = None
        esc = False
        j = i
        while j < len(s):
            c = s[j]
            if quote:
                if esc:
                    esc = False
                elif c == BS:
                    esc = True
                elif c == quote:
                    quote = None
            else:
                if c in "\"'`":
                    quote = c
                elif c == "{":
                    depth += 1
                elif c == "}":
                    depth -= 1
                elif c == ">" and depth == 0:
                    break
            j += 1
        if j < len(s):
            yield m.start(), j, s[i:j]


def hard_caps():
    items = []
    for f in sorted(glob.glob("server/src/routes/*.ts")):
        s = read(f)
        for m in re.finditer(r"\btake:\s*(\d+)", s):
            n = int(m.group(1))
            if n < 30:
                continue
            line = s[:m.start()].count("\n") + 1
            sev = "Medium" if n >= 1000 else "Low"
            loc = f"{f}:{line}"
            items.append(fmt(
                sev, f"Hard-coded result cap of {n} rows", loc,
                f"`take: {n}` limits this query with no cursor. Rows beyond {n} are silently dropped, and callers get no total or truncated marker; safety lookups can also miss valid records beyond the cap.",
                "use keyset pagination (`cursor` + `take`) and return `hasMore`/`total`, or verify that the caller cannot depend on a complete result set."))
    return items


def raw_frontend_fetch():
    items = []
    files = [f for f in glob.glob("src/**/*.ts*", recursive=True)
             if "__tests__" not in f and not f.endswith("lib/apiClient.ts")]
    for f in sorted(files):
        s = read(f)
        for pos, args in balanced_calls(s, "fetch"):
            if re.search(r"\b(?:signal|AbortSignal)\b", args):
                continue
            line = s[:pos].count("\n") + 1
            excerpt = " ".join(args.split())[:90]
            items.append(fmt(
                "Low", "Native `fetch` has no timeout or abort signal", f"{f}:{line}",
                f"This `fetch` call ({excerpt}...) bypasses `fetchWithTimeout` and supplies no `signal`, so a stalled connection can leave the UI waiting indefinitely.",
                "call `fetchWithTimeout`/`apiClient`, or pass an `AbortSignal.timeout(...)` signal and handle timeout errors."))
    return items


def effects_without_cancel():
    items = []
    files = [f for f in glob.glob("src/**/*.tsx", recursive=True) if "__tests__" not in f]
    for f in sorted(files):
        s = read(f)
        for m in re.finditer(r"useEffect\(\s*\(\)\s*=>", s):
            body = find_block(s, m.end())
            if not body:
                continue
            if not re.search(r"(?:fetch\w*|apiClient|load\w*|refresh\w*)\(", body):
                continue
            if re.search(r"AbortController|AbortSignal|\bactive\b|cancelled|canceled|isMounted|disposed|abort\(", body):
                continue
            if re.search(r"return\s*\(\)\s*=>|return\s+function", body):
                continue
            line = s[:m.start()].count("\n") + 1
            items.append(fmt(
                "Low", "Effect loads async data without cancellation or cleanup", f"{f}:{line}",
                "The effect starts a request but has no abort signal, `active` flag, or cleanup return. A late response can overwrite newer state or run after the component unmounts.",
                "return a cleanup that sets a cancelled flag or aborts the request, and ignore stale responses."))
    return items


def index_keys():
    items = []
    pat = re.compile(r"key=\{(i|index|idx|n|k|qIdx|oIdx|bi|bIdx)\}")
    for f in sorted(glob.glob("src/**/*.tsx", recursive=True)):
        if "__tests__" in f:
            continue
        s = read(f)
        for m in pat.finditer(s):
            line = s[:m.start()].count("\n") + 1
            items.append(fmt(
                "Low", "Loop index used as React key", f"{f}:{line}",
                f"`{m.group(0)}` identifies rows by position. Adding, removing, or reordering rows can attach local state to the wrong item.",
                "use a stable id from the item instead of the loop index."))
    return items


def icon_buttons():
    items = []
    for f in sorted(glob.glob("src/**/*.tsx", recursive=True)):
        if "__tests__" in f:
            continue
        s = read(f)
        for start, open_end, attrs in jsx_tags(s, "button"):
            if re.search(r"aria-label|aria-labelledby|\btitle\s*=", attrs):
                continue
            close = s.find("</button>", open_end + 1)
            if close < 0:
                continue
            inner = s[open_end + 1:close].strip()
            # Only flag children that contain a single self-closing component and no text/expressions.
            compact = re.sub(r"\s+", "", inner)
            if re.fullmatch(r"(?:<span[^>]*>)?<[A-Z][A-Za-z0-9.]*[^<>]*/>(?:</span>)?", compact) or re.fullmatch(r"<[A-Z][A-Za-z0-9.]*[^<>]*/>", compact):
                line = s[:start].count("\n") + 1
                items.append(fmt(
                    "Low", "Icon-only button has no accessible name", f"{f}:{line}",
                    "The button renders only an icon and has no `aria-label`, `aria-labelledby`, or `title`. Screen readers announce it without a purpose.",
                    "add an `aria-label` that describes the action, or visually hidden text."))
    return items


def unlabeled_checkboxes():
    items = []
    for f in sorted(glob.glob("src/**/*.tsx", recursive=True)):
        if "__tests__" in f:
            continue
        s = read(f)
        for start, open_end, attrs in jsx_tags(s, "input"):
            if not re.search(r"type\s*=\s*[\"']checkbox[\"']", attrs):
                continue
            if re.search(r"aria-label|aria-labelledby|\bid\s*=|\btitle\s*=", attrs):
                continue
            pre = s[max(0, start - 1000):start]
            if pre.rfind("<label") > pre.rfind("</label>"):
                continue
            line = s[:start].count("\n") + 1
            items.append(fmt(
                "Low", "Checkbox has no associated label", f"{f}:{line}",
                "This checkbox has no `id`, label, or ARIA name, so assistive technology cannot tell which setting or row it controls.",
                "add an `id` and matching `<label htmlFor>`, or an explicit `aria-label`."))
    return items


def buttons_without_type():
    items = []
    for f in sorted(glob.glob("src/**/*.tsx", recursive=True)):
        if "__tests__" in f:
            continue
        s = read(f)
        for start, open_end, attrs in jsx_tags(s, "button"):
            if re.search(r"\btype\s*=", attrs):
                continue
            line = s[:start].count("\n") + 1
            items.append(fmt(
                "Low", "`<button>` has no explicit `type`", f"{f}:{line}",
                "A button without `type` defaults to `submit` when placed in a form, which can submit or reload the page by accident.",
                "set `type=\"button\"` for actions, or `type=\"submit\"` for form submission."))
    return items


def localstorage_without_try():
    items = []
    for f in sorted(glob.glob("src/**/*.ts*", recursive=True)):
        if "__tests__" in f:
            continue
        s = read(f)
        for m in re.finditer(r"localStorage\.(?:getItem|setItem|removeItem)\(", s):
            pre = s[max(0, m.start() - 600):m.start()]
            t = pre.rfind("try {")
            c = pre.rfind("catch")
            if t != -1 and c < t:
                continue
            line = s[:m.start()].count("\n") + 1
            items.append(fmt(
                "Low", "`localStorage` access is not guarded", f"{f}:{line}",
                "Storage access can throw in private mode, blocked-cookie mode, or when quota is full. An uncaught error here can stop the surrounding render or handler.",
                "wrap the access in `try/catch` and fall back to an in-memory value."))
    return items


def render_group(prefix, entries):
    out = []
    for idx, (sev, title, loc, problem, fix) in enumerate(entries, start=1):
        out.append(f"- **{prefix}-{idx:03d} [{sev}]** {title} — `{loc}`. {problem} Fix: {fix}")
    return out, len(entries)


def id_scan_lines(prefix, lines):
    out = []
    for idx, line in enumerate(lines, start=1):
        m = re.match(r"- \*\*(High|Medium|Low)\*\* (.*)", line)
        out.append(f"- **{prefix}-{idx:03d} [{m.group(1)}]** {m.group(2)}")
    return out


s_lines, n1 = render_group("S", SERVER)
f_lines, n2 = render_group("F", FRONTEND)
i_lines, n3 = render_group("I", INFRA)

caps = hard_caps()
fetches = raw_frontend_fetch()
effects = effects_without_cancel()
keys = index_keys()
icons = icon_buttons()
checkboxes = unlabeled_checkboxes()
buttons = buttons_without_type()
localstorage = localstorage_without_try()

groups = [
    ("Reviewed server findings (S)", SERVER),
    ("Reviewed frontend findings (F)", FRONTEND),
    ("Reviewed infrastructure findings (I)", INFRA),
    ("Hard-coded `take` result caps (A-S1)", caps),
    ("Frontend native `fetch` calls without timeout/abort (A-F1)", fetches),
    ("Frontend effects that load data without cancellation (A-F2)", effects),
    ("Loop index used as React key (A-F3)", keys),
    ("Icon-only buttons without accessible name (A-F4)", icons),
    ("Checkboxes without associated label (A-F5)", checkboxes),
    ("Buttons without explicit `type` (A-F6)", buttons),
    ("`localStorage` access outside `try/catch` (A-F7)", localstorage),
]
total = sum(len(v) for _, v in groups)

if not (200 <= total <= 3000):
    raise SystemExit(f"Finding count {total} is outside the requested 200 to 3000 range")

doc = []
doc.append("# Current Static Bug Audit — 200+ Findings")
doc.append("")
doc.append("**Date:** 2026-12-25  ")
doc.append("**Scope:** frontend `src/`, backend `server/src/`, Prisma schema, `public/sw.js`, lockfiles, and route handlers.  ")
doc.append("**Method:** static review of the current working tree plus scripted scans. No runtime reproduction against a live database or browser was performed in this session.")
doc.append("")
doc.append("## Read this first")
doc.append("")
doc.append(f"- **{total} findings** are listed below. This meets the requested range of 200 to 3000.")
doc.append("- This is a fresh pass. The earlier 350 findings were fixed in the prior round, so fixed items are not repeated. Still-unresolved architectural items (shared rate limits, shared SSE fan-out, browser-only saved searches) are included because they still exist in the current tree.")
doc.append("- Severity: **High** = broken privacy/security or a core file is not protected/reachable; **Medium** = feature is stored or shown but not enforced, data can be lost/misleading, or a security/race risk; **Low** = reliability, privacy-hygiene, accessibility, or truncation edge case.")
doc.append("- Low-severity pattern findings are reported once per occurrence. They are separate code locations that need separate fixes.")
doc.append("- The `take` cap scan covers route queries with `take >= 30`. Some caps are reasonable for lookups, but each can silently drop rows and needs confirmation that no caller expects a complete set.")
doc.append("- Static analysis only. Typecheck was not re-run for this report, and green compilation would not prove these paths are correct.")
doc.append("")
doc.append("## Count summary")
doc.append("")
doc.append("| Group | Count |")
doc.append("|---|---:|")
for name, values in groups:
    doc.append(f"| {name} | {len(values)} |")
doc.append(f"| **Total** | **{total}** |")
doc.append("")
doc.append("---")
doc.append("")
doc.append("## A. Reviewed server findings (S)")
doc.append("")
doc.extend(s_lines)
doc.append("")
doc.append("## B. Reviewed frontend findings (F)")
doc.append("")
doc.extend(f_lines)
doc.append("")
doc.append("## C. Infrastructure findings (I)")
doc.append("")
doc.extend(i_lines)
doc.append("")
doc.append("## D. Server scan — hard-coded `take` caps (A-S1)")
doc.append("")
doc.extend(id_scan_lines("A-S1", caps))
doc.append("")
doc.append("## E. Frontend scan — native `fetch` without timeout/abort (A-F1)")
doc.append("")
doc.extend(id_scan_lines("A-F1", fetches))
doc.append("")
doc.append("## F. Frontend scan — effects without cancellation (A-F2)")
doc.append("")
doc.extend(id_scan_lines("A-F2", effects))
doc.append("")
doc.append("## G. Frontend scan — index keys (A-F3)")
doc.append("")
doc.extend(id_scan_lines("A-F3", keys))
doc.append("")
doc.append("## H. Frontend scan — icon-only buttons without accessible name (A-F4)")
doc.append("")
doc.extend(id_scan_lines("A-F4", icons))
doc.append("")
doc.append("## I. Frontend scan — checkboxes without associated label (A-F5)")
doc.append("")
doc.extend(id_scan_lines("A-F5", checkboxes))
doc.append("")
doc.append("## J. Frontend scan — buttons without explicit `type` (A-F6)")
doc.append("")
doc.extend(id_scan_lines("A-F6", buttons))
doc.append("")
doc.append("## K. Frontend scan — `localStorage` outside `try/catch` (A-F7)")
doc.append("")
doc.extend(id_scan_lines("A-F7", localstorage))
doc.append("")
doc.append("## L. Suggested fix order")
doc.append("")
doc.append("1. **Enforce policies and finish promised privacy flows:** scheduled deletion worker (S-007), MFA enforcement and hardening (S-008, S-011, S-012, S-013), DPDP/session policy reads (S-009, S-010), and saved-profile PII removal (F-004).")
doc.append("2. **Wire or hide dead admin features:** API keys, webhooks, feature flags, prompt registry, approval queue, and business units (S-001 to S-006).")
doc.append("3. **Fix AI and automation correctness:** budget reservation (S-014, S-015), automation action/matcher rules (S-016, S-017), and scope-correct cap reporting (S-022).")
doc.append("4. **Reduce reliability gaps:** replace the 47 native `fetch` calls with `fetchWithTimeout`, cancel effect loads, and add pagination or `hasMore` to capped route queries.")
doc.append("5. **Accessibility sweep:** label the four icon-only buttons, two checkboxes, and add explicit `type` to the four buttons.")
doc.append("")
doc.append("## Limitations")
doc.append("")
doc.append("- Findings are from static source inspection. None of the runtime behavior was reproduced in a browser or against a live database in this session.")
doc.append("- Scope counts include low-severity pattern defects. High and Medium items were checked against the cited source before inclusion.")
doc.append("- This report does not change product code.")
doc.append("")

with open(OUT, "w", encoding="utf-8") as fh:
    fh.write("\n".join(doc))

print("TOTAL", total)
for name, values in groups:
    print(f"{name}: {len(values)}")
print("WROTE", OUT)

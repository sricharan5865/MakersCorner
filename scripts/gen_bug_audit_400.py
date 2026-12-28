#!/usr/bin/env python3
"""Generate a fresh static bug audit of the current tree (minimum 400 findings, max 3000).

The previous 203-finding report is not repeated. This pass covers new defect classes:
query/index gaps, missing transactions, request validation gaps, frontend reliability and
accessibility gaps, silent error handling, and backend endpoints with no in-app caller.
"""
import glob
import os
import re
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
os.chdir(ROOT)
OUT = "outputs/bug-audit-20261225/BUG_AUDIT_400_PLUS.md"
os.makedirs(os.path.dirname(OUT), exist_ok=True)
BS = chr(92)


def read(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def line_at(s, idx):
    return s[:idx].count("\n") + 1


def balanced(s, i, open_ch="(", close_ch=")"):
    depth = 0
    q = None
    esc = False
    j = i
    while j < len(s):
        c = s[j]
        if q:
            if esc:
                esc = False
            elif c == BS:
                esc = True
            elif c == q:
                q = None
        else:
            if c in "\"'`":
                q = c
            elif c == open_ch:
                depth += 1
            elif c == close_ch:
                depth -= 1
                if depth == 0:
                    return s[i:j + 1]
        j += 1
    return s[i:]


def jsx_attrs(s, m):
    """Return (attrs, end_index) for a JSX opening tag whose name ends at m.end()."""
    i = m.end()
    depth = 0
    q = None
    j = i
    while j < len(s):
        c = s[j]
        if q:
            if c == q and s[j - 1] != BS:
                q = None
        else:
            if c in "\"'`":
                q = c
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
            elif c == ">" and depth == 0:
                break
        j += 1
    return s[i:j], j


def fmt(sev, title, loc, problem, fix):
    return f"- **{sev}** {title} — `{loc}`. {problem} Fix: {fix}"


# ---------------------------------------------------------------------------
# 1. Reviewed server findings (S)
# ---------------------------------------------------------------------------
SERVER = [
    ("High", "Signed download tokens can be minted for any resource without an ownership check", "server/src/routes/set3.ts:155-198",
     "`POST /api/set3/signed-link` requires only a session and signs the supplied `resourceType` and `resourceId` for any caller. It never checks that the caller owns or can read that resume, document, or offer. The public verify endpoint also returns the payload. No download route verifies these tokens yet, so the feature provides no real download protection while exposing a misleading security control.",
     "authorize the caller against the resource before signing, bind the token to the session/user and use it only on the real download routes, and consume or revoke it after use."),
    ("Medium", "Signed-link helper falls back to a public hard-coded signing key", "server/src/lib/signedLinks.ts:10-16",
     "If `SECRET_ENCRYPTION_KEY` and `JWT_SECRET` are both missing, the helper signs tokens with the fixed string `makerscorner-dev-signed-link-fallback`. Anyone who knows the source can forge tokens wherever the token is trusted.",
     "fail closed in production when no signing key is configured, and use a dedicated high-entropy key for download tokens."),
    ("Medium", "Source-of-hire report subtracts referral rows from application rows", "server/src/routes/set3.ts:240-269",
     "`directApps` is calculated as `totalApplications - referralsCount`. Referrals are a separate table and are not guaranteed to equal referral-sourced applications, so the direct count can be understated or zeroed. The source rows also mix application counts with outreach recipient counts and do not split hires by source.",
     "classify each application by a stored source at creation time, count hires by that source, and show outreach reach as a separate metric."),
    ("Medium", "Public jobs RSS feed includes jobs from non-active organizations", "server/src/routes/set3.ts:24-58",
     "The feed filters only `Job.status = ACTIVE`. Unlike the public jobs route, it does not require the organization to be `ACTIVE` or `TRIAL`. Jobs from pending, suspended, or rejected organizations can appear in the public feed.",
     "add the same public organization status filter used by the public jobs route and test the feed with each organization status."),
    ("Medium", "Offer consistency report says consistent when date or location does not match", "server/src/lib/offerConsistency.ts:74-107",
     "Joining-date and location mismatches are emitted as warnings. `consistent` is set to `!hasError`, so a report with only those mismatches returns `consistent: true`. Any caller that gates offer release on this flag will release a mismatched letter.",
     "return an overall status such as `clean`, `warning`, or `error`, or treat required offer terms as errors; do not report a mismatched required term as consistent."),
    ("High", "Deletion worker does not remove uploaded resume files from disk", "server/src/lib/deletionWorker.ts:43-77; server/src/routes/auth.ts:1218-1231",
     "The worker deletes the candidate profile and database rows, but never unlinks `ResumeVersion.fileUrl` files under `uploads/`. The older `delete-me` route does unlink files, so the scheduled flow leaves candidate PDFs on disk after the promised 30-day erasure.",
     "collect file paths before deletion and unlink them after the transaction commits, with a retryable cleanup record for failures."),
    ("Medium", "Deletion worker leaves user messages, community posts, and referral content in place", "server/src/lib/deletionWorker.ts:45-77; server/prisma/schema.prisma:104-134",
     "The worker clears OTPs, sessions, notifications, and the candidate profile, then anonymizes the user row. User-linked messages, community posts/replies, audit records, referrals, and other free-text content remain. The account is not fully erased as advertised.",
     "define a retention map for every user-owned table, anonymize or delete free-text content, and record legal-retention exceptions explicitly."),
    ("Medium", "Deletion worker has no claim or lease, so multiple instances can process the same request", "server/src/lib/deletionWorker.ts:16-84",
     "Every worker reads all due `SCHEDULED` requests and then processes them. With more than one instance, both workers can pick the same request and race through updates and audit entries. The second transaction can fail or create duplicate completion rows.",
     "claim each request atomically with an `updateMany` to a `PROCESSING` state, store a lease expiry, and retry stale leases."),
    ("Medium", "Outbox retry endpoint requeues events that are already sent or processing", "server/src/routes/ops.ts:59-94",
     "The route loads any outbox row by id and resets it to `PENDING` with zero attempts. It does not require the current status to be `FAILED` or `DEAD`. Retrying a `SENT` or in-flight event can send duplicate emails or webhooks.",
     "allow only terminal failed states, use an atomic `updateMany` with the expected status in the where clause, and record the previous status."),
    ("Low", "Ops cost report labels all email log rows as sent emails", "server/src/routes/ops.ts:129-160",
     "`emailsSentThisMonth` counts every `EmailLog` row since the month start, including `FAILED`, suppressed, and test rows. The WhatsApp counter similarly counts all message directions. The dashboard can overstate successful sends.",
     "group by status and direction and report sent, failed, queued, and received counts separately."),
    ("Low", "Backup status reports RPO and RTO targets without checking any backup", "server/src/routes/ops.ts:213-240",
     "`/api/ops/backup-status` runs `SELECT 1` and counts rows, then returns fixed `targetRpoMinutes: 15` and `targetRtoMinutes: 60`. It does not read backup metadata, verify a dump, or test restoration. Operators can mistake targets for verified backup health.",
     "rename the fields to targets, and add separate checks for latest backup time, checksum, and restore-drill result."),
    ("Low", "Database URL is always rated adequate regardless of credential strength", "server/src/lib/secretRotation.ts:49-54",
     "Any non-empty `DATABASE_URL` is assigned `strengthTier: \"adequate\"`. A URL with a short or default password is reported as adequate and never flagged weak.",
     "parse the URL, classify the password with the same strength function, and never include the password in output."),
    ("Medium", "Approval check reuses any old approved row for the same target and ignores payload changes", "server/src/lib/approvals.ts:19-37",
     "`ensureAgentApproval` accepts the newest `APPROVED` row for the same organization, action, target type, and target id. It does not compare the payload, check an expiry, or mark the approval as consumed. An old approval can authorize a different payload indefinitely.",
     "store a payload hash and expiry on the approval, require an exact hash match, and consume the approval or record its use."),
    ("Low", "Approval lookup and create are not atomic and can create duplicate pending rows", "server/src/lib/approvals.ts:39-70",
     "Two concurrent requests can both see no pending row and both create a new one. The schema has no unique constraint that prevents duplicate pending approvals for the same target.",
     "add an idempotency key or unique partial constraint and retry on conflict."),
    ("Low", "New-device check never flags first login and relies only on the user-agent string", "server/src/routes/set3.ts:137-153",
     "`isNewDevice` is false when the session list is empty because of `sessions.length > 0`. The comparison uses only the raw user-agent header and counts the current session as a prior match. A first sign-in gets no alert, and an attacker can copy the user-agent.",
     "exclude the current session, derive a device fingerprint from stable session metadata, and treat the first login after account creation as expected while flagging later unknown devices."),
    ("Low", "Duplicate-application check accepts blank parameters and treats hired candidates as active", "server/src/routes/set3.ts:96-130",
     "If both `jobId` and `organizationId` are missing, the filter matches every non-terminal application and returns `hasDuplicate: true`. The terminal list contains only `Rejected` and `Withdrawn`, so `Hired` and `Joined` are treated as duplicates.",
     "require a job or organization parameter, add all completed and withdrawn stages to the terminal list, and return an empty result when no scope is supplied."),
    ("Low", "Percentage feature flags are bucketed by organization before user", "server/src/lib/featureFlags.ts:35-40",
     "The bucket seed uses `organizationId` when present, then `userId`. Every user in the same organization lands in the same bucket, so a 50 percent rollout is all-or-nothing per organization even when the caller intends a per-user rollout.",
     "make the rollout unit explicit with an `org` or `user` setting, or always hash the user id when the flag is user-scoped."),
    ("Low", "Public feed falls back to localhost links when CLIENT_ORIGIN is missing", "server/src/routes/set3.ts:27-28",
     "The base URL becomes `http://localhost:8443` if `CLIENT_ORIGIN` is not set. The RSS channel and item links then point to localhost in a production feed or in any deployment that forgot the variable.",
     "require the public origin in production and return an error or omit item links when it is not configured."),
]

# ---------------------------------------------------------------------------
# 2. Reviewed frontend findings (F)
# ---------------------------------------------------------------------------
FRONTEND = [
    ("High", "Job JSON-LD can break out of its script tag through unescaped job text", "src/pages/PublicJobPage.tsx:499-523",
     "The component writes `JSON.stringify({ title: job.title, description: job.description, ... })` directly through `dangerouslySetInnerHTML`. `JSON.stringify` does not escape `<`, so a title or description containing `</script><script>...` closes the JSON-LD script element and injects markup or script into the public page.",
     "serialize with `<`, `>`, `&`, U+2028, and U+2029 escaped as unicode sequences, or render the JSON-LD with a safe serializer."),
    ("Medium", "Registration draft stores email, phone, and organization data in localStorage for 24 hours", "src/pages/AuthPages.tsx:89-115",
     "The signup form saves full name, email, phone, organization name, city, headline, and skills to `localStorage` under `mc_register_draft_*`. The data remains for 24 hours and is readable by any script on the origin or anyone with access to the browser profile.",
     "keep drafts in memory or sessionStorage, exclude contact fields, or encrypt/expire them on the server side."),
    ("Medium", "Career Journal saves full chat history in localStorage without expiry or logout cleanup", "src/pages/CandidateAssistantPage.tsx:56-75, 190-205",
     "The assistant conversation is written to `tn-career-journal-<userId>` and reloaded on return. The messages can contain personal career details and remain on a shared device after logout; there is no size cap or expiry.",
     "store journals on the server behind authentication, or add encryption, expiry, a clear action, and logout cleanup."),
    ("Low", "Admin policy page shows cached localStorage values when the server request fails", "src/pages/AdminPlatformConsoles.tsx:807-850, 980-1001",
     "Initial state is read from `tn-admin-global-policy`, then the API fetch replaces it. If the fetch fails, the code only logs a warning and leaves the cached flags and retention values visible as current policy. A policy changed elsewhere looks active when it is not.",
     "start from safe defaults or show a loading/error state, and mark cached values as stale instead of silently presenting them."),
    ("Low", "Pending employer email stays in localStorage indefinitely after an abandoned signup", "src/pages/PublicHomePage.tsx:310-315, 490-503",
     "The public home page writes the entered employer email under `tn-pending-employer-email` and removes it only after the later flow completes. The value has no expiry and is not tied to a completed session, so it remains on shared browsers.",
     "use sessionStorage or a short-lived server handoff token, and clear the value on logout or timeout."),
]


# ---------------------------------------------------------------------------
# Schema and index scans
# ---------------------------------------------------------------------------
def parse_schema():
    schema = read("server/prisma/schema.prisma")
    models = {}
    for chunk in re.split(r"(?m)^model\s+", schema)[1:]:
        name = chunk.split()[0]
        body = chunk.split("{", 1)[1].rsplit("}", 1)[0]
        fields = {}
        indexed = set()
        relation_fields = set()
        for line in body.splitlines():
            line = line.strip()
            if not line or line.startswith("//"):
                continue
            m = re.match(r"(\w+)\s+(\w+)(\[\])?(\?)?", line)
            if m and not line.startswith("@@"):
                fields[m.group(1)] = m.group(2)
                if "@relation" in line:
                    relation_fields.add(m.group(1))
            idx = re.search(r"@@(?:index|unique)\(\[([^\]]+)\]", line)
            if idx:
                first = idx.group(1).split(",")[0].strip().split("(")[0].strip()
                indexed.add(first)
            if ("@id" in line or "@unique" in line) and m:
                indexed.add(m.group(1))
            if "@@id" in line:
                for grp in re.findall(r"\[([^\]]+)\]", line):
                    for f in grp.split(","):
                        indexed.add(f.strip())
        rel_scalars = set()
        for rf in re.findall(r"fields:\s*\[([^\]]+)\]", body):
            for f in rf.split(","):
                rel_scalars.add(f.strip())
        models[name] = {
            "fields": fields,
            "indexed": indexed,
            "relation_fields": relation_fields,
            "rel_scalars": rel_scalars,
            "body": body,
        }
    return models


MODELS = parse_schema()
CAMEL = lambda n: n[0].lower() + n[1:]
MODEL_BY_CAMEL = {CAMEL(n): n for n in MODELS}


def unindexed_query_fields():
    findings = []
    seen = set()
    for f in sorted(glob.glob("server/src/**/*.ts", recursive=True)):
        if "__tests__" in f:
            continue
        s = read(f)
        for m in re.finditer(r"(?:prisma|tx)\.(\w+)\.(findMany|findFirst|findUnique|findUniqueOrThrow|findFirstOrThrow|count|aggregate|groupBy|updateMany|deleteMany|update|delete)\s*\(", s):
            model = MODEL_BY_CAMEL.get(m.group(1))
            if not model:
                continue
            call = balanced(s, s.find("(", m.start()))
            line = line_at(s, m.start())
            used = {}
            for wm in re.finditer(r"\bwhere\s*:\s*\{", call):
                blk = balanced(call, call.find("{", wm.start()), "{", "}")
                # only keys at depth 1
                depth = 0
                q = None
                esc = False
                i = 0
                while i < len(blk):
                    c = blk[i]
                    if q:
                        if esc:
                            esc = False
                        elif c == BS:
                            esc = True
                        elif c == q:
                            q = None
                    else:
                        if c in "\"'`":
                            q = c
                        elif c == "{":
                            depth += 1
                        elif c == "}":
                            depth -= 1
                        elif depth == 1:
                            km = re.match(r"\s*([A-Za-z_]\w*)\s*:", blk[i:])
                            if km:
                                used.setdefault(km.group(1), "where")
                                i += km.end() - 1
                    i += 1
            for om in re.finditer(r"\borderBy\s*:\s*(?:\{|\[)", call):
                i = om.end() - 1
                blk = balanced(call, i, "{", "}") if call[i] == "{" else call[i:i + 260]
                for k in re.findall(r"([A-Za-z_]\w*)\s*:", blk):
                    used.setdefault(k, "orderBy")
            info = MODELS[model]
            for fld, kind in used.items():
                if fld not in info["fields"] or fld in info["indexed"] or fld in info["relation_fields"]:
                    continue
                ftype = info["fields"][fld]
                # only scalar columns (avoid enum-like relation names that slipped through)
                if ftype in MODELS:
                    continue
                key = (f, line, model, fld, kind, m.group(2))
                if key in seen:
                    continue
                seen.add(key)
                findings.append({
                    "file": f.replace("\\", "/"), "line": line, "model": model, "field": fld,
                    "kind": kind, "op": m.group(2), "type": ftype,
                })
    findings.sort(key=lambda x: (x["file"], x["line"], x["model"], x["field"]))
    return findings


def missing_fk_indexes():
    out = []
    schema = read("server/prisma/schema.prisma")
    schema_lines = schema.splitlines()
    for name, info in MODELS.items():
        rel_fields = [f for f in info["rel_scalars"] if f in info["fields"] and info["fields"].get(f) not in MODELS]
        missing = [f for f in rel_fields if f not in info["indexed"]]
        if not missing:
            continue
        # find model line
        model_line = next((i + 1 for i, l in enumerate(schema_lines) if l.strip() == f"model {name} {{"), 1)
        for fld in missing:
            out.append({"file": "server/prisma/schema.prisma", "line": model_line, "model": name, "field": fld})
    return out


def route_calls():
    out = []
    for f in sorted(glob.glob("server/src/routes/*.ts")):
        s = read(f)
        for m in re.finditer(r"router\.(get|post|put|patch|delete|all)\s*\(", s):
            call = balanced(s, s.find("(", m.start()))
            pm = re.match(r"\(\s*([\"'`])(.*?)\1", call)
            if not pm:
                continue
            out.append((f, line_at(s, m.start()), m.group(1).upper(), pm.group(2), call))
    return out


ROUTES = route_calls()


def multi_write_no_tx():
    out = []
    for f, line, method, path, call in ROUTES:
        if "$transaction" in call:
            continue
        writes = re.findall(r"await\s+(?:prisma|tx)\.(\w+)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\s*\(", call)
        if len(writes) >= 2:
            out.append((f.replace("\\", "/"), line, method, path, [f"{m}.{op}" for m, op in writes]))
    return out


def body_routes_without_schema():
    out = []
    for f, line, method, path, call in ROUTES:
        if method not in ("POST", "PUT", "PATCH", "DELETE"):
            continue
        if not re.search(r"\breq\.body\b", call):
            continue
        if re.search(r"safeParse\s*\(\s*req\.body|\.parse\s*\(\s*req\.body|parseBody|validateBody|req\.body\s*as\s+\w+", call):
            continue
        out.append((f.replace("\\", "/"), line, method, path))
    return out


def loose_zod():
    out = []
    for f in sorted(glob.glob("server/src/**/*.ts", recursive=True)):
        if "__tests__" in f:
            continue
        s = read(f)
        for m in re.finditer(r"z\.string\(\)", s):
            tail = s[m.end():m.end() + 140].split("\n")[0]
            if any(x in tail for x in (".max(", ".regex(", ".email(", ".url(", ".uuid(", ".datetime(", ".date(")):
                continue
            line = line_at(s, m.start())
            snippet = " ".join(s.splitlines()[line - 1].strip().split())[:110]
            out.append((f.replace("\\", "/"), line, "max", snippet))
        for m in re.finditer(r"z\.(?:any|json|record\(|unknown\(|array\(z\.any)", s):
            line = line_at(s, m.start())
            snippet = " ".join(s.splitlines()[line - 1].strip().split())[:110]
            out.append((f.replace("\\", "/"), line, "loose", snippet))
    return out


# ---------------------------------------------------------------------------
# Frontend scans
# ---------------------------------------------------------------------------
def async_event_handlers():
    out = []
    files = [f for f in glob.glob("src/**/*.tsx", recursive=True) if "__tests__" not in f]
    for f in sorted(files):
        s = read(f)
        for m in re.finditer(r"\bon(?:Click|Change|Submit|Blur|KeyDown)=\{\s*async\s*", s):
            brace = s.find("{", m.start())
            body = balanced(s, brace, "{", "}")
            if re.search(r"\btry\s*\{", body):
                continue
            line = line_at(s, m.start())
            out.append((f.replace("\\", "/"), line, " ".join(body.split())[:95]))
    return out


def images_missing_attrs():
    out = []
    files = [f for f in glob.glob("src/**/*.tsx", recursive=True) if "__tests__" not in f]
    for f in sorted(files):
        s = read(f)
        for m in re.finditer(r"<img\b", s):
            attrs, _ = jsx_attrs(s, m)
            missing = [a for a in ("loading", "width", "height") if not re.search(r"\b" + a + r"\s*=", attrs)]
            if not missing:
                continue
            out.append((f.replace("\\", "/"), line_at(s, m.start()), missing))
    return out


def unlabeled_textareas():
    out = []
    files = [f for f in glob.glob("src/**/*.tsx", recursive=True) if "__tests__" not in f]
    for f in sorted(files):
        s = read(f)
        for m in re.finditer(r"<textarea\b", s):
            attrs, _ = jsx_attrs(s, m)
            if re.search(r"aria-label|aria-labelledby|\bid\s*=|\btitle\s*=", attrs):
                continue
            pre = s[:m.start()]
            if pre.rfind("<label") > pre.rfind("</label>"):
                continue
            out.append((f.replace("\\", "/"), line_at(s, m.start()), " ".join(attrs.split())[:100]))
    return out


def dialogs_missing_aria():
    out = []
    files = [f for f in glob.glob("src/**/*.tsx", recursive=True) if "__tests__" not in f]
    for f in sorted(files):
        s = read(f)
        for m in re.finditer(r"<([A-Za-z][\w.]*)\b", s):
            attrs, _ = jsx_attrs(s, m)
            if not re.search(r"\brole\s*=\s*[\"'](?:alert)?dialog[\"']", attrs):
                continue
            missing = []
            if not re.search(r"aria-label|aria-labelledby|\btitle\s*=", attrs):
                missing.append("accessible name")
            if not re.search(r"\baria-modal\s*=", attrs):
                missing.append("aria-modal")
            if missing:
                out.append((f.replace("\\", "/"), line_at(s, m.start()), m.group(1), missing))
    return out


def noninteractive_click():
    out = []
    files = [f for f in glob.glob("src/**/*.tsx", recursive=True) if "__tests__" not in f]
    for f in sorted(files):
        s = read(f)
        for m in re.finditer(r"<(div|span|tr|td|li|section|article|p)\b", s):
            attrs, _ = jsx_attrs(s, m)
            if "onClick" not in attrs:
                continue
            if re.search(r"role\s*=|tabIndex\s*=|onKeyDown\s*=|onKeyUp\s*=|onKeyPress\s*=", attrs):
                continue
            out.append((f.replace("\\", "/"), line_at(s, m.start()), m.group(1)))
    return out


def silent_request_catches():
    out = []
    files = [f for f in glob.glob("src/**/*.ts*", recursive=True) if "__tests__" not in f]
    for f in sorted(files):
        s = read(f)
        for m in re.finditer(r"catch\s*(?:\([^)]*\))?\s*\{\s*(?://[^\n]*|/\*[\s\S]*?\*/)?\s*\}", s):
            pre = s[max(0, m.start() - 1200):m.start()]
            t = pre.rfind("try {")
            if t == -1:
                continue
            try_body = pre[t:m.start() - len(pre)]
            if not re.search(r"fetch\s*\(|fetchWithTimeout\s*\(|apiClient|apiRequest\s*\(|planRequest\s*\(|candidateWorkspaceRequest\s*\(|await\s+\w+\([^)]*\)", try_body):
                continue
            # exclude storage-only and clipboard-only try blocks
            if re.search(r"localStorage|sessionStorage|clipboard", try_body) and not re.search(r"fetch|apiClient|apiRequest|Request\s*\(", try_body):
                continue
            line = line_at(s, m.start())
            snippet = " ".join(s.splitlines()[line - 1].strip().split())[:90]
            out.append((f.replace("\\", "/"), line, snippet))
    return out


# ---------------------------------------------------------------------------
# Unreferenced backend endpoints (from static URL scan against server mounts)
# ---------------------------------------------------------------------------
UNWIRED = [
    ("GET", "/api/admin/events/health", "server/src/routes/admin.ts", 1853, "Event health view is not reachable from the admin UI."),
    ("GET", "/api/admin/credits/ledger", "server/src/routes/admin.ts", 2361, "Credit ledger API has no in-app caller."),
    ("POST", "/api/admin/credits/ledger", "server/src/routes/admin.ts", 2398, "Credit adjustment API has no in-app caller."),
    ("POST", "/api/ai/jd-quality", "server/src/routes/ai.ts", 111, "JD quality check route is not called by the job editor."),
    ("POST", "/api/auth/google", "server/src/routes/auth.ts", 1038, "Google sign-in route exists, but no frontend URL literal calls it."),
    ("GET", "/api/candidates/me/export", "server/src/routes/candidates.ts", 1794, "Candidate self-export route duplicates another export path and has no caller."),
    ("GET", "/api/candidates/me/workspace-items", "server/src/routes/candidates.ts", 1853, "Candidate workspace-items list has no frontend caller."),
    ("PUT", "/api/candidates/me/workspace-items", "server/src/routes/candidates.ts", 1874, "Candidate workspace-items update has no frontend caller."),
    ("POST", "/api/candidates/me/talent-pool-optin", "server/src/routes/candidates.ts", 1991, "Talent-pool opt-in route is not wired to candidate settings."),
    ("POST", "/api/crms/profile-views", "server/src/routes/crms.ts", 77, "Profile-view tracking route has no in-app caller."),
    ("GET", "/api/crms/profile-views/me", "server/src/routes/crms.ts", 130, "Candidate profile-view history has no frontend caller."),
    ("POST", "/api/crms/experience-feedback", "server/src/routes/crms.ts", 153, "Interview experience feedback route has no UI caller."),
    ("GET", "/api/crms/salary-insights", "server/src/routes/crms.ts", 487, "Salary insights route has no frontend caller."),
    ("POST", "/api/documents/request", "server/src/routes/documents.ts", 52, "Document request creation is not wired to employer onboarding UI."),
    ("GET", "/api/documents/me", "server/src/routes/documents.ts", 105, "Candidate document list is not wired to candidate UI."),
    ("GET", "/api/intelligence/predictions", "server/src/routes/intelligence.ts", 374, "Prediction route has no in-app caller."),
    ("POST", "/api/intelligence/rag-ask", "server/src/routes/intelligence.ts", 475, "RAG ask route has no in-app caller."),
    ("GET", "/api/ops/costs", "server/src/routes/ops.ts", 129, "Ops cost rollup has no admin UI caller."),
    ("GET", "/api/ops/retention-preview", "server/src/routes/ops.ts", 172, "Retention preview has no admin UI caller."),
    ("POST", "/api/set3/offer-check", "server/src/routes/set3.ts", 206, "Offer checker API is not called by the offer editor."),
]


# ---------------------------------------------------------------------------
# Render
# ---------------------------------------------------------------------------
groups = []
all_ids = []


def add_group(key, title, entries, renderer):
    rendered = []
    for idx, entry in enumerate(entries, start=1):
        fid = f"{key}-{idx:03d}"
        all_ids.append(fid)
        rendered.append(renderer(fid, entry))
    groups.append({"key": key, "title": title, "count": len(entries), "lines": rendered})


def render_curated(prefix, idx, entry):
    sev, title, loc, problem, fix = entry
    return f"- **{prefix}-{idx:03d} [{sev}]** {title} — `{loc}`. {problem} Fix: {fix}"


idx_fields = unindexed_query_fields()
fk_missing = missing_fk_indexes()
multi_writes = multi_write_no_tx()
body_no_schema = body_routes_without_schema()
zod_issues = loose_zod()
async_handlers = async_event_handlers()
img_issues = images_missing_attrs()
textarea_issues = unlabeled_textareas()
dialog_issues = dialogs_missing_aria()
click_issues = noninteractive_click()
silent_catches = silent_request_catches()

add_group("S", "Reviewed server findings (S)", SERVER, lambda fid, e: render_curated("S", int(fid.split("-")[1]), e))
add_group("F", "Reviewed frontend findings (F)", FRONTEND, lambda fid, e: render_curated("F", int(fid.split("-")[1]), e))

add_group(
    "A-DB1", "Query fields without a supporting index (A-DB1)", idx_fields,
    lambda fid, e: (
        f"- **{fid} [Low]** Query uses unindexed `{e['model']}.{e['field']}` in `{e['kind']}` — "
        f"`{e['file']}:{e['line']}`. The `{e['op']}` query filters or sorts on `{e['field']}` ({e['type']}) "
        f"but no index in the Prisma schema starts with that column. On a large table this can scan or sort many rows. "
        f"Fix: add an index with `{e['field']}` first (often a composite with the tenant column), then confirm with EXPLAIN on realistic data."
    ),
)

add_group(
    "A-DB2", "Foreign-key columns without an index (A-DB2)", fk_missing,
    lambda fid, e: (
        f"- **{fid} [Low]** Foreign-key column `{e['model']}.{e['field']}` has no index — "
        f"`{e['file']}:{e['line']}`. PostgreSQL does not index a foreign key automatically; lookups and cascades on this relation can scan the table. "
        f"Fix: add `@@index([{e['field']}])` or include it as the leading column of an existing composite index."
    ),
)

add_group(
    "A-S2", "Handlers with multiple writes and no transaction (A-S2)", multi_writes,
    lambda fid, e: (
        f"- **{fid} [Low]** Multiple database writes without a transaction — `{e[0]}:{e[1]}` ({e[2]} `{e[3]}`). "
        f"The handler performs `{', '.join(e[4])}` in sequence with no `$transaction`. If a later write fails, earlier rows stay changed and the response can report an inconsistent result. "
        f"Fix: group dependent writes in `prisma.$transaction`, or move non-critical audit/notification work to the outbox."
    ),
)

add_group(
    "A-S3", "Mutating routes that read `req.body` without schema parsing (A-S3)", body_no_schema,
    lambda fid, e: (
        f"- **{fid} [Low]** Handler reads `req.body` without a schema parser — `{e[0]}:{e[1]}` ({e[2]} `{e[3]}`). "
        f"The callback uses request body fields but does not call `safeParse`, `.parse`, or a shared body validator. Type checks at the boundary depend on scattered manual checks. "
        f"Fix: validate the whole body with a strict Zod schema and reject unknown fields."
    ),
)

add_group(
    "A-S4", "Loose or unbounded Zod input fields (A-S4)", zod_issues,
    lambda fid, e: (
        (f"- **{fid} [Low]** Zod string has no maximum length — `{e[0]}:{e[1]}`. "
         f"`z.string()` is used without `.max(...)`; a caller can send up to the 2 MB JSON body limit into this field. "
         f"Fix: set a field-specific maximum, then trim and validate length before storage.")
        if e[2] == "max" else
        (f"- **{fid} [Low]** Zod schema accepts an open-ended shape — `{e[0]}:{e[1]}`. "
         f"A loose `any`, `json`, `record`, or `unknown` schema allows arbitrary nested data into this path. "
         f"Fix: define explicit keys, limits, and types for the accepted payload.")
    ),
)

add_group(
    "A-F1", "Async event handlers without try/catch (A-F1)", async_handlers,
    lambda fid, e: (
        f"- **{fid} [Low]** Async React event handler has no `try/catch` — `{e[0]}:{e[1]}`. "
        f"The handler awaits async work without a local error boundary (`{e[2]}...`). A rejected promise becomes an unhandled rejection and the button may stay in its busy state. "
        f"Fix: wrap the body in `try/catch/finally`, show an error message, and always reset loading state."
    ),
)

add_group(
    "A-F2", "Images without dimensions or lazy loading (A-F2)", img_issues,
    lambda fid, e: (
        f"- **{fid} [Low]** Image lacks `{', '.join(e[2])}` — `{e[0]}:{e[1]}`. "
        f"This `<img>` has no explicit dimensions and/or lazy-load attribute. It can shift layout and load off-screen assets early. "
        f"Fix: set intrinsic `width` and `height`, and use `loading=\"lazy\"` for images below the first viewport."
    ),
)

add_group(
    "A-F3", "Textareas without an accessible label (A-F3)", textarea_issues,
    lambda fid, e: (
        f"- **{fid} [Low]** Textarea has no label or accessible name — `{e[0]}:{e[1]}`. "
        f"Only a placeholder is present (`{e[2]}...`). A placeholder disappears after typing and is not a reliable label for screen-reader users. "
        f"Fix: add a visible `<label htmlFor>` with a matching id, or an `aria-label`."
    ),
)

add_group(
    "A-F4", "Dialogs missing accessible modal attributes (A-F4)", dialog_issues,
    lambda fid, e: (
        f"- **{fid} [Low]** Dialog lacks `{', '.join(e[3])}` — `{e[0]}:{e[1]}` (`<{e[2]}>`). "
        f"The element declares a dialog role but does not expose a modal state or accessible name. Screen-reader users may not know that background content is inactive. "
        f"Fix: add `aria-modal=\"true\"` and `aria-labelledby` pointing to the dialog heading."
    ),
)

add_group(
    "A-F5", "Clickable non-interactive elements without keyboard support (A-F5)", click_issues,
    lambda fid, e: (
        f"- **{fid} [Low]** Click handler on `<{e[2]}>` without keyboard support — `{e[0]}:{e[1]}`. "
        f"The element is not focusable and has no role or key handler, so keyboard users cannot trigger the same action. "
        f"Fix: use a `<button>`, or add `role=\"button\"`, `tabIndex={{0}}`, and an Enter/Space key handler."
    ),
)

add_group(
    "A-F6", "Catch blocks that silently hide request failures (A-F6)", silent_catches,
    lambda fid, e: (
        f"- **{fid} [Low]** Request failure is silently swallowed — `{e[0]}:{e[1]}`. "
        f"The try block performs a network or async request and the catch block has no user-visible error or state change (`{e[2]}...`). The page keeps stale or empty data and the user is not told that loading failed. "
        f"Fix: set an error state, show retry feedback, and log the failure with context."
    ),
)

add_group(
    "A-I1", "Backend endpoints with no in-app caller found by static scan (A-I1)", UNWIRED,
    lambda fid, e: (
        f"- **{fid} [Low]** {e[4]} — `{e[2]}:{e[3]}` (`{e[0]} {e[1]}`). "
        f"No direct frontend `apiClient`, `fetch`, or `/api/...` URL string matched this mounted route in the current tree. The capability may be dead, or it may be intended only for external API use without documentation. "
        f"Fix: wire the UI caller, document it as a public/partner endpoint with tests, or remove the route."
    ),
)

TOTAL = len(all_ids)

if not (400 <= TOTAL <= 3000):
    raise SystemExit(f"Finding count {TOTAL} is outside the requested 400 to 3000 range")
if len(set(all_ids)) != len(all_ids):
    raise SystemExit("Duplicate finding IDs detected")

# group count summary
group_counts = [(g["title"], g["count"]) for g in groups]

doc = []
doc.append("# New Static Bug Audit — 400+ Findings")
doc.append("")
doc.append("**Date:** 2026-12-25  ")
doc.append("**Scope:** frontend `src/`, backend `server/src/`, Prisma schema and queries, and public routes.  ")
doc.append("**Method:** static review of the current working tree plus scripted pattern scans. No runtime reproduction against a live database or browser was performed in this session.")
doc.append("")
doc.append("## Read this first")
doc.append("")
doc.append(f"- **{TOTAL} findings** are listed below. This meets the requested minimum of 400.")
doc.append("- This is a new pass. It targets defect classes that the earlier 203-finding report did not check: missing query indexes, missing transactions, request validation gaps, image and dialog accessibility, silent request catches, and backend routes with no frontend caller. It deliberately does not repeat the earlier `take` cap, raw-`fetch` timeout, effect-cancel, index-key, button-label, checkbox-label, button-type, or localStorage try/catch scans.")
doc.append("- Severity: **High** = direct privacy, injection, or security exposure; **Medium** = incorrect behavior, partial data, or a meaningful security/consistency risk; **Low** = performance, validation, accessibility, reliability, or maintainability defect.")
doc.append("- The `A-DB1` and `A-DB2` index items are query-pattern candidates. No `EXPLAIN` plan was captured in this static pass. Confirm each with realistic row counts and an `EXPLAIN` plan before adding an index.")
doc.append("- The `A-I1` items come from a literal URL comparison. A route can still be used through a dynamically assembled URL, an external client, or a webhook. Treat them as dead-code questions, not proof that no caller exists.")
doc.append("- Scanned low-severity items are reported once per occurrence. Each occurrence needs a separate fix.")
doc.append("- Static analysis only. Typecheck was not re-run for this report, and a clean compile would not prove these paths are correct.")
doc.append("")
doc.append("## Count summary")
doc.append("")
doc.append("| Group | Count |")
doc.append("|---|---:|")
for name, count in group_counts:
    doc.append(f"| {name} | {count} |")
doc.append(f"| **Total** | **{TOTAL}** |")
doc.append("")
doc.append("---")
doc.append("")
for gi, g in enumerate(groups, start=1):
    letter = chr(ord("A") + gi - 1)
    doc.append(f"## {letter}. {g['title']}")
    doc.append("")
    doc.extend(g["lines"])
    doc.append("")

doc.append("## Suggested fix order")
doc.append("")
doc.append("1. **Fix the high-impact reviewed items first:** JSON-LD script escaping (F-001), signed-link authorization and fallback key (S-001, S-002), and the missing resume-file cleanup and deletion scope (S-006, S-007).")
doc.append("2. **Prevent duplicate and partial side effects:** outbox retry state guard (S-009), deletion-worker claim/lease (S-008), approval reuse and race (S-013, S-014), and the multi-write handlers (A-S2).")
doc.append("3. **Correct misleading reports and UI:** source-of-hire math (S-003), RSS org status (S-004), offer consistency status (S-005), cost labels (S-010), and cached admin policy (F-004).")
doc.append("4. **Add measured indexes:** take the top `A-DB1` hits for `User.isActive`, `Organization.status`, `Application.createdAt`/`updatedAt`, `Job.createdAt`, and outbox `nextAttemptAt`, then confirm with EXPLAIN before adding indexes.")
doc.append("5. **Close frontend and validation gaps:** async handler error handling (A-F1), dialog/text-area labels (A-F3, A-F4), image dimensions (A-F2), silent catches (A-F6), Zod limits (A-S4), and body schemas (A-S3).")
doc.append("6. **Decide on unwired routes:** wire the user-facing `A-I1` endpoints or remove them; do not leave authenticated APIs with no caller and no documentation.")
doc.append("")
doc.append("## Limitations")
doc.append("")
doc.append("- Findings come from static source inspection. None of the runtime behavior was reproduced in a browser or against a live database in this session.")
doc.append("- Index findings are static query-shape observations and must be verified with real query plans.")
doc.append("- Some low-severity pattern hits can be intentional (for example a decorative image or an internal webhook route). Review each cited line before changing it.")
doc.append("- This report changes no product code.")
doc.append("")

with open(OUT, "w", encoding="utf-8") as fh:
    fh.write("\n".join(doc))

print("TOTAL", TOTAL)
for name, count in group_counts:
    print(f"{count:4d}  {name}")
print("WROTE", OUT)

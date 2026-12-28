import { chromium } from "@playwright/test"

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log(`Usage: BENCH_EMAIL=... BENCH_PASSWORD=... node ./scripts/check-employer-benchmark.mjs

Runs the employer search workflow against a built server and fails if API
request counts, eager list fetches before search, or response byte budgets
regress beyond the configured thresholds.

Environment variables (no secrets are hardcoded):
  BENCH_URL                  Base URL (default: http://localhost:8443)
  BENCH_QUERY                Search keyword (default: Java)
  BENCH_EMAIL                Employer account email (required)
  BENCH_PASSWORD             Employer account password (required)
  BENCH_RUNS                 Measured runs after warmup (default: 1)
  BENCH_MAX_TOTAL_REQUESTS   Max total /api/* requests (default: 8; baseline: 6)
  BENCH_MAX_OPEN_REQUESTS    Max open-phase requests (default: 4; baseline: 3)
  BENCH_MAX_SEARCH_REQUESTS  Max search-phase requests (default: 1; baseline: 1)
  BENCH_MAX_PROFILE_REQUESTS Max profile-phase requests (default: 2; baseline: 2)
  BENCH_MAX_RETURN_REQUESTS  Max visibility-return requests (default: 0; baseline: 0)
  BENCH_MAX_TOTAL_BYTES      Max non-SSE response bytes (default: 65536; baseline: 38418)
  BENCH_ALLOW_EAGER_LIST     Set to "1" to skip eager open-phase list check (default: 0)
  BENCH_JSON                 Set to "1" to print JSON report only
`)
  process.exit(0)
}

function readIntEnv(name, fallback) {
  const raw = process.env[name]
  if (raw == null || raw === "") return fallback
  const parsed = Number.parseInt(raw, 10)
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid non-negative integer for ${name}: "${raw}"`)
  }
  return parsed
}

const baseURL = process.env.BENCH_URL || "http://localhost:8443"
const query = process.env.BENCH_QUERY || "Java"
const email = process.env.BENCH_EMAIL
const password = process.env.BENCH_PASSWORD
if (!email || !password) {
  throw new Error("Set BENCH_EMAIL and BENCH_PASSWORD to an employer account.")
}

const measuredRuns = Math.max(1, readIntEnv("BENCH_RUNS", 1))
const budgets = {
  totalRequests: readIntEnv("BENCH_MAX_TOTAL_REQUESTS", 8),
  openRequests: readIntEnv("BENCH_MAX_OPEN_REQUESTS", 4),
  searchRequests: readIntEnv("BENCH_MAX_SEARCH_REQUESTS", 1),
  profileRequests: readIntEnv("BENCH_MAX_PROFILE_REQUESTS", 2),
  returnRequests: readIntEnv("BENCH_MAX_RETURN_REQUESTS", 0),
  totalBytes: readIntEnv("BENCH_MAX_TOTAL_BYTES", 65536),
  forbidEagerList: process.env.BENCH_ALLOW_EAGER_LIST !== "1",
}
const jsonOnly = process.env.BENCH_JSON === "1"

// Collection/search endpoints that must NOT be eagerly fetched on /employer/search open.
const FORBIDDEN_OPEN_PATHS = new Set([
  "/api/candidates",
  "/api/candidates/search",
  "/api/jobs",
  "/api/applications",
  "/api/resumes",
  "/api/interviews",
])

function observeScreen(user) {
  localStorage.setItem("tn-auth-user", JSON.stringify(user))
  const times = (window.employerSearchTiming = {})
  const mark = () => {
    if (!times.form && document.querySelector('input[placeholder^="Enter keywords like"]')) {
      times.form = performance.now()
    }
    if (
      times.submit &&
      !times.firstCard &&
      [...document.querySelectorAll("button")].some(
        (button) => button.textContent.trim() === "View Profile" && button.offsetWidth,
      )
    ) {
      times.firstCard = performance.now()
    }
  }
  new MutationObserver(mark).observe(document, { childList: true, subtree: true })
  document.addEventListener(
    "click",
    (event) => {
      if (event.target.closest("button")?.textContent.trim() === "Search candidates") {
        times.submit = performance.now()
      }
    },
    true,
  )
}

async function measure(browser, state, user) {
  const context = await browser.newContext({ baseURL, storageState: state })
  try {
    const page = await context.newPage()
    const origin = new URL(baseURL).origin
    await context.route(/^https?:/, (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    await page.addInitScript(observeScreen, user)

    const records = []
    let phase = "open"
    page.on("request", (request) => {
      const url = new URL(request.url())
      if (url.origin === origin && url.pathname.startsWith("/api/")) {
        records.push({ phase, path: url.pathname, method: request.method(), request })
      }
    })

    await page.goto("/employer/search", { waitUntil: "commit" })
    const field = page.getByPlaceholder(/Enter keywords like/)
    await field.waitFor()
    await page.waitForTimeout(1000)

    phase = "search"
    await field.fill(query)
    await page.getByRole("button", { name: "Search candidates", exact: true }).last().click()
    const profile = page.getByRole("button", { name: "View Profile", exact: true }).first()
    await profile.waitFor()

    phase = "profile"
    await Promise.all([
      page.waitForResponse((r) => /\/api\/candidates\/[^/?]+$/.test(r.url()) && r.ok()),
      profile.click(),
    ])
    await page.waitForTimeout(300)

    phase = "return"
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
    await page.waitForTimeout(1000)

    const phases = {
      open: { requests: 0, bytes: 0, paths: [] },
      search: { requests: 0, bytes: 0, paths: [] },
      profile: { requests: 0, bytes: 0, paths: [] },
      return: { requests: 0, bytes: 0, paths: [] },
    }
    const eagerOpenFetches = []

    for (const { phase: label, path, method, request } of records) {
      const bucket = phases[label]
      bucket.requests++
      bucket.paths.push(`${method} ${path}`)
      if (label === "open" && method === "GET" && FORBIDDEN_OPEN_PATHS.has(path)) {
        eagerOpenFetches.push(`${method} ${path}`)
      }
      if (request.resourceType() === "eventsource") continue
      const response = await request.response()
      if (!response?.ok()) {
        throw new Error(`Failed benchmark request (${method} ${path} -> HTTP ${response?.status()})`)
      }
      await response.finished()
      bucket.bytes += (await request.sizes()).responseBodySize
    }

    const totalRequests =
      phases.open.requests + phases.search.requests + phases.profile.requests + phases.return.requests
    const totalBytes =
      phases.open.bytes + phases.search.bytes + phases.profile.bytes + phases.return.bytes

    const timings = await page.evaluate(() => {
      const { form, submit, firstCard } = window.employerSearchTiming
      return {
        formMs: Number.isFinite(form) ? Math.round(form) : null,
        resultsMs: Number.isFinite(firstCard) && Number.isFinite(submit) ? Math.round(firstCard - submit) : null,
      }
    })

    const violations = []
    if (budgets.forbidEagerList && eagerOpenFetches.length > 0) {
      violations.push(`Eager list/search fetch before searching: ${eagerOpenFetches.join(", ")}`)
    }
    if (phases.open.requests > budgets.openRequests) {
      violations.push(`open requests ${phases.open.requests} > budget ${budgets.openRequests}`)
    }
    if (phases.search.requests > budgets.searchRequests) {
      violations.push(`search requests ${phases.search.requests} > budget ${budgets.searchRequests}`)
    }
    if (phases.profile.requests > budgets.profileRequests) {
      violations.push(`profile requests ${phases.profile.requests} > budget ${budgets.profileRequests}`)
    }
    if (phases.return.requests > budgets.returnRequests) {
      violations.push(`return requests ${phases.return.requests} > budget ${budgets.returnRequests}`)
    }
    if (totalRequests > budgets.totalRequests) {
      violations.push(`total requests ${totalRequests} > budget ${budgets.totalRequests}`)
    }
    if (totalBytes > budgets.totalBytes) {
      violations.push(`total bytes ${totalBytes} > budget ${budgets.totalBytes}`)
    }

    return { timings, phases, totalRequests, totalBytes, eagerOpenFetches, violations }
  } finally {
    await context.close()
  }
}

const browser = await chromium.launch()
try {
  const login = await browser.newContext({ baseURL })
  const response = await login.request.post("/api/auth/login", { data: { email, password } })
  if (!response.ok()) throw new Error(`Login failed (HTTP ${response.status()})`)
  const { user } = await response.json()
  const state = await login.storageState()
  await login.close()

  // Warm server and database caches before recording assertions.
  await measure(browser, state, user)

  const runs = []
  for (let i = 0; i < measuredRuns; i++) {
    runs.push(await measure(browser, state, user))
  }

  const allViolations = runs.flatMap((run, index) =>
    run.violations.map((message) => `run ${index + 1}: ${message}`),
  )
  const report = {
    ok: allViolations.length === 0,
    baseURL,
    query,
    budgets,
    runs,
    violations: allViolations,
  }

  if (jsonOnly) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log(`Employer Search Benchmark Regression Check (${baseURL}, query="${query}")`)
    console.log(
      `Budgets: total<=${budgets.totalRequests} req (open<=${budgets.openRequests}, search<=${budgets.searchRequests}, profile<=${budgets.profileRequests}, return<=${budgets.returnRequests}), bytes<=${budgets.totalBytes}, forbidEagerList=${budgets.forbidEagerList}`,
    )
    runs.forEach((run, index) => {
      const p = run.phases
      const status = run.violations.length === 0 ? "PASS" : "FAIL"
      console.log(
        `  [${status}] run ${index + 1}: ${run.totalRequests} req (${p.open.requests}/${p.search.requests}/${p.profile.requests}/${p.return.requests}), ${run.totalBytes} B, form=${run.timings.formMs}ms, results=${run.timings.resultsMs}ms`,
      )
      for (const v of run.violations) {
        console.error(`    - ${v}`)
      }
    })
    if (allViolations.length === 0) {
      console.log("PASS: all measured runs stayed within request-count and byte budgets.")
    } else {
      console.error(`FAIL: ${allViolations.length} budget violation(s) detected.`)
    }
  }

  if (allViolations.length > 0) process.exitCode = 1
} finally {
  await browser.close()
}

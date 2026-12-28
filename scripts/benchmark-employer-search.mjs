import { chromium } from "@playwright/test"

const baseURL = process.env.BENCH_URL || "http://localhost:8443"
const query = process.env.BENCH_QUERY || "Java"
const email = process.env.BENCH_EMAIL
const password = process.env.BENCH_PASSWORD
if (!email || !password) throw new Error("Set BENCH_EMAIL and BENCH_PASSWORD to an employer account.")

// Measure DOM readiness in the browser, independently of Playwright polling.
function observeScreen(user) {
  localStorage.setItem("tn-auth-user", JSON.stringify(user))
  const times = window.employerSearchTiming = {}
  const mark = () => {
    if (!times.form && document.querySelector('input[placeholder^="Enter keywords like"]')) {
      times.form = performance.now()
    }
    if (times.submit && !times.firstCard && [...document.querySelectorAll("button")].some(
      button => button.textContent.trim() === "View Profile" && button.offsetWidth,
    )) times.firstCard = performance.now()
  }
  new MutationObserver(mark).observe(document, { childList: true, subtree: true })
  document.addEventListener("click", event => {
    if (event.target.closest("button")?.textContent.trim() === "Search candidates") times.submit = performance.now()
  }, true)
}

async function measure(browser, state, user) {
  const context = await browser.newContext({ baseURL, storageState: state })
  try {
    const page = await context.newPage()
    const origin = new URL(baseURL).origin
    // Exclude variable third-party font and image timings from this local comparison.
    await context.route(/^https?:/, route => new URL(route.request().url()).origin === origin
      ? route.continue() : route.abort())
    await page.addInitScript(observeScreen, user)
    const records = []
    let phase = "open"
    page.on("request", request => {
      const url = new URL(request.url())
      if (url.origin === origin && url.pathname.startsWith("/api/")) records.push({ phase, request })
    })
    await page.goto("/employer/search", { waitUntil: "commit" })
    const field = page.getByPlaceholder(/Enter keywords like/)
    await field.waitFor()
    // Let deferred requests start before advancing the scenario.
    await page.waitForTimeout(1000)
    phase = "search"
    await field.fill(query)
    await page.getByRole("button", { name: "Search candidates", exact: true }).last().click()
    const profile = page.getByRole("button", { name: "View Profile", exact: true }).first()
    await profile.waitFor()
    phase = "profile"
    await Promise.all([
      page.waitForResponse(r => /\/api\/candidates\/[^/?]+$/.test(r.url()) && r.ok()),
      profile.click(),
    ])
    await page.waitForTimeout(300)
    phase = "return"
    // Trigger the same visible-tab handler without depending on headless OS focus.
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")))
    await page.waitForTimeout(1000)
    const stats = {}
    for (const { phase: label, request } of records) {
      const phaseStats = stats[label] ??= { requests: 0, bytes: 0 }
      phaseStats.requests++
      if (request.resourceType() === "eventsource") continue
      const response = await request.response()
      if (!response?.ok()) throw new Error(`Failed benchmark request (${response?.status()})`)
      await response.finished()
      phaseStats.bytes += (await request.sizes()).responseBodySize
    }
    const timings = await page.evaluate(() => {
      const { form, submit, firstCard } = window.employerSearchTiming
      return { formMs: Math.round(form), resultsMs: Math.round(firstCard - submit) }
    })
    return { ...timings, ...stats, return: stats.return ?? { requests: 0, bytes: 0 } }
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
  await measure(browser, state, user) // Warm server and database caches.
  const runs = []
  for (let i = 0; i < 3; i++) runs.push(await measure(browser, state, user))
  console.log(JSON.stringify(runs, null, 2))
} finally {
  await browser.close()
}

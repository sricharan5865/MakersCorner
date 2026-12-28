// Engineering — Quality & release checks (MC-292, MC-294, MC-296, MC-297, MC-298, MC-300).

// ---------------------------------------------------------------------------
// MC-292: Benchmark employer search across empty, fresh, and expired caches
// ---------------------------------------------------------------------------

export type CacheBenchScenario = "empty" | "fresh" | "expired";

export interface CacheBenchEntry {
  scenario: CacheBenchScenario;
  networkRequests: number;
  cacheHit: boolean;
  durationMs: number;
}

export async function benchmarkSearchCacheStates(
  runners: Record<
    CacheBenchScenario,
    () => Promise<{ networkRequests: number; cacheHit: boolean }>
  >,
): Promise<CacheBenchEntry[]> {
  const scenarios: CacheBenchScenario[] = ["empty", "fresh", "expired"];
  const results: CacheBenchEntry[] = [];
  for (const scenario of scenarios) {
    const start = Date.now();
    const outcome = await runners[scenario]();
    results.push({
      scenario,
      networkRequests: outcome.networkRequests,
      cacheHit: outcome.cacheHit,
      durationMs: Math.max(0, Date.now() - start),
    });
  }
  return results;
}

// ---------------------------------------------------------------------------
// MC-294: Reject stale overlapping responses & responses after route close
// ---------------------------------------------------------------------------

export class RequestSequenceGuard {
  private latestSeq = 0;
  private routeOpen = true;

  nextRequestToken(): number {
    this.latestSeq += 1;
    return this.latestSeq;
  }

  closeRoute(): void {
    this.routeOpen = false;
  }

  reopenRoute(): void {
    this.routeOpen = true;
  }

  shouldApply(token: number): boolean {
    return this.routeOpen && token === this.latestSeq;
  }
}

// ---------------------------------------------------------------------------
// MC-296: Verify keyboard and button search submission parity
// ---------------------------------------------------------------------------

export interface SearchSubmissionOutcome {
  orderedIds: string[];
  totalCount: number;
  accessibleStatus: string;
}

export interface SearchSubmissionParityReport {
  matches: boolean;
  differences: string[];
}

export function compareSearchSubmissionParity(
  keyboardResult: SearchSubmissionOutcome,
  buttonResult: SearchSubmissionOutcome,
): SearchSubmissionParityReport {
  const differences: string[] = [];
  if (keyboardResult.totalCount !== buttonResult.totalCount) {
    differences.push(
      `totalCount mismatch: keyboard=${keyboardResult.totalCount}, button=${buttonResult.totalCount}`,
    );
  }
  if (keyboardResult.orderedIds.join(",") !== buttonResult.orderedIds.join(",")) {
    differences.push("orderedIds mismatch between keyboard and button submissions");
  }
  if (keyboardResult.accessibleStatus !== buttonResult.accessibleStatus) {
    differences.push(
      `accessibleStatus mismatch: keyboard="${keyboardResult.accessibleStatus}", button="${buttonResult.accessibleStatus}"`,
    );
  }
  return { matches: differences.length === 0, differences };
}

// ---------------------------------------------------------------------------
// MC-297: Compare API payload sizes for CV cards vs full profile drawer
// ---------------------------------------------------------------------------

export interface PayloadSizeBudgetResult {
  label: string;
  baselineBytes: number;
  candidateBytes: number;
  deltaBytes: number;
  deltaPct: number;
  regressed: boolean;
}

export function measureJsonBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value), "utf8");
}

export function comparePayloadBodySizes(params: {
  label: string;
  baselineBytes: number;
  candidateBytes: number;
  maxRegressionBytes?: number;
  maxRegressionPct?: number;
}): PayloadSizeBudgetResult {
  const deltaBytes = params.candidateBytes - params.baselineBytes;
  const deltaPct =
    params.baselineBytes > 0
      ? Number(((deltaBytes / params.baselineBytes) * 100).toFixed(1))
      : 0;
  const maxBytes = params.maxRegressionBytes ?? 512;
  const maxPct = params.maxRegressionPct ?? 15;
  const regressed = deltaBytes > maxBytes || deltaPct > maxPct;
  return {
    label: params.label,
    baselineBytes: params.baselineBytes,
    candidateBytes: params.candidateBytes,
    deltaBytes,
    deltaPct,
    regressed,
  };
}

// ---------------------------------------------------------------------------
// MC-298: Verify production bundle paths under root and deployment subpath
// ---------------------------------------------------------------------------

export interface SubpathCheckResult {
  basePath: string;
  directRoute: string;
  allScriptsUnderBase: boolean;
  homeHrefMatchesBase: boolean;
  invalidScripts: string[];
  passed: boolean;
}

function normalizeBasePath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === "/") return "/";
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeading.endsWith("/") ? withLeading : `${withLeading}/`;
}

export function verifyDeploymentSubpathUrls(params: {
  basePath: string;
  directRoute: string;
  scriptSrcs: string[];
  homeHref: string;
}): SubpathCheckResult {
  const basePath = normalizeBasePath(params.basePath);
  const invalidScripts = params.scriptSrcs.filter((src) => !src.startsWith(basePath));
  const normalizedHome = normalizeBasePath(params.homeHref);
  const homeHrefMatchesBase = normalizedHome === basePath;
  const allScriptsUnderBase = invalidScripts.length === 0;
  return {
    basePath,
    directRoute: params.directRoute,
    allScriptsUnderBase,
    homeHrefMatchesBase,
    invalidScripts,
    passed: allScriptsUnderBase && homeHrefMatchesBase,
  };
}

// ---------------------------------------------------------------------------
// MC-300: Report slowest browser check per portal with retry/flakiness history
// ---------------------------------------------------------------------------

export interface BrowserCheckAttempt {
  passed: boolean;
  durationMs: number;
}

export interface BrowserCheckRun {
  portal: string;
  testName: string;
  attempts: BrowserCheckAttempt[];
}

export interface PortalSlowestCheckReport {
  portal: string;
  testName: string;
  maxDurationMs: number;
  retryCount: number;
  flaky: boolean;
  finalPassed: boolean;
  attempts: BrowserCheckAttempt[];
}

export function summarizeSlowestBrowserChecks(
  runs: BrowserCheckRun[],
): PortalSlowestCheckReport[] {
  const byPortal = new Map<string, PortalSlowestCheckReport>();

  for (const run of runs) {
    if (run.attempts.length === 0) continue;
    const maxDurationMs = Math.max(...run.attempts.map((a) => a.durationMs));
    const retryCount = Math.max(0, run.attempts.length - 1);
    const finalPassed = run.attempts[run.attempts.length - 1].passed;
    const hadFailure = run.attempts.some((a) => !a.passed);
    const flaky = hadFailure && finalPassed;

    const existing = byPortal.get(run.portal);
    if (!existing || maxDurationMs > existing.maxDurationMs) {
      byPortal.set(run.portal, {
        portal: run.portal,
        testName: run.testName,
        maxDurationMs,
        retryCount,
        flaky,
        finalPassed,
        attempts: run.attempts.map((a) => ({ ...a })),
      });
    }
  }

  return Array.from(byPortal.values());
}

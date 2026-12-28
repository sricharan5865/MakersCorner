/**
 * Lightweight in-process circuit breaker for external search services
 * (OpenSearch, Qdrant). Trips after `failureThreshold` consecutive failures
 * and short-circuits requests for `cooldownMs` so search falls back immediately
 * to PostgreSQL instead of stalling every request on a network timeout.
 */

export type CircuitState = "closed" | "open" | "half-open";

export interface CircuitBreakerSnapshot {
  name: string;
  state: CircuitState;
  consecutiveFailures: number;
  lastFailureAt: string | null;
  lastError: string | null;
  openUntil: string | null;
}

export class CircuitBreaker {
  private readonly name: string;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly probeTimeoutMs: number;
  private state: CircuitState = "closed";
  private probeInFlight = false;
  private probeStartedAtMs = 0;
  private consecutiveFailures = 0;
  private openUntilMs = 0;
  private lastFailureAt: string | null = null;
  private lastError: string | null = null;

  constructor(
    name: string,
    opts: { failureThreshold?: number; cooldownMs?: number; probeTimeoutMs?: number } = {},
  ) {
    this.name = name;
    this.failureThreshold = Math.max(1, opts.failureThreshold ?? 3);
    this.cooldownMs = Math.max(1_000, opts.cooldownMs ?? 30_000);
    this.probeTimeoutMs = Math.max(1_000, opts.probeTimeoutMs ?? 15_000);
  }

  canAttempt(nowMs = Date.now()): boolean {
    if (this.state === "closed") return true;
    if (this.state === "open") {
      if (nowMs >= this.openUntilMs) {
        this.state = "half-open";
        this.probeInFlight = true;
        this.probeStartedAtMs = nowMs;
        return true;
      }
      return false;
    }
    // half-open allows a single in-flight probe (prevents thundering herd),
    // with a lease timeout so a leaked probe cannot wedge the breaker forever.
    if (this.probeInFlight && nowMs - this.probeStartedAtMs < this.probeTimeoutMs) {
      return false;
    }
    this.probeInFlight = true;
    this.probeStartedAtMs = nowMs;
    return true;
  }

  recordSuccess(): void {
    this.state = "closed";
    this.probeInFlight = false;
    this.probeStartedAtMs = 0;
    this.consecutiveFailures = 0;
    this.openUntilMs = 0;
  }

  recordFailure(error?: string, nowMs = Date.now()): void {
    this.probeInFlight = false;
    this.probeStartedAtMs = 0;
    this.consecutiveFailures += 1;
    this.lastFailureAt = new Date(nowMs).toISOString();
    if (error) this.lastError = error.slice(0, 300);

    if (this.state === "half-open" || this.consecutiveFailures >= this.failureThreshold) {
      this.state = "open";
      this.openUntilMs = nowMs + this.cooldownMs;
    }
  }

  /** Releases a half-open probe lock after a non-availability error (e.g. HTTP 4xx). */
  releaseProbe(): void {
    this.probeInFlight = false;
    this.probeStartedAtMs = 0;
  }

  reset(): void {
    this.state = "closed";
    this.probeInFlight = false;
    this.probeStartedAtMs = 0;
    this.consecutiveFailures = 0;
    this.openUntilMs = 0;
    this.lastFailureAt = null;
    this.lastError = null;
  }

  snapshot(nowMs = Date.now()): CircuitBreakerSnapshot {
    const effectiveState: CircuitState =
      this.state === "open" && nowMs >= this.openUntilMs ? "half-open" : this.state;
    return {
      name: this.name,
      state: effectiveState,
      consecutiveFailures: this.consecutiveFailures,
      lastFailureAt: this.lastFailureAt,
      lastError: this.lastError,
      openUntil: this.openUntilMs > 0 ? new Date(this.openUntilMs).toISOString() : null,
    };
  }
}

// Engineering — Portal performance guards (MC-273, MC-274, MC-276, MC-277, MC-279, MC-280).

// ---------------------------------------------------------------------------
// MC-273: Combine bursts of application events into one refresh per resource
// ---------------------------------------------------------------------------

export class EventBurstCoalescer {
  private readonly pending = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onFlush: (flushed: Map<string, number>) => void,
    private readonly windowMs = 150,
  ) {}

  push(resourceKey: string): void {
    this.pending.set(resourceKey, (this.pending.get(resourceKey) ?? 0) + 1);
    if (!this.timer) {
      this.timer = setTimeout(() => {
        this.flushNow();
      }, this.windowMs);
    }
  }

  flushNow(): Map<string, number> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const snapshot = new Map(this.pending);
    this.pending.clear();
    if (snapshot.size > 0) {
      this.onFlush(snapshot);
    }
    return snapshot;
  }
}

// ---------------------------------------------------------------------------
// MC-274: Share one live notification subscription across tabs per account
// ---------------------------------------------------------------------------

export interface UpstreamStreamHandle {
  close: () => void;
}

export class AccountStreamCoordinator<T = unknown> {
  private readonly streams = new Map<
    string,
    {
      handle: UpstreamStreamHandle;
      subscribers: Set<(payload: T) => void>;
    }
  >();

  subscribe(
    accountKey: string,
    openStream: (emit: (payload: T) => void) => UpstreamStreamHandle,
    listener: (payload: T) => void,
  ): () => void {
    let entry = this.streams.get(accountKey);
    if (!entry) {
      const subscribers = new Set<(payload: T) => void>();
      const handle = openStream((payload: T) => {
        for (const sub of subscribers) {
          sub(payload);
        }
      });
      entry = { handle, subscribers };
      this.streams.set(accountKey, entry);
    }
    entry.subscribers.add(listener);

    return () => {
      const current = this.streams.get(accountKey);
      if (!current) return;
      current.subscribers.delete(listener);
      if (current.subscribers.size === 0) {
        current.handle.close();
        this.streams.delete(accountKey);
      }
    };
  }

  getActiveStreamCount(): number {
    return this.streams.size;
  }

  getSubscriberCount(accountKey: string): number {
    return this.streams.get(accountKey)?.subscribers.size ?? 0;
  }
}

// ---------------------------------------------------------------------------
// MC-276: Reuse job options across employer route transitions (30s TTL)
// ---------------------------------------------------------------------------

export class ScopedTtlCache<T> {
  private readonly entries = new Map<string, { value: T; expiresAt: number }>();
  private hits = 0;
  private misses = 0;

  constructor(private readonly ttlMs = 30_000) {}

  async getOrLoad(key: string, loader: () => Promise<T>, nowMs = Date.now()): Promise<T> {
    const cached = this.entries.get(key);
    if (cached && cached.expiresAt > nowMs) {
      this.hits += 1;
      return cached.value;
    }
    this.misses += 1;
    const value = await loader();
    this.entries.set(key, { value, expiresAt: nowMs + this.ttlMs });
    return value;
  }

  getStats(): { hits: number; misses: number; size: number } {
    return { hits: this.hits, misses: this.misses, size: this.entries.size };
  }

  clear(): void {
    this.entries.clear();
  }
}

// ---------------------------------------------------------------------------
// MC-277: Cached dashboard refresh failure preserves counters + age + retry
// ---------------------------------------------------------------------------

export interface CachedDashboardRefreshResult<T> {
  data: T | null;
  stale: boolean;
  canRetry: boolean;
  lastUpdatedAt: string | null;
  ageMs: number | null;
  lastUpdatedLabel: string | null;
  error: string | null;
}

function formatAgeText(ageMs: number): string {
  const sec = Math.max(0, Math.floor(ageMs / 1000));
  if (sec < 60) return `Last updated ${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `Last updated ${min}m ago`;
  const hrs = Math.floor(min / 60);
  return `Last updated ${hrs}h ago`;
}

export async function resolveCachedDashboardRefresh<T>(params: {
  cachedData: T | null;
  cachedAt: string | number | Date | null;
  fetchFresh: () => Promise<T>;
  nowMs?: number;
}): Promise<CachedDashboardRefreshResult<T>> {
  const nowMs = params.nowMs ?? Date.now();
  try {
    const fresh = await params.fetchFresh();
    return {
      data: fresh,
      stale: false,
      canRetry: false,
      lastUpdatedAt: new Date(nowMs).toISOString(),
      ageMs: 0,
      lastUpdatedLabel: "Last updated just now",
      error: null,
    };
  } catch (err) {
    const cachedMs = params.cachedAt ? new Date(params.cachedAt).getTime() : NaN;
    const hasAge = Number.isFinite(cachedMs);
    const ageMs = hasAge ? Math.max(0, nowMs - cachedMs) : null;
    return {
      data: params.cachedData,
      stale: params.cachedData !== null,
      canRetry: true,
      lastUpdatedAt: hasAge ? new Date(cachedMs).toISOString() : null,
      ageMs,
      lastUpdatedLabel: ageMs !== null ? formatAgeText(ageMs) : null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

// ---------------------------------------------------------------------------
// MC-279: Split application state from profile state to avoid extra rerenders
// ---------------------------------------------------------------------------

export class PortalStateSliceController<A, P> {
  private applicationState: A;
  private profileState: P;
  private readonly appListeners = new Set<(state: A) => void>();
  private readonly profileListeners = new Set<(state: P) => void>();

  constructor(initialApplication: A, initialProfile: P) {
    this.applicationState = initialApplication;
    this.profileState = initialProfile;
  }

  getApplication(): A {
    return this.applicationState;
  }

  getProfile(): P {
    return this.profileState;
  }

  subscribeApplication(listener: (state: A) => void): () => void {
    this.appListeners.add(listener);
    return () => {
      this.appListeners.delete(listener);
    };
  }

  subscribeProfile(listener: (state: P) => void): () => void {
    this.profileListeners.add(listener);
    return () => {
      this.profileListeners.delete(listener);
    };
  }

  updateApplication(next: A): void {
    this.applicationState = next;
    for (const listener of this.appListeners) {
      listener(next);
    }
  }

  updateProfile(next: P): void {
    this.profileState = next;
    for (const listener of this.profileListeners) {
      listener(next);
    }
  }
}

// ---------------------------------------------------------------------------
// MC-280: Minimal per-user folder membership delta independent of profile data
// ---------------------------------------------------------------------------

export interface FolderMembershipDelta {
  userId: string;
  candidateId: string;
  folderId: string;
  action: "ADD" | "REMOVE";
  updatedAt: string;
}

export function buildFolderMembershipPatch(params: {
  userId: string;
  candidateId: string;
  folderId: string;
  action: "ADD" | "REMOVE";
  nowIso?: string;
}): FolderMembershipDelta {
  return {
    userId: params.userId,
    candidateId: params.candidateId,
    folderId: params.folderId,
    action: params.action,
    updatedAt: params.nowIso ?? new Date().toISOString(),
  };
}

export function applyFolderMembershipPatch(
  existingMemberships: Record<string, string[]>,
  patch: FolderMembershipDelta,
): Record<string, string[]> {
  const next: Record<string, string[]> = { ...existingMemberships };
  const currentSet = new Set(next[patch.folderId] ?? []);
  if (patch.action === "ADD") {
    currentSet.add(patch.candidateId);
  } else {
    currentSet.delete(patch.candidateId);
  }
  next[patch.folderId] = Array.from(currentSet);
  return next;
}

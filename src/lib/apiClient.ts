import { getToken } from "./authToken"

export interface ApiClientResult<T> {
  ok: boolean
  data: T | null
  error: string | null
  status: number
  aborted?: boolean
  timedOut?: boolean
}

/**
 * Drop-in wrapper around `fetch` that enforces a timeout via AbortController
 * while still honoring any caller-provided `init.signal`.
 */
export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = 20_000,
): Promise<Response> {
  const controller = new AbortController()
  const callerSignal = init.signal
  const onCallerAbort = () => controller.abort(callerSignal?.reason)
  if (callerSignal) {
    if (callerSignal.aborted) {
      controller.abort(callerSignal.reason)
    } else {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true })
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    return await fetch(input, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    callerSignal?.removeEventListener("abort", onCallerAbort)
  }
}

export interface ApiClientOptions extends Omit<RequestInit, "body"> {
  body?: unknown
  timeoutMs?: number
  /** Retries transient 502/503/504 responses for idempotent GET requests (default: 1). */
  retries?: number
}

const TRANSIENT_STATUSES = new Set([502, 503, 504])
const JSON_CONTENT_TYPE_RE = /\b(?:application\/(?:[\w.+-]+\+)?json|text\/json)\b/i

function delayWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const onAbort = () => {
      clearTimeout(t)
      resolve()
    }
    const t = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort)
      resolve()
    }, ms)
    signal?.addEventListener("abort", onAbort, { once: true })
  })
}

/**
 * Centralized typed API client for MakersCorner.
 * - Always sends httpOnly session cookies (`credentials: "include"`).
 * - Attaches in-memory Bearer token when available.
 * - Enforces request timeouts via AbortController and honors caller `signal`.
 * - Retries transient 5xx responses once for GET requests only.
 */
export async function apiClient<T>(
  url: string,
  options: ApiClientOptions = {},
): Promise<ApiClientResult<T>> {
  const {
    body,
    timeoutMs = 15_000,
    retries,
    headers: rawHeaders,
    signal: callerSignal,
    method = "GET",
    ...rest
  } = options

  const upperMethod = method.toUpperCase()
  const maxRetries = retries ?? (upperMethod === "GET" ? 1 : 0)

  const headers = new Headers(rawHeaders)
  const token = getToken()
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`)
  }

  let encodedBody: BodyInit | undefined
  if (body instanceof FormData || body instanceof Blob) {
    encodedBody = body
  } else if (typeof body === "string") {
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json")
    }
    encodedBody = body
  } else if (body !== undefined) {
    if (!headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json")
    }
    encodedBody = JSON.stringify(body)
  }

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (callerSignal?.aborted) {
      return {
        ok: false,
        data: null,
        error: "Request cancelled",
        status: 0,
        aborted: true,
      }
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const onCallerAbort = () => controller.abort()
    callerSignal?.addEventListener("abort", onCallerAbort, { once: true })

    try {
      const res = await fetch(url, {
        ...rest,
        method: upperMethod,
        credentials: "include",
        headers,
        body: encodedBody,
        signal: controller.signal,
      })

      if (TRANSIENT_STATUSES.has(res.status) && attempt < maxRetries) {
        void res.body?.cancel()
        await delayWithAbort(250 * (attempt + 1), callerSignal ?? undefined)
        continue
      }

      const contentType = res.headers.get("content-type") || ""
      const isJson = JSON_CONTENT_TYPE_RE.test(contentType)
      let payload: unknown = null
      if (isJson) {
        try {
          payload = await res.json()
        } catch {
          return {
            ok: false,
            data: null,
            error: "Invalid JSON response",
            status: res.status,
          }
        }
      }

      if (!res.ok) {
        const message =
          payload && typeof payload === "object" && "error" in payload && typeof (payload as { error: unknown }).error === "string"
            ? (payload as { error: string }).error
            : `Request failed (${res.status})`
        return { ok: false, data: null, error: message, status: res.status }
      }

      return { ok: true, data: payload as T, error: null, status: res.status }
    } catch (err) {
      if ((err instanceof DOMException || err instanceof Error) && err.name === "AbortError") {
        const callerAborted = Boolean(callerSignal?.aborted)
        return {
          ok: false,
          data: null,
          error: callerAborted ? "Request cancelled" : "Request timed out",
          status: 0,
          aborted: callerAborted,
          timedOut: !callerAborted,
        }
      }
      if (attempt < maxRetries) {
        await delayWithAbort(250 * (attempt + 1), callerSignal ?? undefined)
        continue
      }
      return {
        ok: false,
        data: null,
        error: err instanceof Error ? err.message : "Network error",
        status: 0,
      }
    } finally {
      clearTimeout(timer)
      callerSignal?.removeEventListener("abort", onCallerAbort)
    }
  }

  return { ok: false, data: null, error: "Request failed", status: 0 }
}

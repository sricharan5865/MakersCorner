import { getToken } from "./authToken"

export interface ApiClientResult<T> {
  ok: boolean
  data: T | null
  error: string | null
  status: number
  aborted?: boolean
}

export interface ApiClientOptions extends Omit<RequestInit, "body"> {
  body?: unknown
  timeoutMs?: number
  /** Retries transient 502/503/504 responses for idempotent GET requests (default: 1). */
  retries?: number
}

const TRANSIENT_STATUSES = new Set([502, 503, 504])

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
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, 250 * (attempt + 1))
          callerSignal?.addEventListener("abort", () => {
            clearTimeout(t)
            resolve()
          }, { once: true })
        })
        continue
      }

      const contentType = res.headers.get("content-type") || ""
      const isJson = contentType.includes("application/json")
      const payload = isJson ? ((await res.json().catch(() => null)) as unknown) : null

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
        return {
          ok: false,
          data: null,
          error: callerSignal?.aborted ? "Request cancelled" : "Request timed out",
          status: 0,
          aborted: true,
        }
      }
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)))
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

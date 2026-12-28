import { fetchWithTimeout } from "./apiClient"
import { getToken } from "./authToken"

export type SearchSettings = { query: string; location: string; filters: string[]; sort: string }
export type SavedSearch = SearchSettings & { id: string; name: string }
export type ExternalApplication = {
  id: string; company: string; role: string; url: string; stage: string; appliedAt: string
}

export async function candidateWorkspaceRequest<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const token = getToken()
  const res = await fetchWithTimeout(`/api/candidate-workspace/${path}`, {
    method, credentials: "include",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const isJson = (res.headers.get("content-type") || "").includes("application/json")
  const data = isJson
    ? ((await res.json().catch(() => null)) as (T & { error?: string }) | null)
    : null
  if (!res.ok) throw new Error(data?.error || `Unable to update your workspace (HTTP ${res.status}).`)
  return (data ?? {}) as T
}

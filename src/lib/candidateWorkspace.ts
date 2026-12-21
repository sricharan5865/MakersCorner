import { getToken } from "./authToken"

export type SearchSettings = { query: string; location: string; filters: string[]; sort: string }
export type SavedSearch = SearchSettings & { id: string; name: string }
export type ExternalApplication = {
  id: string; company: string; role: string; url: string; stage: string; appliedAt: string
}

export async function candidateWorkspaceRequest<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const token = getToken()
  const res = await fetch(`/api/candidate-workspace/${path}`, {
    method, credentials: "include",
    headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const data = await res.json() as T & { error?: string }
  if (!res.ok) throw new Error(data.error || "Unable to update your workspace.")
  return data
}

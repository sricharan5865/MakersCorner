import { useEffect, useRef } from "react"

export const PORTAL_FRESH_MS = 30_000
export type ListResource = "jobs" | "applications" | "candidates" | "profile" | "resumes"
export type PortalResource = ListResource | "dashboard" | "calendar" | "search"

const changes: Record<string, PortalResource[]> = {
  APPLICATION: ["jobs", "applications", "candidates", "dashboard", "search"],
  INTERVIEW: ["calendar", "dashboard"],
  OFFER: ["applications", "candidates", "dashboard", "search"],
  JOB: ["jobs", "dashboard"],
  JOB_ALERT: ["jobs"],
  PROFILE: ["profile", "candidates", "dashboard", "search"],
  RESUME: ["resumes", "profile", "candidates", "search"],
}

export function notifyPortalChange(category: string) {
  window.dispatchEvent(new CustomEvent("portal-data-changed", { detail: category }))
}

export function affectsResource(event: Event, resource: PortalResource) {
  const category = (event as CustomEvent<string>).detail
  return !category || category === "refresh" || changes[category]?.includes(resource) === true
}

// The provider owns the data across route transitions. Inactive resources only
// lose their freshness stamp on a change; they fetch on the next subscription.
export function usePortalResource(
  name: PortalResource,
  active: boolean,
  load: (signal: AbortSignal) => Promise<boolean>,
) {
  const loader = useRef(load)
  loader.current = load
  const freshUntil = useRef(0)
  useEffect(() => {
    let controller: AbortController | undefined
    const refresh = () => {
      if (!active || controller || Date.now() < freshUntil.current) return
      const request = new AbortController()
      controller = request
      void loader.current(request.signal).then(ok => {
        if (!request.signal.aborted && ok) freshUntil.current = Date.now() + PORTAL_FRESH_MS
      }).catch((err: unknown) => {
        if (!request.signal.aborted) {
          console.warn(`[portalResources] Failed to refresh "${name}":`, err)
        }
      }).finally(() => {
        if (controller === request) controller = undefined
      })
    }
    const invalidate = (event: Event) => {
      if (!affectsResource(event, name)) return
      freshUntil.current = 0
      controller?.abort()
      controller = undefined
      if (document.visibilityState === "visible") refresh()
    }
    const visible = () => { if (document.visibilityState === "visible") refresh() }
    refresh()
    document.addEventListener("visibilitychange", visible)
    window.addEventListener("portal-data-changed", invalidate)
    return () => {
      controller?.abort()
      document.removeEventListener("visibilitychange", visible)
      window.removeEventListener("portal-data-changed", invalidate)
    }
  }, [active, name])
}

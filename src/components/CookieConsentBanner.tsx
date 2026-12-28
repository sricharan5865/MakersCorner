import { useEffect, useState } from "react"

const STORAGE_KEY = "tn-cookie-consent-v1"
const OPEN_EVENT = "tn-open-cookie-consent"

export function openCookieConsentBanner(): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent(OPEN_EVENT))
}

export type CookieConsentState = {
  essential: true
  analytics: boolean
  updatedAt: string
}

export function readCookieConsent(): CookieConsentState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<CookieConsentState>
    if (typeof parsed.analytics !== "boolean") return null
    return {
      essential: true,
      analytics: parsed.analytics,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : new Date().toISOString(),
    }
  } catch {
    return null
  }
}

export function CookieConsentBanner() {
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const existing = readCookieConsent()
    if (!existing) setVisible(true)
    const handleOpen = () => setVisible(true)
    window.addEventListener(OPEN_EVENT, handleOpen)
    return () => window.removeEventListener(OPEN_EVENT, handleOpen)
  }, [])

  const save = (analytics: boolean) => {
    const record: CookieConsentState = {
      essential: true,
      analytics,
      updatedAt: new Date().toISOString(),
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(record))
      window.dispatchEvent(new CustomEvent("tn-cookie-consent-changed", { detail: record }))
    } catch {
      // Storage unavailable (private mode); dismiss anyway for this session.
    }
    setVisible(false)
  }

  if (!visible) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Cookie and privacy preferences"
      className="fixed bottom-4 left-4 right-4 z-50 mx-auto flex max-w-2xl flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-lg sm:flex-row sm:items-center sm:justify-between"
    >
      <p className="text-xs leading-relaxed text-slate-700">
        We use essential cookies to keep you signed in securely. Optional analytics cookies are only enabled with your consent.
      </p>
      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => save(false)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
        >
          Essential only
        </button>
        <button
          type="button"
          onClick={() => save(true)}
          className="rounded-lg bg-sky-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-sky-800"
        >
          Accept analytics
        </button>
      </div>
    </div>
  )
}

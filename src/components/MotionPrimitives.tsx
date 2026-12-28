import { useEffect, useRef, useState, type ReactNode } from "react"
import { Check, Heart, Loader2, Send } from "lucide-react"

/** #2 Loading shimmer line */
export function SkeletonLine({ className = "h-4 w-full" }: { className?: string }) {
  return <div aria-hidden="true" className={`mc-shimmer ${className}`} />
}

/** #2 Loading shimmer card placeholder */
export function SkeletonCard({ rows = 3 }: { rows?: number }) {
  return (
    <div
      className="card p-5 space-y-3"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Loading"
    >
      <SkeletonLine className="h-5 w-2/5" />
      {Array.from({ length: rows }, (_, n) => n + 1).map((rowNum) => (
        <SkeletonLine key={`skeleton-row-${rowNum}`} className={`h-3.5 ${rowNum === rows ? "w-3/5" : "w-full"}`} />
      ))}
    </div>
  )
}

/** #5 Instant form validation / saved tick */
export function FormTick({ visible, label = "Valid" }: { visible: boolean; label?: string }) {
  if (!visible) return null
  return (
    <span
      className="mc-tick-pop inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-100 text-emerald-700"
      role="img"
      aria-label={label}
    >
      <Check size={12} strokeWidth={3} />
    </span>
  )
}

/** #6 Sliding tab bar with animated active pill */
export function SlidingTabs<T extends string>({
  tabs,
  active,
  onChange,
  className = "",
}: {
  tabs: ReadonlyArray<{ id: T; label: ReactNode }>
  active: T
  onChange: (id: T) => void
  className?: string
}) {
  const activeIdx = Math.max(0, tabs.findIndex((t) => t.id === active))
  return (
    <div
      role="tablist"
      className={`relative inline-grid p-1 rounded-xl bg-slate-100 border border-slate-200 ${className}`}
      style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
    >
      <span
        aria-hidden="true"
        className="absolute top-1 bottom-1 left-1 rounded-lg bg-white shadow-xs transition-transform duration-200 ease-out"
        style={{
          width: `calc((100% - 8px) / ${tabs.length})`,
          transform: `translateX(${activeIdx * 100}%)`,
        }}
      />
      {tabs.map((tab) => {
        const isActive = tab.id === active
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(tab.id)}
            className={`relative z-10 px-3 py-1.5 text-xs font-bold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              isActive ? "text-[#0369A1]" : "text-slate-600 hover:text-slate-900"
            }`}
          >
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}

/** #7 Animated count-up number for KPIs */
export function CountUp({
  value,
  durationMs = 700,
  prefix = "",
  suffix = "",
  className = "",
}: {
  value: number
  durationMs?: number
  prefix?: string
  suffix?: string
  className?: string
}) {
  const [display, setDisplay] = useState(0)
  useEffect(() => {
    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    if (prefersReduced || durationMs <= 0) {
      setDisplay(value)
      return
    }
    const start = performance.now()
    let rafId = 0
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / durationMs)
      const eased = 1 - Math.pow(1 - progress, 3)
      setDisplay(Math.round(value * eased))
      if (progress < 1) rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [value, durationMs])
  return (
    <span className={className}>
      {prefix}
      {display.toLocaleString("en-IN")}
      {suffix}
    </span>
  )
}

/** #8 Smooth scroll-reveal container */
export function ScrollReveal({
  children,
  className = "",
}: {
  children: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { threshold: 0.12 },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={ref} className={`mc-scroll-reveal ${visible ? "is-visible" : ""} ${className}`}>
      {children}
    </div>
  )
}

/** #9 Send-to-Sent morphing action button */
export function SendToSentButton({
  state,
  onClick,
  idleLabel = "Send",
  sentLabel = "Sent",
  className = "",
  disabled,
}: {
  state: "idle" | "sending" | "sent"
  onClick: () => void
  idleLabel?: string
  sentLabel?: string
  className?: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled || state === "sending"}
      onClick={onClick}
      className={`btn ${state === "sent" ? "bg-emerald-600 text-white border-emerald-600" : "btn-primary"} ${className}`}
    >
      {state === "sending" ? (
        <>
          <Loader2 size={14} className="animate-spin" /> Sending...
        </>
      ) : state === "sent" ? (
        <>
          <Check size={14} className="mc-tick-pop" /> {sentLabel}
        </>
      ) : (
        <>
          <Send size={14} /> {idleLabel}
        </>
      )}
    </button>
  )
}

/** #10 Filling heart toggle with pop animation */
export function SaveHeartButton({
  saved,
  onToggle,
  label = "Save",
}: {
  saved: boolean
  onToggle: () => void
  label?: string
}) {
  const [popKey, setPopKey] = useState(0)
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={saved ? `Remove ${label}` : label}
      onClick={() => {
        setPopKey((k) => k + 1)
        onToggle()
      }}
      className={`btn-squeeze inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-xs font-semibold cursor-pointer transition-colors ${
        saved
          ? "bg-rose-50 border-rose-200 text-rose-600"
          : "bg-white border-slate-200 text-slate-600 hover:border-slate-300"
      }`}
    >
      <Heart
        key={popKey}
        size={14}
        className={`${popKey > 0 ? "mc-heart-pop" : ""} ${saved ? "fill-rose-500 text-rose-500" : ""}`}
      />
      <span>{saved ? "Saved" : label}</span>
    </button>
  )
}

/** #4 Sticky bottom action/apply bar */
export function StickyActionBar({
  children,
  className = "",
}: {
  children: ReactNode
  className?: string
}) {
  return (
    <div
      className={`fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-slate-200 px-4 py-3 shadow-lg ${className}`}
    >
      <div className="max-w-6xl mx-auto flex items-center justify-between gap-3">{children}</div>
    </div>
  )
}

/** #2 Full-page route transition skeleton (for Suspense fallbacks) */
export function PageSkeleton() {
  return (
    <div
      className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Loading page"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="space-y-2 w-1/2">
          <SkeletonLine className="h-7 w-2/3" />
          <SkeletonLine className="h-4 w-1/2" />
        </div>
        <SkeletonLine className="h-9 w-28 rounded-lg" />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((n) => (
          <div key={`kpi-skel-${n}`} className="card p-4 space-y-2.5">
            <SkeletonLine className="h-3.5 w-1/2" />
            <SkeletonLine className="h-7 w-2/5" />
            <SkeletonLine className="h-3 w-3/4" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 card p-5 space-y-3">
          <SkeletonLine className="h-5 w-1/3" />
          <SkeletonLine className="h-3.5 w-full" />
          <SkeletonLine className="h-3.5 w-11/12" />
          <SkeletonLine className="h-3.5 w-4/5" />
          <div className="pt-2 space-y-2">
            <SkeletonLine className="h-10 w-full rounded-lg" />
            <SkeletonLine className="h-10 w-full rounded-lg" />
          </div>
        </div>
        <div className="card p-5 space-y-3">
          <SkeletonLine className="h-5 w-1/2" />
          <SkeletonLine className="h-16 w-full rounded-lg" />
          <SkeletonLine className="h-16 w-full rounded-lg" />
        </div>
      </div>
    </div>
  )
}

/** #2 Two-column detail skeleton for public job, career, profile, and apply views */
export function DetailPageSkeleton({ twoColumn = true }: { twoColumn?: boolean }) {
  return (
    <div
      className={twoColumn ? "grid grid-cols-1 lg:grid-cols-3 gap-6" : "space-y-4"}
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Loading details"
    >
      <div className={twoColumn ? "lg:col-span-2 space-y-4" : "space-y-4"}>
        <div className="card p-6 space-y-4">
          <div className="flex items-start gap-4">
            <SkeletonLine className="h-12 w-12 rounded-xl shrink-0" />
            <div className="space-y-2 flex-1">
              <SkeletonLine className="h-6 w-3/4" />
              <SkeletonLine className="h-4 w-1/2" />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <SkeletonLine className="h-6 w-20 rounded-full" />
            <SkeletonLine className="h-6 w-24 rounded-full" />
            <SkeletonLine className="h-6 w-28 rounded-full" />
          </div>
        </div>
        <div className="card p-6 space-y-3">
          <SkeletonLine className="h-5 w-1/3" />
          <SkeletonLine className="h-3.5 w-full" />
          <SkeletonLine className="h-3.5 w-11/12" />
          <SkeletonLine className="h-3.5 w-5/6" />
          <SkeletonLine className="h-3.5 w-full" />
          <SkeletonLine className="h-3.5 w-2/3" />
        </div>
      </div>
      {twoColumn && (
        <div className="space-y-4">
          <div className="card p-5 space-y-3">
            <SkeletonLine className="h-5 w-2/3" />
            <SkeletonLine className="h-10 w-full rounded-lg" />
            <SkeletonLine className="h-10 w-full rounded-lg" />
            <SkeletonLine className="h-3.5 w-4/5" />
          </div>
        </div>
      )}
    </div>
  )
}

/** #2 Dashboard KPI + activity cards skeleton */
export function DashboardSkeleton() {
  return (
    <div
      className="space-y-5"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Loading dashboard"
    >
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {[1, 2, 3, 4].map((n) => (
          <div key={`dash-kpi-${n}`} className="card p-4 space-y-2">
            <SkeletonLine className="h-3.5 w-1/2" />
            <SkeletonLine className="h-7 w-1/3" />
            <SkeletonLine className="h-3 w-3/4" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SkeletonCard rows={4} />
        <SkeletonCard rows={4} />
      </div>
    </div>
  )
}

/** #2 Compact list row skeleton for inboxes, referrals, integrations, approvals, and feeds */
export function ListSkeleton({ rows = 4, showAvatar = true }: { rows?: number; showAvatar?: boolean }) {
  return (
    <div
      className="space-y-3"
      role="status"
      aria-live="polite"
      aria-busy="true"
      aria-label="Loading list"
    >
      {Array.from({ length: rows }, (_, n) => n + 1).map((rowNum) => (
        <div key={`list-skel-${rowNum}`} className="card p-4 flex items-center gap-3">
          {showAvatar && <SkeletonLine className="h-9 w-9 rounded-full shrink-0" />}
          <div className="flex-1 space-y-2 min-w-0">
            <SkeletonLine className="h-4 w-2/5" />
            <SkeletonLine className="h-3 w-3/4" />
          </div>
          <SkeletonLine className="h-6 w-16 rounded-full shrink-0" />
        </div>
      ))}
    </div>
  )
}

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type RefObject,
  type SelectHTMLAttributes,
} from "react"
import { X } from "lucide-react"

export function Button({
  className = "",
  variant = "primary",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger"
}) {
  return <button type={type} className={`btn btn-${variant} ${className}`} {...props} />
}

export function Input({
  className = "",
  "aria-label": ariaLabel,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`input ${className}`} aria-label={ariaLabel} maxLength={200} {...props} />
}

export function Select({
  className = "",
  "aria-label": ariaLabel,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`input ${className}`} aria-label={ariaLabel} {...props} />
}

export function Card({
  id,
  children,
  className = "",
  onClick,
}: {
  id?: string
  children: ReactNode
  className?: string
  onClick?: () => void
}) {
  return (
    <section
      id={id}
      className={`card ${className}`}
      onClick={onClick}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={
        onClick
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                onClick()
              }
            }
          : undefined
      }
    >
      {children}
    </section>
  )
}

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode
  tone?: "neutral" | "blue" | "green" | "amber" | "purple" | "red"
}) {
  return <span className={`badge badge-${tone}`}>{children}</span>
}

export function Avatar({
  name,
  size = "md",
}: {
  name: string
  size?: "sm" | "md" | "lg"
}) {
  const initials =
    name
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  return (
    <span className={`avatar avatar-${size}`} aria-label={name || "User"}>
      {initials}
    </span>
  )
}

export function Progress({
  value,
  tone = "blue",
}: {
  value: number
  tone?: "blue" | "purple" | "green"
}) {
  const safeWidth = Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0
  return (
    <div
      className="progress"
      role="progressbar"
      aria-valuenow={Math.round(safeWidth)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <span className={`progress-${tone}`} style={{ width: `${safeWidth}%` }} />
    </div>
  )
}

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

const openModalStack: symbol[] = []
let savedBodyOverflow = ""

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  className = "",
}: {
  open: boolean
  onClose: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  className?: string
}) {
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const dialogRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (!open) return
    const entry = Symbol("modal")
    const prevFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (openModalStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow
      document.body.style.overflow = "hidden"
    }
    openModalStack.push(entry)

    const isTopmost = () => openModalStack[openModalStack.length - 1] === entry

    const focusTimer = window.setTimeout(() => {
      if (!isTopmost()) return
      const dialog = dialogRef.current
      if (!dialog) return
      const focusables = dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      if (focusables.length > 0 && !dialog.contains(document.activeElement)) {
        focusables[0].focus()
      } else if (!dialog.contains(document.activeElement)) {
        dialog.focus()
      }
    }, 0)

    const handleKey = (e: KeyboardEvent) => {
      if (!isTopmost()) return
      if (e.key === "Escape") {
        e.stopPropagation()
        onCloseRef.current()
        return
      }
      if (e.key === "Tab" && dialogRef.current) {
        const dialog = dialogRef.current
        const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
          (el) => el.offsetParent !== null || el.getClientRects().length > 0,
        )
        if (focusables.length === 0) {
          e.preventDefault()
          dialog.focus()
          return
        }
        const first = focusables[0]
        const last = focusables[focusables.length - 1]
        if (e.shiftKey) {
          if (document.activeElement === first || !dialog.contains(document.activeElement)) {
            e.preventDefault()
            last.focus()
          }
        } else if (document.activeElement === last || !dialog.contains(document.activeElement)) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    window.addEventListener("keydown", handleKey)
    return () => {
      window.clearTimeout(focusTimer)
      window.removeEventListener("keydown", handleKey)
      const idx = openModalStack.lastIndexOf(entry)
      const wasTop = idx === openModalStack.length - 1
      if (idx !== -1) openModalStack.splice(idx, 1)
      if (openModalStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow
      }
      if (wasTop && prevFocused && prevFocused.isConnected) {
        prevFocused.focus()
      }
    }
  }, [open])

  if (!open) return null
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={() => onCloseRef.current()}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className={`modal ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-head">
          <h2>{title}</h2>
          <Button variant="ghost" aria-label="Close" onClick={() => onCloseRef.current()}>
            <X size={18} />
          </Button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </section>
    </div>
  )
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">{icon}</span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  )
}

// ---------------------------------------------------------------------------
// MC-312: Keyboard command to move between pipeline details and résumé pane
// ---------------------------------------------------------------------------

export function usePaneKeyboardSwitch(
  detailsPaneRef: RefObject<HTMLElement | null>,
  resumePaneRef: RefObject<HTMLElement | null>,
  shortcutKey: string = "r",
) {
  const lastDetailsFocusRef = useRef<HTMLElement | null>(null)
  const lastResumeFocusRef = useRef<HTMLElement | null>(null)

  const focusPane = useCallback(
    (target: "details" | "resume") => {
      const detailsEl = detailsPaneRef.current
      const resumeEl = resumePaneRef.current
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null

      if (active && detailsEl?.contains(active)) {
        lastDetailsFocusRef.current = active
      } else if (active && resumeEl?.contains(active)) {
        lastResumeFocusRef.current = active
      }

      const destination = target === "resume" ? resumeEl : detailsEl
      const remembered = target === "resume" ? lastResumeFocusRef.current : lastDetailsFocusRef.current
      if (remembered && destination?.contains(remembered) && remembered.isConnected) {
        remembered.focus()
        return
      }
      if (!destination) return
      const firstFocusable = destination.querySelector<HTMLElement>(FOCUSABLE_SELECTOR)
      if (firstFocusable) firstFocusable.focus()
      else destination.focus()
    },
    [detailsPaneRef, resumePaneRef],
  )

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key.toLowerCase() !== shortcutKey.toLowerCase()) return
      event.preventDefault()
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null
      const inResume = Boolean(active && resumePaneRef.current?.contains(active))
      focusPane(inResume ? "details" : "resume")
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [focusPane, resumePaneRef, shortcutKey])

  return { focusPane }
}

// ---------------------------------------------------------------------------
// MC-314: Monochrome-distinguishable offer state badge
// ---------------------------------------------------------------------------

export type OfferLifecycleState = "archived" | "current" | "pending"

const OFFER_STATE_META: Record<
  OfferLifecycleState,
  { label: string; symbol: string; tone: "neutral" | "green" | "amber"; borderStyle: string }
> = {
  archived: { label: "Archived", symbol: "■", tone: "neutral", borderStyle: "1px dashed currentColor" },
  current: { label: "Current", symbol: "●", tone: "green", borderStyle: "2px solid currentColor" },
  pending: { label: "Pending", symbol: "◐", tone: "amber", borderStyle: "1px dotted currentColor" },
}

export function OfferStateBadge({ state }: { state: OfferLifecycleState }) {
  const meta = OFFER_STATE_META[state]
  return (
    <span
      className={`badge badge-${meta.tone}`}
      data-offer-state={state}
      style={{ border: meta.borderStyle, fontWeight: state === "current" ? 700 : 600 }}
    >
      <span aria-hidden="true">{meta.symbol}</span> {meta.label}
    </span>
  )
}

// ---------------------------------------------------------------------------
// MC-316: Split résumé preview that becomes a tabbed view at narrow/high zoom
// ---------------------------------------------------------------------------

export function ResponsiveSplitTabs({
  primaryLabel,
  secondaryLabel,
  primaryContent,
  secondaryContent,
  breakpointPx = 900,
  className = "",
}: {
  primaryLabel: string
  secondaryLabel: string
  primaryContent: ReactNode
  secondaryContent: ReactNode
  breakpointPx?: number
  className?: string
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [tabbed, setTabbed] = useState(false)
  const [activeTab, setActiveTab] = useState<"primary" | "secondary">("primary")

  useEffect(() => {
    const check = () => {
      const width = containerRef.current?.clientWidth ?? window.innerWidth
      setTabbed(width < breakpointPx || window.innerWidth < breakpointPx)
    }
    check()
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(check) : null
    if (observer && containerRef.current) observer.observe(containerRef.current)
    window.addEventListener("resize", check)
    return () => {
      observer?.disconnect()
      window.removeEventListener("resize", check)
    }
  }, [breakpointPx])

  if (!tabbed) {
    return (
      <div ref={containerRef} className={`grid grid-cols-2 gap-4 min-w-0 ${className}`.trim()}>
        <div className="min-w-0">{primaryContent}</div>
        <div className="min-w-0">{secondaryContent}</div>
      </div>
    )
  }

  return (
    <div ref={containerRef} className={`min-w-0 ${className}`.trim()}>
      <div role="tablist" aria-label={`${primaryLabel} and ${secondaryLabel}`} className="flex gap-1 border-b border-[var(--border)] mb-3">
        {(
          [
            ["primary", primaryLabel],
            ["secondary", secondaryLabel],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeTab === key}
            onClick={() => setActiveTab(key)}
            className={`px-3 py-2 text-xs font-semibold border-b-2 transition ${
              activeTab === key
                ? "border-[var(--primary)] text-[var(--primary)]"
                : "border-transparent text-[var(--muted)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" hidden={activeTab !== "primary"} className="min-w-0">
        {primaryContent}
      </div>
      <div role="tabpanel" hidden={activeTab !== "secondary"} className="min-w-0">
        {secondaryContent}
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// MC-317: Accessible time slot name with exact calendar date and time zone
// ---------------------------------------------------------------------------

export function formatSlotAccessibleName(
  isoDateTime: string,
  timeZone?: string,
): string {
  const date = new Date(isoDateTime)
  if (Number.isNaN(date.getTime())) return isoDateTime
  const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      timeZone: tz,
      timeZoneName: "short",
    }).format(date)
  } catch {
    return `${date.toLocaleString()} (${tz})`
  }
}

export function TimeSlotButton({
  isoDateTime,
  timeZone,
  label,
  selected = false,
  className = "",
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & {
  isoDateTime: string
  timeZone?: string
  label: string
  selected?: boolean
}) {
  const accessibleName = formatSlotAccessibleName(isoDateTime, timeZone)
  return (
    <button
      type="button"
      aria-label={accessibleName}
      aria-pressed={selected}
      title={accessibleName}
      className={`btn btn-${selected ? "primary" : "secondary"} ${className}`.trim()}
      {...props}
    >
      {label}
    </button>
  )
}

// ---------------------------------------------------------------------------
// MC-318: Inline per-question validation feedback
// ---------------------------------------------------------------------------

export function FieldValidationFeedback({
  id,
  message,
  className = "",
}: {
  id: string
  message?: string | null
  className?: string
}) {
  if (!message) return null
  return (
    <p
      id={id}
      role="alert"
      aria-live="polite"
      className={`mt-1 text-xs font-medium text-rose-700 ${className}`.trim()}
    >
      {message}
    </p>
  )
}

// ---------------------------------------------------------------------------
// MC-319: Plain-language alternative to ATS score chart
// ---------------------------------------------------------------------------

export interface AtsRequirementEvidence {
  requirement: string
  status: "met" | "partial" | "unmet"
  evidence: string
}

export function AtsScoreSummary({
  score,
  requirements,
  className = "",
}: {
  score: number
  requirements: AtsRequirementEvidence[]
  className?: string
}) {
  const unmetCount = requirements.filter((r) => r.status === "unmet").length
  const statusLabels: Record<AtsRequirementEvidence["status"], string> = {
    met: "Met",
    partial: "Partial",
    unmet: "Unmet",
  }
  return (
    <section
      aria-label="Plain-language ATS requirement summary"
      className={`rounded-lg border border-[var(--border)] p-3 text-xs ${className}`.trim()}
    >
      <p className="font-semibold mb-2">
        Overall match: {Math.round(score)}% · {unmetCount} unmet requirement
        {unmetCount === 1 ? "" : "s"}
      </p>
      <ul className="space-y-1.5">
        {requirements.map((item) => (
          <li
            key={item.requirement}
            className="flex flex-wrap items-baseline justify-between gap-2 border-t border-[var(--border)] pt-1.5 first:border-t-0 first:pt-0"
          >
            <span className="font-medium">{item.requirement}</span>
            <span>
              <strong>{statusLabels[item.status]}</strong> — {item.evidence}
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Link, useNavigate, useParams } from "react-router"
import {
  Activity,
  ArrowLeft,
  Building2,
  CalendarClock,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  Sparkles,
  XCircle,
} from "lucide-react"
import { Badge, Button, Card, Input } from "../components/ui"
import { fetchWithTimeout } from "../lib/apiClient"

interface ReadyHealthResponse {
  ok?: boolean
  status?: "ok" | "degraded" | "unavailable" | string
  db?: string
  dbLatencyMs?: number | null
  outboxPending?: number | null
  outboxFailed?: number | null
  emailFailures24h?: number | null
}

interface StatusResponse {
  trackingId: string
  stage: string
  jobTitle?: string
  companyName?: string
  appliedAt?: string
  updatedAt?: string
  createdAt?: string
  job?: { title?: string; department?: string; location?: string; organization?: { name?: string } }
  organization?: { name?: string }
}

const PIPELINE_STEPS = [
  { key: "applied", label: "Applied", description: "Application received" },
  { key: "shortlisted", label: "Screening", description: "Recruiter & AI review" },
  { key: "interview", label: "Interview", description: "Technical & panel rounds" },
  { key: "offer", label: "Offer", description: "Offer extended" },
  { key: "hired", label: "Hired", description: "Joined / Offer accepted" },
]

function resolveStageIndex(stageRaw: string): {
  index: number
  isRejected: boolean
  isOnHold: boolean
  closedReason: "rejected" | "withdrawn" | "declined" | null
  label: string
} {
  const s = stageRaw.trim().toLowerCase()
  if (s.includes("withdraw")) {
    return { index: 1, isRejected: true, isOnHold: false, closedReason: "withdrawn", label: stageRaw }
  }
  if (s.includes("declin")) {
    return { index: 1, isRejected: true, isOnHold: false, closedReason: "declined", label: stageRaw }
  }
  if (s.includes("reject")) {
    return { index: 1, isRejected: true, isOnHold: false, closedReason: "rejected", label: stageRaw }
  }
  if (s.includes("hold")) {
    return { index: 1, isRejected: false, isOnHold: true, closedReason: null, label: stageRaw }
  }
  if (s.includes("hire") || s.includes("join") || s.includes("onboard")) {
    return { index: 4, isRejected: false, isOnHold: false, closedReason: null, label: stageRaw }
  }
  if (s.includes("offer")) {
    return { index: 3, isRejected: false, isOnHold: false, closedReason: null, label: stageRaw }
  }
  if (s.includes("interview") || s.includes("assessment") || s.includes("round")) {
    return { index: 2, isRejected: false, isOnHold: false, closedReason: null, label: stageRaw }
  }
  if (s.includes("shortlist") || s.includes("screen") || s.includes("review")) {
    return { index: 1, isRejected: false, isOnHold: false, closedReason: null, label: stageRaw }
  }
  return { index: 0, isRejected: false, isOnHold: false, closedReason: null, label: stageRaw || "Applied" }
}

function formatDateTime(iso?: string): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

export function PublicStatusPage() {
  const { trackingId: paramTrackingId } = useParams<{ trackingId?: string }>()
  const navigate = useNavigate()

  const [queryInput, setQueryInput] = useState(paramTrackingId || "")
  const [statusData, setStatusData] = useState<StatusResponse | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")

  const [health, setHealth] = useState<ReadyHealthResponse | null>(null)
  const [healthLoading, setHealthLoading] = useState(true)
  const [healthError, setHealthError] = useState("")

  const healthSeqRef = useRef(0)
  const fetchHealth = useCallback(async () => {
    const seq = ++healthSeqRef.current
    setHealthLoading(true)
    setHealthError("")
    try {
      const res = await fetchWithTimeout("/api/health/ready")
      const data = (await res.json().catch(() => null)) as ReadyHealthResponse | null
      if (seq !== healthSeqRef.current) return
      if (!data) {
        setHealth(null)
        setHealthError("Health endpoint returned an unreadable response.")
        return
      }
      setHealth(data)
      if (!res.ok || data.ok !== true || data.db !== "connected" || !["ok", "degraded"].includes(data.status ?? "")) {
        setHealthError("Service is currently unreachable or degraded.")
      }
    } catch {
      if (seq !== healthSeqRef.current) return
      setHealth(null)
      setHealthError("Unable to reach health endpoint.")
    } finally {
      if (seq === healthSeqRef.current) setHealthLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchHealth()
    return () => {
      healthSeqRef.current += 1
    }
  }, [fetchHealth])

  const lookupSeqRef = useRef(0)
  const fetchStatus = useCallback(async (code: string) => {
    const trimmed = code.trim()
    if (!trimmed) return
    const seq = ++lookupSeqRef.current
    setLoading(true)
    setError("")
    setStatusData(null)
    try {
      const res = await fetchWithTimeout(`/api/public/status/${encodeURIComponent(trimmed)}`)
      const payload = (await res.json().catch(() => ({}))) as StatusResponse & {
        error?: string
        application?: StatusResponse
        status?: StatusResponse
      }
      if (seq !== lookupSeqRef.current) return
      if (!res.ok) {
        setError(payload.error || `No application found for tracking ID "${trimmed}".`)
        return
      }
      const resolved = payload.status ?? payload.application ?? payload
      if (!resolved.stage) {
        setError("Application status is temporarily unavailable. Please try again.")
        return
      }
      setStatusData({
        ...resolved,
        trackingId: resolved.trackingId || trimmed,
        stage: resolved.stage || "Applied",
      })
    } catch {
      if (seq !== lookupSeqRef.current) return
      setError("Unable to reach status service. Please try again.")
    } finally {
      if (seq === lookupSeqRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (paramTrackingId) {
      setQueryInput(paramTrackingId)
      void fetchStatus(paramTrackingId)
    } else {
      setStatusData(null)
      setLoading(false)
      setError("")
    }
    return () => {
      lookupSeqRef.current += 1
    }
  }, [paramTrackingId, fetchStatus])

  const metrics = [
    ["DB Latency", health?.dbLatencyMs, " ms"],
    ["Outbox Pending", health?.outboxPending, ""],
    ["Outbox Failed", health?.outboxFailed, ""],
    ["Email Failures (24h)", health?.emailFailures24h, ""],
  ] as const
  const hasMetrics = metrics.every(([, value]) => typeof value === "number" && Number.isFinite(value) && value >= 0)
  const hasFailures = health?.status === "degraded" || (health?.outboxFailed ?? 0) > 0 || (health?.emailFailures24h ?? 0) > 0

  const handleSearch = (e: FormEvent) => {
    e.preventDefault()
    const trimmed = queryInput.trim().toUpperCase()
    if (!trimmed) {
      setError("Please enter your tracking ID (e.g. MC-A1B2C3).")
      return
    }
    if (trimmed === (paramTrackingId || "").toUpperCase()) {
      void fetchStatus(trimmed)
    } else {
      navigate(`/status/${encodeURIComponent(trimmed)}`)
    }
  }

  const stageMeta = useMemo(
    () => resolveStageIndex(statusData?.stage || "Applied"),
    [statusData?.stage],
  )

  const jobTitle = statusData?.jobTitle || statusData?.job?.title || "Role Application"
  const companyName =
    statusData?.companyName ||
    statusData?.organization?.name ||
    statusData?.job?.organization?.name ||
    "Hiring Organization"
  const appliedDate = statusData?.appliedAt || statusData?.createdAt

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-4xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
          <Link
            to="/"
            className="flex items-center gap-2 text-sm font-semibold text-slate-700 hover:text-blue-700"
          >
            <ArrowLeft size={16} /> Back to MakersCorner
          </Link>
          <div className="flex items-center gap-4">
            <Link to="/refer" className="text-xs font-semibold text-slate-600 hover:text-blue-700">
              Refer a Candidate
            </Link>
            <Link to="/" className="inline-flex items-center gap-2 text-sm font-extrabold tracking-tight text-slate-900 no-underline">
              <img
                src={`${import.meta.env.BASE_URL}makerscorner-logo.png`}
                alt="MakersCorner"
                width={24}
                height={24}
                loading="lazy"
                decoding="async"
                className="w-6 h-6 rounded-md bg-white border border-slate-200/80 p-0.5 object-contain"
              />
              <span className="hidden sm:inline">Makers<span className="text-blue-600">Corner</span></span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-10 space-y-6">
        <Card className="p-6 md:p-8 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <Activity size={16} className="text-slate-500" />
                <h2 className="text-lg font-extrabold tracking-tight text-slate-900">
                  Platform Status
                </h2>
                <span role="status">
                  {healthLoading ? (
                    <Badge tone="blue">Checking...</Badge>
                  ) : healthError || !health ? (
                    <Badge tone="red">Status unavailable</Badge>
                  ) : hasFailures ? (
                    <Badge tone="amber">Degraded</Badge>
                  ) : !hasMetrics ? (
                    <Badge tone="blue">Basic checks passed</Badge>
                  ) : (
                    <Badge tone="green">Operational</Badge>
                  )}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                {healthLoading ? "Checking service availability…" : healthError ? "We could not confirm platform health." :
                  !hasMetrics ? "Detailed metrics are unavailable. Only basic service checks are shown." :
                  "Database and message delivery checks"}
              </p>
            </div>
            <Button
              type="button"
              variant="secondary"
              disabled={healthLoading}
              onClick={() => void fetchHealth()}
            >
              <RefreshCw size={14} className={healthLoading ? "animate-spin" : ""} /> Refresh
            </Button>
          </div>

          {healthError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-800">
              {healthError}
            </div>
          )}

          {!healthLoading && !healthError && metrics.some(([, value]) => typeof value === "number") && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {metrics.map(([label, value, suffix]) => (
                <div key={label} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                  <p className="text-[11px] font-semibold text-slate-500">{label}</p>
                  <p className="mt-1 text-sm font-bold text-slate-900">
                    {typeof value === "number" && value >= 0 ? `${value}${suffix}` : "Unavailable"}
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-6 md:p-8 space-y-5">
          <div className="space-y-1.5">
            <Badge tone="blue">Public Application Tracker</Badge>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">
              Check Your Application Status
            </h1>
            <p className="text-sm text-slate-600">
              Enter the tracking ID generated when you applied (for example,{" "}
              <span className="font-mono font-semibold text-slate-800">MC-A1B2C3</span>).
            </p>
          </div>

          <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search
                size={16}
                className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <Input
                aria-label="Application Tracking ID"
                className="pl-10 font-mono uppercase"
                placeholder="Enter Tracking ID (e.g. MC-XXXXXX)"
                value={queryInput}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? "tracking-error" : undefined}
                onChange={(e) => {
                  // Ignore responses that belong to a previous value, including in-flight lookups.
                  lookupSeqRef.current += 1
                  setQueryInput(e.target.value)
                  setError("")
                  setStatusData(null)
                  setLoading(false)
                }}
              />
            </div>
            <Button type="submit" disabled={loading}>
              {loading ? "Checking..." : "Track Application"}
            </Button>
          </form>

          {error && (
            <div role="alert" id="tracking-error" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
              {error}
            </div>
          )}
        </Card>

        {loading && (
          <Card className="p-8">
            <p className="text-sm text-slate-500">Fetching live application stage…</p>
          </Card>
        )}

        {!loading && statusData && (
          <Card className="p-6 md:p-8 space-y-6">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 border-b border-slate-100 pb-5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-xs font-bold uppercase tracking-wider text-slate-500 bg-slate-100 px-2.5 py-1 rounded-md">
                    {statusData.trackingId}
                  </span>
                  <Badge
                    tone={
                      stageMeta.isRejected
                        ? "red"
                        : stageMeta.isOnHold
                          ? "amber"
                          : stageMeta.index >= 4
                            ? "green"
                            : "blue"
                    }
                  >
                    {stageMeta.label}
                  </Badge>
                </div>
                <h2 className="text-xl font-extrabold text-slate-900">{jobTitle}</h2>
                <p className="text-sm text-slate-600 flex items-center gap-1.5">
                  <Building2 size={15} className="text-slate-400" /> {companyName}
                </p>
              </div>

              <div className="flex flex-col sm:flex-row md:flex-col gap-2 text-xs text-slate-500">
                <span className="inline-flex items-center gap-1.5">
                  <CalendarClock size={14} className="text-slate-400" />
                  Applied: <strong className="text-slate-700">{formatDateTime(appliedDate)}</strong>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Clock size={14} className="text-slate-400" />
                  Last Updated:{" "}
                  <strong className="text-slate-700">{formatDateTime(statusData.updatedAt)}</strong>
                </span>
              </div>
            </div>

            {stageMeta.isRejected ? (
              <div className="rounded-xl border border-red-200 bg-red-50/70 p-4 flex items-start gap-3">
                <XCircle size={20} className="text-red-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-bold text-red-900">
                    {stageMeta.closedReason === "withdrawn"
                      ? "Application Withdrawn"
                      : stageMeta.closedReason === "declined"
                        ? "Offer Declined"
                        : "Application Closed"}
                  </p>
                  <p className="text-xs text-red-700 mt-0.5">
                    {stageMeta.closedReason === "withdrawn"
                      ? `You withdrew your application for this role at ${companyName}.`
                      : stageMeta.closedReason === "declined"
                        ? `You declined the offer for this role at ${companyName}.`
                        : `The hiring team has moved forward with other candidates for this role. Thank you for applying to ${companyName}.`}
                  </p>
                </div>
              </div>
            ) : stageMeta.isOnHold ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 flex items-start gap-3">
                <Sparkles size={20} className="text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-bold text-amber-900">Application On Hold</p>
                  <p className="text-xs text-amber-800 mt-0.5">
                    Your profile is currently on hold while the hiring team finalizes interview
                    schedules.
                  </p>
                </div>
              </div>
            ) : null}

            <div className="space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Hiring Progress
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                {PIPELINE_STEPS.map((step, idx) => {
                  const completed = !stageMeta.isRejected && idx <= stageMeta.index
                  const isCurrent = !stageMeta.isRejected && idx === stageMeta.index
                  return (
                    <div
                      key={step.key}
                      className={`rounded-xl border p-3.5 transition-colors ${
                        isCurrent
                          ? "border-blue-500 bg-blue-50/60"
                          : completed
                            ? "border-emerald-200 bg-emerald-50/40"
                            : "border-slate-200 bg-white"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`h-6 w-6 rounded-full text-xs font-bold flex items-center justify-center ${
                            isCurrent
                              ? "bg-blue-600 text-white"
                              : completed
                                ? "bg-emerald-600 text-white"
                                : "bg-slate-100 text-slate-500"
                          }`}
                        >
                          {completed && !isCurrent ? <CheckCircle2 size={14} /> : idx + 1}
                        </span>
                        {isCurrent && (
                          <span className="text-[10px] font-bold uppercase tracking-wider text-blue-700">
                            Current
                          </span>
                        )}
                      </div>
                      <p
                        className={`text-sm font-bold mt-2 ${
                          completed ? "text-slate-900" : "text-slate-500"
                        }`}
                      >
                        {step.label}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">{step.description}</p>
                    </div>
                  )
                })}
              </div>
            </div>
          </Card>
        )}
      </main>
    </div>
  )
}

import { useEffect, useMemo, useState } from "react"
import { EmployerExtrasPanel } from "../components/PersonaExtrasPanels"
import { getToken } from "../lib/authToken"
import { EmployerHiringPlanner } from "../components/EmployerHiringPlanner"
import {
  Award,
  BarChart3,
  Briefcase,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  RefreshCw,
  Search,
  TrendingUp,
  Users,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Progress,
  Select,
} from "../components/ui"

export interface PlacementRecord {
  id: string
  candidateName: string
  roleTitle: string
  department: string
  source: string
  previousCtcLakhs: number | null
  offeredCtcLakhs: number | null
  offeredCtcDisplay: string
  ctcHikePercent: number | null
  timeToHireDays: number | null
  joiningDate: string
  status: string
  recruiter: string
}

export interface BreakdownItem {
  label: string
  count: number
  avgCtcLakhs?: number | null
  avgHikePercent?: number | null
}

interface PlacementAnalyticsSummary {
  totalPlacements: number
  avgCtcHikePercent: number | null
  avgTimeToHireDays: number | null
  avgOfferedCtcLakhs: number | null
  byDepartment: BreakdownItem[]
  bySource: BreakdownItem[]
}

function parseNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val
  if (typeof val === "string") {
    const cleaned = val.replace(/[₹,\s]/g, "").replace(/LPA|Lakhs?/gi, "")
    const num = Number.parseFloat(cleaned)
    return Number.isFinite(num) ? num : null
  }
  return null
}

// Server CTC values are display strings such as "₹12,00,000" or "12 LPA";
// parseNumber alone treats the rupee amount as already-in-lakhs.
function parseCtcToLakhs(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) {
    return val >= 10000 ? val / 100000 : val
  }
  if (typeof val !== "string") return null
  const match = val.replace(/,/g, "").trim().match(/(\d+(?:\.\d+)?)\s*(lpa|lac|lakh|l|cr|crore|k)?/i)
  if (!match) return null
  const value = Number.parseFloat(match[1])
  if (!Number.isFinite(value) || value <= 0) return null
  const unit = (match[2] || "").toLowerCase()
  if (unit === "cr" || unit === "crore") return value * 100
  if (unit === "k") return value / 100
  if (unit.startsWith("l")) return value
  return value >= 10000 ? value / 100000 : value
}

function formatLakhs(lakhs: number | null, fallback = "—"): string {
  if (lakhs === null || !Number.isFinite(lakhs)) return fallback
  return `₹${lakhs.toFixed(1)} LPA`
}

function formatDate(dateStr?: string | null): string {
  if (!dateStr) return "TBD"
  const parsed = new Date(dateStr)
  if (Number.isNaN(parsed.getTime())) return dateStr
  return parsed.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

function normalizeBreakdown(raw: unknown): BreakdownItem[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item): BreakdownItem | null => {
        if (!item || typeof item !== "object") return null
        const obj = item as Record<string, unknown>
        const label = String(obj.department || obj.source || obj.name || obj.label || "Other")
        const count = Number(obj.count ?? obj.total ?? 0) || 0
        return {
          label,
          count,
          avgCtcLakhs: parseNumber(obj.avgCtcLakhs ?? obj.avgCtc ?? obj.avgOfferedCtc),
          avgHikePercent: parseNumber(obj.avgHikePercent ?? obj.avgCtcHikePercent ?? obj.avgHike),
        }
      })
      .filter((x): x is BreakdownItem => x !== null && x.count > 0)
  }
  if (raw && typeof raw === "object") {
    return Object.entries(raw as Record<string, unknown>)
      .map(([label, val]) => ({
        label,
        count: Number(val) || 0,
      }))
      .filter((x) => x.count > 0)
  }
  return []
}

function csvEscape(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value)
  const str = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

// MC-115: Start placement guarantee period on confirmed joining date (local browser tracker).
interface GuaranteeConfig {
  confirmedStartDate: string // YYYY-MM-DD
  guaranteeDays: number
}

const GUARANTEE_STORAGE_KEY = "mc_placement_guarantees_v1"
const REPLACEMENTS_STORAGE_KEY = "mc_placement_replacements_v1"
const SPLITS_STORAGE_KEY = "mc_placement_splits_v1"

// MC-117: Link replacement placement to original without counting a second paid placement (local-only).
interface ReplacementLink {
  originalPlacementId: string
  feeReference: string
  replacementStartDate: string
}

// MC-120: Track partner splits (sourcing, interviewing, closing); must sum to 100% before finalizing.
interface PlacementSplit {
  sourcing: number
  interviewing: number
  closing: number
  finalized: boolean
}

function loadRecord<T>(key: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, T>) : {}
  } catch {
    return {}
  }
}

function saveRecord<T>(key: string, map: Record<string, T>) {
  try {
    localStorage.setItem(key, JSON.stringify(map))
  } catch {
    // Ignore storage errors
  }
}

function loadGuaranteeConfigs(): Record<string, GuaranteeConfig> {
  try {
    const raw = localStorage.getItem(GUARANTEE_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, GuaranteeConfig>) : {}
  } catch {
    return {}
  }
}

function saveGuaranteeConfigs(map: Record<string, GuaranteeConfig>) {
  try {
    localStorage.setItem(GUARANTEE_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Ignore storage errors
  }
}

function toIsoDateInput(dateStr?: string | null): string {
  if (!dateStr) return ""
  const parsed = new Date(dateStr)
  if (Number.isNaN(parsed.getTime())) return ""
  return parsed.toISOString().slice(0, 10)
}

function computeGuaranteeEndIso(confirmedStartIso: string, guaranteeDays: number): string | null {
  if (!confirmedStartIso || !/^\d{4}-\d{2}-\d{2}$/.test(confirmedStartIso)) return null
  const days = Number.isFinite(guaranteeDays) && guaranteeDays > 0 ? Math.round(guaranteeDays) : 0
  if (days <= 0) return null
  const [y, m, d] = confirmedStartIso.split("-").map(Number)
  const utc = new Date(Date.UTC(y, m - 1, d))
  if (Number.isNaN(utc.getTime())) return null
  utc.setUTCDate(utc.getUTCDate() + days)
  return utc.toISOString().slice(0, 10)
}

export function EmployerPlacementsPage() {
  const [placements, setPlacements] = useState<PlacementRecord[]>([])
  const [analytics, setAnalytics] = useState<PlacementAnalyticsSummary | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [departmentFilter, setDepartmentFilter] = useState("ALL")
  const [sourceFilter, setSourceFilter] = useState("ALL")
  const [toast, setToast] = useState("")
  const [refreshTick, setRefreshTick] = useState(0)
  // MC-115: Confirmed joining date & guarantee duration per placement ID (local-only)
  const [guaranteeConfigs, setGuaranteeConfigs] = useState<Record<string, GuaranteeConfig>>(() =>
    loadGuaranteeConfigs(),
  )
  // MC-117: Replacement placement links (local-only)
  const [replacements, setReplacements] = useState<Record<string, ReplacementLink>>(() =>
    loadRecord<ReplacementLink>(REPLACEMENTS_STORAGE_KEY),
  )
  const [repTargetId, setRepTargetId] = useState("")
  const [repOriginalId, setRepOriginalId] = useState("")
  const [repFeeRef, setRepFeeRef] = useState("")
  const [repStartDate, setRepStartDate] = useState("")
  // MC-120: Partner splits (sourcing / interviewing / closing)
  const [splits, setSplits] = useState<Record<string, PlacementSplit>>(() =>
    loadRecord<PlacementSplit>(SPLITS_STORAGE_KEY),
  )
  const [splitPlacementId, setSplitPlacementId] = useState("")

  const linkReplacement = () => {
    if (!repTargetId || !repOriginalId || repTargetId === repOriginalId || !repFeeRef.trim() || !repStartDate) return
    const next = {
      ...replacements,
      [repTargetId]: {
        originalPlacementId: repOriginalId,
        feeReference: repFeeRef.trim(),
        replacementStartDate: repStartDate,
      },
    }
    setReplacements(next)
    saveRecord(REPLACEMENTS_STORAGE_KEY, next)
    setRepTargetId("")
    setRepOriginalId("")
    setRepFeeRef("")
    setRepStartDate("")
    setToast("Replacement placement linked to original fee reference (not counted as a second paid placement).")
  }

  const updateSplit = (placementId: string, patch: Partial<PlacementSplit>) => {
    const existing = splits[placementId] ?? { sourcing: 0, interviewing: 0, closing: 0, finalized: false }
    const next = {
      ...splits,
      [placementId]: { ...existing, ...patch },
    }
    setSplits(next)
    saveRecord(SPLITS_STORAGE_KEY, next)
  }

  const finalizeSplit = (placementId: string) => {
    const cur = splits[placementId] ?? { sourcing: 0, interviewing: 0, closing: 0, finalized: false }
    const total = Number(cur.sourcing) + Number(cur.interviewing) + Number(cur.closing)
    if (total !== 100) {
      setToast(`Cannot finalize: partner splits must add to 100% (currently ${total}%).`)
      return
    }
    updateSplit(placementId, { finalized: true })
    setToast("Placement partner splits finalized locally at 100%.")
  }

  const updateGuaranteeConfig = (placementId: string, patch: Partial<GuaranteeConfig>, fallbackDate?: string) => {
    setGuaranteeConfigs((prev) => {
      const existing = prev[placementId] ?? {
        confirmedStartDate: toIsoDateInput(fallbackDate),
        guaranteeDays: 90,
      }
      const next: Record<string, GuaranteeConfig> = {
        ...prev,
        [placementId]: { ...existing, ...patch },
      }
      saveGuaranteeConfigs(next)
      return next
    })
  }

  useEffect(() => {
    // Cookie (`tn_session`) sessions have no in-memory token after a hard
    // reload; fetch with credentials instead of bailing out.
    const token = getToken()
    let active = true
    setLoading(true)
    setError("")

    const headers: Record<string, string> = token
      ? { Authorization: `Bearer ${token}` }
      : {}

    Promise.all([
      fetch("/api/placements", { headers, credentials: "include", signal: AbortSignal.timeout(20000) }).then(async (res) => {
        if (!res.ok) throw new Error(`Placements request failed (${res.status})`)
        return res.json()
      }),
      fetch("/api/placements/analytics", { headers, credentials: "include", signal: AbortSignal.timeout(20000) })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
    ])
      .then(([placementsPayload, analyticsPayload]) => {
        if (!active) return

        const rawList: Array<Record<string, unknown>> = Array.isArray(placementsPayload)
          ? placementsPayload
          : Array.isArray(placementsPayload?.placements)
            ? placementsPayload.placements
            : Array.isArray(placementsPayload?.data)
              ? placementsPayload.data
              : []

        const normalized: PlacementRecord[] = rawList.map((item, idx) => {
          const candidateObj = item.candidate as Record<string, unknown> | undefined
          const jobObj = item.job as Record<string, unknown> | undefined
          const orgObj = item.organization as Record<string, unknown> | undefined

          const prevCtc = parseCtcToLakhs(
            item.previousCtcLakhs ?? item.previousCtc ?? item.previousCTC ?? item.currentCtc,
          )
          const offeredCtc = parseCtcToLakhs(
            item.offeredCtcLakhs ??
              item.offeredCtc ??
              item.offeredCTC ??
              item.compensationLakhs ??
              item.compensation,
          )
          let hike = parseNumber(item.ctcHikePercent ?? item.hikePercent ?? item.hikePct)
          if (hike === null && prevCtc && prevCtc > 0 && offeredCtc !== null) {
            hike = Math.round(((offeredCtc - prevCtc) / prevCtc) * 1000) / 10
          }

          const offeredRaw = item.compensation ?? item.offeredCTC ?? item.offeredCtc
          const offeredDisplay =
            offeredCtc !== null
              ? formatLakhs(offeredCtc)
              : typeof offeredRaw === "string" && offeredRaw.trim()
                ? offeredRaw
                : "Competitive"

          return {
            id: String(item.id || `placement-${idx}`),
            candidateName: String(
              item.candidateName || item.name || candidateObj?.name || "Placed Candidate",
            ),
            roleTitle: String(
              item.roleTitle || item.jobTitle || item.role || jobObj?.title || "Role",
            ),
            department: String(item.department || jobObj?.department || "General"),
            // The API has no sourcing channel; do not invent one (#72).
            source: String(item.source || item.sourcingChannel || "—"),
            previousCtcLakhs: prevCtc,
            offeredCtcLakhs: offeredCtc,
            offeredCtcDisplay: offeredDisplay,
            ctcHikePercent: hike,
            timeToHireDays: parseNumber(item.timeToHireDays ?? item.timeToHire),
            joiningDate: formatDate(
              (item.joiningDate || item.joinedAt || item.createdAt) as string | undefined,
            ),
            status: String(item.stage || item.status || "Hired"),
            recruiter: String(item.recruiter || item.recruiterName || orgObj?.name || "Hiring Team"),
          }
        })

        setPlacements(normalized)

        const aObj = (analyticsPayload?.analytics ||
          analyticsPayload?.summary ||
          analyticsPayload) as Record<string, unknown> | null

        if (aObj && typeof aObj === "object") {
          setAnalytics({
            totalPlacements:
              Number(aObj.totalPlacements ?? aObj.total ?? normalized.length) || normalized.length,
            avgCtcHikePercent: parseNumber(
              aObj.avgCtcHikePct ??
                aObj.avgCtcHikePercent ??
                aObj.avgHikePercent ??
                aObj.avgCtcHike,
            ),
            avgTimeToHireDays: parseNumber(aObj.avgTimeToHireDays ?? aObj.avgTimeToHire),
            avgOfferedCtcLakhs: parseNumber(aObj.avgOfferedCtcLakhs ?? aObj.avgOfferedCtc),
            byDepartment: normalizeBreakdown(aObj.byDepartment ?? aObj.departmentBreakdown),
            bySource: normalizeBreakdown(aObj.bySource ?? aObj.sourceBreakdown),
          })
        } else {
          setAnalytics(null)
        }
      })
      .catch((err: unknown) => {
        if (!active) return
        setError(err instanceof Error ? err.message : "Unable to load placements data.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [refreshTick])

  const computedSummary = useMemo<PlacementAnalyticsSummary>(() => {
    const totalPlacements = analytics?.totalPlacements ?? placements.length

    const hikes = placements
      .map((p) => p.ctcHikePercent)
      .filter((v): v is number => v !== null && Number.isFinite(v))
    const avgCtcHikePercent =
      analytics?.avgCtcHikePercent ??
      (hikes.length > 0
        ? Math.round((hikes.reduce((sum, v) => sum + v, 0) / hikes.length) * 10) / 10
        : null)

    const times = placements
      .map((p) => p.timeToHireDays)
      .filter((v): v is number => v !== null && Number.isFinite(v))
    const avgTimeToHireDays =
      analytics?.avgTimeToHireDays ??
      (times.length > 0
        ? Math.round((times.reduce((sum, v) => sum + v, 0) / times.length) * 10) / 10
        : null)

    const ctcs = placements
      .map((p) => p.offeredCtcLakhs)
      .filter((v): v is number => v !== null && Number.isFinite(v))
    const avgOfferedCtcLakhs =
      analytics?.avgOfferedCtcLakhs ??
      (ctcs.length > 0
        ? Math.round((ctcs.reduce((sum, v) => sum + v, 0) / ctcs.length) * 10) / 10
        : null)

    const deptMap = new Map<string, { count: number; ctcSum: number; ctcCount: number }>()
    const sourceMap = new Map<string, number>()

    for (const p of placements) {
      const d = deptMap.get(p.department) ?? { count: 0, ctcSum: 0, ctcCount: 0 }
      d.count += 1
      if (p.offeredCtcLakhs !== null) {
        d.ctcSum += p.offeredCtcLakhs
        d.ctcCount += 1
      }
      deptMap.set(p.department, d)

      sourceMap.set(p.source, (sourceMap.get(p.source) ?? 0) + 1)
    }

    const fallbackDept: BreakdownItem[] = Array.from(deptMap.entries())
      .map(([label, stats]) => ({
        label,
        count: stats.count,
        avgCtcLakhs:
          stats.ctcCount > 0 ? Math.round((stats.ctcSum / stats.ctcCount) * 10) / 10 : null,
      }))
      .sort((a, b) => b.count - a.count)

    const fallbackSource: BreakdownItem[] = Array.from(sourceMap.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => b.count - a.count)

    return {
      totalPlacements,
      avgCtcHikePercent,
      avgTimeToHireDays,
      avgOfferedCtcLakhs,
      byDepartment:
        analytics?.byDepartment && analytics.byDepartment.length > 0
          ? analytics.byDepartment
          : fallbackDept,
      bySource:
        analytics?.bySource && analytics.bySource.length > 0 ? analytics.bySource : fallbackSource,
    }
  }, [analytics, placements])

  const departments = useMemo(
    () => Array.from(new Set(placements.map((p) => p.department))).sort(),
    [placements],
  )
  // MC-116: Guarantee expirations due within the next 14 days (completed guarantees drop out).
  const expiringGuarantees = useMemo(() => {
    const todayIso = new Date().toISOString().slice(0, 10)
    const todayMs = Date.parse(`${todayIso}T00:00:00Z`)
    return placements
      .map((p) => {
        const cfg = guaranteeConfigs[p.id] ?? {
          confirmedStartDate: toIsoDateInput(p.joiningDate),
          guaranteeDays: 90,
        }
        const endIso = computeGuaranteeEndIso(cfg.confirmedStartDate, cfg.guaranteeDays)
        if (!endIso) return null
        const endMs = Date.parse(`${endIso}T00:00:00Z`)
        const daysLeft = Math.round((endMs - todayMs) / 86400000)
        if (daysLeft < 0 || daysLeft > 14) return null
        return { placement: p, endIso, daysLeft }
      })
      .filter((item): item is { placement: PlacementRecord; endIso: string; daysLeft: number } => item !== null)
      .sort((a, b) => a.daysLeft - b.daysLeft)
  }, [placements, guaranteeConfigs])

  // MC-117: Paid placements count excludes linked replacement placements.
  const paidPlacementsCount = useMemo(
    () => placements.filter((p) => !replacements[p.id]).length,
    [placements, replacements],
  )
  const sources = useMemo(
    () => Array.from(new Set(placements.map((p) => p.source))).sort(),
    [placements],
  )

  const filteredPlacements = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return placements.filter((p) => {
      if (departmentFilter !== "ALL" && p.department !== departmentFilter) return false
      if (sourceFilter !== "ALL" && p.source !== sourceFilter) return false
      if (!q) return true
      return (
        p.candidateName.toLowerCase().includes(q) ||
        p.roleTitle.toLowerCase().includes(q) ||
        p.department.toLowerCase().includes(q) ||
        p.source.toLowerCase().includes(q)
      )
    })
  }, [placements, searchQuery, departmentFilter, sourceFilter])

  const handleExportCsv = () => {
    const rows = filteredPlacements
    if (rows.length === 0) {
      setToast("No placement records available to export.")
      return
    }
    const headers = [
      "Candidate Name",
      "Role Title",
      "Department",
      "Source",
      "Previous CTC (LPA)",
      "Offered CTC",
      "CTC Hike (%)",
      "Time to Hire (Days)",
      "Joining Date",
      "Status",
      "Recruiter",
    ]
    const csvLines = [
      headers.map(csvEscape).join(","),
      ...rows.map((r) =>
        [
          r.candidateName,
          r.roleTitle,
          r.department,
          r.source,
          r.previousCtcLakhs !== null ? r.previousCtcLakhs.toFixed(1) : "",
          r.offeredCtcDisplay,
          r.ctcHikePercent !== null ? `${r.ctcHikePercent.toFixed(1)}%` : "",
          r.timeToHireDays !== null ? r.timeToHireDays : "",
          r.joiningDate,
          r.status,
          r.recruiter,
        ]
          .map(csvEscape)
          .join(","),
      ),
    ]
    const blob = new Blob([csvLines.join("\r\n")], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `placements-compensation-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
    setToast(`Exported ${rows.length} placement ${rows.length === 1 ? "record" : "records"} to CSV.`)
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-blue-700">Hiring & Compensation Intelligence</span>
            <Badge tone="green">Placements Analytics</Badge>
            <Badge tone="blue">CTC Benchmarking</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Placements & Compensation Analytics
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Track closed requisitions, CTC hike benchmarks, sourcing channel ROI, and time-to-hire velocity across departments.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button
            variant="secondary"
            onClick={() => setRefreshTick((t) => t + 1)}
            disabled={loading}
          >
            <RefreshCw size={15} className={loading ? "animate-spin" : ""} /> Refresh
          </Button>
          <Button onClick={handleExportCsv} disabled={filteredPlacements.length === 0}>
            <Download size={15} /> Export CSV
          </Button>
        </div>
      </div>

      {error && (
        <Card className="p-4 border-l-4 border-l-red-500 bg-red-50/70 text-red-800 text-xs font-medium">
          {error}
        </Card>
      )}

      <details className="space-y-3">
        <summary className="cursor-pointer font-semibold">Hiring feasibility and cost planner</summary>
        <EmployerHiringPlanner />
      </details>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <Card className="p-4 border-l-4 border-l-blue-600">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              Total Placements
            </span>
            <Award size={16} className="text-blue-600" />
          </div>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {computedSummary.totalPlacements}
          </strong>
          <small className="text-xs text-blue-600 font-bold mt-1 block">
            Paid placements: {paidPlacementsCount}
            {placements.length !== paidPlacementsCount
              ? ` · ${placements.length - paidPlacementsCount} replacement`
              : ""}
          </small>
        </Card>

        <Card className="p-4 border-l-4 border-l-emerald-600">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              Avg CTC Hike %
            </span>
            <TrendingUp size={16} className="text-emerald-600" />
          </div>
          <strong className="text-2xl font-extrabold text-emerald-700 mt-1 block">
            {computedSummary.avgCtcHikePercent !== null
              ? `${computedSummary.avgCtcHikePercent.toFixed(1)}%`
              : "—"}
          </strong>
          <small className="text-xs text-emerald-600 font-bold mt-1 block">
            Over previous drawn CTC
          </small>
        </Card>

        <Card className="p-4 border-l-4 border-l-amber-500">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              Avg Time-to-Hire
            </span>
            <Clock size={16} className="text-amber-600" />
          </div>
          <strong className="text-2xl font-extrabold text-amber-700 mt-1 block">
            {computedSummary.avgTimeToHireDays !== null
              ? `${Math.round(computedSummary.avgTimeToHireDays)} Days`
              : "—"}
          </strong>
          <small className="text-xs text-gray-500 mt-1 block">
            Application to accepted offer
          </small>
        </Card>

        <Card className="p-4 border-l-4 border-l-purple-600">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">
              Avg Offered CTC
            </span>
            <Briefcase size={16} className="text-purple-600" />
          </div>
          <strong className="text-2xl font-extrabold text-purple-700 mt-1 block">
            {formatLakhs(computedSummary.avgOfferedCtcLakhs)}
          </strong>
          <small className="text-xs text-purple-600 font-medium mt-1 block">
            Annualized package average
          </small>
        </Card>
      </div>

      {/* Department & Source Breakdown */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card className="p-5">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-4">
            <div className="flex items-center gap-2">
              <Building2 size={16} className="text-blue-600" />
              <h3 className="text-base font-bold text-gray-900">Department Breakdown</h3>
            </div>
            <span className="text-xs text-gray-500">
              {computedSummary.byDepartment.length} departments
            </span>
          </div>
          {computedSummary.byDepartment.length === 0 ? (
            <p className="text-xs text-gray-500 py-6 text-center">
              Department metrics will appear once placements are recorded.
            </p>
          ) : (
            <div className="space-y-3">
              {computedSummary.byDepartment.map((dept) => {
                const pct =
                  computedSummary.totalPlacements > 0
                    ? Math.round((dept.count / computedSummary.totalPlacements) * 100)
                    : 0
                return (
                  <div key={dept.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-gray-800">{dept.label}</span>
                      <span className="text-gray-600 font-mono">
                        {dept.count} ({pct}%)
                        {dept.avgCtcLakhs ? ` · Avg ${formatLakhs(dept.avgCtcLakhs)}` : ""}
                      </span>
                    </div>
                    <Progress value={pct} tone="blue" />
                  </div>
                )
              })}
            </div>
          )}
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-4">
            <div className="flex items-center gap-2">
              <BarChart3 size={16} className="text-purple-600" />
              <h3 className="text-base font-bold text-gray-900">Sourcing Channel Breakdown</h3>
            </div>
            <span className="text-xs text-gray-500">
              {computedSummary.bySource.length} channels
            </span>
          </div>
          {computedSummary.bySource.length === 0 ? (
            <p className="text-xs text-gray-500 py-6 text-center">
              Sourcing attribution will appear once placements are recorded.
            </p>
          ) : (
            <div className="space-y-3">
              {computedSummary.bySource.map((src) => {
                const pct =
                  computedSummary.totalPlacements > 0
                    ? Math.round((src.count / computedSummary.totalPlacements) * 100)
                    : 0
                return (
                  <div key={src.label} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-gray-800">{src.label}</span>
                      <span className="text-gray-600 font-mono">
                        {src.count} {src.count === 1 ? "hire" : "hires"} ({pct}%)
                      </span>
                    </div>
                    <Progress value={pct} tone="purple" />
                  </div>
                )
              })}
            </div>
          )}
        </Card>
      </div>

      {/* MC-116: Guarantee expirations due within the next two weeks */}
      {expiringGuarantees.length > 0 && (
        <Card className="p-4 border-l-4 border-l-amber-500 bg-amber-50/70 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-amber-950 text-sm">
              Guarantee expirations due within 14 days ({expiringGuarantees.length})
            </strong>
            <span className="text-amber-800">Completed guarantees automatically drop out after their final day.</span>
          </div>
          <div className="flex flex-wrap gap-2">
            {expiringGuarantees.map(({ placement, endIso, daysLeft }) => (
              <div
                key={placement.id}
                className="rounded-lg border border-amber-200 bg-white px-3 py-1.5 text-amber-950"
              >
                <strong>{placement.candidateName}</strong> ({placement.roleTitle}) · ends{" "}
                <span className="font-mono">{endIso}</span> ({daysLeft === 0 ? "today" : `${daysLeft}d left`})
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Placed Candidates Table */}
      <Card className="p-5">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-gray-100 pb-3 mb-4">
          <div className="flex items-center gap-2">
            <Users size={16} className="text-emerald-600" />
            <h3 className="text-base font-bold text-gray-900">Placed Candidates Ledger</h3>
            <Badge tone="neutral">{filteredPlacements.length}</Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
              <Input
                placeholder="Search candidate, role..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8 h-8 text-xs w-48"
              />
            </div>
            <Select
              aria-label="Filter placements by department"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
              className="h-8 text-xs w-40"
            >
              <option value="ALL">All Departments</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Filter placements by source"
              value={sourceFilter}
              onChange={(e) => setSourceFilter(e.target.value)}
              className="h-8 text-xs w-36"
            >
              <option value="ALL">All Sources</option>
              {sources.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {loading ? (
          <div className="py-10 text-center text-xs text-gray-500">
            Loading placements and compensation analytics...
          </div>
        ) : filteredPlacements.length === 0 ? (
          <EmptyState
            icon={<Award size={28} />}
            title="No placements found"
            description={
              placements.length === 0
                ? "Accepted offers and joined candidates will automatically appear here with CTC hike and time-to-hire analytics."
                : "No placements match the current search or filter criteria."
            }
            action={
              placements.length > 0 ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearchQuery("")
                    setDepartmentFilter("ALL")
                    setSourceFilter("ALL")
                  }}
                >
                  Clear Filters
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-600">
              <thead className="bg-gray-50 text-gray-800 font-bold uppercase text-[10px] tracking-wider border-b border-gray-200">
                <tr>
                  <th className="py-2.5 px-3">Candidate</th>
                  <th className="py-2.5 px-3">Role & Department</th>
                  <th className="py-2.5 px-3">Source</th>
                  <th className="py-2.5 px-3">Previous CTC</th>
                  <th className="py-2.5 px-3">Offered CTC</th>
                  <th className="py-2.5 px-3">Hike %</th>
                  <th className="py-2.5 px-3">Time-to-Hire</th>
                  <th className="py-2.5 px-3">Joining Date</th>
                  <th className="py-2.5 px-3">Guarantee Period</th>
                  <th className="py-2.5 px-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filteredPlacements.map((p) => (
                  <tr key={p.id} className="hover:bg-gray-50/70 transition">
                    <td className="py-3 px-3">
                      <strong className="text-gray-900 block text-sm">{p.candidateName}</strong>
                      <span className="text-gray-400 text-[11px]">Recruiter: {p.recruiter}</span>
                    </td>
                    <td className="py-3 px-3">
                      <span className="text-gray-800 font-semibold block">{p.roleTitle}</span>
                      <span className="text-gray-400 text-[11px]">{p.department}</span>
                    </td>
                    <td className="py-3 px-3">
                      <Badge tone="blue">{p.source}</Badge>
                    </td>
                    <td className="py-3 px-3 font-mono text-gray-600">
                      {formatLakhs(p.previousCtcLakhs)}
                    </td>
                    <td className="py-3 px-3 font-mono font-bold text-emerald-700">
                      {p.offeredCtcDisplay}
                    </td>
                    <td className="py-3 px-3 font-mono font-bold">
                      {p.ctcHikePercent !== null ? (
                        <span className={p.ctcHikePercent >= 0 ? "text-emerald-700" : "text-amber-700"}>
                          {p.ctcHikePercent >= 0 ? `+${p.ctcHikePercent.toFixed(1)}%` : `${p.ctcHikePercent.toFixed(1)}%`}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="py-3 px-3 font-mono">
                      {p.timeToHireDays !== null ? `${Math.round(p.timeToHireDays)}d` : "—"}
                    </td>
                    <td className="py-3 px-3">{p.joiningDate}</td>
                    <td className="py-3 px-3 min-w-[205px]">
                      {(() => {
                        const cfg = guaranteeConfigs[p.id] ?? {
                          confirmedStartDate: toIsoDateInput(p.joiningDate),
                          guaranteeDays: 90,
                        }
                        const endIso = computeGuaranteeEndIso(cfg.confirmedStartDate, cfg.guaranteeDays)
                        return (
                          <div className="space-y-1">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="date"
                                aria-label={`Confirmed start date for ${p.candidateName}`}
                                className="input h-7 px-1.5 py-0 text-[11px] w-[122px]"
                                value={cfg.confirmedStartDate}
                                onChange={(e) =>
                                  updateGuaranteeConfig(
                                    p.id,
                                    { confirmedStartDate: e.target.value },
                                    p.joiningDate,
                                  )
                                }
                              />
                              <select
                                aria-label={`Guarantee days for ${p.candidateName}`}
                                className="input h-7 px-1 py-0 text-[11px] w-[62px]"
                                value={cfg.guaranteeDays}
                                onChange={(e) =>
                                  updateGuaranteeConfig(
                                    p.id,
                                    { guaranteeDays: Number(e.target.value) || 90 },
                                    p.joiningDate,
                                  )
                                }
                              >
                                <option value={30}>30d</option>
                                <option value={60}>60d</option>
                                <option value={90}>90d</option>
                                <option value={180}>180d</option>
                              </select>
                            </div>
                            <div className="text-[11px] font-mono text-gray-600">
                              {endIso ? `Ends ${endIso}` : "Confirm start date"}
                            </div>
                          </div>
                        )
                      })()}
                    </td>
                    <td className="py-3 px-3">
                      <div className="space-y-1">
                        <Badge tone={p.status === "Joined" || p.status === "Accepted" ? "green" : "blue"}>
                          {p.status}
                        </Badge>
                        {replacements[p.id] && (
                          <div className="text-[10px] text-amber-800 font-medium">
                            Replacement · Fee ref: {replacements[p.id].feeReference} (Start{" "}
                            {replacements[p.id].replacementStartDate})
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* MC-117: Link replacement placement & MC-120: Partner splits */}
      {placements.length > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-5 space-y-3 text-xs">
            <div>
              <strong className="text-sm text-gray-900 block">Link Replacement Placement (local)</strong>
              <p className="text-gray-500 mt-0.5">
                Link a replacement to the original placement without counting a second paid placement. Shares original fee reference.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label>
                Replacement placement
                <select
                  aria-label="Replacement placement"
                  className="input w-full mt-0.5 text-xs"
                  value={repTargetId}
                  onChange={(e) => setRepTargetId(e.target.value)}
                >
                  <option value="">Choose placement</option>
                  {placements.map((p) => (
                    <option key={p.id} value={p.id}>{p.candidateName} · {p.roleTitle}</option>
                  ))}
                </select>
              </label>
              <label>
                Original placement
                <select
                  aria-label="Original placement"
                  className="input w-full mt-0.5 text-xs"
                  value={repOriginalId}
                  onChange={(e) => setRepOriginalId(e.target.value)}
                >
                  <option value="">Choose original</option>
                  {placements
                    .filter((p) => p.id !== repTargetId)
                    .map((p) => (
                      <option key={p.id} value={p.id}>{p.candidateName} · {p.roleTitle}</option>
                    ))}
                </select>
              </label>
              <label>
                Original fee reference
                <Input
                  className="mt-0.5 text-xs"
                  placeholder="e.g. FEE-2026-0042"
                  value={repFeeRef}
                  onChange={(e) => setRepFeeRef(e.target.value)}
                />
              </label>
              <label>
                Replacement start date
                <Input
                  type="date"
                  className="mt-0.5 text-xs"
                  value={repStartDate}
                  onChange={(e) => setRepStartDate(e.target.value)}
                />
              </label>
            </div>
            <Button
              variant="secondary"
              disabled={!repTargetId || !repOriginalId || repTargetId === repOriginalId || !repFeeRef.trim() || !repStartDate}
              onClick={linkReplacement}
            >
              Link replacement (0 extra paid placement)
            </Button>
          </Card>

          <Card className="p-5 space-y-3 text-xs">
            <div>
              <strong className="text-sm text-gray-900 block">Partner Placement Splits (local)</strong>
              <p className="text-gray-500 mt-0.5">
                Splits among sourcing, interviewing, and closing partners must add to 100% before finalizing.
              </p>
            </div>
            <label className="block">
              Placement
              <select
                aria-label="Placement for partner split"
                className="input w-full mt-0.5 text-xs"
                value={splitPlacementId}
                onChange={(e) => setSplitPlacementId(e.target.value)}
              >
                <option value="">Choose placement</option>
                {placements.map((p) => (
                  <option key={p.id} value={p.id}>{p.candidateName} · {p.roleTitle}</option>
                ))}
              </select>
            </label>
            {splitPlacementId && (() => {
              const s = splits[splitPlacementId] ?? { sourcing: 0, interviewing: 0, closing: 0, finalized: false }
              const total = Number(s.sourcing) + Number(s.interviewing) + Number(s.closing)
              const valid = total === 100
              return (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-3 gap-2">
                    <label>
                      Sourcing %
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        disabled={s.finalized}
                        value={String(s.sourcing)}
                        onChange={(e) => updateSplit(splitPlacementId, { sourcing: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </label>
                    <label>
                      Interviewing %
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        disabled={s.finalized}
                        value={String(s.interviewing)}
                        onChange={(e) => updateSplit(splitPlacementId, { interviewing: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </label>
                    <label>
                      Closing %
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        disabled={s.finalized}
                        value={String(s.closing)}
                        onChange={(e) => updateSplit(splitPlacementId, { closing: Math.max(0, Number(e.target.value) || 0) })}
                      />
                    </label>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Badge tone={s.finalized ? "green" : valid ? "blue" : "amber"}>
                      Total: {total}% / 100%{s.finalized ? " · Finalized" : ""}
                    </Badge>
                    {s.finalized ? (
                      <Button variant="ghost" onClick={() => updateSplit(splitPlacementId, { finalized: false })}>
                        Reopen split
                      </Button>
                    ) : (
                      <Button variant="secondary" disabled={!valid} onClick={() => finalizeSplit(splitPlacementId)}>
                        Finalize placement split
                      </Button>
                    )}
                  </div>
                </div>
              )
            })()}
          </Card>
        </div>
      )}

      <EmployerExtrasPanel />
      {/* Global Toast */}
      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>
            ×
          </Button>
        </div>
      )}
    </div>
  )
}

export default EmployerPlacementsPage

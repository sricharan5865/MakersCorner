import { useEffect, useMemo, useState } from "react"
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
  const str = value === null || value === undefined ? "" : String(value)
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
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
      fetch("/api/placements", { headers, credentials: "include" }).then(async (res) => {
        if (!res.ok) throw new Error(`Placements request failed (${res.status})`)
        return res.json()
      }),
      fetch("/api/placements/analytics", { headers, credentials: "include" })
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
            Confirmed hires & joiners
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
                    <td className="py-3 px-3">
                      <Badge tone={p.status === "Joined" || p.status === "Accepted" ? "green" : "blue"}>
                        {p.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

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

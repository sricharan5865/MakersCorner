import { useEffect, useMemo, useState, type FormEvent } from "react"
import { Badge, Button, Card, Input } from "./ui"
import { getToken } from "../lib/authToken"
import { useAppState } from "../context/AppStateContext"
import { useInterviewCalendar } from "../context/InterviewCalendarContext"

type Plan = {
  targetHires: number; targetDate: string; weeklyCapacity: number; interviewToHire: number
  sourcingCost: number; assessmentCost: number; agencyCost: number; otherCost: number
}
type LocationAllocation = { id: string; location: string; seats: number }
type HiringType = "unspecified" | "replacement" | "growth"
type HiringWave = { id: string; name: string; targetSeats: number; filledSeats: number }
type ClosedJobRecord = {
  closedAt: string
  targetOpenings: number
  filledHires: number
  unmetHeadcount: number
}
type StaffingScenario = {
  id: string
  name: string
  sourceRoleTitle: string
  targetHires: number
  weeklyCapacity: number
  interviewToHire: number
  actualInterviewsPerHire: number | null
  noticePeriodDays: number
  createdAt: string
}
type JobPlanExtras = {
  plannedStartDate?: string
  noticePeriodDays?: number
  hiringType?: HiringType
  waves?: HiringWave[]
  actualCompletedInterviews?: number
  actualHires?: number
  closedRecord?: ClosedJobRecord
}
type Calculation = {
  days: number; requiredInterviews: number; availableInterviews: number; recordedCost: number
  hires: number; feasible: boolean; costPerHire: number | null
}
type JobPlan = { id: string; title: string; hires: number; plan: Plan | null; calculation: Calculation | null }

const ALLOCATIONS_STORAGE_KEY = "mc_hiring_plan_location_allocations_v1"
const EXTRAS_STORAGE_KEY = "mc_hiring_plan_extras_v1"
const SCENARIOS_STORAGE_KEY = "mc_hiring_scenarios_v1"

function loadScenarios(): StaffingScenario[] {
  try {
    const raw = localStorage.getItem(SCENARIOS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as StaffingScenario[]) : []
  } catch {
    return []
  }
}

function saveScenarios(list: StaffingScenario[]) {
  try {
    localStorage.setItem(SCENARIOS_STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Ignore storage errors
  }
}

function loadAllAllocations(): Record<string, LocationAllocation[]> {
  try {
    const raw = localStorage.getItem(ALLOCATIONS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object") return {}
    return parsed as Record<string, LocationAllocation[]>
  } catch {
    return {}
  }
}

function saveAllAllocations(map: Record<string, LocationAllocation[]>) {
  try {
    localStorage.setItem(ALLOCATIONS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Ignore storage errors
  }
}

function loadAllExtras(): Record<string, JobPlanExtras> {
  try {
    const raw = localStorage.getItem(EXTRAS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    if (!parsed || typeof parsed !== "object") return {}
    return parsed as Record<string, JobPlanExtras>
  } catch {
    return {}
  }
}

function saveAllExtras(map: Record<string, JobPlanExtras>) {
  try {
    localStorage.setItem(EXTRAS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Ignore storage errors
  }
}

function subtractDaysFromYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number)
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return ""
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() - Math.max(0, Math.floor(days)))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`
}

function getMondayStart(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate())
  const day = d.getDay()
  const diff = (day === 0 ? -6 : 1) - day
  d.setDate(d.getDate() + diff)
  return d
}

function toYmdLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

const REQUEST_TIMEOUT_MS = 15_000

async function planRequest<T>(path: string, method = "GET", body?: Plan, signal?: AbortSignal): Promise<T> {
  const token = getToken()
  const controller = new AbortController()
  const onExternalAbort = () => controller.abort()
  if (signal?.aborted) {
    controller.abort()
  } else {
    signal?.addEventListener("abort", onExternalAbort, { once: true })
  }
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  try {
    const res = await fetch(`/api/hiring-plans${path}`, {
      method, credentials: "include", signal: controller.signal,
      headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    const data = (await res.json().catch(() => ({}))) as T & { error?: string }
    if (!res.ok) throw new Error(data?.error || `Unable to update hiring plan (HTTP ${res.status}).`)
    return data
  } finally {
    window.clearTimeout(timeoutId)
    signal?.removeEventListener("abort", onExternalAbort)
  }
}
function formatLocalYmd(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}
function initialPlan(): Plan {
  return {
    targetHires: 1, targetDate: formatLocalYmd(new Date(Date.now() + 30 * 86400000)),
    weeklyCapacity: 5, interviewToHire: 25, sourcingCost: 0, assessmentCost: 0, agencyCost: 0, otherCost: 0,
  }
}

export function EmployerHiringPlanner() {
  const { jobsList } = useAppState("jobs")
  const { availabilities, events } = useInterviewCalendar()
  const [jobs, setJobs] = useState<JobPlan[]>([])
  const [jobId, setJobId] = useState("")
  const [plan, setPlan] = useState<Plan>(initialPlan)
  const [numericDrafts, setNumericDrafts] = useState<Partial<Record<Exclude<keyof Plan, "targetDate">, string>>>({})
  const [allocationsMap, setAllocationsMap] = useState<Record<string, LocationAllocation[]>>(() => loadAllAllocations())
  const [extrasMap, setExtrasMap] = useState<Record<string, JobPlanExtras>>(() => loadAllExtras())
  const [newAllocLocation, setNewAllocLocation] = useState("")
  const [newAllocSeats, setNewAllocSeats] = useState("1")
  const [allocMessage, setAllocMessage] = useState("")
  const [newWaveName, setNewWaveName] = useState("")
  const [newWaveSeats, setNewWaveSeats] = useState("1")
  const [scenarios, setScenarios] = useState<StaffingScenario[]>(() => loadScenarios())
  const [closeTargetDraft, setCloseTargetDraft] = useState("")
  const [closeFilledDraft, setCloseFilledDraft] = useState("")
  const [scenarioMessage, setScenarioMessage] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [loaded, setLoaded] = useState(false)

  function updateExtrasForJob(targetJobId: string, patch: Partial<JobPlanExtras>) {
    if (!targetJobId) return
    setExtrasMap((prev) => {
      const updated = {
        ...prev,
        [targetJobId]: { ...(prev[targetJobId] ?? {}), ...patch },
      }
      saveAllExtras(updated)
      return updated
    })
  }

  // MC-031: Count active postings separately from total open seats across them.
  const activePostingsSummary = useMemo(() => {
    const active = jobsList.filter((j) => j.status === "Active")
    const openSeats = active.reduce((sum, j) => sum + Math.max(1, Number(j.openings) || 1), 0)
    return { activePostings: active.length, openSeats }
  }, [jobsList])

  // MC-035: Workforce mix report separating replacement hires from growth (local).
  const workforceMix = useMemo(() => {
    const summary = {
      replacement: { jobs: 0, seats: 0 },
      growth: { jobs: 0, seats: 0 },
      unspecified: { jobs: 0, seats: 0 },
    }
    for (const job of jobs) {
      const type: HiringType = extrasMap[job.id]?.hiringType || "unspecified"
      const seats = Math.max(1, Number(job.plan?.targetHires ?? 1) || 1)
      summary[type].jobs += 1
      summary[type].seats += seats
    }
    return summary
  }, [jobs, extrasMap])

  // MC-034: Stage + week capacity model using actual panel availability windows.
  const stageWeekCapacity = useMemo(() => {
    const todayMonday = getMondayStart(new Date())
    const weeks = Array.from({ length: 4 }, (_, i) => {
      const start = new Date(todayMonday)
      start.setDate(todayMonday.getDate() + i * 7)
      const end = new Date(start)
      end.setDate(start.getDate() + 6)
      return { key: toYmdLocal(start), start, end }
    })

    const stages = Array.from(
      new Set([
        "Technical Architecture",
        "Hiring Manager",
        "Portfolio Review",
        ...availabilities.map((a) => a.roundType).filter(Boolean),
      ]),
    )

    return stages.map((stage) => ({
      stage,
      weeks: weeks.map((wk) => {
        const matching = availabilities.filter((av) => {
          if (av.roundType !== stage) return false
          const avDate = new Date(av.year, av.month, av.day)
          return avDate >= wk.start && avDate <= wk.end
        })
        const openSlots = matching.reduce(
          (sum, av) => sum + av.slots.filter((s) => s.status === "available").length,
          0,
        )
        const totalSlots = matching.reduce((sum, av) => sum + av.slots.length, 0)
        return {
          weekKey: wk.key,
          openSlots,
          totalSlots,
          gap: openSlots === 0,
        }
      }),
    }))
  }, [availabilities])

  useEffect(() => {
    let active = true
    const controller = new AbortController()
    void planRequest<{ jobs: JobPlan[] }>("", "GET", undefined, controller.signal)
      .then((data) => { if (active) { setJobs(data.jobs); setLoaded(true) } })
      .catch((err: unknown) => {
        if (active && !controller.signal.aborted) {
          setMessage(err instanceof Error ? err.message : "Unable to load plans.")
        }
      })
    return () => { active = false; controller.abort() }
  }, [])
  const selected = jobs.find((job) => job.id === jobId)
  const selectedAllocations = jobId ? allocationsMap[jobId] ?? [] : []
  const selectedExtras: JobPlanExtras = jobId ? extrasMap[jobId] ?? {} : {}
  const plannedStartDate = selectedExtras.plannedStartDate || plan.targetDate
  const noticePeriodDays = Number.isFinite(selectedExtras.noticePeriodDays)
    ? Math.max(0, Number(selectedExtras.noticePeriodDays))
    : 30
  const lastDateToStartInterviews = subtractDaysFromYmd(plannedStartDate, noticePeriodDays)
  const hiringType: HiringType = selectedExtras.hiringType || "unspecified"
  const selectedWaves = selectedExtras.waves ?? []

  // MC-038: Compare planned vs actual interviews per hire for closed/hired requisitions.
  const completedCalendarInterviewsForSelected = selected
    ? events.filter(
        (ev) =>
          ev.status === "Completed" &&
          ev.role.trim().toLowerCase() === selected.title.trim().toLowerCase(),
      ).length
    : 0
  const effectiveActualCompleted =
    typeof selectedExtras.actualCompletedInterviews === "number"
      ? selectedExtras.actualCompletedInterviews
      : completedCalendarInterviewsForSelected
  const effectiveActualHires =
    typeof selectedExtras.actualHires === "number"
      ? selectedExtras.actualHires
      : (selected?.hires ?? 0)
  const plannedInterviewsPerHire =
    plan.interviewToHire > 0 ? Math.round((100 / plan.interviewToHire) * 10) / 10 : null
  const actualInterviewsPerHire =
    effectiveActualHires > 0
      ? Math.round((effectiveActualCompleted / effectiveActualHires) * 10) / 10
      : null

  function addWave() {
    if (!jobId) return
    const name = newWaveName.trim() || `Wave ${selectedWaves.length + 1}`
    const targetSeats = Math.max(1, Math.floor(Number(newWaveSeats) || 1))
    const nextWaves: HiringWave[] = [
      ...selectedWaves,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        targetSeats,
        filledSeats: 0,
      },
    ]
    updateExtrasForJob(jobId, { waves: nextWaves })
    setNewWaveName("")
    setNewWaveSeats("1")
  }

  function updateWaveFilled(waveId: string, nextFilled: number) {
    if (!jobId) return
    const nextWaves = selectedWaves.map((w) => {
      if (w.id !== waveId) return w
      const clamped = Math.max(0, Math.min(w.targetSeats, Math.floor(nextFilled)))
      return { ...w, filledSeats: clamped }
    })
    updateExtrasForJob(jobId, { waves: nextWaves })
  }

  function removeWave(waveId: string) {
    if (!jobId) return
    updateExtrasForJob(jobId, { waves: selectedWaves.filter((w) => w.id !== waveId) })
  }

  // MC-039: Record closing outcome with unmet headcount shown separately.
  function closeSelectedJob() {
    if (!jobId || !selected) return
    const targetOpenings = Math.max(
      1,
      Math.floor(Number(closeTargetDraft !== "" ? closeTargetDraft : plan.targetHires) || 1),
    )
    const filledHires = Math.max(
      0,
      Math.floor(Number(closeFilledDraft !== "" ? closeFilledDraft : effectiveActualHires) || 0),
    )
    const unmetHeadcount = Math.max(0, targetOpenings - filledHires)
    updateExtrasForJob(jobId, {
      closedRecord: {
        closedAt: new Date().toISOString(),
        targetOpenings,
        filledHires,
        unmetHeadcount,
      },
    })
    setScenarioMessage(
      `Closed "${selected.title}" locally: ${filledHires} filled · ${unmetHeadcount} unfilled opening(s) recorded.`,
    )
  }

  function reopenSelectedJob() {
    if (!jobId) return
    updateExtrasForJob(jobId, { closedRecord: undefined })
    setScenarioMessage("Requisition reopened locally.")
  }

  // MC-040: Create reusable staffing scenario containing rates only (no applicant names).
  function saveReusableScenario() {
    if (!jobId || !selected) return
    const scenario: StaffingScenario = {
      id: `scn-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${selected.title} template`,
      sourceRoleTitle: selected.title,
      targetHires: Math.max(1, Number(plan.targetHires) || 1),
      weeklyCapacity: Math.max(1, Number(plan.weeklyCapacity) || 1),
      interviewToHire: Math.max(1, Math.min(100, Number(plan.interviewToHire) || 25)),
      actualInterviewsPerHire,
      noticePeriodDays,
      createdAt: new Date().toISOString(),
    }
    const next = [scenario, ...scenarios]
    setScenarios(next)
    saveScenarios(next)
    setScenarioMessage(
      `Saved reusable scenario "${scenario.name}" with conversion rates only (no applicant names).`,
    )
  }

  function applyScenario(scenario: StaffingScenario) {
    if (!jobId) return
    setPlan((prev) => ({
      ...prev,
      targetHires: scenario.targetHires,
      weeklyCapacity: scenario.weeklyCapacity,
      interviewToHire: scenario.interviewToHire,
    }))
    setNumericDrafts({})
    updateExtrasForJob(jobId, { noticePeriodDays: scenario.noticePeriodDays })
    setScenarioMessage(`Applied rates from "${scenario.name}" to the current plan.`)
  }

  function deleteScenario(scenarioId: string) {
    const next = scenarios.filter((s) => s.id !== scenarioId)
    setScenarios(next)
    saveScenarios(next)
  }

  const allocatedSeatsTotal = selectedAllocations.reduce((sum, item) => sum + Math.max(0, Number(item.seats) || 0), 0)
  const approvedOpeningsLimit = Math.max(1, Number(plan.targetHires) || 1)
  const allocationExceeded = allocatedSeatsTotal > approvedOpeningsLimit
  const remainingSeats = approvedOpeningsLimit - allocatedSeatsTotal

  function persistAllocationsForJob(targetJobId: string, nextList: LocationAllocation[]) {
    setAllocationsMap((prev) => {
      const updated = { ...prev, [targetJobId]: nextList }
      saveAllAllocations(updated)
      return updated
    })
  }

  function addLocationAllocation() {
    if (!jobId) return
    const loc = newAllocLocation.trim()
    const seats = Math.max(1, Math.floor(Number(newAllocSeats) || 0))
    if (!loc) {
      setAllocMessage("Enter a location name before adding an allocation.")
      return
    }
    if (allocatedSeatsTotal + seats > approvedOpeningsLimit) {
      setAllocMessage(
        `Rejected: allocating ${seats} seat(s) to ${loc} would bring total to ${allocatedSeatsTotal + seats}, exceeding the shared limit of ${approvedOpeningsLimit} approved opening(s).`,
      )
      return
    }
    const nextList: LocationAllocation[] = [
      ...selectedAllocations,
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, location: loc, seats },
    ]
    persistAllocationsForJob(jobId, nextList)
    setNewAllocLocation("")
    setNewAllocSeats("1")
    setAllocMessage(`Allocated ${seats} opening(s) to ${loc}. Saved locally in this browser.`)
  }

  function updateAllocationSeats(allocId: string, rawSeats: number) {
    if (!jobId) return
    const seats = Math.max(1, Math.floor(Number(rawSeats) || 1))
    const otherTotal = selectedAllocations
      .filter((item) => item.id !== allocId)
      .reduce((sum, item) => sum + Math.max(0, Number(item.seats) || 0), 0)
    if (otherTotal + seats > approvedOpeningsLimit) {
      setAllocMessage(
        `Rejected: total allocated seats (${otherTotal + seats}) would exceed the shared limit of ${approvedOpeningsLimit} approved opening(s).`,
      )
      return
    }
    const nextList = selectedAllocations.map((item) => (item.id === allocId ? { ...item, seats } : item))
    persistAllocationsForJob(jobId, nextList)
    setAllocMessage("Location allocation updated locally.")
  }

  function removeLocationAllocation(allocId: string) {
    if (!jobId) return
    const nextList = selectedAllocations.filter((item) => item.id !== allocId)
    persistAllocationsForJob(jobId, nextList)
    setAllocMessage("Location allocation removed.")
  }

  function selectJob(id: string) {
    setJobId(id)
    setPlan(jobs.find((job) => job.id === id)?.plan || initialPlan())
    setNumericDrafts({})
    setMessage("")
    setAllocMessage("")
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!jobId) return
    if (allocationExceeded) {
      setMessage(
        `Cannot save plan: location allocations (${allocatedSeatsTotal}) exceed the shared limit of ${approvedOpeningsLimit} approved opening(s).`,
      )
      return
    }
    setBusy(true); setMessage("")
    try {
      const result = await planRequest<{ plan: Plan; calculation: Calculation }>(`/${encodeURIComponent(jobId)}`, "PUT", plan)
      setJobs((prev) => prev.map((job) => job.id === jobId ? { ...job, ...result } : job))
      setMessage("Hiring plan saved.")
    } catch (err) { setMessage(err instanceof Error ? err.message : "Unable to save plan.") }
    finally { setBusy(false) }
  }
  const numericFields: Array<{ key: Exclude<keyof Plan, "targetDate">; label: string; min: number; max?: number }> = [
    { key: "targetHires", label: "Additional target hires (approved openings limit)", min: 1 },
    { key: "weeklyCapacity", label: "Interviews per week", min: 1 },
    { key: "interviewToHire", label: "Expected interview-to-hire (%)", min: 1, max: 100 },
    { key: "sourcingCost", label: "Sourcing spend (INR)", min: 0 },
    { key: "assessmentCost", label: "Assessment spend (INR)", min: 0 },
    { key: "agencyCost", label: "Agency spend (INR)", min: 0 },
    { key: "otherCost", label: "Other spend (INR)", min: 0 },
  ]
  const calculation = selected?.calculation
  return <Card className="p-5 space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="text-lg font-semibold">Hiring feasibility and cost</h2>
        <p className="text-sm text-[var(--muted)]">Estimate interview capacity using your assumptions. Cost per hire uses recorded spend and current hired or joined applications.</p>
      </div>
      {/* MC-031: Open seats beside active postings count */}
      <div className="flex items-center gap-3 rounded-lg border border-[var(--border)] bg-slate-50 px-3 py-2 text-xs">
        <div>
          <span className="text-slate-500">Active postings</span>
          <strong className="ml-1.5 text-sm text-slate-900">{activePostingsSummary.activePostings}</strong>
        </div>
        <span className="text-slate-300">|</span>
        <div>
          <span className="text-slate-500">Open seats</span>
          <strong className="ml-1.5 text-sm text-blue-700">{activePostingsSummary.openSeats}</strong>
        </div>
      </div>
    </div>
    <label className="block text-sm">Requisition
      <select className="input block w-full" value={jobId} onChange={(e) => selectJob(e.target.value)}>
        <option value="">Choose a job</option>
        {jobs.map((job) => <option key={job.id} value={job.id}>{job.title}</option>)}
      </select>
    </label>
    {selected && <form onSubmit={save} className="space-y-3">
      <div className="grid gap-3 md:grid-cols-2">
        <label className="text-sm">Target date
          <Input type="date" required value={plan.targetDate} onChange={(e) => setPlan({ ...plan, targetDate: e.target.value })} />
        </label>
        {numericFields.map(({ key, label, min, max }) => <label className="text-sm" key={key}>{label}
          <Input type="number" min={min} max={max} step={key === "interviewToHire" ? "any" : 1} required
            value={numericDrafts[key] ?? String(plan[key])}
            onChange={(e) => {
              const raw = e.target.value
              setNumericDrafts((prev) => ({ ...prev, [key]: raw }))
              if (raw.trim() !== "") {
                const parsed = Number(raw)
                if (Number.isFinite(parsed)) setPlan((prev) => ({ ...prev, [key]: parsed }))
              }
            }} />
        </label>)}
      </div>

      {/* MC-032: Location allocations with shared total limit */}
      <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-slate-50/70 p-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong className="text-slate-900">Location opening allocations</strong>
            <p className="text-xs text-[var(--muted)]">
              Shared total limit: {approvedOpeningsLimit} approved opening(s). Saved locally in this browser.
            </p>
          </div>
          <span className={`text-xs font-semibold ${allocationExceeded ? "text-red-700" : "text-slate-700"}`}>
            Allocated: {allocatedSeatsTotal} / {approvedOpeningsLimit}
            {remainingSeats >= 0 ? ` (${remainingSeats} remaining)` : ` (${Math.abs(remainingSeats)} over limit)`}
          </span>
        </div>

        {allocationExceeded && (
          <p role="alert" className="rounded border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs font-medium text-red-700">
            Allocations ({allocatedSeatsTotal}) exceed the shared limit of {approvedOpeningsLimit} approved opening(s). Reduce location seats before saving.
          </p>
        )}

        {selectedAllocations.length > 0 && (
          <div className="space-y-1.5">
            {selectedAllocations.map((alloc) => (
              <div key={alloc.id} className="flex items-center justify-between gap-2 rounded bg-white px-2.5 py-1.5 border border-slate-200">
                <span className="font-medium text-slate-800">{alloc.location}</span>
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={1}
                    max={approvedOpeningsLimit}
                    aria-label={`Seats for ${alloc.location}`}
                    className="w-20 h-8 text-xs"
                    value={String(alloc.seats)}
                    onChange={(e) => updateAllocationSeats(alloc.id, Number(e.target.value))}
                  />
                  <Button type="button" variant="ghost" className="h-8 px-2 text-xs text-red-600" onClick={() => removeLocationAllocation(alloc.id)}>
                    Remove
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2 pt-1">
          <label className="text-xs flex-1 min-w-[160px]">
            Location
            <Input
              placeholder="e.g. Bengaluru"
              value={newAllocLocation}
              onChange={(e) => setNewAllocLocation(e.target.value)}
            />
          </label>
          <label className="text-xs w-24">
            Seats
            <Input
              type="number"
              min={1}
              value={newAllocSeats}
              onChange={(e) => setNewAllocSeats(e.target.value)}
            />
          </label>
          <Button type="button" variant="secondary" onClick={addLocationAllocation}>
            Add allocation
          </Button>
        </div>

        {allocMessage && <p role="status" className="text-xs text-slate-700">{allocMessage}</p>}
      </div>

      {/* MC-033: Last date to start interviews using planned start date and notice period */}
      <div className="space-y-2 rounded-lg border border-[var(--border)] bg-slate-50/70 p-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong className="text-slate-900">Interview start cutoff</strong>
            <p className="text-xs text-[var(--muted)]">Calculated locally using planned start date and typical notice period.</p>
          </div>
          <Badge tone={lastDateToStartInterviews ? "blue" : "neutral"}>
            Last date to start: {lastDateToStartInterviews || "—"}
          </Badge>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs">
            Planned start date
            <Input
              type="date"
              value={plannedStartDate}
              onChange={(e) => updateExtrasForJob(jobId, { plannedStartDate: e.target.value })}
            />
          </label>
          <label className="text-xs">
            Typical notice period (days)
            <Input
              type="number"
              min={0}
              value={String(noticePeriodDays)}
              onChange={(e) =>
                updateExtrasForJob(jobId, {
                  noticePeriodDays: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                })
              }
            />
          </label>
        </div>
      </div>

      {/* MC-035: Record whether job replaces a departing employee or expands a team */}
      <div className="space-y-2 rounded-lg border border-[var(--border)] bg-slate-50/70 p-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong className="text-slate-900">Headcount reason</strong>
            <p className="text-xs text-[var(--muted)]">Saved locally in this browser for the workforce mix report below.</p>
          </div>
          <Badge tone={hiringType === "growth" ? "green" : hiringType === "replacement" ? "amber" : "neutral"}>
            {hiringType === "growth" ? "Growth" : hiringType === "replacement" ? "Replacement / Backfill" : "Unspecified"}
          </Badge>
        </div>
        <select
          className="input block w-full text-sm"
          aria-label="Headcount reason"
          value={hiringType}
          onChange={(e) => updateExtrasForJob(jobId, { hiringType: e.target.value as HiringType })}
        >
          <option value="unspecified">Unspecified</option>
          <option value="replacement">Replacement (departing employee / backfill)</option>
          <option value="growth">Growth (new headcount / team expansion)</option>
        </select>
      </div>

      {/* MC-037: Split a multi-opening requisition into separately tracked hiring waves */}
      <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-slate-50/70 p-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong className="text-slate-900">Hiring waves</strong>
            <p className="text-xs text-[var(--muted)]">Track multi-opening requisitions in separate waves. Saved locally in this browser.</p>
          </div>
          <span className="text-xs font-semibold text-slate-700">
            Open waves: {selectedWaves.filter((w) => w.filledSeats < w.targetSeats).length} ·{" "}
            Remaining seats: {selectedWaves.reduce((sum, w) => sum + Math.max(0, w.targetSeats - w.filledSeats), 0)}
          </span>
        </div>

        {selectedWaves.length > 0 && (
          <div className="space-y-1.5">
            {selectedWaves.map((wave) => {
              const remaining = Math.max(0, wave.targetSeats - wave.filledSeats)
              const isFilled = remaining === 0
              return (
                <div key={wave.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white px-2.5 py-2 border border-slate-200 text-xs">
                  <div className="flex items-center gap-2">
                    <strong className="text-slate-900">{wave.name}</strong>
                    <Badge tone={isFilled ? "green" : "blue"}>{isFilled ? "Filled" : "Open"}</Badge>
                    <span className="text-slate-600">
                      {wave.filledSeats} / {wave.targetSeats} filled ({remaining} remaining)
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-7 px-2 text-xs"
                      disabled={wave.filledSeats <= 0}
                      onClick={() => updateWaveFilled(wave.id, wave.filledSeats - 1)}
                    >
                      −1
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      className="h-7 px-2 text-xs"
                      disabled={wave.filledSeats >= wave.targetSeats}
                      onClick={() => updateWaveFilled(wave.id, wave.filledSeats + 1)}
                    >
                      +1 filled
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-7 px-2 text-xs text-red-600"
                      onClick={() => removeWave(wave.id)}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2 pt-1">
          <label className="text-xs flex-1 min-w-[160px]">
            Wave name
            <Input
              placeholder="e.g. Wave 1 (Q2)"
              value={newWaveName}
              onChange={(e) => setNewWaveName(e.target.value)}
            />
          </label>
          <label className="text-xs w-24">
            Target seats
            <Input
              type="number"
              min={1}
              value={newWaveSeats}
              onChange={(e) => setNewWaveSeats(e.target.value)}
            />
          </label>
          <Button type="button" variant="secondary" onClick={addWave}>
            Add wave
          </Button>
        </div>
      </div>

      {/* MC-038: Planned vs actual interviews per hire */}
      <div className="space-y-2 rounded-lg border border-[var(--border)] bg-slate-50/70 p-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong className="text-slate-900">Planned vs actual interviews per hire</strong>
            <p className="text-xs text-[var(--muted)]">
              Defaults to completed calendar interviews ({completedCalendarInterviewsForSelected}) and recorded hires ({selected.hires}). Overrides saved locally.
            </p>
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="text-xs">
            Completed interviews (actual)
            <Input
              type="number"
              min={0}
              value={String(effectiveActualCompleted)}
              onChange={(e) =>
                updateExtrasForJob(jobId, {
                  actualCompletedInterviews: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                })
              }
            />
          </label>
          <label className="text-xs">
            Hires (actual)
            <Input
              type="number"
              min={0}
              value={String(effectiveActualHires)}
              onChange={(e) =>
                updateExtrasForJob(jobId, {
                  actualHires: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                })
              }
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-4 text-xs pt-1 text-slate-700">
          <span>
            Planned: <strong>{plannedInterviewsPerHire === null ? "—" : `${plannedInterviewsPerHire} interviews/hire`}</strong>
          </span>
          <span>
            Actual: <strong>{actualInterviewsPerHire === null ? "Unavailable (0 hires)" : `${actualInterviewsPerHire} interviews/hire`}</strong>
          </span>
          {plannedInterviewsPerHire !== null && actualInterviewsPerHire !== null && (
            <span>
              Variance:{" "}
              <strong>
                {actualInterviewsPerHire - plannedInterviewsPerHire >= 0 ? "+" : ""}
                {Math.round((actualInterviewsPerHire - plannedInterviewsPerHire) * 10) / 10}
              </strong>
            </span>
          )}
        </div>
      </div>

      <Button type="submit" disabled={busy || !loaded || allocationExceeded}>Save plan</Button>
    </form>}

    {/* MC-039 & MC-040: Close partially filled role (unmet headcount) & reusable rate-only scenarios */}
    {selected && (
      <div className="space-y-3 rounded-lg border border-[var(--border)] bg-slate-50/70 p-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong className="text-slate-900">Close partially filled role &amp; reusable scenario</strong>
            <p className="text-xs text-[var(--muted)]">
              Record unmet headcount separately when closing. Saved locally in this browser; copied scenarios contain rates only (no applicant names).
            </p>
          </div>
          {selectedExtras.closedRecord && (
            <Badge tone={selectedExtras.closedRecord.unmetHeadcount > 0 ? "amber" : "green"}>
              Closed · {selectedExtras.closedRecord.unmetHeadcount} unfilled opening(s)
            </Badge>
          )}
        </div>

        {selectedExtras.closedRecord ? (
          <div className="space-y-2 rounded border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-950">
            <div className="flex flex-wrap items-center gap-4">
              <span>Target openings: <strong>{selectedExtras.closedRecord.targetOpenings}</strong></span>
              <span>Filled hires: <strong>{selectedExtras.closedRecord.filledHires}</strong></span>
              <span>Unfilled openings: <strong>{selectedExtras.closedRecord.unmetHeadcount}</strong></span>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={saveReusableScenario}>
                Create reusable scenario (rates only)
              </Button>
              <Button type="button" variant="ghost" onClick={reopenSelectedJob}>
                Reopen locally
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs w-36">
              Target openings
              <Input
                type="number"
                min={1}
                value={closeTargetDraft !== "" ? closeTargetDraft : String(plan.targetHires)}
                onChange={(e) => setCloseTargetDraft(e.target.value)}
              />
            </label>
            <label className="text-xs w-36">
              Hires filled
              <Input
                type="number"
                min={0}
                value={closeFilledDraft !== "" ? closeFilledDraft : String(effectiveActualHires)}
                onChange={(e) => setCloseFilledDraft(e.target.value)}
              />
            </label>
            <Button type="button" variant="secondary" onClick={closeSelectedJob}>
              Close role &amp; record unmet
            </Button>
            <Button type="button" variant="ghost" onClick={saveReusableScenario}>
              Copy rates as scenario
            </Button>
          </div>
        )}
        {scenarioMessage && <p role="status" className="text-xs text-slate-700">{scenarioMessage}</p>}
      </div>
    )}

    {scenarios.length > 0 && (
      <div className="space-y-2 rounded-lg border border-[var(--border)] p-3.5 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong>Reusable staffing scenarios (local)</strong>
          <span className="text-xs text-[var(--muted)]">Historical conversion rates only — no applicant names</span>
        </div>
        <div className="space-y-1.5">
          {scenarios.map((scn) => (
            <div key={scn.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-white px-3 py-2 text-xs">
              <div>
                <strong className="text-slate-900">{scn.name}</strong>
                <span className="ml-2 text-slate-600">
                  {scn.interviewToHire}% interview-to-hire · {scn.weeklyCapacity}/wk capacity · {scn.noticePeriodDays}d notice
                  {scn.actualInterviewsPerHire !== null ? ` · ${scn.actualInterviewsPerHire} actual int/hire` : ""}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                {selected && (
                  <Button type="button" variant="secondary" className="h-7 px-2 text-xs" onClick={() => applyScenario(scn)}>
                    Apply rates
                  </Button>
                )}
                <Button type="button" variant="ghost" className="h-7 px-2 text-xs text-red-600" onClick={() => deleteScenario(scn.id)}>
                  Delete
                </Button>
              </div>
            </div>
          ))}
        </div>
      </div>
    )}
    {message && <p role="status" className="text-sm">{message}</p>}
    {calculation && <div className="space-y-1 rounded-lg border border-[var(--border)] p-3 text-sm">
      <strong>{calculation.feasible ? "Capacity meets target" : "Capacity falls short of target"}</strong>
      <p>{calculation.requiredInterviews} interviews required · {calculation.availableInterviews} available in {calculation.days} days</p>
      <p>Recorded spend ₹{calculation.recordedCost.toLocaleString("en-IN")} · {calculation.hires} hires</p>
      <p>Cost per hire {calculation.costPerHire === null ? "unavailable until a hire is recorded" : `₹${calculation.costPerHire.toLocaleString("en-IN")}`}</p>
    </div>}

    {/* MC-035: Workforce mix report separating replacement from growth */}
    <div className="space-y-2 rounded-lg border border-[var(--border)] p-3.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>Workforce mix report (local)</strong>
        <span className="text-xs text-[var(--muted)]">Separates replacement hires from growth</span>
      </div>
      <div className="grid gap-2 sm:grid-cols-3 text-xs">
        <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2">
          <div className="text-amber-800 font-semibold">Replacement / Backfill</div>
          <div className="text-sm font-bold text-amber-950">{workforceMix.replacement.jobs} job(s) · {workforceMix.replacement.seats} seat(s)</div>
        </div>
        <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-2">
          <div className="text-emerald-800 font-semibold">Growth / Expansion</div>
          <div className="text-sm font-bold text-emerald-950">{workforceMix.growth.jobs} job(s) · {workforceMix.growth.seats} seat(s)</div>
        </div>
        <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
          <div className="text-slate-700 font-semibold">Unspecified</div>
          <div className="text-sm font-bold text-slate-900">{workforceMix.unspecified.jobs} job(s) · {workforceMix.unspecified.seats} seat(s)</div>
        </div>
      </div>
    </div>

    {/* MC-034: Recruiter capacity by interview stage and week using actual panel availability */}
    <div className="space-y-2 rounded-lg border border-[var(--border)] p-3.5 text-sm">
      <div>
        <strong>Panel capacity by stage &amp; week</strong>
        <p className="text-xs text-[var(--muted)]">Based on live panel availability windows currently in the interview calendar.</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-left text-slate-600">
              <th className="py-1.5 pr-3">Stage</th>
              {stageWeekCapacity[0]?.weeks.map((wk) => (
                <th key={wk.weekKey} className="py-1.5 px-2">Week of {wk.weekKey}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {stageWeekCapacity.map((row) => (
              <tr key={row.stage} className="border-b border-slate-100">
                <td className="py-2 pr-3 font-medium text-slate-800">{row.stage}</td>
                {row.weeks.map((wk) => (
                  <td key={wk.weekKey} className="py-2 px-2">
                    {wk.gap ? (
                      <Badge tone="amber">Capacity gap (0 open)</Badge>
                    ) : (
                      <Badge tone="green">{wk.openSlots} open / {wk.totalSlots} total</Badge>
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  </Card>
}

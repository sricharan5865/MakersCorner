import { useEffect, useState, type FormEvent } from "react"
import { Button, Card, Input } from "./ui"
import { getToken } from "../lib/authToken"

type Plan = {
  targetHires: number; targetDate: string; weeklyCapacity: number; interviewToHire: number
  sourcingCost: number; assessmentCost: number; agencyCost: number; otherCost: number
}
type Calculation = {
  days: number; requiredInterviews: number; availableInterviews: number; recordedCost: number
  hires: number; feasible: boolean; costPerHire: number | null
}
type JobPlan = { id: string; title: string; hires: number; plan: Plan | null; calculation: Calculation | null }

async function planRequest<T>(path: string, method = "GET", body?: Plan): Promise<T> {
  const token = getToken()
  const res = await fetch(`/api/hiring-plans${path}`, {
    method, credentials: "include",
    headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json() as T & { error?: string }
  if (!res.ok) throw new Error(data.error || "Unable to update hiring plan.")
  return data
}
function initialPlan(): Plan {
  return {
    targetHires: 1, targetDate: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
    weeklyCapacity: 5, interviewToHire: 25, sourcingCost: 0, assessmentCost: 0, agencyCost: 0, otherCost: 0,
  }
}

export function EmployerHiringPlanner() {
  const [jobs, setJobs] = useState<JobPlan[]>([])
  const [jobId, setJobId] = useState("")
  const [plan, setPlan] = useState<Plan>(initialPlan)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [loaded, setLoaded] = useState(false)
  useEffect(() => {
    let active = true
    void planRequest<{ jobs: JobPlan[] }>("").then((data) => { if (active) { setJobs(data.jobs); setLoaded(true) } })
      .catch((err: unknown) => { if (active) setMessage(err instanceof Error ? err.message : "Unable to load plans.") })
    return () => { active = false }
  }, [])
  const selected = jobs.find((job) => job.id === jobId)
  function selectJob(id: string) {
    setJobId(id); setPlan(jobs.find((job) => job.id === id)?.plan || initialPlan()); setMessage("")
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (!jobId) return
    setBusy(true); setMessage("")
    try {
      const result = await planRequest<{ plan: Plan; calculation: Calculation }>(`/${encodeURIComponent(jobId)}`, "PUT", plan)
      setJobs((prev) => prev.map((job) => job.id === jobId ? { ...job, ...result } : job))
      setMessage("Hiring plan saved.")
    } catch (err) { setMessage(err instanceof Error ? err.message : "Unable to save plan.") }
    finally { setBusy(false) }
  }
  const numericFields: Array<{ key: Exclude<keyof Plan, "targetDate">; label: string; min: number; max?: number }> = [
    { key: "targetHires", label: "Additional target hires", min: 1 },
    { key: "weeklyCapacity", label: "Interviews per week", min: 1 },
    { key: "interviewToHire", label: "Expected interview-to-hire (%)", min: 1, max: 100 },
    { key: "sourcingCost", label: "Sourcing spend (INR)", min: 0 },
    { key: "assessmentCost", label: "Assessment spend (INR)", min: 0 },
    { key: "agencyCost", label: "Agency spend (INR)", min: 0 },
    { key: "otherCost", label: "Other spend (INR)", min: 0 },
  ]
  const calculation = selected?.calculation
  return <Card className="p-5 space-y-4">
    <h2 className="text-lg font-semibold">Hiring feasibility and cost</h2>
    <p className="text-sm text-[var(--muted)]">Estimate interview capacity using your assumptions. Cost per hire uses recorded spend and current hired or joined applications.</p>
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
            value={plan[key]} onChange={(e) => setPlan({ ...plan, [key]: Number(e.target.value) })} />
        </label>)}
      </div>
      <Button type="submit" disabled={busy || !loaded}>Save plan</Button>
    </form>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {calculation && <div className="space-y-1 rounded-lg border border-[var(--border)] p-3 text-sm">
      <strong>{calculation.feasible ? "Capacity meets target" : "Capacity falls short of target"}</strong>
      <p>{calculation.requiredInterviews} interviews required · {calculation.availableInterviews} available in {calculation.days} days</p>
      <p>Recorded spend ₹{calculation.recordedCost.toLocaleString("en-IN")} · {calculation.hires} hires</p>
      <p>Cost per hire {calculation.costPerHire === null ? "unavailable until a hire is recorded" : `₹${calculation.costPerHire.toLocaleString("en-IN")}`}</p>
    </div>}
  </Card>
}

import { useEffect, useState, type FormEvent } from "react"
import { Button, Card, Input } from "./ui"
import { candidateWorkspaceRequest } from "../lib/candidateWorkspace"

type Milestone = { id: string; title: string; done: boolean; dueDate: string }
type Update = { id: string; completed: number; total: number; skills: string[]; createdAt: string }
type Plan = { targetRole: string; targetDate: string; milestones: Milestone[]; updates: Update[] }
function newMilestone(title = ""): Milestone {
  return { id: crypto.randomUUID(), title, done: false, dueDate: "" }
}

export function CareerPlanWorkspace() {
  const [role, setRole] = useState("")
  const [date, setDate] = useState("")
  const [milestones, setMilestones] = useState<Milestone[]>([])
  const [updates, setUpdates] = useState<Update[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState("")
  const [reloadTick, setReloadTick] = useState(0)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  useEffect(() => {
    let active = true
    setLoadError("")
    void candidateWorkspaceRequest<{ plan: Plan | null }>("career-plan").then(({ plan }) => {
      if (!active) return
      setRole(plan?.targetRole || ""); setDate(plan?.targetDate || "")
      setMilestones(plan?.milestones || [
        newMilestone("Identify skills requested for the target role"),
        newMilestone("Complete a learning or practice project"),
        newMilestone("Review applications and update the plan"),
      ])
      setUpdates(plan?.updates || []); setLoaded(true)
    }).catch((err: unknown) => {
      if (active) {
        const msg = err instanceof Error ? err.message : "Unable to load plan."
        setLoadError(msg)
        setMessage(msg)
      }
    })
    return () => { active = false }
  }, [reloadTick])
  function change(id: string, patch: Partial<Milestone>) {
    setMilestones((prev) => prev.map((item) => item.id === id ? { ...item, ...patch } : item))
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setMessage("")
    try {
      const { plan } = await candidateWorkspaceRequest<{ plan: Plan }>("career-plan", "PUT", {
        targetRole: role, targetDate: date, milestones,
      })
      setMilestones(plan.milestones); setUpdates(plan.updates); setMessage("Career plan saved.")
    } catch (err) { setMessage(err instanceof Error ? err.message : "Unable to save plan.") }
    finally { setBusy(false) }
  }
  const completed = milestones.filter((item) => item.done).length
  return <Card className="p-5 space-y-4">
    <h2 className="text-lg font-semibold">Career plan</h2>
    <p className="text-sm text-[var(--muted)]">Maintain milestones and review your saved progress over time.</p>
    {loaded && <form onSubmit={save} className="space-y-3">
      <label className="block text-sm">Target role
        <Input required maxLength={160} value={role} onChange={(e) => setRole(e.target.value)} />
      </label>
      <label className="block text-sm">Target date (optional)
        <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <p className="text-sm">{completed} of {milestones.length} milestones complete</p>
      {milestones.map((item) => <div key={item.id} className="flex flex-wrap items-center gap-2">
        <input type="checkbox" aria-label="Milestone complete" checked={item.done} onChange={(e) => change(item.id, { done: e.target.checked })} />
        <Input aria-label="Milestone" required maxLength={200} value={item.title} onChange={(e) => change(item.id, { title: e.target.value })} />
        <Input aria-label="Milestone due date" type="date" value={item.dueDate} onChange={(e) => change(item.id, { dueDate: e.target.value })} />
        <Button type="button" variant="ghost" disabled={milestones.length === 1} onClick={() => setMilestones((prev) => prev.filter((m) => m.id !== item.id))}>Remove</Button>
      </div>)}
      <div className="flex gap-2">
        <Button type="button" variant="secondary" disabled={milestones.length >= 100} onClick={() => setMilestones((prev) => [...prev, newMilestone()])}>Add milestone</Button>
        <Button type="submit" disabled={busy}>Save plan</Button>
      </div>
    </form>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {loadError && !loaded && (
      <Button type="button" variant="secondary" onClick={() => setReloadTick((t) => t + 1)}>
        Retry loading plan
      </Button>
    )}
    {updates.length > 0 && <div className="space-y-2">
      <h3 className="font-semibold">Progress history</h3>
      {updates.map((update) => <div key={update.id} className="border-t border-[var(--border)] pt-2 text-sm">
        <strong>{new Date(update.createdAt).toLocaleDateString()}</strong> · {update.completed}/{update.total} milestones
        <p className="text-[var(--muted)]">Profile skills at save: {update.skills.join(", ") || "None recorded"}</p>
      </div>)}
    </div>}
  </Card>
}

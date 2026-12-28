import { useEffect, useState, type FormEvent } from "react"
import { Button, Card, Input } from "./ui"
import { useAppState } from "../context/AppStateContext"
import { candidateWorkspaceRequest } from "../lib/candidateWorkspace"

type Referral = {
  id: string; jobId: string | null; candidateName: string; referralCode: string
  status: string; bonusAmount: number; job: { title: string; organization: { name: string } } | null
}

export function CandidateReferrals() {
  const { jobsList } = useAppState("jobs")
  const [referrals, setReferrals] = useState<Referral[]>([])
  const [jobId, setJobId] = useState("")
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState("")
  const [loadError, setLoadError] = useState("")
  const [loaded, setLoaded] = useState(false)
  const [reloadTick, setReloadTick] = useState(0)
  useEffect(() => {
    let active = true
    setLoadError("")
    void candidateWorkspaceRequest<{ referrals: Referral[] }>("referrals")
      .then((data) => { if (active) { setReferrals(data.referrals); setLoaded(true) } })
      .catch((err: unknown) => {
        if (active) {
          setLoadError(err instanceof Error ? err.message : "Unable to load referrals.")
          setMessage(err instanceof Error ? err.message : "Unable to load referrals.")
        }
      })
    return () => { active = false }
  }, [reloadTick])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true); setMessage("")
    try {
      await candidateWorkspaceRequest("referrals", "POST", { jobId, candidateName: name, candidateEmail: email })
      const data = await candidateWorkspaceRequest<{ referrals: Referral[] }>("referrals")
      setReferrals(data.referrals); setName(""); setEmail(""); setJobId("")
      setMessage("Referral recorded. Share its application link with the candidate.")
    } catch (err) { setMessage(err instanceof Error ? err.message : "Unable to record referral.") }
    finally { setBusy(false) }
  }
  async function copyLink(referral: Referral) {
    if (!referral.jobId) return
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/apply/${encodeURIComponent(referral.jobId)}?ref=${encodeURIComponent(referral.referralCode)}`)
      setMessage("Application link copied.")
    } catch { setMessage("Could not copy the link. Please try again.") }
  }
  return <Card className="p-5 space-y-4">
    <h2 className="text-lg font-semibold">Referrals and rewards</h2>
    <p className="text-sm text-[var(--muted)]">Record a referral with the candidate’s agreement. Employers update the outcome and any recorded bonus.</p>
    <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
      <label className="text-sm">Open role
        <select className="input block w-full" required value={jobId} onChange={(e) => setJobId(e.target.value)}>
          <option value="">Choose a role</option>
          {jobsList.filter((job) => job.status === "Active").map((job) => <option key={job.id} value={job.id}>{job.title} · {job.company}</option>)}
        </select>
      </label>
      <Input aria-label="Candidate name" placeholder="Candidate name" required value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />
      <Input aria-label="Candidate email" type="email" placeholder="Candidate email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      <Button type="submit" disabled={busy || !loaded}>Record referral</Button>
    </form>
    {message && <p role="status" className="text-sm">{message}</p>}
    {loadError && !loaded && (
      <Button type="button" variant="secondary" onClick={() => setReloadTick((t) => t + 1)}>
        Retry loading referrals
      </Button>
    )}
    {referrals.map((referral) => <div key={referral.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] pt-3">
      <div><strong>{referral.job?.title || "Referral"}</strong>
        <p className="text-sm">{referral.candidateName} · {referral.status} · ₹{referral.bonusAmount.toLocaleString("en-IN")} recorded</p></div>
      {referral.jobId && <Button variant="secondary" onClick={() => void copyLink(referral)}>Copy application link</Button>}
    </div>)}
  </Card>
}

import { useEffect, useState, type FormEvent } from "react"
import { Button, Input } from "./ui"
import { fetchWithTimeout } from "../lib/apiClient"
import { getToken } from "../lib/authToken"

type Field = "interest" | "noticePeriodDays" | "expectedCtc"
type Answers = { interest?: string; noticePeriodDays?: number; expectedCtc?: string }
type CheckIn = {
  requestedFields: Field[]
  requestMessage: string
  responseJson: Answers
  respondedAt: string | null
  reviewedAt: string | null
  reviewNote: string
}
const fields: { id: Field; label: string }[] = [
  { id: "interest", label: "Interest in this role" },
  { id: "noticePeriodDays", label: "Notice period in days" },
  { id: "expectedCtc", label: "Expected compensation and currency" },
]

export function ApplicationCheckIn({ applicationId, mode }: { applicationId: string; mode: "candidate" | "employer" }) {
  const [checkIn, setCheckIn] = useState<CheckIn | null>(null)
  const [loading, setLoading] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [submittingResponse, setSubmittingResponse] = useState(false)
  const [error, setError] = useState("")
  const [requested, setRequested] = useState<Field[]>(["interest"])
  const [message, setMessage] = useState("")
  const [interest, setInterest] = useState("")
  const [notice, setNotice] = useState("")
  const [salary, setSalary] = useState("")
  const [reviewNote, setReviewNote] = useState("")

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true); setLoaded(false); setCheckIn(null); setError("")
    setRequested(["interest"]); setMessage(""); setInterest(""); setNotice(""); setSalary(""); setReviewNote("")
    const token = getToken()
    void fetchWithTimeout(`/api/application-check-ins/${encodeURIComponent(applicationId)}`, {
      credentials: "include", signal: controller.signal,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).then(async (res) => {
      const data = (await res.json().catch(() => ({}))) as { checkIn?: CheckIn | null; error?: string }
      if (!res.ok) throw new Error(data.error || "Unable to load check-in.")
      if (controller.signal.aborted) return
      setCheckIn(data.checkIn || null)
      setLoaded(true)
      const answers = data.checkIn?.responseJson
      setInterest(answers?.interest || "")
      setNotice(answers?.noticePeriodDays == null ? "" : String(answers.noticePeriodDays))
      setSalary(answers?.expectedCtc || "")
    }).catch((err: unknown) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Unable to load check-in.")
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [applicationId])

  async function save(action: "request" | "response" | "review", body: object) {
    setBusy(true); setError("")
    if (action === "response") setSubmittingResponse(true)
    try {
      const token = getToken()
      const res = await fetchWithTimeout(`/api/application-check-ins/${encodeURIComponent(applicationId)}/${action}`, {
        method: action === "request" ? "POST" : "PUT", credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      })
      const data = (await res.json().catch(() => ({}))) as { checkIn?: CheckIn; error?: string }
      if (!res.ok || !data.checkIn) throw new Error(data.error || "Unable to save check-in.")
      setCheckIn(data.checkIn)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to save check-in.")
    } finally {
      setBusy(false)
      if (action === "response") setSubmittingResponse(false)
    }
  }

  function respond(event: FormEvent) {
    event.preventDefault()
    if (!checkIn) return
    const body: Answers = {}
    if (checkIn.requestedFields.includes("interest")) body.interest = interest
    if (checkIn.requestedFields.includes("noticePeriodDays")) body.noticePeriodDays = Number(notice)
    if (checkIn.requestedFields.includes("expectedCtc")) body.expectedCtc = salary
    void save("response", body)
  }

  return <section className="space-y-3 rounded-xl border border-[var(--border-strong)] p-4">
    <h3 className="font-semibold">Application check-in</h3>
    {loading && <p>Loading check-in…</p>}
    {error && <p role="alert" className="text-sm text-[var(--red)]">{error}</p>}
    {loaded && !checkIn && mode === "candidate" && <p className="text-sm text-[var(--muted)]">No check-in requested yet.</p>}
    {loaded && !checkIn && mode === "employer" && <form className="space-y-3" onSubmit={(e) => {
      e.preventDefault(); void save("request", { requestedFields: requested, requestMessage: message })
    }}>
      <p className="text-sm text-[var(--muted)]">Ask the candidate to confirm details for this application.</p>
      {fields.map(({ id, label }) => <label key={id} className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={requested.includes(id)} onChange={() => setRequested((prev) =>
          prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id])} />{label}
      </label>)}
      <Input placeholder="Optional message to candidate" value={message} maxLength={1000} onChange={(e) => setMessage(e.target.value)} />
      <Button type="submit" disabled={busy || !requested.length}>Request check-in</Button>
    </form>}
    {checkIn && <>
      {checkIn.requestMessage && <p className="text-sm">{checkIn.requestMessage}</p>}
      {mode === "candidate" && !checkIn.reviewedAt && <form className="space-y-3" onSubmit={respond}>
        {checkIn.requestedFields.includes("interest") && <label className="block text-sm">Interest
          <select className="input block w-full" value={interest} required onChange={(e) => setInterest(e.target.value)}>
            <option value="">Choose a response</option>
            {["Interested", "Not interested", "Need details"].map((v) => <option key={v}>{v}</option>)}
          </select>
        </label>}
        {checkIn.requestedFields.includes("noticePeriodDays") && <label className="block text-sm">Notice period in days
          <Input type="number" min={0} max={730} step={1} required value={notice} onChange={(e) => setNotice(e.target.value)} />
        </label>}
        {checkIn.requestedFields.includes("expectedCtc") && <label className="block text-sm">Expected compensation and currency
          <Input required maxLength={100} placeholder="e.g. INR 18 LPA" value={salary} onChange={(e) => setSalary(e.target.value)} />
        </label>}
        <Button type="submit" disabled={busy}>{submittingResponse ? "Sending…" : checkIn.respondedAt ? "Update response" : "Submit response"}</Button>
      </form>}
      {submittingResponse && mode === "candidate" && (
        <p role="status" className="text-xs text-[var(--muted)]">
          Sent — waiting for server receipt confirmation…
        </p>
      )}
      {!submittingResponse && checkIn.respondedAt && (
        <p role="status" className="text-xs font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5">
          Received by server · {new Date(checkIn.respondedAt).toLocaleString()}
          {checkIn.reviewedAt ? ` · Reviewed by recruiter ${new Date(checkIn.reviewedAt).toLocaleString()}` : " · Pending recruiter review"}
        </p>
      )}
      {mode === "employer" && !checkIn.respondedAt && <p className="text-sm">Awaiting candidate response.</p>}
      {checkIn.respondedAt && (mode === "employer" || checkIn.reviewedAt) && <dl className="space-y-1 text-sm">
        {fields.filter((field) => checkIn.requestedFields.includes(field.id)).map(({ id, label }) =>
          <div key={id}><dt className="inline font-medium">{label} · </dt><dd className="inline">{String(checkIn.responseJson?.[id] ?? "—")}</dd></div>)}
      </dl>}
      {mode === "employer" && checkIn.respondedAt && !checkIn.reviewedAt && <form className="space-y-2" onSubmit={(e) => {
        e.preventDefault(); void save("review", { reviewNote })
      }}>
        <Input placeholder="Optional note visible to candidate" maxLength={1000} value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} />
        <Button type="submit" disabled={busy}>Mark reviewed</Button>
      </form>}
      {checkIn.reviewedAt && <p className="text-sm">Reviewed{checkIn.reviewNote ? ` · ${checkIn.reviewNote}` : ""}</p>}
    </>}
  </section>
}

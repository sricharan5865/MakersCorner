import { useCallback, useEffect, useState } from "react"
import { Download, Sparkles } from "lucide-react"
import { Badge, Button, Card, Input, Select } from "./ui"
import { getToken } from "../lib/authToken"
import { fetchWithTimeout } from "../lib/apiClient"

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
  const res = await fetchWithTimeout(url, { ...init, credentials: "include", headers })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`)
  return data as T
}

export function CandidateExtrasPanel() {
  const [seekingMode, setSeekingMode] = useState("ACTIVE")
  const [jobTitle, setJobTitle] = useState("")
  const [jd, setJd] = useState("")
  const [tailored, setTailored] = useState("")
  const [salaryInr, setSalaryInr] = useState("1500000")
  const [fxRows, setFxRows] = useState<Array<{ country: string; currency: string; annualEstimate: number }>>([])
  const [notice, setNotice] = useState("")
  const [error, setError] = useState("")

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await apiFetch<{ seekingMode?: { mode?: string } }>("/api/platform-ops/candidate/extras", { signal })
      if (data.seekingMode?.mode) setSeekingMode(data.seekingMode.mode)
    } catch {
      // Optional extras panel fails silently on mount
    }
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [load])

  const saveSeeking = async () => {
    setError("")
    try {
      await apiFetch("/api/platform-ops/candidate/seeking-mode", {
        method: "POST",
        body: JSON.stringify({ mode: seekingMode, occasionalAlerts: true }),
      })
      setNotice(`Job seeking preference set to ${seekingMode}.`)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const runTailor = async () => {
    if (!jobTitle.trim() || jd.trim().length < 20) return
    setError("")
    try {
      const res = await apiFetch<{ tailoredText: string }>("/api/platform-ops/candidate/tailor-resume", {
        method: "POST",
        body: JSON.stringify({ jobTitle: jobTitle.trim(), jobDescription: jd.trim() }),
      })
      setTailored(res.tailoredText || "")
      setNotice("Tailored resume draft generated and saved.")
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const downloadDraft = () => {
    const blob = new Blob([tailored], { type: "text/plain;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `tailored-resume-${(jobTitle || "draft").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  const compareFx = async () => {
    setError("")
    try {
      const res = await apiFetch<{ comparisons: Array<{ country: string; currency: string; annualEstimate: number }> }>(
        `/api/platform-ops/candidate/global-salary?inr=${encodeURIComponent(salaryInr || "1500000")}`,
      )
      setFxRows(res.comparisons || [])
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Card className="p-5 mt-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-bold text-slate-900 flex items-center gap-1.5">
          <Sparkles className="h-4 w-4 text-sky-700" /> Career Growth Extras
        </h2>
        <Badge tone="blue">P1–P3</Badge>
      </div>
      {error && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</div>}
      {notice && <div className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{notice}</div>}

      <div className="grid md:grid-cols-2 gap-4">
        <div className="space-y-2 rounded-xl border border-slate-200 p-3">
          <div className="text-xs font-semibold text-slate-700">Tailor Resume Draft by Job</div>
          <Input placeholder="Target job title" value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
          <textarea
            aria-label="Job description"
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs min-h-[76px]"
            placeholder="Paste job description (min 20 chars)…"
            value={jd}
            onChange={(e) => setJd(e.target.value)}
          />
          <div className="flex gap-2">
            <Button type="button" onClick={() => void runTailor()}>Generate Draft</Button>
            {tailored && (
              <Button type="button" variant="secondary" onClick={downloadDraft}>
                <Download className="h-3.5 w-3.5" /> Download .txt
              </Button>
            )}
          </div>
        </div>

        <div className="space-y-3 rounded-xl border border-slate-200 p-3">
          <div className="space-y-2">
            <div className="text-xs font-semibold text-slate-700">Passive Job Seeking Mode</div>
            <div className="flex gap-2">
              <Select value={seekingMode} onChange={(e) => setSeekingMode(e.target.value)}>
                <option value="ACTIVE">Actively Looking</option>
                <option value="PASSIVE">Passive (Occasional Opportunities)</option>
                <option value="NOT_LOOKING">Not Looking</option>
              </Select>
              <Button type="button" onClick={() => void saveSeeking()}>Save</Button>
            </div>
          </div>

          <div className="space-y-2 pt-2 border-t border-slate-100">
            <div className="text-xs font-semibold text-slate-700">Global Salary Comparator (Indicative)</div>
            <div className="flex gap-2">
              <Input type="number" value={salaryInr} onChange={(e) => setSalaryInr(e.target.value)} placeholder="Annual INR" />
              <Button type="button" variant="secondary" onClick={() => void compareFx()}>Compare</Button>
            </div>
            {fxRows.length > 0 && (
              <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                {fxRows.map((r) => (
                  <div key={r.currency} className="rounded bg-slate-50 px-2 py-1">
                    <span className="font-semibold">{r.currency}</span> {r.annualEstimate.toLocaleString()}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </Card>
  )
}

export function EmployerExtrasPanel() {
  const [roleTitle, setRoleTitle] = useState("")
  const [openings, setOpenings] = useState("2")
  const [plan, setPlan] = useState<{ feasibility: string; estimatedInterviewsNeeded: number; actionPlan: string[] } | null>(null)
  const [error, setError] = useState("")

  const runCopilot = async () => {
    if (!roleTitle.trim()) return
    setError("")
    try {
      const res = await apiFetch<{ feasibility: string; estimatedInterviewsNeeded: number; actionPlan: string[] }>(
        "/api/platform-ops/employer/copilot",
        {
          method: "POST",
          body: JSON.stringify({ roleTitle: roleTitle.trim(), openings: Number(openings) || 1 }),
        },
      )
      setPlan(res)
    } catch (err) {
      setError((err as Error).message)
    }
  }

  return (
    <Card className="p-5 mt-6 space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-base font-bold text-slate-900">AI Requirement Feasibility & Recruiter Copilot</h2>
        <Badge tone="blue">P1–P3</Badge>
      </div>
      {error && <div className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">{error}</div>}
      <div className="grid md:grid-cols-3 gap-2">
        <Input placeholder="Role title (e.g. Senior React Engineer)" value={roleTitle} onChange={(e) => setRoleTitle(e.target.value)} />
        <Input type="number" min={1} max={500} placeholder="Openings" value={openings} onChange={(e) => setOpenings(e.target.value)} />
        <Button type="button" onClick={() => void runCopilot()}>Analyze Feasibility</Button>
      </div>
      {plan && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs space-y-1.5">
          <div className="font-semibold text-slate-900">
            Feasibility: {plan.feasibility} · Estimated Interviews Needed: {plan.estimatedInterviewsNeeded}
          </div>
          <ul className="list-disc pl-4 text-slate-700 space-y-0.5">
            {plan.actionPlan.map((step) => <li key={step}>{step}</li>)}
          </ul>
        </div>
      )}
    </Card>
  )
}

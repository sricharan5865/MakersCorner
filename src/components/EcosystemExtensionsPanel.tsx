import { useCallback, useEffect, useState } from "react"
import { CheckCircle2, Download, Plus, RefreshCw, Sparkles } from "lucide-react"
import { Badge, Button, Card, Input, Select } from "./ui"
import { getToken } from "../lib/authToken"
import { fetchWithTimeout } from "../lib/apiClient"

type PortalKind = "agency" | "college" | "partner"

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const token = getToken()
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
  const res = await fetchWithTimeout(url, { ...init, credentials: "include", headers })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`)
  }
  return data as T
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
      <div className="text-[11px] font-medium text-slate-500">{label}</div>
      <div className="mt-0.5 text-lg font-bold text-slate-900">{value}</div>
    </div>
  )
}

export function EcosystemExtensionsPanel({ portal }: { portal: PortalKind }) {
  const [data, setData] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [copilotGoal, setCopilotGoal] = useState("")
  const [copilotTips, setCopilotTips] = useState<string[]>([])
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7))
  const [formName, setFormName] = useState("")
  const [formSecondary, setFormSecondary] = useState("")
  const [formCategory, setFormCategory] = useState("DEFAULT")

  const base = `/api/ecosystem/${portal}`

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError("")
    try {
      const json = await apiFetch<Record<string, unknown>>(`${base}/extensions`, { signal })
      setData(json)
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setError((err as Error).message || "Could not load workspace modules")
      }
    } finally {
      setLoading(false)
    }
  }, [base])

  useEffect(() => {
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [load])

  const runCopilot = async () => {
    if (!copilotGoal.trim()) return
    setError("")
    try {
      const res = await apiFetch<{ recommendations: string[] }>(`${base}/copilot`, {
        method: "POST",
        body: JSON.stringify({ goal: copilotGoal.trim() }),
      })
      setCopilotTips(res.recommendations || [])
      setNotice("AI copilot recommendations refreshed.")
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const handleQuickCreate = async () => {
    const primary = formName.trim()
    const secondary = formSecondary.trim()
    if (!primary || !secondary) {
      setError("Both fields are required before saving.")
      return
    }
    setError("")
    setNotice("")
    try {
      if (portal === "agency") {
        if (formCategory === "POOL") {
          await apiFetch(`${base}/pools`, {
            method: "POST",
            body: JSON.stringify({ name: primary, specialty: secondary }),
          })
        } else if (formCategory === "APPROVAL") {
          await apiFetch(`${base}/approvals`, {
            method: "POST",
            body: JSON.stringify({
              clientId: "default",
              title: primary,
              reviewerEmail: secondary,
            }),
          })
        } else {
          const skills = secondary.split(",").map((s) => s.trim()).filter(Boolean)
          if (skills.length === 0) {
            setError("Enter at least one must-have skill.")
            return
          }
          await apiFetch(`${base}/briefs`, {
            method: "POST",
            body: JSON.stringify({
              clientId: "default",
              roleTitle: primary,
              mustHaveSkills: skills,
            }),
          })
        }
      } else if (portal === "college") {
        if (formCategory === "EMPLOYER") {
          await apiFetch(`${base}/employers`, {
            method: "POST",
            body: JSON.stringify({ companyName: primary, rolesOffered: secondary }),
          })
        } else if (formCategory === "PASSPORT") {
          await apiFetch(`${base}/passport`, {
            method: "POST",
            body: JSON.stringify({
              studentName: primary,
              studentEmail: secondary,
              skill: "Verified Skill",
            }),
          })
        } else {
          await apiFetch(`${base}/departments`, {
            method: "POST",
            body: JSON.stringify({ name: primary, code: secondary }),
          })
        }
      } else {
        if (formCategory === "CAMPAIGN") {
          await apiFetch(`${base}/campaigns`, {
            method: "POST",
            body: JSON.stringify({ name: primary, channel: "EMAIL", utmSource: secondary }),
          })
        } else if (formCategory === "AGREEMENT") {
          await apiFetch(`${base}/agreements`, {
            method: "POST",
            body: JSON.stringify({
              signerName: primary,
              signerEmail: secondary,
              accepted: true,
            }),
          })
        } else {
          await apiFetch(`${base}/programs`, {
            method: "POST",
            body: JSON.stringify({ name: primary, regionOrSector: secondary }),
          })
        }
      }
      setFormName("")
      setFormSecondary("")
      setNotice("Saved successfully.")
      await load()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const generateStatement = async () => {
    setError("")
    try {
      await apiFetch(`${base}/statements/generate`, {
        method: "POST",
        body: JSON.stringify({ period }),
      })
      setNotice(`Commission statement issued for ${period}.`)
      await load()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const downloadPartnerCsv = async () => {
    setError("")
    try {
      const token = getToken()
      const res = await fetchWithTimeout("/api/ecosystem/partner/reports/export", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error((body as { error?: string }).error || `Export failed (${res.status})`)
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = "partner-performance-report.csv"
      a.click()
      URL.revokeObjectURL(url)
      setNotice("Partner report CSV downloaded.")
    } catch (err) {
      setError((err as Error).message || "Could not export partner report")
    }
  }

  const titleMap: Record<PortalKind, string> = {
    agency: "Agency Operations & Growth Suite",
    college: "Campus Placement Operations & Intelligence",
    partner: "Partner Revenue, Campaigns & Governance",
  }

  const arr = (key: string) => (Array.isArray(data?.[key]) ? (data?.[key] as Array<Record<string, unknown>>) : [])
  const obj = (key: string) => ((data?.[key] && typeof data[key] === "object") ? (data[key] as Record<string, unknown>) : {})

  return (
    <Card className="p-5 mt-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">{titleMap[portal]}</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Live persisted workflows, analytics, approvals, automation rules, and AI copilot.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {portal === "partner" && (
            <Button type="button" variant="secondary" onClick={() => void downloadPartnerCsv()}>
              <Download className="h-3.5 w-3.5" /> Export CSV
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700 flex items-center gap-1.5">
          <CheckCircle2 className="h-3.5 w-3.5" /> {notice}
        </div>
      )}

      {loading ? (
        <div className="text-xs text-slate-500 py-4">Loading suite telemetry…</div>
      ) : (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {portal === "agency" && (
              <>
                <Metric label="Client Briefs" value={arr("clientBriefs").length} />
                <Metric label="Client Approvals" value={arr("approvals").length} />
                <Metric label="Talent Pools" value={arr("pools").length} />
                <Metric label="Projected Placements" value={String(obj("predictive").expectedPlacements ?? 0)} />
              </>
            )}
            {portal === "college" && (
              <>
                <Metric label="Employer Network" value={arr("employers").length} />
                <Metric label="Departments" value={arr("departments").length} />
                <Metric label="Skill Passports" value={arr("passports").length} />
                <Metric label="Avg Readiness" value={`${String(obj("predictive").avgReadinessScore ?? 0)}%`} />
              </>
            )}
            {portal === "partner" && (
              <>
                <Metric label="Statements Issued" value={arr("statements").length} />
                <Metric label="Active Campaigns" value={arr("campaigns").length} />
                <Metric label="Conversion Rate" value={`${String(obj("analytics").conversionRatePct ?? 0)}%`} />
                <Metric label="Forecast (Q+1)" value={`₹${Number(obj("predictive").forecastNextQuarterInr ?? 0).toLocaleString("en-IN")}`} />
              </>
            )}
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900">Quick Record Action</h3>
                <Badge tone="blue">{portal.toUpperCase()}</Badge>
              </div>
              <div className="grid gap-2">
                <Select value={formCategory} onChange={(e) => setFormCategory(e.target.value)}>
                  {portal === "agency" && (
                    <>
                      <option value="DEFAULT">Client Brief / AI JD</option>
                      <option value="POOL">Specialized Talent Pool</option>
                      <option value="APPROVAL">Client Approval Request</option>
                    </>
                  )}
                  {portal === "college" && (
                    <>
                      <option value="DEFAULT">Academic Department</option>
                      <option value="EMPLOYER">Approved Employer Partner</option>
                      <option value="PASSPORT">Digital Skill Passport</option>
                    </>
                  )}
                  {portal === "partner" && (
                    <>
                      <option value="DEFAULT">Regional / Vertical Program</option>
                      <option value="CAMPAIGN">Referral Campaign</option>
                      <option value="AGREEMENT">Digital Partner Agreement</option>
                    </>
                  )}
                </Select>
                <Input
                  placeholder={portal === "agency" ? "Title / role / pool name" : portal === "college" ? "Department / company / student" : "Program / campaign / signer"}
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                />
                <Input
                  placeholder={portal === "agency" ? "Skills (comma-separated) or reviewer email" : portal === "college" ? "Code / roles / student email" : "Region / UTM / email"}
                  value={formSecondary}
                  onChange={(e) => setFormSecondary(e.target.value)}
                />
                <Button type="button" onClick={() => void handleQuickCreate()}>
                  <Plus className="h-3.5 w-3.5" /> Save Record
                </Button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 p-4 space-y-3">
              <div className="flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-sky-700" />
                <h3 className="text-sm font-semibold text-slate-900">AI Copilot Assistant</h3>
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder="Describe your hiring, placement, or sales goal…"
                  value={copilotGoal}
                  onChange={(e) => setCopilotGoal(e.target.value)}
                />
                <Button type="button" onClick={() => void runCopilot()}>
                  Advise
                </Button>
              </div>
              {copilotTips.length > 0 && (
                <ul className="space-y-1.5 text-xs text-slate-700 list-disc pl-4">
                  {copilotTips.map((tip) => (
                    <li key={tip}>{tip}</li>
                  ))}
                </ul>
              )}
              {portal === "partner" && (
                <div className="pt-2 border-t border-slate-100 flex items-center gap-2">
                  <Input value={period} onChange={(e) => setPeriod(e.target.value)} placeholder="YYYY-MM" />
                  <Button type="button" variant="secondary" onClick={() => void generateStatement()}>
                    Issue Statement
                  </Button>
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </Card>
  )
}

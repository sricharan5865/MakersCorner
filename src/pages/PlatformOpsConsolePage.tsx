import { useCallback, useEffect, useState } from "react"
import { RefreshCw, ShieldCheck, Sparkles } from "lucide-react"
import { Badge, Button, Card, Input, Select } from "../components/ui"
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

export function PlatformOpsConsolePage() {
  const [data, setData] = useState<Record<string, unknown> | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [tab, setTab] = useState<"growth" | "governance" | "agents">("growth")
  const [name, setName] = useState("")
  const [detail, setDetail] = useState("")
  const [kind, setKind] = useState("PARTNERSHIP")

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true)
    setError("")
    try {
      const json = await apiFetch<Record<string, unknown>>("/api/platform-ops/admin/overview", { signal })
      setData(json)
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setError((err as Error).message || "Failed to load platform operations console")
      }
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    const ctrl = new AbortController()
    void load(ctrl.signal)
    return () => ctrl.abort()
  }, [load])

  const submitEntry = async () => {
    if (!name.trim()) {
      setError("Enter a title, organization name, or key before saving.")
      return
    }
    if (!detail.trim() && kind !== "VENDOR") {
      setError("Enter the required detail (email, keyword, hypothesis, or reason) before saving.")
      return
    }
    setError("")
    setNotice("")
    try {
      if (kind === "PARTNERSHIP") {
        await apiFetch("/api/platform-ops/admin/partnership-agent", {
          method: "POST",
          body: JSON.stringify({ organizationName: name.trim(), contactEmail: detail.trim() }),
        })
      } else if (kind === "SEO") {
        await apiFetch("/api/platform-ops/admin/seo-agent", {
          method: "POST",
          body: JSON.stringify({ title: name.trim(), targetKeyword: detail.trim() }),
        })
      } else if (kind === "EXPERIMENT") {
        await apiFetch("/api/platform-ops/admin/experiments", {
          method: "POST",
          body: JSON.stringify({ key: name.trim(), hypothesis: detail.trim() }),
        })
      } else if (kind === "VENDOR") {
        await apiFetch("/api/platform-ops/admin/vendors", {
          method: "POST",
          body: JSON.stringify({ vendorName: name.trim(), renewalDate: detail.trim() }),
        })
      } else if (kind === "MODERATION") {
        await apiFetch("/api/platform-ops/admin/moderation-queue", {
          method: "POST",
          body: JSON.stringify({ targetId: name.trim(), reason: detail.trim() }),
        })
      }
      setName("")
      setDetail("")
      setNotice("Saved to Founder Operations ledger.")
      await load()
    } catch (err) {
      setError((err as Error).message)
    }
  }

  const obj = (k: string) => (data?.[k] && typeof data[k] === "object" ? (data[k] as Record<string, unknown>) : {})
  const arr = (k: string) => (Array.isArray(data?.[k]) ? (data[k] as Array<Record<string, unknown>>) : [])

  return (
    <div className="space-y-6 p-4 md:p-6 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-sky-700" /> Founder Platform Operations & AI Agents
          </h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Growth cohorts, verified revenue, unit economics, governance queues, and autonomous agent controls.
          </p>
        </div>
        <Button type="button" variant="secondary" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </Button>
      </div>

      <div className="flex gap-2">
        {(["growth", "governance", "agents"] as const).map((t) => (
          <Button key={t} type="button" variant={tab === t ? "primary" : "secondary"} onClick={() => setTab(t)}>
            {t === "growth" ? "Growth & Economics" : t === "governance" ? "Governance & Contracts" : "AI Agents & Experiments"}
          </Button>
        ))}
      </div>

      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{notice}</div>}

      {loading ? (
        <div className="text-sm text-slate-500 py-8">Loading platform telemetry…</div>
      ) : (
        <>
          {tab === "growth" && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Card className="p-4"><div className="text-xs text-slate-500">Total Users</div><div className="text-2xl font-bold">{String(obj("growthCohorts").totalUsers ?? 0)}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-500">New Users (30d)</div><div className="text-2xl font-bold">{String(obj("growthCohorts").newUsers30d ?? 0)}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-500">Confirmed Revenue</div><div className="text-2xl font-bold">₹{Number(obj("revenueAnalytics").confirmedRevenueInr ?? 0).toLocaleString("en-IN")}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-500">Stale Jobs (30d+)</div><div className="text-2xl font-bold">{String(obj("dataQuality").staleJobs30d ?? 0)}</div></Card>
            </div>
          )}

          {tab === "governance" && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Card className="p-4"><div className="text-xs text-slate-500">Vendors Tracked</div><div className="text-2xl font-bold">{arr("vendors").length}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-500">Contracts</div><div className="text-2xl font-bold">{arr("contracts").length}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-500">Moderation Queue</div><div className="text-2xl font-bold">{arr("moderationQueue").length}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-500">Privacy Exceptions</div><div className="text-2xl font-bold">{arr("privacyExceptions").length}</div></Card>
            </div>
          )}

          {tab === "agents" && (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Card className="p-4"><div className="text-xs text-slate-500">Partnership Leads</div><div className="text-2xl font-bold">{arr("partnershipLeads").length}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-500">SEO Drafts</div><div className="text-2xl font-bold">{arr("seoDrafts").length}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-500">A/B Experiments</div><div className="text-2xl font-bold">{arr("experiments").length}</div></Card>
              <Card className="p-4"><div className="text-xs text-slate-500">AI Evaluations</div><div className="text-2xl font-bold">{arr("aiEvaluations").length}</div></Card>
            </div>
          )}

          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <Sparkles className="h-4 w-4 text-sky-700" /> Log Operations / Agent Item
              </h2>
              <Badge tone="blue">SUPER_ADMIN</Badge>
            </div>
            <div className="grid md:grid-cols-4 gap-2">
              <Select value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="PARTNERSHIP">Partnership Lead</option>
                <option value="SEO">SEO Content Draft</option>
                <option value="EXPERIMENT">A/B Experiment</option>
                <option value="VENDOR">Vendor / Renewal</option>
                <option value="MODERATION">Moderation Item</option>
              </Select>
              <Input placeholder="Title / org / key" value={name} onChange={(e) => setName(e.target.value)} />
              <Input placeholder="Email / keyword / hypothesis / date" value={detail} onChange={(e) => setDetail(e.target.value)} />
              <Button type="button" onClick={() => void submitEntry()}>Save Entry</Button>
            </div>
          </Card>
        </>
      )}
    </div>
  )
}

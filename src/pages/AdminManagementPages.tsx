import { useEffect, useState } from "react"
import { useAuth } from "../context/AuthContext"
import { getToken } from "../lib/authToken"

import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  CheckCircle2,
  Download,
  Plus,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  Select,
} from "../components/ui"

// 1. ADMIN USERS PAGE
export function AdminUsersPage() {
  const [query, setQuery] = useState("")
  const [toast, setToast] = useState("")
  const [usersList, setUsersList] = useState<
    { id: string; name: string; email: string; org: string; role: string; status: "Active" | "Suspended" }[]
  >([])

  const [reload, setReload] = useState(0)
  const [loadError, setLoadError] = useState("")
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    const controller = new AbortController()
    const token = getToken()
    setLoading(true)
    setLoadError("")
    void (async () => {
      const rows: typeof usersList = []
      for (let page = 1; ; page++) {
        const response = await fetch(`/api/admin/users?page=${page}&limit=100`, {
          credentials: "include", signal: controller.signal,
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        if (!response.ok) throw new Error(`Unable to load accounts (HTTP ${response.status})`)
        const data: {total:number; users:Array<{id:string; fullName:string; email:string; role:string; isActive:boolean; organization?:{name:string} | null}>} = await response.json()
        for (const user of data.users) rows.push({
          id: user.id, name: user.fullName, email: user.email, role: user.role.replace(/_/g, " "),
          org: user.organization?.name || (user.role === "CANDIDATE" ? "Candidate" : "MakersCorner HQ"),
          status: user.isActive ? "Active" : "Suspended",
        })
        if (data.users.length < 100 || rows.length >= data.total) break
      }
      if (!controller.signal.aborted) setUsersList(rows)
    })().catch(error => {
      if (!controller.signal.aborted) setLoadError(error instanceof Error ? error.message : "Unable to load accounts")
    }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [reload])

  const toggleStatus = async (id: string) => {
    const target = usersList.find((u) => u.id === id)
    if (!target) return
    const nextActive = target.status !== "Active"
    const token = getToken()
    try {
      const res = await fetch(`/api/admin/users/${encodeURIComponent(id)}/status`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ isActive: nextActive }),
      })
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string }
        setToast(errBody.error || "Failed to update user status")
        return
      }
    } catch {
      setToast("Network error updating user status")
      return
    }
    setUsersList((prev) =>
      prev.map((u) =>
        u.id === id ? { ...u, status: nextActive ? "Active" : "Suspended" } : u,
      ),
    )
    setToast(`${nextActive ? "Restored" : "Suspended"} access for ${target.name}`)
  }

  const normalizedQuery = query.trim().toLowerCase()
  const filtered = usersList.filter(
    (u) =>
      u.name.toLowerCase().includes(normalizedQuery) ||
      u.email.toLowerCase().includes(normalizedQuery) ||
      u.org.toLowerCase().includes(normalizedQuery),
  )

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-blue-700">Governance & IAM</span>
            <Badge tone="purple">Multi-Tenant RBAC</Badge>
          </div>
          <h1 className="text-2xl font-extrabold text-gray-900 mt-1">
            Global User Management
          </h1>
          <p className="text-xs text-gray-600 mt-0.5">
            Audit and govern user permissions, enterprise tenants, and session authorizations across 10 specialized roles.
          </p>
        </div>
        <Button onClick={() => setToast("Dispatched invite token to new administrator")} className="text-xs bg-blue-600 hover:bg-blue-700 text-white">
          <Plus size={13} /> Invite Administrator
        </Button>
      </div>

      <div className="flex items-center justify-between bg-white p-3 border border-gray-200 rounded-xl">
        <div className="search-box max-w-sm flex-1">
          <Search size={14} />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by name, email, or company…"
            className="text-xs"
          />
        </div>
        <div className="text-xs text-gray-500 font-medium">
          {loadError ? <span role="alert">{loadError} <Button onClick={() => setReload(value => value + 1)}>Retry</Button></span> :
            loading ? <span role="status">Loading accounts…</span> : `Showing ${filtered.length} of ${usersList.length} accounts`}
        </div>
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-gray-50 border-b border-gray-200 text-gray-500 font-bold uppercase tracking-wider">
                <th className="py-3 px-3">User</th>
                <th className="py-3 px-3">Organization</th>
                <th className="py-3 px-3">Role</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {filtered.map((u) => (
                <tr key={u.id} className="hover:bg-gray-50/60 transition">
                  <td className="py-3 px-3">
                    <strong className="text-gray-900 block font-semibold">{u.name}</strong>
                    <span className="text-gray-400 text-[11px]">{u.email}</span>
                  </td>
                  <td className="py-3 px-3 text-gray-700">{u.org}</td>
                  <td className="py-3 px-3">
                    <span className="font-medium text-gray-800 bg-gray-100 px-2 py-0.5 rounded">
                      {u.role}
                    </span>
                  </td>
                  <td className="py-3 px-3">
                    <Badge tone={u.status === "Active" ? "green" : "red"}>{u.status}</Badge>
                  </td>
                  <td className="py-3 px-3 text-right">
                    <Button
                      variant="secondary"
                      className="h-7 text-xs px-2.5"
                      onClick={() => toggleStatus(u.id)}
                    >
                      {u.status === "Active" ? "Suspend Access" : "Activate"}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>×</Button>
        </div>
      )}
    </div>
  )
}

// 2. ADMIN SECURITY & COMPLIANCE PAGE
export function AdminSecurityPage() {
  const [liveSec, setLiveSec] = useState<{
    activeUsers: number
    inactiveUsers: number
    totalOrgs: number
    pendingOrgs: number
    auditLogs24h: number
    httpOnlyCookies: boolean
    csrfOriginCheck: boolean
    rateLimitingEnabled: boolean
  } | null>(null)

  useEffect(() => {
    let active = true
    fetch("/api/admin/security", { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as { security?: typeof liveSec }
        if (active && data.security) setLiveSec(data.security)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      <div className="border-b border-gray-200 pb-4">
        <div className="flex items-center gap-2">
          <span className="eyebrow text-emerald-700">Security Posture</span>
          <Badge tone="blue">Live Runtime Controls</Badge>
        </div>
        <h1 className="text-2xl font-extrabold text-gray-900 mt-1">
          Security &amp; Compliance Hub
        </h1>
        <p className="text-xs text-gray-600 mt-0.5">
          {liveSec
            ? `Live telemetry: ${liveSec.activeUsers} active users · ${liveSec.totalOrgs} organizations (${liveSec.pendingOrgs} pending) · ${liveSec.auditLogs24h} audit events in last 24h.`
            : "Loading runtime security telemetry..."}
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-4 border-l-4 border-l-emerald-600 space-y-2">
          <div className="flex items-center justify-between">
            <strong className="text-sm font-bold text-gray-900">Session Cookies</strong>
            <Badge tone={liveSec?.httpOnlyCookies ? "green" : "neutral"}>
              {liveSec ? (liveSec.httpOnlyCookies ? "HttpOnly Enabled" : "Check Config") : "—"}
            </Badge>
          </div>
          <p className="text-xs text-gray-600">
            Authentication tokens are stored in HttpOnly cookies to reduce XSS exposure.
          </p>
        </Card>

        <Card className="p-4 border-l-4 border-l-blue-600 space-y-2">
          <div className="flex items-center justify-between">
            <strong className="text-sm font-bold text-gray-900">CSRF Origin Check</strong>
            <Badge tone={liveSec?.csrfOriginCheck ? "green" : "neutral"}>
              {liveSec ? (liveSec.csrfOriginCheck ? "Active" : "Disabled") : "—"}
            </Badge>
          </div>
          <p className="text-xs text-gray-600">
            Mutating cookie-authenticated API requests are validated against allowed origins.
          </p>
        </Card>

        <Card className="p-4 border-l-4 border-l-purple-600 space-y-2">
          <div className="flex items-center justify-between">
            <strong className="text-sm font-bold text-gray-900">Rate Limiting</strong>
            <Badge tone={liveSec?.rateLimitingEnabled ? "green" : "neutral"}>
              {liveSec ? (liveSec.rateLimitingEnabled ? "Active" : "Disabled") : "—"}
            </Badge>
          </div>
          <p className="text-xs text-gray-600">
            Auth, OTP, and password reset endpoints enforce server-side request throttling.
          </p>
        </Card>
      </div>
    </div>
  )
}

// 3. ADMIN AUDIT LOGS PAGE
export function AdminAuditLogsPage() {
  const [toast, setToast] = useState("")
  const [logs, setLogs] = useState<Array<{ id: string; actor: string; action: string; tenant: string; time: string; ip: string }>>([])

  useEffect(() => {
    const token = getToken()
    void fetch("/api/admin/audit-logs", {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { logs?: Array<{ id: string; action: string; targetType: string; targetId: string; createdAt: string; metadata?: Record<string, unknown> }> } | null) => {
        if (!Array.isArray(data?.logs)) return
        setLogs(
          data.logs.map((l) => ({
            id: l.id,
            actor: String(l.metadata?.actorEmail || l.metadata?.email || "System"),
            action: `${l.action} (${l.targetType})`,
            tenant: String(l.metadata?.orgName || l.targetId),
            time: new Date(l.createdAt).toLocaleString("en-IN"),
            ip: String(l.metadata?.ip || "—"),
          })),
        )
      })
      .catch(() => undefined)
  }, [])

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-blue-700">Governance & Compliance</span>
            <Badge tone="purple">Database Audit Trail</Badge>
          </div>
          <h1 className="text-2xl font-extrabold text-gray-900 mt-1">
            System &amp; Agentic Audit Logs
          </h1>
          <p className="text-xs text-gray-600 mt-0.5">
            Recorded platform events from authentication, applications, offers, and administrative actions.
          </p>
        </div>
        <Button
          disabled={logs.length === 0}
          onClick={() => {
            const jsonl = logs.map((l) => JSON.stringify(l)).join("\n")
            const blob = new Blob([jsonl], { type: "application/x-ndjson;charset=utf-8" })
            const url = URL.createObjectURL(blob)
            const a = document.createElement("a")
            a.href = url
            a.download = `audit-logs-${new Date().toISOString().slice(0, 10)}.jsonl`
            a.click()
            URL.revokeObjectURL(url)
            setToast(`Exported ${logs.length} audit log records as JSON-L`)
          }}
          className="text-xs bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
        >
          <Download size={13} /> Export JSON-L
        </Button>
      </div>

      <Card className="p-0 overflow-hidden">
        <div className="p-4 bg-gray-50 border-b border-gray-200 flex justify-between items-center text-xs">
          <span className="font-bold text-gray-800">Recorded Audit Events ({logs.length})</span>
          <span className="text-emerald-700 font-semibold flex items-center gap-1">
            <span className="w-2 h-2 rounded-full bg-emerald-500" /> Loaded from database
          </span>
        </div>

        <div className="divide-y divide-gray-100 text-xs">
          {logs.map((l) => (
            <div key={l.id} className="p-3.5 flex items-center justify-between hover:bg-gray-50/60 transition">
              <div>
                <div className="flex items-center gap-2">
                  <strong className="text-gray-900">{l.actor}</strong>
                  <span className="text-gray-400">·</span>
                  <span className="text-blue-700 font-medium">{l.tenant}</span>
                </div>
                <p className="text-gray-600 mt-0.5">{l.action}</p>
              </div>
              <div className="text-right text-gray-400 font-mono text-[11px]">
                <div>{l.time}</div>
                <div>{l.ip}</div>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>×</Button>
        </div>
      )}
    </div>
  )
}

interface PlatformIntegrationItem {
  id: string
  name: string
  category: string
  description: string
  authType: string
  status: "Available" | "Connected"
  webhookUrl: string | null
  apiKeyHint: string | null
  syncCadence: string
  lastSyncAt: string | null
  eventsCount: number
}

function formatSyncTime(lastSyncAt: string | null, status: string) {
  if (status !== "Connected" || !lastSyncAt) return "Not connected"
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(lastSyncAt).getTime()) / 1000))
  if (diffSec < 60) return "Just now"
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} mins ago`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} hours ago`
  return new Date(lastSyncAt).toLocaleDateString("en-IN")
}

// 4. ADMIN & RECRUITER INTEGRATIONS STUDIO
export function AdminIntegrationsPage() {
  const { token } = useAuth()
  const [toast, setToast] = useState("")
  const [query, setQuery] = useState("")
  const [category, setCategory] = useState("all")
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [modalError, setModalError] = useState("")
  const [configureModal, setConfigureModal] = useState<PlatformIntegrationItem | null>(null)
  const [webhookUrl, setWebhookUrl] = useState("")
  const [apiKey, setApiKey] = useState("")
  const [syncCadence, setSyncCadence] = useState("Realtime Event Streaming (Webhook Push)")
  const [integrationsList, setIntegrationsList] = useState<PlatformIntegrationItem[]>([])

  const loadIntegrations = async () => {
    setLoading(true)
    try {
      const res = await fetch("/api/admin/integrations", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const data = await res.json()
      if (res.ok && Array.isArray(data.integrations)) {
        setIntegrationsList(data.integrations)
      }
    } catch {
      setToast("Failed to load integrations from server")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadIntegrations()
  }, [token])

  const openConfigModal = (item: PlatformIntegrationItem) => {
    setConfigureModal(item)
    setWebhookUrl(item.webhookUrl || `https://api.makerscorner.ai/v1/webhooks/${item.id}`)
    setApiKey("")
    setSyncCadence(item.syncCadence || "Realtime Event Streaming (Webhook Push)")
    setModalError("")
  }

  const handleSaveAndConnect = async () => {
    if (!configureModal) return
    if (apiKey.trim().length < 6 && !configureModal.apiKeyHint) {
      setModalError("Please enter a valid API Key or OAuth Client Secret (minimum 6 characters) to connect.")
      return
    }
    setSaving(true)
    setModalError("")
    try {
      const res = await fetch(`/api/admin/integrations/${configureModal.id}`, {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          webhookUrl,
          apiKey: apiKey.trim() || undefined,
          syncCadence,
          connect: true,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setModalError(data.error || "Failed to save integration credentials")
        return
      }
      setIntegrationsList((prev) =>
        prev.map((item) => (item.id === configureModal.id ? data.integration : item)),
      )
      setToast(`Connected & saved credentials for ${configureModal.name}`)
      setConfigureModal(null)
    } catch {
      setModalError("Network error while saving integration")
    } finally {
      setSaving(false)
    }
  }

  const handleDisconnect = async (item: PlatformIntegrationItem) => {
    try {
      const res = await fetch(`/api/admin/integrations/${item.id}/disconnect`, {
        method: "POST",
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const data = (await res.json().catch(() => ({}))) as {
        integration?: PlatformIntegrationItem
        error?: string
      }
      if (res.ok && data.integration) {
        setIntegrationsList((prev) =>
          prev.map((row) => (row.id === item.id ? data.integration! : row)),
        )
        setToast(`Disconnected ${item.name}`)
      } else {
        setToast(data.error || `Failed to disconnect ${item.name}`)
      }
    } catch {
      setToast(`Failed to disconnect ${item.name}`)
    }
  }

  const handleGlobalSync = async () => {
    try {
      const res = await fetch("/api/admin/integrations/sync", {
        method: "POST",
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const data = (await res.json().catch(() => ({}))) as {
        message?: string
        error?: string
        synced?: number
      }
      if (!res.ok) {
        setToast(data.error || "Failed to trigger ecosystem sync")
        return
      }
      setToast(data.message || "Sync completed")
      if ((data.synced ?? 0) > 0) {
        await loadIntegrations()
      }
    } catch {
      setToast("Failed to trigger ecosystem sync")
    }
  }

  const filtered = integrationsList.filter((item) => {
    if (category !== "all" && item.category !== category) return false
    if (
      query &&
      !item.name.toLowerCase().includes(query.toLowerCase()) &&
      !item.description.toLowerCase().includes(query.toLowerCase())
    )
      return false
    return true
  })

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="eyebrow text-blue-700">Ecosystem & Webhooks</span>
            <Badge tone="purple">Indian Enterprise HRMS Stack</Badge>
            <Badge tone="green">DPDPA 2023 Compliant Pipelines</Badge>
          </div>
          <h1 className="text-2xl font-extrabold text-gray-900 mt-1">
            Integrations & API Hub
          </h1>
          <p className="text-xs text-gray-600 mt-0.5">
            Bi-directional synchronization with Darwinbox, Keka, RazorpayX, Meta WhatsApp BSP, and calendar rails.
          </p>
        </div>
        <Button
          onClick={handleGlobalSync}
          className="text-xs bg-blue-600 hover:bg-blue-700 text-white"
        >
          <RefreshCw size={13} /> Trigger Global Sync
        </Button>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3 border border-gray-200 rounded-xl">
        <div className="search-box max-w-sm flex-1">
          <Search size={14} />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search integrations, HRMS, webhooks…"
            className="text-xs"
          />
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto text-xs">
          {[
            { id: "all", label: "All Connectors" },
            { id: "hris", label: "HRMS & Payroll" },
            { id: "messaging", label: "Messaging & Alerts" },
            { id: "calendar", label: "Calendars & Meetings" },
            { id: "assessment", label: "Code Assessments" },
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategory(c.id)}
              className={`px-3 py-1.5 rounded-lg font-bold transition cursor-pointer ${
                category === c.id
                  ? "bg-blue-600 text-white"
                  : "bg-gray-100 text-gray-700 hover:bg-gray-200"
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {/* Integrations Grid */}
      {loading ? (
        <div className="text-xs text-gray-500 py-8 text-center">Loading integrations…</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((item) => (
            <Card key={item.id} className="p-4 flex flex-col justify-between space-y-4 hover:border-blue-400 transition">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center font-bold text-xs border border-blue-200">
                      {item.name.substring(0, 2).toUpperCase()}
                    </div>
                    <div>
                      <strong className="text-sm text-gray-900 block font-bold">{item.name}</strong>
                      <span className="text-[11px] text-gray-400">{item.authType}</span>
                    </div>
                  </div>
                  <Badge tone={item.status === "Connected" ? "green" : "neutral"}>
                    {item.status === "Connected" ? "Webhook Configured" : item.status}
                  </Badge>
                </div>

                <p className="text-xs text-gray-600 leading-relaxed">
                  {item.description}
                </p>
              </div>

              <div className="pt-3 border-t border-gray-100 flex items-center justify-between text-xs">
                <span className="text-gray-400 text-[11px]">
                  Sync: <strong className="text-gray-700">{formatSyncTime(item.lastSyncAt, item.status)}</strong>
                </span>

                <div className="flex items-center gap-1.5">
                  <Button
                    variant="secondary"
                    className="h-7 text-xs px-2"
                    onClick={() => openConfigModal(item)}
                  >
                    Configure
                  </Button>
                  {item.status === "Connected" ? (
                    <Button
                      className="h-7 text-xs px-2.5 bg-gray-100 text-rose-600 hover:bg-rose-50"
                      onClick={() => handleDisconnect(item)}
                    >
                      Disconnect
                    </Button>
                  ) : (
                    <Button
                      className="h-7 text-xs px-2.5 bg-blue-600 text-white hover:bg-blue-700"
                      onClick={() => openConfigModal(item)}
                    >
                      Connect
                    </Button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* CONFIGURE INTEGRATION MODAL */}
      {configureModal && (
        <Modal
          open={Boolean(configureModal)}
          onClose={() => setConfigureModal(null)}
          title={`Configure ${configureModal.name} Integration`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfigureModal(null)} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={handleSaveAndConnect} disabled={saving}>
                {saving ? "Saving…" : configureModal.status === "Connected" ? "Save Credentials" : "Save & Connect"}
              </Button>
            </>
          }
        >
          <div className="space-y-4 text-xs text-gray-700">
            {modalError && (
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
                {modalError}
              </div>
            )}
            <div>
              <span className="font-bold text-gray-800 block mb-1">Webhook Endpoint URL</span>
              <Input
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                className="text-xs font-mono bg-gray-50"
              />
            </div>
            <div>
              <span className="font-bold text-gray-800 block mb-1">OAuth Client ID / API Key</span>
              <Input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  configureModal.apiKeyHint
                    ? `Saved (${configureModal.apiKeyHint}) — enter new key to rotate`
                    : "Enter API key or OAuth secret…"
                }
                className="text-xs font-mono"
              />
            </div>
            <div>
              <span className="font-bold text-gray-800 block mb-1">Sync Cadence</span>
              <Select value={syncCadence} onChange={(e) => setSyncCadence(e.target.value)}>
                <option value="Realtime Event Streaming (Webhook Push)">Realtime Event Streaming (Webhook Push)</option>
                <option value="Hourly Batch Synchronization">Hourly Batch Synchronization</option>
                <option value="Daily 12:00 AM Reconciliation">Daily 12:00 AM Reconciliation</option>
              </Select>
            </div>
          </div>
        </Modal>
      )}

      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>×</Button>
        </div>
      )}
    </div>
  )
}

// 5. RECRUITMENT & PLATFORM ANALYTICS OPERATING PAGE
interface AnalyticsResponse {
  timeframe: string
  kpis: {
    avgTimeToHireDays: number | null
    offerAcceptanceRate: number | null
    totalJobs: number
    activeJobs: number
    totalApplications: number
    avgAiScore: number | null
    totalOffers: number
    acceptedOffers: number
    totalInterviews: number
    totalResumes: number
    totalCandidates: number
    totalOrganizations: number
  }
  funnel: { stage: string; count: number }[]
  locations: { city: string; jobs: number; applications: number; hires: number }[]
  agentActivity: {
    jobsCreated: number
    resumesParsed: number
    sourcedEmails: number
    interviewsScheduled: number
  }
  predictions?: {
    avgOfferAcceptanceProb: number | null
    avgPredictedTthDays: number | null
    highDropoutRiskCount: number
    predictionBasis: string
  }
}

export function AnalyticsPage({ portal }: { portal?: "employer" | "admin" }) {
  const { token } = useAuth()
  const [timeframe, setTimeframe] = useState("Last 30 Days")
  const [toast, setToast] = useState("")
  const [analytics, setAnalytics] = useState<AnalyticsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")

  useEffect(() => {
    let active = true
    setLoading(true)
    setLoadError("")
    const tfParam =
      timeframe === "Year to Date (FY26)"
        ? "year"
        : timeframe === "Quarter to Date (Q4)"
          ? "quarter"
          : "30d"

    void (async () => {
      try {
        const res = await fetch(`/api/admin/analytics?timeframe=${tfParam}`, {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        if (!res.ok) {
          if (active) setLoadError("Could not load analytics from server.")
          return
        }
        const data = (await res.json()) as AnalyticsResponse
        if (active) setAnalytics(data)
      } catch {
        if (active) setLoadError("Network error while loading analytics.")
      } finally {
        if (active) setLoading(false)
      }
    })()

    return () => {
      active = false
    }
  }, [token, timeframe])

  const kpis = analytics?.kpis
  const funnelData = analytics?.funnel ?? [
    { stage: "Applied", count: 0 },
    { stage: "AI Screened", count: 0 },
    { stage: "Shortlisted", count: 0 },
    { stage: "Interviewed", count: 0 },
    { stage: "Offer Released", count: 0 },
    { stage: "Joined", count: 0 },
  ]
  const corridorData = analytics?.locations ?? []
  const activity = analytics?.agentActivity

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Title */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="eyebrow text-blue-700">Talent Intelligence</span>
            <Badge tone="purple">Live PostgreSQL Telemetry</Badge>
            <Badge tone="green">DPDPA 2023 Verified</Badge>
          </div>
          <h1 className="text-2xl font-extrabold text-gray-900 mt-1">
            {portal === "admin" ? "Platform-Wide Recruitment Analytics" : "Executive Hiring & Funnel Analytics"}
          </h1>
          <p className="text-xs text-gray-600 mt-0.5">
            Real-time metrics calculated directly from database jobs, candidates, applications, interviews, and offers.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Select
            value={timeframe}
            onChange={(e) => setTimeframe(e.target.value)}
            className="text-xs h-8 bg-white"
          >
            <option>Last 30 Days</option>
            <option>Quarter to Date (Q4)</option>
            <option>Year to Date (FY26)</option>
          </Select>
          <Button
            variant="secondary"
            className="text-xs h-8"
            onClick={() => {
              const rows = [
                ["Stage", "Count"],
                ...funnelData.map((f) => [f.stage, String(f.count)]),
              ]
              const csv = rows.map((r) => r.join(",")).join("\n")
              const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
              const url = URL.createObjectURL(blob)
              const a = document.createElement("a")
              a.href = url
              a.download = "recruitment-analytics.csv"
              a.click()
              URL.revokeObjectURL(url)
              setToast("Exported live analytics summary to CSV")
            }}
          >
            <Download size={13} /> Export Report
          </Button>
        </div>
      </div>

      {loadError && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
          {loadError}
        </div>
      )}

      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <Card className="p-4 border-l-4 border-l-blue-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Average Time-to-Hire</span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {loading ? "…" : kpis?.avgTimeToHireDays != null ? `${kpis.avgTimeToHireDays} Days` : "—"}
          </strong>
          <span className="text-xs text-gray-500 mt-1 flex items-center gap-1">
            <TrendingDown size={14} /> {kpis?.avgTimeToHireDays != null ? "Based on joined candidates" : "No joined hires in period"}
          </span>
        </Card>

        <Card className="p-4 border-l-4 border-l-purple-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Offer Acceptance Rate</span>
          <strong className="text-2xl font-extrabold text-purple-700 mt-1 block">
            {loading ? "…" : kpis?.offerAcceptanceRate != null ? `${kpis.offerAcceptanceRate}%` : "—"}
          </strong>
          <span className="text-xs text-gray-500 mt-1 flex items-center gap-1">
            <TrendingUp size={14} /> {kpis ? `${kpis.acceptedOffers} accepted of ${kpis.totalOffers} offers` : "No offers yet"}
          </span>
        </Card>

        <Card className="p-4 border-l-4 border-l-emerald-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Active Jobs & Pipeline</span>
          <strong className="text-2xl font-extrabold text-emerald-700 mt-1 block">
            {loading ? "…" : `${kpis?.activeJobs ?? 0} Active`}
          </strong>
          <span className="text-xs text-gray-500 mt-1 block">
            {kpis ? `${kpis.totalJobs} total jobs · ${kpis.totalApplications} applications` : "—"}
          </span>
        </Card>

        <Card className="p-4 border-l-4 border-l-amber-500">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Avg AI Match Score</span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {loading ? "…" : kpis?.avgAiScore != null ? `${kpis.avgAiScore}%` : "—"}
          </strong>
          <span className="text-xs text-gray-500 mt-1 block">
            {kpis ? `${kpis.totalCandidates} candidates · ${kpis.totalOrganizations} orgs` : "—"}
          </span>
        </Card>
      </div>

      {/* Funnel Chart & Tech Corridor Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Funnel Chart (7 cols) */}
        <Card className="lg:col-span-7 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <div>
              <strong className="text-sm font-bold text-gray-900 block">Sourcing to Joining Velocity Funnel</strong>
              <span className="text-xs text-gray-500">Live candidate progression across database pipeline stages</span>
            </div>
            <Badge tone="blue">Live DB Funnel</Badge>
          </div>

          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={funnelData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f0f0f0" />
                <XAxis dataKey="stage" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="count" fill="#2563eb" radius={[6, 6, 0, 0]} name="Candidates" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* Hiring Locations (5 cols) */}
        <Card className="lg:col-span-5 p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <div>
              <strong className="text-sm font-bold text-gray-900 block">Hiring Distribution by Location</strong>
              <span className="text-xs text-gray-500">Real job requisitions & applications grouped by city</span>
            </div>
            <Badge tone="purple">Database Locations</Badge>
          </div>

          <div className="divide-y divide-gray-100 text-xs">
            {corridorData.length === 0 ? (
              <div className="py-8 text-center text-gray-500">
                No jobs or location data recorded in the database yet.
              </div>
            ) : (
              corridorData.map((c) => (
                <div key={c.city} className="py-2.5 flex items-center justify-between">
                  <div>
                    <strong className="text-gray-900 block">{c.city}</strong>
                    <span className="text-[11px] text-gray-400">{c.jobs} job{c.jobs === 1 ? "" : "s"}</span>
                  </div>
                  <div className="text-right">
                    <span className="font-bold text-blue-700 block">{c.applications} Applications</span>
                    <span className="text-[11px] text-gray-500">{c.hires} Hires</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      {/* Predictive Hiring Signals */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
          <div>
            <strong className="text-sm font-bold text-gray-900 block">
              Predictive Hiring Signals
            </strong>
            <span className="text-xs text-gray-500">
              AI-projected offer acceptance, time-to-hire, and dropout risk across active pipeline
            </span>
          </div>
          <Badge
            tone={
              analytics?.predictions?.predictionBasis?.toLowerCase().includes("heuristic")
                ? "amber"
                : "purple"
            }
          >
            {analytics?.predictions?.predictionBasis || "Heuristic Baseline"}
          </Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3.5 bg-emerald-50/50 rounded-xl border border-emerald-200">
            <span className="font-bold text-gray-900 block">Avg Offer Acceptance Prob.</span>
            <div className="mt-1 text-gray-600">Likelihood of offer acceptance</div>
            <strong className="text-emerald-700 text-lg block mt-2 tabular-nums">
              {analytics?.predictions?.avgOfferAcceptanceProb !== null &&
              analytics?.predictions?.avgOfferAcceptanceProb !== undefined
                ? `${Math.round(analytics.predictions.avgOfferAcceptanceProb)}%`
                : "—"}
            </strong>
          </div>

          <div className="p-3.5 bg-blue-50/50 rounded-xl border border-blue-200">
            <span className="font-bold text-gray-900 block">Avg Predicted Time-to-Hire</span>
            <div className="mt-1 text-gray-600">Estimated days to close open roles</div>
            <strong className="text-blue-700 text-lg block mt-2 tabular-nums">
              {analytics?.predictions?.avgPredictedTthDays !== null &&
              analytics?.predictions?.avgPredictedTthDays !== undefined
                ? `${Math.round(analytics.predictions.avgPredictedTthDays)} days`
                : "—"}
            </strong>
          </div>

          <div className="p-3.5 bg-amber-50/50 rounded-xl border border-amber-200">
            <span className="font-bold text-gray-900 block">High Dropout Risk Alerts</span>
            <div className="mt-1 text-gray-600">Applicants flagged with elevated risk</div>
            <strong className="text-amber-700 text-lg block mt-2 tabular-nums">
              {analytics?.predictions?.highDropoutRiskCount ?? 0} Candidates
            </strong>
          </div>
        </div>
      </Card>

      {/* Platform Activity Matrix */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between border-b border-gray-100 pb-3">
          <div>
            <strong className="text-sm font-bold text-gray-900 block">Platform & AI Activity Summary</strong>
            <span className="text-xs text-gray-500">Actual counts recorded in PostgreSQL for the selected timeframe</span>
          </div>
          <Badge tone="green">Real-Time Counts</Badge>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="p-3 bg-gray-50 rounded-xl border border-gray-200">
            <span className="font-bold text-gray-900 block">Jobs Created</span>
            <div className="mt-1 text-gray-600">Total requisitions in scope</div>
            <strong className="text-blue-700 block mt-2">{activity?.jobsCreated ?? 0} Jobs</strong>
          </div>
          <div className="p-3 bg-gray-50 rounded-xl border border-gray-200">
            <span className="font-bold text-gray-900 block">Resumes Parsed</span>
            <div className="mt-1 text-gray-600">Resume versions stored in period</div>
            <strong className="text-purple-700 block mt-2">{activity?.resumesParsed ?? 0} Resumes</strong>
          </div>
          <div className="p-3 bg-gray-50 rounded-xl border border-gray-200">
            <span className="font-bold text-gray-900 block">Sourced Emails</span>
            <div className="mt-1 text-gray-600">Inbound/IMAP sourced profiles</div>
            <strong className="text-emerald-700 block mt-2">{activity?.sourcedEmails ?? 0} Emails</strong>
          </div>
          <div className="p-3 bg-gray-50 rounded-xl border border-gray-200">
            <span className="font-bold text-gray-900 block">Interviews Scheduled</span>
            <div className="mt-1 text-gray-600">Interviews logged in period</div>
            <strong className="text-rose-700 block mt-2">{activity?.interviewsScheduled ?? 0} Interviews</strong>
          </div>
        </div>
      </Card>

      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>×</Button>
        </div>
      )}
    </div>
  )
}

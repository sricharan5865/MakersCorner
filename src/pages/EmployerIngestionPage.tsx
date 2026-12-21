import { useCallback, useEffect, useMemo, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  GitMerge,
  RefreshCw,
  RotateCw,
  Search,
} from "lucide-react"
import { useAuth } from "../context/AuthContext"
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui"

type IngestionLogItem = {
  id: string
  organizationId?: string | null
  source: string
  fileName?: string | null
  candidateId?: string | null
  status: string
  message?: string | null
  createdAt: string
}

type PendingCvItem = {
  id: string
  source?: string
  fileName?: string | null
  candidateId?: string | null
  candidateName?: string | null
  candidateEmail?: string | null
  jobTitle?: string | null
  status: string
  stage?: string | null
  message?: string | null
  ageDays?: number
  createdAt: string
}

function getStatusTone(status: string): "green" | "amber" | "red" | "blue" | "purple" | "neutral" {
  const s = status.toUpperCase()
  if (s === "PROCESSED" || s === "COMPLETED" || s === "CREATED" || s === "UPDATED") return "green"
  if (s === "DUPLICATE" || s === "PENDING" || s === "PENDING_REVIEW") return "amber"
  if (s === "FAILED" || s === "ERROR") return "red"
  if (s === "SKIPPED") return "neutral"
  return "blue"
}

function escapeCsvCell(value: unknown): string {
  const str = String(value ?? "")
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function EmployerIngestionPage() {
  const { token } = useAuth()
  const [activeTab, setActiveTab] = useState<"logs" | "pending">("logs")
  const [logs, setLogs] = useState<IngestionLogItem[]>([])
  const [pendingCvs, setPendingCvs] = useState<PendingCvItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [toast, setToast] = useState("")

  const [statusFilter, setStatusFilter] = useState("ALL")
  const [sourceFilter, setSourceFilter] = useState("ALL")
  const [searchQuery, setSearchQuery] = useState("")
  const [reEvaluatingId, setReEvaluatingId] = useState<string | null>(null)

  // Duplicate resolution modal state
  const [resolveTarget, setResolveTarget] = useState<IngestionLogItem | null>(null)
  const [resolveAction, setResolveAction] = useState<"update" | "skip" | "create-new">("update")
  const [resolving, setResolving] = useState(false)

  const fetchData = useCallback(async () => {
    setLoading(true)
    setError("")
    try {
      const params = new URLSearchParams()
      if (statusFilter !== "ALL") params.set("status", statusFilter)
      if (sourceFilter !== "ALL") params.set("source", sourceFilter)
      const qs = params.toString() ? `?${params.toString()}` : ""

      const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
      const [logsRes, pendingRes] = await Promise.all([
        fetch(`/api/ingestion/logs${qs}`, {
          credentials: "include",
          headers: authHeaders,
        }),
        fetch("/api/ingestion/pending-cvs", {
          credentials: "include",
          headers: authHeaders,
        }),
      ])

      if (!logsRes.ok) {
        const body = (await logsRes.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || `Failed to load ingestion logs (HTTP ${logsRes.status})`)
      }

      const logsJson = (await logsRes.json()) as { logs?: IngestionLogItem[] } | IngestionLogItem[]
      const parsedLogs = Array.isArray(logsJson) ? logsJson : (logsJson.logs ?? [])
      setLogs(parsedLogs)

      if (pendingRes.ok) {
        const pendingJson = (await pendingRes.json()) as
          | { pendingCvs?: PendingCvItem[]; items?: PendingCvItem[] }
          | PendingCvItem[]
        const parsedPending = Array.isArray(pendingJson)
          ? pendingJson
          : (pendingJson.pendingCvs ?? pendingJson.items ?? [])
        setPendingCvs(parsedPending)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load ingestion telemetry.")
    } finally {
      setLoading(false)
    }
  }, [token, statusFilter, sourceFilter])

  useEffect(() => {
    void fetchData()
  }, [fetchData])

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return logs.filter((log) => {
      if (statusFilter !== "ALL" && log.status.toUpperCase() !== statusFilter) return false
      if (sourceFilter !== "ALL" && log.source.toUpperCase() !== sourceFilter) return false
      if (!q) return true
      return (
        (log.fileName || "").toLowerCase().includes(q) ||
        (log.message || "").toLowerCase().includes(q) ||
        (log.source || "").toLowerCase().includes(q) ||
        (log.candidateId || "").toLowerCase().includes(q)
      )
    })
  }, [logs, statusFilter, sourceFilter, searchQuery])

  const filteredPending = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return pendingCvs
    return pendingCvs.filter(
      (item) =>
        (item.fileName || "").toLowerCase().includes(q) ||
        (item.candidateName || "").toLowerCase().includes(q) ||
        (item.candidateEmail || "").toLowerCase().includes(q) ||
        (item.jobTitle || "").toLowerCase().includes(q) ||
        (item.message || "").toLowerCase().includes(q),
    )
  }, [pendingCvs, searchQuery])

  const stats = useMemo(() => {
    const total = logs.length
    const processed = logs.filter((l) => ["PROCESSED", "COMPLETED", "CREATED", "UPDATED"].includes(l.status.toUpperCase())).length
    const duplicates = logs.filter((l) => l.status.toUpperCase() === "DUPLICATE").length
    const failed = logs.filter((l) => ["FAILED", "ERROR"].includes(l.status.toUpperCase())).length
    return { total, processed, duplicates, failed, pending: pendingCvs.length }
  }, [logs, pendingCvs])

  const uniqueSources = useMemo(() => {
    const set = new Set<string>(["IMAP", "PUBLIC_PORTAL", "UPLOAD", "OUTLOOK", "GMAIL"])
    logs.forEach((l) => {
      if (l.source) set.add(l.source.toUpperCase())
    })
    return Array.from(set)
  }, [logs])

  async function handleReEvaluate(logId: string) {
    setReEvaluatingId(logId)
    try {
      const res = await fetch(`/api/ingestion/logs/${logId}/re-evaluate`, {
        method: "POST",
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
      if (!res.ok) {
        setToast(body.error || `Re-evaluation failed (HTTP ${res.status})`)
        return
      }
      setToast(body.message || "Ingestion entry re-evaluated.")
      await fetchData()
    } finally {
      setReEvaluatingId(null)
    }
  }

  async function handleResolveDuplicate() {
    if (!resolveTarget) return
    setResolving(true)
    try {
      const res = await fetch("/api/ingestion/resolve-duplicate", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          logId: resolveTarget.id,
          action: resolveAction,
        }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
      if (!res.ok) {
        setToast(body.error || `Failed to resolve duplicate (HTTP ${res.status})`)
        return
      }
      setToast(body.message || `Duplicate resolved (${resolveAction}).`)
      setResolveTarget(null)
      await fetchData()
    } finally {
      setResolving(false)
    }
  }

  function handleExportCsv() {
    const isPending = activeTab === "pending"
    const headers = isPending
      ? ["ID", "Source", "File Name", "Candidate", "Email", "Job Title", "Status", "Message", "Created At"]
      : ["ID", "Source", "File Name", "Candidate ID", "Status", "Message", "Created At"]

    const rows = isPending
      ? filteredPending.map((item) => [
          item.id,
          item.source || "",
          item.fileName || "",
          item.candidateName || "",
          item.candidateEmail || "",
          item.jobTitle || "",
          item.status,
          item.message || "",
          item.createdAt,
        ])
      : filteredLogs.map((log) => [
          log.id,
          log.source,
          log.fileName || "",
          log.candidateId || "",
          log.status,
          log.message || "",
          log.createdAt,
        ])

    const csv = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n")
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `makerscorner-${isPending ? "pending-cvs" : "ingestion-logs"}-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
    setToast(`Exported ${rows.length} rows to CSV.`)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Resume Ingestion &amp; Pending CVs</h1>
          <p className="text-sm text-slate-600 mt-1">
            Real-time tracker for IMAP, public portal, and bulk CV ingestion with duplicate resolution and re-evaluation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={handleExportCsv}>
            <Download className="w-4 h-4 mr-1.5" />
            Export CSV
          </Button>
          <Button onClick={() => void fetchData()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Card className="p-4">
          <div className="text-xs font-semibold text-slate-500">Total Logs</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">{stats.total}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-semibold text-emerald-600">Processed</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1">{stats.processed}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-semibold text-amber-600">Duplicates</div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1">{stats.duplicates}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-semibold text-rose-600">Failed</div>
          <div className="text-2xl font-extrabold text-rose-700 mt-1">{stats.failed}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-semibold text-blue-600">Pending CVs</div>
          <div className="text-2xl font-extrabold text-blue-700 mt-1">{stats.pending}</div>
        </Card>
      </div>

      {/* Tabs & Filters */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button
              variant={activeTab === "logs" ? "primary" : "secondary"}
              onClick={() => setActiveTab("logs")}
            >
              <FileSpreadsheet className="w-4 h-4 mr-1.5" />
              Ingestion Logs ({filteredLogs.length})
            </Button>
            <Button
              variant={activeTab === "pending" ? "primary" : "secondary"}
              onClick={() => setActiveTab("pending")}
            >
              <Clock className="w-4 h-4 mr-1.5" />
              Pending CVs ({filteredPending.length})
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search file, candidate, message..."
                className="pl-8 w-56"
              />
            </div>
            {activeTab === "logs" && (
              <>
                <Select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-40"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PROCESSED">Processed</option>
                  <option value="DUPLICATE">Duplicate</option>
                  <option value="PENDING">Pending</option>
                  <option value="FAILED">Failed</option>
                  <option value="SKIPPED">Skipped</option>
                </Select>
                <Select
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="w-40"
                >
                  <option value="ALL">All Sources</option>
                  {uniqueSources.map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </Select>
              </>
            )}
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {activeTab === "logs" ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 uppercase">
                  <th className="py-2.5 pr-3">Source</th>
                  <th className="py-2.5 pr-3">File / Reference</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5 pr-3">Details</th>
                  <th className="py-2.5 pr-3">Timestamp</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Loading ingestion logs...
                    </td>
                  </tr>
                ) : filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No ingestion logs match your filters.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-3 font-semibold text-slate-800">{log.source}</td>
                      <td className="py-3 pr-3 text-slate-700">
                        <div className="font-medium">{log.fileName || "—"}</div>
                        {log.candidateId && (
                          <div className="text-[11px] text-slate-400">Candidate: {log.candidateId}</div>
                        )}
                      </td>
                      <td className="py-3 pr-3">
                        <Badge tone={getStatusTone(log.status)}>{log.status}</Badge>
                      </td>
                      <td className="py-3 pr-3 text-slate-600 max-w-xs truncate" title={log.message || ""}>
                        {log.message || "—"}
                      </td>
                      <td className="py-3 pr-3 text-slate-500 whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                      <td className="py-3 text-right whitespace-nowrap space-x-2">
                        {log.status.toUpperCase() === "DUPLICATE" && (
                          <Button
                            variant="secondary"
                            onClick={() => {
                              setResolveTarget(log)
                              setResolveAction("update")
                            }}
                          >
                            <GitMerge className="w-3.5 h-3.5 mr-1" />
                            Resolve
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          disabled={reEvaluatingId === log.id}
                          onClick={() => void handleReEvaluate(log.id)}
                        >
                          <RotateCw
                            className={`w-3.5 h-3.5 mr-1 ${reEvaluatingId === log.id ? "animate-spin" : ""}`}
                          />
                          Re-evaluate
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 uppercase">
                  <th className="py-2.5 pr-3">Candidate / File</th>
                  <th className="py-2.5 pr-3">Source / Role</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5 pr-3">Notes</th>
                  <th className="py-2.5 pr-3">Received</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && filteredPending.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Loading pending CVs...
                    </td>
                  </tr>
                ) : filteredPending.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No pending CVs requiring review.
                    </td>
                  </tr>
                ) : (
                  filteredPending.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-slate-800">
                          {item.candidateName || item.fileName || "Unnamed CV"}
                        </div>
                        {item.candidateEmail && (
                          <div className="text-[11px] text-slate-500">{item.candidateEmail}</div>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-slate-700">
                        <div>{item.source || "INGESTION"}</div>
                        {item.jobTitle && <div className="text-[11px] text-slate-500">{item.jobTitle}</div>}
                      </td>
                      <td className="py-3 pr-3">
                        <Badge tone={getStatusTone(item.status || item.stage || "PENDING")}>
                          {item.status || item.stage || "PENDING"}
                        </Badge>
                      </td>
                      <td className="py-3 pr-3 text-slate-600 max-w-xs truncate">
                        {item.message || (typeof item.ageDays === "number" ? `${item.ageDays}d pending` : "—")}
                      </td>
                      <td className="py-3 pr-3 text-slate-500 whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleString()}
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        <Button
                          variant="ghost"
                          disabled={reEvaluatingId === item.id}
                          onClick={() => void handleReEvaluate(item.id)}
                        >
                          <RotateCw
                            className={`w-3.5 h-3.5 mr-1 ${reEvaluatingId === item.id ? "animate-spin" : ""}`}
                          />
                          Re-evaluate
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Duplicate Resolution Modal */}
      {resolveTarget && (
        <Modal
          open={Boolean(resolveTarget)}
          onClose={() => setResolveTarget(null)}
          title="Resolve Duplicate Candidate"
          footer={
            <>
              <Button variant="secondary" onClick={() => setResolveTarget(null)}>
                Cancel
              </Button>
              <Button onClick={() => void handleResolveDuplicate()} disabled={resolving}>
                {resolving ? "Applying..." : "Confirm Resolution"}
              </Button>
            </>
          }
        >
          <div className="space-y-4 text-xs text-slate-700">
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
              <div className="font-bold text-amber-900">
                {resolveTarget.fileName || "Duplicate Ingestion Entry"}
              </div>
              <div className="text-amber-800 mt-1">
                {resolveTarget.message || "A matching candidate profile already exists in your organization."}
              </div>
            </div>

            <label className="block font-bold text-slate-800">
              Resolution Action
              <Select
                value={resolveAction}
                onChange={(e) => setResolveAction(e.target.value as "update" | "skip" | "create-new")}
                className="mt-1"
              >
                <option value="update">Update existing candidate profile with newer CV</option>
                <option value="skip">Skip &amp; mark duplicate as resolved</option>
                <option value="create-new">Create a separate candidate record anyway</option>
              </Select>
            </label>
          </div>
        </Modal>
      )}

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

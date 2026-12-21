import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react"
import { Link, useSearchParams } from "react-router"
import { getToken } from "../lib/authToken"
import {
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  Copy,
  Gift,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Share2,
  TrendingUp,
  UserPlus,
  Users,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Select,
} from "../components/ui"
import { useAuth } from "../context/AuthContext"

export interface ReferralRecord {
  id: string
  organizationId: string
  jobId?: string | null
  jobTitle?: string | null
  referrerName: string
  referrerEmail: string
  candidateName: string
  candidateEmail: string
  candidatePhone?: string | null
  referralCode: string
  status: string
  bonusAmount: number
  notes?: string | null
  createdAt: string
}

interface ReferralAnalytics {
  totalReferrals: number
  hiredCount: number
  totalBonusAmount: number
  conversionRate?: number
}

interface JobOption {
  id: string
  title: string
  department?: string
  organizationId?: string
  organization?: { id: string; name: string }
}

const REFERRAL_STATUSES = [
  "SUBMITTED",
  "REVIEWING",
  "INTERVIEWING",
  "HIRED",
  "PAID",
  "REJECTED",
] as const

function statusTone(status: string): "neutral" | "blue" | "green" | "amber" | "purple" | "red" {
  switch (status.toUpperCase()) {
    case "HIRED":
    case "PAID":
      return "green"
    case "INTERVIEWING":
      return "purple"
    case "REVIEWING":
      return "blue"
    case "REJECTED":
      return "red"
    default:
      return "amber"
  }
}

function formatInr(amount: number): string {
  return `₹${(Number.isFinite(amount) ? amount : 0).toLocaleString("en-IN")}`
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

export function EmployerReferralsPage() {
  const { user } = useAuth()
  const [referrals, setReferrals] = useState<ReferralRecord[]>([])
  const [analytics, setAnalytics] = useState<ReferralAnalytics>({
    totalReferrals: 0,
    hiredCount: 0,
    totalBonusAmount: 0,
  })
  const [jobs, setJobs] = useState<JobOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [toast, setToast] = useState("")

  const [searchQuery, setSearchQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState("ALL")
  const [refreshTick, setRefreshTick] = useState(0)

  // Referral Link Generator state
  const [selectedJobId, setSelectedJobId] = useState("")
  const [customRefCode, setCustomRefCode] = useState("")
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Edit Referral Modal
  const [editing, setEditing] = useState<ReferralRecord | null>(null)
  const [editStatus, setEditStatus] = useState("SUBMITTED")
  const [editBonus, setEditBonus] = useState("0")
  const [editNotes, setEditNotes] = useState("")
  const [savingEdit, setSavingEdit] = useState(false)

  // Add Referral Modal
  const [createOpen, setCreateOpen] = useState(false)
  const [newJobId, setNewJobId] = useState("")
  const [newReferrerName, setNewReferrerName] = useState("")
  const [newReferrerEmail, setNewReferrerEmail] = useState("")
  const [newCandidateName, setNewCandidateName] = useState("")
  const [newCandidateEmail, setNewCandidateEmail] = useState("")
  const [newCandidatePhone, setNewCandidatePhone] = useState("")
  const [creating, setCreating] = useState(false)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => {
      setToast((prev) => (prev === msg ? "" : prev))
    }, 3000)
  }, [])

  useEffect(() => {
    const token = getToken()
    let active = true
    setLoading(true)
    setError("")
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

    Promise.all([
      fetch("/api/referrals", { credentials: "include", headers }).then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load referrals (${res.status})`)
        return res.json()
      }),
      fetch("/api/referrals/analytics", { credentials: "include", headers })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
      fetch("/api/jobs?limit=50", { headers })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
    ])
      .then(([listPayload, analyticsPayload, jobsPayload]) => {
        if (!active) return
        const rawList: ReferralRecord[] = Array.isArray(listPayload)
          ? listPayload
          : Array.isArray(listPayload?.referrals)
            ? listPayload.referrals
            : Array.isArray(listPayload?.data)
              ? listPayload.data
              : []
        setReferrals(rawList)

        if (analyticsPayload && typeof analyticsPayload === "object") {
          const a = (analyticsPayload.analytics ?? analyticsPayload) as Record<string, unknown>
          setAnalytics({
            totalReferrals: Number(a.totalReferrals ?? rawList.length) || 0,
            hiredCount:
              Number(
                a.hiredCount ??
                  rawList.filter((r) => ["HIRED", "PAID"].includes(r.status.toUpperCase())).length,
              ) || 0,
            totalBonusAmount:
              Number(
                a.totalBonusAmount ??
                  rawList.reduce((acc, r) => acc + (Number(r.bonusAmount) || 0), 0),
              ) || 0,
            conversionRate:
              typeof a.conversionRate === "number" ? a.conversionRate : undefined,
          })
        } else {
          setAnalytics({
            totalReferrals: rawList.length,
            hiredCount: rawList.filter((r) => ["HIRED", "PAID"].includes(r.status.toUpperCase()))
              .length,
            totalBonusAmount: rawList.reduce((acc, r) => acc + (Number(r.bonusAmount) || 0), 0),
          })
        }

        const rawJobs: JobOption[] = Array.isArray(jobsPayload)
          ? jobsPayload
          : Array.isArray(jobsPayload?.jobs)
            ? jobsPayload.jobs
            : []
        setJobs(rawJobs)
        if (rawJobs.length > 0 && !selectedJobId) {
          setSelectedJobId(rawJobs[0].id)
        }
      })
      .catch((err: unknown) => {
        if (!active) return
        setError(err instanceof Error ? err.message : "Could not load referral data.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [refreshTick])

  const jobTitleMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const j of jobs) {
      map.set(j.id, j.title)
    }
    return map
  }, [jobs])

  const filteredReferrals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return referrals.filter((r) => {
      if (statusFilter !== "ALL" && r.status.toUpperCase() !== statusFilter) return false
      if (!q) return true
      return (
        r.candidateName.toLowerCase().includes(q) ||
        r.candidateEmail.toLowerCase().includes(q) ||
        r.referrerName.toLowerCase().includes(q) ||
        r.referrerEmail.toLowerCase().includes(q) ||
        r.referralCode.toLowerCase().includes(q)
      )
    })
  }, [referrals, searchQuery, statusFilter])

  const origin = typeof window !== "undefined" ? window.location.origin : ""
  const orgId = user?.organizationId || jobs[0]?.organizationId || jobs[0]?.organization?.id || ""
  const generatedApplyLink = useMemo(() => {
    if (!selectedJobId) return ""
    const code = customRefCode.trim()
    const base = `${origin}/apply/${selectedJobId}`
    return code ? `${base}?ref=${encodeURIComponent(code)}` : base
  }, [origin, selectedJobId, customRefCode])

  const generatedReferFormLink = useMemo(() => {
    const params = new URLSearchParams()
    if (orgId) params.set("org", orgId)
    if (selectedJobId) params.set("jobId", selectedJobId)
    const qs = params.toString()
    return `${origin}/refer${qs ? `?${qs}` : ""}`
  }, [origin, orgId, selectedJobId])

  const handleCopy = async (text: string, key: string) => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(null), 2000)
    } catch {
      showToast("Clipboard unavailable. Copy the URL manually.")
    }
  }

  const openEditModal = (r: ReferralRecord) => {
    setEditing(r)
    setEditStatus(r.status || "SUBMITTED")
    setEditBonus(String(r.bonusAmount ?? 0))
    setEditNotes(r.notes || "")
  }

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault()
    if (!editing) return
    const token = getToken()
    setSavingEdit(true)
    try {
      const res = await fetch(`/api/referrals/${encodeURIComponent(editing.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          status: editStatus,
          bonusAmount: Math.max(0, Number.parseInt(editBonus, 10) || 0),
          notes: editNotes.trim() || null,
        }),
      })
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(errPayload.error || `Update failed (${res.status})`)
      }
      setEditing(null)
      showToast("Referral updated.")
      setRefreshTick((t) => t + 1)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update referral.")
    } finally {
      setSavingEdit(false)
    }
  }

  const handleCreateReferral = async (e: FormEvent) => {
    e.preventDefault()
    const token = getToken()
    setCreating(true)
    try {
      const res = await fetch("/api/referrals", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          jobId: newJobId || undefined,
          referrerName: newReferrerName.trim(),
          referrerEmail: newReferrerEmail.trim(),
          candidateName: newCandidateName.trim(),
          candidateEmail: newCandidateEmail.trim(),
          candidatePhone: newCandidatePhone.trim() || undefined,
        }),
      })
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(errPayload.error || `Create failed (${res.status})`)
      }
      setCreateOpen(false)
      setNewReferrerName("")
      setNewReferrerEmail("")
      setNewCandidateName("")
      setNewCandidateEmail("")
      setNewCandidatePhone("")
      showToast("Referral logged successfully.")
      setRefreshTick((t) => t + 1)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create referral.")
    } finally {
      setCreating(false)
    }
  }

  const conversionRate =
    analytics.conversionRate !== undefined
      ? analytics.conversionRate
      : analytics.totalReferrals > 0
        ? Math.round((analytics.hiredCount / analytics.totalReferrals) * 100)
        : 0

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <Badge tone="purple">Employee &amp; Partner Referrals</Badge>
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 mt-1">
            Referral Program &amp; Tracking
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track referred candidates, manage referral bonuses, and generate shareable referral
            links.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="secondary" onClick={() => setRefreshTick((t) => t + 1)}>
            <RefreshCw size={15} /> Refresh
          </Button>
          <Button onClick={() => setCreateOpen(true)}>
            <Plus size={15} /> Log Referral
          </Button>
        </div>
      </div>

      {toast && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-medium text-blue-800">
          {toast}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </div>
      )}

      {/* Analytics KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wider">
            Total Referrals <Users size={16} className="text-blue-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-2">{analytics.totalReferrals}</p>
          <p className="text-xs text-slate-500 mt-1">Across all open roles</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wider">
            Hired Referrals <Award size={16} className="text-emerald-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-2">{analytics.hiredCount}</p>
          <p className="text-xs text-slate-500 mt-1">Converted to hires</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wider">
            Conversion Rate <TrendingUp size={16} className="text-purple-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-2">{conversionRate}%</p>
          <p className="text-xs text-slate-500 mt-1">Referral-to-hire ratio</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wider">
            Total Bonus Pool <Gift size={16} className="text-amber-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-2">
            {formatInr(analytics.totalBonusAmount)}
          </p>
          <p className="text-xs text-slate-500 mt-1">Committed &amp; paid rewards</p>
        </Card>
      </div>

      {/* Referral Link Generator */}
      <Card className="p-6 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Link2 size={17} className="text-blue-600" /> Referral Link Generator
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Share a direct guest-apply link with a referral code, or share the public referral
              submission portal.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Target Job Opening</span>
            <Select value={selectedJobId} onChange={(e) => setSelectedJobId(e.target.value)}>
              <option value="">All Roles / General Referral</option>
              {jobs.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                  {job.department ? ` (${job.department})` : ""}
                </option>
              ))}
            </Select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">
              Referral Code to Embed (optional)
            </span>
            <Input
              placeholder="e.g. REF-PRIYA01"
              value={customRefCode}
              onChange={(e) => setCustomRefCode(e.target.value)}
            />
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">
                Direct Guest Apply Link (with ?ref=)
              </span>
              <Button
                variant="secondary"
                disabled={!generatedApplyLink}
                onClick={() => handleCopy(generatedApplyLink, "apply")}
              >
                {copiedKey === "apply" ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === "apply" ? "Copied" : "Copy"}
              </Button>
            </div>
            <p className="text-xs font-mono text-slate-600 break-all">
              {generatedApplyLink || "Select a job above to generate a direct /apply/:jobId link."}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">
                Public Referral Submission Form
              </span>
              <Button
                variant="secondary"
                onClick={() => handleCopy(generatedReferFormLink, "refer")}
              >
                {copiedKey === "refer" ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === "refer" ? "Copied" : "Copy"}
              </Button>
            </div>
            <p className="text-xs font-mono text-slate-600 break-all">{generatedReferFormLink}</p>
          </div>
        </div>
      </Card>

      {/* Referrals Table */}
      <Card className="p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">Organization Referrals</h2>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <Input
                className="pl-9 w-60"
                placeholder="Search candidate, referrer, code..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <Select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="ALL">All Statuses</option>
              {REFERRAL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500 py-6">Loading referrals…</p>
        ) : filteredReferrals.length === 0 ? (
          <EmptyState
            icon={<Share2 size={24} />}
            title="No referrals found"
            description="Share your referral link or log a new candidate referral to get started."
            action={<Button onClick={() => setCreateOpen(true)}>Log First Referral</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                  <th className="py-3 pr-4 font-semibold">Candidate</th>
                  <th className="py-3 pr-4 font-semibold">Referrer</th>
                  <th className="py-3 pr-4 font-semibold">Role</th>
                  <th className="py-3 pr-4 font-semibold">Code</th>
                  <th className="py-3 pr-4 font-semibold">Status</th>
                  <th className="py-3 pr-4 font-semibold">Bonus</th>
                  <th className="py-3 pr-4 font-semibold">Date</th>
                  <th className="py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredReferrals.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 pr-4">
                      <div className="font-semibold text-slate-900">{r.candidateName}</div>
                      <div className="text-xs text-slate-500">{r.candidateEmail}</div>
                    </td>
                    <td className="py-3.5 pr-4">
                      <div className="font-medium text-slate-800">{r.referrerName}</div>
                      <div className="text-xs text-slate-500">{r.referrerEmail}</div>
                    </td>
                    <td className="py-3.5 pr-4 text-slate-700">
                      {r.jobTitle || (r.jobId ? jobTitleMap.get(r.jobId) : null) || "General"}
                    </td>
                    <td className="py-3.5 pr-4">
                      <span className="font-mono text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                        {r.referralCode}
                      </span>
                    </td>
                    <td className="py-3.5 pr-4">
                      <Badge tone={statusTone(r.status)}>{r.status}</Badge>
                    </td>
                    <td className="py-3.5 pr-4 font-semibold text-slate-800">
                      {formatInr(r.bonusAmount)}
                    </td>
                    <td className="py-3.5 pr-4 text-xs text-slate-500">
                      {formatDate(r.createdAt)}
                    </td>
                    <td className="py-3.5 text-right">
                      <Button variant="secondary" onClick={() => openEditModal(r)}>
                        Update
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Update Referral Modal */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `Update Referral · ${editing.candidateName}` : "Update Referral"}
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Referral Status</span>
            <Select value={editStatus} onChange={(e) => setEditStatus(e.target.value)}>
              {REFERRAL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Bonus Amount (INR ₹)</span>
            <Input
              type="number"
              min={0}
              value={editBonus}
              onChange={(e) => setEditBonus(e.target.value)}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Internal Notes</span>
            <textarea
              className="input min-h-[90px] py-2"
              placeholder="Interview progress, payout eligibility, or notes..."
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingEdit}>
              {savingEdit ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Log New Referral Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Log New Referral"
      >
        <form onSubmit={handleCreateReferral} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Job Role (optional)</span>
            <Select value={newJobId} onChange={(e) => setNewJobId(e.target.value)}>
              <option value="">General Referral</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                </option>
              ))}
            </Select>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Referrer Name *</span>
              <Input
                required
                value={newReferrerName}
                onChange={(e) => setNewReferrerName(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Referrer Email *</span>
              <Input
                required
                type="email"
                value={newReferrerEmail}
                onChange={(e) => setNewReferrerEmail(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Candidate Name *</span>
              <Input
                required
                value={newCandidateName}
                onChange={(e) => setNewCandidateName(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Candidate Email *</span>
              <Input
                required
                type="email"
                value={newCandidateEmail}
                onChange={(e) => setNewCandidateEmail(e.target.value)}
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Candidate Phone (optional)</span>
            <Input
              type="tel"
              value={newCandidatePhone}
              onChange={(e) => setNewCandidatePhone(e.target.value)}
            />
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? "Creating..." : "Create Referral"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}

export function PublicReferPage() {
  const [searchParams] = useSearchParams()
  const [jobs, setJobs] = useState<JobOption[]>([])
  const [organizationId, setOrganizationId] = useState(
    () => searchParams.get("org") || searchParams.get("organizationId") || "",
  )
  const [jobId, setJobId] = useState(() => searchParams.get("jobId") || "")
  const [referrerName, setReferrerName] = useState("")
  const [referrerEmail, setReferrerEmail] = useState("")
  const [candidateName, setCandidateName] = useState("")
  const [candidateEmail, setCandidateEmail] = useState("")
  const [candidatePhone, setCandidatePhone] = useState("")

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")
  const [createdCode, setCreatedCode] = useState("")
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const res = await fetch("/api/public/jobs")
        if (!res.ok) return
        const payload = (await res.json()) as { jobs?: JobOption[] } | JobOption[]
        const list = Array.isArray(payload) ? payload : payload.jobs ?? []
        if (!active) return
        setJobs(list)

        const paramJob = searchParams.get("jobId")
        if (paramJob) {
          const matched = list.find((j) => j.id === paramJob)
          if (matched) {
            setOrganizationId(matched.organizationId || matched.organization?.id || "")
          }
        } else if (!organizationId && list.length > 0) {
          const firstOrg = list[0].organizationId || list[0].organization?.id || ""
          if (firstOrg) setOrganizationId(firstOrg)
        }
      } catch {
        // Optional job list
      }
    })()
    return () => {
      active = false
    }
  }, [])

  const handleJobSelect = (selectedId: string) => {
    setJobId(selectedId)
    const matched = jobs.find((j) => j.id === selectedId)
    const matchedOrg = matched?.organizationId || matched?.organization?.id
    if (matchedOrg) {
      setOrganizationId(matchedOrg)
    }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError("")
    if (!organizationId.trim()) {
      setError("Please select a job role or provide an Organization ID.")
      return
    }
    if (!referrerName.trim() || !referrerEmail.trim() || !candidateName.trim() || !candidateEmail.trim()) {
      setError("Please fill in all required referrer and candidate fields.")
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch("/api/public/refer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: organizationId.trim(),
          jobId: jobId || undefined,
          referrerName: referrerName.trim(),
          referrerEmail: referrerEmail.trim(),
          candidateName: candidateName.trim(),
          candidateEmail: candidateEmail.trim(),
          candidatePhone: candidatePhone.trim() || undefined,
        }),
      })

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string
        referralCode?: string
        referral?: { referralCode?: string }
      }
      if (!res.ok) {
        setError(payload.error || `Referral could not be submitted (${res.status}).`)
        return
      }
      setCreatedCode(payload.referralCode || payload.referral?.referralCode || "SUBMITTED")
    } catch {
      setError("Network error while submitting referral.")
    } finally {
      setSubmitting(false)
    }
  }

  const applyShareUrl =
    typeof window !== "undefined" && jobId && createdCode
      ? `${window.location.origin}/apply/${jobId}?ref=${encodeURIComponent(createdCode)}`
      : ""

  const handleCopy = async () => {
    const text = applyShareUrl || createdCode
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-3xl px-4 py-3.5 flex items-center justify-between">
          <Link
            to="/"
            className="flex items-center gap-2 text-sm font-semibold text-slate-700 hover:text-blue-700"
          >
            <ArrowLeft size={16} /> Back to MakersCorner
          </Link>
          <div className="flex items-center gap-4">
            <Link to="/status" className="text-xs font-semibold text-slate-600 hover:text-blue-700">
              Track Status
            </Link>
            <Link to="/" className="text-sm font-extrabold tracking-tight text-slate-900">
              Makers<span className="text-blue-600">Corner</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10 space-y-6">
        {createdCode ? (
          <Card className="p-8 space-y-5 border-emerald-200">
            <div className="flex items-start gap-4">
              <div className="h-12 w-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <CheckCircle2 size={26} />
              </div>
              <div className="space-y-1">
                <Badge tone="green">Referral Recorded</Badge>
                <h1 className="text-2xl font-extrabold text-slate-900">
                  Thank you for referring {candidateName}
                </h1>
                <p className="text-sm text-slate-600">
                  Your referral has been logged. Share the referral code below with your candidate so
                  their application is attributed to you.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Referral Code
                </p>
                <p className="text-2xl font-mono font-extrabold text-slate-900 mt-1">
                  {createdCode}
                </p>
                {applyShareUrl && (
                  <p className="text-xs font-mono text-slate-500 mt-1 break-all">{applyShareUrl}</p>
                )}
              </div>
              <Button variant="secondary" onClick={handleCopy}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? "Copied" : applyShareUrl ? "Copy Apply Link" : "Copy Code"}
              </Button>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setCreatedCode("")
                  setCandidateName("")
                  setCandidateEmail("")
                  setCandidatePhone("")
                }}
              >
                Refer Another Candidate
              </Button>
              <Link to="/" className="btn btn-primary">
                Browse Open Roles
              </Link>
            </div>
          </Card>
        ) : (
          <Card className="p-6 md:p-8 space-y-6">
            <div className="space-y-1.5 border-b border-slate-100 pb-4">
              <Badge tone="purple">Candidate Referral Portal</Badge>
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
                <UserPlus size={22} className="text-blue-600" /> Refer a Talented Candidate
              </h1>
              <p className="text-sm text-slate-600">
                Recommend someone for an open role and receive a unique referral code for tracking.
              </p>
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block space-y-1.5 md:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Open Role (recommended)
                  </span>
                  <Select value={jobId} onChange={(e) => handleJobSelect(e.target.value)}>
                    <option value="">General Talent Referral (select if no specific role)</option>
                    {jobs.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.title}
                        {j.organization?.name ? ` · ${j.organization.name}` : ""}
                      </option>
                    ))}
                  </Select>
                </label>

                {!jobId && (
                  <label className="block space-y-1.5 md:col-span-2">
                    <span className="text-xs font-semibold text-slate-700">
                      Organization ID <span className="text-red-500">*</span>
                    </span>
                    <Input
                      required
                      placeholder="Organization ID"
                      value={organizationId}
                      onChange={(e) => setOrganizationId(e.target.value)}
                    />
                  </label>
                )}

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Your Name (Referrer) <span className="text-red-500">*</span>
                  </span>
                  <Input
                    required
                    placeholder="e.g. Priya Nair"
                    value={referrerName}
                    onChange={(e) => setReferrerName(e.target.value)}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Your Email (Referrer) <span className="text-red-500">*</span>
                  </span>
                  <Input
                    required
                    type="email"
                    placeholder="priya@company.com"
                    value={referrerEmail}
                    onChange={(e) => setReferrerEmail(e.target.value)}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Candidate Name <span className="text-red-500">*</span>
                  </span>
                  <Input
                    required
                    placeholder="e.g. Rohan Mehta"
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Candidate Email <span className="text-red-500">*</span>
                  </span>
                  <Input
                    required
                    type="email"
                    placeholder="rohan@example.com"
                    value={candidateEmail}
                    onChange={(e) => setCandidateEmail(e.target.value)}
                  />
                </label>

                <label className="block space-y-1.5 md:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Candidate Phone (optional)
                  </span>
                  <Input
                    type="tel"
                    placeholder="+91 98765 43210"
                    value={candidatePhone}
                    onChange={(e) => setCandidatePhone(e.target.value)}
                  />
                </label>
              </div>

              <div className="flex justify-end pt-2">
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Submitting Referral..." : "Submit Referral"}
                </Button>
              </div>
            </form>
          </Card>
        )}
      </main>
    </div>
  )
}

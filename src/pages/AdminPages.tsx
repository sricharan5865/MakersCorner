import { useEffect, useState } from "react"
import { useNavigate } from "react-router"
import { useAuth } from "../context/AuthContext"
import { fetchWithTimeout } from "../lib/apiClient"
import { AUTONOMOUS_AGENT_COUNT } from "./AgentControlCenterPage"
import {
  Activity,
  ChevronRight,
  Bot,
  Building2,
  CheckCircle2,
  Filter,
  MoreHorizontal,
  Pause,
  Play,
  Search,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  Select,
} from "../components/ui"
import { SkeletonLine } from "../components/MotionPrimitives"

const agentCatalog: string[][] = [
  ["Employer Onboarding Agent", "Guides tenant setup and configuration", "Organization created", "Active", "Approval for external actions"],
  ["JD Authoring Agent", "Drafts inclusive, outcome-led job descriptions", "Recruiter request", "Active", "Human approval required"],
  ["Requirement Feasibility Agent", "Flags unrealistic role constraints", "Job draft saved", "Active", "Advisory only"],
  ["Job Distribution Agent", "Prepares channel-specific job posts", "Job approved", "Paused", "Publish approval required"],
  ["CV Ingestion Agent", "Extracts structured resume information", "Resume uploaded", "Active", "Auto-run"],
  ["Candidate Profile Agent", "Builds unified candidate profiles", "Candidate created", "Active", "Auto-run"],
  ["Identity / Duplicate Detection Agent", "Detects possible duplicate profiles", "Profile updated", "Active", "Merge approval required"],
  ["Match & Ranking Agent", "Surfaces explainable candidate recommendations", "Job published", "Active", "Human review required"],
  ["Candidate Discovery Agent", "Finds candidates across the talent network", "Search requested", "Active", "Consent policies enforced"],
  ["Outreach Agent", "Drafts personalized candidate outreach", "Sequence started", "Paused", "Send approval required"],
  ["WhatsApp Survey Agent", "Runs consented screening surveys", "Candidate opts in", "Active", "Template approval required"],
  ["Eligibility Agent", "Checks configured role eligibility rules", "Application received", "Active", "Advisory only"],
  ["Candidate Gap Agent", "Explains skill and experience gaps", "Match generated", "Active", "Advisory only"],
  ["CV Coach Agent", "Suggests candidate-owned resume improvements", "Candidate request", "Active", "Candidate controls changes"],
]

function Header({
  title,
  text,
  action,
}: {
  title: string
  text: string
  action?: React.ReactNode
}) {
  return (
    <div className="page-header">
      <div>
        <span className="eyebrow">Platform administration</span>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
      {action}
    </div>
  )
}

interface AdminDashboardStats {
  organizations: number
  users: number
  activeJobs: number
  applications: number
  interviews: number
}

interface SearchOpsStatus {
  activeMode: string
  corpus: { candidateCount: number; chunkCount: number }
  readReplica: { configured: boolean; healthy: boolean; mode: string; latencyMs: number | null }
  opensearch: {
    configured: boolean
    healthy: boolean
    docCount: number | null
    latencyMs: number | null
    circuitBreaker?: { state: string }
  }
  qdrant: {
    configured: boolean
    healthy: boolean
    pointsCount: number | null
    vectorDim: number | null
    latencyMs: number | null
    circuitBreaker?: { state: string }
  }
  outbox?: {
    pending: number
    failed: number
    sent: number
    oldestPendingAt?: string | null
    oldestPendingAgeMs?: number | null
  }
}

function formatOutboxAge(ageMs: number): string {
  const totalMinutes = Math.max(0, Math.floor(ageMs / 60_000))
  if (totalMinutes < 1) return "<1m"
  const days = Math.floor(totalMinutes / (60 * 24))
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`
  return `${minutes}m`
}

export function AdminDashboard() {
  const navigate = useNavigate()
  const { user, token } = useAuth()
  const [stats, setStats] = useState<AdminDashboardStats | null>(null)
  const [telemetryError, setTelemetryError] = useState("")
  const [agentSummary, setAgentSummary] = useState<{
    totalRuns: number
    errorCount: number
    successRate: number | null
    killSwitch: boolean
    pausedCount: number
  } | null>(null)
  const [topOrgs, setTopOrgs] = useState<
    { id: string; name: string; users: number; jobs: number }[]
  >([])
  const [apiHealth, setApiHealth] = useState<"checking" | "ok" | "down">("checking")
  const [searchOps, setSearchOps] = useState<SearchOpsStatus | null>(null)
  const [reindexing, setReindexing] = useState(false)
  const [reindexNotice, setReindexNotice] = useState("")
  const [exceptions, setExceptions] = useState<{
    failedOutbox: number
    pendingApprovals: number
    emailFailures24h: number
    dueDeletions: number
    totalExceptions: number
  } | null>(null)
  const [outboxOldestPending, setOutboxOldestPending] = useState<{
    ageMs: number
    ageLabel: string
    createdAt: string
  } | null>(null)
  // MC-301: Outbox retry preview modal state
  const [outboxModalOpen, setOutboxModalOpen] = useState(false)
  const [outboxFailedItems, setOutboxFailedItems] = useState<
    Array<{
      id: string
      event: string
      status: string
      attempts: number
      lastError: string | null
      createdAt: string
    }>
  >([])
  const [outboxListLoading, setOutboxListLoading] = useState(false)
  const [selectedOutboxId, setSelectedOutboxId] = useState<string | null>(null)
  const [outboxPreview, setOutboxPreview] = useState<{
    id: string
    event: string
    status: string
    idempotencyKey: string
    attempts: number
    nextAttemptAt: string
    processedAt: string | null
    createdAt: string
    downstreamAction: string
    payloadSummary: Record<string, string | number | boolean | null>
    lastError: string | null
    canRetry: boolean
    deliveryReceipt: {
      status: string
      attempts: number
      idempotencyKey: string
      processedAt: string | null
    }
  } | null>(null)
  const [outboxPreviewLoading, setOutboxPreviewLoading] = useState(false)
  const [outboxRetrying, setOutboxRetrying] = useState(false)
  const [outboxNotice, setOutboxNotice] = useState("")

  // MC-302 / MC-305 / MC-306 / MC-308 / MC-309: Workflow Recovery Console state
  const [opsTab, setOpsTab] = useState<"review" | "cooldown" | "overlap" | "tenants" | "hr">("review")
  const [opsNotice, setOpsNotice] = useState("")
  const [opsLoading, setOpsLoading] = useState(false)
  const [reviewCases, setReviewCases] = useState<
    Array<{
      key: string
      rootCause: string
      organizationId: string
      count: number
      needsReview: boolean
      events: string[]
      latestFailureAt: string
    }>
  >([])
  const [tenantStates, setTenantStates] = useState<
    Array<{
      organizationId: string
      name: string
      status: string
      processingPaused: boolean
      processingPauseReason: string | null
      pendingOutboxCount: number
    }>
  >([])
  const [hrSystems, setHrSystems] = useState<
    Array<{
      id: string
      name: string
      authType: string
      connected: boolean
      lastConnectionCheckAt: string | null
      lastEndToEndTransferAt: string | null
      transferVerified: boolean
      verificationStatus: string
    }>
  >([])
  const [cooldownOrgId, setCooldownOrgId] = useState("")
  const [cooldownRuleId, setCooldownRuleId] = useState("")
  const [cooldownTargetId, setCooldownTargetId] = useState("")
  const [cooldownResult, setCooldownResult] = useState<{
    suppressed: boolean
    reason: string
    recentCount: number
    nextEligibleAt: string | null
  } | null>(null)
  const [overlapOrgId, setOverlapOrgId] = useState("")
  const [overlapRuleAId, setOverlapRuleAId] = useState("")
  const [overlapRuleBId, setOverlapRuleBId] = useState("")
  const [overlapRules, setOverlapRules] = useState<Array<{ id: string; name: string }>>([])
  const [overlapPreview, setOverlapPreview] = useState<{
    overlapping: Array<{ event: string; summary: string }>
    onlyRuleA: Array<{ event: string; summary: string }>
    onlyRuleB: Array<{ event: string; summary: string }>
    note?: string
  } | null>(null)

  // Admin R18: Support & Escalation Queue state
  const [supportCases, setSupportCases] = useState<
    Array<{
      caseId: string
      title: string
      description: string
      owner: string
      severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL"
      status: "OPEN" | "ESCALATED" | "RESOLVED"
      slaDeadline: string
      updatedAt: string
    }>
  >([])
  const [supportLoading, setSupportLoading] = useState(false)
  const [supportNotice, setSupportNotice] = useState("")
  const [newCaseTitle, setNewCaseTitle] = useState("")
  const [newCaseOwner, setNewCaseOwner] = useState("")
  const [newCaseSeverity, setNewCaseSeverity] = useState<"LOW" | "MEDIUM" | "HIGH" | "CRITICAL">("HIGH")
  const [supportBusy, setSupportBusy] = useState(false)

  const authHeaders = (): Record<string, string> =>
    token ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } : { "Content-Type": "application/json" }

  const loadReviewQueue = async () => {
    setOpsLoading(true)
    setOpsNotice("")
    try {
      const res = await fetchWithTimeout("/api/ops/outbox/review-queue", {
        credentials: "include",
        headers: authHeaders(),
      })
      if (!res.ok) {
        setOpsNotice("Could not load grouped outbox review queue.")
        return
      }
      const data = (await res.json()) as { cases?: typeof reviewCases }
      setReviewCases(Array.isArray(data.cases) ? data.cases : [])
    } catch {
      setOpsNotice("Review queue endpoint unreachable.")
    } finally {
      setOpsLoading(false)
    }
  }

  const loadTenantStates = async () => {
    setOpsLoading(true)
    setOpsNotice("")
    try {
      const res = await fetchWithTimeout("/api/ops/tenants/processing-state", {
        credentials: "include",
        headers: authHeaders(),
      })
      if (!res.ok) {
        setOpsNotice("Could not load tenant processing state.")
        return
      }
      const data = (await res.json()) as { tenants?: typeof tenantStates }
      const tenants = Array.isArray(data.tenants) ? data.tenants : []
      setTenantStates(tenants)
      if (!cooldownOrgId && tenants[0]) setCooldownOrgId(tenants[0].organizationId)
      if (!overlapOrgId && tenants[0]) setOverlapOrgId(tenants[0].organizationId)
    } catch {
      setOpsNotice("Tenant processing endpoint unreachable.")
    } finally {
      setOpsLoading(false)
    }
  }

  const toggleTenantPause = async (organizationId: string, currentlyPaused: boolean) => {
    setOpsNotice("")
    try {
      const endpoint = currentlyPaused
        ? `/api/ops/tenants/${encodeURIComponent(organizationId)}/resume`
        : `/api/ops/tenants/${encodeURIComponent(organizationId)}/pause`
      const res = await fetchWithTimeout(endpoint, {
        method: "POST",
        credentials: "include",
        headers: authHeaders(),
        body: currentlyPaused ? "{}" : JSON.stringify({ reason: "Paused from Admin Workflow Recovery console" }),
      })
      if (!res.ok) {
        setOpsNotice("Failed to update tenant processing state.")
        return
      }
      setTenantStates((prev) =>
        prev.map((t) =>
          t.organizationId === organizationId ? { ...t, processingPaused: !currentlyPaused } : t,
        ),
      )
      setOpsNotice(currentlyPaused ? "Tenant processing resumed." : "Tenant processing paused.")
    } catch {
      setOpsNotice("Could not reach tenant pause/resume endpoint.")
    }
  }

  const loadHrHealth = async () => {
    setOpsLoading(true)
    setOpsNotice("")
    try {
      const res = await fetchWithTimeout("/api/ops/hr-integrations/health", {
        credentials: "include",
        headers: authHeaders(),
      })
      if (!res.ok) {
        setOpsNotice("Could not load HR integration verification status.")
        return
      }
      const data = (await res.json()) as { systems?: typeof hrSystems }
      setHrSystems(Array.isArray(data.systems) ? data.systems : [])
    } catch {
      setOpsNotice("HR integration health endpoint unreachable.")
    } finally {
      setOpsLoading(false)
    }
  }

  const runCooldownCheck = async () => {
    if (!cooldownOrgId.trim() || !cooldownRuleId.trim() || !cooldownTargetId.trim()) {
      setOpsNotice("Enter organization ID, rule ID, and target application ID.")
      return
    }
    setOpsLoading(true)
    setOpsNotice("")
    try {
      const res = await fetchWithTimeout("/api/ops/automations/cooldown-check", {
        method: "POST",
        credentials: "include",
        headers: authHeaders(),
        body: JSON.stringify({
          organizationId: cooldownOrgId.trim(),
          ruleId: cooldownRuleId.trim(),
          targetId: cooldownTargetId.trim(),
          windowSeconds: 300,
        }),
      })
      if (!res.ok) {
        setOpsNotice("Could not evaluate automation cooldown.")
        return
      }
      setCooldownResult((await res.json()) as typeof cooldownResult)
    } catch {
      setOpsNotice("Cooldown check endpoint unreachable.")
    } finally {
      setOpsLoading(false)
    }
  }

  const runOverlapPreview = async () => {
    if (!overlapOrgId.trim()) {
      setOpsNotice("Select an organization first.")
      return
    }
    setOpsLoading(true)
    setOpsNotice("")
    try {
      const res = await fetchWithTimeout("/api/ops/automations/overlap-preview", {
        method: "POST",
        credentials: "include",
        headers: authHeaders(),
        body: JSON.stringify({
          organizationId: overlapOrgId.trim(),
          ruleAId: overlapRuleAId || undefined,
          ruleBId: overlapRuleBId || undefined,
        }),
      })
      if (!res.ok) {
        setOpsNotice("Could not compute rule overlap preview.")
        return
      }
      const data = (await res.json()) as {
        availableRules?: Array<{ id: string; name: string }>
        overlapping?: Array<{ event: string; summary: string }>
        onlyRuleA?: Array<{ event: string; summary: string }>
        onlyRuleB?: Array<{ event: string; summary: string }>
        note?: string
      }
      if (Array.isArray(data.availableRules)) setOverlapRules(data.availableRules)
      setOverlapPreview({
        overlapping: data.overlapping ?? [],
        onlyRuleA: data.onlyRuleA ?? [],
        onlyRuleB: data.onlyRuleB ?? [],
        note: data.note,
      })
    } catch {
      setOpsNotice("Overlap preview endpoint unreachable.")
    } finally {
      setOpsLoading(false)
    }
  }

  const loadSupportCases = async () => {
    setSupportLoading(true)
    setSupportNotice("")
    try {
      const res = await fetchWithTimeout("/api/ops/support-cases", {
        credentials: "include",
        headers: authHeaders(),
      })
      if (!res.ok) {
        setSupportNotice("Could not load support & escalation cases.")
        return
      }
      const data = (await res.json()) as { cases?: typeof supportCases }
      setSupportCases(Array.isArray(data.cases) ? data.cases : [])
    } catch {
      setSupportNotice("Support cases endpoint unreachable.")
    } finally {
      setSupportLoading(false)
    }
  }

  const createSupportCase = async () => {
    if (!newCaseTitle.trim()) {
      setSupportNotice("Enter a title for the support case.")
      return
    }
    setSupportBusy(true)
    setSupportNotice("")
    try {
      const res = await fetchWithTimeout("/api/ops/support-cases", {
        method: "POST",
        credentials: "include",
        headers: authHeaders(),
        body: JSON.stringify({
          title: newCaseTitle.trim(),
          owner: newCaseOwner.trim() || "Platform Ops",
          severity: newCaseSeverity,
          status: "OPEN",
        }),
      })
      if (!res.ok) {
        setSupportNotice("Failed to create support case.")
        return
      }
      setNewCaseTitle("")
      setNewCaseOwner("")
      setSupportNotice("Support case created.")
      await loadSupportCases()
    } catch {
      setSupportNotice("Could not reach /api/ops/support-cases.")
    } finally {
      setSupportBusy(false)
    }
  }

  const updateSupportCaseStatus = async (caseId: string, status: "ESCALATED" | "RESOLVED") => {
    setSupportBusy(true)
    setSupportNotice("")
    try {
      const res = await fetchWithTimeout(`/api/ops/support-cases/${encodeURIComponent(caseId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: authHeaders(),
        body: JSON.stringify({ status }),
      })
      if (!res.ok) {
        setSupportNotice("Failed to update support case.")
        return
      }
      setSupportCases((prev) =>
        prev.map((c) => (c.caseId === caseId ? { ...c, status } : c)),
      )
      setSupportNotice(`Case ${caseId} marked ${status}.`)
    } catch {
      setSupportNotice("Could not update support case.")
    } finally {
      setSupportBusy(false)
    }
  }

  useEffect(() => {
    if (!user || user.role !== "SUPER_ADMIN") return
    void loadSupportCases()
  }, [user, token])

  useEffect(() => {
    if (!user || user.role !== "SUPER_ADMIN") return
    if (opsTab === "review") void loadReviewQueue()
    else if (opsTab === "tenants" || opsTab === "cooldown" || opsTab === "overlap") void loadTenantStates()
    else if (opsTab === "hr") void loadHrHealth()
  }, [opsTab, user, token])

  const loadOutboxPreview = async (id: string) => {
    setSelectedOutboxId(id)
    setOutboxPreviewLoading(true)
    setOutboxPreview(null)
    try {
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
      const res = await fetchWithTimeout(`/api/ops/outbox/${encodeURIComponent(id)}/preview`, {
        credentials: "include",
        headers,
      })
      if (!res.ok) {
        setOutboxNotice("Could not load outbox event preview.")
        return
      }
      const data = (await res.json()) as {
        preview?: typeof outboxPreview
      }
      setOutboxPreview(data.preview ?? null)
    } catch {
      setOutboxNotice("Could not reach /api/ops/outbox preview endpoint.")
    } finally {
      setOutboxPreviewLoading(false)
    }
  }

  const openOutboxRetryModal = async () => {
    setOutboxModalOpen(true)
    setOutboxNotice("")
    setOutboxListLoading(true)
    setOutboxPreview(null)
    setSelectedOutboxId(null)
    try {
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
      const [failedRes, deadRes] = await Promise.all([
        fetchWithTimeout("/api/ops/outbox?status=FAILED", { credentials: "include", headers }),
        fetchWithTimeout("/api/ops/outbox?status=DEAD", { credentials: "include", headers }),
      ])
      const failedData = failedRes.ok
        ? ((await failedRes.json()) as { items?: typeof outboxFailedItems })
        : { items: [] }
      const deadData = deadRes.ok
        ? ((await deadRes.json()) as { items?: typeof outboxFailedItems })
        : { items: [] }
      const combined = [...(failedData.items ?? []), ...(deadData.items ?? [])]
      setOutboxFailedItems(combined)
      if (combined[0]?.id) {
        void loadOutboxPreview(combined[0].id)
      }
    } catch {
      setOutboxNotice("Could not load failed/dead outbox events.")
    } finally {
      setOutboxListLoading(false)
    }
  }

  const confirmOutboxRetry = async () => {
    if (!selectedOutboxId) return
    setOutboxRetrying(true)
    setOutboxNotice("")
    try {
      const headers: Record<string, string> = token
        ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
        : { "Content-Type": "application/json" }
      const res = await fetchWithTimeout(`/api/ops/outbox/${encodeURIComponent(selectedOutboxId)}/retry`, {
        method: "POST",
        credentials: "include",
        headers,
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setOutboxNotice(data.error || "Retry failed.")
        return
      }
      setOutboxNotice(`Re-queued event ${selectedOutboxId} for retry.`)
      const remaining = outboxFailedItems.filter((item) => item.id !== selectedOutboxId)
      setOutboxFailedItems(remaining)
      setSearchOps((prev) =>
        prev?.outbox
          ? {
              ...prev,
              outbox: {
                ...prev.outbox,
                pending: prev.outbox.pending + 1,
                failed: Math.max(0, prev.outbox.failed - 1),
              },
            }
          : prev,
      )
      if (remaining[0]?.id) {
        void loadOutboxPreview(remaining[0].id)
      } else {
        setSelectedOutboxId(null)
        setOutboxPreview(null)
      }
    } catch {
      setOutboxNotice("Could not reach /api/ops/outbox retry endpoint.")
    } finally {
      setOutboxRetrying(false)
    }
  }

  useEffect(() => {
    if (!user || user.role !== "SUPER_ADMIN") return
    const controller = new AbortController()
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
    void (async () => {
      try {
        const res = await fetchWithTimeout("/api/ops/outbox?status=PENDING", {
          credentials: "include",
          headers,
          signal: controller.signal,
        })
        if (controller.signal.aborted || !res.ok) return
        const payload = (await res.json()) as {
          oldestPending?: { ageMs: number; ageLabel: string; createdAt: string } | null
        }
        if (!controller.signal.aborted) {
          setOutboxOldestPending(payload.oldestPending ?? null)
        }
      } catch {
        // Non-fatal: searchOps status still shows counts.
      }
    })()
    return () => controller.abort()
  }, [token, user])

  useEffect(() => {
    if (!user || user.role !== "SUPER_ADMIN") return
    const controller = new AbortController()
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
    void (async () => {
      try {
        const res = await fetchWithTimeout("/api/set5/admin/exceptions", {
          credentials: "include",
          headers,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (!res.ok) {
          console.warn(`GET /api/set5/admin/exceptions returned ${res.status}`)
          return
        }
        const payload = (await res.json()) as {
          exceptions?: {
            failedOutbox?: number
            pendingApprovals?: number
            emailFailures24h?: number
            dueDeletions?: number
          }
          totalExceptions?: number
        }
        if (controller.signal.aborted || !payload?.exceptions) return
        const { failedOutbox, pendingApprovals, emailFailures24h, dueDeletions } = payload.exceptions
        if (
          typeof failedOutbox === "number" &&
          typeof pendingApprovals === "number" &&
          typeof emailFailures24h === "number" &&
          typeof dueDeletions === "number"
        ) {
          setExceptions({
            failedOutbox,
            pendingApprovals,
            emailFailures24h,
            dueDeletions,
            totalExceptions:
              typeof payload.totalExceptions === "number"
                ? payload.totalExceptions
                : failedOutbox + pendingApprovals + emailFailures24h + dueDeletions,
          })
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          console.warn("Failed to load control-room exceptions:", err)
        }
      }
    })()
    return () => controller.abort()
  }, [token, user])

  useEffect(() => {
    let active = true

    void (async () => {
      try {
        const res = await fetch("/api/health", { signal: AbortSignal.timeout(20000) })
        if (active) setApiHealth(res.ok ? "ok" : "down")
      } catch {
        if (active) setApiHealth("down")
      }
    })()

    void (async () => {
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
      try {
        const [analyticsRes, orgsRes, usersRes, searchOpsRes, runsRes, ctrlRes] = await Promise.all([
          fetch("/api/admin/analytics?timeframe=30d", { credentials: "include", headers, signal: AbortSignal.timeout(20000) }),
          fetch("/api/admin/organizations?limit=3", { credentials: "include", headers, signal: AbortSignal.timeout(20000) }),
          fetch("/api/admin/users?limit=1", { credentials: "include", headers, signal: AbortSignal.timeout(20000) }),
          fetch("/api/search-ops/status", { credentials: "include", headers, signal: AbortSignal.timeout(20000) }),
          fetch("/api/admin/agent-runs?days=7", { credentials: "include", headers, signal: AbortSignal.timeout(20000) }),
          fetch("/api/admin/agents/control", { credentials: "include", headers, signal: AbortSignal.timeout(20000) }),
        ])
        if (!active) return
        if (searchOpsRes.ok) {
          setSearchOps((await searchOpsRes.json()) as SearchOpsStatus)
        }
        if (runsRes.ok || ctrlRes.ok) {
          const runsJson = runsRes.ok
            ? ((await runsRes.json().catch(() => ({}))) as {
                summary?: { totalRuns?: number; errorCount?: number; successRate?: number | null }
              })
            : null
          const ctrlJson = ctrlRes.ok
            ? ((await ctrlRes.json().catch(() => ({}))) as {
                control?: { agentKillSwitch?: boolean; pausedAgents?: string[] }
              })
            : null
          setAgentSummary({
            totalRuns: runsJson?.summary?.totalRuns ?? 0,
            errorCount: runsJson?.summary?.errorCount ?? 0,
            successRate: runsJson?.summary?.successRate ?? null,
            killSwitch: Boolean(ctrlJson?.control?.agentKillSwitch),
            pausedCount: ctrlJson?.control?.pausedAgents?.length ?? 0,
          })
        }
        if (!analyticsRes.ok || !usersRes.ok) {
          setTelemetryError("Some platform metrics could not be loaded.")
          return
        }
        const analytics = (await analyticsRes.json()) as {
          kpis?: {
            totalOrganizations?: number
            activeJobs?: number
            totalApplications?: number
            totalInterviews?: number
          }
        }
        const orgsPayload = orgsRes.ok
          ? ((await orgsRes.json()) as {
              organizations?: {
                id: string
                name: string
                _count?: { users?: number; jobs?: number } | null
              }[]
            })
          : null
        const usersPayload = (await usersRes.json()) as { total?: number }
        if (!active) return
        setTelemetryError("")
        setStats({
          organizations: analytics?.kpis?.totalOrganizations ?? 0,
          users: usersPayload?.total ?? 0,
          activeJobs: analytics?.kpis?.activeJobs ?? 0,
          applications: analytics?.kpis?.totalApplications ?? 0,
          interviews: analytics?.kpis?.totalInterviews ?? 0,
        })
        setTopOrgs(
          (orgsPayload?.organizations ?? []).map((org) => ({
            id: org.id,
            name: org.name,
            users: org._count?.users ?? 0,
            jobs: org._count?.jobs ?? 0,
          })),
        )
      } catch {
        if (active) setTelemetryError("Platform telemetry is temporarily unreachable.")
      }
    })()

    return () => {
      active = false
    }
  }, [token])

  const quickLinks: [string, string, typeof Building2, string][] = [
    ["Organizations", stats ? String(stats.organizations) : "—", Building2, "/admin/organizations"],
    ["Users", stats ? String(stats.users) : "—", Users, "/admin/users"],
    ["AI agents", String(AUTONOMOUS_AGENT_COUNT), Bot, "/admin/agents"],
    ["Audit logs", "Live", Activity, "/admin/audit"],
  ]

  return (
    <div className="home-simple">
      <aside className="home-left">
        <Card className="home-profile">
          <div className="home-avatar-ring" style={{ "--p": 0 } as React.CSSProperties}>
            <span>
              {(user?.fullName || "PA")
                .split(/\s+/)
                .filter(Boolean)
                .map((word) => word[0])
                .slice(0, 2)
                .join("")
                .toUpperCase()}
            </span>
          </div>
          <small className="home-ring-label">Platform administration</small>
          <h2>{user?.fullName || "Platform Administrator"}</h2>
          <p>{(user?.role || "SUPER_ADMIN").replace(/_/g, " ")}</p>
          <p className="home-muted">{user?.email || ""}</p>
          <Button
            className="home-pill-btn"
            onClick={() => navigate("/admin/security")}
          >
            <ShieldCheck size={16} /> Security center
          </Button>
        </Card>
        <Card className="home-links">
          {quickLinks.map(([label, count, Icon, to]) => (
            <button type="button" key={label} onClick={() => navigate(to)}>
              <Icon size={17} />
              <span>{label}</span>
              <b>{count}</b>
              <ChevronRight size={15} />
            </button>
          ))}
        </Card>
      </aside>

      <section className="home-center">
        <button
          type="button"
          className="home-hero"
          onClick={() => navigate("/admin/analytics")}
        >
          <h2>
            Platform <span>at a glance</span>
          </h2>
          <p>Tenant growth, usage and reliability this month.</p>
          <div className="home-hero-chips">
            {[
              [stats ? String(stats.organizations) : "—", "organizations"],
              [stats ? String(stats.users) : "—", "users"],
              [stats ? String(stats.activeJobs) : "—", "active jobs"],
              [stats ? String(stats.applications) : "—", "applications"],
            ].map(([value, label]) => (
              <span key={label}>
                <strong>{value}</strong>
                <small>{label}</small>
              </span>
            ))}
          </div>
        </button>

        {exceptions && (
          <Card className="p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <span className="text-sm font-semibold">Control-Room Exceptions</span>
              <Badge tone={exceptions.totalExceptions > 0 ? "red" : "green"}>
                {exceptions.totalExceptions > 0 ? `${exceptions.totalExceptions} active` : "All clear"}
              </Badge>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {[
                { label: "Failed outbox", count: exceptions.failedOutbox },
                { label: "Pending approvals", count: exceptions.pendingApprovals },
                { label: "Email failures (24h)", count: exceptions.emailFailures24h },
                { label: "Due deletions", count: exceptions.dueDeletions },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/60 px-3.5 py-2.5 text-xs"
                >
                  <span className="font-medium text-[var(--ink)]">{item.label}</span>
                  <Badge tone={item.count > 0 ? "red" : "neutral"}>{item.count}</Badge>
                </div>
              ))}
            </div>
          </Card>
        )}

        {user?.role === "SUPER_ADMIN" && (
          <Card className="p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-semibold">Workflow recovery console</h3>
                <p className="text-[11px] text-[var(--muted)]">
                  Grouped failure cases, rule cooldown &amp; overlap checks, tenant pause controls, and HR E2E verification.
                </p>
              </div>
              <div
                className="inline-flex flex-wrap gap-1 rounded-xl bg-[var(--surface-2)] p-1 border border-[var(--border)]"
                role="tablist"
                aria-label="Workflow recovery tools"
              >
                {(
                  [
                    ["review", "Review queue"],
                    ["cooldown", "Rule cooldown"],
                    ["overlap", "Rule overlap"],
                    ["tenants", "Tenant pause"],
                    ["hr", "HR E2E status"],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={opsTab === key}
                    onClick={() => setOpsTab(key)}
                    className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                      opsTab === key
                        ? "bg-[var(--surface)] text-[var(--primary)] shadow-xs"
                        : "text-[var(--muted)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {opsNotice && (
              <div className="mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                {opsNotice}
              </div>
            )}

            {opsTab === "review" && (
              <div className="space-y-2 text-xs">
                {opsLoading ? (
                  <p className="text-[var(--muted)]">Loading grouped failure cases…</p>
                ) : reviewCases.length === 0 ? (
                  <p className="text-[var(--muted)]">No failed or dead-letter outbox cases.</p>
                ) : (
                  reviewCases.map((item) => (
                    <div
                      key={item.key}
                      className="rounded-lg border border-[var(--border)] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <strong className="block truncate">{item.rootCause}</strong>
                        <small className="text-[var(--muted)]">
                          Org: {item.organizationId} · Events: {item.events.join(", ")}
                        </small>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={item.needsReview ? "red" : "amber"}>
                          {item.count} record{item.count === 1 ? "" : "s"}
                        </Badge>
                        {item.needsReview && <Badge tone="red">Review queue</Badge>}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {opsTab === "cooldown" && (
              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Input
                    aria-label="Organization ID"
                    placeholder="Organization ID"
                    value={cooldownOrgId}
                    onChange={(e) => setCooldownOrgId(e.target.value)}
                  />
                  <Input
                    aria-label="Rule ID"
                    placeholder="Rule ID"
                    value={cooldownRuleId}
                    onChange={(e) => setCooldownRuleId(e.target.value)}
                  />
                  <Input
                    aria-label="Target application ID"
                    placeholder="Target application ID"
                    value={cooldownTargetId}
                    onChange={(e) => setCooldownTargetId(e.target.value)}
                  />
                </div>
                <Button variant="secondary" className="h-8 text-xs" onClick={() => void runCooldownCheck()}>
                  Check 5-minute cooldown
                </Button>
                {cooldownResult && (
                  <div className="rounded-lg border border-[var(--border)] p-2.5">
                    <Badge tone={cooldownResult.suppressed ? "amber" : "green"}>
                      {cooldownResult.suppressed ? "Cooldown active" : "Eligible"}
                    </Badge>
                    <p className="mt-1 text-[var(--muted)]">{cooldownResult.reason}</p>
                  </div>
                )}
              </div>
            )}

            {opsTab === "overlap" && (
              <div className="space-y-2 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <Select
                    aria-label="Organization for overlap preview"
                    value={overlapOrgId}
                    onChange={(e) => setOverlapOrgId(e.target.value)}
                  >
                    <option value="">Select organization</option>
                    {tenantStates.map((t) => (
                      <option key={t.organizationId} value={t.organizationId}>
                        {t.name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    aria-label="Rule A"
                    value={overlapRuleAId}
                    onChange={(e) => setOverlapRuleAId(e.target.value)}
                  >
                    <option value="">First rule (default)</option>
                    {overlapRules.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </Select>
                  <Select
                    aria-label="Rule B"
                    value={overlapRuleBId}
                    onChange={(e) => setOverlapRuleBId(e.target.value)}
                  >
                    <option value="">Second rule (default)</option>
                    {overlapRules.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </Select>
                </div>
                <Button variant="secondary" className="h-8 text-xs" onClick={() => void runOverlapPreview()}>
                  Preview overlapping events
                </Button>
                {overlapPreview && (
                  <div className="space-y-2">
                    {overlapPreview.note && <p className="text-[var(--muted)]">{overlapPreview.note}</p>}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="rounded-lg border border-[var(--border)] p-2">
                        <strong>Overlapping ({overlapPreview.overlapping.length})</strong>
                        {overlapPreview.overlapping.map((e, i) => (
                          <p key={i} className="text-[11px] text-[var(--muted)] mt-1">
                            {e.event}: {e.summary}
                          </p>
                        ))}
                      </div>
                      <div className="rounded-lg border border-[var(--border)] p-2">
                        <strong>Only Rule A ({overlapPreview.onlyRuleA.length})</strong>
                        {overlapPreview.onlyRuleA.map((e, i) => (
                          <p key={i} className="text-[11px] text-[var(--muted)] mt-1">
                            {e.event}: {e.summary}
                          </p>
                        ))}
                      </div>
                      <div className="rounded-lg border border-[var(--border)] p-2">
                        <strong>Only Rule B ({overlapPreview.onlyRuleB.length})</strong>
                        {overlapPreview.onlyRuleB.map((e, i) => (
                          <p key={i} className="text-[11px] text-[var(--muted)] mt-1">
                            {e.event}: {e.summary}
                          </p>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {opsTab === "tenants" && (
              <div className="space-y-2 text-xs">
                {opsLoading ? (
                  <p className="text-[var(--muted)]">Loading tenant processing states…</p>
                ) : tenantStates.length === 0 ? (
                  <p className="text-[var(--muted)]">No tenants found.</p>
                ) : (
                  tenantStates.map((t) => (
                    <div
                      key={t.organizationId}
                      className="rounded-lg border border-[var(--border)] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <strong>{t.name}</strong>
                        <small className="block text-[var(--muted)]">
                          Pending outbox: {t.pendingOutboxCount}
                          {t.processingPauseReason ? ` · ${t.processingPauseReason}` : ""}
                        </small>
                      </div>
                      <div className="flex items-center gap-2">
                        <Badge tone={t.processingPaused ? "amber" : "green"}>
                          {t.processingPaused ? "Paused" : "Active"}
                        </Badge>
                        <Button
                          variant="secondary"
                          className="h-7 px-2.5 text-[11px]"
                          onClick={() => void toggleTenantPause(t.organizationId, t.processingPaused)}
                        >
                          {t.processingPaused ? "Resume" : "Pause"}
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {opsTab === "hr" && (
              <div className="space-y-2 text-xs">
                {opsLoading ? (
                  <p className="text-[var(--muted)]">Loading HR system verification status…</p>
                ) : (
                  hrSystems.map((sys) => (
                    <div
                      key={sys.id}
                      className="rounded-lg border border-[var(--border)] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div>
                        <strong>{sys.name}</strong>
                        <small className="block text-[var(--muted)]">
                          Connection check:{" "}
                          {sys.lastConnectionCheckAt
                            ? new Date(sys.lastConnectionCheckAt).toLocaleString()
                            : "None"}{" "}
                          · Last E2E transfer:{" "}
                          {sys.lastEndToEndTransferAt
                            ? new Date(sys.lastEndToEndTransferAt).toLocaleString()
                            : "None"}
                        </small>
                      </div>
                      <Badge tone={sys.transferVerified ? "green" : "amber"}>
                        {sys.verificationStatus}
                      </Badge>
                    </div>
                  ))
                )}
              </div>
            )}
          </Card>
        )}

        {user?.role === "SUPER_ADMIN" && (
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Support &amp; Escalation Queue</h3>
                <p className="text-[11px] text-[var(--muted)]">
                  Track open, escalated, and resolved incidents with owner and SLA deadline.
                </p>
              </div>
              <Button variant="secondary" className="h-7 px-2.5 text-[11px]" onClick={() => void loadSupportCases()} disabled={supportLoading}>
                Refresh
              </Button>
            </div>
            {supportNotice && (
              <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
                {supportNotice}
              </div>
            )}
            <div className="space-y-2 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <Input
                  aria-label="Support case title"
                  placeholder="Incident / case title"
                  value={newCaseTitle}
                  onChange={(e) => setNewCaseTitle(e.target.value)}
                />
                <Input
                  aria-label="Case owner"
                  placeholder="Owner (e.g. Ops On-call)"
                  value={newCaseOwner}
                  onChange={(e) => setNewCaseOwner(e.target.value)}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-36">
                  <Select
                    aria-label="Case severity"
                    value={newCaseSeverity}
                    onChange={(e) => setNewCaseSeverity(e.target.value as typeof newCaseSeverity)}
                  >
                    <option value="LOW">LOW</option>
                    <option value="MEDIUM">MEDIUM</option>
                    <option value="HIGH">HIGH</option>
                    <option value="CRITICAL">CRITICAL</option>
                  </Select>
                </div>
                <Button className="h-10 px-5 text-xs" disabled={supportBusy} onClick={() => void createSupportCase()}>
                  Log case
                </Button>
              </div>
            </div>
            {supportLoading && supportCases.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">Loading support &amp; escalation queue…</p>
            ) : supportCases.length === 0 ? (
              <p className="text-xs text-[var(--muted)]">No support or incident escalation cases logged.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {supportCases.map((item) => (
                  <div
                    key={item.caseId}
                    className="rounded-lg border border-[var(--border)] px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong>{item.title}</strong>
                        <span className="font-mono text-[10px] text-[var(--muted)]">{item.caseId}</span>
                      </div>
                      <small className="text-[var(--muted)] block">
                        Owner: {item.owner} · SLA: {new Date(item.slaDeadline).toLocaleString()}
                      </small>
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <Badge
                        tone={
                          item.severity === "CRITICAL" || item.severity === "HIGH"
                            ? "red"
                            : item.severity === "MEDIUM"
                              ? "amber"
                              : "neutral"
                        }
                      >
                        {item.severity}
                      </Badge>
                      <Badge
                        tone={
                          item.status === "RESOLVED"
                            ? "green"
                            : item.status === "ESCALATED"
                              ? "red"
                              : "amber"
                        }
                      >
                        {item.status}
                      </Badge>
                      {item.status === "OPEN" && (
                        <Button
                          variant="secondary"
                          className="h-7 px-2 text-[11px]"
                          disabled={supportBusy}
                          onClick={() => void updateSupportCaseStatus(item.caseId, "ESCALATED")}
                        >
                          Escalate
                        </Button>
                      )}
                      {item.status !== "RESOLVED" && (
                        <Button
                          variant="secondary"
                          className="h-7 px-2 text-[11px]"
                          disabled={supportBusy}
                          onClick={() => void updateSupportCaseStatus(item.caseId, "RESOLVED")}
                        >
                          Resolve
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        )}

        <Card className="home-feature no-media">
          <span className="home-tag">
            {agentSummary?.killSwitch ? "Kill switch active" : "AI runtime (7d)"}
          </span>
          <div className="home-feature-copy">
            <h3>
              {agentSummary
                ? `${agentSummary.totalRuns} agent run${agentSummary.totalRuns === 1 ? "" : "s"} · ${agentSummary.errorCount} error${agentSummary.errorCount === 1 ? "" : "s"}`
                : "Loading live AI agent telemetry…"}
            </h3>
            <ul>
              <li>
                <Bot size={17} /> Success rate (7d)
                <Badge tone={agentSummary && (agentSummary.successRate ?? 100) < 90 ? "amber" : "green"}>
                  {agentSummary?.successRate != null ? `${agentSummary.successRate}%` : "No runs yet"}
                </Badge>
              </li>
              <li>
                <ShieldCheck size={17} /> Global kill switch
                <Badge tone={agentSummary?.killSwitch ? "red" : "green"}>
                  {agentSummary ? (agentSummary.killSwitch ? "Engaged" : "Off") : "—"}
                </Badge>
              </li>
              <li>
                <Pause size={17} /> Paused agents
                <Badge tone={(agentSummary?.pausedCount ?? 0) > 0 ? "amber" : "neutral"}>
                  {agentSummary ? `${agentSummary.pausedCount} paused` : "—"}
                </Badge>
              </li>
            </ul>
            <Button
              className="home-pill-btn lg"
              onClick={() => navigate("/admin/agents")}
            >
              Manage AI controls
            </Button>
          </div>
        </Card>

        <Card className="home-section">
          <div className="home-section-head">
            <div>
              <h3>Platform footprint</h3>
              <p>Live counts across all tenants</p>
            </div>
            <button
              type="button"
              className="home-link"
              onClick={() => navigate("/admin/analytics")}
            >
              View analytics
            </button>
          </div>
          <div className="chart-wrap home-chart">
            {stats ? (
              <div className="h-full flex flex-col justify-center gap-2 px-3 text-xs text-slate-500">
                <span>Organizations: <strong>{stats.organizations}</strong></span>
                <span>Active jobs: <strong>{stats.activeJobs}</strong></span>
                <span>Applications: <strong>{stats.applications}</strong></span>
                <span>Interviews: <strong>{stats.interviews}</strong></span>
              </div>
            ) : telemetryError ? (
              <div className="h-full flex items-center justify-center text-xs text-rose-600 px-3 text-center">
                {telemetryError}
              </div>
            ) : (
              <div className="h-full flex flex-col justify-center gap-2.5 px-3" role="status" aria-label="Loading platform telemetry">
                <SkeletonLine className="h-3.5 w-2/3" />
                <SkeletonLine className="h-3.5 w-1/2" />
                <SkeletonLine className="h-3.5 w-3/5" />
                <SkeletonLine className="h-3.5 w-2/5" />
              </div>
            )}
          </div>
        </Card>
      </section>

      <aside className="home-right">
        <Card className="home-side-card">
          <div className="home-section-head">
            <h3>System health</h3>
            <Badge tone={apiHealth === "ok" ? "green" : apiHealth === "down" ? "red" : "amber"}>
              {apiHealth === "ok" ? "Operational" : apiHealth === "down" ? "Unreachable" : "Checking"}
            </Badge>
          </div>
          <div className="home-status-row">
            <i className={apiHealth === "ok" ? "ok" : apiHealth === "down" ? "down" : ""} />
            <span>Application API</span>
            <small>
              {apiHealth === "ok"
                ? "Operational"
                : apiHealth === "down"
                  ? "Unavailable"
                  : "Checking"}
            </small>
          </div>
        </Card>
        <Card className="home-side-card">
          <div className="home-section-head">
            <h3>Search infrastructure</h3>
            <Badge
              tone={
                searchOps?.opensearch.healthy || searchOps?.qdrant.healthy
                  ? "green"
                  : searchOps?.readReplica.healthy
                    ? "blue"
                    : "amber"
              }
            >
              {searchOps ? searchOps.activeMode : "Checking"}
            </Badge>
          </div>
          <div className="home-status-row">
            <i className={searchOps?.readReplica.healthy ? "ok" : "warn"} />
            <span>PostgreSQL ({searchOps?.readReplica.mode ?? "primary"})</span>
            <small>{searchOps?.corpus.candidateCount ?? "—"} profiles</small>
          </div>
          <div className="home-status-row">
            <i className={searchOps?.opensearch.healthy ? "ok" : searchOps?.opensearch.configured ? "down" : "warn"} />
            <span>OpenSearch</span>
            <small>
              {!searchOps?.opensearch.configured
                ? "Fallback"
                : searchOps.opensearch.healthy
                  ? `${searchOps.opensearch.docCount ?? 0} docs · ${searchOps.opensearch.latencyMs ?? 0} ms`
                  : `Offline (${searchOps.opensearch.circuitBreaker?.state ?? "open"})`}
            </small>
          </div>
          <div className="home-status-row">
            <i className={searchOps?.qdrant.healthy ? "ok" : searchOps?.qdrant.configured ? "down" : "warn"} />
            <span>Qdrant vectors</span>
            <small>
              {!searchOps?.qdrant.configured
                ? "Fallback"
                : searchOps.qdrant.healthy
                  ? `${searchOps.qdrant.pointsCount ?? 0} pts · ${searchOps.qdrant.vectorDim ?? 0}d`
                  : `Offline (${searchOps.qdrant.circuitBreaker?.state ?? "open"})`}
            </small>
          </div>
          {searchOps?.outbox && (
            <div className="home-status-row">
              <i
                className={
                  searchOps.outbox.failed > 0 ||
                  (outboxOldestPending && outboxOldestPending.ageMs >= 3_600_000)
                    ? "warn"
                    : "ok"
                }
              />
              <span>Sync outbox</span>
              <small>
                {searchOps.outbox.pending} pending
                {searchOps.outbox.pending > 0 && outboxOldestPending
                  ? ` (oldest ${outboxOldestPending.ageLabel || formatOutboxAge(outboxOldestPending.ageMs)})`
                  : ""}{" "}
                · {searchOps.outbox.failed} failed
              </small>
            </div>
          )}
          {user?.role === "SUPER_ADMIN" && searchOps?.outbox && searchOps.outbox.failed > 0 && (
            <div className="mt-2">
              <Button
                variant="secondary"
                className="h-8 w-full text-xs"
                onClick={() => void openOutboxRetryModal()}
              >
                Preview &amp; retry failed outbox ({searchOps.outbox.failed})
              </Button>
            </div>
          )}
          {user?.role === "SUPER_ADMIN" && (
            <div className="mt-3 flex flex-col gap-1.5">
              <Button
                variant="secondary"
                className="h-8 text-xs"
                disabled={reindexing}
                onClick={() => {
                  setReindexing(true)
                  setReindexNotice("")
                  void (async () => {
                    try {
                      const headers: Record<string, string> = token
                        ? { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }
                        : { "Content-Type": "application/json" }
                      const res = await fetch("/api/search-ops/reindex", {
                        method: "POST",
                        credentials: "include",
                        headers,
                        body: JSON.stringify({ batchSize: 100 }),
                        signal: AbortSignal.timeout(20000),
                      })
                      const data = (await res.json().catch(() => ({}))) as {
                        totalScanned?: number
                        durationMs?: number
                        error?: string
                      }
                      setReindexNotice(
                        res.ok
                          ? `Scanned ${data.totalScanned ?? 0} profiles in ${data.durationMs ?? 0} ms`
                          : data.error || "Reindex failed",
                      )
                      if (res.ok) {
                        const refreshRes = await fetch("/api/search-ops/status", {
                          credentials: "include",
                          headers: token ? { Authorization: `Bearer ${token}` } : {},
                          signal: AbortSignal.timeout(20000),
                        })
                        if (refreshRes.ok) {
                          setSearchOps((await refreshRes.json()) as SearchOpsStatus)
                        }
                      }
                    } catch {
                      setReindexNotice("Could not reach /api/search-ops/reindex")
                    } finally {
                      setReindexing(false)
                    }
                  })()
                }}
              >
                {reindexing ? "Reindexing…" : "Reindex search backends"}
              </Button>
              {reindexNotice && <small className="text-[11px] text-[var(--muted)]">{reindexNotice}</small>}
            </div>
          )}
        </Card>
        <Card className="home-side-card">
          <div className="home-section-head">
            <h3>Top organizations</h3>
            <button
              type="button"
              className="home-link"
              onClick={() => navigate("/admin/organizations")}
            >
              All
            </button>
          </div>
          {topOrgs.length === 0 ? (
            <p className="home-muted">No organizations yet.</p>
          ) : (
            topOrgs.map((org) => (
              <div className="home-org-row" key={org.id}>
                <span>
                  <strong>{org.name}</strong>
                  <small>
                    {org.users} {org.users === 1 ? "user" : "users"} · {org.jobs}{" "}
                    {org.jobs === 1 ? "job" : "jobs"}
                  </small>
                </span>
              </div>
            ))
          )}
        </Card>
      </aside>
      {/* MC-301: Outbox Retry Preview Modal */}
      <Modal
        open={outboxModalOpen}
        onClose={() => {
          if (outboxRetrying) return
          setOutboxModalOpen(false)
        }}
        title="Outbox Event Retry Preview"
      >
        <div className="space-y-4 text-xs">
          {outboxNotice && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sky-900">
              {outboxNotice}
            </div>
          )}
          {outboxListLoading ? (
            <p className="text-slate-500">Loading failed and dead outbox events…</p>
          ) : outboxFailedItems.length === 0 ? (
            <p className="text-slate-600">No FAILED or DEAD outbox events remain.</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-[200px_1fr] gap-3">
              <div className="space-y-1.5 max-h-72 overflow-y-auto pr-1">
                {outboxFailedItems.map((item) => {
                  const selected = item.id === selectedOutboxId
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void loadOutboxPreview(item.id)}
                      className={`w-full rounded-lg border px-2.5 py-2 text-left transition cursor-pointer ${
                        selected
                          ? "border-[#0369A1] bg-sky-50 text-sky-950"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <strong className="truncate text-[11px]">{item.event}</strong>
                        <Badge tone={item.status === "DEAD" ? "red" : "amber"}>{item.status}</Badge>
                      </div>
                      <small className="text-[10px] text-slate-500">
                        Attempts: {item.attempts}
                      </small>
                    </button>
                  )
                })}
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-3">
                {outboxPreviewLoading ? (
                  <p className="text-slate-500">Loading retry preview…</p>
                ) : outboxPreview ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong className="text-sm text-slate-900">{outboxPreview.event}</strong>
                        <p className="text-[11px] text-slate-500">ID: {outboxPreview.id}</p>
                      </div>
                      <Badge tone={outboxPreview.status === "DEAD" ? "red" : "amber"}>
                        {outboxPreview.status}
                      </Badge>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Downstream action
                      </p>
                      <p className="mt-0.5 text-slate-800">{outboxPreview.downstreamAction}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Target payload summary
                      </p>
                      <dl className="mt-1 grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-md border border-slate-200 bg-white p-2">
                        {Object.entries(outboxPreview.payloadSummary).length === 0 ? (
                          <span className="text-slate-400">Empty payload</span>
                        ) : (
                          Object.entries(outboxPreview.payloadSummary).map(([k, v]) => (
                            <div key={k} className="truncate">
                              <dt className="inline font-semibold text-slate-700">{k}: </dt>
                              <dd className="inline text-slate-600">
                                {v === null ? "null" : String(v)}
                              </dd>
                            </div>
                          ))
                        )}
                      </dl>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                        Prior delivery error &amp; receipt
                      </p>
                      <div className="mt-1 rounded-md border border-rose-200 bg-rose-50/70 p-2 text-rose-900 space-y-1">
                        <p className="break-words font-medium">
                          {outboxPreview.lastError || "No error message recorded."}
                        </p>
                        <p className="text-[10px] text-rose-800">
                          Idempotency key: <code>{outboxPreview.deliveryReceipt.idempotencyKey}</code> ·
                          Attempts: {outboxPreview.deliveryReceipt.attempts} ·
                          Receipt:{" "}
                          {outboxPreview.deliveryReceipt.processedAt
                            ? new Date(outboxPreview.deliveryReceipt.processedAt).toLocaleString()
                            : "None recorded"}
                        </p>
                      </div>
                    </div>
                  </>
                ) : (
                  <p className="text-slate-500">Select an event to inspect its retry preview.</p>
                )}
              </div>
            </div>
          )}
          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="secondary"
              disabled={outboxRetrying}
              onClick={() => setOutboxModalOpen(false)}
            >
              Close
            </Button>
            {outboxPreview?.canRetry && (
              <Button
                variant="primary"
                disabled={outboxRetrying || outboxPreviewLoading}
                onClick={() => void confirmOutboxRetry()}
              >
                {outboxRetrying ? "Retrying…" : "Confirm retry"}
              </Button>
            )}
          </div>
        </div>
      </Modal>
    </div>
  )
}

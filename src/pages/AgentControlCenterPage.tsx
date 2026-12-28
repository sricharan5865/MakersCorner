import { useCallback, useEffect, useState } from "react"
import { useAuth } from "../context/AuthContext"
import { fetchWithTimeout } from "../lib/apiClient"
import {
  Bot,
  Calendar,
  Check,
  CheckCircle2,
  ChevronRight,
  Cpu,
  FileCheck2,
  Lock,
  MessageSquare,
  Pause,
  Play,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  Terminal,
  TrendingUp,
  Users,
  Workflow,
  X,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  Modal,
} from "../components/ui"

export interface AgentDefinition {
  id: string
  name: string
  category: "Sourcing & Parsing" | "Matching & Outreach" | "Screening & Interviews" | "Operations & Governance"
  description: string
  triggerEvent: string
  status: "Active" | "Paused" | "Standby"
  autonomyLevel: "Autonomous with guardrails" | "Human approval required" | "Advisory only"
  primaryTools: string[]
  icon: typeof Bot
  color: string
}

const autonomousAgents: AgentDefinition[] = [
  {
    id: "job-creator",
    name: "Job Creation Agent",
    category: "Operations & Governance",
    description: "Interviews hiring managers, clarifies ambiguous requirements, drafts inclusive outcome-driven JDs, and benchmarks market compensation across Bengaluru/Mumbai/Delhi NCR.",
    triggerEvent: "Hiring requisition initiated",
    status: "Active",
    autonomyLevel: "Human approval required",
    primaryTools: ["SalaryBenchmarkDB", "SkillTaxonomyAPI", "JobDescriptionOptimizer", "InternalEquityCheck"],
    icon: Sparkles,
    color: "#6366f1",
  },
  {
    id: "candidate-sourcing",
    name: "Candidate Sourcing Agent",
    category: "Sourcing & Parsing",
    description: "Autonomously searches authorized internal talent pools and external verified networks, surfaces equivalent designations, and builds ranked shortlists with zero demographic bias.",
    triggerEvent: "Job published to MakersCorner",
    status: "Active",
    autonomyLevel: "Autonomous with guardrails",
    primaryTools: ["SemanticVectorSearch", "TaxonomySynonyms", "TalentPoolCrawler", "DPDPConsentValidator"],
    icon: Search,
    color: "#3b82f6",
  },
  {
    id: "resume-intelligence",
    name: "Resume Intelligence Agent",
    category: "Sourcing & Parsing",
    description: "Ingests complex PDF/DOCX resumes, normalizes job titles, extracts technical/soft skills & verified tenure, flags potential duplicate profiles, and produces standardized summaries.",
    triggerEvent: "Resume uploaded or synced",
    status: "Active",
    autonomyLevel: "Autonomous with guardrails",
    primaryTools: ["PdfDocxParser", "SkillEntityExtractor", "DuplicateFingerprint", "CareerTimelineBuilder"],
    icon: FileCheck2,
    color: "#059669",
  },
  {
    id: "matching-ranking",
    name: "Matching Agent",
    category: "Matching & Outreach",
    description: "Evaluates multi-dimensional compatibility (skills, tenure, budget, notice period, location preference) and generates explainable matching scores with zero demographic bias.",
    triggerEvent: "Candidate pool update",
    status: "Active",
    autonomyLevel: "Human approval required",
    primaryTools: ["VectorSimilarityEngine", "NoticePeriodCompatibility", "CompensationFitScorer", "ExplainableReportGen"],
    icon: Target,
    color: "#7c3aed",
  },
  {
    id: "outreach-nvite",
    name: "Outreach Agent (NVite)",
    category: "Matching & Outreach",
    description: "Generates hyper-personalized outreach campaigns across consented WhatsApp and Email, tracks open/response rates, schedules follow-ups, and halts immediately upon candidate opt-out.",
    triggerEvent: "Recruiter approves shortlist",
    status: "Active",
    autonomyLevel: "Human approval required",
    primaryTools: ["WhatsAppBusinessAPI", "EmailSequencer", "PersonalizedPitchGen", "OptOutRegistry"],
    icon: Send,
    color: "#d97706",
  },
  {
    id: "screening-copilot",
    name: "Screening Agent",
    category: "Screening & Interviews",
    description: "Conducts structured conversational screening via chat or interactive forms, validates role eligibility, answers candidate questions, and produces objective recruiter screening dossiers.",
    triggerEvent: "Candidate accepts outreach invite",
    status: "Active",
    autonomyLevel: "Autonomous with guardrails",
    primaryTools: ["InteractiveScreeningDialog", "KnockoutQuestionCheck", "CandidateDossierBuilder", "RecruiterEscalator"],
    icon: MessageSquare,
    color: "#2563eb",
  },
  {
    id: "interview-coordinator",
    name: "Interview Agent",
    category: "Screening & Interviews",
    description: "Checks panel calendars across Google & Outlook, generates role-specific interview kits & question rubrics, collects structured feedback scorecards, and synthesizes interview summaries.",
    triggerEvent: "Candidate shortlisted for round",
    status: "Active",
    autonomyLevel: "Autonomous with guardrails",
    primaryTools: ["GoogleCalendarAPI", "OutlookCalendarAPI", "QuestionKitGenerator", "ScorecardSynthesizer"],
    icon: Calendar,
    color: "#0891b2",
  },
  {
    id: "candidate-engagement",
    name: "Candidate Engagement Agent",
    category: "Screening & Interviews",
    description: "Sends real-time stage updates, interview reminders, preparation kits, answers transparent questions regarding company culture, and manages candidate communication consent.",
    triggerEvent: "Pipeline stage change or candidate message",
    status: "Active",
    autonomyLevel: "Autonomous with guardrails",
    primaryTools: ["ConsentedNotifier", "PrepGuideDistributor", "FAQKnowledgeBase", "PrivacyPreferenceStore"],
    icon: Users,
    color: "#16a34a",
  },
  {
    id: "recruitment-coordinator",
    name: "Recruitment Coordinator Agent",
    category: "Operations & Governance",
    description: "Supervises end-to-end recruitment pipelines, detects SLA bottlenecks, assigns pending tasks to recruiters, escalates stalled candidates, and produces daily morning executive briefings.",
    triggerEvent: "Continuous scheduled daemon (every 15 min)",
    status: "Active",
    autonomyLevel: "Autonomous with guardrails",
    primaryTools: ["PipelineWatchdog", "SLABottleneckDetector", "TaskQueueDispatcher", "DailyBriefingCompiler"],
    icon: Workflow,
    color: "#ea580c",
  },
  {
    id: "recruitment-analytics",
    name: "Recruitment Analytics Agent",
    category: "Operations & Governance",
    description: "Analyzes funnel conversion velocity, forecasts time-to-hire using historical cohort data, identifies high-ROI sourcing channels, and recommends process optimizations.",
    triggerEvent: "Daily midnight & on-demand query",
    status: "Active",
    autonomyLevel: "Advisory only",
    primaryTools: ["CohortFunnelAnalyzer", "TimeToFillPredictor", "ChannelROICalculator", "ExecutiveReportGenerator"],
    icon: TrendingUp,
    color: "#4f46e5",
  },
]

type AgentRunTelemetry = {
  summary: {
    totalRuns: number
    errorCount: number
    successRate: number | null
    avgDurationMs: number | null
    estimatedTokens: number
  }
  byAgent: {
    agent: string
    runs: number
    errors: number
    avgDurationMs: number
    estimatedTokens: number
  }[]
  runs: {
    id: string
    agent: string
    feature: string
    status: string
    durationMs: number
    estimatedTokens: number
    actor: string
    createdAt: string
  }[]
}

type AiUsageSummary = {
  monthKey: string
  totalCostUsd: number
  totalPromptTokens: number
  totalCompletionTokens: number
  calls: number
  monthlySpendCapUsd: number | null
  capPercent: number | null
  byProvider: {
    provider: string
    calls: number
    promptTokens: number
    completionTokens: number
    estimatedCostUsd: number
  }[]
}

type ApprovalItem = {
  id: string
  organizationId: string
  agentName: string
  actionType: string
  targetType: string
  targetId: string
  summary: string
  status: string
  reviewNote: string
  createdAt: string
}

type PromptTemplateItem = {
  id: string
  agentName: string
  version: number
  systemPrompt: string
  userTemplate: string
  isActive: boolean
  notes: string
  createdAt: string
}

type GrowthLeadItem = {
  leadId: string
  agentType: "employer_discovery" | "employer_acquisition"
  companyName: string
  contactEmail: string
  industry: string
  source: string
  notes: string
  status: "DISCOVERED" | "CONTACTED" | "REGISTERED"
  createdAt: string
  updatedAt: string
}

type GrowthAgentsPayload = {
  employer_discovery: {
    totalLeads: number
    discovered: number
    leads: GrowthLeadItem[]
  }
  employer_acquisition: {
    totalLeads: number
    byStatus: { DISCOVERED: number; CONTACTED: number; REGISTERED: number }
    conversionRatePercent: number
    leads: GrowthLeadItem[]
  }
  candidate_acquisition: {
    totalCandidateUsers: number
    signupsLast30d: number
    totalProfiles: number
    activatedProfiles: number
    activationRatePercent: number
    recentSignups: {
      id: string
      fullName: string
      email: string
      createdAt: string
      profileCompleteness: number
      hasResume: boolean
      headline: string
    }[]
  }
}

export const AUTONOMOUS_AGENT_COUNT = autonomousAgents.length

export function AgentControlCenterPage() {
  const { user, token } = useAuth()
  const [agents, setAgents] = useState(autonomousAgents)
  const [telemetry, setTelemetry] = useState<AgentRunTelemetry | null>(null)
  const [telemetryError, setTelemetryError] = useState<string | null>(null)
  const [aiUsage, setAiUsage] = useState<AiUsageSummary | null>(null)
  const [aiUsageError, setAiUsageError] = useState<string | null>(null)
  const [approvals, setApprovals] = useState<ApprovalItem[]>([])
  const [approvalsLoading, setApprovalsLoading] = useState(false)
  const [approvalsError, setApprovalsError] = useState<string | null>(null)
  const [busyApprovalId, setBusyApprovalId] = useState<string | null>(null)
  const [prompts, setPrompts] = useState<PromptTemplateItem[]>([])
  const [promptsLoading, setPromptsLoading] = useState(false)
  const [promptsError, setPromptsError] = useState<string | null>(null)
  const [growth, setGrowth] = useState<GrowthAgentsPayload | null>(null)
  const [growthLoading, setGrowthLoading] = useState(false)
  const [growthError, setGrowthError] = useState<string | null>(null)
  const [newLeadCompany, setNewLeadCompany] = useState("")
  const [newLeadEmail, setNewLeadEmail] = useState("")
  const [newLeadIndustry, setNewLeadIndustry] = useState("")
  const [growthBusy, setGrowthBusy] = useState(false)
  const [activeTab, setActiveTab] = useState<"registry" | "growth" | "approvals" | "traces" | "guardrails" | "telemetry">("registry")
  const [selectedAgent, setSelectedAgent] = useState<AgentDefinition | null>(null)
  const [toast, setToast] = useState("")

  const authHeaders = useCallback(
    (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {}),
    [token],
  )

  const loadApprovals = useCallback(async () => {
    if (!user || (token && token.startsWith("demo-local-"))) return
    setApprovalsLoading(true)
    setApprovalsError(null)
    try {
      const res = await fetchWithTimeout("/api/admin/approvals", {
        credentials: "include",
        headers: authHeaders(),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setApprovalsError(body.error || `Failed to load approvals (HTTP ${res.status})`)
        return
      }
      const data = (await res.json()) as { approvals?: ApprovalItem[] }
      setApprovals(Array.isArray(data.approvals) ? data.approvals : [])
    } catch (err) {
      setApprovalsError(err instanceof Error ? err.message : "Failed to load approval queue")
    } finally {
      setApprovalsLoading(false)
    }
  }, [user, token, authHeaders])

  const loadPrompts = useCallback(async () => {
    if (!user || (token && token.startsWith("demo-local-"))) return
    setPromptsLoading(true)
    setPromptsError(null)
    try {
      const res = await fetchWithTimeout("/api/admin/prompts", {
        credentials: "include",
        headers: authHeaders(),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setPromptsError(body.error || `Failed to load prompt registry (HTTP ${res.status})`)
        return
      }
      const data = (await res.json()) as { prompts?: PromptTemplateItem[] }
      setPrompts(Array.isArray(data.prompts) ? data.prompts : [])
    } catch (err) {
      setPromptsError(err instanceof Error ? err.message : "Failed to load prompt registry")
    } finally {
      setPromptsLoading(false)
    }
  }, [user, token, authHeaders])

  const loadGrowthAgents = useCallback(async () => {
    if (!user || (token && token.startsWith("demo-local-"))) return
    setGrowthLoading(true)
    setGrowthError(null)
    try {
      const res = await fetchWithTimeout("/api/ops/agents/growth", {
        credentials: "include",
        headers: authHeaders(),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setGrowthError(body.error || `Failed to load growth agents (HTTP ${res.status})`)
        return
      }
      setGrowth((await res.json()) as GrowthAgentsPayload)
    } catch (err) {
      setGrowthError(err instanceof Error ? err.message : "Failed to load growth agents")
    } finally {
      setGrowthLoading(false)
    }
  }, [user, token, authHeaders])

  const submitGrowthLead = async () => {
    if (!newLeadCompany.trim()) {
      setToast("Enter a company name to log a discovered employer lead.")
      return
    }
    setGrowthBusy(true)
    try {
      const res = await fetchWithTimeout("/api/ops/agents/growth", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          agentType: "employer_discovery",
          companyName: newLeadCompany.trim(),
          contactEmail: newLeadEmail.trim(),
          industry: newLeadIndustry.trim(),
          source: "control_center",
          status: "DISCOVERED",
        }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setGrowthError(body.error || "Failed to add employer lead")
        return
      }
      setNewLeadCompany("")
      setNewLeadEmail("")
      setNewLeadIndustry("")
      setToast("Employer lead recorded.")
      await loadGrowthAgents()
    } catch {
      setGrowthError("Could not reach /api/ops/agents/growth")
    } finally {
      setGrowthBusy(false)
    }
  }

  const advanceGrowthLead = async (leadId: string, status: "CONTACTED" | "REGISTERED") => {
    setGrowthBusy(true)
    try {
      const res = await fetchWithTimeout("/api/ops/agents/growth", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          leadId,
          agentType: "employer_acquisition",
          status,
        }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setGrowthError(body.error || "Failed to update lead status")
        return
      }
      setToast(`Lead moved to ${status}.`)
      await loadGrowthAgents()
    } catch {
      setGrowthError("Could not update employer lead")
    } finally {
      setGrowthBusy(false)
    }
  }

  const loadAiUsage = useCallback(async () => {
    if (!user || (token && token.startsWith("demo-local-"))) return
    setAiUsageError(null)
    try {
      const res = await fetchWithTimeout("/api/admin/ai-usage", {
        credentials: "include",
        headers: authHeaders(),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setAiUsageError(body.error || `Failed to load AI usage (HTTP ${res.status})`)
        return
      }
      const data = (await res.json()) as AiUsageSummary
      setAiUsage(data)
    } catch (err) {
      setAiUsageError(err instanceof Error ? err.message : "Failed to load AI usage summary")
    }
  }, [user, token, authHeaders])

  useEffect(() => {
    if (!user || (token && token.startsWith("demo-local-"))) return
    let active = true
    void (async () => {
      try {
        const res = await fetchWithTimeout("/api/admin/agent-runs?days=1", {
          credentials: "include",
          headers: authHeaders(),
        })
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string }
          if (active) setTelemetryError(body.error || `Failed to load telemetry (HTTP ${res.status})`)
          return
        }
        const data = (await res.json()) as AgentRunTelemetry
        if (active) {
          setTelemetry(data)
          setTelemetryError(null)
        }
      } catch (err) {
        if (active) setTelemetryError(err instanceof Error ? err.message : "Failed to load telemetry")
      }
    })()
    void loadAiUsage()
    void loadApprovals()
    void loadPrompts()
    void loadGrowthAgents()
    return () => {
      active = false
    }
  }, [user, token, authHeaders, loadAiUsage, loadApprovals, loadPrompts, loadGrowthAgents])

  const hasTelemetry = Boolean(telemetry && telemetry.summary.totalRuns > 0)
  const pendingApprovals = approvals.filter((a) => a.status === "PENDING")
  const totalMonthlyTokens = aiUsage ? aiUsage.totalPromptTokens + aiUsage.totalCompletionTokens : 0
  const statsFor = (agentName: string) => telemetry?.byAgent.find((entry) => entry.agent === agentName)

  const [killSwitch, setKillSwitch] = useState(false)
  const [spendCapUsd, setSpendCapUsd] = useState(500)
  const [controlError, setControlError] = useState<string | null>(null)

  useEffect(() => {
    if (!user || (token && token.startsWith("demo-local-"))) return
    let active = true
    fetchWithTimeout("/api/admin/agents/control", {
      credentials: "include",
      headers: authHeaders(),
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string }
          if (active) setControlError(body.error || `Failed to load agent controls (HTTP ${res.status})`)
          return
        }
        const data = (await res.json()) as {
          control?: { agentKillSwitch?: boolean; monthlySpendCapUsd?: number; pausedAgents?: string[] }
        }
        if (!active || !data.control) return
        setControlError(null)
        setKillSwitch(Boolean(data.control.agentKillSwitch))
        if (typeof data.control.monthlySpendCapUsd === "number") {
          setSpendCapUsd(data.control.monthlySpendCapUsd)
        }
        const pausedSet = new Set(data.control.pausedAgents ?? [])
        setAgents((prev) =>
          prev.map((a) => ({ ...a, status: pausedSet.has(a.id) ? "Paused" : "Active" })),
        )
      })
      .catch((err) => {
        if (active) setControlError(err instanceof Error ? err.message : "Failed to load agent controls")
      })
    return () => {
      active = false
    }
  }, [user, token, authHeaders])

  const persistControl = async (patch: {
    agentKillSwitch?: boolean
    monthlySpendCapUsd?: number
    pausedAgents?: string[]
  }): Promise<boolean> => {
    try {
      const res = await fetchWithTimeout("/api/admin/agents/control", {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
        },
        body: JSON.stringify(patch),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setToast(body.error || `Only Super Admins can modify global agent controls (HTTP ${res.status}).`)
        return false
      }
      return true
    } catch {
      setToast("Failed to save agent control setting.")
      return false
    }
  }

  const toggleAgentStatus = (id: string) => {
    const previousAgents = agents
    let changedLabel = ""
    const nextAgents = agents.map((a) => {
      if (a.id === id) {
        const nextStatus = (a.status === "Active" ? "Paused" : "Active") as "Active" | "Paused" | "Standby"
        changedLabel = `${a.name} is now ${nextStatus}`
        return { ...a, status: nextStatus }
      }
      return a
    })
    setAgents(nextAgents)
    void persistControl({
      pausedAgents: nextAgents.filter((a) => a.status === "Paused").map((a) => a.id),
    }).then((ok) => {
      if (ok && changedLabel) setToast(changedLabel)
      if (!ok) setAgents(previousAgents)
    })
  }

  const reviewApproval = async (id: string, status: "APPROVED" | "REJECTED", summary: string) => {
    setBusyApprovalId(id)
    setApprovalsError(null)
    try {
      const res = await fetchWithTimeout(`/api/admin/approvals/${encodeURIComponent(id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders(),
        },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        const message = body.error || `Failed to update approval (HTTP ${res.status})`
        setApprovalsError(message)
        setToast(message)
        return
      }
      const data = (await res.json()) as { approval: ApprovalItem }
      setApprovals((prev) => prev.map((a) => (a.id === id ? data.approval : a)))
      setToast(status === "APPROVED" ? `Approved action: ${summary}` : `Rejected action: ${summary}`)
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to update approval"
      setApprovalsError(message)
      setToast(message)
    } finally {
      setBusyApprovalId(null)
    }
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-purple-700">AI Governance</span>
            <Badge tone="blue">Global Kill Switch &amp; Telemetry</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            AI Controls &amp; Telemetry
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Manage the global AI kill switch, monthly spend cap ($0 pauses AI calls), and view recorded runtime executions.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="secondary" onClick={() => setActiveTab("telemetry")}>
            <Terminal size={15} />
            View Telemetry
          </Button>
        </div>
      </div>

      {/* Global Kill Switch & Monthly AI Spend Cap */}
      {controlError && (
        <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-700">
          {controlError}
        </div>
      )}
      <Card className={`p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${killSwitch ? "border-rose-300 bg-rose-50/40" : "border-gray-200"}`}>
        <div className="flex items-center gap-3 flex-wrap">
          <Badge tone={killSwitch ? "red" : "green"}>
            {killSwitch ? "KILL SWITCH ACTIVE · AI PAUSED" : "AI ENDPOINTS ENABLED"}
          </Badge>
          <span className="text-xs text-gray-600">
            Monthly AI Spend Cap: <strong>${spendCapUsd}/mo</strong>
          </span>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <input
            type="number"
            min={0}
            aria-label="Monthly AI spend cap in USD"
            value={spendCapUsd}
            onChange={(e) => setSpendCapUsd(Math.max(0, Number(e.target.value) || 0))}
            onBlur={() => {
              void persistControl({ monthlySpendCapUsd: spendCapUsd }).then((ok) => {
                if (ok) {
                  setToast(`Saved monthly AI spend cap: $${spendCapUsd}`)
                }
              })
            }}
            className="w-24 h-8 px-2 rounded-lg border border-gray-300 text-xs bg-white"
          />
          <Button
            variant={killSwitch ? "primary" : "secondary"}
            onClick={() => {
              const previous = killSwitch
              const next = !killSwitch
              setKillSwitch(next)
              void persistControl({ agentKillSwitch: next }).then((ok) => {
                if (ok) {
                  setToast(next ? "Emergency Kill Switch activated." : "Agents re-enabled.")
                } else {
                  setKillSwitch(previous)
                }
              })
            }}
          >
            {killSwitch ? "Resume All Agents" : "Emergency Kill Switch"}
          </Button>
        </div>
      </Card>

      {/* KPI Overview Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
          <Card className="p-4 border-l-4 border-l-purple-600">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Planned Capabilities</span>
            <div className="flex items-baseline justify-between mt-1">
              <strong className="text-2xl font-extrabold text-gray-900">
                {agents.length}
              </strong>
              <span className="text-xs text-gray-500 font-bold">Blueprint</span>
            </div>
            <small className="text-xs text-gray-500 mt-1 block">
              Per-agent toggles are roadmap preview; use the global kill switch above to halt AI
            </small>
          </Card>

        <Card className="p-4 border-l-4 border-l-blue-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Executions Today</span>
          <div className="flex items-baseline justify-between mt-1">
            <strong className="text-2xl font-extrabold text-gray-900">
              {hasTelemetry ? telemetry!.summary.totalRuns : "—"}
            </strong>
            <span className="text-xs text-blue-600 font-bold">
              {hasTelemetry ? `${telemetry!.summary.successRate ?? 0}% success` : "No telemetry"}
            </span>
          </div>
          <small className="text-xs text-gray-500 mt-1 block">
            {hasTelemetry
              ? `Avg ${((telemetry!.summary.avgDurationMs ?? 0) / 1000).toFixed(1)}s latency · last 24h`
              : "Run an AI action to start recording executions"}
          </small>
        </Card>

        <Card className="p-4 border-l-4 border-l-amber-500">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Human Approvals Pending</span>
          <div className="flex items-baseline justify-between mt-1">
            <strong className="text-2xl font-extrabold text-amber-700">{pendingApprovals.length}</strong>
            <Badge tone={pendingApprovals.length > 0 ? "amber" : "green"}>
              {pendingApprovals.length > 0 ? "Action Needed" : "Clear"}
            </Badge>
          </div>
          <small className="text-xs text-gray-500 mt-1 block">High-consequence actions</small>
        </Card>

        <Card className="p-4 border-l-4 border-l-emerald-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Monthly AI Spend</span>
          <div className="flex items-baseline justify-between mt-1">
            <strong className="text-2xl font-extrabold text-gray-900">
              {aiUsage ? `$${aiUsage.totalCostUsd.toFixed(2)}` : "—"}
            </strong>
            <span className="text-xs text-emerald-700 font-bold">
              {aiUsage?.capPercent !== null && aiUsage?.capPercent !== undefined
                ? `${aiUsage.capPercent}% of cap`
                : aiUsage
                  ? `${totalMonthlyTokens.toLocaleString()} tok`
                  : aiUsageError
                    ? "Unavailable"
                    : "No data"}
            </span>
          </div>
          <small className="text-xs text-gray-500 mt-1 block">
            {aiUsage
              ? `${aiUsage.monthKey} · ${aiUsage.calls} calls · ${totalMonthlyTokens.toLocaleString()} tokens`
              : aiUsageError || "Loading persisted usage..."}
          </small>
        </Card>
      </div>

      {/* Control Center Navigation Tabs */}
      <div className="border-b border-gray-200">
        <nav className="flex gap-6 overflow-x-auto text-sm font-semibold">
          {[
            { id: "registry", label: `Agent Registry (${agents.length})`, icon: Cpu },
            { id: "growth", label: "Growth & Acquisition Agents", icon: Users },
            { id: "approvals", label: `Human Approval Queue (${pendingApprovals.length})`, icon: ShieldCheck },
            { id: "traces", label: "Live Execution & Tool Traces", icon: Terminal },
            { id: "guardrails", label: "Safety & DPDP Guardrails", icon: Lock },
            { id: "telemetry", label: "Cost & Token Telemetry", icon: TrendingUp },
          ].map((tab) => {
            const Icon = tab.icon
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id as typeof activeTab)}
                className={`flex items-center gap-2 py-3 px-1 border-b-2 transition whitespace-nowrap cursor-pointer ${
                  isActive
                    ? "border-purple-600 text-purple-700 font-bold"
                    : "border-transparent text-gray-500 hover:text-gray-900 hover:border-gray-300"
                }`}
              >
                <Icon size={16} />
                {tab.label}
              </button>
            )
          })}
        </nav>
      </div>

      {/* TAB 1: AGENT REGISTRY */}
      {activeTab === "registry" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-bold text-gray-900">Configured Autonomous Agent Fleet</h3>
              <p className="text-xs text-gray-500">Each agent operates under explicit tool boundaries, memory scopes, and human escalation policies.</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-medium text-gray-500">Filter category:</span>
              <Badge tone="blue">All ({agents.length})</Badge>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {agents.map((ag) => {
              const Icon = ag.icon
              return (
                <Card key={ag.id} className="p-5 hover:border-purple-400 transition flex flex-col justify-between">
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div
                          className="w-10 h-10 rounded-xl grid place-items-center text-white"
                          style={{ backgroundColor: ag.color }}
                        >
                          <Icon size={20} />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <h4 className="text-sm font-bold text-gray-900">{ag.name}</h4>
                            <Badge tone={ag.status === "Active" ? "green" : "amber"}>
                              {ag.status}
                            </Badge>
                          </div>
                          <span className="text-xs text-gray-500 font-medium">{ag.category}</span>
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        className="h-8 text-xs px-2.5"
                        onClick={() => toggleAgentStatus(ag.id)}
                      >
                        {ag.status === "Active" ? (
                          <>
                            <Pause size={12} /> Pause
                          </>
                        ) : (
                          <>
                            <Play size={12} /> Activate
                          </>
                        )}
                      </Button>
                    </div>

                    <p className="text-xs text-gray-600 mt-3 leading-relaxed">
                      {ag.description}
                    </p>

                    <div className="mt-3 pt-3 border-t border-gray-100 flex flex-wrap gap-1">
                      <span className="text-[11px] font-semibold text-gray-500 mr-1">Permitted Tools:</span>
                      {ag.primaryTools.map(t => (
                        <span key={t} className="text-[10px] font-mono bg-gray-100 text-gray-700 px-1.5 py-0.5 rounded">
                          {t}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="mt-4 pt-3 border-t border-gray-100 flex items-center justify-between text-xs text-gray-500">
                    <span>
                      Trigger: <strong className="text-gray-800">{ag.triggerEvent}</strong>
                    </span>
                    <button
                      type="button"
                      className="text-purple-600 hover:text-purple-800 font-semibold cursor-pointer flex items-center gap-1"
                      onClick={() => setSelectedAgent(ag)}
                    >
                      Inspect agent telemetry <ChevronRight size={13} />
                    </button>
                  </div>
                </Card>
              )
            })}
          </div>

          {/* Compact Prompt Registry Panel (IMP-049) */}
          <Card className="p-5 mt-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-bold text-gray-900">Prompt Registry</h3>
                <p className="text-xs text-gray-500">Versioned system prompts managed via /api/admin/prompts.</p>
              </div>
              <Button variant="secondary" className="h-8 text-xs px-2.5" onClick={() => void loadPrompts()} disabled={promptsLoading}>
                <RefreshCw size={12} className={promptsLoading ? "animate-spin" : ""} /> Refresh
              </Button>
            </div>
            {promptsError && (
              <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-700 mb-3">
                {promptsError}
              </div>
            )}
            {promptsLoading && prompts.length === 0 ? (
              <p className="text-xs text-gray-500">Loading prompt templates…</p>
            ) : prompts.length === 0 ? (
              <p className="text-xs text-gray-500">No versioned prompt templates registered yet.</p>
            ) : (
              <div className="divide-y divide-gray-100">
                {prompts.map((p) => (
                  <div key={p.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong className="text-gray-900">{p.agentName}</strong>
                        <span className="font-mono text-[11px] text-gray-500">v{p.version}</span>
                        {p.isActive ? (
                          <Badge tone="green">Active</Badge>
                        ) : (
                          <Badge tone="neutral">Archived</Badge>
                        )}
                      </div>
                      {p.notes && <p className="text-gray-600 mt-0.5">{p.notes}</p>}
                    </div>
                    <span className="text-[11px] text-gray-400 flex-shrink-0">
                      {new Date(p.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 1B: GROWTH & ACQUISITION AGENTS (R4, R5, R7) */}
      {activeTab === "growth" && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <h3 className="text-base font-bold text-gray-900">Growth &amp; Acquisition Agents</h3>
              <p className="text-xs text-gray-500">
                Employer discovery &amp; acquisition pipeline (AuditLog-backed) plus live candidate signup &amp; activation metrics.
              </p>
            </div>
            <Button variant="secondary" className="h-8 text-xs px-2.5" onClick={() => void loadGrowthAgents()} disabled={growthLoading}>
              <RefreshCw size={12} className={growthLoading ? "animate-spin" : ""} /> Refresh
            </Button>
          </div>

          {growthError && (
            <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-700">
              {growthError}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="p-4 border-l-4 border-l-blue-600">
              <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Employer Discovery</span>
              <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
                {growth ? growth.employer_discovery.discovered : "—"}
              </strong>
              <small className="text-xs text-gray-500">Prospective leads in DISCOVERED stage</small>
            </Card>
            <Card className="p-4 border-l-4 border-l-amber-500">
              <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Employer Acquisition</span>
              <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
                {growth ? `${growth.employer_acquisition.conversionRatePercent}%` : "—"}
              </strong>
              <small className="text-xs text-gray-500">
                {growth
                  ? `${growth.employer_acquisition.byStatus.CONTACTED} contacted · ${growth.employer_acquisition.byStatus.REGISTERED} registered`
                  : "Loading conversion pipeline…"}
              </small>
            </Card>
            <Card className="p-4 border-l-4 border-l-emerald-600">
              <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Candidate Acquisition</span>
              <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
                {growth ? `${growth.candidate_acquisition.activationRatePercent}%` : "—"}
              </strong>
              <small className="text-xs text-gray-500">
                {growth
                  ? `${growth.candidate_acquisition.signupsLast30d} signups (30d) · ${growth.candidate_acquisition.activatedProfiles} activated`
                  : "Loading real candidate signups…"}
              </small>
            </Card>
          </div>

          <Card className="p-5 space-y-3">
            <h4 className="text-sm font-bold text-gray-900">Run Employer Discovery Lead Capture</h4>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
              <input
                type="text"
                aria-label="Company name"
                placeholder="Company name"
                maxLength={200}
                value={newLeadCompany}
                onChange={(e) => setNewLeadCompany(e.target.value)}
                className="h-9 px-3 rounded-lg border border-gray-300 text-xs bg-white"
              />
              <input
                type="email"
                aria-label="Contact email"
                autoComplete="email"
                placeholder="Contact email (optional)"
                maxLength={200}
                value={newLeadEmail}
                onChange={(e) => setNewLeadEmail(e.target.value)}
                className="h-9 px-3 rounded-lg border border-gray-300 text-xs bg-white"
              />
              <input
                type="text"
                aria-label="Industry"
                placeholder="Industry (optional)"
                maxLength={200}
                value={newLeadIndustry}
                onChange={(e) => setNewLeadIndustry(e.target.value)}
                className="h-9 px-3 rounded-lg border border-gray-300 text-xs bg-white"
              />
              <Button className="h-9 text-xs" disabled={growthBusy} onClick={() => void submitGrowthLead()}>
                Add discovered lead
              </Button>
            </div>

            {growth && growth.employer_acquisition.leads.length > 0 ? (
              <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden mt-3">
                {growth.employer_acquisition.leads.map((lead) => (
                  <div key={lead.leadId} className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs bg-white">
                    <div>
                      <strong className="text-gray-900">{lead.companyName}</strong>
                      <span className="text-gray-500 ml-2">
                        {lead.industry || "General"}
                        {lead.contactEmail ? ` · ${lead.contactEmail}` : ""}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={
                          lead.status === "REGISTERED"
                            ? "green"
                            : lead.status === "CONTACTED"
                              ? "amber"
                              : "blue"
                        }
                      >
                        {lead.status}
                      </Badge>
                      {lead.status === "DISCOVERED" && (
                        <Button
                          variant="secondary"
                          className="h-7 px-2 text-[11px]"
                          disabled={growthBusy}
                          onClick={() => void advanceGrowthLead(lead.leadId, "CONTACTED")}
                        >
                          Mark contacted
                        </Button>
                      )}
                      {lead.status !== "REGISTERED" && (
                        <Button
                          variant="secondary"
                          className="h-7 px-2 text-[11px]"
                          disabled={growthBusy}
                          onClick={() => void advanceGrowthLead(lead.leadId, "REGISTERED")}
                        >
                          Mark registered
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-gray-500">No employer discovery leads recorded yet.</p>
            )}
          </Card>

          <Card className="p-5 space-y-2">
            <h4 className="text-sm font-bold text-gray-900">Recent Candidate Signups (Live DB)</h4>
            {!growth || growth.candidate_acquisition.recentSignups.length === 0 ? (
              <p className="text-xs text-gray-500">No recent candidate signups found.</p>
            ) : (
              <div className="divide-y divide-gray-100">
                {growth.candidate_acquisition.recentSignups.map((cand) => (
                  <div key={cand.id} className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <strong className="text-gray-900">{cand.fullName}</strong>
                      <span className="text-gray-500 ml-2">{cand.email}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={cand.hasResume || cand.profileCompleteness >= 60 ? "green" : "neutral"}>
                        {cand.hasResume ? "Resume uploaded" : `${cand.profileCompleteness}% complete`}
                      </Badge>
                      <span className="text-[11px] text-gray-400">
                        {new Date(cand.createdAt).toLocaleDateString()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 2: HUMAN APPROVAL QUEUE */}
      {activeTab === "approvals" && (
        <div className="space-y-4">
          <div className="p-4 bg-amber-50/70 border border-amber-200/80 rounded-xl flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <ShieldAlert size={20} className="text-amber-700 flex-shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-bold text-amber-900">Safety Checkpoint: Human-in-the-Loop Enforced</h4>
                <p className="text-xs text-amber-800 mt-0.5">
                  In compliance with responsible recruitment AI standards, autonomous agents cannot autonomously dispatch mass candidate outreach or reject candidates without recruiter confirmation.
                </p>
              </div>
            </div>
            <Button variant="secondary" className="h-8 text-xs px-2.5 flex-shrink-0" onClick={() => void loadApprovals()} disabled={approvalsLoading}>
              <RefreshCw size={12} className={approvalsLoading ? "animate-spin" : ""} /> Refresh
            </Button>
          </div>

          {approvalsError && (
            <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-700">
              {approvalsError}
            </div>
          )}

          {approvalsLoading && approvals.length === 0 ? (
            <Card className="p-8 text-center text-xs text-gray-500">Loading approval queue…</Card>
          ) : approvals.length === 0 ? (
            <Card className="p-10 text-center">
              <ShieldCheck size={36} className="text-gray-400 mx-auto mb-2" />
              <h3 className="text-base font-bold text-gray-900">No pending approvals</h3>
              <p className="text-xs text-gray-500 mt-1">All agent actions are currently clear. New requests submitted to /api/admin/approvals will appear here.</p>
            </Card>
          ) : (
            approvals.map((appr) => {
              const isPending = appr.status === "PENDING"
              const isBusy = busyApprovalId === appr.id
              return (
                <Card
                  key={appr.id}
                  className={`p-5 border-l-4 ${
                    isPending ? "border-l-amber-500" : appr.status === "APPROVED" ? "border-l-emerald-500" : "border-l-rose-400"
                  }`}
                >
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge tone="purple">{appr.agentName}</Badge>
                        <Badge tone={isPending ? "amber" : appr.status === "APPROVED" ? "green" : "red"}>
                          {appr.status}
                        </Badge>
                        <span className="text-xs text-gray-500">
                          {new Date(appr.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <h4 className="text-sm font-bold text-gray-900 mt-1.5">
                        {appr.actionType} · <span className="font-mono text-xs text-gray-600">{appr.targetType}:{appr.targetId}</span>
                      </h4>
                      <p className="text-xs text-gray-700 mt-1 leading-relaxed max-w-3xl">{appr.summary}</p>
                      {appr.reviewNote && (
                        <p className="text-[11px] text-gray-500 mt-1">Review note: {appr.reviewNote}</p>
                      )}
                    </div>
                    {isPending && (
                      <div className="flex items-center gap-2.5 flex-shrink-0">
                        <Button
                          variant="secondary"
                          className="text-xs h-9 px-3"
                          disabled={isBusy}
                          onClick={() => void reviewApproval(appr.id, "REJECTED", appr.summary)}
                        >
                          <X size={14} /> {isBusy ? "Saving…" : "Reject"}
                        </Button>
                        <Button
                          className="text-xs h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white"
                          disabled={isBusy}
                          onClick={() => void reviewApproval(appr.id, "APPROVED", appr.summary)}
                        >
                          <Check size={14} /> {isBusy ? "Saving…" : "Approve"}
                        </Button>
                      </div>
                    )}
                  </div>
                </Card>
              )
            })
          )}
        </div>
      )}

      {/* TAB 3: LIVE EXECUTION TRACES */}
      {activeTab === "traces" && (
        <Card className="p-0 overflow-hidden">
          <div className="p-4 bg-gray-900 text-gray-200 flex items-center justify-between">
            <div className="flex items-center gap-2 font-mono text-xs">
              <Terminal size={15} className="text-emerald-400" />
              <span>live_agent_orchestration_stream.log</span>
            </div>
            <div className="flex items-center gap-3 text-xs">
              <span className="flex items-center gap-1.5 text-gray-400 font-mono">
                <span className="w-2 h-2 rounded-full bg-gray-500" />
                {hasTelemetry ? `${telemetry!.runs.length} recent runs` : "No events recorded"}
              </span>
              <Button
                variant="ghost"
                className="h-7 text-xs text-gray-300 hover:text-white"
                onClick={() => {
                  setTelemetry((prev) => (prev ? { ...prev, runs: [] } : null))
                  setToast("Cleared view (database records unchanged)")
                }}
              >
                Clear view
              </Button>
            </div>
          </div>
          <div className="divide-y divide-gray-100 font-mono text-xs">
            {telemetryError && (
              <p className="p-4 text-center font-sans text-xs text-rose-700 bg-rose-50">
                {telemetryError}
              </p>
            )}
            {!hasTelemetry && !telemetryError && (
              <p className="p-6 text-center font-sans text-xs text-gray-500">
                No agent executions have been recorded in the last 24 hours.
              </p>
            )}
            {telemetry?.runs.map((run) => (
              <div key={run.id} className="p-4 hover:bg-gray-50/80 transition flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2.5">
                    <span className="text-gray-400">[{new Date(run.createdAt).toLocaleTimeString()}]</span>
                    <strong className="text-purple-700">{run.agent}</strong>
                    <span className="text-gray-600">→ {run.feature || "agent run"}</span>
                    <Badge tone={run.status === "error" ? "red" : "green"}>{run.status}</Badge>
                  </div>
                  <p className="text-gray-700 font-sans text-xs leading-relaxed">Invoked by {run.actor}</p>
                </div>
                <div className="text-right flex-shrink-0 text-gray-500">
                  <div>⏱️ {(run.durationMs / 1000).toFixed(1)}s</div>
                  <div>⚡ {run.estimatedTokens.toLocaleString()} tokens (est.)</div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* TAB 4: SAFETY & DPDP GUARDRAILS */}
      {activeTab === "guardrails" && (
        <div className="space-y-5">
          <div className="p-5 bg-gradient-to-r from-blue-900 to-indigo-950 text-white rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-blue-300 font-semibold text-xs mb-1">
                <ShieldCheck size={16} /> REGULATORY GOVERNANCE
              </div>
              <h3 className="text-lg font-bold">Digital Personal Data Protection (DPDP) Act Compliance</h3>
              <p className="text-xs text-blue-200 mt-1 max-w-2xl">
                MakersCorner enforces candidate consent boundaries, purposeful data usage, and right-to-be-forgotten erasure across all AI agents.
              </p>
            </div>
            <Badge tone="green">Policy enforced</Badge>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[
              {
                title: "Zero Demographic Bias Ranking Policy",
                desc: "Strictly forbids ranking or filtering candidates based on gender, religion, caste, age, marital status, or demographic proxies.",
                active: true,
              },
              {
                title: "Candidate Consent Verification Barrier",
                desc: "The Outreach & Screening Agents are blocked from initiating communication unless verified explicit opt-in is recorded in the consent ledger.",
                active: true,
              },
              {
                title: "Human Escalation for Consequential Hiring Decisions",
                desc: "Algorithms cannot reject or hire candidates autonomously. Final stage decisions require verified recruiter or hiring manager sign-off.",
                active: true,
              },
              {
                title: "Automated Sensitive PII Redaction in Model Prompts",
                desc: "Candidate phone numbers, personal email, and residential addresses are tokenized before sending prompts to external foundation models.",
                active: true,
              },
            ].map((rule) => (
              <Card key={rule.title} className="p-4 flex items-start justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <CheckCircle2 size={16} className="text-emerald-600 flex-shrink-0" />
                    <h4 className="text-sm font-bold text-gray-900">{rule.title}</h4>
                  </div>
                  <p className="text-xs text-gray-600 mt-1.5 leading-relaxed">{rule.desc}</p>
                </div>
                <Badge tone="green">Enforced</Badge>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* TAB 5: COST & TOKEN TELEMETRY */}
      {activeTab === "telemetry" && (
        <div className="space-y-4">
          <Card className="p-5">
            <div className="flex items-center justify-between mb-2">
              <h3 className="text-base font-bold text-gray-900">Model Token Usage & Operational Cost</h3>
              <Button variant="secondary" className="h-8 text-xs px-2.5" onClick={() => void loadAiUsage()}>
                <RefreshCw size={12} /> Refresh
              </Button>
            </div>
            {aiUsageError && (
              <div className="p-3 rounded-lg border border-rose-200 bg-rose-50 text-xs text-rose-700 mb-3">
                {aiUsageError}
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-3">
              <div className="p-4 bg-gray-50 rounded-xl border border-gray-200">
                <span className="text-xs text-gray-500 font-semibold block">Monthly Tokens Consumed</span>
                <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
                  {aiUsage ? totalMonthlyTokens.toLocaleString() : "—"}
                </strong>
                <span className="text-xs text-gray-500 mt-1 block">
                  {aiUsage
                    ? `${aiUsage.totalPromptTokens.toLocaleString()} prompt · ${aiUsage.totalCompletionTokens.toLocaleString()} completion`
                    : "No persisted usage loaded"}
                </span>
              </div>
              <div className="p-4 bg-gray-50 rounded-xl border border-gray-200">
                <span className="text-xs text-gray-500 font-semibold block">Monthly Model Cost (USD)</span>
                <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
                  {aiUsage ? `$${aiUsage.totalCostUsd.toFixed(4)}` : "—"}
                </strong>
                <span className="text-xs text-gray-500 mt-1 block">
                  {aiUsage
                    ? `${aiUsage.monthKey} · ${aiUsage.calls} API calls`
                    : "No persisted cost data"}
                </span>
              </div>
              <div className="p-4 bg-gray-50 rounded-xl border border-gray-200">
                <span className="text-xs text-gray-500 font-semibold block">Spend Cap Utilization</span>
                <strong className="text-2xl font-extrabold text-purple-700 mt-1 block">
                  {aiUsage?.capPercent !== null && aiUsage?.capPercent !== undefined
                    ? `${aiUsage.capPercent}%`
                    : "—"}
                </strong>
                <span className="text-xs text-gray-500 mt-1 block">
                  {aiUsage?.monthlySpendCapUsd !== null && aiUsage?.monthlySpendCapUsd !== undefined
                    ? `Monthly cap: $${aiUsage.monthlySpendCapUsd.toFixed(2)}`
                    : "No spend cap set"}
                </span>
              </div>
            </div>

            <div className="mt-5">
              <h4 className="text-xs font-bold uppercase tracking-wider text-gray-500 mb-2">Provider Breakdown</h4>
              {!aiUsage || aiUsage.byProvider.length === 0 ? (
                <p className="text-xs text-gray-500">No provider usage recorded for the current month yet.</p>
              ) : (
                <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden">
                  {aiUsage.byProvider.map((row) => (
                    <div key={row.provider} className="p-3 flex items-center justify-between gap-4 text-xs bg-white">
                      <div>
                        <strong className="text-gray-900 capitalize">{row.provider}</strong>
                        <span className="text-gray-500 ml-2">{row.calls} calls</span>
                      </div>
                      <div className="text-right font-mono text-gray-700">
                        <span>{(row.promptTokens + row.completionTokens).toLocaleString()} tok</span>
                        <span className="ml-3 font-semibold text-gray-900">${row.estimatedCostUsd.toFixed(4)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* AGENT DETAIL MODAL */}
      {selectedAgent && (
        <Modal
          open={Boolean(selectedAgent)}
          onClose={() => setSelectedAgent(null)}
          title={`${selectedAgent.name} · Agent Specification`}
          footer={
            <Button onClick={() => setSelectedAgent(null)}>
              Close Telemetry
            </Button>
          }
        >
          <div className="space-y-3 text-xs text-gray-700">
            <p><strong>Role & Purpose:</strong> {selectedAgent.description}</p>
            <div className="grid grid-cols-2 gap-2 p-3 bg-gray-50 rounded-lg">
              <div>Trigger: <strong>{selectedAgent.triggerEvent}</strong></div>
              <div>Autonomy: <strong>{selectedAgent.autonomyLevel}</strong></div>
              <div>Status: <strong>{selectedAgent.status}</strong></div>
              <div>
                Executions (24h):{" "}
                <strong>{statsFor(selectedAgent.name)?.runs ?? "No telemetry"}</strong>
              </div>
              <div>
                Avg latency:{" "}
                <strong>
                  {statsFor(selectedAgent.name)
                    ? `${((statsFor(selectedAgent.name)!.avgDurationMs) / 1000).toFixed(1)}s`
                    : "—"}
                </strong>
              </div>
              <div>
                Tokens (est.):{" "}
                <strong>
                  {statsFor(selectedAgent.name)
                    ? statsFor(selectedAgent.name)!.estimatedTokens.toLocaleString()
                    : "—"}
                </strong>
              </div>
            </div>
            <div>
              <strong className="block mb-1">Permitted Tool Interfaces:</strong>
              <div className="flex flex-wrap gap-1">
                {selectedAgent.primaryTools.map(t => (
                  <span key={t} className="bg-purple-50 text-purple-700 px-2 py-0.5 rounded font-mono">
                    {t}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* Global Toast */}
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

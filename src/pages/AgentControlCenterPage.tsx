import { useEffect, useState } from "react"
import { useAuth } from "../context/AuthContext"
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

export function AgentControlCenterPage() {
  const { user, token } = useAuth()
  const [agents, setAgents] = useState(autonomousAgents)
  const [telemetry, setTelemetry] = useState<AgentRunTelemetry | null>(null)
  const [activeTab, setActiveTab] = useState<"registry" | "approvals" | "traces" | "guardrails" | "telemetry">("registry")
  const [selectedAgent, setSelectedAgent] = useState<AgentDefinition | null>(null)
  const [toast, setToast] = useState("")

  useEffect(() => {
    if (!user || (token && token.startsWith("demo-local-"))) return
    let active = true
    void (async () => {
      try {
        const res = await fetch("/api/admin/agent-runs?days=1", {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        })
        if (!res.ok) return
        const data = (await res.json()) as AgentRunTelemetry
        if (active) setTelemetry(data)
      } catch {
        /* telemetry endpoint unavailable: keep placeholders */
      }
    })()
    return () => {
      active = false
    }
  }, [user, token])

  const hasTelemetry = Boolean(telemetry && telemetry.summary.totalRuns > 0)
  const statsFor = (agentName: string) => telemetry?.byAgent.find((entry) => entry.agent === agentName)

  // Human approval queue items
  const [approvals, setApprovals] = useState<
    {
      id: string
      agentName: string
      role: string
      action: string
      confidence: number
      details: string
      createdAt: string
      status: string
      impact: string
    }[]
  >([])

  const [killSwitch, setKillSwitch] = useState(false)
  const [spendCapUsd, setSpendCapUsd] = useState(500)

  useEffect(() => {
    let active = true
    fetch("/api/admin/agents/control", { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as {
          control?: { agentKillSwitch?: boolean; monthlySpendCapUsd?: number; pausedAgents?: string[] }
        }
        if (!active || !data.control) return
        setKillSwitch(Boolean(data.control.agentKillSwitch))
        if (typeof data.control.monthlySpendCapUsd === "number") {
          setSpendCapUsd(data.control.monthlySpendCapUsd)
        }
        const pausedSet = new Set(data.control.pausedAgents ?? [])
        setAgents((prev) =>
          prev.map((a) => ({ ...a, status: pausedSet.has(a.id) ? "Paused" : "Active" })),
        )
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [])

  const persistControl = async (patch: {
    agentKillSwitch?: boolean
    monthlySpendCapUsd?: number
    pausedAgents?: string[]
  }): Promise<boolean> => {
    try {
      const res = await fetch("/api/admin/agents/control", {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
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

  const approveItem = (id: string, actionDesc: string) => {
    setApprovals(approvals.filter(a => a.id !== id))
    setToast(`Approved action: ${actionDesc}`)
  }

  const rejectItem = (id: string) => {
    setApprovals(approvals.filter(a => a.id !== id))
    setToast("Rejected agent action. Fallback returned to recruiter queue.")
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
            value={spendCapUsd}
            onChange={(e) => setSpendCapUsd(Math.max(0, Number(e.target.value) || 0))}
            onBlur={() => {
              void persistControl({ monthlySpendCapUsd: spendCapUsd })
              setToast(`Saved monthly AI spend cap: $${spendCapUsd}`)
            }}
            className="w-24 h-8 px-2 rounded-lg border border-gray-300 text-xs bg-white"
            aria-label="Monthly AI spend cap USD"
          />
          <Button
            variant={killSwitch ? "primary" : "secondary"}
            onClick={() => {
              const next = !killSwitch
              setKillSwitch(next)
              void persistControl({ agentKillSwitch: next })
              setToast(next ? "Emergency Kill Switch activated." : "Agents re-enabled.")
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
            <strong className="text-2xl font-extrabold text-amber-700">{approvals.length}</strong>
            <Badge tone="amber">Action Needed</Badge>
          </div>
          <small className="text-xs text-gray-500 mt-1 block">High-consequence actions</small>
        </Card>

        <Card className="p-4 border-l-4 border-l-emerald-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">Cost & Token Velocity</span>
          <div className="flex items-baseline justify-between mt-1">
            <strong className="text-2xl font-extrabold text-gray-900">
              {hasTelemetry ? telemetry!.summary.estimatedTokens.toLocaleString() : "—"}
            </strong>
            <span className="text-xs text-emerald-700 font-bold">
              {hasTelemetry ? "tokens (est.)" : "No telemetry"}
            </span>
          </div>
          <small className="text-xs text-gray-500 mt-1 block">
            {hasTelemetry ? "Derived from prompt and response length" : "Token usage is not recorded"}
          </small>
        </Card>
      </div>

      {/* Control Center Navigation Tabs */}
      <div className="border-b border-gray-200">
        <nav className="flex gap-6 overflow-x-auto text-sm font-semibold">
          {[
            { id: "registry", label: `Agent Registry (${agents.length})`, icon: Cpu },
            { id: "approvals", label: `Human Approval Queue (${approvals.length})`, icon: ShieldCheck },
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
        </div>
      )}

      {/* TAB 2: HUMAN APPROVAL QUEUE */}
      {activeTab === "approvals" && (
        <div className="space-y-4">
          <div className="p-4 bg-amber-50/70 border border-amber-200/80 rounded-xl flex items-start gap-3">
            <ShieldAlert size={20} className="text-amber-700 flex-shrink-0 mt-0.5" />
            <div>
              <h4 className="text-sm font-bold text-amber-900">Safety Checkpoint: Human-in-the-Loop Enforced</h4>
              <p className="text-xs text-amber-800 mt-0.5">
                In compliance with responsible recruitment AI standards, autonomous agents cannot autonomously dispatch mass candidate outreach or reject candidates without recruiter confirmation.
              </p>
            </div>
          </div>

          {approvals.length === 0 ? (
            <Card className="p-10 text-center">
              <ShieldCheck size={36} className="text-gray-400 mx-auto mb-2" />
              <h3 className="text-base font-bold text-gray-900">Approval queue not connected</h3>
              <p className="text-xs text-gray-500 mt-1">No backend workflow currently queues items here. Actions remain recruiter-initiated.</p>
            </Card>
          ) : (
            approvals.map((appr) => (
              <Card key={appr.id} className="p-5 border-l-4 border-l-amber-500">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge tone="purple">{appr.agentName}</Badge>
                      <Badge tone="amber">Pending Approval</Badge>
                      <span className="text-xs text-gray-500">{appr.createdAt}</span>
                    </div>
                    <h4 className="text-base font-bold text-gray-900 mt-1.5">{appr.role}</h4>
                    <p className="text-sm text-gray-800 font-semibold mt-0.5">{appr.action}</p>
                    <p className="text-xs text-gray-600 mt-1 leading-relaxed max-w-3xl">{appr.details}</p>
                  </div>
                  <div className="flex items-center gap-2.5 flex-shrink-0">
                    <Button
                      variant="secondary"
                      className="text-xs h-9 px-3"
                      onClick={() => rejectItem(appr.id)}
                    >
                      <X size={14} /> Reject
                    </Button>
                    <Button
                      className="text-xs h-9 px-4 bg-emerald-600 hover:bg-emerald-700 text-white"
                      onClick={() => approveItem(appr.id, appr.action)}
                    >
                      <Check size={14} /> Authorize Action
                    </Button>
                  </div>
                </div>
              </Card>
            ))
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
            {!hasTelemetry && (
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
            ].map((rule, idx) => (
              <Card key={idx} className="p-4 flex items-start justify-between gap-4">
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
            <h3 className="text-base font-bold text-gray-900 mb-2">Model Token Usage & Operational Cost</h3>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-3">
              <div className="p-4 bg-gray-50 rounded-xl border border-gray-200">
                <span className="text-xs text-gray-500 font-semibold block">Total Tokens Consumed (24h)</span>
                <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
                  {hasTelemetry ? telemetry!.summary.estimatedTokens.toLocaleString() : "—"}
                </strong>
                <span className="text-xs text-gray-500 mt-1 block">
                  {hasTelemetry ? `Across ${telemetry!.summary.totalRuns} runs` : "Token usage is not recorded"}
                </span>
              </div>
              <div className="p-4 bg-gray-50 rounded-xl border border-gray-200">
                <span className="text-xs text-gray-500 font-semibold block">Incurred Model Cost (INR)</span>
                <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">—</strong>
                <span className="text-xs text-gray-500 mt-1 block">Cost telemetry is not recorded</span>
              </div>
              <div className="p-4 bg-gray-50 rounded-xl border border-gray-200">
                <span className="text-xs text-gray-500 font-semibold block">Recruiter Hours Saved</span>
                <strong className="text-2xl font-extrabold text-purple-700 mt-1 block">—</strong>
                <span className="text-xs text-gray-500 mt-1 block">Not measured</span>
              </div>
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

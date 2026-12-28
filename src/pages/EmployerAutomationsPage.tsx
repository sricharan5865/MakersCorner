import { useEffect, useState } from "react"
import { useNavigate } from "react-router"
import { getToken } from "../lib/authToken"
import {
  Bot,
  CheckCircle2,
  FlaskConical,
  Pause,
  Play,
  Plus,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  Select,
} from "../components/ui"

export interface AutomationRule {
  id: string
  name: string
  triggerEvent: string
  condition: string
  action: string
  status: "Active" | "Paused"
  executionsCount: number
  lastTriggered: string
}

export interface AutomationRun {
  id?: string
  ruleId?: string
  ruleName: string
  event: string
  status: string
  dryRun?: boolean
  detail?: string
  createdAt?: string
  timestamp?: string
}

interface DryRunResult {
  event: string
  summary: string
  matchedRules: Array<{ id?: string; name?: string; ruleName?: string; action?: string; detail?: string }>
}

const initialAutomations: AutomationRule[] = [
  {
    id: "auto-1",
    name: "Auto-Screen & Tag Tier-1 Engineering Applicants",
    triggerEvent: "Application received for Engineering roles",
    condition: "Candidate education has IIT / BITS / NIT AND exp >= 5 yrs",
    action: "Tag as 'Tier-1 Candidate' and fast-track to Recruiter Screening stage",
    status: "Active",
    executionsCount: 0,
    lastTriggered: "Never",
  },
  {
    id: "auto-2",
    name: "SLA Escalation for Stalled Interview Scorecards",
    triggerEvent: "Candidate in 'Interview Completed' > 48 hours",
    condition: "Panel scorecard submission is pending",
    action: "Dispatch WhatsApp & Slack nudge to interview panel members",
    status: "Active",
    executionsCount: 0,
    lastTriggered: "Never",
  },
  {
    id: "auto-3",
    name: "Automatic Candidate Rejection for Non-India Work Authorization",
    triggerEvent: "Application submitted",
    condition: "Candidate work authorization is 'Requires Visa Sponsorship'",
    action: "Send polite automated rejection email after 24h delay buffer",
    status: "Active",
    executionsCount: 0,
    lastTriggered: "Never",
  },
  {
    id: "auto-4",
    name: "High-Match Immediate Joiner Instant Outreach",
    triggerEvent: "New candidate discovered with match >= 92%",
    condition: "Candidate notice period is 'Immediate' or '<= 15 days'",
    action: "Queue personalized NVite invitation draft in Recruiter Approval Queue",
    status: "Active",
    executionsCount: 0,
    lastTriggered: "Never",
  },
]

export function EmployerAutomationsPage() {
  const navigate = useNavigate()
  const [automations, setAutomations] = useState<AutomationRule[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")
  const [loadedFromServer, setLoadedFromServer] = useState(false)
  const [newRuleModal, setNewRuleModal] = useState(false)
  const [ruleName, setRuleName] = useState("")
  const [ruleTrigger, setRuleTrigger] = useState("Candidate reaches Shortlisted stage")
  const [ruleAction, setRuleAction] = useState("Trigger Automated Screening Agent dialog")
  const [toast, setToast] = useState("")
  const [runs, setRuns] = useState<AutomationRun[]>([])
  const [runsLoading, setRunsLoading] = useState(true)
  const [runsError, setRunsError] = useState("")
  const [dryRunning, setDryRunning] = useState(false)
  const [dryRunResult, setDryRunResult] = useState<DryRunResult | null>(null)

  const fetchRuns = async (isActive?: () => boolean) => {
    const token = getToken()
    setRunsLoading(true)
    setRunsError("")
    try {
      const res = await fetch("/api/settings/automations/runs", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || `Failed to load execution logs (HTTP ${res.status}).`)
      }
      const data = (await res.json()) as { runs?: AutomationRun[] } | AutomationRun[]
      if (isActive && !isActive()) return
      setRuns(Array.isArray(data) ? data : Array.isArray(data.runs) ? data.runs : [])
    } catch (err: unknown) {
      if (isActive && !isActive()) return
      setRunsError(err instanceof Error ? err.message : "Failed to load execution logs.")
    } finally {
      if (!isActive || isActive()) setRunsLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    void fetchRuns(() => active)
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    let active = true
    const token = getToken()
    setLoading(true)
    setLoadError("")
    fetch("/api/settings/automations", {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      signal: AbortSignal.timeout(20000),
    })
      .then(async (res) => {
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(body.error || `Failed to load automation rules (HTTP ${res.status}).`)
        }
        const data = (await res.json()) as { rules?: AutomationRule[] }
        if (!active) return
        if (Array.isArray(data.rules) && data.rules.length > 0) {
          setAutomations(data.rules)
        } else {
          setAutomations(initialAutomations)
        }
        setLoadedFromServer(true)
      })
      .catch((err: unknown) => {
        if (!active) return
        setLoadError(err instanceof Error ? err.message : "Failed to load automation rules from server.")
        setLoadedFromServer(false)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const persistAutomations = async (nextRules: AutomationRule[], previousRules: AutomationRule[], successMsg: string) => {
    try {
      const token = getToken()
      const res = await fetch("/api/settings/automations", {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ rules: nextRules }),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setAutomations(previousRules)
        setToast(body.error || `Failed to save automation rules (HTTP ${res.status}).`)
        return false
      }
      setToast(successMsg)
      return true
    } catch {
      setAutomations(previousRules)
      setToast("Network error while saving automation rules.")
      return false
    }
  }

  const toggleStatus = (id: string) => {
    if (!loadedFromServer || loadError) {
      setToast("Cannot update rules until server state loads.")
      return
    }
    const previous = automations
    const target = automations.find((a) => a.id === id)
    const next = automations.map((a) =>
      a.id === id ? { ...a, status: (a.status === "Active" ? "Paused" : "Active") as "Active" | "Paused" } : a,
    )
    setAutomations(next)
    void persistAutomations(next, previous, `Toggled automation rule "${target?.name}"`)
  }

  const handleCreateRule = (e: React.FormEvent) => {
    e.preventDefault()
    if (!loadedFromServer || loadError) {
      setToast("Cannot create rules until server state loads.")
      return
    }
    if (!ruleName.trim()) return
    const previous = automations
    const newRule: AutomationRule = {
      id: `auto-${Date.now()}`,
      name: ruleName.trim(),
      triggerEvent: ruleTrigger,
      condition: "Role criteria matches requisition standards",
      action: ruleAction,
      status: "Active",
      executionsCount: 0,
      lastTriggered: "Never",
    }
    const next = [newRule, ...automations]
    setAutomations(next)
    setRuleName("")
    setNewRuleModal(false)
    void persistAutomations(next, previous, `Created automation rule "${newRule.name}"!`)
  }

  const handleDryRun = async () => {
    setDryRunning(true)
    setDryRunResult(null)
    const payload = {
      event: "application.status_changed",
      summary: "Candidate moved to Shortlisted",
    }
    try {
      const token = getToken()
      const res = await fetch("/api/settings/automations/dry-run", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(20000),
      })
      const body = (await res.json().catch(() => ({}))) as {
        error?: string
        matchedRules?: Array<{ id?: string; name?: string; ruleName?: string; action?: string; detail?: string }>
        triggeredRules?: Array<{ id?: string; name?: string; ruleName?: string; action?: string; detail?: string }>
        matches?: Array<{ id?: string; name?: string; ruleName?: string; action?: string; detail?: string }>
        runs?: Array<{ id?: string; name?: string; ruleName?: string; action?: string; detail?: string }>
      }
      if (!res.ok) {
        setToast(body.error || `Dry run failed (HTTP ${res.status}).`)
        return
      }
      const matched =
        body.matchedRules ?? body.triggeredRules ?? body.matches ?? body.runs ?? []
      setDryRunResult({
        event: payload.event,
        summary: payload.summary,
        matchedRules: Array.isArray(matched) ? matched : [],
      })
      setToast(
        matched.length > 0
          ? `Dry run matched ${matched.length} saved rule${matched.length === 1 ? "" : "s"}.`
          : "Dry run completed: no saved rules matched this event.",
      )
      void fetchRuns()
    } catch {
      setToast("Network error while running dry-run test.")
    } finally {
      setDryRunning(false)
    }
  }

  const formatTimestamp = (raw?: string) => {
    if (!raw) return "—"
    const parsed = new Date(raw)
    if (Number.isNaN(parsed.getTime())) return raw
    return parsed.toLocaleString()
  }

  const statusTone = (status: string): "green" | "amber" | "red" | "neutral" => {
    const normalized = status.toLowerCase()
    if (normalized.includes("success") || normalized.includes("ok") || normalized.includes("completed") || normalized.includes("matched") || normalized.includes("triggered")) {
      return "green"
    }
    if (normalized.includes("fail") || normalized.includes("error")) return "red"
    if (normalized.includes("skip") || normalized.includes("dry") || normalized.includes("pend")) return "amber"
    return "neutral"
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-blue-700">Recruitment Process Automation</span>
            <Badge tone="purple">Autonomous Trigger Engine</Badge>
            <Badge tone="green">Zero Human Busywork</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Workflow Automation Studio
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Configure event-based triggers, SLA escalation rules, automated candidate stage transitions, and multi-agent coordination.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="secondary" onClick={() => void handleDryRun()} disabled={dryRunning}>
            <FlaskConical size={15} /> {dryRunning ? "Running..." : "Dry Run Test"}
          </Button>
          <Button variant="secondary" onClick={() => navigate("/employer/agents")}>
            <Bot size={15} /> Agent Control Center
          </Button>
          <Button onClick={() => setNewRuleModal(true)} disabled={!loadedFromServer || Boolean(loadError)}>
            <Plus size={15} /> Create Automation Rule
          </Button>
        </div>
      </div>

      {loadError && (
        <Card className="p-4 border border-rose-200 bg-rose-50 text-rose-800 text-xs font-medium">
          {loadError} Mutations are disabled until automation rules load from the server.
        </Card>
      )}

      {dryRunResult && (
        <Card className="p-4 border border-blue-200 bg-blue-50/60 space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <strong className="text-gray-900 font-bold">
                Dry Run Result — <span className="font-mono text-blue-700">{dryRunResult.event}</span>
              </strong>
              <span className="text-gray-600 ml-2">{dryRunResult.summary}</span>
            </div>
            <Button variant="ghost" className="h-7 px-2 text-xs" onClick={() => setDryRunResult(null)}>
              Dismiss
            </Button>
          </div>
          {dryRunResult.matchedRules.length === 0 ? (
            <p className="text-gray-600">No saved rules would trigger for this test event.</p>
          ) : (
            <ul className="space-y-1">
              {dryRunResult.matchedRules.map((rule, idx) => (
                <li key={rule.id || `${rule.ruleName || rule.name}-${idx}`} className="flex items-center gap-2 text-gray-800">
                  <Badge tone="blue">Would trigger</Badge>
                  <strong>{rule.ruleName || rule.name || "Unnamed rule"}</strong>
                  {(rule.action || rule.detail) && (
                    <span className="text-gray-500">— {rule.action || rule.detail}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {loading && automations.length === 0 && (
        <Card className="p-6 text-center text-xs text-gray-500">
          Loading automation rules...
        </Card>
      )}

      {/* Rules List */}
      <div className="space-y-3.5">
        {automations.map((rule) => (
          <Card key={rule.id} className="p-5 hover:border-blue-400 transition flex flex-col justify-between">
            <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-gray-900">{rule.name}</h3>
                  <Badge tone={rule.status === "Active" ? "green" : "neutral"}>{rule.status}</Badge>
                  <span className="text-xs text-gray-400">Triggered {rule.lastTriggered}</span>
                </div>

                <div className="mt-2.5 space-y-1 text-xs text-gray-700 bg-gray-50 p-3 rounded-xl border border-gray-100">
                  <div>
                    <span className="text-gray-400 font-bold uppercase text-[10px] mr-1.5">When:</span>
                    <strong className="text-blue-700">{rule.triggerEvent}</strong>
                  </div>
                  <div>
                    <span className="text-gray-400 font-bold uppercase text-[10px] mr-1.5">Condition:</span>
                    <span>{rule.condition}</span>
                  </div>
                  <div>
                    <span className="text-gray-400 font-bold uppercase text-[10px] mr-1.5">Action:</span>
                    <strong className="text-purple-700">{rule.action}</strong>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 flex-shrink-0">
                <div className="text-right text-xs">
                  <span className="text-gray-400 block text-[10px] uppercase font-bold">Executions</span>
                  <strong className="text-base font-bold text-gray-900 font-mono">{rule.executionsCount}</strong>
                </div>
                <Button
                  variant="secondary"
                  className="h-8 text-xs px-3"
                  onClick={() => toggleStatus(rule.id)}
                >
                  {rule.status === "Active" ? <><Pause size={12} /> Pause</> : <><Play size={12} /> Resume</>}
                </Button>
              </div>
            </div>
          </Card>
        ))}
      </div>

      {/* Recent Automation Runs */}
      <Card className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-gray-900">Recent Automation Runs</h2>
            <p className="text-xs text-gray-500">Execution log for live triggers and dry-run simulations.</p>
          </div>
          <Button variant="secondary" className="h-8 text-xs px-3" onClick={() => void fetchRuns()} disabled={runsLoading}>
            Refresh
          </Button>
        </div>

        {runsError && (
          <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
            {runsError}
          </p>
        )}

        {runsLoading ? (
          <p className="text-xs text-gray-500 py-4 text-center">Loading execution logs...</p>
        ) : runs.length === 0 ? (
          <p className="text-xs text-gray-500 py-4 text-center">
            No automation runs recorded yet. Use &ldquo;Dry Run Test&rdquo; above to simulate a trigger.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-gray-200 text-gray-500 uppercase text-[10px] tracking-wider">
                  <th className="py-2 pr-3 font-bold">Rule</th>
                  <th className="py-2 pr-3 font-bold">Event</th>
                  <th className="py-2 pr-3 font-bold">Status</th>
                  <th className="py-2 pr-3 font-bold">Mode</th>
                  <th className="py-2 pr-3 font-bold">Detail</th>
                  <th className="py-2 font-bold">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {runs.map((run, idx) => (
                  <tr key={run.id || `${run.ruleName}-${run.createdAt || run.timestamp || idx}`}>
                    <td className="py-2.5 pr-3 font-semibold text-gray-900 whitespace-nowrap">{run.ruleName}</td>
                    <td className="py-2.5 pr-3 font-mono text-gray-700 whitespace-nowrap">{run.event}</td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <Badge tone={statusTone(run.status)}>{run.status}</Badge>
                    </td>
                    <td className="py-2.5 pr-3 whitespace-nowrap">
                      <Badge tone={run.dryRun ? "amber" : "blue"}>{run.dryRun ? "Dry Run" : "Live"}</Badge>
                    </td>
                    <td className="py-2.5 pr-3 text-gray-600 max-w-xs truncate" title={run.detail || ""}>
                      {run.detail || "—"}
                    </td>
                    <td className="py-2.5 text-gray-500 whitespace-nowrap font-mono">
                      {formatTimestamp(run.createdAt || run.timestamp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* CREATE AUTOMATION MODAL */}
      {newRuleModal && (
        <Modal
          open={newRuleModal}
          onClose={() => setNewRuleModal(false)}
          title="Create New Workflow Automation Rule"
          footer={
            <>
              <Button variant="secondary" onClick={() => setNewRuleModal(false)}>
                Cancel
              </Button>
              <Button type="submit" form="create-automation-rule-form">
                <Plus size={14} /> Save & Activate Rule
              </Button>
            </>
          }
        >
          <form id="create-automation-rule-form" onSubmit={handleCreateRule} className="space-y-4 text-xs text-gray-700">
            <label className="font-bold text-gray-800 block">
              Rule Name
              <Input
                placeholder="e.g. Fast-Track Candidates with 90%+ AI Match"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                className="mt-1"
                required
              />
            </label>

            <label className="font-bold text-gray-800 block">
              Event Trigger
              <Select
                value={ruleTrigger}
                onChange={(e) => setRuleTrigger(e.target.value)}
                className="mt-1"
              >
                <option>Application received for any open job</option>
                <option>Candidate reaches Shortlisted stage</option>
                <option>Panel interview marked as completed</option>
                <option>Candidate in stage exceeds 72 hour SLA</option>
              </Select>
            </label>

            <label className="font-bold text-gray-800 block">
              Automated Action to Execute
              <Select
                value={ruleAction}
                onChange={(e) => setRuleAction(e.target.value)}
                className="mt-1"
              >
                <option>Trigger Automated Screening Agent dialog</option>
                <option>Dispatch WhatsApp interview reminder to candidate</option>
                <option>Promote to next pipeline stage autonomously</option>
                <option>Alert hiring manager via Slack and Email</option>
              </Select>
            </label>
          </form>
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

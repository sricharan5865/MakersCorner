import { useEffect, useState } from "react"
import { useNavigate } from "react-router"
import { useAuth } from "../context/AuthContext"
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
import { agentCatalog } from "../data/mockData"
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  Select,
} from "../components/ui"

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

export function AdminDashboard() {
  const navigate = useNavigate()
  const { user, token } = useAuth()
  const [stats, setStats] = useState<AdminDashboardStats | null>(null)
  const [topOrgs, setTopOrgs] = useState<
    { id: string; name: string; users: number; jobs: number }[]
  >([])
  const [apiHealth, setApiHealth] = useState<"checking" | "ok" | "down">("checking")

  useEffect(() => {
    let active = true

    void (async () => {
      try {
        const res = await fetch("/api/health")
        if (active) setApiHealth(res.ok ? "ok" : "down")
      } catch {
        if (active) setApiHealth("down")
      }
    })()

    if (!token) {
      return () => {
        active = false
      }
    }

    void (async () => {
      const headers = { Authorization: `Bearer ${token}` }
      try {
        const [analyticsRes, orgsRes, usersRes] = await Promise.all([
          fetch("/api/admin/analytics?timeframe=30d", { headers }),
          fetch("/api/admin/organizations?limit=3", { headers }),
          fetch("/api/admin/users?limit=1", { headers }),
        ])
        if (!active) return
        const analytics = analyticsRes.ok
          ? ((await analyticsRes.json()) as {
              kpis?: {
                totalOrganizations?: number
                activeJobs?: number
                totalApplications?: number
                totalInterviews?: number
              }
            })
          : null
        const orgsPayload = orgsRes.ok
          ? ((await orgsRes.json()) as {
              organizations?: {
                id: string
                name: string
                _count?: { users?: number; jobs?: number } | null
              }[]
            })
          : null
        const usersPayload = usersRes.ok
          ? ((await usersRes.json()) as { total?: number })
          : null
        if (!active) return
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
        // Admin telemetry unavailable
      }
    })()

    return () => {
      active = false
    }
  }, [token])

  const quickLinks: [string, string, typeof Building2, string][] = [
    ["Organizations", stats ? String(stats.organizations) : "—", Building2, "/admin/organizations"],
    ["Users", stats ? String(stats.users) : "—", Users, "/admin/users"],
    ["AI agents", String(agentCatalog.length), Bot, "/admin/agents"],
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

        <Card className="home-feature no-media">
          <span className="home-tag">Needs review</span>
          <div className="home-feature-copy">
            <h3>
              {agentCatalog.filter((a) => a[4].toLowerCase().includes("approval")).length}{" "}
              agent actions require human approval
            </h3>
            <ul>
              {agentCatalog
                .filter((a) => a[4].toLowerCase().includes("approval"))
                .slice(0, 3)
                .map((a) => (
                  <li key={a[0]}>
                    <Bot size={17} /> {a[0]}
                    <Badge tone="amber">{a[4]}</Badge>
                  </li>
                ))}
            </ul>
            <Button
              className="home-pill-btn lg"
              onClick={() => navigate("/admin/agents")}
            >
              Review approvals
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
            ) : (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                Loading platform telemetry…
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
            <i className={apiHealth === "ok" ? "ok" : apiHealth === "down" ? "warn" : ""} />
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
    </div>
  )
}

export function AgentManagementPage() {
  const [query, setQuery] = useState("")
  const [agent, setAgent] = useState<typeof agentCatalog[0] | null>(null)
  const [states, setStates] = useState<Record<string, string>>({})
  const shown = agentCatalog.filter((a) =>
    a[0].toLowerCase().includes(query.toLowerCase()),
  )
  return (
    <>
      <Header
        title="AI agent management"
        text="Monitor, govern, and configure every AI-assisted workflow."
        action={
          <Button>
            <Sparkles /> Configure policy
          </Button>
        }
      />
      <div className="responsible-note admin-note">
        <ShieldCheck />
        <div>
          <strong>Human oversight is enforced</strong>
          <p>
            High-impact actions require approval. Agents provide recommendations
            and cannot make final hiring decisions.
          </p>
        </div>
        <Button variant="ghost">View safety controls</Button>
      </div>
      <div className="agent-stats">
        <Card>
          <span>Agents in catalog</span>
          <strong>{agentCatalog.length}</strong>
          <small>Configured in this catalog</small>
        </Card>
        <Card>
          <span>Approval-gated agents</span>
          <strong>
            {agentCatalog.filter((a) => a[4].toLowerCase().includes("approval")).length}
          </strong>
          <small>Require human approval</small>
        </Card>
        <Card>
          <span>Executions today</span>
          <strong>—</strong>
          <small>No execution telemetry recorded</small>
        </Card>
        <Card>
          <span>Avg. response time</span>
          <strong>—</strong>
          <small>Not measured</small>
        </Card>
      </div>
      <Card className="table-card">
        <div className="table-toolbar">
          <div className="search-box">
            <Search />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search agent catalog…"
            />
          </div>
          <div>
            <Button variant="secondary">
              <Filter /> Filters
            </Button>
            <Select>
              <option>All statuses</option>
              <option>Active</option>
              <option>Paused</option>
            </Select>
          </div>
        </div>
        <div className="agent-table">
          <div className="agent-row agent-head">
            <span>Agent</span>
            <span>Trigger</span>
            <span>Status</span>
            <span>Executions (24h)</span>
            <span>Success rate</span>
            <span>Controls</span>
          </div>
          {shown.map((a, i) => {
            const status = states[a[0]] || a[3]
            return (
              <div className="agent-row" key={a[0]} onClick={() => setAgent(a)}>
                <div>
                  <span className="agent-icon">
                    <Bot />
                  </span>
                  <span>
                    <strong>{a[0]}</strong>
                    <small>{a[1]}</small>
                  </span>
                </div>
                <span>{a[2]}</span>
                <Badge tone={status === "Active" ? "green" : "amber"}>
                  {status}
                </Badge>
                <span>
                  <strong>{(4820 - i * 217).toLocaleString("en-IN")}</strong>
                </span>
                <span>{(99.8 - i * 0.08).toFixed(1)}%</span>
                <span>
                  <Button
                    variant="ghost"
                    aria-label={`${
                      status === "Active" ? "Pause" : "Start"
                    } ${a[0]}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      setStates({
                        ...states,
                        [a[0]]: status === "Active" ? "Paused" : "Active",
                      })
                    }}
                  >
                    {status === "Active" ? <Pause /> : <Play />}
                  </Button>
                  <Button variant="ghost">
                    <MoreHorizontal />
                  </Button>
                </span>
              </div>
            )
          })}
        </div>
      </Card>
      <Modal
        open={!!agent}
        onClose={() => setAgent(null)}
        title={agent?.[0] || ""}
        footer={<Button onClick={() => setAgent(null)}>Done</Button>}
      >
        {agent && (
          <div className="agent-detail">
            <div className="agent-detail-icon">
              <Bot />
            </div>
            <p>{agent[1]}</p>
            <dl>
              <div>
                <dt>Trigger</dt>
                <dd>{agent[2]}</dd>
              </div>
              <div>
                <dt>Approval policy</dt>
                <dd>{agent[4]}</dd>
              </div>
              <div>
                <dt>Last execution</dt>
                <dd>No execution telemetry recorded</dd>
              </div>
            </dl>
            <h3>Recent execution health</h3>
            <div className="execution-health">
              <CheckCircle2 />
              <span>
                <strong>No execution telemetry</strong>
                <small>Execution history is not recorded for this agent</small>
              </span>
            </div>
          </div>
        )}
      </Modal>
    </>
  )
}

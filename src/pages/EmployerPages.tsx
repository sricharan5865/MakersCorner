import { parseQuotedAmount, salaryLabel, type PayPeriod } from "../../server/src/lib/jobCompensation"
import { useEffect, useMemo, useRef, useState } from "react"
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router"
import { usePortalResource } from "../context/portalResources"
import { apiClient, fetchWithTimeout } from "../lib/apiClient"
import { matchesSearchQuery } from "../lib/searchTerms"
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts"
import {
  ArrowLeft,
  ArrowRight,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  FileText,
  Flame,
  GraduationCap,
  GripVertical,
  Inbox,
  ListFilter,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Upload,
  UserCheck,
  Users,
  WandSparkles,
  X,
  Zap,
} from "lucide-react"
import { useAuth } from "../context/AuthContext"
import { useAppState, type ManagedCandidate } from "../context/AppStateContext"
import { getToken } from "../lib/authToken"
import { ApplicationCheckIn } from "../components/ApplicationCheckIn"
import { ApplicationAnswers } from "../components/ApplicationAnswers"
import { ResumeSplitViewer } from "../components/ResumeSplitViewer"
import { DashboardSkeleton } from "../components/MotionPrimitives"
import {
  useInterviewCalendar,
  type InterviewEvent,
} from "../context/InterviewCalendarContext"
import { SharedCalendarView } from "../components/calendar/SharedCalendarView"
import { AvailableSlotsPanel } from "../components/interviews/AvailableSlotsPanel"
import { InterviewFeedbackModal } from "../components/interviews/InterviewFeedbackModal"
import { ScheduleInterviewModal } from "../components/interviews/ScheduleInterviewModal"
import {
  AlgorithmBreakdownCard,
  type ScoreBreakdownData,
} from "../components/AlgorithmBreakdownCard"
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Progress,
  Select,
} from "../components/ui"

function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string
  title: string
  description: string
  actions?: React.ReactNode
}) {
  return (
    <div className="page-header">
      <div>
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {actions && <div className="header-actions">{actions}</div>}
    </div>
  )
}

const employerHomeImage =
  "https://images.unsplash.com/photo-1519074002996-a69e7ac46a42?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&q=80&w=800"

export function EmployerDashboard() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [summary, setSummary] = useState<{
    openJobs: number; candidateCount: number; applicationCount: number; interviewCount: number
    shortlisted: number; hires: number
    jobs: { title: string; applicants: number }[]
    recentCandidates: { id: string; name: string; role: string; stage: string; match: number | null }[]
    recentActivity?: {
      id: string
      candidateId: string
      applicationId: string
      name: string
      jobTitle: string
      fromStage: string | null
      toStage: string
      actorName: string | null
      note: string
      timestamp: string
    }[]
  } | null>(null)
  const [error, setError] = useState("")
  const [todayCounts, setTodayCounts] = useState<{
    pendingOffers: number
    pendingApprovals: number
    overdueFeedback: number
    unreviewedApplications: number
  } | null>(null)
  usePortalResource("dashboard", !!user, async signal => {
    const res = await apiClient<NonNullable<typeof summary>>("/api/employer/dashboard", { signal })
    if (signal.aborted) return false
    setError(res.error ?? "")
    if (!res.data) return false
    setSummary(res.data)
    return true
  })
  useEffect(() => {
    if (!user || user.role === "INTERVIEWER") return
    const controller = new AbortController()
    const token = getToken()
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
    void (async () => {
      try {
        const res = await fetchWithTimeout("/api/set5/today", {
          credentials: "include",
          headers,
          signal: controller.signal,
        })
        if (controller.signal.aborted) return
        if (!res.ok) {
          console.warn(`GET /api/set5/today returned ${res.status}`)
          return
        }
        const payload = (await res.json()) as {
          counts?: {
            pendingOffers?: number
            pendingApprovals?: number
            overdueFeedback?: number
            unreviewedApplications?: number
          }
        }
        if (controller.signal.aborted || !payload?.counts) return
        const { pendingOffers, pendingApprovals, overdueFeedback, unreviewedApplications } = payload.counts
        if (
          typeof pendingOffers === "number" &&
          typeof pendingApprovals === "number" &&
          typeof overdueFeedback === "number" &&
          typeof unreviewedApplications === "number"
        ) {
          setTodayCounts({
            pendingOffers,
            pendingApprovals,
            overdueFeedback,
            unreviewedApplications,
          })
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          console.warn("Failed to load Today View summary:", err)
        }
      }
    })()
    return () => controller.abort()
  }, [user])
  if (!summary) return error ? <p role="status">{error}</p> : <DashboardSkeleton />
  const { openJobs, recentCandidates, shortlisted, hires, jobs: jobsList } = summary

  const orgName = user?.organizationName?.trim() || "Your workspace"
  const displayName = user?.fullName?.trim() || "Recruiter"
  const firstName = displayName.split(/\s+/)[0]
  const orgInitials =
    orgName
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "TN"
  const roleLabel =
    user?.role === "HIRING_MANAGER"
      ? "Hiring Manager"
      : user?.role === "INTERVIEWER"
        ? "Interviewer"
        : user?.role === "COMPANY_ADMIN"
          ? "Company Admin"
          : user?.role === "SUPER_ADMIN"
            ? "Platform Admin"
            : "Recruiter"

  const recentProfiles = recentCandidates.slice(0, 3)
  const quickLinks: [string, string, typeof BriefcaseBusiness, string][] = [
    ["Open jobs", String(openJobs), BriefcaseBusiness, "/employer/jobs"],
    ["Candidates", String(summary.candidateCount), Users, "/employer/candidates"],
    ["Applications", String(summary.applicationCount), UserCheck, "/employer/pipeline"],
    ["Interviews", String(summary.interviewCount), CalendarDays, "/employer/interviews"],
  ]
  const activityVerbForStage = (stage: string) => {
    const s = stage.toLowerCase()
    if (s.includes("shortlist")) return "was shortlisted for"
    if (s.includes("interview")) return "has an interview for"
    if (s.includes("assess")) return "moved to assessment for"
    if (s.includes("offer")) return "received an offer for"
    if (s.includes("hire") || s.includes("join")) return "was hired for"
    if (s.includes("reject")) return "was reviewed for"
    return "applied to"
  }
  const hour = new Date().getHours()
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"

  return (
    <div className="home-simple">
      <aside className="home-left">
        <Card className="home-profile">
          <div className="home-avatar-ring" style={{ "--p": 0 } as React.CSSProperties}>
            <span>{orgInitials}</span>
          </div>
          <small className="home-ring-label">Workspace</small>
          <h2>{orgName}</h2>
          <p>
            {displayName} · {roleLabel}
          </p>
          <p className="home-muted">{user?.email ?? ""}</p>
          <Button
            className="home-pill-btn"
            onClick={() => navigate("/employer/jobs/new")}
          >
            <Plus size={16} /> Post a job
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
          onClick={() => navigate("/employer/pipeline")}
        >
          <h2>
            {greeting}, <span>{firstName}</span>
          </h2>
          <p>Here is your hiring at a glance this month.</p>
          <div className="home-hero-chips">
            {[
              [String(summary.applicationCount), "applicants"],
              [String(shortlisted), "shortlisted"],
              [String(summary.interviewCount), "interviews"],
              [String(hires), "hires"],
            ].map(([value, label]) => (
              <span key={label}>
                <strong>{value}</strong>
                <small>{label}</small>
              </span>
            ))}
          </div>
        </button>

        {todayCounts && (() => {
          const totalNeedsDecision =
            todayCounts.pendingOffers +
            todayCounts.pendingApprovals +
            todayCounts.overdueFeedback +
            todayCounts.unreviewedApplications
          const items: { label: string; count: number; to: string; tone: "amber" | "green" | "blue" | "neutral" }[] = [
            { label: "Pending offers", count: todayCounts.pendingOffers, to: "/employer/offers", tone: todayCounts.pendingOffers > 0 ? "amber" : "neutral" },
            { label: "Approvals", count: todayCounts.pendingApprovals, to: "/employer/agents", tone: todayCounts.pendingApprovals > 0 ? "amber" : "neutral" },
            { label: "Overdue feedback", count: todayCounts.overdueFeedback, to: "/employer/interviews", tone: todayCounts.overdueFeedback > 0 ? "amber" : "neutral" },
            { label: "Unreviewed", count: todayCounts.unreviewedApplications, to: "/employer/jobs", tone: todayCounts.unreviewedApplications > 0 ? "blue" : "neutral" },
          ]
          return (
            <Card className="p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <span className="text-sm font-semibold">Needs Decision / Today View</span>
                <Badge tone={totalNeedsDecision > 0 ? "amber" : "green"}>
                  {totalNeedsDecision > 0 ? `${totalNeedsDecision} open` : "All clear"}
                </Badge>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {items.map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    onClick={() => navigate(item.to)}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-left text-xs hover:bg-[var(--surface-hover,rgba(99,102,241,0.06))] transition-colors"
                  >
                    <span className="text-[var(--muted)] truncate">{item.label}</span>
                    <Badge tone={item.tone}>{item.count}</Badge>
                  </button>
                ))}
              </div>
            </Card>
          )
        })()}

        <Card className="home-feature">
          <span className="home-tag">Recently updated</span>
          <div className="home-feature-copy">
            <h3>
              {recentProfiles.length === 0
                ? "No recently updated profiles yet"
                : `${recentProfiles.length} recently updated ${recentProfiles.length === 1 ? "profile" : "profiles"} ready for review`}
            </h3>
            <ul>
              {recentProfiles.map((c) => (
                <li key={c.id}>
                  <Avatar name={c.name} size="sm" />
                  {c.name} · {c.role}
                  {typeof c.match === "number" ? (
                    <Badge tone={c.match >= 70 ? "green" : c.match >= 40 ? "blue" : "neutral"}>
                      {c.match}%
                    </Badge>
                  ) : (
                    <Badge tone="neutral">Unscored</Badge>
                  )}
                </li>
              ))}
            </ul>
            <Button
              className="home-pill-btn lg"
              onClick={() => navigate("/employer/matching")}
            >
              Review matching
            </Button>
          </div>
          <img
            src={employerHomeImage}
            alt="Hiring team discussing candidates"
            width={210}
            height={190}
            loading="lazy"
            decoding="async"
          />
        </Card>

        <Card className="home-section">
          <div className="home-section-head">
            <div>
              <h3>Hiring performance</h3>
              <p>Applicants by open requisition</p>
            </div>
            <button
              type="button"
              className="home-link"
              onClick={() => navigate("/employer/analytics")}
            >
              View analytics
            </button>
          </div>
          <div className="chart-wrap home-chart">
            {jobsList.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-slate-400">
                Publish a job requisition to track applicant velocity.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={jobsList.slice(0, 6).map((j) => ({
                    name: j.title.split(" ").slice(0, 2).join(" "),
                    applicants: j.applicants,
                  }))}
                >
                  <defs>
                    <linearGradient id="applicants" x1="0" x2="0" y1="0" y2="1">
                      <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.18} />
                      <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="var(--border)" />
                  <XAxis dataKey="name" axisLine={false} tickLine={false} />
                  <YAxis axisLine={false} tickLine={false} width={36} />
                  <Tooltip />
                  <Area
                    dataKey="applicants"
                    stroke="var(--primary)"
                    fill="url(#applicants)"
                    strokeWidth={2}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </section>

      <aside className="home-right">
        <Card className="home-side-card">
          <div className="home-section-head">
            <h3>Recent activity</h3>
            <button
              type="button"
              className="home-link"
              onClick={() => navigate("/employer/candidates")}
            >
              All
            </button>
          </div>
          {summary.recentActivity && summary.recentActivity.length > 0 ? (
            summary.recentActivity.map((event) => {
              const formattedDate = (() => {
                const parsed = new Date(event.timestamp)
                return Number.isNaN(parsed.getTime())
                  ? ""
                  : parsed.toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
              })()
              const moveLabel = event.fromStage
                ? `moved from ${event.fromStage} to ${event.toStage}`
                : `${activityVerbForStage(event.toStage)}`
              return (
                <button
                  type="button"
                  className="home-activity-row"
                  key={event.id}
                  onClick={() =>
                    navigate(
                      `/employer/candidates/${event.candidateId}${event.applicationId ? `?applicationId=${encodeURIComponent(event.applicationId)}` : ""}`,
                    )
                  }
                >
                  <Avatar name={event.name} size="sm" />
                  <span>
                    <strong>{event.name}</strong> {moveLabel} · {event.jobTitle}
                    <small>
                      {[
                        event.toStage,
                        event.actorName ? `by ${event.actorName}` : "",
                        formattedDate,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                </button>
              )
            })
          ) : recentCandidates.length === 0 ? (
            <p className="home-muted">No candidate activity yet.</p>
          ) : (
            recentCandidates.map((c) => (
              <button
                type="button"
                className="home-activity-row"
                key={c.id}
                onClick={() => navigate(`/employer/candidates/${c.id}`)}
              >
                <Avatar name={c.name} size="sm" />
                <span>
                  <strong>{c.name}</strong> {activityVerbForStage(c.stage)} {c.role}
                  <small>{c.stage}</small>
                </span>
              </button>
            ))
          )}
        </Card>
        <Card className="home-side-card">
          <span className="eyebrow">Suggestion</span>
          <h3>
            {openJobs === 0
              ? "No active job requisitions yet"
              : `${openJobs} active ${openJobs === 1 ? "role" : "roles"} open`}
          </h3>
          <p>
            {openJobs === 0
              ? "Create your first job posting to start receiving AI-matched candidates."
              : "Review pipeline progress or adjust location filters to widen candidate reach."}
          </p>
          <button
            type="button"
            className="home-link"
            onClick={() => navigate(openJobs === 0 ? "/employer/jobs/new" : "/employer/jobs")}
          >
            {openJobs === 0 ? "Post a job" : "Review roles"}
          </button>
        </Card>
      </aside>
    </div>
  )
}

export function JobsPage() {
  const { user } = useAuth()
  const { jobsList, applicationsList, updateApplicationStage } = useAppState("jobs", "applications")
  const [query, setQuery] = useState("")
  const [toast, setToast] = useState("")
  const navigate = useNavigate()

  // View Mode: "Manage Jobs" vs "Candidate Responses"
  const [mainView, setMainView] = useState<"jobs" | "responses">("jobs")

  // Manage Jobs filters
  const [jobStatusTab, setJobStatusTab] = useState<"all" | "active" | "drafts" | "closed" | "expired">("active")
  const [categoryFilter, setCategoryFilter] = useState("All Categories")
  const [postedByFilter, setPostedByFilter] = useState("All Recruiters")
  const [showCount, setShowCount] = useState("60")
  const [jobPage, setJobPage] = useState(1)
  const [sortByDate, setSortByDate] = useState("Posted/sent date")

  // Candidate Response Management filters
  const [responseJobId, setResponseJobId] = useState<string | null>(null)
  const [responseSearch, setResponseSearch] = useState("")
  const [responseTab, setResponseTab] = useState<"all" | "shortlisted" | "maybe" | "rejected">("all")
  const [responseFilter, setResponseFilter] = useState<"all" | "new" | "action_pending">("all")
  const [selectedResponseIds, setSelectedResponseIds] = useState<string[]>([])
  const [contactCandidateModal, setContactCandidateModal] = useState<{
    id: string
    jobId?: string
    candidateId: string
    candidateName: string
    jobTitle: string
    appliedDate: string
    exp: string
    ctc: string
    status: string
    viewStatus: string
    match: number
    notice: string
    resume: string
    location: string
  } | null>(null)
  const [contactChannel, setContactChannel] = useState<"whatsapp" | "email">("whatsapp")
  const [contactMessageText, setContactMessageText] = useState("")
  const [contactSending, setContactSending] = useState(false)
  const [bulkNviteSending, setBulkNviteSending] = useState(false)
  // MC-053: Preview permitted and blocked moves before applying a batch stage update.
  const [bulkPreview, setBulkPreview] = useState<{
    targetStage: string
    applying: boolean
    items: Array<{
      id: string
      name: string
      currentStage: string
      allowed: boolean
      reason?: string
    }>
  } | null>(null)

  // MC-047: Preview job as anonymous visitor vs signed-in candidate
  const [previewJob, setPreviewJob] = useState<{
    id: string
    title: string
    location: string
    salary: string
    department: string
    category: string
  } | null>(null)
  const [previewAudience, setPreviewAudience] = useState<"anonymous" | "candidate">("anonymous")

  // MC-048: Local-only duplicate job consolidation redirects with attribution preserved
  const JOB_REDIRECTS_KEY = "mc_job_redirects_v1"
  const [jobRedirects, setJobRedirects] = useState<
    Array<{
      duplicateId: string
      duplicateTitle: string
      survivingId: string
      survivingTitle: string
      mergedAt: string
      mergedBy: string
    }>
  >(() => {
    try {
      const raw = localStorage.getItem("mc_job_redirects_v1")
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })
  const [consolidateOpen, setConsolidateOpen] = useState(false)
  const [dupJobId, setDupJobId] = useState("")
  const [survivingJobId, setSurvivingJobId] = useState("")

  const handleConsolidateJobs = () => {
    if (!dupJobId || !survivingJobId || dupJobId === survivingJobId) return
    const dupJob = allJobsList.find((j) => j.id === dupJobId)
    const survJob = allJobsList.find((j) => j.id === survivingJobId)
    if (!dupJob || !survJob) return
    const next = [
      {
        duplicateId: dupJob.id,
        duplicateTitle: dupJob.title,
        survivingId: survJob.id,
        survivingTitle: survJob.title,
        mergedAt: new Date().toISOString(),
        mergedBy: user?.fullName || user?.email || "Recruiter",
      },
      ...jobRedirects.filter((r) => r.duplicateId !== dupJob.id),
    ]
    setJobRedirects(next)
    try {
      localStorage.setItem(JOB_REDIRECTS_KEY, JSON.stringify(next))
    } catch {
      // ignore storage quota
    }
    setConsolidateOpen(false)
    setDupJobId("")
    setSurvivingJobId("")
    setToast(`Consolidated "${dupJob.title}" → "${survJob.title}" (local redirect saved with attribution).`)
  }

  const removeJobRedirect = (duplicateId: string) => {
    const next = jobRedirects.filter((r) => r.duplicateId !== duplicateId)
    setJobRedirects(next)
    try {
      localStorage.setItem(JOB_REDIRECTS_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
  }

  const allJobsList = jobsList.map((j) => ({
    id: j.id,
    title: j.title,
    department: j.department,
    location: j.location,
    applicants: j.applicants,
    shortlisted: j.shortlisted,
    status: j.status as string,
    category:
      j.type === "hot"
        ? "Hot Vacancy"
        : j.type === "smb"
          ? "SMB Job"
          : j.type === "internship"
            ? "Internship"
            : "Hot Vacancy",
    postedBy: j.createdById
      ? j.createdById === user?.id
        ? "Me"
        : "Team"
      : j.hiringManager &&
          user?.fullName &&
          j.hiringManager.trim().toLowerCase() === user.fullName.trim().toLowerCase()
        ? "Me"
        : "Team",
    age: j.age,
    salary: j.salary,
    skills: j.skills || [],
  }))

  // Each response represents a job application, including multiple roles for one candidate.
  const candidateResponses = useMemo(() => applicationsList
    .filter((app) => Boolean(app.candidateId))
    .map((app) => ({
      id: app.id,
      jobId: app.jobId,
      candidateId: app.candidateId!,
      candidateName: app.candidateName || "Candidate",
      jobTitle: app.jobTitle,
      appliedDate: app.appliedDate || "Recent",
      exp: app.candidateExperience || "",
      ctc: `${app.candidateCurrentCtc || "—"} → ${app.candidateExpectedCtc || "—"}`,
      status: app.stage === "Offer" ? "Offer Released" : app.stage,
      viewStatus: app.stage === "Applied" ? "New" : ["Under review", "Assessment", "Interview"].includes(app.stage) ? "Action pending" : "Active",
      match: app.matchScore ?? 0,
      notice: app.candidateNotice || "",
      resume: app.resumeUsed || "No resume attached",
      location: app.candidateCity || "",
    })), [applicationsList])

  // Filtered jobs
  const filteredJobs = allJobsList
    .filter((job) => {
      if (query && !matchesSearchQuery(query, [job.title, job.department, job.location, job.category, ...job.skills])) {
        return false
      }
      if (jobStatusTab === "active" && job.status !== "Active") return false
      if (jobStatusTab === "drafts" && job.status !== "Draft") return false
      if (jobStatusTab === "closed" && job.status !== "Closed") return false
      if (jobStatusTab === "expired" && job.status !== "Expired") return false
      if (categoryFilter !== "All Categories" && job.category !== categoryFilter) return false
      if (postedByFilter === "Me" && job.postedBy !== "Me") return false
      return true
    })
    .sort((a, b) => {
      if (sortByDate === "Applicant count") return b.applicants - a.applicants
      if (sortByDate === "Job Title") return a.title.localeCompare(b.title)
      return 0
    })
  const jobPageSize = Math.max(1, Number(showCount) || 60)
  const totalJobPages = Math.max(1, Math.ceil(filteredJobs.length / jobPageSize))
  const safeJobPage = Math.min(jobPage, totalJobPages)
  const shownJobs = filteredJobs.slice((safeJobPage - 1) * jobPageSize, safeJobPage * jobPageSize)
  const responseJobTitle = responseJobId
    ? allJobsList.find((j) => j.id === responseJobId)?.title ?? null
    : null

  // Filtered responses
  const shownResponses = candidateResponses.filter((resp) => {
    if (responseJobId && resp.jobId !== responseJobId) return false
    const activeRespQuery = responseSearch.trim() || query
    if (activeRespQuery && !matchesSearchQuery(activeRespQuery, [resp.candidateName, resp.jobTitle, resp.location, resp.status])) {
      return false
    }
    if (responseTab === "shortlisted" && resp.status !== "Shortlisted") return false
    if (responseTab === "maybe" && resp.status !== "Under review" && resp.status !== "Assessment") return false
    if (responseTab === "rejected" && resp.status !== "Rejected") return false
    if (responseFilter === "new" && resp.viewStatus !== "New") return false
    if (responseFilter === "action_pending" && resp.viewStatus !== "Action pending") return false
    return true
  })

  const updateCandidateStatus = async (respId: string, newStatus: string) => {
    if (await updateApplicationStage(respId, newStatus)) setToast(`Updated application status to: ${newStatus}`)
  }

  const toggleSelectResponse = (id: string) => {
    setSelectedResponseIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  useEffect(() => {
    setSelectedResponseIds([])
  }, [responseJobId, responseTab, responseFilter, responseSearch, query])

  const handleBulkStatus = (bulkStatus: string) => {
    const visibleMap = new Map(shownResponses.map((r) => [r.id, r]))
    const targets = selectedResponseIds
      .map((id) => visibleMap.get(id))
      .filter((r): r is (typeof shownResponses)[number] => Boolean(r))
    if (targets.length === 0) return

    const items = targets.map((resp) => {
      const current = String(resp.status || "Applied")
      const currentLower = current.toLowerCase()
      const targetLower = bulkStatus.toLowerCase()
      if (currentLower === targetLower) {
        return {
          id: resp.id,
          name: resp.candidateName,
          currentStage: current,
          allowed: false,
          reason: `Already in "${bulkStatus}".`,
        }
      }
      if (currentLower === "hired" || currentLower === "joined") {
        return {
          id: resp.id,
          name: resp.candidateName,
          currentStage: current,
          allowed: false,
          reason: `Cannot batch-move from "${current}". Update individually with review.`,
        }
      }
      if ((currentLower === "rejected" || currentLower === "withdrawn") && targetLower === "shortlisted") {
        return {
          id: resp.id,
          name: resp.candidateName,
          currentStage: current,
          allowed: false,
          reason: `Reopening from "${current}" requires an individual reopen reason.`,
        }
      }
      return {
        id: resp.id,
        name: resp.candidateName,
        currentStage: current,
        allowed: true,
      }
    })

    setBulkPreview({ targetStage: bulkStatus, applying: false, items })
  }

  const confirmBulkStatus = async () => {
    if (!bulkPreview || bulkPreview.applying) return
    const permitted = bulkPreview.items.filter((i) => i.allowed)
    const blockedCount = bulkPreview.items.length - permitted.length
    if (permitted.length === 0) {
      setBulkPreview(null)
      return
    }
    setBulkPreview((prev) => (prev ? { ...prev, applying: true } : null))
    const results = await Promise.all(
      permitted.map((item) => updateApplicationStage(item.id, bulkPreview.targetStage)),
    )
    const succeeded = results.filter(Boolean).length
    const failed = permitted.length - succeeded
    const parts = [`Moved ${succeeded} to "${bulkPreview.targetStage}"`]
    if (blockedCount > 0) parts.push(`${blockedCount} blocked`)
    if (failed > 0) parts.push(`${failed} failed`)
    setToast(parts.join(" · "))
    setBulkPreview(null)
    setSelectedResponseIds([])
  }

  const handleBulkNvite = async () => {
    if (selectedResponseIds.length === 0 || bulkNviteSending) return
    const targets = shownResponses.filter(
      (r) => selectedResponseIds.includes(r.id) && !r.id.startsWith("app-"),
    )
    if (targets.length === 0) {
      setToast("Select saved server candidates to dispatch NVites.")
      return
    }
    setBulkNviteSending(true)
    const token = getToken()
    let sent = 0
    for (const target of targets) {
      try {
        const res = await fetch("/api/messages/nvite", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            candidateId: target.candidateId,
            subject: `NVite: ${target.jobTitle} at ${user?.organizationName || "our team"}`,
            body: `Hi ${target.candidateName}, we reviewed your profile for ${target.jobTitle} and would like to invite you to the next step.`,
            channel: "ALL",
            requestType: "NVITE",
          }),
          signal: AbortSignal.timeout(20000),
        })
        if (res.ok) sent += 1
      } catch (err) {
        console.warn("Failed to send bulk NVite:", target.candidateId, err)
      }
    }
    setBulkNviteSending(false)
    setSelectedResponseIds([])
    setToast(`Sent ${sent} of ${targets.length} candidate invitation(s).`)
  }

  const openContactModal = (resp: (typeof candidateResponses)[number]) => {
    setContactCandidateModal(resp)
    setContactMessageText(
      `Hi ${resp.candidateName}, thanks for applying for the ${resp.jobTitle} position at ${user?.organizationName || "our team"}. We are impressed by your background (${resp.exp} exp) and would love to schedule a preliminary discussion.`,
    )
  }

  const handleSendContactMessage = async () => {
    if (!contactCandidateModal || contactSending) return
    const body = contactMessageText.trim()
    if (!body) return
    if (String(contactCandidateModal.id).startsWith("app-")) {
      setToast("Cannot message unsaved local candidate.")
      return
    }
    setContactSending(true)
    try {
      const token = getToken()
      const res = await fetch("/api/messages/nvite", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          candidateId: contactCandidateModal.candidateId,
          subject: `Update regarding ${contactCandidateModal.jobTitle}`,
          body,
          channel: contactChannel === "whatsapp" ? "WHATSAPP" : "EMAIL",
          requestType: "SHORTLIST_RESPONSE",
        }),
        signal: AbortSignal.timeout(20000),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        setToast(payload.error || "Unable to send message")
        return
      }
      const cName = contactCandidateModal.candidateName
      setContactCandidateModal(null)
      setToast(`Response sent to ${cName} (In-App + ${contactChannel.toUpperCase()}).`)
    } catch {
      setToast("Network error while sending message")
    } finally {
      setContactSending(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Recruitment Operating System"
        title="Jobs & Applicants"
        description="Manage open job requisitions, review inbound applicants, and send candidate invitations."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {allJobsList.length >= 2 && (
              <Button
                variant="secondary"
                className="text-xs"
                onClick={() => {
                  setDupJobId(allJobsList[1]?.id || "")
                  setSurvivingJobId(allJobsList[0]?.id || "")
                  setConsolidateOpen(true)
                }}
              >
                Consolidate duplicates
              </Button>
            )}
            <Button
              variant="secondary"
              className="text-xs"
              onClick={() => navigate("/employer/jobs/new?type=hot")}
            >
              <Flame size={14} className="text-rose-500" /> Post Hot Vacancy
            </Button>
            <Button
              className="text-xs bg-blue-600 hover:bg-blue-700 text-white"
              onClick={() => navigate("/employer/jobs/new")}
            >
              <Plus size={15} /> Create Job
            </Button>
          </div>
        }
      />

      {/* TOP VIEW MODE TOGGLE */}
      <div className="flex items-center justify-between border-b border-gray-200 mb-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => setMainView("jobs")}
            className={`px-4 py-2.5 text-sm font-bold border-b-2 transition flex items-center gap-2 cursor-pointer ${
              mainView === "jobs"
                ? "border-blue-600 text-blue-700"
                : "border-transparent text-gray-500 hover:text-gray-900"
            }`}
          >
            <BriefcaseBusiness size={16} /> Manage Jobs ({allJobsList.length})
          </button>
          <button
            type="button"
            onClick={() => setMainView("responses")}
            className={`px-4 py-2.5 text-sm font-bold border-b-2 transition flex items-center gap-2 cursor-pointer ${
              mainView === "responses"
                ? "border-blue-600 text-blue-700"
                : "border-transparent text-gray-500 hover:text-gray-900"
            }`}
          >
            <Inbox size={16} /> Candidate Responses Management ({candidateResponses.length})
            <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block" />
          </button>
        </div>

        <div className="text-xs text-gray-500">
          Auto-synced with Resdex & NVite Outreach
        </div>
      </div>

      {mainView === "jobs" ? (
        /* 9. MANAGE JOBS VIEW */
        <Card className="table-card">
          {jobRedirects.length > 0 && (
            <div className="mx-4 mt-4 rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-xs text-indigo-950 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <strong>Consolidated public job links (local-only redirect map)</strong>
                <span className="text-[11px] opacity-80">Attribution preserved via ?ref=merged-…</span>
              </div>
              {jobRedirects.map((rec) => (
                <div key={rec.duplicateId} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/80 border border-indigo-100 px-2.5 py-1.5">
                  <div className="min-w-0">
                    <span className="font-semibold">{rec.duplicateTitle}</span>{" "}
                    <span className="text-gray-500">(/jobs/{rec.duplicateId})</span>{" "}
                    → <span className="font-semibold text-indigo-900">{rec.survivingTitle}</span>{" "}
                    <span className="font-mono text-[10px] text-indigo-700">
                      (/jobs/{rec.survivingId}?ref=merged-{rec.duplicateId})
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeJobRedirect(rec.duplicateId)}
                    className="text-[11px] text-rose-600 hover:underline cursor-pointer shrink-0"
                  >
                    Remove
                  </button>
                </div>
              ))}
            </div>
          )}
          {/* TOOLBAR WITH ADVANCED FILTERS */}
          <div className="p-4 border-b border-gray-100 space-y-3">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="search-box flex-1 max-w-md">
                <Search size={15} />
                <Input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search job title, department, or location…"
                  className="text-xs"
                />
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                {/* Category Dropdown */}
                <label className="flex items-center gap-1.5 text-xs text-gray-600 font-medium">
                  <span>Category:</span>
                  <Select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="h-8 text-xs bg-white w-36"
                  >
                    <option>All Categories</option>
                    <option>Hot Vacancy</option>
                    <option>SMB Job</option>
                    <option>Internship</option>
                    <option>NVite</option>
                    <option>Private</option>
                  </Select>
                </label>

                {/* Job Posted By Dropdown */}
                <label className="flex items-center gap-1.5 text-xs text-gray-600 font-medium">
                  <span>Job Posted By:</span>
                  <Select
                    value={postedByFilter}
                    onChange={(e) => setPostedByFilter(e.target.value)}
                    className="h-8 text-xs bg-white w-32"
                  >
                    <option>All Recruiters</option>
                    <option>Me</option>
                    <option>Team</option>
                  </Select>
                </label>

                {/* Sort By Dropdown */}
                <label className="flex items-center gap-1.5 text-xs text-gray-600 font-medium">
                  <span>Sort by:</span>
                  <Select
                    value={sortByDate}
                    onChange={(e) => setSortByDate(e.target.value)}
                    className="h-8 text-xs bg-white w-38"
                  >
                    <option>Posted/sent date</option>
                    <option>Applicant count</option>
                    <option>Job Title</option>
                  </Select>
                </label>

                {/* Show Dropdown */}
                <label className="flex items-center gap-1.5 text-xs text-gray-600 font-medium">
                  <span>Show:</span>
                  <Select
                    value={showCount}
                    onChange={(e) => setShowCount(e.target.value)}
                    className="h-8 text-xs bg-white w-18"
                  >
                    <option>20</option>
                    <option>40</option>
                    <option>60</option>
                  </Select>
                </label>
              </div>
            </div>

            {/* JOB STATUS TABS */}
            <div className="flex items-center gap-1.5 pt-1 overflow-x-auto text-xs">
              {([
                { id: "all", label: "All Jobs", count: allJobsList.length },
                { id: "active", label: "Active Jobs", count: allJobsList.filter((j) => j.status === "Active").length, tone: "green" },
                { id: "drafts", label: "Drafts", count: allJobsList.filter((j) => j.status === "Draft").length },
                { id: "closed", label: "Closed Jobs", count: allJobsList.filter((j) => j.status === "Closed").length },
                { id: "expired", label: "Expired Jobs", count: allJobsList.filter((j) => j.status === "Expired").length },
              ] as Array<{ id: typeof jobStatusTab; label: string; count: number; tone?: "neutral" | "blue" | "green" | "amber" | "purple" | "red" }>).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setJobStatusTab(t.id)}
                  className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                    jobStatusTab === t.id
                      ? "bg-blue-50 text-blue-700 border border-blue-200"
                      : "bg-gray-50 text-gray-600 hover:bg-gray-100"
                  }`}
                >
                  <span>{t.label}</span>
                  <Badge tone={t.tone}>{t.count}</Badge>
                </button>
              ))}
            </div>
          </div>

          {/* JOBS DATA TABLE */}
          <div className="data-table jobs-table">
            <div className="table-row table-head-row">
              <span>Role & Category</span>
              <span>Applicants</span>
              <span>Shortlisted</span>
              <span>Status</span>
              <span>Posted By</span>
              <span>Published</span>
              <span>Actions</span>
            </div>
            {shownJobs.map((job) => (
              <div
                className="table-row hover:bg-blue-50/30 transition cursor-pointer"
                key={job.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  setResponseJobId(job.id)
                  setMainView("responses")
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault()
                    setResponseJobId(job.id)
                    setMainView("responses")
                  }
                }}
              >
                <div className="job-title-cell">
                  <span className="job-icon">
                    {job.category === "Hot Vacancy" ? (
                      <Flame size={18} className="text-rose-500" />
                    ) : job.category === "SMB Job" ? (
                      <Zap size={18} className="text-amber-500" />
                    ) : job.category === "Internship" ? (
                      <GraduationCap size={18} className="text-purple-500" />
                    ) : (
                      <BriefcaseBusiness size={18} />
                    )}
                  </span>
                  <span>
                    <strong>{job.title}</strong>
                    <small>
                      {job.department} · {job.location} · {job.salary}
                    </small>
                    <div className="flex items-center gap-1 mt-0.5">
                      <Badge
                        tone={
                          job.category === "Hot Vacancy"
                            ? "red"
                            : job.category === "SMB Job"
                            ? "amber"
                            : job.category === "Internship"
                            ? "purple"
                            : "blue"
                        }
                      >
                        {job.category}
                      </Badge>
                    </div>
                  </span>
                </div>
                <span>
                  <strong className="text-blue-700">{job.applicants}</strong> responses
                </span>
                <span>
                  <strong className="text-emerald-700">{job.shortlisted}</strong> vetted
                </span>
                <span>
                  <Badge
                    tone={
                      job.status === "Active"
                        ? "green"
                        : job.status === "Draft"
                        ? "purple"
                        : "neutral"
                    }
                  >
                    {job.status}
                  </Badge>
                </span>
                <span className="text-xs text-gray-600 font-medium">{job.postedBy}</span>
                <span>{job.age === "Today" || job.age === "Just now" ? job.age : `${job.age} ago`}</span>
                <div className="flex items-center gap-1.5" role="presentation" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  <Button
                    variant="secondary"
                    className="text-xs h-7 px-2"
                    onClick={() => {
                      setPreviewAudience("anonymous")
                      setPreviewJob(job)
                    }}
                  >
                    Preview
                  </Button>
                  <Button
                    variant="secondary"
                    className="text-xs h-7 px-2"
                    onClick={() => navigate(`/employer/jobs/new?edit=${encodeURIComponent(job.id)}`)}
                  >
                    Edit
                  </Button>
                  <Button
                    variant="secondary"
                    className="text-xs h-7 px-2"
                    onClick={() => {
                      setResponseJobId(job.id)
                      setMainView("responses")
                    }}
                  >
                    View Responses
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="table-footer">
            <span>
              Showing {shownJobs.length} of {filteredJobs.length} jobs (page {safeJobPage} of {totalJobPages})
            </span>
            <div className="flex items-center gap-1 text-xs">
              <Button
                variant="secondary"
                className="h-7"
                aria-label="Previous page"
                disabled={safeJobPage <= 1}
                onClick={() => setJobPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={14} />
              </Button>
              <Button variant="secondary" className="h-7" aria-current="page">
                {safeJobPage}
              </Button>
              <Button
                variant="secondary"
                className="h-7"
                aria-label="Next page"
                disabled={safeJobPage >= totalJobPages}
                onClick={() => setJobPage((p) => Math.min(totalJobPages, p + 1))}
              >
                <ChevronRight size={14} />
              </Button>
            </div>
          </div>
        </Card>
      ) : (
        /* 10. CANDIDATE RESPONSE MANAGEMENT VIEW */
        <Card className="p-4 space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-gray-100 pb-3">
            <div>
              <h3 className="font-extrabold text-gray-900 text-base">Candidate Response Management Inbox</h3>
              {responseJobTitle && (
                <div className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-blue-50 border border-blue-200 px-2.5 py-0.5 text-xs font-semibold text-blue-700">
                  <span>Job: {responseJobTitle}</span>
                  <button
                    type="button"
                    aria-label="Clear job filter"
                    onClick={() => setResponseJobId(null)}
                    className="hover:text-blue-900 cursor-pointer"
                  >
                    ×
                  </button>
                </div>
              )}
              <p className="text-xs text-gray-500">Screen, shortlist, and dispatch NVite follow-ups to inbound applicants.</p>
            </div>

            {/* BULK ACTIONS BAR */}
            {selectedResponseIds.length > 0 && (
              <div className="flex items-center gap-2 bg-blue-50 px-3 py-1.5 border border-blue-200 rounded-lg">
                <span className="text-xs font-bold text-blue-900">
                  {selectedResponseIds.length} selected
                </span>
                <Button
                  className="text-xs h-7 bg-emerald-600 hover:bg-emerald-700 text-white"
                  onClick={() => handleBulkStatus("Shortlisted")}
                >
                  <Check size={13} /> Shortlist
                </Button>
                <Button
                  className="text-xs h-7 bg-rose-600 hover:bg-rose-700 text-white"
                  onClick={() => handleBulkStatus("Rejected")}
                >
                  <X size={13} /> Reject
                </Button>
                <Button
                  variant="secondary"
                  className="text-xs h-7"
                  disabled={bulkNviteSending}
                  onClick={handleBulkNvite}
                >
                  <Send size={13} /> {bulkNviteSending ? "Sending…" : "Send NVite"}
                </Button>
              </div>
            )}
          </div>

          {/* RESPONSE TABS & FILTERS */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            {/* Response Tabs */}
            <div className="flex items-center gap-1.5 overflow-x-auto text-xs">
              {(() => {
                const jobScopedResponses = responseJobId
                  ? candidateResponses.filter((r) => r.jobId === responseJobId)
                  : candidateResponses
                return [
                  { id: "all", label: "All responses", count: jobScopedResponses.length },
                  { id: "shortlisted", label: "Shortlisted", count: jobScopedResponses.filter((r) => r.status === "Shortlisted").length, tone: "green" },
                  { id: "maybe", label: "Under review", count: jobScopedResponses.filter((r) => r.status === "Under review" || r.status === "Assessment").length, tone: "amber" },
                  { id: "rejected", label: "Rejected", count: jobScopedResponses.filter((r) => r.status === "Rejected").length, tone: "red" },
                ]
              })().map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setResponseTab(tab.id as typeof responseTab)}
                  className={`px-3 py-1.5 rounded-lg font-bold flex items-center gap-1.5 transition cursor-pointer ${
                    responseTab === tab.id
                      ? "bg-blue-600 text-white"
                      : "bg-gray-100 text-gray-700 hover:bg-gray-200"
                  }`}
                >
                  <span>{tab.label}</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${responseTab === tab.id ? "bg-white/20 text-white" : "bg-white text-gray-700"}`}>
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>

            {/* Response Sub-filters */}
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="w-52">
                <Input
                  value={responseSearch}
                  onChange={(e) => setResponseSearch(e.target.value)}
                  placeholder="Search responses..."
                  aria-label="Search candidate responses"
                  className="h-8 text-xs bg-white"
                />
              </div>
              <span className="text-gray-500 font-semibold">Response filter:</span>
              <Select
                value={responseFilter}
                onChange={(e) => setResponseFilter(e.target.value as typeof responseFilter)}
                className="h-8 text-xs bg-white w-36"
              >
                <option value="all">All</option>
                <option value="new">New responses</option>
                <option value="action_pending">Action pending</option>
              </Select>
            </div>
          </div>

          {/* RESPONSES LIST */}
          <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden bg-white">
            {shownResponses.map((resp) => (
              <div
                key={resp.id}
                className="p-4 hover:bg-gray-50/80 transition flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3">
                  <input
                    type="checkbox"
                    aria-label={`Select response from ${resp.candidateName}`}
                    checked={selectedResponseIds.includes(resp.id)}
                    onChange={() => toggleSelectResponse(resp.id)}
                    className="mt-1 rounded text-blue-600 accent-blue-600 cursor-pointer"
                  />
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <strong className="text-sm text-gray-900 font-bold">{resp.candidateName}</strong>
                      <Badge tone="purple">{resp.match}% Match</Badge>
                      <Badge tone={resp.viewStatus === "New" ? "green" : "neutral"}>
                        {resp.viewStatus}
                      </Badge>
                      <span className="text-xs text-gray-400">Applied {resp.appliedDate}</span>
                    </div>
                    <div className="text-xs text-gray-600 flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-gray-800">{resp.jobTitle}</span>
                      <span>·</span>
                      <span>{resp.exp} exp</span>
                      <span>·</span>
                      <span>CTC: {resp.ctc}</span>
                      <span>·</span>
                      <span>Notice: {resp.notice}</span>
                      <span>·</span>
                      <span>{resp.location}</span>
                    </div>
                    <div className="text-[11px] text-gray-500 font-mono">
                      📄 Attached: {resp.resume}
                    </div>
                  </div>
                </div>

                {/* ROW ACTIONS: CONTACT & STATUS DROPDOWN */}
                <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                  {/* Status Dropdown */}
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-gray-500 font-medium">Status:</span>
                    <Select
                      value={resp.status}
                      onChange={(e) => updateCandidateStatus(resp.id, e.target.value)}
                      className="h-8 text-xs bg-white font-medium w-40"
                    >
                      <option value="Applied">Applied</option>
                      <option value="Under review">Under review</option>
                      <option value="Shortlisted">Shortlisted</option>
                      <option value="Assessment">Assessment</option>
                      <option value="Interview">Interview</option>
                      <option value="Offer Released">Offer Released</option>
                      <option value="Hired">Hired</option>
                      <option value="Joined">Joined</option>
                      <option value="Rejected">Rejected</option>
                    </Select>
                  </div>

                  {/* Contact Button */}
                  <Button
                    className="h-8 text-xs bg-emerald-600 hover:bg-emerald-700 text-white"
                    onClick={() => openContactModal(resp)}
                  >
                    <MessageSquare size={13} /> Contact
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* MODAL: CONTACT CANDIDATE */}
      {contactCandidateModal && (
        <Modal
          open={Boolean(contactCandidateModal)}
          onClose={() => setContactCandidateModal(null)}
          title={`Contact Candidate · ${contactCandidateModal.candidateName}`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setContactCandidateModal(null)}>
                Cancel
              </Button>
              <Button disabled={contactSending || !contactMessageText.trim()} onClick={handleSendContactMessage}>
                <Send size={14} /> {contactSending ? "Sending…" : "Send Message"}
              </Button>
            </>
          }
        >
          <div className="space-y-4 text-xs text-gray-700">
            <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between">
              <div>
                <strong className="text-sm font-bold text-emerald-900 block">{contactCandidateModal.candidateName}</strong>
                <span className="text-gray-600">Applicant for {contactCandidateModal.jobTitle}</span>
              </div>
              <Badge tone="green">{contactCandidateModal.match}% Match</Badge>
            </div>

            <div>
              <span className="font-bold text-gray-800 block mb-1">Choose Outreach Channel</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setContactChannel("whatsapp")}
                  className={`px-3 py-2 rounded-lg border text-xs font-bold cursor-pointer flex-1 text-center ${
                    contactChannel === "whatsapp"
                      ? "bg-emerald-600 text-white border-emerald-600"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  💬 WhatsApp Business API
                </button>
                <button
                  type="button"
                  onClick={() => setContactChannel("email")}
                  className={`px-3 py-2 rounded-lg border text-xs font-bold cursor-pointer flex-1 text-center ${
                    contactChannel === "email"
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white text-gray-700 border-gray-200 hover:bg-gray-50"
                  }`}
                >
                  ✉️ Registered Email ID
                </button>
              </div>
            </div>

            <div>
              <span className="font-bold text-gray-800 block mb-1">Message Preview</span>
              <textarea
                aria-label="Message preview"
                value={contactMessageText}
                onChange={(e) => setContactMessageText(e.target.value)}
                className="w-full text-xs p-2.5 bg-gray-50 border border-gray-200 rounded-lg h-24 outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
          </div>
        </Modal>
      )}

      {/* MC-053: Batch Stage Move Preview Modal */}
      {bulkPreview && (
        <Modal
          open={Boolean(bulkPreview)}
          onClose={() => !bulkPreview.applying && setBulkPreview(null)}
          title={`Preview Batch Move · ${bulkPreview.targetStage}`}
        >
          <div className="space-y-4 text-xs">
            <div className="flex items-center gap-3">
              <Badge tone="green">
                {bulkPreview.items.filter((i) => i.allowed).length} permitted
              </Badge>
              <Badge tone={bulkPreview.items.some((i) => !i.allowed) ? "amber" : "neutral"}>
                {bulkPreview.items.filter((i) => !i.allowed).length} blocked
              </Badge>
            </div>

            {bulkPreview.items.some((i) => i.allowed) && (
              <div className="space-y-1.5">
                <strong className="text-emerald-800 block">Permitted moves</strong>
                <ul className="space-y-1 max-h-40 overflow-y-auto rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5">
                  {bulkPreview.items
                    .filter((i) => i.allowed)
                    .map((item) => (
                      <li key={item.id} className="flex items-center justify-between gap-2 text-slate-800">
                        <span className="font-semibold truncate">{item.name}</span>
                        <span className="text-slate-600 shrink-0">
                          {item.currentStage} → {bulkPreview.targetStage}
                        </span>
                      </li>
                    ))}
                </ul>
              </div>
            )}

            {bulkPreview.items.some((i) => !i.allowed) && (
              <div className="space-y-1.5">
                <strong className="text-amber-800 block">Blocked moves (will be skipped)</strong>
                <ul className="space-y-1.5 max-h-40 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50/60 p-2.5">
                  {bulkPreview.items
                    .filter((i) => !i.allowed)
                    .map((item) => (
                      <li key={item.id} className="space-y-0.5 text-slate-800">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold truncate">{item.name}</span>
                          <span className="text-slate-500 shrink-0">{item.currentStage}</span>
                        </div>
                        <p className="text-amber-900">{item.reason}</p>
                      </li>
                    ))}
                </ul>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Button
                variant="ghost"
                disabled={bulkPreview.applying}
                onClick={() => setBulkPreview(null)}
              >
                Cancel
              </Button>
              <Button
                disabled={
                  bulkPreview.applying || bulkPreview.items.filter((i) => i.allowed).length === 0
                }
                onClick={confirmBulkStatus}
              >
                {bulkPreview.applying
                  ? "Applying…"
                  : `Apply ${bulkPreview.items.filter((i) => i.allowed).length} permitted move(s)`}
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* MC-047: Preview job as anonymous visitor vs signed-in candidate */}
      {previewJob && (
        <Modal
          open={Boolean(previewJob)}
          onClose={() => setPreviewJob(null)}
          title={`Job Preview · ${previewJob.title}`}
        >
          <div className="space-y-4 text-xs">
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPreviewAudience("anonymous")}
                className={`flex-1 rounded-lg border px-3 py-2 font-semibold cursor-pointer ${
                  previewAudience === "anonymous"
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-white text-gray-700 border-gray-200"
                }`}
              >
                Anonymous visitor
              </button>
              <button
                type="button"
                onClick={() => setPreviewAudience("candidate")}
                className={`flex-1 rounded-lg border px-3 py-2 font-semibold cursor-pointer ${
                  previewAudience === "candidate"
                    ? "bg-emerald-600 text-white border-emerald-600"
                    : "bg-white text-gray-700 border-gray-200"
                }`}
              >
                Signed-in candidate
              </button>
            </div>
            <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-2">
              <strong className="block text-sm text-gray-900">{previewJob.title}</strong>
              <p className="text-gray-600">
                {previewJob.department} · {previewJob.location} · {previewJob.salary}
              </p>
              <Badge tone="blue">{previewJob.category}</Badge>
              <div className="pt-3 border-t border-gray-200">
                {previewAudience === "anonymous" ? (
                  <div className="space-y-1.5">
                    <p className="text-gray-700">
                      Anonymous visitors must sign in before submitting an application.
                    </p>
                    <p className="font-mono text-[11px] bg-white border border-gray-200 rounded px-2 py-1 text-blue-800">
                      Application route: /login?next=/jobs/{previewJob.id}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <p className="text-gray-700">
                      Signed-in candidates go straight to the one-click apply flow with their saved resume.
                    </p>
                    <p className="font-mono text-[11px] bg-white border border-gray-200 rounded px-2 py-1 text-emerald-800">
                      Application route: /candidate/jobs/{previewJob.id}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {/* MC-048: Consolidate duplicate job postings (local-only redirect map) */}
      {consolidateOpen && (
        <Modal
          open={consolidateOpen}
          onClose={() => setConsolidateOpen(false)}
          title="Consolidate duplicate postings (local)"
          footer={
            <>
              <Button variant="secondary" onClick={() => setConsolidateOpen(false)}>
                Cancel
              </Button>
              <Button
                disabled={!dupJobId || !survivingJobId || dupJobId === survivingJobId}
                onClick={handleConsolidateJobs}
              >
                Save redirect link
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-xs">
            <p className="text-gray-600">
              Keep both public job links useful by redirecting the duplicate opening to the surviving one with attribution preserved.
            </p>
            <label className="block font-semibold text-gray-700">
              Duplicate posting (source link to redirect)
              <Select
                value={dupJobId}
                onChange={(e) => setDupJobId(e.target.value)}
                className="mt-1"
              >
                {allJobsList.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title} ({j.status} · {j.location})
                  </option>
                ))}
              </Select>
            </label>
            <label className="block font-semibold text-gray-700">
              Surviving opening (destination link)
              <Select
                value={survivingJobId}
                onChange={(e) => setSurvivingJobId(e.target.value)}
                className="mt-1"
              >
                {allJobsList.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title} ({j.status} · {j.location})
                  </option>
                ))}
              </Select>
            </label>
            {dupJobId && survivingJobId && dupJobId !== survivingJobId && (
              <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-2.5 font-mono text-[11px] text-indigo-900 space-y-1">
                <div>Source: /jobs/{dupJobId}</div>
                <div>Resolves to: /jobs/{survivingJobId}?ref=merged-{dupJobId}</div>
                <div>Surviving: /jobs/{survivingJobId}</div>
              </div>
            )}
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
              Stored locally in this browser because the backend job schema has no redirectTargetId column.
            </p>
          </div>
        </Modal>
      )}

      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>
            <X />
          </Button>
        </div>
      )}
    </>
  )
}

export function CreateJobPage() {
  const { user, token } = useAuth()
  const { addJob, jobsList, applicationsList } = useAppState("jobs", "applications")
  const [step, setStep] = useState(1)
  const [assistant, setAssistant] = useState(false)
  const [saved, setSaved] = useState(false)
  const [published, setPublished] = useState(false)
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const jobTypeParam = searchParams.get("type")
  const editJobId = searchParams.get("edit")
  const editingJob = editJobId ? jobsList.find((j) => j.id === editJobId) ?? null : null

  const [title, setTitle] = useState("")
  const [department, setDepartment] = useState("Engineering")
  const [employmentType, setEmploymentType] = useState(
    jobTypeParam === "internship" ? "Internship" : "Full-time",
  )
  const [workplaceType, setWorkplaceType] = useState("Hybrid")
  const [location, setLocation] = useState("Bengaluru, Karnataka")
  const [minSalary, setMinSalary] = useState("")
  const [maxSalary, setMaxSalary] = useState("")
  // Never guess the pay period from the amount.
  const [payPeriod, setPayPeriod] = useState<"" | PayPeriod>("")
  const [openings, setOpenings] = useState(1)
  const [description, setDescription] = useState("")
  const [requiredSkills, setRequiredSkills] = useState("")
  const [experienceRange, setExperienceRange] = useState(jobTypeParam === "internship" ? "0–1 years" : "2–4 years")
  const [screeningQ1, setScreeningQ1] = useState("")
  const [screeningQ2, setScreeningQ2] = useState("")
  const [autoShortlistThreshold, setAutoShortlistThreshold] = useState(80)
  const [preferredNoticePeriod, setPreferredNoticePeriod] = useState("30 days")
  const [applicationDeadline, setApplicationDeadline] = useState("")
  // MC-049: Optional deadline time (UTC) to catch cross-midnight local calendar mismatches
  const [applicationDeadlineTime, setApplicationDeadlineTime] = useState("23:59")
  const [targetJoiningDate, setTargetJoiningDate] = useState("")
  const [hiringManager, setHiringManager] = useState(user?.fullName || "")
  const [addingManager, setAddingManager] = useState(false)
  const [newManagerInput, setNewManagerInput] = useState("")

  // MC-043: Track baseline workplace/location when editing an existing job
  const loadedEditIdRef = useRef<string | null>(null)
  const [baselineLocation, setBaselineLocation] = useState("")
  const [baselineWorkplace, setBaselineWorkplace] = useState("")
  const [locationChangeConfirmed, setLocationChangeConfirmed] = useState(false)

  // MC-044: Acknowledgment toggle for remote vs mandatory office attendance contradiction
  const [remoteContradictionAck, setRemoteContradictionAck] = useState(false)

  // MC-045: Local-only version history for screening questions
  const SQ_VERSIONS_KEY = "mc_screening_q_versions_v1"
  type ScreeningVersion = {
    version: number
    questions: string[]
    savedAt: string
    savedBy: string
  }
  const sqVersionScope = editJobId || (title.trim() ? `title:${title.trim().toLowerCase()}` : "draft")
  const [sqVersionsByScope, setSqVersionsByScope] = useState<Record<string, ScreeningVersion[]>>(() => {
    try {
      const raw = localStorage.getItem("mc_screening_q_versions_v1")
      return raw ? JSON.parse(raw) : {}
    } catch {
      return {}
    }
  })

  // MC-047: Preview modal inside CreateJobPage
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewAudience, setPreviewAudience] = useState<"anonymous" | "candidate">("anonymous")

  // MC-050: Seasonal posting reuse with expired date/benefit reference checklist
  const [seasonalSourceJobId, setSeasonalSourceJobId] = useState("")
  const [seasonalChecks, setSeasonalChecks] = useState<
    Array<{ id: string; text: string; kind: "year" | "benefit"; status: "pending" | "resolved" | "kept" }>
  >([])

  useEffect(() => {
    if (!editingJob || loadedEditIdRef.current === editingJob.id) return
    loadedEditIdRef.current = editingJob.id
    setTitle(editingJob.title || "")
    setDepartment(editingJob.department || "Engineering")
    setEmploymentType(editingJob.employmentType || "Full-time")
    setWorkplaceType(editingJob.workMode || "Hybrid")
    setLocation(editingJob.location || "")
    setBaselineLocation(editingJob.location || "")
    setBaselineWorkplace(editingJob.workMode || "Hybrid")
    setDescription(editingJob.description || "")
    setPreferredNoticePeriod("")
    setAutoShortlistThreshold(editingJob.autoShortlistThreshold ?? 80)
    setRequiredSkills((editingJob.skills || []).join(", "))
    setExperienceRange(editingJob.experience || "")
    setMinSalary(editingJob.salaryMin ? String(editingJob.salaryMin) : "")
    setMaxSalary(editingJob.salaryMax ? String(editingJob.salaryMax) : "")
    setPayPeriod(editingJob.payPeriod ?? "")
    if (editingJob.openings) setOpenings(editingJob.openings)
    if (editingJob.hiringManager) setHiringManager(editingJob.hiringManager)
    if (Array.isArray(editingJob.screeningQuestions)) {
      if (editingJob.screeningQuestions[0]) setScreeningQ1(editingJob.screeningQuestions[0])
      if (editingJob.screeningQuestions[1]) setScreeningQ2(editingJob.screeningQuestions[1])
    }
  }, [editingJob])

  const scanSeasonalReferences = (text: string) => {
    const currentYear = new Date().getFullYear()
    const found: Array<{ id: string; text: string; kind: "year" | "benefit"; status: "pending" | "resolved" | "kept" }> = []
    const seen = new Set<string>()
    const yearMatches = text.match(/\b20\d{2}\b/g) || []
    for (const y of yearMatches) {
      if (Number(y) < currentYear && !seen.has(`y:${y}`)) {
        seen.add(`y:${y}`)
        found.push({
          id: `y:${y}`,
          text: `Past year reference "${y}" (earlier than ${currentYear})`,
          kind: "year",
          status: "pending",
        })
      }
    }
    const benefitRegex = /\b(bonus\s+for\s+20\d{2}|expired\s+benefit|q[1-4]\s+20\d{2}|summer\s+20\d{2}|winter\s+20\d{2}|spring\s+20\d{2}|fall\s+20\d{2}|limited[- ]time\s+offer|valid\s+until\s+[^.\n]+)\b/gi
    for (const m of text.match(benefitRegex) || []) {
      const key = `b:${m.toLowerCase()}`
      if (!seen.has(key)) {
        seen.add(key)
        found.push({
          id: key,
          text: `Dated benefit / promo phrase: "${m}"`,
          kind: "benefit",
          status: "pending",
        })
      }
    }
    return found
  }

  const handleReuseSeasonalJob = (sourceId: string) => {
    setSeasonalSourceJobId(sourceId)
    const src = jobsList.find((j) => j.id === sourceId)
    if (!src) {
      setSeasonalChecks([])
      return
    }
    setTitle(src.title || "")
    setDepartment(src.department || "Engineering")
    setEmploymentType(src.employmentType || "Full-time")
    setWorkplaceType(src.workMode || "Hybrid")
    setLocation(src.location || "")
    setDescription(src.description || "")
    setRequiredSkills((src.skills || []).join(", "))
    if (Array.isArray(src.screeningQuestions)) {
      setScreeningQ1(src.screeningQuestions[0] || "")
      setScreeningQ2(src.screeningQuestions[1] || "")
    }
    setSeasonalChecks(scanSeasonalReferences(`${src.title || ""}\n${src.description || ""}`))
  }

  const unresolvedSeasonalCount = seasonalChecks.filter((c) => c.status === "pending").length

  const draftKey = `mc_job_draft_${user?.id || "anon"}${editJobId ? "_" + editJobId : ""}`
  const [draftRestored, setDraftRestored] = useState(false)
  const restoredKeyRef = useRef<string | null>(null)
  const tabIdRef = useRef<string>(
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `tab_${Math.random().toString(36).slice(2)}`,
  )
  const lastLocalRevRef = useRef<number>(0)

  type JobDraftFields = {
    step: number
    title: string
    department: string
    employmentType: string
    workplaceType: string
    location: string
    minSalary: string
    maxSalary: string
    payPeriod: "" | PayPeriod
    experienceRange: string
    description: string
    requiredSkills: string
    screeningQ1: string
    screeningQ2: string
    autoShortlistThreshold: number
    hiringManager: string
    applicationDeadline: string
    targetJoiningDate: string
  }

  const DRAFT_FIELD_LABELS: Record<keyof JobDraftFields, string> = {
    step: "Wizard step",
    title: "Job title",
    department: "Department",
    employmentType: "Employment type",
    workplaceType: "Workplace type",
    location: "Location",
    minSalary: "Minimum salary",
    maxSalary: "Maximum salary",
    payPeriod: "Pay period",
    experienceRange: "Experience range",
    description: "Description",
    requiredSkills: "Required skills",
    screeningQ1: "Screening question 1",
    screeningQ2: "Screening question 2",
    autoShortlistThreshold: "Auto-shortlist threshold",
    hiringManager: "Hiring manager",
    applicationDeadline: "Application deadline",
    targetJoiningDate: "Target joining date",
  }

  const [draftConflict, setDraftConflict] = useState<{
    remoteRev: number
    remoteUpdatedAt: string
    remoteSnapshot: JobDraftFields
    fields: Array<{
      key: keyof JobDraftFields
      label: string
      localValue: string | number
      remoteValue: string | number
    }>
    choices: Partial<Record<keyof JobDraftFields, "local" | "remote">>
  } | null>(null)

  const currentDraftSnapshot: JobDraftFields = {
    step,
    title,
    department,
    employmentType,
    workplaceType,
    location,
    minSalary,
    maxSalary,
    payPeriod,
    experienceRange,
    description,
    requiredSkills,
    screeningQ1,
    screeningQ2,
    autoShortlistThreshold,
    hiringManager,
    applicationDeadline,
    targetJoiningDate,
  }
  const currentDraftRef = useRef<JobDraftFields>(currentDraftSnapshot)
  currentDraftRef.current = currentDraftSnapshot

  const applyDraftSnapshot = (next: JobDraftFields) => {
    setStep(next.step)
    setTitle(next.title)
    setDepartment(next.department)
    setEmploymentType(next.employmentType)
    setWorkplaceType(next.workplaceType)
    setLocation(next.location)
    setMinSalary(next.minSalary)
    setMaxSalary(next.maxSalary)
    setPayPeriod(next.payPeriod)
    setExperienceRange(next.experienceRange)
    setDescription(next.description)
    setRequiredSkills(next.requiredSkills)
    setScreeningQ1(next.screeningQ1)
    setScreeningQ2(next.screeningQ2)
    setAutoShortlistThreshold(next.autoShortlistThreshold)
    setHiringManager(next.hiringManager)
    setApplicationDeadline(next.applicationDeadline)
    setTargetJoiningDate(next.targetJoiningDate)
  }

  useEffect(() => {
    if (restoredKeyRef.current === draftKey) return
    restoredKeyRef.current = draftKey
    try {
      const raw = localStorage.getItem(draftKey)
      if (!raw) return
      const draft = JSON.parse(raw) as Record<string, unknown>
      if (!draft || typeof draft !== "object") return
      if (typeof draft.step === "number" && draft.step >= 1 && draft.step <= 5) setStep(draft.step)
      if (typeof draft.title === "string") setTitle(draft.title)
      if (typeof draft.department === "string") setDepartment(draft.department)
      if (typeof draft.employmentType === "string") setEmploymentType(draft.employmentType)
      if (typeof draft.workplaceType === "string") setWorkplaceType(draft.workplaceType)
      if (typeof draft.location === "string") setLocation(draft.location)
      if (typeof draft.minSalary === "string") setMinSalary(draft.minSalary)
      if (typeof draft.maxSalary === "string") setMaxSalary(draft.maxSalary)
      if (draft.payPeriod === "annual" || draft.payPeriod === "monthly" || draft.payPeriod === "hourly" || draft.payPeriod === "daily") setPayPeriod(draft.payPeriod)
      if (typeof draft.experienceRange === "string") setExperienceRange(draft.experienceRange)
      if (typeof draft.description === "string") setDescription(draft.description)
      if (typeof draft.requiredSkills === "string") setRequiredSkills(draft.requiredSkills)
      if (typeof draft.screeningQ1 === "string") setScreeningQ1(draft.screeningQ1)
      if (typeof draft.screeningQ2 === "string") setScreeningQ2(draft.screeningQ2)
      if (typeof draft.autoShortlistThreshold === "number") {
        setAutoShortlistThreshold(draft.autoShortlistThreshold)
      }
      if (typeof draft.hiringManager === "string") setHiringManager(draft.hiringManager)
      if (typeof draft.applicationDeadline === "string") setApplicationDeadline(draft.applicationDeadline)
      if (typeof draft.targetJoiningDate === "string") setTargetJoiningDate(draft.targetJoiningDate)
      if (typeof draft._rev === "number") {
        lastLocalRevRef.current = draft._rev
      }
      setDraftRestored(true)
    } catch {
      // Ignore malformed or unavailable localStorage
    }
  }, [draftKey])

  // MC-046: Detect concurrent edits to the local job draft across tabs via storage event + revision timestamp.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== draftKey || !event.newValue || published || saved) return
      try {
        const incoming = JSON.parse(event.newValue) as Record<string, unknown>
        if (!incoming || typeof incoming !== "object") return
        if (incoming._tabId === tabIdRef.current) return
        const incomingRev = typeof incoming._rev === "number" ? incoming._rev : Date.now()
        if (incomingRev <= lastLocalRevRef.current) return
        const local = currentDraftRef.current
        const remoteSnapshot: JobDraftFields = {
          step:
            typeof incoming.step === "number" && incoming.step >= 1 && incoming.step <= 5
              ? incoming.step
              : local.step,
          title: typeof incoming.title === "string" ? incoming.title : local.title,
          department: typeof incoming.department === "string" ? incoming.department : local.department,
          employmentType:
            typeof incoming.employmentType === "string" ? incoming.employmentType : local.employmentType,
          workplaceType:
            typeof incoming.workplaceType === "string" ? incoming.workplaceType : local.workplaceType,
          location: typeof incoming.location === "string" ? incoming.location : local.location,
          minSalary: typeof incoming.minSalary === "string" ? incoming.minSalary : local.minSalary,
          maxSalary: typeof incoming.maxSalary === "string" ? incoming.maxSalary : local.maxSalary,
          payPeriod:
            incoming.payPeriod === "annual" || incoming.payPeriod === "monthly" || incoming.payPeriod === "daily" || incoming.payPeriod === "hourly" || incoming.payPeriod === ""
              ? incoming.payPeriod
              : local.payPeriod,
          experienceRange:
            typeof incoming.experienceRange === "string" ? incoming.experienceRange : local.experienceRange,
          description: typeof incoming.description === "string" ? incoming.description : local.description,
          requiredSkills:
            typeof incoming.requiredSkills === "string" ? incoming.requiredSkills : local.requiredSkills,
          screeningQ1: typeof incoming.screeningQ1 === "string" ? incoming.screeningQ1 : local.screeningQ1,
          screeningQ2: typeof incoming.screeningQ2 === "string" ? incoming.screeningQ2 : local.screeningQ2,
          autoShortlistThreshold:
            typeof incoming.autoShortlistThreshold === "number"
              ? incoming.autoShortlistThreshold
              : local.autoShortlistThreshold,
          hiringManager:
            typeof incoming.hiringManager === "string" ? incoming.hiringManager : local.hiringManager,
          applicationDeadline:
            typeof incoming.applicationDeadline === "string"
              ? incoming.applicationDeadline
              : local.applicationDeadline,
          targetJoiningDate:
            typeof incoming.targetJoiningDate === "string"
              ? incoming.targetJoiningDate
              : local.targetJoiningDate,
        }

        const fields: Array<{
          key: keyof JobDraftFields
          label: string
          localValue: string | number
          remoteValue: string | number
        }> = []
        const initialChoices: Partial<Record<keyof JobDraftFields, "local" | "remote">> = {}
        for (const key of Object.keys(DRAFT_FIELD_LABELS) as Array<keyof JobDraftFields>) {
          if (local[key] !== remoteSnapshot[key]) {
            fields.push({
              key,
              label: DRAFT_FIELD_LABELS[key],
              localValue: local[key],
              remoteValue: remoteSnapshot[key],
            })
            initialChoices[key] = "local"
          }
        }
        if (fields.length === 0) {
          lastLocalRevRef.current = incomingRev
          return
        }
        setDraftConflict({
          remoteRev: incomingRev,
          remoteUpdatedAt:
            typeof incoming._updatedAt === "string"
              ? incoming._updatedAt
              : new Date(incomingRev).toISOString(),
          remoteSnapshot,
          fields,
          choices: initialChoices,
        })
      } catch {
        // Ignore malformed cross-tab draft payloads
      }
    }
    window.addEventListener("storage", onStorage)
    return () => window.removeEventListener("storage", onStorage)
  }, [draftKey, published, saved])

  const resolveDraftConflict = (mode: "apply" | "keep-all" | "take-remote") => {
    if (!draftConflict) return
    const local = currentDraftRef.current
    const merged: JobDraftFields = { ...local }
    if (mode === "take-remote") {
      Object.assign(merged, draftConflict.remoteSnapshot)
    } else if (mode === "apply") {
      for (const field of draftConflict.fields) {
        if (draftConflict.choices[field.key] === "remote") {
          ;(merged as Record<string, unknown>)[field.key] = draftConflict.remoteSnapshot[field.key]
        }
      }
    }
    applyDraftSnapshot(merged)
    const nextRev = Math.max(Date.now(), draftConflict.remoteRev + 1)
    lastLocalRevRef.current = nextRev
    try {
      localStorage.setItem(
        draftKey,
        JSON.stringify({
          ...merged,
          _rev: nextRev,
          _updatedAt: new Date(nextRev).toISOString(),
          _tabId: tabIdRef.current,
        }),
      )
    } catch {
      // Ignore storage quota errors
    }
    setDraftConflict(null)
  }

  useEffect(() => {
    if (restoredKeyRef.current !== draftKey || published || saved || draftConflict) return
    const hasEdits = Boolean(
      title ||
        minSalary ||
        maxSalary ||
        description ||
        requiredSkills ||
        screeningQ1 ||
        screeningQ2 ||
        step > 1 ||
        department !== "Engineering" ||
        workplaceType !== "Hybrid" ||
        location !== "Bengaluru, Karnataka" ||
        applicationDeadline ||
        targetJoiningDate ||
        autoShortlistThreshold !== 80,
    )
    if (!hasEdits) return
    try {
      const nextRev = Math.max(Date.now(), lastLocalRevRef.current + 1)
      lastLocalRevRef.current = nextRev
      localStorage.setItem(
        draftKey,
        JSON.stringify({
          step,
          title,
          department,
          employmentType,
          workplaceType,
          location,
          minSalary,
          maxSalary,
          payPeriod,
          experienceRange,
          description,
          requiredSkills,
          screeningQ1,
          screeningQ2,
          autoShortlistThreshold,
          hiringManager,
          applicationDeadline,
          targetJoiningDate,
          _rev: nextRev,
          _updatedAt: new Date(nextRev).toISOString(),
          _tabId: tabIdRef.current,
        }),
      )
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [
    draftKey,
    draftConflict,
    published,
    saved,
    step,
    title,
    department,
    employmentType,
    workplaceType,
    location,
    minSalary,
    maxSalary,
    payPeriod,
    experienceRange,
    description,
    requiredSkills,
    screeningQ1,
    screeningQ2,
    autoShortlistThreshold,
    hiringManager,
    applicationDeadline,
    targetJoiningDate,
  ])

  const handleDiscardDraft = () => {
    try {
      localStorage.removeItem(draftKey)
    } catch {
      // Ignore storage errors
    }
    setStep(1)
    setTitle("")
    setDepartment("Engineering")
    setEmploymentType(jobTypeParam === "internship" ? "Internship" : "Full-time")
    setWorkplaceType("Hybrid")
    setLocation("Bengaluru, Karnataka")
    setMinSalary("")
    setMaxSalary("")
    setPayPeriod("")
    setExperienceRange(jobTypeParam === "internship" ? "0–1 years" : "2–4 years")
    setDescription("")
    setRequiredSkills("")
    setScreeningQ1("")
    setScreeningQ2("")
    setAutoShortlistThreshold(80)
    setHiringManager(user?.fullName || "")
    setApplicationDeadline("")
    setTargetJoiningDate("")
    setFormError("")
    setSaved(false)
    setDraftRestored(false)
  }

  const vacancyTitle =
    jobTypeParam === "hot"
      ? "Hot Vacancy (3x Visibility & Priority Requisition)"
      : jobTypeParam === "smb"
      ? "SMB Fast-Track Requisition (Cost-Optimized)"
      : jobTypeParam === "internship"
      ? "Campus / Internship Requisition"
      : "Standard Job Requisition"

  const applyFormatSnippet = (snippet: string) => {
    setDescription((prev) => `${prev.trimEnd()}\n${snippet}`)
  }

  const [aiSuggestions, setAiSuggestions] = useState<{ provider: string; text: string } | null>(null)
  const [aiError, setAiError] = useState("")
  const [aiLoading, setAiLoading] = useState(false)
  const [jdGenerating, setJdGenerating] = useState(false)
  const [jdGenerateError, setJdGenerateError] = useState("")
  const [jdGenerateNotice, setJdGenerateNotice] = useState("")

  const generateFullJd = async () => {
    if (!title.trim()) {
      setJdGenerateError("Enter a job title first so AI can generate a tailored JD.")
      return
    }
    setJdGenerating(true)
    setJdGenerateError("")
    setJdGenerateNotice("")
    try {
      const res = await fetch("/api/jobs/generate", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          title: title.trim(),
          department,
          employmentType,
          workplaceType,
          location,
          experienceRange,
        }),
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as {
        title?: string
        description?: string
        skills?: string[] | string
        screeningQuestions?: string[]
        provider?: string
        error?: string
        detail?: string
      }
      if (!res.ok) {
        setJdGenerateError(
          [data.error || "Unable to generate JD.", data.detail]
            .filter(Boolean)
            .join(" — "),
        )
        return
      }
      if (data.title && data.title.trim()) setTitle(data.title.trim())
      if (data.description && data.description.trim()) {
        setDescription(data.description.trim().slice(0, 10_000))
      }
      if (Array.isArray(data.skills) && data.skills.length > 0) {
        setRequiredSkills(data.skills.join(", "))
      } else if (typeof data.skills === "string" && data.skills.trim()) {
        setRequiredSkills(data.skills.trim())
      }
      if (Array.isArray(data.screeningQuestions)) {
        if (!screeningQ1.trim() && data.screeningQuestions[0]) {
          setScreeningQ1(data.screeningQuestions[0])
        }
        if (!screeningQ2.trim() && data.screeningQuestions[1]) {
          setScreeningQ2(data.screeningQuestions[1])
        }
      }
      setJdGenerateNotice(
        `Generated title, description, and skills${data.provider ? ` via ${data.provider}` : ""}.`,
      )
    } catch {
      setJdGenerateError("Network error while contacting AI JD generator.")
    } finally {
      setJdGenerating(false)
    }
  }

  const requestAiSuggestions = async () => {
    // Validate before opening the assistant panel, and never submit a
    // placeholder title the user did not write (#103).
    if (!title.trim()) {
      setAiError("Add a job title before asking the AI assistant.")
      return
    }
    setAssistant(true)
    setAiLoading(true)
    setAiError("")
    setAiSuggestions(null)
    try {
      const res = await fetch("/api/ai/jd-suggest", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ title: title.trim(), description }),
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as {
        text?: string
        provider?: string
        error?: string
        detail?: string
      }
      if (!res.ok || !data.text) {
        setAiError(
          [data.error || "AI request failed.", data.detail].filter(Boolean).join("\n"),
        )
        return
      }
      setAiSuggestions({ provider: data.provider || "AI", text: data.text })
    } catch {
      setAiError("Network error while contacting the AI service.")
    } finally {
      setAiLoading(false)
    }
  }

  const handleApplyAiSuggestions = () => {
    if (!aiSuggestions?.text) return
    // The API caps descriptions at 10,000 characters; appending blindly made
    // saving fail with a 400 (#104).
    const MAX_DESCRIPTION = 10_000
    setDescription((prev) => {
      const merged = `${prev.trimEnd()}\n\n${aiSuggestions.text}`
      return merged.slice(0, MAX_DESCRIPTION)
    })
    setAssistant(false)
  }

  const [formError, setFormError] = useState("")

  const deadlineAfterJoining = Boolean(
    applicationDeadline &&
      targetJoiningDate &&
      applicationDeadline > targetJoiningDate,
  )

  // MC-043: Active applicants affected when workplace type or location changes on an existing job
  const affectedApplicants = useMemo(() => {
    const targetJob =
      editingJob ||
      (title.trim()
        ? jobsList.find((j) => j.title.trim().toLowerCase() === title.trim().toLowerCase())
        : undefined)
    if (!targetJob) return []
    const prevMode = (baselineWorkplace || targetJob.workMode || "Hybrid").trim()
    const prevLoc = (baselineLocation || targetJob.location || "").trim()
    const changed =
      prevMode.toLowerCase() !== workplaceType.trim().toLowerCase() ||
      (prevLoc && prevLoc.toLowerCase() !== location.trim().toLowerCase())
    if (!changed) return []
    return applicationsList.filter(
      (app) =>
        app.jobId === targetJob.id &&
        !["Rejected", "Withdrawn", "Hired", "Joined"].includes(app.stage),
    )
  }, [editingJob, jobsList, title, baselineWorkplace, baselineLocation, workplaceType, location, applicationsList])

  // MC-044: Detect contradiction between Remote workplace tag and mandatory office attendance in description
  const remoteOfficeContradiction = useMemo(() => {
    if (workplaceType !== "Remote") return null
    const match = description.match(
      /(\b(?:[1-7]|one|two|three|four|five|six|seven)\s+days?\s+(?:a|per)?\s*week\s+(?:in|at)\s+(?:the\s+)?office\b|\bmandatory\s+(?:office|on-?site|in-?person)(?:\s+attendance)?\b|\bin-?office\s+required\b|\bmust\s+(?:work|come|attend|report)\s+(?:from|in|to)\s+(?:the\s+)?office\b|\bon-?site\s+required\b)/i,
    )
    return match ? match[0] : null
  }, [workplaceType, description])

  // MC-049: Compare UTC public deadline calendar date against editor's local calendar date
  const deadlineTimezoneMismatch = useMemo(() => {
    if (!applicationDeadline) return null
    const [hh, mm] = (applicationDeadlineTime || "23:59").split(":").map((v) => Number(v) || 0)
    const utcDate = new Date(`${applicationDeadline}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00Z`)
    if (Number.isNaN(utcDate.getTime())) return null
    const utcDateStr = utcDate.toISOString().slice(0, 10)
    const localDateStr = [
      utcDate.getFullYear(),
      String(utcDate.getMonth() + 1).padStart(2, "0"),
      String(utcDate.getDate()).padStart(2, "0"),
    ].join("-")
    if (utcDateStr === localDateStr) return null
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || "local time"
    return {
      utcDateStr,
      localDateStr,
      localFormatted: utcDate.toLocaleString([], {
        year: "numeric",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
      tz,
    }
  }, [applicationDeadline, applicationDeadlineTime])

  // MC-045: Record screening question snapshot when questions change on save/publish
  const sqVersions = sqVersionsByScope[sqVersionScope] || []
  const currentQuestionsList = [screeningQ1.trim(), screeningQ2.trim()].filter(Boolean)
  const latestSqVersion = sqVersions[sqVersions.length - 1] ?? null
  const sqHasUnversionedChange =
    currentQuestionsList.length > 0 &&
    (!latestSqVersion || JSON.stringify(latestSqVersion.questions) !== JSON.stringify(currentQuestionsList))

  const saveScreeningQuestionVersion = () => {
    if (currentQuestionsList.length === 0) return
    const nextVersion: ScreeningVersion = {
      version: (latestSqVersion?.version ?? 0) + 1,
      questions: currentQuestionsList,
      savedAt: new Date().toISOString(),
      savedBy: user?.fullName || user?.email || "Recruiter",
    }
    const nextMap = {
      ...sqVersionsByScope,
      [sqVersionScope]: [...sqVersions, nextVersion],
    }
    setSqVersionsByScope(nextMap)
    try {
      localStorage.setItem(SQ_VERSIONS_KEY, JSON.stringify(nextMap))
    } catch {
      // ignore storage quota
    }
  }

  const hasNumericSalary = /\d/.test(minSalary) || /\d/.test(maxSalary)
  const needsPayPeriodChoice = hasNumericSalary && payPeriod === ""

  const parseNumericSal = (value: string) => parseQuotedAmount(value, payPeriod)
  const previewSalaryText = needsPayPeriodChoice ? "Select a pay period"
    : !minSalary.trim() && !maxSalary.trim() ? "Salary not set"
    : salaryLabel({ salaryMin: parseNumericSal(minSalary), salaryMax: parseNumericSal(maxSalary), payPeriod: payPeriod || null })

  const validateStep = (s: number): string | null => {
    if (s === 1) {
      if (!title.trim()) return "Job title is required before continuing."
      if (!location.trim()) return "Primary location is required before continuing."
      if (!minSalary.trim() || !maxSalary.trim()) return "Minimum and maximum salary are required before continuing."
      if (needsPayPeriodChoice) return "Select the pay period for this range."
      if (![minSalary, maxSalary].every(value => Number.isFinite(parseNumericSal(value)))) return "Enter positive amounts that match the selected pay period."
      const minNum = parseNumericSal(minSalary)
      const maxNum = parseNumericSal(maxSalary)
      if (Number.isFinite(minNum) && Number.isFinite(maxNum) && minNum > 0 && maxNum > 0 && maxNum < minNum) {
        return "Maximum salary must be greater than or equal to minimum salary."
      }
      if (!description.trim()) return "Job description is required before continuing."
    }
    if (s === 2) {
      const skillsList = requiredSkills.split(",").map((sk) => sk.trim()).filter(Boolean)
      if (skillsList.length === 0) return "Please add at least one core skill before continuing."
    }
    if (s === 3) {
      if (!screeningQ1.trim() && !screeningQ2.trim()) {
        return "Please enter at least one screening question before continuing."
      }
    }
    if (s === 4) {
      if (autoShortlistThreshold < 50 || autoShortlistThreshold > 98) {
        return "AI auto-shortlist threshold must be between 50% and 98%."
      }
      if (!hiringManager.trim()) return "Assigned hiring manager is required before continuing."
    }
    return null
  }

  const goToStep = (targetStep: number) => {
    if (targetStep <= step) {
      setFormError("")
      setStep(targetStep)
      return
    }
    for (let s = step; s < targetStep; s += 1) {
      const err = validateStep(s)
      if (err) {
        setStep(s)
        setFormError(err)
        return
      }
    }
    setFormError("")
    setStep(targetStep)
  }

  const updatingPost = Boolean(editJobId && editingJob?.status !== "Draft")
  const handlePublish = async (asDraft = false) => {
    setFormError("")
    if (editJobId && !editingJob) {
      setFormError("Wait for this job to load before saving changes.")
      return
    }
    if (!title.trim()) {
      setFormError("Job title is required.")
      return
    }
    if (!asDraft && (!location.trim() || !description.trim() || !requiredSkills.trim())) {
      setFormError("Location, description, and required skills are required to publish.")
      return
    }
    if (needsPayPeriodChoice) {
      setFormError("Choose the pay period before saving this job.")
      return
    }
    if (!asDraft && affectedApplicants.length > 0 && !locationChangeConfirmed) {
      setFormError("Confirm the work-arrangement impact on active applicants before publishing.")
      return
    }
    if (!asDraft && remoteOfficeContradiction && !remoteContradictionAck) {
      setFormError("Review and resolve (or acknowledge) the contradiction between Remote and mandatory office attendance.")
      return
    }
    if (!asDraft && unresolvedSeasonalCount > 0) {
      setFormError(`Resolve all ${unresolvedSeasonalCount} dated reference(s) from the reused posting before publishing.`)
      return
    }
    const minNum = parseNumericSal(minSalary)
    const maxNum = parseNumericSal(maxSalary)
    if (Number.isFinite(minNum) && Number.isFinite(maxNum) && minNum > 0 && maxNum > 0 && maxNum < minNum) {
      setFormError("Maximum salary must be greater than or equal to minimum salary.")
      return
    }
    if ((minSalary.trim() || maxSalary.trim()) && (!payPeriod || !Number.isFinite(minNum) || !Number.isFinite(maxNum))) {
      setFormError("Choose a pay period and enter two positive salary amounts in that period.")
      return
    }
    const created = await addJob({
      title: title.trim(),
      company: user?.organizationName?.trim() || "Your organization",
      department,
      location: location.trim(),
      status: asDraft ? "Draft" : updatingPost && editingJob ? editingJob.status : "Active",
      salary: minSalary.trim() ? previewSalaryText : "",
      salaryMin: Number.isFinite(minNum) ? minNum : undefined,
      salaryMax: Number.isFinite(maxNum) ? maxNum : undefined,
      payPeriod: payPeriod || undefined,
      type: editingJob?.type || (jobTypeParam as "hot" | "smb" | "internship") || "standard",
      workMode: workplaceType,
      employmentType,
      experience: experienceRange,
      openings: Math.max(1, Number(openings) || 1),
      skills: requiredSkills.split(",").map((s) => s.trim()).filter(Boolean),
      description: [
        description.trim(),
        preferredNoticePeriod ? `Preferred notice period: ${preferredNoticePeriod}` : "",
        applicationDeadline ? `Application deadline: ${applicationDeadline}` : "",
        targetJoiningDate ? `Target joining date: ${targetJoiningDate}` : "",
      ]
        .filter(Boolean)
        .join("\n\n"),
      hiringManager,
      screeningQuestions: [screeningQ1, screeningQ2, ...(editingJob?.screeningQuestions?.slice(2) ?? [])].filter(Boolean),
      autoShortlistThreshold,
    }, editingJob?.id)
    if (!created) {
      setFormError(
        "The job could not be saved on the server. Check your connection and try again.",
      )
      return
    }
    if (sqHasUnversionedChange) {
      saveScreeningQuestionVersion()
    }
    try {
      localStorage.removeItem(draftKey)
    } catch {
      // Ignore storage errors
    }
    setDraftRestored(false)
    if (asDraft) {
      setSaved(true)
    } else {
      setPublished(true)
    }
  }

  const hasDraftContent = Boolean(
    title ||
      minSalary ||
      maxSalary ||
      description ||
      requiredSkills ||
      screeningQ1 ||
      screeningQ2 ||
      step > 1,
  )

  return (
    <>
      <div className="back-row">
        <Button variant="ghost" onClick={() => navigate("/employer/jobs")}>
          <ArrowLeft size={16} /> Back to jobs
        </Button>
        <div className="flex items-center gap-2.5">
          {draftRestored && (
            <span className="inline-flex items-center rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-[11px] font-medium text-emerald-700">
              Draft restored
            </span>
          )}
          <span>Step {step} of 5{saved ? " · Draft saved" : ""}</span>
        </div>
      </div>
      {draftConflict && (
        <div
          role="alert"
          className="mb-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <strong className="block text-sm font-bold text-amber-900">
                Concurrent draft edit detected in another tab
              </strong>
              <span className="text-[11px] text-amber-800">
                Updated at {new Date(draftConflict.remoteUpdatedAt).toLocaleTimeString()}. Choose which version to keep for each conflicting field.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" className="h-7 px-2.5 text-xs" onClick={() => resolveDraftConflict("keep-all")}>
                Keep all mine
              </Button>
              <Button variant="secondary" className="h-7 px-2.5 text-xs" onClick={() => resolveDraftConflict("take-remote")}>
                Take all other tab
              </Button>
              <Button variant="primary" className="h-7 px-2.5 text-xs" onClick={() => resolveDraftConflict("apply")}>
                Apply choices
              </Button>
            </div>
          </div>
          <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
            {draftConflict.fields.map((field) => {
              const selected = draftConflict.choices[field.key] ?? "local"
              return (
                <div
                  key={field.key}
                  className="grid grid-cols-1 md:grid-cols-[150px_1fr_1fr] gap-2 items-start rounded-lg border border-amber-200 bg-white p-2.5"
                >
                  <strong className="text-[11px] text-slate-800 pt-1">{field.label}</strong>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftConflict((prev) =>
                        prev ? { ...prev, choices: { ...prev.choices, [field.key]: "local" } } : prev,
                      )
                    }
                    className={`rounded-md border px-2.5 py-1.5 text-left text-[11px] cursor-pointer transition ${
                      selected === "local"
                        ? "border-[#0369A1] bg-sky-50 text-sky-950 font-semibold"
                        : "border-slate-200 bg-slate-50 text-slate-600"
                    }`}
                  >
                    <span className="block text-[10px] uppercase tracking-wide opacity-75">
                      This tab {selected === "local" ? "(Keep)" : ""}
                    </span>
                    <span className="line-clamp-2 break-words">{String(field.localValue || "(empty)")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDraftConflict((prev) =>
                        prev ? { ...prev, choices: { ...prev.choices, [field.key]: "remote" } } : prev,
                      )
                    }
                    className={`rounded-md border px-2.5 py-1.5 text-left text-[11px] cursor-pointer transition ${
                      selected === "remote"
                        ? "border-[#0369A1] bg-sky-50 text-sky-950 font-semibold"
                        : "border-slate-200 bg-slate-50 text-slate-600"
                    }`}
                  >
                    <span className="block text-[10px] uppercase tracking-wide opacity-75">
                      Other tab {selected === "remote" ? "(Keep)" : ""}
                    </span>
                    <span className="line-clamp-2 break-words">{String(field.remoteValue || "(empty)")}</span>
                  </button>
                </div>
              )
            })}
          </div>
        </div>
      )}
      {formError && (
        <div className="mb-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
          {formError}
        </div>
      )}
      <PageHeader
        eyebrow="New Requisition Studio"
        title={editJobId ? "Edit job" : `Create Job · ${vacancyTitle}`}
        description="Define the role, requirements, compensation, and autonomous screening workflow."
        actions={
          <div className="flex items-center gap-2">
            {(draftRestored || hasDraftContent) && (
              <Button variant="ghost" onClick={handleDiscardDraft}>
                Discard Draft
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => {
                setPreviewAudience("anonymous")
                setPreviewOpen(true)
              }}
            >
              Preview as…
            </Button>
            <Button variant="secondary" disabled={Boolean(editJobId && !editingJob)} onClick={() => handlePublish(!updatingPost)}>
              {updatingPost ? "Save changes" : "Save draft"}
            </Button>
          </div>
        }
      />

      {/* VACANCY BANNER FOR HOT / SMB / INTERNSHIP */}
      {jobTypeParam && (
        <div
          className={`p-3.5 rounded-xl border flex items-center justify-between gap-3 text-xs mb-4 ${
            jobTypeParam === "hot"
              ? "bg-rose-50 border-rose-200 text-rose-900"
              : jobTypeParam === "smb"
              ? "bg-amber-50 border-amber-200 text-amber-900"
              : "bg-purple-50 border-purple-200 text-purple-900"
          }`}
        >
          <div className="flex items-center gap-2">
            {jobTypeParam === "hot" ? (
              <Flame size={20} className="text-rose-500 shrink-0" />
            ) : jobTypeParam === "smb" ? (
              <Zap size={20} className="text-amber-500 shrink-0" />
            ) : (
              <GraduationCap size={20} className="text-purple-500 shrink-0" />
            )}
            <div>
              <strong className="block font-bold">
                {jobTypeParam === "hot"
                  ? "Hot Vacancy Listing Configured"
                  : jobTypeParam === "smb"
                  ? "SMB Economy Listing Tier Activated"
                  : "Campus / Internship Program Parameters Enabled"}
              </strong>
              <span className="text-[11px] opacity-90">
                {jobTypeParam === "hot"
                  ? "Priority indexing on Naukri & MakersCorner search results with automated daily candidate alerts."
                  : jobTypeParam === "smb"
                  ? "Cost-effective distribution optimized for quick response times and high-growth teams."
                  : "Includes monthly stipend ranges, academic major prerequisites, and graduation year filters."}
              </span>
            </div>
          </div>
          <Badge tone={jobTypeParam === "hot" ? "red" : jobTypeParam === "smb" ? "amber" : "purple"}>
            {jobTypeParam.toUpperCase()}
          </Badge>
        </div>
      )}
      <div className="stepper">
        {["Job details", "Requirements", "Screening", "Workflow", "Review"].map(
          (label, i) => (
            <button
              type="button"
              className={step >= i + 1 ? "step active" : "step"}
              key={label}
              onClick={() => goToStep(i + 1)}
              style={{ background: "transparent", border: 0, textAlign: "left" }}
            >
              <span>{step > i + 1 ? <Check size={14} /> : i + 1}</span>
              <strong>{label}</strong>
            </button>
          ),
        )}
      </div>
      <div className="form-layout">
        <Card className="job-form-card">
          {step === 1 && (
            <>
              <div className="section-title">
                <span>01</span>
                <div>
                  <h2>Role details</h2>
                  <p>Start with the basics candidates need to understand.</p>
                </div>
              </div>
              <div className="form-grid">
                <label className="span-2">
                  Job title
                  <Input value={title} onChange={(e) => setTitle(e.target.value)} />
                </label>
                <label>
                  Department
                  <Select value={department} onChange={(e) => setDepartment(e.target.value)}>
                    <option value="Product & Design">Product & Design</option>
                    <option value="Engineering">Engineering</option>
                    <option value="Sales">Sales</option>
                    <option value="People">People</option>
                  </Select>
                </label>
                <label>
                  Employment type
                  <Select value={employmentType} onChange={(e) => setEmploymentType(e.target.value)}>
                    <option>Full-time</option>
                    <option>Contract</option>
                    <option>Internship</option>
                  </Select>
                </label>
                <label>
                  Workplace type
                  <Select
                    value={workplaceType}
                    onChange={(e) => {
                      setWorkplaceType(e.target.value)
                      setLocationChangeConfirmed(false)
                      setRemoteContradictionAck(false)
                    }}
                  >
                    <option>Hybrid</option>
                    <option>Remote</option>
                    <option>On-site</option>
                  </Select>
                </label>
                <label>
                  Primary location
                  <Input
                    value={location}
                    onChange={(e) => {
                      setLocation(e.target.value)
                      setLocationChangeConfirmed(false)
                    }}
                  />
                </label>
                {affectedApplicants.length > 0 && (
                  <div
                    role="alert"
                    className="span-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-2"
                  >
                    <div className="flex items-start gap-2">
                      <CircleAlert size={15} className="mt-0.5 shrink-0 text-amber-600" />
                      <div>
                        <strong>
                          Work arrangement change affects {affectedApplicants.length} active{" "}
                          {affectedApplicants.length === 1 ? "applicant" : "applicants"}
                        </strong>
                        <p className="text-[11px] opacity-90">
                          Changing from <strong>{baselineWorkplace || editingJob?.workMode || "Hybrid"}</strong> ({baselineLocation || editingJob?.location || "previous"}) to{" "}
                          <strong>{workplaceType}</strong> ({location || "new"}).
                        </p>
                      </div>
                    </div>
                    <ul className="max-h-28 overflow-y-auto space-y-1 rounded-lg bg-white/80 border border-amber-200 p-2">
                      {affectedApplicants.map((app) => (
                        <li key={app.id} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold">{app.candidateName || "Candidate"}</span>
                          <span className="text-gray-600">{app.stage}</span>
                        </li>
                      ))}
                    </ul>
                    <label className="flex items-center gap-2 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={locationChangeConfirmed}
                        onChange={(e) => setLocationChangeConfirmed(e.target.checked)}
                      />
                      I understand these active applicants will see the updated work arrangement.
                    </label>
                  </div>
                )}
                <label>
                  Minimum salary
                  <Input value={minSalary} aria-describedby="pay-units" onChange={(e) => setMinSalary(e.target.value)} />
                </label>
                <label>
                  Maximum salary
                  <Input value={maxSalary} aria-describedby="pay-units" onChange={(e) => setMaxSalary(e.target.value)} />
                </label>
                <label>
                  Pay period {hasNumericSalary ? "*" : ""}
                  <Select
                    aria-label="Pay period"
                    value={payPeriod}
                    onChange={(e) => setPayPeriod(e.target.value as "" | PayPeriod)}
                  >
                    <option value="">Select pay period...</option>
                    <option value="annual">Annual (per year)</option>
                    <option value="monthly">Monthly (per month)</option>
                    <option value="daily">Daily (per day)</option>
                    <option value="hourly">Hourly (per hour)</option>
                  </Select>
                </label>
                <p id="pay-units" className="span-2 text-xs text-slate-600" aria-live="polite">
                  {hasNumericSalary && payPeriod ? "Displayed pay · " + previewSalaryText + ". " : ""}
                  Enter rupees, k for thousands or L for lakhs.
                  {payPeriod === "annual" && " Annual amounts under 200 are interpreted as lakhs."}
                  {payPeriod === "daily" && " Comparisons use 260 paid days per year."}
                  {payPeriod === "hourly" && " Comparisons use 2,080 paid hours per year."}
                </p>
                {needsPayPeriodChoice && (
                  <div
                    role="alert"
                    className="span-2 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
                  >
                    <CircleAlert size={15} className="mt-0.5 shrink-0 text-amber-600" />
                    <span>
                      <strong>Pay period required:</strong> Choose how often these amounts are paid.
                    </span>
                  </div>
                )}
                <label>
                  Number of openings
                  <Input
                    type="number"
                    min={1}
                    max={500}
                    value={String(openings)}
                    onChange={(e) => setOpenings(Math.max(1, Math.min(500, Number(e.target.value) || 1)))}
                  />
                </label>
                <label>
                  Application deadline
                  <Input
                    type="date"
                    value={applicationDeadline}
                    onChange={(e) => setApplicationDeadline(e.target.value)}
                  />
                </label>
                <label>
                  Deadline time (UTC)
                  <Input
                    type="time"
                    value={applicationDeadlineTime}
                    onChange={(e) => setApplicationDeadlineTime(e.target.value)}
                  />
                </label>
                <label>
                  Target joining date
                  <Input
                    type="date"
                    value={targetJoiningDate}
                    onChange={(e) => setTargetJoiningDate(e.target.value)}
                  />
                </label>
                {deadlineTimezoneMismatch && (
                  <div
                    role="alert"
                    className="span-2 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
                  >
                    <CircleAlert size={15} className="mt-0.5 shrink-0 text-amber-600" />
                    <span>
                      <strong>Calendar date difference ({deadlineTimezoneMismatch.tz}):</strong>{" "}
                      Public UTC deadline is <strong>{deadlineTimezoneMismatch.utcDateStr}</strong>{" "}
                      at {applicationDeadlineTime} UTC, which is{" "}
                      <strong>{deadlineTimezoneMismatch.localDateStr}</strong> ({deadlineTimezoneMismatch.localFormatted}) in your local timezone.
                    </span>
                  </div>
                )}
                {deadlineAfterJoining && (
                  <div
                    role="alert"
                    className="span-2 flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
                  >
                    <CircleAlert size={15} className="mt-0.5 shrink-0 text-amber-600" />
                    <span>
                      <strong>Schedule conflict:</strong> Application deadline ({applicationDeadline}) is after target joining date ({targetJoiningDate}). Adjust one of these dates before publishing.
                    </span>
                  </div>
                )}
                <div className="span-2">
                  <label htmlFor="job-description" className="block text-xs font-semibold mb-1">
                    Job description
                  </label>
                  <div className="editor-toolbar">
                    <Button variant="ghost" aria-label="Bold" onClick={() => applyFormatSnippet("**Key Highlight:** ")}>
                      <b>B</b>
                    </Button>
                    <Button variant="ghost" aria-label="Italic" onClick={() => applyFormatSnippet("_Note:_ ")}>
                      <i>I</i>
                    </Button>
                    <Button variant="ghost" aria-label="Bulleted list" onClick={() => applyFormatSnippet("• ")}>
                      <ListFilter />
                    </Button>
                    <Button variant="ghost" onClick={requestAiSuggestions} aria-label="Improve with AI">
                      <WandSparkles /> Improve with AI
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => void generateFullJd()}
                      disabled={jdGenerating}
                      aria-label="AI Generate JD"
                    >
                      <Sparkles size={14} /> {jdGenerating ? "Generating JD..." : "AI Generate JD"}
                    </Button>
                  </div>
                  {jdGenerateError && (
                    <p className="text-xs text-rose-600 mt-1.5 font-medium">{jdGenerateError}</p>
                  )}
                  {jdGenerateNotice && (
                    <p className="text-xs text-emerald-700 mt-1.5 font-medium">{jdGenerateNotice}</p>
                  )}
                  <textarea
                    id="job-description"
                    className="textarea"
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value)
                      setRemoteContradictionAck(false)
                    }}
                  />
                  {remoteOfficeContradiction && (
                    <div
                      role="alert"
                      className="mt-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 space-y-2"
                    >
                      <div className="flex items-start gap-2">
                        <CircleAlert size={15} className="mt-0.5 shrink-0 text-amber-600" />
                        <span>
                          <strong>Remote vs office contradiction:</strong> This job is tagged{" "}
                          <strong>Remote</strong>, but the description mentions{" "}
                          <strong>&ldquo;{remoteOfficeContradiction}&rdquo;</strong>.
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="secondary"
                          className="h-7 text-[11px] px-2.5"
                          onClick={() => {
                            setWorkplaceType("Hybrid")
                            setRemoteContradictionAck(false)
                          }}
                        >
                          Switch to Hybrid
                        </Button>
                        <Button
                          variant="secondary"
                          className="h-7 text-[11px] px-2.5"
                          onClick={() => {
                            setWorkplaceType("On-site")
                            setRemoteContradictionAck(false)
                          }}
                        >
                          Switch to On-site
                        </Button>
                        <label className="flex items-center gap-1.5 text-[11px] cursor-pointer ml-1">
                          <input
                            type="checkbox"
                            checked={remoteContradictionAck}
                            onChange={(e) => setRemoteContradictionAck(e.target.checked)}
                          />
                          Reviewed — keep Remote tag
                        </label>
                      </div>
                    </div>
                  )}
                </div>
                {jobsList.length > 0 && (
                  <div className="span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-slate-800">Reuse previous / seasonal posting</strong>
                      <Select
                        value={seasonalSourceJobId}
                        onChange={(e) => handleReuseSeasonalJob(e.target.value)}
                        className="h-8 text-xs bg-white w-64"
                      >
                        <option value="">Select a past job to copy…</option>
                        {jobsList.map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.title} ({j.status})
                          </option>
                        ))}
                      </Select>
                    </div>
                    {seasonalChecks.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        <p className="text-[11px] text-amber-800 font-medium">
                          {unresolvedSeasonalCount > 0
                            ? `Resolve ${unresolvedSeasonalCount} expired/dated reference(s) before publishing:`
                            : "All dated references reviewed."}
                        </p>
                        {seasonalChecks.map((item) => (
                          <div
                            key={item.id}
                            className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                              item.status === "pending"
                                ? "border-amber-300 bg-amber-50 text-amber-950"
                                : "border-emerald-200 bg-emerald-50 text-emerald-900"
                            }`}
                          >
                            <span>{item.text}</span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setSeasonalChecks((prev) =>
                                    prev.map((c) => (c.id === item.id ? { ...c, status: "resolved" } : c)),
                                  )
                                }
                                className="rounded bg-white border border-gray-200 px-2 py-0.5 font-semibold cursor-pointer"
                              >
                                Updated
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setSeasonalChecks((prev) =>
                                    prev.map((c) => (c.id === item.id ? { ...c, status: "kept" } : c)),
                                  )
                                }
                                className="rounded bg-white border border-gray-200 px-2 py-0.5 cursor-pointer"
                              >
                                Keep
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {step === 2 && (
            <>
              <div className="section-title">
                <span>02</span>
                <div>
                  <h2>Skills &amp; Requirements</h2>
                  <p>Specify must-have competencies and experience bands for AI matching.</p>
                </div>
              </div>
              <div className="form-grid">
                <label className="span-2">
                  Core skills (comma-separated)
                  <Input value={requiredSkills} onChange={(e) => setRequiredSkills(e.target.value)} />
                </label>
                <label>
                  Experience range
                  <Select value={experienceRange} onChange={(e) => setExperienceRange(e.target.value)}>
                    <option>0–1 years</option>
                    <option>2–4 years</option>
                    <option>5–8 years</option>
                    <option>8–12 years</option>
                  </Select>
                </label>
                <label>
                  Preferred notice period
                  <Select
                    value={preferredNoticePeriod}
                    onChange={(e) => setPreferredNoticePeriod(e.target.value)}
                  >
                    <option>Immediate</option>
                    <option>15 days</option>
                    <option>30 days</option>
                    <option>60 days</option>
                  </Select>
                </label>
              </div>
            </>
          )}

          {step === 3 && (
            <>
              <div className="section-title">
                <span>03</span>
                <div>
                  <h2>Autonomous Screening Questions</h2>
                  <p>Questions asked automatically during application or WhatsApp survey.</p>
                </div>
              </div>
              <div className="form-grid">
                <label className="span-2">
                  Screening Question 1
                  <Input value={screeningQ1} onChange={(e) => setScreeningQ1(e.target.value)} />
                </label>
                <label className="span-2">
                  Screening Question 2
                  <Input value={screeningQ2} onChange={(e) => setScreeningQ2(e.target.value)} />
                </label>
                <div className="span-2 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong className="text-slate-800">Question version history (local)</strong>
                      <p className="text-[11px] text-slate-500">
                        {latestSqVersion
                          ? `Current saved version: v${latestSqVersion.version}. Earlier submissions retain prior wording.`
                          : "Save a version snapshot so edits preserve earlier prompt wording."}
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      className="h-7 text-[11px] px-2.5"
                      disabled={!sqHasUnversionedChange}
                      onClick={saveScreeningQuestionVersion}
                    >
                      Save v{(latestSqVersion?.version ?? 0) + 1} snapshot
                    </Button>
                  </div>
                  {sqVersions.length > 0 && (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto">
                      {[...sqVersions].reverse().map((v) => (
                        <div key={v.version} className="rounded-lg bg-white border border-slate-200 p-2 text-[11px]">
                          <div className="flex items-center justify-between gap-2 font-semibold text-slate-800">
                            <span>v{v.version}</span>
                            <span className="font-normal text-slate-500">
                              {v.savedBy} · {new Date(v.savedAt).toLocaleString()}
                            </span>
                          </div>
                          <ul className="list-disc pl-4 mt-1 text-slate-600 space-y-0.5">
                            {v.questions.map((q, qi) => (
                              <li key={qi}>{q}</li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {step === 4 && (
            <>
              <div className="section-title">
                <span>04</span>
                <div>
                  <h2>Hiring Workflow &amp; AI Thresholds</h2>
                  <p>Configure autonomous shortlisting and interview stages.</p>
                </div>
              </div>
              <div className="form-grid">
                <label>
                  AI Auto-Shortlist Threshold ({autoShortlistThreshold}%)
                  <Input
                    type="number"
                    min={50}
                    max={98}
                    value={autoShortlistThreshold}
                    onChange={(e) => setAutoShortlistThreshold(Number(e.target.value) || 80)}
                  />
                </label>
                <label>
                  Assigned Hiring Manager
                  <Input value={hiringManager} onChange={(e) => setHiringManager(e.target.value)} />
                </label>
              </div>
            </>
          )}

          {step === 5 && (
            <>
              <div className="section-title">
                <span>05</span>
                <div>
                  <h2>Review &amp; Publish Requisition</h2>
                  <p>Verify all details before publishing to the live Candidate Marketplace.</p>
                </div>
              </div>
              <div className="space-y-3 text-sm">
                <div className="p-3.5 rounded-xl border border-gray-200 bg-gray-50/70 space-y-1">
                  <strong>{title}</strong>
                  <p className="text-xs text-gray-600">{department} · {employmentType} · {location} ({workplaceType})</p>
                  <p className="text-xs text-gray-600">Compensation: {previewSalaryText} · Exp: {experienceRange}</p>
                  <p className="text-xs text-gray-600">Skills: {requiredSkills}</p>
                  <p className="text-xs text-gray-600">AI Shortlist Threshold: {autoShortlistThreshold}% · Hiring Manager: {hiringManager}</p>
                  {(applicationDeadline || targetJoiningDate) && (
                    <p className="text-xs text-gray-600">
                      Application deadline: {applicationDeadline || "Not set"} · Target joining: {targetJoiningDate || "Not set"}
                    </p>
                  )}
                </div>
                {deadlineAfterJoining && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
                  >
                    <CircleAlert size={15} className="mt-0.5 shrink-0 text-amber-600" />
                    <span>
                      <strong>Schedule conflict before publication:</strong> Application deadline ({applicationDeadline}) falls after target joining date ({targetJoiningDate}).
                    </span>
                  </div>
                )}
              </div>
            </>
          )}

          <div className="form-actions">
            {step > 1 ? (
              <Button variant="secondary" onClick={() => setStep(step - 1)}>
                <ArrowLeft size={16} /> Back
              </Button>
            ) : (
              <Button variant="secondary" onClick={() => navigate("/employer/jobs")}>
                Cancel
              </Button>
            )}
            {step < 5 ? (
              <Button onClick={() => goToStep(step + 1)}>
                Continue <ArrowRight size={16} />
              </Button>
            ) : (
              <Button onClick={() => handlePublish(false)}>
                <Check size={16} /> {updatingPost ? "Save changes" : "Publish Job Live"}
              </Button>
            )}
          </div>
        </Card>
        <aside className="form-aside">
          <Card className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="eyebrow">Narrow search card preview</span>
              <Badge tone="neutral">{workplaceType}</Badge>
            </div>
            <div
              className="w-full max-w-[260px] rounded-xl border border-slate-200 bg-white p-3 shadow-xs space-y-2"
              aria-label="Narrow search card preview"
            >
              <strong className="block text-sm font-semibold leading-snug text-slate-900 min-w-0 break-words">
                {title.trim() || "Job title preview"}
              </strong>
              <p className="text-xs text-slate-500 min-w-0 break-words">
                {user?.organizationName?.trim() || "Your organization"}
              </p>
              <div className="space-y-1 pt-1 border-t border-slate-100 text-xs">
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="text-slate-500 shrink-0">Salary</span>
                  <span className="font-semibold text-slate-900 text-right break-words min-w-0">
                    {previewSalaryText}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2 min-w-0">
                  <span className="text-slate-500 shrink-0">Location</span>
                  <span className="text-slate-700 text-right break-words min-w-0">
                    {location.trim() || "Location TBD"}
                  </span>
                </div>
              </div>
            </div>
            <p className="text-[11px] text-slate-500">
              Long titles wrap onto multiple lines so salary and location stay visible.
            </p>
          </Card>
          <Card className="quality-card">
            <div className="quality-score">
              <span>{description.includes("90-Day") ? 94 : 86}</span>
              <div>
                <strong>Strong job brief</strong>
                <small>Quality score</small>
              </div>
            </div>
            <Progress value={description.includes("90-Day") ? 94 : 86} tone="green" />
            <ul>
              <li>
                <Check /> Clear role outcomes
              </li>
              <li>
                <Check /> Inclusive language
              </li>
              <li>
                {description.includes("90-Day") ? <Check /> : <CircleAlert />} Add success measures
              </li>
            </ul>
          </Card>
          <Card>
            <h3>Hiring team</h3>
            <div className="mini-person">
              <Avatar name={user?.fullName || "Recruiter"} size="sm" />
              <span>
                <strong>{user?.fullName || "Recruiter"}</strong>
                <small>Recruiter</small>
              </span>
            </div>
            <div className="mini-person">
              <Avatar name={hiringManager} size="sm" />
              <span>
                <strong>{hiringManager}</strong>
                <small>Hiring Manager</small>
              </span>
            </div>
            {addingManager ? (
              <div className="flex gap-2 mt-2">
                <Input
                  placeholder="Manager name"
                  value={newManagerInput}
                  onChange={(e) => setNewManagerInput(e.target.value)}
                />
                <Button
                  onClick={() => {
                    if (newManagerInput.trim()) setHiringManager(newManagerInput.trim())
                    setNewManagerInput("")
                    setAddingManager(false)
                  }}
                >
                  Save
                </Button>
              </div>
            ) : (
              <Button variant="ghost" onClick={() => setAddingManager(true)}>
                <Plus size={15} /> Add hiring manager
              </Button>
            )}
          </Card>
        </aside>
      </div>
      <Modal
        open={assistant}
        onClose={() => setAssistant(false)}
        title="AI job description assistant"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAssistant(false)}>
              Keep original
            </Button>
            <Button onClick={handleApplyAiSuggestions} disabled={!aiSuggestions?.text}>
              <Sparkles size={15} /> Apply suggestions
            </Button>
          </>
        }
      >
        {aiLoading ? (
          <p className="text-sm text-gray-600">
            Asking your configured AI provider for suggestions…
          </p>
        ) : aiError ? (
          <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 whitespace-pre-wrap">
            {aiError}
          </div>
        ) : aiSuggestions ? (
          <>
            <div className="ai-callout">
              <Sparkles />
              <div>
                <strong>Suggestions from {aiSuggestions.provider}</strong>
                <p>
                  Generated from the title and description in this form. Review
                  before applying — nothing is inserted automatically.
                </p>
              </div>
            </div>
            <p className="text-xs text-gray-700 whitespace-pre-wrap">
              {aiSuggestions.text}
            </p>
          </>
        ) : (
          <p className="text-sm text-gray-600">No suggestions requested yet.</p>
        )}
      </Modal>
      <Modal
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        title={`Job Preview · ${title.trim() || "Untitled role"}`}
      >
        <div className="space-y-4 text-xs">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPreviewAudience("anonymous")}
              className={`flex-1 rounded-lg border px-3 py-2 font-semibold cursor-pointer ${
                previewAudience === "anonymous"
                  ? "bg-blue-600 text-white border-blue-600"
                  : "bg-white text-gray-700 border-gray-200"
              }`}
            >
              Anonymous visitor
            </button>
            <button
              type="button"
              onClick={() => setPreviewAudience("candidate")}
              className={`flex-1 rounded-lg border px-3 py-2 font-semibold cursor-pointer ${
                previewAudience === "candidate"
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-white text-gray-700 border-gray-200"
              }`}
            >
              Signed-in candidate
            </button>
          </div>
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-2">
            <strong className="block text-sm text-gray-900">{title.trim() || "Job title preview"}</strong>
            <p className="text-gray-600">
              {department} · {location || "Location TBD"} ({workplaceType}) · {previewSalaryText}
            </p>
            <p className="text-gray-700 whitespace-pre-wrap line-clamp-4">{description || "No description yet."}</p>
            <div className="pt-3 border-t border-gray-200">
              {previewAudience === "anonymous" ? (
                <div className="space-y-1">
                  <p className="text-gray-700">Anonymous visitors are routed to sign in before applying.</p>
                  <p className="font-mono text-[11px] bg-white border border-gray-200 rounded px-2 py-1 text-blue-800">
                    Application route: /login?next=/jobs/{editJobId || "new"}
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <p className="text-gray-700">Signed-in candidates proceed directly to apply with screening questions.</p>
                  <p className="font-mono text-[11px] bg-white border border-gray-200 rounded px-2 py-1 text-emerald-800">
                    Application route: /candidate/jobs/{editJobId || "new"}
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      </Modal>
      <Modal open={saved} onClose={() => setSaved(false)} title="Draft saved">
        <p>
          Your job draft "{title}" has been saved to Manage Jobs.
        </p>
      </Modal>
      <Modal
        open={published}
        onClose={() => {
          setPublished(false)
          navigate("/employer/jobs")
        }}
        title={updatingPost ? "Changes saved" : "Requisition published live"}
        footer={
          <Button
            onClick={() => {
              setPublished(false)
              navigate("/employer/jobs")
            }}
          >
            Go to Manage Jobs
          </Button>
        }
      >
        <p>
          <strong>{title}</strong> {updatingPost ? "has been updated. Existing applications are unchanged." : "is now live in Manage Jobs & Responses and visible in the Candidate Marketplace."}
        </p>
      </Modal>
    </>
  )
}

export function CandidatesPage() {
  const { candidatesList, addCandidate } = useAppState("candidates")
  const [searchParams, setSearchParams] = useSearchParams()
  const isFoldersTab = searchParams.get("tab") === "folders"
  const [query, setQuery] = useState("")
  const [filters, setFilters] = useState(false)
  const [locFilter, setLocFilter] = useState("All locations")
  const [stageFilter, setStageFilter] = useState("All stages")
  const [sortBy, setSortBy] = useState<"match" | "name">("match")
  const [selectedFolder, setSelectedFolder] = useState<string>("All Pools")
  const [addModal, setAddModal] = useState(false)
  const [newName, setNewName] = useState("")
  const [newEmail, setNewEmail] = useState("")
  const [newPhone, setNewPhone] = useState("")
  const [newRole, setNewRole] = useState("")
  const [newCity, setNewCity] = useState("Bengaluru")
  const [newSkills, setNewSkills] = useState("Figma, Prototyping")
  const [addCandError, setAddCandError] = useState("")
  const [selectedCandidateIds, setSelectedCandidateIds] = useState<string[]>([])
  const navigate = useNavigate()

  const toggleSelectCandidate = (id: string) => {
    setSelectedCandidateIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    )
  }

  const allFolders = Array.from(new Set(candidatesList.flatMap((c) => c.folders)))

  const shown = candidatesList
    .filter((c) => {
      const qMatch = matchesSearchQuery(query, [c.name, c.role, ...c.skills])
      const lMatch = locFilter === "All locations" || c.city === locFilter
      const sMatch = stageFilter === "All stages" || c.stage === stageFilter
      const fMatch =
        !isFoldersTab ||
        selectedFolder === "All Pools" ||
        c.folders.includes(selectedFolder)
      return qMatch && lMatch && sMatch && fMatch
    })
    .sort((a, b) =>
      sortBy === "match" ? b.match - a.match : a.name.localeCompare(b.name),
    )

  return (
    <>
      <PageHeader
        eyebrow="Talent CRM"
        title={isFoldersTab ? "Candidate Folders & Pools" : "Candidates"}
        description="Search, review, and nurture your entire talent network."
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() =>
                setSearchParams(isFoldersTab ? {} : { tab: "folders" })
              }
            >
              {isFoldersTab ? "All Candidates" : "View Folders"}
            </Button>
            <Button onClick={() => setAddModal(true)}>
              <Plus size={16} /> Add candidate
            </Button>
          </>
        }
      />
      {isFoldersTab && (
        <div className="flex flex-wrap gap-2 mb-4">
          {["All Pools", ...allFolders].map((folder) => (
            <Button
              key={folder}
              variant={selectedFolder === folder ? "primary" : "secondary"}
              onClick={() => setSelectedFolder(folder)}
            >
              {folder}
            </Button>
          ))}
        </div>
      )}
      <Card className="table-card">
        <div className="table-toolbar">
          <div className="search-box">
            <Search />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name, title, skill…"
            />
          </div>
          <div>
            <Button
              variant={filters ? "primary" : "secondary"}
              onClick={() => setFilters(!filters)}
            >
              <SlidersHorizontal size={16} /> Advanced filters
            </Button>
            <Button
              variant="secondary"
              onClick={() => setSortBy(sortBy === "match" ? "name" : "match")}
            >
              Sort: {sortBy === "match" ? "Best match" : "Name (A–Z)"}
            </Button>
          </div>
        </div>
        {filters && (
          <div className="filter-strip">
            <Select value={locFilter} onChange={(e) => setLocFilter(e.target.value)}>
              <option>All locations</option>
              <option>Bengaluru</option>
              <option>Mumbai</option>
              <option>Chennai</option>
              <option>Gurugram</option>
              <option>Hyderabad</option>
            </Select>
            <Select value={stageFilter} onChange={(e) => setStageFilter(e.target.value)}>
              <option>All stages</option>
              <option>New</option>
              <option>Screening</option>
              <option>Shortlisted</option>
              <option>Assessment</option>
              <option>Interview</option>
            </Select>
            <Button
              variant="ghost"
              onClick={() => {
                setLocFilter("All locations")
                setStageFilter("All stages")
                setQuery("")
              }}
            >
              Clear all
            </Button>
          </div>
        )}
        <div className="candidate-table">
          {shown.map((c) => (
            <div
              className="candidate-row"
              key={c.id}
              role="button"
              tabIndex={0}
              onClick={() => navigate(`/employer/candidates/${c.id}`)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault()
                  navigate(`/employer/candidates/${c.id}`)
                }
              }}
            >
              <Input
                aria-label={`Select ${c.name}`}
                type="checkbox"
                checked={selectedCandidateIds.includes(c.id)}
                onChange={() => toggleSelectCandidate(c.id)}
                onClick={(e) => e.stopPropagation()}
              />
              <Avatar name={c.name} />
              <div className="candidate-main">
                <strong>{c.name}</strong>
                <span>{c.role}</span>
                <small>
                  <MapPin /> {c.city} · {c.exp}
                </small>
              </div>
              <div className="skill-cell">
                {c.skills.slice(0, 2).map((s) => (
                  <Badge key={s}>{s}</Badge>
                ))}
                {c.skills.length > 2 && <Badge>+{c.skills.length - 2}</Badge>}
              </div>
              <div>
                <span className="match-score">{c.match}%</span>
                <small>role match</small>
              </div>
              <Badge
                tone={
                  c.stage === "Interview"
                    ? "purple"
                    : c.stage === "Shortlisted"
                      ? "green"
                      : "blue"
                }
              >
                {c.stage}
              </Badge>
              <Button
                variant="ghost"
                aria-label={`More options for ${c.name}`}
                onClick={(e) => {
                  e.stopPropagation()
                  navigate(`/employer/candidates/${c.id}`)
                }}
              >
                <MoreHorizontal />
              </Button>
            </div>
          ))}
        </div>
      </Card>
      <Modal
        open={addModal}
        onClose={() => {
          setAddCandError("")
          setAddModal(false)
        }}
        title="Add candidate to CRM"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setAddCandError("")
                setAddModal(false)
              }}
            >
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (!newName.trim()) {
                  setAddCandError("Full name is required.")
                  return
                }
                if (!newEmail.trim() || !newEmail.includes("@")) {
                  setAddCandError("A valid email address is required.")
                  return
                }
                const created = addCandidate({
                  name: newName.trim(),
                  role: newRole.trim() || "Product Designer",
                  city: newCity,
                  exp: "5 years",
                  match: 88,
                  skills: newSkills.split(",").map((s) => s.trim()).filter(Boolean),
                  stage: "New",
                  source: "Direct Add",
                  notice: "30 days",
                  email: newEmail.trim().toLowerCase(),
                  phone: newPhone.trim(),
                  currentCtc: "",
                  expectedCtc: "",
                  resumeFile: `${newName.trim().replace(/\s+/g, "_")}_Resume.pdf`,
                  summary: "Added directly by talent acquisition team.",
                })
                if (!created) {
                  setAddCandError("Candidate with this email already exists or is invalid.")
                  return
                }
                setAddCandError("")
                setNewName("")
                setNewEmail("")
                setNewPhone("")
                setNewRole("")
                setAddModal(false)
              }}
            >
              Add candidate
            </Button>
          </>
        }
      >
        <div className="form-grid">
          <label className="span-2">
            Full name *
            <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Meera Krishnan" />
          </label>
          <label>
            Email address *
            <Input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="meera@example.com" />
          </label>
          <label>
            Phone number
            <Input type="tel" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="+91 98765 43210" />
          </label>
          <label>
            Target role
            <Input value={newRole} onChange={(e) => setNewRole(e.target.value)} placeholder="e.g. Senior UX Designer" />
          </label>
          <label>
            Location
            <Input value={newCity} onChange={(e) => setNewCity(e.target.value)} />
          </label>
          <label className="span-2">
            Skills (comma-separated)
            <Input value={newSkills} onChange={(e) => setNewSkills(e.target.value)} />
          </label>
          {addCandError && <span className="form-error span-2">{addCandError}</span>}
        </div>
      </Modal>
    </>
  )
}

export function CandidateProfilePage() {
  const { id } = useParams()
  const { token, user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const { candidatesList, applicationsList, updateApplicationStage, addApplicationNote } = useAppState("applications")
  const listCandidate = candidatesList.find((item) => item.id === id)
  const [directCandidate, setDirectCandidate] = useState<ManagedCandidate | null>(null)
  const [directLoading, setDirectLoading] = useState(false)
  const [directError, setDirectError] = useState("")

  useEffect(() => {
    if (!id || listCandidate || !user || id.startsWith("cand-")) {
      setDirectCandidate(null)
      setDirectLoading(false)
      setDirectError("")
      return
    }
    let active = true
    setDirectLoading(true)
    setDirectError("")
    void fetch(`/api/candidates/${encodeURIComponent(id)}`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(20000),
    })
      .then(async (res) => {
        if (!res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { error?: string }
          throw new Error(payload.error || "Candidate not found")
        }
        return (await res.json()) as {
          candidate?: {
            id: string
            fullName?: string
            email?: string
            phone?: string
            headline?: string
            city?: string
            noticePeriod?: string
            currentCtc?: string
            expectedCtc?: string
            summary?: string
            skills?: string[]
            experienceJson?: unknown
            stage?: string
            matchScore?: number | null
            defaultResumeFileName?: string | null
          }
        }
      })
      .then((data) => {
        if (!active) return
        const row = data.candidate
        if (!row) {
          setDirectCandidate(null)
          setDirectError("Candidate not found")
          return
        }
        const timelineRaw = Array.isArray(row.experienceJson) ? row.experienceJson : []
        const timeline = timelineRaw
          .map((item) => {
            if (!item || typeof item !== "object") return null
            const rec = item as Record<string, unknown>
            return {
              company: String(rec.company ?? ""),
              role: String(rec.role ?? rec.title ?? ""),
              period: String(rec.period ?? rec.duration ?? rec.dates ?? ""),
              highlight: String(rec.highlight ?? rec.description ?? rec.summary ?? ""),
            }
          })
          .filter((item): item is NonNullable<typeof item> => Boolean(item && (item.role || item.company)))
        setDirectCandidate({
          id: row.id,
          name: row.fullName || "Candidate",
          role: row.headline || "Candidate",
          city: row.city || "",
          exp: "",
          match: typeof row.matchScore === "number" ? row.matchScore : 0,
          skills: Array.isArray(row.skills) ? row.skills : [],
          stage: row.stage || "Open Pool",
          source: "",
          notice: row.noticePeriod || "",
          email: row.email || "",
          phone: row.phone || "",
          currentCtc: row.currentCtc || "",
          expectedCtc: row.expectedCtc || "",
          resumeFile: row.defaultResumeFileName || "",
          summary: row.summary || "",
          compatibilityScores: [],
          evidenceCards: [],
          timeline,
          notes: [],
          folders: [],
        })
      })
      .catch((err) => {
        if (!active) return
        setDirectCandidate(null)
        setDirectError(err instanceof Error ? err.message : "Failed to load candidate profile.")
      })
      .finally(() => {
        if (active) setDirectLoading(false)
      })
    return () => {
      active = false
    }
  }, [id, listCandidate, token, user?.id])

  const c = listCandidate ?? directCandidate
  const candidateApplications = applicationsList.filter((app) => app.candidateId === id)
  const requestedApplicationId = searchParams.get("applicationId") || c?.applicationId || ""
  const selectedApplication = candidateApplications.find((app) => app.id === requestedApplicationId)
  const currentStage = selectedApplication?.rawStage || c?.stage || ""
  const navigate = useNavigate()
  const [noteInput, setNoteInput] = useState("")
  const [resumeOpen, setResumeOpen] = useState(false)
  const [linkedApp, setLinkedApp] = useState<{
    id: string
    jobTitle?: string
    matchScore: number
    aiDecision?: string
    scoreBreakdown?: ScoreBreakdownData | null
  } | null>(null)
  const [rescoring, setRescoring] = useState(false)
  const [rescoreError, setRescoreError] = useState("")

  useEffect(() => {
    if (!user || !c || c.id.startsWith("cand-")) {
      setLinkedApp(null)
      return
    }
    let active = true
    setLinkedApp(null)
    void fetch(`/api/applications?candidateId=${encodeURIComponent(c.id)}&applicationId=${encodeURIComponent(requestedApplicationId)}`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(20000),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: {
        applications?: Array<{
          id: string
          candidateId?: string
          matchScore?: number | null
          aiDecision?: string | null
          scoreBreakdown?: ScoreBreakdownData | null
          job?: { title?: string } | null
        }>
      } | null) => {
        if (!active || !data?.applications) return
        const found = data.applications.find((app) => app.candidateId === c.id && app.id === requestedApplicationId)
        if (found) {
          setLinkedApp({
            id: found.id,
            jobTitle: found.job?.title,
            matchScore: typeof found.matchScore === "number" ? found.matchScore : c.match,
            aiDecision: found.aiDecision || undefined,
            scoreBreakdown: found.scoreBreakdown || null,
          })
        }
      })
      .catch(() => {
        // Keep fallback match score when offline
      })
    return () => {
      active = false
    }
  }, [token, user?.id, c?.id, requestedApplicationId])

  const handleRescore = async () => {
    if (!linkedApp) {
      setRescoreError("No active job application linked to this candidate for re-scoring.")
      return
    }
    setRescoring(true)
    setRescoreError("")
    try {
      const res = await fetch(`/api/applications/${encodeURIComponent(linkedApp.id)}/rescore`, {
        method: "POST",
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as {
        application?: {
          matchScore?: number
          aiDecision?: string
          scoreBreakdown?: ScoreBreakdownData | null
        }
        matchScore?: number
        aiDecision?: string
        scoreBreakdown?: ScoreBreakdownData | null
        error?: string
      }
      if (!res.ok) {
        setRescoreError(data.error || "Failed to re-score application.")
        return
      }
      const nextApp = data.application || data
      setLinkedApp((prev) =>
        prev
          ? {
              ...prev,
              matchScore:
                typeof nextApp.matchScore === "number" ? nextApp.matchScore : prev.matchScore,
              aiDecision: nextApp.aiDecision || prev.aiDecision,
              scoreBreakdown: nextApp.scoreBreakdown ?? prev.scoreBreakdown,
            }
          : prev,
      )
    } catch {
      setRescoreError("Network error while re-scoring application.")
    } finally {
      setRescoring(false)
    }
  }

  if (!c) {
    return (
      <>
        <div className="back-row">
          <Button variant="ghost" onClick={() => navigate("/employer/candidates")}>
            <ArrowLeft /> Back to candidates
          </Button>
        </div>
        <Card className="p-8">
          {directLoading ? (
            <DashboardSkeleton />
          ) : (
            <EmptyState
              icon={<Users />}
              title="Candidate not found"
              description={directError || "This candidate profile does not exist or belongs to another workspace."}
              action={
                <Button onClick={() => navigate("/employer/candidates")}>
                  Return to candidate pool
                </Button>
              }
            />
          )}
        </Card>
      </>
    )
  }

  return (
    <>
      <div className="back-row">
        <Button
          variant="ghost"
          onClick={() => navigate("/employer/candidates")}
        >
          <ArrowLeft /> Back to candidates
        </Button>
        <span>Current Stage: {currentStage}</span>
      </div>
      {!!candidateApplications.length && <Card className="p-4 mb-4">
        <label className="text-xs font-semibold block mb-1" htmlFor="profile-application">Job application</label>
        <Select id="profile-application" value={selectedApplication?.id || ""} onChange={(event) => {
          setSearchParams({ applicationId: event.target.value })
          setNoteInput("")
        }}>
          {!selectedApplication && <option value="">Select an application</option>}
          {candidateApplications.map((app) => (
            <option key={app.id} value={app.id}>
              {app.jobTitle} · {app.resumeUsed || c.resumeFile || "Resume"} · {app.matchScore ?? c.match}% match · {app.appliedDate}
            </option>
          ))}
        </Select>
      </Card>}
      <Card className="profile-hero">
        <Avatar name={c.name} size="lg" />
        <div className="profile-info">
          <div>
            <h1>{c.name}</h1>
            <Badge tone={currentStage === "Shortlisted" ? "green" : "blue"}>{currentStage}</Badge>
          </div>
          <p>
            {c.role} · {c.exp}
          </p>
          <span>
            <MapPin /> {c.city}
            <Mail /> {c.email}
          </span>
        </div>
        <div className="profile-actions">
          <Button
            variant="secondary"
            onClick={() => navigate(`/employer/communication?candidateId=${encodeURIComponent(c.id)}`)}
          >
            <MessageCircle /> Message
          </Button>
          <Button
            disabled={!selectedApplication}
            onClick={() => selectedApplication && void updateApplicationStage(selectedApplication.id, currentStage === "Shortlisted" ? "Under review" : "Shortlisted")}
            variant={currentStage === "Shortlisted" ? "secondary" : "primary"}
          >
            <UserCheck /> {currentStage === "Shortlisted" ? "Shortlisted (Undo)" : "Shortlist"}
          </Button>
          <Button
            variant="ghost"
            aria-label="More actions"
            onClick={() => navigate(`/employer/interviews`)}
          >
            <MoreHorizontal />
          </Button>
        </div>
      </Card>
      <div className="profile-grid">
        <div className="profile-content">
          <Card>
            <div className="card-head">
              <h2>Professional overview</h2>
            </div>
            <p>{c.summary}</p>
            <h3>Core skills</h3>
            <div className="skill-cloud">
              {c.skills.map((s) => (
                <Badge key={s} tone="blue">
                  {s}
                </Badge>
              ))}
            </div>
          </Card>
          <Card>
            <h2>Experience</h2>
            <div className="timeline">
              {c.timeline.map((t) => (
                <div key={`${t.role}-${t.company}-${t.period}`}>
                  <i />
                  <span>
                    <strong>{t.role}</strong>
                    <b>{t.company}</b>
                    <small>{t.period}</small>
                    <p>{t.highlight}</p>
                  </span>
                </div>
              ))}
            </div>
          </Card>
          <Card>
            <h2>Recruiter Notes</h2>
            <div className="space-y-2 mb-3">
              {(selectedApplication?.notes || []).map((note) => (
                <p key={note} className="text-xs p-2.5 rounded-lg bg-gray-50 border border-gray-200">{note}</p>
              ))}
            </div>
            <div className="flex gap-2">
              <Input
                placeholder="Add evaluation note..."
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
              />
              <Button
                disabled={!selectedApplication || !noteInput.trim()}
                onClick={async () => {
                  try {
                    if (selectedApplication && await addApplicationNote(c.id, selectedApplication.id, noteInput)) setNoteInput("")
                  } catch (err) {
                    console.warn("Failed to save application note:", err)
                  }
                }}
              >
                Save note
              </Button>
            </div>
          </Card>
          {selectedApplication && <ApplicationCheckIn key={selectedApplication.id} applicationId={selectedApplication.id} mode="employer" />}
          {selectedApplication && <ApplicationAnswers applicationId={selectedApplication.id} />}
          <CandidateQAPanel candidateId={c.id} />
        </div>
        <aside className="profile-side">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="eyebrow">Explainable AI Match</span>
              <Button
                variant="secondary"
                className="h-7 text-xs px-2.5"
                onClick={() => void handleRescore()}
                disabled={rescoring}
              >
                <RefreshCw size={12} className={rescoring ? "animate-spin" : ""} />{" "}
                {rescoring ? "Re-scoring..." : "Re-score"}
              </Button>
            </div>
            {rescoreError && (
              <p className="text-xs text-rose-600">{rescoreError}</p>
            )}
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs space-y-1">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="text-slate-500 shrink-0">Assessed job</span>
                <strong className="text-slate-900 text-right break-words min-w-0">
                  {linkedApp?.jobTitle || selectedApplication?.jobTitle || c.role}
                </strong>
              </div>
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="text-slate-500 shrink-0">Résumé version</span>
                <span className="text-slate-700 font-medium text-right break-words min-w-0">
                  {selectedApplication?.resumeUsed || c.resumeFile || "Not recorded"}
                </span>
              </div>
            </div>
            <AlgorithmBreakdownCard
              candidateName={c.name}
              roleTitle={linkedApp?.jobTitle || c.role}
              matchScore={linkedApp?.matchScore ?? c.match}
              aiDecision={linkedApp?.aiDecision}
              scoreBreakdown={linkedApp?.scoreBreakdown}
              matchedSkills={c.skills}
              summary={c.summary}
              compact
            />
          </div>
          <Card>
            <h3>Candidate details</h3>
            <dl>
              <div>
                <dt>Notice period</dt>
                <dd>{c.notice}</dd>
              </div>
              <div>
                <dt>Current CTC</dt>
                <dd>{c.currentCtc}</dd>
              </div>
              <div>
                <dt>Expected CTC</dt>
                <dd>{c.expectedCtc}</dd>
              </div>
              <div>
                <dt>Source</dt>
                <dd>{c.source}</dd>
              </div>
            </dl>
          </Card>
          <Card className="resume-card">
            <div>
              <FileText />
              <span>
                <strong>{c.resumeFile}</strong>
                <small>PDF · Verified</small>
              </span>
            </div>
            <Button variant="secondary" onClick={() => setResumeOpen(true)}>
              Preview resume
            </Button>
          </Card>
        </aside>
      </div>
      <Modal
        open={resumeOpen}
        onClose={() => setResumeOpen(false)}
        title={c.resumeFile}
        footer={<Button onClick={() => setResumeOpen(false)}>Close</Button>}
      >
        <div className="space-y-2 text-sm">
          <strong>{c.name} — {c.role}</strong>
          <p className="text-xs text-gray-600">{c.summary}</p>
          <p className="text-xs"><strong>Skills:</strong> {c.skills.join(", ")}</p>
        </div>
      </Modal>
    </>
  )
}

export function MatchingPage() {
  const navigate = useNavigate()
  const { candidatesList, updateCandidateStage } = useAppState("candidates")
  const [selectedId, setSelectedId] = useState("")
  const [sortMode, setSortMode] = useState("Best match")
  const selected = candidatesList.find((c) => c.id === selectedId) || candidatesList[0]
  const sortedList = [...candidatesList].sort((a, b) =>
    sortMode === "Best match" ? b.match - a.match : a.name.localeCompare(b.name),
  )

  if (candidatesList.length === 0 || !selected) {
    return (
      <>
        <PageHeader
          eyebrow="Talent intelligence"
          title="AI candidate matching"
          description="Review explainable candidate recommendations synced from your talent pool."
        />
        <Card className="p-8">
          <EmptyState
            icon={<Sparkles />}
            title="No candidates in pool yet"
            description="Add or import candidates to generate explainable AI match rankings and evidence cards."
            action={
              <Button onClick={() => navigate("/employer/candidates")}>
                Go to candidate pool
              </Button>
            }
          />
        </Card>
      </>
    )
  }

  return (
    <>
      <PageHeader
        eyebrow="Talent intelligence"
        title="AI candidate matching"
        description={`Review explainable recommendations${selected?.role ? ` for ${selected.role}` : ""}.`}
        actions={
          <Button variant="secondary" onClick={() => navigate("/employer/settings")}>
            <SlidersHorizontal /> Matching preferences
          </Button>
        }
      />
      <div className="responsible-note">
        <Sparkles />
        <div>
          <strong>AI assists, your team decides</strong>
          <p>
            Recommendations surface relevant evidence and should not replace
            structured human review.
          </p>
        </div>
        <Button variant="ghost" onClick={() => navigate("/employer/settings")}>
          Learn about responsible AI
        </Button>
      </div>
      <div className="matching-layout">
        <Card className="recommendations">
          <div className="card-head">
            <div>
              <h2>Recommended candidates</h2>
              <p>{sortedList.length} profiles evaluated · Updated live</p>
            </div>
            <Select value={sortMode} onChange={(e) => setSortMode(e.target.value)}>
              <option>Best match</option>
              <option>Name (A–Z)</option>
            </Select>
          </div>
          {sortedList.map((c, i) => (
            <button
              type="button"
              className={`recommendation-item ${
                selected.id === c.id ? "selected" : ""
              }`}
              onClick={() => setSelectedId(c.id)}
              key={c.id}
            >
              <span className="rank">#{i + 1}</span>
              <Avatar name={c.name} />
              <span>
                <strong>{c.name}</strong>
                <small>
                  {c.role} · {c.city}
                </small>
                <span>
                  {c.skills.slice(0, 2).map((s) => (
                    <Badge key={s}>{s}</Badge>
                  ))}
                </span>
              </span>
              <b>{c.match}%</b>
              <ChevronRight />
            </button>
          ))}
        </Card>
        <Card className="match-detail">
          <div className="match-person">
            <Avatar name={selected.name} size="lg" />
            <div>
              <span className="eyebrow">Recommendation details · {selected.stage}</span>
              <h2>{selected.name}</h2>
              <p>
                {selected.role} · {selected.exp} · {selected.city}
              </p>
            </div>
            <div className="score-ring">
              <strong>{selected.match}%</strong>
              <small>overall match</small>
            </div>
          </div>
          <div className="compat-grid">
            {[
              ["Skills", selected.compatibilityScores[0] ?? 90, "green"],
              ["Experience", selected.compatibilityScores[1] ?? 86, "blue"],
              ["Domain", selected.compatibilityScores[2] ?? 84, "purple"],
              ["Availability", selected.compatibilityScores[3] ?? 92, "green"],
            ].map(([l, v, t]) => (
              <div key={String(l)}>
                <span>
                  <strong>{l}</strong>
                  <b>{v}%</b>
                </span>
                <Progress
                  value={Number(v)}
                  tone={t as "green" | "blue" | "purple"}
                />
              </div>
            ))}
          </div>
          <div className="explanation">
            <h3>Why {selected.name.split(" ")[0]} stands out</h3>
            <p>{selected.summary}</p>
            <div className="evidence-grid">
              {selected.evidenceCards.map((ev) => (
                <div key={ev.title}>
                  <Badge tone="green">
                    <Check /> {ev.badge}
                  </Badge>
                  <strong>{ev.title}</strong>
                  <p>{ev.detail}</p>
                </div>
              ))}
            </div>
          </div>
          <div className="review-actions">
            <Button
              variant="secondary"
              onClick={() => updateCandidateStage(selected.id, "Rejected")}
            >
              Not a fit
            </Button>
            <Button
              variant="secondary"
              onClick={() => updateCandidateStage(selected.id, "Under review")}
            >
              Save for later
            </Button>
            <Button onClick={() => updateCandidateStage(selected.id, "Shortlisted")}>
              <UserCheck /> {selected.stage === "Shortlisted" ? "Shortlisted" : "Move to shortlist"}
            </Button>
          </div>
        </Card>
      </div>
    </>
  )
}

export interface PipelineCandidateItem {
  id: string
  candidateId: string
  resumeId?: string
  name: string
  role: string
  city: string
  exp: string
  match: number
  skills: string[]
  notice: string
  stage: string
  daysInStage: number
  stageChangedAt?: string
  lastActivityText?: string
  slaRisk?: boolean
}

const pipelineStages: Array<{ name: string; stageId: string; tone: "blue" | "purple" | "green" | "amber" | "neutral" | "red" }> = [
  { name: "Applied", stageId: "applied", tone: "blue" },
  { name: "Under review", stageId: "under_review", tone: "blue" },
  { name: "Shortlisted", stageId: "shortlisted", tone: "purple" },
  { name: "Assessment", stageId: "assessment", tone: "amber" },
  { name: "Interview", stageId: "interview", tone: "blue" },
  { name: "Interview Round 1", stageId: "interview_round_1", tone: "purple" },
  { name: "Interview Round 2", stageId: "interview_round_2", tone: "purple" },
  { name: "Final Round", stageId: "final_round", tone: "green" },
  { name: "Offer Extended", stageId: "offer_extended", tone: "green" },
  { name: "Offer Released", stageId: "offer_released", tone: "green" },
  { name: "Hired", stageId: "hired", tone: "green" },
  { name: "Joined", stageId: "joined", tone: "green" },
  { name: "Rejected", stageId: "rejected", tone: "red" },
  { name: "Withdrawn", stageId: "withdrawn", tone: "neutral" },
]

const CLOSED_REOPEN_STAGE_IDS = new Set(["hired", "joined", "rejected", "withdrawn"])

function pipelineStageId(stage: string) {
  return stage.trim().toLowerCase().replace(/\s+/g, "_")
}

export function PipelinePage() {
  const { user, token } = useAuth()
  const { jobsList, applicationsList, updateApplicationStage, addApplicationNote } = useAppState("jobs", "applications")
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const [drawer, setDrawer] = useState<PipelineCandidateItem | null>(null)
  const [viewMode, setViewMode] = useState<"kanban" | "table" | "no_action">("kanban")
  const [stageGroup, setStageGroup] = useState<"all" | "screening" | "interviews" | "offers" | "closed">(() => {
    const param = searchParams.get("stageGroup")
    if (param === "screening" || param === "interviews" || param === "offers" || param === "closed") return param
    return "all"
  })
  const [selectedJob, setSelectedJob] = useState(() => searchParams.get("jobId") || "")
  const [searchQuery, setSearchQuery] = useState("")
  const [drawerNote, setDrawerNote] = useState("")
  const [savingNote, setSavingNote] = useState(false)
  const [pendingMoves, setPendingMoves] = useState<Record<string, number>>({})
  const [stageAnnouncement, setStageAnnouncement] = useState("")
  const [linkCopied, setLinkCopied] = useState(false)

  // MC-058: Preserve collapsed columns via URL search params and sessionStorage
  const COLLAPSED_KEY = "mc_pipeline_collapsed_cols_v1"
  const [collapsedStageIds, setCollapsedStageIds] = useState<string[]>(() => {
    const fromUrl = searchParams.get("collapsed")
    if (fromUrl !== null) {
      return fromUrl.split(",").map((s) => s.trim()).filter(Boolean)
    }
    try {
      const raw = sessionStorage.getItem("mc_pipeline_collapsed_cols_v1")
      return raw ? JSON.parse(raw) : []
    } catch {
      return []
    }
  })

  useEffect(() => {
    try {
      sessionStorage.setItem(COLLAPSED_KEY, JSON.stringify(collapsedStageIds))
    } catch {
      // ignore storage errors
    }
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (collapsedStageIds.length > 0) next.set("collapsed", collapsedStageIds.join(","))
      else next.delete("collapsed")
      if (stageGroup !== "all") next.set("stageGroup", stageGroup)
      else next.delete("stageGroup")
      if (selectedJob) next.set("jobId", selectedJob)
      else next.delete("jobId")
      return next
    }, { replace: true })
  }, [collapsedStageIds, stageGroup, selectedJob, setSearchParams])

  const toggleCollapseStage = (stageId: string) => {
    setCollapsedStageIds((prev) =>
      prev.includes(stageId) ? prev.filter((id) => id !== stageId) : [...prev, stageId],
    )
  }

  // MC-054: Local-only waiting time split (candidate days vs hiring team days)
  const WAITING_SPLIT_KEY = "mc_pipeline_waiting_split_v1"
  const [waitingSplitByApp, setWaitingSplitByApp] = useState<
    Record<string, { waitingOn: "team" | "candidate"; candidateDays: number; updatedAt: string }>
  >(() => {
    try {
      const raw = localStorage.getItem("mc_pipeline_waiting_split_v1")
      return raw ? JSON.parse(raw) : {}
    } catch {
      return {}
    }
  })
  const getWaitingSplit = (appId: string, daysInStage: number) => {
    const entry = waitingSplitByApp[appId]
    const rawCandidateDays = entry ? entry.candidateDays : 0
    const candidateDays = Math.max(0, Math.min(daysInStage, rawCandidateDays))
    const teamDays = Math.max(0, daysInStage - candidateDays)
    return { waitingOn: entry?.waitingOn ?? "team", candidateDays, teamDays }
  }
  const updateWaitingSplit = (appId: string, waitingOn: "team" | "candidate", candidateDays: number) => {
    const next = {
      ...waitingSplitByApp,
      [appId]: { waitingOn, candidateDays: Math.max(0, candidateDays), updatedAt: new Date().toISOString() },
    }
    setWaitingSplitByApp(next)
    try {
      localStorage.setItem(WAITING_SPLIT_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
  }

  // MC-055: Local-only single missing-fact request without moving stage
  const MISSING_FACT_KEY = "mc_pipeline_missing_fact_v1"
  type MissingFactRequest = {
    question: string
    stage: string
    requestedAt: string
    requestedBy: string
    answer?: string
    answeredAt?: string
  }
  const [missingFactByApp, setMissingFactByApp] = useState<Record<string, MissingFactRequest>>(() => {
    try {
      const raw = localStorage.getItem("mc_pipeline_missing_fact_v1")
      return raw ? JSON.parse(raw) : {}
    } catch {
      return {}
    }
  })
  const [missingFactDraft, setMissingFactDraft] = useState("")
  const [missingFactAnswerDraft, setMissingFactAnswerDraft] = useState("")
  const saveMissingFactRequest = (appId: string, stage: string, question: string) => {
    const trimmed = question.trim()
    if (!trimmed) return
    const next = {
      ...missingFactByApp,
      [appId]: {
        question: trimmed,
        stage,
        requestedAt: new Date().toISOString(),
        requestedBy: user?.fullName || user?.email || "Recruiter",
      },
    }
    setMissingFactByApp(next)
    setMissingFactDraft("")
    try {
      localStorage.setItem(MISSING_FACT_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
  }
  const resolveMissingFactRequest = (appId: string, answer: string) => {
    const current = missingFactByApp[appId]
    if (!current || !answer.trim()) return
    const next = {
      ...missingFactByApp,
      [appId]: {
        ...current,
        answer: answer.trim(),
        answeredAt: new Date().toISOString(),
      },
    }
    setMissingFactByApp(next)
    setMissingFactAnswerDraft("")
    try {
      localStorage.setItem(MISSING_FACT_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
  }

  // MC-056: Local-only next action assignment per application
  const NEXT_ACTION_KEY = "mc_pipeline_next_action_v1"
  type NextActionEntry = { action: string; dueDate: string; assignedBy: string; assignedAt: string }
  const [nextActionByApp, setNextActionByApp] = useState<Record<string, NextActionEntry>>(() => {
    try {
      const raw = localStorage.getItem("mc_pipeline_next_action_v1")
      return raw ? JSON.parse(raw) : {}
    } catch {
      return {}
    }
  })
  const [inlineNextAction, setInlineNextAction] = useState<Record<string, string>>({})
  const assignNextAction = (appId: string, actionText: string, dueDate = "") => {
    const trimmed = actionText.trim()
    if (!trimmed) return
    const next = {
      ...nextActionByApp,
      [appId]: {
        action: trimmed,
        dueDate,
        assignedBy: user?.fullName || user?.email || "Recruiter",
        assignedAt: new Date().toISOString(),
      },
    }
    setNextActionByApp(next)
    setInlineNextAction((prev) => {
      const copy = { ...prev }
      delete copy[appId]
      return copy
    })
    try {
      localStorage.setItem(NEXT_ACTION_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
  }

  // MC-059 & MC-060: Collapsible panels for cross-opening candidates and cohort aging comparison
  const [showCrossOpening, setShowCrossOpening] = useState(false)
  const [showCohortCompare, setShowCohortCompare] = useState(false)
  const [cohortCutoffDate, setCohortCutoffDate] = useState("")
  // MC-272: On-demand stage-scoped pagination via GET /api/applications?stage=&limit=&cursor=
  const [extraStageItems, setExtraStageItems] = useState<Record<string, PipelineCandidateItem[]>>({})
  const [stagePagination, setStagePagination] = useState<
    Record<string, { nextCursor: string | null; hasMore: boolean; total: number | null; loading: boolean; error: string }>
  >({})
  const [reopenRequest, setReopenRequest] = useState<{
    candidate: PipelineCandidateItem
    fromStage: string
    toStage: string
  } | null>(null)
  const [reopenReason, setReopenReason] = useState("")
  const [reopenSubmitting, setReopenSubmitting] = useState(false)
  const [reopenError, setReopenError] = useState("")

  const loadMoreStageApplications = async (stageName: string, stageId: string) => {
    const current = stagePagination[stageId]
    if (current?.loading) return
    setStagePagination((prev) => ({
      ...prev,
      [stageId]: {
        nextCursor: current?.nextCursor ?? null,
        hasMore: current?.hasMore ?? true,
        total: current?.total ?? null,
        loading: true,
        error: "",
      },
    }))
    try {
      const params = new URLSearchParams({ stage: stageName, limit: "25" })
      if (current?.nextCursor) params.set("cursor", current.nextCursor)
      const res = await fetch(`/api/applications?${params.toString()}`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(20000),
      })
      const payload = (await res.json().catch(() => ({}))) as {
        applications?: Array<{
          id: string
          candidateId: string
          resumeId?: string | null
          stage?: string
          matchScore?: number | null
          createdAt?: string
          updatedAt?: string
          job?: { id?: string; title?: string } | null
          statusHistory?: Array<{ createdAt?: string }>
          candidate?: {
            city?: string | null
            location?: string | null
            experienceYears?: number | null
            skills?: string[] | null
            noticePeriod?: string | null
            user?: { fullName?: string | null } | null
          } | null
        }>
        total?: number
        hasMore?: boolean
        nextCursor?: string | null
        error?: string
      }
      if (!res.ok) {
        throw new Error(payload.error || `Failed to load more ${stageName} applications`)
      }
      const mapped: PipelineCandidateItem[] = (payload.applications ?? [])
        .filter((app) => Boolean(app.id && app.candidateId))
        .map((app) => {
          const changedAt = app.statusHistory?.[0]?.createdAt || app.updatedAt || app.createdAt
          const changedMs = changedAt ? Date.parse(changedAt) : NaN
          const days = Number.isFinite(changedMs) ? Math.max(0, Math.floor((Date.now() - changedMs) / 86_400_000)) : 0
          return {
            id: app.id,
            candidateId: app.candidateId,
            resumeId: app.resumeId ?? undefined,
            name: app.candidate?.user?.fullName || "Candidate",
            role: app.job?.title || "Role",
            city: app.candidate?.city || app.candidate?.location || "",
            exp:
              typeof app.candidate?.experienceYears === "number"
                ? `${app.candidate.experienceYears} yrs`
                : "",
            match: typeof app.matchScore === "number" ? app.matchScore : 0,
            skills: Array.isArray(app.candidate?.skills) ? app.candidate.skills : [],
            notice: app.candidate?.noticePeriod || "Not provided",
            stage: app.stage || stageName,
            daysInStage: days,
            stageChangedAt: changedAt,
            lastActivityText: app.updatedAt ? new Date(app.updatedAt).toLocaleDateString() : "",
            slaRisk: days > 5,
          }
        })
      setExtraStageItems((prev) => {
        const existing = prev[stageId] ?? []
        const seen = new Set(existing.map((i) => i.id))
        const merged = [...existing, ...mapped.filter((i) => !seen.has(i.id))]
        return { ...prev, [stageId]: merged }
      })
      setStagePagination((prev) => ({
        ...prev,
        [stageId]: {
          nextCursor: payload.nextCursor ?? null,
          hasMore: Boolean(payload.hasMore && payload.nextCursor),
          total: typeof payload.total === "number" ? payload.total : null,
          loading: false,
          error: "",
        },
      }))
    } catch (err) {
      setStagePagination((prev) => ({
        ...prev,
        [stageId]: {
          nextCursor: current?.nextCursor ?? null,
          hasMore: current?.hasMore ?? true,
          total: current?.total ?? null,
          loading: false,
          error: err instanceof Error ? err.message : "Could not load more applications",
        },
      }))
    }
  }

  const columns = useMemo(() => {
    const grouped = new Map<string, PipelineCandidateItem[]>(pipelineStages.map((stage) => [stage.stageId, []]))
    const seenIds = new Set<string>()
    const query = searchQuery.trim().toLowerCase()
    for (const app of applicationsList) {
      if (!app.candidateId || (selectedJob && app.jobId !== selectedJob)) continue
      const name = app.candidateName || "Candidate"
      const stage = app.rawStage || "Applied"
      const skills = app.candidateSkills || []
      if (query && !matchesSearchQuery(query, [name, app.jobTitle, stage, ...skills])) continue
      const stageId = pipelineStageId(stage)
      const bucket = grouped.get(stageId)
      if (!bucket) continue
      const changed = app.stageChangedAt ? Date.parse(app.stageChangedAt) : NaN
      const days = Number.isFinite(changed) ? Math.max(0, Math.floor((Date.now() - changed) / 86_400_000)) : 0
      seenIds.add(app.id)
      bucket.push({
        id: app.id,
        candidateId: app.candidateId,
        resumeId: app.resumeId,
        name,
        role: app.jobTitle,
        city: app.candidateCity || "",
        exp: app.candidateExperience || "",
        match: app.matchScore ?? 0,
        skills,
        notice: app.candidateNotice || "Not provided",
        stage,
        daysInStage: days,
        stageChangedAt: app.stageChangedAt,
        lastActivityText: app.updatedAgo || app.updatedText || "",
        slaRisk: days > 5,
      })
    }
    for (const stage of pipelineStages) {
      const extras = extraStageItems[stage.stageId]
      if (!extras?.length) continue
      const bucket = grouped.get(stage.stageId)
      if (!bucket) continue
      for (const item of extras) {
        if (seenIds.has(item.id)) continue
        if (query && !matchesSearchQuery(query, [item.name, item.role, item.stage, ...item.skills])) continue
        seenIds.add(item.id)
        bucket.push(item)
      }
    }
    return pipelineStages.map((stage) => ({ ...stage, items: grouped.get(stage.stageId) || [] }))
  }, [applicationsList, extraStageItems, selectedJob, searchQuery])

  const performStageMove = async (candidate: PipelineCandidateItem, targetStage: string) => {
    const ok = await updateApplicationStage(candidate.id, targetStage)
    if (ok) {
      setStageAnnouncement(`Moved ${candidate.name} from ${candidate.stage} to ${targetStage}.`)
      setPendingMoves((prev) => {
        if (!(candidate.id in prev)) return prev
        const next = { ...prev }
        delete next[candidate.id]
        return next
      })
    } else {
      setStageAnnouncement(`Could not move ${candidate.name} to ${targetStage}.`)
    }
    return ok
  }

  const move = (candidate: PipelineCandidateItem, from: number, to: number) => {
    if (from === to || !columns[to]) return
    const fromCol = columns[from]
    const toCol = columns[to]
    if (!fromCol || !toCol) return
    // MC-057: Require a specific reason when reopening a closed/rejected/withdrawn application.
    if (
      CLOSED_REOPEN_STAGE_IDS.has(fromCol.stageId) &&
      !CLOSED_REOPEN_STAGE_IDS.has(toCol.stageId)
    ) {
      setReopenReason("")
      setReopenError("")
      setReopenRequest({
        candidate,
        fromStage: fromCol.name,
        toStage: toCol.name,
      })
      return
    }
    void performStageMove(candidate, toCol.name)
  }

  const confirmReopenMove = async () => {
    if (!reopenRequest) return
    const trimmedReason = reopenReason.trim()
    if (!trimmedReason) {
      setReopenError("Please provide a specific reason for reopening this application.")
      return
    }
    setReopenSubmitting(true)
    setReopenError("")
    const author = user?.fullName || user?.email || "Recruiter"
    const timestamp = new Date().toISOString()
    const auditNote = `[Reopened: ${reopenRequest.fromStage} → ${reopenRequest.toStage}] Reason: ${trimmedReason} — Author: ${author} (${timestamp})`
    const ok = await updateApplicationStage(reopenRequest.candidate.id, reopenRequest.toStage)
    if (!ok) {
      setReopenSubmitting(false)
      setReopenError(
        `Could not reopen application from "${reopenRequest.fromStage}" to "${reopenRequest.toStage}".`,
      )
      return
    }
    await addApplicationNote(
      reopenRequest.candidate.candidateId,
      reopenRequest.candidate.id,
      auditNote,
    )
    setStageAnnouncement(
      `Reopened ${reopenRequest.candidate.name} from ${reopenRequest.fromStage} to ${reopenRequest.toStage}.`,
    )
    setPendingMoves((prev) => {
      if (!(reopenRequest.candidate.id in prev)) return prev
      const next = { ...prev }
      delete next[reopenRequest.candidate.id]
      return next
    })
    setReopenSubmitting(false)
    setReopenRequest(null)
    setReopenReason("")
  }

  const advanceCandidate = (candidate: PipelineCandidateItem, currentColumnIndex: number) => {
    if (currentColumnIndex < 11) move(candidate, currentColumnIndex, currentColumnIndex + 1)
  }

  // MC-051: Detect external stage changes while the Kanban drawer is open.
  const liveDrawerApp = drawer
    ? applicationsList.find((app) => app.id === drawer.id)
    : undefined
  const liveDrawerStage = liveDrawerApp?.rawStage || "Applied"
  const hasDrawerStageConflict = Boolean(
    drawer &&
      liveDrawerApp &&
      pipelineStageId(liveDrawerStage) !== pipelineStageId(drawer.stage),
  )
  const reloadDrawerSnapshot = () => {
    if (!drawer || !liveDrawerApp) return
    const changed = liveDrawerApp.stageChangedAt ? Date.parse(liveDrawerApp.stageChangedAt) : NaN
    const days = Number.isFinite(changed)
      ? Math.max(0, Math.floor((Date.now() - changed) / 86_400_000))
      : 0
    setDrawer({
      ...drawer,
      stage: liveDrawerStage,
      daysInStage: days,
      stageChangedAt: liveDrawerApp.stageChangedAt,
      lastActivityText: liveDrawerApp.updatedAgo || liveDrawerApp.updatedText || drawer.lastActivityText,
      slaRisk: days > 5,
    })
    setStageAnnouncement(`Reloaded ${drawer.name} at stage ${liveDrawerStage}.`)
  }

  const allCandidatesCount = columns.reduce((acc, col) => acc + col.items.length, 0)
  const slaRiskCount = columns.reduce((acc, col) => acc + col.items.filter((item) => item.slaRisk).length, 0)
  const flatVisibleItems = useMemo(() => columns.flatMap((col) => col.items), [columns])
  const noNextActionItems = useMemo(
    () => flatVisibleItems.filter((item) => !nextActionByApp[item.id] && !CLOSED_REOPEN_STAGE_IDS.has(pipelineStageId(item.stage))),
    [flatVisibleItems, nextActionByApp],
  )

  // MC-059: Candidates considered for another permitted opening in the same organization
  const permittedJobIds = useMemo(() => new Set(jobsList.map((j) => j.id)), [jobsList])
  const crossOpeningCandidates = useMemo(() => {
    const byCandidate = new Map<string, Array<{ appId: string; candidateName: string; jobId: string; jobTitle: string; stage: string }>>()
    for (const app of applicationsList) {
      if (!app.candidateId || !app.jobId || !permittedJobIds.has(app.jobId)) continue
      const list = byCandidate.get(app.candidateId) || []
      if (!list.some((x) => x.jobId === app.jobId)) {
        list.push({
          appId: app.id,
          candidateName: app.candidateName || "Candidate",
          jobId: app.jobId,
          jobTitle: app.jobTitle,
          stage: app.rawStage || app.stage || "Applied",
        })
      }
      byCandidate.set(app.candidateId, list)
    }
    const results: Array<{ candidateId: string; candidateName: string; roles: Array<{ appId: string; jobId: string; jobTitle: string; stage: string }> }> = []
    for (const [candidateId, roles] of byCandidate.entries()) {
      if (roles.length < 2) continue
      if (selectedJob && !roles.some((r) => r.jobId === selectedJob)) continue
      results.push({ candidateId, candidateName: roles[0].candidateName, roles })
    }
    return results
  }, [applicationsList, permittedJobIds, selectedJob])

  // MC-060: Compare stage aging for two hiring cohorts on the same job
  const cohortComparison = useMemo(() => {
    const scopedApps = applicationsList.filter((app) => Boolean(app.candidateId) && (!selectedJob || app.jobId === selectedJob))
    if (scopedApps.length === 0) return null
    const parsed = scopedApps.map((app) => {
      const ts = app.appliedDate ? Date.parse(app.appliedDate) : NaN
      const changedMs = app.stageChangedAt ? Date.parse(app.stageChangedAt) : NaN
      const days = Number.isFinite(changedMs) ? Math.max(0, Math.floor((Date.now() - changedMs) / 86_400_000)) : 0
      const pending = ["applied", "under_review", "assessment", "interview", "interview_round_1", "interview_round_2", "final_round"].includes(
        pipelineStageId(app.rawStage || app.stage || "Applied"),
      )
      return { app, ts: Number.isFinite(ts) ? ts : 0, days, pending }
    }).sort((a, b) => a.ts - b.ts)
    const cutoffMs = cohortCutoffDate ? Date.parse(cohortCutoffDate) : NaN
    const midIdx = Math.max(1, Math.floor(parsed.length / 2))
    const cohortA = Number.isFinite(cutoffMs)
      ? parsed.filter((x) => x.ts > 0 && x.ts < cutoffMs)
      : parsed.slice(0, midIdx)
    const cohortB = Number.isFinite(cutoffMs)
      ? parsed.filter((x) => x.ts === 0 || x.ts >= cutoffMs)
      : parsed.slice(midIdx)
    const summarize = (label: string, rows: typeof parsed) => ({
      label,
      count: rows.length,
      pendingCount: rows.filter((r) => r.pending).length,
      avgDays: rows.length > 0 ? Math.round((rows.reduce((s, r) => s + r.days, 0) / rows.length) * 10) / 10 : 0,
    })
    return {
      a: summarize(cohortCutoffDate ? `Before ${cohortCutoffDate}` : "Earlier cohort", cohortA),
      b: summarize(cohortCutoffDate ? `From ${cohortCutoffDate}` : "Recent cohort", cohortB),
    }
  }, [applicationsList, selectedJob, cohortCutoffDate])

  const stageGroups: Record<"screening" | "interviews" | "offers" | "closed", string[]> = {
    screening: ["applied", "under_review", "shortlisted", "assessment"],
    interviews: ["interview", "interview_round_1", "interview_round_2", "final_round"],
    offers: ["offer_extended", "offer_released"],
    closed: ["hired", "joined", "rejected", "withdrawn"],
  }

  return (
    <>
      <PageHeader
        eyebrow="Configurable Recruitment Operations"
        title="14-Stage Applicant Tracking Pipeline"
        description="End-to-end stage progression from Applied to Joined with automated SLA monitoring."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="secondary"
              className="text-xs h-8"
              onClick={() => {
                const url = window.location.href
                if (navigator.clipboard?.writeText) {
                  void navigator.clipboard.writeText(url)
                }
                setLinkCopied(true)
                window.setTimeout(() => setLinkCopied(false), 2000)
              }}
            >
              {linkCopied ? "Link copied!" : "Copy view link"}
            </Button>
            <div className="flex bg-gray-100 p-0.5 rounded-lg border border-gray-200">
              <button
                type="button"
                className={`px-3 py-1.5 text-xs font-bold rounded-md transition cursor-pointer ${
                  viewMode === "kanban" ? "bg-white text-gray-900 shadow-sm" : "text-gray-600"
                }`}
                onClick={() => setViewMode("kanban")}
              >
                Kanban View
              </button>
              <button
                type="button"
                className={`px-3 py-1.5 text-xs font-bold rounded-md transition cursor-pointer ${
                  viewMode === "table" ? "bg-white text-gray-900 shadow-sm" : "text-gray-600"
                }`}
                onClick={() => setViewMode("table")}
              >
                Table List View
              </button>
              <button
                type="button"
                className={`px-3 py-1.5 text-xs font-bold rounded-md transition cursor-pointer ${
                  viewMode === "no_action" ? "bg-white text-amber-800 shadow-sm" : "text-gray-600"
                }`}
                onClick={() => setViewMode("no_action")}
              >
                No next action ({noNextActionItems.length})
              </button>
            </div>
            <Button onClick={() => navigate("/employer/candidates")}>
              <Plus size={15} /> Add Candidate
            </Button>
          </div>
        }
      />

      {/* Requisition Selector & Pipeline Health */}
      <div className="pipeline-top flex-wrap gap-3">
        <div className="flex items-center gap-3">
          <Select
            value={selectedJob}
            onChange={(e) => setSelectedJob(e.target.value)}
            className="h-9 text-xs font-bold w-64 bg-white"
          >
            <option value="">All requisitions</option>
            {jobsList.map((job) => (
              <option key={job.id} value={job.id}>
                {job.title} ({job.location || "Location TBD"} · {job.applicants} apps)
              </option>
            ))}
          </Select>
          <span className="text-xs text-gray-500 font-medium">
            Total in Requisition: <strong>{allCandidatesCount} Active Candidates</strong>
          </span>
        </div>
        <Input
          placeholder="Search candidate, job, skill or stage"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          className="h-9 text-xs"
        />
        <div className="flex items-center gap-4 text-xs">
          <span>
            <span className="color-dot green" /> Pipeline candidates:{" "}
            <strong>{allCandidatesCount}</strong>
          </span>
          <span className="text-amber-700 font-medium">
            ⚠️ {slaRiskCount} {slaRiskCount === 1 ? "candidate" : "candidates"} at SLA risk
            (&gt;5 days in stage)
          </span>
        </div>
      </div>

      {/* 14-Stage Stage Progress Funnel Bar */}
      <div className="bg-white p-3 border border-gray-200 rounded-xl mb-4 overflow-x-auto">
        <div className="flex items-center gap-1 min-w-[900px] text-[11px]">
          {(() => {
            const funnelCols = columns.slice(0, 11)
            const maxStageCount = Math.max(1, ...funnelCols.map((c) => c.items.length))
            return funnelCols.map((col) => (
              <div key={col.stageId} className="flex-1 flex flex-col items-center">
                <div className="w-full h-1.5 bg-blue-100 rounded-full overflow-hidden mb-1">
                  <div
                    className="h-full bg-blue-600"
                    style={{ width: `${Math.min(100, (col.items.length / maxStageCount) * 100)}%` }}
                  />
                </div>
                <span className="text-gray-500 truncate max-w-[80px] font-medium">{col.name}</span>
                <strong className="text-gray-900 text-xs">{col.items.length}</strong>
              </div>
            ))
          })()}
        </div>
      </div>

      {/* Stage Group Tabs (reduces horizontal scroll across 14 stages) */}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "all", label: "All Stages (14)", stageIds: null },
              { id: "screening", label: "Screening", stageIds: stageGroups.screening },
              { id: "interviews", label: "Interviews", stageIds: stageGroups.interviews },
              { id: "offers", label: "Offers", stageIds: stageGroups.offers },
              { id: "closed", label: "Hired / Closed", stageIds: stageGroups.closed },
            ] as const
          ).map((tab) => {
            const count = tab.stageIds
              ? columns.filter((c) => (tab.stageIds as readonly string[]).includes(c.stageId)).reduce((s, c) => s + c.items.length, 0)
              : allCandidatesCount
            const active = stageGroup === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStageGroup(tab.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold border transition cursor-pointer ${
                  active
                    ? "bg-[#0369A1] text-white border-[#0369A1]"
                    : "bg-white text-gray-700 border-gray-200 hover:border-gray-300"
                }`}
              >
                {tab.label} ({count})
              </button>
            )
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowCrossOpening((v) => !v)}
            className={`px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
              showCrossOpening ? "bg-indigo-50 border-indigo-300 text-indigo-800" : "bg-white border-gray-200 text-gray-700"
            }`}
          >
            Other openings ({crossOpeningCandidates.length})
          </button>
          <button
            type="button"
            onClick={() => setShowCohortCompare((v) => !v)}
            className={`px-2.5 py-1 rounded-full text-xs font-semibold border cursor-pointer ${
              showCohortCompare ? "bg-emerald-50 border-emerald-300 text-emerald-800" : "bg-white border-gray-200 text-gray-700"
            }`}
          >
            Compare cohorts
          </button>
        </div>
      </div>

      {/* MC-059: Job-level list of candidates being considered for another permitted opening */}
      {showCrossOpening && (
        <Card className="p-3 mb-3 text-xs space-y-2">
          <div className="flex items-center justify-between">
            <strong className="text-gray-900">Candidates considered for another permitted opening</strong>
            <span className="text-[11px] text-gray-500">Scoped to roles you can access</span>
          </div>
          {crossOpeningCandidates.length === 0 ? (
            <p className="text-gray-500">No candidates are currently active across multiple permitted openings.</p>
          ) : (
            <div className="divide-y divide-gray-100">
              {crossOpeningCandidates.map((entry) => (
                <div key={entry.candidateId} className="py-2 flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-gray-900">{entry.candidateName}</strong>
                  <div className="flex flex-wrap gap-1.5">
                    {entry.roles.map((r) => (
                      <Badge key={r.appId} tone={r.jobId === selectedJob ? "blue" : "neutral"}>
                        {r.jobTitle} · {r.stage}
                      </Badge>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* MC-060: Compare stage aging for two hiring cohorts on the same job */}
      {showCohortCompare && (
        <Card className="p-3 mb-3 text-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-gray-900">Hiring cohort aging comparison</strong>
            <label className="flex items-center gap-1.5 text-[11px] text-gray-600">
              <span>Split date (optional):</span>
              <Input
                type="date"
                value={cohortCutoffDate}
                onChange={(e) => setCohortCutoffDate(e.target.value)}
                className="h-7 text-xs w-36 bg-white"
              />
            </label>
          </div>
          {!cohortComparison ? (
            <p className="text-gray-500">No applications available to compare for this selection.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {[cohortComparison.a, cohortComparison.b].map((cohort) => (
                <div key={cohort.label} className="rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-1">
                  <div className="font-bold text-gray-900">{cohort.label}</div>
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-700">
                    <span>Applications: <strong>{cohort.count}</strong></span>
                    <span>Pending decisions: <strong className={cohort.pendingCount > 0 ? "text-amber-700" : ""}>{cohort.pendingCount}</strong></span>
                    <span>Avg stage aging: <strong>{cohort.avgDays}d</strong></span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Screen-reader announcement region for keyboard stage moves (MC-313) */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {stageAnnouncement}
      </div>

      {/* VIEW 1: KANBAN BOARD (GROUPED OR ALL 14 COLUMNS) */}
      {viewMode === "kanban" && (
        <div className="kanban">
          {columns
            .map((col, ci) => ({ col, ci }))
            .filter(({ col }) => {
              if (stageGroup === "all") return true
              return stageGroups[stageGroup].includes(col.stageId)
            })
            .map(({ col, ci }) => (
            <section
              className="kanban-column"
              key={col.name}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const data = e.dataTransfer.getData("text/plain")
                if (!data) return
                const [id, from] = data.split("|")
                const fromCol = columns[Number(from)]
                const cand = fromCol?.items.find((x) => x.id === id)
                if (cand) move(cand, Number(from), ci)
              }}
            >
              <div className="kanban-head">
                <span>
                  <i className={`stage-dot s${ci % 8}`} />
                  <strong className="text-xs">{col.name}</strong>
                  <b>{col.items.length}</b>
                </span>
                <button
                  type="button"
                  onClick={() => toggleCollapseStage(col.stageId)}
                  className="text-[10px] font-semibold text-gray-500 hover:text-gray-900 cursor-pointer px-1"
                  aria-label={collapsedStageIds.includes(col.stageId) ? `Expand ${col.name}` : `Collapse ${col.name}`}
                >
                  {collapsedStageIds.includes(col.stageId) ? "Expand" : "Collapse"}
                </button>
              </div>

              {!collapsedStageIds.includes(col.stageId) && (
              <>
              <div className="kanban-stack">
                {col.items.map((c) => {
                  const split = getWaitingSplit(c.id, c.daysInStage)
                  const fact = missingFactByApp[c.id]
                  const hasOpenFact = Boolean(fact && !fact.answer)
                  return (
                  <article
                    className={`kanban-card ${c.slaRisk ? "border-amber-300 bg-amber-50/20" : ""}`}
                    draggable
                    role="button"
                    tabIndex={0}
                    onDragStart={(e) =>
                      e.dataTransfer.setData("text/plain", `${c.id}|${ci}`)
                    }
                    onClick={() => setDrawer(c)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault()
                        setDrawer(c)
                      }
                    }}
                    key={c.id}
                  >
                    <div className="drag-row">
                      <GripVertical size={14} />
                      <Badge tone={c.match > 90 ? "green" : "blue"}>
                        {c.match}% match
                      </Badge>
                      {c.slaRisk && (
                        <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-1.5 py-0.5 rounded">
                          SLA Alert
                        </span>
                      )}
                      {hasOpenFact && (
                        <span className="text-[10px] bg-indigo-100 text-indigo-800 font-bold px-1.5 py-0.5 rounded">
                          Fact requested
                        </span>
                      )}
                    </div>
                    <div className="candidate-mini">
                      <Avatar name={c.name} />
                      <span>
                        <strong>{c.name}</strong>
                        <small>{c.role}</small>
                      </span>
                    </div>
                    <div className="card-tags">
                      {c.skills.slice(0, 2).map((s) => (
                        <Badge key={s}>{s}</Badge>
                      ))}
                    </div>
                    <div className="kanban-foot">
                      <span>
                        <Clock3 size={12} /> {c.notice}
                      </span>
                      <span title={`Team: ${split.teamDays}d · Candidate: ${split.candidateDays}d (local split)`}>
                        Team {split.teamDays}d · Cand {split.candidateDays}d
                      </span>
                    </div>
                    {c.lastActivityText && (
                      <div className="mt-1 text-[10px] text-gray-500 flex items-center justify-between gap-2">
                        <span>Profile activity</span>
                        <span className="truncate">{c.lastActivityText}</span>
                      </div>
                    )}

                    {/* MC-313: Keyboard-accessible stage picker with preview before applying */}
                    <div
                      className="mt-2 pt-2 border-t border-gray-100 space-y-1.5"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      <select
                        aria-label={`Change stage for ${c.name}`}
                        value={pendingMoves[c.id] ?? ci}
                        onChange={(e) => {
                          const nextIdx = Number(e.target.value)
                          setPendingMoves((prev) => {
                            if (nextIdx === ci) {
                              const copy = { ...prev }
                              delete copy[c.id]
                              return copy
                            }
                            return { ...prev, [c.id]: nextIdx }
                          })
                        }}
                        className="h-7 w-full rounded-md border border-gray-200 bg-white px-2 text-[11px] font-medium text-gray-700 focus:border-[#0369A1] focus:outline-none"
                      >
                        {columns.map((stageCol, stageIdx) => (
                          <option key={stageCol.stageId} value={stageIdx}>
                            {stageIdx === ci ? `Current: ${stageCol.name}` : `Move to: ${stageCol.name}`}
                          </option>
                        ))}
                      </select>
                      {pendingMoves[c.id] !== undefined && pendingMoves[c.id] !== ci && columns[pendingMoves[c.id]] && (
                        <div className="flex items-center justify-between gap-1.5 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-[10px]">
                          <span className="truncate font-semibold text-sky-900">
                            {col.name} → {columns[pendingMoves[c.id]].name}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              className="rounded bg-[#0369A1] px-1.5 py-0.5 font-bold text-white hover:bg-[#075985] cursor-pointer"
                              onClick={() => move(c, ci, pendingMoves[c.id])}
                            >
                              Apply
                            </button>
                            <button
                              type="button"
                              className="rounded px-1 py-0.5 text-gray-600 hover:bg-white cursor-pointer"
                              onClick={() =>
                                setPendingMoves((prev) => {
                                  const copy = { ...prev }
                                  delete copy[c.id]
                                  return copy
                                })
                              }
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="mt-2 pt-2 border-t border-gray-100 flex items-center justify-between">
                      <button
                        type="button"
                        disabled={ci >= 11}
                        className="text-[11px] font-bold text-blue-600 hover:text-blue-800 cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation()
                          advanceCandidate(c, ci)
                        }}
                      >
                        Advance →
                      </button>
                      <button
                        type="button"
                        className="text-[11px] text-gray-400 hover:text-gray-700 cursor-pointer"
                        onClick={(e) => {
                          e.stopPropagation()
                          setDrawer(c)
                        }}
                      >
                        View profile
                      </button>
                    </div>
                  </article>
                  )
                })}
              </div>
              <div className="px-2 pb-2">
                {stagePagination[col.stageId]?.error && (
                  <p className="mb-1 text-[10px] text-rose-600">{stagePagination[col.stageId].error}</p>
                )}
                {stagePagination[col.stageId]?.hasMore !== false && (
                  <button
                    type="button"
                    disabled={Boolean(stagePagination[col.stageId]?.loading)}
                    onClick={() => void loadMoreStageApplications(col.name, col.stageId)}
                    className="w-full rounded-lg border border-dashed border-gray-300 bg-white/80 py-1.5 text-[11px] font-semibold text-gray-600 hover:border-[#0369A1] hover:text-[#0369A1] disabled:opacity-50 cursor-pointer transition"
                  >
                    {stagePagination[col.stageId]?.loading
                      ? "Loading…"
                      : stagePagination[col.stageId]?.total !== undefined &&
                          stagePagination[col.stageId]?.total !== null
                        ? `Load more (${col.items.length}/${stagePagination[col.stageId].total})`
                        : "Load more in stage"}
                  </button>
                )}
              </div>
              </>
              )}
            </section>
          ))}
        </div>
      )}

      {/* VIEW 2: TABLE LIST VIEW */}
      {viewMode === "table" && (
        <Card className="p-0 overflow-hidden">
          <div className="p-4 bg-white border-b border-gray-200 flex items-center justify-between">
            <Input
              placeholder="Search candidate by name, skill or stage..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="max-w-md h-8 text-xs"
            />
            <span className="text-xs text-gray-500 font-medium">
              Showing {allCandidatesCount} candidates across 14 recruitment stages
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-gray-600">
              <thead className="bg-gray-50 text-gray-800 font-bold uppercase text-[10px] tracking-wider border-b border-gray-200">
                <tr>
                  <th className="py-2.5 px-3">Candidate</th>
                  <th className="py-2.5 px-3">Current Stage</th>
                  <th className="py-2.5 px-3">Match</th>
                  <th className="py-2.5 px-3">Location</th>
                  <th className="py-2.5 px-3">Experience</th>
                  <th className="py-2.5 px-3">Notice</th>
                  <th className="py-2.5 px-3">Time in Stage</th>
                  <th className="py-2.5 px-3">Profile Activity</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {columns
                  .map((col, ci) => ({ col, ci }))
                  .filter(({ col }) => {
                    if (stageGroup === "all") return true
                    return stageGroups[stageGroup].includes(col.stageId)
                  })
                  .flatMap(({ col, ci }) =>
                    col.items.map((c) => (
                    <tr
                      key={c.id}
                      role="button"
                      tabIndex={0}
                      className="hover:bg-gray-50/70 transition cursor-pointer"
                      onClick={() => setDrawer(c)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault()
                          setDrawer(c)
                        }
                      }}
                    >
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2">
                          <Avatar name={c.name} size="sm" />
                          <div>
                            <strong className="text-gray-900 block">{c.name}</strong>
                            <span className="text-gray-400 text-[11px]">{c.role}</span>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <Badge tone={col.tone}>{col.name}</Badge>
                      </td>
                      <td className="py-3 px-3 font-bold text-purple-700">{c.match}%</td>
                      <td className="py-3 px-3">{c.city}</td>
                      <td className="py-3 px-3">{c.exp}</td>
                      <td className="py-3 px-3">{c.notice}</td>
                      <td className="py-3 px-3 font-medium">
                        <span
                          className={c.slaRisk ? "text-amber-700 font-bold" : "text-gray-600"}
                          title={c.stageChangedAt ? `Last stage change: ${new Date(c.stageChangedAt).toLocaleString()}` : undefined}
                        >
                          {c.daysInStage} days {c.slaRisk && "⚠️ SLA"}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-gray-500">
                        {c.lastActivityText || "—"}
                      </td>
                      <td className="py-3 px-3 text-right">
                        <Button
                          variant="secondary"
                          disabled={ci >= 11}
                          className="h-7 text-xs px-2.5"
                          onClick={(e) => {
                            e.stopPropagation()
                            advanceCandidate(c, ci)
                          }}
                        >
                          Advance Next Stage
                        </Button>
                      </td>
                    </tr>
                  )),
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* VIEW 3: COMPACT NO NEXT ACTION VIEW (MC-056) */}
      {viewMode === "no_action" && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <strong className="text-sm text-gray-900">Applications with no assigned next action (local)</strong>
              <p className="text-xs text-gray-500">Schedule a next action to immediately remove a row from this queue.</p>
            </div>
            <Badge tone={noNextActionItems.length > 0 ? "amber" : "green"}>
              {noNextActionItems.length} open
            </Badge>
          </div>
          {noNextActionItems.length === 0 ? (
            <p className="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg p-3">
              Every active application has an assigned next action.
            </p>
          ) : (
            <div className="divide-y divide-gray-100 border border-gray-200 rounded-xl overflow-hidden">
              {noNextActionItems.map((item) => (
                <div key={item.id} className="p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <strong className="text-gray-900">{item.name}</strong>
                    <span className="text-gray-500"> · {item.role} · {item.stage} ({item.daysInStage}d)</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Input
                      placeholder="e.g. Schedule tech screen"
                      value={inlineNextAction[item.id] || ""}
                      onChange={(e) => setInlineNextAction((prev) => ({ ...prev, [item.id]: e.target.value }))}
                      className="h-7 text-xs w-52"
                    />
                    <Button
                      className="h-7 text-xs px-2.5"
                      disabled={!(inlineNextAction[item.id] || "").trim()}
                      onClick={() => assignNextAction(item.id, inlineNextAction[item.id] || "")}
                    >
                      Save
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* DRAWER / DETAILS MODAL */}
      {drawer && (
        <div
          className="drawer-backdrop"
          role="button"
          tabIndex={0}
          aria-label="Close candidate drawer"
          onClick={() => setDrawer(null)}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault()
              setDrawer(null)
            }
          }}
        >
          <aside
            className="drawer"
            style={{ width: "min(1120px, 95vw)", maxWidth: "1120px", padding: 0, display: "flex", flexDirection: "column" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-head" style={{ padding: "16px 20px", borderBottom: "1px solid var(--border, #e2e8f0)", margin: 0 }}>
              <h2>Candidate Application Profile</h2>
              <Button variant="ghost" aria-label="Close candidate drawer" onClick={() => setDrawer(null)}>
                <X />
              </Button>
            </div>
            <div className="grid flex-1 grid-cols-1 overflow-hidden lg:grid-cols-[360px_1fr]">
              {/* Left Column: Snapshot, Notes & Actions */}
              <div className="overflow-y-auto border-b border-slate-200 p-5 lg:border-b-0 lg:border-r">
                {hasDrawerStageConflict && (
                  <div
                    role="alert"
                    className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900"
                  >
                    <div>
                      <p className="font-bold">Stage changed externally</p>
                      <p className="text-[11px] text-amber-800">
                        Opened at <strong>{drawer.stage}</strong>, now at <strong>{liveDrawerStage}</strong>. Reload before making another decision.
                      </p>
                    </div>
                    <Button
                      variant="secondary"
                      className="h-7 px-2.5 text-xs"
                      onClick={reloadDrawerSnapshot}
                    >
                      Reload
                    </Button>
                  </div>
                )}
                <div className="drawer-profile">
                  <Avatar name={drawer.name} size="lg" />
                  <h2>{drawer.name}</h2>
                  <p>
                    {drawer.role} · {drawer.city}
                  </p>
                  <Badge tone="green">{drawer.match}% AI match</Badge>
                </div>
                <div className="drawer-section">
                  <h3>Application Snapshot</h3>
                  <dl>
                    <div>
                      <dt>Experience</dt>
                      <dd>{drawer.exp || "Not provided"}</dd>
                    </div>
                    <div>
                      <dt>Notice period</dt>
                      <dd>{drawer.notice}</dd>
                    </div>
                    <div>
                      <dt>Current Stage</dt>
                      <dd>
                        <Badge tone="purple">{drawer.stage}</Badge>
                      </dd>
                    </div>
                    <div>
                      <dt>Time in stage</dt>
                      <dd title={drawer.stageChangedAt ? `Last stage change: ${new Date(drawer.stageChangedAt).toLocaleString()}` : undefined}>
                        {drawer.daysInStage} days
                        {drawer.stageChangedAt ? (
                          <span className="block text-[11px] font-normal text-slate-500">
                            Since {new Date(drawer.stageChangedAt).toLocaleDateString()}
                          </span>
                        ) : null}
                      </dd>
                    </div>
                    <div>
                      <dt>Waiting split (local)</dt>
                      <dd className="space-y-1.5">
                        {(() => {
                          const split = getWaitingSplit(drawer.id, drawer.daysInStage)
                          return (
                            <>
                              <div className="text-[11px] font-semibold">
                                Team: <span className="text-blue-700">{split.teamDays}d</span> · Candidate:{" "}
                                <span className="text-amber-700">{split.candidateDays}d</span>
                              </div>
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => updateWaitingSplit(drawer.id, "team", split.candidateDays)}
                                  className={`px-2 py-0.5 rounded text-[10px] border cursor-pointer ${split.waitingOn === "team" ? "bg-blue-600 text-white border-blue-600" : "bg-white border-gray-200"}`}
                                >
                                  Team
                                </button>
                                <button
                                  type="button"
                                  onClick={() => updateWaitingSplit(drawer.id, "candidate", split.candidateDays)}
                                  className={`px-2 py-0.5 rounded text-[10px] border cursor-pointer ${split.waitingOn === "candidate" ? "bg-amber-600 text-white border-amber-600" : "bg-white border-gray-200"}`}
                                >
                                  Candidate
                                </button>
                                <input
                                  type="number"
                                  min={0}
                                  max={drawer.daysInStage}
                                  aria-label="Days waiting on candidate"
                                  value={split.candidateDays}
                                  onChange={(e) =>
                                    updateWaitingSplit(
                                      drawer.id,
                                      split.waitingOn,
                                      Math.max(0, Math.min(drawer.daysInStage, Number(e.target.value) || 0)),
                                    )
                                  }
                                  className="w-14 h-6 rounded border border-gray-200 px-1.5 text-[11px]"
                                />
                                <span className="text-[10px] text-gray-500">cand. days</span>
                              </div>
                            </>
                          )
                        })()}
                      </dd>
                    </div>
                    <div>
                      <dt>Profile activity</dt>
                      <dd>{drawer.lastActivityText || "—"}</dd>
                    </div>
                  </dl>
                </div>
                <div className="drawer-section">
                  <h3>Missing-fact request (local)</h3>
                  {(() => {
                    const req = missingFactByApp[drawer.id]
                    if (!req) {
                      return (
                        <div className="flex gap-1.5">
                          <Input
                            placeholder="Ask one missing fact (stays in stage)…"
                            value={missingFactDraft}
                            onChange={(e) => setMissingFactDraft(e.target.value)}
                            className="h-8 text-xs"
                          />
                          <Button
                            variant="secondary"
                            className="h-8 text-xs"
                            disabled={!missingFactDraft.trim()}
                            onClick={() => saveMissingFactRequest(drawer.id, drawer.stage, missingFactDraft)}
                          >
                            Request
                          </Button>
                        </div>
                      )
                    }
                    return (
                      <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-2.5 text-xs space-y-1.5">
                        <div className="font-semibold text-indigo-950">{req.question}</div>
                        <div className="text-[11px] text-indigo-800">
                          Stage: {req.stage} · Requested by {req.requestedBy}
                        </div>
                        {req.answer ? (
                          <div className="rounded bg-white border border-emerald-200 p-2 text-emerald-900">
                            <strong>Closed on {req.stage}:</strong> {req.answer}
                          </div>
                        ) : (
                          <div className="flex gap-1.5">
                            <Input
                              placeholder="Record answer to close…"
                              value={missingFactAnswerDraft}
                              onChange={(e) => setMissingFactAnswerDraft(e.target.value)}
                              className="h-7 text-xs bg-white"
                            />
                            <Button
                              className="h-7 text-xs"
                              disabled={!missingFactAnswerDraft.trim()}
                              onClick={() => resolveMissingFactRequest(drawer.id, missingFactAnswerDraft)}
                            >
                              Close
                            </Button>
                          </div>
                        )}
                      </div>
                    )
                  })()}
                </div>
                <div className="drawer-section">
                  <h3>Internal Hiring Note</h3>
                  <div className="space-y-2">
                    {applicationsList.find((app) => app.id === drawer.id)?.notes?.map((note, index) => (
                      <p key={`${note}-${index}`} className="text-xs">{note}</p>
                    ))}
                  </div>
                  <textarea
                    aria-label="Internal evaluation notes"
                    className="textarea"
                    placeholder="Add private evaluation notes for recruiter squad…"
                    value={drawerNote}
                    onChange={(event) => setDrawerNote(event.target.value)}
                  />
                  <div className="flex flex-wrap gap-2 pt-2">
                    <Button disabled={!drawerNote.trim() || savingNote} onClick={async () => {
                      setSavingNote(true)
                      try {
                        const saved = await addApplicationNote(drawer.candidateId, drawer.id, drawerNote)
                        if (saved) setDrawerNote("")
                      } catch (err) {
                        console.warn("Failed to save evaluation note:", err)
                      } finally {
                        setSavingNote(false)
                      }
                    }}>{savingNote ? "Saving…" : "Save evaluation note"}</Button>
                    <Button variant="secondary" onClick={() => {
                      const qs = new URLSearchParams({ applicationId: drawer.id })
                      if (collapsedStageIds.length > 0) qs.set("collapsed", collapsedStageIds.join(","))
                      navigate(`/employer/candidates/${encodeURIComponent(drawer.candidateId)}?${qs.toString()}`)
                    }}>
                      Open candidate profile
                    </Button>
                  </div>
                </div>
              </div>

              {/* Right Column: Split-View Resume Viewer (Original PDF / Extracted Text) */}
              <div className="min-h-[460px] overflow-hidden">
                <ResumeSplitViewer candidateId={drawer.candidateId} preferredResumeId={drawer.resumeId} />
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* MC-057: Reopen Closed/Rejected/Withdrawn Application Modal */}
      <Modal
        open={Boolean(reopenRequest)}
        onClose={() => {
          if (reopenSubmitting) return
          setReopenRequest(null)
          setReopenReason("")
          setReopenError("")
        }}
        title="Reason required to reopen application"
      >
        {reopenRequest && (
          <div className="space-y-4">
            <p className="text-sm text-gray-700">
              Moving <strong>{reopenRequest.candidate.name}</strong> from{" "}
              <Badge tone="neutral">{reopenRequest.fromStage}</Badge> to{" "}
              <Badge tone="blue">{reopenRequest.toStage}</Badge> reopens a closed decision.
              Record a specific reason, which will be saved with your name and timestamp.
            </p>
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-gray-700" htmlFor="reopen-reason-input">
                Reopen reason (required)
              </label>
              <textarea
                id="reopen-reason-input"
                rows={3}
                value={reopenReason}
                onChange={(e) => {
                  setReopenReason(e.target.value)
                  if (reopenError) setReopenError("")
                }}
                placeholder="e.g., Candidate updated notice period and hiring manager requested re-interview."
                className="w-full rounded-xl border border-gray-300 px-3 py-2 text-xs text-gray-900 focus:border-[#0369A1] focus:outline-none"
              />
              <p className="text-[11px] text-gray-500">
                Recorded author: <strong>{user?.fullName || user?.email || "Recruiter"}</strong>
              </p>
            </div>
            {reopenError && (
              <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {reopenError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                disabled={reopenSubmitting}
                onClick={() => {
                  setReopenRequest(null)
                  setReopenReason("")
                  setReopenError("")
                }}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={reopenSubmitting || !reopenReason.trim()}
                onClick={() => void confirmReopenMove()}
              >
                {reopenSubmitting ? "Reopening..." : "Confirm Reopen"}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  )
}

interface ServerMessageItem {
  id: string
  senderRole: string
  body: string
  createdAt: string
}

interface ServerThreadSummary {
  id: string
  candidateId: string
  candidateName: string
  candidateHeadline?: string
  channel: string
  updatedAt: string
  messageCount: number
  lastMessage: ServerMessageItem | null
}

// MC-243: Local-only draft editing lease (cross-tab synced via localStorage)
interface DraftLease {
  holderId: string
  holderName: string
  expiresAt: number
  handoffRequestedBy?: string
}

const DRAFT_LEASE_TTL_MS = 2 * 60 * 1000
const leaseStorageKey = (candidateId: string) => `tn-inbox-draft-lease-v1-${candidateId}`

function readDraftLease(candidateId: string): DraftLease | null {
  try {
    const raw = localStorage.getItem(leaseStorageKey(candidateId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as DraftLease
    if (!parsed || typeof parsed.expiresAt !== "number" || parsed.expiresAt <= Date.now()) {
      localStorage.removeItem(leaseStorageKey(candidateId))
      return null
    }
    return parsed
  } catch {
    return null
  }
}

// MC-244: Local-only waiting-for item tracker per conversation
interface WaitingItem {
  item: string
  markedAt: string
  markedBy: string
}

const WAITING_STORAGE_KEY = "tn-inbox-waiting-v1"
const WAITING_PRESETS = [
  "ID / KYC document",
  "Signed offer letter",
  "Updated resume",
  "Interview availability",
  "Hiring manager decision",
]

function readWaitingMap(): Record<string, WaitingItem> {
  try {
    const raw = localStorage.getItem(WAITING_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, WaitingItem>) : {}
  } catch {
    return {}
  }
}

// MC-246: Local-only misfiled reply correction records
interface RefileRecord {
  targetAppId: string
  targetJobTitle: string
  fromJobLabel: string
  reason: string
  movedAt: string
  movedBy: string
}

const REFILE_STORAGE_KEY = "tn-inbox-refile-v1"

function readRefileMap(): Record<string, RefileRecord> {
  try {
    const raw = localStorage.getItem(REFILE_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, RefileRecord>) : {}
  } catch {
    return {}
  }
}

// MC-247: Detect automated absence / out-of-office replies
function isAutomatedAbsenceReply(text: string): boolean {
  return /\b(out of (the )?office|ooo|automatic reply|auto[- ]?reply|on vacation|on leave until|away from (my desk|the office)|limited access to (email|messages)|currently away|will respond when i return)\b/i.test(
    text,
  )
}

function formatElapsedCompact(ms: number): string {
  const totalMins = Math.max(1, Math.floor(ms / 60_000))
  if (totalMins < 60) return `${totalMins}m`
  const hrs = Math.floor(totalMins / 60)
  const mins = totalMins % 60
  if (hrs < 24) return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`
  const days = Math.floor(hrs / 24)
  return `${days}d ${hrs % 24}h`
}

// MC-248: Local-only message-anchored personal reminders (cancelled by genuine reply)
interface MessageReminder {
  candidateId: string
  messageId: string
  snippet: string
  remindAt: string
  createdAt: string
  createdBy: string
  status: "active" | "cancelled_by_reply" | "dismissed"
}

const REMINDERS_STORAGE_KEY = "tn-inbox-reminders-v1"

function readRemindersMap(): Record<string, MessageReminder> {
  try {
    const raw = localStorage.getItem(REMINDERS_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, MessageReminder>) : {}
  } catch {
    return {}
  }
}

// MC-250: Local-only thread owner map for handover summaries
interface ThreadOwnerRecord {
  ownerName: string
  previousOwner: string
  changedAt: string
}

const OWNER_STORAGE_KEY = "tn-inbox-owner-v1"

function readOwnerMap(): Record<string, ThreadOwnerRecord> {
  try {
    const raw = localStorage.getItem(OWNER_STORAGE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, ThreadOwnerRecord>) : {}
  } catch {
    return {}
  }
}

export function CommunicationPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const requestedCandidateId = searchParams.get("candidateId")
  const requestedApplicationId = searchParams.get("applicationId")
  const requestedMessageId = searchParams.get("messageId")
  const { user } = useAuth()
  const { candidatesList, applicationsList } = useAppState("candidates", "applications")
  const [selectedCandidateId, setSelectedCandidateId] = useState<string>(requestedCandidateId || "")
  const [selectedJobAppId, setSelectedJobAppId] = useState<string>(requestedApplicationId || "all")
  const [tab, setTab] = useState<"all" | "unread" | "replied">("all")
  const [search, setSearch] = useState("")
  const [message, setMessage] = useState("")
  const [deliverVia, setDeliverVia] = useState<"IN_APP" | "EMAIL" | "WHATSAPP">("IN_APP")
  const [serverThreads, setServerThreads] = useState<ServerThreadSummary[]>([])
  const [messagesByCandidate, setMessagesByCandidate] = useState<Record<string, ServerMessageItem[]>>({})
  const [cursorsByCandidate, setCursorsByCandidate] = useState<Record<string, { createdAt: string; id: string } | null>>({})
  const [hasMoreByCandidate, setHasMoreByCandidate] = useState<Record<string, boolean>>({})
  const [loadingEarlier, setLoadingEarlier] = useState(false)
  const [loadingThread, setLoadingThread] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState("")
  const [deliveryNotice, setDeliveryNotice] = useState("")
  const [privateNoteConfirmed, setPrivateNoteConfirmed] = useState(false)
  const [emailTemplates, setEmailTemplates] = useState<Array<{ key: string; name?: string; body: string }>>([])
  const [autoPaused, setAutoPaused] = useState<Record<string, boolean>>({})

  // MC-243: Editing lease state
  const tabSessionIdRef = useRef<string>(`tab-${Math.random().toString(36).slice(2, 8)}`)
  const currentActorId = `${user?.id || user?.email || "recruiter"}:${tabSessionIdRef.current}`
  const currentActorName = user?.fullName || user?.email || "Recruiter"
  const [activeLease, setActiveLease] = useState<DraftLease | null>(null)
  const [leaseNowTick, setLeaseNowTick] = useState(() => Date.now())

  // MC-244: Waiting-for document/decision tracker (local-only)
  const [waitingByCandidate, setWaitingByCandidate] = useState<Record<string, WaitingItem>>(() =>
    readWaitingMap(),
  )
  const [waitingInput, setWaitingInput] = useState("")

  // MC-246: Refile misfiled replies (local-only)
  const [refileByMessageId, setRefileByMessageId] = useState<Record<string, RefileRecord>>(() =>
    readRefileMap(),
  )
  const [refileTarget, setRefileTarget] = useState<{
    messageId: string
    fromJobLabel: string
    snippet: string
  } | null>(null)
  const [refileDestAppId, setRefileDestAppId] = useState("")
  const [refileReason, setRefileReason] = useState("")

  // MC-248: Personal reminders anchored to specific messages (local-only)
  const [remindersByMessageId, setRemindersByMessageId] = useState<Record<string, MessageReminder>>(() =>
    readRemindersMap(),
  )
  const [reminderTarget, setReminderTarget] = useState<{ messageId: string; snippet: string } | null>(null)
  const [reminderPresetHours, setReminderPresetHours] = useState<number>(24)

  // MC-249: Highlighted / copied message link state
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null)
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(requestedMessageId)

  // MC-250: Local-only thread ownership & handover summary
  const [ownerByCandidate, setOwnerByCandidate] = useState<Record<string, ThreadOwnerRecord>>(() =>
    readOwnerMap(),
  )
  const [newOwnerInput, setNewOwnerInput] = useState("")

  const fetchThreads = async (): Promise<boolean> => {
    try {
      const token = getToken()
      const res = await fetch("/api/messages/threads/me", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) return false
      const data = await res.json().catch(() => null)
      if (data && Array.isArray(data.threads)) {
        setServerThreads(data.threads)
      }
      return true
    } catch (err) {
      console.warn("[EmployerPages] fetch threads failed", err)
      return false
    }
  }

  useEffect(() => {
    let cancelled = false
    let pollDelay = 15_000
    let timerId: number | null = null
    const scheduleNext = () => {
      if (cancelled) return
      timerId = window.setTimeout(async () => {
        if (cancelled) return
        if (document.visibilityState === "visible" && navigator.onLine) {
          const ok = await fetchThreads()
          pollDelay = ok ? 15_000 : Math.min(pollDelay * 2, 120_000)
        }
        scheduleNext()
      }, pollDelay)
    }
    void fetchThreads().then((ok) => {
      pollDelay = ok ? 15_000 : 30_000
      scheduleNext()
    })
    const token = getToken()
    fetch("/api/email/templates", {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(20000),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.templates)) {
          setEmailTemplates(
            data.templates.filter((t: { body?: string }) => typeof t.body === "string" && t.body.trim()),
          )
        }
      })
      .catch((err) => {
        console.warn("[EmployerPages] load email templates failed", err)
      })
    return () => {
      cancelled = true
      if (timerId !== null) window.clearTimeout(timerId)
    }
  }, [])

  const threadMap = new Map(serverThreads.map((t) => [t.candidateId, t]))
  const chatMap = new Map<
    string,
    {
      id: string
      name: string
      role: string
      stage: string
      lastMsg: string
      time: string
      unread: boolean
      automated: boolean
      channel: string
    }
  >()

  for (const t of serverThreads) {
    chatMap.set(t.candidateId, {
      id: t.candidateId,
      name: t.candidateName,
      role: t.candidateHeadline || "Candidate",
      stage: "Active Thread",
      lastMsg: t.lastMessage?.body || "Conversation started",
      time: t.lastMessage ? new Date(t.lastMessage.createdAt).toLocaleDateString() : "Live",
      unread: t.lastMessage?.senderRole === "candidate",
      automated: false,
      channel: t.channel || "In-App",
    })
  }

  for (const c of candidatesList) {
    const existing = threadMap.get(c.id)
    if (!chatMap.has(c.id)) {
      chatMap.set(c.id, {
        id: c.id,
        name: c.name,
        role: c.role,
        stage: c.stage,
        lastMsg: existing?.lastMessage?.body || c.notes[0] || `Stage: ${c.stage}`,
        time: existing?.lastMessage ? new Date(existing.lastMessage.createdAt).toLocaleDateString() : "Ready",
        unread: existing?.lastMessage?.senderRole === "candidate",
        automated: false,
        channel: existing?.channel || "In-App",
      })
    } else {
      const entry = chatMap.get(c.id)!
      entry.role = c.role || entry.role
      entry.stage = c.stage || entry.stage
    }
  }

  const chats = Array.from(chatMap.values())
  const activeChat =
    chats.find((c) => c.id === selectedCandidateId) ||
    (requestedCandidateId ? chats.find((c) => c.id === requestedCandidateId) : undefined) ||
    chats[0]

  useEffect(() => {
    if (requestedCandidateId && chats.some((c) => c.id === requestedCandidateId)) {
      setSelectedCandidateId(requestedCandidateId)
    }
  }, [requestedCandidateId, candidatesList.length, serverThreads.length])

  useEffect(() => {
    if (requestedApplicationId && activeChat?.id === requestedCandidateId) {
      setSelectedJobAppId(requestedApplicationId)
    } else {
      setSelectedJobAppId("all")
    }
  }, [activeChat?.id, requestedApplicationId, requestedCandidateId])

  useEffect(() => {
    if (!activeChat || activeChat.id.startsWith("cand-")) return
    let cancelled = false
    setLoadingThread(true)
    setSendError("")
    const token = getToken()
    fetch(`/api/messages/${encodeURIComponent(activeChat.id)}`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: AbortSignal.timeout(20000),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data || !Array.isArray(data.messages)) return
        setMessagesByCandidate((prev) => ({ ...prev, [activeChat.id]: data.messages }))
        setHasMoreByCandidate((prev) => ({ ...prev, [activeChat.id]: Boolean(data.hasMore) }))
        setCursorsByCandidate((prev) => ({ ...prev, [activeChat.id]: data.nextCursor ?? null }))
        // Mark unread candidate messages as read on the server.
        const threadId = data.thread?.id
        if (threadId && activeChat.unread) {
          void fetch(`/api/messages/${encodeURIComponent(threadId)}/read`, {
            method: "PATCH",
            credentials: "include",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            signal: AbortSignal.timeout(20000),
          })
            .then((res) => {
              if (!res.ok) return
              setServerThreads((prev) =>
                prev.map((t) =>
                  t.candidateId === activeChat.id && t.lastMessage?.senderRole === "candidate"
                    ? { ...t, lastMessage: { ...t.lastMessage, senderRole: "candidate_read" } }
                    : t,
                ),
              )
            })
            .catch((err) => {
              console.warn("[EmployerPages] mark thread read failed", err)
            })
        }
      })
      .catch((err) => {
        if (!cancelled) console.warn("[EmployerPages] load thread messages failed", err)
      })
      .finally(() => {
        if (!cancelled) setLoadingThread(false)
      })
    return () => {
      cancelled = true
    }
  }, [activeChat?.id])

  // MC-243: Keep local editing lease synced across browser tabs and expiring cleanly
  useEffect(() => {
    const cid = activeChat?.id
    if (!cid) return
    setActiveLease(readDraftLease(cid))
    const onStorage = (e: StorageEvent) => {
      if (e.key === leaseStorageKey(cid)) {
        setActiveLease(readDraftLease(cid))
      } else if (e.key === WAITING_STORAGE_KEY) {
        setWaitingByCandidate(readWaitingMap())
      } else if (e.key === REFILE_STORAGE_KEY) {
        setRefileByMessageId(readRefileMap())
      } else if (e.key === REMINDERS_STORAGE_KEY) {
        setRemindersByMessageId(readRemindersMap())
      } else if (e.key === OWNER_STORAGE_KEY) {
        setOwnerByCandidate(readOwnerMap())
      }
    }
    window.addEventListener("storage", onStorage)
    const tick = window.setInterval(() => {
      setLeaseNowTick(Date.now())
      setActiveLease(readDraftLease(cid))
    }, 5000)
    return () => {
      window.removeEventListener("storage", onStorage)
      window.clearInterval(tick)
    }
  }, [activeChat?.id])

  // MC-249: Scroll to and highlight linked message when opening a shared URL
  useEffect(() => {
    if (!requestedMessageId || !activeChat) return
    const msgs = messagesByCandidate[activeChat.id] || []
    if (!msgs.some((m) => m.id === requestedMessageId)) return
    setHighlightedMessageId(requestedMessageId)
    const el = document.getElementById(`msg-${requestedMessageId}`)
    if (el) el.scrollIntoView({ behavior: "smooth", block: "center" })
    const timer = window.setTimeout(() => setHighlightedMessageId(null), 4000)
    return () => window.clearTimeout(timer)
  }, [requestedMessageId, activeChat?.id, messagesByCandidate])

  // MC-248: Auto-cancel active reminders when a genuine (non-OOO) candidate reply arrives
  useEffect(() => {
    const cid = activeChat?.id
    if (!cid) return
    const msgs = messagesByCandidate[cid] || []
    if (msgs.length === 0) return
    let changed = false
    const next = { ...remindersByMessageId }
    for (const [mid, rem] of Object.entries(next)) {
      if (rem.candidateId !== cid || rem.status !== "active") continue
      const remCreatedMs = new Date(rem.createdAt).getTime()
      const hasGenuineReply = msgs.some(
        (m) =>
          m.senderRole === "candidate" &&
          !isAutomatedAbsenceReply(m.body) &&
          new Date(m.createdAt).getTime() > remCreatedMs,
      )
      if (hasGenuineReply) {
        next[mid] = { ...rem, status: "cancelled_by_reply" }
        changed = true
      }
    }
    if (changed) {
      setRemindersByMessageId(next)
      try {
        localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(next))
      } catch {
        // ignore
      }
    }
  }, [activeChat?.id, messagesByCandidate])

  const acquireOrRefreshLease = (candidateId: string) => {
    const existing = readDraftLease(candidateId)
    if (existing && existing.holderId !== currentActorId) {
      setActiveLease(existing)
      return
    }
    const next: DraftLease = {
      holderId: currentActorId,
      holderName: currentActorName,
      expiresAt: Date.now() + DRAFT_LEASE_TTL_MS,
      handoffRequestedBy: existing?.handoffRequestedBy,
    }
    try {
      localStorage.setItem(leaseStorageKey(candidateId), JSON.stringify(next))
    } catch {
      // ignore storage quota errors
    }
    setActiveLease(next)
  }

  const releaseLease = (candidateId: string) => {
    try {
      localStorage.removeItem(leaseStorageKey(candidateId))
    } catch {
      // ignore
    }
    setActiveLease(null)
  }

  const requestLeaseHandoff = (candidateId: string) => {
    const existing = readDraftLease(candidateId)
    if (!existing) return
    const updated: DraftLease = {
      ...existing,
      handoffRequestedBy: currentActorName,
    }
    try {
      localStorage.setItem(leaseStorageKey(candidateId), JSON.stringify(updated))
    } catch {
      // ignore
    }
    setActiveLease(updated)
  }

  const saveWaitingItem = (candidateId: string, itemText: string) => {
    const trimmed = itemText.trim()
    if (!trimmed) return
    const next = {
      ...waitingByCandidate,
      [candidateId]: {
        item: trimmed,
        markedAt: new Date().toISOString(),
        markedBy: currentActorName,
      },
    }
    setWaitingByCandidate(next)
    setWaitingInput("")
    try {
      localStorage.setItem(WAITING_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
  }

  const clearWaitingItem = (candidateId: string) => {
    const next = { ...waitingByCandidate }
    delete next[candidateId]
    setWaitingByCandidate(next)
    try {
      localStorage.setItem(WAITING_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
  }

  const confirmRefileMessage = () => {
    if (!refileTarget || !refileDestAppId || !refileReason.trim()) return
    const destApp = activeCandidateApps.find((a) => a.id === refileDestAppId)
    if (!destApp) return
    const record: RefileRecord = {
      targetAppId: destApp.id,
      targetJobTitle: destApp.jobTitle,
      fromJobLabel: refileTarget.fromJobLabel || "General thread",
      reason: refileReason.trim(),
      movedAt: new Date().toISOString(),
      movedBy: currentActorName,
    }
    const next = { ...refileByMessageId, [refileTarget.messageId]: record }
    setRefileByMessageId(next)
    try {
      localStorage.setItem(REFILE_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
    setRefileTarget(null)
    setRefileDestAppId("")
    setRefileReason("")
  }

  const loadEarlierMessages = async () => {
    if (!activeChat || loadingEarlier) return
    const cursor = cursorsByCandidate[activeChat.id]
    if (!cursor) return
    setLoadingEarlier(true)
    try {
      const token = getToken()
      const params = new URLSearchParams({
        before: cursor.createdAt,
        beforeId: cursor.id,
        limit: "100",
      })
      const res = await fetch(
        `/api/messages/${encodeURIComponent(activeChat.id)}?${params.toString()}`,
        {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: AbortSignal.timeout(20000),
        },
      )
      const data = await res.json().catch(() => null)
      if (!res.ok || !data || !Array.isArray(data.messages)) return
      setMessagesByCandidate((prev) => ({
        ...prev,
        [activeChat.id]: [...data.messages, ...(prev[activeChat.id] || [])],
      }))
      setHasMoreByCandidate((prev) => ({ ...prev, [activeChat.id]: Boolean(data.hasMore) }))
      setCursorsByCandidate((prev) => ({ ...prev, [activeChat.id]: data.nextCursor ?? null }))
    } finally {
      setLoadingEarlier(false)
    }
  }

  if (chats.length === 0 || !activeChat) {
    return (
      <>
        <PageHeader
          eyebrow="Candidate engagement"
          title="Communication center"
          description="Manage consented In-App, WhatsApp, and Email conversations in one place."
        />
        <Card className="p-8">
          <EmptyState
            icon={<MessageSquare />}
            title="No candidate conversations yet"
            description="Conversations appear here once candidates are added to your talent pool or apply to a job."
            action={
              <Button onClick={() => navigate("/employer/candidates")}>
                View candidates
              </Button>
            }
          />
        </Card>
      </>
    )
  }

  const filteredChats = chats.filter((c) => {
    const tabOk =
      tab === "all" ||
      (tab === "unread" ? c.unread : threadMap.has(c.id))
    const qOk = c.name.toLowerCase().includes(search.toLowerCase()) || c.role.toLowerCase().includes(search.toLowerCase())
    return tabOk && qOk
  })
  const threadMessages = messagesByCandidate[activeChat.id] || []
  const activeCandidateApps = applicationsList.filter((app) => app.candidateId === activeChat.id)
  const hasMultipleActiveApps = activeCandidateApps.length > 1
  const selectedJobApp =
    selectedJobAppId !== "all"
      ? activeCandidateApps.find((app) => app.id === selectedJobAppId) ?? null
      : null

  const parseJobTaggedMessage = (body: string): { jobLabel: string | null; text: string } => {
    const match = body.match(/^\[Re:\s*([^\]]+)\]\s*/i)
    if (!match) return { jobLabel: null, text: body }
    return { jobLabel: match[1].trim(), text: body.slice(match[0].length) }
  }

  const parsedThreadMessages = threadMessages.map((m) => {
    const parsed = parseJobTaggedMessage(m.body)
    const refile = refileByMessageId[m.id] ?? null
    const matchedApp = refile
      ? activeCandidateApps.find((a) => a.id === refile.targetAppId) ?? null
      : parsed.jobLabel
      ? activeCandidateApps.find((a) => a.jobTitle.toLowerCase() === parsed.jobLabel!.toLowerCase()) ?? null
      : null
    const isAutoAbsence = m.senderRole === "candidate" && isAutomatedAbsenceReply(parsed.text)
    return {
      ...m,
      jobLabel: refile ? refile.targetJobTitle : parsed.jobLabel,
      displayBody: parsed.text,
      matchedAppId: refile ? refile.targetAppId : (matchedApp?.id ?? null),
      refileRecord: refile,
      isAutoAbsence,
    }
  })

  // MC-247: Candidate response timer ignores automated absence (OOO) replies
  const lastOutboundMsg = [...parsedThreadMessages]
    .reverse()
    .find((m) => m.senderRole !== "candidate")
  const genuineReplyAfterLastOutbound = lastOutboundMsg
    ? parsedThreadMessages.some(
        (m) =>
          m.senderRole === "candidate" &&
          !m.isAutoAbsence &&
          new Date(m.createdAt).getTime() > new Date(lastOutboundMsg.createdAt).getTime(),
      )
    : false
  const latestInboundMsg = [...parsedThreadMessages]
    .reverse()
    .find((m) => m.senderRole === "candidate")
  const responseTimerRunning = Boolean(lastOutboundMsg && !genuineReplyAfterLastOutbound)
  const responseTimerElapsedMs = lastOutboundMsg
    ? Math.max(0, leaseNowTick - new Date(lastOutboundMsg.createdAt).getTime())
    : 0
  const latestInboundIsOoo = Boolean(latestInboundMsg?.isAutoAbsence)

  // MC-243: Lease ownership flags
  const leaseHeldByOther = Boolean(
    activeLease && activeLease.holderId !== currentActorId && activeLease.expiresAt > leaseNowTick,
  )
  const leaseHeldBySelf = Boolean(
    activeLease && activeLease.holderId === currentActorId && activeLease.expiresAt > leaseNowTick,
  )
  const leaseSecondsLeft = activeLease
    ? Math.max(0, Math.ceil((activeLease.expiresAt - leaseNowTick) / 1000))
    : 0
  const activeWaiting = waitingByCandidate[activeChat.id] ?? null
  const threadCorrectionRecords = parsedThreadMessages
    .filter((m) => Boolean(m.refileRecord))
    .map((m) => ({ id: m.id, ...m.refileRecord! }))

  // MC-250: Handover summary when thread owner changes
  const activeOwnerRecord = ownerByCandidate[activeChat.id] ?? null
  const currentOwnerName = activeOwnerRecord?.ownerName || user?.fullName || "Recruiter"
  const lastUnansweredQuestion = (() => {
    for (let i = parsedThreadMessages.length - 1; i >= 0; i -= 1) {
      const m = parsedThreadMessages[i]
      if (m.senderRole === "candidate" && !m.isAutoAbsence) {
        const hasLaterOutbound = parsedThreadMessages
          .slice(i + 1)
          .some((later) => later.senderRole !== "candidate")
        if (!hasLaterOutbound && (m.displayBody.includes("?") || i === parsedThreadMessages.length - 1)) {
          return m.displayBody
        }
      }
    }
    return null
  })()
  const outstandingCommitment =
    activeWaiting?.item ||
    [...parsedThreadMessages]
      .reverse()
      .find(
        (m) =>
          m.senderRole !== "candidate" &&
          /\b(will send|follow up|get back|will share|send you|schedule|by tomorrow|by friday|by monday)\b/i.test(
            m.displayBody,
          ),
      )?.displayBody ||
    null

  const saveReminderForMessage = () => {
    if (!reminderTarget) return
    const createdAt = new Date().toISOString()
    const remindAt = new Date(Date.now() + reminderPresetHours * 3_600_000).toISOString()
    const next: Record<string, MessageReminder> = {
      ...remindersByMessageId,
      [reminderTarget.messageId]: {
        candidateId: activeChat.id,
        messageId: reminderTarget.messageId,
        snippet: reminderTarget.snippet,
        remindAt,
        createdAt,
        createdBy: currentActorName,
        status: "active",
      },
    }
    setRemindersByMessageId(next)
    try {
      localStorage.setItem(REMINDERS_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
    setReminderTarget(null)
  }

  const copyMessageLink = (messageId: string) => {
    const url = `${window.location.origin}/employer/messages?candidateId=${encodeURIComponent(activeChat.id)}&messageId=${encodeURIComponent(messageId)}`
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(url)
    }
    setCopiedMessageId(messageId)
    window.setTimeout(() => setCopiedMessageId((prev) => (prev === messageId ? null : prev)), 2000)
  }

  const handleChangeThreadOwner = (nextOwner: string) => {
    const trimmed = nextOwner.trim()
    if (!trimmed || trimmed === currentOwnerName) return
    const record: ThreadOwnerRecord = {
      ownerName: trimmed,
      previousOwner: currentOwnerName,
      changedAt: new Date().toISOString(),
    }
    const next = { ...ownerByCandidate, [activeChat.id]: record }
    setOwnerByCandidate(next)
    setNewOwnerInput("")
    try {
      localStorage.setItem(OWNER_STORAGE_KEY, JSON.stringify(next))
    } catch {
      // ignore
    }
  }

  const visibleMessages = selectedJobApp
    ? parsedThreadMessages.filter(
        (m) =>
          m.matchedAppId === selectedJobApp.id ||
          (m.jobLabel && m.jobLabel.toLowerCase() === selectedJobApp.jobTitle.toLowerCase()),
      )
    : parsedThreadMessages

  const privateNoteMarkerMatch = message.match(
    /\b(internal[- ]only|private note|do not share|confidential|recruiter note|internal note|not for candidate|off the record)\b|\[internal\]|\[private\]/i,
  )
  const activeCandidateNotes = candidatesList.find((c) => c.id === activeChat.id)?.notes || []
  const matchesSavedPrivateNote =
    message.trim().length >= 12 &&
    activeCandidateNotes.some((n) => n.trim().length >= 12 && message.toLowerCase().includes(n.trim().toLowerCase()))
  const privateNoteWarning = privateNoteMarkerMatch
    ? `Possible internal note marker detected ("${privateNoteMarkerMatch[0]}").`
    : matchesSavedPrivateNote
    ? "This text matches a saved internal recruiter note for this candidate."
    : ""

  const sendCurrentMessage = async () => {
    const trimmed = message.trim()
    if (!trimmed || sending) return
    if (privateNoteWarning && !privateNoteConfirmed) {
      setSendError("Confirm that you reviewed the private-note warning before sending externally.")
      return
    }
    const targetCandidateId = activeChat.id
    if (targetCandidateId.startsWith("cand-")) {
      setSendError("This candidate is not saved on the server yet.")
      return
    }
    setSending(true)
    setSendError("")
    setDeliveryNotice("")
    const outgoingBody =
      selectedJobApp && !/^\[Re:\s*[^\]]+\]/i.test(trimmed)
        ? `[Re: ${selectedJobApp.jobTitle}] ${trimmed}`
        : trimmed
    try {
      const token = getToken()
      const res = await fetch("/api/messages", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          candidateId: targetCandidateId,
          body: outgoingBody,
          channel: deliverVia === "WHATSAPP" ? "WhatsApp" : deliverVia === "EMAIL" ? "Email" : "In-App",
          deliverVia,
        }),
        signal: AbortSignal.timeout(20000),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        setSendError(payload.error || "Unable to send message")
        return
      }
      if (payload.message) {
        setMessagesByCandidate((prev) => ({
          ...prev,
          [targetCandidateId]: [...(prev[targetCandidateId] || []), payload.message],
        }))
        setServerThreads((prev) => {
          const exists = prev.some((t) => t.candidateId === targetCandidateId)
          if (!exists) {
            return [
              {
                id: payload.thread?.id || `local-${targetCandidateId}`,
                candidateId: targetCandidateId,
                candidateName: activeChat?.name || "Candidate",
                candidateHeadline: activeChat?.role || "",
                channel: deliverVia === "WHATSAPP" ? "WhatsApp" : deliverVia === "EMAIL" ? "Email" : "In-App",
                lastMessage: payload.message,
                updatedAt: payload.message.createdAt,
                messageCount: 1,
              },
              ...prev,
            ]
          }
          return prev.map((t) =>
            t.candidateId === targetCandidateId
              ? { ...t, lastMessage: payload.message, updatedAt: payload.message.createdAt }
              : t,
          )
        })
      }
      if (deliverVia !== "IN_APP" && payload.delivery && payload.delivery.status !== "SENT") {
        setDeliveryNotice(
          `Saved in-app, but ${deliverVia} delivery was ${payload.delivery.status.toLowerCase()}${payload.delivery.error ? `: ${payload.delivery.error}` : "."}`,
        )
      }
      setMessage("")
      setPrivateNoteConfirmed(false)
      releaseLease(targetCandidateId)
    } catch {
      setSendError("Network error while sending message")
    } finally {
      setSending(false)
    }
  }

  return (
    <>
      <PageHeader
        eyebrow="Candidate engagement"
        title="Communication center"
        description="Manage consented In-App, WhatsApp, and Email conversations in one place."
      />
      <Card className="chat-shell">
        <aside className="chat-list">
          <div className="chat-search">
            <Search />
            <Input
              placeholder="Search conversations…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="chat-tabs">
            {(["all", "unread", "replied"] as const).map((t) => (
              <Button
                key={t}
                variant="ghost"
                className={tab === t ? "tab-active" : ""}
                onClick={() => setTab(t)}
              >
                {t === "all" ? "All" : t === "unread" ? "Unread" : "Active Threads"}
              </Button>
            ))}
          </div>
          {filteredChats.map((c) => {
            const activeAppCount = applicationsList.filter((a) => a.candidateId === c.id).length
            const waitingEntry = waitingByCandidate[c.id]
            const lastMsgOoo = isAutomatedAbsenceReply(c.lastMsg || "")
            return (
              <button
                type="button"
                className={`chat-item ${activeChat.id === c.id ? "active" : ""}`}
                onClick={() => setSelectedCandidateId(c.id)}
                key={c.id}
              >
                <Avatar name={c.name} />
                <span>
                  <strong>
                    {c.name}
                    <small>{c.time}</small>
                  </strong>
                  <b className="flex items-center gap-1.5 flex-wrap">
                    <span>{c.role}</span>
                    {activeAppCount > 1 && <Badge tone="blue">{activeAppCount} jobs</Badge>}
                    {lastMsgOoo && <Badge tone="neutral">OOO</Badge>}
                    {waitingEntry && <Badge tone="amber">Waiting: {waitingEntry.item}</Badge>}
                  </b>
                  <p>{c.lastMsg}</p>
                </span>
                {c.unread && <i />}
              </button>
            )
          })}
        </aside>
        <section className="conversation">
          <header>
            <Avatar name={activeChat.name} />
            <div>
              <strong>{activeChat.name}</strong>
              <span className="flex items-center gap-1.5 flex-wrap">
                <span className="color-dot green" /> Connected ·{" "}
                <Badge tone="green">{activeChat.channel}</Badge>
                {activeWaiting && (
                  <Badge tone="amber">Waiting: {activeWaiting.item}</Badge>
                )}
                {responseTimerRunning && (
                  <Badge tone={latestInboundIsOoo ? "amber" : "blue"}>
                    <Clock3 size={11} className="inline mr-1" />
                    Timer running: {formatElapsedCompact(responseTimerElapsedMs)}
                    {latestInboundIsOoo ? " (OOO ignored)" : ""}
                  </Badge>
                )}
              </span>
            </div>
            <div>
              <Button
                variant="secondary"
                onClick={() => navigate(`/employer/candidates/${activeChat.id}`)}
              >
                <UserCheck /> View candidate
              </Button>
            </div>
          </header>
          {hasMultipleActiveApps && (
            <div className="px-4 py-2 border-b border-gray-200 bg-gray-50 flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-semibold text-gray-500 mr-1">Job thread:</span>
              <button
                type="button"
                onClick={() => setSelectedJobAppId("all")}
                className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer ${
                  selectedJobAppId === "all"
                    ? "bg-blue-600 text-white border-blue-600"
                    : "bg-white text-gray-700 border-gray-200"
                }`}
              >
                All jobs ({activeCandidateApps.length})
              </button>
              {activeCandidateApps.map((app) => (
                <button
                  key={app.id}
                  type="button"
                  onClick={() => setSelectedJobAppId(app.id)}
                  className={`px-2.5 py-1 rounded-full text-[11px] font-medium border cursor-pointer ${
                    selectedJobAppId === app.id
                      ? "bg-blue-600 text-white border-blue-600"
                      : "bg-white text-gray-700 border-gray-200"
                  }`}
                >
                  {app.jobTitle}
                </button>
              ))}
            </div>
          )}
          {activeOwnerRecord && (
            <div className="px-4 py-2.5 border-b border-indigo-200 bg-indigo-50/80 text-xs text-indigo-950 space-y-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <strong>
                  Handover summary (local): {activeOwnerRecord.previousOwner} → {activeOwnerRecord.ownerName}
                </strong>
                <span className="text-[10px] opacity-75">
                  {new Date(activeOwnerRecord.changedAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                </span>
              </div>
              <div className="text-[11px]">
                <strong>Last unanswered question:</strong>{" "}
                {lastUnansweredQuestion || "None detected."}
              </div>
              <div className="text-[11px]">
                <strong>Outstanding commitment:</strong>{" "}
                {outstandingCommitment || "None recorded."}
              </div>
            </div>
          )}
          <div className="messages">
            {hasMoreByCandidate[activeChat.id] && (
              <div className="text-center py-2">
                <Button
                  variant="ghost"
                  className="text-xs"
                  disabled={loadingEarlier}
                  onClick={() => void loadEarlierMessages()}
                >
                  {loadingEarlier ? "Loading…" : "Load earlier messages"}
                </Button>
              </div>
            )}
            {loadingThread && threadMessages.length === 0 && (
              <div className="message inbound">
                <p>Loading conversation…</p>
              </div>
            )}
            {!loadingThread && threadMessages.length === 0 && (
              <div className="message inbound">
                <p>{activeChat.lastMsg}</p>
              </div>
            )}
            {!loadingThread && threadMessages.length > 0 && visibleMessages.length === 0 && selectedJobApp && (
              <div className="message inbound">
                <p>
                  No messages tagged for <strong>{selectedJobApp.jobTitle}</strong> yet. Replies sent here will be labeled under this role.
                </p>
              </div>
            )}
            {visibleMessages.map((m, idx) => {
              const prevGroup = idx > 0 ? (visibleMessages[idx - 1].jobLabel || "General thread") : null
              const currentGroup = m.jobLabel || "General thread"
              const showGroupDivider = hasMultipleActiveApps && !selectedJobApp && currentGroup !== prevGroup
              return (
                <div key={m.id} className="contents">
                  {showGroupDivider && (
                    <div className="text-center my-2">
                      <span className="inline-block px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                        {currentGroup}
                      </span>
                    </div>
                  )}
                  <div
                    id={`msg-${m.id}`}
                    className={`message ${m.senderRole === "candidate" ? "inbound" : "outbound"} ${
                      highlightedMessageId === m.id ? "ring-2 ring-blue-500 ring-offset-1" : ""
                    }`}
                  >
                    <div className="mb-1 flex items-center gap-1.5 flex-wrap">
                      {m.jobLabel && <Badge tone="blue">{m.jobLabel}</Badge>}
                      {m.isAutoAbsence && (
                        <Badge tone="neutral">Auto-reply (OOO) · timer keeps running</Badge>
                      )}
                      {remindersByMessageId[m.id]?.status === "active" && (
                        <Badge tone="amber">
                          Reminder set · {new Date(remindersByMessageId[m.id].remindAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                        </Badge>
                      )}
                      {remindersByMessageId[m.id]?.status === "cancelled_by_reply" && (
                        <Badge tone="green">Reminder cancelled after reply</Badge>
                      )}
                      {m.senderRole !== "candidate" && (
                        <button
                          type="button"
                          onClick={() => {
                            setReminderPresetHours(24)
                            setReminderTarget({ messageId: m.id, snippet: m.displayBody.slice(0, 100) })
                          }}
                          className="text-[10px] font-semibold text-gray-500 hover:text-amber-700 underline cursor-pointer"
                        >
                          Remind me
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => copyMessageLink(m.id)}
                        className="text-[10px] font-semibold text-gray-500 hover:text-blue-700 underline cursor-pointer"
                      >
                        {copiedMessageId === m.id ? "Copied link!" : "Copy link"}
                      </button>
                      {activeCandidateApps.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setRefileTarget({
                              messageId: m.id,
                              fromJobLabel: m.jobLabel || "General thread",
                              snippet: m.displayBody.slice(0, 120),
                            })
                            const fallbackDest =
                              activeCandidateApps.find((a) => a.id !== m.matchedAppId)?.id ||
                              activeCandidateApps[0].id
                            setRefileDestAppId(fallbackDest)
                            setRefileReason("")
                          }}
                          className="text-[10px] font-semibold text-gray-500 hover:text-blue-700 underline cursor-pointer"
                        >
                          Move to job
                        </button>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap">{m.displayBody}</p>
                    {m.refileRecord && (
                      <div className="mt-1.5 rounded border border-indigo-200 bg-indigo-50 px-2 py-1 text-[10px] text-indigo-900">
                        <strong>Correction record (local):</strong> Moved from{" "}
                        {m.refileRecord.fromJobLabel} → {m.refileRecord.targetJobTitle} · Reason:{" "}
                        &ldquo;{m.refileRecord.reason}&rdquo; ·{" "}
                        {new Date(m.refileRecord.movedAt).toLocaleString([], {
                          month: "short",
                          day: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </div>
                    )}
                    <small>
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} ·{" "}
                      {m.senderRole === "candidate"
                        ? m.isAutoAbsence
                          ? "Automated absence reply"
                          : "Candidate"
                        : "Recruiter"}
                    </small>
                  </div>
                </div>
              )
            })}
          </div>
          <footer>
            {leaseHeldByOther && activeLease && (
              <div
                role="status"
                className="mb-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-center justify-between gap-2 flex-wrap"
              >
                <span>
                  <strong>{activeLease.holderName}</strong> is currently drafting a reply (local
                  editing lease expires in {leaseSecondsLeft}s).
                  {activeLease.handoffRequestedBy && (
                    <> Handoff requested by <strong>{activeLease.handoffRequestedBy}</strong>.</>
                  )}
                </span>
                <Button
                  variant="secondary"
                  className="text-[11px] px-2 py-1"
                  onClick={() => requestLeaseHandoff(activeChat.id)}
                >
                  {activeLease.handoffRequestedBy === currentActorName
                    ? "Handoff requested"
                    : "Request handoff"}
                </Button>
              </div>
            )}
            {leaseHeldBySelf && activeLease && (
              <div className="mb-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-1.5 text-[11px] text-blue-900 flex items-center justify-between gap-2 flex-wrap">
                <span>
                  Editing lease active (local, {leaseSecondsLeft}s remaining).
                  {activeLease.handoffRequestedBy && (
                    <>
                      {" "}
                      <strong>{activeLease.handoffRequestedBy}</strong> requested a handoff.
                    </>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => releaseLease(activeChat.id)}
                  className="font-semibold underline hover:text-blue-700 cursor-pointer"
                >
                  {activeLease.handoffRequestedBy ? "Hand off draft" : "Release lease"}
                </button>
              </div>
            )}
            {sendError && (
              <div className="text-xs text-rose-600 font-semibold mb-1.5">{sendError}</div>
            )}
            {deliveryNotice && (
              <div className="text-xs text-amber-700 font-medium mb-1.5" role="status">{deliveryNotice}</div>
            )}
            {privateNoteWarning && (
              <div
                role="alert"
                className="mb-2 rounded-xl border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1.5"
              >
                <div className="flex items-start gap-2">
                  <CircleAlert size={14} className="mt-0.5 shrink-0 text-amber-600" />
                  <span>
                    <strong>Warning — check before sending externally:</strong> {privateNoteWarning}
                  </span>
                </div>
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={privateNoteConfirmed}
                    onChange={(e) => {
                      setPrivateNoteConfirmed(e.target.checked)
                      if (e.target.checked) setSendError("")
                    }}
                  />
                  I confirm this message is safe to send to the candidate ({deliverVia === "IN_APP" ? "In-App" : deliverVia === "EMAIL" ? "Email" : "WhatsApp"}).
                </label>
              </div>
            )}
            <div>
              <Button
                variant="ghost"
                aria-label="Attach template"
                onClick={() =>
                  setMessage(
                    `Hi ${activeChat.name.split(" ")[0]}, here is the interview prep guide and calendar link for your ${activeChat.role} round.`,
                  )
                }
              >
                <Plus />
              </Button>
              <Input
                value={message}
                onChange={(e) => {
                  const val = e.target.value
                  setMessage(val)
                  setPrivateNoteConfirmed(false)
                  if (val.trim()) acquireOrRefreshLease(activeChat.id)
                  else if (leaseHeldBySelf) releaseLease(activeChat.id)
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void sendCurrentMessage()
                }}
                placeholder="Write a message…"
                aria-label="Message text"
              />
              <Button
                aria-label="Send message"
                disabled={sending || !message.trim() || (Boolean(privateNoteWarning) && !privateNoteConfirmed)}
                onClick={() => void sendCurrentMessage()}
              >
                <Send />
              </Button>
            </div>
            <small className="flex items-center justify-between gap-2 flex-wrap">
              <span className="flex items-center gap-1.5">
                Channel:
                {(["IN_APP", "EMAIL", "WHATSAPP"] as const).map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setDeliverVia(ch)}
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer ${
                      deliverVia === ch
                        ? "bg-blue-600 text-white border-blue-600"
                        : "bg-white text-gray-600 border-gray-200"
                    }`}
                  >
                    {ch === "IN_APP" ? "In-App" : ch === "EMAIL" ? "Email" : "WhatsApp"}
                  </button>
                ))}
              </span>
              <Button
                variant="ghost"
                onClick={() => {
                  const tpl = emailTemplates[0]
                  if (tpl?.body) {
                    setMessage(
                      tpl.body
                        .replace(/\{\{\s*candidateName\s*\}\}/gi, activeChat.name.split(" ")[0])
                        .replace(/\{\{\s*roleTitle\s*\}\}/gi, activeChat.role),
                    )
                    return
                  }
                  setMessage(
                    `Hi ${activeChat.name.split(" ")[0]}, can we confirm your availability for a 45-min panel interview this week?`,
                  )
                }}
              >
                {emailTemplates.length > 0 ? "Insert org template" : "Use template"}
              </Button>
            </small>
          </footer>
        </section>
        <aside className="chat-context">
          <h3>Conversation details</h3>
          <div className="channel-card">
            <MessageCircle />
            <span>
              <strong>{activeChat.channel}</strong>
              <small>Active channel</small>
            </span>
            <Badge tone="green">Consented</Badge>
          </div>
          <h3>Automation</h3>
          <div className="automation-card">
            <span>
              <Sparkles /> Interview scheduling
            </span>
            <p>
              {autoPaused[activeChat.id]
                ? "Human takeover is active. Automated replies are paused."
                : "Autonomous scheduling assistant is active for this thread."}
            </p>
            <Button
              variant="secondary"
              onClick={() =>
                setAutoPaused((prev) => ({
                  ...prev,
                  [activeChat.id]: !prev[activeChat.id],
                }))
              }
            >
              {autoPaused[activeChat.id] ? "Resume automation" : "Pause automation"}
            </Button>
          </div>
          <h3>Waiting for (local)</h3>
          <div className="space-y-2 mb-4">
            {activeWaiting ? (
              <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 space-y-1.5">
                <div className="font-semibold">Outstanding: {activeWaiting.item}</div>
                <div className="text-[11px] opacity-80">
                  Marked by {activeWaiting.markedBy} ·{" "}
                  {new Date(activeWaiting.markedAt).toLocaleDateString()}
                </div>
                <Button
                  variant="secondary"
                  className="w-full text-[11px]"
                  onClick={() => clearWaitingItem(activeChat.id)}
                >
                  <Check size={12} /> Mark supplied &amp; clear
                </Button>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap gap-1">
                  {WAITING_PRESETS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => saveWaitingItem(activeChat.id, preset)}
                      className="px-2 py-0.5 rounded border border-gray-200 bg-white text-[10px] text-gray-700 hover:border-amber-400 hover:bg-amber-50 cursor-pointer"
                    >
                      {preset}
                    </button>
                  ))}
                </div>
                <div className="flex gap-1.5">
                  <Input
                    placeholder="Exact doc or decision…"
                    value={waitingInput}
                    onChange={(e) => setWaitingInput(e.target.value)}
                    className="text-xs"
                  />
                  <Button
                    variant="secondary"
                    disabled={!waitingInput.trim()}
                    onClick={() => saveWaitingItem(activeChat.id, waitingInput)}
                  >
                    Mark
                  </Button>
                </div>
              </>
            )}
          </div>
          {responseTimerRunning && (
            <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-[11px] text-blue-900">
              <strong className="block">Candidate response timer running</strong>
              <span>
                {formatElapsedCompact(responseTimerElapsedMs)} since last outbound message.
                {latestInboundIsOoo && " Out-of-office reply detected and excluded."}
              </span>
            </div>
          )}
          {threadCorrectionRecords.length > 0 && (
            <div className="mb-4 space-y-1.5">
              <h3>Refile history (local)</h3>
              {threadCorrectionRecords.map((rec) => (
                <div
                  key={rec.id}
                  className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-2 text-[11px] text-indigo-950"
                >
                  <div className="font-semibold">
                    {rec.fromJobLabel} → {rec.targetJobTitle}
                  </div>
                  <div className="opacity-85">Reason: {rec.reason}</div>
                </div>
              ))}
            </div>
          )}
          <h3>Candidate context</h3>
          <dl>
            <div>
              <dt>Role</dt>
              <dd>{selectedJobApp?.jobTitle || activeChat.role}</dd>
            </div>
            <div>
              <dt>Stage</dt>
              <dd>{selectedJobApp?.rawStage || activeChat.stage}</dd>
            </div>
            <div>
              <dt>Owner</dt>
              <dd className="space-y-1.5">
                <span>{currentOwnerName}</span>
                <div className="flex gap-1">
                  <Input
                    placeholder="Reassign owner…"
                    value={newOwnerInput}
                    onChange={(e) => setNewOwnerInput(e.target.value)}
                    className="h-7 text-[11px]"
                  />
                  <Button
                    variant="secondary"
                    className="h-7 text-[10px] px-2"
                    disabled={!newOwnerInput.trim()}
                    onClick={() => handleChangeThreadOwner(newOwnerInput)}
                  >
                    Handover
                  </Button>
                </div>
              </dd>
            </div>
          </dl>
          {hasMultipleActiveApps && (
            <>
              <h3>Active applications</h3>
              <div className="space-y-1.5">
                {activeCandidateApps.map((app) => (
                  <button
                    key={app.id}
                    type="button"
                    onClick={() => setSelectedJobAppId(app.id)}
                    className={`w-full text-left px-2.5 py-2 rounded-lg border text-xs cursor-pointer ${
                      selectedJobAppId === app.id
                        ? "border-blue-600 bg-blue-50 text-blue-900"
                        : "border-gray-200 bg-white text-gray-700"
                    }`}
                  >
                    <div className="font-semibold truncate">{app.jobTitle}</div>
                    <div className="text-[11px] opacity-80">{app.rawStage || "Applied"}</div>
                  </button>
                ))}
              </div>
            </>
          )}
        </aside>
      </Card>

      {reminderTarget && (
        <Modal
          open={Boolean(reminderTarget)}
          onClose={() => setReminderTarget(null)}
          title="Set personal message reminder (local)"
          footer={
            <>
              <Button variant="secondary" onClick={() => setReminderTarget(null)}>
                Cancel
              </Button>
              <Button onClick={saveReminderForMessage}>Set reminder</Button>
            </>
          }
        >
          <div className="space-y-3 text-xs">
            <p className="text-gray-600">
              Anchored to: <span className="italic text-gray-800">&ldquo;{reminderTarget.snippet}&rdquo;</span>
            </p>
            <div className="flex gap-2">
              {[
                { label: "In 2 hours", hrs: 2 },
                { label: "In 24 hours", hrs: 24 },
                { label: "In 3 days", hrs: 72 },
              ].map((opt) => (
                <button
                  key={opt.hrs}
                  type="button"
                  onClick={() => setReminderPresetHours(opt.hrs)}
                  className={`flex-1 rounded-lg border py-2 font-semibold cursor-pointer ${
                    reminderPresetHours === opt.hrs
                      ? "bg-amber-600 text-white border-amber-600"
                      : "bg-white text-gray-700 border-gray-200"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded p-2">
              Automatically cancels if a genuine (non-OOO) candidate reply arrives before the reminder fires.
            </p>
          </div>
        </Modal>
      )}

      {refileTarget && (
        <Modal
          open={Boolean(refileTarget)}
          onClose={() => setRefileTarget(null)}
          title="Move misfiled reply to application (local)"
          footer={
            <>
              <Button variant="secondary" onClick={() => setRefileTarget(null)}>
                Cancel
              </Button>
              <Button
                disabled={!refileDestAppId || !refileReason.trim()}
                onClick={confirmRefileMessage}
              >
                Move &amp; record reason
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-xs">
            <p className="text-gray-600">
              Moving message from <strong>{refileTarget.fromJobLabel}</strong>:
              <span className="block mt-1 italic text-gray-800">&ldquo;{refileTarget.snippet}&rdquo;</span>
            </p>
            <label className="block font-semibold text-gray-700">
              Destination application
              <Select
                value={refileDestAppId}
                onChange={(e) => setRefileDestAppId(e.target.value)}
                className="mt-1"
              >
                {activeCandidateApps.map((app) => (
                  <option key={app.id} value={app.id}>
                    {app.jobTitle} ({app.rawStage || "Applied"})
                  </option>
                ))}
              </Select>
            </label>
            <label className="block font-semibold text-gray-700">
              Reason for correction (required)
              <Input
                value={refileReason}
                onChange={(e) => setRefileReason(e.target.value)}
                placeholder="e.g. Candidate replied about the backend role, not frontend."
                className="mt-1"
              />
            </label>
            <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-2">
              Stored locally in this browser because the server message schema has no applicationId column.
            </p>
          </div>
        </Modal>
      )}
    </>
  )
}

export function InterviewsPage() {
  const location = useLocation()
  const { events, feedbacks } = useInterviewCalendar()
  const [activeTab, setActiveTab] = useState<"calendar" | "availability" | "scorecards">("calendar")
  useEffect(() => {
    if (location.pathname.endsWith("/calendar")) {
      setActiveTab("calendar")
    }
  }, [location.pathname])
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [scheduleInitialMode, setScheduleInitialMode] = useState<"direct" | "availability">("direct")
  const [feedbackInterview, setFeedbackInterview] = useState<InterviewEvent | null>(null)
  const [toast, setToast] = useState("")

  const getMissingPanelInfo = (ev: InterviewEvent) => {
    const submitted = feedbacks.filter(
      (f) => f.interviewId === ev.id && f.reviewerRole !== "Candidate",
    )
    const submittedNames = new Set(
      submitted.map((f) => f.reviewerName.trim().toLowerCase()),
    )
    const panel = ev.panelMembers.filter((m) => m.trim())
    const requiredCount = panel.length > 0 ? panel.length : 1
    const missingCount = Math.max(0, requiredCount - submitted.length)
    const missingMembers =
      missingCount === 0
        ? []
        : panel.length > 0
        ? panel.filter((m) => !submittedNames.has(m.trim().toLowerCase())).slice(0, missingCount)
        : ["Interviewer scorecard"]
    return {
      submittedCount: submitted.length,
      requiredCount,
      missingCount,
      missingMembers,
      waitReason:
        missingCount > 0
          ? `Decision waiting: missing ${missingCount} required scorecard${missingCount === 1 ? "" : "s"} (${missingMembers.join(", ")})`
          : "",
    }
  }

  const pendingScorecards = events.filter(
    (ev) =>
      ev.type === "interview" &&
      ev.status !== "Cancelled" &&
      getMissingPanelInfo(ev).missingCount > 0,
  )

  return (
    <>
      <PageHeader
        eyebrow="Interview operations"
        title="Interview calendar, availability &amp; feedback"
        description="Coordinate interviews, publish interviewer free-time slots, and submit structured scorecards."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              variant="secondary"
              onClick={() => {
                setScheduleInitialMode("availability")
                setScheduleOpen(true)
              }}
            >
              <CalendarDays size={15} /> Publish Free Slots
            </Button>
            <Button
              onClick={() => {
                setScheduleInitialMode("direct")
                setScheduleOpen(true)
              }}
            >
              <Plus size={15} /> Schedule interview
            </Button>
          </div>
        }
      />

      {toast && (
        <div className="p-3 mb-4 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-xs flex items-center justify-between">
          <span>{toast}</span>
          <button type="button" className="font-bold" onClick={() => setToast("")}>
            ×
          </button>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex gap-2">
          <Button
            variant={activeTab === "calendar" ? "primary" : "secondary"}
            onClick={() => setActiveTab("calendar")}
          >
            Calendar &amp; Agenda
          </Button>
          <Button
            variant={activeTab === "availability" ? "primary" : "secondary"}
            onClick={() => setActiveTab("availability")}
          >
            Interviewer Free Time &amp; Slots
          </Button>
          <Button
            variant={activeTab === "scorecards" ? "primary" : "secondary"}
            onClick={() => setActiveTab("scorecards")}
          >
            Feedback &amp; Scorecards ({pendingScorecards.length} pending)
          </Button>
        </div>
        {pendingScorecards.length > 0 && (
          <Button
            variant="ghost"
            onClick={() => setFeedbackInterview(pendingScorecards[0])}
          >
            <CircleAlert size={15} /> {pendingScorecards.length} scorecard(s) pending · Review now
          </Button>
        )}
      </div>

      {activeTab === "calendar" && (
        <SharedCalendarView
          portal="employer"
          onOpenFeedback={(ev) => setFeedbackInterview(ev)}
          onScheduleClick={() => {
            setScheduleInitialMode("direct")
            setScheduleOpen(true)
          }}
        />
      )}

      {activeTab === "availability" && (
        <AvailableSlotsPanel
          mode="employer"
          onOpenPublishAvailability={() => {
            setScheduleInitialMode("availability")
            setScheduleOpen(true)
          }}
        />
      )}

      {activeTab === "scorecards" && (
        <div className="space-y-4">
          <Card className="p-5 space-y-3">
            <h2 className="text-base font-bold">Pending Interview Scorecards ({pendingScorecards.length})</h2>
            {pendingScorecards.length === 0 ? (
              <p className="text-xs text-gray-500">All scheduled/completed interviews have submitted scorecards.</p>
            ) : (
              pendingScorecards.map((ev) => {
                const missingInfo = getMissingPanelInfo(ev)
                return (
                  <div key={ev.id} className="p-3 rounded-xl border border-gray-200 flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <strong className="text-sm block">{ev.candidateName} — {ev.title}</strong>
                      <small className="text-xs text-gray-500 block">
                        {ev.role} · {ev.timeLabel} · Panel: {ev.panelMembers.join(", ")}
                      </small>
                      {missingInfo.waitReason && (
                        <div className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                          <CircleAlert size={12} className="shrink-0" />
                          <span>{missingInfo.waitReason}</span>
                        </div>
                      )}
                    </div>
                    <Button onClick={() => setFeedbackInterview(ev)}>
                      Submit Scorecard
                    </Button>
                  </div>
                )
              })
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-base font-bold">Submitted Feedback History ({feedbacks.length})</h2>
            {feedbacks.map((fb) => {
              const ev = events.find((e) => e.id === fb.interviewId)
              return (
                <div key={fb.id} className="p-3 rounded-xl border border-gray-200 space-y-1 text-xs">
                  <div className="flex items-center justify-between">
                    <strong>
                      {ev?.candidateName || "Candidate"} · {ev?.roundType || "Interview"} ({fb.reviewerName})
                    </strong>
                    <Badge tone={fb.recommendation === "Strong Hire" || fb.recommendation === "Hire" ? "green" : "amber"}>
                      {fb.recommendation}
                    </Badge>
                  </div>
                  <p className="text-gray-700">{fb.summary}</p>
                </div>
              )
            })}
          </Card>
        </div>
      )}

      <ScheduleInterviewModal
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        initialMode={scheduleInitialMode}
        portal="employer"
        onSuccess={(msg) => setToast(msg)}
      />

      <InterviewFeedbackModal
        open={Boolean(feedbackInterview)}
        onClose={() => setFeedbackInterview(null)}
        interview={feedbackInterview}
        portal="employer"
      />
    </>
  )
}

function CandidateQAPanel({ candidateId }: { candidateId: string }) {
  const { token } = useAuth()
  const { jobsList } = useAppState("jobs")
  const [tab, setTab] = useState<"hr" | "technical">("hr")
  const [selectedJobId, setSelectedJobId] = useState("")
  const [hrQuestions, setHrQuestions] = useState<Array<{ question: string; answer: string }>>([])
  const [technicalQuestions, setTechnicalQuestions] = useState<Array<{ question: string; answer: string }>>([])
  const [loading, setLoading] = useState(false)
  const [jdLoading, setJdLoading] = useState(false)
  const [provider, setProvider] = useState("")
  const [error, setError] = useState("")

  const generateQA = async () => {
    if (candidateId.startsWith("cand-")) return
    setLoading(true)
    setError("")
    try {
      const res = await fetch(`/api/candidates/${encodeURIComponent(candidateId)}/generate-questions`, {
        method: "POST",
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as {
        hrQuestions?: Array<{ question: string; answer: string }>
        technicalQuestions?: Array<{ question: string; answer: string }>
        provider?: string
        error?: string
      }
      if (!res.ok) {
        setError(data.error || "Unable to generate Q&A")
        return
      }
      setHrQuestions(data.hrQuestions || [])
      setTechnicalQuestions(data.technicalQuestions || [])
      setProvider(data.provider || "")
    } catch {
      setError("Network error while generating Q&A.")
    } finally {
      setLoading(false)
    }
  }

  const generateJdQuestions = async () => {
    if (candidateId.startsWith("cand-")) {
      setError("Sign in with a live candidate record to generate JD-specific questions.")
      return
    }
    const targetJob = jobsList.find((j) => j.id === selectedJobId) || jobsList[0]
    setJdLoading(true)
    setError("")
    try {
      const res = await fetch(
        `/api/candidates/${encodeURIComponent(candidateId)}/generate-jd-questions`,
        {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify(
            targetJob && !targetJob.id.startsWith("job-")
              ? { jobId: targetJob.id }
              : {
                  jobDescription: targetJob
                    ? `${targetJob.title}${targetJob.department ? ` - ${targetJob.department}` : ""}`
                    : "Software Engineering Role",
                },
          ),
          signal: AbortSignal.timeout(20000),
        },
      )
      const data = (await res.json().catch(() => ({}))) as {
        hrQuestions?: Array<{ question: string; answer: string }>
        technicalQuestions?: Array<{ question: string; answer: string }>
        provider?: string
        error?: string
      }
      if (!res.ok) {
        setError(data.error || "Unable to generate JD questions")
        return
      }
      setHrQuestions(data.hrQuestions || [])
      setTechnicalQuestions(data.technicalQuestions || [])
      setProvider(data.provider || "JD-Tailored AI")
    } catch {
      setError("Network error while generating JD questions.")
    } finally {
      setJdLoading(false)
    }
  }

  const activeList = tab === "hr" ? hrQuestions : technicalQuestions

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h2>AI Interview Q&amp;A Kit</h2>
          {provider && <Badge tone="purple">{provider}</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {jobsList.length > 0 && (
            <Select
              value={selectedJobId || jobsList[0]?.id || ""}
              onChange={(e) => setSelectedJobId(e.target.value)}
              className="h-8 text-xs w-44"
            >
              {jobsList.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                </option>
              ))}
            </Select>
          )}
          <Button
            variant="secondary"
            onClick={() => void generateJdQuestions()}
            disabled={jdLoading || loading}
          >
            <WandSparkles size={14} /> {jdLoading ? "Generating..." : "Generate JD Questions"}
          </Button>
          <Button variant="secondary" onClick={() => void generateQA()} disabled={loading || jdLoading}>
            <Sparkles size={14} /> {loading ? "Generating..." : "Regenerate Q&A"}
          </Button>
        </div>
      </div>

      <div className="flex gap-2">
        <Button variant={tab === "hr" ? "primary" : "ghost"} onClick={() => setTab("hr")}>
          HR Q&amp;A ({hrQuestions.length})
        </Button>
        <Button variant={tab === "technical" ? "primary" : "ghost"} onClick={() => setTab("technical")}>
          Technical Q&amp;A ({technicalQuestions.length})
        </Button>
      </div>

      {error && <p className="text-xs text-rose-600">{error}</p>}

      {activeList.length === 0 ? (
        <p className="text-xs text-gray-500">
          Click &quot;Regenerate Q&amp;A&quot; to generate tailored HR and Technical interview questions for this candidate.
        </p>
      ) : (
        <div className="space-y-2.5">
          {activeList.map((item, idx) => (
            <div key={item.question} className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-1">
              <strong className="text-xs text-gray-900 block">Q{idx + 1}: {item.question}</strong>
              <p className="text-xs text-gray-600">{item.answer}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

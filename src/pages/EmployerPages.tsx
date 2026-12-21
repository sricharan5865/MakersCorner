import { useEffect, useMemo, useRef, useState } from "react"
import { useNavigate, useParams, useSearchParams } from "react-router"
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
import { useAppState } from "../context/AppStateContext"
import { getToken } from "../lib/authToken"
import { ApplicationCheckIn } from "../components/ApplicationCheckIn"
import { ApplicationAnswers } from "../components/ApplicationAnswers"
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
  const { jobsList, candidatesList, applicationsList } = useAppState()
  const { events } = useInterviewCalendar()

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

  const topMatches = candidatesList.slice(0, 3)
  const recentCandidates = candidatesList.slice(0, 4)
  const openJobs = jobsList.filter((job) => job.status === "Active").length
  const shortlisted = candidatesList.filter((c) => c.stage === "Shortlisted").length
  const hires = candidatesList.filter((c) => c.stage === "Offer" || c.stage === "Joined" || c.stage === "Hired").length

  const quickLinks: [string, string, typeof BriefcaseBusiness, string][] = [
    ["Open jobs", String(openJobs), BriefcaseBusiness, "/employer/jobs"],
    ["Candidates", String(candidatesList.length), Users, "/employer/candidates"],
    ["Applications", String(applicationsList.length), UserCheck, "/employer/pipeline"],
    ["Interviews", String(events.length), CalendarDays, "/employer/interviews"],
  ]
  const activity = [
    "was shortlisted for",
    "completed an interview for",
    "applied to",
    "moved to assessment for",
  ]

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
            Good morning, <span>{firstName}</span>
          </h2>
          <p>Here is your hiring at a glance this month.</p>
          <div className="home-hero-chips">
            {[
              [String(applicationsList.length), "applicants"],
              [String(shortlisted), "shortlisted"],
              [String(events.length), "interviews"],
              [String(hires), "hires"],
            ].map(([value, label]) => (
              <span key={label}>
                <strong>{value}</strong>
                <small>{label}</small>
              </span>
            ))}
          </div>
        </button>

        <Card className="home-feature">
          <span className="home-tag">AI picks</span>
          <div className="home-feature-copy">
            <h3>{topMatches.length} strong matches are ready for review</h3>
            <ul>
              {topMatches.map((c) => (
                <li key={c.id}>
                  <Avatar name={c.name} size="sm" />
                  {c.name} · {c.role}
                  <Badge tone="green">{c.match}%</Badge>
                </li>
              ))}
            </ul>
            <Button
              className="home-pill-btn lg"
              onClick={() => navigate("/employer/matching")}
            >
              Review matches
            </Button>
          </div>
          <img src={employerHomeImage} alt="Hiring team discussing candidates" />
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
          {recentCandidates.length === 0 && (
            <p className="home-muted">No candidate activity yet.</p>
          )}
          {recentCandidates.map((c, i) => (
            <button
              type="button"
              className="home-activity-row"
              key={c.id}
              onClick={() => navigate(`/employer/candidates/${c.id}`)}
            >
              <Avatar name={c.name} size="sm" />
              <span>
                <strong>{c.name}</strong> {activity[i % activity.length]} {c.role}
                <small>{c.stage}</small>
              </span>
            </button>
          ))}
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
  const { jobsList, applicationsList, updateApplicationStage } = useAppState()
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
  const [contactCandidateModal, setContactCandidateModal] = useState<any | null>(null)
  const [contactChannel, setContactChannel] = useState<"whatsapp" | "email">("whatsapp")
  const [contactMessageText, setContactMessageText] = useState("")
  const [contactSending, setContactSending] = useState(false)
  const [bulkNviteSending, setBulkNviteSending] = useState(false)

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
    postedBy: "Me",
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

  const handleBulkStatus = async (bulkStatus: string) => {
    if (selectedResponseIds.length === 0) return
    const results = await Promise.all(selectedResponseIds.map((id) => updateApplicationStage(id, bulkStatus)))
    setToast(`Updated ${results.filter(Boolean).length} of ${results.length} applications to "${bulkStatus}"`)
    setSelectedResponseIds([])
  }

  const handleBulkNvite = async () => {
    if (selectedResponseIds.length === 0 || bulkNviteSending) return
    const targets = candidateResponses.filter(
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
        })
        if (res.ok) sent += 1
      } catch {
        // continue remaining candidates
      }
    }
    setBulkNviteSending(false)
    setSelectedResponseIds([])
    setToast(`Sent ${sent} of ${targets.length} candidate invitation(s).`)
  }

  const openContactModal = (resp: any) => {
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
          <div className="flex items-center gap-2">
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
              {[
                { id: "all", label: "All Jobs", count: allJobsList.length },
                { id: "active", label: "Active Jobs", count: allJobsList.filter((j) => j.status === "Active").length, tone: "green" },
                { id: "drafts", label: "Drafts", count: allJobsList.filter((j) => j.status === "Draft").length },
                { id: "closed", label: "Closed Jobs", count: allJobsList.filter((j) => j.status === "Closed").length },
                { id: "expired", label: "Expired Jobs", count: allJobsList.filter((j) => j.status === "Expired").length },
              ].map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setJobStatusTab(t.id as typeof jobStatusTab)}
                  className={`px-3 py-1.5 rounded-lg font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                    jobStatusTab === t.id
                      ? "bg-blue-50 text-blue-700 border border-blue-200"
                      : "bg-gray-50 text-gray-600 hover:bg-gray-100"
                  }`}
                >
                  <span>{t.label}</span>
                  <Badge tone={t.tone as any}>{t.count}</Badge>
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
                onClick={() => {
                  setResponseJobId(job.id)
                  setMainView("responses")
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
                <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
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
              {[
                { id: "all", label: "All responses", count: candidateResponses.length },
                { id: "shortlisted", label: "Shortlisted", count: candidateResponses.filter((r) => r.status === "Shortlisted").length, tone: "green" },
                { id: "maybe", label: "Under review", count: candidateResponses.filter((r) => r.status === "Under review" || r.status === "Assessment").length, tone: "amber" },
                { id: "rejected", label: "Rejected", count: candidateResponses.filter((r) => r.status === "Rejected").length, tone: "red" },
              ].map((tab) => (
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
                value={contactMessageText}
                onChange={(e) => setContactMessageText(e.target.value)}
                className="w-full text-xs p-2.5 bg-gray-50 border border-gray-200 rounded-lg h-24 outline-none focus:ring-1 focus:ring-blue-500"
              />
            </div>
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
  const { addJob } = useAppState()
  const [step, setStep] = useState(1)
  const [assistant, setAssistant] = useState(false)
  const [saved, setSaved] = useState(false)
  const [published, setPublished] = useState(false)
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const jobTypeParam = searchParams.get("type")

  const [title, setTitle] = useState("")
  const [department, setDepartment] = useState("Engineering")
  const [employmentType, setEmploymentType] = useState(
    jobTypeParam === "internship" ? "Internship" : "Full-time",
  )
  const [workplaceType, setWorkplaceType] = useState("Hybrid")
  const [location, setLocation] = useState("Bengaluru, Karnataka")
  const [minSalary, setMinSalary] = useState("")
  const [maxSalary, setMaxSalary] = useState("")
  const [openings, setOpenings] = useState(1)
  const [description, setDescription] = useState("")
  const [requiredSkills, setRequiredSkills] = useState("")
  const [experienceRange, setExperienceRange] = useState(jobTypeParam === "internship" ? "0–1 years" : "2–4 years")
  const [screeningQ1, setScreeningQ1] = useState("")
  const [screeningQ2, setScreeningQ2] = useState("")
  const [autoShortlistThreshold, setAutoShortlistThreshold] = useState(80)
  const [hiringManager, setHiringManager] = useState(user?.fullName || "")
  const [addingManager, setAddingManager] = useState(false)
  const [newManagerInput, setNewManagerInput] = useState("")

  const draftKey = `mc_job_draft_${user?.id || "anon"}`
  const [draftRestored, setDraftRestored] = useState(false)
  const restoredKeyRef = useRef<string | null>(null)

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
      if (typeof draft.experienceRange === "string") setExperienceRange(draft.experienceRange)
      if (typeof draft.description === "string") setDescription(draft.description)
      if (typeof draft.requiredSkills === "string") setRequiredSkills(draft.requiredSkills)
      if (typeof draft.screeningQ1 === "string") setScreeningQ1(draft.screeningQ1)
      if (typeof draft.screeningQ2 === "string") setScreeningQ2(draft.screeningQ2)
      if (typeof draft.autoShortlistThreshold === "number") {
        setAutoShortlistThreshold(draft.autoShortlistThreshold)
      }
      if (typeof draft.hiringManager === "string") setHiringManager(draft.hiringManager)
      setDraftRestored(true)
    } catch {
      // Ignore malformed or unavailable localStorage
    }
  }, [draftKey])

  useEffect(() => {
    if (restoredKeyRef.current !== draftKey || published || saved) return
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
        autoShortlistThreshold !== 80,
    )
    if (!hasEdits) return
    try {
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
          experienceRange,
          description,
          requiredSkills,
          screeningQ1,
          screeningQ2,
          autoShortlistThreshold,
          hiringManager,
        }),
      )
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [
    draftKey,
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
    experienceRange,
    description,
    requiredSkills,
    screeningQ1,
    screeningQ2,
    autoShortlistThreshold,
    hiringManager,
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
    setExperienceRange(jobTypeParam === "internship" ? "0–1 years" : "2–4 years")
    setDescription("")
    setRequiredSkills("")
    setScreeningQ1("")
    setScreeningQ2("")
    setAutoShortlistThreshold(80)
    setHiringManager(user?.fullName || "")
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
    if (!token) {
      setJdGenerateError("Sign in again to use AI JD generation.")
      return
    }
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
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          title: title.trim(),
          department,
          employmentType,
          workplaceType,
          location,
          experienceRange,
        }),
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
    if (!token) {
      setAiError("Sign in again to use the AI assistant.")
      return
    }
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
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ title: title.trim(), description }),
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

  const parseNumericSal = (val: string): number => {
    // `replace(/[^\d.]/g, "")` turned "10-15" into 1015 (#105). Read the first
    // number and honour k / L / LPA suffixes like the server does.
    const raw = val.toLowerCase().replace(/[₹,\s]/g, "")
    const match = raw.match(/(\d+(?:\.\d+)?)/)
    if (!match) return Number.NaN
    const amount = Number(match[1])
    if (!Number.isFinite(amount)) return Number.NaN
    const suffix = raw.slice((match.index ?? 0) + match[0].length)
    if (suffix.startsWith("l")) return amount * 100000
    if (suffix.startsWith("k")) return amount * 1000
    return amount < 200 ? amount * 100000 : amount
  }

  const validateStep = (s: number): string | null => {
    if (s === 1) {
      if (!title.trim()) return "Job title is required before continuing."
      if (!location.trim()) return "Primary location is required before continuing."
      if (!minSalary.trim() || !maxSalary.trim()) return "Minimum and maximum salary are required before continuing."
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

  const handlePublish = async (asDraft = false) => {
    setFormError("")
    if (!title.trim()) {
      setFormError("Job title is required.")
      return
    }
    if (!asDraft && (!location.trim() || !description.trim() || !requiredSkills.trim())) {
      setFormError("Location, description, and required skills are required to publish.")
      return
    }
    const minNum = parseNumericSal(minSalary)
    const maxNum = parseNumericSal(maxSalary)
    if (Number.isFinite(minNum) && Number.isFinite(maxNum) && minNum > 0 && maxNum > 0 && maxNum < minNum) {
      setFormError("Maximum salary must be greater than or equal to minimum salary.")
      return
    }
    const formatSal = (val: string) => {
      if (/l|\/mo/i.test(val)) return val
      const num = Number(val.replace(/[^\d.]/g, ""))
      if (!Number.isFinite(num) || num <= 0) return val
      if (num >= 100000) return `₹${Math.round((num / 100000) * 10) / 10}L`
      return `₹${Math.round(num).toLocaleString("en-IN")}`
    }
    const created = await addJob({
      title: title.trim(),
      company: user?.organizationName?.trim() || "Your organization",
      department,
      location: location.trim(),
      status: asDraft ? "Draft" : "Active",
      salary: `${formatSal(minSalary)}–${formatSal(maxSalary)}`,
      type: (jobTypeParam as "hot" | "smb" | "internship") || "standard",
      workMode: workplaceType,
      employmentType,
      experience: experienceRange,
      openings: Math.max(1, Number(openings) || 1),
      skills: requiredSkills.split(",").map((s) => s.trim()).filter(Boolean),
      description,
      hiringManager,
      screeningQuestions: [screeningQ1, screeningQ2].filter(Boolean),
      autoShortlistThreshold,
    })
    if (!created) {
      setFormError(
        "The job could not be saved on the server. Check your connection and try again.",
      )
      return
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
      {formError && (
        <div className="mb-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
          {formError}
        </div>
      )}
      <PageHeader
        eyebrow="New Requisition Studio"
        title={`Create Job · ${vacancyTitle}`}
        description="Define the role, requirements, compensation, and autonomous screening workflow."
        actions={
          <div className="flex items-center gap-2">
            {(draftRestored || hasDraftContent) && (
              <Button variant="ghost" onClick={handleDiscardDraft}>
                Discard Draft
              </Button>
            )}
            <Button variant="secondary" onClick={() => handlePublish(true)}>
              Save draft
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
                  <Select value={workplaceType} onChange={(e) => setWorkplaceType(e.target.value)}>
                    <option>Hybrid</option>
                    <option>Remote</option>
                    <option>On-site</option>
                  </Select>
                </label>
                <label>
                  Primary location
                  <Input value={location} onChange={(e) => setLocation(e.target.value)} />
                </label>
                <label>
                  Minimum salary
                  <Input value={minSalary} onChange={(e) => setMinSalary(e.target.value)} />
                </label>
                <label>
                  Maximum salary
                  <Input value={maxSalary} onChange={(e) => setMaxSalary(e.target.value)} />
                </label>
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
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </div>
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
                  <Select defaultValue="30 days">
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
                  <p className="text-xs text-gray-600">Compensation: {minSalary} – {maxSalary} · Exp: {experienceRange}</p>
                  <p className="text-xs text-gray-600">Skills: {requiredSkills}</p>
                  <p className="text-xs text-gray-600">AI Shortlist Threshold: {autoShortlistThreshold}% · Hiring Manager: {hiringManager}</p>
                </div>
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
                <Check size={16} /> Publish Job Live
              </Button>
            )}
          </div>
        </Card>
        <aside className="form-aside">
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
        title="Requisition published live"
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
          <strong>{title}</strong> is now live in Manage Jobs &amp; Responses and visible in the Candidate Marketplace.
        </p>
      </Modal>
    </>
  )
}

export function CandidatesPage() {
  const { candidatesList, addCandidate } = useAppState()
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
              onClick={() => navigate(`/employer/candidates/${c.id}`)}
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
              <Button variant="ghost" aria-label={`More options for ${c.name}`}>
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
  const { candidatesList, applicationsList, updateApplicationStage, addApplicationNote } = useAppState()
  const c = candidatesList.find((item) => item.id === id)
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
          <EmptyState
            icon={<Users />}
            title="Candidate not found"
            description="This candidate profile does not exist or belongs to another workspace."
            action={
              <Button onClick={() => navigate("/employer/candidates")}>
                Return to candidate pool
              </Button>
            }
          />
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
          {candidateApplications.map((app) => <option key={app.id} value={app.id}>{app.jobTitle} · {app.appliedDate}</option>)}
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
          <Button variant="ghost" aria-label="More actions">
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
              {c.timeline.map((t, i) => (
                <div key={i}>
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
              {(selectedApplication?.notes || []).map((n, idx) => (
                <p key={idx} className="text-xs p-2.5 rounded-lg bg-gray-50 border border-gray-200">{n}</p>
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
                  if (selectedApplication && await addApplicationNote(c.id, selectedApplication.id, noteInput)) setNoteInput("")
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
  const { candidatesList, updateCandidateStage } = useAppState()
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
        description="Review explainable recommendations for Senior Product Designer."
        actions={
          <Button variant="secondary">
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
        <Button variant="ghost">Learn about responsible AI</Button>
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
              onClick={() => updateCandidateStage(selected.id, "Screening")}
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
  name: string
  role: string
  city: string
  exp: string
  match: number
  skills: string[]
  notice: string
  stage: string
  daysInStage: number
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

function pipelineStageId(stage: string) {
  return stage.trim().toLowerCase().replace(/\s+/g, "_")
}

export function PipelinePage() {
  const { jobsList, applicationsList, updateApplicationStage, addApplicationNote } = useAppState()
  const navigate = useNavigate()
  const [drawer, setDrawer] = useState<PipelineCandidateItem | null>(null)
  const [viewMode, setViewMode] = useState<"kanban" | "table">("kanban")
  const [stageGroup, setStageGroup] = useState<"all" | "screening" | "interviews" | "offers" | "closed">("all")
  const [selectedJob, setSelectedJob] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [drawerNote, setDrawerNote] = useState("")
  const [savingNote, setSavingNote] = useState(false)

  const columns = useMemo(() => {
    const grouped = new Map<string, PipelineCandidateItem[]>(pipelineStages.map((stage) => [stage.stageId, []]))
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
      bucket.push({
        id: app.id,
        candidateId: app.candidateId,
        name,
        role: app.jobTitle,
        city: app.candidateCity || "",
        exp: app.candidateExperience || "",
        match: app.matchScore ?? 0,
        skills,
        notice: app.candidateNotice || "Not provided",
        stage,
        daysInStage: days,
        slaRisk: days > 5,
      })
    }
    return pipelineStages.map((stage) => ({ ...stage, items: grouped.get(stage.stageId) || [] }))
  }, [applicationsList, selectedJob, searchQuery])

  const move = (candidate: PipelineCandidateItem, from: number, to: number) => {
    if (from === to || !columns[to]) return
    void updateApplicationStage(candidate.id, columns[to].name)
  }

  const advanceCandidate = (candidate: PipelineCandidateItem, currentColumnIndex: number) => {
    if (currentColumnIndex < 11) move(candidate, currentColumnIndex, currentColumnIndex + 1)
  }

  const allCandidatesCount = columns.reduce((acc, col) => acc + col.items.length, 0)
  const slaRiskCount = columns.reduce((acc, col) => acc + col.items.filter((item) => item.slaRisk).length, 0)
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
          <div className="flex items-center gap-2">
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
          {columns.slice(0, 11).map((col) => (
            <div key={col.stageId} className="flex-1 flex flex-col items-center">
              <div className="w-full h-1.5 bg-blue-100 rounded-full overflow-hidden mb-1">
                <div
                  className="h-full bg-blue-600"
                  style={{ width: `${Math.min(100, (col.items.length / 3) * 100)}%` }}
                />
              </div>
              <span className="text-gray-500 truncate max-w-[80px] font-medium">{col.name}</span>
              <strong className="text-gray-900 text-xs">{col.items.length}</strong>
            </div>
          ))}
        </div>
      </div>

      {/* Stage Group Tabs (reduces horizontal scroll across 14 stages) */}
      <div className="flex flex-wrap items-center gap-2 mb-3">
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
              </div>

              <div className="kanban-stack">
                {col.items.map((c) => (
                  <article
                    className={`kanban-card ${c.slaRisk ? "border-amber-300 bg-amber-50/20" : ""}`}
                    draggable
                    onDragStart={(e) =>
                      e.dataTransfer.setData("text/plain", `${c.id}|${ci}`)
                    }
                    onClick={() => setDrawer(c)}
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
                      <span>
                        {c.daysInStage}d in stage
                      </span>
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
                ))}
              </div>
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
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {columns.flatMap((col, ci) =>
                  col.items.map((c) => (
                    <tr
                      key={c.id}
                      className="hover:bg-gray-50/70 transition cursor-pointer"
                      onClick={() => setDrawer(c)}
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
                        <span className={c.slaRisk ? "text-amber-700 font-bold" : "text-gray-600"}>
                          {c.daysInStage} days {c.slaRisk && "⚠️ SLA"}
                        </span>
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

      {/* DRAWER / DETAILS MODAL */}
      {drawer && (
        <div className="drawer-backdrop" onClick={() => setDrawer(null)}>
          <aside className="drawer" onClick={(e) => e.stopPropagation()}>
            <div className="drawer-head">
              <h2>Candidate Application Profile</h2>
              <Button variant="ghost" onClick={() => setDrawer(null)}>
                <X />
              </Button>
            </div>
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
                  <dd>{drawer.exp}</dd>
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
                  <dt>Time in Stage</dt>
                  <dd>{drawer.daysInStage} days</dd>
                </div>
              </dl>
            </div>
            <div className="drawer-section">
              <h3>Internal Hiring Note</h3>
              <div className="space-y-2">
                {applicationsList.find((app) => app.id === drawer.id)?.notes?.map((note, index) => (
                  <p key={`${note}-${index}`} className="text-xs">{note}</p>
                ))}
              </div>
              <textarea
                className="textarea"
                placeholder="Add private evaluation notes for recruiter squad…"
                value={drawerNote}
                onChange={(event) => setDrawerNote(event.target.value)}
              />
              <Button disabled={!drawerNote.trim() || savingNote} onClick={async () => {
                setSavingNote(true)
                const saved = await addApplicationNote(drawer.candidateId, drawer.id, drawerNote)
                setSavingNote(false)
                if (saved) setDrawerNote("")
              }}>{savingNote ? "Saving…" : "Save evaluation note"}</Button>
              <Button variant="secondary" onClick={() => navigate(`/employer/candidates/${encodeURIComponent(drawer.candidateId)}?applicationId=${encodeURIComponent(drawer.id)}`)}>
                Open candidate profile
              </Button>
            </div>
          </aside>
        </div>
      )}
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

export function CommunicationPage() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const requestedCandidateId = searchParams.get("candidateId")
  const { user } = useAuth()
  const { candidatesList } = useAppState()
  const [selectedCandidateId, setSelectedCandidateId] = useState<string>(requestedCandidateId || "")
  const [tab, setTab] = useState<"all" | "unread" | "automated">("all")
  const [search, setSearch] = useState("")
  const [message, setMessage] = useState("")
  const [deliverVia, setDeliverVia] = useState<"IN_APP" | "EMAIL" | "WHATSAPP">("IN_APP")
  const [serverThreads, setServerThreads] = useState<ServerThreadSummary[]>([])
  const [messagesByCandidate, setMessagesByCandidate] = useState<Record<string, ServerMessageItem[]>>({})
  const [loadingThread, setLoadingThread] = useState(false)
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState("")
  const [autoPaused, setAutoPaused] = useState<Record<string, boolean>>({})

  useEffect(() => {
    let cancelled = false
    const token = getToken()
    fetch("/api/messages/threads/me", {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.threads)) {
          setServerThreads(data.threads)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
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
  }, [requestedCandidateId])

  useEffect(() => {
    if (!activeChat || activeChat.id.startsWith("cand-")) return
    let cancelled = false
    setLoadingThread(true)
    setSendError("")
    const token = getToken()
    fetch(`/api/messages/${encodeURIComponent(activeChat.id)}`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.messages)) {
          setMessagesByCandidate((prev) => ({ ...prev, [activeChat.id]: data.messages }))
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingThread(false)
      })
    return () => {
      cancelled = true
    }
  }, [activeChat?.id])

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
    const tabOk = tab === "all" || (tab === "unread" ? c.unread : c.automated)
    const qOk = c.name.toLowerCase().includes(search.toLowerCase()) || c.role.toLowerCase().includes(search.toLowerCase())
    return tabOk && qOk
  })
  const threadMessages = messagesByCandidate[activeChat.id] || []

  const sendCurrentMessage = async () => {
    const trimmed = message.trim()
    if (!trimmed || sending) return
    if (activeChat.id.startsWith("cand-")) {
      setSendError("This candidate is not saved on the server yet.")
      return
    }
    setSending(true)
    setSendError("")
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
          candidateId: activeChat.id,
          body: trimmed,
          channel: deliverVia === "WHATSAPP" ? "WhatsApp" : deliverVia === "EMAIL" ? "Email" : "In-App",
          deliverVia,
        }),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        setSendError(payload.error || "Unable to send message")
        return
      }
      if (payload.message) {
        setMessagesByCandidate((prev) => ({
          ...prev,
          [activeChat.id]: [...(prev[activeChat.id] || []), payload.message],
        }))
      }
      setMessage("")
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
            {(["all", "unread", "automated"] as const).map((t) => (
              <Button
                key={t}
                variant="ghost"
                className={tab === t ? "tab-active" : ""}
                onClick={() => setTab(t)}
              >
                {t[0].toUpperCase() + t.slice(1)}
              </Button>
            ))}
          </div>
          {filteredChats.map((c) => (
            <button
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
                <b>{c.role}</b>
                <p>{c.lastMsg}</p>
              </span>
              {c.unread && <i />}
            </button>
          ))}
        </aside>
        <section className="conversation">
          <header>
            <Avatar name={activeChat.name} />
            <div>
              <strong>{activeChat.name}</strong>
              <span>
                <span className="color-dot green" /> Connected ·{" "}
                <Badge tone="green">{activeChat.channel}</Badge>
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
          <div className="messages">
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
            {threadMessages.map((m) => (
              <div
                className={`message ${m.senderRole === "candidate" ? "inbound" : "outbound"}`}
                key={m.id}
              >
                <p className="whitespace-pre-wrap">{m.body}</p>
                <small>
                  {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} ·{" "}
                  {m.senderRole === "candidate" ? "Candidate" : "Recruiter"}
                </small>
              </div>
            ))}
          </div>
          <footer>
            {sendError && (
              <div className="text-xs text-rose-600 font-semibold mb-1.5">{sendError}</div>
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
                onChange={(e) => setMessage(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void sendCurrentMessage()
                }}
                placeholder="Write a message…"
                aria-label="Message text"
              />
              <Button aria-label="Send message" disabled={sending || !message.trim()} onClick={() => void sendCurrentMessage()}>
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
                onClick={() =>
                  setMessage(
                    `Hi ${activeChat.name.split(" ")[0]}, can we confirm your availability for a 45-min panel interview this week?`,
                  )
                }
              >
                Use template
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
          <h3>Candidate context</h3>
          <dl>
            <div>
              <dt>Role</dt>
              <dd>{activeChat.role}</dd>
            </div>
            <div>
              <dt>Stage</dt>
              <dd>{activeChat.stage}</dd>
            </div>
            <div>
              <dt>Owner</dt>
              <dd>{user?.fullName || "Recruiter"}</dd>
            </div>
          </dl>
        </aside>
      </Card>
    </>
  )
}

export function InterviewsPage() {
  const { events, feedbacks } = useInterviewCalendar()
  const [activeTab, setActiveTab] = useState<"calendar" | "availability" | "scorecards">("calendar")
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [scheduleInitialMode, setScheduleInitialMode] = useState<"direct" | "availability">("direct")
  const [feedbackInterview, setFeedbackInterview] = useState<InterviewEvent | null>(null)
  const [toast, setToast] = useState("")

  const pendingScorecards = events.filter(
    (ev) =>
      ev.type === "interview" &&
      !feedbacks.some((f) => f.interviewId === ev.id && f.reviewerRole !== "Candidate"),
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
              pendingScorecards.map((ev) => (
                <div key={ev.id} className="p-3 rounded-xl border border-gray-200 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <strong className="text-sm block">{ev.candidateName} — {ev.title}</strong>
                    <small className="text-xs text-gray-500">
                      {ev.role} · {ev.timeLabel} · Panel: {ev.panelMembers.join(", ")}
                    </small>
                  </div>
                  <Button onClick={() => setFeedbackInterview(ev)}>
                    Submit Scorecard
                  </Button>
                </div>
              ))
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
  const { jobsList } = useAppState()
  const [tab, setTab] = useState<"hr" | "technical">("hr")
  const [selectedJobId, setSelectedJobId] = useState("")
  const [hrQuestions, setHrQuestions] = useState<Array<{ question: string; answer: string }>>([])
  const [technicalQuestions, setTechnicalQuestions] = useState<Array<{ question: string; answer: string }>>([])
  const [loading, setLoading] = useState(false)
  const [jdLoading, setJdLoading] = useState(false)
  const [provider, setProvider] = useState("")
  const [error, setError] = useState("")

  const generateQA = async () => {
    if (!token || candidateId.startsWith("cand-")) return
    setLoading(true)
    setError("")
    try {
      const res = await fetch(`/api/candidates/${encodeURIComponent(candidateId)}/generate-questions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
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
    if (!token || candidateId.startsWith("cand-")) {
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
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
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
            <div key={idx} className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-1">
              <strong className="text-xs text-gray-900 block">Q{idx + 1}: {item.question}</strong>
              <p className="text-xs text-gray-600">{item.answer}</p>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

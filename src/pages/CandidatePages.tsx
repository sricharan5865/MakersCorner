import { Fragment, useEffect, useState, type CSSProperties } from "react"
import { useNavigate } from "react-router"
import { useAppState, type CandidateApplication } from "../context/AppStateContext"
import { useAuth } from "../context/AuthContext"
import { useInterviewCalendar } from "../context/InterviewCalendarContext"
import {
  ArrowRight,
  BellPlus,
  Bookmark,
  Bot,
  BriefcaseBusiness,
  Building2,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Clock3,
  Copy,
  FileCheck2,
  FileText,
  GitCompareArrows,
  IndianRupee,
  Lightbulb,
  MapPin,
  Play,
  Plus,
  Search,
  Send,
  Sparkles,
  Target,
  UserRound,
  UsersRound,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  Progress,
  Select,
} from "../components/ui"

function Header({
  eyebrow,
  title,
  text,
  action,
}: {
  eyebrow: string
  title: string
  text: string
  action?: React.ReactNode
}) {
  return (
    <div className="page-header">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
      {action}
    </div>
  )
}

const homeImages = {
  interview:
    "https://images.unsplash.com/photo-1612299273045-362a39972259?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&q=80&w=800",
  article:
    "https://images.unsplash.com/photo-1572044162444-ad60f128bdea?crop=entropy&cs=tinysrgb&fit=max&fm=jpg&q=80&w=800",
}

interface ProfileCompletionInput {
  fullName: string
  city: string
  summary: string
  skills: string[]
  experience: unknown[]
  resumeCount: number
  ext: {
    gender?: string
    dob?: string
    preferredJobType?: string
    preferredLocation?: string
    education?: unknown[]
    languages?: unknown[]
    internships?: unknown[]
    projects?: unknown[]
    competitiveExams?: unknown[]
  }
}

function readStoredProfileExt(userId?: string): ProfileCompletionInput["ext"] {
  try {
    const raw = localStorage.getItem(`tn-profile-ext-${userId || "anon"}`)
    if (raw) return JSON.parse(raw) as ProfileCompletionInput["ext"]
  } catch {
    // ignore
  }
  return {}
}

function computeCandidateProfileCompletion(input: ProfileCompletionInput) {
  const ext = input.ext || {}
  const checks = [
    { done: Boolean(input.fullName.trim() && input.fullName.trim() !== "Candidate"), weight: 10 },
    { done: Boolean(input.city.trim()), weight: 5 },
    { done: Boolean(ext.gender), weight: 5 },
    { done: Boolean(ext.dob), weight: 5 },
    { done: Boolean(ext.preferredJobType), weight: 7 },
    { done: Boolean(ext.preferredLocation), weight: 8 },
    { done: Array.isArray(ext.education) && ext.education.length > 0, weight: 10 },
    { done: input.skills.length > 0, weight: 8 },
    { done: Array.isArray(ext.languages) && ext.languages.length > 0, weight: 5 },
    { done: Array.isArray(ext.internships) && ext.internships.length > 0, weight: 7 },
    { done: Array.isArray(ext.projects) && ext.projects.length > 0, weight: 8 },
    { done: Boolean(input.summary.trim()), weight: 6 },
    { done: Array.isArray(ext.competitiveExams) && ext.competitiveExams.length > 0, weight: 6 },
    { done: input.experience.length > 0, weight: 5 },
    { done: input.resumeCount > 0, weight: 5 },
  ]
  const completionPct = Math.min(
    100,
    checks.reduce((sum, c) => sum + (c.done ? c.weight : 0), 0),
  )
  const missingCount = checks.filter((c) => !c.done).length
  return { completionPct, missingCount }
}

export function CandidateDashboard() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const {
    jobsList,
    applicationsList,
    resumeVersions,
    candidateProfile,
    submitApplication,
  } = useAppState()
  const { events: interviewEvents } = useInterviewCalendar()
  const [saved, setSaved] = useState<string[]>([])
  const [prepOpen, setPrepOpen] = useState(false)
  const [articleOpen, setArticleOpen] = useState(false)
  const [toast, setToast] = useState("")

  const displayName = candidateProfile.fullName || user?.fullName || "Candidate"
  const displayInitials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "TN"
  const displayHeadline = candidateProfile.headline || "Complete your profile headline"
  const displayCity = candidateProfile.city || "Location not set"
  const { completionPct: profileScore } = computeCandidateProfileCompletion({
    fullName: displayName,
    city: candidateProfile.city || "",
    summary: candidateProfile.summary || "",
    skills: Array.isArray(candidateProfile.skills) ? candidateProfile.skills : [],
    experience: Array.isArray(candidateProfile.experience) ? candidateProfile.experience : [],
    resumeCount: resumeVersions.length,
    ext: readStoredProfileExt(user?.id),
  })

  // AI Co-pilot & Modal states
  const [copilotResumeOpen, setCopilotResumeOpen] = useState(false)
  const [copilotNegotiateOpen, setCopilotNegotiateOpen] = useState(false)
  const [copilotPitchOpen, setCopilotPitchOpen] = useState(false)
  const [upskillModalOpen, setUpskillModalOpen] = useState(false)
  const [selectedApp, setSelectedApp] = useState<{
    id: string
    company: string
    role: string
    location: string
    stage: string
    stageTime: string
    statusTone: "purple" | "green" | "blue" | "amber"
    salary: string
    statusBadge: string
    recruiter: string
    appliedDate: string
    match: number
    interviewType?: string
  } | null>(null)
  const [applyModalJob, setApplyModalJob] = useState<{
    title: string
    company: string
    location: string
    salary: string
    match: number
  } | null>(null)
  const [selectedCvVersion, setSelectedCvVersion] = useState(
    () => resumeVersions.find((r) => r.isDefault)?.fileName || resumeVersions[0]?.fileName || "Default Resume",
  )

  // Interactive to-dos
  const [todos, setTodos] = useState<
    { id: string; text: string; due: string; done: boolean; tag: string }[]
  >([])
  const [newTodoText, setNewTodoText] = useState("")

  // Pipeline Filter
  const [pipelineFilter, setPipelineFilter] = useState<"all" | "interview" | "offer" | "review">("all")

  // Recommended Jobs filter & search
  const [jobCategory, setJobCategory] = useState<"all" | "match" | "remote" | "fintech">("all")
  const [jobSearch, setJobSearch] = useState("")

  // Interview drill practice state
  const [currentDrillIdx, setCurrentDrillIdx] = useState(0)
  const [showDrillAnswer, setShowDrillAnswer] = useState(false)
  const [speechPlaying, setSpeechPlaying] = useState(false)

  // Negotiation calculator state
  const [counterCTC, setCounterCTC] = useState(38)
  const [counterBase, setCounterBase] = useState(30)
  const [counterTone, setCounterTone] = useState<"confident" | "strategic" | "collaborative">("strategic")

  // Resume Scan tool state
  const scanCompany = jobsList[0]?.company || "Target Role"

  const toggleSave = (title: string) => {
    const exists = saved.includes(title)
    setSaved(exists ? saved.filter((t) => t !== title) : [...saved, title])
    setToast(exists ? `Removed ${title} from saved jobs` : `Saved ${title}`)
  }

  const toggleTodo = (id: string) => {
    setTodos(todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)))
  }

  const addTodo = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newTodoText.trim()) return
    setTodos([
      ...todos,
      {
        id: String(Date.now()),
        text: newTodoText.trim(),
        due: "Pending",
        done: false,
        tag: "Action",
      },
    ])
    setNewTodoText("")
    setToast("Added new task to your dashboard")
  }

  const sendRecruiterWave = (name: string, company: string) => {
    setToast(`Sent proactive intro & verified portfolio to ${name} at ${company}!`)
  }

  const nowMs = Date.now()
  const activeInterviews = interviewEvents
    .filter((e) => {
      if (e.status === "Cancelled" || e.status === "Completed") return false
      const [hh, mm] = (e.startTime || "10:00").split(":").map(Number)
      const evMs = new Date(e.year, e.month, e.day, hh || 10, mm || 0).getTime()
      return evMs >= nowMs - 30 * 60 * 1000
    })
    .sort((a, b) => {
      const aMs = new Date(a.year, a.month, a.day).getTime()
      const bMs = new Date(b.year, b.month, b.day).getTime()
      return aMs - bMs
    })
  const nextInterview = activeInterviews[0]

  const quickLinks: [string, string, typeof FileText, string][] = [
    ["My applications", String(applicationsList.length), FileText, "/candidate/applications"],
    ["Interviews", String(activeInterviews.length), CalendarDays, "/candidate/interviews"],
    ["Saved jobs", String(saved.length), Bookmark, "/candidate/jobs"],
    ["Resume versions", String(resumeVersions.length), UsersRound, "/candidate/resume"],
  ]

  const candidateSkillSet = new Set(
    (candidateProfile.skills || []).map((s) => s.trim().toLowerCase()).filter(Boolean),
  )
  const computeSkillMatch = (jobSkills: string[] = []): number => {
    const clean = jobSkills.map((s) => s.trim().toLowerCase()).filter(Boolean)
    if (clean.length === 0 || candidateSkillSet.size === 0) return 0
    const hits = clean.filter((s) => candidateSkillSet.has(s)).length
    return Math.round((hits / clean.length) * 100)
  }

  const applications = applicationsList.map((a) => {
    const tone: "purple" | "green" | "blue" | "amber" =
      a.stage === "Offer"
        ? "green"
        : a.stage === "Interview"
          ? "purple"
          : a.stage === "Shortlisted"
            ? "blue"
            : "amber"
    const matchingJob = jobsList.find(
      (j) => j.title.toLowerCase() === a.jobTitle.toLowerCase(),
    )
    return {
      id: a.id,
      company: a.company,
      role: a.jobTitle,
      location: a.location || "Remote",
      stage: a.stage,
      stageTime: a.updatedText,
      statusTone: tone,
      salary: a.salary || "Competitive",
      statusBadge: a.stage,
      recruiter: `${a.company} Hiring Team`,
      appliedDate: a.appliedDate,
      match: computeSkillMatch(matchingJob?.skills || []),
      interviewType: a.resumeUsed,
    }
  })

  const filteredApps = applications.filter((app) => {
    if (pipelineFilter === "interview") return app.statusTone === "purple" || app.statusTone === "blue"
    if (pipelineFilter === "offer") return app.statusTone === "green"
    if (pipelineFilter === "review") return app.statusTone === "amber"
    return true
  })

  const baseJobs = jobsList
    .filter((j) => j.status === "Active")
    .slice(0, 6)
    .map((job) => ({
      id: job.id,
      title: job.title,
      company: job.company,
      initials: job.company
        .split(/\s+/)
        .filter(Boolean)
        .map((w) => w[0])
        .slice(0, 2)
        .join("")
        .toUpperCase() || "TN",
      location: job.location,
      salary: job.salary,
      tags: job.skills || [],
      posted: job.age,
      match: computeSkillMatch(job.skills || []),
      category:
        job.location.toLowerCase().includes("remote") || job.location.toLowerCase().includes("hybrid")
          ? "remote"
          : "match",
    }))

  const filteredJobs = baseJobs.filter((job) => {
    const matchesSearch =
      job.title.toLowerCase().includes(jobSearch.toLowerCase()) ||
      job.company.toLowerCase().includes(jobSearch.toLowerCase())
    if (!matchesSearch) return false
    if (jobCategory === "match") return job.match >= 90
    if (jobCategory === "remote") return job.location.toLowerCase().includes("remote") || job.location.toLowerCase().includes("hybrid")
    if (jobCategory === "fintech") return job.company === "CRED" || job.company === "PhonePe" || job.company === "Razorpay"
    return true
  })

  const drillQuestions = [
    {
      q: "How do you defend high-fidelity design decisions against stakeholders when short-term conversion metrics conflict with long-term UX?",
      context: "Common in senior and staff design interviews",
      answer: "1) Acknowledge the core business metric upfront to build trust. 2) Reframe the friction as long-term retention & churn prevention rather than 'aesthetics'. 3) Propose a guardrail metric A/B test (e.g. Test aggressive popups with 14-day user cohort retention monitored alongside immediate conversion).",
      keywords: ["Guardrail metrics", "Retention cohort analysis", "Empathetic business alignment"],
    },
    {
      q: "Walk us through an end-to-end design token architecture you scaled across Figma and a production React/Tailwind codebase.",
      context: "Common portfolio review focus area",
      answer: "1) Three-tier token schema: Global Primitives (colors/scales) -> Semantic Intent (surface-canvas, text-muted) -> Component Overrides. 2) CI/CD automation pipeline syncing Figma Variables to Style Dictionary JSON. 3) Automated linter disallowing raw hex codes in PRs.",
      keywords: ["Semantic token abstraction", "Style Dictionary", "Zero unaliased hex policies"],
    },
    {
      q: "How do you integrate autonomous AI agents into candidate onboarding workflows without creating algorithmic distrust?",
      context: "Key question for modern AI recruiting platforms",
      answer: "1) Explainability by default: Show clear match criteria breakdown (e.g., 94% match = 4 skills matched + 1 gap). 2) Always provide human escalation buttons. 3) Prevent cognitive overload by presenting AI recommendations as suggested drafts rather than irreversible decisions.",
      keywords: ["Explainable AI (XAI)", "Human-in-the-loop fallback", "Cognitive transparency"],
    },
  ]

  const profileSkillSet = new Set(
    (candidateProfile.skills || [])
      .map((skill) => skill.trim().toLowerCase())
      .filter(Boolean),
  )
  const marketSkillCounts = (() => {
    const counts = new Map<string, number>()
    for (const job of jobsList) {
      for (const skill of job.skills || []) {
        const key = skill.trim()
        if (!key) continue
        counts.set(key, (counts.get(key) || 0) + 1)
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4)
  })()
  const skillsMatrix = marketSkillCounts.map(([skill, count], idx) => ({
    name: skill,
    score: Math.round((count / (jobsList.length || 1)) * 100),
    growth: `${count} ${count === 1 ? "role" : "roles"}`,
    tone: (idx % 3 === 0 ? "green" : idx % 3 === 1 ? "purple" : "blue") as "green" | "purple" | "blue",
    status: profileSkillSet.has(skill.toLowerCase()) ? "In profile" : "Gap",
  }))
  const topSkillGap = skillsMatrix.find((item) => item.status === "Gap")

  const recruiterPulse = applicationsList.slice(0, 3).map((app) => ({
    name: `${app.company} Hiring Team`,
    role: app.jobTitle,
    action: `Application status: ${app.stage}`,
    time: app.updatedAgo || app.appliedDate,
    initials: app.companyInitials || "TN",
    company: app.company,
  }))

  return (
    <div className="home-simple">
      {/* Left Column: Profile & Navigation */}
      <aside className="home-left">
        <Card className="home-profile">
          <div
            className="home-avatar-ring"
            style={{ "--p": profileScore } as CSSProperties}
          >
            <span>{displayInitials}</span>
          </div>
          <small className="home-ring-label">{profileScore}% complete</small>
          <h2>{displayName}</h2>
          <p>{displayHeadline}</p>
          <p className="home-muted">{displayCity}</p>
          <small className="home-faint">Profile active & open to offers</small>
          <Button
            className="home-pill-btn"
            onClick={() => navigate("/candidate/profile")}
          >
            Edit profile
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

        {/* Market Worth Mini Card */}
        <Card className="home-side-card">
          <div className="home-section-head">
            <span className="eyebrow">Profile &amp; Market</span>
            <Badge tone="green">{profileScore}% Ready</Badge>
          </div>
          <h3>{candidateProfile.expectedCtc || "Set Expected CTC"}</h3>
          <p>
            {displayCity} · {displayHeadline}
          </p>
          <div className="salary-benchmark-bar">
            <div className="benchmark-track">
              <div className="benchmark-fill" style={{ width: `${profileScore}%` }} />
            </div>
            <div className="benchmark-labels">
              <span>{candidateProfile.noticePeriod || "Notice TBD"}</span>
              <strong className="text-blue-600 font-semibold">{jobsList.filter((j) => j.status === "Active").length} Live Jobs</strong>
              <span>{candidateProfile.skills.length} Skills</span>
            </div>
          </div>
          <button
            type="button"
            className="home-link"
            onClick={() => navigate("/candidate/radar")}
          >
            Explore opportunity radar →
          </button>
        </Card>
      </aside>

      {/* Center Column: Primary Workflows & Live Tracker */}
      <section className="home-center">
        {/* Hero banner */}
        <button
          type="button"
          className="home-hero"
          onClick={() => navigate("/candidate/radar")}
        >
          <h2>
            What’s your <span>market worth?</span>
          </h2>
          <p>
            See how your {candidateProfile.skills.slice(0, 2).join(" & ") || "profile"} skills match active roles in {displayCity}.
          </p>
          <div className="home-hero-chips">
            {[
              [String(jobsList.filter((j) => j.status === "Active").length), "open roles"],
              [candidateProfile.expectedCtc || "Not set", "target CTC"],
              [`${profileScore}%`, "profile readiness"],
              [String(candidateProfile.skills.length), "listed skills"],
            ].map(([value, label]) => (
              <span key={label}>
                <strong>{value}</strong>
                <small>{label}</small>
              </span>
            ))}
          </div>
        </button>

        {/* AI Career Co-Pilot Bar (New Feature) */}
        <section className="copilot-section">
          <div className="copilot-header">
            <div>
              <span className="copilot-badge">
                <Sparkles size={12} /> AI Career Co-Pilot
              </span>
              <h3 className="text-base font-bold text-gray-900 mt-1">Instant AI Accelerators</h3>
            </div>
            <span className="text-xs text-gray-500 font-medium">Based on your profile</span>
          </div>
          <div className="copilot-grid">
            <div
              className="copilot-card"
              role="button"
              tabIndex={0}
              onClick={() => setCopilotResumeOpen(true)}
              onKeyDown={(e) => e.key === "Enter" && setCopilotResumeOpen(true)}
            >
              <div className="copilot-icon-wrap bg-blue-100 text-blue-600">
                <FileCheck2 size={18} />
              </div>
              <strong>ATS Resume Scanner</strong>
              <small>Simulate recruiter parser score & identify missing high-ROI keywords.</small>
            </div>

            <div
              className="copilot-card"
              role="button"
              tabIndex={0}
              onClick={() => setCopilotNegotiateOpen(true)}
              onKeyDown={(e) => e.key === "Enter" && setCopilotNegotiateOpen(true)}
            >
              <div className="copilot-icon-wrap bg-green-100 text-green-600">
                <IndianRupee size={18} />
              </div>
              <strong>Salary Counter Pitch</strong>
              <small>Generate counter-offer scripts tailored to your target CTC.</small>
            </div>

            <div
              className="copilot-card"
              role="button"
              tabIndex={0}
              onClick={() => setCopilotPitchOpen(true)}
              onKeyDown={(e) => e.key === "Enter" && setCopilotPitchOpen(true)}
            >
              <div className="copilot-icon-wrap bg-purple-100 text-purple-600">
                <Bot size={18} />
              </div>
              <strong>60s Elevator Pitch</strong>
              <small>AI-tailored intro speech for {displayHeadline}.</small>
            </div>
          </div>
        </section>

        {/* Upcoming Interview Highlight */}
        <Card className="home-feature">
          <span className="home-tag">
            {nextInterview ? `${nextInterview.timeLabel}` : "Interview Readiness"}
          </span>
          <div className="home-feature-copy">
            <h3>
              {nextInterview
                ? `Upcoming: ${nextInterview.roundType}`
                : "No upcoming interviews scheduled yet"}
            </h3>
            <ul>
              {nextInterview ? (
                <>
                  <li>
                    <CalendarDays size={17} /> {nextInterview.timeLabel} · {nextInterview.durationMins} minutes · {nextInterview.format}
                  </li>
                  <li>
                    <Building2 size={17} /> {nextInterview.company} · {nextInterview.role}
                  </li>
                </>
              ) : (
                <li>
                  <CalendarDays size={17} /> Apply to active roles or book open interviewer slots to schedule rounds.
                </li>
              )}
            </ul>
            <div className="flex gap-2">
              <Button
                className="home-pill-btn"
                onClick={() => (nextInterview ? setPrepOpen(true) : navigate("/candidate/jobs"))}
              >
                {nextInterview ? "View preparation guide" : "Browse open roles"}
              </Button>
              <Button
                variant="secondary"
                className="home-pill-btn"
                onClick={() => navigate("/candidate/calendar")}
              >
                Open calendar
              </Button>
            </div>
          </div>
          <img
            src={homeImages.interview}
            alt="Candidate preparing for an interview on a laptop"
          />
        </Card>

        {/* Live Application Pipeline Tracker (New Feature) */}
        <Card className="pipeline-card">
          <div className="home-section-head">
            <div>
              <h3>Active Application Pipeline</h3>
              <p>Track real-time candidate stage progression and pending action items</p>
            </div>
            <Button
              variant="secondary"
              className="text-xs h-8"
              onClick={() => navigate("/candidate/applications")}
            >
              Full pipeline <ArrowRight size={13} />
            </Button>
          </div>

          <div className="pipeline-filter-tabs">
            <button
              type="button"
              className={`pipeline-tab ${pipelineFilter === "all" ? "active" : ""}`}
              onClick={() => setPipelineFilter("all")}
            >
              All ({applications.length})
            </button>
            <button
              type="button"
              className={`pipeline-tab ${pipelineFilter === "interview" ? "active" : ""}`}
              onClick={() => setPipelineFilter("interview")}
            >
              Interviews ({applications.filter((a) => a.statusTone === "purple" || a.statusTone === "blue").length})
            </button>
            <button
              type="button"
              className={`pipeline-tab ${pipelineFilter === "offer" ? "active" : ""}`}
              onClick={() => setPipelineFilter("offer")}
            >
              Offers ({applications.filter((a) => a.statusTone === "green").length})
            </button>
            <button
              type="button"
              className={`pipeline-tab ${pipelineFilter === "review" ? "active" : ""}`}
              onClick={() => setPipelineFilter("review")}
            >
              Screening ({applications.filter((a) => a.statusTone === "amber").length})
            </button>
          </div>

          <div className="pipeline-list">
            {filteredApps.length === 0 ? (
              <div className="p-6 text-center text-xs text-gray-500">
                No active applications yet.{" "}
                <button
                  type="button"
                  onClick={() => navigate("/candidate/jobs")}
                  className="text-blue-600 font-semibold hover:underline cursor-pointer"
                >
                  Browse open roles
                </button>
              </div>
            ) : (
              filteredApps.map((app) => (
              <div key={app.id} className="pipeline-row">
                <div className="pipeline-avatar">
                  {app.company.slice(0, 2).toUpperCase()}
                </div>
                <div className="pipeline-info">
                  <div className="flex items-center gap-2">
                    <h4>{app.role}</h4>
                    <Badge tone={app.statusTone}>{app.statusBadge}</Badge>
                  </div>
                  <p>
                    <span className="font-semibold text-gray-800">{app.company}</span>
                    <span>·</span>
                    <span>{app.location}</span>
                    <span>·</span>
                    <span className="text-gray-900 font-medium">{app.salary}</span>
                    <span>·</span>
                    <span className="text-indigo-600 font-semibold">{app.match}% match</span>
                  </p>
                </div>
                <div className="pipeline-actions">
                  <Button
                    variant="secondary"
                    className="h-8 text-xs px-3"
                    onClick={() => setSelectedApp(app)}
                  >
                    View details
                  </Button>
                  {app.stage === "Offer" && (
                    <Button
                      className="h-8 text-xs px-3"
                      onClick={() => setCopilotNegotiateOpen(true)}
                    >
                      Counter
                    </Button>
                  )}
                  {app.stage === "Interview" && (
                    <Button
                      className="h-8 text-xs px-3"
                      onClick={() => setPrepOpen(true)}
                    >
                      Prep
                    </Button>
                  )}
                </div>
              </div>
            ))
            )}
          </div>
        </Card>

        {/* AI Skill Gap & Market Readiness Matrix (New Feature) */}
        <Card className="home-section">
          <div className="home-section-head">
            <div>
              <h3>Skill Gap & Market Demand</h3>
              <p>
                Based on {jobsList.length} live job {jobsList.length === 1 ? "posting" : "postings"}
              </p>
            </div>
            <Button
              variant="secondary"
              className="text-xs h-8"
              onClick={() => setUpskillModalOpen(true)}
            >
              <Lightbulb size={13} /> 14-Day Sprint Plan
            </Button>
          </div>

          <div className="skill-matrix-grid">
            {skillsMatrix.length === 0 && (
              <p className="p-3 text-xs text-gray-500">
                No skills have been listed on live job postings yet.
              </p>
            )}
            {skillsMatrix.map((item) => (
              <div key={item.name} className="skill-item">
                <div className="skill-head">
                  <span>{item.name}</span>
                  <span className="skill-growth-tag">{item.growth}</span>
                </div>
                <div className="flex items-center justify-between text-xs text-gray-500 mb-1.5">
                  <span className="font-bold text-gray-900">{item.score}% of roles</span>
                  <Badge tone={item.tone}>{item.status}</Badge>
                </div>
                <Progress value={item.score} tone={item.tone === "purple" ? "purple" : item.tone === "green" ? "green" : "blue"} />
              </div>
            ))}
          </div>

          <div className="mt-4 p-3 bg-purple-50/70 border border-purple-200/60 rounded-xl flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Sparkles size={16} className="text-purple-600" />
              <span className="text-xs text-purple-900 font-medium">
                Recommendation:{" "}
                {topSkillGap ? (
                  <>
                    add <strong>{topSkillGap.name}</strong> to your profile — it appears in{" "}
                    {topSkillGap.growth} of live postings.
                  </>
                ) : (
                  "your profile already lists the most requested skills in live postings."
                )}
              </span>
            </div>
            <button
              type="button"
              className="text-xs font-bold text-purple-700 hover:underline cursor-pointer whitespace-nowrap ml-2"
              onClick={() => setUpskillModalOpen(true)}
            >
              Start Sprint →
            </button>
          </div>
        </Card>

        {/* Interactive AI Interview Drill & Flashcard (New Feature) */}
        <Card className="home-section">
          <div className="home-section-head">
            <div>
              <span className="eyebrow text-green-700">Daily warm-up</span>
              <h3>AI Interview Flashcard Drill</h3>
              <p>Practice tough scenario questions asked by hiring managers</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-gray-500 font-medium">
                Question {currentDrillIdx + 1} of {drillQuestions.length}
              </span>
              <Button
                variant="secondary"
                className="h-8 text-xs px-2.5"
                onClick={() => {
                  setCurrentDrillIdx((prev) => (prev + 1) % drillQuestions.length)
                  setShowDrillAnswer(false)
                }}
              >
                Next question →
              </Button>
            </div>
          </div>

          <div className="interview-drill-box">
            <div className="flex items-center justify-between text-xs text-gray-600">
              <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                <Target size={13} /> {drillQuestions[currentDrillIdx].context}
              </span>
              <Badge tone="purple">STAR Model</Badge>
            </div>

            <p className="drill-question">
              "{drillQuestions[currentDrillIdx].q}"
            </p>

            <div className="flex items-center gap-3 mt-3">
              <Button
                variant={showDrillAnswer ? "secondary" : "primary"}
                className="h-8 text-xs"
                onClick={() => setShowDrillAnswer(!showDrillAnswer)}
              >
                <Sparkles size={13} />
                {showDrillAnswer ? "Hide AI Answer" : "Reveal Model STAR Answer"}
              </Button>

              <Button
                variant="ghost"
                className="h-8 text-xs text-gray-600"
                onClick={() => {
                  setSpeechPlaying(true)
                  setTimeout(() => setSpeechPlaying(false), 2000)
                  setToast("Simulating audio model delivery...")
                }}
              >
                <Play size={13} />
                {speechPlaying ? "Playing..." : "Hear audio sample"}
              </Button>
            </div>

            {showDrillAnswer && (
              <div className="drill-reveal-box">
                <strong className="text-gray-900 block mb-1">Recommended Response Strategy:</strong>
                <p>{drillQuestions[currentDrillIdx].answer}</p>
                <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                  <span className="text-xs font-semibold text-gray-700">Key proof points:</span>
                  {drillQuestions[currentDrillIdx].keywords.map((kw) => (
                    <span key={kw} className="text-xs bg-white border border-gray-200 px-2 py-0.5 rounded-md font-medium text-gray-800">
                      {kw}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Card>

        {/* Jobs Picked for You with Filter & Instant Search */}
        <Card className="home-section">
          <div className="home-section-head">
            <div>
              <h3>Jobs Picked for You</h3>
              <p>Ranked by semantic match with your design leadership experience</p>
            </div>
            <button
              type="button"
              className="home-link"
              onClick={() => navigate("/candidate/jobs")}
            >
              View all ({jobsList.filter((j) => j.status === "Active").length})
            </button>
          </div>

          {/* Job Filter Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex gap-2">
              <button
                type="button"
                className={`pipeline-tab ${jobCategory === "all" ? "active" : ""}`}
                onClick={() => setJobCategory("all")}
              >
                All Roles
              </button>
              <button
                type="button"
                className={`pipeline-tab ${jobCategory === "match" ? "active" : ""}`}
                onClick={() => setJobCategory("match")}
              >
                Top Match (90%+)
              </button>
              <button
                type="button"
                className={`pipeline-tab ${jobCategory === "remote" ? "active" : ""}`}
                onClick={() => setJobCategory("remote")}
              >
                Remote / Hybrid
              </button>
              <button
                type="button"
                className={`pipeline-tab ${jobCategory === "fintech" ? "active" : ""}`}
                onClick={() => setJobCategory("fintech")}
              >
                Fintech & AI
              </button>
            </div>
            <div className="w-56">
              <Input
                placeholder="Filter by title or company..."
                value={jobSearch}
                onChange={(e) => setJobSearch(e.target.value)}
                className="h-8 text-xs"
              />
            </div>
          </div>

          <div className="home-job-row">
            {filteredJobs.slice(0, 3).map((job) => (
              <div
                className="home-job-tile"
                key={job.title}
                role="button"
                tabIndex={0}
                onClick={() => setApplyModalJob(job)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") setApplyModalJob(job)
                }}
              >
                <div className="home-job-top">
                  <span className="company-logo">{job.initials}</span>
                  <button
                    type="button"
                    className="home-save"
                    aria-label={`Save ${job.title}`}
                    onClick={(e) => {
                      e.stopPropagation()
                      toggleSave(job.title)
                    }}
                  >
                    <Bookmark
                      size={17}
                      className={saved.includes(job.title) ? "filled" : ""}
                    />
                  </button>
                </div>
                <strong>{job.title}</strong>
                <small>
                  {job.company} · {job.location}
                </small>
                <div className="home-job-tags">
                  <span>{job.salary}</span>
                  <span className="match">{job.match}% match</span>
                </div>
                <div className="mt-2.5 pt-2 border-t border-gray-100 flex items-center justify-between">
                  <span className="text-xs text-indigo-600 font-semibold flex items-center gap-1">
                    <Sparkles size={12} /> 1-Click AI Apply
                  </span>
                  <ChevronRight size={13} className="text-gray-400" />
                </div>
              </div>
            ))}
          </div>
        </Card>
      </section>

      {/* Right Column: Interactive To-Dos, Recruiter Pulse, Guide */}
      <aside className="home-right">
        {/* Interview Calendar & Upcoming Rounds Preview Card */}
        <Card className="home-side-card border-indigo-200/90 shadow-xs">
          <div className="home-section-head">
            <div>
              <span className="eyebrow text-indigo-600">Schedule</span>
              <h3 className="font-bold">Interview Calendar</h3>
            </div>
            <Button
              variant="secondary"
              className="text-xs h-7 px-2"
              onClick={() => navigate("/candidate/calendar")}
            >
              Full Calendar →
            </Button>
          </div>

          {/* Mini-Week Ribbon */}
          <div className="grid grid-cols-7 gap-1 my-2 bg-slate-50 p-1.5 rounded-xl border border-gray-100 text-center">
            {Array.from({ length: 7 }, (_, i) => {
              const d = new Date()
              d.setDate(d.getDate() + i)
              const hasEvent = activeInterviews.some(
                (ev) => ev.year === d.getFullYear() && ev.month === d.getMonth() && ev.day === d.getDate(),
              )
              return {
                day: d.toLocaleDateString("en-US", { weekday: "narrow" }),
                num: d.getDate(),
                key: d.toISOString().slice(0, 10),
                hasEvent,
                today: i === 0,
              }
            }).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={() => navigate("/candidate/calendar")}
                className={`flex flex-col items-center py-1 rounded-lg transition ${
                  item.today
                    ? "bg-indigo-600 text-white font-bold"
                    : item.hasEvent
                      ? "bg-indigo-50 text-indigo-900 font-semibold"
                      : "text-gray-400 hover:bg-gray-100"
                }`}
              >
                <span className="text-[10px]">{item.day}</span>
                <span className="text-xs">{item.num}</span>
                {item.hasEvent && !item.today && (
                  <span className="w-1 h-1 rounded-full bg-indigo-600 mt-0.5" />
                )}
              </button>
            ))}
          </div>

          <div className="space-y-2 mt-2">
            {activeInterviews.length === 0 ? (
              <div className="p-3 rounded-xl bg-slate-50 border border-gray-200 text-xs text-gray-500 text-center">
                No upcoming interviews scheduled.
              </div>
            ) : (
              activeInterviews.slice(0, 2).map((ev) => (
                <div key={ev.id} className="p-2.5 rounded-xl bg-blue-50/70 border border-blue-200/80 text-xs">
                  <div className="flex items-center justify-between text-blue-900 font-bold mb-0.5">
                    <span>{ev.company}</span>
                    <Badge tone="purple">{ev.status}</Badge>
                  </div>
                  <p className="text-blue-800 font-medium">{ev.roundType} · {ev.timeLabel}</p>
                  <div className="flex items-center justify-between mt-1 text-[11px] text-blue-700">
                    <span>{ev.format} ({ev.durationMins}m)</span>
                    <button
                      type="button"
                      className="font-bold underline hover:text-blue-900"
                      onClick={() => navigate("/candidate/calendar")}
                    >
                      View Details
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          <Button
            className="w-full text-xs h-8 mt-3"
            onClick={() => navigate("/candidate/calendar")}
          >
            <CalendarDays size={13} /> Open Interview Calendar & Sync
          </Button>
        </Card>

        {/* Candidate Action Checklist */}
        <Card className="home-side-card">
          <div className="home-section-head">
            <div>
              <span className="eyebrow">Action items</span>
              <h3 className="font-bold">Due Deadlines</h3>
            </div>
            <Badge tone="blue">
              {todos.filter((t) => !t.done).length} open
            </Badge>
          </div>

          <div className="flex flex-col">
            {todos.map((todo) => (
              <label
                key={todo.id}
                className={`todo-item ${todo.done ? "checked" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={todo.done}
                  onChange={() => toggleTodo(todo.id)}
                  className="todo-checkbox"
                />
                <div className="flex-1 min-w-0">
                  <span className="font-medium block leading-snug">{todo.text}</span>
                  <div className="flex items-center gap-2 mt-0.5">
                    <small className="text-xs text-amber-700 font-medium">{todo.due}</small>
                    <span className="text-[10px] bg-gray-100 px-1.5 py-0.5 rounded text-gray-600">
                      {todo.tag}
                    </span>
                  </div>
                </div>
              </label>
            ))}
          </div>

          <form onSubmit={addTodo} className="flex gap-2 mt-3 pt-2 border-t border-gray-100">
            <Input
              placeholder="+ Add personal task..."
              value={newTodoText}
              onChange={(e) => setNewTodoText(e.target.value)}
              className="h-8 text-xs"
            />
            <Button type="submit" variant="secondary" className="h-8 text-xs px-2.5">
              <Plus size={14} />
            </Button>
          </form>
        </Card>

        {/* Live Recruiter Pulse Activity */}
        <Card className="home-side-card">
          <div className="home-section-head">
            <div>
              <span className="eyebrow text-indigo-600">Live Pulse</span>
              <h3 className="font-bold">Recruiter Views</h3>
            </div>
            <Badge tone="green">Real-time</Badge>
          </div>
          <p className="text-xs text-gray-500 mb-2">
            Hiring leaders actively viewing your credentials
          </p>

          <div className="flex flex-col">
            {recruiterPulse.map((item) => (
              <div key={item.name} className="recruiter-pulse-item">
                <div className="recruiter-avatar">{item.initials}</div>
                <div className="min-w-0">
                  <strong className="block text-xs font-semibold text-gray-900 truncate">
                    {item.name}
                  </strong>
                  <span className="text-[11px] text-gray-500 block truncate">
                    {item.role}
                  </span>
                  <span className="text-[10px] text-indigo-600 block">
                    {item.action} · {item.time}
                  </span>
                </div>
                <button
                  type="button"
                  title="Send quick introduction"
                  className="p-1.5 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition"
                  onClick={() => sendRecruiterWave(item.name, item.company)}
                >
                  <Send size={13} />
                </button>
              </div>
            ))}
          </div>

          <Button
            variant="secondary"
            className="w-full text-xs h-8 mt-2"
            onClick={() => navigate("/candidate/profile")}
          >
            Manage profile visibility
          </Button>
        </Card>

        {/* Portfolio Review Prep Guide Card */}
        <Card className="home-article">
          <img
            src={homeImages.article}
            alt="Designer sketching on a drawing tablet beside a laptop"
          />
          <div>
            <span className="eyebrow">Hiring playbook</span>
            <h3>How to ace a portfolio review: story, process and outcomes</h3>
            <p>
              Hiring panels decide in the first ten minutes. Lead with the
              problem, show how you got there, and close with measurable
              impact.
            </p>
            <button
              type="button"
              className="home-link"
              onClick={() => setArticleOpen(true)}
            >
              Read full article →
            </button>
          </div>
        </Card>
      </aside>

      {/* MODAL 1: Next Interview Prep Guide */}
      <Modal
        open={prepOpen}
        onClose={() => setPrepOpen(false)}
        title={`Preparation guide · ${nextInterview?.company || "Upcoming Interview"}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPrepOpen(false)}>
              Close
            </Button>
            <Button
              onClick={() => {
                setPrepOpen(false)
                navigate("/candidate/assistant")
              }}
            >
              Practise with AI <ArrowRight size={15} />
            </Button>
          </>
        }
      >
        <div className="suggestion-list">
          <div>
            <Badge tone="green">First 15 min</Badge>
            <p>Introduce the role you are interviewing for and the scale of the team you work with.</p>
          </div>
          <div>
            <Badge tone="blue">Next 30 min</Badge>
            <p>
              Walk through one project from your resume and the measurable
              outcome you delivered.
            </p>
          </div>
          <div>
            <Badge tone="purple">Last 15 min</Badge>
            <p>Questions on design system governance, multi-brand theming, and engineering handoff.</p>
          </div>
        </div>
      </Modal>

      {/* MODAL 2: Reading Guide */}
      <Modal
        open={articleOpen}
        onClose={() => setArticleOpen(false)}
        title="How to ace a portfolio review"
        footer={<Button onClick={() => setArticleOpen(false)}>Done</Button>}
      >
        <div className="space-y-3 text-sm text-gray-700">
          <p>
            <strong>1. Start with the problem.</strong> One sentence on who was
            struggling and why it mattered to the business.
          </p>
          <p>
            <strong>2. Show two or three key decisions.</strong> Explain the
            options you considered and why you chose one over another.
          </p>
          <p>
            <strong>3. End with outcomes.</strong> Share a number, such as
            conversion, time saved or adoption, and what you would do next.
          </p>
        </div>
      </Modal>

      {/* MODAL 3: AI ATS Resume Scanner Modal */}
      <Modal
        open={copilotResumeOpen}
        onClose={() => setCopilotResumeOpen(false)}
        title="AI ATS Resume Scanner & Matcher"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCopilotResumeOpen(false)}>
              Close
            </Button>
            <Button
              onClick={() => {
                setCopilotResumeOpen(false)
                setToast("Applied suggested bullet points to your primary resume draft!")
              }}
            >
              <Check size={14} /> Adopt Suggested Bullet Points
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between p-3 bg-gray-50 border border-gray-200 rounded-xl">
            <div>
              <span className="text-xs text-gray-500 font-semibold block">Target Job Description</span>
              <strong className="text-sm text-gray-900">{scanCompany} · Staff Product Designer</strong>
            </div>
            <div className="text-right">
              <span className="text-xs text-emerald-600 font-bold block">Skill Match Score</span>
              <span className="text-xl font-extrabold text-emerald-700">
                {computeSkillMatch(
                  jobsList.find((j) => j.company === scanCompany)?.skills ||
                    jobsList[0]?.skills ||
                    [],
                )}%
              </span>
            </div>
          </div>

          <div>
            <span className="text-xs font-bold text-gray-700 block mb-1">Keywords Detected in Your Resume</span>
            <div className="flex flex-wrap gap-1.5">
              {["Design Tokens", "Figma Variables", "Design System Governance", "A/B Testing", "Fintech UX", "Cross-functional Leadership"].map((kw) => (
                <span key={kw} className="text-xs bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full font-medium">
                  ✓ {kw}
                </span>
              ))}
            </div>
          </div>

          <div>
            <span className="text-xs font-bold text-gray-700 block mb-1">Missing High-Impact Keywords</span>
            <div className="flex flex-wrap gap-1.5">
              {["Agentic UX Workflows", "RBI Compliance UX", "Multi-brand Tokenization"].map((kw) => (
                <span key={kw} className="text-xs bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full font-medium">
                  + {kw}
                </span>
              ))}
            </div>
          </div>

          <div className="p-3 bg-indigo-50/60 border border-indigo-200 rounded-xl">
            <span className="text-xs font-bold text-indigo-900 flex items-center gap-1.5 mb-1">
              <Sparkles size={13} /> AI Suggested Resume Bullet Rewrite:
            </span>
            <p className="text-xs text-gray-700 italic">
              "Architected cross-platform design token pipeline reducing frontend handoff cycles by 42% while complying with multi-brand Fintech governance standards."
            </p>
          </div>
        </div>
      </Modal>

      {/* MODAL 4: Salary Negotiation Counter-Offer Pitcher */}
      <Modal
        open={copilotNegotiateOpen}
        onClose={() => setCopilotNegotiateOpen(false)}
        title="AI Salary Counter-Offer Strategist"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCopilotNegotiateOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={async () => {
                const draftText = `Hi ${scanCompany || "Hiring"} team, thank you for the offer. Based on my experience and market benchmarks, I would like to propose ₹${counterCTC}L total CTC with ₹${counterBase}L fixed component (${counterTone} approach).`
                try {
                  if (!navigator.clipboard?.writeText) {
                    throw new Error("Clipboard API unavailable")
                  }
                  await navigator.clipboard.writeText(draftText)
                  setCopilotNegotiateOpen(false)
                  setToast("Copied customized counter-offer email draft to clipboard!")
                } catch {
                  setToast("Could not access clipboard automatically. Please copy the draft manually.")
                }
              }}
            >
              <Copy size={14} /> Copy Pitch Email Draft
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <label className="text-xs font-semibold text-gray-700">
              Target CTC (₹ Lakhs)
              <Input
                type="number"
                value={counterCTC}
                onChange={(e) => setCounterCTC(Number(e.target.value))}
                className="mt-1"
              />
            </label>
            <label className="text-xs font-semibold text-gray-700">
              Fixed Base (₹ Lakhs)
              <Input
                type="number"
                value={counterBase}
                onChange={(e) => setCounterBase(Number(e.target.value))}
                className="mt-1"
              />
            </label>
          </div>

          <div>
            <span className="text-xs font-semibold text-gray-700 block mb-1">Pitch Tone</span>
            <div className="flex gap-2">
              {(["strategic", "confident", "collaborative"] as const).map((tone) => (
                <button
                  key={tone}
                  type="button"
                  className={`pipeline-tab capitalize ${counterTone === tone ? "active" : ""}`}
                  onClick={() => setCounterTone(tone)}
                >
                  {tone}
                </button>
              ))}
            </div>
          </div>

          <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl text-xs text-gray-700 space-y-2">
            <strong className="block text-gray-900 font-bold">Generated AI Counter-Pitch Draft:</strong>
            <p>
              "Dear Hiring Team, thank you for the offer. After reviewing the scope of the role, I would be glad to accept at a total CTC of <strong>₹{counterCTC}L</strong> (with <strong>₹{counterBase}L</strong> base salary and the balance in performance ESOPs)."
            </p>
          </div>
        </div>
      </Modal>

      {/* MODAL 5: 60s Elevator Pitch Generator */}
      <Modal
        open={copilotPitchOpen}
        onClose={() => setCopilotPitchOpen(false)}
        title="AI 60-Second Interview Elevator Pitch"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCopilotPitchOpen(false)}>
              Done
            </Button>
            <Button
              onClick={() => {
                setSpeechPlaying(true)
                setTimeout(() => setSpeechPlaying(false), 3000)
                setToast("Playing simulated speech delivery...")
              }}
            >
              <Play size={14} /> Practice Audio Walkthrough
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="p-3 bg-purple-50 border border-purple-200 rounded-xl">
            <span className="text-xs font-bold text-purple-900 block mb-1">
              Tailored for: {displayHeadline}
            </span>
            <p className="text-xs text-gray-700 leading-relaxed">
              &ldquo;Hi, I’m {displayName}. My background focuses on {displayHeadline}
              {candidateProfile.skills.length > 0 ? ` with hands-on expertise in ${candidateProfile.skills.slice(0, 4).join(", ")}` : ""}.
              I’m excited to bring measurable impact and strong cross-functional execution to your team.&rdquo;
            </p>
          </div>
          <div className="flex items-center justify-between text-xs text-gray-500">
            <span>⏱️ Delivery duration: ~55 seconds</span>
            <span>⭐ Tone: Impact-driven & Authentic</span>
          </div>
        </div>
      </Modal>

      {/* MODAL 6: 14-Day Upskill Sprint Roadmap */}
      <Modal
        open={upskillModalOpen}
        onClose={() => setUpskillModalOpen(false)}
        title="14-Day AI Career Upskill Sprint"
        footer={
          <Button onClick={() => setUpskillModalOpen(false)}>
            Close Roadmap
          </Button>
        }
      >
        <div className="space-y-3 text-xs text-gray-700">
          <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl">
            <strong className="text-blue-900 block font-bold mb-1">Week 1: Token Pipeline & Code Handoff</strong>
            <ul className="list-disc list-inside space-y-1 text-gray-600">
              <li>Configure Style Dictionary with Figma Variables export</li>
              <li>Implement semantic light/dark mode tokens in React & Tailwind CSS</li>
              <li>Setup automated Figma-to-code PR validation GitHub Action</li>
            </ul>
          </div>

          <div className="p-3 bg-purple-50 border border-purple-200 rounded-xl">
            <strong className="text-purple-900 block font-bold mb-1">Week 2: Agentic UX & Explainable AI Patterns</strong>
            <ul className="list-disc list-inside space-y-1 text-gray-600">
              <li>Design candidate multi-step reasoning transparency cards</li>
              <li>Build human-in-the-loop fallback controls and confirmation states</li>
              <li>Publish interactive case study to portfolio with live metric proof points</li>
            </ul>
          </div>
        </div>
      </Modal>

      {/* MODAL 7: 1-Click AI Easy Apply Modal */}
      {applyModalJob && (
        <Modal
          open={Boolean(applyModalJob)}
          onClose={() => setApplyModalJob(null)}
          title={`1-Click AI Apply · ${applyModalJob.company}`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setApplyModalJob(null)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  submitApplication({
                    jobTitle: applyModalJob.title,
                    company: applyModalJob.company,
                    location: applyModalJob.location,
                    salary: applyModalJob.salary,
                    resumeUsed: selectedCvVersion,
                  })
                  const comp = applyModalJob.company
                  setApplyModalJob(null)
                  setToast(`Application submitted to ${comp}!`)
                }}
              >
                <Sparkles size={14} /> Submit Application
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <div className="flex items-center justify-between p-3 bg-gray-50 border border-gray-200 rounded-xl">
              <div>
                <strong className="text-sm text-gray-900 block">{applyModalJob.title}</strong>
                <span className="text-xs text-gray-500">{applyModalJob.company} · {applyModalJob.location}</span>
              </div>
              <Badge tone="green">{applyModalJob.match}% Match</Badge>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-bold text-gray-700">Select CV Version to Attach</span>
                <button
                  type="button"
                  onClick={() => {
                    setApplyModalJob(null)
                    navigate("/candidate/resume")
                  }}
                  className="text-xs text-blue-600 hover:underline cursor-pointer font-medium"
                >
                  Manage CV Vault &rarr;
                </button>
              </div>
              <select
                value={selectedCvVersion}
                onChange={(e) => setSelectedCvVersion(e.target.value)}
                className="w-full text-xs p-2.5 bg-white border border-gray-300 rounded-lg text-gray-800 outline-none focus:ring-2 focus:ring-blue-500 font-medium"
              >
                {resumeVersions.length === 0 ? (
                  <option value="Default Resume">Default Profile Resume</option>
                ) : (
                  resumeVersions.map((rv) => (
                    <option key={rv.id} value={rv.fileName}>
                      {rv.fileName} ({rv.isDefault ? "Default · " : ""}{rv.atsScore}% ATS Score)
                    </option>
                  ))
                )}
              </select>
              <div className="flex items-center justify-between mt-1 text-[11px] text-gray-500">
                <span>Selected CV will be verified and parsed automatically</span>
                <span className="text-emerald-600 font-semibold flex items-center gap-1">
                  ✓ ATS Optimized
                </span>
              </div>
            </div>

            <div>
              <span className="text-xs font-bold text-gray-700 block mb-1">AI-Generated Tailored Introduction</span>
              <textarea
                defaultValue={`Dear ${applyModalJob.company} hiring team, I am applying for the ${applyModalJob.title} role. My profile and attached resume outline my relevant experience, and I would welcome the chance to discuss how I can contribute.`}
                className="w-full text-xs p-2.5 border border-gray-300 rounded-lg h-24 text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          </div>
        </Modal>
      )}

      {/* MODAL 8: Application Details Modal */}
      {selectedApp && (
        <Modal
          open={Boolean(selectedApp)}
          onClose={() => setSelectedApp(null)}
          title={`${selectedApp.company} · Application Details`}
          footer={
            <Button onClick={() => setSelectedApp(null)}>
              Close Details
            </Button>
          }
        >
          <div className="space-y-3 text-xs text-gray-700">
            <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl">
              <strong className="text-sm font-bold text-gray-900 block">{selectedApp.role}</strong>
              <span className="text-gray-500">{selectedApp.location} · {selectedApp.salary}</span>
              <div className="mt-2 flex items-center gap-2">
                <Badge tone={selectedApp.statusTone}>{selectedApp.statusBadge}</Badge>
                <span className="text-gray-600 font-medium">Applied {selectedApp.appliedDate}</span>
              </div>
            </div>

            <div className="border border-gray-200 rounded-xl p-3">
              <strong className="block text-gray-900 mb-1 font-bold">Recruiter Contact:</strong>
              <p className="text-gray-600">{selectedApp.recruiter}</p>
              {selectedApp.interviewType && (
                <p className="text-indigo-600 font-medium mt-1">
                  Format: {selectedApp.interviewType}
                </p>
              )}
            </div>

            <div className="border border-gray-200 rounded-xl p-3">
              <strong className="block text-gray-900 mb-1 font-bold">Interview Stages Status:</strong>
              <div className="space-y-1.5 mt-2">
                <div className="flex items-center gap-2 text-emerald-700">
                  <CheckCircle2 size={14} /> Resume Screening — Passed (Top 5%)
                </div>
                <div className="flex items-center gap-2 text-emerald-700">
                  <CheckCircle2 size={14} /> Initial Recruiter Screen — Cleared
                </div>
                <div className="flex items-center gap-2 text-indigo-700 font-semibold">
                  <Clock3 size={14} /> {selectedApp.stage} — In Progress
                </div>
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

export function CandidateOffersPage() {
  const { token } = useAuth()
  const [offers, setOffers] = useState<
    Array<{
      id: string
      roleTitle: string
      compensation: string
      joiningDate: string
      status: string
      organization?: { name: string } | null
    }>
  >([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [toast, setToast] = useState("")

  useEffect(() => {
    if (!token) {
      setLoading(false)
      return
    }
    let active = true
    void fetch("/api/offers", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return (await res.json()) as { offers?: typeof offers }
      })
      .then((data) => {
        if (active && Array.isArray(data.offers)) setOffers(data.offers)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Failed to load offers")
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [token])

  const respondToOffer = async (id: string, status: "Accepted" | "Declined") => {
    if (!token) return
    const prev = offers
    setOffers((list) => list.map((o) => (o.id === id ? { ...o, status } : o)))
    try {
      const res = await fetch(`/api/offers/${encodeURIComponent(id)}/status`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ status }),
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setOffers(prev)
        setError(body.error || "Unable to update offer status")
        return
      }
      setToast(`Offer marked as ${status}.`)
    } catch {
      setOffers(prev)
      setError("Network error while responding to offer.")
    }
  }

  return (
    <div className="space-y-6 max-w-5xl mx-auto px-2 sm:px-4 py-2">
      <div className="border-b border-gray-200/80 pb-4">
        <span className="eyebrow">Candidate Offers</span>
        <h1 className="text-2xl font-extrabold tracking-tight mt-1">My Job Offers</h1>
        <p className="text-sm text-gray-600 mt-1">
          Review compensation, joining dates, and respond to released offers.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-800 text-xs">
          {error}
        </div>
      )}

      {loading ? (
        <Card className="p-6 text-sm text-gray-500">Loading offers...</Card>
      ) : offers.length === 0 ? (
        <Card className="p-8 text-center text-sm text-gray-500">
          No offers have been issued to your profile yet.
        </Card>
      ) : (
        <div className="space-y-3">
          {offers.map((offer) => (
            <Card key={offer.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-base font-bold text-gray-900">{offer.roleTitle}</h3>
                  <Badge
                    tone={
                      offer.status === "Accepted"
                        ? "green"
                        : offer.status === "Declined" || offer.status === "Revoked"
                          ? "red"
                          : offer.status === "Offer Released"
                            ? "blue"
                            : "amber"
                    }
                  >
                    {offer.status}
                  </Badge>
                </div>
                <p className="text-xs text-gray-600 mt-1">
                  {offer.organization?.name || "Organization"} · Compensation: <strong>{offer.compensation}</strong> · Joining: <strong>{offer.joiningDate}</strong>
                </p>
              </div>
              {offer.status === "Offer Released" && (
                <div className="flex items-center gap-2">
                  <Button variant="secondary" onClick={() => void respondToOffer(offer.id, "Declined")}>
                    Decline
                  </Button>
                  <Button onClick={() => void respondToOffer(offer.id, "Accepted")}>
                    Accept Offer
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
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

export function MarketplacePage() {
  const [query, setQuery] = useState("")
  const [saved, setSaved] = useState<string[]>([])
  const [apply, setApply] = useState<string | null>(null)
  const [alertCreated, setAlertCreated] = useState(false)
  const [filters, setFilters] = useState<string[]>([])
  const [location, setLocation] = useState("")
  const [sort, setSort] = useState("match")
  const [compare, setCompare] = useState<string[]>([])
  const [compareOpen, setCompareOpen] = useState(false)
  const [insightJob, setInsightJob] = useState<string | null>(null)
  const [toast, setToast] = useState("")
  const { jobsList, candidateProfile } = useAppState()
  const candSkillSet = new Set(
    (candidateProfile.skills || []).map((s) => s.trim().toLowerCase()).filter(Boolean),
  )
  const marketJobs = jobsList
    .filter((j) => j.status === "Active")
    .map((j) => {
      const skills = j.skills || []
      const hits = skills.filter((s) => candSkillSet.has(s.trim().toLowerCase())).length
      const match = skills.length > 0 && candSkillSet.size > 0 ? Math.round((hits / skills.length) * 100) : 0
      const missing = skills.find((s) => !candSkillSet.has(s.trim().toLowerCase())) || "None"
      const salNum = Number.parseInt((j.salary || "").replace(/[^\d]/g, ""), 10)
      return {
        id: j.id,
        title: j.title,
        company: j.company,
        initial: j.company.slice(0, 1).toUpperCase() || "T",
        location: j.location,
        mode: j.workMode || "",
        salary: j.salary || "Competitive",
        experience: j.experience || "Not specified",
        skills,
        match,
        posted: j.age || "",
        postedDays: j.age === "Today" || j.age === "Just now" ? 0 : Number.parseInt(j.age || "1", 10) || 1,
        salaryMin: Number.isFinite(salNum) ? salNum : 0,
        applicants: j.applicants,
        missing,
      }
    })
  const workModeFilters = filters.filter((item) =>
    ["Remote", "Hybrid", "On-site"].includes(item),
  )
  const salaryFilters = filters.filter((item) =>
    ["0–10 LPA", "10–20 LPA", "20+ LPA"].includes(item),
  )
  const shown = marketJobs
    .filter((job) =>
      `${job.title} ${job.company} ${job.skills.join(" ")}`
        .toLowerCase()
        .includes(query.toLowerCase().replace(" developer", "")),
    )
    .filter(
      (job) =>
        !location ||
        `${job.location} ${job.mode}`
          .toLowerCase()
          .includes(location.toLowerCase()),
    )
    .filter(
      (job) => !workModeFilters.length || workModeFilters.includes(job.mode),
    )
    .filter(
      (job) =>
        !salaryFilters.length ||
        salaryFilters.some((filter) =>
          filter === "20+ LPA"
            ? job.salaryMin >= 20
            : filter === "10–20 LPA"
              ? job.salaryMin >= 10 && job.salaryMin < 20
              : job.salaryMin < 10,
        ),
    )
    .sort((a, b) =>
      sort === "salary"
        ? b.salaryMin - a.salaryMin
        : sort === "recent"
          ? a.postedDays - b.postedDays
          : b.match - a.match,
    )
  const toggleFilter = (filter: string) =>
    setFilters(
      filters.includes(filter)
        ? filters.filter((item) => item !== filter)
        : [...filters, filter],
    )
  const selectedInsight = marketJobs.find((job) => job.title === insightJob)
  const comparedJobs = marketJobs.filter((job) => compare.includes(job.title))

  return (
    <>
      <div className="marketplace-heading">
        <div>
          <span className="eyebrow">Discover opportunities</span>
          <h1>Find jobs</h1>
          <p>{shown.length} {shown.length === 1 ? "job" : "jobs"} for “{query || "all roles"}”</p>
        </div>
        <Select
          aria-label="Sort jobs"
          value={sort}
          onChange={(event) => setSort(event.target.value)}
        >
          <option value="match">Sort: Best match</option>
          <option value="recent">Sort: Most recent</option>
          <option value="salary">Sort: Salary</option>
        </Select>
      </div>
      <Card className="market-search">
        <div className="search-box">
          <Search />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Job title, skill, or company"
          />
        </div>
        <div className="search-box">
          <MapPin />
          <Input
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            placeholder="Bengaluru, Mumbai, Remote"
          />
        </div>
        <Button
          onClick={() => setToast(`${shown.length} matching roles found`)}
        >
          Search jobs
        </Button>
      </Card>
      <div className="market-layout reference-market-layout">
        <aside>
          <Card className="job-filters reference-job-filters">
            {[
              ["Work mode", ["Remote", "Hybrid", "On-site"]],
              ["Salary", ["0–10 LPA", "10–20 LPA", "20+ LPA"]],
              ["Freshness", ["Today", "Last 3 days", "Last week"]],
              ["Job type", ["Full-time", "Contract", "Internship"]],
            ].map(([group, options]) => (
              <div className="market-filter-group" key={group as string}>
                <h3>{group as string}</h3>
                {(options as string[]).map((option) => (
                  <label className="market-check-row" key={option}>
                    <Input
                      type="checkbox"
                      checked={filters.includes(option)}
                      onChange={() => toggleFilter(option)}
                    />
                    {option}
                  </label>
                ))}
              </div>
            ))}
          </Card>
        </aside>
        <section className="job-results reference-job-results">
          <div className="active-filter-row">
            <div>
              {filters.slice(0, 3).map((filter) => (
                <Button
                  variant="ghost"
                  className="filter-chip"
                  key={filter}
                  onClick={() => toggleFilter(filter)}
                >
                  {filter} <span>×</span>
                </Button>
              ))}
              <Button variant="ghost" onClick={() => setFilters([])}>
                Clear all
              </Button>
            </div>
          </div>
          <div className="job-alert-banner">
            <BellPlus />
            <span>
              <strong>
                {alertCreated
                  ? "Your alert is active."
                  : "Get notified when new jobs match this search."}
              </strong>
              {alertCreated && (
                <small>We’ll notify you about relevant roles.</small>
              )}
            </span>
            <Button onClick={() => setAlertCreated(!alertCreated)}>
              {alertCreated ? "Alert created" : "Create alert"}
            </Button>
          </div>
          {shown.map((job) => (
            <Card className="market-job reference-market-job" key={job.title}>
              <div className="market-job-top">
                <span className="company-logo">{job.initial}</span>
                <div>
                  <h2>{job.title}</h2>
                  <p>{job.company}</p>
                </div>
                <Button
                  variant="ghost"
                  className="match-detail-button"
                  onClick={() => setInsightJob(job.title)}
                >
                  <Badge tone="green">{job.match}% match</Badge>
                  <ChevronRight />
                </Button>
              </div>
              <div className="job-meta">
                <span>
                  <MapPin /> {job.location} · {job.mode}
                </span>
                <span>
                  <IndianRupee /> {job.salary}
                </span>
                <span>
                  <BriefcaseBusiness /> {job.experience}
                </span>
              </div>
              <div className="market-skill-row">
                {job.skills.map((skill) => (
                  <Badge key={skill}>{skill}</Badge>
                ))}
              </div>
              <div className="market-job-foot">
                <span className="compare-control">
                  <Input
                    type="checkbox"
                    checked={compare.includes(job.title)}
                    onChange={() =>
                      setCompare(
                        compare.includes(job.title)
                          ? compare.filter((item) => item !== job.title)
                          : compare.length < 3
                            ? [...compare, job.title]
                            : compare,
                      )
                    }
                  />
                  Compare
                  <small>{job.posted}</small>
                </span>
                <span>
                  <Button
                    variant="secondary"
                    aria-label={`Save ${job.title}`}
                    onClick={() =>
                      setSaved(
                        saved.includes(job.title)
                          ? saved.filter((item) => item !== job.title)
                          : [...saved, job.title],
                      )
                    }
                  >
                    <Bookmark
                      className={saved.includes(job.title) ? "filled" : ""}
                    />
                  </Button>
                  <Button onClick={() => setApply(job.title)}>
                    Easy apply
                  </Button>
                </span>
              </div>
            </Card>
          ))}
          {!shown.length && (
            <Card className="market-no-results">
              <Search />
              <h2>No exact matches found</h2>
              <p>Try removing a keyword or clearing your filters.</p>
              <Button variant="secondary" onClick={() => setQuery("")}>
                Clear search
              </Button>
            </Card>
          )}
        </section>
      </div>
      {compare.length > 0 && (
        <div className="compare-dock">
          <span className="compare-dock-icon">
            <GitCompareArrows />
          </span>
          <span>
            <strong>
              {compare.length} role{compare.length > 1 ? "s" : ""} selected
            </strong>
            <small>Select up to 3 jobs for side-by-side comparison</small>
          </span>
          <div className="compare-company-list">
            {comparedJobs.map((job) => (
              <span className="company-logo" key={job.title}>
                {job.initial}
              </span>
            ))}
          </div>
          <Button variant="ghost" onClick={() => setCompare([])}>
            Clear
          </Button>
          <Button
            disabled={compare.length < 2}
            onClick={() => setCompareOpen(true)}
          >
            Compare jobs
          </Button>
        </div>
      )}
      <Modal
        open={!!selectedInsight}
        onClose={() => setInsightJob(null)}
        title={`Why this role matches you`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setInsightJob(null)}>
              Close
            </Button>
            <Button
              onClick={() => {
                setApply(selectedInsight?.title || null)
                setInsightJob(null)
              }}
            >
              Apply with this profile
            </Button>
          </>
        }
      >
        {selectedInsight && (
          <div className="fit-insight">
            <div className="fit-insight-hero">
              <span>
                <strong>{selectedInsight.match}%</strong>
                <small>evidence-based fit</small>
              </span>
              <div>
                <Badge tone="purple">Advisory, not a hiring decision</Badge>
                <h3>{selectedInsight.title}</h3>
                <p>{selectedInsight.company}</p>
              </div>
            </div>
            {[
              [
                "Skills evidence",
                94,
                "Your React and TypeScript work samples strongly support this role.",
              ],
              [
                "Experience alignment",
                88,
                "Your 6 years of product experience sits within the requested range.",
              ],
              [
                "Work preferences",
                96,
                `${selectedInsight.mode} and ${selectedInsight.location} match your preferences.`,
              ],
            ].map(([label, value, text]) => (
              <div className="fit-factor" key={String(label)}>
                <span>
                  <strong>{label}</strong>
                  <b>{value}%</b>
                </span>
                <Progress value={Number(value)} tone="purple" />
                <p>{text}</p>
              </div>
            ))}
            <div className="fit-gap">
              <CircleAlert />
              <span>
                <strong>Potential gap: {selectedInsight.missing}</strong>
                <p>
                  This skill was not found in your profile. You can still apply
                  and add relevant evidence if available.
                </p>
              </span>
            </div>
          </div>
        )}
      </Modal>
      <Modal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="Compare opportunities"
        footer={<Button onClick={() => setCompareOpen(false)}>Done</Button>}
      >
        <div className="job-compare-grid">
          <span />
          {comparedJobs.map((job) => (
            <div className="compare-job-head" key={job.title}>
              <span className="company-logo">{job.initial}</span>
              <strong>{job.title}</strong>
              <small>{job.company}</small>
            </div>
          ))}
          {[
            ["Profile match", "match", "%"],
            ["Salary", "salary", ""],
            ["Experience", "experience", ""],
            ["Posted", "posted", ""],
          ].map(([label, key, suffix]) => (
            <Fragment key={label}>
              <strong className="compare-label">{label}</strong>
              {comparedJobs.map((job) => (
                <span key={`${job.title}-${key}`}>
                  {String(job[(key as keyof typeof job)])}
                  {suffix}
                </span>
              ))}
            </Fragment>
          ))}
        </div>
      </Modal>
      <Modal
        open={!!apply}
        onClose={() => setApply(null)}
        title={`Apply to ${apply}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setApply(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                setToast(`Application submitted to ${apply}`)
                setApply(null)
              }}
            >
              Submit application
            </Button>
          </>
        }
      >
        <div className="application-preview">
          <CheckCircle2 />
          <div>
            <strong>Your profile is ready</strong>
            <p>
              We’ll share your MakersCorner profile and selected resume with
              this employer.
            </p>
          </div>
        </div>
        <label>
          Attach CV Version
          <Select>
            <option>Default Profile Resume</option>
          </Select>
        </label>
        <label>
          Why are you interested?
          <textarea className="textarea" placeholder="Share a short note…" />
        </label>
        <label className="application-consent-row">
          <Input type="checkbox" defaultChecked />
          <span>
            <strong>Share my verified Career Passport</strong>
            <small>
              Includes work-sample evidence, verified skills, and profile
              preferences.
            </small>
          </span>
        </label>
      </Modal>
      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>
            ×
          </Button>
        </div>
      )}
    </>
  )
}

export function CandidateApplicationsPage() {
  const { applicationsList, withdrawApplication } = useAppState()
  const [statusFilter, setStatusFilter] = useState("All")
  const [search, setSearch] = useState("")
  const [detailApp, setDetailApp] = useState<CandidateApplication | null>(null)
  const steps = [
    "Applied",
    "Under review",
    "Screening",
    "Shortlisted",
    "Interview",
    "Offer",
  ]
  const filteredApps = applicationsList.filter((app) => {
    const matchStatus = statusFilter === "All" || app.stage === statusFilter
    const q = search.trim().toLowerCase()
    const matchQuery =
      !q ||
      app.jobTitle.toLowerCase().includes(q) ||
      app.company.toLowerCase().includes(q)
    return matchStatus && matchQuery
  })

  return (
    <>
      <Header
        eyebrow="Application tracker"
        title="My applications"
        text="Stay informed at every step of your job search."
        action={<Badge tone="blue">{applicationsList.length} active</Badge>}
      />
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap gap-2">
          {["All", "Applied", "Shortlisted", "Interview", "Offer"].map((st) => (
            <Button
              key={st}
              variant={statusFilter === st ? "primary" : "secondary"}
              onClick={() => setStatusFilter(st)}
            >
              {st}
            </Button>
          ))}
        </div>
        <div className="w-64">
          <Input
            placeholder="Search role or company..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>
      <div className="application-list">
        {filteredApps.map((app) => {
          const stepIndex = Math.max(0, steps.indexOf(app.stage))
          return (
            <Card key={app.id} className="application-card">
              <div className="application-head">
                <span className="company-logo">{app.companyInitials}</span>
                <div>
                  <h2>{app.jobTitle}</h2>
                  <p>
                    {app.company} · {app.location} · {app.salary}
                  </p>
                </div>
                <Badge
                  tone={
                    app.stage === "Offer"
                      ? "green"
                      : app.stage === "Interview"
                        ? "purple"
                        : "blue"
                  }
                >
                  {app.stage}
                </Badge>
              </div>
              <div className="application-stepper">
                {steps.map((step, i) => (
                  <div className={i <= stepIndex ? "done" : ""} key={step}>
                    <span>{i < stepIndex ? <Check /> : i + 1}</span>
                    <small>{step}</small>
                  </div>
                ))}
              </div>
              <div className="application-update">
                <Clock3 />
                <span>
                  <strong>{app.updatedText}</strong>
                  <small>
                    {app.updatedAgo} · Resume: {app.resumeUsed}
                  </small>
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" onClick={() => setDetailApp(app)}>
                    View details <ArrowRight />
                  </Button>
                </div>
              </div>
            </Card>
          )
        })}
        {filteredApps.length === 0 && (
          <Card className="p-6 text-center text-sm text-gray-500">
            No applications match your current filter.
          </Card>
        )}
      </div>

      <Modal
        open={Boolean(detailApp)}
        onClose={() => setDetailApp(null)}
        title={detailApp ? `${detailApp.jobTitle} · ${detailApp.company}` : ""}
        footer={
          detailApp && (
            <>
              <Button
                variant="danger"
                onClick={() => {
                  withdrawApplication(detailApp.id)
                  setDetailApp(null)
                }}
              >
                Withdraw application
              </Button>
              <Button onClick={() => setDetailApp(null)}>Close</Button>
            </>
          )
        }
      >
        {detailApp && (
          <div className="space-y-3 text-sm">
            <p><strong>Current Stage:</strong> {detailApp.stage}</p>
            <p><strong>Location &amp; Salary:</strong> {detailApp.location} · {detailApp.salary}</p>
            <p><strong>Applied:</strong> {detailApp.appliedDate}</p>
            <p><strong>Resume Submitted:</strong> {detailApp.resumeUsed}</p>
            {detailApp.coverNote && (
              <div className="p-3 rounded-lg bg-gray-50 border border-gray-200">
                <strong className="block text-xs mb-1">Cover Note</strong>
                <p className="text-xs text-gray-700">{detailApp.coverNote}</p>
              </div>
            )}
          </div>
        )}
      </Modal>
    </>
  )
}

export function CandidateProfileSelfPage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { candidateProfile, updateCandidateProfile, resumeVersions, applicationsList } = useAppState()

  const [profileTab, setProfileTab] = useState<"view" | "insights">("view")
  const [draft, setDraft] = useState(() => ({
    ...candidateProfile,
    fullName: candidateProfile?.fullName || user?.fullName || "Candidate",
    email: candidateProfile?.email || user?.email || "",
    city: candidateProfile?.city || "",
    summary: candidateProfile?.summary || "",
    headline: candidateProfile?.headline || "",
    phone: candidateProfile?.phone || "",
    noticePeriod: candidateProfile?.noticePeriod || "",
    expectedCtc: candidateProfile?.expectedCtc || "",
    skills: Array.isArray(candidateProfile?.skills) ? candidateProfile.skills : [],
    experience: Array.isArray(candidateProfile?.experience) ? candidateProfile.experience : [],
    certifications: Array.isArray(candidateProfile?.certifications) ? candidateProfile.certifications : [],
  }))

  const extKey = `tn-profile-ext-${user?.id || "anon"}`
  const defaultExt = {
    availability: candidateProfile.noticePeriod || "1 Month",
    preferredLocation: "",
    preferredJobType: "",
    phoneVerified: true,
    gender: "",
    dob: "",
    education: [] as { level: string; degree: string; institute: string; year: string }[],
    internships: [] as { role: string; company: string; period: string; summary: string }[],
    projects: [] as { title: string; role: string; summary: string }[],
    accomplishments: [] as { type: string; title: string; url?: string }[],
    competitiveExams: [] as { name: string; score: string; year: string }[],
    academicAchievements: [] as string[],
    languages: [] as { name: string; proficiency: string }[],
  }
  const [ext, setExt] = useState<typeof defaultExt>(() => {
    try {
      const raw = localStorage.getItem(extKey)
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<typeof defaultExt>
        return {
          ...defaultExt,
          ...parsed,
          education: Array.isArray(parsed.education) ? parsed.education : [],
          internships: Array.isArray(parsed.internships) ? parsed.internships : [],
          projects: Array.isArray(parsed.projects) ? parsed.projects : [],
          accomplishments: Array.isArray(parsed.accomplishments) ? parsed.accomplishments : [],
          competitiveExams: Array.isArray(parsed.competitiveExams) ? parsed.competitiveExams : [],
          academicAchievements: Array.isArray(parsed.academicAchievements) ? parsed.academicAchievements : [],
          languages: Array.isArray(parsed.languages) ? parsed.languages : [],
        }
      }
    } catch {
      // ignore
    }
    return defaultExt
  })

  const saveExt = (next: typeof ext) => {
    setExt(next)
    try {
      localStorage.setItem(extKey, JSON.stringify(next))
    } catch {
      // ignore
    }
  }

  const [activeModal, setActiveModal] = useState<
    | null
    | "basic"
    | "preferences"
    | "education"
    | "skills"
    | "languages"
    | "internships"
    | "projects"
    | "summary"
    | "accomplishment"
    | "exams"
    | "employment"
    | "achievements"
  >(null)
  const [modalTitle, setModalTitle] = useState("")
  const [tempVal1, setTempVal1] = useState("")
  const [tempVal2, setTempVal2] = useState("")
  const [tempVal3, setTempVal3] = useState("")
  const [tempVal4, setTempVal4] = useState("")
  const [toast, setToast] = useState("")

  const { completionPct, missingCount } = computeCandidateProfileCompletion({
    fullName: draft.fullName,
    city: draft.city,
    summary: draft.summary,
    skills: draft.skills,
    experience: draft.experience,
    resumeCount: resumeVersions.length,
    ext,
  })

  const displayName = draft.fullName || user?.fullName || "Candidate"
  const displayInitials =
    displayName
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "TN"

  const scrollToSection = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const quickLinks = [
    { id: "sec-preferences", label: "Preference", hasAdd: !ext.preferredJobType || !ext.preferredLocation, onAdd: () => { setTempVal1(ext.preferredJobType); setTempVal2(ext.availability); setTempVal3(ext.preferredLocation); setActiveModal("preferences") } },
    { id: "sec-education", label: "Education", hasAdd: ext.education.length === 0, onAdd: () => { setTempVal1("Graduation / Diploma"); setTempVal2(""); setTempVal3(""); setTempVal4(""); setActiveModal("education") } },
    { id: "sec-skills", label: "Key skills", hasAdd: draft.skills.length === 0, onAdd: () => { setTempVal1(""); setActiveModal("skills") } },
    { id: "sec-languages", label: "Languages", hasAdd: ext.languages.length === 0, onAdd: () => { setTempVal1(""); setTempVal2("Proficient"); setActiveModal("languages") } },
    { id: "sec-internships", label: "Internships", hasAdd: ext.internships.length === 0, onAdd: () => { setTempVal1(""); setTempVal2(""); setTempVal3(""); setTempVal4(""); setActiveModal("internships") } },
    { id: "sec-projects", label: "Projects", hasAdd: ext.projects.length === 0, onAdd: () => { setTempVal1(""); setTempVal2(""); setTempVal3(""); setActiveModal("projects") } },
    { id: "sec-summary", label: "Profile summary", hasAdd: !draft.summary.trim(), onAdd: () => { setTempVal1(draft.summary); setActiveModal("summary") } },
    { id: "sec-accomplishments", label: "Accomplishments", hasAdd: false, onAdd: () => scrollToSection("sec-accomplishments") },
    { id: "sec-exams", label: "Competitive exams", hasAdd: ext.competitiveExams.length === 0, onAdd: () => { setTempVal1(""); setTempVal2(""); setTempVal3(""); setActiveModal("exams") } },
    { id: "sec-employment", label: "Employment", hasAdd: draft.experience.length === 0, onAdd: () => { setTempVal1(""); setTempVal2(""); setTempVal3(""); setTempVal4(""); setActiveModal("employment") } },
    { id: "sec-achievements", label: "Academic achievements", hasAdd: false, onAdd: () => { setTempVal1(""); setActiveModal("achievements") } },
    { id: "sec-resume", label: "Resume", hasAdd: false, onAdd: () => navigate("/candidate/resume") },
  ]

  return (
    <div className="min-h-screen bg-[#F8F9FA] -mx-4 px-4 py-6">
      <div className="max-w-[1120px] mx-auto space-y-6">
        {/* 1. TOP HERO PROFILE CARD (Naukri Exact Layout) */}
        <div className="bg-white rounded-[20px] border border-slate-100 shadow-[0_2px_12px_rgba(15,23,42,0.04)] p-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            {/* Avatar with #F05537 Ring & Pill */}
            <div className="lg:col-span-2 flex flex-col items-center justify-center">
              <div className="relative">
                <div
                  className="home-avatar-ring w-[116px] h-[116px]"
                  style={{ "--p": completionPct } as CSSProperties}
                >
                  <span className="text-2xl font-bold">{displayInitials}</span>
                </div>
                <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 bg-white border border-slate-100 shadow-xs rounded-full px-2.5 py-0.5 text-[11px] font-bold text-[#F05537]">
                  {completionPct}%
                </span>
              </div>
            </div>

            {/* Center Info */}
            <div className="lg:col-span-6 space-y-2.5">
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-[22px] font-bold text-[#121224] tracking-tight">
                  {displayName}
                </h1>
                <button
                  type="button"
                  onClick={() => {
                    setTempVal1(draft.fullName)
                    setTempVal2(draft.city)
                    setTempVal3(draft.phone)
                    setTempVal4(draft.headline)
                    setActiveModal("basic")
                  }}
                  className="text-xs font-semibold text-[#275DF5] hover:underline cursor-pointer"
                  title="Edit profile"
                >
                  Edit
                </button>
              </div>
              <div className="text-xs text-[#474D6A] space-y-0.5">
                <div className="font-semibold text-[#121224]">
                  {draft.headline || "Add your headline / degree"}
                </div>
                {ext.education[0] && (
                  <div className="text-[#717B9E]">{ext.education[0].institute}</div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-2 gap-x-6 pt-3 mt-2 border-t border-slate-100 text-xs text-[#474D6A]">
                <div className="flex items-center gap-2">
                  <MapPin size={14} className="text-[#717B9E] shrink-0" />
                  <span>{draft.city || "Hyderabad"}</span>
                </div>
                <div className="flex items-center gap-2">
                  <span>{draft.phone || "Add phone"}</span>
                  {ext.phoneVerified && (
                    <CheckCircle2 size={14} className="text-[#47B749] shrink-0" />
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <UserRound size={14} className="text-[#717B9E] shrink-0" />
                  {ext.gender ? (
                    <span>{ext.gender}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setTempVal1(draft.fullName)
                        setTempVal2(draft.city)
                        setTempVal3(draft.phone)
                        setTempVal4(draft.headline)
                        setActiveModal("basic")
                      }}
                      className="text-[#275DF5] font-semibold hover:underline cursor-pointer"
                    >
                      Add Gender
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 truncate">
                  <span className="truncate">{draft.email}</span>
                  <CheckCircle2 size={14} className="text-[#47B749] shrink-0" />
                </div>
                <div className="flex items-center gap-2">
                  <CalendarDays size={14} className="text-[#717B9E] shrink-0" />
                  {ext.dob ? (
                    <span>{ext.dob}</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setTempVal1(draft.fullName)
                        setTempVal2(draft.city)
                        setTempVal3(draft.phone)
                        setTempVal4(draft.headline)
                        setActiveModal("basic")
                      }}
                      className="text-[#275DF5] font-semibold hover:underline cursor-pointer"
                    >
                      Add birthday
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right #FFF5EB Missing Details Box */}
            <div className="lg:col-span-4 bg-[#FFF5EB] rounded-2xl p-4 space-y-3">
              <div className="space-y-2.5 text-xs">
                {[
                  { label: "Add education details", boost: "↑ 8%", action: () => setActiveModal("education") },
                  { label: "Add preferences", boost: "↑ 7%", action: () => { setTempVal1(ext.preferredJobType); setTempVal2(ext.availability); setTempVal3(ext.preferredLocation); setActiveModal("preferences") } },
                  { label: "Add competitive exam", boost: "↑ 6%", action: () => { setTempVal1(""); setTempVal2(""); setTempVal3(""); setActiveModal("exams") } },
                ].map((row) => (
                  <div key={row.label} className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={row.action}
                      className="text-[#121224] font-medium hover:text-[#275DF5] text-left cursor-pointer"
                    >
                      {row.label}
                    </button>
                    <span className="bg-white text-[#47B749] font-bold text-[11px] px-2 py-0.5 rounded-full shrink-0">
                      {row.boost}
                    </span>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => scrollToSection("sec-preferences")}
                className="w-full py-2.5 rounded-full bg-[#F05537] hover:bg-[#dc482c] text-white text-xs font-bold shadow-xs transition cursor-pointer"
              >
                Add {Math.max(1, missingCount)} missing details
              </button>
            </div>
          </div>
        </div>

        {/* 2. VIEW & EDIT / ACTIVITY INSIGHTS TABS */}
        <div className="flex items-center gap-6 border-b border-slate-200">
          <button
            type="button"
            onClick={() => setProfileTab("view")}
            className={`pb-2.5 text-sm font-bold border-b-2 transition cursor-pointer ${
              profileTab === "view"
                ? "border-[#121224] text-[#121224]"
                : "border-transparent text-[#717B9E] hover:text-[#121224]"
            }`}
          >
            View &amp; Edit
          </button>
          <button
            type="button"
            onClick={() => setProfileTab("insights")}
            className={`pb-2.5 text-sm font-semibold border-b-2 transition cursor-pointer ${
              profileTab === "insights"
                ? "border-[#121224] text-[#121224]"
                : "border-transparent text-[#717B9E] hover:text-[#121224]"
            }`}
          >
            Activity insights
          </button>
        </div>

        {profileTab === "insights" ? (
          <div className="bg-white rounded-[16px] border border-slate-100 shadow-2xs p-6 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[#717B9E] font-medium">Profile Completion</div>
              <div className="text-2xl font-extrabold text-[#121224] mt-1">{completionPct}%</div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[#717B9E] font-medium">Active Applications</div>
              <div className="text-2xl font-extrabold text-[#275DF5] mt-1">{applicationsList.length}</div>
            </div>
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-100">
              <div className="text-[#717B9E] font-medium">Resume Versions</div>
              <div className="text-2xl font-extrabold text-[#47B749] mt-1">{resumeVersions.length}</div>
            </div>
          </div>
        ) : (
          /* 3. TWO-COLUMN VIEW & EDIT BODY */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Quick Links Card (238px feel) */}
            <aside className="lg:col-span-3 lg:sticky lg:top-20">
              <div className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-5 space-y-3">
                <h2 className="text-[15px] font-bold text-[#121224]">Quick links</h2>
                <ul className="space-y-3 text-xs">
                  {quickLinks.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => scrollToSection(item.id)}
                        className="text-[#474D6A] hover:text-[#121224] font-medium text-left cursor-pointer"
                      >
                        {item.label}
                      </button>
                      {item.hasAdd && (
                        <button
                          type="button"
                          onClick={item.onAdd}
                          className="text-[#275DF5] font-semibold hover:underline cursor-pointer"
                        >
                          Add
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            </aside>

            {/* Right Section Cards */}
            <div className="lg:col-span-9 space-y-4">
              {/* Your career preferences */}
              <div id="sec-preferences" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-4">
                <div className="flex items-center gap-2">
                  <h3 className="text-[15px] font-bold text-[#121224]">Your career preferences</h3>
                  <button
                    type="button"
                    onClick={() => {
                      setTempVal1(ext.preferredJobType)
                      setTempVal2(ext.availability)
                      setTempVal3(ext.preferredLocation)
                      setActiveModal("preferences")
                    }}
                    className="text-xs font-semibold text-[#275DF5] hover:underline cursor-pointer"
                  >
                    Edit
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <div className="text-[#717B9E]">Preferred job type</div>
                    {ext.preferredJobType ? (
                      <div className="font-semibold text-[#121224] mt-0.5">{ext.preferredJobType}</div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => { setTempVal1(ext.preferredJobType); setTempVal2(ext.availability); setTempVal3(ext.preferredLocation); setActiveModal("preferences") }}
                        className="text-[#275DF5] font-semibold hover:underline mt-0.5 cursor-pointer"
                      >
                        Add desired job type
                      </button>
                    )}
                  </div>
                  <div>
                    <div className="text-[#717B9E]">Availability to work</div>
                    <div className="font-semibold text-[#121224] mt-0.5">{ext.availability || "1 Month"}</div>
                  </div>
                  <div>
                    <div className="text-[#717B9E]">Preferred location</div>
                    {ext.preferredLocation ? (
                      <div className="font-semibold text-[#121224] mt-0.5">{ext.preferredLocation}</div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => { setTempVal1(ext.preferredJobType); setTempVal2(ext.availability); setTempVal3(ext.preferredLocation); setActiveModal("preferences") }}
                        className="text-[#275DF5] font-semibold hover:underline mt-0.5 cursor-pointer"
                      >
                        Add preferred work location
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Education */}
              <div id="sec-education" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-bold text-[#121224]">Education</h3>
                  <button
                    type="button"
                    onClick={() => { setTempVal1("Graduation / Diploma"); setTempVal2(""); setTempVal3(""); setTempVal4(""); setActiveModal("education") }}
                    className="text-xs font-bold text-[#275DF5] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {ext.education.length === 0 ? (
                  <p className="text-xs text-[#717B9E]">Add your degree, college, and passing year.</p>
                ) : (
                  <div className="space-y-2.5 text-xs">
                    {ext.education.map((ed, idx) => (
                      <div key={idx}>
                        <div className="font-bold text-[#121224]">{ed.degree} from {ed.institute}</div>
                        <div className="text-[#717B9E] mt-0.5">{ed.level} · {ed.year}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Key skills */}
              <div id="sec-skills" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-bold text-[#121224]">Key skills</h3>
                  <button
                    type="button"
                    onClick={() => { setTempVal1(""); setActiveModal("skills") }}
                    className="text-xs font-bold text-[#275DF5] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {draft.skills.length === 0 ? (
                  <p className="text-xs text-[#717B9E]">Talk about your technical skills, softwares or tools you know</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {draft.skills.map((sk) => (
                      <span
                        key={sk}
                        className="px-3 py-1 rounded-full bg-slate-100 text-[#121224] text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        {sk}
                        <button
                          type="button"
                          className="text-[#717B9E] hover:text-rose-600 font-bold cursor-pointer"
                          onClick={() => {
                            const updated = draft.skills.filter((s) => s !== sk)
                            setDraft({ ...draft, skills: updated })
                            updateCandidateProfile({ skills: updated })
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Languages */}
              <div id="sec-languages" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-bold text-[#121224]">Languages</h3>
                  <button
                    type="button"
                    onClick={() => { setTempVal1(""); setTempVal2("Proficient"); setActiveModal("languages") }}
                    className="text-xs font-bold text-[#275DF5] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {ext.languages.length === 0 ? (
                  <p className="text-xs text-[#717B9E]">Talk about the languages that you can speak, read or write</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {ext.languages.map((l, idx) => (
                      <span key={idx} className="px-3 py-1 rounded-full bg-slate-100 text-[#121224] text-xs font-medium">
                        {l.name} ({l.proficiency})
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Internships */}
              <div id="sec-internships" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-bold text-[#121224]">Internships</h3>
                  <button
                    type="button"
                    onClick={() => { setTempVal1(""); setTempVal2(""); setTempVal3(""); setTempVal4(""); setActiveModal("internships") }}
                    className="text-xs font-bold text-[#275DF5] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {ext.internships.length === 0 ? (
                  <p className="text-xs text-[#717B9E]">Talk about the company you interned at, what projects you undertook and what special skills you learned</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {ext.internships.map((it, idx) => (
                      <div key={idx} className="p-3 rounded-xl bg-slate-50">
                        <div className="font-bold text-[#121224]">{it.role} · {it.company}</div>
                        <div className="text-[#717B9E]">{it.period}</div>
                        {it.summary && <p className="text-[#474D6A] mt-1">{it.summary}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Projects */}
              <div id="sec-projects" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-bold text-[#121224]">Projects</h3>
                  <button
                    type="button"
                    onClick={() => { setTempVal1(""); setTempVal2(""); setTempVal3(""); setActiveModal("projects") }}
                    className="text-xs font-bold text-[#275DF5] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {ext.projects.length === 0 ? (
                  <p className="text-xs text-[#717B9E]">Talk about your projects that made you proud and contributed to your learnings</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {ext.projects.map((p, idx) => (
                      <div key={idx} className="p-3 rounded-xl bg-slate-50">
                        <div className="font-bold text-[#121224]">{p.title} · {p.role}</div>
                        {p.summary && <p className="text-[#474D6A] mt-1">{p.summary}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Profile Summary */}
              <div id="sec-summary" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-bold text-[#121224]">Profile Summary</h3>
                  <button
                    type="button"
                    onClick={() => { setTempVal1(draft.summary); setActiveModal("summary") }}
                    className="text-xs font-bold text-[#275DF5] hover:underline cursor-pointer"
                  >
                    {draft.summary ? "Edit" : "Add"}
                  </button>
                </div>
                <p className="text-xs text-[#717B9E] leading-relaxed">
                  {draft.summary || "Your Profile Summary should mention the highlights of your career and education, what your professional interests are, and what kind of a career you are looking for. Write a meaningful summary of more than 50 characters."}
                </p>
              </div>

              {/* Accomplishments */}
              <div id="sec-accomplishments" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-3">
                <h3 className="text-[15px] font-bold text-[#121224]">Accomplishments</h3>
                {ext.accomplishments.length > 0 && (
                  <div className="space-y-1.5 text-xs">
                    {ext.accomplishments.map((acc, idx) => (
                      <div key={idx} className="p-2.5 rounded-xl bg-slate-50 flex justify-between">
                        <span><strong>{acc.type}:</strong> {acc.title}</span>
                        {acc.url && <span className="text-[#275DF5] truncate max-w-[200px]">{acc.url}</span>}
                      </div>
                    ))}
                  </div>
                )}
                <div className="divide-y divide-slate-100 text-xs">
                  {[
                    { type: "Certifications", desc: "Add details of certifications you have achieved/completed" },
                    { type: "Awards", desc: "Talk about any awards or recognitions you have received" },
                    { type: "Club & committees", desc: "Highlight your leadership roles in college clubs or committees" },
                  ].map((row) => (
                    <div key={row.type} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-bold text-[#121224]">{row.type}</div>
                        <div className="text-[#717B9E] mt-0.5">{row.desc}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => { setModalTitle(row.type); setTempVal1(""); setTempVal2(""); setActiveModal("accomplishment") }}
                        className="text-[#275DF5] font-bold hover:underline shrink-0 cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Competitive exams */}
              <div id="sec-exams" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-bold text-[#121224]">Competitive exams</h3>
                  <button
                    type="button"
                    onClick={() => { setTempVal1(""); setTempVal2(""); setTempVal3(""); setActiveModal("exams") }}
                    className="text-xs font-bold text-[#275DF5] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {ext.competitiveExams.length === 0 ? (
                  <p className="text-xs text-[#717B9E]">Add GATE, CAT, GRE, or other competitive exam scores</p>
                ) : (
                  <div className="space-y-1.5 text-xs">
                    {ext.competitiveExams.map((ex, idx) => (
                      <div key={idx} className="font-semibold text-[#121224]">
                        {ex.name} · Score: {ex.score} ({ex.year})
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Employment */}
              <div id="sec-employment" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-bold text-[#121224]">Employment</h3>
                  <button
                    type="button"
                    onClick={() => { setTempVal1(""); setTempVal2(""); setTempVal3(""); setTempVal4(""); setActiveModal("employment") }}
                    className="text-xs font-bold text-[#275DF5] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {draft.experience.length === 0 ? (
                  <p className="text-xs text-[#717B9E]">Talk about the company you worked at, your designation and describe what all you did there</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {draft.experience.map((exp, idx) => (
                      <div key={idx} className="p-3 rounded-xl bg-slate-50">
                        <div className="font-bold text-[#121224]">{exp.role} · {exp.company}</div>
                        <div className="text-[#717B9E]">{exp.period}</div>
                        {exp.impact && <p className="text-[#474D6A] mt-1">{exp.impact}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Academic achievements */}
              <div id="sec-achievements" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-[15px] font-bold text-[#121224]">Academic achievements</h3>
                  <button
                    type="button"
                    onClick={() => { setTempVal1(""); setActiveModal("achievements") }}
                    className="text-xs font-bold text-[#275DF5] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {ext.academicAchievements.length === 0 ? (
                  <p className="text-xs text-[#717B9E]">Talk about any academic achievement whether in college or school that deserves a mention</p>
                ) : (
                  <ul className="list-disc list-inside text-xs text-[#121224] space-y-1">
                    {ext.academicAchievements.map((a, idx) => (
                      <li key={idx}>{a}</li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Resume (Bottom card matching screenshot) */}
              <div id="sec-resume" className="bg-white rounded-[16px] border border-slate-100 shadow-[0_2px_10px_rgba(15,23,42,0.03)] p-6 space-y-4">
                <div>
                  <h3 className="text-[15px] font-bold text-[#121224]">Resume</h3>
                  <p className="text-xs text-[#717B9E] mt-1">
                    Your resume is the first impression you make on potential employers. Craft it carefully to secure your desired job or internship.
                  </p>
                </div>

                {resumeVersions.map((rv) => (
                  <div key={rv.id} className="flex items-center justify-between gap-4 py-2">
                    <div className="text-xs">
                      <div className="font-bold text-[#121224]">{rv.fileName}</div>
                      <div className="text-[#717B9E] mt-0.5">Uploaded on {rv.lastUpdated}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => navigate("/candidate/resume")}
                        className="w-8 h-8 rounded-full bg-[#EFF3FF] text-[#275DF5] flex items-center justify-center hover:bg-blue-100 transition cursor-pointer"
                        title="View / Download in CV Vault"
                      >
                        <FileText size={14} />
                      </button>
                    </div>
                  </div>
                ))}

                <div className="border-2 border-dashed border-slate-200 rounded-2xl p-6 text-center space-y-2">
                  <button
                    type="button"
                    onClick={() => navigate("/candidate/resume")}
                    className="px-6 py-2 rounded-full border border-[#275DF5] text-[#275DF5] hover:bg-[#EFF3FF] text-xs font-bold transition cursor-pointer"
                  >
                    {resumeVersions.length > 0 ? "Update resume" : "Upload resume"}
                  </button>
                  <div className="text-[11px] text-[#717B9E]">
                    Supported formats: doc, docx, pdf, up to 5MB
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* SECTION EDIT MODALS */}
      {activeModal && (
        <Modal
          open={Boolean(activeModal)}
          onClose={() => setActiveModal(null)}
          title={
            activeModal === "basic"
              ? "Edit Basic Details"
              : activeModal === "preferences"
                ? "Edit Career Preferences"
                : activeModal === "education"
                  ? "Add Education"
                  : activeModal === "skills"
                    ? "Add Key Skills"
                    : activeModal === "languages"
                      ? "Add Language"
                      : activeModal === "internships"
                        ? "Add Internship"
                        : activeModal === "projects"
                          ? "Add Project"
                          : activeModal === "summary"
                            ? "Profile Summary"
                            : activeModal === "accomplishment"
                              ? `Add ${modalTitle}`
                              : activeModal === "exams"
                                ? "Add Competitive Exam"
                                : activeModal === "employment"
                                  ? "Add Employment"
                                  : "Add Academic Achievement"
          }
          footer={
            <>
              <Button variant="secondary" onClick={() => setActiveModal(null)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  if (activeModal === "basic") {
                    const updated = { ...draft, fullName: tempVal1, city: tempVal2, phone: tempVal3, headline: tempVal4 }
                    setDraft(updated)
                    updateCandidateProfile(updated)
                  } else if (activeModal === "preferences") {
                    saveExt({ ...ext, preferredJobType: tempVal1.trim(), availability: tempVal2.trim(), preferredLocation: tempVal3.trim() })
                  } else if (activeModal === "education" && tempVal2.trim()) {
                    saveExt({ ...ext, education: [{ level: tempVal1, degree: tempVal2.trim(), institute: tempVal3.trim(), year: tempVal4.trim() }, ...ext.education] })
                  } else if (activeModal === "skills") {
                    const added = tempVal1.split(",").map((s) => s.trim()).filter(Boolean)
                    const merged = Array.from(new Set([...draft.skills, ...added]))
                    setDraft({ ...draft, skills: merged })
                    updateCandidateProfile({ skills: merged })
                  } else if (activeModal === "languages" && tempVal1.trim()) {
                    saveExt({ ...ext, languages: [...ext.languages, { name: tempVal1.trim(), proficiency: tempVal2 || "Proficient" }] })
                  } else if (activeModal === "internships" && tempVal1.trim()) {
                    saveExt({ ...ext, internships: [{ role: tempVal1.trim(), company: tempVal2.trim() || "Company", period: tempVal3.trim(), summary: tempVal4.trim() }, ...ext.internships] })
                  } else if (activeModal === "projects" && tempVal1.trim()) {
                    saveExt({ ...ext, projects: [{ title: tempVal1.trim(), role: tempVal2.trim() || "Contributor", summary: tempVal3.trim() }, ...ext.projects] })
                  } else if (activeModal === "summary") {
                    const updated = { ...draft, summary: tempVal1.trim() }
                    setDraft(updated)
                    updateCandidateProfile({ summary: updated.summary })
                  } else if (activeModal === "accomplishment" && tempVal1.trim()) {
                    saveExt({ ...ext, accomplishments: [...ext.accomplishments, { type: modalTitle, title: tempVal1.trim(), url: tempVal2.trim() || undefined }] })
                  } else if (activeModal === "exams" && tempVal1.trim()) {
                    saveExt({ ...ext, competitiveExams: [...ext.competitiveExams, { name: tempVal1.trim(), score: tempVal2.trim(), year: tempVal3.trim() }] })
                  } else if (activeModal === "employment" && tempVal1.trim()) {
                    const nextExp = [{ role: tempVal1.trim(), company: tempVal2.trim() || "Company", period: tempVal3.trim() || "Present", impact: tempVal4.trim() }, ...draft.experience]
                    setDraft({ ...draft, experience: nextExp })
                    updateCandidateProfile({ experience: nextExp })
                  } else if (activeModal === "achievements" && tempVal1.trim()) {
                    saveExt({ ...ext, academicAchievements: [...ext.academicAchievements, tempVal1.trim()] })
                  }
                  setActiveModal(null)
                  setToast("Profile updated!")
                }}
              >
                Save
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-xs">
            {activeModal === "basic" && (
              <>
                <label className="block font-bold">Full Name<Input value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">City<Input value={tempVal2} onChange={(e) => setTempVal2(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Mobile Number<Input value={tempVal3} onChange={(e) => setTempVal3(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Headline / Degree<Input value={tempVal4} onChange={(e) => setTempVal4(e.target.value)} className="mt-1" /></label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block font-bold">Gender<Input placeholder="e.g. Male / Female" value={ext.gender} onChange={(e) => saveExt({ ...ext, gender: e.target.value })} className="mt-1" /></label>
                  <label className="block font-bold">Birthday<Input type="date" value={ext.dob} onChange={(e) => saveExt({ ...ext, dob: e.target.value })} className="mt-1" /></label>
                </div>
              </>
            )}
            {activeModal === "preferences" && (
              <>
                <label className="block font-bold">Preferred Job Type<Input placeholder="e.g. Full-time / Internship" value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Availability to Work<Input placeholder="e.g. 1 Month / Immediate" value={tempVal2} onChange={(e) => setTempVal2(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Preferred Location<Input placeholder="e.g. Bengaluru, Hyderabad" value={tempVal3} onChange={(e) => setTempVal3(e.target.value)} className="mt-1" /></label>
              </>
            )}
            {activeModal === "education" && (
              <>
                <label className="block font-bold">Level<Input value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Degree / Course<Input placeholder="e.g. B.Tech / B.E." value={tempVal2} onChange={(e) => setTempVal2(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Institute / University<Input placeholder="e.g. KL UNIVERSITY" value={tempVal3} onChange={(e) => setTempVal3(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Passing Year<Input placeholder="e.g. 2026" value={tempVal4} onChange={(e) => setTempVal4(e.target.value)} className="mt-1" /></label>
              </>
            )}
            {activeModal === "skills" && (
              <label className="block font-bold">Skills (comma-separated)<Input placeholder="e.g. Python, Java, React" value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} className="mt-1" /></label>
            )}
            {activeModal === "languages" && (
              <>
                <label className="block font-bold">Language<Input placeholder="e.g. English, Telugu, Hindi" value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Proficiency<Input value={tempVal2} onChange={(e) => setTempVal2(e.target.value)} className="mt-1" /></label>
              </>
            )}
            {(activeModal === "internships" || activeModal === "employment") && (
              <>
                <label className="block font-bold">Role / Designation<Input value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Company<Input value={tempVal2} onChange={(e) => setTempVal2(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Period<Input placeholder="e.g. May 2025 – Jul 2025" value={tempVal3} onChange={(e) => setTempVal3(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Summary / Key Impact<Input value={tempVal4} onChange={(e) => setTempVal4(e.target.value)} className="mt-1" /></label>
              </>
            )}
            {activeModal === "projects" && (
              <>
                <label className="block font-bold">Project Title<Input value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Role<Input value={tempVal2} onChange={(e) => setTempVal2(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Description<textarea className="textarea mt-1" value={tempVal3} onChange={(e) => setTempVal3(e.target.value)} /></label>
              </>
            )}
            {activeModal === "summary" && (
              <label className="block font-bold">Profile Summary<textarea className="textarea mt-1" value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} /></label>
            )}
            {activeModal === "accomplishment" && (
              <>
                <label className="block font-bold">Title / Name<Input value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">URL (optional)<Input placeholder="https://..." value={tempVal2} onChange={(e) => setTempVal2(e.target.value)} className="mt-1" /></label>
              </>
            )}
            {activeModal === "exams" && (
              <>
                <label className="block font-bold">Exam Name<Input placeholder="e.g. GATE / CAT / GRE" value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Score / Percentile<Input value={tempVal2} onChange={(e) => setTempVal2(e.target.value)} className="mt-1" /></label>
                <label className="block font-bold">Year<Input value={tempVal3} onChange={(e) => setTempVal3(e.target.value)} className="mt-1" /></label>
              </>
            )}
            {activeModal === "achievements" && (
              <label className="block font-bold">Academic Achievement<Input placeholder="e.g. Dean's List 2025" value={tempVal1} onChange={(e) => setTempVal1(e.target.value)} className="mt-1" /></label>
            )}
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

import { annualAmount, quotePeriod, type PayPeriod } from "../../server/src/lib/jobCompensation"
import { Fragment, useEffect, useRef, useState, type CSSProperties } from "react"
import { useNavigate, useSearchParams } from "react-router"
import { useAppState, type CandidateApplication } from "../context/AppStateContext"
import { useAuth } from "../context/AuthContext"
import { getToken } from "../lib/authToken"
import { fetchWithTimeout } from "../lib/apiClient"
import { matchesSearchQuery, matchesSearchLocation, suggestSearchSpelling } from "../lib/searchTerms"
import { ApplicationCheckIn } from "../components/ApplicationCheckIn"
import { CandidateSavedSearches } from "../components/CandidateSavedSearches"
import { candidateWorkspaceRequest, type ExternalApplication } from "../lib/candidateWorkspace"
import { ScreeningQuestions, useScreeningAnswers } from "../components/ScreeningQuestions"
import { useInterviewCalendar } from "../context/InterviewCalendarContext"
import { computeCandidateProfileCompletion, readStoredProfileExt } from "../lib/profileCompletion"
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
  X,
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

export { computeCandidateProfileCompletion, readStoredProfileExt } from "../lib/profileCompletion"

// MC-124: lightweight local snapshot of saved jobs to detect material changes
interface SavedJobSnapshot {
  savedAt: string
  salary: string
  salaryMin: number
  location: string
  mode: string
  status: string
}

function savedSnapshotKey(userId?: string): string {
  return `mc_saved_job_snapshots_${userId || "anon"}`
}

function readSavedSnapshots(userId?: string): Record<string, SavedJobSnapshot> {
  try {
    const raw = localStorage.getItem(savedSnapshotKey(userId))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, SavedJobSnapshot>)
      : {}
  } catch {
    return {}
  }
}

function writeSavedSnapshots(userId: string | undefined, data: Record<string, SavedJobSnapshot>) {
  try {
    localStorage.setItem(savedSnapshotKey(userId), JSON.stringify(data))
  } catch {
    // ignore storage quota errors
  }
}

function formatShortDate(iso?: string): string {
  if (!iso) return "previously"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "previously"
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
}

function getSavedJobChanges(
  snap: SavedJobSnapshot | undefined,
  current: { salary: string; salaryMin: number; location: string; mode: string; status: string },
): string[] {
  if (!snap) return []
  const changes: string[] = []
  if (snap.salary && current.salary && snap.salary !== current.salary) {
    if (snap.salaryMin > 0 && current.salaryMin > 0 && current.salaryMin < snap.salaryMin) {
      changes.push(`Salary reduced: ${snap.salary} → ${current.salary}`)
    } else {
      changes.push(`Salary updated: ${snap.salary} → ${current.salary}`)
    }
  }
  const prevLoc = [snap.location, snap.mode].filter(Boolean).join(" · ")
  const currLoc = [current.location, current.mode].filter(Boolean).join(" · ")
  if (prevLoc && currLoc && prevLoc !== currLoc) {
    changes.push(`Location changed: ${prevLoc} → ${currLoc}`)
  }
  if (snap.status && current.status && snap.status !== current.status) {
    changes.push(`Status changed: ${snap.status} → ${current.status}`)
  }
  return changes
}

// MC-143: lightweight local read-only snapshot of job description at application time
interface ApplicationJobSnapshot {
  capturedAt: string
  jobId?: string
  title: string
  company: string
  location: string
  salary: string
  experience?: string
  skills: string[]
  description: string
  isBaseline?: boolean
}

function appSnapshotKey(userId?: string): string {
  return `mc_app_job_snapshots_${userId || "anon"}`
}

function readAppJobSnapshots(userId?: string): Record<string, ApplicationJobSnapshot> {
  try {
    const raw = localStorage.getItem(appSnapshotKey(userId))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, ApplicationJobSnapshot>)
      : {}
  } catch {
    return {}
  }
}

function writeAppJobSnapshots(userId: string | undefined, data: Record<string, ApplicationJobSnapshot>) {
  try {
    localStorage.setItem(appSnapshotKey(userId), JSON.stringify(data))
  } catch {
    // ignore storage quota errors
  }
}

// MC-122: working-hour overlap (handles overnight shifts crossing midnight)
function parseTimeMinutes(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) return null
  return h * 60 + min
}

function toDayIntervals(startMin: number, endMin: number): Array<[number, number]> {
  if (startMin === endMin) return [[0, 1440]]
  if (endMin > startMin) return [[startMin, endMin]]
  // Overnight shift crossing midnight
  return [
    [startMin, 1440],
    [0, endMin],
  ]
}

function computeHourOverlap(startA: string, endA: string, startB: string, endB: string): number | null {
  const a1 = parseTimeMinutes(startA)
  const a2 = parseTimeMinutes(endA)
  const b1 = parseTimeMinutes(startB)
  const b2 = parseTimeMinutes(endB)
  if (a1 == null || a2 == null || b1 == null || b2 == null) return null
  const intsA = toDayIntervals(a1, a2)
  const intsB = toDayIntervals(b1, b2)
  let sharedMinutes = 0
  for (const [sa, ea] of intsA) {
    for (const [sb, eb] of intsB) {
      const s = Math.max(sa, sb)
      const e = Math.min(ea, eb)
      if (e > s) sharedMinutes += e - s
    }
  }
  return Math.round((sharedMinutes / 60) * 10) / 10
}

function extractCoreHours(text: string): { start: string; end: string } | null {
  if (!text) return null
  const m = /(\b\d{1,2}:\d{2})\s*(?:[-–—]|to)\s*(\d{1,2}:\d{2}\b)/i.exec(text)
  if (!m) return null
  if (parseTimeMinutes(m[1]) == null || parseTimeMinutes(m[2]) == null) return null
  return { start: m[1].padStart(5, "0"), end: m[2].padStart(5, "0") }
}

// MC-123: start-window overlap with candidate availability month
const MONTH_NAMES = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
]
const MONTH_ABBR = [
  "jan", "feb", "mar", "apr", "may", "jun",
  "jul", "aug", "sep", "oct", "nov", "dec",
]

function extractStartMonths(text: string): { months: number[]; label: string } | null {
  if (!text) return null
  const lower = text.toLowerCase()
  if (/\bimmediate(?:ly)?\b|\brolling\b|\basap\b/.test(lower)) {
    return { months: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], label: "Immediate / rolling" }
  }
  const found = new Set<number>()
  for (let i = 0; i < 12; i++) {
    const rx = new RegExp(`\\b(?:${MONTH_NAMES[i]}|${MONTH_ABBR[i]})(?:\\b|\\s+\\d{4})`, "i")
    if (rx.test(lower)) found.add(i + 1)
  }
  if (found.size === 0) return null
  const sorted = Array.from(found).sort((a, b) => a - b)
  const label = sorted.map((m) => MONTH_ABBR[m - 1].charAt(0).toUpperCase() + MONTH_ABBR[m - 1].slice(1)).join(", ")
  return { months: sorted, label }
}

// MC-125: track original posting date vs refreshed listing content locally
interface JobFirstSeenRecord {
  originalPostedAt: string
  contentHash: string
  refreshedAt?: string
}

function readJobFirstSeen(userId?: string): Record<string, JobFirstSeenRecord> {
  try {
    const raw = localStorage.getItem(`mc_job_first_seen_${userId || "anon"}`)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, JobFirstSeenRecord>)
      : {}
  } catch {
    return {}
  }
}

function writeJobFirstSeen(userId: string | undefined, data: Record<string, JobFirstSeenRecord>) {
  try {
    localStorage.setItem(`mc_job_first_seen_${userId || "anon"}`, JSON.stringify(data))
  } catch {
    // ignore storage errors
  }
}

// MC-126: mode-specific pay expectations (local only)
interface ModePayExpectations {
  Remote: string
  Hybrid: string
  "On-site": string
  applyFilter: boolean
}

// MC-122 + MC-123 + MC-126 + MC-128 + MC-129 + MC-130 discovery preferences (local only)
interface DiscoveryPreferences {
  schedStart: string
  schedEnd: string
  availMonth: string // YYYY-MM or ""
  hideUnspecifiedStart: boolean
  modePay: ModePayExpectations
  tierMode: "must" | "optional"
  tierPay: "must" | "optional"
  tierAvail: "must" | "optional"
  preferredMode: "" | "Remote" | "Hybrid" | "On-site"
  // MC-129: commute comparison (local only)
  commuteRoundTripMin: string
  hybridDaysInOffice: string
  onsiteDaysInOffice: string
  // MC-130: separate rules for permanent vs internship roles (local only)
  permanentMinExp: string
  applyRoleTypeRules: boolean
}

const DEFAULT_DISCOVERY_PREFS: DiscoveryPreferences = {
  schedStart: "09:00",
  schedEnd: "18:00",
  availMonth: "",
  hideUnspecifiedStart: false,
  modePay: { Remote: "", Hybrid: "", "On-site": "", applyFilter: false },
  tierMode: "must",
  tierPay: "must",
  tierAvail: "optional",
  preferredMode: "",
  commuteRoundTripMin: "",
  hybridDaysInOffice: "3",
  onsiteDaysInOffice: "5",
  permanentMinExp: "",
  applyRoleTypeRules: false,
}

// MC-129: weekly commute time calculation from round-trip minutes and days in office
function computeWeeklyCommute(
  mode: string,
  roundTripMinRaw: string,
  hybridDaysRaw: string,
  onsiteDaysRaw: string,
): { days: number; roundTripMin: number; weeklyMinutes: number; label: string } | null {
  const norm = mode.trim().toLowerCase()
  const roundTripMin = Number(roundTripMinRaw)
  if (!roundTripMinRaw.trim() || !Number.isFinite(roundTripMin) || roundTripMin < 0) {
    return null
  }
  const days =
    norm === "remote"
      ? 0
      : norm === "hybrid"
        ? Math.min(7, Math.max(0, Number(hybridDaysRaw) || 0))
        : Math.min(7, Math.max(0, Number(onsiteDaysRaw) || 0))
  const weeklyMinutes = Math.round(days * roundTripMin)
  const hrs = Math.round((weeklyMinutes / 60) * 100) / 100
  const hrsLabel = Number.isInteger(hrs) ? `${hrs} ${hrs === 1 ? "hr" : "hrs"}` : `${hrs} hrs`
  const label =
    days === 0
      ? "0 hrs/week (Remote)"
      : `${days} × ${roundTripMin} min = ${hrsLabel}/week`
  return { days, roundTripMin, weeklyMinutes, label }
}

// MC-130: parse minimum years of experience from listing text and save segmented rules locally
function parseJobMinYears(expText: string): number | null {
  const text = (expText || "").trim().toLowerCase()
  if (!text) return null
  if (/fresher|entry|0\s*[-–—to]*\s*\d/.test(text)) return 0
  const m = text.match(/(\d+(?:\.\d+)?)/)
  if (!m) return null
  const n = Number(m[1])
  return Number.isFinite(n) ? n : null
}

interface SegmentedSavedSearch {
  id: string
  name: string
  query: string
  location: string
  filters: string[]
  sort: string
  permanentMinExp: string
  applyRoleTypeRules: boolean
  createdAt: string
}

function readDiscoveryPrefs(userId?: string): DiscoveryPreferences {
  try {
    const raw = localStorage.getItem(`mc_discovery_prefs_${userId || "anon"}`)
    if (!raw) return DEFAULT_DISCOVERY_PREFS
    const parsed = JSON.parse(raw) as Partial<DiscoveryPreferences>
    return {
      ...DEFAULT_DISCOVERY_PREFS,
      ...parsed,
      modePay: { ...DEFAULT_DISCOVERY_PREFS.modePay, ...(parsed.modePay || {}) },
    }
  } catch {
    return DEFAULT_DISCOVERY_PREFS
  }
}

function writeDiscoveryPrefs(userId: string | undefined, prefs: DiscoveryPreferences) {
  try {
    localStorage.setItem(`mc_discovery_prefs_${userId || "anon"}`, JSON.stringify(prefs))
  } catch {
    // ignore storage errors
  }
}

// MC-127: detect pay frequency and exclude unspecified amounts from normalized salary sort
function analyzeSalaryFrequency(salaryText: string, salaryMinRaw?: number | null, payPeriod?: PayPeriod) {
  const quote = { salaryDisplay: salaryText, payPeriod }
  const annual = annualAmount(salaryMinRaw, quote)
  return {
    normalizedAnnualLpa: annual === null ? null : annual / 100_000,
    unavailableReason: annual !== null ? null : !quotePeriod(quote) && /\d/.test(salaryText)
      ? "Pay frequency not specified — excluded from normalized salary comparison"
      : "Comparable salary amount unavailable",
  }
}

// MC-142, MC-145, MC-146: local-only application tracking state helpers
interface CompletedActionRecord {
  completedAt: string
  label: string
}

interface MergedExternalRecord {
  externalId: string
  platformAppId: string
  externalCompany: string
  externalRole: string
  notes: string
  mergedAt: string
}

interface ExternalStatusCorrection {
  id: string
  externalId: string
  fromStatus: string
  toStatus: string
  reason: string
  correctedAt: string
  restoredReminder: string
}

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeLocalJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore storage quota errors
  }
}

function getPendingActionForStage(app: CandidateApplication): { key: string; label: string; dueText: string } | null {
  if (app.stage === "Assessment") {
    const baseDate = app.stageChangedAt ? new Date(app.stageChangedAt) : new Date()
    const due = new Date(baseDate.getTime() + 5 * 86_400_000)
    return {
      key: "assessment",
      label: "Complete assigned assessment",
      dueText: Number.isNaN(due.getTime())
        ? "Due soon (stage active)"
        : `Due ${due.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })} (5 days from stage update)`,
    }
  }
  if (app.stage === "Offer") {
    const baseDate = app.stageChangedAt ? new Date(app.stageChangedAt) : new Date()
    const due = new Date(baseDate.getTime() + 7 * 86_400_000)
    return {
      key: "offer_response",
      label: "Review and respond to offer",
      dueText: Number.isNaN(due.getTime())
        ? "Due soon"
        : `Due ${due.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}`,
    }
  }
  return null
}

export function CandidateDashboard() {
  const navigate = useNavigate()
  const { user, refreshMe } = useAuth()
  const {
    jobsList,
    applicationsList,
    resumeVersions,
    candidateProfile,
    submitApplication,
  } = useAppState("jobs", "applications", "resumes", "profile")
  const { events: interviewEvents } = useInterviewCalendar()
  const [saved, setSaved] = useState<string[]>([])
  const savingJobIdsRef = useRef<Set<string>>(new Set())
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
    id: string
    title: string
    company: string
    location: string
    salary: string
    match: number
  } | null>(null)
  const [quickCoverNote, setQuickCoverNote] = useState("")
  const [quickSubmitting, setQuickSubmitting] = useState(false)
  const quickScreening = useScreeningAnswers(applyModalJob?.id, jobsList.find((job) => job.id === applyModalJob?.id)?.screeningQuestions)
  useEffect(() => {
    if (applyModalJob) setQuickCoverNote(`Dear ${applyModalJob.company} hiring team, I am applying for the ${applyModalJob.title} role. My profile and attached resume outline my relevant experience, and I would welcome the chance to discuss how I can contribute.`)
  }, [applyModalJob])
  const [selectedCvVersion, setSelectedCvVersion] = useState(
    () => resumeVersions.find((r) => r.isDefault)?.id || resumeVersions[0]?.id || "",
  )
  useEffect(() => {
    if (resumeVersions.length === 0) return
    setSelectedCvVersion((prev) =>
      resumeVersions.some((r) => r.id === prev)
        ? prev
        : resumeVersions.find((r) => r.isDefault)?.id || resumeVersions[0]?.id || "",
    )
  }, [resumeVersions])

  // Interactive to-dos (persisted per-user in localStorage)
  const todosStorageKey = `tn-todos-${user?.id || "anon"}`
  const [todos, setTodos] = useState<
    { id: string; text: string; due: string; done: boolean; tag: string }[]
  >(() => {
    try {
      const raw = localStorage.getItem(todosStorageKey)
      const parsed = raw ? JSON.parse(raw) : null
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  })
  const [newTodoText, setNewTodoText] = useState("")
  useEffect(() => {
    try {
      localStorage.setItem(todosStorageKey, JSON.stringify(todos))
    } catch {
      // Ignore storage quota errors
    }
  }, [todos, todosStorageKey])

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
  const scanJob = jobsList[0] || null
  const scanCompany = scanJob?.company || "Target Role"
  const scanJobSkills = scanJob?.skills || []
  const scanSkillSet = new Set((candidateProfile.skills || []).map((s) => s.trim().toLowerCase()))
  const matchedScanSkills = scanJobSkills.filter((s) => scanSkillSet.has(s.trim().toLowerCase()))
  const missingScanSkills = scanJobSkills.filter((s) => !scanSkillSet.has(s.trim().toLowerCase()))

  useEffect(() => {
    if (!user || user.role !== "CANDIDATE") return
    let active = true
    const token = getToken()
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
    fetchWithTimeout("/api/candidates/me/saved-jobs", { credentials: "include", headers })
      .then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as { savedJobIds?: string[] }
        if (active && Array.isArray(data.savedJobIds)) {
          setSaved(data.savedJobIds)
        }
      })
      .catch((err) => {
        if (active) console.warn("[CandidatePages] load saved jobs failed", err)
      })
    return () => {
      active = false
    }
  }, [user?.id, user?.role])

  const toggleSave = async (jobId: string, title: string) => {
    if (savingJobIdsRef.current.has(jobId)) return
    savingJobIdsRef.current.add(jobId)
    let wasSaved = false
    setSaved((prev) => {
      wasSaved = prev.includes(jobId)
      return wasSaved ? prev.filter((id) => id !== jobId) : [...prev, jobId]
    })
    try {
      const token = getToken()
      const res = await fetchWithTimeout("/api/candidates/me/saved-jobs", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ jobId }),
      })
      if (res.ok) {
        const data = (await res.json()) as { savedJobIds?: string[]; saved?: boolean }
        if (Array.isArray(data.savedJobIds)) setSaved(data.savedJobIds)
        setToast(data.saved ? `Saved ${title}` : `Removed ${title} from saved jobs`)
      } else {
        setSaved((prev) => (wasSaved ? [...new Set([...prev, jobId])] : prev.filter((id) => id !== jobId)))
        setToast("Unable to sync saved job right now.")
      }
    } catch {
      setSaved((prev) => (wasSaved ? [...new Set([...prev, jobId])] : prev.filter((id) => id !== jobId)))
      setToast("Unable to sync saved job right now.")
    } finally {
      savingJobIdsRef.current.delete(jobId)
    }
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

  const nowMs = Date.now()
  const toEventStartMs = (e: { year: number; month: number; day: number; startTime?: string }) => {
    const [hh, mm] = (e.startTime || "10:00").split(":").map(Number)
    return new Date(e.year, e.month, e.day, Number.isFinite(hh) ? hh : 10, Number.isFinite(mm) ? mm : 0).getTime()
  }
  const activeInterviews = interviewEvents
    .filter((e) => {
      if (e.status === "Cancelled" || e.status === "Completed") return false
      return toEventStartMs(e) >= nowMs - 30 * 60 * 1000
    })
    .sort((a, b) => toEventStartMs(a) - toEventStartMs(b))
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
  const roleStopWords = new Set(["and", "the", "for", "with", "from", "role", "job", "engineer", "developer", "senior", "junior", "lead", "staff"])
  const candidateRoleText = `${candidateProfile.headline || ""} ${candidateProfile.summary || ""} ${(candidateProfile.skills || []).join(" ")}`.toLowerCase()
  const computeJobMatch = (job: { title: string; skills?: string[]; employmentType?: string; workMode?: string }): number => {
    const skillScore = computeSkillMatch(job.skills || [])
    const titleTokens = job.title
      .toLowerCase()
      .split(/[^a-z0-9+#]+/)
      .filter((t) => t.length >= 2 && !roleStopWords.has(t))
    const roleHits = titleTokens.filter((t) => candidateRoleText.includes(t)).length
    const roleScore = titleTokens.length > 0 ? Math.round((roleHits / titleTokens.length) * 100) : 0
    if ((job.skills || []).length > 0 && titleTokens.length > 0) {
      return Math.min(100, Math.round(skillScore * 0.7 + roleScore * 0.3))
    }
    return Math.max(skillScore, roleScore)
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
      match: computeJobMatch(job),
      category:
        job.location.toLowerCase().includes("remote") || job.location.toLowerCase().includes("hybrid")
          ? "remote"
          : "match",
    }))
    .sort((a, b) => b.match - a.match)
    .slice(0, 6)

  const filteredJobs = baseJobs.filter((job) => {
    const matchesSearch = matchesSearchQuery(jobSearch, [
      job.title,
      job.company,
      job.location,
      ...job.tags,
    ])
    if (!matchesSearch) return false
    if (jobCategory === "match") return job.match >= 60
    if (jobCategory === "remote") return job.location.toLowerCase().includes("remote") || job.location.toLowerCase().includes("hybrid")
    if (jobCategory === "fintech") {
      const hay = [job.title, job.company, ...(job.tags || [])].join(" ").toLowerCase()
      return /\b(fintech|payment|payments|bank|banking|lending|credit|crypto|wallet|upi|ai|ml|llm|genai|machine learning|data science)\b/.test(hay)
    }
    return true
  })

  const drillQuestions = [
    {
      q: "How do you defend high-fidelity design decisions against stakeholders when short-term conversion metrics conflict with long-term UX?",
      context: "Common in product and technical interviews",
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
            loading="lazy"
            decoding="async"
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
                  const text = drillQuestions[currentDrillIdx].answer
                  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
                    setToast("Audio playback is not supported in this browser.")
                    return
                  }
                  if (speechPlaying) {
                    window.speechSynthesis.cancel()
                    setSpeechPlaying(false)
                    return
                  }
                  window.speechSynthesis.cancel()
                  const utter = new SpeechSynthesisUtterance(text)
                  utter.onend = () => setSpeechPlaying(false)
                  utter.onerror = () => setSpeechPlaying(false)
                  setSpeechPlaying(true)
                  window.speechSynthesis.speak(utter)
                }}
              >
                <Play size={13} />
                {speechPlaying ? "Stop audio" : "Listen (browser voice)"}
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
              <p>
                Ranked by match with your profile
                {candidateProfile.headline ? ` (${candidateProfile.headline})` : ""} and listed skills
              </p>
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
                Best Match (60%+)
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
                      toggleSave(job.id, job.title)
                    }}
                  >
                    <Bookmark
                      size={17}
                      className={saved.includes(job.id) ? "filled" : ""}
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
                key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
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

        {/* Application Activity */}
        <Card className="home-side-card">
          <div className="home-section-head">
            <div>
              <span className="eyebrow text-indigo-600">Pipeline</span>
              <h3 className="font-bold">Application Activity</h3>
            </div>
            <Badge tone="blue">{applicationsList.length} Active</Badge>
          </div>
          <p className="text-xs text-gray-500 mb-2">
            Recent status updates on your submitted applications
          </p>

          <div className="flex flex-col">
            {recruiterPulse.map((item, idx) => (
              <div key={`${item.name}-${item.role}-${idx}`} className="recruiter-pulse-item">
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
                  title="Open messages"
                  aria-label="Open messages"
                  className="p-1.5 text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition"
                  onClick={() => navigate("/candidate/messages")}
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
            loading="lazy"
            decoding="async"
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

      {/* MODAL 3: Resume Skill Match Scanner */}
      <Modal
        open={copilotResumeOpen}
        onClose={() => setCopilotResumeOpen(false)}
        title="Resume Skill Match Scanner"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCopilotResumeOpen(false)}>
              Close
            </Button>
            <Button
              onClick={() => {
                setCopilotResumeOpen(false)
                navigate("/candidate/profile")
              }}
            >
              <Check size={14} /> Update Profile Skills
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between p-3 bg-gray-50 border border-gray-200 rounded-xl">
            <div>
              <span className="text-xs text-gray-500 font-semibold block">Target Job Description</span>
              <strong className="text-sm text-gray-900">
                {scanJob ? `${scanJob.company} · ${scanJob.title}` : "No active jobs available yet"}
              </strong>
            </div>
            <div className="text-right">
              <span className="text-xs text-emerald-600 font-bold block">Skill Match Score</span>
              <span className="text-xl font-extrabold text-emerald-700">
                {computeSkillMatch(scanJobSkills)}%
              </span>
            </div>
          </div>

          <div>
            <span className="text-xs font-bold text-gray-700 block mb-1">Matched Skills in Your Profile</span>
            {matchedScanSkills.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {matchedScanSkills.map((kw) => (
                  <span key={kw} className="text-xs bg-emerald-50 text-emerald-700 border border-emerald-200 px-2 py-0.5 rounded-full font-medium">
                    ✓ {kw}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-gray-500">No overlapping skills detected yet. Add skills on your profile to improve matches.</p>
            )}
          </div>

          <div>
            <span className="text-xs font-bold text-gray-700 block mb-1">Missing Role Skills</span>
            {missingScanSkills.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {missingScanSkills.map((kw) => (
                  <span key={kw} className="text-xs bg-amber-50 text-amber-700 border border-amber-200 px-2 py-0.5 rounded-full font-medium">
                    + {kw}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-emerald-700">Your profile covers all listed skills for this role.</p>
            )}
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
                if (typeof window === "undefined" || !("speechSynthesis" in window)) {
                  setToast("Audio playback is not supported in this browser.")
                  return
                }
                if (speechPlaying) {
                  window.speechSynthesis.cancel()
                  setSpeechPlaying(false)
                  return
                }
                const pitchText = `Hi, I am ${displayName}. My background focuses on ${displayHeadline}${candidateProfile.skills.length > 0 ? ` with hands-on expertise in ${candidateProfile.skills.slice(0, 4).join(", ")}` : ""}.`
                window.speechSynthesis.cancel()
                const utter = new SpeechSynthesisUtterance(pitchText)
                utter.onend = () => setSpeechPlaying(false)
                utter.onerror = () => setSpeechPlaying(false)
                setSpeechPlaying(true)
                window.speechSynthesis.speak(utter)
              }}
            >
              <Play size={14} /> {speechPlaying ? "Stop Audio" : "Play Audio Walkthrough"}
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
                disabled={quickSubmitting || !quickScreening.complete}
                onClick={async () => {
                  setQuickSubmitting(true)
                  try {
                    const result = await submitApplication({
                      jobId: applyModalJob.id,
                      jobTitle: applyModalJob.title,
                      company: applyModalJob.company,
                      location: applyModalJob.location,
                      salary: applyModalJob.salary,
                      resumeUsed: resumeVersions.find((resume) => resume.id === selectedCvVersion)?.fileName || "Default Resume",
                      resumeId: resumeVersions.find((resume) => resume.id === selectedCvVersion)?.id,
                      coverNote: quickCoverNote.trim() || undefined,
                      screeningAnswers: quickScreening.answers,
                    })
                    if (!result) { setToast("Application could not be submitted. Please try again."); return }
                    const comp = applyModalJob.company
                    setApplyModalJob(null)
                    setToast(`Application submitted to ${comp}!`)
                  } catch (err) {
                    console.warn("Quick application submission failed:", err)
                    setToast("Application could not be submitted. Please try again.")
                  } finally {
                    setQuickSubmitting(false)
                  }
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
                aria-label="Select resume version"
                value={selectedCvVersion}
                onChange={(e) => setSelectedCvVersion(e.target.value)}
                className="w-full text-xs p-2.5 bg-white border border-gray-300 rounded-lg text-gray-800 outline-none focus:ring-2 focus:ring-blue-500 font-medium"
              >
                {resumeVersions.length === 0 ? (
                  <option value="Default Resume">Default Profile Resume</option>
                ) : (
                  resumeVersions.map((rv) => (
                    <option key={rv.id} value={rv.id}>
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
                aria-label="Tailored introduction cover note"
                value={quickCoverNote}
                onChange={(event) => setQuickCoverNote(event.target.value)}
                className="w-full text-xs p-2.5 border border-gray-300 rounded-lg h-24 text-gray-800 outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <ScreeningQuestions screening={quickScreening} />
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
              <strong className="block text-gray-900 mb-1 font-bold">Application Status:</strong>
              <div className="space-y-1.5 mt-2">
                <div className="flex items-center gap-2 text-indigo-700 font-semibold">
                  <Clock3 size={14} /> Current stage: {selectedApp.stage}
                </div>
                {selectedApp.appliedDate && (
                  <div className="flex items-center gap-2 text-gray-600">
                    <CheckCircle2 size={14} /> Submitted {selectedApp.appliedDate}
                  </div>
                )}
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

export { CandidateOffersPage } from "./candidate/CandidateOffersPage"

export function MarketplacePage() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [query, setQuery] = useState(() => searchParams.get("q") || "")
  const [saved, setSaved] = useState<string[]>([])
  const [savedSnapshots, setSavedSnapshots] = useState<Record<string, SavedJobSnapshot>>(() =>
    readSavedSnapshots(user?.id),
  )
  const savingJobIdsRef = useRef<Set<string>>(new Set())
  const [apply, setApply] = useState<string | null>(null)
  const [applyCoverNote, setApplyCoverNote] = useState("")
  const [shareCareerPassport, setShareCareerPassport] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [selectedResumeId, setSelectedResumeId] = useState("")
  const [jobAlerts, setJobAlerts] = useState<Array<{ id: string; keywords: string; location: string; workMode: string | null; isActive: boolean }>>([])
  const [alertSaving, setAlertSaving] = useState(false)
  const [filters, setFilters] = useState<string[]>(() => searchParams.getAll("filter"))
  const [location, setLocation] = useState(() => searchParams.get("location") || "")
  const [sort, setSort] = useState(() => searchParams.get("sort") || "match")
  const [compare, setCompare] = useState<string[]>([])
  const [compareOpen, setCompareOpen] = useState(false)
  const [insightJob, setInsightJob] = useState<string | null>(null)
  const [detailJobId, setDetailJobId] = useState<string | null>(null)
  const [toast, setToast] = useState("")
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [prefs, setPrefs] = useState<DiscoveryPreferences>(() => readDiscoveryPrefs(user?.id))
  const [firstSeenMap, setFirstSeenMap] = useState<Record<string, JobFirstSeenRecord>>(() =>
    readJobFirstSeen(user?.id),
  )
  const [testCoreStart, setTestCoreStart] = useState("19:00")
  const [testCoreEnd, setTestCoreEnd] = useState("03:00")
  // MC-130: saved searches with separate rules for permanent vs internship positions (local only)
  const segmentedSearchKey = `mc_segmented_searches_${user?.id || "anon"}`
  const [segmentedSearches, setSegmentedSearches] = useState<SegmentedSavedSearch[]>(() =>
    readLocalJson<SegmentedSavedSearch[]>(segmentedSearchKey, []),
  )
  const [segmentedName, setSegmentedName] = useState("")
  const { jobsList, candidateProfile, resumeVersions, applicationsList, submitApplication } = useAppState("jobs", "applications", "resumes", "profile")

  useEffect(() => {
    setPrefs(readDiscoveryPrefs(user?.id))
    setFirstSeenMap(readJobFirstSeen(user?.id))
    setSegmentedSearches(readLocalJson<SegmentedSavedSearch[]>(segmentedSearchKey, []))
  }, [user?.id, segmentedSearchKey])

  const saveSegmentedSearch = () => {
    const trimmed = segmentedName.trim()
    if (!trimmed) {
      setToast("Enter a name for the segmented search.")
      return
    }
    const entry: SegmentedSavedSearch = {
      id: crypto.randomUUID(),
      name: trimmed,
      query,
      location,
      filters,
      sort,
      permanentMinExp: prefs.permanentMinExp,
      applyRoleTypeRules: prefs.applyRoleTypeRules,
      createdAt: new Date().toISOString(),
    }
    setSegmentedSearches((prev) => {
      const next = [entry, ...prev]
      writeLocalJson(segmentedSearchKey, next)
      return next
    })
    setSegmentedName("")
    setToast(`Saved segmented search "${trimmed}" (local only).`)
  }

  const applySegmentedSearch = (item: SegmentedSavedSearch) => {
    setQuery(item.query)
    setLocation(item.location)
    setFilters(item.filters)
    setSort(item.sort)
    updatePrefs({
      permanentMinExp: item.permanentMinExp,
      applyRoleTypeRules: item.applyRoleTypeRules,
    })
    setToast(`Applied "${item.name}" with role-type rules.`)
  }

  const removeSegmentedSearch = (id: string) => {
    setSegmentedSearches((prev) => {
      const next = prev.filter((s) => s.id !== id)
      writeLocalJson(segmentedSearchKey, next)
      return next
    })
  }

  const updatePrefs = (patch: Partial<DiscoveryPreferences>) => {
    setPrefs((prev) => {
      const next: DiscoveryPreferences = {
        ...prev,
        ...patch,
        modePay: patch.modePay ? { ...prev.modePay, ...patch.modePay } : prev.modePay,
      }
      writeDiscoveryPrefs(user?.id, next)
      return next
    })
  }

  // MC-125: track original posting date vs refreshed content
  useEffect(() => {
    if (jobsList.length === 0) return
    let changed = false
    const next = { ...firstSeenMap }
    for (const j of jobsList) {
      const hash = `${j.title}|${j.salary}|${(j.description || "").trim().slice(0, 200)}`
      const original = j.createdAt || new Date().toISOString()
      const existing = next[j.id]
      if (!existing) {
        next[j.id] = { originalPostedAt: original, contentHash: hash }
        changed = true
      } else if (existing.contentHash !== hash) {
        next[j.id] = {
          originalPostedAt: existing.originalPostedAt || original,
          contentHash: hash,
          refreshedAt: new Date().toISOString(),
        }
        changed = true
      }
    }
    if (changed) {
      setFirstSeenMap(next)
      writeJobFirstSeen(user?.id, next)
    }
  }, [jobsList, firstSeenMap, user?.id])

  useEffect(() => {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous)
      for (const [key, value] of Object.entries({ q: query, location, sort: sort === "match" ? "" : sort })) {
        if (value) next.set(key, value)
        else next.delete(key)
      }
      next.delete("filter")
      for (const filter of filters) next.append("filter", filter)
      return next
    }, { replace: true, preventScrollReset: true })
  }, [query, location, sort, filters])

  const requestedJobId = searchParams.get("jobId")
  const closeDetailDrawer = () => {
    setDetailJobId(null)
    if (searchParams.has("jobId")) {
      const next = new URLSearchParams(searchParams)
      next.delete("jobId")
      setSearchParams(next, { replace: true })
    }
  }
  useEffect(() => {
    if (!requestedJobId) return
    const exists = jobsList.some((j) => j.id === requestedJobId)
    if (!exists) return
    // Selecting a specific job via Spotlight/deep link clears conflicting filters so it is always visible.
    setQuery("")
    setLocation("")
    setFilters([])
    setDetailJobId(requestedJobId)
  }, [requestedJobId, jobsList])

  useEffect(() => {
    if (!user || user.role !== "CANDIDATE") return
    let active = true
    const token = getToken()
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
    fetchWithTimeout("/api/crms/job-alerts", { credentials: "include", headers })
      .then((res) => res.ok ? res.json() : null)
      .then((data: { alerts?: typeof jobAlerts } | null) => { if (active && Array.isArray(data?.alerts)) setJobAlerts(data.alerts) })
      .catch((err) => {
        if (active) console.warn("[CandidatePages] load job alerts failed", err)
      })
    fetchWithTimeout("/api/candidates/me/saved-jobs", { credentials: "include", headers })
      .then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as { savedJobIds?: string[] }
        if (active && Array.isArray(data.savedJobIds)) {
          setSaved(data.savedJobIds)
        }
      })
      .catch((err) => {
        if (active) console.warn("[CandidatePages] load saved jobs list failed", err)
      })
    return () => {
      active = false
    }
  }, [user?.id, user?.role])

  useEffect(() => {
    setSavedSnapshots(readSavedSnapshots(user?.id))
  }, [user?.id])

  useEffect(() => {
    if (saved.length === 0 || jobsList.length === 0) return
    let changed = false
    const next = { ...savedSnapshots }
    for (const id of saved) {
      if (next[id]) continue
      const match = jobsList.find((j) => j.id === id)
      if (!match) continue
      const salNum = (annualAmount(match.salaryMin, { salaryDisplay: match.salary, payPeriod: match.payPeriod }) ?? 0) / 100_000
      next[id] = {
        savedAt: new Date().toISOString(),
        salary: match.salary || "Competitive",
        salaryMin: Number.isFinite(salNum) ? salNum : 0,
        location: match.location || "",
        mode: match.workMode || "",
        status: match.status || "Active",
      }
      changed = true
    }
    if (changed) {
      setSavedSnapshots(next)
      writeSavedSnapshots(user?.id, next)
    }
  }, [saved, jobsList, savedSnapshots, user?.id])

  const acknowledgeSavedChange = (job: { id: string; salary: string; salaryMin: number; location: string; mode: string; status?: string }) => {
    const next: Record<string, SavedJobSnapshot> = {
      ...savedSnapshots,
      [job.id]: {
        savedAt: new Date().toISOString(),
        salary: job.salary,
        salaryMin: job.salaryMin,
        location: job.location,
        mode: job.mode,
        status: job.status || "Active",
      },
    }
    setSavedSnapshots(next)
    writeSavedSnapshots(user?.id, next)
    setToast("Saved snapshot updated to current listing.")
  }

  const toggleSaveJob = async (jobId: string, title: string) => {
    if (savingJobIdsRef.current.has(jobId)) return
    savingJobIdsRef.current.add(jobId)
    let wasSaved = false
    setSaved((prev) => {
      wasSaved = prev.includes(jobId)
      return wasSaved ? prev.filter((id) => id !== jobId) : [...prev, jobId]
    })
    try {
      const res = await fetchWithTimeout("/api/candidates/me/saved-jobs", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}) },
        body: JSON.stringify({ jobId }),
      })
      if (res.ok) {
        const data = (await res.json()) as { savedJobIds?: string[]; saved?: boolean }
        if (Array.isArray(data.savedJobIds)) setSaved(data.savedJobIds)
        setSavedSnapshots((prev) => {
          const next = { ...prev }
          if (data.saved) {
            const target = jobsList.find((j) => j.id === jobId)
            const salNum = (annualAmount(target?.salaryMin, { salaryDisplay: target?.salary, payPeriod: target?.payPeriod }) ?? 0) / 100_000
            next[jobId] = {
              savedAt: new Date().toISOString(),
              salary: target?.salary || "Competitive",
              salaryMin: Number.isFinite(salNum) ? salNum : 0,
              location: target?.location || "",
              mode: target?.workMode || "",
              status: target?.status || "Active",
            }
          } else {
            delete next[jobId]
          }
          writeSavedSnapshots(user?.id, next)
          return next
        })
        setToast(data.saved ? `Saved ${title}` : `Removed ${title} from saved jobs`)
      } else {
        setSaved((prev) => wasSaved ? [...new Set([...prev, jobId])] : prev.filter((id) => id !== jobId))
        setToast("Unable to sync saved job right now.")
      }
    } catch {
      setSaved((prev) => wasSaved ? [...new Set([...prev, jobId])] : prev.filter((id) => id !== jobId))
      setToast("Unable to sync saved job right now.")
    } finally {
      savingJobIdsRef.current.delete(jobId)
    }
  }
  const defaultResume = resumeVersions.find((r) => r.isDefault) || resumeVersions[0]
  const appliedJobIds = new Set(applicationsList.map((app) => app.jobId).filter(Boolean))
  const getRemoteEligibility = (mode: string, jobLoc: string): { text: string; restricted: boolean; matchesCity: boolean } | null => {
    const isRemote = mode.toLowerCase() === "remote" || jobLoc.toLowerCase().includes("remote")
    if (!isRemote) return null
    const eligible = jobLoc
      .replace(/\bremote\b/gi, "")
      .replace(/^[\s·,\-–—/()]+|[\s·,\-–—/()]+$/g, "")
      .trim()
    if (!eligible || /^(anywhere|global|worldwide)$/i.test(eligible)) {
      return { text: "Remote · No region restriction listed", restricted: false, matchesCity: true }
    }
    const city = (candidateProfile.city || "").trim()
    const elLower = eligible.toLowerCase()
    const cityLower = city.toLowerCase()
    const matchesCity = Boolean(cityLower && (elLower.includes(cityLower) || cityLower.includes(elLower)))
    if (matchesCity) {
      return { text: `Eligible locations: ${eligible} · matches your city (${city})`, restricted: true, matchesCity: true }
    }
    return {
      text: city
        ? `Eligible locations: ${eligible} · confirm eligibility from ${city}`
        : `Eligible locations: ${eligible}`,
      restricted: true,
      matchesCity: false,
    }
  }
  const candSkillSet = new Set(
    (candidateProfile.skills || []).map((s) => s.trim().toLowerCase()).filter(Boolean),
  )
  const marketJobs = jobsList
    .filter((j) => j.status === "Active")
    .map((j) => {
      const skills = j.skills || []
      const hits = skills.filter((s) => candSkillSet.has(s.trim().toLowerCase())).length
      const match = skills.length > 0 && candSkillSet.size > 0 ? Math.round((hits / skills.length) * 100) : 0
      const missing = skills.find((s) => !candSkillSet.has(s.trim().toLowerCase())) || ""
      const salAnalysis = analyzeSalaryFrequency(j.salary || "", j.salaryMin, j.payPeriod)
      const salNum = salAnalysis.normalizedAnnualLpa != null ? salAnalysis.normalizedAnnualLpa : 0
      const descText = `${j.title} ${j.experience || ""} ${j.description || ""}`
      const coreHours = extractCoreHours(j.description || "")
      const overlapHours = coreHours
        ? computeHourOverlap(prefs.schedStart, prefs.schedEnd, coreHours.start, coreHours.end)
        : null
      const startWindow = extractStartMonths(descText)
      const firstSeen = firstSeenMap[j.id]
      const originalPostedAt = firstSeen?.originalPostedAt || j.createdAt || ""
      const isRefreshed = Boolean(firstSeen?.refreshedAt)
      const isInternship =
        (j.employmentType || "").toLowerCase() === "internship" ||
        /\bintern(?:ship)?\b/i.test(j.title || "")
      const minExpYears = parseJobMinYears(j.experience || "")
      const commute = computeWeeklyCommute(
        j.workMode || "",
        prefs.commuteRoundTripMin,
        prefs.hybridDaysInOffice,
        prefs.onsiteDaysInOffice,
      )
      return {
        id: j.id,
        title: j.title,
        company: j.company,
        initial: j.company.slice(0, 1).toUpperCase() || "T",
        location: j.location,
        mode: j.workMode || "",
        employmentType: j.employmentType || "",
        isInternship,
        minExpYears,
        commute,
        salary: j.salary || "Competitive",
        experience: j.experience || "Not specified",
        skills,
        match,
        posted: j.age || "",
        postedDays: j.createdAt ? Math.max(0, Math.floor((Date.now() - Date.parse(j.createdAt)) / 86_400_000)) : 0,
        originalPostedAt,
        isRefreshed,
        needsAnswers: Boolean(j.screeningQuestions?.length),
        openings: j.openings,
        salaryMin: Number.isFinite(salNum) ? salNum : 0,
        salaryComparable: salAnalysis.normalizedAnnualLpa != null,
        salaryUnavailableReason: salAnalysis.unavailableReason,
        coreHours,
        overlapHours,
        startWindow,
        applicants: j.applicants,
        missing,
      }
    })
  const workModeFilters = filters.filter((item) =>
    ["Remote", "Hybrid", "On-site"].includes(item),
  )
  const alertMode = workModeFilters.length === 1 ? workModeFilters[0] : ""
  const alertCreated = jobAlerts.some((alert) => alert.isActive &&
    alert.keywords.toLowerCase() === query.trim().toLowerCase() &&
    alert.location.toLowerCase() === location.trim().toLowerCase() &&
    (alert.workMode || "").toLowerCase() === alertMode.toLowerCase())
  const createSearchAlert = async () => {
    if (alertSaving || alertCreated) return
    if (query.trim().length < 2 || workModeFilters.length > 1) {
      setToast("Enter at least two search characters and select at most one work mode for an alert.")
      return
    }
    setAlertSaving(true)
    try {
      const token = getToken()
      const res = await fetchWithTimeout("/api/crms/job-alerts", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ keywords: query.trim(), location: location.trim(), workMode: alertMode || undefined }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.alert) throw new Error(data.error || "Could not create alert.")
      setJobAlerts((prev) => [data.alert, ...prev])
      setToast("Job alert saved.")
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Could not create alert.")
    } finally {
      setAlertSaving(false)
    }
  }
  const salaryFilters = filters.filter((item) =>
    ["0–10 LPA", "10–20 LPA", "20+ LPA"].includes(item),
  )
  const freshnessFilters = filters.filter((item) => ["Today", "Last 3 days", "Last week"].includes(item))
  const employmentFilters = filters.filter((item) => ["Full-time", "Contract", "Internship"].includes(item))
  const availMonthNum = prefs.availMonth ? Number(prefs.availMonth.split("-")[1]) : null
  const getModeTarget = (mode: string): number | null => {
    const raw =
      mode === "Remote"
        ? prefs.modePay.Remote
        : mode === "Hybrid"
          ? prefs.modePay.Hybrid
          : mode === "On-site"
            ? prefs.modePay["On-site"]
            : ""
    const n = Number(raw)
    return raw.trim() !== "" && Number.isFinite(n) && n > 0 ? n : null
  }

  const baseShown = marketJobs
    .filter((job) =>
      matchesSearchQuery(query, [
        job.title,
        job.company,
        job.location,
        job.mode,
        ...job.skills,
      ]),
    )
    .filter(
      (job) =>
        !location ||
        matchesSearchLocation(location, job.location, job.mode),
    )
    .filter(
      (job) => !workModeFilters.length || workModeFilters.includes(job.mode),
    )
    .filter((job) => !employmentFilters.length || employmentFilters.includes(job.employmentType))
    .filter((job) => !freshnessFilters.length || freshnessFilters.some((filter) =>
      job.postedDays <= (filter === "Today" ? 0 : filter === "Last 3 days" ? 2 : 6)))
    .filter((job) => {
      if (!availMonthNum) return true
      if (!job.startWindow) return !prefs.hideUnspecifiedStart
      return job.startWindow.months.includes(availMonthNum)
    })
    .filter((job) => {
      if (!prefs.modePay.applyFilter) return true
      const target = getModeTarget(job.mode)
      if (target == null || !job.salaryComparable) return true
      return job.salaryMin >= target
    })
    // MC-130: apply experience rule only to permanent/non-internship roles so internships stay visible
    .filter((job) => {
      if (!prefs.applyRoleTypeRules) return true
      if (job.isInternship) return true
      const minReq = Number(prefs.permanentMinExp)
      if (!prefs.permanentMinExp.trim() || !Number.isFinite(minReq) || minReq <= 0) return true
      if (job.minExpYears == null) return true
      return job.minExpYears >= minReq
    })
    .filter(
      (job) =>
        !salaryFilters.length ||
        salaryFilters.some((filter) =>
          !job.salaryComparable
            ? false
            : filter === "20+ LPA"
              ? job.salaryMin >= 20
              : filter === "10–20 LPA"
                ? job.salaryMin >= 10 && job.salaryMin < 20
                : job.salaryMin < 10,
        ),
    )
    .sort((a, b) => {
      if (sort === "salary") {
        // MC-127: exclude unspecified pay frequency from normalized salary ordering
        if (a.salaryComparable !== b.salaryComparable) return a.salaryComparable ? -1 : 1
        if (!a.salaryComparable && !b.salaryComparable) return b.match - a.match
        return b.salaryMin - a.salaryMin
      }
      return sort === "recent" ? a.postedDays - b.postedDays : b.match - a.match
    })

  // MC-128: evaluate must-have vs optional preferences for near-match shortlist
  const evaluatePreferences = (job: (typeof marketJobs)[number]) => {
    const checks: Array<{ key: string; label: string; tier: "must" | "optional"; passed: boolean }> = []
    if (prefs.preferredMode) {
      checks.push({
        key: "mode",
        label: `${prefs.preferredMode} mode`,
        tier: prefs.tierMode,
        passed: job.mode === prefs.preferredMode,
      })
    }
    const payTarget = getModeTarget(job.mode)
    if (payTarget != null) {
      checks.push({
        key: "pay",
        label: `≥ ${payTarget} LPA (${job.mode || "mode"})`,
        tier: prefs.tierPay,
        passed: job.salaryComparable ? job.salaryMin >= payTarget : false,
      })
    }
    if (availMonthNum) {
      checks.push({
        key: "avail",
        label: `Accepts ${MONTH_ABBR[availMonthNum - 1].toUpperCase()} start`,
        tier: prefs.tierAvail,
        passed: job.startWindow ? job.startWindow.months.includes(availMonthNum) : false,
      })
    }
    const mustFailed = checks.filter((c) => c.tier === "must" && !c.passed)
    const optionalMissed = checks.filter((c) => c.tier === "optional" && !c.passed)
    return { checks, mustPassed: mustFailed.length === 0, optionalMissed }
  }

  const hasTieredPrefs = Boolean(
    prefs.preferredMode ||
      getModeTarget("Remote") != null ||
      getModeTarget("Hybrid") != null ||
      getModeTarget("On-site") != null ||
      availMonthNum,
  )
  const shown = hasTieredPrefs
    ? baseShown.filter((job) => {
        const ev = evaluatePreferences(job)
        return ev.mustPassed && ev.optionalMissed.length === 0
      })
    : baseShown
  const nearMatches = hasTieredPrefs
    ? baseShown
        .map((job) => ({ job, ev: evaluatePreferences(job) }))
        .filter(({ ev }) => ev.mustPassed && ev.optionalMissed.length === 1)
    : []
  const sampleOverlap = computeHourOverlap(prefs.schedStart, prefs.schedEnd, testCoreStart, testCoreEnd)
  const suggestions = Array.from(new Set(marketJobs.flatMap(job => [job.title, ...job.skills]))).sort()
  const correction = !shown.length ? suggestSearchSpelling(query, suggestions) : null
  const toggleFilter = (filter: string) =>
    setFilters(
      filters.includes(filter)
        ? filters.filter((item) => item !== filter)
        : [...filters, filter],
    )
  const selectedInsight = marketJobs.find((job) => job.id === insightJob)
  const selectedApplyJob = marketJobs.find((job) => job.id === apply)
  const applyScreening = useScreeningAnswers(apply || undefined, jobsList.find((job) => job.id === apply)?.screeningQuestions)
  const comparedJobs = marketJobs.filter((job) => compare.includes(job.id))
  const applyLock = useRef(false)
  type Listing = (typeof marketJobs)[number]
  const quickResume = defaultResume?.isDefault && !defaultResume.id.startsWith("cv-ver-") ? defaultResume : null
  const canApplyNow = (job: Listing) =>
    Boolean(quickResume && !job.id.startsWith("job-") && !job.needsAnswers && job.openings !== 0 && !appliedJobIds.has(job.id))
  const sendApplication = async (targetJob: Listing | undefined, instant: boolean) => {
    if (applyLock.current) return
    if (!targetJob) {
      setApply(null)
      return
    }
    if (instant && !canApplyNow(targetJob)) return
    const chosenResume = instant ? defaultResume : resumeVersions.find((r) => r.id === selectedResumeId) || defaultResume
    applyLock.current = true
    setSubmitting(true)
    try {
      const result = await submitApplication({
        jobId: targetJob.id,
        jobTitle: targetJob.title,
        company: targetJob.company,
        location: targetJob.location,
        salary: targetJob.salary,
        resumeId: chosenResume && !chosenResume.id.startsWith("cv-ver-") ? chosenResume.id : undefined,
        resumeUsed: chosenResume?.title || "Default Profile Resume",
        coverNote: instant ? undefined : applyCoverNote.trim() || undefined,
        shareCareerPassport: instant ? false : shareCareerPassport,
        screeningAnswers: instant ? undefined : applyScreening.answers,
      })
      if (!result) { setToast("Application could not be submitted. Please try again."); return }
      const fullJob = jobsList.find((j) => j.id === targetJob.id)
      const existingSnaps = readAppJobSnapshots(user?.id)
      const snapshot: ApplicationJobSnapshot = {
        capturedAt: new Date().toISOString(),
        jobId: targetJob.id,
        title: targetJob.title,
        company: targetJob.company,
        location: targetJob.location,
        salary: targetJob.salary,
        experience: targetJob.experience,
        skills: targetJob.skills || [],
        description: fullJob?.description || "",
        isBaseline: false,
      }
      if (typeof result === "object" && result && "id" in result && typeof (result as { id?: unknown }).id === "string") {
        existingSnaps[(result as { id: string }).id] = snapshot
      }
      existingSnaps[targetJob.id] = snapshot
      writeAppJobSnapshots(user?.id, existingSnaps)
      setToast(`Application submitted to ${targetJob.company} for ${targetJob.title}`)
      setApply(null)
    } catch (err) {
      console.warn("Application submission failed:", err)
      setToast("Application could not be submitted. Please try again.")
    } finally {
      applyLock.current = false
      setSubmitting(false)
    }
  }
  function applicationActions(job: Listing) {
    const applied = appliedJobIds.has(job.id)
    const instant = canApplyNow(job)
    return (
      <span className="inline-flex flex-wrap items-center justify-end gap-2">
        <Button
          variant={instant ? "secondary" : "primary"}
          disabled={submitting || applied || job.openings === 0}
          onClick={() => {
            setSelectedResumeId(defaultResume?.id || "")
            setApplyCoverNote("")
            setApply(job.id)
          }}
        >
          {applied ? "Applied" : job.openings === 0 ? "Position filled" : instant ? "Review first" : "Easy apply"}
        </Button>
        {instant && quickResume && (
          <Button
            disabled={submitting}
            title={`1-Click Apply immediately using your default CV (${quickResume.fileName})`}
            aria-label={`1-Click Apply to ${job.title} at ${job.company} with ${quickResume.fileName}`}
            onClick={() => void sendApplication(job, true)}
          >
            1-Click Apply
          </Button>
        )}
      </span>
    )
  }

  return (
    <>
      <div className="marketplace-heading flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-5">
        <div className="space-y-1">
          <span className="eyebrow block">Discover opportunities</span>
          <h1 className="text-2xl font-extrabold tracking-tight text-[var(--ink)]">Find jobs</h1>
          <p className="text-sm text-[var(--muted)]">{shown.length} {shown.length === 1 ? "job" : "jobs"} for “{query || "all roles"}”</p>
        </div>
        <Select
          aria-label="Sort jobs"
          value={sort}
          onChange={(event) => setSort(event.target.value)}
          className="sm:w-48 shrink-0"
        >
          <option value="match">Sort: Best match</option>
          <option value="recent">Sort: Most recent</option>
          <option value="salary">Sort: Salary</option>
        </Select>
      </div>
      <Card className="market-search flex flex-col md:flex-row md:items-center gap-3 p-4 mb-4">
        <div className="search-box">
          <Search />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            list="candidate-job-suggestions" aria-label="Job title, skill, or company" placeholder="Job title, skill, or company"
          />
        </div>
        <div className="search-box">
          <datalist id="candidate-job-suggestions">{suggestions.map(value => <option key={value} value={value} />)}</datalist>
          <MapPin />
          <Input
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            placeholder="Bengaluru, Mumbai, Remote"
          />
        </div>
        <Button
          onClick={() => {
            document.getElementById("marketplace-results")?.scrollIntoView({ behavior: "smooth", block: "start" })
            setToast(`${shown.length} matching roles found`)
          }}
        >
          Search jobs
        </Button>
      </Card>
      <div className="mb-4 space-y-2">
        {quickResume && (
          <p className="break-words text-xs text-[var(--muted)]">
            <strong>1-Click Apply</strong> sends {quickResume.fileName} immediately without a cover note or career passport.
            Choose <strong>Review first</strong> to change what you share.
          </p>
        )}
        <CandidateSavedSearches settings={{ query, location, filters, sort }} onApply={(search) => {
          setQuery(search.query); setLocation(search.location); setFilters(search.filters); setSort(search.sort)
          setToast("Saved search restored.")
        }} />
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => setPrefsOpen((o) => !o)}>
            <Clock3 className="h-3.5 w-3.5" /> {prefsOpen ? "Hide" : "Show"} schedule, pay &amp; near-match preferences
          </Button>
          <span className="text-[11px] text-[var(--muted)]">
            Local only — saved in this browser
          </span>
        </div>
        {prefsOpen && (
          <Card className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              {/* MC-122: working-hour overlap */}
              <div className="space-y-2">
                <strong className="block text-[var(--ink)]">Working-hour overlap (local)</strong>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[var(--muted)]">
                    Your start
                    <Input type="time" value={prefs.schedStart} onChange={(e) => updatePrefs({ schedStart: e.target.value })} />
                  </label>
                  <label className="block text-[var(--muted)]">
                    Your end
                    <Input type="time" value={prefs.schedEnd} onChange={(e) => updatePrefs({ schedEnd: e.target.value })} />
                  </label>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[var(--muted)]">
                    Employer core start
                    <Input type="time" value={testCoreStart} onChange={(e) => setTestCoreStart(e.target.value)} />
                  </label>
                  <label className="block text-[var(--muted)]">
                    Employer core end
                    <Input type="time" value={testCoreEnd} onChange={(e) => setTestCoreEnd(e.target.value)} />
                  </label>
                </div>
                <p className="text-[11px] text-[var(--muted)]">
                  Overlap preview (supports overnight shifts):{" "}
                  <strong className="text-[var(--ink)]">{sampleOverlap == null ? "—" : `${sampleOverlap} hrs`}</strong>
                </p>
              </div>

              {/* MC-123: availability start window + MC-128 tier */}
              <div className="space-y-2">
                <strong className="block text-[var(--ink)]">Availability start window (local)</strong>
                <label className="block text-[var(--muted)]">
                  Available from month
                  <Input
                    type="month"
                    value={prefs.availMonth}
                    onChange={(e) => updatePrefs({ availMonth: e.target.value })}
                  />
                </label>
                <label className="flex items-center gap-2 text-[var(--muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefs.hideUnspecifiedStart}
                    onChange={(e) => updatePrefs({ hideUnspecifiedStart: e.target.checked })}
                  />
                  Hide roles with unspecified start window
                </label>
                <label className="block text-[var(--muted)]">
                  Availability tier
                  <Select
                    value={prefs.tierAvail}
                    onChange={(e) => updatePrefs({ tierAvail: e.target.value === "must" ? "must" : "optional" })}
                  >
                    <option value="optional">Optional (near-match eligible)</option>
                    <option value="must">Must-have</option>
                  </Select>
                </label>
              </div>

              {/* MC-126: mode-specific pay expectations + MC-128 tiers */}
              <div className="space-y-2">
                <strong className="block text-[var(--ink)]">Pay expectations by mode (LPA, local)</strong>
                <div className="grid grid-cols-3 gap-2">
                  {(["Remote", "Hybrid", "On-site"] as const).map((m) => (
                    <label key={m} className="block text-[var(--muted)]">
                      {m}
                      <Input
                        type="number"
                        min={0}
                        placeholder="Min"
                        value={prefs.modePay[m]}
                        onChange={(e) => updatePrefs({ modePay: { ...prefs.modePay, [m]: e.target.value } })}
                      />
                    </label>
                  ))}
                </div>
                <label className="flex items-center gap-2 text-[var(--muted)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={prefs.modePay.applyFilter}
                    onChange={(e) => updatePrefs({ modePay: { ...prefs.modePay, applyFilter: e.target.checked } })}
                  />
                  Exclude jobs below mode target
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block text-[var(--muted)]">
                    Preferred mode
                    <Select
                      value={prefs.preferredMode}
                      onChange={(e) => updatePrefs({ preferredMode: e.target.value as DiscoveryPreferences["preferredMode"] })}
                    >
                      <option value="">Any mode</option>
                      <option value="Remote">Remote</option>
                      <option value="Hybrid">Hybrid</option>
                      <option value="On-site">On-site</option>
                    </Select>
                  </label>
                  <label className="block text-[var(--muted)]">
                    Mode / Pay tier
                    <div className="flex gap-1">
                      <Select
                        aria-label="Work mode preference tier"
                        value={prefs.tierMode}
                        onChange={(e) => updatePrefs({ tierMode: e.target.value === "must" ? "must" : "optional" })}
                      >
                        <option value="must">Mode: Must</option>
                        <option value="optional">Mode: Opt</option>
                      </Select>
                      <Select
                        aria-label="Pay preference tier"
                        value={prefs.tierPay}
                        onChange={(e) => updatePrefs({ tierPay: e.target.value === "must" ? "must" : "optional" })}
                      >
                        <option value="must">Pay: Must</option>
                        <option value="optional">Pay: Opt</option>
                      </Select>
                    </div>
                  </label>
                </div>
              </div>
            </div>
            {/* MC-129: commute comparison & MC-130: separate rules for internships vs permanent roles */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs border-t border-[var(--border)] pt-3">
              <div className="space-y-2">
                <strong className="block text-[var(--ink)]">Commute comparison (local)</strong>
                <div className="grid grid-cols-3 gap-2">
                  <label className="block text-[var(--muted)]">
                    Round-trip (min)
                    <Input
                      type="number"
                      min={0}
                      placeholder="e.g. 40"
                      value={prefs.commuteRoundTripMin}
                      onChange={(e) => updatePrefs({ commuteRoundTripMin: e.target.value })}
                    />
                  </label>
                  <label className="block text-[var(--muted)]">
                    Hybrid days/wk
                    <Input
                      type="number"
                      min={0}
                      max={7}
                      value={prefs.hybridDaysInOffice}
                      onChange={(e) => updatePrefs({ hybridDaysInOffice: e.target.value })}
                    />
                  </label>
                  <label className="block text-[var(--muted)]">
                    On-site days/wk
                    <Input
                      type="number"
                      min={0}
                      max={7}
                      value={prefs.onsiteDaysInOffice}
                      onChange={(e) => updatePrefs({ onsiteDaysInOffice: e.target.value })}
                    />
                  </label>
                </div>
                {(() => {
                  const preview = computeWeeklyCommute(
                    "Hybrid",
                    prefs.commuteRoundTripMin,
                    prefs.hybridDaysInOffice,
                    prefs.onsiteDaysInOffice,
                  )
                  return (
                    <p className="text-[11px] text-[var(--muted)]">
                      Hybrid estimate:{" "}
                      <strong className="text-[var(--ink)]">{preview ? preview.label : "Enter round-trip minutes"}</strong>
                    </p>
                  )
                })()}
              </div>
              <div className="space-y-2">
                <strong className="block text-[var(--ink)]">Internship vs. permanent rules (local)</strong>
                <div className="flex flex-wrap items-center gap-3">
                  <label className="block text-[var(--muted)] w-44">
                    Permanent min exp (yrs)
                    <Input
                      type="number"
                      min={0}
                      placeholder="e.g. 2"
                      value={prefs.permanentMinExp}
                      onChange={(e) => updatePrefs({ permanentMinExp: e.target.value })}
                    />
                  </label>
                  <label className="flex items-center gap-2 text-[var(--muted)] cursor-pointer pt-4">
                    <input
                      type="checkbox"
                      checked={prefs.applyRoleTypeRules}
                      onChange={(e) => updatePrefs({ applyRoleTypeRules: e.target.checked })}
                    />
                    Apply only to permanent roles (keep internships visible)
                  </label>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Input
                    aria-label="Segmented saved search name"
                    placeholder="Name this role-type search"
                    value={segmentedName}
                    onChange={(e) => setSegmentedName(e.target.value)}
                    className="w-52"
                  />
                  <Button variant="secondary" className="h-8 px-2.5 text-xs" onClick={saveSegmentedSearch}>
                    Save rule search
                  </Button>
                </div>
                {segmentedSearches.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {segmentedSearches.map((item) => (
                      <span
                        key={item.id}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px]"
                      >
                        <button
                          type="button"
                          className="font-medium text-[var(--ink)] hover:text-[#0369A1] cursor-pointer"
                          onClick={() => applySegmentedSearch(item)}
                        >
                          {item.name}
                        </button>
                        <span className="text-[var(--muted)]">
                          {item.applyRoleTypeRules && item.permanentMinExp ? `(Perm ≥${item.permanentMinExp}y)` : ""}
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove ${item.name}`}
                          className="text-[var(--muted)] hover:text-red-600 cursor-pointer"
                          onClick={() => removeSegmentedSearch(item.id)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Card>
        )}
      </div>
      <div id="marketplace-results" className="market-layout reference-market-layout grid grid-cols-1 lg:grid-cols-[240px_1fr] gap-5 items-start">
        <aside>
          <Card className="job-filters reference-job-filters space-y-5 p-4">
            {[
              ["Work mode", ["Remote", "Hybrid", "On-site"]],
              ["Salary", ["0–10 LPA", "10–20 LPA", "20+ LPA"]],
              ["Freshness", ["Today", "Last 3 days", "Last week"]],
              ["Job type", ["Full-time", "Contract", "Internship"]],
            ].map(([group, options]) => (
              <div className="market-filter-group space-y-2" key={group as string}>
                <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">{group as string}</h3>
                {(options as string[]).map((option) => (
                  <label className="market-check-row flex items-center gap-2 text-sm text-[var(--ink)] cursor-pointer" key={option}>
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
        <section className="job-results reference-job-results space-y-3 min-w-0">
          <div className="active-filter-row flex flex-wrap items-center gap-2 pb-1">
            <div className="flex flex-wrap items-center gap-2">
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
              <Button variant="ghost" onClick={() => { setFilters([]); setQuery(""); setLocation("") }}>
                Clear all
              </Button>
            </div>
          </div>
          <div className="job-alert-banner flex flex-col sm:flex-row sm:items-center gap-3 rounded-xl border border-[#0369A1]/20 p-4 mb-4">
            <BellPlus className="h-5 w-5 shrink-0 text-[var(--primary)]" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <strong className="block text-sm font-semibold text-[var(--ink)]">
                {alertCreated
                  ? "Your alert is active."
                  : "Get notified when new jobs match this search."}
              </strong>
              <small className="block text-xs text-[var(--muted)] leading-relaxed">
                Alerts use the keyword, location and one work mode. Other filters are excluded.
              </small>
            </div>
            <Button className="shrink-0" disabled={alertSaving} onClick={() => alertCreated ? navigate("/candidate/toolkit?tab=alerts") : void createSearchAlert()}>
              {alertSaving ? "Saving…" : alertCreated ? "Manage alerts" : "Create alert"}
            </Button>
          </div>
          {shown.map((job) => (
            <Card className="market-job reference-market-job space-y-3 p-5 mb-3" key={job.id}>
              <div className="market-job-top flex items-start gap-3">
                <span className="company-logo shrink-0">{job.initial}</span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <button
                    type="button"
                    onClick={() => setDetailJobId(job.id)}
                    className="text-left hover:text-[#0369A1] transition cursor-pointer"
                  >
                    <h2 className="text-base font-bold text-[var(--ink)] leading-snug">{job.title}</h2>
                  </button>
                  <p className="text-xs font-medium text-[var(--muted)]">{job.company}</p>
                </div>
                <Button
                  variant="ghost"
                  className="match-detail-button inline-flex items-center gap-2 shrink-0 px-2.5 py-1.5"
                  onClick={() => setInsightJob(job.id)}
                >
                  <Badge tone="green">{job.match}% match</Badge>
                  {job.openings != null && (
                    <small className="text-xs font-medium text-[var(--muted)] whitespace-nowrap">
                      {job.openings} {job.openings === 1 ? "opening" : "openings"}
                    </small>
                  )}
                  <ChevronRight className="h-4 w-4 text-[var(--muted)]" />
                </Button>
              </div>
              <div className="job-meta flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-[var(--muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <MapPin className="h-3.5 w-3.5 shrink-0" /> {job.location} · {job.mode}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <IndianRupee className="h-3.5 w-3.5 shrink-0" /> {job.salary}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <BriefcaseBusiness className="h-3.5 w-3.5 shrink-0" /> {job.experience}
                </span>
                {job.originalPostedAt && (
                  <span className="inline-flex items-center gap-1">
                    {job.isRefreshed ? (
                      <Badge tone="amber">Refreshed · Orig. posted {formatShortDate(job.originalPostedAt)}</Badge>
                    ) : job.postedDays <= 3 ? (
                      <Badge tone="green">New opening · Posted {formatShortDate(job.originalPostedAt)}</Badge>
                    ) : (
                      <span>Posted {formatShortDate(job.originalPostedAt)}</span>
                    )}
                  </span>
                )}
              </div>
              {/* MC-122, MC-123, MC-126, MC-127 inline transparency notes */}
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                {job.salaryUnavailableReason && (
                  <span className="rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-slate-700">
                    {job.salaryUnavailableReason}
                  </span>
                )}
                {(() => {
                  const target = getModeTarget(job.mode)
                  if (target == null || !job.salaryComparable) return null
                  const meets = job.salaryMin >= target
                  return (
                    <span
                      className={`rounded-md border px-2 py-0.5 font-medium ${
                        meets
                          ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                          : "bg-amber-50 border-amber-200 text-amber-800"
                      }`}
                    >
                      {meets
                        ? `Meets ${job.mode} target (≥ ${target} LPA)`
                        : `Below ${job.mode} target (${target} LPA)`}
                    </span>
                  )
                })()}
                {job.coreHours && job.overlapHours != null && (
                  <span className="rounded-md bg-sky-50 border border-sky-200 px-2 py-0.5 text-sky-800">
                    Core hours {job.coreHours.start}–{job.coreHours.end} · {job.overlapHours}h overlap
                  </span>
                )}
                {job.startWindow && (
                  <span className="rounded-md bg-indigo-50 border border-indigo-200 px-2 py-0.5 text-indigo-800">
                    Start window: {job.startWindow.label}
                  </span>
                )}
                {job.commute && (
                  <span className="rounded-md bg-violet-50 border border-violet-200 px-2 py-0.5 text-violet-800">
                    Est. commute: {job.commute.label}
                  </span>
                )}
              </div>
              {(() => {
                const eligibility = getRemoteEligibility(job.mode, job.location)
                if (!eligibility) return null
                return (
                  <p
                    className={`text-xs font-medium flex items-center gap-1.5 rounded-lg px-2.5 py-1 border w-fit ${
                      !eligibility.restricted
                        ? "bg-slate-50 border-slate-200 text-slate-600"
                        : eligibility.matchesCity
                          ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                          : "bg-amber-50 border-amber-200 text-amber-800"
                    }`}
                  >
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    {eligibility.text}
                  </p>
                )
              })()}
              <div className="market-skill-row flex flex-wrap items-center gap-1.5">
                {job.skills.map((skill) => (
                  <Badge key={skill}>{skill}</Badge>
                ))}
              </div>
              {saved.includes(job.id) && (() => {
                const snap = savedSnapshots[job.id]
                const changes = getSavedJobChanges(snap, {
                  salary: job.salary,
                  salaryMin: job.salaryMin,
                  location: job.location,
                  mode: job.mode,
                  status: jobsList.find((j) => j.id === job.id)?.status || "Active",
                })
                if (changes.length === 0) return null
                return (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <strong className="font-semibold block">
                        Changed since saved {formatShortDate(snap?.savedAt)}
                      </strong>
                      <span>{changes.join(" · ")}</span>
                    </div>
                    <Button
                      variant="ghost"
                      className="h-7 px-2 text-xs text-amber-900"
                      onClick={() =>
                        acknowledgeSavedChange({
                          ...job,
                          status: jobsList.find((j) => j.id === job.id)?.status || "Active",
                        })
                      }
                    >
                      Mark seen
                    </Button>
                  </div>
                )
              })()}
              <div className="market-job-foot flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[var(--border)]">
                <span className="compare-control inline-flex items-center gap-2 text-xs text-[var(--muted)]">
                  <Input
                    type="checkbox"
                    checked={compare.includes(job.id)}
                    onChange={() =>
                      setCompare(
                        compare.includes(job.id)
                          ? compare.filter((item) => item !== job.id)
                          : compare.length < 3
                            ? [...compare, job.id]
                            : compare,
                      )
                    }
                  />
                  <span className="font-medium text-[var(--ink)]">Compare</span>
                  {job.posted && <small className="text-xs text-[var(--muted)]">· {job.posted}</small>}
                </span>
                <span className="inline-flex items-center gap-2">
                  <Button
                    variant="secondary"
                    aria-label={`Save ${job.title}`}
                    onClick={() => void toggleSaveJob(job.id, job.title)}
                  >
                    <Bookmark
                      className={saved.includes(job.id) ? "filled" : ""}
                    />
                  </Button>
                  {applicationActions(job)}
                </span>
              </div>
            </Card>
          ))}
          {!shown.length && nearMatches.length === 0 && (
            <Card className="market-no-results flex flex-col items-center justify-center text-center gap-3 p-10">
              <Search className="h-8 w-8 text-[var(--muted)]" />
              <h2 className="text-lg font-bold text-[var(--ink)]">No exact matches found</h2>
              {correction && <Button variant="secondary" onClick={() => setQuery(correction)}>Search for {correction}</Button>}
              <p className="text-sm text-[var(--muted)]">Try removing a keyword or clearing your filters.</p>
              <Button variant="secondary" onClick={() => { setQuery(""); setLocation(""); setFilters([]) }}>
                Clear search
              </Button>
            </Card>
          )}
          {/* MC-128: Near-match shortlist (meets all must-haves, misses exactly one optional preference) */}
          {nearMatches.length > 0 && (
            <div className="pt-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-[var(--ink)]">
                  Near-match shortlist ({nearMatches.length})
                </h3>
                <span className="text-[11px] text-[var(--muted)]">
                  Meets every must-have preference · misses 1 optional preference
                </span>
              </div>
              {nearMatches.map(({ job, ev }) => (
                <Card className="p-4 flex flex-wrap items-center justify-between gap-3 border-dashed" key={`near-${job.id}`}>
                  <div className="min-w-0 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => setDetailJobId(job.id)}
                      className="text-left font-bold text-sm text-[var(--ink)] hover:text-[#0369A1] cursor-pointer"
                    >
                      {job.title}
                    </button>
                    <p className="text-xs text-[var(--muted)]">
                      {job.company} · {job.location} · {job.mode} · {job.salary}
                    </p>
                    <p className="text-[11px] text-amber-800">
                      Misses optional preference: <strong>{ev.optionalMissed[0]?.label}</strong>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge tone="amber">Near match</Badge>
                    {applicationActions(job)}
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
      </div>
      {compare.length > 0 && (
        <div className="compare-dock flex items-center gap-3 p-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-lg">
          <span className="compare-dock-icon shrink-0">
            <GitCompareArrows />
          </span>
          <div className="min-w-0 flex-1 space-y-0.5">
            <strong className="block text-sm font-semibold text-[var(--ink)]">
              {compare.length} role{compare.length > 1 ? "s" : ""} selected
            </strong>
            <small className="block text-xs text-[var(--muted)]">
              Select up to 3 jobs for side-by-side comparison
            </small>
          </div>
          <div className="compare-company-list flex items-center gap-1.5">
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
              disabled={
                !selectedInsight ||
                appliedJobIds.has(selectedInsight.id) ||
                selectedInsight.openings === 0
              }
              onClick={() => {
                setApplyCoverNote("")
                setSelectedResumeId(defaultResume?.id || "")
                setApply(selectedInsight?.id || null)
                setInsightJob(null)
              }}
            >
              {selectedInsight && appliedJobIds.has(selectedInsight.id)
                ? "Already applied"
                : selectedInsight?.openings === 0
                  ? "Position filled"
                  : "Apply with this profile"}
            </Button>
          </>
        }
      >
        {selectedInsight && (() => {
          const matchedSkills = selectedInsight.skills.filter((skill) =>
            candSkillSet.has(skill.trim().toLowerCase()),
          )
          const missingSkills = selectedInsight.skills.filter(
            (skill) => !candSkillSet.has(skill.trim().toLowerCase()),
          )
          return (
            <div className="space-y-4">
              {/* Hero match summary */}
              <div className="flex items-center gap-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-4">
                <div className="flex h-16 w-16 shrink-0 flex-col items-center justify-center rounded-2xl bg-[var(--purple-soft)] text-[var(--purple)] ring-1 ring-[var(--purple)]/20">
                  <span className="text-xl font-extrabold leading-none tabular-nums">
                    {selectedInsight.match}%
                  </span>
                  <span className="mt-1 text-[10px] font-semibold uppercase tracking-wide opacity-80">
                    fit
                  </span>
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <Badge tone="purple">Advisory, not a hiring decision</Badge>
                  <h3 className="truncate text-base font-bold text-[var(--ink)] leading-snug">
                    {selectedInsight.title}
                  </h3>
                  <p className="text-xs font-medium text-[var(--muted)]">
                    {selectedInsight.company}
                  </p>
                </div>
              </div>

              {/* Skills match breakdown */}
              <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <strong className="font-semibold text-[var(--ink)]">Skills match</strong>
                  <span className="font-bold text-[var(--purple)] tabular-nums">
                    {selectedInsight.match}%
                  </span>
                </div>
                <Progress value={selectedInsight.match} tone="purple" />
                <p className="text-xs text-[var(--muted)]">
                  {matchedSkills.length} of {selectedInsight.skills.length} listed skills found in your profile.
                </p>
                {selectedInsight.skills.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {matchedSkills.map((skill) => (
                      <span
                        key={`m-${skill}`}
                        className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700"
                      >
                        ✓ {skill}
                      </span>
                    ))}
                    {missingSkills.map((skill) => (
                      <span
                        key={`g-${skill}`}
                        className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-700"
                      >
                        + {skill}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Role details grid */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/60 p-3.5">
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                    Experience requested
                  </span>
                  <strong className="mt-1 block text-sm font-semibold text-[var(--ink)]">
                    {selectedInsight.experience}
                  </strong>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/60 p-3.5">
                  <span className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                    Work location
                  </span>
                  <strong className="mt-1 block text-sm font-semibold text-[var(--ink)]">
                    {[selectedInsight.mode, selectedInsight.location].filter(Boolean).join(" · ") || "Not specified"}
                  </strong>
                </div>
              </div>

              {/* Potential gap callout */}
              {selectedInsight.missing && (
                <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5">
                  <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                  <div className="min-w-0 space-y-0.5">
                    <strong className="block text-sm font-semibold text-amber-900">
                      Potential gap: {selectedInsight.missing}
                    </strong>
                    <p className="text-xs leading-relaxed text-amber-800/90">
                      This skill was not found in your profile. You can still apply and highlight relevant experience if available.
                    </p>
                  </div>
                </div>
              )}
            </div>
          )
        })()}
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
            <div className="compare-job-head" key={job.id}>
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
                <span key={`${job.id}-${key}`}>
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
        title={`Apply to ${selectedApplyJob?.title || "role"}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setApply(null)}>
              Cancel
            </Button>
            <Button
              disabled={submitting || !applyScreening.complete}
              onClick={() => void sendApplication(selectedApplyJob, false)}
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
          <Select
            value={selectedResumeId || defaultResume?.id || ""}
            onChange={(e) => setSelectedResumeId(e.target.value)}
          >
            {resumeVersions.length > 0 ? (
              resumeVersions.map((cv) => (
                <option key={cv.id} value={cv.id}>
                  {cv.title} ({cv.fileName})
                </option>
              ))
            ) : (
              <option value="">Default Profile Resume</option>
            )}
          </Select>
        </label>
        <label>
          Why are you interested?
          <textarea
            className="textarea"
            placeholder="Share a short note…"
            value={applyCoverNote}
            onChange={(e) => setApplyCoverNote(e.target.value)}
          />
        </label>
        <label className="application-consent-row">
          <Input
            type="checkbox"
            checked={shareCareerPassport}
            onChange={(e) => setShareCareerPassport(e.target.checked)}
          />
          <span>
            <strong>Share my verified Career Passport</strong>
            <small>
              Includes work-sample evidence, verified skills, and profile
              preferences.
            </small>
          </span>
        </label>
        <ScreeningQuestions screening={applyScreening} />
      </Modal>
      {detailJobId && (() => {
        const detail = marketJobs.find((j) => j.id === detailJobId)
        if (!detail) return null
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${detail.title} at ${detail.company}`}
            tabIndex={-1}
            onKeyDown={(e) => {
              if (e.key === "Escape") closeDetailDrawer()
            }}
            className="fixed inset-y-0 right-0 z-50 w-full max-w-md bg-white border-l border-gray-200 shadow-2xl p-6 overflow-y-auto space-y-5"
          >
            <div className="flex items-start justify-between gap-3 border-b border-gray-100 pb-4">
              <div>
                <Badge tone="green">{detail.match}% Match</Badge>
                <h2 className="text-xl font-extrabold text-gray-900 mt-2">{detail.title}</h2>
                <p className="text-sm text-gray-600">{detail.company} · {detail.location}</p>
              </div>
              <Button variant="ghost" onClick={closeDetailDrawer}>×</Button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
                <span className="text-gray-500 block">Salary</span>
                <strong className="text-gray-900">{detail.salary}</strong>
              </div>
              <div className="p-3 rounded-xl bg-gray-50 border border-gray-200">
                <span className="text-gray-500 block">Experience</span>
                <strong className="text-gray-900">{detail.experience}</strong>
              </div>
            </div>
            {detail.skills.length > 0 && (
              <div>
                <span className="text-xs font-bold text-gray-700 block mb-2">Required Skills</span>
                <div className="flex flex-wrap gap-1.5">
                  {detail.skills.map((s) => <Badge key={s}>{s}</Badge>)}
                </div>
              </div>
            )}
            <div className="flex gap-2 pt-2">
              <Button
                variant="secondary"
                className="flex-1"
                onClick={() => void toggleSaveJob(detail.id, detail.title)}
              >
                {saved.includes(detail.id) ? "Saved" : "Save job"}
              </Button>
              <Button
                className="flex-1"
                disabled={appliedJobIds.has(detail.id) || detail.openings === 0}
                onClick={() => {
                  closeDetailDrawer()
                  setSelectedResumeId(defaultResume?.id || "")
                  setApplyCoverNote("")
                  setApply(detail.id)
                }}
              >
                {appliedJobIds.has(detail.id) ? "Applied" : detail.openings === 0 ? "Position filled" : "Easy apply"}
              </Button>
            </div>
          </div>
        )
      })()}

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

function ApplicationHistory({ applicationId }: { applicationId: string }) {
  const [history, setHistory] = useState<Array<{ fromStage?: string; toStage: string; createdAt: string }> | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    setHistory(null)
    setError("")
    const token = getToken()
    void fetchWithTimeout(`/api/applications/${encodeURIComponent(applicationId)}/history`, {
      credentials: "include", signal: controller.signal,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).then(async (res) => {
      if (!res.ok) throw new Error("Unable to load application history.")
      const data = await res.json() as { history?: Array<{ fromStage?: string; toStage: string; createdAt: string }> }
      if (!controller.signal.aborted) setHistory(data.history || [])
    }).catch(() => { if (!controller.signal.aborted) setError("Unable to load application history.") })
    return () => controller.abort()
  }, [applicationId])
  return <section className="space-y-2">
    <h3 className="font-semibold">Status history</h3>
    {error ? <p role="alert">{error}</p> : history === null ? <p>Loading history…</p> : history.length === 0
      ? <p className="text-xs text-[var(--muted)]">No recorded status changes yet.</p>
      : <ul className="space-y-1 text-xs">{history.map((entry, index) => <li key={`${entry.createdAt}-${index}`}>
          {entry.fromStage ? `${entry.fromStage} → ` : ""}{entry.toStage} · {new Date(entry.createdAt).toLocaleDateString()}
        </li>)}</ul>}
  </section>
}

export function CandidateApplicationsPage() {
  const { user } = useAuth()
  const { applicationsList, jobsList, withdrawApplication } = useAppState("applications", "jobs")
  const { events: interviewEvents } = useInterviewCalendar()
  const [appSnapshots, setAppSnapshots] = useState<Record<string, ApplicationJobSnapshot>>(() =>
    readAppJobSnapshots(user?.id),
  )
  useEffect(() => {
    setAppSnapshots(readAppJobSnapshots(user?.id))
  }, [user?.id])
  useEffect(() => {
    if (applicationsList.length === 0 || jobsList.length === 0) return
    let changed = false
    const next = { ...appSnapshots }
    for (const app of applicationsList) {
      if (next[app.id] || (app.jobId && next[app.jobId])) continue
      const match = app.jobId
        ? jobsList.find((j) => j.id === app.jobId)
        : jobsList.find(
            (j) =>
              j.title.trim().toLowerCase() === app.jobTitle.trim().toLowerCase() &&
              j.company.trim().toLowerCase() === app.company.trim().toLowerCase(),
          )
      if (!match) continue
      next[app.id] = {
        capturedAt: new Date().toISOString(),
        jobId: match.id,
        title: match.title,
        company: match.company,
        location: match.location,
        salary: match.salary,
        experience: match.experience,
        skills: match.skills || [],
        description: match.description || "",
        isBaseline: true,
      }
      changed = true
    }
    if (changed) {
      setAppSnapshots(next)
      writeAppJobSnapshots(user?.id, next)
    }
  }, [applicationsList, jobsList, appSnapshots, user?.id])
  const [statusFilter, setStatusFilter] = useState("All")
  const [search, setSearch] = useState("")
  const [detailApp, setDetailApp] = useState<CandidateApplication | null>(null)
  const [withdrawModalCompany, setWithdrawModalCompany] = useState<string | null>(null)
  const [withdrawTargetId, setWithdrawTargetId] = useState("")
  const [withdrawing, setWithdrawing] = useState(false)
  const [withdrawNotice, setWithdrawNotice] = useState("")
  // MC-142: completed applicant actions (local only)
  const completedActionsKey = `mc_app_completed_actions_${user?.id || "anon"}`
  const [completedActions, setCompletedActions] = useState<Record<string, CompletedActionRecord>>(() =>
    readLocalJson<Record<string, CompletedActionRecord>>(completedActionsKey, {}),
  )
  // MC-145: merge external applications with matching platform applications (local notes & merge map)
  const [externalApps, setExternalApps] = useState<ExternalApplication[]>([])
  const mergedExtKey = `mc_merged_ext_apps_${user?.id || "anon"}`
  const [mergedExt, setMergedExt] = useState<Record<string, MergedExternalRecord>>(() =>
    readLocalJson<Record<string, MergedExternalRecord>>(mergedExtKey, {}),
  )
  // MC-146: dated corrections for self-reported external statuses + reminder state restore (local only)
  const correctionsKey = `mc_ext_status_corrections_${user?.id || "anon"}`
  const [corrections, setCorrections] = useState<ExternalStatusCorrection[]>(() =>
    readLocalJson<ExternalStatusCorrection[]>(correctionsKey, []),
  )
  const extRemindersKey = `mc_ext_reminder_state_${user?.id || "anon"}`
  const [extReminders, setExtReminders] = useState<Record<string, string>>(() =>
    readLocalJson<Record<string, string>>(extRemindersKey, {}),
  )
  const [correctingExtId, setCorrectingExtId] = useState<string | null>(null)
  const [correctToStage, setCorrectToStage] = useState("Applied")
  const [correctReason, setCorrectReason] = useState("")
  const [editingNoteAppId, setEditingNoteAppId] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState("")
  // MC-149: compact personal application export modal state
  const [exportOpen, setExportOpen] = useState(false)
  const [exportCopied, setExportCopied] = useState(false)
  // MC-150: subscribe only to decision-required changes per application (local only)
  const decisionOnlyKey = `mc_app_decision_only_${user?.id || "anon"}`
  const [decisionOnlyMap, setDecisionOnlyMap] = useState<Record<string, boolean>>(() =>
    readLocalJson<Record<string, boolean>>(decisionOnlyKey, {}),
  )

  useEffect(() => {
    setCompletedActions(readLocalJson(completedActionsKey, {}))
    setMergedExt(readLocalJson(mergedExtKey, {}))
    setCorrections(readLocalJson(correctionsKey, []))
    setExtReminders(readLocalJson(extRemindersKey, {}))
    setDecisionOnlyMap(readLocalJson(decisionOnlyKey, {}))
  }, [completedActionsKey, mergedExtKey, correctionsKey, extRemindersKey, decisionOnlyKey])

  const toggleDecisionOnly = (appId: string) => {
    setDecisionOnlyMap((prev) => {
      const next = { ...prev, [appId]: !prev[appId] }
      writeLocalJson(decisionOnlyKey, next)
      return next
    })
  }

  // MC-149: group applications by company with each application appearing once and its dated interview rounds
  const groupedExportData = (() => {
    const byCompany = new Map<
      string,
      Array<{
        applicationId: string
        jobTitle: string
        stage: string
        appliedDate: string
        location: string
        rounds: Array<{ roundType: string; date: string; time: string; status: string }>
      }>
    >()
    for (const app of applicationsList) {
      const companyKey = app.company.trim() || "Unknown company"
      const matchedRounds = interviewEvents
        .filter((ev) => {
          if (ev.type !== "interview") return false
          if (ev.applicationId) return ev.applicationId === app.id
          return (
            ev.company.trim().toLowerCase() === app.company.trim().toLowerCase() &&
            ev.role.trim().toLowerCase() === app.jobTitle.trim().toLowerCase()
          )
        })
        .sort((a, b) => {
          const da = new Date(a.year, a.month, a.day).getTime()
          const db = new Date(b.year, b.month, b.day).getTime()
          return da - db
        })
        .map((ev) => ({
          roundType: ev.roundType || ev.title || "Interview",
          date: new Date(ev.year, ev.month, ev.day).toLocaleDateString("en-IN", {
            day: "2-digit",
            month: "short",
            year: "numeric",
          }),
          time: ev.timeLabel || ev.startTime || "",
          status: ev.status,
        }))
      const list = byCompany.get(companyKey) || []
      list.push({
        applicationId: app.id,
        jobTitle: app.jobTitle,
        stage: app.stage,
        appliedDate: app.appliedDate,
        location: app.location,
        rounds: matchedRounds,
      })
      byCompany.set(companyKey, list)
    }
    return Array.from(byCompany.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([company, apps]) => ({ company, apps }))
  })()

  const buildExportText = () => {
    const lines: string[] = [
      `Personal Application Summary (${new Date().toLocaleDateString("en-IN")})`,
      "Grouped by company and interview round",
      "",
    ]
    for (const group of groupedExportData) {
      lines.push(`## ${group.company}`)
      for (const app of group.apps) {
        lines.push(`- ${app.jobTitle} | Stage: ${app.stage} | Applied: ${app.appliedDate} | ${app.location}`)
        if (app.rounds.length === 0) {
          lines.push(`  • No interview rounds recorded`)
        } else {
          app.rounds.forEach((r, idx) => {
            lines.push(`  • Round ${idx + 1}: ${r.roundType} — ${r.date}${r.time ? ` ${r.time}` : ""} (${r.status})`)
          })
        }
      }
      lines.push("")
    }
    return lines.join("\n").trim()
  }

  const downloadExportFile = (format: "txt" | "json") => {
    const content =
      format === "json" ? JSON.stringify(groupedExportData, null, 2) : buildExportText()
    const blob = new Blob([content], {
      type: format === "json" ? "application/json;charset=utf-8" : "text/plain;charset=utf-8",
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `my-applications-summary.${format}`
    a.click()
    URL.revokeObjectURL(url)
  }

  useEffect(() => {
    let active = true
    if (!user?.id) return
    void candidateWorkspaceRequest<{ applications: ExternalApplication[] }>("external-applications")
      .then((data) => {
        if (active && Array.isArray(data.applications)) setExternalApps(data.applications)
      })
      .catch(() => {
        // fallback to legacy local list silently
        const legacy = readLocalJson<ExternalApplication[]>(`tn-ext-apps-v1-${user.id}`, [])
        if (active) setExternalApps(legacy)
      })
    return () => { active = false }
  }, [user?.id])

  const markActionCompleted = (appId: string, actionKey: string, label: string) => {
    const key = `${appId}:${actionKey}`
    setCompletedActions((prev) => {
      const next = { ...prev, [key]: { completedAt: new Date().toISOString(), label } }
      writeLocalJson(completedActionsKey, next)
      return next
    })
  }

  const undoActionCompleted = (appId: string, actionKey: string) => {
    const key = `${appId}:${actionKey}`
    setCompletedActions((prev) => {
      const next = { ...prev }
      delete next[key]
      writeLocalJson(completedActionsKey, next)
      return next
    })
  }

  // Match external records to platform applications by normalized company + role
  const matchExternalToPlatform = (ext: ExternalApplication): CandidateApplication | undefined => {
    const c = ext.company.trim().toLowerCase()
    const r = ext.role.trim().toLowerCase()
    return applicationsList.find(
      (app) =>
        app.company.trim().toLowerCase() === c &&
        (app.jobTitle.trim().toLowerCase() === r ||
          app.jobTitle.trim().toLowerCase().includes(r) ||
          r.includes(app.jobTitle.trim().toLowerCase())),
    )
  }

  const mergeExternalRecord = (ext: ExternalApplication, platformApp: CandidateApplication) => {
    const record: MergedExternalRecord = {
      externalId: ext.id,
      platformAppId: platformApp.id,
      externalCompany: ext.company,
      externalRole: ext.role,
      notes: ext.url ? `Merged from external URL: ${ext.url}` : `Merged from external record (${ext.stage})`,
      mergedAt: new Date().toISOString(),
    }
    setMergedExt((prev) => {
      const next = { ...prev, [platformApp.id]: record }
      writeLocalJson(mergedExtKey, next)
      return next
    })
    setWithdrawNotice(`Merged external record "${ext.role}" at ${ext.company} into your platform application timeline (local only).`)
  }

  const saveMergedNote = (platformAppId: string, notes: string) => {
    setMergedExt((prev) => {
      const existing = prev[platformAppId]
      if (!existing) return prev
      const next = { ...prev, [platformAppId]: { ...existing, notes } }
      writeLocalJson(mergedExtKey, next)
      return next
    })
    setEditingNoteAppId(null)
  }

  const submitExternalCorrection = async (ext: ExternalApplication) => {
    const prevStage = ext.stage
    const prevReminder = extReminders[ext.id] || "Active follow-up reminder"
    const entry: ExternalStatusCorrection = {
      id: crypto.randomUUID(),
      externalId: ext.id,
      fromStatus: prevStage,
      toStatus: correctToStage,
      reason: correctReason.trim() || "Self-reported status corrected",
      correctedAt: new Date().toISOString(),
      restoredReminder: prevReminder,
    }
    try {
      await candidateWorkspaceRequest(`external-applications/${encodeURIComponent(ext.id)}`, "PATCH", {
        stage: correctToStage,
      })
    } catch {
      // Keep local correction visible honestly even if offline
    }
    setExternalApps((prev) => prev.map((e) => (e.id === ext.id ? { ...e, stage: correctToStage } : e)))
    setCorrections((prev) => {
      const next = [entry, ...prev]
      writeLocalJson(correctionsKey, next)
      return next
    })
    setExtReminders((prev) => {
      const next = { ...prev, [ext.id]: prevReminder }
      writeLocalJson(extRemindersKey, next)
      return next
    })
    setCorrectingExtId(null)
    setCorrectReason("")
    setWithdrawNotice(`Corrected "${ext.role}" status from ${prevStage} to ${correctToStage} and restored reminder state (${prevReminder}).`)
  }

  const mergeCandidates = externalApps
    .filter((ext) => !Object.values(mergedExt).some((m) => m.externalId === ext.id))
    .map((ext) => ({ ext, match: matchExternalToPlatform(ext) }))
    .filter((item): item is { ext: ExternalApplication; match: CandidateApplication } => Boolean(item.match))
  const handledAppIdRef = useRef<string | null>(null)
  const TERMINAL_STAGES = ["Hired", "Joined", "Withdrawn", "Rejected"]
  const getActiveAppsForCompany = (company: string) =>
    applicationsList.filter(
      (app) =>
        app.company.trim().toLowerCase() === company.trim().toLowerCase() &&
        !TERMINAL_STAGES.includes(app.stage),
    )
  const companyWithdrawOptions = withdrawModalCompany
    ? getActiveAppsForCompany(withdrawModalCompany)
    : []
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("applicationId")
    if (id && handledAppIdRef.current !== id) {
      const match = applicationsList.find((app) => app.id === id)
      if (match) {
        handledAppIdRef.current = id
        setDetailApp(match)
      }
    }
  }, [applicationsList])
  const steps = [
    "Applied",
    "Under review",
    "Shortlisted",
    "Assessment",
    "Interview",
    "Offer",
    "Hired",
    "Joined",
  ]
  const filteredApps = applicationsList.filter((app) => {
    const matchStatus = statusFilter === "All" || app.stage === statusFilter
    const snap = appSnapshots[app.id] || (app.jobId ? appSnapshots[app.jobId] : undefined)
    // MC-144: keep withdrawn/closed applications searchable by original job title
    const matchQuery = matchesSearchQuery(search, [
      app.jobTitle,
      snap?.title || "",
      app.company,
      app.location,
      app.stage,
    ])
    return matchStatus && matchQuery
  })

  return (
    <>
      <Header
        eyebrow="Application tracker"
        title="My applications"
        text="Stay informed at every step of your job search."
        action={
          <div className="flex items-center gap-2">
            <Button variant="secondary" onClick={() => setExportOpen(true)}>
              <FileText className="h-3.5 w-3.5" /> Export summary
            </Button>
            <Badge tone="blue">{applicationsList.filter((app) => !["Hired", "Joined", "Rejected", "Withdrawn"].includes(app.stage)).length} active</Badge>
          </div>
        }
      />
      {/* MC-150: time-sensitive alerts summary honoring per-application decision-only subscriptions */}
      {(() => {
        const alertApps = applicationsList.filter((app) => {
          const pending = getPendingActionForStage(app)
          if (!pending) return false
          return !completedActions[`${app.id}:${pending.key}`]
        })
        if (alertApps.length === 0) return null
        return (
          <Card className="p-3.5 mb-4 border-amber-200 bg-amber-50/70 text-xs text-amber-900 space-y-1">
            <strong className="block">
              Time-sensitive decision alerts ({alertApps.length})
            </strong>
            <p className="text-amber-800">
              {alertApps.map((app) => {
                const pending = getPendingActionForStage(app)
                const modeLabel = decisionOnlyMap[app.id] ? " (decision-only)" : ""
                return `${app.jobTitle} at ${app.company}: ${pending?.label || "Action required"}${modeLabel}`
              }).join(" · ")}
            </p>
            <span className="block text-[11px] text-amber-700">
              Routine stage updates remain quietly in each timeline when decision-only alerts are enabled (local only).
            </span>
          </Card>
        )
      })()}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap gap-2">
          {["All", "Applied", "Under review", "Shortlisted", "Assessment", "Interview", "Offer", "Hired", "Joined", "Rejected", "Withdrawn"].map((st) => (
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
        {withdrawNotice && (
          <Card className="p-3.5 border-emerald-200 bg-emerald-50 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2">
            <span>{withdrawNotice}</span>
            <Button variant="ghost" onClick={() => setWithdrawNotice("")}>Dismiss</Button>
          </Card>
        )}
        {/* MC-145: Offer to merge matching external applications */}
        {mergeCandidates.map(({ ext, match }) => (
          <Card key={`merge-${ext.id}`} className="p-3.5 border-sky-200 bg-sky-50 text-xs text-sky-900 flex flex-wrap items-center justify-between gap-3">
            <div>
              <strong>Matching external record found</strong>
              <p className="text-sky-800">
                External entry <strong>{ext.role}</strong> ({ext.company}, status: {ext.stage}) matches your platform application. Merging keeps personal notes under one timeline (local only).
              </p>
            </div>
            <Button variant="secondary" onClick={() => mergeExternalRecord(ext, match)}>
              Merge into platform entry
            </Button>
          </Card>
        ))}
        {filteredApps.map((app) => {
          const stepIndex = steps.indexOf(app.stage)
          const snap = appSnapshots[app.id] || (app.jobId ? appSnapshots[app.jobId] : undefined)
          const renamedFrom =
            snap?.title && snap.title.trim().toLowerCase() !== app.jobTitle.trim().toLowerCase()
              ? snap.title
              : null
          const pending = getPendingActionForStage(app)
          const pendingCompleted = pending ? completedActions[`${app.id}:${pending.key}`] : undefined
          const merged = mergedExt[app.id]
          return (
            <Card key={app.id} className="application-card">
              <div className="application-head">
                <span className="company-logo">{app.companyInitials}</span>
                <div>
                  <h2>{app.jobTitle}</h2>
                  <p>
                    {app.company} · {app.location} · {app.salary}
                  </p>
                  {renamedFrom && (
                    <p className="text-[11px] text-[var(--muted)]">
                      Originally applied as: <strong>{renamedFrom}</strong>
                    </p>
                  )}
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
              {/* MC-142: pending applicant action & due date */}
              {pending && !pendingCompleted && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>Action waiting on you:</strong> {pending.label} · {pending.dueText}{" "}
                    <span className="text-amber-700">(local tracking)</span>
                  </span>
                  <Button
                    variant="secondary"
                    className="h-7 px-2 text-xs"
                    onClick={() => markActionCompleted(app.id, pending.key, pending.label)}
                  >
                    Mark completed
                  </Button>
                </div>
              )}
              {pending && pendingCompleted && (
                <div className="text-[11px] text-emerald-700 flex items-center justify-between gap-2 px-1">
                  <span>
                    Action completed ({formatShortDate(pendingCompleted.completedAt)}) — removed from active timeline.
                  </span>
                  <button
                    type="button"
                    className="underline cursor-pointer"
                    onClick={() => undoActionCompleted(app.id, pending.key)}
                  >
                    Undo
                  </button>
                </div>
              )}
              {merged && (
                <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-2 text-xs text-sky-900 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <strong>Merged external record · Personal notes (local only)</strong>
                    <button
                      type="button"
                      className="underline cursor-pointer text-[11px]"
                      onClick={() => {
                        setEditingNoteAppId(app.id)
                        setNoteDraft(merged.notes)
                      }}
                    >
                      Edit note
                    </button>
                  </div>
                  {editingNoteAppId === app.id ? (
                    <div className="flex gap-2">
                      <Input value={noteDraft} onChange={(e) => setNoteDraft(e.target.value)} />
                      <Button className="h-8 px-2 text-xs" onClick={() => saveMergedNote(app.id, noteDraft)}>
                        Save
                      </Button>
                    </div>
                  ) : (
                    <p className="text-sky-800">{merged.notes || "No personal notes yet."}</p>
                  )}
                </div>
              )}
              {stepIndex >= 0 && <div className="application-stepper">
                {steps.map((step, i) => (
                  <div className={i <= stepIndex ? "done" : ""} key={step}>
                    <span>{i < stepIndex ? <Check /> : i + 1}</span>
                    <small>{step}</small>
                  </div>
                ))}
              </div>}
              <div className="application-update">
                <Clock3 />
                <span>
                  <strong>{app.updatedText}</strong>
                  <small>
                    Applied: {app.appliedDate} · Last employer update: {app.updatedAgo || "No updates yet"} · Resume: {app.resumeUsed || "Not specified"}
                  </small>
                </span>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant={decisionOnlyMap[app.id] ? "secondary" : "ghost"}
                    className="h-7 px-2 text-[11px]"
                    onClick={() => toggleDecisionOnly(app.id)}
                  >
                    {decisionOnlyMap[app.id] ? "Decision-only alerts: On" : "All updates"}
                  </Button>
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
        {/* MC-146: External self-reported status correction log & reminder restore */}
        {externalApps.length > 0 && (
          <Card className="p-4 space-y-3 mt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-[var(--ink)]">
                External self-reported applications ({externalApps.length})
              </h3>
              <span className="text-[11px] text-[var(--muted)]">
                Corrections &amp; restored reminders are saved locally
              </span>
            </div>
            <div className="space-y-2">
              {externalApps.map((ext) => {
                const extCorrs = corrections.filter((c) => c.externalId === ext.id)
                const reminder = extReminders[ext.id] || "Active follow-up reminder"
                return (
                  <div key={ext.id} className="rounded-lg border border-[var(--border)] p-3 text-xs space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <strong className="text-[var(--ink)]">{ext.role}</strong> · {ext.company}
                        <span className="block text-[11px] text-[var(--muted)]">
                          Current status: <strong>{ext.stage}</strong> · Reminder: {reminder}
                        </span>
                      </div>
                      <Button
                        variant="secondary"
                        className="h-7 px-2 text-xs"
                        onClick={() => {
                          setCorrectingExtId(ext.id)
                          setCorrectToStage(ext.stage)
                          setCorrectReason("")
                        }}
                      >
                        Correct status
                      </Button>
                    </div>
                    {correctingExtId === ext.id && (
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-1">
                        <Select value={correctToStage} onChange={(e) => setCorrectToStage(e.target.value)}>
                          {["Applied", "Screening", "Interview", "Offer", "Rejected"].map((s) => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </Select>
                        <Input
                          placeholder="Reason for correction"
                          value={correctReason}
                          onChange={(e) => setCorrectReason(e.target.value)}
                          className="sm:col-span-2"
                        />
                        <div className="flex gap-1">
                          <Button className="h-8 px-2 text-xs" onClick={() => void submitExternalCorrection(ext)}>
                            Save
                          </Button>
                          <Button variant="ghost" className="h-8 px-2 text-xs" onClick={() => setCorrectingExtId(null)}>
                            Cancel
                          </Button>
                        </div>
                      </div>
                    )}
                    {extCorrs.length > 0 && (
                      <ul className="space-y-1 text-[11px] text-[var(--muted)] border-t border-[var(--border)] pt-2">
                        {extCorrs.map((c) => (
                          <li key={c.id}>
                            <strong>{formatShortDate(c.correctedAt)}:</strong> Corrected {c.fromStatus} → {c.toStatus} ({c.reason}) · Restored: {c.restoredReminder}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )
              })}
            </div>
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
                disabled={TERMINAL_STAGES.includes(detailApp.stage)}
                onClick={async () => {
                  const activeForCompany = getActiveAppsForCompany(detailApp.company)
                  if (activeForCompany.length > 1) {
                    setWithdrawTargetId("")
                    setWithdrawModalCompany(detailApp.company)
                    return
                  }
                  try {
                    const ok = await withdrawApplication(detailApp.id)
                    if (ok) {
                      setWithdrawNotice(`Withdrew "${detailApp.jobTitle}" at ${detailApp.company}.`)
                      setDetailApp(null)
                    }
                  } catch (err) {
                    console.warn("Failed to withdraw application:", err)
                  }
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
            <p><strong>Applied Date:</strong> {detailApp.appliedDate}</p>
            <p>
              <strong>Last Employer Update:</strong>{" "}
              {detailApp.stageChangedAt
                ? new Date(detailApp.stageChangedAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
                : detailApp.updatedAgo || "No updates yet"}
            </p>
            <p><strong>Resume Submitted:</strong> {detailApp.resumeUsed || "Not specified"}</p>
            {(() => {
              const snap =
                appSnapshots[detailApp.id] ||
                (detailApp.jobId ? appSnapshots[detailApp.jobId] : undefined)
              const liveJob = detailApp.jobId
                ? jobsList.find((j) => j.id === detailApp.jobId)
                : jobsList.find(
                    (j) =>
                      j.title.trim().toLowerCase() === detailApp.jobTitle.trim().toLowerCase() &&
                      j.company.trim().toLowerCase() === detailApp.company.trim().toLowerCase(),
                  )
              if (!snap) return null
              const snapSkills = snap.skills.join(", ")
              const liveSkills = (liveJob?.skills || []).join(", ")
              const descChanged = Boolean(
                liveJob && (liveJob.description || "").trim() !== (snap.description || "").trim(),
              )
              const metaChanged = Boolean(
                liveJob &&
                  (liveJob.salary !== snap.salary ||
                    liveJob.location !== snap.location ||
                    liveSkills !== snapSkills),
              )
              const hasChanges = descChanged || metaChanged
              return (
                <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <strong className="text-xs font-bold text-slate-900">
                      Job Description Snapshot (Read-only)
                    </strong>
                    <span className="text-[11px] text-slate-500">
                      {snap.isBaseline ? "Baseline saved " : "Captured "}
                      {formatShortDate(snap.capturedAt)}
                    </span>
                  </div>
                  {hasChanges && (
                    <Badge tone="amber">Listing updated since snapshot</Badge>
                  )}
                  <div className="grid grid-cols-1 gap-2">
                    <div className="rounded border border-slate-200 bg-white p-2.5 text-xs text-slate-700 space-y-1">
                      <span className="font-semibold text-slate-900 block">
                        Original Requirements
                      </span>
                      <p className="text-slate-600">
                        {snap.location} · {snap.salary}
                      </p>
                      {snap.skills.length > 0 && (
                        <p className="text-slate-600">Skills: {snapSkills}</p>
                      )}
                      {snap.description ? (
                        <p className="whitespace-pre-line text-slate-700 max-h-32 overflow-y-auto">
                          {snap.description}
                        </p>
                      ) : (
                        <p className="text-slate-400 italic">No description recorded.</p>
                      )}
                    </div>
                    {hasChanges && liveJob && (
                      <div className="rounded border border-amber-200 bg-amber-50/60 p-2.5 text-xs text-slate-700 space-y-1">
                        <span className="font-semibold text-amber-900 block">
                          Current Listing
                        </span>
                        <p className="text-slate-700">
                          {liveJob.location} · {liveJob.salary}
                        </p>
                        {liveSkills && (
                          <p className="text-slate-700">Skills: {liveSkills}</p>
                        )}
                        {liveJob.description && (
                          <p className="whitespace-pre-line text-slate-700 max-h-32 overflow-y-auto">
                            {liveJob.description}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )
            })()}
            <ApplicationHistory applicationId={detailApp.id} />
            <div className="space-y-1">
              <p className="text-[11px] text-[var(--muted)]">
                Check-in responses remain in <strong>Sent</strong> state until confirmed as <strong>Received by server</strong> below.
              </p>
              <ApplicationCheckIn applicationId={detailApp.id} mode="candidate" />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] px-3 py-2 text-xs">
              <label className="flex items-center gap-2 cursor-pointer text-[var(--ink)]">
                <input
                  type="checkbox"
                  checked={Boolean(decisionOnlyMap[detailApp.id])}
                  onChange={() => toggleDecisionOnly(detailApp.id)}
                />
                <span>
                  Subscribe only to changes requiring a decision on this application{" "}
                  <span className="text-[var(--muted)]">(local only)</span>
                </span>
              </label>
            </div>
            {detailApp.coverNote && (
              <div className="p-3 rounded-lg bg-gray-50 border border-gray-200">
                <strong className="block text-xs mb-1">Cover Note</strong>
                <p className="text-xs text-gray-700">{detailApp.coverNote}</p>
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(withdrawModalCompany)}
        onClose={() => {
          setWithdrawModalCompany(null)
          setWithdrawTargetId("")
        }}
        title={withdrawModalCompany ? `Choose job to withdraw · ${withdrawModalCompany}` : ""}
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setWithdrawModalCompany(null)
                setWithdrawTargetId("")
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={!withdrawTargetId || withdrawing}
              onClick={async () => {
                if (!withdrawTargetId) return
                const target = companyWithdrawOptions.find((a) => a.id === withdrawTargetId)
                setWithdrawing(true)
                try {
                  const ok = await withdrawApplication(withdrawTargetId)
                  if (ok) {
                    const remaining = companyWithdrawOptions.length - 1
                    setWithdrawNotice(
                      `Withdrew "${target?.jobTitle || "selected job"}" at ${withdrawModalCompany}. ${remaining} other ${remaining === 1 ? "application" : "applications"} and scheduled interviews remain active.`,
                    )
                    if (detailApp?.id === withdrawTargetId) setDetailApp(null)
                    setWithdrawModalCompany(null)
                    setWithdrawTargetId("")
                  }
                } catch (err) {
                  console.warn("Failed to withdraw application:", err)
                } finally {
                  setWithdrawing(false)
                }
              }}
            >
              {withdrawing ? "Withdrawing..." : "Confirm withdraw"}
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-sm">
          <p className="text-xs text-gray-600">
            You have <strong>{companyWithdrawOptions.length}</strong> active applications at{" "}
            <strong>{withdrawModalCompany}</strong>. Select the exact job you want to withdraw.
            Your other applications and scheduled interviews will remain intact.
          </p>
          <fieldset className="space-y-2">
            <legend className="sr-only">Select job application to withdraw</legend>
            {companyWithdrawOptions.map((app) => {
              const checked = withdrawTargetId === app.id
              return (
                <label
                  key={app.id}
                  className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition ${
                    checked
                      ? "border-red-500 bg-red-50/50"
                      : "border-gray-200 bg-white hover:border-gray-300"
                  }`}
                >
                  <input
                    type="radio"
                    name="withdraw-job-choice"
                    value={app.id}
                    checked={checked}
                    onChange={() => setWithdrawTargetId(app.id)}
                    className="mt-1 h-4 w-4 accent-red-600"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-sm text-gray-900">{app.jobTitle}</strong>
                      <Badge tone="blue">{app.stage}</Badge>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {app.location} · Applied {app.appliedDate}
                    </p>
                  </div>
                </label>
              )
            })}
          </fieldset>
        </div>
      </Modal>

      {/* MC-149: Compact personal application export grouped by company and interview round */}
      <Modal
        open={exportOpen}
        onClose={() => {
          setExportOpen(false)
          setExportCopied(false)
        }}
        title="Export application summary"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                void navigator.clipboard?.writeText(buildExportText()).then(() => setExportCopied(true))
              }}
            >
              <Copy className="h-3.5 w-3.5" /> {exportCopied ? "Copied" : "Copy text"}
            </Button>
            <Button variant="secondary" onClick={() => downloadExportFile("txt")}>
              Download .txt
            </Button>
            <Button onClick={() => downloadExportFile("json")}>
              Download .json
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          <p className="text-[var(--muted)]">
            Compact summary grouped by company. Each application appears once with its dated interview rounds.
          </p>
          {groupedExportData.length === 0 ? (
            <p className="text-[var(--muted)]">No applications to export yet.</p>
          ) : (
            <div className="space-y-3 max-h-96 overflow-y-auto pr-1">
              {groupedExportData.map((group) => (
                <div key={group.company} className="rounded-lg border border-[var(--border)] p-3 space-y-2">
                  <strong className="text-sm text-[var(--ink)] block">{group.company}</strong>
                  <div className="space-y-2">
                    {group.apps.map((app) => (
                      <div key={app.applicationId} className="space-y-0.5 pl-2 border-l-2 border-[var(--border)]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--ink)]">{app.jobTitle}</span>
                          <Badge tone="blue">{app.stage}</Badge>
                        </div>
                        <p className="text-[11px] text-[var(--muted)]">
                          Applied {app.appliedDate} · {app.location}
                        </p>
                        {app.rounds.length === 0 ? (
                          <p className="text-[11px] text-[var(--muted)] italic">No interview rounds recorded</p>
                        ) : (
                          <ul className="list-disc pl-4 text-[11px] text-[var(--ink)] space-y-0.5">
                            {app.rounds.map((r, idx) => (
                              <li key={`${app.applicationId}-r-${idx}`}>
                                <strong>Round {idx + 1}:</strong> {r.roundType} — {r.date}
                                {r.time ? ` · ${r.time}` : ""} ({r.status})
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Modal>
    </>
  )
}

export function CandidateProfileSelfPage() {
  const navigate = useNavigate()
  const { user, refreshMe } = useAuth()
  const { candidateProfile, updateCandidateProfile, resumeVersions, applicationsList } = useAppState("applications", "resumes", "profile")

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

  // Sync local draft when async candidateProfile finishes loading so saving one section
  // never overwrites server-stored skills, experience, summary, or certifications.
  useEffect(() => {
    if (!candidateProfile) return
    setDraft((prev) => ({
      ...prev,
      ...candidateProfile,
      fullName: candidateProfile.fullName || user?.fullName || prev.fullName || "Candidate",
      email: candidateProfile.email || user?.email || prev.email || "",
      city: candidateProfile.city || "",
      summary: candidateProfile.summary || "",
      headline: candidateProfile.headline || "",
      phone: candidateProfile.phone || "",
      noticePeriod: candidateProfile.noticePeriod || "",
      expectedCtc: candidateProfile.expectedCtc || "",
      skills: Array.isArray(candidateProfile.skills) ? candidateProfile.skills : [],
      experience: Array.isArray(candidateProfile.experience) ? candidateProfile.experience : [],
      certifications: Array.isArray(candidateProfile.certifications) ? candidateProfile.certifications : [],
    }))
  }, [candidateProfile, user?.fullName, user?.email])

  const extKey = `tn-profile-ext-${user?.id || "anon"}`
  const defaultExt = {
    availability: candidateProfile.noticePeriod || "1 Month",
    preferredLocation: "",
    preferredJobType: "",
    phoneVerified: false,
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

  useEffect(() => {
    let active = true
    const token = getToken()
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
    fetchWithTimeout("/api/candidates/me/extended-profile", { credentials: "include", headers })
      .then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as { extendedProfile?: Partial<typeof defaultExt> | null }
        if (active && data.extendedProfile) {
          const parsed = data.extendedProfile
          const merged: typeof defaultExt = {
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
          setExt(merged)
          try {
            localStorage.setItem(extKey, JSON.stringify(merged))
          } catch {
            // ignore
          }
        }
      })
      .catch((err) => {
        if (active) console.warn("[CandidatePages] load profile extensions failed", err)
      })
    return () => {
      active = false
    }
  }, [extKey])

  const saveExt = async (next: typeof ext): Promise<{ ok: boolean; error?: string }> => {
    const prev = ext
    setExt(next)
    try {
      localStorage.setItem(extKey, JSON.stringify(next))
    } catch {
      // ignore
    }
    const token = getToken()
    const { phoneVerified: _ignored, ...payload } = next
    try {
      const res = await fetchWithTimeout("/api/candidates/me/extended-profile", {
        method: "PUT",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string }
        const message = errBody.error || `Failed to save profile details (HTTP ${res.status})`
        setExt(prev)
        try {
          localStorage.setItem(extKey, JSON.stringify(prev))
        } catch {
          // ignore
        }
        return { ok: false, error: message }
      }
      return { ok: true }
    } catch {
      setExt(prev)
      try {
        localStorage.setItem(extKey, JSON.stringify(prev))
      } catch {
        // ignore
      }
      return { ok: false, error: "Network error while saving profile details." }
    }
  }

  // Hybrid Inline + Slide-Over UX state (preserved per-section drafts)
  const [inlineOpen, setInlineOpen] = useState<{
    basic?: boolean
    preferences?: boolean
    summary?: boolean
    exams?: boolean
    achievements?: boolean
  }>({})
  const [drawerSection, setDrawerSection] = useState<
    null | "education" | "employment" | "internships" | "projects" | "accomplishment"
  >(null)
  const [accCategory, setAccCategory] = useState("Certifications")

  const [basicDraft, setBasicDraft] = useState({
    fullName: draft.fullName,
    email: draft.email,
    city: draft.city,
    phone: draft.phone,
    headline: draft.headline,
    gender: ext.gender,
    dob: ext.dob,
  })
  const [prefsDraft, setPrefsDraft] = useState({
    preferredJobType: ext.preferredJobType,
    availability: ext.availability,
    preferredLocation: ext.preferredLocation,
  })
  const [summaryDraft, setSummaryDraft] = useState(draft.summary)
  useEffect(() => {
    if (!inlineOpen.basic) {
      setBasicDraft({
        fullName: draft.fullName,
        email: draft.email,
        city: draft.city,
        phone: draft.phone,
        headline: draft.headline,
        gender: ext.gender,
        dob: ext.dob,
      })
    }
  }, [inlineOpen.basic, draft.fullName, draft.email, draft.city, draft.phone, draft.headline, ext.gender, ext.dob])
  useEffect(() => {
    if (!inlineOpen.preferences) {
      setPrefsDraft({
        preferredJobType: ext.preferredJobType,
        availability: ext.availability,
        preferredLocation: ext.preferredLocation,
      })
    }
  }, [inlineOpen.preferences, ext.preferredJobType, ext.availability, ext.preferredLocation])
  useEffect(() => {
    if (!inlineOpen.summary) {
      setSummaryDraft(draft.summary)
    }
  }, [inlineOpen.summary, draft.summary])
  const [examDraft, setExamDraft] = useState({ name: "", score: "", year: "" })
  const [achievementDraft, setAchievementDraft] = useState("")

  const [eduDraft, setEduDraft] = useState({ level: "Graduation / Diploma", degree: "", institute: "", year: "" })
  const [empDraft, setEmpDraft] = useState({ role: "", company: "", period: "", impact: "" })
  const [internDraft, setInternDraft] = useState({ role: "", company: "", period: "", summary: "" })
  const [projectDraft, setProjectDraft] = useState({ title: "", role: "", summary: "" })
  const [accDraft, setAccDraft] = useState({ title: "", url: "" })

  const [skillInput, setSkillInput] = useState("")
  const [langNameInput, setLangNameInput] = useState("")
  const [langProfInput, setLangProfInput] = useState("Proficient")
  const [formErrors, setFormErrors] = useState<Record<string, string>>({})
  const [toast, setToast] = useState("")

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(""), 4500)
    return () => clearTimeout(timer)
  }, [toast])

  const clearError = (key: string) => {
    setFormErrors((prev) => {
      if (!prev[key]) return prev
      const next = { ...prev }
      delete next[key]
      return next
    })
  }

  const handleAddSkill = async () => {
    const raw = skillInput.trim()
    if (!raw) {
      setFormErrors((p) => ({ ...p, skill: "Enter at least one skill" }))
      return
    }
    const items = raw.split(",").map((s) => s.trim()).filter(Boolean)
    const existingLower = new Set(draft.skills.map((s) => s.toLowerCase()))
    const added = items.filter((s) => !existingLower.has(s.toLowerCase()))
    if (added.length === 0) {
      setFormErrors((p) => ({ ...p, skill: "Skill already added" }))
      return
    }
    const prevSkills = draft.skills
    const merged = Array.from(new Set([...draft.skills, ...added]))
    setDraft({ ...draft, skills: merged })
    const res = await updateCandidateProfile({ skills: merged }, { immediate: true })
    if (!res.ok) {
      setDraft((d) => ({ ...d, skills: prevSkills }))
      setFormErrors((p) => ({ ...p, skill: res.error || "Failed to save skills" }))
      setToast(res.error || "Failed to save skills")
      return
    }
    setSkillInput("")
    clearError("skill")
    setToast(`Added ${added.join(", ")}`)
  }

  const handleAddLanguage = async () => {
    const name = langNameInput.trim()
    if (!name) {
      setFormErrors((p) => ({ ...p, language: "Language name is required" }))
      return
    }
    if (ext.languages.some((l) => l.name.toLowerCase() === name.toLowerCase())) {
      setFormErrors((p) => ({ ...p, language: "Language already added" }))
      return
    }
    const res = await saveExt({ ...ext, languages: [...ext.languages, { name, proficiency: langProfInput.trim() || "Proficient" }] })
    if (!res.ok) {
      setFormErrors((p) => ({ ...p, language: res.error || "Failed to save language" }))
      setToast(res.error || "Failed to save language")
      return
    }
    setLangNameInput("")
    clearError("language")
    setToast(`Added language: ${name}`)
  }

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
    { id: "sec-preferences", label: "Preference", hasAdd: !ext.preferredJobType || !ext.preferredLocation, onAdd: () => { setInlineOpen((p) => ({ ...p, preferences: true })); scrollToSection("sec-preferences") } },
    { id: "sec-education", label: "Education", hasAdd: ext.education.length === 0, onAdd: () => setDrawerSection("education") },
    { id: "sec-skills", label: "Skills", hasAdd: draft.skills.length === 0, onAdd: () => scrollToSection("sec-skills") },
    { id: "sec-languages", label: "Languages", hasAdd: ext.languages.length === 0, onAdd: () => scrollToSection("sec-languages") },
    { id: "sec-internships", label: "Internships", hasAdd: ext.internships.length === 0, onAdd: () => setDrawerSection("internships") },
    { id: "sec-projects", label: "Projects", hasAdd: ext.projects.length === 0, onAdd: () => setDrawerSection("projects") },
    { id: "sec-summary", label: "Summary", hasAdd: !draft.summary.trim(), onAdd: () => { setInlineOpen((p) => ({ ...p, summary: true })); scrollToSection("sec-summary") } },
    { id: "sec-accomplishments", label: "Accomplishments", hasAdd: false, onAdd: () => scrollToSection("sec-accomplishments") },
    { id: "sec-exams", label: "Competitive exams", hasAdd: ext.competitiveExams.length === 0, onAdd: () => { setInlineOpen((p) => ({ ...p, exams: true })); scrollToSection("sec-exams") } },
    { id: "sec-employment", label: "Employment", hasAdd: draft.experience.length === 0, onAdd: () => setDrawerSection("employment") },
    { id: "sec-achievements", label: "Academic achievements", hasAdd: false, onAdd: () => { setInlineOpen((p) => ({ ...p, achievements: true })); scrollToSection("sec-achievements") } },
    { id: "sec-resume", label: "Resume", hasAdd: false, onAdd: () => navigate("/candidate/resume") },
  ]

  return (
    <div className="min-h-screen bg-[var(--canvas)] -mx-4 px-4 py-6">
      <div className="max-w-[1140px] mx-auto space-y-6">
        {/* 1. PROFILE HEADER CARD (Blended Ring + Checklist + Light Sky Blue + Dark Borders) */}
        <section className="bg-[var(--surface)] rounded-2xl border border-[var(--border)] shadow-[var(--shadow)] p-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            {/* Circular Progress Ring Avatar */}
            <div className="lg:col-span-2 flex flex-col items-center justify-center">
              <div className="relative">
                <div
                  className="home-avatar-ring w-[108px] h-[108px]"
                  style={{ "--p": completionPct } as CSSProperties}
                >
                  <span className="!w-[92px] !h-[92px] text-xl font-bold">{displayInitials}</span>
                </div>
                <span className="absolute -bottom-2 left-1/2 -translate-x-1/2 bg-[var(--surface)] border border-[var(--border)] rounded-full px-2.5 py-0.5 text-[11px] font-semibold text-[var(--primary)] tabular-nums">
                  {completionPct}%
                </span>
              </div>
            </div>

            {/* Center Identity & Metadata */}
            <div className="lg:col-span-6 space-y-2.5">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <h1 className="text-xl sm:text-2xl font-semibold text-[var(--ink)] tracking-tight">
                    {displayName}
                  </h1>
                  <p className="text-xs sm:text-sm font-medium text-[var(--muted)]">
                    {draft.headline || "Add a role headline"}
                    {ext.education[0]?.institute ? ` · ${ext.education[0].institute}` : ""}
                  </p>
                </div>
                <Button
                  variant="secondary"
                  className="h-8 px-3 text-xs shrink-0 border border-[var(--border)]"
                  onClick={() => setInlineOpen((p) => ({ ...p, basic: !p.basic }))}
                >
                  {inlineOpen.basic ? "Close" : "Edit details"}
                </Button>
              </div>

                {inlineOpen.basic ? (
                  <div className="pt-3 border-t border-[var(--border)] space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="block font-medium text-[var(--ink)]">
                        Full name
                        <Input
                          value={basicDraft.fullName}
                          onChange={(e) => {
                            setBasicDraft((p) => ({ ...p, fullName: e.target.value }))
                            clearError("basicFullName")
                          }}
                          className="mt-1"
                        />
                        {formErrors.basicFullName && (
                          <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.basicFullName}</span>
                        )}
                      </label>
                      <label className="block font-medium text-[var(--ink)]">
                        Email address
                        <Input
                          type="email"
                          value={basicDraft.email}
                          onChange={(e) => {
                            setBasicDraft((p) => ({ ...p, email: e.target.value }))
                            clearError("basicEmail")
                          }}
                          placeholder="you@example.com"
                          className="mt-1"
                        />
                        {formErrors.basicEmail && (
                          <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.basicEmail}</span>
                        )}
                      </label>
                      <label className="block font-medium text-[var(--ink)]">
                        Role headline
                        <Input
                          value={basicDraft.headline}
                          onChange={(e) => setBasicDraft((p) => ({ ...p, headline: e.target.value }))}
                          placeholder="e.g. Senior Frontend Engineer"
                          className="mt-1"
                        />
                      </label>
                      <label className="block font-medium text-[var(--ink)]">
                        City
                        <Input
                          value={basicDraft.city}
                          onChange={(e) => setBasicDraft((p) => ({ ...p, city: e.target.value }))}
                          placeholder="e.g. Bengaluru"
                          className="mt-1"
                        />
                      </label>
                      <label className="block font-medium text-[var(--ink)]">
                        Phone
                        <Input
                          value={basicDraft.phone}
                          onChange={(e) => setBasicDraft((p) => ({ ...p, phone: e.target.value }))}
                          placeholder="+91 ..."
                          className="mt-1"
                        />
                      </label>
                      <label className="block font-medium text-[var(--ink)]">
                        Gender
                        <Input
                          value={basicDraft.gender}
                          onChange={(e) => setBasicDraft((p) => ({ ...p, gender: e.target.value }))}
                          placeholder="Optional"
                          className="mt-1"
                        />
                      </label>
                      <label className="block font-medium text-[var(--ink)]">
                        Birthday
                        <Input
                          type="date"
                          value={basicDraft.dob}
                          onChange={(e) => setBasicDraft((p) => ({ ...p, dob: e.target.value }))}
                          className="mt-1"
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        className="h-8 text-xs px-3"
                        onClick={async () => {
                          try {
                            if (!basicDraft.fullName.trim()) {
                              setFormErrors((p) => ({ ...p, basicFullName: "Full name is required" }))
                              return
                            }
                            const cleanEmail = basicDraft.email.trim().toLowerCase()
                            if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
                              setFormErrors((p) => ({ ...p, basicEmail: "Enter a valid email address" }))
                              return
                            }
                            setFormErrors((p) => ({ ...p, basicFullName: "", basicEmail: "" }))
                            const partialBasic = {
                              fullName: basicDraft.fullName.trim(),
                              email: cleanEmail,
                              city: basicDraft.city.trim(),
                              phone: basicDraft.phone.trim(),
                              headline: basicDraft.headline.trim(),
                            }
                            const updated = {
                              ...draft,
                              ...partialBasic,
                              email: cleanEmail,
                            }
                            const res = await updateCandidateProfile(partialBasic, { immediate: true })
                            if (!res.ok) {
                              const msg = res.error || "Could not save basic details."
                              if (msg.toLowerCase().includes("email")) {
                                setFormErrors((p) => ({ ...p, basicEmail: msg }))
                              }
                              setToast(msg)
                              return
                            }
                            const extRes = await saveExt({ ...ext, gender: basicDraft.gender.trim(), dob: basicDraft.dob })
                            if (!extRes.ok) {
                              setToast(extRes.error || "Basic details saved, but gender/DOB failed to sync.")
                            }
                            setDraft(updated)
                            setInlineOpen((p) => ({ ...p, basic: false }))
                            await refreshMe()
                            if (extRes.ok) setToast("Basic details saved.")
                          } catch (err) {
                            console.warn("Failed to save basic details:", err)
                            setToast("Could not save basic details.")
                          }
                        }}
                      >
                        Save
                      </Button>
                      <Button
                        variant="secondary"
                        className="h-8 text-xs px-3"
                        onClick={() => {
                          setBasicDraft({
                            fullName: draft.fullName,
                            email: draft.email,
                            city: draft.city,
                            phone: draft.phone,
                            headline: draft.headline,
                            gender: ext.gender,
                            dob: ext.dob,
                          })
                          clearError("basicFullName")
                          clearError("basicEmail")
                          setInlineOpen((p) => ({ ...p, basic: false }))
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-y-2 gap-x-6 pt-3 border-t border-[var(--border)] text-xs text-[var(--muted)]">
                    <div className="flex items-center gap-2">
                      <MapPin size={15} strokeWidth={1.5} className="text-[var(--faint)] shrink-0" />
                      <span>{draft.city || "Location not set"}</span>
                    </div>
                    <div className="flex items-center gap-2 tabular-nums">
                      <span className="text-[var(--ink)]">{draft.phone || "No phone added"}</span>
                      {draft.phone && ext.phoneVerified && (
                        <CheckCircle2 size={14} strokeWidth={1.5} className="text-[var(--green)] shrink-0" />
                      )}
                    </div>
                    <div className="flex items-center gap-2 truncate">
                      <span className="truncate">{draft.email}</span>
                      <CheckCircle2 size={14} strokeWidth={1.5} className="text-[var(--green)] shrink-0" />
                    </div>
                    <div className="flex items-center gap-2">
                      <CalendarDays size={15} strokeWidth={1.5} className="text-[var(--faint)] shrink-0" />
                      <span>{ext.availability ? `Notice: ${ext.availability}` : "Availability not set"}</span>
                    </div>
                  </div>
                )}
            </div>

            {/* Right Actionable Checklist Card */}
            <div className="lg:col-span-4 bg-[var(--primary-soft)] rounded-xl border border-[var(--border)] p-4 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--ink)]">Next steps to stand out</span>
                <span className="text-[var(--primary)] font-semibold tabular-nums">
                  {missingCount} left
                </span>
              </div>
              <div className="space-y-2 text-xs">
                {[
                  { label: "Add career preferences", done: Boolean(ext.preferredJobType && ext.preferredLocation), action: () => { setInlineOpen((p) => ({ ...p, preferences: true })); scrollToSection("sec-preferences") } },
                  { label: "Add education details", done: ext.education.length > 0, action: () => setDrawerSection("education") },
                  { label: "Add employment history", done: draft.experience.length > 0, action: () => setDrawerSection("employment") },
                  { label: "Upload latest resume", done: resumeVersions.length > 0, action: () => navigate("/candidate/resume") },
                ]
                  .filter((item) => !item.done)
                  .slice(0, 3)
                  .map((row) => (
                    <button
                      key={row.label}
                      type="button"
                      onClick={row.action}
                      className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-[var(--ink)] hover:border-[var(--primary)] text-left cursor-pointer transition-colors"
                    >
                      <span className="font-medium">{row.label}</span>
                      <ArrowRight size={13} className="text-[var(--primary)] shrink-0" />
                    </button>
                  ))}
                {missingCount === 0 && (
                  <div className="text-xs text-[var(--muted)]">
                    All core sections are complete and visible to hiring teams.
                  </div>
                )}
              </div>
              <Button
                className="w-full h-9 text-xs"
                onClick={() => navigate("/candidate/resume")}
              >
                <FileText size={14} strokeWidth={1.5} /> Manage resume
              </Button>
            </div>
          </div>
        </section>

        {/* 2. TABS */}
        <div className="flex items-center gap-6 border-b border-[var(--border)]">
          <button
            type="button"
            onClick={() => setProfileTab("view")}
            className={`pb-3 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
              profileTab === "view"
                ? "border-[var(--primary)] text-[var(--ink)]"
                : "border-transparent text-[var(--faint)] hover:text-[var(--ink)]"
            }`}
          >
            Career record
          </button>
          <button
            type="button"
            onClick={() => setProfileTab("insights")}
            className={`pb-3 text-sm font-medium border-b-2 transition-colors cursor-pointer ${
              profileTab === "insights"
                ? "border-[var(--primary)] text-[var(--ink)]"
                : "border-transparent text-[var(--faint)] hover:text-[var(--ink)]"
            }`}
          >
            Activity
          </button>
        </div>

        {profileTab === "insights" ? (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-5">
              <div className="text-xs font-medium text-[var(--faint)]">Profile readiness</div>
              <div className="text-2xl font-semibold text-[var(--ink)] mt-2 tabular-nums">{completionPct}%</div>
            </div>
            <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-5">
              <div className="text-xs font-medium text-[var(--faint)]">Active applications</div>
              <div className="text-2xl font-semibold text-[var(--primary)] mt-2 tabular-nums">{applicationsList.length}</div>
            </div>
            <div className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-5">
              <div className="text-xs font-medium text-[var(--faint)]">Resume versions</div>
              <div className="text-2xl font-semibold text-[var(--ink)] mt-2 tabular-nums">{resumeVersions.length}</div>
            </div>
          </div>
        ) : (
          /* 3. TWO-COLUMN CAREER RECORD */
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Section Index */}
            <aside className="lg:col-span-3 lg:sticky lg:top-20">
              <nav className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-4 space-y-2">
                <h2 className="text-xs font-medium text-[var(--faint)] px-2 pb-1">Sections</h2>
                <ul className="space-y-0.5 text-xs">
                  {quickLinks.map((item) => (
                    <li key={item.id} className="flex items-center justify-between gap-2 h-8 px-2 rounded-lg hover:bg-[var(--surface-2)] transition-colors">
                      <button
                        type="button"
                        onClick={() => scrollToSection(item.id)}
                        className="flex items-center gap-2 text-[var(--muted)] hover:text-[var(--ink)] font-medium text-left cursor-pointer truncate"
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            item.hasAdd ? "bg-[var(--border-strong)]" : "bg-[var(--primary)]"
                          }`}
                        />
                        <span className="truncate">{item.label}</span>
                      </button>
                      {item.hasAdd && (
                        <button
                          type="button"
                          onClick={item.onAdd}
                          className="text-[var(--primary)] font-medium hover:underline cursor-pointer shrink-0"
                        >
                          Add
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </nav>
            </aside>

            {/* Right Section Cards */}
            <div className="lg:col-span-9 space-y-4">
              {/* Career preferences (Inline Expandable) */}
              <div id="sec-preferences" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--ink)]">Career preferences</h3>
                  {!inlineOpen.preferences && (
                    <button
                      type="button"
                      onClick={() => setInlineOpen((p) => ({ ...p, preferences: true }))}
                      className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer"
                    >
                      Edit
                    </button>
                  )}
                </div>
                {inlineOpen.preferences ? (
                  <div className="space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <label className="block font-medium text-[var(--ink)]">
                        Preferred job type
                        <Input
                          value={prefsDraft.preferredJobType}
                          onChange={(e) => setPrefsDraft((p) => ({ ...p, preferredJobType: e.target.value }))}
                          placeholder="e.g. Full-time"
                          className="mt-1"
                        />
                      </label>
                      <label className="block font-medium text-[var(--ink)]">
                        Availability
                        <Input
                          value={prefsDraft.availability}
                          onChange={(e) => setPrefsDraft((p) => ({ ...p, availability: e.target.value }))}
                          placeholder="e.g. Immediate / 30 days"
                          className="mt-1"
                        />
                      </label>
                      <label className="block font-medium text-[var(--ink)]">
                        Preferred location
                        <Input
                          value={prefsDraft.preferredLocation}
                          onChange={(e) => setPrefsDraft((p) => ({ ...p, preferredLocation: e.target.value }))}
                          placeholder="e.g. Bengaluru, Remote"
                          className="mt-1"
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        className="h-8 text-xs px-3"
                        onClick={async () => {
                          try {
                            const res = await saveExt({
                              ...ext,
                              preferredJobType: prefsDraft.preferredJobType.trim(),
                              availability: prefsDraft.availability.trim(),
                              preferredLocation: prefsDraft.preferredLocation.trim(),
                            })
                            if (!res.ok) {
                              setToast(res.error || "Failed to save career preferences.")
                              return
                            }
                            setInlineOpen((p) => ({ ...p, preferences: false }))
                            setToast("Career preferences saved.")
                          } catch (err) {
                            console.warn("Failed to save career preferences:", err)
                            setToast("Failed to save career preferences.")
                          }
                        }}
                      >
                        Save
                      </Button>
                      <Button
                        variant="secondary"
                        className="h-8 text-xs px-3"
                        onClick={() => {
                          setPrefsDraft({
                            preferredJobType: ext.preferredJobType,
                            availability: ext.availability,
                            preferredLocation: ext.preferredLocation,
                          })
                          setInlineOpen((p) => ({ ...p, preferences: false }))
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                    <div>
                      <div className="text-[var(--faint)]">Preferred job type</div>
                      {ext.preferredJobType ? (
                        <div className="font-medium text-[var(--ink)] mt-1">{ext.preferredJobType}</div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setInlineOpen((p) => ({ ...p, preferences: true }))}
                          className="text-[var(--primary)] font-medium hover:underline mt-1 cursor-pointer"
                        >
                          Add job type
                        </button>
                      )}
                    </div>
                    <div>
                      <div className="text-[var(--faint)]">Availability</div>
                      <div className="font-medium text-[var(--ink)] mt-1">{ext.availability || "Not set"}</div>
                    </div>
                    <div>
                      <div className="text-[var(--faint)]">Preferred location</div>
                      {ext.preferredLocation ? (
                        <div className="font-medium text-[var(--ink)] mt-1">{ext.preferredLocation}</div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setInlineOpen((p) => ({ ...p, preferences: true }))}
                          className="text-[var(--primary)] font-medium hover:underline mt-1 cursor-pointer"
                        >
                          Add location
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Education (Slide-Over Drawer) */}
              <div id="sec-education" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--ink)]">Education</h3>
                  <button
                    type="button"
                    onClick={() => setDrawerSection("education")}
                    className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {ext.education.length === 0 ? (
                  <p className="text-xs text-[var(--faint)]">Add your degree, college, and passing year.</p>
                ) : (
                  <div className="space-y-3 text-xs border-l-2 border-[var(--primary)] pl-4 ml-1">
                    {ext.education.map((ed, idx) => (
                      <div key={`${ed.degree}-${ed.institute}-${ed.year}`} className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] flex items-start justify-between gap-3">
                        <div>
                          <div className="font-semibold text-[var(--ink)]">{ed.degree}{ed.institute ? ` · ${ed.institute}` : ""}</div>
                          <div className="text-[var(--faint)] mt-0.5 tabular-nums">{ed.level}{ed.year ? ` · ${ed.year}` : ""}</div>
                        </div>
                        <button
                          type="button"
                          aria-label="Remove education"
                          onClick={async () => {
                            try {
                              const res = await saveExt({ ...ext, education: ext.education.filter((_, i) => i !== idx) })
                              if (!res.ok) setToast(res.error || "Failed to remove education.")
                            } catch (err) {
                              console.warn("Failed to remove education:", err)
                              setToast("Failed to remove education.")
                            }
                          }}
                          className="text-[var(--faint)] hover:text-[var(--red)] cursor-pointer shrink-0"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Skills (Instant Enter-to-Add) */}
              <div id="sec-skills" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-3">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <h3 className="text-base font-semibold text-[var(--ink)]">Skills</h3>
                  <span className="text-[11px] text-[var(--faint)]">Type a skill and press Enter</span>
                </div>
                <div className="flex gap-2">
                  <Input
                    value={skillInput}
                    onChange={(e) => {
                      setSkillInput(e.target.value)
                      clearError("skill")
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        handleAddSkill()
                      }
                    }}
                    placeholder="Add skill (e.g. TypeScript, React, SQL) and press Enter"
                    className="text-xs"
                  />
                  <Button variant="secondary" className="h-9 text-xs px-3 shrink-0" onClick={handleAddSkill}>
                    Add
                  </Button>
                </div>
                {formErrors.skill && (
                  <div className="text-[11px] text-[var(--red)]">{formErrors.skill}</div>
                )}
                {draft.skills.length === 0 ? (
                  <p className="text-xs text-[var(--faint)]">No skills added yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {draft.skills.map((sk) => (
                      <span
                        key={sk}
                        className="px-2.5 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--ink)] text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        {sk}
                        <button
                          type="button"
                          className="text-[var(--faint)] hover:text-[var(--red)] cursor-pointer"
                          onClick={async () => {
                            const prevSkills = draft.skills
                            const updated = draft.skills.filter((s) => s !== sk)
                            setDraft({ ...draft, skills: updated })
                            try {
                              const res = await updateCandidateProfile({ skills: updated }, { immediate: true })
                              if (!res.ok) {
                                setDraft((d) => ({ ...d, skills: prevSkills }))
                                setToast(res.error || "Failed to remove skill.")
                              }
                            } catch (err) {
                              console.warn("Failed to remove skill:", err)
                              setDraft((d) => ({ ...d, skills: prevSkills }))
                              setToast("Failed to remove skill.")
                            }
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Languages (Instant Enter-to-Add) */}
              <div id="sec-languages" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--ink)]">Languages</h3>
                  <span className="text-[11px] text-[var(--faint)]">Press Enter to add</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <div className="sm:col-span-6">
                    <Input
                      value={langNameInput}
                      onChange={(e) => {
                        setLangNameInput(e.target.value)
                        clearError("language")
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault()
                          handleAddLanguage()
                        }
                      }}
                      placeholder="Language (e.g. English)"
                      className="text-xs"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <Select
                      value={langProfInput}
                      onChange={(e) => setLangProfInput(e.target.value)}
                      className="text-xs h-9"
                    >
                      <option value="Native">Native</option>
                      <option value="Proficient">Proficient</option>
                      <option value="Conversational">Conversational</option>
                    </Select>
                  </div>
                  <div className="sm:col-span-2">
                    <Button variant="secondary" className="w-full h-9 text-xs" onClick={handleAddLanguage}>
                      Add
                    </Button>
                  </div>
                </div>
                {formErrors.language && (
                  <div className="text-[11px] text-[var(--red)]">{formErrors.language}</div>
                )}
                {ext.languages.length === 0 ? (
                  <p className="text-xs text-[var(--faint)]">Add languages you speak, read, or write.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {ext.languages.map((l, idx) => (
                      <span key={`${l.name}-${l.proficiency}`} className="px-2.5 py-1 rounded-md bg-[var(--surface-2)] border border-[var(--border)] text-[var(--ink)] text-xs font-medium inline-flex items-center gap-1.5">
                        {l.name} ({l.proficiency})
                        <button
                          type="button"
                          className="text-[var(--faint)] hover:text-[var(--red)] cursor-pointer"
                          onClick={async () => {
                            try {
                              const res = await saveExt({ ...ext, languages: ext.languages.filter((_, i) => i !== idx) })
                              if (!res.ok) setToast(res.error || "Failed to remove language.")
                            } catch (err) {
                              console.warn("Failed to remove language:", err)
                              setToast("Failed to remove language.")
                            }
                          }}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {/* Internships (Slide-Over Drawer) */}
              <div id="sec-internships" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--ink)]">Internships</h3>
                  <button
                    type="button"
                    onClick={() => setDrawerSection("internships")}
                    className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {ext.internships.length === 0 ? (
                  <p className="text-xs text-[var(--faint)]">Add past internships, responsibilities, and outcomes.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {ext.internships.map((it) => (
                      <div key={`${it.role}-${it.company}-${it.period}`} className="p-3 rounded-lg bg-[var(--surface-2)]">
                        <div className="font-medium text-[var(--ink)]">{it.role} · {it.company}</div>
                        <div className="text-[var(--faint)] tabular-nums">{it.period}</div>
                        {it.summary && <p className="text-[var(--muted)] mt-1">{it.summary}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Projects (Slide-Over Drawer) */}
              <div id="sec-projects" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--ink)]">Projects</h3>
                  <button
                    type="button"
                    onClick={() => setDrawerSection("projects")}
                    className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {ext.projects.length === 0 ? (
                  <p className="text-xs text-[var(--faint)]">Add notable projects and what you built.</p>
                ) : (
                  <div className="space-y-2 text-xs">
                    {ext.projects.map((p) => (
                      <div key={`${p.title}-${p.role}`} className="p-3 rounded-lg bg-[var(--surface-2)]">
                        <div className="font-medium text-[var(--ink)]">{p.title} · {p.role}</div>
                        {p.summary && <p className="text-[var(--muted)] mt-1">{p.summary}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Summary (Inline Expandable) */}
              <div id="sec-summary" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--ink)]">Summary</h3>
                  {!inlineOpen.summary && (
                    <button
                      type="button"
                      onClick={() => setInlineOpen((p) => ({ ...p, summary: true }))}
                      className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer"
                    >
                      {draft.summary ? "Edit" : "Add"}
                    </button>
                  )}
                </div>
                {inlineOpen.summary ? (
                  <div className="space-y-3 text-xs">
                    <textarea
                      aria-label="Profile summary"
                      value={summaryDraft}
                      onChange={(e) => {
                        setSummaryDraft(e.target.value)
                        clearError("summary")
                      }}
                      placeholder="Summarize your experience, core strengths, and target roles..."
                      className="w-full p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--ink)] h-28 outline-none focus:border-[var(--primary)]"
                    />
                    {formErrors.summary && (
                      <div className="text-[11px] text-[var(--red)]">{formErrors.summary}</div>
                    )}
                    <div className="flex items-center gap-2">
                      <Button
                        className="h-8 text-xs px-3"
                        onClick={async () => {
                          const trimmed = summaryDraft.trim()
                          if (trimmed.length > 0 && trimmed.length < 20) {
                            setFormErrors((p) => ({ ...p, summary: "Summary should be at least 20 characters" }))
                            return
                          }
                          try {
                            const res = await updateCandidateProfile({ summary: trimmed }, { immediate: true })
                            if (!res.ok) {
                              setFormErrors((p) => ({ ...p, summary: res.error || "Failed to save summary" }))
                              setToast(res.error || "Failed to save summary")
                              return
                            }
                            setDraft({ ...draft, summary: trimmed })
                            setInlineOpen((p) => ({ ...p, summary: false }))
                            setToast("Summary saved.")
                          } catch (err) {
                            console.warn("Failed to save summary:", err)
                            setToast("Failed to save summary")
                          }
                        }}
                      >
                        Save
                      </Button>
                      <Button
                        variant="secondary"
                        className="h-8 text-xs px-3"
                        onClick={() => {
                          setSummaryDraft(draft.summary)
                          clearError("summary")
                          setInlineOpen((p) => ({ ...p, summary: false }))
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--muted)] leading-relaxed">
                    {draft.summary || "Summarize your experience, focus areas, and the roles you are targeting."}
                  </p>
                )}
              </div>

              {/* Accomplishments (Slide-Over Drawer) */}
              <div id="sec-accomplishments" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-3">
                <h3 className="text-base font-semibold text-[var(--ink)]">Accomplishments</h3>
                {ext.accomplishments.length > 0 && (
                  <div className="space-y-1.5 text-xs">
                    {ext.accomplishments.map((acc) => (
                      <div key={`${acc.type}-${acc.title}`} className="p-2.5 rounded-lg bg-[var(--surface-2)] flex justify-between">
                        <span><strong>{acc.type}:</strong> {acc.title}</span>
                        {acc.url && <span className="text-[var(--primary)] truncate max-w-[200px]">{acc.url}</span>}
                      </div>
                    ))}
                  </div>
                )}
                <div className="divide-y divide-[var(--border)] text-xs">
                  {[
                    { type: "Certifications", desc: "Verified credentials and course completions" },
                    { type: "Awards", desc: "Recognitions, hackathons, or team awards" },
                    { type: "Club & committees", desc: "Leadership roles in communities or clubs" },
                  ].map((row) => (
                    <div key={row.type} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <div className="font-medium text-[var(--ink)]">{row.type}</div>
                        <div className="text-[var(--faint)] mt-0.5">{row.desc}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setAccCategory(row.type)
                          setDrawerSection("accomplishment")
                        }}
                        className="text-[var(--primary)] font-medium hover:underline shrink-0 cursor-pointer"
                      >
                        Add
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Competitive exams (Inline Expandable) */}
              <div id="sec-exams" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--ink)]">Competitive exams</h3>
                  {!inlineOpen.exams && (
                    <button
                      type="button"
                      onClick={() => setInlineOpen((p) => ({ ...p, exams: true }))}
                      className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer"
                    >
                      Add
                    </button>
                  )}
                </div>
                {inlineOpen.exams && (
                  <div className="p-3 rounded-lg bg-[var(--surface-2)] space-y-3 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <label className="block font-medium text-[var(--ink)]">
                        Exam name
                        <Input
                          value={examDraft.name}
                          onChange={(e) => {
                            setExamDraft((p) => ({ ...p, name: e.target.value }))
                            clearError("examName")
                          }}
                          placeholder="e.g. GATE / GRE"
                          className="mt-1"
                        />
                        {formErrors.examName && (
                          <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.examName}</span>
                        )}
                      </label>
                      <label className="block font-medium text-[var(--ink)]">
                        Score / percentile
                        <Input
                          value={examDraft.score}
                          onChange={(e) => setExamDraft((p) => ({ ...p, score: e.target.value }))}
                          placeholder="e.g. 98.4%"
                          className="mt-1"
                        />
                      </label>
                      <label className="block font-medium text-[var(--ink)]">
                        Year
                        <Input
                          value={examDraft.year}
                          onChange={(e) => setExamDraft((p) => ({ ...p, year: e.target.value }))}
                          placeholder="e.g. 2025"
                          className="mt-1"
                        />
                      </label>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button
                        className="h-8 text-xs px-3"
                        onClick={async () => {
                          if (!examDraft.name.trim()) {
                            setFormErrors((p) => ({ ...p, examName: "Exam name is required" }))
                            return
                          }
                          try {
                            const res = await saveExt({
                              ...ext,
                              competitiveExams: [
                                ...ext.competitiveExams,
                                { name: examDraft.name.trim(), score: examDraft.score.trim(), year: examDraft.year.trim() },
                              ],
                            })
                            if (!res.ok) {
                              setToast(res.error || "Failed to save exam score.")
                              return
                            }
                            setExamDraft({ name: "", score: "", year: "" })
                            setInlineOpen((p) => ({ ...p, exams: false }))
                            setToast("Exam score added.")
                          } catch (err) {
                            console.warn("Failed to save exam score:", err)
                            setToast("Failed to save exam score.")
                          }
                        }}
                      >
                        Save
                      </Button>
                      <Button
                        variant="secondary"
                        className="h-8 text-xs px-3"
                        onClick={() => {
                          setExamDraft({ name: "", score: "", year: "" })
                          clearError("examName")
                          setInlineOpen((p) => ({ ...p, exams: false }))
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
                {ext.competitiveExams.length === 0 ? (
                  <p className="text-xs text-[var(--faint)]">Add GATE, CAT, GRE, or other exam scores.</p>
                ) : (
                  <div className="space-y-1.5 text-xs tabular-nums">
                    {ext.competitiveExams.map((ex) => (
                      <div key={`${ex.name}-${ex.year}-${ex.score}`} className="font-medium text-[var(--ink)]">
                        {ex.name}{ex.score ? ` · Score: ${ex.score}` : ""}{ex.year ? ` (${ex.year})` : ""}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Employment (Slide-Over Drawer) */}
              <div id="sec-employment" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--ink)]">Employment</h3>
                  <button
                    type="button"
                    onClick={() => setDrawerSection("employment")}
                    className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer"
                  >
                    Add
                  </button>
                </div>
                {draft.experience.length === 0 ? (
                  <p className="text-xs text-[var(--faint)]">Add your roles, employers, and key impact.</p>
                ) : (
                  <div className="space-y-3 text-xs border-l-2 border-[var(--primary)] pl-4 ml-1">
                    {draft.experience.map((exp, idx) => (
                      <div key={`${exp.role}-${exp.company}-${exp.period}`} className="p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] flex items-start justify-between gap-3">
                        <div>
                          <div className="font-semibold text-[var(--ink)]">{exp.role}{exp.company ? ` · ${exp.company}` : ""}</div>
                          <div className="text-[var(--faint)] tabular-nums mt-0.5">{exp.period}</div>
                          {exp.impact && <p className="text-[var(--muted)] mt-1.5 leading-relaxed">{exp.impact}</p>}
                        </div>
                        <button
                          type="button"
                          aria-label="Remove employment"
                          onClick={async () => {
                            const prevExp = draft.experience
                            const nextExp = draft.experience.filter((_, i) => i !== idx)
                            setDraft({ ...draft, experience: nextExp })
                            try {
                              const res = await updateCandidateProfile({ experience: nextExp }, { immediate: true })
                              if (!res.ok) {
                                setDraft((d) => ({ ...d, experience: prevExp }))
                                setToast(res.error || "Failed to remove employment.")
                              }
                            } catch (err) {
                              console.warn("Failed to remove employment:", err)
                              setDraft((d) => ({ ...d, experience: prevExp }))
                              setToast("Failed to remove employment.")
                            }
                          }}
                          className="text-[var(--faint)] hover:text-[var(--red)] cursor-pointer shrink-0"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Academic achievements (Inline Expandable) */}
              <div id="sec-achievements" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-base font-semibold text-[var(--ink)]">Academic achievements</h3>
                  {!inlineOpen.achievements && (
                    <button
                      type="button"
                      onClick={() => setInlineOpen((p) => ({ ...p, achievements: true }))}
                      className="text-xs font-medium text-[var(--primary)] hover:underline cursor-pointer"
                    >
                      Add
                    </button>
                  )}
                </div>
                {inlineOpen.achievements && (
                  <div className="p-3 rounded-lg bg-[var(--surface-2)] space-y-2 text-xs">
                    <Input
                      value={achievementDraft}
                      onChange={(e) => {
                        setAchievementDraft(e.target.value)
                        clearError("achievement")
                      }}
                      placeholder="e.g. Dean's List 2025"
                    />
                    {formErrors.achievement && (
                      <div className="text-[11px] text-[var(--red)]">{formErrors.achievement}</div>
                    )}
                    <div className="flex items-center gap-2">
                      <Button
                        className="h-8 text-xs px-3"
                        onClick={async () => {
                          if (!achievementDraft.trim()) {
                            setFormErrors((p) => ({ ...p, achievement: "Achievement text is required" }))
                            return
                          }
                          try {
                            const res = await saveExt({ ...ext, academicAchievements: [...ext.academicAchievements, achievementDraft.trim()] })
                            if (!res.ok) {
                              setToast(res.error || "Failed to save achievement.")
                              return
                            }
                            setAchievementDraft("")
                            setInlineOpen((p) => ({ ...p, achievements: false }))
                            setToast("Academic achievement added.")
                          } catch (err) {
                            console.warn("Failed to save achievement:", err)
                            setToast("Failed to save achievement.")
                          }
                        }}
                      >
                        Save
                      </Button>
                      <Button
                        variant="secondary"
                        className="h-8 text-xs px-3"
                        onClick={() => {
                          setAchievementDraft("")
                          clearError("achievement")
                          setInlineOpen((p) => ({ ...p, achievements: false }))
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                )}
                {ext.academicAchievements.length === 0 ? (
                  <p className="text-xs text-[var(--faint)]">Add academic honors or scholarships.</p>
                ) : (
                  <ul className="list-disc list-inside text-xs text-[var(--ink)] space-y-1">
                    {ext.academicAchievements.map((a) => (
                      <li key={a}>{a}</li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Resume */}
              <div id="sec-resume" className="bg-[var(--surface)] rounded-xl border border-[var(--border)] p-6 space-y-4">
                <div>
                  <h3 className="text-base font-semibold text-[var(--ink)]">Resume</h3>
                  <p className="text-xs text-[var(--faint)] mt-1">
                    Uploaded resumes are indexed for open recruiter search across verified hiring teams.
                  </p>
                </div>

                {resumeVersions.map((rv) => (
                  <div key={rv.id} className="flex items-center justify-between gap-4 p-3 rounded-lg bg-[var(--surface-2)]">
                    <div className="text-xs">
                      <div className="font-medium text-[var(--ink)]">{rv.fileName}</div>
                      <div className="text-[var(--faint)] mt-0.5 tabular-nums">Updated {rv.lastUpdated}</div>
                    </div>
                    <Button
                      variant="secondary"
                      className="h-8 text-xs px-3"
                      onClick={() => navigate("/candidate/resume")}
                    >
                      <FileText size={14} strokeWidth={1.5} /> Open vault
                    </Button>
                  </div>
                ))}

                <div className="border border-dashed border-[var(--border-strong)] rounded-xl p-6 text-center space-y-2">
                  <Button
                    variant="secondary"
                    className="h-9 px-4 text-xs"
                    onClick={() => navigate("/candidate/resume")}
                  >
                    {resumeVersions.length > 0 ? "Update resume" : "Upload resume"}
                  </Button>
                  <div className="text-[11px] text-[var(--faint)]">
                    Supported formats: PDF, DOC, DOCX (max 5 MB)
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* RIGHT-SIDE SLIDE-OVER DRAWER FOR LONG FORMS */}
      {drawerSection && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div
            role="button"
            tabIndex={0}
            aria-label="Close drawer"
            className="fixed inset-0 bg-black/25 transition-opacity"
            onClick={() => setDrawerSection(null)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault()
                setDrawerSection(null)
              }
            }}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Edit profile section"
            tabIndex={-1}
            onKeyDown={(e) => {
              if (e.key === "Escape") setDrawerSection(null)
            }}
            className="relative z-10 w-full max-w-[440px] h-full bg-[var(--surface)] border-l border-[var(--border)] shadow-xl flex flex-col"
          >
            <header className="px-6 py-4 border-b border-[var(--border)] flex items-center justify-between">
              <h2 className="text-base font-semibold text-[var(--ink)]">
                {drawerSection === "education"
                  ? "Add education"
                  : drawerSection === "employment"
                    ? "Add employment"
                    : drawerSection === "internships"
                      ? "Add internship"
                      : drawerSection === "projects"
                        ? "Add project"
                        : `Add ${accCategory}`}
              </h2>
              <button
                type="button"
                aria-label="Close drawer"
                onClick={() => setDrawerSection(null)}
                className="p-1.5 rounded-lg text-[var(--faint)] hover:text-[var(--ink)] hover:bg-[var(--surface-2)] cursor-pointer"
              >
                <X size={16} />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-6 space-y-4 text-xs">
              {drawerSection === "education" && (
                <>
                  <label className="block font-medium text-[var(--ink)]">
                    Level
                    <Select
                      value={eduDraft.level}
                      onChange={(e) => setEduDraft((p) => ({ ...p, level: e.target.value }))}
                      className="mt-1"
                    >
                      <option value="Graduation / Diploma">Graduation / Diploma</option>
                      <option value="Post Graduation">Post Graduation</option>
                      <option value="Doctorate / PhD">Doctorate / PhD</option>
                      <option value="Higher Secondary">Higher Secondary</option>
                    </Select>
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Degree / Course *
                    <Input
                      value={eduDraft.degree}
                      onChange={(e) => {
                        setEduDraft((p) => ({ ...p, degree: e.target.value }))
                        clearError("eduDegree")
                      }}
                      placeholder="e.g. B.Tech in Computer Science"
                      className="mt-1"
                    />
                    {formErrors.eduDegree && (
                      <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.eduDegree}</span>
                    )}
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Institute / University *
                    <Input
                      value={eduDraft.institute}
                      onChange={(e) => {
                        setEduDraft((p) => ({ ...p, institute: e.target.value }))
                        clearError("eduInstitute")
                      }}
                      placeholder="e.g. KL University"
                      className="mt-1"
                    />
                    {formErrors.eduInstitute && (
                      <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.eduInstitute}</span>
                    )}
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Passing year
                    <Input
                      value={eduDraft.year}
                      onChange={(e) => setEduDraft((p) => ({ ...p, year: e.target.value }))}
                      placeholder="e.g. 2026"
                      className="mt-1"
                    />
                  </label>
                </>
              )}

              {drawerSection === "employment" && (
                <>
                  <label className="block font-medium text-[var(--ink)]">
                    Role / Designation *
                    <Input
                      value={empDraft.role}
                      onChange={(e) => {
                        setEmpDraft((p) => ({ ...p, role: e.target.value }))
                        clearError("empRole")
                      }}
                      placeholder="e.g. Senior Software Engineer"
                      className="mt-1"
                    />
                    {formErrors.empRole && (
                      <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.empRole}</span>
                    )}
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Company *
                    <Input
                      value={empDraft.company}
                      onChange={(e) => {
                        setEmpDraft((p) => ({ ...p, company: e.target.value }))
                        clearError("empCompany")
                      }}
                      placeholder="e.g. Acme Corp"
                      className="mt-1"
                    />
                    {formErrors.empCompany && (
                      <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.empCompany}</span>
                    )}
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Period
                    <Input
                      value={empDraft.period}
                      onChange={(e) => setEmpDraft((p) => ({ ...p, period: e.target.value }))}
                      placeholder="e.g. Jan 2023 – Present"
                      className="mt-1"
                    />
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Key impact &amp; responsibilities
                    <textarea
                      aria-label="Key impact and responsibilities"
                      value={empDraft.impact}
                      onChange={(e) => setEmpDraft((p) => ({ ...p, impact: e.target.value }))}
                      placeholder="Describe measurable outcomes, architecture, or team leadership..."
                      className="w-full mt-1 p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--ink)] h-28 outline-none focus:border-[var(--primary)]"
                    />
                  </label>
                </>
              )}

              {drawerSection === "internships" && (
                <>
                  <label className="block font-medium text-[var(--ink)]">
                    Role *
                    <Input
                      value={internDraft.role}
                      onChange={(e) => {
                        setInternDraft((p) => ({ ...p, role: e.target.value }))
                        clearError("internRole")
                      }}
                      placeholder="e.g. Software Engineering Intern"
                      className="mt-1"
                    />
                    {formErrors.internRole && (
                      <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.internRole}</span>
                    )}
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Company *
                    <Input
                      value={internDraft.company}
                      onChange={(e) => {
                        setInternDraft((p) => ({ ...p, company: e.target.value }))
                        clearError("internCompany")
                      }}
                      className="mt-1"
                    />
                    {formErrors.internCompany && (
                      <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.internCompany}</span>
                    )}
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Period
                    <Input
                      value={internDraft.period}
                      onChange={(e) => setInternDraft((p) => ({ ...p, period: e.target.value }))}
                      placeholder="e.g. May 2025 – Jul 2025"
                      className="mt-1"
                    />
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Summary
                    <textarea
                      aria-label="Internship summary"
                      value={internDraft.summary}
                      onChange={(e) => setInternDraft((p) => ({ ...p, summary: e.target.value }))}
                      className="w-full mt-1 p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--ink)] h-24 outline-none focus:border-[var(--primary)]"
                    />
                  </label>
                </>
              )}

              {drawerSection === "projects" && (
                <>
                  <label className="block font-medium text-[var(--ink)]">
                    Project title *
                    <Input
                      value={projectDraft.title}
                      onChange={(e) => {
                        setProjectDraft((p) => ({ ...p, title: e.target.value }))
                        clearError("projectTitle")
                      }}
                      className="mt-1"
                    />
                    {formErrors.projectTitle && (
                      <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.projectTitle}</span>
                    )}
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Your role
                    <Input
                      value={projectDraft.role}
                      onChange={(e) => setProjectDraft((p) => ({ ...p, role: e.target.value }))}
                      placeholder="e.g. Lead Developer"
                      className="mt-1"
                    />
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Description
                    <textarea
                      aria-label="Project description"
                      value={projectDraft.summary}
                      onChange={(e) => setProjectDraft((p) => ({ ...p, summary: e.target.value }))}
                      className="w-full mt-1 p-3 rounded-lg bg-[var(--surface-2)] border border-[var(--border)] text-[var(--ink)] h-28 outline-none focus:border-[var(--primary)]"
                    />
                  </label>
                </>
              )}

              {drawerSection === "accomplishment" && (
                <>
                  <label className="block font-medium text-[var(--ink)]">
                    Title / Name *
                    <Input
                      value={accDraft.title}
                      onChange={(e) => {
                        setAccDraft((p) => ({ ...p, title: e.target.value }))
                        clearError("accTitle")
                      }}
                      className="mt-1"
                    />
                    {formErrors.accTitle && (
                      <span className="text-[11px] text-[var(--red)] mt-1 block">{formErrors.accTitle}</span>
                    )}
                  </label>
                  <label className="block font-medium text-[var(--ink)]">
                    Credential or link URL (optional)
                    <Input
                      value={accDraft.url}
                      onChange={(e) => setAccDraft((p) => ({ ...p, url: e.target.value }))}
                      placeholder="https://..."
                      className="mt-1"
                    />
                  </label>
                </>
              )}
            </div>

            <footer className="px-6 py-4 border-t border-[var(--border)] bg-[var(--surface)] flex items-center justify-end gap-2">
              <Button variant="secondary" onClick={() => setDrawerSection(null)}>
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  try {
                    let res: { ok: boolean; error?: string } = { ok: true }
                    if (drawerSection === "education") {
                      if (!eduDraft.degree.trim()) {
                        setFormErrors((p) => ({ ...p, eduDegree: "Degree is required" }))
                        return
                      }
                      if (!eduDraft.institute.trim()) {
                        setFormErrors((p) => ({ ...p, eduInstitute: "Institute is required" }))
                        return
                      }
                      res = await saveExt({
                        ...ext,
                        education: [
                          {
                            level: eduDraft.level,
                            degree: eduDraft.degree.trim(),
                            institute: eduDraft.institute.trim(),
                            year: eduDraft.year.trim(),
                          },
                          ...ext.education,
                        ],
                      })
                      if (res.ok) setEduDraft({ level: "Graduation / Diploma", degree: "", institute: "", year: "" })
                    } else if (drawerSection === "employment") {
                      if (!empDraft.role.trim()) {
                        setFormErrors((p) => ({ ...p, empRole: "Role is required" }))
                        return
                      }
                      if (!empDraft.company.trim()) {
                        setFormErrors((p) => ({ ...p, empCompany: "Company is required" }))
                        return
                      }
                      const nextExp = [
                        {
                          role: empDraft.role.trim(),
                          company: empDraft.company.trim(),
                          period: empDraft.period.trim() || "Present",
                          impact: empDraft.impact.trim(),
                        },
                        ...draft.experience,
                      ]
                      res = await updateCandidateProfile({ experience: nextExp }, { immediate: true })
                      if (res.ok) {
                        setDraft({ ...draft, experience: nextExp })
                        setEmpDraft({ role: "", company: "", period: "", impact: "" })
                      }
                    } else if (drawerSection === "internships") {
                      if (!internDraft.role.trim()) {
                        setFormErrors((p) => ({ ...p, internRole: "Role is required" }))
                        return
                      }
                      if (!internDraft.company.trim()) {
                        setFormErrors((p) => ({ ...p, internCompany: "Company is required" }))
                        return
                      }
                      res = await saveExt({
                        ...ext,
                        internships: [
                          {
                            role: internDraft.role.trim(),
                            company: internDraft.company.trim(),
                            period: internDraft.period.trim(),
                            summary: internDraft.summary.trim(),
                          },
                          ...ext.internships,
                        ],
                      })
                      if (res.ok) setInternDraft({ role: "", company: "", period: "", summary: "" })
                    } else if (drawerSection === "projects") {
                      if (!projectDraft.title.trim()) {
                        setFormErrors((p) => ({ ...p, projectTitle: "Project title is required" }))
                        return
                      }
                      res = await saveExt({
                        ...ext,
                        projects: [
                          {
                            title: projectDraft.title.trim(),
                            role: projectDraft.role.trim() || "Contributor",
                            summary: projectDraft.summary.trim(),
                          },
                          ...ext.projects,
                        ],
                      })
                      if (res.ok) setProjectDraft({ title: "", role: "", summary: "" })
                    } else if (drawerSection === "accomplishment") {
                      if (!accDraft.title.trim()) {
                        setFormErrors((p) => ({ ...p, accTitle: "Title is required" }))
                        return
                      }
                      res = await saveExt({
                        ...ext,
                        accomplishments: [
                          ...ext.accomplishments,
                          {
                            type: accCategory,
                            title: accDraft.title.trim(),
                            url: accDraft.url.trim() || undefined,
                          },
                        ],
                      })
                      if (res.ok) setAccDraft({ title: "", url: "" })
                    }
                    if (!res.ok) {
                      setToast(res.error || "Failed to save profile update.")
                      return
                    }
                    setDrawerSection(null)
                    setToast("Profile updated.")
                  } catch (err) {
                    console.warn("Failed to save profile drawer section:", drawerSection, err)
                    setToast("Failed to save profile update.")
                  }
                }}
              >
                Save
              </Button>
            </footer>
          </aside>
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

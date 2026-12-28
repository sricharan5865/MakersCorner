import { salaryLabel, type PayPeriod } from "../../server/src/lib/jobCompensation"
import { affectsResource, notifyPortalChange, usePortalResource, type ListResource } from "./portalResources"
import {
  createContext,
  useContext,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useAuth } from "./AuthContext"
import { apiClient } from "../lib/apiClient"
import type { ResdexCandidate } from "../components/ResdexResultsView"

export interface ResumeTruncationWarning {
  truncated: boolean
  reason: string
  finalSentence: string
}

export interface ResumeVersion {
  id: string
  title: string
  fileName: string
  targetRole: string
  targetDomain: string
  atsScore: number
  isDefault: boolean
  lastUpdated: string
  fileSize: string
  downloadsCount: number
  primarySkills: string[]
  summary: string
  tailoredCompany?: string
  truncationWarning?: ResumeTruncationWarning | null
}

const initialResumeVersions: ResumeVersion[] = []

export interface ManagedJob {
  id: string
  title: string
  company: string
  department: string
  location: string
  applicants: number
  shortlisted: number
  status: "Active" | "Draft" | "Closed" | "Paused"
  age: string
  salary: string
  type?: "hot" | "smb" | "internship" | "standard"
  workMode?: string
  employmentType?: string
  salaryMin?: number
  salaryMax?: number
  payPeriod?: PayPeriod
  createdAt?: string
  experience?: string
  openings?: number
  skills?: string[]
  description?: string
  hiringManager?: string
  createdById?: string | null
  organizationSlug?: string
  screeningQuestions?: string[]
  autoShortlistThreshold?: number
}

export interface ManagedCandidate {
  id: string
  applicationId?: string
  name: string
  role: string
  city: string
  exp: string
  match: number
  skills: string[]
  stage: string
  source: string
  notice: string
  email: string
  phone: string
  currentCtc: string
  expectedCtc: string
  resumeFile: string
  summary: string
  compatibilityScores: number[]
  evidenceCards: { title: string; detail: string; badge: string }[]
  timeline: { company: string; role: string; period: string; highlight: string }[]
  notes: string[]
  folders: string[]
}

export interface CandidateApplication {
  id: string
  jobId?: string
  rawStage?: string
  stageChangedAt?: string
  candidateSkills?: string[]
  notes?: string[]
  organizationId?: string
  candidateId?: string
  candidateName?: string
  candidateExperience?: string
  candidateCurrentCtc?: string
  candidateExpectedCtc?: string
  candidateNotice?: string
  candidateCity?: string
  matchScore?: number
  jobTitle: string
  company: string
  companyInitials: string
  location: string
  salary: string
  stage:
    | "Applied"
    | "Under review"
    | "Screening"
    | "Assessment"
    | "Shortlisted"
    | "Interview"
    | "Offer"
    | "Hired"
    | "Joined"
    | "Rejected"
    | "Withdrawn"
  appliedDate: string
  updatedText: string
  updatedAgo: string
  resumeId?: string
  resumeUsed: string
  coverNote?: string
}

export interface CandidateSelfProfile {
  fullName: string
  headline: string
  email: string
  phone: string
  city: string
  noticePeriod: string
  expectedCtc: string
  summary: string
  skills: string[]
  experience: { company: string; role: string; period: string; impact: string }[]
  certifications: string[]
}

const STORAGE_KEY = "tn-app-state-v1"

interface ApiResult<T> {
  data: T | null
  error: string | null
  status?: number
}

async function apiRequest<T>(
  path: string,
  options: RequestInit,
): Promise<ApiResult<T>> {
  const res = await apiClient<T>(path, {
    ...options,
    body: options.body,
  })
  if (!res.ok) {
    return { data: null, error: res.error, status: res.status || undefined }
  }
  return { data: (res.data ?? ({} as T)) as T, error: null, status: res.status }
}

const defaultJobs: ManagedJob[] = []

const defaultCandidates: ManagedCandidate[] = []

const defaultApplications: CandidateApplication[] = []

const defaultCandidateProfile: CandidateSelfProfile = {
  fullName: "",
  headline: "",
  email: "",
  phone: "",
  city: "",
  noticePeriod: "",
  expectedCtc: "",
  summary: "",
  skills: [],
  experience: [],
  certifications: [],
}

interface ApiJobRecord {
  id: string
  title: string
  department?: string | null
  location?: string | null
  workMode?: string | null
  hiringManager?: string | null
  salaryDisplay?: string | null
  salaryMin?: number | null
  salaryMax?: number | null
  payPeriod?: PayPeriod | null
  experience?: string | null
  openings?: number | null
  type?: string | null
  status?: string | null
  description?: string | null
  skills?: string[] | null
  screeningQuestions?: string[] | null
  autoShortlistThreshold?: number | null
  createdById?: string | null
  createdAt?: string | null
  organization?: { id: string; name: string; slug?: string | null } | null
  _count?: { applications: number } | null
  shortlistedCount?: number | null
}

interface ApiCandidateRecord {
  id: string
  headline?: string | null
  city?: string | null
  experienceYears?: number | null
  noticePeriod?: string | null
  currentCtc?: string | null
  expectedCtc?: string | null
  summary?: string | null
  skills?: string[] | null
  notesJson?: unknown[] | null
  user?: { id: string; fullName?: string | null; email?: string | null } | null
  resumes?: { fileName?: string | null }[] | null
  applications?: {
    id?: string
    stage?: string | null
    matchScore?: number | null
    notes?: string[] | null
    notesJson?: unknown[] | null
    job?: { title?: string | null } | null
  }[] | null
}

interface ApiApplicationRecord {
  id: string
  notesJson?: unknown[] | null
  statusHistory?: Array<{ toStage: string; createdAt: string }> | null
  candidateId?: string | null
  resumeId?: string | null
  matchScore?: number | null
  candidate?: {
    id?: string
    experienceYears?: number | null
    currentCtc?: string | null
    expectedCtc?: string | null
    noticePeriod?: string | null
    city?: string | null
    skills?: string[] | null
    user?: { fullName?: string | null } | null
  } | null
  stage?: string | null
  coverNote?: string | null
  createdAt?: string | null
  updatedAt?: string | null
  job?: {
    id?: string | null
    title?: string | null
    location?: string | null
    salaryDisplay?: string | null
    organization?: { id?: string | null; name?: string | null } | null
  } | null
  resume?: { id?: string | null; title?: string | null; fileName?: string | null } | null
}

interface ApiResumeRecord {
  id: string
  title?: string | null
  fileName?: string | null
  targetRole?: string | null
  targetDomain?: string | null
  atsScore?: number | null
  isDefault?: boolean | null
  updatedAt?: string | null
  fileSize?: string | null
  downloadsCount?: number | null
  primarySkills?: string[] | null
  summary?: string | null
  tailoredCompany?: string | null
  truncationWarning?: ResumeTruncationWarning | null
}

function mapJobStatus(status?: string | null): ManagedJob["status"] {
  const s = (status || "").toUpperCase()
  // A missing status must not present as live; unknown rows are treated as
  // drafts instead of inventing an ACTIVE job (#78).
  if (s === "ACTIVE") return "Active"
  if (s === "PAUSED") return "Paused"
  if (s === "CLOSED") return "Closed"
  return "Draft"
}

function mapJobType(type?: string | null): ManagedJob["type"] {
  const t = (type || "STANDARD").toLowerCase()
  if (t === "hot" || t === "smb" || t === "internship") return t
  return "standard"
}

function mapApplicationStage(stage?: string | null): CandidateApplication["stage"] {
  const s = (stage || "APPLIED").trim().toUpperCase().replace(/[\s-]+/g, "_")
  if (s === "UNDER_REVIEW") return "Under review"
  if (s === "SCREENING") return "Screening"
  if (s === "ASSESSMENT") return "Assessment"
  if (s === "SHORTLISTED") return "Shortlisted"
  if (s === "INTERVIEW" || s === "INTERVIEW_ROUND_1" || s === "INTERVIEW_ROUND_2" || s === "FINAL_ROUND") {
    return "Interview"
  }
  if (s === "OFFER" || s === "OFFER_EXTENDED" || s === "OFFER_RELEASED") return "Offer"
  if (s === "HIRED") return "Hired"
  if (s === "JOINED") return "Joined"
  if (s === "REJECTED") return "Rejected"
  if (s === "WITHDRAWN") return "Withdrawn"
  return "Applied"
}

function mapApiJob(j: ApiJobRecord): ManagedJob {
  const created = j.createdAt ? new Date(j.createdAt) : null
  const ageDays = created
    ? Math.max(0, Math.floor((Date.now() - created.getTime()) / (1000 * 60 * 60 * 24)))
    : 0
  const [workMode, employmentType] = (j.workMode || "").split(" · ").map((part) => part.trim())
  const location = (j.location || "").replace(/\s*·\s*(Remote|Hybrid|On-site)\s*$/i, "")
  return {
    id: j.id,
    title: j.title,
    company: j.organization?.name || "",
    department: j.department || "",
    location,
    applicants: j._count?.applications ?? 0,
    // Read the real shortlist count instead of hardcoding zero (#71).
    shortlisted: j.shortlistedCount ?? 0,
    status: mapJobStatus(j.status),
    age: ageDays === 0 ? "Today" : `${ageDays}d`,
    salary: salaryLabel(j),
    hiringManager: j.hiringManager || undefined,
    type: mapJobType(j.type),
    workMode,
    employmentType: employmentType || undefined,
    salaryMin: j.salaryMin ?? undefined,
    salaryMax: j.salaryMax ?? undefined,
    payPeriod: j.payPeriod ?? undefined,
    experience: j.experience || undefined,
    openings: j.openings ?? undefined,
    createdAt: j.createdAt || undefined,
    createdById: j.createdById ?? null,
    organizationSlug: j.organization?.slug || undefined,
    skills: j.skills || [],
    description: j.description || "",
    screeningQuestions: j.screeningQuestions || [],
    autoShortlistThreshold: j.autoShortlistThreshold ?? 80,
  }
}

function formatStageLabel(rawStage?: string | null): string {
  const s = (rawStage || "NEW").trim()
  if (!s) return "New"
  return s
    .split(/[\s_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ")
}

function normalizeNotesList(raw: unknown[] | null | undefined): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => {
      if (typeof item === "string") return item
      if (item && typeof item === "object" && "text" in item) {
        return String((item as { text?: unknown }).text ?? "")
      }
      return ""
    })
    .filter(Boolean)
}

function mapApiCandidate(c: ApiCandidateRecord): ManagedCandidate {
  const latestApp = c.applications?.[0]
  const stage = formatStageLabel(latestApp?.stage)
  const rawNotes =
    c.notesJson ?? latestApp?.notesJson ?? latestApp?.notes ?? []
  const match = latestApp?.matchScore ?? 0
  return {
    id: c.id,
    applicationId: latestApp?.id,
    name: c.user?.fullName || "Candidate",
    role: c.headline || latestApp?.job?.title || "Candidate",
    city: c.city || "",
    exp: c.experienceYears != null ? `${c.experienceYears} years` : "",
    match,
    skills: c.skills || [],
    stage,
    // The database does not store a sourcing channel, so do not invent one (#72).
    source: "",
    notice: c.noticePeriod || "",
    email: c.user?.email || "",
    phone: "",
    currentCtc: c.currentCtc || "",
    expectedCtc: c.expectedCtc || "",
    resumeFile: c.resumes?.[0]?.fileName || "",
    summary: c.summary || "",
    // One overall score is all we have; replicating it four times faked a
    // breakdown that was never computed (#73).
    compatibilityScores: [],
    evidenceCards: [],
    timeline: [],
    notes: normalizeNotesList(rawNotes),
    folders: [],
  }
}

function mapApiApplication(a: ApiApplicationRecord): CandidateApplication {
  const company = a.job?.organization?.name || "Organization"
  const initials = company
    .split(" ")
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase()
  const appliedDate = a.createdAt
    ? new Date(a.createdAt).toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      })
    : ""
  const recency = a.updatedAt
    ? (() => {
        const minutes = Math.floor(
          (Date.now() - new Date(a.updatedAt).getTime()) / 60_000,
        )
        if (minutes < 1) return "Updated just now"
        if (minutes < 60) return `Updated ${minutes}m ago`
        const hours = Math.floor(minutes / 60)
        if (hours < 24) return `Updated ${hours}h ago`
        return `Updated ${Math.floor(hours / 24)}d ago`
      })()
    : ""
  return {
    id: a.id,
    jobId: a.job?.id || undefined,
    rawStage: a.stage || undefined,
    stageChangedAt: a.statusHistory?.[0]?.createdAt || a.createdAt || undefined,
    candidateSkills: a.candidate?.skills || [],
    notes: normalizeNotesList(a.notesJson),
    organizationId: a.job?.organization?.id || undefined,
    candidateId: a.candidateId || a.candidate?.id || undefined,
    candidateName: a.candidate?.user?.fullName || undefined,
    candidateExperience: a.candidate?.experienceYears != null ? `${a.candidate.experienceYears} years` : undefined,
    candidateCurrentCtc: a.candidate?.currentCtc || undefined,
    candidateExpectedCtc: a.candidate?.expectedCtc || undefined,
    candidateNotice: a.candidate?.noticePeriod || undefined,
    candidateCity: a.candidate?.city || undefined,
    matchScore: a.matchScore ?? undefined,
    jobTitle: a.job?.title || "Role",
    company,
    companyInitials: initials || "TN",
    location: a.job?.location || "",
    salary: a.job?.salaryDisplay || "",
    stage: mapApplicationStage(a.stage),
    appliedDate,
    updatedText: `Stage: ${mapApplicationStage(a.stage)}`,
    updatedAgo: recency,
    resumeId: a.resumeId || a.resume?.id || undefined,
    resumeUsed: a.resume?.title || a.resume?.fileName || "",
    coverNote: a.coverNote || undefined,
  }
}

function mapApiResume(r: ApiResumeRecord): ResumeVersion {
  return {
    id: r.id,
    title: r.title || "Resume",
    fileName: r.fileName || "resume.pdf",
    targetRole: r.targetRole || "",
    targetDomain: r.targetDomain || "",
    atsScore: r.atsScore ?? 0,
    isDefault: Boolean(r.isDefault),
    lastUpdated: r.updatedAt
      ? new Date(r.updatedAt).toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        })
      : "",
    // No fabricated file size default (#77).
    fileSize: r.fileSize || "",
    downloadsCount: r.downloadsCount ?? 0,
    primarySkills: r.primarySkills || [],
    summary: r.summary || "",
    tailoredCompany: r.tailoredCompany || undefined,
    truncationWarning: r.truncationWarning ?? null,
  }
}

interface SearchPage {
  candidates: ResdexCandidate[]
  offset?: number
  nextOffset?: number
  total?: number
  hasMore?: boolean
  engine?: string
  queryWarning?: string
}
interface AppStateContextValue {
  subscribe: (keys: string) => () => void
  searchPages: Map<string, { expires: number; data: SearchPage }>

  jobsList: ManagedJob[]
  syncError: string | null
  clearSyncError: () => void
  addJob: (
    job: Omit<ManagedJob, "id" | "applicants" | "shortlisted" | "age">,
    editId?: string,
  ) => Promise<ManagedJob | null>
  updateJobStatus: (id: string, status: ManagedJob["status"]) => void
  candidatesList: ManagedCandidate[]
  addCandidate: (cand: Omit<ManagedCandidate, "id" | "compatibilityScores" | "evidenceCards" | "timeline" | "notes" | "folders">) => ManagedCandidate | null
  updateCandidateStage: (id: string, stage: string) => void
  updateApplicationStage: (applicationId: string, stage: string) => Promise<boolean>
  addApplicationNote: (candidateId: string, applicationId: string, note: string) => Promise<boolean>
  addCandidateNote: (id: string, note: string) => void
  toggleCandidateFolder: (id: string, folder: string) => void
  applicationsList: CandidateApplication[]
  submitApplication: (payload: {
    jobId?: string
    jobTitle: string
    company: string
    location: string
    salary?: string
    resumeId?: string
    resumeUsed: string
    coverNote?: string
    shareCareerPassport?: boolean
    screeningAnswers?: string[]
  }) => Promise<CandidateApplication | null>
  withdrawApplication: (id: string) => Promise<boolean>
  resumeVersions: ResumeVersion[]
  setResumeVersions: (versions: ResumeVersion[]) => void
  candidateProfile: CandidateSelfProfile
  updateCandidateProfile: (
    patch: Partial<CandidateSelfProfile>,
    options?: { immediate?: boolean },
  ) => Promise<{ ok: boolean; error?: string }>
}

const AppStateContext = createContext<AppStateContextValue | null>(null)

function clearLegacyAppStateCache() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key === STORAGE_KEY || key.startsWith(`${STORAGE_KEY}-`)) {
        localStorage.removeItem(key)
      }
    }
  } catch {
    // Ignore storage errors
  }
}

export function AppStateProvider({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth()

  const [jobsList, setJobsList] = useState<ManagedJob[]>(defaultJobs)
  const [candidatesList, setCandidatesList] = useState<ManagedCandidate[]>(defaultCandidates)
  const [applicationsList, setApplicationsList] = useState<CandidateApplication[]>(defaultApplications)
  const [resumeVersions, setResumeVersions] = useState<ResumeVersion[]>(initialResumeVersions)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [demand, setDemand] = useState<Record<string, number>>({})
  const searchPagesRef = useRef(new Map<string, { expires: number; data: SearchPage }>())
  const subscribe = useCallback((keys: string) => {
    if (!keys) return () => {}
    const adjust = (by: number) => setDemand(prev => {
      const next = { ...prev }
      for (const key of keys.split(",")) next[key] = (next[key] || 0) + by
      return next
    })
    adjust(1)
    return () => adjust(-1)
  }, [])
  const updateChannel = useRef<BroadcastChannel | null>(null)
  useEffect(() => {
    if (!user?.id) return
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(`talent-workflow-updates-${user.id}`) : null
    updateChannel.current = channel
    let stream: EventSource | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let retryDelayMs = 1500
    let disposed = false

    const connectStream = () => {
      if (disposed) return
      stream = new EventSource("/api/notifications/changes", { withCredentials: true })
      stream.onopen = () => {
        retryDelayMs = 1500
      }
      stream.onmessage = event => notifyPortalChange(event.data)
      stream.onerror = () => {
        stream?.close()
        stream = null
        if (disposed) return
        reconnectTimer = setTimeout(connectStream, retryDelayMs)
        retryDelayMs = Math.min(retryDelayMs * 2, 30_000)
      }
    }
    connectStream()
    if (channel) channel.onmessage = event => notifyPortalChange(event.data)
    const invalidateSearch = (event: Event) => {
      if (affectsResource(event, "search")) searchPagesRef.current.clear()
    }
    window.addEventListener("portal-data-changed", invalidateSearch)
    return () => {
      disposed = true
      if (reconnectTimer) clearTimeout(reconnectTimer)
      window.removeEventListener("portal-data-changed", invalidateSearch)
      stream?.close()
      channel?.close()
      updateChannel.current = null
    }
  }, [user?.id])
  const clearSyncError = () => setSyncError(null)
  const [candidateProfile, setCandidateProfile] = useState<CandidateSelfProfile>(() =>
    user?.id
      ? {
          ...defaultCandidateProfile,
          fullName: user.fullName || "",
          email: user.email || "",
        }
      : defaultCandidateProfile,
  )

  // Latest-value refs: rollback targets were previously read from a stale
  // render closure, so a failed request could restore the wrong value (#83/#84).
  const candidatesRef = useRef(candidatesList)
  candidatesRef.current = candidatesList
  const jobsRef = useRef(jobsList)
  jobsRef.current = jobsList
  const applicationsRef = useRef(applicationsList)
  applicationsRef.current = applicationsList
  const profileRef = useRef(candidateProfile)
  profileRef.current = candidateProfile
  const profileSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Fields edited during the debounce window accumulate here; the previous
  // code sent only the latest patch, silently dropping earlier edits.
  const pendingProfilePatch = useRef<Record<string, unknown>>({})
  const pendingProfileRollback = useRef<Record<string, unknown>>({})
  const pendingProfileWaiters = useRef<Array<(result: { ok: boolean; error?: string }) => void>>([])
  const profileFieldSeq = useRef<Record<string, number>>({})
  const profileSaveSeq = useRef(0)
  const withdrawingAppIds = useRef<Set<string>>(new Set())

  useEffect(() => {
    clearLegacyAppStateCache()
    return () => {
      if (profileSaveTimer.current) clearTimeout(profileSaveTimer.current)
    }
  }, [])

  // App.tsx keys this provider by account and role, including anonymous sessions.
  async function read<T>(url: string, signal: AbortSignal) {
    const res = await apiRequest<T>(url, { signal })
    if (signal.aborted) return null
    if (res.status === 401 && user) logout()
    else if (res.error && res.status !== 403) setSyncError(res.error)
    return res.data
  }

  async function pages<T>(key: "jobs" | "candidates" | "applications", signal: AbortSignal) {
    const items: T[] = []
    for (let page = 1; !signal.aborted; page++) {
      const data = await read<{ [key: string]: unknown; total?: number }>(`/api/${key}?page=${page}&limit=100`, signal)
      const batch = data?.[key]
      if (!Array.isArray(batch)) return null
      items.push(...batch)
      if (batch.length < 100 || items.length >= (data?.total ?? Infinity)) return items
    }
    return null
  }

  usePortalResource("jobs", !!demand.jobs, async signal => {
    const items = await pages<ApiJobRecord>("jobs", signal)
    if (!items || signal.aborted) return false
    setJobsList(items.map(mapApiJob))
    return true
  })
  usePortalResource("candidates", !!demand.candidates && !!user && user.role !== "CANDIDATE", async signal => {
    const items = await pages<ApiCandidateRecord>("candidates", signal)
    if (!items || signal.aborted) return false
    setCandidatesList(prev => {
      const folders = new Map(prev.map(c => [c.id, c.folders]))
      return items.map(c => ({ ...mapApiCandidate(c), folders: folders.get(c.id) ?? [] }))
    })
    return true
  })
  usePortalResource("applications", !!demand.applications && !!user, async signal => {
    const items = await pages<ApiApplicationRecord>("applications", signal)
    if (!items || signal.aborted) return false
    setApplicationsList(items.map(mapApiApplication))
    return true
  })
  usePortalResource("resumes", !!demand.resumes && !!user, async signal => {
    const data = await read<{ resumes: ApiResumeRecord[] }>("/api/resumes", signal)
    if (!Array.isArray(data?.resumes) || signal.aborted) return false
    setResumeVersions(data.resumes.map(mapApiResume))
    return true
  })
  usePortalResource("profile", !!demand.profile && user?.role === "CANDIDATE", async signal => {
    const data = await read<{ profile: Partial<CandidateSelfProfile> }>("/api/candidates/me", signal)
    if (!data?.profile || signal.aborted) return false
    const p = data.profile
    setCandidateProfile(prev => ({
      ...prev, ...p,
      skills: Array.isArray(p.skills) ? p.skills : prev.skills,
      experience: Array.isArray(p.experience) ? p.experience : prev.experience,
      certifications: Array.isArray(p.certifications) ? p.certifications : prev.certifications,
    }))
    return true
  })

  const changed = (category: string) => {
    updateChannel.current?.postMessage(category)
    notifyPortalChange(category)
  }

  const addJob: AppStateContextValue["addJob"] = async (job, editId) => {
    // Await the server before reporting success: the caller used to show a
    // success toast and navigate to a temporary id that then 404'd (#86/#87).
    const path = editId ? "/api/jobs/" + encodeURIComponent(editId) : "/api/jobs"
    const res = await apiRequest<{ job?: ApiJobRecord }>(path, {
      method: editId ? "PATCH" : "POST",
      body: JSON.stringify({
        title: job.title,
        department: job.department,
        location: job.location,
        workMode: job.employmentType ? `${job.workMode || ""} · ${job.employmentType}` : job.workMode,
        salaryDisplay: job.salary,
        salaryMin: job.salaryMin,
        salaryMax: job.salaryMax,
        payPeriod: job.payPeriod,
        experience: job.experience,
        openings: job.openings,
        hiringManager: job.hiringManager,
        type: job.type,
        status: job.status,
        description: job.description,
        skills: job.skills,
        screeningQuestions: job.screeningQuestions,
        autoShortlistThreshold: job.autoShortlistThreshold,
      }),
    })

    if (!res.data?.job?.id) {
      setSyncError(
        `Failed to save job "${job.title}": ${res.error ?? "Unknown error"}`,
      )
      return null
    }

    if (editId) {
      const updated = mapApiJob(res.data.job)
      setJobsList((prev) => prev.map(item =>
        item.id === editId ? { ...updated, shortlisted: item.shortlisted } : item
      ))
      changed("JOB")
      return updated
    }

    const created: ManagedJob = {
      ...job,
      id: res.data.job.id,
      applicants: 0,
      shortlisted: 0,
      age: "Just now",
    }
    setJobsList((prev) => [created, ...prev])
    changed("JOB")
    return created
  }

  const updateJobStatus = (id: string, status: ManagedJob["status"]) => {
    const previous = jobsRef.current.find((j) => j.id === id)?.status
    setJobsList((prev) =>
      prev.map((j) => (j.id === id ? { ...j, status } : j)),
    )

    if (!id.startsWith("job-")) {
      void apiRequest(`/api/jobs/${encodeURIComponent(id)}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      }).then((res) => {
        if (!res.error) changed("JOB")
        if (res.error && previous) {
          setSyncError(`Failed to update job status: ${res.error}`)
          setJobsList((prev) =>
            prev.map((j) => (j.id === id ? { ...j, status: previous! } : j)),
          )
        }
      })
    }
  }

  const addCandidate: AppStateContextValue["addCandidate"] = (cand) => {
    const email = cand.email.trim().toLowerCase()
    if (!cand.name.trim() || !email || !email.includes("@")) {
      setSyncError("Candidate name and a valid email address are required.")
      return null
    }
    if (candidatesRef.current.some((c) => c.email.trim().toLowerCase() === email)) {
      setSyncError(`A candidate with email ${email} already exists in your pipeline.`)
      return null
    }

    const tempId = `cand-${Date.now()}`
    const created: ManagedCandidate = {
      ...cand,
      email,
      id: tempId,
      // No invented score breakdown, evidence badges, or timeline (#74/#75).
      compatibilityScores: [],
      evidenceCards: [],
      timeline: [],
      notes: [],
      folders: [],
    }
    setCandidatesList((prev) => [created, ...prev])

    void apiRequest<{ candidate?: { id: string } }>("/api/candidates", {
      method: "POST",
      body: JSON.stringify({
        name: cand.name,
        email,
        phone: cand.phone,
        exp: cand.exp,
        role: cand.role,
        city: cand.city,
        noticePeriod: cand.notice,
        currentCtc: cand.currentCtc,
        expectedCtc: cand.expectedCtc,
        summary: cand.summary,
        skills: cand.skills,
      }),
    }).then((res) => {
      if (res.data?.candidate?.id) {
        setCandidatesList((prev) =>
          prev.map((c) =>
            c.id === tempId ? { ...c, id: res.data!.candidate!.id } : c,
          ),
        )
        // Re-read the server rows: the match score is computed there, and the
        // optimistically shown value used to vanish on reload (#76).
        changed("PROFILE")
      } else if (res.error) {
        setSyncError(`Failed to add candidate "${cand.name}": ${res.error}`)
        setCandidatesList((prev) => prev.filter((c) => c.id !== tempId))
      }
    })

    return created
  }

  // The UI labels some stages differently from the API enum; sending the UI
  // label was rejected as an unknown stage.
  const STAGE_TO_API: Record<string, string> = {
    Applied: "Applied",
    "Under review": "Under review",
    Screening: "Under review",
    Assessment: "Assessment",
    Shortlisted: "Shortlisted",
    Interview: "Interview",
    Offer: "Offer Released",
    "Offer Released": "Offer Released",
    Hired: "Hired",
    Joined: "Joined",
    Rejected: "Rejected",
    Withdrawn: "Withdrawn",
  }

  const updateApplicationStage = async (applicationId: string, stage: string) => {
    const apiStage = STAGE_TO_API[stage] ?? stage
    const res = await apiRequest<{ application?: { stage: string } }>(
      `/api/applications/${encodeURIComponent(applicationId)}/stage`,
      { method: "PATCH", body: JSON.stringify({ stage: apiStage }) },
    )
    if (!res.data?.application) {
      setSyncError(`Failed to update application: ${res.error || "Unknown error"}`)
      return false
    }
    changed("APPLICATION")
    const savedStage = res.data.application.stage
    setApplicationsList((prev) => prev.map((app) => app.id === applicationId
      ? { ...app, rawStage: savedStage, stageChangedAt: new Date().toISOString(), stage: mapApplicationStage(savedStage), updatedText: `Stage: ${savedStage}`, updatedAgo: "Updated just now" }
      : app))
    setCandidatesList((prev) => prev.map((candidate) => candidate.applicationId === applicationId
      ? { ...candidate, stage: formatStageLabel(savedStage) }
      : candidate))
    return true
  }

  const addApplicationNote = async (candidateId: string, applicationId: string, note: string) => {
    if (!note.trim()) return false
    const res = await apiRequest<{ notes?: unknown[] }>(`/api/candidates/${encodeURIComponent(candidateId)}/notes`, {
      method: "POST", body: JSON.stringify({ applicationId, note: note.trim() }),
    })
    if (!Array.isArray(res.data?.notes)) {
      setSyncError(`Failed to save note: ${res.error || "Unknown error"}`)
      return false
    }
    const notes = normalizeNotesList(res.data.notes)
    setApplicationsList((prev) => prev.map((app) => app.id === applicationId ? { ...app, notes } : app))
    setCandidatesList((prev) => prev.map((candidate) => candidate.applicationId === applicationId ? { ...candidate, notes } : candidate))
    return true
  }

  const updateCandidateStage = (id: string, stage: string) => {
    const previous = candidatesRef.current.find((c) => c.id === id)?.stage
    const applicationId = candidatesRef.current.find((c) => c.id === id)?.applicationId
    setCandidatesList((prev) =>
      prev.map((c) => (c.id === id ? { ...c, stage } : c)),
    )

    if (!id.startsWith("cand-")) {
      void apiRequest(`/api/candidates/${encodeURIComponent(id)}/stage`, {
        method: "PATCH",
        body: JSON.stringify({ stage: STAGE_TO_API[stage] ?? stage, applicationId }),
      }).then((res) => {
        if (res.error && previous !== undefined) {
          setSyncError(`Failed to update stage: ${res.error}`)
          setCandidatesList((prev) =>
            prev.map((c) => (c.id === id ? { ...c, stage: previous } : c)),
          )
        } else if (!res.error && applicationId) {
          const savedStage = STAGE_TO_API[stage] ?? stage
          setApplicationsList((prev) => prev.map((app) => app.id === applicationId
            ? { ...app, rawStage: savedStage, stage: mapApplicationStage(savedStage), stageChangedAt: new Date().toISOString() }
            : app))
        }
      })
    }
  }

  const addCandidateNote = (id: string, note: string) => {
    if (!note.trim()) return
    const trimmed = note.trim()
    const applicationId = candidatesRef.current.find((c) => c.id === id)?.applicationId
    setCandidatesList((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, notes: [trimmed, ...c.notes] } : c,
      ),
    )

    if (!id.startsWith("cand-")) {
      void apiRequest<{ notes?: unknown[] }>(`/api/candidates/${encodeURIComponent(id)}/notes`, {
        method: "POST",
        body: JSON.stringify({ note: trimmed, applicationId }),
      }).then((res) => {
        if (res.error) {
          setSyncError(`Failed to save note: ${res.error}`)
          setCandidatesList((prev) =>
            prev.map((c) => {
              if (c.id !== id) return c
              // Remove the note we just inserted (index 0), not an older
              // identical note further down the list (#82).
              if (c.notes[0] !== trimmed) {
                const idx = c.notes.indexOf(trimmed)
                if (idx < 0) return c
                const nextNotes = [...c.notes]
                nextNotes.splice(idx, 1)
                return { ...c, notes: nextNotes }
              }
              return { ...c, notes: c.notes.slice(1) }
            }),
          )
        } else {
          const serverNotes = Array.isArray(res.data?.notes)
            ? normalizeNotesList(res.data.notes)
            : null
          if (serverNotes) {
            setCandidatesList((prev) =>
              prev.map((c) => (c.id === id ? { ...c, notes: serverNotes } : c)),
            )
          }
          if (applicationId) {
            setApplicationsList((prev) => prev.map((app) => app.id === applicationId
              ? { ...app, notes: serverNotes ?? [trimmed, ...(app.notes || [])] } : app))
          }
        }
      })
    }
  }

  const toggleCandidateFolder = (id: string, folder: string) => {
    setCandidatesList((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c
        const exists = c.folders.includes(folder)
        return {
          ...c,
          folders: exists
            ? c.folders.filter((f) => f !== folder)
            : [...c.folders, folder],
        }
      }),
    )
  }

  const submitApplication: AppStateContextValue["submitApplication"] = async ({
    jobId,
    jobTitle,
    company,
    location,
    salary = "Competitive",
    resumeId,
    resumeUsed,
    coverNote,
    shareCareerPassport,
    screeningAnswers,
  }) => {
    const initials = company
      .split(" ")
      .map((w) => w[0])
      .slice(0, 2)
      .join("")
      .toUpperCase()
    const tempId = `app-${Date.now()}`
    const created: CandidateApplication = {
      id: tempId,
      jobId,
      jobTitle,
      company,
      companyInitials: initials || "TN",
      location,
      salary,
      stage: "Applied",
      appliedDate: "Just now",
      updatedText: `Submitted with "${resumeUsed}"`,
      updatedAgo: "Updated just now",
      resumeUsed,
      coverNote,
    }
    const matchingJobs = jobsList.filter((j) => jobId
      ? j.id === jobId
      : j.title.toLowerCase() === jobTitle.toLowerCase() && j.company.toLowerCase() === company.toLowerCase())
    const matchedJob = matchingJobs.length === 1 ? matchingJobs[0] : undefined
    const targetJobId = jobId || matchedJob?.id
    if (!targetJobId || targetJobId.startsWith("job-")) {
      setSyncError("Select a saved job before submitting an application.")
      return null
    }
    setApplicationsList((prev) => [created, ...prev])
    setJobsList((prev) =>
      prev.map((j) =>
        targetJobId ? (j.id === targetJobId ? { ...j, applicants: j.applicants + 1 } : j) : j,
      ),
    )

    const res = await apiRequest<{ application?: { id: string } }>("/api/applications", {
      method: "POST",
      body: JSON.stringify({
        jobId:
          jobId ||
          (matchedJob && !matchedJob.id.startsWith("job-")
            ? matchedJob.id
            : undefined),
        jobTitle,
        resumeId: resumeId && !resumeId.startsWith("cv-ver-") ? resumeId : undefined,
        coverNote,
        shareCareerPassport,
        screeningAnswers,
      }),
    })
      if (res.data?.application?.id) {
        setApplicationsList((prev) =>
          prev.map((a) =>
            a.id === tempId ? { ...a, id: res.data!.application!.id } : a,
          ),
        )
        changed("APPLICATION")
        return { ...created, id: res.data.application.id, jobId: targetJobId }
      } else {
        setSyncError(`Application failed: ${res.error || "Unknown error"}`)
        setApplicationsList((prev) => prev.filter((a) => a.id !== tempId))
        setJobsList((prev) =>
          prev.map((j) =>
            targetJobId
              ? j.id === targetJobId
                ? { ...j, applicants: Math.max(0, j.applicants - 1) }
                : j
              : j,
          ),
        )
      }
    return null
  }

  const withdrawApplication = async (id: string): Promise<boolean> => {
    if (id.startsWith("app-")) {
      setSyncError("Wait for this application to finish saving before withdrawing it.")
      return false
    }
    if (withdrawingAppIds.current.has(id)) return false
    withdrawingAppIds.current.add(id)
    try {
      const res = await apiRequest(`/api/applications/${encodeURIComponent(id)}`, { method: "DELETE" })
      if (res.error) {
        setSyncError(`Failed to withdraw application: ${res.error}`)
        return false
      }
      changed("APPLICATION")
      setApplicationsList((prev) => prev.map((app) => app.id === id
        ? { ...app, rawStage: "Withdrawn", stage: "Withdrawn", stageChangedAt: new Date().toISOString(), updatedText: "Application withdrawn", updatedAgo: "Updated just now" }
        : app))
      return true
    } catch {
      setSyncError("Failed to withdraw application.")
      return false
    } finally {
      withdrawingAppIds.current.delete(id)
    }
  }

  const updateCandidateProfile = async (
    patch: Partial<CandidateSelfProfile>,
    options?: { immediate?: boolean },
  ): Promise<{ ok: boolean; error?: string }> => {
    if (user?.role !== "CANDIDATE") {
      setCandidateProfile((prev) => ({ ...prev, ...patch }))
      return { ok: true }
    }

    // Only persist fields the profile endpoint accepts; the old code PATCHed
    // the whole draft (including unrelated tab state) (#80).
    const PROFILE_FIELDS: Array<keyof CandidateSelfProfile> = [
      "fullName",
      "email",
      "headline",
      "phone",
      "city",
      "noticePeriod",
      "expectedCtc",
      "summary",
      "skills",
      "experience",
      "certifications",
    ]
    const payload: Record<string, unknown> = {}
    for (const field of PROFILE_FIELDS) {
      if (patch[field] !== undefined) payload[field] = patch[field]
    }
    if (Object.keys(payload).length === 0) return { ok: true }

    const flushSeq = ++profileSaveSeq.current
    const previous = profileRef.current
    for (const key of Object.keys(payload)) {
      // Preserve the first pre-edit value for each key during the debounce window
      if (!(key in pendingProfileRollback.current)) {
        pendingProfileRollback.current[key] = previous[key as keyof CandidateSelfProfile]
      }
      profileFieldSeq.current[key] = flushSeq
    }
    setCandidateProfile((prev) => ({ ...prev, ...patch }))

    pendingProfilePatch.current = { ...pendingProfilePatch.current, ...payload }

    const flush = async (): Promise<{ ok: boolean; error?: string }> => {
      const merged = pendingProfilePatch.current
      const rollbackSnapshot = pendingProfileRollback.current
      const waiters = pendingProfileWaiters.current
      pendingProfilePatch.current = {}
      pendingProfileRollback.current = {}
      pendingProfileWaiters.current = []
      if (Object.keys(merged).length === 0) {
        for (const resolve of waiters) resolve({ ok: true })
        return { ok: true }
      }
      const batchSeq = ++profileSaveSeq.current
      const batchFieldSeq: Record<string, number> = {}
      for (const key of Object.keys(merged)) {
        batchFieldSeq[key] = batchSeq
        profileFieldSeq.current[key] = batchSeq
      }
      const res = await apiRequest<{ profile?: Partial<CandidateSelfProfile> }>("/api/candidates/me", {
        method: "PATCH",
        body: JSON.stringify(merged),
      })
      if (res.error) {
        // Restore each failed field to its original pre-debounce value if no
        // newer edit superseded that field (#81/#190).
        setSyncError(`Failed to save profile: ${res.error}`)
        const rollbackEntries = Object.keys(merged)
          .filter((key) => profileFieldSeq.current[key] === batchFieldSeq[key])
          .map((key) => [key, rollbackSnapshot[key]])
        if (rollbackEntries.length > 0) {
          setCandidateProfile((current) => ({
            ...current,
            ...Object.fromEntries(rollbackEntries),
          }))
        }
        const failure = { ok: false, error: res.error }
        for (const resolve of waiters) resolve(failure)
        return failure
      }
      changed("PROFILE")
      if (res.data?.profile) {
        const appliedKeys = Object.keys(res.data.profile).filter(
          (key) => (profileFieldSeq.current[key] ?? 0) <= batchSeq,
        )
        if (appliedKeys.length > 0) {
          setCandidateProfile((current) => ({
            ...current,
            ...Object.fromEntries(
              appliedKeys.map((key) => [key, res.data!.profile![key as keyof CandidateSelfProfile]]),
            ),
          }))
        }
      }
      const success = { ok: true }
      for (const resolve of waiters) resolve(success)
      return success
    }

    if (options?.immediate) {
      if (profileSaveTimer.current) {
        clearTimeout(profileSaveTimer.current)
        profileSaveTimer.current = null
      }
      return flush()
    }

    // Debounce keystroke-level saves so a typing burst is one request,
    // and settle the caller's promise when the flush finishes (#190).
    if (profileSaveTimer.current) clearTimeout(profileSaveTimer.current)
    return new Promise<{ ok: boolean; error?: string }>((resolve) => {
      pendingProfileWaiters.current.push(resolve)
      profileSaveTimer.current = setTimeout(() => {
        profileSaveTimer.current = null
        void flush()
      }, 500)
    })
  }

  return (
    <AppStateContext.Provider
      value={{
        subscribe, searchPages: searchPagesRef.current,
        jobsList,
        syncError,
        clearSyncError,
        addJob,
        updateJobStatus,
        candidatesList,
        addCandidate,
        updateCandidateStage,
        updateApplicationStage,
        addApplicationNote,
        addCandidateNote,
        toggleCandidateFolder,
        applicationsList,
        submitApplication,
        withdrawApplication,
        resumeVersions,
        setResumeVersions,
        candidateProfile,
        updateCandidateProfile,
      }}
    >
      {children}
    </AppStateContext.Provider>
  )
}

export function useAppState(...resources: ListResource[]) {
  const ctx = useContext(AppStateContext)
  if (!ctx) {
    throw new Error("useAppState must be used inside AppStateProvider")
  }
  const keys = resources.join(",")
  useEffect(() => ctx.subscribe(keys), [ctx.subscribe, keys])
  return ctx
}

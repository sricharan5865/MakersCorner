import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useAuth } from "./AuthContext"
import { apiClient } from "../lib/apiClient"
import { getToken as getAuthToken } from "../lib/authToken"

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
  createdAt?: string
  experience?: string
  openings?: number
  skills?: string[]
  description?: string
  hiringManager?: string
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
  salaryDisplay?: string | null
  salaryMin?: number | null
  experience?: string | null
  openings?: number | null
  type?: string | null
  status?: string | null
  description?: string | null
  skills?: string[] | null
  screeningQuestions?: string[] | null
  autoShortlistThreshold?: number | null
  createdAt?: string | null
  organization?: { id: string; name: string } | null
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
  resume?: { title?: string | null; fileName?: string | null } | null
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
    salary: j.salaryDisplay || "",
    type: mapJobType(j.type),
    workMode,
    employmentType: employmentType || undefined,
    salaryMin: j.salaryMin ?? undefined,
    experience: j.experience || undefined,
    openings: j.openings ?? undefined,
    createdAt: j.createdAt || undefined,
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
  }
}

interface AppStateContextValue {
  jobsList: ManagedJob[]
  syncError: string | null
  clearSyncError: () => void
  addJob: (
    job: Omit<ManagedJob, "id" | "applicants" | "shortlisted" | "age">,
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
    screeningAnswers?: string[]
  }) => Promise<CandidateApplication | null>
  withdrawApplication: (id: string) => void
  resumeVersions: ResumeVersion[]
  setResumeVersions: (versions: ResumeVersion[]) => void
  candidateProfile: CandidateSelfProfile
  updateCandidateProfile: (
    patch: Partial<CandidateSelfProfile>,
    options?: { immediate?: boolean },
  ) => Promise<{ ok: boolean; error?: string }>
}

const AppStateContext = createContext<AppStateContextValue | null>(null)

function readScopedJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw)
    if (Array.isArray(fallback)) {
      return Array.isArray(parsed) ? (parsed as T) : fallback
    }
    return parsed && typeof parsed === "object" ? ({ ...fallback, ...parsed } as T) : fallback
  } catch {
    return fallback
  }
}

export function AppStateProvider({ children }: { children: ReactNode }) {
  const { user, token, logout } = useAuth()
  const prevUserIdRef = useRef<string | null | undefined>(user?.id)

  const [jobsList, setJobsList] = useState<ManagedJob[]>(() =>
    user?.id ? readScopedJson(`${STORAGE_KEY}-${user.id}-jobs`, defaultJobs) : defaultJobs,
  )
  const [candidatesList, setCandidatesList] = useState<ManagedCandidate[]>(() =>
    user?.id ? readScopedJson(`${STORAGE_KEY}-${user.id}-candidates`, defaultCandidates) : defaultCandidates,
  )
  const [applicationsList, setApplicationsList] = useState<CandidateApplication[]>(() =>
    user?.id ? readScopedJson(`${STORAGE_KEY}-${user.id}-apps`, defaultApplications) : defaultApplications,
  )
  const [resumeVersions, setResumeVersions] = useState<ResumeVersion[]>(() =>
    user?.id ? readScopedJson(`${STORAGE_KEY}-${user.id}-resumes`, initialResumeVersions) : initialResumeVersions,
  )
  const [syncError, setSyncError] = useState<string | null>(null)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const updateChannel = useRef<BroadcastChannel | null>(null)
  useEffect(() => {
    if (!user?.id) return
    const refresh = () => setRefreshVersion(value => value + 1)
    const onVisible = () => { if (document.visibilityState === "visible") refresh() }
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("talent-workflow-updates") : null
    updateChannel.current = channel
    const stream = new EventSource("/api/notifications/changes")
    stream.onmessage = () => {
      refresh()
      window.dispatchEvent(new Event("portal-data-changed"))
    }
    if (channel) channel.onmessage = refresh
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      stream.close()
      channel?.close()
      updateChannel.current = null
    }
  }, [user?.id])
  const clearSyncError = () => setSyncError(null)
  const [candidateProfile, setCandidateProfile] = useState<CandidateSelfProfile>(() =>
    user?.id
      ? readScopedJson(`${STORAGE_KEY}-${user.id}-profile`, {
          ...defaultCandidateProfile,
          fullName: user.fullName || "",
          email: user.email || "",
        })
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

  useEffect(() => {
    return () => {
      if (profileSaveTimer.current) clearTimeout(profileSaveTimer.current)
    }
  }, [])

  useEffect(() => {
    if (!user?.id) return
    try {
      localStorage.setItem(`${STORAGE_KEY}-${user.id}-jobs`, JSON.stringify(jobsList))
    } catch { /* ignore */ }
  }, [jobsList, user?.id])

  useEffect(() => {
    if (!user?.id) return
    try {
      localStorage.setItem(`${STORAGE_KEY}-${user.id}-candidates`, JSON.stringify(candidatesList))
    } catch { /* ignore */ }
  }, [candidatesList, user?.id])

  useEffect(() => {
    if (!user?.id) return
    try {
      localStorage.setItem(`${STORAGE_KEY}-${user.id}-apps`, JSON.stringify(applicationsList))
    } catch { /* ignore */ }
  }, [applicationsList, user?.id])

  useEffect(() => {
    if (!user?.id) return
    try {
      localStorage.setItem(`${STORAGE_KEY}-${user.id}-resumes`, JSON.stringify(resumeVersions))
    } catch { /* ignore */ }
  }, [resumeVersions, user?.id])

  useEffect(() => {
    if (!user?.id) return
    try {
      localStorage.setItem(`${STORAGE_KEY}-${user.id}-profile`, JSON.stringify(candidateProfile))
    } catch { /* ignore */ }
  }, [candidateProfile, user?.id])

  useEffect(() => {
    let active = true
    const switchedUser = prevUserIdRef.current !== user?.id
    prevUserIdRef.current = user?.id

    if (switchedUser) {
      // Cancel any pending debounced profile save from the previous user session.
      if (profileSaveTimer.current) {
        clearTimeout(profileSaveTimer.current)
        profileSaveTimer.current = null
      }
      pendingProfilePatch.current = {}
      pendingProfileRollback.current = {}
      if (user?.id) {
        setJobsList(readScopedJson(`${STORAGE_KEY}-${user.id}-jobs`, defaultJobs))
        setCandidatesList(readScopedJson(`${STORAGE_KEY}-${user.id}-candidates`, defaultCandidates))
        setApplicationsList(readScopedJson(`${STORAGE_KEY}-${user.id}-apps`, defaultApplications))
        setResumeVersions(readScopedJson(`${STORAGE_KEY}-${user.id}-resumes`, initialResumeVersions))
        setCandidateProfile(
          readScopedJson(`${STORAGE_KEY}-${user.id}-profile`, {
            ...defaultCandidateProfile,
            fullName: user.fullName || "",
            email: user.email || "",
          }),
        )
      } else {
        setJobsList(defaultJobs)
        setCandidatesList(defaultCandidates)
        setApplicationsList(defaultApplications)
        setResumeVersions(initialResumeVersions)
        setCandidateProfile(defaultCandidateProfile)
      }
    } else if (user) {
      setCandidateProfile((prev) => ({
        ...prev,
        fullName: prev.fullName || user.fullName,
        email: prev.email || user.email,
      }))
    }

    void (async () => {
      try {
        const headers: Record<string, string> = token
          ? { Authorization: `Bearer ${token}` }
          : {}
        const allJobs: ApiJobRecord[] = []
        let gotJobsResponse = false
        let jobsPageFailed = false
        const pageSize = 100
        for (let page = 1; active; page += 1) {
          const res = await fetch(`/api/jobs?page=${page}&limit=${pageSize}`, {
            credentials: "include",
            headers,
          })
          if (!res.ok) {
            jobsPageFailed = true
            break
          }
          const data = (await res.json()) as {
            jobs?: ApiJobRecord[]
            total?: number
          }
          if (!Array.isArray(data.jobs)) {
            jobsPageFailed = true
            break
          }
          gotJobsResponse = true
          allJobs.push(...data.jobs)
          if (
            data.jobs.length < pageSize ||
            (typeof data.total === "number" && allJobs.length >= data.total)
          ) {
            break
          }
        }
        // Keep the previous complete jobs list if any page failed mid-pagination (F21).
        if (active && gotJobsResponse && !jobsPageFailed) {
          setJobsList(allJobs.map(mapApiJob))
        }
      } catch {
        // API or PostgreSQL offline
      }

      if (!user) return

      if (user.role === "CANDIDATE") {
        void apiRequest<{ profile?: Partial<CandidateSelfProfile> }>("/api/candidates/me", {
          method: "GET",
        }).then((meRes) => {
          if (active && meRes.data?.profile) {
            const p = meRes.data.profile
            setCandidateProfile((prev) => ({
              ...prev,
              ...p,
              skills: Array.isArray(p.skills) ? p.skills : prev.skills,
              experience: Array.isArray(p.experience) ? p.experience : prev.experience,
              certifications: Array.isArray(p.certifications) ? p.certifications : prev.certifications,
            }))
          }
        })
      }

      const fetchAllApplications = async () => {
        const collected: ApiApplicationRecord[] = []
        const pageSize = 100
        let lastRes: {
          data: { applications?: ApiApplicationRecord[]; total?: number } | null
          error: string | null
          status?: number
        } = { data: null, error: null, status: 200 }
        for (let page = 1; active; page += 1) {
          lastRes = await apiRequest<{
            applications?: ApiApplicationRecord[]
            total?: number
          }>(`/api/applications?page=${page}&limit=${pageSize}`, {
            method: "GET",
          })
          if (lastRes.error || lastRes.status === 401 || lastRes.status === 403) {
            break
          }
          const batch = lastRes.data?.applications
          if (!Array.isArray(batch)) break
          collected.push(...batch)
          if (
            batch.length < pageSize ||
            (typeof lastRes.data?.total === "number" &&
              collected.length >= lastRes.data.total)
          ) {
            break
          }
        }
        return {
          ...lastRes,
          data: lastRes.error ? null : { applications: collected },
        }
      }

      const fetchAllCandidates = async () => {
        const candidates: ApiCandidateRecord[] = []
        const pageSize = 100
        let lastRes: { data: { candidates?: ApiCandidateRecord[]; total?: number } | null; error: string | null; status?: number } =
          { data: null, error: null, status: 200 }
        for (let page = 1; active; page += 1) {
          lastRes = await apiRequest(`/api/candidates?page=${page}&limit=${pageSize}`, { method: "GET" })
          if (lastRes.error || !Array.isArray(lastRes.data?.candidates)) break
          candidates.push(...lastRes.data.candidates)
          if (lastRes.data.candidates.length < pageSize || candidates.length >= (lastRes.data.total ?? Infinity)) break
        }
        return { ...lastRes, data: lastRes.error ? null : { candidates } }
      }

      const [candsRes, appsRes, resumesRes] = await Promise.all([
        user.role === "CANDIDATE"
          ? Promise.resolve({ data: null, error: null, status: 200 })
          : fetchAllCandidates(),
        fetchAllApplications(),
        apiRequest<{ resumes?: ApiResumeRecord[] }>("/api/resumes", { method: "GET" }),
      ])

      if (!active) return
      if (
        candsRes.status === 401 ||
        appsRes.status === 401 ||
        resumesRes.status === 401
      ) {
        logout()
        return
      }
      if (candsRes.error && candsRes.status !== 403) {
        setSyncError(candsRes.error)
      } else if (appsRes.error && appsRes.status !== 403) {
        setSyncError(appsRes.error)
      } else if (resumesRes.error && resumesRes.status !== 403) {
        setSyncError(resumesRes.error)
      }

      if (Array.isArray(candsRes.data?.candidates)) {
        // Folders are client-side only, so keep them when server data replaces
        // the list instead of dropping them on every sync (#79).
        const existingFolders = new Map(
          candidatesRef.current.map((c) => [c.id, c.folders]),
        )
        setCandidatesList(
          candsRes.data.candidates.map((record) => {
            const mapped = mapApiCandidate(record)
            const folders = existingFolders.get(mapped.id)
            return folders ? { ...mapped, folders } : mapped
          }),
        )
      }
      if (Array.isArray(appsRes.data?.applications)) {
        setApplicationsList(appsRes.data.applications.map(mapApiApplication))
      }
      if (Array.isArray(resumesRes.data?.resumes)) {
        setResumeVersions(resumesRes.data.resumes.map(mapApiResume))
      }
    })()

    return () => {
      active = false
    }
  }, [user?.id, token, logout, refreshVersion])

  const addJob: AppStateContextValue["addJob"] = async (job) => {
    // Await the server before reporting success: the caller used to show a
    // success toast and navigate to a temporary id that then 404'd (#86/#87).
    const res = await apiRequest<{ job?: { id: string } }>("/api/jobs", {
      method: "POST",
      body: JSON.stringify({
        title: job.title,
        department: job.department,
        location: job.location,
        workMode: job.employmentType ? `${job.workMode || ""} · ${job.employmentType}` : job.workMode,
        salaryDisplay: job.salary,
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

    const created: ManagedJob = {
      ...job,
      id: res.data.job.id,
      applicants: 0,
      shortlisted: 0,
      age: "Just now",
    }
    setJobsList((prev) => [created, ...prev])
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
    if (candidatesList.some((c) => c.email.trim().toLowerCase() === email)) {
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
        void apiRequest<{ candidates?: ApiCandidateRecord[] }>(
          "/api/candidates",
          { method: "GET" },
        ).then((sync) => {
          if (Array.isArray(sync.data?.candidates)) {
            const folders = new Map(
              candidatesRef.current.map((c) => [c.id, c.folders]),
            )
            setCandidatesList(
              sync.data.candidates.map((record) => {
                const mapped = mapApiCandidate(record)
                const existing = folders.get(mapped.id)
                return existing ? { ...mapped, folders: existing } : mapped
              }),
            )
          }
        })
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
    updateChannel.current?.postMessage("refresh")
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
      void apiRequest(`/api/candidates/${encodeURIComponent(id)}/notes`, {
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
        } else if (applicationId) {
          setApplicationsList((prev) => prev.map((app) => app.id === applicationId
            ? { ...app, notes: [trimmed, ...(app.notes || [])] } : app))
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
        screeningAnswers,
      }),
    })
      if (res.data?.application?.id) {
        setApplicationsList((prev) =>
          prev.map((a) =>
            a.id === tempId ? { ...a, id: res.data!.application!.id } : a,
          ),
        )
        updateChannel.current?.postMessage("refresh")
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

  const withdrawApplication = (id: string) => {
    if (id.startsWith("app-")) {
      setSyncError("Wait for this application to finish saving before withdrawing it.")
      return
    }
    void apiRequest(`/api/applications/${encodeURIComponent(id)}`, { method: "DELETE" }).then((res) => {
      if (res.error) {
        setSyncError(`Failed to withdraw application: ${res.error}`)
        return
      }
      updateChannel.current?.postMessage("refresh")
      setApplicationsList((prev) => prev.map((app) => app.id === id
        ? { ...app, rawStage: "Withdrawn", stage: "Withdrawn", stageChangedAt: new Date().toISOString(), updatedText: "Application withdrawn", updatedAgo: "Updated just now" }
        : app))
    })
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

    const previous = profileRef.current
    for (const key of Object.keys(payload)) {
      // Preserve the first pre-edit value for each key during the debounce window
      if (!(key in pendingProfileRollback.current)) {
        pendingProfileRollback.current[key] = previous[key as keyof CandidateSelfProfile]
      }
    }
    setCandidateProfile((prev) => ({ ...prev, ...patch }))

    pendingProfilePatch.current = { ...pendingProfilePatch.current, ...payload }

    const flush = async (): Promise<{ ok: boolean; error?: string }> => {
      const merged = pendingProfilePatch.current
      const rollbackSnapshot = pendingProfileRollback.current
      pendingProfilePatch.current = {}
      pendingProfileRollback.current = {}
      if (Object.keys(merged).length === 0) return { ok: true }
      const res = await apiRequest<{ profile?: Partial<CandidateSelfProfile> }>("/api/candidates/me", {
        method: "PATCH",
        body: JSON.stringify(merged),
      })
      if (res.error) {
        // Restore each failed field to its original pre-debounce value (#81).
        setSyncError(`Failed to save profile: ${res.error}`)
        setCandidateProfile((current) => ({
          ...current,
          ...Object.fromEntries(
            Object.keys(merged).map((key) => [key, rollbackSnapshot[key]]),
          ),
        }))
        return { ok: false, error: res.error }
      }
      updateChannel.current?.postMessage("refresh")
      if (res.data?.profile) {
        setCandidateProfile((current) => ({ ...current, ...res.data!.profile }))
      }
      return { ok: true }
    }

    if (options?.immediate) {
      if (profileSaveTimer.current) {
        clearTimeout(profileSaveTimer.current)
        profileSaveTimer.current = null
      }
      return flush()
    }

    // Debounce keystroke-level saves so a typing burst is one request.
    if (profileSaveTimer.current) clearTimeout(profileSaveTimer.current)
    profileSaveTimer.current = setTimeout(() => {
      void flush()
    }, 500)
    return { ok: true }
  }

  return (
    <AppStateContext.Provider
      value={{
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

export function useAppState() {
  const ctx = useContext(AppStateContext)
  if (!ctx) {
    throw new Error("useAppState must be used inside AppStateProvider")
  }
  return ctx
}

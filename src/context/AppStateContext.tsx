import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useAuth } from "./AuthContext"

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
  experience?: string
  skills?: string[]
  description?: string
  hiringManager?: string
  screeningQuestions?: string[]
  autoShortlistThreshold?: number
}

export interface ManagedCandidate {
  id: string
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
  jobTitle: string
  company: string
  companyInitials: string
  location: string
  salary: string
  stage: "Applied" | "Under review" | "Screening" | "Shortlisted" | "Interview" | "Offer"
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
const AUTH_TOKEN_KEY = "tn-auth-token"

function getAuthToken(): string | null {
  try {
    const token = localStorage.getItem(AUTH_TOKEN_KEY)
    if (!token || token.startsWith("demo-local-")) return null
    return token
  } catch {
    return null
  }
}

interface ApiResult<T> {
  data: T | null
  error: string | null
  status?: number
}

async function apiRequest<T>(
  path: string,
  options: RequestInit,
): Promise<ApiResult<T>> {
  const token = getAuthToken()
  if (!token) return { data: null, error: "Not authenticated", status: 401 }
  try {
    const res = await fetch(path, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        ...(options.headers || {}),
      },
    })
    const rawText = await res.text()
    if (!res.ok) {
      let message = `Request failed (HTTP ${res.status})`
      try {
        const body = rawText ? (JSON.parse(rawText) as { error?: string }) : {}
        if (body?.error) message = body.error
      } catch {
        // ignore non-JSON error body
      }
      return { data: null, error: message, status: res.status }
    }
    if (!rawText) return { data: {} as T, error: null, status: res.status }
    return { data: JSON.parse(rawText) as T, error: null, status: res.status }
  } catch (err) {
    return {
      data: null,
      error: err instanceof Error ? err.message : "Network error",
    }
  }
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
  type?: string | null
  status?: string | null
  description?: string | null
  skills?: string[] | null
  screeningQuestions?: string[] | null
  autoShortlistThreshold?: number | null
  createdAt?: string | null
  organization?: { id: string; name: string } | null
  _count?: { applications: number } | null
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
    stage?: string | null
    matchScore?: number | null
    notes?: string[] | null
    notesJson?: unknown[] | null
    job?: { title?: string | null } | null
  }[] | null
}

interface ApiApplicationRecord {
  id: string
  stage?: string | null
  coverNote?: string | null
  createdAt?: string | null
  updatedAt?: string | null
  job?: {
    title?: string | null
    location?: string | null
    salaryDisplay?: string | null
    organization?: { name?: string | null } | null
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
  const s = (status || "ACTIVE").toUpperCase()
  if (s === "DRAFT") return "Draft"
  if (s === "CLOSED") return "Closed"
  if (s === "PAUSED") return "Paused"
  return "Active"
}

function mapJobType(type?: string | null): ManagedJob["type"] {
  const t = (type || "STANDARD").toLowerCase()
  if (t === "hot" || t === "smb" || t === "internship") return t
  return "standard"
}

function mapApplicationStage(stage?: string | null): CandidateApplication["stage"] {
  const s = (stage || "APPLIED").toUpperCase()
  if (s === "UNDER_REVIEW") return "Under review"
  if (s === "SCREENING") return "Screening"
  if (s === "SHORTLISTED") return "Shortlisted"
  if (s === "INTERVIEW") return "Interview"
  if (s === "OFFER") return "Offer"
  return "Applied"
}

function mapApiJob(j: ApiJobRecord): ManagedJob {
  const created = j.createdAt ? new Date(j.createdAt) : null
  const ageDays = created
    ? Math.max(0, Math.floor((Date.now() - created.getTime()) / (1000 * 60 * 60 * 24)))
    : 0
  return {
    id: j.id,
    title: j.title,
    company: j.organization?.name || "Organization",
    department: j.department || "General",
    location: j.location || "Remote",
    applicants: j._count?.applications ?? 0,
    shortlisted: 0,
    status: mapJobStatus(j.status),
    age: ageDays === 0 ? "Today" : `${ageDays}d`,
    salary: j.salaryDisplay || "Competitive",
    type: mapJobType(j.type),
    workMode: j.workMode || "Hybrid",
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
    name: c.user?.fullName || "Candidate",
    role: c.headline || latestApp?.job?.title || "Candidate",
    city: c.city || "",
    exp: c.experienceYears != null ? `${c.experienceYears} years` : "—",
    match,
    skills: c.skills || [],
    stage,
    source: "MakersCorner",
    notice: c.noticePeriod || "",
    email: c.user?.email || "",
    phone: "",
    currentCtc: c.currentCtc || "",
    expectedCtc: c.expectedCtc || "",
    resumeFile: c.resumes?.[0]?.fileName || "",
    summary: c.summary || "",
    compatibilityScores: match > 0 ? [match, match, match, match] : [],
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
    : "Recently"
  return {
    id: a.id,
    jobTitle: a.job?.title || "Role",
    company,
    companyInitials: initials || "TN",
    location: a.job?.location || "",
    salary: a.job?.salaryDisplay || "Competitive",
    stage: mapApplicationStage(a.stage),
    appliedDate,
    updatedText: `Stage: ${mapApplicationStage(a.stage)}`,
    updatedAgo: "Synced",
    resumeUsed: a.resume?.title || a.resume?.fileName || "Default Resume",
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
      : "Recently",
    fileSize: r.fileSize || "1.0 MB",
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
  addJob: (job: Omit<ManagedJob, "id" | "applicants" | "shortlisted" | "age">) => ManagedJob
  updateJobStatus: (id: string, status: ManagedJob["status"]) => void
  candidatesList: ManagedCandidate[]
  addCandidate: (cand: Omit<ManagedCandidate, "id" | "compatibilityScores" | "evidenceCards" | "timeline" | "notes" | "folders">) => ManagedCandidate | null
  updateCandidateStage: (id: string, stage: string) => void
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
  }) => CandidateApplication
  withdrawApplication: (id: string) => void
  resumeVersions: ResumeVersion[]
  setResumeVersions: (versions: ResumeVersion[]) => void
  candidateProfile: CandidateSelfProfile
  updateCandidateProfile: (patch: Partial<CandidateSelfProfile>) => void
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
        const res = await fetch("/api/jobs", { headers })
        if (res.ok) {
          const data = (await res.json()) as { jobs?: ApiJobRecord[] }
          if (active && Array.isArray(data.jobs)) {
            setJobsList(data.jobs.map(mapApiJob))
          }
        }
      } catch {
        // API or PostgreSQL offline
      }

      if (!token) return

      if (user?.role === "CANDIDATE") {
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

      const [candsRes, appsRes, resumesRes] = await Promise.all([
        apiRequest<{ candidates?: ApiCandidateRecord[] }>("/api/candidates", { method: "GET" }),
        apiRequest<{ applications?: ApiApplicationRecord[] }>("/api/applications", { method: "GET" }),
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
        setCandidatesList(candsRes.data.candidates.map(mapApiCandidate))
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
  }, [user?.id, token, logout])

  const addJob: AppStateContextValue["addJob"] = (job) => {
    const tempId = `job-${Date.now()}`
    const created: ManagedJob = {
      ...job,
      id: tempId,
      applicants: 0,
      shortlisted: 0,
      age: "Just now",
    }
    setJobsList((prev) => [created, ...prev])

    void apiRequest<{ job?: { id: string } }>("/api/jobs", {
      method: "POST",
      body: JSON.stringify({
        title: job.title,
        department: job.department,
        location: job.location,
        workMode: job.workMode,
        salaryDisplay: job.salary,
        experience: job.experience,
        hiringManager: job.hiringManager,
        type: job.type,
        status: job.status,
        description: job.description,
        skills: job.skills,
        screeningQuestions: job.screeningQuestions,
        autoShortlistThreshold: job.autoShortlistThreshold,
      }),
    }).then((res) => {
      if (res.data?.job?.id) {
        setJobsList((prev) =>
          prev.map((j) => (j.id === tempId ? { ...j, id: res.data!.job!.id } : j)),
        )
      } else if (res.error) {
        setSyncError(`Failed to save job "${job.title}": ${res.error}`)
        setJobsList((prev) => prev.filter((j) => j.id !== tempId))
      }
    })

    return created
  }

  const updateJobStatus = (id: string, status: ManagedJob["status"]) => {
    let previous: ManagedJob["status"] | undefined
    setJobsList((prev) =>
      prev.map((j) => {
        if (j.id !== id) return j
        previous = j.status
        return { ...j, status }
      }),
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
      compatibilityScores: [cand.match, Math.max(70, cand.match - 4), 85, 90],
      evidenceCards: [
        { title: "Role Alignment", detail: `Matched against ${cand.role} requirements`, badge: `${cand.match}% Match` },
        { title: "Core Skills", detail: cand.skills.join(", "), badge: "Verified" },
      ],
      timeline: [
        { company: "Current Org", role: cand.role, period: "Present", highlight: `${cand.exp} total experience` },
      ],
      notes: [],
      folders: ["New Sourced"],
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
      } else if (res.error) {
        setSyncError(`Failed to add candidate "${cand.name}": ${res.error}`)
        setCandidatesList((prev) => prev.filter((c) => c.id !== tempId))
      }
    })

    return created
  }

  const updateCandidateStage = (id: string, stage: string) => {
    const previous = candidatesList.find((c) => c.id === id)?.stage
    setCandidatesList((prev) =>
      prev.map((c) => (c.id === id ? { ...c, stage } : c)),
    )

    if (!id.startsWith("cand-")) {
      void apiRequest(`/api/candidates/${encodeURIComponent(id)}/stage`, {
        method: "PATCH",
        body: JSON.stringify({ stage }),
      }).then((res) => {
        if (res.error && previous !== undefined) {
          setSyncError(`Failed to update stage: ${res.error}`)
          setCandidatesList((prev) =>
            prev.map((c) => (c.id === id ? { ...c, stage: previous } : c)),
          )
        }
      })
    }
  }

  const addCandidateNote = (id: string, note: string) => {
    if (!note.trim()) return
    const trimmed = note.trim()
    setCandidatesList((prev) =>
      prev.map((c) =>
        c.id === id ? { ...c, notes: [trimmed, ...c.notes] } : c,
      ),
    )

    if (!id.startsWith("cand-")) {
      void apiRequest(`/api/candidates/${encodeURIComponent(id)}/notes`, {
        method: "POST",
        body: JSON.stringify({ note: trimmed }),
      }).then((res) => {
        if (res.error) {
          setSyncError(`Failed to save note: ${res.error}`)
          setCandidatesList((prev) =>
            prev.map((c) => {
              if (c.id !== id) return c
              const idx = c.notes.indexOf(trimmed)
              if (idx < 0) return c
              const nextNotes = [...c.notes]
              nextNotes.splice(idx, 1)
              return { ...c, notes: nextNotes }
            }),
          )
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

  const submitApplication: AppStateContextValue["submitApplication"] = ({
    jobId,
    jobTitle,
    company,
    location,
    salary = "Competitive",
    resumeId,
    resumeUsed,
    coverNote,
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
    const matchedJob = jobsList.find(
      (j) => (jobId && j.id === jobId) || (!jobId && j.title.toLowerCase() === jobTitle.toLowerCase()),
    )
    const targetJobId = jobId || matchedJob?.id
    setApplicationsList((prev) => [created, ...prev])
    setJobsList((prev) =>
      prev.map((j) =>
        targetJobId ? (j.id === targetJobId ? { ...j, applicants: j.applicants + 1 } : j) : j,
      ),
    )

    void apiRequest<{ application?: { id: string } }>("/api/applications", {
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
      }),
    }).then((res) => {
      if (res.data?.application?.id) {
        setApplicationsList((prev) =>
          prev.map((a) =>
            a.id === tempId ? { ...a, id: res.data!.application!.id } : a,
          ),
        )
      } else if (res.error) {
        setSyncError(`Application failed: ${res.error}`)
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
    })

    return created
  }

  const withdrawApplication = (id: string) => {
    const removedIndex = applicationsList.findIndex((a) => a.id === id)
    const removed = removedIndex >= 0 ? applicationsList[removedIndex] : undefined
    setApplicationsList((prev) => prev.filter((a) => a.id !== id))

    if (!id.startsWith("app-")) {
      void apiRequest(`/api/applications/${encodeURIComponent(id)}`, {
        method: "DELETE",
      }).then((res) => {
        if (res.error && removed) {
          setSyncError(`Failed to withdraw application: ${res.error}`)
          setApplicationsList((prev) => {
            if (prev.some((a) => a.id === removed.id)) return prev
            const copy = [...prev]
            copy.splice(Math.min(removedIndex, copy.length), 0, removed)
            return copy
          })
        }
      })
    }
  }

  const updateCandidateProfile = (patch: Partial<CandidateSelfProfile>) => {
    setCandidateProfile((prev) => ({ ...prev, ...patch }))
    if (token && user?.role === "CANDIDATE") {
      void apiRequest("/api/candidates/me", {
        method: "PATCH",
        body: JSON.stringify(patch),
      }).then((res) => {
        if (res.error) {
          setSyncError(`Failed to save profile: ${res.error}`)
        }
      })
    }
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

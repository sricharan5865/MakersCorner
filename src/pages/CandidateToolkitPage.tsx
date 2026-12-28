import { useEffect, useMemo, useState } from "react"
import { CandidateExtrasPanel } from "../components/PersonaExtrasPanels"
import {
  Bell,
  Briefcase,
  Calculator,
  Copy,
  Download,
  Globe,
  Mic,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react"
import { Badge, Button, Card, EmptyState, Input, Select } from "../components/ui"
import {
  CountUp,
  FormTick,
  SendToSentButton,
  SkeletonCard,
  SlidingTabs,
} from "../components/MotionPrimitives"
import { useAuth } from "../context/AuthContext"
import { useAppState } from "../context/AppStateContext"
import { fetchWithTimeout } from "../lib/apiClient"
import { candidateWorkspaceRequest, type ExternalApplication } from "../lib/candidateWorkspace"
import { VideoInterviewPractice } from "../components/VideoInterviewPractice"
import { VoiceMockInterviewPanel } from "../components/VoiceMockInterviewPanel"
import { CandidateReferrals } from "../components/CandidateReferrals"
import { RecruitmentCommunity } from "../components/RecruitmentCommunity"
import { CareerPlanWorkspace } from "../components/CareerPlanWorkspace"

type ExternalApp = ExternalApplication

type JobAlert = {
  id: string
  keywords: string
  location: string
  workMode: string | null
  isActive: boolean
}

type DigestJob = {
  id: string
  title: string
  location: string
  workMode: string
  salaryDisplay: string
  matchCount: number
  organization: { name: string }
}

// MC-172 & MC-173 local-only state types
type TargetMilestoneCredit = {
  id: string
  title: string
  completed: boolean
  originJobTitle: string
}

type RecommendationAnnotation = {
  id: string
  text: string
  status: "completed" | "irrelevant"
  reason: string
  annotatedAt: string
}

// MC-177, MC-178, MC-180 local-only types
type PracticeAnswer = {
  id: string
  question: string
  answer: string
  selected: boolean
  savedAt: string
}

type SkillGoalWorkSample = {
  id: string
  skill: string
  sampleDesc: string
  sampleDone: boolean
  reviewNotes: string
  reviewDone: boolean
}

type ReqChangeEntry = {
  id: string
  jobId: string
  change: string
  date: string
}

function readToolkitJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeToolkitJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // ignore storage quota errors
  }
}

const TOOLKIT_TABS = [
  { id: "ai-coach", label: "AI Coach & Voice" },
  { id: "video", label: "Video Practice" },
  { id: "salary", label: "CTC & Salary" },
  { id: "tracker", label: "External Tracker" },
  { id: "referrals", label: "Referrals" },
  { id: "community", label: "Community" },
  { id: "plan", label: "Career Plan" },
  { id: "alerts", label: "Alerts & Digest" },
  { id: "passport", label: "Skills Passport" },
] as const

type ToolkitTab = (typeof TOOLKIT_TABS)[number]["id"]

const LANGUAGES = [
  { code: "English", label: "English" },
  { code: "Telugu (తెలుగు)", label: "తెలుగు" },
  { code: "Hindi (हिन्दी)", label: "हिन्दी" },
  { code: "Tamil (தமிழ்)", label: "தமிழ்" },
  { code: "Kannada (ಕನ್ನಡ)", label: "ಕನ್ನಡ" },
]

/** Indian FY 2025-26 New Tax Regime slab calculation (indicative) */
function computeIndianTax(taxableIncome: number): number {
  const slabs: Array<[number, number]> = [
    [400000, 0],
    [800000, 0.05],
    [1200000, 0.1],
    [1600000, 0.15],
    [2000000, 0.2],
    [2400000, 0.25],
    [Infinity, 0.3],
  ]
  if (taxableIncome <= 1200000) return 0 // Section 87A rebate up to ₹12L
  let tax = 0
  let prev = 0
  for (const [limit, rate] of slabs) {
    if (taxableIncome <= prev) break
    const portion = Math.min(taxableIncome, limit) - prev
    tax += portion * rate
    prev = limit
  }
  // Section 87A marginal relief: tax (before cess) cannot exceed income above ₹12L.
  const excessOverRebate = taxableIncome - 1200000
  if (excessOverRebate < tax) {
    tax = excessOverRebate
  }
  return Math.round(tax * 1.04) // +4% cess
}

function extractRoleRequirements(jdText: string, profileSkills: string[]): string[] {
  const candidates = new Set<string>()
  const cleanedProfile = profileSkills.map((s) => s.trim()).filter(Boolean)
  for (const skill of cleanedProfile) candidates.add(skill)

  const lines = jdText
    .split(/\r?\n|;|•/)
    .map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter((l) => l.length >= 2 && l.length <= 60)

  const techKeywords = /\b(react|typescript|javascript|node\.?js|python|java|sql|postgres|postgresql|docker|kubernetes|aws|azure|gcp|graphql|rest|api|redis|git|ci\/cd|testing|system design|leadership|communication|agile|security|microservices|nextjs|next\.js|tailwind|html|css|prisma|mongodb|kafka|terraform|linux)\b/i
  for (const line of lines) {
    if (techKeywords.test(line)) {
      const m = line.match(techKeywords)
      if (m) candidates.add(m[0])
    } else if (/^[\w.+#/-]+(?:\s+[\w.+#/-]+){0,3}$/.test(line)) {
      candidates.add(line)
    }
  }
  return Array.from(candidates).slice(0, 16)
}

function linkQuestionsToRequirements(
  rawText: string,
  requirements: string[],
  fallbackRole: string,
): Array<{ question: string; requirement: string }> {
  const blocks = rawText
    .split(/\n(?=(?:Q\d+[:.)]|#?\d+[:.)])\s*)/i)
    .map((b) => b.trim())
    .filter((b) => b.length > 10 && /^(?:Q\d+[:.)]|\d+[:.)])/i.test(b))

  if (blocks.length === 0) return []
  return blocks.map((block) => {
    const tagMatch = block.match(/\[(?:skill|requirement|req)\s*:\s*([^\]]+)\]/i)
    if (tagMatch?.[1]?.trim()) {
      return { question: block, requirement: tagMatch[1].trim() }
    }
    const lower = block.toLowerCase()
    const matched = requirements.find((req) => req.length >= 2 && lower.includes(req.toLowerCase()))
    return { question: block, requirement: matched || fallbackRole }
  })
}

export function CandidateToolkitPage() {
  const { user, token } = useAuth()
  const { jobsList, candidateProfile, resumeVersions } = useAppState("jobs", "resumes", "profile")
  const [tab, setTab] = useState<ToolkitTab>(() => {
    const selected = new URLSearchParams(window.location.search).get("tab")
    return TOOLKIT_TABS.find((item) => item.id === selected)?.id || "ai-coach"
  })
  const [toast, setToast] = useState("")
  const [language, setLanguage] = useState("English")

  // AI Coach / Cover Letter / Roadmap / Negotiation / Voice Mock Interview
  const [coachMode, setCoachMode] = useState<
    "cover_letter" | "skills_gap" | "roadmap" | "negotiation" | "mock_interview"
  >("cover_letter")
  const [targetRole, setTargetRole] = useState("")
  const [jdText, setJdText] = useState("")
  const [selectedCvId, setSelectedCvId] = useState("")
  const [aiResult, setAiResult] = useState("")
  const [sendState, setSendState] = useState<"idle" | "sending" | "sent">("idle")
  const [listening, setListening] = useState(false)

  useEffect(() => {
    if (resumeVersions.length === 0) return
    setSelectedCvId((prev) =>
      resumeVersions.some((r) => r.id === prev)
        ? prev
        : resumeVersions.find((r) => r.isDefault)?.id || resumeVersions[0]?.id || "",
    )
  }, [resumeVersions])

  // CTC-to-Take-Home Calculator + Live Salary Insights
  const [ctcLakhs, setCtcLakhs] = useState(12)
  const [variablePct, setVariablePct] = useState(10)
  const [salaryInsights, setSalaryInsights] = useState<{
    sampleSize: number
    min: number | null
    median: number | null
    max: number | null
  } | null>(null)

  // External applications are synced to the candidate workspace.
  const storageKey = `tn-ext-apps-v1-${user?.id || "anon"}`
  const [extApps, setExtApps] = useState<ExternalApp[]>([])
  const [legacyApps, setLegacyApps] = useState<ExternalApp[]>([])
  const [trackerBusy, setTrackerBusy] = useState(false)
  const [trackerLoaded, setTrackerLoaded] = useState(false)
  const [extCompany, setExtCompany] = useState("")
  const [extRole, setExtRole] = useState("")
  const [extUrl, setExtUrl] = useState("")

  // Job Alerts, WhatsApp Alerts & Personalized Digest
  const [alerts, setAlerts] = useState<JobAlert[]>([])
  const [digest, setDigest] = useState<DigestJob[]>([])
  const [whatsappEnabled, setWhatsappEnabled] = useState(false)
  const [alertKeywords, setAlertKeywords] = useState("")
  const [alertLocation, setAlertLocation] = useState("")
  const [alertsLoading, setAlertsLoading] = useState(false)
  const [refreshingAvail, setRefreshingAvail] = useState(false)
  const [publicProfileId, setPublicProfileId] = useState("")
  const [profileLinkError, setProfileLinkError] = useState("")

  // MC-171, MC-172, MC-173 state (local-only where server schema lacks columns)
  const [savedJobIds, setSavedJobIds] = useState<string[]>([])
  const targetJobKey = `mc_career_target_job_${user?.id || "anon"}`
  const milestonesKey = `mc_career_credits_${user?.id || "anon"}`
  const recAnnotationsKey = `mc_rec_annotations_${user?.id || "anon"}`
  const [targetJobId, setTargetJobId] = useState<string>(() => readToolkitJson<string>(targetJobKey, ""))
  const [milestoneCredits, setMilestoneCredits] = useState<TargetMilestoneCredit[]>(() =>
    readToolkitJson<TargetMilestoneCredit[]>(milestonesKey, []),
  )
  const [newMilestoneTitle, setNewMilestoneTitle] = useState("")
  const [recAnnotations, setRecAnnotations] = useState<RecommendationAnnotation[]>(() =>
    readToolkitJson<RecommendationAnnotation[]>(recAnnotationsKey, []),
  )
  const [dismissDraftText, setDismissDraftText] = useState<string | null>(null)
  const [dismissDraftStatus, setDismissDraftStatus] = useState<"completed" | "irrelevant">("irrelevant")
  const [dismissDraftReason, setDismissDraftReason] = useState("")

  // MC-176: compare two target roles using shared evidence and weekly time budget
  const [compareRoleA, setCompareRoleA] = useState("")
  const [compareRoleB, setCompareRoleB] = useState("")
  const [weeklyHoursBudget, setWeeklyHoursBudget] = useState(8)

  // MC-177: self-authored practice answers export (no assistant transcript)
  const practiceAnswersKey = `mc_practice_answers_${user?.id || "anon"}`
  const [practiceAnswers, setPracticeAnswers] = useState<PracticeAnswer[]>(() =>
    readToolkitJson<PracticeAnswer[]>(practiceAnswersKey, []),
  )
  const [practiceQ, setPracticeQ] = useState("")
  const [practiceA, setPracticeA] = useState("")

  // MC-178: skill goal broken into one measurable work sample + review step
  const skillGoalsKey = `mc_skill_goals_${user?.id || "anon"}`
  const [skillGoals, setSkillGoals] = useState<SkillGoalWorkSample[]>(() =>
    readToolkitJson<SkillGoalWorkSample[]>(skillGoalsKey, []),
  )
  const [newGoalSkill, setNewGoalSkill] = useState("")
  const [newGoalSample, setNewGoalSample] = useState("")

  // MC-179: salary guidance filters & sample size label
  const [salaryCity, setSalaryCity] = useState("")
  const [salaryExpRange, setSalaryExpRange] = useState("")

  // MC-180: requirement change log for saved career goal
  const reqChangeLogKey = `mc_req_changelog_${user?.id || "anon"}`
  const [reqChanges, setReqChanges] = useState<ReqChangeEntry[]>(() =>
    readToolkitJson<ReqChangeEntry[]>(reqChangeLogKey, []),
  )
  const [newReqInput, setNewReqInput] = useState("")

  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

  useEffect(() => {
    setTargetJobId(readToolkitJson<string>(targetJobKey, ""))
    setMilestoneCredits(readToolkitJson<TargetMilestoneCredit[]>(milestonesKey, []))
    setRecAnnotations(readToolkitJson<RecommendationAnnotation[]>(recAnnotationsKey, []))
    setPracticeAnswers(readToolkitJson<PracticeAnswer[]>(practiceAnswersKey, []))
    setSkillGoals(readToolkitJson<SkillGoalWorkSample[]>(skillGoalsKey, []))
    setReqChanges(readToolkitJson<ReqChangeEntry[]>(reqChangeLogKey, []))
  }, [targetJobKey, milestonesKey, recAnnotationsKey, practiceAnswersKey, skillGoalsKey, reqChangeLogKey])

  useEffect(() => {
    if (tab !== "plan" || !user) return
    let active = true
    void fetchWithTimeout("/api/candidates/me/saved-jobs", {
      credentials: "include",
      headers: authHeaders,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { savedJobIds?: string[] } | null) => {
        if (active && Array.isArray(data?.savedJobIds)) setSavedJobIds(data.savedJobIds)
      })
      .catch(() => {
        // non-blocking
      })
    return () => { active = false }
  }, [tab, token, user?.id])

  useEffect(() => {
    let active = true
    setPublicProfileId("")
    setProfileLinkError("")
    if (tab === "passport" && user) {
      void fetchWithTimeout("/api/candidates/me", {
        credentials: "include",
        headers: authHeaders,
      })
        .then((res) => { if (!res.ok) throw new Error("Unable to load profile link."); return res.json() })
        .then((data: { profile?: { id?: string } } | null) => {
          if (active) {
            setPublicProfileId(data?.profile?.id || "")
            if (!data?.profile?.id) setProfileLinkError("Save your candidate profile to create a shareable link.")
          }
        })
        .catch(() => { if (active) setProfileLinkError("Unable to load your profile link. Please try again.") })
    }
    return () => { active = false }
  }, [tab, token, user?.id])

  useEffect(() => {
    if (tab !== "tracker" || !user?.id) return
    let active = true
    setTrackerLoaded(false)
    try {
      const raw = localStorage.getItem(storageKey)
      const parsed: unknown = raw ? JSON.parse(raw) : []
      setLegacyApps(Array.isArray(parsed) ? parsed as ExternalApp[] : [])
    } catch { setLegacyApps([]) }
    void candidateWorkspaceRequest<{ applications: ExternalApp[] }>("external-applications")
      .then((data) => { if (active) { setExtApps(data.applications); setTrackerLoaded(true) } })
      .catch((err: unknown) => {
        if (active) setToast(err instanceof Error ? err.message : "Unable to load external applications.")
      })
    return () => { active = false }
  }, [tab, user?.id, storageKey])

  useEffect(() => {
    const controller = new AbortController()
    if (tab === "salary") {
      const params = new URLSearchParams()
      if (targetRole.trim()) params.set("q", targetRole.trim())
      if (salaryCity.trim()) params.set("city", salaryCity.trim())
      if (salaryExpRange.trim()) params.set("experience", salaryExpRange.trim())
      void fetch(`/api/crms/salary-insights?${params.toString()}`, {
        credentials: "include",
        headers: authHeaders,
        signal: controller.signal,
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && !controller.signal.aborted) setSalaryInsights(d)
        })
        .catch((err) => {
          if (!controller.signal.aborted) console.warn("[CandidateToolkitPage] load salary insights failed", err)
        })
    }
    if (tab === "alerts") {
      setAlertsLoading(true)
      void Promise.all([
        fetch("/api/crms/job-alerts", { credentials: "include", headers: authHeaders, signal: controller.signal }).then((r) =>
          r.ok ? r.json() : { alerts: [] },
        ),
        fetch("/api/crms/job-digest", { credentials: "include", headers: authHeaders, signal: controller.signal }).then((r) =>
          r.ok ? r.json() : { jobs: [] },
        ),
        fetch("/api/crms/notification-preferences", {
          credentials: "include",
          headers: authHeaders,
          signal: controller.signal,
        }).then((r) => (r.ok ? r.json() : null)),
      ])
        .then(([aData, dData, pData]) => {
          if (controller.signal.aborted) return
          setAlerts(Array.isArray(aData.alerts) ? aData.alerts : [])
          setDigest(Array.isArray(dData.jobs) ? dData.jobs : [])
          if (pData?.preferences) setWhatsappEnabled(Boolean(pData.preferences.whatsappEnabled))
        })
        .catch((err) => {
          if (!controller.signal.aborted) console.warn("[CandidateToolkitPage] load alerts/digest failed", err)
        })
        .finally(() => {
          if (!controller.signal.aborted) setAlertsLoading(false)
        })
    }
    return () => controller.abort()
  }, [tab, token, targetRole, salaryCity, salaryExpRange])

  const breakdown = useMemo(() => {
    const annualCtc = Math.max(0, ctcLakhs) * 100_000
    const variable = annualCtc * (Math.min(50, Math.max(0, variablePct)) / 100)
    const fixed = annualCtc - variable
    const basic = fixed * 0.45
    const pfAnnual = Math.min(basic * 0.12, 21_600)
    const gratuity = basic * 0.0481
    const taxable = Math.max(0, fixed - 75_000)
    const taxAnnual = computeIndianTax(taxable)
    const profTax = 2_400
    const netAnnual = Math.max(0, fixed - pfAnnual - gratuity - taxAnnual - profTax)
    const monthlyInHand = Math.round(netAnnual / 12)
    return { annualCtc, fixed, variable, pfAnnual, taxAnnual, gratuity, monthlyInHand }
  }, [ctcLakhs, variablePct])

  const runAiCoach = async () => {
    setSendState("sending")
    setAiResult("")
    const roleLabel = targetRole.trim() || candidateProfile.headline || "Software Engineer"
    // Candidate R4: Fetch the selected résumé's actual extractedText (fallback to summary).
    const activeResume =
      resumeVersions.find((r) => r.id === selectedCvId) ||
      resumeVersions.find((r) => r.isDefault) ||
      resumeVersions[0] ||
      null
    let realResumeText = activeResume?.summary?.trim() || candidateProfile.summary?.trim() || ""
    if (activeResume && !activeResume.id.startsWith("cv-ver-")) {
      try {
        const cvRes = await fetchWithTimeout(`/api/resumes/${encodeURIComponent(activeResume.id)}`, {
          credentials: "include",
          headers: authHeaders,
        })
        if (cvRes.ok) {
          const cvData = (await cvRes.json()) as { resume?: { extractedText?: string; summary?: string } }
          const fetchedText = cvData.resume?.extractedText?.trim() || cvData.resume?.summary?.trim() || ""
          if (fetchedText) realResumeText = fetchedText
        }
      } catch {
        // Fall back to summary if resume text fetch fails.
      }
    }
    const resumeExcerpt = realResumeText.slice(0, 2800)
    const resumeContext = resumeExcerpt
      ? `\nSelected résumé (${activeResume?.title || "Active CV"}) excerpt:\n${resumeExcerpt}\n`
      : ""
    // MC-173: instruct assistant to omit completed or irrelevant items previously annotated
    const omittedText = recAnnotations
      .slice(0, 15)
      .map((a) => `- "${a.text}" (${a.status}: ${a.reason || "dismissed"})`)
      .join("\n")
    const omissionClause = omittedText
      ? `\nOmit the following previously completed or irrelevant recommendations:\n${omittedText}`
      : ""
    const promptMap: Record<typeof coachMode, string> = {
      cover_letter: `Write a crisp, tailored cover letter in ${language} for "${roleLabel}" using skills: ${candidateProfile.skills.join(", ")}.${resumeContext}JD context: ${jdText.slice(0, 1200)}`,
      skills_gap: `Analyze my skills gap and CV improvements in ${language} for "${roleLabel}". My skills: ${candidateProfile.skills.join(", ")}.${resumeContext}Reference specific lines or gaps from my résumé above and recommend top 5 concrete CV edits & skills. JD: ${jdText.slice(0, 1200)}${omissionClause}`,
      roadmap: `Create a 90-day career roadmap in ${language} to land "${roleLabel}" starting from skills: ${candidateProfile.skills.join(", ")}.${resumeContext}${omissionClause}`,
      negotiation: `Give me salary negotiation coaching & exact scripts in ${language} for "${roleLabel}" targeting ${candidateProfile.expectedCtc || `${ctcLakhs} LPA`}.${resumeContext}`,
      mock_interview: `Ask me 5 realistic technical + behavioral mock interview questions in ${language} for "${roleLabel}". Prefix each numbered question with [Skill: <exact requirement or skill from the active role>] so each question maps to a job requirement. Active role skills: ${candidateProfile.skills.join(", ")}.${resumeContext}JD context: ${jdText.slice(0, 1200)} Include brief evaluation tips.`,
    }
    try {
      const res = await fetchWithTimeout("/api/ai/career-assistant", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ prompt: promptMap[coachMode], role: roleLabel }),
      })
      const body = (await res.json().catch(() => ({}))) as { text?: string; error?: string }
      if (res.ok && body.text) {
        setAiResult(body.text)
        setSendState("sent")
      } else {
        setAiResult(
          body.error ||
            "AI provider is not configured yet. Ask your platform admin to enable an AI key in Global Settings.",
        )
        setSendState("idle")
      }
    } catch {
      setAiResult("Network error contacting AI assistant.")
      setSendState("idle")
    } finally {
      setTimeout(() => setSendState("idle"), 1800)
    }
  }

  const activeRoleRequirements = useMemo(
    () => extractRoleRequirements(jdText, candidateProfile.skills),
    [jdText, candidateProfile.skills],
  )

  // MC-171: shared skill gaps (>= 2 saved jobs) vs role-specific gaps (1 saved job)
  const savedJobGapAnalysis = useMemo(() => {
    const profileSkillSet = new Set(
      (candidateProfile.skills || []).map((s) => s.trim().toLowerCase()).filter(Boolean),
    )
    const savedJobs = jobsList.filter((j) => savedJobIds.includes(j.id))
    const skillToJobs = new Map<string, { display: string; jobs: string[] }>()
    for (const job of savedJobs) {
      const uniqueJobSkills = new Set((job.skills || []).map((s) => s.trim()).filter(Boolean))
      for (const skill of uniqueJobSkills) {
        const key = skill.toLowerCase()
        if (profileSkillSet.has(key)) continue
        const existing = skillToJobs.get(key)
        if (existing) existing.jobs.push(job.title)
        else skillToJobs.set(key, { display: skill, jobs: [job.title] })
      }
    }
    const shared = Array.from(skillToJobs.values())
      .filter((entry) => entry.jobs.length >= 2)
      .sort((a, b) => b.jobs.length - a.jobs.length)
    const perRole = savedJobs.map((job) => ({
      jobId: job.id,
      title: job.title,
      company: job.company,
      uniqueGaps: (job.skills || [])
        .map((s) => s.trim())
        .filter((s) => s && !profileSkillSet.has(s.toLowerCase()))
        .filter((s) => (skillToJobs.get(s.toLowerCase())?.jobs.length || 0) === 1),
    }))
    return { savedCount: savedJobs.length, shared, perRole }
  }, [jobsList, savedJobIds, candidateProfile.skills])

  // MC-172: detect closed target job and suggest active similar jobs with transferable milestones
  const selectedTargetJob = useMemo(
    () => jobsList.find((j) => j.id === targetJobId) || null,
    [jobsList, targetJobId],
  )
  const targetJobClosed = Boolean(targetJobId && (!selectedTargetJob || selectedTargetJob.status !== "Active"))
  const transferableSuggestions = useMemo(() => {
    if (!targetJobClosed) return []
    const baseSkills = new Set((selectedTargetJob?.skills || []).map((s) => s.trim().toLowerCase()).filter(Boolean))
    return jobsList
      .filter((j) => j.status === "Active" && j.id !== targetJobId)
      .map((j) => {
        const overlap = (j.skills || []).filter((s) => baseSkills.has(s.trim().toLowerCase()))
        return { job: j, overlap }
      })
      .sort((a, b) => b.overlap.length - a.overlap.length)
      .slice(0, 3)
  }, [targetJobClosed, selectedTargetJob, jobsList, targetJobId])

  const selectTargetJob = (id: string) => {
    setTargetJobId(id)
    writeToolkitJson(targetJobKey, id)
  }

  const switchTargetKeepingCredits = (newJobId: string, newJobTitle: string) => {
    setTargetJobId(newJobId)
    writeToolkitJson(targetJobKey, newJobId)
    const completedCount = milestoneCredits.filter((m) => m.completed).length
    setToast(`Switched target to "${newJobTitle}". ${completedCount} completed milestone(s) remain credited (local only).`)
  }

  const addMilestoneCredit = () => {
    const title = newMilestoneTitle.trim()
    if (!title) return
    const next: TargetMilestoneCredit[] = [
      ...milestoneCredits,
      {
        id: crypto.randomUUID(),
        title,
        completed: false,
        originJobTitle: selectedTargetJob?.title || targetRole || "Career plan",
      },
    ]
    setMilestoneCredits(next)
    writeToolkitJson(milestonesKey, next)
    setNewMilestoneTitle("")
  }

  const toggleMilestoneCredit = (id: string) => {
    const next = milestoneCredits.map((m) => (m.id === id ? { ...m, completed: !m.completed } : m))
    setMilestoneCredits(next)
    writeToolkitJson(milestonesKey, next)
  }

  // MC-176: compare two target roles sharing profile evidence and counting shared tasks once
  const roleComparison = useMemo(() => {
    const jobA = jobsList.find((j) => j.id === compareRoleA) || null
    const jobB = jobsList.find((j) => j.id === compareRoleB) || null
    if (!jobA || !jobB) return null
    const profileSet = new Set((candidateProfile.skills || []).map((s) => s.trim().toLowerCase()).filter(Boolean))
    const skillsA = new Map<string, string>()
    const skillsB = new Map<string, string>()
    ;(jobA.skills || []).forEach((s) => {
      const t = s.trim()
      if (t) skillsA.set(t.toLowerCase(), t)
    })
    ;(jobB.skills || []).forEach((s) => {
      const t = s.trim()
      if (t) skillsB.set(t.toLowerCase(), t)
    })
    const sharedMissing: string[] = []
    const onlyA: string[] = []
    const onlyB: string[] = []
    const covered: string[] = []
    const allKeys = new Set([...skillsA.keys(), ...skillsB.keys()])
    allKeys.forEach((k) => {
      const label = skillsA.get(k) || skillsB.get(k) || k
      if (profileSet.has(k)) {
        covered.push(label)
      } else if (skillsA.has(k) && skillsB.has(k)) {
        sharedMissing.push(label)
      } else if (skillsA.has(k)) {
        onlyA.push(label)
      } else {
        onlyB.push(label)
      }
    })
    const totalUniqueTasks = sharedMissing.length + onlyA.length + onlyB.length
    const hoursPerTask = totalUniqueTasks > 0 ? Math.max(0.5, Number((weeklyHoursBudget / totalUniqueTasks).toFixed(1))) : 0
    return { jobA, jobB, sharedMissing, onlyA, onlyB, covered, totalUniqueTasks, hoursPerTask }
  }, [jobsList, compareRoleA, compareRoleB, candidateProfile.skills, weeklyHoursBudget])

  // MC-177: save & export self-authored answers only (omits assistant transcript)
  const addPracticeAnswer = () => {
    if (!practiceQ.trim() || !practiceA.trim()) return
    const next: PracticeAnswer[] = [
      {
        id: crypto.randomUUID(),
        question: practiceQ.trim(),
        answer: practiceA.trim(),
        selected: true,
        savedAt: new Date().toISOString().slice(0, 10),
      },
      ...practiceAnswers,
    ]
    setPracticeAnswers(next)
    writeToolkitJson(practiceAnswersKey, next)
    setPracticeQ("")
    setPracticeA("")
    setToast("Saved self-authored practice answer (local only).")
  }

  const exportPracticeAnswers = () => {
    const chosen = practiceAnswers.filter((a) => a.selected)
    if (chosen.length === 0) {
      setToast("Select at least one self-authored answer to export.")
      return
    }
    const content = chosen
      .map((item, idx) => `${idx + 1}. Q: ${item.question}\n   A: ${item.answer}\n   (Saved: ${item.savedAt})`)
      .join("\n\n")
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = "my_practice_answers.txt"
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setToast(`Exported ${chosen.length} self-authored answer(s) without assistant chat history.`)
  }

  // MC-178: add & update skill goal work samples
  const addSkillGoal = () => {
    if (!newGoalSkill.trim() || !newGoalSample.trim()) return
    const next: SkillGoalWorkSample[] = [
      {
        id: crypto.randomUUID(),
        skill: newGoalSkill.trim(),
        sampleDesc: newGoalSample.trim(),
        sampleDone: false,
        reviewNotes: "",
        reviewDone: false,
      },
      ...skillGoals,
    ]
    setSkillGoals(next)
    writeToolkitJson(skillGoalsKey, next)
    setNewGoalSkill("")
    setNewGoalSample("")
  }

  // MC-180: record a dated requirement change without reopening completed milestones
  const recordRequirementChange = () => {
    const text = newReqInput.trim()
    if (!text) return
    const entry: ReqChangeEntry = {
      id: crypto.randomUUID(),
      jobId: targetJobId || "general",
      change: `Added requirement: ${text}`,
      date: new Date().toISOString().slice(0, 10),
    }
    const next = [entry, ...reqChanges]
    setReqChanges(next)
    writeToolkitJson(reqChangeLogKey, next)
    setNewReqInput("")
    setToast("Logged dated requirement change. Completed milestones remain closed (local only).")
  }

  // MC-173: extract actionable recommendation lines from AI Coach output & annotate
  const parsedRecommendations = useMemo(() => {
    if (!aiResult) return []
    const dismissedSet = new Set(recAnnotations.map((a) => a.text.toLowerCase()))
    return aiResult
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*•\d.)\s]+/, "").trim())
      .filter((line) => line.length >= 16 && line.length <= 220)
      .filter((line) => !dismissedSet.has(line.toLowerCase()))
      .slice(0, 8)
  }, [aiResult, recAnnotations])

  const saveRecommendationAnnotation = () => {
    if (!dismissDraftText) return
    const entry: RecommendationAnnotation = {
      id: crypto.randomUUID(),
      text: dismissDraftText,
      status: dismissDraftStatus,
      reason: dismissDraftReason.trim() || (dismissDraftStatus === "completed" ? "Already completed" : "Not relevant to my goal"),
      annotatedAt: new Date().toISOString(),
    }
    const next = [entry, ...recAnnotations]
    setRecAnnotations(next)
    writeToolkitJson(recAnnotationsKey, next)
    setDismissDraftText(null)
    setDismissDraftReason("")
    setToast(`Recommendation marked ${dismissDraftStatus}. It will be omitted from the next plan (local only).`)
  }

  const taggedPracticeQuestions = useMemo(
    () =>
      coachMode === "mock_interview" && aiResult
        ? linkQuestionsToRequirements(
            aiResult,
            activeRoleRequirements,
            targetRole.trim() || candidateProfile.headline || "General role fit",
          )
        : [],
    [coachMode, aiResult, activeRoleRequirements, targetRole, candidateProfile.headline],
  )

  const startVoicePrompt = () => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => unknown; webkitSpeechRecognition?: new () => unknown })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition
    if (!SpeechRec) {
      setToast("Voice input requires Chrome or Edge browser support.")
      return
    }
    const rec = new SpeechRec() as {
      lang: string
      onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void
      onerror: () => void
      onend: () => void
      start: () => void
    }
    rec.lang = "en-IN"
    setListening(true)
    rec.onresult = (e) => {
      const transcript = e.results[0]?.[0]?.transcript || ""
      setJdText((prev) => (prev ? `${prev}\n${transcript}` : transcript))
    }
    rec.onerror = () => setListening(false)
    rec.onend = () => setListening(false)
    rec.start()
  }

  const addExternalApp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!extCompany.trim() || !extRole.trim()) return
    setTrackerBusy(true)
    try {
      const { application } = await candidateWorkspaceRequest<{ application: ExternalApp }>("external-applications", "POST", {
        company: extCompany.trim(), role: extRole.trim(), url: extUrl.trim(),
        stage: "Applied", appliedAt: new Date().toISOString().slice(0, 10),
      })
      setExtApps((prev) => [application, ...prev])
      setExtCompany(""); setExtRole(""); setExtUrl("")
      setToast("External application added.")
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Unable to add external application.")
    } finally { setTrackerBusy(false) }
  }

  const changeExternalStage = async (id: string, stage: string) => {
    setTrackerBusy(true)
    try {
      await candidateWorkspaceRequest(`external-applications/${encodeURIComponent(id)}`, "PATCH", { stage })
      setExtApps((prev) => prev.map((item) => item.id === id ? { ...item, stage } : item))
      setToast("Application stage updated.")
    } catch (err) { setToast(err instanceof Error ? err.message : "Unable to update application.") }
    finally { setTrackerBusy(false) }
  }

  const removeExternalApp = async (id: string) => {
    setTrackerBusy(true)
    try {
      await candidateWorkspaceRequest(`external-applications/${encodeURIComponent(id)}`, "DELETE")
      setExtApps((prev) => prev.filter((item) => item.id !== id))
      setToast("External application removed.")
    } catch (err) { setToast(err instanceof Error ? err.message : "Unable to remove application.") }
    finally { setTrackerBusy(false) }
  }

  const importExternalApp = async (item: ExternalApp) => {
    setTrackerBusy(true)
    try {
      const { application } = await candidateWorkspaceRequest<{ application: ExternalApp }>("external-applications", "POST", {
        company: item.company, role: item.role, url: item.url, stage: item.stage, appliedAt: item.appliedAt,
      })
      setExtApps((prev) => [application, ...prev])
      const remaining = legacyApps.filter((entry) => entry.id !== item.id)
      setLegacyApps(remaining)
      try { localStorage.setItem(storageKey, JSON.stringify(remaining)) } catch { /* Existing local copy remains. */ }
      setToast("Local application imported.")
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Unable to import local application.")
    } finally { setTrackerBusy(false) }
  }

  const createAlert = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!alertKeywords.trim()) return
    try {
      const res = await fetchWithTimeout("/api/crms/job-alerts", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ keywords: alertKeywords.trim(), location: alertLocation.trim() }),
      })
      const body = await res.json().catch(() => ({}))
      if (res.ok && body.alert) {
        setAlerts((prev) => [body.alert, ...prev])
        setAlertKeywords("")
        setAlertLocation("")
        setToast("Job alert created.")
      } else {
        setToast(body.error || "Could not create alert.")
      }
    } catch {
      setToast("Network error while creating alert.")
    }
  }

  const deleteAlert = async (id: string) => {
    try {
      const res = await fetchWithTimeout(`/api/crms/job-alerts/${encodeURIComponent(id)}`, {
        method: "DELETE",
        credentials: "include",
        headers: authHeaders,
      })
      if (res.ok) setAlerts((prev) => prev.filter((a) => a.id !== id))
      else setToast("Could not delete alert.")
    } catch {
      setToast("Network error while deleting alert.")
    }
  }

  const toggleWhatsappAlerts = async (next: boolean) => {
    setWhatsappEnabled(next)
    try {
      const res = await fetchWithTimeout("/api/crms/notification-preferences", {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeaders },
        body: JSON.stringify({ whatsappEnabled: next }),
      })
      if (!res.ok) {
        setWhatsappEnabled(!next)
        setToast("Could not update WhatsApp preference.")
      } else {
        setToast(next ? "WhatsApp job alerts enabled." : "WhatsApp job alerts paused.")
      }
    } catch {
      setWhatsappEnabled(!next)
      setToast("Network error while updating WhatsApp preference.")
    }
  }

  const refreshAvailability = async () => {
    setRefreshingAvail(true)
    try {
      const res = await fetchWithTimeout("/api/crms/refresh-availability", {
        method: "POST",
        credentials: "include",
        headers: authHeaders,
      })
      setToast(
        res.ok
          ? "Availability refreshed — recruiters now see your profile as Active Today."
          : "Could not refresh availability.",
      )
    } catch {
      setToast("Network error while refreshing availability.")
    } finally {
      setRefreshingAvail(false)
    }
  }

  const exportPortablePassport = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      platform: "MakersCorner",
      fullName: candidateProfile.fullName || user?.fullName,
      headline: candidateProfile.headline,
      city: candidateProfile.city,
      noticePeriod: candidateProfile.noticePeriod,
      skills: candidateProfile.skills,
      certifications: candidateProfile.certifications,
      experience: candidateProfile.experience,
      resumes: resumeVersions.map((r) => ({ title: r.title, atsScore: r.atsScore, isDefault: r.isDefault })),
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = "makerscorner_skills_passport.json"
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setToast("Portable Skills Passport exported as JSON.")
  }

  const profileShareUrl = publicProfileId
    ? `${window.location.origin}/c/profile/${encodeURIComponent(publicProfileId)}`
    : ""

  return (
    <div className="space-y-6 max-w-6xl mx-auto px-4 py-2">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-4">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight text-gray-900">Career Toolkit</h1>
          <p className="text-xs text-gray-500 mt-1">
            AI cover letters, voice mock interviews, CTC-to-take-home calculator, external tracker, alerts &amp; portable skills passport.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <select
            aria-label="Assistant language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="input text-xs py-1.5"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>{l.label}</option>
            ))}
          </select>
          <Button variant="secondary" disabled={refreshingAvail} onClick={() => void refreshAvailability()}>
            <RefreshCw size={13} className={refreshingAvail ? "animate-spin" : ""} /> Refresh Availability
          </Button>
        </div>
      </div>

      {toast && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-2.5 text-xs font-medium text-sky-900 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2"><FormTick visible /> {toast}</span>
          <button type="button" onClick={() => setToast("")} className="font-bold cursor-pointer">×</button>
        </div>
      )}

      <SlidingTabs tabs={TOOLKIT_TABS} active={tab} onChange={setTab} className="w-full md:w-auto overflow-x-auto" />

      {tab === "video" && <VideoInterviewPractice />}
      {tab === "referrals" && <CandidateReferrals />}
      {tab === "community" && <RecruitmentCommunity audience="candidate" />}
      {tab === "plan" && (
        <div className="space-y-4">
          <CareerPlanWorkspace />
          {/* MC-171: Shared skill gaps across saved jobs vs individual role plans */}
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-gray-900">Saved-job skill gaps</h3>
              <span className="text-[11px] text-gray-500">
                {savedJobGapAnalysis.savedCount} saved {savedJobGapAnalysis.savedCount === 1 ? "job" : "jobs"} analyzed
              </span>
            </div>
            {savedJobGapAnalysis.savedCount === 0 ? (
              <p className="text-xs text-gray-500">
                Save jobs in the Marketplace to see skill gaps shared by at least two listings.
              </p>
            ) : (
              <div className="space-y-3">
                <div>
                  <h4 className="text-xs font-semibold text-gray-800 mb-1.5">
                    Shared gaps (missing in 2+ saved jobs)
                  </h4>
                  {savedJobGapAnalysis.shared.length === 0 ? (
                    <p className="text-xs text-gray-500">
                      No skill gaps appear across two or more saved jobs yet.
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2">
                      {savedJobGapAnalysis.shared.map((gap) => (
                        <span
                          key={gap.display}
                          title={`Needed by: ${gap.jobs.join(", ")}`}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900"
                        >
                          {gap.display}
                          <Badge tone="amber">{gap.jobs.length} jobs</Badge>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="space-y-2 border-t border-gray-100 pt-3">
                  <h4 className="text-xs font-semibold text-gray-800">
                    Individual role-specific gaps (unique to 1 saved job)
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {savedJobGapAnalysis.perRole.map((role) => (
                      <div key={role.jobId} className="rounded-lg border border-gray-200 bg-gray-50 p-3 text-xs space-y-1">
                        <strong className="text-gray-900 block">{role.title}</strong>
                        <span className="text-gray-500 block">{role.company}</span>
                        {role.uniqueGaps.length === 0 ? (
                          <p className="text-gray-500">No unique gaps for this role.</p>
                        ) : (
                          <div className="flex flex-wrap gap-1 pt-1">
                            {role.uniqueGaps.map((s) => (
                              <Badge key={s} tone="neutral">{s}</Badge>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </Card>

          {/* MC-172: Target job closure recalculation & transferable milestone credits */}
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-gray-900">Target job &amp; transferable milestones</h3>
              <span className="text-[11px] text-gray-500">Local only</span>
            </div>
            <label className="block text-xs font-medium text-gray-700">
              Target job
              <select
                className="input block w-full mt-1 text-xs"
                value={targetJobId}
                onChange={(e) => selectTargetJob(e.target.value)}
              >
                <option value="">Select a target job…</option>
                {jobsList.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title} · {j.company} ({j.status})
                  </option>
                ))}
              </select>
            </label>
            {targetJobClosed && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                <strong>Target job is closed — transferable goals suggested</strong>
                <p className="text-amber-800">
                  Switching to an active similar role keeps all {milestoneCredits.filter((m) => m.completed).length} completed milestone(s) credited.
                </p>
                {transferableSuggestions.length > 0 && (
                  <div className="space-y-1.5">
                    {transferableSuggestions.map(({ job, overlap }) => (
                      <div key={job.id} className="flex flex-wrap items-center justify-between gap-2 rounded bg-white border border-amber-200 px-2.5 py-2">
                        <span>
                          <strong>{job.title}</strong> · {job.company}{" "}
                          <span className="text-gray-500">
                            ({overlap.length} shared skill{overlap.length === 1 ? "" : "s"})
                          </span>
                        </span>
                        <Button
                          variant="secondary"
                          className="h-7 px-2 text-xs"
                          onClick={() => switchTargetKeepingCredits(job.id, job.title)}
                        >
                          Switch &amp; keep credits
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
            <div className="space-y-2">
              <div className="flex gap-2">
                <Input
                  placeholder="Add transferable milestone (e.g. Build REST API project)"
                  value={newMilestoneTitle}
                  onChange={(e) => setNewMilestoneTitle(e.target.value)}
                />
                <Button variant="secondary" onClick={addMilestoneCredit}>
                  <Plus size={13} /> Add
                </Button>
              </div>
              {milestoneCredits.length > 0 && (
                <ul className="space-y-1.5 text-xs">
                  {milestoneCredits.map((m) => (
                    <li key={m.id} className="flex items-center justify-between gap-2 rounded border border-gray-200 px-2.5 py-1.5">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={m.completed}
                          onChange={() => toggleMilestoneCredit(m.id)}
                        />
                        <span className={m.completed ? "line-through text-gray-500" : "text-gray-900"}>
                          {m.title}
                        </span>
                      </label>
                      <span className="text-[11px] text-gray-500">
                        {m.completed ? "Credited" : m.originJobTitle}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>

          {/* MC-173: Dismissed & completed recommendation annotations */}
          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-gray-900">Recommendation annotations</h3>
              <span className="text-[11px] text-gray-500">
                Omitted automatically on next AI plan (local only)
              </span>
            </div>
            {recAnnotations.length === 0 ? (
              <p className="text-xs text-gray-500">
                Generate a roadmap or skills gap plan in AI Coach to mark items as completed or irrelevant.
              </p>
            ) : (
              <ul className="space-y-1.5 text-xs">
                {recAnnotations.map((a) => (
                  <li key={a.id} className="rounded border border-gray-200 bg-gray-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <Badge tone={a.status === "completed" ? "green" : "neutral"}>
                        {a.status === "completed" ? "Completed" : "Irrelevant"}
                      </Badge>{" "}
                      <strong className="text-gray-900">{a.text}</strong>
                      <span className="block text-[11px] text-gray-500 mt-0.5">
                        Reason: {a.reason} · {new Date(a.annotatedAt).toLocaleDateString()}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* MC-176: Compare two target roles with shared evidence & time budget */}
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-gray-900">Compare two target roles</h3>
              <span className="text-[11px] text-gray-500">Shared tasks counted once</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <label className="font-medium text-gray-700">
                Role A
                <select className="input block w-full mt-1 text-xs" value={compareRoleA} onChange={(e) => setCompareRoleA(e.target.value)}>
                  <option value="">Select first role…</option>
                  {jobsList.map((j) => (
                    <option key={j.id} value={j.id}>{j.title} · {j.company}</option>
                  ))}
                </select>
              </label>
              <label className="font-medium text-gray-700">
                Role B
                <select className="input block w-full mt-1 text-xs" value={compareRoleB} onChange={(e) => setCompareRoleB(e.target.value)}>
                  <option value="">Select second role…</option>
                  {jobsList.map((j) => (
                    <option key={j.id} value={j.id}>{j.title} · {j.company}</option>
                  ))}
                </select>
              </label>
              <label className="font-medium text-gray-700">
                Weekly time budget (hours)
                <Input
                  type="number"
                  min={1}
                  max={60}
                  className="mt-1"
                  value={weeklyHoursBudget}
                  onChange={(e) => setWeeklyHoursBudget(Math.max(1, Number(e.target.value) || 1))}
                />
              </label>
            </div>
            {roleComparison ? (
              <div className="space-y-3 text-xs">
                <div className="flex flex-wrap gap-2">
                  <Badge tone="blue">{roleComparison.totalUniqueTasks} unique prep tasks total</Badge>
                  <Badge tone="green">{roleComparison.sharedMissing.length} shared (counted once)</Badge>
                  <Badge tone="neutral">~{roleComparison.hoursPerTask} hrs/task per week</Badge>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 space-y-1">
                    <strong className="text-emerald-900 block">Shared prep (counted once)</strong>
                    <p className="text-emerald-800">{roleComparison.sharedMissing.join(", ") || "None"}</p>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-1">
                    <strong className="text-gray-900 block">Only {roleComparison.jobA.title}</strong>
                    <p className="text-gray-700">{roleComparison.onlyA.join(", ") || "None"}</p>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-1">
                    <strong className="text-gray-900 block">Only {roleComparison.jobB.title}</strong>
                    <p className="text-gray-700">{roleComparison.onlyB.join(", ") || "None"}</p>
                  </div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-gray-500">Pick two roles to compare skill gaps using your current profile skills.</p>
            )}
          </Card>

          {/* MC-178: Skill goals with measurable work sample & review step */}
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-gray-900">Skill goal work samples &amp; reviews</h3>
              <span className="text-[11px] text-gray-500">Closes only when both steps recorded (local only)</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <Input placeholder="Skill goal (e.g. System Design)" value={newGoalSkill} onChange={(e) => setNewGoalSkill(e.target.value)} />
              <Input placeholder="Measurable work sample" value={newGoalSample} onChange={(e) => setNewGoalSample(e.target.value)} />
              <Button variant="secondary" onClick={addSkillGoal}><Plus size={13} /> Add goal</Button>
            </div>
            {skillGoals.length > 0 && (
              <div className="space-y-2 text-xs">
                {skillGoals.map((goal) => {
                  const closed = goal.sampleDone && goal.reviewDone && goal.reviewNotes.trim().length > 0
                  return (
                    <div key={goal.id} className="rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-gray-900">{goal.skill}</strong>
                        <Badge tone={closed ? "green" : "amber"}>
                          {closed ? "Closed (sample + review recorded)" : "In progress"}
                        </Badge>
                      </div>
                      <label className="flex items-center gap-2 cursor-pointer text-gray-700">
                        <input
                          type="checkbox"
                          checked={goal.sampleDone}
                          onChange={(e) => {
                            const next = skillGoals.map((g) => g.id === goal.id ? { ...g, sampleDone: e.target.checked } : g)
                            setSkillGoals(next)
                            writeToolkitJson(skillGoalsKey, next)
                          }}
                        />
                        Work sample complete: {goal.sampleDesc}
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <label className="flex items-center gap-2 cursor-pointer text-gray-700">
                          <input
                            type="checkbox"
                            checked={goal.reviewDone}
                            onChange={(e) => {
                              const next = skillGoals.map((g) => g.id === goal.id ? { ...g, reviewDone: e.target.checked } : g)
                              setSkillGoals(next)
                              writeToolkitJson(skillGoalsKey, next)
                            }}
                          />
                          Review recorded
                        </label>
                        <Input
                          placeholder="Reviewer / self-review evidence"
                          className="h-7 text-xs flex-1 min-w-[180px] bg-white"
                          value={goal.reviewNotes}
                          onChange={(e) => {
                            const next = skillGoals.map((g) => g.id === goal.id ? { ...g, reviewNotes: e.target.value } : g)
                            setSkillGoals(next)
                            writeToolkitJson(skillGoalsKey, next)
                          }}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </Card>

          {/* MC-180: Dated requirement change log */}
          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-gray-900">Requirement change log</h3>
              <span className="text-[11px] text-gray-500">Preserves completed milestones (local only)</span>
            </div>
            <div className="flex gap-2">
              <Input
                placeholder="Log added/updated requirement (e.g. GraphQL)"
                value={newReqInput}
                onChange={(e) => setNewReqInput(e.target.value)}
              />
              <Button variant="secondary" onClick={recordRequirementChange}>Log change</Button>
            </div>
            {reqChanges.length > 0 && (
              <ul className="space-y-1.5 text-xs">
                {reqChanges
                  .filter((c) => !targetJobId || c.jobId === targetJobId || c.jobId === "general")
                  .map((c) => (
                    <li key={c.id} className="rounded border border-gray-200 bg-gray-50 px-3 py-1.5 flex items-center justify-between gap-2">
                      <span className="text-gray-800">{c.change}</span>
                      <span className="text-[11px] text-gray-500 shrink-0">{c.date}</span>
                    </li>
                  ))}
              </ul>
            )}
          </Card>
        </div>
      )}

      {tab === "ai-coach" && (
        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["cover_letter", "Cover Letter"],
                ["skills_gap", "Skills Gap & Learning"],
                ["roadmap", "Career Roadmap"],
                ["negotiation", "Salary Negotiation"],
                ["mock_interview", "Mock Interview (Text/Voice)"],
              ] as const
            ).map(([id, label]) => (
              <Button
                key={id}
                variant={coachMode === id ? "primary" : "secondary"}
                onClick={() => setCoachMode(id)}
              >
                <Sparkles size={13} /> {label}
              </Button>
            ))}
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <Input
              placeholder="Target role (e.g. Senior React Developer)"
              value={targetRole}
              onChange={(e) => setTargetRole(e.target.value)}
            />
            <Select
              aria-label="Select résumé for AI coaching"
              value={selectedCvId}
              onChange={(e) => setSelectedCvId(e.target.value)}
            >
              {resumeVersions.length === 0 ? (
                <option value="">No uploaded résumé (uses profile summary)</option>
              ) : (
                resumeVersions.map((rv) => (
                  <option key={rv.id} value={rv.id}>
                    CV: {rv.title}{rv.isDefault ? " (Default)" : ""}
                  </option>
                ))
              )}
            </Select>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={startVoicePrompt}>
                <Mic size={13} className={listening ? "text-rose-600 animate-pulse" : ""} />{" "}
                {listening ? "Listening..." : "Voice Input"}
              </Button>
              <SendToSentButton
                state={sendState}
                idleLabel="Generate"
                sentLabel="Ready"
                onClick={() => void runAiCoach()}
              />
            </div>
          </div>
          <textarea
            aria-label="Job description, your answer, or extra context"
            rows={4}
            className="input w-full text-xs"
            placeholder="Paste job description, your answer, or extra context here..."
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
          />
          {coachMode === "mock_interview" && (
            <VoiceMockInterviewPanel
              targetRole={targetRole || candidateProfile.headline}
              language={language}
              customQuestions={taggedPracticeQuestions}
              onSaveAnswer={(question, answer) => {
                setPracticeAnswers((prev) => {
                  const exists = prev.some((item) => item.question === question && item.answer === answer)
                  if (exists) return prev
                  const next: PracticeAnswer[] = [
                    {
                      id: crypto.randomUUID(),
                      question,
                      answer,
                      selected: true,
                      savedAt: new Date().toISOString().slice(0, 10),
                    },
                    ...prev,
                  ]
                  writeToolkitJson(practiceAnswersKey, next)
                  return next
                })
                setToast("Saved voice mock interview answer to your practice answers (local only).")
              }}
            />
          )}
          {sendState === "sending" ? (
            <SkeletonCard rows={4} />
          ) : aiResult ? (
            <div className="space-y-3">
              {taggedPracticeQuestions.length > 0 && (
                <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-4 space-y-2.5">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-bold text-sky-900">
                      Question-to-Requirement Mapping ({taggedPracticeQuestions.length})
                    </span>
                    {activeRoleRequirements.length > 0 && (
                      <span className="text-[11px] text-sky-700">
                        Active role skills linked: {activeRoleRequirements.slice(0, 5).join(", ")}
                      </span>
                    )}
                  </div>
                  <div className="space-y-2">
                    {taggedPracticeQuestions.map((item, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg bg-white border border-sky-100 p-3 flex flex-col gap-1.5"
                      >
                        <div className="flex items-center gap-2 flex-wrap">
                          <Badge tone="blue">{item.requirement}</Badge>
                        </div>
                        <p className="text-xs text-slate-800 whitespace-pre-wrap leading-relaxed">
                          {item.question}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {parsedRecommendations.length > 0 && (coachMode === "roadmap" || coachMode === "skills_gap") && (
                <div className="rounded-xl bg-white border border-slate-200 p-4 space-y-2">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-bold text-gray-900">
                      Annotate recommendations (local only — omitted from next plan)
                    </span>
                  </div>
                  <div className="space-y-1.5">
                    {parsedRecommendations.map((line) => (
                      <div key={line} className="flex flex-wrap items-center justify-between gap-2 text-xs rounded border border-gray-100 bg-gray-50 px-2.5 py-1.5">
                        <span className="text-gray-800 flex-1 min-w-0">{line}</span>
                        <div className="flex gap-1 shrink-0">
                          <Button
                            variant="secondary"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => {
                              setDismissDraftText(line)
                              setDismissDraftStatus("completed")
                              setDismissDraftReason("")
                            }}
                          >
                            Completed
                          </Button>
                          <Button
                            variant="ghost"
                            className="h-6 px-2 text-[11px]"
                            onClick={() => {
                              setDismissDraftText(line)
                              setDismissDraftStatus("irrelevant")
                              setDismissDraftReason("")
                            }}
                          >
                            Irrelevant
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                  {dismissDraftText && (
                    <div className="rounded-lg border border-sky-200 bg-sky-50 p-3 space-y-2 text-xs">
                      <strong className="block text-sky-900">
                        Mark as {dismissDraftStatus}: “{dismissDraftText.slice(0, 80)}”
                      </strong>
                      <div className="flex flex-wrap gap-2">
                        <Input
                          placeholder="Reason (recorded in Career Plan)"
                          value={dismissDraftReason}
                          onChange={(e) => setDismissDraftReason(e.target.value)}
                          className="flex-1 min-w-[180px]"
                        />
                        <Button className="h-8 px-3 text-xs" onClick={saveRecommendationAnnotation}>
                          Confirm
                        </Button>
                        <Button variant="ghost" className="h-8 px-2 text-xs" onClick={() => setDismissDraftText(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 text-xs whitespace-pre-wrap leading-relaxed text-slate-800">
                {aiResult}
              </div>
            </div>
          ) : null}

          {/* MC-177: Export self-authored practice answers without assistant transcript */}
          <div className="pt-4 border-t border-gray-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-gray-900">Self-authored practice answers</h3>
                <p className="text-[11px] text-gray-500">Export only your own answers — assistant chat context is omitted (local only).</p>
              </div>
              <Button variant="secondary" onClick={exportPracticeAnswers}>
                <Download size={13} /> Export selected answers
              </Button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              <Input placeholder="Interview question" value={practiceQ} onChange={(e) => setPracticeQ(e.target.value)} />
              <Input placeholder="Your own answer" value={practiceA} onChange={(e) => setPracticeA(e.target.value)} />
            </div>
            <Button variant="secondary" onClick={addPracticeAnswer}><Plus size={13} /> Save my answer</Button>
            {practiceAnswers.length > 0 && (
              <ul className="space-y-1.5 text-xs">
                {practiceAnswers.map((item) => (
                  <li key={item.id} className="rounded border border-gray-200 bg-gray-50 px-3 py-2 flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2 cursor-pointer flex-1 min-w-0">
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={item.selected}
                        onChange={(e) => {
                          const next = practiceAnswers.map((p) => p.id === item.id ? { ...p, selected: e.target.checked } : p)
                          setPracticeAnswers(next)
                          writeToolkitJson(practiceAnswersKey, next)
                        }}
                      />
                      <span className="min-w-0">
                        <strong className="block text-gray-900">{item.question}</strong>
                        <span className="block text-gray-700">{item.answer}</span>
                      </span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        const next = practiceAnswers.filter((p) => p.id !== item.id)
                        setPracticeAnswers(next)
                        writeToolkitJson(practiceAnswersKey, next)
                      }}
                      className="text-gray-400 hover:text-rose-600 cursor-pointer"
                      aria-label="Delete practice answer"
                    >
                      <Trash2 size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      )}

      {tab === "salary" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-6 space-y-4">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Calculator size={16} /> CTC-to-Take-Home Calculator (India FY25–26 New Regime)
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-bold text-gray-700">
                Annual CTC (₹ Lakhs)
                <Input
                  type="number"
                  min={1}
                  max={500}
                  step={0.5}
                  value={ctcLakhs}
                  onChange={(e) => setCtcLakhs(Number(e.target.value) || 0)}
                />
              </label>
              <label className="text-xs font-bold text-gray-700">
                Variable Bonus (%)
                <Input
                  type="number"
                  min={0}
                  max={50}
                  value={variablePct}
                  onChange={(e) => setVariablePct(Number(e.target.value) || 0)}
                />
              </label>
            </div>
            <div className="rounded-xl bg-sky-50 border border-sky-200 p-4">
              <span className="text-xs font-semibold text-sky-800">Estimated Monthly In-Hand</span>
              <div className="text-3xl font-extrabold text-[#0369A1] mt-1">
                <CountUp value={breakdown.monthlyInHand} prefix="₹" />
              </div>
              <p className="text-[11px] text-sky-900/80 mt-1">
                Global equivalents: ~${Math.round(breakdown.annualCtc / 84).toLocaleString()} USD · ~€{Math.round(breakdown.annualCtc / 91).toLocaleString()} EUR / yr (indicative)
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs text-gray-600">
              <div>Fixed Component: <strong>₹{Math.round(breakdown.fixed).toLocaleString("en-IN")}</strong></div>
              <div>Variable: <strong>₹{Math.round(breakdown.variable).toLocaleString("en-IN")}</strong></div>
              <div>Income Tax + Cess: <strong>₹{Math.round(breakdown.taxAnnual).toLocaleString("en-IN")}</strong></div>
              <div>Employee PF + Gratuity: <strong>₹{Math.round(breakdown.pfAnnual + breakdown.gratuity).toLocaleString("en-IN")}</strong></div>
            </div>
          </Card>

          <Card className="p-6 space-y-4">
            <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
              <Globe size={16} /> Live Platform Salary Insights
            </h2>
            {/* MC-179: City & experience range filters with sample size & insufficient-data label */}
            <div className="grid grid-cols-2 gap-2 text-xs">
              <Input
                placeholder="City filter (e.g. Bengaluru)"
                value={salaryCity}
                onChange={(e) => setSalaryCity(e.target.value)}
              />
              <Input
                placeholder="Experience (e.g. 2-4 yrs)"
                value={salaryExpRange}
                onChange={(e) => setSalaryExpRange(e.target.value)}
              />
            </div>
            {!salaryInsights || salaryInsights.sampleSize === 0 ? (
              <div className="space-y-1.5 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <Badge tone="amber">Insufficient data (n = 0)</Badge>
                <p>
                  Not enough active job salary ranges match these filters
                  {salaryCity.trim() ? ` · City: ${salaryCity.trim()}` : ""}
                  {salaryExpRange.trim() ? ` · Experience: ${salaryExpRange.trim()}` : ""}.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone={salaryInsights.sampleSize < 5 ? "amber" : "green"}>
                    {salaryInsights.sampleSize < 5
                      ? `Insufficient data (n = ${salaryInsights.sampleSize})`
                      : `Sample size: n = ${salaryInsights.sampleSize}`}
                  </Badge>
                  {(salaryCity.trim() || salaryExpRange.trim() || targetRole.trim()) && (
                    <span className="text-[11px] text-gray-500">
                      Filters: {[targetRole.trim(), salaryCity.trim(), salaryExpRange.trim()].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-3 text-center">
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <span className="text-[11px] text-gray-500 block">Min</span>
                    <strong className="text-sm text-gray-900">₹{salaryInsights.min?.toLocaleString("en-IN")}</strong>
                  </div>
                  <div className="rounded-xl bg-sky-50 border border-sky-200 p-3">
                    <span className="text-[11px] text-sky-800 block">Median</span>
                    <strong className="text-sm text-[#0369A1]">₹{salaryInsights.median?.toLocaleString("en-IN")}</strong>
                  </div>
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-3">
                    <span className="text-[11px] text-gray-500 block">Max</span>
                    <strong className="text-sm text-gray-900">₹{salaryInsights.max?.toLocaleString("en-IN")}</strong>
                  </div>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "tracker" && (
        <div className="space-y-4">
          <Card className="p-5">
            <form onSubmit={addExternalApp} className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
              <Input placeholder="Company" value={extCompany} onChange={(e) => setExtCompany(e.target.value)} required />
              <Input placeholder="Role title" value={extRole} onChange={(e) => setExtRole(e.target.value)} required />
              <Input placeholder="Job URL (optional)" value={extUrl} onChange={(e) => setExtUrl(e.target.value)} />
              <Button type="submit" disabled={trackerBusy || !trackerLoaded}><Plus size={14} /> Track External Job</Button>
            </form>
          </Card>
          {legacyApps.length > 0 && <Card className="p-4 space-y-2">
            <h2 className="font-semibold">Applications on this device</h2>
            <p className="text-sm text-[var(--muted)]">Import each previous entry to sync it across devices.</p>
            {legacyApps.map((item) => <div key={item.id} className="flex items-center gap-2">
              <span>{item.role} · {item.company}</span>
              <Button variant="secondary" disabled={trackerBusy || !trackerLoaded} onClick={() => void importExternalApp(item)}>Import</Button>
            </div>)}
          </Card>}
          {extApps.length === 0 ? (
            <EmptyState
              icon={<Briefcase size={28} />}
              title="No external applications tracked yet"
              description="Keep LinkedIn, company-site, and referral applications organized in one place."
            />
          ) : (
            <div className="grid gap-3">
              {extApps.map((item) => (
                <Card key={item.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <strong className="text-sm text-gray-900">{item.role}</strong>
                    <p className="text-xs text-gray-500">{item.company} · Applied {item.appliedAt}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Application stage"
                      className="input text-xs py-1"
                      value={item.stage}
                      disabled={trackerBusy}
                      onChange={(e) => void changeExternalStage(item.id, e.target.value)}
                    >
                      {["Applied", "Screening", "Interview", "Offer", "Rejected"].map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      aria-label="Remove application"
                      disabled={trackerBusy}
                      onClick={() => void removeExternalApp(item.id)}
                      className="p-1.5 text-gray-400 hover:text-rose-600 cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === "alerts" && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <Bell size={15} /> Job Alerts &amp; WhatsApp Alerts
              </h2>
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={whatsappEnabled}
                  onChange={(e) => void toggleWhatsappAlerts(e.target.checked)}
                />
                WhatsApp Job Alerts
              </label>
            </div>
            <form onSubmit={createAlert} className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <Input placeholder="Keywords (e.g. React, Node.js)" value={alertKeywords} onChange={(e) => setAlertKeywords(e.target.value)} required />
              <Input placeholder="Location (optional)" value={alertLocation} onChange={(e) => setAlertLocation(e.target.value)} />
              <Button type="submit"><Plus size={14} /> Create Alert</Button>
            </form>
            {alertsLoading ? (
              <SkeletonCard rows={2} />
            ) : (
              <div className="flex flex-wrap gap-2">
                {alerts.map((a) => (
                  <span key={a.id} className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-50 border border-sky-200 text-xs font-semibold text-sky-900">
                    {a.keywords}{a.location ? ` · ${a.location}` : ""}
                    <button type="button" onClick={() => void deleteAlert(a.id)} className="text-sky-700 hover:text-rose-600 cursor-pointer">×</button>
                  </span>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-bold text-gray-900">Personalized Job Digest</h2>
            {digest.length === 0 ? (
              <p className="text-xs text-gray-500">Add skills or a job alert to see tailored job matches.</p>
            ) : (
              <div className="divide-y divide-gray-100">
                {digest.map((j) => (
                  <div key={j.id} className="py-3 flex items-center justify-between gap-2">
                    <div>
                      <strong className="text-sm text-gray-900">{j.title}</strong>
                      <p className="text-xs text-gray-500">{j.organization.name} · {j.location} · {j.salaryDisplay || "Not disclosed"}</p>
                    </div>
                    <Badge tone={j.matchCount > 0 ? "green" : "neutral"}>
                      {j.matchCount > 0 ? `${j.matchCount} skill match` : "New"}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "passport" && (
        <Card className="p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-gray-900 inline-flex items-center gap-2">
                <ShieldCheck size={18} className="text-emerald-600" /> Digital Skills Passport
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Share your saved profile and shared assessment results.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                variant="secondary"
                disabled={!profileShareUrl}
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(profileShareUrl)
                    setToast("Profile URL copied. It is available when your profile is public.")
                  } catch {
                    setToast("Could not copy the URL. Please try again in a browser that supports clipboard access.")
                  }
                }}
              >
                <Copy size={13} /> Copy Profile URL
              </Button>
              <Button onClick={exportPortablePassport}>
                <Download size={13} /> Export Passport JSON
              </Button>
            </div>
          </div>

          {profileLinkError && <p role="status" className="text-xs text-[var(--muted)]">{profileLinkError}</p>}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
              <span className="text-[11px] font-bold text-gray-500 uppercase">Profile Skills</span>
              <div className="text-2xl font-extrabold text-gray-900 mt-1">
                <CountUp value={candidateProfile.skills.length} />
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
              <span className="text-[11px] font-bold text-gray-500 uppercase">Resume Versions</span>
              <div className="text-2xl font-extrabold text-gray-900 mt-1">
                <CountUp value={resumeVersions.length} />
              </div>
            </div>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4">
              <span className="text-[11px] font-bold text-gray-500 uppercase">Certifications</span>
              <div className="text-2xl font-extrabold text-gray-900 mt-1">
                <CountUp value={candidateProfile.certifications.length} />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {candidateProfile.skills.length === 0 ? (
              <p className="text-xs text-gray-500">Add skills to your profile to populate your Skills Passport.</p>
            ) : (
              candidateProfile.skills.map((s) => (
                <Badge key={s} tone="blue">{s}</Badge>
              ))
            )}
          </div>
        </Card>
      )}
      <CandidateExtrasPanel />
    </div>
  )
}

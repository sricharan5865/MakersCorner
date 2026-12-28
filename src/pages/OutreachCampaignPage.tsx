import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Mail,
  MapPin,
  MessageSquarePlus,
  PauseCircle,
  PlayCircle,
  RefreshCw,
  Send,
  Sparkles,
  Users,
  XCircle,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Select,
} from "../components/ui"
import { useAuth } from "../context/AuthContext"
import { useAppState } from "../context/AppStateContext"

type TargetSegment = "TOP_MATCH" | "IMMEDIATE_JOINERS" | "SKILL_FILTER" | "ALL"

interface JobOption {
  id: string
  title: string
  status: string
  location?: string | null
  workMode?: string | null
  organization?: {
    id: string
    name: string
  } | null
}

interface PreviewCandidate {
  id: string
  candidateId?: string
  fullName?: string
  name?: string
  email?: string
  city?: string | null
  noticePeriod?: string | null
  noticePeriodDays?: number | null
  matchScore?: number | null
  skills?: string[]
  user?: {
    fullName?: string | null
    email?: string | null
  } | null
}

interface OutreachRecipient {
  id: string
  campaignId: string
  candidateId?: string | null
  candidateName: string
  candidateEmail: string
  status: "SENT" | "FAILED" | "REPLIED" | string
  error?: string | null
  replyText?: string | null
  repliedAt?: string | null
  sentAt: string
}

interface OutreachCampaign {
  id: string
  jobId?: string | null
  name: string
  targetSegment: TargetSegment | string
  subject: string
  body: string
  sentCount: number
  failedCount: number
  repliedCount: number
  createdAt: string
  recipients: OutreachRecipient[]
}

interface SendResult {
  campaignId?: string
  name: string
  sentCount: number
  failedCount: number
  errors: string[]
  message?: string
}

const SEGMENT_CARDS: Array<{
  id: TargetSegment
  title: string
  subtitle: string
  badge: string
}> = [
  {
    id: "TOP_MATCH",
    title: "Top AI Matched (>=65%)",
    subtitle: "Candidates with strong AI skill & role compatibility for the selected job.",
    badge: "AI Match",
  },
  {
    id: "IMMEDIATE_JOINERS",
    title: "Immediate Joiners (<=15 days)",
    subtitle: "Candidates available immediately or within a 15-day notice period.",
    badge: "Fast Track",
  },
  {
    id: "SKILL_FILTER",
    title: "Specific Skills / City",
    subtitle: "Target candidates matching specific technical skills or preferred city.",
    badge: "Targeted",
  },
  {
    id: "ALL",
    title: "All Active Candidates",
    subtitle: "Reach every active candidate in your talent network.",
    badge: "Broad Reach",
  },
]

function getSegmentLabel(segment: string): string {
  switch (segment) {
    case "TOP_MATCH":
      return "Top AI Matched"
    case "IMMEDIATE_JOINERS":
      return "Immediate Joiners"
    case "SKILL_FILTER":
      return "Skills / City"
    case "ALL":
      return "All Active"
    default:
      return segment
  }
}

function getRecipientTone(status: string): "green" | "red" | "blue" | "neutral" {
  const s = status.toUpperCase()
  if (s === "REPLIED") return "green"
  if (s === "FAILED") return "red"
  if (s === "SENT") return "blue"
  return "neutral"
}

function formatTimestamp(iso?: string | null): string {
  if (!iso) return "—"
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function resolveCandidateName(c: PreviewCandidate): string {
  return c.fullName || c.name || c.user?.fullName || "Unnamed Candidate"
}

function resolveCandidateEmail(c: PreviewCandidate): string {
  return c.email || c.user?.email || ""
}

// MC-264: Check whether a job status is still accepting applications
function isJobAcceptingApplications(status?: string | null): boolean {
  if (!status) return true
  const s = status.toUpperCase()
  return s === "ACTIVE" || s === "OPEN" || s === "PUBLISHED"
}

// MC-267: Classify recipient failures into permanent address errors vs temporary provider errors
const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

function classifyFailureType(
  error?: string | null,
  email?: string | null,
): "permanent" | "temporary" {
  if (email && !EMAIL_FORMAT_RE.test(email.trim())) return "permanent"
  const e = (error || "").toLowerCase()
  if (
    /\b(invalid|bounce|user unknown|no such user|does not exist|550|551|553|5\.1\.1|malformed|syntax|unroutable|bad address|recipient rejected|mailbox unavailable)\b/.test(
      e,
    )
  ) {
    return "permanent"
  }
  return "temporary"
}

// MC-265: Compute next allowed local working-day send window (Mon–Fri, 09:00–18:00)
const CITY_TIMEZONE_MAP: Array<[RegExp, string]> = [
  [/\b(bengaluru|bangalore|mumbai|delhi|hyderabad|chennai|pune|kolkata|noida|gurgaon|gurugram|india)\b/i, "Asia/Kolkata"],
  [/\b(london|manchester|uk|united kingdom)\b/i, "Europe/London"],
  [/\b(berlin|paris|amsterdam|dublin|europe|germany|france)\b/i, "Europe/Berlin"],
  [/\b(dubai|abu dhabi|uae)\b/i, "Asia/Dubai"],
  [/\b(singapore)\b/i, "Asia/Singapore"],
  [/\b(new york|boston|toronto|miami|atlanta)\b/i, "America/New_York"],
  [/\b(san francisco|seattle|los angeles|austin|california)\b/i, "America/Los_Angeles"],
  [/\b(chicago|dallas)\b/i, "America/Chicago"],
  [/\b(sydney|melbourne)\b/i, "Australia/Sydney"],
]

function inferTimezoneFromCity(city?: string | null): string {
  if (!city) return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata"
  for (const [re, tz] of CITY_TIMEZONE_MAP) {
    if (re.test(city)) return tz
  }
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata"
}

function computeNextWorkingWindow(
  inputDate: Date,
  workStartHour = 9,
  workEndHour = 18,
): { sendAt: Date; shifted: boolean; reason: string } {
  const d = new Date(inputDate.getTime())
  const day = d.getDay() // 0 Sun .. 6 Sat
  const hour = d.getHours()

  const toNextMorning = (daysAhead: number, reason: string) => {
    const next = new Date(d.getTime())
    next.setDate(next.getDate() + daysAhead)
    next.setHours(workStartHour, 0, 0, 0)
    return { sendAt: next, shifted: true, reason }
  }

  if (day === 6) return toNextMorning(2, "Saturday → shifted to Monday 9:00 AM")
  if (day === 0) return toNextMorning(1, "Sunday → shifted to Monday 9:00 AM")
  if (day === 5 && hour >= workEndHour) {
    return toNextMorning(3, "Friday evening → shifted to Monday 9:00 AM")
  }
  if (hour >= workEndHour) {
    return toNextMorning(1, "After working hours → shifted to next morning 9:00 AM")
  }
  if (hour < workStartHour) {
    const next = new Date(d.getTime())
    next.setHours(workStartHour, 0, 0, 0)
    return { sendAt: next, shifted: true, reason: "Before working hours → shifted to 9:00 AM" }
  }
  return { sendAt: d, shifted: false, reason: "Within local working day (Mon–Fri, 9 AM–6 PM)" }
}

function formatToLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0")
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function buildEmailTemplate(job: JobOption | undefined, fallbackCompany: string) {
  if (!job) {
    return {
      subject: `Exciting Career Opportunity at ${fallbackCompany}`,
      body: [
        "Hi {{candidateName}},",
        "",
        `We came across your profile and think you could be a great fit for open roles at ${fallbackCompany}.`,
        "",
        "Reply directly to this email if you are interested and we will share the next steps.",
        "",
        `Best regards,\n${fallbackCompany} Recruiting Team`,
      ].join("\n"),
    }
  }

  const company = job.organization?.name || fallbackCompany
  const origin = typeof window !== "undefined" ? window.location.origin : ""
  const applyUrl = `${origin}/apply/${job.id}`
  const locationLine = [job.location, job.workMode].filter(Boolean).join(" · ")

  return {
    subject: `Opportunity: ${job.title} at ${company}`,
    body: [
      "Hi {{candidateName}},",
      "",
      `We are hiring for ${job.title} at ${company}${locationLine ? ` (${locationLine})` : ""}, and your background stood out as a strong match.`,
      "",
      `Apply directly here: ${applyUrl}`,
      "",
      "You can also reply directly to this email if you'd like to discuss the role.",
      "",
      `Best regards,\n${company} Recruiting Team`,
    ].join("\n"),
  }
}

export function OutreachCampaignPage() {
  const { token, user } = useAuth()
  const { applicationsList } = useAppState("applications")
  const companyFallback = user?.organizationName || "Our Team"

  // Jobs & Campaigns
  const [jobs, setJobs] = useState<JobOption[]>([])
  const [allJobsById, setAllJobsById] = useState<Record<string, JobOption>>({})
  const [jobsLoading, setJobsLoading] = useState(true)
  const [campaigns, setCampaigns] = useState<OutreachCampaign[]>([])
  const [campaignsLoading, setCampaignsLoading] = useState(true)
  const [pageError, setPageError] = useState("")
  const [toast, setToast] = useState("")

  // MC-262 / MC-267: Resume / Retry state
  const [resumingCampaignId, setResumingCampaignId] = useState<string | null>(null)

  // MC-269: Export preview & exclusion reconciliation modal
  const [exportModalOpen, setExportModalOpen] = useState(false)

  // MC-265: Scheduled send window preview (respects recipient local working day)
  const [proposedSendAt, setProposedSendAt] = useState<string>(() =>
    formatToLocalInput(new Date()),
  )

  // Step 1: Selection & Preview
  const [selectedJobId, setSelectedJobId] = useState<string>("")
  const [targetSegment, setTargetSegment] = useState<TargetSegment>("TOP_MATCH")
  const [skillsInput, setSkillsInput] = useState("")
  const [cityInput, setCityInput] = useState("")
  const [minScore, setMinScore] = useState(65)
  const [frequencyCapDays, setFrequencyCapDays] = useState(7)
  const [previewCandidates, setPreviewCandidates] = useState<PreviewCandidate[]>([])
  const [previewTotal, setPreviewTotal] = useState(0)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState("")
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

  // MC-261: Freeze approved audience snapshot and report membership changes before launch
  const [frozenAudience, setFrozenAudience] = useState<{
    frozenAt: string
    jobId: string
    segment: TargetSegment
    members: Array<{ id: string; name: string; email: string }>
  } | null>(null)

  // Step 2: Composer & Send
  const [campaignName, setCampaignName] = useState("")
  const [subject, setSubject] = useState("")
  const [body, setBody] = useState("")
  const [sending, setSending] = useState(false)
  const [sendResult, setSendResult] = useState<SendResult | null>(null)
  const [sendError, setSendError] = useState("")
  const nameEditedRef = useRef(false)

  // Step 3: Campaigns & Replies
  const [expandedCampaignIds, setExpandedCampaignIds] = useState<Set<string>>(new Set())
  const [syncingCampaignId, setSyncingCampaignId] = useState<string | null>(null)
  const [syncFeedback, setSyncFeedback] = useState<Record<string, string>>({})

  // Log Reply Modal
  const [replyTarget, setReplyTarget] = useState<OutreachRecipient | null>(null)
  const [replyText, setReplyText] = useState("")
  const [recordingReply, setRecordingReply] = useState(false)
  const [replyError, setReplyError] = useState("")

  const selectedJob = useMemo(
    () => jobs.find((j) => j.id === selectedJobId) ?? allJobsById[selectedJobId],
    [jobs, allJobsById, selectedJobId],
  )

  const selectedJobClosed = Boolean(
    selectedJob && !isJobAcceptingApplications(selectedJob.status),
  )

  // MC-265: Working-day send window evaluation
  const sendWindowEvaluation = useMemo(() => {
    const parsed = proposedSendAt ? new Date(proposedSendAt) : new Date()
    const validDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed
    const baseWindow = computeNextWorkingWindow(validDate)
    const sampleCities = Array.from(
      new Set(
        previewCandidates
          .filter((c) => selectedIds.has(c.candidateId || c.id) && c.city)
          .map((c) => c.city as string),
      ),
    ).slice(0, 3)
    const sampleTimezones = sampleCities.map((city) => ({
      city,
      tz: inferTimezoneFromCity(city),
    }))
    return { ...baseWindow, sampleTimezones }
  }, [proposedSendAt, previewCandidates, selectedIds])

  const parsedSkills = useMemo(
    () =>
      skillsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    [skillsInput],
  )

  // KPIs derived from live PostgreSQL campaigns
  const kpis = useMemo(() => {
    const totalCampaigns = campaigns.length
    const emailsSent = campaigns.reduce((sum, c) => sum + (c.sentCount ?? 0), 0)
    const candidateReplies = campaigns.reduce((sum, c) => sum + (c.repliedCount ?? 0), 0)
    const responseRatePct =
      emailsSent > 0 ? Math.round((candidateReplies / emailsSent) * 1000) / 10 : 0
    return { totalCampaigns, emailsSent, candidateReplies, responseRatePct }
  }, [campaigns])

  // Contact-frequency limit evaluation derived strictly from loaded campaign history.
  const frequencyLimitSummary = useMemo(() => {
    const deferredById = new Map<string, { deferUntil: Date; lastSentAt: Date }>()
    if (frequencyCapDays <= 0) {
      return {
        deferredById,
        deferredSelectedCount: 0,
        deliverableCount: selectedIds.size,
        untilLabel: null as string | null,
      }
    }

    const now = Date.now()
    const windowMs = frequencyCapDays * 86_400_000
    const latestByCandidateId = new Map<string, number>()
    const latestByEmail = new Map<string, number>()

    for (const camp of campaigns) {
      for (const rec of camp.recipients ?? []) {
        if (rec.status !== "SENT" && rec.status !== "REPLIED") continue
        const sentMs = new Date(rec.sentAt).getTime()
        if (!Number.isFinite(sentMs)) continue
        if (rec.candidateId) {
          const prev = latestByCandidateId.get(rec.candidateId) ?? 0
          if (sentMs > prev) latestByCandidateId.set(rec.candidateId, sentMs)
        }
        const emailKey = (rec.candidateEmail || "").trim().toLowerCase()
        if (emailKey) {
          const prev = latestByEmail.get(emailKey) ?? 0
          if (sentMs > prev) latestByEmail.set(emailKey, sentMs)
        }
      }
    }

    let deferredSelectedCount = 0
    let maxDeferMs = 0

    for (const cand of previewCandidates) {
      const cid = cand.candidateId || cand.id
      const emailKey = resolveCandidateEmail(cand).trim().toLowerCase()
      const lastMs = Math.max(
        latestByCandidateId.get(cid) ?? 0,
        emailKey ? (latestByEmail.get(emailKey) ?? 0) : 0,
      )
      if (lastMs > 0 && now - lastMs < windowMs) {
        const deferUntilMs = lastMs + windowMs
        deferredById.set(cid, {
          deferUntil: new Date(deferUntilMs),
          lastSentAt: new Date(lastMs),
        })
        if (selectedIds.has(cid)) {
          deferredSelectedCount += 1
          if (deferUntilMs > maxDeferMs) maxDeferMs = deferUntilMs
        }
      }
    }

    const untilLabel =
      maxDeferMs > 0
        ? new Date(maxDeferMs).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })
        : null

    return {
      deferredById,
      deferredSelectedCount,
      deliverableCount: Math.max(0, selectedIds.size - deferredSelectedCount),
      untilLabel,
    }
  }, [campaigns, frequencyCapDays, previewCandidates, selectedIds])

  // MC-266: Detect and suppress follow-ups for candidates with an active application for the campaign job
  const TERMINAL_APP_STAGES = new Set(["Rejected", "Withdrawn", "Hired", "Joined"])
  const activeApplicantKeysForSelectedJob = useMemo(() => {
    const ids = new Set<string>()
    const names = new Set<string>()
    if (!selectedJobId) return { ids, names }
    for (const app of applicationsList) {
      if (app.jobId !== selectedJobId) continue
      if (TERMINAL_APP_STAGES.has(app.stage)) continue
      if (app.candidateId) ids.add(app.candidateId)
      if (app.candidateName) names.add(app.candidateName.trim().toLowerCase())
    }
    return { ids, names }
  }, [applicationsList, selectedJobId])

  const suppressedCandidateIds = useMemo(() => {
    const suppressed = new Set<string>()
    for (const cand of previewCandidates) {
      const cid = cand.candidateId || cand.id
      const nameKey = resolveCandidateName(cand).trim().toLowerCase()
      if (
        activeApplicantKeysForSelectedJob.ids.has(cid) ||
        (nameKey && activeApplicantKeysForSelectedJob.names.has(nameKey))
      ) {
        suppressed.add(cid)
      }
    }
    return suppressed
  }, [previewCandidates, activeApplicantKeysForSelectedJob])

  // MC-261: Diff frozen audience snapshot against current preview pool
  const audienceDiff = useMemo(() => {
    if (!frozenAudience) {
      return { additions: [] as PreviewCandidate[], removals: [] as Array<{ id: string; name: string; email: string }> }
    }
    const frozenIdSet = new Set(frozenAudience.members.map((m) => m.id))
    const currentIdSet = new Set(previewCandidates.map((c) => c.candidateId || c.id))
    const additions = previewCandidates.filter((c) => !frozenIdSet.has(c.candidateId || c.id))
    const removals = frozenAudience.members.filter((m) => !currentIdSet.has(m.id))
    return { additions, removals }
  }, [frozenAudience, previewCandidates])

  const handleFreezeAudience = () => {
    const members = previewCandidates
      .filter((c) => selectedIds.has(c.candidateId || c.id))
      .map((c) => ({
        id: c.candidateId || c.id,
        name: resolveCandidateName(c),
        email: resolveCandidateEmail(c),
      }))
    setFrozenAudience({
      frozenAt: new Date().toISOString(),
      jobId: selectedJobId,
      segment: targetSegment,
      members,
    })
  }

  const handleConfirmAddition = (cand: PreviewCandidate) => {
    const cid = cand.candidateId || cand.id
    setFrozenAudience((prev) => {
      if (!prev) return prev
      if (prev.members.some((m) => m.id === cid)) return prev
      return {
        ...prev,
        members: [
          ...prev.members,
          { id: cid, name: resolveCandidateName(cand), email: resolveCandidateEmail(cand) },
        ],
      }
    })
    setSelectedIds((prev) => {
      const next = new Set(prev)
      next.add(cid)
      return next
    })
  }

  const handleConfirmAllAdditions = () => {
    if (audienceDiff.additions.length === 0) return
    setFrozenAudience((prev) => {
      if (!prev) return prev
      const existing = new Set(prev.members.map((m) => m.id))
      const toAdd = audienceDiff.additions
        .map((c) => ({
          id: c.candidateId || c.id,
          name: resolveCandidateName(c),
          email: resolveCandidateEmail(c),
        }))
        .filter((m) => !existing.has(m.id))
      return { ...prev, members: [...prev.members, ...toAdd] }
    })
    setSelectedIds((prev) => {
      const next = new Set(prev)
      for (const c of audienceDiff.additions) next.add(c.candidateId || c.id)
      return next
    })
  }

  const activeRecipientSet = useMemo(() => {
    const base = frozenAudience
      ? frozenAudience.members.map((m) => m.id)
      : Array.from(selectedIds)
    return base.filter((id) => !suppressedCandidateIds.has(id))
  }, [frozenAudience, selectedIds, suppressedCandidateIds])

  const suppressedSelectedCount = useMemo(() => {
    const base = frozenAudience
      ? frozenAudience.members.map((m) => m.id)
      : Array.from(selectedIds)
    return base.filter((id) => suppressedCandidateIds.has(id)).length
  }, [frozenAudience, selectedIds, suppressedCandidateIds])

  // MC-269: Mutually exclusive export exclusion breakdown (eligible + uniquely excluded = source total)
  const exportBreakdown = useMemo(() => {
    const eligible: PreviewCandidate[] = []
    const buckets: Record<string, PreviewCandidate[]> = {
      invalid_email: [],
      active_application: [],
      frequency_cap: [],
      unchecked: [],
    }
    for (const cand of previewCandidates) {
      const cid = cand.candidateId || cand.id
      const email = resolveCandidateEmail(cand).trim()
      if (!email || !EMAIL_FORMAT_RE.test(email)) {
        buckets.invalid_email.push(cand)
      } else if (suppressedCandidateIds.has(cid)) {
        buckets.active_application.push(cand)
      } else if (frequencyLimitSummary.deferredById.has(cid)) {
        buckets.frequency_cap.push(cand)
      } else if (!selectedIds.has(cid)) {
        buckets.unchecked.push(cand)
      } else {
        eligible.push(cand)
      }
    }
    const excludedCount =
      buckets.invalid_email.length +
      buckets.active_application.length +
      buckets.frequency_cap.length +
      buckets.unchecked.length
    return {
      sourceTotal: previewCandidates.length,
      eligible,
      buckets,
      excludedCount,
      reconciles: eligible.length + excludedCount === previewCandidates.length,
    }
  }, [previewCandidates, suppressedCandidateIds, frequencyLimitSummary.deferredById, selectedIds])

  const handleDownloadEligibleCsv = () => {
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`
    const rows = [
      ["Name", "Email", "City", "NoticePeriod", "MatchScore"].join(","),
      ...exportBreakdown.eligible.map((c) =>
        [
          esc(resolveCandidateName(c)),
          esc(resolveCandidateEmail(c)),
          esc(c.city || ""),
          esc(c.noticePeriod || (c.noticePeriodDays != null ? `${c.noticePeriodDays} days` : "")),
          typeof c.matchScore === "number" ? String(Math.round(c.matchScore)) : "",
        ].join(","),
      ),
    ]
    const blob = new Blob([rows.join("\n")], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `outreach-eligible-${selectedJobId || "all"}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    setToast(`Exported ${exportBreakdown.eligible.length} eligible recipient(s) to CSV.`)
  }

  // MC-268: Reply rate by message length within each role separately (Email channel)
  const replyRateByLengthByRole = useMemo(() => {
    type Bucket = { sent: number; replied: number }
    const roleMap = new Map<
      string,
      { roleLabel: string; buckets: Record<"Short (<300)" | "Medium (300–700)" | "Long (>700)", Bucket> }
    >()
    for (const camp of campaigns) {
      const roleKey = camp.jobId || "__GENERAL__"
      const linked = camp.jobId ? allJobsById[camp.jobId] : undefined
      const roleLabel = linked
        ? linked.title
        : camp.jobId
          ? `Job ${camp.jobId.slice(0, 8)}…`
          : "General Outreach (No Role)"
      if (!roleMap.has(roleKey)) {
        roleMap.set(roleKey, {
          roleLabel,
          buckets: {
            "Short (<300)": { sent: 0, replied: 0 },
            "Medium (300–700)": { sent: 0, replied: 0 },
            "Long (>700)": { sent: 0, replied: 0 },
          },
        })
      }
      const len = (camp.body || "").length
      const bucketKey: "Short (<300)" | "Medium (300–700)" | "Long (>700)" =
        len < 300 ? "Short (<300)" : len <= 700 ? "Medium (300–700)" : "Long (>700)"
      const entry = roleMap.get(roleKey)!
      entry.buckets[bucketKey].sent += camp.sentCount ?? 0
      entry.buckets[bucketKey].replied += camp.repliedCount ?? 0
    }
    return Array.from(roleMap.entries()).map(([roleKey, data]) => ({ roleKey, ...data }))
  }, [campaigns, allJobsById])

  const fetchCampaigns = useCallback(async (isCancelled?: () => boolean) => {
    setCampaignsLoading(true)
    setPageError("")
    try {
      const res = await fetch("/api/outreach/campaigns", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as {
        campaigns?: OutreachCampaign[]
        error?: string
      }
      if (isCancelled?.()) return
      if (!res.ok) {
        throw new Error(data.error || `Failed to load campaigns (HTTP ${res.status})`)
      }
      const list = Array.isArray(data.campaigns) ? data.campaigns : []
      setCampaigns(list)
      setExpandedCampaignIds((prev) => {
        if (prev.size > 0 || list.length === 0) return prev
        return new Set([list[0].id])
      })
    } catch (err) {
      if (isCancelled?.()) return
      setPageError(err instanceof Error ? err.message : "Failed to load outreach campaigns")
    } finally {
      if (!isCancelled?.()) setCampaignsLoading(false)
    }
  }, [token])

  const fetchJobs = useCallback(async (isCancelled?: () => boolean) => {
    setJobsLoading(true)
    setPageError("")
    try {
      const res = await fetch("/api/jobs?limit=200", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as {
        jobs?: JobOption[]
        error?: string
      }
      if (isCancelled?.()) return
      if (!res.ok) {
        throw new Error(data.error || `Failed to load jobs (HTTP ${res.status})`)
      }
      const allList = data.jobs ?? []
      const map: Record<string, JobOption> = {}
      for (const j of allList) map[j.id] = j
      setAllJobsById(map)
      const activeList = allList.filter((j) => isJobAcceptingApplications(j.status))
      setJobs(activeList)
      if (activeList.length > 0) {
        setSelectedJobId((prev) => prev || activeList[0].id)
      }
    } catch (err) {
      if (isCancelled?.()) return
      setPageError(err instanceof Error ? err.message : "Failed to load active jobs")
    } finally {
      if (!isCancelled?.()) setJobsLoading(false)
    }
  }, [token])

  useEffect(() => {
    let cancelled = false
    void fetchJobs(() => cancelled)
    void fetchCampaigns(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [fetchJobs, fetchCampaigns])

  const bodyEditedRef = useRef(false)
  const subjectEditedRef = useRef(false)

  // Pre-fill subject, body, and default campaign name when job or segment changes,
  // without clobbering copy the recruiter already customized.
  useEffect(() => {
    const tpl = buildEmailTemplate(selectedJob, companyFallback)
    if (!subjectEditedRef.current) setSubject(tpl.subject)
    if (!bodyEditedRef.current) setBody(tpl.body)
    if (!nameEditedRef.current) {
      const prefix = selectedJob ? selectedJob.title : "General Outreach"
      setCampaignName(`${prefix} · ${getSegmentLabel(targetSegment)}`)
    }
  }, [selectedJob, targetSegment, companyFallback])

  // Automatically preview matching candidates when Step 1 filters change
  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(async () => {
      setPreviewLoading(true)
      setPreviewError("")
      try {
        const res = await fetch("/api/outreach/preview-candidates", {
          credentials: "include",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          signal: AbortSignal.timeout(20000),
          body: JSON.stringify({
            jobId: selectedJobId || undefined,
            targetSegment,
            skills: parsedSkills.length > 0 ? parsedSkills : undefined,
            city: cityInput.trim() || undefined,
            minScore: targetSegment === "TOP_MATCH" ? minScore : undefined,
          }),
        })
        const data = (await res.json().catch(() => ({}))) as {
          total?: number
          candidates?: PreviewCandidate[]
          error?: string
        }
        if (!res.ok) {
          throw new Error(data.error || `Failed to preview candidates (HTTP ${res.status})`)
        }
        if (cancelled) return
        const list = Array.isArray(data.candidates) ? data.candidates : []
        setPreviewCandidates(list)
        setPreviewTotal(typeof data.total === "number" ? data.total : list.length)
        setSelectedIds(new Set(list.map((c) => c.candidateId || c.id)))
      } catch (err) {
        if (!cancelled) {
          setPreviewError(err instanceof Error ? err.message : "Failed to preview candidates")
          setPreviewCandidates([])
          setPreviewTotal(0)
          setSelectedIds(new Set())
        }
      } finally {
        if (!cancelled) setPreviewLoading(false)
      }
    }, 250)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [token, selectedJobId, targetSegment, parsedSkills, cityInput, minScore])

  const toggleCandidate = (candidateId: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(candidateId)) next.delete(candidateId)
      else next.add(candidateId)
      return next
    })
  }

  const toggleAllCandidates = () => {
    if (selectedIds.size === previewCandidates.length && previewCandidates.length > 0) {
      setSelectedIds(new Set())
    } else {
      setSelectedIds(new Set(previewCandidates.map((c) => c.candidateId || c.id)))
    }
  }

  const handleSendCampaign = async (e: React.FormEvent) => {
    e.preventDefault()
    setSendError("")
    setSendResult(null)

    if (selectedJobClosed) {
      setSendError(
        `Campaign paused: "${selectedJob?.title || "Selected job"}" is ${selectedJob?.status || "closed"} and no longer accepting applications.`,
      )
      return
    }
    if (activeRecipientSet.length === 0) {
      setSendError(
        suppressedSelectedCount > 0
          ? "All selected candidates already have an active application for this job and were suppressed."
          : "Select at least one candidate in Step 1 before sending.",
      )
      return
    }
    if (!subject.trim() || !body.trim()) {
      setSendError("Both email subject and body are required.")
      return
    }

    setSending(true)
    try {
      const res = await fetch("/api/outreach/campaigns", {
        credentials: "include",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          name: campaignName.trim() || `${selectedJob?.title || "Outreach"} Campaign`,
          jobId: selectedJobId || undefined,
          targetSegment,
          filters: {
            skills: parsedSkills,
            city: cityInput.trim() || undefined,
            minScore: targetSegment === "TOP_MATCH" ? minScore : undefined,
          },
          subject: subject.trim(),
          body: body.trim(),
          candidateIds: activeRecipientSet,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        campaign?: OutreachCampaign
        sentCount?: number
        failedCount?: number
        message?: string
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || `Campaign send failed (HTTP ${res.status})`)
      }

      const created = data.campaign
      const sentCount = created?.sentCount ?? data.sentCount ?? 0
      const failedCount = created?.failedCount ?? data.failedCount ?? 0
      const recipientErrors = Array.from(
        new Set(
          (created?.recipients ?? [])
            .filter((r) => r.status === "FAILED" && r.error)
            .map((r) => r.error as string),
        ),
      )

      setSendResult({
        campaignId: created?.id,
        name: created?.name || campaignName,
        sentCount,
        failedCount,
        errors: recipientErrors,
        message: data.message,
      })

      if (created?.id) {
        setExpandedCampaignIds((prev) => new Set([created.id, ...prev]))
      }
      await fetchCampaigns()
    } catch (err) {
      setSendError(err instanceof Error ? err.message : "Failed to send outreach campaign")
    } finally {
      setSending(false)
    }
  }

  const handleSyncReplies = async (campaignId: string) => {
    setSyncingCampaignId(campaignId)
    try {
      const res = await fetch(`/api/outreach/campaigns/${campaignId}/sync-replies`, {
        credentials: "include",
        method: "POST",
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as {
        synced?: number
        repliedCount?: number
        message?: string
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || `Reply sync failed (HTTP ${res.status})`)
      }
      setSyncFeedback((prev) => ({
        ...prev,
        [campaignId]:
          data.message ||
          `Synced replies (${data.repliedCount ?? 0} total replies recorded).`,
      }))
      await fetchCampaigns()
    } catch (err) {
      setSyncFeedback((prev) => ({
        ...prev,
        [campaignId]: err instanceof Error ? err.message : "Reply sync failed",
      }))
    } finally {
      setSyncingCampaignId(null)
    }
  }

  const handleRecordReply = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!replyTarget) return
    if (!replyText.trim()) {
      setReplyError("Please enter the candidate's reply message.")
      return
    }
    setRecordingReply(true)
    setReplyError("")
    try {
      const res = await fetch(`/api/outreach/recipients/${replyTarget.id}/record-reply`, {
        credentials: "include",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ replyText: replyText.trim() }),
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        throw new Error(data.error || `Failed to log reply (HTTP ${res.status})`)
      }
      setToast(`Recorded reply from ${replyTarget.candidateName}.`)
      setReplyTarget(null)
      setReplyText("")
      await fetchCampaigns()
    } catch (err) {
      setReplyError(err instanceof Error ? err.message : "Failed to log reply")
    } finally {
      setRecordingReply(false)
    }
  }

  // MC-262 & MC-267: Resume interrupted campaign or retry only temporary failures
  const handleResumeOrRetry = async (
    camp: OutreachCampaign,
    mode: "resume" | "retry-temp",
  ) => {
    const linkedJob = camp.jobId ? allJobsById[camp.jobId] : undefined
    if (linkedJob && !isJobAcceptingApplications(linkedJob.status)) {
      setSyncFeedback((prev) => ({
        ...prev,
        [camp.id]: `Paused — "${linkedJob.title}" is ${linkedJob.status} and no longer accepting applications.`,
      }))
      return
    }

    const recipients = Array.isArray(camp.recipients) ? camp.recipients : []
    const completedCount = recipients.filter(
      (r) => r.status === "SENT" || r.status === "REPLIED",
    ).length
    const targets = recipients.filter((r) => {
      if (r.status === "SENT" || r.status === "REPLIED") return false
      if (mode === "retry-temp") {
        return classifyFailureType(r.error, r.candidateEmail) === "temporary"
      }
      return true
    })
    const targetCandidateIds = Array.from(
      new Set(targets.map((r) => r.candidateId).filter((id): id is string => Boolean(id))),
    )
    if (targetCandidateIds.length === 0) {
      setSyncFeedback((prev) => ({
        ...prev,
        [camp.id]:
          mode === "retry-temp"
            ? "No retryable temporary failures with linked candidate IDs found."
            : "All recipients already have a completed receipt or lack linked candidate IDs.",
      }))
      return
    }

    setResumingCampaignId(camp.id)
    try {
      const res = await fetch("/api/outreach/campaigns", {
        credentials: "include",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          name: `${camp.name} (${mode === "retry-temp" ? "Retry Temp" : "Resumed"})`,
          jobId: camp.jobId || undefined,
          targetSegment: camp.targetSegment,
          subject: camp.subject,
          body: camp.body,
          candidateIds: targetCandidateIds,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        sentCount?: number
        failedCount?: number
        campaign?: OutreachCampaign
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || `Resume failed (HTTP ${res.status})`)
      }
      const sent = data.campaign?.sentCount ?? data.sentCount ?? 0
      const failed = data.campaign?.failedCount ?? data.failedCount ?? 0
      setSyncFeedback((prev) => ({
        ...prev,
        [camp.id]: `${mode === "retry-temp" ? "Retried temporary failures" : "Resumed remaining"}: ${sent} sent, ${failed} failed (${completedCount} previously confirmed recipient(s) skipped).`,
      }))
      await fetchCampaigns()
    } catch (err) {
      setSyncFeedback((prev) => ({
        ...prev,
        [camp.id]: err instanceof Error ? err.message : "Resume request failed",
      }))
    } finally {
      setResumingCampaignId(null)
    }
  }

  const toggleExpand = (id: string) => {
    setExpandedCampaignIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="eyebrow text-blue-700">Live Recruitment Outreach</span>
            <Badge tone="blue">PostgreSQL Backed</Badge>
            <Badge tone="green">SMTP & Reply Sync</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Job Outreach & Candidate Response Center
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-3xl">
            Target matched or immediate-joining candidates for an active job, send personalized outreach emails with one-click apply links, and track live candidate replies.
          </p>
        </div>
        <Button
          variant="secondary"
          onClick={() => {
            void fetchJobs()
            void fetchCampaigns()
          }}
          disabled={campaignsLoading || jobsLoading}
        >
          <RefreshCw size={15} className={campaignsLoading ? "animate-spin" : ""} /> Refresh Data
        </Button>
      </div>

      {pageError && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
          <AlertCircle size={16} className="shrink-0" />
          <span>{pageError}</span>
        </div>
      )}

      {toast && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 size={16} className="shrink-0" />
            {toast}
          </span>
          <button
            type="button"
            onClick={() => setToast("")}
            className="text-xs font-semibold text-emerald-700 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <Card className="p-4 border-l-4 border-l-blue-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Total Campaigns
          </span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {kpis.totalCampaigns}
          </strong>
          <span className="text-xs text-blue-600 font-semibold mt-1 block">
            Saved in PostgreSQL
          </span>
        </Card>

        <Card className="p-4 border-l-4 border-l-indigo-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Emails Sent
          </span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {kpis.emailsSent}
          </strong>
          <span className="text-xs text-indigo-600 font-semibold mt-1 block">
            Delivered via SMTP
          </span>
        </Card>

        <Card className="p-4 border-l-4 border-l-emerald-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Candidate Replies
          </span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {kpis.candidateReplies}
          </strong>
          <span className="text-xs text-emerald-600 font-semibold mt-1 block">
            Synced & logged responses
          </span>
        </Card>

        <Card className="p-4 border-l-4 border-l-purple-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Overall Response Rate
          </span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {kpis.responseRatePct}%
          </strong>
          <span className="text-xs text-purple-600 font-semibold mt-1 block">
            Replies / Emails Sent
          </span>
        </Card>
      </div>

      {/* Step 1 — Select Job & Candidate Type */}
      <Card className="p-5 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-3">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-blue-700">
              Step 1
            </span>
            <h2 className="text-lg font-bold text-gray-900">
              Select Job & Candidate Type
            </h2>
          </div>
          <Badge tone="blue">
            {previewLoading
              ? "Matching candidates..."
              : `${previewTotal} matching · ${selectedIds.size} selected`}
          </Badge>
        </div>

        {/* Job Selector + Optional Filters */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Active Job Requisition
            </label>
            <Select
              value={selectedJobId}
              onChange={(e) => {
                nameEditedRef.current = false
                setSelectedJobId(e.target.value)
              }}
              disabled={jobsLoading}
            >
              <option value="">General Outreach (No specific job)</option>
              {jobs.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                  {job.location ? ` — ${job.location}` : ""}
                  {job.organization?.name ? ` (${job.organization.name})` : ""}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Filter by Skills (optional, comma-separated)
            </label>
            <Input
              value={skillsInput}
              onChange={(e) => setSkillsInput(e.target.value)}
              placeholder="e.g. React, TypeScript, Node.js"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                City (optional)
              </label>
              <Input
                value={cityInput}
                onChange={(e) => setCityInput(e.target.value)}
                placeholder="e.g. Bengaluru"
              />
            </div>
            {targetSegment === "TOP_MATCH" && (
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Min Match %
                </label>
                <Input
                  type="number"
                  min={0}
                  max={100}
                  value={minScore}
                  onChange={(e) =>
                    setMinScore(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                  }
                />
              </div>
            )}
          </div>
        </div>

        {/* Candidate Type Selector Cards */}
        <div>
          <label className="block text-xs font-semibold text-gray-700 mb-2">
            Candidate Segment
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {SEGMENT_CARDS.map((card) => {
              const active = targetSegment === card.id
              return (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => {
                    nameEditedRef.current = false
                    setTargetSegment(card.id)
                  }}
                  className={`text-left rounded-xl border p-3.5 transition-all ${
                    active
                      ? "border-blue-600 bg-blue-50/70 ring-2 ring-blue-600/20"
                      : "border-gray-200 bg-white hover:border-gray-300"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <span className="text-sm font-bold text-gray-900">{card.title}</span>
                    <Badge tone={active ? "blue" : "neutral"}>{card.badge}</Badge>
                  </div>
                  <p className="text-xs text-gray-600 leading-relaxed">{card.subtitle}</p>
                </button>
              )
            })}
          </div>
        </div>

        {/* Preview Candidates List */}
        <div className="border border-gray-200 rounded-xl overflow-hidden">
          <div className="bg-gray-50 px-4 py-2.5 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-gray-800">
              <Users size={16} className="text-blue-600" />
              <span>Matching Candidates ({previewCandidates.length})</span>
              {frozenAudience && (
                <Badge tone="blue">Frozen ({frozenAudience.members.length})</Badge>
              )}
              {suppressedSelectedCount > 0 && (
                <Badge tone="amber">{suppressedSelectedCount} applied · suppressed</Badge>
              )}
            </div>
            <div className="flex items-center gap-3">
              {previewCandidates.length > 0 && !frozenAudience && (
                <button
                  type="button"
                  onClick={handleFreezeAudience}
                  className="text-xs font-semibold text-indigo-700 hover:underline"
                >
                  Freeze approved audience
                </button>
              )}
              {frozenAudience && (
                <button
                  type="button"
                  onClick={() => setFrozenAudience(null)}
                  className="text-xs font-semibold text-gray-600 hover:underline"
                >
                  Unfreeze audience
                </button>
              )}
              {previewCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setExportModalOpen(true)}
                  className="text-xs font-semibold text-emerald-700 hover:underline"
                >
                  Export &amp; Exclusions
                </button>
              )}
              {previewCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={toggleAllCandidates}
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  {selectedIds.size === previewCandidates.length
                    ? "Deselect All"
                    : "Select All"}
                </button>
              )}
            </div>
          </div>

          {frozenAudience && (
            <div className="px-4 py-3 bg-indigo-50 border-b border-indigo-200 text-xs text-indigo-950 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Audience frozen at <strong>{formatTimestamp(frozenAudience.frozenAt)}</strong> with{" "}
                  <strong>{frozenAudience.members.length}</strong> approved candidates. Launch sends only to this snapshot.
                </span>
                {audienceDiff.additions.length > 0 && (
                  <button
                    type="button"
                    onClick={handleConfirmAllAdditions}
                    className="font-semibold text-indigo-700 hover:underline"
                  >
                    Confirm all additions ({audienceDiff.additions.length})
                  </button>
                )}
              </div>
              {audienceDiff.additions.length > 0 && (
                <div className="space-y-1">
                  <strong className="block text-amber-900">
                    Proposed additions requiring confirmation ({audienceDiff.additions.length}):
                  </strong>
                  <div className="flex flex-wrap gap-1.5">
                    {audienceDiff.additions.map((cand) => {
                      const cid = cand.candidateId || cand.id
                      return (
                        <button
                          key={cid}
                          type="button"
                          onClick={() => handleConfirmAddition(cand)}
                          className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white px-2.5 py-0.5 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                        >
                          + Add {resolveCandidateName(cand)}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}
              {audienceDiff.removals.length > 0 && (
                <p className="text-amber-900">
                  <strong>No longer matching current filter ({audienceDiff.removals.length}):</strong>{" "}
                  {audienceDiff.removals.map((m) => m.name).join(", ")}
                </p>
              )}
            </div>
          )}

          {previewError ? (
            <div className="p-4 text-sm text-red-700 bg-red-50 flex items-center gap-2">
              <AlertCircle size={16} />
              <span>{previewError}</span>
            </div>
          ) : previewLoading ? (
            <div className="p-6 text-center text-sm text-gray-500">
              Querying live candidate database...
            </div>
          ) : previewCandidates.length === 0 ? (
            <div className="p-6 text-center text-sm text-gray-500">
              No candidates match the current job & segment filters. Try broadening the segment or clearing skill/city filters.
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto divide-y divide-gray-100">
              {previewCandidates.map((cand) => {
                const cid = cand.candidateId || cand.id
                const checked = selectedIds.has(cid)
                const name = resolveCandidateName(cand)
                const email = resolveCandidateEmail(cand)
                const deferredInfo = frequencyLimitSummary.deferredById.get(cid)
                return (
                  <label
                    key={cid}
                    className={`flex items-center justify-between gap-3 px-4 py-2.5 cursor-pointer hover:bg-gray-50 ${
                      checked ? "bg-blue-50/30" : ""
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCandidate(cid)}
                        className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-gray-900 truncate">
                            {name}
                          </span>
                          {email && (
                            <span className="text-xs text-gray-500 truncate">{email}</span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 text-xs text-gray-500 mt-0.5 flex-wrap">
                          {cand.city && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin size={12} /> {cand.city}
                            </span>
                          )}
                          {(cand.noticePeriod || cand.noticePeriodDays != null) && (
                            <span className="inline-flex items-center gap-1">
                              <Clock size={12} />{" "}
                              {cand.noticePeriod || `${cand.noticePeriodDays} days`}
                            </span>
                          )}
                          {Array.isArray(cand.skills) && cand.skills.length > 0 && (
                            <span className="truncate max-w-md">
                              {cand.skills.slice(0, 4).join(", ")}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {suppressedCandidateIds.has(cid) && (
                        <Badge tone="green">Applied · Suppressed</Badge>
                      )}
                      {deferredInfo && (
                        <Badge tone="amber">
                          Deferred until{" "}
                          {deferredInfo.deferUntil.toLocaleDateString(undefined, {
                            month: "short",
                            day: "numeric",
                          })}
                        </Badge>
                      )}
                      {typeof cand.matchScore === "number" && (
                        <Badge tone={cand.matchScore >= 65 ? "green" : "amber"}>
                          {Math.round(cand.matchScore)}% match
                        </Badge>
                      )}
                    </div>
                  </label>
                )
              })}
            </div>
          )}
        </div>
      </Card>

      {/* Step 2 — Compose & Send Job Outreach Mail */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-3">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-blue-700">
              Step 2
            </span>
            <h2 className="text-lg font-bold text-gray-900">
              Compose & Send Job Outreach Mail
            </h2>
          </div>
          <Button
            variant="ghost"
            onClick={() => {
              subjectEditedRef.current = false
              bodyEditedRef.current = false
              const tpl = buildEmailTemplate(selectedJob, companyFallback)
              setSubject(tpl.subject)
              setBody(tpl.body)
            }}
          >
            <Sparkles size={14} /> Reset to Job Template
          </Button>
        </div>

        <form onSubmit={handleSendCampaign} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Campaign Name
              </label>
              <Input
                value={campaignName}
                onChange={(e) => {
                  nameEditedRef.current = true
                  setCampaignName(e.target.value)
                }}
                placeholder="e.g. Senior Backend Engineer · Top AI Matched"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                Email Subject
              </label>
              <Input
                value={subject}
                onChange={(e) => {
                  subjectEditedRef.current = true
                  setSubject(e.target.value)
                }}
                placeholder="Subject line"
                required
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-semibold text-gray-700">
                Email Body (supports <code className="text-blue-700">{"{{candidateName}}"}</code>)
              </label>
              {selectedJob && (
                <span className="text-xs text-gray-500">
                  Apply link included: <code>/apply/{selectedJob.id}</code>
                </span>
              )}
            </div>
            <textarea
              aria-label="Outreach email body"
              rows={7}
              value={body}
              onChange={(e) => {
                bodyEditedRef.current = true
                setBody(e.target.value)
              }}
              className="input w-full font-sans text-sm leading-relaxed"
              required
            />
          </div>

          {/* MC-265: Scheduled send window respecting recipient local working day */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                <CalendarClock size={14} className="text-blue-600" />
                <span>Send Window (Recipient Local Working Day)</span>
              </div>
              <Badge tone={sendWindowEvaluation.shifted ? "amber" : "green"}>
                {sendWindowEvaluation.shifted ? "Auto-shifted" : "Allowed now"}
              </Badge>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-slate-600">
                Proposed send:
                <input
                  type="datetime-local"
                  value={proposedSendAt}
                  onChange={(e) => setProposedSendAt(e.target.value)}
                  className="border border-slate-300 rounded px-2 py-0.5 bg-white text-slate-800 text-[11px]"
                />
              </label>
              <span className="text-slate-700">
                Next allowed local window:{" "}
                <strong>
                  {sendWindowEvaluation.sendAt.toLocaleString(undefined, {
                    weekday: "short",
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </strong>{" "}
                — {sendWindowEvaluation.reason}
              </span>
            </div>
            {sendWindowEvaluation.sampleTimezones.length > 0 && (
              <div className="text-[11px] text-slate-500">
                Recipient timezones:{" "}
                {sendWindowEvaluation.sampleTimezones
                  .map((s) => `${s.city} (${s.tz})`)
                  .join(" · ")}{" "}
                · Preview only (server dispatches immediately on submit).
              </div>
            )}
          </div>

          {selectedJobClosed && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950 flex items-center gap-2">
              <PauseCircle size={16} className="shrink-0 text-amber-700" />
              <span>
                <strong>Campaign paused:</strong> {selectedJob?.title} is{" "}
                <strong>{selectedJob?.status}</strong> and no longer accepting applications.
              </span>
            </div>
          )}

          {sendError && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
              <XCircle size={16} className="shrink-0" />
              <span>{sendError}</span>
            </div>
          )}

          {sendResult && (
            <div
              className={`rounded-xl border px-4 py-3 text-sm space-y-1.5 ${
                sendResult.failedCount > 0 && sendResult.sentCount === 0
                  ? "border-amber-300 bg-amber-50 text-amber-900"
                  : sendResult.failedCount > 0
                    ? "border-amber-200 bg-amber-50 text-amber-900"
                    : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              <div className="font-semibold flex items-center gap-2">
                {sendResult.sentCount > 0 ? (
                  <CheckCircle2 size={16} className="shrink-0" />
                ) : (
                  <AlertCircle size={16} className="shrink-0" />
                )}
                <span>
                  Campaign "{sendResult.name}" processed: {sendResult.sentCount} sent,{" "}
                  {sendResult.failedCount} failed.
                </span>
              </div>
              {sendResult.message && <p className="text-xs">{sendResult.message}</p>}
              {sendResult.errors.length > 0 && (
                <div className="text-xs bg-white/70 rounded-lg p-2 border border-amber-200">
                  <strong className="block mb-0.5">Delivery / SMTP Details:</strong>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {sendResult.errors.map((errMsg) => (
                      <li key={errMsg}>{errMsg}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-xs text-gray-600 space-y-0.5">
              <div>
                Selected: <strong>{frozenAudience ? frozenAudience.members.length : selectedIds.size}</strong>
                {frozenAudience && <span className="text-indigo-700 font-semibold"> (frozen)</span>}
                {" "}· Deliverable now:{" "}
                <strong className="text-emerald-700">
                  {Math.max(0, activeRecipientSet.length - frequencyLimitSummary.deferredSelectedCount)}
                </strong>
                {suppressedSelectedCount > 0 && (
                  <>
                    {" "}
                    ·{" "}
                    <span className="text-emerald-700 font-semibold">
                      {suppressedSelectedCount} suppressed (active application)
                    </span>
                  </>
                )}
                {frequencyLimitSummary.deferredSelectedCount > 0 && (
                  <>
                    {" "}
                    ·{" "}
                    <span className="text-amber-700 font-semibold">
                      {frequencyLimitSummary.deferredSelectedCount} deferred until{" "}
                      {frequencyLimitSummary.untilLabel} ({frequencyCapDays}-day limit)
                    </span>
                  </>
                )}
              </div>
              <div className="flex items-center gap-2">
                <label htmlFor="outreach-freq-cap" className="text-[11px] text-gray-500">
                  Contact-frequency cap:
                </label>
                <select
                  id="outreach-freq-cap"
                  value={frequencyCapDays}
                  onChange={(e) => setFrequencyCapDays(Number(e.target.value))}
                  className="text-[11px] border border-gray-200 rounded px-1.5 py-0.5 bg-white text-gray-700"
                >
                  <option value={0}>Off</option>
                  <option value={3}>3 days</option>
                  <option value={7}>7 days</option>
                  <option value={14}>14 days</option>
                </select>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <Button
                type="submit"
                disabled={sending || selectedIds.size === 0 || selectedJobClosed}
                className="bg-blue-600 hover:bg-blue-700 text-white"
              >
                <Send size={15} />
                {sending ? "Sending Outreach..." : "Send Outreach Campaign"}
              </Button>
            </div>
          </div>
        </form>
      </Card>

      {/* Step 3 — Sent Campaigns & Candidate Responses */}
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <span className="text-xs font-bold uppercase tracking-wider text-blue-700">
              Step 3
            </span>
            <h2 className="text-lg font-bold text-gray-900">
              Sent Campaigns & Candidate Responses
            </h2>
          </div>
          <span className="text-xs text-gray-500">
            {campaigns.length} {campaigns.length === 1 ? "campaign" : "campaigns"}
          </span>
        </div>

        {/* MC-268: Reply rate by message length, separated by role (Email channel) */}
        {replyRateByLengthByRole.length > 0 && (
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-gray-900">
                  Reply Rate by Message Length (Email Channel)
                </h3>
                <p className="text-xs text-gray-500">
                  Roles are kept separate and every bucket shows its exact sample size (n).
                </p>
              </div>
              <Badge tone="blue">Email only</Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {replyRateByLengthByRole.map((role) => (
                <div
                  key={role.roleKey}
                  className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 space-y-2 text-xs"
                >
                  <strong className="text-gray-900 block truncate">{role.roleLabel}</strong>
                  <div className="grid grid-cols-3 gap-2">
                    {(["Short (<300)", "Medium (300–700)", "Long (>700)"] as const).map(
                      (bucketName) => {
                        const b = role.buckets[bucketName]
                        const rate =
                          b.sent > 0 ? Math.round((b.replied / b.sent) * 1000) / 10 : null
                        return (
                          <div
                            key={bucketName}
                            className="rounded border border-gray-200 bg-white p-2"
                          >
                            <div className="text-[10px] font-semibold text-gray-500">
                              {bucketName}
                            </div>
                            <div className="text-sm font-bold text-gray-900 mt-0.5">
                              {rate != null ? `${rate}%` : "—"}
                            </div>
                            <div className="text-[10px] text-gray-500">
                              n={b.sent} · {b.replied} replies
                            </div>
                          </div>
                        )
                      },
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {campaignsLoading ? (
          <Card className="p-8 text-center text-sm text-gray-500">
            Loading outreach campaigns...
          </Card>
        ) : campaigns.length === 0 ? (
          <Card className="p-6">
            <EmptyState
              icon={<Mail size={28} />}
              title="No outreach campaigns sent yet"
              description="Select a job and candidate segment above, compose your message, and send your first outreach campaign."
            />
          </Card>
        ) : (
          <div className="space-y-3">
            {campaigns.map((camp) => {
              const isExpanded = expandedCampaignIds.has(camp.id)
              const rate =
                camp.sentCount > 0
                  ? Math.round((camp.repliedCount / camp.sentCount) * 1000) / 10
                  : 0
              const recipients = Array.isArray(camp.recipients) ? camp.recipients : []
              const linkedJob = camp.jobId ? allJobsById[camp.jobId] : undefined
              const jobPaused = Boolean(
                linkedJob && !isJobAcceptingApplications(linkedJob.status),
              )
              const completedCount = recipients.filter(
                (r) => r.status === "SENT" || r.status === "REPLIED",
              ).length
              const incompleteRecipients = recipients.filter(
                (r) => r.status !== "SENT" && r.status !== "REPLIED",
              )
              const tempFailures = incompleteRecipients.filter(
                (r) =>
                  r.status === "FAILED" &&
                  classifyFailureType(r.error, r.candidateEmail) === "temporary",
              )
              const permFailures = incompleteRecipients.filter(
                (r) =>
                  r.status === "FAILED" &&
                  classifyFailureType(r.error, r.candidateEmail) === "permanent",
              )

              return (
                <Card key={camp.id} className="overflow-hidden">
                  <div className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-bold text-gray-900 truncate">
                          {camp.name}
                        </h3>
                        <Badge tone="blue">{getSegmentLabel(camp.targetSegment)}</Badge>
                        {camp.jobId && (
                          <Badge tone="neutral">
                            Job: {linkedJob ? linkedJob.title : `${camp.jobId.slice(0, 8)}…`}
                          </Badge>
                        )}
                        {jobPaused && (
                          <Badge tone="red">
                            <PauseCircle size={11} className="inline mr-1" />
                            Paused — Role {linkedJob?.status || "Closed"}
                          </Badge>
                        )}
                      </div>
                      <p className="text-xs text-gray-500 truncate">
                        Subject: {camp.subject} · Sent {formatTimestamp(camp.createdAt)}
                        {incompleteRecipients.length > 0 &&
                          ` · ${completedCount} confirmed, ${incompleteRecipients.length} pending/failed`}
                      </p>
                    </div>

                    <div className="flex items-center gap-2.5 flex-wrap">
                      <div className="flex items-center gap-2 text-xs font-semibold bg-gray-50 border border-gray-200 rounded-lg px-3 py-1.5">
                        <span className="text-blue-700">{camp.sentCount} Sent</span>
                        {camp.failedCount > 0 && (
                          <span className="text-red-600">· {camp.failedCount} Failed</span>
                        )}
                        <span className="text-emerald-700">
                          · {camp.repliedCount} Replied
                        </span>
                        <span className="text-purple-700">· {rate}% Rate</span>
                      </div>

                      {incompleteRecipients.length > 0 && (
                        <Button
                          variant="secondary"
                          disabled={jobPaused || resumingCampaignId === camp.id}
                          onClick={() => void handleResumeOrRetry(camp, "resume")}
                          title={
                            jobPaused
                              ? "Role is no longer accepting applications"
                              : `Send only to the ${incompleteRecipients.length} recipient(s) without a completed receipt`
                          }
                        >
                          <PlayCircle size={14} />
                          {resumingCampaignId === camp.id
                            ? "Resuming..."
                            : `Resume remaining (${incompleteRecipients.length})`}
                        </Button>
                      )}

                      <Button
                        variant="secondary"
                        onClick={() => void handleSyncReplies(camp.id)}
                        disabled={syncingCampaignId === camp.id}
                      >
                        <RefreshCw
                          size={14}
                          className={syncingCampaignId === camp.id ? "animate-spin" : ""}
                        />
                        {syncingCampaignId === camp.id ? "Syncing..." : "Sync Replies"}
                      </Button>

                      <Button variant="ghost" onClick={() => toggleExpand(camp.id)}>
                        {isExpanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                        {isExpanded ? "Hide" : `Recipients (${recipients.length})`}
                      </Button>
                    </div>
                  </div>

                  {syncFeedback[camp.id] && (
                    <div className="px-4 py-2 bg-blue-50 border-t border-blue-100 text-xs text-blue-800">
                      {syncFeedback[camp.id]}
                    </div>
                  )}

                  {isExpanded && (
                    <div className="border-t border-gray-200 overflow-x-auto">
                      {/* MC-267: Split failure retry controls */}
                      {(tempFailures.length > 0 || permFailures.length > 0) && (
                        <div className="px-4 py-2.5 bg-slate-50 border-b border-gray-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2 flex-wrap">
                            <Badge tone="amber">
                              {tempFailures.length} temporary provider failure(s) · retryable
                            </Badge>
                            <Badge tone="red">
                              {permFailures.length} permanent / invalid address(es) · fix required
                            </Badge>
                          </div>
                          {tempFailures.length > 0 && (
                            <Button
                              variant="secondary"
                              className="text-[11px] px-2.5 py-1"
                              disabled={jobPaused || resumingCampaignId === camp.id}
                              onClick={() => void handleResumeOrRetry(camp, "retry-temp")}
                            >
                              <RefreshCw size={12} />
                              Retry temporary ({tempFailures.length})
                            </Button>
                          )}
                        </div>
                      )}
                      {recipients.length === 0 ? (
                        <div className="p-4 text-xs text-gray-500">
                          No recipient records found for this campaign.
                        </div>
                      ) : (
                        <table className="w-full text-left text-sm">
                          <thead className="bg-gray-50 text-xs uppercase text-gray-500 border-b border-gray-200">
                            <tr>
                              <th className="px-4 py-2.5 font-semibold">Candidate</th>
                              <th className="px-4 py-2.5 font-semibold">Email</th>
                              <th className="px-4 py-2.5 font-semibold">Status</th>
                              <th className="px-4 py-2.5 font-semibold">Reply Message</th>
                              <th className="px-4 py-2.5 font-semibold">Timestamp</th>
                              <th className="px-4 py-2.5 font-semibold text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-100">
                            {recipients.map((rec) => (
                              <tr key={rec.id} className="hover:bg-gray-50/70">
                                <td className="px-4 py-2.5 font-medium text-gray-900 whitespace-nowrap">
                                  {rec.candidateName}
                                </td>
                                <td className="px-4 py-2.5 text-xs text-gray-600 whitespace-nowrap">
                                  {rec.candidateEmail}
                                </td>
                                <td className="px-4 py-2.5 whitespace-nowrap">
                                  <div className="flex flex-col gap-0.5">
                                    <Badge tone={getRecipientTone(rec.status)}>
                                      {rec.status}
                                    </Badge>
                                    {camp.jobId &&
                                      applicationsList.some(
                                        (app) =>
                                          app.jobId === camp.jobId &&
                                          !TERMINAL_APP_STAGES.has(app.stage) &&
                                          ((rec.candidateId && app.candidateId === rec.candidateId) ||
                                            (app.candidateName &&
                                              app.candidateName.trim().toLowerCase() ===
                                                rec.candidateName.trim().toLowerCase())),
                                      ) && (
                                        <span className="text-[11px] font-medium text-emerald-700">
                                          Follow-ups stopped (applied)
                                        </span>
                                      )}
                                    {rec.status === "FAILED" && (
                                      <>
                                        <span
                                          className={`text-[10px] font-semibold ${
                                            classifyFailureType(rec.error, rec.candidateEmail) ===
                                            "permanent"
                                              ? "text-red-700"
                                              : "text-amber-700"
                                          }`}
                                        >
                                          {classifyFailureType(rec.error, rec.candidateEmail) ===
                                          "permanent"
                                            ? "Invalid address · fix required"
                                            : "Temp failure · retryable"}
                                        </span>
                                        {rec.error && (
                                          <span
                                            className="text-[11px] text-red-600 max-w-xs truncate"
                                            title={rec.error}
                                          >
                                            {rec.error}
                                          </span>
                                        )}
                                      </>
                                    )}
                                  </div>
                                </td>
                                <td className="px-4 py-2.5 text-xs text-gray-700 max-w-xs">
                                  {rec.replyText ? (
                                    <span className="line-clamp-2">{rec.replyText}</span>
                                  ) : (
                                    <span className="text-gray-400">—</span>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-xs text-gray-500 whitespace-nowrap">
                                  {formatTimestamp(rec.repliedAt || rec.sentAt)}
                                </td>
                                <td className="px-4 py-2.5 text-right whitespace-nowrap">
                                  <Button
                                    variant="ghost"
                                    onClick={() => {
                                      setReplyTarget(rec)
                                      setReplyText(rec.replyText || "")
                                      setReplyError("")
                                    }}
                                  >
                                    <MessageSquarePlus size={14} />
                                    {rec.status === "REPLIED" ? "Update Reply" : "Log Reply"}
                                  </Button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </Card>
              )
            })}
          </div>
        )}
      </div>

      {/* MC-269: Export Breakdown & Unique Exclusions Modal */}
      <Modal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        title="Export Preview & Exclusion Breakdown"
      >
        <div className="space-y-4 text-sm">
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 space-y-1.5 text-xs">
            <div className="flex justify-between font-semibold text-gray-900">
              <span>Source audience</span>
              <span>{exportBreakdown.sourceTotal}</span>
            </div>
            <div className="flex justify-between text-emerald-800">
              <span>Eligible to export</span>
              <strong>{exportBreakdown.eligible.length}</strong>
            </div>
            <div className="border-t border-gray-200 pt-1.5 space-y-1 text-gray-700">
              <div className="flex justify-between">
                <span>Excluded — Missing or invalid email</span>
                <span>{exportBreakdown.buckets.invalid_email.length}</span>
              </div>
              <div className="flex justify-between">
                <span>Excluded — Active application (suppressed)</span>
                <span>{exportBreakdown.buckets.active_application.length}</span>
              </div>
              <div className="flex justify-between">
                <span>Excluded — Frequency cap deferred</span>
                <span>{exportBreakdown.buckets.frequency_cap.length}</span>
              </div>
              <div className="flex justify-between">
                <span>Excluded — Unchecked by recruiter</span>
                <span>{exportBreakdown.buckets.unchecked.length}</span>
              </div>
            </div>
            <div className="border-t border-gray-200 pt-1.5 flex justify-between font-bold text-gray-900">
              <span>Uniquely excluded total</span>
              <span>{exportBreakdown.excludedCount}</span>
            </div>
            <div className="flex items-center justify-between pt-1">
              <span className="text-gray-600">
                Check: {exportBreakdown.eligible.length} + {exportBreakdown.excludedCount} ={" "}
                {exportBreakdown.sourceTotal}
              </span>
              <Badge tone={exportBreakdown.reconciles ? "green" : "red"}>
                {exportBreakdown.reconciles ? "Reconciled" : "Mismatch"}
              </Badge>
            </div>
          </div>
          <p className="text-[11px] text-gray-500">
            Each excluded recipient is counted once under its highest-priority exclusion reason so
            eligible + uniquely excluded always equals the source audience.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setExportModalOpen(false)}>
              Close
            </Button>
            <Button
              disabled={exportBreakdown.eligible.length === 0}
              onClick={handleDownloadEligibleCsv}
            >
              Download Eligible CSV ({exportBreakdown.eligible.length})
            </Button>
          </div>
        </div>
      </Modal>

      {/* Log Reply Modal */}
      <Modal
        open={Boolean(replyTarget)}
        onClose={() => setReplyTarget(null)}
        title={
          replyTarget
            ? `Log Candidate Reply — ${replyTarget.candidateName}`
            : "Log Candidate Reply"
        }
      >
        <form onSubmit={handleRecordReply} className="space-y-4">
          {replyTarget && (
            <p className="text-xs text-gray-600">
              Recording reply from <strong>{replyTarget.candidateName}</strong> (
              {replyTarget.candidateEmail})
            </p>
          )}
          <div>
            <label className="block text-xs font-semibold text-gray-700 mb-1.5">
              Reply Message
            </label>
            <textarea
              aria-label="Candidate reply message"
              rows={4}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              placeholder="Paste or summarize the candidate's response..."
              className="input w-full text-sm"
              required
            />
          </div>
          {replyError && (
            <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {replyError}
            </div>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReplyTarget(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={recordingReply}>
              {recordingReply ? "Saving..." : "Save Reply"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}

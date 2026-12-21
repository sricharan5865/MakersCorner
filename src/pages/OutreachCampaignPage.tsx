import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Mail,
  MapPin,
  MessageSquarePlus,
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
  const companyFallback = user?.organizationName || "Our Team"

  // Jobs & Campaigns
  const [jobs, setJobs] = useState<JobOption[]>([])
  const [jobsLoading, setJobsLoading] = useState(true)
  const [campaigns, setCampaigns] = useState<OutreachCampaign[]>([])
  const [campaignsLoading, setCampaignsLoading] = useState(true)
  const [pageError, setPageError] = useState("")
  const [toast, setToast] = useState("")

  // Step 1: Selection & Preview
  const [selectedJobId, setSelectedJobId] = useState<string>("")
  const [targetSegment, setTargetSegment] = useState<TargetSegment>("TOP_MATCH")
  const [skillsInput, setSkillsInput] = useState("")
  const [cityInput, setCityInput] = useState("")
  const [minScore, setMinScore] = useState(65)
  const [previewCandidates, setPreviewCandidates] = useState<PreviewCandidate[]>([])
  const [previewTotal, setPreviewTotal] = useState(0)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState("")
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())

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
    () => jobs.find((j) => j.id === selectedJobId),
    [jobs, selectedJobId],
  )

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

  const fetchCampaigns = useCallback(async () => {
    setCampaignsLoading(true)
    try {
      const res = await fetch("/api/outreach/campaigns", {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = (await res.json().catch(() => ({}))) as {
        campaigns?: OutreachCampaign[]
        error?: string
      }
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
      setPageError(err instanceof Error ? err.message : "Failed to load outreach campaigns")
    } finally {
      setCampaignsLoading(false)
    }
  }, [token])

  const fetchJobs = useCallback(async () => {
    setJobsLoading(true)
    try {
      const res = await fetch("/api/jobs?status=ACTIVE&limit=100", {
        credentials: "include",
        headers: { Authorization: `Bearer ${token}` },
      })
      const data = (await res.json().catch(() => ({}))) as {
        jobs?: JobOption[]
        error?: string
      }
      if (!res.ok) {
        throw new Error(data.error || `Failed to load active jobs (HTTP ${res.status})`)
      }
      const activeList = (data.jobs ?? []).filter(
        (j) => !j.status || j.status.toUpperCase() === "ACTIVE",
      )
      setJobs(activeList)
      if (activeList.length > 0) {
        setSelectedJobId((prev) => prev || activeList[0].id)
      }
    } catch (err) {
      setPageError(err instanceof Error ? err.message : "Failed to load active jobs")
    } finally {
      setJobsLoading(false)
    }
  }, [token])

  useEffect(() => {
    void fetchJobs()
    void fetchCampaigns()
  }, [fetchJobs, fetchCampaigns])

  // Pre-fill subject, body, and default campaign name when job or segment changes
  useEffect(() => {
    const tpl = buildEmailTemplate(selectedJob, companyFallback)
    setSubject(tpl.subject)
    setBody(tpl.body)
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
            Authorization: `Bearer ${token}`,
          },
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

    if (selectedIds.size === 0) {
      setSendError("Select at least one candidate in Step 1 before sending.")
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
          Authorization: `Bearer ${token}`,
        },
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
          candidateIds: Array.from(selectedIds),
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
        headers: { Authorization: `Bearer ${token}` },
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
    if (!token || !replyTarget) return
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
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ replyText: replyText.trim() }),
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
            </div>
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
                    {typeof cand.matchScore === "number" && (
                      <Badge tone={cand.matchScore >= 65 ? "green" : "amber"}>
                        {Math.round(cand.matchScore)}% match
                      </Badge>
                    )}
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
                onChange={(e) => setSubject(e.target.value)}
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
              rows={7}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="input w-full font-sans text-sm leading-relaxed"
              required
            />
          </div>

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
                    {sendResult.errors.map((errMsg, idx) => (
                      <li key={idx}>{errMsg}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <span className="text-xs text-gray-500">
              Will dispatch to <strong>{selectedIds.size}</strong> selected{" "}
              {selectedIds.size === 1 ? "candidate" : "candidates"}.
            </span>
            <Button
              type="submit"
              disabled={sending || selectedIds.size === 0}
              className="bg-blue-600 hover:bg-blue-700 text-white"
            >
              <Send size={15} />
              {sending ? "Sending Outreach..." : "Send Outreach Campaign"}
            </Button>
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
                          <Badge tone="neutral">Job: {camp.jobId.slice(0, 8)}…</Badge>
                        )}
                      </div>
                      <p className="text-xs text-gray-500 truncate">
                        Subject: {camp.subject} · Sent {formatTimestamp(camp.createdAt)}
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
                                    {rec.status === "FAILED" && rec.error && (
                                      <span
                                        className="text-[11px] text-red-600 max-w-xs truncate"
                                        title={rec.error}
                                      >
                                        {rec.error}
                                      </span>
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

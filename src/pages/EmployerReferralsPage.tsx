import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Link, useSearchParams } from "react-router"
import { getToken } from "../lib/authToken"
import {
  ArrowLeft,
  Award,
  Check,
  CheckCircle2,
  Copy,
  Gift,
  Link2,
  Plus,
  RefreshCw,
  Search,
  Share2,
  TrendingUp,
  UserPlus,
  Users,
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
import { ListSkeleton } from "../components/MotionPrimitives"

export interface ReferralRecord {
  id: string
  organizationId: string
  jobId?: string | null
  jobTitle?: string | null
  referrerName: string
  referrerEmail: string
  candidateName: string
  candidateEmail: string
  candidatePhone?: string | null
  referralCode: string
  status: string
  bonusAmount: number
  notes?: string | null
  createdAt: string
}

interface ReferralAnalytics {
  totalReferrals: number
  hiredCount: number
  totalBonusAmount: number
  conversionRate?: number
}

interface JobOption {
  id: string
  title: string
  department?: string
  organizationId?: string
  organization?: { id: string; name: string }
}

const REFERRAL_STATUSES = [
  "SUBMITTED",
  "REVIEWING",
  "INTERVIEWING",
  "HIRED",
  "PAID",
  "REJECTED",
] as const

// MC-111: Candidate-controlled limited progress visibility for referrers (local-only preference).
type ReferralShareLevel = "hidden" | "minimal" | "milestone"
const SHARE_PREFS_STORAGE_KEY = "mc_referral_sharing_v1"

const SHARE_LEVEL_LABELS: Record<ReferralShareLevel, string> = {
  hidden: "Permission withdrawn (no progress shown)",
  minimal: "Active / Closed only",
  milestone: "High-level milestone",
}

function getReferrerProgressLabel(status: string, level: ReferralShareLevel): string {
  if (level === "hidden") return "Progress hidden by candidate"
  const s = status.toUpperCase()
  if (level === "minimal") return s === "REJECTED" ? "Process closed" : "Active referral"
  switch (s) {
    case "REVIEWING":
      return "In review"
    case "INTERVIEWING":
      return "Interview stage"
    case "HIRED":
    case "PAID":
      return "Completed — hired"
    case "REJECTED":
      return "Closed — not selected"
    default:
      return "Received"
  }
}

function loadSharePrefs(): Record<string, ReferralShareLevel> {
  try {
    const raw = localStorage.getItem(SHARE_PREFS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, ReferralShareLevel>) : {}
  } catch {
    return {}
  }
}

function saveSharePrefs(prefs: Record<string, ReferralShareLevel>) {
  try {
    localStorage.setItem(SHARE_PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore storage errors
  }
}

// MC-114: Overlapping referral and agency claims resolution (local review log).
interface ClaimOverlapRecord {
  id: string
  candidateEmail: string
  referralId: string
  referralTimestamp: string
  referralEvidence: string
  agencyName: string
  agencyTimestamp: string
  agencyEvidence: string
  approvedOwner: "" | "referral" | "agency"
  decisionNote: string
  decidedAt?: string
  decidedBy?: string
}

const CLAIMS_STORAGE_KEY = "mc_referral_claims_v1"

function loadClaimOverlaps(): ClaimOverlapRecord[] {
  try {
    const raw = localStorage.getItem(CLAIMS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as ClaimOverlapRecord[]) : []
  } catch {
    return []
  }
}

function saveClaimOverlaps(items: ClaimOverlapRecord[]) {
  try {
    localStorage.setItem(CLAIMS_STORAGE_KEY, JSON.stringify(items))
  } catch {
    // Ignore storage errors
  }
}

// MC-112: Job alias mapping so old/new job links resolve to one canonical requisition (local-only).
const JOB_ALIASES_STORAGE_KEY = "mc_job_aliases_v1"

function loadJobAliases(): Record<string, string> {
  try {
    const raw = localStorage.getItem(JOB_ALIASES_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

function saveJobAliases(aliases: Record<string, string>) {
  try {
    localStorage.setItem(JOB_ALIASES_STORAGE_KEY, JSON.stringify(aliases))
  } catch {
    // Ignore storage errors
  }
}

function resolveCanonicalJobId(jobId: string | null | undefined, aliases: Record<string, string>): string {
  if (!jobId) return "__general__"
  let current = jobId
  const seen = new Set<string>()
  while (aliases[current] && !seen.has(current)) {
    seen.add(current)
    current = aliases[current]
  }
  return current
}

// MC-118: Distinct consent invitation delivery status vs candidate declining (local-only).
type ConsentInviteStatus =
  | "not_sent"
  | "awaiting_delivery"
  | "delivered"
  | "delivery_failed"
  | "declined"
  | "consented"

interface ConsentInviteRecord {
  status: ConsentInviteStatus
  note?: string
  updatedAt: string
}

const CONSENT_STORAGE_KEY = "mc_referral_consent_v1"

const CONSENT_STATUS_META: Record<
  ConsentInviteStatus,
  { label: string; tone: "neutral" | "blue" | "green" | "amber" | "purple" | "red" }
> = {
  not_sent: { label: "Not sent", tone: "neutral" },
  awaiting_delivery: { label: "Awaiting delivery", tone: "amber" },
  delivered: { label: "Delivered (pending)", tone: "blue" },
  delivery_failed: { label: "Delivery failed", tone: "red" },
  declined: { label: "Candidate declined", tone: "purple" },
  consented: { label: "Consented", tone: "green" },
}

function loadConsentInvites(): Record<string, ConsentInviteRecord> {
  try {
    const raw = localStorage.getItem(CONSENT_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, ConsentInviteRecord>) : {}
  } catch {
    return {}
  }
}

function saveConsentInvites(map: Record<string, ConsentInviteRecord>) {
  try {
    localStorage.setItem(CONSENT_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Ignore storage errors
  }
}

// MC-113: Separate sourcing introductions from formal employee endorsements (local-only).
type ReferralKind = "endorsement" | "introduction"
const REFERRAL_KINDS_STORAGE_KEY = "mc_referral_kinds_v1"

function loadReferralKinds(): Record<string, ReferralKind> {
  try {
    const raw = localStorage.getItem(REFERRAL_KINDS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, ReferralKind>) : {}
  } catch {
    return {}
  }
}

function saveReferralKinds(map: Record<string, ReferralKind>) {
  try {
    localStorage.setItem(REFERRAL_KINDS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Ignore storage errors
  }
}

// MC-119: Redirect a consenting prospect to another suitable open job while preserving source (local-only).
interface RedirectedReferralRecord {
  id: string
  originalReferralId: string
  sourceCode: string
  referrerName: string
  candidateName: string
  candidateEmail: string
  fromJobTitle: string
  toJobId: string
  toJobTitle: string
  redirectedAt: string
}

const REDIRECTS_STORAGE_KEY = "mc_referral_redirects_v1"

function loadRedirects(): RedirectedReferralRecord[] {
  try {
    const raw = localStorage.getItem(REDIRECTS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as RedirectedReferralRecord[]) : []
  } catch {
    return []
  }
}

function saveRedirects(list: RedirectedReferralRecord[]) {
  try {
    localStorage.setItem(REDIRECTS_STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Ignore storage errors
  }
}

function statusTone(status: string): "neutral" | "blue" | "green" | "amber" | "purple" | "red" {
  switch (status.toUpperCase()) {
    case "HIRED":
    case "PAID":
      return "green"
    case "INTERVIEWING":
      return "purple"
    case "REVIEWING":
      return "blue"
    case "REJECTED":
      return "red"
    default:
      return "amber"
  }
}

function formatInr(amount: number): string {
  return `₹${(Number.isFinite(amount) ? amount : 0).toLocaleString("en-IN")}`
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

export function EmployerReferralsPage() {
  const { user } = useAuth()
  const [referrals, setReferrals] = useState<ReferralRecord[]>([])
  const [analytics, setAnalytics] = useState<ReferralAnalytics>({
    totalReferrals: 0,
    hiredCount: 0,
    totalBonusAmount: 0,
  })
  const [jobs, setJobs] = useState<JobOption[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [toast, setToast] = useState("")

  const [searchQuery, setSearchQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState("ALL")
  const [refreshTick, setRefreshTick] = useState(0)

  // Referral Link Generator state
  const [selectedJobId, setSelectedJobId] = useState("")
  const initializedJobRef = useRef(false)
  const [customRefCode, setCustomRefCode] = useState("")
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Edit Referral Modal
  const [editing, setEditing] = useState<ReferralRecord | null>(null)
  const [editStatus, setEditStatus] = useState("SUBMITTED")
  const [editBonus, setEditBonus] = useState("0")
  const [editNotes, setEditNotes] = useState("")
  const [editShareLevel, setEditShareLevel] = useState<ReferralShareLevel>("minimal")
  const [editConsentStatus, setEditConsentStatus] = useState<ConsentInviteStatus>("not_sent")
  const [editConsentNote, setEditConsentNote] = useState("")
  const [editReferralKind, setEditReferralKind] = useState<ReferralKind>("endorsement")
  const [redirectJobId, setRedirectJobId] = useState("")
  const [redirectConsentConfirmed, setRedirectConsentConfirmed] = useState(false)
  const [savingEdit, setSavingEdit] = useState(false)

  // MC-113: Sourcing introduction vs formal employee endorsement (local browser state)
  const [referralKinds, setReferralKinds] = useState<Record<string, ReferralKind>>(() => loadReferralKinds())
  // MC-119: Redirected referrals log (local browser state)
  const [redirects, setRedirects] = useState<RedirectedReferralRecord[]>(() => loadRedirects())

  // MC-111: Local candidate sharing permissions per referral ID
  const [sharePrefs, setSharePrefs] = useState<Record<string, ReferralShareLevel>>(() => loadSharePrefs())

  // MC-112: Job alias -> canonical requisition mapping (local browser state)
  const [jobAliases, setJobAliases] = useState<Record<string, string>>(() => loadJobAliases())
  const [aliasJobIdInput, setAliasJobIdInput] = useState("")
  const [canonicalJobIdInput, setCanonicalJobIdInput] = useState("")

  // MC-118: Consent invitation delivery status per referral ID (local browser state)
  const [consentInvites, setConsentInvites] = useState<Record<string, ConsentInviteRecord>>(() => loadConsentInvites())

  // MC-114: Overlapping referral and agency claim reviews (local log)
  const [claimOverlaps, setClaimOverlaps] = useState<ClaimOverlapRecord[]>(() => loadClaimOverlaps())
  const [claimModalOpen, setClaimModalOpen] = useState(false)
  const [claimReferralId, setClaimReferralId] = useState("")
  const [claimReferralEvidence, setClaimReferralEvidence] = useState("")
  const [claimAgencyName, setClaimAgencyName] = useState("")
  const [claimAgencyTimestamp, setClaimAgencyTimestamp] = useState("")
  const [claimAgencyEvidence, setClaimAgencyEvidence] = useState("")
  const [decisionNoteDrafts, setDecisionNoteDrafts] = useState<Record<string, string>>({})

  // Add Referral Modal
  const [createOpen, setCreateOpen] = useState(false)
  const [newJobId, setNewJobId] = useState("")
  const [newReferrerName, setNewReferrerName] = useState("")
  const [newReferrerEmail, setNewReferrerEmail] = useState("")
  const [newCandidateName, setNewCandidateName] = useState("")
  const [newCandidateEmail, setNewCandidateEmail] = useState("")
  const [newCandidatePhone, setNewCandidatePhone] = useState("")
  const [creating, setCreating] = useState(false)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    setTimeout(() => {
      setToast((prev) => (prev === msg ? "" : prev))
    }, 3000)
  }, [])

  useEffect(() => {
    const token = getToken()
    let active = true
    setLoading(true)
    setError("")
    const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

    Promise.all([
      fetch("/api/referrals", { credentials: "include", headers, signal: AbortSignal.timeout(20000) }).then(async (res) => {
        if (!res.ok) throw new Error(`Failed to load referrals (${res.status})`)
        return res.json()
      }),
      fetch("/api/referrals/analytics", { credentials: "include", headers, signal: AbortSignal.timeout(20000) })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
      fetch("/api/jobs?limit=50", { credentials: "include", headers, signal: AbortSignal.timeout(20000) })
        .then((res) => (res.ok ? res.json() : null))
        .catch(() => null),
    ])
      .then(([listPayload, analyticsPayload, jobsPayload]) => {
        if (!active) return
        const rawList: ReferralRecord[] = Array.isArray(listPayload)
          ? listPayload
          : Array.isArray(listPayload?.referrals)
            ? listPayload.referrals
            : Array.isArray(listPayload?.data)
              ? listPayload.data
              : []
        setReferrals(rawList)

        if (analyticsPayload && typeof analyticsPayload === "object") {
          const a = (analyticsPayload.analytics ?? analyticsPayload) as Record<string, unknown>
          setAnalytics({
            totalReferrals: Number(a.totalReferrals ?? rawList.length) || 0,
            hiredCount:
              Number(
                a.hiredCount ??
                  rawList.filter((r) => ["HIRED", "PAID"].includes(r.status.toUpperCase())).length,
              ) || 0,
            totalBonusAmount:
              Number(
                a.totalBonusAmount ??
                  rawList.reduce((acc, r) => acc + (Number(r.bonusAmount) || 0), 0),
              ) || 0,
            conversionRate:
              typeof a.conversionRate === "number" ? a.conversionRate : undefined,
          })
        } else {
          setAnalytics({
            totalReferrals: rawList.length,
            hiredCount: rawList.filter((r) => ["HIRED", "PAID"].includes(r.status.toUpperCase()))
              .length,
            totalBonusAmount: rawList.reduce((acc, r) => acc + (Number(r.bonusAmount) || 0), 0),
          })
        }

        const rawJobs: JobOption[] = Array.isArray(jobsPayload)
          ? jobsPayload
          : Array.isArray(jobsPayload?.jobs)
            ? jobsPayload.jobs
            : []
        setJobs(rawJobs)
        if (!initializedJobRef.current && rawJobs.length > 0) {
          initializedJobRef.current = true
          setSelectedJobId(rawJobs[0].id)
        }
      })
      .catch((err: unknown) => {
        if (!active) return
        setError(err instanceof Error ? err.message : "Could not load referral data.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [refreshTick])

  const jobTitleMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const j of jobs) {
      map.set(j.id, j.title)
    }
    return map
  }, [jobs])

  const filteredReferrals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return referrals.filter((r) => {
      if (statusFilter !== "ALL" && r.status.toUpperCase() !== statusFilter) return false
      if (!q) return true
      return (
        r.candidateName.toLowerCase().includes(q) ||
        r.candidateEmail.toLowerCase().includes(q) ||
        r.referrerName.toLowerCase().includes(q) ||
        r.referrerEmail.toLowerCase().includes(q) ||
        r.referralCode.toLowerCase().includes(q)
      )
    })
  }, [referrals, searchQuery, statusFilter])

  const origin = typeof window !== "undefined" ? window.location.origin : ""
  const orgId = user?.organizationId || jobs[0]?.organizationId || jobs[0]?.organization?.id || ""
  const generatedApplyLink = useMemo(() => {
    if (!selectedJobId) return ""
    const code = customRefCode.trim()
    const base = `${origin}/apply/${selectedJobId}`
    return code ? `${base}?ref=${encodeURIComponent(code)}` : base
  }, [origin, selectedJobId, customRefCode])

  const generatedReferFormLink = useMemo(() => {
    const params = new URLSearchParams()
    if (orgId) params.set("org", orgId)
    if (selectedJobId) params.set("jobId", selectedJobId)
    const qs = params.toString()
    return `${origin}/refer${qs ? `?${qs}` : ""}`
  }, [origin, orgId, selectedJobId])

  const handleCopy = async (text: string, key: string) => {
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      setTimeout(() => setCopiedKey(null), 2000)
    } catch {
      showToast("Clipboard unavailable. Copy the URL manually.")
    }
  }

  const openEditModal = (r: ReferralRecord) => {
    setEditing(r)
    setEditStatus(r.status || "SUBMITTED")
    setEditBonus(String(r.bonusAmount ?? 0))
    setEditNotes(r.notes || "")
    setEditShareLevel(sharePrefs[r.id] ?? "minimal")
    const consent = consentInvites[r.id]
    setEditConsentStatus(consent?.status ?? "not_sent")
    setEditConsentNote(consent?.note ?? "")
    setEditReferralKind(referralKinds[r.id] ?? "endorsement")
    setRedirectJobId("")
    setRedirectConsentConfirmed(false)
  }

  const updateReferralKind = (referralId: string, kind: ReferralKind) => {
    setReferralKinds((prev) => {
      const next = { ...prev, [referralId]: kind }
      saveReferralKinds(next)
      return next
    })
  }

  const handleRedirectReferral = async () => {
    if (!editing || !redirectJobId || !redirectConsentConfirmed) return
    const targetJob = jobs.find((j) => j.id === redirectJobId)
    if (!targetJob) return
    const entry: RedirectedReferralRecord = {
      id: `redir-${Date.now()}`,
      originalReferralId: editing.id,
      sourceCode: editing.referralCode,
      referrerName: editing.referrerName,
      candidateName: editing.candidateName,
      candidateEmail: editing.candidateEmail,
      fromJobTitle:
        editing.jobTitle || (editing.jobId ? jobTitleMap.get(editing.jobId) : null) || "General",
      toJobId: targetJob.id,
      toJobTitle: targetJob.title,
      redirectedAt: new Date().toISOString(),
    }
    const token = getToken()
    try {
      await fetch(`/api/referrals/${encodeURIComponent(editing.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          status: "REJECTED",
          notes: `Redirected to ${targetJob.title} (source ${editing.referralCode} preserved).`,
        }),
      })
    } catch {
      // Keep local redirect entry honest even if offline
    }
    const nextRedirects = [entry, ...redirects]
    setRedirects(nextRedirects)
    saveRedirects(nextRedirects)
    setEditing(null)
    showToast(`Original referral closed & redirected to "${targetJob.title}" with source preserved (local log).`)
    setRefreshTick((t) => t + 1)
  }

  const updateSharePref = (referralId: string, level: ReferralShareLevel) => {
    setSharePrefs((prev) => {
      const next = { ...prev, [referralId]: level }
      saveSharePrefs(next)
      return next
    })
  }

  const updateConsentInvite = (referralId: string, status: ConsentInviteStatus, note: string) => {
    setConsentInvites((prev) => {
      const next = {
        ...prev,
        [referralId]: {
          status,
          note: note.trim() || undefined,
          updatedAt: new Date().toISOString(),
        },
      }
      saveConsentInvites(next)
      return next
    })
  }

  const handleAddJobAlias = (e: FormEvent) => {
    e.preventDefault()
    const alias = aliasJobIdInput.trim()
    const canonical = canonicalJobIdInput.trim()
    if (!alias || !canonical || alias === canonical) {
      showToast("Provide two distinct job IDs to link an alias to a canonical requisition.")
      return
    }
    setJobAliases((prev) => {
      const next = { ...prev, [alias]: canonical }
      saveJobAliases(next)
      return next
    })
    setAliasJobIdInput("")
    setCanonicalJobIdInput("")
    showToast(`Linked alias "${alias}" to requisition "${canonical}".`)
  }

  const handleRemoveJobAlias = (aliasKey: string) => {
    setJobAliases((prev) => {
      const next = { ...prev }
      delete next[aliasKey]
      saveJobAliases(next)
      return next
    })
  }

  const handleLogClaimOverlap = (e: FormEvent) => {
    e.preventDefault()
    const matched = referrals.find((r) => r.id === claimReferralId)
    if (!matched || !claimAgencyName.trim() || !claimAgencyTimestamp) {
      showToast("Select a referral and enter the agency name and claim date/time.")
      return
    }
    const newClaim: ClaimOverlapRecord = {
      id: `claim-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      candidateEmail: matched.candidateEmail,
      referralId: matched.id,
      referralTimestamp: matched.createdAt,
      referralEvidence:
        claimReferralEvidence.trim() || `Referral code ${matched.referralCode} submitted by ${matched.referrerName}`,
      agencyName: claimAgencyName.trim(),
      agencyTimestamp: new Date(claimAgencyTimestamp).toISOString(),
      agencyEvidence: claimAgencyEvidence.trim() || "Agency submission record",
      approvedOwner: "",
      decisionNote: "",
    }
    setClaimOverlaps((prev) => {
      const next = [newClaim, ...prev]
      saveClaimOverlaps(next)
      return next
    })
    setClaimModalOpen(false)
    setClaimReferralId("")
    setClaimReferralEvidence("")
    setClaimAgencyName("")
    setClaimAgencyTimestamp("")
    setClaimAgencyEvidence("")
    showToast("Overlapping claim logged for review.")
  }

  const resolveClaimOverlap = (claimId: string, owner: "referral" | "agency") => {
    const note = (decisionNoteDrafts[claimId] ?? "").trim()
    setClaimOverlaps((prev) => {
      const next = prev.map((c) =>
        c.id === claimId
          ? {
              ...c,
              approvedOwner: owner,
              decisionNote: note || c.decisionNote,
              decidedAt: new Date().toISOString(),
              decidedBy: user?.fullName || user?.email || "Reviewer",
            }
          : c,
      )
      saveClaimOverlaps(next)
      return next
    })
    showToast(`Claim resolved — approved owner: ${owner === "referral" ? "Referral" : "Agency"}.`)
  }

  const duplicateReferralGroups = useMemo(() => {
    const byEmail = new Map<string, ReferralRecord[]>()
    for (const r of referrals) {
      const key = r.candidateEmail.trim().toLowerCase()
      if (!key) continue
      const list = byEmail.get(key) ?? []
      list.push(r)
      byEmail.set(key, list)
    }
    return Array.from(byEmail.entries()).filter(([, list]) => list.length > 1)
  }, [referrals])

  // MC-112: Consolidated eligibility reviews across job aliases pointing to one canonical requisition.
  const aliasEligibilityReviews = useMemo(() => {
    const byKey = new Map<string, { email: string; canonicalJobId: string; records: ReferralRecord[] }>()
    for (const r of referrals) {
      const email = r.candidateEmail.trim().toLowerCase()
      if (!email) continue
      const canonicalJobId = resolveCanonicalJobId(r.jobId, jobAliases)
      const key = `${email}::${canonicalJobId}`
      const existing = byKey.get(key) ?? { email, canonicalJobId, records: [] }
      existing.records.push(r)
      byKey.set(key, existing)
    }
    return Array.from(byKey.values()).filter((g) => g.records.length > 1)
  }, [referrals, jobAliases])

  // MC-118: Separate counts so delivery failures are never lumped with candidate declines.
  const consentSummary = useMemo(() => {
    let awaitingDelivery = 0
    let deliveryFailed = 0
    let declined = 0
    let consented = 0
    for (const r of referrals) {
      const st = consentInvites[r.id]?.status ?? "not_sent"
      if (st === "awaiting_delivery") awaitingDelivery += 1
      else if (st === "delivery_failed") deliveryFailed += 1
      else if (st === "declined") declined += 1
      else if (st === "consented") consented += 1
    }
    return { awaitingDelivery, deliveryFailed, declined, consented }
  }, [referrals, consentInvites])

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault()
    if (!editing) return
    const token = getToken()
    setSavingEdit(true)
    try {
      const res = await fetch(`/api/referrals/${encodeURIComponent(editing.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          status: editStatus,
          bonusAmount: Math.max(0, Number.parseInt(editBonus, 10) || 0),
          notes: editNotes.trim() || null,
        }),
      })
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(errPayload.error || `Update failed (${res.status})`)
      }
      updateSharePref(editing.id, editShareLevel)
      updateConsentInvite(editing.id, editConsentStatus, editConsentNote)
      updateReferralKind(editing.id, editReferralKind)
      setEditing(null)
      showToast("Referral updated.")
      setRefreshTick((t) => t + 1)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to update referral.")
    } finally {
      setSavingEdit(false)
    }
  }

  const handleCreateReferral = async (e: FormEvent) => {
    e.preventDefault()
    const token = getToken()
    setCreating(true)
    try {
      const res = await fetch("/api/referrals", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          jobId: newJobId || undefined,
          referrerName: newReferrerName.trim(),
          referrerEmail: newReferrerEmail.trim(),
          candidateName: newCandidateName.trim(),
          candidateEmail: newCandidateEmail.trim(),
          candidatePhone: newCandidatePhone.trim() || undefined,
        }),
      })
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(errPayload.error || `Create failed (${res.status})`)
      }
      setCreateOpen(false)
      setNewReferrerName("")
      setNewReferrerEmail("")
      setNewCandidateName("")
      setNewCandidateEmail("")
      setNewCandidatePhone("")
      showToast("Referral logged successfully.")
      setRefreshTick((t) => t + 1)
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to create referral.")
    } finally {
      setCreating(false)
    }
  }

  const referralKindSummary = useMemo(() => {
    let endorsements = 0
    let introductions = 0
    for (const r of referrals) {
      if ((referralKinds[r.id] ?? "endorsement") === "introduction") introductions += 1
      else endorsements += 1
    }
    return { endorsements, introductions }
  }, [referrals, referralKinds])

  const conversionRate =
    analytics.conversionRate !== undefined
      ? analytics.conversionRate
      : analytics.totalReferrals > 0
        ? Math.round((analytics.hiredCount / analytics.totalReferrals) * 100)
        : 0

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <Badge tone="purple">Employee &amp; Partner Referrals</Badge>
          </div>
          <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 mt-1">
            Referral Program &amp; Tracking
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Track referred candidates, manage referral bonuses, and generate shareable referral
            links.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="secondary" onClick={() => setRefreshTick((t) => t + 1)}>
            <RefreshCw size={15} /> Refresh
          </Button>
          <Button onClick={() => setCreateOpen(true)}>
            <Plus size={15} /> Log Referral
          </Button>
        </div>
      </div>

      {toast && (
        <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-2.5 text-sm font-medium text-blue-800">
          {toast}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
          {error}
        </div>
      )}

      {/* Analytics KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wider">
            Total Referrals <Users size={16} className="text-blue-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-2">{analytics.totalReferrals}</p>
          <p className="text-xs text-slate-500 mt-1">Across all open roles</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wider">
            Hired Referrals <Award size={16} className="text-emerald-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-2">{analytics.hiredCount}</p>
          <p className="text-xs text-slate-500 mt-1">Converted to hires</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wider">
            Conversion Rate <TrendingUp size={16} className="text-purple-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-2">{conversionRate}%</p>
          <p className="text-xs text-slate-500 mt-1">Referral-to-hire ratio</p>
        </Card>

        <Card className="p-5">
          <div className="flex items-center justify-between text-slate-500 text-xs font-semibold uppercase tracking-wider">
            Total Bonus Pool <Gift size={16} className="text-amber-600" />
          </div>
          <p className="text-2xl font-extrabold text-slate-900 mt-2">
            {formatInr(analytics.totalBonusAmount)}
          </p>
          <p className="text-xs text-slate-500 mt-1">Committed &amp; paid rewards</p>
        </Card>
      </div>

      {/* Referral Link Generator */}
      <Card className="p-6 space-y-4">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <Link2 size={17} className="text-blue-600" /> Referral Link Generator
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Share a direct guest-apply link with a referral code, or share the public referral
              submission portal.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Target Job Opening</span>
            <Select value={selectedJobId} onChange={(e) => setSelectedJobId(e.target.value)}>
              <option value="">All Roles / General Referral</option>
              {jobs.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                  {job.department ? ` (${job.department})` : ""}
                </option>
              ))}
            </Select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">
              Referral Code to Embed (optional)
            </span>
            <Input
              placeholder="e.g. REF-PRIYA01"
              value={customRefCode}
              onChange={(e) => setCustomRefCode(e.target.value)}
            />
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">
                Direct Guest Apply Link (with ?ref=)
              </span>
              <Button
                variant="secondary"
                disabled={!generatedApplyLink}
                onClick={() => handleCopy(generatedApplyLink, "apply")}
              >
                {copiedKey === "apply" ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === "apply" ? "Copied" : "Copy"}
              </Button>
            </div>
            <p className="text-xs font-mono text-slate-600 break-all">
              {generatedApplyLink || "Select a job above to generate a direct /apply/:jobId link."}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700">
                Public Referral Submission Form
              </span>
              <Button
                variant="secondary"
                onClick={() => handleCopy(generatedReferFormLink, "refer")}
              >
                {copiedKey === "refer" ? <Check size={14} /> : <Copy size={14} />}
                {copiedKey === "refer" ? "Copied" : "Copy"}
              </Button>
            </div>
            <p className="text-xs font-mono text-slate-600 break-all">{generatedReferFormLink}</p>
          </div>
        </div>
      </Card>

      {/* Referrals Table */}
      <Card className="p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="text-base font-bold text-slate-900">Organization Referrals</h2>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none"
              />
              <Input
                className="pl-9 w-60"
                placeholder="Search candidate, referrer, code..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
            <Select aria-label="Filter referrals by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="ALL">All Statuses</option>
              {REFERRAL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {/* MC-118: Consent invitation delivery summary (delivery failure separate from decline) */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
          <span className="font-semibold text-slate-700">Consent invite status:</span>
          <Badge tone="amber">{consentSummary.awaitingDelivery} awaiting delivery</Badge>
          <Badge tone={consentSummary.deliveryFailed > 0 ? "red" : "neutral"}>
            {consentSummary.deliveryFailed} delivery failed
          </Badge>
          <Badge tone={consentSummary.declined > 0 ? "purple" : "neutral"}>
            {consentSummary.declined} candidate declined
          </Badge>
          <Badge tone="green">{consentSummary.consented} consented</Badge>
          <span className="font-semibold text-slate-700 ml-2">Type (local):</span>
          <Badge tone="blue">{referralKindSummary.endorsements} endorsements (reward-eligible)</Badge>
          <Badge tone="neutral">{referralKindSummary.introductions} introductions (no reward)</Badge>
        </div>

        {loading ? (
          <div className="py-4"><ListSkeleton rows={4} showAvatar={false} /></div>
        ) : filteredReferrals.length === 0 ? (
          <EmptyState
            icon={<Share2 size={24} />}
            title="No referrals found"
            description="Share your referral link or log a new candidate referral to get started."
            action={<Button onClick={() => setCreateOpen(true)}>Log First Referral</Button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase tracking-wider text-slate-500">
                  <th className="py-3 pr-4 font-semibold">Candidate</th>
                  <th className="py-3 pr-4 font-semibold">Referrer</th>
                  <th className="py-3 pr-4 font-semibold">Role</th>
                  <th className="py-3 pr-4 font-semibold">Code</th>
                  <th className="py-3 pr-4 font-semibold">Status</th>
                  <th className="py-3 pr-4 font-semibold">Consent Invite</th>
                  <th className="py-3 pr-4 font-semibold">Referrer View</th>
                  <th className="py-3 pr-4 font-semibold">Bonus</th>
                  <th className="py-3 pr-4 font-semibold">Date</th>
                  <th className="py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredReferrals.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 pr-4">
                      <div className="font-semibold text-slate-900">{r.candidateName}</div>
                      <div className="text-xs text-slate-500">{r.candidateEmail}</div>
                    </td>
                    <td className="py-3.5 pr-4">
                      <div className="font-medium text-slate-800">{r.referrerName}</div>
                      <div className="text-xs text-slate-500">{r.referrerEmail}</div>
                    </td>
                    <td className="py-3.5 pr-4 text-slate-700">
                      {r.jobTitle || (r.jobId ? jobTitleMap.get(r.jobId) : null) || "General"}
                    </td>
                    <td className="py-3.5 pr-4">
                      <span className="font-mono text-xs bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                        {r.referralCode}
                      </span>
                    </td>
                    <td className="py-3.5 pr-4">
                      <div className="space-y-1">
                        <Badge tone={statusTone(r.status)}>{r.status}</Badge>
                        <div>
                          <Badge tone={(referralKinds[r.id] ?? "endorsement") === "introduction" ? "neutral" : "blue"}>
                            {(referralKinds[r.id] ?? "endorsement") === "introduction"
                              ? "Sourcing intro (no reward)"
                              : "Employee endorsement"}
                          </Badge>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 pr-4">
                      {(() => {
                        const c = consentInvites[r.id]
                        const statusKey: ConsentInviteStatus = c?.status ?? "not_sent"
                        const meta = CONSENT_STATUS_META[statusKey]
                        return (
                          <div className="space-y-0.5">
                            <Badge tone={meta.tone}>{meta.label}</Badge>
                            {c?.note && (
                              <div className="text-[11px] text-slate-500 max-w-[160px] truncate" title={c.note}>
                                {c.note}
                              </div>
                            )}
                          </div>
                        )
                      })()}
                    </td>
                    <td className="py-3.5 pr-4">
                      <span
                        className={`text-xs font-medium ${
                          (sharePrefs[r.id] ?? "minimal") === "hidden"
                            ? "text-slate-400 italic"
                            : "text-slate-700"
                        }`}
                      >
                        {getReferrerProgressLabel(r.status, sharePrefs[r.id] ?? "minimal")}
                      </span>
                    </td>
                    <td className="py-3.5 pr-4 font-semibold text-slate-800">
                      {formatInr(r.bonusAmount)}
                    </td>
                    <td className="py-3.5 pr-4 text-xs text-slate-500">
                      {formatDate(r.createdAt)}
                    </td>
                    <td className="py-3.5 text-right">
                      <Button variant="secondary" onClick={() => openEditModal(r)}>
                        Update
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* MC-114: Overlapping Referral & Agency Claims Resolution */}
      <Card className="p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Overlapping Claim Resolution
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Compare dated timestamps and supporting records for overlapping referral and agency claims, then record one approved owner. Stored locally in this browser.
            </p>
          </div>
          <Button
            variant="secondary"
            disabled={referrals.length === 0}
            onClick={() => {
              setClaimReferralId(referrals[0]?.id ?? "")
              setClaimModalOpen(true)
            }}
          >
            <Plus size={14} /> Log Agency Overlap
          </Button>
        </div>

        {duplicateReferralGroups.length > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 space-y-1">
            <strong>
              {duplicateReferralGroups.length} candidate email(s) have multiple referral entries:
            </strong>
            <div className="flex flex-wrap gap-2">
              {duplicateReferralGroups.map(([email, list]) => (
                <span key={email} className="rounded bg-white px-2 py-0.5 border border-amber-200">
                  {email} ({list.length} records)
                </span>
              ))}
            </div>
          </div>
        )}

        {/* MC-112: Job Alias -> Canonical Requisition mapping & consolidated eligibility reviews */}
        <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3 text-xs">
          <div>
            <strong className="text-slate-800">Job Alias Mapping (Canonical Requisitions)</strong>
            <p className="text-slate-500 mt-0.5">
              Link old or alias job IDs to one canonical requisition so duplicate referrals across old and new job links create one eligibility review. Stored locally in this browser.
            </p>
          </div>
          <form onSubmit={handleAddJobAlias} className="flex flex-col sm:flex-row gap-2">
            <Input
              className="flex-1 h-8 text-xs"
              placeholder="Alias / old Job ID"
              value={aliasJobIdInput}
              onChange={(e) => setAliasJobIdInput(e.target.value)}
            />
            <Input
              className="flex-1 h-8 text-xs"
              placeholder="Canonical requisition Job ID"
              value={canonicalJobIdInput}
              onChange={(e) => setCanonicalJobIdInput(e.target.value)}
            />
            <Button type="submit" variant="secondary" className="h-8 text-xs">
              Link Alias
            </Button>
          </form>
          {Object.keys(jobAliases).length > 0 && (
            <div className="flex flex-wrap gap-2">
              {Object.entries(jobAliases).map(([aliasKey, canonicalKey]) => (
                <span
                  key={aliasKey}
                  className="inline-flex items-center gap-1.5 rounded bg-white border border-slate-200 px-2 py-1 text-[11px] font-mono text-slate-700"
                >
                  {aliasKey} → {canonicalKey}
                  <button
                    type="button"
                    aria-label={`Remove alias ${aliasKey}`}
                    className="text-slate-400 hover:text-rose-600 cursor-pointer"
                    onClick={() => handleRemoveJobAlias(aliasKey)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          {aliasEligibilityReviews.length > 0 && (
            <div className="space-y-2 pt-1">
              {aliasEligibilityReviews.map((group) => (
                <div
                  key={`${group.email}::${group.canonicalJobId}`}
                  className="rounded-lg border border-sky-200 bg-sky-50/70 p-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <strong className="text-sky-950">{group.email}</strong>
                    <span className="text-sky-800 ml-2">
                      Requisition:{" "}
                      {group.canonicalJobId === "__general__"
                        ? "General"
                        : jobTitleMap.get(group.canonicalJobId) || group.canonicalJobId}
                    </span>
                    <span className="text-sky-700 block text-[11px]">
                      Matched links:{" "}
                      {group.records
                        .map((rec) => `${rec.jobTitle || rec.jobId || "General"} (${rec.referralCode})`)
                        .join(" · ")}
                    </span>
                  </div>
                  <Badge tone="blue">1 consolidated eligibility review ({group.records.length} referrals)</Badge>
                </div>
              ))}
            </div>
          )}
        </div>

        {claimOverlaps.length === 0 ? (
          <p className="text-xs text-slate-500">
            No overlapping agency/referral claims logged yet. Use “Log Agency Overlap” when a referred candidate is also claimed by an agency.
          </p>
        ) : (
          <div className="space-y-3">
            {claimOverlaps.map((claim) => {
              const refRecord = referrals.find((r) => r.id === claim.referralId)
              const ownerLabel =
                claim.approvedOwner === "referral"
                  ? `Referral (${refRecord?.referrerName || "Referrer"})`
                  : claim.approvedOwner === "agency"
                    ? `Agency (${claim.agencyName})`
                    : ""
              return (
                <div
                  key={claim.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/60 p-4 space-y-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong className="text-sm text-slate-900">
                        {refRecord?.candidateName || claim.candidateEmail}
                      </strong>
                      <span className="ml-2 text-slate-500">{claim.candidateEmail}</span>
                    </div>
                    {claim.approvedOwner ? (
                      <Badge tone="green">Approved owner: {ownerLabel}</Badge>
                    ) : (
                      <Badge tone="amber">Pending review decision</Badge>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <strong className="text-slate-800">Referral claim</strong>
                        <span className="text-slate-500">
                          {new Date(claim.referralTimestamp).toLocaleString("en-IN")}
                        </span>
                      </div>
                      <p className="text-slate-600">{claim.referralEvidence}</p>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-1">
                      <div className="flex items-center justify-between">
                        <strong className="text-slate-800">Agency claim · {claim.agencyName}</strong>
                        <span className="text-slate-500">
                          {new Date(claim.agencyTimestamp).toLocaleString("en-IN")}
                        </span>
                      </div>
                      <p className="text-slate-600">{claim.agencyEvidence}</p>
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1">
                    <Input
                      className="flex-1 h-8 text-xs"
                      placeholder="Review decision rationale (e.g. earlier signed timestamp)..."
                      value={decisionNoteDrafts[claim.id] ?? claim.decisionNote}
                      onChange={(e) =>
                        setDecisionNoteDrafts((prev) => ({ ...prev, [claim.id]: e.target.value }))
                      }
                    />
                    <Button
                      variant={claim.approvedOwner === "referral" ? "primary" : "secondary"}
                      className="h-8 text-xs"
                      onClick={() => resolveClaimOverlap(claim.id, "referral")}
                    >
                      Approve Referral
                    </Button>
                    <Button
                      variant={claim.approvedOwner === "agency" ? "primary" : "secondary"}
                      className="h-8 text-xs"
                      onClick={() => resolveClaimOverlap(claim.id, "agency")}
                    >
                      Approve Agency
                    </Button>
                  </div>
                  {claim.decidedAt && (
                    <p className="text-slate-500">
                      Decision recorded {new Date(claim.decidedAt).toLocaleString("en-IN")}
                      {claim.decidedBy ? ` by ${claim.decidedBy}` : ""}
                      {claim.decisionNote ? ` · ${claim.decisionNote}` : ""}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </Card>

      {/* MC-119: Redirected Referrals History (source preserved, local-only) */}
      {redirects.length > 0 && (
        <Card className="p-5 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm text-slate-900">Redirected Referrals (source preserved)</strong>
            <span className="text-slate-500">Stored locally in this browser</span>
          </div>
          <div className="space-y-1.5">
            {redirects.map((rd) => (
              <div
                key={rd.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2"
              >
                <div>
                  <strong className="text-slate-900">{rd.candidateName}</strong>{" "}
                  <span className="text-slate-500">({rd.candidateEmail})</span>
                  <div className="text-slate-600 mt-0.5">
                    {rd.fromJobTitle} → <strong>{rd.toJobTitle}</strong> · Source:{" "}
                    <span className="font-mono">{rd.sourceCode}</span> ({rd.referrerName})
                  </div>
                </div>
                <Badge tone="blue">Redirected · {formatDate(rd.redirectedAt)}</Badge>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Update Referral Modal */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `Update Referral · ${editing.candidateName}` : "Update Referral"}
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Referral Status</span>
            <Select value={editStatus} onChange={(e) => setEditStatus(e.target.value)}>
              {REFERRAL_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Bonus Amount (INR ₹)</span>
            <Input
              type="number"
              min={0}
              value={editBonus}
              onChange={(e) => setEditBonus(e.target.value)}
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Internal Notes</span>
            <textarea
              className="input min-h-[90px] py-2"
              placeholder="Interview progress, payout eligibility, or notes..."
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
            />
          </label>

          {/* MC-113: Separate sourcing introduction from formal employee endorsement */}
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">
              Referral type (local browser setting)
            </span>
            <Select
              aria-label="Referral type"
              value={editReferralKind}
              onChange={(e) => setEditReferralKind(e.target.value as ReferralKind)}
            >
              <option value="endorsement">Formal employee endorsement (reward-eligible)</option>
              <option value="introduction">Sourcing introduction (does not consume reward allocation)</option>
            </Select>
            {editReferralKind === "introduction" && (
              <p className="text-xs text-slate-500">
                Marked as a sourcing introduction: does not consume an employee reward allocation.
              </p>
            )}
          </label>

          {/* MC-119: Redirect consenting prospect to another suitable open job */}
          {editing && jobs.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2 text-xs">
              <strong className="text-slate-800 block">Redirect prospect to another open job</strong>
              <p className="text-slate-500">
                Closes the original referral and records a new redirected entry preserving source code{" "}
                <span className="font-mono">{editing.referralCode}</span> (saved locally).
              </p>
              <Select
                aria-label="Redirect target job"
                value={redirectJobId}
                onChange={(e) => setRedirectJobId(e.target.value)}
              >
                <option value="">Choose target open job...</option>
                {jobs
                  .filter((j) => j.id !== editing.jobId)
                  .map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title}
                    </option>
                  ))}
              </Select>
              <label className="flex items-center gap-2 cursor-pointer text-slate-700">
                <input
                  type="checkbox"
                  checked={redirectConsentConfirmed}
                  onChange={(e) => setRedirectConsentConfirmed(e.target.checked)}
                />
                Candidate consented to be redirected to this role
              </label>
              <Button
                type="button"
                variant="secondary"
                disabled={!redirectJobId || !redirectConsentConfirmed}
                onClick={() => void handleRedirectReferral()}
              >
                Close original &amp; redirect
              </Button>
            </div>
          )}

          {/* MC-111: Candidate sharing permission controlling what the referrer sees */}
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">
              Candidate progress sharing for referrer (local browser setting)
            </span>
            <Select
              aria-label="Candidate progress sharing level"
              value={editShareLevel}
              onChange={(e) => setEditShareLevel(e.target.value as ReferralShareLevel)}
            >
              {(Object.keys(SHARE_LEVEL_LABELS) as ReferralShareLevel[]).map((level) => (
                <option key={level} value={level}>
                  {SHARE_LEVEL_LABELS[level]}
                </option>
              ))}
            </Select>
            <p className="text-xs text-slate-500">
              Referrer sees: <strong>{getReferrerProgressLabel(editStatus, editShareLevel)}</strong>
            </p>
          </label>

          {/* MC-118: Candidate consent invitation delivery tracking */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Consent invitation delivery (local)
              </span>
              <Select
                aria-label="Consent invitation delivery status"
                value={editConsentStatus}
                onChange={(e) => setEditConsentStatus(e.target.value as ConsentInviteStatus)}
              >
                {(Object.keys(CONSENT_STATUS_META) as ConsentInviteStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {CONSENT_STATUS_META[st].label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Delivery / decline note (optional)
              </span>
              <Input
                placeholder="e.g. Bounce: invalid mailbox"
                value={editConsentNote}
                onChange={(e) => setEditConsentNote(e.target.value)}
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancel
            </Button>
            <Button type="submit" disabled={savingEdit}>
              {savingEdit ? "Saving..." : "Save Changes"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* MC-114: Log Overlapping Agency Claim Modal */}
      <Modal
        open={claimModalOpen}
        onClose={() => setClaimModalOpen(false)}
        title="Log Overlapping Agency Claim"
      >
        <form onSubmit={handleLogClaimOverlap} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Referral Record *</span>
            <Select
              required
              value={claimReferralId}
              onChange={(e) => setClaimReferralId(e.target.value)}
            >
              <option value="">Choose referral...</option>
              {referrals.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.candidateName} ({r.candidateEmail}) · Ref by {r.referrerName}
                </option>
              ))}
            </Select>
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Referral Supporting Evidence</span>
            <Input
              placeholder="e.g. Referral form submitted with signed email confirmation"
              value={claimReferralEvidence}
              onChange={(e) => setClaimReferralEvidence(e.target.value)}
            />
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Agency Name *</span>
              <Input
                required
                placeholder="e.g. Acme Staffing"
                value={claimAgencyName}
                onChange={(e) => setClaimAgencyName(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Agency Claim Timestamp *</span>
              <Input
                required
                type="datetime-local"
                value={claimAgencyTimestamp}
                onChange={(e) => setClaimAgencyTimestamp(e.target.value)}
              />
            </label>
          </div>
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Agency Supporting Evidence</span>
            <Input
              placeholder="e.g. ATS portal submission ID or email thread date"
              value={claimAgencyEvidence}
              onChange={(e) => setClaimAgencyEvidence(e.target.value)}
            />
          </label>
          {/* MC-118: Candidate consent invitation delivery tracking */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Consent invitation delivery (local)
              </span>
              <Select
                aria-label="Consent invitation delivery status"
                value={editConsentStatus}
                onChange={(e) => setEditConsentStatus(e.target.value as ConsentInviteStatus)}
              >
                {(Object.keys(CONSENT_STATUS_META) as ConsentInviteStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {CONSENT_STATUS_META[st].label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Delivery / decline note (optional)
              </span>
              <Input
                placeholder="e.g. Bounce: invalid mailbox"
                value={editConsentNote}
                onChange={(e) => setEditConsentNote(e.target.value)}
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setClaimModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit">Add to Review</Button>
          </div>
        </form>
      </Modal>

      {/* Log New Referral Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Log New Referral"
      >
        <form onSubmit={handleCreateReferral} className="space-y-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Job Role (optional)</span>
            <Select value={newJobId} onChange={(e) => setNewJobId(e.target.value)}>
              <option value="">General Referral</option>
              {jobs.map((j) => (
                <option key={j.id} value={j.id}>
                  {j.title}
                </option>
              ))}
            </Select>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Referrer Name *</span>
              <Input
                required
                value={newReferrerName}
                onChange={(e) => setNewReferrerName(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Referrer Email *</span>
              <Input
                required
                type="email"
                value={newReferrerEmail}
                onChange={(e) => setNewReferrerEmail(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Candidate Name *</span>
              <Input
                required
                value={newCandidateName}
                onChange={(e) => setNewCandidateName(e.target.value)}
              />
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">Candidate Email *</span>
              <Input
                required
                type="email"
                value={newCandidateEmail}
                onChange={(e) => setNewCandidateEmail(e.target.value)}
              />
            </label>
          </div>

          <label className="block space-y-1.5">
            <span className="text-xs font-semibold text-slate-700">Candidate Phone (optional)</span>
            <Input
              type="tel"
              value={newCandidatePhone}
              onChange={(e) => setNewCandidatePhone(e.target.value)}
            />
          </label>

          {/* MC-118: Candidate consent invitation delivery tracking */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Consent invitation delivery (local)
              </span>
              <Select
                aria-label="Consent invitation delivery status"
                value={editConsentStatus}
                onChange={(e) => setEditConsentStatus(e.target.value as ConsentInviteStatus)}
              >
                {(Object.keys(CONSENT_STATUS_META) as ConsentInviteStatus[]).map((st) => (
                  <option key={st} value={st}>
                    {CONSENT_STATUS_META[st].label}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-slate-700">
                Delivery / decline note (optional)
              </span>
              <Input
                placeholder="e.g. Bounce: invalid mailbox"
                value={editConsentNote}
                onChange={(e) => setEditConsentNote(e.target.value)}
              />
            </label>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={creating}>
              {creating ? "Creating..." : "Create Referral"}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  )
}

export function PublicReferPage() {
  const [searchParams] = useSearchParams()
  const [jobs, setJobs] = useState<JobOption[]>([])
  const [organizationId, setOrganizationId] = useState(
    () => searchParams.get("org") || searchParams.get("organizationId") || "",
  )
  const [jobId, setJobId] = useState(() => searchParams.get("jobId") || "")
  const [referrerName, setReferrerName] = useState("")
  const [referrerEmail, setReferrerEmail] = useState("")
  const [candidateName, setCandidateName] = useState("")
  const [candidateEmail, setCandidateEmail] = useState("")
  const [candidatePhone, setCandidatePhone] = useState("")

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState("")
  const [createdCode, setCreatedCode] = useState("")
  const [copied, setCopied] = useState(false)

  const paramJobId = searchParams.get("jobId")

  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const res = await fetch("/api/public/jobs", { signal: AbortSignal.timeout(20000) })
        if (!res.ok) return
        const payload = (await res.json()) as { jobs?: JobOption[] } | JobOption[]
        const list = Array.isArray(payload) ? payload : payload.jobs ?? []
        if (!active) return
        setJobs(list)

        if (paramJobId) {
          const matched = list.find((j) => j.id === paramJobId)
          if (matched) {
            setOrganizationId(matched.organizationId || matched.organization?.id || "")
          }
        } else if (list.length > 0) {
          const firstOrg = list[0].organizationId || list[0].organization?.id || ""
          if (firstOrg) setOrganizationId((prev) => prev || firstOrg)
        }
      } catch (err) {
        console.warn("Failed to load public jobs for referral form:", err)
      }
    })()
    return () => {
      active = false
    }
  }, [paramJobId])

  const handleJobSelect = (selectedId: string) => {
    setJobId(selectedId)
    const matched = jobs.find((j) => j.id === selectedId)
    const matchedOrg = matched?.organizationId || matched?.organization?.id
    if (matchedOrg) {
      setOrganizationId(matchedOrg)
    }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError("")
    if (!organizationId.trim()) {
      setError("Please select a job role or provide an Organization ID.")
      return
    }
    if (!referrerName.trim() || !referrerEmail.trim() || !candidateName.trim() || !candidateEmail.trim()) {
      setError("Please fill in all required referrer and candidate fields.")
      return
    }

    setSubmitting(true)
    try {
      const res = await fetch("/api/public/refer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          organizationId: organizationId.trim(),
          jobId: jobId || undefined,
          referrerName: referrerName.trim(),
          referrerEmail: referrerEmail.trim(),
          candidateName: candidateName.trim(),
          candidateEmail: candidateEmail.trim(),
          candidatePhone: candidatePhone.trim() || undefined,
        }),
      })

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string
        referralCode?: string
        referral?: { referralCode?: string }
      }
      if (!res.ok) {
        setError(payload.error || `Referral could not be submitted (${res.status}).`)
        return
      }
      setCreatedCode(payload.referralCode || payload.referral?.referralCode || "SUBMITTED")
    } catch {
      setError("Network error while submitting referral.")
    } finally {
      setSubmitting(false)
    }
  }

  const applyShareUrl =
    typeof window !== "undefined" && jobId && createdCode
      ? `${window.location.origin}/apply/${jobId}?ref=${encodeURIComponent(createdCode)}`
      : ""

  const handleCopy = async () => {
    const text = applyShareUrl || createdCode
    if (!text) return
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-3xl px-4 py-3.5 flex items-center justify-between">
          <Link
            to="/"
            className="flex items-center gap-2 text-sm font-semibold text-slate-700 hover:text-blue-700"
          >
            <ArrowLeft size={16} /> Back to MakersCorner
          </Link>
          <div className="flex items-center gap-4">
            <Link to="/status" className="text-xs font-semibold text-slate-600 hover:text-blue-700">
              Track Status
            </Link>
            <Link to="/" className="text-sm font-extrabold tracking-tight text-slate-900">
              Makers<span className="text-blue-600">Corner</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-10 space-y-6">
        {createdCode ? (
          <Card className="p-8 space-y-5 border-emerald-200">
            <div className="flex items-start gap-4">
              <div className="h-12 w-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <CheckCircle2 size={26} />
              </div>
              <div className="space-y-1">
                <Badge tone="green">Referral Recorded</Badge>
                <h1 className="text-2xl font-extrabold text-slate-900">
                  Thank you for referring {candidateName}
                </h1>
                <p className="text-sm text-slate-600">
                  Your referral has been logged. Share the referral code below with your candidate so
                  their application is attributed to you.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Referral Code
                </p>
                <p className="text-2xl font-mono font-extrabold text-slate-900 mt-1">
                  {createdCode}
                </p>
                {applyShareUrl && (
                  <p className="text-xs font-mono text-slate-500 mt-1 break-all">{applyShareUrl}</p>
                )}
              </div>
              <Button variant="secondary" onClick={handleCopy}>
                {copied ? <Check size={15} /> : <Copy size={15} />}
                {copied ? "Copied" : applyShareUrl ? "Copy Apply Link" : "Copy Code"}
              </Button>
            </div>

            <div className="flex flex-wrap gap-3 pt-2">
              <Button
                variant="secondary"
                onClick={() => {
                  setCreatedCode("")
                  setCandidateName("")
                  setCandidateEmail("")
                  setCandidatePhone("")
                }}
              >
                Refer Another Candidate
              </Button>
              <Link to="/" className="btn btn-primary">
                Browse Open Roles
              </Link>
            </div>
          </Card>
        ) : (
          <Card className="p-6 md:p-8 space-y-6">
            <div className="space-y-1.5 border-b border-slate-100 pb-4">
              <Badge tone="purple">Candidate Referral Portal</Badge>
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 flex items-center gap-2">
                <UserPlus size={22} className="text-blue-600" /> Refer a Talented Candidate
              </h1>
              <p className="text-sm text-slate-600">
                Recommend someone for an open role and receive a unique referral code for tracking.
              </p>
            </div>

            {error && (
              <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="block space-y-1.5 md:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Open Role (recommended)
                  </span>
                  <Select value={jobId} onChange={(e) => handleJobSelect(e.target.value)}>
                    <option value="">General Talent Referral (select if no specific role)</option>
                    {jobs.map((j) => (
                      <option key={j.id} value={j.id}>
                        {j.title}
                        {j.organization?.name ? ` · ${j.organization.name}` : ""}
                      </option>
                    ))}
                  </Select>
                </label>

                {!jobId && (
                  <label className="block space-y-1.5 md:col-span-2">
                    <span className="text-xs font-semibold text-slate-700">
                      Organization ID <span className="text-red-500">*</span>
                    </span>
                    <Input
                      required
                      placeholder="Organization ID"
                      value={organizationId}
                      onChange={(e) => setOrganizationId(e.target.value)}
                    />
                  </label>
                )}

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Your Name (Referrer) <span className="text-red-500">*</span>
                  </span>
                  <Input
                    required
                    placeholder="e.g. Priya Nair"
                    value={referrerName}
                    onChange={(e) => setReferrerName(e.target.value)}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Your Email (Referrer) <span className="text-red-500">*</span>
                  </span>
                  <Input
                    required
                    type="email"
                    placeholder="priya@company.com"
                    value={referrerEmail}
                    onChange={(e) => setReferrerEmail(e.target.value)}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Candidate Name <span className="text-red-500">*</span>
                  </span>
                  <Input
                    required
                    placeholder="e.g. Rohan Mehta"
                    value={candidateName}
                    onChange={(e) => setCandidateName(e.target.value)}
                  />
                </label>

                <label className="block space-y-1.5">
                  <span className="text-xs font-semibold text-slate-700">
                    Candidate Email <span className="text-red-500">*</span>
                  </span>
                  <Input
                    required
                    type="email"
                    placeholder="rohan@example.com"
                    value={candidateEmail}
                    onChange={(e) => setCandidateEmail(e.target.value)}
                  />
                </label>

                <label className="block space-y-1.5 md:col-span-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Candidate Phone (optional)
                  </span>
                  <Input
                    type="tel"
                    placeholder="+91 98765 43210"
                    value={candidatePhone}
                    onChange={(e) => setCandidatePhone(e.target.value)}
                  />
                </label>
              </div>

              <div className="flex justify-end pt-2">
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Submitting Referral..." : "Submit Referral"}
                </Button>
              </div>
            </form>
          </Card>
        )}
      </main>
    </div>
  )
}

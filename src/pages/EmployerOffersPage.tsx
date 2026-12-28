import { useEffect, useMemo, useState } from "react"
import { getToken } from "../lib/authToken"
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Calculator,
  CheckCircle2,
  Download,
  FileCheck2,
  FileText,
  Plus,
  RotateCcw,
  Send,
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

export interface OfferCandidate {
  id: string
  name: string
  role: string
  department: string
  baseSalary: string
  variableSalary: string
  esopsGrant: string
  totalCTC: string
  joiningDate: string
  status:
    | "Draft"
    | "Pending Approval"
    | "Offer Released"
    | "Accepted"
    | "Joined"
    | "Declined"
    | "Revoked"
  checklistProgress: number
  recruiter: string
  currentRevision?: number | null
  lastOpenedRevision?: number | null
  lastOpenedAt?: string | null
  reportingManager?: string | null
}

function findUnfilledPlaceholders(text: string): string[] {
  const matches = new Set<string>()
  const patterns = [
    /\[([^\[\]]+)\]/g,
    /\{\{([^{}]+)\}\}/g,
    /<([A-Za-z][A-Za-z0-9 _-]{1,40})>/g,
  ]
  for (const re of patterns) {
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const token = m[0].trim()
      if (token) matches.add(token)
    }
  }
  return Array.from(matches)
}

function getOfferReleaseIssues(offer: OfferCandidate): string[] {
  const issues: string[] = []
  for (const [label, value] of [
    ["Candidate Name", offer.name],
    ["Role", offer.role],
    ["Total CTC", offer.totalCTC],
    ["Joining Date", offer.joiningDate],
    ...(offer.reportingManager !== undefined ? [["Reporting Manager", offer.reportingManager ?? ""]] : []),
  ] as const) {
    const trimmed = String(value ?? "").trim()
    if (!trimmed || trimmed === "TBD" || trimmed === "Not specified") {
      issues.push(label)
      continue
    }
    const tokens = findUnfilledPlaceholders(trimmed)
    if (tokens.length > 0) {
      issues.push(`${label} (${tokens.join(", ")})`)
    }
  }
  return issues
}

function describeRevisionView(offer: OfferCandidate): { text: string; stale: boolean } {
  const openedAt = offer.lastOpenedAt
    ? new Date(offer.lastOpenedAt).toLocaleString("en-IN", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : null
  const openedSuffix = openedAt ? ` · ${openedAt}` : ""
  if (
    typeof offer.lastOpenedRevision === "number" &&
    typeof offer.currentRevision === "number" &&
    offer.lastOpenedRevision < offer.currentRevision
  ) {
    return {
      text: `Last opened Rev ${offer.lastOpenedRevision} of ${offer.currentRevision}${openedSuffix} (earlier revision)`,
      stale: true,
    }
  }
  if (typeof offer.lastOpenedRevision === "number") {
    return {
      text: `Last opened Rev ${offer.lastOpenedRevision}${openedSuffix}`,
      stale: false,
    }
  }
  if (typeof offer.currentRevision === "number") {
    return {
      text: `Rev ${offer.currentRevision} sent · Not yet opened`,
      stale: false,
    }
  }
  return { text: "Revision view not yet tracked", stale: false }
}

const initialOffers: OfferCandidate[] = []

function formatInrFromLakhs(lakhs: number): string {
  const safe = Number.isFinite(lakhs) && lakhs >= 0 ? lakhs : 0
  return `₹${Math.round(safe * 100000).toLocaleString("en-IN")}`
}

function formatInr(amount: number): string {
  const safe = Number.isFinite(amount) && amount >= 0 ? Math.round(amount) : 0
  return `₹${safe.toLocaleString("en-IN")}`
}

interface AnnexureBreakup {
  annualCtcInr: number
  basicAnnual: number
  hraAnnual: number
  specialAllowanceAnnual: number
  employerPfAnnual: number
  fixedAnnual: number
  bonusAnnual: number
  joiningBonusAnnual: number
  totalCtcAnnual: number
}

interface ClauseQaEntry {
  id: string
  clause: string
  author: "Candidate" | "Hiring Team"
  text: string
  createdAt: string
  revision: number
}

interface OfferDeadlineRecord {
  acceptanceExpiresAt: string
  documentLinkExpiresAt: string
  documentLinkRefreshedAt: string
}

// MC-096: Scoped term-change approvals (only affected reviewer reopens)
type ApprovalTrackKey = "compensation" | "location" | "joiningDate" | "roleLevel"
type ApprovalTrackState = {
  status: "Approved" | "Pending" | "Reopened"
  reviewer: string
  updatedAt: string
}
type OfferApprovalMap = Record<ApprovalTrackKey, ApprovalTrackState>

// MC-100: Separate employer-authorized offer extension record
interface OfferExtensionRecord {
  newDeadline: string
  grantedBy: string
  reason: string
  grantedAt: string
}

const CLAUSE_QA_STORAGE_KEY = "mc_offer_clause_qa_v1"
const OFFER_DEADLINES_STORAGE_KEY = "mc_offer_deadlines_v1"
const SCOPED_APPROVALS_STORAGE_KEY = "mc_offer_scoped_approvals_v1"
const STAGGERED_DATES_STORAGE_KEY = "mc_offer_staggered_dates_v1"
const OFFER_EXTENSIONS_STORAGE_KEY = "mc_offer_extensions_v1"

const APPROVAL_TRACKS: Array<{ key: ApprovalTrackKey; label: string; defaultReviewer: string }> = [
  { key: "compensation", label: "Compensation & CTC", defaultReviewer: "Finance / VP" },
  { key: "location", label: "Office / Location", defaultReviewer: "Workplace Ops" },
  { key: "joiningDate", label: "Joining Date", defaultReviewer: "Hiring Manager" },
  { key: "roleLevel", label: "Role / Level", defaultReviewer: "People Ops" },
]

function defaultScopedApprovals(): OfferApprovalMap {
  const now = new Date().toISOString()
  return {
    compensation: { status: "Approved", reviewer: "Finance / VP", updatedAt: now },
    location: { status: "Approved", reviewer: "Workplace Ops", updatedAt: now },
    joiningDate: { status: "Approved", reviewer: "Hiring Manager", updatedAt: now },
    roleLevel: { status: "Approved", reviewer: "People Ops", updatedAt: now },
  }
}

function isoWeekKey(dateStr: string): string | null {
  const d = new Date(dateStr)
  if (Number.isNaN(d.getTime())) return null
  const utc = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()))
  const dayNum = utc.getUTCDay() || 7
  utc.setUTCDate(utc.getUTCDate() + 4 - dayNum)
  const yearStart = new Date(Date.UTC(utc.getUTCFullYear(), 0, 1))
  const weekNo = Math.ceil((((utc.getTime() - yearStart.getTime()) / 86400000) + 1) / 7)
  return `${utc.getUTCFullYear()}-W${String(weekNo).padStart(2, "0")}`
}
const OFFER_CLAUSES = [
  "Compensation & CTC",
  "Joining Date",
  "Probation Period",
  "Statutory Deductions",
  "Offer Validity",
] as const

function loadStorageMap<T>(key: string): Record<string, T> {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, T>) : {}
  } catch {
    return {}
  }
}

function saveStorageMap<T>(key: string, map: Record<string, T>) {
  try {
    window.localStorage.setItem(key, JSON.stringify(map))
  } catch {
    // Ignore storage quota errors
  }
}

function calculateAnnexureBreakup(
  annualCtcLpa: number,
  bonusPercent: number,
  joiningBonusLpa = 0,
): AnnexureBreakup {
  const safeLpa = Number.isFinite(annualCtcLpa) && annualCtcLpa > 0 ? annualCtcLpa : 0
  const safeBonusPct = Number.isFinite(bonusPercent) ? Math.max(0, Math.min(35.2, bonusPercent)) : 10
  const safeJoiningBonus = Number.isFinite(joiningBonusLpa) && joiningBonusLpa > 0 ? Math.round(joiningBonusLpa * 100000) : 0
  const annualCtcInr = Math.round(safeLpa * 100000)
  const basicAnnual = Math.round(annualCtcInr * 0.4)
  const hraAnnual = Math.round(annualCtcInr * 0.2)
  const employerPfAnnual = Math.round(basicAnnual * 0.12)
  const remainingForBonusAndAllowance = Math.max(
    0,
    annualCtcInr - (basicAnnual + hraAnnual + employerPfAnnual),
  )
  const bonusAnnual = Math.min(
    remainingForBonusAndAllowance,
    Math.round(annualCtcInr * (safeBonusPct / 100)),
  )
  const specialAllowanceAnnual = Math.max(
    0,
    remainingForBonusAndAllowance - bonusAnnual,
  )
  const fixedAnnual = basicAnnual + hraAnnual + specialAllowanceAnnual + employerPfAnnual
  const totalCtcAnnual = fixedAnnual + bonusAnnual

  return {
    annualCtcInr,
    basicAnnual,
    hraAnnual,
    specialAllowanceAnnual,
    employerPfAnnual,
    fixedAnnual,
    bonusAnnual,
    joiningBonusAnnual: safeJoiningBonus,
    totalCtcAnnual,
  }
}

function buildOfferLetterDraft(params: {
  candidateName: string
  role: string
  department: string
  joiningDate: string
  annualCtcLpa: number
  esopLpa: number
  breakup: AnnexureBreakup
}): string {
  const name = params.candidateName.trim() || "[Candidate Name]"
  const joinFormatted = formatJoiningDate(params.joiningDate)
  const { breakup } = params
  const fixedAnnual =
    breakup.basicAnnual +
    breakup.hraAnnual +
    breakup.specialAllowanceAnnual +
    breakup.employerPfAnnual

  return [
    `Date: ${new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}`,
    `To,`,
    `${name}`,
    ``,
    `Subject: Offer of Employment – ${params.role}`,
    ``,
    `Dear ${name},`,
    ``,
    `We are pleased to offer you the position of ${params.role} in the ${params.department} team. Your target date of joining is ${joinFormatted}.`,
    ``,
    `Your total Cost to Company (CTC) will be ${formatInr(breakup.totalCtcAnnual)} per annum (${params.annualCtcLpa.toFixed(1)} LPA)${params.esopLpa > 0 ? `, plus an ESOP grant valued at ${formatInrFromLakhs(params.esopLpa)}` : ""}.`,
    ``,
    `ANNEXURE-I: COMPENSATION BREAKUP`,
    `------------------------------------------------------------`,
    `Component                      Monthly (INR)    Annual (INR)`,
    `------------------------------------------------------------`,
    `Basic Salary (40%)             ${formatInr(breakup.basicAnnual / 12).padEnd(16)} ${formatInr(breakup.basicAnnual)}`,
    `House Rent Allowance (20%)     ${formatInr(breakup.hraAnnual / 12).padEnd(16)} ${formatInr(breakup.hraAnnual)}`,
    `Special Allowance              ${formatInr(breakup.specialAllowanceAnnual / 12).padEnd(16)} ${formatInr(breakup.specialAllowanceAnnual)}`,
    `Employer PF Contribution       ${formatInr(breakup.employerPfAnnual / 12).padEnd(16)} ${formatInr(breakup.employerPfAnnual)}`,
    `Fixed Gross + Retirals         ${formatInr(fixedAnnual / 12).padEnd(16)} ${formatInr(fixedAnnual)}`,
    `Performance / Annual Bonus     ${formatInr(breakup.bonusAnnual / 12).padEnd(16)} ${formatInr(breakup.bonusAnnual)}`,
    `------------------------------------------------------------`,
    `Total Annual CTC               ${formatInr(breakup.totalCtcAnnual / 12).padEnd(16)} ${formatInr(breakup.totalCtcAnnual)}`,
    `------------------------------------------------------------`,
    ``,
    `Terms & Conditions:`,
    `1. Probation Period: 6 months from your date of joining.`,
    `2. Statutory Deductions: TDS, Employee PF, and Professional Tax apply as per Indian statutory norms.`,
    `3. Offer Validity: Please confirm your acceptance within 5 business days of receiving this letter.`,
    ``,
    `Warm regards,`,
    `Talent Acquisition & People Operations`,
  ].join("\n")
}

function formatJoiningDate(dateStr?: string | null): string {
  if (!dateStr) return "TBD"
  const parsed = new Date(dateStr)
  if (Number.isNaN(parsed.getTime())) return dateStr
  return parsed.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  })
}

function mapApiOfferStatus(status?: string | null): OfferCandidate["status"] {
  const s = (status || "").toUpperCase().replace(/\s+/g, "_")
  if (s === "DRAFT") return "Draft"
  if (s === "OFFER_RELEASED" || s === "RELEASED") return "Offer Released"
  if (s === "ACCEPTED") return "Accepted"
  if (s === "JOINED") return "Joined"
  if (s === "DECLINED") return "Declined"
  if (s === "REVOKED") return "Revoked"
  return "Pending Approval"
}

export function EmployerOffersPage() {
  const [offersList, setOffersList] = useState<OfferCandidate[]>(initialOffers)
  const [createOfferOpen, setCreateOfferOpen] = useState(false)
  const [selectedOffer, setSelectedOffer] = useState<OfferCandidate | null>(null)
  const [proposedJoinDate, setProposedJoinDate] = useState("")
  const [toast, setToast] = useState("")

  // New offer form (2-step CTC-to-Annexure-I calculator + editable preview)
  const [offerStep, setOfferStep] = useState<1 | 2>(1)
  const [eligibleApps, setEligibleApps] = useState<
    Array<{
      id: string
      stage: string
      candidateName: string
      jobTitle: string
      department: string
    }>
  >([])
  const [selectedApplicationId, setSelectedApplicationId] = useState("")
  const [annualCtcLpa, setAnnualCtcLpa] = useState(34)
  const [bonusPercent, setBonusPercent] = useState(10)
  const [joiningBonusLpa, setJoiningBonusLpa] = useState(0)
  const [esopVal, setEsopVal] = useState(10)
  // MC-093: Clause-specific Q&A (local until backend supports clause threads)
  const [clauseQaMap, setClauseQaMap] = useState<Record<string, ClauseQaEntry[]>>(() =>
    loadStorageMap<ClauseQaEntry[]>(CLAUSE_QA_STORAGE_KEY),
  )
  const [qaClause, setQaClause] = useState<string>(OFFER_CLAUSES[0])
  const [qaAuthor, setQaAuthor] = useState<"Candidate" | "Hiring Team">("Candidate")
  const [qaText, setQaText] = useState("")
  // MC-095: Separate acceptance window expiry vs document download link expiry
  const [deadlineMap, setDeadlineMap] = useState<Record<string, OfferDeadlineRecord>>(() =>
    loadStorageMap<OfferDeadlineRecord>(OFFER_DEADLINES_STORAGE_KEY),
  )
  // MC-096: Scoped term-change approvals
  const [scopedApprovalsMap, setScopedApprovalsMap] = useState<Record<string, OfferApprovalMap>>(() =>
    loadStorageMap<OfferApprovalMap>(SCOPED_APPROVALS_STORAGE_KEY),
  )
  // MC-099: Staggered joining date overrides per offer
  const [staggeredDates, setStaggeredDates] = useState<Record<string, string>>(() =>
    loadStorageMap<string>(STAGGERED_DATES_STORAGE_KEY),
  )
  // MC-100: Separate employer-authorized offer extensions
  const [extensionsMap, setExtensionsMap] = useState<Record<string, OfferExtensionRecord>>(() =>
    loadStorageMap<OfferExtensionRecord>(OFFER_EXTENSIONS_STORAGE_KEY),
  )
  const [extDeadlineInput, setExtDeadlineInput] = useState("")
  const [extGrantedByInput, setExtGrantedByInput] = useState("")
  const [extReasonInput, setExtReasonInput] = useState("")

  const getScopedApprovals = (offerId: string): OfferApprovalMap =>
    scopedApprovalsMap[offerId] ?? defaultScopedApprovals()

  const updateScopedApproval = (
    offerId: string,
    key: ApprovalTrackKey,
    status: ApprovalTrackState["status"],
  ) => {
    const current = getScopedApprovals(offerId)
    const updated: OfferApprovalMap = {
      ...current,
      [key]: { ...current[key], status, updatedAt: new Date().toISOString() },
    }
    const next = { ...scopedApprovalsMap, [offerId]: updated }
    setScopedApprovalsMap(next)
    saveStorageMap(SCOPED_APPROVALS_STORAGE_KEY, next)
    const label = APPROVAL_TRACKS.find((t) => t.key === key)?.label || key
    setToast(
      status === "Reopened"
        ? `Reopened only "${label}" approval; unrelated approvals preserved (local).`
        : `Marked "${label}" approval as ${status} (local).`,
    )
  }

  const saveExtensionRecord = (offer: OfferCandidate, e: React.FormEvent) => {
    e.preventDefault()
    if (!extDeadlineInput || !extGrantedByInput.trim()) return
    const record: OfferExtensionRecord = {
      newDeadline: extDeadlineInput,
      grantedBy: extGrantedByInput.trim(),
      reason: extReasonInput.trim() || "Employer-authorized extension",
      grantedAt: new Date().toISOString(),
    }
    const next = { ...extensionsMap, [offer.id]: record }
    setExtensionsMap(next)
    saveStorageMap(OFFER_EXTENSIONS_STORAGE_KEY, next)
    setExtDeadlineInput("")
    setExtGrantedByInput("")
    setExtReasonInput("")
    setToast(`Recorded offer extension granted by ${record.grantedBy} (new deadline: ${record.newDeadline}, local).`)
  }

  const getOrInitDeadlines = (offer: OfferCandidate): OfferDeadlineRecord => {
    const existing = deadlineMap[offer.id]
    if (existing) return existing
    const now = Date.now()
    const acceptIso = new Date(now + 5 * 86400000).toISOString()
    const docIso = new Date(now + 24 * 3600000).toISOString()
    return {
      acceptanceExpiresAt: acceptIso,
      documentLinkExpiresAt: docIso,
      documentLinkRefreshedAt: new Date(now).toISOString(),
    }
  }

  const refreshDocumentLinkExpiry = (offer: OfferCandidate) => {
    const current = getOrInitDeadlines(offer)
    const now = Date.now()
    const updated: OfferDeadlineRecord = {
      // Acceptance window response deadline stays strictly unchanged.
      acceptanceExpiresAt: current.acceptanceExpiresAt,
      documentLinkExpiresAt: new Date(now + 24 * 3600000).toISOString(),
      documentLinkRefreshedAt: new Date(now).toISOString(),
    }
    const next = { ...deadlineMap, [offer.id]: updated }
    setDeadlineMap(next)
    saveStorageMap(OFFER_DEADLINES_STORAGE_KEY, next)
    setToast("Document download link refreshed (+24h). Acceptance window response deadline unchanged.")
  }

  const addClauseQa = (offer: OfferCandidate, e: React.FormEvent) => {
    e.preventDefault()
    if (!qaText.trim()) return
    const rev = offer.currentRevision ?? 1
    const key = `${offer.id}:rev:${rev}`
    const entry: ClauseQaEntry = {
      id: `qa-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      clause: qaClause,
      author: qaAuthor,
      text: qaText.trim(),
      createdAt: new Date().toISOString(),
      revision: rev,
    }
    const next = { ...clauseQaMap, [key]: [...(clauseQaMap[key] || []), entry] }
    setClauseQaMap(next)
    saveStorageMap(CLAUSE_QA_STORAGE_KEY, next)
    setQaText("")
    setToast(`${qaAuthor} note posted beside "${qaClause}" (Rev ${rev}). Offer remains open.`)
  }
  // Default to a future date; the API rejects past joining dates.
  const [targetJoinDate, setTargetJoinDate] = useState(() => {
    const d = new Date()
    d.setDate(d.getDate() + 30)
    return d.toISOString().slice(0, 10)
  })
  const [offerLetterPreview, setOfferLetterPreview] = useState("")
  const [creatingOffer, setCreatingOffer] = useState(false)
  const [releasingId, setReleasingId] = useState<string | null>(null)

  const selectedApplication = useMemo(
    () => eligibleApps.find((a) => a.id === selectedApplicationId) ?? null,
    [eligibleApps, selectedApplicationId],
  )
  const candidateName = selectedApplication?.candidateName ?? ""
  const candidateRole = selectedApplication?.jobTitle ?? ""
  const candidateDepartment = selectedApplication?.department ?? "—"

  const annexureBreakup = useMemo(
    () => calculateAnnexureBreakup(annualCtcLpa, bonusPercent, joiningBonusLpa),
    [annualCtcLpa, bonusPercent, joiningBonusLpa],
  )
  const previewPlaceholders = useMemo(
    () => findUnfilledPlaceholders(offerLetterPreview),
    [offerLetterPreview],
  )

  const openCreateOfferModal = () => {
    setOfferStep(1)
    if (!selectedApplicationId && eligibleApps.length > 0) {
      setSelectedApplicationId(eligibleApps[0].id)
    }
    setCreateOfferOpen(true)
  }

  const goToOfferPreview = () => {
    if (!selectedApplication) {
      setToast("Please select a candidate application before previewing.")
      return
    }
    setOfferLetterPreview(
      buildOfferLetterDraft({
        candidateName: selectedApplication.candidateName,
        role: candidateRole,
        department: candidateDepartment,
        joiningDate: targetJoinDate,
        annualCtcLpa,
        esopLpa: esopVal,
        breakup: annexureBreakup,
      }),
    )
    setOfferStep(2)
  }

  useEffect(() => {
    // Cookie (`tn_session`) sessions have no in-memory token after a hard
    // reload; fetch with credentials instead of bailing out.
    const token = getToken()
    let active = true
    void (async () => {
      try {
        const headers: Record<string, string> = token
          ? { Authorization: `Bearer ${token}` }
          : {}
        const allOffers: Array<{
          id: string
          candidateName?: string
          roleTitle?: string
          compensation?: string
          joiningDate?: string
          status?: string
          currentRevision?: number | null
          revision?: number | null
          lastOpenedRevision?: number | null
          lastOpenedAt?: string | null
          reportingManager?: string | null
          job?: { title?: string; department?: string } | null
          organization?: { name?: string } | null
        }> = []
        let offersOk = false
        for (let page = 1; active; page += 1) {
          const res = await fetch(`/api/offers?page=${page}&limit=100`, {
            credentials: "include",
            headers,
            signal: AbortSignal.timeout(20000),
          })
          if (!res.ok) {
            offersOk = false
            break
          }
          const data = (await res.json()) as { offers?: typeof allOffers; total?: number }
          if (!Array.isArray(data.offers)) break
          offersOk = true
          allOffers.push(...data.offers)
          if (data.offers.length < 100 || (typeof data.total === "number" && allOffers.length >= data.total)) {
            break
          }
        }
        if (active && offersOk) {
          setOffersList(
            allOffers.map((o) => ({
              id: o.id,
              name: o.candidateName || "Candidate",
              role: o.roleTitle || o.job?.title || "Role",
              department: o.job?.department || "—",
              baseSalary: o.compensation || "Not specified",
              variableSalary: "Not recorded",
              esopsGrant: "Not recorded",
              totalCTC: o.compensation || "Not specified",
              joiningDate: formatJoiningDate(o.joiningDate),
              status: mapApiOfferStatus(o.status),
              checklistProgress: 0,
              recruiter: o.organization?.name || "Hiring Team",
              currentRevision:
                typeof o.currentRevision === "number"
                  ? o.currentRevision
                  : typeof o.revision === "number"
                    ? o.revision
                    : null,
              lastOpenedRevision:
                typeof o.lastOpenedRevision === "number" ? o.lastOpenedRevision : null,
              lastOpenedAt: o.lastOpenedAt ?? null,
              reportingManager: o.reportingManager,
            })),
          )
        }
      } catch {
        // Keep current state when offline
      }
    })()

    void (async () => {
      try {
        const headers: Record<string, string> = token
          ? { Authorization: `Bearer ${token}` }
          : {}
        const allApps: Array<{
          id: string
          stage: string
          candidate?: { user?: { fullName?: string } }
          job?: { title?: string; department?: string }
        }> = []
        let appsOk = false
        for (let page = 1; active; page += 1) {
          const res = await fetch(`/api/applications?page=${page}&limit=100`, {
            credentials: "include",
            headers,
            signal: AbortSignal.timeout(20000),
          })
          if (!res.ok) {
            appsOk = false
            break
          }
          const data = (await res.json()) as { applications?: typeof allApps; total?: number }
          if (!Array.isArray(data.applications)) break
          appsOk = true
          allApps.push(...data.applications)
          if (data.applications.length < 100 || (typeof data.total === "number" && allApps.length >= data.total)) {
            break
          }
        }
        if (!active || !appsOk) return
        const excluded = new Set(["Rejected", "Withdrawn", "Hired", "Joined"])
        const activeApps = allApps
          .filter((a) => !excluded.has(a.stage))
          .map((a) => ({
            id: a.id,
            stage: a.stage,
            candidateName: a.candidate?.user?.fullName || "Candidate",
            jobTitle: a.job?.title || "Role",
            department: a.job?.department || "—",
          }))
        setEligibleApps(activeApps)
        if (activeApps.length > 0) {
          setSelectedApplicationId((prev) => prev || activeApps[0].id)
        }
      } catch {
        // Keep current state when offline
      }
    })()
    return () => {
      active = false
    }
  }, [])

  // A real download instead of a toast that claimed a report was exported.
  const handleExportReport = () => {
    const header = ["Candidate", "Role", "Department", "Total CTC", "Joining Date", "Status"]
    const rows = offersList.map((o) => [
      o.name,
      o.role,
      o.department,
      o.totalCTC,
      o.joiningDate,
      o.status,
    ])
    const csvCell = (cell: unknown) => {
      const raw = String(cell ?? "")
      const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
      return `"${safe.replace(/"/g, '""')}"`
    }
    const csv = [header, ...rows]
      .map((row) => row.map(csvCell).join(","))
      .join("\n")
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = `offers-report-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setToast("Offers report downloaded.")
  }

  const handleCreateOffer = async (e: React.FormEvent) => {
    e.preventDefault()
    if (creatingOffer) return
    if (!selectedApplication) {
      setToast("Select a candidate application first.")
      return
    }
    if (previewPlaceholders.length > 0) {
      setToast(
        `Cannot submit offer: unfilled placeholder(s) detected: ${previewPlaceholders.join(", ")}.`,
      )
      return
    }
    setCreatingOffer(true)
    const fixedAnnual =
      annexureBreakup.basicAnnual +
      annexureBreakup.hraAnnual +
      annexureBreakup.specialAllowanceAnnual +
      annexureBreakup.employerPfAnnual
    const esopNum = Number(esopVal) || 0
    // Cash CTC excludes ESOP grant so placement hike calculations stay accurate (#35).
    const cashCtcInr = annexureBreakup.totalCtcAnnual
    const tempId = `off-${Date.now()}`
    const newOffer: OfferCandidate = {
      id: tempId,
      name: selectedApplication.candidateName,
      role: selectedApplication.jobTitle,
      department: selectedApplication.department,
      baseSalary: formatInr(fixedAnnual),
      variableSalary: formatInr(annexureBreakup.bonusAnnual),
      esopsGrant: formatInrFromLakhs(esopNum),
      totalCTC: formatInr(cashCtcInr),
      joiningDate: formatJoiningDate(targetJoinDate),
      status: "Pending Approval",
      checklistProgress: 15,
      recruiter: "Hiring Team",
    }
    setOffersList((prev) => [newOffer, ...prev])

    const token = getToken()
    try {
      const res = await fetch("/api/offers", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          applicationId: selectedApplication.id,
          compensation: newOffer.totalCTC,
          joiningDate: targetJoinDate,
        }),
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as {
        offer?: { id: string }
        error?: string
      }
      if (res.ok && data.offer?.id) {
        setOffersList((prev) =>
          prev.map((o) => (o.id === tempId ? { ...o, id: data.offer!.id } : o)),
        )
        setOfferStep(1)
        setCreateOfferOpen(false)
        setToast(`Created offer for ${newOffer.name} (${newOffer.role})`)
      } else {
        setOffersList((prev) => prev.filter((o) => o.id !== tempId))
        setToast(data.error || "Failed to create offer.")
      }
    } catch {
      setOffersList((prev) => prev.filter((o) => o.id !== tempId))
      setToast("Network error while creating offer.")
    } finally {
      setCreatingOffer(false)
    }
  }

  const approveAndRelease = async (id: string) => {
    if (id.startsWith("off-")) {
      setToast("Offer is still syncing with the server. Please wait a moment and try again.")
      return
    }
    if (releasingId === id) return
    const existing = offersList.find((o) => o.id === id)
    if (!existing) return
    const releaseIssues = getOfferReleaseIssues(existing)
    if (releaseIssues.length > 0) {
      setToast(
        `Release blocked — resolve unfilled field(s) before releasing: ${releaseIssues.join(", ")}.`,
      )
      return
    }
    const targetName = existing.name
    const previousStatus = existing.status
    const previousProgress = existing.checklistProgress
    setReleasingId(id)
    setOffersList((prev) =>
      prev.map((o) =>
        o.id === id ? { ...o, status: "Offer Released", checklistProgress: 45 } : o,
      ),
    )

    const token = getToken()
    try {
      const res = await fetch(`/api/offers/${encodeURIComponent(id)}/status`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ status: "Offer Released" }),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        setOffersList((prev) =>
          prev.map((o) =>
            o.id === id
              ? { ...o, status: previousStatus, checklistProgress: previousProgress }
              : o,
          ),
        )
        setToast("Failed to update offer status on server.")
        return
      }
    } catch {
      setOffersList((prev) =>
        prev.map((o) =>
          o.id === id
            ? { ...o, status: previousStatus, checklistProgress: previousProgress }
            : o,
        ),
      )
      setToast("Network error updating offer status.")
      return
    } finally {
      setReleasingId(null)
    }
    setToast(`Authorized and released formal digital offer letter to ${targetName}!`)
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-blue-700">Talent Acquisition Lifecycle</span>
            <Badge tone="green">Offer & Joining Operations</Badge>
            <Badge tone="purple">Digital Signature Enabled</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Offers & Onboarding Hub
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Streamline compensation approvals, India-compliant appointment letters, background checks, and candidate onboarding checklists.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="secondary" onClick={handleExportReport}>
            <Download size={15} /> Export Report
          </Button>
          <Button onClick={openCreateOfferModal}>
            <Plus size={15} /> Create Offer Letter
          </Button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <Card className="p-4 border-l-4 border-l-blue-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Offers Released
          </span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {offersList.length} Offers
          </strong>
          <small className="text-xs text-blue-600 font-bold mt-1 block">
            {offersList.length === 0 ? "No offers released yet" : "Tracked in this workspace"}
          </small>
        </Card>

        <Card className="p-4 border-l-4 border-l-emerald-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Offer Acceptance Ratio
          </span>
          <strong className="text-2xl font-extrabold text-emerald-700 mt-1 block">
            {offersList.length === 0
              ? "—"
              : `${Math.round(
                  (offersList.filter(
                    (offer) => offer.status === "Accepted" || offer.status === "Joined",
                  ).length /
                    offersList.length) *
                    100,
                )}%`}
          </strong>
          <small className="text-xs text-emerald-600 font-bold mt-1 block">
            {offersList.length === 0
              ? "No offers to measure yet"
              : `Based on ${offersList.length} released ${offersList.length === 1 ? "offer" : "offers"}`}
          </small>
        </Card>

        <Card className="p-4 border-l-4 border-l-purple-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Upcoming Joiners
          </span>
          <strong className="text-2xl font-extrabold text-purple-700 mt-1 block">
            {offersList.filter((offer) => offer.status === "Accepted").length} Candidates
          </strong>
          <small className="text-xs text-purple-600 font-medium mt-1 block">Pre-boarding underway</small>
        </Card>

        <Card className="p-4 border-l-4 border-l-amber-500">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Avg Turnaround Time
          </span>
          <strong className="text-2xl font-extrabold text-amber-700 mt-1 block">
            —
          </strong>
          <small className="text-xs text-gray-500 mt-1 block">
            Turnaround time is not tracked yet
          </small>
        </Card>
      </div>

      {/* Offers Table */}
      <Card className="p-5">
        <div className="flex items-center justify-between border-b border-gray-100 pb-3 mb-4">
          <h3 className="text-base font-bold text-gray-900">Active Offer Queue & Onboarding</h3>
          <Button variant="secondary" className="text-xs h-8" onClick={openCreateOfferModal}>
            <Plus size={13} /> New Offer
          </Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-gray-600">
            <thead className="bg-gray-50 text-gray-800 font-bold uppercase text-[10px] tracking-wider border-b border-gray-200">
              <tr>
                <th className="py-2.5 px-3">Candidate</th>
                <th className="py-2.5 px-3">Role & Squad</th>
                <th className="py-2.5 px-3">Total Package (CTC)</th>
                <th className="py-2.5 px-3">Target Joining</th>
                <th className="py-2.5 px-3">Status</th>
                <th className="py-2.5 px-3">Onboarding Checklist</th>
                <th className="py-2.5 px-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {offersList.map((off) => (
                <tr key={off.id} className="hover:bg-gray-50/70 transition">
                  <td className="py-3 px-3">
                    <strong className="text-gray-900 block text-sm">{off.name}</strong>
                    <span className="text-gray-400 text-[11px]">Recruiter: {off.recruiter}</span>
                  </td>
                  <td className="py-3 px-3">
                    <span className="text-gray-800 font-semibold block">{off.role}</span>
                    <span className="text-gray-400 text-[11px]">{off.department}</span>
                  </td>
                  <td className="py-3 px-3 font-mono font-bold text-emerald-700">
                    {off.totalCTC}
                    <span className="text-[10px] text-gray-400 block font-normal">Base: {off.baseSalary}</span>
                  </td>
                  <td className="py-3 px-3">{off.joiningDate}</td>
                  <td className="py-3 px-3">
                    {(() => {
                      const revInfo = describeRevisionView(off)
                      return (
                        <div className="space-y-1">
                          <Badge
                            tone={
                              off.status === "Accepted"
                                ? "green"
                                : off.status === "Offer Released"
                                  ? "blue"
                                  : "amber"
                            }
                          >
                            {off.status}
                          </Badge>
                          <span
                            className={`block text-[10px] leading-tight ${
                              revInfo.stale ? "font-semibold text-amber-700" : "text-gray-500"
                            }`}
                          >
                            {revInfo.text}
                          </span>
                        </div>
                      )
                    })()}
                  </td>
                  <td className="py-3 px-3 w-40">
                    <div className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span>Checklist</span>
                        <span className="font-bold">{off.checklistProgress}%</span>
                      </div>
                      <Progress value={off.checklistProgress} tone="green" />
                    </div>
                  </td>
                  <td className="py-3 px-3 text-right space-x-1.5">
                    {off.status === "Pending Approval" && (
                      <Button
                        className="h-7 text-xs px-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold"
                        disabled={off.id.startsWith("off-") || releasingId === off.id}
                        onClick={() => void approveAndRelease(off.id)}
                      >
                        <Send size={12} /> {releasingId === off.id ? "Releasing..." : "Release"}
                      </Button>
                    )}
                    {!off.id.startsWith("off-") && (
                      <Button
                        variant="secondary"
                        className="h-7 text-xs px-2"
                        onClick={async () => {
                          const token = getToken()
                          try {
                            const res = await fetch(`/api/offers/${encodeURIComponent(off.id)}/document`, {
                              credentials: "include",
                              headers: token ? { Authorization: `Bearer ${token}` } : {},
                              signal: AbortSignal.timeout(20000),
                            })
                            if (!res.ok) {
                              setToast("Failed to generate offer letter DOCX.")
                              return
                            }
                            const blob = await res.blob()
                            const url = URL.createObjectURL(blob)
                            const a = document.createElement("a")
                            a.href = url
                            a.download = `Offer_Letter_${off.name.replace(/\s+/g, "_")}.docx`
                            document.body.appendChild(a)
                            a.click()
                            a.remove()
                            URL.revokeObjectURL(url)
                            setToast(`Downloaded Offer_Letter_${off.name.replace(/\s+/g, "_")}.docx`)
                          } catch {
                            setToast("Network error downloading offer letter.")
                          }
                        }}
                      >
                        <Download size={12} /> DOCX
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      className="h-7 text-xs px-2.5"
                      onClick={() => {
                        setSelectedOffer(off)
                        const parsed = new Date(off.joiningDate)
                        setProposedJoinDate(
                          Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10),
                        )
                      }}
                    >
                      View Details
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* MC-099: Staggered Joining Dates by Job */}
      {(() => {
        const acceptedOffers = offersList.filter(
          (o) => o.status === "Accepted" || o.status === "Joined",
        )
        if (acceptedOffers.length === 0) return null
        const byRole = new Map<string, OfferCandidate[]>()
        for (const o of acceptedOffers) {
          const list = byRole.get(o.role) || []
          list.push(o)
          byRole.set(o.role, list)
        }
        return (
          <Card className="p-5 space-y-4">
            <div className="border-b border-gray-100 pb-2">
              <h3 className="text-base font-bold text-gray-900">
                Staggered Joining Schedule by Job (MC-099 · Local)
              </h3>
              <p className="text-xs text-gray-500">
                Model staggered start dates across accepted offers on the same role. Projected weekly counts reconcile to total accepted offers.
              </p>
            </div>
            <div className="space-y-4">
              {Array.from(byRole.entries()).map(([role, roleOffers]) => {
                const weekCounts = new Map<string, number>()
                let unscheduled = 0
                for (const o of roleOffers) {
                  const dateVal = staggeredDates[o.id] || o.joiningDate
                  const wk = isoWeekKey(dateVal)
                  if (!wk) unscheduled += 1
                  else weekCounts.set(wk, (weekCounts.get(wk) || 0) + 1)
                }
                const reconciledTotal =
                  Array.from(weekCounts.values()).reduce((s, n) => s + n, 0) + unscheduled
                return (
                  <div key={role} className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 space-y-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-gray-900 text-sm">{role}</strong>
                      <Badge tone="green">
                        Reconciled: {reconciledTotal} / {roleOffers.length} accepted
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {Array.from(weekCounts.entries())
                        .sort(([a], [b]) => a.localeCompare(b))
                        .map(([wk, count]) => (
                          <span
                            key={wk}
                            className="rounded-lg border border-sky-200 bg-white px-2.5 py-1 font-mono text-[11px]"
                          >
                            {wk}: <strong>{count}</strong> start(s)
                          </span>
                        ))}
                      {unscheduled > 0 && (
                        <span className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] text-amber-900">
                          Unscheduled: <strong>{unscheduled}</strong>
                        </span>
                      )}
                    </div>
                    <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
                      {roleOffers.map((o) => {
                        const parsed = new Date(o.joiningDate)
                        const fallbackIso = Number.isNaN(parsed.getTime())
                          ? ""
                          : parsed.toISOString().slice(0, 10)
                        return (
                          <div key={o.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-gray-800">{o.name}</span>
                            <label className="flex items-center gap-2 text-[11px] text-gray-600">
                              Projected Start
                              <Input
                                type="date"
                                value={staggeredDates[o.id] ?? fallbackIso}
                                onChange={(e) => {
                                  const next = { ...staggeredDates, [o.id]: e.target.value }
                                  setStaggeredDates(next)
                                  saveStorageMap(STAGGERED_DATES_STORAGE_KEY, next)
                                }}
                                className="h-8 text-xs w-40"
                              />
                            </label>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          </Card>
        )
      })()}

      {/* CREATE OFFER MODAL (2-Step CTC-to-Annexure-I Calculator + Editable Offer Preview) */}
      {createOfferOpen && (
        <Modal
          open={createOfferOpen}
          onClose={() => {
            setCreateOfferOpen(false)
            setOfferStep(1)
          }}
          title={
            offerStep === 1
              ? "Step 1 of 2 · CTC-to-Annexure-I Salary Breakup"
              : "Step 2 of 2 · Editable Offer Letter Preview"
          }
          footer={
            offerStep === 1 ? (
              <>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCreateOfferOpen(false)
                    setOfferStep(1)
                  }}
                >
                  Cancel
                </Button>
                <Button onClick={goToOfferPreview}>
                  Next: Preview Offer Letter <ArrowRight size={14} />
                </Button>
              </>
            ) : (
              <>
                <Button variant="secondary" onClick={() => setOfferStep(1)}>
                  <ArrowLeft size={14} /> Back to Calculator
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    setCreateOfferOpen(false)
                    setOfferStep(1)
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  form="create-offer-form"
                  disabled={creatingOffer || previewPlaceholders.length > 0}
                >
                  <FileCheck2 size={14} /> Submit Offer for VP Sign-off
                </Button>
              </>
            )
          }
        >
          {/* 2-Step Progress Pill */}
          <div className="flex items-center gap-2 mb-4 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setOfferStep(1)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition ${
                offerStep === 1
                  ? "bg-blue-50 border-blue-300 text-blue-700"
                  : "bg-emerald-50 border-emerald-200 text-emerald-700"
              }`}
            >
              <Calculator size={12} /> 1. CTC & Annexure-I
            </button>
            <span className="text-gray-300">→</span>
            <button
              type="button"
              onClick={goToOfferPreview}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full border transition ${
                offerStep === 2
                  ? "bg-blue-50 border-blue-300 text-blue-700"
                  : "bg-gray-50 border-gray-200 text-gray-500"
              }`}
            >
              <FileText size={12} /> 2. Offer Letter Preview
            </button>
          </div>

          <form id="create-offer-form" onSubmit={handleCreateOffer} className="space-y-4 text-xs text-gray-700">
            {offerStep === 1 ? (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="font-bold text-gray-800 block sm:col-span-2">
                    Candidate Application
                    <Select
                      value={selectedApplicationId}
                      onChange={(e) => setSelectedApplicationId(e.target.value)}
                      className="mt-1"
                      required
                    >
                      {eligibleApps.length === 0 ? (
                        <option value="">No active candidate applications available</option>
                      ) : (
                        eligibleApps.map((app) => (
                          <option key={app.id} value={app.id}>
                            {app.candidateName} — {app.jobTitle} ({app.stage})
                          </option>
                        ))
                      )}
                    </Select>
                  </label>

                  <label className="font-bold text-gray-800 block">
                    Role &amp; Department
                    <Input
                      value={selectedApplication ? `${candidateRole} · ${candidateDepartment}` : "—"}
                      readOnly
                      className="mt-1 bg-gray-50 text-gray-600"
                    />
                  </label>
                </div>

                <div className="p-3 bg-gray-50 border border-gray-200 rounded-xl space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-gray-900 text-xs">
                      CTC-to-Annexure-I Salary Breakup Calculator
                    </span>
                    <Badge tone="blue">India Statutory Compliant</Badge>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <label className="block font-semibold text-gray-700">
                      Annual CTC (₹ LPA)
                      <Input
                        type="number"
                        step="0.5"
                        min="1"
                        value={annualCtcLpa}
                        onChange={(e) => setAnnualCtcLpa(Number(e.target.value))}
                        className="mt-1"
                      />
                    </label>
                    <label className="block font-semibold text-gray-700">
                      Conditional Bonus (%)
                      <Input
                        type="number"
                        min="0"
                        max="40"
                        value={bonusPercent}
                        onChange={(e) => setBonusPercent(Number(e.target.value))}
                        className="mt-1"
                      />
                    </label>
                    <label className="block font-semibold text-gray-700">
                      Joining Bonus (₹L, 1x)
                      <Input
                        type="number"
                        min="0"
                        step="0.5"
                        value={joiningBonusLpa}
                        onChange={(e) => setJoiningBonusLpa(Number(e.target.value))}
                        className="mt-1"
                      />
                    </label>
                    <label className="block font-semibold text-gray-700">
                      ESOPs Grant (₹ Lakhs)
                      <Input
                        type="number"
                        min="0"
                        step="0.5"
                        value={esopVal}
                        onChange={(e) => setEsopVal(Number(e.target.value))}
                        className="mt-1"
                      />
                    </label>
                  </div>

                  {/* Annexure-I Auto-Calculated Table (MC-098: separate recurring, one-time, conditional rows) */}
                  <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
                    <table className="w-full text-left text-[11px]">
                      <thead className="bg-gray-100 text-gray-700 font-bold uppercase text-[10px]">
                        <tr>
                          <th className="py-1.5 px-2.5">Compensation Component</th>
                          <th className="py-1.5 px-2.5 text-right">Monthly (₹)</th>
                          <th className="py-1.5 px-2.5 text-right">Annual / Grant (₹)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 font-mono">
                        <tr className="bg-sky-50/70">
                          <td colSpan={3} className="py-1 px-2.5 font-sans font-bold text-[10px] uppercase tracking-wider text-sky-900">
                            1. Recurring Monthly &amp; Fixed Cash
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            Basic Salary (40% of CTC)
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.basicAnnual / 12)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.basicAnnual)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            House Rent Allowance (HRA · 20%)
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.hraAnnual / 12)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.hraAnnual)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            Special Allowance
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.specialAllowanceAnnual / 12)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.specialAllowanceAnnual)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            Employer PF Contribution (12% of Basic)
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.employerPfAnnual / 12)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.employerPfAnnual)}
                          </td>
                        </tr>
                        <tr className="bg-sky-50/40 font-semibold text-sky-950">
                          <td className="py-1.5 px-2.5 font-sans">Recurring Fixed Subtotal</td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.fixedAnnual / 12)}
                          </td>
                          <td className="py-1.5 px-2.5 text-right">
                            {formatInr(annexureBreakup.fixedAnnual)}
                          </td>
                        </tr>

                        <tr className="bg-amber-50/70">
                          <td colSpan={3} className="py-1 px-2.5 font-sans font-bold text-[10px] uppercase tracking-wider text-amber-900">
                            2. Conditional / Variable Payments
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            Performance / Annual Bonus ({bonusPercent}% · conditional)
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-gray-400">—</td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.bonusAnnual)}
                          </td>
                        </tr>

                        <tr className="bg-purple-50/70">
                          <td colSpan={3} className="py-1 px-2.5 font-sans font-bold text-[10px] uppercase tracking-wider text-purple-900">
                            3. One-Time Amounts (excluded from recurring monthly pay)
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            Joining Bonus (one-time)
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-gray-400">—</td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInr(annexureBreakup.joiningBonusAnnual)}
                          </td>
                        </tr>
                        <tr>
                          <td className="py-1.5 px-2.5 font-sans font-medium text-gray-800">
                            ESOP Grant (vested equity, non-cash)
                          </td>
                          <td className="py-1.5 px-2.5 text-right text-gray-400">—</td>
                          <td className="py-1.5 px-2.5 text-right font-semibold">
                            {formatInrFromLakhs(Number(esopVal) || 0)}
                          </td>
                        </tr>

                        <tr className="bg-emerald-50 font-bold text-emerald-900">
                          <td className="py-2 px-2.5 font-sans">Annual Cash CTC (Recurring + Conditional)</td>
                          <td className="py-2 px-2.5 text-right">
                            {formatInr(annexureBreakup.fixedAnnual / 12)}
                          </td>
                          <td className="py-2 px-2.5 text-right">
                            {formatInr(annexureBreakup.totalCtcAnnual)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>

                <label className="font-bold text-gray-800 block">
                  Agreed Target Joining Date
                  <Input
                    type="date"
                    value={targetJoinDate}
                    onChange={(e) => setTargetJoinDate(e.target.value)}
                    className="mt-1"
                  />
                </label>
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <strong className="text-gray-900 block text-xs">
                      Offer Letter &amp; Annexure-I Preview (Read-only)
                    </strong>
                    <span className="text-[11px] text-gray-500">
                      Preview generated from the entered compensation figures. Only Cash CTC &amp; joining date are saved on submit.
                    </span>
                  </div>
                  <Button
                    variant="secondary"
                    className="h-7 text-[11px] px-2.5"
                    onClick={() =>
                      setOfferLetterPreview(
                        buildOfferLetterDraft({
                          candidateName,
                          role: candidateRole,
                          department: candidateDepartment,
                          joiningDate: targetJoinDate,
                          annualCtcLpa,
                          esopLpa: esopVal,
                          breakup: annexureBreakup,
                        }),
                      )
                    }
                  >
                    <RotateCcw size={12} /> Regenerate Draft
                  </Button>
                </div>

                {previewPlaceholders.length > 0 && (
                  <div
                    className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-2"
                    role="alert"
                  >
                    <AlertTriangle size={14} className="shrink-0 mt-0.5 text-amber-700" />
                    <span>
                      Unfilled placeholder(s) detected — release is blocked until resolved:{" "}
                      <strong className="font-mono">{previewPlaceholders.join(", ")}</strong>
                    </span>
                  </div>
                )}

                <textarea
                  aria-label="Offer letter preview"
                  value={offerLetterPreview}
                  readOnly
                  rows={16}
                  className="w-full rounded-xl border border-gray-300 bg-gray-50/60 p-3 font-mono text-[11px] leading-relaxed text-gray-800 focus:border-blue-500 focus:bg-white focus:outline-none"
                />

                <div className="flex items-center justify-between rounded-lg bg-emerald-50 border border-emerald-200 px-3 py-2 text-[11px] text-emerald-800">
                  <span>
                    Candidate: <strong>{candidateName}</strong> · Role: <strong>{candidateRole}</strong>
                  </span>
                  <span className="font-mono font-bold">
                    Cash CTC (saved): {formatInr(annexureBreakup.totalCtcAnnual)}
                    {(Number(esopVal) || 0) > 0
                      ? ` · ESOP: ${formatInrFromLakhs(Number(esopVal) || 0)} (not in CTC)`
                      : ""}
                  </span>
                </div>
              </div>
            )}
          </form>
        </Modal>
      )}

      {/* VIEW OFFER DETAILS MODAL */}
      {selectedOffer && (
        <Modal
          open={Boolean(selectedOffer)}
          onClose={() => setSelectedOffer(null)}
          title={`Offer Letter Package · ${selectedOffer.name}`}
          footer={
            <div className="w-full flex items-center justify-between text-xs">
              <span className="text-gray-500">Status: {selectedOffer.status}</span>
              <Button onClick={() => setSelectedOffer(null)}>Close</Button>
            </div>
          }
        >
          <div className="space-y-4 text-xs text-gray-700">
            <div className="p-3.5 bg-gray-50 rounded-xl border border-gray-200 space-y-1">
              <h3 className="text-base font-bold text-gray-900">{selectedOffer.name}</h3>
              <p className="text-gray-600">{selectedOffer.role} · {selectedOffer.department}</p>
              <p className="text-emerald-700 font-bold font-mono text-sm pt-1">
                Total CTC: {selectedOffer.totalCTC}
              </p>
            </div>

            {(() => {
              const revInfo = describeRevisionView(selectedOffer)
              const releaseIssues = getOfferReleaseIssues(selectedOffer)
              return (
                <div className="space-y-2">
                  <div
                    className={`rounded-xl border px-3 py-2.5 text-xs ${
                      revInfo.stale
                        ? "border-amber-300 bg-amber-50 text-amber-900"
                        : "border-gray-200 bg-gray-50 text-gray-700"
                    }`}
                  >
                    <strong className="block text-[11px] uppercase tracking-wider">
                      Revision &amp; View Attribution
                    </strong>
                    <span className="mt-0.5 block">{revInfo.text}</span>
                    {selectedOffer.status === "Accepted" && typeof selectedOffer.currentRevision === "number" && (
                      <span className="mt-1 block font-semibold text-emerald-700">
                        Accepted on Rev {selectedOffer.currentRevision}
                      </span>
                    )}
                    {revInfo.stale && (
                      <span className="mt-1 block text-[11px]">
                        Candidate must review the latest Rev {selectedOffer.currentRevision} terms before accepting.
                      </span>
                    )}
                  </div>
                  {releaseIssues.length > 0 && (
                    <div
                      className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-900 flex items-start gap-2"
                      role="alert"
                    >
                      <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                      <span>
                        Unresolved field(s) block release:{" "}
                        <strong>{releaseIssues.join(", ")}</strong>
                      </span>
                    </div>
                  )}
                </div>
              )
            })()}

            <div className="space-y-2">
              <strong className="block text-gray-900 font-bold uppercase text-[11px]">
                Joining-Date Shift Preview (MC-094)
              </strong>
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2.5">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                  <label className="text-[11px] font-semibold text-gray-700">
                    Proposed New Joining Date
                    <Input
                      type="date"
                      value={proposedJoinDate}
                      onChange={(e) => setProposedJoinDate(e.target.value)}
                      className="mt-1 h-8 text-xs"
                    />
                  </label>
                  <span className="text-[11px] text-gray-500">
                    Current: <strong>{selectedOffer.joiningDate}</strong>
                  </span>
                </div>
                {(() => {
                  const base = new Date(selectedOffer.joiningDate)
                  const next = proposedJoinDate ? new Date(`${proposedJoinDate}T00:00:00`) : null
                  if (Number.isNaN(base.getTime()) || !next || Number.isNaN(next.getTime())) {
                    return (
                      <p className="text-[11px] text-gray-500">
                        Select a valid date to preview how relative onboarding deadlines shift.
                      </p>
                    )
                  }
                  const baseUtc = Date.UTC(base.getFullYear(), base.getMonth(), base.getDate())
                  const nextUtc = Date.UTC(next.getFullYear(), next.getMonth(), next.getDate())
                  const deltaDays = Math.round((nextUtc - baseUtc) / 86400000)
                  const shift = (offsetDays: number) => {
                    const orig = new Date(baseUtc + offsetDays * 86400000)
                    const moved = new Date(nextUtc + offsetDays * 86400000)
                    const fmt = (d: Date) =>
                      d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
                    return { orig: fmt(orig), moved: fmt(moved) }
                  }
                  const relativeRows = [
                    { label: "IT Hardware Dispatch (T−7d)", ...shift(-7) },
                    { label: "Final Docs Check (T−3d)", ...shift(-3) },
                    { label: "Day 1 Orientation Brief (T−1d)", ...shift(-1) },
                    { label: "Target Joining Date (T)", ...shift(0) },
                  ]
                  return (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-gray-600">Preview only — does not modify server deadlines</span>
                        <Badge tone={deltaDays === 0 ? "neutral" : deltaDays > 0 ? "blue" : "amber"}>
                          {deltaDays === 0
                            ? "No shift (0 days)"
                            : deltaDays > 0
                              ? `+${deltaDays} day(s) later`
                              : `${deltaDays} day(s) earlier`}
                        </Badge>
                      </div>
                      <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white text-[11px]">
                        {relativeRows.map((row) => (
                          <div key={row.label} className="flex items-center justify-between px-2.5 py-1.5 gap-2">
                            <span className="font-medium text-gray-800">{row.label}</span>
                            <span className="font-mono text-gray-600">
                              {row.orig} → <strong className="text-gray-900">{row.moved}</strong>
                            </span>
                          </div>
                        ))}
                        <div className="flex items-center justify-between px-2.5 py-1.5 gap-2 bg-gray-50">
                          <span className="font-medium text-gray-700">Offer Acceptance Window (fixed)</span>
                          <span className="text-gray-500">Unchanged</span>
                        </div>
                      </div>
                    </div>
                  )
                })()}
              </div>
            </div>

            <div className="space-y-2">
              <strong className="block text-gray-900 font-bold uppercase text-[11px]">
                Deadlines &amp; Document Link Expiry (MC-095)
              </strong>
              {(() => {
                const deadlines = getOrInitDeadlines(selectedOffer)
                const fmtDt = (iso: string) =>
                  new Date(iso).toLocaleString("en-IN", {
                    day: "2-digit",
                    month: "short",
                    year: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })
                return (
                  <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
                      <div className="rounded-lg border border-gray-200 bg-white p-2.5">
                        <span className="block text-gray-500 font-semibold">Acceptance Window Expiry</span>
                        <strong className="block text-gray-900 mt-0.5 font-mono">
                          {fmtDt(deadlines.acceptanceExpiresAt)}
                        </strong>
                        <span className="text-[10px] text-gray-400">
                          Fixed response deadline (local record)
                        </span>
                      </div>
                      <div className="rounded-lg border border-gray-200 bg-white p-2.5">
                        <span className="block text-gray-500 font-semibold">Document Download Link Expiry</span>
                        <strong className="block text-sky-800 mt-0.5 font-mono">
                          {fmtDt(deadlines.documentLinkExpiresAt)}
                        </strong>
                        <span className="text-[10px] text-gray-400">
                          Last refreshed: {fmtDt(deadlines.documentLinkRefreshedAt)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-[10px] text-gray-500">
                        Refreshing the download link leaves the acceptance deadline unchanged.
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        className="h-7 text-[11px] px-2.5 shrink-0"
                        onClick={() => refreshDocumentLinkExpiry(selectedOffer)}
                      >
                        <RotateCcw size={11} /> Refresh Document Link
                      </Button>
                    </div>
                  </div>
                )
              })()}
            </div>

            <div className="space-y-2">
              <strong className="block text-gray-900 font-bold uppercase text-[11px]">
                Scoped Term-Change Approvals (MC-096 · Local)
              </strong>
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2 text-[11px]">
                <p className="text-gray-500">
                  Flagging a term change reopens only the affected reviewer track while preserving unrelated approvals.
                </p>
                <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
                  {APPROVAL_TRACKS.map((track) => {
                    const st = getScopedApprovals(selectedOffer.id)[track.key]
                    return (
                      <div key={track.key} className="px-2.5 py-2 flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <strong className="text-gray-800">{track.label}</strong>
                          <span className="text-gray-400"> · {st.reviewer}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <Badge tone={st.status === "Approved" ? "green" : st.status === "Reopened" ? "amber" : "neutral"}>
                            {st.status}
                          </Badge>
                          {st.status === "Approved" ? (
                            <Button
                              type="button"
                              variant="secondary"
                              className="h-7 text-[10px] px-2"
                              onClick={() => updateScopedApproval(selectedOffer.id, track.key, "Reopened")}
                            >
                              Mark Changed
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              className="h-7 text-[10px] px-2"
                              onClick={() => updateScopedApproval(selectedOffer.id, track.key, "Approved")}
                            >
                              Re-approve
                            </Button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <strong className="block text-gray-900 font-bold uppercase text-[11px]">
                Authorized Offer Extension Record (MC-100 · Local)
              </strong>
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2.5 text-[11px]">
                {extensionsMap[selectedOffer.id] && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2.5 text-emerald-900">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong>Extended Deadline (candidate-visible): {extensionsMap[selectedOffer.id].newDeadline}</strong>
                      <Badge tone="green">Extension Granted</Badge>
                    </div>
                    <p className="mt-1">
                      Granted by: <strong>{extensionsMap[selectedOffer.id].grantedBy}</strong> ·{" "}
                      {extensionsMap[selectedOffer.id].reason} ·{" "}
                      {new Date(extensionsMap[selectedOffer.id].grantedAt).toLocaleString("en-IN", {
                        day: "2-digit",
                        month: "short",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                )}
                <form
                  onSubmit={(e) => saveExtensionRecord(selectedOffer, e)}
                  className="grid grid-cols-1 sm:grid-cols-3 gap-2 items-end"
                >
                  <label className="font-semibold text-gray-700">
                    New Deadline
                    <Input
                      type="date"
                      value={extDeadlineInput}
                      onChange={(e) => setExtDeadlineInput(e.target.value)}
                      className="mt-1 h-8 text-[11px]"
                      required
                    />
                  </label>
                  <label className="font-semibold text-gray-700">
                    Authorized By
                    <Input
                      value={extGrantedByInput}
                      onChange={(e) => setExtGrantedByInput(e.target.value)}
                      placeholder="e.g. VP Engineering"
                      className="mt-1 h-8 text-[11px]"
                      required
                    />
                  </label>
                  <Button type="submit" className="h-8 text-[11px]" disabled={!extDeadlineInput || !extGrantedByInput.trim()}>
                    Record Extension
                  </Button>
                  <Input
                    value={extReasonInput}
                    onChange={(e) => setExtReasonInput(e.target.value)}
                    placeholder="Reason for extension (optional)"
                    className="h-8 text-[11px] sm:col-span-3"
                  />
                </form>
              </div>
            </div>

            <div className="space-y-2">
              <strong className="block text-gray-900 font-bold uppercase text-[11px]">
                Clause Q&amp;A · Rev {selectedOffer.currentRevision ?? 1} (MC-093)
              </strong>
              {(() => {
                const rev = selectedOffer.currentRevision ?? 1
                const key = `${selectedOffer.id}:rev:${rev}`
                const entries = clauseQaMap[key] || []
                return (
                  <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2.5">
                    <p className="text-[11px] text-gray-500">
                      Questions and replies stay beside each clause on Rev {rev} while keeping the offer open ({selectedOffer.status}). Stored locally in this browser.
                    </p>
                    <form onSubmit={(e) => addClauseQa(selectedOffer, e)} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                      <Select value={qaClause} onChange={(e) => setQaClause(e.target.value)} className="h-8 text-[11px] sm:col-span-2">
                        {OFFER_CLAUSES.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </Select>
                      <Select value={qaAuthor} onChange={(e) => setQaAuthor(e.target.value as "Candidate" | "Hiring Team")} className="h-8 text-[11px]">
                        <option value="Candidate">Candidate</option>
                        <option value="Hiring Team">Hiring Team</option>
                      </Select>
                      <Button type="submit" className="h-8 text-[11px]" disabled={!qaText.trim()}>
                        Post Note
                      </Button>
                      <Input
                        value={qaText}
                        onChange={(e) => setQaText(e.target.value)}
                        placeholder={`Ask a question or reply about ${qaClause}...`}
                        className="h-8 text-[11px] sm:col-span-4"
                      />
                    </form>
                    {entries.length > 0 && (
                      <div className="space-y-1.5 pt-1">
                        {OFFER_CLAUSES.map((clause) => {
                          const thread = entries.filter((item) => item.clause === clause)
                          if (thread.length === 0) return null
                          return (
                            <div key={clause} className="rounded-lg border border-gray-200 bg-white p-2 space-y-1">
                              <div className="flex items-center justify-between">
                                <span className="text-[11px] font-bold text-gray-800">{clause}</span>
                                <Badge tone="neutral">Rev {rev}</Badge>
                              </div>
                              {thread.map((item) => (
                                <div key={item.id} className="text-[11px] text-gray-700 border-l-2 border-sky-200 pl-2">
                                  <strong className={item.author === "Candidate" ? "text-blue-700" : "text-emerald-700"}>
                                    {item.author}:
                                  </strong>{" "}
                                  {item.text}{" "}
                                  <span className="text-[10px] text-gray-400">
                                    · {new Date(item.createdAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                                  </span>
                                </div>
                              ))}
                            </div>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })()}
            </div>

            <div className="space-y-2">
              <strong className="block text-gray-900 font-bold uppercase text-[11px]">
                Pre-Joining Verification Checklist
              </strong>
              <div className="space-y-1.5">
                {[
                  { task: "PAN & Aadhaar Government Identity Verification", done: selectedOffer.checklistProgress >= 20 },
                  { task: "Previous Employer Relieving Letter & Form 16", done: selectedOffer.checklistProgress >= 40 },
                  { task: "Educational Degree Verification (University Registry)", done: selectedOffer.checklistProgress >= 80 },
                  { task: "IT Asset & Laptop Dispatch Provisioning", done: selectedOffer.checklistProgress >= 85 },
                ].map((item) => (
                  <div key={item.task} className="flex items-center gap-2 p-2 rounded-lg bg-gray-50 border border-gray-100">
                    <CheckCircle2 size={14} className={item.done ? "text-emerald-600" : "text-gray-300"} />
                    <span className={item.done ? "text-gray-800 font-medium" : "text-gray-400"}>{item.task}</span>
                  </div>
                ))}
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

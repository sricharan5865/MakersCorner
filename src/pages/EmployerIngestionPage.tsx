import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FileSpreadsheet,
  GitMerge,
  RefreshCw,
  RotateCw,
  Search,
} from "lucide-react"
import { useAuth } from "../context/AuthContext"
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui"
import { fetchWithTimeout } from "../lib/apiClient"

type IngestionLogItem = {
  id: string
  organizationId?: string | null
  source: string
  fileName?: string | null
  candidateId?: string | null
  status: string
  message?: string | null
  createdAt: string
  /** Optional field diff attached by ingestion pipelines for duplicate overwrite previews. */
  incomingFields?: Record<string, string | null | undefined>
  confirmedFields?: Record<string, string | null | undefined>
  /** Optional document metadata/text for normalized-text duplicate detection (MC-184). */
  checksum?: string | null
  normalizedText?: string | null
  extractedText?: string | null
  /** Optional archive and nested folder path for failed import disambiguation (MC-185). */
  archiveName?: string | null
  folderPath?: string | null
}

// MC-185: Extract archive and nested folder path so operators locate rejected CVs among same-named files.
function extractArchivePath(log: IngestionLogItem): string | null {
  if (log.archiveName || log.folderPath) {
    return [log.archiveName, log.folderPath].filter(Boolean).join(" / ")
  }
  const msg = log.message || ""
  const match = msg.match(/(?:archive|zip|path|folder)\s*[:=]\s*([^;\n,]+)/i)
  return match ? match[1].trim() : null
}

// MC-188: Record parser revision & field-level differences without overwriting approved fields (local-only).
interface ParserRevisionEval {
  id: string
  parserRevision: string
  fieldName: string
  approvedValue: string
  candidateValue: string
  evaluatedAt: string
}

const PARSER_REVISIONS_STORAGE_KEY = "mc_parser_revisions_v1"

function loadParserRevisions(): Record<string, ParserRevisionEval[]> {
  try {
    const raw = window.localStorage.getItem(PARSER_REVISIONS_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, ParserRevisionEval[]>) : {}
  } catch {
    return {}
  }
}

function saveParserRevisions(map: Record<string, ParserRevisionEval[]>) {
  try {
    window.localStorage.setItem(PARSER_REVISIONS_STORAGE_KEY, JSON.stringify(map))
  } catch {
    // Ignore storage errors
  }
}

// MC-190: Mark recurring page headers & footers to exclude from extraction while keeping body text.
interface HeaderFooterExclusion {
  id: string
  phrase: string
  position: "header" | "footer"
  addedAt: string
}

const EXCLUSIONS_STORAGE_KEY = "mc_extraction_exclusions_v1"

function loadExclusions(): HeaderFooterExclusion[] {
  try {
    const raw = window.localStorage.getItem(EXCLUSIONS_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as HeaderFooterExclusion[]) : []
  } catch {
    return []
  }
}

function saveExclusions(list: HeaderFooterExclusion[]) {
  try {
    window.localStorage.setItem(EXCLUSIONS_STORAGE_KEY, JSON.stringify(list))
  } catch {
    // Ignore storage errors
  }
}

function stripExcludedHeadersFooters(samplePages: string, rules: HeaderFooterExclusion[]): string {
  if (!samplePages.trim() || rules.length === 0) return samplePages
  const pages = samplePages.split(/\n---+\n|\f/)
  return pages
    .map((page) => {
      const lines = page.split("\n")
      return lines
        .filter((line, idx) => {
          const trimmed = line.trim().toLowerCase()
          const isFirst = idx === 0
          const isLast = idx === lines.length - 1
          return !rules.some((rule) => {
            const needle = rule.phrase.trim().toLowerCase()
            if (!needle) return false
            if (rule.position === "header" && isFirst && trimmed.includes(needle)) return true
            if (rule.position === "footer" && isLast && trimmed.includes(needle)) return true
            return false
          })
        })
        .join("\n")
    })
    .join("\n---\n")
}

// MC-184: Normalized-text fingerprinting so identical résumés with differing PDF metadata enter a review pair.
function normalizeResumeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/\b(?:creationdate|moddate|producer|creator|author|title|subject|keywords)\s*[:=][^\n]*/gi, " ")
    .replace(/[^\p{L}\p{N}\s]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function computeTextFingerprint(normalized: string): string {
  let h = 2166136261
  for (let i = 0; i < normalized.length; i += 1) {
    h ^= normalized.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return `nt-${(h >>> 0).toString(16).padStart(8, "0")}-${normalized.length}`
}

type NormalizedReviewPair = {
  fingerprint: string
  logs: IngestionLogItem[]
  checksumsDiffer: boolean
}

function detectNormalizedTextPairs(logs: IngestionLogItem[]): NormalizedReviewPair[] {
  const groups = new Map<string, IngestionLogItem[]>()
  for (const log of logs) {
    const rawText = log.normalizedText || log.extractedText || ""
    if (!rawText.trim()) continue
    const norm = normalizeResumeText(rawText)
    if (norm.length < 20) continue
    const fp = computeTextFingerprint(norm)
    const list = groups.get(fp) ?? []
    list.push(log)
    groups.set(fp, list)
  }
  const pairs: NormalizedReviewPair[] = []
  for (const [fingerprint, items] of groups.entries()) {
    if (items.length < 2) continue
    const checksumSet = new Set(items.map((i) => i.checksum || i.fileName || i.id))
    pairs.push({
      fingerprint,
      logs: items,
      checksumsDiffer: checksumSet.size > 1,
    })
  }
  return pairs
}

// MC-186: Classify cover letters and supporting certificates separately during mixed uploads.
type IngestionDocRole = "resume" | "cover_letter" | "certificate" | "supporting"

const DOC_ROLES_STORAGE_KEY = "mc_ingestion_doc_roles_v1"

const DOC_ROLE_META: Record<
  IngestionDocRole,
  { label: string; shortLabel: string; tone: "green" | "blue" | "purple" | "neutral"; isDefaultResumeEligible: boolean }
> = {
  resume: { label: "Résumé (primary eligible)", shortLabel: "Résumé", tone: "green", isDefaultResumeEligible: true },
  cover_letter: { label: "Cover letter (attached)", shortLabel: "Cover letter", tone: "blue", isDefaultResumeEligible: false },
  certificate: { label: "Certificate (not default résumé)", shortLabel: "Certificate", tone: "purple", isDefaultResumeEligible: false },
  supporting: { label: "Supporting doc (attached)", shortLabel: "Supporting", tone: "neutral", isDefaultResumeEligible: false },
}

function classifyDocumentRole(fileName?: string | null, message?: string | null): IngestionDocRole {
  const combined = `${fileName || ""} ${message || ""}`.toLowerCase()
  if (/\b(cover[-_\s]?letter|motivation[-_\s]?letter|application[-_\s]?letter)\b/.test(combined)) {
    return "cover_letter"
  }
  if (/\b(certificate|certification|cert\b|diploma|degree|transcript|marksheet|license|credential|badge)\b/.test(combined)) {
    return "certificate"
  }
  if (/\b(portfolio|reference[-_\s]?letter|recommendation|work[-_\s]?sample|appendix|id[-_\s]?proof)\b/.test(combined)) {
    return "supporting"
  }
  return "resume"
}

function loadDocRoleOverrides(): Record<string, IngestionDocRole> {
  try {
    const raw = window.localStorage.getItem(DOC_ROLES_STORAGE_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, IngestionDocRole>) : {}
  } catch {
    return {}
  }
}

function saveDocRoleOverrides(overrides: Record<string, IngestionDocRole>) {
  try {
    window.localStorage.setItem(DOC_ROLES_STORAGE_KEY, JSON.stringify(overrides))
  } catch {
    // Ignore storage errors
  }
}

// MC-189: Count unique people and extra versions separately at end of import.
function summarizeImportPeopleAndVersions(logs: IngestionLogItem[]): {
  totalFiles: number
  uniquePeople: number
  extraVersions: number
  fallbackFileCount: number
} {
  const people = new Set<string>()
  let fallbackFileCount = 0
  for (const log of logs) {
    const hints = extractMessageFieldHints(log.message)
    const email = (log.incomingFields?.email || log.confirmedFields?.email || hints.email || "").trim().toLowerCase()
    const name = extractNameHint(log)?.toLowerCase().replace(/\s+/g, " ") || ""
    let personKey = ""
    if (log.candidateId?.trim()) {
      personKey = `cid:${log.candidateId.trim().toLowerCase()}`
    } else if (email) {
      personKey = `email:${email}`
    } else if (name) {
      personKey = `name:${name}`
    } else {
      personKey = `file:${log.id}`
      fallbackFileCount += 1
    }
    people.add(personKey)
  }
  const totalFiles = logs.length
  const uniquePeople = people.size
  return {
    totalFiles,
    uniquePeople,
    extraVersions: Math.max(0, totalFiles - uniquePeople),
    fallbackFileCount,
  }
}

type IndexingState = {
  label: "Searchable" | "Pending indexing" | "Needs retry" | "Not indexed"
  tone: "green" | "amber" | "red" | "neutral"
  needsRetry: boolean
}

function deriveIndexingState(item: { status: string; message?: string | null }): IndexingState {
  const s = (item.status || "").toUpperCase()
  const msg = (item.message || "").toLowerCase()
  const workerFailed =
    s === "FAILED" ||
    s === "ERROR" ||
    /index(?:ing)?\s*(?:failed|error)|worker\s*failed|ocr\s*needed|timeout|retry/.test(msg)

  if (workerFailed) {
    return { label: "Needs retry", tone: "red", needsRetry: true }
  }
  if (s === "PENDING" || s === "PENDING_REVIEW" || s === "QUEUED" || s === "PROCESSING") {
    return { label: "Pending indexing", tone: "amber", needsRetry: false }
  }
  if (s === "DUPLICATE" || s === "SKIPPED") {
    return { label: "Not indexed", tone: "neutral", needsRetry: false }
  }
  return { label: "Searchable", tone: "green", needsRetry: false }
}

type OverwriteFieldPreview = {
  field: string
  currentValue: string | null
  incomingValue: string | null
}

function extractMessageFieldHints(message?: string | null): Record<string, string> {
  const hints: Record<string, string> = {}
  if (!message) return hints
  const phoneMatch = message.match(/\bphone(?:\s*number)?\s*[:=]\s*([+\d()\-\s]{7,20})/i)
  if (phoneMatch) hints.phone = phoneMatch[1].trim()
  const emailMatch = message.match(/\bemail\s*[:=]\s*([^\s,;]+@[^\s,;]+)/i)
  if (emailMatch) hints.email = emailMatch[1].trim()
  const cityMatch = message.match(/\b(?:city|location)\s*[:=]\s*([^,;\n]{2,40})/i)
  if (cityMatch) hints.city = cityMatch[1].trim()
  return hints
}

function computeOverwritePreviews(
  log: IngestionLogItem,
  confirmedProfile: Record<string, string | null> | null,
): OverwriteFieldPreview[] {
  const labels: Record<string, string> = {
    phone: "Phone number",
    email: "Email",
    city: "Location",
    headline: "Headline",
    fullName: "Full name",
  }
  const incoming: Record<string, string | null | undefined> = {
    ...extractMessageFieldHints(log.message),
    ...(log.incomingFields ?? {}),
  }
  const confirmed: Record<string, string | null | undefined> = {
    ...(confirmedProfile ?? {}),
    ...(log.confirmedFields ?? {}),
  }

  const out: OverwriteFieldPreview[] = []
  for (const key of Object.keys(labels)) {
    const nextVal = incoming[key]?.trim() || null
    const curVal = confirmed[key]?.trim() || null
    if (!nextVal) continue
    if (curVal && curVal.toLowerCase() !== nextVal.toLowerCase()) {
      out.push({ field: labels[key], currentValue: curVal, incomingValue: nextVal })
    } else if (!curVal && log.incomingFields && key in log.incomingFields) {
      out.push({ field: labels[key], currentValue: null, incomingValue: nextVal })
    }
  }
  return out
}

type PendingCvItem = {
  id: string
  kind: "log" | "application"
  source?: string
  fileName?: string | null
  candidateId?: string | null
  candidateName?: string | null
  candidateEmail?: string | null
  jobTitle?: string | null
  status: string
  stage?: string | null
  message?: string | null
  ageDays?: number
  createdAt: string
}

type ServerPendingApplication = {
  id: string
  stage?: string | null
  aiDecision?: string | null
  createdAt: string
  job?: { id: string; title?: string | null; department?: string | null } | null
  resume?: { id: string; title?: string | null; fileName?: string | null } | null
  candidate?: {
    id: string
    user?: { id: string; fullName?: string | null; email?: string | null } | null
  } | null
}

type PdfRecoveryQueue = "scanned_pdf" | "encrypted_pdf" | "malformed_pdf"

function classifyPdfRecoveryQueue(log: IngestionLogItem): PdfRecoveryQueue | null {
  const s = (log.status || "").toUpperCase()
  const msg = (log.message || "").toLowerCase()
  const isPdf = (log.fileName || "").toLowerCase().endsWith(".pdf")
  const failed = s === "FAILED" || s === "ERROR"
  if (!failed && !/scanned_pdf|encrypted_pdf|malformed_pdf/.test(msg)) return null
  if (/encrypted_pdf|encrypt|password|decrypt|protected/.test(msg)) return "encrypted_pdf"
  if (/scanned_pdf|ocr|image[- ]?only|no (?:selectable )?text|empty text/.test(msg)) return "scanned_pdf"
  if (/malformed_pdf|corrupt|invalid pdf|malformed|xref|header|syntax/.test(msg)) return "malformed_pdf"
  return failed && isPdf ? "malformed_pdf" : null
}

function getRecoveryQueueMeta(queue: PdfRecoveryQueue): { label: string; tone: "amber" | "purple" | "red" } {
  if (queue === "scanned_pdf") return { label: "Scanned PDF (OCR)", tone: "amber" }
  if (queue === "encrypted_pdf") return { label: "Encrypted PDF", tone: "purple" }
  return { label: "Malformed PDF", tone: "red" }
}

function extractNameHint(log: IngestionLogItem): string | null {
  const fromIncoming = log.incomingFields?.fullName?.trim()
  if (fromIncoming) return fromIncoming
  const fromConfirmed = log.confirmedFields?.fullName?.trim()
  if (fromConfirmed) return fromConfirmed
  if (!log.message) return null
  const nameMatch = log.message.match(/\b(?:candidate\s*)?name\s*[:=]\s*([^,;\n]{2,60})/i)
  return nameMatch ? nameMatch[1].trim() : null
}

function detectIdentityConflicts(logs: IngestionLogItem[]): Set<string> {
  const namesByEmail = new Map<string, Set<string>>()
  const logIdsByEmail = new Map<string, string[]>()
  const conflicts = new Set<string>()

  for (const log of logs) {
    const hints = extractMessageFieldHints(log.message)
    const emailRaw = (log.incomingFields?.email || log.confirmedFields?.email || hints.email || "").trim().toLowerCase()
    const incomingName = log.incomingFields?.fullName?.trim()
    const confirmedName = log.confirmedFields?.fullName?.trim()

    if (incomingName && confirmedName && incomingName.toLowerCase() !== confirmedName.toLowerCase()) {
      conflicts.add(log.id)
    }

    const name = extractNameHint(log)
    if (!emailRaw || !name) continue
    const normName = name.toLowerCase().replace(/\s+/g, " ")
    const nameSet = namesByEmail.get(emailRaw) ?? new Set<string>()
    nameSet.add(normName)
    namesByEmail.set(emailRaw, nameSet)

    const idList = logIdsByEmail.get(emailRaw) ?? []
    idList.push(log.id)
    logIdsByEmail.set(emailRaw, idList)
  }

  for (const [email, names] of namesByEmail.entries()) {
    if (names.size >= 2) {
      for (const id of logIdsByEmail.get(email) ?? []) conflicts.add(id)
    }
  }
  return conflicts
}

function getStatusTone(status: string): "green" | "amber" | "red" | "blue" | "purple" | "neutral" {
  const s = status.toUpperCase()
  if (s === "PROCESSED" || s === "COMPLETED" || s === "CREATED" || s === "UPDATED") return "green"
  if (s === "DUPLICATE" || s === "PENDING" || s === "PENDING_REVIEW") return "amber"
  if (s === "FAILED" || s === "ERROR") return "red"
  if (s === "SKIPPED") return "neutral"
  return "blue"
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? "")
  const str = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw
  if (str.includes(",") || str.includes('"') || str.includes("\n") || str.includes("\r")) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function EmployerIngestionPage() {
  const { token } = useAuth()
  const [activeTab, setActiveTab] = useState<"logs" | "pending">("logs")
  const [logs, setLogs] = useState<IngestionLogItem[]>([])
  const [pendingCvs, setPendingCvs] = useState<PendingCvItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [toast, setToast] = useState("")

  const [statusFilter, setStatusFilter] = useState("ALL")
  const [sourceFilter, setSourceFilter] = useState("ALL")
  const [searchQuery, setSearchQuery] = useState("")
  const [reEvaluatingId, setReEvaluatingId] = useState<string | null>(null)

  // Duplicate resolution modal state
  const [resolveTarget, setResolveTarget] = useState<IngestionLogItem | null>(null)
  const [resolveAction, setResolveAction] = useState<"update" | "skip" | "create-new">("update")
  const [resolving, setResolving] = useState(false)
  const [confirmedCandidateFields, setConfirmedCandidateFields] = useState<Record<string, string | null> | null>(null)
  const [loadingConfirmedFields, setLoadingConfirmedFields] = useState(false)

  // MC-186: Local document role overrides (keeps certificates / cover letters off default résumé)
  const [docRoleOverrides, setDocRoleOverrides] = useState<Record<string, IngestionDocRole>>(() =>
    loadDocRoleOverrides(),
  )

  // MC-184: Optional manual normalized-text comparison tool (when logs lack extractedText)
  const [compareOpen, setCompareOpen] = useState(false)
  const [compareTextA, setCompareTextA] = useState("")
  const [compareTextB, setCompareTextB] = useState("")
  const [compareMetaA, setCompareMetaA] = useState("")
  const [compareMetaB, setCompareMetaB] = useState("")

  // MC-188: Parser revision evaluation state (evaluation-only, never overwrites approved fields).
  const [parserRevisions, setParserRevisions] = useState<Record<string, ParserRevisionEval[]>>(() =>
    loadParserRevisions(),
  )
  const [revisionTarget, setRevisionTarget] = useState<IngestionLogItem | null>(null)
  const [revNameDraft, setRevNameDraft] = useState("v2.4-layout")
  const [revFieldDraft, setRevFieldDraft] = useState("headline")
  const [revApprovedDraft, setRevApprovedDraft] = useState("")
  const [revCandidateDraft, setRevCandidateDraft] = useState("")

  // MC-190: Recurring header/footer exclusion rules (local-only).
  const [exclusions, setExclusions] = useState<HeaderFooterExclusion[]>(() => loadExclusions())
  const [newExclusionPhrase, setNewExclusionPhrase] = useState("")
  const [newExclusionPos, setNewExclusionPos] = useState<"header" | "footer">("footer")
  const [exclusionSampleText, setExclusionSampleText] = useState(
    "Page 1 Header\nSenior Engineer at Acme Corp\nAcme Corp Confidential\n---\nPage 2 Header\nBuilt services for Acme Corp Confidential team\nAcme Corp Confidential",
  )

  const recordParserRevisionEval = () => {
    if (!revisionTarget || !revNameDraft.trim() || !revFieldDraft.trim()) return
    const entry: ParserRevisionEval = {
      id: `rev-${Date.now()}`,
      parserRevision: revNameDraft.trim(),
      fieldName: revFieldDraft.trim(),
      approvedValue: revApprovedDraft.trim() || "(empty)",
      candidateValue: revCandidateDraft.trim() || "(empty)",
      evaluatedAt: new Date().toLocaleString(),
    }
    const existing = parserRevisions[revisionTarget.id] ?? []
    const next = { ...parserRevisions, [revisionTarget.id]: [entry, ...existing] }
    setParserRevisions(next)
    saveParserRevisions(next)
    setRevApprovedDraft("")
    setRevCandidateDraft("")
    setToast(`Recorded parser revision ${entry.parserRevision} diff (evaluation-only; approved fields untouched).`)
  }

  const addExclusionRule = () => {
    const phrase = newExclusionPhrase.trim()
    if (!phrase) return
    const next: HeaderFooterExclusion[] = [
      ...exclusions,
      {
        id: `excl-${Date.now()}`,
        phrase,
        position: newExclusionPos,
        addedAt: new Date().toLocaleString(),
      },
    ]
    setExclusions(next)
    saveExclusions(next)
    setNewExclusionPhrase("")
  }

  const removeExclusionRule = (id: string) => {
    const next = exclusions.filter((r) => r.id !== id)
    setExclusions(next)
    saveExclusions(next)
  }

  const previewCleanedText = useMemo(
    () => stripExcludedHeadersFooters(exclusionSampleText, exclusions),
    [exclusionSampleText, exclusions],
  )

  const setLogDocRole = (logId: string, role: IngestionDocRole) => {
    setDocRoleOverrides((prev) => {
      const next = { ...prev, [logId]: role }
      saveDocRoleOverrides(next)
      return next
    })
  }

  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    if (!resolveTarget?.candidateId) {
      setConfirmedCandidateFields(null)
      setLoadingConfirmedFields(false)
      return
    }
    const controller = new AbortController()
    setLoadingConfirmedFields(true)
    void (async () => {
      try {
        const res = await fetch(`/api/candidates/${encodeURIComponent(resolveTarget.candidateId!)}`, {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        })
        if (!res.ok || controller.signal.aborted) {
          if (!controller.signal.aborted) setConfirmedCandidateFields(null)
          return
        }
        const data = (await res.json()) as {
          candidate?: {
            phone?: string | null
            city?: string | null
            headline?: string | null
            user?: { fullName?: string | null; email?: string | null } | null
          }
          phone?: string | null
          city?: string | null
          headline?: string | null
          user?: { fullName?: string | null; email?: string | null } | null
        }
        const c = data.candidate ?? data
        if (!controller.signal.aborted) {
          setConfirmedCandidateFields({
            phone: c.phone ?? null,
            email: c.user?.email ?? null,
            city: c.city ?? null,
            headline: c.headline ?? null,
            fullName: c.user?.fullName ?? null,
          })
        }
      } catch {
        if (!controller.signal.aborted) setConfirmedCandidateFields(null)
      } finally {
        if (!controller.signal.aborted) setLoadingConfirmedFields(false)
      }
    })()
    return () => controller.abort()
  }, [resolveTarget, token])

  const overwritePreviews = useMemo(
    () => (resolveTarget ? computeOverwritePreviews(resolveTarget, confirmedCandidateFields) : []),
    [resolveTarget, confirmedCandidateFields],
  )

  const fetchData = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const { signal } = controller

    setLoading(true)
    setError("")
    try {
      const params = new URLSearchParams()
      if (statusFilter !== "ALL") params.set("status", statusFilter)
      if (sourceFilter !== "ALL") params.set("source", sourceFilter)
      const qs = params.toString() ? `?${params.toString()}` : ""

      const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
      const [logsRes, pendingRes] = await Promise.all([
        fetch(`/api/ingestion/logs${qs}`, {
          credentials: "include",
          headers: authHeaders,
          signal,
        }),
        fetch("/api/ingestion/pending-cvs", {
          credentials: "include",
          headers: authHeaders,
          signal,
        }),
      ])

      if (signal.aborted) return

      if (!logsRes.ok) {
        const body = (await logsRes.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error || `Failed to load ingestion logs (HTTP ${logsRes.status})`)
      }

      const logsJson = (await logsRes.json()) as { logs?: IngestionLogItem[] } | IngestionLogItem[]
      const parsedLogs = Array.isArray(logsJson) ? logsJson : (logsJson.logs ?? [])
      setLogs(parsedLogs)

      if (pendingRes.ok) {
        const pendingJson = (await pendingRes.json()) as
          | {
              pendingLogs?: IngestionLogItem[]
              pendingApplications?: ServerPendingApplication[]
              pendingCvs?: PendingCvItem[]
              items?: PendingCvItem[]
            }
          | PendingCvItem[]

        if (Array.isArray(pendingJson)) {
          setPendingCvs(
            pendingJson.map((item) => ({
              ...item,
              kind: item.kind ?? "log",
            })),
          )
        } else if (pendingJson.pendingLogs || pendingJson.pendingApplications) {
          const now = Date.now()
          const ageFrom = (iso: string) =>
            Math.max(0, Math.floor((now - new Date(iso).getTime()) / (24 * 60 * 60 * 1000)))

          const normalizedLogs: PendingCvItem[] = (pendingJson.pendingLogs ?? []).map((log) => ({
            id: `log:${log.id}`,
            kind: "log",
            source: log.source,
            fileName: log.fileName,
            candidateId: log.candidateId,
            status: log.status,
            message: log.message,
            ageDays: ageFrom(log.createdAt),
            createdAt: log.createdAt,
          }))

          const normalizedApps: PendingCvItem[] = (pendingJson.pendingApplications ?? []).map((app) => ({
            id: `app:${app.id}`,
            kind: "application",
            source: "APPLICATION",
            fileName: app.resume?.fileName || app.resume?.title || null,
            candidateId: app.candidate?.id || null,
            candidateName: app.candidate?.user?.fullName || null,
            candidateEmail: app.candidate?.user?.email || null,
            jobTitle: app.job?.title || null,
            status: app.aiDecision || app.stage || "PENDING",
            stage: app.stage || null,
            message: app.aiDecision ? `AI Decision: ${app.aiDecision}` : null,
            ageDays: ageFrom(app.createdAt),
            createdAt: app.createdAt,
          }))

          const merged = [...normalizedLogs, ...normalizedApps].sort(
            (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
          )
          setPendingCvs(merged)
        } else {
          const legacy = pendingJson.pendingCvs ?? pendingJson.items ?? []
          setPendingCvs(legacy.map((item) => ({ ...item, kind: item.kind ?? "log" })))
        }
      } else {
        const body = (await pendingRes.json().catch(() => ({}))) as { error?: string }
        setError(body.error || `Failed to load pending CVs (HTTP ${pendingRes.status})`)
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return
      if (signal.aborted) return
      setError(err instanceof Error ? err.message : "Failed to load ingestion telemetry.")
    } finally {
      if (!signal.aborted) {
        setLoading(false)
      }
    }
  }, [token, statusFilter, sourceFilter])

  useEffect(() => {
    void fetchData()
    return () => {
      abortRef.current?.abort()
    }
  }, [fetchData])

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return logs.filter((log) => {
      if (statusFilter !== "ALL" && log.status.toUpperCase() !== statusFilter) return false
      if (sourceFilter !== "ALL" && log.source.toUpperCase() !== sourceFilter) return false
      if (!q) return true
      return (
        (log.fileName || "").toLowerCase().includes(q) ||
        (log.message || "").toLowerCase().includes(q) ||
        (log.source || "").toLowerCase().includes(q) ||
        (log.candidateId || "").toLowerCase().includes(q)
      )
    })
  }, [logs, statusFilter, sourceFilter, searchQuery])

  const filteredPending = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return pendingCvs
    return pendingCvs.filter(
      (item) =>
        (item.fileName || "").toLowerCase().includes(q) ||
        (item.candidateName || "").toLowerCase().includes(q) ||
        (item.candidateEmail || "").toLowerCase().includes(q) ||
        (item.jobTitle || "").toLowerCase().includes(q) ||
        (item.message || "").toLowerCase().includes(q),
    )
  }, [pendingCvs, searchQuery])

  const identityConflictIds = useMemo(() => detectIdentityConflicts(logs), [logs])
  const normalizedReviewPairs = useMemo(() => detectNormalizedTextPairs(logs), [logs])
  const importSummary = useMemo(() => summarizeImportPeopleAndVersions(logs), [logs])

  const docRoleCounts = useMemo(() => {
    let coverLetters = 0
    let certificates = 0
    let supporting = 0
    for (const log of logs) {
      const role = docRoleOverrides[log.id] ?? classifyDocumentRole(log.fileName, log.message)
      if (role === "cover_letter") coverLetters += 1
      else if (role === "certificate") certificates += 1
      else if (role === "supporting") supporting += 1
    }
    return { coverLetters, certificates, supporting }
  }, [logs, docRoleOverrides])

  const manualCompareResult = useMemo(() => {
    const a = compareTextA.trim()
    const b = compareTextB.trim()
    if (!a || !b) return null
    const normA = normalizeResumeText(a)
    const normB = normalizeResumeText(b)
    const fpA = computeTextFingerprint(normA)
    const fpB = computeTextFingerprint(normB)
    const metaDiffers = Boolean(compareMetaA.trim() && compareMetaB.trim() && compareMetaA.trim() !== compareMetaB.trim())
    return {
      isMatch: normA.length > 0 && fpA === fpB,
      fpA,
      fpB,
      metaDiffers,
    }
  }, [compareTextA, compareTextB, compareMetaA, compareMetaB])

  const stats = useMemo(() => {
    const total = logs.length
    const processed = logs.filter((l) => ["PROCESSED", "COMPLETED", "CREATED", "UPDATED"].includes(l.status.toUpperCase())).length
    const duplicates = logs.filter((l) => l.status.toUpperCase() === "DUPLICATE").length
    const failed = logs.filter((l) => ["FAILED", "ERROR"].includes(l.status.toUpperCase())).length
    const searchable = logs.filter((l) => deriveIndexingState(l).label === "Searchable").length
    const pendingIndexing = logs.filter((l) => deriveIndexingState(l).label === "Pending indexing").length
    const needsRetry = logs.filter((l) => deriveIndexingState(l).needsRetry).length
    const scannedPdf = logs.filter((l) => classifyPdfRecoveryQueue(l) === "scanned_pdf").length
    const encryptedPdf = logs.filter((l) => classifyPdfRecoveryQueue(l) === "encrypted_pdf").length
    const malformedPdf = logs.filter((l) => classifyPdfRecoveryQueue(l) === "malformed_pdf").length
    return {
      total,
      processed,
      duplicates,
      failed,
      pending: pendingCvs.length,
      searchable,
      pendingIndexing,
      needsRetry,
      scannedPdf,
      encryptedPdf,
      malformedPdf,
      identityConflicts: identityConflictIds.size,
    }
  }, [logs, pendingCvs, identityConflictIds])

  const uniqueSources = useMemo(() => {
    const set = new Set<string>(["IMAP", "PUBLIC_PORTAL", "UPLOAD", "OUTLOOK", "GMAIL"])
    logs.forEach((l) => {
      if (l.source) set.add(l.source.toUpperCase())
    })
    return Array.from(set)
  }, [logs])

  async function handleReEvaluate(logId: string) {
    setReEvaluatingId(logId)
    try {
      const res = await fetchWithTimeout(`/api/ingestion/logs/${encodeURIComponent(logId)}/re-evaluate`, {
        method: "POST",
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
      if (!res.ok) {
        setToast(body.error || `Re-evaluation failed (HTTP ${res.status})`)
        return
      }
      setToast(body.message || "Ingestion entry re-evaluated.")
      await fetchData()
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Network error during re-evaluation.")
    } finally {
      setReEvaluatingId(null)
    }
  }

  async function handleResolveDuplicate() {
    if (!resolveTarget) return
    setResolving(true)
    try {
      const res = await fetchWithTimeout("/api/ingestion/resolve-duplicate", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          logId: resolveTarget.id,
          action: resolveAction,
        }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
      if (!res.ok) {
        setToast(body.error || `Failed to resolve duplicate (HTTP ${res.status})`)
        return
      }
      setToast(body.message || `Duplicate resolved (${resolveAction}).`)
      setResolveTarget(null)
      await fetchData()
    } catch (err) {
      setToast(err instanceof Error ? err.message : "Network error while resolving duplicate.")
    } finally {
      setResolving(false)
    }
  }

  function handleExportCsv() {
    const isPending = activeTab === "pending"
    const headers = isPending
      ? ["ID", "Source", "File Name", "Candidate", "Email", "Job Title", "Status", "Message", "Created At"]
      : ["ID", "Source", "File Name", "Candidate ID", "Status", "Message", "Created At"]

    const rows = isPending
      ? filteredPending.map((item) => [
          item.id,
          item.source || "",
          item.fileName || "",
          item.candidateName || "",
          item.candidateEmail || "",
          item.jobTitle || "",
          item.status,
          item.message || "",
          item.createdAt,
        ])
      : filteredLogs.map((log) => [
          log.id,
          log.source,
          log.fileName || "",
          log.candidateId || "",
          log.status,
          log.message || "",
          log.createdAt,
        ])

    const csv = [headers, ...rows].map((row) => row.map(escapeCsvCell).join(",")).join("\n")
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `makerscorner-${isPending ? "pending-cvs" : "ingestion-logs"}-${new Date().toISOString().slice(0, 10)}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setToast(`Exported ${rows.length} rows to CSV.`)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Resume Ingestion &amp; Pending CVs</h1>
          <p className="text-sm text-slate-600 mt-1">
            Real-time tracker for IMAP, public portal, and bulk CV ingestion with duplicate resolution and re-evaluation.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => setCompareOpen(true)}>
            <GitMerge className="w-4 h-4 mr-1.5" />
            Compare PDF Text
          </Button>
          <Button variant="secondary" onClick={handleExportCsv}>
            <Download className="w-4 h-4 mr-1.5" />
            Export CSV
          </Button>
          <Button onClick={() => void fetchData()} disabled={loading}>
            <RefreshCw className={`w-4 h-4 mr-1.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </Button>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Card className="p-4">
          <div className="text-xs font-semibold text-slate-500">Total Logs</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">{stats.total}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-semibold text-emerald-600">Processed</div>
          <div className="text-2xl font-extrabold text-emerald-700 mt-1">{stats.processed}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-semibold text-amber-600">Duplicates</div>
          <div className="text-2xl font-extrabold text-amber-700 mt-1">{stats.duplicates}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-semibold text-rose-600">Failed</div>
          <div className="text-2xl font-extrabold text-rose-700 mt-1">{stats.failed}</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-semibold text-blue-600">Pending CVs</div>
          <div className="text-2xl font-extrabold text-blue-700 mt-1">{stats.pending}</div>
        </Card>
      </div>

      {/* MC-189: Import summary reporting unique people vs additional versions separately */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-700">
        <span className="font-semibold text-slate-800">Import summary:</span>
        <Badge tone="neutral">{importSummary.totalFiles} files</Badge>
        <Badge tone="blue">{importSummary.uniquePeople} unique profiles</Badge>
        <Badge tone={importSummary.extraVersions > 0 ? "amber" : "neutral"}>
          {importSummary.extraVersions} extra versions
        </Badge>
        {importSummary.fallbackFileCount > 0 && (
          <span className="text-[11px] text-slate-500">
            ({importSummary.fallbackFileCount} without candidate ID/email/name counted individually)
          </span>
        )}
        {(docRoleCounts.coverLetters > 0 || docRoleCounts.certificates > 0 || docRoleCounts.supporting > 0) && (
          <>
            <span className="font-semibold text-slate-800 ml-2">Non-résumé attachments:</span>
            {docRoleCounts.coverLetters > 0 && (
              <Badge tone="blue">{docRoleCounts.coverLetters} cover letters</Badge>
            )}
            {docRoleCounts.certificates > 0 && (
              <Badge tone="purple">{docRoleCounts.certificates} certificates</Badge>
            )}
            {docRoleCounts.supporting > 0 && (
              <Badge tone="neutral">{docRoleCounts.supporting} supporting</Badge>
            )}
          </>
        )}
      </div>

      {/* MC-184: Normalized-text duplicate review pairs detected across logs */}
      {normalizedReviewPairs.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs text-amber-900 space-y-1.5">
          <strong>
            {normalizedReviewPairs.length} normalized-text duplicate review pair(s) detected:
          </strong>
          {normalizedReviewPairs.map((pair) => (
            <div key={pair.fingerprint} className="flex flex-wrap items-center gap-2">
              <Badge tone="amber">{pair.fingerprint}</Badge>
              <span>
                {pair.logs.map((l) => l.fileName || l.id).join(" ↔ ")}
              </span>
              {pair.checksumsDiffer && (
                <Badge tone="red">Different checksums / metadata</Badge>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <span className="font-semibold text-slate-700">Index status:</span>
        <Badge tone="green">{stats.searchable} searchable</Badge>
        <Badge tone="amber">{stats.pendingIndexing} pending indexing</Badge>
        <Badge tone={stats.needsRetry > 0 ? "red" : "neutral"}>{stats.needsRetry} needs retry</Badge>
        {(stats.scannedPdf > 0 || stats.encryptedPdf > 0 || stats.malformedPdf > 0) && (
          <>
            <span className="font-semibold text-slate-700 ml-2">PDF recovery queues:</span>
            {stats.scannedPdf > 0 && <Badge tone="amber">{stats.scannedPdf} scanned_pdf</Badge>}
            {stats.encryptedPdf > 0 && <Badge tone="purple">{stats.encryptedPdf} encrypted_pdf</Badge>}
            {stats.malformedPdf > 0 && <Badge tone="red">{stats.malformedPdf} malformed_pdf</Badge>}
          </>
        )}
        {stats.identityConflicts > 0 && (
          <Badge tone="red">
            <AlertTriangle className="w-3 h-3 mr-1" />
            {stats.identityConflicts} quarantined · identity conflict
          </Badge>
        )}
      </div>

      {/* Tabs & Filters */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Button
              variant={activeTab === "logs" ? "primary" : "secondary"}
              onClick={() => setActiveTab("logs")}
            >
              <FileSpreadsheet className="w-4 h-4 mr-1.5" />
              Ingestion Logs ({filteredLogs.length})
            </Button>
            <Button
              variant={activeTab === "pending" ? "primary" : "secondary"}
              onClick={() => setActiveTab("pending")}
            >
              <Clock className="w-4 h-4 mr-1.5" />
              Pending CVs ({filteredPending.length})
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search file, candidate, message..."
                className="pl-8 w-56"
              />
            </div>
            {activeTab === "logs" && (
              <>
                <Select
                  aria-label="Filter ingestion logs by status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="w-40"
                >
                  <option value="ALL">All Statuses</option>
                  <option value="PROCESSED">Processed</option>
                  <option value="DUPLICATE">Duplicate</option>
                  <option value="PENDING">Pending</option>
                  <option value="FAILED">Failed</option>
                  <option value="SKIPPED">Skipped</option>
                </Select>
                <Select
                  aria-label="Filter ingestion logs by source"
                  value={sourceFilter}
                  onChange={(e) => setSourceFilter(e.target.value)}
                  className="w-40"
                >
                  <option value="ALL">All Sources</option>
                  {uniqueSources.map((src) => (
                    <option key={src} value={src}>
                      {src}
                    </option>
                  ))}
                </Select>
              </>
            )}
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {activeTab === "logs" ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 uppercase">
                  <th className="py-2.5 pr-3">Source</th>
                  <th className="py-2.5 pr-3">File / Reference</th>
                  <th className="py-2.5 pr-3">Doc Role</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5 pr-3">Indexing</th>
                  <th className="py-2.5 pr-3">Details</th>
                  <th className="py-2.5 pr-3">Timestamp</th>
                  <th className="py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      Loading ingestion logs...
                    </td>
                  </tr>
                ) : filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-500">
                      No ingestion logs match your filters.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.map((log) => {
                    const indexing = deriveIndexingState(log)
                    const recoveryQueue = classifyPdfRecoveryQueue(log)
                    const isIdentityConflict = identityConflictIds.has(log.id)
                    return (
                      <tr key={log.id} className={`hover:bg-slate-50/70 ${isIdentityConflict ? "bg-rose-50/40" : ""}`}>
                        <td className="py-3 pr-3 font-semibold text-slate-800">{log.source}</td>
                        <td className="py-3 pr-3 text-slate-700">
                          <div className="font-medium">{log.fileName || "—"}</div>
                          {(log.status.toUpperCase() === "FAILED" || log.status.toUpperCase() === "ERROR") && (
                            <div className="text-[11px] font-mono text-rose-700 mt-0.5">
                              Path: {extractArchivePath(log) || "archive/folder path not reported by server"}
                            </div>
                          )}
                          {log.candidateId && (
                            <div className="text-[11px] text-slate-400">Candidate: {log.candidateId}</div>
                          )}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          {(() => {
                            const role =
                              docRoleOverrides[log.id] ?? classifyDocumentRole(log.fileName, log.message)
                            const meta = DOC_ROLE_META[role]
                            return (
                              <div className="space-y-1">
                                <Badge tone={meta.tone}>{meta.shortLabel}</Badge>
                                <select
                                  aria-label={`Document role for ${log.fileName || log.id}`}
                                  className="block rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] text-slate-600"
                                  value={role}
                                  onChange={(e) => setLogDocRole(log.id, e.target.value as IngestionDocRole)}
                                >
                                  <option value="resume">Résumé (default eligible)</option>
                                  <option value="cover_letter">Cover letter (attached)</option>
                                  <option value="certificate">Certificate (not default)</option>
                                  <option value="supporting">Supporting doc (attached)</option>
                                </select>
                              </div>
                            )
                          })()}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="flex flex-col items-start gap-1">
                            <Badge tone={getStatusTone(log.status)}>{log.status}</Badge>
                            {recoveryQueue && (
                              <Badge tone={getRecoveryQueueMeta(recoveryQueue).tone}>
                                {getRecoveryQueueMeta(recoveryQueue).label}
                              </Badge>
                            )}
                            {isIdentityConflict && (
                              <Badge tone="red">
                                <AlertTriangle className="w-3 h-3 mr-1" />
                                Quarantined · Identity conflict
                              </Badge>
                            )}
                          </div>
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <Badge tone={indexing.tone}>{indexing.label}</Badge>
                        </td>
                        <td className="py-3 pr-3 text-slate-600 max-w-xs truncate" title={log.message || ""}>
                          {log.message || "—"}
                        </td>
                        <td className="py-3 pr-3 text-slate-500 whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString()}
                        </td>
                        <td className="py-3 text-right whitespace-nowrap space-x-2">
                          {log.status.toUpperCase() === "DUPLICATE" && (
                            <Button
                              variant="secondary"
                              onClick={() => {
                                setResolveTarget(log)
                                setResolveAction("update")
                              }}
                            >
                              <GitMerge className="w-3.5 h-3.5 mr-1" />
                              Resolve
                            </Button>
                          )}
                          <Button
                            variant={indexing.needsRetry ? "secondary" : "ghost"}
                            disabled={reEvaluatingId === log.id}
                            onClick={() => void handleReEvaluate(log.id)}
                          >
                            <RotateCw
                              className={`w-3.5 h-3.5 mr-1 ${reEvaluatingId === log.id ? "animate-spin" : ""}`}
                            />
                            {indexing.needsRetry ? "Retry indexing" : "Re-evaluate"}
                          </Button>
                          <Button
                            variant="ghost"
                            onClick={() => setRevisionTarget(log)}
                          >
                            Parser diff{(parserRevisions[log.id]?.length ?? 0) > 0 ? ` (${parserRevisions[log.id].length})` : ""}
                          </Button>
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 uppercase">
                  <th className="py-2.5 pr-3">Candidate / File</th>
                  <th className="py-2.5 pr-3">Source / Role</th>
                  <th className="py-2.5 pr-3">Status</th>
                  <th className="py-2.5 pr-3">Notes</th>
                  <th className="py-2.5 pr-3">Received</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading && filteredPending.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      Loading pending CVs...
                    </td>
                  </tr>
                ) : filteredPending.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      No pending CVs requiring review.
                    </td>
                  </tr>
                ) : (
                  filteredPending.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-3">
                        <div className="font-semibold text-slate-800">
                          {item.candidateName || item.fileName || "Unnamed CV"}
                        </div>
                        {item.candidateEmail && (
                          <div className="text-[11px] text-slate-500">{item.candidateEmail}</div>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-slate-700">
                        <div>{item.source || "INGESTION"}</div>
                        {item.jobTitle && <div className="text-[11px] text-slate-500">{item.jobTitle}</div>}
                      </td>
                      <td className="py-3 pr-3">
                        <Badge tone={getStatusTone(item.status || item.stage || "PENDING")}>
                          {item.status || item.stage || "PENDING"}
                        </Badge>
                      </td>
                      <td className="py-3 pr-3 text-slate-600 max-w-xs truncate">
                        {item.message || (typeof item.ageDays === "number" ? `${item.ageDays}d pending` : "—")}
                      </td>
                      <td className="py-3 pr-3 text-slate-500 whitespace-nowrap">
                        {new Date(item.createdAt).toLocaleString()}
                      </td>
                      <td className="py-3 text-right whitespace-nowrap">
                        {item.kind === "log" ? (
                          <Button
                            variant="ghost"
                            disabled={reEvaluatingId === item.id.replace(/^log:/, "")}
                            onClick={() => void handleReEvaluate(item.id.replace(/^log:/, ""))}
                          >
                            <RotateCw
                              className={`w-3.5 h-3.5 mr-1 ${reEvaluatingId === item.id.replace(/^log:/, "") ? "animate-spin" : ""}`}
                            />
                            Re-evaluate
                          </Button>
                        ) : (
                          <span className="text-[11px] text-slate-400">Application</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* MC-190: Recurring Page Header & Footer Exclusions */}
      <Card className="p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong className="text-sm text-slate-900">Recurring Header / Footer Exclusion Rules</strong>
            <p className="text-slate-500 mt-0.5">
              Exclude repeated header or footer lines from extraction while keeping identical phrases inside work history. Stored locally in this browser.
            </p>
          </div>
          <Badge tone="neutral">{exclusions.length} active rule(s)</Badge>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex-1 min-w-[200px]">
            Phrase to exclude
            <Input
              className="mt-0.5 text-xs"
              placeholder="e.g. Acme Corp Confidential"
              value={newExclusionPhrase}
              onChange={(e) => setNewExclusionPhrase(e.target.value)}
            />
          </label>
          <label className="w-32">
            Position
            <select
              aria-label="Exclusion line position"
              className="input w-full mt-0.5 text-xs"
              value={newExclusionPos}
              onChange={(e) => setNewExclusionPos(e.target.value as "header" | "footer")}
            >
              <option value="header">Header (top line)</option>
              <option value="footer">Footer (bottom line)</option>
            </select>
          </label>
          <Button variant="secondary" disabled={!newExclusionPhrase.trim()} onClick={addExclusionRule}>
            Add exclusion
          </Button>
        </div>
        {exclusions.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {exclusions.map((rule) => (
              <span
                key={rule.id}
                className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px]"
              >
                <strong>[{rule.position}]</strong> {rule.phrase}
                <button
                  type="button"
                  aria-label={`Remove ${rule.phrase}`}
                  className="text-slate-400 hover:text-rose-600 cursor-pointer"
                  onClick={() => removeExclusionRule(rule.id)}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <label className="block space-y-1">
            <span className="font-semibold text-slate-700">Sample multi-page text (separate pages with ---)</span>
            <textarea
              className="input min-h-[100px] py-2 w-full font-mono text-[11px]"
              value={exclusionSampleText}
              onChange={(e) => setExclusionSampleText(e.target.value)}
            />
          </label>
          <label className="block space-y-1">
            <span className="font-semibold text-slate-700">Preview after header/footer exclusion</span>
            <pre className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 min-h-[100px] whitespace-pre-wrap font-mono text-[11px] text-slate-800">
              {previewCleanedText}
            </pre>
          </label>
        </div>
      </Card>

      {/* MC-188: Parser Revision Evaluation Modal (non-destructive) */}
      <Modal
        open={Boolean(revisionTarget)}
        onClose={() => setRevisionTarget(null)}
        title={revisionTarget ? `Parser Revision Diff · ${revisionTarget.fileName || revisionTarget.id}` : "Parser Revision Diff"}
      >
        {revisionTarget && (
          <div className="space-y-3 text-xs text-slate-700">
            <p className="text-slate-600">
              Evaluate a new parser revision on this sample file without overwriting approved candidate fields. Saved locally in this browser.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label>
                Parser revision
                <Input value={revNameDraft} onChange={(e) => setRevNameDraft(e.target.value)} />
              </label>
              <label>
                Field name
                <Input value={revFieldDraft} onChange={(e) => setRevFieldDraft(e.target.value)} />
              </label>
              <label>
                Approved value (unchanged)
                <Input
                  placeholder="Current approved value"
                  value={revApprovedDraft}
                  onChange={(e) => setRevApprovedDraft(e.target.value)}
                />
              </label>
              <label>
                New parser output
                <Input
                  placeholder="Value extracted by new parser"
                  value={revCandidateDraft}
                  onChange={(e) => setRevCandidateDraft(e.target.value)}
                />
              </label>
            </div>
            <Button variant="secondary" onClick={recordParserRevisionEval}>
              Record evaluation diff
            </Button>
            {(parserRevisions[revisionTarget.id]?.length ?? 0) > 0 && (
              <div className="space-y-1.5 pt-2 border-t border-slate-200">
                <strong className="text-slate-800 block">Recorded evaluations (evaluation-only)</strong>
                {parserRevisions[revisionTarget.id].map((ev) => (
                  <div key={ev.id} className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                    <div className="flex items-center justify-between">
                      <Badge tone="blue">{ev.parserRevision}</Badge>
                      <span className="text-[11px] text-slate-500">{ev.evaluatedAt}</span>
                    </div>
                    <div className="mt-1">
                      <strong>{ev.fieldName}:</strong>{" "}
                      <span className="text-emerald-800">Approved &ldquo;{ev.approvedValue}&rdquo;</span> vs{" "}
                      <span className="text-amber-800">Candidate &ldquo;{ev.candidateValue}&rdquo;</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </Modal>

      {/* Duplicate Resolution Modal */}
      {resolveTarget && (
        <Modal
          open={Boolean(resolveTarget)}
          onClose={() => setResolveTarget(null)}
          title="Resolve Duplicate Candidate"
          footer={
            <>
              <Button variant="secondary" onClick={() => setResolveTarget(null)}>
                Cancel
              </Button>
              <Button onClick={() => void handleResolveDuplicate()} disabled={resolving}>
                {resolving ? "Applying..." : "Confirm Resolution"}
              </Button>
            </>
          }
        >
          <div className="space-y-4 text-xs text-slate-700">
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
              <div className="font-bold text-amber-900">
                {resolveTarget.fileName || "Duplicate Ingestion Entry"}
              </div>
              <div className="text-amber-800 mt-1">
                {resolveTarget.message || "A matching candidate profile already exists in your organization."}
              </div>
            </div>

            <label className="block font-bold text-slate-800">
              Resolution Action
              <Select
                value={resolveAction}
                onChange={(e) => setResolveAction(e.target.value as "update" | "skip" | "create-new")}
                className="mt-1"
              >
                <option value="update">Update existing candidate profile with newer CV</option>
                <option value="skip">Skip &amp; mark duplicate as resolved</option>
                <option value="create-new">Create a separate candidate record anyway</option>
              </Select>
            </label>

            {resolveAction === "update" && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-800">Confirmed-field overwrite preview</span>
                  {overwritePreviews.length > 0 ? (
                    <Badge tone="amber">{overwritePreviews.length} field(s) changed</Badge>
                  ) : (
                    <Badge tone="neutral">No field diff</Badge>
                  )}
                </div>
                {loadingConfirmedFields ? (
                  <p className="text-[11px] text-slate-500">Checking candidate&apos;s confirmed fields...</p>
                ) : overwritePreviews.length > 0 ? (
                  <div className="space-y-1.5">
                    {overwritePreviews.map((diff) => (
                      <div
                        key={diff.field}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-amber-200 px-2.5 py-1.5"
                      >
                        <span className="font-semibold text-slate-800">{diff.field}</span>
                        <span className="text-[11px] text-slate-600">
                          <span className="line-through text-slate-400 mr-1.5">
                            {diff.currentValue || "Empty"}
                          </span>
                          → <strong className="text-amber-800">{diff.incomingValue}</strong>
                        </span>
                      </div>
                    ))}
                    <p className="text-[11px] text-amber-800">
                      Approving this update will overwrite the candidate-confirmed field(s) shown above.
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-600">
                    {confirmedCandidateFields
                      ? "No incoming field-level changes were attached to this ingestion log. Updating will apply the newer CV record without previewable field diffs."
                      : "Confirmed candidate profile could not be loaded for field-level comparison."}
                  </p>
                )}
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* MC-184: Normalized PDF text comparison modal */}
      <Modal
        open={compareOpen}
        onClose={() => setCompareOpen(false)}
        title="Compare Normalized Résumé Text"
      >
        <div className="space-y-3 text-xs text-slate-700">
          <p className="text-slate-600">
            Paste extracted text from two PDF uploads to check whether they are equivalent after stripping metadata, punctuation, and whitespace noise — even when their file checksums differ.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="block space-y-1">
              <span className="font-semibold">Document A Checksum / Metadata (optional)</span>
              <Input
                placeholder="e.g. sha256:aaa..."
                value={compareMetaA}
                onChange={(e) => setCompareMetaA(e.target.value)}
              />
              <textarea
                className="input min-h-[120px] py-2 w-full"
                placeholder="Paste extracted text of document A..."
                value={compareTextA}
                onChange={(e) => setCompareTextA(e.target.value)}
              />
            </label>
            <label className="block space-y-1">
              <span className="font-semibold">Document B Checksum / Metadata (optional)</span>
              <Input
                placeholder="e.g. sha256:bbb..."
                value={compareMetaB}
                onChange={(e) => setCompareMetaB(e.target.value)}
              />
              <textarea
                className="input min-h-[120px] py-2 w-full"
                placeholder="Paste extracted text of document B..."
                value={compareTextB}
                onChange={(e) => setCompareTextB(e.target.value)}
              />
            </label>
          </div>
          {manualCompareResult && (
            <div
              className={`rounded-xl border p-3 ${
                manualCompareResult.isMatch
                  ? "border-amber-200 bg-amber-50 text-amber-900"
                  : "border-emerald-200 bg-emerald-50 text-emerald-900"
              }`}
            >
              <div className="flex flex-wrap items-center gap-2">
                <strong>
                  {manualCompareResult.isMatch
                    ? "Equivalent content — enter review pair"
                    : "Distinct documents"}
                </strong>
                {manualCompareResult.isMatch && manualCompareResult.metaDiffers && (
                  <Badge tone="red">Checksums differ</Badge>
                )}
              </div>
              <div className="font-mono text-[11px] mt-1">
                A: {manualCompareResult.fpA} · B: {manualCompareResult.fpB}
              </div>
            </div>
          )}
        </div>
      </Modal>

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

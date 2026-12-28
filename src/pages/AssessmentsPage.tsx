import { useEffect, useRef, useState } from "react"
import { ClipboardCheck, ExternalLink, Eye, Plus, Send, Trash2, UserPlus } from "lucide-react"
import { Badge, Button, Card, EmptyState, Input, Modal } from "../components/ui"
import { useAuth } from "../context/AuthContext"
import { apiClient } from "../lib/apiClient"

type McqQuestion = {
  id?: string
  prompt: string
  options?: string[]
  correctIndex?: number
}

type AssessmentSubmission = {
  id: string
  status: string
  score: number | null
  sharedResult?: boolean
  reviewerNote?: string | null
  submissionUrl?: string | null
  dueAt?: string | null
  submittedAt: string | null
  revisionHash?: string | null
  startedAt?: string | null
  assessment: {
    id: string
    title: string
    type: string
    durationMins: number
    passingScore: number
    instructions: string
    questionsJson?: McqQuestion[]
    organization?: { name: string }
  }
  application?: { id?: string; stage?: string; job?: { title: string } }
  candidate?: { user?: { fullName: string; email: string } }
}

type AssessmentItem = {
  id: string
  title: string
  type: string
  durationMins: number
  passingScore: number
  instructions: string
  questionsJson?: McqQuestion[]
  submissions: AssessmentSubmission[]
}

type AssignableApplication = {
  id: string
  stage: string
  job?: { title: string }
  candidate?: { user?: { fullName: string; email: string } }
}

type AnswerReceiptStatus = "saved" | "pending" | "failed"

type AnswerReceipt = {
  status: AnswerReceiptStatus
  updatedAt: string
}

type StoredAssessmentDraft = {
  answers: Record<number, number>
  receipts: Record<number, AnswerReceipt>
}

// MC-083: Clear distinction between skipped questions and technical interruptions.
type ReviewFlagReason = "skipped" | "technical_interruption"

type QuestionReviewFlag = {
  reason: ReviewFlagReason
  note?: string
  lastAnswerIndex?: number
  updatedAt: string
}

const getDraftKey = (submissionId: string) => `mc_assessment_draft_${submissionId}`
const getReviewFlagsKey = (submissionId: string) => `mc_assessment_review_flags_${submissionId}`
const getRubricMarksKey = (submissionId: string) => `mc_assessment_rubric_marks_${submissionId}`

// MC-086: Approved single-attempt time extension (local)
type TimeExtensionRecord = {
  extraMinutes: number
  reason: string
  approvedBy: string
  grantedAt: string
}

// MC-088: Blueprint metadata for randomized equivalent forms (local)
type QuestionLevel = "Easy" | "Medium" | "Hard"
type QuestionBlueprintMeta = {
  competency: string
  level: QuestionLevel
}
type GeneratedBlueprintForm = {
  generatedAt: string
  questionIndices: number[]
  summary: string
}

// MC-090: Consent-based assessment reuse share (local)
type ReuseShareRecord = {
  submissionId: string
  assessmentId: string
  revisionHash: string | null
  targetJob: string
  sharedAt: string
}

const TIME_EXTENSIONS_KEY = "mc_assessment_extensions_v1"
const BLUEPRINTS_KEY = "mc_assessment_blueprints_v1"
const REUSE_SHARES_KEY = "mc_assessment_reuse_shares_v1"
const REUSE_VALIDITY_DAYS = 90

function loadSimpleMap<T>(key: string): Record<string, T> {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<string, T>) : {}
  } catch {
    return {}
  }
}

function saveSimpleMap<T>(key: string, map: Record<string, T>) {
  try {
    window.localStorage.setItem(key, JSON.stringify(map))
  } catch {
    // Ignore storage errors
  }
}

function loadReviewFlags(submissionId: string): Record<number, QuestionReviewFlag> {
  try {
    const raw = window.localStorage.getItem(getReviewFlagsKey(submissionId))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<number, QuestionReviewFlag>) : {}
  } catch {
    return {}
  }
}

function saveReviewFlags(submissionId: string, flags: Record<number, QuestionReviewFlag>) {
  try {
    window.localStorage.setItem(getReviewFlagsKey(submissionId), JSON.stringify(flags))
  } catch {
    // Ignore storage errors
  }
}

function loadRubricMarks(submissionId: string): Record<number, string> {
  try {
    const raw = window.localStorage.getItem(getRubricMarksKey(submissionId))
    if (!raw) return {}
    const parsed = JSON.parse(raw) as unknown
    return parsed && typeof parsed === "object" ? (parsed as Record<number, string>) : {}
  } catch {
    return {}
  }
}

function saveRubricMarks(submissionId: string, marks: Record<number, string>) {
  try {
    window.localStorage.setItem(getRubricMarksKey(submissionId), JSON.stringify(marks))
  } catch {
    // Ignore storage errors
  }
}

function loadAssessmentDraft(submissionId: string): StoredAssessmentDraft | null {
  try {
    const raw = window.localStorage.getItem(getDraftKey(submissionId))
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredAssessmentDraft>
    if (!parsed || typeof parsed !== "object") return null
    return {
      answers: parsed.answers && typeof parsed.answers === "object" ? parsed.answers : {},
      receipts: parsed.receipts && typeof parsed.receipts === "object" ? parsed.receipts : {},
    }
  } catch {
    return null
  }
}

function saveAssessmentDraft(submissionId: string, draft: StoredAssessmentDraft): boolean {
  try {
    window.localStorage.setItem(getDraftKey(submissionId), JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

function clearAssessmentDraft(submissionId: string) {
  try {
    window.localStorage.removeItem(getDraftKey(submissionId))
  } catch {
    // Ignore storage removal errors
  }
}

let questionIdSeq = 0
const emptyQuestion = (): { id: string; prompt: string; options: [string, string, string, string]; correctIndex: number } => ({
  id: `q-${++questionIdSeq}-${Date.now()}`,
  prompt: "",
  options: ["", "", "", ""],
  correctIndex: 0,
})

export function AssessmentsPage({ portal }: { portal: "candidate" | "employer" }) {
  const { user } = useAuth()
  const [loading, setLoading] = useState(true)
  const [assessments, setAssessments] = useState<AssessmentItem[]>([])
  const [submissions, setSubmissions] = useState<AssessmentSubmission[]>([])
  const [applications, setApplications] = useState<AssignableApplication[]>([])
  const [toast, setToast] = useState("")
  const [loadError, setLoadError] = useState("")
  const [creating, setCreating] = useState(false)
  const [assigningId, setAssigningId] = useState<string | null>(null)
  const [reviewingId, setReviewingId] = useState<string | null>(null)
  const [submittingId, setSubmittingId] = useState<string | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  // Employer creation form (F10)
  const [title, setTitle] = useState("")
  const [type, setType] = useState("MCQ")
  const [durationMins, setDurationMins] = useState(30)
  const [passingScore, setPassingScore] = useState(60)
  const [instructions, setInstructions] = useState("")
  const [questions, setQuestions] = useState([emptyQuestion()])

  // Employer assign & review controls (F11)
  const [assignAppId, setAssignAppId] = useState<Record<string, string>>({})
  const [assignDueAt, setAssignDueAt] = useState<Record<string, string>>({})
  const [gradeDrafts, setGradeDrafts] = useState<
    Record<string, { score: string; sharedResult: boolean; reviewerNote: string }>
  >({})

  // Candidate submission state (F09)
  const [submitUrls, setSubmitUrls] = useState<Record<string, string>>({})
  const [mcqAnswers, setMcqAnswers] = useState<Record<string, Record<number, number>>>({})
  const [answerReceipts, setAnswerReceipts] = useState<Record<string, Record<number, AnswerReceipt>>>({})
  const [restoredCountBySub, setRestoredCountBySub] = useState<Record<string, number>>({})
  const [startedIds, setStartedIds] = useState<Record<string, boolean>>({})
  const [startingId, setStartingId] = useState<string | null>(null)
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== "undefined" ? navigator.onLine : true))

  // MC-083: Per-submission review flags distinguishing skipped vs technical interruption
  const [reviewFlagsBySub, setReviewFlagsBySub] = useState<Record<string, Record<number, QuestionReviewFlag>>>({})

  // MC-084: Keyboard-only employer assessment preview state
  const [previewTarget, setPreviewTarget] = useState<AssessmentItem | null>(null)
  const [previewStep, setPreviewStep] = useState(0)
  const [previewMode, setPreviewMode] = useState<"question" | "review" | "done">("question")
  const [previewAnswers, setPreviewAnswers] = useState<Record<number, number>>({})
  const [previewUrlDraft, setPreviewUrlDraft] = useState("")

  // MC-087: Targeted rubric correction marks (only updated questions change)
  const [rubricMarksBySub, setRubricMarksBySub] = useState<Record<string, Record<number, string>>>({})
  const [rubricTargetsBySub, setRubricTargetsBySub] = useState<Record<string, Record<number, boolean>>>({})
  const [rubricMaxBySub, setRubricMaxBySub] = useState<Record<string, string>>({})
  const [rubricNoteBySub, setRubricNoteBySub] = useState<Record<string, string>>({})
  const [rubricDiffBySub, setRubricDiffBySub] = useState<Record<string, { updated: number[]; untouched: number; appliedAt: string }>>({})
  const [rubricOpenBySub, setRubricOpenBySub] = useState<Record<string, boolean>>({})

  // MC-086: Per-attempt approved time extensions (local)
  const [extensionsBySub, setExtensionsBySub] = useState<Record<string, TimeExtensionRecord>>(() =>
    loadSimpleMap<TimeExtensionRecord>(TIME_EXTENSIONS_KEY),
  )
  const [extModalSub, setExtModalSub] = useState<AssessmentSubmission | null>(null)
  const [extMinutes, setExtMinutes] = useState(15)
  const [extReason, setExtReason] = useState("")
  const [extApprover, setExtApprover] = useState("")

  // MC-088: Blueprint randomizer (local)
  const [blueprintMetaByAss, setBlueprintMetaByAss] = useState<
    Record<string, Record<number, QuestionBlueprintMeta>>
  >(() => loadSimpleMap<Record<number, QuestionBlueprintMeta>>(BLUEPRINTS_KEY))
  const [generatedFormByAss, setGeneratedFormByAss] = useState<Record<string, GeneratedBlueprintForm>>({})

  // MC-089: Manual marking queue filter
  const [submissionQueueFilter, setSubmissionQueueFilter] = useState<"all" | "manual" | "completed">("all")

  // MC-090: Consent-based result sharing (local)
  const [reuseShares, setReuseShares] = useState<ReuseShareRecord[]>(() => {
    try {
      const raw = window.localStorage.getItem(REUSE_SHARES_KEY)
      const parsed = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(parsed) ? (parsed as ReuseShareRecord[]) : []
    } catch {
      return []
    }
  })
  const [shareModalSub, setShareModalSub] = useState<AssessmentSubmission | null>(null)
  const [shareTargetJob, setShareTargetJob] = useState("")
  const [shareConsent, setShareConsent] = useState(false)

  const handleSaveTimeExtension = (e: React.FormEvent) => {
    e.preventDefault()
    if (!extModalSub || !extReason.trim() || extMinutes <= 0) return
    const record: TimeExtensionRecord = {
      extraMinutes: Math.round(extMinutes),
      reason: extReason.trim(),
      approvedBy: extApprover.trim() || "Hiring Team",
      grantedAt: new Date().toISOString(),
    }
    const next = { ...extensionsBySub, [extModalSub.id]: record }
    setExtensionsBySub(next)
    saveSimpleMap(TIME_EXTENSIONS_KEY, next)
    setToast(
      `Granted +${record.extraMinutes} min extension for ${extModalSub.candidate?.user?.fullName || "candidate"} only (local).`,
    )
    setExtModalSub(null)
    setExtReason("")
    setExtApprover("")
  }

  const updateBlueprintMeta = (
    assessmentId: string,
    qIdx: number,
    patch: Partial<QuestionBlueprintMeta>,
  ) => {
    const existingAss = blueprintMetaByAss[assessmentId] || {}
    const current = existingAss[qIdx] ?? { competency: "General", level: "Medium" as QuestionLevel }
    const next = {
      ...blueprintMetaByAss,
      [assessmentId]: {
        ...existingAss,
        [qIdx]: { ...current, ...patch },
      },
    }
    setBlueprintMetaByAss(next)
    saveSimpleMap(BLUEPRINTS_KEY, next)
  }

  const generateRandomizedBlueprintForm = (assessment: AssessmentItem) => {
    const qs = Array.isArray(assessment.questionsJson) ? assessment.questionsJson : []
    if (qs.length === 0) return
    const meta = blueprintMetaByAss[assessment.id] || {}
    const buckets = new Map<string, number[]>()
    qs.forEach((_, idx) => {
      const m = meta[idx] ?? { competency: "General", level: "Medium" as QuestionLevel }
      const key = `${m.competency.trim() || "General"} · ${m.level}`
      const list = buckets.get(key) || []
      list.push(idx)
      buckets.set(key, list)
    })
    const chosen: number[] = []
    const summaryParts: string[] = []
    for (const [key, indices] of buckets.entries()) {
      const shuffled = [...indices].sort(() => Math.random() - 0.5)
      chosen.push(...shuffled)
      summaryParts.push(`${key}: ${shuffled.length}`)
    }
    setGeneratedFormByAss((prev) => ({
      ...prev,
      [assessment.id]: {
        generatedAt: new Date().toISOString(),
        questionIndices: chosen,
        summary: summaryParts.join(", "),
      },
    }))
    setToast(`Generated randomized form preserving blueprint counts (${summaryParts.join(", ")}).`)
  }

  const isEligibleForReuse = (sub: AssessmentSubmission): { eligible: boolean; reason: string } => {
    if (sub.status !== "GRADED" || sub.score === null) {
      return { eligible: false, reason: "Only graded results can be shared." }
    }
    if (!sub.submittedAt) return { eligible: false, reason: "Submission date unavailable." }
    const ageDays = (Date.now() - new Date(sub.submittedAt).getTime()) / 86400000
    if (ageDays > REUSE_VALIDITY_DAYS) {
      return { eligible: false, reason: `Expired (older than ${REUSE_VALIDITY_DAYS} days).` }
    }
    return { eligible: true, reason: `Eligible for ${Math.max(1, Math.round(REUSE_VALIDITY_DAYS - ageDays))} more day(s)` }
  }

  const handleShareAssessmentResult = (e: React.FormEvent) => {
    e.preventDefault()
    if (!shareModalSub || !shareTargetJob.trim() || !shareConsent) return
    const check = isEligibleForReuse(shareModalSub)
    if (!check.eligible) {
      setToast(check.reason)
      return
    }
    const record: ReuseShareRecord = {
      submissionId: shareModalSub.id,
      assessmentId: shareModalSub.assessment.id,
      revisionHash: shareModalSub.revisionHash ?? null,
      targetJob: shareTargetJob.trim(),
      sharedAt: new Date().toISOString(),
    }
    const next = [record, ...reuseShares]
    setReuseShares(next)
    try {
      window.localStorage.setItem(REUSE_SHARES_KEY, JSON.stringify(next))
    } catch {
      // Ignore quota errors
    }
    setShareModalSub(null)
    setShareTargetJob("")
    setShareConsent(false)
    setToast(`Shared eligible result with "${record.targetJob}" by candidate consent (local).`)
  }

  const needsManualMarking = (sub: AssessmentSubmission, totalQs: number): boolean => {
    if (sub.status === "SUBMITTED") return true
    const marks = rubricMarksBySub[sub.id] || {}
    const markedCount = Object.values(marks).filter((v) => v !== undefined && String(v).trim() !== "").length
    if (totalQs > 0 && markedCount > 0 && markedCount < totalQs) return true
    return false
  }

  useEffect(() => {
    const handleOnline = () => setIsOnline(true)
    const handleOffline = () => setIsOnline(false)
    window.addEventListener("online", handleOnline)
    window.addEventListener("offline", handleOffline)
    return () => {
      window.removeEventListener("online", handleOnline)
      window.removeEventListener("offline", handleOffline)
    }
  }, [])

  // Restore unconfirmed / saved local drafts when candidate submissions load
  useEffect(() => {
    if (portal !== "candidate" || submissions.length === 0) return
    const nextAnswers: Record<string, Record<number, number>> = {}
    const nextReceipts: Record<string, Record<number, AnswerReceipt>> = {}
    const nextRestored: Record<string, number> = {}
    for (const s of submissions) {
      if (s.status !== "ASSIGNED" && s.status !== "IN_PROGRESS") continue
      const draft = loadAssessmentDraft(s.id)
      if (!draft) continue
      const count = Object.keys(draft.answers).length
      if (count > 0) {
        nextAnswers[s.id] = draft.answers
        nextReceipts[s.id] = draft.receipts
        nextRestored[s.id] = count
      }
    }
    if (Object.keys(nextAnswers).length > 0) {
      setMcqAnswers((prev) => ({ ...nextAnswers, ...prev }))
      setAnswerReceipts((prev) => ({ ...nextReceipts, ...prev }))
      setRestoredCountBySub(nextRestored)
    }
  }, [portal, submissions])

  // Load persisted MC-083 review flags & MC-087 rubric marks for visible submissions
  useEffect(() => {
    const allSubs = portal === "candidate" ? submissions : assessments.flatMap((a) => a.submissions)
    if (allSubs.length === 0) return
    const nextFlags: Record<string, Record<number, QuestionReviewFlag>> = {}
    const nextMarks: Record<string, Record<number, string>> = {}
    for (const s of allSubs) {
      const f = loadReviewFlags(s.id)
      if (Object.keys(f).length > 0) nextFlags[s.id] = f
      const m = loadRubricMarks(s.id)
      if (Object.keys(m).length > 0) nextMarks[s.id] = m
    }
    if (Object.keys(nextFlags).length > 0) {
      setReviewFlagsBySub((prev) => ({ ...nextFlags, ...prev }))
    }
    if (Object.keys(nextMarks).length > 0) {
      setRubricMarksBySub((prev) => ({ ...nextMarks, ...prev }))
    }
  }, [portal, submissions, assessments])

  const setQuestionReviewFlag = (subId: string, qIdx: number, flag: QuestionReviewFlag | null) => {
    setReviewFlagsBySub((prev) => {
      const nextSub = { ...(prev[subId] || {}) }
      if (flag) {
        nextSub[qIdx] = flag
      } else {
        delete nextSub[qIdx]
      }
      saveReviewFlags(subId, nextSub)
      return { ...prev, [subId]: nextSub }
    })
  }

  // MC-084: Open keyboard-only preview modal for an assessment
  const openKeyboardPreview = (assessment: AssessmentItem) => {
    setPreviewTarget(assessment)
    setPreviewStep(0)
    setPreviewMode("question")
    setPreviewAnswers({})
    setPreviewUrlDraft("")
  }

  // MC-087: Apply rubric correction only to targeted questions, leaving all others untouched
  const applyTargetedRubricCorrection = (sub: AssessmentSubmission) => {
    const qs = Array.isArray(sub.assessment.questionsJson) ? sub.assessment.questionsJson : []
    if (qs.length === 0) return
    const targets = rubricTargetsBySub[sub.id] || {}
    const selectedIndices = qs.map((_, idx) => idx).filter((idx) => Boolean(targets[idx]))
    if (selectedIndices.length === 0) {
      setToast("Select at least one targeted question for rubric correction.")
      return
    }
    const maxPerQ = Math.max(1, Number(rubricMaxBySub[sub.id]) || 10)
    const currentMarks = { ...(rubricMarksBySub[sub.id] || {}) }
    let validCount = 0
    for (const idx of selectedIndices) {
      const raw = currentMarks[idx]
      const val = raw !== undefined && raw.trim() !== "" ? Number(raw) : NaN
      if (!Number.isFinite(val) || val < 0 || val > maxPerQ) {
        setToast(`Enter a valid amended mark (0–${maxPerQ}) for Q${idx + 1}.`)
        return
      }
      validCount += 1
    }
    if (validCount === 0) return
    saveRubricMarks(sub.id, currentMarks)
    const untouchedCount = qs.length - selectedIndices.length
    setRubricDiffBySub((prev) => ({
      ...prev,
      [sub.id]: {
        updated: selectedIndices,
        untouched: untouchedCount,
        appliedAt: new Date().toISOString(),
      },
    }))
    // If all questions now have numeric marks, recalculate percentage draft honestly
    const allNumeric = qs.map((_, idx) => {
      const raw = currentMarks[idx]
      return raw !== undefined && raw.trim() !== "" ? Number(raw) : NaN
    })
    if (allNumeric.every((n) => Number.isFinite(n))) {
      const total = allNumeric.reduce((sum, n) => sum + n, 0)
      const pct = Math.round((total / (qs.length * maxPerQ)) * 100)
      const existingDraft = gradeDrafts[sub.id] ?? {
        score: sub.score !== null ? String(sub.score) : "",
        sharedResult: Boolean(sub.sharedResult),
        reviewerNote: sub.reviewerNote ?? "",
      }
      const note = rubricNoteBySub[sub.id]?.trim()
      const suffix = note ? `Rubric update (Q${selectedIndices.map((i) => i + 1).join(", Q")}): ${note}` : ""
      setGradeDrafts((prev) => ({
        ...prev,
        [sub.id]: {
          ...existingDraft,
          score: String(Math.max(0, Math.min(100, pct))),
          reviewerNote: suffix
            ? existingDraft.reviewerNote
              ? `${existingDraft.reviewerNote} | ${suffix}`
              : suffix
            : existingDraft.reviewerNote,
        },
      }))
    }
    setToast(
      `Rubric correction applied to Q${selectedIndices.map((i) => i + 1).join(", Q")}; ${untouchedCount} question(s) untouched.`,
    )
  }

  // Confirm pending local receipts when browser reconnects
  useEffect(() => {
    if (!isOnline) return
    setAnswerReceipts((prev) => {
      let changed = false
      const updated: Record<string, Record<number, AnswerReceipt>> = { ...prev }
      for (const [subId, receipts] of Object.entries(prev)) {
        const subUpdated: Record<number, AnswerReceipt> = { ...receipts }
        let subChanged = false
        for (const [qKey, rec] of Object.entries(receipts)) {
          if (rec.status === "pending") {
            subUpdated[Number(qKey)] = { status: "saved", updatedAt: new Date().toISOString() }
            subChanged = true
          }
        }
        if (subChanged) {
          updated[subId] = subUpdated
          changed = true
          saveAssessmentDraft(subId, { answers: mcqAnswers[subId] || {}, receipts: subUpdated })
        }
      }
      return changed ? updated : prev
    })
  }, [isOnline, mcqAnswers])

  const recordAnswerWithReceipt = (subId: string, qIdx: number, oIdx: number) => {
    const updatedAnswers = { ...(mcqAnswers[subId] || {}), [qIdx]: oIdx }
    const pendingReceipt: AnswerReceipt = { status: "pending", updatedAt: new Date().toISOString() }
    const pendingReceipts = { ...(answerReceipts[subId] || {}), [qIdx]: pendingReceipt }
    setMcqAnswers((prev) => ({ ...prev, [subId]: updatedAnswers }))
    setAnswerReceipts((prev) => ({ ...prev, [subId]: pendingReceipts }))

    const persisted = saveAssessmentDraft(subId, { answers: updatedAnswers, receipts: pendingReceipts })
    const finalStatus: AnswerReceiptStatus = !persisted ? "failed" : isOnline ? "saved" : "pending"
    const finalReceipt: AnswerReceipt = { status: finalStatus, updatedAt: new Date().toISOString() }
    const finalReceipts = { ...(answerReceipts[subId] || {}), [qIdx]: finalReceipt }
    if (persisted && finalStatus === "saved") {
      saveAssessmentDraft(subId, { answers: updatedAnswers, receipts: finalReceipts })
    }
    setAnswerReceipts((prev) => ({ ...prev, [subId]: finalReceipts }))

    // MC-083: Connection failure or storage failure creates a technical_interruption review flag
    // while retaining the last saved answer.
    if (finalStatus === "pending" || finalStatus === "failed") {
      setQuestionReviewFlag(subId, qIdx, {
        reason: "technical_interruption",
        note:
          finalStatus === "pending"
            ? "Connection offline while saving answer; last selection retained locally."
            : "Local save failed; last selection retained in memory.",
        lastAnswerIndex: oIdx,
        updatedAt: new Date().toISOString(),
      })
    } else if (reviewFlagsBySub[subId]?.[qIdx]?.reason === "technical_interruption") {
      // Keep the flag? No, only clear if assessor hasn't locked it — actually keep note updated or clear on save
      setQuestionReviewFlag(subId, qIdx, null)
    }
  }

  const loadData = async (isCancelled?: () => boolean) => {
    const checkCancelled = () => Boolean(isCancelled?.() || !mountedRef.current)
    setLoading(true)
    setLoadError("")
    try {
      if (portal === "candidate") {
        const res = await apiClient<{ submissions?: AssessmentSubmission[] }>("/api/assessments/me")
        if (checkCancelled()) return
        if (!res.ok) {
          setLoadError(res.error || "Failed to load assessments.")
          return
        }
        setSubmissions(Array.isArray(res.data?.submissions) ? res.data.submissions : [])
      } else {
        const [assRes, appRes] = await Promise.all([
          apiClient<{ assessments?: AssessmentItem[] }>("/api/assessments"),
          apiClient<{ applications?: AssignableApplication[] }>("/api/applications?page=1&limit=100"),
        ])
        if (checkCancelled()) return
        if (!assRes.ok) {
          setLoadError(assRes.error || "Failed to load assessments.")
        }
        if (!appRes.ok) {
          setLoadError((prev) => prev || appRes.error || "Failed to load applications.")
        }
        if (assRes.ok) {
          setAssessments(Array.isArray(assRes.data?.assessments) ? assRes.data.assessments : [])
        }
        if (appRes.ok) {
          setApplications(Array.isArray(appRes.data?.applications) ? appRes.data.applications : [])
        }
      }
    } finally {
      if (!checkCancelled()) setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    if (!user) {
      setLoading(false)
      return () => {
        cancelled = true
      }
    }
    void loadData(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [portal, user?.id])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (creating || !title.trim()) return

    let cleanedQuestions: McqQuestion[] = []
    if (type === "MCQ") {
      cleanedQuestions = questions
        .map((q) => ({
          prompt: q.prompt.trim(),
          options: q.options.map((o) => o.trim()).filter(Boolean),
          correctIndex: q.correctIndex,
        }))
        .filter((q) => q.prompt.length > 0 && (q.options?.length ?? 0) >= 2)
      if (cleanedQuestions.length === 0) {
        setToast("Add at least one MCQ question with a prompt and at least 2 options.")
        return
      }
      for (const q of cleanedQuestions) {
        if ((q.correctIndex ?? 0) >= (q.options?.length ?? 0)) {
          setToast("Select a valid correct option for every MCQ question.")
          return
        }
      }
    }

    setCreating(true)
    try {
      const res = await apiClient("/api/assessments", {
        method: "POST",
        body: {
          title: title.trim(),
          type,
          durationMins,
          passingScore,
          instructions,
          questions: cleanedQuestions,
        },
      })
      if (!res.ok) {
        setToast(res.error || "Failed to create assessment.")
        return
      }
      setTitle("")
      setInstructions("")
      setQuestions([emptyQuestion()])
      setToast("Assessment created.")
      void loadData()
    } finally {
      if (mountedRef.current) setCreating(false)
    }
  }

  const handleAssign = async (assessmentId: string) => {
    if (assigningId) return
    const applicationId = assignAppId[assessmentId]
    if (!applicationId) {
      setToast("Select an application to assign this assessment.")
      return
    }
    const dueRaw = assignDueAt[assessmentId]
    setAssigningId(assessmentId)
    try {
      const res = await apiClient(`/api/assessments/${encodeURIComponent(assessmentId)}/assign`, {
        method: "POST",
        body: {
          applicationId,
          ...(dueRaw ? { dueAt: new Date(dueRaw).toISOString() } : {}),
        },
      })
      if (!res.ok) {
        setToast(res.error || "Failed to assign assessment.")
        return
      }
      setAssignAppId((p) => ({ ...p, [assessmentId]: "" }))
      setAssignDueAt((p) => ({ ...p, [assessmentId]: "" }))
      setToast("Assessment assigned to applicant.")
      void loadData()
    } finally {
      if (mountedRef.current) setAssigningId(null)
    }
  }

  const handleReview = async (sub: AssessmentSubmission) => {
    if (reviewingId) return
    const draft = gradeDrafts[sub.id] ?? {
      score: sub.score !== null ? String(sub.score) : "",
      sharedResult: Boolean(sub.sharedResult),
      reviewerNote: sub.reviewerNote ?? "",
    }
    if (!draft.score.trim()) {
      setToast("Enter a valid score between 0 and 100.")
      return
    }
    const numericScore = Number(draft.score)
    if (!Number.isFinite(numericScore) || numericScore < 0 || numericScore > 100) {
      setToast("Enter a valid score between 0 and 100.")
      return
    }
    setReviewingId(sub.id)
    try {
      const res = await apiClient(`/api/assessments/submissions/${encodeURIComponent(sub.id)}/review`, {
        method: "PATCH",
        body: {
          score: Math.round(numericScore),
          sharedResult: draft.sharedResult,
          reviewerNote: draft.reviewerNote,
        },
      })
      if (!res.ok) {
        setToast(res.error || "Failed to save grade.")
        return
      }
      setToast("Submission grade saved.")
      void loadData()
    } finally {
      if (mountedRef.current) setReviewingId(null)
    }
  }

  const handleStart = async (sub: AssessmentSubmission) => {
    if (startingId) return
    setStartingId(sub.id)
    try {
      const res = await apiClient<{ revisionHash?: string; startedAt?: string; status?: string }>(
        `/api/assessments/submissions/${encodeURIComponent(sub.id)}/start`,
        { method: "POST" },
      )
      if (!res.ok) {
        setToast(res.error || "Failed to start assessment.")
        return
      }
      setSubmissions((prev) =>
        prev.map((item) =>
          item.id === sub.id
            ? {
                ...item,
                status: res.data?.status || "IN_PROGRESS",
                revisionHash: res.data?.revisionHash ?? item.revisionHash,
                startedAt: res.data?.startedAt ?? item.startedAt,
              }
            : item,
        ),
      )
      setStartedIds((prev) => ({ ...prev, [sub.id]: true }))
    } finally {
      if (mountedRef.current) setStartingId(null)
    }
  }

  const handleSubmit = async (sub: AssessmentSubmission) => {
    if (submittingId) return
    const qs = Array.isArray(sub.assessment.questionsJson) ? sub.assessment.questionsJson : []
    const answersMap = mcqAnswers[sub.id] || {}
    const orderedAnswers: number[] = []
    if (qs.length > 0) {
      for (let i = 0; i < qs.length; i += 1) {
        if (typeof answersMap[i] !== "number") {
          setToast(`Please answer question ${i + 1} before submitting.`)
          return
        }
        orderedAnswers.push(answersMap[i])
      }
    }
    setSubmittingId(sub.id)
    try {
      const res = await apiClient(`/api/assessments/submissions/${encodeURIComponent(sub.id)}/submit`, {
        method: "POST",
        body: {
          answers: orderedAnswers,
          submissionUrl: submitUrls[sub.id]?.trim() || undefined,
        },
      })
      setToast(res.ok ? "Assessment submitted successfully." : res.error || "Submission failed.")
      if (res.ok) {
        clearAssessmentDraft(sub.id)
        setRestoredCountBySub((prev) => {
          const next = { ...prev }
          delete next[sub.id]
          return next
        })
        void loadData()
      }
    } finally {
      if (mountedRef.current) setSubmittingId(null)
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto px-4 py-2">
      <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink)]">
            {portal === "candidate" ? "My Assessments" : "Assessments & Tests"}
          </h1>
          <p className="text-xs text-[var(--muted)] mt-1">
            {portal === "candidate"
              ? "Complete assigned skill tests and track submission status."
              : "Create role-specific assessments, assign to applicants, and review scores."}
          </p>
        </div>
      </div>

      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800" role="alert">
          {loadError}
        </div>
      )}

      {toast && (
        <div className="rounded-xl bg-[var(--primary-soft)] border border-[var(--border)] px-4 py-2.5 text-xs font-medium text-[var(--ink)] flex justify-between items-center">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast("")} className="font-bold cursor-pointer">×</button>
        </div>
      )}

      {portal === "employer" && (
        <Card className="p-5 space-y-4">
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <label className="text-xs font-medium text-[var(--muted)] md:col-span-2">
                Assessment Title
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Frontend React Screening" required />
              </label>
              <label className="text-xs font-medium text-[var(--muted)]">
                Type
                <select aria-label="Assessment type" value={type} onChange={(e) => setType(e.target.value)} className="input w-full mt-1">
                  <option value="MCQ">MCQ Quiz</option>
                  <option value="CODING">Coding Test</option>
                  <option value="CASE_STUDY">Case Study</option>
                  <option value="ASSIGNMENT">Take-home Assignment</option>
                </select>
              </label>
              <label className="text-xs font-medium text-[var(--muted)]">
                Duration (mins)
                <Input type="number" min={5} max={480} value={durationMins} onChange={(e) => setDurationMins(Number(e.target.value) || 30)} />
              </label>
              <label className="text-xs font-medium text-[var(--muted)]">
                Passing (%)
                <Input type="number" min={0} max={100} value={passingScore} onChange={(e) => {
                  const val = e.target.value === "" ? 0 : Number(e.target.value)
                  if (Number.isFinite(val)) setPassingScore(Math.max(0, Math.min(100, val)))
                }} />
              </label>
            </div>

            <label className="block text-xs font-medium text-[var(--muted)]">
              Instructions
              <Input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Share rubric or submission guidelines..." />
            </label>

            {type === "MCQ" && (
              <div className="space-y-3 rounded-lg border border-[var(--border)] p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[var(--ink)]">
                    MCQ Questions ({questions.length})
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setQuestions((prev) => [...prev, emptyQuestion()])}
                  >
                    <Plus size={14} /> Add question
                  </Button>
                </div>
                {questions.map((q, qIdx) => (
                  <div key={q.id} className="space-y-2 rounded-lg border border-[var(--border)] p-3">
                    <div className="flex items-center gap-2">
                      <Input
                        placeholder={`Question ${qIdx + 1} prompt`}
                        value={q.prompt}
                        onChange={(e) =>
                          setQuestions((prev) =>
                            prev.map((item, i) => (i === qIdx ? { ...item, prompt: e.target.value } : item)),
                          )
                        }
                      />
                      {questions.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setQuestions((prev) => prev.filter((_, i) => i !== qIdx))}
                          aria-label={`Remove question ${qIdx + 1}`}
                        >
                          <Trash2 size={14} />
                        </Button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {q.options.map((opt, oIdx) => (
                        <Input
                          key={`${q.id}-opt-${["a", "b", "c", "d"][oIdx]}`}
                          placeholder={`Option ${oIdx + 1}`}
                          value={opt}
                          onChange={(e) =>
                            setQuestions((prev) =>
                              prev.map((item, i) => {
                                if (i !== qIdx) return item
                                const nextOpts = [...item.options] as [string, string, string, string]
                                nextOpts[oIdx] = e.target.value
                                return { ...item, options: nextOpts }
                              }),
                            )
                          }
                        />
                      ))}
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)]">
                      Correct option:
                      <select
                        className="input h-8 py-0 text-xs w-32"
                        value={q.correctIndex}
                        onChange={(e) =>
                          setQuestions((prev) =>
                            prev.map((item, i) =>
                              i === qIdx ? { ...item, correctIndex: Number(e.target.value) } : item,
                            ),
                          )
                        }
                      >
                        <option value={0}>Option 1</option>
                        <option value={1}>Option 2</option>
                        <option value={2}>Option 3</option>
                        <option value={3}>Option 4</option>
                      </select>
                    </label>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end">
              <Button type="submit" disabled={creating}>
                <Plus size={14} /> {creating ? "Creating..." : "Create assessment"}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {loading ? (
        <Card className="p-8 text-center text-sm text-[var(--muted)]">Loading assessments...</Card>
      ) : portal === "candidate" ? (
        submissions.length === 0 ? (
          <EmptyState
            icon={<ClipboardCheck size={28} />}
            title="No assessments assigned yet"
            description="When an employer assigns a test or case study, it will appear here."
          />
        ) : (
          <div className="grid gap-4">
            {submissions.map((s) => {
              const qs = Array.isArray(s.assessment.questionsJson) ? s.assessment.questionsJson : []
              const overdue =
                (s.status === "ASSIGNED" || s.status === "IN_PROGRESS") &&
                s.dueAt &&
                new Date(s.dueAt).getTime() < Date.now()
              const isStarted = s.status === "IN_PROGRESS" || Boolean(startedIds[s.id])
              const isOpen = s.status === "ASSIGNED" || s.status === "IN_PROGRESS"
              return (
                <Card key={s.id} className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-[var(--ink)]">{s.assessment.title}</h3>
                      <p className="text-xs text-[var(--muted)]">
                        {s.assessment.organization?.name || "Employer"} · {s.application?.job?.title || ""} ·{" "}
                        {s.assessment.durationMins + (extensionsBySub[s.id]?.extraMinutes || 0)} mins
                        {extensionsBySub[s.id] ? ` (+${extensionsBySub[s.id].extraMinutes}m approved extension)` : ""}
                        {s.dueAt ? ` · Due ${new Date(s.dueAt).toLocaleDateString()}` : ""}
                      </p>
                      {extensionsBySub[s.id] && (
                        <p className="text-[11px] text-emerald-700 mt-0.5">
                          Time extension: +{extensionsBySub[s.id].extraMinutes} min ({extensionsBySub[s.id].reason}, approved by {extensionsBySub[s.id].approvedBy})
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {s.revisionHash && (
                        <Badge tone="neutral">
                          <span className="font-mono" title="Snapshotted question-bank & rubric revision hash">
                            Rev: {s.revisionHash}
                          </span>
                        </Badge>
                      )}
                      <Badge tone={s.status === "GRADED" ? "green" : s.status === "SUBMITTED" ? "blue" : overdue ? "red" : "amber"}>
                        {overdue ? "OVERDUE" : s.status}
                      </Badge>
                    </div>
                  </div>
                  {s.assessment.instructions && <p className="text-xs text-[var(--muted)]">{s.assessment.instructions}</p>}

                  {isOpen && !overdue && !isStarted && (
                    <div className="rounded-lg border border-sky-200 bg-sky-50/70 p-4 space-y-3">
                      <div>
                        <p className="text-xs font-semibold text-sky-950">Before you begin</p>
                        <p className="text-[11px] text-sky-800 mt-0.5">
                          Review the expected format and allowed resources below. Reading this brief does not consume assessment time.
                        </p>
                      </div>
                      <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                        <div className="rounded-md bg-white border border-sky-100 p-2.5">
                          <dt className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                            Submission Format
                          </dt>
                          <dd className="font-medium text-[var(--ink)] mt-0.5">
                            {qs.length > 0
                              ? `Multiple-choice (${qs.length} ${qs.length === 1 ? "question" : "questions"})`
                              : s.assessment.type === "CODING"
                                ? "External code / repository URL"
                                : "External link (GitHub, Drive, Figma, etc.)"}
                          </dd>
                        </div>
                        <div className="rounded-md bg-white border border-sky-100 p-2.5">
                          <dt className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                            Time Limit &amp; Passing
                          </dt>
                          <dd className="font-medium text-[var(--ink)] mt-0.5">
                            {s.assessment.durationMins} mins · Passing {s.assessment.passingScore}%
                          </dd>
                        </div>
                        <div className="rounded-md bg-white border border-sky-100 p-2.5">
                          <dt className="text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
                            Allowed Resources &amp; File Limits
                          </dt>
                          <dd className="font-medium text-[var(--ink)] mt-0.5">
                            {s.assessment.instructions
                              ? "Per employer instructions above"
                              : "Not specified by employer"}
                          </dd>
                        </div>
                      </dl>
                      <div className="flex justify-end">
                        <Button
                          type="button"
                          disabled={startingId === s.id}
                          onClick={() => void handleStart(s)}
                        >
                          {startingId === s.id ? "Starting..." : "Start Assessment"}
                        </Button>
                      </div>
                    </div>
                  )}

                  {isOpen && !overdue && isStarted && (
                    <div className="space-y-4">
                      {!isOnline && (
                        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900" role="alert">
                          You appear offline. New selections are marked <strong>Pending</strong> until connection is restored.
                        </div>
                      )}
                      {qs.length > 0 && (() => {
                        const subReceipts = answerReceipts[s.id] || {}
                        const subAnswers = mcqAnswers[s.id] || {}
                        const savedCount = Object.values(subReceipts).filter((r) => r.status === "saved").length
                        const pendingCount = Object.values(subReceipts).filter((r) => r.status === "pending").length
                        const failedCount = Object.values(subReceipts).filter((r) => r.status === "failed").length
                        return (
                          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted,#f8fafc)] px-3 py-2 text-[11px] text-[var(--muted)]">
                            <span>
                              Local draft receipts: <strong>{Object.keys(subAnswers).length}/{qs.length}</strong> answered ·{" "}
                              <span className="text-emerald-700 font-semibold">{savedCount} saved</span>
                              {pendingCount > 0 ? <span className="text-amber-700 font-semibold"> · {pendingCount} pending</span> : null}
                              {failedCount > 0 ? <span className="text-rose-700 font-semibold"> · {failedCount} failed</span> : null}
                            </span>
                            {restoredCountBySub[s.id] ? (
                              <span className="text-sky-700 font-medium">
                                Restored {restoredCountBySub[s.id]} saved answer(s)
                              </span>
                            ) : null}
                          </div>
                        )
                      })()}
                      {qs.length > 0 && (
                        <div className="space-y-3">
                          {qs.map((q, qIdx) => {
                            const receipt = answerReceipts[s.id]?.[qIdx]
                            return (
                              <div key={q.id || `${s.id}-q-${q.prompt}`} className="rounded-lg border border-[var(--border)] p-3 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-sm font-medium text-[var(--ink)]">
                                    {qIdx + 1}. {q.prompt}
                                  </p>
                                  {receipt && (
                                    <Badge
                                      tone={
                                        receipt.status === "saved"
                                          ? "green"
                                          : receipt.status === "pending"
                                            ? "amber"
                                            : "red"
                                      }
                                    >
                                      {receipt.status === "saved"
                                        ? "Saved"
                                        : receipt.status === "pending"
                                          ? "Pending"
                                          : "Failed"}
                                    </Badge>
                                  )}
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                  {(q.options || []).map((opt, oIdx) => (
                                    <label
                                      key={`${q.id || q.prompt}-${opt}`}
                                      className="flex items-center gap-2 rounded-md border border-[var(--border)] px-3 py-2 text-xs text-[var(--ink)] cursor-pointer"
                                    >
                                      <input
                                        type="radio"
                                        aria-label={opt}
                                        name={`sub-${s.id}-q-${qIdx}`}
                                        checked={mcqAnswers[s.id]?.[qIdx] === oIdx}
                                        onChange={() => recordAnswerWithReceipt(s.id, qIdx, oIdx)}
                                      />
                                      <span>{opt}</span>
                                    </label>
                                  ))}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                      )}

                      <div className="flex flex-col sm:flex-row gap-2">
                        {qs.length === 0 && (
                          <Input
                            placeholder="Submission URL (GitHub, Drive, Figma, etc.)"
                            value={submitUrls[s.id] || ""}
                            onChange={(e) => setSubmitUrls((prev) => ({ ...prev, [s.id]: e.target.value }))}
                          />
                        )}
                        <Button disabled={submittingId === s.id} onClick={() => void handleSubmit(s)}>
                          <Send size={13} /> {submittingId === s.id ? "Submitting..." : "Submit"}
                        </Button>
                      </div>
                    </div>
                  )}

                  {s.score !== null && <p className="text-xs font-semibold text-emerald-700">Score: {s.score}%</p>}
                  {s.reviewerNote && <p className="text-xs text-[var(--muted)]">Feedback: {s.reviewerNote}</p>}
                  {/* MC-090: Consent-based assessment reuse */}
                  {s.status === "GRADED" && (() => {
                    const check = isEligibleForReuse(s)
                    const sharedForThis = reuseShares.filter((r) => r.submissionId === s.id)
                    return (
                      <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted,#f8fafc)] p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div>
                          <span className={check.eligible ? "text-emerald-700 font-semibold" : "text-amber-700 font-semibold"}>
                            {check.reason}
                          </span>
                          {sharedForThis.length > 0 && (
                            <p className="text-[11px] text-[var(--muted)] mt-0.5">
                              Shared with: {sharedForThis.map((r) => r.targetJob).join(", ")} (local consent record)
                            </p>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          disabled={!check.eligible}
                          onClick={() => {
                            setShareModalSub(s)
                            setShareTargetJob("")
                            setShareConsent(false)
                          }}
                        >
                          Share Result (Consent)
                        </Button>
                      </div>
                    )
                  })()}
                </Card>
              )
            })}
          </div>
        )
      ) : assessments.length === 0 ? (
        <EmptyState
          icon={<ClipboardCheck size={28} />}
          title="No assessments created"
          description="Create your first screening test or case study above."
        />
      ) : (
        <div className="grid gap-4">
          {/* MC-089: Separate Manual Marking Queue filter */}
          {(() => {
            let manualTotal = 0
            let completedTotal = 0
            for (const ass of assessments) {
              const qCount = Array.isArray(ass.questionsJson) ? ass.questionsJson.length : 0
              for (const sub of ass.submissions) {
                if (needsManualMarking(sub, qCount)) manualTotal += 1
                else if (sub.status === "GRADED") completedTotal += 1
              }
            }
            return (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Button
                  type="button"
                  variant={submissionQueueFilter === "all" ? "primary" : "secondary"}
                  onClick={() => setSubmissionQueueFilter("all")}
                >
                  All Submissions
                </Button>
                <Button
                  type="button"
                  variant={submissionQueueFilter === "manual" ? "primary" : "secondary"}
                  onClick={() => setSubmissionQueueFilter("manual")}
                >
                  Manual Marking Queue ({manualTotal})
                </Button>
                <Button
                  type="button"
                  variant={submissionQueueFilter === "completed" ? "primary" : "secondary"}
                  onClick={() => setSubmissionQueueFilter("completed")}
                >
                  Completed Results ({completedTotal})
                </Button>
              </div>
            )
          })()}
          {assessments.map((a) => (
            <Card key={a.id} className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[var(--ink)]">{a.title}</h3>
                  <p className="text-xs text-[var(--muted)]">
                    {a.type} · {a.durationMins} mins · Passing {a.passingScore}%
                    {Array.isArray(a.questionsJson) && a.questionsJson.length > 0
                      ? ` · ${a.questionsJson.length} questions`
                      : ""}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => openKeyboardPreview(a)}
                  >
                    <Eye size={14} /> Preview (keyboard)
                  </Button>
                  <Badge tone="blue">{a.submissions.length} assigned</Badge>
                </div>
              </div>
              {a.instructions && <p className="text-xs text-[var(--muted)]">{a.instructions}</p>}

              {/* MC-088: Blueprint Randomizer */}
              {Array.isArray(a.questionsJson) && a.questionsJson.length > 0 && (
                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted,#f8fafc)] p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--ink)]">
                      Blueprint Randomizer (MC-088 · Local)
                    </span>
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => generateRandomizedBlueprintForm(a)}
                    >
                      Generate Randomized Form
                    </Button>
                  </div>
                  <div className="grid gap-1.5">
                    {a.questionsJson.map((q, qIdx) => {
                      const meta = blueprintMetaByAss[a.id]?.[qIdx] ?? {
                        competency: "General",
                        level: "Medium" as QuestionLevel,
                      }
                      return (
                        <div key={`bp-${a.id}-${qIdx}`} className="flex flex-wrap items-center gap-2">
                          <span className="text-[var(--muted)] truncate max-w-[240px]">
                            <strong>Q{qIdx + 1}.</strong> {q.prompt}
                          </span>
                          <Input
                            className="h-7 text-xs w-36"
                            placeholder="Competency"
                            value={meta.competency}
                            onChange={(e) =>
                              updateBlueprintMeta(a.id, qIdx, { competency: e.target.value })
                            }
                          />
                          <select
                            aria-label={`Difficulty level for question ${qIdx + 1}`}
                            className="input h-7 py-0 text-xs w-28"
                            value={meta.level}
                            onChange={(e) =>
                              updateBlueprintMeta(a.id, qIdx, {
                                level: e.target.value as QuestionLevel,
                              })
                            }
                          >
                            <option value="Easy">Easy</option>
                            <option value="Medium">Medium</option>
                            <option value="Hard">Hard</option>
                          </select>
                        </div>
                      )
                    })}
                  </div>
                  {generatedFormByAss[a.id] && (
                    <p className="text-[11px] text-emerald-800">
                      Form order: Q{generatedFormByAss[a.id].questionIndices.map((i) => i + 1).join(", Q")} ·{" "}
                      Coverage: {generatedFormByAss[a.id].summary}
                    </p>
                  )}
                </div>
              )}

              {/* Assign to applicant (F11) */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end border-t border-[var(--border)] pt-3">
                <label className="text-xs font-medium text-[var(--muted)] md:col-span-2">
                  Assign to application
                  <select
                    className="input w-full mt-1"
                    value={assignAppId[a.id] || ""}
                    onChange={(e) => setAssignAppId((p) => ({ ...p, [a.id]: e.target.value }))}
                  >
                    <option value="">Select applicant...</option>
                    {applications.map((app) => (
                      <option key={app.id} value={app.id}>
                        {app.candidate?.user?.fullName || "Candidate"} — {app.job?.title || "Role"} ({app.stage})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-medium text-[var(--muted)]">
                  Due date (optional)
                  <Input
                    type="date"
                    value={assignDueAt[a.id] || ""}
                    onChange={(e) => setAssignDueAt((p) => ({ ...p, [a.id]: e.target.value }))}
                  />
                </label>
                <Button disabled={assigningId === a.id} onClick={() => void handleAssign(a.id)}>
                  <UserPlus size={14} /> {assigningId === a.id ? "Assigning..." : "Assign"}
                </Button>
              </div>

              {/* Submissions review table (F11) */}
              {a.submissions.length > 0 && (
                <div className="divide-y divide-[var(--border)] border-t border-[var(--border)] pt-2">
                  {a.submissions
                    .filter((sub) => {
                      const qCount = Array.isArray(a.questionsJson) ? a.questionsJson.length : 0
                      const isManual = needsManualMarking(sub, qCount)
                      if (submissionQueueFilter === "manual") return isManual
                      if (submissionQueueFilter === "completed") return !isManual && sub.status === "GRADED"
                      return true
                    })
                    .map((sub) => {
                    const draft = gradeDrafts[sub.id] ?? {
                      score: sub.score !== null ? String(sub.score) : "",
                      sharedResult: Boolean(sub.sharedResult),
                      reviewerNote: sub.reviewerNote ?? "",
                    }
                    const canGrade = sub.status === "SUBMITTED" || sub.status === "GRADED"
                    const safeUrl =
                      sub.submissionUrl && /^https?:\/\//i.test(sub.submissionUrl)
                        ? sub.submissionUrl
                        : null
                    return (
                      <div key={sub.id} className="py-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-[var(--ink)]">
                              {sub.candidate?.user?.fullName || "Candidate"}
                            </p>
                            <p className="text-xs text-[var(--muted)]">
                              {sub.application?.job?.title || ""}
                              {sub.dueAt ? ` · Due ${new Date(sub.dueAt).toLocaleDateString()}` : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {safeUrl && (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--primary)]"
                              >
                                Open work <ExternalLink size={12} />
                              </a>
                            )}
                            {sub.revisionHash && (
                              <Badge tone="neutral">
                                <span className="font-mono" title="Snapshotted question-bank & rubric revision hash">
                                  Rev: {sub.revisionHash}
                                </span>
                              </Badge>
                            )}
                            <Badge tone={sub.status === "GRADED" ? "green" : sub.status === "SUBMITTED" ? "blue" : "amber"}>
                              {sub.status}
                            </Badge>
                            {extensionsBySub[sub.id] && (
                              <Badge tone="green">+{extensionsBySub[sub.id].extraMinutes}m ext</Badge>
                            )}
                            <Button
                              type="button"
                              variant="ghost"
                              onClick={() => {
                                setExtModalSub(sub)
                                setExtMinutes(extensionsBySub[sub.id]?.extraMinutes ?? 15)
                                setExtReason(extensionsBySub[sub.id]?.reason ?? "")
                                setExtApprover(extensionsBySub[sub.id]?.approvedBy ?? "")
                              }}
                            >
                              + Time Ext
                            </Button>
                          </div>
                        </div>
                        {canGrade && (
                          <div className="space-y-2">
                            <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-center">
                              <Input
                                type="number"
                                min={0}
                                max={100}
                                placeholder="Score %"
                                value={draft.score}
                                onChange={(e) =>
                                  setGradeDrafts((p) => ({
                                    ...p,
                                    [sub.id]: { ...draft, score: e.target.value },
                                  }))
                                }
                              />
                              <Input
                                className="md:col-span-2"
                                placeholder="Reviewer feedback (optional)"
                                value={draft.reviewerNote}
                                onChange={(e) =>
                                  setGradeDrafts((p) => ({
                                    ...p,
                                    [sub.id]: { ...draft, reviewerNote: e.target.value },
                                  }))
                                }
                              />
                              <label className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)]">
                                <input
                                  type="checkbox"
                                  checked={draft.sharedResult}
                                  onChange={(e) =>
                                    setGradeDrafts((p) => ({
                                      ...p,
                                      [sub.id]: { ...draft, sharedResult: e.target.checked },
                                    }))
                                  }
                                />
                                Share score
                              </label>
                              <Button variant="secondary" disabled={reviewingId === sub.id} onClick={() => void handleReview(sub)}>
                                {reviewingId === sub.id ? "Saving..." : "Save grade"}
                              </Button>
                            </div>

                            {/* MC-083 & MC-087: Skipped vs technical interruption flags & targeted rubric correction */}
                            {Array.isArray(a.questionsJson) && a.questionsJson.length > 0 && (() => {
                              const qs = a.questionsJson
                              const subFlags = reviewFlagsBySub[sub.id] || {}
                              const flagEntries = Object.entries(subFlags)
                              const subRubricOpen = Boolean(rubricOpenBySub[sub.id])
                              const subMarks = rubricMarksBySub[sub.id] || {}
                              const subTargets = rubricTargetsBySub[sub.id] || {}
                              const subDiff = rubricDiffBySub[sub.id]
                              return (
                                <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted,#f8fafc)] p-3 space-y-2.5 text-xs">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-semibold text-[var(--ink)]">
                                        Question review flags
                                      </span>
                                      {flagEntries.length === 0 ? (
                                        <span className="text-[var(--muted)]">None flagged</span>
                                      ) : (
                                        flagEntries.map(([qKey, flag]) => (
                                          <Badge
                                            key={`${sub.id}-flag-${qKey}`}
                                            tone={flag.reason === "technical_interruption" ? "red" : "amber"}
                                          >
                                            Q{Number(qKey) + 1}:{" "}
                                            {flag.reason === "technical_interruption"
                                              ? `Technical interruption${
                                                  typeof flag.lastAnswerIndex === "number"
                                                    ? ` (retained option ${flag.lastAnswerIndex + 1})`
                                                    : ""
                                                }`
                                              : "Skipped"}
                                          </Badge>
                                        ))
                                      )}
                                    </div>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      onClick={() =>
                                        setRubricOpenBySub((prev) => ({
                                          ...prev,
                                          [sub.id]: !subRubricOpen,
                                        }))
                                      }
                                    >
                                      {subRubricOpen ? "Hide rubric & flags" : "Flags / Rubric correction"}
                                    </Button>
                                  </div>

                                  {subDiff && (
                                    <div className="rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] text-emerald-900">
                                      Targeted rubric update applied to{" "}
                                      <strong>
                                        Q{subDiff.updated.map((i) => i + 1).join(", Q")}
                                      </strong>{" "}
                                      · <strong>{subDiff.untouched}</strong> other question(s) left untouched.
                                    </div>
                                  )}

                                  {subRubricOpen && (
                                    <div className="space-y-2 border-t border-[var(--border)] pt-2">
                                      <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--muted)]">
                                        <label className="inline-flex items-center gap-1.5">
                                          Max marks/question
                                          <Input
                                            type="number"
                                            min={1}
                                            max={100}
                                            className="w-16 h-7 text-xs"
                                            value={rubricMaxBySub[sub.id] ?? "10"}
                                            onChange={(e) =>
                                              setRubricMaxBySub((prev) => ({
                                                ...prev,
                                                [sub.id]: e.target.value,
                                              }))
                                            }
                                          />
                                        </label>
                                        <Input
                                          className="flex-1 min-w-[180px] h-7 text-xs"
                                          placeholder="Rubric correction note (optional)"
                                          value={rubricNoteBySub[sub.id] ?? ""}
                                          onChange={(e) =>
                                            setRubricNoteBySub((prev) => ({
                                              ...prev,
                                              [sub.id]: e.target.value,
                                            }))
                                          }
                                        />
                                      </div>

                                      <div className="space-y-1.5">
                                        {qs.map((q, qIdx) => {
                                          const flag = subFlags[qIdx]
                                          const isTargeted = Boolean(subTargets[qIdx])
                                          return (
                                            <div
                                              key={q.id || `${sub.id}-rubric-q-${qIdx}`}
                                              className={`grid grid-cols-1 md:grid-cols-12 gap-2 items-center rounded-md border px-2.5 py-2 ${
                                                isTargeted
                                                  ? "border-sky-300 bg-sky-50/70"
                                                  : "border-[var(--border)] bg-white"
                                              }`}
                                            >
                                              <label className="md:col-span-5 flex items-center gap-2 text-xs text-[var(--ink)] cursor-pointer">
                                                <input
                                                  type="checkbox"
                                                  checked={isTargeted}
                                                  onChange={(e) =>
                                                    setRubricTargetsBySub((prev) => ({
                                                      ...prev,
                                                      [sub.id]: {
                                                        ...(prev[sub.id] || {}),
                                                        [qIdx]: e.target.checked,
                                                      },
                                                    }))
                                                  }
                                                />
                                                <span className="truncate">
                                                  <strong>Q{qIdx + 1}.</strong> {q.prompt}
                                                </span>
                                              </label>
                                              <div className="md:col-span-3">
                                                <select
                                                  aria-label={`Q${qIdx + 1} review flag`}
                                                  className="input h-7 py-0 text-xs w-full"
                                                  value={flag?.reason ?? ""}
                                                  onChange={(e) => {
                                                    const val = e.target.value as "" | ReviewFlagReason
                                                    if (!val) {
                                                      setQuestionReviewFlag(sub.id, qIdx, null)
                                                    } else {
                                                      setQuestionReviewFlag(sub.id, qIdx, {
                                                        reason: val,
                                                        lastAnswerIndex: flag?.lastAnswerIndex,
                                                        updatedAt: new Date().toISOString(),
                                                      })
                                                    }
                                                  }}
                                                >
                                                  <option value="">No flag (answered)</option>
                                                  <option value="skipped">Skipped by candidate</option>
                                                  <option value="technical_interruption">
                                                    Technical interruption
                                                  </option>
                                                </select>
                                              </div>
                                              <div className="md:col-span-2">
                                                <Input
                                                  type="number"
                                                  min={0}
                                                  placeholder="Mark"
                                                  className="h-7 text-xs"
                                                  aria-label={`Q${qIdx + 1} mark`}
                                                  value={subMarks[qIdx] ?? ""}
                                                  onChange={(e) =>
                                                    setRubricMarksBySub((prev) => ({
                                                      ...prev,
                                                      [sub.id]: {
                                                        ...(prev[sub.id] || {}),
                                                        [qIdx]: e.target.value,
                                                      },
                                                    }))
                                                  }
                                                />
                                              </div>
                                              <div className="md:col-span-2 text-right text-[11px] text-[var(--muted)]">
                                                {isTargeted ? "Will update" : "Untouched"}
                                              </div>
                                            </div>
                                          )
                                        })}
                                      </div>

                                      <div className="flex justify-end">
                                        <Button
                                          type="button"
                                          variant="secondary"
                                          onClick={() => applyTargetedRubricCorrection(sub)}
                                        >
                                          Apply to targeted question(s)
                                        </Button>
                                      </div>
                                    </div>
                                  )}
                                </div>
                              )
                            })()}
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {/* MC-084: Keyboard-only employer assessment preview modal */}
      <Modal
        open={Boolean(previewTarget)}
        onClose={() => setPreviewTarget(null)}
        title={previewTarget ? `Keyboard Preview · ${previewTarget.title}` : "Assessment Preview"}
      >
        {previewTarget && (() => {
          const qs = Array.isArray(previewTarget.questionsJson) ? previewTarget.questionsJson : []
          const totalQ = qs.length
          const answeredCount = qs.filter((_, idx) => typeof previewAnswers[idx] === "number").length
          const currentQ = totalQ > 0 ? qs[Math.min(previewStep, totalQ - 1)] : null
          return (
            <div className="space-y-4 text-xs">
              <p className="text-[var(--muted)]">
                Dry-run preview (nothing is submitted). Use <kbd className="rounded border px-1">Tab</kbd>,{" "}
                <kbd className="rounded border px-1">Arrow</kbd> keys, <kbd className="rounded border px-1">Enter</kbd>, and{" "}
                <kbd className="rounded border px-1">Esc</kbd> to complete, review, and submit without a pointer.
              </p>

              {previewMode === "question" && (
                <>
                  {totalQ > 0 && currentQ ? (
                    <fieldset className="rounded-lg border border-[var(--border)] p-4 space-y-3">
                      <legend className="text-xs font-semibold text-[var(--ink)] px-1">
                        Question {previewStep + 1} of {totalQ}
                      </legend>
                      <p className="text-sm font-medium text-[var(--ink)]">{currentQ.prompt}</p>
                      <div className="space-y-2">
                        {(currentQ.options || []).map((opt, oIdx) => (
                          <label
                            key={`preview-q${previewStep}-o${oIdx}`}
                            className="flex items-center gap-2 rounded-md border border-[var(--border)] px-3 py-2 cursor-pointer focus-within:ring-2 focus-within:ring-sky-500"
                          >
                            <input
                              type="radio"
                              name={`preview-q-${previewStep}`}
                              checked={previewAnswers[previewStep] === oIdx}
                              onChange={() =>
                                setPreviewAnswers((prev) => ({ ...prev, [previewStep]: oIdx }))
                              }
                            />
                            <span className="text-[var(--ink)]">{opt}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  ) : (
                    <label className="block space-y-1.5">
                      <span className="font-semibold text-[var(--ink)]">
                        Submission URL (preview — not submitted)
                      </span>
                      <Input
                        placeholder="https://github.com/example/solution"
                        value={previewUrlDraft}
                        onChange={(e) => setPreviewUrlDraft(e.target.value)}
                      />
                    </label>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={totalQ === 0 || previewStep === 0}
                      onClick={() => setPreviewStep((s) => Math.max(0, s - 1))}
                    >
                      Previous
                    </Button>
                    <div className="flex items-center gap-2">
                      {totalQ > 0 && previewStep < totalQ - 1 ? (
                        <Button
                          type="button"
                          onClick={() => setPreviewStep((s) => Math.min(totalQ - 1, s + 1))}
                        >
                          Next question
                        </Button>
                      ) : (
                        <Button type="button" onClick={() => setPreviewMode("review")}>
                          Review answers
                        </Button>
                      )}
                    </div>
                  </div>
                </>
              )}

              {previewMode === "review" && (
                <div className="space-y-3">
                  <div className="rounded-lg border border-[var(--border)] p-3 space-y-2">
                    <p className="font-semibold text-[var(--ink)]">
                      Review before submit ({totalQ > 0 ? `${answeredCount}/${totalQ} answered` : previewUrlDraft ? "URL provided" : "No URL entered"})
                    </p>
                    {totalQ > 0 ? (
                      <ul className="space-y-1.5">
                        {qs.map((q, idx) => {
                          const picked = previewAnswers[idx]
                          const pickedLabel =
                            typeof picked === "number" ? q.options?.[picked] ?? `Option ${picked + 1}` : null
                          return (
                            <li
                              key={`preview-summary-${idx}`}
                              className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border)] pb-1.5 last:border-b-0"
                            >
                              <span className="text-[var(--ink)]">
                                <strong>Q{idx + 1}.</strong> {q.prompt}
                              </span>
                              <div className="flex items-center gap-2">
                                <Badge tone={pickedLabel ? "green" : "amber"}>
                                  {pickedLabel ? pickedLabel : "Skipped"}
                                </Badge>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  onClick={() => {
                                    setPreviewStep(idx)
                                    setPreviewMode("question")
                                  }}
                                >
                                  Edit Q{idx + 1}
                                </Button>
                              </div>
                            </li>
                          )
                        })}
                      </ul>
                    ) : (
                      <p className="text-[var(--muted)]">
                        URL: {previewUrlDraft.trim() || "(empty)"}
                      </p>
                    )}
                  </div>

                  <div className="flex justify-between gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => setPreviewMode("question")}
                    >
                      Back
                    </Button>
                    <Button type="button" onClick={() => setPreviewMode("done")}>
                      Submit preview
                    </Button>
                  </div>
                </div>
              )}

              {previewMode === "done" && (
                <div className="space-y-3">
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-900">
                    <p className="font-semibold">Preview complete (not saved)</p>
                    <p className="mt-1">
                      {totalQ > 0
                        ? `Completed ${answeredCount} of ${totalQ} questions via keyboard dry-run.`
                        : "URL submission dry-run completed."}
                    </p>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setPreviewStep(0)
                        setPreviewAnswers({})
                        setPreviewUrlDraft("")
                        setPreviewMode("question")
                      }}
                    >
                      Restart preview
                    </Button>
                    <Button type="button" onClick={() => setPreviewTarget(null)}>
                      Close
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )
        })()}
      </Modal>

      {/* MC-086: Approved single-attempt time extension modal */}
      <Modal
        open={Boolean(extModalSub)}
        onClose={() => setExtModalSub(null)}
        title={`Time Extension · ${extModalSub?.candidate?.user?.fullName || "Candidate"}`}
        footer={
          <>
            <Button variant="secondary" onClick={() => setExtModalSub(null)}>Cancel</Button>
            <Button type="submit" form="time-extension-form" disabled={!extReason.trim() || extMinutes <= 0}>
              Grant Extension
            </Button>
          </>
        }
      >
        <form id="time-extension-form" onSubmit={handleSaveTimeExtension} className="space-y-3 text-xs">
          <p className="text-[var(--muted)]">
            Extends only this candidate&apos;s attempt; all other candidates&apos; deadlines remain unchanged (local).
          </p>
          <label className="block font-semibold text-[var(--ink)]">
            Extra Minutes
            <Input
              type="number"
              min={1}
              max={180}
              value={extMinutes}
              onChange={(e) => setExtMinutes(Number(e.target.value) || 0)}
              className="mt-1"
              required
            />
          </label>
          <label className="block font-semibold text-[var(--ink)]">
            Reason (required)
            <Input
              value={extReason}
              onChange={(e) => setExtReason(e.target.value)}
              placeholder="e.g. Approved accessibility accommodation"
              className="mt-1"
              required
            />
          </label>
          <label className="block font-semibold text-[var(--ink)]">
            Approved By
            <Input
              value={extApprover}
              onChange={(e) => setExtApprover(e.target.value)}
              placeholder="e.g. Hiring Manager"
              className="mt-1"
            />
          </label>
        </form>
      </Modal>

      {/* MC-090: Consent-based result sharing modal */}
      <Modal
        open={Boolean(shareModalSub)}
        onClose={() => setShareModalSub(null)}
        title="Share Eligible Assessment Result"
        footer={
          <>
            <Button variant="secondary" onClick={() => setShareModalSub(null)}>Cancel</Button>
            <Button
              type="submit"
              form="share-assessment-form"
              disabled={!shareTargetJob.trim() || !shareConsent}
            >
              Confirm &amp; Share
            </Button>
          </>
        }
      >
        <form id="share-assessment-form" onSubmit={handleShareAssessmentResult} className="space-y-3 text-xs">
          <p className="text-[var(--muted)]">
            Reuse applies only to matching assessment versions ({shareModalSub?.revisionHash || "current version"}) within the {REUSE_VALIDITY_DAYS}-day validity period (local consent record).
          </p>
          <label className="block font-semibold text-[var(--ink)]">
            Target Job / Role
            <Input
              value={shareTargetJob}
              onChange={(e) => setShareTargetJob(e.target.value)}
              placeholder="e.g. Senior Frontend Engineer"
              className="mt-1"
              required
            />
          </label>
          <label className="flex items-start gap-2 text-[var(--ink)] cursor-pointer">
            <input
              type="checkbox"
              checked={shareConsent}
              onChange={(e) => setShareConsent(e.target.checked)}
              className="mt-0.5"
            />
            <span>I consent to share this graded result with the selected job&apos;s hiring team.</span>
          </label>
        </form>
      </Modal>
    </div>
  )
}

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  FileText,
  Lock,
  LogIn,
  MailCheck,
  MapPin,
  Repeat,
  Sparkles,
  Tag,
} from "lucide-react"
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui"
import { DetailPageSkeleton } from "../components/MotionPrimitives"
import { useAuth } from "../context/AuthContext"
import { normalizeCustomFields, answerIssue, applicationEmail } from "../../server/src/lib/publicApplication"
import { salaryLabel as formatSalary, type PayPeriod } from "../../server/src/lib/jobCompensation"
export type { CustomFieldDef } from "../../server/src/lib/publicApplication"
import { useAppState } from "../context/AppStateContext"
import { notifyPortalChange } from "../context/portalResources"
import { fetchWithTimeout } from "../lib/apiClient"
import { ScreeningQuestions, useScreeningAnswers } from "../components/ScreeningQuestions"

function isTailoredForDifferentOrg(tailoredCompany: string | undefined, targetCompany: string): boolean {
  const tailored = (tailoredCompany || "").trim().toLowerCase()
  const target = targetCompany.trim().toLowerCase()
  if (!tailored || !target) return false
  return !tailored.includes(target) && !target.includes(tailored)
}

const DRAFT_TTL_MS = 24 * 60 * 60 * 1000 // 24 hours


interface PublicJobDetail {
  id: string
  title: string
  department?: string
  location?: string
  workMode?: string
  payPeriod?: PayPeriod | null
  salaryMin?: number
  salaryMax?: number
  salaryDisplay?: string
  experience?: string
  openings?: number
  description?: string
  skills?: string[]
  customFieldsJson?: unknown
  screeningQuestions?: string[]
  organization?: { id: string; name: string; industry?: string }
  organizationName?: string
}

interface ApplySuccessPayload {
  trackingId: string
  applicationId?: string
  stage?: string
  message?: string
  reusedReceipt?: boolean
  receiptEmail?: string
  accountLoginEmail?: string
}

interface CustomFieldSnapshot {
  label: string
  type?: string
}

function makeVerificationCode(): string {
  return String(Math.floor(100000 + Math.random() * 900000))
}

interface CachedApplyReceipt {
  idempotencyKey: string
  trackingId: string
  applicationId?: string
  stage: string
  submittedAt: string
  email: string
  jobTitle?: string
  companyName?: string
}

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID()
  }
  return `mc_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}


export function PublicApplyPage() {
  const { jobId } = useParams<{ jobId: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { resumeVersions } = useAppState("resumes")
  const [selectedResumeId, setSelectedResumeId] = useState("")
  const [confirmTailoredMismatch, setConfirmTailoredMismatch] = useState(false)

  useEffect(() => {
    if (resumeVersions.length === 0) return
    setSelectedResumeId((prev) =>
      prev && resumeVersions.some((r) => r.id === prev)
        ? prev
        : resumeVersions.find((r) => r.isDefault)?.id || resumeVersions[0]?.id || "",
    )
  }, [resumeVersions])

  const selectedResume = resumeVersions.find((r) => r.id === selectedResumeId) || resumeVersions.find((r) => r.isDefault) || resumeVersions[0] || null

  const [job, setJob] = useState<PublicJobDetail | null>(null)
  const screening = useScreeningAnswers(jobId, job?.screeningQuestions)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState("")

  const [fullName, setFullName] = useState("")
  const [email, setEmail] = useState("")
  const [phone, setPhone] = useState("")
  const [city, setCity] = useState("")
  const [skillsInput, setSkillsInput] = useState("")
  const [coverNote, setCoverNote] = useState("")
  const [referralCode, setReferralCode] = useState(() => searchParams.get("ref") || "")
  const [customAnswers, setCustomAnswers] = useState<Record<string, string | boolean>>({})

  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState("")
  const [jobClosedError, setJobClosedError] = useState<string | null>(null)
  const [answersCopied, setAnswersCopied] = useState(false)
  const [showCopyText, setShowCopyText] = useState(false)
  const [submitted, setSubmitted] = useState<ApplySuccessPayload | null>(null)
  const [copied, setCopied] = useState(false)

  // MC-134: track question wording changes between saved draft and current job
  const [changedCustomFields, setChangedCustomFields] = useState<Record<string, string>>({})
  const [changedScreeningLabels, setChangedScreeningLabels] = useState<Record<number, string>>({})
  const pendingDraftRef = useRef<Record<string, unknown> | null>(null)
  const reconciledJobRef = useRef<string | null>(null)

  // MC-135: collapsible question sections so missing-input links can expand & focus them
  const [screeningSectionOpen, setScreeningSectionOpen] = useState(true)
  const [customSectionOpen, setCustomSectionOpen] = useState(true)

  // MC-136: alternate contact email ownership confirmation (local-only preview)
  const [altEmailCodeSent, setAltEmailCodeSent] = useState("")
  const [altEmailCodeInput, setAltEmailCodeInput] = useState("")
  const [verifiedAltEmail, setVerifiedAltEmail] = useState("")
  const [altEmailError, setAltEmailError] = useState("")

  // MC-138: local-only reusable answers opted in by the candidate per question
  const reusableStorageKey = `mc_reusable_answers_${user?.id ?? "anon"}`
  type ReusableAnswerEntry = {
    label: string
    value: string
    sourceCompany: string
    updatedAt: string
  }
  const [reusableAnswers, setReusableAnswers] = useState<Record<string, ReusableAnswerEntry>>(() => {
    try {
      const raw = localStorage.getItem(reusableStorageKey)
      if (!raw) return {}
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === "object" ? (parsed as Record<string, ReusableAnswerEntry>) : {}
    } catch {
      return {}
    }
  })
  const [allowReuseCustom, setAllowReuseCustom] = useState<Record<string, boolean>>({})
  const [allowReuseScreening, setAllowReuseScreening] = useState<Record<number, boolean>>({})

  // MC-140: recruiter-order application preview modal
  const [previewOpen, setPreviewOpen] = useState(false)

  // MC-159: read private labels saved in the Résumé Vault so identical filenames stay distinguishable
  const resumePrivateLabels = useMemo<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(`mc_resume_private_labels_${user?.id ?? "anon"}`)
      if (!raw) return {}
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === "object" ? (parsed as Record<string, string>) : {}
    } catch {
      return {}
    }
  }, [user?.id])

  useEffect(() => {
    try {
      const raw = localStorage.getItem(reusableStorageKey)
      setReusableAnswers(raw ? (JSON.parse(raw) as Record<string, ReusableAnswerEntry>) : {})
    } catch {
      setReusableAnswers({})
    }
  }, [reusableStorageKey])

  const normalizeQuestionKey = (label: string) => label.trim().toLowerCase().replace(/\s+/g, " ")

  const saveReusableAnswerChoice = (
    label: string,
    value: string,
    allowed: boolean,
    orgName: string,
  ) => {
    const qKey = normalizeQuestionKey(label)
    if (!qKey) return
    setReusableAnswers((prev) => {
      const next = { ...prev }
      if (allowed && value.trim()) {
        next[qKey] = {
          label,
          value: value.trim(),
          sourceCompany: orgName,
          updatedAt: new Date().toISOString(),
        }
      } else {
        delete next[qKey]
      }
      try {
        localStorage.setItem(reusableStorageKey, JSON.stringify(next))
      } catch {
        // ignore storage quota errors
      }
      return next
    })
  }

  const [restoredFromAnon, setRestoredFromAnon] = useState(false)

  const accountEmail = (user?.email || "").trim().toLowerCase()
  const normalizedInputEmail = email.trim().toLowerCase()
  const usingAlternateEmail = Boolean(
    accountEmail && normalizedInputEmail && normalizedInputEmail !== accountEmail,
  )
  const alternateEmailVerified = Boolean(
    usingAlternateEmail && verifiedAltEmail && verifiedAltEmail === normalizedInputEmail,
  )

  useEffect(() => {
    if (!user?.email) return
    setEmail((prev) => (prev.trim() ? prev : user.email))
  }, [user?.email])

  useEffect(() => {
    if (!usingAlternateEmail || verifiedAltEmail !== normalizedInputEmail) {
      setAltEmailError("")
    }
  }, [usingAlternateEmail, normalizedInputEmail, verifiedAltEmail])

  const draftKey = jobId ? `mc_apply_draft_${user?.id ?? "anon"}_${jobId}` : ""
  const receiptKey = jobId ? `mc_apply_receipt_${user?.id ?? "anon"}_${jobId}` : ""
  const idemStorageKey = jobId ? `mc_apply_idem_${user?.id ?? "anon"}_${jobId}` : ""
  const [cachedReceipt, setCachedReceipt] = useState<CachedApplyReceipt | null>(null)
  const restoredKeyRef = useRef<string | null>(null)

  useEffect(() => {
    if (!receiptKey) {
      setCachedReceipt(null)
      return
    }
    try {
      const raw = sessionStorage.getItem(receiptKey)
      if (!raw) {
        setCachedReceipt(null)
        return
      }
      const parsed = JSON.parse(raw) as CachedApplyReceipt
      if (parsed && typeof parsed.trackingId === "string" && parsed.trackingId) {
        setCachedReceipt(parsed)
      }
    } catch {
      setCachedReceipt(null)
    }
  }, [receiptKey])

  const getOrCreateIdempotencyKey = (): string => {
    if (!idemStorageKey) return makeIdempotencyKey()
    try {
      const existing = sessionStorage.getItem(idemStorageKey)
      if (existing) return existing
      const next = makeIdempotencyKey()
      sessionStorage.setItem(idemStorageKey, next)
      return next
    } catch {
      return makeIdempotencyKey()
    }
  }

  const handleDiscardDraft = () => {
    if (draftKey) {
      try {
        sessionStorage.removeItem(draftKey)
        localStorage.removeItem(draftKey)
      } catch {
        // ignore
      }
    }
    pendingDraftRef.current = null
    setFullName("")
    setEmail(user?.email || "")
    setPhone("")
    setCity("")
    setSkillsInput("")
    setCoverNote("")
    setCustomAnswers({})
    setChangedCustomFields({})
    setChangedScreeningLabels({})
    setAltEmailCodeSent("")
    setAltEmailCodeInput("")
    setVerifiedAltEmail("")
    setAltEmailError("")
    screening.replaceAnswers({})
    if (!searchParams.get("ref")) setReferralCode("")
  }

  useEffect(() => {
    const refParam = searchParams.get("ref")
    if (refParam) setReferralCode(refParam)
  }, [searchParams])

  useEffect(() => {
    if (!draftKey || restoredKeyRef.current === draftKey) return
    restoredKeyRef.current = draftKey
    try {
      // Remove any legacy localStorage draft that may contain PII
      localStorage.removeItem(draftKey)
    } catch {
      // Ignore storage errors
    }
    try {
      // MC-137: when signed in, fall back to the anonymous draft for this same job so answers survive sign-in
      let raw = sessionStorage.getItem(draftKey)
      const anonKey = jobId ? `mc_apply_draft_anon_${jobId}` : ""
      let fromAnon = false
      if (!raw && user?.id && anonKey && anonKey !== draftKey) {
        raw = sessionStorage.getItem(anonKey)
        fromAnon = Boolean(raw)
      }
      if (!raw) return
      const draft = JSON.parse(raw) as Record<string, unknown>
      if (!draft || typeof draft !== "object") return
      if (typeof draft.savedAt === "number" && Date.now() - draft.savedAt > DRAFT_TTL_MS) {
        sessionStorage.removeItem(fromAnon ? anonKey : draftKey)
        return
      }
      if (typeof draft.fullName === "string") setFullName(draft.fullName)
      if (typeof draft.city === "string") setCity(draft.city)
      if (typeof draft.skills === "string") setSkillsInput(draft.skills)
      if (typeof draft.coverNote === "string") setCoverNote(draft.coverNote)
      if (typeof draft.referralCode === "string" && !searchParams.get("ref")) {
        setReferralCode(draft.referralCode)
      }
      if (draft.formAnswers && typeof draft.formAnswers === "object" && !Array.isArray(draft.formAnswers)) {
        const cleaned: Record<string, string | boolean> = {}
        for (const [k, v] of Object.entries(draft.formAnswers as Record<string, unknown>)) {
          if (typeof v === "string" || typeof v === "boolean") cleaned[k] = v
        }
        setCustomAnswers(cleaned)
      }
      if (fromAnon && anonKey) {
        try {
          sessionStorage.setItem(draftKey, raw)
          sessionStorage.removeItem(anonKey)
        } catch {
          // ignore storage errors
        }
        setRestoredFromAnon(true)
      }
      pendingDraftRef.current = draft
      reconciledJobRef.current = null
    } catch {
      // Ignore malformed or unavailable sessionStorage
    }
  }, [draftKey, jobId, user?.id, searchParams])

  const customFields = useMemo(
    () => normalizeCustomFields(job?.customFieldsJson),
    [job?.customFieldsJson],
  )

  // MC-134: once job loads, compare saved draft question snapshots against current wording
  useEffect(() => {
    if (!job || !pendingDraftRef.current) return
    const reconcileToken = `${draftKey}:${job.id}`
    if (reconciledJobRef.current === reconcileToken) return
    reconciledJobRef.current = reconcileToken

    const draft = pendingDraftRef.current
    const savedSnapshots =
      draft.customFieldSnapshots && typeof draft.customFieldSnapshots === "object" && !Array.isArray(draft.customFieldSnapshots)
        ? (draft.customFieldSnapshots as Record<string, CustomFieldSnapshot>)
        : null
    const savedAnswers =
      draft.formAnswers && typeof draft.formAnswers === "object" && !Array.isArray(draft.formAnswers)
        ? (draft.formAnswers as Record<string, unknown>)
        : null

    if (savedSnapshots && savedAnswers) {
      const nextCustomChanges: Record<string, string> = {}
      const preservedAnswers: Record<string, string | boolean> = {}
      for (const field of customFields) {
        const key = field.key || field.label
        const prevSnap = savedSnapshots[key]
        const prevVal = savedAnswers[key]
        const wordingChanged = Boolean(
          prevSnap && (prevSnap.label !== field.label || (prevSnap.type && prevSnap.type !== field.type)),
        )
        if (wordingChanged) {
          nextCustomChanges[key] = prevSnap.label
          // Clear only the changed question so unchanged answers survive
        } else if (typeof prevVal === "string" || typeof prevVal === "boolean") {
          preservedAnswers[key] = prevVal
        }
      }
      if (Object.keys(nextCustomChanges).length > 0) {
        setChangedCustomFields(nextCustomChanges)
        setCustomAnswers(preservedAnswers)
        setCustomSectionOpen(true)
      }
    }

    const savedScreeningLabels = Array.isArray(draft.screeningLabels)
      ? draft.screeningLabels.map((item) => String(item).trim())
      : null
    const savedScreeningAnswers =
      draft.screeningAnswers && typeof draft.screeningAnswers === "object" && !Array.isArray(draft.screeningAnswers)
        ? (draft.screeningAnswers as Record<string, unknown>)
        : null

    if (savedScreeningLabels && savedScreeningAnswers && screening.labels.length > 0) {
      const nextScreeningChanges: Record<number, string> = {}
      const restoredScreeningValues: Record<number, string> = {}
      screening.labels.forEach((currentLabel, idx) => {
        const savedLabel = savedScreeningLabels[idx]
        const savedVal = savedScreeningAnswers[String(idx)]
        if (typeof savedLabel === "string" && savedLabel && savedLabel !== currentLabel) {
          nextScreeningChanges[idx] = savedLabel
        } else if (typeof savedVal === "string" && savedVal) {
          restoredScreeningValues[idx] = savedVal
        }
      })
      screening.replaceAnswers(restoredScreeningValues)
      if (Object.keys(nextScreeningChanges).length > 0) {
        setChangedScreeningLabels(nextScreeningChanges)
        setScreeningSectionOpen(true)
      }
    } else if (savedScreeningAnswers && screening.labels.length > 0) {
      const restoredScreeningValues: Record<number, string> = {}
      screening.labels.forEach((_, idx) => {
        const savedVal = savedScreeningAnswers[String(idx)]
        if (typeof savedVal === "string" && savedVal) {
          restoredScreeningValues[idx] = savedVal
        }
      })
      if (Object.keys(restoredScreeningValues).length > 0) {
        screening.replaceAnswers(restoredScreeningValues)
      }
    }
  }, [job, draftKey, customFields, screening.labels.join("\n")])

  useEffect(() => {
    if (!draftKey || restoredKeyRef.current !== draftKey || submitted) return
    const hasScreeningEdits = Object.values(screening.values).some((v) => v && v.trim().length > 0)
    const hasEdits = Boolean(
      fullName ||
        city ||
        skillsInput ||
        coverNote ||
        referralCode ||
        hasScreeningEdits ||
        Object.keys(customAnswers).length > 0,
    )
    if (!hasEdits) {
      try {
        sessionStorage.removeItem(draftKey)
      } catch {
        // ignore storage errors
      }
      return
    }
    try {
      const customFieldSnapshots: Record<string, CustomFieldSnapshot> = {}
      for (const field of customFields) {
        const key = field.key || field.label
        customFieldSnapshots[key] = { label: field.label, type: field.type }
      }
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({
          savedAt: Date.now(),
          fullName,
          city,
          skills: skillsInput,
          coverNote,
          formAnswers: customAnswers,
          customFieldSnapshots,
          screeningLabels: screening.labels,
          screeningAnswers: screening.values,
          referralCode,
        }),
      )
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [
    draftKey,
    submitted,
    fullName,
    city,
    skillsInput,
    coverNote,
    customAnswers,
    customFields,
    screening.labels,
    screening.values,
    referralCode,
  ])

  useEffect(() => {
    if (!jobId) {
      setLoadError("No job ID was provided.")
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    setLoadError("")

    void (async () => {
      try {
        const res = await fetchWithTimeout(`/api/public/jobs/${encodeURIComponent(jobId)}`)
        if (!res.ok) {
          if (active) setLoadError("This job opening is unavailable or no longer accepting applications.")
          return
        }
        const data = (await res.json()) as { job?: PublicJobDetail } & Partial<PublicJobDetail>
        const resolved = data.job ?? (data.id ? (data as PublicJobDetail) : null)
        if (!resolved) {
          if (active) setLoadError("Job details could not be parsed.")
          return
        }
        if (active) setJob(resolved)
      } catch {
        if (active) setLoadError("Unable to load job details right now. Please try again.")
      } finally {
        if (active) setLoading(false)
      }
    })()

    return () => {
      active = false
    }
  }, [jobId])

  const companyName = job?.organization?.name || job?.organizationName || "Hiring Organization"
  const tailoredMismatch = Boolean(
    selectedResume && isTailoredForDifferentOrg(selectedResume.tailoredCompany, companyName),
  )

  const changedQuestionCount =
    Object.keys(changedCustomFields).filter((k) => {
      const val = customAnswers[k]
      return typeof val === "boolean" ? !val : !String(val ?? "").trim()
    }).length +
    Object.keys(changedScreeningLabels).filter((idx) => {
      const val = screening.values[Number(idx)]
      return !String(val ?? "").trim()
    }).length

  // MC-135: final list of missing required inputs with direct links that expand sections and focus fields
  const missingInputs = useMemo(() => {
    const items: Array<{ id: string; label: string; section: "details" | "screening" | "custom" | "resume" | "altEmail" }> = []
    if (!fullName.trim()) {
      items.push({ id: "apply-field-full-name", label: "Full Name", section: "details" })
    }
    if (!applicationEmail.test(email.trim()) || email.trim().length > 254) {
      items.push({ id: "apply-field-email", label: email.trim() ? "Enter a valid email address" : "Email Address", section: "details" })
    } else if (usingAlternateEmail && !alternateEmailVerified) {
      items.push({
        id: "apply-alt-email-code",
        label: `Verify contact email (${email.trim()})`,
        section: "altEmail",
      })
    }
    screening.labels.forEach((question, idx) => {
      if (!(screening.values[idx] || "").trim()) {
        items.push({
          id: `apply-screening-${idx}`,
          label: `Screening: ${question.length > 48 ? `${question.slice(0, 48)}…` : question}`,
          section: "screening",
        })
      }
    })
    customFields.forEach((field) => {
      const key = field.key || field.label
      const issue = answerIssue(field, customAnswers[key])
      if (issue) {
        items.push({
          id: `apply-custom-${key}`,
          label: issue,
          section: "custom",
        })
      }
    })
    if (tailoredMismatch && !confirmTailoredMismatch) {
      items.push({
        id: "apply-confirm-tailored",
        label: `Confirm résumé tailored for ${selectedResume?.tailoredCompany}`,
        section: "resume",
      })
    }
    return items
  }, [
    fullName,
    email,
    usingAlternateEmail,
    alternateEmailVerified,
    screening.labels,
    screening.values,
    customFields,
    customAnswers,
    tailoredMismatch,
    confirmTailoredMismatch,
    selectedResume?.tailoredCompany,
  ])

  const jumpToMissingInput = (item: { id: string; section: "details" | "screening" | "custom" | "resume" | "altEmail" }) => {
    if (item.section === "screening") setScreeningSectionOpen(true)
    if (item.section === "custom") setCustomSectionOpen(true)
    setTimeout(() => {
      const el = document.getElementById(item.id)
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" })
        el.focus()
      }
    }, 30)
  }

  const handleSendAltEmailCode = () => {
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setAltEmailError("Enter a valid contact email address first.")
      return
    }
    const code = makeVerificationCode()
    setAltEmailCodeSent(code)
    setAltEmailCodeInput("")
    setAltEmailError("")
  }

  const handleVerifyAltEmailCode = () => {
    if (!altEmailCodeSent) {
      setAltEmailError("Request a verification code first.")
      return
    }
    if (altEmailCodeInput.trim() !== altEmailCodeSent) {
      setAltEmailError("Code does not match. Check the local preview code shown above.")
      return
    }
    setVerifiedAltEmail(normalizedInputEmail)
    setAltEmailError("")
  }

  const handleCopyTracking = async () => {
    if (!submitted?.trackingId) return
    try {
      await navigator.clipboard.writeText(submitted.trackingId)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard unavailable
    }
  }

  const buildRecoverableAnswersText = () => {
    const lines: string[] = [
      `Application Draft — ${job?.title || "Role"} at ${companyName}`,
      "",
    ]
    if (fullName.trim()) lines.push(`Full Name: ${fullName.trim()}`)
    if (email.trim()) lines.push(`Email: ${email.trim()}`)
    if (phone.trim()) lines.push(`Phone: ${phone.trim()}`)
    if (city.trim()) lines.push(`City: ${city.trim()}`)
    if (skillsInput.trim()) lines.push(`Skills: ${skillsInput.trim()}`)
    if (referralCode.trim()) lines.push(`Referral Code: ${referralCode.trim()}`)
    if (selectedResume) lines.push(`Résumé: ${selectedResume.title} (${selectedResume.fileName})`)
    screening.labels.forEach((label, idx) => {
      const ans = screening.answers[idx]
      if (ans && ans.trim()) lines.push(`${label}: ${ans.trim()}`)
    })
    for (const field of customFields) {
      const key = field.key || field.label
      const val = customAnswers[key]
      if (val !== undefined && val !== "" && val !== false) {
        lines.push(`${field.label}: ${typeof val === "boolean" ? "Yes" : String(val).trim()}`)
      }
    }
    if (coverNote.trim()) {
      lines.push("", "Cover Note:", coverNote.trim())
    }
    return lines.join("\n")
  }

  const handleCopyAnswers = async () => {
    const text = buildRecoverableAnswersText()
    try {
      await navigator.clipboard.writeText(text)
      setAnswersCopied(true)
      setTimeout(() => setAnswersCopied(false), 2500)
    } catch {
      setShowCopyText(true)
    }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!job || submitting) return
    setSubmitError("")
    if (missingInputs.length) {
      jumpToMissingInput(missingInputs[0])
      return
    }

    const skills = skillsInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)

    // MC-132: if a prior submission receipt exists in this session for the same email, return it instead of double-submitting
    const normalizedEmail = email.trim().toLowerCase()
    if (cachedReceipt && cachedReceipt.trackingId && cachedReceipt.email === normalizedEmail) {
      setSubmitted({
        trackingId: cachedReceipt.trackingId,
        applicationId: cachedReceipt.applicationId,
        stage: cachedReceipt.stage || "Applied",
        message: "Returned your prior submission receipt — no duplicate application was sent.",
        reusedReceipt: true,
      })
      return
    }

    const idempotencyKey = getOrCreateIdempotencyKey()

    setSubmitting(true)
    try {
      const res = await fetchWithTimeout("/api/public/apply", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          jobId: job.id,
          idempotencyKey,
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim() || undefined,
          city: city.trim() || undefined,
          skills,
          coverNote: coverNote.trim() || undefined,
          formAnswersJson: customAnswers,
          screeningAnswers: screening.answers,
          referralCode: referralCode.trim() || undefined,
        }),
      })

      const payload = (await res.json().catch(() => ({}))) as {
        error?: string
        trackingId?: string
        application?: { id?: string; trackingId?: string; stage?: string }
      }

      if (!res.ok) {
        const message = payload.error || `Application could not be submitted (${res.status}).`
        const isClosed =
          res.status === 404 ||
          res.status === 410 ||
          /no longer accepting|closed|no remaining openings|deadline.*passed|filled/i.test(message)
        if (isClosed) {
          setJobClosedError(message)
          setSubmitError("")
        } else {
          setJobClosedError(null)
          setSubmitError(message)
        }
        return
      }

      if (draftKey) {
        try {
          sessionStorage.removeItem(draftKey)
          localStorage.removeItem(draftKey)
        } catch {
          // Ignore storage errors
        }
      }

      notifyPortalChange("APPLICATION")
      const trackingId = payload.trackingId || payload.application?.trackingId || ""
      const stage = payload.application?.stage || "Applied"
      if (trackingId && receiptKey) {
        const receipt: CachedApplyReceipt = {
          idempotencyKey,
          trackingId,
          applicationId: payload.application?.id,
          stage,
          submittedAt: new Date().toISOString(),
          email: normalizedEmail,
          jobTitle: job.title,
          companyName,
        }
        try {
          sessionStorage.setItem(receiptKey, JSON.stringify(receipt))
        } catch {
          // ignore storage quota errors
        }
        setCachedReceipt(receipt)
      }
      setSubmitted({
        trackingId,
        applicationId: payload.application?.id,
        stage,
        receiptEmail: email.trim(),
        accountLoginEmail: usingAlternateEmail ? user?.email : undefined,
      })
    } catch {
      if (cachedReceipt?.trackingId && cachedReceipt.email === normalizedEmail) {
        setSubmitted({
          trackingId: cachedReceipt.trackingId,
          applicationId: cachedReceipt.applicationId,
          stage: cachedReceipt.stage || "Applied",
          message: "Connection interrupted — showing your prior submission receipt for this role.",
          reusedReceipt: true,
        })
        return
      }
      setSubmitError(
        "Network error while submitting your application. Retrying will reuse the same idempotency key so your submission is not duplicated.",
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-4xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => navigate(job ? `/jobs/${job.id}` : "/")}
            className="flex items-center gap-2 text-sm font-semibold text-slate-700 hover:text-blue-700 cursor-pointer"
          >
            <ArrowLeft size={16} /> {job ? "Back to job details" : "Back to jobs"}
          </button>
          <div className="flex items-center gap-4">
            <Link to="/status" className="text-xs font-semibold text-slate-600 hover:text-blue-700">
              Track Status
            </Link>
            <Link to="/" className="inline-flex items-center gap-2 text-sm font-extrabold tracking-tight text-slate-900 no-underline">
              <img
                src={`${import.meta.env.BASE_URL}makerscorner-logo.png`}
                alt="MakersCorner"
                width={24}
                height={24}
                loading="lazy"
                decoding="async"
                className="w-6 h-6 rounded-md bg-white border border-slate-200/80 p-0.5 object-contain"
              />
              <span className="hidden sm:inline">Makers<span className="text-blue-600">Corner</span></span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 space-y-6">
        {loading && <DetailPageSkeleton twoColumn={false} />}

        {!loading && loadError && (
          <Card className="p-8 space-y-3">
            <h1 className="text-lg font-bold text-slate-900">{loadError}</h1>
            <p className="text-sm text-slate-600">
              Explore active openings on MakersCorner or check an existing application status.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Button onClick={() => navigate("/")}>Browse Open Roles</Button>
              <Button variant="secondary" onClick={() => navigate("/status")}>
                Track Existing Application
              </Button>
            </div>
          </Card>
        )}

        {!loading && job && submitted && (
          <Card className="p-8 space-y-6 border-emerald-200 bg-white">
            <div className="flex items-start gap-4">
              <div className="h-12 w-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <CheckCircle2 size={26} />
              </div>
              <div className="space-y-1">
                <Badge tone="green">
                  {submitted.reusedReceipt ? "Prior Submission Receipt" : "Application Received"}
                </Badge>
                <h1 className="text-2xl font-extrabold text-slate-900">
                  You applied for {job.title}
                </h1>
                <p className="text-sm text-slate-600">
                  {submitted.message
                    ? submitted.message
                    : (
                      <>
                        Your application to <span className="font-semibold text-slate-800">{companyName}</span>{" "}
                        has been recorded and scored for the hiring team.
                      </>
                    )}
                </p>
              </div>
            </div>

            {submitted.receiptEmail && submitted.accountLoginEmail && (
              <div className="rounded-xl border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-900 flex items-start gap-2">
                <MailCheck size={15} className="shrink-0 mt-0.5 text-blue-700" />
                <span>
                  Application receipt recorded for{" "}
                  <strong className="font-semibold">{submitted.receiptEmail}</strong> (verified contact address). Your account login{" "}
                  <strong className="font-semibold">{submitted.accountLoginEmail}</strong> was not changed.
                </span>
              </div>
            )}

            {submitted.trackingId && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                    Your Application Tracking ID
                  </p>
                  <p className="text-2xl font-mono font-extrabold tracking-tight text-slate-900 mt-1">
                    {submitted.trackingId}
                  </p>
                  <p className="text-xs text-slate-500 mt-1">
                    Save this ID to check your live hiring stage anytime without signing in.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" onClick={handleCopyTracking}>
                    {copied ? <Check size={15} /> : <Copy size={15} />}
                    {copied ? "Copied" : "Copy ID"}
                  </Button>
                  <Link
                    to={`/status/${encodeURIComponent(submitted.trackingId)}`}
                    className="btn btn-primary inline-flex items-center gap-1.5"
                  >
                    Track Status <ArrowRight size={15} />
                  </Link>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <Link to="/" className="text-sm font-semibold text-blue-600 hover:underline">
                Browse more open roles
              </Link>
              <Link to="/refer" className="text-sm font-semibold text-slate-600 hover:text-slate-900">
                Know someone else? Refer a candidate
              </Link>
            </div>
          </Card>
        )}

        {!loading && job && !submitted && (
          <>
            <Card className="p-6 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                {job.department && <Badge tone="blue">{job.department}</Badge>}
                {job.workMode && <Badge tone="neutral">{job.workMode}</Badge>}
                {job.experience && <Badge tone="purple">{job.experience}</Badge>}
                <Badge tone="green">Guest Quick Apply</Badge>
              </div>
              <h1 className="text-2xl font-extrabold tracking-tight text-slate-900">{job.title}</h1>
              <div className="flex flex-wrap items-center gap-4 text-sm text-slate-600">
                <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
                  <Building2 size={15} className="text-slate-400" /> {companyName}
                </span>
                {job.location && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin size={15} className="text-slate-400" /> {job.location}
                  </span>
                )}
                <span className="inline-flex items-center gap-1.5">
                  <Briefcase size={15} className="text-slate-400" /> {formatSalary(job)}
                </span>
              </div>
              {job.skills && job.skills.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {job.skills.slice(0, 10).map((skill) => (
                    <span
                      key={skill}
                      className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700"
                    >
                      <Tag size={11} className="text-slate-400" /> {skill}
                    </span>
                  ))}
                </div>
              )}
            </Card>

            <Card className="p-6">
              <form id="guest-application" onSubmit={handleSubmit} onChange={() => setSubmitError("")} className="space-y-6">
                <div className="border-b border-slate-100 pb-4 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                      <FileText size={18} className="text-blue-600" /> Candidate Details
                    </h2>
                    <p className="text-xs text-slate-500 mt-1">
                      No account required. Submit your profile and receive a tracking ID immediately.
                    </p>
                  </div>
                  {!user && job && (
                    <Link
                      to={`/login?redirect=${encodeURIComponent(`/apply/${job.id}`)}`}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                    >
                      <LogIn size={13} /> Sign in &amp; keep answers
                    </Link>
                  )}
                </div>

                {restoredFromAnon && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-900 flex items-center justify-between gap-2">
                    <span>
                      Your answers from public apply were kept after signing in to your account for this role.
                    </span>
                    <button
                      type="button"
                      onClick={() => setRestoredFromAnon(false)}
                      className="font-bold text-emerald-800 hover:text-emerald-950 cursor-pointer"
                    >
                      ×
                    </button>
                  </div>
                )}

                {cachedReceipt && (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      A prior submission receipt is saved for this role (Tracking ID:{" "}
                      <strong className="font-mono">{cachedReceipt.trackingId}</strong>).
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() =>
                          setSubmitted({
                            trackingId: cachedReceipt.trackingId,
                            applicationId: cachedReceipt.applicationId,
                            stage: cachedReceipt.stage || "Applied",
                            message:
                              "Returned your prior submission receipt — no duplicate application was sent.",
                            reusedReceipt: true,
                          })
                        }
                      >
                        View receipt
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                          if (receiptKey) {
                            try {
                              sessionStorage.removeItem(receiptKey)
                              sessionStorage.removeItem(idemStorageKey)
                            } catch {
                              // ignore
                            }
                          }
                          setCachedReceipt(null)
                        }}
                      >
                        Dismiss
                      </Button>
                    </div>
                  </div>
                )}

                {jobClosedError && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-4 text-sm text-amber-950 space-y-3"
                  >
                    <div className="space-y-1">
                      <p className="font-bold text-amber-900">
                        This role closed while you were completing your application
                      </p>
                      <p className="text-xs text-amber-800">
                        {jobClosedError} Your draft answers are still preserved in this tab so you can copy and reuse them for another role.
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" variant="secondary" onClick={handleCopyAnswers}>
                        {answersCopied ? <Check size={14} /> : <Copy size={14} />}
                        {answersCopied ? "Answers copied" : "Copy all answers"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        onClick={() => setShowCopyText((prev) => !prev)}
                      >
                        {showCopyText ? "Hide text summary" : "View copyable text"}
                      </Button>
                      <Button type="button" variant="ghost" onClick={() => navigate("/")}>
                        Browse open roles
                      </Button>
                    </div>
                    {showCopyText && (
                      <textarea
                        readOnly
                        aria-label="Recoverable application answers"
                        className="input w-full min-h-[140px] bg-white font-mono text-xs text-slate-800"
                        value={buildRecoverableAnswersText()}
                        onFocus={(e) => e.currentTarget.select()}
                      />
                    )}
                  </div>
                )}

                {changedQuestionCount > 0 && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start gap-2"
                  >
                    <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-700" />
                    <span>
                      <strong>
                        {changedQuestionCount} question{changedQuestionCount === 1 ? "" : "s"} changed
                      </strong>{" "}
                      since your draft was saved. Unchanged answers were kept — please provide a fresh answer only for the highlighted item{changedQuestionCount === 1 ? "" : "s"}.
                    </span>
                  </div>
                )}

                {submitError && (
                  <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                    {submitError}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">
                      Full Name <span className="text-red-500">*</span>
                    </span>
                    <Input
                      id="apply-field-full-name"
                      maxLength={160}
                      required
                      placeholder="e.g. Aarav Sharma"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">
                      Email Address <span className="text-red-500">*</span>
                    </span>
                    <Input
                      id="apply-field-email"
                      maxLength={254}
                      required
                      type="email"
                      placeholder="aarav@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>

                  {usingAlternateEmail && (
                    <div className="md:col-span-2 rounded-xl border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-blue-950 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-blue-900">
                          <MailCheck size={14} className="text-blue-700 shrink-0" />
                          Applying with a different contact address ({email.trim()})
                        </span>
                        <Badge tone={alternateEmailVerified ? "green" : "amber"}>
                          {alternateEmailVerified ? "Ownership confirmed" : "Verification required"}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-blue-800">
                        Your receipt will go to <strong>{email.trim()}</strong> without changing your account login (<strong>{user?.email}</strong>).
                        {" "}
                        <span className="font-medium">Local-only preview: no real email is sent.</span>
                      </p>
                      {!alternateEmailVerified && (
                        <div className="space-y-2 pt-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              className="h-8 text-xs px-3"
                              onClick={handleSendAltEmailCode}
                            >
                              {altEmailCodeSent ? "Regenerate code" : "Send verification code"}
                            </Button>
                            {altEmailCodeSent && (
                              <span className="text-[11px] text-blue-900 bg-white border border-blue-200 rounded-md px-2 py-1 font-mono">
                                Preview code: <strong>{altEmailCodeSent}</strong>
                              </span>
                            )}
                          </div>
                          {altEmailCodeSent && (
                            <div className="flex flex-wrap items-center gap-2">
                              <Input
                                id="apply-alt-email-code"
                                value={altEmailCodeInput}
                                onChange={(e) => setAltEmailCodeInput(e.target.value)}
                                placeholder="Enter 6-digit code"
                                aria-label="Alternate contact email verification code"
                                className="max-w-[180px] h-8 text-xs bg-white"
                              />
                              <Button
                                type="button"
                                className="h-8 text-xs px-3"
                                onClick={handleVerifyAltEmailCode}
                              >
                                Confirm ownership
                              </Button>
                            </div>
                          )}
                          {altEmailError && (
                            <p className="text-[11px] font-medium text-red-700">{altEmailError}</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Phone Number</span>
                    <Input
                      type="tel"
                      placeholder="+91 98765 43210"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </label>

                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">Current City</span>
                    <Input
                      placeholder="e.g. Bengaluru"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                    />
                  </label>

                  <label className="block space-y-1.5 md:col-span-2">
                    <span className="text-xs font-semibold text-slate-700">
                      Key Skills (comma-separated)
                    </span>
                    <Input
                      placeholder="React, TypeScript, Node.js, PostgreSQL"
                      value={skillsInput}
                      onChange={(e) => setSkillsInput(e.target.value)}
                    />
                  </label>

                  <label className="block space-y-1.5 md:col-span-2">
                    <span className="text-xs font-semibold text-slate-700">
                      Referral Code (optional)
                    </span>
                    <Input
                      placeholder="e.g. REF-AB12CD"
                      value={referralCode}
                      onChange={(e) => setReferralCode(e.target.value)}
                    />
                  </label>

                  {user && resumeVersions.length > 0 && (
                    <label className="block space-y-1.5 md:col-span-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Résumé Version
                      </span>
                      <Select
                        value={selectedResume?.id || ""}
                        onChange={(e) => {
                          setSelectedResumeId(e.target.value)
                          setConfirmTailoredMismatch(false)
                        }}
                      >
                        {resumeVersions.map((cv) => {
                          const privateLabel = resumePrivateLabels[cv.id]
                          return (
                            <option key={cv.id} value={cv.id}>
                              {cv.title} ({cv.fileName}){privateLabel ? ` — [${privateLabel}]` : ""}{cv.isDefault ? " · Default" : ""}
                            </option>
                          )
                        })}
                      </Select>
                    </label>
                  )}
                </div>

                {screening.labels.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <button
                      type="button"
                      onClick={() => setScreeningSectionOpen((prev) => !prev)}
                      aria-expanded={screeningSectionOpen}
                      className="flex w-full items-center justify-between text-left text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                    >
                      <span>
                        Screening Questions ({screening.labels.length})
                      </span>
                      {screeningSectionOpen ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
                    </button>
                    {screeningSectionOpen && (
                      <div className="space-y-3">
                        <ScreeningQuestions
                          screening={screening}
                          changedLabels={changedScreeningLabels}
                          idPrefix="apply-screening"
                        />
                        <div className="space-y-1.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-700 inline-flex items-center gap-1.5">
                              <Lock size={12} className="text-slate-500" />
                              Answer reuse preferences (local-only)
                            </span>
                            <span className="text-[11px] text-slate-500">
                              Unchecked answers are never suggested to other employers
                            </span>
                          </div>
                          {screening.labels.map((label, idx) => {
                            const ans = screening.values[idx] || ""
                            const qKey = normalizeQuestionKey(label)
                            const savedSuggestion = reusableAnswers[qKey]
                            const checked = Boolean(allowReuseScreening[idx])
                            return (
                              <div key={`${idx}-${label}`} className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={(e) => {
                                      const next = e.target.checked
                                      setAllowReuseScreening((prev) => ({ ...prev, [idx]: next }))
                                      saveReusableAnswerChoice(label, ans, next, companyName)
                                    }}
                                    className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                                  />
                                  <span className="truncate max-w-[360px]">
                                    Allow reuse for Q{idx + 1}: &ldquo;{label.length > 48 ? `${label.slice(0, 48)}…` : label}&rdquo;
                                  </span>
                                </label>
                                {savedSuggestion && !ans.trim() && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      screening.replaceAnswers({
                                        ...screening.values,
                                        [idx]: savedSuggestion.value,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2.5 py-0.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                                  >
                                    <Repeat size={11} /> Reuse saved answer
                                  </button>
                                )}
                              </div>
                            )
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {customFields.length > 0 && (
                  <div className="space-y-4 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setCustomSectionOpen((prev) => !prev)}
                      aria-expanded={customSectionOpen}
                      className="flex w-full items-center justify-between text-left cursor-pointer"
                    >
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                          <Sparkles size={15} className="text-blue-600" /> Role-Specific Questions ({customFields.length})
                        </h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Additional details requested by {companyName}.
                        </p>
                      </div>
                      {customSectionOpen ? <ChevronUp size={16} className="text-slate-500" /> : <ChevronDown size={16} className="text-slate-500" />}
                    </button>

                    {customSectionOpen && (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {customFields.map((field) => {
                        const key = field.key || field.label
                        const value = customAnswers[key]
                        const previousWording = changedCustomFields[key]
                        const fieldMissing =
                          field.type === "checkbox" ? !value : !String(value ?? "").trim()
                        const highlightChanged = Boolean(previousWording && fieldMissing)
                        const inputId = `apply-custom-${key}`
                        const qKey = normalizeQuestionKey(field.label)
                        const savedSuggestion = field.type !== "checkbox" ? reusableAnswers[qKey] : undefined
                        const isReuseAllowed = Boolean(allowReuseCustom[key])
                        const showReuseToggle = field.type !== "checkbox"
                        const reuseControl = showReuseToggle ? (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-500 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={isReuseAllowed}
                                onChange={(e) => {
                                  const next = e.target.checked
                                  setAllowReuseCustom((prev) => ({ ...prev, [key]: next }))
                                  saveReusableAnswerChoice(field.label, String(value ?? ""), next, companyName)
                                }}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                              />
                              Allow reuse for another employer (local)
                            </label>
                            {savedSuggestion && !String(value ?? "").trim() && (
                              <button
                                type="button"
                                onClick={() =>
                                  setCustomAnswers((prev) => ({ ...prev, [key]: savedSuggestion.value }))
                                }
                                className="inline-flex items-center gap-1 rounded-full border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 cursor-pointer"
                              >
                                <Repeat size={10} /> Reuse saved answer
                              </button>
                            )}
                          </div>
                        ) : null

                        if (field.type === "textarea") {
                          return (
                            <label
                              key={key}
                              className={`block space-y-1.5 md:col-span-2 rounded-xl p-2 ${
                                highlightChanged ? "border border-amber-300 bg-amber-50/70" : ""
                              }`}
                            >
                              <span className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
                                <span>
                                  {field.label}
                                  {field.required && <span className="text-red-500"> *</span>}
                                </span>
                                {previousWording && (
                                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                    Question updated
                                  </span>
                                )}
                              </span>
                              {previousWording && (
                                <span className="block text-[11px] text-amber-900">
                                  Wording changed since your draft was saved (was: &ldquo;{previousWording}&rdquo;).
                                </span>
                              )}
                              <textarea
                                id={inputId}
                                className={`input min-h-[96px] py-2 ${highlightChanged ? "border-amber-400 bg-white" : ""}`}
                                required={field.required}
                                placeholder={field.placeholder || "Enter your response..."}
                                value={String(value ?? "")}
                                onChange={(e) => {
                                  const nextVal = e.target.value
                                  setCustomAnswers((prev) => ({ ...prev, [key]: nextVal }))
                                  if (allowReuseCustom[key]) {
                                    saveReusableAnswerChoice(field.label, nextVal, true, companyName)
                                  }
                                }}
                              />
                              {reuseControl}
                            </label>
                          )
                        }

                        if (field.type === "select" && field.options && field.options.length > 0) {
                          return (
                            <label
                              key={key}
                              className={`block space-y-1.5 rounded-xl p-2 ${
                                highlightChanged ? "border border-amber-300 bg-amber-50/70" : ""
                              }`}
                            >
                              <span className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
                                <span>
                                  {field.label}
                                  {field.required && <span className="text-red-500"> *</span>}
                                </span>
                                {previousWording && (
                                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                    Question updated
                                  </span>
                                )}
                              </span>
                              {previousWording && (
                                <span className="block text-[11px] text-amber-900">
                                  Was: &ldquo;{previousWording}&rdquo;
                                </span>
                              )}
                              <Select
                                id={inputId}
                                required={field.required}
                                value={String(value ?? "")}
                                onChange={(e) =>
                                  setCustomAnswers((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                              >
                                <option value="">Select an option...</option>
                                {field.options.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </Select>
                            </label>
                          )
                        }

                        if (field.type === "checkbox") {
                          return (
                            <label
                              key={key}
                              className={`flex flex-col gap-1 md:col-span-2 rounded-xl border px-3.5 py-2.5 cursor-pointer ${
                                highlightChanged
                                  ? "border-amber-300 bg-amber-50/70"
                                  : "border-slate-200 bg-slate-50"
                              }`}
                            >
                              <span className="flex items-center gap-2.5">
                                <input
                                  id={inputId}
                                  type="checkbox"
                                  required={field.required}
                                  checked={value === true}
                                  onChange={(e) =>
                                    setCustomAnswers((prev) => ({
                                      ...prev,
                                      [key]: e.target.checked,
                                    }))
                                  }
                                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                                />
                                <span className="text-xs font-semibold text-slate-700">
                                  {field.label}
                                  {field.required && <span className="text-red-500"> *</span>}
                                </span>
                                {previousWording && (
                                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                    Question updated
                                  </span>
                                )}
                              </span>
                              {previousWording && (
                                <span className="text-[11px] text-amber-900 pl-6">
                                  Wording changed since your draft was saved (was: &ldquo;{previousWording}&rdquo;).
                                </span>
                              )}
                            </label>
                          )
                        }

                        return (
                          <label
                            key={key}
                            className={`block space-y-1.5 rounded-xl p-2 ${
                              highlightChanged ? "border border-amber-300 bg-amber-50/70" : ""
                            }`}
                          >
                            <span className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
                              <span>
                                {field.label}
                                {field.required && <span className="text-red-500"> *</span>}
                              </span>
                              {previousWording && (
                                <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                  Question updated
                                </span>
                              )}
                            </span>
                            {previousWording && (
                              <span className="block text-[11px] text-amber-900">
                                Was: &ldquo;{previousWording}&rdquo;
                              </span>
                            )}
                            <Input
                              id={inputId}
                              type={field.type === "select" ? "text" : field.type || "text"}
                              required={field.required}
                              placeholder={field.placeholder || ""}
                              value={String(value ?? "")}
                              onChange={(e) =>
                                setCustomAnswers((prev) => ({ ...prev, [key]: e.target.value }))
                              }
                            />
                          </label>
                        )
                      })}
                    </div>
                    )}
                  </div>
                )}

                <div className="space-y-1.5 pt-2 border-t border-slate-100">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">
                      Cover Note / Summary (optional)
                    </span>
                    <textarea
                      className="input min-h-[100px] py-2"
                      placeholder="Briefly share relevant projects, notice period, or why you are a great fit..."
                      value={coverNote}
                      onChange={(e) => setCoverNote(e.target.value)}
                    />
                  </label>
                </div>

                <div className="space-y-3 pt-2 border-t border-slate-100">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700 flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5">
                      <FileText size={14} className="text-blue-600 shrink-0" />
                      {selectedResume ? (
                        <>
                          Submitting résumé:{" "}
                          <strong className="font-semibold text-slate-900">{selectedResume.title}</strong>{" "}
                          <span className="text-slate-500">
                            ({selectedResume.fileName}
                            {selectedResume.lastUpdated ? ` · Updated ${selectedResume.lastUpdated}` : ""})
                          </span>
                        </>
                      ) : (
                        <span>Submitting profile details only (no résumé file attached).</span>
                      )}
                    </span>
                  </div>

                  {tailoredMismatch && selectedResume && (
                    <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 space-y-2">
                      <p className="font-semibold">
                        This CV is tailored for {selectedResume.tailoredCompany}, not {companyName}. Please verify before submitting to a different organization.
                      </p>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          id="apply-confirm-tailored"
                          type="checkbox"
                          checked={confirmTailoredMismatch}
                          onChange={(e) => setConfirmTailoredMismatch(e.target.checked)}
                          className="h-4 w-4 rounded border-amber-400 text-amber-700"
                        />
                        <span>I understand and still want to submit this CV to {companyName}</span>
                      </label>
                    </div>
                  )}

                  {/* MC-135: final checklist of missing required inputs with direct links */}
                  {missingInputs.length > 0 ? (
                    <div id="apply-incomplete" role="status" className="rounded-xl border border-amber-200 bg-amber-50/60 px-4 py-3 text-xs space-y-2">
                      <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                        <AlertCircle size={14} className="shrink-0" />
                        <span>
                          Application incomplete. {missingInputs.length} {missingInputs.length === 1 ? "item needs" : "items need"} attention before submission.
                        </span>
                      </div>
                      <ul className="flex flex-wrap gap-1.5">
                        {missingInputs.map((item) => (
                          <li key={item.id}>
                            <button
                              type="button"
                              onClick={() => jumpToMissingInput(item)}
                              className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100"
                            >
                              {item.label} <ArrowRight size={11} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 px-4 py-2 text-xs text-emerald-800 inline-flex items-center gap-1.5 font-medium">
                      <CheckCircle2 size={14} className="shrink-0 text-emerald-600" />
                      All required inputs are complete.
                    </div>
                  )}

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <p className="text-xs text-slate-500">
                      By applying, you agree to share your details with {companyName}.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setPreviewOpen(true)}
                        disabled={submitting}
                      >
                        <Eye size={14} /> Preview as Recruiter
                      </Button>
                      <Button type="button" variant="ghost" onClick={handleDiscardDraft} disabled={submitting}>
                        Discard draft
                      </Button>
                      <Button
                        type="submit"
                        disabled={submitting || missingInputs.length > 0}
                        aria-describedby={missingInputs.length ? "apply-incomplete" : undefined}
                      >
                        {submitting ? "Submitting Application..." : "Submit Guest Application"}
                      </Button>
                    </div>
                  </div>
                </div>
              </form>
            </Card>

            {/* MC-140: Application Preview in Recruiter Reading Order */}
            <Modal
              open={previewOpen}
              onClose={() => setPreviewOpen(false)}
              title={`Recruiter Reading Order Preview · ${job.title}`}
              footer={
                <>
                  <Button type="button" variant="secondary" onClick={() => setPreviewOpen(false)}>
                    Back to edit
                  </Button>
                  <Button
                    type="button"
                    disabled={submitting || missingInputs.length > 0}
                    onClick={() => {
                      setPreviewOpen(false)
                      const form = document.querySelector<HTMLFormElement>("#guest-application")
                      if (form) form.requestSubmit()
                    }}
                  >
                    Submit Application
                  </Button>
                </>
              }
            >
              <div className="space-y-4 text-xs text-slate-700">
                <p className="text-[11px] text-slate-500">
                  Shown in the same order hiring teams read your application: contact details, résumé file, skills, cover note, screening answers, and role-specific fields.
                </p>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 space-y-1">
                  <strong className="text-sm text-slate-900 block">{fullName.trim() || "(No name entered)"}</strong>
                  <p>{email.trim() || "(No email entered)"}{phone.trim() ? ` · ${phone.trim()}` : ""}{city.trim() ? ` · ${city.trim()}` : ""}</p>
                  {referralCode.trim() && <p className="text-blue-700">Referral code: {referralCode.trim()}</p>}
                </div>

                <div className="rounded-xl border border-slate-200 p-3.5 space-y-1">
                  <strong className="uppercase tracking-wider text-[10px] text-slate-500 block">Attached Résumé</strong>
                  {selectedResume ? (
                    <p className="font-semibold text-slate-900">
                      {selectedResume.title} · <span className="font-mono font-normal text-slate-600">{selectedResume.fileName}</span>
                      {resumePrivateLabels[selectedResume.id] && (
                        <span className="ml-1.5 text-[11px] font-normal text-slate-500">
                          (Private label: {resumePrivateLabels[selectedResume.id]})
                        </span>
                      )}
                    </p>
                  ) : (
                    <p className="text-slate-500">Profile details only (no file attached)</p>
                  )}
                </div>

                {skillsInput.trim() && (
                  <div className="rounded-xl border border-slate-200 p-3.5 space-y-1">
                    <strong className="uppercase tracking-wider text-[10px] text-slate-500 block">Key Skills</strong>
                    <p className="text-slate-800">{skillsInput.trim()}</p>
                  </div>
                )}

                {coverNote.trim() && (
                  <div className="rounded-xl border border-slate-200 p-3.5 space-y-1">
                    <strong className="uppercase tracking-wider text-[10px] text-slate-500 block">Cover Note</strong>
                    <p className="whitespace-pre-wrap text-slate-800">{coverNote.trim()}</p>
                  </div>
                )}

                {screening.labels.length > 0 && (
                  <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                    <strong className="uppercase tracking-wider text-[10px] text-slate-500 block">Screening Questions</strong>
                    <ol className="space-y-2 list-decimal pl-4">
                      {screening.labels.map((label, idx) => (
                        <li key={`${idx}-${label}`}>
                          <span className="font-semibold text-slate-900 block">{label}</span>
                          <span className="text-slate-700">{(screening.values[idx] || "").trim() || "(Not answered)"}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {customFields.length > 0 && (
                  <div className="rounded-xl border border-slate-200 p-3.5 space-y-2">
                    <strong className="uppercase tracking-wider text-[10px] text-slate-500 block">Role-Specific Questions</strong>
                    <dl className="space-y-2">
                      {customFields.map((field) => {
                        const key = field.key || field.label
                        const val = customAnswers[key]
                        const display =
                          field.type === "checkbox"
                            ? val ? "Yes" : "No"
                            : String(val ?? "").trim() || "(Not answered)"
                        return (
                          <div key={key}>
                            <dt className="font-semibold text-slate-900">{field.label}</dt>
                            <dd className="text-slate-700 whitespace-pre-wrap">{display}</dd>
                          </div>
                        )
                      })}
                    </dl>
                  </div>
                )}
              </div>
            </Modal>
          </>
        )}
      </main>
    </div>
  )
}

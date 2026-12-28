import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router"
import {
  AlertTriangle,
  ArrowLeft,
  CalendarRange,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Layers,
  Link2,
  Lock,
  Mail,
  MapPin,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Users,
} from "lucide-react"
import { useAppState, type ResumeVersion } from "../context/AppStateContext"
import { useAuth } from "../context/AuthContext"
import { Badge, Button, Card, Input, Modal, Progress } from "../components/ui"

type TemplateId = "canva-navy" | "ats-classic" | "modern-cerulean" | "campus-fresher"

interface ExpRow {
  role: string
  company: string
  location: string
  period: string
  bulletsText: string
  companyLocked?: boolean
}

function normalizeOrgKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "")
}

interface SkillEvidenceEntry {
  sourceType: "role" | "internship" | "project"
  sourceLabel: string
  when: string
  needsReview?: boolean
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
}

function parseMonthYear(token: string, isEnd: boolean): number | null {
  const clean = token.trim().toLowerCase()
  if (!clean) return null
  if (/present|current|now|ongoing/.test(clean)) {
    const now = new Date()
    return now.getFullYear() * 12 + now.getMonth()
  }
  const monthYear = clean.match(/([a-z]{3,9})[\s,.-]*(\d{4})/)
  if (monthYear) {
    const m = MONTH_INDEX[monthYear[1]]
    const y = Number(monthYear[2])
    if (m !== undefined && y >= 1970 && y <= 2100) return y * 12 + m
  }
  const yearOnly = clean.match(/^(\d{4})$/)
  if (yearOnly) {
    const y = Number(yearOnly[1])
    if (y >= 1970 && y <= 2100) return y * 12 + (isEnd ? 11 : 0)
  }
  const mmYyyy = clean.match(/^(\d{1,2})[/-](\d{4})$/)
  if (mmYyyy) {
    const m = Number(mmYyyy[1]) - 1
    const y = Number(mmYyyy[2])
    if (m >= 0 && m <= 11 && y >= 1970 && y <= 2100) return y * 12 + m
  }
  return null
}

function isYearOnlyDate(value: string): boolean {
  const clean = value.trim()
  return /^\d{4}$/.test(clean) || /^\d{4}\s*(?:–|—|-|\bto\b)\s*\d{4}$/i.test(clean)
}

function parsePeriodRange(period: string): { start: number; end: number; yearPrecision: boolean } | null {
  const cleanFull = period.trim()
  if (/^\d{4}$/.test(cleanFull)) {
    const y = Number(cleanFull)
    if (y >= 1970 && y <= 2100) return { start: y * 12, end: y * 12 + 12, yearPrecision: true }
    return null
  }
  const parts = cleanFull.split(/\s*(?:–|—|-|\bto\b)\s*/i).map((p) => p.trim()).filter(Boolean)
  if (parts.length < 2) return null
  const start = parseMonthYear(parts[0], false)
  const end = parseMonthYear(parts[parts.length - 1], true)
  if (start === null || end === null || end < start) return null
  const yearPrecision = /^\d{4}$/.test(parts[0]) || /^\d{4}$/.test(parts[parts.length - 1])
  return { start, end: end + 1, yearPrecision } // inclusive end month -> half-open [start, end)
}

function formatMonths(totalMonths: number): string {
  const safe = Math.max(0, Math.round(totalMonths))
  const years = Math.floor(safe / 12)
  const months = safe % 12
  if (years > 0 && months > 0) return `${years} yr ${months} mo`
  if (years > 0) return `${years} yr`
  return `${months} mo`
}

function formatMonthIdx(idx: number): string {
  const year = Math.floor(idx / 12)
  const month = idx % 12
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
  return `${names[month]} ${year}`
}

interface EduRow {
  id: string
  degree: string
  institution: string
  year: string
  score: string
}

interface ProjRow {
  id: string
  name: string
  description: string
  privateDescription?: string
  contributors?: string
  myRole?: string
  link: string
}

interface CertRecordMeta {
  issuedDate?: string
  expiryDate?: string
  status: "active" | "expired" | "renewed"
  renewedFrom?: string
}

let cvRowSeq = 0
const nextCvRowId = (prefix: string) => `${prefix}-${++cvRowSeq}`

const TEMPLATES: Array<{
  id: TemplateId
  name: string
  badge: string
  subtitle: string
  accent: string
  sidebarBg?: string
}> = [
  {
    id: "canva-navy",
    name: "Canva Navy Sidebar",
    badge: "From Your Canva",
    subtitle: "Deep navy sidebar (#123652) for Contact, Soft/Hard Skills & Languages",
    accent: "#123652",
    sidebarBg: "#123652",
  },
  {
    id: "ats-classic",
    name: "ATS Classic Single-Column",
    badge: "100% Parser Safe",
    subtitle: "Clean single-column hierarchy built for enterprise ATS",
    accent: "#0369A1",
  },
  {
    id: "modern-cerulean",
    name: "Modern Cerulean Header",
    badge: "Product & Tech",
    subtitle: "Crisp top accent header with structured skill & impact blocks",
    accent: "#0369A1",
  },
  {
    id: "campus-fresher",
    name: "Campus Fresher Pro",
    badge: "Freshers & Interns",
    subtitle: "Highlights Education, Internships, Projects & CGPA first",
    accent: "#059669",
  },
]

export function CandidateCvBuilderPage() {
  const navigate = useNavigate()
  const { user, token } = useAuth()
  const { candidateProfile, resumeVersions, setResumeVersions } = useAppState("resumes", "profile")

  const [templateId, setTemplateId] = useState<TemplateId>("canva-navy")
  const [title, setTitle] = useState("ATS Master CV")
  const [targetRole, setTargetRole] = useState(candidateProfile.headline || "")
  const [fullName, setFullName] = useState(candidateProfile.fullName || user?.fullName || "")
  const [headline, setHeadline] = useState(candidateProfile.headline || "")
  const [headlineManuallyEdited, setHeadlineManuallyEdited] = useState(false)
  const [email, setEmail] = useState(candidateProfile.email || user?.email || "")
  const [phone, setPhone] = useState(candidateProfile.phone || "")
  const [location, setLocation] = useState(candidateProfile.city || "")
  const [linkedin, setLinkedin] = useState("")
  const [portfolio, setPortfolio] = useState("")
  const [summary, setSummary] = useState(candidateProfile.summary || "")
  const [skills, setSkills] = useState<string[]>(candidateProfile.skills || [])
  const [skillInput, setSkillInput] = useState("")
  const [softSkills, setSoftSkills] = useState<string[]>([
    "Problem Solving",
    "Teamwork",
    "Communication",
  ])
  const [softSkillInput, setSoftSkillInput] = useState("")
  const [languages, setLanguages] = useState<string[]>(["English (Fluent)"])
  const [languageInput, setLanguageInput] = useState("")
  const [experience, setExperience] = useState<ExpRow[]>(() =>
    candidateProfile.experience?.length
      ? candidateProfile.experience.map((e) => ({
          role: e.role || "",
          company: e.company || "",
          location: "",
          period: e.period || "",
          bulletsText: e.impact || "",
        }))
      : [{ role: "", company: "", location: "", period: "", bulletsText: "" }],
  )
  const [lockedCompanies, setLockedCompanies] = useState<Record<string, string>>({})
  const [internships, setInternships] = useState<ExpRow[]>([])
  const [education, setEducation] = useState<EduRow[]>([
    { id: nextCvRowId("edu"), degree: "", institution: "", year: "", score: "" },
  ])
  const [projects, setProjects] = useState<ProjRow[]>([
    { id: nextCvRowId("proj"), name: "", description: "", link: "" },
  ])
  const [certifications, setCertifications] = useState<string[]>(
    candidateProfile.certifications || [],
  )
  const [certInput, setCertInput] = useState("")
  const [setAsDefault, setSetAsDefault] = useState(true)

  // MC-167: public profile vs application-only project descriptions preview mode
  const [projectViewMode, setProjectViewMode] = useState<"public" | "application">("application")
  // MC-168: plain-text ATS reading order inspector for two-column templates
  const [showReadingOrder, setShowReadingOrder] = useState(false)

  // MC-170: local-only certification renewal & credential linking metadata
  const certMetaStorageKey = `mc_cv_cert_records_${user?.id ?? "anon"}`
  const [certRecords, setCertRecords] = useState<Record<string, CertRecordMeta>>(() => {
    try {
      const raw = localStorage.getItem(certMetaStorageKey)
      return raw ? (JSON.parse(raw) as Record<string, CertRecordMeta>) : {}
    } catch {
      return {}
    }
  })
  const [certSearch, setCertSearch] = useState("")
  const [editingCert, setEditingCert] = useState<string | null>(null)
  useEffect(() => {
    try {
      localStorage.setItem(certMetaStorageKey, JSON.stringify(certRecords))
    } catch {
      // ignore storage quota errors
    }
  }, [certMetaStorageKey, certRecords])

  // MC-162: local-only tracker for when & where each skill was used (role/internship/project evidence)
  const evidenceStorageKey = `mc_cv_skill_evidence_${user?.id ?? "anon"}`
  const [skillEvidence, setSkillEvidence] = useState<Record<string, SkillEvidenceEntry>>(() => {
    try {
      const raw = localStorage.getItem(evidenceStorageKey)
      if (!raw) return {}
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === "object" ? parsed : {}
    } catch {
      return {}
    }
  })
  const [editingEvidenceSkill, setEditingEvidenceSkill] = useState<string | null>(null)
  const [evidenceDraftSource, setEvidenceDraftSource] = useState("")
  const [evidenceDraftWhen, setEvidenceDraftWhen] = useState("")

  useEffect(() => {
    try {
      localStorage.setItem(evidenceStorageKey, JSON.stringify(skillEvidence))
    } catch {
      // ignore storage errors
    }
  }, [evidenceStorageKey, skillEvidence])

  const evidenceSourceOptions = useMemo(() => {
    const opts: Array<{ type: "role" | "internship" | "project"; label: string; period: string }> = []
    experience.forEach((e) => {
      const label = [e.role.trim(), e.company.trim()].filter(Boolean).join(" @ ")
      if (label) opts.push({ type: "role", label, period: e.period.trim() })
    })
    internships.forEach((e) => {
      const label = [e.role.trim(), e.company.trim()].filter(Boolean).join(" @ ")
      if (label) opts.push({ type: "internship", label, period: e.period.trim() })
    })
    projects.forEach((p) => {
      const label = p.name.trim()
      if (label) opts.push({ type: "project", label, period: "" })
    })
    return opts
  }, [experience, internships, projects])

  const flagSkillsForRemovedSource = (removedLabel: string) => {
    const target = removedLabel.trim().toLowerCase()
    if (!target) return
    const affected: string[] = []
    setSkillEvidence((prev) => {
      const next = { ...prev }
      for (const [skillName, entry] of Object.entries(next)) {
        if (entry.sourceLabel.trim().toLowerCase() === target) {
          next[skillName] = { ...entry, needsReview: true }
          affected.push(skillName)
        }
      }
      return affected.length > 0 ? next : prev
    })
    if (affected.length > 0) {
      setToast(
        `Removed "${removedLabel}". Review affected skill evidence: ${affected.join(", ")}.`,
      )
    }
  }

  const skillsNeedingReview = skills.filter((s) => skillEvidence[s]?.needsReview)

  // MC-163: concurrent employment timeline & merged unique tenure calculation
  const employmentTimeline = useMemo(() => {
    const entries: Array<{
      id: string
      label: string
      kind: "role" | "internship"
      period: string
      start: number
      end: number
      yearPrecision: boolean
    }> = []
    experience.forEach((e, idx) => {
      const parsed = parsePeriodRange(e.period)
      const label = [e.role.trim(), e.company.trim()].filter(Boolean).join(" @ ") || `Role #${idx + 1}`
      if (parsed) entries.push({ id: `role-${idx}`, label, kind: "role", period: e.period, ...parsed })
    })
    internships.forEach((e, idx) => {
      const parsed = parsePeriodRange(e.period)
      const label = [e.role.trim(), e.company.trim()].filter(Boolean).join(" @ ") || `Internship #${idx + 1}`
      if (parsed) entries.push({ id: `intern-${idx}`, label, kind: "internship", period: e.period, ...parsed })
    })
    if (entries.length === 0) return null

    const minStart = Math.min(...entries.map((e) => e.start))
    const maxEnd = Math.max(...entries.map((e) => e.end))
    const span = Math.max(1, maxEnd - minStart)
    const sorted = [...entries].sort((a, b) => a.start - b.start || a.end - b.end)
    const merged: Array<{ start: number; end: number }> = []
    for (const seg of sorted) {
      const last = merged[merged.length - 1]
      if (!last || seg.start > last.end) {
        merged.push({ start: seg.start, end: seg.end })
      } else if (seg.end > last.end) {
        last.end = seg.end
      }
    }
    const uniqueMonths = merged.reduce((sum, m) => sum + (m.end - m.start), 0)
    const naiveSumMonths = entries.reduce((sum, e) => sum + (e.end - e.start), 0)
    const overlapMonths = Math.max(0, naiveSumMonths - uniqueMonths)

    // Find exact overlapping intervals so we can highlight concurrent periods on the timeline
    const overlaps: Array<{ start: number; end: number }> = []
    for (let i = 0; i < sorted.length; i += 1) {
      for (let j = i + 1; j < sorted.length; j += 1) {
        const s = Math.max(sorted[i].start, sorted[j].start)
        const en = Math.min(sorted[i].end, sorted[j].end)
        if (en > s) overlaps.push({ start: s, end: en })
      }
    }

    return { entries, minStart, maxEnd, span, uniqueMonths, naiveSumMonths, overlapMonths, overlaps }
  }, [experience, internships])

  const [saving, setSaving] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [importingPreview, setImportingPreview] = useState(false)
  const [importPreview, setImportPreview] = useState<{
    sourceTitle: string
    headline?: string
    phone?: string
    summary?: string
    newSkills: string[]
    education: Array<{ degree: string; institution: string; year: string; score: string }>
    experience: ExpRow[]
  } | null>(null)
  const [importSelection, setImportSelection] = useState<{
    headline: boolean
    phone: boolean
    summary: boolean
    skills: boolean
    education: boolean
    experience: boolean
  }>({
    headline: false,
    phone: false,
    summary: false,
    skills: true,
    education: false,
    experience: false,
  })
  const [toast, setToast] = useState("")
  const [errorMsg, setErrorMsg] = useState("")

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(""), 5000)
    return () => clearTimeout(timer)
  }, [toast])

  const loadFromProfile = () => {
    setFullName(candidateProfile.fullName || user?.fullName || "")
    setHeadline(candidateProfile.headline || "")
    setHeadlineManuallyEdited(false)
    setTargetRole(candidateProfile.headline || "")
    setEmail(candidateProfile.email || user?.email || "")
    setPhone(candidateProfile.phone || "")
    setLocation(candidateProfile.city || "")
    setSummary(candidateProfile.summary || "")
    setSkills(candidateProfile.skills || [])
    if (candidateProfile.experience?.length) {
      setExperience(
        candidateProfile.experience.map((e) => ({
          role: e.role || "",
          company: e.company || "",
          location: "",
          period: e.period || "",
          bulletsText: e.impact || "",
        })),
      )
    }
    if (candidateProfile.certifications?.length) {
      setCertifications(candidateProfile.certifications)
    }
    setToast("Loaded latest details from your MakersCorner profile.")
  }

  const resolvePreservedCompany = (incomingCompany: string, rowIndex?: number): { company: string; preserved: boolean } => {
    const incoming = incomingCompany.trim()
    const key = normalizeOrgKey(incoming)
    if (key && lockedCompanies[key]) {
      return { company: lockedCompanies[key], preserved: lockedCompanies[key] !== incoming }
    }
    if (typeof rowIndex === "number" && experience[rowIndex]?.companyLocked && experience[rowIndex].company.trim()) {
      const existing = experience[rowIndex].company.trim()
      if (!incoming || normalizeOrgKey(existing) === key) {
        return { company: existing, preserved: existing !== incoming }
      }
    }
    return { company: incomingCompany, preserved: false }
  }

  const handleOpenResumeImportPreview = async () => {
    setErrorMsg("")
    setImportingPreview(true)
    try {
      let sourceTitle = "Uploaded Résumé"
      let proposedHeadline = ""
      let proposedPhone = ""
      let proposedSummary = ""
      let proposedSkills: string[] = []
      let proposedEdu: Array<{ degree: string; institution: string; year: string; score: string }> = []
      let proposedExp: ExpRow[] = []

      const hasApi = Boolean(user && (!token || !token.startsWith("demo-local-")))
      if (hasApi) {
        const res = await fetch("/api/resumes/autofill", {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: AbortSignal.timeout(20000),
        })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string }
          setErrorMsg(err.error || "Upload a résumé first to preview proposed edits.")
          return
        }
        const data = (await res.json()) as {
          sourceResumeTitle?: string
          headline?: string
          phone?: string
          summary?: string
          skills?: string[]
          education?: Array<{ degree?: string; institute?: string; year?: string }>
          experience?: Array<{ role?: string; company?: string; period?: string; impact?: string }>
        }
        sourceTitle = data.sourceResumeTitle || sourceTitle
        proposedHeadline = (data.headline || "").trim()
        proposedPhone = (data.phone || "").trim()
        proposedSummary = (data.summary || "").trim()
        proposedSkills = Array.isArray(data.skills) ? data.skills.filter(Boolean) : []
        proposedEdu = Array.isArray(data.education)
          ? data.education.map((e) => ({
              degree: e.degree || "",
              institution: e.institute || "",
              year: e.year || "",
              score: "",
            }))
          : []
        proposedExp = Array.isArray(data.experience)
          ? data.experience.map((e) => ({
              role: e.role || "",
              company: e.company || "",
              location: "",
              period: e.period || "",
              bulletsText: e.impact || "",
            }))
          : []
      } else {
        const fallback = resumeVersions.find((v) => v.isDefault) || resumeVersions[0]
        if (!fallback) {
          setErrorMsg("Upload a résumé first to preview proposed edits.")
          return
        }
        sourceTitle = fallback.title || fallback.fileName
        proposedHeadline = (fallback.targetRole || "").trim()
        proposedSummary = (fallback.summary || "").trim()
        proposedSkills = fallback.primarySkills || []
      }

      const existingSkillSet = new Set(skills.map((s) => s.trim().toLowerCase()))
      const newSkills = Array.from(
        new Set(
          proposedSkills
            .map((s) => s.trim())
            .filter((s) => s && !existingSkillSet.has(s.toLowerCase())),
        ),
      )

      const hasDiffHeadline = Boolean(proposedHeadline && proposedHeadline !== headline.trim())
      const hasDiffPhone = Boolean(proposedPhone && proposedPhone !== phone.trim())
      const hasDiffSummary = Boolean(proposedSummary && proposedSummary !== summary.trim())

      const safeProposedExp = proposedExp.map((row, idx) => {
        const res = resolvePreservedCompany(row.company, idx)
        return res.preserved
          ? { ...row, company: res.company, companyLocked: true }
          : row
      })

      setImportPreview({
        sourceTitle,
        headline: hasDiffHeadline ? proposedHeadline : undefined,
        phone: hasDiffPhone ? proposedPhone : undefined,
        summary: hasDiffSummary ? proposedSummary : undefined,
        newSkills,
        education: proposedEdu,
        experience: safeProposedExp,
      })
      setImportSelection({
        // Respect manually edited headlines by leaving them unchecked by default (MC-161)
        headline: hasDiffHeadline && !headlineManuallyEdited && !headline.trim(),
        phone: hasDiffPhone && !phone.trim(),
        summary: hasDiffSummary && !summary.trim(),
        skills: newSkills.length > 0,
        education: proposedEdu.length > 0 && education.every((e) => !e.degree.trim() && !e.institution.trim()),
        experience: proposedExp.length > 0 && experience.every((e) => !e.role.trim() && !e.company.trim()),
      })
    } catch {
      setErrorMsg("Network error while reading résumé suggestions.")
    } finally {
      setImportingPreview(false)
    }
  }

  const handleApplyImportPreview = () => {
    if (!importPreview) return
    const applied: string[] = []
    if (importSelection.headline && importPreview.headline) {
      setHeadline(importPreview.headline)
      setHeadlineManuallyEdited(false)
      applied.push("headline")
    }
    if (importSelection.phone && importPreview.phone) {
      setPhone(importPreview.phone)
      applied.push("phone")
    }
    if (importSelection.summary && importPreview.summary) {
      setSummary(importPreview.summary)
      applied.push("summary")
    }
    if (importSelection.skills && importPreview.newSkills.length > 0) {
      setSkills((prev) => Array.from(new Set([...prev, ...importPreview.newSkills])).slice(0, 40))
      applied.push(`${importPreview.newSkills.length} new skills`)
    }
    if (importSelection.education && importPreview.education.length > 0) {
      setEducation(importPreview.education.map((e) => ({ id: nextCvRowId("edu"), ...e })))
      applied.push("education")
    }
    if (importSelection.experience && importPreview.experience.length > 0) {
      let preservedCount = 0
      const mergedExp = importPreview.experience.map((row, idx) => {
        const res = resolvePreservedCompany(row.company, idx)
        if (res.preserved || row.companyLocked) {
          if (res.preserved) preservedCount += 1
          return { ...row, company: res.company, companyLocked: true }
        }
        return row
      })
      setExperience(mergedExp)
      applied.push(
        preservedCount > 0
          ? `experience (${preservedCount} locked org spelling${preservedCount === 1 ? "" : "s"} preserved)`
          : "experience",
      )
    }
    setImportPreview(null)
    if (applied.length > 0) {
      setToast(`Applied selected résumé edits: ${applied.join(", ")}.`)
    } else {
      setToast("No changes applied — existing fields were retained.")
    }
  }

  const addTag = (
    raw: string,
    clearFn: (v: string) => void,
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    max = 35,
  ) => {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    if (!parts.length) return
    setter((prev) => Array.from(new Set([...prev, ...parts])).slice(0, max))
    clearFn("")
  }

  const atsAnalysis = useMemo(() => {
    const hasExpOrIntern =
      [...experience, ...internships].some(
        (e) => e.role.trim() && e.company.trim() && e.bulletsText.trim().length >= 15,
      ) ||
      projects.some((p) => p.name.trim() && p.description.trim().length >= 15)
    const skillCount = skills.filter((s) => s.trim()).length
    const validExpList = [
      ...experience.filter((e) => e.role.trim() && e.company.trim()),
      ...internships.filter((e) => e.role.trim() && e.company.trim()),
    ]
    const validProjectsCount = projects.filter((p) => p.name.trim()).length
    const summaryLen = summary.trim().length
    const summaryPts = summaryLen >= 60 ? 15 : summaryLen >= 20 ? 8 : 0
    const skillPts = skillCount >= 6 ? 15 : skillCount >= 3 ? 10 : skillCount >= 1 ? 5 : 0
    const combinedEntries = validExpList.length + validProjectsCount
    const expPts =
      (combinedEntries >= 2 ? 15 : combinedEntries === 1 ? 10 : 0) +
      (hasExpOrIntern ? 5 : 0)
    const checks = [
      { label: "Clean ATS-safe structure & typography", ok: true, pts: 20 },
      { label: "Full name & valid email", ok: Boolean(fullName.trim() && email.trim()), pts: fullName.trim() && email.trim() ? 15 : 0 },
      { label: "Phone & city/location", ok: Boolean(phone.trim() && location.trim()), pts: phone.trim() && location.trim() ? 5 : 0 },
      { label: "Career objective / summary (60+ chars)", ok: summaryLen >= 60, pts: summaryPts },
      { label: "At least 6 hard skills", ok: skillCount >= 6, pts: skillPts },
      { label: "Experience, internships, or projects with impact", ok: hasExpOrIntern, pts: expPts },
      { label: "Education degree & institution", ok: education.some((e) => e.degree.trim() && e.institution.trim()), pts: education.some((e) => e.degree.trim() && e.institution.trim()) ? 10 : 0 },
    ]
    return { score: Math.min(100, checks.reduce((sum, c) => sum + c.pts, 0)), checks }
  }, [fullName, email, phone, location, summary, skills, experience, internships, projects, education])

  const mapExpRows = (rows: ExpRow[]) =>
    rows
      .filter((e) => e.role.trim() || e.company.trim())
      .map((e) => ({
        role: e.role.trim(),
        company: e.company.trim(),
        location: e.location.trim(),
        period: e.period.trim(),
        bullets: e.bulletsText
          .split(/\r?\n/)
          .map((b) => b.replace(/^[•\-*]\s*/, "").trim())
          .filter(Boolean),
      }))

  // MC-165: warn when a final CV bullet is estimated to wrap onto a new page by itself
  const orphanBulletWarning = useMemo(() => {
    const linesPerPage = templateId === "canva-navy" ? 48 : 54
    const countWrappedLines = (text: string, charsPerLine: number) =>
      Math.max(1, Math.ceil(text.trim().length / charsPerLine))
    let totalLines = 5 // header block
    if (summary.trim()) totalLines += 2 + countWrappedLines(summary, 86)
    const activeEdus = education.filter((e) => e.degree.trim() || e.institution.trim())
    if (activeEdus.length > 0) totalLines += 2 + activeEdus.length * 2.5
    const activeExps = [...internships, ...experience].filter((e) => e.role.trim() || e.company.trim())
    let lastBullet = ""
    if (activeExps.length > 0) {
      totalLines += 2
      activeExps.forEach((exp) => {
        totalLines += 1.5
        const bullets = exp.bulletsText
          .split(/\r?\n/)
          .map((b) => b.replace(/^[•\-*]\s*/, "").trim())
          .filter(Boolean)
        bullets.forEach((b) => {
          totalLines += countWrappedLines(b, 78)
          lastBullet = b
        })
      })
    }
    const activeProjs = projects.filter((p) => p.name.trim())
    if (activeProjs.length > 0) {
      totalLines += 2
      activeProjs.forEach((p) => {
        const desc =
          projectViewMode === "application" && p.privateDescription?.trim()
            ? `${p.description} ${p.privateDescription}`
            : p.description
        totalLines += 1 + countWrappedLines(desc || "", 82)
      })
    }
    if (certifications.length > 0) totalLines += 2 + Math.ceil(certifications.length / 2)
    const remainder = Math.round(totalLines) % linesPerPage
    if (totalLines > linesPerPage && remainder > 0 && remainder <= 3) {
      return {
        overflowLines: remainder,
        lastBullet: lastBullet.slice(0, 90),
      }
    }
    return null
  }, [templateId, summary, education, internships, experience, projects, projectViewMode, certifications])

  // MC-168: plain-text linear reading order for two-column template inspection
  const plainTextReadingOrder = useMemo(() => {
    const blocks: Array<{ section: string; column: "sidebar" | "main"; text: string }> = []
    if (templateId === "canva-navy") {
      blocks.push({
        section: "Sidebar: Contact",
        column: "sidebar",
        text: [phone, email, location, linkedin].filter((v) => v.trim()).join(" · ") || "(No contact details)",
      })
      if (softSkills.length > 0) {
        blocks.push({ section: "Sidebar: Soft Skills", column: "sidebar", text: softSkills.join(", ") })
      }
      if (skills.length > 0) {
        blocks.push({ section: "Sidebar: Hard Skills", column: "sidebar", text: skills.join(", ") })
      }
      if (languages.length > 0) {
        blocks.push({ section: "Sidebar: Languages", column: "sidebar", text: languages.join(", ") })
      }
    }
    blocks.push({
      section: "Header",
      column: "main",
      text: [fullName, headline || targetRole].filter((v) => v.trim()).join(" — ") || "(No name entered)",
    })
    if (summary.trim()) {
      blocks.push({ section: "Career Objective / Summary", column: "main", text: summary.trim() })
    }
    const activeEdus = education.filter((e) => e.degree.trim() || e.institution.trim())
    if (activeEdus.length > 0) {
      blocks.push({
        section: "Education",
        column: "main",
        text: activeEdus.map((e) => `${e.degree} — ${e.institution} (${e.year})`).join("\n"),
      })
    }
    const activeExps = [...internships, ...experience].filter((e) => e.role.trim() || e.company.trim())
    if (activeExps.length > 0) {
      blocks.push({
        section: "Experience & Internships",
        column: "main",
        text: activeExps
          .map((e) => `${e.role} @ ${e.company} (${e.period})\n${e.bulletsText}`)
          .join("\n\n"),
      })
    }
    const activeProjs = projects.filter((p) => p.name.trim())
    if (activeProjs.length > 0) {
      blocks.push({
        section: "Projects",
        column: "main",
        text: activeProjs
          .map((p) => {
            const parts = [p.name.trim()]
            if (p.myRole?.trim()) parts.push(`My role: ${p.myRole.trim()}`)
            if (p.contributors?.trim()) parts.push(`Contributors: ${p.contributors.trim()}`)
            const desc =
              projectViewMode === "application" && p.privateDescription?.trim()
                ? `${p.description.trim()} ${p.privateDescription.trim()}`.trim()
                : p.description.trim()
            if (desc) parts.push(desc)
            return parts.join(" — ")
          })
          .join("\n"),
      })
    }
    return blocks
  }, [templateId, phone, email, location, linkedin, softSkills, skills, languages, fullName, headline, targetRole, summary, education, internships, experience, projects, projectViewMode])

  // MC-170: filtered certifications grouping renewed credentials with their expired predecessors
  const filteredCertDisplay = useMemo(() => {
    const query = certSearch.trim().toLowerCase()
    const expiredLinkedNames = new Set(
      Object.values(certRecords)
        .filter((r) => r.status === "renewed" && r.renewedFrom)
        .map((r) => r.renewedFrom as string),
    )
    return certifications
      .filter((name) => {
        if (expiredLinkedNames.has(name)) {
          // Shown inline under the renewed credential instead of as a duplicate search result
          return false
        }
        if (!query) return true
        const meta = certRecords[name]
        const prev = meta?.renewedFrom || ""
        return name.toLowerCase().includes(query) || prev.toLowerCase().includes(query)
      })
      .map((name) => {
        const meta = certRecords[name]
        const prevMeta = meta?.renewedFrom ? certRecords[meta.renewedFrom] : undefined
        return { name, meta, prevName: meta?.renewedFrom, prevMeta }
      })
  }, [certifications, certRecords, certSearch])

  const formatProjectExportDescription = (p: ProjRow) => {
    const chunks: string[] = []
    if (p.myRole?.trim()) chunks.push(`My role: ${p.myRole.trim()}`)
    if (p.contributors?.trim()) chunks.push(`Contributors: ${p.contributors.trim()}`)
    if (p.description.trim()) chunks.push(p.description.trim())
    if (projectViewMode === "application" && p.privateDescription?.trim()) {
      chunks.push(p.privateDescription.trim())
    }
    return chunks.join(" | ")
  }

  const buildPayload = () => ({
    templateId,
    title: title.trim() || "ATS Master CV",
    targetRole: targetRole.trim() || headline.trim(),
    fullName: fullName.trim(),
    headline: headline.trim(),
    email: email.trim(),
    phone: phone.trim(),
    location: location.trim(),
    linkedin: linkedin.trim(),
    portfolio: portfolio.trim(),
    summary: summary.trim(),
    skills: skills.map((s) => s.trim()).filter(Boolean),
    softSkills: softSkills.map((s) => s.trim()).filter(Boolean),
    languages: languages.map((s) => s.trim()).filter(Boolean),
    experience: mapExpRows(experience),
    internships: mapExpRows(internships),
    education: education
      .filter((e) => e.degree.trim() || e.institution.trim())
      .map((e) => ({
        degree: e.degree.trim(),
        institution: e.institution.trim(),
        year: e.year.trim(),
        score: e.score.trim(),
      })),
    projects: projects
      .filter((p) => p.name.trim())
      .map((p) => ({
        name: p.name.trim(),
        description: formatProjectExportDescription(p),
        link: p.link.trim(),
      })),
    certifications: certifications.map((c) => c.trim()).filter(Boolean),
    setAsDefault,
  })

  const handleSaveToVault = async () => {
    setErrorMsg("")
    if (!fullName.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrorMsg("Full name and valid email are required.")
      return
    }
    setSaving(true)
    try {
      const res = await fetch("/api/resumes/build", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(buildPayload()),
        signal: AbortSignal.timeout(20000),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        atsScore?: number
        resume?: {
          id: string
          title: string
          fileName: string
          targetRole?: string
          atsScore?: number
          isDefault?: boolean
          fileSize?: string
          primarySkills?: string[]
        }
      }
      if (!res.ok || !data.resume) {
        setErrorMsg(data.error || `Failed to save CV (HTTP ${res.status})`)
        return
      }
      const r = data.resume
      const created: ResumeVersion = {
        id: r.id,
        title: r.title,
        fileName: r.fileName,
        targetRole: r.targetRole || "",
        targetDomain: templateId,
        atsScore: r.atsScore ?? data.atsScore ?? atsAnalysis.score,
        isDefault: Boolean(r.isDefault),
        lastUpdated: "Just now",
        fileSize: r.fileSize || "DOCX",
        downloadsCount: 0,
        primarySkills: r.primarySkills || [],
        summary: summary.trim(),
      }
      setResumeVersions([
        ...(created.isDefault
          ? resumeVersions.map((v) => ({ ...v, isDefault: false }))
          : resumeVersions),
        created,
      ])
      setToast(`Saved "${created.title}" (${created.atsScore}% ATS score) to your Resume Vault!`)
    } catch {
      setErrorMsg("Network error while saving CV to Resume Vault.")
    } finally {
      setSaving(false)
    }
  }

  const handleDownloadDocx = async () => {
    setErrorMsg("")
    if (!fullName.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setErrorMsg("Full name and valid email are required before downloading.")
      return
    }
    setDownloading(true)
    try {
      const res = await fetch("/api/resumes/build-download", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(buildPayload()),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string }
        setErrorMsg(errBody.error || `Download failed (HTTP ${res.status})`)
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = `${fullName.trim().replace(/[^a-zA-Z0-9_-]+/g, "_") || "ATS_Resume"}_ATS_CV.docx`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
      setToast("Downloaded ATS-friendly DOCX resume.")
    } catch {
      setErrorMsg("Network error while downloading DOCX.")
    } finally {
      setDownloading(false)
    }
  }

  const activeTemplate = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0]
  const validExps = experience.filter((e) => e.role.trim() || e.company.trim())
  const validInterns = internships.filter((e) => e.role.trim() || e.company.trim())
  const validEdus = education.filter((e) => e.degree.trim() || e.institution.trim())
  const validProjs = projects.filter((p) => p.name.trim())

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-2 sm:px-4 py-2">
      {/* Header */}
      <div className="print:hidden flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => navigate("/candidate/resume")}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0369A1] hover:underline cursor-pointer"
            >
              <ArrowLeft size={14} /> Resume Vault
            </button>
            <Badge tone="green">Free ATS-Friendly Resume Maker</Badge>
            <Badge tone="blue">Canva-Inspired Templates</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Pick Your Template &amp; Build Your Resume
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Switch templates anytime, fill in your projects, internships, and skills, and download as PDF/DOCX or save directly to your Resume Vault.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            onClick={() => void handleOpenResumeImportPreview()}
            disabled={importingPreview}
          >
            <Upload size={15} /> {importingPreview ? "Reading résumé..." : "Import from Résumé"}
          </Button>
          <Button variant="secondary" onClick={loadFromProfile}>
            <UserCheck size={15} /> Load from Profile
          </Button>
          <Button variant="secondary" onClick={() => window.print()}>
            <Printer size={15} /> Download PDF
          </Button>
          <Button variant="secondary" onClick={handleDownloadDocx} disabled={downloading}>
            <Download size={15} /> {downloading ? "Generating..." : "Download DOCX"}
          </Button>
          <Button onClick={handleSaveToVault} disabled={saving}>
            <Sparkles size={15} /> {saving ? "Saving..." : "Save to Vault"}
          </Button>
        </div>
      </div>

      {/* 3-Step Flow + AI Resume Analyser Banner */}
      <div className="print:hidden grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-8 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 bg-sky-50/40 border-sky-200/80">
          {[
            ["1", "Choose a template", "Pick a Canva-inspired or ATS layout; switch anytime."],
            ["2", "Add your details", "Fill in projects, internships, soft/hard skills & education."],
            ["3", "Download your resume", "Export as PDF/DOCX or save for 1-click applications."],
          ].map(([num, heading, sub]) => (
            <div key={num} className="flex items-start gap-2.5">
              <span className="w-6 h-6 rounded-full bg-[#0369A1] text-white text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
                {num}
              </span>
              <div>
                <strong className="text-xs font-bold text-gray-900 block">{heading}</strong>
                <span className="text-[11px] text-gray-600 leading-snug block">{sub}</span>
              </div>
            </div>
          ))}
        </Card>

        <Card className="lg:col-span-4 p-4 flex items-center justify-between gap-3">
          <div>
            <strong className="text-xs font-bold text-gray-900 block">Have a resume already?</strong>
            <span className="text-[11px] text-gray-600 block mt-0.5">
              Check its ATS score &amp; improvement areas with our AI analyser.
            </span>
          </div>
          <Button variant="secondary" onClick={() => navigate("/candidate/resume")}>
            <Upload size={14} /> Upload
          </Button>
        </Card>
      </div>

      {/* Step 1: Template Picker */}
      <Card className="print:hidden p-5 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Layers size={16} className="text-[#0369A1]" />
            <h2 className="text-sm font-bold text-gray-900">Step 1 · Choose a Template (Switch Anytime)</h2>
          </div>
          <span className="text-xs text-gray-500">Active: <strong>{activeTemplate.name}</strong></span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {TEMPLATES.map((tpl) => {
            const active = tpl.id === templateId
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setTemplateId(tpl.id)
                  setToast(`Switched template to "${tpl.name}"`)
                }}
                className={`text-left p-3.5 rounded-xl border transition cursor-pointer ${
                  active
                    ? "border-[#0369A1] bg-sky-50/50 ring-2 ring-[#0369A1]/20"
                    : "border-gray-200 bg-white hover:border-gray-300"
                }`}
              >
                <div className="flex items-center gap-2 mb-2">
                  <div
                    className="w-8 h-10 rounded border border-gray-200 flex overflow-hidden flex-shrink-0 bg-white"
                    aria-hidden="true"
                  >
                    {tpl.sidebarBg ? (
                      <>
                        <div className="w-3 h-full" style={{ backgroundColor: tpl.sidebarBg }} />
                        <div className="flex-1 p-1 space-y-1">
                          <div className="h-1 w-full rounded bg-gray-300" />
                          <div className="h-1 w-3/4 rounded bg-gray-200" />
                        </div>
                      </>
                    ) : (
                      <div className="w-full p-1 space-y-1">
                        <div className="h-1.5 w-full rounded" style={{ backgroundColor: tpl.accent }} />
                        <div className="h-1 w-3/4 rounded bg-gray-300" />
                        <div className="h-1 w-full rounded bg-gray-200" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <strong className="text-xs font-bold text-gray-900 block truncate">{tpl.name}</strong>
                    <span className="text-[10px] font-semibold" style={{ color: tpl.accent }}>
                      {tpl.badge}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-gray-600 leading-snug">{tpl.subtitle}</p>
              </button>
            )
          })}
        </div>
      </Card>

      {errorMsg && (
        <div className="print:hidden p-3 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-medium">
          {errorMsg}
        </div>
      )}

      {/* Main Split: Step 2 Editor (Left) + ATS Score & Step 3 Live Preview (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Editor Column */}
        <div className="print:hidden xl:col-span-6 space-y-5">
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">Step 2 · Contact &amp; Header</h2>
              <label className="check text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={setAsDefault}
                  onChange={(e) => setSetAsDefault(e.target.checked)}
                />
                Set as default CV
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Vault Version Title</label>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Canva Navy CV" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Target Role</label>
                <Input value={targetRole} onChange={(e) => setTargetRole(e.target.value)} placeholder="e.g. Software Engineer" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Full Name *</label>
                <Input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Sri Charan" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Headline / Student Status</label>
                <Input
                  value={headline}
                  onChange={(e) => {
                    setHeadline(e.target.value)
                    setHeadlineManuallyEdited(true)
                  }}
                  placeholder="Engineering Student / Full-Stack Dev"
                />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Email *</label>
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@email.com" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Phone</label>
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">City / Location</label>
                <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Hyderabad, India" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">LinkedIn / GitHub URL</label>
                <Input value={linkedin} onChange={(e) => setLinkedin(e.target.value)} placeholder="github.com/username" />
              </div>
              <div className="md:col-span-2">
                <label className="block font-semibold text-gray-700 mb-1">Portfolio / Website URL</label>
                <Input value={portfolio} onChange={(e) => setPortfolio(e.target.value)} placeholder="https://yourportfolio.dev" />
              </div>
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-base font-bold text-gray-900">Career Objective / Summary</h2>
            <textarea
              className="textarea w-full min-h-[92px]"
              aria-label="Career objective or summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Summarize your skills, projects, and target role in 2-4 crisp sentences..."
            />
          </Card>

          <Card className="p-5 space-y-4">
            <h2 className="text-base font-bold text-gray-900">Hard Skills, Soft Skills &amp; Languages</h2>
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-gray-700">Hard / Technical Skills</label>
              <div className="flex gap-2">
                <Input
                  value={skillInput}
                  onChange={(e) => setSkillInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      addTag(skillInput, setSkillInput, setSkills)
                    }
                  }}
                  placeholder="Java, Python, React, TypeScript (comma-separated)..."
                />
                <Button variant="secondary" onClick={() => addTag(skillInput, setSkillInput, setSkills)}>
                  <Plus size={14} /> Add
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {skills.map((skill) => {
                  const ev = skillEvidence[skill]
                  return (
                    <span
                      key={skill}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-medium ${
                        ev?.needsReview
                          ? "bg-amber-50 border-amber-300 text-amber-950"
                          : "bg-sky-50 border-sky-200 text-sky-900"
                      }`}
                    >
                      {skill}
                      <button
                        type="button"
                        title={
                          ev
                            ? `${ev.needsReview ? "Needs review · " : ""}Used at ${ev.sourceLabel}${ev.when ? ` (${ev.when})` : ""}`
                            : "Link role or project evidence"
                        }
                        onClick={() => {
                          setEditingEvidenceSkill(editingEvidenceSkill === skill ? null : skill)
                          setEvidenceDraftSource(ev?.sourceLabel || evidenceSourceOptions[0]?.label || "")
                          setEvidenceDraftWhen(ev?.when || evidenceSourceOptions[0]?.period || "")
                        }}
                        className={`inline-flex items-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
                          ev?.needsReview
                            ? "text-amber-700 hover:text-amber-900"
                            : ev
                              ? "text-emerald-700 hover:text-emerald-900"
                              : "text-sky-700 hover:text-sky-900"
                        }`}
                      >
                        <Link2 size={10} />
                        {ev?.needsReview ? "Review" : ev ? "Linked" : "Evidence"}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSkills(skills.filter((s) => s !== skill))}
                        className="text-sky-700 hover:text-red-600 font-bold cursor-pointer"
                      >
                        ×
                      </button>
                    </span>
                  )
                })}
              </div>

              {/* MC-162: Review banner when a linked role/internship/project is removed */}
              {skillsNeedingReview.length > 0 && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <AlertTriangle size={14} className="shrink-0 text-amber-700" />
                    <span>
                      Linked role/project was removed. Please review evidence for:{" "}
                      <strong>{skillsNeedingReview.join(", ")}</strong>
                    </span>
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-7 text-[11px] px-2 text-amber-900"
                    onClick={() => {
                      setSkillEvidence((prev) => {
                        const next = { ...prev }
                        skillsNeedingReview.forEach((s) => {
                          if (next[s]) next[s] = { ...next[s], needsReview: false }
                        })
                        return next
                      })
                    }}
                  >
                    Dismiss review
                  </Button>
                </div>
              )}

              {/* MC-162: Inline evidence editor */}
              {editingEvidenceSkill && (
                <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-gray-900">
                      Evidence for &ldquo;{editingEvidenceSkill}&rdquo;
                    </strong>
                    <Badge tone="amber">Local tracking</Badge>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      aria-label="Evidence source"
                      value={evidenceDraftSource}
                      onChange={(e) => {
                        const chosen = evidenceSourceOptions.find((o) => o.label === e.target.value)
                        setEvidenceDraftSource(e.target.value)
                        if (chosen?.period && !evidenceDraftWhen) setEvidenceDraftWhen(chosen.period)
                      }}
                      className="input h-8 text-xs bg-white"
                    >
                      <option value="">Select role, internship, or project...</option>
                      {evidenceSourceOptions.map((opt) => (
                        <option key={`${opt.type}-${opt.label}`} value={opt.label}>
                          [{opt.type}] {opt.label}
                        </option>
                      ))}
                    </select>
                    <Input
                      className="h-8 text-xs bg-white"
                      placeholder="When used (e.g. 2023–2025)"
                      value={evidenceDraftWhen}
                      onChange={(e) => setEvidenceDraftWhen(e.target.value)}
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      type="button"
                      variant="ghost"
                      className="h-7 text-xs px-2"
                      onClick={() => setEditingEvidenceSkill(null)}
                    >
                      Cancel
                    </Button>
                    {skillEvidence[editingEvidenceSkill] && (
                      <Button
                        type="button"
                        variant="ghost"
                        className="h-7 text-xs px-2 text-red-600"
                        onClick={() => {
                          setSkillEvidence((prev) => {
                            const next = { ...prev }
                            delete next[editingEvidenceSkill]
                            return next
                          })
                          setEditingEvidenceSkill(null)
                        }}
                      >
                        Clear link
                      </Button>
                    )}
                    <Button
                      type="button"
                      className="h-7 text-xs px-3"
                      disabled={!evidenceDraftSource.trim()}
                      onClick={() => {
                        const matched = evidenceSourceOptions.find((o) => o.label === evidenceDraftSource)
                        setSkillEvidence((prev) => ({
                          ...prev,
                          [editingEvidenceSkill]: {
                            sourceType: matched?.type || "role",
                            sourceLabel: evidenceDraftSource.trim(),
                            when: evidenceDraftWhen.trim(),
                            needsReview: false,
                          },
                        }))
                        setEditingEvidenceSkill(null)
                        setToast(`Linked "${editingEvidenceSkill}" to ${evidenceDraftSource.trim()}.`)
                      }}
                    >
                      Save evidence
                    </Button>
                  </div>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-gray-700">Soft Skills</label>
                <div className="flex gap-2">
                  <Input
                    value={softSkillInput}
                    onChange={(e) => setSoftSkillInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        addTag(softSkillInput, setSoftSkillInput, setSoftSkills, 20)
                      }
                    }}
                    placeholder="Leadership, Teamwork..."
                  />
                  <Button variant="secondary" onClick={() => addTag(softSkillInput, setSoftSkillInput, setSoftSkills, 20)}>
                    <Plus size={14} />
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {softSkills.map((s) => (
                    <span key={s} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 text-[11px] text-gray-800">
                      {s}
                      <button type="button" onClick={() => setSoftSkills(softSkills.filter((x) => x !== s))} className="hover:text-red-600 font-bold cursor-pointer">×</button>
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-gray-700">Languages</label>
                <div className="flex gap-2">
                  <Input
                    value={languageInput}
                    onChange={(e) => setLanguageInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        addTag(languageInput, setLanguageInput, setLanguages, 15)
                      }
                    }}
                    placeholder="English (Fluent), Hindi..."
                  />
                  <Button variant="secondary" onClick={() => addTag(languageInput, setLanguageInput, setLanguages, 15)}>
                    <Plus size={14} />
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {languages.map((l) => (
                    <span key={l} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 text-[11px] text-gray-800">
                      {l}
                      <button type="button" onClick={() => setLanguages(languages.filter((x) => x !== l))} className="hover:text-red-600 font-bold cursor-pointer">×</button>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </Card>

          {/* Education */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">Education</h2>
              <Button variant="secondary" onClick={() => setEducation([...education, { id: nextCvRowId("edu"), degree: "", institution: "", year: "", score: "" }])}>
                <Plus size={14} /> Add Education
              </Button>
            </div>
            {education.map((edu, idx) => (
              <div key={edu.id} className="p-3.5 rounded-xl border border-gray-200 bg-gray-50/50 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-gray-600">Education #{idx + 1}</span>
                  {education.length > 1 && (
                    <button
                      type="button"
                      className="text-red-600 hover:text-red-700 inline-flex items-center gap-1 font-semibold"
                      onClick={() => setEducation(education.filter((x) => x.id !== edu.id))}
                    >
                      <Trash2 size={12} /> Remove
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <Input value={edu.degree} onChange={(e) => setEducation(education.map((x) => (x.id === edu.id ? { ...x, degree: e.target.value } : x)))} placeholder="Degree (e.g. B.Tech, CSIT)" />
                  <Input value={edu.institution} onChange={(e) => setEducation(education.map((x) => (x.id === edu.id ? { ...x, institution: e.target.value } : x)))} placeholder="Institution / University" />
                  <Input value={edu.year} onChange={(e) => setEducation(education.map((x) => (x.id === edu.id ? { ...x, year: e.target.value } : x)))} placeholder="Year or range (e.g. 2022 or 2025-29)" />
                  <Input value={edu.score} onChange={(e) => setEducation(education.map((x) => (x.id === edu.id ? { ...x, score: e.target.value } : x)))} placeholder="CGPA / Percentage (e.g. CGPA: 8.94)" />
                </div>
                {edu.year.trim() && isYearOnlyDate(edu.year) && (
                  <p className="text-[11px] text-emerald-700 font-medium">
                    Year precision preserved (&ldquo;{edu.year.trim()}&rdquo; exports without inventing a month).
                  </p>
                )}
              </div>
            ))}
          </Card>

          {/* Projects */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">Projects</h2>
              <Button variant="secondary" onClick={() => setProjects([...projects, { id: nextCvRowId("proj"), name: "", description: "", link: "" }])}>
                <Plus size={14} /> Add Project
              </Button>
            </div>
            {projects.map((proj, idx) => (
              <div key={proj.id} className="p-3 rounded-xl border border-gray-200 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-gray-600">Project #{idx + 1}</span>
                  {projects.length > 1 && (
                    <button
                      type="button"
                      className="text-red-600 hover:text-red-700 inline-flex items-center gap-1 font-semibold"
                      onClick={() => {
                        const removedLabel = proj.name.trim()
                        setProjects(projects.filter((x) => x.id !== proj.id))
                        flagSkillsForRemovedSource(removedLabel)
                      }}
                    >
                      <Trash2 size={12} /> Remove
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <Input value={proj.name} onChange={(e) => setProjects(projects.map((x) => (x.id === proj.id ? { ...x, name: e.target.value } : x)))} placeholder="Project Name (e.g. Timetable Management System)" />
                  <Input value={proj.link} onChange={(e) => setProjects(projects.map((x) => (x.id === proj.id ? { ...x, link: e.target.value } : x)))} placeholder="GitHub / Live URL" />
                </div>
                <textarea
                  className="textarea w-full min-h-[68px]"
                  aria-label={`Project ${idx + 1} public description`}
                  value={proj.description}
                  onChange={(e) => setProjects(projects.map((x) => (x.id === proj.id ? { ...x, description: e.target.value } : x)))}
                  placeholder="Public description (omits private client names)..."
                />
                {/* MC-167: separate application-only project description */}
                <label className="block space-y-1">
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                    <Lock size={11} /> Application-only description (optional · local only)
                  </span>
                  <textarea
                    className="textarea w-full min-h-[54px]"
                    aria-label={`Project ${idx + 1} application-only description`}
                    value={proj.privateDescription || ""}
                    onChange={(e) => setProjects(projects.map((x) => (x.id === proj.id ? { ...x, privateDescription: e.target.value } : x)))}
                    placeholder="Shown only in Application View / permitted exports (e.g. private client name)..."
                  />
                </label>
                {/* MC-169: multi-contributor portfolio item + distinct personal role */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                      <Users size={11} /> Contributors (comma-separated)
                    </span>
                    <Input
                      value={proj.contributors || ""}
                      onChange={(e) => setProjects(projects.map((x) => (x.id === proj.id ? { ...x, contributors: e.target.value } : x)))}
                      placeholder="e.g. Ananya R., Vikram S."
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[11px] font-semibold text-slate-600 block">
                      Your specific role / contribution
                    </span>
                    <Input
                      value={proj.myRole || ""}
                      onChange={(e) => setProjects(projects.map((x) => (x.id === proj.id ? { ...x, myRole: e.target.value } : x)))}
                      placeholder="e.g. Designed API schema & auth flow"
                    />
                  </label>
                </div>
              </div>
            ))}
          </Card>

          {/* Internships & Work Experience */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">Internships &amp; Work Experience</h2>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setInternships([...internships, { role: "", company: "", location: "", period: "", bulletsText: "" }])}>
                  <Plus size={14} /> Add Internship
                </Button>
                <Button variant="secondary" onClick={() => setExperience([...experience, { role: "", company: "", location: "", period: "", bulletsText: "" }])}>
                  <Plus size={14} /> Add Job
                </Button>
              </div>
            </div>

            {employmentTimeline && (
              <div className="rounded-xl border border-sky-200 bg-sky-50/40 p-3.5 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-bold text-slate-900">
                    <CalendarRange size={14} className="text-[#0369A1]" />
                    Concurrent Experience Timeline
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge tone="blue">
                      Total unique tenure: {formatMonths(employmentTimeline.uniqueMonths)}
                    </Badge>
                    {employmentTimeline.overlapMonths > 0 && (
                      <Badge tone="amber">
                        {formatMonths(employmentTimeline.overlapMonths)} overlap counted once
                      </Badge>
                    )}
                  </div>
                </div>
                <div className="space-y-1.5">
                  {employmentTimeline.entries.map((entry) => {
                    const leftPct = ((entry.start - employmentTimeline.minStart) / employmentTimeline.span) * 100
                    const widthPct = Math.max(4, ((entry.end - entry.start) / employmentTimeline.span) * 100)
                    return (
                      <div key={entry.id} className="space-y-0.5">
                        <div className="flex items-center justify-between text-[11px] text-gray-700">
                          <span className="font-medium truncate pr-2">{entry.label}</span>
                          <span className="text-gray-500 shrink-0">{entry.period}</span>
                        </div>
                        <div className="relative h-2.5 w-full rounded-full bg-white border border-gray-200 overflow-hidden">
                          <div
                            className={`absolute top-0 bottom-0 rounded-full ${
                              entry.kind === "internship" ? "bg-emerald-500" : "bg-[#0369A1]"
                            }`}
                            style={{ left: `${leftPct}%`, width: `${Math.min(100 - leftPct, widthPct)}%` }}
                          />
                          {employmentTimeline.overlaps.map((ov, ovIdx) => {
                            const oLeft = ((ov.start - employmentTimeline.minStart) / employmentTimeline.span) * 100
                            const oWidth = Math.max(2, ((ov.end - ov.start) / employmentTimeline.span) * 100)
                            return (
                              <div
                                key={`${entry.id}-ov-${ovIdx}`}
                                title={`Concurrent overlap: ${formatMonthIdx(ov.start)} – ${formatMonthIdx(ov.end - 1)}`}
                                className="absolute top-0 bottom-0 bg-amber-400/70"
                                style={{ left: `${oLeft}%`, width: `${Math.min(100 - oLeft, oWidth)}%` }}
                              />
                            )
                          })}
                        </div>
                      </div>
                    )
                  })}
                </div>
                <div className="flex items-center justify-between text-[10px] text-gray-500 pt-0.5">
                  <span>
                    {employmentTimeline.entries.some((e) => e.yearPrecision)
                      ? "Year-only entries keep year precision"
                      : formatMonthIdx(employmentTimeline.minStart)}
                  </span>
                  <span>
                    {employmentTimeline.entries.some((e) => e.yearPrecision)
                      ? `${Math.floor((employmentTimeline.maxEnd - 1) / 12)}`
                      : formatMonthIdx(employmentTimeline.maxEnd - 1)}
                  </span>
                </div>
              </div>
            )}

            {internships.map((intern, idx) => (
              <div key={`intern-${idx}`} className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/30 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <strong className="text-emerald-900">Internship #{idx + 1}</strong>
                  <button
                    type="button"
                    onClick={() => {
                      const removedLabel = [intern.role.trim(), intern.company.trim()].filter(Boolean).join(" @ ")
                      setInternships(internships.filter((_, i) => i !== idx))
                      flagSkillsForRemovedSource(removedLabel)
                    }}
                    className="text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 size={12} /> Remove
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <Input value={intern.role} onChange={(e) => setInternships(internships.map((x, i) => (i === idx ? { ...x, role: e.target.value } : x)))} placeholder="Intern Role" />
                  <Input value={intern.company} onChange={(e) => setInternships(internships.map((x, i) => (i === idx ? { ...x, company: e.target.value } : x)))} placeholder="Company" />
                  <Input value={intern.location} onChange={(e) => setInternships(internships.map((x, i) => (i === idx ? { ...x, location: e.target.value } : x)))} placeholder="Location" />
                  <Input value={intern.period} onChange={(e) => setInternships(internships.map((x, i) => (i === idx ? { ...x, period: e.target.value } : x)))} placeholder="Duration" />
                </div>
                <textarea aria-label={`Internship ${idx + 1} bullet points`} className="textarea w-full min-h-[68px]" value={intern.bulletsText} onChange={(e) => setInternships(internships.map((x, i) => (i === idx ? { ...x, bulletsText: e.target.value } : x)))} placeholder="One bullet per line..." />
              </div>
            ))}

            {experience.map((exp, idx) => (
              <div key={`exp-${idx}`} className="p-3.5 rounded-xl border border-gray-200 bg-gray-50/50 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <strong className="text-gray-800">Work Experience #{idx + 1}</strong>
                  {experience.length > 1 && (
                    <button
                      type="button"
                      onClick={() => {
                        const removedLabel = [exp.role.trim(), exp.company.trim()].filter(Boolean).join(" @ ")
                        setExperience(experience.filter((_, i) => i !== idx))
                        flagSkillsForRemovedSource(removedLabel)
                      }}
                      className="text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Trash2 size={12} /> Remove
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <Input value={exp.role} onChange={(e) => setExperience(experience.map((x, i) => (i === idx ? { ...x, role: e.target.value } : x)))} placeholder="Job Title" />
                  <div className="flex items-center gap-1.5">
                    <Input
                      value={exp.company}
                      onChange={(e) => {
                        const val = e.target.value
                        setExperience(experience.map((x, i) => (i === idx ? { ...x, company: val } : x)))
                      }}
                      placeholder="Company Name"
                    />
                    <button
                      type="button"
                      title={exp.companyLocked ? "Approved spelling locked across re-imports" : "Lock approved company name spelling across re-imports"}
                      onClick={() => {
                        const nextLocked = !exp.companyLocked
                        const trimmed = exp.company.trim()
                        setExperience(experience.map((x, i) => (i === idx ? { ...x, companyLocked: nextLocked } : x)))
                        if (trimmed) {
                          const key = normalizeOrgKey(trimmed)
                          setLockedCompanies((prev) => {
                            const copy = { ...prev }
                            if (nextLocked && key) copy[key] = trimmed
                            else if (key) delete copy[key]
                            return copy
                          })
                        }
                      }}
                      className={`shrink-0 px-2 py-1.5 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        exp.companyLocked
                          ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                          : "border-gray-200 bg-white text-gray-600 hover:border-gray-300"
                      }`}
                    >
                      {exp.companyLocked ? "Locked" : "Lock"}
                    </button>
                  </div>
                  <Input value={exp.location} onChange={(e) => setExperience(experience.map((x, i) => (i === idx ? { ...x, location: e.target.value } : x)))} placeholder="Location" />
                  <Input value={exp.period} onChange={(e) => setExperience(experience.map((x, i) => (i === idx ? { ...x, period: e.target.value } : x)))} placeholder="Duration" />
                </div>
                <textarea aria-label={`Work experience ${idx + 1} bullet points`} className="textarea w-full min-h-[68px]" value={exp.bulletsText} onChange={(e) => setExperience(experience.map((x, i) => (i === idx ? { ...x, bulletsText: e.target.value } : x)))} placeholder="One achievement bullet per line..." />
              </div>
            ))}
          </Card>

          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold text-gray-900">Certifications (Optional)</h2>
              <Badge tone="amber">Renewal tracking · local</Badge>
            </div>
            <div className="flex gap-2">
              <Input
                value={certInput}
                onChange={(e) => setCertInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    addTag(certInput, setCertInput, setCertifications, 15)
                  }
                }}
                placeholder="Add certification and press Enter..."
              />
              <Button variant="secondary" onClick={() => addTag(certInput, setCertInput, setCertifications, 15)}>
                <Plus size={14} /> Add
              </Button>
            </div>
            {certifications.length > 0 && (
              <div className="space-y-2">
                <Input
                  value={certSearch}
                  onChange={(e) => setCertSearch(e.target.value)}
                  placeholder="Search certifications (groups renewed with expired)..."
                  className="h-8 text-xs"
                />
                <div className="space-y-1.5">
                  {filteredCertDisplay.map(({ name, meta, prevName, prevMeta }) => (
                    <div key={name} className="rounded-xl border border-gray-200 bg-gray-50/70 px-3 py-2 text-xs space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <strong className="text-gray-900">{name}</strong>
                          <Badge tone={meta?.status === "expired" ? "amber" : "green"}>
                            {meta?.status === "renewed" ? "Renewed (valid)" : meta?.status === "expired" ? "Expired" : "Active"}
                          </Badge>
                          {meta?.issuedDate && <span className="text-[11px] text-gray-500">Issued: {meta.issuedDate}</span>}
                          {prevName && (
                            <span className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
                              Renewed from {prevName}{prevMeta?.issuedDate ? ` (Issued: ${prevMeta.issuedDate})` : ""}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setEditingCert(editingCert === name ? null : name)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0369A1] hover:underline cursor-pointer"
                          >
                            <RefreshCw size={11} /> Renewal / dates
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCertifications(certifications.filter((c) => c !== name))
                              if (editingCert === name) setEditingCert(null)
                            }}
                            className="text-gray-500 hover:text-red-600 font-bold cursor-pointer"
                          >
                            ×
                          </button>
                        </div>
                      </div>
                      {editingCert === name && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1.5 border-t border-gray-200">
                          <Input
                            placeholder="Issued date / year (e.g. 2024)"
                            value={meta?.issuedDate || ""}
                            onChange={(e) =>
                              setCertRecords((prev) => ({
                                ...prev,
                                [name]: { ...(prev[name] || { status: "active" }), issuedDate: e.target.value },
                              }))
                            }
                            className="h-7 text-xs bg-white"
                          />
                          <Input
                            placeholder="Expiry date / year (optional)"
                            value={meta?.expiryDate || ""}
                            onChange={(e) =>
                              setCertRecords((prev) => ({
                                ...prev,
                                [name]: { ...(prev[name] || { status: "active" }), expiryDate: e.target.value },
                              }))
                            }
                            className="h-7 text-xs bg-white"
                          />
                          <select
                            aria-label={`Status for ${name}`}
                            value={meta?.status || "active"}
                            onChange={(e) =>
                              setCertRecords((prev) => ({
                                ...prev,
                                [name]: {
                                  ...(prev[name] || { status: "active" }),
                                  status: e.target.value as CertRecordMeta["status"],
                                },
                              }))
                            }
                            className="input h-7 text-xs py-0 bg-white"
                          >
                            <option value="active">Active</option>
                            <option value="expired">Expired</option>
                            <option value="renewed">Renewed (link prior expired)</option>
                          </select>
                          {meta?.status === "renewed" && (
                            <select
                              aria-label={`Prior expired credential for ${name}`}
                              value={meta?.renewedFrom || ""}
                              onChange={(e) =>
                                setCertRecords((prev) => ({
                                  ...prev,
                                  [name]: {
                                    ...(prev[name] || { status: "renewed" }),
                                    renewedFrom: e.target.value || undefined,
                                  },
                                }))
                              }
                              className="input h-7 text-xs py-0 bg-white"
                            >
                              <option value="">Link expired credential...</option>
                              {certifications
                                .filter((c) => c !== name)
                                .map((c) => (
                                  <option key={c} value={c}>{c}</option>
                                ))}
                            </select>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* Right Column: ATS Score + Step 3 Live Preview */}
        <div className="xl:col-span-6 space-y-5 xl:sticky xl:top-4">
          <Card className="print:hidden p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText size={17} className="text-[#0369A1]" />
                <h3 className="text-sm font-bold text-gray-900">ATS Compatibility Score</h3>
              </div>
              <Badge tone={atsAnalysis.score >= 80 ? "green" : atsAnalysis.score >= 60 ? "blue" : "amber"}>
                {atsAnalysis.score}%
              </Badge>
            </div>
            <Progress value={atsAnalysis.score} />
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 text-xs">
              {atsAnalysis.checks.map((c) => (
                <li key={c.label} className="flex items-center gap-2 text-gray-700">
                  <span className={`w-2 h-2 rounded-full flex-shrink-0 ${c.ok ? "bg-emerald-500" : "bg-amber-400"}`} />
                  <span className={c.ok ? "text-gray-800" : "text-gray-500"}>{c.label}</span>
                </li>
              ))}
            </ul>
          </Card>

          {/* MC-165: Orphan bullet / page-break warning */}
          {orphanBulletWarning && (
            <div
              role="alert"
              className="print:hidden rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex items-start gap-2"
            >
              <AlertTriangle size={15} className="shrink-0 mt-0.5 text-amber-700" />
              <div>
                <strong>Page-break suggestion:</strong> An estimated final bullet (~{orphanBulletWarning.overflowLines} line{orphanBulletWarning.overflowLines === 1 ? "" : "s"}) may wrap onto a page by itself in the exported file.
                {orphanBulletWarning.lastBullet && (
                  <span className="block text-[11px] text-amber-900 mt-0.5">
                    Trailing bullet: &ldquo;{orphanBulletWarning.lastBullet}&rdquo;
                  </span>
                )}
              </div>
            </div>
          )}

          {/* MC-167 & MC-168: Preview visibility & reading-order controls */}
          <div className="print:hidden flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-white px-3.5 py-2 text-xs">
            <div className="flex items-center gap-1.5">
              <Button
                variant={projectViewMode === "public" ? "primary" : "secondary"}
                className="h-7 text-xs px-2.5"
                onClick={() => setProjectViewMode("public")}
              >
                Public Profile View
              </Button>
              <Button
                variant={projectViewMode === "application" ? "primary" : "secondary"}
                className="h-7 text-xs px-2.5"
                onClick={() => setProjectViewMode("application")}
              >
                Application View
              </Button>
            </div>
            {templateId === "canva-navy" && (
              <Button
                variant={showReadingOrder ? "primary" : "secondary"}
                className="h-7 text-xs px-2.5"
                onClick={() => setShowReadingOrder((prev) => !prev)}
              >
                <Eye size={13} /> {showReadingOrder ? "Visual Preview" : "Reading Order"}
              </Button>
            )}
          </div>

          {/* MC-168: Plain-text reading order for two-column CV design */}
          {templateId === "canva-navy" && showReadingOrder && (
            <Card className="p-5 bg-slate-50 border border-slate-200 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <strong className="text-slate-900">Plain-Text ATS Reading Order (Two-Column Check)</strong>
                <Badge tone="amber">Linear extraction view</Badge>
              </div>
              <p className="text-[11px] text-slate-600">
                Simple parsers read the left sidebar before the main work history column. Check below that no sidebar item interrupts an experience entry.
              </p>
              <ol className="space-y-2 list-decimal pl-4">
                {plainTextReadingOrder.map((block, idx) => (
                  <li key={`${block.section}-${idx}`} className="rounded-lg border border-slate-200 bg-white p-2.5">
                    <div className="flex items-center gap-2 mb-0.5">
                      <strong className="text-slate-900">{block.section}</strong>
                      <Badge tone={block.column === "sidebar" ? "purple" : "blue"}>
                        {block.column}
                      </Badge>
                    </div>
                    <p className="whitespace-pre-wrap text-slate-700">{block.text}</p>
                  </li>
                ))}
              </ol>
            </Card>
          )}

          {/* Live Template Preview */}
          {templateId === "canva-navy" ? (
            <Card className="overflow-hidden border border-gray-200 shadow-xs bg-white grid grid-cols-12 min-h-[680px]">
              {/* Canva #123652 Navy Sidebar */}
              <aside className="col-span-4 bg-[#123652] text-white p-5 space-y-5 text-xs">
                <div className="space-y-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-widest border-b border-white/25 pb-1">
                    Contact
                  </h3>
                  <div className="space-y-1.5 text-[11px] text-white/90 break-words">
                    {phone.trim() && (
                      <div className="flex items-center gap-1.5"><Phone size={11} className="flex-shrink-0" /> {phone.trim()}</div>
                    )}
                    {email.trim() && (
                      <div className="flex items-center gap-1.5"><Mail size={11} className="flex-shrink-0" /> {email.trim()}</div>
                    )}
                    {location.trim() && (
                      <div className="flex items-center gap-1.5"><MapPin size={11} className="flex-shrink-0" /> {location.trim()}</div>
                    )}
                    {linkedin.trim() && <div className="text-sky-200">{linkedin.trim()}</div>}
                  </div>
                </div>

                {softSkills.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-[11px] font-bold uppercase tracking-widest border-b border-white/25 pb-1">
                      Soft Skills
                    </h3>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-white/90">
                      {softSkills.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {skills.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-[11px] font-bold uppercase tracking-widest border-b border-white/25 pb-1">
                      Hard Skills
                    </h3>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-white/90">
                      {skills.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {languages.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-[11px] font-bold uppercase tracking-widest border-b border-white/25 pb-1">
                      Languages
                    </h3>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-white/90">
                      {languages.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </aside>

              {/* Main Right Column */}
              <div className="col-span-8 p-6 space-y-4 text-gray-900">
                <div>
                  <h2 className="text-xl font-extrabold uppercase tracking-tight text-[#123652]">
                    {fullName.trim() || "YOUR FULL NAME"}
                  </h2>
                  {(headline.trim() || targetRole.trim()) && (
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-600 mt-0.5">
                      {headline.trim() || targetRole.trim()}
                    </p>
                  )}
                  <div className="h-0.5 w-10 bg-[#123652] mt-2" />
                </div>

                {summary.trim() && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#123652] border-b border-[#123652]/30 pb-1 mb-1.5">
                      Career Objective
                    </h3>
                    <p className="text-xs text-gray-700 leading-relaxed">{summary.trim()}</p>
                  </div>
                )}

                {validEdus.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#123652] border-b border-[#123652]/30 pb-1 mb-1.5">
                      Education
                    </h3>
                    <div className="space-y-2">
                      {validEdus.map((edu) => (
                        <div key={edu.id} className="text-xs">
                          <div className="flex justify-between font-bold text-gray-900">
                            <span>{edu.institution.trim() || edu.degree.trim()}</span>
                            <span>{edu.year.trim()}</span>
                          </div>
                          <ul className="list-disc pl-4 text-gray-700">
                            {edu.degree.trim() && <li>{edu.degree.trim()}</li>}
                            {edu.score.trim() && <li>{edu.score.trim()}</li>}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(validExps.length > 0 || validInterns.length > 0) && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#123652] border-b border-[#123652]/30 pb-1 mb-1.5">
                      Experience &amp; Internships
                    </h3>
                    <div className="space-y-2.5 text-xs">
                      {[...validInterns, ...validExps].map((exp) => (
                        <div key={`${exp.role}-${exp.company}-${exp.period}`}>
                          <div className="flex justify-between font-bold text-gray-900">
                            <span>{[exp.role.trim(), exp.company.trim()].filter(Boolean).join(" — ")}</span>
                            <span className="font-normal text-gray-500">{exp.period.trim()}</span>
                          </div>
                          <ul className="list-disc pl-4 text-gray-700">
                            {(() => {
                              const seen = new Map<string, number>()
                              return exp.bulletsText
                                .split(/\r?\n/)
                                .map((b) => b.replace(/^[•\-*]\s*/, "").trim())
                                .filter(Boolean)
                                .map((bullet) => {
                                  const count = (seen.get(bullet) ?? 0) + 1
                                  seen.set(bullet, count)
                                  return <li key={`${exp.role}-${exp.company}-${bullet}-${count}`}>{bullet}</li>
                                })
                            })()}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {validProjs.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#123652] border-b border-[#123652]/30 pb-1 mb-1.5">
                      Projects
                    </h3>
                    <div className="space-y-2 text-xs">
                      {validProjs.map((p) => (
                        <div key={p.id}>
                          <strong className="text-gray-900">{p.name.trim()}</strong>
                          {p.link.trim() && <span className="text-[#123652]"> · {p.link.trim()}</span>}
                          {(p.myRole?.trim() || p.contributors?.trim()) && (
                            <p className="text-[11px] text-slate-600 mt-0.5">
                              {p.myRole?.trim() ? `My role: ${p.myRole.trim()}` : ""}
                              {p.myRole?.trim() && p.contributors?.trim() ? " · " : ""}
                              {p.contributors?.trim() ? `Contributors: ${p.contributors.trim()}` : ""}
                            </p>
                          )}
                          {p.description.trim() && <p className="text-gray-700 mt-0.5 leading-relaxed">{p.description.trim()}</p>}
                          {projectViewMode === "application" && p.privateDescription?.trim() && (
                            <p className="text-slate-700 mt-0.5 leading-relaxed border-l-2 border-amber-400 pl-2">
                              {p.privateDescription.trim()}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {certifications.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#123652] border-b border-[#123652]/30 pb-1 mb-1.5">
                      Certifications
                    </h3>
                    <ul className="list-disc pl-4 text-xs text-gray-700">
                      {certifications.map((c) => <li key={c}>{c}</li>)}
                    </ul>
                  </div>
                )}
              </div>
            </Card>
          ) : (
            <Card className="p-7 bg-white border border-gray-200 shadow-xs text-gray-900 space-y-4">
              <div
                className={
                  templateId === "modern-cerulean"
                    ? "bg-[#0369A1] text-white -m-7 mb-2 p-6 rounded-t-xl"
                    : "border-b-2 pb-3"
                }
                style={templateId === "modern-cerulean" ? undefined : { borderColor: activeTemplate.accent }}
              >
                <h2 className="text-xl font-extrabold tracking-tight">
                  {fullName.trim() || "Your Full Name"}
                </h2>
                {(headline.trim() || targetRole.trim()) && (
                  <p
                    className={`text-sm font-semibold mt-0.5 ${templateId === "modern-cerulean" ? "text-sky-100" : ""}`}
                    style={templateId === "modern-cerulean" ? undefined : { color: activeTemplate.accent }}
                  >
                    {headline.trim() || targetRole.trim()}
                  </p>
                )}
                <p className={`text-xs mt-1 break-words ${templateId === "modern-cerulean" ? "text-white/90" : "text-gray-600"}`}>
                  {[email, phone, location, linkedin, portfolio].filter((v) => v.trim()).join("  |  ") ||
                    "email@domain.com  |  +91 98765 43210  |  City"}
                </p>
              </div>

              {summary.trim() && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Professional Summary
                  </h3>
                  <p className="text-xs text-gray-700 leading-relaxed whitespace-pre-line">{summary.trim()}</p>
                </div>
              )}

              {templateId === "campus-fresher" && validEdus.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Education
                  </h3>
                  <div className="space-y-1.5">
                    {validEdus.map((edu) => (
                      <div key={edu.id} className="flex flex-wrap items-baseline justify-between gap-1 text-xs">
                        <strong className="text-gray-900">{[edu.degree.trim(), edu.institution.trim()].filter(Boolean).join(" — ")}</strong>
                        <span className="text-[11px] text-gray-500">{[edu.year.trim(), edu.score.trim()].filter(Boolean).join(" | ")}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {skills.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Core Skills
                  </h3>
                  <p className="text-xs text-gray-700 leading-relaxed">
                    {skills.join(", ")}
                    {softSkills.length > 0 ? ` · Soft Skills: ${softSkills.join(", ")}` : ""}
                  </p>
                </div>
              )}

              {(validInterns.length > 0 || validExps.length > 0) && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-2">
                    {validInterns.length > 0 ? "Internships & Experience" : "Work Experience"}
                  </h3>
                  <div className="space-y-3">
                    {[...validInterns, ...validExps].map((exp) => (
                      <div key={`${exp.role}-${exp.company}-${exp.period}`}>
                        <div className="flex flex-wrap items-baseline justify-between gap-1">
                          <strong className="text-xs text-gray-900">{[exp.role.trim(), exp.company.trim()].filter(Boolean).join(" — ")}</strong>
                          <span className="text-[11px] text-gray-500">{[exp.location.trim(), exp.period.trim()].filter(Boolean).join(" | ")}</span>
                        </div>
                        <ul className="list-disc pl-4 mt-1 space-y-0.5 text-xs text-gray-700">
                          {(() => {
                            const seen = new Map<string, number>()
                            return exp.bulletsText
                              .split(/\r?\n/)
                              .map((b) => b.replace(/^[•\-*]\s*/, "").trim())
                              .filter(Boolean)
                              .map((bullet) => {
                                const count = (seen.get(bullet) ?? 0) + 1
                                seen.set(bullet, count)
                                return <li key={`${exp.role}-${exp.company}-${bullet}-${count}`}>{bullet}</li>
                              })
                          })()}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {validProjs.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Projects
                  </h3>
                  <div className="space-y-1.5 text-xs text-gray-700">
                    {validProjs.map((p) => (
                      <div key={p.id}>
                        <strong className="text-gray-900">{p.name.trim()}</strong>
                        {p.link.trim() && <span className="text-gray-500"> ({p.link.trim()})</span>}
                        {(p.myRole?.trim() || p.contributors?.trim()) && (
                          <p className="text-[11px] text-slate-600">
                            {p.myRole?.trim() ? `My role: ${p.myRole.trim()}` : ""}
                            {p.myRole?.trim() && p.contributors?.trim() ? " · " : ""}
                            {p.contributors?.trim() ? `Contributors: ${p.contributors.trim()}` : ""}
                          </p>
                        )}
                        {p.description.trim() && <p className="text-gray-700">{p.description.trim()}</p>}
                        {projectViewMode === "application" && p.privateDescription?.trim() && (
                          <p className="text-slate-700 border-l-2 border-amber-400 pl-2">{p.privateDescription.trim()}</p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {templateId !== "campus-fresher" && validEdus.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Education
                  </h3>
                  <div className="space-y-1.5">
                    {validEdus.map((edu) => (
                      <div key={edu.id} className="flex flex-wrap items-baseline justify-between gap-1 text-xs">
                        <strong className="text-gray-900">{[edu.degree.trim(), edu.institution.trim()].filter(Boolean).join(" — ")}</strong>
                        <span className="text-[11px] text-gray-500">{[edu.year.trim(), edu.score.trim()].filter(Boolean).join(" | ")}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(certifications.length > 0 || languages.length > 0) && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Certifications &amp; Languages
                  </h3>
                  <p className="text-xs text-gray-700">
                    {certifications.length > 0 ? `Certifications: ${certifications.join(", ")}` : ""}
                    {certifications.length > 0 && languages.length > 0 ? "  |  " : ""}
                    {languages.length > 0 ? `Languages: ${languages.join(", ")}` : ""}
                  </p>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>

      <Modal
        open={Boolean(importPreview)}
        onClose={() => setImportPreview(null)}
        title={importPreview ? `Preview proposed edits · ${importPreview.sourceTitle}` : ""}
        footer={
          <>
            <Button variant="secondary" onClick={() => setImportPreview(null)}>
              Cancel
            </Button>
            <Button onClick={handleApplyImportPreview}>
              Apply selected edits
            </Button>
          </>
        }
      >
        {importPreview && (
          <div className="space-y-3 text-xs text-gray-700">
            <p className="text-gray-600">
              Choose which proposed updates from your résumé to apply. Unchecked fields keep your current edits.
            </p>

            {importPreview.headline && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-gray-200 bg-gray-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importSelection.headline}
                  onChange={(e) =>
                    setImportSelection((prev) => ({ ...prev, headline: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#0369A1]"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <strong className="text-gray-900">Headline</strong>
                    {headlineManuallyEdited && (
                      <Badge tone="amber">Manually edited — kept by default</Badge>
                    )}
                  </div>
                  <p className="text-gray-500">Current: {headline.trim() || "(empty)"}</p>
                  <p className="text-gray-900 font-medium">Proposed: {importPreview.headline}</p>
                </div>
              </label>
            )}

            {importPreview.newSkills.length > 0 && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-gray-200 bg-sky-50/40 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importSelection.skills}
                  onChange={(e) =>
                    setImportSelection((prev) => ({ ...prev, skills: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#0369A1]"
                />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <strong className="text-gray-900 block">
                    Add {importPreview.newSkills.length} new skill{importPreview.newSkills.length === 1 ? "" : "s"}
                  </strong>
                  <div className="flex flex-wrap gap-1">
                    {importPreview.newSkills.map((sk) => (
                      <span
                        key={sk}
                        className="px-2 py-0.5 rounded-full bg-white border border-sky-200 text-sky-900 font-medium"
                      >
                        + {sk}
                      </span>
                    ))}
                  </div>
                </div>
              </label>
            )}

            {importPreview.phone && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-gray-200 bg-gray-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importSelection.phone}
                  onChange={(e) =>
                    setImportSelection((prev) => ({ ...prev, phone: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#0369A1]"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <strong className="text-gray-900 block">Phone</strong>
                  <p className="text-gray-500">Current: {phone.trim() || "(empty)"}</p>
                  <p className="text-gray-900 font-medium">Proposed: {importPreview.phone}</p>
                </div>
              </label>
            )}

            {importPreview.summary && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-gray-200 bg-gray-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importSelection.summary}
                  onChange={(e) =>
                    setImportSelection((prev) => ({ ...prev, summary: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#0369A1]"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <strong className="text-gray-900 block">Summary</strong>
                  <p className="text-gray-500 line-clamp-2">Current: {summary.trim() || "(empty)"}</p>
                  <p className="text-gray-900 line-clamp-3">Proposed: {importPreview.summary}</p>
                </div>
              </label>
            )}

            {importPreview.education.length > 0 && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-gray-200 bg-gray-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importSelection.education}
                  onChange={(e) =>
                    setImportSelection((prev) => ({ ...prev, education: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#0369A1]"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <strong className="text-gray-900 block">
                    Education ({importPreview.education.length} {importPreview.education.length === 1 ? "entry" : "entries"})
                  </strong>
                  <p className="text-gray-600">
                    {importPreview.education.map((e) => e.degree || e.institution).filter(Boolean).join(" · ")}
                  </p>
                </div>
              </label>
            )}

            {importPreview.experience.length > 0 && (
              <label className="flex items-start gap-2.5 p-3 rounded-xl border border-gray-200 bg-gray-50/60 cursor-pointer">
                <input
                  type="checkbox"
                  checked={importSelection.experience}
                  onChange={(e) =>
                    setImportSelection((prev) => ({ ...prev, experience: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-gray-300 text-[#0369A1]"
                />
                <div className="min-w-0 flex-1 space-y-0.5">
                  <strong className="text-gray-900 block">
                    Experience ({importPreview.experience.length} {importPreview.experience.length === 1 ? "entry" : "entries"})
                  </strong>
                  {importPreview.experience.some((e) => e.companyLocked) && (
                    <Badge tone="green">Locked company spelling preserved</Badge>
                  )}
                  <p className="text-gray-600">
                    {importPreview.experience.map((e) => [e.role, e.company].filter(Boolean).join(" @ ")).filter(Boolean).join(" · ")}
                  </p>
                </div>
              </label>
            )}

            {!importPreview.headline &&
              !importPreview.phone &&
              !importPreview.summary &&
              importPreview.newSkills.length === 0 &&
              importPreview.education.length === 0 &&
              importPreview.experience.length === 0 && (
                <p className="p-3 rounded-xl bg-gray-50 border border-gray-200 text-gray-600">
                  Your current draft already matches everything extracted from this résumé.
                </p>
              )}
          </div>
        )}
      </Modal>

      {toast && (
        <div className="toast print:hidden">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>
            ×
          </Button>
        </div>
      )}
    </div>
  )
}

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { Link, useNavigate, useParams, useSearchParams } from "react-router"
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  Copy,
  FileText,
  MapPin,
  Sparkles,
  Tag,
} from "lucide-react"
import { Badge, Button, Card, Input, Select } from "../components/ui"
import { useAuth } from "../context/AuthContext"
import { ScreeningQuestions, useScreeningAnswers } from "../components/ScreeningQuestions"

export interface CustomFieldDef {
  id?: string
  key?: string
  name?: string
  label: string
  type?: "text" | "textarea" | "number" | "select" | "checkbox" | "url" | "email" | "date"
  required?: boolean
  placeholder?: string
  options?: string[]
}

interface PublicJobDetail {
  id: string
  title: string
  department?: string
  location?: string
  workMode?: string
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
}

function normalizeCustomFields(raw: unknown): CustomFieldDef[] {
  let parsed = raw
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(parsed)) return []

  return parsed
    .map((item, idx): CustomFieldDef | null => {
      if (typeof item === "string") {
        const label = item.trim()
        if (!label) return null
        return { key: `field_${idx}`, label, type: "text", required: false }
      }
      if (!item || typeof item !== "object") return null
      const obj = item as Record<string, unknown>
      const label = String(obj.label || obj.name || obj.key || "").trim()
      if (!label) return null
      const key = String(obj.key || obj.name || obj.id || label)
        .trim()
        .replace(/\s+/g, "_")
      const rawType = String(obj.type || "text").toLowerCase()
      const allowedTypes = new Set([
        "text",
        "textarea",
        "number",
        "select",
        "checkbox",
        "url",
        "email",
        "date",
      ])
      const type = (allowedTypes.has(rawType) ? rawType : "text") as CustomFieldDef["type"]
      const options = Array.isArray(obj.options)
        ? obj.options.map((o) => String(o)).filter(Boolean)
        : undefined
      return {
        id: obj.id ? String(obj.id) : key,
        key,
        name: key,
        label,
        type,
        required: Boolean(obj.required),
        placeholder: obj.placeholder ? String(obj.placeholder) : undefined,
        options,
      }
    })
    .filter((f): f is CustomFieldDef => f !== null)
}

function formatSalary(job: PublicJobDetail): string {
  if (job.salaryDisplay) return job.salaryDisplay
  if (job.salaryMin && job.salaryMax) {
    return `₹${job.salaryMin.toLocaleString("en-IN")} – ₹${job.salaryMax.toLocaleString("en-IN")}`
  }
  if (job.salaryMin) return `From ₹${job.salaryMin.toLocaleString("en-IN")}`
  return "Compensation not disclosed"
}

export function PublicApplyPage() {
  const { jobId } = useParams<{ jobId: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const { user } = useAuth()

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
  const [submitted, setSubmitted] = useState<ApplySuccessPayload | null>(null)
  const [copied, setCopied] = useState(false)

  const draftKey = jobId ? `mc_apply_draft_${user?.id ?? "anon"}_${jobId}` : ""
  const restoredKeyRef = useRef<string | null>(null)

  const handleDiscardDraft = () => {
    if (draftKey) {
      try {
        localStorage.removeItem(draftKey)
      } catch {
        // ignore
      }
    }
    setFullName("")
    setEmail("")
    setPhone("")
    setCity("")
    setSkillsInput("")
    setCoverNote("")
    setCustomAnswers({})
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
      const raw = localStorage.getItem(draftKey)
      if (!raw) return
      const draft = JSON.parse(raw) as Record<string, unknown>
      if (!draft || typeof draft !== "object") return
      if (typeof draft.fullName === "string") setFullName(draft.fullName)
      if (typeof draft.email === "string") setEmail(draft.email)
      if (typeof draft.phone === "string") setPhone(draft.phone)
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
    } catch {
      // Ignore malformed or unavailable localStorage
    }
  }, [draftKey, searchParams])

  useEffect(() => {
    if (!draftKey || restoredKeyRef.current !== draftKey || submitted) return
    const hasEdits = Boolean(
      fullName ||
        email ||
        phone ||
        city ||
        skillsInput ||
        coverNote ||
        referralCode ||
        Object.keys(customAnswers).length > 0,
    )
    if (!hasEdits) return
    try {
      localStorage.setItem(
        draftKey,
        JSON.stringify({
          fullName,
          email,
          phone,
          city,
          skills: skillsInput,
          coverNote,
          formAnswers: customAnswers,
          referralCode,
        }),
      )
    } catch {
      // Ignore storage quota / privacy mode errors
    }
  }, [draftKey, submitted, fullName, email, phone, city, skillsInput, coverNote, customAnswers, referralCode])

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
        const res = await fetch(`/api/public/jobs/${encodeURIComponent(jobId)}`)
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

  const customFields = useMemo(
    () => normalizeCustomFields(job?.customFieldsJson),
    [job?.customFieldsJson],
  )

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

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!job) return
    setSubmitError("")
    if (!screening.complete) { setSubmitError("Answer each role-specific question before applying."); return }

    if (!fullName.trim() || !email.trim()) {
      setSubmitError("Full name and email address are required.")
      return
    }

    for (const field of customFields) {
      const key = field.key || field.label
      const val = customAnswers[key]
      if (field.required) {
        if (field.type === "checkbox") {
          if (!val) {
            setSubmitError(`Please check "${field.label}" to continue.`)
            return
          }
        } else if (!String(val ?? "").trim()) {
          setSubmitError(`"${field.label}" is required.`)
          return
        }
      }
    }

    const skills = skillsInput
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)

    setSubmitting(true)
    try {
      const res = await fetch("/api/public/apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId: job.id,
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
        setSubmitError(payload.error || `Application could not be submitted (${res.status}).`)
        return
      }

      if (draftKey) {
        try {
          localStorage.removeItem(draftKey)
        } catch {
          // Ignore storage errors
        }
      }

      const trackingId = payload.trackingId || payload.application?.trackingId || ""
      setSubmitted({
        trackingId,
        applicationId: payload.application?.id,
        stage: payload.application?.stage || "Applied",
      })
    } catch {
      setSubmitError("Network error while submitting your application. Please try again.")
    } finally {
      setSubmitting(false)
    }
  }

  const companyName = job?.organization?.name || job?.organizationName || "Hiring Organization"

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-4xl px-4 py-3.5 flex items-center justify-between">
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
            <Link to="/" className="text-sm font-extrabold tracking-tight text-slate-900">
              Makers<span className="text-blue-600">Corner</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-4 py-8 space-y-6">
        {loading && (
          <Card className="p-8">
            <p className="text-sm text-slate-500">Loading role &amp; application form…</p>
          </Card>
        )}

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
                <Badge tone="green">Application Received</Badge>
                <h1 className="text-2xl font-extrabold text-slate-900">
                  You applied for {job.title}
                </h1>
                <p className="text-sm text-slate-600">
                  Your application to <span className="font-semibold text-slate-800">{companyName}</span>{" "}
                  has been recorded and scored for the hiring team.
                </p>
              </div>
            </div>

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
              <form onSubmit={handleSubmit} className="space-y-6">
                <div className="border-b border-slate-100 pb-4">
                  <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                    <FileText size={18} className="text-blue-600" /> Candidate Details
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    No account required. Submit your profile and receive a tracking ID immediately.
                  </p>
                </div>

                {submitError && (
                  <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                    {submitError}
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <label className="block space-y-1.5">
                    <span className="text-xs font-semibold text-slate-700">
                      Full Name <span className="text-red-500">*</span>
                    </span>
                    <Input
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
                      required
                      type="email"
                      placeholder="aarav@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </label>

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
                </div>

                <ScreeningQuestions screening={screening} />
                {customFields.length > 0 && (
                  <div className="space-y-4 pt-2 border-t border-slate-100">
                    <div>
                      <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                        <Sparkles size={15} className="text-blue-600" /> Role-Specific Questions
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Additional details requested by {companyName}.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      {customFields.map((field) => {
                        const key = field.key || field.label
                        const value = customAnswers[key]

                        if (field.type === "textarea") {
                          return (
                            <label key={key} className="block space-y-1.5 md:col-span-2">
                              <span className="text-xs font-semibold text-slate-700">
                                {field.label}
                                {field.required && <span className="text-red-500"> *</span>}
                              </span>
                              <textarea
                                className="input min-h-[96px] py-2"
                                required={field.required}
                                placeholder={field.placeholder || "Enter your response..."}
                                value={String(value ?? "")}
                                onChange={(e) =>
                                  setCustomAnswers((prev) => ({ ...prev, [key]: e.target.value }))
                                }
                              />
                            </label>
                          )
                        }

                        if (field.type === "select" && field.options && field.options.length > 0) {
                          return (
                            <label key={key} className="block space-y-1.5">
                              <span className="text-xs font-semibold text-slate-700">
                                {field.label}
                                {field.required && <span className="text-red-500"> *</span>}
                              </span>
                              <Select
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
                              className="flex items-center gap-2.5 md:col-span-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={Boolean(value)}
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
                            </label>
                          )
                        }

                        return (
                          <label key={key} className="block space-y-1.5">
                            <span className="text-xs font-semibold text-slate-700">
                              {field.label}
                              {field.required && <span className="text-red-500"> *</span>}
                            </span>
                            <Input
                              type={field.type || "text"}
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

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                  <p className="text-xs text-slate-500">
                    By applying, you agree to share your details with {companyName}.
                  </p>
                  <div className="flex items-center gap-2">
                    <Button type="button" variant="ghost" onClick={handleDiscardDraft} disabled={submitting}>
                      Discard draft
                    </Button>
                    <Button type="submit" disabled={submitting}>
                      {submitting ? "Submitting Application..." : "Submit Guest Application"}
                    </Button>
                  </div>
                </div>
              </form>
            </Card>
          </>
        )}
      </main>
    </div>
  )
}

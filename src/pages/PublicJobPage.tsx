import { applicantLabel } from "../lib/publicJobLabels"
import { salaryLabel, type PayPeriod } from "../../server/src/lib/jobCompensation"
import { useEffect, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import {
  ArrowLeft,
  Bookmark,
  Briefcase,
  Building2,
  Check,
  CheckCircle2,
  Clock,
  MapPin,
  Share2,
  ShieldAlert,
} from "lucide-react"
import { Badge, Button, Card } from "../components/ui"
import { DetailPageSkeleton } from "../components/MotionPrimitives"
import { useAuth } from "../context/AuthContext"
import { fetchWithTimeout } from "../lib/apiClient"
import { useAppState } from "../context/AppStateContext"

type PublicJob = {
  id: string
  title: string
  department: string
  location: string
  workMode: string
  employmentType?: string
  payPeriod?: PayPeriod | null
  salaryMin: number
  salaryMax: number
  salaryDisplay: string
  experience: string
  openings: number
  applicationDeadline: string | null
  description: string
  skills: string[]
  createdAt: string
  organization: { id: string; name: string; slug?: string; industry: string; logoUrl?: string | null }
  _count?: { applications?: number }
}


type RelatedJob = Pick<PublicJob, "id" | "title" | "location" | "createdAt"> & {
  organization: { name: string }
}

function postedLabel(iso: string): string {
  const ts = new Date(iso).getTime()
  if (Number.isNaN(ts)) return "Recently"
  const days = Math.floor((Date.now() - ts) / 86_400_000)
  if (days <= 0) return "Today"
  if (days === 1) return "Yesterday"
  if (days < 30) return `${days} days ago`
  const months = Math.floor(days / 30)
  return `${months} month${months === 1 ? "" : "s"} ago`
}

export function PublicJobPage() {
  const { id } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const { user, isAuthenticated } = useAuth()
  const [job, setJob] = useState<PublicJob | null>(null)
  const [responseTimeBadge, setResponseTimeBadge] = useState<string | null>(null)
  const { jobsList } = useAppState()
  const [related, setRelated] = useState<RelatedJob[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)
  const [isSaved, setIsSaved] = useState(false)
  const [saveToast, setSaveToast] = useState("")
  const [reportOpen, setReportOpen] = useState(false)
  const [reportReason, setReportReason] = useState("SCAM_OR_FRAUD")
  const [reportDetails, setReportDetails] = useState("")
  const [reportStatus, setReportStatus] = useState("")
  const [reporting, setReporting] = useState(false)
  const [logoFailed, setLogoFailed] = useState(false)

  const handleReportJob = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!id || reporting) return
    setReporting(true)
    setReportStatus("")
    try {
      const res = await fetchWithTimeout(`/api/public/jobs/${encodeURIComponent(id)}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reason: reportReason,
          details: reportDetails.trim(),
          reporterEmail: user?.email || "",
        }),
      })
      const body = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
      if (!res.ok) {
        setReportStatus(body.error || "Could not submit report. Please try again.")
        return
      }
      setReportStatus(body.message || "Thank you. Our trust & safety team has been notified.")
      setReportDetails("")
    } catch {
      setReportStatus("Network error while submitting report.")
    } finally {
      setReporting(false)
    }
  }

  useEffect(() => {
    if (!id) {
      setError("Job not found.")
      setLoading(false)
      return
    }
    setLoading(true)
    setJob(null)
    setResponseTimeBadge(null)
    setError("")
    setLogoFailed(false)
    const controller = new AbortController()
    const { signal } = controller
    // Skip a mount that was immediately discarded, including Strict Mode's first pass.
    queueMicrotask(async () => {
      if (signal.aborted) return
      try {
        const response = await fetchWithTimeout(`/api/public/jobs/${encodeURIComponent(id)}`, { signal })
        if (response.status === 404) {
          if (!signal.aborted) setError("This job is closed or no longer available.")
          return
        }
        if (!response.ok) throw new Error("Job request failed")
        const detail = (await response.json()) as { job?: PublicJob; responseTimeBadge?: string | null }
        if (signal.aborted) return
        if (!detail.job) throw new Error("Missing job")
        setJob(detail.job)
        setResponseTimeBadge(detail.responseTimeBadge ?? null)
      } catch {
        if (!signal.aborted) setError("Could not load this job right now.")
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    })
    return () => controller.abort()
  }, [id])

  useEffect(() => {
    setRelated([])
    if (!id) return
    // Reuse only the public list when navigating from the signed-out homepage.
    // The selected job and its current count always come from the detail endpoint.
    if (!isAuthenticated && jobsList.some(item => item.id === id)) {
      setRelated(jobsList.filter(item => item.id !== id && item.status === "Active" &&
        item.openings !== 0 && item.createdAt).slice(0, 5).map(item => ({
          id: item.id, title: item.title, location: item.location, createdAt: item.createdAt!,
          organization: { name: item.company },
        })))
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    queueMicrotask(async () => {
      if (signal.aborted) return
      try {
        const response = await fetchWithTimeout("/api/public/jobs?limit=6", { signal })
        if (!response.ok) return
        const list = (await response.json()) as { jobs?: RelatedJob[] }
        if (!signal.aborted) setRelated((list.jobs ?? []).filter(item => item.id !== id).slice(0, 5))
      } catch {
        // Suggestions are optional. A failed list cannot hide the selected job.
      }
    })
    return () => controller.abort()
  }, [id, isAuthenticated, jobsList])

  useEffect(() => {
    if (!isAuthenticated || user?.role !== "CANDIDATE" || !id) return
    const controller = new AbortController()
    fetch("/api/candidates/me/saved-jobs", {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as { savedJobIds?: string[] }
        if (!controller.signal.aborted && Array.isArray(data.savedJobIds)) {
          setIsSaved(data.savedJobIds.includes(id))
        }
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          console.warn("[PublicJobPage] Failed to load saved jobs:", err)
        }
      })
    return () => controller.abort()
  }, [isAuthenticated, user?.role, id])

  const handleToggleSave = async () => {
    if (!job) return
    if (!isAuthenticated || user?.role !== "CANDIDATE") {
      navigate("/?login=1")
      return
    }
    try {
      const res = await fetchWithTimeout("/api/candidates/me/saved-jobs", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: job.id }),
      })
      if (res.ok) {
        const data = (await res.json()) as { saved?: boolean }
        setIsSaved(Boolean(data.saved))
        setSaveToast(data.saved ? "Job saved to your profile" : "Removed from saved jobs")
        setTimeout(() => setSaveToast(""), 3000)
      }
    } catch {
      // ignore
    }
  }

  const handleShare = async () => {
    const url = window.location.href
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  const applyTarget = job
    ? isAuthenticated && user?.role !== "CANDIDATE"
      ? "/employer/jobs"
      : `/apply/${job.id}`
    : "/"

  const orgSlug = job
    ? encodeURIComponent(
        job.organization.slug?.trim() ||
          job.organization.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""),
      )
    : ""

  const highlights = job
    ? [
        job.experience ? `Experience: ${job.experience}` : "Freshers & experienced candidates welcome",
        job.skills.length > 0 ? `Core skills: ${job.skills.slice(0, 5).join(", ")}` : "Immediate / flexible joining",
        `Compensation: ${salaryLabel(job)}${job.workMode ? ` · ${job.workMode}` : ""}`,
      ]
    : []

  return (
    <div className="min-h-screen bg-[#F8FAFC] pb-20 md:pb-8">
      <header className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between gap-4">
          <Link
            to={isAuthenticated && user?.role === "CANDIDATE" ? "/candidate/jobs" : "/"}
            className="inline-flex items-center gap-2 text-sm font-semibold text-gray-700 hover:text-[#0369A1] no-underline"
          >
            <ArrowLeft size={16} /> All open roles
          </Link>
          <div className="flex items-center gap-2">
            <Link to="/status" className="text-xs font-semibold text-[#0369A1] hover:underline no-underline">
              Track application
            </Link>
            {!isAuthenticated && (
              <Button variant="secondary" onClick={() => navigate("/?login=1")}>
                Sign in
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6">
        {loading && <DetailPageSkeleton twoColumn />}

        {!loading && error && (
          <Card className="p-8 text-center space-y-3">
            <h1 className="text-lg font-bold text-gray-900">{error}</h1>
            <p className="text-sm text-gray-600">Browse every live opening to find a role that is still open.</p>
            <Button onClick={() => navigate("/")}>View open roles</Button>
          </Card>
        )}

        {!loading && job && (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left 8 Columns: Main Job Detail */}
              <div className="lg:col-span-8 space-y-5">
                {/* Top Job Summary Card */}
                <Card className="p-6 space-y-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="space-y-1.5 min-w-0">
                      <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-gray-900">
                        {job.title}
                      </h1>
                      <div className="flex items-center gap-2 flex-wrap text-sm">
                        <Link
                          to={`/c/${orgSlug}`}
                          className="inline-flex items-center gap-1.5 font-semibold text-[#0369A1] hover:underline no-underline"
                        >
                          <Building2 size={15} /> {job.organization.name}
                        </Link>
                        {job.department && <Badge tone="blue">{job.department}</Badge>}
                        {responseTimeBadge && <Badge tone="green">{responseTimeBadge}</Badge>}
                      </div>
                    </div>
                    {job.organization.logoUrl && !logoFailed ? (
                      <img
                        src={job.organization.logoUrl}
                        alt={`${job.organization.name} logo`}
                        loading="lazy"
                        decoding="async"
                        width={48}
                        height={48}
                        onError={() => setLogoFailed(true)}
                        className="w-12 h-12 rounded-xl object-cover bg-white border border-sky-200 flex-shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center text-[#0369A1] font-extrabold text-lg flex-shrink-0">
                        {job.organization.name.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm text-gray-600">
                    <span className="inline-flex items-center gap-1.5">
                      <Briefcase size={14} className="text-gray-400" /> {job.experience || "0 - 3 years"}
                    </span>
                    <span className="font-medium text-gray-800">{salaryLabel(job)}</span>
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin size={14} className="text-gray-400" /> {job.location || "India"}
                      {job.workMode ? ` (${job.workMode})` : ""}
                    </span>
                  </div>

                  <div className="pt-3 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-4 text-xs text-gray-500 flex-wrap">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={13} /> Posted: <strong className="text-gray-800">{postedLabel(job.createdAt)}</strong>
                      </span>
                      <span>
                        Openings: <strong className="text-gray-800">{job.openings}</strong>
                      </span>
                      <span>
                        <strong className="text-gray-800">{applicantLabel(job._count?.applications)}</strong>
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
                      <Button variant="secondary" onClick={handleToggleSave}>
                        <Bookmark size={14} className={isSaved ? "fill-[#0369A1] text-[#0369A1]" : ""} />
                        {isSaved ? "Saved" : "Save"}
                      </Button>
                      <Button variant="secondary" onClick={handleShare}>
                        {copied ? <Check size={14} /> : <Share2 size={14} />}
                        {copied ? "Copied" : "Share"}
                      </Button>
                      <Button className="col-span-2" onClick={() => navigate(applyTarget)}>
                        {isAuthenticated ? "Apply now" : "Apply on MakersCorner"}
                      </Button>
                    </div>
                  </div>
                </Card>

                {/* Job Highlights & Job Match Score */}
                <Card className="p-6 space-y-5">
                  <div className="rounded-xl bg-gray-50/80 border border-gray-200/80 p-4 space-y-2">
                    <h2 className="text-sm font-bold text-gray-900">Job highlights</h2>
                    <ul className="list-disc pl-5 space-y-1 text-xs sm:text-sm text-gray-700">
                      {highlights.map((h) => (
                        <li key={h}>{h}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="space-y-2">
                    <h3 className="text-sm font-bold text-gray-900">Job match score</h3>
                    <div className="flex flex-wrap gap-3 text-xs font-medium text-gray-700">
                      {[
                        { label: "Early Applicant", ok: job._count?.applications != null && job._count.applications < 25 },
                        { label: "Keyskills", ok: job.skills.length > 0 },
                        { label: "Location", ok: Boolean(job.location) },
                        { label: "Work Experience", ok: Boolean(job.experience) },
                      ].map((m) => (
                        <span key={m.label} className="inline-flex items-center gap-1.5">
                          <CheckCircle2 size={14} className={m.ok ? "text-emerald-600" : "text-gray-400"} />
                          {m.label}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Job Description */}
                  <div className="space-y-2 pt-2 border-t border-gray-100">
                    <h2 className="text-sm font-bold text-gray-900">Job description</h2>
                    {job.description ? (
                      <div className="text-sm text-gray-700 leading-relaxed whitespace-pre-line">
                        {job.description}
                      </div>
                    ) : (
                      <p className="text-sm text-gray-500">
                        The hiring team has not published a detailed description yet.
                      </p>
                    )}
                  </div>

                  {/* Structured Role Details */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-gray-100 text-xs">
                    <div>
                      <span className="text-gray-500 block">Role</span>
                      <strong className="text-gray-900">{job.title}</strong>
                    </div>
                    <div>
                      <span className="text-gray-500 block">Industry Type</span>
                      <strong className="text-gray-900">{job.organization.industry || "Technology"}</strong>
                    </div>
                    <div>
                      <span className="text-gray-500 block">Department</span>
                      <strong className="text-gray-900">{job.department || "General"}</strong>
                    </div>
                    <div>
                      <span className="text-gray-500 block">Employment Type</span>
                      <strong className="text-gray-900">Full Time, Permanent{job.workMode ? ` (${job.workMode})` : ""}</strong>
                    </div>
                  </div>

                  {/* Key Skills */}
                  {job.skills.length > 0 && (
                    <div className="space-y-2 pt-3 border-t border-gray-100">
                      <h3 className="text-sm font-bold text-gray-900">Key Skills</h3>
                      <div className="flex flex-wrap gap-1.5">
                        {job.skills.map((skill) => (
                          <Badge key={skill} tone="neutral">
                            {skill}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </Card>

                {/* About Company + Beware of imposters */}
                <Card className="p-6 space-y-4">
                  <div>
                    <h3 className="text-sm font-bold text-gray-900">About company</h3>
                    <p className="text-xs sm:text-sm text-gray-600 mt-1">
                      {job.organization.name} · {job.organization.industry || "Verified Employer"} on MakersCorner.{" "}
                      <Link to={`/c/${orgSlug}`} className="text-[#0369A1] font-semibold hover:underline">
                        View all openings at {job.organization.name}
                      </Link>
                    </p>
                  </div>
                  <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-3.5 flex items-start gap-2.5 text-xs text-amber-900">
                    <ShieldAlert size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
                    <div className="flex-1 space-y-2">
                      <div>
                        <strong>Beware of imposters!</strong> MakersCorner never asks candidates to pay a registration or refundable security fee for interviews or job offers.
                      </div>
                      <button
                        type="button"
                        onClick={() => setReportOpen((open) => !open)}
                        className="text-amber-800 font-semibold underline hover:text-amber-950 cursor-pointer"
                      >
                        {reportOpen ? "Cancel report" : "Report this job"}
                      </button>
                      {reportOpen && (
                        <form onSubmit={handleReportJob} className="space-y-2 pt-2 border-t border-amber-200/80">
                          <select
                            aria-label="Reason for reporting this job"
                            value={reportReason}
                            onChange={(e) => setReportReason(e.target.value)}
                            className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-gray-900"
                          >
                            <option value="SCAM_OR_FRAUD">Scam or asking for money</option>
                            <option value="MISLEADING_PAY">Misleading pay / role</option>
                            <option value="EXPIRED_OR_FAKE">Fake or expired listing</option>
                            <option value="DISCRIMINATION">Discriminatory content</option>
                            <option value="SPAM">Spam</option>
                            <option value="OTHER">Other</option>
                          </select>
                          <textarea
                            aria-label="Additional details for report"
                            rows={2}
                            value={reportDetails}
                            onChange={(e) => setReportDetails(e.target.value)}
                            placeholder="Optional details for our trust & safety team..."
                            className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs text-gray-900"
                          />
                          <div className="flex items-center gap-3">
                            <Button type="submit" disabled={reporting} className="py-1.5 px-3 text-xs">
                              {reporting ? "Submitting..." : "Submit report"}
                            </Button>
                            {reportStatus && <span className="text-[11px] font-medium text-amber-950">{reportStatus}</span>}
                          </div>
                        </form>
                      )}
                    </div>
                  </div>
                </Card>
              </div>

              {/* Right 4 Columns: Jobs You Might Be Interested In */}
              <aside className="lg:col-span-4 space-y-4 lg:sticky lg:top-4">
                <Card className="p-5 space-y-3">
                  <h2 className="text-sm font-bold text-gray-900">Jobs you might be interested in</h2>
                  {related.length === 0 ? (
                    <p className="text-xs text-gray-500">No other active roles right now.</p>
                  ) : (
                    <div className="divide-y divide-gray-100">
                      {related.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => navigate(`/jobs/${item.id}`)}
                          className="w-full text-left py-3 first:pt-1 last:pb-1 hover:bg-sky-50/40 rounded-lg px-2 -mx-2 transition cursor-pointer"
                        >
                          <strong className="block text-sm font-bold text-gray-900">{item.title}</strong>
                          <span className="block text-xs text-gray-600 mt-0.5">{item.organization.name}</span>
                          <div className="flex items-center justify-between text-[11px] text-gray-500 mt-1">
                            <span>{item.location || "India"}</span>
                            <span>{postedLabel(item.createdAt)}</span>
                          </div>
                        </button>
                      ))}
                    </div>
                  )}
                </Card>
              </aside>
            </div>

            {/* Google JobPosting JSON-LD SEO */}
            <script
              type="application/ld+json"
              dangerouslySetInnerHTML={{
                __html: JSON.stringify({
                  "@context": "https://schema.org/",
                  "@type": "JobPosting",
                  title: job.title,
                  description: job.description || job.title,
                  datePosted: job.createdAt,
                  validThrough: job.applicationDeadline || undefined,
                  employmentType: (() => {
                    const t = (job.employmentType || "").toLowerCase()
                    if (t.includes("part")) return "PART_TIME"
                    if (t.includes("contract")) return "CONTRACTOR"
                    if (t.includes("intern")) return "INTERN"
                    if (t.includes("temp")) return "TEMPORARY"
                    return "FULL_TIME"
                  })(),
                  ...(job.workMode?.toLowerCase().includes("remote")
                    ? { jobLocationType: "TELECOMMUTE" }
                    : {}),
                  hiringOrganization: {
                    "@type": "Organization",
                    name: job.organization.name,
                  },
                  jobLocation: {
                    "@type": "Place",
                    address: {
                      "@type": "PostalAddress",
                      addressLocality: job.location || "India",
                    },
                  },
                })
                  .replace(/</g, "\\u003c")
                  .replace(/>/g, "\\u003e")
                  .replace(/&/g, "\\u0026")
                  .replace(/\u2028/g, "\\u2028")
                  .replace(/\u2029/g, "\\u2029"),
              }}
            />

            {/* Sticky Mobile Apply CTA */}
            <div className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur border-t border-gray-200 px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <strong className="block text-xs font-bold text-gray-900 truncate">{job.title}</strong>
                <span className="block text-[11px] text-gray-500 truncate">{job.organization.name} · {salaryLabel(job)}</span>
              </div>
              <Button className="flex-shrink-0" onClick={() => navigate(applyTarget)}>
                {isAuthenticated ? "Apply now" : "Apply"}
              </Button>
            </div>

            {saveToast && (
              <div className="toast">
                <CheckCircle2 /> {saveToast}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  )
}

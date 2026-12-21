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
import { useAuth } from "../context/AuthContext"

type PublicJob = {
  id: string
  title: string
  department: string
  location: string
  workMode: string
  salaryMin: number
  salaryMax: number
  salaryDisplay: string
  experience: string
  openings: number
  applicationDeadline: string | null
  description: string
  skills: string[]
  createdAt: string
  organization: { id: string; name: string; industry: string }
  _count?: { applications?: number }
}

function salaryLabel(job: PublicJob): string {
  if (job.salaryDisplay) return job.salaryDisplay
  if (job.salaryMin > 0 && job.salaryMax > 0) {
    return `₹${job.salaryMin.toLocaleString("en-IN")} – ₹${job.salaryMax.toLocaleString("en-IN")}`
  }
  if (job.salaryMin > 0) return `From ₹${job.salaryMin.toLocaleString("en-IN")}`
  return "Not disclosed"
}

function postedLabel(iso: string): string {
  const days = Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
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
  const [related, setRelated] = useState<PublicJob[]>([])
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

  const handleReportJob = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!id || reporting) return
    setReporting(true)
    setReportStatus("")
    try {
      const res = await fetch(`/api/public/jobs/${encodeURIComponent(id)}/report`, {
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
    let active = true
    if (!id) {
      setError("Job not found.")
      setLoading(false)
      return
    }
    setLoading(true)
    setError("")
    Promise.all([
      fetch(`/api/public/jobs/${encodeURIComponent(id)}`),
      fetch("/api/public/jobs"),
    ])
      .then(async ([detailRes, listRes]) => {
        if (!active) return
        if (!detailRes.ok) {
          setError("This job is closed or no longer available.")
          return
        }
        const detailData = (await detailRes.json()) as { job?: PublicJob; responseTimeBadge?: string | null }
        if (!detailData.job) {
          setError("This job is closed or no longer available.")
          return
        }
        setJob(detailData.job)
        setResponseTimeBadge(detailData.responseTimeBadge ?? null)
        if (listRes.ok) {
          const listData = (await listRes.json()) as { jobs?: PublicJob[] }
          const others = (listData.jobs ?? [])
            .filter((item) => item.id !== detailData.job!.id)
            .slice(0, 5)
          setRelated(others)
        }
      })
      .catch(() => {
        if (active) setError("Could not load this job right now.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [id])

  useEffect(() => {
    if (!isAuthenticated || user?.role !== "CANDIDATE" || !id) return
    fetch("/api/candidates/me/saved-jobs", { credentials: "include" })
      .then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as { savedJobIds?: string[] }
        if (Array.isArray(data.savedJobIds)) {
          setIsSaved(data.savedJobIds.includes(id))
        }
      })
      .catch(() => undefined)
  }, [isAuthenticated, user?.role, id])

  const handleToggleSave = async () => {
    if (!job) return
    if (!isAuthenticated || user?.role !== "CANDIDATE") {
      navigate("/?login=1")
      return
    }
    try {
      const res = await fetch("/api/candidates/me/saved-jobs", {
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
    ? encodeURIComponent(job.organization.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, ""))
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
        {loading && (
          <Card className="p-8 text-center text-sm text-gray-500">Loading role details...</Card>
        )}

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
                    <div className="w-12 h-12 rounded-xl bg-sky-50 border border-sky-200 flex items-center justify-center text-[#0369A1] font-extrabold text-lg flex-shrink-0">
                      {job.organization.name.slice(0, 1).toUpperCase()}
                    </div>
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
                        Applicants: <strong className="text-gray-800">{job._count?.applications ?? 0}</strong>
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <Button variant="secondary" onClick={handleToggleSave}>
                        <Bookmark size={14} className={isSaved ? "fill-[#0369A1] text-[#0369A1]" : ""} />
                        {isSaved ? "Saved" : "Save"}
                      </Button>
                      <Button variant="secondary" onClick={handleShare}>
                        {copied ? <Check size={14} /> : <Share2 size={14} />}
                        {copied ? "Copied" : "Share"}
                      </Button>
                      <Button onClick={() => navigate(applyTarget)}>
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
                        { label: "Early Applicant", ok: (job._count?.applications ?? 0) < 25 },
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
                  employmentType: job.workMode || "FULL_TIME",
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
                }).replace(/[<>&\u2028\u2029]/g, (c) => {
                  switch (c) {
                    case "<": return "\\u003c"
                    case ">": return "\\u003e"
                    case "&": return "\\u0026"
                    case "\u2028": return "\\u2028"
                    case "\u2029": return "\\u2029"
                    default: return c
                  }
                }),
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

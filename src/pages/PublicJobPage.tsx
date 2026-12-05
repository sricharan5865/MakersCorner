import { useEffect, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import {
  ArrowLeft,
  Briefcase,
  Building2,
  CalendarClock,
  Check,
  Clock,
  MapPin,
  Share2,
  Users,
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
  _count: { applications: number }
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
  const [related, setRelated] = useState<PublicJob[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)

  // Restore the previous title on unmount so the job title does not leak into
  // the next route (#107).
  useEffect(() => {
    const previousTitle = document.title
    return () => {
      document.title = previousTitle
    }
  }, [])

  useEffect(() => {
    if (!id) return
    let active = true
    setLoading(true)
    setError("")
    void (async () => {
      try {
        const res = await fetch(`/api/jobs/${id}`)
        if (!res.ok) {
          if (active) setError("This job is no longer accepting applications.")
          return
        }
        const data = (await res.json()) as { job: PublicJob }
        if (!active) return
        setJob(data.job)
        document.title = `${data.job.title} · ${data.job.organization.name} · MakersCorner`

        // Force the anonymous listing: otherwise a signed-in employer only
        // sees their own postings as "similar jobs".
        const listRes = await fetch("/api/jobs?limit=50&scope=public")
        if (!listRes.ok) return
        const listData = (await listRes.json()) as { jobs?: PublicJob[] }
        const others = (listData.jobs ?? []).filter((item) => item.id !== data.job.id)
        const sameCompany = others.filter((item) => item.organization.id === data.job.organization.id)
        const sameSkill = others.filter(
          (item) =>
            item.organization.id !== data.job.organization.id &&
            item.skills.some((skill) => data.job.skills.includes(skill)),
        )
        if (active) setRelated([...sameCompany, ...sameSkill].slice(0, 3))
      } catch {
        if (active) setError("Could not load this job right now.")
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [id])

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      /* clipboard unavailable */
    }
  }

  const applyTarget = !isAuthenticated
    ? job
      ? `/apply/${job.id}`
      : "/?register=candidate"
    : user?.role === "CANDIDATE"
      ? job
        ? `/apply/${job.id}`
        : "/candidate/jobs"
      : "/employer/jobs"

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto max-w-5xl px-4 py-3.5 flex items-center justify-between">
          <button
            type="button"
            onClick={() => navigate("/")}
            className="flex items-center gap-2 text-sm font-semibold text-slate-700 hover:text-blue-700 cursor-pointer"
          >
            <ArrowLeft size={16} /> Back to jobs
          </button>
          <Link to="/" className="text-sm font-extrabold tracking-tight text-slate-900">
            Makers<span className="text-blue-600">Corner</span>
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-8 space-y-6">
        {loading && (
          <Card className="p-8">
            <p className="text-sm text-gray-500">Loading job details…</p>
          </Card>
        )}

        {!loading && error && (
          <Card className="p-8 space-y-3">
            <h1 className="text-lg font-bold text-gray-900">{error}</h1>
            <p className="text-sm text-gray-600">
              Browse every live opening to find a role that is still open.
            </p>
            <Button onClick={() => navigate("/")}>View open roles</Button>
          </Card>
        )}

        {!loading && job && (
          <>
            <Card className="p-6 space-y-5">
              <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge tone="blue">{job.department}</Badge>
                    {job.openings > 1 && <Badge tone="neutral">{job.openings} openings</Badge>}
                  </div>
                  <h1 className="text-2xl font-extrabold tracking-tight text-gray-900">{job.title}</h1>
                  <div className="flex items-center gap-3 text-sm text-gray-600 flex-wrap">
                    <span className="flex items-center gap-1.5 font-medium text-gray-800">
                      <Building2 size={15} className="text-gray-400" /> {job.organization.name}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <MapPin size={15} className="text-gray-400" /> {job.location}
                      {job.workMode ? ` · ${job.workMode}` : ""}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <Clock size={15} className="text-gray-400" /> Posted {postedLabel(job.createdAt)}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2 md:flex-col md:items-end">
                  <Button onClick={() => navigate(applyTarget)}>
                    {isAuthenticated ? "Open workspace" : "Apply on MakersCorner"}
                  </Button>
                  <Button variant="secondary" onClick={handleShare}>
                    {copied ? <Check size={14} /> : <Share2 size={14} />}
                    {copied ? "Link copied" : "Share"}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {[
                  { label: "Compensation", value: salaryLabel(job), icon: Briefcase },
                  { label: "Experience", value: job.experience || "Not specified", icon: Users },
                  { label: "Work mode", value: job.workMode || "Not specified", icon: Building2 },
                  {
                    label: "Apply before",
                    value: job.applicationDeadline
                      ? new Date(job.applicationDeadline).toLocaleDateString()
                      : "Open until filled",
                    icon: CalendarClock,
                  },
                ].map((item) => {
                  const Icon = item.icon
                  return (
                    <div key={item.label} className="rounded-xl border border-gray-200 bg-gray-50/70 p-3">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 flex items-center gap-1.5">
                        <Icon size={12} /> {item.label}
                      </span>
                      <strong className="block text-sm text-gray-900 mt-1">{item.value}</strong>
                    </div>
                  )
                })}
              </div>

              {job.skills.length > 0 && (
                <div className="space-y-2">
                  <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">Skills</span>
                  <div className="flex flex-wrap gap-1.5">
                    {job.skills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-md border border-gray-200 bg-white px-2.5 py-1 text-xs font-medium text-gray-700"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="border-t border-gray-100 pt-4">
                <h2 className="text-sm font-bold text-gray-900 mb-2">Role description</h2>
                {job.description.trim() ? (
                  <div className="space-y-3 text-sm leading-relaxed text-gray-700 whitespace-pre-line">
                    {job.description}
                  </div>
                ) : (
                  <p className="text-sm text-gray-500">
                    The hiring team has not published a description for this role yet. Reach out through the
                    workspace for the full brief.
                  </p>
                )}
              </div>

              <p className="text-xs text-gray-500 border-t border-gray-100 pt-3">
                {job._count.applications} application{job._count.applications === 1 ? "" : "s"} received so far.
                Applications are handled inside your MakersCorner account.
              </p>
            </Card>

            {related.length > 0 && (
              <div className="space-y-3">
                <h2 className="text-sm font-bold text-gray-900">Similar live roles</h2>
                <div className="grid gap-3 sm:grid-cols-2">
                  {related.map((item) => (
                    <Card
                      key={item.id}
                      className="p-4 cursor-pointer hover:border-blue-300 transition"
                    >
                      <button type="button" className="text-left w-full" onClick={() => navigate(`/jobs/${item.id}`)}>
                        <strong className="block text-sm font-semibold text-gray-900">{item.title}</strong>
                        <span className="block text-xs text-gray-600 mt-0.5">
                          {item.organization.name} · {item.location}
                        </span>
                        <span className="block text-xs text-gray-500 mt-1">{salaryLabel(item)}</span>
                      </button>
                    </Card>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  )
}

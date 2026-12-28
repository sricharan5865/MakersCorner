import { salaryLabel, type PayPeriod } from "../../server/src/lib/jobCompensation"
import { useEffect, useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { ArrowLeft, Briefcase, Building2, MapPin, Sparkles } from "lucide-react"
import { Badge, Button, Card } from "../components/ui"
import { DetailPageSkeleton } from "../components/MotionPrimitives"
import { fetchWithTimeout } from "../lib/apiClient"

type CareerOrg = {
  id: string
  name: string
  slug: string | null
  industry: string
  region: string
  careerTagline: string
  logoUrl?: string | null
}

type CareerJob = {
  id: string
  title: string
  department: string
  location: string
  workMode: string
  salaryDisplay: string
  payPeriod?: PayPeriod | null
  experience: string
  skills: string[]
  createdAt: string
  openings: number
}

export function PublicCareerPage() {
  const { slug } = useParams<{ slug: string }>()
  const navigate = useNavigate()
  const [org, setOrg] = useState<CareerOrg | null>(null)
  const [jobs, setJobs] = useState<CareerJob[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [logoFailed, setLogoFailed] = useState(false)

  useEffect(() => {
    let active = true
    if (!slug) {
      setError("Career page not found.")
      setLoading(false)
      return
    }
    setLoading(true)
    setError("")
    setOrg(null)
    setJobs([])
    setLogoFailed(false)
    fetchWithTimeout(`/api/public/careers/${encodeURIComponent(slug)}`)
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as {
          organization?: CareerOrg
          jobs?: CareerJob[]
          error?: string
        }
        if (!active) return
        if (!res.ok || !data.organization) {
          setError(data.error || "Career page not found.")
          return
        }
        setOrg(data.organization)
        setJobs(data.jobs ?? [])
      })
      .catch(() => {
        if (active) setError("Unable to load career page right now.")
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [slug])

  return (
    <div className="min-h-screen bg-[#F8FAFC]">
      <header className="bg-white border-b border-gray-200 px-6 py-4">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-4">
          <Link to="/" className="inline-flex items-center gap-2 text-sm font-semibold text-gray-700 hover:text-[#0369A1] no-underline">
            <ArrowLeft size={16} /> MakersCorner Jobs
          </Link>
          <Badge tone="blue">Branded Career Portal</Badge>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-6 py-8 space-y-6">
        {loading && <DetailPageSkeleton twoColumn={false} />}

        {!loading && error && (
          <Card className="p-8 text-center space-y-3">
            <h1 className="text-lg font-bold text-gray-900">{error}</h1>
            <Button onClick={() => navigate("/")}>Browse all open roles</Button>
          </Card>
        )}

        {!loading && org && (
          <>
            <Card className="p-7 bg-gradient-to-r from-[#0369A1] to-[#075985] text-white border-0 space-y-3">
              <div className="flex items-start gap-4">
                {org.logoUrl && !logoFailed ? (
                  <img
                    src={org.logoUrl}
                    alt={`${org.name} logo`}
                    loading="lazy"
                    decoding="async"
                    width={56}
                    height={56}
                    onError={() => setLogoFailed(true)}
                    className="w-14 h-14 rounded-xl object-cover bg-white border border-white/25 shrink-0"
                  />
                ) : (
                  <div className="w-14 h-14 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center text-white font-extrabold text-xl shrink-0">
                    {org.name.slice(0, 1).toUpperCase()}
                  </div>
                )}
                <div className="space-y-2 min-w-0">
                  <div className="flex items-center gap-2 text-sky-100 text-xs font-semibold uppercase tracking-wider">
                    <Building2 size={14} /> {org.industry} · {org.region}
                  </div>
                  <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight">
                    Careers at {org.name}
                  </h1>
                </div>
              </div>
              <p className="text-sm text-sky-100 max-w-2xl">
                {org.careerTagline || `Explore open opportunities at ${org.name} and apply in under a minute on MakersCorner.`}
              </p>
              <div className="pt-1 flex items-center gap-2 text-xs text-sky-100">
                <Sparkles size={14} /> {jobs.length} active {jobs.length === 1 ? "opening" : "openings"}
              </div>
            </Card>

            <div className="space-y-3">
              {jobs.length === 0 ? (
                <Card className="p-8 text-center text-sm text-gray-500">
                  No open positions right now. Check back soon!
                </Card>
              ) : (
                jobs.map((job) => (
                  <Card key={job.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:border-[#0369A1]/40 transition">
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <strong className="text-base font-bold text-gray-900">{job.title}</strong>
                        {job.department && <Badge tone="blue">{job.department}</Badge>}
                      </div>
                      <div className="flex items-center gap-3 text-xs text-gray-600 flex-wrap">
                        <span className="inline-flex items-center gap-1"><MapPin size={13} /> {job.location || "Remote"}{job.workMode ? ` · ${job.workMode}` : ""}</span>
                        <span className="inline-flex items-center gap-1"><Briefcase size={13} /> {job.experience || "Open"}</span>
                        {job.salaryDisplay && <span>{salaryLabel(job)}</span>}
                      </div>
                      {job.skills.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {job.skills.slice(0, 6).map((s) => (
                            <span key={s} className="px-2 py-0.5 rounded bg-gray-100 text-[11px] text-gray-700">{s}</span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <Button variant="secondary" onClick={() => navigate(`/jobs/${job.id}`)}>View details</Button>
                      <Button onClick={() => navigate(`/apply/${job.id}`)}>Apply now</Button>
                    </div>
                  </Card>
                ))
              )}
            </div>
          </>
        )}
      </main>
    </div>
  )
}

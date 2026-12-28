import { useEffect, useMemo, useState } from "react"
import { Link } from "react-router"
import { useAuth } from "../context/AuthContext"
import { useAppState } from "../context/AppStateContext"
import { getToken } from "../lib/authToken"
import { fetchWithTimeout } from "../lib/apiClient"
import { CountUp } from "../components/MotionPrimitives"
import { ScreeningQuestions, useScreeningAnswers } from "../components/ScreeningQuestions"
import {
  ArrowRight,
  BadgeCheck,
  Bookmark,
  BriefcaseBusiness,
  Check,
  CheckCircle2,
  ChevronRight,
  FileCheck2,
  FileText,
  IndianRupee,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Target,
  WandSparkles,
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

function Header({
  eyebrow,
  title,
  text,
  action,
}: {
  eyebrow: string
  title: string
  text: string
  action?: React.ReactNode
}) {
  return (
    <div className="page-header">
      <div>
        <span className="eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        <p>{text}</p>
      </div>
      {action}
    </div>
  )
}

export function OpportunityRadarPage() {
  const { jobsList, candidateProfile } = useAppState("jobs", "profile")
  const [role, setRole] = useState("All live roles")
  const [city, setCity] = useState("All locations")
  const [priority, setPriority] = useState("Balanced growth")
  const [saved, setSaved] = useState(false)
  const [planOpen, setPlanOpen] = useState(false)
  const [radarUpdatedAt, setRadarUpdatedAt] = useState("Live from current postings")

  const roleOptions = useMemo(() => {
    const titles = new Set<string>()
    for (const job of jobsList) {
      if (job.title?.trim()) titles.add(job.title.trim())
    }
    if (candidateProfile.headline?.trim()) {
      titles.add(candidateProfile.headline.trim())
    }
    return ["All live roles", ...Array.from(titles)]
  }, [jobsList, candidateProfile.headline])

  const cityOptions = useMemo(() => {
    const cities = new Set<string>()
    for (const job of jobsList) {
      if (job.location) cities.add(job.location)
      if ((job.workMode || "").toLowerCase().includes("remote")) cities.add("Remote")
    }
    return ["All locations", ...Array.from(cities)]
  }, [jobsList])

  const relevantJobs = useMemo(
    () =>
      jobsList.filter((job) => {
        const matchesCity =
          city === "All locations"
            ? true
            : city === "Remote"
              ? (job.workMode || "").toLowerCase().includes("remote")
              : job.location.toLowerCase().includes(city.toLowerCase())
        const matchesRole =
          role === "All live roles"
            ? true
            : job.title.toLowerCase().includes(role.toLowerCase()) ||
              (job.skills || []).some((s) =>
                role.toLowerCase().includes(s.trim().toLowerCase()),
              )
        return matchesCity && matchesRole
      }),
    [jobsList, city, role],
  )

  const remoteFriendly = relevantJobs.filter((job) =>
    (job.workMode || "").toLowerCase().includes("remote"),
  ).length

  const remoteShare =
    relevantJobs.length === 0
      ? 0
      : Math.round((remoteFriendly / relevantJobs.length) * 100)

  const demand = useMemo(() => {
    const counts = new Map<string, number>()
    for (const job of relevantJobs) {
      for (const skill of job.skills || []) {
        const key = skill.trim()
        if (!key) continue
        counts.set(key, (counts.get(key) || 0) + 1)
      }
    }
    const total = relevantJobs.length || 1
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([skill, count]) => ({
        skill,
        count,
        share: Math.round((count / total) * 100),
      }))
  }, [relevantJobs])

  const profileSkills = useMemo(
    () =>
      (candidateProfile.skills || [])
        .map((skill) => skill.trim().toLowerCase())
        .filter(Boolean),
    [candidateProfile.skills],
  )
  const marketSkills = useMemo(
    () =>
      Array.from(
        new Set(
          relevantJobs
            .flatMap((job) => (job.skills || []).map((skill) => skill.trim()))
            .filter(Boolean),
        ),
      ),
    [relevantJobs],
  )
  const coveredSkills = marketSkills.filter((skill) =>
    profileSkills.includes(skill.toLowerCase()),
  )
  const missingSkills = marketSkills.filter(
    (skill) => !profileSkills.includes(skill.toLowerCase()),
  )
  const skillCoverage =
    marketSkills.length === 0
      ? 0
      : Math.round((coveredSkills.length / marketSkills.length) * 100)

  const markets = useMemo(() => {
    const counts = new Map<string, number>()
    for (const job of jobsList) {
      const key = job.location || "Not specified"
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    const total = jobsList.length || 1
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, count]) => ({
        name,
        count,
        share: Math.round((count / total) * 100),
      }))
  }, [jobsList])

  const ringRadius = 38
  const ringCircumference = 2 * Math.PI * ringRadius
  const ringOffset = ringCircumference * (1 - skillCoverage / 100)

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="text-xs font-medium text-[var(--primary)]">
            Career intelligence
          </p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--ink)]">
            Opportunity Radar
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Compare your profile skills against live job demand and spot the fastest gaps to close.
          </p>
        </div>
        <Button
          variant={saved ? "primary" : "secondary"}
          onClick={() => setSaved((prev) => !prev)}
        >
          <Bookmark className={`h-4 w-4 ${saved ? "fill-current" : ""}`} />
          {saved ? "Saved" : "Save radar"}
        </Button>
      </div>

      {/* Filter bar */}
      <Card className="p-4 sm:p-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 lg:items-end">
          <label className="block space-y-1.5 text-xs font-medium text-[var(--muted)]">
            Target role
            <Select value={role} onChange={(e) => setRole(e.target.value)}>
              {roleOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </label>
          <label className="block space-y-1.5 text-xs font-medium text-[var(--muted)]">
            Market
            <Select value={city} onChange={(e) => setCity(e.target.value)}>
              {cityOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </label>
          <label className="block space-y-1.5 text-xs font-medium text-[var(--muted)]">
            Career priority
            <Select value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option>Balanced growth</option>
              <option>Maximum salary</option>
              <option>Maximum learning</option>
            </Select>
          </label>
          <Button
            className="w-full justify-center"
            onClick={() =>
              setRadarUpdatedAt(
                `Refreshed · ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`,
              )
            }
          >
            <RefreshCw className="h-4 w-4" />
            Update radar
          </Button>
        </div>
      </Card>

      {/* Summary metrics */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="flex flex-col gap-5 p-5 sm:flex-row sm:items-center sm:p-6 lg:col-span-6">
          <div className="relative h-24 w-24 shrink-0">
            <svg className="h-24 w-24 -rotate-90" viewBox="0 0 96 96" aria-hidden="true">
              <circle
                cx="48"
                cy="48"
                r={ringRadius}
                fill="none"
                stroke="var(--border)"
                strokeWidth="8"
              />
              <circle
                cx="48"
                cy="48"
                r={ringRadius}
                fill="none"
                stroke="var(--primary)"
                strokeWidth="8"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
                className="transition-[stroke-dashoffset] duration-500 ease-out"
              />
            </svg>
            <div className="absolute inset-0 flex flex-col items-center justify-center">
              <span className="text-xl font-semibold tabular-nums text-[var(--ink)]">
                <CountUp value={skillCoverage} suffix="%" />
              </span>
              <span className="text-[10px] font-medium text-[var(--muted)]">
                coverage
              </span>
            </div>
          </div>
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--muted)]">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                {radarUpdatedAt}
              </span>
            </div>
            <h2 className="truncate text-lg font-semibold text-[var(--ink)]">
              {role}
            </h2>
            <p className="text-sm leading-relaxed text-[var(--muted)]">
              Your profile matches{" "}
              <strong className="font-semibold tabular-nums text-[var(--ink)]">
                {coveredSkills.length} of {marketSkills.length}
              </strong>{" "}
              skills requested across{" "}
              <span className="tabular-nums">{relevantJobs.length}</span> live{" "}
              {relevantJobs.length === 1 ? "opening" : "openings"} in {city}.
            </p>
          </div>
        </Card>

        <Card className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-3">
          <p className="text-xs font-medium text-[var(--muted)]">
            Relevant openings
          </p>
          <p className="mt-3 text-3xl font-semibold tabular-nums text-[var(--ink)]">
            <CountUp value={relevantJobs.length} />
          </p>
          <p className="mt-2 text-xs text-[var(--muted)]">
            Active postings matching {city}
          </p>
        </Card>

        <Card className="flex flex-col justify-between p-5 sm:p-6 lg:col-span-3">
          <p className="text-xs font-medium text-[var(--muted)]">
            Remote-friendly roles
          </p>
          <p className="mt-3 text-3xl font-semibold tabular-nums text-[var(--ink)]">
            <CountUp value={remoteFriendly} />
          </p>
          <p className="mt-2 text-xs text-[var(--muted)]">
            {remoteShare}% of matching openings
          </p>
        </Card>
      </div>

      {/* Main analysis grid */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <Card className="p-5 sm:p-6 lg:col-span-7">
          <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] pb-4">
            <div>
              <h2 className="text-base font-semibold text-[var(--ink)]">
                Skill demand map
              </h2>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                Share of matching live postings requesting each skill in {city}
              </p>
            </div>
            <span className="shrink-0 text-xs font-medium tabular-nums text-[var(--muted)]">
              {demand.length} tracked
            </span>
          </div>

          <div className="mt-4 space-y-4">
            {demand.length === 0 ? (
              <div className="rounded-lg border border-dashed border-[var(--border)] px-4 py-10 text-center">
                <p className="text-sm font-medium text-[var(--ink)]">
                  No skill signals yet
                </p>
                <p className="mt-1 text-xs text-[var(--muted)]">
                  Switch your role or location filter to compare across all live postings.
                </p>
              </div>
            ) : (
              demand.map((item) => {
                const isCovered = profileSkills.includes(item.skill.toLowerCase())
                return (
                  <div key={item.skill} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium text-[var(--ink)]">
                          {item.skill}
                        </span>
                        {isCovered ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
                            <Check className="h-3 w-3" />
                            In profile
                          </span>
                        ) : (
                          <span className="inline-flex shrink-0 items-center rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-700">
                            Gap
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-xs tabular-nums">
                        <span className="text-[var(--muted)]">
                          {item.count} {item.count === 1 ? "role" : "roles"}
                        </span>
                        <span className="w-9 text-right font-semibold text-[var(--ink)]">
                          {item.share}%
                        </span>
                      </div>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--border)]">
                      <div
                        className="h-full rounded-full transition-[width] duration-500 ease-out"
                        style={{
                          width: `${Math.max(4, item.share)}%`,
                          backgroundColor: isCovered
                            ? "var(--primary)"
                            : "var(--muted)",
                        }}
                      />
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </Card>

        <div className="flex flex-col gap-4 lg:col-span-5">
          <Card className="p-5 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[var(--primary)]">
                  Skill gaps
                </p>
                <h2 className="mt-1 text-base font-semibold text-[var(--ink)]">
                  Skills requested by live roles
                </h2>
              </div>
              <Badge tone={missingSkills.length === 0 ? "green" : "amber"}>
                {missingSkills.length === 0
                  ? "Aligned"
                  : `${missingSkills.length} missing`}
              </Badge>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[var(--muted)]">
              Adding verified skills that match live postings improves your rank in recruiter search.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {missingSkills.length === 0 ? (
                <p className="text-xs font-medium text-emerald-700">
                  Your profile covers every skill listed in these matching roles.
                </p>
              ) : (
                missingSkills.slice(0, 8).map((skill) => (
                  <span
                    key={skill}
                    className="inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1 text-xs font-medium text-[var(--ink)]"
                  >
                    {skill}
                  </span>
                ))
              )}
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <Button onClick={() => setPlanOpen(true)}>
                Build action plan
                <ArrowRight className="h-4 w-4" />
              </Button>
              <Link to="/candidate/profile" className="btn btn-secondary">
                Update profile
              </Link>
            </div>
          </Card>

          <Card className="p-5 sm:p-6">
            <div className="border-b border-[var(--border)] pb-3">
              <h2 className="text-base font-semibold text-[var(--ink)]">
                Top hiring markets
              </h2>
              <p className="mt-0.5 text-xs text-[var(--muted)]">
                Locations ranked by active job count
              </p>
            </div>
            <div className="mt-3 divide-y divide-[var(--border)]">
              {markets.length === 0 ? (
                <p className="py-4 text-xs text-[var(--muted)]">
                  No live roles to compare yet.
                </p>
              ) : (
                markets.map((market) => (
                  <div
                    key={market.name}
                    className="flex items-center justify-between gap-3 py-3"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <MapPin className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                      <span className="truncate text-sm font-medium text-[var(--ink)]">
                        {market.name}
                      </span>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <div className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-[var(--border)] sm:block">
                        <div
                          className="h-full rounded-full bg-[var(--primary)]"
                          style={{ width: `${Math.max(8, market.share)}%` }}
                        />
                      </div>
                      <span className="w-14 text-right text-xs font-medium tabular-nums text-[var(--muted)]">
                        {market.count} {market.count === 1 ? "role" : "roles"}
                      </span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>

      <Modal
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        title={`30-Day Action Plan · ${role}`}
        footer={
          <div className="flex items-center gap-2">
            <Link to="/candidate/profile" className="btn btn-secondary">
              Go to profile
            </Link>
            <Button onClick={() => setPlanOpen(false)}>Done</Button>
          </div>
        }
      >
        <div className="space-y-4 text-sm text-[var(--ink)]">
          <p className="text-xs text-[var(--muted)]">
            Tailored for <strong className="text-[var(--ink)]">{city}</strong> ·{" "}
            <strong className="text-[var(--ink)]">{priority}</strong>
          </p>
          <ol className="space-y-3 text-xs leading-relaxed">
            <li className="rounded-lg border border-[var(--border)] p-3">
              <strong className="block text-[var(--ink)]">Week 1 · Close skill gaps</strong>
              <span className="text-[var(--muted)]">
                Add{" "}
                {missingSkills.length > 0
                  ? missingSkills.slice(0, 3).join(", ")
                  : "your strongest market skills"}{" "}
                to your profile with concrete project evidence.
              </span>
            </li>
            <li className="rounded-lg border border-[var(--border)] p-3">
              <strong className="block text-[var(--ink)]">Week 2 · Publish proof of work</strong>
              <span className="text-[var(--muted)]">
                Share one case study or repository demonstrating those skills in production.
              </span>
            </li>
            <li className="rounded-lg border border-[var(--border)] p-3">
              <strong className="block text-[var(--ink)]">Week 3–4 · Apply with tailored CVs</strong>
              <span className="text-[var(--muted)]">
                Target {relevantJobs.length} active{" "}
                {relevantJobs.length === 1 ? "opening" : "openings"} in {city} using a
                role-specific resume version from your Resume Vault.
              </span>
            </li>
          </ol>
        </div>
      </Modal>
    </div>
  )
}

interface CompanyRoleItem {
  id: string
  title: string
  department: string
  location: string
  workMode: string
  employmentType: string
  experience: string
  salary: string
  posted: string
  applicants: number
  openings: number
  skills: string[]
  matchPct: number
  appliedStage: string | null
}

interface CompanyRecord {
  name: string
  initials: string
  openRoles: number
  totalSeats: number
  locationsList: string[]
  locations: string
  workModes: { label: string; count: number }[]
  departments: string[]
  salary: string
  salaryDisclosedCount: number
  skills: string[]
  skillMatchPct: number
  matchedSkills: string[]
  missingSkills: string[]
  roles: CompanyRoleItem[]
}

const COMPANY_TONES = [
  "bg-[#E0F2FE] text-[#0369A1]",
  "bg-[#DCFCE7] text-[#15803D]",
  "bg-[#FEF3C7] text-[#B45309]",
  "bg-[#EDE9FE] text-[#6D28D9]",
  "bg-[#FCE7F3] text-[#BE185D]",
  "bg-[#E0E7FF] text-[#4338CA]",
]

function companyTone(name: string): string {
  let hash = 0
  for (let i = 0; i < name.length; i += 1) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return COMPANY_TONES[hash % COMPANY_TONES.length]
}

export function CompanyIntelligencePage() {
  const { user } = useAuth()
  const { jobsList, candidateProfile, applicationsList } = useAppState("jobs", "applications", "profile")
  const followStorageKey = `tn-followed-companies-${user?.id || "anon"}`
  const [selectedName, setSelectedName] = useState("")
  const [following, setFollowing] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(followStorageKey)
      const parsed = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : []
    } catch {
      return []
    }
  })

  useEffect(() => {
    try {
      const raw = localStorage.getItem(followStorageKey)
      const parsed = raw ? JSON.parse(raw) : []
      setFollowing(Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === "string") : [])
    } catch {
      setFollowing([])
    }
  }, [followStorageKey])
  const [searchQuery, setSearchQuery] = useState("")
  const [filterMode, setFilterMode] = useState<"all" | "following" | "flexible" | "salary">("all")
  const [sortBy, setSortBy] = useState<"roles" | "match" | "name">("roles")

  const toggleFollow = (companyName: string) => {
    const next = following.includes(companyName)
      ? following.filter((x) => x !== companyName)
      : [...following, companyName]
    setFollowing(next)
    try {
      localStorage.setItem(followStorageKey, JSON.stringify(next))
    } catch {
      // ignore storage errors
    }
  }

  const profileSkillsLower = useMemo(
    () =>
      new Set(
        (candidateProfile.skills || [])
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      ),
    [candidateProfile.skills],
  )

  const appliedByJobId = useMemo(() => {
    const map = new Map<string, string>()
    for (const app of applicationsList) {
      if (app.jobId) map.set(app.jobId, app.rawStage || "Applied")
    }
    return map
  }, [applicationsList])

  const companies = useMemo<CompanyRecord[]>(() => {
    const grouped = new Map<
      string,
      {
        name: string
        jobs: typeof jobsList
      }
    >()
    for (const job of jobsList) {
      const key = job.company?.trim() || "Hiring organization"
      const bucket = grouped.get(key)
      if (bucket) bucket.jobs.push(job)
      else grouped.set(key, { name: key, jobs: [job] })
    }

    return Array.from(grouped.values()).map(({ name, jobs }) => {
      const locationsList = Array.from(
        new Set(jobs.map((j) => j.location?.trim()).filter((v): v is string => Boolean(v))),
      )
      const departments = Array.from(
        new Set(jobs.map((j) => j.department?.trim()).filter((v): v is string => Boolean(v))),
      )
      const modeCounts = new Map<string, number>()
      const skillCounts = new Map<string, { label: string; count: number }>()
      const salaries = new Set<string>()
      let totalSeats = 0
      let salaryDisclosedCount = 0

      const roles: CompanyRoleItem[] = jobs.map((job) => {
        const mode = job.workMode?.trim() || "On-site"
        modeCounts.set(mode, (modeCounts.get(mode) || 0) + 1)
        if (job.salary?.trim()) {
          salaryDisclosedCount += 1
          salaries.add(job.salary.trim())
        }
        totalSeats += job.openings && job.openings > 0 ? job.openings : 1
        const roleSkills = (job.skills || []).map((s) => s.trim()).filter(Boolean)
        for (const sk of roleSkills) {
          const lower = sk.toLowerCase()
          const prev = skillCounts.get(lower)
          if (prev) prev.count += 1
          else skillCounts.set(lower, { label: sk, count: 1 })
        }
        const matched = roleSkills.filter((sk) => profileSkillsLower.has(sk.toLowerCase())).length
        const matchPct = roleSkills.length > 0 ? Math.round((matched / roleSkills.length) * 100) : 0
        return {
          id: job.id,
          title: job.title,
          department: job.department || "General",
          location: job.location || "Flexible",
          workMode: mode,
          employmentType: job.employmentType || "Full-time",
          experience: job.experience || "",
          salary: job.salary || "",
          posted: job.age || "Live",
          applicants: job.applicants || 0,
          openings: job.openings && job.openings > 0 ? job.openings : 1,
          skills: roleSkills,
          matchPct,
          appliedStage: appliedByJobId.get(job.id) ?? null,
        }
      })

      const sortedSkills = Array.from(skillCounts.values())
        .sort((a, b) => b.count - a.count)
        .map((s) => s.label)
      const matchedSkills = sortedSkills.filter((sk) => profileSkillsLower.has(sk.toLowerCase()))
      const missingSkills = sortedSkills.filter((sk) => !profileSkillsLower.has(sk.toLowerCase()))
      const skillMatchPct =
        sortedSkills.length > 0 ? Math.round((matchedSkills.length / sortedSkills.length) * 100) : 0

      return {
        name,
        initials:
          name
            .split(/\s+/)
            .filter(Boolean)
            .map((word) => word[0])
            .slice(0, 2)
            .join("")
            .toUpperCase() || "CO",
        openRoles: jobs.length,
        totalSeats,
        locationsList,
        locations: locationsList.join(", "),
        workModes: Array.from(modeCounts.entries())
          .map(([label, count]) => ({ label, count }))
          .sort((a, b) => b.count - a.count),
        departments,
        salary: Array.from(salaries).slice(0, 2).join(" · "),
        salaryDisclosedCount,
        skills: sortedSkills.slice(0, 10),
        skillMatchPct,
        matchedSkills,
        missingSkills,
        roles,
      }
    })
  }, [jobsList, profileSkillsLower, appliedByJobId])

  const totalUniqueLocations = useMemo(() => {
    const set = new Set<string>()
    for (const c of companies) {
      for (const loc of c.locationsList) set.add(loc.toLowerCase())
    }
    return set.size
  }, [companies])

  const filteredCompanies = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = companies.filter((c) => {
      const matchesQuery =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.locations.toLowerCase().includes(q) ||
        c.skills.some((s) => s.toLowerCase().includes(q)) ||
        c.roles.some((r) => r.title.toLowerCase().includes(q))
      if (!matchesQuery) return false
      if (filterMode === "following") return following.includes(c.name)
      if (filterMode === "flexible") {
        return c.workModes.some((m) => /remote|hybrid/i.test(m.label))
      }
      if (filterMode === "salary") return c.salaryDisclosedCount > 0
      return true
    })
    return [...list].sort((a, b) => {
      if (sortBy === "match") return b.skillMatchPct - a.skillMatchPct || b.openRoles - a.openRoles
      if (sortBy === "name") return a.name.localeCompare(b.name)
      return b.openRoles - a.openRoles || b.skillMatchPct - a.skillMatchPct
    })
  }, [companies, searchQuery, filterMode, sortBy, following])

  if (companies.length === 0) {
    return (
      <div className="space-y-6">
        <Header
          eyebrow="Employer transparency"
          title="Company Intelligence"
          text="Compare live openings, work flexibility, skill demand and published compensation across hiring organizations."
        />
        <Card className="p-10 text-center">
          <BriefcaseBusiness className="mx-auto h-8 w-8 text-[var(--muted)]" />
          <h2 className="mt-3 text-base font-semibold text-[var(--ink)]">
            No companies are hiring yet
          </h2>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Employer profiles appear here automatically as soon as organizations publish live roles.
          </p>
        </Card>
      </div>
    )
  }

  const selected =
    filteredCompanies.find((c) => c.name === selectedName) ?? filteredCompanies[0] ?? companies[0]
  const isFollowingSelected = following.includes(selected.name)
  const salaryTransparencyPct =
    selected.openRoles > 0
      ? Math.round((selected.salaryDisclosedCount / selected.openRoles) * 100)
      : 0

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <span className="eyebrow">Employer transparency</span>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-[var(--ink)] sm:text-3xl">
            Company Intelligence
          </h1>
          <p className="mt-1 text-sm text-[var(--muted)]">
            Compare live openings, work flexibility, skill demand, and published compensation across hiring organizations.
          </p>
        </div>
        <Link to="/candidate/jobs">
          <Button variant="secondary">
            Browse all jobs <ArrowRight className="h-4 w-4" />
          </Button>
        </Link>
      </div>

      {/* Top KPI summary */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-xs font-medium text-[var(--muted)]">Companies hiring</div>
          <div className="mt-1 text-2xl font-bold text-[var(--ink)]">
            <CountUp value={companies.length} />
          </div>
          <div className="mt-0.5 text-xs text-[var(--muted)]">Active organizations</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-[var(--muted)]">Live openings</div>
          <div className="mt-1 text-2xl font-bold text-[var(--ink)]">
            <CountUp value={jobsList.length} />
          </div>
          <div className="mt-0.5 text-xs text-[var(--muted)]">Published roles</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-[var(--muted)]">Hiring locations</div>
          <div className="mt-1 text-2xl font-bold text-[var(--ink)]">
            <CountUp value={totalUniqueLocations} />
          </div>
          <div className="mt-0.5 text-xs text-[var(--muted)]">Unique cities</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium text-[var(--muted)]">Following</div>
          <div className="mt-1 text-2xl font-bold text-[var(--primary)]">
            <CountUp value={following.length} />
          </div>
          <div className="mt-0.5 text-xs text-[var(--muted)]">Saved employers</div>
        </Card>
      </div>

      {/* Search + filter bar */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-col gap-3 md:flex-row md:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--muted)]" />
            <Input
              className="pl-9"
              placeholder="Search companies, roles, cities, or skills…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              aria-label="Search companies, roles, cities, or skills"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-[var(--muted)] whitespace-nowrap">Sort by</span>
            <Select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as "roles" | "match" | "name")}
              className="h-9 text-xs"
            >
              <option value="roles">Most openings</option>
              <option value="match">Highest skill match</option>
              <option value="name">Name (A–Z)</option>
            </Select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["all", "All companies"],
              ["following", `Following (${following.length})`],
              ["flexible", "Remote / Hybrid"],
              ["salary", "Salary disclosed"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setFilterMode(id)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition ${
                filterMode === id
                  ? "border-[var(--primary)] bg-[var(--primary-soft)] text-[var(--primary)]"
                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </Card>

      {/* Main directory + detail split */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[320px_minmax(0,1fr)] items-start">
        <Card className="p-4 space-y-2.5">
          <div className="flex items-center justify-between gap-2 pb-1">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink)]">Companies hiring now</h2>
              <p className="text-xs text-[var(--muted)]">
                {filteredCompanies.length} of {companies.length} shown
              </p>
            </div>
          </div>
          <div className="space-y-2">
            {filteredCompanies.map((company) => {
              const active = selected.name === company.name
              const isFollowed = following.includes(company.name)
              return (
                <button
                  key={company.name}
                  type="button"
                  onClick={() => setSelectedName(company.name)}
                  className={`w-full rounded-xl border p-3 text-left transition flex items-start gap-3 ${
                    active
                      ? "border-[var(--primary)] bg-[var(--primary-soft)]/70 shadow-sm"
                      : "border-[var(--border)] bg-[var(--surface)] hover:border-[var(--primary)]/40 hover:bg-[var(--surface-2)]"
                  }`}
                >
                  <span
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl text-xs font-bold ${companyTone(company.name)}`}
                  >
                    {company.initials}
                  </span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="truncate text-sm font-semibold text-[var(--ink)]">
                        {company.name}
                      </strong>
                      {isFollowed && <Bookmark className="h-3.5 w-3.5 shrink-0 fill-current text-[var(--primary)]" />}
                    </div>
                    <div className="truncate text-xs text-[var(--muted)]">
                      {company.locations || "Multiple locations"}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)]">
                        {company.openRoles} {company.openRoles === 1 ? "role" : "roles"}
                      </span>
                      {profileSkillsLower.size > 0 && (
                        <span
                          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                            company.skillMatchPct >= 60
                              ? "bg-[#DCFCE7] text-[#15803D]"
                              : "bg-[#FEF3C7] text-[#B45309]"
                          }`}
                        >
                          {company.skillMatchPct}% match
                        </span>
                      )}
                    </div>
                  </div>
                  <ChevronRight className="mt-1 h-4 w-4 shrink-0 text-[var(--muted)]" />
                </button>
              )
            })}
            {filteredCompanies.length === 0 && (
              <div className="rounded-xl border border-dashed border-[var(--border)] p-5 text-center text-xs text-[var(--muted)]">
                No companies match the current filter.
                <button
                  type="button"
                  className="mt-2 block mx-auto font-semibold text-[var(--primary)] hover:underline"
                  onClick={() => {
                    setSearchQuery("")
                    setFilterMode("all")
                  }}
                >
                  Clear filters
                </button>
              </div>
            )}
          </div>
        </Card>

        <div className="space-y-5 min-w-0">
          {/* Company hero card */}
          <Card className="p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-4 min-w-0">
                <span
                  className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl text-lg font-bold ${companyTone(selected.name)}`}
                >
                  {selected.initials}
                </span>
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-bold tracking-tight text-[var(--ink)]">
                      {selected.name}
                    </h2>
                    <Badge tone="green">
                      <BadgeCheck className="h-3.5 w-3.5" /> Hiring now
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted)]">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5" />
                      {selected.locations || "Location flexible"}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <BriefcaseBusiness className="h-3.5 w-3.5" />
                      {selected.openRoles} live {selected.openRoles === 1 ? "role" : "roles"} · {selected.totalSeats}{" "}
                      {selected.totalSeats === 1 ? "seat" : "seats"}
                    </span>
                    {selected.salary && (
                      <span className="inline-flex items-center gap-1">
                        <IndianRupee className="h-3.5 w-3.5" />
                        {selected.salary}
                      </span>
                    )}
                  </div>
                  {selected.departments.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-0.5">
                      {selected.departments.map((dept) => (
                        <span
                          key={dept}
                          className="rounded-md border border-[var(--border)] bg-[var(--surface-2)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)]"
                        >
                          {dept}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  variant={isFollowingSelected ? "secondary" : "primary"}
                  onClick={() => toggleFollow(selected.name)}
                >
                  <Bookmark className={`h-4 w-4 ${isFollowingSelected ? "fill-current" : ""}`} />
                  {isFollowingSelected ? "Following" : "Follow company"}
                </Button>
                <Link to={`/candidate/jobs?q=${encodeURIComponent(selected.name)}`}>
                  <Button variant="secondary">
                    View jobs <ArrowRight className="h-4 w-4" />
                  </Button>
                </Link>
              </div>
            </div>
          </Card>

          {/* Skill fit + hiring snapshot */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <Card className="p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--ink)]">
                    Your skill fit at {selected.name}
                  </h3>
                  <p className="text-xs text-[var(--muted)]">
                    Overlap between your profile skills and live job requirements
                  </p>
                </div>
                <span className="text-lg font-bold text-[var(--primary)]">
                  {selected.skillMatchPct}%
                </span>
              </div>
              <Progress value={selected.skillMatchPct} />
              {selected.skills.length === 0 ? (
                <p className="text-xs text-[var(--muted)]">
                  No specific skills listed on this company’s postings yet.
                </p>
              ) : (
                <div className="space-y-3">
                  {selected.matchedSkills.length > 0 && (
                    <div>
                      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#15803D]">
                        Matched in your profile ({selected.matchedSkills.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selected.matchedSkills.map((sk) => (
                          <span
                            key={sk}
                            className="inline-flex items-center gap-1 rounded-full border border-[#86EFAC] bg-[#DCFCE7]/70 px-2.5 py-0.5 text-xs font-medium text-[#15803D]"
                          >
                            <Check className="h-3 w-3" /> {sk}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {selected.missingSkills.length > 0 && (
                    <div>
                      <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                        Skills to highlight or add ({selected.missingSkills.length})
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {selected.missingSkills.slice(0, 8).map((sk) => (
                          <span
                            key={sk}
                            className="rounded-full border border-dashed border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-0.5 text-xs text-[var(--ink)]"
                          >
                            {sk}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </Card>

            <Card className="p-5 space-y-4">
              <div>
                <h3 className="text-sm font-semibold text-[var(--ink)]">Hiring snapshot</h3>
                <p className="text-xs text-[var(--muted)]">
                  Work flexibility and pay transparency from active roles
                </p>
              </div>
              <div className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--ink)]">Salary transparency</span>
                  <span className="text-[var(--muted)]">
                    {selected.salaryDisclosedCount}/{selected.openRoles} roles disclose pay ({salaryTransparencyPct}%)
                  </span>
                </div>
                <Progress value={salaryTransparencyPct} />
              </div>
              <div className="space-y-2 pt-1">
                <div className="text-xs font-medium text-[var(--ink)]">Work mode mix</div>
                <div className="space-y-2">
                  {selected.workModes.map((mode) => {
                    const pct = Math.round((mode.count / selected.openRoles) * 100)
                    return (
                      <div key={mode.label} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[var(--muted)]">{mode.label}</span>
                          <span className="font-medium text-[var(--ink)]">
                            {mode.count} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
                          <div
                            className="h-full rounded-full bg-[var(--primary)]"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </Card>
          </div>

          {/* Open roles list */}
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[var(--ink)]">
                  Open roles at {selected.name}
                </h2>
                <p className="text-xs text-[var(--muted)]">
                  Pulled directly from live published job postings
                </p>
              </div>
              <Badge tone="blue">{selected.openRoles} live</Badge>
            </div>
            <div className="space-y-3">
              {selected.roles.map((role) => (
                <div
                  key={role.id}
                  className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)]/60 p-4 transition hover:border-[var(--primary)]/40 hover:bg-[var(--surface)]"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-[var(--ink)]">{role.title}</h3>
                        <Badge tone="blue">{role.workMode}</Badge>
                        {role.appliedStage && (
                          <Badge tone="green">
                            <CheckCircle2 className="h-3 w-3" /> {role.appliedStage}
                          </Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--muted)]">
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3.5 w-3.5" /> {role.location}
                        </span>
                        <span>{role.employmentType}</span>
                        {role.experience && <span>{role.experience}</span>}
                        <span className="font-medium text-[var(--ink)]">
                          {role.salary || "Salary not disclosed"}
                        </span>
                        <span>{role.posted}</span>
                      </div>
                      {role.skills.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {role.skills.slice(0, 5).map((sk) => {
                            const has = profileSkillsLower.has(sk.toLowerCase())
                            return (
                              <span
                                key={sk}
                                className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${
                                  has
                                    ? "bg-[#DCFCE7] text-[#15803D]"
                                    : "bg-[var(--surface)] border border-[var(--border)] text-[var(--muted)]"
                                }`}
                              >
                                {sk}
                              </span>
                            )
                          })}
                          {role.skills.length > 5 && (
                            <span className="text-[11px] text-[var(--muted)]">
                              +{role.skills.length - 5} more
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-3 sm:flex-col sm:items-end shrink-0">
                      {profileSkillsLower.size > 0 && (
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                            role.matchPct >= 60
                              ? "bg-[#DCFCE7] text-[#15803D]"
                              : "bg-[#FEF3C7] text-[#B45309]"
                          }`}
                        >
                          {role.matchPct}% skill fit
                        </span>
                      )}
                      <Link to={`/candidate/jobs?jobId=${encodeURIComponent(role.id)}`}>
                        <Button className="h-8 px-3 text-xs">
                          {role.appliedStage ? "View role" : "Apply now"}
                          <ArrowRight className="h-3.5 w-3.5" />
                        </Button>
                      </Link>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Side-by-side comparison table */}
          {filteredCompanies.length > 1 && (
            <Card className="p-5 space-y-3 overflow-x-auto">
              <div>
                <h3 className="text-sm font-semibold text-[var(--ink)]">Quick comparison</h3>
                <p className="text-xs text-[var(--muted)]">
                  Click any organization row to switch its detailed profile
                </p>
              </div>
              <table className="w-full min-w-[540px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[var(--border)] text-[11px] font-semibold uppercase tracking-wide text-[var(--muted)]">
                    <th className="py-2 pr-3">Company</th>
                    <th className="py-2 pr-3">Roles</th>
                    <th className="py-2 pr-3">Locations</th>
                    <th className="py-2 pr-3">Pay disclosed</th>
                    <th className="py-2 text-right">Skill fit</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCompanies.map((c) => {
                    const active = c.name === selected.name
                    return (
                      <tr
                        key={c.name}
                        role="button"
                        tabIndex={0}
                        onClick={() => setSelectedName(c.name)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault()
                            setSelectedName(c.name)
                          }
                        }}
                        className={`cursor-pointer border-b border-[var(--border)]/60 transition last:border-0 ${
                          active ? "bg-[var(--primary-soft)]/50" : "hover:bg-[var(--surface-2)]"
                        }`}
                      >
                        <td className="py-2.5 pr-3 font-semibold text-[var(--ink)]">{c.name}</td>
                        <td className="py-2.5 pr-3 text-[var(--ink)]">{c.openRoles}</td>
                        <td className="py-2.5 pr-3 text-[var(--muted)]">{c.locations || "—"}</td>
                        <td className="py-2.5 pr-3 text-[var(--muted)]">
                          {c.salaryDisclosedCount}/{c.openRoles}
                        </td>
                        <td className="py-2.5 text-right font-semibold text-[var(--primary)]">
                          {c.skillMatchPct}%
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </Card>
          )}
        </div>
      </div>
    </div>
  )
}

export function ApplicationStudioPage() {
  const { user } = useAuth()
  const { jobsList, resumeVersions, candidateProfile, submitApplication } = useAppState("jobs", "resumes", "profile")
  const applicantName = candidateProfile.fullName || user?.fullName || "Your name"
  const applicantHeadline = candidateProfile.headline || "Candidate"
  const applicantInitials =
    applicantName
      .split(/\s+/)
      .filter(Boolean)
      .map((word) => word[0])
      .slice(0, 2)
      .join("")
      .toUpperCase() || "TN"
  const [step, setStep] = useState(1)
  const [selectedJobIdx, setSelectedJobIdx] = useState(0)
  const [selectedResumeId, setSelectedResumeId] = useState(resumeVersions[0]?.id || "")
  useEffect(() => {
    if (resumeVersions.length > 0 && !resumeVersions.some((r) => r.id === selectedResumeId)) {
      setSelectedResumeId(resumeVersions[0].id)
    }
  }, [resumeVersions, selectedResumeId])
  const [coverNote, setCoverNote] = useState("")
  const [appliedSuggestions, setAppliedSuggestions] = useState<number[]>([])
  const [preview, setPreview] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState("")
  const [selectedResumeText, setSelectedResumeText] = useState("")
  const [resumeTextLoading, setResumeTextLoading] = useState(false)

  useEffect(() => {
    const cv = resumeVersions.find((r) => r.id === selectedResumeId) || resumeVersions[0]
    if (!cv) {
      setSelectedResumeText("")
      return
    }
    const fallback = cv.summary?.trim() || candidateProfile.summary?.trim() || ""
    if (cv.id.startsWith("cv-ver-")) {
      setSelectedResumeText(fallback)
      return
    }
    let active = true
    setResumeTextLoading(true)
    const token = getToken()
    fetchWithTimeout(`/api/resumes/${encodeURIComponent(cv.id)}`, {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    })
      .then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as { resume?: { extractedText?: string; summary?: string } }
        if (active) {
          setSelectedResumeText(data.resume?.extractedText?.trim() || data.resume?.summary?.trim() || fallback)
        }
      })
      .catch(() => {
        if (active) setSelectedResumeText(fallback)
      })
      .finally(() => {
        if (active) setResumeTextLoading(false)
      })
    return () => {
      active = false
    }
  }, [selectedResumeId, resumeVersions, candidateProfile.summary])

  const profileSkillSet = new Set(
    (candidateProfile.skills || [])
      .map((skill) => skill.trim().toLowerCase())
      .filter(Boolean),
  )
  const targetRoles = jobsList
    .filter((j) => j.status === "Active")
    .map((j) => {
      const skills = j.skills || []
      const hits = skills.filter((skill) =>
        profileSkillSet.has(skill.trim().toLowerCase()),
      ).length
      const match =
        skills.length > 0 && profileSkillSet.size > 0
          ? Math.round((hits / skills.length) * 100)
          : 0
      return {
        id: j.id,
        title: j.title,
        company: j.company,
        location: j.location,
        salary: j.salary,
        skills,
        description: j.description || "",
        screeningQuestions: j.screeningQuestions,
        match,
      }
    })
  const activeRole = targetRoles[selectedJobIdx] || targetRoles[0]
  const screening = useScreeningAnswers(activeRole?.id, activeRole?.screeningQuestions)
  const activeResume = resumeVersions.find((r) => r.id === selectedResumeId) || resumeVersions[0]

  const toggleSuggestion = (index: number) => {
    setAppliedSuggestions((prev) =>
      prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]
    )
  }

  // Candidate R13: Full CV text vs full JD analysis (matched terms, missing keywords, section coverage).
  const fullMatchAnalysis = useMemo(() => {
    const cvRaw = selectedResumeText || activeResume?.summary || candidateProfile.summary || ""
    const cvLower = cvRaw.toLowerCase()
    const jdRaw = `${activeRole?.title || ""} ${(activeRole?.skills || []).join(" ")} ${activeRole?.description || ""}`
    const stopWords = new Set([
      "about", "above", "after", "again", "against", "across", "along", "also", "among", "another",
      "around", "being", "below", "between", "both", "build", "building", "candidate", "company",
      "could", "daily", "degree", "description", "driven", "during", "ensure", "equal", "experience",
      "familiar", "focus", "from", "good", "great", "have", "help", "high", "including", "into",
      "join", "knowledge", "lead", "level", "like", "looking", "make", "more", "most", "must",
      "need", "opportunity", "other", "over", "preferred", "qualifications", "related", "required",
      "requirements", "responsibilities", "role", "should", "skills", "strong", "such", "support",
      "team", "teams", "that", "their", "them", "then", "there", "these", "they", "this", "through",
      "using", "very", "what", "when", "where", "which", "while", "with", "within", "work", "working",
      "world", "would", "year", "years", "your",
    ])
    const freq = new Map<string, { label: string; count: number }>()
    for (const sk of activeRole?.skills || []) {
      const clean = sk.trim()
      if (!clean) continue
      freq.set(clean.toLowerCase(), { label: clean, count: 5 })
    }
    const jdTokens = jdRaw.match(/[A-Za-z][A-Za-z0-9+#.-]{2,}/g) || []
    for (const tok of jdTokens) {
      const clean = tok.replace(/^\.+|\.+$/g, "")
      const key = clean.toLowerCase()
      if (key.length < 3 || stopWords.has(key)) continue
      const existing = freq.get(key)
      if (existing) existing.count += 1
      else freq.set(key, { label: clean, count: 1 })
    }
    const topTerms = Array.from(freq.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 24)
    const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    const hasTerm = (term: string) => {
      if (!cvLower) return false
      const rx = new RegExp(`(^|[^a-z0-9+#])${escapeRegExp(term.toLowerCase())}([^a-z0-9+#]|$)`, "i")
      return rx.test(cvLower)
    }
    const matchedTerms = topTerms.filter((t) => hasTerm(t.label)).map((t) => t.label)
    const missingTerms = topTerms.filter((t) => !hasTerm(t.label)).map((t) => t.label)
    const jdCoverage = topTerms.length > 0 ? Math.round((matchedTerms.length / topTerms.length) * 100) : 0
    const sections = [
      { label: "Summary / Objective", present: /\b(summary|objective|profile|about me)\b/i.test(cvRaw) },
      { label: "Work Experience", present: /\b(experience|employment|career history|work history)\b/i.test(cvRaw) },
      { label: "Skills & Tech Stack", present: /\b(skills|technologies|technical stack|competencies)\b/i.test(cvRaw) },
      { label: "Education", present: /\b(education|university|college|b\.?tech|b\.?e\.?|m\.?tech|bachelor|master)\b/i.test(cvRaw) },
      { label: "Projects / Achievements", present: /\b(projects|achievements|impact|highlights|awards)\b/i.test(cvRaw) },
    ]
    const sectionsCovered = sections.filter((s) => s.present).length
    return {
      hasFullText: Boolean(selectedResumeText.trim()),
      matchedTerms,
      missingTerms,
      jdCoverage,
      sections,
      sectionsCovered,
    }
  }, [selectedResumeText, activeResume?.summary, candidateProfile.summary, activeRole])

  const roleSkills = activeRole?.skills ?? []
  const matchedRoleSkills = roleSkills.filter((skill) =>
    profileSkillSet.has(skill.trim().toLowerCase()),
  ).length
  const relevanceScore = fullMatchAnalysis.hasFullText ? fullMatchAnalysis.jdCoverage : activeResume?.atsScore ?? 0
  const evidenceScore =
    roleSkills.length === 0 ? 0 : Math.round((matchedRoleSkills / roleSkills.length) * 100)
  const readinessScore = Math.round((appliedSuggestions.length / 3) * 100)

  const handleSubmitApplication = async () => {
    if (!activeRole || submitting || !screening.complete) return
    setSubmitting(true)
    setSubmitError("")
    const result = await submitApplication({
      jobId: activeRole.id,
      jobTitle: activeRole.title,
      company: activeRole.company,
      location: activeRole.location,
      salary: activeRole.salary,
      resumeId: activeResume?.id,
      resumeUsed: activeResume?.title || "Primary Resume",
      coverNote,
      screeningAnswers: screening.answers,
    })
    setSubmitting(false)
    if (result) setSubmitted(true)
    else setSubmitError("Application could not be submitted. Please try again.")
  }

  return (
    <>
      <Header
        eyebrow="Application quality"
        title="Application Studio"
        text="Create a stronger job-specific application while keeping every change under your control."
        action={
          <Badge tone="purple">
            <Sparkles /> Private workspace
          </Badge>
        }
      />
      {submitError && <p role="alert" className="text-sm text-[var(--red)]">{submitError}</p>}
      <div className="studio-stepper">
        {["Choose role", "Review fit", "Tailor resume", "Application pack"].map(
          (item, index) => (
            <Button
              variant="ghost"
              className={step === index + 1 ? "active" : ""}
              key={item}
              onClick={() => setStep(index + 1)}
            >
              <span>{step > index + 1 ? <Check /> : index + 1}</span>
              {item}
            </Button>
          ),
        )}
      </div>
      <div className="application-studio-layout">
        <Card className="studio-main-card">
          {!activeRole ? (
            <div className="p-8 text-center space-y-2">
              <h2 className="text-base font-bold text-gray-900">No active jobs available</h2>
              <p className="text-xs text-gray-500">Check back shortly or browse open roles to start an application.</p>
            </div>
          ) : (
            <>
          <div className="selected-role-bar">
            <span className="company-logo">{activeRole.company.slice(0, 2).toUpperCase()}</span>
            <div>
              <span className="eyebrow">Step {step} of 4 · Target application</span>
              <h2>{activeRole.title}</h2>
              <p>{activeRole.company} · {activeRole.location}</p>
            </div>
            <Badge tone="green">{activeRole.match}% match</Badge>
          </div>

          {step === 1 && (
            <div className="space-y-3 mt-4">
              <h3 className="text-sm font-bold">Select a target role from live requisitions</h3>
              <div className="grid gap-2.5">
                {targetRoles.map((r, idx) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => setSelectedJobIdx(idx)}
                    className={`p-3 rounded-xl border text-left flex items-center justify-between transition ${
                      selectedJobIdx === idx
                        ? "border-blue-500 bg-blue-50/50"
                        : "border-gray-200 hover:border-gray-300"
                    }`}
                  >
                    <div>
                      <strong className="text-sm block">{r.title}</strong>
                      <small className="text-xs text-gray-500">{r.company} · {r.location} · {r.salary}</small>
                    </div>
                    <Badge tone={selectedJobIdx === idx ? "blue" : "neutral"}>
                      {selectedJobIdx === idx ? "Selected" : `${r.match}% match`}
                    </Badge>
                  </button>
                ))}
              </div>
              <div className="flex justify-end pt-2">
                <Button onClick={() => setStep(2)}>
                  Continue to Fit Review <ArrowRight size={15} />
                </Button>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4 mt-4">
              <div className="studio-score-grid">
                {(
                  [
                    ["Full CV vs JD coverage", relevanceScore, FileText],
                    ["Role skills matched", evidenceScore, BadgeCheck],
                    ["CV sections detected", Math.round((fullMatchAnalysis.sectionsCovered / fullMatchAnalysis.sections.length) * 100), Target],
                  ] as [string, number, typeof FileText][]
                ).map(([l, v, Icon]) => (
                  <div key={l}>
                    <Icon />
                    <span>
                      <small>{l}</small>
                      <strong>{v}%</strong>
                    </span>
                    <Progress
                      value={v}
                      tone={v > 75 ? "green" : "purple"}
                    />
                  </div>
                ))}
              </div>
              <div className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-4 space-y-3 text-xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <strong className="text-[var(--ink)]">
                    Full Résumé vs Job Description Analysis
                  </strong>
                  <Badge tone={fullMatchAnalysis.hasFullText ? "green" : "amber"}>
                    {resumeTextLoading
                      ? "Reading CV text..."
                      : fullMatchAnalysis.hasFullText
                        ? `Analyzed ${activeResume?.title || "selected CV"}`
                        : "Using summary fallback"}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <div className="font-semibold text-emerald-700 mb-1.5">
                      Matched JD terms ({fullMatchAnalysis.matchedTerms.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {fullMatchAnalysis.matchedTerms.length > 0 ? (
                        fullMatchAnalysis.matchedTerms.map((term) => (
                          <span
                            key={term}
                            className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800"
                          >
                            {term}
                          </span>
                        ))
                      ) : (
                        <span className="text-[var(--muted)]">No exact JD keyword matches detected yet.</span>
                      )}
                    </div>
                  </div>
                  <div>
                    <div className="font-semibold text-amber-700 mb-1.5">
                      Missing keywords ({fullMatchAnalysis.missingTerms.length})
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {fullMatchAnalysis.missingTerms.length > 0 ? (
                        fullMatchAnalysis.missingTerms.slice(0, 14).map((term) => (
                          <span
                            key={term}
                            className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800"
                          >
                            {term}
                          </span>
                        ))
                      ) : (
                        <span className="text-emerald-700">Great coverage across key JD terms.</span>
                      )}
                    </div>
                  </div>
                </div>
                <div>
                  <div className="font-semibold text-[var(--ink)] mb-1.5">
                    CV section coverage ({fullMatchAnalysis.sectionsCovered}/{fullMatchAnalysis.sections.length})
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {fullMatchAnalysis.sections.map((sec) => (
                      <Badge key={sec.label} tone={sec.present ? "green" : "neutral"}>
                        {sec.present ? "✓ " : "○ "}{sec.label}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>
              <div className="flex justify-between pt-2">
                <Button variant="secondary" onClick={() => setStep(1)}>Back</Button>
                <Button onClick={() => setStep(3)}>
                  Tailor Resume <ArrowRight size={15} />
                </Button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="studio-suggestions mt-4">
              <div className="card-head">
                <div>
                  <h2>Recommended improvements</h2>
                  <p>Review every suggestion before applying it to {activeRole.title}</p>
                </div>
                <Badge tone="purple">
                  {appliedSuggestions.length === 3 ? "All applied" : `${3 - appliedSuggestions.length} ready`}
                </Badge>
              </div>
              {[
                [
                  "Align headline with the role",
                  `Make sure your headline clearly reflects experience relevant to ${activeRole.title}.`,
                ],
                [
                  "Check required skills coverage",
                  `Confirm your profile and attached resume mention the key skills for ${activeRole.company}.`,
                ],
                [
                  "Review cover note & details",
                  "Double-check contact details, notice period, and expected compensation before submitting.",
                ],
              ].map((item, index) => {
                const isApplied = appliedSuggestions.includes(index)
                return (
                  <div className="studio-suggestion" key={item[0]}>
                    <span>{index + 1}</span>
                    <div>
                      <strong>{item[0]}</strong>
                      <p>{item[1]}</p>
                    </div>
                    <Badge tone={isApplied ? "green" : "blue"}>
                      {isApplied ? "Checked" : "Checklist"}
                    </Badge>
                    <Button
                      variant={isApplied ? "secondary" : "primary"}
                      onClick={() => toggleSuggestion(index)}
                      aria-label={`${isApplied ? "Uncheck" : "Mark checked"}: ${item[0]}`}
                    >
                      {isApplied ? <Check /> : <WandSparkles />}
                      {isApplied ? "Checked" : "Mark done"}
                    </Button>
                  </div>
                )
              })}
              <div className="flex justify-between pt-3">
                <Button variant="secondary" onClick={() => setStep(2)}>Back</Button>
                <Button onClick={() => setStep(4)}>
                  Review Application Pack <ArrowRight size={15} />
                </Button>
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4 mt-4">
              <label className="block text-xs font-semibold">
                Select Resume Version from Vault
                <Select
                  value={selectedResumeId}
                  onChange={(e) => setSelectedResumeId(e.target.value)}
                  className="mt-1"
                >
                  {resumeVersions.map((rv) => (
                    <option key={rv.id} value={rv.id}>
                      {rv.title} (ATS {rv.atsScore}%)
                    </option>
                  ))}
                </Select>
              </label>
              <label className="block text-xs font-semibold">
                Optional Cover Note to Hiring Team
                <textarea
                  className="textarea mt-1"
                  aria-label="Optional cover note to hiring team"
                  value={coverNote}
                  onChange={(e) => setCoverNote(e.target.value)}
                />
              </label>
              <ScreeningQuestions screening={screening} />
              <div className="flex justify-between pt-2">
                <Button variant="secondary" onClick={() => setStep(3)}>Back</Button>
                <Button disabled={submitting || !screening.complete} onClick={handleSubmitApplication}>
                  Submit Application <ArrowRight size={15} />
                </Button>
              </div>
            </div>
          )}
            </>
          )}
        </Card>
        <aside className="studio-side">
          <Card className="application-pack-card">
            <span className="demo-feature-icon">
              <FileCheck2 />
            </span>
            <h2>Your application pack</h2>
            <p>
              Everything the employer will receive, previewed before submission.
            </p>
            {[
              ["Resume version", activeResume?.title || "Primary CV"],
              ["Tailored improvements", `${appliedSuggestions.length} of 3 applied`],
              ["Career Passport", "Included"],
              ["Cover note", coverNote.trim() ? "Attached" : "Optional"],
            ].map((item) => (
              <div key={item[0]}>
                <CheckCircle2 />
                <span>
                  <strong>{item[0]}</strong>
                  <small>{item[1]}</small>
                </span>
              </div>
            ))}
            <Button variant="secondary" disabled={!activeRole} onClick={() => setPreview(true)}>
              Preview application
            </Button>
            <Button disabled={submitting || !screening.complete} onClick={handleSubmitApplication}>
              Submit when ready <ArrowRight />
            </Button>
          </Card>
          <Card className="studio-privacy-card">
            <ShieldCheck />
            <div>
              <strong>You control your data</strong>
              <p>Only the selected employer receives this pack.</p>
            </div>
          </Card>
        </aside>
      </div>
      <Modal
        open={preview}
        onClose={() => setPreview(false)}
        title="Application preview"
        footer={<Button onClick={() => setPreview(false)}>Done</Button>}
      >
        <div className="application-preview-document">
          <div>
            <span className="company-logo">{applicantInitials}</span>
            <span>
              <strong>{applicantName}</strong>
              <small>{applicantHeadline}</small>
            </span>
            <Badge tone="green">Career Passport verified</Badge>
          </div>
          <h3>Profile summary</h3>
          <p>
            {candidateProfile.summary?.trim() || "No profile summary added yet. Add one on your profile to strengthen your application."}
          </p>
          <h3>Target role &amp; listed skills</h3>
          <ul>
            <li>
              Target role: {activeRole ? `${activeRole.title} at ${activeRole.company}` : "No active role selected"}
            </li>
            <li>
              Your skills:{" "}
              {candidateProfile.skills?.length
                ? candidateProfile.skills.slice(0, 10).join(", ")
                : "No skills added yet"}
            </li>
            <li>Location / Notice: {candidateProfile.city || "Not set"} · {candidateProfile.noticePeriod || "Not set"}</li>
          </ul>
        </div>
      </Modal>
      <Modal
        open={submitted}
        onClose={() => setSubmitted(false)}
        title="Application ready"
      >
        <div className="onboarding-complete studio-complete">
          <span>
            <Check />
          </span>
          <h3>Application submitted</h3>
          <p>Your application has been sent to the hiring team. Track updates in My Applications.</p>
        </div>
      </Modal>
    </>
  )
}

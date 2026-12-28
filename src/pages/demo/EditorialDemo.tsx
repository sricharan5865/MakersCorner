import { useMemo, useState } from "react"
import { Link } from "react-router"
import { ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, Search } from "lucide-react"
import { readDemoSavedIds, SAMPLE_ROLES, writeDemoSavedIds } from "./sampleRoles"

const SPOTLIGHT_ROLES = [SAMPLE_ROLES[4], SAMPLE_ROLES[1], SAMPLE_ROLES[2]]
const DEPARTMENTS = ["All", "Engineering", "GIS & Spatial", "Data & AI", "Product"] as const

export default function EditorialDemo() {
  const [spotlightIndex, setSpotlightIndex] = useState(0)
  const [dept, setDept] = useState<(typeof DEPARTMENTS)[number]>("All")
  const [query, setQuery] = useState("")
  const [savedIds, setSavedIds] = useState<string[]>(() => readDemoSavedIds())

  const active = SPOTLIGHT_ROLES[spotlightIndex]

  const toggleSave = (id: string) => {
    setSavedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      writeDemoSavedIds(next)
      return next
    })
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return SAMPLE_ROLES.filter((r) => {
      if (dept !== "All" && r.department !== dept) return false
      if (!q) return true
      return (
        r.title.toLowerCase().includes(q) ||
        r.company.toLowerCase().includes(q) ||
        r.skills.some((s) => s.toLowerCase().includes(q))
      )
    })
  }, [dept, query])

  return (
    <div className="min-h-screen bg-[#faf9f6] text-[#17211d]">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-7">
            <Link to="/demo" className="flex items-center gap-2 font-extrabold tracking-tight text-[#08154e]">
              <img src={`${import.meta.env.BASE_URL}makerscorner-logo.png`} alt="MakersCorner" className="h-7 w-7 rounded-md object-contain" />
              <span>MakersCorner</span>
            </Link>
            <nav className="hidden items-center gap-5 text-sm font-medium text-slate-600 md:flex" aria-label="Editorial demo navigation">
              <Link to="/demo" className="hover:text-slate-900">Browse jobs (/demo)</Link>
              <Link to="/demo3" className="hover:text-slate-900">Desk (/demo3)</Link>
              <span className="inline-flex items-center gap-1.5 text-slate-700">
                <Bookmark className="h-3.5 w-3.5" /> Saved ({savedIds.length})
              </span>
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <Link to="/?login=1" className="hidden font-semibold text-slate-700 hover:text-slate-900 sm:inline">Sign in</Link>
            <Link to="/" className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f3d32] px-3.5 py-2 font-semibold text-white hover:bg-[#145243]">
              Live app <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      <section className="grid min-h-[380px] grid-cols-1 lg:grid-cols-2">
        <div className="flex items-center justify-center bg-gradient-to-br from-[#e7e5df] to-[#d6d3cb] p-10">
          <div className="w-full max-w-md rounded-2xl border border-black/10 bg-white/90 p-6 shadow-sm">
            <div
              className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl text-sm font-extrabold text-white"
              style={{ backgroundColor: active.accent }}
            >
              {active.initials}
            </div>
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">{active.department}</div>
            <div className="mt-1 text-lg font-bold text-slate-900">{active.company}</div>
            <p className="mt-2 text-xs text-slate-600">{active.location} · {active.workMode} · {active.experience}</p>
            <div className="mt-4 flex flex-wrap gap-1.5">
              {active.skills.map((skill) => (
                <span key={skill} className="rounded-md bg-slate-100 px-2 py-1 text-[11px] font-medium text-slate-700">
                  {skill}
                </span>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-between bg-[#0f3d32] px-8 py-10 text-white lg:px-14">
          <div className="flex items-center justify-between text-xs font-semibold uppercase tracking-[0.14em] text-amber-300">
            <span>Role spotlight</span>
            <div className="flex items-center gap-3 text-white/90">
              <span>0{spotlightIndex + 1} / 0{SPOTLIGHT_ROLES.length}</span>
              <button
                type="button"
                aria-label="Previous spotlight role"
                onClick={() => setSpotlightIndex((i) => (i - 1 + SPOTLIGHT_ROLES.length) % SPOTLIGHT_ROLES.length)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/30 hover:bg-white/10"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Next spotlight role"
                onClick={() => setSpotlightIndex((i) => (i + 1) % SPOTLIGHT_ROLES.length)}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-white/30 hover:bg-white/10"
              >
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="my-8 space-y-4">
            <h1 className="font-serif text-4xl font-semibold leading-tight text-white sm:text-5xl">
              {active.title}
            </h1>
            <p className="text-sm font-medium text-white/80">
              {active.company} · {active.location} · {active.workMode}
            </p>
            <p className="max-w-lg text-sm leading-relaxed text-white/85">
              {active.summary}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => toggleSave(active.id)}
              className="inline-flex items-center gap-2 rounded-lg bg-[#e9c46a] px-4 py-2.5 text-sm font-bold text-[#0f3d32] hover:bg-[#f0d080]"
            >
              {savedIds.includes(active.id) ? "Saved role" : "Explore role"} <ArrowRight className="h-4 w-4" />
            </button>
            <span className="text-sm text-white/85">{active.salary} per year</span>
          </div>
        </div>
      </section>

      <main className="mx-auto max-w-6xl px-5 py-10">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-baseline gap-3">
            <h2 className="font-serif text-3xl font-semibold text-slate-900">Open roles</h2>
            <span className="text-xs text-slate-500">{filtered.length} sample jobs (dev preview)</span>
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
            <Search className="h-4 w-4 text-slate-400" />
            <input
              type="text"
              maxLength={120}
              aria-label="Search editorial roles"
              placeholder="Job title, company or skill"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-56 bg-transparent text-sm outline-none"
            />
          </div>
        </div>

        <div className="mb-6 flex flex-wrap gap-5 border-b border-slate-200 text-sm">
          {DEPARTMENTS.map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDept(d)}
              className={`border-b-2 pb-2.5 font-medium transition-colors ${
                dept === d ? "border-[#0f3d32] text-[#0f3d32]" : "border-transparent text-slate-500 hover:text-slate-900"
              }`}
            >
              {d}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {filtered.map((role) => {
            const saved = savedIds.includes(role.id)
            return (
              <div key={role.id} className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5">
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[11px] font-extrabold text-white"
                        style={{ backgroundColor: role.accent }}
                      >
                        {role.initials}
                      </div>
                      <span className="text-xs font-semibold text-slate-700">{role.company}</span>
                    </div>
                    <button
                      type="button"
                      aria-label={saved ? `Unsave ${role.title}` : `Save ${role.title}`}
                      onClick={() => toggleSave(role.id)}
                      className={saved ? "text-[#0f3d32]" : "text-slate-400 hover:text-slate-700"}
                    >
                      <Bookmark className="h-4 w-4" fill={saved ? "currentColor" : "none"} />
                    </button>
                  </div>
                  <h3 className="text-base font-bold text-slate-900">{role.title}</h3>
                  <p className="text-xs text-slate-500">{role.location} · {role.workMode} · {role.experience}</p>
                </div>
                <div className="mt-5 flex items-center justify-between border-t border-slate-100 pt-3 text-xs font-bold text-slate-800">
                  <span>{role.salary}</span>
                  <ArrowUpRight className="h-4 w-4 text-slate-400" />
                </div>
              </div>
            )
          })}
        </div>
      </main>
    </div>
  )
}

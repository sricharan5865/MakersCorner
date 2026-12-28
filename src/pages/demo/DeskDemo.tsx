import { useMemo, useState } from "react"
import { Link } from "react-router"
import { ArrowLeft, ArrowRight, Bookmark, MapPin, Search } from "lucide-react"
import { readDemoSavedIds, SAMPLE_ROLES, writeDemoSavedIds } from "./sampleRoles"

export default function DeskDemo() {
  const [query, setQuery] = useState("")
  const [location, setLocation] = useState("All locations")
  const [workMode, setWorkMode] = useState("All work modes")
  const [selectedId, setSelectedId] = useState<string>(SAMPLE_ROLES[0].id)
  const [tab, setTab] = useState<"overview" | "skills">("overview")
  const [savedIds, setSavedIds] = useState<string[]>(() => readDemoSavedIds())
  const [checkedSkills, setCheckedSkills] = useState<Record<string, boolean>>({})

  const locations = useMemo(
    () => ["All locations", ...Array.from(new Set(SAMPLE_ROLES.map((r) => r.location)))],
    [],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return SAMPLE_ROLES.filter((r) => {
      if (location !== "All locations" && r.location !== location) return false
      if (workMode !== "All work modes" && r.workMode !== workMode) return false
      if (!q) return true
      return (
        r.title.toLowerCase().includes(q) ||
        r.company.toLowerCase().includes(q) ||
        r.skills.some((s) => s.toLowerCase().includes(q))
      )
    })
  }, [query, location, workMode])

  const activeIndex = Math.max(0, filtered.findIndex((r) => r.id === selectedId))
  const active = filtered[activeIndex] ?? filtered[0] ?? SAMPLE_ROLES[0]

  const toggleSave = (id: string) => {
    setSavedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
      writeDemoSavedIds(next)
      return next
    })
  }

  return (
    <div className="min-h-screen bg-[#f4f6fb] text-[#0f172a]">
      <header className="bg-[#08154e] text-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-7">
            <Link to="/demo" className="flex items-center gap-2 font-extrabold tracking-tight text-white">
              <img src={`${import.meta.env.BASE_URL}makerscorner-logo.png`} alt="MakersCorner" className="h-7 w-7 rounded-md bg-white object-contain p-0.5" />
              <span>MakersCorner</span>
            </Link>
            <nav className="hidden items-center gap-5 text-sm font-medium text-white/80 md:flex" aria-label="Desk demo navigation">
              <Link to="/demo" className="hover:text-white">Home (/demo)</Link>
              <Link to="/demo2" className="hover:text-white">Editorial (/demo2)</Link>
              <span className="inline-flex items-center gap-1.5 text-white">
                <Bookmark className="h-3.5 w-3.5" /> Saved jobs ({savedIds.length})
              </span>
            </nav>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <Link to="/?login=1" className="hidden font-semibold text-white/85 hover:text-white sm:inline">Sign in</Link>
            <Link to="/" className="rounded-lg bg-white px-3.5 py-2 font-semibold text-[#08154e] hover:bg-slate-100">
              Live app
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 py-6 space-y-4">
        <div className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-2 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2 px-2">
            <Search className="h-4 w-4 text-slate-400" />
            <input
              type="text"
              maxLength={120}
              aria-label="Job title, skill or company"
              placeholder="Job title, skill or company"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="w-full bg-transparent py-2 text-sm outline-none"
            />
          </div>
          <div className="flex items-center gap-2 border-t border-slate-200 px-2 pt-2 sm:border-l sm:border-t-0 sm:pt-0">
            <MapPin className="h-4 w-4 text-slate-400" />
            <select
              aria-label="Filter by location"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="bg-transparent py-2 text-sm text-slate-700 outline-none"
            >
              {locations.map((loc) => (
                <option key={loc} value={loc}>{loc}</option>
              ))}
            </select>
          </div>
          <select
            aria-label="Filter by work mode"
            value={workMode}
            onChange={(e) => setWorkMode(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700"
          >
            <option value="All work modes">All work modes</option>
            <option value="On-site">On-site</option>
            <option value="Hybrid">Hybrid</option>
            <option value="Remote">Remote</option>
          </select>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[340px_1fr]">
          <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3 text-xs">
              <strong className="text-slate-900">Job matches</strong>
              <span className="text-slate-500">{filtered.length} sample jobs</span>
            </div>
            <div className="divide-y divide-slate-100">
              {filtered.map((role) => {
                const isSelected = role.id === active.id
                const saved = savedIds.includes(role.id)
                return (
                  <button
                    key={role.id}
                    type="button"
                    onClick={() => { setSelectedId(role.id); setTab("overview") }}
                    className={`w-full px-4 py-3.5 text-left transition-colors ${
                      isSelected ? "border-l-4 border-[#2544d8] bg-blue-50/70" : "border-l-4 border-transparent hover:bg-slate-50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-slate-900">{role.title}</div>
                        <div className="truncate text-xs text-slate-600">{role.company}</div>
                        <div className="mt-1 text-[11px] text-slate-500">{role.location} · {role.workMode} · {role.experience}</div>
                      </div>
                      <Bookmark className={`h-4 w-4 shrink-0 ${saved ? "text-[#2544d8]" : "text-slate-300"}`} fill={saved ? "currentColor" : "none"} />
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs">
                      <strong className="text-slate-900">{role.salary}</strong>
                      <span className="text-[11px] text-slate-400">{role.posted}</span>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between gap-4 bg-gradient-to-r from-[#08154e] to-[#2544d8] px-6 py-5 text-white">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-xs font-extrabold">
                  {active.initials}
                </div>
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold">{active.company}</div>
                  <div className="text-xs text-white/75">{active.department}</div>
                </div>
              </div>
              <div className="flex items-center gap-2 text-xs">
                <span>{filtered.length ? `${activeIndex + 1} / ${filtered.length}` : "0 / 0"}</span>
                <button
                  type="button"
                  aria-label="Previous job"
                  disabled={activeIndex <= 0}
                  onClick={() => setSelectedId(filtered[activeIndex - 1].id)}
                  className="flex h-7 w-7 items-center justify-center rounded-md border border-white/25 disabled:opacity-40"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Next job"
                  disabled={activeIndex >= filtered.length - 1}
                  onClick={() => setSelectedId(filtered[activeIndex + 1].id)}
                  className="flex h-7 w-7 items-center justify-center rounded-md border border-white/25 disabled:opacity-40"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h1 className="text-2xl font-extrabold text-slate-900">{active.title}</h1>
                  <p className="mt-1 text-xs text-slate-500">{active.location} · {active.workMode} · Posted {active.posted}</p>
                </div>
                <button
                  type="button"
                  onClick={() => toggleSave(active.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold ${
                    savedIds.includes(active.id) ? "border-[#2544d8] bg-blue-50 text-[#2544d8]" : "border-slate-200 text-slate-700"
                  }`}
                >
                  <Bookmark className="h-3.5 w-3.5" fill={savedIds.includes(active.id) ? "currentColor" : "none"} />
                  {savedIds.includes(active.id) ? "Saved" : "Save"}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs sm:grid-cols-3">
                <div><div className="text-slate-500">Annual salary</div><strong className="mt-0.5 block text-sm text-slate-900">{active.salary}</strong></div>
                <div><div className="text-slate-500">Experience</div><strong className="mt-0.5 block text-sm text-slate-900">{active.experience}</strong></div>
                <div><div className="text-slate-500">Work mode</div><strong className="mt-0.5 block text-sm text-slate-900">{active.workMode}</strong></div>
              </div>

              <div className="flex gap-5 border-b border-slate-200 text-xs font-semibold" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "overview"}
                  onClick={() => setTab("overview")}
                  className={`border-b-2 pb-2.5 ${tab === "overview" ? "border-[#2544d8] text-[#2544d8]" : "border-transparent text-slate-500"}`}
                >
                  Overview
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === "skills"}
                  onClick={() => setTab("skills")}
                  className={`border-b-2 pb-2.5 ${tab === "skills" ? "border-[#2544d8] text-[#2544d8]" : "border-transparent text-slate-500"}`}
                >
                  Check my skills
                </button>
              </div>

              {tab === "overview" ? (
                <div className="space-y-4 text-sm text-slate-700">
                  <div>
                    <h2 className="font-bold text-slate-900">What you&apos;ll work on</h2>
                    <p className="mt-1.5 leading-relaxed">{active.summary}</p>
                  </div>
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">Skills for this role</h3>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {active.skills.map((skill) => (
                        <span key={skill} className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700">
                          {skill}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5 text-xs">
                  <p className="text-slate-600">Check off the skills you have for this sample role:</p>
                  {active.skills.map((skill) => {
                    const key = `${active.id}:${skill}`
                    return (
                      <label key={key} className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-200 p-3 hover:bg-slate-50">
                        <input
                          type="checkbox"
                          checked={Boolean(checkedSkills[key])}
                          onChange={(e) => setCheckedSkills((prev) => ({ ...prev, [key]: e.target.checked }))}
                        />
                        <span className="font-medium text-slate-800">{skill}</span>
                      </label>
                    )
                  })}
                </div>
              )}

              <div className="flex items-center justify-between border-t border-slate-100 pt-4 text-xs text-slate-500">
                <span>This is a dev-only sample preview.</span>
                <Link to="/" className="inline-flex items-center gap-1 font-semibold text-[#2544d8] hover:underline">
                  Browse live jobs <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}

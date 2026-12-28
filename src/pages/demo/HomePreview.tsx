import { useEffect, useRef, useState, type ReactNode } from "react"
import { Link } from "react-router"
import {
  ArrowUpRight,
  Bookmark,
  BriefcaseBusiness,
  ChevronDown,
  MapPin,
  Menu,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { CompanyMark, JobDetail, useBookmarks } from "./demoJobs"
import { SAMPLE_ROLES, type SampleRole } from "./sampleRoles"
import metro from "./metro.svg"
import s from "./HomePreview.module.css"

const locations = [...new Set(SAMPLE_ROLES.map((r) => r.location))]
const departments = [...new Set(SAMPLE_ROLES.map((r) => r.department))]
const suggestions = ["React", "Java", "Python", "GIS", "Remote"]
const sections = ["Find jobs", "Companies", "Saved jobs"] as const
type Section = typeof sections[number]

function Choice({
  label,
  values,
  value,
  change,
  children,
}: {
  label: string
  values: string[]
  value: string
  change: (v: string) => void
  children?: ReactNode
}) {
  return (
    <label className={s.choice}>
      {children}
      <select
        aria-label={label}
        value={value}
        onChange={(event) => change(event.target.value)}
      >
        {values.map((option) => (
          <option key={option}>{option}</option>
        ))}
      </select>
      <ChevronDown size={15} aria-hidden="true" />
    </label>
  )
}

export default function HomePreview() {
  const [section, setSection] = useState<Section>("Find jobs")
  const [menu, setMenu] = useState(false)
  const [term, setTerm] = useState("")
  const [place, setPlace] = useState("All locations")
  const [sort, setSort] = useState("Newest first")
  const [category, setCategory] = useState("All categories")
  const [mode, setMode] = useState("All work modes")
  const [filters, setFilters] = useState(false)
  const [detail, setDetail] = useState<SampleRole | null>(null)
  const { saved, toggle } = useBookmarks()
  const results = useRef<HTMLElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const header = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!menu) return
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenu(false)
        opener.current?.focus()
      }
    }
    const outside = (e: Event) => {
      if (!header.current?.contains(e.target as Node)) setMenu(false)
    }
    document.addEventListener("keydown", key)
    document.addEventListener("pointerdown", outside)
    return () => {
      document.removeEventListener("keydown", key)
      document.removeEventListener("pointerdown", outside)
    }
  }, [menu])

  const searching = Boolean(
    term.trim() ||
      place !== "All locations" ||
      category !== "All categories" ||
      mode !== "All work modes",
  )
  const matches = SAMPLE_ROLES.filter((job) => {
    if (section === "Saved jobs" && !saved.includes(job.id)) return false
    if (
      place !== "All locations" &&
      job.location !== place &&
      !(place === "Remote" && job.workMode === "Remote")
    )
      return false
    if (mode !== "All work modes" && mode !== job.workMode) return false
    if (category !== "All categories" && category !== job.department)
      return false
    const haystack = [
      job.title,
      job.company,
      job.workMode,
      job.location,
      ...job.skills,
    ]
      .join(" ")
      .toLowerCase()
    return term
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .every((word) => haystack.includes(word))
  })
  if (sort === "Highest salary")
    matches.sort((a, b) => b.salaryMin - a.salaryMin)

  function clear() {
    setTerm("")
    setCategory("All categories")
    setMode("All work modes")
    setPlace("All locations")
  }
  function reveal() {
    requestAnimationFrame(() => {
      results.current?.scrollIntoView({ block: "start" })
      results.current?.focus({ preventScroll: true })
    })
  }
  function browse(next: Section, query = "") {
    clear()
    setSection(next)
    setFilters(false)
    setMenu(false)
    setTerm(query)
    if (next === "Find jobs" && !query) window.scrollTo(0, 0)
    else reveal()
  }

  return (
    <div className={s.page}>
      <header className={s.header} ref={header}>
        <div className={s.wrap}>
          <button
            type="button"
            aria-label="MakersCorner home"
            className={s.wordmark}
            onClick={() => browse("Find jobs")}
          >
            <img
              src={import.meta.env.BASE_URL + "makerscorner-logo.png"}
              width={34}
              height={34}
              alt=""
            />
            <span>
              Makers<span>Corner</span>
            </span>
          </button>
          <nav id="preview-nav" aria-label="Job navigation" data-open={menu}>
            {sections.map((name) => (
              <button
                type="button"
                key={name}
                aria-pressed={section === name}
                onClick={() => browse(name)}
              >
                {name}
                {name === "Saved jobs" && saved.length > 0 && (
                  <small>{saved.length}</small>
                )}
              </button>
            ))}
            <Link to="/employer/register">
              For employers <ArrowUpRight size={15} />
            </Link>
            <Link className={s.smallRegister} to="/candidate/register">
              Register
            </Link>
          </nav>
          <div className={s.account}>
            <Link to="/employer/register">
              For employers <ArrowUpRight size={15} />
            </Link>
            <Link to="/?login=1">Sign in</Link>
            <Link className={s.register} to="/candidate/register">
              Register
            </Link>
            <button
              ref={opener}
              type="button"
              aria-label="Navigation menu"
              aria-controls="preview-nav"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              {menu ? <X size={21} /> : <Menu size={21} />}
            </button>
          </div>
        </div>
      </header>
      <main>
        <section className={s.hero}>
          <div className={s.wrap}>
            <div className={s.scene} aria-hidden="true">
              <img src={metro} width="696" height="386" alt="" />
            </div>
            <h1>
              Find your next <br />
              tech job <em>in India.</em>
            </h1>
            <form
              role="search"
              className={s.search}
              onSubmit={(event) => {
                event.preventDefault()
                setSection("Find jobs")
                reveal()
              }}
            >
              <label>
                <Search size={21} aria-hidden="true" />
                <input
                  type="search"
                  maxLength={120}
                  placeholder="Job title, skill or company"
                  aria-label="Job title, skill or company"
                  value={term}
                  onChange={(event) => setTerm(event.target.value)}
                />
              </label>
              <Choice
                label="Location"
                value={place}
                values={["All locations", ...locations]}
                change={setPlace}
              >
                <MapPin size={19} aria-hidden="true" />
              </Choice>
              <button type="submit">Search jobs</button>
            </form>
            <div className={s.suggestions}>
              Try{" "}
              {suggestions.map((q) => (
                <button
                  type="button"
                  key={q}
                  onClick={() => browse("Find jobs", q)}
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        </section>
        <section
          className={s.results + " " + s.wrap}
          ref={results}
          tabIndex={-1}
          aria-label="Search results"
        >
          <div className={s.toolbar}>
            <div className={s.count}>
              <h2>
                {section !== "Find jobs"
                  ? section
                  : searching
                    ? "Search results"
                    : "Latest jobs"}
              </h2>
              <span aria-live="polite">
                {matches.length} sample {matches.length === 1 ? "job" : "jobs"}
              </span>
            </div>
            <div className={s.controls}>
              <button
                type="button"
                aria-expanded={filters}
                onClick={() => setFilters(!filters)}
              >
                <SlidersHorizontal size={16} /> Filters
              </button>
              <Choice
                label="Sort jobs"
                value={sort}
                values={["Newest first", "Highest salary"]}
                change={setSort}
              />
            </div>
          </div>
          {(filters || (searching && matches.length > 0)) && (
            <div className={s.filters}>
              {filters && (
                <>
                  <Choice
                    label="Category"
                    value={category}
                    values={["All categories", ...departments]}
                    change={setCategory}
                  />
                  <Choice
                    label="Work mode"
                    value={mode}
                    values={["All work modes", "Hybrid", "On-site", "Remote"]}
                    change={setMode}
                  />
                </>
              )}
              {searching && matches.length > 0 && (
                <button type="button" onClick={clear}>
                  <X size={15} /> Clear search
                </button>
              )}
            </div>
          )}
          {!matches.length && (
            <div className={s.empty}>
              {section === "Saved jobs" && !saved.length ? (
                <>
                  <h3>No saved jobs yet</h3>
                  <button type="button" onClick={() => browse("Find jobs")}>
                    Browse all jobs
                  </button>
                </>
              ) : (
                <>
                  <h3>No jobs match this search</h3>
                  <button type="button" onClick={clear}>
                    Clear search
                  </button>
                </>
              )}
            </div>
          )}
          {matches.map((role) =>
            section === "Companies" ? (
              <button
                type="button"
                key={role.id}
                className={s.companyRow}
                onClick={() => browse("Find jobs", role.company)}
              >
                <CompanyMark role={role} />
                <strong>{role.company}</strong>
                <span>1 open job</span>
                <ArrowUpRight size={18} />
              </button>
            ) : (
              <article key={role.id} className={s.row}>
                <CompanyMark role={role} />
                <div className={s.role}>
                  <h3>
                    <button
                      type="button"
                      aria-label={"View " + role.title}
                      onClick={() => setDetail(role)}
                    >
                      {role.title}
                    </button>
                  </h3>
                  <p>{role.company}</p>
                </div>
                <div className={s.place}>
                  <MapPin size={16} />
                  <span>{role.location}</span>
                  {role.location !== role.workMode && (
                    <small>{role.workMode}</small>
                  )}
                </div>
                <div className={s.exp}>
                  <BriefcaseBusiness size={16} />
                  {role.experience}
                </div>
                <div className={s.salary}>
                  <strong>{role.salary}</strong>
                  <small>{role.posted}</small>
                </div>
                <button
                  type="button"
                  className={s.bookmark}
                  aria-label={"Save " + role.title}
                  aria-pressed={saved.includes(role.id)}
                  onClick={() => toggle(role.id)}
                >
                  <Bookmark
                    size={19}
                    fill={saved.includes(role.id) ? "currentColor" : "none"}
                  />
                </button>
              </article>
            ),
          )}
        </section>
      </main>
      <footer className={s.wrap}>
        <span>MakersCorner</span>
        <Link to="/demo?view=brand">Original demo</Link>
        <Link to="/demo2">Editorial</Link>
        <Link to="/demo3">Job desk</Link>
        <Link to="/">
          Live app <ArrowUpRight size={14} />
        </Link>
      </footer>
      {detail && (
        <JobDetail
          role={detail}
          toggle={toggle}
          saved={saved.includes(detail.id)}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  )
}

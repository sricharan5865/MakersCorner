import { useState } from "react"
import { Link, useSearchParams } from "react-router"
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  Check,
  Clock,
  MapPin,
  Palette,
  Search,
} from "lucide-react"
import HomePreview from "./demo/HomePreview"
import {
  CompanyMark,
  JobDetail,
  PreviewDialog,
  useBookmarks,
} from "./demo/demoJobs"
import { SAMPLE_ROLES, type SampleRole } from "./demo/sampleRoles"
import s from "./demo/BrandPreview.module.css"

const examples = [
  {
    short: "Senior Frontend",
    role: SAMPLE_ROLES[1],
    score: 92,
    person: "Ananya Iyer · Staff UI Engineer · 6 yrs",
    evidence:
      "Built multi-layer spatial dashboards and design systems in React 19 and TypeScript.",
    verified: ["React", "TypeScript", "Tailwind CSS"],
    check: "Mapbox GL",
  },
  {
    short: "Lead GIS",
    role: SAMPLE_ROLES[3],
    score: 88,
    person: "Arjun Rao · GIS Analyst · 7 yrs",
    evidence:
      "Used QGIS, PostGIS and Python to map land use from satellite imagery across three districts.",
    verified: ["QGIS", "PostGIS", "Python"],
    check: "Vector tiles",
  },
  {
    short: "Java Spring",
    role: SAMPLE_ROLES[0],
    score: 85,
    person: "Meera Shah · Backend Engineer · 4 yrs",
    evidence:
      "Built a Spring Boot service that reconciles payments and tracks unmatched transactions in PostgreSQL.",
    verified: ["Java", "Spring Boot", "PostgreSQL"],
    check: "Kafka",
  },
]
const categories = [
  "All",
  "Engineering",
  "GIS & Spatial",
  "Data & AI",
  "Product",
]
const palettes = {
  "Logo palette": ["#08154e", "#2544d8", "#eef2ff", "#c8d3f5"],
  "Current sky blue": ["#0f2641", "#0369a1", "#e0f2fe", "#b9ddf5"],
} as const

export function BrandDemoPage() {
  const [params] = useSearchParams()
  return params.get("view") === "brand" ? <BrandPreview /> : <HomePreview />
}

function BrandPreview() {
  const [theme, setTheme] = useState<keyof typeof palettes>("Logo palette")
  const [drawer, setDrawer] = useState(false)
  const [selection, setSelection] = useState(examples[0])
  const [category, setCategory] = useState("All")
  const [query, setQuery] = useState("")
  const [location, setLocation] = useState("All locations")
  const [detail, setDetail] = useState<SampleRole | null>(null)
  const { saved, toggle } = useBookmarks()
  const [ink, primary, soft, edge] = palettes[theme]
  const { role, score, person, evidence, verified, check } = selection
  const visible = SAMPLE_ROLES.filter(
    (item) =>
      (category === "All" || item.department === category) &&
      (location === "All locations" ||
        item.location === location ||
        (location === "Remote" && item.workMode === "Remote")) &&
      [item.title, item.company, item.workMode, ...item.skills]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase().trim()),
  )
  const showRoles = () =>
    document.getElementById("sample-roles")?.scrollIntoView()
  const logo = (
    <Link to="/demo?view=brand" className={s.logo}>
      <img
        src={import.meta.env.BASE_URL + "makerscorner-logo.png"}
        width={32}
        height={32}
        alt=""
      />
      <span>
        Makers<span>Corner</span>
      </span>
    </Link>
  )
  return (
    <div
      className={s.brand}
      style={
        {
          "--ink": ink,
          "--accent": primary,
          "--tint": soft,
          "--edge": edge,
        } as React.CSSProperties
      }
    >
      <header>
        <div className={s.wrap}>
          {logo}
          <nav aria-label="Brand preview">
            <a href="#sample-roles">Open roles</a>
            <a href="#matching">How matching works</a>
            <a href="#teams">Hiring teams</a>
            <Link to="/employer/register">For employers</Link>
          </nav>
          <Link className={s.sign} to="/?login=1">
            Sign in
          </Link>
          <a href="#sample-roles" className={s.primary}>
            Explore roles
          </a>
        </div>
      </header>
      <main>
        <section className={s.hero}>
          <div className={s.wrap}>
            <div className={s.intro}>
              <span className={s.flag}>
                Brand direction preview · static mockup data
              </span>
              <h1>
                Match engineering and specialist talent with clear evidence.
              </h1>
              <p>
                MakersCorner pairs structured resume parsing with explainable
                skill scoring, so candidates find fitting roles and hiring teams
                move faster with fewer blind screens.
              </p>
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  showRoles()
                }}
              >
                <label>
                  <Search size={16} />
                  <input
                    type="search"
                    aria-label="Role, skill, or company"
                    placeholder="Role, skill, or company"
                    value={query}
                    maxLength={120}
                    onChange={(event) => setQuery(event.target.value)}
                  />
                </label>
                <label>
                  <MapPin size={16} />
                  <select
                    aria-label="Location"
                    value={location}
                    onChange={(event) => setLocation(event.target.value)}
                  >
                    {[
                      "All locations",
                      ...new Set(SAMPLE_ROLES.map((item) => item.location)),
                    ].map((value) => (
                      <option key={value}>{value}</option>
                    ))}
                  </select>
                </label>
                <button type="submit" className={s.primary}>
                  Search
                </button>
              </form>
              <div className={s.quick}>
                Common searches
                {["React", "GIS", "Java", "Python", "Remote"].map((item) => (
                  <button
                    type="button"
                    key={item}
                    onClick={() => {
                      setQuery(item)
                      setLocation("All locations")
                      setCategory("All")
                      showRoles()
                    }}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <div className={s.stats}>
                <span>
                  <strong>881</strong>Indexed profiles
                </span>
                <span>
                  <strong>3 modes</strong>ATS scoring engine
                </span>
                <span>
                  <strong>100%</strong>Consent-gated contact
                </span>
              </div>
            </div>
            <div className={s.match}>
              <div className={s.matchTop}>
                <span>{role.initials.toUpperCase()}</span>
                <div>
                  <strong>Match evidence preview</strong>
                  <p>
                    {role.company} · {role.location}
                  </p>
                </div>
                <b>{score}% match</b>
              </div>
              <div className={s.tabs}>
                {examples.map((example) => (
                  <button
                    type="button"
                    key={example.short}
                    aria-pressed={selection === example}
                    onClick={() => setSelection(example)}
                  >
                    {example.short}
                  </button>
                ))}
              </div>
              <div className={s.profile} aria-live="polite">
                <div className={s.between}>
                  <h2>{role.title}</h2>
                  <span>{role.salary}</span>
                </div>
                <p>Top profile: {person}</p>
                <p>{evidence}</p>
                <div className={s.between}>
                  <span>Required skill alignment</span>
                  <span>{verified.length} of 4 matched</span>
                </div>
                <div className={s.meter}>
                  <span style={{ width: score + "%" }} />
                </div>
                <div className={s.evidence}>
                  <div>
                    Verified on resume
                    <div>
                      {verified.map((v) => (
                        <span key={v}>
                          <Check size={13} />
                          {v}
                        </span>
                      ))}
                    </div>
                  </div>
                  <div>
                    To verify in interview
                    <div>
                      <span>{check}</span>
                    </div>
                  </div>
                </div>
                <div className={s.between}>
                  <span>
                    <Clock size={14} />
                    Updated {role.posted}
                  </span>
                  <button type="button" onClick={() => setDetail(role)}>
                    View matching role <ArrowRight size={15} />
                  </button>
                </div>
              </div>
            </div>
          </div>
        </section>
        <section className={s.roles} id="sample-roles">
          <div className={s.wrap}>
            <div className={s.between}>
              <div>
                <h2>Sample open roles</h2>
                <p>Explore example jobs, salaries and skills.</p>
              </div>
              <div className={s.quick}>
                {categories.map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={category === item}
                    onClick={() => setCategory(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
            {(query || location !== "All locations") && (
              <button
                type="button"
                className={s.reset}
                onClick={() => {
                  setLocation("All locations")
                  setQuery("")
                  setCategory("All")
                }}
              >
                Clear search
              </button>
            )}
            <div className={s.cards}>
              {visible.map((item) => (
                <article key={item.id}>
                  <div className={s.between}>
                    <CompanyMark role={item} />
                    <span>{item.company}</span>
                    <button
                      type="button"
                      aria-label={"Save " + item.title}
                      aria-pressed={saved.includes(item.id)}
                      onClick={() => toggle(item.id)}
                    >
                      <Bookmark
                        size={18}
                        fill={saved.includes(item.id) ? "currentColor" : "none"}
                      />
                    </button>
                  </div>
                  <h3>
                    <button type="button" onClick={() => setDetail(item)}>
                      {item.title}
                    </button>
                  </h3>
                  <p>
                    {item.location} · {item.experience}
                  </p>
                  <strong>{item.salary} per year</strong>
                </article>
              ))}
            </div>
            {!visible.length && <p>No jobs match this search.</p>}
          </div>
        </section>
        <section id="matching" className={s.wrap + " " + s.steps}>
          <h2>How MakersCorner evaluates a match</h2>
          <div className={s.cards}>
            <div>
              <h3>01 · Read the role</h3>
              <p>Choose the skills that matter for the work.</p>
            </div>
            <div>
              <h3>02 · Check the evidence</h3>
              <p>Review the candidate’s projects alongside each requirement.</p>
            </div>
            <div>
              <h3>03 · Prepare the interview</h3>
              <p>Turn unverified skills into questions for the candidate.</p>
            </div>
          </div>
        </section>
        <section id="teams" className={s.teams}>
          <div className={s.wrap + " " + s.between}>
            <h2>Hire with MakersCorner</h2>
            <Link to="/employer/register" className={s.primary}>
              For employers <ArrowRight size={16} />
            </Link>
          </div>
        </section>
      </main>
      <footer className={s.wrap}>
        {logo}
        <Link to="/demo">Homepage preview</Link>
      </footer>
      <aside className={s.switcher} aria-label="Preview controls">
        {(["Logo palette", "Current sky blue"] as const).map((name) => (
          <button
            type="button"
            key={name}
            aria-pressed={theme === name}
            onClick={() => setTheme(name)}
          >
            {name}
          </button>
        ))}
        <button type="button" onClick={() => setDrawer(true)}>
          <Palette size={14} />
          Tokens
        </button>
        <Link to="/">
          <ArrowLeft size={14} />
          Live app
        </Link>
      </aside>
      {drawer && (
        <PreviewDialog
          title="Active palette tokens"
          closeLabel="Close token drawer"
          onClose={() => setDrawer(false)}
        >
          <h2>Active palette tokens</h2>
          <p>{theme}</p>
          {["Text", "Primary", "Tint", "Border"].map((name, i) => (
            <div key={name} className={s.swatch}>
              <span style={{ background: palettes[theme][i] }} />
              {name}
              <code>{palettes[theme][i]}</code>
            </div>
          ))}
        </PreviewDialog>
      )}
      {detail && (
        <JobDetail
          role={detail}
          saved={saved.includes(detail.id)}
          toggle={toggle}
          onClose={() => setDetail(null)}
        />
      )}
    </div>
  )
}

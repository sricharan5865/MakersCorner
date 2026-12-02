import { useMemo, useState } from "react"
import { useAuth } from "../context/AuthContext"
import { useAppState } from "../context/AppStateContext"
import {
  ArrowRight,
  BadgeCheck,
  BriefcaseBusiness,
  Check,
  CheckCircle2,
  ChevronRight,
  FileCheck2,
  FileText,
  IndianRupee,
  MapPin,
  Radar,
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
  const { jobsList, candidateProfile } = useAppState()
  const [role, setRole] = useState("Senior Product Designer")
  const [city, setCity] = useState("All locations")
  const [priority, setPriority] = useState("Balanced growth")
  const [saved, setSaved] = useState(false)
  const [planOpen, setPlanOpen] = useState(false)
  const [radarUpdatedAt, setRadarUpdatedAt] = useState("Live from current postings")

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
        if (city === "All locations") return true
        if (city === "Remote") return (job.workMode || "").toLowerCase().includes("remote")
        return job.location.toLowerCase().includes(city.toLowerCase())
      }),
    [jobsList, city],
  )

  const remoteFriendly = relevantJobs.filter((job) =>
    (job.workMode || "").toLowerCase().includes("remote"),
  ).length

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
      .slice(0, 5)
      .map(([skill, count]) => ({
        skill,
        count,
        share: Math.round((count / total) * 100),
      }))
  }, [relevantJobs])

  const profileSkills = (candidateProfile.skills || [])
    .map((skill) => skill.trim().toLowerCase())
    .filter(Boolean)
  const marketSkills = Array.from(
    new Set(
      relevantJobs
        .flatMap((job) => (job.skills || []).map((skill) => skill.trim().toLowerCase()))
        .filter(Boolean),
    ),
  )
  const coveredSkills = marketSkills.filter((skill) => profileSkills.includes(skill))
  const missingSkills = marketSkills.filter((skill) => !profileSkills.includes(skill))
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
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name, count]) => ({ name, count }))
  }, [jobsList])
  return (
    <>
      <Header
        eyebrow="Career intelligence"
        title="Opportunity Radar"
        text="See where your skills are gaining value before choosing your next move."
        action={
          <Button variant="secondary" onClick={() => setSaved(!saved)}>
            <Target />
            {saved ? "Radar saved" : "Save this radar"}
          </Button>
        }
      />
      <Card className="radar-controls">
        <label>
          Target role
          <Select value={role} onChange={(e) => setRole(e.target.value)}>
            <option>Senior Product Designer</option>
            <option>Product Design Lead</option>
            <option>Staff Product Designer</option>
          </Select>
        </label>
        <label>
          Market
          <Select value={city} onChange={(e) => setCity(e.target.value)}>
            {cityOptions.map((option) => (
              <option key={option}>{option}</option>
            ))}
          </Select>
        </label>
        <label>
          Career priority
          <Select
            value={priority}
            onChange={(e) => setPriority(e.target.value)}
          >
            <option>Balanced growth</option>
            <option>Maximum salary</option>
            <option>Maximum learning</option>
          </Select>
        </label>
        <Button onClick={() => setRadarUpdatedAt(`Refreshed for ${city} · just now`)}>
          Update radar <Radar />
        </Button>
      </Card>
      <div className="radar-summary-grid">
        <Card className="radar-score-card">
          <span className="radar-orbit">
            <strong>{skillCoverage}</strong>
            <small>skill coverage</small>
          </span>
          <div>
            <Badge tone="blue">Based on {relevantJobs.length} live roles</Badge>
            <h2>{role}</h2>
            <p>
              Your profile lists {coveredSkills.length} of {marketSkills.length} skills
              requested by live roles in {city}.
            </p>
          </div>
        </Card>
        {[
          ["Relevant openings", String(relevantJobs.length), `Live postings matching ${city}`, BriefcaseBusiness],
          ["Remote-friendly roles", String(remoteFriendly), "Of the matching roles", MapPin],
        ].map(([l, v, d, Icon]) => (
          <Card className="radar-stat" key={String(l)}>
            <span>
              <Icon />
            </span>
            <div>
              <small>{l as string}</small>
              <strong>{v as string}</strong>
              <p>{d as string}</p>
            </div>
          </Card>
        ))}
      </div>
      <div className="radar-content-grid">
        <Card className="skill-demand-card">
          <div className="card-head">
            <div>
              <h2>Skill demand map</h2>
              <p>Demand among matching roles in {city}</p>
            </div>
            <Badge tone="blue">{radarUpdatedAt}</Badge>
          </div>
          <div className="skill-demand-list">
            {demand.length === 0 ? (
              <p className="p-3 text-xs text-slate-500">
                No skills have been listed on live job postings yet.
              </p>
            ) : (
              demand.map((item) => (
                <div key={item.skill}>
                  <span>
                    <strong>{item.skill}</strong>
                    <small>
                      {item.count} {item.count === 1 ? "role" : "roles"}
                    </small>
                  </span>
                  <Progress
                    value={item.share}
                    tone={item.share > 50 ? "purple" : "blue"}
                  />
                  <b>{item.share}%</b>
                </div>
              ))
            )}
          </div>
        </Card>
        <Card className="career-move-card">
          <span className="demo-feature-icon">
            <Sparkles />
          </span>
          <span className="eyebrow">Skill gaps</span>
          <h2>Skills requested by live roles</h2>
          <p>
            These skills appear in current job postings but not in your profile.
          </p>
          <ul className="space-y-1.5 text-xs text-slate-600">
            {missingSkills.slice(0, 4).map((skill) => (
              <li key={skill}>· {skill}</li>
            ))}
            {missingSkills.length === 0 && (
              <li>Your profile already covers every skill listed in these roles.</li>
            )}
          </ul>
          <Button onClick={() => setPlanOpen(true)}>Build my action plan</Button>
        </Card>
        <Card className="market-city-card">
          <div className="card-head">
            <div>
              <h2>Best markets for you</h2>
              <p>Adjusted for salary and competition</p>
            </div>
          </div>
          {markets.length === 0 ? (
            <p className="p-3 text-xs text-slate-500">No live roles to compare yet.</p>
          ) : (
            markets.map((market) => (
              <div className="market-city-row" key={market.name}>
                <MapPin />
                <span>
                  <strong>{market.name}</strong>
                  <small>
                    {market.count} {market.count === 1 ? "role" : "roles"}
                  </small>
                </span>
              </div>
            ))
          )}
        </Card>
      </div>
      <Modal
        open={planOpen}
        onClose={() => setPlanOpen(false)}
        title={`30-Day Action Plan · ${role}`}
        footer={<Button onClick={() => setPlanOpen(false)}>Done</Button>}
      >
        <div className="space-y-3 text-sm">
          <p className="text-xs text-gray-600">Tailored for <strong>{city}</strong> ({priority}):</p>
          <ul className="space-y-2 text-xs">
            <li>
              <strong>Week 1:</strong> Add{" "}
              {missingSkills.length > 0
                ? missingSkills.slice(0, 3).join(", ")
                : "your strongest market skills"}{" "}
              to your profile with concrete evidence.
            </li>
            <li>
              <strong>Week 2:</strong> Publish one work sample that demonstrates those
              skills in production.
            </li>
            <li>
              <strong>Week 3–4:</strong> Apply to {relevantJobs.length} active {role}{" "}
              openings in {city} with a tailored CV version.
            </li>
          </ul>
        </div>
      </Modal>
    </>
  )
}

interface CompanyRecord {
  name: string
  initials: string
  openRoles: number
  locations: string
  salary: string
  skills: string[]
  roles: { id: string; title: string; location: string; salary: string; posted: string }[]
}

export function CompanyIntelligencePage() {
  const { jobsList } = useAppState()
  const [selectedName, setSelectedName] = useState("")
  const [following, setFollowing] = useState<string[]>([])
  const [searchQuery, setSearchQuery] = useState("")

  const companies = useMemo<CompanyRecord[]>(() => {
    const byName = new Map<string, CompanyRecord>()
    for (const job of jobsList) {
      const existing = byName.get(job.company)
      if (existing) {
        existing.openRoles += 1
        if (job.location && !existing.locations.includes(job.location)) {
          existing.locations = `${existing.locations}, ${job.location}`
        }
        if (job.salary && !existing.salary.includes(job.salary)) {
          existing.salary = existing.salary
            ? `${existing.salary} · ${job.salary}`
            : job.salary
        }
        for (const skill of job.skills || []) {
          if (existing.skills.length < 6 && !existing.skills.includes(skill)) {
            existing.skills.push(skill)
          }
        }
        existing.roles.push({
          id: job.id,
          title: job.title,
          location: job.location,
          salary: job.salary,
          posted: job.age,
        })
        continue
      }
      byName.set(job.company, {
        name: job.company,
        initials:
          job.company
            .split(/\s+/)
            .filter(Boolean)
            .map((word) => word[0])
            .slice(0, 2)
            .join("")
            .toUpperCase() || "—",
        openRoles: 1,
        locations: job.location,
        salary: job.salary || "",
        skills: (job.skills || []).slice(0, 6),
        roles: [
          {
            id: job.id,
            title: job.title,
            location: job.location,
            salary: job.salary,
            posted: job.age,
          },
        ],
      })
    }
    return Array.from(byName.values()).sort((a, b) => b.openRoles - a.openRoles)
  }, [jobsList])

  const filteredCompanies = companies.filter(
    (c) =>
      c.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      c.skills.some((skill) => skill.toLowerCase().includes(searchQuery.toLowerCase())),
  )

  if (companies.length === 0) {
    return (
      <>
        <Header
          eyebrow="Employer transparency"
          title="Company Intelligence"
          text="Compare live openings, locations and published compensation across hiring organizations."
        />
        <Card className="p-8 text-center text-sm text-slate-500">
          No companies are hiring yet. A company profile appears here as soon as an
          employer publishes a job posting.
        </Card>
      </>
    )
  }

  const selected =
    filteredCompanies.find((c) => c.name === selectedName) ?? filteredCompanies[0] ?? companies[0]

  return (
    <>
      <Header
        eyebrow="Employer transparency"
        title="Company Intelligence"
        text="Compare live openings, locations and published compensation across hiring organizations."
      />
      <Card className="company-search-bar">
        <Search />
        <Input
          placeholder="Search companies or skills…"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          aria-label="Search companies or skills"
        />
        <Button
          onClick={() => {
            if (filteredCompanies.length > 0) setSelectedName(filteredCompanies[0].name)
          }}
        >
          Explore companies
        </Button>
      </Card>
      <div className="company-intelligence-layout">
        <Card className="company-rank-list">
          <div className="card-head">
            <div>
              <h2>Companies hiring now</h2>
              <p>Grouped from live job postings</p>
            </div>
          </div>
          {filteredCompanies.map((company) => (
            <button
              className={selected.name === company.name ? "active" : ""}
              key={company.name}
              onClick={() => setSelectedName(company.name)}
            >
              <span className="company-logo">{company.initials}</span>
              <span>
                <strong>{company.name}</strong>
                <small>
                  {company.openRoles} open {company.openRoles === 1 ? "role" : "roles"}
                </small>
              </span>
              <b>{company.openRoles}</b>
              <ChevronRight />
            </button>
          ))}
          {filteredCompanies.length === 0 && (
            <div className="p-4 text-center text-xs text-slate-500">
              No companies match "{searchQuery}"
            </div>
          )}
        </Card>
        <div className="company-detail-stack">
          <Card className="company-detail-hero">
            <span className="company-logo">{selected.initials}</span>
            <div>
              <span>
                <h1>{selected.name}</h1>
              </span>
              <p>{selected.locations}</p>
            </div>
            <Button
              variant={
                following.includes(selected.name) ? "secondary" : "primary"
              }
              onClick={() =>
                setFollowing(
                  following.includes(selected.name)
                    ? following.filter((x) => x !== selected.name)
                    : [...following, selected.name],
                )
              }
            >
              {following.includes(selected.name)
                ? "Following"
                : "Follow company"}
            </Button>
          </Card>
          <div className="company-signal-grid">
            {[
              [
                "Open roles",
                String(selected.openRoles),
                BriefcaseBusiness,
                "Live job postings",
              ],
              [
                "Locations",
                selected.locations || "—",
                MapPin,
                "Where roles are based",
              ],
              [
                "Listed salary",
                selected.salary || "Not disclosed",
                IndianRupee,
                "Published by the employer",
              ],
            ].map(([l, v, Icon, d]) => (
              <Card key={String(l)}>
                <Icon />
                <small>{l as string}</small>
                <strong>{v as string}</strong>
                <p>{d as string}</p>
              </Card>
            ))}
          </div>
          <Card className="company-transparency-card">
            <div className="card-head">
              <div>
                <h2>Open roles at {selected.name}</h2>
                <p>Pulled from live job postings</p>
              </div>
              <Badge tone="blue">{selected.openRoles} live</Badge>
            </div>
            {selected.roles.map((role) => (
              <div className="transparency-row" key={role.id}>
                <span>
                  <strong>{role.title}</strong>
                  <small>
                    {role.location} · {role.salary || "Salary not disclosed"}
                  </small>
                </span>
                <b>{role.posted}</b>
              </div>
            ))}
            {selected.roles.length === 0 && (
              <p className="p-3 text-xs text-slate-500">No live roles for this company.</p>
            )}
          </Card>
        </div>
      </div>
    </>
  )
}

export function ApplicationStudioPage() {
  const { user } = useAuth()
  const { jobsList, resumeVersions, candidateProfile, submitApplication } = useAppState()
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
  const [coverNote, setCoverNote] = useState("")
  const [appliedSuggestions, setAppliedSuggestions] = useState<number[]>([])
  const [preview, setPreview] = useState(false)
  const [submitted, setSubmitted] = useState(false)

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
        match,
      }
    })
  const activeRole = targetRoles[selectedJobIdx] || targetRoles[0]
  const activeResume = resumeVersions.find((r) => r.id === selectedResumeId) || resumeVersions[0]

  const toggleSuggestion = (index: number) => {
    setAppliedSuggestions((prev) =>
      prev.includes(index) ? prev.filter((i) => i !== index) : [...prev, index]
    )
  }

  const roleSkills = activeRole?.skills ?? []
  const matchedRoleSkills = roleSkills.filter((skill) =>
    profileSkillSet.has(skill.trim().toLowerCase()),
  ).length
  const relevanceScore = activeResume?.atsScore ?? 0
  const evidenceScore =
    roleSkills.length === 0 ? 0 : Math.round((matchedRoleSkills / roleSkills.length) * 100)
  const readinessScore = Math.round((appliedSuggestions.length / 3) * 100)

  const handleSubmitApplication = () => {
    if (!activeRole) return
    submitApplication({
      jobId: activeRole.id,
      jobTitle: activeRole.title,
      company: activeRole.company,
      location: activeRole.location,
      salary: activeRole.salary,
      resumeId: activeResume?.id,
      resumeUsed: activeResume?.title || "Primary Resume",
      coverNote,
    })
    setSubmitted(true)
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
                    key={`${r.company}-${r.title}`}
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
                    ["Resume ATS score", relevanceScore, FileText],
                    ["Role skills matched", evidenceScore, BadgeCheck],
                    ["Suggestions applied", readinessScore, Target],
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
                      tone={v > 90 ? "green" : "purple"}
                    />
                  </div>
                ))}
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
                  "Lead with platform & systems impact",
                  "Move your measurable activation lift into the opening summary.",
                ],
                [
                  "Highlight verified technical evidence",
                  "Surface your cross-functional handoff and token pipeline metrics.",
                ],
                [
                  "Quantify performance work",
                  "Add the 34% load-time / cycle-time improvement.",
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
                    <Badge tone={index === 1 ? "blue" : "green"}>
                      {index === 1 ? "Evidence found" : "High impact"}
                    </Badge>
                    <Button
                      variant={isApplied ? "secondary" : "primary"}
                      onClick={() => toggleSuggestion(index)}
                      aria-label={`${isApplied ? "Remove" : "Apply"} suggestion: ${item[0]}`}
                    >
                      {isApplied ? <Check /> : <WandSparkles />}
                      {isApplied ? "Applied" : "Apply"}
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
                  value={coverNote}
                  onChange={(e) => setCoverNote(e.target.value)}
                />
              </label>
              <div className="flex justify-between pt-2">
                <Button variant="secondary" onClick={() => setStep(3)}>Back</Button>
                <Button onClick={handleSubmitApplication}>
                  Submit Application <ArrowRight size={15} />
                </Button>
              </div>
            </div>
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
            <Button variant="secondary" onClick={() => setPreview(true)}>
              Preview application
            </Button>
            <Button onClick={handleSubmitApplication}>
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
          <h3>Job-specific summary</h3>
          <p>
            Frontend engineer with 6 years of experience building scalable React
            products with measurable performance impact.
          </p>
          <h3>Evidence selected for this role</h3>
          <ul>
            <li>Led a React migration used by 1.2M monthly users.</li>
            <li>Reduced application load time by 34%.</li>
            <li>Built GraphQL workflows across three teams.</li>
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
          <h3>Your application is prepared</h3>
          <p>This is a frontend demonstration. No information has been sent.</p>
        </div>
      </Modal>
    </>
  )
}

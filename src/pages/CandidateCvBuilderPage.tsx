import { useEffect, useMemo, useState } from "react"
import { useNavigate } from "react-router"
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  Layers,
  Mail,
  MapPin,
  Phone,
  Plus,
  Printer,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
} from "lucide-react"
import { useAppState, type ResumeVersion } from "../context/AppStateContext"
import { useAuth } from "../context/AuthContext"
import { Badge, Button, Card, Input, Progress } from "../components/ui"

type TemplateId = "canva-navy" | "ats-classic" | "modern-cerulean" | "campus-fresher"

interface ExpRow {
  role: string
  company: string
  location: string
  period: string
  bulletsText: string
}

interface EduRow {
  degree: string
  institution: string
  year: string
  score: string
}

interface ProjRow {
  name: string
  description: string
  link: string
}

const TEMPLATES: Array<{
  id: TemplateId
  name: string
  badge: string
  subtitle: string
  accent: string
  sidebarBg?: string
}> = [
  {
    id: "canva-navy",
    name: "Canva Navy Sidebar",
    badge: "From Your Canva",
    subtitle: "Deep navy sidebar (#123652) for Contact, Soft/Hard Skills & Languages",
    accent: "#123652",
    sidebarBg: "#123652",
  },
  {
    id: "ats-classic",
    name: "ATS Classic Single-Column",
    badge: "100% Parser Safe",
    subtitle: "Clean single-column hierarchy built for enterprise ATS",
    accent: "#0369A1",
  },
  {
    id: "modern-cerulean",
    name: "Modern Cerulean Header",
    badge: "Product & Tech",
    subtitle: "Crisp top accent header with structured skill & impact blocks",
    accent: "#0369A1",
  },
  {
    id: "campus-fresher",
    name: "Campus Fresher Pro",
    badge: "Freshers & Interns",
    subtitle: "Highlights Education, Internships, Projects & CGPA first",
    accent: "#059669",
  },
]

export function CandidateCvBuilderPage() {
  const navigate = useNavigate()
  const { user, token } = useAuth()
  const { candidateProfile, resumeVersions, setResumeVersions } = useAppState()

  const [templateId, setTemplateId] = useState<TemplateId>("canva-navy")
  const [title, setTitle] = useState("ATS Master CV")
  const [targetRole, setTargetRole] = useState(candidateProfile.headline || "")
  const [fullName, setFullName] = useState(candidateProfile.fullName || user?.fullName || "")
  const [headline, setHeadline] = useState(candidateProfile.headline || "")
  const [email, setEmail] = useState(candidateProfile.email || user?.email || "")
  const [phone, setPhone] = useState(candidateProfile.phone || "")
  const [location, setLocation] = useState(candidateProfile.city || "")
  const [linkedin, setLinkedin] = useState("")
  const [portfolio, setPortfolio] = useState("")
  const [summary, setSummary] = useState(candidateProfile.summary || "")
  const [skills, setSkills] = useState<string[]>(candidateProfile.skills || [])
  const [skillInput, setSkillInput] = useState("")
  const [softSkills, setSoftSkills] = useState<string[]>([
    "Problem Solving",
    "Teamwork",
    "Communication",
  ])
  const [softSkillInput, setSoftSkillInput] = useState("")
  const [languages, setLanguages] = useState<string[]>(["English (Fluent)"])
  const [languageInput, setLanguageInput] = useState("")
  const [experience, setExperience] = useState<ExpRow[]>(() =>
    candidateProfile.experience?.length
      ? candidateProfile.experience.map((e) => ({
          role: e.role || "",
          company: e.company || "",
          location: "",
          period: e.period || "",
          bulletsText: e.impact || "",
        }))
      : [{ role: "", company: "", location: "", period: "", bulletsText: "" }],
  )
  const [internships, setInternships] = useState<ExpRow[]>([])
  const [education, setEducation] = useState<EduRow[]>([
    { degree: "", institution: "", year: "", score: "" },
  ])
  const [projects, setProjects] = useState<ProjRow[]>([
    { name: "", description: "", link: "" },
  ])
  const [certifications, setCertifications] = useState<string[]>(
    candidateProfile.certifications || [],
  )
  const [certInput, setCertInput] = useState("")
  const [setAsDefault, setSetAsDefault] = useState(true)

  const [saving, setSaving] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [toast, setToast] = useState("")
  const [errorMsg, setErrorMsg] = useState("")

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(""), 5000)
    return () => clearTimeout(timer)
  }, [toast])

  const loadFromProfile = () => {
    setFullName(candidateProfile.fullName || user?.fullName || "")
    setHeadline(candidateProfile.headline || "")
    setTargetRole(candidateProfile.headline || "")
    setEmail(candidateProfile.email || user?.email || "")
    setPhone(candidateProfile.phone || "")
    setLocation(candidateProfile.city || "")
    setSummary(candidateProfile.summary || "")
    setSkills(candidateProfile.skills || [])
    if (candidateProfile.experience?.length) {
      setExperience(
        candidateProfile.experience.map((e) => ({
          role: e.role || "",
          company: e.company || "",
          location: "",
          period: e.period || "",
          bulletsText: e.impact || "",
        })),
      )
    }
    if (candidateProfile.certifications?.length) {
      setCertifications(candidateProfile.certifications)
    }
    setToast("Loaded latest details from your MakersCorner profile.")
  }

  const addTag = (
    raw: string,
    clearFn: (v: string) => void,
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    max = 35,
  ) => {
    const parts = raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    if (!parts.length) return
    setter((prev) => Array.from(new Set([...prev, ...parts])).slice(0, max))
    clearFn("")
  }

  const atsAnalysis = useMemo(() => {
    const hasExpOrIntern =
      [...experience, ...internships].some(
        (e) => e.role.trim() && e.company.trim() && e.bulletsText.trim().length >= 15,
      ) ||
      projects.some((p) => p.name.trim() && p.description.trim().length >= 15)
    const skillCount = skills.filter((s) => s.trim()).length
    const validExpList = [
      ...experience.filter((e) => e.role.trim() && e.company.trim()),
      ...internships.filter((e) => e.role.trim() && e.company.trim()),
    ]
    const validProjectsCount = projects.filter((p) => p.name.trim()).length
    const summaryLen = summary.trim().length
    const summaryPts = summaryLen >= 60 ? 15 : summaryLen >= 20 ? 8 : 0
    const skillPts = skillCount >= 6 ? 15 : skillCount >= 3 ? 10 : skillCount >= 1 ? 5 : 0
    const combinedEntries = validExpList.length + validProjectsCount
    const expPts =
      (combinedEntries >= 2 ? 15 : combinedEntries === 1 ? 10 : 0) +
      (hasExpOrIntern ? 5 : 0)
    const checks = [
      { label: "Clean ATS-safe structure & typography", ok: true, pts: 20 },
      { label: "Full name & valid email", ok: Boolean(fullName.trim() && email.trim()), pts: fullName.trim() && email.trim() ? 15 : 0 },
      { label: "Phone & city/location", ok: Boolean(phone.trim() && location.trim()), pts: phone.trim() && location.trim() ? 5 : 0 },
      { label: "Career objective / summary (60+ chars)", ok: summaryLen >= 60, pts: summaryPts },
      { label: "At least 6 hard skills", ok: skillCount >= 6, pts: skillPts },
      { label: "Experience, internships, or projects with impact", ok: hasExpOrIntern, pts: expPts },
      { label: "Education degree & institution", ok: education.some((e) => e.degree.trim() && e.institution.trim()), pts: education.some((e) => e.degree.trim() && e.institution.trim()) ? 10 : 0 },
    ]
    return { score: Math.min(100, checks.reduce((sum, c) => sum + c.pts, 0)), checks }
  }, [fullName, email, phone, location, summary, skills, experience, internships, projects, education])

  const mapExpRows = (rows: ExpRow[]) =>
    rows
      .filter((e) => e.role.trim() || e.company.trim())
      .map((e) => ({
        role: e.role.trim(),
        company: e.company.trim(),
        location: e.location.trim(),
        period: e.period.trim(),
        bullets: e.bulletsText
          .split(/\r?\n/)
          .map((b) => b.replace(/^[•\-*]\s*/, "").trim())
          .filter(Boolean),
      }))

  const buildPayload = () => ({
    templateId,
    title: title.trim() || "ATS Master CV",
    targetRole: targetRole.trim() || headline.trim(),
    fullName: fullName.trim(),
    headline: headline.trim(),
    email: email.trim(),
    phone: phone.trim(),
    location: location.trim(),
    linkedin: linkedin.trim(),
    portfolio: portfolio.trim(),
    summary: summary.trim(),
    skills: skills.map((s) => s.trim()).filter(Boolean),
    softSkills: softSkills.map((s) => s.trim()).filter(Boolean),
    languages: languages.map((s) => s.trim()).filter(Boolean),
    experience: mapExpRows(experience),
    internships: mapExpRows(internships),
    education: education
      .filter((e) => e.degree.trim() || e.institution.trim())
      .map((e) => ({
        degree: e.degree.trim(),
        institution: e.institution.trim(),
        year: e.year.trim(),
        score: e.score.trim(),
      })),
    projects: projects
      .filter((p) => p.name.trim())
      .map((p) => ({
        name: p.name.trim(),
        description: p.description.trim(),
        link: p.link.trim(),
      })),
    certifications: certifications.map((c) => c.trim()).filter(Boolean),
    setAsDefault,
  })

  const handleSaveToVault = async () => {
    setErrorMsg("")
    if (!fullName.trim() || !email.trim()) {
      setErrorMsg("Full name and valid email are required.")
      return
    }
    setSaving(true)
    try {
      const res = await fetch("/api/resumes/build", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(buildPayload()),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        atsScore?: number
        resume?: {
          id: string
          title: string
          fileName: string
          targetRole?: string
          atsScore?: number
          isDefault?: boolean
          fileSize?: string
          primarySkills?: string[]
        }
      }
      if (!res.ok || !data.resume) {
        setErrorMsg(data.error || `Failed to save CV (HTTP ${res.status})`)
        return
      }
      const r = data.resume
      const created: ResumeVersion = {
        id: r.id,
        title: r.title,
        fileName: r.fileName,
        targetRole: r.targetRole || "",
        targetDomain: templateId,
        atsScore: r.atsScore ?? data.atsScore ?? atsAnalysis.score,
        isDefault: Boolean(r.isDefault),
        lastUpdated: "Just now",
        fileSize: r.fileSize || "DOCX",
        downloadsCount: 0,
        primarySkills: r.primarySkills || [],
        summary: summary.trim(),
      }
      setResumeVersions([
        ...(created.isDefault
          ? resumeVersions.map((v) => ({ ...v, isDefault: false }))
          : resumeVersions),
        created,
      ])
      setToast(`Saved "${created.title}" (${created.atsScore}% ATS score) to your Resume Vault!`)
    } catch {
      setErrorMsg("Network error while saving CV to Resume Vault.")
    } finally {
      setSaving(false)
    }
  }

  const handleDownloadDocx = async () => {
    setErrorMsg("")
    if (!fullName.trim() || !email.trim()) {
      setErrorMsg("Full name and valid email are required before downloading.")
      return
    }
    setDownloading(true)
    try {
      const res = await fetch("/api/resumes/build-download", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(buildPayload()),
      })
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string }
        setErrorMsg(errBody.error || `Download failed (HTTP ${res.status})`)
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = url
      anchor.download = `${fullName.trim().replace(/[^a-zA-Z0-9_-]+/g, "_") || "ATS_Resume"}_ATS_CV.docx`
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(url)
      setToast("Downloaded ATS-friendly DOCX resume.")
    } catch {
      setErrorMsg("Network error while downloading DOCX.")
    } finally {
      setDownloading(false)
    }
  }

  const activeTemplate = TEMPLATES.find((t) => t.id === templateId) ?? TEMPLATES[0]
  const validExps = experience.filter((e) => e.role.trim() || e.company.trim())
  const validInterns = internships.filter((e) => e.role.trim() || e.company.trim())
  const validEdus = education.filter((e) => e.degree.trim() || e.institution.trim())
  const validProjs = projects.filter((p) => p.name.trim())

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-2 sm:px-4 py-2">
      {/* Header */}
      <div className="print:hidden flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => navigate("/candidate/resume")}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#0369A1] hover:underline cursor-pointer"
            >
              <ArrowLeft size={14} /> Resume Vault
            </button>
            <Badge tone="green">Free ATS-Friendly Resume Maker</Badge>
            <Badge tone="blue">Canva-Inspired Templates</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Pick Your Template &amp; Build Your Resume
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Switch templates anytime, fill in your projects, internships, and skills, and download as PDF/DOCX or save directly to your Resume Vault.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={loadFromProfile}>
            <UserCheck size={15} /> Load from Profile
          </Button>
          <Button variant="secondary" onClick={() => window.print()}>
            <Printer size={15} /> Download PDF
          </Button>
          <Button variant="secondary" onClick={handleDownloadDocx} disabled={downloading}>
            <Download size={15} /> {downloading ? "Generating..." : "Download DOCX"}
          </Button>
          <Button onClick={handleSaveToVault} disabled={saving}>
            <Sparkles size={15} /> {saving ? "Saving..." : "Save to Vault"}
          </Button>
        </div>
      </div>

      {/* 3-Step Flow + AI Resume Analyser Banner */}
      <div className="print:hidden grid grid-cols-1 lg:grid-cols-12 gap-4">
        <Card className="lg:col-span-8 p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 bg-sky-50/40 border-sky-200/80">
          {[
            ["1", "Choose a template", "Pick a Canva-inspired or ATS layout; switch anytime."],
            ["2", "Add your details", "Fill in projects, internships, soft/hard skills & education."],
            ["3", "Download your resume", "Export as PDF/DOCX or save for 1-click applications."],
          ].map(([num, heading, sub]) => (
            <div key={num} className="flex items-start gap-2.5">
              <span className="w-6 h-6 rounded-full bg-[#0369A1] text-white text-xs font-bold flex items-center justify-center flex-shrink-0 mt-0.5">
                {num}
              </span>
              <div>
                <strong className="text-xs font-bold text-gray-900 block">{heading}</strong>
                <span className="text-[11px] text-gray-600 leading-snug block">{sub}</span>
              </div>
            </div>
          ))}
        </Card>

        <Card className="lg:col-span-4 p-4 flex items-center justify-between gap-3">
          <div>
            <strong className="text-xs font-bold text-gray-900 block">Have a resume already?</strong>
            <span className="text-[11px] text-gray-600 block mt-0.5">
              Check its ATS score &amp; improvement areas with our AI analyser.
            </span>
          </div>
          <Button variant="secondary" onClick={() => navigate("/candidate/resume")}>
            <Upload size={14} /> Upload
          </Button>
        </Card>
      </div>

      {/* Step 1: Template Picker */}
      <Card className="print:hidden p-5 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Layers size={16} className="text-[#0369A1]" />
            <h2 className="text-sm font-bold text-gray-900">Step 1 · Choose a Template (Switch Anytime)</h2>
          </div>
          <span className="text-xs text-gray-500">Active: <strong>{activeTemplate.name}</strong></span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {TEMPLATES.map((tpl) => {
            const active = tpl.id === templateId
            return (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setTemplateId(tpl.id)
                  setToast(`Switched template to "${tpl.name}"`)
                }}
                className={`text-left p-3.5 rounded-xl border transition cursor-pointer ${
                  active
                    ? "border-[#0369A1] bg-sky-50/50 ring-2 ring-[#0369A1]/20"
                    : "border-gray-200 bg-white hover:border-gray-300"
                }`}
              >
                <div className="flex items-center gap-2 mb-2">
                  <div
                    className="w-8 h-10 rounded border border-gray-200 flex overflow-hidden flex-shrink-0 bg-white"
                    aria-hidden="true"
                  >
                    {tpl.sidebarBg ? (
                      <>
                        <div className="w-3 h-full" style={{ backgroundColor: tpl.sidebarBg }} />
                        <div className="flex-1 p-1 space-y-1">
                          <div className="h-1 w-full rounded bg-gray-300" />
                          <div className="h-1 w-3/4 rounded bg-gray-200" />
                        </div>
                      </>
                    ) : (
                      <div className="w-full p-1 space-y-1">
                        <div className="h-1.5 w-full rounded" style={{ backgroundColor: tpl.accent }} />
                        <div className="h-1 w-3/4 rounded bg-gray-300" />
                        <div className="h-1 w-full rounded bg-gray-200" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0">
                    <strong className="text-xs font-bold text-gray-900 block truncate">{tpl.name}</strong>
                    <span className="text-[10px] font-semibold" style={{ color: tpl.accent }}>
                      {tpl.badge}
                    </span>
                  </div>
                </div>
                <p className="text-[11px] text-gray-600 leading-snug">{tpl.subtitle}</p>
              </button>
            )
          })}
        </div>
      </Card>

      {errorMsg && (
        <div className="print:hidden p-3 rounded-xl border border-red-200 bg-red-50 text-red-800 text-xs font-medium">
          {errorMsg}
        </div>
      )}

      {/* Main Split: Step 2 Editor (Left) + ATS Score & Step 3 Live Preview (Right) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Editor Column */}
        <div className="print:hidden xl:col-span-6 space-y-5">
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">Step 2 · Contact &amp; Header</h2>
              <label className="check text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={setAsDefault}
                  onChange={(e) => setSetAsDefault(e.target.checked)}
                />
                Set as default CV
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Vault Version Title</label>
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Canva Navy CV" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Target Role</label>
                <Input value={targetRole} onChange={(e) => setTargetRole(e.target.value)} placeholder="e.g. Software Engineer" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Full Name *</label>
                <Input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Sri Charan" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Headline / Student Status</label>
                <Input value={headline} onChange={(e) => setHeadline(e.target.value)} placeholder="Engineering Student / Full-Stack Dev" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Email *</label>
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@email.com" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">Phone</label>
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+91 98765 43210" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">City / Location</label>
                <Input value={location} onChange={(e) => setLocation(e.target.value)} placeholder="Hyderabad, India" />
              </div>
              <div>
                <label className="block font-semibold text-gray-700 mb-1">LinkedIn / GitHub URL</label>
                <Input value={linkedin} onChange={(e) => setLinkedin(e.target.value)} placeholder="github.com/username" />
              </div>
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-base font-bold text-gray-900">Career Objective / Summary</h2>
            <textarea
              className="textarea w-full min-h-[92px]"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Summarize your skills, projects, and target role in 2-4 crisp sentences..."
            />
          </Card>

          <Card className="p-5 space-y-4">
            <h2 className="text-base font-bold text-gray-900">Hard Skills, Soft Skills &amp; Languages</h2>
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-gray-700">Hard / Technical Skills</label>
              <div className="flex gap-2">
                <Input
                  value={skillInput}
                  onChange={(e) => setSkillInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault()
                      addTag(skillInput, setSkillInput, setSkills)
                    }
                  }}
                  placeholder="Java, Python, React, TypeScript (comma-separated)..."
                />
                <Button variant="secondary" onClick={() => addTag(skillInput, setSkillInput, setSkills)}>
                  <Plus size={14} /> Add
                </Button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {skills.map((skill) => (
                  <span key={skill} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-sky-50 border border-sky-200 text-xs font-medium text-sky-900">
                    {skill}
                    <button type="button" onClick={() => setSkills(skills.filter((s) => s !== skill))} className="text-sky-700 hover:text-red-600 font-bold cursor-pointer">×</button>
                  </span>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
              <div className="space-y-2">
                <label className="block text-xs font-semibold text-gray-700">Soft Skills</label>
                <div className="flex gap-2">
                  <Input
                    value={softSkillInput}
                    onChange={(e) => setSoftSkillInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        addTag(softSkillInput, setSoftSkillInput, setSoftSkills, 20)
                      }
                    }}
                    placeholder="Leadership, Teamwork..."
                  />
                  <Button variant="secondary" onClick={() => addTag(softSkillInput, setSoftSkillInput, setSoftSkills, 20)}>
                    <Plus size={14} />
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {softSkills.map((s) => (
                    <span key={s} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 text-[11px] text-gray-800">
                      {s}
                      <button type="button" onClick={() => setSoftSkills(softSkills.filter((x) => x !== s))} className="hover:text-red-600 font-bold cursor-pointer">×</button>
                    </span>
                  ))}
                </div>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-gray-700">Languages</label>
                <div className="flex gap-2">
                  <Input
                    value={languageInput}
                    onChange={(e) => setLanguageInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault()
                        addTag(languageInput, setLanguageInput, setLanguages, 15)
                      }
                    }}
                    placeholder="English (Fluent), Hindi..."
                  />
                  <Button variant="secondary" onClick={() => addTag(languageInput, setLanguageInput, setLanguages, 15)}>
                    <Plus size={14} />
                  </Button>
                </div>
                <div className="flex flex-wrap gap-1">
                  {languages.map((l) => (
                    <span key={l} className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 text-[11px] text-gray-800">
                      {l}
                      <button type="button" onClick={() => setLanguages(languages.filter((x) => x !== l))} className="hover:text-red-600 font-bold cursor-pointer">×</button>
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </Card>

          {/* Education */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">Education</h2>
              <Button variant="secondary" onClick={() => setEducation([...education, { degree: "", institution: "", year: "", score: "" }])}>
                <Plus size={14} /> Add Education
              </Button>
            </div>
            {education.map((edu, idx) => (
              <div key={idx} className="p-3.5 rounded-xl border border-gray-200 bg-gray-50/50 space-y-2.5 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  <Input value={edu.degree} onChange={(e) => setEducation(education.map((x, i) => (i === idx ? { ...x, degree: e.target.value } : x)))} placeholder="Degree (e.g. B.Tech, CSIT)" />
                  <Input value={edu.institution} onChange={(e) => setEducation(education.map((x, i) => (i === idx ? { ...x, institution: e.target.value } : x)))} placeholder="Institution / University" />
                  <Input value={edu.year} onChange={(e) => setEducation(education.map((x, i) => (i === idx ? { ...x, year: e.target.value } : x)))} placeholder="Years (e.g. 2025-29)" />
                  <Input value={edu.score} onChange={(e) => setEducation(education.map((x, i) => (i === idx ? { ...x, score: e.target.value } : x)))} placeholder="CGPA / Percentage (e.g. CGPA: 8.94)" />
                </div>
              </div>
            ))}
          </Card>

          {/* Projects */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">Projects</h2>
              <Button variant="secondary" onClick={() => setProjects([...projects, { name: "", description: "", link: "" }])}>
                <Plus size={14} /> Add Project
              </Button>
            </div>
            {projects.map((proj, idx) => (
              <div key={idx} className="p-3 rounded-xl border border-gray-200 space-y-2 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <Input value={proj.name} onChange={(e) => setProjects(projects.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} placeholder="Project Name (e.g. Timetable Management System)" />
                  <Input value={proj.link} onChange={(e) => setProjects(projects.map((x, i) => (i === idx ? { ...x, link: e.target.value } : x)))} placeholder="GitHub / Live URL" />
                </div>
                <textarea
                  className="textarea w-full min-h-[68px]"
                  value={proj.description}
                  onChange={(e) => setProjects(projects.map((x, i) => (i === idx ? { ...x, description: e.target.value } : x)))}
                  placeholder="Describe architecture, stack, and measurable outcomes..."
                />
              </div>
            ))}
          </Card>

          {/* Internships & Work Experience */}
          <Card className="p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-gray-900">Internships &amp; Work Experience</h2>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setInternships([...internships, { role: "", company: "", location: "", period: "", bulletsText: "" }])}>
                  <Plus size={14} /> Add Internship
                </Button>
                <Button variant="secondary" onClick={() => setExperience([...experience, { role: "", company: "", location: "", period: "", bulletsText: "" }])}>
                  <Plus size={14} /> Add Job
                </Button>
              </div>
            </div>

            {internships.map((intern, idx) => (
              <div key={`intern-${idx}`} className="p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/30 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <strong className="text-emerald-900">Internship #{idx + 1}</strong>
                  <button type="button" onClick={() => setInternships(internships.filter((_, i) => i !== idx))} className="text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer">
                    <Trash2 size={12} /> Remove
                  </button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <Input value={intern.role} onChange={(e) => setInternships(internships.map((x, i) => (i === idx ? { ...x, role: e.target.value } : x)))} placeholder="Intern Role" />
                  <Input value={intern.company} onChange={(e) => setInternships(internships.map((x, i) => (i === idx ? { ...x, company: e.target.value } : x)))} placeholder="Company" />
                  <Input value={intern.location} onChange={(e) => setInternships(internships.map((x, i) => (i === idx ? { ...x, location: e.target.value } : x)))} placeholder="Location" />
                  <Input value={intern.period} onChange={(e) => setInternships(internships.map((x, i) => (i === idx ? { ...x, period: e.target.value } : x)))} placeholder="Duration" />
                </div>
                <textarea className="textarea w-full min-h-[68px]" value={intern.bulletsText} onChange={(e) => setInternships(internships.map((x, i) => (i === idx ? { ...x, bulletsText: e.target.value } : x)))} placeholder="One bullet per line..." />
              </div>
            ))}

            {experience.map((exp, idx) => (
              <div key={`exp-${idx}`} className="p-3.5 rounded-xl border border-gray-200 bg-gray-50/50 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <strong className="text-gray-800">Work Experience #{idx + 1}</strong>
                  {experience.length > 1 && (
                    <button type="button" onClick={() => setExperience(experience.filter((_, i) => i !== idx))} className="text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer">
                      <Trash2 size={12} /> Remove
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  <Input value={exp.role} onChange={(e) => setExperience(experience.map((x, i) => (i === idx ? { ...x, role: e.target.value } : x)))} placeholder="Job Title" />
                  <Input value={exp.company} onChange={(e) => setExperience(experience.map((x, i) => (i === idx ? { ...x, company: e.target.value } : x)))} placeholder="Company Name" />
                  <Input value={exp.location} onChange={(e) => setExperience(experience.map((x, i) => (i === idx ? { ...x, location: e.target.value } : x)))} placeholder="Location" />
                  <Input value={exp.period} onChange={(e) => setExperience(experience.map((x, i) => (i === idx ? { ...x, period: e.target.value } : x)))} placeholder="Duration" />
                </div>
                <textarea className="textarea w-full min-h-[68px]" value={exp.bulletsText} onChange={(e) => setExperience(experience.map((x, i) => (i === idx ? { ...x, bulletsText: e.target.value } : x)))} placeholder="One achievement bullet per line..." />
              </div>
            ))}
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-base font-bold text-gray-900">Certifications (Optional)</h2>
            <div className="flex gap-2">
              <Input
                value={certInput}
                onChange={(e) => setCertInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault()
                    addTag(certInput, setCertInput, setCertifications, 15)
                  }
                }}
                placeholder="Add certification and press Enter..."
              />
              <Button variant="secondary" onClick={() => addTag(certInput, setCertInput, setCertifications, 15)}>
                <Plus size={14} /> Add
              </Button>
            </div>
            {certifications.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {certifications.map((cert) => (
                  <span key={cert} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-gray-100 border border-gray-200 text-xs text-gray-800">
                    {cert}
                    <button type="button" onClick={() => setCertifications(certifications.filter((c) => c !== cert))} className="text-gray-500 hover:text-red-600 font-bold cursor-pointer">×</button>
                  </span>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* Right Column: ATS Score + Step 3 Live Preview */}
        <div className="xl:col-span-6 space-y-5 xl:sticky xl:top-4">
          <Card className="print:hidden p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileText size={17} className="text-[#0369A1]" />
                <h3 className="text-sm font-bold text-gray-900">ATS Compatibility Score</h3>
              </div>
              <Badge tone={atsAnalysis.score >= 80 ? "green" : atsAnalysis.score >= 60 ? "blue" : "amber"}>
                {atsAnalysis.score}%
              </Badge>
            </div>
            <Progress value={atsAnalysis.score} />
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1 text-xs">
              {atsAnalysis.checks.map((c) => (
                <li key={c.label} className="flex items-center gap-2 text-gray-700">
                  <span className={`w-2 h-2 rounded-full flex-shrink-0 ${c.ok ? "bg-emerald-500" : "bg-amber-400"}`} />
                  <span className={c.ok ? "text-gray-800" : "text-gray-500"}>{c.label}</span>
                </li>
              ))}
            </ul>
          </Card>

          {/* Live Template Preview */}
          {templateId === "canva-navy" ? (
            <Card className="overflow-hidden border border-gray-200 shadow-xs bg-white grid grid-cols-12 min-h-[680px]">
              {/* Canva #123652 Navy Sidebar */}
              <aside className="col-span-4 bg-[#123652] text-white p-5 space-y-5 text-xs">
                <div className="space-y-2">
                  <h3 className="text-[11px] font-bold uppercase tracking-widest border-b border-white/25 pb-1">
                    Contact
                  </h3>
                  <div className="space-y-1.5 text-[11px] text-white/90 break-words">
                    {phone.trim() && (
                      <div className="flex items-center gap-1.5"><Phone size={11} className="flex-shrink-0" /> {phone.trim()}</div>
                    )}
                    {email.trim() && (
                      <div className="flex items-center gap-1.5"><Mail size={11} className="flex-shrink-0" /> {email.trim()}</div>
                    )}
                    {location.trim() && (
                      <div className="flex items-center gap-1.5"><MapPin size={11} className="flex-shrink-0" /> {location.trim()}</div>
                    )}
                    {linkedin.trim() && <div className="text-sky-200">{linkedin.trim()}</div>}
                  </div>
                </div>

                {softSkills.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-[11px] font-bold uppercase tracking-widest border-b border-white/25 pb-1">
                      Soft Skills
                    </h3>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-white/90">
                      {softSkills.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {skills.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-[11px] font-bold uppercase tracking-widest border-b border-white/25 pb-1">
                      Hard Skills
                    </h3>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-white/90">
                      {skills.map((s) => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {languages.length > 0 && (
                  <div className="space-y-1.5">
                    <h3 className="text-[11px] font-bold uppercase tracking-widest border-b border-white/25 pb-1">
                      Languages
                    </h3>
                    <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-white/90">
                      {languages.map((l) => (
                        <li key={l}>{l}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </aside>

              {/* Main Right Column */}
              <div className="col-span-8 p-6 space-y-4 text-gray-900">
                <div>
                  <h2 className="text-xl font-extrabold uppercase tracking-tight text-[#123652]">
                    {fullName.trim() || "YOUR FULL NAME"}
                  </h2>
                  {(headline.trim() || targetRole.trim()) && (
                    <p className="text-xs font-semibold uppercase tracking-wider text-gray-600 mt-0.5">
                      {headline.trim() || targetRole.trim()}
                    </p>
                  )}
                  <div className="h-0.5 w-10 bg-[#123652] mt-2" />
                </div>

                {summary.trim() && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#123652] border-b border-[#123652]/30 pb-1 mb-1.5">
                      Career Objective
                    </h3>
                    <p className="text-xs text-gray-700 leading-relaxed">{summary.trim()}</p>
                  </div>
                )}

                {validEdus.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#123652] border-b border-[#123652]/30 pb-1 mb-1.5">
                      Education
                    </h3>
                    <div className="space-y-2">
                      {validEdus.map((edu, i) => (
                        <div key={i} className="text-xs">
                          <div className="flex justify-between font-bold text-gray-900">
                            <span>{edu.institution.trim() || edu.degree.trim()}</span>
                            <span>{edu.year.trim()}</span>
                          </div>
                          <ul className="list-disc pl-4 text-gray-700">
                            {edu.degree.trim() && <li>{edu.degree.trim()}</li>}
                            {edu.score.trim() && <li>{edu.score.trim()}</li>}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {(validExps.length > 0 || validInterns.length > 0) && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#123652] border-b border-[#123652]/30 pb-1 mb-1.5">
                      Experience &amp; Internships
                    </h3>
                    <div className="space-y-2.5 text-xs">
                      {[...validInterns, ...validExps].map((exp, i) => (
                        <div key={i}>
                          <div className="flex justify-between font-bold text-gray-900">
                            <span>{[exp.role.trim(), exp.company.trim()].filter(Boolean).join(" — ")}</span>
                            <span className="font-normal text-gray-500">{exp.period.trim()}</span>
                          </div>
                          <ul className="list-disc pl-4 text-gray-700">
                            {exp.bulletsText.split(/\r?\n/).map((b) => b.replace(/^[•\-*]\s*/, "").trim()).filter(Boolean).map((b, bi) => (
                              <li key={bi}>{b}</li>
                            ))}
                          </ul>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {validProjs.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#123652] border-b border-[#123652]/30 pb-1 mb-1.5">
                      Projects
                    </h3>
                    <div className="space-y-2 text-xs">
                      {validProjs.map((p, i) => (
                        <div key={i}>
                          <strong className="text-gray-900">{p.name.trim()}</strong>
                          {p.link.trim() && <span className="text-[#123652]"> · {p.link.trim()}</span>}
                          {p.description.trim() && <p className="text-gray-700 mt-0.5 leading-relaxed">{p.description.trim()}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {certifications.length > 0 && (
                  <div>
                    <h3 className="text-xs font-bold uppercase tracking-wider text-[#123652] border-b border-[#123652]/30 pb-1 mb-1.5">
                      Certifications
                    </h3>
                    <ul className="list-disc pl-4 text-xs text-gray-700">
                      {certifications.map((c) => <li key={c}>{c}</li>)}
                    </ul>
                  </div>
                )}
              </div>
            </Card>
          ) : (
            <Card className="p-7 bg-white border border-gray-200 shadow-xs text-gray-900 space-y-4">
              <div
                className={
                  templateId === "modern-cerulean"
                    ? "bg-[#0369A1] text-white -m-7 mb-2 p-6 rounded-t-xl"
                    : "border-b-2 pb-3"
                }
                style={templateId === "modern-cerulean" ? undefined : { borderColor: activeTemplate.accent }}
              >
                <h2 className="text-xl font-extrabold tracking-tight">
                  {fullName.trim() || "Your Full Name"}
                </h2>
                {(headline.trim() || targetRole.trim()) && (
                  <p
                    className={`text-sm font-semibold mt-0.5 ${templateId === "modern-cerulean" ? "text-sky-100" : ""}`}
                    style={templateId === "modern-cerulean" ? undefined : { color: activeTemplate.accent }}
                  >
                    {headline.trim() || targetRole.trim()}
                  </p>
                )}
                <p className={`text-xs mt-1 break-words ${templateId === "modern-cerulean" ? "text-white/90" : "text-gray-600"}`}>
                  {[email, phone, location, linkedin, portfolio].filter((v) => v.trim()).join("  |  ") ||
                    "email@domain.com  |  +91 98765 43210  |  City"}
                </p>
              </div>

              {summary.trim() && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Professional Summary
                  </h3>
                  <p className="text-xs text-gray-700 leading-relaxed whitespace-pre-line">{summary.trim()}</p>
                </div>
              )}

              {templateId === "campus-fresher" && validEdus.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Education
                  </h3>
                  <div className="space-y-1.5">
                    {validEdus.map((edu, idx) => (
                      <div key={idx} className="flex flex-wrap items-baseline justify-between gap-1 text-xs">
                        <strong className="text-gray-900">{[edu.degree.trim(), edu.institution.trim()].filter(Boolean).join(" — ")}</strong>
                        <span className="text-[11px] text-gray-500">{[edu.year.trim(), edu.score.trim()].filter(Boolean).join(" | ")}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {skills.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Core Skills
                  </h3>
                  <p className="text-xs text-gray-700 leading-relaxed">
                    {skills.join(", ")}
                    {softSkills.length > 0 ? ` · Soft Skills: ${softSkills.join(", ")}` : ""}
                  </p>
                </div>
              )}

              {(validInterns.length > 0 || validExps.length > 0) && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-2">
                    {validInterns.length > 0 ? "Internships & Experience" : "Work Experience"}
                  </h3>
                  <div className="space-y-3">
                    {[...validInterns, ...validExps].map((exp, idx) => (
                      <div key={idx}>
                        <div className="flex flex-wrap items-baseline justify-between gap-1">
                          <strong className="text-xs text-gray-900">{[exp.role.trim(), exp.company.trim()].filter(Boolean).join(" — ")}</strong>
                          <span className="text-[11px] text-gray-500">{[exp.location.trim(), exp.period.trim()].filter(Boolean).join(" | ")}</span>
                        </div>
                        <ul className="list-disc pl-4 mt-1 space-y-0.5 text-xs text-gray-700">
                          {exp.bulletsText.split(/\r?\n/).map((b) => b.replace(/^[•\-*]\s*/, "").trim()).filter(Boolean).map((b, bIdx) => (
                            <li key={bIdx}>{b}</li>
                          ))}
                        </ul>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {validProjs.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Projects
                  </h3>
                  <div className="space-y-1.5 text-xs text-gray-700">
                    {validProjs.map((p, idx) => (
                      <div key={idx}>
                        <strong className="text-gray-900">{p.name.trim()}</strong>
                        {p.link.trim() && <span className="text-gray-500"> ({p.link.trim()})</span>}
                        {p.description.trim() && <p className="text-gray-700">{p.description.trim()}</p>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {templateId !== "campus-fresher" && validEdus.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Education
                  </h3>
                  <div className="space-y-1.5">
                    {validEdus.map((edu, idx) => (
                      <div key={idx} className="flex flex-wrap items-baseline justify-between gap-1 text-xs">
                        <strong className="text-gray-900">{[edu.degree.trim(), edu.institution.trim()].filter(Boolean).join(" — ")}</strong>
                        <span className="text-[11px] text-gray-500">{[edu.year.trim(), edu.score.trim()].filter(Boolean).join(" | ")}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(certifications.length > 0 || languages.length > 0) && (
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-gray-900 border-b border-gray-200 pb-1 mb-1.5">
                    Certifications &amp; Languages
                  </h3>
                  <p className="text-xs text-gray-700">
                    {certifications.length > 0 ? `Certifications: ${certifications.join(", ")}` : ""}
                    {certifications.length > 0 && languages.length > 0 ? "  |  " : ""}
                    {languages.length > 0 ? `Languages: ${languages.join(", ")}` : ""}
                  </p>
                </div>
              )}
            </Card>
          )}
        </div>
      </div>

      {toast && (
        <div className="toast print:hidden">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>
            ×
          </Button>
        </div>
      )}
    </div>
  )
}

import { useCallback, useEffect, useState, type FormEvent } from "react"
import { EcosystemExtensionsPanel } from "../components/EcosystemExtensionsPanel"
import {
  Award,
  BarChart3,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  GraduationCap,
  Plus,
  RefreshCw,
  ShieldCheck,
  Upload,
  Users,
} from "lucide-react"
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui"
import { apiClient } from "../lib/apiClient"
import { useAuth } from "../context/AuthContext"

type CollegeTab =
  | "overview"
  | "cohorts"
  | "consent"
  | "drives"
  | "interviews"
  | "analytics"
  | "alumni"

interface CollegeProfile {
  id: string
  institutionName: string
  accreditation?: string
  city?: string
  website?: string
  placementOfficerName?: string
  placementOfficerEmail?: string
  contactPhone?: string
  defaultConsentPolicy?: string
}

interface StudentRow {
  id: string
  name: string
  email: string
  branch?: string
  cgpa?: number
  skills?: string[]
  consentStatus: "PENDING" | "GRANTED" | "REVOKED"
  placementStatus?: "SEEKING" | "INTERVIEWING" | "OFFERED" | "PLACED"
  offerCompany?: string
  offerCtc?: string
}

interface BatchRecord {
  id: string
  name: string
  program?: string
  graduationYear?: number
  coordinator?: string
  targetRoles?: string
  students: StudentRow[]
}

interface DriveRecord {
  id: string
  title: string
  company: string
  role: string
  batchName?: string
  date: string
  mode: string
  venue?: string
  minCgpa?: number
  packageLpa?: string
  eligibleCount?: number
  status: string
}

interface AlumniRecord {
  id: string
  name: string
  email: string
  graduationYear: number
  company?: string
  role?: string
  location?: string
  willingToMentor?: boolean
  referralOpen?: boolean
}

interface VacancyRecord {
  id: string
  title: string
  company: string
  location: string
  workMode: string
  salaryDisplay: string
  type: string
}

interface CollegeOverviewResponse {
  profile: CollegeProfile | null
  batches: BatchRecord[]
  drives: DriveRecord[]
  alumni: AlumniRecord[]
  activeVacancies: VacancyRecord[]
  analytics: {
    totalBatches: number
    totalStudents: number
    consentedStudents: number
    pendingConsent: number
    placedStudents: number
    offeredStudents: number
    placementRate: number
    totalDrives: number
    totalAlumni: number
    mentorsCount: number
  }
}

const TABS: Array<{ id: CollegeTab; label: string; icon: typeof GraduationCap }> = [
  { id: "overview", label: "Overview & Registration", icon: GraduationCap },
  { id: "cohorts", label: "Cohorts & Bulk Import", icon: Users },
  { id: "consent", label: "Consent & Privacy", icon: ShieldCheck },
  { id: "drives", label: "Campus Drives & Vacancies", icon: Briefcase },
  { id: "interviews", label: "Interview Schedule", icon: CalendarDays },
  { id: "analytics", label: "Offers & Analytics", icon: BarChart3 },
  { id: "alumni", label: "Alumni", icon: Award },
]

export function CollegePortalPage() {
  const { user } = useAuth()
  const [tab, setTab] = useState<CollegeTab>("overview")
  const [data, setData] = useState<CollegeOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Profile form
  const [institutionName, setInstitutionName] = useState("")
  const [accreditation, setAccreditation] = useState("NAAC A+")
  const [city, setCity] = useState("Bengaluru")
  const [website, setWebsite] = useState("")
  const [officerName, setOfficerName] = useState(user?.fullName || "")
  const [officerEmail, setOfficerEmail] = useState(user?.email || "")
  const [contactPhone, setContactPhone] = useState("")
  const [consentPolicy, setConsentPolicy] = useState("OPT_IN_REQUIRED")

  // Batch modal
  const [batchModalOpen, setBatchModalOpen] = useState(false)
  const [batchName, setBatchName] = useState("")
  const [batchProgram, setBatchProgram] = useState("B.Tech Computer Science")
  const [batchYear, setBatchYear] = useState("2026")
  const [batchCoordinator, setBatchCoordinator] = useState("")

  // Roster import state
  const [selectedBatchId, setSelectedBatchId] = useState("")
  const [rosterCsv, setRosterCsv] = useState(
    "Aarav Sharma, aarav.sharma@college.edu, CSE, 8.6, Java|React|SQL\nAnanya Rao, ananya.rao@college.edu, ECE, 8.9, Python|ML|FastAPI",
  )

  // Drive modal
  const [driveModalOpen, setDriveModalOpen] = useState(false)
  const [driveTitle, setDriveTitle] = useState("")
  const [driveCompany, setDriveCompany] = useState("")
  const [driveRole, setDriveRole] = useState("")
  const [driveBatchId, setDriveBatchId] = useState("")
  const [driveDate, setDriveDate] = useState(new Date().toISOString().slice(0, 10))
  const [driveMode, setDriveMode] = useState("ON_CAMPUS")
  const [driveVenue, setDriveVenue] = useState("Main Placement Hall")
  const [driveMinCgpa, setDriveMinCgpa] = useState("7.0")
  const [drivePackage, setDrivePackage] = useState("10-14 LPA")

  // Alumni modal
  const [alumniModalOpen, setAlumniModalOpen] = useState(false)
  const [almName, setAlmName] = useState("")
  const [almEmail, setAlmEmail] = useState("")
  const [almYear, setAlmYear] = useState("2023")
  const [almCompany, setAlmCompany] = useState("")
  const [almRole, setAlmRole] = useState("")
  const [almLocation, setAlmLocation] = useState("Bengaluru")
  const [almMentor, setAlmMentor] = useState(true)
  const [almReferral, setAlmReferral] = useState(true)

  const loadOverview = useCallback(async () => {
    setLoading(true)
    setError(null)
    const res = await apiClient<CollegeOverviewResponse>("/api/ecosystem/college/overview")
    if (res.ok && res.data) {
      setData(res.data)
      if (res.data.profile) {
        const p = res.data.profile
        setInstitutionName(p.institutionName || "")
        setAccreditation(p.accreditation || "NAAC A+")
        setCity(p.city || "Bengaluru")
        setWebsite(p.website || "")
        setOfficerName(p.placementOfficerName || user?.fullName || "")
        setOfficerEmail(p.placementOfficerEmail || user?.email || "")
        setContactPhone(p.contactPhone || "")
        setConsentPolicy(p.defaultConsentPolicy || "OPT_IN_REQUIRED")
      }
      if (res.data.batches.length > 0) {
        setSelectedBatchId((prev) => prev || res.data!.batches[0].id)
        setDriveBatchId((prev) => prev || res.data!.batches[0].id)
      }
    } else {
      setError(res.error || "Unable to load college portal")
    }
    setLoading(false)
  }, [user?.email, user?.fullName])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  const flash = (msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice(null), 4000)
  }

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const res = await apiClient("/api/ecosystem/college/register", {
      method: "POST",
      body: {
        institutionName: institutionName.trim(),
        accreditation: accreditation.trim(),
        city: city.trim(),
        website: website.trim(),
        placementOfficerName: officerName.trim(),
        placementOfficerEmail: officerEmail.trim(),
        contactPhone: contactPhone.trim(),
        defaultConsentPolicy: consentPolicy,
      },
    })
    setSaving(false)
    if (res.ok) {
      flash("Institution profile saved.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to save institution profile")
    }
  }

  const createBatch = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const res = await apiClient("/api/ecosystem/college/batches", {
      method: "POST",
      body: {
        name: batchName.trim(),
        program: batchProgram.trim(),
        graduationYear: Number(batchYear) || 2026,
        coordinator: batchCoordinator.trim(),
      },
    })
    setSaving(false)
    if (res.ok) {
      setBatchModalOpen(false)
      setBatchName("")
      setBatchCoordinator("")
      flash("Cohort batch created.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to create batch")
    }
  }

  const importRoster = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedBatchId) {
      setError("Create or select a cohort batch first.")
      return
    }
    const students = rosterCsv
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((line) => {
        const [name, email, branch, cgpaRaw, skillsRaw] = line.split(",").map((s) => s.trim())
        return {
          name: name || "Student",
          email: email || "",
          branch: branch || "CSE",
          cgpa: Number(cgpaRaw) || 7.5,
          skills: skillsRaw ? skillsRaw.split("|").map((s) => s.trim()).filter(Boolean) : [],
          consentStatus: "PENDING" as const,
        }
      })
      .filter((s) => s.email.includes("@"))

    if (students.length === 0) {
      setError("No valid student rows found. Format: Name, email, Branch, CGPA, Skill1|Skill2")
      return
    }
    setSaving(true)
    setError(null)
    const res = await apiClient<{ importedCount: number; skippedDuplicates: number }>(
      "/api/ecosystem/college/roster/import",
      {
        method: "POST",
        body: { batchId: selectedBatchId, students },
      },
    )
    setSaving(false)
    if (res.ok && res.data) {
      flash(
        `Imported ${res.data.importedCount} students (${res.data.skippedDuplicates} duplicates skipped).`,
      )
      await loadOverview()
    } else {
      setError(res.error || "Roster import failed")
    }
  }

  const updateStudent = async (
    batchId: string,
    studentId: string,
    patch: {
      consentStatus: "PENDING" | "GRANTED" | "REVOKED"
      placementStatus?: "SEEKING" | "INTERVIEWING" | "OFFERED" | "PLACED"
    },
  ) => {
    setSaving(true)
    setError(null)
    const res = await apiClient(`/api/ecosystem/college/consent/${studentId}`, {
      method: "PATCH",
      body: { batchId, ...patch },
    })
    setSaving(false)
    if (res.ok) {
      flash("Student privacy/placement status updated.")
      await loadOverview()
    } else {
      setError(res.error || "Update failed")
    }
  }

  const createDrive = async (e: FormEvent) => {
    e.preventDefault()
    const batch = data?.batches.find((b) => b.id === driveBatchId)
    setSaving(true)
    setError(null)
    const res = await apiClient("/api/ecosystem/college/drives", {
      method: "POST",
      body: {
        title: driveTitle.trim(),
        company: driveCompany.trim(),
        role: driveRole.trim(),
        batchId: driveBatchId,
        batchName: batch?.name || "All Eligible Batches",
        date: driveDate,
        mode: driveMode,
        venue: driveVenue.trim(),
        minCgpa: Number(driveMinCgpa) || 6.5,
        packageLpa: drivePackage.trim(),
      },
    })
    setSaving(false)
    if (res.ok) {
      setDriveModalOpen(false)
      setDriveTitle("")
      setDriveCompany("")
      setDriveRole("")
      flash("Campus drive scheduled.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to create drive")
    }
  }

  const addAlumni = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const res = await apiClient("/api/ecosystem/college/alumni", {
      method: "POST",
      body: {
        name: almName.trim(),
        email: almEmail.trim(),
        graduationYear: Number(almYear) || 2023,
        company: almCompany.trim(),
        role: almRole.trim(),
        location: almLocation.trim(),
        willingToMentor: almMentor,
        referralOpen: almReferral,
      },
    })
    setSaving(false)
    if (res.ok) {
      setAlumniModalOpen(false)
      setAlmName("")
      setAlmEmail("")
      setAlmCompany("")
      setAlmRole("")
      flash("Alumni record added.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to add alumni")
    }
  }

  const allStudents = (data?.batches || []).flatMap((b) =>
    b.students.map((s) => ({ ...s, batchId: b.id, batchName: b.name })),
  )
  const analytics = data?.analytics

  return (
    <div className="space-y-6 p-4 sm:p-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-[var(--ink)]">
              College & Training Institute Portal
            </h1>
            <Badge tone="blue">Campus OS</Badge>
          </div>
          <p className="text-sm text-[var(--muted)] mt-1">
            Enroll student cohorts, enforce consent & privacy, schedule campus drives, and track placements & alumni.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => void loadOverview()} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
          </Button>
          <Button onClick={() => setDriveModalOpen(true)}>
            <Plus size={14} /> Schedule Drive
          </Button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          {error}
        </div>
      )}
      {notice && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 size={16} /> {notice}
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Total Students</p>
          <p className="text-2xl font-extrabold mt-1">{analytics?.totalStudents ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Consent Granted</p>
          <p className="text-2xl font-extrabold mt-1">{analytics?.consentedStudents ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Active Drives</p>
          <p className="text-2xl font-extrabold mt-1">{analytics?.totalDrives ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Placement Rate</p>
          <p className="text-2xl font-extrabold mt-1">{analytics?.placementRate ?? 0}%</p>
        </Card>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-[var(--border)] pb-2">
        {TABS.map((item) => {
          const Icon = item.icon
          const active = tab === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                active
                  ? "bg-blue-600 text-white"
                  : "bg-[var(--surface)] text-[var(--muted)] hover:text-[var(--ink)] border border-[var(--border)]"
              }`}
            >
              <Icon size={14} /> {item.label}
            </button>
          )
        })}
      </div>

      {tab === "overview" && (
        <Card className="p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Institution Registration</h2>
              <p className="text-xs text-[var(--muted)]">
                Configure your placement cell details and student consent defaults.
              </p>
            </div>
            <Badge tone={data?.profile ? "green" : "amber"}>
              {data?.profile ? "Verified" : "Setup Pending"}
            </Badge>
          </div>
          <form onSubmit={saveProfile} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="space-y-1 text-xs font-semibold">
              Institution Name *
              <Input
                value={institutionName}
                onChange={(e) => setInstitutionName(e.target.value)}
                placeholder="National Institute of Technology"
                required
              />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Accreditation
              <Input value={accreditation} onChange={(e) => setAccreditation(e.target.value)} />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Placement Officer Name *
              <Input value={officerName} onChange={(e) => setOfficerName(e.target.value)} required />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Placement Officer Email *
              <Input
                type="email"
                value={officerEmail}
                onChange={(e) => setOfficerEmail(e.target.value)}
                required
              />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              City
              <Input value={city} onChange={(e) => setCity(e.target.value)} />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Website
              <Input value={website} onChange={(e) => setWebsite(e.target.value)} />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Default Consent Policy
              <Select value={consentPolicy} onChange={(e) => setConsentPolicy(e.target.value)}>
                <option value="OPT_IN_REQUIRED">Explicit Opt-In Required</option>
                <option value="BATCH_VERIFIED">Batch Verified</option>
                <option value="RESTRICTED">Restricted (Manual Approval)</option>
              </Select>
            </label>
            <div className="flex items-end">
              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save Institution Profile"}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {tab === "cohorts" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Cohorts / Batches</h2>
              <Button onClick={() => setBatchModalOpen(true)}>
                <Plus size={14} /> New Batch
              </Button>
            </div>
            {!data?.batches.length ? (
              <p className="text-sm text-[var(--muted)] py-6 text-center">
                Create a cohort batch first to import students.
              </p>
            ) : (
              <div className="space-y-2">
                {data.batches.map((b) => (
                  <div
                    key={b.id}
                    className="rounded-lg border border-[var(--border)] p-3 flex items-center justify-between"
                  >
                    <div>
                      <p className="font-semibold text-sm">{b.name}</p>
                      <p className="text-xs text-[var(--muted)]">
                        {b.program} · Class of {b.graduationYear}
                      </p>
                    </div>
                    <Badge tone="blue">{b.students.length} students</Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-6 space-y-4">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Upload size={18} /> Bulk Student Roster Import
            </h2>
            <p className="text-xs text-[var(--muted)]">
              Format per line: <code>Name, email, Branch, CGPA, Skill1|Skill2</code>
            </p>
            <form onSubmit={importRoster} className="space-y-3">
              <label className="block text-xs font-semibold space-y-1">
                Target Cohort Batch
                <Select
                  value={selectedBatchId}
                  onChange={(e) => setSelectedBatchId(e.target.value)}
                >
                  <option value="">Select batch...</option>
                  {data?.batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.graduationYear})
                    </option>
                  ))}
                </Select>
              </label>
              <textarea
                aria-label="Student roster CSV"
                className="w-full min-h-[140px] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs font-mono"
                value={rosterCsv}
                onChange={(e) => setRosterCsv(e.target.value)}
              />
              <Button type="submit" disabled={saving}>
                {saving ? "Importing..." : "Import Students"}
              </Button>
            </form>
          </Card>
        </div>
      )}

      {tab === "consent" && (
        <Card className="p-6 space-y-4">
          <div>
            <h2 className="text-lg font-bold">Student Consent & Privacy Controls</h2>
            <p className="text-xs text-[var(--muted)]">
              Only students with GRANTED consent are counted as eligible for campus drives.
            </p>
          </div>
          {!allStudents.length ? (
            <p className="text-sm text-[var(--muted)] py-6 text-center">
              Import students in the Cohorts tab to manage consent.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted)]">
                    <th className="py-2 pr-3">Student</th>
                    <th className="py-2 pr-3">Batch / Branch</th>
                    <th className="py-2 pr-3">CGPA</th>
                    <th className="py-2 pr-3">Consent</th>
                    <th className="py-2">Placement</th>
                  </tr>
                </thead>
                <tbody>
                  {allStudents.map((s) => (
                    <tr key={s.id} className="border-b border-[var(--border)]">
                      <td className="py-3 pr-3">
                        <p className="font-semibold">{s.name}</p>
                        <p className="text-xs text-[var(--muted)]">{s.email}</p>
                      </td>
                      <td className="py-3 pr-3 text-xs text-[var(--muted)]">
                        {s.batchName} · {s.branch}
                      </td>
                      <td className="py-3 pr-3">{s.cgpa ?? "-"}</td>
                      <td className="py-3 pr-3">
                        <Select
                          value={s.consentStatus}
                          onChange={(e) =>
                            void updateStudent(s.batchId, s.id, {
                              consentStatus: e.target.value as StudentRow["consentStatus"],
                            })
                          }
                        >
                          <option value="PENDING">PENDING</option>
                          <option value="GRANTED">GRANTED</option>
                          <option value="REVOKED">REVOKED</option>
                        </Select>
                      </td>
                      <td className="py-3">
                        <Select
                          value={s.placementStatus || "SEEKING"}
                          onChange={(e) =>
                            void updateStudent(s.batchId, s.id, {
                              consentStatus: s.consentStatus,
                              placementStatus: e.target.value as StudentRow["placementStatus"],
                            })
                          }
                        >
                          <option value="SEEKING">SEEKING</option>
                          <option value="INTERVIEWING">INTERVIEWING</option>
                          <option value="OFFERED">OFFERED</option>
                          <option value="PLACED">PLACED</option>
                        </Select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === "drives" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Campus Drives</h2>
              <Button onClick={() => setDriveModalOpen(true)}>
                <Plus size={14} /> Add Drive
              </Button>
            </div>
            {!data?.drives.length ? (
              <p className="text-sm text-[var(--muted)] py-6 text-center">
                No campus drives scheduled yet.
              </p>
            ) : (
              <div className="space-y-2">
                {data.drives.map((d) => (
                  <div key={d.id} className="rounded-lg border border-[var(--border)] p-3 space-y-1">
                    <div className="flex items-center justify-between">
                      <p className="font-semibold text-sm">{d.title}</p>
                      <Badge tone="green">{d.status}</Badge>
                    </div>
                    <p className="text-xs text-[var(--muted)]">
                      {d.company} · {d.role} · {d.packageLpa || "TBD"}
                    </p>
                    <p className="text-xs text-[var(--muted)]">
                      {d.date} · {d.mode} · Min CGPA {d.minCgpa ?? 6.5} · Eligible: {d.eligibleCount ?? 0}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-6 space-y-4">
            <h2 className="text-lg font-bold">Active Platform Vacancies</h2>
            {!data?.activeVacancies.length ? (
              <p className="text-sm text-[var(--muted)] py-6 text-center">
                No active vacancies available right now.
              </p>
            ) : (
              <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                {data.activeVacancies.map((v) => (
                  <div key={v.id} className="rounded-lg border border-[var(--border)] p-3">
                    <p className="font-semibold text-sm">{v.title}</p>
                    <p className="text-xs text-[var(--muted)]">
                      {v.company} · {v.location} · {v.workMode}
                      {v.salaryDisplay ? ` · ${v.salaryDisplay}` : ""}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "interviews" && (
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-bold">Campus Drive Interview Schedule</h2>
          {!data?.drives.length ? (
            <p className="text-sm text-[var(--muted)] py-6 text-center">
              Schedule a campus drive to populate your interview calendar.
            </p>
          ) : (
            <div className="space-y-2">
              {data.drives.map((d) => (
                <div
                  key={d.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border)] p-3"
                >
                  <div>
                    <p className="font-semibold text-sm">
                      {d.company} — {d.role}
                    </p>
                    <p className="text-xs text-[var(--muted)]">
                      {d.batchName} · Venue: {d.venue || "Online"}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone="blue">{d.date}</Badge>
                    <Badge tone="purple">{d.mode}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {tab === "analytics" && (
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-bold">Offers & Placement Analytics</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <div className="rounded-lg border border-[var(--border)] p-3">
              <p className="text-xs text-[var(--muted)]">Total Students</p>
              <p className="text-xl font-bold">{analytics?.totalStudents ?? 0}</p>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <p className="text-xs text-[var(--muted)]">Pending Consent</p>
              <p className="text-xl font-bold">{analytics?.pendingConsent ?? 0}</p>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <p className="text-xs text-[var(--muted)]">Offered</p>
              <p className="text-xl font-bold">{analytics?.offeredStudents ?? 0}</p>
            </div>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <p className="text-xs text-[var(--muted)]">Placed</p>
              <p className="text-xl font-bold">{analytics?.placedStudents ?? 0}</p>
            </div>
          </div>
          <div className="space-y-1 pt-2">
            <div className="flex justify-between text-xs font-semibold">
              <span>Overall Placement Rate</span>
              <span>{analytics?.placementRate ?? 0}%</span>
            </div>
            <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden">
              <div
                className="h-full bg-emerald-600 rounded-full transition-all"
                style={{ width: `${analytics?.placementRate ?? 0}%` }}
              />
            </div>
          </div>
        </Card>
      )}

      {tab === "alumni" && (
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Alumni Directory</h2>
              <p className="text-xs text-[var(--muted)]">
                {analytics?.mentorsCount ?? 0} alumni open to mentoring current batches.
              </p>
            </div>
            <Button onClick={() => setAlumniModalOpen(true)}>
              <Plus size={14} /> Add Alumni
            </Button>
          </div>
          {!data?.alumni.length ? (
            <p className="text-sm text-[var(--muted)] py-6 text-center">
              No alumni records added yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {data.alumni.map((a) => (
                <div key={a.id} className="rounded-lg border border-[var(--border)] p-3 space-y-1">
                  <div className="flex items-center justify-between">
                    <p className="font-semibold text-sm">{a.name}</p>
                    <Badge tone="neutral">Class of {a.graduationYear}</Badge>
                  </div>
                  <p className="text-xs text-[var(--muted)]">
                    {a.role || "Alumni"} @ {a.company || "-"} · {a.location || "-"}
                  </p>
                  <div className="flex gap-2 pt-1">
                    {a.willingToMentor && <Badge tone="green">Mentor</Badge>}
                    {a.referralOpen && <Badge tone="blue">Open to Refer</Badge>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Modals */}
      <Modal open={batchModalOpen} onClose={() => setBatchModalOpen(false)} title="Create Cohort Batch">
        <form onSubmit={createBatch} className="space-y-3">
          <label className="block text-xs font-semibold space-y-1">
            Batch Name *
            <Input
              value={batchName}
              onChange={(e) => setBatchName(e.target.value)}
              placeholder="B.Tech CSE 2026"
              required
            />
          </label>
          <label className="block text-xs font-semibold space-y-1">
            Program
            <Input value={batchProgram} onChange={(e) => setBatchProgram(e.target.value)} />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Graduation Year
              <Input
                type="number"
                value={batchYear}
                onChange={(e) => setBatchYear(e.target.value)}
              />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Coordinator
              <Input
                value={batchCoordinator}
                onChange={(e) => setBatchCoordinator(e.target.value)}
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setBatchModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              Create Batch
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={driveModalOpen} onClose={() => setDriveModalOpen(false)} title="Schedule Campus Drive">
        <form onSubmit={createDrive} className="space-y-3">
          <label className="block text-xs font-semibold space-y-1">
            Drive Title *
            <Input
              value={driveTitle}
              onChange={(e) => setDriveTitle(e.target.value)}
              placeholder="Summer Hiring Drive 2026"
              required
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Company *
              <Input value={driveCompany} onChange={(e) => setDriveCompany(e.target.value)} required />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Role *
              <Input value={driveRole} onChange={(e) => setDriveRole(e.target.value)} required />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Target Batch
              <Select value={driveBatchId} onChange={(e) => setDriveBatchId(e.target.value)}>
                <option value="">All Eligible Batches</option>
                {data?.batches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Date *
              <Input
                type="date"
                value={driveDate}
                onChange={(e) => setDriveDate(e.target.value)}
                required
              />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Mode
              <Select value={driveMode} onChange={(e) => setDriveMode(e.target.value)}>
                <option value="ON_CAMPUS">On Campus</option>
                <option value="ONLINE">Online</option>
                <option value="HYBRID">Hybrid</option>
              </Select>
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Min CGPA
              <Input
                type="number"
                step="0.1"
                value={driveMinCgpa}
                onChange={(e) => setDriveMinCgpa(e.target.value)}
              />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Package
              <Input value={drivePackage} onChange={(e) => setDrivePackage(e.target.value)} />
            </label>
          </div>
          <label className="block text-xs font-semibold space-y-1">
            Venue / Meeting Link
            <Input value={driveVenue} onChange={(e) => setDriveVenue(e.target.value)} />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setDriveModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              Schedule Drive
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={alumniModalOpen} onClose={() => setAlumniModalOpen(false)} title="Add Alumni Record">
        <form onSubmit={addAlumni} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Full Name *
              <Input value={almName} onChange={(e) => setAlmName(e.target.value)} required />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Email *
              <Input
                type="email"
                value={almEmail}
                onChange={(e) => setAlmEmail(e.target.value)}
                required
              />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Grad Year
              <Input
                type="number"
                value={almYear}
                onChange={(e) => setAlmYear(e.target.value)}
              />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Company
              <Input value={almCompany} onChange={(e) => setAlmCompany(e.target.value)} />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Role
              <Input value={almRole} onChange={(e) => setAlmRole(e.target.value)} />
            </label>
          </div>
          <label className="block text-xs font-semibold space-y-1">
            Location
            <Input value={almLocation} onChange={(e) => setAlmLocation(e.target.value)} />
          </label>
          <div className="flex gap-4 text-xs font-medium">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={almMentor}
                onChange={(e) => setAlmMentor(e.target.checked)}
              />
              Willing to Mentor
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={almReferral}
                onChange={(e) => setAlmReferral(e.target.checked)}
              />
              Open to Referrals
            </label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setAlumniModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              Save Alumni
            </Button>
          </div>
        </form>
      </Modal>
      <EcosystemExtensionsPanel portal="college" />
    </div>
  )
}

export default CollegePortalPage

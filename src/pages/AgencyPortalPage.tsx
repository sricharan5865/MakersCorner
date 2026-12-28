import { useCallback, useEffect, useState, type FormEvent } from "react"
import { EcosystemExtensionsPanel } from "../components/EcosystemExtensionsPanel"
import {
  BarChart3,
  Briefcase,
  Building2,
  CheckCircle2,
  FileSpreadsheet,
  Lock,
  Plus,
  RefreshCw,
  ShieldCheck,
  Upload,
  Users,
} from "lucide-react"
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui"
import { apiClient } from "../lib/apiClient"
import { useAuth } from "../context/AuthContext"

type AgencyTab =
  | "overview"
  | "clients"
  | "jobs"
  | "submissions"
  | "permissions"
  | "analytics"

interface SharingPermissions {
  shareCandidatePhone: boolean
  shareCandidateEmail: boolean
  allowClientDirectContact: boolean
  requireCandidateConsent: boolean
  anonymizeUntilShortlist: boolean
}

interface AgencyProfile {
  id: string
  agencyName: string
  website?: string
  specialization?: string
  locations?: string
  contactEmail?: string
  contactPhone?: string
  registrationNumber?: string
  sharingPermissions?: SharingPermissions
  status?: string
  updatedAt?: string
}

interface AgencyClient {
  id: string
  name: string
  industry?: string
  contactName?: string
  contactEmail?: string
  feePercentage?: number
  slaDays?: number
  status?: string
  notes?: string
  createdAt?: string
}

interface AgencySubmission {
  id: string
  clientId: string
  clientName?: string
  jobTitle: string
  candidateName: string
  candidateEmail: string
  candidatePhone?: string
  expectedCtc?: string
  noticePeriod?: string
  matchScore?: number
  stage: string
  feeAmount?: number
  notes?: string
  consentConfirmed?: boolean
  createdAt?: string
}

interface BatchJob {
  id: string
  clientName?: string
  title: string
  department?: string
  location?: string
  workMode?: string
  salaryDisplay?: string
  openings?: number
  skills?: string[]
  status: string
  linkedJobId?: string | null
  createdAt?: string
}

interface AgencyOverviewResponse {
  profile: AgencyProfile | null
  clients: AgencyClient[]
  submissions: AgencySubmission[]
  batchJobs: BatchJob[]
  analytics: {
    totalClients: number
    activeClients: number
    totalSubmissions: number
    totalPlacements: number
    conversionRate: number
    totalProjectedFees: number
    batchJobsCount: number
    liveOrgJobsCount: number
    stageCounts: Record<string, number>
    canCreateLiveJobs: boolean
  }
}

const DEFAULT_PERMISSIONS: SharingPermissions = {
  shareCandidatePhone: false,
  shareCandidateEmail: true,
  allowClientDirectContact: false,
  requireCandidateConsent: true,
  anonymizeUntilShortlist: false,
}

const STAGES = ["SUBMITTED", "SHORTLISTED", "INTERVIEW", "OFFERED", "PLACED", "REJECTED"] as const

const STAGE_TONE: Record<string, "neutral" | "blue" | "green" | "amber" | "purple" | "red"> = {
  SUBMITTED: "neutral",
  SHORTLISTED: "blue",
  INTERVIEW: "purple",
  OFFERED: "amber",
  PLACED: "green",
  REJECTED: "red",
}

const TABS: Array<{ id: AgencyTab; label: string; icon: typeof Building2 }> = [
  { id: "overview", label: "Overview & Registration", icon: Building2 },
  { id: "clients", label: "Clients", icon: Users },
  { id: "jobs", label: "Job Postings & Bulk Upload", icon: FileSpreadsheet },
  { id: "submissions", label: "Submissions & Pipeline", icon: Briefcase },
  { id: "permissions", label: "Sharing Permissions", icon: Lock },
  { id: "analytics", label: "Placement Analytics", icon: BarChart3 },
]

export function AgencyPortalPage() {
  const { user } = useAuth()
  const [tab, setTab] = useState<AgencyTab>("overview")
  const [data, setData] = useState<AgencyOverviewResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Profile form state
  const [agencyName, setAgencyName] = useState("")
  const [website, setWebsite] = useState("")
  const [specialization, setSpecialization] = useState("Technology & Product")
  const [locations, setLocations] = useState("Bengaluru, Remote")
  const [contactEmail, setContactEmail] = useState(user?.email || "")
  const [contactPhone, setContactPhone] = useState("")
  const [registrationNumber, setRegistrationNumber] = useState("")
  const [permissions, setPermissions] = useState<SharingPermissions>(DEFAULT_PERMISSIONS)

  // Client modal
  const [clientModalOpen, setClientModalOpen] = useState(false)
  const [clientName, setClientName] = useState("")
  const [clientIndustry, setClientIndustry] = useState("Technology")
  const [clientContactName, setClientContactName] = useState("")
  const [clientContactEmail, setClientContactEmail] = useState("")
  const [clientFee, setClientFee] = useState("12")
  const [clientSla, setClientSla] = useState("30")
  const [clientNotes, setClientNotes] = useState("")

  // Bulk jobs state
  const [bulkClientId, setBulkClientId] = useState("")
  const [bulkPublishLive, setBulkPublishLive] = useState(false)
  const [bulkCsvText, setBulkCsvText] = useState(
    "Senior Frontend Engineer, Engineering, Bengaluru, Hybrid, 22-30 LPA, React|TypeScript\nBackend Go Engineer, Platform, Remote, Remote, 25-35 LPA, Go|PostgreSQL|Kubernetes",
  )

  // Submission modal
  const [subModalOpen, setSubModalOpen] = useState(false)
  const [subClientId, setSubClientId] = useState("")
  const [subJobTitle, setSubJobTitle] = useState("")
  const [subCandidateName, setSubCandidateName] = useState("")
  const [subCandidateEmail, setSubCandidateEmail] = useState("")
  const [subExpectedCtc, setSubExpectedCtc] = useState("")
  const [subNotice, setSubNotice] = useState("30 days")
  const [subMatch, setSubMatch] = useState("84")
  const [subNotes, setSubNotes] = useState("")

  const loadOverview = useCallback(async () => {
    setLoading(true)
    setError(null)
    const res = await apiClient<AgencyOverviewResponse>("/api/ecosystem/agency/overview")
    if (res.ok && res.data) {
      setData(res.data)
      if (res.data.profile) {
        const p = res.data.profile
        setAgencyName(p.agencyName || "")
        setWebsite(p.website || "")
        setSpecialization(p.specialization || "Technology & Product")
        setLocations(p.locations || "Bengaluru, Remote")
        setContactEmail(p.contactEmail || user?.email || "")
        setContactPhone(p.contactPhone || "")
        setRegistrationNumber(p.registrationNumber || "")
        setPermissions(p.sharingPermissions || DEFAULT_PERMISSIONS)
      }
      if (res.data.clients.length > 0) {
        setBulkClientId((prev) => prev || res.data!.clients[0].id)
        setSubClientId((prev) => prev || res.data!.clients[0].id)
      }
    } else {
      setError(res.error || "Unable to load agency portal")
    }
    setLoading(false)
  }, [user?.email])

  useEffect(() => {
    void loadOverview()
  }, [loadOverview])

  const flash = (msg: string) => {
    setNotice(msg)
    window.setTimeout(() => setNotice(null), 4000)
  }

  const saveProfile = async (e?: FormEvent) => {
    if (e) e.preventDefault()
    if (!agencyName.trim() || !contactEmail.trim()) {
      setError("Agency name and contact email are required.")
      return
    }
    setSaving(true)
    setError(null)
    const res = await apiClient<AgencyProfile>("/api/ecosystem/agency/register", {
      method: "POST",
      body: {
        agencyName: agencyName.trim(),
        website: website.trim(),
        specialization: specialization.trim(),
        locations: locations.trim(),
        contactEmail: contactEmail.trim(),
        contactPhone: contactPhone.trim(),
        registrationNumber: registrationNumber.trim(),
        sharingPermissions: permissions,
      },
    })
    setSaving(false)
    if (res.ok) {
      flash("Agency profile & permissions saved.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to save agency profile")
    }
  }

  const createClient = async (e: FormEvent) => {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const res = await apiClient<AgencyClient>("/api/ecosystem/agency/clients", {
      method: "POST",
      body: {
        name: clientName.trim(),
        industry: clientIndustry.trim(),
        contactName: clientContactName.trim(),
        contactEmail: clientContactEmail.trim(),
        feePercentage: Number(clientFee) || 12,
        slaDays: Number(clientSla) || 30,
        status: "ACTIVE",
        notes: clientNotes.trim(),
      },
    })
    setSaving(false)
    if (res.ok) {
      setClientModalOpen(false)
      setClientName("")
      setClientContactName("")
      setClientContactEmail("")
      setClientNotes("")
      flash("Client added to agency roster.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to create client")
    }
  }

  const submitCandidate = async (e: FormEvent) => {
    e.preventDefault()
    if (!subClientId) {
      setError("Add or select a client first.")
      return
    }
    const client = data?.clients.find((c) => c.id === subClientId)
    setSaving(true)
    setError(null)
    const res = await apiClient<AgencySubmission>("/api/ecosystem/agency/submissions", {
      method: "POST",
      body: {
        clientId: subClientId,
        clientName: client?.name || "",
        jobTitle: subJobTitle.trim(),
        candidateName: subCandidateName.trim(),
        candidateEmail: subCandidateEmail.trim(),
        expectedCtc: subExpectedCtc.trim(),
        noticePeriod: subNotice.trim(),
        matchScore: Number(subMatch) || 82,
        notes: subNotes.trim(),
        consentConfirmed: true,
      },
    })
    setSaving(false)
    if (res.ok) {
      setSubModalOpen(false)
      setSubJobTitle("")
      setSubCandidateName("")
      setSubCandidateEmail("")
      setSubExpectedCtc("")
      setSubNotes("")
      flash("Candidate submitted to client pipeline.")
      await loadOverview()
    } else {
      setError(res.error || "Failed to submit candidate")
    }
  }

  const updateSubmissionStage = async (id: string, stage: string) => {
    setSaving(true)
    setError(null)
    const res = await apiClient(`/api/ecosystem/agency/submissions/${id}`, {
      method: "PATCH",
      body: { stage },
    })
    setSaving(false)
    if (res.ok) {
      flash(`Submission moved to ${stage}.`)
      await loadOverview()
    } else {
      setError(res.error || "Failed to update submission stage")
    }
  }

  const handleBulkUpload = async (e: FormEvent) => {
    e.preventDefault()
    const lines = bulkCsvText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    if (lines.length === 0) {
      setError("Enter at least one job line.")
      return
    }
    const jobs = lines.map((line) => {
      const [title, department, location, workModeRaw, salaryDisplay, skillsRaw] = line
        .split(",")
        .map((s) => s.trim())
      const workMode =
        workModeRaw === "Remote" || workModeRaw === "Onsite" ? workModeRaw : "Hybrid"
      return {
        title: title || "Open Role",
        department: department || "Engineering",
        location: location || "Bengaluru",
        workMode,
        salaryDisplay: salaryDisplay || "",
        skills: skillsRaw ? skillsRaw.split("|").map((s) => s.trim()).filter(Boolean) : [],
      }
    })
    const client = data?.clients.find((c) => c.id === bulkClientId)
    setSaving(true)
    setError(null)
    const res = await apiClient<{ createdCount: number; liveCreatedCount: number }>(
      "/api/ecosystem/agency/bulk-jobs",
      {
        method: "POST",
        body: {
          clientId: bulkClientId || "general",
          clientName: client?.name || "General Client",
          publishLive: bulkPublishLive,
          jobs,
        },
      },
    )
    setSaving(false)
    if (res.ok && res.data) {
      flash(
        `Uploaded ${res.data.createdCount} jobs (${res.data.liveCreatedCount} published live).`,
      )
      await loadOverview()
    } else {
      setError(res.error || "Bulk upload failed")
    }
  }

  const analytics = data?.analytics

  return (
    <div className="space-y-6 p-4 sm:p-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-extrabold text-[var(--ink)]">
              Staffing Agency Portal
            </h1>
            <Badge tone="purple">Agency OS</Badge>
          </div>
          <p className="text-sm text-[var(--muted)] mt-1">
            Manage client accounts, bulk requisitions, candidate submissions, privacy rules, and placement revenue.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => void loadOverview()} disabled={loading}>
            <RefreshCw size={14} className={loading ? "animate-spin" : ""} /> Refresh
          </Button>
          <Button onClick={() => setSubModalOpen(true)}>
            <Plus size={14} /> Submit Candidate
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
          <p className="text-xs font-semibold text-[var(--muted)]">Active Clients</p>
          <p className="text-2xl font-extrabold mt-1">{analytics?.activeClients ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Submissions</p>
          <p className="text-2xl font-extrabold mt-1">{analytics?.totalSubmissions ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Placements</p>
          <p className="text-2xl font-extrabold mt-1">{analytics?.totalPlacements ?? 0}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-semibold text-[var(--muted)]">Conversion Rate</p>
          <p className="text-2xl font-extrabold mt-1">{analytics?.conversionRate ?? 0}%</p>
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

      {/* Tab Content */}
      {tab === "overview" && (
        <Card className="p-6 space-y-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Agency Registration & Profile</h2>
              <p className="text-xs text-[var(--muted)]">
                Persisted in Postgres and scoped to your organization workspace.
              </p>
            </div>
            <Badge tone={data?.profile ? "green" : "amber"}>
              {data?.profile ? "Registered" : "Setup Pending"}
            </Badge>
          </div>
          <form onSubmit={saveProfile} className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="space-y-1 text-xs font-semibold">
              Agency / Consultancy Name *
              <Input
                value={agencyName}
                onChange={(e) => setAgencyName(e.target.value)}
                placeholder="Apex Talent Partners"
                required
              />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Contact Email *
              <Input
                type="email"
                value={contactEmail}
                onChange={(e) => setContactEmail(e.target.value)}
                required
              />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Specialization
              <Input
                value={specialization}
                onChange={(e) => setSpecialization(e.target.value)}
                placeholder="Engineering, AI/ML, Product"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Locations Served
              <Input
                value={locations}
                onChange={(e) => setLocations(e.target.value)}
                placeholder="Bengaluru, Hyderabad, Remote"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Website
              <Input
                value={website}
                onChange={(e) => setWebsite(e.target.value)}
                placeholder="https://apextalent.com"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Contact Phone
              <Input
                value={contactPhone}
                onChange={(e) => setContactPhone(e.target.value)}
                placeholder="+91 98765 43210"
              />
            </label>
            <label className="space-y-1 text-xs font-semibold">
              Registration / GST Number
              <Input
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                placeholder="29ABCDE1234F1Z5"
              />
            </label>
            <div className="flex items-end">
              <Button type="submit" disabled={saving}>
                {saving ? "Saving..." : "Save Agency Profile"}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {tab === "clients" && (
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Client Accounts</h2>
              <p className="text-xs text-[var(--muted)]">
                Track hiring clients, fee agreements, and SLAs.
              </p>
            </div>
            <Button onClick={() => setClientModalOpen(true)}>
              <Plus size={14} /> Add Client
            </Button>
          </div>
          {!data?.clients.length ? (
            <p className="text-sm text-[var(--muted)] py-6 text-center">
              No clients added yet. Click &ldquo;Add Client&rdquo; to start managing requisitions.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted)]">
                    <th className="py-2 pr-3">Client</th>
                    <th className="py-2 pr-3">Industry</th>
                    <th className="py-2 pr-3">Contact</th>
                    <th className="py-2 pr-3">Fee %</th>
                    <th className="py-2 pr-3">SLA</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {data.clients.map((client) => (
                    <tr key={client.id} className="border-b border-[var(--border)]">
                      <td className="py-3 pr-3 font-semibold">{client.name}</td>
                      <td className="py-3 pr-3 text-[var(--muted)]">{client.industry || "-"}</td>
                      <td className="py-3 pr-3 text-[var(--muted)]">
                        {client.contactName || client.contactEmail || "-"}
                      </td>
                      <td className="py-3 pr-3">{client.feePercentage ?? 12}%</td>
                      <td className="py-3 pr-3">{client.slaDays ?? 30}d</td>
                      <td className="py-3">
                        <Badge tone={client.status === "ACTIVE" ? "green" : "amber"}>
                          {client.status || "ACTIVE"}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {tab === "jobs" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-6 space-y-4">
            <h2 className="text-lg font-bold flex items-center gap-2">
              <Upload size={18} /> Bulk Job Upload
            </h2>
            <p className="text-xs text-[var(--muted)]">
              Paste one role per line: <code>Title, Department, Location, Remote|Hybrid|Onsite, Salary, Skill1|Skill2</code>
            </p>
            <form onSubmit={handleBulkUpload} className="space-y-3">
              <label className="block text-xs font-semibold space-y-1">
                Target Client
                <Select
                  value={bulkClientId}
                  onChange={(e) => setBulkClientId(e.target.value)}
                >
                  <option value="">General Client</option>
                  {data?.clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              </label>
              <label className="block text-xs font-semibold space-y-1">
                Jobs CSV Lines
                <textarea
                  className="w-full min-h-[140px] rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs font-mono"
                  value={bulkCsvText}
                  onChange={(e) => setBulkCsvText(e.target.value)}
                />
              </label>
              <label className="flex items-center gap-2 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={bulkPublishLive}
                  onChange={(e) => setBulkPublishLive(e.target.checked)}
                  disabled={!analytics?.canCreateLiveJobs}
                />
                Publish directly as live organization jobs
                {!analytics?.canCreateLiveJobs && (
                  <span className="text-[var(--muted)]">(requires employer role)</span>
                )}
              </label>
              <Button type="submit" disabled={saving}>
                {saving ? "Uploading..." : "Upload Batch Jobs"}
              </Button>
            </form>
          </Card>

          <Card className="p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Uploaded Batch Jobs</h2>
              <Badge tone="blue">{data?.batchJobs.length ?? 0}</Badge>
            </div>
            {!data?.batchJobs.length ? (
              <p className="text-sm text-[var(--muted)] py-6 text-center">
                No batch jobs uploaded yet.
              </p>
            ) : (
              <div className="space-y-2 max-h-[360px] overflow-y-auto pr-1">
                {data.batchJobs.map((job) => (
                  <div
                    key={job.id}
                    className="rounded-lg border border-[var(--border)] p-3 flex items-start justify-between gap-3"
                  >
                    <div>
                      <p className="font-semibold text-sm">{job.title}</p>
                      <p className="text-xs text-[var(--muted)]">
                        {job.clientName} · {job.location} · {job.workMode}
                        {job.salaryDisplay ? ` · ${job.salaryDisplay}` : ""}
                      </p>
                    </div>
                    <Badge tone={job.status === "LIVE" ? "green" : "amber"}>
                      {job.status}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {tab === "submissions" && (
        <Card className="p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-lg font-bold">Client Submissions & Pipeline</h2>
              <p className="text-xs text-[var(--muted)]">
                Move candidates through submission stages in real time.
              </p>
            </div>
            <Button onClick={() => setSubModalOpen(true)}>
              <Plus size={14} /> New Submission
            </Button>
          </div>
          {!data?.submissions.length ? (
            <p className="text-sm text-[var(--muted)] py-6 text-center">
              No candidate submissions yet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left text-xs text-[var(--muted)]">
                    <th className="py-2 pr-3">Candidate</th>
                    <th className="py-2 pr-3">Client / Role</th>
                    <th className="py-2 pr-3">Match</th>
                    <th className="py-2 pr-3">CTC / Notice</th>
                    <th className="py-2 pr-3">Stage</th>
                    <th className="py-2">Update Stage</th>
                  </tr>
                </thead>
                <tbody>
                  {data.submissions.map((sub) => (
                    <tr key={sub.id} className="border-b border-[var(--border)]">
                      <td className="py-3 pr-3">
                        <p className="font-semibold">{sub.candidateName}</p>
                        <p className="text-xs text-[var(--muted)]">{sub.candidateEmail}</p>
                      </td>
                      <td className="py-3 pr-3">
                        <p className="font-medium">{sub.jobTitle}</p>
                        <p className="text-xs text-[var(--muted)]">{sub.clientName}</p>
                      </td>
                      <td className="py-3 pr-3 font-semibold">{sub.matchScore ?? 80}%</td>
                      <td className="py-3 pr-3 text-xs text-[var(--muted)]">
                        {sub.expectedCtc || "-"} · {sub.noticePeriod || "30d"}
                      </td>
                      <td className="py-3 pr-3">
                        <Badge tone={STAGE_TONE[sub.stage] || "neutral"}>{sub.stage}</Badge>
                      </td>
                      <td className="py-3">
                        <Select
                          value={sub.stage}
                          onChange={(e) => void updateSubmissionStage(sub.id, e.target.value)}
                          disabled={saving}
                        >
                          {STAGES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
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

      {tab === "permissions" && (
        <Card className="p-6 space-y-4">
          <div className="flex items-center gap-2">
            <ShieldCheck size={18} className="text-blue-600" />
            <h2 className="text-lg font-bold">Candidate Sharing Permissions</h2>
          </div>
          <p className="text-xs text-[var(--muted)]">
            Control what client hiring teams can see when your agency submits a candidate profile.
          </p>
          <div className="space-y-3 max-w-xl">
            {(
              [
                ["requireCandidateConsent", "Require explicit candidate consent before submission"],
                ["shareCandidateEmail", "Share candidate email address with client"],
                ["shareCandidatePhone", "Share candidate phone number with client"],
                ["allowClientDirectContact", "Allow client to contact candidate directly"],
                ["anonymizeUntilShortlist", "Anonymize candidate name & contact until shortlisted"],
              ] as Array<[keyof SharingPermissions, string]>
            ).map(([key, label]) => (
              <label
                key={key}
                className="flex items-center justify-between gap-4 rounded-lg border border-[var(--border)] p-3 text-sm"
              >
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={permissions[key]}
                  onChange={(e) =>
                    setPermissions((prev) => ({ ...prev, [key]: e.target.checked }))
                  }
                />
              </label>
            ))}
          </div>
          <Button onClick={() => void saveProfile()} disabled={saving}>
            {saving ? "Saving..." : "Save Sharing Permissions"}
          </Button>
        </Card>
      )}

      {tab === "analytics" && (
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-bold">Placement Funnel Analytics</h2>
          <div className="space-y-3">
            {STAGES.map((stage) => {
              const count = analytics?.stageCounts?.[stage] ?? 0
              const total = Math.max(1, analytics?.totalSubmissions ?? 0)
              const pct = Math.round((count / total) * 100)
              return (
                <div key={stage} className="space-y-1">
                  <div className="flex justify-between text-xs font-semibold">
                    <span>{stage}</span>
                    <span>
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-blue-600 rounded-full transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              )
            })}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-[var(--border)]">
            <div>
              <p className="text-xs text-[var(--muted)]">Batch Jobs Uploaded</p>
              <p className="text-xl font-bold">{analytics?.batchJobsCount ?? 0}</p>
            </div>
            <div>
              <p className="text-xs text-[var(--muted)]">Live Org Jobs</p>
              <p className="text-xl font-bold">{analytics?.liveOrgJobsCount ?? 0}</p>
            </div>
            <div>
              <p className="text-xs text-[var(--muted)]">Total Placements</p>
              <p className="text-xl font-bold">{analytics?.totalPlacements ?? 0}</p>
            </div>
          </div>
        </Card>
      )}

      {/* Add Client Modal */}
      <Modal
        open={clientModalOpen}
        onClose={() => setClientModalOpen(false)}
        title="Add Agency Client"
      >
        <form onSubmit={createClient} className="space-y-3">
          <label className="block text-xs font-semibold space-y-1">
            Client Company Name *
            <Input value={clientName} onChange={(e) => setClientName(e.target.value)} required />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Industry
              <Input value={clientIndustry} onChange={(e) => setClientIndustry(e.target.value)} />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Fee %
              <Input type="number" value={clientFee} onChange={(e) => setClientFee(e.target.value)} />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Contact Name
              <Input
                value={clientContactName}
                onChange={(e) => setClientContactName(e.target.value)}
              />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Contact Email
              <Input
                type="email"
                value={clientContactEmail}
                onChange={(e) => setClientContactEmail(e.target.value)}
              />
            </label>
          </div>
          <label className="block text-xs font-semibold space-y-1">
            SLA (days)
            <Input type="number" value={clientSla} onChange={(e) => setClientSla(e.target.value)} />
          </label>
          <label className="block text-xs font-semibold space-y-1">
            Notes
            <Input value={clientNotes} onChange={(e) => setClientNotes(e.target.value)} />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setClientModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving..." : "Save Client"}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Submit Candidate Modal */}
      <Modal
        open={subModalOpen}
        onClose={() => setSubModalOpen(false)}
        title="Submit Candidate to Client"
      >
        <form onSubmit={submitCandidate} className="space-y-3">
          <label className="block text-xs font-semibold space-y-1">
            Client *
            <Select
              value={subClientId}
              onChange={(e) => setSubClientId(e.target.value)}
              required
            >
              <option value="">Select client...</option>
              {data?.clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </label>
          <label className="block text-xs font-semibold space-y-1">
            Role / Job Title *
            <Input value={subJobTitle} onChange={(e) => setSubJobTitle(e.target.value)} required />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Candidate Name *
              <Input
                value={subCandidateName}
                onChange={(e) => setSubCandidateName(e.target.value)}
                required
              />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Candidate Email *
              <Input
                type="email"
                value={subCandidateEmail}
                onChange={(e) => setSubCandidateEmail(e.target.value)}
                required
              />
            </label>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <label className="block text-xs font-semibold space-y-1">
              Expected CTC
              <Input
                value={subExpectedCtc}
                onChange={(e) => setSubExpectedCtc(e.target.value)}
                placeholder="24 LPA"
              />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Notice Period
              <Input value={subNotice} onChange={(e) => setSubNotice(e.target.value)} />
            </label>
            <label className="block text-xs font-semibold space-y-1">
              Match %
              <Input
                type="number"
                min={0}
                max={100}
                value={subMatch}
                onChange={(e) => setSubMatch(e.target.value)}
              />
            </label>
          </div>
          <label className="block text-xs font-semibold space-y-1">
            Recruiter Notes
            <Input value={subNotes} onChange={(e) => setSubNotes(e.target.value)} />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" onClick={() => setSubModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Submitting..." : "Submit Candidate"}
            </Button>
          </div>
        </form>
      </Modal>
      <EcosystemExtensionsPanel portal="agency" />
    </div>
  )
}

export default AgencyPortalPage

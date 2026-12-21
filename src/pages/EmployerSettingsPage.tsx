import { useEffect, useState } from "react"
import { useNavigate } from "react-router"
import { Check, CheckCircle2, Plus } from "lucide-react"
import { useAuth } from "../context/AuthContext"
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  Select,
} from "../components/ui"

export function EmployerSettingsPage() {
  const navigate = useNavigate()
  const { user, token } = useAuth()
  const [toast, setToast] = useState("")

  const [aiProvider, setAiProvider] = useState<"ollama" | "gemini" | "openai" | "claude">("ollama")
  const [ollamaUrl, setOllamaUrl] = useState("http://127.0.0.1:11434")
  const [ollamaModel, setOllamaModel] = useState("llama3.2:3b")
  const [geminiApiKey, setGeminiApiKey] = useState("")
  const [openaiApiKey, setOpenaiApiKey] = useState("")
  const [claudeApiKey, setClaudeApiKey] = useState("")
  const [hasGeminiKey, setHasGeminiKey] = useState(false)
  const [hasOpenaiKey, setHasOpenaiKey] = useState(false)
  const [hasClaudeKey, setHasClaudeKey] = useState(false)
  const [imapHost, setImapHost] = useState("")
  const [imapPort, setImapPort] = useState("993")
  const [imapUser, setImapUser] = useState("")
  const [imapPass, setImapPass] = useState("")
  const [smtpHost, setSmtpHost] = useState("")
  const [smtpPort, setSmtpPort] = useState("587")
  const [smtpSecure, setSmtpSecure] = useState(false)
  const [smtpUser, setSmtpUser] = useState("")
  const [smtpPass, setSmtpPass] = useState("")
  const [smtpFrom, setSmtpFrom] = useState("")
  const [smtpConnected, setSmtpConnected] = useState(false)
  const [smtpStatusMsg, setSmtpStatusMsg] = useState("")
  const [aiStatusMsg, setAiStatusMsg] = useState("")

  // Intelligence Engine & Scoring Weights state
  const [skillWeight, setSkillWeight] = useState(40)
  const [semanticWeight, setSemanticWeight] = useState(25)
  const [experienceWeight, setExperienceWeight] = useState(15)
  const [locationWeight, setLocationWeight] = useState(10)
  const [salaryWeight, setSalaryWeight] = useState(10)
  const [autoShortlistThreshold, setAutoShortlistThreshold] = useState(80)
  const [interviewThreshold, setInterviewThreshold] = useState(65)
  const [autoRejectThreshold, setAutoRejectThreshold] = useState(35)
  const [savingAlgoConfig, setSavingAlgoConfig] = useState(false)
  const [algoConfigMsg, setAlgoConfigMsg] = useState("")

  // Email Templates & Logs state
  const [emailTemplates, setEmailTemplates] = useState<
    Array<{
      id?: string
      key: string
      name: string
      subject: string
      body: string
      isActive: boolean
      updatedAt?: string
    }>
  >([])
  const [selectedTemplateKey, setSelectedTemplateKey] = useState("")
  const [templateSubject, setTemplateSubject] = useState("")
  const [templateBody, setTemplateBody] = useState("")
  const [templateActive, setTemplateActive] = useState(true)
  const [savingTemplate, setSavingTemplate] = useState(false)
  const [emailLogs, setEmailLogs] = useState<
    Array<{
      id: string
      toEmail: string
      subject: string
      templateKey?: string | null
      status: string
      error?: string | null
      createdAt: string
    }>
  >([])
  const [loadingEmailOps, setLoadingEmailOps] = useState(false)

  const loadEmailOps = async () => {
    setLoadingEmailOps(true)
    try {
      const [tplRes, logRes] = await Promise.all([
        fetch("/api/email/templates", {
        credentials: "include",
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        }),
        fetch("/api/email/logs", {
        credentials: "include",
          headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        }),
      ])
      if (tplRes.ok) {
        const tplJson = (await tplRes.json()) as
          | { templates?: typeof emailTemplates }
          | typeof emailTemplates
        const list = Array.isArray(tplJson) ? tplJson : (tplJson.templates ?? [])
        setEmailTemplates(list)
        if (list.length > 0 && !selectedTemplateKey) {
          const first = list[0]
          setSelectedTemplateKey(first.key)
          setTemplateSubject(first.subject)
          setTemplateBody(first.body)
          setTemplateActive(first.isActive)
        }
      }
      if (logRes.ok) {
        const logJson = (await logRes.json()) as { logs?: typeof emailLogs } | typeof emailLogs
        setEmailLogs(Array.isArray(logJson) ? logJson : (logJson.logs ?? []))
      }
    } finally {
      setLoadingEmailOps(false)
    }
  }

  useEffect(() => {
    void loadEmailOps()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  useEffect(() => {
    void fetch("/api/intelligence/config", {
        credentials: "include",
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { config?: {
        skillWeight?: number
        semanticWeight?: number
        experienceWeight?: number
        locationWeight?: number
        salaryWeight?: number
        autoShortlistThreshold?: number
        interviewThreshold?: number
        autoRejectThreshold?: number
      } } | null) => {
        const cfg = data?.config
        if (!cfg) return
        if (typeof cfg.skillWeight === "number") setSkillWeight(cfg.skillWeight)
        if (typeof cfg.semanticWeight === "number") setSemanticWeight(cfg.semanticWeight)
        if (typeof cfg.experienceWeight === "number") setExperienceWeight(cfg.experienceWeight)
        if (typeof cfg.locationWeight === "number") setLocationWeight(cfg.locationWeight)
        if (typeof cfg.salaryWeight === "number") setSalaryWeight(cfg.salaryWeight)
        if (typeof cfg.autoShortlistThreshold === "number") setAutoShortlistThreshold(cfg.autoShortlistThreshold)
        if (typeof cfg.interviewThreshold === "number") setInterviewThreshold(cfg.interviewThreshold)
        if (typeof cfg.autoRejectThreshold === "number") setAutoRejectThreshold(cfg.autoRejectThreshold)
      })
      .catch(() => undefined)
  }, [token])

  useEffect(() => {
    void fetch("/api/settings/ai", {
        credentials: "include",
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { settings?: {
        activeProvider?: "ollama" | "gemini" | "openai" | "claude"
        ollamaUrl?: string
        ollamaModel?: string
        hasGeminiKey?: boolean
        hasOpenaiKey?: boolean
        hasClaudeKey?: boolean
        imapHost?: string
        imapPort?: number
        imapUser?: string
        smtpHost?: string
        smtpPort?: number
        smtpSecure?: boolean
        smtpUser?: string
        smtpFrom?: string
        smtpConnected?: boolean
      } } | null) => {
        if (!data?.settings) return
        if (data.settings.activeProvider) setAiProvider(data.settings.activeProvider)
        if (data.settings.ollamaUrl) setOllamaUrl(data.settings.ollamaUrl)
        if (data.settings.ollamaModel) setOllamaModel(data.settings.ollamaModel)
        setHasGeminiKey(Boolean(data.settings.hasGeminiKey))
        setHasOpenaiKey(Boolean(data.settings.hasOpenaiKey))
        setHasClaudeKey(Boolean(data.settings.hasClaudeKey))
        if (data.settings.imapHost) setImapHost(data.settings.imapHost)
        if (data.settings.imapPort) setImapPort(String(data.settings.imapPort))
        if (data.settings.imapUser) setImapUser(data.settings.imapUser)
        if (data.settings.smtpHost) setSmtpHost(data.settings.smtpHost)
        if (data.settings.smtpPort) setSmtpPort(String(data.settings.smtpPort))
        if (data.settings.smtpSecure !== undefined) setSmtpSecure(Boolean(data.settings.smtpSecure))
        if (data.settings.smtpUser) setSmtpUser(data.settings.smtpUser)
        if (data.settings.smtpFrom) setSmtpFrom(data.settings.smtpFrom)
        setSmtpConnected(Boolean(data.settings.smtpConnected))
      })
      .catch(() => undefined)
  }, [token])

  const [orgName, setOrgName] = useState(user?.organizationName?.trim() || "")
  const [savingOrg, setSavingOrg] = useState(false)

  // Persist the organization name for real; the old button only raised a toast.
  const handleSaveOrganization = async () => {
    if (!orgName.trim()) {
      setToast("Registered legal name cannot be empty.")
      return
    }
    if (!token) {
      setToast("You need to sign in again to save settings.")
      return
    }
    setSavingOrg(true)
    try {
      const res = await fetch("/api/settings/organization", {
        credentials: "include",
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ name: orgName.trim() }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        organization?: { name: string }
        error?: string
      }
      if (!res.ok || !body.organization) {
        setToast(body.error || "Failed to save organization settings.")
        return
      }
      setOrgName(body.organization.name)
      setToast("Organization name saved. Other profile fields are display-only until the profile API stores them.")
    } catch {
      setToast("Network error while saving organization settings.")
    } finally {
      setSavingOrg(false)
    }
  }
  const [orgGstin, setOrgGstin] = useState("")
  const [orgDomain, setOrgDomain] = useState(user?.email?.split("@")[1] || "")
  const [orgHeadquarters, setOrgHeadquarters] = useState("")

  const teamMemberRole = user?.role ?? "RECRUITER"
  const roleLabelMap: Record<string, string> = {
    RECRUITER: "Recruiter",
    HIRING_MANAGER: "Hiring Manager",
    INTERVIEWER: "Interviewer",
    COMPANY_ADMIN: "Company Admin",
    SUPER_ADMIN: "Platform Admin",
  }
  const canManageTeam = user?.role === "COMPANY_ADMIN" || user?.role === "SUPER_ADMIN"

  const [orgPlan, setOrgPlan] = useState<string | null>(null)
  const [teamMembers, setTeamMembers] = useState(
    user
      ? [
          {
            id: user.id,
            name: user.fullName,
            email: user.email,
            role: teamMemberRole,
            status: "Active",
          },
        ]
      : [],
  )
  const [inviteModalOpen, setInviteModalOpen] = useState(false)
  const [inviteName, setInviteName] = useState("")
  const [inviteEmail, setInviteEmail] = useState("")
  const [invitePassword, setInvitePassword] = useState("")
  const [inviteError, setInviteError] = useState("")
  const [inviteRole, setInviteRole] = useState<"RECRUITER" | "HIRING_MANAGER" | "INTERVIEWER" | "COMPANY_ADMIN">("RECRUITER")
  const [removeTarget, setRemoveTarget] = useState<{ id: string; name: string; email: string } | null>(null)
  const [removeConfirmEmail, setRemoveConfirmEmail] = useState("")

  useEffect(() => {
    void fetch("/api/team", {
        credentials: "include",
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: {
        organization?: { plan?: string } | null
        members?: Array<{ id: string; fullName: string; email: string; role: string; isActive: boolean }>
      } | null) => {
        if (data?.organization?.plan) setOrgPlan(data.organization.plan)
        if (!Array.isArray(data?.members)) return
        setTeamMembers(
          data.members.map((m) => ({
            id: m.id,
            name: m.fullName,
            email: m.email,
            role: m.role,
            status: m.isActive ? "Active" : "Suspended",
          })),
        )
      })
      .catch(() => undefined)
  }, [token])

  const handleRoleChange = async (memberId: string, nextRole: string) => {
    const prevMembers = teamMembers
    setTeamMembers((prev) =>
      prev.map((m) => (m.id === memberId ? { ...m, role: nextRole } : m)),
    )
    try {
      const res = await fetch(`/api/team/${memberId}/role`, {
        credentials: "include",
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ role: nextRole }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setTeamMembers(prevMembers)
        setToast(body.error || "Failed to update member role.")
        return
      }
      setToast(`Updated role to ${roleLabelMap[nextRole] ?? nextRole}.`)
    } catch {
      setTeamMembers(prevMembers)
      setToast("Network error while updating member role.")
    }
  }

  const handleToggleStatus = async (memberId: string, currentlyActive: boolean) => {
    const nextActive = !currentlyActive
    const prevMembers = teamMembers
    setTeamMembers((prev) =>
      prev.map((m) =>
        m.id === memberId ? { ...m, status: nextActive ? "Active" : "Suspended" } : m,
      ),
    )
    try {
      const res = await fetch(`/api/team/${memberId}/status`, {
        credentials: "include",
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ isActive: nextActive }),
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setTeamMembers(prevMembers)
        setToast(body.error || "Failed to update member status.")
        return
      }
      setToast(nextActive ? "Team member reactivated." : "Team member suspended and sessions revoked.")
    } catch {
      setTeamMembers(prevMembers)
      setToast("Network error while updating member status.")
    }
  }

  const handleRemoveMember = async () => {
    if (!removeTarget || !token) return
    if (removeConfirmEmail.trim().toLowerCase() !== removeTarget.email.toLowerCase()) {
      setToast("Typed email does not match the member's email.")
      return
    }
    try {
      const res = await fetch(`/api/team/${removeTarget.id}`, {
        credentials: "include",
        method: "DELETE",
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      })
      const body = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setToast(body.error || "Failed to remove team member.")
        return
      }
      setTeamMembers((prev) => prev.filter((m) => m.id !== removeTarget.id))
      setToast(`Removed ${removeTarget.name} from the team.`)
      setRemoveTarget(null)
      setRemoveConfirmEmail("")
    } catch {
      setToast("Network error while removing team member.")
    }
  }

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault()
    setInviteError("")
    if (!inviteName.trim() || !inviteEmail.trim() || !invitePassword || !token) return
    if (invitePassword.length < 8) {
      setInviteError("Password must be at least 8 characters.")
      return
    }
    if (new TextEncoder().encode(invitePassword).length > 72) {
      setInviteError("Password is too long (max 72 bytes; non-ASCII characters count as multiple bytes).")
      return
    }
    const weakPasswords = new Set([
      "123456",
      "12345678",
      "123456789",
      "password",
      "password123",
      "qwerty123",
      "admin123",
      "welcome1",
      "letmein1",
    ])
    if (weakPasswords.has(invitePassword.toLowerCase())) {
      setInviteError("Please choose a stronger, less common password.")
      return
    }
    try {
      const res = await fetch("/api/team", {
        credentials: "include",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          fullName: inviteName.trim(),
          email: inviteEmail.trim(),
          password: invitePassword,
          role: inviteRole,
        }),
      })
      const body = (await res.json().catch(() => ({}))) as {
        member?: { id: string; fullName: string; email: string; role: string; isActive: boolean }
        error?: string
      }
      if (!res.ok || !body.member) {
        const errMsg = body.error || "Failed to create team member."
        setInviteError(errMsg)
        setToast(errMsg)
        return
      }
      setTeamMembers((prev) => [
        {
          id: body.member!.id,
          name: body.member!.fullName,
          email: body.member!.email,
          role: body.member!.role,
          status: body.member!.isActive ? "Active" : "Suspended",
        },
        ...prev,
      ])
      setInviteName("")
      setInviteEmail("")
      setInvitePassword("")
      setInviteError("")
      setInviteModalOpen(false)
      setToast(`Created employee ${body.member.fullName} (${roleLabelMap[body.member.role] ?? body.member.role}).`)
    } catch {
      setInviteError("Network error while creating team member.")
      setToast("Network error while creating team member.")
    }
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-blue-700">Organization Settings</span>
            {orgGstin.trim() && <Badge tone="green">GSTIN Provided</Badge>}
            {orgPlan && <Badge tone="blue">{orgPlan} Plan</Badge>}
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Company Profile & Team Permissions
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Manage your verified corporate legal entity, Indian GST taxation details, brand assets, and recruiter role permissions.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="secondary" onClick={() => navigate("/employer/billing")}>
            Manage Billing & GST
          </Button>
          <Button onClick={() => void handleSaveOrganization()} disabled={savingOrg}>
            <Check size={15} /> Save Changes
          </Button>
        </div>
      </div>

      {/* Organization Details */}
      <Card className="p-5 space-y-4">
        <h3 className="text-base font-bold text-gray-900 border-b border-gray-100 pb-2">
          Legal Entity & Corporate Branding
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <label className="font-bold text-gray-800 block">
            Registered Legal Name
            <Input
              value={orgName}
              onChange={(e) => setOrgName(e.target.value)}
              className="mt-1"
            />
          </label>

          <label className="font-bold text-gray-800 block">
            GSTIN (Goods and Services Tax ID)
            <Input
              value={orgGstin}
              onChange={(e) => setOrgGstin(e.target.value)}
              className="mt-1 font-mono"
            />
          </label>

          <label className="font-bold text-gray-800 block">
            Official Work Domain
            <Input
              value={orgDomain}
              onChange={(e) => setOrgDomain(e.target.value)}
              className="mt-1"
            />
          </label>

          <label className="font-bold text-gray-800 block">
            Headquarters Location
            <Input
              value={orgHeadquarters}
              onChange={(e) => setOrgHeadquarters(e.target.value)}
              className="mt-1"
            />
          </label>
        </div>
      </Card>

      {/* Team Management */}
      <Card className="p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-gray-100 pb-3">
          <div>
            <h3 className="text-base font-bold text-gray-900">Recruiter Seats & Team Permissions</h3>
            <p className="text-xs text-gray-500">Assign role-based access for recruiters, hiring managers, and panel interviewers.</p>
          </div>
          <Button onClick={() => setInviteModalOpen(true)}>
            <Plus size={14} /> Invite Teammate
          </Button>
        </div>

        <div className="divide-y divide-gray-100 text-xs">
          {teamMembers.map((m) => {
            const isSelf = m.id === user?.id
            const isActive = m.status === "Active"
            return (
              <div key={m.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <strong className="text-gray-900 block text-sm">
                    {m.name} {isSelf && <span className="text-xs font-normal text-gray-500">(You)</span>}
                  </strong>
                  <span className="text-gray-500">{m.email}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {canManageTeam && !isSelf ? (
                    <Select
                      aria-label={`Role for ${m.name}`}
                      value={m.role}
                      onChange={(e) => void handleRoleChange(m.id, e.target.value)}
                      className="w-40 text-xs"
                    >
                      <option value="RECRUITER">Recruiter</option>
                      <option value="HIRING_MANAGER">Hiring Manager</option>
                      <option value="INTERVIEWER">Interviewer</option>
                      <option value="COMPANY_ADMIN">Company Admin</option>
                    </Select>
                  ) : (
                    <Badge tone="blue">{roleLabelMap[m.role] ?? m.role}</Badge>
                  )}
                  <Badge tone={isActive ? "green" : "red"}>{m.status}</Badge>
                  {canManageTeam && !isSelf && (
                    <>
                      <Button
                        variant="secondary"
                        onClick={() => void handleToggleStatus(m.id, isActive)}
                      >
                        {isActive ? "Suspend" : "Reactivate"}
                      </Button>
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setRemoveTarget({ id: m.id, name: m.name, email: m.email })
                          setRemoveConfirmEmail("")
                        }}
                      >
                        Remove
                      </Button>
                    </>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </Card>

      {/* AI Provider, API Keys & IMAP Sourcing */}
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-gray-900">AI Provider, API Keys &amp; IMAP Sourcing</h2>
            <p className="text-xs text-gray-500">
              Configure Ollama (local, zero API key) or Gemini / OpenRouter / OpenAI / Claude keys for resume parsing &amp; Q&amp;A generation.
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={async () => {
                setAiStatusMsg("Testing connection...")
                const res = await fetch("/api/settings/ai/test", {
        credentials: "include",
                  method: "POST",
                  headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
                })
                const body = (await res.json().catch(() => ({}))) as { ok?: boolean; provider?: string; error?: string }
                setAiStatusMsg(
                  body.ok
                    ? `Connected to ${body.provider}`
                    : body.error || "Connection test failed",
                )
              }}
            >
              Test AI Connection
            </Button>
            <Button
              onClick={async () => {
                const res = await fetch("/api/settings/ai", {
        credentials: "include",
                  method: "PUT",
                  headers: {
                    "Content-Type": "application/json",
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                  },
                  body: JSON.stringify({
                    activeProvider: aiProvider,
                    ollamaUrl,
                    ollamaModel,
                    geminiApiKey,
                    openaiApiKey,
                    claudeApiKey,
                    imapHost,
                    imapPort: Number(imapPort) || 993,
                    imapUser,
                    imapPass,
                  }),
                })
                if (res.ok) {
                  setToast("Saved AI & IMAP settings to database.")
                  setGeminiApiKey("")
                  setOpenaiApiKey("")
                  setClaudeApiKey("")
                  setImapPass("")
                } else {
                  const err = (await res.json().catch(() => ({}))) as { error?: string }
                  setToast(err.error || "Failed to save AI settings.")
                }
              }}
            >
              Save AI &amp; IMAP Settings
            </Button>
          </div>
        </div>

        {aiStatusMsg && (
          <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
            {aiStatusMsg}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <label className="font-bold text-gray-700">
            Active AI Provider
            <Select
              value={aiProvider}
              onChange={(e) => setAiProvider(e.target.value as "ollama" | "gemini" | "openai" | "claude")}
              className="mt-1"
            >
              <option value="ollama">Ollama (Local LLM)</option>
              <option value="gemini">Google Gemini / OpenRouter</option>
              <option value="openai">OpenAI / OpenRouter</option>
              <option value="claude">Anthropic Claude</option>
            </Select>
          </label>
          <label className="font-bold text-gray-700">
            Ollama URL
            <Input value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} className="mt-1" />
          </label>
          <label className="font-bold text-gray-700">
            Ollama Model
            <Input value={ollamaModel} onChange={(e) => setOllamaModel(e.target.value)} className="mt-1" />
          </label>
          <label className="font-bold text-gray-700">
            Gemini / OpenRouter Key {hasGeminiKey ? "(Saved)" : ""}
            <Input type="password" placeholder="AIza... or sk-or-..." value={geminiApiKey} onChange={(e) => setGeminiApiKey(e.target.value)} className="mt-1" />
          </label>
          <label className="font-bold text-gray-700">
            OpenAI Key {hasOpenaiKey ? "(Saved)" : ""}
            <Input type="password" placeholder="sk-..." value={openaiApiKey} onChange={(e) => setOpenaiApiKey(e.target.value)} className="mt-1" />
          </label>
          <label className="font-bold text-gray-700">
            Claude Key {hasClaudeKey ? "(Saved)" : ""}
            <Input type="password" placeholder="sk-ant-..." value={claudeApiKey} onChange={(e) => setClaudeApiKey(e.target.value)} className="mt-1" />
          </label>
          <label className="font-bold text-gray-700">
            IMAP Host
            <Input placeholder="imap.gmail.com" value={imapHost} onChange={(e) => setImapHost(e.target.value)} className="mt-1" />
          </label>
          <label className="font-bold text-gray-700">
            IMAP User
            <Input placeholder="recruiting@company.com" value={imapUser} onChange={(e) => setImapUser(e.target.value)} className="mt-1" />
          </label>
          <label className="font-bold text-gray-700">
            IMAP App Password
            <Input type="password" placeholder="App password" value={imapPass} onChange={(e) => setImapPass(e.target.value)} className="mt-1" />
          </label>
        </div>
        <div className="flex justify-end">
          <Button
            variant="secondary"
            onClick={async () => {
              const res = await fetch("/api/settings/imap/sync", {
        credentials: "include",
                method: "POST",
                headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
              })
              const body = (await res.json().catch(() => ({}))) as { syncedCount?: number; error?: string }
              setToast(body.error || `Synced ${body.syncedCount ?? 0} new recruiting emails.`)
            }}
          >
            Sync IMAP Inbox Now
          </Button>
        </div>

        {/* Outgoing Mail (SMTP) Per-Organization Connection */}
        <div className="pt-5 border-t border-gray-200 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-gray-900">Outgoing Mail Connection (SMTP)</h3>
              <p className="text-xs text-gray-500">
                Connect your organization&apos;s mailbox so outreach campaigns, offer letters, and candidate updates send from your own domain.
              </p>
            </div>
            <Badge tone={smtpConnected ? "green" : "amber"}>
              {smtpConnected ? "SMTP Connected" : "Not Connected"}
            </Badge>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-gray-500">Quick Presets:</span>
            <button
              type="button"
              onClick={() => {
                setSmtpHost("smtp.gmail.com")
                setSmtpPort("465")
                setSmtpSecure(true)
              }}
              className="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 font-semibold text-gray-700 cursor-pointer"
            >
              Gmail / Google Workspace
            </button>
            <button
              type="button"
              onClick={() => {
                setSmtpHost("smtp.office365.com")
                setSmtpPort("587")
                setSmtpSecure(false)
              }}
              className="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 font-semibold text-gray-700 cursor-pointer"
            >
              Microsoft 365 / Outlook
            </button>
            <button
              type="button"
              onClick={() => {
                setSmtpHost("")
                setSmtpPort("587")
                setSmtpSecure(false)
              }}
              className="px-2.5 py-1 rounded-lg bg-gray-100 hover:bg-gray-200 font-semibold text-gray-700 cursor-pointer"
            >
              Custom SMTP
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <label className="font-bold text-gray-700">
              SMTP Host
              <Input
                placeholder="smtp.gmail.com"
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                className="mt-1"
              />
            </label>
            <label className="font-bold text-gray-700">
              SMTP Port
              <Input
                type="number"
                placeholder="587"
                value={smtpPort}
                onChange={(e) => setSmtpPort(e.target.value)}
                className="mt-1"
              />
            </label>
            <label className="font-bold text-gray-700">
              Sender Display / From Email
              <Input
                placeholder="careers@company.com"
                value={smtpFrom}
                onChange={(e) => setSmtpFrom(e.target.value)}
                className="mt-1"
              />
            </label>
            <label className="font-bold text-gray-700">
              SMTP Username / Email
              <Input
                placeholder="hr@company.com"
                value={smtpUser}
                onChange={(e) => setSmtpUser(e.target.value)}
                className="mt-1"
              />
            </label>
            <label className="font-bold text-gray-700">
              SMTP Password / App Password
              <Input
                type="password"
                placeholder={smtpConnected ? "Saved (enter new password to rotate)" : "App password or SMTP secret"}
                value={smtpPass}
                onChange={(e) => setSmtpPass(e.target.value)}
                className="mt-1"
              />
            </label>
            <label className="flex items-center gap-2 font-bold text-gray-700 pt-5">
              <input
                type="checkbox"
                checked={smtpSecure}
                onChange={(e) => setSmtpSecure(e.target.checked)}
              />
              Use SSL/TLS (Port 465)
            </label>
          </div>

          {smtpStatusMsg && (
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-700">
              {smtpStatusMsg}
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-2">
            <Button
              variant="secondary"
              onClick={async () => {
                setSmtpStatusMsg("Testing SMTP connection...")
                const res = await fetch("/api/settings/smtp/test", {
        credentials: "include",
                  method: "POST",
                  headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
                })
                const body = (await res.json().catch(() => ({}))) as { ok?: boolean; host?: string; user?: string; error?: string }
                if (body.ok) {
                  setSmtpConnected(true)
                  setSmtpStatusMsg(`Connected to ${body.host} as ${body.user}.`)
                } else {
                  setSmtpStatusMsg(body.error || "SMTP connection test failed.")
                }
              }}
            >
              Test SMTP Connection
            </Button>
            <Button
              onClick={async () => {
                const payload: Record<string, unknown> = {
                  smtpHost,
                  smtpPort: Number(smtpPort) || 587,
                  smtpSecure,
                  smtpUser,
                  smtpFrom,
                }
                if (smtpPass.trim()) payload.smtpPass = smtpPass.trim()
                const res = await fetch("/api/settings/ai", {
        credentials: "include",
                  method: "PUT",
                  headers: {
                    "Content-Type": "application/json",
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                  },
                  body: JSON.stringify(payload),
                })
                const body = (await res.json().catch(() => ({}))) as {
                  ok?: boolean
                  error?: string
                  settings?: { smtpConnected?: boolean }
                }
                if (res.ok) {
                  setSmtpPass("")
                  setSmtpConnected(Boolean(body.settings?.smtpConnected))
                  setSmtpStatusMsg("Saved organization SMTP configuration.")
                  setToast("Saved organization outgoing mail (SMTP) settings.")
                } else {
                  setSmtpStatusMsg(body.error || "Failed to save SMTP settings.")
                }
              }}
            >
              Save SMTP Settings
            </Button>
          </div>
        </div>
      </Card>

      {/* INTELLIGENCE ENGINE & SCORING WEIGHTS */}
      <Card className="p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-gray-900">
              Intelligence Engine &amp; Scoring Weights
            </h2>
            <p className="text-xs text-gray-500">
              Configure multi-factor XAI candidate scoring weights (must total 100%) and automated
              decision thresholds.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              className="text-xs"
              onClick={() => {
                setSkillWeight(40)
                setSemanticWeight(25)
                setExperienceWeight(15)
                setLocationWeight(10)
                setSalaryWeight(10)
                setAlgoConfigMsg("Applied Balanced preset (40/25/15/10/10)")
              }}
            >
              Balanced (40/25/15/10/10)
            </Button>
            <Button
              variant="secondary"
              className="text-xs"
              onClick={() => {
                setSkillWeight(55)
                setSemanticWeight(20)
                setExperienceWeight(10)
                setLocationWeight(5)
                setSalaryWeight(10)
                setAlgoConfigMsg("Applied Skills-First preset (55/20/10/5/10)")
              }}
            >
              Skills-First (55/20/10/5/10)
            </Button>
            <Button
              variant="secondary"
              className="text-xs"
              onClick={() => {
                setSkillWeight(30)
                setSemanticWeight(20)
                setExperienceWeight(30)
                setLocationWeight(10)
                setSalaryWeight(10)
                setAlgoConfigMsg("Applied Experience-First preset (30/20/30/10/10)")
              }}
            >
              Experience-First (30/20/30/10/10)
            </Button>
          </div>
        </div>

        {(() => {
          const weightSum =
            skillWeight + semanticWeight + experienceWeight + locationWeight + salaryWeight
          const weightsValid = weightSum === 100
          const thresholdsValid =
            autoRejectThreshold < interviewThreshold &&
            interviewThreshold < autoShortlistThreshold

          const weightRows = [
            { label: "Skills Match Weight", value: skillWeight, setter: setSkillWeight },
            { label: "Semantic Fit Weight", value: semanticWeight, setter: setSemanticWeight },
            { label: "Experience Weight", value: experienceWeight, setter: setExperienceWeight },
            { label: "Location Weight", value: locationWeight, setter: setLocationWeight },
            { label: "Salary Alignment Weight", value: salaryWeight, setter: setSalaryWeight },
          ]

          return (
            <div className="space-y-5">
              <div className="flex items-center justify-between rounded-xl bg-gray-50 border border-gray-200 px-3.5 py-2 text-xs">
                <span className="font-semibold text-gray-700">Total Weight Allocation</span>
                <Badge tone={weightsValid ? "green" : "red"}>
                  {weightSum}% / 100% {weightsValid ? "(Valid)" : "(Must equal 100%)"}
                </Badge>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {weightRows.map((row) => (
                  <div
                    key={row.label}
                    className="rounded-xl border border-gray-200 p-3 space-y-2 bg-white"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-gray-800">{row.label}</span>
                      <span className="font-bold text-blue-700 tabular-nums">{row.value}%</span>
                    </div>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={row.value}
                        onChange={(e) =>
                          row.setter(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                        }
                        className="flex-1 accent-blue-600 cursor-pointer"
                      />
                      <Input
                        type="number"
                        min={0}
                        max={100}
                        value={row.value}
                        onChange={(e) =>
                          row.setter(Math.max(0, Math.min(100, Number(e.target.value) || 0)))
                        }
                        className="w-16 h-8 text-xs text-center"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="pt-2 border-t border-gray-100 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-gray-800 uppercase tracking-wider">
                    AI Decision Thresholds
                  </span>
                  {!thresholdsValid && (
                    <Badge tone="red">
                      Must satisfy: Auto-Reject &lt; Interview &lt; Auto-Shortlist
                    </Badge>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <label className="text-xs font-semibold text-gray-700 block">
                    Auto-Reject (&lt; score)
                    <Input
                      type="number"
                      min={0}
                      max={98}
                      value={autoRejectThreshold}
                      onChange={(e) =>
                        setAutoRejectThreshold(Math.max(0, Math.min(98, Number(e.target.value) || 0)))
                      }
                      className="mt-1"
                    />
                  </label>
                  <label className="text-xs font-semibold text-gray-700 block">
                    Recommend Interview (&ge; score)
                    <Input
                      type="number"
                      min={1}
                      max={99}
                      value={interviewThreshold}
                      onChange={(e) =>
                        setInterviewThreshold(Math.max(1, Math.min(99, Number(e.target.value) || 1)))
                      }
                      className="mt-1"
                    />
                  </label>
                  <label className="text-xs font-semibold text-gray-700 block">
                    Auto-Shortlist (&ge; score)
                    <Input
                      type="number"
                      min={1}
                      max={100}
                      value={autoShortlistThreshold}
                      onChange={(e) =>
                        setAutoShortlistThreshold(
                          Math.max(1, Math.min(100, Number(e.target.value) || 1)),
                        )
                      }
                      className="mt-1"
                    />
                  </label>
                </div>
              </div>

              {algoConfigMsg && (
                <div className="text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-xl px-3 py-2">
                  {algoConfigMsg}
                </div>
              )}

              <div className="flex justify-end">
                <Button
                  disabled={savingAlgoConfig || !weightsValid || !thresholdsValid}
                  onClick={async () => {
                    setSavingAlgoConfig(true)
                    setAlgoConfigMsg("")
                    try {
                      const res = await fetch("/api/intelligence/config", {
        credentials: "include",
                        method: "PUT",
                        headers: {
                          "Content-Type": "application/json",
                          ...(token ? { Authorization: `Bearer ${token}` } : {}),
                        },
                        body: JSON.stringify({
                          skillWeight,
                          semanticWeight,
                          experienceWeight,
                          locationWeight,
                          salaryWeight,
                          autoShortlistThreshold,
                          interviewThreshold,
                          autoRejectThreshold,
                        }),
                      })
                      const body = (await res.json().catch(() => ({}))) as { error?: string }
                      if (!res.ok) {
                        setAlgoConfigMsg(body.error || `Save failed (HTTP ${res.status})`)
                        return
                      }
                      setAlgoConfigMsg("Saved Intelligence Engine weights & thresholds.")
                      setToast("Intelligence Engine configuration saved.")
                    } finally {
                      setSavingAlgoConfig(false)
                    }
                  }}
                >
                  {savingAlgoConfig ? "Saving..." : "Save Scoring Weights"}
                </Button>
              </div>
            </div>
          )
        })()}
      </Card>

      {/* EMAIL TEMPLATES & LOGS */}
      <Card className="p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-gray-900">Email Templates &amp; Delivery Logs</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Customize automated candidate email templates (application received, shortlist, interview, offer, reject) and inspect recent outbound delivery logs.
            </p>
          </div>
          <Button variant="secondary" onClick={() => void loadEmailOps()} disabled={loadingEmailOps}>
            {loadingEmailOps ? "Refreshing..." : "Refresh Templates & Logs"}
          </Button>
        </div>

        {emailTemplates.length > 0 ? (
          <div className="space-y-3">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <label className="font-bold text-gray-700 block">
                Template
                <Select
                  value={selectedTemplateKey}
                  onChange={(e) => {
                    const key = e.target.value
                    setSelectedTemplateKey(key)
                    const tpl = emailTemplates.find((t) => t.key === key)
                    if (tpl) {
                      setTemplateSubject(tpl.subject)
                      setTemplateBody(tpl.body)
                      setTemplateActive(tpl.isActive)
                    }
                  }}
                  className="mt-1"
                >
                  {emailTemplates.map((tpl) => (
                    <option key={tpl.key} value={tpl.key}>
                      {tpl.name} ({tpl.key})
                    </option>
                  ))}
                </Select>
              </label>

              <label className="font-bold text-gray-700 flex items-center gap-2 pt-5">
                <input
                  type="checkbox"
                  checked={templateActive}
                  onChange={(e) => setTemplateActive(e.target.checked)}
                />
                Template Active (auto-send enabled)
              </label>
            </div>

            <label className="text-xs font-bold text-gray-700 block">
              Email Subject
              <Input
                value={templateSubject}
                onChange={(e) => setTemplateSubject(e.target.value)}
                placeholder="Subject line (supports {{candidateName}}, {{jobTitle}}, {{companyName}})"
                className="mt-1"
              />
            </label>

            <label className="text-xs font-bold text-gray-700 block">
              Email Body
              <textarea
                value={templateBody}
                onChange={(e) => setTemplateBody(e.target.value)}
                rows={5}
                className="input mt-1 w-full font-mono text-xs"
                placeholder="Template body..."
              />
            </label>

            <div className="flex justify-end">
              <Button
                disabled={savingTemplate || !selectedTemplateKey}
                onClick={async () => {
                  if (!token || !selectedTemplateKey) return
                  setSavingTemplate(true)
                  try {
                    const current = emailTemplates.find((t) => t.key === selectedTemplateKey)
                    const res = await fetch(`/api/email/templates/${encodeURIComponent(selectedTemplateKey)}`, {
        credentials: "include",
                      method: "PUT",
                      headers: {
                        "Content-Type": "application/json",
                        ...(token ? { Authorization: `Bearer ${token}` } : {}),
                      },
                      body: JSON.stringify({
                        name: current?.name || selectedTemplateKey,
                        subject: templateSubject,
                        body: templateBody,
                        isActive: templateActive,
                      }),
                    })
                    const body = (await res.json().catch(() => ({}))) as { error?: string }
                    if (!res.ok) {
                      setToast(body.error || `Failed to save template (HTTP ${res.status})`)
                      return
                    }
                    setToast(`Saved email template "${selectedTemplateKey}".`)
                    await loadEmailOps()
                  } finally {
                    setSavingTemplate(false)
                  }
                }}
              >
                {savingTemplate ? "Saving..." : "Save Email Template"}
              </Button>
            </div>
          </div>
        ) : (
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
            No email templates loaded yet.
          </div>
        )}

        <div className="space-y-2">
          <div className="text-xs font-bold text-gray-800">Recent Outbound Email Logs ({emailLogs.length})</div>
          <div className="overflow-x-auto border border-slate-200 rounded-xl">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-slate-500 uppercase">
                  <th className="py-2 px-3">Recipient</th>
                  <th className="py-2 px-3">Subject</th>
                  <th className="py-2 px-3">Template</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3">Sent At</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {emailLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-500">
                      No outbound emails logged yet.
                    </td>
                  </tr>
                ) : (
                  emailLogs.slice(0, 20).map((log) => (
                    <tr key={log.id}>
                      <td className="py-2 px-3 font-medium text-slate-800">{log.toEmail}</td>
                      <td className="py-2 px-3 text-slate-700 max-w-xs truncate">{log.subject}</td>
                      <td className="py-2 px-3 text-slate-500">{log.templateKey || "custom"}</td>
                      <td className="py-2 px-3">
                        <Badge tone={log.status === "SENT" ? "green" : log.status === "FAILED" ? "red" : "amber"}>
                          {log.status}
                        </Badge>
                      </td>
                      <td className="py-2 px-3 text-slate-500 whitespace-nowrap">
                        {new Date(log.createdAt).toLocaleString()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Card>

      {/* INVITE MODAL */}
      {inviteModalOpen && (
        <Modal
          open={inviteModalOpen}
          onClose={() => setInviteModalOpen(false)}
          title="Invite Teammate to Workspace"
          footer={
            <>
              <Button variant="secondary" onClick={() => setInviteModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" form="invite-team-form">Create Team Member</Button>
            </>
          }
        >
          <form id="invite-team-form" onSubmit={(e) => void handleInvite(e)} className="space-y-3 text-xs text-gray-700">
            {inviteError && (
              <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-700 font-medium">
                {inviteError}
              </div>
            )}
            <label className="font-bold text-gray-800 block">
              Employee Full Name
              <Input
                type="text"
                placeholder="e.g. Kiran Kumar"
                value={inviteName}
                onChange={(e) => setInviteName(e.target.value)}
                className="mt-1"
                required
              />
            </label>

            <label className="font-bold text-gray-800 block">
              Work Email Address
              <Input
                type="email"
                placeholder="colleague@company.com"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                className="mt-1"
                required
              />
            </label>

            <label className="font-bold text-gray-800 block">
              Initial Password
              <Input
                type="password"
                placeholder="Min 8 chars, max 72 bytes, non-common"
                value={invitePassword}
                onChange={(e) => setInvitePassword(e.target.value)}
                className="mt-1"
                required
                minLength={8}
              />
              <span className="block text-[11px] font-normal text-gray-500 mt-1">
                At least 8 characters (72 UTF-8 bytes max). Avoid common passwords like password123.
              </span>
            </label>

            <label className="font-bold text-gray-800 block">
              Dedicated Team Role
              <Select
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as "RECRUITER" | "HIRING_MANAGER" | "INTERVIEWER" | "COMPANY_ADMIN")}
                className="mt-1"
              >
                <option value="RECRUITER">RECRUITER (Full pipeline &amp; candidate outreach)</option>
                <option value="HIRING_MANAGER">HIRING_MANAGER (Scorecards &amp; offer approvals)</option>
                <option value="INTERVIEWER">INTERVIEWER (Assigned panel interviews only)</option>
                <option value="COMPANY_ADMIN">COMPANY_ADMIN (Manage enterprise team &amp; settings)</option>
              </Select>
            </label>
          </form>
        </Modal>
      )}

      {/* REMOVE MEMBER CONFIRM MODAL */}
      {removeTarget && (
        <Modal
          open={Boolean(removeTarget)}
          onClose={() => {
            setRemoveTarget(null)
            setRemoveConfirmEmail("")
          }}
          title="Remove Team Member"
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  setRemoveTarget(null)
                  setRemoveConfirmEmail("")
                }}
              >
                Cancel
              </Button>
              <Button
                onClick={() => void handleRemoveMember()}
                disabled={removeConfirmEmail.trim().toLowerCase() !== removeTarget.email.toLowerCase()}
              >
                Confirm Removal
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-xs text-gray-700">
            <p>
              To permanently remove <strong>{removeTarget.name}</strong>, type their email address{" "}
              <code className="font-mono text-gray-900">{removeTarget.email}</code> below:
            </p>
            <Input
              type="email"
              placeholder={removeTarget.email}
              value={removeConfirmEmail}
              onChange={(e) => setRemoveConfirmEmail(e.target.value)}
            />
          </div>
        </Modal>
      )}

      {/* Global Toast */}
      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>
            ×
          </Button>
        </div>
      )}
    </div>
  )
}

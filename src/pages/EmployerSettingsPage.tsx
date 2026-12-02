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
  const [aiStatusMsg, setAiStatusMsg] = useState("")

  useEffect(() => {
    if (!token) return
    void fetch("/api/settings/ai", {
      headers: { Authorization: `Bearer ${token}` },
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
      })
      .catch(() => undefined)
  }, [token])

  const [orgName, setOrgName] = useState(user?.organizationName?.trim() || "")
  const [orgGstin, setOrgGstin] = useState("")
  const [orgDomain, setOrgDomain] = useState(user?.email?.split("@")[1] || "")
  const [orgHeadquarters, setOrgHeadquarters] = useState("")

  const teamMemberRole =
    user?.role === "HIRING_MANAGER"
      ? "Hiring Manager"
      : user?.role === "INTERVIEWER"
        ? "Interviewer"
        : user?.role === "COMPANY_ADMIN"
          ? "Company Administrator"
          : user?.role === "SUPER_ADMIN"
            ? "Platform Admin"
            : "Recruiter"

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
  const [inviteRole, setInviteRole] = useState<"RECRUITER" | "HIRING_MANAGER" | "INTERVIEWER" | "COMPANY_ADMIN">("RECRUITER")

  useEffect(() => {
    if (!token) return
    void fetch("/api/team", {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { members?: Array<{ id: string; fullName: string; email: string; role: string; isActive: boolean }> } | null) => {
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

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!inviteName.trim() || !inviteEmail.trim() || !invitePassword || !token) return
    try {
      const res = await fetch("/api/team", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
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
        setToast(body.error || "Failed to create team member.")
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
      setInviteModalOpen(false)
      setToast(`Created employee ${body.member.fullName} (${body.member.role}).`)
    } catch {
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
            <Badge tone="green">GSTIN Verified</Badge>
            <Badge tone="blue">Enterprise Tier</Badge>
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
          <Button onClick={() => setToast("Saved organization settings to master registry!")}>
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
          {teamMembers.map((m) => (
            <div key={m.id} className="py-3 flex items-center justify-between">
              <div>
                <strong className="text-gray-900 block text-sm">{m.name}</strong>
                <span className="text-gray-500">{m.email}</span>
              </div>
              <div className="flex items-center gap-3">
                <Badge tone="blue">{m.role}</Badge>
                <Badge tone="green">{m.status}</Badge>
              </div>
            </div>
          ))}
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
                if (!token) return
                setAiStatusMsg("Testing connection...")
                const res = await fetch("/api/settings/ai/test", {
                  method: "POST",
                  headers: { Authorization: `Bearer ${token}` },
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
                if (!token) return
                const res = await fetch("/api/settings/ai", {
                  method: "PUT",
                  headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${token}`,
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
              if (!token) return
              const res = await fetch("/api/settings/imap/sync", {
                method: "POST",
                headers: { Authorization: `Bearer ${token}` },
              })
              const body = (await res.json().catch(() => ({}))) as { syncedCount?: number; error?: string }
              setToast(body.error || `Synced ${body.syncedCount ?? 0} new recruiting emails.`)
            }}
          >
            Sync IMAP Inbox Now
          </Button>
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
                placeholder="Minimum 6 characters"
                value={invitePassword}
                onChange={(e) => setInvitePassword(e.target.value)}
                className="mt-1"
                required
                minLength={6}
              />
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

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react"
import {
  Check,
  CheckCheck,
  CheckCircle2,
  Download,
  MessageCircle,
  MessageSquarePlus,
  Plus,
  Send,
  Settings,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react"
import { Badge, Button, Card, Input, Modal, Select } from "../components/ui"
import { useAuth } from "../context/AuthContext"
import { getToken } from "../lib/authToken"

const STAGES = ["New", "Qualified", "Engaged", "Interview", "Converted", "Opted Out"] as const

interface WhatsAppContact {
  id: string
  fullName: string
  phone: string
  email: string
  stage: string
  tags: string[]
  notes: string
  optedIn: boolean
  unreadCount: number
  lastMessageAt: string | null
  lastMessage: string | null
  lastMessageDirection: string | null
}

interface WhatsAppMessage {
  id: string
  direction: "OUTBOUND" | "INBOUND"
  messageType: "TEXT" | "TEMPLATE"
  body: string
  templateName: string | null
  status: string
  senderName: string
  createdAt: string
}

interface WhatsAppTemplate {
  id: string
  name: string
  category: string
  language: string
  bodyText: string
  status: string
}

interface WhatsAppConfig {
  mode: "MOCK" | "CLOUD_API"
  phoneNumberId: string
  wabaId: string
  displayPhone: string
  webhookVerifyToken: string
  hasAccessToken: boolean
}

function stageTone(stage: string): "blue" | "green" | "amber" | "purple" | "red" | "neutral" {
  switch (stage) {
    case "New":
      return "blue"
    case "Qualified":
      return "purple"
    case "Engaged":
      return "amber"
    case "Interview":
      return "blue"
    case "Converted":
      return "green"
    case "Opted Out":
      return "red"
    default:
      return "neutral"
  }
}

export function WhatsAppCrmPage() {
  const { user } = useAuth()
  const isAdmin = user?.role === "COMPANY_ADMIN" || user?.role === "SUPER_ADMIN"

  const [activeTab, setActiveTab] = useState<"inbox" | "campaigns">("inbox")
  const [contacts, setContacts] = useState<WhatsAppContact[]>([])
  const [stageCounts, setStageCounts] = useState<Record<string, number>>({})
  const [stageFilter, setStageFilter] = useState("ALL")
  const [searchQuery, setSearchQuery] = useState("")
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null)
  const [messages, setMessages] = useState<WhatsAppMessage[]>([])
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([])
  const [config, setConfig] = useState<WhatsAppConfig>({
    mode: "MOCK",
    phoneNumberId: "",
    wabaId: "",
    displayPhone: "",
    webhookVerifyToken: "",
    hasAccessToken: false,
  })

  const [composerText, setComposerText] = useState("")
  const [sending, setSending] = useState(false)
  const [draftingAi, setDraftingAi] = useState(false)
  const [notesDraft, setNotesDraft] = useState("")
  const [tagsDraft, setTagsDraft] = useState("")
  const [toast, setToast] = useState("")

  // Modals
  const [addContactOpen, setAddContactOpen] = useState(false)
  const [newContactName, setNewContactName] = useState("")
  const [newContactPhone, setNewContactPhone] = useState("")
  const [newContactEmail, setNewContactEmail] = useState("")
  const [newContactStage, setNewContactStage] = useState<(typeof STAGES)[number]>("New")

  const [settingsOpen, setSettingsOpen] = useState(false)
  const [cfgMode, setCfgMode] = useState<"MOCK" | "CLOUD_API">("MOCK")
  const [cfgPhoneId, setCfgPhoneId] = useState("")
  const [cfgWabaId, setCfgWabaId] = useState("")
  const [cfgDisplayPhone, setCfgDisplayPhone] = useState("")
  const [cfgVerifyToken, setCfgVerifyToken] = useState("")
  const [cfgAccessToken, setCfgAccessToken] = useState("")

  // Broadcast & Template state
  const [broadcastStage, setBroadcastStage] = useState("ALL")
  const [broadcastTemplateId, setBroadcastTemplateId] = useState("")
  const [broadcastBody, setBroadcastBody] = useState(
    "Hi {{name}}, thanks for connecting with us! Reply here if you'd like to schedule a quick chat.",
  )
  const [broadcasting, setBroadcasting] = useState(false)

  const [newTplName, setNewTplName] = useState("")
  const [newTplCategory, setNewTplCategory] = useState<"UTILITY" | "MARKETING">("UTILITY")
  const [newTplBody, setNewTplBody] = useState("")

  const authHeader = useCallback((): Record<string, string> => {
    const token = getToken()
    return token ? { Authorization: `Bearer ${token}` } : {}
  }, [])

  const loadContacts = useCallback(async () => {
    const params = new URLSearchParams()
    if (stageFilter !== "ALL") params.set("stage", stageFilter)
    if (searchQuery.trim()) params.set("q", searchQuery.trim())
    const res = await fetch(`/api/whatsapp/contacts?${params.toString()}`, {
      credentials: "include",
      headers: authHeader(),
    })
    if (!res.ok) return
    const data = (await res.json()) as {
      contacts?: WhatsAppContact[]
      stageCounts?: Record<string, number>
    }
    if (Array.isArray(data.contacts)) {
      setContacts(data.contacts)
      setSelectedContactId((prev) =>
        prev && data.contacts!.some((c) => c.id === prev)
          ? prev
          : data.contacts![0]?.id ?? null,
      )
    }
    if (data.stageCounts) setStageCounts(data.stageCounts)
  }, [stageFilter, searchQuery, authHeader])

  const loadTemplatesAndConfig = useCallback(async () => {
    const [tplRes, cfgRes] = await Promise.all([
      fetch("/api/whatsapp/templates", { credentials: "include", headers: authHeader() }),
      fetch("/api/whatsapp/config", { credentials: "include", headers: authHeader() }),
    ])
    if (tplRes.ok) {
      const data = (await tplRes.json()) as { templates?: WhatsAppTemplate[] }
      if (Array.isArray(data.templates)) setTemplates(data.templates)
    }
    if (cfgRes.ok) {
      const data = (await cfgRes.json()) as { config?: WhatsAppConfig }
      if (data.config) {
        setConfig(data.config)
        setCfgMode(data.config.mode)
        setCfgPhoneId(data.config.phoneNumberId)
        setCfgWabaId(data.config.wabaId)
        setCfgDisplayPhone(data.config.displayPhone)
        setCfgVerifyToken(data.config.webhookVerifyToken)
      }
    }
  }, [authHeader])

  const loadMessages = useCallback(
    async (contactId: string) => {
      const res = await fetch(`/api/whatsapp/contacts/${contactId}/messages`, {
        credentials: "include",
        headers: authHeader(),
      })
      if (!res.ok) return
      const data = (await res.json()) as { messages?: WhatsAppMessage[] }
      if (Array.isArray(data.messages)) {
        setMessages(data.messages)
        setContacts((prev) =>
          prev.map((c) => (c.id === contactId ? { ...c, unreadCount: 0 } : c)),
        )
        void fetch(`/api/whatsapp/contacts/${contactId}/read`, {
          method: "POST",
          credentials: "include",
          headers: authHeader(),
        }).catch(() => undefined)
      }
    },
    [authHeader],
  )

  useEffect(() => {
    void loadContacts()
  }, [loadContacts])

  useEffect(() => {
    void loadTemplatesAndConfig()
  }, [loadTemplatesAndConfig])

  const selectedContact = useMemo(
    () => contacts.find((c) => c.id === selectedContactId) ?? null,
    [contacts, selectedContactId],
  )

  useEffect(() => {
    if (!selectedContactId) {
      setMessages([])
      return
    }
    void loadMessages(selectedContactId)
  }, [selectedContactId, loadMessages])

  useEffect(() => {
    setNotesDraft(selectedContact?.notes ?? "")
    setTagsDraft((selectedContact?.tags ?? []).join(", "))
  }, [selectedContact?.id, selectedContact?.notes, selectedContact?.tags])

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedContact || !composerText.trim() || sending) return
    setSending(true)
    try {
      const res = await fetch(`/api/whatsapp/contacts/${selectedContact.id}/messages`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ body: composerText.trim(), messageType: "TEXT" }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        message?: WhatsAppMessage
        error?: string
      }
      if (data.message) {
        setMessages((prev) => [...prev, data.message!])
        setComposerText("")
        void loadContacts()
      }
      if (!res.ok) {
        setToast(data.error || "Message failed to send.")
      }
    } catch {
      setToast("Network error while sending WhatsApp message.")
    } finally {
      setSending(false)
    }
  }

  const handleSimulateInbound = async () => {
    if (!selectedContact) return
    const reply = window.prompt(
      `Simulate an incoming WhatsApp reply from ${selectedContact.fullName}:`,
      "Hi! Yes, I am available for an interview tomorrow at 3 PM.",
    )
    if (!reply?.trim()) return
    const res = await fetch(`/api/whatsapp/contacts/${selectedContact.id}/simulate-inbound`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...authHeader() },
      body: JSON.stringify({ body: reply.trim() }),
    })
    if (res.ok) {
      await loadMessages(selectedContact.id)
      await loadContacts()
      setToast("Simulated inbound WhatsApp reply received.")
    }
  }

  const handleAiDraft = async () => {
    if (!selectedContact || draftingAi) return
    setDraftingAi(true)
    try {
      const res = await fetch(`/api/whatsapp/contacts/${selectedContact.id}/ai-draft`, {
        method: "POST",
        credentials: "include",
        headers: authHeader(),
      })
      const data = (await res.json().catch(() => ({}))) as { draft?: string }
      if (res.ok && data.draft) {
        setComposerText(data.draft)
      } else {
        setToast("Could not generate AI draft.")
      }
    } finally {
      setDraftingAi(false)
    }
  }

  const handleUpdateContact = async (patch: Record<string, unknown>) => {
    if (!selectedContact) return
    const res = await fetch(`/api/whatsapp/contacts/${selectedContact.id}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...authHeader() },
      body: JSON.stringify(patch),
    })
    const data = (await res.json().catch(() => ({}))) as {
      contact?: WhatsAppContact
      error?: string
    }
    if (res.ok && data.contact) {
      setContacts((prev) =>
        prev.map((c) => (c.id === selectedContact.id ? { ...c, ...data.contact } : c)),
      )
      setToast("Contact updated.")
    } else {
      setToast(data.error || "Failed to update contact.")
    }
  }

  const handleDeleteContact = async () => {
    if (!selectedContact) return
    const res = await fetch(`/api/whatsapp/contacts/${selectedContact.id}`, {
      method: "DELETE",
      credentials: "include",
      headers: authHeader(),
    })
    if (res.ok) {
      setContacts((prev) => prev.filter((c) => c.id !== selectedContact.id))
      setSelectedContactId(null)
      setToast(`Removed ${selectedContact.fullName}.`)
    }
  }

  const handleCreateContact = async (e: FormEvent) => {
    e.preventDefault()
    if (!newContactName.trim() || !newContactPhone.trim()) return
    const res = await fetch("/api/whatsapp/contacts", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...authHeader() },
      body: JSON.stringify({
        fullName: newContactName.trim(),
        phone: newContactPhone.trim(),
        email: newContactEmail.trim(),
        stage: newContactStage,
      }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      contact?: WhatsAppContact
      error?: string
    }
    if (!res.ok || !data.contact) {
      setToast(data.error || "Failed to add contact.")
      return
    }
    setNewContactName("")
    setNewContactPhone("")
    setNewContactEmail("")
    setAddContactOpen(false)
    await loadContacts()
    setSelectedContactId(data.contact.id)
    setToast(`Added ${data.contact.fullName} to WhatsApp CRM.`)
  }

  const handleImportCandidates = async () => {
    const res = await fetch("/api/whatsapp/contacts/import-candidates", {
      method: "POST",
      credentials: "include",
      headers: authHeader(),
    })
    const data = (await res.json().catch(() => ({}))) as { imported?: number; error?: string }
    if (res.ok) {
      await loadContacts()
      setToast(`Synced ${data.imported ?? 0} candidate contact(s) with phone numbers.`)
    } else {
      setToast(data.error || "Import failed.")
    }
  }

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault()
    const res = await fetch("/api/whatsapp/config", {
      method: "PUT",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...authHeader() },
      body: JSON.stringify({
        mode: cfgMode,
        phoneNumberId: cfgPhoneId.trim(),
        wabaId: cfgWabaId.trim(),
        displayPhone: cfgDisplayPhone.trim(),
        webhookVerifyToken: cfgVerifyToken.trim(),
        ...(cfgAccessToken.trim() ? { accessToken: cfgAccessToken.trim() } : {}),
      }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      config?: WhatsAppConfig
      error?: string
    }
    if (res.ok && data.config) {
      setConfig(data.config)
      setCfgAccessToken("")
      setSettingsOpen(false)
      setToast(`Saved WhatsApp configuration (${data.config.mode}).`)
    } else {
      setToast(data.error || "Failed to save configuration.")
    }
  }

  const handleBroadcast = async (e: FormEvent) => {
    e.preventDefault()
    if (!broadcastBody.trim() || broadcasting) return
    setBroadcasting(true)
    try {
      const res = await fetch("/api/whatsapp/broadcast", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({
          stage: broadcastStage,
          ...(broadcastTemplateId ? { templateId: broadcastTemplateId } : {}),
          body: broadcastBody.trim(),
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        sent?: number
        failed?: number
        skippedOptOut?: number
        error?: string
      }
      if (res.ok) {
        setToast(
          `Broadcast complete: ${data.sent ?? 0} sent, ${data.skippedOptOut ?? 0} opted-out skipped, ${data.failed ?? 0} failed.`,
        )
        void loadContacts()
      } else {
        setToast(data.error || "Broadcast failed.")
      }
    } finally {
      setBroadcasting(false)
    }
  }

  const handleCreateTemplate = async (e: FormEvent) => {
    e.preventDefault()
    if (!newTplName.trim() || !newTplBody.trim()) return
    const res = await fetch("/api/whatsapp/templates", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...authHeader() },
      body: JSON.stringify({
        name: newTplName.trim().toLowerCase().replace(/\s+/g, "_"),
        category: newTplCategory,
        bodyText: newTplBody.trim(),
      }),
    })
    const data = (await res.json().catch(() => ({}))) as {
      template?: WhatsAppTemplate
      error?: string
    }
    if (res.ok && data.template) {
      setTemplates((prev) => [data.template!, ...prev])
      setNewTplName("")
      setNewTplBody("")
      setToast(`Created template "${data.template.name}".`)
    } else {
      setToast(data.error || "Failed to create template.")
    }
  }

  const totalContacts = Object.values(stageCounts).reduce((a, b) => a + b, 0)

  return (
    <div className="space-y-5 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="eyebrow text-emerald-700">WhatsApp Business CRM</span>
            <Badge tone={config.mode === "CLOUD_API" ? "green" : "amber"}>
              {config.mode === "CLOUD_API" ? "Meta Cloud API Live" : "Sandbox Mock Mode"}
            </Badge>
            <Badge tone="neutral">{totalContacts} Contacts</Badge>
          </div>
          <h1 className="text-2xl font-extrabold text-gray-900 tracking-tight mt-1">
            Shared Inbox, Pipeline &amp; Broadcasts
          </h1>
          <p className="text-xs text-gray-600 mt-0.5">
            Engage leads &amp; candidates over WhatsApp, track CRM stages, draft AI replies, and run template broadcasts.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" onClick={() => void handleImportCandidates()}>
            <Download size={14} /> Sync Candidates
          </Button>
          <Button variant="secondary" onClick={() => setAddContactOpen(true)}>
            <UserPlus size={14} /> Add Contact
          </Button>
          {isAdmin && (
            <Button variant="secondary" onClick={() => setSettingsOpen(true)}>
              <Settings size={14} /> Cloud API Config
            </Button>
          )}
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-gray-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveTab("inbox")}
          className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
            activeTab === "inbox"
              ? "bg-emerald-600 text-white"
              : "bg-gray-100 text-gray-700 hover:bg-gray-200"
          }`}
        >
          <MessageCircle size={14} /> Team Inbox &amp; Pipeline
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("campaigns")}
          className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
            activeTab === "campaigns"
              ? "bg-emerald-600 text-white"
              : "bg-gray-100 text-gray-700 hover:bg-gray-200"
          }`}
        >
          <Users size={14} /> Templates &amp; Broadcasts
        </button>
      </div>

      {activeTab === "inbox" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Left: Contact list & stage filter */}
          <Card className="lg:col-span-4 p-3 flex flex-col h-[620px]">
            <Input
              placeholder="Search name, phone, email..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="mb-2 text-xs"
            />
            <div className="flex flex-wrap gap-1 mb-3">
              <button
                type="button"
                onClick={() => setStageFilter("ALL")}
                className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                  stageFilter === "ALL" ? "bg-gray-900 text-white" : "bg-gray-100 text-gray-600"
                }`}
              >
                All ({totalContacts})
              </button>
              {STAGES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStageFilter(st)}
                  className={`px-2 py-1 rounded text-[11px] font-semibold cursor-pointer ${
                    stageFilter === st ? "bg-emerald-600 text-white" : "bg-gray-100 text-gray-600"
                  }`}
                >
                  {st} ({stageCounts[st] ?? 0})
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-gray-100">
              {contacts.length === 0 ? (
                <div className="text-center py-12 text-xs text-gray-500">
                  No contacts yet. Click <strong>Add Contact</strong> or <strong>Sync Candidates</strong>.
                </div>
              ) : (
                contacts.map((c) => {
                  const active = c.id === selectedContactId
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setSelectedContactId(c.id)}
                      className={`w-full text-left p-2.5 rounded-lg transition cursor-pointer ${
                        active ? "bg-emerald-50 border border-emerald-200" : "hover:bg-gray-50"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <strong className="text-xs text-gray-900 truncate">{c.fullName}</strong>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {c.unreadCount > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                              {c.unreadCount}
                            </span>
                          )}
                          <Badge tone={stageTone(c.stage)}>{c.stage}</Badge>
                        </div>
                      </div>
                      <span className="text-[11px] text-gray-500 block">+{c.phone}</span>
                      {c.lastMessage && (
                        <p className="text-[11px] text-gray-600 truncate mt-1">
                          {c.lastMessageDirection === "OUTBOUND" ? "You: " : ""}
                          {c.lastMessage}
                        </p>
                      )}
                    </button>
                  )
                })
              )}
            </div>
          </Card>

          {/* Center: Chat Thread */}
          <Card className="lg:col-span-5 p-4 flex flex-col h-[620px]">
            {selectedContact ? (
              <>
                <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                  <div>
                    <strong className="text-sm text-gray-900 block">
                      {selectedContact.fullName}
                    </strong>
                    <span className="text-[11px] text-gray-500">+{selectedContact.phone}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="secondary" onClick={() => void handleSimulateInbound()}>
                      <MessageSquarePlus size={13} /> Simulate Reply
                    </Button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto py-3 space-y-2.5">
                  {messages.length === 0 ? (
                    <div className="text-center py-12 text-xs text-gray-400">
                      No messages yet. Send a WhatsApp message or use a template below.
                    </div>
                  ) : (
                    messages.map((m) => {
                      const outbound = m.direction === "OUTBOUND"
                      return (
                        <div
                          key={m.id}
                          className={`flex ${outbound ? "justify-end" : "justify-start"}`}
                        >
                          <div
                            className={`max-w-[80%] rounded-xl px-3 py-2 text-xs shadow-2xs ${
                              outbound
                                ? "bg-emerald-600 text-white"
                                : "bg-gray-100 text-gray-900"
                            }`}
                          >
                            <p className="whitespace-pre-wrap leading-relaxed">{m.body}</p>
                            <div
                              className={`flex items-center justify-end gap-1 mt-1 text-[10px] ${
                                outbound ? "text-emerald-100" : "text-gray-400"
                              }`}
                            >
                              <span>
                                {new Date(m.createdAt).toLocaleTimeString([], {
                                  hour: "2-digit",
                                  minute: "2-digit",
                                })}
                              </span>
                              {outbound &&
                                (m.status === "DELIVERED" || m.status === "READ" ? (
                                  <CheckCheck size={12} />
                                ) : (
                                  <Check size={12} />
                                ))}
                            </div>
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>

                <div className="border-t border-gray-100 pt-3 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      variant="secondary"
                      onClick={() => void handleAiDraft()}
                      disabled={draftingAi}
                    >
                      <Sparkles size={13} /> {draftingAi ? "Drafting..." : "AI Draft Reply"}
                    </Button>
                    {templates.length > 0 && (
                      <Select
                        aria-label="Insert template"
                        value=""
                        onChange={(e) => {
                          const tpl = templates.find((t) => t.id === e.target.value)
                          if (tpl) {
                            setComposerText(
                              tpl.bodyText.replace(/\{\{\s*name\s*\}\}/gi, selectedContact.fullName),
                            )
                          }
                        }}
                        className="text-xs w-44"
                      >
                        <option value="">Insert template...</option>
                        {templates.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </Select>
                    )}
                  </div>

                  <form onSubmit={(e) => void handleSendMessage(e)} className="flex gap-2">
                    <Input
                      placeholder={
                        selectedContact.optedIn
                          ? "Type a WhatsApp message..."
                          : "Contact has opted out"
                      }
                      value={composerText}
                      onChange={(e) => setComposerText(e.target.value)}
                      disabled={!selectedContact.optedIn || sending}
                    />
                    <Button
                      type="submit"
                      disabled={!selectedContact.optedIn || !composerText.trim() || sending}
                    >
                      <Send size={14} /> Send
                    </Button>
                  </form>
                </div>
              </>
            ) : (
              <div className="flex-1 flex items-center justify-center text-xs text-gray-400">
                Select a contact to view their WhatsApp conversation.
              </div>
            )}
          </Card>

          {/* Right: CRM Pipeline & Contact Details */}
          <Card className="lg:col-span-3 p-4 space-y-4 h-[620px] overflow-y-auto">
            {selectedContact ? (
              <>
                <div className="flex items-center justify-between border-b border-gray-100 pb-2">
                  <h3 className="text-sm font-bold text-gray-900">CRM Pipeline Details</h3>
                  <button
                    type="button"
                    onClick={() => void handleDeleteContact()}
                    className="text-gray-400 hover:text-red-600 cursor-pointer"
                    title="Delete contact"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                <label className="block text-xs font-bold text-gray-700">
                  Pipeline Stage
                  <Select
                    value={selectedContact.stage}
                    onChange={(e) => void handleUpdateContact({ stage: e.target.value })}
                    className="mt-1"
                  >
                    {STAGES.map((st) => (
                      <option key={st} value={st}>
                        {st}
                      </option>
                    ))}
                  </Select>
                </label>

                <label className="flex items-center gap-2 text-xs font-semibold text-gray-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedContact.optedIn}
                    onChange={(e) => void handleUpdateContact({ optedIn: e.target.checked })}
                  />
                  WhatsApp Opt-In Consent Active
                </label>

                <label className="block text-xs font-bold text-gray-700">
                  Tags (comma-separated)
                  <Input
                    value={tagsDraft}
                    onChange={(e) => setTagsDraft(e.target.value)}
                    placeholder="vip, backend, bengaluru"
                    className="mt-1"
                  />
                </label>

                <label className="block text-xs font-bold text-gray-700">
                  CRM Notes
                  <textarea
                    className="input min-h-[120px] py-2 mt-1 text-xs"
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    placeholder="Add context, call notes, or follow-up reminders..."
                  />
                </label>

                <Button
                  className="w-full"
                  onClick={() =>
                    void handleUpdateContact({
                      notes: notesDraft,
                      tags: tagsDraft
                        .split(",")
                        .map((t) => t.trim())
                        .filter(Boolean),
                    })
                  }
                >
                  Save Notes &amp; Tags
                </Button>
              </>
            ) : (
              <div className="text-xs text-gray-400 text-center py-12">No contact selected.</div>
            )}
          </Card>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Broadcast Sender */}
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-bold text-gray-900">Send WhatsApp Broadcast</h2>
            <form onSubmit={(e) => void handleBroadcast(e)} className="space-y-3 text-xs">
              <label className="block font-bold text-gray-700">
                Target Pipeline Stage
                <Select
                  value={broadcastStage}
                  onChange={(e) => setBroadcastStage(e.target.value)}
                  className="mt-1"
                >
                  <option value="ALL">All Opted-In Contacts</option>
                  {STAGES.filter((s) => s !== "Opted Out").map((st) => (
                    <option key={st} value={st}>
                      {st} ({stageCounts[st] ?? 0})
                    </option>
                  ))}
                </Select>
              </label>

              <label className="block font-bold text-gray-700">
                Template (optional)
                <Select
                  value={broadcastTemplateId}
                  onChange={(e) => {
                    setBroadcastTemplateId(e.target.value)
                    const tpl = templates.find((t) => t.id === e.target.value)
                    if (tpl) setBroadcastBody(tpl.bodyText)
                  }}
                  className="mt-1"
                >
                  <option value="">Custom free-text (24h session window)</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} ({t.category})
                    </option>
                  ))}
                </Select>
              </label>

              <label className="block font-bold text-gray-700">
                Message Body (supports {"{{name}}"})
                <textarea
                  className="input min-h-[110px] py-2 mt-1"
                  value={broadcastBody}
                  onChange={(e) => setBroadcastBody(e.target.value)}
                  required
                />
              </label>

              <Button type="submit" disabled={broadcasting}>
                <Send size={14} /> {broadcasting ? "Sending Broadcast..." : "Launch Broadcast"}
              </Button>
            </form>
          </Card>

          {/* Templates */}
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-bold text-gray-900">WhatsApp Templates</h2>
            <form onSubmit={(e) => void handleCreateTemplate(e)} className="space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <Input
                  placeholder="template_name_snake_case"
                  value={newTplName}
                  onChange={(e) => setNewTplName(e.target.value)}
                  required
                />
                <Select
                  value={newTplCategory}
                  onChange={(e) => setNewTplCategory(e.target.value as "UTILITY" | "MARKETING")}
                >
                  <option value="UTILITY">UTILITY</option>
                  <option value="MARKETING">MARKETING</option>
                </Select>
              </div>
              <textarea
                className="input min-h-[70px] py-2"
                placeholder="Hi {{name}}, ..."
                value={newTplBody}
                onChange={(e) => setNewTplBody(e.target.value)}
                required
              />
              <Button type="submit" variant="secondary">
                <Plus size={14} /> Save Template
              </Button>
            </form>

            <div className="divide-y divide-gray-100 max-h-64 overflow-y-auto text-xs">
              {templates.map((t) => (
                <div key={t.id} className="py-2.5 space-y-1">
                  <div className="flex items-center justify-between">
                    <strong className="font-mono text-gray-900">{t.name}</strong>
                    <Badge tone="green">{t.category}</Badge>
                  </div>
                  <p className="text-gray-600">{t.bodyText}</p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* Add Contact Modal */}
      {addContactOpen && (
        <Modal
          open={addContactOpen}
          onClose={() => setAddContactOpen(false)}
          title="Add WhatsApp Contact"
          footer={
            <>
              <Button variant="secondary" onClick={() => setAddContactOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" form="add-wa-contact-form">
                Save Contact
              </Button>
            </>
          }
        >
          <form
            id="add-wa-contact-form"
            onSubmit={(e) => void handleCreateContact(e)}
            className="space-y-3 text-xs"
          >
            <label className="block font-bold text-gray-700">
              Full Name
              <Input
                value={newContactName}
                onChange={(e) => setNewContactName(e.target.value)}
                placeholder="e.g. Aarav Sharma"
                className="mt-1"
                required
              />
            </label>
            <label className="block font-bold text-gray-700">
              WhatsApp Phone Number
              <Input
                value={newContactPhone}
                onChange={(e) => setNewContactPhone(e.target.value)}
                placeholder="e.g. +91 98765 43210"
                className="mt-1"
                required
              />
            </label>
            <label className="block font-bold text-gray-700">
              Email (optional)
              <Input
                type="email"
                value={newContactEmail}
                onChange={(e) => setNewContactEmail(e.target.value)}
                placeholder="aarav@example.com"
                className="mt-1"
              />
            </label>
            <label className="block font-bold text-gray-700">
              Initial CRM Stage
              <Select
                value={newContactStage}
                onChange={(e) => setNewContactStage(e.target.value as (typeof STAGES)[number])}
                className="mt-1"
              >
                {STAGES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </Select>
            </label>
          </form>
        </Modal>
      )}

      {/* Cloud API Config Modal */}
      {settingsOpen && (
        <Modal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          title="Meta WhatsApp Business Cloud API"
          footer={
            <>
              <Button variant="secondary" onClick={() => setSettingsOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" form="wa-config-form">
                Save Configuration
              </Button>
            </>
          }
        >
          <form
            id="wa-config-form"
            onSubmit={(e) => void handleSaveConfig(e)}
            className="space-y-3 text-xs"
          >
            <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] text-slate-700">
              Webhook Callback URL:{" "}
              <code className="font-mono font-semibold">
                {window.location.origin}/api/whatsapp/webhook
              </code>
            </div>
            <label className="block font-bold text-gray-700">
              Delivery Mode
              <Select
                value={cfgMode}
                onChange={(e) => setCfgMode(e.target.value as "MOCK" | "CLOUD_API")}
                className="mt-1"
              >
                <option value="MOCK">Sandbox Mock Mode (test locally without Meta keys)</option>
                <option value="CLOUD_API">Meta Cloud API v21.0 (Live)</option>
              </Select>
            </label>
            <label className="block font-bold text-gray-700">
              Phone Number ID
              <Input
                value={cfgPhoneId}
                onChange={(e) => setCfgPhoneId(e.target.value)}
                placeholder="e.g. 123456789012345"
                className="mt-1 font-mono"
              />
            </label>
            <label className="block font-bold text-gray-700">
              WhatsApp Business Account ID (WABA ID)
              <Input
                value={cfgWabaId}
                onChange={(e) => setCfgWabaId(e.target.value)}
                placeholder="e.g. 987654321098765"
                className="mt-1 font-mono"
              />
            </label>
            <label className="block font-bold text-gray-700">
              Display Phone Number
              <Input
                value={cfgDisplayPhone}
                onChange={(e) => setCfgDisplayPhone(e.target.value)}
                placeholder="+91 98765 43210"
                className="mt-1"
              />
            </label>
            <label className="block font-bold text-gray-700">
              Webhook Verify Token
              <Input
                value={cfgVerifyToken}
                onChange={(e) => setCfgVerifyToken(e.target.value)}
                placeholder="my-secret-verify-token"
                className="mt-1 font-mono"
              />
            </label>
            <label className="block font-bold text-gray-700">
              Permanent Access Token{" "}
              {config.hasAccessToken && (
                <span className="font-normal text-emerald-700">(Saved — leave blank to keep)</span>
              )}
              <Input
                type="password"
                value={cfgAccessToken}
                onChange={(e) => setCfgAccessToken(e.target.value)}
                placeholder={config.hasAccessToken ? "••••••••••••" : "EAAG..."}
                className="mt-1 font-mono"
              />
            </label>
          </form>
        </Modal>
      )}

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

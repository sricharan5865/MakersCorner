import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import {
  AlertTriangle,
  Check,
  CheckCheck,
  CheckCircle2,
  Download,
  History,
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
import { fetchWithTimeout } from "../lib/apiClient"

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
  waMessageId?: string | null
  status: string
  senderName: string
  createdAt: string
}

interface WhatsAppReportBucket {
  total: number
  outbound: number
  inbound: number
  sent: number
  delivered: number
  read: number
  failed: number
}

interface WhatsAppReport {
  live: WhatsAppReportBucket
  sandbox: WhatsAppReportBucket
}

function isSimulatedMessage(msg: Pick<WhatsAppMessage, "waMessageId">): boolean {
  const id = msg.waMessageId ?? ""
  return id.startsWith("wamid.sim_") || id.startsWith("wamid.mock_")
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

// MC-255: Local-only template revision & delivered campaign snapshot records
interface TemplateRevision {
  rev: number
  bodyText: string
  category: string
  savedAt: string
}

interface CampaignSnapshot {
  id: string
  sentAt: string
  stage: string
  templateId: string | null
  templateName: string
  templateRev: number
  frozenBodyText: string
  jobTitle?: string | null
  sentCount: number
  failedCount: number
  skippedOptOut: number
}

// MC-256: Local-only archived phone delivery history
interface PhoneHistoryEntry {
  oldPhone: string
  newPhone: string
  changedAt: string
  archivedReceipts: Array<{
    id: string
    direction: string
    body: string
    status: string
    createdAt: string
  }>
}

interface ActiveJobLite {
  id: string
  title: string
  status?: string
}

const WA_REV_KEY = "tn-wa-template-revisions-v1"
const WA_SNAP_KEY = "tn-wa-campaign-snapshots-v1"
const WA_PHONE_HIST_KEY = "tn-wa-phone-history-v1"
const WA_RECONSENT_KEY = "tn-wa-phone-reconsent-v1"
const WA_JOB_DECLINES_KEY = "tn-wa-job-declines-v1"

// MC-258: Local-only per-role invitation decline map (contactId -> jobId -> record)
type JobDeclineMap = Record<string, Record<string, { jobTitle: string; declinedAt: string }>>

// MC-260: Minimal read-only shape of email outreach campaigns for cross-channel reply comparison
interface EmailOutreachCampaignLite {
  id: string
  jobId?: string | null
  name: string
  recipients: Array<{
    status: string
    replyText?: string | null
    repliedAt?: string | null
    sentAt: string
  }>
}

function isAutomatedAcknowledgement(text: string | null | undefined): boolean {
  const t = (text ?? "").trim().toLowerCase()
  if (!t) return false
  return /\b(auto[- ]?reply|automated (message|response|acknowledg)|out of office|do not reply|noreply|we(?:'ve| have) received your (message|inquiry|application)|thank you for contacting|away from (my )?(desk|office)|will get back to you shortly|auto[- ]?acknowledg)\b/.test(
    t,
  )
}

function formatDurationMs(ms: number | null): string {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return "—"
  const totalMin = Math.round(ms / 60_000)
  if (totalMin < 1) return "<1m"
  if (totalMin < 60) return `${totalMin}m`
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return m > 0 ? `${h}h ${m}m` : `${h}h`
}

function medianMs(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function renderTemplateText(body: string, name: string | null | undefined): string {
  const safeName = (name ?? "").trim() || "Candidate"
  return body.replace(/\{\{\s*name\s*\}\}/gi, safeName)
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
  const [report, setReport] = useState<WhatsAppReport | null>(null)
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
  const [phoneDraft, setPhoneDraft] = useState("")
  const [toast, setToast] = useState("")
  const [screenings, setScreenings] = useState<
    Array<{
      id: string
      createdAt: string
      qualificationStatus: string
      summary: string
      replyText: string
      recordedBy: string
      applicationId: string | null
    }>
  >([])
  const [screeningModalMsg, setScreeningModalMsg] = useState<WhatsAppMessage | null>(null)
  const [screeningStatus, setScreeningStatus] = useState<"QUALIFIED" | "NEEDS_FOLLOWUP" | "DISQUALIFIED">("QUALIFIED")
  const [screeningSummary, setScreeningSummary] = useState("")
  const [savingScreening, setSavingScreening] = useState(false)

  // MC-255: Template revisions & delivered broadcast snapshots (local-only)
  const [templateRevisions, setTemplateRevisions] = useState<Record<string, TemplateRevision[]>>(
    () => readJsonStorage(WA_REV_KEY, {}),
  )
  const [campaignSnapshots, setCampaignSnapshots] = useState<CampaignSnapshot[]>(() =>
    readJsonStorage(WA_SNAP_KEY, []),
  )
  const [editingTplId, setEditingTplId] = useState<string | null>(null)
  const [editingTplBody, setEditingTplBody] = useState("")

  // MC-256: Phone number change history & re-eligibility gate (local-only)
  const [phoneHistoryByContact, setPhoneHistoryByContact] = useState<
    Record<string, PhoneHistoryEntry[]>
  >(() => readJsonStorage(WA_PHONE_HIST_KEY, {}))
  const [reconsentNeededByContact, setReconsentNeededByContact] = useState<
    Record<string, boolean>
  >(() => readJsonStorage(WA_RECONSENT_KEY, {}))

  // MC-257: Attached opening selector & conflicting job title check
  const [activeJobs, setActiveJobs] = useState<ActiveJobLite[]>([])
  const [attachedJobId, setAttachedJobId] = useState("")
  const [jobConflictAcknowledged, setJobConflictAcknowledged] = useState(false)

  // MC-258: Per-role invitation declines (local-only; contact stays open to other roles)
  const [jobDeclinesByContact, setJobDeclinesByContact] = useState<JobDeclineMap>(() =>
    readJsonStorage(WA_JOB_DECLINES_KEY, {}),
  )
  const [declineRolePickId, setDeclineRolePickId] = useState("")

  // MC-260: Cross-channel human reply timing comparison (WhatsApp vs Email Outreach)
  const [emailCampaignsLite, setEmailCampaignsLite] = useState<EmailOutreachCampaignLite[]>([])
  const [selectedCompareCampaignId, setSelectedCompareCampaignId] = useState("")
  const [includeSandboxInCompare, setIncludeSandboxInCompare] = useState(false)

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

  const contactsAbortRef = useRef<AbortController | null>(null)
  const messagesAbortRef = useRef<AbortController | null>(null)

  const loadContacts = useCallback(async () => {
    contactsAbortRef.current?.abort()
    const controller = new AbortController()
    contactsAbortRef.current = controller
    try {
      const params = new URLSearchParams()
      if (stageFilter !== "ALL") params.set("stage", stageFilter)
      if (searchQuery.trim()) params.set("q", searchQuery.trim())
      const res = await fetch(`/api/whatsapp/contacts?${params.toString()}`, {
        credentials: "include",
        headers: authHeader(),
        signal: controller.signal,
      })
      if (controller.signal.aborted) return
      if (!res.ok) {
        setToast(`Failed to load contacts (HTTP ${res.status}).`)
        return
      }
      const data = (await res.json()) as {
        contacts?: WhatsAppContact[]
        stageCounts?: Record<string, number>
      }
      if (controller.signal.aborted) return
      if (Array.isArray(data.contacts)) {
        setContacts(data.contacts)
        setSelectedContactId((prev) =>
          prev && data.contacts!.some((c) => c.id === prev)
            ? prev
            : data.contacts![0]?.id ?? null,
        )
      }
      if (data.stageCounts) setStageCounts(data.stageCounts)
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return
      setToast("Network error while loading WhatsApp contacts.")
    }
  }, [stageFilter, searchQuery, authHeader])

  const loadTemplatesAndConfig = useCallback(async (signal?: AbortSignal) => {
    try {
      const [tplRes, cfgRes, repRes] = await Promise.all([
        fetchWithTimeout("/api/whatsapp/templates", { credentials: "include", headers: authHeader(), signal }),
        fetchWithTimeout("/api/whatsapp/config", { credentials: "include", headers: authHeader(), signal }),
        fetchWithTimeout("/api/whatsapp/report", { credentials: "include", headers: authHeader(), signal }),
      ])
      if (signal?.aborted) return
      if (tplRes.ok) {
        const data = (await tplRes.json()) as { templates?: WhatsAppTemplate[] }
        if (!signal?.aborted && Array.isArray(data.templates)) setTemplates(data.templates)
      }
      if (cfgRes.ok) {
        const data = (await cfgRes.json()) as { config?: WhatsAppConfig }
        if (!signal?.aborted && data.config) {
          setConfig(data.config)
          setCfgMode(data.config.mode)
          setCfgPhoneId(data.config.phoneNumberId)
          setCfgWabaId(data.config.wabaId)
          setCfgDisplayPhone(data.config.displayPhone)
          setCfgVerifyToken(data.config.webhookVerifyToken)
        }
      }
      if (repRes.ok) {
        const data = (await repRes.json()) as WhatsAppReport
        if (!signal?.aborted && data?.live && data?.sandbox) {
          setReport(data)
        }
      }
      // MC-257: Load active jobs for NVite opening conflict detection
      const jobsRes = await fetchWithTimeout("/api/jobs?status=ACTIVE&limit=100", {
        credentials: "include",
        headers: authHeader(),
        signal,
      }).catch(() => null)
      if (jobsRes && jobsRes.ok) {
        const jData = (await jobsRes.json().catch(() => ({}))) as { jobs?: ActiveJobLite[] }
        if (!signal?.aborted && Array.isArray(jData.jobs)) {
          setActiveJobs(jData.jobs)
        }
      }
      // MC-260: Load email outreach campaigns for time-to-first-human-reply comparison
      const ecRes = await fetchWithTimeout("/api/outreach/campaigns", {
        credentials: "include",
        headers: authHeader(),
        signal,
      }).catch(() => null)
      if (ecRes && ecRes.ok) {
        const ecData = (await ecRes.json().catch(() => ({}))) as {
          campaigns?: EmailOutreachCampaignLite[]
        }
        if (!signal?.aborted && Array.isArray(ecData.campaigns)) {
          setEmailCampaignsLite(ecData.campaigns)
          setSelectedCompareCampaignId((prev) =>
            prev && ecData.campaigns!.some((c) => c.id === prev)
              ? prev
              : ecData.campaigns![0]?.id ?? "",
          )
        }
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) return
      setToast("Network error loading WhatsApp templates or config.")
    }
  }, [authHeader])

  const activeContactIdRef = useRef<string | null>(null)
  activeContactIdRef.current = selectedContactId

  const loadMessages = useCallback(
    async (contactId: string) => {
      messagesAbortRef.current?.abort()
      const controller = new AbortController()
      messagesAbortRef.current = controller
      try {
        const res = await fetch(`/api/whatsapp/contacts/${contactId}/messages`, {
          credentials: "include",
          headers: authHeader(),
          signal: controller.signal,
        })
        if (controller.signal.aborted || activeContactIdRef.current !== contactId) return
        if (!res.ok) {
          setToast(`Failed to load messages (HTTP ${res.status}).`)
          return
        }
        const data = (await res.json()) as { messages?: WhatsAppMessage[] }
        if (controller.signal.aborted || activeContactIdRef.current !== contactId) return
        if (Array.isArray(data.messages)) {
          setMessages(data.messages)
          setContacts((prev) =>
            prev.map((c) => (c.id === contactId ? { ...c, unreadCount: 0 } : c)),
          )
          void fetch(`/api/whatsapp/contacts/${contactId}/read`, {
            method: "POST",
            credentials: "include",
            headers: authHeader(),
            signal: AbortSignal.timeout(20000),
          }).catch((err) => {
            console.warn("[WhatsAppCrmPage] mark contact read failed", err)
          })
        }
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return
        setToast("Network error while loading messages.")
      }
    },
    [authHeader],
  )

  useEffect(() => {
    void loadContacts()
    return () => {
      contactsAbortRef.current?.abort()
    }
  }, [loadContacts])

  useEffect(() => {
    const controller = new AbortController()
    void loadTemplatesAndConfig(controller.signal)
    return () => {
      controller.abort()
    }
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
    return () => {
      messagesAbortRef.current?.abort()
    }
  }, [selectedContactId, loadMessages])

  useEffect(() => {
    setNotesDraft(selectedContact?.notes ?? "")
    setTagsDraft((selectedContact?.tags ?? []).join(", "))
    setPhoneDraft(selectedContact?.phone ?? "")
  }, [selectedContact?.id, selectedContact?.notes, selectedContact?.tags, selectedContact?.phone])

  useEffect(() => {
    if (!selectedContactId) {
      setScreenings([])
      return
    }
    let active = true
    fetchWithTimeout(`/api/whatsapp/contacts/${selectedContactId}/screenings`, {
      credentials: "include",
      headers: authHeader(),
    })
      .then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as { screenings?: typeof screenings }
        if (active && Array.isArray(data.screenings)) setScreenings(data.screenings)
      })
      .catch(() => {
        if (active) setScreenings([])
      })
    return () => {
      active = false
    }
  }, [selectedContactId, authHeader])

  const handleSaveScreening = async () => {
    if (!selectedContact || !screeningModalMsg || !screeningSummary.trim() || savingScreening) return
    setSavingScreening(true)
    try {
      const res = await fetchWithTimeout(`/api/whatsapp/contacts/${selectedContact.id}/screening`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({
          messageId: screeningModalMsg.id,
          replyText: screeningModalMsg.body,
          summary: screeningSummary.trim(),
          qualificationStatus: screeningStatus,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        contact?: WhatsAppContact
        screening?: (typeof screenings)[number]
        error?: string
      }
      if (!res.ok) {
        setToast(data.error || "Could not record screening.")
        return
      }
      if (data.contact) {
        setContacts((prev) =>
          prev.map((c) => (c.id === selectedContact.id ? { ...c, ...data.contact } : c)),
        )
        setNotesDraft(data.contact.notes)
      }
      if (data.screening) {
        setScreenings((prev) => [data.screening!, ...prev])
      }
      setScreeningModalMsg(null)
      setScreeningSummary("")
      setToast("WhatsApp reply recorded as a structured qualification screening.")
    } catch {
      setToast("Network error while recording screening.")
    } finally {
      setSavingScreening(false)
    }
  }

  // MC-256: Compute send eligibility including re-consent after phone update
  const selectedContactNeedsReconsent = Boolean(
    selectedContact && reconsentNeededByContact[selectedContact.id],
  )
  const selectedContactCanSend = Boolean(
    selectedContact && selectedContact.optedIn && !selectedContactNeedsReconsent,
  )
  const selectedPhoneHistory = selectedContact
    ? (phoneHistoryByContact[selectedContact.id] ?? [])
    : []

  // MC-253: Shortest, longest, and missing candidate name previews for NVite broadcast
  const broadcastTargetContacts = useMemo(() => {
    return contacts.filter((c) => {
      if (!c.optedIn) return false
      if (broadcastStage === "ALL") return c.stage !== "Opted Out"
      return c.stage === broadcastStage
    })
  }, [contacts, broadcastStage])

  // MC-258: Contacts who declined ONLY the currently attached job (remain open to other roles)
  const declinedForAttachedJob = useMemo(() => {
    if (!attachedJobId) return [] as WhatsAppContact[]
    return broadcastTargetContacts.filter((c) =>
      Boolean(jobDeclinesByContact[c.id]?.[attachedJobId]),
    )
  }, [broadcastTargetContacts, attachedJobId, jobDeclinesByContact])

  const eligibleBroadcastTargets = useMemo(() => {
    if (!attachedJobId) return broadcastTargetContacts
    return broadcastTargetContacts.filter(
      (c) => !jobDeclinesByContact[c.id]?.[attachedJobId],
    )
  }, [broadcastTargetContacts, attachedJobId, jobDeclinesByContact])

  const handleDeclineSingleRole = (contactId: string, jobId: string) => {
    const job = activeJobs.find((j) => j.id === jobId)
    if (!job) return
    const next: JobDeclineMap = {
      ...jobDeclinesByContact,
      [contactId]: {
        ...(jobDeclinesByContact[contactId] ?? {}),
        [jobId]: { jobTitle: job.title, declinedAt: new Date().toISOString() },
      },
    }
    setJobDeclinesByContact(next)
    try {
      localStorage.setItem(WA_JOB_DECLINES_KEY, JSON.stringify(next))
    } catch {
      // ignore storage errors
    }
    setDeclineRolePickId("")
    setToast(
      `Declined "${job.title}" only (local). Contact remains opted in for other roles.`,
    )
  }

  const handleClearSingleRoleDecline = (contactId: string, jobId: string) => {
    const current = { ...(jobDeclinesByContact[contactId] ?? {}) }
    const jobTitle = current[jobId]?.jobTitle ?? "role"
    delete current[jobId]
    const next: JobDeclineMap = { ...jobDeclinesByContact, [contactId]: current }
    setJobDeclinesByContact(next)
    try {
      localStorage.setItem(WA_JOB_DECLINES_KEY, JSON.stringify(next))
    } catch {
      // ignore storage errors
    }
    setToast(`Re-enabled prompts for "${jobTitle}" (local).`)
  }

  // MC-260: Time to first human reply comparison (WhatsApp vs Email) excluding auto-acknowledgments
  const replyComparison = useMemo(() => {
    // Email side: from selected campaign
    const camp = emailCampaignsLite.find((c) => c.id === selectedCompareCampaignId) ?? null
    const emailDeltas: number[] = []
    let emailAutoExcluded = 0
    if (camp) {
      for (const r of camp.recipients ?? []) {
        if (!r.repliedAt || !r.sentAt) continue
        if (isAutomatedAcknowledgement(r.replyText)) {
          emailAutoExcluded += 1
          continue
        }
        const delta = new Date(r.repliedAt).getTime() - new Date(r.sentAt).getTime()
        if (Number.isFinite(delta) && delta >= 0) emailDeltas.push(delta)
      }
    }

    // WhatsApp side: from currently loaded conversation messages (first outbound -> first human inbound)
    const waDeltas: number[] = []
    let waAutoExcluded = 0
    let firstOutboundMs: number | null = null
    let humanReplyCaptured = false
    for (const m of [...messages].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
    )) {
      if (!includeSandboxInCompare && isSimulatedMessage(m)) continue
      const ts = new Date(m.createdAt).getTime()
      if (!Number.isFinite(ts)) continue
      if (m.direction === "OUTBOUND" && firstOutboundMs == null) {
        firstOutboundMs = ts
      } else if (m.direction === "INBOUND" && firstOutboundMs != null && !humanReplyCaptured) {
        if (isAutomatedAcknowledgement(m.body)) {
          waAutoExcluded += 1
          continue
        }
        if (ts >= firstOutboundMs) {
          waDeltas.push(ts - firstOutboundMs)
          humanReplyCaptured = true
        }
      }
    }

    return {
      campaignName: camp?.name ?? null,
      email: {
        humanCount: emailDeltas.length,
        autoExcluded: emailAutoExcluded,
        medianMs: medianMs(emailDeltas),
      },
      whatsapp: {
        humanCount: waDeltas.length,
        autoExcluded: waAutoExcluded,
        medianMs: medianMs(waDeltas),
      },
    }
  }, [emailCampaignsLite, selectedCompareCampaignId, messages, includeSandboxInCompare])

  const nvitePreviewOutcomes = useMemo(() => {
    const withNames = broadcastTargetContacts
      .map((c) => ({ contact: c, name: c.fullName.trim() }))
      .filter((x) => x.name.length > 0)
    const missingContact = broadcastTargetContacts.find((c) => !c.fullName.trim()) ?? null
    const sorted = [...withNames].sort((a, b) => a.name.length - b.name.length)
    const shortest = sorted[0] ?? null
    const longest = sorted[sorted.length - 1] ?? null
    return {
      shortest: shortest
        ? {
            label: "Shortest name",
            nameLabel: shortest.name,
            rendered: renderTemplateText(broadcastBody, shortest.name),
          }
        : {
            label: "Shortest name",
            nameLabel: "Sample: Al",
            rendered: renderTemplateText(broadcastBody, "Al"),
          },
      longest: longest
        ? {
            label: "Longest name",
            nameLabel: longest.name,
            rendered: renderTemplateText(broadcastBody, longest.name),
          }
        : {
            label: "Longest name",
            nameLabel: "Sample: Chandrasekhar Venkatraman",
            rendered: renderTemplateText(broadcastBody, "Chandrasekhar Venkatraman"),
          },
      missing: {
        label: "Missing name (fallback)",
        nameLabel: missingContact ? `Blank name (${missingContact.phone})` : "Empty / null name",
        rendered: renderTemplateText(broadcastBody, ""),
        fromRealContact: Boolean(missingContact),
      },
    }
  }, [broadcastTargetContacts, broadcastBody])

  // MC-257: Flag conflicting job title in NVite broadcast message
  const attachedJob = useMemo(
    () => activeJobs.find((j) => j.id === attachedJobId) ?? null,
    [activeJobs, attachedJobId],
  )

  const conflictingJobMatch = useMemo(() => {
    if (!attachedJob) return null
    const bodyLower = broadcastBody.toLowerCase()
    const attachedLower = attachedJob.title.trim().toLowerCase()
    if (!attachedLower) return null
    for (const j of activeJobs) {
      if (j.id === attachedJob.id) continue
      const title = j.title.trim()
      if (title.length < 4) continue
      const titleLower = title.toLowerCase()
      if (titleLower === attachedLower) continue
      if (bodyLower.includes(titleLower)) {
        return j
      }
    }
    return null
  }, [attachedJob, activeJobs, broadcastBody])

  const getTemplateLatestRev = (tplId: string): number => {
    const revs = templateRevisions[tplId]
    if (!revs || revs.length === 0) return 1
    return revs[revs.length - 1].rev
  }

  const getEffectiveTemplateBody = (tpl: WhatsAppTemplate): string => {
    const revs = templateRevisions[tpl.id]
    if (!revs || revs.length === 0) return tpl.bodyText
    return revs[revs.length - 1].bodyText
  }

  const handleSavePhoneUpdate = async () => {
    if (!selectedContact) return
    const nextPhone = phoneDraft.trim()
    if (!nextPhone) return
    if (nextPhone === selectedContact.phone) {
      setToast("Phone number is unchanged.")
      return
    }
    const oldPhone = selectedContact.phone
    const archivedReceipts = messages.map((m) => ({
      id: m.id,
      direction: m.direction,
      body: m.body,
      status: m.status,
      createdAt: m.createdAt,
    }))
    try {
      const res = await fetchWithTimeout(`/api/whatsapp/contacts/${selectedContact.id}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ phone: nextPhone }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        contact?: WhatsAppContact
        error?: string
      }
      if (!res.ok) {
        setToast(data.error || "Failed to update phone number.")
        return
      }
      // Preserve old delivery history under oldPhone
      const nextEntry: PhoneHistoryEntry = {
        oldPhone,
        newPhone: data.contact?.phone || nextPhone,
        changedAt: new Date().toISOString(),
        archivedReceipts,
      }
      const nextHist = {
        ...phoneHistoryByContact,
        [selectedContact.id]: [nextEntry, ...(phoneHistoryByContact[selectedContact.id] ?? [])],
      }
      setPhoneHistoryByContact(nextHist)
      localStorage.setItem(WA_PHONE_HIST_KEY, JSON.stringify(nextHist))

      // Require re-consent / eligibility confirmation for the new number
      const nextReconsent = { ...reconsentNeededByContact, [selectedContact.id]: true }
      setReconsentNeededByContact(nextReconsent)
      localStorage.setItem(WA_RECONSENT_KEY, JSON.stringify(nextReconsent))

      if (data.contact) {
        setContacts((prev) =>
          prev.map((c) => (c.id === selectedContact.id ? { ...c, ...data.contact } : c)),
        )
      }
      setToast(
        `Phone updated to +${nextEntry.newPhone}. Old receipts archived under +${oldPhone}; confirm eligibility before sending.`,
      )
    } catch {
      setToast("Network error while updating phone number.")
    }
  }

  const handleConfirmPhoneEligibility = () => {
    if (!selectedContact) return
    const nextReconsent = { ...reconsentNeededByContact }
    delete nextReconsent[selectedContact.id]
    setReconsentNeededByContact(nextReconsent)
    try {
      localStorage.setItem(WA_RECONSENT_KEY, JSON.stringify(nextReconsent))
    } catch {
      // ignore storage errors
    }
    setToast(`Eligibility confirmed for +${selectedContact.phone}. Sending enabled.`)
  }

  const handleSaveTemplateRevision = (tpl: WhatsAppTemplate) => {
    const trimmed = editingTplBody.trim()
    if (!trimmed) return
    const existing = templateRevisions[tpl.id] ?? [
      { rev: 1, bodyText: tpl.bodyText, category: tpl.category, savedAt: new Date().toISOString() },
    ]
    const nextRev: TemplateRevision = {
      rev: existing[existing.length - 1].rev + 1,
      bodyText: trimmed,
      category: tpl.category,
      savedAt: new Date().toISOString(),
    }
    const nextAll = { ...templateRevisions, [tpl.id]: [...existing, nextRev] }
    setTemplateRevisions(nextAll)
    try {
      localStorage.setItem(WA_REV_KEY, JSON.stringify(nextAll))
    } catch {
      // ignore storage errors
    }
    setEditingTplId(null)
    setEditingTplBody("")
    setToast(
      `Saved ${tpl.name} revision v${nextRev.rev} (local). Earlier campaigns keep their original snapshot.`,
    )
  }

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault()
    if (!selectedContact || !composerText.trim() || sending) return
    setSending(true)
    try {
      const res = await fetchWithTimeout(`/api/whatsapp/contacts/${selectedContact.id}/messages`, {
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
        void loadTemplatesAndConfig()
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

  const [simModalOpen, setSimModalOpen] = useState(false)
  const [simReplyText, setSimReplyText] = useState(
    "Hi! Yes, I am available for an interview tomorrow at 3 PM.",
  )
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)

  const handleSimulateInbound = () => {
    if (!selectedContact) return
    setSimReplyText("Hi! Yes, I am available for an interview tomorrow at 3 PM.")
    setSimModalOpen(true)
  }

  const submitSimulateInbound = async () => {
    if (!selectedContact || !simReplyText.trim()) return
    const reply = simReplyText.trim()
    setSimModalOpen(false)
    try {
      const res = await fetch(`/api/whatsapp/contacts/${selectedContact.id}/simulate-inbound`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...authHeader() },
        body: JSON.stringify({ body: reply }),
        signal: AbortSignal.timeout(20000),
      })
      if (res.ok) {
        await loadMessages(selectedContact.id)
        await loadContacts()
        void loadTemplatesAndConfig()
        setToast("Simulated inbound WhatsApp reply received (counted in Sandbox only).")
      } else {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setToast(body.error || "Failed to simulate inbound reply.")
      }
    } catch {
      setToast("Network error while simulating inbound reply.")
    }
  }

  const handleAiDraft = async () => {
    if (!selectedContact || draftingAi) return
    setDraftingAi(true)
    try {
      const res = await fetchWithTimeout(`/api/whatsapp/contacts/${selectedContact.id}/ai-draft`, {
        method: "POST",
        credentials: "include",
        headers: authHeader(),
      })
      const data = (await res.json().catch(() => ({}))) as { draft?: string; error?: string }
      if (res.ok && data.draft) {
        setComposerText(data.draft)
      } else {
        setToast(data.error || "Could not generate AI draft.")
      }
    } catch {
      setToast("Network error while generating AI draft.")
    } finally {
      setDraftingAi(false)
    }
  }

  const handleUpdateContact = async (patch: Record<string, unknown>) => {
    if (!selectedContact) return
    try {
      const res = await fetchWithTimeout(`/api/whatsapp/contacts/${selectedContact.id}`, {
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
    } catch {
      setToast("Network error while updating contact.")
    }
  }

  const handleDeleteContact = () => {
    if (!selectedContact) return
    setDeleteConfirmOpen(true)
  }

  const confirmDeleteContact = async () => {
    if (!selectedContact) return
    setDeleteConfirmOpen(false)
    try {
      const res = await fetch(`/api/whatsapp/contacts/${selectedContact.id}`, {
        method: "DELETE",
        credentials: "include",
        headers: authHeader(),
        signal: AbortSignal.timeout(20000),
      })
      if (res.ok) {
        setContacts((prev) => prev.filter((c) => c.id !== selectedContact.id))
        setSelectedContactId(null)
        setToast(`Removed ${selectedContact.fullName}.`)
      } else {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setToast(body.error || "Failed to remove contact.")
      }
    } catch {
      setToast("Network error while removing contact.")
    }
  }

  const handleCreateContact = async (e: FormEvent) => {
    e.preventDefault()
    if (!newContactName.trim() || !newContactPhone.trim()) return
    try {
      const res = await fetchWithTimeout("/api/whatsapp/contacts", {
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
    } catch {
      setToast("Network error while adding contact.")
    }
  }

  const handleImportCandidates = async () => {
    try {
      const res = await fetchWithTimeout("/api/whatsapp/contacts/import-candidates", {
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
    } catch {
      setToast("Network error while importing candidates.")
    }
  }

  const handleSaveConfig = async (e: FormEvent) => {
    e.preventDefault()
    try {
      const res = await fetchWithTimeout("/api/whatsapp/config", {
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
    } catch {
      setToast("Network error while saving WhatsApp configuration.")
    }
  }

  const handleBroadcast = async (e: FormEvent) => {
    e.preventDefault()
    if (!broadcastBody.trim() || broadcasting) return
    if (conflictingJobMatch && !jobConflictAcknowledged) {
      setToast(
        `Conflicting job title detected ("${conflictingJobMatch.title}" vs "${attachedJob?.title}"). Fix the message before dispatching.`,
      )
      return
    }
    setBroadcasting(true)
    try {
      const res = await fetchWithTimeout("/api/whatsapp/broadcast", {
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
        // MC-255: Freeze exact template revision snapshot used for this delivered campaign
        const selectedTpl = templates.find((t) => t.id === broadcastTemplateId) ?? null
        const snapshot: CampaignSnapshot = {
          id: `snap-${Date.now()}`,
          sentAt: new Date().toISOString(),
          stage: broadcastStage,
          templateId: selectedTpl?.id ?? null,
          templateName: selectedTpl?.name ?? "Custom NVite",
          templateRev: selectedTpl ? getTemplateLatestRev(selectedTpl.id) : 1,
          frozenBodyText: broadcastBody.trim(),
          jobTitle: attachedJob?.title ?? null,
          sentCount: data.sent ?? 0,
          failedCount: data.failed ?? 0,
          skippedOptOut: data.skippedOptOut ?? 0,
        }
        const nextSnaps = [snapshot, ...campaignSnapshots].slice(0, 30)
        setCampaignSnapshots(nextSnaps)
        localStorage.setItem(WA_SNAP_KEY, JSON.stringify(nextSnaps))
        setJobConflictAcknowledged(false)
        setToast(
          `Broadcast complete: ${data.sent ?? 0} sent, ${data.skippedOptOut ?? 0} opted-out skipped, ${data.failed ?? 0} failed.`,
        )
        void loadContacts()
        void loadTemplatesAndConfig()
      } else {
        setToast(data.error || "Broadcast failed.")
      }
    } catch {
      setToast("Network error while sending broadcast.")
    } finally {
      setBroadcasting(false)
    }
  }

  const handleCreateTemplate = async (e: FormEvent) => {
    e.preventDefault()
    if (!newTplName.trim() || !newTplBody.trim()) return
    try {
      const res = await fetchWithTimeout("/api/whatsapp/templates", {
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
    } catch {
      setToast("Network error while creating template.")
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

      {/* Delivery vs Sandbox Report */}
      {report && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <Card className="p-3 flex items-center justify-between gap-3">
            <div>
              <span className="font-bold text-gray-900">Live Delivery &amp; Response Report</span>
              <p className="text-[11px] text-gray-500">Meta Cloud API only · simulated messages excluded</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge tone="green">{report.live.delivered + report.live.read} delivered</Badge>
              <Badge tone="blue">{report.live.inbound} replies</Badge>
              {report.live.failed > 0 && <Badge tone="red">{report.live.failed} failed</Badge>}
            </div>
          </Card>
          <Card className="p-3 flex items-center justify-between gap-3 border-amber-200 bg-amber-50/40">
            <div>
              <span className="font-bold text-amber-900">Sandbox Totals (Excluded from Reports)</span>
              <p className="text-[11px] text-amber-800">Simulated outbound &amp; inbound conversations</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Badge tone="amber">{report.sandbox.outbound} sim sent</Badge>
              <Badge tone="neutral">{report.sandbox.inbound} sim replies</Badge>
            </div>
          </Card>
        </div>
      )}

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
                              {!outbound && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setScreeningModalMsg(m)
                                    setScreeningStatus("QUALIFIED")
                                    setScreeningSummary(`WhatsApp reply: ${m.body.slice(0, 220)}`)
                                  }}
                                  className="mr-auto text-[10px] font-semibold text-sky-700 hover:underline cursor-pointer"
                                >
                                  Record as Screening
                                </button>
                              )}
                              {isSimulatedMessage(m) && (
                                <span className="mr-1 px-1 rounded bg-black/15 text-[9px] font-semibold uppercase tracking-wide">
                                  Sandbox
                                </span>
                              )}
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
                        !selectedContact.optedIn
                          ? "Contact has opted out"
                          : selectedContactNeedsReconsent
                          ? "Confirm eligibility for updated phone before sending"
                          : "Type a WhatsApp message..."
                      }
                      value={composerText}
                      onChange={(e) => setComposerText(e.target.value)}
                      disabled={!selectedContactCanSend || sending}
                    />
                    <Button
                      type="submit"
                      disabled={!selectedContactCanSend || !composerText.trim() || sending}
                    >
                      <Send size={14} /> Send
                    </Button>
                  </form>
                  {selectedContactNeedsReconsent && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-[11px] text-amber-900 flex items-center justify-between gap-2 flex-wrap">
                      <span>
                        Phone updated to <strong>+{selectedContact.phone}</strong>. Confirm
                        opt-in eligibility for the new number before sending.
                      </span>
                      <Button
                        variant="secondary"
                        className="text-[11px] px-2 py-0.5"
                        onClick={handleConfirmPhoneEligibility}
                      >
                        Confirm eligibility
                      </Button>
                    </div>
                  )}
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
                    aria-label="Delete contact"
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

                {/* MC-258: Decline one role while staying open to other roles */}
                <div className="space-y-1.5 rounded-lg border border-indigo-200 bg-indigo-50/50 p-2.5">
                  <div className="text-[11px] font-bold text-indigo-950">
                    Per-Role Declines (local)
                  </div>
                  <p className="text-[10px] text-indigo-800">
                    Decline one invitation while keeping opt-in active for other roles.
                  </p>
                  <div className="flex gap-1.5">
                    <Select
                      aria-label="Role to decline"
                      value={declineRolePickId}
                      onChange={(e) => setDeclineRolePickId(e.target.value)}
                      className="text-[11px] flex-1"
                    >
                      <option value="">Select role to decline...</option>
                      {activeJobs
                        .filter((j) => !jobDeclinesByContact[selectedContact.id]?.[j.id])
                        .map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.title}
                          </option>
                        ))}
                    </Select>
                    <Button
                      type="button"
                      variant="secondary"
                      className="text-[10px] px-2 py-1 shrink-0"
                      disabled={!declineRolePickId}
                      onClick={() => handleDeclineSingleRole(selectedContact.id, declineRolePickId)}
                    >
                      Decline role
                    </Button>
                  </div>
                  {Object.entries(jobDeclinesByContact[selectedContact.id] ?? {}).length > 0 && (
                    <div className="space-y-1 pt-1">
                      {Object.entries(jobDeclinesByContact[selectedContact.id] ?? {}).map(
                        ([jobId, info]) => (
                          <div
                            key={jobId}
                            className="flex items-center justify-between gap-2 rounded border border-indigo-200 bg-white px-2 py-1 text-[10px]"
                          >
                            <span className="text-gray-800 truncate">
                              Declined: <strong>{info.jobTitle}</strong>
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                handleClearSingleRoleDecline(selectedContact.id, jobId)
                              }
                              className="text-indigo-700 font-semibold hover:underline shrink-0 cursor-pointer"
                            >
                              Undo
                            </button>
                          </div>
                        ),
                      )}
                    </div>
                  )}
                </div>

                <div className="space-y-1.5 rounded-lg border border-gray-200 bg-gray-50/70 p-2.5">
                  <label className="block text-xs font-bold text-gray-700">
                    Phone Number
                    <Input
                      value={phoneDraft}
                      onChange={(e) => setPhoneDraft(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="mt-1 text-xs"
                    />
                  </label>
                  <Button
                    variant="secondary"
                    className="w-full text-[11px]"
                    disabled={!phoneDraft.trim() || phoneDraft.trim() === selectedContact.phone}
                    onClick={() => void handleSavePhoneUpdate()}
                  >
                    Update phone &amp; archive history
                  </Button>
                  {selectedPhoneHistory.length > 0 && (
                    <div className="pt-1.5 space-y-1.5">
                      <div className="flex items-center gap-1 text-[10px] font-bold uppercase text-gray-500">
                        <History size={11} /> Previous phone history (local)
                      </div>
                      {selectedPhoneHistory.map((h, idx) => (
                        <div
                          key={`${h.oldPhone}-${idx}`}
                          className="rounded border border-gray-200 bg-white p-2 text-[10px] text-gray-700 space-y-0.5"
                        >
                          <div className="font-semibold">
                            Old: +{h.oldPhone} → +{h.newPhone}
                          </div>
                          <div className="text-gray-500">
                            {h.archivedReceipts.length} receipt(s) preserved ·{" "}
                            {new Date(h.changedAt).toLocaleDateString()}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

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
                    aria-label="CRM notes"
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

                {screenings.length > 0 && (
                  <div className="space-y-2 pt-2 border-t border-gray-100">
                    <h4 className="text-xs font-bold text-gray-800">
                      Recorded Screenings ({screenings.length})
                    </h4>
                    <div className="space-y-2">
                      {screenings.slice(0, 5).map((sc) => (
                        <div
                          key={sc.id}
                          className="rounded-lg border border-gray-200 bg-gray-50 p-2 text-[11px] space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <Badge
                              tone={
                                sc.qualificationStatus === "QUALIFIED"
                                  ? "green"
                                  : sc.qualificationStatus === "DISQUALIFIED"
                                    ? "red"
                                    : "amber"
                              }
                            >
                              {sc.qualificationStatus}
                            </Badge>
                            <span className="text-[10px] text-gray-400">
                              {new Date(sc.createdAt).toLocaleDateString()}
                            </span>
                          </div>
                          <p className="text-gray-700 leading-snug">{sc.summary}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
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
                Attached Opening (optional · conflict check)
                <Select
                  value={attachedJobId}
                  onChange={(e) => {
                    setAttachedJobId(e.target.value)
                    setJobConflictAcknowledged(false)
                  }}
                  className="mt-1"
                >
                  <option value="">No specific opening attached</option>
                  {activeJobs.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title}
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
                    if (tpl) setBroadcastBody(getEffectiveTemplateBody(tpl))
                  }}
                  className="mt-1"
                >
                  <option value="">Custom free-text (24h session window)</option>
                  {templates.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (v{getTemplateLatestRev(t.id)} · {t.category})
                    </option>
                  ))}
                </Select>
              </label>

              <label className="block font-bold text-gray-700">
                Message Body (supports {"{{name}}"})
                <textarea
                  className="input min-h-[110px] py-2 mt-1"
                  aria-label="Broadcast message body"
                  value={broadcastBody}
                  onChange={(e) => {
                    setBroadcastBody(e.target.value)
                    setJobConflictAcknowledged(false)
                  }}
                  required
                />
              </label>

              {/* MC-257: Conflicting job title flag */}
              {conflictingJobMatch && attachedJob && (
                <div
                  role="alert"
                  className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-[11px] text-amber-950 space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle size={14} className="shrink-0 text-amber-600 mt-0.5" />
                    <div>
                      <strong>Job title mismatch detected:</strong> message names{" "}
                      <strong>&ldquo;{conflictingJobMatch.title}&rdquo;</strong> but attached
                      opening is <strong>&ldquo;{attachedJob.title}&rdquo;</strong>.
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      type="button"
                      variant="secondary"
                      className="text-[11px] px-2 py-0.5"
                      onClick={() => {
                        const escaped = conflictingJobMatch.title.replace(
                          /[.*+?^${}()|[\]\\]/g,
                          "\\$&",
                        )
                        setBroadcastBody((prev) =>
                          prev.replace(new RegExp(escaped, "gi"), attachedJob.title),
                        )
                        setJobConflictAcknowledged(false)
                      }}
                    >
                      Replace with &ldquo;{attachedJob.title}&rdquo;
                    </Button>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={jobConflictAcknowledged}
                        onChange={(e) => setJobConflictAcknowledged(e.target.checked)}
                      />
                      Dispatch anyway
                    </label>
                  </div>
                </div>
              )}

              {/* MC-253: NVite substitution preview (shortest, longest, missing) */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-[11px] uppercase tracking-wide text-slate-700">
                    NVite Substitution Preview (before send)
                  </strong>
                  <Badge tone="neutral">{broadcastTargetContacts.length} recipients</Badge>
                </div>
                <div className="space-y-1.5">
                  {[
                    nvitePreviewOutcomes.shortest,
                    nvitePreviewOutcomes.longest,
                    nvitePreviewOutcomes.missing,
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded border border-slate-200 bg-white px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="flex items-center justify-between gap-2 font-semibold text-slate-800">
                        <span>{item.label}</span>
                        <span className="font-mono text-[10px] text-slate-500 truncate max-w-[180px]">
                          {item.nameLabel}
                        </span>
                      </div>
                      <p className="text-slate-600 mt-0.5 whitespace-pre-wrap">{item.rendered}</p>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Button
                  type="button"
                  variant="secondary"
                  className="text-[11px] px-2 py-1"
                  onClick={() => {
                    const line =
                      'Reply "SKIP" to decline this role only while staying open to other roles.'
                    setBroadcastBody((prev) =>
                      prev.includes("SKIP") ? prev : `${prev.trim()}\n\n${line}`,
                    )
                  }}
                >
                  + Add single-role decline option
                </Button>
                {attachedJob && declinedForAttachedJob.length > 0 && (
                  <span className="text-[11px] text-indigo-800 font-medium">
                    {declinedForAttachedJob.length} declined &ldquo;{attachedJob.title}&rdquo; (local;{" "}
                    {eligibleBroadcastTargets.length} eligible for this role)
                  </span>
                )}
              </div>

              <Button
                type="submit"
                disabled={broadcasting || (Boolean(conflictingJobMatch) && !jobConflictAcknowledged)}
              >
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
                aria-label="WhatsApp template body"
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
              {templates.map((t) => {
                const latestRev = getTemplateLatestRev(t.id)
                const effectiveBody = getEffectiveTemplateBody(t)
                const isEditing = editingTplId === t.id
                return (
                  <div key={t.id} className="py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <strong className="font-mono text-gray-900">{t.name}</strong>
                        <Badge tone="blue">v{latestRev}</Badge>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge tone="green">{t.category}</Badge>
                        {!isEditing && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingTplId(t.id)
                              setEditingTplBody(effectiveBody)
                            }}
                            className="text-[10px] font-semibold text-blue-700 hover:underline cursor-pointer"
                          >
                            Edit (new rev)
                          </button>
                        )}
                      </div>
                    </div>
                    {isEditing ? (
                      <div className="space-y-1.5">
                        <textarea
                          aria-label="Template body revision"
                          className="input min-h-[60px] py-1.5 text-xs w-full"
                          value={editingTplBody}
                          onChange={(e) => setEditingTplBody(e.target.value)}
                        />
                        <div className="flex gap-1.5">
                          <Button
                            type="button"
                            variant="secondary"
                            className="text-[11px] px-2 py-0.5"
                            onClick={() => handleSaveTemplateRevision(t)}
                          >
                            Save v{latestRev + 1}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            className="text-[11px] px-2 py-0.5"
                            onClick={() => setEditingTplId(null)}
                          >
                            Cancel
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-gray-600">{effectiveBody}</p>
                    )}
                  </div>
                )
              })}
            </div>

            {/* MC-255: Delivered campaign snapshots preserving exact template revision */}
            {campaignSnapshots.length > 0 && (
              <div className="border-t border-gray-200 pt-3 space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-gray-900">
                    Delivered Campaign Snapshots (local)
                  </h3>
                  <Badge tone="neutral">{campaignSnapshots.length}</Badge>
                </div>
                <div className="max-h-56 overflow-y-auto space-y-2">
                  {campaignSnapshots.map((snap) => (
                    <div
                      key={snap.id}
                      className="rounded-lg border border-gray-200 bg-gray-50 p-2.5 text-[11px] space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <strong className="font-mono text-gray-900">
                          {snap.templateName} · v{snap.templateRev}
                        </strong>
                        <span className="text-gray-500">
                          {new Date(snap.sentAt).toLocaleString([], {
                            month: "short",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      <p className="text-gray-700 whitespace-pre-wrap">{snap.frozenBodyText}</p>
                      <div className="text-[10px] text-gray-500">
                        Stage: {snap.stage} · {snap.sentCount} sent · {snap.skippedOptOut} skipped
                        {snap.failedCount > 0 ? ` · ${snap.failedCount} failed` : ""}
                        {snap.jobTitle ? ` · Opening: ${snap.jobTitle}` : ""}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {/* MC-260: Time to first human reply comparison by channel */}
            <div className="border-t border-gray-200 pt-3 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <h3 className="text-xs font-bold text-gray-900">
                  Time to First Human Reply by Channel
                </h3>
                <Badge tone="neutral">Auto-acks excluded</Badge>
              </div>
              {emailCampaignsLite.length > 0 && (
                <Select
                  aria-label="Campaign to compare reply time"
                  value={selectedCompareCampaignId}
                  onChange={(e) => setSelectedCompareCampaignId(e.target.value)}
                  className="text-xs"
                >
                  {emailCampaignsLite.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              )}
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5 space-y-0.5">
                  <div className="font-bold text-emerald-900">WhatsApp (active thread)</div>
                  <div className="text-lg font-extrabold text-emerald-950">
                    {formatDurationMs(replyComparison.whatsapp.medianMs)}
                  </div>
                  <div className="text-[10px] text-emerald-800">
                    {replyComparison.whatsapp.humanCount} human ·{" "}
                    {replyComparison.whatsapp.autoExcluded} auto-ack excluded
                  </div>
                </div>
                <div className="rounded-lg border border-blue-200 bg-blue-50/50 p-2.5 space-y-0.5">
                  <div className="font-bold text-blue-900">Email Outreach</div>
                  <div className="text-lg font-extrabold text-blue-950">
                    {formatDurationMs(replyComparison.email.medianMs)}
                  </div>
                  <div className="text-[10px] text-blue-800">
                    {replyComparison.email.humanCount} human ·{" "}
                    {replyComparison.email.autoExcluded} auto-ack excluded
                  </div>
                </div>
              </div>
              <label className="inline-flex items-center gap-1.5 text-[10px] text-gray-500 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSandboxInCompare}
                  onChange={(e) => setIncludeSandboxInCompare(e.target.checked)}
                />
                Include sandbox WhatsApp messages in thread calculation
              </label>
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

      <Modal
        open={simModalOpen}
        onClose={() => setSimModalOpen(false)}
        title={
          selectedContact
            ? `Simulate Inbound Reply · ${selectedContact.fullName}`
            : "Simulate Inbound Reply"
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setSimModalOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!simReplyText.trim()} onClick={() => void submitSimulateInbound()}>
              Send Simulated Reply
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          <label htmlFor="wa-sim-reply" className="block text-xs font-semibold text-gray-700">
            Simulated incoming WhatsApp message
          </label>
          <textarea
            id="wa-sim-reply"
            className="input min-h-[100px] py-2 text-xs w-full"
            value={simReplyText}
            onChange={(e) => setSimReplyText(e.target.value)}
            aria-label="Simulated incoming WhatsApp reply"
            required
          />
        </div>
      </Modal>

      <Modal
        open={deleteConfirmOpen}
        onClose={() => setDeleteConfirmOpen(false)}
        title="Remove WhatsApp Contact"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleteConfirmOpen(false)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => void confirmDeleteContact()}>
              Remove Contact
            </Button>
          </>
        }
      >
        <p className="text-sm text-gray-700">
          Remove <strong>{selectedContact?.fullName}</strong> and their WhatsApp history from this CRM?
        </p>
      </Modal>

      {/* Global Toast */}
      {screeningModalMsg && (
        <Modal
          open={Boolean(screeningModalMsg)}
          onClose={() => setScreeningModalMsg(null)}
          title="Record WhatsApp Reply as Qualification Screening"
          footer={
            <>
              <Button variant="secondary" onClick={() => setScreeningModalMsg(null)}>
                Cancel
              </Button>
              <Button
                disabled={!screeningSummary.trim() || savingScreening}
                onClick={() => void handleSaveScreening()}
              >
                {savingScreening ? "Saving..." : "Save Screening"}
              </Button>
            </>
          }
        >
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-2.5 text-gray-700">
              <strong className="block text-[11px] text-gray-500 mb-1">Inbound Reply</strong>
              <p className="whitespace-pre-wrap">{screeningModalMsg.body}</p>
            </div>
            <label className="block font-bold text-gray-700">
              Qualification Status
              <Select
                className="mt-1"
                value={screeningStatus}
                onChange={(e) =>
                  setScreeningStatus(e.target.value as "QUALIFIED" | "NEEDS_FOLLOWUP" | "DISQUALIFIED")
                }
              >
                <option value="QUALIFIED">Qualified</option>
                <option value="NEEDS_FOLLOWUP">Needs Follow-up</option>
                <option value="DISQUALIFIED">Disqualified</option>
              </Select>
            </label>
            <label className="block font-bold text-gray-700">
              Screening Summary
              <textarea
                className="input min-h-[90px] py-2 mt-1 w-full text-xs"
                value={screeningSummary}
                onChange={(e) => setScreeningSummary(e.target.value)}
                placeholder="Summarize candidate's availability, salary expectations, or qualification fit..."
              />
            </label>
          </div>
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

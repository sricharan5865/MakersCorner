import { useEffect, useState } from "react"
import {
  CheckCircle2,
  Inbox,
  Mail,
  MessageSquare,
  Send,
  Sparkles,
  XCircle,
} from "lucide-react"
import { useNavigate } from "react-router"
import { getToken } from "../lib/authToken"
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
} from "../components/ui"

interface ThreadMessage {
  id: string
  senderRole: string
  body: string
  createdAt: string
}

interface CandidateThreadSummary {
  id: string
  candidateId: string
  organizationId: string
  organizationName: string
  organizationIndustry?: string
  channel: string
  updatedAt: string
  messageCount: number
  lastMessage: ThreadMessage | null
}

interface RecruiterInvite {
  id: string
  campaignId: string
  organizationId: string
  organizationName: string
  jobId?: string | null
  job?: { id: string; title: string; location: string; workMode: string } | null
  subject: string
  body: string
  targetSegment: string
  status: string
  replyText?: string | null
  repliedAt?: string | null
  sentAt: string
}

export function CandidateMessagesPage() {
  const navigate = useNavigate()
  const [candidateId, setCandidateId] = useState<string>("")
  const [threads, setThreads] = useState<CandidateThreadSummary[]>([])
  const [invites, setInvites] = useState<RecruiterInvite[]>([])
  const [activeTab, setActiveTab] = useState<"invites" | "messages">("invites")
  const [selectedOrgId, setSelectedOrgId] = useState<string>("")
  const [messagesByOrg, setMessagesByOrg] = useState<Record<string, ThreadMessage[]>>({})
  const [replyDraft, setReplyDraft] = useState("")
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [respondingId, setRespondingId] = useState<string>("")
  const [error, setError] = useState("")

  const loadInbox = async () => {
    setLoading(true)
    setError("")
    try {
      const token = getToken()
      const res = await fetch("/api/messages/threads/me", {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || "Unable to load messages")
        return
      }
      setCandidateId(data.candidateId || "")
      const loadedThreads: CandidateThreadSummary[] = Array.isArray(data.threads) ? data.threads : []
      const loadedInvites: RecruiterInvite[] = Array.isArray(data.invites) ? data.invites : []
      setThreads(loadedThreads)
      setInvites(loadedInvites)
      if (!selectedOrgId && loadedThreads.length > 0) {
        setSelectedOrgId(loadedThreads[0].organizationId)
      }
      if (loadedInvites.length === 0 && loadedThreads.length > 0) {
        setActiveTab("messages")
      }
    } catch {
      setError("Network error while loading your inbox")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadInbox()
  }, [])

  useEffect(() => {
    if (!candidateId || !selectedOrgId) return
    let cancelled = false
    const token = getToken()
    fetch(
      `/api/messages/${encodeURIComponent(candidateId)}?organizationId=${encodeURIComponent(selectedOrgId)}`,
      {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      },
    )
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.messages)) {
          setMessagesByOrg((prev) => ({ ...prev, [selectedOrgId]: data.messages }))
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [candidateId, selectedOrgId])

  const handleRespondToInvite = async (invite: RecruiterInvite, action: "ACCEPTED" | "DECLINED") => {
    if (respondingId) return
    setRespondingId(invite.id)
    setError("")
    try {
      const token = getToken()
      const res = await fetch(`/api/messages/nvite/${encodeURIComponent(invite.id)}/respond`, {
        method: "PATCH",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action }),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(payload.error || "Unable to submit response")
        return
      }
      setInvites((prev) =>
        prev.map((item) =>
          item.id === invite.id
            ? {
                ...item,
                status: action,
                replyText: payload.recipient?.replyText ?? action,
                repliedAt: payload.recipient?.repliedAt ?? new Date().toISOString(),
              }
            : item,
        ),
      )
      await loadInbox()
      setSelectedOrgId(invite.organizationId)
    } catch {
      setError("Network error while responding to invite")
    } finally {
      setRespondingId("")
    }
  }

  const handleSendReply = async () => {
    const trimmed = replyDraft.trim()
    if (!trimmed || !candidateId || !selectedOrgId || sending) return
    setSending(true)
    setError("")
    try {
      const token = getToken()
      const res = await fetch("/api/messages", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          candidateId,
          organizationId: selectedOrgId,
          body: trimmed,
          channel: "In-App",
        }),
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(payload.error || "Unable to send reply")
        return
      }
      if (payload.message) {
        setMessagesByOrg((prev) => ({
          ...prev,
          [selectedOrgId]: [...(prev[selectedOrgId] || []), payload.message],
        }))
      }
      setReplyDraft("")
    } catch {
      setError("Network error while sending reply")
    } finally {
      setSending(false)
    }
  }

  const activeThread = selectedOrgId
    ? threads.find((t) => t.organizationId === selectedOrgId) ?? null
    : threads[0] ?? null
  const pendingOrgInvite =
    !activeThread && selectedOrgId
      ? invites.find((inv) => inv.organizationId === selectedOrgId) ?? null
      : null
  const activeOrgId = activeThread?.organizationId ?? pendingOrgInvite?.organizationId ?? ""
  const activeOrgName = activeThread?.organizationName ?? pendingOrgInvite?.organizationName ?? ""
  const activeChannel = activeThread?.channel ?? "In-App"
  const currentMessages = activeOrgId ? messagesByOrg[activeOrgId] || [] : []

  return (
    <>
      <header className="page-header">
        <div>
          <span className="eyebrow">Recruiter outreach</span>
          <h1>Messages &amp; Recruiter Invites</h1>
          <p>Respond to direct NVite invitations, interview requests, and 1:1 recruiter messages.</p>
        </div>
        <div className="page-actions flex items-center gap-2">
          <Button
            variant={activeTab === "invites" ? "primary" : "secondary"}
            onClick={() => setActiveTab("invites")}
          >
            <Sparkles size={14} /> NVite Requests ({invites.length})
          </Button>
          <Button
            variant={activeTab === "messages" ? "primary" : "secondary"}
            onClick={() => setActiveTab("messages")}
          >
            <MessageSquare size={14} /> Conversations ({threads.length})
          </Button>
        </div>
      </header>

      {error && (
        <Card className="p-3 mb-4 border-rose-200 bg-rose-50 text-rose-700 text-xs font-semibold">
          {error}
        </Card>
      )}

      {loading ? (
        <Card className="p-8 text-center text-sm text-gray-500">Loading your inbox…</Card>
      ) : activeTab === "invites" ? (
        invites.length === 0 ? (
          <Card className="p-8">
            <EmptyState
              icon={<Inbox />}
              title="No recruiter NVite requests yet"
              description="When employers send you a direct NVite or job request, it will appear here for you to accept or decline."
              action={<Button onClick={() => navigate("/candidate/jobs")}>Explore Jobs</Button>}
            />
          </Card>
        ) : (
          <div className="space-y-3">
            {invites.map((inv) => {
              const tone =
                inv.status === "ACCEPTED" ? "green" : inv.status === "DECLINED" ? "red" : "blue"
              return (
                <Card key={inv.id} className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3">
                      <Avatar name={inv.organizationName} />
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <strong className="text-sm font-bold text-gray-900">
                            {inv.organizationName}
                          </strong>
                          <Badge tone="purple">{inv.targetSegment}</Badge>
                          <Badge tone={tone}>{inv.status}</Badge>
                        </div>
                        <div className="text-xs text-gray-500 mt-0.5">
                          {inv.job ? `${inv.job.title} · ${inv.job.location}` : "Direct Recruiter Outreach"} ·{" "}
                          {new Date(inv.sentAt).toLocaleString()}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="p-3.5 bg-gray-50 border border-gray-200 rounded-xl space-y-1.5">
                    <div className="text-xs font-bold text-gray-900 flex items-center gap-1.5">
                      <Mail size={13} className="text-blue-600" /> {inv.subject}
                    </div>
                    <p className="text-xs text-gray-700 whitespace-pre-wrap leading-relaxed">
                      {inv.body}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2">
                      {inv.status !== "ACCEPTED" && (
                        <Button
                          className="text-xs h-8 bg-emerald-600 hover:bg-emerald-700 text-white"
                          disabled={respondingId === inv.id}
                          onClick={() => void handleRespondToInvite(inv, "ACCEPTED")}
                        >
                          <CheckCircle2 size={14} /> Accept &amp; Interested
                        </Button>
                      )}
                      {inv.status !== "DECLINED" && (
                        <Button
                          variant="secondary"
                          className="text-xs h-8"
                          disabled={respondingId === inv.id}
                          onClick={() => void handleRespondToInvite(inv, "DECLINED")}
                        >
                          <XCircle size={14} /> Decline
                        </Button>
                      )}
                    </div>
                    <Button
                      variant="ghost"
                      className="text-xs h-8"
                      onClick={() => {
                        setSelectedOrgId(inv.organizationId)
                        setActiveTab("messages")
                      }}
                    >
                      <MessageSquare size={14} /> Open 1:1 Thread
                    </Button>
                  </div>
                </Card>
              )
            })}
          </div>
        )
      ) : (threads.length === 0 && !pendingOrgInvite) || (!activeThread && !pendingOrgInvite) ? (
        <Card className="p-8">
          <EmptyState
            icon={<MessageSquare />}
            title="No recruiter conversations yet"
            description="Conversations appear here when you apply to a role or receive a recruiter NVite."
            action={<Button onClick={() => navigate("/candidate/jobs")}>Browse Open Roles</Button>}
          />
        </Card>
      ) : (
        <Card className="chat-shell">
          <aside className="chat-list">
            {threads.map((t) => (
              <button
                key={t.id}
                className={`chat-item ${activeOrgId === t.organizationId ? "active" : ""}`}
                onClick={() => setSelectedOrgId(t.organizationId)}
              >
                <Avatar name={t.organizationName} />
                <span>
                  <strong>
                    {t.organizationName}
                    <small>{new Date(t.updatedAt).toLocaleDateString()}</small>
                  </strong>
                  <b>{t.organizationIndustry || t.channel}</b>
                  <p>{t.lastMessage?.body || "Conversation started"}</p>
                </span>
              </button>
            ))}
            {pendingOrgInvite && (
              <button
                key={`pending-${pendingOrgInvite.organizationId}`}
                className="chat-item active"
                onClick={() => setSelectedOrgId(pendingOrgInvite.organizationId)}
              >
                <Avatar name={pendingOrgInvite.organizationName} />
                <span>
                  <strong>
                    {pendingOrgInvite.organizationName}
                    <small>New</small>
                  </strong>
                  <b>{pendingOrgInvite.targetSegment}</b>
                  <p>{pendingOrgInvite.subject}</p>
                </span>
              </button>
            )}
          </aside>
          <section className="conversation">
            <header>
              <Avatar name={activeOrgName} />
              <div>
                <strong>{activeOrgName}</strong>
                <span>
                  <Badge tone="blue">{activeChannel}</Badge>
                </span>
              </div>
            </header>
            <div className="messages">
              {currentMessages.length === 0 ? (
                <div className="message inbound">
                  <p>{activeThread?.lastMessage?.body || pendingOrgInvite?.body || "No messages yet."}</p>
                </div>
              ) : (
                currentMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`message ${m.senderRole === "candidate" ? "outbound" : "inbound"}`}
                  >
                    <p className="whitespace-pre-wrap">{m.body}</p>
                    <small>
                      {new Date(m.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} ·{" "}
                      {m.senderRole === "candidate" ? "You" : "Recruiter"}
                    </small>
                  </div>
                ))
              )}
            </div>
            <footer>
              <div>
                <Input
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void handleSendReply()
                  }}
                  placeholder="Write a reply to the recruiter…"
                  aria-label="Reply text"
                />
                <Button
                  aria-label="Send reply"
                  disabled={sending || !replyDraft.trim()}
                  onClick={() => void handleSendReply()}
                >
                  <Send />
                </Button>
              </div>
            </footer>
          </section>
        </Card>
      )}
    </>
  )
}

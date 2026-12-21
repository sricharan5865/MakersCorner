import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router"
import {
  Bot,
  Check,
  CheckCircle2,
  RotateCcw,
  Send,
  Sparkles,
  Target,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  Input,
} from "../components/ui"
import { useAuth } from "../context/AuthContext"
import { useAppState } from "../context/AppStateContext"

interface ChatMessage {
  id: string
  sender: "candidate" | "ai"
  text: string
  time: string
}

export function CandidateAssistantPage() {
  const navigate = useNavigate()
  const { user, token } = useAuth()
  const { candidateProfile, jobsList } = useAppState()
  const liveSalaries = jobsList
    .filter((job) => job.status === "Active" && job.salary)
    .slice(0, 3)
    .map((job) => ({ id: job.id, company: job.company, salary: job.salary }))
  const firstName = (user?.fullName || "there").trim().split(/\s+/)[0]
  const roleContext = candidateProfile.headline || "Candidate"
  const welcomeMessages = (): ChatMessage[] => [
    {
      id: "m-1",
      sender: "ai",
      text: `Hello ${firstName}! I am your AI Career Copilot. Ask me to benchmark your salary, prepare for a specific company, or rehearse interview answers. How can I assist your career progression today?`,
      time: "Just now",
    },
  ]
  const [messages, setMessages] = useState<ChatMessage[]>(welcomeMessages)
  const [inputText, setInputText] = useState("")
  const [isTyping, setIsTyping] = useState(false)
  const [toast, setToast] = useState("")
  const [aiStatus, setAiStatus] = useState<{ configured: boolean; provider: string } | null>(null)
  // Monotonic ids: `Date.now()` collided for messages created in the same
  // millisecond and produced duplicate React keys (#100).
  const messageIdRef = useRef(0)
  const nextMessageId = (prefix: string) => {
    messageIdRef.current += 1
    return `${prefix}-${messageIdRef.current}`
  }
  const journalKey = user?.id ? `tn-career-journal-${user.id}` : null

  useEffect(() => {
    if (!journalKey) return
    try {
      const raw = localStorage.getItem(journalKey)
      if (!raw) return
      const stored = JSON.parse(raw) as ChatMessage[]
      if (Array.isArray(stored) && stored.length > 0) setMessages(stored)
    } catch {
      // ignore corrupt journal entries
    }
  }, [journalKey])

  useEffect(() => {
    void fetch("/api/ai/status", {
      credentials: "include",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { configured?: boolean; provider?: string } | null) => {
        if (!data) return
        setAiStatus({ configured: Boolean(data.configured), provider: data.provider || "none" })
      })
      .catch(() => undefined)
  }, [token])

  // This page only renders for candidates, so the old
  // `user?.role !== "CANDIDATE"` check hid the button forever (#102).
  const canConfigureAi = false

  const quickPrompts = [
    `How should I position my ${candidateProfile.skills[0] || "core"} experience in interviews?`,
    `Simulate 5 tough behavioral interview questions for ${roleContext}`,
    `Analyze skill gaps for ${roleContext} in ${candidateProfile.city || "India"}`,
    `Generate a 60-second elevator pitch for ${roleContext}`,
  ]

  const handleSend = async (textToSend?: string) => {
    const text = (textToSend || inputText).trim()
    if (!text) return

    const newMsg: ChatMessage = {
      id: nextMessageId("msg"),
      sender: "candidate",
      text,
      time: "Just now",
    }
    setMessages((prev) => [...prev, newMsg])
    setInputText("")
    setIsTyping(true)

    try {
      const res = await fetch("/api/ai/career-assistant", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ prompt: text, role: roleContext }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        text?: string
        error?: string
        detail?: string
        provider?: string
      }
      if (!res.ok || !data.text) {
        setMessages((prev) => [
          ...prev,
          {
            id: nextMessageId("ai"),
            sender: "ai",
            text: [data.error || "AI Career Assistant is currently unavailable.", data.detail]
              .filter(Boolean)
              .join("\n\n"),
            time: "Just now",
          },
        ])
        return
      }
      setMessages((prev) => [
        ...prev,
        { id: nextMessageId("ai"), sender: "ai", text: data.text!, time: "Just now" },
      ])
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: nextMessageId("ai"),
          sender: "ai",
          text: "Unable to reach the AI assistant endpoint right now.",
          time: "Just now",
        },
      ])
    } finally {
      setIsTyping(false)
    }
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-purple-700">AI Career Intelligence</span>
            <Badge tone="purple">Autonomous Career Copilot</Badge>
            <Badge tone="green">Context-aware coaching</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Career Assistant & AI Mock Studio
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Get instant interview coaching, simulate difficult hiring panel questions, and practice your elevator pitch.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="secondary" onClick={() => navigate("/candidate/radar")}>
            <Target size={15} /> Opportunity Radar
          </Button>
          <Button
            onClick={() => {
              // Persist the conversation instead of showing a toast for a save
              // that never happened (#101).
              if (!journalKey) {
                setToast("Sign in again to save this session")
                return
              }
              try {
                localStorage.setItem(journalKey, JSON.stringify(messages))
                setToast("Saved conversation session to Career Journal")
              } catch {
                setToast("Could not save the session in this browser")
              }
            }}
          >
            <Check size={15} /> Save Session
          </Button>
        </div>
      </div>

      {/* Main Chat & Sidebar Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Chat Area (8 Cols) */}
        <div className="lg:col-span-8 space-y-3">
          {aiStatus && !aiStatus.configured && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
              <div>
                <strong className="font-bold">No AI provider is connected.</strong> The
                assistant has no model to answer with, so it will report the connection problem
                instead of inventing a reply. Connect Gemini, OpenAI, Claude or a local Ollama
                model under Settings → AI Provider &amp; API Keys.
              </div>
              {canConfigureAi && (
                <Button
                  variant="secondary"
                  className="h-8 text-xs"
                  onClick={() => navigate("/employer/settings")}
                >
                  Open AI settings
                </Button>
              )}
            </div>
          )}
          <Card className="flex flex-col h-[600px] p-0 overflow-hidden shadow-sm">
            {/* Chat Header */}
            <div className="p-4 bg-gradient-to-r from-purple-50 via-indigo-50 to-white border-b border-gray-200 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-purple-600 text-white grid place-items-center">
                  <Bot size={20} />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-900">Career Assistant Engine</h3>
                  {aiStatus && !aiStatus.configured ? (
                    <span className="text-[11px] text-amber-700 font-semibold flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-amber-500" /> No AI provider connected
                    </span>
                  ) : (
                    <span className="text-[11px] text-emerald-600 font-semibold flex items-center gap-1">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />{" "}
                      {aiStatus ? `Ready · ${aiStatus.provider}` : "Checking AI connection..."}
                    </span>
                  )}
                </div>
              </div>
              <Button
                variant="ghost"
                className="h-8 text-xs text-gray-500 hover:text-gray-900"
                onClick={() => {
                  setMessages(messages.slice(0, 1))
                  if (journalKey) {
                    try {
                      localStorage.removeItem(journalKey)
                    } catch {
                      // ignore storage errors
                    }
                  }
                  setToast("Cleared conversation buffer")
                }}
              >
                <RotateCcw size={13} /> Reset
              </Button>
            </div>

            {/* Messages Scroll Area */}
            <div className="flex-1 overflow-y-auto p-4 space-y-3.5 bg-slate-50/40">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex ${m.sender === "candidate" ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[80%] rounded-2xl p-4 text-xs leading-relaxed ${
                      m.sender === "candidate"
                        ? "bg-blue-600 text-white rounded-br-xs shadow-xs"
                        : "bg-white text-gray-800 border border-gray-200/90 rounded-bl-xs shadow-xs"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{m.text}</p>
                    <div
                      className={`flex items-center justify-between mt-2 pt-2 border-t ${
                        m.sender === "candidate" ? "border-blue-500 text-blue-200" : "border-gray-100 text-gray-400"
                      } text-[10px]`}
                    >
                      <span>{m.time}</span>
                      {m.sender === "ai" && (
                        <button
                          type="button"
                          className="font-bold text-purple-700 hover:underline cursor-pointer"
                          onClick={() => {
                            void navigator.clipboard?.writeText(m.text)
                            setToast("Reply copied to clipboard")
                          }}
                        >
                          Copy reply
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {isTyping && (
                <div className="flex justify-start">
                  <div className="bg-white p-3 rounded-2xl border border-gray-200 text-xs text-gray-400 flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-purple-500 animate-bounce" />
                    <span>AI Copilot is structuring recommendations...</span>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Prompts Bar */}
            <div className="p-2.5 bg-white border-t border-gray-100 flex gap-2 overflow-x-auto text-[11px]">
              {quickPrompts.map((p) => (
                <button
                  key={p}
                  type="button"
                  className="px-2.5 py-1 rounded-full bg-gray-100 text-gray-700 hover:bg-purple-100 hover:text-purple-800 transition whitespace-nowrap cursor-pointer"
                  onClick={() => handleSend(p)}
                >
                  {p}
                </button>
              ))}
            </div>

            {/* Input Bar */}
            <form
              onSubmit={(e) => {
                e.preventDefault()
                handleSend()
              }}
              className="p-3 bg-white border-t border-gray-200 flex gap-2"
            >
              <Input
                placeholder="Ask anything about salary, portfolio reviews, or interview simulations..."
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                className="h-10 text-xs flex-1"
              />
              <Button type="submit" className="h-10 px-4 bg-purple-600 hover:bg-purple-700 text-white font-bold">
                <Send size={14} /> Send
              </Button>
            </form>
          </Card>
        </div>

        {/* Sidebar Tools (4 Cols) */}
        <div className="lg:col-span-4 space-y-4">
          <Card className="p-4 space-y-3">
            <span className="eyebrow text-purple-700">Interview Simulation Drill</span>
            <h4 className="font-bold text-sm text-gray-900">Portfolio defense practice</h4>
            <p className="text-xs text-gray-600 leading-relaxed">
              Rehearse presenting one project end to end, the way a hiring panel would
              probe it.
            </p>
            <div className="p-3 bg-purple-50 rounded-xl border border-purple-200 text-xs space-y-2">
              <strong className="text-purple-900 block font-bold">Recommended Talking Points:</strong>
              <div className="space-y-1 text-gray-700">
                <div>• Open with the outcome you delivered and how you measured it</div>
                <div>• Explain the trade-offs behind your key decisions</div>
                <div>• Close with what you would do differently next time</div>
              </div>
            </div>
            <Button
              className="w-full text-xs h-9 bg-purple-600 hover:bg-purple-700 text-white"
              onClick={() => {
                handleSend("Simulate the first 5 minutes of my portfolio presentation")
              }}
            >
              <Sparkles size={14} /> Start AI Mock Presentation
            </Button>
          </Card>

          <Card className="p-4 space-y-3">
            <span className="eyebrow text-emerald-700">Compensation snapshot</span>
            <h4 className="font-bold text-sm text-gray-900">{roleContext}</h4>
            <div className="space-y-1.5 text-xs text-gray-700">
              <div className="flex justify-between">
                <span>Your expected CTC:</span>
                <strong className="text-gray-900">
                  {candidateProfile.expectedCtc || "Not set"}
                </strong>
              </div>
              {liveSalaries.length === 0 ? (
                <div className="text-gray-500">No salary ranges published on live roles yet.</div>
              ) : (
                liveSalaries.map((item) => (
                  <div className="flex justify-between gap-2" key={item.id}>
                    <span className="truncate">{item.company}:</span>
                    <strong className="text-blue-700 whitespace-nowrap">{item.salary}</strong>
                  </div>
                ))
              )}
            </div>
            <Button
              variant="secondary"
              className="w-full text-xs h-8"
              onClick={() => navigate("/candidate/radar")}
            >
              Open Full Opportunity Radar
            </Button>
          </Card>
        </div>
      </div>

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

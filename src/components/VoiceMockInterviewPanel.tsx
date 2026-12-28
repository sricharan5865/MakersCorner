import { useEffect, useMemo, useRef, useState } from "react"
import {
  CheckCircle2,
  Mic,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  Square,
  Volume2,
  VolumeX,
} from "lucide-react"
import { Badge, Button, Card } from "./ui"
import { getToken } from "../lib/authToken"

type VoiceStatus = "ready" | "speaking" | "listening" | "paused"

type TurnAnswer = {
  question: string
  requirement: string
  answer: string
  wordCount: number
  savedAt: string
}

type SpeechRecognitionResultEventLike = {
  resultIndex: number
  results: ArrayLike<{
    isFinal: boolean
    0?: { transcript?: string }
  }>
}

type SpeechRecognitionErrorEventLike = {
  error?: string
}

type SpeechRecognitionLike = {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: ((event: SpeechRecognitionResultEventLike) => void) | null
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
  abort: () => void
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return win.SpeechRecognition || win.webkitSpeechRecognition || null
}

function mapLanguageToLocale(language: string): string {
  const lower = language.toLowerCase()
  if (lower.includes("telugu")) return "te-IN"
  if (lower.includes("hindi")) return "hi-IN"
  if (lower.includes("tamil")) return "ta-IN"
  if (lower.includes("kannada")) return "kn-IN"
  return "en-IN"
}

function countWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter(Boolean).length
}

function getAnswerLengthHint(words: number): { label: string; tone: "amber" | "green" | "blue" } {
  if (words < 20) return { label: "Brief — aim for 45–150 words using STAR", tone: "amber" }
  if (words <= 180) return { label: "Strong concise answer length", tone: "green" }
  return { label: "Detailed — consider trimming filler for crispness", tone: "blue" }
}

const DEFAULT_QUESTIONS: Array<{ question: string; requirement: string }> = [
  {
    question: "Tell me about yourself and why you are interested in this role.",
    requirement: "Role Fit",
  },
  {
    question: "Walk me through a challenging project you delivered, your exact role, and its measurable outcome.",
    requirement: "Execution & Impact",
  },
  {
    question: "Describe a technical or design trade-off you made recently and how you evaluated alternatives.",
    requirement: "Technical Judgment",
  },
  {
    question: "Tell me about a time you disagreed with a teammate or stakeholder and how you resolved it.",
    requirement: "Collaboration",
  },
  {
    question: "What skill are you actively improving right now, and how do you measure progress?",
    requirement: "Growth Mindset",
  },
]

export function VoiceMockInterviewPanel({
  targetRole,
  language = "English",
  customQuestions = [],
  onSaveAnswer,
}: {
  targetRole?: string
  language?: string
  customQuestions?: Array<{ question: string; requirement?: string }>
  onSaveAnswer?: (question: string, answer: string) => void
}) {
  const ttsSupported = typeof window !== "undefined" && "speechSynthesis" in window
  const sttSupported = useMemo(() => Boolean(getSpeechRecognitionCtor()), [])
  const locale = mapLanguageToLocale(language)

  const questions = useMemo(() => {
    if (customQuestions.length > 0) {
      return customQuestions.map((item) => ({
        question: item.question,
        requirement: item.requirement || targetRole?.trim() || "Role Fit",
      }))
    }
    if (targetRole?.trim()) {
      return [
        {
          question: `Tell me about your background and what draws you to the ${targetRole.trim()} role.`,
          requirement: targetRole.trim(),
        },
        ...DEFAULT_QUESTIONS.slice(1),
      ]
    }
    return DEFAULT_QUESTIONS
  }, [customQuestions, targetRole])

  const [activeIndex, setActiveIndex] = useState(0)
  const [status, setStatus] = useState<VoiceStatus>("ready")
  const [draftAnswer, setDraftAnswer] = useState("")
  const [interimText, setInterimText] = useState("")
  const [autoSpeakNext, setAutoSpeakNext] = useState(ttsSupported)
  const [notice, setNotice] = useState("")
  const [savedTurns, setSavedTurns] = useState<Record<number, TurnAnswer>>({})
  const [aiFeedback, setAiFeedback] = useState("")
  const [aiFeedbackError, setAiFeedbackError] = useState("")
  const [aiFeedbackBusy, setAiFeedbackBusy] = useState(false)
  const feedbackAbortRef = useRef<AbortController | null>(null)

  const getAiFeedback = async () => {
    const trimmed = draftAnswer.trim()
    if (!trimmed) return
    feedbackAbortRef.current?.abort()
    const controller = new AbortController()
    feedbackAbortRef.current = controller
    setAiFeedbackBusy(true)
    setAiFeedback("")
    setAiFeedbackError("")
    try {
      const token = getToken()
      const res = await fetch("/api/ai/career-assistant", {
        method: "POST",
        credentials: "include",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          role: (targetRole || "").trim().slice(0, 200),
          prompt: `Evaluate this spoken mock interview answer for the question "${current.question}" (focus: ${current.requirement}). Give specific feedback on clarity, structure (STAR), missing evidence, and one concrete improved phrasing. Answer: ${trimmed.slice(0, 2500)}`,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string }
      if (!mountedRef.current || controller.signal.aborted) return
      if (!res.ok || !data.text) {
        throw new Error(data.error || "Live AI feedback is unavailable. Configure an AI provider key to enable it.")
      }
      setAiFeedback(data.text)
    } catch (err) {
      if (!mountedRef.current || controller.signal.aborted) return
      setAiFeedbackError(err instanceof Error ? err.message : "Live AI feedback failed.")
    } finally {
      if (mountedRef.current && feedbackAbortRef.current === controller) {
        setAiFeedbackBusy(false)
      }
    }
  }

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null)
  const mountedRef = useRef(true)
  const pausedManuallyRef = useRef(false)
  const keepListeningRef = useRef(false)

  const safeIndex = Math.min(activeIndex, Math.max(0, questions.length - 1))
  const current = questions[safeIndex]

  const stopSpeech = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel()
      } catch {
        // ignore synthesis cancel errors
      }
    }
  }

  const stopListening = (markPaused = false) => {
    keepListeningRef.current = false
    pausedManuallyRef.current = markPaused
    const rec = recognitionRef.current
    if (rec) {
      try {
        rec.onresult = null
        rec.onerror = null
        rec.onend = null
        rec.stop()
      } catch {
        try {
          rec.abort()
        } catch {
          // ignore abort errors
        }
      }
      recognitionRef.current = null
    }
    setInterimText("")
    if (mountedRef.current) {
      setStatus(markPaused ? "paused" : "ready")
    }
  }

  const cleanupAll = () => {
    stopSpeech()
    stopListening(false)
  }

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      feedbackAbortRef.current?.abort()
      stopSpeech()
      const rec = recognitionRef.current
      if (rec) {
        try {
          rec.onresult = null
          rec.onerror = null
          rec.onend = null
          rec.abort()
        } catch {
          // ignore cleanup errors
        }
        recognitionRef.current = null
      }
    }
  }, [])

  // Keep active index in bounds if customQuestions changes length.
  useEffect(() => {
    if (activeIndex >= questions.length) {
      setActiveIndex(0)
    }
  }, [questions.length, activeIndex])

  const speakQuestion = (questionText: string) => {
    setNotice("")
    if (!ttsSupported) {
      setNotice("Text-to-speech is not supported in this browser. Read the question prompt below and respond by voice or text.")
      return
    }
    stopListening(false)
    stopSpeech()
    try {
      const utterance = new SpeechSynthesisUtterance(questionText)
      utterance.lang = locale
      utterance.rate = 0.98
      utterance.onstart = () => {
        if (mountedRef.current) setStatus("speaking")
      }
      utterance.onend = () => {
        if (mountedRef.current) setStatus("ready")
      }
      utterance.onerror = () => {
        if (mountedRef.current) {
          setStatus("ready")
          setNotice("Could not play question audio in this browser. You can still answer below.")
        }
      }
      setStatus("speaking")
      window.speechSynthesis.speak(utterance)
    } catch {
      setStatus("ready")
      setNotice("Could not start speech synthesis in this browser.")
    }
  }

  const startListening = () => {
    setNotice("")
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      setNotice("Speech recognition is not supported in this browser. Type your answer in the text box below.")
      return
    }
    stopSpeech()
    stopListening(false)
    try {
      const rec = new Ctor()
      rec.lang = locale
      rec.continuous = true
      rec.interimResults = true
      pausedManuallyRef.current = false
      keepListeningRef.current = true

      rec.onresult = (event) => {
        if (!mountedRef.current) return
        let finalChunk = ""
        let liveChunk = ""
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i]
          const transcript = result[0]?.transcript || ""
          if (!transcript) continue
          if (result.isFinal) {
            finalChunk += `${transcript} `
          } else {
            liveChunk += transcript
          }
        }
        if (finalChunk.trim()) {
          setDraftAnswer((prev) => {
            const sep = prev && !prev.endsWith(" ") && !prev.endsWith("\n") ? " " : ""
            return `${prev}${sep}${finalChunk.trim()}`
          })
        }
        setInterimText(liveChunk.trim())
      }

      rec.onerror = (event) => {
        if (!mountedRef.current) return
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          setNotice("Microphone permission was denied. Allow mic access or type your answer in the text box below.")
          stopListening(false)
          return
        }
        if (event.error === "no-speech") {
          setNotice("No speech detected yet. Speak clearly into your microphone or type your answer below.")
          return
        }
        if (event.error !== "aborted") {
          setNotice("Voice recognition interrupted. You can resume listening or continue typing.")
          stopListening(true)
        }
      }

      rec.onend = () => {
        if (!mountedRef.current) return
        setInterimText("")
        recognitionRef.current = null
        if (pausedManuallyRef.current) {
          setStatus("paused")
        } else {
          keepListeningRef.current = false
          setStatus("ready")
        }
      }

      recognitionRef.current = rec
      setStatus("listening")
      rec.start()
    } catch {
      setStatus("ready")
      setNotice("Could not start microphone capture. You can type your answer directly below.")
    }
  }

  const saveCurrentDraft = () => {
    const trimmed = draftAnswer.trim()
    if (!trimmed) return false
    const words = countWords(trimmed)
    setSavedTurns((prev) => ({
      ...prev,
      [safeIndex]: {
        question: current.question,
        requirement: current.requirement,
        answer: trimmed,
        wordCount: words,
        savedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    }))
    onSaveAnswer?.(current.question, trimmed)
    return true
  }

  const goToNextQuestion = () => {
    cleanupAll()
    if (draftAnswer.trim()) {
      saveCurrentDraft()
    }
    const nextIdx = (safeIndex + 1) % questions.length
    setActiveIndex(nextIdx)
    setDraftAnswer(savedTurns[nextIdx]?.answer || "")
    setInterimText("")
    if (autoSpeakNext && ttsSupported) {
      window.setTimeout(() => {
        if (mountedRef.current) {
          speakQuestion(questions[nextIdx].question)
        }
      }, 150)
    }
  }

  const resetSession = () => {
    cleanupAll()
    setActiveIndex(0)
    setDraftAnswer("")
    setInterimText("")
    setSavedTurns({})
    setNotice("")
  }

  const statusTone =
    status === "listening"
      ? "green"
      : status === "speaking"
        ? "blue"
        : status === "paused"
          ? "amber"
          : "neutral"

  const statusLabel =
    status === "listening"
      ? "Listening"
      : status === "speaking"
        ? "Speaking"
        : status === "paused"
          ? "Paused"
          : "Ready"

  const draftWords = countWords(draftAnswer)
  const completedCount = Object.keys(savedTurns).length

  return (
    <Card className="p-5 space-y-4 border-sky-200 bg-sky-50/30">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-gray-900">
            Voice Mock Interview Loop (Browser Native)
          </h3>
          <p className="text-[11px] text-gray-500">
            Zero external API keys — uses browser Text-to-Speech and Speech Recognition with full text fallback.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Badge tone={statusTone}>{statusLabel}</Badge>
          <Badge tone="neutral">
            Question {safeIndex + 1} of {questions.length}
          </Badge>
          {!sttSupported && <Badge tone="amber">Text fallback mode</Badge>}
        </div>
      </div>

      {(!ttsSupported || !sttSupported) && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {!sttSupported && !ttsSupported
            ? "Voice playback and dictation are unavailable in this browser. You can practice every question using the text box below."
            : !sttSupported
              ? "Voice dictation (Web Speech API) is unavailable in this browser (try Chrome or Edge). Type your spoken answer into the draft box below."
              : "Text-to-speech playback is unavailable in this browser. Read each prompt below and answer with your microphone or keyboard."}
        </div>
      )}

      <div className="rounded-xl bg-white border border-sky-200 p-4 space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <Badge tone="blue">{current.requirement}</Badge>
          <label className="inline-flex items-center gap-1.5 text-[11px] text-gray-600 cursor-pointer">
            <input
              type="checkbox"
              checked={autoSpeakNext}
              disabled={!ttsSupported}
              onChange={(e) => setAutoSpeakNext(e.target.checked)}
            />
            Auto-read next question
          </label>
        </div>
        <p className="text-sm font-semibold text-gray-900 leading-relaxed">
          {current.question}
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {status === "speaking" ? (
          <Button variant="secondary" onClick={() => { stopSpeech(); setStatus("ready") }}>
            <VolumeX size={14} /> Stop Reading
          </Button>
        ) : (
          <Button
            variant="secondary"
            disabled={!ttsSupported}
            onClick={() => speakQuestion(current.question)}
          >
            <Volume2 size={14} /> Read Question
          </Button>
        )}

        {status === "listening" ? (
          <>
            <Button variant="secondary" onClick={() => stopListening(true)}>
              <Pause size={14} /> Pause
            </Button>
            <Button variant="secondary" onClick={() => stopListening(false)}>
              <Square size={14} /> Stop Mic
            </Button>
          </>
        ) : status === "paused" ? (
          <Button onClick={startListening} disabled={!sttSupported}>
            <Play size={14} /> Resume Listening
          </Button>
        ) : (
          <Button onClick={startListening} disabled={!sttSupported}>
            <Mic size={14} /> Start Answer
          </Button>
        )}

        <Button
          variant="secondary"
          disabled={!draftAnswer.trim()}
          onClick={() => {
            if (saveCurrentDraft()) {
              setNotice("Draft answer saved for this turn.")
            }
          }}
        >
          <CheckCircle2 size={14} /> Save Draft
        </Button>

        <Button
          variant="secondary"
          disabled={!draftAnswer.trim() || aiFeedbackBusy}
          onClick={() => void getAiFeedback()}
        >
          {aiFeedbackBusy ? "Reviewing…" : "Get AI Feedback"}
        </Button>

        <Button variant="primary" onClick={() => { setAiFeedback(""); setAiFeedbackError(""); goToNextQuestion() }}>
          <SkipForward size={14} /> Next Question
        </Button>

        <Button variant="ghost" onClick={resetSession}>
          <RotateCcw size={14} /> Reset
        </Button>
      </div>

      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-xs">
          <label htmlFor="voice-mock-draft" className="font-semibold text-gray-800">
            Your answer draft {status === "listening" && <span className="text-emerald-700 font-normal">(dictating live…)</span>}
          </label>
          <span className="text-[11px] text-gray-500">
            {draftWords} {draftWords === 1 ? "word" : "words"}
          </span>
        </div>
        <textarea
          id="voice-mock-draft"
          rows={4}
          className="input w-full text-xs bg-white"
          placeholder={
            sttSupported
              ? "Click Start Answer to dictate your response, or type/edit your answer here..."
              : "Type your interview answer here..."
          }
          value={draftAnswer}
          onChange={(e) => setDraftAnswer(e.target.value)}
        />
        {interimText && (
          <p className="text-[11px] text-emerald-700 italic">
            Live caption: {interimText}
          </p>
        )}
        {draftWords > 0 && (
          <div className="flex items-center gap-2 pt-0.5">
            <Badge tone={getAnswerLengthHint(draftWords).tone}>
              {getAnswerLengthHint(draftWords).label}
            </Badge>
          </div>
        )}
      </div>

      {notice && (
        <p role="status" className="text-xs text-sky-900 bg-sky-100/70 border border-sky-200 rounded-lg px-3 py-2">
          {notice}
        </p>
      )}
      {aiFeedbackError && (
        <p role="alert" className="text-xs text-rose-800 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
          {aiFeedbackError}
        </p>
      )}
      {aiFeedback && (
        <div className="rounded-lg bg-white border border-sky-200 p-3 text-xs space-y-1">
          <strong className="text-slate-900">AI Feedback on Your Spoken Answer</strong>
          <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{aiFeedback}</p>
        </div>
      )}

      {completedCount > 0 && (
        <div className="pt-3 border-t border-sky-200/80 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <strong className="text-gray-900">Saved session turns ({completedCount}/{questions.length})</strong>
          </div>
          <div className="space-y-2">
            {Object.entries(savedTurns)
              .sort(([a], [b]) => Number(a) - Number(b))
              .map(([idx, turn]) => (
                <div key={idx} className="rounded-lg bg-white border border-gray-200 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <strong className="text-gray-900">Q{Number(idx) + 1}: {turn.requirement}</strong>
                    <span className="text-[11px] text-gray-500">
                      {turn.wordCount} words · {turn.savedAt}
                    </span>
                  </div>
                  <p className="text-gray-700 line-clamp-3 whitespace-pre-wrap">{turn.answer}</p>
                </div>
              ))}
          </div>
        </div>
      )}
    </Card>
  )
}

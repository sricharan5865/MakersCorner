import { useEffect, useRef, useState } from "react"
import { Download, SkipForward, Square, Video } from "lucide-react"
import { Badge, Button, Card, Input } from "./ui"
import { getToken } from "../lib/authToken"

const prompts = [
  "Introduce yourself and explain your interest in this role.",
  "Describe a difficult project, your contribution and the outcome.",
  "Explain a technical or professional decision you made and its trade-offs.",
  "Tell us about a disagreement and how you resolved it.",
  "Describe a skill you are developing and how you measure progress.",
]

function formatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
}

function getFileExtension(mimeType: string): string {
  if (mimeType.includes("mp4")) return "mp4"
  if (mimeType.includes("ogg")) return "ogg"
  return "webm"
}

function getLengthFeedback(seconds: number): { label: string; detail: string; tone: "amber" | "green" | "blue" } {
  if (seconds < 20) {
    return {
      label: "Too brief",
      detail: "Aim for 45–120 seconds so you cover context, action, and measurable result.",
      tone: "amber",
    }
  }
  if (seconds <= 120) {
    return {
      label: "Strong pacing length",
      detail: "Right in the sweet spot for concise interview answers.",
      tone: "green",
    }
  }
  return {
    label: "Slightly long",
    detail: "Consider tightening your setup to keep answers under 2 minutes.",
    tone: "blue",
  }
}

function getWpmFeedback(words: number, seconds: number): { wpm: number; label: string; tone: "amber" | "green" | "blue" } | null {
  if (words <= 0 || seconds <= 0) return null
  const wpm = Math.round((words / seconds) * 60)
  if (wpm < 100) return { wpm, label: "Measured / slow pace — try keeping momentum steady.", tone: "amber" }
  if (wpm <= 165) return { wpm, label: "Balanced conversational interview pace.", tone: "green" }
  return { wpm, label: "Fast pace — add brief pauses after key points.", tone: "blue" }
}

function describeMediaError(err: unknown): string {
  const name = err && typeof err === "object" && "name" in err ? String((err as { name: unknown }).name) : ""
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return "Camera or microphone permission was denied. Allow access in your browser site settings and try again."
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No camera or microphone was detected on this device. Connect a device and try again."
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "Your camera or microphone is currently in use by another app. Close it and try again."
  }
  return "Unable to access the camera or microphone. Check device permissions and try again."
}

export function VideoInterviewPractice() {
  const [role, setRole] = useState("")
  const [index, setIndex] = useState(0)
  const [recording, setRecording] = useState(false)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [lastDurationSeconds, setLastDurationSeconds] = useState<number | null>(null)
  const [videoUrl, setVideoUrl] = useState("")
  const [videoExt, setVideoExt] = useState("webm")
  const [reflection, setReflection] = useState("")
  const [feedback, setFeedback] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const recorder = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const url = useRef("")
  const preview = useRef<HTMLVideoElement>(null)
  const mounted = useRef(true)
  const timerRef = useRef<number | null>(null)
  const startedAtRef = useRef<number | null>(null)
  const feedbackAbort = useRef<AbortController | null>(null)

  const clearTimer = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current)
      timerRef.current = null
    }
  }

  const stopTracks = () => {
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    if (preview.current) {
      preview.current.srcObject = null
    }
  }

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      clearTimer()
      feedbackAbort.current?.abort()
      if (recorder.current?.state === "recording") {
        try {
          recorder.current.stop()
        } catch {
          // ignore stop errors on unmount
        }
      }
      stopTracks()
      if (url.current) {
        URL.revokeObjectURL(url.current)
        url.current = ""
      }
    }
  }, [])

  async function start() {
    setError("")
    setFeedback("")
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Video recording is unavailable in this browser. Try a recent version of Chrome, Edge, or Firefox.")
      return
    }
    setBusy(true)
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      if (!mounted.current) {
        media.getTracks().forEach((track) => track.stop())
        return
      }
      stream.current = media
      if (preview.current) {
        preview.current.srcObject = media
      }
      const chunks: BlobPart[] = []
      const current = new MediaRecorder(media)
      recorder.current = current
      startedAtRef.current = Date.now()
      setElapsedSeconds(0)
      setLastDurationSeconds(null)
      clearTimer()
      timerRef.current = window.setInterval(() => {
        if (startedAtRef.current !== null && mounted.current) {
          setElapsedSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000))
        }
      }, 250)

      current.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data)
      }
      current.onstop = () => {
        clearTimer()
        const finalSeconds =
          startedAtRef.current !== null ? Math.max(1, Math.round((Date.now() - startedAtRef.current) / 1000)) : 0
        startedAtRef.current = null
        media.getTracks().forEach((track) => track.stop())
        stream.current = null
        if (!mounted.current) return
        if (preview.current) preview.current.srcObject = null
        if (url.current) URL.revokeObjectURL(url.current)
        const mimeType = current.mimeType || "video/webm"
        const nextUrl = URL.createObjectURL(new Blob(chunks, { type: mimeType }))
        url.current = nextUrl
        setVideoExt(getFileExtension(mimeType))
        setVideoUrl(nextUrl)
        setElapsedSeconds(finalSeconds)
        setLastDurationSeconds(finalSeconds)
        setRecording(false)
      }
      current.onerror = () => {
        clearTimer()
        stopTracks()
        startedAtRef.current = null
        if (mounted.current) {
          setError("Recording stopped unexpectedly.")
          setRecording(false)
        }
      }
      current.start()
      setRecording(true)
    } catch (err) {
      clearTimer()
      stopTracks()
      if (mounted.current) {
        setError(describeMediaError(err))
      }
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  function stopRecording() {
    if (recorder.current?.state === "recording") {
      recorder.current.stop()
    }
  }

  async function getFeedback() {
    if (!reflection.trim()) return
    feedbackAbort.current?.abort()
    const controller = new AbortController()
    feedbackAbort.current = controller
    setBusy(true)
    setError("")
    setFeedback("")
    try {
      const token = getToken()
      const res = await fetch("/api/ai/career-assistant", {
        method: "POST",
        credentials: "include",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          role: role.trim().slice(0, 200),
          prompt: `Give constructive interview feedback on this written reflection for the question "${prompts[index]}". Suggest one concrete improvement. Reflection: ${reflection.trim().slice(0, 2500)}`,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as { text?: string; error?: string }
      if (!mounted.current || controller.signal.aborted) return
      if (!res.ok || !data.text) throw new Error(data.error || "Feedback is unavailable.")
      setFeedback(data.text)
    } catch (err) {
      if (!mounted.current || controller.signal.aborted) return
      setError(err instanceof Error ? err.message : "Feedback is unavailable.")
    } finally {
      if (mounted.current && feedbackAbort.current === controller) setBusy(false)
    }
  }

  function next() {
    clearTimer()
    stopTracks()
    if (url.current) {
      URL.revokeObjectURL(url.current)
      url.current = ""
    }
    setVideoUrl("")
    setReflection("")
    setFeedback("")
    setError("")
    setElapsedSeconds(0)
    setLastDurationSeconds(null)
    setIndex((value) => (value + 1) % prompts.length)
  }

  const wordCount = reflection.trim().split(/\s+/).filter(Boolean).length
  const lengthFeedback = lastDurationSeconds !== null ? getLengthFeedback(lastDurationSeconds) : null
  const paceFeedback = lastDurationSeconds !== null ? getWpmFeedback(wordCount, lastDurationSeconds) : null

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-gray-900">Video interview practice</h2>
          <p className="text-sm text-[var(--muted)]">
            Record, replay, and optionally download practice answers locally on this device — no external API keys required.
          </p>
        </div>
        {recording ? (
          <Badge tone="red">REC · {formatElapsed(elapsedSeconds)}</Badge>
        ) : lastDurationSeconds !== null ? (
          <Badge tone="neutral">Duration · {formatElapsed(lastDurationSeconds)}</Badge>
        ) : null}
      </div>

      <Input
        placeholder="Target role (optional)"
        value={role}
        maxLength={200}
        onChange={(e) => setRole(e.target.value)}
      />

      <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 space-y-1">
        <small className="text-[11px] font-semibold text-gray-500">
          Question {index + 1} of {prompts.length}
        </small>
        <p className="font-medium text-sm text-gray-900">{prompts[index]}</p>
      </div>

      <video
        ref={preview}
        autoPlay
        muted
        playsInline
        className={recording ? "w-full max-w-lg rounded-lg border border-gray-200 bg-black" : "hidden"}
      />
      {videoUrl && !recording && (
        <video
          src={videoUrl}
          controls
          playsInline
          className="w-full max-w-lg rounded-lg border border-gray-200 bg-black"
        />
      )}

      <div className="flex flex-wrap items-center gap-2">
        {recording ? (
          <Button onClick={stopRecording}>
            <Square size={14} /> Stop recording
          </Button>
        ) : (
          <Button disabled={busy} onClick={() => void start()}>
            <Video size={14} /> {videoUrl ? "Record again" : "Record answer"}
          </Button>
        )}
        {videoUrl && !recording && (
          <a
            href={videoUrl}
            download={`mock-interview-q${index + 1}.${videoExt}`}
            className="btn btn-secondary inline-flex items-center gap-1.5"
          >
            <Download size={14} /> Download clip
          </a>
        )}
        <Button variant="secondary" disabled={recording || busy} onClick={next}>
          <SkipForward size={14} /> Next question
        </Button>
      </div>

      {lengthFeedback && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={lengthFeedback.tone}>{lengthFeedback.label}</Badge>
            <span className="text-gray-600">
              Recorded length: <strong>{formatElapsed(lastDurationSeconds ?? 0)}</strong>
            </span>
          </div>
          <p className="text-gray-700">{lengthFeedback.detail}</p>
          {paceFeedback ? (
            <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-200/80">
              <Badge tone={paceFeedback.tone}>{paceFeedback.wpm} WPM</Badge>
              <span className="text-gray-700">{paceFeedback.label}</span>
            </div>
          ) : (
            <p className="text-[11px] text-gray-500 pt-1 border-t border-slate-200/80">
              Tip: Paste or type what you said in the reflection box below to calculate your speaking pace (WPM).
            </p>
          )}
        </div>
      )}

      <label className="block text-sm font-medium text-gray-800">
        Written reflection or transcript
        <textarea
          rows={3}
          className="input block w-full mt-1 text-xs"
          placeholder="Summarize or paste your spoken answer to see speaking pace (WPM) and self-review..."
          value={reflection}
          maxLength={2500}
          onChange={(e) => setReflection(e.target.value)}
        />
      </label>

      <Button
        variant="secondary"
        disabled={!reflection.trim() || busy || recording}
        onClick={() => void getFeedback()}
      >
        Get feedback on reflection
      </Button>

      {error && (
        <p role="alert" className="text-sm text-[var(--red)] rounded-lg border border-rose-200 bg-rose-50 px-3 py-2">
          {error}
        </p>
      )}
      {feedback && <p className="whitespace-pre-wrap text-sm">{feedback}</p>}
    </Card>
  )
}

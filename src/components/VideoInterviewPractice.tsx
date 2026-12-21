import { useEffect, useRef, useState } from "react"
import { Button, Card, Input } from "./ui"
import { getToken } from "../lib/authToken"

const prompts = [
  "Introduce yourself and explain your interest in this role.",
  "Describe a difficult project, your contribution and the outcome.",
  "Explain a technical or professional decision you made and its trade-offs.",
  "Tell us about a disagreement and how you resolved it.",
  "Describe a skill you are developing and how you measure progress.",
]

export function VideoInterviewPractice() {
  const [role, setRole] = useState("")
  const [index, setIndex] = useState(0)
  const [recording, setRecording] = useState(false)
  const [videoUrl, setVideoUrl] = useState("")
  const [reflection, setReflection] = useState("")
  const [feedback, setFeedback] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const recorder = useRef<MediaRecorder | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const url = useRef("")
  const preview = useRef<HTMLVideoElement>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      if (recorder.current?.state === "recording") recorder.current.stop()
      stream.current?.getTracks().forEach((track) => track.stop())
      if (url.current) URL.revokeObjectURL(url.current)
    }
  }, [])

  async function start() {
    setError(""); setFeedback("")
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Video recording is unavailable in this browser."); return
    }
    setBusy(true)
    try {
      const media = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
      if (!mounted.current) { media.getTracks().forEach((track) => track.stop()); return }
      stream.current = media
      if (preview.current) preview.current.srcObject = media
      const chunks: BlobPart[] = []
      const current = new MediaRecorder(media)
      recorder.current = current
      current.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
      current.onstop = () => {
        media.getTracks().forEach((track) => track.stop())
        if (!mounted.current) return
        if (preview.current) preview.current.srcObject = null
        if (url.current) URL.revokeObjectURL(url.current)
        const next = URL.createObjectURL(new Blob(chunks, { type: current.mimeType || "video/webm" }))
        url.current = next; setVideoUrl(next); setRecording(false)
      }
      current.onerror = () => { setError("Recording stopped unexpectedly."); setRecording(false) }
      current.start()
      setRecording(true)
    } catch {
      stream.current?.getTracks().forEach((track) => track.stop())
      setError("Unable to access the camera or microphone. Check device permissions and try again.")
    } finally { setBusy(false) }
  }

  async function getFeedback() {
    if (!reflection.trim()) return
    setBusy(true); setError(""); setFeedback("")
    try {
      const token = getToken()
      const res = await fetch("/api/ai/career-assistant", {
        method: "POST", credentials: "include",
        headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({
          role: role.trim().slice(0, 200),
          prompt: `Give constructive interview feedback on this written reflection for the question "${prompts[index]}". Suggest one concrete improvement. Reflection: ${reflection.trim().slice(0, 2500)}`,
        }),
      })
      const data = await res.json() as { text?: string; error?: string }
      if (!res.ok || !data.text) throw new Error(data.error || "Feedback is unavailable.")
      setFeedback(data.text)
    } catch (err) { setError(err instanceof Error ? err.message : "Feedback is unavailable.") }
    finally { setBusy(false) }
  }

  function next() {
    if (url.current) URL.revokeObjectURL(url.current)
    url.current = ""; setVideoUrl(""); setReflection(""); setFeedback(""); setError("")
    setIndex((value) => (value + 1) % prompts.length)
  }

  return <Card className="p-5 space-y-4">
    <h2 className="text-lg font-semibold">Video interview practice</h2>
    <p className="text-sm text-[var(--muted)]">Record and replay a practice answer on this device. Written feedback uses your reflection.</p>
    <Input placeholder="Target role (optional)" value={role} maxLength={200} onChange={(e) => setRole(e.target.value)} />
    <div><small>Question {index + 1} of {prompts.length}</small><p className="font-medium">{prompts[index]}</p></div>
    <video ref={preview} autoPlay muted playsInline className={recording ? "w-full max-w-lg rounded-lg" : "hidden"} />
    {videoUrl && !recording && <video src={videoUrl} controls playsInline className="w-full max-w-lg rounded-lg" />}
    <div className="flex flex-wrap gap-2">
      {recording ? <Button onClick={() => recorder.current?.stop()}>Stop recording</Button> :
        <Button disabled={busy} onClick={() => void start()}>Record answer</Button>}
      <Button variant="secondary" disabled={recording || busy} onClick={next}>Next question</Button>
    </div>
    <label className="block text-sm">Written reflection or transcript
      <textarea className="textarea block w-full" value={reflection} maxLength={2500} onChange={(e) => setReflection(e.target.value)} />
    </label>
    <Button variant="secondary" disabled={!reflection.trim() || busy || recording} onClick={() => void getFeedback()}>Get feedback on reflection</Button>
    {error && <p role="alert" className="text-sm text-[var(--red)]">{error}</p>}
    {feedback && <p className="whitespace-pre-wrap text-sm">{feedback}</p>}
  </Card>
}

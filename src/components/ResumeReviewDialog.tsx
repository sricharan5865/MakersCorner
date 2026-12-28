import { useEffect, useRef, useState } from "react"
import type { ManagedJob, ResumeVersion } from "../context/AppStateContext"
import { getToken } from "../lib/authToken"
import { Modal, Button, Select } from "./ui"

type Review = {
  text: string
  skills: Array<{ skill: string; line: number | null; evidence: string | null }>
  analysis?: string
  provider?: string
}

async function post<T>(
  url: string,
  body: object,
  signal: AbortSignal,
): Promise<T> {
  const token = getToken()
  const response = await fetch(url, {
    method: "POST",
    credentials: "include",
    signal,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok || !data)
    throw new Error(
      data?.error || "The service could not complete this request.",
    )
  return data as T
}

export function ResumeReviewDialog({
  cv,
  jobs,
  onClose,
  onSaved,
}: {
  cv: ResumeVersion
  jobs: ManagedJob[]
  onClose: () => void
  onSaved: (resume: ResumeVersion) => void
}) {
  const [jobId, setJobId] = useState(jobs[0]?.id ?? "")
  const [review, setReview] = useState<Review | null>(null)
  const [draft, setDraft] = useState("")
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [approved, setApproved] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const job = jobs.find((j) => j.id === jobId)
  async function run(mode: "compare" | "coach" | "save") {
    if (request.current || !job) return
    const controller = new AbortController()
    request.current = controller
    setBusy(mode)
    setError("")
    const timer = setTimeout(() => controller.abort(), 90000)
    try {
      const input = { resumeId: cv.id, jobId }
      if (mode === "save") {
        const saved = await post<{ resume: ResumeVersion }>(
          "/api/resumes/reviewed",
          { ...input, text: draft, reviewed: approved },
          controller.signal,
        )
        if (!saved.resume?.id)
          throw new Error(
            "Save could not be confirmed. Refresh your vault before trying again.",
          )
        onSaved({
          ...saved.resume,
          targetDomain: cv.targetDomain,
          summary: "",
          lastUpdated: "Just now",
          downloadsCount: 0,
          atsScore: 0,
          tailoredCompany: job.company,
        })
        return
      }
      const data = await post<Review>(
        "/api/ai/resume-review",
        { ...input, consentToAI: mode === "coach" },
        controller.signal,
      )
      if (!data.text || !Array.isArray(data.skills))
        throw new Error("Could not read this résumé.")
      if (!review) setDraft(data.text)
      setReview(data)
    } catch (e) {
      setError(
        controller.signal.aborted
          ? "The request timed out. Check your vault before retrying."
          : e instanceof Error
            ? e.message
            : "Request failed.",
      )
    } finally {
      clearTimeout(timer)
      request.current = null
      setBusy("")
    }
  }
  return (
    <Modal
      open
      title={"Review CV · " + cv.title}
      onClose={() => {
        if (busy !== "save") onClose()
      }}
      footer={
        <>
          <Button
            variant="secondary"
            disabled={busy === "save"}
            onClick={onClose}
          >
            Close
          </Button>
          {review ? (
            <Button
              disabled={
                !job ||
                !!busy ||
                !approved ||
                draft.trim().length < 30 ||
                draft.length > 25000 ||
                draft.trim() === review.text.trim()
              }
              onClick={() => void run("save")}
            >
              {busy === "save" ? "Saving…" : "Save new DOCX"}
            </Button>
          ) : (
            <Button
              disabled={!!busy || !job}
              onClick={() => void run("compare")}
            >
              {busy ? "Reading…" : "Compare with job"}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-sm text-[var(--ink)]">
        <label className="block font-semibold">
          Target job
          <Select
            className="mt-1 w-full"
            value={jobId}
            disabled={!!busy || !!review}
            onChange={(e) => setJobId(e.target.value)}
          >
            {!jobs.length && <option value="">No open roles available</option>}
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>
                {j.title} · {j.company} · {j.location}
              </option>
            ))}
          </Select>
        </label>
        {!review && (
          <p>
            Compare the skills listed in this job with the text of {cv.fileName}
            . You can then request AI feedback or edit a separate copy yourself.
          </p>
        )}
        {review && (
          <>
            <div className="rounded-lg border border-[var(--border)] p-3">
              <h3 className="font-semibold">Evidence in the original CV</h3>
              {!review.skills.length && (
                <p>
                  This role has no listed skills. Read the job description
                  before editing.
                </p>
              )}
              {review.skills.map((item) => (
                <details key={item.skill} className="mt-1">
                  <summary className="cursor-pointer">
                    {item.skill} ·{" "}
                    {item.line ? "Line " + item.line : "No exact mention"}
                  </summary>
                  <p className="break-words text-[var(--muted)]">
                    {item.evidence ||
                      "Include this only if you have relevant experience."}
                  </p>
                </details>
              ))}
              <details className="mt-2">
                <summary className="cursor-pointer">Job description</summary>
                <p className="whitespace-pre-wrap break-words">
                  {job?.description}
                </p>
              </details>
            </div>
            {review.analysis ? (
              <section>
                <h3 className="font-semibold">
                  Feedback from {review.provider}
                </h3>
                <p className="mt-2 whitespace-pre-wrap break-words">
                  {review.analysis}
                </p>
              </section>
            ) : (
              <>
                <p className="text-xs text-[var(--muted)]">
                  Requesting feedback sends the original CV text and job
                  description to the configured AI provider. Contact details are
                  masked where detected. Check all suggestions before using
                  them.
                </p>
                <Button
                  variant="secondary"
                  disabled={!!busy}
                  onClick={() => void run("coach")}
                >
                  {busy === "coach" ? "Reviewing…" : "Send for AI feedback"}
                </Button>
              </>
            )}
            <label className="block font-semibold">
              Edit the new copy
              <textarea
                rows={11}
                value={draft}
                disabled={busy === "save"}
                maxLength={25000}
                onChange={(e) => {
                  setDraft(e.target.value)
                  setApproved(false)
                }}
                className="mt-1 w-full rounded-md border border-[var(--border-strong)] bg-[var(--surface)] p-3 font-normal"
              />
            </label>
            <p className="text-xs text-[var(--muted)]">
              The copy uses a simple single-column layout. Check the extracted
              text for omissions. Your original file and default CV stay
              unchanged.
            </p>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={approved}
                onChange={(e) => setApproved(e.target.checked)}
              />
              I reviewed the changes and confirm they are accurate.
            </label>
          </>
        )}
        {error && (
          <p role="alert" className="text-[var(--red)]">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}

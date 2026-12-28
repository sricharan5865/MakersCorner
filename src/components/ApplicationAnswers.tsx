import { useEffect, useState } from "react"
import { getToken } from "../lib/authToken"

export function ApplicationAnswers({ applicationId }: { applicationId: string }) {
  const [answers, setAnswers] = useState<Record<string, unknown> | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    const controller = new AbortController()
    setAnswers(null); setError("")
    const token = getToken()
    void fetch(`/api/applications?applicationId=${encodeURIComponent(applicationId)}`, {
      credentials: "include", signal: controller.signal,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }).then(async (res) => {
      const data = (await res.json().catch(() => ({}))) as {
        applications?: Array<{ formAnswersJson?: Record<string, unknown> }>
        error?: string
      }
      if (!res.ok) throw new Error(data?.error || "Unable to load application answers.")
      if (!controller.signal.aborted) setAnswers(data.applications?.[0]?.formAnswersJson || {})
    }).catch((err: unknown) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Unable to load application answers.")
    })
    return () => controller.abort()
  }, [applicationId])
  const screening: Array<{ question: string; answer: string }> = Array.isArray(answers?.screeningAnswers)
    ? answers.screeningAnswers.filter((item): item is { question: string; answer: string } =>
      Boolean(item && typeof item === "object" && typeof item.question === "string" && typeof item.answer === "string"))
    : []
  const other = Object.entries(answers || {}).filter(([key]) => key !== "screeningAnswers")
  return <section className="space-y-2 rounded-xl border border-[var(--border-strong)] p-4">
    <h3 className="font-semibold">Application answers</h3>
    {error ? <p role="alert">{error}</p> : !answers ? <p>Loading answers…</p> :
      !screening.length && !other.length ? <p className="text-sm text-[var(--muted)]">No additional answers recorded.</p> : <>
        {screening.map((item) => <div key={`${item.question}::${item.answer}`} className="text-sm">
          <strong>{item.question}</strong><p className="whitespace-pre-wrap">{item.answer}</p>
        </div>)}
        {other.map(([key, value]) => <div key={key} className="text-sm">
          <strong>{key.replace(/_/g, " ")}</strong><p>{value == null ? "—" : typeof value === "object" ? JSON.stringify(value) : String(value)}</p>
        </div>)}
      </>}
  </section>
}

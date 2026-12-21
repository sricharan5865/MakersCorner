import { useState } from "react"

export function useScreeningAnswers(jobId: string | undefined, questions: string[] | undefined) {
  const [state, setState] = useState<{ jobId?: string; values: Record<number, string> }>({ values: {} })
  const labels = (questions || []).map((question) => question.trim()).filter(Boolean)
  const values = state.jobId === jobId ? state.values : {}
  const answers = labels.map((_, index) => (values[index] || "").trim())
  return {
    labels, answers, values, complete: answers.every(Boolean),
    setAnswer: (index: number, value: string) => setState((prev) => ({
      jobId, values: { ...(prev.jobId === jobId ? prev.values : {}), [index]: value },
    })),
  }
}

export function ScreeningQuestions({ screening }: { screening: ReturnType<typeof useScreeningAnswers> }) {
  if (!screening.labels.length) return null
  return <section className="space-y-3">
    <h3 className="font-semibold">Role-specific questions</h3>
    {screening.labels.map((question, index) => <label className="block text-sm" key={`${index}-${question}`}>
      {question}
      <textarea className="textarea block w-full" value={screening.values[index] || ""} maxLength={4000} required
        onChange={(event) => screening.setAnswer(index, event.target.value)} />
    </label>)}
  </section>
}

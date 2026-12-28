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
    replaceAnswers: (next: Record<number, string>) => setState({ jobId, values: { ...next } }),
  }
}

export function ScreeningQuestions({
  screening,
  changedLabels,
  idPrefix = "apply-screening",
}: {
  screening: ReturnType<typeof useScreeningAnswers>
  changedLabels?: Record<number, string>
  idPrefix?: string
}) {
  if (!screening.labels.length) return null
  return (
    <section className="space-y-3">
      <h3 className="font-semibold text-sm text-slate-900">Role-specific questions</h3>
      {screening.labels.map((question, index) => {
        const previousWording = changedLabels?.[index]
        const currentVal = screening.values[index] || ""
        const highlight = Boolean(previousWording && !currentVal.trim())
        return (
          <label
            className={`block text-sm space-y-1.5 rounded-xl p-2.5 transition ${
              highlight
                ? "border border-amber-300 bg-amber-50/70"
                : "border border-transparent"
            }`}
            key={`${index}-${question}`}
          >
            <span className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-700">
              <span>
                {question} <span className="text-red-500">*</span>
              </span>
              {previousWording && (
                <span className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                  Question updated
                </span>
              )}
            </span>
            {previousWording && (
              <span className="block text-[11px] text-amber-900">
                Wording changed since your draft was saved (was: &ldquo;{previousWording}&rdquo;). Please enter a fresh answer.
              </span>
            )}
            <textarea
              id={`${idPrefix}-${index}`}
              className={`textarea block w-full min-h-[84px] ${
                highlight ? "border-amber-400 bg-white focus:border-amber-500" : ""
              }`}
              value={currentVal}
              maxLength={4000}
              required
              onChange={(event) => screening.setAnswer(index, event.target.value)}
            />
          </label>
        )
      })}
    </section>
  )
}

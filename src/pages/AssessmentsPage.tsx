import { useEffect, useState } from "react"
import { ClipboardCheck, ExternalLink, Plus, Send, Trash2, UserPlus } from "lucide-react"
import { Badge, Button, Card, EmptyState, Input } from "../components/ui"
import { useAuth } from "../context/AuthContext"
import { apiClient } from "../lib/apiClient"

type McqQuestion = {
  prompt: string
  options?: string[]
  correctIndex?: number
}

type AssessmentSubmission = {
  id: string
  status: string
  score: number | null
  sharedResult?: boolean
  reviewerNote?: string | null
  submissionUrl?: string | null
  dueAt?: string | null
  submittedAt: string | null
  assessment: {
    id: string
    title: string
    type: string
    durationMins: number
    passingScore: number
    instructions: string
    questionsJson?: McqQuestion[]
    organization?: { name: string }
  }
  application?: { id?: string; stage?: string; job?: { title: string } }
  candidate?: { user?: { fullName: string; email: string } }
}

type AssessmentItem = {
  id: string
  title: string
  type: string
  durationMins: number
  passingScore: number
  instructions: string
  questionsJson?: McqQuestion[]
  submissions: AssessmentSubmission[]
}

type AssignableApplication = {
  id: string
  stage: string
  job?: { title: string }
  candidate?: { user?: { fullName: string; email: string } }
}

const emptyQuestion = (): { prompt: string; options: [string, string, string, string]; correctIndex: number } => ({
  prompt: "",
  options: ["", "", "", ""],
  correctIndex: 0,
})

export function AssessmentsPage({ portal }: { portal: "candidate" | "employer" }) {
  const { user } = useAuth()
  const [loading, setLoading] = useState(true)
  const [assessments, setAssessments] = useState<AssessmentItem[]>([])
  const [submissions, setSubmissions] = useState<AssessmentSubmission[]>([])
  const [applications, setApplications] = useState<AssignableApplication[]>([])
  const [toast, setToast] = useState("")

  // Employer creation form (F10)
  const [title, setTitle] = useState("")
  const [type, setType] = useState("MCQ")
  const [durationMins, setDurationMins] = useState(30)
  const [passingScore, setPassingScore] = useState(60)
  const [instructions, setInstructions] = useState("")
  const [questions, setQuestions] = useState([emptyQuestion()])

  // Employer assign & review controls (F11)
  const [assignAppId, setAssignAppId] = useState<Record<string, string>>({})
  const [assignDueAt, setAssignDueAt] = useState<Record<string, string>>({})
  const [gradeDrafts, setGradeDrafts] = useState<
    Record<string, { score: string; sharedResult: boolean; reviewerNote: string }>
  >({})

  // Candidate submission state (F09)
  const [submitUrls, setSubmitUrls] = useState<Record<string, string>>({})
  const [mcqAnswers, setMcqAnswers] = useState<Record<string, Record<number, number>>>({})

  const loadData = async () => {
    setLoading(true)
    try {
      if (portal === "candidate") {
        const res = await apiClient<{ submissions?: AssessmentSubmission[] }>("/api/assessments/me")
        setSubmissions(Array.isArray(res.data?.submissions) ? res.data.submissions : [])
      } else {
        const [assRes, appRes] = await Promise.all([
          apiClient<{ assessments?: AssessmentItem[] }>("/api/assessments"),
          apiClient<{ applications?: AssignableApplication[] }>("/api/applications?page=1&limit=100"),
        ])
        setAssessments(Array.isArray(assRes.data?.assessments) ? assRes.data.assessments : [])
        setApplications(Array.isArray(appRes.data?.applications) ? appRes.data.applications : [])
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!user) {
      setLoading(false)
      return
    }
    void loadData()
  }, [portal, user?.id])

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!title.trim()) return

    let cleanedQuestions: McqQuestion[] = []
    if (type === "MCQ") {
      cleanedQuestions = questions
        .map((q) => ({
          prompt: q.prompt.trim(),
          options: q.options.map((o) => o.trim()).filter(Boolean),
          correctIndex: q.correctIndex,
        }))
        .filter((q) => q.prompt.length > 0 && (q.options?.length ?? 0) >= 2)
      if (cleanedQuestions.length === 0) {
        setToast("Add at least one MCQ question with a prompt and at least 2 options.")
        return
      }
      for (const q of cleanedQuestions) {
        if ((q.correctIndex ?? 0) >= (q.options?.length ?? 0)) {
          setToast("Select a valid correct option for every MCQ question.")
          return
        }
      }
    }

    const res = await apiClient("/api/assessments", {
      method: "POST",
      body: {
        title: title.trim(),
        type,
        durationMins,
        passingScore,
        instructions,
        questions: cleanedQuestions,
      },
    })
    if (!res.ok) {
      setToast(res.error || "Failed to create assessment.")
      return
    }
    setTitle("")
    setInstructions("")
    setQuestions([emptyQuestion()])
    setToast("Assessment created.")
    void loadData()
  }

  const handleAssign = async (assessmentId: string) => {
    const applicationId = assignAppId[assessmentId]
    if (!applicationId) {
      setToast("Select an application to assign this assessment.")
      return
    }
    const dueRaw = assignDueAt[assessmentId]
    const res = await apiClient(`/api/assessments/${encodeURIComponent(assessmentId)}/assign`, {
      method: "POST",
      body: {
        applicationId,
        ...(dueRaw ? { dueAt: new Date(dueRaw).toISOString() } : {}),
      },
    })
    if (!res.ok) {
      setToast(res.error || "Failed to assign assessment.")
      return
    }
    setAssignAppId((p) => ({ ...p, [assessmentId]: "" }))
    setAssignDueAt((p) => ({ ...p, [assessmentId]: "" }))
    setToast("Assessment assigned to applicant.")
    void loadData()
  }

  const handleReview = async (sub: AssessmentSubmission) => {
    const draft = gradeDrafts[sub.id] ?? {
      score: sub.score !== null ? String(sub.score) : "",
      sharedResult: Boolean(sub.sharedResult),
      reviewerNote: sub.reviewerNote ?? "",
    }
    const numericScore = Number(draft.score)
    if (!Number.isFinite(numericScore) || numericScore < 0 || numericScore > 100) {
      setToast("Enter a valid score between 0 and 100.")
      return
    }
    const res = await apiClient(`/api/assessments/submissions/${encodeURIComponent(sub.id)}/review`, {
      method: "PATCH",
      body: {
        score: Math.round(numericScore),
        sharedResult: draft.sharedResult,
        reviewerNote: draft.reviewerNote,
      },
    })
    if (!res.ok) {
      setToast(res.error || "Failed to save grade.")
      return
    }
    setToast("Submission grade saved.")
    void loadData()
  }

  const handleSubmit = async (sub: AssessmentSubmission) => {
    const qs = Array.isArray(sub.assessment.questionsJson) ? sub.assessment.questionsJson : []
    const answersMap = mcqAnswers[sub.id] || {}
    const orderedAnswers: number[] = []
    if (qs.length > 0) {
      for (let i = 0; i < qs.length; i += 1) {
        if (typeof answersMap[i] !== "number") {
          setToast(`Please answer question ${i + 1} before submitting.`)
          return
        }
        orderedAnswers.push(answersMap[i])
      }
    }
    const res = await apiClient(`/api/assessments/submissions/${encodeURIComponent(sub.id)}/submit`, {
      method: "POST",
      body: {
        answers: orderedAnswers,
        submissionUrl: submitUrls[sub.id]?.trim() || undefined,
      },
    })
    setToast(res.ok ? "Assessment submitted successfully." : res.error || "Submission failed.")
    if (res.ok) void loadData()
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto px-4 py-2">
      <div className="flex items-center justify-between gap-4 border-b border-[var(--border)] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink)]">
            {portal === "candidate" ? "My Assessments" : "Assessments & Tests"}
          </h1>
          <p className="text-xs text-[var(--muted)] mt-1">
            {portal === "candidate"
              ? "Complete assigned skill tests and track submission status."
              : "Create role-specific assessments, assign to applicants, and review scores."}
          </p>
        </div>
      </div>

      {toast && (
        <div className="rounded-xl bg-[var(--primary-soft)] border border-[var(--border)] px-4 py-2.5 text-xs font-medium text-[var(--ink)] flex justify-between items-center">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast("")} className="font-bold cursor-pointer">×</button>
        </div>
      )}

      {portal === "employer" && (
        <Card className="p-5 space-y-4">
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
              <label className="text-xs font-medium text-[var(--muted)] md:col-span-2">
                Assessment Title
                <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Frontend React Screening" required />
              </label>
              <label className="text-xs font-medium text-[var(--muted)]">
                Type
                <select value={type} onChange={(e) => setType(e.target.value)} className="input w-full mt-1">
                  <option value="MCQ">MCQ Quiz</option>
                  <option value="CODING">Coding Test</option>
                  <option value="CASE_STUDY">Case Study</option>
                  <option value="ASSIGNMENT">Take-home Assignment</option>
                </select>
              </label>
              <label className="text-xs font-medium text-[var(--muted)]">
                Duration (mins)
                <Input type="number" min={5} max={480} value={durationMins} onChange={(e) => setDurationMins(Number(e.target.value) || 30)} />
              </label>
              <label className="text-xs font-medium text-[var(--muted)]">
                Passing (%)
                <Input type="number" min={0} max={100} value={passingScore} onChange={(e) => setPassingScore(Number(e.target.value) || 60)} />
              </label>
            </div>

            <label className="block text-xs font-medium text-[var(--muted)]">
              Instructions
              <Input value={instructions} onChange={(e) => setInstructions(e.target.value)} placeholder="Share rubric or submission guidelines..." />
            </label>

            {type === "MCQ" && (
              <div className="space-y-3 rounded-lg border border-[var(--border)] p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-[var(--ink)]">
                    MCQ Questions ({questions.length})
                  </p>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => setQuestions((prev) => [...prev, emptyQuestion()])}
                  >
                    <Plus size={14} /> Add question
                  </Button>
                </div>
                {questions.map((q, qIdx) => (
                  <div key={qIdx} className="space-y-2 rounded-lg border border-[var(--border)] p-3">
                    <div className="flex items-center gap-2">
                      <Input
                        placeholder={`Question ${qIdx + 1} prompt`}
                        value={q.prompt}
                        onChange={(e) =>
                          setQuestions((prev) =>
                            prev.map((item, i) => (i === qIdx ? { ...item, prompt: e.target.value } : item)),
                          )
                        }
                      />
                      {questions.length > 1 && (
                        <Button
                          type="button"
                          variant="ghost"
                          onClick={() => setQuestions((prev) => prev.filter((_, i) => i !== qIdx))}
                          aria-label={`Remove question ${qIdx + 1}`}
                        >
                          <Trash2 size={14} />
                        </Button>
                      )}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {q.options.map((opt, oIdx) => (
                        <Input
                          key={oIdx}
                          placeholder={`Option ${oIdx + 1}`}
                          value={opt}
                          onChange={(e) =>
                            setQuestions((prev) =>
                              prev.map((item, i) => {
                                if (i !== qIdx) return item
                                const nextOpts = [...item.options] as [string, string, string, string]
                                nextOpts[oIdx] = e.target.value
                                return { ...item, options: nextOpts }
                              }),
                            )
                          }
                        />
                      ))}
                    </div>
                    <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)]">
                      Correct option:
                      <select
                        className="input h-8 py-0 text-xs w-32"
                        value={q.correctIndex}
                        onChange={(e) =>
                          setQuestions((prev) =>
                            prev.map((item, i) =>
                              i === qIdx ? { ...item, correctIndex: Number(e.target.value) } : item,
                            ),
                          )
                        }
                      >
                        <option value={0}>Option 1</option>
                        <option value={1}>Option 2</option>
                        <option value={2}>Option 3</option>
                        <option value={3}>Option 4</option>
                      </select>
                    </label>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end">
              <Button type="submit">
                <Plus size={14} /> Create assessment
              </Button>
            </div>
          </form>
        </Card>
      )}

      {loading ? (
        <Card className="p-8 text-center text-sm text-[var(--muted)]">Loading assessments...</Card>
      ) : portal === "candidate" ? (
        submissions.length === 0 ? (
          <EmptyState
            icon={<ClipboardCheck size={28} />}
            title="No assessments assigned yet"
            description="When an employer assigns a test or case study, it will appear here."
          />
        ) : (
          <div className="grid gap-4">
            {submissions.map((s) => {
              const qs = Array.isArray(s.assessment.questionsJson) ? s.assessment.questionsJson : []
              const overdue =
                s.status === "ASSIGNED" && s.dueAt && new Date(s.dueAt).getTime() < Date.now()
              return (
                <Card key={s.id} className="p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-base font-semibold text-[var(--ink)]">{s.assessment.title}</h3>
                      <p className="text-xs text-[var(--muted)]">
                        {s.assessment.organization?.name || "Employer"} · {s.application?.job?.title || ""} · {s.assessment.durationMins} mins
                        {s.dueAt ? ` · Due ${new Date(s.dueAt).toLocaleDateString()}` : ""}
                      </p>
                    </div>
                    <Badge tone={s.status === "GRADED" ? "green" : s.status === "SUBMITTED" ? "blue" : overdue ? "red" : "amber"}>
                      {overdue ? "OVERDUE" : s.status}
                    </Badge>
                  </div>
                  {s.assessment.instructions && <p className="text-xs text-[var(--muted)]">{s.assessment.instructions}</p>}

                  {s.status === "ASSIGNED" && !overdue && (
                    <div className="space-y-4">
                      {qs.length > 0 && (
                        <div className="space-y-3">
                          {qs.map((q, qIdx) => (
                            <div key={qIdx} className="rounded-lg border border-[var(--border)] p-3 space-y-2">
                              <p className="text-sm font-medium text-[var(--ink)]">
                                {qIdx + 1}. {q.prompt}
                              </p>
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                {(q.options || []).map((opt, oIdx) => (
                                  <label
                                    key={oIdx}
                                    className="flex items-center gap-2 rounded-md border border-[var(--border)] px-3 py-2 text-xs text-[var(--ink)] cursor-pointer"
                                  >
                                    <input
                                      type="radio"
                                      name={`sub-${s.id}-q-${qIdx}`}
                                      checked={mcqAnswers[s.id]?.[qIdx] === oIdx}
                                      onChange={() =>
                                        setMcqAnswers((prev) => ({
                                          ...prev,
                                          [s.id]: { ...(prev[s.id] || {}), [qIdx]: oIdx },
                                        }))
                                      }
                                    />
                                    <span>{opt}</span>
                                  </label>
                                ))}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex flex-col sm:flex-row gap-2">
                        {qs.length === 0 && (
                          <Input
                            placeholder="Submission URL (GitHub, Drive, Figma, etc.)"
                            value={submitUrls[s.id] || ""}
                            onChange={(e) => setSubmitUrls((prev) => ({ ...prev, [s.id]: e.target.value }))}
                          />
                        )}
                        <Button onClick={() => void handleSubmit(s)}>
                          <Send size={13} /> Submit
                        </Button>
                      </div>
                    </div>
                  )}

                  {s.score !== null && <p className="text-xs font-semibold text-emerald-700">Score: {s.score}%</p>}
                  {s.reviewerNote && <p className="text-xs text-[var(--muted)]">Feedback: {s.reviewerNote}</p>}
                </Card>
              )
            })}
          </div>
        )
      ) : assessments.length === 0 ? (
        <EmptyState
          icon={<ClipboardCheck size={28} />}
          title="No assessments created"
          description="Create your first screening test or case study above."
        />
      ) : (
        <div className="grid gap-4">
          {assessments.map((a) => (
            <Card key={a.id} className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-[var(--ink)]">{a.title}</h3>
                  <p className="text-xs text-[var(--muted)]">
                    {a.type} · {a.durationMins} mins · Passing {a.passingScore}%
                    {Array.isArray(a.questionsJson) && a.questionsJson.length > 0
                      ? ` · ${a.questionsJson.length} questions`
                      : ""}
                  </p>
                </div>
                <Badge tone="blue">{a.submissions.length} assigned</Badge>
              </div>
              {a.instructions && <p className="text-xs text-[var(--muted)]">{a.instructions}</p>}

              {/* Assign to applicant (F11) */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end border-t border-[var(--border)] pt-3">
                <label className="text-xs font-medium text-[var(--muted)] md:col-span-2">
                  Assign to application
                  <select
                    className="input w-full mt-1"
                    value={assignAppId[a.id] || ""}
                    onChange={(e) => setAssignAppId((p) => ({ ...p, [a.id]: e.target.value }))}
                  >
                    <option value="">Select applicant...</option>
                    {applications.map((app) => (
                      <option key={app.id} value={app.id}>
                        {app.candidate?.user?.fullName || "Candidate"} — {app.job?.title || "Role"} ({app.stage})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-xs font-medium text-[var(--muted)]">
                  Due date (optional)
                  <Input
                    type="date"
                    value={assignDueAt[a.id] || ""}
                    onChange={(e) => setAssignDueAt((p) => ({ ...p, [a.id]: e.target.value }))}
                  />
                </label>
                <Button onClick={() => void handleAssign(a.id)}>
                  <UserPlus size={14} /> Assign
                </Button>
              </div>

              {/* Submissions review table (F11) */}
              {a.submissions.length > 0 && (
                <div className="divide-y divide-[var(--border)] border-t border-[var(--border)] pt-2">
                  {a.submissions.map((sub) => {
                    const draft = gradeDrafts[sub.id] ?? {
                      score: sub.score !== null ? String(sub.score) : "",
                      sharedResult: Boolean(sub.sharedResult),
                      reviewerNote: sub.reviewerNote ?? "",
                    }
                    const canGrade = sub.status === "SUBMITTED" || sub.status === "GRADED"
                    const safeUrl =
                      sub.submissionUrl && /^https?:\/\//i.test(sub.submissionUrl)
                        ? sub.submissionUrl
                        : null
                    return (
                      <div key={sub.id} className="py-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-[var(--ink)]">
                              {sub.candidate?.user?.fullName || "Candidate"}
                            </p>
                            <p className="text-xs text-[var(--muted)]">
                              {sub.application?.job?.title || ""}
                              {sub.dueAt ? ` · Due ${new Date(sub.dueAt).toLocaleDateString()}` : ""}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            {safeUrl && (
                              <a
                                href={safeUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--primary)]"
                              >
                                Open work <ExternalLink size={12} />
                              </a>
                            )}
                            <Badge tone={sub.status === "GRADED" ? "green" : sub.status === "SUBMITTED" ? "blue" : "amber"}>
                              {sub.status}
                            </Badge>
                          </div>
                        </div>
                        {canGrade && (
                          <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-center">
                            <Input
                              type="number"
                              min={0}
                              max={100}
                              placeholder="Score %"
                              value={draft.score}
                              onChange={(e) =>
                                setGradeDrafts((p) => ({
                                  ...p,
                                  [sub.id]: { ...draft, score: e.target.value },
                                }))
                              }
                            />
                            <Input
                              className="md:col-span-2"
                              placeholder="Reviewer feedback (optional)"
                              value={draft.reviewerNote}
                              onChange={(e) =>
                                setGradeDrafts((p) => ({
                                  ...p,
                                  [sub.id]: { ...draft, reviewerNote: e.target.value },
                                }))
                              }
                            />
                            <label className="inline-flex items-center gap-1.5 text-xs text-[var(--muted)]">
                              <input
                                type="checkbox"
                                checked={draft.sharedResult}
                                onChange={(e) =>
                                  setGradeDrafts((p) => ({
                                    ...p,
                                    [sub.id]: { ...draft, sharedResult: e.target.checked },
                                  }))
                                }
                              />
                              Share score
                            </label>
                            <Button variant="secondary" onClick={() => void handleReview(sub)}>
                              Save grade
                            </Button>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  )
}

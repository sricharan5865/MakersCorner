import { useEffect, useState } from "react"
import { CheckCircle2, Star } from "lucide-react"
import { useAuth } from "../../context/AuthContext"
import {
  useInterviewCalendar,
  type InterviewEvent,
  type InterviewFeedback,
} from "../../context/InterviewCalendarContext"
import { Badge, Button, Input, Modal, Select } from "../ui"

interface PlannedTopic {
  id: string
  label: string
  covered: boolean
}

interface FeedbackCorrection {
  id: string
  feedbackId: string
  field: "recommendation" | "technical" | "problemSolving" | "communication" | "cultureFit" | "summary"
  originalValue: string
  amendedValue: string
  reason: string
  amendedBy: string
  amendedAt: string
}

interface CalibrationScore {
  id: string
  practiceId: string
  reviewerName: string
  score: number
  recordedAt: string
}

const TOPICS_STORAGE_KEY = "mc_interview_topics_v1"
const CORRECTIONS_STORAGE_KEY = "mc_feedback_corrections_v1"
const CALIBRATION_STORAGE_KEY = "mc_calibration_scores_v1"
const FOLLOWUPS_STORAGE_KEY = "mc_interview_followups_v1"

interface FollowUpQuestion {
  id: string
  topic: string
  evidenceRequest: string
  createdAt: string
}

const DEFAULT_PLANNED_TOPICS = [
  "System Design",
  "Problem Solving",
  "Past Project Deep Dive",
  "Collaboration & Ownership",
]

const PRACTICE_ANSWERS = [
  { id: "practice-a", label: "Practice A — API Rate Limiter (Anonymized)" },
  { id: "practice-b", label: "Practice B — Incident Postmortem (Anonymized)" },
]

function loadStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function saveStorage<T>(key: string, value: T) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage errors
  }
}

interface InterviewFeedbackModalProps {
  open: boolean
  onClose: () => void
  interview: InterviewEvent | null
  portal: "employer" | "candidate" | "admin"
}

export function InterviewFeedbackModal({
  open,
  onClose,
  interview,
  portal,
}: InterviewFeedbackModalProps) {
  const { user } = useAuth()
  const { feedbacks, submitFeedback } = useInterviewCalendar()
  const [technical, setTechnical] = useState(5)
  const [problemSolving, setProblemSolving] = useState(4)
  const [communication, setCommunication] = useState(5)
  const [cultureFit, setCultureFit] = useState(5)
  // No verdict is chosen for the reviewer (#96).
  const [recommendation, setRecommendation] =
    useState<InterviewFeedback["recommendation"]>("Pending")
  const [abstainReason, setAbstainReason] = useState("")
  const [strengths, setStrengths] = useState("")
  const [concerns, setConcerns] = useState("")
  const [summary, setSummary] = useState("")
  const [sharedWithCandidate, setSharedWithCandidate] = useState(false)
  const [submittedNotice, setSubmittedNotice] = useState(false)
  const [submitError, setSubmitError] = useState("")

  // MC-073: Planned topics & coverage checklist (local-only).
  const [topicsMap, setTopicsMap] = useState<Record<string, PlannedTopic[]>>(() =>
    loadStorage<Record<string, PlannedTopic[]>>(TOPICS_STORAGE_KEY, {}),
  )
  const [newTopicLabel, setNewTopicLabel] = useState("")

  // MC-075: Append-only scorecard corrections (local-only).
  const [corrections, setCorrections] = useState<FeedbackCorrection[]>(() =>
    loadStorage<FeedbackCorrection[]>(CORRECTIONS_STORAGE_KEY, []),
  )
  const [correctingId, setCorrectingId] = useState<string | null>(null)
  const [correctionField, setCorrectionField] = useState<FeedbackCorrection["field"]>("recommendation")
  const [correctionValue, setCorrectionValue] = useState("")
  const [correctionReason, setCorrectionReason] = useState("")

  // MC-076: Anonymized practice answer calibration scores (local-only).
  const [showCalibration, setShowCalibration] = useState(false)
  const [calibrationScores, setCalibrationScores] = useState<CalibrationScore[]>(() =>
    loadStorage<CalibrationScore[]>(CALIBRATION_STORAGE_KEY, []),
  )
  const [calibPracticeId, setCalibPracticeId] = useState(PRACTICE_ANSWERS[0].id)
  const [calibScore, setCalibScore] = useState(3)

  // MC-077: Blind follow-up questions (topic + evidence request without revealing ratings).
  const [followUpsMap, setFollowUpsMap] = useState<Record<string, FollowUpQuestion[]>>(() =>
    loadStorage<Record<string, FollowUpQuestion[]>>(FOLLOWUPS_STORAGE_KEY, {}),
  )
  const [followUpTopicDraft, setFollowUpTopicDraft] = useState("")
  const [followUpEvidenceDraft, setFollowUpEvidenceDraft] = useState("")

  // MC-080: Candidate-facing recap export using only explicitly shared fields.
  const [recapIncludeRound, setRecapIncludeRound] = useState(true)
  const [recapIncludeStrengths, setRecapIncludeStrengths] = useState(true)
  const [recapIncludeSummary, setRecapIncludeSummary] = useState(true)
  const [recapNotice, setRecapNotice] = useState("")

  useEffect(() => {
    setTechnical(5)
    setProblemSolving(4)
    setCommunication(5)
    setCultureFit(5)
    setRecommendation("Pending")
    setAbstainReason("")
    setStrengths("")
    setConcerns("")
    setSummary("")
    setSharedWithCandidate(false)
    setSubmittedNotice(false)
    setSubmitError("")
  }, [open, interview?.id])

  if (!interview) return null

  const existingFeedbacks = feedbacks.filter((f) => {
    if (f.interviewId !== interview.id) return false
    if (portal === "candidate") {
      return f.sharedWithCandidate || f.reviewerRole === "Candidate"
    }
    return true
  })

  // MC-072: Flag verbatim copied evidence across the 3 text fields.
  const norm = (v: string) => v.trim().toLowerCase().replace(/\s+/g, " ")
  const nStrengths = norm(strengths)
  const nConcerns = norm(concerns)
  const nSummary = norm(summary)
  const allThreeCopied =
    Boolean(nStrengths) && nStrengths === nConcerns && nConcerns === nSummary
  const anyPairCopied =
    !allThreeCopied &&
    ((Boolean(nStrengths) && nStrengths === nConcerns) ||
      (Boolean(nStrengths) && nStrengths === nSummary) ||
      (Boolean(nConcerns) && nConcerns === nSummary))

  // MC-073: Topic coverage per interview.
  const topicsForInterview: PlannedTopic[] =
    topicsMap[interview.id] ??
    DEFAULT_PLANNED_TOPICS.map((label, idx) => ({
      id: `def-${idx}`,
      label,
      covered: false,
    }))
  const unaskedTopics = topicsForInterview.filter((t) => !t.covered)

  const updateTopicsForInterview = (next: PlannedTopic[]) => {
    setTopicsMap((prev) => {
      const updated = { ...prev, [interview.id]: next }
      saveStorage(TOPICS_STORAGE_KEY, updated)
      return updated
    })
  }

  const toggleTopicCovered = (topicId: string) => {
    updateTopicsForInterview(
      topicsForInterview.map((t) => (t.id === topicId ? { ...t, covered: !t.covered } : t)),
    )
  }

  const addPlannedTopic = () => {
    const label = newTopicLabel.trim()
    if (!label) return
    updateTopicsForInterview([
      ...topicsForInterview,
      { id: `topic-${Date.now()}`, label, covered: false },
    ])
    setNewTopicLabel("")
  }

  // MC-075: Append-only correction entry.
  const getOriginalFeedbackValue = (fb: InterviewFeedback, field: FeedbackCorrection["field"]): string => {
    if (field === "recommendation") return fb.recommendation
    if (field === "summary") return fb.summary
    return String(fb.ratings[field])
  }

  const submitCorrection = (fb: InterviewFeedback) => {
    if (!correctionValue.trim() || !correctionReason.trim()) return
    const entry: FeedbackCorrection = {
      id: `corr-${Date.now()}`,
      feedbackId: fb.id,
      field: correctionField,
      originalValue: getOriginalFeedbackValue(fb, correctionField),
      amendedValue: correctionValue.trim(),
      reason: correctionReason.trim(),
      amendedBy: user?.fullName?.trim() || (portal === "admin" ? "Platform Admin" : "Recruiter"),
      amendedAt: new Date().toLocaleString(),
    }
    setCorrections((prev) => {
      const updated = [entry, ...prev]
      saveStorage(CORRECTIONS_STORAGE_KEY, updated)
      return updated
    })
    setCorrectingId(null)
    setCorrectionValue("")
    setCorrectionReason("")
  }

  // MC-076: Record anonymized practice calibration score.
  const recordCalibrationScore = () => {
    const entry: CalibrationScore = {
      id: `cal-${Date.now()}`,
      practiceId: calibPracticeId,
      reviewerName: user?.fullName?.trim() || (portal === "admin" ? "Platform Admin" : "Interviewer"),
      score: calibScore,
      recordedAt: new Date().toLocaleString(),
    }
    setCalibrationScores((prev) => {
      const updated = [entry, ...prev]
      saveStorage(CALIBRATION_STORAGE_KEY, updated)
      return updated
    })
  }

  // MC-077: Blind follow-up questions (never display previous reviewer's rating here).
  const interviewFollowUps = followUpsMap[interview.id] ?? []
  const addFollowUpQuestion = () => {
    const topic = followUpTopicDraft.trim()
    const evidenceRequest = followUpEvidenceDraft.trim()
    if (!topic || !evidenceRequest) return
    const nextItem: FollowUpQuestion = {
      id: `fu-${Date.now()}`,
      topic,
      evidenceRequest,
      createdAt: new Date().toLocaleString(),
    }
    setFollowUpsMap((prev) => {
      const updated = { ...prev, [interview.id]: [...(prev[interview.id] ?? []), nextItem] }
      saveStorage(FOLLOWUPS_STORAGE_KEY, updated)
      return updated
    })
    setFollowUpTopicDraft("")
    setFollowUpEvidenceDraft("")
  }

  // MC-079: Summarize panel disagreement by requirement/skill before debrief.
  const panelFeedbacks = existingFeedbacks.filter((f) => f.reviewerRole !== "Candidate")
  const disagreementBySkill = (
    [
      { key: "technical", label: "Technical / Craft" },
      { key: "problemSolving", label: "Problem Solving" },
      { key: "communication", label: "Communication" },
      { key: "cultureFit", label: "Culture Fit" },
    ] as const
  ).map((dim) => {
    const vals = panelFeedbacks.map((f) => f.ratings[dim.key])
    const stats = calcStats(vals)
    return {
      key: dim.key,
      label: dim.label,
      stats,
      hasDisagreement: stats !== null && stats.spread >= 2,
    }
  })
  const hasAnySkillDisagreement = disagreementBySkill.some((d) => d.hasDisagreement)

  // MC-080: Export candidate-facing interview recap using only explicitly shared fields.
  const sharedFeedbacks = existingFeedbacks.filter((f) => f.sharedWithCandidate && f.reviewerRole !== "Candidate")
  const buildCandidateRecapText = () => {
    const lines: string[] = [`Interview Recap — ${interview.candidateName}`]
    if (recapIncludeRound) {
      lines.push(`Role: ${interview.role} (${interview.company})`)
      lines.push(`Round: ${interview.roundType} · ${interview.timeLabel}`)
    }
    lines.push("")
    if (sharedFeedbacks.length === 0) {
      lines.push("No feedback entries have been marked as shared with the candidate yet.")
    } else {
      sharedFeedbacks.forEach((fb, idx) => {
        lines.push(`Shared Feedback #${idx + 1}:`)
        if (recapIncludeStrengths && fb.strengths && fb.strengths !== "—") {
          lines.push(`  Strengths: ${fb.strengths}`)
        }
        if (recapIncludeSummary && fb.summary && fb.summary !== "—") {
          lines.push(`  Summary: ${fb.summary}`)
        }
        lines.push("")
      })
    }
    return lines.join("\n").trim()
  }

  const exportCandidateRecap = () => {
    const text = buildCandidateRecapText()
    const blob = new Blob([text], { type: "text/plain;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `interview-recap-${interview.id}.txt`
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setRecapNotice("Exported candidate-facing recap (internal comments & calibration scores excluded).")
  }

  const calcStats = (nums: number[]) => {
    if (nums.length === 0) return null
    const min = Math.min(...nums)
    const max = Math.max(...nums)
    const avg = Math.round((nums.reduce((a, b) => a + b, 0) / nums.length) * 10) / 10
    return { count: nums.length, min, max, spread: max - min, avg }
  }

  const scorecardTemplates: {
    id: string
    label: string
    scores: { technical: number; problemSolving: number; communication: number; cultureFit: number }
  }[] = [
    {
      id: "engineering",
      label: "Engineering",
      scores: { technical: 4, problemSolving: 4, communication: 3, cultureFit: 4 },
    },
    {
      id: "product",
      label: "Product",
      scores: { technical: 3, problemSolving: 4, communication: 4, cultureFit: 4 },
    },
    {
      id: "gtm",
      label: "Go-to-market",
      scores: { technical: 3, problemSolving: 3, communication: 5, cultureFit: 4 },
    },
    {
      id: "general",
      label: "General",
      scores: { technical: 3, problemSolving: 3, communication: 3, cultureFit: 3 },
    },
  ]

  const applyTemplate = (template: (typeof scorecardTemplates)[number]) => {
    setTechnical(template.scores.technical)
    setProblemSolving(template.scores.problemSolving)
    setCommunication(template.scores.communication)
    setCultureFit(template.scores.cultureFit)
    // Scores only: the template no longer decides the recommendation for you.
  }

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    setSubmittedNotice(false)
    if (portal !== "candidate" && recommendation === "Abstain" && !abstainReason.trim()) {
      setSubmitError("Please provide a brief reason when choosing Abstain.")
      return
    }
    setSubmitError("")
    const effectiveSummary =
      recommendation === "Abstain"
        ? summary.trim() || abstainReason.trim()
        : summary.trim() || "—"
    submitFeedback(
      {
        interviewId: interview.id,
        reviewerName:
          portal === "candidate"
            ? interview.candidateName
            : user?.fullName?.trim() ||
              (portal === "admin" ? "Platform Admin" : "Recruiter"),
        reviewerRole:
          portal === "candidate"
            ? "Candidate"
            : portal === "admin"
              ? "Admin"
              : "Employer",
        ratings: {
          technical,
          problemSolving,
          communication,
          cultureFit,
        },
        recommendation,
        abstainReason: recommendation === "Abstain" ? abstainReason.trim() : undefined,
        strengths: strengths.trim() || "—",
        concerns: concerns.trim() || "—",
        summary: effectiveSummary,
        sharedWithCandidate: portal === "candidate" ? true : sharedWithCandidate,
      },
      (ok, err) => {
        if (!ok) {
          setSubmittedNotice(false)
          setSubmitError(err || "Unable to submit feedback.")
          return
        }
        setSubmitError("")
        setRecommendation("Pending")
        setAbstainReason("")
        setSharedWithCandidate(false)
        setStrengths("")
        setConcerns("")
        setSummary("")
        setSubmittedNotice(true)
      },
    )
  }

  const renderStars = (label: string, val: number, setter: (n: number) => void) => (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-xs font-semibold text-gray-700">{label}</span>
      <div className="flex items-center gap-1">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={`star-${label}-${n}`}
            type="button"
            onClick={() => setter(n)}
            className={`p-1 rounded transition ${
              n <= val ? "text-amber-500" : "text-gray-300"
            }`}
            aria-label={`${label} ${n} stars`}
          >
            <Star size={16} fill={n <= val ? "currentColor" : "none"} />
          </button>
        ))}
        <span className="text-xs font-bold w-6 text-right">{val}/5</span>
      </div>
    </div>
  )

  return (
    <Modal
      open={open}
      onClose={() => {
        setSubmittedNotice(false)
        onClose()
      }}
      title={`Interview Feedback · ${interview.candidateName} (${interview.roundType})`}
      footer={
        <>
          <Button
            variant="secondary"
            onClick={() => {
              setSubmittedNotice(false)
              onClose()
            }}
          >
            Close
          </Button>
          <Button type="submit" form="interview-feedback-form">
            Submit Feedback
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 text-xs space-y-1">
          <strong className="text-sm block">{interview.title}</strong>
          <span>
            {interview.company} · {interview.role} · {interview.timeLabel}
          </span>
        </div>

        {submitError && (
          <div role="alert" className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-900 text-xs">
            {submitError}
          </div>
        )}

        {submittedNotice && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center gap-2">
            <CheckCircle2 size={15} />
            <span>Feedback recorded and synced across portals!</span>
          </div>
        )}

        {/* MC-077: Blind follow-up questions shown BEFORE scoring without revealing ratings */}
        {portal !== "candidate" && (
          <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/70 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-blue-950">Follow-up questions for this round (ratings hidden)</strong>
              <span className="text-[11px] text-blue-800">Saved locally · blind to prior scores</span>
            </div>
            {interviewFollowUps.length > 0 ? (
              <ul className="space-y-1.5">
                {interviewFollowUps.map((q) => (
                  <li key={q.id} className="rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-slate-800">
                    <strong>{q.topic}:</strong> {q.evidenceRequest}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-blue-900/80 text-[11px]">
                No follow-up evidence requests recorded yet. Add a topic below so the next panel sees what to probe before scoring.
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <Input
                className="text-xs flex-1 min-w-[130px] bg-white"
                placeholder="Topic (e.g. Caching)"
                value={followUpTopicDraft}
                onChange={(e) => setFollowUpTopicDraft(e.target.value)}
              />
              <Input
                className="text-xs flex-[2] min-w-[180px] bg-white"
                placeholder="Evidence request (no rating)"
                value={followUpEvidenceDraft}
                onChange={(e) => setFollowUpEvidenceDraft(e.target.value)}
              />
              <Button
                type="button"
                variant="secondary"
                disabled={!followUpTopicDraft.trim() || !followUpEvidenceDraft.trim()}
                onClick={addFollowUpQuestion}
              >
                Add
              </Button>
            </div>
          </div>
        )}

        {/* MC-079: Pre-debrief panel disagreement summary by requirement/skill */}
        {portal !== "candidate" && panelFeedbacks.length >= 2 && (
          <div className="p-3 rounded-xl border border-gray-200 bg-gray-50 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-gray-900">Pre-debrief disagreement by requirement</strong>
              <Badge tone={hasAnySkillDisagreement ? "amber" : "green"}>
                {hasAnySkillDisagreement ? "Divergent ratings surfaced" : "Panel aligned"}
              </Badge>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {disagreementBySkill.map((d) => (
                <div
                  key={d.key}
                  className={`rounded-lg border px-2.5 py-1.5 ${
                    d.hasDisagreement
                      ? "border-amber-300 bg-amber-50 text-amber-950"
                      : "border-gray-200 bg-white text-gray-800"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <strong>{d.label}</strong>
                    {d.hasDisagreement && (
                      <Badge tone="amber">Spread {d.stats?.spread}</Badge>
                    )}
                  </div>
                  {d.stats && (
                    <div className="text-[11px] opacity-80 mt-0.5">
                      avg {d.stats.avg}/5 · range {d.stats.min}–{d.stats.max} (n={d.stats.count})
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {existingFeedbacks.length > 0 && (
          <div className="space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wider text-gray-500">
              Recorded Feedback ({existingFeedbacks.length})
            </h3>
            {existingFeedbacks.map((fb) => (
              <div
                key={fb.id}
                className="p-3 rounded-xl border border-gray-200 space-y-1.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <strong>
                    {fb.reviewerName} ({fb.reviewerRole})
                  </strong>
                  <div className="flex items-center gap-1.5">
                    {fb.reviewerRole !== "Candidate" && (
                      <Badge
                        tone={
                          fb.recommendation === "Strong Hire" || fb.recommendation === "Hire"
                            ? "green"
                            : fb.recommendation === "Abstain" || fb.recommendation === "Pending"
                              ? "neutral"
                              : "amber"
                        }
                      >
                        {fb.recommendation === "Pending" ? "No verdict" : fb.recommendation}
                      </Badge>
                    )}
                    <Badge tone="neutral">{fb.submittedAt}</Badge>
                  </div>
                </div>
                <p className="text-gray-700">{fb.summary}</p>
                <div className="text-[11px] text-gray-500">
                  Scores: Craft {fb.ratings.technical}/5 · Problem Solving {fb.ratings.problemSolving}/5 · Comm {fb.ratings.communication}/5 · Fit {fb.ratings.cultureFit}/5
                </div>

                {/* MC-075: Append-only correction entries for submitted scorecards */}
                {portal !== "candidate" && (() => {
                  const fbCorrections = corrections.filter((c) => c.feedbackId === fb.id)
                  return (
                    <div className="pt-1.5 border-t border-gray-100 space-y-1.5">
                      {fbCorrections.map((c) => (
                        <div key={c.id} className="rounded bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-950">
                          <strong>Correction ({c.field}):</strong>{" "}
                          <span className="line-through text-gray-600">{c.originalValue}</span> →{" "}
                          <strong>{c.amendedValue}</strong> · Reason: {c.reason}{" "}
                          <span className="text-gray-500">({c.amendedBy}, {c.amendedAt})</span>
                        </div>
                      ))}
                      {correctingId === fb.id ? (
                        <div className="space-y-1.5 rounded bg-gray-50 p-2 border border-gray-200">
                          <div className="flex flex-wrap gap-2">
                            <select
                              aria-label="Field to correct"
                              className="input text-xs flex-1 min-w-[120px]"
                              value={correctionField}
                              onChange={(e) => setCorrectionField(e.target.value as FeedbackCorrection["field"])}
                            >
                              <option value="recommendation">Recommendation</option>
                              <option value="technical">Technical / Craft</option>
                              <option value="problemSolving">Problem Solving</option>
                              <option value="communication">Communication</option>
                              <option value="cultureFit">Culture Fit</option>
                              <option value="summary">Summary</option>
                            </select>
                            <Input
                              className="text-xs flex-1 min-w-[140px]"
                              placeholder="Amended value"
                              value={correctionValue}
                              onChange={(e) => setCorrectionValue(e.target.value)}
                            />
                          </div>
                          <Input
                            className="text-xs"
                            placeholder="Reason for correction (required)"
                            value={correctionReason}
                            onChange={(e) => setCorrectionReason(e.target.value)}
                          />
                          <div className="flex items-center gap-2">
                            <Button
                              type="button"
                              variant="secondary"
                              disabled={!correctionValue.trim() || !correctionReason.trim()}
                              onClick={() => submitCorrection(fb)}
                            >
                              Save correction
                            </Button>
                            <Button type="button" variant="ghost" onClick={() => setCorrectingId(null)}>
                              Cancel
                            </Button>
                          </div>
                          <p className="text-[10px] text-gray-500">Stored locally in this browser; original entry is preserved.</p>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setCorrectingId(fb.id)
                            setCorrectionField("recommendation")
                            setCorrectionValue("")
                            setCorrectionReason("")
                          }}
                          className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                        >
                          Record correction
                        </button>
                      )}
                    </div>
                  )
                })()}
              </div>
            ))}
          </div>
        )}

        <form id="interview-feedback-form" onSubmit={handleSubmit} className="space-y-3">
          <div className="p-3 rounded-xl border border-gray-200 divide-y divide-gray-100">
            {renderStars(
              portal === "candidate" ? "Overall Interview Experience" : "Technical / Craft Depth",
              technical,
              setTechnical,
            )}
            {renderStars(
              portal === "candidate" ? "Role & Expectation Clarity" : "Problem Solving & Execution",
              problemSolving,
              setProblemSolving,
            )}
            {renderStars(
              portal === "candidate" ? "Panel Preparedness & Respect" : "Communication & Collaboration",
              communication,
              setCommunication,
            )}
            {renderStars(
              portal === "candidate" ? "Process Timeliness" : "Culture & Role Alignment",
              cultureFit,
              setCultureFit,
            )}
          </div>

          {portal !== "candidate" && (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
                Scorecard template:
              </span>
              {scorecardTemplates.map((template) => (
                <button
                  key={template.id}
                  type="button"
                  onClick={() => applyTemplate(template)}
                  className="px-2.5 py-1 rounded-lg border border-gray-200 bg-white text-[11px] font-semibold text-gray-700 hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                >
                  {template.label}
                </button>
              ))}
            </div>
          )}

          {portal !== "candidate" && (
            <>
              <label className="block text-xs font-semibold">
                Hiring Recommendation
                <Select
                  value={recommendation}
                  onChange={(e) => {
                    const next = e.target.value as InterviewFeedback["recommendation"]
                    setRecommendation(next)
                    if (next !== "Abstain") setAbstainReason("")
                    if (submitError) setSubmitError("")
                  }}
                  className="mt-1"
                >
                  <option value="Pending">Not decided</option>
                  <option value="Strong Hire">Strong Hire</option>
                  <option value="Hire">Hire</option>
                  <option value="Hold">Hold / Needs Follow-up</option>
                  <option value="No Hire">No Hire</option>
                  <option value="Abstain">Abstain (reason required)</option>
                </Select>
              </label>
              {recommendation === "Abstain" && (
                <label className="block text-xs font-semibold">
                  Reason for Abstaining <span className="text-rose-600">*</span>
                  <textarea
                    className="textarea mt-1"
                    style={{ minHeight: "52px" }}
                    required
                    placeholder="e.g. Conflict of interest, partial attendance, or insufficient signal..."
                    value={abstainReason}
                    onChange={(e) => {
                      setAbstainReason(e.target.value)
                      if (submitError) setSubmitError("")
                    }}
                  />
                </label>
              )}
            </>
          )}

          <label className="block text-xs font-semibold">
            {portal === "candidate" ? "What went well?" : "Key Strengths"}
            <textarea
              className="textarea mt-1"
              style={{ minHeight: "64px" }}
              placeholder={
                portal === "candidate"
                  ? "Share highlights from your conversation..."
                  : "Observable strengths and evidence..."
              }
              value={strengths}
              onChange={(e) => setStrengths(e.target.value)}
            />
          </label>

          {portal !== "candidate" && (
            <label className="block text-xs font-semibold">
              Concerns / Areas to Probe
              <textarea
                className="textarea mt-1"
                style={{ minHeight: "56px" }}
                placeholder="Any gaps or follow-up areas for the next round..."
                value={concerns}
                onChange={(e) => setConcerns(e.target.value)}
              />
            </label>
          )}

          <label className="block text-xs font-semibold">
            Summary Notes
            <textarea
              className="textarea mt-1"
              style={{ minHeight: "64px" }}
              placeholder="Concise final takeaway..."
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
            />
          </label>

          {/* MC-072: Flag evidence copied verbatim across comment fields */}
          {portal !== "candidate" && (allThreeCopied || anyPairCopied) && (
            <div role="alert" className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 text-xs">
              <strong>{allThreeCopied ? "Identical comments detected in all 3 fields." : "Duplicate comment detected across fields."}</strong>{" "}
              Please add distinct, competency-specific observations for each field rather than copying verbatim.
            </div>
          )}

          {/* MC-073: Record which planned topics were covered; unasked move to next round prep */}
          {portal !== "candidate" && (
            <div className="p-3 rounded-xl border border-gray-200 bg-gray-50/70 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong className="text-gray-900">Planned topics covered</strong>
                <span className="text-[11px] text-gray-500">Saved locally in this browser</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {topicsForInterview.map((topic) => (
                  <label key={topic.id} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={topic.covered}
                      onChange={() => toggleTopicCovered(topic.id)}
                    />
                    <span className={topic.covered ? "text-gray-900" : "text-gray-600"}>
                      {topic.label}
                    </span>
                  </label>
                ))}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Input
                  className="text-xs flex-1"
                  placeholder="Add planned topic…"
                  value={newTopicLabel}
                  onChange={(e) => setNewTopicLabel(e.target.value)}
                />
                <Button type="button" variant="secondary" onClick={addPlannedTopic}>
                  Add
                </Button>
              </div>
              {unaskedTopics.length > 0 && (
                <div className="rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-blue-950">
                  <strong>Next round preparation list ({unaskedTopics.length} unasked):</strong>{" "}
                  {unaskedTopics.map((t) => t.label).join(", ")}
                </div>
              )}
            </div>
          )}

          {portal !== "candidate" && (
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={sharedWithCandidate}
                onChange={(e) => setSharedWithCandidate(e.target.checked)}
              />
              Share summary feedback with candidate on their portal
            </label>
          )}
        </form>

        {/* MC-076: Anonymized practice answer calibration report separated from live candidate pool */}
        {portal !== "candidate" && (
          <div className="rounded-xl border border-gray-200 p-3 space-y-2.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <strong className="text-gray-900">Calibration: Anonymized practice scoring spread</strong>
              <Button
                type="button"
                variant="ghost"
                className="text-xs h-7 px-2"
                onClick={() => setShowCalibration((v) => !v)}
              >
                {showCalibration ? "Hide" : "Open"}
              </Button>
            </div>
            {showCalibration && (
              <div className="space-y-3">
                <p className="text-[11px] text-gray-500">
                  Compares rater spread on the same anonymized practice answers separately from live candidate pool scores. Stored locally in this browser.
                </p>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex-1 min-w-[200px]">
                    Practice answer
                    <select
                      className="input w-full mt-0.5 text-xs"
                      value={calibPracticeId}
                      onChange={(e) => setCalibPracticeId(e.target.value)}
                    >
                      {PRACTICE_ANSWERS.map((p) => (
                        <option key={p.id} value={p.id}>{p.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className="w-24">
                    Score (1–5)
                    <Select
                      className="mt-0.5"
                      value={calibScore}
                      onChange={(e) => setCalibScore(Number(e.target.value))}
                    >
                      {[1, 2, 3, 4, 5].map((n) => (
                        <option key={n} value={n}>{n}</option>
                      ))}
                    </Select>
                  </label>
                  <Button type="button" variant="secondary" onClick={recordCalibrationScore}>
                    Record score
                  </Button>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {PRACTICE_ANSWERS.map((p) => {
                    const stats = calcStats(
                      calibrationScores.filter((s) => s.practiceId === p.id).map((s) => s.score),
                    )
                    return (
                      <div key={p.id} className="rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5">
                        <div className="font-semibold text-emerald-950">{p.label}</div>
                        <div className="text-[11px] text-emerald-900 mt-0.5">
                          {stats
                            ? `n=${stats.count} · avg ${stats.avg}/5 · range ${stats.min}–${stats.max} (spread ${stats.spread})`
                            : "No calibration scores recorded yet."}
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5">
                  <div className="font-semibold text-slate-900">Live candidate pool (separate from calibration)</div>
                  {(() => {
                    const liveStats = calcStats(
                      existingFeedbacks.map(
                        (fb) =>
                          (fb.ratings.technical +
                            fb.ratings.problemSolving +
                            fb.ratings.communication +
                            fb.ratings.cultureFit) /
                          4,
                      ),
                    )
                    return (
                      <div className="text-[11px] text-slate-700 mt-0.5">
                        {liveStats
                          ? `n=${liveStats.count} · avg ${liveStats.avg}/5 · range ${liveStats.min}–${liveStats.max} (spread ${Math.round(liveStats.spread * 10) / 10}). Differences here may reflect candidate variation rather than rater strictness.`
                          : "No submitted live feedback on this interview yet."}
                      </div>
                    )
                  })()}
                </div>
              </div>
            )}
          </div>
        )}

        {/* MC-080: Export candidate-facing interview recap using only explicitly shared fields */}
        {portal !== "candidate" && (
          <div className="rounded-xl border border-gray-200 p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-gray-900">Export candidate-facing recap</strong>
              <Badge tone="neutral">{sharedFeedbacks.length} shared entry/ies</Badge>
            </div>
            <p className="text-[11px] text-gray-500">
              Only explicitly shared fields are included. Internal calibration scores, recommendations, and concerns are excluded.
            </p>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={recapIncludeRound} onChange={(e) => setRecapIncludeRound(e.target.checked)} />
                Role &amp; round details
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={recapIncludeStrengths} onChange={(e) => setRecapIncludeStrengths(e.target.checked)} />
                Shared strengths
              </label>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={recapIncludeSummary} onChange={(e) => setRecapIncludeSummary(e.target.checked)} />
                Shared summary
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button type="button" variant="secondary" onClick={exportCandidateRecap}>
                Download .txt Recap
              </Button>
              {recapNotice && <span className="text-[11px] text-emerald-700">{recapNotice}</span>}
            </div>
          </div>
        )}
      </div>
    </Modal>
  )
}

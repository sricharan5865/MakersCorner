import { useState } from "react"
import { CheckCircle2, Star } from "lucide-react"
import { useAuth } from "../../context/AuthContext"
import {
  useInterviewCalendar,
  type InterviewEvent,
  type InterviewFeedback,
} from "../../context/InterviewCalendarContext"
import { Badge, Button, Modal, Select } from "../ui"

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
  const [strengths, setStrengths] = useState("")
  const [concerns, setConcerns] = useState("")
  const [summary, setSummary] = useState("")
  const [sharedWithCandidate, setSharedWithCandidate] = useState(true)
  const [submittedNotice, setSubmittedNotice] = useState(false)

  if (!interview) return null

  const existingFeedbacks = feedbacks.filter((f) => {
    if (f.interviewId !== interview.id) return false
    if (portal === "candidate") {
      return f.sharedWithCandidate || f.reviewerRole === "Candidate"
    }
    return true
  })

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
        strengths: strengths.trim() || "—",
        concerns: concerns.trim() || "—",
        summary: summary.trim() || "—",
        sharedWithCandidate: portal === "candidate" ? true : sharedWithCandidate,
      },
      (ok, err) => {
        if (!ok) {
          setSubmittedNotice(false)
          window.alert(err || "Unable to submit feedback.")
          return
        }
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
            key={n}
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

        {submittedNotice && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs flex items-center gap-2">
            <CheckCircle2 size={15} />
            <span>Feedback recorded and synced across portals!</span>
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
                            : "amber"
                        }
                      >
                        {fb.recommendation}
                      </Badge>
                    )}
                    <Badge tone="neutral">{fb.submittedAt}</Badge>
                  </div>
                </div>
                <p className="text-gray-700">{fb.summary}</p>
                <div className="text-[11px] text-gray-500">
                  Scores: Craft {fb.ratings.technical}/5 · Problem Solving {fb.ratings.problemSolving}/5 · Comm {fb.ratings.communication}/5 · Fit {fb.ratings.cultureFit}/5
                </div>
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
            <label className="block text-xs font-semibold">
              Hiring Recommendation
              <Select
                value={recommendation}
                onChange={(e) =>
                  setRecommendation(e.target.value as InterviewFeedback["recommendation"])
                }
                className="mt-1"
              >
                <option value="Pending">Not decided</option>
                <option value="Strong Hire">Strong Hire</option>
                <option value="Hire">Hire</option>
                <option value="Hold">Hold / Needs Follow-up</option>
                <option value="No Hire">No Hire</option>
              </Select>
            </label>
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
      </div>
    </Modal>
  )
}

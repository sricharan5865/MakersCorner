import { useEffect, useState } from "react"
import { useLocation, useNavigate } from "react-router"
import {
  CalendarClock,
  CalendarDays,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  MessageSquareText,
  Plus,
  Sparkles,
  Users,
  Video,
} from "lucide-react"
import { Badge, Button, Card } from "../components/ui"
import {
  useInterviewCalendar,
  type InterviewEvent,
} from "../context/InterviewCalendarContext"
import { useAppState } from "../context/AppStateContext"
import { useAuth } from "../context/AuthContext"
import { SharedCalendarView } from "../components/calendar/SharedCalendarView"
import { AvailableSlotsPanel } from "../components/interviews/AvailableSlotsPanel"
import { InterviewFeedbackModal } from "../components/interviews/InterviewFeedbackModal"
import { ScheduleInterviewModal } from "../components/interviews/ScheduleInterviewModal"

export function CandidateInterviewCenterPage({
  initialTab = "calendar",
}: {
  initialTab?: "calendar" | "rounds" | "slots"
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const { events, availabilities, feedbacks, updateInterviewStatus } =
    useInterviewCalendar()
  const { user } = useAuth()
  const { candidateProfile } = useAppState()

  const isCalendarRoute = location.pathname.endsWith("/calendar")
  const [activeTab, setActiveTab] = useState<"calendar" | "rounds" | "slots">(
    isCalendarRoute ? "calendar" : initialTab,
  )
  useEffect(() => {
    setActiveTab(isCalendarRoute ? "calendar" : initialTab)
  }, [isCalendarRoute, initialTab])
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [feedbackTarget, setFeedbackTarget] = useState<InterviewEvent | null>(null)
  const [toast, setToast] = useState("")

  const openSlotsCount = availabilities.reduce(
    (sum, av) => sum + av.slots.filter((s) => s.status === "available").length,
    0,
  )

  const expectedName = (candidateProfile.fullName || user?.fullName || "").trim().toLowerCase()
  const candidateInterviews = events.filter(
    (ev) =>
      (user?.id && ev.candidateId === user.id) ||
      (Boolean(expectedName) && ev.candidateName.trim().toLowerCase() === expectedName),
  )

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-2 sm:px-4 py-2">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="eyebrow">Candidate Career Center</span>
            <Badge tone="purple">Live Slot Booking</Badge>
            <Badge tone="green">Verified Interview Panels</Badge>
            <Badge tone="blue">IST (UTC+5:30)</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold tracking-tight mt-1">
            Interview Center, Slots &amp; Calendar
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Book available interviewer time slots, manage your hiring rounds, submit post-interview feedback, and export events to Google or Outlook.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center bg-gray-100 p-1 rounded-xl border border-gray-200/80 gap-1">
            <Button
              variant={activeTab === "calendar" ? "primary" : "ghost"}
              onClick={() => setActiveTab("calendar")}
            >
              <CalendarDays size={14} /> Calendar
            </Button>
            <Button
              variant={activeTab === "slots" ? "primary" : "ghost"}
              onClick={() => setActiveTab("slots")}
            >
              <CalendarClock size={14} /> Book Slots ({openSlotsCount})
            </Button>
            <Button
              variant={activeTab === "rounds" ? "primary" : "ghost"}
              onClick={() => setActiveTab("rounds")}
            >
              <Video size={14} /> Rounds &amp; Feedback ({candidateInterviews.length})
            </Button>
          </div>

          <Button variant="secondary" onClick={() => setScheduleOpen(true)}>
            <Plus size={15} /> Add Prep / Event
          </Button>
        </div>
      </div>

      {toast && (
        <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-xs flex items-center justify-between">
          <span className="flex items-center gap-2">
            <CheckCircle2 size={15} /> {toast}
          </span>
          <button type="button" onClick={() => setToast("")} className="font-bold">
            ×
          </button>
        </div>
      )}

      {activeTab === "calendar" && (
        <SharedCalendarView
          portal="candidate"
          onOpenFeedback={(ev) => setFeedbackTarget(ev)}
          onReschedule={(ev) => {
            updateInterviewStatus(ev.id, "Pending Reschedule")
            setToast(`Reschedule request sent to ${ev.company} recruiting team.`)
          }}
          onScheduleClick={() => setScheduleOpen(true)}
        />
      )}

      {activeTab === "slots" && (
        <AvailableSlotsPanel
          mode="candidate"
          candidateInfo={{
            id: user?.id || "candidate",
            name: candidateProfile.fullName || user?.fullName || "Candidate",
          }}
          onSlotBooked={(msg) => setToast(msg)}
        />
      )}

      {activeTab === "rounds" && (
        <div className="space-y-4">
          {candidateInterviews.map((item) => {
            const releasedCount = feedbacks.filter(
              (f) => f.interviewId === item.id && (f.sharedWithCandidate || f.reviewerRole === "Candidate"),
            ).length
            return (
              <Card key={item.id} className="p-5 space-y-3">
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="text-base font-bold">{item.company}</h3>
                      <Badge
                        tone={
                          item.status === "Completed"
                            ? "green"
                            : item.status === "Pending Reschedule"
                              ? "amber"
                              : item.status === "Cancelled"
                                ? "red"
                                : "purple"
                        }
                      >
                        {item.status}
                      </Badge>
                      <span className="text-xs text-gray-500 font-semibold">
                        {item.durationMins} mins
                      </span>
                    </div>
                    <h4 className="text-sm font-semibold mt-1">{item.title}</h4>
                    <p className="text-xs text-gray-500">{item.role}</p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {item.status === "Scheduled" &&
                      item.meetingLink &&
                      /^https?:\/\//i.test(item.meetingLink.trim()) && (
                      <a
                        href={item.meetingLink.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn-primary text-xs"
                      >
                        <Video size={13} /> Join Room <ExternalLink size={12} />
                      </a>
                    )}
                    {releasedCount > 0 && (
                      <Button
                        variant="secondary"
                        onClick={() => setFeedbackTarget(item)}
                      >
                        <MessageSquareText size={13} /> Feedback ({releasedCount})
                      </Button>
                    )}
                    {item.status === "Scheduled" && (
                      <>
                        <a
                          href={`/api/interviews/${encodeURIComponent(item.id)}/ics`}
                          className="btn btn-secondary text-xs"
                          download
                        >
                          <Download size={13} /> Calendar (.ics)
                        </a>
                        <Button
                          variant="ghost"
                          onClick={async () => {
                            const note = window.prompt(
                              "Describe any accessibility or interview accommodation you need:",
                            )
                            if (!note?.trim()) return
                            try {
                              const res = await fetch(
                                `/api/interviews/${encodeURIComponent(item.id)}/accommodation`,
                                {
                                  method: "POST",
                                  credentials: "include",
                                  headers: { "Content-Type": "application/json" },
                                  body: JSON.stringify({ note: note.trim() }),
                                },
                              )
                              const body = (await res.json().catch(() => ({}))) as {
                                message?: string
                                error?: string
                              }
                              setToast(
                                res.ok
                                  ? body.message || "Accommodation request sent."
                                  : body.error || "Could not send accommodation request.",
                              )
                            } catch {
                              setToast("Network error while sending accommodation request.")
                            }
                          }}
                        >
                          Accommodation
                        </Button>
                        <Button
                          variant="ghost"
                          onClick={() => {
                            updateInterviewStatus(item.id, "Pending Reschedule")
                          setToast(`Reschedule requested for ${item.company}.`)
                        }}
                      >
                        Reschedule
                      </Button>
                      </>
                    )}
                  </div>
                </div>

                <div className="pt-3 border-t border-gray-100 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-gray-600">
                  <div className="flex items-center gap-2">
                    <Clock size={14} />
                    <span>{item.timeLabel}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Video size={14} />
                    <span>{item.format}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Users size={14} />
                    <span className="truncate">Panel: {item.panelMembers.join(", ")}</span>
                  </div>
                </div>

                {item.guidePoints && item.guidePoints.length > 0 && (
                  <div className="p-3 bg-gray-50 rounded-xl text-xs space-y-1">
                    <strong className="flex items-center gap-1.5 text-xs">
                      <Sparkles size={13} /> Preparation Guide
                    </strong>
                    <ul className="list-disc pl-5 space-y-0.5 text-gray-600">
                      {item.guidePoints.map((pt, i) => (
                        <li key={i}>{pt}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex justify-end">
                  <Button variant="ghost" onClick={() => navigate("/candidate/assistant")}>
                    <Sparkles size={13} /> Practice in AI Career Assistant
                  </Button>
                </div>
              </Card>
            )
          })}
        </div>
      )}

      <ScheduleInterviewModal
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        initialMode="direct"
        portal="candidate"
        onSuccess={(msg) => setToast(msg)}
      />

      <InterviewFeedbackModal
        open={Boolean(feedbackTarget)}
        onClose={() => setFeedbackTarget(null)}
        interview={feedbackTarget}
        portal="candidate"
      />
    </div>
  )
}

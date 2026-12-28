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
import { Badge, Button, Card, Modal } from "../components/ui"
import {
  useInterviewCalendar,
  type InterviewEvent,
} from "../context/InterviewCalendarContext"
import { useAppState } from "../context/AppStateContext"
import { useAuth } from "../context/AuthContext"
import { getToken } from "../lib/authToken"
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
  const { candidateProfile } = useAppState("profile")

  const isCalendarRoute = location.pathname.endsWith("/calendar")
  const [accommodatingId, setAccommodatingId] = useState<string | null>(null)
  const [accommodationTargetId, setAccommodationTargetId] = useState<string | null>(null)
  const [accommodationNote, setAccommodationNote] = useState("")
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
  // The backend already scopes GET /api/interviews to the signed-in candidate,
  // while ev.candidateId is CandidateProfile.id (not User.id).
  const candidateInterviews =
    user?.role === "CANDIDATE"
      ? events
      : events.filter(
          (ev) => Boolean(expectedName) && ev.candidateName.trim().toLowerCase() === expectedName,
        )

  // Candidate R17: Upcoming-interview reminder banner for interviews within the next 24 hours.
  const nowMs = Date.now()
  const upcomingReminders = candidateInterviews
    .filter((ev) => ev.status === "Scheduled")
    .map((ev) => {
      const [hhRaw, mmRaw] = (ev.startTime || "10:00").split(":").map(Number)
      const startMs = new Date(
        ev.year,
        ev.month,
        ev.day,
        Number.isFinite(hhRaw) ? hhRaw : 10,
        Number.isFinite(mmRaw) ? mmRaw : 0,
      ).getTime()
      return { ev, startMs, diffMs: startMs - nowMs }
    })
    .filter(({ diffMs }) => diffMs >= -30 * 60_000 && diffMs <= 24 * 60 * 60_000)
    .sort((a, b) => a.startMs - b.startMs)

  const formatCountdown = (diffMs: number) => {
    if (diffMs <= 0) return "Starting now"
    const totalMins = Math.round(diffMs / 60_000)
    if (totalMins < 60) return `in ${totalMins} min`
    const hrs = Math.floor(totalMins / 60)
    const mins = totalMins % 60
    return mins > 0 ? `in ${hrs}h ${mins}m` : `in ${hrs}h`
  }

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

      {upcomingReminders.length > 0 && (
        <div role="status" aria-live="polite">
        <Card className="p-4 border border-sky-200 bg-sky-50/80 space-y-2.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-2 text-sky-900 font-bold text-sm">
              <Clock size={16} className="text-sky-700" />
              Upcoming Interview Reminder{upcomingReminders.length > 1 ? "s" : ""} (Next 24 Hours)
            </div>
            <Badge tone="blue">{upcomingReminders.length} due soon</Badge>
          </div>
          <div className="space-y-2">
            {upcomingReminders.map(({ ev, diffMs }) => (
              <div
                key={ev.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-sky-200/80 bg-white px-3 py-2 text-xs"
              >
                <div className="space-y-0.5">
                  <div className="font-bold text-slate-900">
                    {ev.company} · {ev.title}
                  </div>
                  <div className="text-slate-600">
                    {ev.timeLabel} · <span className="font-semibold text-sky-700">{formatCountdown(diffMs)}</span>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {ev.meetingLink && /^https?:\/\//i.test(ev.meetingLink.trim()) && (
                    <a
                      href={ev.meetingLink.trim()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="btn btn-primary text-xs"
                    >
                      <Video size={13} /> Join Room
                    </a>
                  )}
                  <Button variant="secondary" onClick={() => setActiveTab("rounds")}>
                    View Round
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
        </div>
      )}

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
                          disabled={accommodatingId === item.id}
                          onClick={() => {
                            if (accommodatingId === item.id) return
                            setAccommodationTargetId(item.id)
                            setAccommodationNote("")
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
                      {item.guidePoints.map((pt) => (
                        <li key={pt}>{pt}</li>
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

      <Modal
        open={Boolean(accommodationTargetId)}
        onClose={() => {
          setAccommodationTargetId(null)
          setAccommodationNote("")
        }}
        title="Request Interview Accommodation"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setAccommodationTargetId(null)
                setAccommodationNote("")
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={!accommodationNote.trim() || Boolean(accommodatingId)}
              onClick={async () => {
                if (!accommodationTargetId || !accommodationNote.trim()) return
                const targetId = accommodationTargetId
                const note = accommodationNote.trim()
                setAccommodationTargetId(null)
                setAccommodationNote("")
                setAccommodatingId(targetId)
                try {
                  const token = getToken()
                  const res = await fetch(
                    `/api/interviews/${encodeURIComponent(targetId)}/accommodation`,
                    {
                      method: "POST",
                      credentials: "include",
                      headers: {
                        "Content-Type": "application/json",
                        ...(token ? { Authorization: `Bearer ${token}` } : {}),
                      },
                      body: JSON.stringify({ note }),
                      signal: AbortSignal.timeout(20000),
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
                } finally {
                  setAccommodatingId(null)
                }
              }}
            >
              Submit Request
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          <label htmlFor="interview-accommodation-note" className="block text-xs font-semibold text-gray-700">
            Describe any accessibility or interview accommodation you need
          </label>
          <textarea
            id="interview-accommodation-note"
            className="input min-h-[100px] py-2 text-xs w-full"
            value={accommodationNote}
            onChange={(e) => setAccommodationNote(e.target.value)}
            placeholder="e.g., extra time, captioning, screen-reader friendly format..."
            aria-label="Interview accommodation details"
            required
          />
        </div>
      </Modal>
    </div>
  )
}

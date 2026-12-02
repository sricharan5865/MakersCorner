import { useState } from "react"
import { CalendarDays, CheckCircle2, Plus } from "lucide-react"
import {
  useInterviewCalendar,
  type InterviewEvent,
} from "../context/InterviewCalendarContext"
import { Badge, Button, Card, Select } from "../components/ui"
import { SharedCalendarView } from "../components/calendar/SharedCalendarView"
import { AvailableSlotsPanel } from "../components/interviews/AvailableSlotsPanel"
import { InterviewFeedbackModal } from "../components/interviews/InterviewFeedbackModal"
import { ScheduleInterviewModal } from "../components/interviews/ScheduleInterviewModal"

export function AdminInterviewsPage() {
  const { events, availabilities, feedbacks } = useInterviewCalendar()
  const [orgFilter, setOrgFilter] = useState("All")
  const [tab, setTab] = useState<"calendar" | "slots" | "feedback">("calendar")
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [scheduleMode, setScheduleMode] = useState<"direct" | "availability">("direct")
  const [feedbackTarget, setFeedbackTarget] = useState<InterviewEvent | null>(null)
  const [toast, setToast] = useState("")

  const orgs = ["All", ...Array.from(new Set(events.map((e) => e.company)))]
  const openSlotsCount = availabilities.reduce(
    (sum, av) => sum + av.slots.filter((s) => s.status === "available").length,
    0,
  )
  const pendingScorecards = events.filter(
    (ev) =>
      ev.type === "interview" &&
      !feedbacks.some((f) => f.interviewId === ev.id && f.reviewerRole !== "Candidate"),
  )

  return (
    <div className="space-y-6">
      <div className="page-header">
        <div>
          <span className="eyebrow">Platform Governance · Interview Operations</span>
          <h1>Global Interviews, Feedback &amp; Calendar</h1>
          <p>
            Oversee cross-tenant interview schedules, interviewer availability windows, and scorecard SLA compliance.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            variant="secondary"
            onClick={() => {
              setScheduleMode("availability")
              setScheduleOpen(true)
            }}
          >
            <CalendarDays size={15} /> Publish Interviewer Slots
          </Button>
          <Button
            onClick={() => {
              setScheduleMode("direct")
              setScheduleOpen(true)
            }}
          >
            <Plus size={15} /> Schedule Interview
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

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="p-4">
          <small className="text-xs text-gray-500">Total Scheduled Events</small>
          <strong className="block text-2xl font-bold mt-1">{events.length}</strong>
        </Card>
        <Card className="p-4">
          <small className="text-xs text-gray-500">Open Bookable Slots</small>
          <strong className="block text-2xl font-bold mt-1">{openSlotsCount}</strong>
        </Card>
        <Card className="p-4">
          <small className="text-xs text-gray-500">Submitted Feedbacks</small>
          <strong className="block text-2xl font-bold mt-1">{feedbacks.length}</strong>
        </Card>
        <Card className="p-4">
          <small className="text-xs text-gray-500">Pending Scorecards</small>
          <strong className="block text-2xl font-bold mt-1">{pendingScorecards.length}</strong>
        </Card>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-2">
          <Button
            variant={tab === "calendar" ? "primary" : "secondary"}
            onClick={() => setTab("calendar")}
          >
            Global Calendar
          </Button>
          <Button
            variant={tab === "slots" ? "primary" : "secondary"}
            onClick={() => setTab("slots")}
          >
            Interviewer Availability ({openSlotsCount} open)
          </Button>
          <Button
            variant={tab === "feedback" ? "primary" : "secondary"}
            onClick={() => setTab("feedback")}
          >
            Feedback Governance ({feedbacks.length})
          </Button>
        </div>
        <div className="w-56">
          <Select value={orgFilter} onChange={(e) => setOrgFilter(e.target.value)}>
            {orgs.map((o) => (
              <option key={o} value={o}>
                {o === "All" ? "All Organizations" : o}
              </option>
            ))}
          </Select>
        </div>
      </div>

      {tab === "calendar" && (
        <SharedCalendarView
          portal="admin"
          orgFilter={orgFilter}
          onOpenFeedback={(ev) => setFeedbackTarget(ev)}
          onScheduleClick={() => {
            setScheduleMode("direct")
            setScheduleOpen(true)
          }}
        />
      )}

      {tab === "slots" && (
        <AvailableSlotsPanel
          mode="admin"
          onOpenPublishAvailability={() => {
            setScheduleMode("availability")
            setScheduleOpen(true)
          }}
        />
      )}

      {tab === "feedback" && (
        <Card className="p-5 space-y-3">
          <h2 className="text-base font-bold">Cross-Tenant Feedback &amp; Scorecards</h2>
          {feedbacks.map((fb) => {
            const ev = events.find((e) => e.id === fb.interviewId)
            return (
              <div
                key={fb.id}
                className="p-3.5 rounded-xl border border-gray-200 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div>
                  <strong className="text-sm block">
                    {ev?.company || "Organization"} · {ev?.candidateName || "Candidate"} ({ev?.roundType || "Round"})
                  </strong>
                  <span className="text-gray-600">
                    Reviewer: {fb.reviewerName} ({fb.reviewerRole}) · {fb.submittedAt}
                  </span>
                  <p className="text-gray-700 mt-1">{fb.summary}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone="blue">
                    {fb.sharedWithCandidate ? "Shared w/ Candidate" : "Internal Only"}
                  </Badge>
                  <Badge
                    tone={
                      fb.recommendation === "Strong Hire" || fb.recommendation === "Hire"
                        ? "green"
                        : "amber"
                    }
                  >
                    {fb.recommendation}
                  </Badge>
                </div>
              </div>
            )
          })}
        </Card>
      )}

      <ScheduleInterviewModal
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        initialMode={scheduleMode}
        portal="admin"
        onSuccess={(msg) => setToast(msg)}
      />

      <InterviewFeedbackModal
        open={Boolean(feedbackTarget)}
        onClose={() => setFeedbackTarget(null)}
        interview={feedbackTarget}
        portal="admin"
      />
    </div>
  )
}

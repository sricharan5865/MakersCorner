import { useEffect, useState } from "react"
import { useLocation } from "react-router"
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
  const location = useLocation()
  const { events, availabilities, feedbacks } = useInterviewCalendar()
  const [orgFilter, setOrgFilter] = useState("All")
  const [tab, setTab] = useState<"calendar" | "slots" | "feedback">("calendar")
  useEffect(() => {
    if (location.pathname.endsWith("/calendar")) {
      setTab("calendar")
    }
  }, [location.pathname])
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
      ev.status !== "Cancelled" &&
      !feedbacks.some((f) => f.interviewId === ev.id && f.reviewerRole !== "Candidate"),
  )

  // Aggregate per-tenant SLA summary (no raw candidate names or private panel notes exposed to Platform Admin).
  const orgSlaRows = Array.from(
    events.reduce((map, ev) => {
      const key = ev.company || "Organization"
      const row = map.get(key) ?? {
        org: key,
        scheduled: 0,
        completed: 0,
        cancelled: 0,
        scorecards: 0,
        pendingScorecards: 0,
      }
      row.scheduled += 1
      if (ev.status === "Completed") row.completed += 1
      if (ev.status === "Cancelled") row.cancelled += 1
      const hasScorecard = feedbacks.some(
        (f) => f.interviewId === ev.id && f.reviewerRole !== "Candidate",
      )
      if (hasScorecard) row.scorecards += 1
      else if (ev.type === "interview" && ev.status !== "Cancelled") row.pendingScorecards += 1
      map.set(key, row)
      return map
    }, new Map<string, { org: string; scheduled: number; completed: number; cancelled: number; scorecards: number; pendingScorecards: number }>()),
  ).map(([, row]) => row)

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
          <Select aria-label="Filter interviews by organization" value={orgFilter} onChange={(e) => setOrgFilter(e.target.value)}>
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
          <div>
            <h2 className="text-base font-bold">Tenant Interview SLA Summary</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Aggregate cross-tenant completion and scorecard SLA metrics. Candidate names and private panelist notes remain isolated inside each tenant workspace.
            </p>
          </div>
          {orgSlaRows.length === 0 ? (
            <p className="text-xs text-gray-500 py-4">No cross-tenant interview events recorded yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-gray-200 text-gray-500 uppercase tracking-wider">
                    <th className="py-2.5 px-3">Organization</th>
                    <th className="py-2.5 px-3">Scheduled</th>
                    <th className="py-2.5 px-3">Completed</th>
                    <th className="py-2.5 px-3">Cancelled</th>
                    <th className="py-2.5 px-3">Scorecards Submitted</th>
                    <th className="py-2.5 px-3">Pending Scorecards</th>
                    <th className="py-2.5 px-3 text-right">SLA Coverage</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {orgSlaRows.map((r) => {
                    const active = Math.max(0, r.scheduled - r.cancelled)
                    const coverage = active > 0 ? Math.round((r.scorecards / active) * 100) : 100
                    return (
                      <tr key={r.org}>
                        <td className="py-2.5 px-3 font-semibold text-gray-900">{r.org}</td>
                        <td className="py-2.5 px-3 tabular-nums">{r.scheduled}</td>
                        <td className="py-2.5 px-3 tabular-nums">{r.completed}</td>
                        <td className="py-2.5 px-3 tabular-nums">{r.cancelled}</td>
                        <td className="py-2.5 px-3 tabular-nums">{r.scorecards}</td>
                        <td className="py-2.5 px-3 tabular-nums">{r.pendingScorecards}</td>
                        <td className="py-2.5 px-3 text-right">
                          <Badge tone={coverage >= 80 ? "green" : coverage >= 50 ? "amber" : "red"}>
                            {coverage}%
                          </Badge>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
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

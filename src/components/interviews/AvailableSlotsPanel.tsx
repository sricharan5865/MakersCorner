import { useState } from "react"
import { CalendarClock, CheckCircle2, Clock, UserCheck } from "lucide-react"
import {
  format12h,
  useInterviewCalendar,
} from "../../context/InterviewCalendarContext"
import { Badge, Button, Card } from "../ui"
import { useAppState } from "../../context/AppStateContext"

const MONTH_NAMES = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
]

interface AvailableSlotsPanelProps {
  mode: "candidate" | "employer" | "admin"
  candidateInfo?: { id: string; name: string }
  onOpenPublishAvailability?: () => void
  onSlotBooked?: (message: string) => void
}

export function AvailableSlotsPanel({
  mode,
  candidateInfo = { id: "", name: "Candidate" },
  onOpenPublishAvailability,
  onSlotBooked,
}: AvailableSlotsPanelProps) {
  const { availabilities, bookSlot } = useInterviewCalendar()
  const { applicationsList } = useAppState()
  const [bookedToast, setBookedToast] = useState("")
  const [bookingError, setBookingError] = useState("")
  const [bookingSlotId, setBookingSlotId] = useState("")
  const [selectedApplications, setSelectedApplications] = useState<Record<string, string>>({})

  const totalOpen = availabilities.reduce(
    (sum, av) => sum + av.slots.filter((s) => s.status === "available").length,
    0,
  )

  const handleBook = async (availabilityId: string, slotId: string, label: string, applicationId: string) => {
    if (!applicationId || bookingSlotId) return
    setBookingSlotId(slotId)
    setBookingError("")
    setBookedToast("")
    try {
      const ev = await bookSlot(availabilityId, slotId, candidateInfo, applicationId)
      const msg = `Booked ${label} with ${ev.panelMembers[0]}! Added to your calendar.`
      setBookedToast(msg)
      onSlotBooked?.(msg)
    } catch (err) {
      setBookingError(err instanceof Error ? err.message : "Could not book this slot.")
    } finally {
      setBookingSlotId("")
    }
  }

  return (
    <Card className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <CalendarClock size={18} />
            <h2 className="text-base font-bold">
              {mode === "candidate"
                ? "Book Available Interviewer Slots"
                : "Interviewer Availability Windows & Live Slot Counts"}
            </h2>
            <Badge tone={totalOpen > 0 ? "green" : "amber"}>
              {totalOpen} total slots available
            </Badge>
          </div>
          <p className="text-xs text-gray-500 mt-1">
            {mode === "candidate"
              ? "Select a free time slot published by the hiring panel. Booking immediately reserves your slot and updates the available count."
              : "Interviewers publish free windows and required interview duration. Each candidate booking automatically decrements the remaining slot count."}
          </p>
        </div>
        {mode !== "candidate" && onOpenPublishAvailability && (
          <Button onClick={onOpenPublishAvailability}>
            + Publish Free Time Slots
          </Button>
        )}
      </div>

      {bookedToast && (
        <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-900 text-xs flex items-center gap-2">
          <CheckCircle2 size={16} />
          <span>{bookedToast}</span>
        </div>
      )}
      {bookingError && <p role="alert" className="text-sm text-[var(--red)]">{bookingError}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {availabilities.map((av) => {
          const openCount = av.slots.filter((s) => s.status === "available").length
          const totalCount = av.slots.length
          const eligibleApplications = applicationsList.filter((app) =>
            av.organizationId && app.organizationId === av.organizationId &&
            !["Hired", "Joined", "Rejected", "Withdrawn"].includes(app.stage),
          )
          const applicationId = selectedApplications[av.id] || (eligibleApplications.length === 1 ? eligibleApplications[0].id : "")
          return (
            <div
              key={av.id}
              className="p-4 rounded-xl border border-gray-200 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <strong className="text-sm block">
                    {av.interviewerName} · {av.interviewerRole}
                  </strong>
                  <small className="text-xs text-gray-500 block">
                    {av.company} · {av.roleTitle} ({av.roundType})
                  </small>
                  <small className="text-xs text-gray-500 inline-flex items-center gap-1 mt-1">
                    <Clock size={12} /> {MONTH_NAMES[av.month]} {av.day}, {av.year} ·{" "}
                    {format12h(av.windowStart)} – {format12h(av.windowEnd)} ({av.slotDurationMins} min/interview)
                  </small>
                </div>
                <Badge tone={openCount > 0 ? "blue" : "neutral"}>
                  {openCount} / {totalCount} slots available
                </Badge>
              </div>

              {mode === "candidate" && <div className="space-y-1">
                <label className="text-xs font-semibold" htmlFor={`application-${av.id}`}>Job application</label>
                <select
                  id={`application-${av.id}`}
                  className="input w-full text-sm"
                  value={applicationId}
                  onChange={(event) => setSelectedApplications((prev) => ({ ...prev, [av.id]: event.target.value }))}
                  disabled={!eligibleApplications.length}
                >
                  <option value="">{eligibleApplications.length ? "Select an application" : "No eligible application"}</option>
                  {eligibleApplications.map((app) => <option key={app.id} value={app.id}>{app.jobTitle} · {app.appliedDate}</option>)}
                </select>
              </div>}

              <div className="flex flex-wrap gap-2">
                {av.slots.map((slot) => {
                  const label = `${format12h(slot.startTime)} – ${format12h(slot.endTime)}`
                  const isBooked = slot.status === "booked"
                  return (
                    <div key={slot.id}>
                      {mode === "candidate" ? (
                        <Button
                          variant={isBooked ? "ghost" : "secondary"}
                          disabled={isBooked || !applicationId || Boolean(bookingSlotId)}
                          onClick={() => void handleBook(av.id, slot.id, label, applicationId)}
                        >
                          {isBooked ? `Taken (${slot.bookedByCandidateName?.split(" ")[0] || "Booked"})` : bookingSlotId === slot.id ? "Booking…" : `Book ${label}`}
                        </Button>
                      ) : (
                        <Badge tone={isBooked ? "purple" : "green"}>
                          {isBooked ? (
                            <>
                              <UserCheck size={11} /> {label} · {slot.bookedByCandidateName}
                            </>
                          ) : (
                            <>Open · {label}</>
                          )}
                        </Badge>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

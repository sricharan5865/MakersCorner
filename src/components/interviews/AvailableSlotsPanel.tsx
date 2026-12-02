import { useState } from "react"
import { CalendarClock, CheckCircle2, Clock, UserCheck } from "lucide-react"
import {
  format12h,
  useInterviewCalendar,
} from "../../context/InterviewCalendarContext"
import { Badge, Button, Card } from "../ui"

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
  const [bookedToast, setBookedToast] = useState("")

  const totalOpen = availabilities.reduce(
    (sum, av) => sum + av.slots.filter((s) => s.status === "available").length,
    0,
  )

  const handleBook = (availabilityId: string, slotId: string, label: string) => {
    const ev = bookSlot(availabilityId, slotId, candidateInfo)
    if (ev) {
      const msg = `Booked ${label} with ${ev.panelMembers[0]}! Added to your calendar.`
      setBookedToast(msg)
      onSlotBooked?.(msg)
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

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {availabilities.map((av) => {
          const openCount = av.slots.filter((s) => s.status === "available").length
          const totalCount = av.slots.length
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

              <div className="flex flex-wrap gap-2">
                {av.slots.map((slot) => {
                  const label = `${format12h(slot.startTime)} – ${format12h(slot.endTime)}`
                  const isBooked = slot.status === "booked"
                  return (
                    <div key={slot.id}>
                      {mode === "candidate" ? (
                        <Button
                          variant={isBooked ? "ghost" : "secondary"}
                          disabled={isBooked}
                          onClick={() => handleBook(av.id, slot.id, label)}
                        >
                          {isBooked ? `Taken (${slot.bookedByCandidateName?.split(" ")[0] || "Booked"})` : `Book ${label}`}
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

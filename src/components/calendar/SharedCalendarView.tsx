import { useMemo, useState } from "react"
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  MessageSquareText,
  Users,
  Video,
} from "lucide-react"
import {
  useInterviewCalendar,
  type InterviewEvent,
} from "../../context/InterviewCalendarContext"
import { Badge, Button, Card } from "../ui"

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

interface SharedCalendarViewProps {
  portal: "employer" | "candidate" | "admin"
  orgFilter?: string
  onOpenFeedback: (event: InterviewEvent) => void
  onReschedule?: (event: InterviewEvent) => void
  onScheduleClick?: () => void
}

export function SharedCalendarView({
  portal,
  orgFilter = "All",
  onOpenFeedback,
  onReschedule,
  onScheduleClick,
}: SharedCalendarViewProps) {
  const { events, feedbacks } = useInterviewCalendar()
  const [viewMode, setViewMode] = useState<"month" | "week" | "day">("month")
  const [currentYear, setCurrentYear] = useState(2026)
  const [currentMonth, setCurrentMonth] = useState(10) // November 2026
  const [selectedDay, setSelectedDay] = useState(9)
  const [filterType, setFilterType] = useState<string>("all")

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (orgFilter !== "All" && ev.company !== orgFilter) return false
      if (filterType === "all") return true
      if (filterType === "completed") return ev.status === "Completed"
      return ev.type === filterType
    })
  }, [events, orgFilter, filterType])

  const eventsByDay = useMemo(() => {
    const map: Record<number, InterviewEvent[]> = {}
    filteredEvents.forEach((ev) => {
      if (ev.year === currentYear && ev.month === currentMonth) {
        if (!map[ev.day]) map[ev.day] = []
        map[ev.day].push(ev)
      }
    })
    return map
  }, [filteredEvents, currentYear, currentMonth])

  const selectedDayEvents = eventsByDay[selectedDay] || []

  const calendarCells = useMemo(() => {
    const firstDayOfWeek = new Date(currentYear, currentMonth, 1).getDay()
    const leadingBlanks = (firstDayOfWeek + 6) % 7
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate()
    const daysInPrev = new Date(currentYear, currentMonth, 0).getDate()

    const cells: { day: number; inMonth: boolean }[] = []
    for (let i = leadingBlanks - 1; i >= 0; i--) {
      cells.push({ day: daysInPrev - i, inMonth: false })
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ day: d, inMonth: true })
    }
    const total = cells.length <= 35 ? 35 : 42
    for (let d = 1; cells.length < total; d++) {
      cells.push({ day: d, inMonth: false })
    }
    return cells
  }, [currentYear, currentMonth])

  const weekDays = useMemo(() => {
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate()
    const start = Math.max(1, Math.min(selectedDay - 3, daysInMonth - 6))
    return Array.from({ length: 7 }, (_, i) => start + i)
  }, [currentYear, currentMonth, selectedDay])

  const prevMonth = () => {
    if (currentMonth === 0) {
      setCurrentMonth(11)
      setCurrentYear(currentYear - 1)
    } else {
      setCurrentMonth(currentMonth - 1)
    }
  }

  const nextMonth = () => {
    if (currentMonth === 11) {
      setCurrentMonth(0)
      setCurrentYear(currentYear + 1)
    } else {
      setCurrentMonth(currentMonth + 1)
    }
  }

  const downloadIcs = (ev: InterviewEvent) => {
    const dStr = `${ev.year}${String(ev.month + 1).padStart(2, "0")}${String(ev.day).padStart(2, "0")}`
    const startCompact = ev.startTime.replace(":", "") + "00"
    const endCompact = ev.endTime.replace(":", "") + "00"
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//TalentNetwork//Calendar//EN",
      "BEGIN:VEVENT",
      `SUMMARY:${ev.company}: ${ev.title} (${ev.candidateName})`,
      `DESCRIPTION:Panel: ${ev.panelMembers.join(", ")} | Link: ${ev.meetingLink}`,
      `LOCATION:${ev.meetingLink || ev.format}`,
      `DTSTART:${dStr}T${startCompact}`,
      `DTEND:${dStr}T${endCompact}`,
      "END:VEVENT",
      "END:VCALENDAR",
    ].join("\r\n")
    const blob = new Blob([ics], { type: "text/calendar;charset=utf-8" })
    const a = document.createElement("a")
    a.href = URL.createObjectURL(blob)
    a.download = `${ev.company.replace(/\s+/g, "_")}_${ev.roundType.replace(/\s+/g, "_")}.ics`
    a.click()
  }

  const googleCalUrl = (ev: InterviewEvent) => {
    const dStr = `${ev.year}${String(ev.month + 1).padStart(2, "0")}${String(ev.day).padStart(2, "0")}`
    const text = encodeURIComponent(`${ev.company}: ${ev.title}`)
    const details = encodeURIComponent(`Candidate: ${ev.candidateName}\nPanel: ${ev.panelMembers.join(", ")}\nLink: ${ev.meetingLink}`)
    return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${text}&dates=${dStr}T${ev.startTime.replace(":", "")}00/${dStr}T${ev.endTime.replace(":", "")}00&details=${details}`
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-gray-200">
        <div className="flex items-center gap-2 flex-wrap">
          <Button variant="secondary" onClick={prevMonth} aria-label="Previous month">
            <ChevronLeft size={16} />
          </Button>
          <Button variant="secondary" onClick={nextMonth} aria-label="Next month">
            <ChevronRight size={16} />
          </Button>
          <h2 className="text-base font-bold min-w-[140px] ml-1">
            {MONTH_NAMES[currentMonth]} {currentYear}
          </h2>
          <Button
            variant="ghost"
            onClick={() => {
              setCurrentYear(2026)
              setCurrentMonth(10)
              setSelectedDay(9)
            }}
          >
            Today (Nov 9)
          </Button>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {[
            { id: "all", label: "All" },
            { id: "interview", label: "Interviews" },
            { id: "prep", label: "Prep" },
            { id: "offer", label: "Offers" },
            { id: "completed", label: "Completed" },
          ].map((f) => (
            <Button
              key={f.id}
              variant={filterType === f.id ? "primary" : "secondary"}
              onClick={() => setFilterType(f.id)}
            >
              {f.label}
            </Button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          {(["month", "week", "day"] as const).map((vm) => (
            <Button
              key={vm}
              variant={viewMode === vm ? "primary" : "ghost"}
              onClick={() => setViewMode(vm)}
            >
              {vm[0].toUpperCase() + vm.slice(1)}
            </Button>
          ))}
        </div>
      </div>

      <div className="calendar-layout">
        <Card className="calendar-card p-4">
          {viewMode === "month" && (
            <div className="calendar-grid">
              {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
                <strong className="day-name" key={d}>
                  {d}
                </strong>
              ))}
              {calendarCells.map((cell, idx) => {
                const dayEvs = cell.inMonth ? eventsByDay[cell.day] || [] : []
                const isSelected = cell.inMonth && cell.day === selectedDay
                const isToday = cell.inMonth && currentMonth === 10 && cell.day === 9
                return (
                  <div
                    key={idx}
                    onClick={() => cell.inMonth && setSelectedDay(cell.day)}
                    className={`calendar-day cursor-pointer ${isToday ? "today" : ""} ${
                      isSelected ? "ring-2 ring-blue-500" : ""
                    } ${!cell.inMonth ? "opacity-40" : ""}`}
                  >
                    <span>{cell.day}</span>
                    {dayEvs.slice(0, 2).map((ev) => (
                      <button
                        type="button"
                        key={ev.id}
                        className={`event ${
                          ev.type === "prep"
                            ? "purple"
                            : ev.type === "offer"
                              ? "green"
                              : "blue"
                        }`}
                        onClick={(e) => {
                          e.stopPropagation()
                          setSelectedDay(ev.day)
                        }}
                      >
                        {ev.startTime} · {portal === "candidate" ? ev.company : ev.candidateName}
                      </button>
                    ))}
                    {dayEvs.length > 2 && (
                      <small className="text-[10px] font-semibold">
                        +{dayEvs.length - 2} more
                      </small>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {viewMode === "week" && (
            <div className="space-y-3">
              <h3 className="text-sm font-bold">
                Week of {MONTH_NAMES[currentMonth]} {weekDays[0]} – {weekDays[6]}, {currentYear}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-7 gap-2">
                {weekDays.map((d) => {
                  const dayEvs = eventsByDay[d] || []
                  return (
                    <div
                      key={d}
                      onClick={() => setSelectedDay(d)}
                      className={`p-2.5 rounded-xl border min-h-[140px] cursor-pointer ${
                        selectedDay === d ? "border-blue-500 bg-blue-50/40" : "border-gray-200"
                      }`}
                    >
                      <strong className="text-xs block mb-2">
                        {MONTH_NAMES[currentMonth].slice(0, 3)} {d}
                      </strong>
                      <div className="space-y-1.5">
                        {dayEvs.map((ev) => (
                          <div key={ev.id} className="p-1.5 rounded bg-blue-50 text-[11px]">
                            <strong className="block truncate">{ev.startTime}</strong>
                            <span className="truncate block">
                              {portal === "candidate" ? ev.company : ev.candidateName}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {viewMode === "day" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">
                  {MONTH_NAMES[currentMonth]} {selectedDay}, {currentYear}
                </h3>
                {onScheduleClick && (
                  <Button variant="secondary" onClick={onScheduleClick}>
                    + Schedule on this day
                  </Button>
                )}
              </div>
              {selectedDayEvents.length === 0 ? (
                <p className="text-sm text-gray-500 py-8 text-center">
                  No interviews scheduled on this day.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {selectedDayEvents.map((ev) => (
                    <div key={ev.id} className="p-3.5 rounded-xl border border-gray-200 flex items-center justify-between gap-3">
                      <div>
                        <strong className="text-sm block">{ev.title}</strong>
                        <small className="text-xs text-gray-500">
                          {ev.timeLabel} · {ev.candidateName} · {ev.company}
                        </small>
                      </div>
                      <Button variant="secondary" onClick={() => onOpenFeedback(ev)}>
                        <MessageSquareText size={14} /> Feedback
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Card>

        <aside className="interview-aside space-y-4">
          <Card className="p-4 space-y-3">
            <div className="card-head">
              <div>
                <h2>
                  {MONTH_NAMES[currentMonth].slice(0, 3)} {selectedDay} Agenda
                </h2>
                <p>{selectedDayEvents.length} scheduled item(s)</p>
              </div>
              <Badge tone="blue">
                <CalendarDays size={12} /> {selectedDayEvents.length}
              </Badge>
            </div>

            {selectedDayEvents.length === 0 ? (
              <p className="text-xs text-gray-500 py-4">
                Select a highlighted date on the calendar or schedule a new interview.
              </p>
            ) : (
              selectedDayEvents.map((ev) => {
                const evFeedbacks = feedbacks.filter((f) => f.interviewId === ev.id)
                return (
                  <div
                    key={ev.id}
                    className="p-3 rounded-xl border border-gray-200 space-y-2 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <strong className="text-sm block">{ev.title}</strong>
                        <span className="text-gray-600">
                          {ev.candidateName} · {ev.company} ({ev.role})
                        </span>
                      </div>
                      <Badge tone={ev.status === "Completed" ? "green" : "blue"}>
                        {ev.status}
                      </Badge>
                    </div>

                    <div className="flex flex-wrap gap-3 text-gray-600">
                      <span className="inline-flex items-center gap-1">
                        <Clock size={12} /> {ev.timeLabel}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Video size={12} /> {ev.format}
                      </span>
                    </div>

                    <div className="flex items-center gap-1 text-gray-600">
                      <Users size={12} />
                      <span>{ev.panelMembers.join(", ")}</span>
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Button variant="secondary" onClick={() => onOpenFeedback(ev)}>
                        <MessageSquareText size={13} />{" "}
                        {evFeedbacks.length > 0
                          ? `Feedback (${evFeedbacks.length})`
                          : portal === "candidate"
                            ? "Give / View Feedback"
                            : "Submit Scorecard"}
                      </Button>
                      {onReschedule && ev.status === "Scheduled" && (
                        <Button variant="ghost" onClick={() => onReschedule(ev)}>
                          Reschedule
                        </Button>
                      )}
                      <Button variant="ghost" onClick={() => downloadIcs(ev)} title="Download .ics">
                        <Download size={13} /> .ics
                      </Button>
                      <a
                        href={googleCalUrl(ev)}
                        target="_blank"
                        rel="noreferrer"
                        className="btn btn-ghost text-xs"
                      >
                        <ExternalLink size={13} /> Google
                      </a>
                    </div>
                  </div>
                )
              })
            )}
          </Card>
        </aside>
      </div>
    </div>
  )
}

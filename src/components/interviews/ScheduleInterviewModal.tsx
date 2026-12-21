import { useMemo, useState } from "react"
import { CalendarClock, CalendarPlus } from "lucide-react"
import { useAuth } from "../../context/AuthContext"
import { useAppState } from "../../context/AppStateContext"
import {
  format12h,
  minutesToTime,
  sliceTimeWindow,
  timeToMinutes,
  useInterviewCalendar,
} from "../../context/InterviewCalendarContext"
import { Badge, Button, Input, Modal, Select } from "../ui"

interface ScheduleInterviewModalProps {
  open: boolean
  onClose: () => void
  initialMode?: "direct" | "availability"
  portal: "employer" | "candidate" | "admin"
  onSuccess?: (msg: string) => void
}

export function ScheduleInterviewModal({
  open,
  onClose,
  initialMode = "direct",
  portal,
  onSuccess,
}: ScheduleInterviewModalProps) {
  const { user } = useAuth()
  const { candidatesList, candidateProfile } = useAppState()
  const { scheduleInterview, publishAvailability } = useInterviewCalendar()
  const [mode, setMode] = useState<"direct" | "availability">(initialMode)

  const callerName = user?.fullName?.trim() || ""
  const callerCandidateName = candidateProfile.fullName || user?.fullName || "Candidate"

  const toYmd = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
  const defaultTomorrow = toYmd(new Date(Date.now() + 86400000))
  const defaultDayAfter = toYmd(new Date(Date.now() + 2 * 86400000))

  // Direct schedule fields
  const [candidateId, setCandidateId] = useState(candidatesList[0]?.id || "")
  const [company, setCompany] = useState(user?.organizationName?.trim() || "Organization")
  const [role, setRole] = useState(
    portal === "candidate"
      ? candidateProfile.headline || "Interview Round"
      : candidatesList[0]?.role || "Candidate",
  )
  const [roundType, setRoundType] = useState("Portfolio Review")
  const [dateStr, setDateStr] = useState(defaultTomorrow)
  const [startTime, setStartTime] = useState("11:00")
  const [durationMins, setDurationMins] = useState<number>(45)
  const [format, setFormat] = useState("Google Meet Video Call")
  const [panel, setPanel] = useState(callerName)

  // Availability window fields
  const [interviewerName, setInterviewerName] = useState(callerName)
  const [interviewerRole, setInterviewerRole] = useState("")
  const [availDateStr, setAvailDateStr] = useState(defaultDayAfter)
  const [windowStart, setWindowStart] = useState("10:00")
  const [windowEnd, setWindowEnd] = useState("13:00")
  const [slotDurationMins, setSlotDurationMins] = useState<15 | 30 | 45 | 60 | 90>(45)

  const previewSlots = useMemo(
    () => sliceTimeWindow("preview", windowStart, windowEnd, slotDurationMins),
    [windowStart, windowEnd, slotDurationMins],
  )

  const parseYmd = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number)
    return { year: y || 2026, month: (m || 11) - 1, day: d || 15 }
  }

  const handleDirectSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const cand = candidatesList.find((c) => c.id === candidateId) || candidatesList[0]
    if (portal !== "candidate" && !cand) {
      onSuccess?.("Add a candidate to your talent pool before scheduling an interview.")
      return
    }
    const candidateName = portal === "candidate" ? callerCandidateName : cand.name
    const { year, month, day } = parseYmd(dateStr)
    const endTime = minutesToTime(timeToMinutes(startTime) + durationMins)
    const ev = scheduleInterview(
      {
        title:
          portal === "candidate"
            ? `${roundType} · ${company || "Self-scheduled"}`
            : `${roundType} · ${candidateName}`,
        candidateId: portal === "candidate" ? "" : cand.id,
        candidateName,
        company,
        role,
        roundType,
        year,
        month,
        day,
        startTime,
        endTime,
        durationMins,
        type: roundType === "AI Prep" ? "prep" : "interview",
        format,
        // Do not invent a Google Meet URL that does not exist (#106).
        meetingLink: "",
        panelMembers: panel.split(",").map((s) => s.trim()).filter(Boolean),
        status: "Scheduled",
      },
      (ok, err) => {
        if (!ok) {
          onSuccess?.(err || "Unable to schedule interview.")
          return
        }
        onSuccess?.(`Scheduled ${ev.title} for ${dateStr} at ${format12h(startTime)}.`)
        onClose()
      },
    )
  }

  const handleAvailabilitySubmit = (e: React.FormEvent) => {
    e.preventDefault()
    const { year, month, day } = parseYmd(availDateStr)
    const created = publishAvailability(
      {
        interviewerName: interviewerName.trim() || "Panel Interviewer",
        interviewerRole: interviewerRole.trim() || "Interviewer",
        company,
        roleTitle: role,
        roundType,
        year,
        month,
        day,
        windowStart,
        windowEnd,
        slotDurationMins,
        format,
      },
      (ok, err) => {
        if (!ok) {
          onSuccess?.(err || "Unable to publish availability.")
          return
        }
        onSuccess?.(
          `Published ${created.slots.length} bookable ${slotDurationMins}-min slots for ${created.interviewerName}.`,
        )
        onClose()
      },
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        portal === "candidate"
          ? "Schedule Session / Prep Block"
          : "Schedule Interview or Publish Free Time"
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={mode === "direct" ? "direct-schedule-form" : "availability-form"}
          >
            {mode === "direct" ? "Send Invitation" : `Publish ${previewSlots.length} Slots`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {portal !== "candidate" && (
          <div className="flex gap-2 p-1 rounded-xl bg-gray-100 border border-gray-200">
            <Button
              variant={mode === "direct" ? "primary" : "ghost"}
              className="flex-1"
              onClick={() => setMode("direct")}
            >
              <CalendarPlus size={14} /> Direct Schedule
            </Button>
            <Button
              variant={mode === "availability" ? "primary" : "ghost"}
              className="flex-1"
              onClick={() => setMode("availability")}
            >
              <CalendarClock size={14} /> Interviewer Free Time
            </Button>
          </div>
        )}

        {mode === "direct" ? (
          <form id="direct-schedule-form" onSubmit={handleDirectSubmit} className="form-grid">
            {portal !== "candidate" && (
              <label>
                Candidate
                <Select value={candidateId} onChange={(e) => setCandidateId(e.target.value)}>
                  {candidatesList.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.role})
                    </option>
                  ))}
                </Select>
              </label>
            )}
            <label>
              Company / Tenant
              <Input value={company} onChange={(e) => setCompany(e.target.value)} />
            </label>
            <label>
              Role
              <Input value={role} onChange={(e) => setRole(e.target.value)} />
            </label>
            <label>
              Round Type
              <Select value={roundType} onChange={(e) => setRoundType(e.target.value)}>
                <option>Portfolio Review</option>
                <option>Technical Architecture</option>
                <option>Hiring Manager</option>
                <option>Cultural &amp; Leadership</option>
                <option>AI Prep</option>
              </Select>
            </label>
            <label>
              Date
              <Input type="date" value={dateStr} onChange={(e) => setDateStr(e.target.value)} />
            </label>
            <label>
              Start Time
              <Input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </label>
            <label>
              Duration
              <Select
                value={durationMins}
                onChange={(e) => setDurationMins(Number(e.target.value))}
              >
                <option value={30}>30 minutes</option>
                <option value={45}>45 minutes</option>
                <option value={60}>60 minutes</option>
                <option value={90}>90 minutes</option>
              </Select>
            </label>
            <label>
              Format
              <Select value={format} onChange={(e) => setFormat(e.target.value)}>
                <option>Google Meet Video Call</option>
                <option>Microsoft Teams Video Call</option>
                <option>Zoom Video Call</option>
                <option>In-Person Studio</option>
              </Select>
            </label>
            <label className="span-2">
              Interview Panel
              <Input value={panel} onChange={(e) => setPanel(e.target.value)} />
            </label>
          </form>
        ) : (
          <form id="availability-form" onSubmit={handleAvailabilitySubmit} className="space-y-3">
            <div className="form-grid">
              <label>
                Interviewer Name
                <Input
                  value={interviewerName}
                  onChange={(e) => setInterviewerName(e.target.value)}
                />
              </label>
              <label>
                Interviewer Title
                <Input
                  value={interviewerRole}
                  onChange={(e) => setInterviewerRole(e.target.value)}
                />
              </label>
              <label>
                Company
                <Input value={company} onChange={(e) => setCompany(e.target.value)} />
              </label>
              <label>
                Target Role
                <Input value={role} onChange={(e) => setRole(e.target.value)} />
              </label>
              <label>
                Free Date
                <Input
                  type="date"
                  value={availDateStr}
                  onChange={(e) => setAvailDateStr(e.target.value)}
                />
              </label>
              <label>
                Time Required per Interview
                <Select
                  value={slotDurationMins}
                  onChange={(e) =>
                    setSlotDurationMins(Number(e.target.value) as 15 | 30 | 45 | 60 | 90)
                  }
                >
                  <option value={15}>15 minutes</option>
                  <option value={30}>30 minutes</option>
                  <option value={45}>45 minutes</option>
                  <option value={60}>60 minutes</option>
                  <option value={90}>90 minutes</option>
                </Select>
              </label>
              <label>
                Free From
                <Input
                  type="time"
                  value={windowStart}
                  onChange={(e) => setWindowStart(e.target.value)}
                />
              </label>
              <label>
                Free Until
                <Input
                  type="time"
                  value={windowEnd}
                  onChange={(e) => setWindowEnd(e.target.value)}
                />
              </label>
            </div>
            <div className="p-3 rounded-xl bg-gray-50 border border-gray-200 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <strong>Auto-Generated Bookable Slots</strong>
                <Badge tone="blue">{previewSlots.length} slots will be created</Badge>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {previewSlots.map((s) => (
                  <Badge key={s.id} tone="green">
                    {format12h(s.startTime)} – {format12h(s.endTime)}
                  </Badge>
                ))}
                {previewSlots.length === 0 && (
                  <span className="text-xs text-rose-600">
                    End time must allow at least one {slotDurationMins}-min slot.
                  </span>
                )}
              </div>
            </div>
          </form>
        )}
      </div>
    </Modal>
  )
}

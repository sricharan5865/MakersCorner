import { useEffect, useMemo, useRef, useState } from "react"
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

const TIMEZONE_OPTIONS: { value: string; label: string }[] = [
  { value: "America/New_York", label: "New York (ET)" },
  { value: "America/Chicago", label: "Chicago (CT)" },
  { value: "America/Denver", label: "Denver (MT)" },
  { value: "America/Los_Angeles", label: "Los Angeles (PT)" },
  { value: "Europe/London", label: "London (GMT/BST)" },
  { value: "Europe/Berlin", label: "Berlin (CET/CEST)" },
  { value: "Asia/Dubai", label: "Dubai (GST)" },
  { value: "Asia/Kolkata", label: "India (IST)" },
  { value: "Asia/Singapore", label: "Singapore (SGT)" },
  { value: "Asia/Tokyo", label: "Tokyo (JST)" },
  { value: "Australia/Sydney", label: "Sydney (AET)" },
  { value: "UTC", label: "UTC" },
]

function inferTimeZoneFromCity(city?: string): string {
  const c = (city || "").toLowerCase()
  if (!c) return ""
  if (/(india|bengaluru|bangalore|hyderabad|mumbai|delhi|chennai|pune|noida|gurgaon|gurugram|kolkata|ahmedabad|jaipur|kochi)/.test(c)) {
    return "Asia/Kolkata"
  }
  if (/(new york|nyc|brooklyn|manhattan|boston|philadelphia|miami|atlanta|washington|toronto|montreal)/.test(c)) {
    return "America/New_York"
  }
  if (/(chicago|austin|dallas|houston|minneapolis|nashville)/.test(c)) {
    return "America/Chicago"
  }
  if (/(denver|boulder|salt lake|phoenix)/.test(c)) {
    return "America/Denver"
  }
  if (/(san francisco|bay area|palo alto|seattle|los angeles|san diego|portland|vancouver)/.test(c)) {
    return "America/Los_Angeles"
  }
  if (/(london|manchester|edinburgh|dublin|\buk\b)/.test(c)) {
    return "Europe/London"
  }
  if (/(berlin|munich|paris|amsterdam|madrid|barcelona|rome|zurich|stockholm)/.test(c)) {
    return "Europe/Berlin"
  }
  if (/(dubai|abu dhabi|\buae\b)/.test(c)) {
    return "Asia/Dubai"
  }
  if (/singapore/.test(c)) {
    return "Asia/Singapore"
  }
  if (/(tokyo|osaka|japan)/.test(c)) {
    return "Asia/Tokyo"
  }
  if (/(sydney|melbourne|brisbane|australia)/.test(c)) {
    return "Australia/Sydney"
  }
  return ""
}

function getBrowserTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
  } catch {
    return "UTC"
  }
}

function wallClockToUtcMs(ymd: string, hm: string, timeZone: string): number | null {
  const [y, m, d] = ymd.split("-").map(Number)
  const [hh, mm] = hm.split(":").map(Number)
  if (![y, m, d, hh, mm].every(Number.isFinite)) return null
  const utcGuess = Date.UTC(y, m - 1, d, hh, mm, 0)
  try {
    const fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
    const parts = Object.fromEntries(fmt.formatToParts(new Date(utcGuess)).map((p) => [p.type, p.value]))
    const asUtc = Date.UTC(
      Number(parts.year),
      Number(parts.month) - 1,
      Number(parts.day),
      Number(parts.hour) % 24,
      Number(parts.minute),
      Number(parts.second),
    )
    return utcGuess - (asUtc - utcGuess)
  } catch {
    return null
  }
}

function formatDayAndTime(ms: number, timeZone: string): { dayKey: string; label: string } {
  const date = new Date(ms)
  const dayKey = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date)
  const label = new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date)
  return { dayKey, label }
}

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
  const { candidatesList, candidateProfile } = useAppState("candidates", "profile")
  const { events, scheduleInterview, publishAvailability } = useInterviewCalendar()
  const [mode, setMode] = useState<"direct" | "availability">(initialMode)
  useEffect(() => {
    if (open) setMode(initialMode)
  }, [open, initialMode])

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
  const [location, setLocation] = useState("")
  const [panel, setPanel] = useState(callerName)
  const isOnSiteFormat = /in[- ]?person|on[- ]?site|office|studio/i.test(format)
  const browserTz = useMemo(() => getBrowserTimeZone(), [])
  const [panelTimeZone, setPanelTimeZone] = useState(browserTz)
  const [candidateTimeZone, setCandidateTimeZone] = useState(
    () => inferTimeZoneFromCity(candidatesList[0]?.city) || browserTz,
  )
  // MC-067: Recurring weekly DST shift check against candidate's stated hours.
  const [checkRecurringDst, setCheckRecurringDst] = useState(false)
  const [candidateWindowStart, setCandidateWindowStart] = useState("09:00")
  const [candidateWindowEnd, setCandidateWindowEnd] = useState("17:00")

  // Availability window fields
  const [interviewerName, setInterviewerName] = useState(callerName)
  const [interviewerRole, setInterviewerRole] = useState("")
  const [availDateStr, setAvailDateStr] = useState(defaultDayAfter)
  const [windowStart, setWindowStart] = useState("10:00")
  const [windowEnd, setWindowEnd] = useState("13:00")
  const [slotDurationMins, setSlotDurationMins] = useState<15 | 30 | 45 | 60 | 90>(45)

  const touchedRef = useRef<Set<string>>(new Set())
  useEffect(() => {
    if (!open) {
      touchedRef.current.clear()
      return
    }
    const defaultRole =
      portal === "candidate"
        ? candidateProfile.headline || "Interview Round"
        : candidatesList[0]?.role || "Candidate"
    const defaultCompany = user?.organizationName?.trim() || "Organization"
    if (!touchedRef.current.has("candidateId") && candidatesList[0]?.id) {
      setCandidateId((prev) => prev || candidatesList[0].id)
    }
    if (!touchedRef.current.has("company") && user?.organizationName?.trim()) {
      setCompany(defaultCompany)
    }
    if (!touchedRef.current.has("role")) {
      setRole(defaultRole)
    }
    if (!touchedRef.current.has("panel") && callerName) {
      setPanel(callerName)
    }
    if (!touchedRef.current.has("interviewerName") && callerName) {
      setInterviewerName(callerName)
    }
    if (!touchedRef.current.has("candidateTimeZone")) {
      const selected = candidatesList.find((c) => c.id === candidateId) || candidatesList[0]
      setCandidateTimeZone(inferTimeZoneFromCity(selected?.city) || panelTimeZone)
    }
  }, [open, candidatesList, candidateId, candidateProfile, user, portal, callerName, panelTimeZone])

  const timezoneOptions = useMemo(() => {
    const known = new Set(TIMEZONE_OPTIONS.map((o) => o.value))
    const extras: { value: string; label: string }[] = []
    if (browserTz && !known.has(browserTz)) {
      extras.push({ value: browserTz, label: browserTz })
      known.add(browserTz)
    }
    if (candidateTimeZone && !known.has(candidateTimeZone)) {
      extras.push({ value: candidateTimeZone, label: candidateTimeZone })
    }
    return [...extras, ...TIMEZONE_OPTIONS]
  }, [browserTz, candidateTimeZone])

  const crossDayComparison = useMemo(() => {
    if (portal === "candidate" || !dateStr || !startTime || panelTimeZone === candidateTimeZone) {
      return null
    }
    const utcMs = wallClockToUtcMs(dateStr, startTime, panelTimeZone)
    if (utcMs === null) return null
    try {
      const panelLocal = formatDayAndTime(utcMs, panelTimeZone)
      const candidateLocal = formatDayAndTime(utcMs, candidateTimeZone)
      if (panelLocal.dayKey === candidateLocal.dayKey) return null
      return {
        panelLabel: panelLocal.label,
        candidateLabel: candidateLocal.label,
      }
    } catch {
      return null
    }
  }, [portal, dateStr, startTime, panelTimeZone, candidateTimeZone])

  // MC-065: Coordinator-only panel member conflict detection.
  const panelConflicts = useMemo(() => {
    if (portal === "candidate" || !dateStr || !startTime) return []
    const [y, m, d] = dateStr.split("-").map(Number)
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return []
    const proposedStart = timeToMinutes(startTime)
    const proposedEnd = proposedStart + durationMins
    const requestedPanel = panel
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    if (requestedPanel.length === 0) return []
    const requestedLower = requestedPanel.map((p) => ({ raw: p, lower: p.toLowerCase() }))

    const hits: { member: string; eventTitle: string; timeLabel: string }[] = []
    for (const ev of events) {
      if (ev.status === "Cancelled") continue
      if (ev.year !== y || ev.month !== m - 1 || ev.day !== d) continue
      const evStart = timeToMinutes(ev.startTime)
      const evEnd = timeToMinutes(ev.endTime)
      if (!(proposedStart < evEnd && evStart < proposedEnd)) continue
      const evPanelLower = (ev.panelMembers || []).map((p) => p.trim().toLowerCase())
      for (const member of requestedLower) {
        if (evPanelLower.includes(member.lower)) {
          hits.push({
            member: member.raw,
            eventTitle: ev.title,
            timeLabel: `${format12h(ev.startTime)} – ${format12h(ev.endTime)}`,
          })
        }
      }
    }
    return hits
  }, [portal, dateStr, startTime, durationMins, panel, events])

  // MC-067: Detect DST shifts over the next 12 weekly occurrences outside candidate's stated hours.
  const dstShiftWarnings = useMemo(() => {
    if (portal === "candidate" || !checkRecurringDst || !dateStr || !startTime) return []
    const [y, m, d] = dateStr.split("-").map(Number)
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return []
    const statedStartMins = timeToMinutes(candidateWindowStart)
    const statedEndMins = timeToMinutes(candidateWindowEnd)
    const fmtTime = (ms: number, tz: string) => {
      const parts = Object.fromEntries(
        new Intl.DateTimeFormat("en-US", {
          timeZone: tz,
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        })
          .formatToParts(new Date(ms))
          .map((p) => [p.type, p.value]),
      )
      const hh = Number(parts.hour) % 24
      const mm = Number(parts.minute)
      return { mins: hh * 60 + mm, hhmm: `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}` }
    }
    const baseEndTime = minutesToTime(timeToMinutes(startTime) + durationMins)
    const baseStartUtc = wallClockToUtcMs(dateStr, startTime, panelTimeZone)
    if (baseStartUtc === null) return []
    const week0CandidateStart = fmtTime(baseStartUtc, candidateTimeZone)

    const warnings: { date: string; candidateRange: string; shifted: boolean; outOfWindow: boolean }[] = []
    for (let w = 1; w <= 12; w++) {
      const dt = new Date(Date.UTC(y, m - 1, d + w * 7))
      const nextYmd = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`
      const startUtc = wallClockToUtcMs(nextYmd, startTime, panelTimeZone)
      const endUtc = wallClockToUtcMs(nextYmd, baseEndTime, panelTimeZone)
      if (startUtc === null || endUtc === null) continue
      const cStart = fmtTime(startUtc, candidateTimeZone)
      const cEnd = fmtTime(endUtc, candidateTimeZone)
      const shifted = cStart.mins !== week0CandidateStart.mins
      const outOfWindow = cStart.mins < statedStartMins || cEnd.mins > statedEndMins
      if (shifted || outOfWindow) {
        warnings.push({
          date: nextYmd,
          candidateRange: `${format12h(cStart.hhmm)} – ${format12h(cEnd.hhmm)}`,
          shifted,
          outOfWindow,
        })
      }
    }
    return warnings
  }, [portal, checkRecurringDst, dateStr, startTime, durationMins, panelTimeZone, candidateTimeZone, candidateWindowStart, candidateWindowEnd])

  const previewSlots = useMemo(
    () => sliceTimeWindow("preview", windowStart, windowEnd, slotDurationMins),
    [windowStart, windowEnd, slotDurationMins],
  )

  const parseYmd = (ymd: string) => {
    const [y, m, d] = ymd.split("-").map(Number)
    const now = new Date()
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d) || y < 1970 || m < 1 || m > 12 || d < 1 || d > 31) {
      return { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() }
    }
    return { year: y, month: m - 1, day: d }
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
        // For on-site interviews, pass an explicit user-provided location for travel-buffer checks (MC-063).
        meetingLink: isOnSiteFormat ? location.trim() : "",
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
    if (previewSlots.length === 0) {
      onSuccess?.("Choose a window long enough to fit at least one interview slot.")
      return
    }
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
                <Select value={candidateId} onChange={(e) => { touchedRef.current.add("candidateId"); setCandidateId(e.target.value) }}>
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
              <Input value={company} onChange={(e) => { touchedRef.current.add("company"); setCompany(e.target.value) }} />
            </label>
            <label>
              Role
              <Input value={role} onChange={(e) => { touchedRef.current.add("role"); setRole(e.target.value) }} />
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
            {isOnSiteFormat && (
              <label className="span-2">
                On-Site Location / Office Address
                <Input
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. HQ Building A, Floor 3 (30-min travel buffer applies across locations)"
                />
              </label>
            )}
            <label className="span-2">
              Interview Panel
              <Input value={panel} onChange={(e) => { touchedRef.current.add("panel"); setPanel(e.target.value) }} />
            </label>
            {portal !== "candidate" && (
              <>
                <label>
                  Panel Timezone
                  <Select
                    value={panelTimeZone}
                    onChange={(e) => {
                      touchedRef.current.add("panelTimeZone")
                      setPanelTimeZone(e.target.value)
                    }}
                  >
                    {timezoneOptions.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </Select>
                </label>
                <label>
                  Candidate Timezone
                  <Select
                    value={candidateTimeZone}
                    onChange={(e) => {
                      touchedRef.current.add("candidateTimeZone")
                      setCandidateTimeZone(e.target.value)
                    }}
                  >
                    {timezoneOptions.map((tz) => (
                      <option key={tz.value} value={tz.value}>
                        {tz.label}
                      </option>
                    ))}
                  </Select>
                </label>
              </>
            )}
            {crossDayComparison && (
              <div
                className="span-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                role="status"
                aria-live="polite"
              >
                <strong className="block mb-0.5">Different local day for candidate</strong>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    <span className="font-semibold">Panel:</span> {crossDayComparison.panelLabel}
                  </span>
                  <span>
                    <span className="font-semibold">Candidate:</span> {crossDayComparison.candidateLabel}
                  </span>
                </div>
              </div>
            )}

            {/* MC-065: Coordinator-only panel member conflict indicator */}
            {portal !== "candidate" && panelConflicts.length > 0 && (
              <div
                className="span-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-900 space-y-1"
                role="alert"
              >
                <strong className="block">Panel scheduling conflict (coordinator view)</strong>
                <ul className="list-disc pl-4 space-y-0.5">
                  {panelConflicts.map((hit, idx) => (
                    <li key={`${hit.member}-${hit.eventTitle}-${idx}`}>
                      <strong>{hit.member}</strong> is already booked in &ldquo;{hit.eventTitle}&rdquo; ({hit.timeLabel}).
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* MC-067: Detect daylight saving shifts outside candidate stated hours */}
            {portal !== "candidate" && (
              <div className="span-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs space-y-2">
                <label className="flex items-center gap-2 font-semibold text-gray-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={checkRecurringDst}
                    onChange={(e) => setCheckRecurringDst(e.target.checked)}
                  />
                  Check recurring weekly slot (next 12 weeks) for DST shifts
                </label>
                {checkRecurringDst && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <label>
                        Candidate window start
                        <Input
                          type="time"
                          value={candidateWindowStart}
                          onChange={(e) => setCandidateWindowStart(e.target.value)}
                        />
                      </label>
                      <label>
                        Candidate window end
                        <Input
                          type="time"
                          value={candidateWindowEnd}
                          onChange={(e) => setCandidateWindowEnd(e.target.value)}
                        />
                      </label>
                    </div>
                    {dstShiftWarnings.length > 0 ? (
                      <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-2 text-amber-900 space-y-1">
                        <strong className="block">
                          DST shift / window warning ({dstShiftWarnings.length} week(s) affected)
                        </strong>
                        <ul className="list-disc pl-4 space-y-0.5">
                          {dstShiftWarnings.slice(0, 4).map((w) => (
                            <li key={w.date}>
                              {w.date}: shifts to <strong>{w.candidateRange}</strong> candidate time
                              {w.outOfWindow
                                ? ` (outside stated ${format12h(candidateWindowStart)} – ${format12h(candidateWindowEnd)})`
                                : " (DST offset change)"}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <p className="text-emerald-700">
                        All 12 weekly occurrences stay within {format12h(candidateWindowStart)} – {format12h(candidateWindowEnd)} candidate time.
                      </p>
                    )}
                  </>
                )}
              </div>
            )}
          </form>
        ) : (
          <form id="availability-form" onSubmit={handleAvailabilitySubmit} className="space-y-3">
            <div className="form-grid">
              <label>
                Interviewer Name
                <Input
                  value={interviewerName}
                  onChange={(e) => { touchedRef.current.add("interviewerName"); setInterviewerName(e.target.value) }}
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
                <Input value={company} onChange={(e) => { touchedRef.current.add("company"); setCompany(e.target.value) }} />
              </label>
              <label>
                Target Role
                <Input value={role} onChange={(e) => { touchedRef.current.add("role"); setRole(e.target.value) }} />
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

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useAuth } from "./AuthContext"

export interface InterviewEvent {
  id: string
  title: string
  candidateId: string
  candidateName: string
  company: string
  role: string
  roundType: string
  year: number
  month: number // 0-indexed (10 = November)
  day: number
  startTime: string // HH:mm 24h or display
  endTime: string
  timeLabel: string
  durationMins: number
  type: "interview" | "prep" | "offer" | "deadline"
  format: string
  meetingLink: string
  panelMembers: string[]
  status: "Scheduled" | "Completed" | "Pending Reschedule" | "Cancelled"
  applicationId?: string
  slotId?: string
  availabilityId?: string
  notes?: string
  guidePoints?: string[]
}

export interface TimeSlot {
  id: string
  availabilityId: string
  startTime: string
  endTime: string
  status: "available" | "booked"
  bookedByCandidateId?: string
  bookedByCandidateName?: string
}

export interface InterviewerAvailability {
  id: string
  organizationId?: string
  interviewerName: string
  interviewerRole: string
  company: string
  roleTitle: string
  roundType: string
  year: number
  month: number // 0-indexed
  day: number
  windowStart: string // "10:00"
  windowEnd: string // "13:00"
  slotDurationMins: 15 | 30 | 45 | 60 | 90
  format: string
  slots: TimeSlot[]
}

export interface InterviewFeedback {
  id: string
  interviewId: string
  reviewerName: string
  reviewerRole: "Employer" | "Interviewer" | "Admin" | "Candidate"
  ratings: {
    technical: number
    problemSolving: number
    communication: number
    cultureFit: number
  }
  recommendation: "Strong Hire" | "Hire" | "Hold" | "No Hire" | "Pending"
  strengths: string
  concerns: string
  summary: string
  sharedWithCandidate: boolean
  submittedAt: string
}

const STORAGE_KEY = "tn-interview-calendar-v1"
import { getToken as getAuthToken } from "../lib/authToken"

interface ApiResult<T> {
  data: T | null
  error: string | null
}

async function apiRequest<T>(
  path: string,
  options: RequestInit = {},
): Promise<ApiResult<T>> {
  const token = getAuthToken()
  try {
    const res = await fetch(path, {
      ...options,
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(options.headers || {}),
      },
    })
    const rawText = await res.text()
    if (!res.ok) {
      let message = `Request failed (HTTP ${res.status})`
      try {
        const body = rawText ? (JSON.parse(rawText) as { error?: string }) : {}
        if (body?.error) message = body.error
      } catch {
        // ignore
      }
      return { data: null, error: message }
    }
    if (!rawText) return { data: {} as T, error: null }
    return { data: JSON.parse(rawText) as T, error: null }
  } catch (err) {
    return {
      data: null,
      error: err instanceof Error ? err.message : "Network error",
    }
  }
}

function mapApiStatus(status: string): InterviewEvent["status"] {
  const s = status.toUpperCase()
  if (s === "COMPLETED") return "Completed"
  if (s === "PENDING_RESCHEDULE") return "Pending Reschedule"
  if (s === "CANCELLED") return "Cancelled"
  return "Scheduled"
}

function mapApiRecommendation(rec?: string | null): InterviewFeedback["recommendation"] {
  const r = (rec || "").toUpperCase()
  if (r === "STRONG_HIRE") return "Strong Hire"
  if (r === "HIRE") return "Hire"
  if (r === "HOLD") return "Hold"
  if (r === "NO_HIRE") return "No Hire"
  // A missing verdict used to be displayed as "Hire" (#95).
  return "Pending"
}

function mapApiRole(role: string): InterviewFeedback["reviewerRole"] {
  const r = role.toLowerCase()
  if (r === "candidate") return "Candidate"
  if (r === "admin" || r === "super_admin" || r === "company_admin") return "Admin"
  if (r === "employer" || r === "recruiter" || r === "hiring_manager") return "Employer"
  return "Interviewer"
}

interface ApiTimeSlot {
  id: string
  availabilityId: string
  startTime: string
  endTime: string
  status: string
  bookedByCandidateId?: string | null
  bookedByCandidateName?: string | null
}

interface ApiAvailability {
  id: string
  organizationId?: string
  interviewerName: string
  roleTitle: string
  roundType: string
  date: string
  windowStart: string
  windowEnd: string
  slotDurationMins: number
  format: string
  organization?: { name: string } | null
  interviewer?: { role: string } | null
  slots: ApiTimeSlot[]
}

interface ApiInterview {
  id: string
  candidateId?: string | null
  applicationId?: string | null
  slotId?: string | null
  slot?: { id: string; availabilityId: string } | null
  title: string
  candidateName: string
  company: string
  role: string
  roundType: string
  scheduledAt: string
  durationMins: number
  format: string
  meetingLink: string
  panelMembers: string[]
  status: string
  notes: string
}

interface ApiFeedback {
  id: string
  interviewId: string
  reviewerName: string
  reviewerRole: string
  technicalScore: number
  problemSolvingScore: number
  communicationScore: number
  cultureScore: number
  recommendation?: string | null
  strengths: string
  concerns: string
  summary: string
  sharedWithCandidate: boolean
  submittedAt: string
}

function getLocalTzShort(): string {
  try {
    const parts = Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(new Date())
    return parts.find((p) => p.type === "timeZoneName")?.value || "Local"
  } catch {
    return "Local"
  }
}

function toInterviewEvent(item: ApiInterview): InterviewEvent {
  const dt = new Date(item.scheduledAt)
  const startH = String(dt.getHours()).padStart(2, "0")
  const startM = String(dt.getMinutes()).padStart(2, "0")
  const startTime = `${startH}:${startM}`
  const endTime = minutesToTime(timeToMinutes(startTime) + (item.durationMins || 45))
  const tz = getLocalTzShort()
  return {
    id: item.id,
    title: item.title,
    candidateId: item.candidateId || "",
    candidateName: item.candidateName,
    company: item.company,
    role: item.role,
    roundType: item.roundType,
    year: dt.getFullYear(),
    month: dt.getMonth(),
    day: dt.getDate(),
    startTime,
    endTime,
    timeLabel: `${format12h(startTime)} – ${format12h(endTime)} ${tz}`,
    durationMins: item.durationMins,
    type: item.roundType.toLowerCase().includes("offer") ? "offer" : "interview",
    format: item.format,
    meetingLink: item.meetingLink,
    panelMembers: item.panelMembers || [],
    status: mapApiStatus(item.status),
    // The link was sent to the server but never mapped back, so it vanished
    // after a sync (#91).
    applicationId: item.applicationId || undefined,
    slotId: item.slotId || undefined,
    availabilityId: item.slot?.availabilityId || undefined,
    notes: item.notes || undefined,
  }
}

function toAvailability(item: ApiAvailability): InterviewerAvailability {
  const now = new Date()
  const [y, m, d] = item.date.split("-").map(Number)
  return {
    id: item.id,
    organizationId: item.organizationId,
    interviewerName: item.interviewerName,
    interviewerRole: item.interviewer?.role || "Interviewer",
    company: item.organization?.name || "Organization",
    roleTitle: item.roleTitle,
    roundType: item.roundType,
    year: y || now.getFullYear(),
    month: (m ? m - 1 : now.getMonth()),
    day: d || now.getDate(),
    windowStart: item.windowStart,
    windowEnd: item.windowEnd,
    slotDurationMins: ([15, 30, 45, 60, 90].includes(item.slotDurationMins)
      ? item.slotDurationMins
      : 45) as InterviewerAvailability["slotDurationMins"],
    format: item.format,
    slots: (item.slots || []).map((s) => ({
      id: s.id,
      availabilityId: s.availabilityId,
      startTime: s.startTime,
      endTime: s.endTime,
      status: s.status.toUpperCase() === "BOOKED" ? "booked" : "available",
      bookedByCandidateId: s.bookedByCandidateId || undefined,
      bookedByCandidateName: s.bookedByCandidateName || undefined,
    })),
  }
}

function toFeedback(item: ApiFeedback): InterviewFeedback {
  return {
    id: item.id,
    interviewId: item.interviewId,
    reviewerName: item.reviewerName,
    reviewerRole: mapApiRole(item.reviewerRole),
    ratings: {
      // Scores are nullable in the database; copying null into a number field
      // rendered as blank cells (#93).
      technical: item.technicalScore ?? 0,
      problemSolving: item.problemSolvingScore ?? 0,
      communication: item.communicationScore ?? 0,
      cultureFit: item.cultureScore ?? 0,
    },
    recommendation: mapApiRecommendation(item.recommendation),
    strengths: item.strengths,
    concerns: item.concerns,
    summary: item.summary,
    sharedWithCandidate: item.sharedWithCandidate,
    submittedAt: new Date(item.submittedAt).toLocaleDateString("en-IN", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
  }
}

export function timeToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number)
  return (h || 0) * 60 + (m || 0)
}

export function minutesToTime(mins: number): string {
  // No % 24: 23:30 + 60 minutes ends at 24:30, not 00:30 (#58).
  const safe = Math.max(0, Math.floor(mins))
  const h = Math.floor(safe / 60)
  const m = safe % 60
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`
}

export function format12h(hhmm: string): string {
  const [hRaw, mRaw] = hhmm.split(":").map(Number)
  // `?? 10` does not catch NaN from an empty string, which produced
  // "NaN:NaN" (#94).
  const h = Number.isFinite(hRaw) ? hRaw : 10
  const m = Number.isFinite(mRaw) ? mRaw : 0
  const suffix = h >= 12 ? "PM" : "AM"
  const h12 = h % 12 === 0 ? 12 : h % 12
  return `${String(h12).padStart(2, "0")}:${String(m).padStart(2, "0")} ${suffix}`
}

export function sliceTimeWindow(
  availabilityId: string,
  windowStart: string,
  windowEnd: string,
  slotDurationMins: number,
): TimeSlot[] {
  const startM = timeToMinutes(windowStart)
  const endM = timeToMinutes(windowEnd)
  if (endM <= startM || slotDurationMins <= 0) return []
  const slots: TimeSlot[] = []
  let cursor = startM
  let idx = 1
  while (cursor + slotDurationMins <= endM) {
    const s = minutesToTime(cursor)
    const e = minutesToTime(cursor + slotDurationMins)
    slots.push({
      id: `${availabilityId}-slot-${idx++}`,
      availabilityId,
      startTime: s,
      endTime: e,
      status: "available",
    })
    cursor += slotDurationMins
  }
  return slots
}

const initialEvents: InterviewEvent[] = []

const initialAvailabilities: InterviewerAvailability[] = []

const initialFeedbacks: InterviewFeedback[] = []

interface InterviewCalendarContextValue {
  events: InterviewEvent[]
  availabilities: InterviewerAvailability[]
  feedbacks: InterviewFeedback[]
  scheduleInterview: (
    payload: Omit<InterviewEvent, "id" | "timeLabel">,
    onSettled?: (ok: boolean, error?: string) => void,
  ) => InterviewEvent
  updateInterviewStatus: (
    id: string,
    status: InterviewEvent["status"],
    reschedulePatch?: Partial<Pick<InterviewEvent, "year" | "month" | "day" | "startTime" | "endTime" | "timeLabel" | "notes">>,
  ) => void
  publishAvailability: (
    payload: Omit<InterviewerAvailability, "id" | "slots">,
    onSettled?: (ok: boolean, error?: string) => void,
  ) => InterviewerAvailability
  bookSlot: (
    availabilityId: string,
    slotId: string,
    candidate: { id: string; name: string },
    applicationId: string,
  ) => Promise<InterviewEvent>
  releaseSlot: (slotId: string) => void
  submitFeedback: (
    payload: Omit<InterviewFeedback, "id" | "submittedAt">,
    onSettled?: (ok: boolean, error?: string) => void,
  ) => InterviewFeedback
}

const InterviewCalendarContext = createContext<InterviewCalendarContextValue | null>(null)

function readValidatedArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

export function InterviewCalendarProvider({ children }: { children: ReactNode }) {
  const { user, token } = useAuth()
  const prevUserIdRef = useRef<string | null | undefined>(user?.id)
  const [feedRevision, setFeedRevision] = useState(0)
  useEffect(() => {
    const refresh = () => setFeedRevision(value => value + 1)
    window.addEventListener("portal-data-changed", refresh)
    return () => window.removeEventListener("portal-data-changed", refresh)
  }, [])
  const scopePrefix = user?.id ? `${STORAGE_KEY}-${user.id}` : null
  // Guards the write effects below: on a user switch they run once with the
  // new storage key and the previous user's arrays, which used to overwrite
  // the new user's cache with someone else's interviews (#89).
  const hydratedScopeRef = useRef<string | null>(scopePrefix)

  const [events, setEvents] = useState<InterviewEvent[]>(() =>
    scopePrefix ? readValidatedArray<InterviewEvent>(`${scopePrefix}-events`) : initialEvents,
  )

  const [availabilities, setAvailabilities] = useState<InterviewerAvailability[]>(() =>
    scopePrefix ? readValidatedArray<InterviewerAvailability>(`${scopePrefix}-avails`) : initialAvailabilities,
  )

  const [feedbacks, setFeedbacks] = useState<InterviewFeedback[]>(() =>
    scopePrefix ? readValidatedArray<InterviewFeedback>(`${scopePrefix}-feedbacks`) : initialFeedbacks,
  )

  useEffect(() => {
    if (!scopePrefix || hydratedScopeRef.current !== scopePrefix) return
    try {
      localStorage.setItem(`${scopePrefix}-events`, JSON.stringify(events))
    } catch { /* ignore */ }
  }, [events, scopePrefix])

  useEffect(() => {
    if (!scopePrefix || hydratedScopeRef.current !== scopePrefix) return
    try {
      localStorage.setItem(`${scopePrefix}-avails`, JSON.stringify(availabilities))
    } catch { /* ignore */ }
  }, [availabilities, scopePrefix])

  useEffect(() => {
    if (!scopePrefix || hydratedScopeRef.current !== scopePrefix) return
    try {
      localStorage.setItem(`${scopePrefix}-feedbacks`, JSON.stringify(feedbacks))
    } catch { /* ignore */ }
  }, [feedbacks, scopePrefix])

  useEffect(() => {
    let active = true
    const switchedUser = prevUserIdRef.current !== user?.id
    prevUserIdRef.current = user?.id

    if (switchedUser) {
      hydratedScopeRef.current = scopePrefix
      if (scopePrefix) {
        setEvents(readValidatedArray<InterviewEvent>(`${scopePrefix}-events`))
        setAvailabilities(readValidatedArray<InterviewerAvailability>(`${scopePrefix}-avails`))
        setFeedbacks(readValidatedArray<InterviewFeedback>(`${scopePrefix}-feedbacks`))
      } else {
        setEvents(initialEvents)
        setAvailabilities(initialAvailabilities)
        setFeedbacks(initialFeedbacks)
      }
    }

    if (!user) {
      return () => {
        active = false
      }
    }

    void (async () => {
      const res = await apiRequest<{
        interviews?: ApiInterview[]
        availabilities?: ApiAvailability[]
        feedbacks?: ApiFeedback[]
      }>("/api/interviews")
      if (!active || !res.data) return
      const data = res.data
      if (Array.isArray(data.interviews)) {
        setEvents(data.interviews.map(toInterviewEvent))
      }
      if (Array.isArray(data.availabilities)) {
        setAvailabilities(data.availabilities.map(toAvailability))
      }
      if (Array.isArray(data.feedbacks)) {
        setFeedbacks(data.feedbacks.map(toFeedback))
      }
    })()
    return () => {
      active = false
    }
    // scopePrefix was missing from the deps, leaving a stale storage scope (#90).
  }, [user?.id, token, scopePrefix, feedRevision])

  const scheduleInterview: InterviewCalendarContextValue["scheduleInterview"] = (payload, onSettled) => {
    const tempId = `int-${Date.now()}`
    const tz = getLocalTzShort()
    const created: InterviewEvent = {
      ...payload,
      id: tempId,
      timeLabel: `${format12h(payload.startTime)} – ${format12h(payload.endTime)} ${tz}`,
    }
    setEvents((prev) => [created, ...prev])

    const dateStr = `${payload.year}-${String(payload.month + 1).padStart(2, "0")}-${String(payload.day).padStart(2, "0")}`
    void apiRequest<{ interview?: ApiInterview }>("/api/interviews", {
      method: "POST",
      body: JSON.stringify({
        title: payload.title,
        candidateName: payload.candidateName,
        company: payload.company,
        role: payload.role,
        roundType: payload.roundType,
        date: dateStr,
        startTime: payload.startTime,
        durationMins: payload.durationMins,
        format: payload.format,
        meetingLink: payload.meetingLink,
        panelMembers: payload.panelMembers,
        notes: payload.notes || "",
        ...(payload.applicationId ? { applicationId: payload.applicationId } : {}),
        ...(payload.candidateId ? { candidateId: payload.candidateId } : {}),
      }),
    }).then((res) => {
      if (res.data?.interview) {
        const mapped = toInterviewEvent(res.data.interview)
        setEvents((prev) => prev.map((ev) => (ev.id === tempId ? mapped : ev)))
        onSettled?.(true)
      } else {
        setEvents((prev) => prev.filter((ev) => ev.id !== tempId))
        onSettled?.(false, res.error || "Unable to schedule interview")
      }
    })

    return created
  }

  const releaseSlot = (slotId: string, syncWithServer = true) => {
    setAvailabilities((prev) =>
      prev.map((av) => ({
        ...av,
        slots: av.slots.map((s) =>
          s.id === slotId
            ? { ...s, status: "available", bookedByCandidateId: undefined, bookedByCandidateName: undefined }
            : s,
        ),
      })),
    )
    if (!syncWithServer) return
    // Re-sync with the server so a client-only release cannot drift from the
    // authoritative slot state (#92).
    void apiRequest<{ availabilities?: ApiAvailability[] }>("/api/interviews").then(
      (sync) => {
        if (Array.isArray(sync.data?.availabilities)) {
          setAvailabilities(sync.data.availabilities.map(toAvailability))
        }
      },
    )
  }

  const updateInterviewStatus: InterviewCalendarContextValue["updateInterviewStatus"] = (
    id,
    status,
    reschedulePatch,
  ) => {
    const target = events.find((e) => e.id === id)
    // Optimistically free locally without racing a GET ahead of the PATCH below.
    if (status === "Cancelled" && target?.slotId) {
      releaseSlot(target.slotId, false)
    }
    setEvents((prev) =>
      prev.map((e) => (e.id === id ? { ...e, status, ...reschedulePatch } : e)),
    )

    const scheduledAt =
      reschedulePatch?.year !== undefined &&
      reschedulePatch?.month !== undefined &&
      reschedulePatch?.day !== undefined
        ? (() => {
            const [hh, mm] = (reschedulePatch.startTime || target?.startTime || "10:00")
              .split(":")
              .map(Number)
            return new Date(
              reschedulePatch.year,
              reschedulePatch.month,
              reschedulePatch.day,
              Number.isFinite(hh) ? hh : 10,
              Number.isFinite(mm) ? mm : 0,
              0,
            ).toISOString()
          })()
        : undefined

    void apiRequest(`/api/interviews/${encodeURIComponent(id)}/status`, {
      method: "PATCH",
      body: JSON.stringify({
        status,
        ...(scheduledAt ? { scheduledAt } : {}),
        ...(reschedulePatch?.notes !== undefined ? { notes: reschedulePatch.notes } : {}),
      }),
    }).then((res) => {
      if (res.error && target) {
        setEvents((prev) => prev.map((e) => (e.id === id ? target : e)))
      }
      if (status === "Cancelled" && target?.slotId) {
        void apiRequest<{ availabilities?: ApiAvailability[] }>("/api/interviews").then((sync) => {
          if (Array.isArray(sync.data?.availabilities)) {
            setAvailabilities(sync.data.availabilities.map(toAvailability))
          }
        })
      }
    })
  }

  const publishAvailability: InterviewCalendarContextValue["publishAvailability"] = (payload, onSettled) => {
    const tempId = `avail-${Date.now()}`
    const slots = sliceTimeWindow(
      tempId,
      payload.windowStart,
      payload.windowEnd,
      payload.slotDurationMins,
    )
    const created: InterviewerAvailability = {
      ...payload,
      id: tempId,
      slots,
    }
    setAvailabilities((prev) => [created, ...prev])

    const dateStr = `${payload.year}-${String(payload.month + 1).padStart(2, "0")}-${String(payload.day).padStart(2, "0")}`
    void apiRequest<{ availability?: ApiAvailability }>("/api/interviews/availability", {
      method: "POST",
      body: JSON.stringify({
        interviewerName: payload.interviewerName,
        roleTitle: payload.roleTitle,
        roundType: payload.roundType,
        date: dateStr,
        windowStart: payload.windowStart,
        windowEnd: payload.windowEnd,
        slotDurationMins: payload.slotDurationMins,
        format: payload.format,
      }),
    }).then((res) => {
      if (res.data?.availability) {
        const mapped = toAvailability(res.data.availability)
        setAvailabilities((prev) => prev.map((a) => (a.id === tempId ? mapped : a)))
        onSettled?.(true)
      } else {
        setAvailabilities((prev) => prev.filter((a) => a.id !== tempId))
        onSettled?.(false, res.error || "Unable to publish availability")
      }
    })

    return created
  }

  const bookSlot: InterviewCalendarContextValue["bookSlot"] = async (
    availabilityId,
    slotId,
    candidate,
    applicationId,
  ) => {
    const availability = availabilities.find((item) => item.id === availabilityId)
    const slot = availability?.slots.find((item) => item.id === slotId)
    if (!availability || !slot || slot.status === "booked") {
      throw new Error("This slot is no longer available. Please refresh the calendar.")
    }

    const result = await apiRequest<{ interview?: ApiInterview }>("/api/interviews/book-slot", {
      method: "POST",
      body: JSON.stringify({ slotId, applicationId, candidateName: candidate.name }),
    })
    if (!result.data?.interview) throw new Error(result.error || "Could not book this slot.")

    const event = toInterviewEvent(result.data.interview)
    setEvents((prev) => [event, ...prev.filter((item) => item.id !== event.id)])
    setAvailabilities((prev) => prev.map((item) => item.id !== availabilityId ? item : {
      ...item,
      slots: item.slots.map((current) => current.id !== slotId ? current : {
        ...current,
        status: "booked",
        bookedByCandidateId: event.candidateId,
        bookedByCandidateName: candidate.name,
      }),
    }))
    return event
  }

  const submitFeedback: InterviewCalendarContextValue["submitFeedback"] = (payload, onSettled) => {
    const tempId = `fb-${Date.now()}`
    const created: InterviewFeedback = {
      ...payload,
      id: tempId,
      submittedAt: new Date().toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }),
    }
    setFeedbacks((prev) => [created, ...prev])
    const previousStatus = events.find((ev) => ev.id === payload.interviewId)?.status
    if (payload.reviewerRole !== "Candidate") {
      setEvents((prev) =>
        prev.map((ev) =>
          ev.id === payload.interviewId ? { ...ev, status: "Completed" } : ev,
        ),
      )
    }

    void apiRequest<{ feedback?: ApiFeedback }>(
      `/api/interviews/${encodeURIComponent(payload.interviewId)}/feedback`,
      {
        method: "POST",
        body: JSON.stringify({
          technical: payload.ratings.technical,
          problemSolving: payload.ratings.problemSolving,
          communication: payload.ratings.communication,
          culture: payload.ratings.cultureFit,
          recommendation:
            payload.recommendation === "Pending"
              ? undefined
              : payload.recommendation,
          strengths: payload.strengths,
          concerns: payload.concerns,
          summary: payload.summary,
          sharedWithCandidate: payload.sharedWithCandidate,
        }),
      },
    ).then((res) => {
      if (res.data?.feedback) {
        const mapped = toFeedback(res.data.feedback)
        setFeedbacks((prev) => prev.map((fb) => (fb.id === tempId ? mapped : fb)))
        onSettled?.(true)
      } else {
        setFeedbacks((prev) => prev.filter((fb) => fb.id !== tempId))
        if (payload.reviewerRole !== "Candidate" && previousStatus) {
          setEvents((prev) =>
            prev.map((ev) =>
              ev.id === payload.interviewId ? { ...ev, status: previousStatus } : ev,
            ),
          )
        }
        onSettled?.(false, res.error || "Unable to save feedback")
      }
    })

    return created
  }

  return (
    <InterviewCalendarContext.Provider
      value={{
        events,
        availabilities,
        feedbacks,
        scheduleInterview,
        updateInterviewStatus,
        publishAvailability,
        bookSlot,
        releaseSlot,
        submitFeedback,
      }}
    >
      {children}
    </InterviewCalendarContext.Provider>
  )
}

export function useInterviewCalendar() {
  const ctx = useContext(InterviewCalendarContext)
  if (!ctx) {
    throw new Error("useInterviewCalendar must be used inside InterviewCalendarProvider")
  }
  return ctx
}

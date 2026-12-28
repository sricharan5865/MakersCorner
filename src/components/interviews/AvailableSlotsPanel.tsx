import { useEffect, useState } from "react"
import { CalendarClock, CheckCircle2, Clock, UserCheck, X } from "lucide-react"
import {
  format12h,
  useInterviewCalendar,
} from "../../context/InterviewCalendarContext"
import { Badge, Button, Card, Input } from "../ui"
import { useAppState } from "../../context/AppStateContext"

const HOLD_DURATION_SECONDS = 5 * 60
const PREFS_STORAGE_KEY = "mc_slot_preferences_v1"
const RESCHEDULES_STORAGE_KEY = "mc_reschedule_proposals_v1"
const EXCHANGES_STORAGE_KEY = "mc_assignment_exchanges_v1"

// MC-069: Interviewer assignment exchanges with equally qualified colleagues (local-only).
interface AssignmentExchange {
  id: string
  availabilityId: string
  slotId: string
  slotLabel: string
  currentInterviewer: string
  replacementInterviewer: string
  qualificationLevel: string
  qualifiedConfirmed: boolean
  feedbackTaskOwner: string
  status: "pending" | "approved" | "declined"
  updatedAt: string
}

// MC-070: Atomic provisional hold across consecutive multi-round interview slots.
interface MultiRoundHold {
  roundsRequested: number
  slots: Array<{ availabilityId: string; slotId: string; label: string; interviewerName: string }>
  expiresAt: number
}

interface RankedSlotRef {
  rank: number
  availabilityId: string
  slotId: string
  label: string
  interviewerName: string
}

interface CandidateRankedSubmission {
  id: string
  candidateId: string
  candidateName: string
  applicationId: string
  submittedAt: string
  choices: RankedSlotRef[]
}

interface RescheduleProposal {
  id: string
  originalAvailabilityId: string
  originalSlotId: string
  originalLabel: string
  candidateId: string
  candidateName: string
  proposedAvailabilityId: string
  proposedSlotId: string
  proposedLabel: string
  status: "pending" | "accepted" | "declined_with_counter" | "resolved"
  counterAvailabilityId?: string
  counterSlotId?: string
  counterLabel?: string
  updatedAt: string
}

function loadJsonArray<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return []
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as T[]) : []
  } catch {
    return []
  }
}

function saveJsonArray<T>(key: string, items: T[]) {
  try {
    localStorage.setItem(key, JSON.stringify(items))
  } catch {
    // Ignore storage errors
  }
}

interface HeldSlotState {
  availabilityId: string
  slotId: string
  label: string
  interviewerName: string
  applicationId: string
  expiresAt: number
}

function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds)
  const m = Math.floor(safe / 60)
  const s = safe % 60
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
}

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
  const { applicationsList } = useAppState(...(mode === "candidate" ? ["applications"] as const : []))
  const [bookedToast, setBookedToast] = useState("")
  const [bookingError, setBookingError] = useState("")
  const [bookingSlotId, setBookingSlotId] = useState("")
  const [selectedApplications, setSelectedApplications] = useState<Record<string, string>>({})
  const [heldSlot, setHeldSlot] = useState<HeldSlotState | null>(null)
  const [nowMs, setNowMs] = useState(() => Date.now())
  // MC-064: Ranked 3-slot preferences (local-only).
  const [draftChoices, setDraftChoices] = useState<Omit<RankedSlotRef, "rank">[]>([])
  const [draftAppId, setDraftAppId] = useState("")
  const [submissions, setSubmissions] = useState<CandidateRankedSubmission[]>(() =>
    loadJsonArray<CandidateRankedSubmission>(PREFS_STORAGE_KEY),
  )
  // MC-068: Proposed reschedules with single replacement counter-offer (local-only).
  const [proposals, setProposals] = useState<RescheduleProposal[]>(() =>
    loadJsonArray<RescheduleProposal>(RESCHEDULES_STORAGE_KEY),
  )
  const [counterPickByProposal, setCounterPickByProposal] = useState<Record<string, string>>({})
  const [newProposalOriginalKey, setNewProposalOriginalKey] = useState("")
  const [newProposalTargetKey, setNewProposalTargetKey] = useState("")

  // MC-069: Interviewer assignment exchanges (local-only).
  const [exchanges, setExchanges] = useState<AssignmentExchange[]>(() =>
    loadJsonArray<AssignmentExchange>(EXCHANGES_STORAGE_KEY),
  )
  const [exchangeSlotKey, setExchangeSlotKey] = useState("")
  const [exchangeColleague, setExchangeColleague] = useState("")
  const [exchangeQualification, setExchangeQualification] = useState("Senior Technical")
  const [exchangeQualifiedConfirmed, setExchangeQualifiedConfirmed] = useState(false)

  // MC-070: Multi-round consecutive slot hold with atomic rollback on last-round failure.
  const [multiRoundCount, setMultiRoundCount] = useState(3)
  const [multiRoundStartKey, setMultiRoundStartKey] = useState("")
  const [multiRoundHold, setMultiRoundHold] = useState<MultiRoundHold | null>(null)
  const [multiRoundError, setMultiRoundError] = useState("")

  const toggleDraftChoice = (
    availabilityId: string,
    slotId: string,
    label: string,
    interviewerName: string,
    applicationId: string,
  ) => {
    if (applicationId) setDraftAppId(applicationId)
    setDraftChoices((prev) => {
      const exists = prev.some((c) => c.slotId === slotId)
      if (exists) return prev.filter((c) => c.slotId !== slotId)
      if (prev.length >= 3) return prev
      return [...prev, { availabilityId, slotId, label, interviewerName }]
    })
  }

  const submitRankedPreferences = () => {
    if (draftChoices.length === 0) return
    const nextEntry: CandidateRankedSubmission = {
      id: `pref-${Date.now()}`,
      candidateId: candidateInfo.id,
      candidateName: candidateInfo.name || "Candidate",
      applicationId: draftAppId,
      submittedAt: new Date().toLocaleString(),
      choices: draftChoices.map((c, idx) => ({ ...c, rank: idx + 1 })),
    }
    setSubmissions((prev) => {
      const updated = [nextEntry, ...prev]
      saveJsonArray(PREFS_STORAGE_KEY, updated)
      return updated
    })
    setDraftChoices([])
    setBookedToast(`Submitted ${nextEntry.choices.length} ranked preference(s). Saved locally in this browser.`)
  }

  const persistProposals = (next: RescheduleProposal[]) => {
    setProposals(next)
    saveJsonArray(RESCHEDULES_STORAGE_KEY, next)
  }

  const allSlotsFlat = availabilities.flatMap((av) =>
    av.slots.map((slot) => ({
      key: `${av.id}::${slot.id}`,
      availabilityId: av.id,
      slotId: slot.id,
      status: slot.status,
      interviewerName: av.interviewerName,
      bookedByCandidateId: slot.bookedByCandidateId || "",
      bookedByCandidateName: slot.bookedByCandidateName || "Candidate",
      label: `${MONTH_NAMES[av.month]} ${av.day} · ${format12h(slot.startTime)} – ${format12h(slot.endTime)}`,
    })),
  )
  const openSlotsFlat = allSlotsFlat.filter((s) => s.status === "available")
  const bookedSlotsFlat = allSlotsFlat.filter((s) => s.status === "booked")

  const persistExchanges = (next: AssignmentExchange[]) => {
    setExchanges(next)
    saveJsonArray(EXCHANGES_STORAGE_KEY, next)
  }

  const createExchangeRequest = () => {
    const slot = allSlotsFlat.find((s) => s.key === exchangeSlotKey)
    const colleague = exchangeColleague.trim()
    if (!slot || !colleague) return
    const nextItem: AssignmentExchange = {
      id: `exch-${Date.now()}`,
      availabilityId: slot.availabilityId,
      slotId: slot.slotId,
      slotLabel: slot.label,
      currentInterviewer: slot.interviewerName,
      replacementInterviewer: colleague,
      qualificationLevel: exchangeQualification.trim() || "Equivalent",
      qualifiedConfirmed: exchangeQualifiedConfirmed,
      feedbackTaskOwner: slot.interviewerName,
      status: "pending",
      updatedAt: new Date().toLocaleString(),
    }
    persistExchanges([nextItem, ...exchanges])
    setExchangeSlotKey("")
    setExchangeColleague("")
    setExchangeQualifiedConfirmed(false)
    setBookedToast("Exchange request logged locally.")
  }

  const updateExchangeStatus = (exchangeId: string, nextStatus: "approved" | "declined") => {
    const target = exchanges.find((x) => x.id === exchangeId)
    if (!target) return
    if (nextStatus === "approved" && !target.qualifiedConfirmed) {
      setBookingError("Confirm equal qualification before approving an assignment exchange.")
      return
    }
    persistExchanges(
      exchanges.map((item) =>
        item.id === exchangeId
          ? {
              ...item,
              status: nextStatus,
              feedbackTaskOwner:
                nextStatus === "approved" ? item.replacementInterviewer : item.currentInterviewer,
              updatedAt: new Date().toLocaleString(),
            }
          : item,
      ),
    )
    setBookedToast(
      nextStatus === "approved"
        ? `Exchange approved: calendar assignment & feedback task transferred from ${target.currentInterviewer} to ${target.replacementInterviewer} (local record).`
        : "Exchange request declined.",
    )
  }

  const reserveMultiRoundSlots = () => {
    setMultiRoundError("")
    const startIdx = allSlotsFlat.findIndex((s) => s.key === multiRoundStartKey)
    if (startIdx < 0) {
      setMultiRoundError("Choose a starting slot for the multi-round day.")
      return
    }
    const provisional: MultiRoundHold["slots"] = []
    for (let i = 0; i < multiRoundCount; i += 1) {
      const candidateSlot = allSlotsFlat[startIdx + i]
      if (!candidateSlot || candidateSlot.status !== "available") {
        // Atomic rollback: release every earlier provisional hold!
        const releasedCount = provisional.length
        setMultiRoundHold(null)
        setMultiRoundError(
          `Could not reserve round ${i + 1} of ${multiRoundCount}. All ${releasedCount} earlier provisional hold(s) have been released.`,
        )
        return
      }
      provisional.push({
        availabilityId: candidateSlot.availabilityId,
        slotId: candidateSlot.slotId,
        label: candidateSlot.label,
        interviewerName: candidateSlot.interviewerName,
      })
    }
    const now = Date.now()
    setNowMs(now)
    setMultiRoundHold({
      roundsRequested: multiRoundCount,
      slots: provisional,
      expiresAt: now + HOLD_DURATION_SECONDS * 1000,
    })
    setBookedToast(`Held ${provisional.length} consecutive slots provisionally for 5 minutes.`)
  }

  const createRescheduleProposal = () => {
    const orig = bookedSlotsFlat.find((s) => s.key === newProposalOriginalKey)
    const target = openSlotsFlat.find((s) => s.key === newProposalTargetKey)
    if (!orig || !target) return
    const entry: RescheduleProposal = {
      id: `resch-${Date.now()}`,
      originalAvailabilityId: orig.availabilityId,
      originalSlotId: orig.slotId,
      originalLabel: orig.label,
      candidateId: orig.bookedByCandidateId,
      candidateName: orig.bookedByCandidateName,
      proposedAvailabilityId: target.availabilityId,
      proposedSlotId: target.slotId,
      proposedLabel: target.label,
      status: "pending",
      updatedAt: new Date().toLocaleString(),
    }
    persistProposals([entry, ...proposals])
    setNewProposalOriginalKey("")
    setNewProposalTargetKey("")
    setBookedToast("Reschedule proposed. Original booking remains valid until replacement is confirmed.")
  }

  const declineWithCounter = (proposalId: string) => {
    const pickKey = counterPickByProposal[proposalId]
    const counter = openSlotsFlat.find((s) => s.key === pickKey)
    if (!counter) return
    persistProposals(
      proposals.map((p) =>
        p.id === proposalId
          ? {
              ...p,
              status: "declined_with_counter",
              counterAvailabilityId: counter.availabilityId,
              counterSlotId: counter.slotId,
              counterLabel: counter.label,
              updatedAt: new Date().toLocaleString(),
            }
          : p,
      ),
    )
    setBookedToast("Proposal declined with 1 replacement time offered. Original booking remains valid.")
  }

  useEffect(() => {
    if (!heldSlot && !multiRoundHold) return
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNowMs(current)
      if (heldSlot && current >= heldSlot.expiresAt) {
        setHeldSlot(null)
        setBookingError("Your 5-minute slot hold expired and the slot has been released.")
      }
      if (multiRoundHold && current >= multiRoundHold.expiresAt) {
        setMultiRoundHold(null)
        setMultiRoundError("Your multi-round provisional holds expired and have been released.")
      }
    }, 1000)
    return () => window.clearInterval(timer)
  }, [heldSlot, multiRoundHold])

  const heldRemainingSeconds = heldSlot
    ? Math.max(0, Math.ceil((heldSlot.expiresAt - nowMs) / 1000))
    : 0

  const handleHoldSlot = (
    availabilityId: string,
    slotId: string,
    label: string,
    interviewerName: string,
    applicationId: string,
  ) => {
    if (!applicationId || bookingSlotId) return
    const current = Date.now()
    setNowMs(current)
    setBookingError("")
    setBookedToast("")
    setHeldSlot({
      availabilityId,
      slotId,
      label,
      interviewerName,
      applicationId,
      expiresAt: current + HOLD_DURATION_SECONDS * 1000,
    })
  }

  const handleReleaseHold = () => {
    setHeldSlot(null)
  }

  const totalOpen = availabilities.reduce(
    (sum, av) => sum + av.slots.filter((s) => s.status === "available").length,
    0,
  )

  const handleBook = async (availabilityId: string, slotId: string, label: string, applicationId: string) => {
    if (!applicationId || bookingSlotId) return
    if (heldSlot && heldSlot.slotId === slotId && Date.now() >= heldSlot.expiresAt) {
      setHeldSlot(null)
      setBookingError("Your 5-minute slot hold expired and the slot has been released.")
      return
    }
    setBookingSlotId(slotId)
    setBookingError("")
    setBookedToast("")
    try {
      const ev = await bookSlot(availabilityId, slotId, candidateInfo, applicationId)
      const msg = `Booked ${label} with ${ev.panelMembers[0]}! Added to your calendar.`
      setHeldSlot(null)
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
      {mode === "candidate" && heldSlot && (
        <div
          role="status"
          aria-live="polite"
          className="p-3.5 rounded-xl border border-amber-200 bg-amber-50 text-amber-950 text-xs flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2">
            <Clock size={16} className="text-amber-700 shrink-0" />
            <div>
              <strong className="block">
                Slot held: {heldSlot.label} with {heldSlot.interviewerName}
              </strong>
              <span className="text-amber-800">
                Confirm within{" "}
                <strong className="font-mono">{formatCountdown(heldRemainingSeconds)}</strong>{" "}
                before this hold is automatically released.
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              disabled={Boolean(bookingSlotId)}
              onClick={handleReleaseHold}
            >
              <X size={13} /> Cancel Hold
            </Button>
            <Button
              disabled={Boolean(bookingSlotId) || heldRemainingSeconds <= 0}
              onClick={() =>
                void handleBook(
                  heldSlot.availabilityId,
                  heldSlot.slotId,
                  heldSlot.label,
                  heldSlot.applicationId,
                )
              }
            >
              {bookingSlotId === heldSlot.slotId ? "Confirming…" : "Confirm Booking"}
            </Button>
          </div>
        </div>
      )}
      {bookingError && <p role="alert" className="text-sm text-[var(--red)]">{bookingError}</p>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {availabilities.map((av) => {
          const openCount = av.slots.filter((s) => s.status === "available").length
          const totalCount = av.slots.length
          const avJobId = (av as { jobId?: string }).jobId
          const normalizedAvRole = (av.roleTitle || "").trim().toLowerCase()
          const eligibleApplications = applicationsList.filter((app) => {
            if (!av.organizationId || app.organizationId !== av.organizationId) return false
            if (["Hired", "Joined", "Rejected", "Withdrawn"].includes(app.stage)) return false
            if (avJobId && (app as { jobId?: string }).jobId) {
              return (app as { jobId?: string }).jobId === avJobId
            }
            if (normalizedAvRole) {
              const appRole = (app.jobTitle || "").trim().toLowerCase()
              return !appRole || appRole === normalizedAvRole
            }
            return true
          })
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
                  onChange={(event) => {
                    const nextAppId = event.target.value
                    setSelectedApplications((prev) => ({ ...prev, [av.id]: nextAppId }))
                    if (heldSlot && heldSlot.availabilityId === av.id) {
                      setHeldSlot(null)
                    }
                  }}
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
                  const isHeld = heldSlot?.slotId === slot.id
                  return (
                    <div key={slot.id} className="flex items-center gap-1">
                      {mode === "candidate" ? (
                        <>
                          <Button
                            variant={isBooked ? "ghost" : isHeld ? "primary" : "secondary"}
                            disabled={isBooked || !applicationId || Boolean(bookingSlotId)}
                            onClick={() =>
                              isHeld
                                ? handleReleaseHold()
                                : handleHoldSlot(av.id, slot.id, label, av.interviewerName, applicationId)
                            }
                          >
                            {isBooked
                              ? `Taken (${slot.bookedByCandidateName?.split(" ")[0] || "Booked"})`
                              : bookingSlotId === slot.id
                                ? "Confirming…"
                                : isHeld
                                  ? `Held · ${formatCountdown(heldRemainingSeconds)} (Cancel)`
                                  : `Hold & Book ${label}`}
                          </Button>
                          {!isBooked && applicationId && (
                            <Button
                              variant={draftChoices.some((c) => c.slotId === slot.id) ? "primary" : "ghost"}
                              className="text-xs px-2"
                              disabled={!draftChoices.some((c) => c.slotId === slot.id) && draftChoices.length >= 3}
                              onClick={() =>
                                toggleDraftChoice(av.id, slot.id, label, av.interviewerName, applicationId)
                              }
                            >
                              {draftChoices.some((c) => c.slotId === slot.id)
                                ? `#${draftChoices.findIndex((c) => c.slotId === slot.id) + 1}`
                                : "+ Rank"}
                            </Button>
                          )}
                        </>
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

      {/* MC-064: Candidate rank 3 times & Coordinator book first available */}
      {mode === "candidate" && draftChoices.length > 0 && (
        <div className="p-3.5 rounded-xl border border-blue-200 bg-blue-50 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-blue-950">Ranked preferences ({draftChoices.length} / 3)</strong>
            <span className="text-blue-800">Saved locally in this browser</span>
          </div>
          <ol className="list-decimal pl-4 space-y-0.5 text-blue-900">
            {draftChoices.map((c) => (
              <li key={c.slotId}>{c.label} · {c.interviewerName}</li>
            ))}
          </ol>
          <div className="flex items-center gap-2">
            <Button onClick={submitRankedPreferences}>
              Submit {draftChoices.length} Ranked Preference{draftChoices.length === 1 ? "" : "s"}
            </Button>
            <Button variant="ghost" onClick={() => setDraftChoices([])}>
              Clear
            </Button>
          </div>
        </div>
      )}

      {mode !== "candidate" && submissions.length > 0 && (
        <div className="p-4 rounded-xl border border-gray-200 space-y-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm text-gray-900">Candidate Ranked Preferences</strong>
            <span className="text-gray-500">Stored locally in this browser</span>
          </div>
          {submissions.map((sub) => {
            const firstAvailable = sub.choices.find((c) =>
              availabilities
                .find((av) => av.id === c.availabilityId)
                ?.slots.some((s) => s.id === c.slotId && s.status === "available"),
            )
            return (
              <div key={sub.id} className="rounded-lg border border-gray-200 bg-white p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong>{sub.candidateName}</strong>
                    <span className="text-gray-500 ml-2">{sub.submittedAt}</span>
                  </div>
                  {firstAvailable ? (
                    <Button
                      disabled={Boolean(bookingSlotId)}
                      onClick={() =>
                        void handleBook(
                          firstAvailable.availabilityId,
                          firstAvailable.slotId,
                          firstAvailable.label,
                          sub.applicationId,
                        )
                      }
                    >
                      Book #{firstAvailable.rank} (first available)
                    </Button>
                  ) : (
                    <Badge tone="neutral">No preferred slots open</Badge>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {sub.choices.map((c) => {
                    const isOpen = availabilities
                      .find((av) => av.id === c.availabilityId)
                      ?.slots.some((s) => s.id === c.slotId && s.status === "available")
                    return (
                      <Badge key={c.slotId} tone={isOpen ? "green" : "neutral"}>
                        #{c.rank}: {c.label} ({isOpen ? "Available" : "Booked"})
                      </Badge>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* MC-068: Proposed reschedules with single replacement counter-offer */}
      {(proposals.length > 0 || (mode !== "candidate" && bookedSlotsFlat.length > 0 && openSlotsFlat.length > 0)) && (
        <div className="p-4 rounded-xl border border-gray-200 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm text-gray-900">Reschedule Proposals</strong>
            <span className="text-gray-500">Stored locally in this browser · Original booking stays valid until confirmed</span>
          </div>

          {mode !== "candidate" && bookedSlotsFlat.length > 0 && openSlotsFlat.length > 0 && (
            <div className="flex flex-wrap items-end gap-2">
              <label className="flex-1 min-w-[180px]">
                Booked interview
                <select
                  className="input w-full mt-0.5 text-xs"
                  value={newProposalOriginalKey}
                  onChange={(e) => setNewProposalOriginalKey(e.target.value)}
                >
                  <option value="">Choose booked slot</option>
                  {bookedSlotsFlat.map((s) => (
                    <option key={s.key} value={s.key}>{s.label} ({s.bookedByCandidateName})</option>
                  ))}
                </select>
              </label>
              <label className="flex-1 min-w-[180px]">
                Proposed new time
                <select
                  className="input w-full mt-0.5 text-xs"
                  value={newProposalTargetKey}
                  onChange={(e) => setNewProposalTargetKey(e.target.value)}
                >
                  <option value="">Choose open slot</option>
                  {openSlotsFlat.map((s) => (
                    <option key={s.key} value={s.key}>{s.label}</option>
                  ))}
                </select>
              </label>
              <Button
                variant="secondary"
                disabled={!newProposalOriginalKey || !newProposalTargetKey}
                onClick={createRescheduleProposal}
              >
                Propose reschedule
              </Button>
            </div>
          )}

          {proposals.map((p) => (
            <div key={p.id} className="rounded-lg border border-gray-200 bg-white p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong>{p.candidateName}</strong> · Original kept valid: <strong>{p.originalLabel}</strong>
                  <div className="text-gray-600 mt-0.5">
                    Proposed: {p.proposedLabel}
                    {p.status === "declined_with_counter" && p.counterLabel && (
                      <span className="ml-2 text-amber-800 font-semibold">
                        · Candidate replacement offer: {p.counterLabel}
                      </span>
                    )}
                  </div>
                </div>
                <Badge
                  tone={
                    p.status === "accepted" || p.status === "resolved"
                      ? "green"
                      : p.status === "declined_with_counter"
                        ? "amber"
                        : "blue"
                  }
                >
                  {p.status === "pending"
                    ? "Pending (original valid)"
                    : p.status === "declined_with_counter"
                      ? "Declined · counter offered (original valid)"
                      : p.status}
                </Badge>
              </div>

              {mode === "candidate" && p.status === "pending" && openSlotsFlat.length > 0 && (
                <div className="flex flex-wrap items-end gap-2 pt-1">
                  <label className="flex-1 min-w-[180px]">
                    Decline &amp; offer 1 replacement time
                    <select
                      className="input w-full mt-0.5 text-xs"
                      value={counterPickByProposal[p.id] || ""}
                      onChange={(e) =>
                        setCounterPickByProposal((prev) => ({ ...prev, [p.id]: e.target.value }))
                      }
                    >
                      <option value="">Choose 1 open slot</option>
                      {openSlotsFlat.map((s) => (
                        <option key={s.key} value={s.key}>{s.label}</option>
                      ))}
                    </select>
                  </label>
                  <Button
                    variant="secondary"
                    disabled={!counterPickByProposal[p.id]}
                    onClick={() => declineWithCounter(p.id)}
                  >
                    Decline &amp; send replacement
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* MC-070: Reserve consecutive slots for a multi-round interview day with atomic rollback */}
      {allSlotsFlat.length > 0 && (
        <div className="p-4 rounded-xl border border-gray-200 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm text-gray-900">Multi-Round Consecutive Slot Hold</strong>
            <span className="text-gray-500">Local provisional hold · Failure on last round releases all earlier holds</span>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="w-28">
              Rounds
              <select
                aria-label="Number of consecutive rounds"
                className="input w-full mt-0.5 text-xs"
                value={multiRoundCount}
                onChange={(e) => setMultiRoundCount(Number(e.target.value) || 2)}
              >
                <option value={2}>2 rounds</option>
                <option value={3}>3 rounds</option>
                <option value={4}>4 rounds</option>
              </select>
            </label>
            <label className="flex-1 min-w-[220px]">
              Starting slot
              <select
                aria-label="Multi-round starting slot"
                className="input w-full mt-0.5 text-xs"
                value={multiRoundStartKey}
                onChange={(e) => setMultiRoundStartKey(e.target.value)}
              >
                <option value="">Choose starting slot</option>
                {allSlotsFlat.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label} · {s.interviewerName} ({s.status === "available" ? "Open" : "Booked"})
                  </option>
                ))}
              </select>
            </label>
            <Button variant="secondary" disabled={!multiRoundStartKey} onClick={reserveMultiRoundSlots}>
              Hold Consecutive Rounds
            </Button>
          </div>
          {multiRoundError && (
            <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
              {multiRoundError}
            </p>
          )}
          {multiRoundHold && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-2 text-emerald-950">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <strong>
                  Holding {multiRoundHold.slots.length} consecutive round(s) ·{" "}
                  <span className="font-mono">
                    {formatCountdown(Math.ceil((multiRoundHold.expiresAt - nowMs) / 1000))}
                  </span>{" "}
                  left
                </strong>
                <Button variant="ghost" onClick={() => setMultiRoundHold(null)}>
                  <X size={13} /> Release all holds
                </Button>
              </div>
              <ol className="list-decimal pl-4 space-y-0.5">
                {multiRoundHold.slots.map((s, idx) => (
                  <li key={`${s.slotId}-${idx}`}>
                    Round {idx + 1}: {s.label} ({s.interviewerName})
                  </li>
                ))}
              </ol>
            </div>
          )}
        </div>
      )}

      {/* MC-069: Interviewer assignment exchanges with equally qualified colleague */}
      {mode !== "candidate" && allSlotsFlat.length > 0 && (
        <div className="p-4 rounded-xl border border-gray-200 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong className="text-sm text-gray-900">Interviewer Assignment Exchanges</strong>
            <span className="text-gray-500">Stored locally in this browser · Transfers feedback task on approval</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <label>
              Assigned slot
              <select
                aria-label="Slot to exchange"
                className="input w-full mt-0.5 text-xs"
                value={exchangeSlotKey}
                onChange={(e) => setExchangeSlotKey(e.target.value)}
              >
                <option value="">Choose slot</option>
                {allSlotsFlat.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label} · {s.interviewerName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Colleague name
              <Input
                className="mt-0.5 text-xs"
                placeholder="e.g. Ananya Rao"
                value={exchangeColleague}
                onChange={(e) => setExchangeColleague(e.target.value)}
              />
            </label>
            <label>
              Qualification level
              <Input
                className="mt-0.5 text-xs"
                placeholder="e.g. Senior Technical"
                value={exchangeQualification}
                onChange={(e) => setExchangeQualification(e.target.value)}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 cursor-pointer text-gray-700">
              <input
                type="checkbox"
                checked={exchangeQualifiedConfirmed}
                onChange={(e) => setExchangeQualifiedConfirmed(e.target.checked)}
              />
              Confirm colleague is equally qualified for this round
            </label>
            <Button
              variant="secondary"
              disabled={!exchangeSlotKey || !exchangeColleague.trim()}
              onClick={createExchangeRequest}
            >
              Request Exchange
            </Button>
          </div>
          {exchanges.length > 0 && (
            <div className="space-y-2 pt-1">
              {exchanges.map((ex) => (
                <div key={ex.id} className="rounded-lg border border-gray-200 bg-white p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>{ex.slotLabel}</strong> · {ex.currentInterviewer} → {ex.replacementInterviewer}{" "}
                      <span className="text-gray-500">({ex.qualificationLevel})</span>
                    </div>
                    <Badge
                      tone={ex.status === "approved" ? "green" : ex.status === "declined" ? "red" : "amber"}
                    >
                      {ex.status}
                    </Badge>
                  </div>
                  <div className="text-[11px] text-gray-600">
                    Feedback task owner: <strong>{ex.feedbackTaskOwner}</strong>
                    {ex.status === "approved" && " · Both interviewer calendars marked updated (local record)."}
                  </div>
                  {ex.status === "pending" && (
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        variant="secondary"
                        disabled={!ex.qualifiedConfirmed}
                        onClick={() => updateExchangeStatus(ex.id, "approved")}
                      >
                        Approve &amp; transfer feedback task
                      </Button>
                      <Button variant="ghost" onClick={() => updateExchangeStatus(ex.id, "declined")}>
                        Decline
                      </Button>
                      {!ex.qualifiedConfirmed && (
                        <span className="text-[11px] text-amber-700">Needs qualification confirmation</span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  )
}

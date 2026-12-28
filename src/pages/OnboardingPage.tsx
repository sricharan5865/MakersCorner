import { useEffect, useMemo, useState } from "react"
import { CheckCircle2, FileText, MapPin, Upload } from "lucide-react"
import { Badge, Button, Card, EmptyState, Input, Modal, Progress, Select } from "../components/ui"
import { useAuth } from "../context/AuthContext"

type TaskItem = {
  id: string
  title: string
  ownerRole: string
  status: "PENDING" | "IN_PROGRESS" | "COMPLETED"
  dueDate: string | null
  organization?: { name: string }
  application?: { job?: { title: string; location?: string; workMode?: string } }
  candidate?: { user?: { fullName: string; email: string } }
}

type BackupHandover = {
  backupOwner: string
  originalOwner: string
  reason: string
  handedOverAt: string
}

type TaskDependency = {
  id: string
  prerequisiteKey: string // "doc:<id>" or "task:<id>"
  prerequisiteLabel: string
  targetTaskId: string
  unlockedAt: string | null // set exactly once when prerequisite is met
}

type EquipmentItem = {
  id: string
  name: string
  status: "PENDING" | "RECEIVED" | "MISSING"
  note: string
  updatedAt: string
}

type AcceptedOfferRow = {
  id: string
  candidateName: string
  roleTitle: string
  joiningDate: string | null
  status: string
}

type AttendanceRecord = {
  status: "Pending" | "Confirmed" | "No-show" | "Deferred"
  deferredTo?: string | null
  note?: string
  updatedAt: string
}

// MC-103: Page-level status for multi-page document packets (local)
type PacketPage = {
  id: string
  label: string
  status: "ACCEPTED" | "REJECTED" | "UPLOADED"
  fileName: string
  updatedAt: string
}

// MC-107: One-page first-day brief (local)
type FirstDayBrief = {
  arrivalTime: string
  host: string
  location: string
  notes: string
  updatedAt: string
}

// MC-108: Pause welcome messages & equipment dispatches when start date is uncertain (local)
type StartHoldState = {
  paused: boolean
  reason: string
  updatedAt: string
}

// MC-110: Feedback on single most confusing joining task (local)
type TaskConfusionFeedback = {
  id: string
  taskTitle: string
  comment: string
  submittedAt: string
}

const BACKUP_OWNER_STORAGE_KEY = "mc_onboarding_backup_owners_v1"
const DEPENDENCIES_STORAGE_KEY = "mc_onboarding_dependencies_v1"
const EQUIPMENT_STORAGE_KEY = "mc_onboarding_equipment_v1"
const ATTENDANCE_STORAGE_KEY = "mc_onboarding_attendance_v1"
const PACKET_PAGES_STORAGE_KEY = "mc_onboarding_packet_pages_v1"
const FIRST_DAY_BRIEF_STORAGE_KEY = "mc_onboarding_first_day_brief_v1"
const START_HOLD_STORAGE_KEY = "mc_onboarding_start_hold_v1"
const TASK_FEEDBACK_STORAGE_KEY = "mc_onboarding_task_feedback_v1"

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as unknown
    return parsed !== null && typeof parsed === "object" ? (parsed as T) : fallback
  } catch {
    return fallback
  }
}

function saveJsonStorage<T>(key: string, value: T) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Ignore storage quota errors
  }
}

function loadBackupHandovers(): Record<string, BackupHandover> {
  return loadJsonStorage<Record<string, BackupHandover>>(BACKUP_OWNER_STORAGE_KEY, {})
}

function saveBackupHandovers(map: Record<string, BackupHandover>) {
  saveJsonStorage(BACKUP_OWNER_STORAGE_KEY, map)
}

function cohortKeyFromDate(dateStr?: string | null): string {
  if (!dateStr) return "Unscheduled"
  const d = new Date(dateStr)
  if (Number.isNaN(d.getTime())) return "Unscheduled"
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`
}

function cohortLabel(key: string): string {
  if (key === "Unscheduled") return "Unscheduled"
  const [y, m] = key.split("-")
  const d = new Date(Date.UTC(Number(y), Number(m) - 1, 1))
  if (Number.isNaN(d.getTime())) return key
  return d.toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" })
}

type WorkArrangement = "On-site" | "Hybrid" | "Remote"

function buildChecklistForArrangement(arrangement: WorkArrangement, location: string) {
  const loc = location.trim()
  const base = [
    { key: "docs", label: "Identity & verification document collection", owner: "Candidate" },
    { key: "accounts", label: "Company email, SSO & core tool provisioning", owner: "IT / Admin" },
    { key: "orientation", label: "Team introduction & first-week onboarding plan", owner: "Hiring Manager" },
  ]
  if (arrangement === "Remote") {
    return [
      ...base,
      {
        key: "logistics",
        label: loc
          ? `Laptop & home-office equipment delivery arrangements to ${loc}`
          : "Laptop & home-office equipment delivery arrangements",
        owner: "IT / Operations",
      },
      {
        key: "tracking",
        label: "Confirm shipping address, courier tracking & remote stipend rules",
        owner: "People Ops",
      },
    ]
  }
  if (arrangement === "Hybrid") {
    return [
      ...base,
      {
        key: "desk",
        label: loc
          ? `Shared desk booking & office access badge at ${loc}`
          : "Shared desk booking & office access badge",
        owner: "Facilities",
      },
      {
        key: "kit",
        label: "Coordinate laptop pickup and home-office peripherals",
        owner: "IT / Operations",
      },
    ]
  }
  return [
    ...base,
    {
      key: "desk",
      label: loc ? `Desk setup & access badge at ${loc}` : "Desk setup & access badge",
      owner: "Facilities",
    },
    {
      key: "handover",
      label: "In-person IT hardware handover on Day 1",
      owner: "IT / Operations",
    },
  ]
}

type DocItem = {
  id: string
  label: string
  docType: string
  status: string
  fileName: string
  reviewNote: string
  organization?: { name: string }
  candidate?: { user?: { fullName: string } }
}

export function OnboardingPage({ portal }: { portal: "candidate" | "employer" }) {
  const { token } = useAuth()
  const [loading, setLoading] = useState(true)
  const [tasks, setTasks] = useState<TaskItem[]>([])
  const [docs, setDocs] = useState<DocItem[]>([])
  const [progress, setProgress] = useState(0)
  const [toast, setToast] = useState("")

  const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

  const [loadError, setLoadError] = useState("")
  const [rejectDocId, setRejectDocId] = useState<string | null>(null)
  const [rejectReason, setRejectReason] = useState("")
  const [workArrangement, setWorkArrangement] = useState<WorkArrangement>("On-site")
  const [jobLocation, setJobLocation] = useState("")
  const [backupHandovers, setBackupHandovers] = useState<Record<string, BackupHandover>>(() =>
    loadBackupHandovers(),
  )
  const [handoverTask, setHandoverTask] = useState<TaskItem | null>(null)
  const [backupOwnerInput, setBackupOwnerInput] = useState("")
  const [handoverReasonInput, setHandoverReasonInput] = useState("")
  // MC-102: Task dependencies (prerequisite -> downstream unlock, exactly once)
  const [dependencies, setDependencies] = useState<TaskDependency[]>(() =>
    loadJsonStorage<TaskDependency[]>(DEPENDENCIES_STORAGE_KEY, []),
  )
  const [depPrereqKey, setDepPrereqKey] = useState("")
  const [depTargetTaskId, setDepTargetTaskId] = useState("")
  // MC-106: Partial equipment delivery confirmation by item
  const [equipmentItems, setEquipmentItems] = useState<EquipmentItem[]>(() =>
    loadJsonStorage<EquipmentItem[]>(EQUIPMENT_STORAGE_KEY, []),
  )
  const [newEquipmentName, setNewEquipmentName] = useState("")
  // MC-109: Cohort reconciliation of accepted offers vs confirmed first-day attendance
  const [acceptedOffers, setAcceptedOffers] = useState<AcceptedOfferRow[]>([])
  const [attendanceMap, setAttendanceMap] = useState<Record<string, AttendanceRecord>>(() =>
    loadJsonStorage<Record<string, AttendanceRecord>>(ATTENDANCE_STORAGE_KEY, {}),
  )
  const [deferOfferId, setDeferOfferId] = useState<string | null>(null)
  const [deferNewDate, setDeferNewDate] = useState("")
  // MC-103: Multi-page document packet replacement (local)
  const [packetPagesMap, setPacketPagesMap] = useState<Record<string, PacketPage[]>>(() =>
    loadJsonStorage<Record<string, PacketPage[]>>(PACKET_PAGES_STORAGE_KEY, {}),
  )
  const [expandedDocId, setExpandedDocId] = useState<string | null>(null)
  // MC-107: One-page first-day brief (local)
  const [firstDayBrief, setFirstDayBrief] = useState<FirstDayBrief>(() =>
    loadJsonStorage<FirstDayBrief>(FIRST_DAY_BRIEF_STORAGE_KEY, {
      arrivalTime: "09:30 AM",
      host: "People Ops Coordinator",
      location: "",
      notes: "Bring a valid government ID for badge issuance.",
      updatedAt: "",
    }),
  )
  const [briefModalOpen, setBriefModalOpen] = useState(false)
  // MC-108: Start date hold pausing welcome messages & equipment dispatches (local)
  const [startHold, setStartHold] = useState<StartHoldState>(() =>
    loadJsonStorage<StartHoldState>(START_HOLD_STORAGE_KEY, {
      paused: false,
      reason: "",
      updatedAt: "",
    }),
  )
  const [holdReasonDraft, setHoldReasonDraft] = useState("")
  // MC-110: Single most confusing joining task feedback (local)
  const [taskFeedbackList, setTaskFeedbackList] = useState<TaskConfusionFeedback[]>(() => {
    try {
      const raw = window.localStorage.getItem(TASK_FEEDBACK_STORAGE_KEY)
      const parsed = raw ? (JSON.parse(raw) as unknown) : []
      return Array.isArray(parsed) ? (parsed as TaskConfusionFeedback[]) : []
    } catch {
      return []
    }
  })
  const [confusingTaskTitle, setConfusingTaskTitle] = useState("")
  const [confusingTaskComment, setConfusingTaskComment] = useState("")

  const getPacketPages = (docId: string): PacketPage[] =>
    packetPagesMap[docId] ?? [
      { id: `${docId}-p1`, label: "Page 1 (Front)", status: "ACCEPTED", fileName: "page-1.pdf", updatedAt: "" },
      { id: `${docId}-p2`, label: "Page 2 (Back / Annexure)", status: "UPLOADED", fileName: "page-2.pdf", updatedAt: "" },
    ]

  const updatePacketPage = (
    docId: string,
    pageId: string,
    patch: Partial<Pick<PacketPage, "status" | "fileName">>,
  ) => {
    const pages = getPacketPages(docId).map((p) =>
      p.id === pageId ? { ...p, ...patch, updatedAt: new Date().toISOString() } : p,
    )
    const next = { ...packetPagesMap, [docId]: pages }
    setPacketPagesMap(next)
    saveJsonStorage(PACKET_PAGES_STORAGE_KEY, next)
    setToast("Updated single packet page. Other pages kept their review status (local).")
  }

  const saveBrief = (e: React.FormEvent) => {
    e.preventDefault()
    const next: FirstDayBrief = {
      ...firstDayBrief,
      updatedAt: new Date().toISOString(),
    }
    setFirstDayBrief(next)
    saveJsonStorage(FIRST_DAY_BRIEF_STORAGE_KEY, next)
    setToast("First-day brief updated. Candidates opening the brief see the latest host & details (local).")
  }

  const toggleStartHold = () => {
    const nextPaused = !startHold.paused
    const next: StartHoldState = {
      paused: nextPaused,
      reason: nextPaused ? holdReasonDraft.trim() || "Start date uncertain" : "",
      updatedAt: new Date().toISOString(),
    }
    setStartHold(next)
    saveJsonStorage(START_HOLD_STORAGE_KEY, next)
    setToast(
      nextPaused
        ? "Start date placed on hold: welcome messages & equipment dispatches paused (local)."
        : "Start date hold lifted: welcome messages & dispatches resumed (local).",
    )
  }

  const submitConfusingTaskFeedback = (e: React.FormEvent) => {
    e.preventDefault()
    if (!confusingTaskTitle) return
    const entry: TaskConfusionFeedback = {
      id: `fb-${Date.now()}`,
      taskTitle: confusingTaskTitle,
      comment: confusingTaskComment.trim(),
      submittedAt: new Date().toISOString(),
    }
    const next = [entry, ...taskFeedbackList]
    setTaskFeedbackList(next)
    saveJsonStorage(TASK_FEEDBACK_STORAGE_KEY, next)
    setConfusingTaskTitle("")
    setConfusingTaskComment("")
    setToast("Feedback recorded on the most confusing joining task (local).")
  }

  const isPrerequisiteMet = (prereqKey: string): boolean => {
    if (prereqKey.startsWith("doc:")) {
      const id = prereqKey.slice(4)
      return docs.some((d) => d.id === id && d.status === "VERIFIED")
    }
    if (prereqKey.startsWith("task:")) {
      const id = prereqKey.slice(5)
      return tasks.some((t) => t.id === id && t.status === "COMPLETED")
    }
    return false
  }

  // Unlock downstream tasks exactly once whenever prerequisites are satisfied
  useEffect(() => {
    if (dependencies.length === 0) return
    let changed = false
    const now = new Date().toISOString()
    const next = dependencies.map((dep) => {
      if (!dep.unlockedAt && isPrerequisiteMet(dep.prerequisiteKey)) {
        changed = true
        return { ...dep, unlockedAt: now }
      }
      return dep
    })
    if (changed) {
      setDependencies(next)
      saveJsonStorage(DEPENDENCIES_STORAGE_KEY, next)
    }
  }, [docs, tasks, dependencies])

  const handleAddDependency = (e: React.FormEvent) => {
    e.preventDefault()
    if (!depPrereqKey || !depTargetTaskId) return
    if (depPrereqKey === `task:${depTargetTaskId}`) {
      setToast("A task cannot depend on itself.")
      return
    }
    if (dependencies.some((d) => d.prerequisiteKey === depPrereqKey && d.targetTaskId === depTargetTaskId)) {
      setToast("That dependency already exists.")
      return
    }
    let label = depPrereqKey
    if (depPrereqKey.startsWith("doc:")) {
      const doc = docs.find((d) => d.id === depPrereqKey.slice(4))
      label = doc ? `Doc verified: ${doc.label}` : "Document verified"
    } else if (depPrereqKey.startsWith("task:")) {
      const t = tasks.find((tk) => tk.id === depPrereqKey.slice(5))
      label = t ? `Task done: ${t.title}` : "Prerequisite task"
    }
    const metNow = isPrerequisiteMet(depPrereqKey)
    const next: TaskDependency[] = [
      ...dependencies,
      {
        id: `dep-${Date.now()}`,
        prerequisiteKey: depPrereqKey,
        prerequisiteLabel: label,
        targetTaskId: depTargetTaskId,
        unlockedAt: metNow ? new Date().toISOString() : null,
      },
    ]
    setDependencies(next)
    saveJsonStorage(DEPENDENCIES_STORAGE_KEY, next)
    setDepPrereqKey("")
    setDepTargetTaskId("")
    setToast(metNow ? "Dependency added — prerequisite already met, downstream task unlocked once." : "Dependency saved (local).")
  }

  const removeDependency = (id: string) => {
    const next = dependencies.filter((d) => d.id !== id)
    setDependencies(next)
    saveJsonStorage(DEPENDENCIES_STORAGE_KEY, next)
  }

  const handleAddEquipment = (e: React.FormEvent) => {
    e.preventDefault()
    if (!newEquipmentName.trim()) return
    const next: EquipmentItem[] = [
      ...equipmentItems,
      {
        id: `eq-${Date.now()}`,
        name: newEquipmentName.trim(),
        status: "PENDING",
        note: "",
        updatedAt: new Date().toISOString(),
      },
    ]
    setEquipmentItems(next)
    saveJsonStorage(EQUIPMENT_STORAGE_KEY, next)
    setNewEquipmentName("")
  }

  const updateEquipmentStatus = (id: string, status: EquipmentItem["status"]) => {
    const next = equipmentItems.map((item) =>
      item.id === id ? { ...item, status, updatedAt: new Date().toISOString() } : item,
    )
    setEquipmentItems(next)
    saveJsonStorage(EQUIPMENT_STORAGE_KEY, next)
    setToast(`Updated item delivery status to ${status}. Other items remain unchanged.`)
  }

  const updateAttendance = (offerId: string, status: AttendanceRecord["status"], deferredTo?: string | null) => {
    const next: Record<string, AttendanceRecord> = {
      ...attendanceMap,
      [offerId]: {
        status,
        deferredTo: status === "Deferred" ? deferredTo || null : null,
        updatedAt: new Date().toISOString(),
      },
    }
    setAttendanceMap(next)
    saveJsonStorage(ATTENDANCE_STORAGE_KEY, next)
    setToast(
      status === "Deferred" && deferredTo
        ? `Deferred start moved to ${cohortLabel(cohortKeyFromDate(deferredTo))} cohort (not counted as no-show).`
        : `Attendance marked ${status} (stored locally).`,
    )
  }

  const openHandoverModal = (task: TaskItem) => {
    const existing = backupHandovers[task.id]
    setHandoverTask(task)
    setBackupOwnerInput(existing?.backupOwner ?? "")
    setHandoverReasonInput(existing?.reason ?? "")
  }

  const handleSaveHandover = (e: React.FormEvent) => {
    e.preventDefault()
    if (!handoverTask || !backupOwnerInput.trim()) return
    const next: Record<string, BackupHandover> = {
      ...backupHandovers,
      [handoverTask.id]: {
        backupOwner: backupOwnerInput.trim(),
        originalOwner: handoverTask.ownerRole,
        reason: handoverReasonInput.trim() || "Primary coordinator unavailable",
        handedOverAt: new Date().toISOString(),
      },
    }
    setBackupHandovers(next)
    saveBackupHandovers(next)
    setToast(
      `Assigned backup owner "${backupOwnerInput.trim()}" for "${handoverTask.title}" (saved locally in this browser).`,
    )
    setHandoverTask(null)
  }

  const handleClearHandover = (taskId: string) => {
    const next = { ...backupHandovers }
    delete next[taskId]
    setBackupHandovers(next)
    saveBackupHandovers(next)
    setHandoverTask(null)
    setToast("Backup owner handover cleared.")
  }

  const checklistPreview = useMemo(
    () => buildChecklistForArrangement(workArrangement, jobLocation),
    [workArrangement, jobLocation],
  )

  const loadData = async (isCancelled?: () => boolean) => {
    if (!isCancelled?.()) {
      setLoading(true)
      setLoadError("")
    }
    try {
      if (portal === "candidate") {
        const res = await fetch("/api/onboarding/me", {
          credentials: "include",
          headers,
          signal: AbortSignal.timeout(20000),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(data.error || `Failed to load onboarding (HTTP ${res.status})`)
        if (isCancelled?.()) return
        setTasks(Array.isArray(data.tasks) ? data.tasks : [])
        setDocs(Array.isArray(data.documents) ? data.documents : [])
        setProgress(Number(data.progress || 0))
      } else {
        const [tRes, dRes] = await Promise.all([
          fetch("/api/onboarding/org", {
            credentials: "include",
            headers,
            signal: AbortSignal.timeout(20000),
          }),
          fetch("/api/documents/org", {
            credentials: "include",
            headers,
            signal: AbortSignal.timeout(20000),
          }),
        ])
        const tData = await tRes.json().catch(() => ({}))
        const dData = await dRes.json().catch(() => ({}))
        if (!tRes.ok || !dRes.ok) {
          throw new Error(tData.error || dData.error || "Failed to load onboarding records")
        }
        if (isCancelled?.()) return
        const loadedTasks = Array.isArray(tData.tasks) ? (tData.tasks as TaskItem[]) : []
        setTasks(loadedTasks)
        setDocs(Array.isArray(dData.documents) ? dData.documents : [])
        const firstLoc = loadedTasks.find((t) => t.application?.job?.location)?.application?.job?.location
        if (firstLoc) setJobLocation((prev) => prev || firstLoc)

        // MC-109: Load accepted/joined offers for cohort reconciliation
        try {
          const oRes = await fetch("/api/offers?limit=100", {
            credentials: "include",
            headers,
            signal: AbortSignal.timeout(20000),
          })
          if (oRes.ok) {
            const oData = (await oRes.json().catch(() => ({}))) as {
              offers?: Array<{
                id: string
                candidateName?: string
                roleTitle?: string
                joiningDate?: string | null
                status?: string
                job?: { title?: string } | null
              }>
            }
            const rawOffers = Array.isArray(oData.offers) ? oData.offers : []
            const accepted = rawOffers
              .filter((o) => {
                const s = (o.status || "").toUpperCase()
                return s === "ACCEPTED" || s === "JOINED"
              })
              .map((o) => ({
                id: o.id,
                candidateName: o.candidateName || "Candidate",
                roleTitle: o.roleTitle || o.job?.title || "Role",
                joiningDate: o.joiningDate ?? null,
                status: o.status || "Accepted",
              }))
            if (!isCancelled?.()) setAcceptedOffers(accepted)
          }
        } catch {
          // Leave empty when unavailable
        }
      }
    } catch (err) {
      if (isCancelled?.()) return
      setLoadError(err instanceof Error ? err.message : "Could not load onboarding data.")
    } finally {
      if (!isCancelled?.()) setLoading(false)
    }
  }

  useEffect(() => {
    let cancelled = false
    void loadData(() => cancelled)
    return () => {
      cancelled = true
    }
  }, [portal, token])

  const toggleTask = async (task: TaskItem) => {
    const nextStatus = task.status === "COMPLETED" ? "PENDING" : "COMPLETED"
    try {
      const res = await fetch(`/api/onboarding/tasks/${encodeURIComponent(task.id)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ status: nextStatus }),
        signal: AbortSignal.timeout(20000),
      })
      if (!res.ok) {
        setToast("Could not update onboarding task.")
        return
      }
      void loadData()
    } catch {
      setToast("Network error while updating onboarding task.")
    }
  }

  const uploadDoc = async (docId: string, file: File) => {
    try {
      const fd = new FormData()
      fd.append("file", file)
      const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/upload`, {
        method: "POST",
        credentials: "include",
        headers,
        body: fd,
        signal: AbortSignal.timeout(20000),
      })
      const body = await res.json().catch(() => ({}))
      setToast(res.ok ? "Document uploaded for review." : body.error || "Upload failed.")
      if (res.ok) void loadData()
    } catch {
      setToast("Network error while uploading document.")
    }
  }

  const reviewDoc = async (docId: string, status: "VERIFIED" | "REJECTED", reasonNote?: string) => {
    let reviewNote = reasonNote?.trim() || ""
    if (status === "REJECTED" && !reviewNote) {
      setRejectDocId(docId)
      setRejectReason("")
      return
    }
    try {
      const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/review`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ status, reviewNote }),
        signal: AbortSignal.timeout(20000),
      })
      setToast(res.ok ? `Document marked ${status}.` : "Failed to update document status.")
      if (res.ok) void loadData()
    } catch {
      setToast("Network error while updating document status.")
    }
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto px-4 py-2">
      <div className="border-b border-gray-200/80 pb-4">
        <h1 className="text-2xl font-extrabold tracking-tight text-gray-900">
          {portal === "candidate" ? "Onboarding & Documents" : "Pre-boarding & Documents"}
        </h1>
        <p className="text-xs text-gray-500 mt-1">
          {portal === "candidate"
            ? "Track your joining checklist and upload requested verification documents."
            : "Monitor accepted candidates' onboarding tasks and verify uploaded documents."}
        </p>
      </div>
      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800" role="alert">
          {loadError}
        </div>
      )}

      {toast && (
        <div className="rounded-xl bg-sky-50 border border-sky-200 px-4 py-2.5 text-xs font-medium text-sky-900 flex justify-between">
          <span>{toast}</span>
          <button type="button" onClick={() => setToast("")} className="font-bold cursor-pointer">×</button>
        </div>
      )}

      {portal === "candidate" && tasks.length > 0 && (
        <Card className="p-5 space-y-2">
          <div className="flex justify-between text-xs font-bold">
            <span>Joining Readiness</span>
            <span>{progress}%</span>
          </div>
          <Progress value={progress} tone="green" />
        </Card>
      )}

      {loading ? (
        <Card className="p-8 text-center text-sm text-gray-500">Loading onboarding details...</Card>
      ) : tasks.length === 0 && docs.length === 0 ? (
        <EmptyState
          icon={<CheckCircle2 size={28} />}
          title="No active onboarding tasks"
          description="Tasks and document requests appear automatically once an offer is accepted."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-bold text-gray-900">Checklist Tasks ({tasks.length})</h2>
            <div className="divide-y divide-gray-100">
              {tasks.map((t) => {
                const handover = backupHandovers[t.id]
                const incomingDeps = dependencies.filter((d) => d.targetTaskId === t.id)
                const blockingDeps = incomingDeps.filter((d) => !d.unlockedAt)
                const unlockedDeps = incomingDeps.filter((d) => Boolean(d.unlockedAt))
                return (
                  <div key={t.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className={`text-sm ${t.status === "COMPLETED" ? "line-through text-gray-400" : "text-gray-900"}`}>
                          {t.title}
                        </strong>
                        {blockingDeps.length > 0 && (
                          <Badge tone="amber">Blocked ({blockingDeps.length})</Badge>
                        )}
                        {blockingDeps.length === 0 && unlockedDeps.length > 0 && (
                          <Badge tone="green">Unlocked once</Badge>
                        )}
                      </div>
                      <p className="text-xs text-gray-500">
                        {portal === "candidate"
                          ? t.organization?.name || ""
                          : t.candidate?.user?.fullName || ""}{" "}
                        · Owner: {t.ownerRole}
                      </p>
                      {blockingDeps.map((d) => (
                        <p key={d.id} className="text-[11px] text-amber-800 mt-0.5">
                          Waiting on: <strong>{d.prerequisiteLabel}</strong>
                        </p>
                      ))}
                      {unlockedDeps.map((d) => (
                        <p key={d.id} className="text-[11px] text-emerald-700 mt-0.5">
                          Unlocked by {d.prerequisiteLabel} · {d.unlockedAt ? new Date(d.unlockedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : ""} (once)
                        </p>
                      ))}
                      {handover && (
                        <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2 py-1 mt-1 inline-block">
                          Backup: <strong>{handover.backupOwner}</strong> (transferred from {handover.originalOwner}) · {handover.reason} ·{" "}
                          {new Date(handover.handedOverAt).toLocaleDateString()} (local)
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {portal === "employer" && t.status !== "COMPLETED" && (
                        <Button
                          variant="secondary"
                          className="h-8 text-xs"
                          onClick={() => openHandoverModal(t)}
                        >
                          {handover ? "Edit Backup" : "Backup Owner"}
                        </Button>
                      )}
                      {((portal === "candidate" && t.ownerRole === "CANDIDATE") ||
                        (portal === "employer" && t.ownerRole !== "CANDIDATE")) ? (
                        <Button variant={t.status === "COMPLETED" ? "secondary" : "primary"} onClick={() => void toggleTask(t)}>
                          {t.status === "COMPLETED" ? "Done" : "Complete"}
                        </Button>
                      ) : (
                        <Badge tone={t.status === "COMPLETED" ? "green" : "neutral"}>
                          {t.status === "COMPLETED" ? "Done" : `Assigned: ${t.ownerRole}`}
                        </Badge>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          </Card>

          <Card className="p-5 space-y-3">
            <h2 className="text-sm font-bold text-gray-900">Document Exchange ({docs.length})</h2>
            {docs.length === 0 ? (
              <p className="text-xs text-gray-500">No documents requested yet.</p>
            ) : (
              <div className="divide-y divide-gray-100">
                {docs.map((d) => (
                  <div key={d.id} className="py-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-gray-900">
                        <FileText size={14} /> {d.label}
                      </span>
                      <Badge tone={d.status === "VERIFIED" ? "green" : d.status === "REJECTED" ? "red" : "amber"}>
                        {d.status}
                      </Badge>
                    </div>
                    {portal === "candidate" && d.status !== "VERIFIED" && (
                      <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0369A1] cursor-pointer">
                        <Upload size={13} /> Upload file
                        <input
                          type="file"
                          className="hidden"
                          accept=".pdf,.docx,.png,.jpg,.jpeg"
                          onChange={(e) => {
                            const f = e.target.files?.[0]
                            e.target.value = ""
                            if (f) void uploadDoc(d.id, f)
                          }}
                        />
                      </label>
                    )}
                    {portal === "employer" && d.status === "UPLOADED" && (
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={`/api/documents/${encodeURIComponent(d.id)}/download`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="btn btn-secondary"
                        >
                          View file
                        </a>
                        <Button onClick={() => void reviewDoc(d.id, "VERIFIED")}>Verify</Button>
                        <Button variant="secondary" onClick={() => void reviewDoc(d.id, "REJECTED")}>Reject</Button>
                      </div>
                    )}
                    {/* MC-103: Page-level packet replacement */}
                    <div className="pt-1">
                      <button
                        type="button"
                        className="text-[11px] font-semibold text-sky-700 hover:underline cursor-pointer"
                        onClick={() => setExpandedDocId(expandedDocId === d.id ? null : d.id)}
                      >
                        {expandedDocId === d.id ? "Hide packet pages" : "Manage packet pages (MC-103 · local)"}
                      </button>
                      {expandedDocId === d.id && (
                        <div className="mt-2 rounded-lg border border-gray-200 bg-gray-50 p-2.5 space-y-1.5 text-[11px]">
                          {getPacketPages(d.id).map((pg) => (
                            <div key={pg.id} className="flex flex-wrap items-center justify-between gap-2 bg-white border border-gray-200 rounded px-2 py-1.5">
                              <div>
                                <strong className="text-gray-800">{pg.label}</strong>
                                <span className="text-gray-400"> · {pg.fileName}</span>
                              </div>
                              <div className="flex items-center gap-1.5">
                                <Badge tone={pg.status === "ACCEPTED" ? "green" : pg.status === "REJECTED" ? "red" : "amber"}>
                                  {pg.status}
                                </Badge>
                                {portal === "employer" && (
                                  <>
                                    <button
                                      type="button"
                                      className="text-emerald-700 font-semibold cursor-pointer"
                                      onClick={() => updatePacketPage(d.id, pg.id, { status: "ACCEPTED" })}
                                    >
                                      Accept
                                    </button>
                                    <button
                                      type="button"
                                      className="text-rose-700 font-semibold cursor-pointer"
                                      onClick={() => updatePacketPage(d.id, pg.id, { status: "REJECTED" })}
                                    >
                                      Reject
                                    </button>
                                  </>
                                )}
                                {portal === "candidate" && pg.status === "REJECTED" && (
                                  <label className="text-sky-700 font-semibold cursor-pointer">
                                    Replace page
                                    <input
                                      type="file"
                                      className="hidden"
                                      accept=".pdf,.png,.jpg,.jpeg"
                                      onChange={(e) => {
                                        const f = e.target.files?.[0]
                                        e.target.value = ""
                                        if (f) updatePacketPage(d.id, pg.id, { status: "UPLOADED", fileName: f.name })
                                      }}
                                    />
                                  </label>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* MC-108: Start Date Hold Control */}
      {portal === "employer" && (
        <Card className={`p-5 space-y-3 ${startHold.paused ? "border-amber-300 bg-amber-50/60" : ""}`}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-gray-900">
                Start Date Hold · Welcome &amp; Dispatch Pause (MC-108 · Local)
              </h2>
              <p className="text-xs text-gray-500">
                Pause scheduled welcome messages and equipment dispatches whenever a start date becomes uncertain.
              </p>
            </div>
            <Badge tone={startHold.paused ? "amber" : "green"}>
              {startHold.paused ? "ON HOLD — Dispatches Paused" : "ACTIVE"}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={holdReasonDraft}
              onChange={(e) => setHoldReasonDraft(e.target.value)}
              placeholder="Reason for hold (e.g. Awaiting visa clearance)"
              className="h-9 text-xs flex-1 min-w-[220px]"
            />
            <Button
              type="button"
              variant={startHold.paused ? "primary" : "secondary"}
              className="h-9 text-xs"
              onClick={toggleStartHold}
            >
              {startHold.paused ? "Resume Welcome & Dispatches" : "Pause Start Date"}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2 text-[11px]">
            <Badge tone={startHold.paused ? "amber" : "neutral"}>
              Welcome messages: {startHold.paused ? "Paused" : "Scheduled"}
            </Badge>
            <Badge tone={startHold.paused ? "amber" : "neutral"}>
              Equipment dispatches: {startHold.paused ? "Paused" : "Active"}
            </Badge>
            {startHold.paused && startHold.reason && (
              <span className="text-amber-900">Reason: {startHold.reason}</span>
            )}
          </div>
        </Card>
      )}

      {/* MC-107: One-Page First-Day Brief */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-2">
          <div>
            <h2 className="text-sm font-bold text-gray-900">One-Page First-Day Brief (MC-107 · Local)</h2>
            <p className="text-xs text-gray-500">
              Live arrival time, host, and location. Updating the host updates the brief opened from any existing invite.
            </p>
          </div>
          <Button type="button" variant="secondary" className="h-8 text-xs" onClick={() => setBriefModalOpen(true)}>
            Open One-Page Brief
          </Button>
        </div>
        {portal === "employer" ? (
          <form onSubmit={saveBrief} className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end text-xs">
            <label className="font-semibold text-gray-700">
              Arrival Time
              <Input
                value={firstDayBrief.arrivalTime}
                onChange={(e) => setFirstDayBrief((b) => ({ ...b, arrivalTime: e.target.value }))}
                className="mt-1 h-9 text-xs"
              />
            </label>
            <label className="font-semibold text-gray-700">
              Day 1 Host
              <Input
                value={firstDayBrief.host}
                onChange={(e) => setFirstDayBrief((b) => ({ ...b, host: e.target.value }))}
                className="mt-1 h-9 text-xs"
              />
            </label>
            <label className="font-semibold text-gray-700">
              Location / Meeting Point
              <Input
                value={firstDayBrief.location || jobLocation}
                onChange={(e) => setFirstDayBrief((b) => ({ ...b, location: e.target.value }))}
                placeholder="e.g. Tower B, Floor 4"
                className="mt-1 h-9 text-xs"
              />
            </label>
            <Button type="submit" className="h-9 text-xs">Save Brief</Button>
          </form>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
            <div className="rounded-lg bg-gray-50 border border-gray-100 p-2.5">
              <span className="text-gray-500 block">Arrival Time</span>
              <strong>{firstDayBrief.arrivalTime}</strong>
            </div>
            <div className="rounded-lg bg-gray-50 border border-gray-100 p-2.5">
              <span className="text-gray-500 block">Host</span>
              <strong>{firstDayBrief.host}</strong>
            </div>
            <div className="rounded-lg bg-gray-50 border border-gray-100 p-2.5">
              <span className="text-gray-500 block">Location</span>
              <strong>{firstDayBrief.location || jobLocation || "TBD"}</strong>
            </div>
          </div>
        )}
      </Card>

      {/* MC-106: Partial Equipment Delivery Confirmation by Item */}
      <Card className="p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-gray-100 pb-3">
          <div>
            <h2 className="text-sm font-bold text-gray-900">Equipment Delivery Confirmation (by item)</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Confirm each item independently so a missing accessory stays open while received items are closed. Stored locally in this browser.
            </p>
          </div>
          {equipmentItems.length > 0 && (
            <div className="flex items-center gap-1.5 text-[11px] shrink-0">
              <Badge tone="green">
                {equipmentItems.filter((i) => i.status === "RECEIVED").length} received
              </Badge>
              <Badge tone={equipmentItems.some((i) => i.status !== "RECEIVED") ? "amber" : "neutral"}>
                {equipmentItems.filter((i) => i.status !== "RECEIVED").length} open / missing
              </Badge>
            </div>
          )}
        </div>
        {portal === "employer" && (
          <form onSubmit={handleAddEquipment} className="flex flex-wrap gap-2">
            <Input
              value={newEquipmentName}
              onChange={(e) => setNewEquipmentName(e.target.value)}
              placeholder="Add item (e.g. Laptop, Charger, Access Badge)"
              className="h-9 text-xs flex-1 min-w-[200px]"
            />
            <Button type="submit" className="h-9 text-xs" disabled={!newEquipmentName.trim()}>
              Add Item
            </Button>
          </form>
        )}
        {equipmentItems.length === 0 ? (
          <p className="text-xs text-gray-500">
            No equipment items tracked yet. {portal === "employer" ? "Add items above to begin item-level tracking." : "Items added by your employer will appear here."}
          </p>
        ) : (
          <div className="divide-y divide-gray-100">
            {equipmentItems.map((item) => (
              <div key={item.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2">
                  <strong className="text-gray-900">{item.name}</strong>
                  <Badge tone={item.status === "RECEIVED" ? "green" : item.status === "MISSING" ? "red" : "amber"}>
                    {item.status}
                  </Badge>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant={item.status === "RECEIVED" ? "primary" : "secondary"}
                    className="h-7 text-[11px] px-2.5"
                    onClick={() => updateEquipmentStatus(item.id, "RECEIVED")}
                  >
                    Received
                  </Button>
                  <Button
                    type="button"
                    variant={item.status === "MISSING" ? "danger" : "secondary"}
                    className="h-7 text-[11px] px-2.5"
                    onClick={() => updateEquipmentStatus(item.id, "MISSING")}
                  >
                    Missing
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    className="h-7 text-[11px] px-2.5"
                    onClick={() => updateEquipmentStatus(item.id, "PENDING")}
                  >
                    Open
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {portal === "employer" && (
        <Card className="p-5 space-y-3">
          <div className="border-b border-gray-100 pb-3">
            <h2 className="text-sm font-bold text-gray-900">Task Dependencies &amp; Unlocks (MC-102)</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Link a prerequisite document verification or task completion to unlock a downstream task exactly once. Stored locally in this browser.
            </p>
          </div>
          <form onSubmit={handleAddDependency} className="grid grid-cols-1 md:grid-cols-3 gap-2">
            <Select value={depPrereqKey} onChange={(e) => setDepPrereqKey(e.target.value)} className="h-9 text-xs">
              <option value="">Select prerequisite...</option>
              {docs.map((d) => (
                <option key={`doc:${d.id}`} value={`doc:${d.id}`}>
                  Doc verified: {d.label} ({d.status})
                </option>
              ))}
              {tasks.map((t) => (
                <option key={`task:${t.id}`} value={`task:${t.id}`}>
                  Task done: {t.title} ({t.status})
                </option>
              ))}
            </Select>
            <Select value={depTargetTaskId} onChange={(e) => setDepTargetTaskId(e.target.value)} className="h-9 text-xs">
              <option value="">Select downstream task...</option>
              {tasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </Select>
            <Button type="submit" className="h-9 text-xs" disabled={!depPrereqKey || !depTargetTaskId}>
              Add Dependency
            </Button>
          </form>
          {dependencies.length > 0 && (
            <div className="divide-y divide-gray-100 text-xs">
              {dependencies.map((d) => {
                const target = tasks.find((t) => t.id === d.targetTaskId)
                return (
                  <div key={d.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>{d.prerequisiteLabel}</strong> → <strong>{target?.title || d.targetTaskId}</strong>{" "}
                      {d.unlockedAt ? (
                        <Badge tone="green">Unlocked once</Badge>
                      ) : (
                        <Badge tone="amber">Waiting</Badge>
                      )}
                    </span>
                    <Button type="button" variant="secondary" className="h-7 text-[11px] px-2" onClick={() => removeDependency(d.id)}>
                      Remove
                    </Button>
                  </div>
                )
              })}
            </div>
          )}
        </Card>
      )}

      {portal === "employer" && (
        <Card className="p-5 space-y-3">
          <div className="border-b border-gray-100 pb-3">
            <h2 className="text-sm font-bold text-gray-900">First-Day Attendance Reconciliation by Cohort (MC-109)</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              Compare accepted offers against confirmed first-day attendance. Deferring a start moves the candidate to the new cohort without marking them as a no-show. Attendance updates are stored locally in this browser.
            </p>
          </div>
          {acceptedOffers.length === 0 ? (
            <p className="text-xs text-gray-500">No accepted offers found to reconcile yet.</p>
          ) : (() => {
            const cohorts = new Map<string, Array<{ offer: AcceptedOfferRow; record: AttendanceRecord; effectiveDate: string | null }>>()
            const deferredOutCount = new Map<string, number>()

            for (const offer of acceptedOffers) {
              const record = attendanceMap[offer.id] ?? { status: "Pending" as const, updatedAt: "" }
              const originalKey = cohortKeyFromDate(offer.joiningDate)
              const isDeferredWithDate = record.status === "Deferred" && Boolean(record.deferredTo)
              const effectiveDate = isDeferredWithDate ? record.deferredTo! : offer.joiningDate
              const effectiveKey = cohortKeyFromDate(effectiveDate)

              if (isDeferredWithDate && originalKey !== effectiveKey) {
                deferredOutCount.set(originalKey, (deferredOutCount.get(originalKey) || 0) + 1)
              }

              const list = cohorts.get(effectiveKey) || []
              list.push({ offer, record, effectiveDate })
              cohorts.set(effectiveKey, list)
            }

            const sortedKeys = Array.from(new Set([...cohorts.keys(), ...deferredOutCount.keys()])).sort()
            return (
              <div className="space-y-3">
                {sortedKeys.map((key) => {
                  const rows = cohorts.get(key) || []
                  const confirmed = rows.filter((r) => r.record.status === "Confirmed").length
                  const noShow = rows.filter((r) => r.record.status === "No-show").length
                  const pending = rows.filter((r) => r.record.status === "Pending" || r.record.status === "Deferred").length
                  const movedOut = deferredOutCount.get(key) || 0
                  return (
                    <div key={key} className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <strong className="text-xs text-gray-900">{cohortLabel(key)} Cohort</strong>
                        <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                          <Badge tone="blue">{rows.length} accepted</Badge>
                          <Badge tone="green">{confirmed} confirmed</Badge>
                          <Badge tone="neutral">{pending} pending</Badge>
                          <Badge tone={noShow > 0 ? "red" : "neutral"}>{noShow} no-show</Badge>
                          {movedOut > 0 && <Badge tone="amber">{movedOut} deferred out</Badge>}
                        </div>
                      </div>
                      {rows.length > 0 && (
                        <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
                          {rows.map(({ offer, record, effectiveDate }) => (
                            <div key={offer.id} className="p-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                              <div>
                                <strong className="text-gray-900">{offer.candidateName}</strong>
                                <span className="text-gray-500"> · {offer.roleTitle}</span>
                                <span className="block text-[10px] text-gray-400">
                                  Target start: {effectiveDate ? new Date(effectiveDate).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "TBD"}
                                  {record.status === "Deferred" && record.deferredTo ? " (deferred into this cohort)" : ""}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Button
                                  type="button"
                                  variant={record.status === "Confirmed" ? "primary" : "secondary"}
                                  className="h-7 text-[11px] px-2"
                                  onClick={() => updateAttendance(offer.id, "Confirmed")}
                                >
                                  Confirmed
                                </Button>
                                <Button
                                  type="button"
                                  variant={record.status === "No-show" ? "danger" : "secondary"}
                                  className="h-7 text-[11px] px-2"
                                  onClick={() => updateAttendance(offer.id, "No-show")}
                                >
                                  No-show
                                </Button>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  className="h-7 text-[11px] px-2"
                                  onClick={() => {
                                    setDeferOfferId(offer.id)
                                    setDeferNewDate(record.deferredTo?.slice(0, 10) || "")
                                  }}
                                >
                                  Defer Start
                                </Button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          })()}
        </Card>
      )}

      {portal === "employer" && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 border-b border-gray-100 pb-3">
            <div>
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                <MapPin size={14} className="text-sky-600" />
                Checklist Calculator by Location &amp; Work Arrangement
              </h2>
              <p className="text-xs text-gray-500 mt-0.5">
                Preview derived joining tasks before assigning them. Switching to Remote replaces desk setup with delivery arrangements.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-2.5">
              <label className="text-xs font-semibold text-gray-700">
                Work Arrangement
                <Select
                  value={workArrangement}
                  onChange={(e) => setWorkArrangement(e.target.value as WorkArrangement)}
                  className="mt-1 h-9 text-xs"
                >
                  <option value="On-site">On-site</option>
                  <option value="Hybrid">Hybrid</option>
                  <option value="Remote">Remote</option>
                </Select>
              </label>
              <label className="text-xs font-semibold text-gray-700">
                Job Location
                <Input
                  value={jobLocation}
                  onChange={(e) => setJobLocation(e.target.value)}
                  placeholder="e.g. Hyderabad, Bengaluru"
                  className="mt-1 h-9 text-xs w-52"
                />
              </label>
            </div>
          </div>

          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
            {checklistPreview.map((item) => (
              <li
                key={item.key}
                className="flex items-center justify-between gap-2 rounded-lg border border-gray-100 bg-gray-50 px-3 py-2"
              >
                <span className="font-medium text-gray-800">{item.label}</span>
                <Badge tone="neutral">{item.owner}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* MC-110: Single Most Confusing Joining Task Feedback */}
      <Card className="p-5 space-y-3">
        <div className="border-b border-gray-100 pb-2">
          <h2 className="text-sm font-bold text-gray-900">Most Confusing Joining Task Feedback (MC-110 · Local)</h2>
          <p className="text-xs text-gray-500">
            {portal === "candidate"
              ? "Tell the hiring team which single joining task felt most confusing."
              : "Responses grouped by task template to guide checklist improvements."}
          </p>
        </div>
        {portal === "candidate" ? (
          <form onSubmit={submitConfusingTaskFeedback} className="grid grid-cols-1 md:grid-cols-3 gap-2 items-end text-xs">
            <label className="font-semibold text-gray-700">
              Most Confusing Task
              <Select
                value={confusingTaskTitle}
                onChange={(e) => setConfusingTaskTitle(e.target.value)}
                className="mt-1 h-9 text-xs"
              >
                <option value="">Select one task...</option>
                {Array.from(
                  new Set([
                    ...tasks.map((t) => t.title),
                    ...checklistPreview.map((c) => c.label),
                  ]),
                ).map((label) => (
                  <option key={label} value={label}>{label}</option>
                ))}
              </Select>
            </label>
            <label className="font-semibold text-gray-700">
              What was unclear? (optional)
              <Input
                value={confusingTaskComment}
                onChange={(e) => setConfusingTaskComment(e.target.value)}
                placeholder="e.g. Unsure which ID format to upload"
                className="mt-1 h-9 text-xs"
              />
            </label>
            <Button type="submit" className="h-9 text-xs" disabled={!confusingTaskTitle}>
              Submit Feedback
            </Button>
          </form>
        ) : taskFeedbackList.length === 0 ? (
          <p className="text-xs text-gray-500">No candidate task-confusion responses recorded yet.</p>
        ) : (
          <div className="space-y-2 text-xs">
            {Array.from(
              taskFeedbackList.reduce((map, item) => {
                const list = map.get(item.taskTitle) || []
                list.push(item)
                map.set(item.taskTitle, list)
                return map
              }, new Map<string, TaskConfusionFeedback[]>()),
            ).map(([taskTitle, items]) => (
              <div key={taskTitle} className="rounded-lg border border-gray-200 bg-gray-50 p-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <strong className="text-gray-900">{taskTitle}</strong>
                  {items.some((i) => i.comment) && (
                    <p className="text-[11px] text-gray-600 mt-0.5">
                      {items.filter((i) => i.comment).map((i) => `"${i.comment}"`).join(" · ")}
                    </p>
                  )}
                </div>
                <Badge tone="amber">{items.length} report(s)</Badge>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Modal
        open={briefModalOpen}
        onClose={() => setBriefModalOpen(false)}
        title="First-Day Brief (One-Page Summary)"
        footer={
          <>
            <Button variant="secondary" onClick={() => window.print()}>Print Brief</Button>
            <Button onClick={() => setBriefModalOpen(false)}>Close</Button>
          </>
        }
      >
        <div className="space-y-3 text-xs text-gray-700">
          <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 space-y-2">
            <div className="flex justify-between">
              <span className="text-gray-500">Arrival Time</span>
              <strong className="text-gray-900">{firstDayBrief.arrivalTime}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Day 1 Host</span>
              <strong className="text-gray-900">{firstDayBrief.host}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Location</span>
              <strong className="text-gray-900">{firstDayBrief.location || jobLocation || "TBD"}</strong>
            </div>
          </div>
          {firstDayBrief.notes && <p className="text-gray-600">{firstDayBrief.notes}</p>}
          <p className="text-[10px] text-gray-400">
            Live record — reflects the latest host update.
            {firstDayBrief.updatedAt ? ` Updated ${new Date(firstDayBrief.updatedAt).toLocaleString("en-IN")}.` : ""}
          </p>
        </div>
      </Modal>

      <Modal
        open={Boolean(deferOfferId)}
        onClose={() => {
          setDeferOfferId(null)
          setDeferNewDate("")
        }}
        title="Defer Start Date to New Cohort"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setDeferOfferId(null)
                setDeferNewDate("")
              }}
            >
              Cancel
            </Button>
            <Button
              disabled={!deferOfferId || !deferNewDate}
              onClick={() => {
                if (!deferOfferId || !deferNewDate) return
                updateAttendance(deferOfferId, "Deferred", deferNewDate)
                setDeferOfferId(null)
                setDeferNewDate("")
              }}
            >
              Move to New Cohort
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-xs text-gray-700">
          <p className="text-gray-500">
            Select the new start date. The candidate moves to the new cohort and is not counted as a no-show.
          </p>
          <label className="block font-semibold text-gray-800">
            New Target Start Date
            <Input
              type="date"
              value={deferNewDate}
              onChange={(e) => setDeferNewDate(e.target.value)}
              className="mt-1"
            />
          </label>
        </div>
      </Modal>

      <Modal
        open={Boolean(rejectDocId)}
        onClose={() => {
          setRejectDocId(null)
          setRejectReason("")
        }}
        title="Reject Document"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setRejectDocId(null)
                setRejectReason("")
              }}
            >
              Cancel
            </Button>
            <Button
              variant="danger"
              disabled={!rejectReason.trim()}
              onClick={() => {
                if (!rejectDocId || !rejectReason.trim()) return
                const targetId = rejectDocId
                const reason = rejectReason.trim()
                setRejectDocId(null)
                setRejectReason("")
                void reviewDoc(targetId, "REJECTED", reason)
              }}
            >
              Confirm Rejection
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          <label htmlFor="onboarding-reject-reason" className="block text-xs font-semibold text-gray-700">
            Reason for rejection (required)
          </label>
          <textarea
            id="onboarding-reject-reason"
            className="input min-h-[100px] py-2 text-xs w-full"
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Explain why this document cannot be verified..."
            aria-label="Reason for rejecting document"
            required
          />
        </div>
      </Modal>

      <Modal
        open={Boolean(handoverTask)}
        onClose={() => setHandoverTask(null)}
        title={`Backup Owner Handover · ${handoverTask?.title || ""}`}
        footer={
          <>
            {handoverTask && backupHandovers[handoverTask.id] && (
              <Button
                variant="secondary"
                onClick={() => handleClearHandover(handoverTask.id)}
              >
                Clear Backup
              </Button>
            )}
            <Button variant="secondary" onClick={() => setHandoverTask(null)}>
              Cancel
            </Button>
            <Button
              type="submit"
              form="backup-handover-form"
              disabled={!backupOwnerInput.trim()}
            >
              Confirm Handover
            </Button>
          </>
        }
      >
        <form id="backup-handover-form" onSubmit={handleSaveHandover} className="space-y-3 text-xs text-gray-700">
          <p className="text-gray-500">
            Designate a backup owner while primary owner <strong>{handoverTask?.ownerRole}</strong> is unavailable. The handover remains visible alongside the original owner (stored locally in this browser until backend schema supports backup owners).
          </p>
          <label className="block font-semibold text-gray-800">
            Backup Owner Name / Role
            <Input
              value={backupOwnerInput}
              onChange={(e) => setBackupOwnerInput(e.target.value)}
              placeholder="e.g. Priya Sharma (People Ops Backup)"
              className="mt-1"
              required
            />
          </label>
          <label className="block font-semibold text-gray-800">
            Reason for Handover
            <Input
              value={handoverReasonInput}
              onChange={(e) => setHandoverReasonInput(e.target.value)}
              placeholder="e.g. Primary coordinator on leave"
              className="mt-1"
            />
          </label>
        </form>
      </Modal>
    </div>
  )
}

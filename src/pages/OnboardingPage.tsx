import { useEffect, useState } from "react"
import { CheckCircle2, FileText, Upload } from "lucide-react"
import { Badge, Button, Card, EmptyState, Progress } from "../components/ui"
import { useAuth } from "../context/AuthContext"

type TaskItem = {
  id: string
  title: string
  ownerRole: string
  status: "PENDING" | "IN_PROGRESS" | "COMPLETED"
  dueDate: string | null
  organization?: { name: string }
  application?: { job?: { title: string } }
  candidate?: { user?: { fullName: string; email: string } }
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

  const loadData = async () => {
    setLoading(true)
    try {
      if (portal === "candidate") {
        const res = await fetch("/api/onboarding/me", { credentials: "include", headers })
        const data = await res.json().catch(() => ({}))
        setTasks(Array.isArray(data.tasks) ? data.tasks : [])
        setDocs(Array.isArray(data.documents) ? data.documents : [])
        setProgress(Number(data.progress || 0))
      } else {
        const [tRes, dRes] = await Promise.all([
          fetch("/api/onboarding/org", { credentials: "include", headers }),
          fetch("/api/documents/org", { credentials: "include", headers }),
        ])
        const tData = await tRes.json().catch(() => ({}))
        const dData = await dRes.json().catch(() => ({}))
        setTasks(Array.isArray(tData.tasks) ? tData.tasks : [])
        setDocs(Array.isArray(dData.documents) ? dData.documents : [])
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadData()
  }, [portal, token])

  const toggleTask = async (task: TaskItem) => {
    const nextStatus = task.status === "COMPLETED" ? "PENDING" : "COMPLETED"
    const res = await fetch(`/api/onboarding/tasks/${encodeURIComponent(task.id)}`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ status: nextStatus }),
    })
    if (!res.ok) {
      setToast("Could not update onboarding task.")
      return
    }
    void loadData()
  }

  const uploadDoc = async (docId: string, file: File) => {
    const fd = new FormData()
    fd.append("file", file)
    const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/upload`, {
      method: "POST",
      credentials: "include",
      headers,
      body: fd,
    })
    const body = await res.json().catch(() => ({}))
    setToast(res.ok ? "Document uploaded for review." : body.error || "Upload failed.")
    if (res.ok) void loadData()
  }

  const reviewDoc = async (docId: string, status: "VERIFIED" | "REJECTED") => {
    let reviewNote = ""
    if (status === "REJECTED") {
      const reason = window.prompt("Enter a reason for rejecting this document:")?.trim() || ""
      if (!reason) {
        setToast("Rejection cancelled — a reason is required.")
        return
      }
      reviewNote = reason
    }
    const res = await fetch(`/api/documents/${encodeURIComponent(docId)}/review`, {
      method: "PATCH",
      credentials: "include",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ status, reviewNote }),
    })
    setToast(res.ok ? `Document marked ${status}.` : "Failed to update document status.")
    if (res.ok) void loadData()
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
              {tasks.map((t) => (
                <div key={t.id} className="py-3 flex items-center justify-between gap-3">
                  <div>
                    <strong className={`text-sm ${t.status === "COMPLETED" ? "line-through text-gray-400" : "text-gray-900"}`}>
                      {t.title}
                    </strong>
                    <p className="text-xs text-gray-500">
                      {portal === "candidate"
                        ? t.organization?.name || ""
                        : t.candidate?.user?.fullName || ""}{" "}
                      · Owner: {t.ownerRole}
                    </p>
                  </div>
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
              ))}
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
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}

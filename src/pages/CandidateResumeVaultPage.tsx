import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router"
import { useAppState, type ResumeVersion } from "../context/AppStateContext"
import { useAuth } from "../context/AuthContext"
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FilePlus,
  FileText,
  FileUp,
  GitBranch,
  Plus,
  Sparkles,
  Star,
  Tag,
  Trash2,
  WandSparkles,
} from "lucide-react"
import {
  Badge,
  Button,
  Card,
  Input,
  Modal,
  Progress,
  Select,
} from "../components/ui"
import { ResumeSplitViewer } from "../components/ResumeSplitViewer"
import { ResumeReviewDialog } from "../components/ResumeReviewDialog"

export type { ResumeVersion }

export function CandidateResumeVaultPage() {
  const navigate = useNavigate()
  const {
    resumeVersions: versions,
    setResumeVersions: setVersions,
    candidateProfile,
    jobsList,
    applicationsList,
  } = useAppState("jobs", "resumes", "profile", "applications")
  const { token, user } = useAuth()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [selectedFileName, setSelectedFileName] = useState("")
  const [selectedFileSize, setSelectedFileSize] = useState("")
  const [selectedPreviewCv, setSelectedPreviewCv] = useState<ResumeVersion | null>(null)
  const [tailorModalCv, setTailorModalCv] = useState<ResumeVersion | null>(null)
  const [archiveTargetCv, setArchiveTargetCv] = useState<ResumeVersion | null>(null)
  const [sourceFixCv, setSourceFixCv] = useState<ResumeVersion | null>(null)
  const [sourceFixOldText, setSourceFixOldText] = useState("")
  const [sourceFixNewText, setSourceFixNewText] = useState("")
  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [newCvTitle, setNewCvTitle] = useState("")
  const [newCvTarget, setNewCvTarget] = useState("")
  const [uploading, setUploading] = useState(false)
  const [toast, setToast] = useState("")
  const versionsRef = useRef(versions)
  versionsRef.current = versions
  const tailorJobs = jobsList.filter((job) => job.status === "Active")

  // MC-153: local-only lineage map tracking which tailored CVs were duplicated from a shared source
  const lineageStorageKey = `mc_resume_source_lineage_${user?.id ?? "anon"}`
  const [lineageMap, setLineageMap] = useState<
    Record<string, { parentId: string; independent?: boolean }>
  >(() => {
    try {
      const raw = localStorage.getItem(lineageStorageKey)
      if (!raw) return {}
      const parsed = JSON.parse(raw)
      return parsed && typeof parsed === "object" ? parsed : {}
    } catch {
      return {}
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem(lineageStorageKey, JSON.stringify(lineageMap))
    } catch {
      // ignore storage errors
    }
  }, [lineageStorageKey, lineageMap])

  // MC-159: private short labels (local-only) to distinguish versions with identical filenames
  const privateLabelsKey = `mc_resume_private_labels_${user?.id ?? "anon"}`
  const [privateLabels, setPrivateLabels] = useState<Record<string, string>>(() => {
    try {
      const raw = localStorage.getItem(privateLabelsKey)
      return raw ? (JSON.parse(raw) as Record<string, string>) : {}
    } catch {
      return {}
    }
  })
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null)
  const [labelDraft, setLabelDraft] = useState("")

  useEffect(() => {
    try {
      localStorage.setItem(privateLabelsKey, JSON.stringify(privateLabels))
    } catch {
      // ignore storage errors
    }
  }, [privateLabelsKey, privateLabels])

  const duplicateFileNames = new Set<string>()
  const fileNameCounts = new Map<string, number>()
  versions.forEach((v) => {
    const key = v.fileName.trim().toLowerCase()
    if (!key) return
    const next = (fileNameCounts.get(key) || 0) + 1
    fileNameCounts.set(key, next)
    if (next > 1) duplicateFileNames.add(key)
  })

  // MC-156: preserve page position per file when switching between Preview and Extracted Text
  const pagePositionsKey = `mc_resume_page_pos_${user?.id ?? "anon"}`
  const [previewTab, setPreviewTab] = useState<"preview" | "text">("preview")
  const [pagePositions, setPagePositions] = useState<Record<string, number>>(() => {
    try {
      const raw = localStorage.getItem(pagePositionsKey)
      return raw ? (JSON.parse(raw) as Record<string, number>) : {}
    } catch {
      return {}
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(pagePositionsKey, JSON.stringify(pagePositions))
    } catch {
      // ignore storage errors
    }
  }, [pagePositionsKey, pagePositions])

  // MC-160: partial OCR page diagnostics (local-only manual review log when backend omits page array)
  const ocrReportsKey = `mc_resume_ocr_pages_${user?.id ?? "anon"}`
  type OcrPageIssue = { page: number; status: "unreadable" | "missing"; note: string }
  const [ocrIssuesMap, setOcrIssuesMap] = useState<Record<string, OcrPageIssue[]>>(() => {
    try {
      const raw = localStorage.getItem(ocrReportsKey)
      return raw ? (JSON.parse(raw) as Record<string, OcrPageIssue[]>) : {}
    } catch {
      return {}
    }
  })
  const [ocrPageInput, setOcrPageInput] = useState("1")
  const [ocrStatusInput, setOcrStatusInput] = useState<"unreadable" | "missing">("unreadable")
  const [ocrNoteInput, setOcrNoteInput] = useState("")
  useEffect(() => {
    try {
      localStorage.setItem(ocrReportsKey, JSON.stringify(ocrIssuesMap))
    } catch {
      // ignore storage errors
    }
  }, [ocrReportsKey, ocrIssuesMap])

  const openLinkedApplicationsFor = (cv: ResumeVersion) => {
    const terminal = new Set(["Rejected", "Withdrawn", "Hired", "Joined"])
    return applicationsList.filter((app) => {
      if (terminal.has(app.stage)) return false
      if (app.resumeId && app.resumeId === cv.id) return true
      const used = (app.resumeUsed || "").trim().toLowerCase()
      if (!used) return false
      return (
        used === cv.title.trim().toLowerCase() ||
        used === cv.fileName.trim().toLowerCase()
      )
    })
  }

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(""), 4500)
    return () => clearTimeout(timer)
  }, [toast])

  const hasApiToken = Boolean(user && (!token || !token.startsWith("demo-local-")))
  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}

  const setDefaultVersion = async (id: string) => {
    const previousVersions = versions
    setVersions(versions.map((v) => ({ ...v, isDefault: v.id === id })))
    const target = versions.find((v) => v.id === id)

    if (hasApiToken && !id.startsWith("cv-ver-")) {
      try {
        const res = await fetch(`/api/resumes/${encodeURIComponent(id)}/default`, {
          method: "PATCH",
          credentials: "include",
          headers: authHeaders,
          signal: AbortSignal.timeout(20000),
        })
        if (!res.ok) {
          setVersions(previousVersions)
          setToast("Failed to update default resume on server.")
          return
        }
      } catch {
        setVersions(previousVersions)
        setToast("Network error while updating default resume.")
        return
      }
    }
    setToast(`Set "${target?.title}" as your primary default CV for 1-click applications!`)
  }

  const duplicateVersion = (cv: ResumeVersion) => {
    const persistedCount = versions.filter((v) => !v.id.startsWith("cv-ver-")).length
    if (persistedCount >= 5) {
      setToast("Vault limit reached (5 of 5 versions). Delete an older version before duplicating.")
      return
    }
    const newVersion: ResumeVersion = {
      ...cv,
      id: `cv-ver-${Date.now()}`,
      title: `${cv.title} (Copy)`,
      fileName: cv.fileName.replace(/(\.[^.]+)?$/, "_copy$1"),
      isDefault: false,
      lastUpdated: "Local Draft",
      downloadsCount: 0,
    }
    setVersions([...versions, newVersion])
    setLineageMap((prev) => ({
      ...prev,
      [newVersion.id]: { parentId: cv.id, independent: false },
    }))
    setToast(`Created local draft "${newVersion.title}" linked to "${cv.title}" (upload a file to persist to server)`)
  }

  const downloadResumeFile = async (cv: ResumeVersion) => {
    if (hasApiToken && !cv.id.startsWith("cv-ver-")) {
      try {
        const res = await fetch(`/api/resumes/${encodeURIComponent(cv.id)}/download`, {
          credentials: "include",
          headers: authHeaders,
          signal: AbortSignal.timeout(20000),
        })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { error?: string }
          setToast(err.error || `Download failed (HTTP ${res.status}).`)
          return
        }
        const blob = await res.blob()
        const url = URL.createObjectURL(blob)
        const a = document.createElement("a")
        a.href = url
        a.download = cv.fileName || `${cv.title}.pdf`
        document.body.appendChild(a)
        a.click()
        a.remove()
        setTimeout(() => URL.revokeObjectURL(url), 1000)
        setToast(`Downloaded ${cv.fileName} to your device.`)
        return
      } catch {
        setToast("Network error while downloading resume.")
        return
      }
    }
    const content = `${cv.title}\nTarget Role: ${cv.targetRole}\nSkills: ${cv.primarySkills.join(", ")}\n\nSummary:\n${cv.summary}\n`
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = cv.fileName.replace(/\.[^.]+$/i, ".txt") || `${cv.title}.txt`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    setToast(`Downloaded ${cv.title}.txt summary to your device.`)
  }

  const deleteVersion = async (id: string) => {
    if (versions.length <= 1) {
      setToast("Cannot delete the only resume in your vault. Keep at least 1 version.")
      return
    }
    const previousVersions = versions
    const target = versions.find((v) => v.id === id)
    const remaining = versions.filter((v) => v.id !== id)
    const nextVersions =
      target?.isDefault && remaining.length > 0
        ? remaining.map((v, idx) => ({ ...v, isDefault: idx === 0 }))
        : remaining
    setVersions(nextVersions)

    if (hasApiToken && !id.startsWith("cv-ver-")) {
      try {
        const res = await fetch(`/api/resumes/${encodeURIComponent(id)}`, {
          method: "DELETE",
          credentials: "include",
          headers: authHeaders,
          signal: AbortSignal.timeout(20000),
        })
        if (!res.ok) {
          setVersions(previousVersions)
          const err = (await res.json().catch(() => ({}))) as { error?: string }
          setToast(err.error || "Failed to delete resume on server.")
          return
        }
      } catch {
        setVersions(previousVersions)
        setToast("Network error while deleting resume.")
        return
      }
    }
    setToast(`Deleted CV version "${target?.title}"`)
  }

  const handleUploadNew = async (e: React.FormEvent) => {
    e.preventDefault()
    if (uploading) return
    if (!newCvTitle.trim()) return
    if (!selectedFile) {
      setToast("Please select a .pdf, .doc, or .docx file to upload.")
      return
    }
    if (selectedFile.size > 5 * 1024 * 1024) {
      setToast("File exceeds 5 MB limit. Please choose a smaller file.")
      return
    }
    const persistedCount = versions.filter((v) => !v.id.startsWith("cv-ver-")).length
    if (persistedCount >= 5) {
      setToast("Vault limit reached (5 of 5 versions). Delete a version before uploading a new one.")
      setUploadModalOpen(false)
      return
    }

    const trimmedTitle = newCvTitle.trim()
    const trimmedTarget = newCvTarget.trim() || "General"
    const tempId = `cv-ver-${Date.now()}`
    const fileToUpload = selectedFile

    const newVer: ResumeVersion = {
      id: tempId,
      title: trimmedTitle,
      fileName: selectedFileName || `${trimmedTitle.replace(/\s+/g, "_")}.pdf`,
      targetRole: trimmedTarget,
      targetDomain: "General",
      atsScore: 0,
      isDefault: versions.length === 0,
      lastUpdated: "Just now",
      fileSize: selectedFileSize || "0 KB",
      downloadsCount: 0,
      primarySkills: [],
      summary: "Uploaded CV version.",
    }

    if (hasApiToken) {
      setUploading(true)
      try {
        const formData = new FormData()
        formData.append("title", trimmedTitle)
        formData.append("targetRole", trimmedTarget)
        if (fileToUpload) {
          formData.append("file", fileToUpload)
        }

        const res = await fetch("/api/resumes/upload", {
          method: "POST",
          credentials: "include",
          headers: authHeaders,
          body: formData,
          signal: AbortSignal.timeout(20000),
        })
        if (!res.ok) {
          const errBody = (await res.json().catch(() => ({}))) as { error?: string }
          setToast(errBody.error || `Upload failed (HTTP ${res.status})`)
          return
        }
        const data = (await res.json()) as {
          resume?: {
            id: string
            fileName?: string
            fileSize?: string
            isDefault?: boolean
            atsScore?: number
            primarySkills?: string[]
            targetRole?: string
            truncationWarning?: ResumeVersion["truncationWarning"]
          }
          parsed?: {
            skills?: string[]
            summary?: string
            atsScore?: number
          }
        }
        const syncedVer: ResumeVersion = data.resume?.id
          ? {
              ...newVer,
              id: data.resume.id,
              fileName: data.resume.fileName || newVer.fileName,
              fileSize: data.resume.fileSize || newVer.fileSize,
              targetRole: data.resume.targetRole || newVer.targetRole,
              isDefault: Boolean(data.resume.isDefault),
              atsScore: data.resume.atsScore ?? data.parsed?.atsScore ?? 0,
              primarySkills: data.resume.primarySkills || data.parsed?.skills || [],
              summary: data.parsed?.summary || newVer.summary,
              truncationWarning: data.resume.truncationWarning ?? null,
            }
          : newVer
        setVersions([...versionsRef.current, syncedVer])
      } catch {
        setToast("Network error while uploading resume.")
        return
      } finally {
        setUploading(false)
      }
    } else {
      setVersions([...versionsRef.current, newVer])
    }

    setNewCvTitle("")
    setNewCvTarget("")
    setSelectedFile(null)
    setSelectedFileName("")
    setSelectedFileSize("")
    setUploadModalOpen(false)
    setToast(`Successfully added "${newVer.title}" to your CV Vault!`)
  }


  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200/80 pb-5">
        <div>
          <div className="flex items-center gap-2">
            <span className="eyebrow text-blue-700">Candidate Career Assets</span>
            <Badge tone="purple">Multi-Version CV Vault</Badge>
            <Badge tone="green">ATS Parser Verified</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Resume & CV Version Manager
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-2xl">
            Maintain specialized resume variations tailored to different roles (e.g. Fintech UX vs. AI Agent Design). Select the optimal version when applying to maximize ATS recruiter match scores.
          </p>
        </div>
        <div className="flex items-center gap-2.5 flex-wrap">
          <Button variant="secondary" onClick={() => navigate("/candidate/cv-builder")}>
            <FilePlus size={15} /> Build ATS CV
          </Button>
          <Button variant="secondary" onClick={() => navigate("/candidate/application-studio")}>
            <WandSparkles size={15} /> Application Studio
          </Button>
          <Button onClick={() => setUploadModalOpen(true)}>
            <Plus size={15} /> Upload / Add CV Version
          </Button>
        </div>
      </div>

      {/* Vault Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <Card className="p-4 border-l-4 border-l-blue-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Stored Versions
          </span>
          <strong className="text-2xl font-extrabold text-gray-900 mt-1 block">
            {versions.length} of 5
          </strong>
          <small className="text-xs text-blue-600 font-bold mt-1 block">
            {versions.filter((v) => Boolean(v.tailoredCompany)).length} Tailored Profiles
          </small>
        </Card>

        <Card className="p-4 border-l-4 border-l-emerald-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Default Application CV
          </span>
          <strong className="text-sm font-bold text-gray-900 mt-1.5 block truncate">
            {versions.find((v) => v.isDefault)?.title || "None selected"}
          </strong>
          <small className="text-xs text-emerald-700 font-bold mt-1 block">Applied to 1-Click jobs</small>
        </Card>

        <Card className="p-4 border-l-4 border-l-purple-600">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Highest ATS Match Score
          </span>
          <strong className="text-2xl font-extrabold text-purple-700 mt-1 block">
            {versions.length > 0 ? Math.max(...versions.map((v) => v.atsScore)) : 0}%
          </strong>
          <small className="text-xs text-purple-600 font-medium mt-1 block">
            {versions.length > 0 ? "Across uploaded versions" : "Upload a CV to score"}
          </small>
        </Card>

        <Card className="p-4 border-l-4 border-l-amber-500">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider block">
            Recruiter PDF Downloads
          </span>
          <strong className="text-2xl font-extrabold text-amber-700 mt-1 block">
            {versions.reduce((acc, v) => acc + v.downloadsCount, 0)} Downloads
          </strong>
          <small className="text-xs text-gray-500 mt-1 block">Tracked across applications</small>
        </Card>
      </div>

      {/* CV Versions List */}
      <div className="space-y-4">
        <div className="flex items-center justify-between text-xs text-gray-500">
          <span>
            Showing <strong className="text-gray-900 font-bold">{versions.length} active resume drafts</strong>
          </span>
          <span className="text-purple-700 font-semibold">
            ✨ Tip: Match your resume domain with the job domain for higher shortlist rates.
          </span>
        </div>

        <div className="space-y-4">
          {versions.map((cv) => (
            <Card
              key={cv.id}
              className={`p-5 transition flex flex-col justify-between ${
                cv.isDefault ? "border-2 border-blue-600 shadow-sm bg-blue-50/15" : "hover:border-gray-300"
              }`}
            >
              <div>
                <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-12 h-12 rounded-xl bg-blue-100/70 text-blue-700 grid place-items-center flex-shrink-0">
                      <FileText size={24} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-base font-bold text-gray-900">{cv.title}</h3>
                        {privateLabels[cv.id] && (
                          <Badge tone="blue">
                            <Tag size={10} /> {privateLabels[cv.id]}
                          </Badge>
                        )}
                        {duplicateFileNames.has(cv.fileName.trim().toLowerCase()) && (
                          <Badge tone="amber">Duplicate filename</Badge>
                        )}
                        {cv.isDefault && (
                          <Badge tone="green">Default for 1-Click Apply</Badge>
                        )}
                        {cv.tailoredCompany && (
                          <Badge tone="purple">Tailored: {cv.tailoredCompany}</Badge>
                        )}
                        {cv.truncationWarning?.truncated && (
                          <Badge tone="amber">
                            <AlertTriangle size={11} /> Needs Review: Possibly Truncated
                          </Badge>
                        )}
                        <span className="text-xs text-gray-400">Updated {cv.lastUpdated}</span>
                      </div>
                      {editingLabelId === cv.id && (
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <Input
                            className="h-7 text-xs max-w-[220px]"
                            placeholder="Short private label (e.g. Backend v2)"
                            value={labelDraft}
                            maxLength={40}
                            onChange={(e) => setLabelDraft(e.target.value)}
                          />
                          <Button
                            className="h-7 text-xs px-2.5"
                            onClick={() => {
                              const trimmed = labelDraft.trim()
                              setPrivateLabels((prev) => {
                                const next = { ...prev }
                                if (trimmed) next[cv.id] = trimmed
                                else delete next[cv.id]
                                return next
                              })
                              setEditingLabelId(null)
                              setToast(trimmed ? `Saved private label "${trimmed}" (local only).` : "Cleared private label.")
                            }}
                          >
                            Save
                          </Button>
                          <Button
                            variant="ghost"
                            className="h-7 text-xs px-2"
                            onClick={() => setEditingLabelId(null)}
                          >
                            Cancel
                          </Button>
                          <span className="text-[11px] text-gray-400">Local only · visible in application picker</span>
                        </div>
                      )}

                      <div className="flex items-center gap-3 text-xs text-gray-600 mt-1 flex-wrap">
                        <span className="font-semibold text-gray-900">{cv.fileName}</span>
                        <span>·</span>
                        <span className="text-gray-500">Target: {cv.targetRole}</span>
                        <span>·</span>
                        <span className="text-gray-500">{cv.fileSize}</span>
                        <span>·</span>
                        <span className="text-gray-500">{cv.downloadsCount} Recruiter Views</span>
                      </div>

                      <p className="text-xs text-gray-600 mt-2 leading-relaxed max-w-4xl">
                        {cv.summary}
                      </p>
                    </div>
                  </div>

                  <div className="text-right flex-shrink-0 flex md:flex-col items-center md:items-end justify-between gap-1">
                    <div className="flex items-center gap-1.5 text-purple-700 font-extrabold text-sm">
                      <Sparkles size={15} /> {cv.atsScore}% ATS Match
                    </div>
                    <span className="text-[11px] text-gray-400 font-medium">Domain: {cv.targetDomain}</span>
                  </div>
                </div>

                {/* Truncation review banner (MC-158) */}
                {cv.truncationWarning?.truncated && (
                  <div
                    role="alert"
                    className="mt-3.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-bold text-amber-900">
                        <AlertTriangle size={14} className="shrink-0" />
                        Review extracted text: {cv.truncationWarning.reason}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedPreviewCv(cv)}
                        className="font-semibold text-amber-900 underline hover:text-amber-700 cursor-pointer"
                      >
                        Review document
                      </button>
                    </div>
                    <p className="text-[11px] text-amber-800">
                      Final parsed sentence:
                    </p>
                    <blockquote className="rounded-lg border border-amber-200 bg-white/80 px-2.5 py-1.5 font-mono text-[11px] text-amber-950 break-words">
                      “{cv.truncationWarning.finalSentence}”
                    </blockquote>
                  </div>
                )}

                {/* Skills tags */}
                <div className="mt-3.5 pt-3 border-t border-gray-100 flex flex-wrap gap-1.5">
                  <span className="text-xs font-bold text-gray-600 mr-1 self-center">Key Tokens:</span>
                  {cv.primarySkills.map((sk) => (
                    <span
                      key={sk}
                      className="text-xs bg-gray-50 border border-gray-200 text-gray-700 px-2 py-0.5 rounded-md font-medium"
                    >
                      {sk}
                    </span>
                  ))}
                </div>
              </div>

              {/* Action Buttons Toolbar */}
              <div className="mt-4 pt-3.5 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {!cv.isDefault && (
                    <Button
                      variant="secondary"
                      className="h-8 text-xs px-2.5 font-semibold text-blue-700"
                      onClick={() => setDefaultVersion(cv.id)}
                    >
                      <Star size={13} /> Set as Default
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    className="h-8 text-xs px-2.5"
                    onClick={() => {
                      if (!hasApiToken || cv.id.startsWith("cv-ver-")) {
                        setToast("Upload this draft to your vault before comparing it with a job.")
                        return
                      }
                      setTailorModalCv(cv)
                    }}
                  >
                    <WandSparkles size={13} /> AI Tailor for Job
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-8 text-xs px-2.5"
                    onClick={() => duplicateVersion(cv)}
                  >
                    <Copy size={13} /> Duplicate
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-8 text-xs px-2.5"
                    onClick={() => {
                      setEditingLabelId(editingLabelId === cv.id ? null : cv.id)
                      setLabelDraft(privateLabels[cv.id] || "")
                    }}
                  >
                    <Tag size={13} /> {privateLabels[cv.id] ? "Edit Label" : "Private Label"}
                  </Button>
                  <Button
                    variant="secondary"
                    className="h-8 text-xs px-2.5"
                    onClick={() => {
                      setSourceFixCv(cv)
                      setSourceFixOldText("")
                      setSourceFixNewText("")
                    }}
                  >
                    <GitBranch size={13} /> Track Source Fix
                  </Button>
                  <Button
                    variant="ghost"
                    className="h-8 text-xs px-2 text-red-600 hover:text-red-800"
                    onClick={() => setArchiveTargetCv(cv)}
                    aria-label="Delete or archive resume version"
                  >
                    <Trash2 size={13} />
                  </Button>
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="secondary"
                    className="h-8 text-xs px-3"
                    onClick={() => void downloadResumeFile(cv)}
                  >
                    <Download size={13} /> Download PDF
                  </Button>
                  <Button
                    className="h-8 text-xs px-3.5 bg-blue-600 hover:bg-blue-700 text-white font-bold"
                    onClick={() => setSelectedPreviewCv(cv)}
                  >
                    <Eye size={13} /> Preview CV
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </div>

      {/* PREVIEW CV MODAL */}
      {selectedPreviewCv && (() => {
        const activePage = pagePositions[selectedPreviewCv.id] || 1
        const setActivePage = (nextPage: number) => {
          const safe = Math.max(1, Math.min(200, Math.floor(nextPage || 1)))
          setPagePositions((prev) => ({ ...prev, [selectedPreviewCv.id]: safe }))
        }
        const ocrIssues = ocrIssuesMap[selectedPreviewCv.id] || []
        const addOcrIssue = () => {
          const page = Math.max(1, Math.floor(Number(ocrPageInput) || 1))
          const entry: OcrPageIssue = {
            page,
            status: ocrStatusInput,
            note: ocrNoteInput.trim() || (ocrStatusInput === "missing" ? "No text extracted" : "Scan unreadable"),
          }
          setOcrIssuesMap((prev) => ({
            ...prev,
            [selectedPreviewCv.id]: [
              ...(prev[selectedPreviewCv.id] || []).filter((i) => i.page !== page),
              entry,
            ].sort((a, b) => a.page - b.page),
          }))
          setOcrNoteInput("")
        }
        const removeOcrIssue = (page: number) => {
          setOcrIssuesMap((prev) => ({
            ...prev,
            [selectedPreviewCv.id]: (prev[selectedPreviewCv.id] || []).filter((i) => i.page !== page),
          }))
        }
        return (
        <Modal
          open={Boolean(selectedPreviewCv)}
          onClose={() => setSelectedPreviewCv(null)}
          title={`Document Preview · ${selectedPreviewCv.fileName}`}
          className="!w-[min(960px,94vw)] !max-w-none"
          footer={
            <div className="w-full flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-gray-500">
                {selectedPreviewCv.fileSize} ·{" "}
                {selectedPreviewCv.fileName.split(".").pop()?.toUpperCase() || "DOCUMENT"} · Page {activePage} saved (local)
              </span>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setSelectedPreviewCv(null)}>
                  Close
                </Button>
                <Button onClick={() => void downloadResumeFile(selectedPreviewCv)}>
                  <Download size={14} /> Download
                </Button>
              </div>
            </div>
          }
        >
          {/* MC-156: View toggle preserving exact page position per file */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs">
            <div className="flex items-center gap-1.5">
              <Button
                variant={previewTab === "preview" ? "primary" : "secondary"}
                className="h-7 text-xs px-2.5"
                onClick={() => setPreviewTab("preview")}
              >
                Document Preview
              </Button>
              <Button
                variant={previewTab === "text" ? "primary" : "secondary"}
                className="h-7 text-xs px-2.5"
                onClick={() => setPreviewTab("text")}
              >
                Extracted Text
              </Button>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="text-gray-600">Page</span>
              <Button
                variant="secondary"
                className="h-7 w-7 p-0 text-xs"
                onClick={() => setActivePage(activePage - 1)}
                aria-label="Previous page"
              >
                −
              </Button>
              <Input
                type="number"
                min={1}
                max={200}
                aria-label="Current preview page"
                value={activePage}
                onChange={(e) => setActivePage(Number(e.target.value))}
                className="h-7 w-14 text-center text-xs bg-white"
              />
              <Button
                variant="secondary"
                className="h-7 w-7 p-0 text-xs"
                onClick={() => setActivePage(activePage + 1)}
                aria-label="Next page"
              >
                +
              </Button>
            </div>
          </div>

          {/* MC-160: Partial OCR page diagnostics */}
          <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className="text-slate-800">OCR Page Readability Check</strong>
              <Badge tone="neutral">Local-only notes</Badge>
            </div>
            {ocrIssues.length > 0 ? (
              <ul className="space-y-1">
                {ocrIssues.map((issue) => (
                  <li
                    key={issue.page}
                    className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1 text-amber-950"
                  >
                    <span>
                      <strong>Page {issue.page}</strong> · {issue.status === "missing" ? "Missing text" : "Unreadable scan"} — {issue.note}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeOcrIssue(issue.page)}
                      className="text-amber-900 hover:text-red-700 font-bold cursor-pointer"
                      aria-label={`Remove page ${issue.page} issue`}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[11px] text-slate-500">
                No missing or unreadable pages flagged for this file. If a scan only partially extracted, record the affected page number below.
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Input
                type="number"
                min={1}
                aria-label="Unreadable page number"
                value={ocrPageInput}
                onChange={(e) => setOcrPageInput(e.target.value)}
                className="h-7 w-16 text-xs bg-white"
              />
              <select
                aria-label="OCR page status"
                value={ocrStatusInput}
                onChange={(e) => setOcrStatusInput(e.target.value as "unreadable" | "missing")}
                className="input h-7 text-xs py-0 bg-white"
              >
                <option value="unreadable">Unreadable</option>
                <option value="missing">Missing text</option>
              </select>
              <Input
                placeholder="Short note (optional)"
                value={ocrNoteInput}
                onChange={(e) => setOcrNoteInput(e.target.value)}
                className="h-7 text-xs flex-1 min-w-[140px] bg-white"
              />
              <Button variant="secondary" className="h-7 text-xs px-2.5" onClick={addOcrIssue}>
                Flag page
              </Button>
            </div>
          </div>

          {selectedPreviewCv.truncationWarning?.truncated && (
            <div
              role="alert"
              className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950 space-y-1"
            >
              <p className="font-bold inline-flex items-center gap-1.5 text-amber-900">
                <AlertTriangle size={14} className="shrink-0" />
                Possible truncation detected: {selectedPreviewCv.truncationWarning.reason}
              </p>
              <p className="text-[11px] text-amber-800">Final parsed sentence:</p>
              <blockquote className="rounded-lg border border-amber-200 bg-white/80 px-2.5 py-1.5 font-mono text-[11px] text-amber-950 break-words">
                “{selectedPreviewCv.truncationWarning.finalSentence}”
              </blockquote>
            </div>
          )}
          {previewTab === "preview" && hasApiToken && !selectedPreviewCv.id.startsWith("cv-ver-") ? (
            <div key={selectedPreviewCv.id} className="h-[min(70vh,660px)] -m-2 overflow-hidden rounded-xl border border-slate-200 bg-white">
              <ResumeSplitViewer
                resumeId={selectedPreviewCv.id}
                initialFileName={selectedPreviewCv.fileName}
                hideDownload
              />
            </div>
          ) : (
            <div key={`${selectedPreviewCv.id}-${previewTab}`} className="space-y-4 text-xs text-gray-700 bg-white p-5 border border-gray-200 rounded-xl shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                <span>
                  <strong>{previewTab === "text" ? "Extracted text view" : "Profile fallback preview"}:</strong>{" "}
                  Showing page {activePage} context for {selectedPreviewCv.fileName}.
                </span>
                {ocrIssues.some((i) => i.page === activePage) && (
                  <Badge tone="amber">Page {activePage} flagged unreadable/missing</Badge>
                )}
              </div>
              <div className="border-b border-gray-200 pb-3">
                <h2 className="text-lg font-extrabold text-gray-900">{selectedPreviewCv.title}</h2>
                <p className="text-gray-600 font-semibold">{selectedPreviewCv.targetRole}</p>
                <p className="text-gray-400 mt-0.5">{selectedPreviewCv.fileName} · {selectedPreviewCv.fileSize}</p>
              </div>

              <div>
                <strong className="text-gray-900 block font-bold mb-1 uppercase tracking-wider text-[11px]">
                  Document Summary
                </strong>
                <p className="text-gray-600 leading-relaxed">
                  {selectedPreviewCv.summary && selectedPreviewCv.summary !== "Uploaded CV version."
                    ? selectedPreviewCv.summary
                    : "No extracted summary text available for this document."}
                </p>
              </div>

              <div>
                <strong className="text-gray-900 block font-bold mb-1.5 uppercase tracking-wider text-[11px]">
                  Extracted Skills
                </strong>
                {selectedPreviewCv.primarySkills.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedPreviewCv.primarySkills.map((sk) => (
                      <Badge key={sk} tone="purple">{sk}</Badge>
                    ))}
                  </div>
                ) : (
                  <p className="text-gray-500">No skills extracted from this file.</p>
                )}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-gray-900 block font-bold uppercase tracking-wider text-[11px]">
                    Experience Highlights (from profile fallback)
                  </strong>
                  <Badge tone="amber">Profile fallback</Badge>
                </div>
                <p className="text-[11px] text-gray-500">
                  Shown from your candidate profile because text could not be extracted from this file.
                </p>
                {candidateProfile.experience.length === 0 && (
                  <p className="text-gray-500">
                    Add your work experience in your profile to see it here.
                  </p>
                )}
                {candidateProfile.experience.map((exp) => (
                  <div
                    key={`${exp.company}-${exp.role}`}
                    className="p-3 bg-gray-50 rounded-lg border border-gray-100"
                  >
                    <div className="flex justify-between font-bold text-gray-800">
                      <span>
                        {exp.company} · {exp.role}
                      </span>
                      <span>{exp.period}</span>
                    </div>
                    <p className="text-gray-600 mt-1">{exp.impact}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Modal>
        )
      })()}

      {/* AI TAILOR MODAL */}
      {tailorModalCv && (
        <ResumeReviewDialog cv={tailorModalCv} jobs={tailorJobs} onClose={() => setTailorModalCv(null)}
          onSaved={copy => {
            setVersions([...versionsRef.current, copy])
            setLineageMap(prev => ({...prev, [copy.id]: {parentId:tailorModalCv.id, independent:false}}))
            setTailorModalCv(null)
            setToast("New DOCX saved. Your original résumé is unchanged.")
          }}/>
      )}

      {/* UPLOAD / ADD NEW VERSION MODAL */}
      {uploadModalOpen && (
        <Modal
          open={uploadModalOpen}
          onClose={() => setUploadModalOpen(false)}
          title="Add New Resume / CV Version"
          footer={
            <>
              <Button variant="secondary" onClick={() => setUploadModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" form="upload-cv-form" disabled={uploading}>
                <FilePlus size={14} /> {uploading ? "Uploading..." : "Create CV Version"}
              </Button>
            </>
          }
        >
          <form id="upload-cv-form" onSubmit={handleUploadNew} className="space-y-4 text-xs text-gray-700">
            <label className="font-bold text-gray-800 block">
              Version Label / Purpose
              <Input
                placeholder="e.g. AI Systems & Agentic Prototyping CV"
                value={newCvTitle}
                onChange={(e) => setNewCvTitle(e.target.value)}
                className="mt-1"
                required
              />
            </label>

            <label className="font-bold text-gray-800 block">
              Target Role Category
              <Input
                placeholder="e.g. Staff AI Designer / Design Technologist"
                value={newCvTarget}
                onChange={(e) => setNewCvTarget(e.target.value)}
                className="mt-1"
              />
            </label>

            <input
              ref={fileInputRef}
              type="file"
              aria-label="Upload resume file"
              accept=".pdf,.doc,.docx"
              className="hidden"
              onChange={(ev) => {
                const file = ev.target.files?.[0]
                if (!file) return
                if (file.size > 5 * 1024 * 1024) {
                  setToast("File exceeds 5 MB limit. Please choose a smaller file.")
                  ev.target.value = ""
                  return
                }
                setSelectedFile(file)
                setSelectedFileName(file.name)
                setSelectedFileSize(`${Math.max(0.1, file.size / (1024 * 1024)).toFixed(1)} MB`)
                if (!newCvTitle.trim()) {
                  setNewCvTitle(file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " "))
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full p-4 border-2 border-dashed border-gray-300 rounded-xl text-center bg-gray-50/60 hover:bg-gray-50 cursor-pointer"
            >
              <FileUp size={28} className="text-blue-600 mx-auto mb-2" />
              <strong className="block text-gray-800">
                {selectedFileName ? `Selected: ${selectedFileName}` : "Upload PDF or DOCX Document"}
              </strong>
              <small className="text-gray-500">
                {selectedFileSize ? `Size: ${selectedFileSize} · Ready to import` : "Max file size 5MB · Structured ATS compliant"}
              </small>
            </button>
          </form>
        </Modal>
      )}

      {/* MC-152: Archive / Delete Confirmation showing linked open applications */}
      {archiveTargetCv && (() => {
        const linkedApps = openLinkedApplicationsFor(archiveTargetCv)
        return (
          <Modal
            open={Boolean(archiveTargetCv)}
            onClose={() => setArchiveTargetCv(null)}
            title={`Archive / Delete Résumé · ${archiveTargetCv.title}`}
            footer={
              <>
                <Button variant="secondary" onClick={() => setArchiveTargetCv(null)}>
                  Cancel
                </Button>
                <Button
                  className="bg-red-600 hover:bg-red-700 text-white"
                  disabled={versions.length <= 1}
                  onClick={() => {
                    const targetId = archiveTargetCv.id
                    setArchiveTargetCv(null)
                    void deleteVersion(targetId)
                  }}
                >
                  <Trash2 size={14} /> Archive &amp; Delete
                </Button>
              </>
            }
          >
            <div className="space-y-3 text-xs text-gray-700">
              {versions.length <= 1 && (
                <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-amber-900 font-medium">
                  This is the only résumé version in your vault. Add another version before deleting it.
                </div>
              )}

              {linkedApps.length > 0 ? (
                <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50/80 p-3.5 text-amber-950">
                  <p className="font-bold inline-flex items-center gap-1.5 text-amber-900">
                    <AlertTriangle size={14} className="shrink-0" />
                    Used by {linkedApps.length} open application{linkedApps.length === 1 ? "" : "s"}
                  </p>
                  <ul className="space-y-1.5 pt-1">
                    {linkedApps.map((app) => (
                      <li
                        key={app.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5"
                      >
                        <span className="font-semibold text-gray-900 truncate">
                          {app.jobTitle} <span className="font-normal text-gray-500">at {app.company}</span>
                        </span>
                        <Badge tone="blue">{app.stage}</Badge>
                      </li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-amber-800 pt-1">
                    Archiving removes this version from future 1-click applications. Existing recruiter views are matched from loaded applications.
                  </p>
                </div>
              ) : (
                <p className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3 text-emerald-900">
                  No open applications currently reference <strong>{archiveTargetCv.title}</strong>. It is safe to archive.
                </p>
              )}
            </div>
          </Modal>
        )
      })()}

      {/* MC-153: Track corrected error across derived/tailored CVs */}
      {sourceFixCv && (() => {
        const needle = sourceFixOldText.trim().toLowerCase()
        const derivedVersions = versions.filter(
          (v) => v.id !== sourceFixCv.id && lineageMap[v.id]?.parentId === sourceFixCv.id,
        )
        const variantMatches = (v: ResumeVersion) => {
          if (!needle) return false
          const haystack = [v.summary, v.targetRole, v.title, v.primarySkills.join(" ")]
            .join("\n")
            .toLowerCase()
          return haystack.includes(needle)
        }
        const affected = derivedVersions.filter(
          (v) => !lineageMap[v.id]?.independent && variantMatches(v),
        )
        const skipped = derivedVersions.filter(
          (v) => Boolean(lineageMap[v.id]?.independent) || (Boolean(needle) && !variantMatches(v)),
        )

        const applyFixToVariant = (variantId: string) => {
          if (!sourceFixOldText.trim()) return
          const oldStr = sourceFixOldText.trim()
          const newStr = sourceFixNewText
          const escaped = oldStr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
          const re = new RegExp(escaped, "gi")
          setVersions(
            versions.map((v) =>
              v.id === variantId
                ? {
                    ...v,
                    summary: v.summary.replace(re, newStr),
                    targetRole: v.targetRole.replace(re, newStr),
                    lastUpdated: "Local Fix Applied",
                  }
                : v,
            ),
          )
          setToast("Updated local draft text for selected variant.")
        }

        const markIndependent = (variantId: string) => {
          setLineageMap((prev) => ({
            ...prev,
            [variantId]: { parentId: sourceFixCv.id, independent: true },
          }))
        }

        return (
          <Modal
            open={Boolean(sourceFixCv)}
            onClose={() => setSourceFixCv(null)}
            title={`Source Error Fix Tracker · ${sourceFixCv.title}`}
            footer={
              <Button variant="secondary" onClick={() => setSourceFixCv(null)}>
                Close
              </Button>
            }
          >
            <div className="space-y-4 text-xs text-gray-700">
              <div className="flex items-start justify-between gap-2">
                <p className="text-gray-600">
                  Enter an error text (such as an incorrect employment date) corrected in <strong>{sourceFixCv.title}</strong> to identify derived/tailored variants that still contain it.
                </p>
                <Badge tone="amber">Local tracking</Badge>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block font-semibold text-gray-800">
                  Error text to find
                  <Input
                    className="mt-1"
                    placeholder="e.g. 2022–2023"
                    value={sourceFixOldText}
                    onChange={(e) => setSourceFixOldText(e.target.value)}
                  />
                </label>
                <label className="block font-semibold text-gray-800">
                  Replacement text (optional)
                  <Input
                    className="mt-1"
                    placeholder="e.g. 2021–2023"
                    value={sourceFixNewText}
                    onChange={(e) => setSourceFixNewText(e.target.value)}
                  />
                </label>
              </div>

              {derivedVersions.length === 0 ? (
                <p className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-gray-600">
                  No tailored variants are linked to this source résumé yet. Use <strong>Duplicate</strong> on a résumé to create linked variants tracked locally.
                </p>
              ) : !needle ? (
                <p className="rounded-xl border border-gray-200 bg-gray-50 p-3 text-gray-600">
                  {derivedVersions.length} linked variant{derivedVersions.length === 1 ? "" : "s"} found. Enter the corrected text above to scan them.
                </p>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-2">
                    <strong className="text-amber-900 block">
                      Affected variants ({affected.length})
                    </strong>
                    {affected.length === 0 ? (
                      <p className="text-gray-500">None of the linked variants still contain &ldquo;{sourceFixOldText.trim()}&rdquo;.</p>
                    ) : (
                      <ul className="space-y-2">
                        {affected.map((v) => (
                          <li
                            key={v.id}
                            className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2"
                          >
                            <span className="font-semibold text-gray-900">{v.title}</span>
                            <div className="flex items-center gap-1.5">
                              {sourceFixNewText.trim() && (
                                <Button
                                  variant="secondary"
                                  className="h-7 text-[11px] px-2"
                                  onClick={() => applyFixToVariant(v.id)}
                                >
                                  Apply fix
                                </Button>
                              )}
                              <Button
                                variant="ghost"
                                className="h-7 text-[11px] px-2"
                                onClick={() => markIndependent(v.id)}
                              >
                                Mark independent
                              </Button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {skipped.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-gray-100">
                      <strong className="text-gray-600 block">
                        Skipped / independent ({skipped.length})
                      </strong>
                      <ul className="space-y-1 text-gray-500">
                        {skipped.map((v) => (
                          <li key={v.id} className="flex items-center justify-between gap-2">
                            <span>{v.title}</span>
                            <span className="text-[11px]">
                              {lineageMap[v.id]?.independent ? "Independently edited" : "Does not contain error text"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </Modal>
        )
      })()}

      {/* Global Toast */}
      {toast && (
        <div className="toast">
          <CheckCircle2 /> {toast}
          <Button variant="ghost" onClick={() => setToast("")}>
            ×
          </Button>
        </div>
      )}
    </div>
  )
}

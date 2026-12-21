import { useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router"
import { useAppState, type ResumeVersion } from "../context/AppStateContext"
import { useAuth } from "../context/AuthContext"
import {
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FilePlus,
  FileText,
  FileUp,
  Plus,
  Sparkles,
  Star,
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

export type { ResumeVersion }

export function CandidateResumeVaultPage() {
  const navigate = useNavigate()
  const {
    resumeVersions: versions,
    setResumeVersions: setVersions,
    candidateProfile,
    jobsList,
  } = useAppState()
  const { token, user } = useAuth()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [selectedFileName, setSelectedFileName] = useState("")
  const [selectedFileSize, setSelectedFileSize] = useState("")
  const [selectedPreviewCv, setSelectedPreviewCv] = useState<ResumeVersion | null>(null)
  const [tailorModalCv, setTailorModalCv] = useState<ResumeVersion | null>(null)
  const [uploadModalOpen, setUploadModalOpen] = useState(false)
  const [newCvTitle, setNewCvTitle] = useState("")
  const [newCvTarget, setNewCvTarget] = useState("")
  const [tailorTargetRole, setTailorTargetRole] = useState("")
  const [toast, setToast] = useState("")
  const tailorJobs = jobsList.filter((job) => job.status === "Active")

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
    setToast(`Created local draft "${newVersion.title}" (upload a file to persist to server)`)
  }

  const downloadResumeFile = async (cv: ResumeVersion) => {
    if (hasApiToken && !cv.id.startsWith("cv-ver-")) {
      try {
        const res = await fetch(`/api/resumes/${encodeURIComponent(cv.id)}/download`, {
          credentials: "include",
          headers: authHeaders,
        })
        if (res.ok) {
          const blob = await res.blob()
          const url = URL.createObjectURL(blob)
          const a = document.createElement("a")
          a.href = url
          a.download = cv.fileName || `${cv.title}.pdf`
          document.body.appendChild(a)
          a.click()
          a.remove()
          URL.revokeObjectURL(url)
          setToast(`Downloaded ${cv.fileName} to your device.`)
          return
        }
      } catch {
        // Fallback below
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
    URL.revokeObjectURL(url)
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

    const previousVersions = versions
    const nextVersions = [...versions, newVer]

    if (hasApiToken) {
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
            }
          : newVer
        setVersions([...previousVersions, syncedVer])
      } catch {
        setToast("Network error while uploading resume.")
        return
      }
    } else {
      setVersions(nextVersions)
    }

    setNewCvTitle("")
    setNewCvTarget("")
    setSelectedFile(null)
    setSelectedFileName("")
    setSelectedFileSize("")
    setUploadModalOpen(false)
    setToast(`Successfully added "${newVer.title}" to your CV Vault!`)
  }

  const handleTailorSubmit = async () => {
    if (!tailorModalCv) return
    const target = tailorModalCv
    if (!hasApiToken) {
      setToast("Sign in again to use AI tailoring.")
      return
    }
    let aiSuggestion = ""
    try {
      const res = await fetch("/api/ai/career-assistant", {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          ...authHeaders,
        },
        body: JSON.stringify({
          prompt: `Suggest concise resume tailoring points for "${target.title}" targeting ${tailorTargetRole}.`,
          role: tailorTargetRole,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        text?: string
        error?: string
        detail?: string
      }
      if (!res.ok || !data.text) {
        setToast([data.error || "AI tailoring failed.", data.detail].filter(Boolean).join(" "))
        return
      }
      aiSuggestion = data.text
    } catch {
      setToast("Network error while requesting AI tailoring.")
      return
    }
    const updated = versions.map((v) =>
      v.id === target.id
        ? {
            ...v,
            tailoredCompany: tailorTargetRole,
            summary: aiSuggestion || v.summary,
            lastUpdated: "Just now (Tailored)",
          }
        : v,
    )
    setVersions(updated)
    setTailorModalCv(null)
    setToast(`Updated tailoring target to ${tailorTargetRole}.`)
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
                        {cv.isDefault && (
                          <Badge tone="green">Default for 1-Click Apply</Badge>
                        )}
                        {cv.tailoredCompany && (
                          <Badge tone="purple">Tailored: {cv.tailoredCompany}</Badge>
                        )}
                        <span className="text-xs text-gray-400">Updated {cv.lastUpdated}</span>
                      </div>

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
                    onClick={() => setTailorModalCv(cv)}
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
                    variant="ghost"
                    className="h-8 text-xs px-2 text-red-600 hover:text-red-800"
                    onClick={() => void deleteVersion(cv.id)}
                    aria-label="Delete resume version"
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
      {selectedPreviewCv && (
        <Modal
          open={Boolean(selectedPreviewCv)}
          onClose={() => setSelectedPreviewCv(null)}
          title={`Document Preview · ${selectedPreviewCv.fileName}`}
          footer={
            <div className="w-full flex items-center justify-between text-xs">
              <span className="text-gray-500">{selectedPreviewCv.fileSize} · PDF Version 1.7</span>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => setSelectedPreviewCv(null)}>
                  Close
                </Button>
                <Button onClick={() => void downloadResumeFile(selectedPreviewCv)}>
                  <Download size={14} /> Download PDF
                </Button>
              </div>
            </div>
          }
        >
          <div className="space-y-4 text-xs text-gray-700 bg-white p-5 border border-gray-200 rounded-xl shadow-xs">
            <div className="border-b border-gray-200 pb-3">
              <h2 className="text-lg font-extrabold text-gray-900">{selectedPreviewCv.title}</h2>
              <p className="text-gray-600 font-semibold">{selectedPreviewCv.targetRole}</p>
              <p className="text-gray-400 mt-0.5">{selectedPreviewCv.fileName} · {selectedPreviewCv.fileSize}</p>
            </div>

            <div>
              <strong className="text-gray-900 block font-bold mb-1 uppercase tracking-wider text-[11px]">
                Professional Summary
              </strong>
              <p className="text-gray-600 leading-relaxed">{selectedPreviewCv.summary}</p>
            </div>

            <div>
              <strong className="text-gray-900 block font-bold mb-1.5 uppercase tracking-wider text-[11px]">
                Core Competencies & Design System Tokens
              </strong>
              <div className="flex flex-wrap gap-1.5">
                {selectedPreviewCv.primarySkills.map((sk) => (
                  <Badge key={sk} tone="purple">{sk}</Badge>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <strong className="text-gray-900 block font-bold uppercase tracking-wider text-[11px]">
                Experience Highlights
              </strong>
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
        </Modal>
      )}

      {/* AI TAILOR MODAL */}
      {tailorModalCv && (
        <Modal
          open={Boolean(tailorModalCv)}
          onClose={() => setTailorModalCv(null)}
          title={`AI Resume Tailoring Studio · ${tailorModalCv.title}`}
          footer={
            <>
              <Button variant="secondary" onClick={() => setTailorModalCv(null)}>
                Cancel
              </Button>
              <Button onClick={handleTailorSubmit}>
                <Sparkles size={14} /> Run AI Keyword Alignment
              </Button>
            </>
          }
        >
          <div className="space-y-4 text-xs text-gray-700">
            <p>
              The Resume Tailoring helper reviews the target job requirements and suggests keyword and bullet-point changes that improve alignment with recruiter ATS parsers.
            </p>

            <label className="font-bold text-gray-800 block">
              Target Job Requisition
              <Select
                value={tailorTargetRole}
                onChange={(e) => setTailorTargetRole(e.target.value)}
                className="mt-1"
              >
                {tailorJobs.length === 0 ? (
                  <option value="">No live roles available</option>
                ) : (
                  tailorJobs.map((job) => (
                    <option
                      key={job.id}
                      value={`${job.title} at ${job.company}`}
                    >
                      {job.title} at {job.company} ({job.location})
                    </option>
                  ))
                )}
              </Select>
            </label>

            <div className="p-3 bg-purple-50/70 border border-purple-200 rounded-xl space-y-2">
              <div className="flex items-center gap-1.5 font-bold text-purple-900">
                <Sparkles size={13} className="text-purple-600" />
                <span>AI Tailoring Target</span>
              </div>
              <div className="flex items-center justify-between">
                <span>Current ATS Score: <strong>{tailorModalCv.atsScore}%</strong></span>
                <span className="text-purple-700 font-bold">Target: <strong>{tailorTargetRole}</strong></span>
              </div>
            </div>
          </div>
        </Modal>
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
              <Button type="submit" form="upload-cv-form">
                <FilePlus size={14} /> Create CV Version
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
            <div
              onClick={() => fileInputRef.current?.click()}
              className="p-4 border-2 border-dashed border-gray-300 rounded-xl text-center bg-gray-50/60 hover:bg-gray-50 cursor-pointer"
            >
              <FileUp size={28} className="text-blue-600 mx-auto mb-2" />
              <strong className="block text-gray-800">
                {selectedFileName ? `Selected: ${selectedFileName}` : "Upload PDF or DOCX Document"}
              </strong>
              <small className="text-gray-500">
                {selectedFileSize ? `Size: ${selectedFileSize} · Ready to import` : "Max file size 5MB · Structured ATS compliant"}
              </small>
            </div>
          </form>
        </Modal>
      )}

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

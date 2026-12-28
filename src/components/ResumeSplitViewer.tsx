import { useEffect, useMemo, useRef, useState } from "react"
import { AlertTriangle, ChevronDown, ChevronUp, Download, ExternalLink, FileText, RefreshCw, Search, X } from "lucide-react"
import { apiClient } from "../lib/apiClient"
import { SkeletonLine } from "./MotionPrimitives"

interface ResumeMeta {
  id: string
  title: string
  fileName: string
  fileSize?: string
  isDefault?: boolean
  isPdf?: boolean
  hasFile?: boolean
  needsOcr?: boolean
  hasExtractedText?: boolean
}

interface ResumePreviewData {
  id: string
  title: string
  fileName: string
  fileSize?: string
  isPdf: boolean
  hasFile: boolean
  needsOcr: boolean
  extractedText: string
}

function getExt(fileName: string): string {
  const clean = (fileName || "").split("?")[0]
  const parts = clean.split(".")
  return parts.length > 1 ? parts[parts.length - 1].toLowerCase() : ""
}

const IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp"])

/**
 * Split-view tabbed Resume Viewer inspired by the reference HR Recruiter
 * CandidateDetails.jsx panel ("Original Resume" + "Extracted Text").
 */
export function ResumeSplitViewer({
  candidateId,
  resumeId,
  preferredResumeId,
  initialFileName = "",
  hideDownload = false,
}: {
  candidateId?: string
  resumeId?: string
  preferredResumeId?: string
  initialFileName?: string
  hideDownload?: boolean
}) {
  const [resumes, setResumes] = useState<ResumeMeta[]>([])
  const [fallbackText, setFallbackText] = useState("")
  const [activeId, setActiveId] = useState<string>(resumeId || "")
  const [preview, setPreview] = useState<ResumePreviewData | null>(null)
  const [docxHtml, setDocxHtml] = useState<string>("")
  const [docxHtmlError, setDocxHtmlError] = useState<string>("")
  const [htmlRetryNonce, setHtmlRetryNonce] = useState(0)
  const [tab, setTab] = useState<"pdf" | "text">("pdf")
  const [loadingList, setLoadingList] = useState(!resumeId)
  const [loadingPreview, setLoadingPreview] = useState(Boolean(resumeId))
  const [loadingHtml, setLoadingHtml] = useState(false)
  const [error, setError] = useState("")
  const [searchQuery, setSearchQuery] = useState("")
  const [activeMatchIdx, setActiveMatchIdx] = useState(0)
  const activeMarkRef = useRef<HTMLElement | null>(null)

  useEffect(() => {
    if (resumeId) {
      setResumes([])
      setFallbackText("")
      setActiveId(resumeId)
      setPreview(null)
      setDocxHtml("")
      setError("")
      setTab("pdf")
      setLoadingList(false)
      return
    }
    if (!candidateId) {
      setLoadingList(false)
      return
    }
    const controller = new AbortController()
    setLoadingList(true)
    setError("")
    setResumes([])
    setActiveId("")
    setPreview(null)
    setDocxHtml("")
    setFallbackText("")

    apiClient<{
      candidate?: {
        resumeText?: string
        resumes?: ResumeMeta[]
        defaultResumeId?: string | null
      }
      resumeText?: string
      resumes?: ResumeMeta[]
    }>(`/api/candidates/${encodeURIComponent(candidateId)}`, {
      signal: controller.signal,
    }).then((res) => {
      if (controller.signal.aborted) return
      if (!res.ok || !res.data) {
        setError(res.error || "Unable to load candidate resume.")
        setLoadingList(false)
        return
      }
      const payload = res.data.candidate ?? res.data
      const list = Array.isArray(payload.resumes) ? payload.resumes : []
      const text = typeof payload.resumeText === "string" ? payload.resumeText : ""
      setResumes(list)
      setFallbackText(text)

      const defaultItem =
        (preferredResumeId ? list.find((r) => r.id === preferredResumeId) : undefined) ??
        list.find((r) => r.isDefault) ??
        list.find((r) => "defaultResumeId" in payload && r.id === payload.defaultResumeId) ??
        list[0]
      if (defaultItem) {
        setActiveId(defaultItem.id)
        setTab(defaultItem.hasFile !== false ? "pdf" : "text")
      } else {
        setTab("text")
      }
      setLoadingList(false)
    })

    return () => controller.abort()
  }, [candidateId, resumeId, preferredResumeId])

  useEffect(() => {
    if (!activeId) return
    const controller = new AbortController()
    setLoadingPreview(true)
    setLoadingHtml(false)
    setError("")
    setDocxHtml("")
    setDocxHtmlError("")

    apiClient<{ preview?: ResumePreviewData } & Partial<ResumePreviewData>>(
      `/api/resumes/${encodeURIComponent(activeId)}/preview`,
      { signal: controller.signal },
    ).then((res) => {
      if (controller.signal.aborted) return
      if (!res.ok || !res.data) {
        setError(res.error || "Unable to load resume preview.")
        setLoadingPreview(false)
        return
      }
      const data = res.data.preview ?? (res.data as ResumePreviewData)
      setPreview(data)
      if (!data.hasFile && (data.extractedText?.trim() || fallbackText.trim())) {
        setTab("text")
      }
      setLoadingPreview(false)
    })

    return () => controller.abort()
  }, [activeId, fallbackText])

  // MC-157: separate effect so retrying DOCX HTML conversion doesn't re-fetch preview metadata
  useEffect(() => {
    if (!activeId || !preview?.hasFile) return
    if (getExt(preview.fileName || initialFileName) !== "docx") return
    const controller = new AbortController()
    setLoadingHtml(true)
    setDocxHtmlError("")

    apiClient<{ html?: string }>(
      `/api/resumes/${encodeURIComponent(activeId)}/html`,
      { signal: controller.signal },
    ).then((htmlRes) => {
      if (controller.signal.aborted) return
      if (htmlRes.ok && htmlRes.data?.html) {
        setDocxHtml(htmlRes.data.html)
        setDocxHtmlError("")
        if (htmlRetryNonce > 0) {
          setTab("pdf")
        }
      } else {
        setDocxHtml("")
        setDocxHtmlError(
          htmlRes.error || "DOCX preview conversion failed. You can still read the extracted text view.",
        )
        if (preview.extractedText?.trim() || fallbackText.trim()) {
          setTab("text")
        }
      }
      setLoadingHtml(false)
    })

    return () => controller.abort()
  }, [activeId, preview?.hasFile, preview?.fileName, preview?.extractedText, fallbackText, initialFileName, htmlRetryNonce])

  const effectiveText = (preview?.extractedText || fallbackText || "").trim()

  // MC-155: search within extracted text and jump between matching passages
  const matchRanges = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    if (!q || !effectiveText) return [] as Array<{ start: number; end: number }>
    const haystack = effectiveText.toLowerCase()
    const ranges: Array<{ start: number; end: number }> = []
    let pos = 0
    while (pos <= haystack.length - q.length) {
      const idx = haystack.indexOf(q, pos)
      if (idx === -1) break
      ranges.push({ start: idx, end: idx + q.length })
      pos = idx + Math.max(1, q.length)
      if (ranges.length >= 250) break
    }
    return ranges
  }, [effectiveText, searchQuery])

  useEffect(() => {
    setActiveMatchIdx(0)
  }, [searchQuery, activeId])

  useEffect(() => {
    if (tab !== "text" || matchRanges.length === 0) return
    activeMarkRef.current?.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [activeMatchIdx, matchRanges.length, tab])

  const stepMatch = (delta: number) => {
    if (matchRanges.length === 0) return
    setActiveMatchIdx((prev) => (prev + delta + matchRanges.length) % matchRanges.length)
  }

  const renderHighlightedText = () => {
    if (matchRanges.length === 0) return effectiveText
    const nodes: React.ReactNode[] = []
    let cursor = 0
    matchRanges.forEach((range, idx) => {
      if (range.start > cursor) {
        nodes.push(effectiveText.slice(cursor, range.start))
      }
      const isActive = idx === activeMatchIdx
      nodes.push(
        <mark
          key={`${range.start}-${range.end}`}
          ref={isActive ? activeMarkRef : undefined}
          className={`rounded px-0.5 ${
            isActive
              ? "bg-amber-400 text-slate-950 ring-2 ring-amber-500/60"
              : "bg-amber-100 text-slate-900"
          }`}
        >
          {effectiveText.slice(range.start, range.end)}
        </mark>,
      )
      cursor = range.end
    })
    if (cursor < effectiveText.length) {
      nodes.push(effectiveText.slice(cursor))
    }
    return nodes
  }
  const activeMeta = resumes.find((r) => r.id === activeId)
  const fileName = preview?.fileName || activeMeta?.fileName || initialFileName || ""
  const ext = getExt(fileName)
  const isImage = IMAGE_EXTS.has(ext)
  const isPdf = Boolean(preview?.isPdf || ext === "pdf")
  const hasFile = Boolean(preview?.hasFile && activeId)
  const inlineUrl = activeId
    ? `/api/resumes/${encodeURIComponent(activeId)}/download?inline=1`
    : ""
  const downloadUrl = activeId
    ? `/api/resumes/${encodeURIComponent(activeId)}/download`
    : ""

  return (
    <div className="flex h-full min-h-[420px] flex-col overflow-hidden bg-slate-50">
      {/* Header Tabs matching reference CandidateDetails.jsx */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white px-4 pt-2.5">
        <div className="flex items-center gap-1" role="tablist" aria-label="Resume view mode">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "pdf"}
            disabled={!hasFile}
            onClick={() => setTab("pdf")}
            className={`cursor-pointer border-b-2 px-3 py-2 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              tab === "pdf"
                ? "border-[#0369A1] text-[#0369A1]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            Original Resume
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "text"}
            onClick={() => setTab("text")}
            className={`cursor-pointer border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
              tab === "text"
                ? "border-[#0369A1] text-[#0369A1]"
                : "border-transparent text-slate-500 hover:text-slate-800"
            }`}
          >
            Extracted Text
          </button>
        </div>

        <div className="flex items-center gap-2 pb-2">
          {resumes.length > 1 && (
            <select
              aria-label="Select resume version"
              value={activeId}
              onChange={(e) => setActiveId(e.target.value)}
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700"
            >
              {resumes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.title || r.fileName}
                </option>
              ))}
            </select>
          )}
          {hasFile && isPdf && (
            <a
              href={inlineUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ExternalLink size={12} />
              Open
            </a>
          )}
          {!hideDownload && hasFile && (
            <a
              href={downloadUrl}
              className="inline-flex items-center gap-1 rounded-md bg-[#0369A1] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#075985]"
            >
              <Download size={12} />
              Download
            </a>
          )}
        </div>
      </div>

      {/* Viewer Body */}
      <div className="relative flex-1 overflow-hidden">
        {(loadingList || (loadingPreview && !preview) || (tab === "pdf" && loadingHtml)) && (
          <div className="space-y-3 p-6" role="status" aria-label="Loading resume">
            <SkeletonLine className="h-5 w-1/3" />
            <SkeletonLine className="h-4 w-full" />
            <SkeletonLine className="h-4 w-5/6" />
            <SkeletonLine className="h-64 w-full rounded-lg" />
          </div>
        )}

        {!loadingList && error && (
          <div className="flex h-full flex-col items-center justify-center p-6 text-center text-sm text-rose-600">
            <p>{error}</p>
          </div>
        )}

        {!loadingList && !loadingPreview && !loadingHtml && !error && tab === "pdf" && (
          hasFile ? (
            isPdf ? (
              <iframe
                src={`${inlineUrl}#toolbar=0&navpanes=0&scrollbar=1&view=FitH`}
                title={fileName || "Resume PDF Viewer"}
                className="h-full w-full border-0 bg-white"
              />
            ) : docxHtml ? (
              <iframe
                srcDoc={docxHtml}
                sandbox=""
                title={fileName || "Resume DOCX Viewer"}
                className="h-full w-full border-0 bg-white"
              />
            ) : isImage ? (
              <div className="flex h-full items-start justify-center overflow-y-auto bg-slate-100 p-4">
                <img
                  src={inlineUrl}
                  alt={fileName || "Original Resume"}
                  className="h-auto max-w-full rounded-lg shadow-sm"
                />
              </div>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center text-sm text-slate-600">
                <FileText size={32} className="text-slate-400" />
                {ext === "docx" && docxHtmlError ? (
                  <>
                    <p className="max-w-md text-amber-900 font-medium">
                      {docxHtmlError}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setHtmlRetryNonce((n) => n + 1)}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-700"
                      >
                        <RefreshCw size={14} />
                        Retry conversion
                      </button>
                      {effectiveText && (
                        <button
                          type="button"
                          onClick={() => setTab("text")}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          View Extracted Text
                        </button>
                      )}
                    </div>
                  </>
                ) : (
                  <p>
                    Inline preview is unavailable for <strong>{fileName || "this file"}</strong>.
                    Switch to <strong>Extracted Text</strong> or download the original.
                  </p>
                )}
                <a
                  href={downloadUrl}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0369A1] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#075985]"
                >
                  <Download size={14} />
                  Download Resume
                </a>
              </div>
            )
          ) : (
            <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500">
              <FileText size={32} className="text-slate-300" />
              <p>No original resume file uploaded for this candidate.</p>
            </div>
          )
        )}

        {!loadingList && !loadingPreview && !error && tab === "text" && (
          <div className="flex h-full flex-col bg-white">
            {/* MC-157: DOCX conversion failure notice with retry */}
            {ext === "docx" && docxHtmlError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-950"
              >
                <span className="inline-flex items-center gap-1.5 font-medium">
                  <AlertTriangle size={14} className="shrink-0 text-amber-700" />
                  {docxHtmlError}
                </span>
                <button
                  type="button"
                  disabled={loadingHtml}
                  onClick={() => setHtmlRetryNonce((n) => n + 1)}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                >
                  <RefreshCw size={12} className={loadingHtml ? "animate-spin" : ""} />
                  {loadingHtml ? "Retrying..." : "Retry conversion"}
                </button>
              </div>
            )}

            {/* MC-155: search within extracted text */}
            {effectiveText ? (
              <>
                <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search size={13} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      maxLength={200}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault()
                          stepMatch(e.shiftKey ? -1 : 1)
                        }
                      }}
                      placeholder="Search extracted text (e.g. employer name)..."
                      aria-label="Search extracted text"
                      className="w-full rounded-md border border-slate-200 bg-white py-1 pl-8 pr-7 text-xs text-slate-800 placeholder:text-slate-400 focus:border-[#0369A1] focus:outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        aria-label="Clear text search"
                        onClick={() => setSearchQuery("")}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer rounded p-0.5 text-slate-400 hover:text-slate-700"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                  {searchQuery.trim() && (
                    <div className="flex items-center gap-1 text-[11px] font-medium text-slate-600">
                      <span className="tabular-nums min-w-[54px] text-center">
                        {matchRanges.length === 0
                          ? "0 matches"
                          : `${activeMatchIdx + 1} of ${matchRanges.length}`}
                      </span>
                      <button
                        type="button"
                        disabled={matchRanges.length === 0}
                        aria-label="Previous match"
                        onClick={() => stepMatch(-1)}
                        className="cursor-pointer rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronUp size={13} />
                      </button>
                      <button
                        type="button"
                        disabled={matchRanges.length === 0}
                        aria-label="Next match"
                        onClick={() => stepMatch(1)}
                        className="cursor-pointer rounded border border-slate-200 bg-white p-1 text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <ChevronDown size={13} />
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex-1 overflow-y-auto bg-white p-5">
                  <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-800">
                    {renderHighlightedText()}
                  </pre>
                </div>
              </>
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500">
                <FileText size={32} className="text-slate-300" />
                <p>No extracted resume text available.</p>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

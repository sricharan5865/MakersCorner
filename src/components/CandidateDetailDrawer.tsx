import { useEffect, useState } from "react";
import {
  Bookmark,
  BookmarkCheck,
  Briefcase,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  IndianRupee,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { apiClient } from "../lib/apiClient";
import { Avatar, Badge, Button } from "./ui";

export interface CandidateDrawerSummary {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  headline: string;
  city: string;
  noticePeriod: string | null;
  currentCtc: string | null;
  expectedCtc: string | null;
  summary: string;
  skills: string[];
  skillsCount?: number;
  yearsLabel?: string;
  currentRole?: string;
  defaultResumeId: string | null;
  defaultResumeTitle: string | null;
  defaultResumeFileName: string | null;
  atsScore: number | null;
  hasResume: boolean;
  stage: string | null;
  matchScore: number | null;
  scoreBasis?: string;
  inOrgPipeline: boolean;
  updatedAt: string;
}

interface ResumeMeta {
  id: string;
  title: string;
  fileName: string;
  fileSize?: string;
  targetRole?: string;
  atsScore: number | null;
  isDefault: boolean;
  isPdf: boolean;
  needsOcr: boolean;
  hasFile: boolean;
  hasExtractedText: boolean;
  updatedAt: string;
}

interface FullCandidateDetail extends CandidateDrawerSummary {
  experienceJson: unknown;
  educationJson: unknown;
  resumes: ResumeMeta[];
}

interface ResumePreviewResponse {
  id: string;
  title: string;
  fileName: string;
  fileSize: string;
  ext: string;
  isPdf: boolean;
  needsOcr: boolean;
  hasFile: boolean;
  extractedText: string;
  updatedAt: string;
}

interface CandidateDetailDrawerProps {
  candidate: CandidateDrawerSummary | null;
  initialTab?: "overview" | "resume";
  onClose: () => void;
  isSaved: boolean;
  onToggleSave: (candidate: CandidateDrawerSummary) => void;
  onDownloadResume: (candidate: CandidateDrawerSummary, resumeId?: string) => void;
  downloadingId: string | null;
  onSendNvite: (candidate: CandidateDrawerSummary) => void;
  onMessageCandidate: (candidate: CandidateDrawerSummary) => void;
  onSearchSimilar?: (skills: string[]) => void;
  note?: string;
  onSaveNote?: (candidateId: string, note: string) => void;
}

function normalizeEntries(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"));
}

export function CandidateDetailDrawer({
  candidate,
  initialTab = "overview",
  onClose,
  isSaved,
  onToggleSave,
  onDownloadResume,
  downloadingId,
  onSendNvite,
  onMessageCandidate,
  onSearchSimilar,
  note = "",
  onSaveNote,
}: CandidateDetailDrawerProps) {
  const [activeTab, setActiveTab] = useState<"overview" | "resume">(initialTab);
  const [detail, setDetail] = useState<FullCandidateDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");

  const [selectedResumeId, setSelectedResumeId] = useState<string | null>(null);
  const [preview, setPreview] = useState<ResumePreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState("");

  const [copiedField, setCopiedField] = useState<"email" | "phone" | null>(null);
  const [noteDraft, setNoteDraft] = useState(note);
  const [noteSavedFlash, setNoteSavedFlash] = useState(false);

  // Sync tab, note, and reset state when switching candidate
  useEffect(() => {
    if (!candidate) {
      setDetail(null);
      setPreview(null);
      setDetailError("");
      setPreviewError("");
      setSelectedResumeId(null);
      return;
    }

    setActiveTab(initialTab);
    setNoteDraft(note);
    setNoteSavedFlash(false);
    setPreview(null);
    setPreviewError("");
    setSelectedResumeId(candidate.defaultResumeId);
    setDetail(null);
    setDetailError("");

    const controller = new AbortController();
    setDetailLoading(true);
    void apiClient<{ candidate: FullCandidateDetail }>(
      `/api/candidates/${encodeURIComponent(candidate.id)}`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (res.aborted) return;
        if (!res.ok || !res.data?.candidate) {
          setDetailError(res.error || `Failed to load candidate (${res.status})`);
          return;
        }
        const loaded = res.data.candidate;
        setDetail(loaded);
        if (loaded.resumes?.length) {
          const def = loaded.resumes.find((r) => r.isDefault) ?? loaded.resumes[0];
          setSelectedResumeId(def.id);
        } else {
          setSelectedResumeId(loaded.defaultResumeId ?? null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });

    return () => controller.abort();
  }, [candidate?.id, initialTab]);

  // Lazy-fetch resume preview only when Resume tab is open
  useEffect(() => {
    if (!candidate || activeTab !== "resume" || !selectedResumeId) return;

    const controller = new AbortController();
    setPreviewLoading(true);
    setPreviewError("");
    setPreview(null);

    void apiClient<ResumePreviewResponse>(
      `/api/resumes/${encodeURIComponent(selectedResumeId)}/preview`,
      { signal: controller.signal },
    )
      .then((res) => {
        if (res.aborted) return;
        if (!res.ok || !res.data) {
          setPreviewError(res.error || `Preview unavailable (${res.status})`);
          return;
        }
        setPreview(res.data);
      })
      .finally(() => {
        if (!controller.signal.aborted) setPreviewLoading(false);
      });

    return () => controller.abort();
  }, [candidate?.id, activeTab, selectedResumeId]);

  // Close on Escape
  useEffect(() => {
    if (!candidate) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [candidate, onClose]);

  if (!candidate) return null;

  const display = detail ?? candidate;
  const experienceList = normalizeEntries(detail?.experienceJson);
  const educationList = normalizeEntries(detail?.educationJson);
  const resumes = detail?.resumes ?? [];
  const allSkills = display.skills ?? [];
  const activeResumeId = selectedResumeId ?? display.defaultResumeId;

  const copyValue = (field: "email" | "phone", value: string) => {
    if (!value) return;
    void navigator.clipboard?.writeText(value).then(() => {
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1600);
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={`${display.fullName} profile`}
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-slate-950/35 backdrop-blur-[1px] transition-opacity"
        onClick={onClose}
      />

      {/* Drawer panel */}
      <aside className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-[var(--border)] bg-[var(--surface)] shadow-2xl">
        {/* Sticky Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] px-6 py-4">
          <div className="flex min-w-0 items-start gap-3.5">
            <Avatar name={display.fullName} size="lg" />
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="truncate text-lg font-bold text-[var(--ink)]">{display.fullName}</h2>
                {display.inOrgPipeline && display.stage && (
                  <Badge tone="neutral">{display.stage}</Badge>
                )}
                {display.matchScore !== null && (
                  <Badge tone="green">Match {display.matchScore}%</Badge>
                )}
              </div>
              <p className="truncate text-sm text-[var(--muted)]">
                {display.currentRole || display.headline || "Candidate profile"}
              </p>
              <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-[var(--muted)]">
                {display.yearsLabel && display.yearsLabel !== "N/A" && (
                  <span className="inline-flex items-center gap-1">
                    <Briefcase className="h-3.5 w-3.5" />
                    {display.yearsLabel}
                  </span>
                )}
                {display.city && (
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" />
                    {display.city}
                  </span>
                )}
                {display.currentCtc && (
                  <span className="inline-flex items-center gap-1">
                    <IndianRupee className="h-3.5 w-3.5" />
                    {display.currentCtc}
                  </span>
                )}
                {display.noticePeriod && <span>Notice: {display.noticePeriod}</span>}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close candidate drawer"
            className="shrink-0 rounded-lg p-1.5 text-[var(--muted)] transition-colors hover:bg-[var(--canvas)] hover:text-[var(--ink)]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tab Bar */}
        <div className="flex items-center gap-1 border-b border-[var(--border)] bg-[var(--canvas)] px-6 py-2">
          <button
            type="button"
            onClick={() => setActiveTab("overview")}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === "overview"
                ? "bg-[#0369A1] text-white"
                : "text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
            }`}
          >
            Overview
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("resume")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === "resume"
                ? "bg-[#0369A1] text-white"
                : "text-[var(--muted)] hover:bg-[var(--surface)] hover:text-[var(--ink)]"
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Resume
            {resumes.length > 1 && (
              <span className="rounded-full bg-white/20 px-1.5 text-[10px]">{resumes.length}</span>
            )}
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto px-6 py-5">
          {activeTab === "overview" ? (
            <div className="space-y-6">
              {detailError && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                  {detailError} — showing summary from search results.
                </div>
              )}

              {/* Contact Block */}
              <section className="rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-4">
                <h3 className="mb-3 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                  Contact &amp; Compensation
                </h3>
                <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                    <span className="inline-flex min-w-0 items-center gap-2 truncate text-[var(--ink)]">
                      <Mail className="h-3.5 w-3.5 shrink-0 text-[#0369A1]" />
                      <span className="truncate">{display.email || "Not available"}</span>
                    </span>
                    {display.email && (
                      <button
                        type="button"
                        onClick={() => copyValue("email", display.email)}
                        aria-label="Copy email"
                        className="shrink-0 text-[var(--muted)] hover:text-[#0369A1]"
                      >
                        {copiedField === "email" ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2">
                    <span className="inline-flex min-w-0 items-center gap-2 truncate text-[var(--ink)]">
                      <Phone className="h-3.5 w-3.5 shrink-0 text-[#0369A1]" />
                      {display.phone ? (
                        <a
                          href={`tel:${display.phone.replace(/[^\d+]/g, "")}`}
                          className="truncate hover:text-[#0369A1] hover:underline"
                        >
                          {display.phone}
                        </a>
                      ) : (
                        <span className="text-[var(--muted)]">Not disclosed</span>
                      )}
                    </span>
                    {display.phone && (
                      <button
                        type="button"
                        onClick={() => copyValue("phone", display.phone || "")}
                        aria-label="Copy phone"
                        className="shrink-0 text-[var(--muted)] hover:text-[#0369A1]"
                      >
                        {copiedField === "phone" ? (
                          <Check className="h-3.5 w-3.5 text-emerald-600" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                  </div>

                  <div className="text-[var(--muted)]">
                    Current CTC:{" "}
                    <strong className="text-[var(--ink)]">{display.currentCtc || "Not disclosed"}</strong>
                  </div>
                  <div className="text-[var(--muted)]">
                    Expected CTC:{" "}
                    <strong className="text-[var(--ink)]">{display.expectedCtc || "Not disclosed"}</strong>
                  </div>
                  <div className="text-[var(--muted)]">
                    Notice period:{" "}
                    <strong className="text-[var(--ink)]">{display.noticePeriod || "Not specified"}</strong>
                  </div>
                  <div className="text-[var(--muted)]">
                    Score basis:{" "}
                    <strong className="text-[var(--ink)]">{display.scoreBasis || "Score unavailable"}</strong>
                  </div>
                </div>
              </section>

              {/* Summary */}
              {display.summary && (
                <section>
                  <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                    Summary
                  </h3>
                  <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--ink)]">
                    {display.summary}
                  </p>
                </section>
              )}

              {/* Experience Timeline */}
              <section>
                <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                  <Briefcase className="h-3.5 w-3.5" />
                  Experience
                </h3>
                {detailLoading ? (
                  <div className="space-y-2">
                    <div className="h-12 animate-pulse rounded-xl bg-[var(--canvas)]" />
                    <div className="h-12 animate-pulse rounded-xl bg-[var(--canvas)]" />
                  </div>
                ) : experienceList.length > 0 ? (
                  <ol className="space-y-3 border-l-2 border-[var(--border)] pl-4">
                    {experienceList.map((exp, idx) => {
                      const role = String(exp.role || exp.title || "Role");
                      const company = String(exp.company || "").trim();
                      const period = String(exp.period || exp.duration || "").trim();
                      const desc = String(exp.description || exp.summary || "").trim();
                      return (
                        <li key={idx} className="space-y-0.5 text-sm">
                          <p className="font-semibold text-[var(--ink)]">
                            {role}
                            {company ? <span className="font-normal text-[var(--muted)]"> · {company}</span> : null}
                          </p>
                          {period && <p className="text-xs text-[var(--muted)]">{period}</p>}
                          {desc && <p className="text-xs leading-relaxed text-[var(--ink)]/90">{desc}</p>}
                        </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="text-xs text-[var(--muted)]">
                    No structured experience entries — check the Resume tab for full work history.
                  </p>
                )}
              </section>

              {/* Education */}
              {(detailLoading || educationList.length > 0) && (
                <section>
                  <h3 className="mb-2.5 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                    <GraduationCap className="h-3.5 w-3.5" />
                    Education
                  </h3>
                  {detailLoading ? (
                    <div className="h-10 animate-pulse rounded-xl bg-[var(--canvas)]" />
                  ) : (
                    <ul className="space-y-2 text-sm">
                      {educationList.map((edu, idx) => (
                        <li
                          key={idx}
                          className="rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3.5 py-2.5"
                        >
                          <p className="font-semibold text-[var(--ink)]">
                            {String(edu.degree || edu.title || "Qualification")}
                          </p>
                          <p className="text-xs text-[var(--muted)]">
                            {[edu.institute || edu.school, edu.year].filter(Boolean).map(String).join(" · ") ||
                              "Details on resume"}
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}

              {/* All Skills */}
              <section>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                    Skills ({allSkills.length})
                  </h3>
                  {onSearchSimilar && allSkills.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onSearchSimilar(allSkills.slice(0, 3));
                        onClose();
                      }}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-[#0369A1] hover:underline"
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                      Find similar
                    </button>
                  )}
                </div>
                {allSkills.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {allSkills.map((skill) => (
                      <span
                        key={skill}
                        className="rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-2.5 py-1 text-xs font-medium text-[var(--ink)]"
                      >
                        {skill}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[var(--muted)]">No parsed skills listed.</p>
                )}
              </section>

              {/* Recruiter Note */}
              {onSaveNote && (
                <section className="border-t border-[var(--border)] pt-4">
                  <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                    Recruiter Note
                  </h3>
                  <textarea
                    rows={3}
                    value={noteDraft}
                    onChange={(e) => {
                      setNoteDraft(e.target.value);
                      setNoteSavedFlash(false);
                    }}
                    placeholder="Add screening notes, availability, or interview feedback..."
                    className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink)] outline-none focus:border-[#0369A1]"
                  />
                  <div className="mt-2 flex items-center justify-end gap-2">
                    {noteSavedFlash && <span className="text-xs text-emerald-700">Saved</span>}
                    <Button
                      variant="secondary"
                      className="px-3 py-1.5 text-xs"
                      onClick={() => {
                        onSaveNote(display.id, noteDraft.trim());
                        setNoteSavedFlash(true);
                      }}
                    >
                      Save Note
                    </Button>
                  </div>
                </section>
              )}
            </div>
          ) : (
            /* Resume Tab */
            <div className="flex h-full flex-col gap-4">
              {resumes.length > 1 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[var(--muted)]">Version:</span>
                  <select
                    value={activeResumeId ?? ""}
                    onChange={(e) => setSelectedResumeId(e.target.value || null)}
                    className="h-8 w-auto cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-0 pl-2.5 pr-7 text-xs font-medium leading-8 text-[var(--ink)] outline-none focus:border-[#0369A1]"
                  >
                    {resumes.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.fileName || r.title}
                        {r.isDefault ? " (default)" : ""}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {!activeResumeId ? (
                <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-8 text-center text-sm text-[var(--muted)]">
                  No resume file is attached to this candidate profile.
                </div>
              ) : previewLoading ? (
                <div className="flex h-72 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--canvas)] text-sm text-[var(--muted)]">
                  Loading resume preview...
                </div>
              ) : previewError ? (
                <div className="space-y-3 rounded-xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">
                  <p>{previewError}</p>
                  <Button
                    variant="secondary"
                    className="px-3 py-1.5 text-xs"
                    onClick={() => onDownloadResume(display, activeResumeId)}
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download Resume
                  </Button>
                </div>
              ) : preview ? (
                <div className="flex flex-1 flex-col gap-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--muted)]">
                    <span className="truncate font-medium text-[var(--ink)]">
                      {preview.fileName || preview.title}
                      {preview.fileSize ? ` · ${preview.fileSize}` : ""}
                    </span>
                    <div className="flex items-center gap-3">
                      {preview.hasFile && preview.isPdf && (
                        <a
                          href={`/api/resumes/${encodeURIComponent(preview.id)}/download?inline=1`}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-[#0369A1] hover:underline"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                          Open in new tab
                        </a>
                      )}
                      {preview.hasFile && (
                        <button
                          type="button"
                          onClick={() => onDownloadResume(display, preview.id)}
                          className="inline-flex items-center gap-1 font-semibold text-[#0369A1] hover:underline"
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download original
                        </button>
                      )}
                    </div>
                  </div>

                  {preview.needsOcr && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                      Scanned PDF detected — searchable text is unavailable.{" "}
                      {preview.hasFile
                        ? "Scroll the embedded PDF below or download the original."
                        : "Download the original to inspect."}
                    </div>
                  )}

                  {preview.isPdf && preview.hasFile ? (
                    <iframe
                      title={preview.fileName || "Candidate Resume PDF"}
                      src={`/api/resumes/${encodeURIComponent(preview.id)}/download?inline=1#toolbar=1`}
                      className="min-h-[62vh] w-full flex-1 rounded-xl border border-[var(--border)] bg-white"
                    />
                  ) : preview.extractedText.trim() ? (
                    <div className="max-h-[64vh] overflow-y-auto rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-5">
                      <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-[var(--ink)]">
                        {preview.extractedText}
                      </pre>
                    </div>
                  ) : (
                    <div className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-8 text-center text-sm text-[var(--muted)]">
                      <p>Inline text preview is unavailable for this file format.</p>
                      {preview.hasFile && (
                        <Button
                          variant="secondary"
                          className="px-3 py-1.5 text-xs"
                          onClick={() => onDownloadResume(display, preview.id)}
                        >
                          <Download className="h-3.5 w-3.5" />
                          Download Resume
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              ) : null}
            </div>
          )}
        </div>

        {/* Sticky Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] bg-[var(--canvas)] px-6 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              className="px-3 py-1.5 text-xs"
              onClick={() => onMessageCandidate(display)}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              Message
            </Button>
            <Button
              variant="secondary"
              className="px-3 py-1.5 text-xs"
              onClick={() => onToggleSave(display)}
            >
              {isSaved ? (
                <>
                  <BookmarkCheck className="h-3.5 w-3.5 text-[#0369A1]" />
                  Saved
                </>
              ) : (
                <>
                  <Bookmark className="h-3.5 w-3.5" />
                  Save
                </>
              )}
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeResumeId && (
              <Button
                variant="secondary"
                className="px-3 py-1.5 text-xs"
                disabled={downloadingId === display.id}
                onClick={() => onDownloadResume(display, activeResumeId)}
              >
                <Download className="h-3.5 w-3.5" />
                {downloadingId === display.id ? "Downloading..." : "Download CV"}
              </Button>
            )}
            <Button
              variant="primary"
              className="px-3 py-1.5 text-xs"
              onClick={() => onSendNvite(display)}
            >
              <Send className="h-3.5 w-3.5" />
              Send NVite
            </Button>
          </div>
        </div>
      </aside>
    </div>
  );
}

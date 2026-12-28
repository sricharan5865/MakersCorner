import { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  BookmarkCheck,
  Briefcase,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Flag,
  GraduationCap,
  IndianRupee,
  Mail,
  MapPin,
  MessageSquare,
  Phone,
  Pin,
  PinOff,
  RefreshCw,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { apiClient } from "../lib/apiClient";
import { useAuth } from "../context/AuthContext";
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

interface AtsChecklistItem {
  requirement: string;
  met: boolean;
  evidence: string;
}

interface AtsRedFlag {
  flag: string;
  severity: "High" | "Medium" | "Low";
  explanation: string;
}

interface AtsAssessment {
  atsScore: number | null;
  ownCategoryScore: number | null;
  ownCategoryMatchingSkills: string[];
  ownCategoryMissingSkills: string[];
  ownCategoryReasoning: string;
  redFlags: AtsRedFlag[];
  jobId: string | null;
  jobTitle: string | null;
  jobMatchScore: number | null;
  jobMatchingSkills: string[];
  jobMissingSkills: string[];
  jobReasoning: string;
  checklist: AtsChecklistItem[];
  passedCoreSkills: boolean | null;
  totalExperience: string;
  method: "ai" | "deterministic" | "unscorable";
  scoredAt: string;
}

interface FullCandidateDetail extends CandidateDrawerSummary {
  experienceJson: unknown;
  educationJson: unknown;
  atsAssessment?: AtsAssessment | null;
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
  onTabChange?: (tab: "overview" | "resume") => void;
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
  availableJobs?: Array<{ id: string; title: string }>;
  initialJobId?: string;
  onJobScopeChange?: (jobId: string) => void;
  onPrev?: () => void;
  onNext?: () => void;
  hasPrev?: boolean;
  hasNext?: boolean;
  positionLabel?: string;
  onScoreUpdated?: (
    candidateId: string,
    atsScore: number | null,
    matchScore: number | null,
    jobTitle: string | null,
  ) => void;
}

const PRIVATE_NOTES_STORAGE_PREFIX = "makerscorner.private_notes.v1";
const DISPUTED_EXPERIENCE_STORAGE_PREFIX = "makerscorner.disputed_exp.v1";

interface DisputedExperienceRecord {
  reviewer: string;
  reason: string;
  sourceVersion: string;
  flaggedAt: string;
}

function getDisputedExpStorageKey(candidateId: string): string {
  return `${DISPUTED_EXPERIENCE_STORAGE_PREFIX}.${candidateId}`;
}

function readDisputedExperiences(candidateId: string): Record<string, DisputedExperienceRecord> {
  try {
    const raw = localStorage.getItem(getDisputedExpStorageKey(candidateId));
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, DisputedExperienceRecord>)
      : {};
  } catch {
    return {};
  }
}

function writeDisputedExperiences(
  candidateId: string,
  map: Record<string, DisputedExperienceRecord>,
): void {
  try {
    localStorage.setItem(getDisputedExpStorageKey(candidateId), JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

interface ScopedNoteRecord {
  text: string;
  savedAt: string;
}

function getScopedNoteKey(candidateId: string, jobId: string): string {
  return `${PRIVATE_NOTES_STORAGE_PREFIX}.${candidateId}.${jobId || "general"}`;
}

function readScopedNote(candidateId: string, jobId: string): ScopedNoteRecord | null {
  try {
    const raw = localStorage.getItem(getScopedNoteKey(candidateId, jobId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ScopedNoteRecord>;
    if (typeof parsed.text !== "string") return null;
    return {
      text: parsed.text,
      savedAt: typeof parsed.savedAt === "string" ? parsed.savedAt : "",
    };
  } catch {
    return null;
  }
}

function writeScopedNote(candidateId: string, jobId: string, text: string): string {
  const savedAt = new Date().toISOString();
  try {
    localStorage.setItem(
      getScopedNoteKey(candidateId, jobId),
      JSON.stringify({ text, savedAt }),
    );
  } catch {
    // ignore storage errors
  }
  return savedAt;
}

function formatNoteReceipt(iso: string): string {
  if (!iso) return "";
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return "";
  return dt.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function normalizeEntries(raw: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"));
}

export function CandidateDetailDrawer({
  candidate,
  initialTab = "overview",
  onTabChange,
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
  availableJobs = [],
  initialJobId = "",
  onJobScopeChange,
  onPrev,
  onNext,
  hasPrev = false,
  hasNext = false,
  positionLabel,
  onScoreUpdated,
}: CandidateDetailDrawerProps) {
  const { user } = useAuth();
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
  const [noteSavedAt, setNoteSavedAt] = useState<string>("");
  const [noteSavedFlash, setNoteSavedFlash] = useState(false);

  // MC-018: Mark extracted experience entries as disputed without editing the source CV (local-only).
  const [disputedMap, setDisputedMap] = useState<Record<string, DisputedExperienceRecord>>({});
  const [disputingKey, setDisputingKey] = useState<string | null>(null);
  const [disputeReasonDraft, setDisputeReasonDraft] = useState("");
  const [disputeSourceVersionDraft, setDisputeSourceVersionDraft] = useState("");

  const [selectedJobId, setSelectedJobId] = useState(initialJobId);
  const [isRescoring, setIsRescoring] = useState(false);
  const [rescoreError, setRescoreError] = useState("");
  const [assessmentOverride, setAssessmentOverride] = useState<AtsAssessment | null>(null);
  const [pinnedRequirements, setPinnedRequirements] = useState<{
    jobId: string;
    jobTitle: string;
    items: string[];
  } | null>(null);

  const selectedResumeByCandidateRef = useRef<Record<string, string>>({});
  const activeCandidateIdRef = useRef<string | null>(null);
  activeCandidateIdRef.current = candidate?.id ?? null;

  useEffect(() => {
    setSelectedJobId(initialJobId || "");
  }, [initialJobId]);

  const handleSelectResume = (nextResumeId: string | null) => {
    setSelectedResumeId(nextResumeId);
    if (candidate && nextResumeId) {
      selectedResumeByCandidateRef.current[candidate.id] = nextResumeId;
    }
  };

  const handleSelectJobScope = (nextJobId: string) => {
    setSelectedJobId(nextJobId);
    onJobScopeChange?.(nextJobId);
  };

  // Sync activeTab independently so changing tabs doesn't re-fetch or wipe drafts
  useEffect(() => {
    if (!candidate) return;
    setActiveTab(initialTab);
  }, [candidate?.id, initialTab]);

  // Sync private note scoped to candidate + selected job/requisition (MC-015)
  useEffect(() => {
    if (!candidate) {
      setNoteDraft("");
      setNoteSavedAt("");
      return;
    }
    const stored = readScopedNote(candidate.id, selectedJobId);
    if (stored) {
      setNoteDraft(stored.text);
      setNoteSavedAt(stored.savedAt);
    } else if (!selectedJobId && note) {
      setNoteDraft(note);
      setNoteSavedAt("");
    } else {
      setNoteDraft("");
      setNoteSavedAt("");
    }
    setNoteSavedFlash(false);
  }, [candidate?.id, selectedJobId, note]);

  // Sync MC-018 disputed experience flags for the active candidate
  useEffect(() => {
    setDisputingKey(null);
    setDisputeReasonDraft("");
    setDisputeSourceVersionDraft("");
    if (!candidate) {
      setDisputedMap({});
      return;
    }
    setDisputedMap(readDisputedExperiences(candidate.id));
  }, [candidate?.id]);

  // Reset state and fetch details when switching candidate
  useEffect(() => {
    if (!candidate) {
      setDetail(null);
      setPreview(null);
      setDetailError("");
      setPreviewError("");
      setSelectedResumeId(null);
      return;
    }

    setNoteSavedFlash(false);
    setPreview(null);
    setPreviewError("");
    const rememberedResumeId = selectedResumeByCandidateRef.current[candidate.id] ?? null;
    setSelectedResumeId(rememberedResumeId || candidate.defaultResumeId);
    setDetail(null);
    setDetailError("");
    setAssessmentOverride(null);
    setRescoreError("");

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
          const remembered = selectedResumeByCandidateRef.current[candidate.id];
          const rememberedValid = remembered
            ? loaded.resumes.find((r) => r.id === remembered)
            : undefined;
          const def = rememberedValid ?? loaded.resumes.find((r) => r.isDefault) ?? loaded.resumes[0];
          setSelectedResumeId(def.id);
          selectedResumeByCandidateRef.current[candidate.id] = def.id;
        } else {
          setSelectedResumeId(loaded.defaultResumeId ?? null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });

    return () => controller.abort();
  }, [candidate?.id]);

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
  const activeAssessment = assessmentOverride ?? detail?.atsAssessment ?? null;

  const handleRescore = async () => {
    if (!candidate) return;
    const targetId = candidate.id;
    setIsRescoring(true);
    setRescoreError("");
    const res = await apiClient<{
      candidateId: string;
      atsScore: number | null;
      matchScore: number | null;
      assessment: AtsAssessment;
    }>(`/api/candidates/${encodeURIComponent(targetId)}/re-score`, {
      method: "POST",
      body: { jobId: selectedJobId || null },
    });
    if (activeCandidateIdRef.current !== targetId) return;
    setIsRescoring(false);
    if (!res.ok || !res.data?.assessment) {
      setRescoreError(res.error || "Could not re-score candidate");
      return;
    }
    const { atsScore, matchScore, assessment } = res.data;
    setAssessmentOverride(assessment);
    setDetail((prev) =>
      prev && prev.id === targetId
        ? {
            ...prev,
            atsScore,
            matchScore,
            scoreBasis: assessment.jobTitle
              ? `Application match for ${assessment.jobTitle}`
              : atsScore !== null
                ? "Résumé ATS score"
                : "Score unavailable",
            atsAssessment: assessment,
          }
        : prev,
    );
    onScoreUpdated?.(targetId, atsScore, matchScore, assessment.jobTitle);
  };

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
        role="button"
        tabIndex={0}
        aria-label="Close candidate drawer"
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onClose();
          }
        }}
      />

      {/* Pinned Role Requirements Panel (MC-016) */}
      {pinnedRequirements && (
        <aside
          aria-label="Pinned role requirements"
          className="relative z-10 hidden h-full w-72 shrink-0 flex-col border-l border-[var(--border)] bg-[var(--canvas)] shadow-xl lg:flex"
        >
          <div className="flex items-start justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3.5">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#0369A1]">
                <Pin className="h-3 w-3 shrink-0" />
                <span>Pinned Requirements</span>
              </div>
              <p className="mt-0.5 truncate text-xs font-semibold text-[var(--ink)]">
                {pinnedRequirements.jobTitle}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPinnedRequirements(null)}
              aria-label="Unpin role requirements"
              title="Unpin"
              className="shrink-0 rounded-md p-1 text-[var(--muted)] hover:bg-[var(--canvas)] hover:text-[var(--ink)]"
            >
              <PinOff className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex-1 overflow-y-auto px-4 py-3">
            <ul className="space-y-2">
              {pinnedRequirements.items.map((req, idx) => (
                <li
                  key={`${req}-${idx}`}
                  className="flex items-start gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-2 text-xs text-[var(--ink)]"
                >
                  <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#E0F2FE] text-[10px] font-bold text-[#0369A1]">
                    {idx + 1}
                  </span>
                  <span className="leading-snug">{req}</span>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      )}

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
                  <Badge tone="green">
                    {display.scoreBasis?.startsWith("Application match") ? "Match" : "ATS"}{" "}
                    {display.matchScore}%
                  </Badge>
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

          <div className="flex shrink-0 items-center gap-1">
            {(onPrev || onNext) && (
              <div className="mr-1 flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-1 py-0.5">
                <button
                  type="button"
                  onClick={onPrev}
                  disabled={!hasPrev}
                  aria-label="Previous candidate"
                  title="Previous candidate"
                  className="rounded p-1 text-[var(--ink)] transition-colors hover:bg-[var(--surface)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                {positionLabel && (
                  <span className="px-1 text-[11px] font-semibold tabular-nums text-[var(--muted)]">
                    {positionLabel}
                  </span>
                )}
                <button
                  type="button"
                  onClick={onNext}
                  disabled={!hasNext}
                  aria-label="Next candidate"
                  title="Next candidate"
                  className="rounded p-1 text-[var(--ink)] transition-colors hover:bg-[var(--surface)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close candidate drawer"
              className="shrink-0 rounded-lg p-1.5 text-[var(--muted)] transition-colors hover:bg-[var(--canvas)] hover:text-[var(--ink)]"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Tab Bar */}
        <div className="flex items-center gap-1 border-b border-[var(--border)] bg-[var(--canvas)] px-6 py-2">
          <button
            type="button"
            onClick={() => {
              setActiveTab("overview");
              onTabChange?.("overview");
            }}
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
            onClick={() => {
              setActiveTab("resume");
              onTabChange?.("resume");
            }}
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

              {/* ATS Score & Re-score Panel */}
              <section className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                      ATS Assessment
                    </h3>
                    {activeAssessment && (
                      <Badge
                        tone={
                          activeAssessment.method === "ai"
                            ? "blue"
                            : activeAssessment.method === "unscorable"
                              ? "amber"
                              : "neutral"
                        }
                      >
                        {activeAssessment.method === "ai"
                          ? "AI"
                          : activeAssessment.method === "unscorable"
                            ? "OCR needed"
                            : "Deterministic"}
                      </Badge>
                    )}
                    {activeAssessment?.totalExperience &&
                      activeAssessment.totalExperience !== "0 months" && (
                        <span className="text-[11px] text-[var(--muted)]">
                          {activeAssessment.totalExperience}
                        </span>
                      )}
                  </div>

                  <div className="flex items-center gap-2">
                    {availableJobs.length > 0 && (
                      <select
                        value={selectedJobId}
                        onChange={(e) => handleSelectJobScope(e.target.value)}
                        aria-label="Select job to score against"
                        className="h-8 max-w-[180px] cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-0 pl-2 pr-6 text-xs text-[var(--ink)] outline-none focus:border-[#0369A1]"
                      >
                        <option value="">Competency only</option>
                        {availableJobs.map((j) => (
                          <option key={j.id} value={j.id}>
                            {j.title}
                          </option>
                        ))}
                      </select>
                    )}
                    <Button
                      variant="secondary"
                      disabled={isRescoring}
                      onClick={() => void handleRescore()}
                      className="h-8 whitespace-nowrap px-3 text-xs"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${isRescoring ? "animate-spin" : ""}`} />
                      {isRescoring ? "Scoring..." : "Re-score"}
                    </Button>
                  </div>
                </div>

                {rescoreError && (
                  <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    {rescoreError}
                  </p>
                )}

                {activeAssessment ? (
                  <div className="space-y-3 text-xs">
                    <div className="flex flex-wrap items-center gap-4 rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-3 py-2">
                      <div>
                        <span className="text-[var(--muted)]">Competency:</span>{" "}
                        <strong className="text-[var(--ink)]">
                          {activeAssessment.ownCategoryScore !== null
                            ? `${activeAssessment.ownCategoryScore}%`
                            : "N/A"}
                        </strong>
                      </div>
                      {activeAssessment.jobMatchScore !== null && (
                        <div>
                          <span className="text-[var(--muted)]">
                            Job match ({activeAssessment.jobTitle || "role"}):
                          </span>{" "}
                          <strong className="text-emerald-700">
                            {activeAssessment.jobMatchScore}%
                          </strong>
                        </div>
                      )}
                    </div>

                    <p className="leading-relaxed text-[var(--ink)]">
                      {activeAssessment.jobReasoning || activeAssessment.ownCategoryReasoning}
                    </p>

                    {(activeAssessment.jobMatchingSkills.length > 0 ||
                      activeAssessment.ownCategoryMatchingSkills.length > 0) && (
                      <div className="space-y-1">
                        <span className="font-semibold text-emerald-700">Strengths / Matched:</span>
                        <div className="flex flex-wrap gap-1">
                          {(activeAssessment.jobMatchingSkills.length > 0
                            ? activeAssessment.jobMatchingSkills
                            : activeAssessment.ownCategoryMatchingSkills
                          )
                            .slice(0, 10)
                            .map((s) => (
                              <span
                                key={s}
                                className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800"
                              >
                                {s}
                              </span>
                            ))}
                        </div>
                      </div>
                    )}

                    {(activeAssessment.jobMissingSkills.length > 0 ||
                      activeAssessment.ownCategoryMissingSkills.length > 0) && (
                      <div className="space-y-1">
                        <span className="font-semibold text-amber-700">Gaps / Missing:</span>
                        <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-[var(--muted)]">
                          {(activeAssessment.jobMissingSkills.length > 0
                            ? activeAssessment.jobMissingSkills
                            : activeAssessment.ownCategoryMissingSkills
                          )
                            .slice(0, 6)
                            .map((m) => (
                              <li key={m}>{m}</li>
                            ))}
                        </ul>
                      </div>
                    )}

                    {activeAssessment.redFlags.length > 0 && (
                      <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2">
                        <span className="font-semibold text-amber-900">Flags:</span>
                        {activeAssessment.redFlags.map((rf) => (
                          <p key={`${rf.severity}-${rf.flag}-${rf.explanation}`} className="text-[11px] text-amber-800">
                            <strong>[{rf.severity}] {rf.flag}:</strong> {rf.explanation}
                          </p>
                        ))}
                      </div>
                    )}

                    {activeAssessment.checklist.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[var(--ink)]">
                            Requirements Checklist ({activeAssessment.checklist.filter((c) => c.met).length}/
                            {activeAssessment.checklist.length})
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const currentTitle =
                                activeAssessment.jobTitle ||
                                availableJobs.find((j) => j.id === selectedJobId)?.title ||
                                "Role checklist";
                              const currentJobId = activeAssessment.jobId || selectedJobId || "general";
                              if (
                                pinnedRequirements &&
                                pinnedRequirements.jobId === currentJobId &&
                                pinnedRequirements.jobTitle === currentTitle
                              ) {
                                setPinnedRequirements(null);
                              } else {
                                setPinnedRequirements({
                                  jobId: currentJobId,
                                  jobTitle: currentTitle,
                                  items: activeAssessment.checklist.map((c) => c.requirement),
                                });
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-semibold text-[#0369A1] hover:border-[#0369A1]/50 hover:bg-[#E0F2FE]/40"
                          >
                            {pinnedRequirements &&
                            pinnedRequirements.jobTitle ===
                              (activeAssessment.jobTitle ||
                                availableJobs.find((j) => j.id === selectedJobId)?.title ||
                                "Role checklist") ? (
                              <>
                                <PinOff className="h-3 w-3" />
                                Unpin
                              </>
                            ) : (
                              <>
                                <Pin className="h-3 w-3" />
                                Pin beside drawer
                              </>
                            )}
                          </button>
                        </div>
                        <ul className="space-y-1 rounded-lg border border-[var(--border)] bg-[var(--canvas)] p-2.5">
                          {activeAssessment.checklist.map((item) => (
                            <li key={`${item.requirement}-${item.evidence}`} className="flex items-start gap-2 text-[11px]">
                              <span
                                className={`mt-0.5 font-bold ${item.met ? "text-emerald-600" : "text-rose-500"}`}
                              >
                                {item.met ? "✓" : "✕"}
                              </span>
                              <div className="min-w-0">
                                <p className="font-medium text-[var(--ink)]">{item.requirement}</p>
                                {item.evidence && (
                                  <p className="text-[var(--muted)]">{item.evidence}</p>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[var(--muted)]">
                    Not scored yet. Click <strong>Re-score</strong> to compute a competency score
                    {availableJobs.length > 0 ? " or match against a selected job" : ""}.
                  </p>
                )}
              </section>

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
                      const entryKey = `${idx}:${role}-${company}-${period}`;
                      const activeResume = resumes.find((r) => r.id === activeResumeId);
                      const defaultSourceVersion =
                        activeResume?.fileName ||
                        activeResume?.title ||
                        display.defaultResumeFileName ||
                        display.defaultResumeTitle ||
                        "Source CV";
                      const dispute = disputedMap[entryKey];
                      const isEditingDispute = disputingKey === entryKey;
                      return (
                        <li key={`${role}-${company}-${period}-${desc.slice(0, 24)}`} className="space-y-1 text-sm">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <p className="font-semibold text-[var(--ink)]">
                              {role}
                              {company ? <span className="font-normal text-[var(--muted)]"> · {company}</span> : null}
                            </p>
                            {dispute ? (
                              <Badge tone="amber">
                                <Flag className="mr-1 inline h-3 w-3" />
                                Disputed
                              </Badge>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setDisputingKey(entryKey);
                                  setDisputeReasonDraft("");
                                  setDisputeSourceVersionDraft(defaultSourceVersion);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--muted)] hover:border-amber-300 hover:text-amber-800"
                              >
                                <Flag className="h-3 w-3" />
                                Mark disputed
                              </button>
                            )}
                          </div>
                          {period && <p className="text-xs text-[var(--muted)]">{period}</p>}
                          {desc && <p className="text-xs leading-relaxed text-[var(--ink)]/90">{desc}</p>}
                          {dispute && (
                            <div className="mt-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-950 space-y-0.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <strong className="text-amber-900">Disputed entry (source CV unchanged)</strong>
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = { ...disputedMap };
                                    delete next[entryKey];
                                    setDisputedMap(next);
                                    writeDisputedExperiences(display.id, next);
                                  }}
                                  className="text-[11px] font-semibold text-amber-800 hover:underline"
                                >
                                  Clear flag
                                </button>
                              </div>
                              <p><strong>Reason:</strong> {dispute.reason}</p>
                              <p className="text-amber-800">
                                Reviewer: <strong>{dispute.reviewer}</strong> · Source version:{" "}
                                <strong>{dispute.sourceVersion}</strong>
                                {dispute.flaggedAt ? ` · ${formatNoteReceipt(dispute.flaggedAt)}` : ""}
                              </p>
                              <p className="text-[10px] text-amber-700">Saved locally in this browser.</p>
                            </div>
                          )}
                          {isEditingDispute && !dispute && (
                            <div className="mt-1.5 rounded-lg border border-amber-200 bg-[var(--canvas)] p-2.5 text-xs space-y-2">
                              <div className="font-semibold text-[var(--ink)]">
                                Flag experience entry as disputed (local-only, source CV unchanged)
                              </div>
                              <input
                                type="text"
                                aria-label="Dispute reason"
                                placeholder="Reason for dispute (required)"
                                maxLength={500}
                                value={disputeReasonDraft}
                                onChange={(e) => setDisputeReasonDraft(e.target.value)}
                                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)] outline-none focus:border-amber-500"
                              />
                              <input
                                type="text"
                                aria-label="Source CV version"
                                placeholder="Source CV version"
                                maxLength={200}
                                value={disputeSourceVersionDraft}
                                onChange={(e) => setDisputeSourceVersionDraft(e.target.value)}
                                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] px-2.5 py-1.5 text-xs text-[var(--ink)] outline-none focus:border-amber-500"
                              />
                              <div className="flex flex-wrap items-center gap-2">
                                <Button
                                  variant="secondary"
                                  className="px-2.5 py-1 text-xs"
                                  disabled={!disputeReasonDraft.trim()}
                                  onClick={() => {
                                    const reviewer = user?.fullName?.trim() || user?.email?.trim() || "Reviewer";
                                    const record: DisputedExperienceRecord = {
                                      reviewer,
                                      reason: disputeReasonDraft.trim(),
                                      sourceVersion: disputeSourceVersionDraft.trim() || defaultSourceVersion,
                                      flaggedAt: new Date().toISOString(),
                                    };
                                    const next = { ...disputedMap, [entryKey]: record };
                                    setDisputedMap(next);
                                    writeDisputedExperiences(display.id, next);
                                    setDisputingKey(null);
                                    setDisputeReasonDraft("");
                                  }}
                                >
                                  Save flag
                                </Button>
                                <Button
                                  variant="ghost"
                                  className="px-2.5 py-1 text-xs"
                                  onClick={() => {
                                    setDisputingKey(null);
                                    setDisputeReasonDraft("");
                                  }}
                                >
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          )}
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
                      {educationList.map((edu) => (
                        <li
                          key={`${String(edu.degree || edu.title || "Qualification")}-${String(edu.institute || edu.school || "")}-${String(edu.year || "")}`}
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

              {/* Recruiter Note (MC-015: scoped to candidate + selected requisition) */}
              {onSaveNote && (() => {
                const scopedJobTitle = selectedJobId
                  ? availableJobs.find((j) => j.id === selectedJobId)?.title || "Selected role"
                  : "General (all roles)";
                const receiptText = formatNoteReceipt(noteSavedAt);
                return (
                  <section className="border-t border-[var(--border)] pt-4">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                        Private Review Note
                      </h3>
                      {availableJobs.length > 0 ? (
                        <select
                          value={selectedJobId}
                          onChange={(e) => handleSelectJobScope(e.target.value)}
                          aria-label="Scope private note to requisition"
                          className="h-7 max-w-[200px] cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-0 pl-2 pr-6 text-[11px] font-medium text-[var(--ink)] outline-none focus:border-[#0369A1]"
                        >
                          <option value="">General (all roles)</option>
                          {availableJobs.map((j) => (
                            <option key={j.id} value={j.id}>
                              {j.title}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-[11px] text-[var(--muted)]">General (all roles)</span>
                      )}
                    </div>
                    <textarea
                      rows={3}
                      aria-label={`Private review note for ${scopedJobTitle}`}
                      value={noteDraft}
                      onChange={(e) => {
                        setNoteDraft(e.target.value);
                        setNoteSavedFlash(false);
                      }}
                      placeholder={`Add private notes for ${scopedJobTitle}...`}
                      className="w-full rounded-xl border border-[var(--border-strong)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--ink)] outline-none focus:border-[#0369A1]"
                    />
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)]">
                        {noteSavedFlash || receiptText ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-emerald-600" />
                            <span className="text-emerald-700">
                              Saved for {scopedJobTitle}
                              {receiptText ? ` · ${receiptText}` : ""}
                            </span>
                          </>
                        ) : (
                          <span>Scoped to: {scopedJobTitle}</span>
                        )}
                      </span>
                      <Button
                        variant="secondary"
                        className="px-3 py-1.5 text-xs"
                        onClick={() => {
                          const trimmed = noteDraft.trim();
                          const savedAt = writeScopedNote(display.id, selectedJobId, trimmed);
                          setNoteSavedAt(savedAt);
                          onSaveNote(display.id, trimmed);
                          setNoteSavedFlash(true);
                        }}
                      >
                        Save Note
                      </Button>
                    </div>
                  </section>
                );
              })()}
            </div>
          ) : (
            /* Resume Tab */
            <div className="flex h-full flex-col gap-4">
              {resumes.length > 1 && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-medium text-[var(--muted)]">Version:</span>
                  <select
                    aria-label="Resume version"
                    value={activeResumeId ?? ""}
                    onChange={(e) => handleSelectResume(e.target.value || null)}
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
                          rel="noopener noreferrer"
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

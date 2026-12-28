import { matchesSearchLocation, matchesSearchQuery } from "../lib/searchTerms";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  BookmarkCheck,
  Briefcase,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  FileText,
  IndianRupee,
  MapPin,
  Search,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { Avatar, Badge, Button, Card, EmptyState, Input } from "./ui";

export interface ResdexCandidate {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  headline: string;
  currentRole?: string;
  yearsLabel?: string;
  city: string;
  noticePeriod: string | null;
  currentCtc: string | null;
  expectedCtc: string | null;
  summary: string;
  skills: string[];
  skillsCount?: number;
  hasPremiumInstitute?: boolean;
  experienceJson?: unknown;
  educationJson?: unknown;
  defaultResumeId: string | null;
  defaultResumeTitle: string | null;
  defaultResumeFileName: string | null;
  atsScore: number | null;
  hasResume: boolean;
  stage: string | null;
  matchScore: number | null;
  scoreBasis?: string;
  inOrgPipeline: boolean;
  createdAt?: string;
  updatedAt: string;
}

export interface FilterImpactItem {
  key: string;
  label: string;
  predictedTotal: number;
  recovered: number;
}

export interface SavedReviewPosition {
  jobId: string;
  jobTitle: string;
  candidateId: string;
  candidateName: string;
  index: number;
  updatedAt: string;
}

interface ResdexResultsViewProps {
  queryLabel: string;
  candidates: ResdexCandidate[];
  totalResults?: number;
  hasMore?: boolean;
  isLoadingMore?: boolean;
  onLoadMore?: () => void;
  onRetry?: () => void;
  isSearching: boolean;
  elapsedMs?: number;
  searchEngine?: string;
  searchError: string;
  queryWarning?: string;
  activeInDays: string;
  onActiveInChange: (days: string) => void;
  sortBy?: "relevance" | "active" | "modified";
  onSortChange?: (sort: "relevance" | "active" | "modified") => void;
  refineKeyword?: string;
  onRefineKeywordChange?: (value: string) => void;
  onModifySearch: () => void;
  onOpenSaveSearch: () => void;
  onSwitchToNvite: () => void;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: (visibleIds: string[]) => void;
  savedProfileIds: Set<string>;
  onToggleSaveProfile: (candidate: ResdexCandidate) => void;
  onAddSelectedToSaved: (selected: ResdexCandidate[]) => void;
  onViewProfile: (candidate: ResdexCandidate, initialTab?: "overview" | "resume") => void;
  onDownloadResume?: (candidate: ResdexCandidate) => void;
  downloadingId?: string | null;
  onMessageCandidate?: (candidate: ResdexCandidate) => void;
  onOpenPipeline?: (candidate: ResdexCandidate) => void;
  onSearchSimilar?: (skills: string[]) => void;
  activeFilterCount?: number;
  filterImpacts?: FilterImpactItem[];
  isCheckingImpacts?: boolean;
  onCheckFilterImpacts?: () => void;
  onRemoveFilter?: (key: string) => void;
  savedReviewPositions?: SavedReviewPosition[];
  onResumeReviewPosition?: (pos: SavedReviewPosition) => void;
  highlightTerms: string[];
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightText({ text, terms }: { text: string; terms: string[] }) {
  if (!text || terms.length === 0) return <>{text}</>;
  const cleanTerms = terms
    .map((t) => t.trim())
    .filter((t) => t.length >= 2)
    .sort((a, b) => b.length - a.length);
  if (cleanTerms.length === 0) return <>{text}</>;

  const pattern = new RegExp(`(${cleanTerms.map(escapeRegex).join("|")})`, "gi");
  const parts = text.split(pattern);
  let offset = 0;

  return (
    <>
      {parts.map((part) => {
        const key = `${part}-${offset}`;
        offset += part.length;
        const isMatch = cleanTerms.some((t) => t.toLowerCase() === part.toLowerCase());
        return isMatch ? (
          <mark
            key={key}
            className="rounded bg-amber-200/80 px-0.5 font-semibold text-zinc-900"
          >
            {part}
          </mark>
        ) : (
          <React.Fragment key={key}>{part}</React.Fragment>
        );
      })}
    </>
  );
}

function extractExpDisplay(c: ResdexCandidate): {
  yearsLabel: string;
  currentRole: string;
  previousRole: string;
} {
  const arr = Array.isArray(c.experienceJson) ? c.experienceJson : [];
  let currentRole = c.headline || "Candidate";
  let previousRole = "";
  let yearsLabel = "N/A";

  if (arr.length > 0 && arr[0] && typeof arr[0] === "object") {
    const first = arr[0] as Record<string, unknown>;
    const role = String(first.role || first.title || "").trim();
    const company = String(first.company || "").trim();
    if (role && company) currentRole = `${role} at ${company}`;
    else if (role) currentRole = role;
    const period = String(first.period || "");
    const m = period.match(/(\d+(?:\.\d+)?)\s*(?:yr|year)/i);
    if (m) yearsLabel = `${m[1]}y 0m`;
  }
  if (arr.length > 1 && arr[1] && typeof arr[1] === "object") {
    const second = arr[1] as Record<string, unknown>;
    const role = String(second.role || second.title || "").trim();
    const company = String(second.company || "").trim();
    if (role && company) previousRole = `${role} at ${company}`;
    else if (role) previousRole = role;
  }

  if (yearsLabel === "N/A") {
    const textMatch = `${c.headline} ${c.summary}`.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:yrs?|years?)/i);
    if (textMatch) yearsLabel = `${textMatch[1]}y 0m`;
    else if (arr.length > 0) yearsLabel = `${arr.length * 2}y 0m`;
  }

  return { yearsLabel, currentRole, previousRole };
}

function extractEducationDisplay(eduJson: unknown): string {
  const arr = Array.isArray(eduJson) ? eduJson : [];
  if (arr.length === 0) return "";
  const first = arr[0];
  if (!first || typeof first !== "object") return "";
  const rec = first as Record<string, unknown>;
  const parts = [rec.degree, rec.institute, rec.year].filter(Boolean).map(String);
  return parts.join(" · ");
}

export function ResdexResultsView({
  queryLabel,
  candidates,
  totalResults,
  hasMore = false,
  isLoadingMore = false,
  onLoadMore,
  onRetry,
  isSearching,
  elapsedMs,
  searchEngine,
  searchError,
  queryWarning,
  activeInDays,
  onActiveInChange,
  sortBy: controlledSortBy,
  onSortChange,
  refineKeyword: controlledRefineKeyword,
  onRefineKeywordChange,
  onModifySearch,
  onOpenSaveSearch,
  onSwitchToNvite,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  savedProfileIds,
  onToggleSaveProfile,
  onAddSelectedToSaved,
  onViewProfile,
  onOpenPipeline,
  activeFilterCount = 0,
  filterImpacts = [],
  isCheckingImpacts = false,
  onCheckFilterImpacts,
  onRemoveFilter,
  savedReviewPositions = [],
  onResumeReviewPosition,
  highlightTerms,
}: ResdexResultsViewProps) {
  // Left Filters Sidebar state
  const [hideSavedProfiles, setHideSavedProfiles] = useState(false);
  const [premiumInstituteOnly, setPremiumInstituteOnly] = useState(false);
  const [verifiedSkillsOnly, setVerifiedSkillsOnly] = useState(false);
  const [openFilter, setOpenFilter] = useState<Record<string, boolean>>({
    keywords: false,
    location: false,
    experience: false,
    salary: false,
    designation: false,
  });
  const [localRefineKeyword, setLocalRefineKeyword] = useState("");
  const refineKeyword = controlledRefineKeyword ?? localRefineKeyword;
  const setRefineKeyword = (value: string) => {
    setLocalRefineKeyword(value);
    onRefineKeywordChange?.(value);
  };
  const [refineLocation, setRefineLocation] = useState("");
  const [refineDesignation, setRefineDesignation] = useState("");

  // Top controls
  const [localSortBy, setLocalSortBy] = useState<"relevance" | "active" | "modified">("relevance");
  const sortBy = controlledSortBy ?? localSortBy;
  const setSortBy = (next: "relevance" | "active" | "modified") => {
    setLocalSortBy(next);
    onSortChange?.(next);
  };
  const [perPage, setPerPage] = useState(40);
  const [page, setPage] = useState(1);

  // Per-card feedback state
  const [reminderNotice, setReminderNotice] = useState("");
  const [pipelineConflict, setPipelineConflict] = useState<{
    existing: ResdexCandidate[];
    fresh: ResdexCandidate[];
  } | null>(null);
  const [settledAnnouncement, setSettledAnnouncement] = useState("");
  const wasSearchingRef = useRef(true);

  const filteredCandidates = useMemo(() => {
    let list = [...candidates];
    if (hideSavedProfiles) {
      list = list.filter((c) => !savedProfileIds.has(c.id));
    }
    if (premiumInstituteOnly) {
      list = list.filter((c) =>
        typeof c.hasPremiumInstitute === "boolean"
          ? c.hasPremiumInstitute
          : /\b(iit|nit|iiit|bits|iim|stanford|mit|oxford)\b/i.test(
              `${extractEducationDisplay(c.educationJson)} ${c.summary}`,
            ),
      );
    }
    if (verifiedSkillsOnly) {
      list = list.filter(
        (c) => (c.skillsCount ?? c.skills.length) >= 3 || (c.atsScore ?? 0) >= 60,
      );
    }
    // When keyword refinement is delegated to the server (MC-003), avoid
    // filtering out cards whose matched skill was omitted from the 5-skill card summary.
    if (!onRefineKeywordChange && refineKeyword.trim()) {
      const k = refineKeyword.trim().toLowerCase();
      list = list.filter((c) =>
        matchesSearchQuery(k, [c.fullName, c.headline, c.summary, ...c.skills]),
      );
    }
    if (refineLocation.trim()) {
      const loc = refineLocation.trim().toLowerCase();
      list = list.filter((c) => matchesSearchLocation(loc, c.city, ""));
    }
    if (refineDesignation.trim()) {
      const desig = refineDesignation.trim().toLowerCase();
      list = list.filter((c) => c.headline.toLowerCase().includes(desig));
    }

    // When sorting is delegated to the server (MC-001), preserve server order across the full set.
    if (!onSortChange) {
      const toTs = (v?: string) => {
        if (!v) return 0;
        const ts = new Date(v).getTime();
        return Number.isFinite(ts) ? ts : 0;
      };
      if (sortBy === "relevance") {
        list.sort((a, b) => (b.matchScore ?? 0) - (a.matchScore ?? 0));
      } else if (sortBy === "active") {
        list.sort((a, b) => {
          const diff = toTs(b.updatedAt) - toTs(a.updatedAt);
          if (diff !== 0) return diff;
          return (b.matchScore ?? 0) - (a.matchScore ?? 0);
        });
      } else if (sortBy === "modified") {
        list.sort((a, b) => {
          const diff = toTs(b.updatedAt) - toTs(a.updatedAt);
          if (diff !== 0) return diff;
          return toTs(b.createdAt) - toTs(a.createdAt);
        });
      }
    }
    return list;
  }, [
    candidates,
    hideSavedProfiles,
    savedProfileIds,
    premiumInstituteOnly,
    verifiedSkillsOnly,
    refineKeyword,
    onRefineKeywordChange,
    refineLocation,
    refineDesignation,
    sortBy,
    onSortChange,
  ]);

  useEffect(() => {
    setPage(1);
  }, [
    candidates,
    hideSavedProfiles,
    premiumInstituteOnly,
    verifiedSkillsOnly,
    refineKeyword,
    refineLocation,
    refineDesignation,
    sortBy,
    perPage,
  ]);

  const settledCount = typeof totalResults === "number" ? totalResults : filteredCandidates.length;

  useEffect(() => {
    if (isSearching) {
      wasSearchingRef.current = true;
      return;
    }
    if (searchError) {
      wasSearchingRef.current = false;
      setSettledAnnouncement("");
      return;
    }
    if (wasSearchingRef.current) {
      wasSearchingRef.current = false;
      const noun = settledCount === 1 ? "profile" : "profiles";
      const label = queryLabel || "all candidates";
      setSettledAnnouncement(`Found ${settledCount} matching ${noun} for ${label}.`);
    }
  }, [isSearching, searchError, settledCount, queryLabel]);

  const totalPages = Math.max(1, Math.ceil(filteredCandidates.length / perPage));
  const safePage = Math.min(page, totalPages);
  const paginated = filteredCandidates.slice((safePage - 1) * perPage, safePage * perPage);
  const visibleIds = paginated.map((c) => c.id);
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));

  return (
    <div className="space-y-4">
      {/* Top Resdex Summary Bar: AI found X profiles + Modify + Save Search */}
      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
        data-testid="search-results-announcement"
      >
        {settledAnnouncement}
      </span>
      <Card className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
          <Sparkles className="h-4 w-4 shrink-0 text-[#0369A1]" />
          <span className="text-[var(--muted)]">AI found</span>
          <strong className="text-[var(--ink)]">{typeof totalResults === "number" ? totalResults : filteredCandidates.length}</strong>
          <span className="text-[var(--muted)]">profiles for</span>
          <strong className="text-[var(--ink)]">{queryLabel || "all candidates"}</strong>
          <button
            type="button"
            onClick={onModifySearch}
            className="ml-2 whitespace-nowrap text-xs font-semibold text-[#0369A1] hover:underline"
          >
            Modify
          </button>
          <span
            className="ml-2 inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-[var(--muted)]"
            data-testid="search-result-counts"
          >
            <strong className="text-[var(--ink)]">{filteredCandidates.length}</strong> visible
            <span aria-hidden="true">·</span>
            <strong className="text-[var(--ink)]">{candidates.length}</strong> loaded
            <span aria-hidden="true">·</span>
            <strong className="text-[var(--ink)]">{typeof totalResults === "number" ? totalResults : filteredCandidates.length}</strong> total
          </span>
        </div>

        <Button
          variant="secondary"
          className="shrink-0 whitespace-nowrap px-4 py-2 text-xs"
          onClick={onOpenSaveSearch}
        >
          Save Search
        </Button>
      </Card>

      {reminderNotice && (
        <div className="flex items-center justify-between rounded-xl border border-[#0369A1]/30 bg-[#E0F2FE]/60 px-4 py-2.5 text-xs font-medium text-[#0369A1]">
          <span>{reminderNotice}</span>
          <button type="button" onClick={() => setReminderNotice("")} className="underline">
            Dismiss
          </button>
        </div>
      )}

      {savedReviewPositions.length > 0 && onResumeReviewPosition && (
        <div
          className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-xs"
          data-testid="resume-review-bar"
        >
          <span className="font-semibold text-[var(--muted)]">Resume review:</span>
          {savedReviewPositions.map((pos) => (
            <button
              key={pos.jobId || "general"}
              type="button"
              onClick={() => onResumeReviewPosition(pos)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#0369A1]/30 bg-[#E0F2FE]/50 px-2.5 py-1 font-medium text-[#0369A1] hover:bg-[#E0F2FE]"
            >
              <span className="max-w-[140px] truncate font-semibold">{pos.jobTitle}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">#{pos.index + 1}</span>
              <span className="max-w-[120px] truncate text-[var(--ink)]">{pos.candidateName}</span>
            </button>
          ))}
        </div>
      )}

      {/* 12-Col Split: Left 3-Col Filters + Right 9-Col Results */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT SIDEBAR: Filters */}
        <Card className="h-fit space-y-4 p-5 lg:col-span-3">
          <label className="flex cursor-pointer items-start gap-2.5 border-b border-[var(--border)] pb-3.5 text-xs font-medium leading-snug text-[var(--ink)]">
            <input
              type="checkbox"
              checked={hideSavedProfiles}
              onChange={(e) => setHideSavedProfiles(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border)] accent-[#0369A1]"
            />
            <span>Hide Profiles (saved)</span>
          </label>

          <div className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
            <SlidersHorizontal className="h-4 w-4 shrink-0 text-[#0369A1]" />
            <span>Filters</span>
          </div>

          <div className="space-y-3 border-b border-[var(--border)] pb-3.5">
            <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-snug text-[var(--ink)]">
              <input
                type="checkbox"
                checked={premiumInstituteOnly}
                onChange={(e) => setPremiumInstituteOnly(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border)] accent-[#0369A1]"
              />
              <span>Premium Institute Candidates</span>
            </label>
            <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-snug text-[var(--ink)]">
              <input
                type="checkbox"
                checked={verifiedSkillsOnly}
                onChange={(e) => setVerifiedSkillsOnly(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 rounded border-[var(--border)] accent-[#0369A1]"
              />
              <span>3+ listed skills or résumé score of 60+</span>
            </label>
          </div>

          {/* Filter Accordions */}
          <div className="divide-y divide-[var(--border)]">
            {[
              {
                key: "keywords",
                label: "Keywords",
                content: (
                  <Input
                    value={refineKeyword}
                    onChange={(e) => setRefineKeyword(e.target.value)}
                    placeholder="Filter within results..."
                  />
                ),
              },
              {
                key: "location",
                label: "Location",
                content: (
                  <Input
                    value={refineLocation}
                    onChange={(e) => setRefineLocation(e.target.value)}
                    placeholder="e.g. Hyderabad, Bengaluru"
                  />
                ),
              },
              {
                key: "designation",
                label: "Current designation",
                content: (
                  <Input
                    value={refineDesignation}
                    onChange={(e) => setRefineDesignation(e.target.value)}
                    placeholder="e.g. Full-Stack, Java"
                  />
                ),
              },
            ].map((sec) => (
              <div key={sec.key} className="py-2.5 first:pt-0 last:pb-0">
                <button
                  type="button"
                  onClick={() =>
                    setOpenFilter((prev) => ({ ...prev, [sec.key]: !prev[sec.key] }))
                  }
                  className="flex w-full items-center justify-between text-left text-xs font-semibold text-[var(--ink)]"
                >
                  <span>{sec.label}</span>
                  {openFilter[sec.key] ? (
                    <ChevronUp className="h-3.5 w-3.5 text-[var(--muted)]" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-[var(--muted)]" />
                  )}
                </button>
                {openFilter[sec.key] && <div className="mt-2">{sec.content}</div>}
              </div>
            ))}
          </div>

          {onCheckFilterImpacts && activeFilterCount > 0 && (
            <div className="space-y-2 border-t border-[var(--border)] pt-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--ink)]">Filter recovery</span>
                <button
                  type="button"
                  disabled={isCheckingImpacts || isSearching}
                  onClick={onCheckFilterImpacts}
                  className="text-[11px] font-semibold text-[#0369A1] hover:underline disabled:opacity-50"
                >
                  {isCheckingImpacts ? "Checking..." : "Check impact"}
                </button>
              </div>
              {filterImpacts.length > 0 && (
                <ul className="space-y-1.5" data-testid="filter-impact-list">
                  {filterImpacts.map((imp) => (
                    <li
                      key={imp.key}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--canvas)] px-2.5 py-1.5 text-[11px]"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[var(--ink)]">{imp.label}</p>
                        <p className="tabular-nums text-[var(--muted)]">
                          {imp.recovered > 0
                            ? `+${imp.recovered} matches (${imp.predictedTotal} total)`
                            : `No extra matches (${imp.predictedTotal} total)`}
                        </p>
                      </div>
                      {onRemoveFilter && (
                        <button
                          type="button"
                          onClick={() => onRemoveFilter(imp.key)}
                          className="shrink-0 font-semibold text-[#0369A1] hover:underline"
                        >
                          Remove
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </Card>

        {/* RIGHT RESULTS AREA */}
        <div className="min-w-0 space-y-3.5 lg:col-span-9">
          {/* Controls Row: Active in | Sort by | Show | Page X of Y */}
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-1 text-xs">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="shrink-0 whitespace-nowrap font-medium text-[var(--muted)]">
                Active in
              </span>
              <select
                value={activeInDays}
                onChange={(e) => onActiveInChange(e.target.value)}
                aria-label="Active in"
                className="h-8 w-auto cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-0 pl-2.5 pr-7 text-xs font-medium leading-8 text-[var(--ink)] outline-none transition-colors focus:border-[var(--primary)]"
              >
                <option value="1">1 day</option>
                <option value="7">7 days</option>
                <option value="15">15 days</option>
                <option value="30">1 month</option>
                <option value="90">3 months</option>
                <option value="180">6 months</option>
                <option value="365">1 year</option>
                <option value="all">All</option>
              </select>
              {!isSearching && !searchError && typeof elapsedMs === "number" && elapsedMs > 0 && (
                <span className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-[11px] font-medium tabular-nums text-[var(--muted)]">
                  {elapsedMs} ms
                </span>
              )}
              {!isSearching && !searchError && searchEngine && (
                <span
                  className="shrink-0 whitespace-nowrap rounded-full border border-[var(--border)] bg-[var(--primary-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--primary)]"
                  title="Search backend that served this query"
                >
                  {searchEngine === "opensearch" ? "OpenSearch" : "PostgreSQL"}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2">
                <span className="shrink-0 whitespace-nowrap text-[var(--muted)]">Sort by:</span>
                <select
                  value={sortBy}
                  onChange={(e) =>
                    setSortBy(e.target.value as "relevance" | "active" | "modified")
                  }
                  aria-label="Sort by"
                  className="h-8 w-auto cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-0 pl-2.5 pr-7 text-xs font-medium leading-8 text-[var(--ink)] outline-none transition-colors focus:border-[var(--primary)]"
                >
                  <option value="relevance">Relevance</option>
                  <option value="active">Active</option>
                  <option value="modified">Modified</option>
                </select>
              </div>

              <div className="flex items-center gap-2">
                <span className="shrink-0 whitespace-nowrap text-[var(--muted)]">Show</span>
                <select
                  value={String(perPage)}
                  onChange={(e) => {
                    setPerPage(Number(e.target.value));
                    setPage(1);
                  }}
                  aria-label="Results per page"
                  className="h-8 w-auto cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-0 pl-2.5 pr-7 text-xs font-medium leading-8 text-[var(--ink)] outline-none transition-colors focus:border-[var(--primary)]"
                >
                  <option value="20">20</option>
                  <option value="40">40</option>
                  <option value="60">60</option>
                </select>
              </div>

              <div className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[var(--muted)]">
                <span>
                  Page {safePage} of {totalPages}
                  {hasMore ? ` (${candidates.length} of ${totalResults})` : ""}
                </span>
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded-md p-1.5 hover:bg-[var(--surface)] disabled:opacity-40"
                  aria-label="Previous page"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded-md p-1.5 hover:bg-[var(--surface)] disabled:opacity-40"
                  aria-label="Next page"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {/* Bulk Action Toolbar */}
          <Card className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2 font-semibold text-[var(--ink)]">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={() => onToggleSelectAll(visibleIds)}
                  className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                />
                <span>Select all</span>
              </label>

              <button
                type="button"
                onClick={() => {
                  const selected = filteredCandidates.filter((c) => selectedIds.has(c.id));
                  if (selected.length === 0) return;
                  const existing = selected.filter((c) => c.inOrgPipeline);
                  const fresh = selected.filter((c) => !c.inOrgPipeline);
                  if (existing.length > 0) {
                    setPipelineConflict({ existing, fresh });
                    return;
                  }
                  onAddSelectedToSaved(selected);
                }}
                className="font-medium text-[var(--ink)] hover:text-[#0369A1]"
              >
                + Add to Saved
              </button>

              <button
                type="button"
                onClick={() =>
                  setReminderNotice(
                    selectedIds.size > 0
                      ? `Follow-up reminder set for ${selectedIds.size} selected candidate(s).`
                      : "Select one or more candidates to set a follow-up reminder.",
                  )
                }
                className="font-medium text-[var(--ink)] hover:text-[#0369A1]"
              >
                Set reminder
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <span className="text-[var(--muted)]">Want to email candidates?</span>
              <button
                type="button"
                onClick={onSwitchToNvite}
                className="font-semibold text-[#0369A1] hover:underline"
              >
                Switch to NVite
              </button>
            </div>
          </Card>

          {pipelineConflict && (
            <div
              role="alert"
              data-testid="pipeline-conflict-banner"
              className="space-y-2.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="font-semibold">
                  {pipelineConflict.existing.length} selected candidate
                  {pipelineConflict.existing.length === 1 ? " is" : "s are"} already in your pipeline:
                </p>
                <button
                  type="button"
                  onClick={() => setPipelineConflict(null)}
                  className="font-semibold underline"
                >
                  Dismiss
                </button>
              </div>
              <ul className="flex flex-wrap gap-2">
                {pipelineConflict.existing.map((c) => (
                  <li
                    key={c.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-white px-2.5 py-1 text-[11px]"
                  >
                    <span className="font-semibold text-[var(--ink)]">{c.fullName}</span>
                    {c.stage && <Badge tone="neutral">{c.stage}</Badge>}
                    {onOpenPipeline && (
                      <button
                        type="button"
                        onClick={() => onOpenPipeline(c)}
                        className="font-semibold text-[#0369A1] hover:underline"
                      >
                        Open pipeline
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {pipelineConflict.fresh.length > 0 && (
                  <Button
                    variant="secondary"
                    className="px-3 py-1 text-xs"
                    onClick={() => {
                      onAddSelectedToSaved(pipelineConflict.fresh);
                      setPipelineConflict(null);
                    }}
                  >
                    Add only {pipelineConflict.fresh.length} new candidate
                    {pipelineConflict.fresh.length === 1 ? "" : "s"}
                  </Button>
                )}
                <button
                  type="button"
                  onClick={() => setPipelineConflict(null)}
                  className="px-2 py-1 text-xs font-medium text-amber-900 hover:underline"
                >
                  Skip adding
                </button>
              </div>
            </div>
          )}

          {queryWarning && !searchError && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
              {queryWarning}
            </div>
          )}

          {searchError && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
              <span>{searchError}</span>
              {onRetry && (
                <Button variant="secondary" className="px-3 py-1 text-xs" onClick={onRetry}>
                  Retry
                </Button>
              )}
            </div>
          )}

          {/* Results List */}
          {isSearching ? (
            <Card className="p-8 text-center text-sm text-[var(--muted)]">
              Searching candidate database...
            </Card>
          ) : searchError && paginated.length === 0 ? null : paginated.length === 0 ? (
            <EmptyState
              icon={<Search className="h-6 w-6" />}
              title="No matching candidates found"
              description="Try modifying your search keywords, relaxing experience or salary filters, or expanding 'Active in'."
              action={
                <Button variant="secondary" onClick={onModifySearch}>
                  Modify Search
                </Button>
              }
            />
          ) : (
            <div className="space-y-2.5">
              {paginated.map((candidate) => {
                const isSelected = selectedIds.has(candidate.id);
                const isSaved = savedProfileIds.has(candidate.id);
                const exp = extractExpDisplay(candidate);
                const roleLabel = candidate.currentRole || exp.currentRole || candidate.headline;
                const yearsLabel =
                  candidate.yearsLabel && candidate.yearsLabel !== "N/A"
                    ? candidate.yearsLabel
                    : exp.yearsLabel !== "N/A"
                      ? exp.yearsLabel
                      : "";
                const visibleSkills = candidate.skills.slice(0, 5);
                const totalSkills = candidate.skillsCount ?? candidate.skills.length;
                const extraSkills = Math.max(0, totalSkills - visibleSkills.length);

                return (
                  <Card
                    key={candidate.id}
                    data-candidate-card-id={candidate.id}
                    className={`transition-colors hover:border-[#0369A1]/40 ${
                      isSelected ? "border-[#0369A1] bg-[#E0F2FE]/15" : ""
                    }`}
                  >
                    <div className="flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5">
                      {/* Left: Brief scannable summary (6 fields) */}
                      <div className="flex min-w-0 flex-1 items-start gap-3">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => onToggleSelect(candidate.id)}
                          aria-label={`Select ${candidate.fullName}`}
                          className="mt-2 h-4 w-4 shrink-0 rounded border-[var(--border)] accent-[#0369A1]"
                        />
                        <Avatar name={candidate.fullName} size="sm" />

                        <div className="min-w-0 flex-1 space-y-1">
                          {/* Row 1: Name + key badges */}
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onViewProfile(candidate, "overview")}
                              className="truncate text-left text-sm font-bold text-[#0369A1] hover:underline"
                            >
                              {candidate.fullName}
                            </button>
                            {candidate.hasResume && (
                              <Badge tone="blue">
                                <FileText className="h-3 w-3" />
                                CV
                              </Badge>
                            )}
                            {candidate.matchScore !== null && (
                              <Badge tone="green">
                                {candidate.scoreBasis?.startsWith("Application match") ? "Match" : "ATS"}{" "}
                                {candidate.matchScore}%
                              </Badge>
                            )}
                            {candidate.inOrgPipeline && candidate.stage && (
                              onOpenPipeline ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenPipeline(candidate)}
                                  title="Open candidate in pipeline"
                                  className="inline-flex items-center hover:opacity-80"
                                >
                                  <Badge tone="neutral">{candidate.stage} · In pipeline</Badge>
                                </button>
                              ) : (
                                <Badge tone="neutral">{candidate.stage}</Badge>
                              )
                            )}
                          </div>

                          {/* Row 2: 1-line role/headline */}
                          <p className="truncate text-xs font-medium text-[var(--ink)]">
                            <HighlightText text={roleLabel} terms={highlightTerms} />
                          </p>

                          {/* Row 3: Compact meta line */}
                          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-0.5 text-[11.5px] text-[var(--muted)]">
                            {yearsLabel && (
                              <span className="inline-flex items-center gap-1">
                                <Briefcase className="h-3 w-3" />
                                {yearsLabel}
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3" />
                              {candidate.city || "Location not set"}
                            </span>
                            {candidate.currentCtc && (
                              <span className="inline-flex items-center gap-1">
                                <IndianRupee className="h-3 w-3" />
                                {candidate.currentCtc}
                              </span>
                            )}
                          </div>

                          {/* Row 4: 1-line brief description */}
                          {candidate.summary && (
                            <p className="line-clamp-1 text-xs text-[var(--muted)]">
                              <HighlightText text={candidate.summary} terms={highlightTerms} />
                            </p>
                          )}

                          {/* Row 5: Top 5 skills + "+N more" */}
                          {visibleSkills.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              {visibleSkills.map((skill) => (
                                <span
                                  key={skill}
                                  className="rounded-md border border-[var(--border)] bg-[var(--canvas)] px-2 py-0.5 text-[11px] font-medium text-[var(--ink)]"
                                >
                                  <HighlightText text={skill} terms={highlightTerms} />
                                </span>
                              ))}
                              {extraSkills > 0 && (
                                <button
                                  type="button"
                                  onClick={() => onViewProfile(candidate, "overview")}
                                  className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-[#0369A1] hover:bg-[#E0F2FE]/60"
                                >
                                  +{extraSkills} more
                                </button>
                              )}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Right: 2 primary actions (+ direct Resume jump) */}
                      <div className="flex shrink-0 items-center gap-2 pl-7 sm:pl-0">
                        <Button
                          variant="secondary"
                          className="h-8 whitespace-nowrap px-3 text-xs"
                          onClick={() => onViewProfile(candidate, "overview")}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View Profile
                        </Button>
                        {candidate.hasResume && candidate.defaultResumeId && (
                          <button
                            type="button"
                            onClick={() => onViewProfile(candidate, "resume")}
                            title="View resume"
                            aria-label={`View resume for ${candidate.fullName}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] text-[#0369A1] transition-colors hover:border-[#0369A1] hover:bg-[#E0F2FE]/40"
                          >
                            <FileText className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onToggleSaveProfile(candidate)}
                          title={isSaved ? "Saved" : "Save profile"}
                          aria-label={isSaved ? `Remove ${candidate.fullName} from saved` : `Save ${candidate.fullName}`}
                          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-colors ${
                            isSaved
                              ? "border-[#0369A1] bg-[#E0F2FE]/50 text-[#0369A1]"
                              : "border-[var(--border-strong)] bg-[var(--surface)] text-[var(--muted)] hover:border-[#0369A1] hover:text-[#0369A1]"
                          }`}
                        >
                          {isSaved ? (
                            <BookmarkCheck className="h-3.5 w-3.5" />
                          ) : (
                            <Bookmark className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </Card>
                );
              })}

              {hasMore && onLoadMore && (
                <div className="flex flex-col items-center gap-2 pt-2">
                  <p className="text-xs text-[var(--muted)]">
                    Showing {candidates.length} of {typeof totalResults === "number" ? totalResults : candidates.length} candidates
                  </p>
                  <Button
                    variant="secondary"
                    disabled={isLoadingMore}
                    onClick={onLoadMore}
                  >
                    {isLoadingMore ? "Loading more..." : "Load more candidates"}
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

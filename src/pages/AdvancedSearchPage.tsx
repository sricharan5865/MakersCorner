import { apiClient, fetchWithTimeout } from "../lib/apiClient";
import { usePortalResource } from "../context/portalResources";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  FileText,
  GraduationCap,
  Mail,
  MapPin,
  MessageSquare,
  Plus,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { Avatar, Badge, Button, Card, EmptyState, Input, Modal, Select } from "../components/ui";
import {
  ResdexResultsView,
  type FilterImpactItem,
  type SavedReviewPosition,
} from "../components/ResdexResultsView";
import { CandidateDetailDrawer, type CandidateDrawerSummary } from "../components/CandidateDetailDrawer";
import { useAuth } from "../context/AuthContext";
import { useAppState } from "../context/AppStateContext";
import { getToken } from "../lib/authToken";

type ActiveTab = "search" | "nvite";
type SearchInScope = "entire_resume" | "headline" | "skills" | "experience";
type QualMode = "any" | "specific" | "none";

interface SearchFormState {
  keywords: string;
  booleanMode: boolean;
  mandatory: boolean;
  searchIn: SearchInScope;
  showExcludeKeywords: boolean;
  excludeKeywords: string;
  showItSkills: boolean;
  itSkills: string;
  exactSkill: boolean;
  minExp: string;
  maxExp: string;
  location: string;
  includeRelocate: boolean;
  showExcludeLocation: boolean;
  excludeLocation: string;
  minSalary: string;
  maxSalary: string;
  includeNoSalary: boolean;
  // Employment Details
  department: string;
  industry: string;
  company: string;
  companyScope: "current" | "previous" | "any";
  showExcludeCompany: boolean;
  excludeCompany: string;
  designation: string;
  designationBoolean: boolean;
  designationScope: "current" | "previous" | "any";
  noticePeriods: string[];
  // Education Details
  ugMode: QualMode;
  ugSpecific: string;
  pgMode: QualMode;
  pgSpecific: string;
  showPpg: boolean;
  ppgSpecific: string;
  // Diversity Hiring
  gender: "all" | "male" | "female";
  careerBreak: boolean;
  differentlyAbled: string;
  defence: string;
  // Additional Details
  candidateCategory: string;
  minAge: string;
  maxAge: string;
  jobType: string;
  employmentType: string;
  workPermit: string;
  displayShow: "all" | "new" | "modified";
  verifiedMobile: boolean;
  verifiedEmail: boolean;
  onlyWithResume: boolean;
  assessmentBacked: boolean;
  activeInDays: string;
}

interface StoredSearchItem {
  id: string;
  name?: string;
  summary: string;
  form: SearchFormState;
  createdAt: string;
}

interface SearchCandidate {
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
  assessmentBacked?: boolean;
  assessmentCount?: number;
  assessmentEvidence?: Array<{
    submissionId: string;
    assessmentId: string | null;
    title: string;
    type: string;
    status: string;
    score: number | null;
    passed: boolean | null;
    submittedAt: string | null;
  }>;
  stage: string | null;
  matchScore: number | null;
  scoreBasis?: string;
  inOrgPipeline: boolean;
  updatedAt: string;
}

const DEFAULT_FORM: SearchFormState = {
  keywords: "",
  booleanMode: false,
  mandatory: false,
  searchIn: "entire_resume",
  showExcludeKeywords: false,
  excludeKeywords: "",
  showItSkills: false,
  itSkills: "",
  exactSkill: false,
  minExp: "",
  maxExp: "",
  location: "",
  includeRelocate: false,
  showExcludeLocation: false,
  excludeLocation: "",
  minSalary: "",
  maxSalary: "",
  includeNoSalary: false,
  department: "",
  industry: "",
  company: "",
  companyScope: "current",
  showExcludeCompany: false,
  excludeCompany: "",
  designation: "",
  designationBoolean: false,
  designationScope: "current",
  noticePeriods: ["Any"],
  ugMode: "any",
  ugSpecific: "",
  pgMode: "any",
  pgSpecific: "",
  showPpg: false,
  ppgSpecific: "",
  gender: "all",
  careerBreak: false,
  differentlyAbled: "Any",
  defence: "Any",
  candidateCategory: "",
  minAge: "",
  maxAge: "",
  jobType: "",
  employmentType: "",
  workPermit: "",
  displayShow: "all",
  verifiedMobile: false,
  verifiedEmail: false,
  onlyWithResume: false,
  assessmentBacked: false,
  activeInDays: "180",
};

const ACTIVE_IN_OPTIONS = [
  { label: "1 day", value: "1" },
  { label: "7 days", value: "7" },
  { label: "15 days", value: "15" },
  { label: "1 month", value: "30" },
  { label: "3 months", value: "90" },
  { label: "6 months", value: "180" },
  { label: "1 year", value: "365" },
  { label: "All", value: "all" },
];

const NOTICE_PERIOD_PILLS = [
  "Any",
  "0 - 15 days",
  "1 month",
  "2 months",
  "3 months",
  "More than 3 months",
  "Currently serving notice period",
];

const DIFFERENTLY_ABLED_PRIMARY = [
  "Any",
  "Blindness",
  "Low Vision",
  "Hearing Impairment",
  "Speech and Language Disability",
  "Locomotor Disability",
];

const DIFFERENTLY_ABLED_MORE = [
  "Cerebral Palsy",
  "Dwarfism",
  "Muscular Dystrophy",
  "Acid Attack Victims",
  "Leprosy Cured",
  "Mental Illness",
  "Autism Spectrum Disorder",
  "Intellectual Disability",
  "Specific Learning Disabilities",
  "Multiple Disabilities",
  "Hemophilia",
  "Thalassemia",
  "Sickle Cell Disease",
  "Parkinson's Disease",
  "Multiple Sclerosis",
  "Chronic Neurological Conditions",
  "Deafblindness",
];

const DEFENCE_PILLS = [
  "Any",
  "Army",
  "Navy",
  "Air Force",
  "Other Paramilitary Forces",
];

const EXP_SUGGESTIONS = Array.from({ length: 32 }, (_, i) => String(i));
const SALARY_SUGGESTIONS = [
  "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "12", "14", "15", "18", "20", "22", "25",
  "30", "35", "40", "45", "50", "60", "75", "100",
];
const LOCATION_SUGGESTIONS = [
  "Hyderabad",
  "Bengaluru",
  "Mumbai",
  "Pune",
  "Chennai",
  "Delhi NCR",
  "Remote",
  "UAE",
  "USA",
  "India",
];

function buildSearchSummary(form: SearchFormState): string {
  const parts: string[] = [];
  if (form.keywords.trim()) parts.push(form.keywords.trim());
  if (form.itSkills.trim()) parts.push(`IT: ${form.itSkills.trim()}`);
  if (form.minExp || form.maxExp) {
    if (form.minExp && form.maxExp) parts.push(`${form.minExp}-${form.maxExp} years`);
    else if (form.minExp) parts.push(`>=${form.minExp} years`);
    else parts.push(`<=${form.maxExp} years`);
  }
  if (form.location.trim()) parts.push(form.location.trim());
  if (form.designation.trim()) parts.push(form.designation.trim());
  if (form.minSalary || form.maxSalary) {
    parts.push(`${form.minSalary || "0"}-${form.maxSalary || "Any"} Lacs`);
  }
  return parts.length > 0 ? parts.join(" | ") : "All discoverable candidates";
}

function formatUpdatedLabel(iso: string): string {
  const diffMs = Date.now() - new Date(iso).getTime();
  const days = Math.max(0, Math.floor(diffMs / 86400000));
  if (days === 0) return "Active today";
  if (days === 1) return "Active 1d ago";
  if (days < 30) return `Active ${days}d ago`;
  const months = Math.floor(days / 30);
  return `Active ${months}mo ago`;
}

function validateBooleanParenthesesClient(input: string): {
  valid: boolean;
  error: string | null;
  offendingIndex: number | null;
  offendingChar: "(" | ")" | null;
} {
  const stack: number[] = [];
  let inQuotes = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) continue;
    if (ch === "(") {
      stack.push(i);
    } else if (ch === ")") {
      if (stack.length === 0) {
        return {
          valid: false,
          error: `Unmatched closing parenthesis ")" at position ${i + 1}.`,
          offendingIndex: i,
          offendingChar: ")",
        };
      }
      stack.pop();
    }
  }
  if (stack.length > 0) {
    const idx = stack[stack.length - 1];
    return {
      valid: false,
      error: `Unclosed opening parenthesis "(" at position ${idx + 1}.`,
      offendingIndex: idx,
      offendingChar: "(",
    };
  }
  return { valid: true, error: null, offendingIndex: null, offendingChar: null };
}

interface ActiveFilterDescriptor {
  key: string;
  label: string;
  reset: Partial<SearchFormState>;
}

function getActiveFiltersList(activeForm: SearchFormState): ActiveFilterDescriptor[] {
  const list: ActiveFilterDescriptor[] = [];
  if (activeForm.keywords.trim()) {
    list.push({
      key: "keywords",
      label: `Keywords: ${activeForm.keywords.trim().slice(0, 22)}`,
      reset: { keywords: "" },
    });
  }
  if (activeForm.excludeKeywords.trim()) {
    list.push({
      key: "excludeKeywords",
      label: `Exclude: ${activeForm.excludeKeywords.trim().slice(0, 20)}`,
      reset: { excludeKeywords: "", showExcludeKeywords: false },
    });
  }
  if (activeForm.itSkills.trim()) {
    list.push({
      key: "itSkills",
      label: `IT Skills: ${activeForm.itSkills.trim().slice(0, 20)}`,
      reset: { itSkills: "", showItSkills: false },
    });
  }
  if (activeForm.minExp.trim()) {
    list.push({
      key: "minExp",
      label: `Min exp: ${activeForm.minExp.trim()}y`,
      reset: { minExp: "" },
    });
  }
  if (activeForm.maxExp.trim()) {
    list.push({
      key: "maxExp",
      label: `Max exp: ${activeForm.maxExp.trim()}y`,
      reset: { maxExp: "" },
    });
  }
  if (activeForm.location.trim()) {
    list.push({
      key: "location",
      label: `Location: ${activeForm.location.trim().slice(0, 20)}`,
      reset: { location: "" },
    });
  }
  if (activeForm.excludeLocation.trim()) {
    list.push({
      key: "excludeLocation",
      label: `Exclude loc: ${activeForm.excludeLocation.trim().slice(0, 18)}`,
      reset: { excludeLocation: "", showExcludeLocation: false },
    });
  }
  if (activeForm.minSalary.trim()) {
    list.push({
      key: "minSalary",
      label: `Min salary: ${activeForm.minSalary.trim()}L`,
      reset: { minSalary: "" },
    });
  }
  if (activeForm.maxSalary.trim()) {
    list.push({
      key: "maxSalary",
      label: `Max salary: ${activeForm.maxSalary.trim()}L`,
      reset: { maxSalary: "" },
    });
  }
  if (activeForm.designation.trim()) {
    list.push({
      key: "designation",
      label: `Designation: ${activeForm.designation.trim().slice(0, 18)}`,
      reset: { designation: "" },
    });
  }
  if (activeForm.company.trim()) {
    list.push({
      key: "company",
      label: `Company: ${activeForm.company.trim().slice(0, 18)}`,
      reset: { company: "" },
    });
  }
  if (activeForm.noticePeriods.length > 0 && !activeForm.noticePeriods.includes("Any")) {
    list.push({
      key: "noticePeriods",
      label: `Notice: ${activeForm.noticePeriods.join(", ").slice(0, 18)}`,
      reset: { noticePeriods: ["Any"] },
    });
  }
  if (activeForm.onlyWithResume) {
    list.push({
      key: "onlyWithResume",
      label: "Attached resume only",
      reset: { onlyWithResume: false },
    });
  }
  if (activeForm.assessmentBacked) {
    list.push({
      key: "assessmentBacked",
      label: "Assessment-backed only",
      reset: { assessmentBacked: false },
    });
  }
  if (activeForm.activeInDays !== "all") {
    list.push({
      key: "activeInDays",
      label: `Active in ${activeForm.activeInDays}d`,
      reset: { activeInDays: "all" },
    });
  }
  return list;
}

function buildSearchParams(
  activeForm: SearchFormState,
  opts: {
    sortBy?: "relevance" | "active" | "modified";
    refineKeyword?: string;
    limit?: number;
    offset?: number;
    cursor?: string | null;
  } = {},
): URLSearchParams {
  const params = new URLSearchParams();
  if (activeForm.keywords.trim()) params.set("q", activeForm.keywords.trim());
  params.set("booleanMode", activeForm.booleanMode ? "1" : "0");
  params.set("mandatory", activeForm.mandatory ? "1" : "0");
  params.set("searchIn", activeForm.searchIn);
  if (activeForm.excludeKeywords.trim()) params.set("exclude", activeForm.excludeKeywords.trim());
  if (activeForm.itSkills.trim()) params.set("itSkills", activeForm.itSkills.trim());
  if (activeForm.exactSkill) params.set("exactSkill", "1");
  if (opts.refineKeyword?.trim()) params.set("refineKeyword", opts.refineKeyword.trim());
  params.set("sortBy", opts.sortBy ?? "relevance");
  if (activeForm.minExp.trim()) params.set("minExp", activeForm.minExp.trim());
  if (activeForm.maxExp.trim()) params.set("maxExp", activeForm.maxExp.trim());
  if (activeForm.location.trim()) params.set("location", activeForm.location.trim());
  params.set("includeRelocate", activeForm.includeRelocate ? "1" : "0");
  if (activeForm.excludeLocation.trim()) params.set("excludeLocation", activeForm.excludeLocation.trim());
  if (activeForm.minSalary.trim()) params.set("minSalary", activeForm.minSalary.trim());
  if (activeForm.maxSalary.trim()) params.set("maxSalary", activeForm.maxSalary.trim());
  params.set("includeNoSalary", activeForm.includeNoSalary ? "1" : "0");

  // Employment Details
  if (activeForm.department.trim()) params.set("department", activeForm.department.trim());
  if (activeForm.industry.trim()) params.set("industry", activeForm.industry.trim());
  if (activeForm.company.trim()) params.set("company", activeForm.company.trim());
  if (activeForm.companyScope) params.set("companyScope", activeForm.companyScope);
  if (activeForm.excludeCompany.trim()) params.set("excludeCompany", activeForm.excludeCompany.trim());
  if (activeForm.designation.trim()) params.set("designation", activeForm.designation.trim());
  if (activeForm.designationScope) params.set("designationScope", activeForm.designationScope);
  params.set("designationBoolean", activeForm.designationBoolean ? "1" : "0");
  if (activeForm.noticePeriods.length > 0 && !activeForm.noticePeriods.includes("Any")) {
    params.set("noticePeriod", activeForm.noticePeriods.join(","));
  }

  // Education Details
  if (activeForm.ugMode === "none") params.set("ugQual", "none");
  else if (activeForm.ugMode === "specific" && activeForm.ugSpecific.trim()) {
    params.set("ugQual", activeForm.ugSpecific.trim());
  }
  if (activeForm.pgMode === "none") params.set("pgQual", "none");
  else if (activeForm.pgMode === "specific" && activeForm.pgSpecific.trim()) {
    params.set("pgQual", activeForm.pgSpecific.trim());
  }
  if (activeForm.ppgSpecific.trim()) params.set("ppgQual", activeForm.ppgSpecific.trim());

  // Diversity Hiring
  if (activeForm.gender !== "all") params.set("gender", activeForm.gender);
  if (activeForm.careerBreak) params.set("careerBreak", "1");
  if (activeForm.differentlyAbled !== "Any") {
    params.set("differentlyAbled", activeForm.differentlyAbled);
  }
  if (activeForm.defence !== "Any") params.set("defence", activeForm.defence);

  // Additional Details
  if (activeForm.candidateCategory.trim()) {
    params.set("candidateCategory", activeForm.candidateCategory.trim());
  }
  if (activeForm.minAge.trim()) params.set("minAge", activeForm.minAge.trim());
  if (activeForm.maxAge.trim()) params.set("maxAge", activeForm.maxAge.trim());
  if (activeForm.jobType.trim()) params.set("jobType", activeForm.jobType.trim());
  if (activeForm.employmentType.trim()) {
    params.set("employmentType", activeForm.employmentType.trim());
  }
  if (activeForm.workPermit.trim()) params.set("workPermit", activeForm.workPermit.trim());
  if (activeForm.displayShow !== "all") params.set("displayShow", activeForm.displayShow);
  if (activeForm.verifiedMobile) params.set("verifiedMobile", "1");
  if (activeForm.verifiedEmail) params.set("verifiedEmail", "1");
  if (activeForm.onlyWithResume) params.set("attachedResume", "1");
  if (activeForm.assessmentBacked) params.set("assessmentBacked", "1");

  if (activeForm.activeInDays !== "all") params.set("activeInDays", activeForm.activeInDays);
  params.set("limit", String(opts.limit ?? 40));
  params.set("offset", String(opts.offset ?? 0));
  if (opts.cursor) params.set("cursor", opts.cursor);
  return params;
}

function PillToggle({
  label,
  active,
  onClick,
}: {
  label: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
        active
          ? "border-[#0369A1] bg-[#E0F2FE] text-[#0369A1] font-semibold"
          : "border-[var(--border)] bg-[var(--surface)] text-[var(--ink)] hover:border-[#0369A1]/40"
      }`}
    >
      {label}
    </button>
  );
}

export function AdvancedSearchPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { user } = useAuth();

  const userKey = user?.id || user?.email || "guest";
  const recentStorageKey = `makerscorner.resdex.recent.${userKey}`;
  const savedStorageKey = `makerscorner.resdex.saved.${userKey}`;
  const savedProfilesKey = `makerscorner.resdex.profiles.${userKey}`;
  const reviewPositionsKey = `makerscorner.review_positions.${userKey}`;

  // Keyboard-navigable tabs ("search" | "nvite")
  const [activeTab, setActiveTab] = useState<ActiveTab>("search");
  const [focusedTab, setFocusedTab] = useState<ActiveTab>("search");
  const searchTabRef = useRef<HTMLButtonElement | null>(null);
  const nviteTabRef = useRef<HTMLButtonElement | null>(null);

  // Profiles saved for later (persist only IDs in localStorage; keep full candidate objects in memory)
  const [savedProfileIdList, setSavedProfileIdList] = useState<string[]>([]);
  const [savedProfiles, setSavedProfiles] = useState<SearchCandidate[]>([]);
  const [showSavedProfilesPanel, setShowSavedProfilesPanel] = useState(false);

  // Handle ?tab=saved (and ?tab=nvite) deep links from navigation
  const savedSectionRef = useRef<HTMLDivElement | null>(null);
  const highlightSaved = searchParams.get("tab") === "saved";
  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam === "nvite") {
      setActiveTab("nvite");
      setFocusedTab("nvite");
    } else if (tabParam === "saved") {
      setActiveTab("search");
      setFocusedTab("search");
      setShowAllSaved(true);
      requestAnimationFrame(() => {
        savedSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }, [searchParams]);

  // Search form state
  const [form, setForm] = useState<SearchFormState>(DEFAULT_FORM);
  const [showMoreDisability, setShowMoreDisability] = useState(false);
  const [openSections, setOpenSections] = useState<{
    employment: boolean;
    education: boolean;
    diversity: boolean;
    additional: boolean;
  }>({
    employment: false,
    education: false,
    diversity: false,
    additional: false,
  });

  // Recent & Saved searches (localStorage)
  const [recentSearches, setRecentSearches] = useState<StoredSearchItem[]>([]);
  const [savedSearches, setSavedSearches] = useState<StoredSearchItem[]>([]);
  const [showAllSaved, setShowAllSaved] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [saveSearchName, setSaveSearchName] = useState("");

  // MC-009: Filter impact predictions
  const [filterImpacts, setFilterImpacts] = useState<FilterImpactItem[]>([]);
  const [isCheckingImpacts, setIsCheckingImpacts] = useState(false);

  // MC-010: Compare two saved searches
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const [compareIdA, setCompareIdA] = useState("");
  const [compareIdB, setCompareIdB] = useState("");
  const [isComparing, setIsComparing] = useState(false);
  const [compareError, setCompareError] = useState("");
  const [compareResult, setCompareResult] = useState<{
    nameA: string;
    nameB: string;
    totalA: number;
    totalB: number;
    truncated: boolean;
    onlyA: SearchCandidate[];
    shared: SearchCandidate[];
    onlyB: SearchCandidate[];
  } | null>(null);

  // MC-017: Restore focus & scroll position after closing drawer
  const lastTriggerElRef = useRef<HTMLElement | null>(null);
  const lastTriggerCandidateIdRef = useRef<string | null>(null);
  const lastScrollYRef = useRef<number>(0);

  // MC-020: Per-requisition review positions
  const [activeReviewJobId, setActiveReviewJobId] = useState("");
  const [reviewPositions, setReviewPositions] = useState<Record<string, SavedReviewPosition>>({});

  // Live search results
  const [viewMode, setViewMode] = useState<"form" | "results">("form");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [searchEngine, setSearchEngine] = useState("");
  const [results, setResults] = useState<SearchCandidate[]>([]);
  const [totalResults, setTotalResults] = useState(0);
  const [hasMoreResults, setHasMoreResults] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<"relevance" | "active" | "modified">("relevance");
  const [refineKeyword, setRefineKeyword] = useState("");
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [settledQueryLabel, setSettledQueryLabel] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchErrorOffset, setSearchErrorOffset] = useState<number>(0);
  const [searchErrorCursor, setSearchErrorCursor] = useState<string | null>(null);
  const [queryWarning, setQueryWarning] = useState("");
  const [selectionNotice, setSelectionNotice] = useState("");
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [profileCandidate, setProfileCandidate] = useState<SearchCandidate | null>(null);
  const [drawerListSource, setDrawerListSource] = useState<"results" | "saved">("results");
  const [drawerInitialTab, setDrawerInitialTab] = useState<"overview" | "resume">("overview");
  const [drawerTab, setDrawerTab] = useState<"overview" | "resume">("overview");
  const [notesByCandidate, setNotesByCandidate] = useState<Record<string, string>>({});

  const activeDrawerList = drawerListSource === "saved" ? savedProfiles : results;
  const activeDrawerIndex = profileCandidate
    ? activeDrawerList.findIndex((item) => item.id === profileCandidate.id)
    : -1;
  const canStepPrev = activeDrawerIndex > 0;
  const canStepNext = activeDrawerIndex >= 0 && activeDrawerIndex < activeDrawerList.length - 1;
  const drawerPositionLabel =
    activeDrawerIndex >= 0 ? `${activeDrawerIndex + 1} / ${activeDrawerList.length}` : undefined;

  const keywordsInputRef = useRef<HTMLInputElement | null>(null);
  const activeSearchAbortRef = useRef<AbortController | null>(null);
  const searchRequestIdRef = useRef(0);
  const lastAttemptedFormRef = useRef<SearchFormState>(DEFAULT_FORM);
  const refineDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const booleanParenCheck = useMemo(
    () =>
      form.booleanMode && form.keywords.trim()
        ? validateBooleanParenthesesClient(form.keywords)
        : { valid: true, error: null, offendingIndex: null, offendingChar: null },
    [form.booleanMode, form.keywords],
  );

  const focusOffendingBracket = useCallback((index: number | null) => {
    if (index === null || !keywordsInputRef.current) return;
    keywordsInputRef.current.focus();
    keywordsInputRef.current.setSelectionRange(index, index + 1);
  }, []);

  useEffect(() => {
    return () => {
      activeSearchAbortRef.current?.abort();
      if (refineDebounceRef.current) clearTimeout(refineDebounceRef.current);
    };
  }, []);

  // Selection + Send NVite state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const selectedIdsRef = useRef(selectedIds);
  useEffect(() => {
    selectedIdsRef.current = selectedIds;
  }, [selectedIds]);
  const [nviteSubject, setNviteSubject] = useState(
    "Invitation to apply — Opportunity at our team",
  );
  const [nviteBody, setNviteBody] = useState(
    "Hi {{name}},\n\nYour profile stood out in our talent search. We would love to invite you to review this role and share your interest.\n\nBest regards,\nHiring Team",
  );
  const [nviteJobId, setNviteJobId] = useState<string>("");
  const [nviteChannel, setNviteChannel] = useState<"ALL" | "IN_APP" | "EMAIL" | "WHATSAPP">("ALL");
  const [nviteSending, setNviteSending] = useState(false);
  const [nviteStatus, setNviteStatus] = useState<{ type: "success" | "error"; text: string } | null>(
    null,
  );
  const [singleNviteCandidate, setSingleNviteCandidate] = useState<SearchCandidate | null>(null);

  const needsJobs =
    activeTab === "nvite" ||
    Boolean(singleNviteCandidate) ||
    Boolean(profileCandidate && drawerTab === "overview");
  const { searchPages } = useAppState();
  const [jobsList, setJobsList] = useState<{ id: string; title: string }[]>([]);
  const [jobLoadError, setJobLoadError] = useState("");
  usePortalResource("jobs", needsJobs, async signal => {
    const res = await apiClient<{ jobs: typeof jobsList }>("/api/jobs/options", { signal });
    if (signal.aborted) return false;
    setJobLoadError(res.error || "");
    if (!res.data) return false;
    setJobsList(res.data.jobs);
    return true;
  });

  const resultsRef = useRef<HTMLDivElement | null>(null);

  // Load recent, saved searches, and saved profile IDs (never PII) from localStorage
  useEffect(() => {
    try {
      const rawRecent = localStorage.getItem(recentStorageKey);
      setRecentSearches(rawRecent ? JSON.parse(rawRecent) : []);
      const rawSaved = localStorage.getItem(savedStorageKey);
      setSavedSearches(rawSaved ? JSON.parse(rawSaved) : []);
      const rawProfiles = localStorage.getItem(savedProfilesKey);
      const rawPositions = localStorage.getItem(reviewPositionsKey);
      if (rawPositions) {
        const parsedPos = JSON.parse(rawPositions) as unknown;
        if (parsedPos && typeof parsedPos === "object" && !Array.isArray(parsedPos)) {
          setReviewPositions(parsedPos as Record<string, SavedReviewPosition>);
        } else {
          setReviewPositions({});
        }
      } else {
        setReviewPositions({});
      }
      if (rawProfiles) {
        const parsed = JSON.parse(rawProfiles) as unknown;
        if (Array.isArray(parsed)) {
          const ids = parsed
            .map((entry) => {
              if (typeof entry === "string") return entry;
              if (entry && typeof entry === "object" && "id" in entry && typeof (entry as { id: unknown }).id === "string") {
                return (entry as { id: string }).id;
              }
              return null;
            })
            .filter((id): id is string => Boolean(id));
          const uniqueIds = Array.from(new Set(ids));
          setSavedProfileIdList(uniqueIds);
          // Scrub legacy full candidate objects if present so PII is not retained in localStorage.
          if (parsed.some((entry) => typeof entry !== "string")) {
            localStorage.setItem(savedProfilesKey, JSON.stringify(uniqueIds));
          }
        } else {
          setSavedProfileIdList([]);
        }
      } else {
        setSavedProfileIdList([]);
      }
    } catch {
      setRecentSearches([]);
      setSavedSearches([]);
      setSavedProfileIdList([]);
    }
    setSavedProfiles([]);
  }, [recentStorageKey, savedStorageKey, savedProfilesKey, reviewPositionsKey]);

  const persistRecent = useCallback(
    (items: StoredSearchItem[]) => {
      setRecentSearches(items);
      try {
        localStorage.setItem(recentStorageKey, JSON.stringify(items));
      } catch {
        // ignore storage errors
      }
    },
    [recentStorageKey],
  );

  const persistSaved = useCallback(
    (items: StoredSearchItem[]) => {
      setSavedSearches(items);
      try {
        localStorage.setItem(savedStorageKey, JSON.stringify(items));
      } catch {
        // ignore storage errors
      }
    },
    [savedStorageKey],
  );

  const toggleSaveProfileForLater = useCallback(
    (candidate: SearchCandidate) => {
      let removed = false;
      setSavedProfiles((prev) => {
        const exists = prev.some((p) => p.id === candidate.id);
        removed = exists;
        return exists ? prev.filter((p) => p.id !== candidate.id) : [candidate, ...prev];
      });
      setSavedProfileIdList((prevIds) => {
        const exists = prevIds.includes(candidate.id) || removed;
        const nextIds = exists
          ? prevIds.filter((id) => id !== candidate.id)
          : [candidate.id, ...prevIds];
        try {
          localStorage.setItem(savedProfilesKey, JSON.stringify(nextIds));
        } catch {
          // ignore storage errors
        }
        return nextIds;
      });
    },
    [savedProfilesKey],
  );

  const savedProfileIds = useMemo(
    () => new Set([...savedProfileIdList, ...savedProfiles.map((p) => p.id)]),
    [savedProfileIdList, savedProfiles],
  );

  const runSearch = useCallback(
    async (
      overrideForm?: SearchFormState,
      recordRecent = true,
      offset = 0,
      options?: {
        cursor?: string | null;
        sortByOverride?: "relevance" | "active" | "modified";
        refineKeywordOverride?: string;
      },
    ) => {
      const startedAt = performance.now();
      const isPagination = offset > 0 || Boolean(options?.cursor);
      const activeForm = overrideForm ?? (isPagination ? lastAttemptedFormRef.current : form);
      const effectiveSort = options?.sortByOverride ?? sortBy;
      const effectiveRefine = options?.refineKeywordOverride ?? refineKeyword;
      const effectiveCursor = options?.cursor ?? null;
      lastAttemptedFormRef.current = activeForm;

      // MC-008: Pinpoint unmatched parentheses before sending a Boolean search.
      if (activeForm.booleanMode && activeForm.keywords.trim()) {
        const parenIssue = validateBooleanParenthesesClient(activeForm.keywords);
        if (!parenIssue.valid && parenIssue.error) {
          setQueryWarning(`${parenIssue.error} Fix the highlighted parenthesis or turn Boolean mode off.`);
          focusOffendingBracket(parenIssue.offendingIndex);
          return;
        }
      }

      activeSearchAbortRef.current?.abort();
      const controller = new AbortController();
      activeSearchAbortRef.current = controller;
      const requestId = ++searchRequestIdRef.current;

      if (isPagination) {
        setIsLoadingMore(true);
      } else {
        setIsSearching(true);
        setSelectionNotice((prev) => prev);
      }
      setSearchError("");
      setQueryWarning("");
      setSearchErrorOffset(offset);
      setSearchErrorCursor(effectiveCursor);
      setHasSearched(true);

      try {
        const params = buildSearchParams(activeForm, {
          sortBy: effectiveSort,
          refineKeyword: effectiveRefine,
          limit: 40,
          offset,
          cursor: effectiveCursor,
        });

        const key = params.toString();
        const cached = searchPages.get(key);
        let data = cached && cached.expires > Date.now() ? cached.data : undefined;
        if (!data) {
          const token = getToken();
          const res = await fetchWithTimeout(`/api/candidates/search?${params.toString()}`, {
            credentials: "include",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
            signal: controller.signal,
          });
          if (!res.ok) {
            const errPayload = await res.json().catch(() => ({}));
            throw new Error(errPayload.error || `Search failed (${res.status})`);
          }
          const payload = await res.json();
          if (requestId !== searchRequestIdRef.current || controller.signal.aborted) return;
          if (!Array.isArray(payload.candidates)) throw new Error("Invalid search response");
          data = payload;
          if (searchPages.size >= 12) searchPages.delete(searchPages.keys().next().value!);
          searchPages.set(key, { expires: Date.now() + 30_000, data: payload });
        }
        if (!data) return;

        const list: SearchCandidate[] = Array.isArray(data.candidates) ? data.candidates : [];
        const serverOffset =
          typeof data.offset === "number" && Number.isFinite(data.offset) ? data.offset : offset;
        const serverTotal =
          typeof data.total === "number" && Number.isFinite(data.total) ? data.total : serverOffset + list.length;
        const serverHasMore =
          typeof data.hasMore === "boolean" ? data.hasMore : serverOffset + list.length < serverTotal;

        const dedupeById = (items: SearchCandidate[]) => {
          const seen = new Set<string>();
          const out: SearchCandidate[] = [];
          for (const item of items) {
            if (!seen.has(item.id)) {
              seen.add(item.id);
              out.push(item);
            }
          }
          return out;
        };

        if (isPagination) {
          setResults((prev) => dedupeById([...prev, ...list]));
        } else {
          setResults(dedupeById(list));
          setFilterImpacts([]);
          setSelectionNotice(
            selectedIdsRef.current.size > 0
              ? "Previous selections were cleared for the new search."
              : "",
          );
          setSelectedIds(new Set());
          setSettledQueryLabel(buildSearchSummary(activeForm));
        }

        setElapsedMs(Math.round(performance.now() - startedAt));
        setSearchEngine(typeof data.engine === "string" ? data.engine : "");
        setTotalResults(serverTotal);
        setHasMoreResults(serverHasMore);
        setNextOffset(data.nextOffset ?? serverOffset + list.length);
        const rawNextCursor = (data as { nextCursor?: unknown }).nextCursor;
        setNextCursor(typeof rawNextCursor === "string" && rawNextCursor ? rawNextCursor : null);
        setQueryWarning(typeof data.queryWarning === "string" ? data.queryWarning : "");

        if (recordRecent && !isPagination) {
          const summary = buildSearchSummary(activeForm);
          const entry: StoredSearchItem = {
            id: `${Date.now()}`,
            summary,
            form: activeForm,
            createdAt: new Date().toISOString(),
          };
          const deduped = [entry, ...recentSearches.filter((r) => r.summary !== summary)].slice(0, 8);
          persistRecent(deduped);
        }

        if (!isPagination) {
          setTimeout(() => {
            if (requestId === searchRequestIdRef.current) {
              resultsRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
            }
          }, 60);
        }
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
        if (requestId !== searchRequestIdRef.current) return;

        setSearchError(err instanceof Error ? err.message : "Failed to search candidates");
        setSearchErrorOffset(offset);
        setSearchErrorCursor(effectiveCursor);
        if (!isPagination) {
          setResults([]);
          setTotalResults(0);
          setHasMoreResults(false);
          setNextOffset(0);
          setNextCursor(null);
          setSettledQueryLabel("");
          setSelectedIds(new Set());
          setSelectionNotice("");
        }
      } finally {
        if (requestId === searchRequestIdRef.current) {
          setIsSearching(false);
          setIsLoadingMore(false);
        }
      }
    },
    [focusOffendingBracket, form, persistRecent, recentSearches, refineKeyword, searchPages, sortBy],
  );

  // Do not auto-load all candidates on mount — wait until the recruiter runs a search or applies a filter.

  const handleTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, current: ActiveTab) => {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const next: ActiveTab = current === "search" ? "nvite" : "search";
      setFocusedTab(next);
      if (next === "search") searchTabRef.current?.focus();
      else nviteTabRef.current?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setActiveTab(focusedTab);
    }
  };

  const toggleNoticePeriod = (pill: string) => {
    setForm((f) => {
      if (pill === "Any") return { ...f, noticePeriods: ["Any"] };
      const withoutAny = f.noticePeriods.filter((p) => p !== "Any");
      const exists = withoutAny.includes(pill);
      const next = exists ? withoutAny.filter((p) => p !== pill) : [...withoutAny, pill];
      return { ...f, noticePeriods: next.length === 0 ? ["Any"] : next };
    });
  };

  const handleFillSearch = (item: StoredSearchItem) => {
    setForm({ ...DEFAULT_FORM, ...item.form });
    setActiveTab("search");
  };

  const handleSearchProfiles = (item: StoredSearchItem) => {
    const merged = { ...DEFAULT_FORM, ...item.form };
    setForm(merged);
    setActiveTab("search");
    setViewMode("results");
    void runSearch(merged, false);
  };

  const highlightTerms = useMemo(() => {
    const raw = `${form.keywords} ${form.itSkills} ${form.designation}`;
    return raw
      .replace(/[()"]/g, " ")
      .split(/[\s,]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2 && !["AND", "OR", "NOT"].includes(t.toUpperCase()));
  }, [form.keywords, form.itSkills, form.designation]);

  const handleAddSelectedToSaved = useCallback(
    (selectedList: SearchCandidate[]) => {
      if (selectedList.length === 0) return;
      setSavedProfiles((prev) => {
        const existingIds = new Set(prev.map((p) => p.id));
        const additions = selectedList.filter((c) => !existingIds.has(c.id));
        return [...additions, ...prev];
      });
      setSavedProfileIdList((prevIds) => {
        const existing = new Set(prevIds);
        const additions = selectedList.map((c) => c.id).filter((id) => !existing.has(id));
        const nextIds = [...additions, ...prevIds];
        try {
          localStorage.setItem(savedProfilesKey, JSON.stringify(nextIds));
        } catch {
          // ignore storage errors
        }
        return nextIds;
      });
    },
    [savedProfilesKey],
  );

  const handleSaveCurrentSearch = () => {
    const trimmed = saveSearchName.trim() || buildSearchSummary(form).slice(0, 40);
    const entry: StoredSearchItem = {
      id: `${Date.now()}`,
      name: trimmed,
      summary: buildSearchSummary(form),
      form,
      createdAt: new Date().toISOString(),
    };
    persistSaved([entry, ...savedSearches].slice(0, 20));
    setSaveSearchName("");
    setSaveModalOpen(false);
  };

  const handleResetForm = () => {
    activeSearchAbortRef.current?.abort();
    searchRequestIdRef.current += 1;
    setForm(DEFAULT_FORM);
    setActiveTab("search");
    setFocusedTab("search");
    setViewMode("form");
    setHasSearched(false);
    setIsSearching(false);
    setIsLoadingMore(false);
    setResults([]);
    setTotalResults(0);
    setHasMoreResults(false);
    setNextOffset(0);
    setNextCursor(null);
    setSortBy("relevance");
    setRefineKeyword("");
    setSettledQueryLabel("");
    setSearchError("");
    setSearchErrorOffset(0);
    setSearchErrorCursor(null);
    setQueryWarning("");
    setSelectionNotice("");
    setSelectedIds(new Set());
  };

  const handleDownloadResume = async (
    candidate: Pick<SearchCandidate, "id" | "fullName" | "defaultResumeId" | "defaultResumeFileName">,
    resumeIdOverride?: string,
  ) => {
    const targetResumeId = resumeIdOverride || candidate.defaultResumeId;
    if (!targetResumeId) return;
    setDownloadingId(candidate.id);
    try {
      const token = getToken();
      const res = await fetchWithTimeout(`/api/resumes/${encodeURIComponent(targetResumeId)}/download`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(errBody.error || `Resume download failed (HTTP ${res.status})`)
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = candidate.defaultResumeFileName || `${candidate.fullName}-Resume.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : "Could not download resume");
    } finally {
      setDownloadingId(null);
    }
  };

  const toggleSelectCandidate = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    const visibleIds = results.map((c) => c.id);
    if (visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(visibleIds));
    }
  };

  const selectedCandidates = useMemo(
    () => results.filter((c) => selectedIds.has(c.id)),
    [results, selectedIds],
  );

  const validSelectedIds = useMemo(
    () => new Set(selectedCandidates.map((c) => c.id)),
    [selectedCandidates],
  );

  const sendNviteToTargets = async (targets: SearchCandidate[]) => {
    if (targets.length === 0) {
      setNviteStatus({ type: "error", text: "Select at least one candidate to send an NVite." });
      return;
    }
    if (!nviteSubject.trim() || !nviteBody.trim()) {
      setNviteStatus({ type: "error", text: "Subject and message body are required." });
      return;
    }

    setNviteSending(true);
    setNviteStatus(null);
    const token = getToken();
    let sentCount = 0;
    let failedCount = 0;

    for (const candidate of targets) {
      const personalizedBody = nviteBody.replace(/\{\{\s*name\s*\}\}/gi, candidate.fullName);
      try {
        const res = await fetchWithTimeout("/api/messages/nvite", {
          method: "POST",
          credentials: "include",
          headers: {
            "Content-Type": "application/json",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
          },
          body: JSON.stringify({
            candidateId: candidate.id,
            jobId: nviteJobId || undefined,
            subject: nviteSubject.trim(),
            body: personalizedBody,
            channel: nviteChannel,
            requestType: "NVITE",
          }),
        });
        if (res.ok) sentCount += 1;
        else failedCount += 1;
      } catch {
        failedCount += 1;
      }
    }

    setNviteSending(false);
    if (sentCount > 0 && failedCount === 0) {
      setNviteStatus({
        type: "success",
        text: `NVite sent to ${sentCount} candidate${sentCount === 1 ? "" : "s"}.`,
      });
      setSingleNviteCandidate(null);
    } else if (sentCount > 0) {
      setNviteStatus({
        type: "success",
        text: `Sent to ${sentCount} candidate(s); ${failedCount} failed.`,
      });
    } else {
      setNviteStatus({
        type: "error",
        text: "Failed to dispatch NVite. Verify backend connection and candidate permissions.",
      });
    }
  };

  const activeFiltersList = useMemo(
    () => getActiveFiltersList(lastAttemptedFormRef.current),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form, settledQueryLabel],
  );

  const handleCheckFilterImpacts = useCallback(async () => {
    const baseForm = lastAttemptedFormRef.current;
    const filters = getActiveFiltersList(baseForm).slice(0, 6);
    if (filters.length === 0) return;
    setIsCheckingImpacts(true);
    const token = getToken();
    const items: FilterImpactItem[] = [];
    for (const f of filters) {
      const relaxed: SearchFormState = { ...baseForm, ...f.reset };
      const params = buildSearchParams(relaxed, {
        sortBy,
        refineKeyword,
        limit: 1,
        offset: 0,
      });
      try {
        const res = await fetchWithTimeout(`/api/candidates/search?${params.toString()}`, {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) continue;
        const payload = (await res.json()) as { total?: number };
        const predictedTotal =
          typeof payload.total === "number" && Number.isFinite(payload.total)
            ? payload.total
            : 0;
        items.push({
          key: f.key,
          label: f.label,
          predictedTotal,
          recovered: Math.max(0, predictedTotal - totalResults),
        });
      } catch {
        // skip failed probe
      }
    }
    setFilterImpacts(items);
    setIsCheckingImpacts(false);
  }, [refineKeyword, sortBy, totalResults]);

  const handleRemoveFilterByKey = useCallback(
    (key: string) => {
      const baseForm = lastAttemptedFormRef.current;
      const target = getActiveFiltersList(baseForm).find((f) => f.key === key);
      if (!target) return;
      const nextForm: SearchFormState = { ...baseForm, ...target.reset };
      setForm(nextForm);
      setFilterImpacts([]);
      void runSearch(nextForm, false, 0, { cursor: null });
    },
    [runSearch],
  );

  const handleCompareSavedSearches = useCallback(async () => {
    const itemA = savedSearches.find((s) => s.id === compareIdA);
    const itemB = savedSearches.find((s) => s.id === compareIdB);
    if (!itemA || !itemB) {
      setCompareError("Select two saved searches to compare.");
      return;
    }
    setIsComparing(true);
    setCompareError("");
    setCompareResult(null);
    const token = getToken();
    try {
      const paramsA = buildSearchParams({ ...DEFAULT_FORM, ...itemA.form }, { limit: 100, offset: 0 });
      const paramsB = buildSearchParams({ ...DEFAULT_FORM, ...itemB.form }, { limit: 100, offset: 0 });
      const [resA, resB] = await Promise.all([
        fetchWithTimeout(`/api/candidates/search?${paramsA.toString()}`, {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        }),
        fetchWithTimeout(`/api/candidates/search?${paramsB.toString()}`, {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        }),
      ]);
      if (!resA.ok || !resB.ok) {
        throw new Error("Could not load one or both saved searches.");
      }
      const dataA = (await resA.json()) as { candidates?: SearchCandidate[]; total?: number };
      const dataB = (await resB.json()) as { candidates?: SearchCandidate[]; total?: number };
      const listA = Array.isArray(dataA.candidates) ? dataA.candidates : [];
      const listB = Array.isArray(dataB.candidates) ? dataB.candidates : [];
      const mapA = new Map(listA.map((c) => [c.id, c]));
      const mapB = new Map(listB.map((c) => [c.id, c]));
      const shared: SearchCandidate[] = [];
      const onlyA: SearchCandidate[] = [];
      const onlyB: SearchCandidate[] = [];
      for (const [id, c] of mapA) {
        if (mapB.has(id)) shared.push(c);
        else onlyA.push(c);
      }
      for (const [id, c] of mapB) {
        if (!mapA.has(id)) onlyB.push(c);
      }
      const totalA = typeof dataA.total === "number" ? dataA.total : listA.length;
      const totalB = typeof dataB.total === "number" ? dataB.total : listB.length;
      setCompareResult({
        nameA: itemA.name || itemA.summary,
        nameB: itemB.name || itemB.summary,
        totalA,
        totalB,
        truncated: totalA > listA.length || totalB > listB.length,
        onlyA,
        shared,
        onlyB,
      });
    } catch (err) {
      setCompareError(err instanceof Error ? err.message : "Comparison failed.");
    } finally {
      setIsComparing(false);
    }
  }, [compareIdA, compareIdB, savedSearches]);

  const openCandidateDrawer = useCallback(
    (
      c: SearchCandidate,
      source: "results" | "saved",
      tab: "overview" | "resume" = "overview",
      jobIdOverride?: string,
    ) => {
      lastTriggerElRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      lastTriggerCandidateIdRef.current = c.id;
      lastScrollYRef.current = window.scrollY;
      setDrawerListSource(source);
      setDrawerInitialTab(tab);
      setDrawerTab(tab);
      if (typeof jobIdOverride === "string") setActiveReviewJobId(jobIdOverride);
      setProfileCandidate(c);
    },
    [],
  );

  const closeCandidateDrawer = useCallback(() => {
    const triggerEl = lastTriggerElRef.current;
    const candidateId = lastTriggerCandidateIdRef.current;
    const scrollY = lastScrollYRef.current;
    setProfileCandidate(null);
    requestAnimationFrame(() => {
      window.scrollTo({ top: scrollY, behavior: "auto" });
      if (triggerEl && triggerEl.isConnected) {
        triggerEl.focus({ preventScroll: true });
      } else if (candidateId) {
        const cardBtn = document.querySelector<HTMLElement>(
          `[data-candidate-card-id="${candidateId}"] button`,
        );
        cardBtn?.focus({ preventScroll: true });
      }
    });
  }, []);

  // Persist current review position per requisition (MC-020)
  useEffect(() => {
    if (!profileCandidate || drawerListSource !== "results") return;
    const idx = results.findIndex((r) => r.id === profileCandidate.id);
    if (idx < 0) return;
    const key = activeReviewJobId || "general";
    const jobTitle = activeReviewJobId
      ? jobsList.find((j) => j.id === activeReviewJobId)?.title || "Requisition"
      : "General review";
    setReviewPositions((prev) => {
      const next: Record<string, SavedReviewPosition> = {
        ...prev,
        [key]: {
          jobId: activeReviewJobId,
          jobTitle,
          candidateId: profileCandidate.id,
          candidateName: profileCandidate.fullName,
          index: idx,
          updatedAt: new Date().toISOString(),
        },
      };
      try {
        localStorage.setItem(reviewPositionsKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, [activeReviewJobId, drawerListSource, jobsList, profileCandidate, results, reviewPositionsKey]);

  const savedReviewPositionsList = useMemo(
    () =>
      Object.values(reviewPositions)
        .filter((pos) => results.some((r) => r.id === pos.candidateId))
        .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
    [results, reviewPositions],
  );

  const visibleSavedSearches = showAllSaved ? savedSearches : savedSearches.slice(0, 3);

  return (
    <div className="space-y-5 pb-12">
      {/* Profiles saved for later bar */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#E0F2FE] text-[#0369A1]">
              <Bookmark className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-[var(--ink)]">Profiles saved for later</h2>
                <Badge tone="blue">{savedProfiles.length}</Badge>
              </div>
              <p className="text-xs text-[var(--muted)]">
                {savedProfiles.length === 0
                  ? "No profiles saved for later — Now you can save the candidates in Resdex for your reference. All such profiles will be stored here."
                  : `${savedProfiles.length} saved candidate profile${savedProfiles.length === 1 ? "" : "s"} ready for quick review.`}
              </p>
            </div>
          </div>

          {savedProfiles.length > 0 && (
            <Button
              variant="secondary"
              className="px-3 py-1.5 text-xs"
              onClick={() => setShowSavedProfilesPanel((v) => !v)}
            >
              {showSavedProfilesPanel ? "Hide saved" : "View saved profiles"}
            </Button>
          )}
        </div>

        {showSavedProfilesPanel && savedProfiles.length > 0 && (
          <div className="mt-4 grid grid-cols-1 gap-2 border-t border-[var(--border)] pt-3 sm:grid-cols-2 lg:grid-cols-3">
            {savedProfiles.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-[var(--ink)]">{p.fullName}</p>
                  <p className="truncate text-xs text-[var(--muted)]">{p.headline}</p>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openCandidateDrawer(p, "saved", "overview")}
                    className="rounded-md px-2 py-1 text-xs font-semibold text-[#0369A1] hover:bg-[#E0F2FE]"
                  >
                    View
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleSaveProfileForLater(p)}
                    className="rounded-md p-1 text-[var(--muted)] hover:text-rose-600"
                    aria-label={`Remove ${p.fullName} from saved profiles`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Page Header + Resdex-style Tabs */}
      <header className="flex flex-col gap-4 border-b border-[var(--border)] pb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-[var(--ink)]">
              Resdex Candidate Search
            </h1>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Boolean keyword search, deep filters, and bulk NVite outreach across discoverable candidates.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {activeTab === "search" && viewMode === "form" && hasSearched && (
              <Button
                variant="secondary"
                className="px-3 py-1.5 text-xs"
                onClick={() => setViewMode("results")}
              >
                View Results ({totalResults})
              </Button>
            )}
            {selectedIds.size > 0 && (
              <Button
                variant="primary"
                className="px-3 py-1.5 text-xs"
                onClick={() => setActiveTab("nvite")}
              >
                <Send className="h-3.5 w-3.5" />
                Send NVite ({selectedIds.size})
              </Button>
            )}
            <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={handleResetForm}>
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </Button>
          </div>
        </div>

        {/* Two-Tab Bar + Keyboard Navigation Hint */}
        <div className="flex flex-col gap-1.5 pt-1">
          <div
            role="tablist"
            aria-label="Search and NVite tabs"
            className="inline-flex w-fit items-center gap-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1"
          >
            <button
              ref={searchTabRef}
              role="tab"
              type="button"
              aria-selected={activeTab === "search"}
              onClick={() => {
                setActiveTab("search");
                setFocusedTab("search");
              }}
              onFocus={() => setFocusedTab("search")}
              onKeyDown={(e) => handleTabKeyDown(e, "search")}
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-[#0369A1]/40 ${
                activeTab === "search"
                  ? "bg-[#0369A1] text-white shadow-sm"
                  : "text-[var(--muted)] hover:bg-[#E0F2FE]/50 hover:text-[var(--ink)]"
              }`}
            >
              <Search className="h-4 w-4" />
              Search candidates
            </button>

            <button
              ref={nviteTabRef}
              role="tab"
              type="button"
              aria-selected={activeTab === "nvite"}
              onClick={() => {
                setActiveTab("nvite");
                setFocusedTab("nvite");
                setNviteStatus(null);
              }}
              onFocus={() => setFocusedTab("nvite")}
              onKeyDown={(e) => handleTabKeyDown(e, "nvite")}
              className={`flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-[#0369A1]/40 ${
                activeTab === "nvite"
                  ? "bg-[#0369A1] text-white shadow-sm"
                  : "text-[var(--muted)] hover:bg-[#E0F2FE]/50 hover:text-[var(--ink)]"
              }`}
            >
              <Send className="h-4 w-4" />
              Send NVite
              {selectedCandidates.length > 0 && (
                <span className="rounded-full bg-white/20 px-1.5 py-0.5 text-xs">
                  {selectedCandidates.length}
                </span>
              )}
            </button>
          </div>

          <p className="text-xs text-[var(--muted)]">
            Use arrow keys to browse tabs, then press Enter or Space to open the highlighted tab.
          </p>
        </div>
      </header>

      {activeTab === "search" ? (
        viewMode === "results" ? (
          <ResdexResultsView
            queryLabel={settledQueryLabel || buildSearchSummary(form)}
            candidates={results}
            totalResults={totalResults}
            hasMore={hasMoreResults}
            isLoadingMore={isLoadingMore}
            onLoadMore={() =>
              void runSearch(lastAttemptedFormRef.current, false, nextOffset, {
                cursor: nextCursor,
              })
            }
            onRetry={() =>
              void runSearch(lastAttemptedFormRef.current, false, searchErrorOffset, {
                cursor: searchErrorCursor,
              })
            }
            isSearching={isSearching}
            elapsedMs={elapsedMs}
            searchEngine={searchEngine}
            searchError={searchError}
            queryWarning={queryWarning}
            activeInDays={form.activeInDays}
            onActiveInChange={(days) => {
              const updated = { ...form, activeInDays: days };
              setForm(updated);
              void runSearch(updated, false, 0, { cursor: null });
            }}
            sortBy={sortBy}
            onSortChange={(nextSort) => {
              setSortBy(nextSort);
              void runSearch(lastAttemptedFormRef.current, false, 0, {
                cursor: null,
                sortByOverride: nextSort,
              });
            }}
            refineKeyword={refineKeyword}
            onRefineKeywordChange={(val) => {
              setRefineKeyword(val);
              if (refineDebounceRef.current) clearTimeout(refineDebounceRef.current);
              refineDebounceRef.current = setTimeout(() => {
                void runSearch(lastAttemptedFormRef.current, false, 0, {
                  cursor: null,
                  refineKeywordOverride: val,
                });
              }, 350);
            }}
            onModifySearch={() => setViewMode("form")}
            onOpenSaveSearch={() => setSaveModalOpen(true)}
            onSwitchToNvite={() => setActiveTab("nvite")}
            selectedIds={validSelectedIds}
            onToggleSelect={toggleSelectCandidate}
            onToggleSelectAll={(visibleIds) => {
              const allSel = visibleIds.length > 0 && visibleIds.every((id) => validSelectedIds.has(id));
              setSelectedIds((prev) => {
                const next = new Set(prev);
                if (allSel) visibleIds.forEach((id) => next.delete(id));
                else visibleIds.forEach((id) => next.add(id));
                return next;
              });
            }}
            savedProfileIds={savedProfileIds}
            onToggleSaveProfile={toggleSaveProfileForLater}
            onAddSelectedToSaved={handleAddSelectedToSaved}
            onViewProfile={(c, tab) => openCandidateDrawer(c, "results", tab ?? "overview")}
            onOpenPipeline={(c) => navigate(`/employer/pipeline?candidateId=${encodeURIComponent(c.id)}`)}
            activeFilterCount={activeFiltersList.length}
            filterImpacts={filterImpacts}
            isCheckingImpacts={isCheckingImpacts}
            onCheckFilterImpacts={() => void handleCheckFilterImpacts()}
            onRemoveFilter={handleRemoveFilterByKey}
            savedReviewPositions={savedReviewPositionsList}
            onResumeReviewPosition={(pos) => {
              const target = results.find((r) => r.id === pos.candidateId);
              if (target) {
                openCandidateDrawer(target, "results", "overview", pos.jobId);
              }
            }}
            onDownloadResume={(c) => void handleDownloadResume(c)}
            downloadingId={downloadingId}
            onMessageCandidate={(c) =>
              navigate(`/employer/communication?candidateId=${c.id}`)
            }
            onSearchSimilar={(skills) => {
              const simForm = { ...DEFAULT_FORM, keywords: skills.join(", ") };
              setForm(simForm);
              setViewMode("results");
              void runSearch(simForm, true);
            }}
            highlightTerms={highlightTerms}
          />
        ) : (
        <div className="space-y-6">
          {/* 12-col Resdex Split: 8-col Search Form + 4-col Recent & Saved Searches */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* LEFT 8 COLS: Search Form */}
            <Card className="lg:col-span-8 space-y-5 p-6">
              <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
                <h2 className="text-base font-bold text-[var(--ink)]">Search candidates</h2>
                <button
                  type="button"
                  onClick={() => setSaveModalOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0369A1] hover:underline"
                >
                  <Bookmark className="h-3.5 w-3.5" />
                  Save this search
                </button>
              </div>

              {/* 1. Keywords + Boolean toggle + Mandatory + Search keyword in */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-sm font-semibold text-[var(--ink)]">Keywords</label>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={form.booleanMode}
                    onClick={() => setForm((f) => ({ ...f, booleanMode: !f.booleanMode }))}
                    className={`inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${
                      form.booleanMode
                        ? "border-[#0369A1] bg-[#E0F2FE] text-[#0369A1]"
                        : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]"
                    }`}
                  >
                    <span>Boolean {form.booleanMode ? "on" : "off"}</span>
                    <span
                      className={`h-3.5 w-3.5 rounded-full transition-colors ${
                        form.booleanMode ? "bg-[#0369A1]" : "bg-zinc-300"
                      }`}
                    />
                  </button>
                </div>

                <input
                  ref={keywordsInputRef}
                  type="text"
                  aria-label="Keywords"
                  maxLength={500}
                  value={form.keywords}
                  onChange={(e) => setForm((f) => ({ ...f, keywords: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") void runSearch();
                  }}
                  placeholder={
                    form.booleanMode
                      ? 'e.g. ("React" OR "Next.js") AND ("TypeScript" OR "Node.js")'
                      : "Enter keywords like React, TypeScript, Data Engineer..."
                  }
                  className="h-10 w-full rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--faint)] focus:border-[var(--primary)] focus:ring-[3px] focus:ring-[var(--primary-soft)]"
                />

                {!booleanParenCheck.valid && booleanParenCheck.error && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
                  >
                    <span>{booleanParenCheck.error}</span>
                    <button
                      type="button"
                      onClick={() => focusOffendingBracket(booleanParenCheck.offendingIndex)}
                      className="shrink-0 font-semibold text-[#0369A1] underline"
                    >
                      Select bracket
                    </button>
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-4">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                      <input
                        type="checkbox"
                        checked={form.mandatory}
                        onChange={(e) => setForm((f) => ({ ...f, mandatory: e.target.checked }))}
                        className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                      />
                      <span>Mark all keywords as mandatory</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                      <input
                        type="checkbox"
                        checked={form.exactSkill}
                        onChange={(e) => setForm((f) => ({ ...f, exactSkill: e.target.checked }))}
                        className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                      />
                      <span>Exact skill match (e.g. Java vs JavaScript, C)</span>
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="shrink-0 whitespace-nowrap text-xs font-medium text-[var(--muted)]">
                      Search keyword in
                    </span>
                    <select
                      aria-label="Search keyword in"
                      value={form.searchIn}
                      onChange={(e) =>
                        setForm((f) => ({ ...f, searchIn: e.target.value as SearchInScope }))
                      }
                      className="h-8 w-auto cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-0 pl-2.5 pr-7 text-xs font-medium leading-8 text-[var(--ink)] outline-none transition-colors focus:border-[var(--primary)]"
                    >
                      <option value="entire_resume">Entire resume</option>
                      <option value="headline">Headline &amp; title</option>
                      <option value="skills">Skills</option>
                      <option value="experience">Experience</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-4 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      setForm((f) => ({ ...f, showExcludeKeywords: !f.showExcludeKeywords }))
                    }
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0369A1] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add Exclude Keywords
                  </button>
                  <button
                    type="button"
                    onClick={() => setForm((f) => ({ ...f, showItSkills: !f.showItSkills }))}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0369A1] hover:underline"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add IT Skills
                  </button>
                </div>

                {form.showExcludeKeywords && (
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-3">
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="text-xs font-semibold text-[var(--ink)]">
                        Exclude Keywords (comma-separated)
                      </label>
                      <button
                        type="button"
                        aria-label="Hide exclude keywords"
                        onClick={() =>
                          setForm((f) => ({ ...f, showExcludeKeywords: false, excludeKeywords: "" }))
                        }
                        className="text-[var(--muted)] hover:text-[var(--ink)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <Input
                      value={form.excludeKeywords}
                      onChange={(e) => setForm((f) => ({ ...f, excludeKeywords: e.target.value }))}
                      placeholder="e.g. PHP, Wordpress, Intern"
                    />
                  </div>
                )}

                {form.showItSkills && (
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-3">
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="text-xs font-semibold text-[var(--ink)]">
                        IT Skills (comma-separated)
                      </label>
                      <button
                        type="button"
                        aria-label="Hide IT skills"
                        onClick={() =>
                          setForm((f) => ({ ...f, showItSkills: false, itSkills: "" }))
                        }
                        className="text-[var(--muted)] hover:text-[var(--ink)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <Input
                      value={form.itSkills}
                      onChange={(e) => setForm((f) => ({ ...f, itSkills: e.target.value }))}
                      placeholder="e.g. React, TypeScript, PostgreSQL, Docker"
                    />
                  </div>
                )}
              </div>

              {/* 2. Experience */}
              <div className="space-y-2 border-t border-[var(--border)] pt-4">
                <label className="text-sm font-semibold text-[var(--ink)]">Experience</label>
                <div className="flex flex-nowrap items-center gap-2">
                  <input
                    type="number"
                    aria-label="Minimum experience in years"
                    min={0}
                    max={50}
                    list="exp-suggestions"
                    value={form.minExp}
                    onChange={(e) => setForm((f) => ({ ...f, minExp: e.target.value }))}
                    placeholder="Min"
                    className="h-10 w-28 shrink-0 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--faint)] focus:border-[var(--primary)] focus:ring-[3px] focus:ring-[var(--primary-soft)]"
                  />
                  <span className="shrink-0 whitespace-nowrap text-xs font-medium text-[var(--muted)]">
                    to
                  </span>
                  <input
                    type="number"
                    aria-label="Maximum experience in years"
                    min={0}
                    max={50}
                    list="exp-suggestions"
                    value={form.maxExp}
                    onChange={(e) => setForm((f) => ({ ...f, maxExp: e.target.value }))}
                    placeholder="Max"
                    className="h-10 w-28 shrink-0 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--faint)] focus:border-[var(--primary)] focus:ring-[3px] focus:ring-[var(--primary-soft)]"
                  />
                  <span className="shrink-0 whitespace-nowrap text-xs font-medium text-[var(--muted)]">
                    Years
                  </span>
                </div>
                <datalist id="exp-suggestions">
                  {EXP_SUGGESTIONS.map((v) => (
                    <option key={v} value={v} />
                  ))}
                </datalist>
              </div>

              {/* 3. Current location of candidate */}
              <div className="space-y-2.5 border-t border-[var(--border)] pt-4">
                <label className="text-sm font-semibold text-[var(--ink)]">
                  Current location of candidate
                </label>
                <Input
                  list="location-suggestions"
                  value={form.location}
                  onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
                  placeholder="Enter cities or countries (e.g. Hyderabad, Bengaluru, UAE)"
                />
                <datalist id="location-suggestions">
                  {LOCATION_SUGGESTIONS.map((loc) => (
                    <option key={loc} value={loc} />
                  ))}
                </datalist>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                    <input
                      type="checkbox"
                      checked={form.includeRelocate}
                      onChange={(e) => setForm((f) => ({ ...f, includeRelocate: e.target.checked }))}
                      className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                    />
                    <span>Include candidates who prefer to relocate to above locations</span>
                  </label>

                  <button
                    type="button"
                    onClick={() =>
                      setForm((f) => ({ ...f, showExcludeLocation: !f.showExcludeLocation }))
                    }
                    className="text-xs font-semibold text-[#0369A1] hover:underline"
                  >
                    Exclude candidates who have mentioned Anywhere in...
                  </button>
                </div>

                {form.showExcludeLocation && (
                  <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-3">
                    <div className="mb-1.5 flex items-center justify-between">
                      <label className="text-xs font-semibold text-[var(--ink)]">
                        Exclude Locations (comma-separated)
                      </label>
                      <button
                        type="button"
                        aria-label="Hide exclude locations"
                        onClick={() =>
                          setForm((f) => ({
                            ...f,
                            showExcludeLocation: false,
                            excludeLocation: "",
                          }))
                        }
                        className="text-[var(--muted)] hover:text-[var(--ink)]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <Input
                      value={form.excludeLocation}
                      onChange={(e) => setForm((f) => ({ ...f, excludeLocation: e.target.value }))}
                      placeholder="e.g. Chennai, Kolkata"
                    />
                  </div>
                )}
              </div>

              {/* 4. Annual Salary */}
              <div className="space-y-2.5 border-t border-[var(--border)] pt-4">
                <label className="text-sm font-semibold text-[var(--ink)]">Annual Salary</label>
                <div className="flex flex-nowrap items-center gap-2">
                  <span className="inline-flex h-10 shrink-0 items-center rounded-[10px] border border-[var(--border)] bg-[var(--canvas)] px-3 text-xs font-semibold text-[var(--ink)]">
                    INR
                  </span>
                  <input
                    type="number"
                    aria-label="Minimum annual salary in INR lacs"
                    min={0}
                    list="salary-suggestions"
                    value={form.minSalary}
                    onChange={(e) => setForm((f) => ({ ...f, minSalary: e.target.value }))}
                    placeholder="Min"
                    className="h-10 w-28 shrink-0 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--faint)] focus:border-[var(--primary)] focus:ring-[3px] focus:ring-[var(--primary-soft)]"
                  />
                  <span className="shrink-0 whitespace-nowrap text-xs font-medium text-[var(--muted)]">
                    to
                  </span>
                  <input
                    type="number"
                    aria-label="Maximum annual salary in INR lacs"
                    min={0}
                    list="salary-suggestions"
                    value={form.maxSalary}
                    onChange={(e) => setForm((f) => ({ ...f, maxSalary: e.target.value }))}
                    placeholder="Max"
                    className="h-10 w-28 shrink-0 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--faint)] focus:border-[var(--primary)] focus:ring-[3px] focus:ring-[var(--primary-soft)]"
                  />
                  <span className="shrink-0 whitespace-nowrap text-xs font-medium text-[var(--muted)]">
                    Lacs
                  </span>
                </div>
                <datalist id="salary-suggestions">
                  {SALARY_SUGGESTIONS.map((s) => (
                    <option key={s} value={s} />
                  ))}
                </datalist>

                <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={form.includeNoSalary}
                    onChange={(e) => setForm((f) => ({ ...f, includeNoSalary: e.target.checked }))}
                    className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                  />
                  <span>Include candidates who did not mention their current salary</span>
                </label>
              </div>

              {/* 5. Collapsible Accordions (Full Resdex Spec) */}
              <div className="divide-y divide-[var(--border)] rounded-xl border border-[var(--border)]">
                {/* Employment Details */}
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setOpenSections((s) => ({ ...s, employment: !s.employment }))
                    }
                    className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-[var(--ink)] hover:bg-[var(--canvas)]"
                  >
                    <span className="flex items-center gap-2">
                      <Briefcase className="h-4 w-4 text-[#0369A1]" />
                      Employment Details
                    </span>
                    {openSections.employment ? (
                      <ChevronUp className="h-4 w-4 text-[var(--muted)]" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-[var(--muted)]" />
                    )}
                  </button>
                  {openSections.employment && (
                    <div className="space-y-4 border-t border-[var(--border)] bg-[var(--canvas)] p-4">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                            Department and Role
                          </label>
                          <Input
                            value={form.department}
                            onChange={(e) => setForm((f) => ({ ...f, department: e.target.value }))}
                            placeholder="e.g. Engineering - Software & QA"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                            Industry
                          </label>
                          <Input
                            value={form.industry}
                            onChange={(e) => setForm((f) => ({ ...f, industry: e.target.value }))}
                            placeholder="e.g. IT Services & Consulting, FinTech"
                          />
                        </div>
                      </div>

                      {/* Company + Search in + Add Exclude Company */}
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-[var(--ink)]">Company</label>
                          <div className="flex items-center gap-2">
                            <span className="shrink-0 whitespace-nowrap text-xs text-[var(--muted)]">
                              Search in
                            </span>
                            <select
                              aria-label="Search company in"
                              value={form.companyScope}
                              onChange={(e) =>
                                setForm((f) => ({
                                  ...f,
                                  companyScope: e.target.value as "current" | "previous" | "any",
                                }))
                              }
                              className="h-8 w-auto shrink-0 cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-0 pl-2.5 pr-7 text-xs font-medium leading-8 text-[var(--ink)] outline-none transition-colors focus:border-[var(--primary)]"
                            >
                              <option value="current">Current company</option>
                              <option value="previous">Previous company</option>
                              <option value="any">Current / Previous company</option>
                            </select>
                          </div>
                        </div>
                        <Input
                          value={form.company}
                          onChange={(e) => setForm((f) => ({ ...f, company: e.target.value }))}
                          placeholder="e.g. Infosys, Microsoft, Amazon"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setForm((f) => ({
                              ...f,
                              showExcludeCompany: !f.showExcludeCompany,
                            }))
                          }
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0369A1] hover:underline"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add Exclude Company
                        </button>
                        {form.showExcludeCompany && (
                          <Input
                            value={form.excludeCompany}
                            onChange={(e) =>
                              setForm((f) => ({ ...f, excludeCompany: e.target.value }))
                            }
                            placeholder="Exclude companies (comma-separated)"
                          />
                        )}
                      </div>

                      {/* Designation + Boolean + Search in */}
                      <div className="space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <label className="text-xs font-semibold text-[var(--ink)]">
                              Designation
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setForm((f) => ({
                                  ...f,
                                  designationBoolean: !f.designationBoolean,
                                }))
                              }
                              className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${
                                form.designationBoolean
                                  ? "border-[#0369A1] bg-[#E0F2FE] text-[#0369A1]"
                                  : "border-[var(--border)] bg-[var(--surface)] text-[var(--muted)]"
                              }`}
                            >
                              Boolean {form.designationBoolean ? "on" : "off"}
                            </button>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="shrink-0 whitespace-nowrap text-xs text-[var(--muted)]">
                              Search in
                            </span>
                            <select
                              aria-label="Search designation in"
                              value={form.designationScope}
                              onChange={(e) =>
                                setForm((f) => ({
                                  ...f,
                                  designationScope: e.target.value as
                                    | "current"
                                    | "previous"
                                    | "any",
                                }))
                              }
                              className="h-8 w-auto shrink-0 cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-0 pl-2.5 pr-7 text-xs font-medium leading-8 text-[var(--ink)] outline-none transition-colors focus:border-[var(--primary)]"
                            >
                              <option value="current">Current designation</option>
                              <option value="previous">Previous designation</option>
                              <option value="any">Current / Previous designation</option>
                            </select>
                          </div>
                        </div>
                        <Input
                          value={form.designation}
                          onChange={(e) => setForm((f) => ({ ...f, designation: e.target.value }))}
                          placeholder={
                            form.designationBoolean
                              ? 'e.g. "Senior Engineer" OR "Tech Lead"'
                              : "e.g. Full-Stack Engineer, Tech Lead"
                          }
                        />
                      </div>

                      {/* Notice Period / Availability to join */}
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-[var(--ink)]">
                          Notice Period / Availability to join
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {NOTICE_PERIOD_PILLS.map((pill) => (
                            <PillToggle
                              key={pill}
                              label={pill}
                              active={form.noticePeriods.includes(pill)}
                              onClick={() => toggleNoticePeriod(pill)}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Education Details */}
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setOpenSections((s) => ({ ...s, education: !s.education }))
                    }
                    className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-[var(--ink)] hover:bg-[var(--canvas)]"
                  >
                    <span className="flex items-center gap-2">
                      <GraduationCap className="h-4 w-4 text-[#0369A1]" />
                      Education Details
                    </span>
                    {openSections.education ? (
                      <ChevronUp className="h-4 w-4 text-[var(--muted)]" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-[var(--muted)]" />
                    )}
                  </button>
                  {openSections.education && (
                    <div className="space-y-4 border-t border-[var(--border)] bg-[var(--canvas)] p-4">
                      {/* UG Qualification */}
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-[var(--ink)]">
                          UG Qualification
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <PillToggle
                            label="Any UG qualification"
                            active={form.ugMode === "any"}
                            onClick={() => setForm((f) => ({ ...f, ugMode: "any", ugSpecific: "" }))}
                          />
                          <PillToggle
                            label="Specific UG qualification"
                            active={form.ugMode === "specific"}
                            onClick={() => setForm((f) => ({ ...f, ugMode: "specific" }))}
                          />
                          <PillToggle
                            label="No UG qualification"
                            active={form.ugMode === "none"}
                            onClick={() => setForm((f) => ({ ...f, ugMode: "none", ugSpecific: "" }))}
                          />
                        </div>
                        {form.ugMode === "specific" && (
                          <Input
                            value={form.ugSpecific}
                            onChange={(e) => setForm((f) => ({ ...f, ugSpecific: e.target.value }))}
                            placeholder="e.g. B.Tech/B.E., B.Sc, BCA, Computer Science"
                          />
                        )}
                      </div>

                      {/* PG Qualification */}
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-[var(--ink)]">
                          PG Qualification
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <PillToggle
                            label="Any PG qualification"
                            active={form.pgMode === "any"}
                            onClick={() => setForm((f) => ({ ...f, pgMode: "any", pgSpecific: "" }))}
                          />
                          <PillToggle
                            label="Specific PG qualification"
                            active={form.pgMode === "specific"}
                            onClick={() => setForm((f) => ({ ...f, pgMode: "specific" }))}
                          />
                          <PillToggle
                            label="No PG qualification"
                            active={form.pgMode === "none"}
                            onClick={() => setForm((f) => ({ ...f, pgMode: "none", pgSpecific: "" }))}
                          />
                        </div>
                        {form.pgMode === "specific" && (
                          <Input
                            value={form.pgSpecific}
                            onChange={(e) => setForm((f) => ({ ...f, pgSpecific: e.target.value }))}
                            placeholder="e.g. M.Tech, MCA, MBA, M.Sc"
                          />
                        )}
                      </div>

                      <div>
                        <button
                          type="button"
                          onClick={() => setForm((f) => ({ ...f, showPpg: !f.showPpg }))}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-[#0369A1] hover:underline"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Add PPG/Doctorate Qualification
                        </button>
                        {form.showPpg && (
                          <Input
                            className="mt-2"
                            value={form.ppgSpecific}
                            onChange={(e) => setForm((f) => ({ ...f, ppgSpecific: e.target.value }))}
                            placeholder="e.g. Ph.D / Doctorate in AI, ML"
                          />
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Diversity Hiring */}
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setOpenSections((s) => ({ ...s, diversity: !s.diversity }))
                    }
                    className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-[var(--ink)] hover:bg-[var(--canvas)]"
                  >
                    <span className="flex items-center gap-2">
                      <Users className="h-4 w-4 text-[#0369A1]" />
                      Diversity Hiring
                      <Badge tone="blue">New Add-on</Badge>
                    </span>
                    {openSections.diversity ? (
                      <ChevronUp className="h-4 w-4 text-[var(--muted)]" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-[var(--muted)]" />
                    )}
                  </button>
                  {openSections.diversity && (
                    <div className="space-y-4 border-t border-[var(--border)] bg-[var(--canvas)] p-4">
                      {/* Gender */}
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-[var(--ink)]">
                          Gender
                        </label>
                        <div className="flex flex-wrap gap-2">
                          <PillToggle
                            label="All candidates"
                            active={form.gender === "all"}
                            onClick={() => setForm((f) => ({ ...f, gender: "all" }))}
                          />
                          <PillToggle
                            label="Male candidates"
                            active={form.gender === "male"}
                            onClick={() => setForm((f) => ({ ...f, gender: "male" }))}
                          />
                          <PillToggle
                            label="Female candidates"
                            active={form.gender === "female"}
                            onClick={() => setForm((f) => ({ ...f, gender: "female" }))}
                          />
                        </div>
                      </div>

                      {/* Candidates with career break */}
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-[var(--ink)]">
                          Candidates with career break
                        </label>
                        <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                          <input
                            type="checkbox"
                            checked={form.careerBreak}
                            onChange={(e) =>
                              setForm((f) => ({ ...f, careerBreak: e.target.checked }))
                            }
                            className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                          />
                          <span>Women returning to work</span>
                        </label>
                      </div>

                      {/* Differently-abled */}
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-[var(--ink)]">
                          Differently-abled
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {[
                            ...DIFFERENTLY_ABLED_PRIMARY,
                            ...(showMoreDisability ? DIFFERENTLY_ABLED_MORE : []),
                          ].map((item) => (
                            <PillToggle
                              key={item}
                              label={item}
                              active={form.differentlyAbled === item}
                              onClick={() =>
                                setForm((f) => ({ ...f, differentlyAbled: item }))
                              }
                            />
                          ))}
                          <button
                            type="button"
                            onClick={() => setShowMoreDisability((v) => !v)}
                            className="text-xs font-semibold text-[#0369A1] hover:underline"
                          >
                            {showMoreDisability ? "Show less" : "+17 more"}
                          </button>
                        </div>
                      </div>

                      {/* Defence background personnel */}
                      <div className="space-y-2">
                        <label className="block text-xs font-semibold text-[var(--ink)]">
                          Defence background personnel
                        </label>
                        <div className="flex flex-wrap gap-2">
                          {DEFENCE_PILLS.map((item) => (
                            <PillToggle
                              key={item}
                              label={item}
                              active={form.defence === item}
                              onClick={() => setForm((f) => ({ ...f, defence: item }))}
                            />
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Additional Details */}
                <div>
                  <button
                    type="button"
                    onClick={() =>
                      setOpenSections((s) => ({ ...s, additional: !s.additional }))
                    }
                    className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-[var(--ink)] hover:bg-[var(--canvas)]"
                  >
                    <span className="flex items-center gap-2">
                      <SlidersHorizontal className="h-4 w-4 text-[#0369A1]" />
                      Additional Details
                    </span>
                    {openSections.additional ? (
                      <ChevronUp className="h-4 w-4 text-[var(--muted)]" />
                    ) : (
                      <ChevronDown className="h-4 w-4 text-[var(--muted)]" />
                    )}
                  </button>
                  {openSections.additional && (
                    <div className="space-y-4 border-t border-[var(--border)] bg-[var(--canvas)] p-4">
                      {/* Candidate details */}
                      <div className="space-y-2">
                        <p className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                          Candidate details
                        </p>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                              Candidate Category
                            </label>
                            <Select
                              value={form.candidateCategory}
                              onChange={(e) =>
                                setForm((f) => ({ ...f, candidateCategory: e.target.value }))
                              }
                            >
                              <option value="">All Categories</option>
                              <option value="General">General</option>
                              <option value="OBC">OBC</option>
                              <option value="SC">SC</option>
                              <option value="ST">ST</option>
                              <option value="EWS">EWS</option>
                            </Select>
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                              Candidate Age
                            </label>
                            <div className="flex flex-nowrap items-center gap-2">
                              <input
                                type="number"
                                aria-label="Minimum candidate age"
                                min={18}
                                max={80}
                                value={form.minAge}
                                onChange={(e) => setForm((f) => ({ ...f, minAge: e.target.value }))}
                                placeholder="Min"
                                className="h-10 w-24 shrink-0 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--faint)] focus:border-[var(--primary)] focus:ring-[3px] focus:ring-[var(--primary-soft)]"
                              />
                              <span className="shrink-0 whitespace-nowrap text-xs text-[var(--muted)]">
                                to
                              </span>
                              <input
                                type="number"
                                aria-label="Maximum candidate age"
                                min={18}
                                max={80}
                                value={form.maxAge}
                                onChange={(e) => setForm((f) => ({ ...f, maxAge: e.target.value }))}
                                placeholder="Max"
                                className="h-10 w-24 shrink-0 rounded-[10px] border border-[var(--border-strong)] bg-[var(--surface)] px-3 text-sm text-[var(--ink)] outline-none transition-colors placeholder:text-[var(--faint)] focus:border-[var(--primary)] focus:ring-[3px] focus:ring-[var(--primary-soft)]"
                              />
                              <span className="shrink-0 whitespace-nowrap text-xs text-[var(--muted)]">
                                Years
                              </span>
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Work details */}
                      <div className="space-y-2 border-t border-[var(--border)] pt-3">
                        <p className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                          Work details
                        </p>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                              Job type
                            </label>
                            <Select
                              value={form.jobType}
                              onChange={(e) => setForm((f) => ({ ...f, jobType: e.target.value }))}
                            >
                              <option value="">Any Job type</option>
                              <option value="Permanent">Permanent</option>
                              <option value="Contractual">Contractual</option>
                              <option value="Internship">Internship</option>
                            </Select>
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                              Employment type
                            </label>
                            <Select
                              value={form.employmentType}
                              onChange={(e) =>
                                setForm((f) => ({ ...f, employmentType: e.target.value }))
                              }
                            >
                              <option value="">Any Employment type</option>
                              <option value="Full Time">Full Time</option>
                              <option value="Part Time">Part Time</option>
                              <option value="Remote">Remote</option>
                            </Select>
                          </div>
                          <div>
                            <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                              Work permit for
                            </label>
                            <Input
                              value={form.workPermit}
                              onChange={(e) =>
                                setForm((f) => ({ ...f, workPermit: e.target.value }))
                              }
                              placeholder="e.g. India, USA, UAE"
                            />
                          </div>
                        </div>
                      </div>

                      {/* Display details */}
                      <div className="space-y-3 border-t border-[var(--border)] pt-3">
                        <p className="text-xs font-bold uppercase tracking-wide text-[var(--muted)]">
                          Display details
                        </p>
                        <div className="space-y-1.5">
                          <label className="block text-xs font-semibold text-[var(--ink)]">
                            Show
                          </label>
                          <div className="flex flex-wrap gap-2">
                            <PillToggle
                              label="All candidates"
                              active={form.displayShow === "all"}
                              onClick={() => setForm((f) => ({ ...f, displayShow: "all" }))}
                            />
                            <PillToggle
                              label="New registrations"
                              active={form.displayShow === "new"}
                              onClick={() => setForm((f) => ({ ...f, displayShow: "new" }))}
                            />
                            <PillToggle
                              label="Modified candidates"
                              active={form.displayShow === "modified"}
                              onClick={() => setForm((f) => ({ ...f, displayShow: "modified" }))}
                            />
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          <label className="block text-xs font-semibold text-[var(--ink)]">
                            Show only candidates with
                          </label>
                          <div className="flex flex-wrap gap-4">
                            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                              <input
                                type="checkbox"
                                checked={form.verifiedMobile}
                                onChange={(e) =>
                                  setForm((f) => ({ ...f, verifiedMobile: e.target.checked }))
                                }
                                className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                              />
                              <span>Mobile number available</span>
                            </label>
                            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                              <input
                                type="checkbox"
                                checked={form.verifiedEmail}
                                onChange={(e) =>
                                  setForm((f) => ({ ...f, verifiedEmail: e.target.checked }))
                                }
                                className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                              />
                              <span>Email address available</span>
                            </label>
                            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                              <input
                                type="checkbox"
                                checked={form.onlyWithResume}
                                onChange={(e) =>
                                  setForm((f) => ({ ...f, onlyWithResume: e.target.checked }))
                                }
                                className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                              />
                              <span>Attached resume</span>
                            </label>
                            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                              <input
                                type="checkbox"
                                checked={form.assessmentBacked}
                                onChange={(e) =>
                                  setForm((f) => ({ ...f, assessmentBacked: e.target.checked }))
                                }
                                className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                              />
                              <span>Assessment-backed (completed assessments)</span>
                            </label>
                          </div>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* 6. Active in + Primary Search CTA */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border)] pt-4">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 whitespace-nowrap text-sm font-semibold text-[var(--ink)]">
                    Active in -
                  </span>
                  <select
                    aria-label="Active in period"
                    value={form.activeInDays}
                    onChange={(e) => setForm((f) => ({ ...f, activeInDays: e.target.value }))}
                    className="h-8 w-auto shrink-0 cursor-pointer rounded-lg border border-[var(--border-strong)] bg-[var(--surface)] py-0 pl-2.5 pr-7 text-xs font-medium leading-8 text-[var(--ink)] outline-none transition-colors focus:border-[var(--primary)]"
                  >
                    {ACTIVE_IN_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <Button
                  variant="primary"
                  onClick={() => {
                    setViewMode("results");
                    void runSearch();
                  }}
                  disabled={isSearching}
                  className="px-6"
                >
                  <Search className="h-4 w-4" />
                  {isSearching ? "Searching..." : "Search candidates"}
                </Button>
              </div>
            </Card>

            {/* RIGHT 4 COLS: Recent Searches & Saved Searches */}
            <div className="space-y-6 lg:col-span-4">
              {/* Recent Searches */}
              <Card className="space-y-3 p-5">
                <div className="flex items-center justify-between border-b border-[var(--border)] pb-2.5">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                    <Clock className="h-4 w-4 text-[#0369A1]" />
                    Recent Searches
                  </h3>
                  {recentSearches.length > 0 && (
                    <button
                      type="button"
                      onClick={() => persistRecent([])}
                      className="text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]"
                    >
                      Clear
                    </button>
                  )}
                </div>

                {recentSearches.length === 0 ? (
                  <p className="text-xs text-[var(--muted)]">
                    Your recent searches will appear here after you run a search.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border)]">
                    {recentSearches.map((item) => (
                      <div key={item.id} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
                        <p className="line-clamp-2 text-xs font-medium text-[var(--ink)]">
                          {item.summary}
                        </p>
                        <div className="flex items-center gap-3 text-xs font-semibold text-[#0369A1]">
                          <button
                            type="button"
                            onClick={() => handleFillSearch(item)}
                            className="hover:underline"
                          >
                            Fill search
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSearchProfiles(item)}
                            className="hover:underline"
                          >
                            Search profiles
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Saved Searches */}
              <div
                id="saved-searches-panel"
                ref={savedSectionRef}
                className={highlightSaved ? "ring-2 ring-blue-500/40 rounded-2xl transition" : ""}
              >
              <Card className="space-y-3 p-5">
                <div className="flex items-center justify-between border-b border-[var(--border)] pb-2.5">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                    <Bookmark className="h-4 w-4 text-[#0369A1]" />
                    Saved Searches
                  <span className="text-[10px] font-medium text-[var(--muted)] ml-1">(this device)</span>
                  </h3>
                  <div className="flex items-center gap-2.5">
                    {savedSearches.length >= 2 && (
                      <button
                        type="button"
                        onClick={() => {
                          setCompareIdA(savedSearches[0]?.id || "");
                          setCompareIdB(savedSearches[1]?.id || "");
                          setCompareResult(null);
                          setCompareError("");
                          setCompareModalOpen(true);
                        }}
                        className="text-xs font-semibold text-[#0369A1] hover:underline"
                      >
                        Compare two
                      </button>
                    )}
                    {savedSearches.length > 3 && (
                      <button
                        type="button"
                        onClick={() => setShowAllSaved((v) => !v)}
                        className="text-xs font-semibold text-[#0369A1] hover:underline"
                      >
                        {showAllSaved ? "Show less" : "View all"}
                      </button>
                    )}
                  </div>
                </div>

                {savedSearches.length === 0 ? (
                  <p className="text-xs text-[var(--muted)]">
                    No saved searches yet. Click &ldquo;Save this search&rdquo; on the form to bookmark a query.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--border)]">
                    {visibleSavedSearches.map((item) => (
                      <div key={item.id} className="space-y-1.5 py-2.5 first:pt-0 last:pb-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-[var(--ink)]">
                            {item.name || "Saved Search"}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              persistSaved(savedSearches.filter((s) => s.id !== item.id))
                            }
                            className="text-[var(--muted)] hover:text-rose-600"
                            aria-label="Delete saved search"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <p className="line-clamp-2 text-xs text-[var(--muted)]">{item.summary}</p>
                        <div className="flex items-center gap-3 text-xs font-semibold text-[#0369A1]">
                          <button
                            type="button"
                            onClick={() => handleFillSearch(item)}
                            className="hover:underline"
                          >
                            Fill search
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSearchProfiles(item)}
                            className="hover:underline"
                          >
                            Search profiles
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
              </div>
            </div>
          </div>

          {/* LIVE SEARCH RESULTS — hidden until a search/filter is applied */}
          {(hasSearched || isSearching || searchError) && (
          <div ref={resultsRef} className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <h2 className="text-lg font-bold text-[var(--ink)]">
                  Matching Candidates ({totalResults})
                </h2>
                {!isSearching && !searchError && hasSearched && <small role="status">{results.length} shown in {elapsedMs} ms</small>}
                {!searchError && results.length > 0 && (
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--ink)]">
                    <input
                      type="checkbox"
                      checked={selectedCandidates.length === results.length && results.length > 0}
                      onChange={toggleSelectAll}
                      className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                    />
                    <span>Select all</span>
                  </label>
                )}
              </div>

              {!searchError && selectedCandidates.length > 0 && (
                <Button variant="primary" className="px-3 py-1.5 text-xs" onClick={() => setActiveTab("nvite")}>
                  <Send className="h-3.5 w-3.5" />
                  Compose NVite for {selectedCandidates.length} selected
                </Button>
              )}
            </div>

            {selectionNotice && !searchError && (
              <div className="flex items-center justify-between rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-xs text-sky-800">
                <span>{selectionNotice}</span>
                <button
                  type="button"
                  onClick={() => setSelectionNotice("")}
                  className="font-semibold underline"
                >
                  Dismiss
                </button>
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
                <Button
                  variant="secondary"
                  className="px-3 py-1 text-xs"
                  onClick={() => void runSearch(lastAttemptedFormRef.current, false, searchErrorOffset)}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {searchErrorOffset > 0 ? "Retry load more" : "Retry"}
                </Button>
              </div>
            )}

            {hasSearched && !isSearching && !searchError && results.length === 0 ? (
              <EmptyState
                icon={<Search className="h-6 w-6" />}
                title="No matching candidates found"
                description="Try broadening your Boolean keywords, relaxing experience or salary bounds, or changing 'Active in' to All."
                action={
                  <Button variant="secondary" onClick={handleResetForm}>
                    Reset Filters
                  </Button>
                }
              />
            ) : results.length > 0 ? (
              <div className="grid grid-cols-1 gap-4">
                {results.map((candidate) => {
                  const isSelected = validSelectedIds.has(candidate.id);
                  const isSavedForLater = savedProfileIds.has(candidate.id);
                  return (
                    <Card
                      key={candidate.id}
                      className={`p-5 transition-colors ${
                        isSelected ? "border-[#0369A1] bg-[#E0F2FE]/20" : ""
                      }`}
                    >
                      <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
                        <div className="flex items-start gap-3.5">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            onChange={() => toggleSelectCandidate(candidate.id)}
                            aria-label={`Select ${candidate.fullName}`}
                            className="mt-2 h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                          />
                          <Avatar name={candidate.fullName} size="md" />
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2">
                              <h3 className="text-base font-bold text-[var(--ink)]">
                                {candidate.fullName}
                              </h3>
                              {candidate.hasResume && (
                                <Badge tone="blue">
                                  <FileText className="mr-1 h-3 w-3" />
                                  Resume
                                </Badge>
                              )}
                              {candidate.atsScore !== null && (
                                <Badge tone="green">ATS {candidate.atsScore}%</Badge>
                              )}
                              {candidate.inOrgPipeline && candidate.stage && (
                                <Badge tone="neutral">{candidate.stage}</Badge>
                              )}
                            </div>

                            <p className="text-sm font-medium text-[var(--ink)]">
                              {candidate.headline || "Candidate Profile"}
                            </p>

                            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--muted)]">
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3.5 w-3.5" />
                                {candidate.city || "Location not set"}
                              </span>
                              {candidate.noticePeriod && (
                                <span>Notice: {candidate.noticePeriod}</span>
                              )}
                              {candidate.currentCtc && (
                                <span>CTC: {candidate.currentCtc}</span>
                              )}
                              <span>{formatUpdatedLabel(candidate.updatedAt)}</span>
                            </div>

                            {candidate.summary && (
                              <p className="line-clamp-2 text-xs text-[var(--muted)]">
                                {candidate.summary}
                              </p>
                            )}

                            {candidate.skills.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {candidate.skills.slice(0, 10).map((skill) => (
                                  <span
                                    key={skill}
                                    className="rounded-md border border-[var(--border)] bg-[var(--canvas)] px-2 py-0.5 text-xs font-medium text-[var(--ink)]"
                                  >
                                    {skill}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 md:shrink-0">
                          <Button
                            variant="primary"
                            className="px-3 py-1.5 text-xs"
                            onClick={() => {
                              setNviteStatus(null);
                              setSingleNviteCandidate(candidate);
                            }}
                          >
                            <Send className="h-3.5 w-3.5" />
                            Send NVite
                          </Button>
                          <Button
                            variant="secondary"
                            className="px-3 py-1.5 text-xs"
                            onClick={() => toggleSaveProfileForLater(candidate)}
                          >
                            {isSavedForLater ? (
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
                          {candidate.hasResume && candidate.defaultResumeId && (
                            <Button
                              variant="secondary"
                              className="px-3 py-1.5 text-xs"
                              disabled={downloadingId === candidate.id}
                              onClick={() => void handleDownloadResume(candidate)}
                            >
                              <Download className="h-3.5 w-3.5" />
                              {downloadingId === candidate.id ? "Downloading..." : "Resume"}
                            </Button>
                          )}
                          <Button
                            variant="secondary"
                            className="px-3 py-1.5 text-xs"
                            onClick={() =>
                              navigate(`/employer/communication?candidateId=${candidate.id}`)
                            }
                          >
                            <MessageSquare className="h-3.5 w-3.5" />
                            Message
                          </Button>
                          <Button
                            variant="ghost"
                            className="px-3 py-1.5 text-xs"
                            onClick={() => openCandidateDrawer(candidate, "results", "overview")}
                          >
                            <UserCheck className="h-3.5 w-3.5" />
                            Profile
                          </Button>
                        </div>
                      </div>
                    </Card>
                  );
                })}

                {hasMoreResults && (
                  <div className="flex flex-col items-center gap-2 pt-2">
                    <p className="text-xs text-[var(--muted)]">
                      Showing {results.length} of {totalResults} matching candidates
                    </p>
                    <Button
                      variant="secondary"
                      disabled={isLoadingMore || isSearching}
                      onClick={() => void runSearch(lastAttemptedFormRef.current, false, nextOffset)}
                    >
                      {isLoadingMore ? "Loading more..." : "Load more candidates"}
                    </Button>
                  </div>
                )}
              </div>
            ) : null}
          </div>
          )}
        </div>
        )
      ) : (
        /* SEND NVITE TAB */
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Card className="lg:col-span-8 space-y-5 p-6">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div>
                <h2 className="text-base font-bold text-[var(--ink)]">Send NVite</h2>
                <p className="text-xs text-[var(--muted)]">
                  Send personalized job invitations via In-App, Email, and WhatsApp channels. Use{" "}
                  <code className="rounded bg-[var(--canvas)] px-1 py-0.5">{"{{name}}"}</code> to personalize.
                </p>
              </div>
              <Badge tone="blue">{selectedCandidates.length} Selected</Badge>
            </div>

            {nviteStatus && (
              <div
                className={`rounded-xl border px-4 py-3 text-sm ${
                  nviteStatus.type === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-rose-200 bg-rose-50 text-rose-700"
                }`}
              >
                {nviteStatus.text}
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                  Attach Job Opening (Optional)
                </label>
                <Select value={nviteJobId} onChange={(e) => setNviteJobId(e.target.value)}>
                  <option value="">General Talent Outreach</option>
                  {jobsList.map((job) => (
                    <option key={job.id} value={job.id}>
                      {job.title}
                    </option>
                  ))}
                </Select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                  Delivery Channel
                </label>
                <Select
                  value={nviteChannel}
                  onChange={(e) =>
                    setNviteChannel(
                      e.target.value as "ALL" | "IN_APP" | "EMAIL" | "WHATSAPP",
                    )
                  }
                >
                  <option value="ALL">All Channels (In-App + Email + WhatsApp)</option>
                  <option value="EMAIL">Email Only</option>
                  <option value="IN_APP">In-App Inbox Only</option>
                  <option value="WHATSAPP">WhatsApp Only</option>
                </Select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                Subject
              </label>
              <Input
                value={nviteSubject}
                onChange={(e) => setNviteSubject(e.target.value)}
                placeholder="Invitation subject line"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                Invitation Message
              </label>
              <textarea
                aria-label="Invitation message"
                rows={7}
                value={nviteBody}
                onChange={(e) => setNviteBody(e.target.value)}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 text-sm text-[var(--ink)] focus:border-[#0369A1] focus:outline-none focus:ring-2 focus:ring-[#0369A1]/20"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
              <Button variant="secondary" onClick={() => setActiveTab("search")}>
                Back to Search candidates
              </Button>
              <Button
                variant="primary"
                disabled={nviteSending || selectedCandidates.length === 0}
                onClick={() => void sendNviteToTargets(selectedCandidates)}
              >
                <Send className="h-4 w-4" />
                {nviteSending
                  ? "Sending NVite..."
                  : `Send NVite to ${selectedCandidates.length} candidate${
                      selectedCandidates.length === 1 ? "" : "s"
                    }`}
              </Button>
            </div>
          </Card>

          <Card className="lg:col-span-4 space-y-3 p-5">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-2.5">
              <h3 className="flex items-center gap-2 text-sm font-bold text-[var(--ink)]">
                <Mail className="h-4 w-4 text-[#0369A1]" />
                Selected Recipients ({selectedCandidates.length})
              </h3>
              {selectedCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedIds(new Set())}
                  className="text-xs font-medium text-[var(--muted)] hover:text-[var(--ink)]"
                >
                  Clear all
                </button>
              )}
            </div>

            {selectedCandidates.length === 0 ? (
              <div className="space-y-3 py-4 text-center">
                <Sparkles className="mx-auto h-7 w-7 text-[#0369A1]" />
                <p className="text-xs text-[var(--muted)]">
                  No candidates selected yet. Check candidates in Search candidates to include them here.
                </p>
                <Button variant="secondary" className="px-3 py-1.5 text-xs" onClick={() => setActiveTab("search")}>
                  Browse Search results
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            ) : (
              <div className="max-h-96 space-y-2 overflow-y-auto pr-1">
                {selectedCandidates.map((c) => (
                  <div
                    key={c.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--canvas)] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-bold text-[var(--ink)]">{c.fullName}</p>
                      <p className="truncate text-xs text-[var(--muted)]">{c.email}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => toggleSelectCandidate(c.id)}
                      className="text-[var(--muted)] hover:text-rose-600"
                      aria-label={`Remove ${c.fullName}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* Save Search Modal */}
      <Modal
        open={saveModalOpen}
        onClose={() => setSaveModalOpen(false)}
        title="Save Search Query"
      >
        <div className="space-y-4">
          <p className="text-xs text-[var(--muted)]">{buildSearchSummary(form)}</p>
          <div>
            <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
              Search Name
            </label>
            <Input
              value={saveSearchName}
              onChange={(e) => setSaveSearchName(e.target.value)}
              placeholder="e.g. Senior React & Node.js (Hyderabad)"
            />
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setSaveModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={handleSaveCurrentSearch}>
              <Check className="h-4 w-4" />
              Save Search
            </Button>
          </div>
        </div>
      </Modal>

      {/* Single Candidate NVite Modal */}
      <Modal
        open={Boolean(singleNviteCandidate)}
        onClose={() => {
          setSingleNviteCandidate(null);
          setNviteStatus(null);
        }}
        title={`Send NVite to ${singleNviteCandidate?.fullName || ""}`}
      >
        {singleNviteCandidate && (
          <div className="space-y-4">
            {nviteStatus && (
              <div
                className={`rounded-xl border px-3 py-2 text-xs ${
                  nviteStatus.type === "success"
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800"
                    : "border-rose-200 bg-rose-50 text-rose-700"
                }`}
              >
                {nviteStatus.text}
              </div>
            )}
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                Subject
              </label>
              <Input
                value={nviteSubject}
                onChange={(e) => setNviteSubject(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                Message
              </label>
              <textarea
                aria-label="Single candidate NVite message"
                rows={5}
                value={nviteBody}
                onChange={(e) => setNviteBody(e.target.value)}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--ink)] focus:border-[#0369A1] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setSingleNviteCandidate(null)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                disabled={nviteSending}
                onClick={() => void sendNviteToTargets([singleNviteCandidate])}
              >
                <Send className="h-4 w-4" />
                {nviteSending ? "Sending..." : "Send NVite"}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      {/* Compare Two Saved Searches Modal (MC-010) */}
      <Modal
        open={compareModalOpen}
        onClose={() => setCompareModalOpen(false)}
        title="Compare Saved Searches"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                Search A
              </label>
              <Select value={compareIdA} onChange={(e) => setCompareIdA(e.target.value)}>
                {savedSearches.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name || s.summary}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-[var(--ink)]">
                Search B
              </label>
              <Select value={compareIdB} onChange={(e) => setCompareIdB(e.target.value)}>
                {savedSearches.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name || s.summary}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="flex justify-end">
            <Button
              variant="primary"
              disabled={isComparing || !compareIdA || !compareIdB}
              onClick={() => void handleCompareSavedSearches()}
            >
              {isComparing ? "Comparing..." : "Compare"}
            </Button>
          </div>

          {compareError && (
            <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {compareError}
            </p>
          )}

          {compareResult && (
            <div className="space-y-3 border-t border-[var(--border)] pt-3">
              {compareResult.truncated && (
                <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800">
                  Comparison reflects the first 100 profiles per search ({compareResult.totalA} total in A,{" "}
                  {compareResult.totalB} total in B).
                </p>
              )}
              <div className="grid grid-cols-3 gap-2 text-center" data-testid="saved-search-compare-counts">
                <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-2.5">
                  <p className="text-lg font-bold tabular-nums text-[var(--ink)]">
                    {compareResult.onlyA.length}
                  </p>
                  <p className="truncate text-[11px] text-[var(--muted)]">Only in A</p>
                </div>
                <div className="rounded-xl border border-[#0369A1]/30 bg-[#E0F2FE]/50 p-2.5">
                  <p className="text-lg font-bold tabular-nums text-[#0369A1]">
                    {compareResult.shared.length}
                  </p>
                  <p className="text-[11px] text-[#0369A1]">Shared</p>
                </div>
                <div className="rounded-xl border border-[var(--border)] bg-[var(--canvas)] p-2.5">
                  <p className="text-lg font-bold tabular-nums text-[var(--ink)]">
                    {compareResult.onlyB.length}
                  </p>
                  <p className="truncate text-[11px] text-[var(--muted)]">Only in B</p>
                </div>
              </div>
              <div className="grid max-h-48 grid-cols-3 gap-2 overflow-y-auto text-[11px]">
                <ul className="space-y-1">
                  {compareResult.onlyA.slice(0, 15).map((c) => (
                    <li key={c.id} className="truncate rounded bg-[var(--canvas)] px-2 py-1 text-[var(--ink)]">
                      {c.fullName}
                    </li>
                  ))}
                </ul>
                <ul className="space-y-1">
                  {compareResult.shared.slice(0, 15).map((c) => (
                    <li key={c.id} className="truncate rounded bg-[#E0F2FE]/40 px-2 py-1 font-medium text-[#0369A1]">
                      {c.fullName}
                    </li>
                  ))}
                </ul>
                <ul className="space-y-1">
                  {compareResult.onlyB.slice(0, 15).map((c) => (
                    <li key={c.id} className="truncate rounded bg-[var(--canvas)] px-2 py-1 text-[var(--ink)]">
                      {c.fullName}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Candidate Detail & Inline Resume Drawer */}
      {needsJobs && jobLoadError && <p role="alert">{jobLoadError}</p>}
      <CandidateDetailDrawer
        candidate={profileCandidate}
        initialTab={drawerInitialTab}
        onTabChange={setDrawerTab}
        onClose={closeCandidateDrawer}
        initialJobId={activeReviewJobId}
        onJobScopeChange={setActiveReviewJobId}
        hasPrev={canStepPrev}
        hasNext={canStepNext}
        positionLabel={drawerPositionLabel}
        onPrev={() => {
          if (canStepPrev) setProfileCandidate(activeDrawerList[activeDrawerIndex - 1]);
        }}
        onNext={() => {
          if (canStepNext) setProfileCandidate(activeDrawerList[activeDrawerIndex + 1]);
        }}
        isSaved={Boolean(profileCandidate && savedProfileIds.has(profileCandidate.id))}
        onToggleSave={(c: CandidateDrawerSummary) => {
          const target = results.find((r) => r.id === c.id) ?? profileCandidate ?? (c as SearchCandidate);
          toggleSaveProfileForLater(target);
        }}
        onDownloadResume={(c, resumeId) => void handleDownloadResume(c, resumeId)}
        downloadingId={downloadingId}
        onSendNvite={(c) => {
          const target = results.find((r) => r.id === c.id) ?? profileCandidate ?? (c as SearchCandidate);
          setProfileCandidate(null);
          setNviteStatus(null);
          setSingleNviteCandidate(target);
        }}
        onMessageCandidate={(c) => navigate(`/employer/communication?candidateId=${c.id}`)}
        onSearchSimilar={(skills) => {
          const simForm = { ...DEFAULT_FORM, keywords: skills.join(", ") };
          setForm(simForm);
          setViewMode("results");
          void runSearch(simForm, true);
        }}
        note={profileCandidate ? notesByCandidate[profileCandidate.id] || "" : ""}
        onSaveNote={(candidateId, note) =>
          setNotesByCandidate((prev) => ({ ...prev, [candidateId]: note }))
        }
        availableJobs={jobsList}
        onScoreUpdated={(candidateId, atsScore, matchScore, jobTitle) => {
          const scoreBasis = jobTitle
            ? `Application match for ${jobTitle}`
            : atsScore !== null
              ? "Résumé ATS score"
              : "Score unavailable";
          setResults((prev) =>
            prev.map((r) =>
              r.id === candidateId ? { ...r, atsScore, matchScore, scoreBasis } : r,
            ),
          );
          searchPages.clear();
          setProfileCandidate((prev) =>
            prev && prev.id === candidateId ? { ...prev, atsScore, matchScore, scoreBasis } : prev,
          );
        }}
      />
    </div>
  );
}

export default AdvancedSearchPage;

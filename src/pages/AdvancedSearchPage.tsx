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
import { ResdexResultsView } from "../components/ResdexResultsView";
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
  const { jobsList } = useAppState();

  const userKey = user?.id || user?.email || "guest";
  const recentStorageKey = `makerscorner.resdex.recent.${userKey}`;
  const savedStorageKey = `makerscorner.resdex.saved.${userKey}`;
  const savedProfilesKey = `makerscorner.resdex.profiles.${userKey}`;

  // Keyboard-navigable tabs ("search" | "nvite")
  const [activeTab, setActiveTab] = useState<ActiveTab>("search");
  const [focusedTab, setFocusedTab] = useState<ActiveTab>("search");
  const searchTabRef = useRef<HTMLButtonElement | null>(null);
  const nviteTabRef = useRef<HTMLButtonElement | null>(null);

  // Profiles saved for later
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

  // Live search results
  const [viewMode, setViewMode] = useState<"form" | "results">("form");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [searchEngine, setSearchEngine] = useState("");
  const [results, setResults] = useState<SearchCandidate[]>([]);
  const [totalResults, setTotalResults] = useState(0);
  const [hasMoreResults, setHasMoreResults] = useState(false);
  const [nextOffset, setNextOffset] = useState(0);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [settledQueryLabel, setSettledQueryLabel] = useState("");
  const [hasSearched, setHasSearched] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchErrorOffset, setSearchErrorOffset] = useState<number>(0);
  const [queryWarning, setQueryWarning] = useState("");
  const [selectionNotice, setSelectionNotice] = useState("");
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [profileCandidate, setProfileCandidate] = useState<SearchCandidate | null>(null);
  const [drawerInitialTab, setDrawerInitialTab] = useState<"overview" | "resume">("overview");
  const [notesByCandidate, setNotesByCandidate] = useState<Record<string, string>>({});

  const activeSearchAbortRef = useRef<AbortController | null>(null);
  const searchRequestIdRef = useRef(0);
  const lastAttemptedFormRef = useRef<SearchFormState>(DEFAULT_FORM);

  useEffect(() => {
    return () => {
      activeSearchAbortRef.current?.abort();
    };
  }, []);

  // Selection + Send NVite state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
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

  const resultsRef = useRef<HTMLDivElement | null>(null);

  // Load recent, saved searches, and saved profiles from localStorage
  useEffect(() => {
    try {
      const rawRecent = localStorage.getItem(recentStorageKey);
      setRecentSearches(rawRecent ? JSON.parse(rawRecent) : []);
      const rawSaved = localStorage.getItem(savedStorageKey);
      setSavedSearches(rawSaved ? JSON.parse(rawSaved) : []);
      const rawProfiles = localStorage.getItem(savedProfilesKey);
      setSavedProfiles(rawProfiles ? JSON.parse(rawProfiles) : []);
    } catch {
      setRecentSearches([]);
      setSavedSearches([]);
      setSavedProfiles([]);
    }
  }, [recentStorageKey, savedStorageKey, savedProfilesKey]);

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
      setSavedProfiles((prev) => {
        const exists = prev.some((p) => p.id === candidate.id);
        const next = exists
          ? prev.filter((p) => p.id !== candidate.id)
          : [candidate, ...prev];
        try {
          localStorage.setItem(savedProfilesKey, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    [savedProfilesKey],
  );

  const savedProfileIds = useMemo(
    () => new Set(savedProfiles.map((p) => p.id)),
    [savedProfiles],
  );

  const runSearch = useCallback(
    async (overrideForm?: SearchFormState, recordRecent = true, offset = 0) => {
      const startedAt = performance.now();
      const isPagination = offset > 0;
      const activeForm = overrideForm ?? (isPagination ? lastAttemptedFormRef.current : form);
      lastAttemptedFormRef.current = activeForm;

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
      setHasSearched(true);

      try {
        const params = new URLSearchParams();
        if (activeForm.keywords.trim()) params.set("q", activeForm.keywords.trim());
        params.set("booleanMode", activeForm.booleanMode ? "1" : "0");
        params.set("mandatory", activeForm.mandatory ? "1" : "0");
        params.set("searchIn", activeForm.searchIn);
        if (activeForm.excludeKeywords.trim()) params.set("exclude", activeForm.excludeKeywords.trim());
        if (activeForm.itSkills.trim()) params.set("itSkills", activeForm.itSkills.trim());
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
        if (activeForm.excludeCompany.trim()) params.set("excludeCompany", activeForm.excludeCompany.trim());
        if (activeForm.designation.trim()) params.set("designation", activeForm.designation.trim());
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
        if (activeForm.jobType.trim()) params.set("jobType", activeForm.jobType.trim());
        if (activeForm.employmentType.trim()) {
          params.set("employmentType", activeForm.employmentType.trim());
        }
        if (activeForm.workPermit.trim()) params.set("workPermit", activeForm.workPermit.trim());
        if (activeForm.displayShow !== "all") params.set("displayShow", activeForm.displayShow);
        if (activeForm.verifiedMobile) params.set("verifiedMobile", "1");
        if (activeForm.verifiedEmail) params.set("verifiedEmail", "1");
        if (activeForm.onlyWithResume) params.set("attachedResume", "1");

        if (activeForm.activeInDays !== "all") params.set("activeInDays", activeForm.activeInDays);
        params.set("limit", "40");
        params.set("offset", String(offset));

        const token = getToken();
        const res = await fetch(`/api/candidates/search?${params.toString()}`, {
          credentials: "include",
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          signal: controller.signal,
        });
        if (!res.ok) {
          const errPayload = await res.json().catch(() => ({}));
          throw new Error(errPayload.error || `Search failed (${res.status})`);
        }
        const data = await res.json();
        if (requestId !== searchRequestIdRef.current) return;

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
          setSelectedIds((prev) => {
            if (prev.size > 0) {
              setSelectionNotice("Previous selections were cleared for the new search.");
            } else {
              setSelectionNotice("");
            }
            return new Set();
          });
          setSettledQueryLabel(buildSearchSummary(activeForm));
        }

        setElapsedMs(Math.round(performance.now() - startedAt));
        setSearchEngine(typeof data.engine === "string" ? data.engine : "");
        setTotalResults(serverTotal);
        setHasMoreResults(serverHasMore);
        setNextOffset(serverOffset + list.length);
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
        if (!isPagination) {
          setResults([]);
          setTotalResults(0);
          setHasMoreResults(false);
          setNextOffset(0);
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
    [form, persistRecent, recentSearches],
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
        const next = [...additions, ...prev];
        try {
          localStorage.setItem(savedProfilesKey, JSON.stringify(next));
        } catch {
          // ignore storage errors
        }
        return next;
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
    setSettledQueryLabel("");
    setSearchError("");
    setSearchErrorOffset(0);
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
      const res = await fetch(`/api/resumes/${encodeURIComponent(targetResumeId)}/download`, {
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
        const res = await fetch("/api/messages/nvite", {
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
                    onClick={() => {
                      setDrawerInitialTab("overview");
                      setProfileCandidate(p);
                    }}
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
            onLoadMore={() => void runSearch(lastAttemptedFormRef.current, false, nextOffset)}
            onRetry={() => void runSearch(lastAttemptedFormRef.current, false, searchErrorOffset)}
            isSearching={isSearching}
            elapsedMs={elapsedMs}
            searchEngine={searchEngine}
            searchError={searchError}
            queryWarning={queryWarning}
            activeInDays={form.activeInDays}
            onActiveInChange={(days) => {
              const updated = { ...form, activeInDays: days };
              setForm(updated);
              void runSearch(updated, false, 0);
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
            onViewProfile={(c, tab) => {
              setDrawerInitialTab(tab ?? "overview");
              setProfileCandidate(c);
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

                <Input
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
                />

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--ink)]">
                    <input
                      type="checkbox"
                      checked={form.mandatory}
                      onChange={(e) => setForm((f) => ({ ...f, mandatory: e.target.checked }))}
                      className="h-4 w-4 rounded border-[var(--border)] accent-[#0369A1]"
                    />
                    <span>Mark all keywords as mandatory</span>
                  </label>

                  <div className="flex items-center gap-2">
                    <span className="shrink-0 whitespace-nowrap text-xs font-medium text-[var(--muted)]">
                      Search keyword in
                    </span>
                    <select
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
                            onClick={() => {
                              setDrawerInitialTab("overview");
                              setProfileCandidate(candidate);
                            }}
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
        onClose={() => setSingleNviteCandidate(null)}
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

      {/* Candidate Detail & Inline Resume Drawer */}
      <CandidateDetailDrawer
        candidate={profileCandidate}
        initialTab={drawerInitialTab}
        onClose={() => setProfileCandidate(null)}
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
      />
    </div>
  );
}

export default AdvancedSearchPage;

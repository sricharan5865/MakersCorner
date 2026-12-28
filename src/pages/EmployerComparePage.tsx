import { useEffect, useMemo, useRef, useState } from "react"
import { getToken } from "../lib/authToken"
import {
  Brain,
  Check,
  Columns3,
  RefreshCw,
  Search,
  Sparkles,
  Users,
  X,
} from "lucide-react"
import {
  AlgorithmBreakdownCard,
  type ScoreBreakdownData,
} from "../components/AlgorithmBreakdownCard"
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Modal,
  Progress,
  Select,
} from "../components/ui"

interface ApiJob {
  id: string
  title: string
  department?: string | null
  location?: string | null
  skills?: string[] | null
}

interface ApiApplication {
  id: string
  jobId: string
  stage: string
  matchScore?: number | null
  aiDecision?: string | null
  scoreBreakdown?: ScoreBreakdownData | string | null
  coverNote?: string | null
  createdAt?: string
  job?: ApiJob | null
  candidate?: {
    id: string
    headline?: string | null
    city?: string | null
    skills?: string[] | null
    experienceYears?: number | null
    expectedCtcLakhs?: number | null
    noticePeriodDays?: number | null
    summary?: string | null
    user?: {
      id: string
      fullName?: string | null
      email?: string | null
    } | null
  } | null
}

interface CompareRow {
  applicationId: string
  candidateId: string
  name: string
  email: string
  jobId: string
  jobTitle: string
  jobSkills: string[]
  stage: string
  matchScore: number
  aiDecision: string
  scoreBreakdown: ScoreBreakdownData
  skills: string[]
  noticePeriodDays: number | null
  expectedCtcLakhs: number | null
  aiSummary: string
  city: string
  experienceYears: number | null
}

function parseScoreBreakdown(
  raw: ScoreBreakdownData | string | null | undefined,
  fallbackScore: number,
  candidateSkills: string[],
  jobSkills: string[],
): ScoreBreakdownData {
  let parsed: ScoreBreakdownData = {}
  if (raw && typeof raw === "string") {
    try {
      parsed = JSON.parse(raw) as ScoreBreakdownData
    } catch {
      parsed = {}
    }
  } else if (raw && typeof raw === "object") {
    parsed = raw
  }

  const lowerCand = new Set(candidateSkills.map((s) => s.toLowerCase()))
  const computedMatched =
    parsed.matchedSkills ??
    jobSkills.filter((skill) => lowerCand.has(skill.toLowerCase()))
  const computedMissing =
    parsed.missingSkills ??
    jobSkills.filter((skill) => !lowerCand.has(skill.toLowerCase()))

  return {
    skills: parsed.skills ?? parsed.skillScore,
    semantic: parsed.semantic ?? parsed.semanticScore,
    experience: parsed.experience ?? parsed.experienceScore,
    location: parsed.location ?? parsed.locationScore,
    salary: parsed.salary ?? parsed.salaryScore,
    matchedSkills: computedMatched,
    missingSkills: computedMissing,
    confidence:
      parsed.confidence ??
      (fallbackScore >= 75 ? "HIGH" : fallbackScore >= 50 ? "MEDIUM" : "LOW"),
    offerAcceptancePct: parsed.offerAcceptancePct ?? parsed.offerAcceptanceProb,
    dropoutRisk: parsed.dropoutRisk,
    estTimeToHireDays: parsed.estTimeToHireDays ?? parsed.estimatedTthDays,
    orgRecordsCount: parsed.orgRecordsCount,
    isHeuristicBaseline: parsed.isHeuristicBaseline,
    predictionBasis: parsed.predictionBasis,
    summary: parsed.summary,
  }
}

function formatNotice(days: number | null): string {
  if (days === null || !Number.isFinite(days)) return "Not specified"
  if (days <= 0) return "Immediate"
  if (days === 1) return "1 day"
  return `${days} days`
}

function formatCtc(lakhs: number | null): string {
  if (lakhs === null || !Number.isFinite(lakhs)) return "Not specified"
  return `₹${lakhs} LPA`
}

function getDecisionTone(decision: string): "green" | "blue" | "amber" | "red" | "neutral" {
  const norm = decision.toUpperCase()
  if (norm === "AUTO_SHORTLIST") return "green"
  if (norm === "RECOMMEND_INTERVIEW") return "blue"
  if (norm === "HOLD_REVIEW") return "amber"
  if (norm === "AUTO_REJECT") return "red"
  return "neutral"
}

export function EmployerComparePage() {
  const [jobs, setJobs] = useState<ApiJob[]>([])
  const [applications, setApplications] = useState<CompareRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [selectedJobId, setSelectedJobId] = useState<string>("all")
  const [searchQuery, setSearchQuery] = useState("")
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [xaiModalCandidate, setXaiModalCandidate] = useState<CompareRow | null>(null)
  const [notice, setNotice] = useState("")
  const abortRef = useRef<AbortController | null>(null)

  const fetchComparisonData = async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    const { signal } = controller

    const token = getToken()
    setLoading(true)
    setError("")
    try {
      const headers: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {}
      const [jobsRes, appsRes] = await Promise.all([
        fetch("/api/jobs", { credentials: "include", headers, signal }),
        fetch("/api/applications?limit=100", { credentials: "include", headers, signal }),
      ])

      if (signal.aborted) return

      if (!jobsRes.ok || !appsRes.ok) {
        throw new Error(
          `Failed to load data (Jobs: ${jobsRes.status}, Applications: ${appsRes.status})`,
        )
      }

      const jobsJson = (await jobsRes.json()) as { jobs?: ApiJob[] }
      const appsJson = (await appsRes.json()) as { applications?: ApiApplication[] }
      if (signal.aborted) return

      const loadedJobs = jobsJson.jobs ?? []
      setJobs(loadedJobs)

      const mappedApps: CompareRow[] = (appsJson.applications ?? []).map((app) => {
        const candSkills = app.candidate?.skills ?? []
        const jobSkills = app.job?.skills ?? []
        const score = typeof app.matchScore === "number" ? app.matchScore : 0
        const breakdown = parseScoreBreakdown(app.scoreBreakdown, score, candSkills, jobSkills)
        const decision =
          app.aiDecision && app.aiDecision !== "PENDING"
            ? app.aiDecision
            : score >= 80
              ? "AUTO_SHORTLIST"
              : score >= 65
                ? "RECOMMEND_INTERVIEW"
                : score >= 40
                  ? "HOLD_REVIEW"
                  : "AUTO_REJECT"

        return {
          applicationId: app.id,
          candidateId: app.candidate?.id || app.id,
          name: app.candidate?.user?.fullName || "Candidate",
          email: app.candidate?.user?.email || "",
          jobId: app.jobId,
          jobTitle: app.job?.title || "Open Role",
          jobSkills,
          stage: app.stage || "APPLIED",
          matchScore: score,
          aiDecision: decision,
          scoreBreakdown: breakdown,
          skills: candSkills,
          noticePeriodDays: app.candidate?.noticePeriodDays ?? null,
          expectedCtcLakhs: app.candidate?.expectedCtcLakhs ?? null,
          aiSummary:
            breakdown.summary ||
            app.candidate?.summary ||
            app.coverNote ||
            `${app.candidate?.headline || "Applicant"} — ${score}% composite match for ${app.job?.title || "role"}.`,
          city: app.candidate?.city || "—",
          experienceYears: app.candidate?.experienceYears ?? null,
        }
      })

      setApplications(mappedApps)
      setSelectedIds((prev) => {
        const validPrev = prev.filter((id) => mappedApps.some((a) => a.applicationId === id))
        if (validPrev.length >= 2) return validPrev
        return mappedApps.slice(0, Math.min(3, mappedApps.length)).map((a) => a.applicationId)
      })
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return
      if (signal.aborted) return
      setError(err instanceof Error ? err.message : "Failed to load candidates")
    } finally {
      if (!signal.aborted) {
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    void fetchComparisonData()
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const filteredApplications = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return applications.filter((row) => {
      if (selectedJobId !== "all" && row.jobId !== selectedJobId) return false
      if (!q) return true
      return (
        row.name.toLowerCase().includes(q) ||
        row.jobTitle.toLowerCase().includes(q) ||
        row.skills.some((s) => s.toLowerCase().includes(q))
      )
    })
  }, [applications, selectedJobId, searchQuery])

  const selectedCandidates = useMemo(
    () =>
      selectedIds
        .map((id) => applications.find((a) => a.applicationId === id))
        .filter((a): a is CompareRow => Boolean(a)),
    [selectedIds, applications],
  )

  // Shared skills across all selected candidates
  const sharedSkills = useMemo(() => {
    if (selectedCandidates.length < 2) return []
    const first = new Set(selectedCandidates[0].skills.map((s) => s.toLowerCase()))
    const common = selectedCandidates[0].skills.filter((skill) =>
      selectedCandidates
        .slice(1)
        .every((c) => c.skills.some((cs) => cs.toLowerCase() === skill.toLowerCase())),
    )
    return Array.from(new Set(common)).filter((s) => first.has(s.toLowerCase()))
  }, [selectedCandidates])

  const toggleCandidate = (applicationId: string) => {
    if (selectedIds.includes(applicationId)) {
      setNotice("")
      setSelectedIds((prev) => prev.filter((id) => id !== applicationId))
      return
    }
    if (selectedIds.length >= 4) {
      setNotice("You can compare up to 4 candidates side-by-side at once.")
      return
    }
    setNotice("")
    setSelectedIds((prev) => (prev.includes(applicationId) || prev.length >= 4 ? prev : [...prev, applicationId]))
  }

  const bestScore = (getter: (c: CompareRow) => number): number => {
    if (selectedCandidates.length === 0) return -1
    return Math.max(...selectedCandidates.map(getter))
  }

  const subScoreRows: Array<{
    key: "skills" | "semantic" | "experience" | "location" | "salary"
    label: string
  }> = [
    { key: "skills", label: "Skills Match" },
    { key: "semantic", label: "Semantic Fit" },
    { key: "experience", label: "Experience" },
    { key: "location", label: "Location" },
    { key: "salary", label: "Salary Alignment" },
  ]

  return (
    <div className="space-y-6 max-w-7xl mx-auto px-4 py-2">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-gray-200 pb-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="eyebrow text-blue-700">MakersCorner Intelligence</span>
            <Badge tone="purple">
              <Columns3 size={12} /> Side-by-Side Matrix
            </Badge>
            <Badge tone="blue">{selectedCandidates.length} / 4 Selected</Badge>
          </div>
          <h1 className="text-2xl md:text-3xl font-extrabold text-gray-900 tracking-tight mt-1">
            Candidate Comparison Matrix
          </h1>
          <p className="text-sm text-gray-600 mt-1 max-w-3xl">
            Select 2 to 4 applicants to compare composite match scores, XAI sub-scores, skill
            overlaps &amp; gaps, notice periods, expected CTC, and AI summaries side-by-side.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={() => void fetchComparisonData()} className="text-xs">
            <RefreshCw size={14} /> Refresh Live Data
          </Button>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs font-semibold text-amber-800 flex items-center justify-between">
          <span>{notice}</span>
          <button
            type="button"
            aria-label="Dismiss notice"
            onClick={() => setNotice("")}
            className="text-amber-700 hover:text-amber-900 cursor-pointer"
          >
            <X size={14} />
          </button>
        </div>
      )}

      {error && (
        <Card className="p-4 border border-rose-200 bg-rose-50 text-rose-800 text-sm">
          {error}
        </Card>
      )}

      {/* Applicant Picker Bar */}
      <Card className="p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <Users size={16} className="text-blue-600" />
            <h2 className="text-sm font-bold text-gray-900">
              Select 2–4 Applicants to Compare
            </h2>
            {sharedSkills.length > 0 && (
              <Badge tone="green">
                {sharedSkills.length} Shared Skills: {sharedSkills.slice(0, 4).join(", ")}
                {sharedSkills.length > 4 ? ` +${sharedSkills.length - 4}` : ""}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search
                size={14}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"
              />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter by name or skill..."
                className="pl-8 h-9 text-xs"
              />
            </div>

            <Select
              value={selectedJobId}
              onChange={(e) => setSelectedJobId(e.target.value)}
              className="h-9 text-xs w-56 bg-white"
            >
              <option value="all">All Jobs ({applications.length})</option>
              {jobs.map((job) => (
                <option key={job.id} value={job.id}>
                  {job.title}
                </option>
              ))}
            </Select>
          </div>
        </div>

        {loading ? (
          <div className="text-xs text-gray-500 py-4">Loading live jobs &amp; applications...</div>
        ) : filteredApplications.length === 0 ? (
          <div className="text-xs text-gray-500 py-4">
            No applications match the current filter.
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto pr-1">
            {filteredApplications.map((app) => {
              const isSelected = selectedIds.includes(app.applicationId)
              return (
                <button
                  key={app.applicationId}
                  type="button"
                  onClick={() => toggleCandidate(app.applicationId)}
                  className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                    isSelected
                      ? "bg-blue-600 text-white border-blue-600 shadow-sm"
                      : "bg-white text-gray-700 border-gray-200 hover:border-blue-300 hover:bg-blue-50/40"
                  }`}
                >
                  {isSelected && <Check size={13} />}
                  <span>{app.name}</span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded-full ${
                      isSelected ? "bg-blue-500 text-white" : "bg-gray-100 text-gray-600"
                    }`}
                  >
                    {app.matchScore}% · {app.jobTitle}
                  </span>
                </button>
              )
            })}
          </div>
        )}
      </Card>

      {/* Comparison Matrix */}
      {selectedCandidates.length < 2 ? (
        <Card className="p-8">
          <EmptyState
            icon={<Columns3 size={28} />}
            title="Select at least 2 applicants to compare"
            description="Pick 2 to 4 applicants from the selector above to view their side-by-side match scores, skill gaps, notice period, expected CTC, and XAI breakdown."
          />
        </Card>
      ) : (
        <Card className="overflow-hidden border border-gray-200">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse min-w-[760px]">
              <thead>
                <tr className="bg-gray-50/90 border-b border-gray-200">
                  <th className="p-4 w-48 text-xs font-bold uppercase tracking-wider text-gray-500 align-top">
                    Comparison Dimension
                  </th>
                  {selectedCandidates.map((cand) => (
                    <th key={cand.applicationId} className="p-4 align-top border-l border-gray-200">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={cand.name} size="sm" />
                          <div>
                            <div className="text-sm font-bold text-gray-900">{cand.name}</div>
                            <div className="text-xs text-gray-500 font-normal">
                              {cand.jobTitle}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleCandidate(cand.applicationId)}
                          aria-label={`Remove ${cand.name}`}
                          className="p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-200/60 cursor-pointer"
                        >
                          <X size={14} />
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5 mt-2 flex-wrap">
                        <Badge tone="neutral">{cand.stage}</Badge>
                        {cand.experienceYears !== null && (
                          <Badge tone="blue">{cand.experienceYears} yrs exp</Badge>
                        )}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>

              <tbody className="divide-y divide-gray-200 text-xs">
                {/* Composite Match Score & AI Decision */}
                <tr className="bg-blue-50/20">
                  <td className="p-4 font-bold text-gray-800">Composite Match &amp; Decision</td>
                  {selectedCandidates.map((cand) => {
                    const isBest =
                      cand.matchScore === bestScore((c) => c.matchScore) && cand.matchScore > 0
                    return (
                      <td
                        key={cand.applicationId}
                        className="p-4 border-l border-gray-200 align-top space-y-2"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className={`text-xl font-extrabold tabular-nums ${
                              isBest ? "text-emerald-700" : "text-gray-900"
                            }`}
                          >
                            {cand.matchScore}%
                          </span>
                          {isBest && <Badge tone="green">Top Match</Badge>}
                        </div>
                        <Badge tone={getDecisionTone(cand.aiDecision)}>
                          <Sparkles size={11} /> {cand.aiDecision}
                        </Badge>
                      </td>
                    )
                  })}
                </tr>

                {/* 5 Sub-scores */}
                {subScoreRows.map((sub) => {
                  const numericVals = selectedCandidates
                    .map((c) => c.scoreBreakdown[sub.key])
                    .filter((v): v is number => typeof v === "number" && Number.isFinite(v))
                  const topVal = numericVals.length > 0 ? Math.max(...numericVals) : -1
                  return (
                    <tr key={sub.key}>
                      <td className="p-4 font-semibold text-gray-700">{sub.label}</td>
                      {selectedCandidates.map((cand) => {
                        const rawVal = cand.scoreBreakdown[sub.key]
                        const hasVal = typeof rawVal === "number" && Number.isFinite(rawVal)
                        const isBest = hasVal && rawVal === topVal && topVal > 0
                        return (
                          <td
                            key={cand.applicationId}
                            className="p-4 border-l border-gray-200 space-y-1.5"
                          >
                            {hasVal ? (
                              <>
                                <div className="flex items-center justify-between">
                                  <span
                                    className={`font-bold tabular-nums ${
                                      isBest ? "text-blue-700" : "text-gray-800"
                                    }`}
                                  >
                                    {rawVal}%
                                  </span>
                                </div>
                                <Progress
                                  value={rawVal}
                                  tone={rawVal >= 75 ? "green" : rawVal >= 50 ? "blue" : "purple"}
                                />
                              </>
                            ) : (
                              <span className="text-gray-400 font-semibold">—</span>
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  )
                })}

                {/* Skills Overlap & Gaps */}
                <tr>
                  <td className="p-4 font-semibold text-gray-700 align-top">
                    Skills Overlap &amp; Gaps
                  </td>
                  {selectedCandidates.map((cand) => {
                    const matched = cand.scoreBreakdown.matchedSkills ?? []
                    const missing = cand.scoreBreakdown.missingSkills ?? []
                    const displaySkills = matched.length > 0 ? matched : cand.skills
                    return (
                      <td
                        key={cand.applicationId}
                        className="p-4 border-l border-gray-200 align-top space-y-2"
                      >
                        <div>
                          <div className="text-[11px] font-bold text-emerald-700 mb-1">
                            Matched / Present ({displaySkills.length})
                          </div>
                          <div className="flex flex-wrap gap-1">
                            {displaySkills.length > 0 ? (
                              displaySkills.slice(0, 8).map((s) => {
                                const isShared = sharedSkills.some(
                                  (sh) => sh.toLowerCase() === s.toLowerCase(),
                                )
                                return (
                                  <span
                                    key={s}
                                    className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                                      isShared
                                        ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                                        : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    }`}
                                  >
                                    {s}
                                  </span>
                                )
                              })
                            ) : (
                              <span className="text-gray-400">No skills listed</span>
                            )}
                          </div>
                        </div>
                        {missing.length > 0 && (
                          <div>
                            <div className="text-[11px] font-bold text-rose-700 mb-1">
                              Gaps ({missing.length})
                            </div>
                            <div className="flex flex-wrap gap-1">
                              {missing.slice(0, 6).map((s) => (
                                <span
                                  key={s}
                                  className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200"
                                >
                                  {s}
                                </span>
                              ))}
                            </div>
                          </div>
                        )}
                      </td>
                    )
                  })}
                </tr>

                {/* Notice Period */}
                <tr>
                  <td className="p-4 font-semibold text-gray-700">Notice Period</td>
                  {selectedCandidates.map((cand) => (
                    <td
                      key={cand.applicationId}
                      className="p-4 border-l border-gray-200 font-semibold text-gray-900"
                    >
                      {formatNotice(cand.noticePeriodDays)}
                    </td>
                  ))}
                </tr>

                {/* Expected CTC */}
                <tr>
                  <td className="p-4 font-semibold text-gray-700">Expected CTC</td>
                  {selectedCandidates.map((cand) => (
                    <td
                      key={cand.applicationId}
                      className="p-4 border-l border-gray-200 font-semibold text-gray-900 tabular-nums"
                    >
                      {formatCtc(cand.expectedCtcLakhs)}
                    </td>
                  ))}
                </tr>

                {/* AI Summary */}
                <tr>
                  <td className="p-4 font-semibold text-gray-700 align-top">AI Summary</td>
                  {selectedCandidates.map((cand) => (
                    <td
                      key={cand.applicationId}
                      className="p-4 border-l border-gray-200 align-top text-gray-600 leading-relaxed"
                    >
                      {cand.aiSummary}
                    </td>
                  ))}
                </tr>

                {/* XAI Action */}
                <tr className="bg-gray-50/60">
                  <td className="p-4 font-semibold text-gray-700">Explainable AI</td>
                  {selectedCandidates.map((cand) => (
                    <td key={cand.applicationId} className="p-4 border-l border-gray-200">
                      <Button
                        variant="secondary"
                        className="text-xs w-full"
                        onClick={() => setXaiModalCandidate(cand)}
                      >
                        <Brain size={14} className="text-purple-600" /> Open XAI Breakdown
                      </Button>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* XAI Breakdown Modal */}
      <Modal
        open={Boolean(xaiModalCandidate)}
        onClose={() => setXaiModalCandidate(null)}
        title={
          xaiModalCandidate
            ? `XAI Score Breakdown · ${xaiModalCandidate.name}`
            : "XAI Score Breakdown"
        }
      >
        {xaiModalCandidate && (
          <AlgorithmBreakdownCard
            candidateName={xaiModalCandidate.name}
            roleTitle={`${xaiModalCandidate.jobTitle} · ${xaiModalCandidate.city}`}
            matchScore={xaiModalCandidate.matchScore}
            aiDecision={xaiModalCandidate.aiDecision}
            scoreBreakdown={xaiModalCandidate.scoreBreakdown}
            summary={xaiModalCandidate.aiSummary}
          />
        )}
      </Modal>
    </div>
  )
}

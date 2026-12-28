import {
  AlertTriangle,
  Brain,
  CheckCircle2,
  Clock,
  Info,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  X,
  XCircle,
} from "lucide-react"
import { Badge, Card, Progress } from "./ui"

export type AiDecisionType =
  | "AUTO_SHORTLIST"
  | "RECOMMEND_INTERVIEW"
  | "HOLD_REVIEW"
  | "AUTO_REJECT"
  | "PENDING"
  | string

export type ConfidenceLevel = "HIGH" | "MEDIUM" | "LOW" | string

export interface ScoreBreakdownData {
  skills?: number
  skillScore?: number
  semantic?: number
  semanticScore?: number
  experience?: number
  experienceScore?: number
  location?: number
  locationScore?: number
  salary?: number
  salaryScore?: number
  matchedSkills?: string[]
  missingSkills?: string[]
  confidence?: ConfidenceLevel
  offerAcceptancePct?: number
  offerAcceptanceProb?: number
  dropoutRisk?: "LOW" | "MEDIUM" | "HIGH" | string
  estTimeToHireDays?: number
  estimatedTthDays?: number
  orgRecordsCount?: number
  isHeuristicBaseline?: boolean
  predictionBasis?: string
  summary?: string
  scoredAt?: string | null
  jobUpdatedAt?: string | null
  resumeUpdatedAt?: string | null
}

export interface AlgorithmBreakdownCardProps {
  candidateName?: string
  roleTitle?: string
  matchScore: number
  aiDecision?: AiDecisionType
  scoreBreakdown?: ScoreBreakdownData | null
  subScores?: {
    skills?: number
    semantic?: number
    experience?: number
    location?: number
    salary?: number
  }
  matchedSkills?: string[]
  missingSkills?: string[]
  confidence?: ConfidenceLevel
  offerAcceptancePct?: number
  dropoutRisk?: string
  estTimeToHireDays?: number
  orgRecordsCount?: number
  isHeuristicBaseline?: boolean
  summary?: string
  scoredAt?: string | null
  jobUpdatedAt?: string | null
  resumeUpdatedAt?: string | null
  compact?: boolean
  onClose?: () => void
}

function clampScore(value: number | undefined, fallback = 0): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  return Math.max(0, Math.min(100, Math.round(value)))
}

function optionalScore(value: number | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null
  return Math.max(0, Math.min(100, Math.round(value)))
}

function getDecisionMeta(decision?: string): {
  label: string
  tone: "green" | "blue" | "amber" | "red" | "neutral"
} {
  const normalized = (decision || "PENDING").toUpperCase().replace(/\s+/g, "_")
  switch (normalized) {
    case "AUTO_SHORTLIST":
      return { label: "AUTO_SHORTLIST", tone: "green" }
    case "RECOMMEND_INTERVIEW":
      return { label: "RECOMMEND_INTERVIEW", tone: "blue" }
    case "HOLD_REVIEW":
      return { label: "HOLD_REVIEW", tone: "amber" }
    case "AUTO_REJECT":
      return { label: "AUTO_REJECT", tone: "red" }
    default:
      return { label: normalized || "PENDING", tone: "neutral" }
  }
}

function getConfidenceMeta(confidence?: string): {
  label: string
  tone: "green" | "amber" | "red" | "neutral"
} {
  const normalized = (confidence || "MEDIUM").toUpperCase()
  if (normalized === "HIGH") return { label: "HIGH Confidence", tone: "green" }
  if (normalized === "LOW") return { label: "LOW Confidence", tone: "red" }
  return { label: `${normalized} Confidence`, tone: "amber" }
}

function getScoreTone(score: number): "green" | "blue" | "purple" {
  if (score >= 75) return "green"
  if (score >= 50) return "blue"
  return "purple"
}

export function AlgorithmBreakdownCard({
  candidateName,
  roleTitle,
  matchScore,
  aiDecision,
  scoreBreakdown,
  subScores,
  matchedSkills,
  missingSkills,
  confidence,
  offerAcceptancePct,
  dropoutRisk,
  estTimeToHireDays,
  orgRecordsCount,
  isHeuristicBaseline,
  summary,
  scoredAt,
  jobUpdatedAt,
  resumeUpdatedAt,
  compact = false,
  onClose,
}: AlgorithmBreakdownCardProps) {
  const composite = clampScore(matchScore)
  const sb = scoreBreakdown || {}

  const skillsScore = optionalScore(subScores?.skills ?? sb.skills ?? sb.skillScore)
  const semanticScore = optionalScore(subScores?.semantic ?? sb.semantic ?? sb.semanticScore)
  const experienceScore = optionalScore(subScores?.experience ?? sb.experience ?? sb.experienceScore)
  const locationScore = optionalScore(subScores?.location ?? sb.location ?? sb.locationScore)
  const salaryScore = optionalScore(subScores?.salary ?? sb.salary ?? sb.salaryScore)

  const resolvedMatched = matchedSkills ?? sb.matchedSkills ?? []
  const resolvedMissing = missingSkills ?? sb.missingSkills ?? []
  const resolvedConfidence = confidence ?? sb.confidence ?? (composite >= 75 ? "HIGH" : composite >= 50 ? "MEDIUM" : "LOW")
  const resolvedDecision =
    aiDecision ??
    (composite >= 80
      ? "AUTO_SHORTLIST"
      : composite >= 65
        ? "RECOMMEND_INTERVIEW"
        : composite >= 40
          ? "HOLD_REVIEW"
          : "AUTO_REJECT")

  const resolvedRecords = orgRecordsCount ?? sb.orgRecordsCount
  const showHeuristicBaseline =
    isHeuristicBaseline ??
    sb.isHeuristicBaseline ??
    (sb.predictionBasis
      ? sb.predictionBasis.toLowerCase().includes("heuristic")
      : typeof resolvedRecords === "number"
        ? resolvedRecords < 10
        : true)

  const resolvedOfferAcceptance = optionalScore(
    offerAcceptancePct ?? sb.offerAcceptancePct ?? sb.offerAcceptanceProb,
  )
  const resolvedDropoutRisk = dropoutRisk ?? sb.dropoutRisk ?? null
  const rawTimeToHire = estTimeToHireDays ?? sb.estTimeToHireDays ?? sb.estimatedTthDays
  const resolvedTimeToHire =
    typeof rawTimeToHire === "number" && Number.isFinite(rawTimeToHire)
      ? Math.round(rawTimeToHire)
      : null
  const resolvedSummary = summary ?? sb.summary

  const resolvedScoredAt = scoredAt ?? sb.scoredAt ?? null
  const resolvedJobUpdatedAt = jobUpdatedAt ?? sb.jobUpdatedAt ?? null
  const resolvedResumeUpdatedAt = resumeUpdatedAt ?? sb.resumeUpdatedAt ?? null
  const scoredAtMs = resolvedScoredAt ? Date.parse(resolvedScoredAt) : Number.NaN
  const jobUpdatedAtMs = resolvedJobUpdatedAt ? Date.parse(resolvedJobUpdatedAt) : Number.NaN
  const resumeUpdatedAtMs = resolvedResumeUpdatedAt ? Date.parse(resolvedResumeUpdatedAt) : Number.NaN
  const staleReasons: string[] = []
  if (Number.isFinite(scoredAtMs)) {
    if (Number.isFinite(jobUpdatedAtMs) && scoredAtMs < jobUpdatedAtMs) {
      staleReasons.push("the job was updated")
    }
    if (Number.isFinite(resumeUpdatedAtMs) && scoredAtMs < resumeUpdatedAtMs) {
      staleReasons.push("the candidate résumé was updated")
    }
  }
  const isStaleAssessment = staleReasons.length > 0

  const decisionMeta = getDecisionMeta(resolvedDecision)
  const confidenceMeta = getConfidenceMeta(resolvedConfidence)

  const bars = [
    { label: "Skills", value: skillsScore },
    { label: "Semantic", value: semanticScore },
    { label: "Experience", value: experienceScore },
    { label: "Location", value: locationScore },
    { label: "Salary", value: salaryScore },
  ].filter((bar): bar is { label: string; value: number } => bar.value !== null)

  const scoreRingColor =
    composite >= 80
      ? "bg-emerald-50 text-emerald-700 border-emerald-200"
      : composite >= 65
        ? "bg-blue-50 text-blue-700 border-blue-200"
        : composite >= 45
          ? "bg-amber-50 text-amber-700 border-amber-200"
          : "bg-rose-50 text-rose-700 border-rose-200"

  const dropoutTone =
    !resolvedDropoutRisk
      ? "text-gray-700 bg-gray-50 border-gray-200"
      : resolvedDropoutRisk.toUpperCase() === "LOW"
        ? "text-emerald-700 bg-emerald-50 border-emerald-200"
        : resolvedDropoutRisk.toUpperCase() === "HIGH"
          ? "text-rose-700 bg-rose-50 border-rose-200"
          : "text-amber-700 bg-amber-50 border-amber-200"

  return (
    <Card className={`${compact ? "p-4" : "p-5"} space-y-4 border border-gray-200 bg-white`}>
      {/* Header: Composite Match Score + Decision + Confidence */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 pb-3.5">
        <div className="flex items-center gap-3">
          <div
            className={`w-14 h-14 rounded-2xl border-2 flex flex-col items-center justify-center shrink-0 ${scoreRingColor}`}
          >
            <span className="text-xl font-extrabold leading-none">{composite}</span>
            <span className="text-[10px] font-semibold opacity-80">/ 100</span>
          </div>
          <div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <Brain size={15} className="text-purple-600" />
              <span className="text-xs font-bold uppercase tracking-wider text-purple-700">
                Explainable AI (XAI) Breakdown
              </span>
            </div>
            {candidateName && (
              <h3 className="text-base font-bold text-gray-900 mt-0.5">{candidateName}</h3>
            )}
            {roleTitle && <p className="text-xs text-gray-500">{roleTitle}</p>}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Badge tone={decisionMeta.tone}>
            <Sparkles size={11} /> {decisionMeta.label}
          </Badge>
          <Badge tone={confidenceMeta.tone}>
            <ShieldCheck size={11} /> {confidenceMeta.label}
          </Badge>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close breakdown"
              className="p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-gray-100 cursor-pointer"
            >
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Stale Assessment Warning (MC-013) */}
      {isStaleAssessment && resolvedScoredAt && (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl bg-orange-50 border border-orange-200 px-3 py-2 text-xs text-orange-900"
        >
          <AlertTriangle size={14} className="text-orange-600 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">Stale assessment</span>{" "}
            <span className="text-orange-800">
              — Last scored on {new Date(resolvedScoredAt).toLocaleString()}, before{" "}
              {staleReasons.join(" and ")}. Re-score to reflect the latest details.
            </span>
          </div>
        </div>
      )}

      {/* Heuristic Baseline Indicator */}
      {showHeuristicBaseline && (
        <div className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
          <Info size={14} className="text-amber-600 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold">Heuristic Baseline Active</span>{" "}
            <span className="text-amber-800">
              — Organization has fewer than 10 historical hiring records
              {typeof resolvedRecords === "number" ? ` (${resolvedRecords}/10)` : ""}. Predictive
              metrics use calibrated industry baselines.
            </span>
          </div>
        </div>
      )}

      {resolvedSummary && (
        <p className="text-xs text-gray-600 bg-gray-50 border border-gray-100 rounded-xl px-3 py-2 leading-relaxed">
          {resolvedSummary}
        </p>
      )}

      {/* Sub-Score Bars */}
      <div className="space-y-2.5">
        <div className="text-xs font-bold text-gray-700 uppercase tracking-wider">
          Sub-Score Breakdown
        </div>
        {bars.length > 0 ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2.5">
            {bars.map((bar) => (
              <div key={bar.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-gray-700">{bar.label}</span>
                  <span className="font-bold text-gray-900 tabular-nums">{bar.value}%</span>
                </div>
                <Progress value={bar.value} tone={getScoreTone(bar.value)} />
              </div>
            ))}
          </div>
        ) : (
          <p className="text-xs text-gray-500">Sub-score breakdown unavailable.</p>
        )}
      </div>

      {/* Matched & Missing Skills Pills */}
      {(resolvedMatched.length > 0 || resolvedMissing.length > 0) && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-700">
              <CheckCircle2 size={13} /> Matched Skills ({resolvedMatched.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {resolvedMatched.length > 0 ? (
                resolvedMatched.map((skill) => (
                  <span
                    key={skill}
                    className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200"
                  >
                    {skill}
                  </span>
                ))
              ) : (
                <span className="text-[11px] text-gray-400">No direct skill matches recorded</span>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700">
              <XCircle size={13} /> Missing Skills ({resolvedMissing.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              {resolvedMissing.length > 0 ? (
                resolvedMissing.map((skill) => (
                  <span
                    key={skill}
                    className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-50 text-rose-700 border border-rose-200"
                  >
                    {skill}
                  </span>
                ))
              ) : (
                <span className="text-[11px] text-emerald-600 font-medium">
                  Zero critical skill gaps
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Predictive Metrics */}
      <div className="pt-2 border-t border-gray-100">
        <div className="text-xs font-bold text-gray-700 uppercase tracking-wider mb-2">
          Predictive Hiring Metrics
        </div>
        <div className="grid grid-cols-3 gap-2.5">
          <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-2.5">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-gray-500">
              <TrendingUp size={12} className="text-emerald-600" /> Offer Acceptance
            </div>
            <div className="text-base font-extrabold text-gray-900 mt-1 tabular-nums">
              {resolvedOfferAcceptance !== null ? `${resolvedOfferAcceptance}%` : "N/A"}
            </div>
          </div>

          <div className={`rounded-xl border p-2.5 ${dropoutTone}`}>
            <div className="flex items-center gap-1 text-[11px] font-semibold opacity-85">
              <AlertTriangle size={12} /> Dropout Risk
            </div>
            <div className="text-base font-extrabold mt-1 uppercase">
              {resolvedDropoutRisk ?? "N/A"}
            </div>
          </div>

          <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-2.5">
            <div className="flex items-center gap-1 text-[11px] font-semibold text-gray-500">
              <Clock size={12} className="text-blue-600" /> Est. Time-to-Hire
            </div>
            <div className="text-base font-extrabold text-gray-900 mt-1 tabular-nums">
              {resolvedTimeToHire !== null ? `${resolvedTimeToHire} days` : "N/A"}
            </div>
          </div>
        </div>
      </div>
    </Card>
  )
}

import { annualAmount, quotePeriod, type PayPeriod } from "../lib/jobCompensation";
import { normalizeSkill as normalizeSharedSkill } from "../lib/matching";
import { callAIProvider, type ResolvedAISettings } from "./aiProvider";
import { calculateTotalExperience } from "./atsScoring";
import { cosineSimilarity } from "./embeddingService";

export const ENGINE_VERSION = "1.0.0";

// ---------------------------------------------------------------------------
// 1. Skill Synonym / Taxonomy Normalizer & Transferable Inference
// ---------------------------------------------------------------------------

const SKILL_SYNONYMS: Record<string, string> = {
  reactjs: "react",
  "react.js": "react",
  "react js": "react",
  react: "react",
  nodejs: "node.js",
  "node.js": "node.js",
  "node js": "node.js",
  node: "node.js",
  ts: "typescript",
  typescript: "typescript",
  js: "javascript",
  javascript: "javascript",
  py: "python",
  python: "python",
  k8s: "kubernetes",
  kubernetes: "kubernetes",
  postgres: "postgresql",
  postgresql: "postgresql",
  psql: "postgresql",
  aws: "aws",
  "amazon web services": "aws",
  gcp: "gcp",
  "google cloud": "gcp",
  "google cloud platform": "gcp",
  azure: "azure",
  "microsoft azure": "azure",
  nextjs: "next.js",
  "next.js": "next.js",
  vuejs: "vue.js",
  "vue.js": "vue.js",
  vue: "vue.js",
  angularjs: "angular",
  "angular.js": "angular",
  angular: "angular",
  tailwindcss: "tailwind css",
  "tailwind css": "tailwind css",
  tailwind: "tailwind css",
  mongodb: "mongodb",
  mongo: "mongodb",
  mysql: "mysql",
  docker: "docker",
  cicd: "ci/cd",
  "ci/cd": "ci/cd",
  "ci cd": "ci/cd",
  ml: "machine learning",
  "machine learning": "machine learning",
  dl: "deep learning",
  "deep learning": "deep learning",
  ai: "artificial intelligence",
  "artificial intelligence": "artificial intelligence",
  llm: "llm",
  llms: "llm",
  "large language models": "llm",
  csharp: "c#",
  "c#": "c#",
  cpp: "c++",
  "c++": "c++",
  golang: "go",
  go: "go",
  express: "express.js",
  expressjs: "express.js",
  "express.js": "express.js",
  nest: "nest.js",
  nestjs: "nest.js",
  "nest.js": "nest.js",
  graphql: "graphql",
  gql: "graphql",
  rest: "rest api",
  restful: "rest api",
  "rest api": "rest api",
  "restful api": "rest api",
  sklearn: "scikit-learn",
  "scikit-learn": "scikit-learn",
  tf: "tensorflow",
  tensorflow: "tensorflow",
  pytorch: "pytorch",
  torch: "pytorch",
  powerbi: "power bi",
  "power bi": "power bi",
  "react native": "react native",
  reactnative: "react native",
};

const TRANSFERABLE_SKILLS: Record<string, string[]> = {
  "next.js": ["react", "javascript"],
  typescript: ["javascript"],
  "express.js": ["node.js"],
  "nest.js": ["node.js", "typescript"],
  "react native": ["react"],
  redux: ["react"],
  pytorch: ["python", "machine learning"],
  tensorflow: ["python", "machine learning"],
  "scikit-learn": ["python", "machine learning"],
  django: ["python"],
  fastapi: ["python"],
  flask: ["python"],
  "spring boot": ["java"],
  kubernetes: ["docker"],
  prisma: ["postgresql", "sql"],
};

export function normalizeSkill(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!cleaned) return "";
  // One canonical form for the whole backend. This engine and lib/matching
  // normalized the same skills differently, so identical candidates scored
  // differently depending on which code path produced the match.
  const canonical = normalizeSharedSkill(raw);
  if (!canonical) return "";
  return SKILL_SYNONYMS[canonical] ?? canonical;
}

export function normalizeSkills(skills: string[] | null | undefined): string[] {
  if (!Array.isArray(skills)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const s of skills) {
    if (typeof s !== "string") continue;
    const norm = normalizeSkill(s);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export function expandTransferableSkills(skills: string[]): Set<string> {
  const inferred = new Set<string>();
  for (const s of skills) {
    const norm = normalizeSkill(s);
    const parents = TRANSFERABLE_SKILLS[norm];
    if (parents) {
      for (const p of parents) inferred.add(p);
    }
  }
  return inferred;
}

// ---------------------------------------------------------------------------
// 2. Indian CTC & Notice Period Normalizers
// ---------------------------------------------------------------------------

/**
 * Normalizes Indian CTC strings or numbers into INR Lakhs.
 * Examples: "18 LPA" -> 18, "18L" -> 18, "1800000" -> 18, "1.5 Cr" -> 150, "12-18 LPA" -> 15
 */
export function normalizeCtcToLakhs(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return raw > 1000 ? Number((raw / 100000).toFixed(2)) : Number(raw.toFixed(2));
  }

  const text = String(raw).trim().toLowerCase().replace(/,/g, "");
  if (!text) return null;

  const isCrore = /\b(cr|crore|crores)\b/.test(text);
  const isLakh = /\b(l|lac|lacs|lakh|lakhs|lpa)\b/.test(text) || /\d\s*l\b/.test(text);

  // Range e.g. "12-18 lpa" or "8L - 1.2 Cr"
  const rangeMatch = text.match(/(\d+(?:\.\d+)?)\s*(crores|crore|cr|lakhs|lakh|lacs|lac|lpa|l|k)?\s*(?:-|to)\s*(\d+(?:\.\d+)?)\s*(crores|crore|cr|lakhs|lakh|lacs|lac|lpa|l|k)?/);
  if (rangeMatch) {
    const low = parseFloat(rangeMatch[1]);
    const lowUnit = rangeMatch[2] || "";
    const high = parseFloat(rangeMatch[3]);
    const highUnit = rangeMatch[4] || "";
    const unitToLakhs = (val: number, unit: string): number => {
      if (unit.startsWith("cr")) return val * 100;
      if (unit === "k") return val / 100;
      if (unit.startsWith("l")) return val;
      if (isCrore && !lowUnit && !highUnit) return val * 100;
      if (isLakh || val <= 1000) return val;
      return val / 100000;
    };
    if (Number.isFinite(low) && Number.isFinite(high)) {
      const lowL = unitToLakhs(low, lowUnit || (highUnit.startsWith("cr") && low > high ? "l" : highUnit));
      const highL = unitToLakhs(high, highUnit || lowUnit);
      return Number(((lowL + highL) / 2).toFixed(2));
    }
  }

  const numMatch = text.match(/(\d+(?:\.\d+)?)\s*(k|thousand)?\b/i);
  if (!numMatch) return null;
  const val = parseFloat(numMatch[1]);
  if (!Number.isFinite(val) || val <= 0) return null;

  const isMonthly = /\b(?:per\s*month|\/mo|\/month|pm|monthly)\b/i.test(text);
  const isK = Boolean(numMatch[2]);
  if (isCrore) return Number(((isMonthly ? val * 12 : val) * 100).toFixed(2));
  if (isLakh) return Number((isMonthly ? val * 12 : val).toFixed(2));
  if (isK) {
    const annual = isMonthly ? val * 1_000 * 12 : val * 1_000;
    return Number((annual / 100_000).toFixed(2));
  }
  if (val > 1000) {
    const annual = isMonthly ? val * 12 : val;
    return Number((annual / 100_000).toFixed(2));
  }
  return Number((isMonthly ? val * 12 : val).toFixed(2));
}

/**
 * Normalizes notice period strings or numbers into numeric days.
 * Examples: "Immediate" -> 0, "15 days" -> 15, "1 month" -> 30, "60 days" -> 60, "90 days" -> 90
 */
export function normalizeNoticePeriodDays(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || raw < 0) return null;
    return Math.round(raw);
  }

  const text = String(raw).trim().toLowerCase();
  if (!text) return null;

  if (text.includes("immediate") || text.includes("available now") || text === "0") {
    return 0;
  }

  const match = text.match(/(\d+(?:\.\d+)?)\s*(day|days|d|week|weeks|wk|wks|month|months|mo|mos)?/);
  if (!match) {
    if (text.includes("serving")) return 15;
    return null;
  }

  const value = parseFloat(match[1]);
  if (!Number.isFinite(value) || value < 0) return null;
  const unit = match[2] ?? "days";

  if (unit.startsWith("w")) return Math.round(value * 7);
  if (unit.startsWith("m")) return Math.round(value * 30);
  return Math.round(value);
}

// ---------------------------------------------------------------------------
// 3. Blinded Scoring & Deterministic Hash Embedding
// ---------------------------------------------------------------------------

export function blindCandidateText(
  text: string,
  pii?: { fullName?: string | null; email?: string | null; phone?: string | null },
): string {
  if (!text) return "";
  let blinded = text;

  // Strip email addresses
  blinded = blinded.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, " ");
  // Strip phone numbers
  blinded = blinded.replace(/(\+?\d[\d\s\-().]{7,}\d)/g, " ");
  // Strip DOB and gender markers
  blinded = blinded.replace(/\b(dob|date of birth|born)\s*[:\-]?\s*[^\n,;]+/gi, " ");
  blinded = blinded.replace(
    /\b(gender|sex)\s*[:\-]?\s*(male|female|other|non-binary|prefer not to say|m|f)\b/gi,
    " ",
  );
  blinded = blinded.replace(/\b(he\/him|she\/her|they\/them)\b/gi, " ");

  // Strip candidate name & phone if provided
  if (pii?.email) {
    blinded = blinded.split(pii.email).join(" ");
  }
  if (pii?.phone && pii.phone.trim().length >= 5) {
    blinded = blinded.split(pii.phone.trim()).join(" ");
  }
  if (pii?.fullName) {
    const parts = pii.fullName
      .trim()
      .split(/\s+/)
      .filter((p) => p.length > 2);
    for (const part of parts) {
      const escaped = part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      blinded = blinded.replace(new RegExp(`\\b${escaped}\\b`, "gi"), " ");
    }
  }

  return blinded.replace(/\s+/g, " ").trim();
}

/**
 * Deterministic 64-dim hashed bag-of-words embedding matching embeddingService.ts.
 */
export function deterministicHashEmbedding(text: string): number[] {
  const vec = new Array<number>(64).fill(0);
  const words = text.toLowerCase().match(/\b[a-z0-9+#.]+\b/g) || [];
  for (const w of words) {
    let hash = 2166136261;
    for (let i = 0; i < w.length; i += 1) {
      hash ^= w.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % 64;
    vec[idx] += 1;
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return norm > 0 ? vec.map((v) => v / norm) : vec;
}

// ---------------------------------------------------------------------------
// 4. Multi-Factor XAI Scorer
// ---------------------------------------------------------------------------

export interface ScorerCandidateInput {
  id?: string;
  headline?: string | null;
  city?: string | null;
  skills?: string[] | null;
  summary?: string | null;
  resumeText?: string | null;
  phone?: string | null;
  experienceYears?: number | null;
  experienceJson?: unknown;
  expectedCtc?: string | null;
  expectedCtcLakhs?: number | null;
  currentCtc?: string | null;
  noticePeriod?: string | null;
  noticePeriodDays?: number | null;
  user?: { fullName?: string | null; email?: string | null } | null;
  resumeChunks?: Array<{ section?: string; text: string; embedding?: unknown }> | null;
}

export interface ScorerJobInput {
  id?: string;
  title?: string | null;
  description?: string | null;
  skills?: string[] | null;
  location?: string | null;
  workMode?: string | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  payPeriod?: PayPeriod | null;
  salaryDisplay?: string | null;
  experience?: string | null;
  jobEmbedding?: unknown;
  autoShortlistThreshold?: number | null;
}

export interface ScorerConfigInput {
  skillWeight?: number;
  semanticWeight?: number;
  experienceWeight?: number;
  locationWeight?: number;
  salaryWeight?: number;
  autoShortlistThreshold?: number;
  interviewThreshold?: number;
  autoRejectThreshold?: number;
}

export interface ScorerFeedbackInput {
  technicalScore?: number | null;
  problemSolvingScore?: number | null;
  communicationScore?: number | null;
  cultureScore?: number | null;
  recommendation?: string | null;
}

export type AiDecision =
  | "AUTO_SHORTLIST"
  | "RECOMMEND_INTERVIEW"
  | "HOLD_REVIEW"
  | "AUTO_REJECT";

export interface ScoreBreakdownResult {
  score: number;
  confidence: "HIGH" | "MEDIUM" | "LOW";
  aiDecision: AiDecision;
  engineVersion: string;
  factors: {
    skillScore: number | null;
    semanticScore: number | null;
    experienceScore: number | null;
    locationScore: number | null;
    salaryScore: number | null;
    interviewScore: number | null;
  };
  matchedSkills: string[];
  inferredSkills: string[];
  missingSkills: string[];
  bonusSkills: string[];
  reasons: string[];
  predictions: {
    offerAcceptanceProb: number;
    dropoutRisk: { level: "Low" | "Medium" | "High"; percent: number };
    estimatedTthDays: number;
    predictionBasis: string;
  };
}

const CITY_ALIASES: Record<string, string> = {
  bangalore: "bengaluru",
  bengaluru: "bengaluru",
  bombay: "mumbai",
  mumbai: "mumbai",
  madras: "chennai",
  chennai: "chennai",
  calcutta: "kolkata",
  kolkata: "kolkata",
  gurgaon: "gurugram",
  gurugram: "gurugram",
  "new delhi": "delhi",
  delhi: "delhi",
  ncr: "delhi",
  hyd: "hyderabad",
  hyderabad: "hyderabad",
  pune: "pune",
};

function normalizeCity(raw: string | null | undefined): string {
  if (!raw) return "";
  const cleaned = raw.trim().toLowerCase().split(",")[0].trim();
  return CITY_ALIASES[cleaned] ?? cleaned;
}

function parseExperienceRange(raw: string | null | undefined): { min: number; max: number } | null {
  if (!raw) return null;
  const text = raw.toLowerCase();
  const range = text.match(/(\d+(?:\.\d+)?)\s*(?:-|to)\s*(\d+(?:\.\d+)?)\s*(?:yr|yrs|year|years)\b/);
  if (range) {
    return { min: parseFloat(range[1]), max: parseFloat(range[2]) };
  }
  const single = text.match(/(\d+(?:\.\d+)?)\s*\+?\s*(?:yr|yrs|year|years)\b/);
  if (single) {
    const min = parseFloat(single[1]);
    return { min, max: min + 4 };
  }
  return null;
}

function estimateCandidateExperienceYears(candidate: ScorerCandidateInput): number | null {
  if (typeof candidate.experienceYears === "number" && Number.isFinite(candidate.experienceYears)) {
    return candidate.experienceYears;
  }
  const fallbackText = `${candidate.headline ?? ""} ${candidate.summary ?? ""}`;
  const computed = calculateTotalExperience(candidate.experienceJson, fallbackText);
  if (computed.years > 0) return computed.years;
  return null;
}

function computeInterviewAverage(feedbacks: ScorerFeedbackInput[]): number | null {
  if (!feedbacks || feedbacks.length === 0) return null;
  const scores: number[] = [];
  for (const fb of feedbacks) {
    const rawNums = [
      fb.technicalScore,
      fb.problemSolvingScore,
      fb.communicationScore,
      fb.cultureScore,
    ].filter((n): n is number => typeof n === "number" && Number.isFinite(n));
    if (rawNums.length > 0) {
      const avg = rawNums.reduce((a, b) => a + b, 0) / rawNums.length;
      const maxVal = Math.max(...rawNums);
      // Use max value in the feedback record to avoid the 5.0 vs 5.5 cliff on 1-10 rubrics
      const scaled = maxVal <= 5 ? avg * 20 : maxVal <= 10 ? avg * 10 : avg;
      scores.push(Math.max(0, Math.min(100, scaled)));
    }
  }
  if (scores.length === 0) return null;
  return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
}

export function scoreCandidateForJob(
  candidate: ScorerCandidateInput,
  job: ScorerJobInput,
  config?: ScorerConfigInput | null,
  feedbacks: ScorerFeedbackInput[] = [],
  orgHistoryCount = 0,
): ScoreBreakdownResult {
  const weights = {
    skill: config?.skillWeight ?? 40,
    semantic: config?.semanticWeight ?? 25,
    experience: config?.experienceWeight ?? 15,
    location: config?.locationWeight ?? 10,
    salary: config?.salaryWeight ?? 10,
  };
  const thresholds = {
    autoShortlist: config?.autoShortlistThreshold ?? job.autoShortlistThreshold ?? 80,
    interview: config?.interviewThreshold ?? 65,
    autoReject: config?.autoRejectThreshold ?? 35,
  };

  const reasons: string[] = [];

  // 1. Skill Score (with synonym normalization + transferable inference)
  const jobSkills = normalizeSkills(job.skills);
  const candSkills = normalizeSkills(candidate.skills);
  const candSkillSet = new Set(candSkills);
  const transferableSet = expandTransferableSkills(candSkills);

  const matchedSkills: string[] = [];
  const inferredSkills: string[] = [];
  const missingSkills: string[] = [];
  let skillPoints = 0;

  if (jobSkills.length > 0) {
    for (const js of jobSkills) {
      if (candSkillSet.has(js)) {
        matchedSkills.push(js);
        skillPoints += 1;
      } else if (transferableSet.has(js)) {
        matchedSkills.push(js);
        inferredSkills.push(js);
        skillPoints += 0.75;
      } else {
        missingSkills.push(js);
      }
    }
  }

  const jobSkillSet = new Set(jobSkills);
  const bonusSkills = candSkills.filter((s) => !jobSkillSet.has(s));
  const skillScore =
    jobSkills.length > 0 ? Math.round((skillPoints / jobSkills.length) * 100) : null;

  if (skillScore !== null) {
    reasons.push(
      `Matched ${matchedSkills.length}/${jobSkills.length} required skills${
        inferredSkills.length > 0 ? ` (${inferredSkills.length} via transferable inference)` : ""
      }`,
    );
  }

  // 2. Semantic Score (Blinded text + embedding length check + hash fallback)
  const rawCandidateText = [
    candidate.headline ?? "",
    candSkills.join(" "),
    candidate.summary ?? "",
    candidate.resumeText ?? "",
  ]
    .join(" ")
    .trim();

  const blindedText = blindCandidateText(rawCandidateText, {
    fullName: candidate.user?.fullName,
    email: candidate.user?.email,
    phone: candidate.phone,
  });

  const jobText = `${job.title ?? ""} ${jobSkills.join(" ")} ${job.description ?? ""}`.trim();
  const jobVec =
    Array.isArray(job.jobEmbedding) && job.jobEmbedding.length > 0
      ? (job.jobEmbedding as number[])
      : deterministicHashEmbedding(jobText);

  let semanticScore: number | null = null;
  if (blindedText.length > 0 && jobText.length > 0) {
    let bestSim = 0;
    let usedChunk = false;

    if (Array.isArray(candidate.resumeChunks)) {
      for (const ch of candidate.resumeChunks) {
        const emb = Array.isArray(ch.embedding) ? (ch.embedding as number[]) : [];
        if (emb.length > 0 && emb.length === jobVec.length) {
          usedChunk = true;
          const sim = cosineSimilarity(jobVec, emb);
          if (sim > bestSim) bestSim = sim;
        }
      }
    }

    if (!usedChunk) {
      const candHash = deterministicHashEmbedding(blindedText);
      const jobHash =
        jobVec.length === candHash.length ? jobVec : deterministicHashEmbedding(jobText);
      bestSim = cosineSimilarity(jobHash, candHash);
    }

    semanticScore = Math.max(0, Math.min(100, Math.round(bestSim * 100)));
    reasons.push(`Semantic profile alignment: ${semanticScore}% (blinded)`);
  }

  // 3. Experience Score
  const reqExp = parseExperienceRange(job.experience);
  const candExp = estimateCandidateExperienceYears(candidate);
  let experienceScore: number | null = null;
  if (reqExp && candExp !== null) {
    if (candExp >= reqExp.min && candExp <= reqExp.max) {
      experienceScore = 100;
      reasons.push(`Experience (${candExp} yrs) fits ${reqExp.min}-${reqExp.max} yrs requirement`);
    } else if (candExp > reqExp.max) {
      experienceScore = 85;
      reasons.push(`Senior experience (${candExp} yrs) exceeds ${reqExp.max} yrs target`);
    } else {
      experienceScore = Math.max(20, Math.round((candExp / Math.max(1, reqExp.min)) * 90));
      reasons.push(`Experience (${candExp} yrs) is below ${reqExp.min} yrs minimum`);
    }
  }

  // 4. Location Score
  let locationScore: number | null = null;
  const workMode = (job.workMode ?? "").trim().toLowerCase();
  if (workMode === "remote") {
    locationScore = 100;
    reasons.push("Remote role — 100% location compatibility");
  } else if (candidate.city && job.location) {
    const cCity = normalizeCity(candidate.city);
    const jCity = normalizeCity(job.location);
    if (cCity && jCity && (cCity === jCity || jCity.includes(cCity) || cCity.includes(jCity))) {
      locationScore = 100;
      reasons.push(`Location match: ${candidate.city}`);
    } else {
      locationScore = workMode === "hybrid" ? 55 : 35;
      reasons.push(`Location mismatch (${candidate.city} vs ${job.location}, ${job.workMode || "Onsite"})`);
    }
  }

  // 5. Salary Score (Indian CTC normalized to Lakhs)
  let salaryScore: number | null = null;
  const candLakhs =
    typeof candidate.expectedCtcLakhs === "number" && candidate.expectedCtcLakhs > 0
      ? candidate.expectedCtcLakhs
      : normalizeCtcToLakhs(candidate.expectedCtc);
  const extractJobUpperBoundLakhs = (display: string | null | undefined): number | null => {
    const text = String(display || "").trim();
    if (!text) return null;
    const rangeParts = text.split(/\s*(?:-|–|—|\bto\b)\s*/i);
    if (rangeParts.length >= 2) {
      const upperRaw = rangeParts[rangeParts.length - 1].trim();
      const upper = normalizeCtcToLakhs(upperRaw);
      if (upper !== null) return upper;
    }
    return normalizeCtcToLakhs(text);
  };
  const annualMax = annualAmount(job.salaryMax, job);
  const jobMaxLakhs = annualMax ? annualMax / 100000
    : quotePeriod(job) === "annual" && !/[$€£]|\b(?:usd|eur|gbp)\b/i.test(job.salaryDisplay ?? "")
      ? extractJobUpperBoundLakhs(job.salaryDisplay) : null;

  if (candLakhs !== null && jobMaxLakhs !== null && jobMaxLakhs > 0) {
    if (candLakhs <= jobMaxLakhs) {
      salaryScore = 100;
      reasons.push(`Expected CTC (${candLakhs}L) within budget (${jobMaxLakhs}L max)`);
    } else if (candLakhs <= jobMaxLakhs * 1.15) {
      salaryScore = 75;
      reasons.push(`Expected CTC (${candLakhs}L) slightly above ${jobMaxLakhs}L budget`);
    } else if (candLakhs <= jobMaxLakhs * 1.35) {
      salaryScore = 45;
      reasons.push(`Expected CTC (${candLakhs}L) stretches ${jobMaxLakhs}L budget`);
    } else {
      salaryScore = 20;
      reasons.push(`Expected CTC (${candLakhs}L) exceeds ${jobMaxLakhs}L budget significantly`);
    }
  }

  // Renormalize weights over populated factors
  const populated: Array<{ score: number; weight: number }> = [];
  if (skillScore !== null) populated.push({ score: skillScore, weight: weights.skill });
  if (semanticScore !== null) populated.push({ score: semanticScore, weight: weights.semantic });
  if (experienceScore !== null) populated.push({ score: experienceScore, weight: weights.experience });
  if (locationScore !== null) populated.push({ score: locationScore, weight: weights.location });
  if (salaryScore !== null) populated.push({ score: salaryScore, weight: weights.salary });

  const totalWeight = populated.reduce((s, p) => s + p.weight, 0);
  const baseScore =
    totalWeight > 0
      ? Math.round(populated.reduce((s, p) => s + (p.score * p.weight) / totalWeight, 0))
      : 0;

  // Combine with InterviewFeedback averages when present
  const interviewScore = computeInterviewAverage(feedbacks);
  const finalScore =
    interviewScore !== null
      ? Math.round(baseScore * 0.65 + interviewScore * 0.35)
      : baseScore;

  if (interviewScore !== null) {
    reasons.push(`Interview feedback average (${interviewScore}%) factored into final score`);
  }

  const confidence: "HIGH" | "MEDIUM" | "LOW" =
    populated.length >= 4 ? "HIGH" : populated.length >= 2 ? "MEDIUM" : "LOW";

  let aiDecision: AiDecision = "AUTO_REJECT";
  if (finalScore >= thresholds.autoShortlist) aiDecision = "AUTO_SHORTLIST";
  else if (finalScore >= thresholds.interview) aiDecision = "RECOMMEND_INTERVIEW";
  else if (finalScore >= thresholds.autoReject) aiDecision = "HOLD_REVIEW";

  // Predictive Hiring Analytics
  const noticeDays =
    typeof candidate.noticePeriodDays === "number"
      ? candidate.noticePeriodDays
      : normalizeNoticePeriodDays(candidate.noticePeriod) ?? 30;

  let acceptProb = 65;
  if (salaryScore !== null) acceptProb += (salaryScore - 60) * 0.25;
  if (locationScore !== null) acceptProb += (locationScore - 60) * 0.15;
  if (noticeDays <= 15) acceptProb += 10;
  else if (noticeDays >= 60) acceptProb -= 12;
  if (finalScore >= 80) acceptProb += 5;

  const offerAcceptanceProb = Math.max(15, Math.min(96, Math.round(acceptProb)));
  const dropoutPercent = Math.max(4, Math.min(85, 100 - offerAcceptanceProb));
  const dropoutLevel: "Low" | "Medium" | "High" =
    dropoutPercent < 25 ? "Low" : dropoutPercent < 45 ? "Medium" : "High";

  const estimatedTthDays = Math.max(
    10,
    Math.min(110, Math.round(18 + noticeDays * 0.65 + (finalScore < 70 ? 7 : 0))),
  );

  const predictionBasis =
    orgHistoryCount >= 10
      ? "Org Calibrated"
      : `Heuristic Baseline (${orgHistoryCount}/10 org records)`;

  return {
    score: finalScore,
    confidence,
    aiDecision,
    engineVersion: ENGINE_VERSION,
    factors: {
      skillScore,
      semanticScore,
      experienceScore,
      locationScore,
      salaryScore,
      interviewScore,
    },
    matchedSkills,
    inferredSkills,
    missingSkills,
    bonusSkills,
    reasons,
    predictions: {
      offerAcceptanceProb,
      dropoutRisk: { level: dropoutLevel, percent: dropoutPercent },
      estimatedTthDays,
      predictionBasis,
    },
  };
}

// ---------------------------------------------------------------------------
// 5. Checklist & Form-vs-CV Discrepancy Helpers
// ---------------------------------------------------------------------------

export interface JobChecklistItem {
  id: string;
  item: string;
  category: "Skill" | "Experience" | "Logistics" | "Qualification";
  required: boolean;
}

function deterministicChecklistFromJob(jobText: string): JobChecklistItem[] {
  const items: JobChecklistItem[] = [];
  const lines = jobText
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter((l) => l.length >= 12 && l.length <= 160);

  for (const line of lines) {
    if (items.length >= 6) break;
    const lower = line.toLowerCase();
    const category: JobChecklistItem["category"] =
      /\b(year|yrs|experience|senior|lead)\b/.test(lower)
        ? "Experience"
        : /\b(remote|hybrid|onsite|location|relocate|notice)\b/.test(lower)
          ? "Logistics"
          : /\b(degree|b\.tech|bachelor|master|certification)\b/.test(lower)
            ? "Qualification"
            : "Skill";

    items.push({
      id: `chk_${items.length + 1}`,
      item: line,
      category,
      required: !/\b(nice to have|preferred|bonus|plus)\b/.test(lower),
    });
  }

  if (items.length === 0 && jobText.trim()) {
    items.push({
      id: "chk_1",
      item: "Verify core technical skills and role alignment",
      category: "Skill",
      required: true,
    });
  }

  return items;
}

export async function extractChecklistFromJob(
  jobText: string,
  settings?: ResolvedAISettings,
): Promise<JobChecklistItem[]> {
  const clean = jobText.trim();
  if (!clean) return [];

  const hasAiKey =
    Boolean(settings?.geminiApiKey) ||
    Boolean(settings?.openaiApiKey) ||
    Boolean(settings?.claudeApiKey);

  if (settings && hasAiKey) {
    try {
      const res = await callAIProvider(
        `Extract 4-6 concise recruiter screening checklist items from this job description. Return ONLY a JSON array of objects: [{"item": string, "category": "Skill"|"Experience"|"Logistics"|"Qualification", "required": boolean}].\n\nJob:\n${clean.slice(0, 3000)}`,
        "You are a technical recruiting assistant. Respond with valid JSON array only.",
        settings,
      );
      if (res.text) {
        const match = res.text.match(/\[[\s\S]*\]/);
        if (match) {
          const parsed = JSON.parse(match[0]) as Array<Record<string, unknown>>;
          if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.slice(0, 8).map((entry, idx) => ({
              id: `chk_${idx + 1}`,
              item: String(entry.item ?? "").trim() || "Verify requirement",
              category:
                entry.category === "Experience" ||
                entry.category === "Logistics" ||
                entry.category === "Qualification"
                  ? entry.category
                  : "Skill",
              required: Boolean(entry.required ?? true),
            }));
          }
        }
      }
    } catch {
      // Fallback to deterministic extraction
    }
  }

  return deterministicChecklistFromJob(clean);
}

export interface DiscrepancyItem {
  field: string;
  formValue: string;
  profileValue: string;
  severity: "LOW" | "MEDIUM" | "HIGH";
  message: string;
}

export function detectFormCvDiscrepancies(
  applicationForm: Record<string, unknown> | null | undefined,
  candidateProfile: Record<string, unknown> | null | undefined,
): DiscrepancyItem[] {
  if (!applicationForm || !candidateProfile) return [];
  const discrepancies: DiscrepancyItem[] = [];

  // 1. Notice period check
  const formNoticeRaw = applicationForm.noticePeriod ?? applicationForm.notice_period;
  const profNoticeRaw = candidateProfile.noticePeriodDays ?? candidateProfile.noticePeriod;
  const formNotice = normalizeNoticePeriodDays(
    typeof formNoticeRaw === "string" || typeof formNoticeRaw === "number" ? formNoticeRaw : null,
  );
  const profNotice = normalizeNoticePeriodDays(
    typeof profNoticeRaw === "string" || typeof profNoticeRaw === "number" ? profNoticeRaw : null,
  );
  if (formNotice !== null && profNotice !== null && Math.abs(formNotice - profNotice) > 15) {
    discrepancies.push({
      field: "noticePeriod",
      formValue: `${formNotice} days`,
      profileValue: `${profNotice} days`,
      severity: Math.abs(formNotice - profNotice) >= 30 ? "HIGH" : "MEDIUM",
      message: `Form notice period (${formNotice}d) differs from profile (${profNotice}d)`,
    });
  }

  // 2. Expected CTC check
  const formCtcRaw = applicationForm.expectedCtc ?? applicationForm.expected_ctc;
  const profCtcRaw = candidateProfile.expectedCtcLakhs ?? candidateProfile.expectedCtc;
  const formCtc = normalizeCtcToLakhs(
    typeof formCtcRaw === "string" || typeof formCtcRaw === "number" ? formCtcRaw : null,
  );
  const profCtc = normalizeCtcToLakhs(
    typeof profCtcRaw === "string" || typeof profCtcRaw === "number" ? profCtcRaw : null,
  );
  if (formCtc !== null && profCtc !== null && profCtc > 0) {
    const ratioDiff = Math.abs(formCtc - profCtc) / profCtc;
    if (ratioDiff > 0.2) {
      discrepancies.push({
        field: "expectedCtc",
        formValue: `${formCtc} LPA`,
        profileValue: `${profCtc} LPA`,
        severity: ratioDiff > 0.4 ? "HIGH" : "MEDIUM",
        message: `Form expected CTC (${formCtc}L) differs from profile (${profCtc}L)`,
      });
    }
  }

  // 3. Experience years check
  const formExpRaw = applicationForm.experienceYears ?? applicationForm.experience;
  const profExpRaw = candidateProfile.experienceYears;
  const formExp =
    typeof formExpRaw === "number"
      ? formExpRaw
      : typeof formExpRaw === "string"
        ? (() => {
            const cleaned = formExpRaw.trim().toLowerCase();
            if (/fresher|entry|0\s*(?:yr|year)/.test(cleaned)) return 0;
            const range = cleaned.match(/(\d+(?:\.\d+)?)\s*(?:-|to|–)\s*(\d+(?:\.\d+)?)/);
            if (range) return (parseFloat(range[1]) + parseFloat(range[2])) / 2;
            return parseFloat(cleaned);
          })()
        : NaN;
  const profExp = typeof profExpRaw === "number" ? profExpRaw : NaN;
  if (Number.isFinite(formExp) && Number.isFinite(profExp) && Math.abs(formExp - profExp) > 1.5) {
    discrepancies.push({
      field: "experienceYears",
      formValue: `${formExp} yrs`,
      profileValue: `${profExp} yrs`,
      severity: Math.abs(formExp - profExp) >= 3 ? "HIGH" : "MEDIUM",
      message: `Form experience (${formExp} yrs) differs from parsed CV (${profExp} yrs)`,
    });
  }

  // 4. City check
  const formCity = typeof applicationForm.city === "string" ? normalizeCity(applicationForm.city) : "";
  const profCity =
    typeof candidateProfile.city === "string" ? normalizeCity(candidateProfile.city) : "";
  if (formCity && profCity && formCity !== profCity) {
    discrepancies.push({
      field: "city",
      formValue: String(applicationForm.city),
      profileValue: String(candidateProfile.city),
      severity: "LOW",
      message: `Form city (${String(applicationForm.city)}) differs from profile (${String(candidateProfile.city)})`,
    });
  }

  return discrepancies;
}

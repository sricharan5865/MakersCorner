/**
 * Deterministic bias/inclusive-language & readability analyzer for Job Descriptions (IMP-041).
 */

export interface BiasHint {
  term: string;
  suggestion: string;
  category: "gendered" | "age" | "ableist" | "jargon";
}

export interface JdQualityReport {
  score: number;
  wordCount: number;
  avgSentenceLength: number;
  readabilityLabel: "Clear" | "Moderate" | "Dense";
  hints: BiasHint[];
}

const BIAS_PATTERNS: Array<{ re: RegExp; term: string; suggestion: string; category: BiasHint["category"] }> = [
  { re: /\brockstar\b/i, term: "rockstar", suggestion: "high-performing engineer / specialist", category: "gendered" },
  { re: /\bninja\b/i, term: "ninja", suggestion: "skilled practitioner / developer", category: "gendered" },
  { re: /\bguru\b/i, term: "guru", suggestion: "subject-matter expert", category: "jargon" },
  { re: /\baggressive\b/i, term: "aggressive", suggestion: "proactive / goal-driven", category: "gendered" },
  { re: /\bdominant\b/i, term: "dominant", suggestion: "leading / influential", category: "gendered" },
  { re: /\byoung\s+and\s+energetic\b/i, term: "young and energetic", suggestion: "motivated / adaptable", category: "age" },
  { re: /\bdigital\s+native\b/i, term: "digital native", suggestion: "comfortable with modern digital tools", category: "age" },
  { re: /\brecent\s+graduate\s+only\b/i, term: "recent graduate only", suggestion: "early-career candidates or equivalent experience", category: "age" },
  { re: /\bculture\s+fit\b/i, term: "culture fit", suggestion: "values alignment / culture add", category: "jargon" },
  { re: /\bable-bodied\b/i, term: "able-bodied", suggestion: "describe specific physical job requirements if any", category: "ableist" },
  { re: /\bhe\/she\b/i, term: "he/she", suggestion: "they / the candidate", category: "gendered" },
  { re: /\bmanpower\b/i, term: "manpower", suggestion: "workforce / staffing", category: "gendered" },
];

export function analyzeJobDescription(text: string): JdQualityReport {
  const clean = text.trim();
  const words = clean ? clean.split(/\s+/) : [];
  const sentences = clean ? clean.split(/[.!?]+/).filter((s) => s.trim().length > 0) : [];
  const avgSentenceLength = sentences.length > 0 ? Math.round((words.length / sentences.length) * 10) / 10 : 0;

  const hints: BiasHint[] = [];
  for (const rule of BIAS_PATTERNS) {
    if (rule.re.test(clean)) {
      hints.push({ term: rule.term, suggestion: rule.suggestion, category: rule.category });
    }
  }

  let readabilityLabel: JdQualityReport["readabilityLabel"] = "Clear";
  if (avgSentenceLength > 26) readabilityLabel = "Dense";
  else if (avgSentenceLength > 18) readabilityLabel = "Moderate";

  const penalty = hints.length * 8 + (readabilityLabel === "Dense" ? 12 : readabilityLabel === "Moderate" ? 4 : 0);
  const lengthBonus = words.length >= 120 && words.length <= 700 ? 0 : -8;
  const score = Math.max(0, Math.min(100, 100 - penalty + lengthBonus));

  return {
    score,
    wordCount: words.length,
    avgSentenceLength,
    readabilityLabel,
    hints,
  };
}

export interface ProfileCompletionInput {
  fullName: string;
  city: string;
  summary: string;
  skills: string[];
  experience: unknown[];
  resumeCount: number;
  ext: {
    gender?: string;
    dob?: string;
    preferredJobType?: string;
    preferredLocation?: string;
    education?: unknown[];
    languages?: unknown[];
    internships?: unknown[];
    projects?: unknown[];
    competitiveExams?: unknown[];
  };
}

export function readStoredProfileExt(userId?: string): ProfileCompletionInput["ext"] {
  try {
    const raw = localStorage.getItem(`tn-profile-ext-${userId || "anon"}`);
    if (raw) return JSON.parse(raw) as ProfileCompletionInput["ext"];
  } catch {
    // ignore
  }
  return {};
}

export function computeCandidateProfileCompletion(input: ProfileCompletionInput) {
  const ext = input.ext || {};
  const checks = [
    { done: Boolean(input.fullName.trim() && input.fullName.trim() !== "Candidate"), weight: 10 },
    { done: Boolean(input.city.trim()), weight: 5 },
    { done: Boolean(ext.gender), weight: 5 },
    { done: Boolean(ext.dob), weight: 5 },
    { done: Boolean(ext.preferredJobType), weight: 7 },
    { done: Boolean(ext.preferredLocation), weight: 8 },
    { done: Array.isArray(ext.education) && ext.education.length > 0, weight: 10 },
    { done: input.skills.length > 0, weight: 8 },
    { done: Array.isArray(ext.languages) && ext.languages.length > 0, weight: 5 },
    { done: Array.isArray(ext.internships) && ext.internships.length > 0, weight: 7 },
    { done: Array.isArray(ext.projects) && ext.projects.length > 0, weight: 8 },
    { done: Boolean(input.summary.trim()), weight: 6 },
    { done: Array.isArray(ext.competitiveExams) && ext.competitiveExams.length > 0, weight: 6 },
    { done: input.experience.length > 0, weight: 5 },
    { done: input.resumeCount > 0, weight: 5 },
  ];
  const completionPct = Math.min(
    100,
    checks.reduce((sum, c) => sum + (c.done ? c.weight : 0), 0),
  );
  const missingCount = checks.filter((c) => !c.done).length;
  return { completionPct, missingCount };
}

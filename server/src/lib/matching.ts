/**
 * Skill matching shared by the application pipeline and candidate profile
 * updates, so a candidate's stored match score is computed the same way
 * everywhere.
 */

const SKILL_ALIASES: Record<string, string> = {
  "react.js": "react",
  reactjs: "react",
  "node.js": "node",
  nodejs: "node",
  "next.js": "next",
  nextjs: "next",
  "vue.js": "vue",
  vuejs: "vue",
  "express.js": "express",
  expressjs: "express",
  "tailwindcss": "tailwind",
  "tailwind css": "tailwind",
  "ci/cd": "cicd",
  "ci cd": "cicd",
  "c++": "cpp",
  "c#": "csharp",
  ".net": "dotnet",
  dotnet: "dotnet",
  "machine learning": "machinelearning",
  ml: "machinelearning",
  js: "javascript",
  ts: "typescript",
  postgres: "postgresql",
  k8s: "kubernetes",
};

/** Canonical form used for comparisons: "React.js" and "React" are equal. */
export function normalizeSkill(raw: string): string {
  const cleaned = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (!cleaned) return "";
  if (SKILL_ALIASES[cleaned]) return SKILL_ALIASES[cleaned];
  return cleaned
    .replace(/\.js$/g, "")
    .replace(/[\s._-]+/g, "")
    .replace(/[^a-z0-9+#]/g, "");
}

export function computeMatchScore(
  candidateSkills: string[],
  jobSkills: string[],
): number {
  const normalizedJobSkills = Array.from(
    new Set(jobSkills.map(normalizeSkill).filter(Boolean)),
  );
  // No required skills means there is nothing to match against: returning 100
  // would auto-shortlist every applicant (#26).
  if (normalizedJobSkills.length === 0) return 0;

  const candidateSet = new Set(
    candidateSkills.map(normalizeSkill).filter(Boolean),
  );

  let matched = 0;
  for (const skill of normalizedJobSkills) {
    if (candidateSet.has(skill)) matched += 1;
  }

  return Math.max(
    0,
    Math.min(100, Math.round((matched / normalizedJobSkills.length) * 100)),
  );
}

/** Auto-shortlisting needs a real score, not just a low threshold. */
export function shouldAutoShortlist(
  matchScore: number,
  threshold: number,
): boolean {
  return matchScore > 0 && matchScore >= threshold;
}

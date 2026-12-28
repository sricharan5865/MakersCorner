/**
 * Explainable job match helper (IMP-017).
 * Derives transparent, factual match reasons strictly from real job & candidate fields.
 * Never fabricates scores or skills.
 */

export interface MatchCandidateInput {
  skills?: string[]
  city?: string
  expectedCtc?: string
  workModePreference?: string
}

export interface MatchJobInput {
  skills?: string[]
  location?: string
  workMode?: string
  salaryMax?: number
  salaryMin?: number
}

export interface MatchReason {
  label: string
  detail: string
  kind: "skill" | "location" | "mode" | "salary"
}

export function explainJobMatch(
  candidate: MatchCandidateInput,
  job: MatchJobInput
): MatchReason[] {
  const reasons: MatchReason[] = []

  const candSkills = new Set(
    (candidate.skills ?? []).map((s) => s.trim().toLowerCase()).filter(Boolean)
  )
  const matchedSkills = (job.skills ?? []).filter((s) =>
    candSkills.has(s.trim().toLowerCase())
  )
  if (matchedSkills.length > 0) {
    const shown = matchedSkills.slice(0, 4).join(", ")
    reasons.push({
      label: `${matchedSkills.length} skill${matchedSkills.length === 1 ? "" : "s"} match`,
      detail: matchedSkills.length > 4 ? `${shown} +${matchedSkills.length - 4} more` : shown,
      kind: "skill",
    })
  }

  const candCity = (candidate.city ?? "").trim().toLowerCase()
  const jobLoc = (job.location ?? "").trim().toLowerCase()
  if (candCity && jobLoc && (jobLoc.includes(candCity) || candCity.includes(jobLoc))) {
    reasons.push({
      label: "Same city",
      detail: job.location ?? candidate.city ?? "",
      kind: "location",
    })
  }

  if ((job.workMode ?? "").trim().toLowerCase() === "remote") {
    reasons.push({
      label: "Remote-friendly role",
      detail: "Work from anywhere",
      kind: "mode",
    })
  }

  const rawCtc = (candidate.expectedCtc ?? "").replace(/,/g, "")
  const ctcMatch = rawCtc.match(/(\d+(?:\.\d+)?)/)
  const expectedLakhs = ctcMatch ? Number.parseFloat(ctcMatch[1]) : NaN
  const jobMaxLakhs =
    typeof job.salaryMax === "number" && job.salaryMax > 1000
      ? job.salaryMax / 100000
      : job.salaryMax ?? 0

  if (Number.isFinite(expectedLakhs) && expectedLakhs > 0 && jobMaxLakhs > 0) {
    if (jobMaxLakhs >= expectedLakhs) {
      reasons.push({
        label: "Salary fit",
        detail: `Budget reaches ₹${Math.round(jobMaxLakhs)} LPA`,
        kind: "salary",
      })
    }
  }

  return reasons.slice(0, 3)
}

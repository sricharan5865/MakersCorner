/**
 * Static product catalog of the AI agents the platform ships with.
 *
 * This is configuration/feature metadata (agent name, purpose, trigger event,
 * default state, approval policy) — not sample customer, job or candidate data.
 * Real hiring records always come from the API.
 */
export const agentCatalog: string[][] = [
  [
    "Employer Onboarding Agent",
    "Guides tenant setup and configuration",
    "Organization created",
    "Active",
    "Approval for external actions",
  ],
  [
    "JD Authoring Agent",
    "Drafts inclusive, outcome-led job descriptions",
    "Recruiter request",
    "Active",
    "Human approval required",
  ],
  [
    "Requirement Feasibility Agent",
    "Flags unrealistic role constraints",
    "Job draft saved",
    "Active",
    "Advisory only",
  ],
  [
    "Job Distribution Agent",
    "Prepares channel-specific job posts",
    "Job approved",
    "Paused",
    "Publish approval required",
  ],
  [
    "CV Ingestion Agent",
    "Extracts structured resume information",
    "Resume uploaded",
    "Active",
    "Auto-run",
  ],
  [
    "Candidate Profile Agent",
    "Builds unified candidate profiles",
    "Candidate created",
    "Active",
    "Auto-run",
  ],
  [
    "Identity / Duplicate Detection Agent",
    "Detects possible duplicate profiles",
    "Profile updated",
    "Active",
    "Merge approval required",
  ],
  [
    "Match & Ranking Agent",
    "Surfaces explainable candidate recommendations",
    "Job published",
    "Active",
    "Human review required",
  ],
  [
    "Candidate Discovery Agent",
    "Finds candidates across the talent network",
    "Search requested",
    "Active",
    "Consent policies enforced",
  ],
  [
    "Outreach Agent",
    "Drafts personalized candidate outreach",
    "Sequence started",
    "Paused",
    "Send approval required",
  ],
  [
    "WhatsApp Survey Agent",
    "Runs consented screening surveys",
    "Candidate opts in",
    "Active",
    "Template approval required",
  ],
  [
    "Eligibility Agent",
    "Checks configured role eligibility rules",
    "Application received",
    "Active",
    "Advisory only",
  ],
  [
    "Candidate Gap Agent",
    "Explains skill and experience gaps",
    "Match generated",
    "Active",
    "Advisory only",
  ],
  [
    "CV Coach Agent",
    "Suggests candidate-owned resume improvements",
    "Candidate request",
    "Active",
    "Candidate controls changes",
  ],
]

/** The single source of truth for application pipeline stages. */
export const ALLOWED_STAGES = [
  "Applied",
  "Under review",
  "Shortlisted",
  "Assessment",
  "Interview",
  "Interview Round 1",
  "Interview Round 2",
  "Final Round",
  "Offer Extended",
  "Offer Released",
  "Hired",
  "Joined",
  "Rejected",
  "Withdrawn",
] as const;

export type ApplicationStage = (typeof ALLOWED_STAGES)[number];

export const TERMINAL_STAGES: ReadonlySet<string> = new Set([
  "Hired",
  "Joined",
  "Withdrawn",
]);

export function isPermittedTerminalTransition(from: string, to: string): boolean {
  return from === to || !TERMINAL_STAGES.has(from) || (from === "Hired" && to === "Joined");
}

export function isAllowedStage(value: string): value is ApplicationStage {
  return (ALLOWED_STAGES as readonly string[]).includes(value);
}

/**
 * Compresses a candidate profile object before sending it to an LLM,
 * stripping heavy/redundant fields to reduce token overhead.
 */
export function compressCandidateProfile<T extends Record<string, unknown>>(
  profile: T | null | undefined,
): Record<string, unknown> {
  if (!profile) return {};
  const clone: Record<string, unknown> = { ...profile };
  const keysToStrip = [
    "hrQuestionsJson",
    "technicalQuestionsJson",
    "resumeText",
    "createdAt",
    "updatedAt",
    "resumes",
    "resumeChunks",
    "applications",
    "bookedSlots",
    "interviews",
    "offers",
    "messageThreads",
  ];
  for (const key of keysToStrip) {
    delete clone[key];
  }
  return clone;
}

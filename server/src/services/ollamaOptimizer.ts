/**
 * Compresses a candidate profile object before sending it to an LLM,
 * stripping heavy/redundant fields to reduce token overhead while
 * keeping essential scalar fields.
 */
export function compressCandidateProfile<T extends Record<string, unknown>>(
  profile: T | null | undefined,
): Record<string, unknown> {
  if (!profile) return {};
  const clone: Record<string, unknown> = { ...profile };
  const keysToStrip = [
    "hrQuestionsJson",
    "technicalQuestionsJson",
    "hrQuestions",
    "technicalQuestions",
    "interviewQuestions",
    "resumeText",
    "resumeUrl",
    "resumePath",
    "createdAt",
    "updatedAt",
    "resumes",
    "resumeChunks",
    "applications",
    "bookedSlots",
    "interviews",
    "offers",
    "messageThreads",
    "history",
    "comments",
    "checklist",
    "checklistScore",
    "matchedRequirements",
    "unmatchedRequirements",
    "privacyJson",
  ];
  for (const key of keysToStrip) {
    delete clone[key];
  }
  return clone;
}

/**
 * Recursively strips `description` fields from JSON schemas to cut prompt tokens.
 */
export function stripSchemaDescriptions<T>(schema: T): T {
  if (!schema || typeof schema !== "object") return schema;
  if (Array.isArray(schema)) {
    return schema.map((item) => stripSchemaDescriptions(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(schema as Record<string, unknown>)) {
    if (k === "description") continue;
    out[k] = stripSchemaDescriptions(v);
  }
  return out as T;
}

import { callAIProvider, getEffectiveAISettings } from "./aiProvider";

export interface AiResponse {
  provider: string;
  text: string;
  suggestions?: string[];
}

export class AiUnavailableError extends Error {
  readonly detail: string;
  readonly attempted: string[];

  constructor(detail: string, attempted: string[] = []) {
    super("No AI provider could answer this request.");
    this.name = "AiUnavailableError";
    this.detail = detail;
    this.attempted = attempted;
  }
}

async function run(
  prompt: string,
  systemInstruction: string,
  organizationId?: string | null,
): Promise<AiResponse> {
  const settings = await getEffectiveAISettings(organizationId);
  const ai = await callAIProvider(prompt, systemInstruction, settings);
  if (!ai.text) {
    throw new AiUnavailableError(ai.error ?? "AI provider returned no text.", ai.attempted);
  }
  return { provider: ai.provider, text: ai.text };
}

export async function generateJdSuggestions(
  title: string,
  description: string,
  organizationId?: string | null,
): Promise<AiResponse> {
  return run(
    `Suggest 3 concise, inclusive improvements for this job description (${title}):\n${description}`,
    "You are an expert technical recruiter. Be concise and actionable.",
    organizationId,
  );
}

export async function generateCareerCoachReply(
  prompt: string,
  role = "Candidate",
  organizationId?: string | null,
): Promise<AiResponse> {
  return run(
    `You are an AI Career Coach for a ${role}. Answer concisely and actionably:\n${prompt}`,
    "You are a concise, practical career coach. Tailor advice specifically to the user's prompt and role.",
    organizationId,
  );
}

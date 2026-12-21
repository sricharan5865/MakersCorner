import { z } from "zod";

export const screeningAnswersInput = z.array(z.string().trim().min(1).max(4000)).max(50);

export function prepareScreeningAnswers(questions: string[], answers: unknown) {
  const normalized = questions.map((question) => question.trim()).filter(Boolean);
  if (!normalized.length) return { ok: true as const, answers: [] };
  const parsed = screeningAnswersInput.safeParse(answers);
  if (!parsed.success || parsed.data.length !== normalized.length) {
    return { ok: false as const, error: "Answer each role-specific screening question before applying." };
  }
  return {
    ok: true as const,
    answers: normalized.map((question, index) => ({ question, answer: parsed.data[index] })),
  };
}

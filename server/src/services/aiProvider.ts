import prisma from "../lib/prisma";
import { assertSafeServiceUrlResolved } from "../lib/urlSafety";
import { decryptSecret } from "../lib/secrets";
import { compressCandidateProfile } from "./ollamaOptimizer";

export interface ResolvedAISettings {
  activeProvider: string;
  ollamaUrl: string;
  ollamaModel: string;
  /** True only when an Ollama URL was configured (or Ollama is the chosen provider). */
  ollamaConfigured: boolean;
  geminiApiKey: string;
  openaiApiKey: string;
  claudeApiKey: string;
  imapHost: string;
  imapPort: number;
  imapUser: string;
  imapPass: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  smtpFrom: string;
}

export interface QAItem {
  question: string;
  answer: string;
}

export interface ParsedResumeResult {
  headline: string;
  skills: string[];
  summary: string;
  experience: Array<{
    company: string;
    role: string;
    period: string;
    impact: string;
  }>;
  /** 0 means "no assessment was produced"; it is never a fabricated score. */
  atsScore: number;
  provider: string;
}

const SETTINGS_CACHE_TTL_MS = 30_000;
const settingsCache = new Map<
  string,
  { value: ResolvedAISettings; expiresAt: number }
>();

/** Called after settings are written so the next request re-reads the row. */
export function invalidateAISettingsCache(organizationId?: string | null): void {
  settingsCache.delete(organizationId ?? "__global__");
}

function cacheKey(organizationId?: string | null): string {
  return organizationId ?? "__global__";
}

export async function getEffectiveAISettings(
  organizationId?: string | null,
): Promise<ResolvedAISettings> {
  const key = cacheKey(organizationId);
  const cached = settingsCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value;
  }

  const dbSettings = organizationId
    ? await prisma.aISettings.findUnique({ where: { organizationId } })
    : await prisma.aISettings.findFirst({
        where: { organizationId: null },
        orderBy: { createdAt: "asc" },
      });

  const activeProvider = (
    dbSettings?.activeProvider ||
    process.env.AI_PROVIDER ||
    "ollama"
  ).toLowerCase();

  const configuredOllamaUrl =
    dbSettings?.ollamaUrl?.trim() || process.env.OLLAMA_URL?.trim() || "";
  const ollamaConfigured = Boolean(configuredOllamaUrl) || activeProvider === "ollama";

  // Organization-scoped settings never borrow the platform's environment keys,
  // so one tenant's traffic cannot be billed to the shared platform key (#47).
  const useEnvKeys = organizationId == null;

  const value: ResolvedAISettings = {
    activeProvider,
    ollamaUrl: configuredOllamaUrl || "http://127.0.0.1:11434",
    ollamaModel:
      dbSettings?.ollamaModel || process.env.OLLAMA_MODEL || "llama3.2:3b",
    ollamaConfigured,
    geminiApiKey:
      decryptSecret(dbSettings?.geminiApiKey) ||
      (useEnvKeys ? process.env.GEMINI_API_KEY || "" : ""),
    openaiApiKey:
      decryptSecret(dbSettings?.openaiApiKey) ||
      (useEnvKeys ? process.env.OPENAI_API_KEY || "" : ""),
    claudeApiKey:
      decryptSecret(dbSettings?.claudeApiKey) ||
      (useEnvKeys ? process.env.CLAUDE_API_KEY || "" : ""),
    imapHost: dbSettings?.imapHost || (useEnvKeys ? process.env.IMAP_HOST || "" : ""),
    imapPort: dbSettings?.imapPort || (useEnvKeys ? Number(process.env.IMAP_PORT || 993) : 993),
    imapUser: dbSettings?.imapUser || (useEnvKeys ? process.env.IMAP_USER || "" : ""),
    imapPass: decryptSecret(dbSettings?.imapPass) || (useEnvKeys ? process.env.IMAP_PASS || "" : ""),
    smtpHost: dbSettings?.smtpHost || (useEnvKeys ? process.env.SMTP_HOST || "" : ""),
    smtpPort: dbSettings?.smtpPort || (useEnvKeys ? Number(process.env.SMTP_PORT || 587) : 587),
    smtpSecure:
      dbSettings?.smtpHost
        ? Boolean(dbSettings.smtpSecure)
        : useEnvKeys && process.env.SMTP_SECURE !== undefined
          ? process.env.SMTP_SECURE.toLowerCase() === "true"
          : (Number(dbSettings?.smtpPort || (useEnvKeys ? process.env.SMTP_PORT || 587 : 587)) === 465),
    smtpUser: dbSettings?.smtpUser || (useEnvKeys ? process.env.SMTP_USER || "" : ""),
    smtpPass: decryptSecret(dbSettings?.smtpPass) || (useEnvKeys ? process.env.SMTP_PASS || "" : ""),
    smtpFrom: dbSettings?.smtpFrom || (useEnvKeys ? process.env.SMTP_FROM || "" : ""),
  };

  settingsCache.set(key, {
    value,
    expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS,
  });
  return value;
}

/** Extract the first complete top-level JSON object, ignoring braces inside strings. */
function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = raw.trim();
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates = fenced ? [fenced[1], text] : [text];

  for (const candidate of candidates) {
    const start = candidate.indexOf("{");
    if (start === -1) continue;

    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < candidate.length; i += 1) {
      const ch = candidate[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (ch === "\\") {
          escaped = true;
        } else if (ch === '"') {
          inString = false;
        }
        continue;
      }
      if (ch === '"') {
        inString = true;
        continue;
      }
      if (ch === "{") depth += 1;
      if (ch === "}") {
        depth -= 1;
        if (depth === 0) {
          try {
            const parsed = JSON.parse(candidate.slice(start, i + 1));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              return parsed as Record<string, unknown>;
            }
          } catch {
            // keep scanning for the next balanced object
          }
          break;
        }
      }
    }
  }
  return null;
}

// Model IDs retire regularly; override any of these from the environment
// instead of editing code when a provider deprecates a model.
// Defaults are real, currently-served model ids; the previous placeholders
// (gpt-6-luna, gemini-3.8-flash, claude-haiku-5-5) 404'd on every call.
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.0-flash";
const OPENROUTER_GEMINI_MODEL =
  process.env.OPENROUTER_GEMINI_MODEL || "google/gemini-2.0-flash-001";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4o-mini";
const OPENROUTER_OPENAI_MODEL =
  process.env.OPENROUTER_OPENAI_MODEL || "openai/gpt-4o-mini";
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-3-5-haiku-latest";

const MAX_OUTPUT_TOKENS = Number.parseInt(
  process.env.AI_MAX_OUTPUT_TOKENS ?? "2048",
  10,
);

export interface AIProviderResult {
  text: string;
  provider: string;
  error?: string;
  attempted?: string[];
}

/** Retry 429/5xx with a short backoff; never retry 4xx client errors. */
async function fetchWithRetry(
  url: string,
  init: RequestInit,
  attempts = 2,
): Promise<Response> {
  let lastError: unknown = null;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const res = await fetch(url, init);
      if (res.status !== 429 && res.status < 500) return res;
      if (attempt === attempts - 1) return res;
      await res.text().catch(() => undefined);
    } catch (err) {
      lastError = err;
      if (attempt === attempts - 1) throw err;
    }
    await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
  }
  throw lastError instanceof Error ? lastError : new Error("Request failed");
}

async function describeHttpFailure(
  provider: string,
  res: { status: number; text: () => Promise<string> },
): Promise<string> {
  let detail = "";
  try {
    detail = (await res.text()).replace(/\s+/g, " ").slice(0, 180);
  } catch {
    // body not readable
  }
  return `${provider}: HTTP ${res.status}${detail ? ` — ${detail}` : ""}`;
}

export async function callAIProvider(
  prompt: string,
  systemInstruction: string,
  settings: ResolvedAISettings,
): Promise<AIProviderResult> {
  // Enforce global platform emergency Kill Switch & spend cap across every AI feature (#233, DF-02).
  const globalKill = await prisma.aISettings.findFirst({
    where: { organizationId: null },
    select: { agentKillSwitch: true, monthlySpendCapUsd: true },
  });
  if (globalKill?.agentKillSwitch) {
    throw new Error("AI features are temporarily paused by the platform administrator (Kill Switch active).");
  }
  if (typeof globalKill?.monthlySpendCapUsd === "number" && globalKill.monthlySpendCapUsd <= 0) {
    throw new Error("AI features are paused because the monthly AI spend cap is set to $0.");
  }

  const providersToTry: string[] = [settings.activeProvider];
  if (!providersToTry.includes("gemini") && settings.geminiApiKey) {
    providersToTry.push("gemini");
  }
  if (!providersToTry.includes("openai") && settings.openaiApiKey) {
    providersToTry.push("openai");
  }
  if (!providersToTry.includes("claude") && settings.claudeApiKey) {
    providersToTry.push("claude");
  }
  // Ollama is only a fallback when it was actually configured. Blindly
  // appending it cost every failed request an extra 25s connection timeout (#45).
  if (!providersToTry.includes("ollama") && settings.ollamaConfigured) {
    providersToTry.push("ollama");
  }

  const failures: string[] = [];
  const maxTokens = Number.isFinite(MAX_OUTPUT_TOKENS) ? MAX_OUTPUT_TOKENS : 2048;

  for (const provider of providersToTry) {
    let missingConfig: string | null = null;
    if (provider === "gemini" && !settings.geminiApiKey) {
      missingConfig = "gemini: no Gemini/OpenRouter API key saved";
    } else if (provider === "openai" && !settings.openaiApiKey) {
      missingConfig = "openai: no OpenAI API key saved";
    } else if (provider === "claude" && !settings.claudeApiKey) {
      missingConfig = "claude: no Claude API key saved";
    } else if (provider === "ollama" && !settings.ollamaConfigured) {
      missingConfig = "ollama: no Ollama URL configured";
    }
    if (missingConfig) {
      failures.push(missingConfig);
      continue;
    }

    try {
      if (provider === "gemini" && settings.geminiApiKey) {
        const apiKey = settings.geminiApiKey.trim();
        if (apiKey.startsWith("sk-or-")) {
          const res = await fetchWithRetry(
            "https://openrouter.ai/api/v1/chat/completions",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${apiKey}`,
              },
              signal: AbortSignal.timeout(20_000),
              body: JSON.stringify({
                model: OPENROUTER_GEMINI_MODEL,
                max_tokens: maxTokens,
                messages: [
                  { role: "system", content: systemInstruction },
                  { role: "user", content: prompt },
                ],
              }),
            },
          );
          if (res.ok) {
            const json = (await res.json()) as {
              choices?: Array<{ message?: { content?: string } }>;
            };
            const text = json.choices?.[0]?.message?.content?.trim();
            if (text) return { text, provider: "openrouter" };
            failures.push("openrouter: empty response");
          } else {
            failures.push(await describeHttpFailure("openrouter", res));
          }
        } else {
          // The key travels in a header, never in the query string, so it does
          // not leak into proxy logs or browser history (#9).
          const res = await fetchWithRetry(
            `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "x-goog-api-key": apiKey,
              },
              signal: AbortSignal.timeout(20_000),
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: systemInstruction }] },
                contents: [{ parts: [{ text: prompt }] }],
                generationConfig: { maxOutputTokens: maxTokens },
              }),
            },
          );
          if (res.ok) {
            const json = (await res.json()) as {
              candidates?: Array<{
                content?: { parts?: Array<{ text?: string }> };
              }>;
            };
            const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
            if (text) return { text, provider: "gemini" };
            failures.push("gemini: empty response");
          } else {
            failures.push(await describeHttpFailure("gemini", res));
          }
        }
      }

      if (provider === "openai" && settings.openaiApiKey) {
        const apiKey = settings.openaiApiKey.trim();
        const url = apiKey.startsWith("sk-or-")
          ? "https://openrouter.ai/api/v1/chat/completions"
          : "https://api.openai.com/v1/chat/completions";
        const res = await fetchWithRetry(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({
            model: apiKey.startsWith("sk-or-")
              ? OPENROUTER_OPENAI_MODEL
              : OPENAI_MODEL,
            // Current OpenAI chat models reject the legacy `max_tokens`
            // parameter; OpenRouter still expects it.
            ...(apiKey.startsWith("sk-or-")
              ? { max_tokens: maxTokens }
              : { max_completion_tokens: maxTokens }),
            messages: [
              { role: "system", content: systemInstruction },
              { role: "user", content: prompt },
            ],
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
          };
          const text = json.choices?.[0]?.message?.content?.trim();
          if (text) return { text, provider: "openai" };
          failures.push("openai: empty response");
        } else {
          failures.push(await describeHttpFailure("openai", res));
        }
      }

      if (provider === "claude" && settings.claudeApiKey) {
        const apiKey = settings.claudeApiKey.trim();
        const res = await fetchWithRetry("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({
            model: CLAUDE_MODEL,
            max_tokens: maxTokens,
            system: systemInstruction,
            messages: [{ role: "user", content: prompt }],
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            content?: Array<{ text?: string }>;
          };
          const text = json.content?.[0]?.text?.trim();
          if (text) return { text, provider: "claude" };
          failures.push("claude: empty response");
        } else {
          failures.push(await describeHttpFailure("claude", res));
        }
      }

      if (provider === "ollama" && settings.ollamaConfigured) {
        const safeOllama = await assertSafeServiceUrlResolved(settings.ollamaUrl, {
          label: "Ollama URL",
          env: "OLLAMA_ALLOW_PRIVATE",
        });
        const base = safeOllama.url;
        const res = await fetchWithRetry(`${base}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(25_000),
          body: JSON.stringify({
            model: settings.ollamaModel || "llama3.2:3b",
            stream: false,
            options: { num_predict: maxTokens },
            messages: [
              { role: "system", content: systemInstruction },
              { role: "user", content: prompt },
            ],
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as {
            message?: { content?: string };
          };
          const text = json.message?.content?.trim();
          if (text) return { text, provider: "ollama" };
          failures.push("ollama: empty response");
        } else {
          failures.push(await describeHttpFailure("ollama", res));
        }
      }
    } catch (err) {
      failures.push(
        `${provider}: ${err instanceof Error ? err.message : String(err)}`,
      );
      // try next configured provider
    }
  }

  return {
    text: "",
    provider: "",
    error: failures.join("; ") || "No AI provider is configured.",
    attempted: providersToTry,
  };
}

const KNOWN_SKILLS = [
  "React", "TypeScript", "JavaScript", "Node.js", "Python", "Java", "Go",
  "PostgreSQL", "MongoDB", "Docker", "Kubernetes", "AWS", "Next.js", "Tailwind",
  "Figma", "Design Systems", "SQL", "GraphQL", "REST", "Git", "CI/CD",
  "Machine Learning", "PyTorch", "TensorFlow", "C++", "Spring Boot", "Express",
];

const SKILL_PATTERNS = KNOWN_SKILLS.map((skill) => ({
  skill,
  // Word-boundary-ish match so "Java" does not match "JavaScript",
  // "SQL" does not match "MySQL" and "Git" does not match "digital" (#44).
  pattern: new RegExp(
    `(^|[^a-z0-9+#])${skill
      .toLowerCase()
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9+#])`,
    "i",
  ),
}));

export function extractSkillsHeuristic(rawText: string): string[] {
  return SKILL_PATTERNS.filter(({ pattern }) => pattern.test(rawText)).map(
    ({ skill }) => skill,
  );
}

export async function parseResumeWithAI(
  rawText: string,
  targetRole: string,
  settings: ResolvedAISettings,
): Promise<ParsedResumeResult> {
  const trimmed = rawText.slice(0, 12000).trim();
  if (trimmed) {
    const aiRes = await callAIProvider(
      `Parse this resume for target role "${targetRole || "General"}". Return strict JSON: {"headline":string,"skills":string[],"summary":string,"experience":[{"company":string,"role":string,"period":string,"impact":string}],"atsScore":number|null}\n\nRESUME:\n${trimmed}`,
      "You are an expert technical recruiter and ATS resume parser. Return valid JSON only. Never invent a numeric ATS score: return null when you cannot justify one.",
      settings,
    );
    if (aiRes?.text) {
      const parsed = extractJsonObject(aiRes.text);
      if (parsed) {
        const skills = Array.isArray(parsed.skills)
          ? parsed.skills.map(String).filter(Boolean).slice(0, 25)
          : extractSkillsHeuristic(trimmed);
        const experience = Array.isArray(parsed.experience)
          ? parsed.experience.slice(0, 8).map((e) => {
              const rec = (e && typeof e === "object" ? e : {}) as Record<string, unknown>;
              return {
                company: String(rec.company || ""),
                role: String(rec.role || ""),
                period: String(rec.period || ""),
                impact: String(rec.impact || ""),
              };
            })
          : [];
        const atsRaw = Number(parsed.atsScore);
        return {
          headline: String(parsed.headline || targetRole || "").slice(0, 180),
          skills,
          // Never fall back to slicing the raw PDF text into a "summary" (#43).
          summary: String(parsed.summary || "").slice(0, 1500),
          experience,
          // A missing score stays 0 (unknown) instead of a made-up number (#42).
          atsScore: Number.isFinite(atsRaw)
            ? Math.max(0, Math.min(100, Math.round(atsRaw)))
            : 0,
          provider: aiRes.provider,
        };
      }
    }
  }

  const heuristicSkills = extractSkillsHeuristic(trimmed);
  return {
    headline: targetRole || "",
    skills: heuristicSkills,
    summary: "",
    experience: [],
    atsScore: 0,
    provider: "heuristic",
  };
}

export async function generateCandidateQA(
  profile: Record<string, unknown>,
  settings: ResolvedAISettings,
): Promise<{
  hrQuestions: QAItem[];
  technicalQuestions: QAItem[];
  provider: string;
}> {
  const compressed = compressCandidateProfile(profile);
  const aiRes = await callAIProvider(
    `Generate 4 tailored HR interview questions+answers and 4 tailored Technical interview questions+answers for this candidate profile. Return strict JSON: {"hrQuestions":[{"question":string,"answer":string}],"technicalQuestions":[{"question":string,"answer":string}]}\n\nPROFILE:\n${JSON.stringify(compressed)}`,
    "You are a senior hiring panelist. Return valid JSON only with concise, candidate-specific questions and expected strong answers.",
    settings,
  );

  const parsed = aiRes?.text ? extractJsonObject(aiRes.text) : null;
  if (!parsed) {
    // No canned questions: they were presented as AI output but were not (#41).
    return { hrQuestions: [], technicalQuestions: [], provider: "" };
  }

  const norm = (arr: unknown): QAItem[] =>
    Array.isArray(arr)
      ? arr
          .filter((x) => x && typeof x === "object")
          .map((x) => {
            const r = x as Record<string, unknown>;
            return {
              question: String(r.question || "").trim(),
              answer: String(r.answer || "").trim(),
            };
          })
          .filter((x) => x.question && x.answer)
          .slice(0, 4)
      : [];

  return {
    hrQuestions: norm(parsed.hrQuestions),
    technicalQuestions: norm(parsed.technicalQuestions),
    provider: aiRes.provider,
  };
}

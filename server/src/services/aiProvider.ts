import prisma from "../lib/prisma";
import { compressCandidateProfile } from "./ollamaOptimizer";

export interface ResolvedAISettings {
  activeProvider: string;
  ollamaUrl: string;
  ollamaModel: string;
  geminiApiKey: string;
  openaiApiKey: string;
  claudeApiKey: string;
  imapHost: string;
  imapPort: number;
  imapUser: string;
  imapPass: string;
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
  atsScore: number;
  provider: string;
}

export async function getEffectiveAISettings(
  organizationId?: string | null,
): Promise<ResolvedAISettings> {
  const dbSettings = organizationId
    ? (await prisma.aISettings.findUnique({ where: { organizationId } })) ??
      (await prisma.aISettings.findFirst({ where: { organizationId: null } }))
    : await prisma.aISettings.findFirst({ where: { organizationId: null } });

  return {
    activeProvider: (
      dbSettings?.activeProvider ||
      process.env.AI_PROVIDER ||
      "ollama"
    ).toLowerCase(),
    ollamaUrl:
      dbSettings?.ollamaUrl ||
      process.env.OLLAMA_URL ||
      "http://127.0.0.1:11434",
    ollamaModel:
      dbSettings?.ollamaModel ||
      process.env.OLLAMA_MODEL ||
      "llama3.2:3b",
    geminiApiKey:
      dbSettings?.geminiApiKey || process.env.GEMINI_API_KEY || "",
    openaiApiKey:
      dbSettings?.openaiApiKey || process.env.OPENAI_API_KEY || "",
    claudeApiKey:
      dbSettings?.claudeApiKey || process.env.CLAUDE_API_KEY || "",
    imapHost: dbSettings?.imapHost || process.env.IMAP_HOST || "",
    imapPort: dbSettings?.imapPort || Number(process.env.IMAP_PORT || 993),
    imapUser: dbSettings?.imapUser || process.env.IMAP_USER || "",
    imapPass: dbSettings?.imapPass || process.env.IMAP_PASS || "",
  };
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const first = raw.indexOf("{");
  const last = raw.lastIndexOf("}");
  if (first === -1 || last <= first) return null;
  try {
    return JSON.parse(raw.slice(first, last + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

// Model IDs retire regularly; override any of these from the environment
// instead of editing code when a provider deprecates a model.
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const OPENROUTER_GEMINI_MODEL =
  process.env.OPENROUTER_GEMINI_MODEL || "google/gemini-3.8-flash";
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-6-luna";
const OPENROUTER_OPENAI_MODEL =
  process.env.OPENROUTER_OPENAI_MODEL || "openai/gpt-6-luna";
const CLAUDE_MODEL = process.env.CLAUDE_MODEL || "claude-haiku-5-5";

export interface AIProviderResult {
  text: string;
  provider: string;
  error?: string;
  attempted?: string[];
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
  if (!providersToTry.includes("ollama")) {
    providersToTry.push("ollama");
  }

  const failures: string[] = [];

  for (const provider of providersToTry) {
    let missingConfig: string | null = null;
    if (provider === "gemini" && !settings.geminiApiKey) {
      missingConfig = "gemini: no Gemini/OpenRouter API key saved";
    } else if (provider === "openai" && !settings.openaiApiKey) {
      missingConfig = "openai: no OpenAI API key saved";
    } else if (provider === "claude" && !settings.claudeApiKey) {
      missingConfig = "claude: no Claude API key saved";
    } else if (provider === "ollama" && !settings.ollamaUrl) {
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
          const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
            },
            signal: AbortSignal.timeout(20_000),
            body: JSON.stringify({
              model: OPENROUTER_GEMINI_MODEL,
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
            if (text) return { text, provider: "openrouter" };
            failures.push("openrouter: empty response");
          } else {
            failures.push(await describeHttpFailure("openrouter", res));
          }
        } else {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: AbortSignal.timeout(20_000),
              body: JSON.stringify({
                systemInstruction: { parts: [{ text: systemInstruction }] },
                contents: [{ parts: [{ text: prompt }] }],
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
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({
            model: apiKey.startsWith("sk-or-") ? OPENROUTER_OPENAI_MODEL : OPENAI_MODEL,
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
        const res = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": "2023-06-01",
          },
          signal: AbortSignal.timeout(20_000),
          body: JSON.stringify({
            model: CLAUDE_MODEL,
            max_tokens: 1500,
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

      if (provider === "ollama" && settings.ollamaUrl) {
        const base = settings.ollamaUrl.replace(/\/+$/, "");
        const res = await fetch(`${base}/api/chat`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(25_000),
          body: JSON.stringify({
            model: settings.ollamaModel || "llama3.2:3b",
            stream: false,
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

function extractSkillsHeuristic(rawText: string): string[] {
  const lower = rawText.toLowerCase();
  return KNOWN_SKILLS.filter((skill) => lower.includes(skill.toLowerCase()));
}

export async function parseResumeWithAI(
  rawText: string,
  targetRole: string,
  settings: ResolvedAISettings,
): Promise<ParsedResumeResult> {
  const trimmed = rawText.slice(0, 12000).trim();
  if (trimmed) {
    const aiRes = await callAIProvider(
      `Parse this resume for target role "${targetRole || "General"}". Return strict JSON: {"headline":string,"skills":string[],"summary":string,"experience":[{"company":string,"role":string,"period":string,"impact":string}],"atsScore":number}\n\nRESUME:\n${trimmed}`,
      "You are an expert technical recruiter and ATS resume parser. Return valid JSON only.",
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
          headline: String(parsed.headline || targetRole || "Candidate").slice(0, 180),
          skills,
          summary: String(parsed.summary || trimmed.slice(0, 320)).slice(0, 1500),
          experience,
          atsScore: Number.isFinite(atsRaw) ? Math.max(0, Math.min(100, Math.round(atsRaw))) : Math.min(95, 55 + skills.length * 5),
          provider: aiRes.provider,
        };
      }
    }
  }

  const heuristicSkills = extractSkillsHeuristic(trimmed);
  const firstLine = trimmed.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 4 && l.length < 120) || "";
  return {
    headline: targetRole || firstLine || "Uploaded Resume",
    skills: heuristicSkills,
    summary: trimmed ? trimmed.slice(0, 320).replace(/\s+/g, " ") : "Resume uploaded.",
    experience: [],
    atsScore: heuristicSkills.length > 0 ? Math.min(92, 50 + heuristicSkills.length * 6) : 50,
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

  if (aiRes?.text) {
    const parsed = extractJsonObject(aiRes.text);
    if (parsed) {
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
          : [];
      const hrQuestions = norm(parsed.hrQuestions);
      const technicalQuestions = norm(parsed.technicalQuestions);
      if (hrQuestions.length > 0 || technicalQuestions.length > 0) {
        return { hrQuestions, technicalQuestions, provider: aiRes.provider };
      }
    }
  }

  const skills = Array.isArray(profile.skills) ? profile.skills.map(String) : [];
  const headline = String(profile.headline || "this role");
  const city = String(profile.city || "your location");
  const notice = String(profile.noticePeriod || "your notice period");
  const primarySkill = skills[0] || "your primary stack";
  const secondarySkill = skills[1] || "system architecture";

  return {
    hrQuestions: [
      {
        question: `What motivates your transition into ${headline}?`,
        answer: `Look for alignment between their background in ${primarySkill}, growth goals, and the team's roadmap.`,
      },
      {
        question: `How do you manage stakeholder trade-offs under tight delivery timelines?`,
        answer: `Strong answer uses STAR format, clarifies prioritization criteria, and cites a measurable outcome.`,
      },
      {
        question: `Are you comfortable with work arrangements in ${city} and joining within ${notice}?`,
        answer: `Confirm availability, relocation/hybrid readiness, and notice buyout flexibility.`,
      },
    ],
    technicalQuestions: [
      {
        question: `Walk through a production challenge you solved using ${primarySkill}.`,
        answer: `Probe depth on root-cause analysis, performance/reliability metrics, and trade-offs made.`,
      },
      {
        question: `How would you design a scalable module combining ${primarySkill} and ${secondarySkill}?`,
        answer: `Evaluate data modeling, error boundaries, caching, and observability choices.`,
      },
      {
        question: `How do you test and maintain code quality across releases?`,
        answer: `Look for automated unit/integration testing, type safety, and regression prevention.`,
      },
    ],
    provider: "heuristic",
  };
}

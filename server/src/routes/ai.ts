import { Router, type Response } from "express"
import { z } from "zod"
import prisma from "../lib/prisma"
import { requireAuth, requireRole } from "../middleware/auth"
import { createRateLimiter, getClientIp } from "../middleware/rateLimit"
import { getEffectiveAISettings } from "../services/aiProvider"
import {
  AiUnavailableError,
  generateCareerCoachReply,
  generateJdSuggestions,
} from "../services/aiService"

const router = Router()

type AgentRun = {
  agent: string
  feature: string
  status: "ok" | "error"
  startedAt: number
  inputChars: number
  outputChars: number
}

// Persist every agent invocation to the audit log so the Agent Control Center
// can report real executions instead of placeholders. The actor id comes from
// the authenticated request, so no extra lookup (and no lost telemetry) is
// needed on either the success or error path (#56).
async function recordAgentRun(actorId: string | null, run: AgentRun): Promise<void> {
  try {
    await prisma.auditLog.create({
      data: {
        actorId,
        action: "AI_AGENT_RUN",
        targetType: "Agent",
        targetId: run.agent,
        metadata: {
          feature: run.feature,
          status: run.status,
          durationMs: Date.now() - run.startedAt,
          inputChars: run.inputChars,
          outputChars: run.outputChars,
          estimatedTokens: Math.round((run.inputChars + run.outputChars) / 4),
        },
      },
    })
  } catch (err) {
    console.warn("[ai] Failed to record agent run telemetry", err)
  }
}

const aiRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many AI requests. Please wait before trying again.",
  keyGenerator: (req) =>
    req.user?.id ? `ai:user:${req.user.id}` : `ai:ip:${getClientIp(req)}`,
})

function sendAiUnavailable(res: Response, err: unknown) {
  if (err instanceof AiUnavailableError) {
    // Provider error bodies stay in the server log (#54).
    console.error("[ai] Provider unavailable:", err.detail)
    res.status(503).json({
      error:
        "AI is not connected. Add a provider API key in Settings → AI Provider, or run Ollama locally.",
      attempted: err.attempted,
    })
    return
  }
  res.status(500).json({ error: "AI request failed. Please try again." })
}

// Reports whether a provider is configured without leaking secrets or
// spending tokens on a real completion.
router.get("/status", requireAuth, async (req, res) => {
  try {
    const settings = await getEffectiveAISettings(
      req.user!.role === "SUPER_ADMIN" ? null : req.user!.organizationId ?? null,
    )
    const hasKey =
      (settings.activeProvider === "gemini" && Boolean(settings.geminiApiKey)) ||
      (settings.activeProvider === "openai" && Boolean(settings.openaiApiKey)) ||
      (settings.activeProvider === "claude" && Boolean(settings.claudeApiKey)) ||
      (settings.activeProvider === "ollama" && Boolean(settings.ollamaUrl))
    res.json({
      configured: hasKey,
      provider: settings.activeProvider,
      ollamaUrl: settings.activeProvider === "ollama" ? settings.ollamaUrl : undefined,
    })
  } catch {
    res.status(500).json({ error: "Could not read AI settings." })
  }
})

router.post(
  "/jd-suggest",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  aiRateLimiter,
  async (req, res) => {
    const parsed = z
      .object({ title: z.string().min(1).max(200), description: z.string().max(10000).default("") })
      .safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ error: "Invalid request" })

    const organizationId = req.user!.organizationId ?? null
    const startedAt = Date.now()
    const inputChars = parsed.data.title.length + parsed.data.description.length
    try {
      const result = await generateJdSuggestions(
        parsed.data.title,
        parsed.data.description,
        organizationId,
      )
      void recordAgentRun(req.user!.id, {
        agent: "JD Assistant",
        feature: "jd-suggest",
        status: "ok",
        startedAt,
        inputChars,
        outputChars: result.text.length,
      })
      res.json(result)
    } catch (err) {
      void recordAgentRun(req.user!.id, {
        agent: "JD Assistant",
        feature: "jd-suggest",
        status: "error",
        startedAt,
        inputChars,
        outputChars: 0,
      })
      sendAiUnavailable(res, err)
    }
  },
)

router.post(
  "/career-assistant",
  requireAuth,
  // The career coach is a candidate tool; recruiters and admins were able to
  // burn the same quota from it (#55).
  requireRole("CANDIDATE"),
  aiRateLimiter,
  async (req, res) => {
    const parsed = z
      .object({ prompt: z.string().min(1).max(4000), role: z.string().max(200).optional() })
    .safeParse(req.body)
  if (!parsed.success) return res.status(400).json({ error: "Invalid request" })

  const organizationId = req.user!.organizationId ?? null
  const startedAt = Date.now()
  const inputChars = parsed.data.prompt.length + (parsed.data.role?.length ?? 0)
  try {
    const result = await generateCareerCoachReply(
      parsed.data.prompt,
      parsed.data.role,
      organizationId,
    )
    void recordAgentRun(req.user!.id, {
      agent: "Career Coach",
      feature: "career-assistant",
      status: "ok",
      startedAt,
      inputChars,
      outputChars: result.text.length,
    })
    res.json(result)
  } catch (err) {
    void recordAgentRun(req.user!.id, {
      agent: "Career Coach",
      feature: "career-assistant",
      status: "error",
      startedAt,
      inputChars,
      outputChars: 0,
    })
    sendAiUnavailable(res, err)
  }
})

export default router

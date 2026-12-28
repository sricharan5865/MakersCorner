import { Router, type Response } from "express"
import { z } from "zod"
import prisma from "../lib/prisma"
import { requireAuth, requireRole } from "../middleware/auth"
import { createRateLimiter, getClientIp } from "../middleware/rateLimit"
import { callAIProvider, getEffectiveAISettings } from "../services/aiProvider"
import { openReviewJob, resumeReviewInput, skillEvidence } from "../lib/resumeReview"
import {
  AiUnavailableError,
  generateCareerCoachReply,
  generateJdSuggestions,
} from "../services/aiService"
import { analyzeJobDescription } from "../services/jdBiasCheck"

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
  if (err && typeof err === "object" && (err as { code?: string }).code === "AGENT_PAUSED") {
    const message = err instanceof Error ? err.message : "Agent is currently paused."
    res.status(503).json({ error: message, code: "AGENT_PAUSED" })
    return
  }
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
  const msg = err instanceof Error ? err.message : ""
  if (/kill switch|ai.*disabled|spend cap/i.test(msg)) {
    res.status(503).json({ error: msg })
    return
  }
  res.status(500).json({ error: "AI request failed. Please try again." })
}

function normalizeAiOrgId(user: Express.Request["user"]): string | null {
  if (!user || user.role === "SUPER_ADMIN") return null
  const orgId = user.organizationId ?? null
  if (!orgId || orgId.startsWith("demo-")) return null
  return orgId
}

// Reports whether a provider is configured without leaking secrets or
// spending tokens on a real completion.
router.get("/status", requireAuth, async (req, res) => {
  try {
    const settings = await getEffectiveAISettings(normalizeAiOrgId(req.user))
    const hasKey =
      Boolean(settings.geminiApiKey) ||
      Boolean(settings.openaiApiKey) ||
      Boolean(settings.claudeApiKey) ||
      Boolean(settings.ollamaConfigured);
    // Do not expose the internal Ollama endpoint to every authenticated user.
    res.json({
      configured: hasKey,
      provider: settings.activeProvider,
    })
  } catch {
    res.status(500).json({ error: "Could not read AI settings." })
  }
})

router.post(
  "/jd-quality",
  requireAuth,
  requireRole("RECRUITER", "HIRING_MANAGER", "COMPANY_ADMIN", "SUPER_ADMIN"),
  async (req, res) => {
    const parsed = z
      .object({ text: z.string().min(1).max(20000) })
      .safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ error: "Invalid request" })
    }
    res.json(analyzeJobDescription(parsed.data.text))
  },
)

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

    const organizationId = normalizeAiOrgId(req.user)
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

  const organizationId = normalizeAiOrgId(req.user)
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

router.post("/resume-review", requireAuth, requireRole("CANDIDATE"), aiRateLimiter, async (req, res) => {
  const parsed = z.object({
    resumeId: z.string().min(1).max(100), jobId: z.string().min(1).max(100),
    consentToAI: z.boolean().default(false),
  }).safeParse(req.body)
  if (!parsed.success) { res.status(400).json({ error: "Choose a saved CV and an open job." }); return }
  const {resumeId,jobId,consentToAI} = parsed.data
  const startedAt = Date.now()
  const actorId = req.user!.id
  const organizationId = normalizeAiOrgId(req.user)
  res.set("Cache-Control","no-store")
  try {
    const [resume,job] = await Promise.all([
      prisma.resumeVersion.findFirst({
        where:{ id:resumeId, candidate:{userId:actorId} },select:{extractedText:true},
      }),
      prisma.job.findFirst({where:openReviewJob(jobId),
        select:{title:true,skills:true,description:true,experience:true}}),
    ])
    if(!resume || !job){res.status(404).json({error:"The selected CV or job is unavailable."});return}
    const text=resume.extractedText
    if(!text.trim()){res.status(422).json({error:"No readable text in this CV. Upload a text-based PDF or DOCX."});return}
    const skills=skillEvidence(text,job.skills)
    if(!consentToAI){res.json({text,skills});return}
    const {prompt,system}=resumeReviewInput(text,job)
    const settings=await getEffectiveAISettings(organizationId)
    const ai=await callAIProvider(prompt,system,settings,{organizationId,agentName:"Career Coach",numPredict:1300})
    if(!ai.text?.trim()) throw new AiUnavailableError(ai.error ?? "Empty response",ai.attempted)
    void recordAgentRun(actorId,{agent:"Career Coach",feature:"resume-review",status:"ok",startedAt,inputChars:prompt.length,outputChars:ai.text.length})
    res.json({text,skills,analysis:ai.text,provider:ai.provider})
  }catch(error){
    if(consentToAI)void recordAgentRun(actorId,{agent:"Career Coach",feature:"resume-review",status:"error",startedAt,inputChars:0,outputChars:0})
    sendAiUnavailable(res,error)
  }
})

export default router

import { Router, type Request, type Response } from "express";
import { z } from "zod";
import prisma from "../lib/prisma";
import { EMPLOYER_ROLES } from "../lib/roles";
import { handleRouteError } from "../lib/routeHelpers";
import { requireAuth } from "../middleware/auth";

const router = Router();
router.use(requireAuth);

function communityScope(req: Request, res: Response) {
  const user = req.user!;
  if (user.role === "CANDIDATE") return { audience: "CANDIDATE", organizationId: null };
  if (user.role === "SUPER_ADMIN") {
    const queryOrg =
      typeof req.query.organizationId === "string" && req.query.organizationId.trim()
        ? req.query.organizationId.trim()
        : null;
    const bodyOrg =
      typeof (req.body as { organizationId?: unknown } | undefined)?.organizationId === "string" &&
      (req.body as { organizationId: string }).organizationId.trim()
        ? (req.body as { organizationId: string }).organizationId.trim()
        : null;
    const requestedOrg = queryOrg || bodyOrg || null;
    if (requestedOrg && requestedOrg.startsWith("demo-")) {
      res.status(403).json({ error: "Invalid organization scope." });
      return null;
    }
    if (requestedOrg) {
      return { audience: "EMPLOYER", organizationId: requestedOrg };
    }
    return { audience: "CANDIDATE", organizationId: null };
  }
  if (
    EMPLOYER_ROLES.has(user.role) &&
    user.organizationId &&
    !user.organizationId.startsWith("demo-")
  ) {
    return { audience: "EMPLOYER", organizationId: user.organizationId };
  }
  res.status(403).json({ error: "Community membership is unavailable." });
  return null;
}

router.get("/", async (req, res) => {
  const scope = communityScope(req, res);
  if (!scope) return;
  try {
    const posts = await prisma.communityPost.findMany({
      where: scope, orderBy: { createdAt: "desc" }, take: 50,
      include: {
        author: { select: { id: true, fullName: true } },
        replies: { orderBy: { createdAt: "asc" }, take: 100, include: { author: { select: { id: true, fullName: true } } } },
      },
    });
    res.json({ posts, viewerId: req.user!.id });
  } catch (err) { handleRouteError(res, err, "community posts"); }
});

router.post("/", async (req, res) => {
  const scope = communityScope(req, res);
  if (!scope) return;
  const parsed = z.object({ title: z.string().trim().min(1).max(160), body: z.string().trim().min(1).max(4000) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  try {
    const post = await prisma.communityPost.create({ data: { ...scope, ...parsed.data, authorId: req.user!.id } });
    res.status(201).json({ post });
  } catch (err) { handleRouteError(res, err, "create community post"); }
});

router.post("/:id/replies", async (req, res) => {
  const scope = communityScope(req, res);
  if (!scope) return;
  const parsed = z.object({ body: z.string().trim().min(1).max(2000) }).safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.issues[0]?.message }); return; }
  try {
    const post = await prisma.communityPost.findFirst({ where: { id: String(req.params.id), ...scope }, select: { id: true } });
    if (!post) { res.status(404).json({ error: "Post not found" }); return; }
    const reply = await prisma.communityReply.create({ data: { postId: post.id, authorId: req.user!.id, body: parsed.data.body } });
    res.status(201).json({ reply });
  } catch (err) {
    if (err && typeof err === "object" && "code" in err && (err as { code?: string }).code === "P2003") {
      res.status(404).json({ error: "Post not found" });
      return;
    }
    handleRouteError(res, err, "create community reply");
  }
});

router.delete("/:id", async (req, res) => {
  const scope = communityScope(req, res);
  if (!scope) return;
  try {
    const result = await prisma.communityPost.deleteMany({ where: { id: String(req.params.id), authorId: req.user!.id, ...scope } });
    if (!result.count) { res.status(404).json({ error: "Post not found" }); return; }
    res.json({ ok: true });
  } catch (err) { handleRouteError(res, err, "remove community post"); }
});

router.delete("/replies/:id", async (req, res) => {
  const scope = communityScope(req, res);
  if (!scope) return;
  try {
    const result = await prisma.communityReply.deleteMany({
      where: { id: String(req.params.id), authorId: req.user!.id, post: scope },
    });
    if (!result.count) { res.status(404).json({ error: "Reply not found" }); return; }
    res.json({ ok: true });
  } catch (err) { handleRouteError(res, err, "remove community reply"); }
});

export default router;

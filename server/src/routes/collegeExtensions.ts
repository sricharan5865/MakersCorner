import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth";
import {
  asObj,
  createRecord,
  hashAuditDigest,
  listRecords,
  makeId,
  patchRecord,
  wrapHandler,
  getScope,
} from "../lib/ecosystemStore";

const router = Router();
router.use(requireAuth, (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

router.get(
  "/extensions",
  wrapHandler(async (_req, res, user) => {
    const { scopeWhere } = getScope(user);
    const [
      batches,
      employers,
      eligibilityRules,
      departments,
      campaigns,
      interviewSchedules,
      interviewPrep,
      assessments,
      passports,
      communications,
      offers,
      joiningDocs,
      alumniCampaigns,
      interCollege,
      campuses,
      automations,
      microsite,
    ] = await Promise.all([
      listRecords(scopeWhere, "ECOSYSTEM_COLLEGE_BATCH", 100),
      listRecords(scopeWhere, "COLLEGE_EMPLOYER_REL"),
      listRecords(scopeWhere, "COLLEGE_ELIGIBILITY_RULE"),
      listRecords(scopeWhere, "COLLEGE_DEPARTMENT"),
      listRecords(scopeWhere, "COLLEGE_CAMPUS_CAMPAIGN"),
      listRecords(scopeWhere, "COLLEGE_INTERVIEW_SCHEDULE"),
      listRecords(scopeWhere, "COLLEGE_INTERVIEW_PREP"),
      listRecords(scopeWhere, "COLLEGE_ASSESSMENT"),
      listRecords(scopeWhere, "COLLEGE_SKILL_PASSPORT"),
      listRecords(scopeWhere, "COLLEGE_STUDENT_COMM"),
      listRecords(scopeWhere, "COLLEGE_OFFER_REGISTER"),
      listRecords(scopeWhere, "COLLEGE_JOINING_DOC"),
      listRecords(scopeWhere, "COLLEGE_ALUMNI_CAMPAIGN"),
      listRecords(scopeWhere, "COLLEGE_INTER_NETWORK"),
      listRecords(scopeWhere, "COLLEGE_CAMPUS_NODE"),
      listRecords(scopeWhere, "COLLEGE_AUTOMATION_RULE"),
      listRecords(scopeWhere, "COLLEGE_MICROSITE", 1),
    ]);

    // Real skills inventory & readiness computed from enrolled batch students
    const skillCounts = new Map<string, number>();
    const readiness: Array<Record<string, unknown>> = [];
    const byDegree = new Map<string, { total: number; placed: number; avgCgpaSum: number }>();

    for (const batch of batches) {
      const program = String(batch.program || "General");
      const students = Array.isArray(batch.students) ? (batch.students as Array<Record<string, unknown>>) : [];
      const deg = byDegree.get(program) ?? { total: 0, placed: 0, avgCgpaSum: 0 };
      for (const s of students) {
        deg.total += 1;
        const cgpa = Number(s.cgpa || 0);
        deg.avgCgpaSum += cgpa;
        if (s.placementStatus === "PLACED") deg.placed += 1;

        const skills = Array.isArray(s.skills) ? (s.skills as string[]) : [];
        for (const sk of skills) {
          const k = sk.trim();
          if (k) skillCounts.set(k, (skillCounts.get(k) || 0) + 1);
        }
        const score = Math.min(
          100,
          (s.consentStatus === "GRANTED" ? 30 : 0) +
            Math.min(skills.length * 10, 40) +
            Math.round((cgpa / 10) * 30),
        );
        readiness.push({
          studentId: s.id,
          name: s.name,
          batchName: batch.name,
          branch: s.branch,
          cgpa,
          consentStatus: s.consentStatus,
          placementStatus: s.placementStatus,
          readinessScore: score,
        });
      }
      byDegree.set(program, deg);
    }

    const skillsInventory = Array.from(skillCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 30)
      .map(([skill, count]) => ({ skill, studentCount: count }));

    const outcomesByProgram = Array.from(byDegree.entries()).map(([program, st]) => ({
      program,
      totalStudents: st.total,
      placedStudents: st.placed,
      placementRatePct: st.total > 0 ? Math.round((st.placed / st.total) * 100) : 0,
      avgCgpa: st.total > 0 ? Number((st.avgCgpaSum / st.total).toFixed(2)) : 0,
    }));

    const avgReadiness = readiness.length
      ? Math.round(readiness.reduce((a, r) => a + Number(r.readinessScore || 0), 0) / readiness.length)
      : 0;

    res.json({
      employers,
      eligibilityRules,
      departments,
      campaigns,
      interviewSchedules,
      interviewPrep,
      assessments,
      passports,
      communications,
      offers,
      joiningDocs,
      alumniCampaigns,
      interCollege,
      campuses,
      automations,
      microsite: microsite[0] ?? null,
      skillsInventory,
      readiness: readiness.slice(0, 100),
      outcomesByProgram,
      predictive: {
        cohortSize: readiness.length,
        avgReadinessScore: avgReadiness,
        projectedPlacementRatePct: Math.min(98, Math.round(avgReadiness * 0.9)),
      },
      apiSummary: [
        { scope: "university:batches:read", endpoint: "GET /api/ecosystem/college/overview" },
        { scope: "university:roster:write", endpoint: "POST /api/ecosystem/college/roster/import" },
        { scope: "university:eligibility:write", endpoint: "POST /api/ecosystem/college/eligibility-check" },
        { scope: "university:outcomes:read", endpoint: "GET /api/ecosystem/college/extensions" },
      ],
    });
  }, "college extensions overview"),
);

// ─── Automated student qualification against a batch ────────────────────────
router.post(
  "/eligibility-check",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      batchId: z.string().trim().min(1).max(120),
      minCgpa: z.number().min(0).max(10).default(6.5),
      branches: z.array(z.string().trim().max(60)).optional().default([]),
      requireConsent: z.boolean().default(true),
      requiredSkills: z.array(z.string().trim().max(60)).optional().default([]),
      internationalEligible: z.boolean().default(false),
    });
    const parsed = schema.parse(req.body);
    const { scopeWhere } = getScope(user);
    const batches = await listRecords(scopeWhere, "ECOSYSTEM_COLLEGE_BATCH", 100);
    const batch = batches.find((b) => b.id === parsed.batchId);
    if (!batch) {
      res.status(404).json({ error: "Cohort batch not found" });
      return;
    }
    const students = Array.isArray(batch.students) ? (batch.students as Array<Record<string, unknown>>) : [];
    const reqSkills = parsed.requiredSkills.map((s) => s.toLowerCase());
    const allowedBranches = parsed.branches.map((b) => b.toLowerCase());

    const qualified = students.filter((s) => {
      if (Number(s.cgpa || 0) < parsed.minCgpa) return false;
      if (parsed.requireConsent && s.consentStatus !== "GRANTED") return false;
      if (allowedBranches.length && !allowedBranches.includes(String(s.branch || "").toLowerCase())) return false;
      if (reqSkills.length) {
        const sSkills = Array.isArray(s.skills) ? (s.skills as string[]).map((x) => x.toLowerCase()) : [];
        if (!reqSkills.every((rs) => sSkills.some((ss) => ss.includes(rs)))) return false;
      }
      return true;
    });

    res.json({
      batchId: parsed.batchId,
      totalStudents: students.length,
      qualifiedCount: qualified.length,
      internationalEligible: parsed.internationalEligible,
      qualifiedStudents: qualified.map((s) => ({ id: s.id, name: s.name, email: s.email, branch: s.branch, cgpa: s.cgpa })),
    });
  }, "college eligibility check"),
);

// ─── Endorse/revoke student skills passport ─────────────────────────────────
router.patch(
  "/passport/:id",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({
      status: z.enum(["ENDORSED", "REVOKED", "PENDING"]),
      notes: z.string().trim().max(500).optional().default(""),
    });
    const parsed = schema.parse(req.body);
    const id = String(req.params.id || "").trim();
    const { scopeWhere } = getScope(user);
    const updated = await patchRecord(scopeWhere, "COLLEGE_SKILL_PASSPORT", id, {
      status: parsed.status,
      notes: parsed.notes,
      reviewedBy: user.email,
      reviewedAt: new Date().toISOString(),
      verificationDigest: hashAuditDigest({ id, status: parsed.status, reviewedBy: user.email }),
    });
    if (!updated) {
      res.status(404).json({ error: "Passport entry not found" });
      return;
    }
    res.json(updated);
  }, "update skill passport"),
);

// ─── Generic validated create endpoints ─────────────────────────────────────
function mountCreate(path: string, action: string, targetType: string, prefix: string, schema: z.ZodTypeAny) {
  router.post(
    path,
    wrapHandler(async (req, res, user) => {
      const parsed = schema.parse(req.body) as Record<string, unknown>;
      const created = await createRecord(getScope(user), action, targetType, makeId(prefix), {
        ...parsed,
        createdBy: user.email,
        updatedAt: new Date().toISOString(),
      });
      res.status(201).json(created);
    }, action.toLowerCase()),
  );
}

mountCreate("/employers", "COLLEGE_EMPLOYER_ADDED", "COLLEGE_EMPLOYER_REL", "cemp", z.object({
  companyName: z.string().trim().min(2).max(160),
  ownerEmail: z.string().trim().email().or(z.literal("")).default(""),
  tier: z.enum(["APPROVED", "PREMIER", "ALUMNI_PARTNER", "PROSPECT"]).default("APPROVED"),
  lastVisitDate: z.string().trim().max(40).default(""),
  rolesOffered: z.string().trim().max(240).default(""),
}));

mountCreate("/eligibility-rules", "COLLEGE_RULE_CREATED", "COLLEGE_ELIGIBILITY_RULE", "crul", z.object({
  name: z.string().trim().min(2).max(160),
  minCgpa: z.number().min(0).max(10).default(6.5),
  maxActiveBacklogs: z.number().int().min(0).max(10).default(0),
  branches: z.string().trim().max(240).default("CSE, IT, ECE"),
  internationalAllowed: z.boolean().default(false),
}));

mountCreate("/departments", "COLLEGE_DEPARTMENT_CREATED", "COLLEGE_DEPARTMENT", "cdep", z.object({
  name: z.string().trim().min(2).max(160),
  code: z.string().trim().min(2).max(20),
  coordinatorEmail: z.string().trim().email().or(z.literal("")).default(""),
  studentTarget: z.number().int().min(1).max(5000).default(120),
}));

mountCreate("/campaigns", "COLLEGE_CAMPAIGN_CREATED", "COLLEGE_CAMPUS_CAMPAIGN", "ccmp", z.object({
  title: z.string().trim().min(2).max(160),
  batchId: z.string().trim().max(120).default(""),
  startDate: z.string().trim().min(4).max(40),
  employerCount: z.number().int().min(1).max(500).default(10),
  status: z.enum(["PLANNED", "ACTIVE", "COMPLETED"]).default("PLANNED"),
}));

mountCreate("/interview-schedules", "COLLEGE_SCHEDULE_CREATED", "COLLEGE_INTERVIEW_SCHEDULE", "csch", z.object({
  driveTitle: z.string().trim().min(2).max(160),
  room: z.string().trim().min(1).max(120),
  panelName: z.string().trim().min(1).max(120),
  slotStart: z.string().trim().min(4).max(60),
  capacity: z.number().int().min(1).max(200).default(12),
}));

mountCreate("/interview-prep", "COLLEGE_PREP_ASSIGNED", "COLLEGE_INTERVIEW_PREP", "cprp", z.object({
  batchId: z.string().trim().max(120).default(""),
  topic: z.string().trim().min(2).max(160),
  dueDate: z.string().trim().max(40).default(""),
  targetRole: z.string().trim().max(160).default("Software Engineer"),
}));

mountCreate("/assessments", "COLLEGE_ASSESSMENT_ASSIGNED", "COLLEGE_ASSESSMENT", "casmt", z.object({
  batchId: z.string().trim().max(120).default(""),
  title: z.string().trim().min(2).max(160),
  provider: z.enum(["BUILT_IN", "HACKERRANK", "CODILITY", "AMCAT", "CUSTOM"]).default("BUILT_IN"),
  durationMins: z.number().int().min(10).max(240).default(60),
}));

mountCreate("/passport", "COLLEGE_PASSPORT_ISSUED", "COLLEGE_SKILL_PASSPORT", "cpas", z.object({
  studentEmail: z.string().trim().email(),
  studentName: z.string().trim().min(2).max(160),
  skill: z.string().trim().min(2).max(120),
  credentialTitle: z.string().trim().max(160).default("Institute Endorsed Skill"),
  status: z.enum(["PENDING", "ENDORSED", "REVOKED"]).default("ENDORSED"),
}));

mountCreate("/communications", "COLLEGE_COMM_SENT", "COLLEGE_STUDENT_COMM", "ccom", z.object({
  batchId: z.string().trim().max(120).default("ALL"),
  subject: z.string().trim().min(2).max(200),
  channel: z.enum(["EMAIL", "WHATSAPP", "NOTICE_BOARD"]).default("EMAIL"),
  message: z.string().trim().min(4).max(1200),
}));

mountCreate("/offers", "COLLEGE_OFFER_RECORDED", "COLLEGE_OFFER_REGISTER", "cofr", z.object({
  studentName: z.string().trim().min(2).max(160),
  companyName: z.string().trim().min(2).max(160),
  program: z.string().trim().max(120).default("B.Tech CSE"),
  graduationYear: z.number().int().min(2020).max(2035).default(2026),
  ctcLpa: z.number().min(0).max(500).default(8),
  joined: z.boolean().default(false),
}));

mountCreate("/joining-docs", "COLLEGE_JOINING_DOC_ADDED", "COLLEGE_JOINING_DOC", "cjdc", z.object({
  studentName: z.string().trim().min(2).max(160),
  documentType: z.string().trim().min(2).max(120),
  consented: z.boolean().default(true),
  status: z.enum(["REQUESTED", "SUBMITTED", "APPROVED"]).default("REQUESTED"),
}));

mountCreate("/alumni/campaigns", "COLLEGE_ALUMNI_CAMPAIGN_CREATED", "COLLEGE_ALUMNI_CAMPAIGN", "calc", z.object({
  title: z.string().trim().min(2).max(160),
  roleTitle: z.string().trim().min(2).max(160),
  targetGraduationYear: z.string().trim().max(40).default("All Alumni"),
}));

mountCreate("/inter-college", "COLLEGE_INTER_NETWORK_ADDED", "COLLEGE_INTER_NETWORK", "cint", z.object({
  partnerCollege: z.string().trim().min(2).max(160),
  city: z.string().trim().max(120).default(""),
  sharedDriveTitle: z.string().trim().max(160).default(""),
  status: z.enum(["INVITED", "ACTIVE"]).default("ACTIVE"),
}));

mountCreate("/campuses", "COLLEGE_CAMPUS_ADDED", "COLLEGE_CAMPUS_NODE", "ccmpn", z.object({
  universityName: z.string().trim().min(2).max(160),
  campusName: z.string().trim().min(2).max(160),
  city: z.string().trim().max(120).default(""),
  leadEmail: z.string().trim().email().or(z.literal("")).default(""),
}));

mountCreate("/automations", "COLLEGE_AUTOMATION_CREATED", "COLLEGE_AUTOMATION_RULE", "caut", z.object({
  name: z.string().trim().min(2).max(160),
  triggerEvent: z.enum(["DRIVE_CREATED", "CONSENT_GRANTED", "OFFER_RECORDED", "DEADLINE_APPROACHING"]),
  actionType: z.enum(["NOTIFY_STUDENTS", "NOTIFY_COORDINATOR", "UPDATE_READINESS"]),
  enabled: z.boolean().default(true),
}));

mountCreate("/microsite", "COLLEGE_MICROSITE_SAVED", "COLLEGE_MICROSITE", "cms", z.object({
  headline: z.string().trim().min(2).max(200),
  slug: z.string().trim().min(2).max(80),
  accentColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/).default("#0369A1"),
  placementSummary: z.string().trim().max(600).default(""),
}));

// ─── Placement officer copilot ──────────────────────────────────────────────
router.post(
  "/copilot",
  wrapHandler(async (req, res, user) => {
    const schema = z.object({ goal: z.string().trim().min(4).max(800) });
    const parsed = schema.parse(req.body);
    const { scopeWhere } = getScope(user);
    const batches = await listRecords(scopeWhere, "ECOSYSTEM_COLLEGE_BATCH", 100);
    let pendingConsent = 0;
    for (const b of batches) {
      const students = Array.isArray(b.students) ? (b.students as Array<Record<string, unknown>>) : [];
      pendingConsent += students.filter((s) => s.consentStatus === "PENDING").length;
    }
    res.json({
      goal: parsed.goal,
      recommendations: [
        `Follow up on ${pendingConsent} student(s) with pending placement data consent before upcoming drives.`,
        "Assign AI interview preparation kits to cohorts with lower readiness scores.",
        "Endorse verified student skills in the Digital Skills Passport to boost employer shortlist rates.",
      ],
      context: { batchCount: batches.length, pendingConsent, sampleBatch: asObj(batches[0]).name || null },
    });
  }, "college placement copilot"),
);

export default router;

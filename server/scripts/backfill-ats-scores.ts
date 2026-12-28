/**
 * Backfill deterministic ATS scores for ResumeVersion rows whose atsScore is null or 0.
 * Safe, idempotent, zero external LLM calls. NOT auto-run unless explicitly invoked.
 *
 * Usage:
 *   npx tsx scripts/backfill-ats-scores.ts [--dry-run] [--force]
 */
import "dotenv/config";
import prisma from "../src/lib/prisma";
import { evaluateCandidateAts } from "../src/services/atsScoring";

const args = new Set(process.argv.slice(2));
const dryRun = args.has("--dry-run");
const force = args.has("--force");

async function main() {
  const candidates = await prisma.candidateProfile.findMany({
    include: {
      user: { select: { fullName: true, email: true } },
      resumes: { orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }] },
    },
  });

  let updatedResumes = 0;
  let updatedProfiles = 0;
  let unscorable = 0;
  let skipped = 0;
  let minScore = 100;
  let maxScore = 0;
  let scoreSum = 0;
  let scoreCount = 0;

  for (const c of candidates) {
    const meta =
      c.parsedMetaJson &&
      typeof c.parsedMetaJson === "object" &&
      !Array.isArray(c.parsedMetaJson)
        ? (c.parsedMetaJson as Record<string, unknown>)
        : {};
    const defResume = c.resumes[0] ?? null;

    if (
      !force &&
      meta.atsAssessment &&
      (!defResume || (defResume.atsScore !== null && defResume.atsScore > 0))
    ) {
      skipped += 1;
      continue;
    }

    const assessment = await evaluateCandidateAts(
      {
        fullName: c.user.fullName,
        email: c.user.email,
        phone: c.phone,
        headline: c.headline || defResume?.targetRole || "",
        city: c.city,
        summary: c.summary,
        skills: c.skills.length > 0 ? c.skills : defResume?.primarySkills ?? [],
        experienceJson: c.experienceJson,
        educationJson: Array.isArray(meta.education) ? meta.education : [],
        extractedText: defResume?.extractedText || c.resumeText || "",
        allowAiMatching: false,
      },
      null,
      null,
    );

    if (assessment.atsScore === null) {
      unscorable += 1;
    } else {
      minScore = Math.min(minScore, assessment.atsScore);
      maxScore = Math.max(maxScore, assessment.atsScore);
      scoreSum += assessment.atsScore;
      scoreCount += 1;
    }

    if (!dryRun) {
      await prisma.candidateProfile.update({
        where: { id: c.id },
        data: {
          parsedMetaJson: JSON.parse(
            JSON.stringify({ ...meta, atsAssessment: assessment }),
          ),
        },
      });
      updatedProfiles += 1;

      for (const r of c.resumes) {
        if (!force && r.atsScore !== null && r.atsScore > 0) continue;
        const rAssessment =
          r.id === defResume?.id
            ? assessment
            : await evaluateCandidateAts(
                {
                  fullName: c.user.fullName,
                  email: c.user.email,
                  phone: c.phone,
                  headline: c.headline || r.targetRole || "",
                  city: c.city,
                  summary: c.summary,
                  skills: r.primarySkills.length > 0 ? r.primarySkills : c.skills,
                  experienceJson: c.experienceJson,
                  educationJson: Array.isArray(meta.education) ? meta.education : [],
                  extractedText: r.extractedText || c.resumeText || "",
                  allowAiMatching: false,
                },
                null,
                null,
              );
        await prisma.resumeVersion.update({
          where: { id: r.id },
          data: { atsScore: rAssessment.atsScore },
        });
        updatedResumes += 1;
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        dryRun,
        force,
        totalCandidates: candidates.length,
        updatedProfiles,
        updatedResumes,
        unscorable,
        skipped,
        scoreStats:
          scoreCount > 0
            ? {
                min: minScore,
                max: maxScore,
                avg: Math.round(scoreSum / scoreCount),
                scoredCount: scoreCount,
              }
            : null,
      },
      null,
      2,
    ),
  );
}

main()
  .catch((err) => {
    console.error("Backfill failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

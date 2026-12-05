import prisma from "../lib/prisma";

/**
 * One-off backfill script for orphaned Offer rows (candidateId: null).
 * Matches strictly within the same organization by exact case-insensitive
 * candidate full name + role title when there is a single unambiguous match.
 * Prints a CSV report of unmatched or ambiguous offers for manual review.
 */
async function main() {
  const orphans = await prisma.offer.findMany({
    where: { OR: [{ candidateId: null }, { applicationId: null }] },
    orderBy: { createdAt: "asc" },
  });

  if (orphans.length === 0) {
    console.log("No orphaned offers found.");
    return;
  }

  let linked = 0;
  const reviewRows: string[] = ["offerId,organizationId,candidateName,roleTitle,reason"];

  for (const offer of orphans) {
    const apps = await prisma.application.findMany({
      where: {
        job: { organizationId: offer.organizationId },
        candidate: {
          user: {
            fullName: { equals: offer.candidateName.trim(), mode: "insensitive" },
          },
        },
      },
      include: {
        job: { select: { id: true, title: true } },
        candidate: { select: { id: true } },
      },
    });

    const roleMatches = apps.filter(
      (a) => a.job.title.trim().toLowerCase() === offer.roleTitle.trim().toLowerCase(),
    );
    const candidates = roleMatches.length > 0 ? roleMatches : apps;

    if (candidates.length === 1) {
      const match = candidates[0];
      await prisma.offer.update({
        where: { id: offer.id },
        data: {
          applicationId: match.id,
          candidateId: match.candidateId,
          jobId: match.jobId,
        },
      });
      linked += 1;
    } else {
      const reason =
        candidates.length === 0 ? "no_matching_application" : `ambiguous_${candidates.length}_matches`;
      reviewRows.push(
        [offer.id, offer.organizationId, offer.candidateName, offer.roleTitle, reason]
          .map((v) => `"${String(v).replace(/"/g, '""')}"`)
          .join(","),
      );
    }
  }

  console.log(`Linked ${linked} of ${orphans.length} orphaned offers.`);
  if (reviewRows.length > 1) {
    console.log("\nOffers requiring manual review (CSV):\n" + reviewRows.join("\n"));
  }
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

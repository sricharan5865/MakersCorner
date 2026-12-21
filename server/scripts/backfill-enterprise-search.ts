import path from "node:path";
import dotenv from "dotenv";

dotenv.config({ path: path.resolve(__dirname, "../.env") });

import prisma from "../src/lib/prisma";
import {
  backfillEnterpriseSearchIndexes,
  getEnterpriseSearchStatus,
} from "../src/services/enterpriseSearch";

async function main() {
  const statusOnly = process.argv.includes("--status");
  if (statusOnly) {
    const status = await getEnterpriseSearchStatus();
    console.log(JSON.stringify(status, null, 2));
    return;
  }

  console.log("[enterprise-search] Starting backfill into configured OpenSearch / Qdrant backends...");
  const result = await backfillEnterpriseSearchIndexes(100);
  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    process.exitCode = 1;
  }
}

main()
  .catch((err) => {
    console.error("[enterprise-search] Backfill failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

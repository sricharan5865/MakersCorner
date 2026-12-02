import EmbeddedPostgres from "embedded-postgres";
import fs from "node:fs";
import path from "node:path";

const databaseDir = path.resolve(process.cwd(), ".pgdata");
const alreadyInitialized = fs.existsSync(path.join(databaseDir, "PG_VERSION"));

const pg = new EmbeddedPostgres({
  databaseDir,
  user: "postgres",
  password: "postgres",
  port: 5432,
  persistent: true,
  initdbFlags: ["--encoding=UTF8", "--locale=C"],
});

async function main() {
  if (!alreadyInitialized) {
    console.log("[pg] Initializing PostgreSQL cluster in", databaseDir);
    await pg.initialise();
  }
  await pg.start();
  console.log("[pg] PostgreSQL started on localhost:5432");

  try {
    await pg.createDatabase("talent_network");
    console.log("[pg] Created database: talent_network");
  } catch (err) {
    const msg = String(err?.message || err);
    if (!msg.includes("already exists")) {
      console.warn("[pg] Note on createDatabase:", msg);
    }
  }

  const shutdown = async () => {
    console.log("[pg] Stopping PostgreSQL...");
    await pg.stop();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[pg] Failed to start:", err);
  process.exit(1);
});

// ─────────────────────────────────────────────────────────────────────────────
// Database setup: tables, schema updates, one-time migrations, RLS lock-down, roles seed.
//
//   npm run db-setup
//
// The normal server (server.js) does this at every start. On Vercel it would run on every
// cold start instead, so Vercel runs it ONCE per deploy, at build time ("vercel-build" in
// package.json), against DATABASE_URL from the project's settings.
//
// Preview deployments (any branch but the production one) skip it, so an unmerged branch
// never changes the production database. Set DB_SETUP_ON_PREVIEW=true to run it there too
// (e.g. when previews use their own database).
//
// Every step is safe to repeat (DB_SYNC=create never changes an existing table).
// ─────────────────────────────────────────────────────────────────────────────

import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = `.env.${process.env.NODE_ENV || "development"}`;
dotenv.config({ path: path.join(root, envFile), quiet: true });

if (process.env.VERCEL_ENV === "preview" && process.env.DB_SETUP_ON_PREVIEW !== "true") {
  console.log("[db-setup] skipped on a preview deployment (DB_SETUP_ON_PREVIEW is not true)");
  process.exit(0);
}

const { startDatabase } = await import("../dbInit.js");
const { default: sequelize } = await import("../src/config/DBContext.js");

try {
  await startDatabase();
  console.log("[db-setup] database is ready");
  await sequelize.close();
} catch (err) {
  console.error("[db-setup] failed:", err.message);
  await sequelize.close().catch(() => {});
  process.exit(1); // fail the deploy: the new code must not go live on an unprepared database
}

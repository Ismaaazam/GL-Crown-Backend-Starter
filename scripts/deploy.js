// ─────────────────────────────────────────────────────────────────────────────
// Deploy to Vercel production:   npm run deploy
//
// Every deployment goes out from the `development` branch, in this order:
//   1. checks   on `development`, nothing uncommitted, .env.dev present, project linked
//   2. push     git push origin development (GitHub always has what is live)
//   3. env      settings in .env.dev → Vercel production. Only CHANGED keys are sent
//               (a fingerprint of each sent value is kept in .vercel/env-sync.json);
//               a key deleted from .env.dev is deleted on Vercel too
//   4. deploy   vercel deploy --prod (Vercel builds it, runs the DB setup, and goes live)
//
// Vercel's own deploy-on-push is off (vercel.json "git.deploymentEnabled": false), so this
// script is the ONE way to deploy, and settings are always updated before the build starts.
//
// Options:
//   --env-only   only step 3 (update settings; they apply from the next deploy)
//   --dry-run    show what would happen, change nothing
//
// One-time setup:  npx vercel login   then   npx vercel link   (creates .vercel/project.json)
// ─────────────────────────────────────────────────────────────────────────────
import { execFileSync, spawnSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const BRANCH = "development";
const ENV_FILE = path.join(ROOT, ".env.dev");
const SYNC_FILE = path.join(ROOT, ".vercel", "env-sync.json");
const TARGET = "production";

const args = new Set(process.argv.slice(2));
const ENV_ONLY = args.has("--env-only");
const DRY_RUN = args.has("--dry-run");

const step = (text) => console.log(`\n▶ ${text}`);
const fail = (text) => {
  console.error(`\n✖ ${text}`);
  process.exit(1);
};

const git = (...a) => execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim();

// Runs the Vercel CLI (npx: no global install needed). `input` goes to its stdin.
const vercel = (a, { input, quiet = false } = {}) => {
  const run = spawnSync("npx", ["--yes", "vercel@latest", ...a], {
    cwd: ROOT,
    input,
    encoding: "utf8",
    shell: process.platform === "win32", // npx is npx.cmd on Windows
    stdio: [input === undefined ? "inherit" : "pipe", quiet ? "pipe" : "inherit", quiet ? "pipe" : "inherit"],
  });
  return { ok: run.status === 0, output: `${run.stdout || ""}${run.stderr || ""}` };
};

const fingerprint = (value) => crypto.createHash("sha256").update(value).digest("hex");

// ── 1. Checks ───────────────────────────────────────────────────────────────
step("Checking");
const branch = git("rev-parse", "--abbrev-ref", "HEAD");
if (branch !== BRANCH) fail(`You are on "${branch}". Deployments go out from "${BRANCH}":  git switch ${BRANCH}`);
if (!ENV_ONLY && git("status", "--porcelain")) fail("You have uncommitted changes. Commit them first, so what goes live is also on GitHub.");
if (!fs.existsSync(ENV_FILE)) fail(".env.dev is missing. Copy .env.example to .env.dev and fill in the production values.");
if (!fs.existsSync(path.join(ROOT, ".vercel", "project.json"))) fail("This folder isn't linked to a Vercel project yet. Run:  npx vercel login   then   npx vercel link");
console.log(`  branch ${BRANCH}, working tree clean, .env.dev found, Vercel project linked`);

// ── 2. Push ─────────────────────────────────────────────────────────────────
if (!ENV_ONLY) {
  step(`Pushing ${BRANCH} to GitHub`);
  if (DRY_RUN) console.log(`  (dry run) git push origin ${BRANCH}`);
  else {
    try {
      execFileSync("git", ["push", "-u", "origin", BRANCH], { cwd: ROOT, stdio: "inherit" });
    } catch {
      fail("git push failed (see above). Pull first if GitHub has newer commits:  git pull origin development");
    }
  }
}

// ── 3. Settings ─────────────────────────────────────────────────────────────
step("Updating settings on Vercel from .env.dev");
const wanted = dotenv.parse(fs.readFileSync(ENV_FILE));
const synced = fs.existsSync(SYNC_FILE) ? JSON.parse(fs.readFileSync(SYNC_FILE, "utf8")) : {};

const changed = Object.keys(wanted).filter((key) => synced[key] !== fingerprint(wanted[key]));
const removed = Object.keys(synced).filter((key) => !(key in wanted));
if (!changed.length && !removed.length) console.log("  no changes");

for (const key of changed) {
  console.log(`  ${key in synced ? "update" : "add"}  ${key}`);
  if (DRY_RUN) continue;
  vercel(["env", "rm", key, TARGET, "--yes"], { quiet: true }); // fine if it isn't there yet
  if (wanted[key] === "") {
    synced[key] = fingerprint(""); // Vercel can't store an empty value: leaving it unset means the same
    continue;
  }
  const added = vercel(["env", "add", key, TARGET], { input: wanted[key], quiet: true });
  if (!added.ok) fail(`Couldn't set ${key} on Vercel:\n${added.output}`);
  synced[key] = fingerprint(wanted[key]);
  fs.writeFileSync(SYNC_FILE, JSON.stringify(synced, null, 2)); // saved after each key: a failure halfway resumes here
}
for (const key of removed) {
  console.log(`  remove  ${key}`);
  if (DRY_RUN) continue;
  vercel(["env", "rm", key, TARGET, "--yes"], { quiet: true });
  delete synced[key];
  fs.writeFileSync(SYNC_FILE, JSON.stringify(synced, null, 2));
}

if (ENV_ONLY) {
  console.log("\n✔ Settings updated. They apply from the next deploy:  npm run deploy");
  process.exit(0);
}

// ── 4. Deploy ───────────────────────────────────────────────────────────────
step("Deploying to Vercel production");
if (DRY_RUN) {
  console.log("  (dry run) vercel deploy --prod");
  process.exit(0);
}
const deployed = vercel(["deploy", "--prod", "--yes"]);
if (!deployed.ok) fail("The deploy failed (see above). Open the deployment's build logs on vercel.com for details.");
console.log(`\n✔ Live. Deployed commit ${git("rev-parse", "--short", "HEAD")} from ${BRANCH}.`);

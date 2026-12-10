// ─────────────────────────────────────────────────────────────────────────────
// Deploy to Vercel production, end to end, in ONE command:   npm run deploy
//
//   1. Vercel login      signs you in if you aren't (opens the browser once)
//   2. Vercel project    links this folder to the project named in .env (creates it if new)
//   3. Code              ALWAYS the `development` branch as it is on GitHub. Local commits
//                        on development are pushed first. The deploy is built from a clean
//                        temporary copy of that commit, so other branches and uncommitted
//                        edits never go live.
//   4. Settings          .env (shared) + .env.dev (production) → Vercel production settings.
//                        Only changed keys are sent; a key deleted from the files is deleted
//                        on Vercel. Done BEFORE the build, so the build always has them.
//   5. Deploy            vercel deploy --prod (Vercel installs, runs the DB setup, goes live)
//   6. Check             calls /health on the live address until it answers
//
// Files:
//   .env      DEPLOY_* = how to deploy (branch, project, team); used by this script only.
//             Any other key = a setting shared by every deployment (.env.dev wins over it).
//   .env.dev  the production settings (database, secrets, SMTP, URLs...)
//   Both are gitignored (.env*) and never uploaded (.vercelignore).
//
// Option:  --dry-run   show every step, change nothing
// ─────────────────────────────────────────────────────────────────────────────
import { execFileSync, spawnSync } from "child_process";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DRY_RUN = process.argv.includes("--dry-run");

const step = (n, text) => console.log(`\n▶ ${n}. ${text}`);
const info = (text) => console.log(`  ${text}`);
const warn = (text) => console.log(`  ⚠ ${text}`);
const fail = (text) => {
  console.error(`\n✖ ${text}`);
  process.exit(1);
};

// ── Config: .env (DEPLOY_* + shared settings) and .env.dev (production settings) ──
const readEnvFile = (name, required) => {
  const file = path.join(ROOT, name);
  if (!fs.existsSync(file)) {
    if (required) fail(`${name} is missing. Copy .env.example to ${name} and fill in the production values.`);
    return {};
  }
  return dotenv.parse(fs.readFileSync(file));
};
const baseFile = readEnvFile(".env", false);
const prodFile = readEnvFile(".env.dev", true);

const isDeployKey = (key) => key.startsWith("DEPLOY_");
const deployConfig = { ...baseFile, ...prodFile };
const BRANCH = deployConfig.DEPLOY_BRANCH || "development";
const PROJECT = deployConfig.DEPLOY_PROJECT || "gl-crown-api";
const SCOPE = deployConfig.DEPLOY_SCOPE || ""; // Vercel team slug; empty = your own account
const HEALTH_PATH = deployConfig.DEPLOY_HEALTH_PATH || "/health";

const settings = Object.fromEntries(Object.entries({ ...baseFile, ...prodFile }).filter(([key]) => !isDeployKey(key)));

// Keys whose values are secrets: stored on Vercel as "Sensitive" (can't be read back)
const SENSITIVE = /SECRET|PASS|KEY|TOKEN|DATABASE_URL|SERVICE_ACCOUNT/;

// ── Helpers ─────────────────────────────────────────────────────────────────
// git's own error text is hidden: the script reports problems in plain words instead
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

// The Vercel CLI from node_modules, run with node directly: no shell, so values with
// & < > % " in them reach Vercel exactly as written (Windows included)
const CLI = path.join(ROOT, "node_modules", "vercel", "dist", "vc.js");
const vercel = (args, { cwd = ROOT, capture = false, interactive = false } = {}) => {
  const scope = SCOPE ? ["--scope", SCOPE] : [];
  const run = spawnSync(process.execPath, [CLI, ...args, ...scope], {
    cwd,
    encoding: "utf8",
    stdio: interactive ? "inherit" : ["ignore", "pipe", capture ? "inherit" : "pipe"],
  });
  return { ok: run.status === 0, out: (run.stdout || "").trim(), err: (run.stderr || "").trim() };
};

const fingerprint = (value) => crypto.createHash("sha256").update(value).digest("hex");
const readJson = (file, fallback) => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : fallback);
const sleep = (msec) => new Promise((resolve) => setTimeout(resolve, msec));

if (!fs.existsSync(CLI)) fail("The Vercel CLI isn't installed in this project. Run:  npm install");
console.log(`Deploying branch "${BRANCH}" to Vercel project "${PROJECT}"${DRY_RUN ? "  (DRY RUN: nothing changes)" : ""}`);

// ── 1. Login ────────────────────────────────────────────────────────────────
step(1, "Vercel login");
let who = vercel(["whoami"]);
if (!who.ok) {
  if (DRY_RUN) fail("Not signed in to Vercel. Run without --dry-run to sign in.");
  info("Not signed in: opening the Vercel sign-in...");
  if (!vercel(["login"], { interactive: true }).ok) fail("Vercel sign-in failed.");
  who = vercel(["whoami"]);
  if (!who.ok) fail("Still not signed in to Vercel.");
}
info(`signed in as ${who.out.split("\n").pop()}`);

// ── 2. Project link ─────────────────────────────────────────────────────────
step(2, "Vercel project");
const LINK_FILE = path.join(ROOT, ".vercel", "project.json");
let link = readJson(LINK_FILE, null);
if (link?.projectName !== PROJECT) {
  info(link ? `linked to "${link.projectName}", switching to "${PROJECT}"` : `linking to "${PROJECT}" (created if new)`);
  if (DRY_RUN) info("(dry run) vercel link");
  else {
    const linked = vercel(["link", "--yes", "--project", PROJECT]);
    if (!linked.ok) fail(`Couldn't link the project:\n${linked.err || linked.out}`);
    link = readJson(LINK_FILE, null);
    if (!link) fail("vercel link didn't create .vercel/project.json");
  }
}
info(`project ${PROJECT}${link?.projectId ? ` (${link.projectId})` : ""}`);

// ── 3. Code: the development branch, as on GitHub ──────────────────────────
step(3, `Code from "${BRANCH}"`);
try {
  git("fetch", "origin", BRANCH);
} catch {
  fail(`Couldn't fetch "${BRANCH}" from GitHub. Check your internet connection and that the branch exists.`);
}
const hasLocal = Boolean(git("branch", "--list", BRANCH));
let ahead = 0;
let behind = 0;
if (hasLocal) {
  [ahead, behind] = git("rev-list", "--left-right", "--count", `${BRANCH}...origin/${BRANCH}`).split(/\s+/).map(Number);
  if (ahead && behind) fail(`Your local "${BRANCH}" and GitHub's have both changed. Run:  git switch ${BRANCH}  then  git pull origin ${BRANCH}`);
  if (ahead) {
    info(`pushing ${ahead} local commit(s) on ${BRANCH} to GitHub`);
    if (!DRY_RUN) {
      try {
        execFileSync("git", ["push", "origin", `${BRANCH}:${BRANCH}`], { cwd: ROOT, stdio: "inherit" });
      } catch {
        fail("git push failed (see above).");
      }
    }
  }
  if (behind) info(`your local "${BRANCH}" is ${behind} commit(s) behind GitHub; GitHub's version is deployed`);
}
const current = git("rev-parse", "--abbrev-ref", "HEAD");
if (current === BRANCH && git("status", "--porcelain")) {
  fail(`You have uncommitted changes on "${BRANCH}". Commit them first (only committed code is deployed).`);
}
if (current !== BRANCH) info(`(you are on "${current}"; that doesn't matter, "${BRANCH}" is what gets deployed)`);
// Local commits were just pushed, so the local branch IS GitHub's now (in a dry run: would be)
const ref = ahead ? BRANCH : `origin/${BRANCH}`;
const commit = git("rev-parse", ref);
info(`commit ${commit.slice(0, 7)}: ${git("log", "-1", "--format=%s", commit)}`);

// ── 4. Settings: .env + .env.dev → Vercel production ────────────────────────
step(4, "Settings (.env + .env.dev → Vercel production)");
const SYNC_FILE = path.join(ROOT, ".vercel", "env-sync.json");
const syncState = readJson(SYNC_FILE, {});
const synced = syncState.projectId === link?.projectId ? syncState.keys || {} : {}; // other project: send all
const saveSync = () => {
  fs.mkdirSync(path.dirname(SYNC_FILE), { recursive: true });
  fs.writeFileSync(SYNC_FILE, JSON.stringify({ projectId: link.projectId, keys: synced }, null, 2));
};

for (const [key, value] of Object.entries(settings)) {
  if (/localhost|127\.0\.0\.1/.test(value)) warn(`${key} still points to localhost`);
}

const changed = Object.keys(settings).filter((key) => synced[key] !== fingerprint(settings[key]));
const removed = Object.keys(synced).filter((key) => !(key in settings));
if (!changed.length && !removed.length) info("no changes");

for (const key of changed) {
  const value = settings[key];
  info(`${value === "" ? "unset " : key in synced ? "update" : "add   "}  ${key}`);
  if (DRY_RUN) continue;
  if (value === "") {
    vercel(["env", "rm", key, "production", "--yes"]); // empty = not set (fine if it wasn't)
  } else {
    const kind = SENSITIVE.test(key) ? "--sensitive" : "--no-sensitive";
    const added = vercel(["env", "add", key, "production", "--value", value, "--force", "--yes", kind]);
    if (!added.ok) fail(`Couldn't set ${key} on Vercel:\n${added.err || added.out}`);
  }
  synced[key] = fingerprint(value);
  saveSync(); // after every key: if something fails halfway, the next run resumes here
}
for (const key of removed) {
  info(`remove  ${key}`);
  if (DRY_RUN) continue;
  vercel(["env", "rm", key, "production", "--yes"]);
  delete synced[key];
  saveSync();
}

// ── 5. Deploy, from a clean copy of the commit ──────────────────────────────
step(5, "Deploy to production");
if (DRY_RUN) {
  info(`(dry run) build ${commit.slice(0, 7)} from a clean copy and run: vercel deploy --prod`);
  console.log("\n✔ Dry run finished. Run  npm run deploy  to do it for real.");
  process.exit(0);
}
// Deletes the temporary copy. On Windows the folder can stay locked for a few seconds after
// the Vercel CLI exits, so retry; a leftover folder is reported, never fatal.
const removeWorkdir = (dir) => {
  try {
    git("worktree", "remove", "--force", dir);
  } catch {
    // git unregisters the copy even when it can't delete the folder: delete it ourselves
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 1000 });
  } catch (err) {
    warn(`couldn't delete the temporary copy ${dir} (${err.code}); it's safe to delete by hand`);
  }
  try {
    git("worktree", "prune");
  } catch {
    // nothing to prune
  }
};

const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "gl-crown-deploy-"));
let deployed = { ok: false, out: "" };
try {
  git("worktree", "add", "--detach", workdir, commit);
  fs.mkdirSync(path.join(workdir, ".vercel"), { recursive: true });
  fs.copyFileSync(LINK_FILE, path.join(workdir, ".vercel", "project.json"));
  info("Vercel is building (about 1-3 minutes)...");
  deployed = vercel(["deploy", "--prod", "--yes"], { cwd: workdir, capture: true });
} finally {
  removeWorkdir(workdir); // before any exit, so a failed build leaves nothing behind either
}
if (!deployed.ok) fail("The deploy failed (see above). The build logs are on vercel.com → your project → Deployments.");
// This build's own address: the first https URL in the CLI's output that isn't the production alias
const deployUrl = (deployed.out.match(/https:\/\/[^\s"',]+/g) || []).find((url) => !url.includes(`//${PROJECT}.vercel.app`)) || "";

// ── 6. Check it's live ──────────────────────────────────────────────────────
step(6, "Checking the live site");
const productionUrl = `https://${PROJECT}.vercel.app`;
let healthy = false;
for (let attempt = 1; attempt <= 12 && !healthy; attempt += 1) {
  try {
    const res = await fetch(`${productionUrl}${HEALTH_PATH}`, { signal: AbortSignal.timeout(20000) });
    const body = await res.text();
    if (res.ok) {
      healthy = true;
      info(`${productionUrl}${HEALTH_PATH} → ${res.status} ${body.slice(0, 120)}`);
    } else if (attempt === 12) warn(`${HEALTH_PATH} answered ${res.status}: ${body.slice(0, 200)}`);
  } catch (err) {
    if (attempt === 12) warn(`${HEALTH_PATH} didn't answer: ${err.message}`);
  }
  if (!healthy) await sleep(5000);
}

console.log(`
${healthy ? "✔ Live" : "⚠ Deployed, but the health check didn't pass (see the function logs on vercel.com)"}
  API          ${productionUrl}${settings.BASEPATH || "/api/v1"}
  Health       ${productionUrl}${HEALTH_PATH}
  This build   ${deployUrl || "(see vercel.com)"}
  Code         ${BRANCH} @ ${commit.slice(0, 7)}`);
if (!healthy) process.exit(1);

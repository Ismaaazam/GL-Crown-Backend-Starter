// ─────────────────────────────────────────────────────────────────────────────
// Deploy THIS project to Vercel production, end to end, in ONE command:   npm run deploy
// The same file is in both repos (GL-Crown-Admin and GL-Crown-Backend-Starter): keep them identical.
// To deploy backend + admin console together, run  npm run deploy:all  in GL-Crown-Admin.
//
//   1. Vercel login      signs you in if you aren't (opens the browser once)
//   2. Vercel project    links this folder to DEPLOY_PROJECT (creates it if new)
//   3. Code              ALWAYS the `dev` branch as it is on GitHub. If `dev` doesn't exist
//                        yet it is created (from development, else main) and pushed. Local
//                        commits on dev are pushed first. The build uses a clean temporary
//                        copy of that commit: other branches and uncommitted edits never go live.
//   4. Settings          .env.dev → Vercel production, as an exact mirror: changed keys are
//                        sent, keys missing on Vercel are added, keys on Vercel that aren't in
//                        .env.dev are removed (Vercel's own VERCEL_*/TURBO_*/NX_* are left alone).
//                        Done BEFORE the build, so the build always has them.
//   5. Deploy            vercel deploy --prod
//   6. Check             calls DEPLOY_HEALTH_PATH on the live address until it answers
//
// .env.dev is the ONLY file read. It is gitignored and never uploaded (.vercelignore).
//   DEPLOY_* keys  how to deploy; read by this script only, never sent to Vercel
//                  DEPLOY_PROJECT (required), DEPLOY_BRANCH (default dev), DEPLOY_SCOPE
//                  (Vercel team slug; empty = your own account), DEPLOY_HEALTH_PATH (default /)
//   every other key  a production setting; an empty value means "not set"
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

// ── Config: .env.dev only ───────────────────────────────────────────────────
const ENV_FILE = path.join(ROOT, ".env.dev");
if (!fs.existsSync(ENV_FILE)) fail(".env.dev is missing. Copy .env.example to .env.dev and fill in the production values.");
const envDev = dotenv.parse(fs.readFileSync(ENV_FILE));

const isDeployKey = (key) => key.startsWith("DEPLOY_");
const PROJECT = envDev.DEPLOY_PROJECT;
if (!PROJECT) fail("DEPLOY_PROJECT isn't set in .env.dev (the Vercel project name).");
const BRANCH = envDev.DEPLOY_BRANCH || "dev";
const SCOPE = envDev.DEPLOY_SCOPE || "";
const HEALTH_PATH = envDev.DEPLOY_HEALTH_PATH || "/";

// Empty value = not set: it is removed from Vercel like a deleted key
const settings = Object.fromEntries(Object.entries(envDev).filter(([key, value]) => !isDeployKey(key) && value !== ""));

// Keys whose values are secrets: stored on Vercel as "Sensitive" (can't be read back)
const SENSITIVE = /SECRET|PASS|KEY|TOKEN|DATABASE_URL|SERVICE_ACCOUNT/;
// Variables Vercel sets by itself: never compared, never removed
const VERCEL_OWN = /^(VERCEL|TURBO_|NX_)/;

// ── Helpers ─────────────────────────────────────────────────────────────────
// git's own error text is hidden: the script reports problems in plain words instead
const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const gitOk = (...args) => {
  try {
    git(...args);
    return true;
  } catch {
    return false;
  }
};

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

// ── 3. Code: the dev branch, as on GitHub (created if missing) ──────────────
step(3, `Code from "${BRANCH}"`);
if (!gitOk("fetch", "origin")) fail("Couldn't reach GitHub (git fetch origin failed). Check your internet connection.");
const onGitHub = gitOk("rev-parse", "--verify", "--quiet", `refs/remotes/origin/${BRANCH}`);
let hasLocal = Boolean(git("branch", "--list", BRANCH));

if (!onGitHub) {
  // Create it: from the local branch if there is one, else from development, else main
  const base = hasLocal
    ? BRANCH
    : ["origin/development", "origin/main"].find((ref) => gitOk("rev-parse", "--verify", "--quiet", ref));
  if (!base) fail(`"${BRANCH}" doesn't exist on GitHub and there is no development or main branch to create it from.`);
  info(`"${BRANCH}" isn't on GitHub yet: creating it from ${base} and pushing it`);
  if (!DRY_RUN) {
    if (!hasLocal) git("branch", BRANCH, base);
    try {
      execFileSync("git", ["push", "-u", "origin", `${BRANCH}:${BRANCH}`], { cwd: ROOT, stdio: "inherit" });
    } catch {
      fail("git push failed (see above).");
    }
    hasLocal = true;
  }
}

let ahead = 0;
let behind = 0;
if (hasLocal && (onGitHub || !DRY_RUN)) {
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
// What gets built: GitHub's dev (local commits were just pushed, so local = GitHub;
// in a dry run, the commit that would be)
const ref = !onGitHub && DRY_RUN ? (hasLocal ? BRANCH : "origin/development") : ahead ? BRANCH : `origin/${BRANCH}`;
const commit = gitOk("rev-parse", "--verify", "--quiet", ref) ? git("rev-parse", ref) : git("rev-parse", "origin/main");
info(`commit ${commit.slice(0, 7)}: ${git("log", "-1", "--format=%s", commit)}`);

// ── 4. Settings: .env.dev → Vercel production (exact mirror) ────────────────
step(4, "Settings (.env.dev → Vercel production)");
for (const [key, value] of Object.entries(settings)) {
  if (/localhost|127\.0\.0\.1/.test(value)) warn(`${key} still points to localhost`);
}

// What Vercel has now. Readable values come back as they are; Sensitive ones come back as
// "[SENSITIVE]" (or empty), so for those we compare against what this script last sent
// (.vercel/env-sync.json).
let onVercel = {};
if (link?.projectId) {
  const pulled = path.join(os.tmpdir(), `gl-crown-env-${process.pid}.env`);
  const pull = vercel(["env", "pull", pulled, "--environment", "production", "--yes"]);
  if (!pull.ok) fail(`Couldn't read the settings on Vercel:\n${pull.err || pull.out}`);
  onVercel = Object.fromEntries(Object.entries(dotenv.parse(fs.readFileSync(pulled))).filter(([key]) => !VERCEL_OWN.test(key)));
  fs.rmSync(pulled, { force: true });
}

const SYNC_FILE = path.join(ROOT, ".vercel", "env-sync.json");
const syncState = readJson(SYNC_FILE, {});
const sent = syncState.projectId === link?.projectId ? syncState.keys || {} : {};
const saveSync = () => {
  if (DRY_RUN) return;
  fs.mkdirSync(path.dirname(SYNC_FILE), { recursive: true });
  fs.writeFileSync(SYNC_FILE, JSON.stringify({ projectId: link.projectId, keys: sent }, null, 2));
};

const isCurrent = (key) => {
  if (!(key in onVercel)) return false; // missing on Vercel
  const hidden = onVercel[key] === "" || onVercel[key] === "[SENSITIVE]";
  if (!hidden) return onVercel[key] === settings[key]; // readable: compare directly
  return sent[key] === fingerprint(settings[key]); // Sensitive: compare with what we sent
};
const toSend = Object.keys(settings).filter((key) => !isCurrent(key));
const toRemove = Object.keys(onVercel).filter((key) => !(key in settings));
if (!toSend.length && !toRemove.length) info(`in sync (${Object.keys(settings).length} settings)`);

for (const key of toSend) {
  info(`${key in onVercel ? "update" : "add   "}  ${key}`);
  if (DRY_RUN) continue;
  const kind = SENSITIVE.test(key) ? "--sensitive" : "--no-sensitive";
  const added = vercel(["env", "add", key, "production", "--value", settings[key], "--force", "--yes", kind]);
  if (!added.ok) fail(`Couldn't set ${key} on Vercel:\n${added.err || added.out}`);
  sent[key] = fingerprint(settings[key]);
  saveSync(); // after every key: if something fails halfway, the next run resumes here
}
for (const key of toRemove) {
  info(`remove  ${key}`);
  if (DRY_RUN) continue;
  const removed = vercel(["env", "rm", key, "production", "--yes"]);
  if (!removed.ok) fail(`Couldn't remove ${key} from Vercel:\n${removed.err || removed.out}`);
  delete sent[key];
  saveSync();
}
for (const key of Object.keys(sent)) if (!(key in settings)) delete sent[key];
saveSync();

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
  gitOk("worktree", "remove", "--force", dir); // git unregisters it even if it can't delete it
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 1000 });
  } catch (err) {
    warn(`couldn't delete the temporary copy ${dir} (${err.code}); it's safe to delete by hand`);
  }
  gitOk("worktree", "prune");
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
      info(`${productionUrl}${HEALTH_PATH} → ${res.status} ${body.slice(0, 120).replace(/\s+/g, " ")}`);
    } else if (attempt === 12) warn(`${HEALTH_PATH} answered ${res.status}: ${body.slice(0, 200)}`);
  } catch (err) {
    if (attempt === 12) warn(`${HEALTH_PATH} didn't answer: ${err.message}`);
  }
  if (!healthy) await sleep(5000);
}

console.log(`
${healthy ? "✔ Live" : "⚠ Deployed, but the live check didn't pass (see the deployment on vercel.com)"}
  Site         ${productionUrl}
  Checked      ${productionUrl}${HEALTH_PATH}
  This build   ${deployUrl || "(see vercel.com)"}
  Code         ${BRANCH} @ ${commit.slice(0, 7)}`);
if (!healthy) process.exit(1);

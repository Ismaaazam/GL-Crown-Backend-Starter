// ─────────────────────────────────────────────────────────────────────────────
// Vercel entry point: every request is sent here (vercel.json rewrites) and handed to
// the same Fastify app server.js runs.
//
// Differences from server.js:
//   - no listen(): Vercel owns the HTTP server, the app only handles requests
//   - the database setup runs at build time (scripts/setupDatabase.js), not on start-up
//   - no timers between requests: the order sweep runs after requests (at most once a
//     minute per instance) and all jobs run from Vercel Cron via GET /jobs/run
// ─────────────────────────────────────────────────────────────────────────────
import { waitUntil } from "@vercel/functions";
import { buildServer } from "../app.js";
import { assertAuthConfig } from "../src/utils/secuirty/Oauth.js";
import { sweepOrdersSoon } from "../src/jobs/jobs.js";

// One app per warm instance, built on the first request
let appReady = null;
const getApp = () => {
  appReady ??= (async () => {
    assertAuthConfig(); // missing/weak secrets: every request fails loudly (see the logs)
    const app = await buildServer();
    await app.ready();
    return app;
  })().catch((err) => {
    appReady = null; // try again on the next request instead of staying broken
    throw err;
  });
  return appReady;
};

export default async function handler(req, res) {
  let app;
  try {
    app = await getApp();
  } catch (err) {
    console.error("[vercel] app failed to start:", err);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ result: { type: "FAILURE", success: false, code: 500, msg: "Server failed to start", data: {} } }));
    return;
  }

  // After the reply: confirm paid orders whose window ended, while the site is in use.
  // waitUntil is called now (inside the request) and keeps the function alive until done.
  waitUntil(new Promise((resolve) => res.once("close", resolve)).then(() => sweepOrdersSoon()));

  app.server.emit("request", req, res);
}

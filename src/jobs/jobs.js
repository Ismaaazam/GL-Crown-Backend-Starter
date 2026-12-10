// ─────────────────────────────────────────────────────────────────────────────
// Scheduled jobs, on demand
// ─────────────────────────────────────────────────────────────────────────────
// A normal server (server.js) runs these on timers. On Vercel nothing runs between
// requests, so the same work is started from outside instead:
//
//   GET /jobs/run   with header  Authorization: Bearer <CRON_SECRET>
//     - Vercel Cron calls it (vercel.json; the free plan allows once a day) and sends the
//       header by itself when CRON_SECRET is set in the project's settings
//     - any outside scheduler can call it more often (e.g. cron-job.org every 5 minutes)
//
//   sweepOrdersSoon()   api/index.js calls it after requests: at most once a minute per
//                       instance, so paid orders get confirmed while the site is in use
//
// The jobs:
//   orders         paid orders whose window ended → units sold; units locked to unpaid
//                  orders → back to stock (every minute on a normal server)
//   reset links    admin + customer reset links expired over a day ago (hourly)
//   notifications  idle push tokens off, dead tokens + old notifications deleted (6-hourly)
// ─────────────────────────────────────────────────────────────────────────────
import crypto from "crypto";
import { cleanupResetLinks } from "../modules/admin/auth/authHelpers.js";
import { cleanupCustomerResetLinks } from "../modules/appRoutes/appAuth/customerAuthHelpers.js";
import { runOrderSweep } from "../modules/appRoutes/orders/orderLifecycle.js";
import { cleanupNotifications } from "../modules/notifications/notificationService.js";
import { ms } from "../utils/time.js";

const JOBS = {
  orders: runOrderSweep,
  adminResetLinks: cleanupResetLinks,
  customerResetLinks: cleanupCustomerResetLinks,
  notifications: cleanupNotifications,
};

// Runs every job; one failing doesn't stop the others. { orders: {...}, notifications: {...}, ... }
export const runJobs = async () => {
  const results = {};
  for (const [name, job] of Object.entries(JOBS)) {
    try {
      results[name] = { ok: true, result: await job() };
    } catch (err) {
      console.error(`[jobs] ${name} failed:`, err.message);
      results[name] = { ok: false, error: err.message };
    }
  }
  return results;
};

// Is this request allowed to run the jobs? Only with the exact CRON_SECRET bearer token.
export const jobsRequestAllowed = (authorization = "") => {
  const secret = process.env.CRON_SECRET || "";
  if (secret.length < 16) return { ok: false, status: 503, message: "Jobs are turned off: CRON_SECRET is not set" };
  const expected = Buffer.from(`Bearer ${secret}`);
  const given = Buffer.from(String(authorization));
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
    return { ok: false, status: 401, message: "Not allowed" };
  }
  return { ok: true };
};

// Order sweep after a request, at most once a minute per instance. Returns the
// promise (for Vercel's waitUntil) or null when it isn't due yet.
let lastSweep = 0;
export const sweepOrdersSoon = () => {
  if (Date.now() - lastSweep < ms(1, "minutes")) return null;
  lastSweep = Date.now();
  return runOrderSweep()
    .then(({ confirmed, released }) => {
      if (confirmed || released) console.log(`[orders] sweep: ${confirmed} order(s) confirmed, ${released} unit(s) back in stock`);
    })
    .catch((err) => console.error("[orders] sweep failed:", err.message));
};

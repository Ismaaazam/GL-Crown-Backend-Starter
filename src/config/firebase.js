// ─────────────────────────────────────────────────────────────────────────────
// Firebase (push notifications only)
// ─────────────────────────────────────────────────────────────────────────────
// Server side: the Admin SDK sends pushes with the service-account key.
//   FIREBASE_SERVICE_ACCOUNT_PATH  the key file (default firebase-service-account.json in this
//                                  project's root; .gitignore keeps it out of git)
//   FIREBASE_SERVICE_ACCOUNT_JSON  instead of the file: its contents (or base64 of them).
//                                  For hosts with no secret files, such as Vercel.
//
// Browser side: the admin console and the portal ask GET /static/push-config for the web
// app's config and the VAPID key, so the values live in ONE place (this backend's .env):
//   FIREBASE_WEB_API_KEY, FIREBASE_WEB_AUTH_DOMAIN, FIREBASE_WEB_PROJECT_ID,
//   FIREBASE_WEB_MESSAGING_SENDER_ID, FIREBASE_WEB_APP_ID, FIREBASE_VAPID_KEY
//
// Missing key or config → push is off and the server says so once at start-up. In-app
// notifications (the bell) work either way: they come from the database, not from Firebase.
// ─────────────────────────────────────────────────────────────────────────────
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getMessaging } from "firebase-admin/messaging";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

let messaging; // undefined = not tried yet, null = push is off

// The key's JSON: from FIREBASE_SERVICE_ACCOUNT_JSON when set (hosts without secret files,
// e.g. Vercel: paste the file's contents, or the same text base64-encoded), else the key file
const readServiceAccount = (keyFile) => {
  const inline = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!inline) return fs.readFileSync(keyFile, "utf8");
  return inline.startsWith("{") ? inline : Buffer.from(inline, "base64").toString("utf8");
};

// The Admin SDK messaging client, or null when push isn't set up
export const getPushMessaging = () => {
  if (messaging !== undefined) return messaging;
  const keyFile = path.resolve(PROJECT_ROOT, process.env.FIREBASE_SERVICE_ACCOUNT_PATH || "firebase-service-account.json");
  try {
    const serviceAccount = JSON.parse(readServiceAccount(keyFile));
    const app = getApps()[0] ?? initializeApp({ credential: cert(serviceAccount) });
    messaging = getMessaging(app);
    console.log(`[push] Firebase messaging ready (project ${serviceAccount.project_id})`);
  } catch (err) {
    messaging = null;
    const reason = err.code === "ENOENT" ? `no key file at ${keyFile}` : err.message;
    console.warn(`[push] Firebase push is OFF: ${reason}. In-app notifications still work.`);
  }
  return messaging;
};

// What the browsers need to subscribe (all of it is public by design)
export const getWebPushConfig = () => {
  const firebase = {
    apiKey: process.env.FIREBASE_WEB_API_KEY,
    authDomain: process.env.FIREBASE_WEB_AUTH_DOMAIN,
    projectId: process.env.FIREBASE_WEB_PROJECT_ID,
    messagingSenderId: process.env.FIREBASE_WEB_MESSAGING_SENDER_ID,
    appId: process.env.FIREBASE_WEB_APP_ID,
  };
  const vapidKey = process.env.FIREBASE_VAPID_KEY || null;
  const enabled = Boolean(vapidKey && Object.values(firebase).every(Boolean) && getPushMessaging());
  return enabled ? { enabled, firebase, vapidKey } : { enabled: false };
};

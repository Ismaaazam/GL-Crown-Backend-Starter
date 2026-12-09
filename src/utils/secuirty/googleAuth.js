// ─────────────────────────────────────────────────────────────────────────────
// googleAuth.js: "Sign in with Google" (Google Identity Services, ID token flow)
// ─────────────────────────────────────────────────────────────────────────────
// Used by the SHOP PORTAL only (the admin console signs in with email + password):
//
//   GOOGLE_PORTAL_CLIENT_ID → GET /app/app-auth/google-config, POST /app/app-auth/google
//
// The checker is built in customerAuthHelpers.js with googleSignIn(envName). The browser
// shows Google's button; Google hands it a signed ID token (a JWT) for that client id,
// and the checker verifies:
//   - signed by Google (keys fetched and cached by google-auth-library)
//   - not expired, issued by accounts.google.com
//   - audience = GOOGLE_PORTAL_CLIENT_ID (a token minted for another app is refused)
//   - the Google account's email is verified
// After that, sign-in is ours: the normal customer session + access/refresh tokens.
//
// GOOGLE_PORTAL_CLIENT_ID empty → Google sign-in is off: google-config says enabled: false
// (the portal hides the button) and POST /google answers 503.
// ─────────────────────────────────────────────────────────────────────────────

import { OAuth2Client } from "google-auth-library";
import { AUTH_MESSAGES, AUTH_STATUS } from "../constants/authConstants.js";

// Per client IP. Replaces the global limit (server.js) on the /google routes, like POST /app/orders/:id/pay
export const GOOGLE_RATE_LIMIT = { max: 10, timeWindow: "1 minute" };

let client = null;
const getClient = () => (client ??= new OAuth2Client()); // only fetches/caches Google's public keys

// → { ok: true, profile: { googleId, email, firstName, lastName } }  or  { ok: false, reason }
//   reason: "disabled" | "invalid" | "unverified"
const verifyIdToken = async (idToken, audience) => {
  if (!audience) return { ok: false, reason: "disabled" };

  let payload;
  try {
    const ticket = await getClient().verifyIdToken({ idToken, audience });
    payload = ticket.getPayload();
  } catch {
    return { ok: false, reason: "invalid" };
  }
  if (!payload?.sub || !payload.email) return { ok: false, reason: "invalid" };
  if (payload.email_verified !== true) return { ok: false, reason: "unverified" };

  return {
    ok: true,
    profile: {
      googleId: String(payload.sub),
      email: payload.email.trim().toLowerCase(),
      firstName: (payload.given_name || payload.name || payload.email.split("@")[0]).slice(0, 255),
      lastName: payload.family_name ? payload.family_name.slice(0, 255) : null,
    },
  };
};

// The answer for a failed verify: { status, message }
export const googleFailure = (reason) => {
  if (reason === "disabled") return { status: 503, message: AUTH_MESSAGES.GOOGLE_DISABLED };
  if (reason === "unverified") return { status: AUTH_STATUS.FORBIDDEN, message: AUTH_MESSAGES.GOOGLE_UNVERIFIED };
  return { status: AUTH_STATUS.UNAUTHORIZED, message: AUTH_MESSAGES.GOOGLE_INVALID };
};

// A Google sign-in, configured by its env var (read on every call, so a
// restart is the only thing needed after changing .env).
export const googleSignIn = (envName) => {
  const clientId = () => process.env[envName]?.trim() || null;
  return {
    clientId,
    // What that side's sign-in page needs to show (or hide) the button. Public by design:
    // the client id is in every Google button.
    config: () => ({
      enabled: Boolean(clientId()),
      clientId: clientId(),
      loadFailedMessage: AUTH_MESSAGES.GOOGLE_LOAD_FAILED,
    }),
    verify: (idToken) => verifyIdToken(idToken, clientId()),
  };
};

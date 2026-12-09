// Auth status codes and messages, shared by the auth hook, guards and controllers.
// The front end decides what to do from the HTTP status:
//
//   401 UNAUTHORIZED   → no token / bad token / wrong credentials → show login
//   440 TOKEN_EXPIRED  → access token expired → call refresh-token, then retry the request
//   419 SESSION_ENDED  → session was logged out / revoked / expired → show login
//   403 FORBIDDEN      → logged in, but not allowed (missing permission, inactive account,
//                        admin token on an app route or the reverse)
//
// 440 and 419 are the same non-standard codes the old GL-Crown backend used, so existing
// front-end interceptors keep working.
export const AUTH_STATUS = {
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  SESSION_ENDED: 419,
  TOKEN_EXPIRED: 440,
};

export const AUTH_MESSAGES = {
  MISSING_TOKEN: "You are not authorized to access",
  INVALID_TOKEN: "Invalid token",
  TOKEN_EXPIRED: "Access token expired",
  SESSION_ENDED: "Your session has ended, please log in again",
  INVALID_CREDENTIALS: "Invalid email or password",
  ACCOUNT_INACTIVE: "Your account is not active. Please contact your administrator",
  WRONG_AUDIENCE: "This account cannot access this API",
  PERMISSION_DENIED: "You don't have permission to perform this action",
  // Sign in with Google (utils/secuirty/googleAuth.js)
  GOOGLE_DISABLED: "Google sign-in isn't available right now. Please sign in with your email and password.",
  GOOGLE_INVALID: "Google sign-in failed. Please try again.",
  GOOGLE_LOAD_FAILED: "Google sign-in couldn't load. Check your connection, or sign in with your email and password.",
  GOOGLE_UNVERIFIED: "Your Google account's email address isn't verified, so it can't be used to sign in.",
  GOOGLE_OTHER_ACCOUNT: "This account is linked to a different Google account. Sign in with that Google account or with your password.",
  NO_PASSWORD_SET: 'Your account signs in with Google and has no password yet. Continue with Google, or use "Forgot password?" to create one.',
};

// Why a session ended (UserSessions.endReason)
export const SESSION_END_REASONS = {
  LOGOUT: "logout",
  LOGOUT_ALL: "logout_all",
  PASSWORD_CHANGED: "password_changed",
  TOKEN_REUSE: "token_reuse", // an old refresh token was presented again: possible theft
  RELOGIN_SAME_DEVICE: "relogin_same_device",
  ACCOUNT_INACTIVE: "account_inactive",
};

export const RESET_LINK_MAX_CLICKS = 10; // same limit as the old repo

// Why a reset link can't be used. Returned as data.reason with the message, so the
// reset page shows exactly what the backend says.
export const RESET_LINK_REASONS = {
  INVALID: "invalid",
  USED: "used",
  REPLACED: "replaced",
  EXPIRED: "expired",
  TOO_MANY_CLICKS: "too_many_clicks",
};

export const RESET_LINK_MESSAGES = {
  invalid: "This reset link isn't valid. Please request a new one.",
  used: "This reset link has already been used. If you still need to reset your password, request a new link.",
  replaced: "A newer reset link was requested for this account. Please use the link in the most recent email.",
  expired: (minutes) => `This reset link has expired. Links are valid for ${minutes} minutes. Please request a new one.`,
  too_many_clicks: "This reset link was opened too many times and has been disabled. Please request a new one.",
};

// Rate limiting is one generic per-IP limit for every request (server.js):
// RATE_LIMIT_MAX (default 100) per RATE_LIMIT_WINDOW (default "1 minute").

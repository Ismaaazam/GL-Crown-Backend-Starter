// ─────────────────────────────────────────────────────────────────────────────
// authController.js: auth request handlers
// ─────────────────────────────────────────────────────────────────────────────
// These handlers are shared by the ADMIN routes (admin/auth/authRoutes.js) and the APP
// routes (appRoutes/appAuth/authRoutes.js). The central hook sets request.audience from
// the route path (/admin/* → "admin", /app/* → "app")  →  read via getRouteUserType().
// So /admin/auth/admin-login only finds admin users and /app/app-auth/app-login only app users.
//
// Public handlers  (no access token): login, refreshToken, forgotPassword, checkPasswordLink, updatePassword
// Private handlers (access token, request.user set by the central hook in jwtsecuirty.js): checkSession, logout, changePassword
// ─────────────────────────────────────────────────────────────────────────────

import { now } from "../../../utils/time.js";
import sequelize from "../../../config/DBContext.js";
import { runInBackground, sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { AUTH_MESSAGES, AUTH_STATUS, SESSION_END_REASONS } from "../../../utils/constants/authConstants.js";
import {
  checkPasswordStrength,
  fakePasswordCheck,
  getPasswordRules,
  hashPassword,
  verifyPassword,
} from "../../../utils/secuirty/bcrypt.js";
import User from "../user/userModel.js";
import { deactivatePushTokens } from "../../notifications/notificationService.js";
import { onPasswordChanged } from "../../notifications/notificationEvents.js";
import { RECIPIENTS } from "../../../utils/constants/notificationConstants.js";
import { processedMenuRoutes } from "./auth.helperfunctions.js";
import {
  canUserLogin,
  createSession,
  endAllSessions,
  endSession,
  findValidResetLink,
  getRequestMeta,
  requestPasswordReset,
  resetLinkExpiryMinutes,
  resetLinksPerHourLimit,
  resetPasswordWithLink,
  rotateRefreshToken,
  sendPasswordChangedEmail,
  showResetLinkOnScreen,
  toPublicUser,
} from "./authHelpers.js";

// "admin" or "app": set by the central hook (jwtsecuirty.js) from the route path (/admin/* or /app/*)
const getRouteUserType = (req) => req.audience;

// Shared response body for login / signup / refresh-token:
// tokens + safe user fields + permission names + sidebar menu
export const buildAuthResponse = async (user, tokens) => {
  const { permissions, processedMenu } = await processedMenuRoutes(user);
  return {
    ...tokens,
    user: toPublicUser(user),
    permissions,
    processMenu: processedMenu, // same key name the old front end reads
  };
};

// ── POST /admin-login · /app-login ──────────────────────────────────────────
// 1. Find the user by email + userType, including the password hash (withSecrets scope)
// 2. Unknown email → still run one bcrypt compare (same response time), then 401
// 3. Wrong password → the SAME 401 message (doesn't reveal which part was wrong)
// 4. Account inactive / not "active" status → 403
// 5. createSession() → access + refresh tokens bound to a new UserSessions row
export const login = async (req, reply) => {
  const userType = getRouteUserType(req);
  const { email, password } = req.body;

  const user = await User.scope("withSecrets").findOne({
    where: { email: email.trim().toLowerCase(), userType },
    include: [{ association: "role", attributes: ["name"] }],
  });

  if (!user || !user.password) {
    await fakePasswordCheck(password);
    return sendFailure(reply, AUTH_STATUS.UNAUTHORIZED, AUTH_MESSAGES.INVALID_CREDENTIALS);
  }
  if (!(await verifyPassword(password, user.password))) {
    return sendFailure(reply, AUTH_STATUS.UNAUTHORIZED, AUTH_MESSAGES.INVALID_CREDENTIALS);
  }
  const allowed = canUserLogin(user);
  if (!allowed.ok) return sendFailure(reply, AUTH_STATUS.FORBIDDEN, allowed.message);

  const tokens = await createSession(user, getRequestMeta(req));
  return sendSuccess(reply, "Login successful", await buildAuthResponse(user, tokens));
};

// ── POST /refresh-token ─────────────────────────────────────────────────────
// Body: { refreshToken }. Returns a NEW access token AND a NEW refresh token.
// The client must replace both: the refresh token it just sent no longer works.
export const refreshToken = async (req, reply) => {
  const result = await rotateRefreshToken(req.body.refreshToken, getRouteUserType(req));
  if (!result.ok) return sendFailure(reply, result.status, result.message);
  return sendSuccess(reply, "Token refreshed", await buildAuthResponse(result.user, result.tokens));
};

// ── GET /check-session ──────────────────────────────────────────────────────
// Called by the front end on page load: "is my token still good, who am I, what can I see?"
// The auth hook has already validated the token + session; we only build the response.
export const checkSession = async (req, reply) => {
  const { permissions, processedMenu } = await processedMenuRoutes(req.user);
  return sendSuccess(reply, "Session is active", {
    user: toPublicUser(req.user),
    sessionId: req.user.sessionId,
    permissions,
    processMenu: processedMenu,
  });
};

// ── POST /logout ────────────────────────────────────────────────────────────
// Body (optional): { allDevices: true } to end every session of this user.
// Otherwise ends ONLY the session matching  userId + sessionId + deviceId:
//   userId, sessionId → from the access token (request.user, set by the central hook)
//   deviceId          → the "deviceid" header if sent (must match the device that logged
//                       in), else the device stored on this session
// Ending the session makes BOTH tokens useless at once (the hook checks the session).
// Accepts an expired access token (EXPIRED_TOKEN_ROUTES in accessRules.js), so logout
// works even after the 15-minute token ran out.
// The messages below are shown by the frontend as-is.
export const logout = async (req, reply) => {
  if (req.body?.allDevices) {
    const count = await endAllSessions(req.user.id, SESSION_END_REASONS.LOGOUT_ALL);
    await deactivatePushTokens(req.user, { allDevices: true });
    return sendSuccess(reply, "You've been signed out of all devices.", { sessionsEnded: count });
  }
  const deviceId = req.headers.deviceid ? String(req.headers.deviceid).slice(0, 255) : req.user.deviceId;
  const count = await endSession({ userId: req.user.id, sessionId: req.user.sessionId, deviceId }, SESSION_END_REASONS.LOGOUT);
  await deactivatePushTokens({ ...req.user, deviceId }); // no more pushes to this browser
  if (!count) return sendFailure(reply, 400, "No active session was found for this device.");
  return sendSuccess(reply, "You've been signed out.", { sessionId: req.user.sessionId, deviceId });
};

// ── POST /change-password (logged in) ───────────────────────────────────────
// Body: { currentPassword, newPassword }. Keeps the current session, ends all others.
// confirmPassword (optional for older clients): must match newPassword.
// Failures come back per field (data.fields) with the rule results (data.passwordRules).
export const changePassword = async (req, reply) => {
  const { currentPassword, newPassword, confirmPassword } = req.body;
  const user = await User.scope("withSecrets").findByPk(req.user.id);

  const fields = {};
  if (!(await verifyPassword(currentPassword, user?.password))) fields.currentPassword = "Current password is incorrect";
  const strength = checkPasswordStrength(newPassword);
  if (!strength.ok) fields.newPassword = strength.message;
  else if (await verifyPassword(newPassword, user.password)) fields.newPassword = "New password must be different from the current password";
  if (confirmPassword !== undefined && confirmPassword !== newPassword) fields.confirmPassword = "Passwords don't match";
  if (Object.keys(fields).length) {
    return sendFailure(reply, 400, Object.values(fields)[0], { fields, passwordRules: strength.rules });
  }

  await sequelize.transaction(async (transaction) => {
    await user.update(
      { password: await hashPassword(newPassword), passwordChangeTime: now(), firstTimeLogin: false, updatedBy: user.id },
      { transaction }
    );
    await endAllSessions(user.id, SESSION_END_REASONS.PASSWORD_CHANGED, { exceptSessionId: req.user.sessionId, transaction });
    await onPasswordChanged(RECIPIENTS.ADMIN, user.id, "changed", { transaction });
  });
  return sendSuccess(reply, "Your password was changed. Every other device has been signed out; this one stays signed in.");
};

// ── POST /forgot-password ───────────────────────────────────────────────────
// Body: { email }. Answers AT ONCE, with the same message, whether or not the email
// belongs to an account. The lookup, link creation and email run in the background,
// so neither the message nor the response time reveals who is registered.
//
// Testing mode (SHOW_RESET_LINK=true in .env, ignored in production): waits for the
// result and answers with the link itself, so the screen can open it directly.
export const forgotPassword = async (req, reply) => {
  const email = req.body.email.trim().toLowerCase();
  const userType = getRouteUserType(req);
  const minutes = resetLinkExpiryMinutes();

  if (showResetLinkOnScreen()) {
    const result = await requestPasswordReset(email, userType);
    if (result.status === "no-account") {
      // Say WHY (testing only): e.g. the email belongs to a mobile app account, which the
      // admin console doesn't serve (and the other way round)
      const other = await User.findOne({ where: { email } });
      let message = "No active account uses this email";
      if (other && other.userType !== userType) {
        message =
          other.userType === "app"
            ? "This email belongs to a mobile app account. It can't sign in to the admin console, so no reset link was made here. Reset it from the app, or give it an admin role in Users."
            : "This email belongs to an admin console account. Reset it from the admin console.";
      } else if (other) {
        message = "This account is disabled or not active, so no reset link was made. Re-enable it in Users first.";
      }
      return sendFailure(reply, 404, message, { fields: { email: message } });
    }
    if (result.status === "limit") {
      return sendFailure(reply, 429, `This account already asked for ${resetLinksPerHourLimit()} links in the last hour. Try again later.`);
    }
    return sendSuccess(reply, `Your reset link is ready. Open it below to choose a new password. It expires in ${minutes} minutes.`, {
      expiresInMinutes: minutes,
      resetLink: result.link, // full link, as in the email
      resetPath: result.path, // same link inside the web console (null for app accounts)
    });
  }

  runInBackground("forgot-password", () => requestPasswordReset(email, userType));
  return sendSuccess(
    reply,
    `If an account exists for this email, we've sent a link to reset your password. The link expires in ${minutes} minutes. If you don't see the email, check your spam or junk folder.`,
    { expiresInMinutes: minutes }
  );
};

// ── GET /check-password-link?token= ─────────────────────────────────────────
// The reset page calls this first. Valid → the page shows the form with the password
// rules sent here. Not valid → 400 with the exact reason (expired, used, replaced...).
export const checkPasswordLink = async (req, reply) => {
  const result = await findValidResetLink(req.query.token, { countClick: true, userType: getRouteUserType(req) });
  if (!result.ok) return sendFailure(reply, 400, result.message, { reason: result.reason });
  return sendSuccess(reply, "Choose a new password for your account.", {
    valid: true,
    expiresAt: result.link.validity,
    passwordRules: getPasswordRules(),
  });
};

// ── POST /update-pwd ────────────────────────────────────────────────────────
// Body: { token, password, confirmPassword }. Sets the new password, burns the link
// and signs the user out everywhere (whoever knew the old password loses access).
// Then a "your password was changed" email goes out in the background.
export const updatePassword = async (req, reply) => {
  const { token, password, confirmPassword } = req.body;
  const result = await resetPasswordWithLink({ token, password, confirmPassword, userType: getRouteUserType(req) });
  if (!result.ok) return sendFailure(reply, result.status, result.message, result.data);

  runInBackground("password-changed-email", () => sendPasswordChangedEmail(result.user, { ipAddress: req.ip }));
  runInBackground("password-changed-notification", () => onPasswordChanged(RECIPIENTS.ADMIN, result.user.id, "reset"));
  return sendSuccess(reply, "Your password has been reset and you've been signed out of all devices. Sign in with your new password.");
};

// ─────────────────────────────────────────────────────────────────────────────
// Shop customer auth: mounted at {BASEPATH}/app/app-auth
// ─────────────────────────────────────────────────────────────────────────────
// Customers (people who buy in the shop) are stored in the Customers table, apart from
// the admin console's Users. Every handler here works on Customers / CustomerSessions /
// CustomerPasswordResetLinks only (see customerAuthHelpers.js).
// Responses keep the key "user" for the signed-in customer, so the shop reads data.user.
//
// Public  (no token):  signup, app-login, refresh-token, forgot-password, check-password-link, update-pwd
// Private (customer access token, request.user set by jwtsecuirty.js): check-session, logout, change-password
// ─────────────────────────────────────────────────────────────────────────────

import { now } from "../../../utils/time.js";
import { Op, UniqueConstraintError } from "sequelize";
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
import { googleFailure } from "../../../utils/secuirty/googleAuth.js";
import { getRequestMeta, resetLinkExpiryMinutes, resetLinksPerHourLimit, showResetLinkOnScreen } from "../../admin/auth/authHelpers.js";
import Customer from "../customers/customerModel.js";
import { deactivatePushTokens } from "../../notifications/notificationService.js";
import { onCustomerSignup, onPasswordChanged } from "../../notifications/notificationEvents.js";
import { RECIPIENTS } from "../../../utils/constants/notificationConstants.js";
import {
  canCustomerLogin,
  createCustomerSession,
  endAllCustomerSessions,
  endCustomerSession,
  findOrCreateGoogleCustomer,
  findValidCustomerResetLink,
  portalGoogle,
  requestCustomerPasswordReset,
  resetCustomerPasswordWithLink,
  rotateCustomerRefreshToken,
  sendCustomerPasswordChangedEmail,
  toPublicCustomer,
} from "./customerAuthHelpers.js";

const authBody = (customer, tokens) => ({ ...tokens, user: toPublicCustomer(customer) });
const ACCOUNT_EXISTS = "An account with this email or phone number already exists. Sign in instead.";

// ── POST /signup ────────────────────────────────────────────────────────────
// Creates the customer and signs them straight in (same answer as app-login).
export const signup = async (req, reply) => {
  const { firstName, lastName, password } = req.body;
  const email = req.body.email.trim().toLowerCase();
  const phone = req.body.phone?.trim() || null;

  const strength = checkPasswordStrength(password);
  if (!strength.ok) return sendFailure(reply, 400, strength.message, { fields: { password: strength.message }, passwordRules: strength.rules });

  const where = phone ? { [Op.or]: [{ email }, { phone }] } : { email };
  if (await Customer.findOne({ where })) return sendFailure(reply, 409, ACCOUNT_EXISTS, { fields: { email: ACCOUNT_EXISTS } });

  let customer;
  try {
    customer = await Customer.create({
      firstName: firstName.trim(),
      lastName: lastName?.trim() || null,
      email,
      phone,
      password: await hashPassword(password),
      passwordChangeTime: now(),
      status: "active",
    });
  } catch (err) {
    // Two sign-ups with the same email at the same moment
    if (err instanceof UniqueConstraintError) return sendFailure(reply, 409, ACCOUNT_EXISTS, { fields: { email: ACCOUNT_EXISTS } });
    throw err;
  }

  const tokens = await createCustomerSession(customer, getRequestMeta(req));
  runInBackground("welcome-notification", () => onCustomerSignup(customer));
  return sendSuccess(reply, "Your account is ready. Welcome to GL Crown!", authBody(customer, tokens), 201);
};

// ── POST /app-login ─────────────────────────────────────────────────────────
// Same 401 for unknown email and wrong password (and the same response time).
export const login = async (req, reply) => {
  const { email, password } = req.body;
  const customer = await Customer.scope("withSecrets").findOne({ where: { email: email.trim().toLowerCase() } });

  if (!customer) {
    await fakePasswordCheck(password);
    return sendFailure(reply, AUTH_STATUS.UNAUTHORIZED, AUTH_MESSAGES.INVALID_CREDENTIALS);
  }
  if (!customer.password) {
    // Signed up with Google and never created a password
    await fakePasswordCheck(password);
    return sendFailure(reply, AUTH_STATUS.UNAUTHORIZED, AUTH_MESSAGES.NO_PASSWORD_SET);
  }
  if (!(await verifyPassword(password, customer.password))) {
    return sendFailure(reply, AUTH_STATUS.UNAUTHORIZED, AUTH_MESSAGES.INVALID_CREDENTIALS);
  }
  const allowed = canCustomerLogin(customer);
  if (!allowed.ok) return sendFailure(reply, AUTH_STATUS.FORBIDDEN, allowed.message);

  const tokens = await createCustomerSession(customer, getRequestMeta(req));
  return sendSuccess(reply, "Signed in", authBody(customer, tokens));
};

// ── GET /google-config ──────────────────────────────────────────────────────
// The shop portal's Google sign-in: { enabled, clientId, loadFailedMessage }.
// enabled: false (GOOGLE_PORTAL_CLIENT_ID empty) → the sign-in pages hide the button.
export const googleConfig = async (req, reply) => sendSuccess(reply, "Google sign-in", portalGoogle.config());

// ── POST /google ────────────────────────────────────────────────────────────
// Body: { idToken } from Google's button, issued for the PORTAL client id. Signs in, links
// an existing account with the same email, or creates a new customer (same answer shape
// as app-login / signup).
export const googleLogin = async (req, reply) => {
  const verified = await portalGoogle.verify(req.body.idToken);
  if (!verified.ok) {
    const failure = googleFailure(verified.reason);
    return sendFailure(reply, failure.status, failure.message);
  }

  const result = await findOrCreateGoogleCustomer(verified.profile);
  if (!result.ok) return sendFailure(reply, result.status, result.message);

  const allowed = canCustomerLogin(result.customer);
  if (!allowed.ok) return sendFailure(reply, AUTH_STATUS.FORBIDDEN, allowed.message);

  const tokens = await createCustomerSession(result.customer, getRequestMeta(req));
  if (result.created) {
    runInBackground("welcome-notification", () => onCustomerSignup(result.customer));
    return sendSuccess(reply, "Your account is ready. Welcome to GL Crown!", authBody(result.customer, tokens), 201);
  }
  return sendSuccess(reply, "Signed in", authBody(result.customer, tokens));
};

// ── POST /refresh-token ─────────────────────────────────────────────────────
export const refreshToken = async (req, reply) => {
  const result = await rotateCustomerRefreshToken(req.body.refreshToken);
  if (!result.ok) return sendFailure(reply, result.status, result.message);
  return sendSuccess(reply, "Token refreshed", authBody(result.customer, result.tokens));
};

// ── GET /check-session ──────────────────────────────────────────────────────
export const checkSession = async (req, reply) =>
  sendSuccess(reply, "Session is active", { user: toPublicCustomer(req.user), sessionId: req.user.sessionId });

// ── POST /logout ────────────────────────────────────────────────────────────
// { allDevices: true } ends every session; otherwise only this device's session.
export const logout = async (req, reply) => {
  if (req.body?.allDevices) {
    const count = await endAllCustomerSessions(req.user.id, SESSION_END_REASONS.LOGOUT_ALL);
    await deactivatePushTokens(req.user, { allDevices: true });
    return sendSuccess(reply, "You've been signed out of all devices.", { sessionsEnded: count });
  }
  const deviceId = req.headers.deviceid ? String(req.headers.deviceid).slice(0, 255) : req.user.deviceId;
  const count = await endCustomerSession({ customerId: req.user.id, sessionId: req.user.sessionId, deviceId });
  await deactivatePushTokens({ ...req.user, deviceId }); // no more pushes to this browser
  if (!count) return sendFailure(reply, 400, "No active session was found for this device.");
  return sendSuccess(reply, "You've been signed out.", { sessionId: req.user.sessionId, deviceId });
};

// ── POST /change-password (signed in) ───────────────────────────────────────
// Keeps this device signed in, signs out every other one.
export const changePassword = async (req, reply) => {
  const { currentPassword, newPassword, confirmPassword } = req.body;
  const customer = await Customer.scope("withSecrets").findByPk(req.user.id);

  if (!customer?.password) {
    // Google-only account: there is no current password to check
    return sendFailure(reply, 400, AUTH_MESSAGES.NO_PASSWORD_SET, { fields: { currentPassword: AUTH_MESSAGES.NO_PASSWORD_SET } });
  }

  const fields = {};
  if (!(await verifyPassword(currentPassword, customer.password))) fields.currentPassword = "Current password is incorrect";
  const strength = checkPasswordStrength(newPassword);
  if (!strength.ok) fields.newPassword = strength.message;
  else if (await verifyPassword(newPassword, customer.password)) fields.newPassword = "New password must be different from the current password";
  if (confirmPassword !== undefined && confirmPassword !== newPassword) fields.confirmPassword = "Passwords don't match";
  if (Object.keys(fields).length) return sendFailure(reply, 400, Object.values(fields)[0], { fields, passwordRules: strength.rules });

  await sequelize.transaction(async (transaction) => {
    await customer.update({ password: await hashPassword(newPassword), passwordChangeTime: now() }, { transaction });
    await endAllCustomerSessions(customer.id, SESSION_END_REASONS.PASSWORD_CHANGED, { exceptSessionId: req.user.sessionId, transaction });
    await onPasswordChanged(RECIPIENTS.CUSTOMER, customer.id, "changed", { transaction });
  });
  return sendSuccess(reply, "Your password was changed. Every other device has been signed out; this one stays signed in.");
};

// ── POST /forgot-password ───────────────────────────────────────────────────
// Same answer whether or not the email has an account (work runs in the background).
// SHOW_RESET_LINK=true (never in production): waits and answers with the link itself.
export const forgotPassword = async (req, reply) => {
  const email = req.body.email.trim().toLowerCase();
  const minutes = resetLinkExpiryMinutes();

  if (showResetLinkOnScreen()) {
    const result = await requestCustomerPasswordReset(email);
    if (result.status === "no-account") {
      const message = "No shop account uses this email. Create an account instead.";
      return sendFailure(reply, 404, message, { fields: { email: message } });
    }
    if (result.status === "disabled") {
      const message = "This account is disabled, so no reset link was made.";
      return sendFailure(reply, 403, message, { fields: { email: message } });
    }
    if (result.status === "limit") {
      return sendFailure(reply, 429, `This account already asked for ${resetLinksPerHourLimit()} links in the last hour. Try again later.`);
    }
    return sendSuccess(reply, `Your reset link is ready. Open it below to choose a new password. It expires in ${minutes} minutes.`, {
      expiresInMinutes: minutes,
      resetLink: result.link,
      resetPath: null,
    });
  }

  runInBackground("customer-forgot-password", () => requestCustomerPasswordReset(email));
  return sendSuccess(
    reply,
    `If an account exists for this email, we've sent a link to reset your password. The link expires in ${minutes} minutes. If you don't see the email, check your spam or junk folder.`,
    { expiresInMinutes: minutes }
  );
};

// ── GET /check-password-link?token= ─────────────────────────────────────────
export const checkPasswordLink = async (req, reply) => {
  const result = await findValidCustomerResetLink(req.query.token, { countClick: true });
  if (!result.ok) return sendFailure(reply, 400, result.message, { reason: result.reason });
  return sendSuccess(reply, "Choose a new password for your account.", {
    valid: true,
    expiresAt: result.link.validity,
    passwordRules: getPasswordRules(),
  });
};

// ── POST /update-pwd ────────────────────────────────────────────────────────
export const updatePassword = async (req, reply) => {
  const result = await resetCustomerPasswordWithLink(req.body);
  if (!result.ok) return sendFailure(reply, result.status, result.message, result.data);
  runInBackground("customer-password-changed-email", () => sendCustomerPasswordChangedEmail(result.customer, { ipAddress: req.ip }));
  runInBackground("customer-password-changed-notification", () => onPasswordChanged(RECIPIENTS.CUSTOMER, result.customer.id, "reset"));
  return sendSuccess(reply, "Your password has been reset and you've been signed out of all devices. Sign in with your new password.");
};

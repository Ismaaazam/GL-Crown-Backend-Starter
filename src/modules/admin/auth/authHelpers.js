// ─────────────────────────────────────────────────────────────────────────────
// authHelpers.js: SESSION LIFECYCLE + PASSWORD RESET LINKS
// ─────────────────────────────────────────────────────────────────────────────
// Controllers stay thin; the real auth logic lives here. Nothing in this file reads
// `req`/`reply` directly except getRequestMeta.
// ─────────────────────────────────────────────────────────────────────────────

import crypto from "crypto";
import { Op } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import {
  REFRESH_TOKEN_EXPIRY,
  ACCESS_TOKEN_EXPIRY,
  expiryToDate,
  generateAccessToken,
  generateRefreshToken,
  generateSecureToken,
  hashToken,
  safeEqualHash,
  verifyRefreshToken,
} from "../../../utils/secuirty/Oauth.js";
import {
  AUTH_MESSAGES,
  AUTH_STATUS,
  RESET_LINK_MAX_CLICKS,
  RESET_LINK_MESSAGES,
  RESET_LINK_REASONS,
  SESSION_END_REASONS,
} from "../../../utils/constants/authConstants.js";
import { USER_TYPES } from "../../../utils/constants/rbacConstants.js";
import { checkPasswordStrength, hashPassword, verifyPassword } from "../../../utils/secuirty/bcrypt.js";
import { sendEmail } from "../../../utils/email/mailer.js";
import { passwordChangedEmail, passwordResetEmail } from "../../../utils/email/templates.js";
import User from "../user/userModel.js";
import UserSession from "./userSessionModel.js";
import PasswordResetLink from "./passwordResetLinksModel.js";

// ── Request info ────────────────────────────────────────────────────────────

// deviceid header: same header name the old repo used. If the client doesn't send one,
// each login gets its own random id (= its own session).
export const getRequestMeta = (req) => ({
  deviceId: String(req.headers.deviceid || crypto.randomUUID()).slice(0, 255),
  userAgent: String(req.headers["user-agent"] || "").slice(0, 500) || null,
  ipAddress: req.ip || null,
});

// ── Who may log in ──────────────────────────────────────────────────────────

export const canUserLogin = (user) => {
  if (!user) return { ok: false, message: AUTH_MESSAGES.INVALID_CREDENTIALS };
  if (!user.isActive || user.status !== "active") return { ok: false, message: AUTH_MESSAGES.ACCOUNT_INACTIVE };
  return { ok: true };
};

// Fields that are safe to send to the client (never password/token)
export const toPublicUser = (user) => ({
  id: user.id,
  firstName: user.firstName,
  lastName: user.lastName ?? null,
  email: user.email,
  phone: user.phone ?? null,
  image: user.image ?? null,
  userType: user.userType,
  roleId: user.roleId ?? null,
  roleName: user.roleName ?? user.role?.name ?? null,
  firstTimeLogin: Boolean(user.firstTimeLogin), // front end can force a password change when true
});

// ── Token pair for a session ────────────────────────────────────────────────

const issueTokens = (user, sessionId) => {
  const accessToken = generateAccessToken({ userId: user.id, sessionId, roleId: user.roleId, userType: user.userType });
  const refreshToken = generateRefreshToken({ userId: user.id, sessionId });
  return {
    accessToken,
    refreshToken,
    tokenType: "Bearer",
    accessTokenExpiresIn: ACCESS_TOKEN_EXPIRY(),
    refreshTokenExpiresIn: REFRESH_TOKEN_EXPIRY(),
  };
};

// ── LOGIN: create a session ─────────────────────────────────────────────────
//
//  1. End any active session of this user on the SAME device (re-login replaces it)
//  2. Pick a random sessionId (UUID)
//  3. Create access + refresh tokens that both carry that sessionId
//  4. Save the session row with both tokens (accessToken + refreshToken)
//  The response includes deviceId: the client keeps it and sends it back as the
//  "deviceid" header (needed for logout when the client didn't choose its own id).
//
export const createSession = async (user, meta) => {
  return sequelize.transaction(async (transaction) => {
    await UserSession.update(
      { isActive: false, sessionEnd: new Date(), endReason: SESSION_END_REASONS.RELOGIN_SAME_DEVICE },
      { where: { userId: user.id, deviceId: meta.deviceId, isActive: true }, transaction }
    );

    const sessionId = crypto.randomUUID();
    const tokens = issueTokens(user, sessionId);

    await UserSession.create(
      {
        sessionId,
        userId: user.id,
        deviceId: meta.deviceId,
        userAgent: meta.userAgent,
        ipAddress: meta.ipAddress,
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        sessionStart: new Date(),
        expiresAt: expiryToDate(REFRESH_TOKEN_EXPIRY()),
        isActive: true,
      },
      { transaction }
    );

    return { ...tokens, sessionId, deviceId: meta.deviceId };
  });
};

// ── REFRESH: rotate the refresh token ───────────────────────────────────────
//
//  1. Decrypt + verify the refresh token (signature, expiry, tokenType = refresh)
//  2. Load its session (by sid); must be active and unexpired
//  3. Compare the presented token with the stored refreshToken:
//       equal     → it's the latest token → continue
//       different → an OLD refresh token is being reused. Only a thief (or a buggy
//                   client) would do that, so the whole session is revoked.
//  4. Check the user is still allowed in (and is the expected userType)
//  5. Issue a NEW access + refresh pair, store both on the row, extend expiresAt
//     → the token just used is now dead (rotation)
//
// Returns { ok: true, tokens, user } or { ok: false, status, message }
export const rotateRefreshToken = async (refreshToken, expectedUserType) => {
  const result = verifyRefreshToken(refreshToken);
  if (!result.valid) {
    return { ok: false, status: AUTH_STATUS.SESSION_ENDED, message: AUTH_MESSAGES.SESSION_ENDED };
  }
  const { sid, userId } = result.payload;

  return sequelize.transaction(async (transaction) => {
    // Row lock: two refreshes racing for the same session are handled one after the other
    const session = await UserSession.findOne({
      where: { sessionId: sid, userId, isActive: true, expiresAt: { [Op.gt]: new Date() } },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!session) return { ok: false, status: AUTH_STATUS.SESSION_ENDED, message: AUTH_MESSAGES.SESSION_ENDED };

    // Hashing both sides first gives equal-length buffers for a constant-time compare
    if (!safeEqualHash(hashToken(refreshToken), hashToken(session.refreshToken))) {
      await session.update(
        { isActive: false, sessionEnd: new Date(), endReason: SESSION_END_REASONS.TOKEN_REUSE },
        { transaction }
      );
      return { ok: false, status: AUTH_STATUS.SESSION_ENDED, message: AUTH_MESSAGES.SESSION_ENDED };
    }

    const user = await User.findByPk(userId, { include: [{ association: "role", attributes: ["name"] }], transaction });
    const allowed = canUserLogin(user);
    if (!allowed.ok || user.userType !== expectedUserType) {
      await session.update(
        { isActive: false, sessionEnd: new Date(), endReason: SESSION_END_REASONS.ACCOUNT_INACTIVE },
        { transaction }
      );
      return { ok: false, status: AUTH_STATUS.FORBIDDEN, message: allowed.message || AUTH_MESSAGES.WRONG_AUDIENCE };
    }

    const tokens = issueTokens(user, sid);
    await session.update(
      {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        lastRefreshedAt: new Date(),
        expiresAt: expiryToDate(REFRESH_TOKEN_EXPIRY()),
      },
      { transaction }
    );
    return { ok: true, tokens: { ...tokens, sessionId: sid, deviceId: session.deviceId }, user };
  });
};

// ── LOGOUT / REVOKE ─────────────────────────────────────────────────────────

// Logout: deactivates ONLY the session matching this exact userId + sessionId + deviceId.
// Returns how many rows were ended (0 = no active session for that combination).
export const endSession = async ({ userId, sessionId, deviceId }, reason = SESSION_END_REASONS.LOGOUT, transaction) => {
  if (!userId || !sessionId || !deviceId) return 0;
  const [count] = await UserSession.update(
    { isActive: false, sessionEnd: new Date(), endReason: reason },
    { where: { userId, sessionId, deviceId, isActive: true }, transaction }
  );
  return count;
};

// Ends every active session of a user, optionally keeping one (e.g. the current device
// after a password change from inside the app)
export const endAllSessions = async (userId, reason, { exceptSessionId, transaction } = {}) => {
  const where = { userId, isActive: true };
  if (exceptSessionId) where.sessionId = { [Op.ne]: exceptSessionId };
  const [count] = await UserSession.update({ isActive: false, sessionEnd: new Date(), endReason: reason }, { where, transaction });
  return count;
};

// ── PASSWORD RESET (forgot password) ────────────────────────────────────────
//
//   POST /forgot-password      → requestPasswordReset()   (runs in the background)
//   GET  /check-password-link  → findValidResetLink(token, { countClick: true })
//   POST /update-pwd           → resetPasswordWithLink()  (one transaction, link row locked)
//   every hour                 → cleanupResetLinks()

export const resetLinkExpiryMinutes = () => Number(process.env.RESET_LINK_EXPIRY_MINUTES) || 30;
const resetLinksPerHour = () => Number(process.env.RESET_LINK_MAX_PER_HOUR) || 3;

// Where the email link opens:
//   admin → the web console's reset page   {UI_BASE_URL}/change-password?token=
//   app   → the shop's reset page          {APP_RESET_URL}?token=   (portal: http://localhost:3001/reset-password;
//                                          a mobile app could use a deep link here instead)
const resetLinkBase = (userType) =>
  userType === USER_TYPES.APP
    ? process.env.APP_RESET_URL || "glcrown://reset-password"
    : `${(process.env.UI_BASE_URL || "http://localhost:3000").replace(/\/$/, "")}/change-password`;

// Creates a link, or returns null when this account already asked for
// RESET_LINK_MAX_PER_HOUR links in the last hour (counted in the database, so it
// holds across IPs and server restarts).
export const createPasswordResetLink = async (user) => {
  const token = generateSecureToken(32); // 256 bits of randomness: can't be guessed or forged

  const created = await sequelize.transaction(async (transaction) => {
    const recent = await PasswordResetLink.count({
      where: { userId: user.id, createdAt: { [Op.gt]: new Date(Date.now() - 60 * 60_000) } },
      transaction,
    });
    if (recent >= resetLinksPerHour()) return false;

    // Only the newest link works: older unused links are switched off
    await PasswordResetLink.update({ isActive: false }, { where: { userId: user.id, isActive: true }, transaction });
    await PasswordResetLink.create(
      {
        userId: user.id,
        email: user.email,
        userType: user.userType,
        tokenHash: hashToken(token),
        validity: new Date(Date.now() + resetLinkExpiryMinutes() * 60_000),
        isActive: true,
      },
      { transaction }
    );
    return true;
  });
  if (!created) return null;

  return {
    link: `${resetLinkBase(user.userType)}?token=${token}`,
    // Admin links open the web console's own page: the console can open this path directly
    path: user.userType === USER_TYPES.APP ? null : `/change-password?token=${token}`,
    expiresInMinutes: resetLinkExpiryMinutes(),
  };
};

// SHOW_RESET_LINK=true → forgot-password answers WITH the link, so it can be opened
// straight from the screen (testing: no real mailbox needed). Never on in production.
export const showResetLinkOnScreen = () => process.env.SHOW_RESET_LINK === "true" && process.env.NODE_ENV !== "production";
export const resetLinksPerHourLimit = () => resetLinksPerHour();

// The forgot-password work. Returns what happened:
//   { status: "sent", link, path, expiresInMinutes } | { status: "no-account" } | { status: "limit" }
// Normally it runs in the background and the result is only logged, so the answer
// never reveals who is registered.
export const requestPasswordReset = async (email, userType) => {
  const user = await User.findOne({ where: { email, userType } });
  if (!user || !canUserLogin(user).ok) return { status: "no-account" }; // unknown / inactive

  const linkInfo = await createPasswordResetLink(user);
  if (!linkInfo) {
    console.warn(`[forgot-password] user #${user.id} hit the limit of ${resetLinksPerHour()} links per hour`);
    return { status: "limit" };
  }
  const mail = passwordResetEmail({ firstName: user.firstName, ...linkInfo });
  try {
    await sendEmail({ to: user.email, ...mail });
  } catch (err) {
    // The link exists and still works; only the email failed
    console.error(`[forgot-password] email to user #${user.id} failed:`, err?.message || err);
  }
  return { status: "sent", ...linkInfo };
};

const linkFailure = (reason) => {
  const msg = RESET_LINK_MESSAGES[reason];
  return { ok: false, reason, message: typeof msg === "function" ? msg(resetLinkExpiryMinutes()) : msg };
};

// Finds the link and says exactly why it can't be used, if it can't.
//   countClick → check-password-link: counts the open and applies the click limit
//   lock       → update-pwd: locks the row until the transaction ends, so two
//                submissions at the same moment can't both use the link
export const findValidResetLink = async (token, { countClick = false, userType, transaction } = {}) => {
  if (!token) return linkFailure(RESET_LINK_REASONS.INVALID);
  const link = await PasswordResetLink.findOne({
    where: { tokenHash: hashToken(token) },
    ...(transaction && { transaction, lock: transaction.LOCK.UPDATE }),
  });

  if (!link || (userType && link.userType !== userType)) return linkFailure(RESET_LINK_REASONS.INVALID);
  if (link.usedAt) return linkFailure(RESET_LINK_REASONS.USED);
  if (!link.isActive) return linkFailure(RESET_LINK_REASONS.REPLACED);
  if (link.validity <= new Date()) return linkFailure(RESET_LINK_REASONS.EXPIRED);
  if (countClick) {
    if (link.noOfClicks >= RESET_LINK_MAX_CLICKS) return linkFailure(RESET_LINK_REASONS.TOO_MANY_CLICKS);
    await link.increment("noOfClicks");
  }
  return { ok: true, link };
};

// Sets the new password. Everything happens in ONE transaction with the link row locked:
//   1. link still valid?                       → else 400 + reason
//   2. password meets the policy? confirmed?   → else 400 + field messages + rule results
//   3. different from the current password?    → else 400
//   4. save hash, burn the link, end every session of the user
// Returns { ok: true, user } or { ok: false, status, message, data }
export const resetPasswordWithLink = async ({ token, password, confirmPassword, userType }) =>
  sequelize.transaction(async (transaction) => {
    const found = await findValidResetLink(token, { userType, transaction });
    if (!found.ok) return { ok: false, status: 400, message: found.message, data: { reason: found.reason } };

    const user = await User.scope("withSecrets").findByPk(found.link.userId, { transaction });
    if (!canUserLogin(user).ok) {
      const invalid = linkFailure(RESET_LINK_REASONS.INVALID);
      return { ok: false, status: 400, message: invalid.message, data: { reason: invalid.reason } };
    }

    const strength = checkPasswordStrength(password);
    const fields = {};
    if (!strength.ok) fields.password = strength.message;
    if (password !== confirmPassword) fields.confirmPassword = "Passwords don't match";
    if (!fields.password && (await verifyPassword(password, user.password))) {
      fields.password = "Your new password must be different from your current password";
    }
    if (Object.keys(fields).length) {
      return {
        ok: false,
        status: 400,
        message: fields.password || fields.confirmPassword,
        data: { fields, passwordRules: strength.rules },
      };
    }

    await user.update(
      { password: await hashPassword(password), passwordChangeTime: new Date(), firstTimeLogin: false },
      { transaction }
    );
    await found.link.update({ usedAt: new Date(), isActive: false }, { transaction });
    await endAllSessions(user.id, SESSION_END_REASONS.PASSWORD_CHANGED, { transaction });
    return { ok: true, user };
  });

export const sendPasswordChangedEmail = async (user, { ipAddress } = {}) => {
  const mail = passwordChangedEmail({ firstName: user.firstName, changedAt: new Date(), ipAddress });
  await sendEmail({ to: user.email, ...mail });
};

// Deletes links whose expiry passed more than a day ago (used, replaced and expired
// links alike: every link has a validity). Runs at startup and then every hour.
export const cleanupResetLinks = async () =>
  PasswordResetLink.destroy({ where: { validity: { [Op.lt]: new Date(Date.now() - 24 * 60 * 60_000) } } });

// extraCleanups: other "delete old links" functions to run on the same schedule
// (server.js passes the customers' one)
export const startResetLinkCleanup = (extraCleanups = []) => {
  const run = () =>
    [cleanupResetLinks, ...extraCleanups].forEach((cleanup) =>
      cleanup()
        .then((count) => count && console.log(`[cleanup] removed ${count} old password reset link(s)`))
        .catch((err) => console.error("[cleanup] password reset links:", err.message))
    );
  run();
  setInterval(run, 60 * 60_000).unref();
};

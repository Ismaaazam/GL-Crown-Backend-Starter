// ─────────────────────────────────────────────────────────────────────────────
// customerAuthHelpers.js: SHOP CUSTOMER sessions + password reset links
// ─────────────────────────────────────────────────────────────────────────────
// Same design as the admin helpers (admin/auth/authHelpers.js), but on the customer
// tables: Customers, CustomerSessions, CustomerPasswordResetLinks. Admin Users and
// customers never share a session, a reset link or a token:
//   - customer access tokens carry userType "customer" (the central hook only accepts
//     them on /app/* routes, and looks their session up in CustomerSessions)
//   - a refresh token is matched to its session by sid in CustomerSessions only
// ─────────────────────────────────────────────────────────────────────────────

import crypto from "crypto";
import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import {
  ACCESS_TOKEN_EXPIRY,
  REFRESH_TOKEN_EXPIRY,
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
import { resetLinkExpiryMinutes } from "../../admin/auth/authHelpers.js";
import Customer from "../customers/customerModel.js";
import CustomerSession from "./customerSessionModel.js";
import CustomerResetLink from "./customerResetLinkModel.js";

export const CUSTOMER_ROLE_NAME = "Customer"; // shown in the activity log; customers have no admin role
const ACCOUNT_DISABLED = "Your account has been disabled. Please contact support.";

// ── Who may sign in ─────────────────────────────────────────────────────────

export const canCustomerLogin = (customer) => {
  if (!customer) return { ok: false, message: AUTH_MESSAGES.INVALID_CREDENTIALS };
  if (customer.status !== "active") return { ok: false, message: ACCOUNT_DISABLED };
  return { ok: true };
};

// Safe fields for the shop. Sent under the key "user" (the shop reads data.user).
export const toPublicCustomer = (customer) => ({
  id: customer.id,
  firstName: customer.firstName,
  lastName: customer.lastName ?? null,
  email: customer.email,
  phone: customer.phone ?? null,
  userType: USER_TYPES.CUSTOMER,
});

// ── Tokens ──────────────────────────────────────────────────────────────────

const issueTokens = (customer, sessionId) => ({
  accessToken: generateAccessToken({ userId: customer.id, sessionId, roleId: null, userType: USER_TYPES.CUSTOMER }),
  refreshToken: generateRefreshToken({ userId: customer.id, sessionId }),
  tokenType: "Bearer",
  accessTokenExpiresIn: ACCESS_TOKEN_EXPIRY(),
  refreshTokenExpiresIn: REFRESH_TOKEN_EXPIRY(),
});

// ── SIGN IN: new session (a re-login on the same device replaces the old one) ─

export const createCustomerSession = async (customer, meta) =>
  sequelize.transaction(async (transaction) => {
    await CustomerSession.update(
      { isActive: false, sessionEnd: new Date(), endReason: SESSION_END_REASONS.RELOGIN_SAME_DEVICE },
      { where: { customerId: customer.id, deviceId: meta.deviceId, isActive: true }, transaction }
    );
    const sessionId = crypto.randomUUID();
    const tokens = issueTokens(customer, sessionId);
    await CustomerSession.create(
      {
        sessionId,
        customerId: customer.id,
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
    await customer.update({ lastLoginAt: new Date() }, { transaction });
    return { ...tokens, sessionId, deviceId: meta.deviceId };
  });

// ── REFRESH: rotate (an older refresh token presented again revokes the session) ─
// Returns { ok: true, tokens, customer } or { ok: false, status, message }
export const rotateCustomerRefreshToken = async (refreshToken) => {
  const result = verifyRefreshToken(refreshToken);
  const ended = { ok: false, status: AUTH_STATUS.SESSION_ENDED, message: AUTH_MESSAGES.SESSION_ENDED };
  if (!result.valid) return ended;
  const { sid, userId } = result.payload;

  return sequelize.transaction(async (transaction) => {
    const session = await CustomerSession.findOne({
      where: { sessionId: sid, customerId: userId, isActive: true, expiresAt: { [Op.gt]: new Date() } },
      lock: transaction.LOCK.UPDATE,
      transaction,
    });
    if (!session) return ended;

    if (!safeEqualHash(hashToken(refreshToken), hashToken(session.refreshToken))) {
      await session.update({ isActive: false, sessionEnd: new Date(), endReason: SESSION_END_REASONS.TOKEN_REUSE }, { transaction });
      return ended;
    }

    const customer = await Customer.findByPk(userId, { transaction });
    const allowed = canCustomerLogin(customer);
    if (!allowed.ok) {
      await session.update({ isActive: false, sessionEnd: new Date(), endReason: SESSION_END_REASONS.ACCOUNT_INACTIVE }, { transaction });
      return { ok: false, status: AUTH_STATUS.FORBIDDEN, message: allowed.message };
    }

    const tokens = issueTokens(customer, sid);
    await session.update(
      {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken,
        lastRefreshedAt: new Date(),
        expiresAt: expiryToDate(REFRESH_TOKEN_EXPIRY()),
      },
      { transaction }
    );
    return { ok: true, tokens: { ...tokens, sessionId: sid, deviceId: session.deviceId }, customer };
  });
};

// ── Central hook lookup (jwtsecuirty.js): session + customer in one query ────
export const getActiveCustomerSession = async (sessionId) => {
  const rows = await sequelize.query(
    `SELECT s."sessionId", s."customerId", s."deviceId",
            c."id", c."firstName", c."lastName", c."email", c."phone", c."status"
     FROM "CustomerSessions" s
     JOIN "Customers" c ON c."id" = s."customerId"
     WHERE s."sessionId" = :sessionId AND s."isActive" = true AND s."expiresAt" > NOW()
     LIMIT 1;`,
    { replacements: { sessionId }, type: QueryTypes.SELECT }
  );
  return rows[0] ?? null;
};

// ── SIGN OUT ────────────────────────────────────────────────────────────────

export const endCustomerSession = async ({ customerId, sessionId, deviceId }, reason = SESSION_END_REASONS.LOGOUT) => {
  if (!customerId || !sessionId || !deviceId) return 0;
  const [count] = await CustomerSession.update(
    { isActive: false, sessionEnd: new Date(), endReason: reason },
    { where: { customerId, sessionId, deviceId, isActive: true } }
  );
  return count;
};

export const endAllCustomerSessions = async (customerId, reason, { exceptSessionId, transaction } = {}) => {
  const where = { customerId, isActive: true };
  if (exceptSessionId) where.sessionId = { [Op.ne]: exceptSessionId };
  const [count] = await CustomerSession.update({ isActive: false, sessionEnd: new Date(), endReason: reason }, { where, transaction });
  return count;
};

// ── PASSWORD RESET ──────────────────────────────────────────────────────────

const resetLinksPerHour = () => Number(process.env.RESET_LINK_MAX_PER_HOUR) || 3;
const resetLinkBase = () => process.env.APP_RESET_URL || "http://localhost:3001/reset-password"; // the shop's reset page

const createCustomerResetLink = async (customer) => {
  const token = generateSecureToken(32);
  const created = await sequelize.transaction(async (transaction) => {
    const recent = await CustomerResetLink.count({
      where: { customerId: customer.id, createdAt: { [Op.gt]: new Date(Date.now() - 60 * 60_000) } },
      transaction,
    });
    if (recent >= resetLinksPerHour()) return false;
    await CustomerResetLink.update({ isActive: false }, { where: { customerId: customer.id, isActive: true }, transaction });
    await CustomerResetLink.create(
      {
        customerId: customer.id,
        email: customer.email,
        tokenHash: hashToken(token),
        validity: new Date(Date.now() + resetLinkExpiryMinutes() * 60_000),
        isActive: true,
      },
      { transaction }
    );
    return true;
  });
  if (!created) return null;
  return { link: `${resetLinkBase()}?token=${token}`, path: null, expiresInMinutes: resetLinkExpiryMinutes() };
};

// { status: "sent", link, expiresInMinutes } | { status: "no-account" } | { status: "disabled" } | { status: "limit" }
export const requestCustomerPasswordReset = async (email) => {
  const customer = await Customer.findOne({ where: { email } });
  if (!customer) return { status: "no-account" };
  if (!canCustomerLogin(customer).ok) return { status: "disabled" };

  const linkInfo = await createCustomerResetLink(customer);
  if (!linkInfo) {
    console.warn(`[forgot-password] customer #${customer.id} hit the limit of ${resetLinksPerHour()} links per hour`);
    return { status: "limit" };
  }
  try {
    await sendEmail({ to: customer.email, ...passwordResetEmail({ firstName: customer.firstName, ...linkInfo }) });
  } catch (err) {
    console.error(`[forgot-password] email to customer #${customer.id} failed:`, err?.message || err);
  }
  return { status: "sent", ...linkInfo };
};

const linkFailure = (reason) => {
  const msg = RESET_LINK_MESSAGES[reason];
  return { ok: false, reason, message: typeof msg === "function" ? msg(resetLinkExpiryMinutes()) : msg };
};

export const findValidCustomerResetLink = async (token, { countClick = false, transaction } = {}) => {
  if (!token) return linkFailure(RESET_LINK_REASONS.INVALID);
  const link = await CustomerResetLink.findOne({
    where: { tokenHash: hashToken(token) },
    ...(transaction && { transaction, lock: transaction.LOCK.UPDATE }),
  });
  if (!link) return linkFailure(RESET_LINK_REASONS.INVALID);
  if (link.usedAt) return linkFailure(RESET_LINK_REASONS.USED);
  if (!link.isActive) return linkFailure(RESET_LINK_REASONS.REPLACED);
  if (link.validity <= new Date()) return linkFailure(RESET_LINK_REASONS.EXPIRED);
  if (countClick) {
    if (link.noOfClicks >= RESET_LINK_MAX_CLICKS) return linkFailure(RESET_LINK_REASONS.TOO_MANY_CLICKS);
    await link.increment("noOfClicks");
  }
  return { ok: true, link };
};

// One transaction, link row locked: check link → check password → save → burn link → sign out everywhere
export const resetCustomerPasswordWithLink = async ({ token, password, confirmPassword }) =>
  sequelize.transaction(async (transaction) => {
    const found = await findValidCustomerResetLink(token, { transaction });
    if (!found.ok) return { ok: false, status: 400, message: found.message, data: { reason: found.reason } };

    const customer = await Customer.scope("withSecrets").findByPk(found.link.customerId, { transaction });
    if (!canCustomerLogin(customer).ok) {
      const invalid = linkFailure(RESET_LINK_REASONS.INVALID);
      return { ok: false, status: 400, message: invalid.message, data: { reason: invalid.reason } };
    }

    const strength = checkPasswordStrength(password);
    const fields = {};
    if (!strength.ok) fields.password = strength.message;
    if (password !== confirmPassword) fields.confirmPassword = "Passwords don't match";
    if (!fields.password && (await verifyPassword(password, customer.password))) {
      fields.password = "Your new password must be different from your current password";
    }
    if (Object.keys(fields).length) {
      return { ok: false, status: 400, message: fields.password || fields.confirmPassword, data: { fields, passwordRules: strength.rules } };
    }

    await customer.update({ password: await hashPassword(password), passwordChangeTime: new Date() }, { transaction });
    await found.link.update({ usedAt: new Date(), isActive: false }, { transaction });
    await endAllCustomerSessions(customer.id, SESSION_END_REASONS.PASSWORD_CHANGED, { transaction });
    return { ok: true, customer };
  });

export const sendCustomerPasswordChangedEmail = async (customer, { ipAddress } = {}) =>
  sendEmail({ to: customer.email, ...passwordChangedEmail({ firstName: customer.firstName, changedAt: new Date(), ipAddress }) });

// Hourly with the admin cleanup: links whose expiry passed over a day ago
export const cleanupCustomerResetLinks = async () =>
  CustomerResetLink.destroy({ where: { validity: { [Op.lt]: new Date(Date.now() - 24 * 60 * 60_000) } } });

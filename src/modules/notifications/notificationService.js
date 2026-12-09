// ─────────────────────────────────────────────────────────────────────────────
// Notifications: create them, push them, and look after the push tokens
// ─────────────────────────────────────────────────────────────────────────────
//   notify([...], { transaction })              rows for specific people (+ push after commit)
//   notifyAdmins(permission, {...}, opts)       every active admin whose role has `permission`
//   registerPushToken / deactivatePushTokens    token lifecycle (see pushTokenModel.js)
//   startNotificationCleanup()                  idle tokens off, dead tokens and old rows deleted
//
// A notification is saved in the SAME transaction as the change it is about, so it exists
// only if the change does. The push goes out after the commit, in the background: a slow or
// failing Firebase never slows down or breaks the request.
// ─────────────────────────────────────────────────────────────────────────────
import { ago, isWithinLast, ms, now, seconds } from "../../utils/time.js";
import { Op, QueryTypes } from "sequelize";
import sequelize from "../../config/DBContext.js";
import { getPushMessaging } from "../../config/firebase.js";
import { runInBackground } from "../../utils/commonUtil.js";
import {
  NOTIFICATION_DEDUPE_HOURS,
  NOTIFICATION_TONES,
  PUSH_TOKEN_DELETE_DAYS,
  PUSH_TOKEN_TOUCH_HOURS,
  RECIPIENTS,
  notificationKeepDays,
  safeNotificationRoute,
  pushTokenIdleDays,
} from "../../utils/constants/notificationConstants.js";
import { PERMISSIONS, USER_TYPES } from "../../utils/constants/rbacConstants.js";
import Notification from "./notificationModel.js";
import PushToken from "./pushTokenModel.js";

const isAudience = (audience) => Object.values(RECIPIENTS).includes(audience);

// Firebase answers meaning "this token is dead, stop using it". invalid-argument counts only
// when it is about the token (it can also mean a bad message, which isn't the token's fault).
const DEAD_TOKEN_CODES = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);
const isDeadToken = (error) =>
  DEAD_TOKEN_CODES.has(error?.code) || (error?.code === "messaging/invalid-argument" && /registration token/i.test(error?.message ?? ""));

// The signed-in person (req.user) as a notification recipient / token owner. Strict: only an
// admin account is an admin owner and only a shop customer a customer owner (the routes
// already accept only their own audience's token; this never guesses a side).
const OWNER_TYPES = { [USER_TYPES.ADMIN]: RECIPIENTS.ADMIN, [USER_TYPES.CUSTOMER]: RECIPIENTS.CUSTOMER };
export const ownerOf = (user) => {
  const ownerType = OWNER_TYPES[user?.userType];
  if (!ownerType || !user.id) throw new Error(`Notifications: no owner for userType "${user?.userType}"`);
  return { ownerType, ownerId: user.id };
};

// ── Who gets it ─────────────────────────────────────────────────────────────

// Ids of active admin users whose (active) role grants EVERY permission in `permissions`
// (a name or a list). Always includes notifications.view: without the bell, no notifications.
export const adminsWithPermission = async (permissions, { transaction } = {}) => {
  const names = [...new Set([PERMISSIONS.NOTIFICATIONS_VIEW, ...[].concat(permissions)])];
  const rows = await sequelize.query(
    `SELECT u."id"
       FROM "Users" u
       JOIN "Roles" r            ON r."roleId" = u."roleId" AND r."isActive" = true
       JOIN "RolePermissions" rp ON rp."roleId" = u."roleId"
       JOIN "Permissions" p      ON p."permId" = rp."permId" AND p."name" IN (:names) AND p."isActive" = true
      WHERE u."isActive" = true AND u."status" = 'active' AND u."userType" = :admin
      GROUP BY u."id"
     HAVING COUNT(DISTINCT p."name") = :count`,
    { replacements: { names, count: names.length, admin: USER_TYPES.ADMIN }, type: QueryTypes.SELECT, transaction }
  );
  return rows.map((r) => r.id);
};

// ── Create ──────────────────────────────────────────────────────────────────

// items: [{ recipientType, recipientId, type, title, body, webRoute, mobRoute?, data?, groupKey? }]
// webRoute must be a page of the recipient's own app (NOTIFICATION_ROUTES), else it becomes home.
// A groupKey that is still UNREAD for that person from the last few hours is skipped,
// so e.g. "Low stock: Yoga Mat" isn't repeated every time a cart moves by one unit.
export const notify = async (items, { transaction } = {}) => {
  // Known audience only, and the click route locked to a page of THAT audience's own app
  let list = items
    .filter((n) => n && isAudience(n.recipientType))
    .map((n) => {
      const webRoute = safeNotificationRoute(n.recipientType, n.webRoute);
      if (webRoute !== n.webRoute) console.warn(`[notifications] route "${n.webRoute}" not allowed for ${n.recipientType} (${n.type}), using "${webRoute}"`);
      return { ...n, webRoute };
    });
  if (!list.length) return [];

  // Admins get notifications only while their role has the bell (notifications.view)
  if (list.some((n) => n.recipientType === RECIPIENTS.ADMIN)) {
    const withBell = new Set(await adminsWithPermission([], { transaction }));
    list = list.filter((n) => n.recipientType !== RECIPIENTS.ADMIN || withBell.has(n.recipientId));
    if (!list.length) return [];
  }

  const keys = [...new Set(list.map((n) => n.groupKey).filter(Boolean))];
  if (keys.length) {
    const recent = await Notification.findAll({
      attributes: ["recipientType", "recipientId", "groupKey"],
      where: { isRead: false, groupKey: { [Op.in]: keys }, createdAt: { [Op.gte]: ago(NOTIFICATION_DEDUPE_HOURS, "hours") } },
      raw: true,
      transaction,
    });
    const seen = new Set(recent.map((r) => `${r.recipientType}:${r.recipientId}:${r.groupKey}`));
    list = list.filter((n) => !n.groupKey || !seen.has(`${n.recipientType}:${n.recipientId}:${n.groupKey}`));
  }
  if (!list.length) return [];

  const rows = await Notification.bulkCreate(
    list.map((n) => ({ ...n, mobRoute: n.mobRoute ?? null, data: n.data ?? null, groupKey: n.groupKey ?? null })),
    { transaction, returning: true }
  );
  const push = () => runInBackground("push", () => sendPush(rows));
  if (transaction) transaction.afterCommit(push);
  else push();
  return rows;
};

// Every active admin allowed to see it (optionally not the admin who caused it)
export const notifyAdmins = async (permission, notification, { transaction, exceptUserId } = {}) => {
  const ids = (await adminsWithPermission(permission, { transaction })).filter((id) => id !== exceptUserId);
  return notify(
    ids.map((recipientId) => ({ ...notification, recipientType: RECIPIENTS.ADMIN, recipientId })),
    { transaction }
  );
};

// ── Withdraw / sync ─────────────────────────────────────────────────────────

// An alert that is no longer true (e.g. "Out of stock" after the units came back):
// its UNREAD rows are deleted (read ones stay as history). Returns the recipient ids
// whose bell changed.
export const withdrawNotifications = async (recipientType, groupKeys, { transaction } = {}) => {
  if (!groupKeys.length) return [];
  const where = { recipientType, isRead: false, groupKey: { [Op.in]: groupKeys } };
  const rows = await Notification.findAll({ attributes: ["recipientId"], where, raw: true, transaction });
  if (!rows.length) return [];
  await Notification.destroy({ where, transaction });
  return [...new Set(rows.map((r) => r.recipientId))];
};

// A silent push: no pop-up, no bell row. Open tabs of these people refresh their badge,
// their bell, and the page at `route` if they are on it. Sent after the commit.
export const pushSync = (recipientType, recipientIds, { route }, { transaction } = {}) => {
  const ids = [...new Set(recipientIds)];
  if (!ids.length || !isAudience(recipientType)) return;
  const send = () => runInBackground("push-sync", () => sendSync(recipientType, ids, safeNotificationRoute(recipientType, route)));
  if (transaction) transaction.afterCommit(send);
  else send();
};

const sendSync = async (recipientType, ids, route) => {
  const messaging = getPushMessaging();
  if (!messaging) return;
  const tokens = await deliverableTokens(ids.map((recipientId) => ({ recipientType, recipientId })));
  for (let i = 0; i < tokens.length; i += 500) {
    await messaging.sendEach(
      tokens.slice(i, i + 500).map((t) => ({
        token: t.token,
        data: { type: "sync", audience: recipientType, route },
        webpush: { headers: { Urgency: "normal", TTL: "300" } },
      }))
    );
  }
};

// ── Push ────────────────────────────────────────────────────────────────────

// Data-only web push: the page (foreground) or the service worker (background) shows it.
// FCM data values must all be strings.
const toMessage = (n, token) => ({
  token,
  data: {
    notificationId: String(n.id),
    type: n.type,
    title: n.title,
    body: n.body,
    audience: n.recipientType, // the other app's service worker drops it
    route: safeNotificationRoute(n.recipientType, n.webRoute),
    tone: NOTIFICATION_TONES[n.type] ?? "info",
  },
  webpush: { headers: { Urgency: "high", TTL: String(seconds(2, "days")) } },
});

// Active tokens of these recipients whose device still has an active session
// (a signed-out or expired device gets nothing), in ONE query.
const deliverableTokens = async (rows) => {
  const admins = [...new Set(rows.filter((r) => r.recipientType === RECIPIENTS.ADMIN).map((r) => r.recipientId))];
  const customers = [...new Set(rows.filter((r) => r.recipientType === RECIPIENTS.CUSTOMER).map((r) => r.recipientId))];
  const conditions = [];
  if (admins.length) {
    conditions.push(`(t."ownerType" = 'admin' AND t."ownerId" IN (:admins) AND EXISTS (
      SELECT 1 FROM "UserSessions" s WHERE s."userId" = t."ownerId" AND s."deviceId" = t."deviceId" AND s."isActive" = true))`);
  }
  if (customers.length) {
    conditions.push(`(t."ownerType" = 'customer' AND t."ownerId" IN (:customers) AND EXISTS (
      SELECT 1 FROM "CustomerSessions" s WHERE s."customerId" = t."ownerId" AND s."deviceId" = t."deviceId" AND s."isActive" = true))`);
  }
  if (!conditions.length) return [];
  return sequelize.query(
    `SELECT t."id", t."token", t."ownerType", t."ownerId" FROM "PushTokens" t WHERE t."isActive" = true AND (${conditions.join(" OR ")})`,
    { replacements: { admins, customers }, type: QueryTypes.SELECT }
  );
};

const sendPush = async (rows) => {
  const messaging = getPushMessaging();
  if (!messaging || !rows.length) return;

  const byOwner = new Map();
  for (const t of await deliverableTokens(rows)) {
    const key = `${t.ownerType}:${t.ownerId}`;
    byOwner.set(key, [...(byOwner.get(key) ?? []), t]);
  }

  const messages = [];
  const tokenIds = [];
  for (const n of rows) {
    for (const t of byOwner.get(`${n.recipientType}:${n.recipientId}`) ?? []) {
      messages.push(toMessage(n, t.token));
      tokenIds.push(t.id);
    }
  }

  const dead = new Set();
  for (let i = 0; i < messages.length; i += 500) {
    const result = await messaging.sendEach(messages.slice(i, i + 500));
    result.responses.forEach((r, j) => {
      if (!r.success && isDeadToken(r.error)) dead.add(tokenIds[i + j]);
    });
  }
  if (dead.size) {
    await PushToken.update(
      { isActive: false, deactivatedAt: now(), deactivatedReason: "rejected" },
      { where: { id: { [Op.in]: [...dead] } } }
    );
  }
};

// ── Push tokens ─────────────────────────────────────────────────────────────

// Called on every app start (and whenever Firebase hands the browser a new token).
// A token already active for this person and device, touched in the last day, costs
// one read and no write. Otherwise it is saved / moved to this person / re-activated,
// and this device's older token is switched off.
// Returns "unchanged" | "registered" | "refreshed" | "reactivated".
export const registerPushToken = async (user, { token, platform = "web", userAgent = null }) => {
  const { ownerType, ownerId } = ownerOf(user);
  const deviceId = user.deviceId ?? null;
  const at = now();

  const existing = await PushToken.findOne({ where: { token } });
  const sameOwner = existing && existing.ownerType === ownerType && existing.ownerId === ownerId && existing.deviceId === deviceId;
  if (sameOwner && existing.isActive && isWithinLast(existing.lastUsedAt, PUSH_TOKEN_TOUCH_HOURS, "hours")) return "unchanged";

  await sequelize.transaction(async (transaction) => {
    if (deviceId) {
      await PushToken.update(
        { isActive: false, deactivatedAt: at, deactivatedReason: "replaced" },
        { where: { ownerType, ownerId, deviceId, isActive: true, token: { [Op.ne]: token } }, transaction }
      );
    }
    await PushToken.upsert(
      {
        ownerType,
        ownerId,
        token,
        deviceId,
        platform,
        userAgent: userAgent ? String(userAgent).slice(0, 255) : null,
        isActive: true,
        lastUsedAt: at,
        deactivatedAt: null,
        deactivatedReason: null,
      },
      { conflictFields: ["token"], transaction }
    );
  });
  if (!existing) return "registered";
  return existing.isActive ? "refreshed" : "reactivated";
};

// Switch tokens off: this device (default), one token, or all of the person's devices
export const deactivatePushTokens = (user, { token, allDevices = false, reason = "signed-out", transaction } = {}) => {
  const { ownerType, ownerId } = ownerOf(user);
  const where = { ownerType, ownerId, isActive: true };
  if (token) where.token = token;
  else if (!allDevices) where.deviceId = user.deviceId ?? null;
  return PushToken.update({ isActive: false, deactivatedAt: now(), deactivatedReason: reason }, { where, transaction });
};

// ── Cleanup (every 6 hours, from server.js) ─────────────────────────────────
export const cleanupNotifications = async () => {
  const [idle] = await PushToken.update(
    { isActive: false, deactivatedAt: now(), deactivatedReason: "idle" },
    { where: { isActive: true, lastUsedAt: { [Op.lt]: ago(pushTokenIdleDays(), "days") } } }
  );
  const deadTokens = await PushToken.destroy({ where: { lastUsedAt: { [Op.lt]: ago(PUSH_TOKEN_DELETE_DAYS, "days") } } });
  const oldNotifications = await Notification.destroy({ where: { createdAt: { [Op.lt]: ago(notificationKeepDays(), "days") } } });
  return { idle, deadTokens, oldNotifications };
};

export const startNotificationCleanup = () => {
  const run = async () => {
    try {
      const { idle, deadTokens, oldNotifications } = await cleanupNotifications();
      if (idle || deadTokens || oldNotifications) {
        console.log(`[notifications] ${idle} idle token(s) switched off, ${deadTokens} dead token(s) and ${oldNotifications} old notification(s) deleted`);
      }
    } catch (err) {
      console.error("[notifications] cleanup failed:", err.message);
    }
  };
  getPushMessaging(); // say at start-up whether push is on
  run();
  setInterval(run, ms(6, "hours")).unref();
};

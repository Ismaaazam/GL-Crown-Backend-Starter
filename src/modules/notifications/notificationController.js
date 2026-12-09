// ─────────────────────────────────────────────────────────────────────────────
// The bell: one set of handlers for both audiences, mounted twice
//   /admin/notifications/...   admin console (admin token)
//   /app/notifications/...     shop portal  (customer token)
// The signed-in person only ever sees and changes their OWN notifications.
//
//   GET    /                  ?page=&limit=   list (newest first) + unread count
//   GET    /unread-count                      the badge
//   PUT    /:id/read                          read one
//   PUT    /read-all                          read all
//   DELETE /:id                               delete one
//   DELETE /                                  delete all
//   POST   /push-token        { token, platform }   register this browser for push
//   DELETE /push-token        { token }             stop push to this browser
// Every answer that changes something carries the new unreadCount, so the badge is exact.
// ─────────────────────────────────────────────────────────────────────────────
import { now, relativeLabel } from "../../utils/time.js";
import { sendFailure, sendSuccess } from "../../utils/commonUtil.js";
import { NOTIFICATION_TONES, safeNotificationRoute } from "../../utils/constants/notificationConstants.js";
import { pageInfo, readPaging } from "../admin/common/accessHelpers.js";
import Notification from "./notificationModel.js";
import { deactivatePushTokens, ownerOf, registerPushToken } from "./notificationService.js";

const NOT_FOUND = "This notification no longer exists";

// WHERE for the signed-in person's notifications
const mine = (req, extra = {}) => {
  const { ownerType, ownerId } = ownerOf(req.user);
  return { recipientType: ownerType, recipientId: ownerId, ...extra };
};

const unreadCount = (req) => Notification.count({ where: mine(req, { isRead: false }) });
const badge = (count) => ({ unreadCount: count, unreadLabel: count > 99 ? "99+" : String(count) });

const toPublic = (n) => ({
  id: n.id,
  type: n.type,
  tone: NOTIFICATION_TONES[n.type] ?? "info",
  title: n.title,
  body: n.body,
  route: safeNotificationRoute(n.recipientType, n.webRoute), // where a click goes: always a page of this app
  mobRoute: n.mobRoute,
  data: n.data ?? {},
  isRead: n.isRead,
  createdAt: n.createdAt,
  timeLabel: relativeLabel(n.createdAt), // "Just now", "5 min ago", "Yesterday", "Dec 3"
});

// ── GET / ───────────────────────────────────────────────────────────────────
export const listNotifications = async (req, reply) => {
  const paging = readPaging({ limit: 20, ...req.query });
  const [{ rows, count }, unread] = await Promise.all([
    Notification.findAndCountAll({ where: mine(req), order: [["createdAt", "DESC"], ["id", "DESC"]], limit: paging.limit, offset: paging.offset }),
    unreadCount(req),
  ]);
  return sendSuccess(reply, "Notifications loaded", {
    title: "Notifications",
    items: rows.map(toPublic),
    pagination: pageInfo(paging, count),
    ...badge(unread),
    emptyMessage: "You're all caught up. New notifications will show up here.",
    labels: {
      readAll: "Mark all as read",
      deleteAll: "Clear all",
      delete: "Delete",
      markRead: "Mark as read",
      enablePush: "Turn on desktop alerts",
      pushBlocked: "Desktop alerts are blocked for this site. Allow notifications in your browser's site settings to get them.",
    },
  });
};

// ── GET /unread-count ───────────────────────────────────────────────────────
export const getUnreadCount = async (req, reply) => sendSuccess(reply, "Unread count", badge(await unreadCount(req)));

// ── PUT /:id/read ───────────────────────────────────────────────────────────
export const readOne = async (req, reply) => {
  const [count] = await Notification.update({ isRead: true, readAt: now() }, { where: mine(req, { id: req.params.id, isRead: false }) });
  if (!count && !(await Notification.count({ where: mine(req, { id: req.params.id }) }))) return sendFailure(reply, 404, NOT_FOUND);
  return sendSuccess(reply, "Marked as read", { id: req.params.id, ...badge(await unreadCount(req)) });
};

// ── PUT /read-all ───────────────────────────────────────────────────────────
export const readAll = async (req, reply) => {
  const [count] = await Notification.update({ isRead: true, readAt: now() }, { where: mine(req, { isRead: false }) });
  return sendSuccess(reply, count ? `${count} ${count === 1 ? "notification" : "notifications"} marked as read` : "Everything was already read", badge(0));
};

// ── DELETE /:id ─────────────────────────────────────────────────────────────
export const deleteOne = async (req, reply) => {
  const count = await Notification.destroy({ where: mine(req, { id: req.params.id }) });
  if (!count) return sendFailure(reply, 404, NOT_FOUND);
  return sendSuccess(reply, "Notification deleted", { id: req.params.id, ...badge(await unreadCount(req)) });
};

// ── DELETE / ────────────────────────────────────────────────────────────────
export const deleteAll = async (req, reply) => {
  const count = await Notification.destroy({ where: mine(req) });
  return sendSuccess(reply, count ? `${count} ${count === 1 ? "notification" : "notifications"} cleared` : "Nothing to clear", badge(0));
};

// ── POST /push-token ────────────────────────────────────────────────────────
export const savePushToken = async (req, reply) => {
  const status = await registerPushToken(req.user, {
    token: req.body.token,
    platform: req.body.platform,
    userAgent: req.headers["user-agent"],
  });
  return sendSuccess(reply, "Push notifications are on for this browser", { status });
};

// ── DELETE /push-token ──────────────────────────────────────────────────────
export const removePushToken = async (req, reply) => {
  await deactivatePushTokens(req.user, { token: req.body.token, reason: "turned-off" });
  return sendSuccess(reply, "Push notifications are off for this browser");
};


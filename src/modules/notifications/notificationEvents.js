// ─────────────────────────────────────────────────────────────────────────────
// What gets notified: one function per important event, called from the code that
// makes the change (inside its transaction, so a notification exists only if the
// change was saved). Titles, texts and routes are all written here.
//
//   Event                          Who                                   Click opens
//   ─────────────────────────────  ────────────────────────────────────  ─────────────────────────────
//   Order paid (placed)            the shopper                           portal /orders?placed=GLC-…
//                                  admins with notifications.orders      console /activity?tag=sale
//   Free stock fell to low / 0     admins with notifications.stock       console /inventory?level=low|out
//
//   An admin gets NOTHING without notifications.view (the bell). The notification
//   permissions are granted only by the Super Admin (Roles & Permissions).
//   Order not paid in time         the shopper                           portal /orders
//   Account created for you        the new admin user                    console /account/profile
//   Your account was changed       that admin user (not when self-edit)  console /account/profile
//   Your role's permissions changed every admin user with that role      console /account/profile
//   Password changed / reset       that person                           console /account/profile · portal /orders
//   New shop account               the shopper                           portal /
// ─────────────────────────────────────────────────────────────────────────────
import { formatPrice } from "../../utils/commonUtil.js";
import { NOTIFICATION_TYPES as T, RECIPIENTS } from "../../utils/constants/notificationConstants.js";
import { PERMISSIONS } from "../../utils/constants/rbacConstants.js";
import { adminsWithPermission, notify, notifyAdmins, pushSync, withdrawNotifications } from "./notificationService.js";

// Same as products' LOW_STOCK_THRESHOLD (kept here to avoid an import cycle with productController)
const LOW_STOCK = 5;

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const toAdmin = (recipientId, n) => ({ ...n, recipientType: RECIPIENTS.ADMIN, recipientId });
const toCustomer = (recipientId, n) => ({ ...n, recipientType: RECIPIENTS.CUSTOMER, recipientId });

// ── Orders ──────────────────────────────────────────────────────────────────
export const onOrderPlaced = async ({ order, customerId, customerName, itemCount, total }, { transaction }) => {
  const data = { orderId: order.id, orderNumber: order.orderNumber };
  const amount = formatPrice(total);
  await notify(
    [
      toCustomer(customerId, {
        type: T.ORDER_CONFIRMED,
        title: `Order ${order.orderNumber} placed`,
        body: `${plural(itemCount, "item", "items")} for ${amount}. Thank you for shopping with GL Crown!`,
        webRoute: `/orders?placed=${encodeURIComponent(order.orderNumber)}`,
        mobRoute: `orders/${order.id}`,
        data,
      }),
    ],
    { transaction }
  );
  await notifyAdmins(
    [PERMISSIONS.NOTIFICATIONS_ORDERS, PERMISSIONS.ACTIVITY_VIEW],
    {
      type: T.ORDER_PLACED,
      title: `New order ${order.orderNumber}`,
      body: `${customerName} ordered ${plural(itemCount, "item", "items")} for ${amount}.`,
      webRoute: "/activity?tag=sale",
      data,
    },
    { transaction }
  );
};

// ── Stock ───────────────────────────────────────────────────────────────────
// changes: [{ product, before, after }]: a fall INTO low / out alerts the admins; a rise
// back OUT of it withdraws that unread alert; any change refreshes open Inventory pages
export const onStockChanged = async (changes, { transaction, exceptUserId } = {}) => {
  const alerts = [];
  for (const { product, before, after } of changes) {
    const data = { productId: product.id, sku: product.sku, stock: after };
    if (after <= 0 && before > 0) {
      alerts.push({
        type: T.STOCK_OUT,
        title: `Out of stock: ${product.name}`,
        body: `No units of ${product.sku} are left to sell. Restock it from Inventory.`,
        webRoute: "/inventory?level=out",
        groupKey: `stock.out:${product.id}`,
        data,
      });
    } else if (after > 0 && after <= LOW_STOCK && before > LOW_STOCK) {
      alerts.push({
        type: T.STOCK_LOW,
        title: `Low stock: ${product.name}`,
        body: `Only ${after} of ${product.sku} left to sell.`,
        webRoute: "/inventory?level=low",
        groupKey: `stock.low:${product.id}`,
        data,
      });
    }
  }
  // Stock came back (a cart gave its units back, a hold ran out, a restock): the unread
  // "Out of stock" / "Low stock" alert is no longer true, so it is withdrawn
  const resolved = [];
  for (const { product, before, after } of changes) {
    if (after > 0 && before <= 0) resolved.push(`stock.out:${product.id}`);
    if (after > LOW_STOCK && before <= LOW_STOCK) resolved.push(`stock.low:${product.id}`);
  }
  if (!changes.some((c) => c.after !== c.before)) return;

  const withdrawnFrom = await withdrawNotifications(RECIPIENTS.ADMIN, resolved, { transaction });
  let alerted = new Set();
  if (alerts.length) {
    const admins = (await adminsWithPermission([PERMISSIONS.NOTIFICATIONS_STOCK, PERMISSIONS.INVENTORY_VIEW], { transaction })).filter((id) => id !== exceptUserId);
    const rows = await notify(admins.flatMap((id) => alerts.map((a) => toAdmin(id, a))), { transaction });
    alerted = new Set(rows.map((r) => r.recipientId)); // their alert push already refreshes the page
  }
  // Every stock change (a cart added or removed units, a hold ran out): a silent refresh,
  // so an open Inventory page (and the bell, when an alert was withdrawn) shows it at once.
  // Not for the admin who made the change: their own screen already shows it.
  const viewers = await adminsWithPermission(PERMISSIONS.INVENTORY_VIEW, { transaction });
  const toSync = [...viewers, ...withdrawnFrom].filter((id) => id !== exceptUserId && !alerted.has(id));
  pushSync(RECIPIENTS.ADMIN, toSync, { route: "/inventory" }, { transaction });
};

// ── Admin accounts ──────────────────────────────────────────────────────────
export const onAdminAccountCreated = (userId, { roleName, byName }, { transaction }) =>
  notify(
    [
      toAdmin(userId, {
        type: T.ACCOUNT_CREATED,
        title: "Welcome to GL Crown",
        body: `${byName} created your account with the role "${roleName}".`,
        webRoute: "/account/profile",
      }),
    ],
    { transaction }
  );

export const onAdminAccountUpdated = (userId, { what, byName }, { transaction }) =>
  notify(
    [
      toAdmin(userId, {
        type: T.ACCOUNT_UPDATED,
        title: "Your account was updated",
        body: `${byName} changed your ${what}.`,
        webRoute: "/account/profile",
      }),
    ],
    { transaction }
  );

export const onRoleAccessChanged = (userIds, { roleName, added, removed }, { transaction }) => {
  const parts = [];
  if (added.length) parts.push(`you can now: ${added.join(", ")}`);
  if (removed.length) parts.push(`you can no longer: ${removed.join(", ")}`);
  return notify(
    userIds.map((id) =>
      toAdmin(id, {
        type: T.ACCESS_CHANGED,
        title: "Your access changed",
        body: `The "${roleName}" role was updated: ${parts.join("; ")}.`,
        webRoute: "/account/profile",
      })
    ),
    { transaction }
  );
};

// ── Both ────────────────────────────────────────────────────────────────────
// recipientType: RECIPIENTS.ADMIN | RECIPIENTS.CUSTOMER;  how: "changed" | "reset"
export const onPasswordChanged = (recipientType, recipientId, how, { transaction } = {}) =>
  notify(
    [
      {
        recipientType,
        recipientId,
        type: T.PASSWORD_CHANGED,
        title: how === "reset" ? "Your password was reset" : "Your password was changed",
        body:
          how === "reset"
            ? "Every device was signed out. If this wasn't you, reset your password again straight away."
            : "Every other device was signed out. If this wasn't you, change your password now.",
        webRoute: recipientType === RECIPIENTS.ADMIN ? "/account/profile" : "/orders",
        mobRoute: "account",
      },
    ],
    { transaction }
  );

export const onCustomerSignup = (customer) =>
  notify([
    toCustomer(customer.id, {
      type: T.WELCOME,
      title: `Welcome to GL Crown, ${customer.firstName}!`,
      body: "Your account is ready. Your cart, orders and notifications now follow you on every device.",
      webRoute: "/",
      mobRoute: "home",
    }),
  ]);

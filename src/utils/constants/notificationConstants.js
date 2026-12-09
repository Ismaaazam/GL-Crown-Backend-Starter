// ─────────────────────────────────────────────────────────────────────────────
// Notifications: who gets what, and where a click takes them
// ─────────────────────────────────────────────────────────────────────────────
// Every notification row stores its own routes:
//   webRoute  the page a click opens: an admin console path for admins, a portal path for shoppers
//   mobRoute  the same place in a mobile app (a deep-link name), for when one exists
// ─────────────────────────────────────────────────────────────────────────────

// Who a notification belongs to (Notifications.recipientType, PushTokens.ownerType)
export const RECIPIENTS = {
  ADMIN: "admin", // Users (admin console)
  CUSTOMER: "customer", // Customers (shop portal)
};

export const NOTIFICATION_TYPES = {
  // ── Admin console ──
  ORDER_PLACED: "order.placed", // a shopper placed an order        → admins with notifications.orders
  STOCK_LOW: "stock.low", // free stock fell to the low level         → admins with notifications.stock
  STOCK_OUT: "stock.out", // free stock reached 0                     → admins with notifications.stock
  ACCOUNT_CREATED: "account.created", // an admin created your account
  ACCOUNT_UPDATED: "account.updated", // your role / details / status were changed by someone else
  ACCESS_CHANGED: "access.changed", // your role's permissions changed

  // ── Shop portal ──
  ORDER_CONFIRMED: "order.confirmed", // your order was placed
  CART_RELEASED: "cart.released", // (old rows) your cart's hold ran out, items released
  ORDER_EXPIRED: "order.expired", // you didn't pay in time: the order closed, its items were released
  CART_UNAVAILABLE: "cart.unavailable", // a product in your cart left the shop
  WELCOME: "account.welcome", // new shop account

  // ── Both ──
  PASSWORD_CHANGED: "security.password", // your password was changed or reset
};

// Icon + colour family per type (the frontends map a tone to their own colours)
export const NOTIFICATION_TONES = {
  "order.placed": "success",
  "order.confirmed": "success",
  "stock.low": "warning",
  "stock.out": "danger",
  "cart.released": "warning",
  "order.expired": "warning",
  "cart.unavailable": "warning",
  "account.created": "info",
  "account.updated": "info",
  "access.changed": "info",
  "account.welcome": "info",
  "security.password": "danger",
};

// ── Where a click may go: an allowlist per audience ───────────────────────────
// A route is only ever a path INSIDE the recipient's own app ("/cart", "/orders?placed=…"),
// never a full URL, never the other app. Anything else is replaced by that app's home
// page, when saved AND again when served or pushed, so a notification can never send a
// shopper into the admin console, an admin into the shop, or anyone to another site.
export const NOTIFICATION_ROUTES = {
  admin: { home: "/dashboard", paths: ["/dashboard", "/activity", "/inventory", "/account/profile"] },
  customer: { home: "/", paths: ["/", "/orders", "/cart"] },
};

// "/inventory?level=low" → kept for an admin; "https://x", "//x", "/\\x", "/cart" for an admin → home.
// Returns null when the audience itself is unknown.
export const safeNotificationRoute = (audience, route) => {
  const rules = NOTIFICATION_ROUTES[audience];
  if (!rules) return null;
  if (typeof route !== "string" || route.length > 500) return rules.home;
  // A plain path only: starts with exactly one "/", no backslash, no control characters / spaces
  if (!/^\/(?![/\\])[^\\\s\x00-\x1f\x7f]*$/.test(route)) return rules.home;
  const url = new URL(route, "http://glcrown.invalid");
  if (url.origin !== "http://glcrown.invalid" || url.hash) return rules.home;
  return rules.paths.includes(url.pathname) ? `${url.pathname}${url.search}` : rules.home;
};

// Settings (overridable in .env)
export const pushTokenIdleDays = () => Number(process.env.PUSH_TOKEN_IDLE_DAYS) || 30; // unused this long → inactive
export const PUSH_TOKEN_DELETE_DAYS = 270; // FCM itself drops a token unused for 270 days
export const PUSH_TOKEN_TOUCH_HOURS = 24; // re-registering a fresh token writes at most once per day
export const notificationKeepDays = () => Number(process.env.NOTIFICATION_KEEP_DAYS) || 90;
export const NOTIFICATION_DEDUPE_HOURS = 6; // same groupKey, still unread, this recent → not sent again

// ─────────────────────────────────────────────────────────────────────────────
// accessRules.js: THE ONE PLACE where route access is defined
// ─────────────────────────────────────────────────────────────────────────────
// Routes files only declare  method + path + schema + handler. They carry no auth config.
// The preValidation hook in jwtsecuirty.js reads these rules for every request.
//
// Route keys are  "<METHOD> <path>"  where <path> is the route PATTERN without BASEPATH,
// e.g.  "POST /admin/auth/admin-login",  "DELETE /admin/users/delete/:id".
// Routes outside BASEPATH (like /health) are written as-is.
//
// Defaults (deny by default):
//   - a route NOT listed in PUBLIC_ROUTES needs a valid access token + active session
//   - /admin/* routes accept only admin accounts, /app/* only shop customers (AUDIENCES)
//   - a route listed in ROUTE_PERMISSIONS also needs EVERY listed permission on the user's role
//
// A key that matches no registered route stops the server at startup, so a typo
// can't silently leave a route unprotected or misconfigured.
// ─────────────────────────────────────────────────────────────────────────────

import { PERMISSIONS as P, USER_TYPES } from "../constants/rbacConstants.js";

// ── 1. Public routes: no access token needed ───────────────────────────────
export const PUBLIC_ROUTES = [
  // Utility
  "GET /health",
  "GET /api/health",
  "GET /jobs/run", // scheduled jobs on demand (Vercel Cron): guarded by the CRON_SECRET bearer token, not a user token
  "GET /static/ping",
  "GET /static/products/:file", // product pictures (public/products/): <img> tags can't send a token
  "GET /static/push-config", // Firebase web config + VAPID key (public by design), needed before sign-in state is known

  // Product portal (public shop, read-only, active products only)
  "GET /portal/products",
  "GET /portal/products/by-category",
  "GET /portal/products/:id",
  "POST /portal/cart/preview", // guest cart check (nothing saved). The saved cart is /app/cart/* (app sign-in required)

  // Admin auth
  "POST /admin/auth/admin-login",
  "POST /admin/auth/refresh-token",
  "POST /admin/auth/forgot-password",
  "GET /admin/auth/check-password-link",
  "POST /admin/auth/update-pwd",

  // App auth
  "POST /app/app-auth/signup",
  "POST /app/app-auth/app-login",
  "GET /app/app-auth/google-config", // shop Google sign-in: on/off + its client id (public by design)
  "POST /app/app-auth/google", // Sign in / sign up with Google
  "POST /app/app-auth/refresh-token",
  "POST /app/app-auth/forgot-password",
  "GET /app/app-auth/check-password-link",
  "POST /app/app-auth/update-pwd",
];

// ── 1b. Routes that still accept an EXPIRED (but genuine) access token ──────
// Logout must always work: if the 15-minute access token ran out, the user can still
// end the session. The token must still decrypt, be correctly signed and point to an
// ACTIVE session for this user; only its expiry time is ignored. Ending a session only
// takes access away, so this can't be used to gain anything.
export const EXPIRED_TOKEN_ROUTES = [
  "POST /admin/auth/logout",
  "POST /app/app-auth/logout",
];

// ── 2. Audience: which userType each part of the API serves ─────────────────
// Also tells the shared auth handlers (login, refresh, reset...) which accounts to look up:
// they read it from request.audience.
export const AUDIENCES = [
  { prefix: "/admin/", userType: USER_TYPES.ADMIN },
  { prefix: "/app/", userType: USER_TYPES.CUSTOMER }, // shop customers (Customers table), never admin Users
];

// ── 3. Permissions: the user's role must hold ALL listed permission names ──
// Checked against the DB on every request, so revoking a permission works at once.
// Finer rules that depend on WHO is targeted (e.g. only a Super Admin may edit a Super
// Admin, nobody edits their own role) live in the controllers of those modules.
export const ROUTE_PERMISSIONS = {
  // Dashboard
  "GET /admin/dashboard/summary": [P.DASHBOARD_VIEW],

  // Users
  "GET /admin/users": [P.USERS_VIEW],
  "GET /admin/users/:id": [P.USERS_VIEW],
  "POST /admin/users": [P.USERS_CREATE],
  "PUT /admin/users/:id": [P.USERS_UPDATE],
  "DELETE /admin/users/:id": [P.USERS_DELETE],

  // Roles & permissions
  "GET /admin/roles": [P.ROLES_VIEW],
  "POST /admin/roles": [P.ROLES_CREATE],
  "PUT /admin/roles/:id": [P.ROLES_UPDATE],
  "DELETE /admin/roles/:id": [P.ROLES_DELETE],
  "GET /admin/roles/:id/permissions": [P.ROLES_VIEW, P.PERMISSIONS_VIEW],
  "PUT /admin/roles/:id/permissions": [P.PERMISSIONS_ASSIGN],

  // Products
  "GET /admin/products": [P.PRODUCTS_VIEW],
  "GET /admin/products/:id": [P.PRODUCTS_VIEW],
  "POST /admin/products": [P.PRODUCTS_CREATE],
  "PUT /admin/products/:id": [P.PRODUCTS_UPDATE],
  "DELETE /admin/products/:id": [P.PRODUCTS_DELETE],

  // Categories
  "GET /admin/categories": [P.CATEGORIES_VIEW],
  "POST /admin/categories": [P.CATEGORIES_CREATE],
  "PUT /admin/categories/:id": [P.CATEGORIES_UPDATE],
  "DELETE /admin/categories/:id": [P.CATEGORIES_DELETE],

  // Inventory
  "GET /admin/inventory": [P.INVENTORY_VIEW],
  "GET /admin/inventory/units": [P.INVENTORY_VIEW],
  "POST /admin/inventory/units/delete": [P.INVENTORY_DELETE],
  "GET /admin/inventory/batches": [P.INVENTORY_VIEW],
  "GET /admin/inventory/batches/template": [P.INVENTORY_UPDATE],
  "POST /admin/inventory/batches/import": [P.INVENTORY_UPDATE],
  "GET /admin/inventory/batches/:id": [P.INVENTORY_VIEW],
  "POST /admin/inventory/batches/:id/delete": [P.INVENTORY_DELETE],

  // Activity log
  "GET /admin/activity": [P.ACTIVITY_VIEW],

  // Notifications (the bell). Shoppers' /app/notifications need no permission.
  "GET /admin/notifications": [P.NOTIFICATIONS_VIEW],
  "GET /admin/notifications/unread-count": [P.NOTIFICATIONS_VIEW],
  "PUT /admin/notifications/read-all": [P.NOTIFICATIONS_VIEW],
  "PUT /admin/notifications/:id/read": [P.NOTIFICATIONS_VIEW],
  "DELETE /admin/notifications": [P.NOTIFICATIONS_VIEW],
  "DELETE /admin/notifications/:id": [P.NOTIFICATIONS_VIEW],
  "POST /admin/notifications/push-token": [P.NOTIFICATIONS_VIEW],
  "DELETE /admin/notifications/push-token": [P.NOTIFICATIONS_VIEW],
};

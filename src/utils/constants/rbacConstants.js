// RBAC constants: role and permission names used in code.
// Route guards should reference these instead of typing strings, e.g.
//   ROUTE_PERMISSIONS in src/utils/secuirty/accessRules.js: "POST /admin/users/add": [PERMISSIONS.USERS_CREATE]

export const ROLES = {
  SUPER_ADMIN: "Super Admin",
  ADMIN: "Admin",
  USER: "User",
};

export const USER_TYPES = {
  ADMIN: "admin",
  APP: "app", // admin-console roles of type "app" (legacy; shoppers now live in Customers)
  CUSTOMER: "customer", // shop accounts (Customers table): the only accounts the /app routes serve
};

// Permission name format: "<module>.<action>"
export const PERMISSIONS = {
  DASHBOARD_VIEW: "dashboard.view", // menu item: isRender + isRoot (top-level sidebar entry)
  USERS_VIEW: "users.view",
  USERS_CREATE: "users.create",
  USERS_UPDATE: "users.update",
  USERS_DELETE: "users.delete",
  ROLES_VIEW: "roles.view",
  ROLES_CREATE: "roles.create",
  ROLES_UPDATE: "roles.update",
  ROLES_DELETE: "roles.delete",
  PERMISSIONS_VIEW: "permissions.view",
  PERMISSIONS_ASSIGN: "permissions.assign",
  PRODUCTS_VIEW: "products.view",
  PRODUCTS_CREATE: "products.create",
  PRODUCTS_UPDATE: "products.update",
  PRODUCTS_DELETE: "products.delete",
  CATEGORIES_VIEW: "categories.view",
  CATEGORIES_CREATE: "categories.create",
  CATEGORIES_UPDATE: "categories.update",
  CATEGORIES_DELETE: "categories.delete",
  INVENTORY_VIEW: "inventory.view",
  INVENTORY_UPDATE: "inventory.update", // import batches (Excel of serial-numbered units)
  INVENTORY_DELETE: "inventory.delete", // mark units deleted, with a reason
  ACTIVITY_VIEW: "activity.view",
  // Notifications (only the Super Admin grants or removes these: SUPER_ADMIN_ONLY_PERMISSIONS)
  NOTIFICATIONS_VIEW: "notifications.view", // the bell: own notifications, account & security notices, desktop alerts
  NOTIFICATIONS_ORDERS: "notifications.orders", // new-order alerts
  NOTIFICATIONS_STOCK: "notifications.stock", // low / out-of-stock alerts
};

// Permissions only the Super Admin may grant or remove (Roles & Permissions screen).
// Others who hold them still can't change them on any role.
export const SUPER_ADMIN_ONLY_PERMISSIONS = new Set([
  PERMISSIONS.NOTIFICATIONS_VIEW,
  PERMISSIONS.NOTIFICATIONS_ORDERS,
  PERMISSIONS.NOTIFICATIONS_STOCK,
]);

// Titles of the permission groups on the Roles & Permissions screen (one group per module).
// The order here is the order the groups are shown in.
export const MODULE_TITLES = {
  dashboard: "Dashboard",
  users: "Users",
  roles: "Roles",
  permissions: "Permissions",
  products: "Products",
  categories: "Categories",
  inventory: "Inventory",
  activity: "Activity log",
  notifications: "Notifications",
};

// A permission that is useless without another one (e.g. "create users" without
// "view users" has no screen to use it on). When permissions are assigned to a role,
// the backend adds these automatically. Every "<module>.<action>" also needs "<module>.view".
export const PERMISSION_DEPENDENCIES = {
  [PERMISSIONS.PERMISSIONS_VIEW]: [PERMISSIONS.ROLES_VIEW], // the matrix lives on the Roles page
  [PERMISSIONS.PERMISSIONS_ASSIGN]: [PERMISSIONS.PERMISSIONS_VIEW, PERMISSIONS.ROLES_VIEW],
  // An alert opens a page: the role must be able to see that page
  [PERMISSIONS.NOTIFICATIONS_ORDERS]: [PERMISSIONS.ACTIVITY_VIEW], // opens the Activity log (sales)
  [PERMISSIONS.NOTIFICATIONS_STOCK]: [PERMISSIONS.INVENTORY_VIEW], // opens Inventory (low / out)
};

export const requiredPermissionsFor = (name) => {
  const [module, action] = name.split(".");
  const needs = new Set(PERMISSION_DEPENDENCIES[name] || []);
  if (action !== "view" && Object.values(PERMISSIONS).includes(`${module}.view`)) needs.add(`${module}.view`);
  for (const dep of [...needs]) for (const sub of requiredPermissionsFor(dep)) needs.add(sub);
  return [...needs];
};

// Permission kinds:
//   "menu"   → rendered in the admin sidebar (see auth.helperfunctions.js processMenu)
//   "action" → an API ability checked via ROUTE_PERMISSIONS (accessRules.js), not rendered
export const PERM_TYPES = {
  MENU: "menu",
  ACTION: "action",
};

// Sort helper: modules in MODULE_TITLES order
export const moduleOrder = (module) => {
  const i = Object.keys(MODULE_TITLES).indexOf(module);
  return i === -1 ? 999 : i;
};

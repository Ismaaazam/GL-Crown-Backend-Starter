import sequelize from "../../../config/DBContext.js";
import { PERM_TYPES, PERMISSIONS, ROLES, USER_TYPES } from "../../../utils/constants/rbacConstants.js";
import Role from "./roleModel.js";
import Permission from "./permissionModel.js";
import RolePermission from "./rolePermissionModel.js";

// ─────────────────────────────────────────────────────────────────────────────
// Base RBAC data, applied on every startup (DB_SEED=true). Safe to re-run:
//   - roles are matched by name and never changed once they exist
//   - permissions are matched by name; their DEFINITION (label, menu placement) is kept
//     in step with this file, because the code owns what a permission means
//   - default grants are given only when a permission is NEW, so a grant removed on the
//     Roles & Permissions screen is never added back by a restart
//   - Super Admin always holds every permission
// ─────────────────────────────────────────────────────────────────────────────

const DEFAULT_ROLES = [
  { name: ROLES.SUPER_ADMIN, roleType: USER_TYPES.ADMIN, isVisiable: false }, // gets every permission
  { name: ROLES.ADMIN, roleType: USER_TYPES.ADMIN, isVisiable: true },
  { name: ROLES.USER, roleType: USER_TYPES.APP, isVisiable: true },
];

const PERMISSION_LABELS = {
  [PERMISSIONS.DASHBOARD_VIEW]: "Dashboard",
  [PERMISSIONS.USERS_VIEW]: "View users",
  [PERMISSIONS.USERS_CREATE]: "Create users",
  [PERMISSIONS.USERS_UPDATE]: "Edit users & assign roles",
  [PERMISSIONS.USERS_DELETE]: "Delete users",
  [PERMISSIONS.ROLES_VIEW]: "View roles",
  [PERMISSIONS.ROLES_CREATE]: "Create roles",
  [PERMISSIONS.ROLES_UPDATE]: "Rename / deactivate roles",
  [PERMISSIONS.ROLES_DELETE]: "Delete roles",
  [PERMISSIONS.PERMISSIONS_VIEW]: "View role permissions",
  [PERMISSIONS.PERMISSIONS_ASSIGN]: "Assign permissions to roles",
  [PERMISSIONS.PRODUCTS_VIEW]: "View products",
  [PERMISSIONS.PRODUCTS_CREATE]: "Create products",
  [PERMISSIONS.PRODUCTS_UPDATE]: "Edit products",
  [PERMISSIONS.PRODUCTS_DELETE]: "Delete products",
  [PERMISSIONS.CATEGORIES_VIEW]: "View categories",
  [PERMISSIONS.CATEGORIES_CREATE]: "Create categories",
  [PERMISSIONS.CATEGORIES_UPDATE]: "Edit categories",
  [PERMISSIONS.CATEGORIES_DELETE]: "Delete categories",
  [PERMISSIONS.INVENTORY_VIEW]: "View stock levels",
  [PERMISSIONS.INVENTORY_UPDATE]: "Import stock batches",
  [PERMISSIONS.INVENTORY_DELETE]: "Delete stock units (with a reason)",
  [PERMISSIONS.ACTIVITY_VIEW]: "View activity log",
  [PERMISSIONS.NOTIFICATIONS_VIEW]: "Notification bell & account alerts",
  [PERMISSIONS.NOTIFICATIONS_ORDERS]: "New order alerts",
  [PERMISSIONS.NOTIFICATIONS_STOCK]: "Low / out-of-stock alerts",
};

// Sidebar entries. Every permission NOT listed here is an "action" (API ability, not rendered).
//   isRoot: true  → top-level link (Dashboard, Activity Log)
//   isRoot: false → child of the group named by parentElement (User Management, Products)
//   label         → text in the sidebar;  routeKey → page path ("/users")
//   displayPos    → order (children sort inside their group)
const MENU_PERMISSIONS = {
  [PERMISSIONS.DASHBOARD_VIEW]: { parentElement: "Dashboard", menuLabel: "Dashboard", routeKey: "dashboard", isRoot: true, displayPos: 1 },
  [PERMISSIONS.USERS_VIEW]: { parentElement: "User Management", menuLabel: "Users", routeKey: "users", isRoot: false, displayPos: 2 },
  [PERMISSIONS.ROLES_VIEW]: { parentElement: "User Management", menuLabel: "Roles & Permissions", routeKey: "roles", isRoot: false, displayPos: 2.1 },
  [PERMISSIONS.PRODUCTS_VIEW]: { parentElement: "Products", menuLabel: "All products", routeKey: "products", isRoot: false, displayPos: 3 },
  [PERMISSIONS.CATEGORIES_VIEW]: { parentElement: "Products", menuLabel: "Categories", routeKey: "categories", isRoot: false, displayPos: 3.1 },
  [PERMISSIONS.INVENTORY_VIEW]: { parentElement: "Products", menuLabel: "Inventory", routeKey: "inventory", isRoot: false, displayPos: 3.2 },
  [PERMISSIONS.ACTIVITY_VIEW]: { parentElement: "Activity Log", menuLabel: "Activity Log", routeKey: "activity", isRoot: true, displayPos: 4 },
};

// "users.create" → full row definition
const DEFAULT_PERMISSIONS = Object.values(PERMISSIONS).map((name) => {
  const [module, action] = name.split(".");
  const menu = MENU_PERMISSIONS[name];
  return {
    name,
    module,
    action,
    label: PERMISSION_LABELS[name],
    menuName: menu?.menuLabel ?? null, // sidebar text (label is the text on the permissions screen)
    routeKey: menu?.routeKey ?? module,
    permType: menu ? PERM_TYPES.MENU : PERM_TYPES.ACTION,
    isRender: Boolean(menu),
    isRoot: menu?.isRoot ?? false,
    parentElement: menu?.parentElement ?? null,
    displayPos: menu?.displayPos ?? null,
  };
});

// Grants given to a role when the permission is first created.
// Notification permissions go to the Super Admin only: the Super Admin decides who else gets them.
const DEFAULT_ROLE_GRANTS = {
  [ROLES.SUPER_ADMIN]: Object.values(PERMISSIONS),
  [ROLES.ADMIN]: [
    PERMISSIONS.DASHBOARD_VIEW,
    PERMISSIONS.USERS_VIEW,
    PERMISSIONS.USERS_CREATE,
    PERMISSIONS.USERS_UPDATE,
    PERMISSIONS.ROLES_VIEW,
    PERMISSIONS.PERMISSIONS_VIEW,
    PERMISSIONS.PRODUCTS_VIEW,
    PERMISSIONS.PRODUCTS_CREATE,
    PERMISSIONS.PRODUCTS_UPDATE,
    PERMISSIONS.CATEGORIES_VIEW,
    PERMISSIONS.CATEGORIES_CREATE,
    PERMISSIONS.CATEGORIES_UPDATE,
    PERMISSIONS.INVENTORY_VIEW,
    PERMISSIONS.INVENTORY_UPDATE,
    PERMISSIONS.INVENTORY_DELETE,
  ],
  [ROLES.USER]: [],
};

export const seedRolesPermissions = async () => {
  await sequelize.transaction(async (transaction) => {
    const roles = {};
    for (const r of DEFAULT_ROLES) {
      const [role] = await Role.findOrCreate({ where: { name: r.name }, defaults: r, transaction });
      roles[r.name] = role;
    }

    const perms = {};
    const newPerms = new Set();
    for (const p of DEFAULT_PERMISSIONS) {
      const [perm, created] = await Permission.findOrCreate({ where: { name: p.name }, defaults: p, transaction });
      if (created) newPerms.add(p.name);
      else await perm.update(p, { transaction }); // keep the definition in step with the code
      perms[p.name] = perm;
    }

    for (const [roleName, permNames] of Object.entries(DEFAULT_ROLE_GRANTS)) {
      const always = roleName === ROLES.SUPER_ADMIN;
      for (const permName of permNames) {
        if (!always && !newPerms.has(permName)) continue;
        await RolePermission.findOrCreate({
          where: { roleId: roles[roleName].roleId, permId: perms[permName].permId },
          transaction,
        });
      }
    }
  });
  console.log("RBAC seed data is in place (roles, permissions, role grants).");
};

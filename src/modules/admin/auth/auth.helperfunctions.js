import { PERM_TYPES } from "../../../utils/constants/rbacConstants.js";
import { getPermissionsByRoleId } from "../rolesPermissions/rolesPermissions.nativequery.js";

// ─────────────────────────────────────────────────────────────────────────────
// Sidebar menu builder (same idea and output shape as the old repo's processMenu)
// ─────────────────────────────────────────────────────────────────────────────
// Input: the role's permissions (rows from the Permissions table).
// Only rows with permType "menu" AND isRender = true are used.
//
//   isRoot = true  → a top-level link with no children, e.g. Dashboard
//   isRoot = false → a child, grouped under its parentElement
//
// Example rows                                   → output
//   Dashboard  (root,  parent "Dashboard")         { name: "Dashboard", child: false, href: "/dashboard", childs: [] }
//   Users      (child, parent "User Management")   { name: "User Management", child: true, href: "#",
//   Roles      (child, parent "User Management")     childs: [ {name: "Users"...}, {name: "Roles"...} ] }
//
// Order follows displayPos (lowest first).
// ─────────────────────────────────────────────────────────────────────────────

const toHref = (routeKey) => (routeKey ? `/${routeKey}` : "#");

export const processMenu = (permissions = []) => {
  const menuRows = permissions
    .filter((p) => p.permType === PERM_TYPES.MENU && p.isRender)
    .sort((a, b) => (Number(a.displayPos) || 999) - (Number(b.displayPos) || 999));

  const groups = new Map(); // parentElement (lower-cased) → menu item, in first-seen order

  for (const p of menuRows) {
    const groupName = p.parentElement || p.label || p.name;
    const key = groupName.toLowerCase();

    if (p.isRoot) {
      // Top-level link: replaces any placeholder group of the same name
      groups.set(key, { id: p.permId, key: p.routeKey, name: p.menuName || p.label || groupName, child: false, routeKey: p.routeKey, href: toHref(p.routeKey), childs: [] });
      continue;
    }

    if (!groups.has(key)) {
      groups.set(key, { key: key.replace(/[^a-z0-9]+/g, "-"), name: groupName, child: true, routeKey: "", href: "#", childs: [] });
    }
    const group = groups.get(key);
    group.child = true;
    group.childs.push({ id: p.permId, key: p.routeKey, name: p.menuName || p.label || p.name, child: false, routeKey: p.routeKey, href: toHref(p.routeKey), childs: [] });
  }

  return [...groups.values()];
};

// Permissions + menu for a user, returned by login, refresh-token and check-session.
// A user with no role, or an inactive role, gets nothing.
export const processedMenuRoutes = async (user) => {
  if (!user?.roleId) return { permissions: [], processedMenu: [] };
  const rows = await getPermissionsByRoleId(user.roleId); // already ignores inactive roles/permissions
  return {
    permissions: rows.map((p) => p.name), // e.g. ["dashboard.view", "users.view", ...]
    processedMenu: processMenu(rows),
  };
};

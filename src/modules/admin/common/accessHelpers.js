// ─────────────────────────────────────────────────────────────────────────────
// accessHelpers.js: what the SIGNED-IN admin may do, decided here for every screen
// ─────────────────────────────────────────────────────────────────────────────
// The central hook (jwtsecuirty.js) already blocks a request whose route permission
// is missing. These helpers answer the finer questions the screens need, so the
// frontend never works them out itself:
//   - which buttons to show on a page           → actionsFor(req, "products")
//   - may this admin touch THIS row             → computed per row in each controller
//   - is this admin a Super Admin               → isSuperAdmin(req)
// ─────────────────────────────────────────────────────────────────────────────

import { MODULE_TITLES, ROLES, moduleOrder } from "../../../utils/constants/rbacConstants.js";
import Permission from "../rolesPermissions/permissionModel.js";
import { getPermissionNamesByRoleId } from "../rolesPermissions/rolesPermissions.nativequery.js";

// Permission names of the requesting admin, read once per request
export const getActorPermissions = async (req) => {
  if (!req.actorPermissions) req.actorPermissions = new Set(await getPermissionNamesByRoleId(req.user?.roleId));
  return req.actorPermissions;
};

export const isSuperAdmin = (req) => Boolean(req.user?.roleId) && req.user.roleName === ROLES.SUPER_ADMIN;

// { create, update, delete } for a module, e.g. which buttons the Products page shows
export const actionsFor = async (req, module) => {
  const perms = await getActorPermissions(req);
  return {
    create: perms.has(`${module}.create`),
    update: perms.has(`${module}.update`),
    delete: perms.has(`${module}.delete`),
  };
};

// ?page=2&limit=10 → safe numbers (limit capped at 100)
export const readPaging = (query = {}) => {
  const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 10, 1), 100);
  const page = Math.max(Number.parseInt(query.page, 10) || 1, 1);
  return { page, limit, offset: (page - 1) * limit };
};

export const pageInfo = ({ page, limit }, total) => ({
  page,
  limit,
  total,
  totalPages: Math.max(Math.ceil(total / limit), 1),
});

export const fullName = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(" ");

// What a set of permissions allows, per module in plain words (dashboard + profile):
//   [{ module: "products", title: "Products", abilities: ["View", "Create", "Edit"] }, ...]
const ACTION_WORDS = { view: "View", create: "Create", update: "Edit", delete: "Delete", assign: "Assign" };
export const describeAccess = async (perms) => {
  const all = await Permission.findAll({ where: { isActive: true }, order: [["permId", "ASC"]] });
  const modules = new Map();
  for (const p of all) {
    if (!perms.has(p.name)) continue;
    if (!modules.has(p.module)) modules.set(p.module, { module: p.module, title: MODULE_TITLES[p.module] ?? p.module, abilities: [] });
    modules.get(p.module).abilities.push(ACTION_WORDS[p.action] ?? p.action);
  }
  return [...modules.values()].sort((a, b) => moduleOrder(a.module) - moduleOrder(b.module));
};

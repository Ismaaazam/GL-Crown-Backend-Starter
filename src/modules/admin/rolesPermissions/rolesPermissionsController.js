// ─────────────────────────────────────────────────────────────────────────────
// Roles & Permissions page
// ─────────────────────────────────────────────────────────────────────────────
// The route permission (roles.* / permissions.*) is checked by the central hook first.
// Extra rules here, so nobody can raise access from the inside:
//   - built-in roles (Super Admin, Admin, User) can't be renamed, deactivated or deleted
//   - Super Admin always has every permission: its permissions can't be edited
//   - nobody edits the role they hold themselves
//   - you can only grant or remove permissions you hold yourself
//   - prerequisites are added automatically ("Create users" needs "View users")
//   - a role still held by users can't be deleted
// ─────────────────────────────────────────────────────────────────────────────
import { Op, fn, col, where as sqlWhere } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import { sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { MODULE_TITLES, PERMISSIONS, ROLES, SUPER_ADMIN_ONLY_PERMISSIONS, USER_TYPES, moduleOrder, requiredPermissionsFor } from "../../../utils/constants/rbacConstants.js";
import { logActivity } from "../activity/activityHelpers.js";
import { actionsFor, getActorPermissions, isSuperAdmin } from "../common/accessHelpers.js";

const SUPER_ADMIN_ONLY = "Only the Super Admin can decide who gets notifications";

// May the signed-in admin change this permission on a role? (they must hold it; some are Super Admin only)
const canChange = (req, actorPerms, name) => actorPerms.has(name) && (!SUPER_ADMIN_ONLY_PERMISSIONS.has(name) || isSuperAdmin(req));
import User from "../user/userModel.js";
import Permission from "./permissionModel.js";
import Role from "./roleModel.js";
import RolePermission from "./rolePermissionModel.js";
import { onRoleAccessChanged } from "../../notifications/notificationEvents.js";
import { getAllRolesWithPermissionCount, getUserCountsByRole } from "./rolesPermissions.nativequery.js";

const BUILT_IN_ROLES = Object.values(ROLES);
const ROLE_TYPES = [
  { value: USER_TYPES.ADMIN, label: "Admin console" },
  { value: USER_TYPES.APP, label: "Mobile app" },
];
const roleTypeLabel = (value) => ROLE_TYPES.find((t) => t.value === value)?.label ?? value;

const countUsersWithRole = (roleId) => User.count({ where: { roleId } });

// What the signed-in admin may do to this role
const getRoleAccess = (req, perms, role, userCount) => {
  const isSystem = BUILT_IN_ROLES.includes(role.name);
  const isSuperRole = role.name === ROLES.SUPER_ADMIN;
  const isOwnRole = role.roleId === req.user.roleId;
  const isAdminRole = role.roleType === USER_TYPES.ADMIN;

  let lockedReason = null;
  if (isSuperRole) lockedReason = "Super Admin always has every permission and can't be changed";
  else if (isOwnRole) lockedReason = "This is your own role. Another admin has to change it";
  else if (!isAdminRole) lockedReason = "Mobile app roles don't use admin console permissions";
  else if (isSystem) lockedReason = "Built-in role: its name and status are fixed, but its permissions can be changed";

  let deleteBlockedReason = null;
  if (isSystem) deleteBlockedReason = "Built-in roles can't be deleted";
  else if (isOwnRole) deleteBlockedReason = "You can't delete your own role";
  else if (userCount === 1) deleteBlockedReason = "1 user has this role. Move them to another role first";
  else if (userCount > 1) deleteBlockedReason = `${userCount} users have this role. Move them to another role first`;

  return {
    isSystem,
    isOwnRole,
    canEdit: perms.has(PERMISSIONS.ROLES_UPDATE) && !isSystem && !isOwnRole,
    canDelete: perms.has(PERMISSIONS.ROLES_DELETE) && !deleteBlockedReason,
    canAssign: perms.has(PERMISSIONS.PERMISSIONS_ASSIGN) && !isSuperRole && !isOwnRole && isAdminRole,
    lockedReason,
    deleteBlockedReason,
  };
};

// Shape sent to the frontend
const toRoleRow = (req, perms, role, userCount) => ({
  roleId: role.roleId,
  name: role.name,
  roleType: role.roleType,
  roleTypeLabel: roleTypeLabel(role.roleType),
  isActive: Boolean(role.isActive),
  statusLabel: role.isActive ? "Active" : "Inactive",
  permissionCount: role.permissionCount ?? undefined,
  userCount,
  ...getRoleAccess(req, perms, role, userCount),
});

// Another role already has this name? (case-insensitive)
const isNameTaken = async (name, exceptRoleId) => {
  const sameName = sqlWhere(fn("lower", col("name")), name.toLowerCase());
  const where = exceptRoleId ? { [Op.and]: [sameName, { roleId: { [Op.ne]: exceptRoleId } }] } : sameName;
  return Boolean(await Role.findOne({ where }));
};

const nameTaken = (reply) =>
  sendFailure(reply, 409, "A role with this name already exists", { fields: { name: "A role with this name already exists" } });

// ── GET /admin/roles ────────────────────────────────────────────────────────
export const listRoles = async (req, reply) => {
  const perms = await getActorPermissions(req);
  const roles = await getAllRolesWithPermissionCount();
  const userCounts = await getUserCountsByRole();

  return sendSuccess(reply, "Roles loaded", {
    items: roles.map((r) => toRoleRow(req, perms, r, userCounts[r.roleId] ?? 0)),
    actions: await actionsFor(req, "roles"),
    canViewPermissions: perms.has(PERMISSIONS.PERMISSIONS_VIEW),
    options: { roleTypes: ROLE_TYPES },
  });
};

// ── POST /admin/roles  { name, roleType } ───────────────────────────────────
// A new role starts with no permissions.
export const createRole = async (req, reply) => {
  const name = req.body.name.trim();
  if (await isNameTaken(name)) return nameTaken(reply);

  const role = await sequelize.transaction(async (transaction) => {
    const created = await Role.create(
      { name, roleType: req.body.roleType, isVisiable: true, isActive: true, createdBy: String(req.user.id) },
      { transaction }
    );
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.ROLE,
      action: AUDIT_ACTIONS.CREATE,
      entityId: created.roleId,
      entityName: name,
      summary: `Created role "${name}" (${roleTypeLabel(created.roleType)})`,
    });
    return created;
  });

  const perms = await getActorPermissions(req);
  return sendSuccess(
    reply,
    `Role "${name}" was created. It has no permissions yet: choose them below.`,
    { role: toRoleRow(req, perms, { ...role.get(), permissionCount: 0 }, 0) },
    201
  );
};

// ── PUT /admin/roles/:id  { name, isActive } ────────────────────────────────
export const updateRole = async (req, reply) => {
  const role = await Role.findByPk(req.params.id);
  if (!role) return sendFailure(reply, 404, "Role not found");

  const perms = await getActorPermissions(req);
  const userCount = await countUsersWithRole(role.roleId);
  const access = getRoleAccess(req, perms, role, userCount);
  if (!access.canEdit) {
    const message = access.isSystem ? "Built-in roles can't be renamed or deactivated" : access.lockedReason || "You can't edit this role";
    return sendFailure(reply, 403, message);
  }

  const name = req.body.name.trim();
  const { isActive } = req.body;
  if (await isNameTaken(name, role.roleId)) return nameTaken(reply);

  const changes = {};
  if (name !== role.name) changes.name = { from: role.name, to: name };
  if (isActive !== role.isActive) changes.isActive = { from: role.isActive, to: isActive };
  if (!Object.keys(changes).length) {
    return sendSuccess(reply, "No changes to save", { role: toRoleRow(req, perms, role, userCount) });
  }

  const described = [];
  if (changes.name) described.push(`renamed "${role.name}" → "${name}"`);
  if (changes.isActive) described.push(isActive ? "activated" : "deactivated");

  await sequelize.transaction(async (transaction) => {
    await role.update({ name, isActive, modifiedBy: String(req.user.id) }, { transaction });
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.ROLE,
      action: AUDIT_ACTIONS.UPDATE,
      entityId: role.roleId,
      entityName: name,
      summary: `Role "${name}": ${described.join(", ")}`,
      changes,
      // Deactivating a role takes every permission away from its users
      tags: changes.isActive ? [AUDIT_TAGS.STATUS, AUDIT_TAGS.ACCESS] : [],
    });
  });

  const note = isActive ? "" : " Users with this role have no permissions until it is activated again.";
  return sendSuccess(reply, `Role "${name}" was updated.${note}`, { role: toRoleRow(req, perms, role, userCount) });
};

// ── DELETE /admin/roles/:id ─────────────────────────────────────────────────
export const deleteRole = async (req, reply) => {
  const role = await Role.findByPk(req.params.id);
  if (!role) return sendFailure(reply, 404, "Role not found");

  const access = getRoleAccess(req, await getActorPermissions(req), role, await countUsersWithRole(role.roleId));
  if (!access.canDelete) return sendFailure(reply, 400, access.deleteBlockedReason || "You can't delete this role");

  await sequelize.transaction(async (transaction) => {
    await role.destroy({ transaction }); // its RolePermissions rows go with it (FK cascade)
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.ROLE,
      action: AUDIT_ACTIONS.DELETE,
      entityId: role.roleId,
      entityName: role.name,
      summary: `Deleted role "${role.name}"`,
      tags: [AUDIT_TAGS.ACCESS],
    });
  });
  return sendSuccess(reply, `Role "${role.name}" was deleted`);
};

// ── Permission matrix of one role (what the Roles page shows) ───────────────
const getGrantedPermIds = async (roleId) => (await RolePermission.findAll({ where: { roleId } })).map((rp) => rp.permId);

const buildMatrix = async (req, role) => {
  const actorPerms = await getActorPermissions(req);
  const userCount = await countUsersWithRole(role.roleId);
  const access = getRoleAccess(req, actorPerms, role, userCount);

  const allPerms = await Permission.findAll({ where: { isActive: true }, order: [["permId", "ASC"]] });
  const isSuperRole = role.name === ROLES.SUPER_ADMIN;
  const granted = new Set(isSuperRole ? allPerms.map((p) => p.permId) : await getGrantedPermIds(role.roleId));
  const labelOf = Object.fromEntries(allPerms.map((p) => [p.name, p.label || p.name]));

  // One group per module ("Users", "Products", ...)
  const groups = new Map();
  for (const p of allPerms) {
    if (!groups.has(p.module)) {
      groups.set(p.module, { module: p.module, title: MODULE_TITLES[p.module] ?? p.module, permissions: [] });
    }
    const actorHoldsIt = actorPerms.has(p.name);
    const superOnly = SUPER_ADMIN_ONLY_PERMISSIONS.has(p.name);
    let lockedReason = null;
    if (access.canAssign && superOnly && !isSuperAdmin(req)) lockedReason = SUPER_ADMIN_ONLY;
    else if (access.canAssign && !actorHoldsIt) lockedReason = "You don't have this permission yourself, so you can't grant or remove it";
    groups.get(p.module).permissions.push({
      permId: p.permId,
      name: p.name,
      label: p.label || p.name,
      granted: granted.has(p.permId),
      requires: requiredPermissionsFor(p.name).map((name) => labelOf[name]).filter(Boolean),
      editable: access.canAssign && canChange(req, actorPerms, p.name),
      lockedReason,
      superAdminOnly: superOnly,
    });
  }

  return {
    role: toRoleRow(req, actorPerms, role, userCount),
    groups: [...groups.values()].sort((a, b) => moduleOrder(a.module) - moduleOrder(b.module)),
    canAssign: access.canAssign,
    lockedReason: access.canAssign ? null : access.lockedReason || "You don't have permission to change role permissions",
  };
};

// ── GET /admin/roles/:id/permissions ────────────────────────────────────────
export const getRolePermissions = async (req, reply) => {
  const role = await Role.findByPk(req.params.id);
  if (!role) return sendFailure(reply, 404, "Role not found");
  return sendSuccess(reply, "Permissions loaded", await buildMatrix(req, role));
};

// ── PUT /admin/roles/:id/permissions  { permIds: [...] } ────────────────────
// Replaces the role's permission set with permIds, following the rules at the top.
export const setRolePermissions = async (req, reply) => {
  const role = await Role.findByPk(req.params.id);
  if (!role) return sendFailure(reply, 404, "Role not found");

  const actorPerms = await getActorPermissions(req);
  const access = getRoleAccess(req, actorPerms, role, await countUsersWithRole(role.roleId));
  if (!access.canAssign) return sendFailure(reply, 403, access.lockedReason || "You can't change this role's permissions");

  const allPerms = await Permission.findAll({ where: { isActive: true } });
  const byId = new Map(allPerms.map((p) => [p.permId, p]));
  const byName = new Map(allPerms.map((p) => [p.name, p]));
  const label = (name) => byName.get(name).label;

  if (req.body.permIds.some((id) => !byId.has(id))) {
    return sendFailure(reply, 400, "Some of the selected permissions don't exist");
  }

  // Permission names: what the role has now, and what was asked for
  const current = new Set((await getGrantedPermIds(role.roleId)).filter((id) => byId.has(id)).map((id) => byId.get(id).name));
  const requested = new Set(req.body.permIds.map((id) => byId.get(id).name));

  // Step 1: permissions you hold follow your request; the rest stay as they are
  const final = new Set();
  for (const p of allPerms) {
    const keep = canChange(req, actorPerms, p.name) ? requested.has(p.name) : current.has(p.name);
    if (keep) final.add(p.name);
  }

  // Step 2: add prerequisites ("Create users" needs "View users")
  const autoAdded = [];
  for (const name of [...final]) {
    for (const needed of requiredPermissionsFor(name)) {
      if (final.has(needed) || !byName.has(needed)) continue;
      if (!canChange(req, actorPerms, needed)) {
        return sendFailure(
          reply,
          400,
          SUPER_ADMIN_ONLY_PERMISSIONS.has(needed)
            ? `"${label(name)}" needs "${label(needed)}". ${SUPER_ADMIN_ONLY}`
            : `"${label(name)}" needs "${label(needed)}", which you don't have yourself`
        );
      }
      final.add(needed);
      autoAdded.push(`"${label(needed)}" (needed by "${label(name)}")`);
    }
  }

  // Step 3: compare with what the role has now
  const added = [...final].filter((name) => !current.has(name));
  const removed = [...current].filter((name) => !final.has(name));
  if (!added.length && !removed.length) {
    return sendSuccess(reply, "No changes to save", await buildMatrix(req, role));
  }

  // Step 4: save + log
  const summaryParts = [];
  if (added.length) summaryParts.push(`granted ${added.map(label).join(", ")}`);
  if (removed.length) summaryParts.push(`removed ${removed.map(label).join(", ")}`);

  await sequelize.transaction(async (transaction) => {
    if (removed.length) {
      const permIds = removed.map((name) => byName.get(name).permId);
      await RolePermission.destroy({ where: { roleId: role.roleId, permId: permIds }, transaction });
    }
    if (added.length) {
      const rows = added.map((name) => ({ roleId: role.roleId, permId: byName.get(name).permId, createdBy: req.user.id }));
      await RolePermission.bulkCreate(rows, { transaction });
    }
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.ROLE,
      action: AUDIT_ACTIONS.PERMISSIONS,
      entityId: role.roleId,
      entityName: role.name,
      summary: `Role "${role.name}": ${summaryParts.join("; ")}`,
      changes: { granted: added, removed },
      tags: [AUDIT_TAGS.ACCESS],
    });
    // Everyone with this role (but the admin who changed it) is told what they gained / lost
    const holders = await User.findAll({ attributes: ["id"], where: { roleId: role.roleId, isActive: true }, transaction });
    await onRoleAccessChanged(
      holders.map((u) => u.id).filter((id) => id !== req.user.id),
      { roleName: role.name, added: added.map(label), removed: removed.map(label) },
      { transaction }
    );
  });

  const counts = [added.length && `${added.length} added`, removed.length && `${removed.length} removed`].filter(Boolean).join(", ");
  const autoNote = autoAdded.length ? ` Also added ${autoAdded.join(", ")}.` : "";
  return sendSuccess(
    reply,
    `Permissions for "${role.name}" saved (${counts}). Users with this role get the change on their next action.${autoNote}`,
    await buildMatrix(req, role)
  );
};

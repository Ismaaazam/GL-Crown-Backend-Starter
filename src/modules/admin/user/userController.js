// ─────────────────────────────────────────────────────────────────────────────
// Users page (users.view / create / update / delete)
// ─────────────────────────────────────────────────────────────────────────────
// The route permission is checked by the central hook first. Extra rules here, so
// nobody can raise their own access:
//   - only a Super Admin can edit / delete a Super Admin, or give the Super Admin role
//   - nobody can change their own role, disable or delete themselves
//   - an admin account needs an admin role, an app account an app role
// Each row says canEdit / canDelete (+ why not), so the page only shows buttons that work.
// ─────────────────────────────────────────────────────────────────────────────
import { now } from "../../../utils/time.js";
import { Op } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import { sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { SESSION_END_REASONS } from "../../../utils/constants/authConstants.js";
import { PERMISSIONS, ROLES, USER_TYPES } from "../../../utils/constants/rbacConstants.js";
import { checkPasswordStrength, hashPassword } from "../../../utils/secuirty/bcrypt.js";
import { diff, logActivity } from "../activity/activityHelpers.js";
import { endAllSessions } from "../auth/authHelpers.js";
import { actionsFor, fullName, getActorPermissions, isSuperAdmin, pageInfo, readPaging } from "../common/accessHelpers.js";
import Role from "../rolesPermissions/roleModel.js";
import { getAllUsers, getSingleUser } from "./user.nativequery.js";
import User from "./userModel.js";
import { onAdminAccountCreated, onAdminAccountUpdated } from "../../notifications/notificationEvents.js";

const USER_TYPE_LABELS = { admin: "Admin console", app: "Mobile app" };
const STATUSES = [
  { value: "active", label: "Active" },
  { value: "disabled", label: "Disabled" },
];

// Roles this admin may give: active roles. Hidden ones (Super Admin) only for a Super Admin.
// Everyday roles first, so the form's default choice is the safe one.
const getAssignableRoles = async (req) => {
  const where = { isActive: true };
  if (!isSuperAdmin(req)) where.isVisiable = true;
  const roles = await Role.findAll({ where, order: [["isVisiable", "DESC"], ["roleId", "ASC"]] });
  return roles.map((r) => ({
    roleId: r.roleId,
    name: r.name,
    roleType: r.roleType,
    roleTypeLabel: USER_TYPE_LABELS[r.roleType] ?? r.roleType,
  }));
};

const findAssignableRole = async (req, roleId) => (await getAssignableRoles(req)).find((r) => r.roleId === roleId);

// What the signed-in admin may do to this user
const getRowAccess = (req, perms, target) => {
  const isSelf = target.id === req.user.id;
  const isLockedSuperAdmin = target.roleName === ROLES.SUPER_ADMIN && !isSuperAdmin(req);

  let lockedReason = null;
  if (isLockedSuperAdmin) lockedReason = "Only a Super Admin can change a Super Admin account";
  else if (isSelf) lockedReason = "This is your account: your own role and status can't be changed here";

  return {
    isSelf,
    canEdit: perms.has(PERMISSIONS.USERS_UPDATE) && !isLockedSuperAdmin,
    canDelete: perms.has(PERMISSIONS.USERS_DELETE) && !isLockedSuperAdmin && !isSelf,
    lockedReason,
  };
};

// Shape sent to the frontend
const toRow = (req, perms, u) => ({
  id: u.id,
  name: fullName(u),
  firstName: u.firstName,
  lastName: u.lastName ?? "",
  email: u.email,
  phone: u.phone ?? "",
  userType: u.userType,
  userTypeLabel: USER_TYPE_LABELS[u.userType] ?? u.userType,
  roleId: u.roleId,
  roleName: u.roleName ?? "No role",
  status: u.isActive ? "active" : "disabled",
  statusLabel: u.isActive ? "Active" : "Disabled",
  mustSetPassword: Boolean(u.firstTimeLogin),
  createdAt: u.createdAt,
  ...getRowAccess(req, perms, u),
});

// Request body → clean profile values
const readProfile = (body) => ({
  firstName: body.firstName.trim(),
  lastName: body.lastName?.trim() || null,
  email: body.email.trim().toLowerCase(),
  phone: body.phone?.trim() || null,
});

// Email and phone must be unique across ALL users. Returns field messages.
const findDuplicates = async ({ email, phone }, exceptUserId) => {
  const notThisUser = exceptUserId ? { id: { [Op.ne]: exceptUserId } } : {};
  const fields = {};
  if (await User.findOne({ where: { email, ...notThisUser } })) {
    fields.email = "Another account already uses this email";
  }
  if (phone && (await User.findOne({ where: { phone, ...notThisUser } }))) {
    fields.phone = "Another account already uses this phone number";
  }
  return fields;
};

// 409 when the problem is a duplicate, 400 for everything else
const sendFieldErrors = (reply, fields, extra = {}) => {
  const status = fields.email || fields.phone ? 409 : 400;
  return sendFailure(reply, status, Object.values(fields)[0], { fields, ...extra });
};

// ── GET /admin/users?page=&limit=&search=&status=&userType= ─────────────────
export const listUsers = async (req, reply) => {
  const { status, userType, search } = req.query;
  const paging = readPaging(req.query);

  const { rows, total } = await getAllUsers({
    limit: paging.limit,
    offset: paging.offset,
    searchTxt: search?.trim() || undefined,
    isActive: status ? status === "active" : undefined,
    userType: userType || undefined,
  });
  const perms = await getActorPermissions(req);

  return sendSuccess(reply, "Users loaded", {
    items: rows.map((u) => toRow(req, perms, u)),
    pagination: pageInfo(paging, total),
    actions: await actionsFor(req, "users"),
    options: {
      roles: await getAssignableRoles(req),
      statuses: STATUSES,
      userTypes: [
        { value: "", label: "All accounts" },
        { value: USER_TYPES.ADMIN, label: USER_TYPE_LABELS.admin },
        { value: USER_TYPES.APP, label: USER_TYPE_LABELS.app },
      ],
    },
  });
};

// ── GET /admin/users/:id ────────────────────────────────────────────────────
export const getUser = async (req, reply) => {
  const user = await getSingleUser(req.params.id);
  if (!user || user.status === "deleted") return sendFailure(reply, 404, "User not found");
  return sendSuccess(reply, "User loaded", { user: toRow(req, await getActorPermissions(req), user) });
};

// ── POST /admin/users ───────────────────────────────────────────────────────
// The admin sets a temporary password; the new user must replace it at first sign-in.
// The account type (admin console / mobile app) follows the chosen role.
export const createUser = async (req, reply) => {
  const profile = readProfile(req.body);
  const role = await findAssignableRole(req, req.body.roleId);
  const strength = checkPasswordStrength(req.body.password);

  const fields = {};
  if (!role) fields.roleId = "Choose a role you're allowed to assign";
  if (!strength.ok) fields.password = strength.message;
  Object.assign(fields, await findDuplicates(profile));
  if (Object.keys(fields).length) {
    return sendFieldErrors(reply, fields, strength.ok ? {} : { passwordRules: strength.rules });
  }

  const user = await sequelize.transaction(async (transaction) => {
    const created = await User.create(
      {
        ...profile,
        password: await hashPassword(req.body.password),
        passwordChangeTime: now(),
        loginType: "api",
        userType: role.roleType,
        roleId: role.roleId,
        status: "active",
        isActive: true,
        firstTimeLogin: true,
        createdBy: req.user.id,
      },
      { transaction }
    );
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.USER,
      action: AUDIT_ACTIONS.CREATE,
      entityId: created.id,
      entityName: created.email,
      summary: `Created ${USER_TYPE_LABELS[role.roleType].toLowerCase()} user ${created.email} with role "${role.name}"`,
      changes: { role: { from: null, to: role.name } },
      tags: [AUDIT_TAGS.ACCESS],
    });
    await onAdminAccountCreated(created.id, { roleName: role.name, byName: fullName(req.user) || req.user.email }, { transaction });
    return created;
  });

  const perms = await getActorPermissions(req);
  return sendSuccess(
    reply,
    `${fullName(user)} was added as ${role.name}. They'll be asked to choose their own password the first time they sign in.`,
    { user: toRow(req, perms, { ...user.get(), roleName: role.name }) },
    201
  );
};

// ── PUT /admin/users/:id ────────────────────────────────────────────────────
export const updateUser = async (req, reply) => {
  const target = await getSingleUser(req.params.id);
  if (!target || target.status === "deleted") return sendFailure(reply, 404, "User not found");

  const perms = await getActorPermissions(req);
  const access = getRowAccess(req, perms, target);
  if (!access.canEdit) return sendFailure(reply, 403, access.lockedReason || "You can't edit this user");

  const profile = readProfile(req.body);
  const { roleId, status } = req.body;
  const roleChanged = roleId !== target.roleId;
  const wasActive = Boolean(target.isActive);
  const willBeActive = status === "active";

  // ── Validate ──
  const fields = {};
  let newRole = null;
  if (access.isSelf && roleChanged) fields.roleId = "You can't change your own role";
  if (access.isSelf && !willBeActive) fields.status = "You can't disable your own account";
  if (roleChanged && !fields.roleId) {
    newRole = await findAssignableRole(req, roleId);
    if (!newRole) {
      fields.roleId = "Choose a role you're allowed to assign";
    } else if (newRole.roleType !== target.userType) {
      fields.roleId = target.userType === USER_TYPES.ADMIN ? "An admin console user needs an admin role" : "A mobile app user needs an app role";
    }
  }
  Object.assign(fields, await findDuplicates(profile, target.id));
  if (Object.keys(fields).length) return sendFieldErrors(reply, fields);

  // ── What changed ──
  const changes = diff(target, profile, ["firstName", "lastName", "email", "phone"]);
  const tags = [];
  if (newRole) {
    changes.role = { from: target.roleName ?? null, to: newRole.name };
    tags.push(AUDIT_TAGS.ACCESS);
  }
  if (wasActive !== willBeActive) {
    changes.status = { from: wasActive ? "active" : "disabled", to: willBeActive ? "active" : "disabled" };
    tags.push(AUDIT_TAGS.STATUS);
  }
  if (!Object.keys(changes).length) return sendSuccess(reply, "No changes to save", { user: toRow(req, perms, target) });

  // Readable summary: "firstName, role: Admin → Editor, disabled"
  const described = Object.keys(changes).filter((key) => key !== "role" && key !== "status");
  if (changes.role) described.push(`role: ${changes.role.from ?? "none"} → ${changes.role.to}`);
  if (changes.status) described.push(willBeActive ? "re-enabled" : "disabled");

  // ── Save ──
  const justDisabled = wasActive && !willBeActive;
  await sequelize.transaction(async (transaction) => {
    await User.update(
      {
        ...profile,
        ...(newRole && { roleId: newRole.roleId }),
        isActive: willBeActive,
        status: "active",
        updatedBy: req.user.id,
      },
      { where: { id: target.id }, transaction }
    );
    // A disabled user is signed out everywhere at once
    if (justDisabled) await endAllSessions(target.id, SESSION_END_REASONS.ACCOUNT_INACTIVE, { transaction });

    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.USER,
      action: AUDIT_ACTIONS.UPDATE,
      entityId: target.id,
      entityName: profile.email,
      summary: `Updated user ${profile.email} (${described.join(", ")})`,
      changes,
      tags,
    });
    // Tell them, unless they edited themselves or were just disabled (they can't sign in)
    if (!access.isSelf && !justDisabled) {
      const words = { firstName: "first name", lastName: "last name", email: "email", phone: "phone" };
      const what = Object.keys(changes).map((key) =>
        key === "role" ? `role (now "${changes.role.to}")` : key === "status" ? "account status (re-enabled)" : words[key] ?? key
      );
      await onAdminAccountUpdated(target.id, { what: what.join(", "), byName: fullName(req.user) || req.user.email }, { transaction });
    }
  });

  const updated = await getSingleUser(target.id);
  let note = "";
  if (justDisabled) note = " They have been signed out of every device.";
  else if (newRole) note = " The new role applies from their next action.";
  return sendSuccess(reply, `${fullName(updated)} was updated.${note}`, { user: toRow(req, perms, updated) });
};

// ── DELETE /admin/users/:id ─────────────────────────────────────────────────
// Removes the account; its sessions and reset links go with it (FK cascade).
export const deleteUser = async (req, reply) => {
  const target = await getSingleUser(req.params.id);
  if (!target || target.status === "deleted") return sendFailure(reply, 404, "User not found");

  const access = getRowAccess(req, await getActorPermissions(req), target);
  if (access.isSelf) return sendFailure(reply, 400, "You can't delete your own account");
  if (!access.canDelete) return sendFailure(reply, 403, access.lockedReason || "You can't delete this user");

  await sequelize.transaction(async (transaction) => {
    await User.destroy({ where: { id: target.id }, transaction });
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.USER,
      action: AUDIT_ACTIONS.DELETE,
      entityId: target.id,
      entityName: target.email,
      summary: `Deleted user ${target.email} (${target.roleName ?? "no role"})`,
      tags: [AUDIT_TAGS.ACCESS],
    });
  });
  return sendSuccess(reply, `${fullName(target)} was deleted`);
};

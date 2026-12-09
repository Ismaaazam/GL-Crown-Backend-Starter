// ─────────────────────────────────────────────────────────────────────────────
// My profile: the signed-in user's own account
// ─────────────────────────────────────────────────────────────────────────────
//   GET /profile  → details, role, what the role allows, signed-in devices
//   PUT /profile  → change own first name, last name, phone
// Email and role are NOT editable here: only an admin with users.update can change them.
// ─────────────────────────────────────────────────────────────────────────────
import { now } from "../../../utils/time.js";
import { Op } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import { sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from "../../../utils/constants/auditConstants.js";
import { ROLES } from "../../../utils/constants/rbacConstants.js";
import { diff, logActivity, summarizeChanges } from "../activity/activityHelpers.js";
import { toPublicUser } from "../auth/authHelpers.js";
import UserSession from "../auth/userSessionModel.js";
import { describeAccess, fullName, getActorPermissions } from "../common/accessHelpers.js";
import Role from "../rolesPermissions/roleModel.js";
import User from "../user/userModel.js";

const ACCOUNT_TYPES = { admin: "Admin console", app: "Mobile app" };

// What each kind of role means, shown under the role name
const roleNote = (role) => {
  if (!role) return "You have no role yet, so you can't open any page. Ask an administrator to give you one.";
  if (role.name === ROLES.SUPER_ADMIN) return "Super Admin: every permission, including managing other admins and roles.";
  if (role.roleType === "app") return "Mobile app role: used to sign in to the GL Crown app.";
  return "Admin console role: you can open the pages and use the buttons listed below.";
};

// "Mozilla/5.0 (Windows NT 10.0...) Chrome/120..." → "Chrome on Windows"
const describeDevice = (userAgent = "") => {
  const ua = userAgent || "";
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : null;
  const os = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser || os || "Unknown device";
};

const buildProfile = async (req) => {
  const user = await User.findByPk(req.user.id);
  const role = user.roleId ? await Role.findByPk(user.roleId) : null;
  const perms = await getActorPermissions(req);
  const sessions = await UserSession.findAll({
    where: { userId: user.id, isActive: true, expiresAt: { [Op.gt]: now() } },
    order: [["sessionStart", "DESC"]],
  });

  return {
    profile: {
      firstName: user.firstName,
      lastName: user.lastName ?? "",
      fullName: fullName(user),
      initials: `${user.firstName?.[0] ?? ""}${user.lastName?.[0] ?? ""}`.toUpperCase() || "?",
      email: user.email,
      phone: user.phone ?? "",
      accountType: ACCOUNT_TYPES[user.userType] ?? user.userType,
      status: user.isActive ? "Active" : "Disabled",
      memberSince: user.createdAt,
      passwordChangedAt: user.passwordChangeTime ?? null,
    },
    role: {
      name: role?.name ?? "No role",
      type: role ? ACCOUNT_TYPES[role.roleType] ?? role.roleType : null,
      note: roleNote(role),
    },
    access: {
      permissionCount: perms.size,
      modules: await describeAccess(perms),
    },
    sessions: sessions.map((s) => ({
      sessionId: s.sessionId,
      device: describeDevice(s.userAgent),
      ipAddress: s.ipAddress,
      startedAt: s.sessionStart,
      lastActiveAt: s.lastRefreshedAt ?? s.sessionStart,
      current: s.sessionId === req.user.sessionId,
    })),
    // Which inputs the form shows as editable, and why the others aren't
    editable: { firstName: true, lastName: true, phone: true, email: false, role: false },
    lockedNote: "Your email and role can only be changed by an administrator who can edit users.",
  };
};

// ── GET /profile ────────────────────────────────────────────────────────────
export const getProfile = async (req, reply) => sendSuccess(reply, "Profile loaded", await buildProfile(req));

// ── PUT /profile { firstName, lastName, phone } ─────────────────────────────
export const updateProfile = async (req, reply) => {
  const user = await User.findByPk(req.user.id);
  const data = {
    firstName: req.body.firstName.trim(),
    lastName: req.body.lastName?.trim() || null,
    phone: req.body.phone?.trim() || null,
  };

  const fields = {};
  if (!data.firstName) fields.firstName = "First name is required";
  if (data.phone && (await User.findOne({ where: { phone: data.phone, id: { [Op.ne]: user.id } } }))) {
    fields.phone = "Another account already uses this phone number";
  }
  if (Object.keys(fields).length) {
    return sendFailure(reply, fields.phone ? 409 : 400, Object.values(fields)[0], { fields });
  }

  const changes = diff(user.get(), data, ["firstName", "lastName", "phone"]);
  if (!Object.keys(changes).length) {
    return sendSuccess(reply, "No changes to save", { ...(await buildProfile(req)), user: toPublicUser({ ...user.get(), roleName: req.user.roleName }) });
  }

  await sequelize.transaction(async (transaction) => {
    await user.update({ ...data, updatedBy: user.id }, { transaction });
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.USER,
      action: AUDIT_ACTIONS.UPDATE,
      entityId: user.id,
      entityName: user.email,
      summary: `${user.email} updated their own profile: ${summarizeChanges(changes)}`,
      changes,
    });
  });

  return sendSuccess(reply, "Your profile was updated", {
    ...(await buildProfile(req)),
    user: toPublicUser({ ...user.get(), roleName: req.user.roleName }),
  });
};

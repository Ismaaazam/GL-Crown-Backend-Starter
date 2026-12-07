// ─────────────────────────────────────────────────────────────────────────────
// GET /admin/dashboard/summary  (needs dashboard.view)
// ─────────────────────────────────────────────────────────────────────────────
// Each section is included ONLY if the admin's role allows the matching page:
//   users.view    → user cards           products.view → product cards + low-stock list
//   roles.view    → roles card           activity.view → latest activity
// "Your access" lists, per module, what this admin's role allows.
// ─────────────────────────────────────────────────────────────────────────────
import { Op } from "sequelize";
import { sendSuccess } from "../../../utils/commonUtil.js";
import { AUDIT_TAG_LABELS } from "../../../utils/constants/auditConstants.js";
import { PERMISSIONS } from "../../../utils/constants/rbacConstants.js";
import ActivityLog from "../activity/activityModel.js";
import { describeAccess, getActorPermissions } from "../common/accessHelpers.js";
import Product from "../products/productModel.js";
import { LOW_STOCK_THRESHOLD, toPublicProduct } from "../products/productController.js";
import Role from "../rolesPermissions/roleModel.js";
import User from "../user/userModel.js";

const NOT_DELETED = { status: { [Op.ne]: "deleted" } };

const userCards = async () => {
  const total = await User.count({ where: NOT_DELETED });
  const admins = await User.count({ where: { ...NOT_DELETED, userType: "admin" } });
  const disabled = await User.count({ where: { ...NOT_DELETED, isActive: false } });
  return [
    { key: "users", title: "Total users", value: String(total), hint: `${admins} admin console · ${total - admins} mobile app`, href: "/users", tone: "navy" },
    {
      key: "disabled",
      title: "Disabled accounts",
      value: String(disabled),
      hint: disabled ? "Can't sign in until re-enabled" : "Every account can sign in",
      href: "/users",
      tone: disabled ? "red" : "emerald",
    },
  ];
};

const roleCards = async () => {
  const total = await Role.count();
  const active = await Role.count({ where: { isActive: true } });
  return [{ key: "roles", title: "Roles", value: String(total), hint: `${active} active · ${total - active} inactive`, href: "/roles", tone: "gold" }];
};

const productCards = async () => {
  const lowWhere = { stock: { [Op.lte]: LOW_STOCK_THRESHOLD }, status: { [Op.ne]: "archived" } };
  const total = await Product.count();
  const active = await Product.count({ where: { status: "active" } });
  const lowCount = await Product.count({ where: lowWhere });
  const lowList = await Product.findAll({ where: lowWhere, order: [["stock", "ASC"]], limit: 5 });
  return {
    cards: [
      { key: "products", title: "Products", value: String(total), hint: `${active} active · ${total - active} draft or archived`, href: "/products", tone: "navy" },
      {
        key: "lowStock",
        title: "Low stock",
        value: String(lowCount),
        hint: `${LOW_STOCK_THRESHOLD} or fewer left (archived excluded)`,
        href: "/products",
        tone: lowCount ? "red" : "emerald",
      },
    ],
    lowStock: lowList.map(toPublicProduct),
  };
};

const latestActivity = async () => {
  const rows = await ActivityLog.findAll({ order: [["createdAt", "DESC"]], limit: 6 });
  return rows.map((r) => ({
    id: r.id,
    actorName: r.actorName,
    summary: r.summary,
    entityType: r.entityType,
    tags: (r.tags ?? []).map((tag) => ({ value: tag, label: AUDIT_TAG_LABELS[tag] ?? tag })),
    createdAt: r.createdAt,
  }));
};

export const getDashboardSummary = async (req, reply) => {
  const perms = await getActorPermissions(req);
  const cards = [];
  let lowStock = null;
  let recentActivity = null;

  if (perms.has(PERMISSIONS.USERS_VIEW)) cards.push(...(await userCards()));
  if (perms.has(PERMISSIONS.ROLES_VIEW)) cards.push(...(await roleCards()));
  if (perms.has(PERMISSIONS.PRODUCTS_VIEW)) {
    const products = await productCards();
    cards.push(...products.cards);
    lowStock = products.lowStock;
  }
  if (perms.has(PERMISSIONS.ACTIVITY_VIEW)) recentActivity = await latestActivity();

  return sendSuccess(reply, "Dashboard loaded", {
    cards,
    lowStock,
    recentActivity,
    access: {
      roleName: req.user.roleName ?? "No role",
      permissionCount: perms.size,
      modules: await describeAccess(perms),
      note: perms.size
        ? "This is what your role allows. Pages and buttons you can't use are hidden, and the server refuses them too."
        : "Your role has no permissions yet. Ask an administrator to grant some.",
    },
  });
};

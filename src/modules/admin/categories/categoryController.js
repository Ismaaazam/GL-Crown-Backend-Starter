// Products → Categories (categories.view / create / update / delete)
// Rules:
//   - names are unique (case-insensitive)
//   - a category that still has products can't be deleted (move them first)
//   - an inactive category stays on its products but can't be chosen for new ones
import { Op, col, fn, where as sqlWhere } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import { sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { PERMISSIONS } from "../../../utils/constants/rbacConstants.js";
import { diff, logActivity } from "../activity/activityHelpers.js";
import { actionsFor, getActorPermissions } from "../common/accessHelpers.js";
import Product from "../products/productModel.js";
import Category from "./categoryModel.js";

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// { categoryId: number of products }
const getProductCounts = async () => {
  const rows = await Product.findAll({
    attributes: ["categoryId", [fn("COUNT", col("id")), "count"]],
    where: { categoryId: { [Op.ne]: null } },
    group: ["categoryId"],
    raw: true,
  });
  return Object.fromEntries(rows.map((r) => [r.categoryId, Number(r.count)]));
};

const toRow = (perms, category, productCount) => {
  const inUse = productCount > 0;
  return {
    id: category.id,
    name: category.name,
    description: category.description ?? "",
    isActive: Boolean(category.isActive),
    statusLabel: category.isActive ? "Active" : "Inactive",
    productCount,
    productCountLabel: plural(productCount, "product"),
    canEdit: perms.has(PERMISSIONS.CATEGORIES_UPDATE),
    canDelete: perms.has(PERMISSIONS.CATEGORIES_DELETE) && !inUse,
    deleteBlockedReason: inUse
      ? `${productCount === 1 ? "1 product uses" : `${productCount} products use`} this category. Move them to another category first`
      : null,
  };
};

// Another category already has this name? (case-insensitive)
const isNameTaken = async (name, exceptId) => {
  const sameName = sqlWhere(fn("lower", col("name")), name.toLowerCase());
  const where = exceptId ? { [Op.and]: [sameName, { id: { [Op.ne]: exceptId } }] } : sameName;
  return Boolean(await Category.findOne({ where }));
};

const nameTaken = (reply) =>
  sendFailure(reply, 409, "A category with this name already exists", { fields: { name: "A category with this name already exists" } });

// ── GET /admin/categories?search= ───────────────────────────────────────────
export const listCategories = async (req, reply) => {
  const where = req.query.search ? { name: { [Op.iLike]: `%${req.query.search.trim()}%` } } : {};
  const categories = await Category.findAll({ where, order: [["name", "ASC"]] });
  const counts = await getProductCounts();
  const perms = await getActorPermissions(req);

  return sendSuccess(reply, "Categories loaded", {
    items: categories.map((c) => toRow(perms, c, counts[c.id] ?? 0)),
    actions: await actionsFor(req, "categories"),
    options: {
      statuses: [
        { value: "true", label: "Active" },
        { value: "false", label: "Inactive (kept on its products, can't be chosen for new ones)" },
      ],
    },
  });
};

// ── POST /admin/categories  { name, description, isActive } ────────────────
export const createCategory = async (req, reply) => {
  const name = req.body.name.trim();
  if (await isNameTaken(name)) return nameTaken(reply);

  const category = await sequelize.transaction(async (transaction) => {
    const created = await Category.create(
      {
        name,
        description: req.body.description?.trim() || null,
        isActive: req.body.isActive ?? true,
        createdBy: req.user.id,
        updatedBy: req.user.id,
      },
      { transaction }
    );
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.CATEGORY,
      action: AUDIT_ACTIONS.CREATE,
      entityId: created.id,
      entityName: name,
      summary: `Created category "${name}"`,
    });
    return created;
  });

  const perms = await getActorPermissions(req);
  return sendSuccess(reply, `Category "${name}" was created`, { category: toRow(perms, category, 0) }, 201);
};

// ── PUT /admin/categories/:id ───────────────────────────────────────────────
export const updateCategory = async (req, reply) => {
  const category = await Category.findByPk(req.params.id);
  if (!category) return sendFailure(reply, 404, "Category not found");

  const name = req.body.name.trim();
  if (await isNameTaken(name, category.id)) return nameTaken(reply);

  const data = {
    name,
    description: req.body.description?.trim() || null,
    isActive: req.body.isActive ?? category.isActive,
  };
  const changes = diff(category.get(), data, ["name", "description", "isActive"]);
  const productCount = (await getProductCounts())[category.id] ?? 0;
  const perms = await getActorPermissions(req);

  if (!Object.keys(changes).length) {
    return sendSuccess(reply, "No changes to save", { category: toRow(perms, category, productCount) });
  }

  // Readable summary: renamed "A" → "B", description, deactivated
  const described = [];
  if (changes.name) described.push(`renamed "${category.name}" → "${name}"`);
  if (changes.description) described.push("description");
  if (changes.isActive) described.push(data.isActive ? "activated" : "deactivated");

  await sequelize.transaction(async (transaction) => {
    await category.update({ ...data, updatedBy: req.user.id }, { transaction });
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.CATEGORY,
      action: AUDIT_ACTIONS.UPDATE,
      entityId: category.id,
      entityName: name,
      summary: `Category "${name}": ${described.join(", ")}`,
      changes,
      tags: changes.isActive ? [AUDIT_TAGS.STATUS] : [],
    });
  });
  return sendSuccess(reply, `Category "${name}" was updated`, { category: toRow(perms, category, productCount) });
};

// ── DELETE /admin/categories/:id ────────────────────────────────────────────
export const deleteCategory = async (req, reply) => {
  const category = await Category.findByPk(req.params.id);
  if (!category) return sendFailure(reply, 404, "Category not found");

  const productCount = (await getProductCounts())[category.id] ?? 0;
  const row = toRow(await getActorPermissions(req), category, productCount);
  if (row.deleteBlockedReason) return sendFailure(reply, 400, row.deleteBlockedReason);

  await sequelize.transaction(async (transaction) => {
    await category.destroy({ transaction });
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.CATEGORY,
      action: AUDIT_ACTIONS.DELETE,
      entityId: category.id,
      entityName: category.name,
      summary: `Deleted category "${category.name}"`,
    });
  });
  return sendSuccess(reply, `Category "${category.name}" was deleted`);
};

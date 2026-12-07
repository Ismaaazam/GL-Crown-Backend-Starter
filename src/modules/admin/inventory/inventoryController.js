// Products → Inventory (inventory.view / inventory.update)
// Stock levels of every product that isn't archived, and stock adjustments
// (+10 "Delivery from supplier", -2 "Damaged in storage").
import { Op, fn, col } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import { sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { PERMISSIONS } from "../../../utils/constants/rbacConstants.js";
import { logActivity } from "../activity/activityHelpers.js";
import { getActorPermissions, pageInfo, readPaging } from "../common/accessHelpers.js";
import Product from "../products/productModel.js";
import { LOW_STOCK_THRESHOLD, toPublicProduct } from "../products/productController.js";

const LEVEL_FILTERS = [
  { value: "", label: "All stock levels" },
  { value: "low", label: `Low stock (1–${LOW_STOCK_THRESHOLD})` },
  { value: "out", label: "Out of stock" },
  { value: "ok", label: "In stock" },
];

// SQL condition for each stock level
const LEVEL_WHERE = {
  low: { stock: { [Op.between]: [1, LOW_STOCK_THRESHOLD] } },
  out: { stock: { [Op.lte]: 0 } },
  ok: { stock: { [Op.gt]: LOW_STOCK_THRESHOLD } },
};

const NOT_ARCHIVED = { status: { [Op.ne]: "archived" } };
const withCategory = [{ association: "category", attributes: ["id", "name"] }];

// 5 → "+5", -2 → "-2"
const signed = (n) => (n > 0 ? `+${n}` : String(n));

const countAtLevel =(level) => Product.count({ where: { ...NOT_ARCHIVED, ...LEVEL_WHERE[level] } });

// ── GET /admin/inventory?level=&search=&page= ──────────────────────────────
export const listInventory = async (req, reply) => {
  const { level, search } = req.query;
  const paging = readPaging(req.query);

  const where = { ...NOT_ARCHIVED, ...(LEVEL_WHERE[level] ?? {}) };
  if (search) {
    const like = { [Op.iLike]: `%${search.trim()}%` };
    where[Op.or] = [{ name: like }, { sku: like }];
  }

  const { rows, count } = await Product.findAndCountAll({
    where,
    include: withCategory,
    order: [["stock", "ASC"], ["name", "ASC"]],
    limit: paging.limit,
    offset: paging.offset,
  });

  const unitsRow = await Product.findOne({
    where: NOT_ARCHIVED,
    attributes: [[fn("COALESCE", fn("SUM", col("stock")), 0), "units"]],
    raw: true,
  });
  const [ok, low, out] = await Promise.all([countAtLevel("ok"), countAtLevel("low"), countAtLevel("out")]);
  const perms = await getActorPermissions(req);

  return sendSuccess(reply, "Inventory loaded", {
    items: rows.map(toPublicProduct),
    pagination: pageInfo(paging, count),
    summary: [
      { key: "units", label: "Units in stock", value: String(unitsRow?.units ?? 0), tone: "navy" },
      { key: "ok", label: "In stock", value: String(ok), tone: "emerald" },
      { key: "low", label: "Low stock", value: String(low), tone: "amber" },
      { key: "out", label: "Out of stock", value: String(out), tone: "red" },
    ],
    note: `Low stock means ${LOW_STOCK_THRESHOLD} or fewer left. Archived products aren't listed.`,
    actions: { adjust: perms.has(PERMISSIONS.INVENTORY_UPDATE) },
    filters: LEVEL_FILTERS,
  });
};

// ── POST /admin/inventory/:id/adjust  { change, reason } ───────────────────
// The product row is locked while the change is applied, so two people adjusting
// at the same moment can't overwrite each other. Stock never drops below 0.
export const adjustStock = async (req, reply) => {
  const { change } = req.body;
  const reason = req.body.reason.trim();
  if (change === 0) {
    return sendFailure(reply, 400, "Enter how many units to add or remove", {
      fields: { change: "Use a positive number to add stock or a negative number to remove it" },
    });
  }

  // Returns { error } or { product, before, after }
  const result = await sequelize.transaction(async (transaction) => {
    const product = await Product.findByPk(req.params.id, { lock: transaction.LOCK.UPDATE, transaction });
    if (!product) return { error: { status: 404, message: "Product not found" } };
    if (product.status === "archived") {
      return { error: { status: 400, message: "Archived products can't be restocked. Change the product's status first" } };
    }

    const before = product.stock;
    const after = before + change;
    if (after < 0) {
      return {
        error: {
          status: 400,
          message: `Only ${before} in stock`,
          fields: { change: `Only ${before} in stock: you can remove at most ${before}` },
        },
      };
    }

    await product.update({ stock: after, updatedBy: req.user.id }, { transaction });
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.INVENTORY,
      action: AUDIT_ACTIONS.ADJUST,
      entityId: product.id,
      entityName: product.name,
      summary: `Stock of "${product.name}" ${signed(change)} (${before} → ${after}): ${reason}`,
      changes: { stock: { from: before, to: after }, reason },
      tags: [change > 0 ? AUDIT_TAGS.STOCK_IN : AUDIT_TAGS.STOCK_OUT],
    });
    return { product, before, after };
  });

  if (result.error) {
    const { status, message, fields } = result.error;
    return sendFailure(reply, status, message, fields ? { fields } : {});
  }

  const { product, before, after } = result;
  await product.reload({ include: withCategory });
  return sendSuccess(reply, `Stock of "${product.name}" changed ${signed(change)}: ${before} → ${after}`, {
    product: toPublicProduct(product),
  });
};

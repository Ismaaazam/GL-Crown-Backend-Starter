// ─────────────────────────────────────────────────────────────────────────────
// Inventory units: the ONLY code that changes a unit's state (InventoryItems).
//
//   available ──payment succeeds──▶ locked ──confirm window (15 min) ends──▶ sold
//   available ──admin, with a reason──▶ deleted
//
// Checkout reserves nothing. At payment the units are PICKED (row-locked in the database
// for the length of the payment), the card is charged, and only a successful charge marks
// them isLocked. Exactly confirmWindowMinutes() later they become sold (orderLifecycle.js).
//
// Products.stock is a cached count of a product's AVAILABLE units. Every function here
// that changes units recounts the products it touched, in the same transaction, and
// returns those stock changes so the caller can tell the admins (onStockChanged).
//
// Concurrency: units are picked with FOR UPDATE SKIP LOCKED, so two shoppers paying at the
// same moment never get the same serial number and never wait on each other: the second
// one gets other units, or "sold out" BEFORE their card is charged.
// ─────────────────────────────────────────────────────────────────────────────
import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import { addTo, formatDate, FORMATS, now } from "../../../utils/time.js";
import Product from "../products/productModel.js";
import InventoryItem from "./inventoryItemModel.js";

// How long paid units stay locked before they are confirmed as sold (minutes)
export const confirmWindowMinutes = () => Number(process.env.CONFIRM_WINDOW_MINUTES) || 15;

// WHERE for units that can be sold
export const AVAILABLE = { isSold: false, isLocked: false, isDeleted: false };

// ── Unit state (labels for the admin console) ───────────────────────────────
export const UNIT_STATUSES = [
  { value: "", label: "All statuses" },
  { value: "available", label: "Available" },
  { value: "locked", label: "Locked (paid, confirming)" },
  { value: "sold", label: "Sold" },
  { value: "deleted", label: "Deleted" },
];
export const UNIT_STATUS_WHERE = {
  available: AVAILABLE,
  locked: { isLocked: true },
  sold: { isSold: true },
  deleted: { isDeleted: true },
};

export const unitStatus = (u) => {
  if (u.isDeleted) return { value: "deleted", label: "Deleted", tone: "red" };
  if (u.isSold) return { value: "sold", label: "Sold", tone: "navy" };
  if (u.isLocked) return { value: "locked", label: "Locked", tone: "amber" };
  return { value: "available", label: "Available", tone: "emerald" };
};

// One line explaining the state, e.g. "Paid in order GLC-000012, becomes sold on Dec 8, 2026, 3:30 PM"
export const unitStatusNote = (u, orderNumber) => {
  if (u.isDeleted) return `Deleted on ${formatDate(u.deletedAt, FORMATS.DATE_TIME)}: ${u.deleteReason}`;
  if (u.isSold) return `Sold in order ${orderNumber ?? "(order removed)"} on ${formatDate(u.soldAt, FORMATS.DATE_TIME)}`;
  if (u.isLocked) return `Paid in order ${orderNumber ?? "?"}, becomes sold on ${formatDate(u.lockedUntil, FORMATS.DATE_TIME)}`;
  return "Free to sell";
};

// ── Stock cache ─────────────────────────────────────────────────────────────

// Products.stock = available units, for these products. Locks the product rows.
// Returns [{ product, before, after }] for the products whose stock changed.
export const recountStock = async (productIds, { transaction }) => {
  const ids = [...new Set(productIds)].filter(Boolean);
  if (!ids.length) return [];
  const products = await Product.findAll({
    where: { id: { [Op.in]: ids } },
    order: [["id", "ASC"]],
    lock: transaction.LOCK.UPDATE,
    transaction,
  });
  const counts = await sequelize.query(
    `SELECT "productId", COUNT(*)::int AS "n" FROM "InventoryItems"
      WHERE "productId" IN (:ids) AND "isSold" = false AND "isLocked" = false AND "isDeleted" = false
      GROUP BY "productId"`,
    { replacements: { ids }, type: QueryTypes.SELECT, transaction }
  );
  const available = new Map(counts.map((r) => [r.productId, r.n]));

  const changes = [];
  for (const product of products) {
    const before = product.stock;
    const after = available.get(product.id) ?? 0;
    if (before === after) continue;
    await product.update({ stock: after }, { transaction, hooks: false });
    changes.push({ product, before, after });
  }
  return changes;
};

// ── Lock (checkout) ─────────────────────────────────────────────────────────

// Pick `quantity` available units of each line, oldest batch first, and ROW-LOCK them in
// the database until `transaction` ends. Nothing is marked yet: call lockPickedUnits()
// after the charge succeeds. Another shopper paying meanwhile skips these rows.
// lines: [{ productId, quantity, orderItemId, unitPrice }]
// Returns { picked: [{ orderItemId, unitPrice, ids, serials }], short: [{ productId, wanted, got }] }.
export const pickUnitsForOrder = async (lines, { transaction }) => {
  const picked = [];
  const short = [];
  for (const { productId, quantity, orderItemId, unitPrice } of lines) {
    const rows = await sequelize.query(
      `SELECT "id", "serialNo" FROM "InventoryItems"
        WHERE "productId" = :productId AND "isSold" = false AND "isLocked" = false AND "isDeleted" = false
        ORDER BY "batchId" ASC, "id" ASC
        LIMIT :quantity
        FOR UPDATE SKIP LOCKED`,
      { replacements: { productId, quantity }, type: QueryTypes.SELECT, transaction }
    );
    if (rows.length < quantity) short.push({ productId, wanted: quantity, got: rows.length });
    else picked.push({ orderItemId, unitPrice, ids: rows.map((r) => r.id), serials: rows.map((r) => r.serialNo) });
  }
  return { picked, short };
};

// Payment succeeded: the picked units are locked to the order until the confirm window
// ends (then sellOrderUnits), and each records what the shopper paid for it. Returns { until }.
export const lockPickedUnits = async (orderId, picked, { transaction }) => {
  const at = now();
  const until = addTo(at, confirmWindowMinutes(), "minutes");
  for (const { orderItemId, unitPrice, ids } of picked) {
    await InventoryItem.update(
      { isLocked: true, orderId, orderItemId, soldPrice: unitPrice, lockedAt: at, lockedUntil: until },
      { where: { id: { [Op.in]: ids } }, transaction }
    );
  }
  return { until };
};

// ── Sell (confirm window ended) ─────────────────────────────────────────────
// The order's locked units become sold. Returns how many.
export const sellOrderUnits = async (orderId, { transaction }) => {
  const [count] = await InventoryItem.update(
    { isSold: true, isLocked: false, soldAt: now(), lockedUntil: null },
    { where: { orderId, isLocked: true, isSold: false }, transaction }
  );
  return count;
};

// ── Release (an order closed while its units were still locked) ─────────────
// The order's locked units go back to stock. Returns { count, stockChanges }.
export const releaseOrderUnits = async (orderId, { transaction }) => {
  const units = await InventoryItem.findAll({
    attributes: ["id", "productId"],
    where: { orderId, isLocked: true, isSold: false },
    lock: transaction.LOCK.UPDATE,
    transaction,
  });
  if (!units.length) return { count: 0, stockChanges: [] };
  await InventoryItem.update(
    { isLocked: false, orderId: null, orderItemId: null, soldPrice: null, lockedAt: null, lockedUntil: null },
    { where: { id: { [Op.in]: units.map((u) => u.id) } }, transaction }
  );
  const stockChanges = await recountStock(units.map((u) => u.productId), { transaction });
  return { count: units.length, stockChanges };
};

// ── Delete (admin, with a reason) ───────────────────────────────────────────
// where: which units (e.g. { id: [..] } or { batchId }). Only AVAILABLE units are deleted:
// a locked unit is paid for and a sold one has left; both are reported back.
// Returns { deleted: [units], skipped: [{ serialNo, reason }], stockChanges }.
export const deleteUnits = async (where, { reason, userId, transaction }) => {
  const units = await InventoryItem.findAll({ where, order: [["id", "ASC"]], lock: transaction.LOCK.UPDATE, transaction });
  const deletable = [];
  const skipped = [];
  for (const u of units) {
    if (u.isDeleted) skipped.push({ serialNo: u.serialNo, reason: "Already deleted" });
    else if (u.isSold) skipped.push({ serialNo: u.serialNo, reason: "Already sold" });
    else if (u.isLocked) skipped.push({ serialNo: u.serialNo, reason: "Locked: paid in an order, being confirmed as sold" });
    else deletable.push(u);
  }
  if (deletable.length) {
    await InventoryItem.update(
      { isDeleted: true, deletedAt: now(), deletedBy: userId, deleteReason: reason },
      { where: { id: { [Op.in]: deletable.map((u) => u.id) } }, transaction }
    );
  }
  const stockChanges = await recountStock(deletable.map((u) => u.productId), { transaction });
  return { deleted: deletable, skipped, stockChanges };
};

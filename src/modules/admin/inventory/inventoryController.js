// ─────────────────────────────────────────────────────────────────────────────
// Inventory (admin console): serial-numbered units, imported in batches.
//
//   GET  /admin/inventory                      products: available / locked / sold / deleted units
//   GET  /admin/inventory/units                every unit (serial), filterable
//   POST /admin/inventory/units/delete         mark units deleted       { unitIds, reason }
//   GET  /admin/inventory/batches              the batches, newest first
//   GET  /admin/inventory/batches/template     the Excel template (.xlsx)
//   POST /admin/inventory/batches/import       upload an Excel batch (multipart: file + reference, supplier, receivedAt, notes)
//   GET  /admin/inventory/batches/:id          one batch: its products (consolidated) and skipped rows
//   POST /admin/inventory/batches/:id/delete   mark every available unit of the batch deleted { reason }
//
// Stock only changes through units: a batch adds them, a payment sells them, an admin
// deletes them (with a reason). There is no "type a number" adjustment.
// Who may call each route: ROUTE_PERMISSIONS (utils/secuirty/accessRules.js).
// ─────────────────────────────────────────────────────────────────────────────
import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import { formatPrice, sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { PERMISSIONS } from "../../../utils/constants/rbacConstants.js";
import { formatDate, FORMATS } from "../../../utils/time.js";
import { logActivity } from "../activity/activityHelpers.js";
import { fullName, getActorPermissions, pageInfo, readPaging } from "../common/accessHelpers.js";
import { onStockChanged } from "../../notifications/notificationEvents.js";
import Product from "../products/productModel.js";
import { LOW_STOCK_THRESHOLD, toPublicProduct } from "../products/productController.js";
import User from "../user/userModel.js";
import { buildTemplate, importBatch, MAX_FILE_BYTES, MAX_ROWS, readBatchFile } from "./batchImport.js";
import InventoryBatch from "./inventoryBatchModel.js";
import InventoryBatchProduct from "./inventoryBatchProductModel.js";
import InventoryItem from "./inventoryItemModel.js";
import { deleteUnits, confirmWindowMinutes, UNIT_STATUSES, UNIT_STATUS_WHERE, unitStatus, unitStatusNote } from "./inventoryService.js";

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// ── Unit counts per product / per batch (one query) ─────────────────────────
// key: "productId" | "batchId";  where: extra SQL on InventoryItems (e.g. a batch)
const countUnits = async (key, ids, extra = "", replacements = {}) => {
  if (!ids.length) return new Map();
  const rows = await sequelize.query(
    `SELECT "${key}" AS "key",
            COUNT(*) FILTER (WHERE NOT "isSold" AND NOT "isLocked" AND NOT "isDeleted")::int AS "available",
            COUNT(*) FILTER (WHERE "isLocked")::int  AS "locked",
            COUNT(*) FILTER (WHERE "isSold")::int    AS "sold",
            COUNT(*) FILTER (WHERE "isDeleted")::int AS "deleted",
            COUNT(*)::int AS "total",
            COALESCE(SUM("soldPrice") FILTER (WHERE "isSold" OR "isLocked"), 0)::float AS "revenue",
            COALESCE(SUM("costPrice") FILTER (WHERE "isSold" OR "isLocked"), 0)::float AS "soldCost",
            COUNT(*) FILTER (WHERE ("isSold" OR "isLocked") AND "costPrice" IS NULL)::int AS "soldNoCost"
       FROM "InventoryItems"
      WHERE "${key}" IN (:ids) ${extra}
      GROUP BY "${key}"`,
    { replacements: { ids, ...replacements }, type: QueryTypes.SELECT }
  );
  return new Map(rows.map(({ key: id, ...counts }) => [id, counts]));
};
const NO_UNITS = { available: 0, locked: 0, sold: 0, deleted: 0, total: 0, revenue: 0, soldCost: 0, soldNoCost: 0 };
// Money of the sold (and paid, being confirmed) units: what they sold for, and the profit
// over their cost ("—" when none sold, or a sold unit has no cost, e.g. opening stock)
const moneyOf = (u) => ({
  revenueLabel: u.sold + u.locked ? formatPrice(u.revenue) : "—",
  profitLabel: u.sold + u.locked && !u.soldNoCost ? formatPrice(u.revenue - u.soldCost) : "—",
});
// Headers of the skipped-rows table (import result and batch page)
const SKIPPED_COLUMNS = { row: "Row", serialNo: "Serial no", sku: "SKU", reason: "Reason" };


// ── Products overview ───────────────────────────────────────────────────────
const LEVEL_FILTERS = [
  { value: "", label: "All stock levels" },
  { value: "low", label: `Low stock (1–${LOW_STOCK_THRESHOLD})` },
  { value: "out", label: "Out of stock" },
  { value: "ok", label: "In stock" },
];
const LEVEL_WHERE = {
  low: { stock: { [Op.between]: [1, LOW_STOCK_THRESHOLD] } },
  out: { stock: { [Op.lte]: 0 } },
  ok: { stock: { [Op.gt]: LOW_STOCK_THRESHOLD } },
};
const NOT_ARCHIVED = { status: { [Op.ne]: "archived" } };
const withCategory = [{ association: "category", attributes: ["id", "name"] }];

const actionsOf = async (req) => {
  const perms = await getActorPermissions(req);
  return { import: perms.has(PERMISSIONS.INVENTORY_UPDATE), delete: perms.has(PERMISSIONS.INVENTORY_DELETE) };
};

// ── GET /admin/inventory?level=&search=&page= ───────────────────────────────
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

  const [units, [totals], low, out, actions] = await Promise.all([
    countUnits("productId", rows.map((p) => p.id)),
    sequelize.query(
      `SELECT COUNT(*) FILTER (WHERE NOT "isSold" AND NOT "isLocked" AND NOT "isDeleted")::int AS "available",
              COUNT(*) FILTER (WHERE "isLocked")::int AS "locked",
              COUNT(*) FILTER (WHERE "isSold")::int   AS "sold",
              COUNT(*) FILTER (WHERE "isDeleted")::int AS "deleted"
         FROM "InventoryItems"`,
      { type: QueryTypes.SELECT }
    ),
    Product.count({ where: { ...NOT_ARCHIVED, ...LEVEL_WHERE.low } }),
    Product.count({ where: { ...NOT_ARCHIVED, ...LEVEL_WHERE.out } }),
    actionsOf(req),
  ]);

  return sendSuccess(reply, "Inventory loaded", {
    items: rows.map((p) => ({ ...toPublicProduct(p), units: units.get(p.id) ?? NO_UNITS })),
    pagination: pageInfo(paging, count),
    summary: [
      { key: "available", label: "Available units", value: String(totals.available), tone: "navy" },
      { key: "locked", label: "Locked (paid, confirming)", value: String(totals.locked), tone: "amber" },
      { key: "sold", label: "Sold units", value: String(totals.sold), tone: "emerald" },
      { key: "deleted", label: "Deleted units", value: String(totals.deleted), tone: "red" },
      { key: "low", label: "Low-stock products", value: String(low), tone: "amber" },
      { key: "out", label: "Out-of-stock products", value: String(out), tone: "red" },
    ],
    columns: { available: "Available", locked: "Locked", sold: "Sold", deleted: "Deleted", total: "Total units" },
    note:
      `Every unit has its own serial number and comes in through a batch (Excel import). ` +
      `A unit is locked when a shopper's payment for it succeeds, then marked sold ${confirmWindowMinutes()} minutes later. ` +
      `Low stock means ${LOW_STOCK_THRESHOLD} or fewer available. Archived products aren't listed.`,
    actions,
    filters: LEVEL_FILTERS,
    emptyMessage: "No products match. Try a different search or stock level.",
  });
};

// ── GET /admin/inventory/units?search=&productId=&batchId=&status=&page= ────
export const listUnits = async (req, reply) => {
  const { search, productId, batchId, status } = req.query;
  const paging = readPaging(req.query);

  const where = { ...(UNIT_STATUS_WHERE[status] ?? {}) };
  if (productId) where.productId = productId;
  if (batchId) where.batchId = batchId;
  if (search) where.serialNo = { [Op.iLike]: `%${search.trim()}%` };

  const { rows, count } = await InventoryItem.findAndCountAll({
    where,
    include: [
      { association: "product", attributes: ["id", "name", "sku", "price"] },
      { association: "batch", attributes: ["id", "batchCode"] },
      { association: "order", attributes: ["id", "orderNumber"] },
    ],
    order: [["id", "DESC"]],
    limit: paging.limit,
    offset: paging.offset,
  });
  const [products, batches, actions] = await Promise.all([
    productId ? Product.findByPk(productId, { attributes: ["id", "name", "sku"] }) : null,
    batchId ? InventoryBatch.findByPk(batchId, { attributes: ["id", "batchCode"] }) : null,
    actionsOf(req),
  ]);

  return sendSuccess(reply, "Units loaded", {
    items: rows.map((u) => {
      const s = unitStatus(u);
      return {
        id: u.id,
        serialNo: u.serialNo,
        product: u.product ? { id: u.product.id, name: u.product.name, sku: u.product.sku } : null,
        batch: u.batch ? { id: u.batch.id, batchCode: u.batch.batchCode } : null,
        orderNumber: u.order?.orderNumber ?? null,
        costPriceLabel: u.costPrice === null ? "—" : formatPrice(u.costPrice),
        // Batch price of this unit, or the product's price when its batch gave none
        salePriceLabel: u.salePrice !== null ? formatPrice(u.salePrice) : u.product ? `${formatPrice(u.product.price)} (product)` : "—",
        soldPriceLabel: u.soldPrice === null ? "—" : formatPrice(u.soldPrice),
        notes: u.notes ?? "",
        status: s.value,
        statusLabel: s.label,
        statusTone: s.tone,
        statusNote: unitStatusNote(u, u.order?.orderNumber),
        addedLabel: formatDate(u.createdAt, FORMATS.DATE),
        canDelete: actions.delete && s.value === "available",
      };
    }),
    pagination: pageInfo(paging, count),
    filters: { statuses: UNIT_STATUSES },
    // What the list is narrowed to (shown as removable chips)
    scope: {
      product: products ? { id: products.id, label: `${products.name} (${products.sku})` } : null,
      batch: batches ? { id: batches.id, label: batches.batchCode } : null,
    },
    actions,
    description: "Every serial-numbered unit and its state. Select available units to delete them, with a reason.",
    columns: { serialNo: "Serial no", product: "Product", batch: "Batch", cost: "Cost", price: "Price", sold: "Sold for", added: "Added", status: "Status" },
    labels: { deleteSelected: "Delete selected", selected: "selected", reasonLabel: "Reason", reasonHint: "Why these units are taken out of stock (e.g. damaged, lost). Kept with every unit." },
    emptyMessage: "No units match.",
  });
};

// ── POST /admin/inventory/units/delete  { unitIds, reason } ─────────────────
// The units become inactive: out of stock for good, kept as a record with the reason.
const runDelete = async (req, reply, where, scopeLabel) => {
  const reason = req.body.reason.trim();
  const result = await sequelize.transaction(async (transaction) => {
    const out = await deleteUnits(where, { reason, userId: req.user.id, transaction });
    if (!out.deleted.length) return out;
    await onStockChanged(out.stockChanges.filter((c) => c.product.status === "active"), { transaction, exceptUserId: req.user.id });
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.INVENTORY,
      action: AUDIT_ACTIONS.DELETE,
      entityName: scopeLabel,
      summary: `Deleted ${plural(out.deleted.length, "unit", "units")} (${scopeLabel}): ${reason}`,
      changes: { serials: out.deleted.map((u) => u.serialNo), reason },
      tags: [AUDIT_TAGS.STOCK_OUT, AUDIT_TAGS.UNITS_DELETED],
    });
    return out;
  });

  const skipped = result.skipped;
  if (!result.deleted.length) {
    return sendFailure(reply, 409, skipped.length ? "None of these units could be deleted" : "No units found", { skipped });
  }
  return sendSuccess(
    reply,
    `${plural(result.deleted.length, "unit was", "units were")} deleted` + (skipped.length ? `, ${plural(skipped.length, "unit was", "units were")} skipped` : ""),
    { deletedCount: result.deleted.length, skipped }
  );
};

export const deleteUnitsById = (req, reply) => {
  const ids = [...new Set(req.body.unitIds)];
  return runDelete(req, reply, { id: { [Op.in]: ids } }, plural(ids.length, "selected unit", "selected units"));
};

// ── POST /admin/inventory/batches/:id/delete  { reason } ────────────────────
export const deleteBatchUnits = async (req, reply) => {
  const batch = await InventoryBatch.findByPk(req.params.id);
  if (!batch) return sendFailure(reply, 404, "Batch not found");
  return runDelete(req, reply, { batchId: batch.id, ...UNIT_STATUS_WHERE.available }, `batch ${batch.batchCode}`);
};

// ── Batches ─────────────────────────────────────────────────────────────────
const creatorNames = async (batches) => {
  const ids = [...new Set(batches.map((b) => b.createdBy).filter(Boolean))];
  const users = ids.length ? await User.findAll({ where: { id: { [Op.in]: ids } }, attributes: ["id", "firstName", "lastName", "email"] }) : [];
  return new Map(users.map((u) => [u.id, fullName(u) || u.email]));
};

const toPublicBatch = (b, units, names) => ({
  id: b.id,
  batchCode: b.batchCode,
  reference: b.reference ?? "",
  supplier: b.supplier ?? "",
  receivedLabel: b.receivedAt ? formatDate(b.receivedAt, FORMATS.DATE) : "—",
  importedLabel: formatDate(b.createdAt, FORMATS.DATE_TIME),
  importedBy: names.get(b.createdBy) ?? "System",
  fileName: b.fileName ?? "",
  notes: b.notes ?? "",
  rowsLabel: `${plural(b.importedCount, "unit", "units")} imported` + (b.skippedCount ? `, ${plural(b.skippedCount, "row", "rows")} skipped` : ""),
  newProductCount: b.newProductCount,
  skippedCount: b.skippedCount,
  units: units ?? NO_UNITS,
});

// ── GET /admin/inventory/batches?search=&page= ──────────────────────────────
export const listBatches = async (req, reply) => {
  const paging = readPaging(req.query);
  const where = {};
  if (req.query.search) {
    const like = { [Op.iLike]: `%${req.query.search.trim()}%` };
    where[Op.or] = [{ batchCode: like }, { reference: like }, { supplier: like }];
  }
  const { rows, count } = await InventoryBatch.findAndCountAll({ where, order: [["id", "DESC"]], limit: paging.limit, offset: paging.offset });
  const [units, names, actions] = await Promise.all([countUnits("batchId", rows.map((b) => b.id)), creatorNames(rows), actionsOf(req)]);
  return sendSuccess(reply, "Batches loaded", {
    items: rows.map((b) => toPublicBatch(b, units.get(b.id), names)),
    pagination: pageInfo(paging, count),
    actions,
    description: "Each batch is one Excel import of serial-numbered units.",
    columns: { batch: "Batch", supplier: "Supplier", received: "Received", imported: "Imported", rows: "Rows", units: "Available / total" },
    skippedColumns: SKIPPED_COLUMNS,
    emptyMessage: "No batches yet. Import an Excel file of serial numbers to add stock.",
    importHelp: {
      title: "Import a batch",
      text: `One row per unit: Serial No and SKU are required. A new SKU needs Product Name and Price and is created as a draft product. Rows with a problem are skipped and listed; the rest are imported. Up to ${MAX_ROWS} units, ${MAX_FILE_BYTES / 1024 / 1024} MB.`,
      templateLabel: "Download the Excel template",
    },
  });
};

// ── GET /admin/inventory/batches/:id ────────────────────────────────────────
export const getBatch = async (req, reply) => {
  const batch = await InventoryBatch.findByPk(req.params.id, {
    include: [{ association: "products" }],
    order: [[{ model: InventoryBatchProduct, as: "products" }, "productName", "ASC"]],
  });
  if (!batch) return sendFailure(reply, 404, "Batch not found");

  const [byBatch, byProduct, names, actions] = await Promise.all([
    countUnits("batchId", [batch.id]),
    countUnits("productId", batch.products.map((p) => p.productId), `AND "batchId" = :batchId`, { batchId: batch.id }),
    creatorNames([batch]),
    actionsOf(req),
  ]);
  const units = byBatch.get(batch.id) ?? NO_UNITS;

  return sendSuccess(reply, "Batch loaded", {
    batch: toPublicBatch(batch, units, names),
    products: batch.products.map((p) => ({
      productId: p.productId,
      productName: p.productName,
      sku: p.sku,
      quantity: p.quantity,
      totalCostLabel: p.totalCost === null ? "—" : formatPrice(p.totalCost),
      unitCostLabel: p.unitCost === null ? "—" : formatPrice(p.unitCost),
      salePriceLabel: p.salePrice === null ? "—" : formatPrice(p.salePrice),
      ...moneyOf(byProduct.get(p.productId) ?? NO_UNITS),
      units: byProduct.get(p.productId) ?? NO_UNITS,
    })),
    skippedRows: batch.skippedRows ?? [],
    columns: {
      product: "Product",
      quantity: "Imported",
      available: "Available",
      locked: "Locked",
      sold: "Sold",
      deleted: "Deleted",
      unitCost: "Unit cost",
      salePrice: "Batch price",
      totalCost: "Total cost",
      revenue: "Sold for",
      profit: "Profit",
    },
    skippedColumns: SKIPPED_COLUMNS,
    skippedTitle: batch.skippedCount ? `${plural(batch.skippedCount, "row was", "rows were")} skipped when this batch was imported` : null,
    description: `Batch ${batch.batchCode}: what it brought in and where those units are now.`,
    actions: { ...actions, deleteBatch: actions.delete && units.available > 0 },
    deleteBatchHelp: `Deletes the ${plural(units.available, "available unit", "available units")} of this batch (sold and locked units are not touched).`,
  });
};

// ── GET /admin/inventory/batches/template ───────────────────────────────────
// JSON like every other answer (readable in the Network tab): the .xlsx travels as base64
// in data.file, and the console turns it back into the download.
export const downloadTemplate = async (req, reply) => {
  const buffer = Buffer.from(await buildTemplate());
  return sendSuccess(reply, "Template ready", {
    file: {
      fileName: "inventory-batch-template.xlsx",
      contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      size: buffer.length,
      contentBase64: buffer.toString("base64"),
    },
  });
};

// ── POST /admin/inventory/batches/import  (multipart/form-data) ─────────────
//   file        the .xlsx
//   reference, supplier, receivedAt (YYYY-MM-DD), notes   optional
const HEADER_LIMITS = { reference: 100, supplier: 150, notes: 1000 };
const XLSX_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/octet-stream", // some browsers send this for .xlsx
]);

export const importBatchFile = async (req, reply) => {
  if (!req.isMultipart()) return sendFailure(reply, 400, "Upload the Excel file as multipart/form-data (field \"file\")");

  const header = {};
  let file = null;
  try {
    for await (const part of req.parts()) {
      if (part.type === "file") {
        if (part.fieldname !== "file" || file) {
          await part.toBuffer();
          continue;
        }
        file = { name: part.filename, type: part.mimetype, buffer: await part.toBuffer() };
      } else if (["reference", "supplier", "receivedAt", "notes"].includes(part.fieldname)) {
        header[part.fieldname] = String(part.value ?? "").trim();
      }
    }
  } catch (err) {
    if (err.code === "FST_REQ_FILE_TOO_LARGE") return sendFailure(reply, 413, `The file is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB`);
    throw err;
  }

  const fields = {};
  if (!file) fields.file = "Choose the Excel file to import";
  else if (!/\.xlsx$/i.test(file.name ?? "") || !XLSX_TYPES.has(file.type)) fields.file = "Only Excel .xlsx files can be imported";
  for (const [key, max] of Object.entries(HEADER_LIMITS)) if ((header[key] ?? "").length > max) fields[key] = `At most ${max} characters`;
  if (header.receivedAt && !/^\d{4}-\d{2}-\d{2}$/.test(header.receivedAt)) fields.receivedAt = "Use a date like 2026-12-08";
  if (Object.keys(fields).length) return sendFailure(reply, 400, Object.values(fields)[0], { fields });

  const read = await readBatchFile(file.buffer);
  if (read.error) return sendFailure(reply, 400, read.error, { fields: { file: read.error } });

  const result = await importBatch(req, read.rows, { ...header, fileName: file.name });
  if (result.error) return sendFailure(reply, 422, result.error, { skipped: result.skipped });

  const { batch, imported, skipped, newProducts } = result;
  return sendSuccess(
    reply,
    `Batch ${batch.batchCode} imported: ${plural(imported, "unit", "units")}` +
      (skipped.length ? `, ${plural(skipped.length, "row", "rows")} skipped` : "") +
      (newProducts ? `. ${plural(newProducts, "new product was", "new products were")} created as draft: set them Active in Products to sell them.` : ""),
    { batchId: batch.id, batchCode: batch.batchCode, imported, skipped, newProducts },
    201
  );
};

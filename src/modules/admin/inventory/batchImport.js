// ─────────────────────────────────────────────────────────────────────────────
// Batch import: an Excel file (.xlsx) of serial-numbered units → one InventoryBatch.
//
// One row = one physical unit. Columns (first row = headers, any order, case ignored):
//   Serial No      required, unique across ALL stock
//   SKU            required. An existing product's SKU, or a NEW one:
//   Product Name   required for a new SKU (ignored for an existing one)
//   Price          required for a new SKU (its product price). Any SKU: this batch's selling
//                  price for the unit (InventoryItems.salePrice), kept for batch pricing
//   Category       optional, new SKU only: an active category's name
//   Cost Price     REQUIRED, what this unit cost
//   Notes          optional
//
// A new SKU creates the product as DRAFT, so it isn't in the shop until someone checks
// it and sets it Active. Valid rows are imported; invalid ones are skipped and listed
// with the reason (row number as in Excel). No valid row → nothing is created.
// ─────────────────────────────────────────────────────────────────────────────
import ExcelJS from "exceljs";
import { Op } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { logActivity } from "../activity/activityHelpers.js";
import { onStockChanged } from "../../notifications/notificationEvents.js";
import Category from "../categories/categoryModel.js";
import Product from "../products/productModel.js";
import InventoryBatch from "./inventoryBatchModel.js";
import InventoryBatchProduct from "./inventoryBatchProductModel.js";
import InventoryItem from "./inventoryItemModel.js";
import { recountStock } from "./inventoryService.js";

export const MAX_ROWS = 5000;
export const MAX_FILE_BYTES = 5 * 1024 * 1024;

// Header text → field. Several spellings are accepted.
const COLUMNS = {
  serialNo: ["serial no", "serial number", "serial", "serial no.", "s/n", "sn"],
  sku: ["sku", "product sku"],
  name: ["product name", "name", "product"],
  price: ["price", "selling price", "sale price"],
  category: ["category"],
  costPrice: ["cost price", "cost", "unit cost"],
  notes: ["notes", "note", "remarks"],
};
const TEMPLATE_HEADERS = ["Serial No", "SKU", "Product Name", "Price", "Category", "Cost Price", "Notes"];

const SERIAL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9\-_/.#]*$/;

// An Excel cell → trimmed text ("" when empty). Handles formulas, rich text, links, dates.
const cellText = (value) => {
  if (value === null || value === undefined) return "";
  if (typeof value === "object") {
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    if ("result" in value) return cellText(value.result); // formula
    if ("richText" in value) return value.richText.map((r) => r.text).join("").trim();
    if ("text" in value) return cellText(value.text); // hyperlink
    return "";
  }
  return String(value).trim();
};

// "1,299.50" / "$80" / 80 → 80 (or NaN)
const toMoney = (text) => (text === "" ? null : Number(String(text).replace(/[$,\s]/g, "")));
const validMoney = (n) => n === null || (Number.isFinite(n) && n >= 0 && n <= 9999999999);

// ── Read the file ───────────────────────────────────────────────────────────
// Returns { rows: [{ row, serialNo, sku, name, price, category, costPrice, notes }] } or { error }
export const readBatchFile = async (buffer) => {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return { error: "This file couldn't be read. Upload an Excel file (.xlsx), e.g. the template." };
  }
  const sheet = workbook.worksheets.find((ws) => ws.actualRowCount > 0);
  if (!sheet) return { error: "The file is empty." };

  // Header row: the first row with any text
  let headerRow = null;
  sheet.eachRow({ includeEmpty: false }, (row) => {
    if (!headerRow) headerRow = row;
  });
  const columnOf = {};
  headerRow.eachCell({ includeEmpty: false }, (cell, col) => {
    const text = cellText(cell.value).toLowerCase();
    for (const [field, names] of Object.entries(COLUMNS)) if (names.includes(text) && !columnOf[field]) columnOf[field] = col;
  });
  const REQUIRED_HEADERS = { serialNo: "Serial No", sku: "SKU", costPrice: "Cost Price" };
  const missing = Object.keys(REQUIRED_HEADERS).filter((f) => !columnOf[f]);
  if (missing.length) {
    return { error: `The first row must have the column headers. Missing: ${missing.map((f) => REQUIRED_HEADERS[f]).join(", ")}.` };
  }

  const rows = [];
  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber <= headerRow.number) return;
    const get = (field) => (columnOf[field] ? cellText(row.getCell(columnOf[field]).value) : "");
    const values = Object.fromEntries(Object.keys(COLUMNS).map((f) => [f, get(f)]));
    if (Object.values(values).every((v) => v === "")) return; // blank line
    rows.push({ row: rowNumber, ...values });
  });
  if (!rows.length) return { error: "The file has headers but no rows of units." };
  if (rows.length > MAX_ROWS) return { error: `A batch can have at most ${MAX_ROWS} units; this file has ${rows.length}. Split it into smaller files.` };
  return { rows };
};

// ── Check the rows ──────────────────────────────────────────────────────────
// Returns { valid: [...rows with productKey, costPrice], skipped: [{ row, serialNo, sku, reason }], newProducts: Map(sku → data) }
const checkRows = async (rows) => {
  const skipped = [];
  const skip = (r, reason) => skipped.push({ row: r.row, serialNo: r.serialNo || null, sku: r.sku || null, reason });

  const skus = [...new Set(rows.map((r) => r.sku.toUpperCase()).filter(Boolean))];
  const serials = [...new Set(rows.map((r) => r.serialNo).filter(Boolean))];
  const [products, existingUnits, categories] = await Promise.all([
    Product.findAll({ where: { sku: { [Op.in]: skus } }, attributes: ["id", "sku", "name", "status"] }),
    InventoryItem.findAll({
      where: { serialNo: { [Op.in]: serials } },
      attributes: ["serialNo"],
      include: [{ association: "batch", attributes: ["batchCode"] }],
    }),
    Category.findAll({ attributes: ["id", "name", "isActive"] }),
  ]);
  const productBySku = new Map(products.map((p) => [p.sku, p]));
  const inStock = new Map(existingUnits.map((u) => [u.serialNo.toLowerCase(), u.batch?.batchCode]));
  const categoryByName = new Map(categories.map((c) => [c.name.toLowerCase(), c]));

  const seenSerial = new Map(); // serial (lower case) → row number
  const newProducts = new Map(); // SKU → { name, price, categoryId, firstRow }
  const valid = [];

  for (const r of rows) {
    const sku = r.sku.toUpperCase();
    const serialKey = r.serialNo.toLowerCase();
    if (!r.serialNo) { skip(r, "Serial No is empty"); continue; }
    if (r.serialNo.length > 100) { skip(r, "Serial No is longer than 100 characters"); continue; }
    if (!SERIAL_PATTERN.test(r.serialNo)) { skip(r, "Serial No can only have letters, numbers and - _ / . #"); continue; }
    if (!sku) { skip(r, "SKU is empty"); continue; }
    if (sku.length > 50) { skip(r, "SKU is longer than 50 characters"); continue; }
    if (seenSerial.has(serialKey)) { skip(r, `Serial No ${r.serialNo} is already on row ${seenSerial.get(serialKey)} of this file`); continue; }
    if (inStock.has(serialKey)) { skip(r, `Serial No ${r.serialNo} is already in stock (batch ${inStock.get(serialKey) ?? "?"})`); continue; }

    const costPrice = toMoney(r.costPrice);
    if (costPrice === null) { skip(r, "Cost Price is empty: every unit needs its cost"); continue; }
    if (!validMoney(costPrice)) { skip(r, `Cost Price "${r.costPrice}" isn't a valid amount`); continue; }
    const salePrice = toMoney(r.price);
    if (!validMoney(salePrice)) { skip(r, `Price "${r.price}" isn't a valid amount`); continue; }

    if (!productBySku.has(sku) && !newProducts.has(sku)) {
      // A new product: this row must describe it
      const price = salePrice;
      if (!r.name) { skip(r, `SKU ${sku} is new: Product Name is required to create it`); continue; }
      if (r.name.length > 150) { skip(r, "Product Name is longer than 150 characters"); continue; }
      if (price === null || !validMoney(price)) { skip(r, `SKU ${sku} is new: a valid Price is required to create it`); continue; }
      let categoryId = null;
      if (r.category) {
        const category = categoryByName.get(r.category.toLowerCase());
        if (!category) { skip(r, `Category "${r.category}" doesn't exist`); continue; }
        if (!category.isActive) { skip(r, `Category "${category.name}" is inactive`); continue; }
        categoryId = category.id;
      }
      newProducts.set(sku, { name: r.name, price, categoryId, firstRow: r.row });
    }

    seenSerial.set(serialKey, r.row);
    valid.push({ ...r, sku, costPrice, salePrice, notes: r.notes ? r.notes.slice(0, 500) : null });
  }
  return { valid, skipped, newProducts, productBySku };
};

// ── Import ──────────────────────────────────────────────────────────────────
// header: { reference, supplier, receivedAt, notes, fileName }
// Returns { batch, imported, skipped, newProducts } or { error, skipped }
export const importBatch = async (req, rows, header) => {
  const { valid, skipped, newProducts, productBySku } = await checkRows(rows);
  if (!valid.length) return { error: "No row in this file could be imported. Fix the rows listed below and upload it again.", skipped };

  const result = await sequelize.transaction(async (transaction) => {
    const batch = await InventoryBatch.create(
      {
        reference: header.reference || null,
        supplier: header.supplier || null,
        receivedAt: header.receivedAt || null,
        notes: header.notes || null,
        fileName: header.fileName || null,
        totalRows: rows.length,
        importedCount: valid.length,
        skippedCount: skipped.length,
        skippedRows: skipped,
        newProductCount: newProducts.size,
        createdBy: req.user.id,
      },
      { transaction }
    );
    const batchCode = `BATCH-${String(batch.id).padStart(6, "0")}`;
    await batch.update({ batchCode }, { transaction });

    // New products: DRAFT, no stock yet (the units below give them their stock)
    const products = new Map(productBySku);
    for (const [sku, p] of newProducts) {
      const created = await Product.create(
        { name: p.name, sku, price: p.price, categoryId: p.categoryId, stock: 0, status: "draft", createdBy: req.user.id, updatedBy: req.user.id },
        { transaction }
      );
      products.set(sku, created);
      await logActivity(req, transaction, {
        entity: AUDIT_ENTITIES.PRODUCT,
        action: AUDIT_ACTIONS.CREATE,
        entityId: created.id,
        entityName: created.name,
        summary: `Created product "${created.name}" (${sku}) as draft from batch ${batchCode}`,
      });
    }

    // The units
    await InventoryItem.bulkCreate(
      valid.map((r) => ({
        serialNo: r.serialNo,
        productId: products.get(r.sku).id,
        batchId: batch.id,
        costPrice: r.costPrice,
        salePrice: r.salePrice,
        notes: r.notes,
        createdBy: req.user.id,
      })),
      { transaction }
    );

    // Consolidated record: one row per product in the batch
    const perProduct = new Map();
    for (const r of valid) {
      const entry = perProduct.get(r.sku) ?? { quantity: 0, cost: 0, hasCost: false, prices: new Set() };
      entry.quantity += 1;
      if (r.salePrice !== null) entry.prices.add(r.salePrice);
      if (r.costPrice !== null) {
        entry.cost += Math.round(r.costPrice * 100);
        entry.hasCost = true;
      }
      perProduct.set(r.sku, entry);
    }
    await InventoryBatchProduct.bulkCreate(
      [...perProduct].map(([sku, e]) => {
        const p = products.get(sku);
        return {
          batchId: batch.id,
          productId: p.id,
          productName: p.name,
          sku,
          quantity: e.quantity,
          totalCost: e.hasCost ? (e.cost / 100).toFixed(2) : null,
          unitCost: e.hasCost ? (e.cost / 100 / e.quantity).toFixed(2) : null,
          salePrice: e.prices.size === 1 ? [...e.prices][0] : null, // one price for the whole batch
        };
      }),
      { transaction }
    );

    const stockChanges = await recountStock([...perProduct.keys()].map((sku) => products.get(sku).id), { transaction });
    await onStockChanged(stockChanges.filter((c) => c.product.status === "active"), { transaction, exceptUserId: req.user.id });

    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.BATCH,
      action: AUDIT_ACTIONS.IMPORT,
      entityId: batch.id,
      entityName: batchCode,
      summary:
        `Imported batch ${batchCode}: ${valid.length} ${valid.length === 1 ? "unit" : "units"} of ${perProduct.size} ${perProduct.size === 1 ? "product" : "products"}` +
        (skipped.length ? `, ${skipped.length} ${skipped.length === 1 ? "row" : "rows"} skipped` : "") +
        (newProducts.size ? `, ${newProducts.size} new ${newProducts.size === 1 ? "product" : "products"} created as draft` : ""),
      changes: Object.fromEntries([...perProduct].map(([sku, e]) => [`${products.get(sku).name} (${sku})`, { from: null, to: `+${e.quantity}` }])),
      tags: [AUDIT_TAGS.STOCK_IN],
    });
    return { batch };
  });

  return { batch: result.batch, imported: valid.length, skipped, newProducts: newProducts.size };
};

// ── Template ────────────────────────────────────────────────────────────────
// An .xlsx with the headers, two example rows, and a sheet that explains the columns.
export const buildTemplate = async () => {
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Units");
  sheet.addRow(TEMPLATE_HEADERS);
  sheet.addRow(["SN-0001", "GLC-001", "", 89.99, "", 45, "Existing product: Serial No, SKU and Cost Price are needed; Price = this batch's price"]);
  sheet.addRow(["SN-0002", "NEW-WATCH-01", "Classic Steel Watch", 199.99, "Watches", 120, "New SKU: Product Name and Price create the product (as draft)"]);
  sheet.getRow(1).font = { bold: true };
  sheet.columns.forEach((c, i) => (c.width = [16, 16, 28, 12, 16, 12, 50][i]));
  sheet.views = [{ state: "frozen", ySplit: 1 }];

  const help = workbook.addWorksheet("How to fill");
  help.addRows([
    ["Column", "Required", "What to put"],
    ["Serial No", "Yes", "The unit's unique serial number. Never used before, in any batch."],
    ["SKU", "Yes", "The product's SKU. A SKU that doesn't exist yet creates a new product (as draft)."],
    ["Product Name", "New SKU only", "Name of the new product. Ignored for an existing SKU."],
    ["Price", "New SKU: yes", "Selling price. Creates a new product's price; for any SKU it is saved as this batch's price for the unit (the shop still sells at the product's price)."],
    ["Category", "No", "New SKU only: the name of an active category."],
    ["Cost Price", "Yes", "What this unit cost you. Rows without it are skipped."],
    ["Notes", "No", "Anything about this unit (max 500 characters)."],
    [],
    ["One row = one unit. Rows with a problem are skipped and listed after the upload; the rest are imported."],
  ]);
  help.getRow(1).font = { bold: true };
  help.columns.forEach((c, i) => (c.width = [16, 14, 80][i]));
  return workbook.xlsx.writeBuffer();
};

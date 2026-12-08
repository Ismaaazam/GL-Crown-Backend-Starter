// ─────────────────────────────────────────────────────────────────────────────
// One-time move to serial-numbered stock (runs at start-up, does nothing once done).
//
//   1. Cart holds end: units held in shopper carts go back to Products.stock, and the
//      hold columns are dropped (a cart reserves nothing any more).
//   2. Opening stock: every unit that is in stock now gets an automatic serial number,
//      OPEN-<SKU>-0001, OPEN-<SKU>-0002, ..., in one batch "OPENING", so nothing
//      disappears from the shop. Runs only while no unit exists yet.
// Each step is one transaction: it happens completely or not at all.
// ─────────────────────────────────────────────────────────────────────────────
import { QueryTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

export const OPENING_BATCH_CODE = "OPENING";

const columnExists = async (table, column, transaction) =>
  (
    await sequelize.query(
      `SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = :table AND column_name = :column`,
      { replacements: { table, column }, type: QueryTypes.SELECT, transaction }
    )
  ).length > 0;

const endCartHolds = () =>
  sequelize.transaction(async (transaction) => {
    if (!(await columnExists("CartItems", "heldQuantity", transaction))) return 0;
    const [rows] = await sequelize.query(
      `UPDATE "Products" p SET "stock" = p."stock" + h."held"
         FROM (SELECT "productId", SUM("heldQuantity")::int AS "held" FROM "CartItems" WHERE "heldQuantity" > 0 GROUP BY "productId") h
        WHERE p."id" = h."productId"
        RETURNING p."id"`,
      { transaction }
    );
    await sequelize.query(`ALTER TABLE "CartItems" DROP COLUMN IF EXISTS "heldQuantity", DROP COLUMN IF EXISTS "reservedUntil";`, { transaction });
    return rows.length;
  });

const createOpeningBatch = () =>
  sequelize.transaction(async (transaction) => {
    const [{ units }] = await sequelize.query(`SELECT COUNT(*)::int AS "units" FROM "InventoryItems"`, { type: QueryTypes.SELECT, transaction });
    const [{ batches }] = await sequelize.query(`SELECT COUNT(*)::int AS "batches" FROM "InventoryBatches"`, { type: QueryTypes.SELECT, transaction });
    if (units > 0 || batches > 0) return null; // already on serial numbers

    const [{ inStock }] = await sequelize.query(`SELECT COALESCE(SUM("stock"), 0)::int AS "inStock" FROM "Products" WHERE "stock" > 0`, {
      type: QueryTypes.SELECT,
      transaction,
    });
    if (!inStock) return null;

    const [[batch]] = await sequelize.query(
      `INSERT INTO "InventoryBatches" ("batchCode", "reference", "notes", "receivedAt", "totalRows", "importedCount", "skippedCount", "skippedRows", "newProductCount", "createdAt", "updatedAt")
       VALUES (:code, 'Opening stock', 'Stock that existed before serial numbers. Serial numbers were generated automatically (OPEN-<SKU>-0001...).',
               CURRENT_DATE, :n, :n, 0, '[]'::jsonb, 0, NOW(), NOW())
       RETURNING "id"`,
      { replacements: { code: OPENING_BATCH_CODE, n: inStock }, transaction }
    );
    await sequelize.query(
      `INSERT INTO "InventoryItems" ("serialNo", "productId", "batchId", "isSold", "isLocked", "isDeleted", "notes", "createdAt", "updatedAt")
       SELECT 'OPEN-' || p."sku" || '-' || LPAD(g::text, 4, '0'), p."id", :batchId, false, false, false, 'Opening stock', NOW(), NOW()
         FROM "Products" p CROSS JOIN LATERAL generate_series(1, p."stock") g
        WHERE p."stock" > 0`,
      { replacements: { batchId: batch.id }, transaction }
    );
    await sequelize.query(
      `INSERT INTO "InventoryBatchProducts" ("batchId", "productId", "productName", "sku", "quantity", "totalCost", "createdAt", "updatedAt")
       SELECT :batchId, p."id", p."name", p."sku", p."stock", NULL, NOW(), NOW() FROM "Products" p WHERE p."stock" > 0`,
      { replacements: { batchId: batch.id }, transaction }
    );
    return inStock;
  });

export const migrateToSerialStock = async () => {
  const released = await endCartHolds();
  if (released) console.log(`[inventory] cart holds ended: held units of ${released} product(s) are back in stock`);
  const opening = await createOpeningBatch();
  if (opening) console.log(`[inventory] opening stock: ${opening} unit(s) given serial numbers in batch ${OPENING_BATCH_CODE}`);
};

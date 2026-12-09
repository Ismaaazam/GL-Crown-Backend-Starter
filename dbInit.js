import { migrateToSerialStock } from "./src/modules/admin/inventory/openingStock.js";
import sequelize from "./src/config/DBContext.js";
import { APP_TABLES } from "./src/config/models.js"; // registers all models so sync() knows about them
import { seedRolesPermissions } from "./src/modules/admin/rolesPermissions/rolesPermissionsHelpers.js";

// DB_SYNC options (set in .env):
//   create - create missing tables only, never touch existing ones (default)
//   alter  - create missing tables and alter existing ones to match the models
//   force  - DROP and recreate every table (all data is lost, dev only)
//   none   - skip sync
const SYNC_OPTIONS = {
  create: {},
  alter: { alter: true },
  force: { force: true },
};

export const syncDatabase = async (mode = process.env.DB_SYNC || "create") => {
  if (mode === "none") {
    console.log("DB sync skipped (DB_SYNC=none).");
    return;
  }
  const options = SYNC_OPTIONS[mode];
  if (!options) throw new Error(`Invalid DB_SYNC value "${mode}". Use create | alter | force | none.`);
  if (mode === "force" && process.env.NODE_ENV === "production") {
    throw new Error("DB_SYNC=force is not allowed in production.");
  }

  console.log(`DB Sync In Progress (mode: ${mode})...`);
  await sequelize.sync(options);
  console.log("Database tables synced successfully.");
};

// DB_SYNC=create never changes a table that already exists. Columns added to a model
// later are added here, per table. Every statement is safe to run on every startup.
const SCHEMA_UPDATES = {
  Products: [
    `ALTER TABLE "Products" ADD COLUMN IF NOT EXISTS "categoryId" INTEGER
       REFERENCES "Categories"("id") ON UPDATE CASCADE ON DELETE SET NULL;`,
    // Product picture: file name in public/products/ + its alt text (see src/utils/productImages.js)
    `ALTER TABLE "Products" ADD COLUMN IF NOT EXISTS "image" VARCHAR(255);`,
    `ALTER TABLE "Products" ADD COLUMN IF NOT EXISTS "imageAlt" VARCHAR(255);`,
  ],
  // Payment step (see src/modules/appRoutes/orders/orderLifecycle.js). ADD VALUE can't run
  // inside a transaction: each statement here runs on its own.
  Orders: [
    `ALTER TYPE "enum_Orders_status" ADD VALUE IF NOT EXISTS 'pending_payment';`,
    `ALTER TYPE "enum_Orders_status" ADD VALUE IF NOT EXISTS 'expired';`,
    `ALTER TYPE "enum_Orders_status" ADD VALUE IF NOT EXISTS 'confirmed';`,
    `ALTER TABLE "Orders" ADD COLUMN IF NOT EXISTS "confirmedAt" TIMESTAMP WITH TIME ZONE;`,
    `ALTER TABLE "Orders" ALTER COLUMN "status" SET DEFAULT 'pending_payment';`,
    `ALTER TABLE "Orders" ADD COLUMN IF NOT EXISTS "paymentDueAt" TIMESTAMP WITH TIME ZONE;`,
    `ALTER TABLE "Orders" ADD COLUMN IF NOT EXISTS "paidAt" TIMESTAMP WITH TIME ZONE;`,
    `ALTER TABLE "Orders" ADD COLUMN IF NOT EXISTS "closedAt" TIMESTAMP WITH TIME ZONE;`,
    `ALTER TABLE "Orders" ADD COLUMN IF NOT EXISTS "closeReason" VARCHAR(255);`,
    // Orders placed before payments existed count as paid when they were placed
    `UPDATE "Orders" SET "paidAt" = "createdAt" WHERE "status" = 'placed' AND "paidAt" IS NULL;`,
    // The expiry job: orders waiting for payment, by due time
    `CREATE INDEX IF NOT EXISTS "idx_orders_payment_due" ON "Orders" ("paymentDueAt") WHERE "status" = 'pending_payment';`,
  ],
  // Serial units: trace any unit by batch + product + order
  InventoryItems: [
    // Per-unit selling price from its batch, and what the shopper actually paid
    `ALTER TABLE "InventoryItems" ADD COLUMN IF NOT EXISTS "salePrice" DECIMAL(12, 2);`,
    `ALTER TABLE "InventoryItems" ADD COLUMN IF NOT EXISTS "soldPrice" DECIMAL(12, 2);`,
    // Units sold before soldPrice existed: the price on their order line
    `UPDATE "InventoryItems" i SET "soldPrice" = oi."unitPrice" FROM "OrderItems" oi
       WHERE oi."id" = i."orderItemId" AND i."soldPrice" IS NULL AND (i."isSold" OR i."isLocked");`,
    `CREATE INDEX IF NOT EXISTS "idx_inventory_batch_product" ON "InventoryItems" ("batchId", "productId");`,
    `CREATE INDEX IF NOT EXISTS "idx_inventory_product_batch" ON "InventoryItems" ("productId", "batchId");`,
    `CREATE INDEX IF NOT EXISTS "idx_inventory_order_item" ON "InventoryItems" ("orderItemId");`,
    // Replaced by idx_inventory_batch_product (its first column serves batch-only lookups)
    `DROP INDEX IF EXISTS "idx_inventory_batch";`,
  ],
  InventoryBatchProducts: [
    `ALTER TABLE "InventoryBatchProducts" ADD COLUMN IF NOT EXISTS "unitCost" DECIMAL(12, 2);`,
    `ALTER TABLE "InventoryBatchProducts" ADD COLUMN IF NOT EXISTS "salePrice" DECIMAL(12, 2);`,
    `UPDATE "InventoryBatchProducts" SET "unitCost" = ROUND("totalCost" / NULLIF("quantity", 0), 2)
       WHERE "unitCost" IS NULL AND "totalCost" IS NOT NULL;`,
  ],
  // Sign in with Google, shop customers only (src/utils/secuirty/googleAuth.js)
  Customers: [
    `ALTER TABLE "Customers" ADD COLUMN IF NOT EXISTS "googleId" VARCHAR(255);`,
    `CREATE UNIQUE INDEX IF NOT EXISTS "unique_customer_google_id" ON "Customers" ("googleId");`,
    // Customers who sign up with Google have no password
    `ALTER TABLE "Customers" ALTER COLUMN "password" DROP NOT NULL;`,
  ],
  // Activity log: entityName, changes, tags (see utils/constants/auditConstants.js)
  ActivityLogs: [
    `ALTER TABLE "ActivityLogs" ADD COLUMN IF NOT EXISTS "entityName" VARCHAR(255);`,
    `ALTER TABLE "ActivityLogs" ADD COLUMN IF NOT EXISTS "changes" JSONB;`,
    `ALTER TABLE "ActivityLogs" ADD COLUMN IF NOT EXISTS "tags" VARCHAR(30)[] NOT NULL DEFAULT '{}';`,
    // Fast tag lookups:  WHERE 'access' = ANY("tags")
    `CREATE INDEX IF NOT EXISTS "idx_activity_tags" ON "ActivityLogs" USING GIN ("tags");`,
    // Rows written before tags existed get them from their action: "product.update" → {product,update}
    `UPDATE "ActivityLogs" SET "tags" = ARRAY["entityType", split_part("action", '.', 2)]::VARCHAR(30)[]
       WHERE cardinality("tags") = 0;`,
  ],
};

export const applySchemaUpdates = async () => {
  const qi = sequelize.getQueryInterface();
  for (const [table, statements] of Object.entries(SCHEMA_UPDATES)) {
    if (!(await qi.tableExists(table))) continue; // DB_SYNC=none on an empty DB
    for (const sql of statements) await sequelize.query(sql);
  }
};

// Supabase exposes every table in the "public" schema through its REST API (anon /
// authenticated keys). Turning on Row Level Security with no policies blocks that API
// completely, so the tables can only be reached through this backend. The backend
// connects as the table owner, which RLS does not restrict.
export const lockDownTables = async () => {
  for (const table of APP_TABLES) {
    await sequelize.query(`ALTER TABLE IF EXISTS public."${table}" ENABLE ROW LEVEL SECURITY;`);
  }
  console.log("Row Level Security enabled on app tables (Supabase REST API access blocked).");
};

export const startDatabase = async () => {
  try {
    await sequelize.authenticate();
    console.log("✅ Database connection established.");

    await syncDatabase();
    await applySchemaUpdates();
    await migrateToSerialStock(); // one-time: cart holds end, opening stock gets serial numbers
    await lockDownTables();
    if (process.env.DB_SEED !== "false") await seedRolesPermissions();

    return sequelize;
  } catch (error) {
    console.error("Database Initialization Failed:", error);
    throw error; // the server must not start without a working DB
  }
};

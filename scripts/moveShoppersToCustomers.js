// One-time move: shop accounts (Users with userType "app") → the Customers table.
//
//   npm run move-shoppers
//
// What it does, in ONE transaction (all or nothing), and safe to run again:
//   1. creates Customers / CustomerSessions / CustomerPasswordResetLinks if missing
//   2. copies every app user into Customers (same email, name, phone, password hash,
//      so they keep signing in with the same password); existing customers are kept
//   3. Orders and CartItems: adds customerId, fills it by matching the email, then drops
//      the old userId column (and its foreign key to Users)
//   4. deletes the app users from Users (their old sessions and reset links go with them,
//      so shoppers simply sign in again)
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: path.join(root, `.env.${process.env.NODE_ENV || "development"}`), quiet: true });
process.env.NODE_ENV ||= "development";

const { default: sequelize } = await import("../src/config/DBContext.js");
const { Customer, CustomerSession, CustomerResetLink } = await import("../src/config/models.js");

sequelize.options.logging = false;
const qi = sequelize.getQueryInterface();
const hasColumn = async (table, column) => Boolean((await qi.describeTable(table).catch(() => ({})))[column]);

// Moves one table from "userId → Users" to "customerId → Customers"
const moveTable = async (table, { onDelete, transaction }) => {
  if (!(await qi.tableExists(table, { transaction }))) return console.log(`  ${table}: no table yet (created on next start)`);
  if (!(await hasColumn(table, "userId"))) return console.log(`  ${table}: already uses customerId`);

  await sequelize.query(`ALTER TABLE "${table}" ADD COLUMN IF NOT EXISTS "customerId" INTEGER;`, { transaction });
  const [, filled] = await sequelize.query(
    `UPDATE "${table}" t SET "customerId" = c."id"
       FROM "Users" u JOIN "Customers" c ON c."email" = lower(u."email")
      WHERE u."id" = t."userId" AND t."customerId" IS NULL;`,
    { transaction }
  );
  const [[{ orphans }]] = await sequelize.query(`SELECT count(*)::int AS orphans FROM "${table}" WHERE "customerId" IS NULL;`, { transaction });
  if (orphans) throw new Error(`${table}: ${orphans} row(s) belong to a user that is not a shop account. Nothing was changed.`);

  await sequelize.query(`ALTER TABLE "${table}" DROP COLUMN "userId";`, { transaction }); // its FK and indexes go with it
  await sequelize.query(`ALTER TABLE "${table}" ALTER COLUMN "customerId" SET NOT NULL;`, { transaction });
  await sequelize.query(
    `ALTER TABLE "${table}" ADD CONSTRAINT "${table}_customerId_fkey" FOREIGN KEY ("customerId")
       REFERENCES "Customers"("id") ON UPDATE CASCADE ON DELETE ${onDelete};`,
    { transaction }
  );
  console.log(`  ${table}: ${filled?.rowCount ?? 0} row(s) now point at Customers`);
};

try {
  await sequelize.authenticate();
  await Customer.sync();
  await CustomerSession.sync();
  await CustomerResetLink.sync();

  await sequelize.transaction(async (transaction) => {
    const [copied] = await sequelize.query(
      `INSERT INTO "Customers" ("firstName","lastName","email","phone","password","passwordChangeTime","status","createdAt","updatedAt")
       SELECT u."firstName", u."lastName", lower(u."email"), u."phone", u."password", u."passwordChangeTime",
              CASE WHEN u."isActive" AND u."status" = 'active' THEN 'active' ELSE 'disabled' END::"enum_Customers_status",
              u."createdAt", NOW()
         FROM "Users" u
        WHERE u."userType" = 'app' AND u."password" IS NOT NULL
       ON CONFLICT ("email") DO NOTHING
       RETURNING "id", "email";`,
      { transaction }
    );
    console.log(`Customers: ${copied.length} shop account(s) copied from Users${copied.length ? ": " + copied.map((c) => c.email).join(", ") : ""}`);

    await moveTable("Orders", { onDelete: "RESTRICT", transaction });
    await moveTable("CartItems", { onDelete: "CASCADE", transaction });
    if (await qi.tableExists("CartItems", { transaction })) {
      await sequelize.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS "unique_cart_customer_product" ON "CartItems" ("customerId","productId");`,
        { transaction }
      );
    }

    // Only app users that now exist as customers are removed from Users
    const [removed] = await sequelize.query(
      `DELETE FROM "Users" u USING "Customers" c
        WHERE u."userType" = 'app' AND c."email" = lower(u."email")
       RETURNING u."id", u."email";`,
      { transaction }
    );
    console.log(`Users: ${removed.length} shop account(s) removed (admin accounts untouched)`);
  });
  console.log("Done. Shoppers now sign in from the Customers table.");
} catch (err) {
  console.error("Move failed, nothing was changed:", err.message);
  process.exitCode = 1;
} finally {
  await sequelize.close();
}

import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// InventoryItems: ONE ROW PER PHYSICAL UNIT, identified by its unique serial number.
// This is the stock. Products.stock is only a cached count of this product's AVAILABLE
// units, recounted in the same transaction as every change here (inventoryService.recountStock).
//
// A unit is in exactly one state:
//   available  none of the flags
//   locked     isLocked: PAID for (payment succeeded), held until lockedUntil (15 min),
//              then confirmed as sold. No one else can buy it.
//   sold       isSold:   confirmed sale (orderId / orderItemId say where it went)
//   deleted    isDeleted: taken out of stock by an admin, with a reason (damaged, lost, ...)
const InventoryItem = sequelize.define(
  "InventoryItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    serialNo: { type: DataTypes.STRING(100), allowNull: false, unique: "unique_inventory_serial" },
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Products", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "RESTRICT", // a product with units can't be hard-deleted (archive it)
    },
    batchId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "InventoryBatches", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "RESTRICT",
    },
    // Money, per unit, so cost and price can differ from batch to batch (and unit to unit):
    //   costPrice  what this unit cost (required on import; null only for opening stock)
    //   salePrice  this unit's selling price from its batch's Excel "Price" (null = the
    //              product's price). Recorded for every batch; the shop still charges Products.price.
    //   soldPrice  what the shopper actually paid for this unit (set when the payment succeeds)
    costPrice: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    salePrice: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    soldPrice: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
    notes: { type: DataTypes.STRING(500), allowNull: true },

    // ── State ──
    isSold: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    isLocked: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    isDeleted: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },

    // Locked or sold: the order (and its line) the unit belongs to
    orderId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "Orders", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL",
    },
    orderItemId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "OrderItems", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL",
    },
    lockedAt: { type: DataTypes.DATE, allowNull: true },
    lockedUntil: { type: DataTypes.DATE, allowNull: true },
    soldAt: { type: DataTypes.DATE, allowNull: true },
    deletedAt: { type: DataTypes.DATE, allowNull: true },
    deletedBy: { type: DataTypes.INTEGER, allowNull: true },
    deleteReason: { type: DataTypes.STRING(500), allowNull: true },
    createdBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "InventoryItems",
    timestamps: true,
    indexes: [
      // Available units of a product, oldest first (what checkout locks)
      { fields: ["productId", "id"], where: { isSold: false, isLocked: false, isDeleted: false }, name: "idx_inventory_available" },
      // Tracing: batch → its products → units, and product → the batches it came in
      { fields: ["batchId", "productId"], name: "idx_inventory_batch_product" },
      { fields: ["productId", "batchId"], name: "idx_inventory_product_batch" },
      { fields: ["orderItemId"], name: "idx_inventory_order_item" },
      { fields: ["orderId"], name: "idx_inventory_order" },
      // The confirm job: paid units whose window ended
      { fields: ["lockedUntil"], where: { isLocked: true }, name: "idx_inventory_lock_expiry" },
    ],
  }
);

export default InventoryItem;

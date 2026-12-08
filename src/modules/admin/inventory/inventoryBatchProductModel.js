import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// InventoryBatchProducts: the consolidated record of a batch, one row per product in it
// (batch + product + how many units it brought in, what they cost, their batch price).
// Name and SKU are COPIED at import, so the record reads correctly after a rename.
// How many of those units are now sold / locked / deleted is counted live from InventoryItems.
const InventoryBatchProduct = sequelize.define(
  "InventoryBatchProduct",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    batchId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "InventoryBatches", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Products", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "RESTRICT", // a product that came in a batch keeps its history
    },
    productName: { type: DataTypes.STRING(150), allowNull: false },
    sku: { type: DataTypes.STRING(50), allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // units imported
    totalCost: { type: DataTypes.DECIMAL(14, 2), allowNull: true }, // sum of the units' cost prices (null = none given)
    unitCost: { type: DataTypes.DECIMAL(12, 2), allowNull: true }, // average cost per unit in this batch
    // This batch's selling price for the product: the one Price its rows gave (null = none,
    // or rows disagree: then each unit's salePrice has it)
    salePrice: { type: DataTypes.DECIMAL(12, 2), allowNull: true },
  },
  {
    tableName: "InventoryBatchProducts",
    timestamps: true,
    indexes: [{ unique: true, fields: ["batchId", "productId"], name: "unique_batch_product" }],
  }
);

export default InventoryBatchProduct;

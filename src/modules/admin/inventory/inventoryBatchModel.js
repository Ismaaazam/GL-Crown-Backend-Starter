import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// InventoryBatches: one row per Excel import (a delivery of serial-numbered units).
// batchCode is what people see and quote, e.g. "BATCH-000007" ("OPENING" for the one-time
// opening-stock batch made from the stock that existed before serial numbers).
// The import result is kept here too: how many rows were read, imported and skipped, and why.
const InventoryBatch = sequelize.define(
  "InventoryBatch",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    batchCode: { type: DataTypes.STRING(30), allowNull: true, unique: "unique_inventory_batch_code" }, // set right after insert, from the id
    reference: { type: DataTypes.STRING(100), allowNull: true }, // supplier invoice / delivery note number
    supplier: { type: DataTypes.STRING(150), allowNull: true },
    receivedAt: { type: DataTypes.DATEONLY, allowNull: true }, // day the delivery arrived
    notes: { type: DataTypes.STRING(1000), allowNull: true },
    fileName: { type: DataTypes.STRING(255), allowNull: true }, // the uploaded Excel file's name
    totalRows: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // data rows in the file
    importedCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // units created
    skippedCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    skippedRows: { type: DataTypes.JSONB, allowNull: false, defaultValue: [] }, // [{ row, serialNo, sku, reason }]
    newProductCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // products the file created (as draft)
    createdBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "InventoryBatches",
    timestamps: true,
  }
);

export default InventoryBatch;

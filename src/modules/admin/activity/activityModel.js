import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// ActivityLogs: the audit trail. One row per change made in the admin console.
//
// Reading a row in the DB:
//   createdAt   when                     2026-12-07 10:42
//   actorName   who (+ actorRole)        Ali Khan (Admin)
//   action      what was done            product.update
//   entityName  to which record          Wireless Earbuds Pro   (entityType + entityId point to it)
//   summary     one readable sentence    Updated product "Wireless Earbuds Pro" (price)
//   changes     exact before → after     {"price": {"from": 79.99, "to": 69.99}}
//   tags        for filtering            {product,update,price}   (see auditConstants.js)
//
// Names are copied in as text at the time of the change, so a row stays readable
// after the user or record is renamed or deleted. Rows are never edited.
const ActivityLog = sequelize.define(
  "ActivityLog",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    actorId: { type: DataTypes.INTEGER, allowNull: true }, // no FK: the log outlives deleted users
    actorName: { type: DataTypes.STRING(255), allowNull: true },
    actorRole: { type: DataTypes.STRING(45), allowNull: true },
    action: { type: DataTypes.STRING(45), allowNull: false }, // "<entity>.<action>", e.g. "product.create"
    entityType: { type: DataTypes.STRING(30), allowNull: false }, // user | role | product | category | inventory
    entityId: { type: DataTypes.INTEGER, allowNull: true },
    entityName: { type: DataTypes.STRING(255), allowNull: true },
    summary: { type: DataTypes.TEXT, allowNull: false },
    changes: { type: DataTypes.JSONB, allowNull: true }, // { field: { from, to } }
    tags: { type: DataTypes.ARRAY(DataTypes.STRING(30)), allowNull: false, defaultValue: [] },
    ipAddress: { type: DataTypes.STRING(64), allowNull: true },
  },
  {
    tableName: "ActivityLogs",
    timestamps: true,
    updatedAt: false, // entries are never edited
    // The GIN index on "tags" is created in dbInit.js (after the column is added to older tables)
    indexes: [
      { fields: ["createdAt"], name: "idx_activity_created" },
      { fields: ["entityType"], name: "idx_activity_entity" },
    ],
  }
);

export default ActivityLog;

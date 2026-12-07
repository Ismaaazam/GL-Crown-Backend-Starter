import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// RolePermissions: join table, which permissions each role has (many-to-many).
const RolePermission = sequelize.define(
  "RolePermission",
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    roleId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Roles", key: "roleId" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    permId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Permissions", key: "permId" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    createdBy: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
  },
  {
    tableName: "RolePermissions",
    timestamps: true,
    indexes: [{ unique: true, fields: ["roleId", "permId"], name: "unique_role_permission" }],
  }
);

export default RolePermission;

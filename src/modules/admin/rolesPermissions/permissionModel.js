import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Permissions: one row per thing that can be allowed, either
//   - an action  (permType "action"): name "users.create", module "users", action "create"
//   - a menu item (permType "menu"):  drives what the admin sidebar renders
const Permission = sequelize.define(
  "Permission",
  {
    permId: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    menuName: {
      type: DataTypes.STRING(45),
      allowNull: true,
    },
    name: {
      type: DataTypes.STRING(45), // unique key checked in code, e.g. "users.create"
      allowNull: false,
      unique: "unique_permission_name",
    },
    label: {
      type: DataTypes.STRING(45),
      allowNull: true,
    },
    parentElement: {
      type: DataTypes.STRING(45),
      allowNull: true,
    },
    module: {
      type: DataTypes.STRING(200),
      allowNull: true,
    },
    routeKey: {
      type: DataTypes.STRING(200),
      allowNull: true,
    },
    permType: {
      type: DataTypes.STRING(10), // "action" | "menu"
      allowNull: true,
    },
    action: {
      type: DataTypes.STRING(45), // "view" | "create" | "update" | "delete" | ...
      allowNull: true,
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
    isRender: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
    isRoot: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },
    displayPos: {
      type: DataTypes.DECIMAL(4, 2),
      allowNull: true,
    },
  },
  {
    tableName: "Permissions",
    timestamps: true,
  }
);

export default Permission;

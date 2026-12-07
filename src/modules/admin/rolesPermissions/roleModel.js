import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Roles: a named set of permissions, e.g. "Super Admin", "User".
const Role = sequelize.define(
  "Role",
  {
    roleId: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    name: {
      type: DataTypes.STRING(45),
      allowNull: false,
      unique: "unique_role_name",
    },
    roleType: {
      type: DataTypes.STRING(45), // matches Users.userType: "admin" | "app"
      allowNull: true,
    },
    isVisiable: {
      type: DataTypes.BOOLEAN, // false = hidden from role pickers (e.g. Super Admin)
      defaultValue: true,
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
    createdBy: {
      type: DataTypes.STRING(200),
      allowNull: true,
    },
    modifiedBy: {
      type: DataTypes.STRING(200),
      allowNull: true,
    },
  },
  {
    tableName: "Roles",
    timestamps: true,
  }
);

export default Role;

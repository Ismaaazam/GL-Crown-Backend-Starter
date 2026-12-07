import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Users: every account (admin panel users and app users).
// A user has exactly one role (roleId -> Roles.roleId).
const User = sequelize.define(
  "User",
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    firstName: {
      type: DataTypes.STRING(255),
      allowNull: false,
    },
    lastName: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    imgPublicKey: {
      type: DataTypes.STRING(45),
      allowNull: true,
    },
    image: {
      type: DataTypes.STRING(255),
      allowNull: true,
    },
    email: {
      type: DataTypes.STRING(100),
      allowNull: false,
      unique: "unique_email",
      // Always stored trimmed + lower-case, so "Ali@X.com" and "ali@x.com" are the same account
      set(value) {
        this.setDataValue("email", typeof value === "string" ? value.trim().toLowerCase() : value);
      },
    },
    password: {
      type: DataTypes.STRING(255), // bcrypt/argon2 hash, never plain text
      allowNull: true, // null for Google sign-in accounts
    },
    loginType: {
      type: DataTypes.ENUM("api", "google"),
      allowNull: false,
      defaultValue: "api",
    },
    passwordChangeTime: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    phone: {
      type: DataTypes.STRING(24),
      allowNull: true,
      unique: "unique_phone",
    },
    userType: {
      type: DataTypes.ENUM("admin", "app"),
      allowNull: false,
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
    isToken: {
      type: DataTypes.BOOLEAN,
      defaultValue: false,
    },
    token: {
      type: DataTypes.TEXT, // e.g. hashed refresh token / reset token
      allowNull: true,
    },
    roleId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "Roles", key: "roleId" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL",
    },
    status: {
      type: DataTypes.ENUM("active", "pending", "locked", "disabled", "deleted"),
      defaultValue: "active",
    },
    createdBy: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    updatedBy: {
      type: DataTypes.INTEGER,
      allowNull: true,
    },
    firstTimeLogin: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
  },
  {
    tableName: "Users",
    timestamps: true, // createdAt / updatedAt
    // Secrets are hidden by default. Use User.scope("withSecrets") in the auth module
    // when the password hash or token is really needed (login, refresh, reset).
    defaultScope: {
      attributes: { exclude: ["password", "token"] },
    },
    scopes: {
      withSecrets: { attributes: { include: ["password", "token"] } },
    },
  }
);

export default User;

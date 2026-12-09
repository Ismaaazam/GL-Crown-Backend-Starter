import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Customers: shoppers who sign up in the shop (portal) and buy. Kept apart from "Users"
// (admin console accounts): different table, sessions, reset links and tokens.
// An email can belong to an admin AND a customer; they are separate accounts.
const Customer = sequelize.define(
  "Customer",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    firstName: { type: DataTypes.STRING(255), allowNull: false },
    lastName: { type: DataTypes.STRING(255), allowNull: true },
    email: { type: DataTypes.STRING(100), allowNull: false, unique: "unique_customer_email" }, // stored lower-case
    phone: { type: DataTypes.STRING(24), allowNull: true, unique: "unique_customer_phone" },
    password: { type: DataTypes.STRING(255), allowNull: true }, // bcrypt hash, never sent out (see defaultScope). null = signed up with Google
    googleId: { type: DataTypes.STRING(255), allowNull: true, unique: "unique_customer_google_id" }, // Google "sub", set on first Google sign-in
    passwordChangeTime: { type: DataTypes.DATE, allowNull: true },
    status: { type: DataTypes.ENUM("active", "disabled"), allowNull: false, defaultValue: "active" },
    lastLoginAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "Customers",
    timestamps: true,
    defaultScope: { attributes: { exclude: ["password"] } },
    scopes: { withSecrets: { attributes: { include: ["password"] } } }, // login / password checks only
  }
);

export default Customer;

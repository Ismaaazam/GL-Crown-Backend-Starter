import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// CustomerPasswordResetLinks: "forgot password" links for customers (same rules as the
// admins' PasswordResetLinks: only a hash of the token is stored, one active link at a time).
const CustomerResetLink = sequelize.define(
  "CustomerResetLink",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    customerId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Customers", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    email: { type: DataTypes.STRING(100), allowNull: false },
    tokenHash: { type: DataTypes.STRING(64), allowNull: false, unique: "unique_customer_reset_token_hash" }, // SHA-256 hex
    noOfClicks: { type: DataTypes.INTEGER, defaultValue: 0 },
    validity: { type: DataTypes.DATE, allowNull: false }, // expiry (RESET_LINK_EXPIRY_MINUTES)
    usedAt: { type: DataTypes.DATE, allowNull: true },
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  {
    tableName: "CustomerPasswordResetLinks",
    timestamps: true,
  }
);

export default CustomerResetLink;

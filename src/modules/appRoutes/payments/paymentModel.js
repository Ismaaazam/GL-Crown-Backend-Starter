import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Payments: ONE ROW PER PAYMENT ATTEMPT on an order (a declined card, then a good one = 2 rows).
// The provider is "dummy" for now (see paymentGateway.js); a real gateway later writes the
// same rows with its own provider name and reference.
// Card data: only the brand and last 4 digits are ever stored, never the number or CVC.
const Payment = sequelize.define(
  "Payment",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    paymentRef: { type: DataTypes.STRING(40), allowNull: false, unique: "unique_payment_ref" }, // e.g. "pay_8f3a…" (the gateway's id)
    orderId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Orders", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "RESTRICT", // payments are financial records
    },
    customerId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Customers", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "RESTRICT",
    },
    provider: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "dummy" },
    method: { type: DataTypes.STRING(30), allowNull: false, defaultValue: "card" },
    amount: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    currency: { type: DataTypes.STRING(3), allowNull: false, defaultValue: "USD" },
    status: { type: DataTypes.ENUM("succeeded", "failed"), allowNull: false },
    cardBrand: { type: DataTypes.STRING(20), allowNull: true }, // "Visa", "Mastercard", ...
    cardLast4: { type: DataTypes.STRING(4), allowNull: true },
    cardHolder: { type: DataTypes.STRING(100), allowNull: true },
    failureCode: { type: DataTypes.STRING(40), allowNull: true }, // e.g. "card_declined", "insufficient_funds"
    failureMessage: { type: DataTypes.STRING(255), allowNull: true },
  },
  {
    tableName: "Payments",
    timestamps: true,
    indexes: [{ fields: ["orderId"], name: "idx_payments_order" }],
  }
);

export default Payment;

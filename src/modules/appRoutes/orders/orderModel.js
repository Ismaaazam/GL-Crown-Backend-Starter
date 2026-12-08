import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Orders: created by a signed-in customer at checkout.
// orderNumber is what the shopper sees, e.g. "GLC-000042".
//
//   pending_payment  created at checkout: nothing is reserved until it is paid
//   placed           paid: its units are LOCKED to it for the confirm window (15 min)
//   confirmed        the window ended: its units are SOLD
//   expired          (older orders) not paid in time
//   cancelled        cancelled by the shopper before paying
//   completed        fulfilled (for later use)
const Order = sequelize.define(
  "Order",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    orderNumber: { type: DataTypes.STRING(30), allowNull: true, unique: "unique_order_number" }, // set right after insert, from the id
    customerId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Customers", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "RESTRICT", // orders are records: a customer with orders can't be hard-deleted
    },
    status: {
      type: DataTypes.ENUM("pending_payment", "placed", "confirmed", "expired", "cancelled", "completed"),
      allowNull: false,
      defaultValue: "pending_payment",
    },
    itemCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // total units
    total: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    paymentDueAt: { type: DataTypes.DATE, allowNull: true }, // (older orders only) when their payment window ended
    paidAt: { type: DataTypes.DATE, allowNull: true },
    confirmedAt: { type: DataTypes.DATE, allowNull: true }, // when its units became sold
    closedAt: { type: DataTypes.DATE, allowNull: true }, // when it expired or was cancelled
    closeReason: { type: DataTypes.STRING(255), allowNull: true },
  },
  {
    tableName: "Orders",
    timestamps: true,
  }
);

export default Order;

import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Orders: placed by a signed-in customer at checkout (no payment step yet).
// orderNumber is what the shopper sees, e.g. "GLC-000042".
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
    status: { type: DataTypes.ENUM("placed", "cancelled", "completed"), allowNull: false, defaultValue: "placed" },
    itemCount: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 }, // total units
    total: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
  },
  {
    tableName: "Orders",
    timestamps: true,
  }
);

export default Order;

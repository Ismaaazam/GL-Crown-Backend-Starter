import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// OrderItems: what was bought in an order. Name, SKU and price are COPIED at checkout,
// so the order stays correct after the product is renamed, repriced or deleted.
const OrderItem = sequelize.define(
  "OrderItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    orderId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Orders", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    productId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "Products", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL", // keep the line even if the product is deleted later
    },
    productName: { type: DataTypes.STRING(150), allowNull: false },
    sku: { type: DataTypes.STRING(50), allowNull: false },
    image: { type: DataTypes.STRING(255), allowNull: true }, // picture file name at checkout
    unitPrice: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
    quantity: { type: DataTypes.INTEGER, allowNull: false },
    lineTotal: { type: DataTypes.DECIMAL(12, 2), allowNull: false },
  },
  {
    tableName: "OrderItems",
    timestamps: true,
  }
);

export default OrderItem;

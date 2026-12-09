import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// CartItems: the saved cart of a signed-in customer (Customers table). One row per product.
// Guests keep their cart in the browser (localStorage); it is merged in here when they sign in.
// A cart reserves NOTHING: units are locked only at checkout, for the payment window
// (see admin/inventory/inventoryService.js).
const CartItem = sequelize.define(
  "CartItem",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    customerId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Customers", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    productId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Products", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE", // a deleted product leaves every cart
    },
    quantity: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 1 },
  },
  {
    tableName: "CartItems",
    timestamps: true,
    indexes: [{ unique: true, fields: ["customerId", "productId"], name: "unique_cart_customer_product" }],
  }
);

export default CartItem;

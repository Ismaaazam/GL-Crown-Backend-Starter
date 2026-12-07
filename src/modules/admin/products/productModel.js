import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Products: the sample resource that roles & permissions are tried on
// (products.view / create / update / delete).
const Product = sequelize.define(
  "Product",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(150), allowNull: false },
    sku: { type: DataTypes.STRING(50), allowNull: false, unique: "unique_product_sku" }, // stock-keeping unit, e.g. "GLC-001"
    description: { type: DataTypes.TEXT, allowNull: true },
    categoryId: {
      type: DataTypes.INTEGER,
      allowNull: true,
      references: { model: "Categories", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "SET NULL",
    },
    price: { type: DataTypes.DECIMAL(12, 2), allowNull: false, defaultValue: 0 },
    stock: { type: DataTypes.INTEGER, allowNull: false, defaultValue: 0 },
    status: { type: DataTypes.ENUM("active", "draft", "archived"), allowNull: false, defaultValue: "active" },
    image: { type: DataTypes.STRING(255), allowNull: true }, // file name in gl-crown-portal/public/products/ (see utils/productImages.js)
    imageAlt: { type: DataTypes.STRING(255), allowNull: true }, // alt text for the picture; empty = product name
    createdBy: { type: DataTypes.INTEGER, allowNull: true },
    updatedBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "Products",
    timestamps: true,
  }
);

export default Product;

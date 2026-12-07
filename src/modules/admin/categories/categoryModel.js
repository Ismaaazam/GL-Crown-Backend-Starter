import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Categories: groups of products (Products → Categories page).
// A product has at most one category (Products.categoryId).
const Category = sequelize.define(
  "Category",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    name: { type: DataTypes.STRING(80), allowNull: false, unique: "unique_category_name" },
    description: { type: DataTypes.STRING(255), allowNull: true },
    isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true }, // inactive: can't be picked for products
    createdBy: { type: DataTypes.INTEGER, allowNull: true },
    updatedBy: { type: DataTypes.INTEGER, allowNull: true },
  },
  {
    tableName: "Categories",
    timestamps: true,
  }
);

export default Category;

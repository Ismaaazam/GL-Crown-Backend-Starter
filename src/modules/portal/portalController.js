// ─────────────────────────────────────────────────────────────────────────────
// Public product portal (read-only)
// ─────────────────────────────────────────────────────────────────────────────
//   GET /portal/products?page=&limit=&search=&category=   active products + category filter
//   GET /portal/products/by-category?search=&perSection=  active products, one section per category
//   GET /portal/products/:id                              one active product
//
// Images: the portal (Next.js) keeps the files in its own public/products/ folder.
// We send only the file name from the database (image) and its alt text (imageAlt);
// the portal builds the address itself:  src = "/products/" + image
// ─────────────────────────────────────────────────────────────────────────────
import { Op } from "sequelize";
import { sendFailure, sendSuccess } from "../../utils/commonUtil.js";
import { pageInfo } from "../admin/common/accessHelpers.js";
import Category from "../admin/categories/categoryModel.js";
import Product from "../admin/products/productModel.js";
import { toPortalProduct } from "./portalProduct.js"; // what the shop shows for one product

const withCategory = [{ association: "category", attributes: ["id", "name"] }];
const ONLY_ACTIVE = { status: "active" };


// ── GET /portal/products ────────────────────────────────────────────────────
export const listPortalProducts = async (req, reply) => {
  const { search, category } = req.query;
  const limit = req.query.limit ?? 12;
  const page = req.query.page ?? 1;

  const where = { ...ONLY_ACTIVE };
  if (category) where.categoryId = category;
  if (search?.trim()) where.name = { [Op.iLike]: `%${search.trim()}%` };

  const { rows, count } = await Product.findAndCountAll({
    where,
    include: withCategory,
    order: [["createdAt", "DESC"]],
    limit,
    offset: (page - 1) * limit,
  });
  const categories = await Category.findAll({ where: { isActive: true }, order: [["name", "ASC"]] });

  return sendSuccess(reply, "Products loaded", {
    items: await Promise.all(rows.map(toPortalProduct)),
    pagination: pageInfo({ page, limit }, count),
    categories: [{ value: "", label: "All products" }, ...categories.map((c) => ({ value: String(c.id), label: c.name }))],
    emptyMessage: search || category ? "No products match your search." : "New pieces are on their way. Check back soon.",
  });
};

// ── GET /portal/products/by-category?search=&perSection= ────────────────────
// The shop's home page: one section per active category (A → Z), each with its newest
// products, then the products without a category last. Empty sections are left out.
// `filter` is the value the portal puts in ?category= for that section's "View all" link
// (null for the no-category section, which has no filter of its own).
const NO_CATEGORY_LABEL = "More from GL Crown";

export const listPortalProductsByCategory = async (req, reply) => {
  const { search } = req.query;
  const perSection = req.query.perSection ?? 8;

  const base = { ...ONLY_ACTIVE };
  if (search?.trim()) base.name = { [Op.iLike]: `%${search.trim()}%` };

  const categories = await Category.findAll({ where: { isActive: true }, order: [["name", "ASC"]] });
  const groups = [...categories.map((c) => ({ id: c.id, label: c.name })), { id: null, label: NO_CATEGORY_LABEL }];

  const sections = await Promise.all(
    groups.map(async ({ id, label }) => {
      const { rows, count } = await Product.findAndCountAll({
        where: { ...base, categoryId: id },
        include: withCategory,
        order: [["createdAt", "DESC"]],
        limit: perSection,
      });
      return {
        filter: id === null ? null : String(id),
        title: label,
        countLabel: `${count} ${count === 1 ? "product" : "products"}`,
        total: count,
        items: await Promise.all(rows.map(toPortalProduct)),
        viewAllLabel: id !== null && count > rows.length ? `View all ${count}` : null,
      };
    })
  );

  return sendSuccess(reply, "Products loaded", {
    sections: sections.filter((s) => s.total > 0),
    categories: [{ value: "", label: "All products" }, ...categories.map((c) => ({ value: String(c.id), label: c.name }))],
    emptyMessage: search ? "No products match your search." : "New pieces are on their way. Check back soon.",
  });
};

// ── GET /portal/products/:id ────────────────────────────────────────────────
export const getPortalProduct = async (req, reply) => {
  const product = await Product.findOne({ where: { id: req.params.id, ...ONLY_ACTIVE }, include: withCategory });
  if (!product) return sendFailure(reply, 404, "This product isn't available");
  return sendSuccess(reply, "Product loaded", { product: await toPortalProduct(product) });
};

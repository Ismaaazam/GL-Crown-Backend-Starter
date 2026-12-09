// Products CRUD (products.view / create / update / delete).
// The route permission is checked by the central hook before these handlers run.
import { ForeignKeyConstraintError, Op, UniqueConstraintError } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import { formatPrice, sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { listProductImages, productImageExists, productImageUrl } from "../../../utils/productImages.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { diff, logActivity, summarizeChanges } from "../activity/activityHelpers.js";
import { actionsFor, pageInfo, readPaging } from "../common/accessHelpers.js";
import Category from "../categories/categoryModel.js";
import InventoryItem from "../inventory/inventoryItemModel.js";
import Product from "./productModel.js";

export const LOW_STOCK_THRESHOLD = 5;

const STATUSES = [
  { value: "active", label: "Active" },
  { value: "draft", label: "Draft" },
  { value: "archived", label: "Archived" },
];

// Stock is NOT editable: it is the count of available serial units (Inventory → batches)
const EDITABLE_FIELDS = ["name", "sku", "description", "categoryId", "price", "status", "image", "imageAlt"];
const withCategory = [{ association: "category", attributes: ["id", "name"] }];

const stockInfo = (stock) => {
  if (stock <= 0) return { level: "out", label: "Out of stock" };
  if (stock <= LOW_STOCK_THRESHOLD) return { level: "low", label: `Low stock (${stock})` };
  return { level: "ok", label: `${stock} in stock` };
};

// Shape sent to the frontend (also used by inventory and dashboard)
export const toPublicProduct = (p) => ({
  id: p.id,
  name: p.name,
  sku: p.sku,
  description: p.description ?? "",
  categoryId: p.categoryId ?? null,
  categoryName: p.category?.name ?? "Uncategorized",
  price: Number(p.price),
  priceLabel: formatPrice(p.price),
  stock: p.stock, // AVAILABLE serial units (not sold, locked for a payment, or deleted). Read-only here.
  stockNote: "Stock comes from serial units: import a batch in Inventory to add stock.",
  stockInfo: stockInfo(p.stock),
  status: p.status,
  statusLabel: STATUSES.find((s) => s.value === p.status)?.label ?? p.status,
  image: p.image ?? null, // file name in public/products/
  imageAlt: p.imageAlt ?? "", // alt text for the picture ("" = the portal uses the product name)
  imageUrl: productImageUrl(p.image), // what <img src> loads
  updatedAt: p.updatedAt,
});

// Request body → clean values to save
const readBody = (body) => ({
  name: body.name.trim(),
  sku: body.sku.trim().toUpperCase(),
  description: body.description?.trim() || null,
  categoryId: body.categoryId ?? null,
  price: body.price,
  status: body.status,
  image: body.image?.trim() || null,
  imageAlt: body.imageAlt?.trim() || null,
});

// A NEW category choice must exist and be active. Keeping the current one is always fine.
const checkCategory = async (categoryId, currentCategoryId) => {
  if (!categoryId || categoryId === currentCategoryId) return null;
  const category = await Category.findByPk(categoryId);
  if (!category) return "Choose a category from the list";
  if (!category.isActive) return `"${category.name}" is inactive and can't be chosen`;
  return null;
};

const categoryError = (reply, message) => sendFailure(reply, 400, message, { fields: { categoryId: message } });

// The image must be a file that is really in public/products/
const IMAGE_MISSING = "Choose an image from the list (files in public/products)";
const imageError = (reply) => sendFailure(reply, 400, IMAGE_MISSING, { fields: { image: IMAGE_MISSING } });
const imageIsMissing = async (image) => Boolean(image) && !(await productImageExists(image));
const skuTaken = (reply) =>
  sendFailure(reply, 409, "A product with this SKU already exists", { fields: { sku: "This SKU is already used by another product" } });

// ── GET /admin/products?page=&limit=&search=&status=&categoryId= ────────────
export const listProducts = async (req, reply) => {
  const { status, categoryId, search } = req.query;
  const paging = readPaging(req.query);

  const where = {};
  if (status) where.status = status;
  if (categoryId) where.categoryId = categoryId;
  if (search) {
    const like = { [Op.iLike]: `%${search.trim()}%` };
    where[Op.or] = [{ name: like }, { sku: like }];
  }

  const { rows, count } = await Product.findAndCountAll({
    where,
    include: withCategory,
    order: [["id", "DESC"]],
    limit: paging.limit,
    offset: paging.offset,
  });
  const categories = await Category.findAll({ order: [["name", "ASC"]] });
  const toOption = (c) => ({ value: String(c.id), label: c.name });
  const images = await listProductImages();

  return sendSuccess(reply, "Products loaded", {
    items: rows.map(toPublicProduct),
    pagination: pageInfo(paging, count),
    actions: await actionsFor(req, "products"),
    options: {
      statuses: STATUSES,
      // Filter dropdown: every category. Form dropdown: active ones only.
      categoryFilter: [{ value: "", label: "All categories" }, ...categories.map(toOption)],
      categories: [{ value: "", label: "No category" }, ...categories.filter((c) => c.isActive).map(toOption)],
      // Form dropdown: every picture in public/products/, with its URL for the preview
      images: [{ value: "", label: "No image", url: null }, ...images.map((name) => ({ value: name, label: name, url: productImageUrl(name) }))],
    },
  });
};

// ── GET /admin/products/:id ─────────────────────────────────────────────────
export const getProduct = async (req, reply) => {
  const product = await Product.findByPk(req.params.id, { include: withCategory });
  if (!product) return sendFailure(reply, 404, "Product not found");
  return sendSuccess(reply, "Product loaded", { product: toPublicProduct(product) });
};

// ── POST /admin/products ────────────────────────────────────────────────────
export const createProduct = async (req, reply) => {
  const data = readBody(req.body);
  const badCategory = await checkCategory(data.categoryId);
  if (badCategory) return categoryError(reply, badCategory);
  if (await imageIsMissing(data.image)) return imageError(reply);

  try {
    const product = await sequelize.transaction(async (transaction) => {
      // No stock yet: units arrive through an inventory batch
      const created = await Product.create({ ...data, stock: 0, createdBy: req.user.id, updatedBy: req.user.id }, { transaction });
      await logActivity(req, transaction, {
        entity: AUDIT_ENTITIES.PRODUCT,
        action: AUDIT_ACTIONS.CREATE,
        entityId: created.id,
        entityName: created.name,
        summary: `Created product "${created.name}" (${created.sku})`,
      });
      return created;
    });
    await product.reload({ include: withCategory });
    return sendSuccess(reply, `Product "${product.name}" was created`, { product: toPublicProduct(product) }, 201);
  } catch (err) {
    if (err instanceof UniqueConstraintError) return skuTaken(reply);
    throw err;
  }
};

// ── PUT /admin/products/:id ─────────────────────────────────────────────────
export const updateProduct = async (req, reply) => {
  const product = await Product.findByPk(req.params.id, { include: withCategory });
  if (!product) return sendFailure(reply, 404, "Product not found");

  const data = readBody(req.body);
  const badCategory = await checkCategory(data.categoryId, product.categoryId);
  if (badCategory) return categoryError(reply, badCategory);
  if (data.image !== product.image && (await imageIsMissing(data.image))) return imageError(reply);

  // Price comes from the DB as text ("80.00"): compare it as a number
  const before = { ...product.get(), price: Number(product.price) };
  const changes = diff(before, data, EDITABLE_FIELDS);
  const changedFields = Object.keys(changes);
  if (!changedFields.length) return sendSuccess(reply, "No changes to save", { product: toPublicProduct(product) });

  // Log category NAMES ("Rings" → "Necklaces"), not ids
  if (changes.categoryId) {
    const newCategory = data.categoryId ? await Category.findByPk(data.categoryId) : null;
    changes.category = { from: product.category?.name ?? null, to: newCategory?.name ?? null };
    delete changes.categoryId;
  }

  const tags = [];
  if (changes.price) tags.push(AUDIT_TAGS.PRICE);
  if (changes.status) tags.push(AUDIT_TAGS.STATUS);

  // Carts reserve nothing: a product leaving the shop simply drops out of carts (with a
  // notice) the next time they are checked.
  try {
    await sequelize.transaction(async (transaction) => {
      await product.update({ ...data, updatedBy: req.user.id }, { transaction });
      await logActivity(req, transaction, {
        entity: AUDIT_ENTITIES.PRODUCT,
        action: AUDIT_ACTIONS.UPDATE,
        entityId: product.id,
        entityName: product.name,
        summary: `Updated product "${product.name}": ${summarizeChanges(changes)}`,
        changes,
        tags,
      });
    });
    await product.reload({ include: withCategory });
    return sendSuccess(reply, `Product "${product.name}" was updated`, { product: toPublicProduct(product) });
  } catch (err) {
    if (err instanceof UniqueConstraintError) return skuTaken(reply);
    throw err;
  }
};

// ── DELETE /admin/products/:id ──────────────────────────────────────────────
export const deleteProduct = async (req, reply) => {
  const product = await Product.findByPk(req.params.id);
  if (!product) return sendFailure(reply, 404, "Product not found");

  // A product with serial units (or orders) is a record: archive it instead
  const unitCount = await InventoryItem.count({ where: { productId: product.id } });
  if (unitCount) {
    return sendFailure(reply, 409, `"${product.name}" has ${unitCount} serial ${unitCount === 1 ? "unit" : "units"} in inventory, so it can't be deleted. Set its status to Archived instead.`);
  }

  try {
    await sequelize.transaction(async (transaction) => {
      await product.destroy({ transaction });
      await logActivity(req, transaction, {
        entity: AUDIT_ENTITIES.PRODUCT,
        action: AUDIT_ACTIONS.DELETE,
        entityId: product.id,
        entityName: product.name,
        summary: `Deleted product "${product.name}" (${product.sku})`,
      });
    });
  } catch (err) {
    if (err instanceof ForeignKeyConstraintError) {
      return sendFailure(reply, 409, `"${product.name}" is used by inventory batches, so it can't be deleted. Set its status to Archived instead.`);
    }
    throw err;
  }
  return sendSuccess(reply, `Product "${product.name}" was deleted`);
};

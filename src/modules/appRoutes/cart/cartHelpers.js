// ─────────────────────────────────────────────────────────────────────────────
// Cart rules: the ONE place that decides what a cart holds and what it costs.
// Used for guests (POST /portal/cart/preview, nothing saved) and signed-in shoppers
// (/app/cart/..., saved in CartItems).
//
//   - Only ACTIVE products can be in a cart. Others are removed, with a notice.
//   - A quantity never goes above the stock (and MAX_PER_PRODUCT). It is lowered, with a notice.
//   - Out of stock → removed, with a notice.
//   - Prices and totals are always worked out here from the current product prices.
//
// A "line" is { productId, quantity }: what the browser keeps in localStorage and what
// CartItems stores. buildCart() turns lines into what the portal shows.
// ─────────────────────────────────────────────────────────────────────────────
import { Op } from "sequelize";
import { formatPrice } from "../../../utils/commonUtil.js";
import Product from "../../admin/products/productModel.js";
import { maxQuantityFor, toPortalProduct } from "../../portal/portalProduct.js";
import CartItem from "./cartItemModel.js";

const withCategory = [{ association: "category", attributes: ["id", "name"] }];

// Money in whole cents, so totals never pick up floating point errors
export const toCents = (price) => Math.round(Number(price) * 100);
export const fromCents = (cents) => (cents / 100).toFixed(2);

// Clean up lines from a request: whole positive numbers, one line per product (later lines win)
export const normalizeLines = (lines = []) => {
  const byProduct = new Map();
  for (const { productId, quantity } of lines) {
    const id = Number(productId);
    const qty = Math.floor(Number(quantity));
    if (!Number.isInteger(id) || id < 1 || !Number.isFinite(qty)) continue;
    if (qty > 0) byProduct.set(id, qty);
    else byProduct.delete(id);
  }
  return [...byProduct].map(([productId, quantity]) => ({ productId, quantity }));
};

// Products for these ids, by id. `transaction` + `lock` are used at checkout.
export const loadProducts = async (ids, { transaction, lock } = {}) => {
  if (!ids.length) return new Map();
  const products = await Product.findAll({
    where: { id: { [Op.in]: ids } },
    include: lock ? undefined : withCategory, // FOR UPDATE can't lock through an outer join
    transaction,
    lock,
  });
  return new Map(products.map((p) => [p.id, p]));
};

// Lines + their products → the cart the portal shows.
// Returns { cart, lines, changed }:
//   cart    → sent to the portal (items, totals, notices)
//   lines   → the lines after the rules (what should be saved / kept in localStorage)
//   changed → true when the rules changed something (quantity lowered or item removed)
export const buildCart = async (inputLines, products) => {
  const items = [];
  const lines = [];
  const notices = [];
  let totalCents = 0;
  let itemCount = 0;

  for (const { productId, quantity } of inputLines) {
    const product = products.get(productId);
    const max = maxQuantityFor(product);

    if (!product || product.status !== "active") {
      notices.push(`${product?.name ?? "A product"} is no longer available and was removed from your cart.`);
      continue;
    }
    if (max <= 0) {
      notices.push(`${product.name} is out of stock and was removed from your cart.`);
      continue;
    }
    let qty = quantity;
    if (qty > max) {
      qty = max;
      notices.push(
        product.stock > max
          ? `You can buy up to ${max} of ${product.name} per order, so your cart now has ${max}.`
          : `Only ${max} of ${product.name} left, so your cart now has ${max}.`
      );
    }

    const lineCents = toCents(product.price) * qty;
    totalCents += lineCents;
    itemCount += qty;
    lines.push({ productId, quantity: qty });
    items.push({
      product: await toPortalProduct(product), // name, picture, price label, stock label, maxQuantity...
      quantity: qty,
      lineTotalLabel: formatPrice(fromCents(lineCents)),
    });
  }

  return {
    cart: {
      items,
      itemCount, // total units, e.g. for the cart icon badge
      lines, // the saved lines, so the browser can keep localStorage in step
      subtotalLabel: formatPrice(fromCents(totalCents)),
      totalLabel: formatPrice(fromCents(totalCents)), // no shipping or tax yet
      countLabel: `${itemCount} ${itemCount === 1 ? "item" : "items"}`,
      notices, // what the rules changed: shown to the shopper as-is
      emptyMessage: "Your cart is empty.",
    },
    lines,
    changed: notices.length > 0,
  };
};

// ── Saved carts (signed-in shoppers) ─────────────────────────────────────────

// The shopper's saved lines, oldest first (the order they were added)
export const readSavedLines = async (customerId, { transaction } = {}) => {
  const rows = await CartItem.findAll({ where: { customerId }, order: [["createdAt", "ASC"], ["id", "ASC"]], transaction });
  return rows.map((r) => ({ productId: r.productId, quantity: r.quantity }));
};

// Make the saved cart exactly `lines`: add / update those, delete every other row.
// upsert (INSERT ... ON CONFLICT) keeps one row per product even when two tabs save at once.
export const saveLines = async (customerId, lines, { transaction } = {}) => {
  const ids = lines.map((l) => l.productId);
  await CartItem.destroy({ where: { customerId, ...(ids.length ? { productId: { [Op.notIn]: ids } } : {}) }, transaction });
  for (const { productId, quantity } of lines) {
    await CartItem.upsert({ customerId, productId, quantity }, { conflictFields: ["customerId", "productId"], transaction });
  }
};

// Apply the rules to the shopper's saved cart (lowering / removing what changed) and return it
export const savedCart = async (customerId, lines) => {
  const result = await buildCart(lines, await loadProducts(lines.map((l) => l.productId)));
  if (result.changed) await saveLines(customerId, result.lines);
  return result.cart;
};

// Merge the browser's cart into the saved one: for each product the LARGER quantity wins
// (then the stock limit applies). Products only in one of the two are kept.
export const mergeLines = (savedLines, browserLines) => {
  const merged = new Map(savedLines.map((l) => [l.productId, l.quantity]));
  for (const { productId, quantity } of browserLines) merged.set(productId, Math.max(merged.get(productId) ?? 0, quantity));
  return [...merged].map(([productId, quantity]) => ({ productId, quantity }));
};

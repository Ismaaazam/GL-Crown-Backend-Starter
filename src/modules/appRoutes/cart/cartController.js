// ─────────────────────────────────────────────────────────────────────────────
// Cart + checkout
// ─────────────────────────────────────────────────────────────────────────────
// Guest (no sign-in):
//   POST /portal/cart/preview        { items }      the browser's cart checked against stock and prices (nothing saved)
// Signed-in shopper (Customers account, access token):
//   GET    /app/cart                                the saved cart
//   POST   /app/cart/sync            { items }      merge the browser's cart in (larger quantity wins), right after sign-in
//   PUT    /app/cart/items/:productId { quantity }  set one product's quantity (0 removes it)
//   DELETE /app/cart/items/:productId               remove one product
//   DELETE /app/cart                                empty the cart
//   POST   /app/cart/checkout                       place an order from the saved cart and take the stock
//
// Every answer carries the whole cart (see cartHelpers.buildCart), including `lines`,
// so the browser can make its localStorage copy match the saved cart exactly.
// ─────────────────────────────────────────────────────────────────────────────
import sequelize from "../../../config/DBContext.js";
import { formatPrice, sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { logActivity } from "../../admin/activity/activityHelpers.js";
import Product from "../../admin/products/productModel.js";
import { maxQuantityFor } from "../../portal/portalProduct.js";
import Order from "../orders/orderModel.js";
import OrderItem from "../orders/orderItemModel.js";
import { toPublicOrder } from "../orders/orderHelpers.js";
import CartItem from "./cartItemModel.js";
import {
  buildCart,
  fromCents,
  loadProducts,
  mergeLines,
  normalizeLines,
  readSavedLines,
  saveLines,
  savedCart,
  toCents,
} from "./cartHelpers.js";

const UNAVAILABLE = "This product isn't available";

// ── POST /portal/cart/preview  (guest) ──────────────────────────────────────
export const previewCart = async (req, reply) => {
  const lines = normalizeLines(req.body.items);
  const { cart } = await buildCart(lines, await loadProducts(lines.map((l) => l.productId)));
  return sendSuccess(reply, "Cart loaded", { cart });
};

// ── GET /app/cart ───────────────────────────────────────────────────────────
export const getCart = async (req, reply) => {
  const cart = await savedCart(req.user.id, await readSavedLines(req.user.id));
  return sendSuccess(reply, "Cart loaded", { cart });
};

// ── POST /app/cart/sync  { items } ──────────────────────────────────────────
// Called when the shopper signs in (and when the shop opens while signed in), with the
// cart the browser kept. For each product the LARGER of the two quantities wins, then
// the stock limit applies. The result is saved and sent back for localStorage.
export const syncCart = async (req, reply) => {
  const customerId = req.user.id;
  const merged = mergeLines(await readSavedLines(customerId), normalizeLines(req.body.items));
  const { cart, lines } = await buildCart(merged, await loadProducts(merged.map((l) => l.productId)));
  await saveLines(customerId, lines);
  return sendSuccess(reply, "Cart synced", { cart });
};

// ── PUT /app/cart/items/:productId  { quantity } ────────────────────────────
// Sets the quantity exactly (it is NOT merged): 0 removes the product.
// More than the stock → saved as the most available, with a notice saying so.
export const setCartItem = async (req, reply) => {
  const customerId = req.user.id;
  const productId = req.params.productId;
  const quantity = req.body.quantity;

  if (quantity > 0) {
    const product = await Product.findByPk(productId);
    if (!product || product.status !== "active") return sendFailure(reply, 404, UNAVAILABLE);
    if (maxQuantityFor(product) <= 0) return sendFailure(reply, 409, `${product.name} is out of stock.`);
  }

  // Already in the cart → change it in place (keeps its position); new → add it at the end
  const saved = await readSavedLines(customerId);
  const next = saved.some((l) => l.productId === productId)
    ? saved.map((l) => (l.productId === productId ? { productId, quantity } : l))
    : [...saved, { productId, quantity }];
  const wanted = next.filter((l) => l.quantity > 0);

  const { cart, lines } = await buildCart(wanted, await loadProducts(wanted.map((l) => l.productId)));
  await saveLines(customerId, lines);
  return sendSuccess(reply, quantity > 0 ? "Cart updated" : "Removed from your cart", { cart });
};

// ── DELETE /app/cart/items/:productId ───────────────────────────────────────
export const removeCartItem = async (req, reply) => {
  await CartItem.destroy({ where: { customerId: req.user.id, productId: req.params.productId } });
  const cart = await savedCart(req.user.id, await readSavedLines(req.user.id));
  return sendSuccess(reply, "Removed from your cart", { cart });
};

// ── DELETE /app/cart ────────────────────────────────────────────────────────
export const clearCart = async (req, reply) => {
  await CartItem.destroy({ where: { customerId: req.user.id } });
  const { cart } = await buildCart([], new Map());
  return sendSuccess(reply, "Your cart is empty", { cart });
};

// ── POST /app/cart/checkout ─────────────────────────────────────────────────
// One transaction, with the products LOCKED (SELECT ... FOR UPDATE), so two shoppers
// can't both buy the last unit:
//   1. re-check every line against the locked stock and status
//      → anything changed: save the corrected cart, answer 409 so the shopper can review it
//   2. create the order + its lines (name, SKU, price copied)
//   3. take the stock, and log each change in the activity log (stock-out, sale)
//   4. empty the cart
export const checkout = async (req, reply) => {
  const customerId = req.user.id;

  const result = await sequelize.transaction(async (transaction) => {
    const lines = await readSavedLines(customerId, { transaction });
    if (!lines.length) return { error: { status: 400, message: "Your cart is empty." } };

    const products = await loadProducts(
      lines.map((l) => l.productId),
      { transaction, lock: transaction.LOCK.UPDATE }
    );
    const checked = await buildCart(lines, products);
    if (checked.changed) {
      await saveLines(customerId, checked.lines, { transaction });
      return { changed: checked.cart.notices };
    }

    let totalCents = 0;
    let itemCount = 0;
    for (const { productId, quantity } of checked.lines) {
      totalCents += toCents(products.get(productId).price) * quantity;
      itemCount += quantity;
    }

    const order = await Order.create({ customerId, status: "placed", itemCount, total: fromCents(totalCents) }, { transaction });
    const orderNumber = `GLC-${String(order.id).padStart(6, "0")}`;
    await order.update({ orderNumber }, { transaction });

    for (const { productId, quantity } of checked.lines) {
      const product = products.get(productId);
      const before = product.stock;
      const after = before - quantity;
      const lineCents = toCents(product.price) * quantity;

      await OrderItem.create(
        {
          orderId: order.id,
          productId,
          productName: product.name,
          sku: product.sku,
          image: product.image,
          unitPrice: product.price,
          quantity,
          lineTotal: fromCents(lineCents),
        },
        { transaction }
      );
      await product.update({ stock: after }, { transaction }); // updatedBy is for admin Users, not customers
      await logActivity(req, transaction, {
        entity: AUDIT_ENTITIES.INVENTORY,
        action: AUDIT_ACTIONS.ADJUST,
        entityId: product.id,
        entityName: product.name,
        summary: `Stock of "${product.name}" -${quantity} (${before} → ${after}): sold in order ${orderNumber}`,
        changes: { stock: { from: before, to: after }, reason: `Order ${orderNumber}` },
        tags: [AUDIT_TAGS.STOCK_OUT, AUDIT_TAGS.SALE],
      });
    }

    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.ORDER,
      action: AUDIT_ACTIONS.CREATE,
      entityId: order.id,
      entityName: orderNumber,
      summary: `Order ${orderNumber} placed: ${itemCount} ${itemCount === 1 ? "item" : "items"}, ${formatPrice(fromCents(totalCents))}`,
      tags: [AUDIT_TAGS.SALE],
    });

    await CartItem.destroy({ where: { customerId }, transaction });
    return { orderId: order.id };
  });

  if (result.error) return sendFailure(reply, result.error.status, result.error.message);
  if (result.changed) {
    const cart = await savedCart(customerId, await readSavedLines(customerId));
    return sendFailure(reply, 409, "Some items in your cart changed. Please check your cart, then place your order again.", { cart });
  }

  const order = await Order.findByPk(result.orderId, { include: [{ association: "items" }], order: [[{ model: OrderItem, as: "items" }, "id", "ASC"]] });
  const { cart } = await buildCart([], new Map());
  return sendSuccess(reply, `Thank you! Your order ${order.orderNumber} has been placed.`, { order: await toPublicOrder(order), cart }, 201);
};

// ─────────────────────────────────────────────────────────────────────────────
// Cart + checkout
// ─────────────────────────────────────────────────────────────────────────────
// Guest (no sign-in):
//   POST /portal/cart/preview        { items }      the browser's cart checked against stock and prices (nothing saved, nothing held)
// Signed-in shopper (Customers account, access token):
//   GET    /app/cart                                the saved cart (checked against stock)
//   POST   /app/cart/sync            { items }      merge the browser's cart in (larger quantity wins), right after sign-in
//   PUT    /app/cart/items/:productId { quantity }  set one product's quantity (0 removes it)
//   DELETE /app/cart/items/:productId               remove one product
//   DELETE /app/cart                                empty the cart
//   POST   /app/cart/checkout                       create the order (awaiting payment) from the saved cart
//
// A cart reserves nothing: it is checked against the AVAILABLE units on every request.
// Checkout reserves nothing either: units are taken when the payment succeeds
// (orders/orderLifecycle.js). The rules are in cartHelpers.js (changeCart).
//
// Every answer carries the whole cart (see cartHelpers.buildCart), including `lines`,
// so the browser can make its localStorage copy match the saved cart exactly.
// ─────────────────────────────────────────────────────────────────────────────
import { sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import Product from "../../admin/products/productModel.js";
import Order from "../orders/orderModel.js";
import { ORDER_INCLUDE, ORDER_ITEMS_ORDER, toPublicOrder } from "../orders/orderHelpers.js";
import { createPendingOrder } from "../orders/orderLifecycle.js";
import { buildCart, changeCart, loadProducts, mergeLines, normalizeLines } from "./cartHelpers.js";

const UNAVAILABLE = "This product isn't available";

// ── POST /portal/cart/preview  (guest) ──────────────────────────────────────
export const previewCart = async (req, reply) => {
  const lines = normalizeLines(req.body.items);
  const { cart } = await buildCart(lines, await loadProducts(lines.map((l) => l.productId)));
  return sendSuccess(reply, "Cart loaded", { cart });
};

// ── GET /app/cart ───────────────────────────────────────────────────────────
export const getCart = async (req, reply) => {
  const { cart } = await changeCart(req.user.id, (lines) => lines);
  return sendSuccess(reply, "Cart loaded", { cart });
};

// ── POST /app/cart/sync  { items } ──────────────────────────────────────────
// Called when the shopper signs in (and when the shop opens while signed in), with the
// cart the browser kept. For each product the LARGER of the two quantities wins, then
// the stock limit applies. The result is saved and sent back for localStorage.
export const syncCart = async (req, reply) => {
  const browserLines = normalizeLines(req.body.items);
  const { cart } = await changeCart(req.user.id, (saved) => mergeLines(saved, browserLines));
  return sendSuccess(reply, "Cart synced", { cart });
};

// ── PUT /app/cart/items/:productId  { quantity } ────────────────────────────
// Sets the quantity exactly (it is NOT merged): 0 removes the product.
// More than is available → saved as the most available, with a notice saying so.
export const setCartItem = async (req, reply) => {
  const productId = req.params.productId;
  const quantity = req.body.quantity;

  if (quantity > 0) {
    const product = await Product.findByPk(productId);
    if (!product || product.status !== "active") return sendFailure(reply, 404, UNAVAILABLE);
  }

  // Already in the cart → change it in place (keeps its position); new → add it at the end
  const { cart, lines, products } = await changeCart(req.user.id, (saved) =>
    saved.some((l) => l.productId === productId)
      ? saved.map((l) => (l.productId === productId ? { productId, quantity } : l))
      : [...saved, { productId, quantity }]
  );

  // Wanted it, but none is available (sold out, or locked for other shoppers' payments)
  if (quantity > 0 && !lines.some((l) => l.productId === productId)) {
    return sendFailure(reply, 409, `${products.get(productId)?.name ?? "This product"} is out of stock.`, { cart });
  }
  return sendSuccess(reply, quantity > 0 ? "Cart updated" : "Removed from your cart", { cart });
};

// ── DELETE /app/cart/items/:productId ───────────────────────────────────────
export const removeCartItem = async (req, reply) => {
  const productId = req.params.productId;
  const { cart } = await changeCart(req.user.id, (saved) => saved.filter((l) => l.productId !== productId));
  return sendSuccess(reply, "Removed from your cart", { cart });
};

// ── DELETE /app/cart ────────────────────────────────────────────────────────
export const clearCart = async (req, reply) => {
  const { cart } = await changeCart(req.user.id, () => []);
  return sendSuccess(reply, "Your cart is empty", { cart });
};

// ── POST /app/cart/checkout ─────────────────────────────────────────────────
// Creates the order WAITING FOR PAYMENT (nothing reserved: units are taken when the
// payment succeeds, orders/orderLifecycle.js). The cart is emptied: the order has the items now.
// The portal then opens the payment page for the order.
//   cart changed (price, stock, product gone) → 409 with the corrected cart
export const checkout = async (req, reply) => {
  const result = await createPendingOrder(req);
  if (result.error) return sendFailure(reply, result.error.status, result.error.message);
  if (result.changed) {
    return sendFailure(reply, 409, "Some items in your cart changed. Please check your cart, then check out again.", { cart: result.changed });
  }

  const order = await Order.findByPk(result.order.id, { include: ORDER_INCLUDE, order: ORDER_ITEMS_ORDER });
  const { cart } = await buildCart([], new Map());
  return sendSuccess(
    reply,
    `Order ${order.orderNumber} created. Complete the payment to place it.`,
    { order: await toPublicOrder(order), cart },
    201
  );
};

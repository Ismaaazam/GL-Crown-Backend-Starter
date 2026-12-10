// ─────────────────────────────────────────────────────────────────────────────
// Order lifecycle: checkout → payment → locked for the confirm window → sold.
//
//   createPendingOrder  (checkout)  order "pending_payment". NOTHING is reserved: the cart
//                                   is checked against stock and becomes the order.
//   payOrder            (pay)       in ONE transaction:
//                                     1. pick the units (FOR UPDATE SKIP LOCKED: another
//                                        shopper paying at the same moment skips them)
//                                        none left → "sold out", the card is NOT charged
//                                     2. charge the card
//                                     3. declined → nothing marked, the shopper can retry
//                                        paid     → units isLocked until now + 15 min,
//                                                   order "placed" (Paid)
//   confirmOrder        (timer)     exactly when the window ends: units SOLD, order
//                                   "confirmed". A timer per paid order, plus a sweep every
//                                   minute (and at start-up) in case the server restarted.
//   cancelOrder         (shopper)   only before paying: order "cancelled"
//
// Each step runs in ONE transaction with the order row locked, so a payment, a cancel
// and the confirm timer can never act on the same order at once.
// ─────────────────────────────────────────────────────────────────────────────
import { Op, QueryTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";
import { formatPrice } from "../../../utils/commonUtil.js";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { ms, msUntil, now } from "../../../utils/time.js";
import { logActivity } from "../../admin/activity/activityHelpers.js";
import InventoryItem from "../../admin/inventory/inventoryItemModel.js";
import {
  confirmWindowMinutes,
  lockPickedUnits,
  pickUnitsForOrder,
  recountStock,
  releaseOrderUnits,
  sellOrderUnits,
} from "../../admin/inventory/inventoryService.js";
import { onOrderPlaced, onStockChanged } from "../../notifications/notificationEvents.js";
import { charge, checkCard, PROVIDER } from "../payments/paymentGateway.js";
import Payment from "../payments/paymentModel.js";
import CartItem from "../cart/cartItemModel.js";
import { changeCart, fromCents, toCents } from "../cart/cartHelpers.js";
import OrderItem from "./orderItemModel.js";
import Order from "./orderModel.js";

export const PAID_STATUSES = ["placed", "confirmed", "completed"]; // orders that count as bought

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const SYSTEM = { user: null, ip: null }; // the activity log names the server itself
const customerName = (user) => [user.firstName, user.lastName].filter(Boolean).join(" ") || user.email;

// ── Checkout ────────────────────────────────────────────────────────────────
// Returns { order } | { changed: cart } (cart corrected, shopper should review) | { error: { status, message } }
export const createPendingOrder = (req) =>
  sequelize.transaction(async (transaction) => {
    const customerId = req.user.id;
    const checked = await changeCart(customerId, (lines) => lines, { transaction, lockProducts: true });
    if (checked.changed) return { changed: checked.cart };
    if (!checked.lines.length) return { error: { status: 400, message: "Your cart is empty." } };

    const { products } = checked;
    let totalCents = 0;
    let itemCount = 0;
    for (const { productId, quantity } of checked.lines) {
      totalCents += toCents(products.get(productId).price) * quantity;
      itemCount += quantity;
    }

    const order = await Order.create({ customerId, status: "pending_payment", itemCount, total: fromCents(totalCents) }, { transaction });
    const orderNumber = `GLC-${String(order.id).padStart(6, "0")}`;
    await order.update({ orderNumber }, { transaction });

    for (const { productId, quantity } of checked.lines) {
      const product = products.get(productId);
      await OrderItem.create(
        {
          orderId: order.id,
          productId,
          productName: product.name,
          sku: product.sku,
          image: product.image,
          unitPrice: product.price,
          quantity,
          lineTotal: fromCents(toCents(product.price) * quantity),
        },
        { transaction }
      );
    }
    await CartItem.destroy({ where: { customerId }, transaction }); // the order has the items now

    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.ORDER,
      action: AUDIT_ACTIONS.CREATE,
      entityId: order.id,
      entityName: orderNumber,
      summary: `Order ${orderNumber} created, awaiting payment: ${plural(itemCount, "item", "items")}, ${formatPrice(order.total)}. Nothing is reserved until it is paid`,
    });
    return { order };
  });

// ── Pay ─────────────────────────────────────────────────────────────────────
// Returns { order, payment } on success, or { error: { status, message, fields?, payment? } }
export const payOrder = async (req, orderId, cardInput) => {
  const checked = checkCard(cardInput);
  if (checked.fields) return { error: { status: 400, message: Object.values(checked.fields)[0], fields: checked.fields } };

  const result = await sequelize.transaction(async (transaction) => {
    const order = await Order.findOne({ where: { id: orderId, customerId: req.user.id }, lock: transaction.LOCK.UPDATE, transaction });
    if (!order) return { error: { status: 404, message: "Order not found" } };
    if (PAID_STATUSES.includes(order.status)) return { error: { status: 409, message: `Order ${order.orderNumber} is already paid.` } };
    if (order.status !== "pending_payment") {
      return { error: { status: 410, message: `Order ${order.orderNumber} is ${order.status === "expired" ? "expired" : "cancelled"} and can no longer be paid.` } };
    }

    // 1. Pick the units. They stay row-locked until this transaction ends, so a shopper
    //    paying for the same product right now gets other units (or "sold out").
    const items = await OrderItem.findAll({ where: { orderId: order.id }, order: [["id", "ASC"]], transaction });
    const { picked, short } = await pickUnitsForOrder(
      items.map((i) => ({ productId: i.productId, quantity: i.quantity, orderItemId: i.id, unitPrice: i.unitPrice })),
      { transaction }
    );
    if (short.length) {
      const names = short.map((s) => items.find((i) => i.productId === s.productId)?.productName ?? "An item").join(", ");
      return {
        error: {
          status: 409,
          message: `${names} ${short.length === 1 ? "is" : "are"} sold out right now, so your card was not charged. You can cancel this order or try again later.`,
        },
      };
    }

    // 2. Charge the card
    const outcome = await charge({ card: checked.card, amount: order.total });
    const payment = await Payment.create(
      {
        paymentRef: outcome.paymentRef,
        orderId: order.id,
        customerId: order.customerId,
        provider: PROVIDER,
        method: "card",
        amount: order.total,
        status: outcome.ok ? "succeeded" : "failed",
        cardBrand: outcome.brand,
        cardLast4: outcome.last4,
        cardHolder: checked.card.holder,
        failureCode: outcome.ok ? null : outcome.code,
        failureMessage: outcome.ok ? null : outcome.message,
      },
      { transaction }
    );

    // 3a. Declined: no unit was marked; the row locks end with this transaction
    if (!outcome.ok) {
      await logActivity(req, transaction, {
        entity: AUDIT_ENTITIES.PAYMENT,
        action: AUDIT_ACTIONS.CREATE,
        entityId: order.id,
        entityName: order.orderNumber,
        summary: `Payment for order ${order.orderNumber} declined (${outcome.brand} •••• ${outcome.last4}): ${outcome.message}`,
        tags: [AUDIT_TAGS.PAYMENT_FAILED],
      });
      return { error: { status: 402, message: `${outcome.message} Try another card.`, payment } };
    }

    // 3b. Paid: the units are locked to this order until the confirm window ends
    const { until } = await lockPickedUnits(order.id, picked, { transaction });
    await order.update({ status: "placed", paidAt: now() }, { transaction });
    const stockChanges = await recountStock(items.map((i) => i.productId), { transaction });
    await onStockChanged(stockChanges, { transaction });

    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.PAYMENT,
      action: AUDIT_ACTIONS.CREATE,
      entityId: order.id,
      entityName: order.orderNumber,
      summary: `Order ${order.orderNumber} paid: ${formatPrice(order.total)} by ${outcome.brand} •••• ${outcome.last4} (${outcome.paymentRef})`,
      tags: [AUDIT_TAGS.SALE],
    });
    await logActivity(req, transaction, {
      entity: AUDIT_ENTITIES.INVENTORY,
      action: AUDIT_ACTIONS.LOCK,
      entityId: order.id,
      entityName: order.orderNumber,
      summary: `Locked ${plural(order.itemCount, "unit", "units")} to order ${order.orderNumber} for ${confirmWindowMinutes()} minutes, then sold`,
      changes: { serials: picked.flatMap((p) => p.serials) },
      tags: [AUDIT_TAGS.STOCK_OUT],
    });
    await onOrderPlaced(
      { order, customerId: order.customerId, customerName: customerName(req.user), itemCount: order.itemCount, total: order.total },
      { transaction }
    );
    return { order, payment, until };
  });

  if (result.until) scheduleConfirm(result.order.id, result.until); // after the commit
  return result;
};

// ── Confirm (the window ended) ──────────────────────────────────────────────
// The order's locked units become SOLD and the order "confirmed". Does nothing when the
// order isn't "placed", or another request holds its row right now (the next try decides).
// Returns { confirmed: boolean, retryAt?: Date } (retryAt: it isn't due yet).
const confirmOrder = (orderId) =>
  sequelize.transaction(async (transaction) => {
    const order = await Order.findOne({ where: { id: orderId, status: "placed" }, lock: transaction.LOCK.UPDATE, skipLocked: true, transaction });
    if (!order) return { confirmed: false };
    const notDue = await InventoryItem.max("lockedUntil", { where: { orderId, isLocked: true, lockedUntil: { [Op.gt]: now() } }, transaction });
    if (notDue) return { confirmed: false, retryAt: notDue };

    const sold = await sellOrderUnits(order.id, { transaction });
    await order.update({ status: "confirmed", confirmedAt: now() }, { transaction });

    const items = await OrderItem.findAll({ where: { orderId: order.id }, transaction });
    for (const i of items) {
      await logActivity(SYSTEM, transaction, {
        entity: AUDIT_ENTITIES.INVENTORY,
        action: AUDIT_ACTIONS.ADJUST,
        entityId: i.productId,
        entityName: i.productName,
        summary: `"${i.productName}": ${i.quantity} sold in order ${order.orderNumber}`,
        changes: { sold: i.quantity, reason: `Order ${order.orderNumber}` },
        tags: [AUDIT_TAGS.SALE],
      });
    }
    await logActivity(SYSTEM, transaction, {
      entity: AUDIT_ENTITIES.ORDER,
      action: AUDIT_ACTIONS.UPDATE,
      entityId: order.id,
      entityName: order.orderNumber,
      summary: `Order ${order.orderNumber} confirmed: ${plural(sold, "locked unit", "locked units")} marked sold`,
      tags: [AUDIT_TAGS.SALE],
    });
    return { confirmed: true };
  });

// One timer per paid order, firing when its window ends
const timers = new Map();
const scheduleConfirm = (orderId, at) => {
  clearTimeout(timers.get(orderId));
  const timer = setTimeout(async () => {
    timers.delete(orderId);
    try {
      const { retryAt } = await confirmOrder(orderId);
      if (retryAt) scheduleConfirm(orderId, retryAt); // fired a moment early
    } catch (err) {
      console.error(`[orders] confirming order ${orderId} failed (the sweep retries):`, err.message);
    }
  }, msUntil(at) + 50);
  timer.unref();
  timers.set(orderId, timer);
};

// ── Close (cancelled) ───────────────────────────────────────────────────────
// Order closed; any unit still locked to it goes back to stock. Must run inside
// `transaction` with the order row locked.
const closeOrder = async (order, status, reason, actor, transaction) => {
  const { count, stockChanges } = await releaseOrderUnits(order.id, { transaction });
  await order.update({ status, closedAt: now(), closeReason: reason }, { transaction });
  await onStockChanged(stockChanges, { transaction });
  await logActivity(actor, transaction, {
    entity: AUDIT_ENTITIES.ORDER,
    action: AUDIT_ACTIONS.RELEASE,
    entityId: order.id,
    entityName: order.orderNumber,
    summary: `Order ${order.orderNumber} ${status}: ${reason}${count ? `. ${plural(count, "locked unit", "locked units")} back in stock` : ""}`,
    tags: count ? [AUDIT_TAGS.STOCK_IN] : [],
  });
  return count;
};

// ── Cancel (shopper, before paying) ─────────────────────────────────────────
export const cancelOrder = (req, orderId) =>
  sequelize.transaction(async (transaction) => {
    const order = await Order.findOne({ where: { id: orderId, customerId: req.user.id }, lock: transaction.LOCK.UPDATE, transaction });
    if (!order) return { error: { status: 404, message: "Order not found" } };
    if (order.status !== "pending_payment") return { error: { status: 409, message: `Order ${order.orderNumber} can't be cancelled: it is no longer waiting for payment.` } };
    await closeOrder(order, "cancelled", "Cancelled by the shopper before paying", req, transaction);
    return { order };
  });

// ── Sweep (start-up, then every minute) ─────────────────────────────────────
//   - Paid orders whose window ended: confirmed (missed timers, e.g. after a restart).
//   - Paid orders still in their window: a timer for the exact end (start-up).
//   - Unpaid orders that still hold locked units (made before units were locked at
//     payment): those units go back to stock.
const sweep = async ({ scheduleAll }) => {
  const paid = await sequelize.query(
    `SELECT o."id", MAX(i."lockedUntil") AS "until"
       FROM "Orders" o LEFT JOIN "InventoryItems" i ON i."orderId" = o."id" AND i."isLocked" = true
      WHERE o."status" = 'placed'
      GROUP BY o."id"
      LIMIT 500`,
    { type: QueryTypes.SELECT }
  );
  let confirmed = 0;
  for (const { id, until } of paid) {
    if (until && msUntil(until) > 0) {
      if (scheduleAll || !timers.has(id)) scheduleConfirm(id, until);
    } else if ((await confirmOrder(id)).confirmed) confirmed += 1;
  }

  const stale = await sequelize.query(
    `SELECT DISTINCT o."id" FROM "Orders" o JOIN "InventoryItems" i ON i."orderId" = o."id"
      WHERE o."status" <> 'placed' AND i."isLocked" = true LIMIT 200`,
    { type: QueryTypes.SELECT }
  );
  let released = 0;
  for (const { id } of stale) {
    released += await sequelize.transaction(async (transaction) => {
      const order = await Order.findOne({ where: { id }, lock: transaction.LOCK.UPDATE, skipLocked: true, transaction });
      if (!order || order.status === "placed") return 0;
      const { count, stockChanges } = await releaseOrderUnits(order.id, { transaction });
      await onStockChanged(stockChanges, { transaction });
      return count;
    });
  }
  return { confirmed, released };
};

// One sweep on demand (src/jobs/jobs.js: Vercel cron / after requests, where timers don't run)
export const runOrderSweep = () => sweep({ scheduleAll: false });

export const startOrderConfirmJob = () => {
  const run = async (scheduleAll) => {
    try {
      const { confirmed, released } = await sweep({ scheduleAll });
      if (confirmed) console.log(`[orders] ${plural(confirmed, "paid order", "paid orders")} confirmed: units sold`);
      if (released) console.log(`[orders] ${plural(released, "unit", "units")} locked to unpaid orders went back to stock`);
    } catch (err) {
      console.error("[orders] confirm sweep failed:", err.message);
    }
  };
  run(true);
  setInterval(() => run(false), ms(1, "minutes")).unref();
};

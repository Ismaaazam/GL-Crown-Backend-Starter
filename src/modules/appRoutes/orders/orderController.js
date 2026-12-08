// Orders of the signed-in shopper ("My orders" in the portal)
//   GET  /app/orders?page=&limit=   the shopper's account card, order totals, and their orders newest first
//   GET  /app/orders/:id            one order (the payment page: card form, attempts)
//   POST /app/orders/:id/pay        pay with a card  { cardNumber, expiry, cvc, cardHolder }
//   POST /app/orders/:id/cancel     cancel before paying
// Every label is written here; the portal shows them as-is.
import { FORMATS, formatDate } from "../../../utils/time.js";
import { fn, col } from "sequelize";
import { formatPrice, sendFailure, sendSuccess } from "../../../utils/commonUtil.js";
import { cancelOrder, PAID_STATUSES, payOrder } from "./orderLifecycle.js";
import { fullName, pageInfo, readPaging } from "../../admin/common/accessHelpers.js";
import Customer from "../customers/customerModel.js";
import Order from "./orderModel.js";
import { dateLabel, ORDER_INCLUDE, ORDER_ITEMS_ORDER, toPublicOrder } from "./orderHelpers.js";

const PAID = PAID_STATUSES; // orders that count as bought

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export const listMyOrders = async (req, reply) => {
  const customerId = req.user.id;
  const paging = readPaging({ limit: 10, ...req.query });

  const [customer, { rows, count }, totals, spent, firstOrder] = await Promise.all([
    Customer.findByPk(customerId, { attributes: ["firstName", "lastName", "email", "createdAt"] }),
    Order.findAndCountAll({
      where: { customerId },
      include: ORDER_INCLUDE,
      order: [["createdAt", "DESC"], ...ORDER_ITEMS_ORDER],
      limit: paging.limit,
      offset: paging.offset,
      distinct: true, // count orders, not order lines
    }),
    Order.findOne({ where: { customerId, status: PAID }, attributes: [[fn("COALESCE", fn("SUM", col("itemCount")), 0), "items"], [fn("MAX", col("createdAt")), "last"]], raw: true }),
    // Money spent: cancelled orders don't count
    Order.sum("total", { where: { customerId, status: PAID } }),
    Order.min("createdAt", { where: { customerId, status: PAID } }),
  ]);
  const paidCount = await Order.count({ where: { customerId, status: PAID } });

  const items = Number(totals?.items ?? 0);
  return sendSuccess(reply, "Orders loaded", {
    title: "My orders",
    account: customer && {
      name: fullName(customer) || customer.email,
      email: customer.email,
      initials: [customer.firstName, customer.lastName].filter(Boolean).map((s) => s[0].toUpperCase()).join("").slice(0, 2),
      memberSinceLabel: `Customer since ${formatDate(customer.createdAt, FORMATS.MONTH_YEAR)}`,
    },
    headline: paidCount ? `You have placed ${plural(paidCount, "order", "orders")}` : null,
    summary: [
      { key: "orders", label: "Orders placed", value: String(paidCount) },
      { key: "items", label: "Items bought", value: String(items) },
      { key: "spent", label: "Total spent", value: formatPrice(spent ?? 0) },
      { key: "last", label: "Last order", value: totals?.last ? dateLabel(totals.last, { time: false }) : "None yet" },
    ],
    firstOrderLabel: firstOrder ? `First order on ${dateLabel(firstOrder, { time: false })}` : null,
    items: await Promise.all(rows.map((o) => toPublicOrder(o))),
    pagination: pageInfo(paging, count),
    pageLabel: count ? `Showing ${paging.offset + 1}–${Math.min(paging.offset + rows.length, count)} of ${count}` : null,
    emptyMessage: "You haven't placed any orders yet.",
  });
};

// One order of the signed-in shopper, with everything the payment page needs
const loadMyOrder = (req) =>
  Order.findOne({ where: { id: req.params.id, customerId: req.user.id }, include: ORDER_INCLUDE, order: ORDER_ITEMS_ORDER });

// ── GET /app/orders/:id ─────────────────────────────────────────────────────
export const getMyOrder = async (req, reply) => {
  const order = await loadMyOrder(req);
  if (!order) return sendFailure(reply, 404, "Order not found");
  return sendSuccess(reply, "Order loaded", {
    order: await toPublicOrder(order),
    labels: {
      title: `Pay for order ${order.orderNumber}`,
      cardNumber: "Card number",
      expiry: "Expiry (MM/YY)",
      cvc: "CVC",
      cardHolder: "Name on card",
      cancel: "Cancel order",
      cancelConfirm: "Cancel this order?",
      processing: "Processing payment…",
      total: "Total",
      myOrders: "My orders",
      attempts: "Payment attempts",
    },
  });
};

// ── POST /app/orders/:id/pay ────────────────────────────────────────────────
export const payMyOrder = async (req, reply) => {
  const result = await payOrder(req, req.params.id, req.body);
  const order = await loadMyOrder(req);
  const publicOrder = order ? await toPublicOrder(order) : null;
  if (result.error) {
    const { status, message, fields } = result.error;
    return sendFailure(reply, status, message, { ...(fields ? { fields } : {}), order: publicOrder });
  }
  return sendSuccess(reply, `Payment received. Thank you! Your order ${order.orderNumber} has been placed.`, { order: publicOrder });
};

// ── POST /app/orders/:id/cancel ─────────────────────────────────────────────
export const cancelMyOrder = async (req, reply) => {
  const result = await cancelOrder(req, req.params.id);
  if (result.error) return sendFailure(reply, result.error.status, result.error.message);
  const order = await loadMyOrder(req);
  return sendSuccess(reply, `Order ${order.orderNumber} was cancelled.`, { order: await toPublicOrder(order) });
};

// What the shop shows for one order (labels written here, the portal shows them as-is)
import { formatPrice } from "../../../utils/commonUtil.js";
import { FORMATS, formatDate } from "../../../utils/time.js";
import Payment from "../payments/paymentModel.js";
import OrderItem from "./orderItemModel.js";
import { productImageExists, productImageUrl } from "../../../utils/productImages.js";

const STATUS_LABELS = { pending_payment: "Awaiting payment", placed: "Paid", confirmed: "Confirmed", expired: "Expired", cancelled: "Cancelled", completed: "Completed" };
// Badge colour for each status (the portal maps a tone to its colours)
const STATUS_TONES = { pending_payment: "warning", placed: "success", confirmed: "success", expired: "muted", cancelled: "muted", completed: "success" };
const SHOWS_SERIALS = new Set(["placed", "confirmed", "completed"]); // paid: its units are its own

// What every order query loads, so toPublicOrder has everything in ONE query
export const ORDER_INCLUDE = [
  { association: "items", include: [{ association: "units", attributes: ["serialNo"] }] },
  { association: "payments" },
];
export const ORDER_ITEMS_ORDER = [
  [{ model: OrderItem, as: "items" }, "id", "ASC"],
  [{ model: Payment, as: "payments" }, "id", "ASC"],
];

const cardLabel = (p) => (p.cardLast4 ? `${p.cardBrand ?? "Card"} •••• ${p.cardLast4}` : "Card");

// The payment part of an order: whether it can be paid, how it was paid, attempts
const paymentInfo = (order) => {
  const payments = order.payments ?? [];
  const paid = payments.find((p) => p.status === "succeeded");
  const attempts = payments.map((p) => ({
    id: p.id,
    status: p.status,
    statusLabel: p.status === "succeeded" ? "Paid" : "Declined",
    tone: p.status === "succeeded" ? "success" : "danger",
    cardLabel: cardLabel(p),
    message: p.failureMessage ?? "",
    timeLabel: dateLabel(p.createdAt),
    reference: p.paymentRef,
  }));
  const pending = order.status === "pending_payment";
  return {
    amountLabel: formatPrice(order.total),
    canPay: pending,
    canCancel: pending,
    payLabel: `Pay ${formatPrice(order.total)}`,
    payNote: pending ? "Complete the payment to place this order." : null,
    paidLabel: paid ? `Paid ${formatPrice(paid.amount)} on ${dateLabel(paid.createdAt)} with ${cardLabel(paid)}` : null,
    closedLabel:
      order.status === "expired" || order.status === "cancelled"
        ? `${order.status === "expired" ? "Expired" : "Cancelled"} on ${dateLabel(order.closedAt ?? order.updatedAt)}${order.closeReason ? `: ${order.closeReason}` : ""}`
        : null,
    attempts,
  };
};

// "Dec 7, 2026, 3:12 PM"  ·  with { time: false }: "Dec 7, 2026"
export const dateLabel = (date, { time = true } = {}) =>
  formatDate(date, time ? FORMATS.DATE_TIME : FORMATS.DATE);

export const toPublicOrder = async (order) => ({
  id: order.id,
  orderNumber: order.orderNumber,
  status: order.status,
  statusLabel: STATUS_LABELS[order.status] ?? order.status,
  statusTone: STATUS_TONES[order.status] ?? "muted",
  payment: paymentInfo(order),
  placedAt: order.createdAt,
  placedAtLabel: dateLabel(order.createdAt),
  countLabel: `${order.itemCount} ${order.itemCount === 1 ? "item" : "items"}`,
  productsLabel: `${order.items?.length ?? 0} ${order.items?.length === 1 ? "product" : "products"}`,
  totalLabel: formatPrice(order.total),
  items: await Promise.all(
    (order.items ?? []).map(async (i) => {
      const image = (await productImageExists(i.image)) ? i.image : null;
      return {
        productId: i.productId, // null when the product was deleted later
        name: i.productName,
        sku: i.sku,
        image,
        imageUrl: productImageUrl(image),
        imageAlt: i.productName,
        quantity: i.quantity,
        unitPriceLabel: formatPrice(i.unitPrice),
        lineTotalLabel: formatPrice(i.lineTotal),
        // Serial numbers of the units: shown once the order is paid
        serialNumbersLabel: "Serial numbers",
        serialNumbers: SHOWS_SERIALS.has(order.status) ? (i.units ?? []).map((u) => u.serialNo).sort() : [],
      };
    })
  ),
});

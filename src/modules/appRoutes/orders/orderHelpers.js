// What the shop shows for one order (labels written here, the portal shows them as-is)
import { formatPrice } from "../../../utils/commonUtil.js";
import { productImageExists } from "../../../utils/productImages.js";

const STATUS_LABELS = { placed: "Placed", cancelled: "Cancelled", completed: "Completed" };

const dateLabel = (date) =>
  new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(date));

export const toPublicOrder = async (order) => ({
  id: order.id,
  orderNumber: order.orderNumber,
  status: order.status,
  statusLabel: STATUS_LABELS[order.status] ?? order.status,
  placedAt: order.createdAt,
  placedAtLabel: dateLabel(order.createdAt),
  countLabel: `${order.itemCount} ${order.itemCount === 1 ? "item" : "items"}`,
  totalLabel: formatPrice(order.total),
  items: await Promise.all(
    (order.items ?? []).map(async (i) => ({
      productId: i.productId, // null when the product was deleted later
      name: i.productName,
      sku: i.sku,
      image: (await productImageExists(i.image)) ? i.image : null,
      imageAlt: i.productName,
      quantity: i.quantity,
      unitPriceLabel: formatPrice(i.unitPrice),
      lineTotalLabel: formatPrice(i.lineTotal),
    }))
  ),
});

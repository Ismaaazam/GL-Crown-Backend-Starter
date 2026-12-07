// Orders of the signed-in shopper
//   GET /app/orders   newest first (up to 50)
import { sendSuccess } from "../../../utils/commonUtil.js";
import OrderItem from "./orderItemModel.js";
import Order from "./orderModel.js";
import { toPublicOrder } from "./orderHelpers.js";

export const listMyOrders = async (req, reply) => {
  const orders = await Order.findAll({
    where: { customerId: req.user.id },
    include: [{ association: "items" }],
    order: [
      ["createdAt", "DESC"],
      [{ model: OrderItem, as: "items" }, "id", "ASC"],
    ],
    limit: 50,
  });
  return sendSuccess(reply, "Orders loaded", {
    items: await Promise.all(orders.map(toPublicOrder)),
    emptyMessage: "You haven't placed any orders yet.",
  });
};

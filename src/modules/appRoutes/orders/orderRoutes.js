// Shopper orders: mounted at  {BASEPATH}/app/orders  (APP access token required)
import { cancelMyOrder, getMyOrder, listMyOrders, payMyOrder } from "./orderController.js";

const idParam = { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } };
const listSchema = {
  querystring: { type: "object", properties: { page: { type: "integer", minimum: 1 }, limit: { type: "integer", minimum: 1, maximum: 50 } } },
};
// Card fields are checked by the gateway (paymentGateway.checkCard) for clear messages;
// here only their type and size.
const paySchema = {
  params: idParam,
  body: {
    type: "object",
    required: ["cardNumber", "expiry", "cvc", "cardHolder"],
    additionalProperties: false,
    properties: {
      cardNumber: { type: "string", maxLength: 30 },
      expiry: { type: "string", maxLength: 10 },
      cvc: { type: "string", maxLength: 6 },
      cardHolder: { type: "string", maxLength: 100 },
    },
  },
};

const orderRoutes = (fastify, options, done) => {
  fastify.get("/", { schema: listSchema }, listMyOrders);
  fastify.get("/:id", { schema: { params: idParam } }, getMyOrder);
  // Payments: a tighter limit than the global one (card testing protection)
  fastify.post("/:id/pay", { schema: paySchema, config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, payMyOrder);
  fastify.post("/:id/cancel", { schema: { params: idParam } }, cancelMyOrder);

  done();
};

export default orderRoutes;

// Shopper orders: mounted at  {BASEPATH}/app/orders  (APP access token required)
import { listMyOrders } from "./orderController.js";

const orderRoutes = (fastify, options, done) => {
  fastify.get("/", listMyOrders);

  done();
};

export default orderRoutes;

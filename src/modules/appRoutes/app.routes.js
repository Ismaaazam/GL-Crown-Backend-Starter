// Shop customer routes (Customers table): mounted at  {BASEPATH}/app
// Each feature folder in src/modules/appRoutes/<feature>/ exports its own routes file;
// register it here with its prefix.
// Every route here requires a CUSTOMER access token unless listed in PUBLIC_ROUTES (utils/secuirty/accessRules.js).

import appAuthRoutes from "./appAuth/authRoutes.js";
import customerProfileRoutes from "./customers/customerProfileRoutes.js";
import cartRoutes from "./cart/cartRoutes.js";
import orderRoutes from "./orders/orderRoutes.js";
import notificationRoutes from "../notifications/notificationRoutes.js";
// import appUserRoutes from "./appUser/appUser.routes.js";

const appRoutes = (fastify, options, done) => {
  fastify.register(appAuthRoutes, { prefix: "/app-auth" }); // /app/app-auth/...
  fastify.register(customerProfileRoutes, { prefix: "/profile" }); // /app/profile (own account)
  fastify.register(cartRoutes, { prefix: "/cart" }); // /app/cart/... (shop cart + checkout)
  fastify.register(orderRoutes, { prefix: "/orders" }); // /app/orders (the shopper's orders)
  fastify.register(notificationRoutes, { prefix: "/notifications" }); // /app/notifications/... (own bell)
  // fastify.register(appUserRoutes, { prefix: "/app-user" }); // /app/app-user/...

  done();
};

export default appRoutes;

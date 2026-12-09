import { ping, productImage, pushConfig } from "./static.controller.js";

const staticRoutes = (fastify, options, done) => {
  // Open routes: listed in PUBLIC_ROUTES (src/utils/secuirty/accessRules.js)
  fastify.get("/ping", ping);
  fastify.get("/push-config", pushConfig); // Firebase web config + VAPID key for the browsers

  // Product pictures (public/products/). Left out of the per-IP rate limit: one product
  // page loads many pictures, and the browser caches them for a day.
  fastify.get("/products/:file", { config: { rateLimit: false } }, productImage);

  done();
};

export default staticRoutes;

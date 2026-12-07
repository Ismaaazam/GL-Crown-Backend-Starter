// Public product portal: mounted at  {BASEPATH}/portal
// No sign-in: listed in PUBLIC_ROUTES (src/utils/secuirty/accessRules.js).
// Only ACTIVE products are ever returned here (drafts and archived stay in the admin console).
import { getPortalProduct, listPortalProducts, listPortalProductsByCategory } from "./portalController.js";
import { listPortalProductsByCategorySchema, listPortalProductsSchema, portalProductSchema } from "./portalSchema.js";
import { previewCart } from "../appRoutes/cart/cartController.js";
import { cartLinesSchema } from "../appRoutes/cart/cartSchema.js";

const portalRoutes = (fastify, options, done) => {
  fastify.get("/products", { schema: listPortalProductsSchema }, listPortalProducts);
  fastify.get("/products/by-category", { schema: listPortalProductsByCategorySchema }, listPortalProductsByCategory);
  fastify.get("/products/:id", { schema: portalProductSchema }, getPortalProduct);
  // Guest cart (kept in the browser): checked against stock and prices, nothing saved
  fastify.post("/cart/preview", { schema: cartLinesSchema }, previewCart);

  done();
};

export default portalRoutes;

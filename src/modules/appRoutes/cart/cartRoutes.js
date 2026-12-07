// Shopper cart: mounted at  {BASEPATH}/app/cart
// Needs an APP access token (every /app/* route does unless listed in PUBLIC_ROUTES).
// The guest version (POST /portal/cart/preview) is registered in portal/portalRoutes.js.
import { checkout, clearCart, getCart, removeCartItem, setCartItem, syncCart } from "./cartController.js";
import { cartItemParamSchema, cartLinesSchema, setCartItemSchema } from "./cartSchema.js";

const cartRoutes = (fastify, options, done) => {
  fastify.get("/", getCart);
  fastify.post("/sync", { schema: cartLinesSchema }, syncCart);
  fastify.put("/items/:productId", { schema: setCartItemSchema }, setCartItem);
  fastify.delete("/items/:productId", { schema: cartItemParamSchema }, removeCartItem);
  fastify.delete("/", clearCart);
  fastify.post("/checkout", checkout);

  done();
};

export default cartRoutes;

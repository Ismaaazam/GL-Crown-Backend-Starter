// Product routes: mounted at {BASEPATH}/admin/products
// Who may call each one: ROUTE_PERMISSIONS in utils/secuirty/accessRules.js.
import { createProduct, deleteProduct, getProduct, listProducts, updateProduct } from "./productController.js";
import { createProductSchema, listProductsSchema, productIdSchema, updateProductSchema } from "./productSchema.js";

const productRoutes = (fastify, options, done) => {
  fastify.get("/", { schema: listProductsSchema }, listProducts);
  fastify.get("/:id", { schema: productIdSchema }, getProduct);
  fastify.post("/", { schema: createProductSchema }, createProduct);
  fastify.put("/:id", { schema: updateProductSchema }, updateProduct);
  fastify.delete("/:id", { schema: productIdSchema }, deleteProduct);
  done();
};

export default productRoutes;

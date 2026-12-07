// Category routes: mounted at {BASEPATH}/admin/categories
// Who may call each one: ROUTE_PERMISSIONS in utils/secuirty/accessRules.js.
import { createCategory, deleteCategory, listCategories, updateCategory } from "./categoryController.js";

const idParam = { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } };
const body = {
  type: "object",
  required: ["name"],
  additionalProperties: false,
  properties: {
    name: { type: "string", minLength: 1, maxLength: 80 },
    description: { type: "string", maxLength: 255 },
    isActive: { type: "boolean" },
  },
};

const categoryRoutes = (fastify, options, done) => {
  fastify.get("/", { schema: { querystring: { type: "object", properties: { search: { type: "string", maxLength: 80 } } } } }, listCategories);
  fastify.post("/", { schema: { body } }, createCategory);
  fastify.put("/:id", { schema: { params: idParam, body } }, updateCategory);
  fastify.delete("/:id", { schema: { params: idParam } }, deleteCategory);
  done();
};

export default categoryRoutes;

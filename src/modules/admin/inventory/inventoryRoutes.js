// Inventory routes: mounted at {BASEPATH}/admin/inventory
// Who may call each one: ROUTE_PERMISSIONS in utils/secuirty/accessRules.js.
import { adjustStock, listInventory } from "./inventoryController.js";

const listSchema = {
  querystring: {
    type: "object",
    properties: {
      page: { type: "integer", minimum: 1 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
      level: { type: "string", enum: ["", "low", "out", "ok"] },
      search: { type: "string", maxLength: 100 },
    },
  },
};
const adjustSchema = {
  params: { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } },
  body: {
    type: "object",
    required: ["change", "reason"],
    additionalProperties: false,
    properties: {
      change: { type: "integer", minimum: -1000000, maximum: 1000000 },
      reason: { type: "string", minLength: 1, maxLength: 200 },
    },
  },
};

const inventoryRoutes = (fastify, options, done) => {
  fastify.get("/", { schema: listSchema }, listInventory);
  fastify.post("/:id/adjust", { schema: adjustSchema }, adjustStock);
  done();
};

export default inventoryRoutes;

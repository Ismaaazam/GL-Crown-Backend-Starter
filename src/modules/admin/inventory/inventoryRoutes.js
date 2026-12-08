// Inventory routes: mounted at {BASEPATH}/admin/inventory
// Who may call each one: ROUTE_PERMISSIONS in utils/secuirty/accessRules.js.
import {
  deleteBatchUnits,
  deleteUnitsById,
  downloadTemplate,
  getBatch,
  importBatchFile,
  listBatches,
  listInventory,
  listUnits,
} from "./inventoryController.js";

const paging = {
  page: { type: "integer", minimum: 1 },
  limit: { type: "integer", minimum: 1, maximum: 100 },
  search: { type: "string", maxLength: 100 },
};
const idParam = { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } };
const reason = { type: "string", minLength: 3, maxLength: 500 };

const listSchema = {
  querystring: { type: "object", properties: { ...paging, level: { type: "string", enum: ["", "low", "out", "ok"] } } },
};
const unitsSchema = {
  querystring: {
    type: "object",
    properties: {
      ...paging,
      productId: { type: "integer", minimum: 1 },
      batchId: { type: "integer", minimum: 1 },
      status: { type: "string", enum: ["", "available", "locked", "sold", "deleted"] },
    },
  },
};
const batchesSchema = { querystring: { type: "object", properties: paging } };
const deleteUnitsSchema = {
  body: {
    type: "object",
    required: ["unitIds", "reason"],
    additionalProperties: false,
    properties: { unitIds: { type: "array", minItems: 1, maxItems: 500, items: { type: "integer", minimum: 1 } }, reason },
  },
};
const deleteBatchSchema = {
  params: idParam,
  body: { type: "object", required: ["reason"], additionalProperties: false, properties: { reason } },
};

const inventoryRoutes = (fastify, options, done) => {
  fastify.get("/", { schema: listSchema }, listInventory);
  fastify.get("/units", { schema: unitsSchema }, listUnits);
  fastify.post("/units/delete", { schema: deleteUnitsSchema }, deleteUnitsById);
  fastify.get("/batches", { schema: batchesSchema }, listBatches);
  fastify.get("/batches/template", downloadTemplate);
  fastify.post("/batches/import", importBatchFile);
  fastify.get("/batches/:id", { schema: { params: idParam } }, getBatch);
  fastify.post("/batches/:id/delete", { schema: deleteBatchSchema }, deleteBatchUnits);
  done();
};

export default inventoryRoutes;

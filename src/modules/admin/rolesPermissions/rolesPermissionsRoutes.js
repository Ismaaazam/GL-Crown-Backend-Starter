// Roles & permissions routes: mounted at {BASEPATH}/admin/roles
// Who may call each one: ROUTE_PERMISSIONS in utils/secuirty/accessRules.js.
import { createRole, deleteRole, getRolePermissions, listRoles, setRolePermissions, updateRole } from "./rolesPermissionsController.js";

const idParam = { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } };
const roleName = { type: "string", minLength: 1, maxLength: 45 };

const createRoleSchema = {
  body: {
    type: "object",
    required: ["name", "roleType"],
    additionalProperties: false,
    properties: { name: roleName, roleType: { type: "string", enum: ["admin", "app"] } },
  },
};
const updateRoleSchema = {
  params: idParam,
  body: { type: "object", required: ["name", "isActive"], additionalProperties: false, properties: { name: roleName, isActive: { type: "boolean" } } },
};
const setPermissionsSchema = {
  params: idParam,
  body: {
    type: "object",
    required: ["permIds"],
    additionalProperties: false,
    properties: { permIds: { type: "array", maxItems: 500, uniqueItems: true, items: { type: "integer", minimum: 1 } } },
  },
};

const rolesPermissionsRoutes = (fastify, options, done) => {
  fastify.get("/", listRoles);
  fastify.post("/", { schema: createRoleSchema }, createRole);
  fastify.put("/:id", { schema: updateRoleSchema }, updateRole);
  fastify.delete("/:id", { schema: { params: idParam } }, deleteRole);
  fastify.get("/:id/permissions", { schema: { params: idParam } }, getRolePermissions);
  fastify.put("/:id/permissions", { schema: setPermissionsSchema }, setRolePermissions);
  done();
};

export default rolesPermissionsRoutes;

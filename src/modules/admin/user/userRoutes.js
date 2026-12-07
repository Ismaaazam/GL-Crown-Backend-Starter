// User management routes: mounted at {BASEPATH}/admin/users
// Who may call each one: ROUTE_PERMISSIONS in utils/secuirty/accessRules.js.
import { createUser, deleteUser, getUser, listUsers, updateUser } from "./userController.js";
import { createUserSchema, listUsersSchema, updateUserSchema, userIdSchema } from "./userSchema.js";

const userRoutes = (fastify, options, done) => {
  fastify.get("/", { schema: listUsersSchema }, listUsers);
  fastify.get("/:id", { schema: userIdSchema }, getUser);
  fastify.post("/", { schema: createUserSchema }, createUser);
  fastify.put("/:id", { schema: updateUserSchema }, updateUser);
  fastify.delete("/:id", { schema: userIdSchema }, deleteUser);
  done();
};

export default userRoutes;

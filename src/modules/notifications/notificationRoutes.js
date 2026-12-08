// The bell. Mounted twice: {BASEPATH}/admin/notifications (admin console) and
// {BASEPATH}/app/notifications (shop portal). Each needs that audience's access token
// (accessRules.js AUDIENCES); a person only ever reaches their own notifications.
import {
  deleteAll,
  deleteOne,
  getUnreadCount,
  listNotifications,
  readAll,
  readOne,
  removePushToken,
  savePushToken,
} from "./notificationController.js";
import { deleteOneSchema, listSchema, readOneSchema, removePushTokenSchema, savePushTokenSchema } from "./notificationSchema.js";

const notificationRoutes = (fastify, options, done) => {
  fastify.get("/", { schema: listSchema }, listNotifications);
  fastify.get("/unread-count", getUnreadCount);
  fastify.put("/read-all", readAll);
  fastify.put("/:id/read", { schema: readOneSchema }, readOne);
  fastify.delete("/", deleteAll);
  fastify.delete("/:id", { schema: deleteOneSchema }, deleteOne);
  fastify.post("/push-token", { schema: savePushTokenSchema }, savePushToken);
  fastify.delete("/push-token", { schema: removePushTokenSchema }, removePushToken);

  done();
};

export default notificationRoutes;

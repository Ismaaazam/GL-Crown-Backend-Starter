// Activity log routes: mounted at {BASEPATH}/admin/activity
// Access rules (activity.view) live in utils/secuirty/accessRules.js.
import { AUDIT_ENTITIES, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { listActivity } from "./activityController.js";

const listSchema = {
  querystring: {
    type: "object",
    properties: {
      page: { type: "integer", minimum: 1 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
      entityType: { type: "string", enum: ["", ...Object.values(AUDIT_ENTITIES)] },
      tag: { type: "string", enum: ["", ...Object.values(AUDIT_TAGS)] },
      search: { type: "string", maxLength: 100 },
    },
  },
};

const activityRoutes = (fastify, options, done) => {
  fastify.get("/", { schema: listSchema }, listActivity);
  done();
};

export default activityRoutes;

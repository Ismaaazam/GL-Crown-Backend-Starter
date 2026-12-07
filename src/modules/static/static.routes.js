import { ping } from "./static.controller.js";

const staticRoutes = (fastify, options, done) => {
  // Open route: listed in PUBLIC_ROUTES (src/utils/secuirty/accessRules.js)
  fastify.get("/ping", ping);

  done();
};

export default staticRoutes;

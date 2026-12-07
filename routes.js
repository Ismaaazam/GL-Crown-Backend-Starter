import adminRoutes from "./src/modules/admin/admin.routes.js";
import appRoutes from "./src/modules/appRoutes/app.routes.js";
import staticRoutes from "./src/modules/static/static.routes.js";
import portalRoutes from "./src/modules/portal/portalRoutes.js";

// Top level: one entry per audience. Features are registered inside each audience's routes file.
const allRoutes = (fastify, options, done) => {
  fastify.register(adminRoutes, { prefix: "/admin" });   // admin panel
  fastify.register(appRoutes, { prefix: "/app" });       // mobile / app users
  fastify.register(staticRoutes, { prefix: "/static" }); // public utility routes
  fastify.register(portalRoutes, { prefix: "/portal" }); // public product portal (Next.js shop)

  done();
};

export default allRoutes;

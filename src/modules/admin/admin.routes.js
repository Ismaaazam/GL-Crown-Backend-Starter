// Admin panel routes: mounted at  {BASEPATH}/admin
// Each feature folder in src/modules/admin/<feature>/ exports its own <feature>Routes.js;
// register it here with its prefix.
// Every route here requires an ADMIN access token unless listed in PUBLIC_ROUTES, and the
// permissions listed for it in ROUTE_PERMISSIONS (both in utils/secuirty/accessRules.js).

import authRoutes from "./auth/authRoutes.js";
import dashboardRoutes from "./dashboard/dashboardRoutes.js";
import userRoutes from "./user/userRoutes.js";
import rolesPermissionsRoutes from "./rolesPermissions/rolesPermissionsRoutes.js";
import productRoutes from "./products/productRoutes.js";
import categoryRoutes from "./categories/categoryRoutes.js";
import inventoryRoutes from "./inventory/inventoryRoutes.js";
import activityRoutes from "./activity/activityRoutes.js";
import profileRoutes from "./profile/profileRoutes.js";
import notificationRoutes from "../notifications/notificationRoutes.js";

const adminRoutes = (fastify, options, done) => {
  fastify.register(authRoutes, { prefix: "/auth" }); // /admin/auth/...
  fastify.register(dashboardRoutes, { prefix: "/dashboard" }); // /admin/dashboard/...
  fastify.register(userRoutes, { prefix: "/users" }); // /admin/users/...
  fastify.register(rolesPermissionsRoutes, { prefix: "/roles" }); // /admin/roles/...
  fastify.register(productRoutes, { prefix: "/products" }); // /admin/products/...
  fastify.register(categoryRoutes, { prefix: "/categories" }); // /admin/categories/...
  fastify.register(inventoryRoutes, { prefix: "/inventory" }); // /admin/inventory/...
  fastify.register(activityRoutes, { prefix: "/activity" }); // /admin/activity/...
  fastify.register(profileRoutes, { prefix: "/profile" }); // /admin/profile (own account)
  fastify.register(notificationRoutes, { prefix: "/notifications" }); // /admin/notifications/... (own bell)

  done();
};

export default adminRoutes;

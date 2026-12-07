// Dashboard routes: mounted at {BASEPATH}/admin/dashboard
// Who may call it: ROUTE_PERMISSIONS in utils/secuirty/accessRules.js (dashboard.view).
import { getDashboardSummary } from "./dashboardController.js";

const dashboardRoutes = (fastify, options, done) => {
  fastify.get("/summary", getDashboardSummary);
  done();
};

export default dashboardRoutes;

// server.js: runs the app as a normal long-running server (local dev, VM, container).
// On Vercel, api/index.js runs it instead (see vercel.json).
import { buildServer } from "./app.js"; // loads the .env file first

const { startDatabase } = await import("./dbInit.js");
const { assertAuthConfig } = await import("./src/utils/secuirty/Oauth.js");
const { startResetLinkCleanup } = await import("./src/modules/admin/auth/authHelpers.js");
const { cleanupCustomerResetLinks } = await import("./src/modules/appRoutes/appAuth/customerAuthHelpers.js");
const { startOrderConfirmJob } = await import("./src/modules/appRoutes/orders/orderLifecycle.js");
const { startNotificationCleanup } = await import("./src/modules/notifications/notificationService.js");

// Start server
const start = async () => {
  try {
    assertAuthConfig(); // stop now if token secrets are missing or weak
    await startDatabase();
    const fastify = await buildServer();
    const PORT = parseInt(process.env.PORT, 10) || 3050;
    await fastify.listen({ host: process.env.HOST || "0.0.0.0", port: PORT });
    console.log(`Server running at http://localhost:${PORT}`);
    startResetLinkCleanup([cleanupCustomerResetLinks]); // hourly: delete reset links (admin + customer) expired over a day ago
    startOrderConfirmJob(); // every minute: orders not paid within the payment window expire, their locked units go back to stock
    startNotificationCleanup(); // every 6 hours: idle push tokens off, dead tokens + old notifications deleted
  } catch (err) {
    console.error("Server crashed:", err);
    process.exit(1);
  }
};

start();

// app.js: builds the Fastify app. Used by both ways of running it:
//   server.js      a normal long-running server (local dev, any VM / container host)
//   api/index.js   a Vercel serverless function (one app per warm instance)
import Fastify from "fastify";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import multipart from "@fastify/multipart";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Load environment variables (before importing modules that read process.env).
// On Vercel there is no .env file: the values come from the project's settings.
const envFile = `.env.${process.env.NODE_ENV || "development"}`;
dotenv.config({ path: path.join(__dirname, envFile), quiet: true });
console.log("Loaded env file:", envFile);

// Every model + their associations (User → role, ...). server.js also gets them through
// dbInit.js, but on Vercel the database setup runs at build time, so load them here.
await import("./src/config/models.js");
const { default: routes } = await import("./routes.js");
const { checkRequest } = await import("./src/utils/secuirty/jwtsecuirty.js");
const { default: sequelize } = await import("./src/config/DBContext.js");
const { apiResponse, apiError, formatValidationErrors } = await import("./src/utils/commonUtil.js");
const { runJobs, jobsRequestAllowed } = await import("./src/jobs/jobs.js");

const DB_UNAVAILABLE_MESSAGE = "We can't reach our database right now. Please check your connection and try again in a moment.";
const DB_CONNECTION_ERRORS = new Set([
  "SequelizeConnectionError",
  "SequelizeConnectionRefusedError",
  "SequelizeHostNotFoundError",
  "SequelizeHostNotReachableError",
  "SequelizeConnectionTimedOutError",
  "SequelizeConnectionAcquireTimeoutError",
]);
const NETWORK_CODES = new Set(["EAI_AGAIN", "ENOTFOUND", "ETIMEDOUT", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH"]);
const isDatabaseUnavailable = (error) =>
  DB_CONNECTION_ERRORS.has(error?.name) ||
  NETWORK_CODES.has(error?.code) ||
  NETWORK_CODES.has(error?.parent?.code) ||
  NETWORK_CODES.has(error?.original?.code) ||
  /Connection terminated|timeout exceeded when trying to connect/i.test(error?.message || "");

// Build Fastify server
export const buildServer = async () => {
  const fastify = Fastify({
    logger: true,
    // Behind a proxy/load balancer (nginx, Render, Vercel, etc.) set TRUST_PROXY=true so req.ip
    // is the real client IP: rate limits and session ipAddress depend on it.
    trustProxy: process.env.TRUST_PROXY === "true",
    ajv: {
      customOptions: {
        strict: false,
        allErrors: true,
        removeAdditional: false,
      },
    },
  });

  // CORS
  await fastify.register(cors, {
    origin: "*",
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  });

  // Rate limiting: ONE generic limit for every request, per client IP
  await fastify.register(rateLimit, {
    global: true,
    max: Number(process.env.RATE_LIMIT_MAX) || 100,
    timeWindow: process.env.RATE_LIMIT_WINDOW || "1 minute",
    // Thrown as an error → the global error handler sends it in the standard shape
    errorResponseBuilder: (req, context) => ({
      statusCode: 429,
      message: `Too many requests. Please try again in ${context.after}.`,
    }),
  });

  // File uploads (inventory batch Excel): one file per request, 5 MB at most.
  // Only routes that call req.parts() / req.file() read multipart bodies.
  // (On Vercel the whole request body is capped at 4.5 MB by the platform.)
  await fastify.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 10, fieldSize: 2000 } });

  // Unknown route: same response shape as everything else
  fastify.setNotFoundHandler((req, reply) => reply.status(404).send(apiError(404, "The requested resource was not found")));

  // Global error handler: every error leaves in the standard { result: {...} } shape.
  // Must be set BEFORE the routes are registered, or they keep Fastify's default handler.
  fastify.setErrorHandler((error, req, reply) => {
    // Schema validation (authSchema.js etc.): friendly message per field
    if (error.validation) {
      const { msg, fields } = formatValidationErrors(error.validation);
      return reply.status(400).send(apiError(400, msg, { fields }));
    }
    // Database unreachable (network/DNS hiccup such as "getaddrinfo EAI_AGAIN", pool
    // timeout, DB restarting): a clear "try again" instead of the raw driver message
    if (isDatabaseUnavailable(error)) {
      req.log.error(error);
      return reply.status(503).send(apiError(503, DB_UNAVAILABLE_MESSAGE));
    }
    const statusCode = error.statusCode || 500;
    if (statusCode >= 500) req.log.error(error);
    // Don't leak internal error details (SQL, stack messages) to clients in production
    const hideDetails = statusCode >= 500 && process.env.NODE_ENV === "production";
    return reply.status(statusCode).send(apiError(statusCode, hideDetails ? "Something went wrong" : error.message || "Something went wrong"));
  });

  // Central access check (preValidation): open routes, token, session, audience, permissions.
  // Rules live in src/utils/secuirty/accessRules.js. Must be set up before any route.
  checkRequest(fastify);

  // Health check: server + DB (listed as an open route in accessRules.js)
  const health = async (req, reply) => {
    try {
      await sequelize.authenticate();
      return reply.status(200).send(apiResponse(200, true, "Server and DB up!"));
    } catch {
      return reply.status(500).send(apiError(500, "Server up, DB down."));
    }
  };
  fastify.get("/health", health);
  fastify.get("/api/health", health);

  // Scheduled jobs on demand (src/jobs/jobs.js): for hosts where nothing runs between
  // requests (Vercel). Open route, guarded by the CRON_SECRET bearer token instead.
  fastify.get("/jobs/run", { config: { rateLimit: false } }, async (req, reply) => {
    const check = jobsRequestAllowed(req.headers.authorization);
    if (!check.ok) return reply.status(check.status).send(apiError(check.status, check.message));
    const results = await runJobs();
    return reply.status(200).send(apiResponse(200, true, "Jobs ran", { results }));
  });

  // Routes (registered AFTER the handlers above: Fastify routes keep the error handler
  // that exists when they are registered)
  await fastify.register(routes, { prefix: process.env.BASEPATH || "/api/v1" });

  return fastify;
};

// ─────────────────────────────────────────────────────────────────────────────
// jwtsecuirty.js: CENTRAL ACCESS CHECK (one preValidation hook for EVERY request)
// ─────────────────────────────────────────────────────────────────────────────
// All authentication AND authorization happens here, using the rules in accessRules.js.
// Routes files declare no auth config and no middleware: once this hook passes, the
// request simply goes to its handler.
//
//  request
//    │  (global rate limit, onRequest: server.js)
//    │
//    ├─ no matching route .......................... let Fastify answer 404
//    ├─ request.audience = "admin" | "app" | null .. from the path (AUDIENCES)
//    ├─ route in PUBLIC_ROUTES ..................... allowed (login, refresh, reset...)
//    │
//    ├─ 1. Authorization: Bearer <accessToken>? .... missing → 401
//    ├─ 2. decrypt + verify signature/expiry ....... expired → 440 (client calls refresh-token)
//    │                                               invalid → 401
//    ├─ 3. session (sid) still active in DB? ....... no      → 419 (logged out / revoked)
//    ├─ 4. user account still active? .............. no      → 403
//    ├─ 5. right audience? ......................... admin token on /app route (or reverse) → 403
//    ├─ 6. role holds ROUTE_PERMISSIONS[route]? .... no      → 403
//    │
//    └─ request.user = { id, roleId, userType, sessionId, ... }  → route handler runs
// ─────────────────────────────────────────────────────────────────────────────

import { apiError } from "../commonUtil.js";
import { AUTH_MESSAGES, AUTH_STATUS } from "../constants/authConstants.js";
import { verifyAccessToken } from "./Oauth.js";
import { AUDIENCES, EXPIRED_TOKEN_ROUTES, PUBLIC_ROUTES, ROUTE_PERMISSIONS } from "./accessRules.js";
import { getActiveSessionWithUser } from "../../modules/admin/auth/auth.nativequery.js";
import { hasPermission } from "../../modules/admin/rolesPermissions/rolesPermissions.nativequery.js";
import { CUSTOMER_ROLE_NAME, getActiveCustomerSession } from "../../modules/appRoutes/appAuth/customerAuthHelpers.js";
import { USER_TYPES } from "../constants/rbacConstants.js";

const deny = (reply, status, message) => reply.code(status).send(apiError(status, message));

const basePath = () => process.env.BASEPATH || "/api/v1";

// "/api/v1/admin/auth/admin-login" → "/admin/auth/admin-login"; "/health" stays "/health"
const stripBasePath = (url) => {
  const base = basePath();
  return url === base || url.startsWith(`${base}/`) ? url.slice(base.length) || "/" : url;
};

// Fastify adds HEAD automatically for every GET route: it follows the GET rules
const routeKey = (method, url) => `${method === "HEAD" ? "GET" : method} ${stripBasePath(url)}`;

const audienceFor = (path) => AUDIENCES.find((a) => path.startsWith(a.prefix))?.userType ?? null;

// Every rule must name a real route, otherwise the server refuses to start
const assertRulesMatchRoutes = (registeredKeys) => {
  const ruleKeys = [...PUBLIC_ROUTES, ...EXPIRED_TOKEN_ROUTES, ...Object.keys(ROUTE_PERMISSIONS)];
  const unknown = ruleKeys.filter((key) => !registeredKeys.has(key));
  if (unknown.length) {
    throw new Error(`accessRules.js names routes that don't exist (check method/path):\n - ${unknown.join("\n - ")}`);
  }
  const both = PUBLIC_ROUTES.filter((key) => ROUTE_PERMISSIONS[key]);
  if (both.length) {
    throw new Error(`accessRules.js: a public route can't require permissions:\n - ${both.join("\n - ")}`);
  }
};

export function checkRequest(fastify) {
  const publicRoutes = new Set(PUBLIC_ROUTES); // fast lookup
  const expiredTokenRoutes = new Set(EXPIRED_TOKEN_ROUTES);
  const registeredKeys = new Set();

  fastify.decorateRequest("user", null);
  fastify.decorateRequest("audience", null);

  // Collect every route as it is registered, then validate the rules once all routes exist
  fastify.addHook("onRoute", (route) => {
    for (const method of [].concat(route.method)) registeredKeys.add(routeKey(method, route.url));
  });
  fastify.addHook("onReady", async () => assertRulesMatchRoutes(registeredKeys));

  fastify.addHook("preValidation", async (request, reply) => {
    // No route matched → no handler will run; let Fastify send its normal 404
    const routeUrl = request.routeOptions?.url;
    if (!routeUrl) return;

    const key = routeKey(request.method, routeUrl);
    request.audience = audienceFor(stripBasePath(routeUrl));

    // ── Open route ───────────────────────────────────────────────────────────
    if (publicRoutes.has(key)) return;

    // ── 1. Read the token ────────────────────────────────────────────────────
    const [scheme, token] = (request.headers.authorization || "").split(" ");
    if (scheme !== "Bearer" || !token) return deny(reply, AUTH_STATUS.UNAUTHORIZED, AUTH_MESSAGES.MISSING_TOKEN);

    // ── 2. Decrypt + verify (signature, expiry, tokenType = access) ──────────
    // Routes in EXPIRED_TOKEN_ROUTES (logout) skip only the expiry check.
    const result = verifyAccessToken(token, { ignoreExpiration: expiredTokenRoutes.has(key) });
    if (!result.valid) {
      return result.reason === "EXPIRED"
        ? deny(reply, AUTH_STATUS.TOKEN_EXPIRED, AUTH_MESSAGES.TOKEN_EXPIRED)
        : deny(reply, AUTH_STATUS.UNAUTHORIZED, AUTH_MESSAGES.INVALID_TOKEN);
    }
    const { sid, userId } = result.payload;

    // ── Shop customers (Customers table): their own sessions, /app routes only ─
    // A customer token is never accepted outside /app, and an admin token never on /app.
    const isCustomerToken = result.payload.userType === USER_TYPES.CUSTOMER;
    if (isCustomerToken !== (request.audience === USER_TYPES.CUSTOMER)) {
      return deny(reply, AUTH_STATUS.FORBIDDEN, AUTH_MESSAGES.WRONG_AUDIENCE);
    }
    if (isCustomerToken) {
      const customer = await getActiveCustomerSession(sid);
      if (!customer || customer.customerId !== userId) return deny(reply, AUTH_STATUS.SESSION_ENDED, AUTH_MESSAGES.SESSION_ENDED);
      if (customer.status !== "active") return deny(reply, AUTH_STATUS.FORBIDDEN, AUTH_MESSAGES.ACCOUNT_INACTIVE);
      // /app routes need no admin permissions (ROUTE_PERMISSIONS lists /admin routes only)
      request.user = {
        id: customer.id,
        firstName: customer.firstName,
        lastName: customer.lastName,
        email: customer.email,
        phone: customer.phone,
        userType: USER_TYPES.CUSTOMER,
        roleId: null,
        roleName: CUSTOMER_ROLE_NAME,
        sessionId: customer.sessionId,
        deviceId: customer.deviceId,
      };
      return;
    }

    // ── 3. Session still alive? (this is what makes logout instant) ──────────
    const session = await getActiveSessionWithUser(sid);
    if (!session || session.userId !== userId) return deny(reply, AUTH_STATUS.SESSION_ENDED, AUTH_MESSAGES.SESSION_ENDED);

    // ── 4. Account still allowed? (session.isActive here is the USER's flag) ─
    if (!session.isActive || session.status !== "active") {
      return deny(reply, AUTH_STATUS.FORBIDDEN, AUTH_MESSAGES.ACCOUNT_INACTIVE);
    }

    // ── 5. Audience: admin accounts → /admin routes, app accounts → /app routes
    if (request.audience && session.userType !== request.audience) {
      return deny(reply, AUTH_STATUS.FORBIDDEN, AUTH_MESSAGES.WRONG_AUDIENCE);
    }

    // Fresh from the DB on every request, so role changes apply immediately
    const roleId = session.roleIsActive ? session.roleId : null; // inactive role = no permissions

    // ── 6. Permissions required by this route (all of them) ─────────────────
    const required = ROUTE_PERMISSIONS[key];
    if (required?.length) {
      const checks = roleId ? await Promise.all(required.map((name) => hasPermission(roleId, name))) : [false];
      if (!checks.every(Boolean)) return deny(reply, AUTH_STATUS.FORBIDDEN, AUTH_MESSAGES.PERMISSION_DENIED);
    }

    request.user = {
      id: session.id,
      firstName: session.firstName,
      lastName: session.lastName,
      email: session.email,
      phone: session.phone,
      image: session.image,
      userType: session.userType,
      roleId,
      roleName: session.roleName,
      firstTimeLogin: session.firstTimeLogin,
      sessionId: session.sessionId,
      deviceId: session.deviceId,
    };
  });
}

// Shop customer auth routes: mounted at  {BASEPATH}/app/app-auth
//
// Customers only (Customers table). Admin console accounts sign in at /admin/auth.
// Access (open routes, token, audience) is defined in src/utils/secuirty/accessRules.js
// and checked by the preValidation hook in jwtsecuirty.js.

import {
  changePasswordSchema,
  checkPasswordLinkSchema,
  forgotPasswordSchema,
  googleLoginSchema,
  loginSchema,
  logoutSchema,
  refreshTokenSchema,
  signupSchema,
  updatePasswordSchema,
} from "../../admin/auth/authSchema.js";
import {
  changePassword,
  checkPasswordLink,
  checkSession,
  forgotPassword,
  googleConfig,
  googleLogin,
  login,
  logout,
  refreshToken,
  signup,
  updatePassword,
} from "./authController.js";
import { GOOGLE_RATE_LIMIT } from "../../../utils/secuirty/googleAuth.js";

const appAuthRoutes = (fastify, options, done) => {
  fastify.post("/signup", { schema: signupSchema }, signup);
  fastify.post("/app-login", { schema: loginSchema }, login);
  // Sign in / sign up with Google, shop portal only (GOOGLE_PORTAL_CLIENT_ID).
  // /google has a stricter limit than the global one: each call verifies a token with Google
  fastify.get("/google-config", googleConfig);
  fastify.post("/google", { schema: googleLoginSchema, config: { rateLimit: GOOGLE_RATE_LIMIT } }, googleLogin);
  fastify.post("/refresh-token", { schema: refreshTokenSchema }, refreshToken);
  fastify.post("/forgot-password", { schema: forgotPasswordSchema }, forgotPassword);
  fastify.get("/check-password-link", { schema: checkPasswordLinkSchema }, checkPasswordLink);
  fastify.post("/update-pwd", { schema: updatePasswordSchema }, updatePassword);
  fastify.get("/check-session", checkSession);
  fastify.post("/logout", { schema: logoutSchema }, logout);
  fastify.post("/change-password", { schema: changePasswordSchema }, changePassword);

  done();
};

export default appAuthRoutes;

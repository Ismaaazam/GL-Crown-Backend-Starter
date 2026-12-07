// Shop customer auth routes: mounted at  {BASEPATH}/app/app-auth
//
// Customers only (Customers table). Admin console accounts sign in at /admin/auth.
// Access (open routes, token, audience) is defined in src/utils/secuirty/accessRules.js
// and checked by the preValidation hook in jwtsecuirty.js.

import {
  changePasswordSchema,
  checkPasswordLinkSchema,
  forgotPasswordSchema,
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
  login,
  logout,
  refreshToken,
  signup,
  updatePassword,
} from "./authController.js";

const appAuthRoutes = (fastify, options, done) => {
  fastify.post("/signup", { schema: signupSchema }, signup);
  fastify.post("/app-login", { schema: loginSchema }, login);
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

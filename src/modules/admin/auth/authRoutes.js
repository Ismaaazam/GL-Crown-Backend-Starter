// Admin auth routes: mounted at  {BASEPATH}/admin/auth
//
// Routes only declare  path + schema + handler. Who may call them (open routes, token,
// admin-only audience, permissions) is decided centrally in
// src/utils/secuirty/accessRules.js and checked by the preValidation hook in jwtsecuirty.js.

import {
  changePassword,
  checkPasswordLink,
  checkSession,
  forgotPassword,
  login,
  logout,
  refreshToken,
  updatePassword,
} from "./authController.js";
import {
  changePasswordSchema,
  checkPasswordLinkSchema,
  forgotPasswordSchema,
  loginSchema,
  logoutSchema,
  refreshTokenSchema,
  updatePasswordSchema,
} from "./authSchema.js";

const authRoutes = (fastify, options, done) => {
  fastify.post("/admin-login", { schema: loginSchema }, login);
  fastify.post("/refresh-token", { schema: refreshTokenSchema }, refreshToken);
  fastify.post("/forgot-password", { schema: forgotPasswordSchema }, forgotPassword);
  fastify.get("/check-password-link", { schema: checkPasswordLinkSchema }, checkPasswordLink);
  fastify.post("/update-pwd", { schema: updatePasswordSchema }, updatePassword);
  fastify.get("/check-session", checkSession);
  fastify.post("/logout", { schema: logoutSchema }, logout);
  fastify.post("/change-password", { schema: changePasswordSchema }, changePassword);

  done();
};

export default authRoutes;

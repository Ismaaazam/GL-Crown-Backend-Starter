// Request validation for auth routes (JSON Schema, checked by Fastify before the
// controller runs; a bad request gets a 400 automatically).
// Same role as the old repo's docs/api-docs/swaggerSchema/authSchema.js.

// Messages for these rules are produced by formatValidationErrors (utils/commonUtil.js):
//   empty → "Email is required", too long → "Email must be at most 100 characters", etc.
// Any text is accepted as an email (test accounts use made-up addresses): no format check
const email = { type: "string", minLength: 1, maxLength: 100 };
// bcrypt only reads 72 bytes, so longer passwords are rejected instead of silently cut
const password = { type: "string", minLength: 1, maxLength: 72 };
const newPassword = { type: "string", minLength: 8, maxLength: 72 };
const token = { type: "string", minLength: 20, maxLength: 1000 };

export const loginSchema = {
  body: {
    type: "object",
    required: ["email", "password"],
    additionalProperties: false,
    properties: { email, password },
  },
};

export const signupSchema = {
  body: {
    type: "object",
    required: ["firstName", "email", "password"],
    additionalProperties: false,
    properties: {
      firstName: { type: "string", minLength: 1, maxLength: 255 },
      lastName: { type: "string", maxLength: 255 },
      email,
      phone: { type: "string", minLength: 5, maxLength: 24 },
      password: newPassword,
    },
  },
};

// Sign in with Google (shop customers, POST /app/app-auth/google): the ID token (JWT) Google gave
// the browser. Checked in utils/secuirty/googleAuth.js.
export const googleLoginSchema = {
  body: {
    type: "object",
    required: ["idToken"],
    additionalProperties: false,
    properties: { idToken: { type: "string", minLength: 1, maxLength: 4096 } },
  },
};

export const refreshTokenSchema = {
  body: {
    type: "object",
    required: ["refreshToken"],
    additionalProperties: false,
    properties: { refreshToken: token },
  },
};

export const logoutSchema = {
  body: {
    type: ["object", "null"],
    additionalProperties: false,
    properties: { allDevices: { type: "boolean" } },
  },
};

export const changePasswordSchema = {
  body: {
    type: "object",
    required: ["currentPassword", "newPassword"],
    additionalProperties: false,
    // newPassword: strength is checked in the controller, which returns the rule results
    properties: { currentPassword: password, newPassword: password, confirmPassword: password },
  },
};

export const forgotPasswordSchema = {
  body: {
    type: "object",
    required: ["email"],
    additionalProperties: false,
    properties: { email },
  },
};

export const checkPasswordLinkSchema = {
  querystring: {
    type: "object",
    required: ["token"],
    properties: { token },
  },
};

// password / confirmPassword only need to be present here: the policy (length, letters,
// number, special character) and the match are checked in resetPasswordWithLink, which
// answers with per-rule results the reset page displays.
export const updatePasswordSchema = {
  body: {
    type: "object",
    required: ["token", "password", "confirmPassword"],
    additionalProperties: false,
    properties: { token, password, confirmPassword: password },
  },
};

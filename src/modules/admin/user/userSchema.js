// Request validation for admin user management. Messages come from
// formatValidationErrors (utils/commonUtil.js). Password strength, uniqueness and
// "may you assign this role" are checked in userController.js.
const idParam = { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } };
const profile = {
  firstName: { type: "string", minLength: 1, maxLength: 255 },
  lastName: { type: "string", maxLength: 255 },
  email: { type: "string", minLength: 1, maxLength: 100 }, // no format check: test accounts use made-up addresses
  phone: { type: "string", maxLength: 24 },
  roleId: { type: "integer", minimum: 1 },
};

export const listUsersSchema = {
  querystring: {
    type: "object",
    properties: {
      page: { type: "integer", minimum: 1 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
      search: { type: "string", maxLength: 100 },
      status: { type: "string", enum: ["", "active", "disabled"] },
      userType: { type: "string", enum: ["", "admin", "app"] },
    },
  },
};

export const userIdSchema = { params: idParam };

export const createUserSchema = {
  body: {
    type: "object",
    required: ["firstName", "email", "password", "roleId"],
    additionalProperties: false,
    properties: { ...profile, password: { type: "string", minLength: 1, maxLength: 72 } },
  },
};

export const updateUserSchema = {
  params: idParam,
  body: {
    type: "object",
    required: ["firstName", "email", "roleId", "status"],
    additionalProperties: false,
    properties: { ...profile, status: { type: "string", enum: ["active", "disabled"] } },
  },
};

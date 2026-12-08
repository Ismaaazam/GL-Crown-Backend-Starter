// Request validation for /admin/notifications and /app/notifications
const idParam = {
  params: { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } },
};

export const listSchema = {
  querystring: {
    type: "object",
    properties: { page: { type: "integer", minimum: 1 }, limit: { type: "integer", minimum: 1, maximum: 50 } },
  },
};

export const readOneSchema = idParam;
export const deleteOneSchema = idParam;

// FCM web tokens are ~150–250 characters; anything far outside that isn't one
const token = { type: "string", minLength: 20, maxLength: 1024, pattern: "^[A-Za-z0-9_:\-]+$" };

export const savePushTokenSchema = {
  body: {
    type: "object",
    required: ["token"],
    additionalProperties: false,
    properties: { token, platform: { type: "string", enum: ["web", "android", "ios"] } },
  },
};

export const removePushTokenSchema = {
  body: { type: "object", required: ["token"], additionalProperties: false, properties: { token } },
};

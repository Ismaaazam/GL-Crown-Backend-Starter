// Request validation for "My profile". Messages come from formatValidationErrors
// (utils/commonUtil.js). Phone uniqueness is checked in profileController.js.
export const updateProfileSchema = {
  body: {
    type: "object",
    required: ["firstName"],
    additionalProperties: false,
    properties: {
      firstName: { type: "string", minLength: 1, maxLength: 255 },
      lastName: { type: "string", maxLength: 255 },
      phone: { type: "string", maxLength: 24 },
    },
  },
};

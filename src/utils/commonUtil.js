// Every API response (success or error) has the same shape:
//
//   { result: { type: "SUCCESS" | "FAILURE", success, code, msg, data } }
//
// so the frontend always reads result.msg / result.data the same way.
import { waitUntil } from "@vercel/functions";

export const apiResponse = (code, success, msg, data = {}) => ({
  result: {
    type: success ? "SUCCESS" : "FAILURE",
    success,
    code,
    msg,
    data,
  },
});

export const apiError = (code, msg, data = {}) => apiResponse(code, false, msg, data);

// Reply helpers used by the controllers
export const sendSuccess = (reply, msg, data = {}, code = 200) => reply.status(code).send(apiResponse(code, true, msg, data));
export const sendFailure = (reply, code, msg, data = {}) => reply.status(code).send(apiError(code, msg, data));

// ── Schema validation errors → readable messages ────────────────────────────
// Fastify says:  body must have required property 'email'
// We send:       { msg: "Email is required", fields: { email: "Email is required" } }

// "currentPassword" → "Current password",  "roleId" → "Role"
const toLabel = (field) => {
  const words = field.replace(/(.)Id$/, "$1").replace(/([A-Z])/g, " $1").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

// The field an error belongs to, e.g. "email"
const fieldOf = (err) => {
  if (err.keyword === "required") return err.params.missingProperty;
  if (err.keyword === "additionalProperties") return err.params.additionalProperty;
  return err.instancePath.split("/").filter(Boolean).join(".");
};

const messageFor = (err, label) => {
  const { limit, type, format } = err.params;
  switch (err.keyword) {
    case "required":
      return `${label} is required`;
    case "minLength":
      return limit <= 1 ? `${label} is required` : `${label} must be at least ${limit} characters`;
    case "maxLength":
      return `${label} must be at most ${limit} characters`;
    case "format":
      return format === "email" ? "Enter a valid email address" : `${label} is not valid`;
    case "type":
      if (type === "integer") return `${label} must be a whole number`;
      if (type === "number") return `${label} must be a number`;
      return `${label} is not valid`;
    case "minimum":
      return `${label} must be ${limit} or more`;
    case "maximum":
      return `${label} must be ${limit} or less`;
    case "enum":
      return `Choose a valid ${label.toLowerCase()}`;
    case "additionalProperties":
      return `"${err.params.additionalProperty}" is not an accepted field`;
    default:
      return `${label} is not valid`;
  }
};

// When one field has several problems, the first kind in this list wins
const PRIORITY = ["required", "type", "minLength", "format", "maxLength", "minimum", "maximum", "pattern", "enum"];
const rank = (err) => (PRIORITY.includes(err.keyword) ? PRIORITY.indexOf(err.keyword) : PRIORITY.length);

export const formatValidationErrors = (errors = []) => {
  const fields = {};
  const sorted = [...errors].sort((a, b) => rank(a) - rank(b));
  for (const err of sorted) {
    const field = fieldOf(err);
    if (!field || fields[field]) continue; // no field, or this field already has a message
    fields[field] = messageFor(err, toLabel(field.split(".").pop()));
  }
  return { msg: Object.values(fields)[0] || "The request is not valid", fields };
};

// 80 → "$80.00"  (currency from CURRENCY in .env, default USD)
export const formatPrice = (price) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency: process.env.CURRENCY || "USD" }).format(Number(price));

// Runs `task` after the reply has been sent. Errors are logged, never sent to the client.
// Used by forgot-password so the response time doesn't reveal whether an email exists.
// On Vercel, waitUntil keeps the function alive until the task is done (otherwise it can be
// frozen as soon as the reply is sent); anywhere else it does nothing.
export const runInBackground = (label, task) => {
  const done = new Promise((resolve) => setImmediate(resolve))
    .then(task)
    .catch((err) => console.error(`[background:${label}]`, err?.message || err));
  waitUntil(done);
};

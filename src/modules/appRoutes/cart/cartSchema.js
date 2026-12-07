// Request validation for the cart (portal guests and signed-in shoppers)
const quantity = { type: "integer", minimum: 0, maximum: 1000 };

// [{ productId, quantity }]: what the browser keeps in localStorage
const items = {
  type: "array",
  maxItems: 100,
  items: {
    type: "object",
    required: ["productId", "quantity"],
    additionalProperties: false,
    properties: { productId: { type: "integer", minimum: 1 }, quantity },
  },
};

const productIdParam = {
  type: "object",
  required: ["productId"],
  properties: { productId: { type: "integer", minimum: 1 } },
};

export const cartLinesSchema = {
  body: { type: "object", required: ["items"], additionalProperties: false, properties: { items } },
};

export const setCartItemSchema = {
  params: productIdParam,
  body: { type: "object", required: ["quantity"], additionalProperties: false, properties: { quantity } },
};

export const cartItemParamSchema = { params: productIdParam };

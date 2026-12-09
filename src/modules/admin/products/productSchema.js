// Request validation for products. Messages come from formatValidationErrors
// (utils/commonUtil.js), e.g. "Price must be a number", "Stock must be 0 or more".
const fields = {
  name: { type: "string", minLength: 1, maxLength: 150 },
  sku: { type: "string", minLength: 1, maxLength: 50 },
  description: { type: "string", maxLength: 2000 },
  categoryId: { type: ["integer", "null"], minimum: 1 }, // "" or null = no category
  price: { type: "number", minimum: 0, maximum: 9999999999 },
  stock: { type: "integer", minimum: 0, maximum: 1000000000 }, // accepted for old forms, IGNORED: stock comes from serial units
  status: { type: "string", enum: ["active", "draft", "archived"] },
  image: { type: ["string", "null"], maxLength: 255 }, // file name in public/products/, "" or null = no image
  imageAlt: { type: ["string", "null"], maxLength: 255 }, // alt text, "" or null = product name
};
const idParam = { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } };

export const listProductsSchema = {
  querystring: {
    type: "object",
    properties: {
      page: { type: "integer", minimum: 1 },
      limit: { type: "integer", minimum: 1, maximum: 100 },
      search: { type: "string", maxLength: 100 },
      status: { type: "string", enum: ["", "active", "draft", "archived"] },
      categoryId: { type: "integer", minimum: 1 },
    },
  },
};
export const productIdSchema = { params: idParam };
export const createProductSchema = {
  body: { type: "object", required: ["name", "sku", "price", "status"], additionalProperties: false, properties: fields },
};
export const updateProductSchema = { params: idParam, body: createProductSchema.body };

// Request validation for the public product portal (GL Crown shop, Next.js on port 3001).
const idParam = { type: "object", required: ["id"], properties: { id: { type: "integer", minimum: 1 } } };

export const listPortalProductsSchema = {
  querystring: {
    type: "object",
    properties: {
      page: { type: "integer", minimum: 1 },
      limit: { type: "integer", minimum: 1, maximum: 48 },
      search: { type: "string", maxLength: 100 },
      category: { type: "integer", minimum: 1 },
    },
  },
};

export const listPortalProductsByCategorySchema = {
  querystring: {
    type: "object",
    properties: {
      search: { type: "string", maxLength: 100 },
      perSection: { type: "integer", minimum: 1, maximum: 24 },
    },
  },
};

export const portalProductSchema = { params: idParam };

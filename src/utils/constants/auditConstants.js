// ─────────────────────────────────────────────────────────────────────────────
// Activity log (audit) tags
// ─────────────────────────────────────────────────────────────────────────────
// Every row in "ActivityLogs" gets a list of tags in its "tags" column, e.g.
//
//   {user,update,access}        an admin changed someone's role
//   {role,permissions,access}   permissions of a role were granted / removed
//   {product,update,price}      a product's price changed
//   {inventory,adjust,stock-out} stock was removed
//
// The first two tags are always  <what was changed>  and  <what was done>.
// The rest describe WHY the change matters, so you can find e.g. every
// access change with one filter (UI) or one query (DB):
//
//   SELECT * FROM "ActivityLogs" WHERE 'access' = ANY("tags") ORDER BY "createdAt" DESC;
// ─────────────────────────────────────────────────────────────────────────────

// What was changed (also stored in the "entityType" column)
export const AUDIT_ENTITIES = {
  USER: "user",
  ROLE: "role",
  PRODUCT: "product",
  CATEGORY: "category",
  INVENTORY: "inventory",
  ORDER: "order", // a shopper placed an order (checkout in the portal)
};

// What was done
export const AUDIT_ACTIONS = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  PERMISSIONS: "permissions", // a role's permission set changed
  ADJUST: "adjust", // stock went up or down
};

// Why it matters (extra tags)
export const AUDIT_TAGS = {
  ACCESS: "access", // changes what someone may do: role given to a user, permissions granted/removed
  STATUS: "status", // something was switched on or off: user disabled, role/category deactivated, product archived
  PRICE: "price", // a product's price changed
  STOCK_IN: "stock-in", // stock added
  STOCK_OUT: "stock-out", // stock removed
  SALE: "sale", // stock went out because a shopper bought it (checkout)
};

// Text shown for each tag on the Activity log page (the frontend shows these as-is)
export const AUDIT_TAG_LABELS = {
  user: "Users",
  role: "Roles",
  product: "Products",
  category: "Categories",
  inventory: "Inventory",
  order: "Orders",
  create: "Created",
  update: "Updated",
  delete: "Deleted",
  permissions: "Permissions",
  adjust: "Stock adjusted",
  access: "Access change",
  status: "Status change",
  price: "Price change",
  "stock-in": "Stock in",
  "stock-out": "Stock out",
  sale: "Sale",
};

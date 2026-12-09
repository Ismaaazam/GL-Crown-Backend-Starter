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
  BATCH: "batch", // an inventory batch was imported (Excel of serial-numbered units)
  PAYMENT: "payment", // a shopper paid (or tried to pay) for an order
};

// What was done
export const AUDIT_ACTIONS = {
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  PERMISSIONS: "permissions", // a role's permission set changed
  ADJUST: "adjust", // stock went up or down
  IMPORT: "import", // a batch of units was imported
  LOCK: "lock", // paid units were locked to their order until the sale is confirmed
  RELEASE: "release", // an order closed; any units locked to it went back to stock
};

// Why it matters (extra tags)
export const AUDIT_TAGS = {
  ACCESS: "access", // changes what someone may do: role given to a user, permissions granted/removed
  STATUS: "status", // something was switched on or off: user disabled, role/category deactivated, product archived
  PRICE: "price", // a product's price changed
  STOCK_IN: "stock-in", // stock added
  STOCK_OUT: "stock-out", // stock removed
  SALE: "sale", // stock went out because a shopper bought it (payment)
  CART_RELEASE: "cart-release", // (old rows) units held in shopper carts went back to stock
  UNITS_DELETED: "units-deleted", // serial units taken out of stock by an admin, with a reason
  PAYMENT_FAILED: "payment-failed", // a payment attempt was declined
  EXPIRED: "expired", // an order was not paid in time
};

// Text shown for each tag on the Activity log page (the frontend shows these as-is)
export const AUDIT_TAG_LABELS = {
  user: "Users",
  role: "Roles",
  product: "Products",
  category: "Categories",
  inventory: "Inventory",
  order: "Orders",
  batch: "Batches",
  payment: "Payments",
  create: "Created",
  update: "Updated",
  delete: "Deleted",
  permissions: "Permissions",
  adjust: "Stock adjusted",
  import: "Imported",
  lock: "Locked",
  release: "Released",
  access: "Access change",
  status: "Status change",
  price: "Price change",
  "stock-in": "Stock in",
  "stock-out": "Stock out",
  sale: "Sale",
  "cart-release": "Cart hold released",
  "units-deleted": "Units deleted",
  "payment-failed": "Payment failed",
  expired: "Expired",
};

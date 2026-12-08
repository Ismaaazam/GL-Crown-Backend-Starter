import { formatPrice } from "../../../utils/commonUtil.js";
import { fullName } from "../common/accessHelpers.js";
import ActivityLog from "./activityModel.js";

// Records one change in the activity log.
//
//   await logActivity(req, transaction, {
//     entity: "product",               // what was changed  (AUDIT_ENTITIES)
//     action: "update",                // what was done     (AUDIT_ACTIONS)
//     entityId: product.id,
//     entityName: product.name,
//     summary: `Updated product "Ring" (price)`,
//     changes: { price: { from: 10, to: 12 } },   // optional
//     tags: ["price"],                 // optional extra tags (AUDIT_TAGS)
//   });
//
// Pass the transaction of the change itself: the log row is saved only if the change is.
export const logActivity = (req, transaction, { entity, action, entityId = null, entityName = null, summary, changes = null, tags = [] }) =>
  ActivityLog.create(
    {
      actorId: req.user?.userType === "customer" ? null : req.user?.id ?? null, // actorId = admin Users id; customers are named only
      actorName: fullName(req.user) || req.user?.email || "System",
      actorRole: req.user?.roleName ?? null,
      action: `${entity}.${action}`,
      entityType: entity,
      entityId,
      entityName,
      summary,
      changes: changes && Object.keys(changes).length ? changes : null,
      tags: [...new Set([entity, action, ...tags])],
      ipAddress: req.ip || null,
    },
    { transaction }
  );

// Compares two versions of a record and returns only what changed:
//   diff({ name: "A", price: 1 }, { name: "A", price: 2 }, ["name", "price"])
//   → { price: { from: 1, to: 2 } }
export const diff = (before, after, fields) => {
  const changes = {};
  for (const field of fields) {
    const from = before[field] ?? null;
    const to = after[field] ?? null;
    if (String(from) !== String(to)) changes[field] = { from, to };
  }
  return changes;
};

// ── Showing "changes" to people ─────────────────────────────────────────────
// The "changes" column keeps raw values ({ price: { from: 80, to: 90 } }).
// describeChanges turns them into readable rows for the Activity log page:
//   [{ field: "Price", from: "$80.00", to: "$90.00" }]          a value that changed
//   [{ field: "Reason", value: "Damaged in transit" }]           extra detail of the change

const FIELD_LABELS = {
  firstName: "First name",
  lastName: "Last name",
  email: "Email",
  phone: "Phone",
  role: "Role",
  status: "Status",
  name: "Name",
  sku: "SKU",
  description: "Description",
  category: "Category",
  image: "Image",
  imageAlt: "Image alt text",
  categoryId: "Category id", // only in entries logged before names were stored
  price: "Price",
  stock: "Stock",
  isActive: "Active",
  granted: "Granted",
  removed: "Removed",
  reason: "Reason",
  sold: "Sold",
  released: "Released from carts",
};

// Fields that can hold long text: shown in the table, but only named in the summary
const LONG_FIELDS = ["description"];

const showValue = (field, value) => {
  if (value === null || value === undefined || value === "") return "(empty)";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.join(", ");
  if (field === "price") return formatPrice(value);
  if (field === "status") return String(value).charAt(0).toUpperCase() + String(value).slice(1);
  const text = String(value);
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
};

const isFromTo = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && "to" in value;

export const describeChanges = (changes) => {
  if (!changes) return [];
  const rows = [];
  for (const [key, value] of Object.entries(changes)) {
    const field = FIELD_LABELS[key] ?? key;
    if (isFromTo(value)) rows.push({ field, from: showValue(key, value.from), to: showValue(key, value.to) });
    else if (Array.isArray(value) ? value.length : value != null) rows.push({ field, value: showValue(key, value) });
  }
  return rows;
};

// One line for the summary column:  price: $80.00 → $90.00, status: Draft → Active, description
export const summarizeChanges = (changes) =>
  Object.entries(changes)
    .filter(([, value]) => isFromTo(value))
    .map(([key, { from, to }]) => {
      const field = (FIELD_LABELS[key] ?? key).toLowerCase();
      return LONG_FIELDS.includes(key) ? field : `${field}: ${showValue(key, from)} → ${showValue(key, to)}`;
    })
    .join(", ");

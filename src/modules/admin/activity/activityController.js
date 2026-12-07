import { Op } from "sequelize";
import { sendSuccess } from "../../../utils/commonUtil.js";
import { AUDIT_TAG_LABELS, AUDIT_TAGS } from "../../../utils/constants/auditConstants.js";
import { pageInfo, readPaging } from "../common/accessHelpers.js";
import { describeChanges } from "./activityHelpers.js";
import ActivityLog from "./activityModel.js";

// Dropdown: what was changed
const ENTITY_FILTERS = [
  { value: "", label: "Everything" },
  { value: "user", label: "Users" },
  { value: "role", label: "Roles & permissions" },
  { value: "product", label: "Products" },
  { value: "category", label: "Categories" },
  { value: "inventory", label: "Stock adjustments" },
  { value: "order", label: "Orders" },
];

// Dropdown: why it matters
const TAG_FILTERS = [
  { value: "", label: "All changes" },
  ...Object.values(AUDIT_TAGS).map((tag) => ({ value: tag, label: AUDIT_TAG_LABELS[tag] })),
];

const toItem = (row) => ({
  id: row.id,
  actorName: row.actorName,
  actorRole: row.actorRole,
  action: row.action,
  entityType: row.entityType,
  entityName: row.entityName,
  summary: row.summary,
  changes: row.changes,
  changeList: describeChanges(row.changes), // readable before → after rows, shown under the summary
  tags: (row.tags ?? []).map((tag) => ({ value: tag, label: AUDIT_TAG_LABELS[tag] ?? tag })),
  createdAt: row.createdAt,
});

// ── GET /admin/activity?page=&limit=&entityType=&tag=&search= ───────────────
export const listActivity = async (req, reply) => {
  const { entityType, tag, search } = req.query;
  const paging = readPaging(req.query);

  const where = {};
  if (entityType) where.entityType = entityType;
  if (tag) where.tags = { [Op.contains]: [tag] }; // SQL:  "tags" @> ARRAY['access']
  if (search) {
    const like = { [Op.iLike]: `%${search}%` };
    where[Op.or] = [{ summary: like }, { actorName: like }, { entityName: like }];
  }

  const { rows, count } = await ActivityLog.findAndCountAll({
    where,
    order: [["createdAt", "DESC"]],
    limit: paging.limit,
    offset: paging.offset,
  });

  return sendSuccess(reply, "Activity loaded", {
    items: rows.map(toItem),
    pagination: pageInfo(paging, count),
    filters: ENTITY_FILTERS,
    tagFilters: TAG_FILTERS,
  });
};

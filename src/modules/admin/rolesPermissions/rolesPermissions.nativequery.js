import { QueryTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Raw SQL for roles/permissions.
// - Postgres: mixed-case table/column names must be "double-quoted".
// - Always pass values through `replacements` (never string interpolation) to prevent SQL injection.

// All active permissions of an active role, ordered for menus
export const getPermissionsByRoleId = async (roleId) => {
  const query = `
    SELECT p."permId", p."name", p."module", p."action", p."permType", p."label",
           p."menuName", p."parentElement", p."routeKey", p."isRender", p."isRoot", p."displayPos"
    FROM "RolePermissions" rp
    JOIN "Permissions" p ON p."permId" = rp."permId"
    JOIN "Roles" r       ON r."roleId" = rp."roleId"
    WHERE rp."roleId" = :roleId
      AND r."isActive" = true
      AND p."isActive" = true
    ORDER BY p."displayPos" ASC NULLS LAST, p."name" ASC;
  `;
  return sequelize.query(query, { replacements: { roleId }, type: QueryTypes.SELECT });
};

// true if the (active) role has the (active) permission, e.g. hasPermission(2, "users.create")
export const hasPermission = async (roleId, permissionName) => {
  const query = `
    SELECT 1
    FROM "RolePermissions" rp
    JOIN "Permissions" p ON p."permId" = rp."permId"
    JOIN "Roles" r       ON r."roleId" = rp."roleId"
    WHERE rp."roleId" = :roleId
      AND p."name" = :permissionName
      AND r."isActive" = true
      AND p."isActive" = true
    LIMIT 1;
  `;
  const rows = await sequelize.query(query, { replacements: { roleId, permissionName }, type: QueryTypes.SELECT });
  return rows.length > 0;
};

// Roles with how many permissions each has (for an admin roles list)
export const getAllRolesWithPermissionCount = async () => {
  const query = `
    SELECT r."roleId", r."name", r."roleType", r."isVisiable", r."isActive",
           COUNT(rp."permId")::int AS "permissionCount"
    FROM "Roles" r
    LEFT JOIN "RolePermissions" rp ON rp."roleId" = r."roleId"
    GROUP BY r."roleId"
    ORDER BY r."roleId" ASC;
  `;
  return sequelize.query(query, { type: QueryTypes.SELECT });
};

// Permission names of an (active) role, e.g. ["users.view", "products.create"]
export const getPermissionNamesByRoleId = async (roleId) => {
  if (!roleId) return [];
  const rows = await getPermissionsByRoleId(roleId);
  return rows.map((p) => p.name);
};

// Number of users holding each role: { roleId: count }
export const getUserCountsByRole = async () => {
  const rows = await sequelize.query(
    `SELECT "roleId", COUNT(*)::int AS "count" FROM "Users" WHERE "roleId" IS NOT NULL GROUP BY "roleId";`,
    { type: QueryTypes.SELECT }
  );
  return Object.fromEntries(rows.map((r) => [r.roleId, r.count]));
};

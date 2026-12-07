import { QueryTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Raw SQL for users.
// - Postgres: mixed-case table/column names must be "double-quoted".
// - Always pass values through `replacements` (never string interpolation) to prevent SQL injection.
// - Never select "password" or "token" here; use User.scope("withSecrets") in the auth flow instead.

const USER_COLUMNS = `
  u."id", u."firstName", u."lastName", u."image", u."imgPublicKey", u."email", u."phone",
  u."loginType", u."userType", u."status", u."isActive", u."firstTimeLogin",
  u."roleId", r."name" AS "roleName", r."roleType", u."createdAt", u."updatedAt"
`;

// One user with their role name
export const getSingleUser = async (userId) => {
  const query = `
    SELECT ${USER_COLUMNS}
    FROM "Users" u
    LEFT JOIN "Roles" r ON r."roleId" = u."roleId"
    WHERE u."id" = :userId;
  `;
  const rows = await sequelize.query(query, { replacements: { userId }, type: QueryTypes.SELECT });
  return rows[0] ?? null;
};

// Paginated user list with optional search / filters
export const getAllUsers = async ({ limit = 20, offset = 0, searchTxt, isActive, userType, roleId } = {}) => {
  const where = [`u."status" <> 'deleted'`];
  const replacements = { limit, offset };

  if (searchTxt) {
    where.push(`CONCAT_WS(' ', u."firstName", u."lastName", u."email", u."phone") ILIKE :search`);
    replacements.search = `%${searchTxt}%`;
  }
  if (isActive !== undefined) {
    where.push(`u."isActive" = :isActive`);
    replacements.isActive = isActive === true || isActive === "true" || isActive === 1 || isActive === "1";
  }
  if (userType) {
    where.push(`u."userType" = :userType`);
    replacements.userType = userType;
  }
  if (roleId) {
    where.push(`u."roleId" = :roleId`);
    replacements.roleId = roleId;
  }

  const whereSql = `WHERE ${where.join(" AND ")}`;
  const [rows, [{ total }]] = await Promise.all([
    sequelize.query(
      `SELECT ${USER_COLUMNS}
       FROM "Users" u
       LEFT JOIN "Roles" r ON r."roleId" = u."roleId"
       ${whereSql}
       ORDER BY u."id" DESC
       LIMIT :limit OFFSET :offset;`,
      { replacements, type: QueryTypes.SELECT }
    ),
    sequelize.query(`SELECT COUNT(*)::int AS total FROM "Users" u ${whereSql};`, {
      replacements,
      type: QueryTypes.SELECT,
    }),
  ]);
  return { rows, total };
};

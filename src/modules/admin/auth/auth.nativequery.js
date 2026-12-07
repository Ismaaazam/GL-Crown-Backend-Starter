import { QueryTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// Raw SQL for auth. Values always go through `replacements` (no string building).

// Runs on EVERY authenticated request (from jwtsecuirty.js): one query that returns the
// session AND the user AND the role, but only if the session is still active and unexpired.
// No row → the session was logged out, revoked or has expired.
export const getActiveSessionWithUser = async (sessionId) => {
  const query = `
    SELECT s."sessionId", s."userId", s."deviceId", s."expiresAt",
           u."id", u."firstName", u."lastName", u."email", u."phone", u."image",
           u."userType", u."roleId", u."status", u."isActive", u."firstTimeLogin",
           r."name" AS "roleName", r."isActive" AS "roleIsActive"
    FROM "UserSessions" s
    JOIN "Users" u      ON u."id" = s."userId"
    LEFT JOIN "Roles" r ON r."roleId" = u."roleId"
    WHERE s."sessionId" = :sessionId
      AND s."isActive" = true
      AND s."expiresAt" > NOW()
    LIMIT 1;
  `;
  const rows = await sequelize.query(query, { replacements: { sessionId }, type: QueryTypes.SELECT });
  return rows[0] ?? null;
};

// Active sessions of a user (e.g. a "logged-in devices" screen)
export const getActiveSessionsByUserId = async (userId) => {
  const query = `
    SELECT "sessionId", "deviceId", "userAgent", "ipAddress", "sessionStart", "lastRefreshedAt", "expiresAt"
    FROM "UserSessions"
    WHERE "userId" = :userId AND "isActive" = true AND "expiresAt" > NOW()
    ORDER BY "sessionStart" DESC;
  `;
  return sequelize.query(query, { replacements: { userId }, type: QueryTypes.SELECT });
};

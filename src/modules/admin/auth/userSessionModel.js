import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// UserSessions: one row per login (per device).
//
// The access/refresh tokens both carry this row's `sessionId` (the "sid" claim), and the
// row stores the CURRENT access + refresh token issued for it.
// On every request jwtsecuirty.js checks that the session is still active, which is
// what makes logout and "log out everywhere" take effect immediately.
//
//   login           → new row with accessToken + refreshToken, isActive = true
//   refresh-token   → same row, both tokens replaced (rotation), expiresAt extended
//   logout          → the row matching (userId + sessionId + deviceId) gets
//                     isActive = false, sessionEnd = now, endReason = "logout"
//   password change → every row of the user deactivated
const UserSession = sequelize.define(
  "UserSession",
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    sessionId: {
      type: DataTypes.UUID, // random, unguessable id placed inside the tokens
      allowNull: false,
      unique: "unique_session_id",
      defaultValue: DataTypes.UUIDV4,
    },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Users", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE", // deleting a user removes their sessions
    },
    deviceId: {
      type: DataTypes.STRING(255), // from the "deviceid" request header (random if absent)
      allowNull: true,
    },
    accessToken: {
      type: DataTypes.TEXT, // the CURRENT access token of this session (set at login, replaced on refresh)
      allowNull: false,
    },
    refreshToken: {
      type: DataTypes.TEXT, // the CURRENT refresh token; an older one presented again = reuse → session revoked
      allowNull: false,
    },
    userAgent: {
      type: DataTypes.STRING(500),
      allowNull: true,
    },
    ipAddress: {
      type: DataTypes.STRING(64),
      allowNull: true,
    },
    sessionStart: {
      type: DataTypes.DATE,
      allowNull: false,
      defaultValue: DataTypes.NOW,
    },
    lastRefreshedAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    expiresAt: {
      type: DataTypes.DATE, // = refresh token expiry; after this the user must log in again
      allowNull: false,
    },
    sessionEnd: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    endReason: {
      type: DataTypes.STRING(30), // logout | logout_all | password_changed | token_reuse | relogin_same_device
      allowNull: true,
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
  },
  {
    tableName: "UserSessions",
    timestamps: true,
    indexes: [
      { fields: ["userId", "isActive"], name: "idx_sessions_user_active" },
      // Logout finds the session by this exact combination
      { fields: ["userId", "sessionId", "deviceId"], unique: true, name: "unique_session_user_device" },
    ],
  }
);

export default UserSession;

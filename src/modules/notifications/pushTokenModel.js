import { DataTypes } from "sequelize";
import sequelize from "../../config/DBContext.js";

// PushTokens: the Firebase (FCM) token of each browser / device that allowed notifications.
//
// Life of a token (see notificationService.js):
//   registered    on every app start → active, lastUsedAt = now (written at most once a day)
//   replaced      the browser got a new token → the device's older token becomes inactive
//   signed out    logout on that device → inactive
//   idle          lastUsedAt older than PUSH_TOKEN_IDLE_DAYS → inactive (daily job)
//   used again    an inactive token registers again → active again, lastUsedAt = now
//   rejected      Firebase says the token is dead → inactive
//   deleted       unused for 270 days (FCM has dropped it by then)
// Pushes go only to ACTIVE tokens whose device still has an ACTIVE session.
const PushToken = sequelize.define(
  "PushToken",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    ownerType: { type: DataTypes.ENUM("admin", "customer"), allowNull: false },
    ownerId: { type: DataTypes.INTEGER, allowNull: false },
    token: { type: DataTypes.STRING(1024), allowNull: false, unique: "unique_push_token" },
    deviceId: { type: DataTypes.STRING(255), allowNull: true }, // the session's deviceid
    platform: { type: DataTypes.STRING(20), allowNull: false, defaultValue: "web" },
    userAgent: { type: DataTypes.STRING(255), allowNull: true },
    isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    lastUsedAt: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    deactivatedAt: { type: DataTypes.DATE, allowNull: true },
    deactivatedReason: { type: DataTypes.STRING(30), allowNull: true }, // replaced | signed-out | idle | rejected
  },
  {
    tableName: "PushTokens",
    timestamps: true,
    indexes: [
      { fields: ["ownerType", "ownerId"], where: { isActive: true }, name: "idx_push_tokens_owner_active" },
      { fields: ["lastUsedAt"], name: "idx_push_tokens_last_used" },
    ],
  }
);

export default PushToken;

import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// CustomerSessions: one row per signed-in device of a customer (same design as UserSessions
// for admins). Both tokens carry sessionId; ending the row makes both useless at once.
const CustomerSession = sequelize.define(
  "CustomerSession",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    sessionId: { type: DataTypes.UUID, allowNull: false, unique: "unique_customer_session_id", defaultValue: DataTypes.UUIDV4 },
    customerId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Customers", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    deviceId: { type: DataTypes.STRING(255), allowNull: true }, // "deviceid" request header (random if absent)
    accessToken: { type: DataTypes.TEXT, allowNull: false }, // current access token of this session
    refreshToken: { type: DataTypes.TEXT, allowNull: false }, // current refresh token; an older one presented again = reuse → revoked
    userAgent: { type: DataTypes.STRING(500), allowNull: true },
    ipAddress: { type: DataTypes.STRING(64), allowNull: true },
    sessionStart: { type: DataTypes.DATE, allowNull: false, defaultValue: DataTypes.NOW },
    lastRefreshedAt: { type: DataTypes.DATE, allowNull: true },
    expiresAt: { type: DataTypes.DATE, allowNull: false }, // = refresh token expiry
    sessionEnd: { type: DataTypes.DATE, allowNull: true },
    endReason: { type: DataTypes.STRING(30), allowNull: true }, // SESSION_END_REASONS
    isActive: { type: DataTypes.BOOLEAN, defaultValue: true },
  },
  {
    tableName: "CustomerSessions",
    timestamps: true,
    indexes: [{ fields: ["customerId", "isActive"], name: "idx_customer_sessions_active" }],
  }
);

export default CustomerSession;

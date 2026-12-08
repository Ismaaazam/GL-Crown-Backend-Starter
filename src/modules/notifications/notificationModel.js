import { DataTypes } from "sequelize";
import sequelize from "../../config/DBContext.js";

// Notifications: one row per person per notification (the bell in the admin console and
// the portal). Rows are the source of truth; a push is only a nudge that one arrived.
const Notification = sequelize.define(
  "Notification",
  {
    id: { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true },
    recipientType: { type: DataTypes.ENUM("admin", "customer"), allowNull: false }, // admin = Users, customer = Customers
    recipientId: { type: DataTypes.INTEGER, allowNull: false },
    type: { type: DataTypes.STRING(50), allowNull: false }, // NOTIFICATION_TYPES, e.g. "order.placed"
    title: { type: DataTypes.STRING(150), allowNull: false },
    body: { type: DataTypes.STRING(500), allowNull: false },
    webRoute: { type: DataTypes.STRING(500), allowNull: false }, // page a click opens (console path or portal path)
    mobRoute: { type: DataTypes.STRING(500), allowNull: true }, // the same place in a mobile app, when there is one
    data: { type: DataTypes.JSONB, allowNull: true }, // ids of what it is about, e.g. { orderId, orderNumber }
    groupKey: { type: DataTypes.STRING(120), allowNull: true }, // same key + unread + recent → not repeated
    isRead: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    readAt: { type: DataTypes.DATE, allowNull: true },
  },
  {
    tableName: "Notifications",
    timestamps: true,
    indexes: [
      // The bell: someone's notifications, newest first
      { fields: ["recipientType", "recipientId", "createdAt"], name: "idx_notifications_recipient" },
      // The badge: someone's unread count
      { fields: ["recipientType", "recipientId"], where: { isRead: false }, name: "idx_notifications_unread" },
    ],
  }
);

export default Notification;

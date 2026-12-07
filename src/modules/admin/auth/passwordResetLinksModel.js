import { DataTypes } from "sequelize";
import sequelize from "../../../config/DBContext.js";

// PasswordResetLinks: "forgot password" links.
//
// Unlike the old repo (base64 of {linkId, userId, email}, which anyone could forge), the
// link carries a 256-bit RANDOM token. Only its SHA-256 hash is stored here, so even
// someone who can read this table can't build a working link.
//
// Lifecycle: created by forgot-password → checked by check-password-link (counts clicks)
//            → consumed by update-pwd (usedAt set, isActive = false).
// Requesting a new link deactivates the user's older unused links.
const PasswordResetLink = sequelize.define(
  "PasswordResetLink",
  {
    id: {
      type: DataTypes.INTEGER,
      autoIncrement: true,
      primaryKey: true,
    },
    userId: {
      type: DataTypes.INTEGER,
      allowNull: false,
      references: { model: "Users", key: "id" },
      onUpdate: "CASCADE",
      onDelete: "CASCADE",
    },
    email: {
      type: DataTypes.STRING(100),
      allowNull: false,
    },
    userType: {
      type: DataTypes.ENUM("admin", "app"),
      allowNull: false,
    },
    tokenHash: {
      type: DataTypes.STRING(64), // SHA-256 hex of the token in the link
      allowNull: false,
      unique: "unique_reset_token_hash",
    },
    noOfClicks: {
      type: DataTypes.INTEGER,
      defaultValue: 0,
    },
    validity: {
      type: DataTypes.DATE, // expiry time (RESET_LINK_EXPIRY_MINUTES, default 30)
      allowNull: false,
    },
    usedAt: {
      type: DataTypes.DATE,
      allowNull: true,
    },
    isActive: {
      type: DataTypes.BOOLEAN,
      defaultValue: true,
    },
  },
  {
    tableName: "PasswordResetLinks",
    timestamps: true,
  }
);

export default PasswordResetLink;

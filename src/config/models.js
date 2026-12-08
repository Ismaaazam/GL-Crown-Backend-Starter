// Model registry: import every model here so sequelize.sync() creates its table.
// Models live inside their feature folder (src/modules/<audience>/<feature>/<name>Model.js);
// associations are defined here, after all models are imported.
import User from "../modules/admin/user/userModel.js";
import Role from "../modules/admin/rolesPermissions/roleModel.js";
import Permission from "../modules/admin/rolesPermissions/permissionModel.js";
import RolePermission from "../modules/admin/rolesPermissions/rolePermissionModel.js";
import UserSession from "../modules/admin/auth/userSessionModel.js";
import PasswordResetLink from "../modules/admin/auth/passwordResetLinksModel.js";
import Category from "../modules/admin/categories/categoryModel.js";
import Product from "../modules/admin/products/productModel.js";
import ActivityLog from "../modules/admin/activity/activityModel.js";
import CartItem from "../modules/appRoutes/cart/cartItemModel.js";
import Order from "../modules/appRoutes/orders/orderModel.js";
import OrderItem from "../modules/appRoutes/orders/orderItemModel.js";
import Payment from "../modules/appRoutes/payments/paymentModel.js";
import InventoryBatch from "../modules/admin/inventory/inventoryBatchModel.js";
import InventoryBatchProduct from "../modules/admin/inventory/inventoryBatchProductModel.js";
import InventoryItem from "../modules/admin/inventory/inventoryItemModel.js";
import Customer from "../modules/appRoutes/customers/customerModel.js";
import CustomerSession from "../modules/appRoutes/appAuth/customerSessionModel.js";
import CustomerResetLink from "../modules/appRoutes/appAuth/customerResetLinkModel.js";
import Notification from "../modules/notifications/notificationModel.js";
import PushToken from "../modules/notifications/pushTokenModel.js";

// Role 1 --- * User
Role.hasMany(User, { foreignKey: "roleId", as: "users" });
User.belongsTo(Role, { foreignKey: "roleId", as: "role" });

// Role * --- * Permission  (through RolePermissions)
Role.belongsToMany(Permission, { through: RolePermission, foreignKey: "roleId", otherKey: "permId", as: "permissions" });
Permission.belongsToMany(Role, { through: RolePermission, foreignKey: "permId", otherKey: "roleId", as: "roles" });

// Direct access to the join rows when needed
RolePermission.belongsTo(Role, { foreignKey: "roleId", as: "role" });
RolePermission.belongsTo(Permission, { foreignKey: "permId", as: "permission" });

// Category 1 --- * Product
Category.hasMany(Product, { foreignKey: "categoryId", as: "products" });
Product.belongsTo(Category, { foreignKey: "categoryId", as: "category" });

// User 1 --- * UserSession / PasswordResetLink  (auth)
User.hasMany(UserSession, { foreignKey: "userId", as: "sessions" });
UserSession.belongsTo(User, { foreignKey: "userId", as: "user" });
User.hasMany(PasswordResetLink, { foreignKey: "userId", as: "passwordResetLinks" });
PasswordResetLink.belongsTo(User, { foreignKey: "userId", as: "user" });

// Customer 1 --- * CustomerSession / CustomerResetLink  (shop auth, separate from admin Users)
Customer.hasMany(CustomerSession, { foreignKey: "customerId", as: "sessions" });
CustomerSession.belongsTo(Customer, { foreignKey: "customerId", as: "customer" });
Customer.hasMany(CustomerResetLink, { foreignKey: "customerId", as: "passwordResetLinks" });
CustomerResetLink.belongsTo(Customer, { foreignKey: "customerId", as: "customer" });

// Customer 1 --- * CartItem * --- 1 Product  (shop cart)
Customer.hasMany(CartItem, { foreignKey: "customerId", as: "cartItems" });
CartItem.belongsTo(Customer, { foreignKey: "customerId", as: "customer" });
CartItem.belongsTo(Product, { foreignKey: "productId", as: "product" });

// Customer 1 --- * Order 1 --- * OrderItem  (checkout)
Customer.hasMany(Order, { foreignKey: "customerId", as: "orders" });
Order.belongsTo(Customer, { foreignKey: "customerId", as: "customer" });
Order.hasMany(OrderItem, { foreignKey: "orderId", as: "items" });
OrderItem.belongsTo(Order, { foreignKey: "orderId", as: "order" });

// Order 1 --- * Payment  (one row per payment attempt)
Order.hasMany(Payment, { foreignKey: "orderId", as: "payments" });
Payment.belongsTo(Order, { foreignKey: "orderId", as: "order" });

// Inventory: InventoryBatch 1 --- * InventoryBatchProduct (consolidated) / InventoryItem (one per serial unit)
InventoryBatch.hasMany(InventoryBatchProduct, { foreignKey: "batchId", as: "products" });
InventoryBatchProduct.belongsTo(InventoryBatch, { foreignKey: "batchId", as: "batch" });
InventoryBatchProduct.belongsTo(Product, { foreignKey: "productId", as: "product" });
InventoryBatch.hasMany(InventoryItem, { foreignKey: "batchId", as: "items" });
InventoryItem.belongsTo(InventoryBatch, { foreignKey: "batchId", as: "batch" });
Product.hasMany(InventoryItem, { foreignKey: "productId", as: "units" });
InventoryItem.belongsTo(Product, { foreignKey: "productId", as: "product" });
InventoryItem.belongsTo(Order, { foreignKey: "orderId", as: "order" });
OrderItem.hasMany(InventoryItem, { foreignKey: "orderItemId", as: "units" });

// Every table the app owns. dbInit.js enables RLS on these: add new tables here.
export const APP_TABLES = [
  "Roles",
  "Permissions",
  "RolePermissions",
  "Users",
  "UserSessions",
  "PasswordResetLinks",
  "Categories",
  "Products",
  "ActivityLogs",
  "Customers",
  "CustomerSessions",
  "CustomerPasswordResetLinks",
  "CartItems",
  "Orders",
  "OrderItems",
  "Payments",
  "InventoryBatches",
  "InventoryBatchProducts",
  "InventoryItems",
  "Notifications",
  "PushTokens",
];

export {
  User,
  Role,
  Permission,
  RolePermission,
  UserSession,
  PasswordResetLink,
  Category,
  Product,
  ActivityLog,
  Customer,
  CustomerSession,
  CustomerResetLink,
  Notification,
  PushToken,
  CartItem,
  Order,
  OrderItem,
  Payment,
  InventoryBatch,
  InventoryBatchProduct,
  InventoryItem,
};

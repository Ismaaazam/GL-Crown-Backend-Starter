// ─────────────────────────────────────────────────────────────────────────────
// Sample categories + products, to try the Products pages and roles & permissions.
//
//   npm run seed-demo
//
// - Runs the normal DB startup first (tables, new columns, RLS, roles/permissions).
// - Safe to run again: categories are matched by name and products by SKU, so nothing
//   is duplicated, and existing rows (including ones you edited) are never changed.
// - Some products are low / out of stock, draft or archived on purpose, so every
//   badge, filter and the Inventory page have something to show.
// ─────────────────────────────────────────────────────────────────────────────

import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
dotenv.config({ path: path.join(root, `.env.${process.env.NODE_ENV || "development"}`), quiet: true });

const CATEGORIES = [
  { name: "Electronics", description: "Phones, audio, chargers and smart devices" },
  { name: "Home & Kitchen", description: "Cookware, appliances and home essentials" },
  { name: "Fashion", description: "Clothing, bags and accessories" },
  { name: "Beauty & Care", description: "Skincare, fragrance and grooming" },
  { name: "Sports & Outdoors", description: "Fitness gear and outdoor equipment" },
  { name: "Office Supplies", description: "Stationery and desk accessories" },
];

// [category, name, sku, price, stock, status, description]
const PRODUCTS = [
  ["Electronics", "Wireless Earbuds Pro", "ELC-1001", 79.99, 42, "active", "Noise-cancelling earbuds with a 24-hour charging case"],
  ["Electronics", "65W USB-C Fast Charger", "ELC-1002", 29.5, 120, "active", "Compact GaN charger for laptops and phones"],
  ["Electronics", "Smart Watch S2", "ELC-1003", 149.0, 4, "active", "Heart rate, GPS and 7-day battery"],
  ["Electronics", "Bluetooth Speaker Mini", "ELC-1004", 39.99, 0, "active", "Water-resistant pocket speaker"],
  ["Electronics", "4K Streaming Stick", "ELC-1005", 49.0, 18, "active", "Streams in 4K HDR with voice remote"],
  ["Electronics", "Wireless Mouse", "ELC-1006", 19.99, 75, "draft", "Silent clicks, 18-month battery"],
  ["Home & Kitchen", "Non-stick Frying Pan 28cm", "HOM-2001", 34.9, 25, "active", "Induction-ready with a stay-cool handle"],
  ["Home & Kitchen", "Electric Kettle 1.7L", "HOM-2002", 27.5, 3, "active", "Auto shut-off and boil-dry protection"],
  ["Home & Kitchen", "Ceramic Dinner Set (16 pcs)", "HOM-2003", 89.0, 9, "active", "Dishwasher and microwave safe"],
  ["Home & Kitchen", "Air Fryer 4L", "HOM-2004", 99.99, 0, "active", "Rapid air circulation, 8 presets"],
  ["Home & Kitchen", "Bamboo Cutting Board Set", "HOM-2005", 22.0, 60, "active", "Three sizes with juice grooves"],
  ["Fashion", "Classic Leather Wallet", "FSH-3001", 45.0, 33, "active", "Full-grain leather, RFID blocking"],
  ["Fashion", "Cotton Crew T-Shirt", "FSH-3002", 14.99, 210, "active", "100% organic cotton, unisex fit"],
  ["Fashion", "Canvas Backpack", "FSH-3003", 59.0, 5, "active", "Fits a 15-inch laptop"],
  ["Fashion", "Aviator Sunglasses", "FSH-3004", 69.0, 14, "active", "Polarised lenses with UV400"],
  ["Fashion", "Winter Wool Scarf", "FSH-3005", 32.0, 0, "archived", "Last season's collection"],
  ["Beauty & Care", "Vitamin C Serum 30ml", "BTY-4001", 24.5, 48, "active", "Brightening daily serum"],
  ["Beauty & Care", "Hydrating Face Cream", "BTY-4002", 29.0, 2, "active", "For dry and sensitive skin"],
  ["Beauty & Care", "Beard Grooming Kit", "BTY-4003", 39.99, 21, "active", "Oil, balm, comb and scissors"],
  ["Beauty & Care", "Eau de Parfum 50ml", "BTY-4004", 85.0, 11, "draft", "Notes of amber and sandalwood"],
  ["Sports & Outdoors", "Yoga Mat 6mm", "SPT-5001", 29.99, 37, "active", "Non-slip, with carry strap"],
  ["Sports & Outdoors", "Adjustable Dumbbells (pair)", "SPT-5002", 179.0, 1, "active", "2–24 kg each, quick-change dial"],
  ["Sports & Outdoors", "Insulated Water Bottle 1L", "SPT-5003", 24.0, 90, "active", "Keeps drinks cold for 24 hours"],
  ["Sports & Outdoors", "2-Person Camping Tent", "SPT-5004", 129.0, 7, "active", "Waterproof, sets up in 5 minutes"],
  ["Sports & Outdoors", "Running Shoes Air", "SPT-5005", 94.0, 0, "active", "Lightweight cushioned trainers"],
  ["Office Supplies", "A5 Hardcover Notebook", "OFF-6001", 9.99, 150, "active", "Dotted pages, lay-flat binding"],
  ["Office Supplies", "Gel Pens (12 pack)", "OFF-6002", 11.5, 4, "active", "Smooth 0.5mm assorted colours"],
  ["Office Supplies", "Ergonomic Desk Lamp", "OFF-6003", 54.0, 16, "active", "Dimmable LED with USB port"],
  ["Office Supplies", "Monitor Stand Riser", "OFF-6004", 38.0, 0, "draft", "Bamboo with storage drawer"],
  [null, "Gift Card $50", "GFT-0050", 50.0, 500, "active", "Digital gift card, no category"],
];

const main = async () => {
  process.env.NODE_ENV = "production"; // quiet SQL logging during startup
  const { startDatabase } = await import("../dbInit.js");
  const sequelize = await startDatabase();
  const { Category, Product } = await import("../src/config/models.js");

  try {
    const result = await sequelize.transaction(async (transaction) => {
      const ids = {};
      let newCategories = 0;
      for (const c of CATEGORIES) {
        const [row, created] = await Category.findOrCreate({ where: { name: c.name }, defaults: { ...c, isActive: true }, transaction });
        ids[c.name] = row.id;
        if (created) newCategories += 1;
      }
      let newProducts = 0;
      for (const [category, name, sku, price, stock, status, description] of PRODUCTS) {
        const [, created] = await Product.findOrCreate({
          where: { sku },
          defaults: { name, sku, price, stock, status, description, categoryId: category ? ids[category] : null },
          transaction,
        });
        if (created) newProducts += 1;
      }
      return { newCategories, newProducts };
    });
    console.log(
      `\n✅ Sample data ready: ${result.newCategories} new categor${result.newCategories === 1 ? "y" : "ies"}, ${result.newProducts} new products` +
        ` (${CATEGORIES.length - result.newCategories} categories and ${PRODUCTS.length - result.newProducts} products already existed).`
    );
  } finally {
    await sequelize.close();
  }
};

main().catch((err) => {
  console.error(`\n❌ ${err.message}`);
  process.exit(1);
});

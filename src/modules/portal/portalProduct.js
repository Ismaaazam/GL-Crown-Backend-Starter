// What the shop (portal) shows for one product. Shared by the product pages and the cart.
import { formatPrice } from "../../utils/commonUtil.js";
import { productImageExists, productImageUrl } from "../../utils/productImages.js";
import { LOW_STOCK_THRESHOLD } from "../admin/products/productController.js";

// Most units of one product a single cart can hold, even when more are in stock
export const MAX_PER_PRODUCT = 99;

// Shopper wording (the admin console has its own, more detailed labels)
export const stockLabel = (stock) => {
  if (stock <= 0) return "Out of stock";
  if (stock <= LOW_STOCK_THRESHOLD) return `Only ${stock} left`;
  return "In stock";
};

// How many units a shopper may have in the cart right now (0 = can't buy).
// Products.stock = AVAILABLE serial units: units locked for someone's payment, sold or
// deleted are not in it (see admin/inventory/inventoryService.js).
export const maxQuantityFor = (p) => (p && p.status === "active" ? Math.max(0, Math.min(p.stock, MAX_PER_PRODUCT)) : 0);

// image is null when the product has none OR its file is no longer in public/products/
// (deleted or renamed after it was chosen): the portal then shows its default picture.
export const toPortalProduct = async (p) => {
  const category = p.category?.name ?? null;
  const image = (await productImageExists(p.image)) ? p.image : null;
  const available = p.stock;
  return {
    id: p.id,
    name: p.name,
    sku: p.sku,
    description: p.description ?? "",
    category,
    priceLabel: formatPrice(p.price),
    inStock: available > 0,
    stockLabel: stockLabel(available),
    maxQuantity: maxQuantityFor(p), // the most the shopper can put in the cart (stock, up to MAX_PER_PRODUCT)
    image, // file name in public/products/, or null
    imageUrl: productImageUrl(image), // where the backend serves it, or null
    // Alt text for <img>: what the admin wrote, otherwise the product name (+ category)
    imageAlt: p.imageAlt?.trim() || (category ? `${p.name}, ${category}` : p.name),
  };
};

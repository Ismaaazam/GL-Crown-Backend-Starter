// ─────────────────────────────────────────────────────────────────────────────
// Product images
// ─────────────────────────────────────────────────────────────────────────────
// The picture files live in THIS project:  public/products/
// The database stores ONLY the file name in Products.image, e.g. "gold-ring.jpg",
// and the alt text in Products.imageAlt.
//
//   Products.image = "gold-ring.jpg"
//     served by this backend at   {BASEPATH}/static/products/gold-ring.jpg   (static module, public route)
//     every API answer carries    imageUrl = "{API_PUBLIC_URL}{BASEPATH}/static/products/gold-ring.jpg"
//
// No other project's folder is read. To add an image, copy it into public/products/.
//
// .env:  PRODUCT_IMAGE_DIR  folder of the image files (default public/products, relative to this project)
//        API_PUBLIC_URL     where this backend is reached from a browser, put before image URLs
//                           (e.g. http://localhost:3050). Empty = on Vercel, the deployment's own
//                           address; anywhere else, a same-site path such as /api/v1/static/...
// ─────────────────────────────────────────────────────────────────────────────
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export const productImageDir = () => path.resolve(PROJECT_ROOT, process.env.PRODUCT_IMAGE_DIR || "public/products");

// Extension → Content-Type. Only these files can be chosen or served.
export const IMAGE_CONTENT_TYPES = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
};

// Only plain file names with an image extension: no folders, no "..", no hidden files
export const isImageName = (name) =>
  typeof name === "string" &&
  /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,200}$/.test(name) &&
  Object.hasOwn(IMAGE_CONTENT_TYPES, path.extname(name).toLowerCase());

// Full path of an image file, or null when the name isn't allowed
export const productImagePath = (name) => (isImageName(name) ? path.join(productImageDir(), name) : null);

// Is this name a real file in public/products/?
export const productImageExists = async (name) => {
  const file = productImagePath(name);
  if (!file) return false;
  const stat = await fs.promises.stat(file).catch(() => null);
  return Boolean(stat?.isFile());
};

// Every image file in the folder, A → Z
export const listProductImages = async () => {
  const names = await fs.promises.readdir(productImageDir()).catch(() => []);
  return names.filter(isImageName).sort((a, b) => a.localeCompare(b));
};

// This backend's own address when the host provides it (Vercel sets these by itself):
// the production domain on production deployments, the deployment's own URL on previews
const hostOrigin = () => {
  const host = process.env.VERCEL_ENV === "production" ? process.env.VERCEL_PROJECT_PRODUCTION_URL : process.env.VERCEL_URL;
  return host ? `https://${host}` : "";
};

// Address a browser loads the picture from (admin console and portal alike)
export const productImageUrl = (name) => {
  if (!isImageName(name)) return null;
  const origin = (process.env.API_PUBLIC_URL || hostOrigin()).replace(/\/$/, "");
  const basePath = (process.env.BASEPATH || "/api/v1").replace(/\/$/, "");
  return `${origin}${basePath}/static/products/${encodeURIComponent(name)}`;
};

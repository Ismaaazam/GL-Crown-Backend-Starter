// ─────────────────────────────────────────────────────────────────────────────
// Product images
// ─────────────────────────────────────────────────────────────────────────────
// The picture files live in the PORTAL project (Next.js, its own folder next to this one):  ../gl-crown-portal/public/products/
// The database stores ONLY the file name in Products.image, e.g. "gold-ring.jpg",
// and the alt text in Products.imageAlt.
//
//   Products.image = "gold-ring.jpg"
//     portal (Next.js):   <Image src={`/products/${product.image}`} alt={product.imageAlt} />
//       → Next.js serves  gl-crown-portal/public/products/gold-ring.jpg
//     admin console:      imageUrl = "/products/gold-ring.jpg"  (its dev server forwards it to the portal)
//
// The backend only READS that folder: to list the files for the admin dropdown and to
// refuse a name that isn't a file there. To add an image, copy it into that folder.
//
// .env:  PORTAL_PUBLIC_DIR  folder of the portal's public files (default ../gl-crown-portal/public, the portal folder next to this project)
//        PORTAL_URL         where the portal runs, put before image URLs (default "": same site, see GL-crown/vite.config.js)
// ─────────────────────────────────────────────────────────────────────────────
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
export const PRODUCT_IMAGE_PATH = "/products"; // URL path of public/products/ in the portal

const imageDir = () => path.join(path.resolve(PROJECT_ROOT, process.env.PORTAL_PUBLIC_DIR || "../gl-crown-portal/public"), "products");

const CONTENT_TYPES = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".svg", ".avif"];

// Only plain file names with an image extension: no folders, no "..", no hidden files
export const isImageName = (name) =>
  typeof name === "string" && /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,200}$/.test(name) && CONTENT_TYPES.includes(path.extname(name).toLowerCase());

// Is this name a real file in the portal's public/products/ folder?
export const productImageExists = async (name) => {
  if (!isImageName(name)) return false;
  const stat = await fs.promises.stat(path.join(imageDir(), name)).catch(() => null);
  return Boolean(stat?.isFile());
};

// Every image file in the folder, A → Z
export const listProductImages = async () => {
  const names = await fs.promises.readdir(imageDir()).catch(() => []);
  return names.filter(isImageName).sort((a, b) => a.localeCompare(b));
};

// Address the ADMIN CONSOLE loads (the portal builds its own: `/products/${image}`)
export const productImageUrl = (name) =>
  isImageName(name) ? `${(process.env.PORTAL_URL || "").replace(/\/$/, "")}${PRODUCT_IMAGE_PATH}/${encodeURIComponent(name)}` : null;

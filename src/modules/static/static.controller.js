import { nowIso } from "../../utils/time.js";
import fs from "fs";
import path from "path";
import { getWebPushConfig } from "../../config/firebase.js";
import { sendFailure, sendSuccess } from "../../utils/commonUtil.js";
import { IMAGE_CONTENT_TYPES, productImagePath } from "../../utils/productImages.js";

export const ping = async (req, reply) => sendSuccess(reply, "pong", { time: nowIso() });

// ── GET /static/push-config ─────────────────────────────────────────────────
// What a browser needs to turn on push: the Firebase web app config and the VAPID key
// (public by design). { enabled: false } when push isn't set up in this backend's .env.
export const pushConfig = async (req, reply) => sendSuccess(reply, "Push config", getWebPushConfig());

// ── GET /static/products/:file ──────────────────────────────────────────────
// A product picture from public/products/. Public: <img> tags can't send a token,
// and these are the same pictures the shop shows to everyone.
export const productImage = async (req, reply) => {
  const file = productImagePath(req.params.file); // null for anything but a plain image file name
  const stat = file ? await fs.promises.stat(file).catch(() => null) : null;
  if (!stat?.isFile()) return sendFailure(reply, 404, "Image not found");

  const type = IMAGE_CONTENT_TYPES[path.extname(file).toLowerCase()];
  reply
    .header("Content-Type", type)
    .header("Content-Length", stat.size)
    .header("Cache-Control", "public, max-age=86400")
    .header("X-Content-Type-Options", "nosniff");
  // An SVG can carry scripts: opened directly, it may only draw itself
  if (type === "image/svg+xml") reply.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  return reply.send(fs.createReadStream(file));
};

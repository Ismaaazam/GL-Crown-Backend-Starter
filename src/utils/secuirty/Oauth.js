// ─────────────────────────────────────────────────────────────────────────────
// Oauth.js: TOKEN ENGINE (how tokens are created, protected and checked)
// ─────────────────────────────────────────────────────────────────────────────
//
// We issue TWO tokens at login:
//
//   1. ACCESS TOKEN  (short-lived, default 15m)
//      Sent on every API call:  Authorization: Bearer <accessToken>
//      Proves "this request comes from logged-in session X".
//
//   2. REFRESH TOKEN (long-lived, default 7d)
//      Sent ONLY to  POST .../auth/refresh-token  when the access token expires.
//      Gets a brand-new pair of tokens without asking for the password again.
//
// HOW ONE TOKEN IS BUILT (both types follow the same 3 steps):
//
//   step 1: payload       { sub: 12, sid: "uuid", roleId: 4, userType: "admin", tokenType: "access" }
//                │
//   step 2: SIGN (JWT, HS256) with a secret only the server knows
//                │        → "eyJhbGciOi...header.payload.signature"
//                │        The signature makes the token TAMPER-PROOF: change one character
//                │        of the payload and the signature check fails.
//                │        Access and refresh tokens use DIFFERENT secrets, so one can never
//                │        be used as the other.
//                │
//   step 3: ENCRYPT the JWT with AES-256-GCM (same idea as the old repo's encryptStr,
//                │        but with a random IV per token and an authentication tag)
//                │        → "<iv>.<tag>.<ciphertext>"  (base64url parts)
//                │        A normal JWT is only base64, so anyone can READ its payload.
//                │        Encrypting makes the token OPAQUE: the client can't read
//                │        user id / role / session id out of it.
//                ▼
//          token string given to the client
//
// CHECKING A TOKEN reverses it:  decrypt (fails if altered) → verify signature + expiry → read payload.
//
// WHY TOKENS ALONE ARE NOT ENOUGH: a JWT stays valid until it expires, even after logout.
// So every token carries "sid" (session id) and the server ALSO checks the UserSessions
// table on each request (see jwtsecuirty.js). Logout = mark the session inactive, which
// kills its tokens immediately.
//
// TOKEN STORAGE: each UserSessions row stores its current accessToken + refreshToken.
// Refresh compares the presented refresh token with the stored one (rotation + reuse
// detection). Password-reset tokens are still stored only as a SHA-256 hash (hashToken).
// ─────────────────────────────────────────────────────────────────────────────

import crypto from "crypto";
import jwt from "jsonwebtoken";

export const TOKEN_TYPES = { ACCESS: "access", REFRESH: "refresh" };

const ISSUER = "gl-crown-backend";
const JWT_ALGORITHM = "HS256"; // HMAC-SHA256: symmetric signing, pinned so a token can't pick its own algorithm
const CIPHER = "aes-256-gcm";  // authenticated encryption: decrypting a modified token throws
const IV_LENGTH = 12;          // 96-bit random IV, the recommended size for GCM

// ── Config ──────────────────────────────────────────────────────────────────

const getEncryptionKey = () => Buffer.from(process.env.TOKEN_ENCRYPTION_KEY || "", "hex");

export const ACCESS_TOKEN_EXPIRY = () => process.env.ACCESS_TOKEN_EXPIRY || "15m";
export const REFRESH_TOKEN_EXPIRY = () => process.env.REFRESH_TOKEN_EXPIRY || "7d";

// Called once at startup (server.js) so a missing/weak secret stops the app immediately
// instead of failing on the first login.
export const assertAuthConfig = () => {
  const problems = [];
  for (const name of ["JWT_ACCESS_SECRET_KEY", "JWT_REFRESH_SECRET_KEY"]) {
    const value = process.env[name] || "";
    if (value.length < 32 || value === "change-me") problems.push(`${name} must be a random string of at least 32 characters`);
  }
  if (process.env.JWT_ACCESS_SECRET_KEY && process.env.JWT_ACCESS_SECRET_KEY === process.env.JWT_REFRESH_SECRET_KEY) {
    problems.push("JWT_ACCESS_SECRET_KEY and JWT_REFRESH_SECRET_KEY must be different");
  }
  if (getEncryptionKey().length !== 32) problems.push("TOKEN_ENCRYPTION_KEY must be 64 hex characters (32 bytes)");
  if (problems.length) throw new Error(`Auth configuration invalid:\n - ${problems.join("\n - ")}`);
};

// Converts "15m" / "7d" / "3600" (seconds) into a Date, used to store session expiry in the DB
export const expiryToDate = (expiry) => {
  const match = /^(\d+)\s*([smhd]?)$/.exec(String(expiry).trim());
  if (!match) throw new Error(`Invalid expiry "${expiry}". Use e.g. 900, 15m, 12h, 7d`);
  const unitMs = { "": 1000, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }[match[2]];
  return new Date(Date.now() + Number(match[1]) * unitMs);
};

// ── Step 3: encryption layer ────────────────────────────────────────────────

// JWT string → "<iv>.<authTag>.<ciphertext>"
export const encryptToken = (plainText) => {
  const iv = crypto.randomBytes(IV_LENGTH); // new random IV every time → same JWT never encrypts the same way twice
  const cipher = crypto.createCipheriv(CIPHER, getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag(); // GCM "seal": proves the ciphertext wasn't modified
  return [iv, authTag, encrypted].map((b) => b.toString("base64url")).join(".");
};

// "<iv>.<authTag>.<ciphertext>" → JWT string, or null if the token is malformed / was tampered with
export const decryptToken = (token) => {
  try {
    const [iv, authTag, encrypted] = String(token).split(".").map((part) => Buffer.from(part, "base64url"));
    if (!iv?.length || !authTag?.length || !encrypted?.length) return null;
    const decipher = crypto.createDecipheriv(CIPHER, getEncryptionKey(), iv);
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString("utf8");
  } catch {
    return null; // wrong key, altered bytes or garbage: all treated as "invalid token"
  }
};

// ── Steps 1+2+3: create tokens ──────────────────────────────────────────────

// Access token payload is deliberately small: who (sub), which session (sid), and what
// kind of user. Permissions are NOT inside: they're read from the DB, so a role change
// applies immediately instead of after the token expires.
export const generateAccessToken = ({ userId, sessionId, roleId, userType }) => {
  const jwtString = jwt.sign(
    { sub: String(userId), sid: sessionId, roleId, userType, tokenType: TOKEN_TYPES.ACCESS },
    process.env.JWT_ACCESS_SECRET_KEY,
    { algorithm: JWT_ALGORITHM, expiresIn: ACCESS_TOKEN_EXPIRY(), issuer: ISSUER }
  );
  return encryptToken(jwtString);
};

// Refresh token payload: who + which session + a unique id (jti). jti makes every refresh
// token different, so after rotation the previous one can be recognised as "already used".
export const generateRefreshToken = ({ userId, sessionId }) => {
  const jwtString = jwt.sign(
    { sub: String(userId), sid: sessionId, tokenType: TOKEN_TYPES.REFRESH },
    process.env.JWT_REFRESH_SECRET_KEY,
    { algorithm: JWT_ALGORITHM, expiresIn: REFRESH_TOKEN_EXPIRY(), issuer: ISSUER, jwtid: crypto.randomUUID() }
  );
  return encryptToken(jwtString);
};

// ── Verify tokens ───────────────────────────────────────────────────────────
// Result shape: { valid: true, payload } or { valid: false, reason: "EXPIRED" | "INVALID" }

// ignoreExpiration: only for routes listed in EXPIRED_TOKEN_ROUTES (accessRules.js), e.g.
// logout. Decryption, signature, issuer and token type are still fully checked.
const verify = (token, secret, expectedType, { ignoreExpiration = false } = {}) => {
  const jwtString = decryptToken(token);
  if (!jwtString) return { valid: false, reason: "INVALID" };
  try {
    const payload = jwt.verify(jwtString, secret, { algorithms: [JWT_ALGORITHM], issuer: ISSUER, ignoreExpiration });
    // Stops a refresh token being used as an access token and vice versa
    if (payload.tokenType !== expectedType) return { valid: false, reason: "INVALID" };
    return { valid: true, payload: { ...payload, userId: Number(payload.sub) } };
  } catch (err) {
    return { valid: false, reason: err instanceof jwt.TokenExpiredError ? "EXPIRED" : "INVALID" };
  }
};

export const verifyAccessToken = (token, options) => verify(token, process.env.JWT_ACCESS_SECRET_KEY, TOKEN_TYPES.ACCESS, options);
export const verifyRefreshToken = (token) => verify(token, process.env.JWT_REFRESH_SECRET_KEY, TOKEN_TYPES.REFRESH);

// ── Hashing for storage ─────────────────────────────────────────────────────

// SHA-256 hex digest. Used for refresh tokens and password-reset tokens before saving
// them, so the DB only holds fingerprints, never usable tokens.
export const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");

// Constant-time comparison of two hex hashes (avoids leaking how many characters matched)
export const safeEqualHash = (a, b) => {
  if (!a || !b || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
};

// Random URL-safe secret, e.g. for password-reset links
export const generateSecureToken = (bytes = 32) => crypto.randomBytes(bytes).toString("base64url");

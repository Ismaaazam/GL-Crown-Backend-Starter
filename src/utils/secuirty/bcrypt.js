// ─────────────────────────────────────────────────────────────────────────────
// bcrypt.js: PASSWORD HASHING (same library and API as the old repo)
// ─────────────────────────────────────────────────────────────────────────────
// Passwords are never stored. We store a bcrypt HASH:
//   "MyPass@123"  →  "$2b$10$N9qo8uLOickgx2ZMRZoMye..."  (60 chars)
//                      │   │  └ salt (random, 22 chars) + hash
//                      │   └ cost 10 = 2^10 rounds → ~70ms per hash, slow on purpose
//                      └ algorithm version
// - The random salt means two users with the same password get different hashes.
// - The deliberate slowness makes guessing millions of passwords impractical.
// - bcrypt only reads the first 72 bytes of a password; the route schemas cap length at 72.
// ─────────────────────────────────────────────────────────────────────────────

import bcrypt from "bcryptjs";

const SALT_ROUNDS = 10;

export const hashPassword = async (password) => bcrypt.hash(password, SALT_ROUNDS);

export const verifyPassword = async (password, hash) => {
  if (!password || !hash) return false;
  return bcrypt.compare(password, hash);
};

// A real hash of a random value. When a login email doesn't exist we still run one
// bcrypt.compare against this, so "unknown email" takes as long as "wrong password".
// Otherwise response timing would reveal which emails are registered.
const DUMMY_HASH = bcrypt.hashSync(`dummy-${Math.random()}`, SALT_ROUNDS);
export const fakePasswordCheck = async (password) => {
  await bcrypt.compare(String(password || ""), DUMMY_HASH);
  return false;
};

// ── Password policy: the ONLY copy of the rules (frontend has none) ─────────
// Applied on signup, change and reset. The frontend shows these labels as sent:
//   GET /check-password-link → passwordRules: [{ id, label }]
//   rejected password        → passwordRules: [{ id, label, met }]
const PASSWORD_RULES = [
  { id: "length", label: "At least 8 characters", text: "at least 8 characters", test: (p) => p.length >= 8 },
  { id: "lower", label: "A lowercase letter", text: "a lowercase letter", test: (p) => /[a-z]/.test(p) },
  { id: "upper", label: "An uppercase letter", text: "an uppercase letter", test: (p) => /[A-Z]/.test(p) },
  { id: "number", label: "A number", text: "a number", test: (p) => /\d/.test(p) },
  { id: "special", label: "A special character", text: "a special character", test: (p) => /[^A-Za-z0-9]/.test(p) },
];

export const getPasswordRules = () => PASSWORD_RULES.map(({ id, label }) => ({ id, label }));

export const checkPasswordStrength = (password) => {
  const value = typeof password === "string" ? password : "";
  const rules = PASSWORD_RULES.map(({ id, label, test }) => ({ id, label, met: test(value) }));
  const missing = PASSWORD_RULES.filter((rule) => !rule.test(value)).map((rule) => rule.text);
  return missing.length
    ? { ok: false, message: `Password must contain ${missing.join(", ")}`, rules }
    : { ok: true, rules };
};

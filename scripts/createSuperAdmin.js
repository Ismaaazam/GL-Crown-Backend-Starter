// ─────────────────────────────────────────────────────────────────────────────
// Create the first Super Admin (or any admin with a given role).
//
//   npm run create-admin -- --email you@company.com --password "Str0ng@Pass" --firstName Ali [--lastName Khan] [--role "Super Admin"]
//
// - Runs the normal DB startup first (tables, RLS, seed), so it works on an empty database.
// - Refuses if the email already exists; never overwrites anyone.
// - The password is bcrypt-hashed like every other password; it isn't printed or stored anywhere else.
// ─────────────────────────────────────────────────────────────────────────────

import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const envFile = `.env.${process.env.NODE_ENV || "development"}`;
dotenv.config({ path: path.join(root, envFile), quiet: true });
process.env.NODE_ENV ||= "development";

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, arg, i, all) => {
    if (arg.startsWith("--")) pairs.push([arg.slice(2), all[i + 1]]);
    return pairs;
  }, [])
);

const usage = 'Usage: npm run create-admin -- --email you@company.com --password "Str0ng@Pass" --firstName Ali [--lastName Khan] [--role "Super Admin"]';

const main = async () => {
  const { email, password, firstName, lastName, role: roleName = "Super Admin" } = args;
  if (!email || !password || !firstName) throw new Error(`Missing arguments.\n${usage}`);

  const { checkPasswordStrength, hashPassword } = await import("../src/utils/secuirty/bcrypt.js");
  const strength = checkPasswordStrength(password);
  if (!strength.ok) throw new Error(strength.message);

  process.env.NODE_ENV = "production"; // quiet SQL logging for the DB startup below
  const { startDatabase } = await import("../dbInit.js");
  const sequelize = await startDatabase();
  const { User, Role } = await import("../src/config/models.js");

  try {
    const role = await Role.findOne({ where: { name: roleName } });
    if (!role) throw new Error(`Role "${roleName}" not found`);
    if (role.roleType !== "admin") throw new Error(`Role "${roleName}" is not an admin role`);
    if (await User.findOne({ where: { email: email.trim().toLowerCase() } })) {
      throw new Error(`A user with email ${email} already exists`);
    }

    const user = await User.create({
      firstName,
      lastName,
      email,
      password: await hashPassword(password),
      passwordChangeTime: new Date(),
      loginType: "api",
      userType: "admin",
      roleId: role.roleId,
      status: "active",
      firstTimeLogin: false,
    });
    console.log(`\n✅ Created admin #${user.id} ${user.email} with role "${role.name}". Log in at POST /api/v1/admin/auth/admin-login`);
  } finally {
    await sequelize.close();
  }
};

main().catch((err) => {
  console.error(`\n❌ ${err.message}`);
  process.exit(1);
});

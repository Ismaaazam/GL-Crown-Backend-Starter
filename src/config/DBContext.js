import { Sequelize } from "sequelize";
// Imported here, not left to Sequelize: Sequelize loads its driver by a name only known at run
// time, so Vercel's bundler can't see it and leaves `pg` out ("Please install pg package manually")
import pg from "pg";

// Supabase (Postgres) is the only supported database.
// Env is loaded in server.js before this module is imported.
if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set. Add your Supabase session pooler URI to the .env file.");
}

const sequelize = new Sequelize(process.env.DATABASE_URL, {
  dialect: "postgres",
  dialectModule: pg,
  logging: process.env.NODE_ENV === "production" ? false : console.log,
  dialectOptions: {
    ssl: { require: true, rejectUnauthorized: false }, // Supabase requires SSL
  },
  // DB_POOL_MAX: connections per running copy. Keep it small (2) on Vercel, where many
  // copies can run at once, and use Supabase's transaction pooler (port 6543) there.
  pool: { max: Number(process.env.DB_POOL_MAX) || 5, min: 0, idle: 10000, acquire: 30000 },
  define: {
    freezeTableName: true, // use tableName exactly as written, no pluralising
  },
});

export default sequelize;

import { Sequelize } from "sequelize";

// Supabase (Postgres) is the only supported database.
// Env is loaded in server.js before this module is imported.
if (!process.env.DATABASE_URL) {
  throw new Error("DATABASE_URL is not set. Add your Supabase session pooler URI to the .env file.");
}

const sequelize = new Sequelize(process.env.DATABASE_URL, {
  dialect: "postgres",
  logging: process.env.NODE_ENV === "production" ? false : console.log,
  dialectOptions: {
    ssl: { require: true, rejectUnauthorized: false }, // Supabase requires SSL
  },
  pool: { max: 5, min: 0, idle: 10000, acquire: 30000 },
  define: {
    freezeTableName: true, // use tableName exactly as written, no pluralising
  },
});

export default sequelize;

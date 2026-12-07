# GL-Crown Backend Starter

A Fastify + Sequelize starter on **Supabase (Postgres)** with RBAC (Users, Roles, Permissions, RolePermissions)
and a complete authentication module (encrypted access/refresh tokens, sessions, password reset, permission guard).

Docs:
- [docs/RBAC_AND_DATABASE.md](docs/RBAC_AND_DATABASE.md): structure, database, RBAC tables, seed
- [docs/AUTH_MODULE.md](docs/AUTH_MODULE.md): authentication: tokenisation, sessions, endpoints, flows, front-end guide

## Setup
1. `npm install`
2. Copy `.env.example` to `.env.development` (or `.env.<NODE_ENV>`) and set:
   - `DATABASE_URL`: Supabase Dashboard > Connect > Session pooler (URL-encode special characters in the password)
   - `JWT_ACCESS_SECRET_KEY`, `JWT_REFRESH_SECRET_KEY`, `TOKEN_ENCRYPTION_KEY`: random secrets (commands in `.env.example`)
3. `npm run start-dev`
4. Create the first admin:
   `npm run create-admin -- --email you@company.com --password "Str0ng@Pass" --firstName Ali`

## Structure
Same layout as GL-Crown-Backend: modules grouped by **audience**, one folder per **feature**.
Full conventions: [docs/RBAC_AND_DATABASE.md §0](docs/RBAC_AND_DATABASE.md#0-project-structure--conventions).
```
server.js                 env loading, buildServer, start
routes.js                 mounts audiences: /admin, /app, /static
dbInit.js                 DB connect, sync, RLS lockdown, seeds
scripts/                  createSuperAdmin.js (npm run create-admin)
src/config/               DBContext.js (Supabase), models.js (registry + associations)
src/modules/admin/        admin panel API  -> /api/v1/admin   (admin.routes.js)
  auth/                   login, refresh, sessions, password reset, menu builder
  user/                   userModel.js, user.nativequery.js
  rolesPermissions/       role/permission/rolePermission models, helpers (seed), nativequery
src/modules/appRoutes/    mobile/app API   -> /api/v1/app     (app.routes.js)
  appAuth/                signup + app login (shares the admin auth handlers)
src/modules/static/       public utilities -> /api/v1/static
src/utils/constants/      rbacConstants.js, authConstants.js
src/utils/secuirty/       Oauth.js (tokens), bcrypt.js, jwtsecuirty.js (central preValidation access hook), accessRules.js (open routes, audiences, permissions)
docs/                     project documentation
```
Feature folder files: `<feature>Model.js`, `<feature>Routes.js`, `<feature>Controller.js`, `<feature>Helpers.js`, `<feature>.nativequery.js`.

## Models & table sync
1. Create a model in its feature folder, e.g. `src/modules/admin/user/userModel.js` (`sequelize.define(...)`).
2. Import it in `src/config/models.js` (associations go there too) and add its table to `APP_TABLES` (enables RLS).
3. Restart the server. `dbInit.js` runs `sequelize.sync()` on startup, based on `DB_SYNC`:

| DB_SYNC  | Effect |
|----------|--------|
| `create` | Creates missing tables only (default, safe) |
| `alter`  | Creates missing tables and alters existing ones to match the models |
| `force`  | Drops and recreates all tables. **All data is lost.** Blocked in production |
| `none`   | Skips sync |

## Endpoints
- `GET /health`: server and DB status
- `GET /api/v1/static/ping`: public sample route
- `/api/v1/admin/auth/*`: admin login, refresh-token, check-session, logout, change/forgot/reset password
- `/api/v1/app/app-auth/*`: the same for app users, plus signup

Every other route needs `Authorization: Bearer <accessToken>` from login. Access is defined in one
place, `src/utils/secuirty/accessRules.js`, and checked by a single `preValidation` hook
(`jwtsecuirty.js`); routes files carry no auth config. To make a route open, add
`"METHOD /path"` to `PUBLIC_ROUTES`. To require a permission, add it to `ROUTE_PERMISSIONS`.
A rule naming a route that doesn't exist stops the server at startup.
Rate limiting is one global per-IP limit (`RATE_LIMIT_MAX` per `RATE_LIMIT_WINDOW`).
See [AUTH_MODULE.md](docs/AUTH_MODULE.md).

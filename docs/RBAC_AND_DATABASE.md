# RBAC & Database Foundation (Supabase)

This document describes the database layer and the **Role-Based Access Control (RBAC)** foundation of
GL-Crown Backend Starter: what was built, why, how every piece fits together, and how the upcoming
**auth module** will plug into it.

> Status: **Foundation complete.** Tables, relations, seed data and security are in place and verified
> against the live Supabase database. Login / tokens / route guards are the next step (see §9).

---

## Table of contents
0. [Project structure & conventions](#0-project-structure--conventions)
1. [Overview](#1-overview)
2. [What was done (change log)](#2-what-was-done-change-log)
3. [Supabase connection](#3-supabase-connection)
4. [Data model](#4-data-model)
5. [Relationships (Sequelize associations)](#5-relationships-sequelize-associations)
6. [Seed data](#6-seed-data)
7. [Startup flow](#7-startup-flow)
8. [Security: Row Level Security](#8-security-row-level-security)
9. [Request flow: today and with the auth module](#9-request-flow-today-and-with-the-auth-module)
10. [How-to recipes](#10-how-to-recipes)
11. [Design decisions](#11-design-decisions)
12. [Environment variables](#12-environment-variables)
13. [Verification performed](#13-verification-performed)
14. [Troubleshooting](#14-troubleshooting)

---

## 0. Project structure & conventions

The starter uses the same layout as the **GL-Crown-Backend** project it came from: modules are grouped by
**audience** (who calls the API), and inside each audience every **feature** has its own folder holding
everything for that feature: model, routes, controller, helpers and raw SQL.

### Folder tree

```
GL-Crown-Backend-Starter/
├── server.js                         env loading, Fastify setup, start
├── routes.js                         mounts the audiences: /admin, /app, /static
├── dbInit.js                         connect → sync → RLS lockdown → seeds
├── scripts/
│   └── createSuperAdmin.js           npm run create-admin
├── docs/
│   ├── RBAC_AND_DATABASE.md          this file
│   └── AUTH_MODULE.md                authentication: tokens, sessions, endpoints, flows
└── src/
    ├── config/
    │   ├── DBContext.js              Sequelize instance (Supabase)
    │   └── models.js                 model registry + associations + APP_TABLES
    ├── modules/
    │   ├── admin/                    ── audience: admin panel      → /api/v1/admin/...
    │   │   ├── admin.routes.js       registers admin features
    │   │   ├── auth/                 ── feature: authentication   → /api/v1/admin/auth/...
    │   │   │   ├── authRoutes.js, authController.js, authHelpers.js, authSchema.js
    │   │   │   ├── auth.helperfunctions.js        (processMenu: sidebar builder)
    │   │   │   ├── auth.nativequery.js
    │   │   │   ├── userSessionModel.js
    │   │   │   └── passwordResetLinksModel.js
    │   │   ├── user/                 ── feature: users
    │   │   │   ├── userModel.js
    │   │   │   └── user.nativequery.js
    │   │   └── rolesPermissions/     ── feature: roles & permissions
    │   │       ├── roleModel.js
    │   │       ├── permissionModel.js
    │   │       ├── rolePermissionModel.js
    │   │       ├── rolesPermissionsHelpers.js     (seedRolesPermissions)
    │   │       └── rolesPermissions.nativequery.js
    │   ├── appRoutes/                ── audience: mobile/app users  → /api/v1/app/...
    │   │   ├── app.routes.js         registers app features
    │   │   └── appAuth/              ── feature: app auth (signup + shared auth handlers) → /api/v1/app/app-auth/...
    │   └── static/                   ── public utility routes      → /api/v1/static/...
    │       ├── static.routes.js
    │       └── static.controller.js
    └── utils/
        ├── commonUtil.js             apiResponse helpers
        ├── constants/
        │   ├── rbacConstants.js      ROLES, USER_TYPES, PERMISSIONS, PERM_TYPES
        │   └── authConstants.js      auth status codes, messages, rate limits
        └── secuirty/
            ├── Oauth.js              token engine (sign, encrypt, verify, hash)
            ├── bcrypt.js             password hashing + policy
            ├── jwtsecuirty.js        onRequest auth hook
            └── permissionGuard.js    requirePermission(...)
```

### Audiences

| Folder | Mounted at | Who | Registered in |
|---|---|---|---|
| `src/modules/admin/` | `/api/v1/admin` | admin panel users (`userType: "admin"`) | `admin/admin.routes.js` |
| `src/modules/appRoutes/` | `/api/v1/app` | mobile / app users (`userType: "app"`) | `appRoutes/app.routes.js` |
| `src/modules/static/` | `/api/v1/static` | public utilities (no token) | `static/static.routes.js` |

`routes.js` only mounts the audiences. Features are registered inside their audience's routes file:

```
routes.js ──/admin──▶ admin.routes.js ──/users──▶ user/userRoutes.js      → /api/v1/admin/users/...
          ──/app────▶ app.routes.js   ──/app-user─▶ appUser/appUser.routes.js
          ──/static─▶ static.routes.js
```

### Files inside a feature folder

| File | Holds | Example |
|---|---|---|
| `<feature>Model.js` | `sequelize.define(...)`, one model per file | `userModel.js` |
| `<feature>Routes.js` | Fastify plugin: `fastify.get("/get", schema, handler)` | `userRoutes.js` |
| `<feature>Controller.js` | request handlers: read `req`, call helpers/queries, `reply.send(apiResponse(...))` | `userController.js` |
| `<feature>Helpers.js` | business logic and seeds, no `req`/`reply` | `rolesPermissionsHelpers.js` |
| `<feature>.nativequery.js` | raw SQL with `sequelize.query(..., { replacements, type: QueryTypes.SELECT })` | `user.nativequery.js` |

Only create a file when it has content (the RBAC features have no routes/controller yet; the auth module adds them).

### Where things go

| Thing | Location |
|---|---|
| A table that belongs to one feature | that feature's folder (`admin/user/userModel.js`) |
| Users, sessions, OTPs, password-reset links | `admin/user/` (account data) or `admin/auth/` (login data) |
| Roles, permissions, role↔permission mapping | `admin/rolesPermissions/` |
| App-side endpoints that use shared tables | `appRoutes/<feature>/`, importing the model from its owner (e.g. `../../admin/user/userModel.js`) instead of re-defining it |
| Seed data for a feature | `<feature>Helpers.js`, called from `dbInit.js` |
| Constants (role/permission names, enums) | `src/utils/constants/` |
| Security (JWT hook, bcrypt, permission guard) | `src/utils/secuirty/` |
| Associations between models | `src/config/models.js` (only place) |

### Conventions and improvements over the source project

| Source project | This starter | Why |
|---|---|---|
| Same `userModel.js` defined in 3 folders | **One** model file per table, imported elsewhere | Duplicate definitions drift apart and confuse `sync()` |
| Models imported one by one in `dbInit.js` | Registered in `src/config/models.js` (+ associations) | Associations need every model loaded in one place. `dbInit.js` stays short |
| SQL built with `${value}` interpolation | `:named` **replacements** | Interpolation allows SQL injection. Tested: `x' OR '1'='1` is treated as a literal string |
| MySQL syntax (backticks, `IF()`) | Postgres syntax (`"Quoted"` identifiers, `ILIKE`, `::int`) | Supabase is Postgres |
| `TINYINT` flags | `BOOLEAN` | Postgres has no TINYINT |
| Hard-coded `roleId: 1` defaults | Look roles up **by name** via `ROLES` constants | Auto-increment IDs aren't predictable (see §6) |

---

## 1. Overview

| Item | Value |
|---|---|
| Runtime | Node.js (ESM), Fastify 5 |
| ORM | Sequelize 6 |
| Database | **Supabase Postgres only** (PostgreSQL 17) |
| Driver | `pg` + `pg-hstore` (MySQL driver removed) |
| Connection | Supabase **session pooler**, SSL required |
| RBAC model | User → **one** Role → **many** Permissions (via `RolePermissions`) |

**RBAC in one sentence:** a user has a role, a role has a set of permissions, and an endpoint asks
"does this user's role have permission `X`?"

```
 User ──(roleId)──▶ Role ◀──(roleId)── RolePermission ──(permId)──▶ Permission
                               "Admin"                          "users.create"
```

---

## 2. What was done (change log)

### Packages
| Change | Why |
|---|---|
| `npm install pg pg-hstore` | Postgres driver Sequelize needs for Supabase |
| `npm uninstall mysql2` | Project is Supabase-only now |

### Files
| File | Status | Purpose |
|---|---|---|
| `src/config/DBContext.js` | rewritten | Single Sequelize instance, Supabase-only, SSL, pool, fails fast if `DATABASE_URL` missing |
| `src/modules/admin/user/userModel.js` | moved + rewritten | `Users` table (auth-ready fields) |
| `src/modules/admin/user/user.nativequery.js` | **new** | `getSingleUser`, `getAllUsers` (Postgres, parameterised) |
| `src/modules/admin/rolesPermissions/roleModel.js` | **new** | `Roles` table |
| `src/modules/admin/rolesPermissions/permissionModel.js` | **new** | `Permissions` table |
| `src/modules/admin/rolesPermissions/rolePermissionModel.js` | **new** | `RolePermissions` join table |
| `src/modules/admin/rolesPermissions/rolesPermissionsHelpers.js` | **new** | `seedRolesPermissions()`: idempotent seed |
| `src/modules/admin/rolesPermissions/rolesPermissions.nativequery.js` | **new** | `getPermissionsByRoleId`, `hasPermission`, `getAllRolesWithPermissionCount` |
| `src/modules/admin/admin.routes.js` | **new** | Admin audience route registry (`/admin`) |
| `src/modules/appRoutes/app.routes.js` | **new** | App audience route registry (`/app`) |
| `src/utils/constants/rbacConstants.js` | **new** | `ROLES`, `USER_TYPES`, `PERMISSIONS` name constants |
| `src/config/models.js` | rewritten | Registers all models + all associations, exports `APP_TABLES` |
| `routes.js` | rewritten | Mounts audiences: `/admin`, `/app`, `/static` |
| `dbInit.js` | updated | connect → sync → enable RLS → seeds |
| `.env.development` | updated | `DATABASE_URL` (real), `DB_SEED`; MySQL vars removed |
| `.env.example` | updated | Same keys, placeholder values |
| `docs/RBAC_AND_DATABASE.md` | **new** | This document |

### Database (Supabase)
- Dropped the old, **empty** `Users` table (it had the previous sample schema: `id, name, email, isActive`).
- Created `Roles`, `Permissions`, `RolePermissions`, `Users` with foreign keys and unique constraints.
- Enabled Row Level Security on all four tables.
- Seeded 3 roles, 10 permissions, 15 role-permission grants.
- Auth module (later): `UserSessions`, `PasswordResetLinks` tables; `dashboard.view` menu permission → 11 permissions, 17 grants. See [AUTH_MODULE.md](AUTH_MODULE.md).

---

## 3. Supabase connection

`src/config/DBContext.js`

```js
new Sequelize(process.env.DATABASE_URL, {
  dialect: "postgres",
  dialectOptions: { ssl: { require: true, rejectUnauthorized: false } },
  pool: { max: 5, min: 0, idle: 10000, acquire: 30000 },
  define: { freezeTableName: true },
});
```

- **Session pooler** (`aws-1-ap-northeast-1.pooler.supabase.com:5432`) is used because the direct host
  (`db.<ref>.supabase.co`) is IPv6-only and unreachable from most networks.
  Session mode supports everything Sequelize does (transactions, prepared statements).
- **Username format** for the pooler is `postgres.<project-ref>`, not just `postgres`.
- **Password encoding:** special characters in the password must be URL-encoded in `DATABASE_URL`
  (`@` → `%40`, `#` → `%23`, `/` → `%2F`, `:` → `%3A`, `%` → `%25`).
- **`pool.max: 5`**: Supabase free/small tiers limit pooler connections; keep it modest.
  For serverless deployments switch to the **transaction pooler** (port `6543`).
- If `DATABASE_URL` is missing, the app throws at startup instead of failing later with a vague error.

Where to find the URI: Supabase Dashboard → **Connect** → *Session pooler*.

---

## 4. Data model

All tables live in the Supabase `public` schema. They are **separate** from Supabase's built-in
`auth.users` table (we run our own auth, see §11).

### ER diagram

```mermaid
erDiagram
    Roles ||--o{ Users : "has"
    Roles ||--o{ RolePermissions : "grants"
    Permissions ||--o{ RolePermissions : "granted via"

    Roles {
        int roleId PK
        varchar name UK
        varchar roleType
        bool isVisiable
        bool isActive
    }
    Permissions {
        int permId PK
        varchar name UK
        varchar module
        varchar action
        varchar permType
    }
    RolePermissions {
        int id PK
        int roleId FK
        int permId FK
    }
    Users {
        int id PK
        varchar email UK
        varchar phone UK
        int roleId FK
        enum userType
        enum status
    }
```

### 4.1 `Roles`
File: `src/modules/admin/rolesPermissions/roleModel.js`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| `roleId` | INTEGER | no | serial | **PK** |
| `name` | VARCHAR(45) | no | | **UNIQUE**, e.g. `Super Admin` |
| `roleType` | VARCHAR(45) | yes | | `admin` or `app`, mirrors `Users.userType` |
| `isVisiable` | BOOLEAN | | `true` | `false` hides the role from role-picker UIs (Super Admin) |
| `isActive` | BOOLEAN | | `true` | inactive role should deny all access |
| `createdBy` | VARCHAR(200) | yes | | |
| `modifiedBy` | VARCHAR(200) | yes | | |
| `createdAt` / `updatedAt` | TIMESTAMPTZ | | now | managed by Sequelize |

### 4.2 `Permissions`
File: `src/modules/admin/rolesPermissions/permissionModel.js`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| `permId` | INTEGER | no | serial | **PK** |
| `name` | VARCHAR(45) | no | | **UNIQUE**. The key code checks, format `<module>.<action>` |
| `menuName` | VARCHAR(45) | yes | | label for menu-type permissions |
| `label` | VARCHAR(45) | yes | | human-readable text for admin UI |
| `parentElement` | VARCHAR(45) | yes | | parent menu, for nested sidebars |
| `module` | VARCHAR(200) | yes | | e.g. `users`, `roles` |
| `routeKey` | VARCHAR(200) | yes | | front-end route key |
| `permType` | VARCHAR(10) | yes | | `action` (API ability) or `menu` (UI item) |
| `action` | VARCHAR(45) | yes | | `view`, `create`, `update`, `delete`, `assign`, … |
| `isActive` | BOOLEAN | | `true` | |
| `isRender` | BOOLEAN | | `true` | should the front end render it |
| `isRoot` | BOOLEAN | | `false` | top-level menu item |
| `displayPos` | DECIMAL(4,2) | yes | | sort order in menus |
| `createdAt` / `updatedAt` | TIMESTAMPTZ | | now | |

### 4.3 `RolePermissions` (join table)
File: `src/modules/admin/rolesPermissions/rolePermissionModel.js`

| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | INTEGER | no | **PK** |
| `roleId` | INTEGER | no | **FK → Roles.roleId**, `ON DELETE CASCADE` |
| `permId` | INTEGER | no | **FK → Permissions.permId**, `ON DELETE CASCADE` |
| `createdBy` | INTEGER | yes | user id who granted it |
| `createdAt` / `updatedAt` | TIMESTAMPTZ | | |

Constraint: **UNIQUE (`roleId`, `permId`)**, so the same permission can't be granted twice.
Deleting a role or permission removes its grants automatically.

### 4.4 `Users`
File: `src/modules/admin/user/userModel.js`

| Column | Type | Null | Default | Notes |
|---|---|---|---|---|
| `id` | INTEGER | no | serial | **PK** |
| `firstName` | VARCHAR(255) | no | | |
| `lastName` | VARCHAR(255) | yes | | |
| `imgPublicKey` | VARCHAR(45) | yes | | storage key of the avatar (for deletion) |
| `image` | VARCHAR(255) | yes | | avatar URL |
| `email` | VARCHAR(100) | no | | **UNIQUE**, validated as email |
| `password` | VARCHAR(255) | yes | | **hash only**. `null` for Google accounts. Hidden by default |
| `loginType` | ENUM(`api`,`google`) | no | `api` | how the account signs in |
| `passwordChangeTime` | TIMESTAMPTZ | yes | | used to invalidate tokens issued before a password change |
| `phone` | VARCHAR(24) | yes | | **UNIQUE** |
| `userType` | ENUM(`admin`,`app`) | no | | admin panel vs. mobile/app user |
| `isActive` | BOOLEAN | | `true` | |
| `isToken` | BOOLEAN | | `false` | flag that a token (refresh/reset) is stored |
| `token` | TEXT | yes | | refresh/reset token (store a **hash**). Hidden by default |
| `roleId` | INTEGER | yes | | **FK → Roles.roleId**, `ON DELETE SET NULL` |
| `status` | ENUM(`active`,`pending`,`locked`,`disabled`,`deleted`) | | `active` | account lifecycle |
| `createdBy` / `updatedBy` | INTEGER | yes | | audit: acting user id |
| `firstTimeLogin` | BOOLEAN | | `true` | force password change / onboarding |
| `createdAt` / `updatedAt` | TIMESTAMPTZ | | now | |

**Scopes**

| Call | Returns `password` & `token`? | Use for |
|---|---|---|
| `User.findOne(...)` | **No** (default scope) | everything: profiles, lists, API responses |
| `User.scope("withSecrets").findOne(...)` | Yes | login, refresh, password reset **only** |

This makes it hard to leak a password hash in an API response by accident.

---

## 5. Relationships (Sequelize associations)

Defined in `src/config/models.js`, the only place associations live.

| Association | Alias | Meaning |
|---|---|---|
| `Role.hasMany(User)` | `role.users` | users holding a role |
| `User.belongsTo(Role)` | `user.role` | a user's role |
| `Role.belongsToMany(Permission, { through: RolePermission })` | `role.permissions` | what a role can do |
| `Permission.belongsToMany(Role, { through: RolePermission })` | `permission.roles` | who can do it |
| `RolePermission.belongsTo(Role / Permission)` | `role`, `permission` | direct join-row access |

**Loading a user with all their permissions (one query):**

```js
import { User, Role, Permission } from "../../../config/models.js";

const user = await User.findByPk(id, {
  include: [{
    model: Role, as: "role",
    include: [{ model: Permission, as: "permissions", through: { attributes: [] } }],
  }],
});

const permissionNames = user.role?.permissions.map((p) => p.name) ?? [];
// ["users.view", "users.create", ...]
```

**Granting / revoking (Sequelize "mixins"):**

```js
await role.addPermission(perm);        // grant
await role.removePermission(perm);     // revoke
await role.setPermissions([p1, p2]);   // replace the whole set
```

---

## 6. Seed data

File: `src/modules/admin/rolesPermissions/rolesPermissionsHelpers.js` → `seedRolesPermissions()`.
Names come from `src/utils/constants/rbacConstants.js`. Runs on every startup unless `DB_SEED=false`.

**Idempotent:** rows are matched by their unique `name`. Existing rows are never duplicated, changed or
deleted, so editing a role in the DB or adding your own permissions is safe. Everything runs in **one
transaction**: it all applies or none of it does.

### Roles
| name | roleType | isVisiable | Permissions |
|---|---|---|---|
| Super Admin | admin | false | **all** (11) |
| Admin | admin | true | `dashboard.view`, `users.view`, `users.create`, `users.update`, `roles.view`, `permissions.view` |
| User | app | true | none (app users: add as features appear) |

### Permissions
| name | module | action | label |
|---|---|---|---|
| `dashboard.view` | dashboard | view | Dashboard (**menu**: `isRender` + `isRoot`, displayPos 1) |
| `users.view` | users | view | View users |
| `users.create` | users | create | Create users |
| `users.update` | users | update | Update users |
| `users.delete` | users | delete | Delete users |
| `roles.view` | roles | view | View roles |
| `roles.create` | roles | create | Create roles |
| `roles.update` | roles | update | Update roles |
| `roles.delete` | roles | delete | Delete roles |
| `permissions.view` | permissions | view | View permissions |
| `permissions.assign` | permissions | assign | Assign permissions to roles |

`dashboard.view` is `permType: "menu"` (rendered in the sidebar as a top-level item). All others are
`permType: "action"` with `isRender: false` (API abilities, not rendered). Menu fields are set in
`MENU_PERMISSIONS` in `rolesPermissionsHelpers.js`. See [AUTH_MODULE.md §11.7](AUTH_MODULE.md#117-dashboard-menu-isrender--isroot).

> **Role IDs are not fixed.** In this database they are 3, 4, 5 (Postgres sequences can skip numbers).
> Always look a role up by name (`Role.findOne({ where: { name: ROLES.ADMIN } })`), never hard-code an ID.

> **Note:** the seed only *adds* grants. Removing a name from `DEFAULT_ROLE_GRANTS` in code does **not** revoke
> it in the database; revoke it via the API/DB. "Super Admin" always gets every permission in the list.

**No user is seeded.** Create the first Super Admin with `npm run create-admin` (see [AUTH_MODULE.md §16](AUTH_MODULE.md#16-configuration)).

---

## 7. Startup flow

`npm run start-dev` → `server.js`

```mermaid
flowchart TD
    A[server.js] --> B[Load .env.NODE_ENV]
    B --> C[import dbInit.js]
    C --> C1[DBContext.js: new Sequelize DATABASE_URL]
    C --> C2[models.js: define models + associations]
    C2 --> D[startDatabase]
    D --> E[sequelize.authenticate]
    E -->|fail| X[log + exit 1]
    E -->|ok| F{DB_SYNC}
    F -->|create| G1[create missing tables]
    F -->|alter| G2[create + alter tables]
    F -->|force| G3[drop + recreate<br/>blocked in production]
    F -->|none| G4[skip]
    G1 & G2 & G3 & G4 --> H[lockDownTables: ENABLE RLS]
    H --> I{DB_SEED != false}
    I -->|yes| J[seedRolesPermissions in 1 transaction]
    I -->|no| K
    J --> K[buildServer: CORS, auth hook, routes, error handler]
    K --> L[listen on PORT 3050]
```

Sequelize creates tables in dependency order: `Roles` → `Permissions` → `RolePermissions` → `Users`.

---

## 8. Security: Row Level Security

**The issue:** Supabase automatically exposes tables in the `public` schema through its REST API
(PostgREST). Anyone with the project's `anon` key could otherwise try to read `Users` directly.

**The fix (`lockDownTables()` in `dbInit.js`):** on every startup:

```sql
ALTER TABLE IF EXISTS public."Users" ENABLE ROW LEVEL SECURITY;   -- same for Roles, Permissions, RolePermissions
```

RLS is on and there are **no policies**, so the `anon` and `authenticated` API roles get zero rows.
The backend connects as `postgres` (the table **owner**), and owners are not subject to RLS,
so the app works normally.

Verified (§13): querying as the `anon` role is **denied**. In this project `anon` has no table grants on
these tables either, so there are two layers of protection.

**Rule:** all data access goes through this backend. Don't add RLS policies unless you deliberately want
Supabase's REST API or `supabase-js` from a browser to touch these tables.

When you add a new model, add its table name to `APP_TABLES` in `src/config/models.js`.

---

## 9. Request flow & authentication

**Implemented.** Full details are in **[AUTH_MODULE.md](AUTH_MODULE.md)**: tokenisation, sessions, every
endpoint, flows, status codes and the front-end guide.

Summary of how a request is checked:

```
onRequest  (src/utils/secuirty/jwtsecuirty.js)         → WHO are you?
  public route (config.isPublic)?  → allowed
  Bearer access token → decrypt + verify → session active in UserSessions? → user active?
  → right audience (/admin ↔ admin, /app ↔ app)? → request.user
preHandler (src/utils/secuirty/permissionGuard.js)     → MAY you do this?
  requirePermission(PERMISSIONS.X) → role has X?  else 403
```

| Status | Meaning |
|---|---|
| 401 | missing/invalid token or wrong credentials |
| 403 | logged in but not allowed (permission, inactive account, wrong audience) |
| 419 | session ended (logout / revoked) → log in again |
| 440 | access token expired → call refresh-token |

---

## 10. How-to recipes

### Add a new permission
1. Add it to `PERMISSIONS` in `src/utils/constants/rbacConstants.js`, e.g. `ORDERS_VIEW: "orders.view"`.
2. Add its label to `PERMISSION_LABELS` in `rolesPermissionsHelpers.js`.
3. Optionally add it to a role in `DEFAULT_ROLE_GRANTS`. Super Admin gets it automatically.
4. Restart the server. The seed inserts it.
5. Guard the route with `requirePermission(PERMISSIONS.ORDERS_VIEW)` (once the auth module exists).

### Add a new role
Add it to `ROLES` in `rbacConstants.js` and to `DEFAULT_ROLES` / `DEFAULT_ROLE_GRANTS` in `rolesPermissionsHelpers.js`, then restart, or create it at runtime through the
roles API (to be built).

### Add a new feature (with a table)
1. Pick the audience (`admin/` or `appRoutes/`) and create `src/modules/<audience>/<feature>/`.
   Put `<feature>Model.js` there (`sequelize.define(...)`, import `../../../config/DBContext.js`).
2. Import it and define associations in `src/config/models.js`.
3. Add the table name to `APP_TABLES` so RLS is enabled on it.
4. Add `<feature>Routes.js` / `<feature>Controller.js` / `<feature>Helpers.js` / `<feature>.nativequery.js` as needed.
5. Register the routes in `admin/admin.routes.js` or `appRoutes/app.routes.js` with a prefix.
6. Restart. `DB_SYNC=create` creates the table.

### Change an existing table's columns
`DB_SYNC=create` never touches existing tables. Options:
- Dev: set `DB_SYNC=alter` once and restart, then set it back to `create`.
  (Postgres ENUM changes are not always handled by `alter`. For those, edit them in SQL.)
- Prod: write a SQL migration (Supabase SQL editor or a migration tool) and keep `DB_SYNC=create`.

### Reset everything (dev only)
`DB_SYNC=force` drops and recreates all tables. **All data is lost.** This is blocked when `NODE_ENV=production`.

### Look at the data
Supabase Dashboard → **Table Editor** (your dashboard login bypasses RLS) or the **SQL Editor**:
```sql
select r.name, p.name as permission
from "Roles" r
join "RolePermissions" rp on rp."roleId" = r."roleId"
join "Permissions" p on p."permId" = rp."permId"
order by r."roleId", p.name;
```
Postgres folds unquoted identifiers to lowercase, so these mixed-case table and column names **must be
double-quoted** in SQL.

---

## 11. Design decisions

| Decision | Reason |
|---|---|
| Own `Users` table, **not** Supabase Auth (`auth.users`) | Keeps the existing Fastify + JWT design, the custom fields (`userType`, `status`, `roleId`), and full control of login. Supabase Auth can be added later for Google sign-in if wanted. |
| `TINYINT` → **`BOOLEAN`** for all flags | Postgres has no TINYINT. BOOLEAN is the native type and is clearer (`true`/`false` instead of `1`/`0`). **Front ends that compared to `1` should compare to `true`.** |
| `groupId` (→ `UserGroups`) **removed** from Users | There is no `UserGroups` table, and a dangling FK would fail table creation. Add it back with a `UserGroup` model if needed. |
| `email` made **UNIQUE** + validated | Email is the login identifier. Duplicates would make login ambiguous. |
| `password` widened 100 → **255** | Room for argon2 / future hash formats. |
| `loginType` default `api`, NOT NULL | Every user has exactly one sign-in method. |
| Explicit `createdAt`/`updatedAt` columns removed from definitions | `timestamps: true` already creates and manages them. Defining both was redundant. |
| `Permissions.name` NOT NULL + **UNIQUE**, format `module.action` | A stable key for code to check, and lets the seed match rows. |
| `Roles.name` **UNIQUE** | Prevents two roles called "Admin". |
| One role per user (`Users.roleId`) | Matches the reference structure and keeps checks simple. A `UserRoles` join table can replace it later if multi-role is needed. |
| FK actions: grants `CASCADE`, user role `SET NULL` | Deleting a role never deletes users. They just lose access. |
| Password/token hidden by default scope | Prevents leaking secrets in API responses. |
| RLS enabled automatically | Closes Supabase's REST API exposure of `public` tables. |
| Seed is add-only and idempotent | Safe on every boot. Never overwrites manual changes. |

---

## 12. Environment variables

| Variable | Example | Purpose |
|---|---|---|
| `NODE_ENV` | `development` | Picks `.env.<NODE_ENV>`. In `production`, disables SQL logging and blocks `DB_SYNC=force` |
| `HOST` / `PORT` | `0.0.0.0` / `3050` | Server bind |
| `BASEPATH` | `/api/v1` | Route prefix |
| `DATABASE_URL` | `postgresql://postgres.<ref>:<pw>@aws-1-<region>.pooler.supabase.com:5432/postgres` | **Required.** Supabase session pooler URI, password URL-encoded |
| `DB_SYNC` | `create` | `create` \| `alter` \| `force` \| `none` |
| `DB_SEED` | `true` | `false` skips seeding |
| `JWT_ACCESS_SECRET_KEY` | long random string | Signs access tokens. **Change `change-me` before any real use.** |

`.env.*` files are git-ignored (except `.env.example`). Never commit the real `DATABASE_URL`.

---

## 13. Verification performed

Checked against the live Supabase project on 2026-12-03:

| Check | Result |
|---|---|
| Connect via session pooler with SSL | ✅ PostgreSQL 17.12 |
| Tables created | ✅ `Roles`, `Permissions`, `RolePermissions`, `Users` |
| Foreign keys | ✅ `RolePermissions.roleId/permId` CASCADE, `Users.roleId` SET NULL |
| Unique constraints | ✅ `Roles.name`, `Permissions.name`, `(roleId, permId)`, `Users.email`, `Users.phone` |
| Seed | ✅ 3 roles, 10 permissions, 15 grants (Super Admin 10, Admin 5, User 0). After the auth module: 11 permissions, 17 grants (Super Admin 11, Admin 6) |
| Seed idempotent (2nd startup) | ✅ counts unchanged |
| RLS enabled on all 4 tables | ✅ |
| `anon` role read `Roles` | ✅ denied (`42501 permission denied`) |
| Create user → load role + permissions | ✅ Admin → 5 permission names (test row rolled back) |
| `getPermissionsByRoleId` / `hasPermission` | ✅ Admin: 5 names. `users.create` true, `users.delete` false |
| SQL-injection string into `hasPermission` | ✅ treated as plain text → false |
| `getSingleUser` / `getAllUsers` (search + filter) | ✅ returns role name, total count (test user deleted after) |
| Default scope hides `password` | ✅ `withSecrets` scope returns it |
| Server boot + `GET /health` | ✅ `200 Server and DB up!` |
| `GET /api/v1/static/ping` (public) | ✅ 200 |
| `GET /api/v1/admin/users` without token | ✅ 401 |

---

## 14. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| `DATABASE_URL is not set` | Missing in `.env.<NODE_ENV>`, or the wrong env file was loaded (check the "Loaded env file" log line). |
| `password authentication failed` | Wrong password, or a special character not URL-encoded. |
| `ENOTFOUND` / `ENETUNREACH` on `db.<ref>.supabase.co` | Direct host is IPv6-only. Use the session pooler URI. |
| `Tenant or user not found` | Pooler username must be `postgres.<project-ref>`. |
| `self-signed certificate` | Keep `ssl.rejectUnauthorized: false` (or supply Supabase's CA cert). |
| `remaining connection slots are reserved` | Too many connections. Lower `pool.max`, or use the transaction pooler (6543). |
| New column not appearing | `DB_SYNC=create` doesn't alter existing tables. See §10. |
| `relation "users" does not exist` in SQL editor | Quote the identifier: `"Users"`. |
| Supabase REST/`supabase-js` returns nothing | Expected. RLS blocks it by design (§8). |

## 15. Activity log (audit) and tags

Every change made in the admin console writes one row to `"ActivityLogs"` in the same
transaction as the change (no change → no row; failed change → no row). Rows are never edited.

| Column | Meaning | Example |
|---|---|---|
| `createdAt` | when | `2026-12-07 10:42` |
| `actorName`, `actorRole`, `actorId` | who | `Ali Khan`, `Admin`, `7` |
| `action` | `<entity>.<action>` | `product.update` |
| `entityType`, `entityId`, `entityName` | which record (name copied at the time) | `product`, `12`, `Wireless Earbuds Pro` |
| `summary` | one readable sentence | `Updated product "Wireless Earbuds Pro" (price)` |
| `changes` | exact before → after (JSONB) | `{"price": {"from": 79.99, "to": 69.99}}` |
| `tags` | for filtering (text array, GIN-indexed) | `{product,update,price}` |
| `ipAddress` | where from | `203.0.113.5` |

**Tags** (defined in `src/utils/constants/auditConstants.js`): the first two are always
*what* (`user`, `role`, `product`, `category`, `inventory`) and *what was done* (`create`,
`update`, `delete`, `permissions`, `adjust`). Extra tags say why it matters:

| Tag | Added when |
|---|---|
| `access` | someone's abilities changed: role given/changed on a user, user created/deleted, role permissions granted/removed, role deactivated/deleted |
| `status` | something switched on/off: user disabled/re-enabled, role or category (de)activated, product status changed |
| `price` | a product's price changed |
| `stock-in` / `stock-out` | stock was added / removed |

To log a new kind of change: call `logActivity(req, transaction, { entity, action, entityId, entityName, summary, changes, tags })`
inside the change's transaction (see `activity/activityHelpers.js`).

Useful queries (Supabase SQL editor):
```sql
-- Latest 50 changes, readable
SELECT "createdAt", "actorName", "action", "entityName", "tags", "summary"
FROM "ActivityLogs" ORDER BY "createdAt" DESC LIMIT 50;

-- Every access change (who gave whom which permissions/roles)
SELECT "createdAt", "actorName", "summary", "changes"
FROM "ActivityLogs" WHERE 'access' = ANY("tags") ORDER BY "createdAt" DESC;

-- Full history of one product
SELECT "createdAt", "actorName", "action", "changes"
FROM "ActivityLogs" WHERE "entityType" = 'product' AND "entityId" = 12 ORDER BY "createdAt";

-- Price changes with old/new values
SELECT "createdAt", "entityName", "changes"->'price'->>'from' AS old_price, "changes"->'price'->>'to' AS new_price
FROM "ActivityLogs" WHERE 'price' = ANY("tags");

-- Who did the most changes this week
SELECT "actorName", COUNT(*) FROM "ActivityLogs"
WHERE "createdAt" > NOW() - INTERVAL '7 days' GROUP BY "actorName" ORDER BY 2 DESC;
```
Rows written before tags existed are tagged automatically at startup from their `action`
(`product.update` → `{product,update}`); their `entityName` and `changes` stay empty.

## 16. Product images, cart stock holds, portal, My profile, on-screen reset link

**Product images.** Files live in THIS project: `public/products/` (`PRODUCT_IMAGE_DIR` to use another folder).
No other project is read. To add a picture, copy it into that folder; it then appears in the product form.
`Products.image` holds only the file name; `Products.imageAlt` holds the alt text (empty → product name).
The backend serves the files at `GET {BASEPATH}/static/products/<file>` (public, not rate limited, cached for a day;
plain image file names only, SVGs sent with a script-blocking Content-Security-Policy).
Every product in the admin and portal APIs carries `imageUrl` = `{API_PUBLIC_URL}{BASEPATH}/static/products/<file>`.
The portal (Next.js) keeps its own copy in `gl-crown-portal/public/products/` and still builds `/products/<image>`;
it can switch to `imageUrl` at any time. The two projects share no folder.

**Cart stock holds.** A signed-in shopper's cart holds its stock: adding to the cart takes units out of `Products.stock`
at once, changing or removing gives the difference back, and checkout turns the held units into the order.
So `Products.stock` = units free to sell; the Inventory page also shows units held in carts.
A hold lasts `CART_HOLD_MINUTES` (default 30) from the shopper's last cart request; a job runs every minute
to give expired holds back (one activity-log entry per run, tag `cart-release`). A product set to draft/archived
gives back every unit held for it. Guest carts (browser only) are checked against stock but hold nothing.
Columns: `CartItems.heldQuantity`, `CartItems.reservedUntil` (added at startup). Code: `appRoutes/cart/cartHelpers.js`.

**Product portal API (public, read-only).** `GET /portal/products?page=&search=&category=` and `GET /portal/products/:id`
return ACTIVE products only, with shopper labels (`priceLabel`, `stockLabel`) plus `image`, `imageUrl` and `imageAlt`.

```sql
SELECT "id", "name", "image", "imageAlt" FROM "Products" WHERE "image" IS NOT NULL;
```

**My profile.** `GET /admin/profile` (and `/app/profile`) returns the signed-in user's details, role and what it means,
permissions per module, and signed-in devices (active `UserSessions`). `PUT` changes only first name, last name and phone;
email and role stay with admins who hold `users.update`. Each edit is logged in the activity log.

**On-screen reset link (testing).** With `SHOW_RESET_LINK=true` (ignored when `NODE_ENV=production`),
`POST /forgot-password` waits for the result and answers with `resetLink` / `resetPath`, so the Forgot password screen
shows an "Open reset link" button. It also says when no active account uses the email (404) or the hourly limit
was reached (429). With it off, the answer is the same for every email, as before.

**Email addresses.** Any text is accepted as an email (no format check), so test accounts can use made-up addresses.

## 17. Notifications (bell + Firebase push)

Code: `src/modules/notifications/`. Tables: `Notifications`, `PushTokens` (created at startup).

**Notifications** hold one row per person: `recipientType` (admin | customer), `recipientId`, `type`, `title`, `body`,
`webRoute` (the console or portal page a click opens), `mobRoute` (the same place in a future mobile app), `data`,
`groupKey` (an unread one with the same key from the last 6 hours isn't repeated), `isRead`, `readAt`.
They are written in the same transaction as the change they describe; the push goes out after the commit.
A click can only ever open a page of the recipient's OWN app: `webRoute` is checked against `NOTIFICATION_ROUTES`
(notificationConstants.js) when saved, served and pushed (anything else becomes that app's home page); every push
carries its `audience`, and the service worker (registered as `?audience=admin` / `?audience=customer`) and the bells
drop the other app's pushes and never follow a full URL or `//host`. A shopper's notification cannot open the admin console.
Who gets what, and where a click goes, is listed at the top of `notificationEvents.js`.

Routes (same handlers for both audiences): `/admin/notifications` and `/app/notifications`
`GET /` (list + unreadCount), `GET /unread-count`, `PUT /:id/read`, `PUT /read-all`, `DELETE /:id`, `DELETE /`,
`POST /push-token`, `DELETE /push-token`. Public: `GET /static/push-config` (Firebase web config + VAPID key).

**Push tokens.** Registered on every app start; a token already active for that person and device and touched in the
last 24 h costs one read and no write. A new token on the same device switches the old one off (`replaced`); logout
switches off that device's tokens (`signed-out`); tokens unused for `PUSH_TOKEN_IDLE_DAYS` (30) go inactive (`idle`,
job every 6 h) and come back the next time that browser registers; Firebase-rejected tokens go inactive (`rejected`);
tokens unused for 270 days are deleted. Pushes go only to active tokens whose device has an active session.
Notifications older than `NOTIFICATION_KEEP_DAYS` (90) are deleted.

**Setup.** `firebase-service-account.json` in the project root (gitignored) and the `FIREBASE_*` values in `.env`.
Without them push is off and the bell still works (it reads the database).

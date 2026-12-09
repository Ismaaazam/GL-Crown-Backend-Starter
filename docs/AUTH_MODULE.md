# Authentication Module

> **Status:** complete and tested (63 end-to-end checks against the live Supabase database, §15).
> **Next task:** the admin **Dashboard**. Its menu entry (`dashboard.view`: `isRender` + `isRoot`) is already
> seeded and returned at login, see §11.

---

## Table of contents
1. [Context](#1-context)
2. [The task](#2-the-task)
3. [What was built (files)](#3-what-was-built-files)
4. [Core ideas in plain words](#4-core-ideas-in-plain-words)
5. [Tokenisation: how tokens are made and checked](#5-tokenisation-how-tokens-are-made-and-checked)
6. [Sessions](#6-sessions)
7. [Database tables](#7-database-tables)
8. [What happens on every request](#8-what-happens-on-every-request)
9. [Status codes](#9-status-codes)
10. [Endpoints](#10-endpoints)
11. [Flows step by step](#11-flows-step-by-step)
12. [Permissions on routes (RBAC guard)](#12-permissions-on-routes-rbac-guard)
13. [Front-end integration guide](#13-front-end-integration-guide)
14. [Security: what changed from the old repo](#14-security-what-changed-from-the-old-repo)
15. [Testing performed](#15-testing-performed)
16. [Configuration](#16-configuration)
17. [Not included yet / next steps](#17-not-included-yet--next-steps)
18. [Troubleshooting](#18-troubleshooting)

---

## 1. Context

**GL-Crown Backend Starter** is a Fastify + Sequelize backend on **Supabase (Postgres)**, laid out like the
older **GL-Crown-Backend** project (`D:\projects\GL-Crown-Backend`): modules grouped by audience
(`admin/`, `appRoutes/`, `static/`), and each feature in its own folder with `Model`, `Routes`,
`Controller`, `Helpers` and `.nativequery` files.

Already in place before this task (see [RBAC_AND_DATABASE.md](RBAC_AND_DATABASE.md)):

| Piece | Where |
|---|---|
| Supabase connection, Row Level Security lockdown | `src/config/DBContext.js`, `dbInit.js` |
| `Users`, `Roles`, `Permissions`, `RolePermissions` tables | `admin/user/`, `admin/rolesPermissions/` |
| Seeded roles **Super Admin / Admin / User** and their permissions | `rolesPermissionsHelpers.js` |
| `hasPermission`, `getPermissionsByRoleId` queries | `rolesPermissions.nativequery.js` |

What was missing: **no way to log in.** There was a JWT check hook, but nothing issued tokens, there was
no logout or password reset, and nothing checked permissions on routes.

## 2. The task

> Build the whole authentication module (following the old repo's layout), with comments explaining how
> tokenisation works, before building the dashboard (whose menu item has `isRender` and `isRoot` = true).

Scope delivered:

| Requirement | Delivered |
|---|---|
| Admin login | `POST /admin/auth/admin-login` |
| App (mobile) login + signup | `POST /app/app-auth/app-login`, `/signup` |
| Tokens | Encrypted JWT **access** (15m) + **refresh** (7d) tokens, refresh **rotation** with **reuse detection** |
| Sessions | `UserSessions` table: per-device sessions, instant logout, "log out everywhere" |
| Session check for the front end | `GET .../check-session` → user + permissions + sidebar menu |
| Password | change (logged in), forgot → reset link → update (old repo's flow, made safe) |
| Authorization | `requirePermission(...)` route guard using the RBAC tables |
| Menu for the dashboard | `processMenu` builds the sidebar from `menu` permissions (`isRender` / `isRoot`) |
| First admin account | `npm run create-admin` script |
| Brute-force protection | per-IP rate limits on login, signup, refresh, reset |
| Comments | every security file starts with an explanation block |

---

## 3. What was built (files)

```
src/
├── utils/
│   ├── secuirty/
│   │   ├── Oauth.js            ★ TOKEN ENGINE: sign, encrypt, decrypt, verify, hash (same file name as old repo)
│   │   ├── bcrypt.js           ★ password hashing + strength policy + timing-safe fake check
│   │   ├── jwtsecuirty.js      ★ AUTH HOOK: runs before every request (rewritten)
│   │   └── permissionGuard.js  ★ requirePermission(...) for routes
│   └── constants/
│       └── authConstants.js    status codes, messages, session end reasons, rate limits
├── modules/
│   ├── admin/
│   │   ├── admin.routes.js     registers /auth
│   │   └── auth/                              → /api/v1/admin/auth/...
│   │       ├── authRoutes.js            routes + per-route config (isPublic, userType, rateLimit)
│   │       ├── authController.js        request handlers (shared by admin AND app routes)
│   │       ├── authHelpers.js           session create/rotate/end, reset links
│   │       ├── auth.helperfunctions.js  processMenu: sidebar builder (old repo name)
│   │       ├── auth.nativequery.js      session+user lookup used on every request
│   │       ├── authSchema.js            request body validation (JSON Schema)
│   │       ├── userSessionModel.js      UserSessions table
│   │       └── passwordResetLinksModel.js  PasswordResetLinks table
│   └── appRoutes/
│       ├── app.routes.js       registers /app-auth
│       └── appAuth/                           → /api/v1/app/app-auth/...
│           ├── authRoutes.js     same handlers with userType "app" + /signup
│           └── authController.js appSignup
scripts/
└── createSuperAdmin.js         npm run create-admin
```

Also changed: `server.js` (rate-limit plugin, auth config check at start, safer error messages,
`.env.development` default), `src/config/models.js` (2 new models + associations + RLS list),
`userModel.js` (email always stored lower-case), seed (dashboard menu permission), `.env.*`,
`package.json` (`bcryptjs`, `@fastify/rate-limit`, `create-admin` script).

---

## 4. Core ideas in plain words

| Term | Meaning here |
|---|---|
| **Authentication** | *Who are you?* Proven by logging in, then by sending the access token. Done by `jwtsecuirty.js`. |
| **Authorization** | *Are you allowed to do this?* The user's role must have the permission. Done by `requirePermission`. |
| **Access token** | Short-lived (15 min) pass sent with every request. |
| **Refresh token** | Long-lived (7 days) pass used **only** to get new tokens when the access token expires. |
| **Session** | One login on one device, a row in `UserSessions`. Both tokens point to it. End the session and both tokens die. |
| **Rotation** | Every refresh gives a **new** refresh token and kills the old one. |
| **Reuse detection** | If a refresh token that was already rotated away shows up again, it was probably stolen, so the session is killed. |

Why two tokens? A stolen access token is only useful for 15 minutes. The refresh token is long-lived but
is sent rarely, to one endpoint, and is single-use.

---

## 5. Tokenisation: how tokens are made and checked

All of it lives in `src/utils/secuirty/Oauth.js`.

### 5.1 The three steps that build a token

```
 STEP 1: PAYLOAD (what the token says)
 ┌─────────────────────────────────────────────────────────────────────┐
 │ access : { sub:"12", sid:"9f1c…uuid", roleId:4, userType:"admin",   │
 │            tokenType:"access", iat, exp, iss:"gl-crown-backend" }   │
 │ refresh: { sub:"12", sid:"9f1c…uuid", tokenType:"refresh",          │
 │            jti:"random-uuid", iat, exp, iss }                       │
 └─────────────────────────────────────────────────────────────────────┘
                     │
 STEP 2: SIGN (JWT, HS256)  → tamper-proof
 ┌─────────────────────────────────────────────────────────────────────┐
 │ header.payload.signature  (signature = HMAC-SHA256(secret, data))   │
 │ access  signed with JWT_ACCESS_SECRET_KEY                           │
 │ refresh signed with JWT_REFRESH_SECRET_KEY  (different secret)      │
 └─────────────────────────────────────────────────────────────────────┘
                     │
 STEP 3: ENCRYPT (AES-256-GCM)  → opaque + tamper-evident
 ┌─────────────────────────────────────────────────────────────────────┐
 │ key = TOKEN_ENCRYPTION_KEY (32 bytes), IV = 12 random bytes / token │
 │ output: base64url(IV) . base64url(authTag) . base64url(ciphertext)  │
 └─────────────────────────────────────────────────────────────────────┘
                     │
                     ▼
   "q3Jx8…Kw.Zp0…7A.Hn2…dQ"   ← what the client receives and sends back
```

| Claim | Meaning | Why it's there |
|---|---|---|
| `sub` | user id | who |
| `sid` | session id (UUID) | ties the token to a `UserSessions` row, so it can be revoked |
| `roleId`, `userType` | role and account kind | convenience. Fresh values are reloaded from the DB on every request anyway |
| `tokenType` | `access` / `refresh` | a refresh token can never be accepted as an access token, and the reverse |
| `jti` (refresh only) | unique id | every refresh token is different, which makes rotation and reuse detection possible |
| `iat`, `exp` | issued at / expires | expiry is enforced by `jwt.verify` |
| `iss` | `gl-crown-backend` | rejects JWTs made for other systems |

**Permissions are not in the token.** They're read from the database on each check, so changing a role's
permissions takes effect immediately instead of after the token expires.

### 5.2 Why sign *and* encrypt?

- **Signing (JWT)** stops forgery. Without the secret nobody can make a valid token, and changing one
  character breaks the signature.
- A plain JWT is only base64. Anyone can paste it into jwt.io and **read** it. **Encryption** makes the
  token opaque: the client can't see the user id, role or session id. The old repo encrypted tokens too
  (AES-CBC with a fixed IV). This version uses **GCM with a random IV per token**, so the same payload
  never produces the same token, and any change to the ciphertext fails decryption.

### 5.3 Checking a token (reverse order)

```
token ─▶ decryptToken()  ── wrong key / altered / garbage ──▶ INVALID (401)
           │
           ▼
         jwt.verify(secret, algorithms:["HS256"], issuer)
           ├─ expired ─────────────────────────────────────────▶ EXPIRED (440)
           ├─ bad signature / wrong secret / wrong issuer ─────▶ INVALID (401)
           ▼
         payload.tokenType === expected?  ── no ──────────────▶ INVALID (401)
           │
           ▼
         { valid: true, payload }  → then the SESSION check (§8)
```

`algorithms: ["HS256"]` is pinned, so an attacker can't send a token that claims `alg: none`.

### 5.4 What is stored in the database

| Secret | Stored as | Why |
|---|---|---|
| Password | bcrypt hash (`$2b$10$…`, cost 10) | slow on purpose, salted, so it can't be reversed in practice |
| Refresh token | **SHA-256 hash** in `UserSessions.refreshTokenHash` | a DB leak doesn't give working tokens |
| Reset-link token | **SHA-256 hash** in `PasswordResetLinks.tokenHash` | same reason |
| Access token | **not stored** | not needed, because it's validated by signature + session check |

Hashes are compared with `crypto.timingSafeEqual` (constant-time).

### 5.5 Secrets

| Env var | Used for | Format |
|---|---|---|
| `JWT_ACCESS_SECRET_KEY` | signing access tokens | ≥ 32 random chars (generated: 96 hex) |
| `JWT_REFRESH_SECRET_KEY` | signing refresh tokens | ≥ 32 random chars, **different** from access |
| `TOKEN_ENCRYPTION_KEY` | AES-256-GCM | exactly 64 hex chars (32 bytes) |

`assertAuthConfig()` runs at startup and **stops the server** if any of these is missing, too short,
`change-me`, or if the two JWT secrets are equal.

Changing a secret logs everybody out, since all existing tokens stop verifying. That's the emergency
"revoke everything" switch.

---

## 6. Sessions

A session = one login on one device. It is the source of truth for "is this user still logged in?".

```
login ──────────▶ [session: isActive=true, refreshTokenHash=H1, expiresAt=+7d]
refresh ────────▶ [same session: refreshTokenHash=H2, expiresAt=+7d again, lastRefreshedAt=now]
refresh (old H1)▶ [isActive=false, endReason=token_reuse]   ← theft suspected
logout ─────────▶ [isActive=false, endReason=logout, sessionEnd=now]
```

Rules:
- **Same device, new login.** The previous session on that `deviceid` ends (`relogin_same_device`).
  Other devices aren't affected.
- **Logout** ends one session. `{ "allDevices": true }` ends all of them.
- **Change password (logged in)** ends every *other* session and keeps the current one.
- **Reset password (forgot flow)** ends *all* sessions.
- **Account deactivated** (`isActive=false` or `status` not `active`) means the next request is refused
  (403). The next refresh ends the session.
- **Expiry:** a session lives while it keeps being refreshed within `REFRESH_TOKEN_EXPIRY` (7 days of
  inactivity ends it).

`endReason` values: `logout`, `logout_all`, `password_changed`, `token_reuse`, `relogin_same_device`, `account_inactive`.

---

## 7. Database tables

Both tables are created automatically by `DB_SYNC=create`. Both are in `APP_TABLES`, so **Row Level
Security** is on, which means Supabase's public REST API can't read them.

### `UserSessions` (`admin/auth/userSessionModel.js`)

| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK | |
| `sessionId` | UUID, **unique** | the `sid` claim inside both tokens |
| `userId` | INTEGER → `Users.id` | `ON DELETE CASCADE` |
| `deviceId` | VARCHAR(255) | `deviceid` request header (random if not sent) |
| `refreshTokenHash` | VARCHAR(64) | SHA-256 of the **current** refresh token |
| `userAgent`, `ipAddress` | VARCHAR | for a future "active devices" screen |
| `sessionStart` | TIMESTAMPTZ | |
| `lastRefreshedAt` | TIMESTAMPTZ | |
| `expiresAt` | TIMESTAMPTZ | moves forward on each refresh |
| `sessionEnd`, `endReason` | | set when the session ends |
| `isActive` | BOOLEAN | |
| `createdAt`, `updatedAt` | | |

Index: `(userId, isActive)`.

### `PasswordResetLinks` (`admin/auth/passwordResetLinksModel.js`)

| Column | Type | Notes |
|---|---|---|
| `id` | INTEGER PK | |
| `userId` | INTEGER → `Users.id` | `ON DELETE CASCADE` |
| `email`, `userType` | | copy for auditing |
| `tokenHash` | VARCHAR(64), **unique** | SHA-256 of the random token in the link |
| `noOfClicks` | INTEGER | max 10 (same as the old repo) |
| `validity` | TIMESTAMPTZ | now + `RESET_LINK_EXPIRY_MINUTES` (30) |
| `usedAt` | TIMESTAMPTZ | set when the password is changed, so the link is single-use |
| `isActive` | BOOLEAN | requesting a new link switches older ones off |

### `Users` columns used by auth

`email` (login id, stored lower-case), `password` (bcrypt), `userType`, `roleId`, `isActive`, `status`,
`passwordChangeTime`, `firstTimeLogin` (returned to the front end so it can force a password change).
`Users.token` / `isToken` from the reference structure are **not used**: sessions replace them.

---

## 8. What happens on every request

`src/utils/secuirty/jwtsecuirty.js` registers one `onRequest` hook for the whole server:

```mermaid
flowchart TD
    A[Request] --> B{/health or /favicon.ico?}
    B -->|yes| B1[answer directly]
    B -->|no| C{route exists?}
    C -->|no| C1[Fastify 404]
    C -->|yes| D{route config.isPublic?}
    D -->|yes| OK[handler]
    D -->|no| E{Authorization: Bearer token?}
    E -->|no| R401[401]
    E -->|yes| F[decrypt + verify access token]
    F -->|expired| R440[440 → client refreshes]
    F -->|invalid| R401
    F -->|valid| G[load session sid + user + role<br/>one SQL query]
    G -->|no active session| R419[419 → login again]
    G --> H{user active & status active?}
    H -->|no| R403[403]
    H -->|yes| I{/admin route needs admin,<br/>/app route needs app}
    I -->|mismatch| R403
    I -->|ok| J[request.user = fresh user + sessionId]
    J --> K{route has preHandler:<br/>requirePermission?}
    K -->|no| OK
    K -->|yes| L{role has ALL listed permissions?}
    L -->|no| R403b[403]
    L -->|yes| OK
```

**Public routes are declared on the route** (`config: { isPublic: true }`), and the hook reads the flag
from the matched route. The old repo compared URL text with `includes()`, which could be bypassed by
adding `?x=/api/v1/admin/auth/admin-login` to any URL (tested in §15: now returns 401).

`request.user` (available in every protected handler):

```js
{ id, firstName, lastName, email, phone, image, userType, roleId, roleName, firstTimeLogin, sessionId }
```
`roleId` is `null` if the role is inactive, so the user has no permissions.

---

## 9. Status codes

| Code | Meaning | Front end should |
|---|---|---|
| **400** | invalid input (schema, weak password, bad/expired reset link) | show the message |
| **401** | missing/invalid token, or wrong email/password | go to login |
| **403** | logged in but not allowed: missing permission, inactive account, wrong audience | show "no access" |
| **409** | signup: email/phone already used | show the message |
| **419** | session ended (logout, revoked, reuse detected, expired) | clear tokens, go to login |
| **429** | too many attempts (rate limit) | wait and retry later |
| **440** | access token expired | call **refresh-token**, then retry the original request |

419 and 440 are the same non-standard codes the old backend used, so existing front-end interceptors
keep working.

Response envelope (from `commonUtil.apiResponse`):
```json
{ "result": { "type": "SUCCESS", "success": true, "code": 200, "msg": "Login successful", "data": { } } }
```
Errors raised by the auth hook use the flat form `{ "type": "ERROR", "success": false, "code": 401, "msg": "..." }`.

---

## 10. Endpoints

Base: `{BASEPATH}` = `/api/v1`.

### Admin: `/api/v1/admin/auth`

| Method | Path | Auth | Rate limit (per IP / 15 min) | Body / query |
|---|---|---|---|---|
| POST | `/admin-login` | public | 10 (`AUTH_LOGIN_RATE_LIMIT`) | `{ email, password }` |
| POST | `/refresh-token` | public (refresh token in body) | 30 | `{ refreshToken }` |
| GET | `/check-session` | access token | none | none |
| POST | `/logout` | access token | none | `{ allDevices?: boolean }` |
| POST | `/change-password` | access token | 10 | `{ currentPassword, newPassword }` |
| POST | `/forgot-password` | public | 5 | `{ email }` |
| GET | `/check-password-link` | public | 30 | `?token=` |
| POST | `/update-pwd` | public | 10 | `{ token, password }` |

### App: `/api/v1/app/app-auth`

Same endpoints and handlers (with `app-login` instead of `admin-login`), plus:

| Method | Path | Auth | Rate limit | Body |
|---|---|---|---|---|
| POST | `/signup` | public | 5 | `{ firstName, lastName?, email, phone?, password }` |
| GET | `/google-config` | public | global | none → `{ enabled, clientId, loadFailedMessage }` (shop portal Google sign-in) |
| POST | `/google` | public | 10 / min | `{ idToken }` → same body as `/app-login` (201 when the account was just created, see §11.7) |

Admin routes only accept admin accounts and app routes only app accounts, for login, refresh, reset
**and** tokens.

### Optional header
`deviceid: <stable id per browser/phone>`. Lets re-login on the same device replace its old session
(same header the old repo used). If omitted, every login is its own session.

### Example: login

```http
POST /api/v1/admin/auth/admin-login
Content-Type: application/json
deviceid: chrome-6f2a

{ "email": "admin@company.com", "password": "Str0ng@Pass" }
```
```json
{
  "result": {
    "type": "SUCCESS", "success": true, "code": 200, "msg": "Login successful",
    "data": {
      "accessToken": "q3Jx8…Kw.Zp0…7A.Hn2…dQ",
      "refreshToken": "u81…Qa.Lm3…0w.Px9…eE",
      "tokenType": "Bearer",
      "accessTokenExpiresIn": "15m",
      "refreshTokenExpiresIn": "7d",
      "sessionId": "9f1c2a4e-…",
      "user": {
        "id": 12, "firstName": "Ali", "lastName": "Khan", "email": "admin@company.com",
        "phone": null, "image": null, "userType": "admin",
        "roleId": 4, "roleName": "Admin", "firstTimeLogin": false
      },
      "permissions": ["dashboard.view", "permissions.view", "roles.view", "users.create", "users.update", "users.view"],
      "processMenu": [
        { "id": 11, "name": "Dashboard", "child": false, "routeKey": "dashboard", "href": "/dashboard", "childs": [] }
      ]
    }
  }
}
```
`refresh-token` returns the same shape. `check-session` returns `user`, `sessionId`, `permissions`,
`processMenu` (no tokens).

---

## 11. Flows step by step

### 11.1 Login
```mermaid
sequenceDiagram
    participant C as Client
    participant API as admin-login
    participant DB as Supabase
    C->>API: email + password (+ deviceid)
    API->>DB: User (withSecrets) where email, userType=admin
    alt not found
        API->>API: bcrypt compare against dummy hash (same timing)
        API-->>C: 401 Invalid email or password
    end
    API->>API: bcrypt.compare(password, hash)
    API-->>C: 401 same message if wrong
    API->>API: isActive && status = active? else 403
    API->>DB: end old session on this deviceid
    API->>API: sid = uuid, sign + encrypt access & refresh tokens
    API->>DB: INSERT UserSessions (sid, sha256(refresh), expiresAt)
    API->>DB: permissions of role
    API-->>C: tokens + user + permissions + processMenu
```

### 11.2 Refresh (rotation + reuse detection)
```mermaid
sequenceDiagram
    participant C as Client
    participant API as refresh-token
    participant DB as Supabase
    C->>API: { refreshToken: R1 }
    API->>API: decrypt + verify (refresh secret, not expired, tokenType=refresh)
    API->>DB: SELECT session sid FOR UPDATE (active, not expired)
    alt sha256(R1) != stored hash
        API->>DB: session.isActive = false (token_reuse)
        API-->>C: 419
    end
    API->>DB: user still active and right userType?
    API->>API: new access A2 + new refresh R2 (same sid)
    API->>DB: refreshTokenHash = sha256(R2), expiresAt = +7d
    API-->>C: A2 + R2 (+ user, permissions, menu)
```
`FOR UPDATE` locks the session row, so two refresh calls arriving together are processed one after the
other. The second one sees the rotated hash and fails instead of creating two valid tokens.

### 11.3 Logout
`POST /logout` with the access token sets `UserSessions.isActive = false`. The next request with that
access **or** refresh token gets **419**, even though the JWT hasn't expired, because the hook checks the
session every time.

### 11.4 Change password (logged in)
Verify the current password, check strength, require a different password, save the new hash, set
`passwordChangeTime` and `firstTimeLogin = false`, **end all other sessions**, and keep this one.

### 11.5 Forgot / reset password
```
1. POST /forgot-password { email }
     → always: 200 "If an account exists for this email, a password reset link has been sent"
     → if the account exists & is active:
         token = 32 random bytes (base64url) ; store sha256(token), validity = +30 min
         older active links of this user → isActive = false
         link = {UI_BASE_URL}/change-password?token=<token>
         sendPasswordResetEmail(): no email provider yet, so it's printed to the server console
         (non-production only). It is NEVER returned in the response.
2. Front-end page opens with ?token=… → GET /check-password-link?token=…  (200 valid / 400 invalid;
   counts a click, max 10)
3. POST /update-pwd { token, password }
     → link valid + unused + unexpired, strong password
     → set new hash, passwordChangeTime, link.usedAt (single use), END ALL SESSIONS
4. User logs in with the new password.
```

### 11.6 App signup
`POST /app/app-auth/signup` validates the body and password strength, requires email/phone to be unused
(409 otherwise), and gets the **User** role (looked up by **name**, never a hard-coded id). It creates the
user (`userType: "app"`, `status: "active"`), creates a session, and returns **201** with the same body
as login.

### 11.7 Sign in with Google (shop portal only)
The **shop portal** has Google sign-in; the admin console signs in with email + password only.
Setting: `GOOGLE_PORTAL_CLIENT_ID` (empty = off). Checker: `portalGoogle` in `appAuth/customerAuthHelpers.js`,
built with `googleSignIn(envName)` from `utils/secuirty/googleAuth.js`.

```
1. Portal loads GET /app/app-auth/google-config → enabled: false → no Google button
2. Google's button → popup → Google gives the page an ID token for GOOGLE_PORTAL_CLIENT_ID
3. POST /app/app-auth/google { idToken } → verified: Google signature, expiry, issuer,
   audience = GOOGLE_PORTAL_CLIENT_ID, email_verified
4. Customer linked to this Google account → that customer; else same email → linked (never a
   disabled account); else a new customer with no password (201) → normal customer session
```
Failures: 503 off · 401 token invalid · 403 email not verified or account disabled · 409 the account is
linked to a different Google account. A customer with no password gets `NO_PASSWORD_SET` on app-login /
change-password and can create one with forgot-password.

### 11.8 Dashboard menu (`isRender` + `isRoot`)
`auth.helperfunctions.js → processMenu()` builds the sidebar from the role's permissions:
- only rows with `permType = "menu"` **and** `isRender = true`
- `isRoot = true` becomes a top-level link with no children (`child: false`, `href: "/<routeKey>"`)
- `isRoot = false` becomes a child under a group named by `parentElement`
- sorted by `displayPos`

Seeded menu row:

| name | permType | isRender | isRoot | parentElement | routeKey | displayPos | granted to |
|---|---|---|---|---|---|---|---|
| `dashboard.view` | menu | **true** | **true** | Dashboard | dashboard | 1 | Super Admin, Admin |

So every admin login already returns
`processMenu: [{ name: "Dashboard", child: false, href: "/dashboard", childs: [] }]`.
The dashboard task adds `admin/dashboard/` routes guarded with `requirePermission(PERMISSIONS.DASHBOARD_VIEW)`.

---

## 12. Permissions on routes (RBAC guard)

```js
import { requirePermission } from "../../../utils/secuirty/permissionGuard.js";
import { PERMISSIONS } from "../../../utils/constants/rbacConstants.js";

fastify.get("/get",          { preHandler: requirePermission(PERMISSIONS.USERS_VIEW) },   getUsers);
fastify.delete("/delete/:id", { preHandler: requirePermission(PERMISSIONS.USERS_DELETE) }, deleteUser);
// several = ALL required
fastify.post("/assign",       { preHandler: requirePermission(PERMISSIONS.ROLES_UPDATE, PERMISSIONS.PERMISSIONS_ASSIGN) }, assign);
```

- Runs **after** the auth hook (needs `request.user`).
- Checks the DB: active role + active permission + grant exists (`hasPermission`).
- Missing permission → **403** `You don't have permission to perform this action`.
- Matches by permission **name**, not by URL text (the old repo matched `p.action LIKE '%<url>%'`, which
  was fragile and open to SQL injection).

Current grants:

| Permission | Super Admin | Admin | User (app) |
|---|---|---|---|
| dashboard.view (menu) | ✅ | ✅ | |
| users.view / create / update | ✅ | ✅ | |
| users.delete | ✅ | | |
| roles.view | ✅ | ✅ | |
| roles.create / update / delete | ✅ | | |
| permissions.view | ✅ | ✅ | |
| permissions.assign | ✅ | | |

---

## 13. Front-end integration guide

1. **Login:** store `accessToken` and `refreshToken` (memory or secure storage; avoid `localStorage` if
   possible). Store `permissions` and `processMenu` for the UI. Send a stable `deviceid` header.
2. **Every API call:** `Authorization: Bearer <accessToken>`.
3. **Interceptor:**
   ```
   on 440 → POST refresh-token { refreshToken }
              success → save BOTH new tokens → retry the original request once
              failure (419/401/403) → clear tokens → login page
   on 419 / 401 → clear tokens → login page
   on 403 → "You don't have access"
   ```
   If several requests fail with 440 at the same time, call refresh **once** and let the others wait for
   it. Two parallel refreshes with the same refresh token count as **reuse** and end the session.
4. **Page reload:** `GET check-session` to restore user, permissions and menu.
5. **Showing UI by permission:** `permissions.includes("users.create")`. This is only cosmetic. The
   server enforces it again.
6. **`user.firstTimeLogin === true`:** redirect to the change-password screen.
7. **Reset page:** read `token` from the URL → `check-password-link` → form → `update-pwd`.

---

## 14. Security: what changed from the old repo

| Old GL-Crown-Backend | Risk | This module |
|---|---|---|
| Hard-coded master password in `adminLogin` (`if (password !== "Hammad@glClown1")`) | anyone with the string logs in as any admin | **removed**: every login checks bcrypt |
| Reset link = base64 of `{linkId, userId, email}`, sequential `linkId`, link returned in API response | account takeover by knowing an email | 256-bit random token, only its hash stored, never returned in the response |
| Public routes matched with `url.includes(route)` | auth bypass via query string | `config.isPublic` on the matched route |
| SQL built with `${value}` in the permission check | SQL injection | parameterised `replacements` |
| AES-256-CBC with a **fixed IV** from env | same input → same ciphertext, no tamper check | AES-256-GCM, random IV per token, auth tag |
| Refresh accepted the old access token, issued tokens indefinitely | stolen token = permanent access | separate refresh token, rotation, reuse detection, session expiry |
| Different messages for "user not found" vs "wrong password" | reveals which emails exist | one message + equal timing |
| Rate limiter commented out | password guessing | per-IP limits on all public auth routes |
| Token secrets could be missing | crash or insecure at runtime | `assertAuthConfig()` at startup |
| 500 errors returned raw error objects | leaks internals | generic message in production |

**Action for the old repo:** if it's still running anywhere, remove the master password, fix the reset
links and the `includes()` check there too.

---

## 15. Testing performed

Run on 2026-12-03 against the live Supabase database, with a test server on port 3061. All test
accounts were deleted afterwards (`Users`, `UserSessions`, `PasswordResetLinks` are back to 0 rows).

**63 / 63 checks passed:**

| Area | Checks |
|---|---|
| Login | wrong password 401 · unknown email gets the same 401 message · invalid body 400 · extra field 400 · case-insensitive email · two different opaque tokens · no secrets in response · Admin permissions correct · Dashboard root menu item · Super Admin gets all 11 permissions |
| Token checks | valid 200 · missing 401 · garbage 401 · tampered 401 · refresh-as-access 401 · old `?x=` bypass 401 · expired 440 · wrong-secret forgery 401 |
| Refresh | new pair · menu included · new token works · **old refresh reused gives 419 and kills the session** |
| Logout | 419 right after logout (access and refresh) · other device unaffected · same-device re-login replaces session · logout all devices |
| App / audience | signup weak 400 · signup 201 · role User, no admin menu · duplicate 409 · app user on admin-login 401 · app token on admin route 403 · admin token on app route 403 · admin refresh on app route 403 |
| Change password | wrong current 400 · same 400 · success · current device kept · other devices 419 · old password rejected |
| Reset | generic message for both known and unknown email · link not in response · link printed in dev console · check link 200 · modified 400 · weak password 400 · update 200 · second use 400 · all sessions ended · login with new password |
| Guard | Admin `dashboard.view` 200 · Admin `users.delete` 403 · two required permissions 403 · Super Admin `users.delete` 200 |
| Rate limit | 6th forgot-password in 15 min gives 429 |

Also verified: RLS enabled on `UserSessions` and `PasswordResetLinks` · all 12 stored refresh tokens were
64-char hashes · every `endReason` recorded correctly · 0 server errors (5xx) · `create-admin` refuses
duplicate email, weak password and non-admin role.

---

## 16. Configuration

| Variable | Default | Purpose |
|---|---|---|
| `JWT_ACCESS_SECRET_KEY` | none (required) | access token signing secret |
| `JWT_REFRESH_SECRET_KEY` | none (required) | refresh token signing secret (different) |
| `TOKEN_ENCRYPTION_KEY` | none (required) | 64 hex chars, AES-256 key |
| `ACCESS_TOKEN_EXPIRY` | `15m` | `900`, `15m`, `12h`, `7d` formats |
| `REFRESH_TOKEN_EXPIRY` | `7d` | also the session's inactivity lifetime |
| `RESET_LINK_EXPIRY_MINUTES` | `30` | |
| `UI_BASE_URL` | `http://localhost:3000` | base of the reset link |
| `AUTH_LOGIN_RATE_LIMIT` | `10` | login attempts per IP per 15 min (raise only for automated tests) |
| `GOOGLE_PORTAL_CLIENT_ID` | empty (off) | shop portal's Google OAuth Web client id; origin = the portal (§11.7) |
| `TRUST_PROXY` | `false` | set `true` behind nginx/Render/etc. so rate limits see the real client IP |

Generate secrets:
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"   # JWT secrets
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # TOKEN_ENCRYPTION_KEY
```
`.env.development` already has freshly generated values. **Use different values in staging/production.**

### Create the first admin
```bash
npm run create-admin -- --email you@company.com --password "Str0ng@Pass" --firstName Ali --lastName Khan
# optional: --role "Admin"   (default "Super Admin"; must be an admin-type role)
```
It runs the normal DB startup (tables, RLS, seed) first, so it works on an empty database. It refuses an
existing email, a weak password, or a non-admin role.

---

## 17. Not included yet / next steps

| Item | Notes |
|---|---|
| **Dashboard** (next task) | `admin/dashboard/` feature, routes guarded by `dashboard.view`. The menu entry is already returned at login |
| Email provider | `sendPasswordResetEmail()` in `authHelpers.js` is the single place to plug in Brevo/SendGrid (old repo used Brevo) |
| Email verification on signup | signup sets `status: "active"`. With email, use `pending` + verification link (same pattern as reset links) |
| OTP / 2FA | old repo had OTP (disabled in its login). Can be added as a step between password check and `createSession` |
| Account lockout | per-IP rate limit exists. A per-account failed-attempt counter needs a new column (`DB_SYNC=alter` or SQL) |
| Audit logs | old repo's `generateAuditLogs`. Add an `AuditLogs` table and call it in the controllers |
| Session cleanup | ended/expired `UserSessions` rows accumulate. A periodic `DELETE ... WHERE "isActive" = false AND "updatedAt" < now() - interval '30 days'` |
| Rate-limit store | in-memory per server process. With several instances, use a Redis store |

---

## 18. Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Server stops: `Auth configuration invalid` | a secret is missing, too short or `change-me`, or both JWT secrets are equal. See §16 |
| Every request 401 after changing `.env` | the secrets changed, so old tokens are invalid. Log in again |
| 440 on every call | access token expired. Call refresh-token. Check the client clock isn't far off |
| Refresh gives 419 right after login | two refresh calls ran in parallel (reuse detection). Serialise refresh in the client |
| 403 `This account cannot access this API` | admin token on `/app/...` or app token on `/admin/...` |
| 429 | rate limit hit. Wait 15 minutes, or for tests raise `AUTH_LOGIN_RATE_LIMIT` |
| No reset email | no provider yet. In development, look in the **server console** for `[DEV] Password reset link` |
| `EADDRINUSE :3050` | another server (e.g. `npm run start-dev`/nodemon) already runs. Use it or set another `PORT` |
| Menu empty at login | the role has no `menu` permissions with `isRender = true` |

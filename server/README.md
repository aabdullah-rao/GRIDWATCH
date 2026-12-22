# GRIDWATCH database setup

Run all commands from the server directory. Use Node.js 24.11+ (tested on
24.21) and npm. Install the locked dependencies with `npm ci`.

1. Use an existing PostgreSQL development database and login. The local
   development database is `gridwatch`. Use a role with permission to
   connect and, when migrations are approved, create objects in the target schema.
2. If .env is missing, copy .env.example to .env. Keep .env private.
   Set DB_HOST, DB_PORT, DB_NAME, DB_USER and DB_PASSWORD for your local
   database. Keep NODE_ENV, PORT and FRONTEND_URL configured for the API.
3. Configure JWT settings as described in [Login API](#login-api).
   Run `npm start` or `npm run dev`. Express starts after PostgreSQL connects.
   Request `GET /api/health` on the configured port and check for HTTP 200
   with `data.database` equal to `connected`. Use Ctrl+C to stop.

## Database layout

The API and migration CLI use src/config/data-source.js and the same
environment settings. Automatic synchronization, schema dropping, extension
installation and startup migrations are disabled.

- src/database/entities/ holds JavaScript ES modules exporting TypeORM
  EntitySchema instances. Use filenames ending in .entity.js.
- src/database/migrations/ holds timestamped JavaScript ES module migrations.
- src/database/seeds/ contains manually invoked seeders. Nothing runs automatically.

## Migration commands

These examples are for future schema work. Confirm the target database first.
Even showing migration status can create the typeorm_migrations tracking table.
For a CLI check without database changes, append --help after the npm separator,
for example `npm run migration:show -- --help`.

| Command | Effect |
| --- | --- |
| `npm run migration:create -- src/database/migrations/ChangeName` | Create an empty migration for manual editing. |
| `npm run migration:generate -- src/database/migrations/ChangeName` | Compare entities with the configured database and generate a migration if differences exist. |
| `npm run migration:show` | List applied and pending migrations. |
| `npm run migration:run` | Apply all pending migrations. |
| `npm run migration:revert` | Execute the latest applied migration's down method. |

Choose create or generate for each change. Replace ChangeName with a descriptive
name without an extension. Review both up and down methods for data loss and
test on an isolated database before applying to a shared database. Keep
migration files in version control. Reverting can delete data.

## Role seeding

Run commands from server with Node.js 24.11+ and the identity migration applied.
Only after approval, confirm DB_NAME points to the intended database and run
`npm run seed:roles`. This command **persists** the six approved roles on the
configured database. It prints inserted and already-existing names separately.
PostgreSQL assigns IDs. Conflicts on role_name leave the entire existing row
unchanged. No accounts, permissions or mappings are seeded.

## Disposable database tests

See the [outage and crew database contract](OUTAGE_CREW_DATABASE.md) for migration 7,
legacy diagnosis checks, versioned updates, workflow rules and rollback risks.

From `server`, run `npm run test:database` sequentially after applying all seven
migrations to a dedicated `gridwatch_migration_test`. Verify the configured host
first. The six existing integrity suites override the database name. Avoid
simultaneous runs against the same database.

The seventh suite starts a separate disposable PostgreSQL cluster. It requires
`initdb` and `pg_ctl` on PATH and permission to start a local server. To run
only that suite, use `node --test test/workflow.database.test.js`.
See [database verification](OUTAGE_CREW_DATABASE.md#15-database-verification)
for isolation, cleanup and full backend test instructions.

The identity tests run the role seeder twice. The infrastructure tests cover
scoped uniqueness, foreign keys, numeric boundaries, defaults and precision.
Both use savepoints, roll back test rows and verify the original row counts.
PostgreSQL identity sequences can advance even after rollback.

## Asset zone and feeder consistency

The independent foreign keys only verify that the zone and feeder exist.
When feeder_id is supplied, the service layer must check that the feeder belongs
to the asset's zone on create and update. Reassigning a feeder to another zone
must also account for assets already linked to it.

## Fictional Islamabad demonstration data

All 19 records below are simulated demonstration data. The names, codes,
locations, assignments and ratings do not describe real infrastructure.

From server, after approval, confirm the configured database and ensure both
migrations are applied. Run `npm run seed:infrastructure` to **persist** the
dataset in one transaction. There is no automatic seeding or dry run.
The command reports inserted and existing counts by table. It uses area code,
area plus zone code, zone plus feeder code, type code and asset tag as keys.
Matching rows keep their IDs. A conflict on a supplied field or unique key
rolls back the operation. Review the conflict before retrying. No records are
updated or deleted. PostgreSQL sequences may advance on reruns.

| Area code and name | Zone code and name | Feeder code and name |
| --- | --- | --- |
| D-ISB-N Islamabad North Gardens | N1 Margalla Grove | F1 Pine Walk |
| D-ISB-N Islamabad North Gardens | N2 Daman Orchard | F1 Cedar Lane |
| D-ISB-S Islamabad South Meadows | S1 Rawal Vista | F1 Lake Crescent |
| D-ISB-S Islamabad South Meadows | S2 Korang Greens | F1 Willow Court |

All areas, zones and feeders are active. F1 identifies a separate feeder in
each zone. The three types are D-TX (Transformer), D-UP (Utility Pole) and
D-CB (Circuit Breaker). Area and type descriptions and default maintenance
intervals are null on new rows.

| Tag | Asset name | Type | Zone | Feeder | Location | Rating |
| --- | --- | --- | --- | --- | --- | --- |
| D-ISB-01 | Pine Transformer | D-TX | N1 | F1 | Pine Walk plaza | 250.00 kVA |
| D-ISB-02 | Cedar Pole | D-UP | N2 | F1 | Cedar Lane bend | None |
| D-ISB-03 | Lake Breaker | D-CB | S1 | F1 | Lake Crescent kiosk | 630.00 A |
| D-ISB-04 | Willow Transformer | D-TX | S2 | F1 | Willow Court market | 400.00 kVA |
| D-ISB-05 | Grove Breaker | D-CB | N1 | F1 | Margalla Grove arcade | 1250.00 A |
| D-ISB-06 | Vista Spare Pole | D-UP | S1 | None | Rawal Vista yard | None |

All assets start active. None means SQL NULL. Creator, condition score and
label, installation date, notes and archive time are null on new assets.
PostgreSQL generates identifiers and creation/update timestamps.

## Login API

From the repository root, run these PowerShell commands with a configured local
PostgreSQL connection and existing migrated schema. The development database
is `gridwatch`. These commands use a fresh, process-only signing key without
printing it or writing to .env. Restarting with a new key invalidates old cookies.

```powershell
Set-Location server
npm ci
$env:JWT_SECRET = node -p "require('node:crypto').randomBytes(32).toString('hex')"
$env:JWT_ISSUER = 'gridwatch-api'
$env:JWT_AUDIENCE = 'gridwatch-web'
$env:FRONTEND_URL = 'http://localhost:5173'
try { npm start } finally { Remove-Item Env:JWT_SECRET }
```

For deployment use a secret manager to inject 32 cryptographically random
bytes encoded as 64 hex characters. Never use a password or a sample value.
The API checks key format and rejects obvious repetition. Only secure generation
can establish entropy. JWT_SECRET, JWT_ISSUER and JWT_AUDIENCE are required
at API startup. Migration commands do not need them. Token verification pins
HS256, issuer, audience and the 15-minute lifetime. The subject is a string
user ID. Role and permission data are absent from the token. The permissions
array is a UI hint. Future authorization must check current database mappings.

### Request and response

POST http://localhost:5000/api/auth/login with these headers and a JSON object
containing string fields `email` and `password`. The optional `role_name` field
is a login-page selection and, when supplied, must exactly match the active
account's database role. It never grants or changes permissions. Existing
clients may omit it. Use an existing active account.
The password must be nonblank and at most 1024 UTF-8 bytes. Whitespace is preserved.

```http
Content-Type: application/json
Origin: http://localhost:5173
X-GridWatch-Request: 1
```

Browser example from the configured frontend. The browser sets Origin and
handles Set-Cookie. Keep credentials out of URLs, console output and storage.

```js
const response = await fetch('http://localhost:5000/api/auth/login', {
  method: 'POST',
  credentials: 'include',
  headers: { 'Content-Type': 'application/json', 'X-GridWatch-Request': '1' },
  body: JSON.stringify({ email, password, role_name: selectedRole }),
});
const result = await response.json();
```

In Postman use POST with the URL and all three headers above. Select Body,
raw, JSON and use private local variables for the values below. Keep the
cookie jar enabled. Do not export credentials or cookies.

```json
{ "email": "{{email}}", "password": "{{password}}", "role_name": "{{role_name}}" }
```

HTTP 200 example for a role without permission mappings

```json
{
  "success": true,
  "message": "Login successful.",
  "data": {
    "user": {
      "user_id": "42",
      "full_name": "Example User",
      "email": "user@example.test",
      "role": { "role_id": "2", "role_name": "Dispatcher" },
      "permissions": []
    }
  }
}
```

Permissions contain only mapped permission keys, sorted by key. Responses use
Cache-Control no-store. Errors have success false, a message and null data.
HTTP 400 covers malformed input or non-JSON content, 401 covers all credential
and account failures, 403 covers missing or incorrect origin or custom header,
413 covers bodies above 16 KiB, 429 indicates throttling and 500 is a generic
server error.

The host-only gridwatch_access cookie uses HttpOnly, SameSite=Lax, Path=/api
and Max-Age=900. Production requires HTTPS and sets Secure. Deploy the frontend
and API on the same site and scheme. Use localhost consistently during development.
FRONTEND_URL must be one exact origin including any nondefault port, without
a trailing slash, path or wildcard. Cross-site deployments are unsupported.
Configure proxy and application logs to exclude request bodies, cookies and tokens.

LOGIN_RATE_LIMIT defaults to 10 attempts per LOGIN_WINDOW_SECONDS (900 by
default) per client IP in each API process. All attempts passing the request
header checks count. Restarting clears counters. Express ignores forwarded
client addresses. Behind a proxy clients may share a limit. Configure trusted
proxy addresses and a shared limiter store before scaling across processes.

### Authentication tests

From server, with all seven migrations already applied to gridwatch_migration_test,
run the following command. Database tests check the target before fixture writes,
roll back and check for leftover rows. No permanent test account is created.

```powershell
node --test --test-concurrency=1 test/auth.test.js test/auth.database.test.js test/jwt.test.js test/login.database.test.js test/session.test.js
```

## Current session and logout

### GET /api/auth/me

Send the gridwatch_access cookie from login. No request body, user ID or
Authorization header is needed. The server verifies the cookie, reads the
current account, role and sorted permission keys from PostgreSQL and returns
HTTP 200 with the same data.user fields as login. This read does not change
last_login_at, issue a cookie or extend the session.

```json
{
  "success": true,
  "message": "Current user retrieved.",
  "data": {
    "user": {
      "user_id": "42",
      "full_name": "Example User",
      "email": "user@example.test",
      "role": { "role_id": "2", "role_name": "Dispatcher" },
      "permissions": []
    }
  }
}
```

Missing or invalid cookies, expired tokens, missing accounts and accounts that
are inactive, locked, disabled or archived all return HTTP 401.

```json
{ "success": false, "message": "Authentication required.", "data": null }
```

Database failures return a generic HTTP 500. Both session endpoints use
Cache-Control no-store. Treat a 401 as signed out and a 500 as a server error.

### POST /api/auth/logout

Send JSON `{}` with the same trusted headers as login. Origin must match
FRONTEND_URL exactly. The browser supplies it automatically.

```http
Origin: http://localhost:5173
Content-Type: application/json
X-GridWatch-Request: 1
```

HTTP 200 clears the host-only gridwatch_access cookie on /api with HttpOnly,
SameSite=Lax and Secure in production. Repeating the request succeeds even
if the cookie is missing, malformed or expired. A missing or incorrect Origin
or custom header returns 403. Non-JSON content or malformed JSON returns 400.

```json
{ "success": true, "message": "Logout successful.", "data": null }
```

Clearing the cookie ends the browser session. It does not revoke a copied
stateless JWT. A copy can still authenticate until its original 15-minute
expiration if the database account remains eligible.

### Axios and Postman

Use withCredentials for login, session reads and logout across frontend and
API origins. Keep both on the same site as described above.

```js
const api = axios.create({ baseURL: 'http://localhost:5000/api', withCredentials: true });
const options = { headers: { 'Content-Type': 'application/json', 'X-GridWatch-Request': '1' } };
await api.post('/auth/login', { email, password }, options);
const { data } = await api.get('/auth/me');
await api.post('/auth/logout', {}, options);
```

In Postman keep the cookie jar enabled and use the same host throughout.

1. Log in using the POST instructions above and an existing active account.
2. GET http://localhost:5000/api/auth/me and compare data.user with login.
3. POST http://localhost:5000/api/auth/logout with all three headers and
   raw JSON `{}`. Check that the cookie jar removes gridwatch_access.
4. Repeat logout for another 200. GET /api/auth/me should now return 401.
   Omit X-GridWatch-Request on logout to confirm 403.

### Server middleware

Import the default export from src/middleware/auth.middleware.js and place
it before a route handler, as in `router.get('/me', authenticate, me)`.
Read the safe profile from req.user. Authenticate checks account eligibility.
It does not enforce permissions. For cookie-authenticated writes also apply
trustedRequest and a JSON parser. Logout deliberately skips authenticate so
expired sessions can still clear the browser cookie.

## Phase 4 permission integration

The proposed baseline in `src/config/permissions.js` contains 47 exact keys
and 83 role grants. Each key uses resource.action. The resource is also the
permission module. The table lists grants only. There is no Administrator
wildcard and no implied access to other actions on the same resource.

| Permission key | Consumer-Service Agent | Dispatcher | Field Technician | Supervisor | Maintenance Planner | Administrator |
|---|---|---|---|---|---|---|
| service_areas.read | Yes | Yes | Yes | Yes | Yes | Yes |
| service_areas.create | - | - | - | - | - | Yes |
| service_areas.update | - | - | - | - | - | Yes |
| service_areas.archive | - | - | - | - | - | Yes |
| assets.read | Yes | Yes | Yes | Yes | Yes | Yes |
| assets.create | - | - | - | - | Yes | Yes |
| assets.update | - | - | - | - | Yes | Yes |
| assets.archive | - | - | - | - | Yes | Yes |
| users.read | - | - | - | - | - | Yes |
| users.create | - | - | - | - | - | Yes |
| users.update | - | - | - | - | - | Yes |
| users.assign_role | - | - | - | - | - | Yes |
| outages.read | Yes | Yes | Yes | Yes | - | Yes |
| outages.create | Yes | - | - | - | - | - |
| outages.submit_report | Yes | - | - | - | - | - |
| outages.classify | - | Yes | - | - | - | - |
| outages.update_priority_severity | - | Yes | - | - | - | - |
| outages.associate_affected_resources | Yes | Yes | - | - | - | - |
| outages.cancel | - | Yes | - | Yes | - | - |
| outages.assign_crew | - | Yes | - | - | - | - |
| outages.diagnose | - | - | Yes | - | - | - |
| outages.repair | - | - | Yes | - | - | - |
| outages.submit_restoration | - | - | Yes | - | - | - |
| outages.approve_restoration | - | - | - | Yes | - | - |
| outages.reject_restoration | - | - | - | Yes | - | - |
| outages.close | - | - | - | Yes | - | - |
| assignments.read | - | Yes | Yes | Yes | Yes | Yes |
| assignments.accept | - | - | Yes | - | - | - |
| assignments.reject | - | - | Yes | - | - | - |
| assignments.withdraw | - | Yes | - | - | - | - |
| crews.read | - | Yes | - | Yes | Yes | Yes |
| crews.create | - | - | - | - | - | Yes |
| crews.update | - | - | - | - | - | Yes |
| crews.deactivate | - | - | - | - | - | Yes |
| crews.manage_members | - | - | - | - | - | Yes |
| crews.assign_leader | - | - | - | - | - | Yes |
| inspections.read | - | - | Yes | Yes | Yes | - |
| inspections.schedule | - | - | - | - | Yes | - |
| inspections.perform | - | - | Yes | - | - | - |
| work_orders.read | - | - | Yes | Yes | Yes | - |
| work_orders.create | - | - | - | - | Yes | - |
| work_orders.update | - | - | - | - | Yes | - |
| work_orders.progress | - | - | Yes | - | - | - |
| work_orders.complete | - | - | Yes | - | - | - |
| maintenance_plans.read | - | Yes | Yes | Yes | Yes | Yes |
| maintenance_plans.create | - | - | - | - | Yes | Yes |
| maintenance_plans.update | - | - | - | - | Yes | Yes |

### Proposed outage permissions

Compared with the 31-key, 62-grant baseline, an approved upgrade adds three
permissions and four grants. Consumer-Service Agent and Dispatcher now have
6 and 12 grants respectively. With inspections, Field Technician, Supervisor and
Maintenance Planner have 15, 12 and 15 grants respectively. Administrator has 23.

Report submission and priority/severity updates require their own exact keys.
Creation and classification do not imply these actions. Before associating
affected resources, check access to the specific outage and each resource,
their service-area scope and whether the current workflow state permits the
association. These record-level and workflow checks remain pending.

Do not seed gridwatch with this proposal until final team approval.

### Manual seeding

After team approval, verify the database target and applied identity migration
before running `npm run seed:permissions` from server. The command uses the
configured database, which defaults to gridwatch. It never runs at startup.
It calls the role seeder in the same transaction, resolves exact names and keys,
and reports inserted role, permission and mapping counts. A conflicting module
or description aborts the transaction and reports affected keys. Review the
metadata with the team before retrying. No metadata or existing grants are
overwritten. Repeating the command restores missing baseline grants, including
manually removed ones. Agree on baseline changes before rerunning it.
Removing a grant from the catalog does not revoke an existing database mapping.

### Route examples for Naqeeb and Hadia

Use static server-defined keys. Always place authenticate before requirePermission.
The gate uses req.user.permissions from PostgreSQL. Missing authentication returns
401. A missing, malformed or unknown permission returns HTTP 403 with
`{"success":false,"message":"Permission denied.","data":null}`.
Cookie-authenticated writes also require trustedRequest, the exact trusted Origin,
X-GridWatch-Request set to 1 and a JSON body. The examples assume JSON parsing
is configured. Scoped handlers below are illustrative and must enforce the
business checks before integration.

```js
import authenticate from '../middleware/auth.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';

// Naqeeb, service-area router
router.get('/', authenticate, requirePermission('service_areas.read'), listScopedAreas);
router.patch('/:id', trustedRequest, authenticate,
  requirePermission('service_areas.update'), updateScopedArea);

// Hadia, outage router
router.post('/:id/diagnosis', trustedRequest, authenticate,
  requirePermission('outages.diagnose'), diagnoseAssignedOutage);
```

### Scope decisions awaiting team approval

- Action permission answers whether the user may perform that kind of operation.
  Record access must separately limit both list queries and individual IDs.
- Define relevant service areas, outage visibility, assignment history, crew
  membership for each role. See Preventive maintenance for approved plan scopes. Until approved, deny
  access outside verified scope. Derive actors from req.user.user_id.
- For technician work verify the current assignment and crew membership against
  the target outage. For acceptance or rejection verify the assigned recipient.
- For cancellation, withdrawal, repair, review and closure verify eligible
  statuses and transitions in the write transaction. Agree on reviewer scope,
  separation of duties and any overrides before enabling those operations.
- No limited planner outage access, technician crew browsing, cross-area
  exceptions or administrative workflow overrides are inferred. Changes to
  these grants need explicit team approval.

Run all authentication and permission tests from server against the migrated
disposable database. The tests call the seeder inside a rolled-back transaction.

```powershell
node --test --test-concurrency=1 test/auth.test.js test/auth.database.test.js test/jwt.test.js test/login.database.test.js test/session.test.js test/permissions.test.js test/permissions.database.test.js
```

## Phase 5 account provisioning

Employee registration requires approval and a private invitation. The first Administrator is created locally.
Only an authenticated Administrator can create the five employee roles through
the API. Neither operation runs during application startup.

### First Administrator (manual, local development only)

These are future operator steps. Obtain approval for the proposed permission
baseline and account creation before changing the development database.

1. From server, verify NODE_ENV=development, DB_NAME=gridwatch and a local
   PostgreSQL instance on localhost, 127.0.0.1 or ::1. Use the existing migrated
   database. Check the database and intended grants before any seed operation.
2. If approved and needed, run `npm run seed:permissions` separately. Review its
   results. Bootstrap requires the exact existing Administrator role and the
   current catalog's Administrator keys and metadata. Missing or extra grants
   block creation. Resolve discrepancies with the team. Bootstrap never seeds.
3. In an interactive local terminal run `npm run bootstrap:admin` without
   arguments. The command checks the actual database and both PostgreSQL
   connection addresses on the same connection used to insert the account.
   Confirm only the intended target by typing `CREATE ADMIN ON gridwatch`.
4. Enter the Administrator's full name and email. Enter and confirm a unique
   password in the hidden prompts. Use a password manager. Never put credentials
   in command arguments, files, shell history or shared examples.
5. Check the creation event and sign in through the existing login endpoint.
   The transaction rejects concurrent bootstrap attempts and any existing
   Administrator, even an archived, disabled or locked one. If blocked,
   investigate the existing account with the team. Do not bypass the checks.

### POST /api/users

Use the Administrator's login cookie. The server checks the trusted request,
authentication, both users.create and users.assign_role, and the current
Administrator role. Neither permission alone suffices. Send these headers
using the exact configured origin.

```http
POST /api/users
Origin: http://localhost:5173
Content-Type: application/json
X-GridWatch-Request: 1
```

Example Postman body with a private, request-specific password variable

```json
{
  "full_name": "Example Dispatcher",
  "email": "dispatcher@example.test",
  "password": "{{private_employee_password}}",
  "role_name": "Dispatcher",
  "employee_no": "DEMO-DISPATCH",
  "phone": null
}
```

- full_name is required, nonblank and at most 120 characters. Email is trimmed
  and compared case-sensitively, exactly as at login. Case variants are distinct.
  Email must pass login validation and fit the 254-character column.
- New passwords must be nonblank, at least 15 Unicode code points and at most
  1024 UTF-8 bytes. Spaces are preserved. No case or symbol mix is required.
  Legacy login rules remain unchanged. Argon2id hashing occurs before insertion.
- role_name must match one of the five names below exactly. Optional employee_no
  and phone accept null or trimmed nonblank strings up to 30 characters.
  Email and non-null employee numbers are unique. Additional fields are rejected.
  The server sets account_status to active and is_active to true.

HTTP 201 example with illustrative database IDs

```json
{
  "success": true,
  "message": "User created.",
  "data": {
    "user": {
      "user_id": "42",
      "full_name": "Example Dispatcher",
      "email": "dispatcher@example.test",
      "role": { "role_id": "2", "role_name": "Dispatcher" }
    }
  }
}
```

No session is issued for the employee. The caller keeps the Administrator cookie.
Errors use success false and null data. Expect 400 for invalid fields, unknown
roles or invalid JSON, 401 for missing or invalid authentication, 403 for
untrusted requests, insufficient access or an Administrator target, 409 for a
duplicate email or employee number and 413 for bodies over 16 KiB.

### Postman demonstration procedure

After approval, sign in as the bootstrapped Administrator using the login steps
above. Keep the cookie jar enabled and use the same hostname for all requests.
POST to http://localhost:5000/api/users with the three headers and raw JSON.
Repeat once per row with a distinct name, address, private password and unique
employee number if supplied. Use addresses controlled by the demo operator.
Keep passwords out of synced collections, exports, request logs and screenshots.

| Exact role_name | Suggested demonstration |
|---|---|
| Consumer-Service Agent | Check outage reporting permissions |
| Dispatcher | Check classification and crew assignment permissions |
| Field Technician | Check diagnosis and assignment acceptance permissions |
| Supervisor | Check restoration review permissions |
| Maintenance Planner | Check maintenance planning permissions |

Use the original bootstrap account for the Administrator demonstration.
Log out between accounts. Sign in with each new account, request GET /api/auth/me
and compare the role and mapped permission keys with the Phase 4 matrix.
Provisioning alone does not assign crews, territories or operational records.

Successful creation emits an account.created operational event with actor_id,
user_id, role and timestamp. The first account uses local-bootstrap as the
actor identifier because no authenticated user exists yet. This event does
not replace the future persistent audit-log module. Never log request bodies.

### Verification

From server, run `node --test --test-concurrency=1 "test/*.test.js"` with the
migrated gridwatch_migration_test database. The provisioning tests exercise the
service inside rolled-back transactions and simulate terminal input separately.
They never invoke the development bootstrap command.

## Employee directory and access management

Open **Administration** at `/administration` with an Administrator session and
`users.read`. The directory uses the existing cookie, trusted request headers
and API client. The server checks the current database role and permissions.
The UI hides unavailable actions. No permission grants or migrations are needed.

| Endpoint | Administrator permissions | Result |
| --- | --- | --- |
| GET /api/users | users.read | data.users, data.roles and top-level meta |
| GET /api/users/:id | users.read | data.user with a revision |
| POST /api/users | users.create and users.assign_role | Existing provisioning contract above |
| PATCH /api/users/:id | users.read plus users.update for profile/status and users.assign_role for role changes | Updated data.user |

Query parameters are `search` (literal case-insensitive name, email or employee
number), exact `role`, `status` (active, inactive, locked), `page` (1 to 1000000)
and `limit` (1 to 100). Defaults are page 1 and 20 rows. Results exclude
archived users and sort by name then ID. IDs remain decimal strings.

Send only changed fields plus the latest opaque string `revision` from GET.
For example, a combined PATCH can contain
`{"revision":"1234","phone":null,"role_name":"Supervisor","is_active":true}`.
Use null to clear phone or employee_no. Names and case-sensitive emails are
trimmed. Status changes keep is_active and account_status consistent.
Administrator accounts are read-only here. Locked accounts cannot be unlocked.
Only the five existing employee roles are assignable. Assigning Field Technician
does not create a technician profile, employment record or crew membership.

The update locks the acting account and grants, then the employee row.
PostgreSQL xmin is a short-lived conflict token. Any intervening update,
including a login, may require reopening the record. Expect 400 for invalid
input, 401 for failed authentication, 403 for denied actions, 404 for missing
or archived users and 409 for stale edits, locked status changes or duplicates.
Existing sessions recheck the account on each request. Deactivation does
not permanently revoke a copied token if the account is reactivated before expiry.

With `AUDIT_REQUIRED=false`, employee changes retain their operational event
logging. With `AUDIT_REQUIRED=true`, employee create/update/role-change and
outage registration events are written to `audit_logs` on the same transaction
as the business change; an audit failure rolls back that change. Apply the
`1797897600000-CreateAuditLogs.js` migration before enabling this setting.

## Outage directory

Registration always requires the audit migration, even when employee auditing is
disabled. POST /api/outages creates a New outage with an initial history event
and audit entry in a single transaction. Use the authenticated session, trusted
Origin, JSON and the X-GridWatch-Request header set to 1. Registration requires
outages.create. GET /api/outages, GET /api/outages/:outageId and
GET /api/outages/:outageId/status-history require outages.read. Agents see only their own unarchived reports. Dispatchers see only
explicitly assigned unarchived reports, without access to agent history.
Administrators with outages.read can view only unarchived reports listed in their
OUTAGE_SCOPES outages array. Area IDs alone grant no visibility. Status history
shows transitions and timestamps only. Operational controls and assignment and
diagnosis histories remain unavailable. Missing outage scope returns HTTP 403
with OUTAGE_SCOPE_REQUIRED. The list
supports reference search, type, priority, severity, current status and pagination.

### Outage workflow access

Set OUTAGE_SCOPES on the server only. The default [] grants no Dispatcher
access and no resource links. Example with illustrative decimal-string IDs

    OUTAGE_SCOPES='[{"user_id":"12","outages":["42"],"areas":["3"]},{"user_id":"15","outages":[],"areas":["3"]}]'

Restart every API instance after changes. Use database-specific IDs. Remove
assignments when staff roles or responsibilities change. No wildcards are
accepted. A Dispatcher needs the exact outage ID. Agents always need ownership.
Each link also needs the user's listed service area for the active zone or asset.
An area alone grants no outage access. Direct service-area links are unsupported.

GET /api/outages/:outageId/workflow returns current version, status, priority,
severity and eligible resource choices. Send the version as a quoted If-Match
header (for example "2") on each action below, with the same trusted headers
as registration. All require outages.read. Refresh after success or HTTP 409.

| Relative action | Body | Eligibility |
| --- | --- | --- |
| PATCH /status | {"to_status":"Reported"} | Owner, New, outages.submit_report |
| PATCH /status | {"to_status":"Under Review"} | Dispatcher, Reported, outages.classify |
| PATCH /priority-severity | {"priority":"high","severity":"major"} | Dispatcher, Under Review, outages.update_priority_severity |
| POST /classification | {} | Dispatcher, Under Review, outages.classify |
| POST /affected/zones/:id or /affected/assets/:id | {} | Owner in New or Dispatcher in Under Review, outages.associate_affected_resources plus service_areas.read for zones or assets.read for assets |

Classification uses the saved assessment. Submit assessment changes separately.
Each action increments the outage version and inserts an audit event targeting
the outage in the same transaction. Status changes also insert history.

## Crew assignment management

Use the outage details dialog. The server reads OUTAGE_SCOPES at startup. Give
the Dispatcher explicit outage IDs and the home service area IDs of eligible
crews. Give each Field Technician explicit outage IDs. Technician visibility
also requires current active membership in the assigned crew and an active
technician profile. An outage ID alone never grants a technician access.
Keep all IDs as decimal strings. No seeding or schema changes are required
beyond the existing workflow and audit migrations.

The following initial policies were proposed and explicitly approved for this
integration. They are enforced by the service, not unique database constraints.

- Only one Pending or Accepted assignment per outage and per crew. An eligible
  crew is active, has an active scoped home area and one eligible current leader.
  Eligibility uses the shared inclusive Asia/Karachi membership dates.
- Only that leader can accept or reject. Acceptance leaves the outage Crew
  Assigned. Rejection and withdrawal return it to Awaiting Crew if no other
  Pending or Accepted attempt remains. Neither action cancels an outage.
- Reassignment uses a different crew, as required by the existing controller.
  It inserts a new attempt linked to the latest rejection. Withdrawal requires
  a reason and permits a fresh dispatch. Old attempts and events are preserved.

All paths below are relative to /api/outages/:outageId/crew-assignments.
Require outages.read and assignments.read. GET the base for the current outage
version, visible attempts and eligible choices. GET /history returns transitions
and timestamps only for scoped attempts, without actors or reasons.
Dispatcher history is restricted by crew home area. Technicians see only their
own crews' attempts. Other roles have no access.

POST with trusted JSON headers and quoted If-Match. For queue or first dispatch,
send the outage version, for example "2". For a nested action send both outage
and assignment versions, for example "3.1". Refresh on HTTP 409.

| POST suffix | Body | Additional grant |
| --- | --- | --- |
| /queue | {} | outages.assign_crew for Classified to Awaiting Crew |
| base path | {"crew_id":"7"} | outages.assign_crew and crews.read |
| /:assignmentId/reassign | {"crew_id":"8"} | outages.assign_crew and crews.read |
| /:assignmentId/accept | {} | assignments.accept |
| /:assignmentId/reject | {"rejection_reason":"Equipment unavailable"} | assignments.reject |
| /:assignmentId/withdraw | {"reason":"Dispatch changed"} | assignments.withdraw |

Every writer must lock the outage and participating crews in ID order before
checking coverage. Each attempt change, applicable status history and audit
event commit together. Audit targets are assignment IDs except for queueing,
which targets the outage. Reasons stay out of the audit log.

## Technician field work

Open an outage as an active Field Technician. The outage must be listed in
OUTAGE_SCOPES for that user, with an Accepted assignment to their current
active crew. This uses effective Karachi membership dates and active employment.
Leadership is required for acceptance, not subsequent field work. All operations
require outages.read and assignments.read. Field work uses the following paths
relative to /api/outages/:outageId/crew-assignments/:assignmentId.

| Method and path | Grant | Request |
| --- | --- | --- |
| GET /diagnoses | outages.diagnose | History and active root causes |
| POST /start-response | outages.diagnose | {} from Crew Assigned |
| POST /diagnoses | outages.diagnose | fault_category and diagnosis_details, optional root_cause_category_id, arrived_at and diagnosed_at |
| PATCH /diagnoses/:diagnosisId/root-cause | outages.diagnose | root_cause_category_id |
| POST /diagnoses/:diagnosisId/start-repair | outages.repair | {} from Response In Progress |
| POST /diagnoses/:diagnosisId/repair-activities | outages.repair | repair_activity during Repair In Progress |

GET returns chronological data. meta.records supplies matching diagnosis_id
and version entries in the same order. meta.categories lists active choices.
No category seeding runs automatically. IDs are decimal strings. Use the
trusted JSON headers and send meta.revision as quoted If-Match, e.g. "3.2".
For an individual diagnosis append its version inside the quotes, e.g.
"3.2.1". Reload after writes or HTTP 409.

Record findings and select categories during Response In Progress. Starting
repair requires a linked diagnosis. Additional activity text is appended with
a server timestamp to the existing repair_activity column. Each append has
a separate audit event, but the text is a cumulative record without individual
activity IDs. Optional repair_started_at cannot change an existing start.
Optional repair_completed_at closes that diagnosis to further activity.
Supply timestamps with explicit offsets. Field work does not change restoration
or approval states.

## Restoration workflow

Apply 1797984000000-RestorationHistory.js through the normal migration process
before deployment. It adds one restoration_submissions table with the existing
same-outage assignment key. No seed or new permission is required. Each attempt
retains its own evidence, checks, repair snapshot, technician and physical
recovery time. One final decision per attempt records its reviewer and time.
The outage row holds current state. Existing outage values are untouched.
No prior evidence or decisions are inferred. Reconcile any legacy pending or
restored outages without a matching submission before enabling decisions.
Rolling the migration back drops the new history.

Use explicit OUTAGE_SCOPES outage IDs for both roles. Require outages.read,
assignments.read and the applicable grant below. IDs remain decimal strings.
Use trusted JSON writes with a quoted If-Match of outage.assignment versions
such as "5.2". Reload after success or 409. Paths are relative to /api/outages/:outageId.

- GET /restorations returns version, current_status and newest-first entries
  with submission_id and assignment_version. Supervisors require a review or
  closure grant. Technicians require submission permission and current membership
  and see only their assigned crews' attempts.
- POST /crew-assignments/:assignmentId/restorations requires outages.submit_restoration,
  Repair In Progress, active membership and Accepted status. Supply restoration_type
  (temporary or permanent), actual_restoration_at with offset, evidence and true
  work_confirmed, safety_confirmed and materials_confirmed. These are explicit
  technician attestations. Recorded repair materials are included in the review snapshot. The attestation remains required.
  Diagnosis and repair activity must exist. Recovery cannot predate the report or
  recorded repair starts or be in the future.
- POST /restorations/:submissionId/approve requires outages.approve_restoration and
  {"review_confirmed":true}. The Supervisor reviews work and physical recovery
  before setting Restored. Approval time remains separate from recovery.
- POST /restorations/:submissionId/reject requires outages.reject_restoration and
  a nonblank reason. Return to Repair In Progress and record additional repair
  activity before resubmission. Previous evidence and decisions remain visible.
- POST /restorations/:submissionId/close requires outages.close and {}. Closure
  atomically completes the accepted assignment, records both histories and audits
  both actions. A submitter cannot review or close their own submission.

## Asset inspections

Deploy 1798156800000-AssetInspections.js and run the existing permission seeder.
It adds three keys and five grants to the 39-key, 73-grant work-order baseline.
The migration adds asset_inspections, inspection_items and inspection_history.
It reuses crews, technician profiles, assets, service areas and work orders.
No additional environment setting is required.

Use the Inspections sidebar entry. Maintenance Planners and read-only Supervisors
use their server-side WORK_ORDER_SCOPES area lists. A planner selects an active
asset and an active technician from an active crew in the same area, specifies
the local schedule and enters one required check per line. An explicit permit
classification is mandatory. Permit-required inspections remain blocked until
permit verification exists. Overlapping unfinished inspections for the same
technician or asset are rejected. This calendar does not reserve work-order
or outage-dispatch slots.

Only the named Field Technician with a current, unambiguous crew membership
and active profile can perform an inspection. Start within the scheduled
window. Mark every check Pass or Fail, describe each failure and enter a
condition score from 0 through 100 and a label. Completion updates the asset,
records its prior condition and saves all results in the same transaction.
Select an asset's history button to review its inspections.

Requests under /api/inspections require inspections.read. Use decimal-string
IDs, authenticated trusted JSON writes and a quoted If-Match version, such as
"2", for existing records. Reload after conflicts.

| Method and path | Contract |
| --- | --- |
| GET base | Scoped list with search, status, page and asset_id |
| GET /options | Eligible assets, technicians and crews for scheduling |
| POST base | inspections.schedule with asset_id, crew_id, technician_id, scheduled_start, scheduled_end (UTC), permit_required and checklist (1-50 distinct strings up to 250 characters each) |
| GET /:id | Schedule, checklist, asset_revision, version, results, history and corrective links |
| POST /:id/start | inspections.perform with {} |
| POST /:id/complete | inspections.perform with asset_revision, decimal-string condition_score, condition_label and responses containing item_id, result and finding |
| POST /:id/items/:itemId/work-order | Maintenance Planner with work_orders.create and normal scheduling grants. Supply the existing work-order creation body for the same asset |

Each failed item supports one corrective order. The form suggests the finding
as instructions. Review the schedule, crew and permit requirement independently.
The order, link, both histories and audit events commit or roll back together.

## Work order management

Apply 1798070400000-WorkOrders.js and run the existing permission seeder on
the approved deployment target. The migration adds work_orders and
work_order_history, referencing the existing users, crews, assets and service
areas. No extension is required. The incremental seed adds five keys and seven
grants to the 34-key baseline. No Administrator grants change.

Set WORK_ORDER_SCOPES on the server for Maintenance Planners and Supervisors.
Use decimal-string user IDs and area IDs from that database. Example

    WORK_ORDER_SCOPES='[{"user_id":"12","areas":["2"]},{"user_id":"15","areas":["2","3"]}]'

Restart the API after changing the lists. Empty lists deny access. Field
Technicians see only work for active crews where they have one current
membership and active employment. Membership dates follow Asia/Karachi.
The Dashboard card counts all visible orders. Open Work Orders for scheduling,
updates and versioned history. Supervisors have read-only access.

All endpoints under /api/work-orders require work_orders.read. Send the
existing session cookie, trusted Origin, JSON and X-GridWatch-Request header
on writes. Send quoted If-Match on existing orders, for example "2". Reload
on conflict. Identifiers stay decimal strings.

| Method and suffix | Behavior |
| --- | --- |
| GET base | Search by search, priority and status with page and limit (1-100) |
| GET /options | Active assets and crews for authorized planners |
| GET /:id | Current order and newest-first history |
| POST base | work_orders.create with the fields below |
| PATCH /:id | work_orders.update with crew_id, priority, scheduled_start and scheduled_end while Scheduled |
| POST /:id/start | work_orders.progress with {} during the scheduled window |
| POST /:id/progress | work_orders.progress with increasing integer progress (1-99) and note |
| POST /:id/complete | work_orders.complete with a nonblank note while In Progress |

Example creation body with illustrative asset, crew and UTC schedule

    {"title":"Inspect transformer","instructions":"Check the meter","asset_id":"7","crew_id":"3","priority":"high","scheduled_start":"2030-06-10T08:00:00Z","scheduled_end":"2030-06-10T10:00:00Z","permit_required":false}

The selected active asset and active crew must share an authorized service
area. Priority is low, medium, high or critical. Times are entered locally
and sent in UTC. Unfinished bookings cannot overlap for either crew or asset.
Adjacent windows are allowed. Work already started can finish after its window,
but another order cannot start on the same crew or asset until completion.
These constraints cover maintenance orders, not separate outage dispatches.

Permit classification is explicit and immutable. Permit-required orders can be
scheduled and require a valid safety permit for execution (see below).
Only assigned technicians may execute work. Every change writes a history
snapshot and an ID-only audit event in the same transaction. Completion sets
progress to 100 and preserves the completion note.

## Field crew directory

The crew directory is available to authenticated users with
`crews.read`. See Crew administration below for protected writes.

| Endpoint | Result |
| --- | --- |
| GET /api/crews | Paginated crews, current leaders, `meta` and summary metrics |
| GET /api/crews/:id | Crew details and current membership periods |

The list accepts `search` (literal, case-insensitive crew code/name), `status`
(`active` or `inactive`), `home_service_area_id`, `page` (default 1) and `limit`
(default 20, maximum 100). Responses include only crew fields and operational
roster details; archived users and personal account data are excluded. The
current role grants authorize directory-wide reads. User-to-service-area scope
is not modeled yet, so the endpoint does not claim per-user geographic filtering.

## Preventive maintenance

Apply migration 1798243200000 through the normal deployment process before
using Maintenance in the dashboard. Existing grants apply. Configure explicit
WORK_ORDER_SCOPES service areas for Maintenance Planners, Administrators,
Dispatchers and Supervisors. Only Planners and Administrators can create and
edit. Technicians can read plans linked to their current active crew's orders
and see only those generation entries. Moving an asset outside its original
area blocks plan access pending review.

If a permitted area-based user has no entry or an empty area list, the API
returns HTTP 403 with code MAINTENANCE_SCOPE_REQUIRED. The page disables New
plan until the list loads successfully. Add the approved assignment to the
existing server WORK_ORDER_SCOPES JSON array, preserving other entries.
For example, {"user_id":"12","areas":["3"]} uses illustrative decimal strings.
Use the employee's user ID and only approved service area IDs. Restart the API
and retry. These areas also govern other work modules subject to their grants.
An empty options list means no unarchived active assets matched an active
zone and service area within scope. Check that hierarchy before changing access.

Use authenticated /api/maintenance-plans with the usual trusted JSON headers
for writes. Send the quoted current version in If-Match on changes to an
existing plan. Refresh after a 409 conflict.

| Method and suffix | Purpose |
| --- | --- |
| GET / | Search title, instructions or asset with search, priority, status, due, page and limit |
| GET /options | Eligible assets for creation |
| GET /:id | Plan and revision history with authorized order and inspection details |
| POST / | Create active plan with asset_id, permit_required boolean, title, instructions, frequency, priority and next_due (YYYY-MM-DD) |
| PATCH /:id | Replace editable fields, omitting immutable asset and permit flag |
| POST /:id/pause or /:id/activate | Send an empty JSON object. Existing orders and due dates remain unchanged |
| POST /:id/generate | Supply due_date equal to next_due, crew_id, scheduled_start and scheduled_end in UTC |

Due dates use Asia/Karachi calendar days. Active plans are Overdue, Today or
Upcoming. Daily and weekly schedules advance by calendar days. Monthly,
quarterly and yearly schedules clamp to month end and recover the original
day when possible. Changing date or frequency resets the anchor.

Generation is manual. Only a scoped Maintenance Planner with work_orders.create
and the existing scheduling grants can book a crew. Each successful generation
advances one occurrence from its due date, including when catching up.
Prior dates cannot be reissued. Work order, history, plan revision and audit
events commit together. Generated orders use the same safety permit checks.

Run node --test test/maintenance.api.test.js from server with the isolated
PostgreSQL prerequisites. Set PLAYWRIGHT_MODULE for the browser scenario.

## In-app notifications

Deploy migration 1798329600000 before enabling operational writes. No external
delivery or backfill runs. Delivery uses the business transaction and a unique
recipient, event type and source key. A storage failure rolls back the operation.

- Dispatch, reassignment and withdrawal notify scoped active crew members.
  Acceptance and rejection notify the assigning Dispatcher within current scope.
- Submission notifies scoped Supervisors with a review grant. Decisions notify
  the original submitter while still assigned and scoped.
- Work-order creation and crew changes notify current members of the new crew.
  Each assignment version has its own key. Inspection scheduling notifies the
  selected technician. All deliveries require active accounts and read grants.

Authenticated GET /api/notifications accepts status=all|read|unread and page
(default 1, 20 per page). GET /api/notifications/unread-count returns
data.unread_count. POST /api/notifications/:id/read and POST /api/notifications/read-all
require trusted JSON requests with an empty object. Read timestamps are stable
on retries. The session determines the recipient on every operation.

The header refreshes every minute, on focus and after read changes. Messages
contain fixed summaries. Historical delivery never grants resource access.
Opening a record requires current authorization through its normal detail API.

## Dashboard summary

GET /api/dashboard/summary requires a session. Omit dates for all records or
send both from and to as inclusive YYYY-MM-DD dates in Asia/Karachi. Outages
use report time, assignments use assignment time, work orders and inspections
use scheduled start, active plans use next due and notifications use creation
time. Status, account and asset metrics and crew availability are current.
The daily report chart covers up to 14 days ending on the selected end or today.

- Active outages exclude Restored, Closed and Cancelled. Reported is a subset.
  Mean restoration minutes use only Restored or Closed records with a valid
  actual recovery time between report time and now. Missing samples return null.
- Dispatchers and technicians receive active assignment counts within assignment
  visibility. Available crews appear only through an authorized Dispatcher
  panel for a visible Awaiting Crew report. Supervisor review does not imply
  general assignment visibility.
- Pending orders are Scheduled. Overdue includes any unfinished order past its
  scheduled end. Checklist counts include completed inspections only.
- Asset scores exclude missing scores. Assets use explicit outage areas for
  Dispatchers and work-order areas for Planners, Supervisors and Administrators.
  Administrators with users.read see non-archived account counts.
- Sections without a grant or established scope are omitted. Notifications
  belong to the signed-in user. No customer interruption indices are estimated.

Run node --test test/dashboard.api.test.js with the isolated PostgreSQL
prerequisites. Set PLAYWRIGHT_MODULE for mobile and desktop browser checks.

## Operational reports

GET /api/reports returns the session's available report types. GET
/api/reports/:type accepts page (20 rows), status, area (decimal-string service
area ID where applicable), and paired from and to dates (YYYY-MM-DD, inclusive
Pakistan time). Area choices are derived from authorized rows. The same scoped
source drives the paged table, full-filter summaries and CSV.

- outages uses the authorized outage directory and report date. Frequency
  shows the latest 14 dates with reports. The dashboard recovery calculation
  ignores missing or invalid timestamps. There is no single outage area.
- crews uses assignment dates, Dispatcher home-area limits and technician
  membership. Response duration ends at the recorded response. Per-crew
  metrics cover the full filter. History omits actors and private reasons.
- assets shows current condition within dashboard areas. No historical
  snapshot is inferred. inspections uses scheduled start and counts failed
  checks as findings. It omits free text and personal details.
- orders uses scheduled start and the dashboard overdue rule.
- maintenance requires both plan and order visibility. It includes generated
  occurrences linked to visible orders and active plans' next due dates.
  Compliance is on-time completions divided by on-time, late and overdue
  occurrences in the filter. Future and due-today open items are excluded
  from that denominator. An empty denominator yields no score. Dates that
  have no recorded occurrence are never extrapolated.

POST /api/reports/:type/export uses the same query without page and requires
the trusted Origin, X-GridWatch-Request header and an empty JSON object.
Exports use quoted UTF-8 CSV with spreadsheet formula protection. Narrow the
filters on HTTP 413 (more than 10,000 rows). The server records the export
type and authenticated requester in audit_logs before releasing the CSV.
The requester is the audit target since no report resource is persisted.
The event records preparation, not confirmation of a completed download.

Run node --test test/dashboard.api.test.js with the disposable PostgreSQL
prerequisites and PLAYWRIGHT_MODULE for dashboard and report checks.

## Crew administration

After deployment run the existing permission seeder before using Field Crews.
Five new grants go only to Administrator. Other directory readers retain
read-only access. No schema migration is needed. All routes require crews.read.

GET /api/crews/admin-options loads creation options. Include crew_id to
retrieve the current crew revision, authorized actions and roster options.
Writes require trusted JSON headers. Send the quoted revision as If-Match
on existing crews. Reopen the crew after a conflict.

| Route under /api/crews | Required grant | Body |
| --- | --- | --- |
| POST / | crews.create | crew_code, crew_name, home_service_area_id |
| PATCH /:id | crews.update | Same fields as creation |
| POST /:id/deactivate | crews.deactivate | Empty object |
| POST /:id/members | crews.manage_members | technician_id, valid_from, valid_to (nullable) |
| PATCH /:id/members/:member | crews.manage_members | valid_to, the inclusive last day |
| POST /:id/leader | crews.assign_leader | membership_id of a current eligible member |

Use decimal-string IDs and YYYY-MM-DD dates in Asia/Karachi. Creation and
editing also require service_areas.read and an active home area. Adding an
active Field Technician creates a missing profile in the same transaction.
Inactive, suspended or archived staff are ineligible. New periods cannot
start in the past or overlap any crew membership for that technician.
Roster writes lock the crew parent and competing technician assignments
serialize through the technician profile. All writes require audit success.

A last day of yesterday ends an older period immediately. A membership
starting today can end today and remains effective through today. Leadership
changes split earlier periods at yesterday. Same-day changes update today's
designation. Ending a leader's membership requires the leader grant too.
Pending or accepted dispatches, unfinished work orders and inspections block
membership removal, home-area changes and deactivation. Deactivation ends
open memberships today with the corresponding membership and leader grants
and refuses future memberships. Existing historical rows are retained.

Run node --test --test-concurrency=1 test/permissions.test.js test/crew-directory.api.test.js
test/work-orders.api.test.js with disposable PostgreSQL and the documented
PLAYWRIGHT_MODULE for browser coverage.

## Approved employee registration

Apply migration 1798416000000 before deploying the account request UI.
Existing accounts keep their login flow. The five employee roles are eligible.
Administrator creation remains restricted to the existing bootstrap process.

1. Choose Request an account on the sign-in screen. POST /api/registration/requests
   accepts full_name, email and role_name. A valid submission returns the same
   202 response for an existing email, duplicate active request or new request.
   Email matching is trimmed and case-sensitive. Pending requests cannot sign in.
2. Open Administration > Account Requests. Verify the person's identity and
   intended role independently before selecting a role and approving. The
   review routes require Administrator, users.read, users.create and users.assign_role.
   GET /api/registration/requests accepts status and page. POST to
   /api/registration/requests/:id/approve with role_name, or /reject or /revoke
   with an empty JSON object. Reject pending requests and revoke unused approvals.
3. Deliver the one-time code and approved role privately to the verified employee.
   Never put codes in URLs, screenshots, tickets, shared chat or logs. Dismiss
   the code after delivery. Revoke a lost code and have the employee reapply.
   Only the SHA-256 digest of the random 32-byte secret is persisted. The code
   expires in 24 hours. Expired or revoked invitations allow a fresh request.
4. Choose Sign Up with invitation. POST /api/registration/complete accepts token,
   email, role_name and password. The server rechecks live approval authority,
   the approved email and exact role. Provisioning, mandatory audit writes and
   invitation consumption share a transaction. Sign in separately after success.

All writes use the existing trusted JSON request headers. Request and completion
have independent per-IP limits using LOGIN_RATE_LIMIT and LOGIN_WINDOW_SECONDS.
No email provider, new permission grants or automatic login are required.

Run node --test --test-concurrency=1 test/registration.api.test.js test/auth.test.js test/provisioning.test.js
from server. Set PLAYWRIGHT_MODULE for the two-session Chrome check.

### Audit Logs

Run the existing `npm run seed:permissions` from server on the approved deployment
database to add `audit_logs.read` for Administrators. Refresh the session and open
Administration > Audit Logs. No storage migration is needed.

GET /api/audit-logs accepts inclusive UTC dates (from, to), actor (name substring),
actor_id, action, resource (module), target_id, page and limit (1-100). IDs are
decimal strings. Results show the current employee name and known event metadata
only. Summaries describe actions, not field-level snapshots. Report exports have
no resource ID because their stored target is the exporting actor. This grant
does not authorize opening affected records.

### Work order safety permits

Apply the SafetyPermits migration and run npm run seed:permissions before enabling
the feature. Configure SAFETY_PERMIT_CHECKLIST as a JSON array of 1-50 distinct
organization-approved labels (up to 250 characters each) and restart the API.
Missing or invalid configuration blocks requests. No electrical procedures are
supplied. Confirmation and review record human decisions and cannot certify safety.

GET /api/work-orders/:id returns the configured checklist and permit attempts
newest first for restricted orders. Use the existing session, trusted JSON headers
and quoted work order version in If-Match for POST /api/work-orders/:id/permits/:action.

- Maintenance Planner with safety_permits.request and WORK_ORDER_SCOPES submits
  request with confirmations containing every displayed label in order.
- A different scoped Supervisor with safety_permits.review can approve or reject
  the named permit_id, revoke an approved or active permit, or record expiry after
  the deadline. Reject and revoke require a reason. IDs are decimal strings.
- Assigned active technicians with work_orders.progress send permit_id to the
  existing start operation to activate approval. A replacement after revocation
  during work requires fresh review and explicit activate with permit_id.
- Validity starts at the scheduled start and ends exclusively at the scheduled
  end. Expiry blocks execution immediately by database time even before a
  Supervisor records it. Saving the schedule invalidates pending or live permits.
  Progress and completion require active coverage. Completion closes the permit.
  An expired in-progress job stays blocked. Extending an in-progress booking
  requires a separate approved scheduling policy.

Each attempt retains its reference, checklist, decision and lifecycle timestamps.
Permit actions are audited in the same transaction. Inspection permits remain
outside this workflow. Rolling back the migration after restricted execution
will fail the legacy constraint rather than discard work order records.

### Inventory and material consumption

Apply the Inventory migration and run npm run seed:permissions from server.
Each area has its own item codes, whole-unit balances and versions. New items
start at zero. No supplier, cost or procurement information is collected.

- Administration > Inventory requires inventory.read and explicit WORK_ORDER_SCOPES
  areas. Administrators use inventory.register and inventory.replenish. Their
  movement history omits operational links and stays within assigned areas.
- Field Technicians with inventory.read and inventory.consume use Materials used
  on assigned In Progress work orders (progress authorization and active permit
  where required) or on recorded repairs in Repair In Progress (OUTAGE_SCOPES,
  accepted assignment, active crew membership and repair authorization).
  Stock comes from the work order area or the repair crew's home area.
- Restoration submission retains materials_confirmed and snapshots recorded
  usage per diagnosis. Approval compares the snapshot with current records.
  No movement is required if no material was used.

GET /api/inventory returns scoped areas, items and movement history (page starts
at 1, 20 entries). Technicians supply work_order_id or the complete outage_id,
crew_assignment_id and diagnosis_id tuple. All IDs are decimal strings.

POST /api/inventory/register takes service_area_id, code, name and unit.
POST /api/inventory/replenish takes item_id, version, quantity and reference
(UUID v4). POST /api/inventory/consume additionally takes target with the same
technician identifiers as GET. Use the trusted JSON headers and session cookie.
Reuse the same reference on retries. A duplicate, stale version or insufficient
balance returns 409. Refresh stock and check movement history before retrying.
Changes, transaction entries and audit events commit together.

### Outage SLA tracking

Apply the SlaTracking migration, run npm run seed:permissions and restart the API.
Administration > SLA policies requires Administrator and sla.configure. Publish
approved response, restoration and warning durations in whole minutes (1-32768,
the existing helper limit). Warning must fit both targets. No production targets
are supplied. GET /api/sla/policies lists current versions. Trusted POST to the
same path takes priority, severity, response_minutes, restoration_minutes and
warning_minutes. Publication is audited and creates a new immutable version.

Classification snapshots the matching priority/severity policy. Earlier or
unmatched classifications are not backfilled. Both clocks start at reported_at
and run continuously in elapsed UTC minutes. First Response In Progress history
stops response. Approval confirms actual_restoration_at for restoration.
Equality meets the deadline. Cancellation stops open clocks. The monitor runs
at API startup and every 30 seconds. Detection timestamps and notifications
commit together. Only currently scoped Dispatchers and Supervisors receive
alerts. Detection history remains visible even if subsequently approved recovery
evidence places completion within target. No outage state changes are automated.

GET /api/sla?outage_id=... uses existing detail authorization. Dashboard and
report reads use operational analytics scope, optionally filtered by from/to
(Pakistan reported dates) or comma-separated report references for the current
20-row page. The dashboard shows up to 40 milestones with open deadlines first.
Countdown displays synchronize with server time every 30 seconds.

### Shift Handover

Apply the ShiftHandover migration, run npm run seed:permissions and refresh sessions.
The Shift Handover page displays local time. The API uses UTC ISO timestamps and
decimal-string IDs. All POST operations use the existing trusted JSON headers.

- Administrators with shifts.manage, shifts.read and users.read schedule active
  Dispatchers, Field Technicians, Supervisors and Maintenance Planners. One shift
  represents one employee. Adjacent windows are allowed. An unused future shift
  can be cancelled and replaced. Scheduling provides no access to notes or items.
- During an active shift, the outgoing employee selects a different employee of
  the same role whose shift begins exactly when theirs ends. Save a draft with
  1-100 shared pending items and optional notes up to 2000 characters. Share only
  information appropriate for that recipient. Drafts are private to their author.
- Submission freezes the notes and refreshes the item snapshots. The recipient
  can review immediately and acknowledge once from shift start onward. Refresh
  the page when crossing a shift boundary. Both participants must retain their
  grants and visibility for every item to read details and acknowledge.
- Outages and assignments use OUTAGE_SCOPES and existing assignment and crew
  visibility. Orders use WORK_ORDER_SCOPES or active crew membership. Permit
  restrictions and SLA deadlines are informational snapshots. Recheck live work
  before acting. Receipt changes no assignment, workflow, permit or deadline.

Under /api/shift-handover, GET / lists the schedule and participant history,
GET /choices takes outgoing_shift_id and incoming_shift_id, and GET /:id returns
authorized snapshots and current values. POST /schedule takes user_id, starts_at,
ends_at. POST /schedule/:id/cancel takes {}. POST /draft takes the shift IDs,
notes, items (outage_id:ID, crew_assignment_id:ID or work_order_id:ID) and version
(0 for new drafts). POST /:id/submit and /:id/acknowledge take the current version.
Audit events and recipient notifications commit with their corresponding writes.

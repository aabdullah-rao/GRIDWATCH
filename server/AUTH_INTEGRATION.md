# GRIDWATCH backend integration

From `server/`, run `npm ci`. See [local configuration and login](README.md#login-api) and
[manual role and permission setup](README.md#manual-seeding). Keep secrets local.
A new database needs the approved migrations and permission baseline. Startup does
not seed accounts or permissions.

## Router contract

Imports below are relative to a router in `server/src/routes/`. For a router in
`server/src/modules/outages/routes/`, use `../../../middleware/` in place of
`../middleware/`. The first two exports are default, the last is named.

```js
import authenticate from '../middleware/auth.middleware.js';
import trustedRequest from '../middleware/trustedRequest.middleware.js';
import { requirePermission } from '../middleware/permission.middleware.js';

// Illustrative handlers. Implement the scope checks before mounting these routes.
router.get('/:id', authenticate, requirePermission('service_areas.read'), getScopedArea);
router.patch('/:id', trustedRequest, authenticate,
  requirePermission('service_areas.update'), updateScopedArea);
router.post('/:id/diagnosis', trustedRequest, authenticate,
  requirePermission('outages.diagnose'), diagnoseAssignedOutage);
```

Mount routers in `src/app.js` before `notFound` and the final error handler.
Ensure JSON parsing precedes controllers. Use fixed keys in code. Chained
permission gates require every key. Unknown keys fail closed, including for
Administrator. No wildcard applies.

**Implemented** - `authenticate` verifies the host-only HttpOnly
`gridwatch_access` cookie (HS256, 15 minutes, Path=/api, SameSite=Lax,
Secure in production), checks current account eligibility and reloads role
and mapped keys from PostgreSQL on each request. Example `req.user` for
an agent with the baseline grants

```json
{
  "user_id": "42",
  "full_name": "Example Agent",
  "email": "agent@example.test",
  "role": { "role_id": "7", "role_name": "Consumer-Service Agent" },
  "permissions": ["assets.read", "outages.associate_affected_resources", "outages.create", "outages.read", "outages.submit_report", "service_areas.read"]
}
```

Treat PostgreSQL BIGINT IDs as decimal **strings** throughout JSON, services,
query parameters and comparisons. Validate positive IDs up to
`9223372036854775807` using BigInt for range checks. Never coerce to Number
or serialize JS BigInt. Use `req.user.user_id` for the actor. Ignore actor,
role and permission claims in request bodies or headers.

**Pending** - the gate checks an action only. Teams still need record ownership
and service-area filters for lists and individual IDs, active crew membership,
assignment eligibility and workflow/status guards in write transactions.
Deny unresolved scope. Account creation emits an operational event only.
Persistent audit storage, audit access controls and business-action audit
enforcement remain unimplemented.

## HTTP contract

Use same-site frontend and API hosts. Enable Axios `withCredentials: true`
or Fetch `credentials: 'include'`. For every cookie-authenticated write
and for login/logout, apply `trustedRequest`. Send a JSON body with
`Content-Type: application/json`, exact `Origin` matching `FRONTEND_URL`
(default `http://localhost:5173`) and `X-GridWatch-Request: 1`. Browsers
set Origin. Set it manually in Postman. Do not log credentials or cookies.

| Endpoint | Input and access | Successful result |
|---|---|---|
| POST /api/auth/login | email, password, trusted request, IP limit | 200, sets cookie, data.user as above |
| GET /api/auth/me | Valid cookie | 200, current data.user without renewal |
| POST /api/auth/logout | Trusted request with `{}`, cookie optional | 200, clears cookie, null data. Copied tokens remain valid until expiry subject to account checks |
| POST /api/users | Trusted Administrator with users.create and users.assign_role. Send full_name, email, password, exact non-Administrator role_name, optional employee_no and phone | 201, data.user with user_id, full_name, email and role. No permissions or replacement cookie |

Success uses `{ success: true, message, data }`. Failures use
`{ success: false, message, data: null }`. Expect 400 for malformed input,
401 for failed identity, 403 for untrusted requests or denied access,
409 for duplicate employee identifiers, 413 for oversized bodies and
429 for login throttling. Express 5 forwards rejected async handlers to
`src/middleware/error.middleware.js` (default export). Pass unexpected errors
through, or use `next(error)` in callbacks. It preserves numeric 4xx
status/statusCode with generic text and sanitizes 500s. Never rely on raw
exception messages reaching the client.

## Proposed baseline by exact permission key

The proposed catalog contains 34 keys and 66 grants. Wait for team approval
before upgrading gridwatch. Database grants can differ. Use the current server profile for decisions.
The source of truth for baseline seeding is `src/config/permissions.js`.

| Key | Consumer-Service Agent | Dispatcher | Field Technician | Supervisor | Maintenance Planner | Administrator |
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
| maintenance_plans.read | - | Yes | Yes | Yes | Yes | Yes |
| maintenance_plans.create | - | - | - | - | Yes | Yes |
| maintenance_plans.update | - | - | - | - | Yes | Yes |

Use separate gates for report submission and priority/severity updates.
Before linking affected resources, require outages.associate_affected_resources
and enforce record access for the outage and every resource, service-area
scope and workflow eligibility. Those additional checks are pending.

## Branch handoff

- **Naqeeb** - infrastructure-api has list/get/create/update service-area
  handlers with no auth chain. Add the appropriate read/create/update gates,
  restrict list and ID queries and update route tests to send cookies and
  trusted headers. Guard archive operations separately if introduced.
- **Hadia** - hadia-outages contains preparation services and validators.
  Supply `req.user.user_id` for reportedBy, assignedBy, recordedBy and actedBy.
  Validate target and assignment scope before persisting. Reconcile the test
  script in package.json and retain blank credential placeholders in
  .env.example when integrating. Include both test/ and tests/ in the combined
  team's test discovery.
- Run `node --test --test-concurrency=1 "test/*.test.js"` on this branch from
  server with a migrated disposable `gridwatch_migration_test` database.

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

**Action checks and record checks** - the gate checks an action only.
[Phase 7.2 helpers](#phase-72-record-checks) verify individual relationships.
Teams still need scoped queries, route integration and workflow guards.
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

The proposed catalog contains 47 keys and 83 grants. Wait for team approval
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

Use separate gates for report submission and priority/severity updates.
Before linking affected resources, require outages.associate_affected_resources
and enforce record access for the outage and every resource, service-area
scope and workflow eligibility. See the [scoped workflow](README.md#outage-workflow-access).

## Phase 7.2 record checks

These named exports are available now. No business routes are wired by this
change. From `server/src/modules/outages/services/` or its sibling controllers
directory use the following imports.

```js
import db from '../../../config/data-source.js';
import { isValidId } from '../../../utils/id.js';
import {
  requireOutageOwner, requireIndependentReviewer,
  requireActiveCrewMember, requireCrewLeader,
  requireAssignmentMember, requireAssignmentDiagnosis,
} from '../../../services/record-authorization.service.js';
```

From `server/src/routes/` replace `../../../` with `../`.
`isValidId(value)` returns a boolean and uses the same predicate as JWT subject
validation. Pass positive canonical decimal strings only, including route IDs,
foreign keys and actor IDs. Reject numbers, blank strings, signs, leading zeros
and out-of-range values. Never convert through Number or parseInt.

### Inputs and results

All require functions are asynchronous and throw on failure. Pass an explicit
TypeORM EntityManager `m` (`db.manager` for preliminary reads, the callback
manager for transactional work). `actor` must be the authenticated `req.user`.
The only identity input is `actor.user_id`. Each check re-reads the active,
enabled, non-archived user. There is no Administrator bypass. Outage checks
exclude archived outages. Results are internal evidence for one check, not
API responses, reusable access tokens or full authorization decisions.

| Signature | Successful result and meaning |
|---|---|
| `requireOutageOwner(m, actor, outageId)` | `{ outageId }` when stored reported_by matches. Ownership alone grants no action. |
| `requireIndependentReviewer(m, actor, outageId)` | `{ outageId }` when restoration_submitted_by exists and differs from the actor. Supervisor authority and submission validity still need checks. |
| `requireActiveCrewMember(m, actor, crewId, businessDate?)` | `{ crewId, membershipId }` for exactly one effective membership of this technician in this crew. |
| `requireCrewLeader(m, actor, crewId, businessDate?)` | Same shape, additionally requires the actor to hold the only effective leader designation. Conflicting leader periods deny access even if another designated leader is unavailable. |
| `requireAssignmentMember(m, actor, target, allowedStatuses, businessDate?)` | `{ outageId, assignmentId, crewId, membershipId, status }` for a matching outage and assignment, permitted status and active membership of the assigned crew. |
| `requireAssignmentDiagnosis(m, actor, target, allowedStatuses, businessDate?)` | Same result plus `diagnosisId`. Requires a diagnosis matching both parents. Repair activity lives on that diagnosis. A null assignment fails this check. |

- Membership checks require the current Field Technician role, active employment
  and active crew. The actor's overlapping periods in that crew fail closed.
  PostgreSQL derives the day from statement_timestamp() in Asia/Karachi,
  independent of client clocks and session timezone. This is a provisional local
  business timezone. DATE bounds are inclusive. Null valid_to is open-ended.
  Omit businessDate in application code. Only deterministic tests should inject
  a valid YYYY-MM-DD date. Never forward a request date or an options object.
- Construct target from validated `{ outageId, assignmentId }` and add
  `diagnosisId` for a diagnosis. The assignment determines crewId. Never
  authorize a client-selected crew instead. Use the returned IDs for writes.
- allowedStatuses is a required nonempty server-side array drawn from Pending,
  Accepted, Rejected, Withdrawn and Completed. One unknown value denies the
  entire request. Select the narrowest set for the specific operation, e.g.
  `['Accepted']` for repair. Matching a status does not authorize a transition.

### Failure contract

Let errors escape the transaction so PostgreSQL rolls back. Forward rejected
handlers to the existing Express 5 error middleware. It returns
`{ success: false, message: 'Invalid request.', data: null }` for these 4xx
errors. Never log raw errors, credentials or customer data.

| error.status | Meaning |
|---|---|
| 400 | Invalid resource ID or invalid injected date |
| 401 | Missing or invalid actor ID, missing or unavailable user |
| 403 | Ownership, membership, leadership, status or independence check failed. Missing crews and profiles fail membership. |
| 404 | Missing or archived outage, unmatched assignment or unmatched nested diagnosis |
| 500 | Unexpected database faults propagate to the existing sanitized handler |

Scope visibility separately before revealing record existence. A history
reader still needs a scoped query and a field projection.

### Hadia integration and transaction boundaries

### Phase 7.3 controller contract

All 17 handlers require the actor from `authenticate` at `req.user.user_id`.
Missing or invalid identity returns 401. There is no legacy `id` fallback.
Use canonical decimal strings from `"1"` through `"9223372036854775807"`
for internal user, outage, assignment, crew, diagnosis, root-cause category
and affected resource IDs. Reject numbers, signs, whitespace and leading zeros.
The proposed paths use internal IDs. Keep the public UUID `outage_reference`
separate. Confirm this convention and the following two POST bodies with the team.

- `/api/outages/:outageId/affected/:resource/:resourceId`
- `/api/outages/:outageId/crew-assignments/:assignmentId/accept`

Send exactly `{}` with no query parameters. Use the session cookie, exact
`Origin` matching `FRONTEND_URL`, `Content-Type: application/json` and
`X-GridWatch-Request: 1`. Apply `trustedRequest` on writes. Examples elsewhere
may omit headers for brevity.

| Operation | Required authorization result |
| --- | --- |
| List, detail and three histories | `{ allowed: true, scope, project }` with a callable safe projection |
| Assessment, association, four crew writes and three diagnosis writes | `{ allowed: true, scope }` |
| Status and classification | Literal `true` for the action and separately for applicable field assignment checks |
| Registration | Require `outages.create` for New. Reserve `outages.submit_report` for New to Reported |

The shared read adapters require request-local symbol scopes. Controller checks alone also accept nonempty plain objects.
Structural checks cannot prove that an adapter restricts rows. Phase 7.2
relationship evidence alone grants no access. Production adapters must enforce
permissions, record scope, membership and workflow policy, recheck under the
write transaction and project safe fields. No Administrator bypass applies.

The app mounts agent registration and owner history, scoped directory and detail,
and the [outage workflow](README.md#outage-workflow-access). Dispatcher list,
detail and actions require explicit server-side outage IDs. [Crew assignments](README.md#crew-assignment-management) and history require
assignments.read plus Dispatcher area or technician membership checks.
[Technician field work](README.md#technician-field-work) requires active membership, explicit outage scope and an Accepted assignment. Import `createOutageRouter` and
`outageGuards` from `src/routes/outage.routes.js` relative to server.
Guards enforce authentication, coarse permission keys and trusted writes.
Apply operation-specific record and workflow policies before invoking handlers.
Unknown operations fail closed.

An approved
`visibleIds(manager, userId, outageId)` must return canonical IDs on the
reader's snapshot. Agent reads additionally require ownership. Dispatcher reads use only explicit outage IDs.
Do not expose history or summaries without separate section disclosure checks.

Registration requires `writeAudit(manager, event)` to persist the allowlisted
action, actor ID and outage ID with a database timestamp on the supplied transaction and
return literal true. Failure rolls back both New and initial history.
Migration `src/database/migrations/1797897600000-CreateAuditLogs.js` creates
the audit log table. Outage registration always uses the persistent writer, independent of the employee audit setting.

Supply a trusted `disclosure` map keyed by `status-history`, `assignment-history`
or `diagnosis-history` only after row and field policies are approved. Each resolver
receives the transaction manager and the verified user and path IDs. In addition
to the persistence adapter grant, technician histories require explicit
`allowedStatuses` for active membership checks. No default policy is provided.
Use `outageJson` before handlers requiring an empty JSON object, including for
chunked bodies. Do not parse those bodies first with another parser.

The registration controller returns
only `outage_id`, `outage_reference`, `outage_type`, `priority`,
`severity` and `current_status` in `data`.

Keep authorize/read/commit adapters and revision checks. These helpers do
not produce the controllers' `{ allowed, scope, project }` grants. An adapter
must separately establish all required policy and scope before returning one.

Illustrative commit adapters below assume trustedRequest, authenticate and
the exact action gate have passed. Functions on `business` are pending module
responsibilities. Do not enable these paths without those implementations.

```js
// outages.repair
async function commitRepair(req, target, revision, validatedRepair, business) {
  const actor = req.user;
  return db.transaction(async m => {
    await business.lockRepairContext(m, target, actor.user_id);
    const context = await requireAssignmentDiagnosis(m, actor, target, ['Accepted']);
    await business.requireRepairScopeAndState(m, actor, context, revision);
    return business.writeRepairAndHistory(m, context, actor.user_id, validatedRepair);
  });
}

// outages.approve_restoration
async function commitApproval(req, outageId, revision, business) {
  const actor = req.user;
  return db.transaction(async m => {
    await business.lockReviewContext(m, outageId, actor.user_id);
    await requireIndependentReviewer(m, actor, outageId);
    await business.requireSupervisorScopeAndPendingSubmission(m, actor, outageId, revision);
    return business.approveAndRecordHistory(m, outageId, actor.user_id);
  });
}
```

These helpers perform reads and acquire no explicit write locks. A preliminary
check or a transaction alone cannot prevent authorization changes. All writers
must coordinate locks, including membership and permission editors. Use the
[database guide](OUTAGE_CREW_DATABASE.md) order for applicable rows:
outage, crew, assignment, technician profile, memberships, category, diagnosis.
Lock multiple rows in numeric ID order in PostgreSQL. Lock parent rows before
checking for conflicting new assignments or leaders. Revalidate discovered IDs
after acquiring locks. Coordinate account and grant locks in a shared order,
recheck eligibility, action grants, workflow and revision inside the transaction,
and use only its manager for every check, write and history event.

Geographic access, cross-area exceptions, designated supervisor eligibility,
leadership requirements per operation, status transitions and persistent audit
for workflow actions other than registration remain pending. Deny operations
without established scope. Do not infer user authority from a crew's home area
or the existence of a diagnosis.


## Branch handoff

- **Naqeeb** - infrastructure-api has list/get/create/update service-area
  handlers with no auth chain. Add the appropriate read/create/update gates,
  restrict list and ID queries and update route tests to send cookies and
  trusted headers. Guard archive operations separately if introduced.
- **Hadia** - hadia-outages contains controller factories, preparation services and validators.
  Supply `req.user.user_id` for reportedBy, assignedBy, recordedBy and actedBy.
  Validate target and assignment scope before persisting. Reconcile the test
  script in package.json and retain blank credential placeholders in
  .env.example when integrating. Include both test/ and tests/ in the combined
  team's test discovery.
- Run `node --test --test-concurrency=1 "test/*.test.js"` on this branch from
  server with a migrated disposable `gridwatch_migration_test` database.

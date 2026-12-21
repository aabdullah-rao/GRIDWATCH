# GRIDWATCH outage management API

For the mounted API, required If-Match header and server-only scopes, see the
[workflow contract](../../../README.md#outage-workflow-access). The controller
examples below describe internal capabilities. The mounted status handler permits
only submission and start of review. Save assessments separately before classification.

## Implementation and access

The [registration controller](controllers/outage.controller.js) calls
[prepareOutageData](services/outage.service.js) and an injected save operation.
Registration, listing, detail, classification, assessment, affected resource association,
status update and history controllers are implemented and unit tested
with injected dependencies. TypeORM adapters cover registration, listing, detail, resource and crew summaries,
status history, assignment history and diagnosis history. Summaries remain unmounted. See the mounted [technician contract](../../../README.md#technician-field-work) for field routes, audit and revision requirements.
The mounted [crew assignment routes](../../../README.md#crew-assignment-management)
use scoped assignment history and the approved leader and coverage rules.
That contract takes precedence over provisional controller examples below.
[prepareStatusChange](services/outage-status.service.js) prepares history
entries for the persistence adapter. The other nine operations are in the
[crew](controllers/crew-assignment.controller.js) and
[diagnosis](controllers/diagnosis.controller.js) controllers.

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

All 17 operations use the [approved authentication contract](../../../AUTH_INTEGRATION.md).
Run `authenticate` before each handler. The shared helper reads only
`req.user.user_id`, a positive decimal string from `"1"` to `"9223372036854775807"`
without leading zeros. It uses BigInt only to check the range and returns
the original string. A missing or invalid identity returns 401. The legacy
`id` property and client-supplied actor claims cannot establish identity.

Permission gates, record visibility and workflow checks remain separate.
**Pending** means the team must confirm access before connecting the route.

## Rabbia — request and response guide

Each link opens the operation's path template, body, success JSON, errors
and dependency contract. The request column supplies a concrete example
using outage 21, assignment 8, diagnosis 12 and zone 4. Substitute authorized
references from the backend. Examples are independent scenarios. Use the
linked example body unless the row says **none**. Only listing accepts query parameters.

Actors are workflow intentions from SAD UC-02–05 and §§5.2–5.3. They do
not resolve the broader access matrix in §3 or confer permissions. **Pending**
means no endpoint-specific role grant is agreed. **Any** means no fixed
current status check in this controller. Record authorization still applies.

| Operation and body | Example request | Intended actor | Required stored state | Success | 409 conflict |
| --- | --- | --- | --- | --- | --- |
| [Register](#register-an-outage) · report | `POST /api/outages` | Consumer-Service Agent | New record | 201 | None defined |
| [List](#list-outages) · none | `GET /api/outages` | Pending, scoped reader | Any | 200 | None |
| [Details](#get-outage-details) · none | `GET /api/outages/21` | Pending, scoped reader | Any | 200 | None |
| [Classify](#classify-an-outage) · optional reason and assessment | `POST /api/outages/21/classification` | Dispatcher | Under Review | 200 | Stale revision |
| [Assessment](#update-priority-and-severity) · both values | `PATCH /api/outages/21/priority-severity` | Pending, assessment editor | Any | 200 | Stale revision |
| [Link resource](#associate-affected-service-areas-zones-and-assets) · none | `POST /api/outages/21/affected/zones/4` | Pending, authorized for both records | Any | 200 | Duplicate or stale |
| [Status](#update-outage-status) · target and optional reason | `PATCH /api/outages/21/status` | Depends on step below | Valid source, e.g. Reported | 200 | Stale or unaccepted assignment on field step |
| [Status history](#retrieve-status-history) · none | `GET /api/outages/21/status-history` | Pending, history reader | Any | 200 | None |
| [Assign](#initial-crew-assignment) · crew ID | `POST /api/outages/21/crew-assignments` | Dispatcher | Awaiting Crew | 201 | Duplicate, known rejection or stale |
| [Accept](#accept-a-crew-assignment) · none | `POST /api/outages/21/crew-assignments/8/accept` | Authorized assigned member or leader | Assignment Pending | 200 | Already accepted or stale |
| [Reject](#reject-a-crew-assignment) · reason | `POST /api/outages/21/crew-assignments/8/reject` | Authorized assigned member or leader | Assignment Pending, outage Crew Assigned if returning to queue | 200 | Already rejected or stale |
| [Reassign](#reassign-a-rejected-assignment) · replacement crew ID | `POST /api/outages/21/crew-assignments/8/reassign` | Dispatcher | Awaiting Crew and prior Rejected | 201 | Replaced, duplicate or stale |
| [Assignment history](#retrieve-crew-assignment-history) · none | `GET /api/outages/21/crew-assignments/history` | Pending, history reader | Any | 200 | None |
| [Diagnosis](#record-a-diagnosis) · findings | `POST /api/outages/21/crew-assignments/8/diagnoses` | Authorized assigned technician | Assignment Accepted | 201 | Unaccepted or stale |
| [Repair](#record-repair-activity) · activity | `POST /api/outages/21/crew-assignments/8/diagnoses/12/repair-activities` | Authorized assigned technician | Assignment Accepted | 201 | Unaccepted or stale |
| [Root cause](#set-or-update-a-root-cause-category) · category ID | `PATCH /api/outages/21/crew-assignments/8/diagnoses/12/root-cause` | Authorized assigned technician | Assignment Accepted | 200 | Unaccepted or stale |
| [Diagnosis and repair history](#retrieve-diagnosis-and-repair-history) · none | `GET /api/outages/21/crew-assignments/8/diagnoses` | Pending, history reader | Any linked pair | 200 | None |

For generic status changes the proposed actors are the agent for New → Reported,
the dispatcher for Reported → Under Review and Classified → Awaiting Crew,
an authorized dispatcher or supervisor for Under Review → Cancelled, the
authorized crew member or leader for starting response and the authorized
technician for starting repair. See the [seven blocked pairs](#transitions-blocked-by-the-generic-status-controller).
Never offer those as generic updates. Assignment states are `Pending`,
`Accepted`, `Rejected`, `Withdrawn` and `Completed`. No withdraw or complete
handler exists. Acceptance does not start field response.

**Frontend integration gap.** Assignment creation returns crew ID and state,
and diagnosis creation returns a diagnosis timestamp. Neither returns its
new record ID. Agree on how the UI obtains these references before linking
follow-up actions. Never infer IDs from timestamps or array order. Treat
empty history as a successful read, refresh on conflict and do not retry
writes blindly. Keep the UI disconnected until protected routes are available.

## Integration handover

### Naqeeb — scoped reads and transactions

Use each operation's named adapter signatures below. They describe values
passed between JavaScript functions, not required column names. Return path
IDs as matching strings. Read the stored state, relationships and opaque
revision together. A token must detect intervening changes even if the state
later returns to its original value. Use the same authorization scope when
reading and writing.

- Registration calls `persistOutage(preparedData)`. See [registration](#register-an-outage)
  for the transaction and six-field response. Zone and asset links are separate operations.
- For revision-based writes recheck access, record links, current state and
  revision within the transaction. Roll back on failure. Return `committed`
  only after success, `conflict` for stale state and `duplicate` only where
  the operation below handles it. Keep status and matching history together.
  Include new assignment history on both initial and replacement writes.
  Check prior rejections even when the initial snapshot omits `previous`.
- For field steps return the caller's exact assignment in the outage snapshot.
  For diagnosis, repair and root-cause writes return `assignmentStatus`
  alongside the matching IDs and token. Cover assignment revision changes,
  including withdrawal, in each write. See [field prerequisites](#accepted-assignment-before-field-work).
- Future restoration storage must identify each submission and preserve
  its submitter through rejection, retry and resubmission. Verify the same
  pending request at decision time. Keep physical restoration, action history
  and approval times separate. No restoration write adapter exists yet.
- Confirm outage–zone/asset links, diagnosis–assignment linkage, repair
  cardinality, work-order links to materials and permits, template responses,
  outgoing/incoming shifts and linked pending records. Test rollback, duplicate
  races and concurrent changes with real adapters before mounting routes.

### Abdullah — identity, permission and audit

- Authenticate before every handler. Supply the verified `req.user.user_id`
  and the trusted user context. Protect registration explicitly because its
  controller only checks identity. Agree on public versus internal identifiers.
- Status and classification checks require literal `true`. Field steps
  additionally require `authorizeFieldAssignment(user, id, assignmentId, target)`.
  Other scoped operations require `{ allowed: true, scope }` with non-null
  scope. Readers also require `project`. Restrict both rows and fields,
  including free-text reasons and technician or customer information.
- Check actual membership, eligibility, current assignment, applicable safety
  conditions and the requested action. Distinguish replacement from initial
  access. An accepted assignment on its own grants no permission.
- Agree how to audit authenticated actor, record, action, transition, time,
  required reason and approval reference for sensitive writes. Workflow
  history and security audit have separate purposes. Registration accepts a transactional audit callback.
  Audit storage remains pending. Recheck approval separation using the stored submitter.

### Entire team — decisions before production

Confirm route names, role grants, auth transport, ID discovery, read projections,
history pagination, error conventions and timezones with Rabbia. Resolve crew leader
versus member access, active crew cardinality, rejection coverage and replacement
policy. Decide whether arrival is recorded independently, what repair evidence
is mandatory, how temporary restoration works and who may close an outage.
Agree on safety applicability, expiry, shift acknowledgement, material usage
links, SLA clock rules and notification recipients before enabling those flows.
The following table covers the eight outage operations. Crew and diagnosis
sections below give their own readiness checks.

| Operation | Required before production |
| --- | --- |
| Register | The mounted router checks outages.create and requires audit confirmation. |
| List | Connect the approved scope resolver and verify scoped counts and pages in PostgreSQL. |
| Details | Connect trusted record authorization and verify overview queries in PostgreSQL. |
| Classify | Decide whether to expose a separate route and align permissions with status and assessment writes. |
| Assessment | Approve partial update behaviour and conditional writes. |
| Associate resources | Approve outage relationships, area derivation and uniqueness enforcement. |
| Change status | Verify transition authorization and atomic history writes under concurrency. |
| Read history | Connect the history disclosure policy and verify PostgreSQL ordering. Actors and reasons remain private. |

Integration requires verified identity, authorization, scoped persistence,
protected routes and database-backed tests. Unit mocks cannot verify rollback,
concurrent writes or actual record visibility. The transition handlers share
one workflow. Several write handlers still repeat authentication, ID and
conflict checks. Keep those responses consistent when wiring the adapters.

## Shared request and error handling

Use JSON. Use an internal BIGINT string for `:outageId`. For each item request the server
should resolve the outage and check access. No query parameters are defined
unless listed. All operations depend on verified identity and authorization.

These responses apply across the request guide. Exact handler messages
include the examples below. Unexpected exceptions and unconfirmed revision
writes go to `next(error)`. The final middleware response is not specified here.

| HTTP | When | Example message |
| --- | --- | --- |
| 400 | Invalid ID, body, unsupported parameters or invalid step | `Invalid outage identifier.` |
| 401 | Missing authenticated identity on any operation | `Authentication required.` |
| 403 | Denied or incomplete grant on operations other than registration | `Access denied.` |
| 403 | Generic update attempts a restricted step | `This transition requires a dedicated workflow.` |
| 404 | Missing or mismatched linked records on item operations | `Assignment not found for this outage.` |
| 409 | See the operation's conflict column | `An accepted assignment is required.` |

Registration itself implements only 400 and 401 errors. List has no 404.
Read handlers have no conflict response. Display the returned `message`.
Example registration error (400) with other required values valid

```json
{"success":false,"message":"description is required.","data":null}
```

## Register an outage

`POST /api/outages` creates a New outage. The controller and adapter are ready for isolated use.
Example request

```json
{"outage_type":"unplanned","description":"Power interruption","priority":"high","severity":"major"}
```

The [outage validator](validators/outage.validator.js) requires an object
with all four fields above. Use these exact values.

| Field | Accepted input |
| --- | --- |
| outage_type | planned, unplanned |
| description | Nonblank string, trimmed on preparation |
| priority | low, medium, high, critical |
| severity | minor, moderate, major, critical |
| customer_name, customer_phone | Optional strings or null, at most 120 and 30 characters respectively after trimming |
| customer_email | Optional valid email up to 254 characters or null |
| planned_start_at, estimated_restoration_at | Optional date strings accepted by Date.parse or null |

Omitted optional fields become null. The controller ignores body
`reported_by`. Invalid input returns 400. Saving requires an outage record
linked to the verified `req.user.user_id`. Example HTTP 201 after commit

```json
{"success":true,"message":"Outage created successfully.","data":{"outage_id":"21","outage_reference":"33463f11-8ee0-41d2-95ca-8dc17c7e81b2","outage_type":"unplanned","priority":"high","severity":"major","current_status":"New"}}
```

Only these six data fields are public. BIGINT IDs remain decimal strings.
Customer information, reporter identity and database metadata stay private.

The [registration adapter](persistence/outage-registration.js) uses the existing
DataSource. Inject `createPersistOutage(authorizeRegistration)` into the controller.
Before mounting, require trusted requests, authentication and `outages.create`.
The injected policy must check registration access in the transaction using
`(manager, reporterId, preparedData)`. Only explicit true permits a write.
See the router contract in [AUTH_INTEGRATION.md](../../../AUTH_INTEGRATION.md). Persistent audit storage is mandatory for registration.

One READ COMMITTED transaction saves the outage with a generated UUID and
status New, then inserts initial history from null to New with the same reporter
as changed_by. Any failure rejects the transaction. Only PostgreSQL 23505 on
the outage reference constraint triggers a fresh transaction with a new UUID
(three total attempts). The controller waits for commit before sending 201.
New to Reported requires separate authorization (`outages.submit_report`).
Associate zones and assets separately after registration.

Isolated tests mock TypeORM. Verify real generated IDs, constraints, rollback
and concurrency against PostgreSQL before enabling the route.

## Read controller dependencies

These are internal injection contracts for the unmounted handlers. The
frontend never supplies an authorization scope, identity or field selection.

- All read handlers require a valid authenticated user ID (401 if missing or invalid)
  and reject a supplied body (400). Detail and history reject all query keys.
- Authorization receives the verified user context. For detail and history it also
  receives the validated reference. A grant must contain `allowed: true`,
  a non-null `scope` and a `project` function. Denied or incomplete grants
  return 403 before any read.
- The read operation must enforce the supplied scope. The authorization
  dependency's `project` function must return only permitted records and
  fields. The controller never falls back to the raw result. Dependency
  failures go to Express error middleware.

Production wiring requires approved role and record visibility rules,
field disclosure rules, trusted authorization and scoped database reads.
Detail lookups hide whether an out-of-scope record exists.

## List outages

`GET /api/outages` accepts no body. The controller validates the following
query parameters. The TypeORM adapter is implemented. Production authorization and route wiring are pending.

| Parameter | Accepted values |
| --- | --- |
| page | Positive decimal integer, default 1 |
| limit | Positive decimal integer, default 20, maximum 100 |
| search | Trimmed, case-insensitive literal substring of outage_reference only. Empty means no search |
| outage_type | planned, unplanned |
| priority | low, medium, high, critical |
| severity | minor, moderate, major, critical |
| current_status | New, Reported, Under Review, Classified, Awaiting Crew, Crew Assigned, Response In Progress, Repair In Progress, Pending Restoration Approval, Restored, Closed, Cancelled |

Combine filters with AND. Enum spelling and case must match. Example request

```http
GET /api/outages?page=1&limit=20&search=33463F&outage_type=unplanned&priority=high&severity=major&current_status=Under%20Review
```

Example HTTP 200 with top-level Service Areas pagination metadata

```json
{
  "success": true,
  "message": "Outages retrieved.",
  "data": [{
    "outage_id": "9223372036854775807",
    "outage_reference": "33463f11-8ee0-41d2-95ca-8dc17c7e81b2",
    "outage_type": "unplanned",
    "priority": "high",
    "severity": "major",
    "current_status": "Under Review",
    "created_at": "2026-12-01T12:00:00.000Z"
  }],
  "meta": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
}
```

Invalid queries return 400 with `{"success":false,"message":"Invalid outage list query.","data":null}`.
Use each key once. Arrays, nested values, unknown keys (including actor and
sort keys), invalid enums, signs, leading zeros, fractions, unsafe integers
and unsafe offsets are rejected. Missing identity returns 401. Denied or
incomplete grants return 403 before persistence.

1. Require authentication and the `outages.read` gate when wiring the route.
   `authorizeList(req.user)` must supply an allowed grant, scope and projection.
2. `readList(scope, options)` receives numeric page, limit and offset
   (`(page - 1) * limit`), trimmed search and only the supplied enum filters.
   Apply record access **before** filters, counting and pagination. Return
   `{ records, total }` from the same authorized, filtered set. Count all
   matches before paging. Order by `created_at DESC, outage_id DESC` for
   newest first with deterministic ties. No client sorting.
3. `grant.project(records)` must preserve the authorized page size and order.
   Supply decimal-string BIGINT IDs and valid Date objects or UTC timestamps
   ending in Z. The controller exposes only the seven fields above, formats
   UTC timestamps, and calculates totalPages as the ceiling of total / limit.
   Zero matches means an empty array and zero pages. Past the last page the
   array is empty and the original total is retained. Inconsistent counts,
   page sizes or invalid projected fields go to error middleware.

### Listing persistence and access

Inject the [listing adapter](persistence/outage-list.js) as
`readList = createReadList(resolveOutageIds)`. Its second factory argument
defaults to the application DataSource. Tests inject a mock instead.

The following is a local interface for isolated testing, pending Abdullah's
shared record-level authorization contract. The trusted grant uses an opaque
JavaScript Symbol as its scope, as in the controller tests. Never deserialize
scope from the request. The mandatory backend dependency
`resolveOutageIds(manager, scope)` must verify the exact token for the caller
and return only authorized decimal-string outage IDs using the supplied
transaction manager. Return null for unknown tokens (403) and an empty array
for valid access with no visible outages. Missing or malformed scopes and
invalid ID lists fail closed. No role rules or SQL fragments come from scope.

The adapter binds the ID array with PostgreSQL ANY, then adds AND conditions
for the supplied filters. Reference search uses a bound ILIKE pattern with
literal percent, underscore and backslash characters. For example,
`GET /api/outages?page=2&limit=10&search=A%25B&priority=high` searches for
the literal substring `A%B` ignoring case and skips ten matching records.

The same query builder counts first, then orders and pages only the seven
fields in the response example. REPEATABLE READ keeps the count and page
on one snapshot so concurrent writes cannot change the matching set between
the two statements. Separate page requests use separate snapshots and may
see shifted results. Large authorization ID lists can consume memory and
should be reviewed with Abdullah before production rollout.

Isolated mocks cover query construction and controller behaviour. Verify
actual PostgreSQL ID binding, matching, access restrictions, timestamp ties
and concurrent writes with integration tests before exposing this route.

Future additions include affected service area and assigned crew summaries,
description and service area search, service area and reporting date filters,
version fields and record-specific allowed actions.

## Get outage details

`GET /api/outages/:outageId` is mounted for the reporting agent. Use the internal
`outage_id` from registration or listing, a positive decimal BIGINT string
without leading zeros, up to `9223372036854775807`. The public
`outage_reference` is not a route ID. No request body or query parameters.

Example request and HTTP 200 response

```http
GET /api/outages/21
```

```json
{
  "success": true,
  "message": "Outage retrieved.",
  "data": {
    "outage_id": "21",
    "outage_reference": "33463f11-8ee0-41d2-95ca-8dc17c7e81b2",
    "outage_type": "unplanned",
    "priority": "high",
    "severity": "major",
    "current_status": "Under Review",
    "created_at": "2026-12-01T12:00:00.000Z"
  }
}
```

Before mounting, require authentication, `outages.read` and approved
record-level checks. `authorizeDetail(req.user, outageId)` must grant access
with a trusted scope and a projection. Inject `createReadDetail(resolveOutageIds)`
from [the shared read adapter](persistence/outage-list.js) as
`readDetail(outageId, scope)`. It reuses the listing scope token and resolver
in a REPEATABLE READ transaction. An empty scope result or an ID outside
the allowed set returns null without an existence lookup. Otherwise the
query binds both the internal ID and permitted ID array. Only the seven
fields above are selected. The controller checks the ID before and after
projection and never returns the raw entity.

- 400 for invalid IDs, supplied bodies or query parameters. An injected
  identifier check may further restrict the valid BIGINT range.
- 401 for missing or invalid authenticated identity.
- 403 for denied or incomplete grants, invalid scopes or a withheld projection.
- 404 with `Outage not found.` for both absent and out-of-scope rows.
- Malformed results, mismatched IDs and database errors go to error middleware.

Only `created_at` is included and required, formatted in UTC. It never stands
in for `reported_at`. The entity also has nullable `planned_start_at`,
`estimated_restoration_at`, `actual_restoration_at` and `restoration_type`.
These fields and `reported_at` are excluded pending approval. Preserve null
for optional values if approved later. Description, customer information,
reporter identity, metadata and version fields are excluded.

The seven-field overview excludes related summaries, operational histories
and per-record actions. Production scope and field-access integration and
PostgreSQL verification are pending.

## Related summaries (isolated readers only)

[Summary readers](persistence/outage-summaries.js) are internal dependencies.
No routes or extra fields on listing or detail have been added.

- `createReadResources(resolveOutageIds, authorize)` returns a reader taking
  `(outageId, scope)`. Two joined queries read affected zones and assets.
  `OutageAffectedZone.zone` links by zone_id to `Zone.service_area` via
  service_area_id. `OutageAffectedAsset.asset` links by asset_id to
  `Asset.zone` via required zone_id and then the same service area.
  The optional feeder is unnecessary. An asset's zone does not automatically
  become a directly affected zone. Deduplicate each array by its own ID.
- `createReadCrews(resolveOutageIds, authorize)` takes the same dependencies
  and returns a reader with the same arguments. One query joins
  `CrewAssignment.crew` by crew_id. Return one entry per crew_assignment_id,
  including repeated attempts with distinct IDs. Preserve assignment_status.
  Active-only summaries and multiple-active-crew rules await team approval.

Each reader checks the outage using the listing/detail scope in a REPEATABLE
READ transaction. Missing or invisible outages return null. The separate
trusted callback `authorize(manager, scope, outageId, section)` must verify
full disclosure of the exact section, fields and associations, including
derived area paths. This is a provisional dependency for isolated testing.
It must return `complete: true`, matching `outageId` and `section`, and exact,
unique decimal-string ID lists for that outage in the same snapshot.

| Section | Required lists |
| --- | --- |
| resources | zoneIds (direct links), assetIds, areaIds (both paths) |
| crews | assignmentIds, crewIds |

Never use request data to supply grants. Deny partial visibility, unknown
scope or missing permission. Only certify empty lists after confirming no
links. Queries bind the outage ID and authorized IDs. Mismatches fail closed.
Do not expose internal metadata, technician details, actors or reasons.

Proposed resource example using the actual display fields

```json
{
  "affected_service_areas": [{"service_area_id":"11","area_name":"North"}],
  "affected_zones": [{"zone_id":"12","zone_code":"Z1","zone_name":"Hill"}],
  "affected_assets": [{"asset_id":"14","asset_tag":"A1","asset_name":"Transformer"}]
}
```

Proposed crew example

```json
[{"crew_assignment_id":"31","crew_id":"41","crew_code":"C1","crew_name":"Alpha","assignment_status":"Pending"}]
```

Confirm proposed aliases service_area_name and asset_code with Rabbia.
The schema uses area_name and asset_tag. Confirm disclosure policy with
Abdullah and verify joins, scope and snapshot consistency in PostgreSQL
before integration. Current tests use mocked TypeORM dependencies only.

## Classify an outage

`POST /api/outages/:outageId/classification` is provisional. The implemented
`classifyOutageController` shares the status transition handler and fixes
the target to Classified. No body is required. Example request
`{"reason":"Review complete"}`. An optional priority and severity pair
uses the same validator as registration and assessment. Omission preserves
the assessment. Partial pairs, invalid values and extra fields (including
actor, status and revision overrides) return 400.

1. Require authenticated identity (401) and a validated outage ID (400).
   Use `readStatus(id, user)` for a scoped status and revision snapshot
   (404 when missing).
2. Require `authorizeClassification(user, id, status, target, assessment)`
   to approve the transition and any requested assessment change (403).
   The assessment argument is null when omitted. Use `prepareStatusChange`
   with the authenticated actor and stored state. Only Under Review can
   become Classified. Invalid transitions or reasons return 400.
3. Call `commitClassification(id, token, change, assessment)` once.
   Apply the status transaction contract below, including the optional
   assessment in the same transaction as classification and one history
   entry. Return 409 on conflict and 200 only after explicit commit.
   Roll back all changes and throw on failure.

Confirm the separate endpoint and accepted fields with the team. No category
is defined. Generic status updates cannot classify an outage. Use the
classification handler so its permission and transaction checks run. Example 200

```json
{"success":true,"message":"Outage classified.","data":{"from_status":"Under Review","to_status":"Classified"}}
```

## Update priority and severity

`PATCH /api/outages/:outageId/priority-severity` changes the assessment.
Example body `{"priority":"critical","severity":"major"}`. The
`updateOutagePrioritySeverityController` provisionally requires both fields.
Partial and empty requests return 400 pending team approval. Registration
and assessment share `validatePrioritySeverity` and the value sets above.
Invalid values, malformed bodies and invalid outage references return 400.
Only priority and severity are passed as changes. Status stays unchanged.

1. Require the authenticated actor (401) and validate the path reference
   with `isValidId`. Require `authorizeAssessment(user, id, change)` to
   grant write access with `allowed: true` and a non-null scope (403 otherwise).
2. `readAssessment(id, scope)` must return a scoped revision snapshot
   containing an opaque token or null for a missing outage (404).
3. `commitAssessment(id, token, change, actor, scope)` must enforce the
   scope and revision, save both fields together and return `committed`
   only after success. Return `conflict` on stale state (409). Missing tokens,
   unconfirmed writes and exceptions go to error middleware.

Production requires approved assessment permissions, scoped persistence
and a revision strategy. Confirm partial-update behaviour and the adapter
contract before mounting. Example 200

```json
{"success":true,"message":"Assessment updated.","data":{"priority":"critical","severity":"major"}}
```

## Associate affected service areas, zones and assets

`POST /api/outages/:outageId/affected/:resource/:resourceId` requests one
association. The `associateAffectedResourceController` accepts
path parameters and `{}`. Other bodies or query parameters return 400. Authentication
is required (401). The actor comes exclusively from the verified context.

| Resource segment | Existing infrastructure | Outage support |
| --- | --- | --- |
| `zones` | Each zone references a service area via `service_area_id`. | Scoped link writes enabled. |
| `assets` | Each asset references a zone via `zone_id`. | Scoped link writes enabled. |
| `service-areas` | A zone identifies its parent area. | Direct writes disabled. Summaries derive areas through zones and assets. |

OutageAffectedZone and OutageAffectedAsset store links. There is no direct service-area link.
The controller neither creates direct links by default nor infers which
parent resources are affected. Only zone and asset links are enabled.

### Association dependencies

1. Inject `associations` as a Map keyed by approved resource segment.
   Unknown or unconfigured segments return 400. Validate the outage with
   the shared identifier validator and the resource with the selected
   adapter's `isValidId(resourceId)` (400). IDs remain strings to preserve
   bigint precision.
2. Given `target = { outageId, resource, resourceId }`, require
   `authorizeAssociation(user, target)` to grant write permission for the
   pair with `allowed: true` and a non-null scope (403 otherwise).
3. `adapter.read(target, scope)` checks both records. Return boolean
   `outageExists` and `resourceExists` (404 for either missing). When both
   exist, include boolean `linked` and an opaque revision token named
   `token`. An existing link returns 409 without writing.
4. `adapter.commit(target, token, actor, scope)` must atomically verify
   scope, existence, revision and uniqueness and persist only the association.
   Leave infrastructure records unchanged. Return `committed` after commit,
   `duplicate` for a concurrent duplicate or `conflict` for stale state
   (both 409). Roll back and throw on failure. Unexpected outcomes and
   exceptions go to error middleware.

These are internal adapter contracts. Confirm relationship cardinality,
service area derivation, cross-resource rules, permissions, ID formats,
duplicate responses and concurrency enforcement before enabling any adapter.
Real transaction and uniqueness guarantees still require database testing.
Example 200

```json
{"success":true,"message":"Affected resource associated.","data":null}
```

## Update outage status

`PATCH /api/outages/:outageId/status` requests a transition. Proposed
body `{"to_status":"Under Review","reason":"Review started"}`.
The `updateOutageStatusController` accepts only `to_status` and
`reason` as inputs to the change. Client claims about the actor, current
status, timestamp and concurrency token are ignored. Example 200 after commit

```json
{"success":true,"message":"Status updated.","data":{"from_status":"Reported","to_status":"Under Review","reason":"Review started"}}
```

### Status checks and responses

1. Require an authenticated user ID (401), a nonblank path reference
   accepted by the injected `isValidId` and a nonblank target string (400).
2. Call `readStatus(id, user)` for a caller-visible snapshot
   `{ status, token }`. A missing result returns 404. The opaque token must
   identify the observed revision, even if a later change restores the same
   status. A missing token stops the write.
3. Require `authorizeTransition(user, id, status, target)` to return true
   for this outage and transition. Otherwise return 403 without state data.
4. Reject the restricted pairs below with 403 even if general authorization
   succeeds. Only the dedicated classification handler can select its own
   classification path. A request body cannot enable it.
5. Use `prepareStatusChange` with the stored status, requested target,
   authenticated actor and optional reason. Invalid transitions and non-string,
   non-null reasons return 400. Blank reasons become null. The current status
   rules have no mandatory reason. The separate crew assignment validator
   requires `rejection_reason` for rejection. Rejection never automatically
   cancels an outage. Crew Assigned can return to Awaiting Crew.

### Accepted assignment before field work

Requirements §10.1 (p. 25) places crew acceptance before field work. SAD
UC-05 (p. 23) requires an accepted assignment, technician access and applicable
safety checks. SAD §5.2 (p. 40) distinguishes starting response from starting
repair. Accepting an assignment does not start either step automatically.

- For Crew Assigned → Response In Progress and Response In Progress →
  Repair In Progress, `readStatus(id, user)` must also return a scoped
  `assignment` for the caller. For example, when the requested ID is
  `'12'`, the snapshot could contain
  `assignment: { outageId: '12', assignmentId: '7', status: 'Accepted' }`.
  The outage must match, `isValidAssignmentId` must validate the string ID,
  and `authorizeFieldAssignment(user, id, assignmentId, target)` must return
  true in addition to general transition authorization. Missing assignment,
  mismatched linkage or missing permission fails closed (403).
- Diagnosis recording, repair recording and root-cause updates use their
  existing operation-specific authorization and scoped context reads. Each
  read must include `assignmentStatus: 'Accepted'` from the exact linked
  assignment alongside the matching IDs and token. Existing missing or
  mismatched record checks still return 404. History reads are unchanged.
- Missing or non-Accepted status on an otherwise valid record returns 409
  without a write. For example, a stored Pending assignment blocks work even
  if a client claims acceptance. Status requests ignore that claim and the
  three field write bodies reject extra fields.

These are internal adapter contracts. The team must define how to resolve
the caller's assignment when multiple crews are possible and who may act
on it. Never select an arbitrary accepted assignment. Deny unresolved access.
Authorization must include applicable safety and permit checks. Acceptance
alone is insufficient. Production transactions must recheck actor access,
safety, assignment linkage and acceptance, plus the relevant assignment and
record revisions before writing. Reject stale or withdrawn assignments and
roll back all related changes. Mocked tests cannot guarantee these checks.

### Atomic persistence contract

Call `commitStatusChange(id, token, change)` once. For the two field steps
pass the verified assignment ID as a fourth argument. These are internal
adapter arguments. The controller does not choose a database schema.

- In one transaction, conditionally update the identified outage only if
  its revision and `change.from_status` still match. Advance the revision
  and set the status to `change.to_status`.
- Record exactly one matching history entry for that outage with
  `from_status`, `to_status`, `acted_by`, `acted_at` and normalized
  `reason` from the prepared change.
- Return `committed` only after both writes commit. A stale snapshot must
  leave both unchanged and return `conflict` (409). Refresh the outage and
  reassess the transition before resubmitting.
- Roll back on either write failure and reject the operation. Exceptions
  and unrecognized outcomes go to error middleware without a success response.

Production requires approved outage and history storage, a revision strategy,
scoped reads, transition permissions and a transaction adapter. Confirm the
identifier format, conflict response and any additional reason requirements
with the team. Unit tests use mocks. Verify rollback and concurrent writers
against the database before enabling the route.

The [transition validator](validators/outage-status.validator.js) accepts
these exact pairs. They do not grant permission to perform an action.

| Current | Allowed next |
| --- | --- |
| New | Reported |
| Reported | Under Review |
| Under Review | Classified, Cancelled |
| Classified | Awaiting Crew |
| Awaiting Crew | Crew Assigned |
| Crew Assigned | Awaiting Crew, Response In Progress |
| Response In Progress | Repair In Progress |
| Repair In Progress | Pending Restoration Approval |
| Pending Restoration Approval | Repair In Progress, Restored |
| Restored | Closed |

Closed and Cancelled have no outgoing transitions in the validator.

### Transitions blocked by the generic status controller

The shared validator still describes valid workflow steps. The generic
handler checks the stored starting state and requested destination together
before calling persistence. A blocked request writes neither status nor history.

| From | To | Required operation |
| --- | --- | --- |
| Under Review | Classified | Dedicated classification |
| Awaiting Crew | Crew Assigned | Initial assignment or reassignment after rejection |
| Crew Assigned | Awaiting Crew | Dedicated rejection with reason and coverage decision |
| Repair In Progress | Pending Restoration Approval | Submission, currently unavailable |
| Pending Restoration Approval | Repair In Progress | Supervisor rejection, currently unavailable |
| Pending Restoration Approval | Restored | Independent supervisor approval, currently unavailable |
| Restored | Closed | Closure, currently unavailable |

For example, Classified → Awaiting Crew still goes through the regular
authorization, validation and commit checks.

## Retrieve status history

`GET /api/outages/:outageId/status-history` is read-only for the reporting agent.
Use the positive decimal-string outage_id. No body, query keys or pagination.

```http
GET /api/outages/21/status-history
```

Example HTTP 200

```json
{
  "success": true,
  "message": "Status history retrieved.",
  "data": [
    {"from_status": null, "to_status": "New", "acted_at": "2026-12-17T08:00:00.000Z"},
    {"from_status": "New", "to_status": "Reported", "acted_at": "2026-12-17T08:05:00.000Z"}
  ]
}
```

| OutageStatusHistory column | Use |
| --- | --- |
| outage_id | Foreign key to Outage.outage_id, bound to the requested ID |
| outage_status_history_id | Internal BIGINT key for scope, validation and tie-breaking |
| from_status, to_status | Returned unchanged, including null for the initial transition to New |
| changed_at | Returned as acted_at in ISO 8601 UTC |
| changed_by, change_reason | Never selected. Actor and reason disclosure lack approval |

Inject [createReadHistory](persistence/outage-status-history.js) with
`(resolveOutageIds, authorize)` to supply `readHistory(outageId, scope)`.
The default DataSource can be replaced with a mock in tests.

1. The authenticated controller requires `authorizeHistory(user, outageId)`
   to grant access with a trusted scope and projection. Invalid ID or input
   returns 400, missing identity 401 and denied or incomplete grants 403.
2. Reuse the scoped outage check and REPEATABLE READ transaction. Missing
   and out-of-scope outages both return null to the controller (404).
3. Visibility of the outage alone is insufficient. The provisional trusted
   callback `authorize(manager, scope, outageId, 'status-history')` must verify
   disclosure and return complete: true, matching outageId and section,
   and historyIds containing the exact permitted decimal-string event IDs.
   Only certify an empty list when there are no events. Deny incomplete
   access instead of silently returning an empty timeline.
4. Bind both the outage ID and event IDs in the same query. Following
   OUTAGE_CREW_DATABASE.md, order by changed_at then outage_status_history_id.
   Ascending direction is provisional. The projection must preserve order.
   A verified empty result returns 200 with data: []. Withholding every
   returned event gives 403. Invalid rows, mismatched IDs and database
   failures propagate to error middleware.

Production needs approved history access rules, trusted resolver and policy
wiring, and a protected route. Mock tests check query construction and
responses. Verify BIGINT array binding, actual tie ordering and snapshot
consistency against PostgreSQL before rollout.

## Initial crew assignment

Proposed `POST /api/outages/:outageId/crew-assignments`. The
[controller](controllers/crew-assignment.controller.js) is unit tested
and unmounted. Example request using an illustrative crew identifier

```json
{"crew_id":"5"}
```

Example 201 after a confirmed commit

```json
{"success":true,"message":"Crew assigned.","data":{"crew_id":"5","status":"Pending"}}
```

### Request and workflow

- Require the authenticated assigner (401). Only `crew_id` is accepted in
  the body. Query parameters, assigner overrides, client statuses and
  invalid references return 400. Use injected `isValidId` and `isValidCrewId`.
- The assignment validator and tests support Pending. The factory requires
   explicit server configuration of `initialStatus: 'Pending'` as described
   in SAD UC-03. `prepareCrewAssignment` uses
  the authenticated ID. `prepareStatusChange` uses the same actor and the
  stored state for Awaiting Crew → Crew Assigned (400 for invalid transitions).
- `authorizeAssignment(user, outageId, crewId)` must authorize the specific
  pair and transition, returning `allowed: true` and a non-null scope.
  Denied or incomplete grants return 403 before persistence.
- `readAssignment(outageId, crewId, scope)` checks both records. Missing
  outage or crew returns 404. For existing records the scoped snapshot
  contains `outageExists`, `crewExists`, outage `status`, an opaque revision
  `token` and a boolean `duplicate` from the approved active assignment rule.
  A duplicate returns 409. An incomplete snapshot prevents the write.

### Atomic persistence and approvals

`commitAssignment(outageId, token, assignment, change, scope)` must recheck
scope, both records, revision, current state and active duplicates within
one transaction. Create the assignment linked to the outage, crew and
assigner, update the outage and record one matching history entry linked
to the outage and actor. Return `committed` only after all writes commit.
Concurrent duplicates and stale revisions return `duplicate` or `conflict`
(409) with no partial writes. Roll back failures and throw. Exceptions
and unconfirmed outcomes go to error middleware.

The inspected schema lacks crew and assignment entities. Confirm the API
path, identifier formats, initial status, role and eligibility policies,
cardinality, active duplicate definition and database transaction strategy.
The general status handler blocks assignment and return after rejection.
Database rollback and concurrency require integration tests.

## Accept a crew assignment

Proposed `POST /api/outages/:outageId/crew-assignments/:assignmentId/accept`.
The controller is unit tested and unmounted. Example with illustrative IDs
and an empty JSON object without query parameters

```http
POST /api/outages/21/crew-assignments/8/accept HTTP/1.1
Host: localhost
Origin: http://localhost:5173
Content-Type: application/json
X-GridWatch-Request: 1

{}
```

Send the authenticated session cookie and substitute the configured frontend origin.
Example 200 after commit

```json
{"success":true,"message":"Assignment accepted.","data":{"status":"Accepted"}}
```

1. Read the authenticated actor from the verified request context (401).
   Validate both path IDs. Invalid IDs, bodies and query keys return 400.
2. `authorizeAcceptance(user, outageId, assignmentId)` must explicitly allow
   the pair and supply a non-null scope. Otherwise return 403 before reading.
3. `readAcceptance(outageId, assignmentId, scope)` must check both records
   and their relationship. Return null if either is missing or the assignment
   belongs elsewhere. Otherwise return the two IDs as canonical path strings,
   the stored assignment status and an opaque revision token. Missing and
   mismatched pairs share one 404 response.
4. Only Pending → Accepted is allowed. Already accepted returns 409.
   Other states return 400. The assignment service prepares the transition,
   authenticated actor and timestamp. Acceptance leaves the original assigner
   and outage status unchanged. It does not start field response.
5. `commitAcceptance(outageId, assignmentId, token, history, scope)` must
   recheck access, linkage, revision and Pending status inside one transaction.
   Update the assignment and append exactly one acceptance history entry.
   Return `committed` only after both succeed. Stale or duplicate attempts
   return `conflict` or `duplicate` (409) without writing. Roll back on
   failure and throw. Errors and unconfirmed writes go to error middleware.

Confirm the route, identifier formats, authorized actors, membership checks,
assignment history storage and concurrency strategy before integration.
These adapter arguments do not define database columns. Verify atomicity and
simultaneous acceptance against the database once available.

## Reject a crew assignment

Proposed `POST /api/outages/:outageId/crew-assignments/:assignmentId/reject`.
The handler is unit tested and unmounted. Example JSON request

```json
{"rejection_reason":"Access road blocked"}
```

Example 200 after commit

```json
{"success":true,"message":"Assignment rejected.","data":{"status":"Rejected"}}
```

1. Require the verified actor (401) and validate both path IDs. Accept only
   `rejection_reason` in the body and no query parameters (400).
2. `authorizeRejection(user, outageId, assignmentId)` must explicitly grant
   access to the pair and provide a scope (403). Use
   `readRejection(outageId, assignmentId, scope)` to verify both records and
   their relationship. Return null for a missing pair. Missing or mismatched
   IDs give the same 404 response.
3. The scoped result supplies `outageId`, `assignmentId`, assignment
   `status`, `outageStatus`, a revision `token` and a server-side policy
   decision named `returnToAwaitingCrew`. These are adapter values.
   Only Pending → Rejected is allowed. An existing rejection gives 409.
   Other states or a missing, blank or non-string reason give 400.
4. The assignment service trims the reason and records the authenticated
   actor and time. If the policy decision is true, require Crew Assigned
   and prepare the change to Awaiting Crew. If false, pass null for the
   outage change and leave outage status and history untouched. A missing
   decision blocks the write. Rejection never cancels or deletes an outage.

### Transaction and approvals

`commitRejection(outageId, assignmentId, token, rejection, outageChange, scope)`
must recheck access, linkage, revision, Pending status and active assignment
coverage in one transaction. If coverage or state has changed, return
`conflict` without writing. Both `duplicate` and `conflict` map to 409.
Save the assignment rejection and one assignment history entry. When an
outage change is required, update the outage and append one outage history
entry in that same transaction. Preserve the original assigner. Return
`committed` only after all required writes commit. Roll back and throw on
failure. Unconfirmed writes and exceptions go to error middleware.

Confirm the route, permissions, assignment cardinality, definition of active
coverage, reason visibility and history storage before integration. Test
rollback and concurrent changes with real persistence when available.

## Reassign a rejected assignment

Proposed `POST /api/outages/:outageId/crew-assignments/:assignmentId/reassign`.
The path identifies the rejected assignment. Send only the replacement
crew ID in the body. No query parameters are accepted. Example request

```json
{"crew_id":"5"}
```

Example 201 after commit

```json
{"success":true,"message":"Crew reassigned.","data":{"crew_id":"5","status":"Pending"}}
```

The unmounted `reassignCrewController` shares initial assignment validation,
authenticated assigner selection, explicit Pending configuration and the
Awaiting Crew → Crew Assigned transition. It never repeats rejection.

1. Validate all three identifiers and require authenticated identity.
   `authorizeReassignment(user, outageId, assignmentId, crewId)` must grant
   scoped access to this outage, prior assignment and replacement crew.
   Missing identity returns 401 and missing permission or scope returns 403.
2. `readReassignment(outageId, assignmentId, crewId, scope)` returns the
   initial assignment snapshot plus `previous` with canonical outageId,
   assignmentId, crewId, status and a boolean replaced decision. Derive that
   decision from approved records without editing the rejected assignment.
   Missing records and mismatched pairs return 404. The prior assignment
   must be Rejected and the replacement crew must differ. Invalid requests
   and incompatible outage states return 400. If other coverage kept the
   outage in Crew Assigned, this operation cannot force it to Awaiting Crew.
3. Call `commitReassignment(outageId, assignmentId, token, assignment, change, scope)`
   once. In one transaction recheck authorization, linkage, revision, crew
   eligibility, prior rejection, replacement and active duplicate checks.
   Insert a new assignment linked to the prior rejection, update the outage
   and append its status history. Preserve the original assignment, reason
   and all previous history. Roll back all writes on failure.
4. Return `committed` only after success. Duplicate replacements, active
   duplicates and stale revisions return 409. Unconfirmed writes and
   storage failures go to error middleware.

Confirm the route, canonical ID formats, different-crew and single-replacement
rules, eligibility, active coverage policy and how replacement links are
stored. Initial assignment rejects a replacement path ID and refuses a
known rejected `previous` assignment. Only the reassignment read currently
guarantees that previous record. An ordinary initial read with no previous
record cannot distinguish a first assignment from an omitted rejection.
Before enabling routes, confirm which rejections require replacement.
Naqeeb's persistence implementation must check that rule against stored
history during the initial read and again inside the write transaction.
Abdullah's authorization must distinguish initial and replacement access.
Verify preservation and concurrent inserts against the
database before production use.

## Retrieve crew assignment history

The controller and [read-only adapter](persistence/crew-assignment-history.js)
return individual events across visible attempts. No production route is mounted.
Use the internal decimal-string outage ID without a body or query parameters.

```http
GET /api/outages/21/crew-assignments/history
```

Example HTTP 200 with two distinct attempts

```json
{
  "success": true,
  "message": "Assignment history retrieved.",
  "data": [
    {"assignmentId":"8","from_status":null,"to_status":"Pending","acted_at":"2026-12-17T08:00:00.000Z"},
    {"assignmentId":"8","from_status":"Pending","to_status":"Rejected","acted_at":"2026-12-17T08:10:00.000Z"},
    {"assignmentId":"9","from_status":null,"to_status":"Pending","acted_at":"2026-12-17T08:10:00.000Z"},
    {"assignmentId":"9","from_status":"Pending","to_status":"Accepted","acted_at":"2026-12-17T08:15:00.000Z"}
  ]
}
```

| Source | Use |
| --- | --- |
| CrewAssignment.outage_id | Restrict the joined assignment to this outage |
| AssignmentHistory.crew_assignment_id | Join to CrewAssignment and return as assignmentId, a decimal string |
| AssignmentHistory.assignment_history_id | Internal authorization and tie-breaker only |
| from_status, to_status | Stored statuses, including null before the initial Pending event |
| acted_at | ISO 8601 UTC string |

Only these four response fields are prepared. No actor, technician, crew details,
reason or internal event ID is selected. The adapter omits optional previousId
until previous_assignment_id and its visibility policy are approved. Never
infer replacement links from order. Per the database guide, sort by acted_at
then assignment_history_id. Ascending direction is provisional. No pagination.

1. Require verified identity (401) and valid input (400).
   `authorizeAssignmentHistory(user, outageId)` must explicitly grant a trusted
   scope and projection (403 otherwise). Never take scope from the client.
2. Inject `createReadAssignmentHistory(resolveOutageIds, authorize)` as
   `readAssignmentHistory(outageId, scope)`. The existing scoped outage lookup
   returns null (404) for a missing or inaccessible outage.
3. In the same REPEATABLE READ snapshot, the provisional backend dependency
   `authorize(manager, scope, outageId, 'assignment-history')` must confirm
   complete disclosure of the permitted events with complete set to true,
   matching outageId and section, and parallel decimal-string arrays.
   Each historyIds entry is unique and pairs with the assignmentIds entry at
   the same index. Assignment IDs may repeat. Deny access rather than giving
   an empty grant when history is withheld. Two certified empty arrays allow
   HTTP 200 with an empty data array and skip the event query.
4. The parameterized join filters by outage and exact pairs. Unexpected,
   missing or duplicated rows and database failures go to error middleware.
   The projection must preserve order. Withholding every fetched event gives 403.

Production requires Abdullah's approved record-access and projection policies,
protected route wiring and PostgreSQL tests of array binding, joins, tie ordering
and snapshot consistency. Isolated tests use mocked TypeORM dependencies.

## Crew assignment completion review

All five controllers are implemented and unit tested with injected dependencies.
No production routes are mounted.

| Operation | Controller behaviour | Integration decision |
| --- | --- | --- |
| Initial assignment | Creates a Pending assignment and requests Crew Assigned | Enable Pending explicitly and confirm eligibility and active duplicate rules |
| Acceptance | Records Pending → Accepted and preserves outage state | Confirm authorized actors and membership checks |
| Rejection | Records the reason and conditionally requests Awaiting Crew | Approve the coverage policy |
| Reassignment | Creates a replacement while preserving prior rejection | Confirm replacement policy and linkage |
| History | Returns a scoped, filtered collection for one outage | Connect approved history grants and verify the reader in PostgreSQL |

Production still requires verified authentication, authorization, scoped
database operations, protected routes and integration tests for visibility,
rollback and concurrent changes.

## Record a diagnosis

Proposed `POST /api/outages/:outageId/crew-assignments/:assignmentId/diagnoses`.
The [controller](controllers/diagnosis.controller.js) is unit tested and
unmounted. Example request using the existing test category for illustration

```json
{
  "fault_category": "Electrical Fault",
  "diagnosis_details": "Transformer overheating detected",
  "arrived_at": "2026-12-17T09:00:00Z",
  "diagnosed_at": "2026-12-17T09:15:00Z"
}
```

Example 201 after commit

```json
{"success":true,"message":"Diagnosis recorded.","data":{"diagnosed_at":"2026-12-17T09:15:00Z"}}
```

### Validation and access

1. Require a verified caller (401). Validate both path references with the
   injected ID validators. Reject query parameters and unexpected fields
   including identity, status, repair details and body-supplied IDs (400).
2. `prepareDiagnosisData` uses the authenticated ID and path references.
   The existing validator requires nonblank strings for `fault_category`
   and `diagnosis_details`. The service trims both. Optional `arrived_at`
   and `diagnosed_at` accept null or date strings recognized by Date.parse.
   Missing or null diagnosis time defaults to server time.
3. `authorizeDiagnosis(user, outageId, assignmentId)` must verify technician
   permission for the specific pair and return explicit approval and a
   non-null scope (403 otherwise). `readDiagnosisContext(outageId, assignmentId, scope)`
   must verify both records and their relationship. Return matching string
   IDs, `assignmentStatus` and an opaque revision token or null. Missing or mismatched pairs
   return the same 404.
4. `validateCategories(faultCategory, rootCauseCategoryId, scope)` must
   return true under the approved category rules. The optional
   `root_cause_category_id` defaults to null. Invalid references return 400.

### Persistence and approvals

`commitDiagnosis(diagnosis, token, scope)` must recheck access, record
linkage, revision and category validity. Save the diagnosis and any required
related records in one transaction. Leave outage status and repair fields
unchanged. Return `committed` only after success or `conflict` for stale
state (409). Roll back on failure and throw. Errors, missing revisions and
unconfirmed commits go to error middleware.

Confirm the endpoint, ID formats, technician access, category source,
eligible workflow states, timestamp policies and whether multiple diagnoses
are permitted. Production requires protected routing, approved storage and
integration tests for authorization, concurrency and rollback.

## Record repair activity

Proposed `POST /api/outages/:outageId/crew-assignments/:assignmentId/diagnoses/:diagnosisId/repair-activities`.
The `recordRepairActivityController` handler is mounted for accepted crew members.
Example request

```json
{
  "repair_activity": "Replaced the damaged connector.",
  "repair_started_at": "2026-12-17T10:00:00Z",
  "repair_completed_at": "2026-12-17T10:30:00Z"
}
```

Example 201 after commit

```json
{"success":true,"message":"Repair activity recorded.","data":null}
```

### Workflow and validation

1. Require verified identity (401). Validate all three path identifiers.
   Reject query parameters and fields outside the example (400).
2. `authorizeRepair(user, target)` must grant the technician permission
   for the specific outage, assignment and diagnosis, with a non-null scope
   (403 otherwise). The target contains the three path identifiers.
3. `readRepairContext(target, scope)` verifies all three records and their
   relationships. Return null for a missing record. Missing or mismatched
   records return 404. A matching result supplies the three IDs, `assignmentStatus`, a revision
   token, stored diagnosis details and fault category for validation.
4. The existing diagnosis service trims the description and validates
   timestamps. Require a nonblank string for `repair_activity`. Both times
   are optional. Null and omitted timestamps are left out of the write.
   Supplied times must be strings accepted by Date.parse. When both are
   supplied, completion cannot precede the start. Invalid input returns 400.

### Persistence and approvals

`commitRepair(target, repair, technicianId, token, scope)` must recheck
access, linkage and revision. Persist only the repair activity and supplied
times with the authenticated technician. Preserve the original diagnosis,
recorder, category and outage status. Completion does not trigger restoration
or closure. Material usage, root-cause changes and approval are separate.

Save any required related writes in one transaction. Return `committed` only
after success, or `conflict` for stale state (409). Roll back on failure
and throw. Errors and unconfirmed commits go to error middleware.

Confirm the route, permissions, eligible workflow states, storage model,
activity cardinality and timing rules relative to arrival, diagnosis or
previously recorded times. Verify atomicity and concurrent writes against
the database before enabling the endpoint.

## Set or update a root-cause category

Diagnosis creation already supports an optional `root_cause_category_id`.
For an existing diagnosis, the mounted `updateRootCauseController` handles
the proposed endpoint
`PATCH /api/outages/:outageId/crew-assignments/:assignmentId/diagnoses/:diagnosisId/root-cause`.
Example request with an illustrative reference

```json
{"root_cause_category_id":"3"}
```

Example 200 after confirmed persistence

```json
{"success":true,"message":"Root-cause category updated.","data":null}
```

1. Verify caller identity (401) and validate all three path identifiers.
   Accept only the category reference. Reject empty requests, blank or
   nested references, extra fields and query parameters (400). Clearing
   with null is disabled pending approval. Diagnosis creation remains optional
   with respect to this field.
2. `authorizeRootCause(user, target)` must explicitly grant the technician
   access to this outage, assignment and diagnosis with a scope (403).
   `readRootCauseContext(target, scope)` checks their relationship and
   returns the matching IDs, `assignmentStatus`, stored fault category and revision token.
   Missing or mismatched records return 404.
3. Reuse `validateCategories(storedFaultCategory, categoryId, scope)`
   from diagnosis creation. It must verify the reference format, existence
   and applicability under the approved category rules (400 if invalid).
4. `commitRootCause(target, categoryId, technicianId, token, scope)` must
   recheck authorization, linkage, category validity and revision. Change
   only the root-cause reference. Preserve diagnosis details, original
   recorder, fault category, repair data and outage status. Commit any
   required related writes together. Return `committed` only after success
   or `conflict` for stale state (409). Roll back on failure and throw.
   Exceptions and unconfirmed writes go to error middleware.

The repository has no approved root-cause storage contract or category
catalogue. Confirm persistence, reference format, permissions, clearing
policy and endpoint before integration. Verify atomicity and concurrency
against the database when available.

## Retrieve diagnosis and repair history

Outage detail returns a projected outage. Status and assignment history
return transitions. None defines a collection of diagnoses and repairs.
The mounted `getDiagnosisHistoryController` serves
`GET /api/outages/:outageId/crew-assignments/:assignmentId/diagnoses`.
Example request with illustrative IDs and no body or
query parameters (protected route wiring pending)

```http
GET /api/outages/21/crew-assignments/8/diagnoses HTTP/1.1
Host: localhost
```

Example 200 with permitted fields. Entries may contain diagnosis or repair
information. Each entry represents one diagnosis with its own repair fields.

```json
{
  "success": true,
  "message": "Diagnosis and repair history retrieved.",
  "data": [
    {
      "fault_category": "Electrical Fault",
      "diagnosis_details": "Overheating",
      "root_cause_category_id": "3",
      "arrived_at": "2026-12-17T09:00:00.000Z",
      "diagnosed_at": "2026-12-17T09:15:00.000Z",
      "repair_activity": "Replaced connector",
      "repair_started_at": "2026-12-17T10:00:00.000Z",
      "repair_completed_at": "2026-12-17T10:30:00.000Z"
    }
  ]
}
```

### Read and disclosure contract

1. Require verified `req.user.user_id` (401). Both path IDs must be positive
   decimal BIGINT strings. Reject invalid IDs, bodies and query parameters (400).
2. `authorizeDiagnosisHistory(user, outageId, assignmentId)` must supply
   `allowed: true`, a backend-only Symbol scope and a trusted `project(entries)`
   function. Deny missing access (403). Never accept client scopes.
3. Inject `createReadDiagnosisHistory(resolveOutageIds, authorize, dataSource)`
   as `readDiagnosisHistory(outageId, assignmentId, scope)`. The adapter uses
   the configured DataSource by default. All reads share a REPEATABLE READ
   snapshot. The resolver limits the outage lookup to visible IDs.
4. The proposed `authorize(manager, scope, outageId, 'diagnosis-history', assignmentId)`
   must separately certify assignment and diagnosis disclosure. Return
   `complete: true`, matching `section`, `outageId`, `assignmentId`,
   `assignmentIds` containing this assignment, unique permitted `diagnosisIds`
   and a nonempty list of permitted `fields` common to those rows. Use string IDs.
   Deny incomplete grants (403). Only certify an empty list of diagnosis IDs
   for a confirmed accessible pair with no history. Withheld history requires denial.
5. Check CrewAssignment against both IDs before reading OutageDiagnosis.
   Bind both IDs and the permitted record IDs in SQL. Independently check each
   diagnosis against both IDs and the grant. The current independent foreign
   keys allow inconsistent pairs. The composite key correction is pending.
   Missing or inaccessible pairs return null (404). Malformed, duplicate,
   missing or unexpected diagnosis rows and query failures go to error middleware.
6. Return `{ outageId, assignmentId, entries }` internally. Order by
   `diagnosed_at ASC, diagnosis_id ASC` provisionally. A confirmed empty
   history returns 200 with `data: []`. Fully withheld nonempty history returns 403.

### Field mapping and pending integration

The eight example keys map directly to OutageDiagnosis columns. Preserve nullable
values, format timestamps as UTC ISO strings and keep the optional RootCauseCategory
reference as a decimal string. `diagnosed_at` and `diagnosis_details` are non-null
when selected. Only select explicitly permitted fields plus internal IDs.
The trusted projection must redact sensitive text, including identities and
customer information in diagnosis and repair notes. Never return actor IDs or metadata.

`outage_id`, `crew_assignment_id` and `diagnosis_id` stay internal. Repair and
root-cause updates need a diagnosis ID. Agree with Rabbia on how clients will
obtain it before wiring those actions. Protected routing, production authorization
and redaction rules, ordering and pagination approval, and PostgreSQL verification
are pending. Current persistence tests use mocks.

### Arrival and restoration timestamp review

Diagnosis recording accepts optional `arrived_at` and defaults missing
`diagnosed_at` to server time. No independent arrival operation or rule
for arrival relative to diagnosis is defined. Registration accepts
`estimated_restoration_at`. The action time for a future approval records
the decision. Actual restoration needs a separately verified event time.
Repair completion alone does not establish restoration.

## Supporting components and integration limits

The following functions run inside the backend. They expose no HTTP endpoints.
Validators return an array of errors, empty on valid input. Services return
`{ success, errors, data }` with null data on failure. The [accepted assignment
checks](#accepted-assignment-before-field-work) already run in five controller
paths. Passing them permits further validation only.

| Component | Inputs | Result and boundary |
| --- | --- | --- |
| [Restoration](#restoration-workflow-validation) | Stored outage status, verified actor and step-specific evidence | Checks submission, independent approval, rejection or closure. No state change |
| [Actual restoration time](#restoration-workflow-validation) | Supplied physical event timestamp | Format and calendar validation only |
| [SLA](#sla-deadline-calculation-and-evaluation) | Start and supplied minutes, or deadline and evaluation time | UTC deadline or exceeded flag. No monitoring |
| [Permit](#safety-permit-transition-validation) | Current and next status, reason for rejection | Checks the sequence only. No activation |
| [Checklist](#safety-checklist-completion) | Trusted template items and scoped responses | Checks required completion. No clearance |
| [Handover](#shift-handover-validation) | Status pair or outgoing and incoming IDs | Checks sequence or references. No membership lookup |
| [Assignment notification](#in-app-notification-preparation) | Event, trusted recipient and outage ID | Prepared message only. No delivery |

## Restoration workflow validation

`validators/restoration.validator.js` checks independent prerequisites using
the existing outage transition validator. An empty error array means only
that the supplied inputs passed. It cannot establish readiness, authorization
or record existence. No restoration endpoint is mounted.

```js
validateRestorationSubmission('Repair In Progress', 104, 'Accepted'); // []
validateRestorationApproval('Pending Restoration Approval', 108, 104); // []
validateRestorationApproval('Pending Restoration Approval', '104', 104); // self-approval error
validateRestorationRejection('Pending Restoration Approval', 108, 'Incomplete repair details'); // []
validateOutageClosure('Restored', 108); // []
validateActualRestorationTime('2026-05-01T14:15:00+05:00'); // []
```

Use stored outage and assignment states, the authenticated actor ID and
the submitter ID from the current pending request. Never accept these from
the request body. The helper accepts positive safe integer IDs or canonical
positive decimal strings within signed BIGINT range. Approval fails if the
submitter is missing or matches the actor, including across ID formats.

| Transition | Missing decision or safeguard |
| --- | --- |
| Repair In Progress → Pending Restoration Approval | Check the accepted assignment belongs to this outage and technician. Verify technician access, applicable safety checks and completed work. Confirm mandatory diagnosis, repair, evidence and material requirements. |
| Pending Restoration Approval → Restored | Verify supervisor access, pending request identity, repair information, safety checks and review of evidence and restoration times. |
| Pending Restoration Approval → Repair In Progress | Supervisor returns work for correction with a nonblank reason. Preserve the decision and confirm resubmission conditions. Rejection never cancels the outage. |
| Restored → Closed | The SAD specifies an authorized supervisor. Requirements §23 still asks about dispatcher authority. Confirm final permissions, evidence and administrative checks. |

The generic handler now blocks all four restoration steps, including
approval by the submitter. No dedicated restoration handler exists yet.
Keep these steps blocked until the team confirms readiness and closure
rules, Naqeeb provides transactional storage for the submission and
decision history, and Abdullah provides verified identities and scoped
permissions. A future approval handler must compare the verified approver
with the persisted submitter and deny self-approval.

Confirm whether status history alone identifies each submission or whether
another approved record is needed. The persistence contract must preserve
the verified submitter across retries and rejection cycles. Recheck scope,
assignment linkage, readiness, revision and duplicate submission inside
the transaction. Save the submission, status and matching history together
or roll back everything. A decision must apply to the same pending request.

Actual restoration is when electricity returns. Supervisor approval is a
separate decision. The server-generated status action time records that
decision when approval triggers the transition. It cannot establish when
power returned. Confirm who reports the physical event, how its time is
verified and stored, and which time applies to SLA calculations.
Neither the restoration estimate nor repair completion supplies that fact.

When checking an actual time, supply an ISO calendar timestamp with an
explicit offset or Z, with up to millisecond precision. This local input
format follows the module's timezone-aware validation pattern. It does not
make the field mandatory for a particular step or enforce an unconfirmed
chronology. Keep actual_restoration_at distinct from submission history
and restoration_approved_at. No time is generated by these validators.

References include the Team Work Distribution Guide §2C and phase 4,
Project Requirements and Scope §§4.1 F, 10.1 and 23 (pp. 9, 25, 41),
System Analysis and Design UC-05/06 and §§4.5–4.6, 5.2 (pp. 23–24, 34, 40),
and the proposed Database and ERD §§5.19, 7.4 and 8 (pp. 21, 39, 41).

## SLA deadline calculation and evaluation

`services/sla.service.js` calculates elapsed time and compares two instants.
Both functions use supplied values only. The examples use fictional timings.

```js
const result = calculateSlaDeadline('2026-05-01T15:00:00+05:00', 15);
// result.data.deadline is '2026-05-01T10:15:00.000Z'

const check = evaluateSlaDeadline(result.data.deadline, '2026-05-01T10:15:01Z');
// check.data.exceeded is true
```

- `calculateSlaDeadline(startAt, targetMinutes)` adds elapsed minutes to the
  start and returns a UTC ISO timestamp. Supply a positive finite number.
  Fractional minutes must represent whole milliseconds. Durations below one
  millisecond, unsafe integer results and deadlines outside UTC years 0000–9999 fail.
- `evaluateSlaDeadline(deadlineAt, evaluatedAt)` returns a boolean in
  `data.exceeded`. Before or exactly at the deadline returns false. Only a
  later instant returns true. This boundary applies solely to the helper.
  It does not trigger escalation or determine the SLA lifecycle state.
- Use valid ISO calendar strings with a four-digit year, `T`, hours and
  minutes, and either `Z` or an explicit offset such as `+05:00`. Seconds
  are optional and may include one to three fractional digits.
  Missing timestamps, local times without offsets and impossible dates fail.
- Check `success` before reading `data`. Invalid input returns
  `success: false`, an `errors` array and `data: null`.

### Millisecond precision

JavaScript calculates `0.0021 * 60000` as `125.99999999999999`. Passing this
straight to Date at the Unix epoch would lose a millisecond. The helper checks
the distance to the nearest whole millisecond before adding the duration to
the start. It accepts conversion noise up to `Number.EPSILON * rawMs`, capped
at 0.000001 ms (one nanosecond). For example, 0.0021 minutes adds exactly
126 ms. A duration of 1.5 ms fails validation instead of being rounded.

The supported range is **1 millisecond through 32,768 minutes**, inclusive,
in whole milliseconds. At very large values, multiplying by 60,000 can erase
a fractional millisecond before validation sees it. The helper checks the
minute limit first. At 32,768 minutes (2^15), the product is 1,966,080,000 ms.
Multiplying that by `Number.EPSILON` gives about 0.000000437 ms, less than
half the one-nanosecond tolerance cap. This leaves room for rounding error.
The helper cannot recover digits already lost when an input became a JavaScript
Number. This conservative range is a technical constraint only. It sets no
production SLA targets or escalation rules.

The team guide §2C and phase 6 assign operational SLA work to Hadia.
Project Requirements and Scope §13 (p. 29) requires configurable deadlines.
The Database and ERD design §§5.49–5.51 (pp. 32–33) proposes minute-based
targets, tracking and escalation. Timing decisions remain open in Requirements
§23 (p. 41), System Analysis and Design §16 (p. 65) and Database §13 (p. 46).

Confirm targets per priority, start and stop events, working hours, holidays,
pause/resume rules, escalation thresholds and recipients before integration.
Production policy storage, monitoring, authorization and notification delivery
remain pending. These helpers read no records and change no outage status.

## Safety permit transition validation

`validators/safety-permit.validator.js` checks the proposed status sequence
and rejection reason only. It neither changes a permit nor authorizes work.
An empty error array means these input checks passed.

| Current status | Allowed next status | Additional input |
| --- | --- | --- |
| Draft | Submitted | — |
| Submitted | Approved | — |
| Submitted | Rejected | A string containing at least one non-whitespace character |
| Approved | Active | — |
| Active | Closed | — |

Use the exact status names shown. The design also lists `Cancelled`, but
cancellation conditions and permissions remain pending. No transitions to or
from it are enabled. Missing, unknown and repeated statuses, skipped steps,
reopening and resubmission fail validation. Expiry is a validity concern,
with no separate `Expired` status in the documented vocabulary.

```js
validateSafetyPermitTransition('Draft', 'Submitted'); // []
validateSafetyPermitTransition('Submitted', 'Rejected', 'Missing details'); // []
validateSafetyPermitTransition('Submitted', 'Rejected', '  '); // reason error
validateSafetyPermitTransition('Submitted', 'Active'); // transition error
```

The Team Work Distribution Guide §2C and phase 6 assign this workflow to
Hadia. Project Requirements and Scope §4.1 J (p. 10) requires work-order
links and safety verification. System Analysis and Design UC-10 (p. 27)
and §4.10 (p. 37) describe technician submission, supervisor review and a
reason for rejection. The table implements the supported subset of the
proposed transitions in §5.6 (p. 43).

Production use still requires an existing work order, authorized actors,
the stored current status and required permit information. Activation must
separately verify required checklist completion, applicable safety conditions
and authorization. Expired or closed permits cannot authorize work. Confirm
validity periods, expiry handling and checklist applicability with the team.
Database and ERD §§5.41–5.43 (p. 30) propose work-order permits, checklist
responses and append-only status history. Persistence, auditing and these
operational checks remain outside this validator.

## Safety checklist completion

`validators/safety-checklist.validator.js` exports
`validateSafetyChecklist(items, responses)`. Supply the complete trusted
template for one permit and the responses scoped to that permit. Never let
the person answering the checklist choose which items are required.

```js
const items = [
  { safety_checklist_item_id: 1, is_required: true },
  { safety_checklist_item_id: 2, is_required: false },
];
const responses = [{ safety_checklist_item_id: 1, is_completed: true }];
validateSafetyChecklist(items, responses); // []
validateSafetyChecklist(items, []); // required item incomplete
```

An empty error array means all supplied required items have a true response.
Optional responses may be missing or false. Each response must reference a
known item. Only one response per item is allowed. Both flags must be booleans. The helper
rejects missing or empty definitions, duplicate definitions and malformed
input. IDs are compared as canonical decimal strings or safe integer numbers.
These are local input checks. No checklist contents are built in.

The Team Work Distribution Guide §2C and phase 6 assign checklist workflows
to Hadia. Project Requirements and Scope §4.1 J (p. 10) and System Analysis
and Design UC-05 (p. 23), §§4.5 and 4.10 (pp. 34, 37) require applicable
safety checks before work. Database and ERD §§5.39–5.42 (pp. 29–30) propose
the item flags, response format and uniqueness per permit and item. Section 8
(p. 41) describes verifying required completion before activation.

This helper grants no permission to work. Production integration must select
the applicable template, verify the work order, permit validity, approval and
actor access, and recheck stored responses during activation. Checklist
contents, expiry rules, persistence and auditing remain separate dependencies.

## Shift handover validation

The Team Work Distribution Guide §2C and phase 6 assign handover workflows
to Hadia. Project Requirements and Scope §4.1 K (p. 10) covers ongoing work,
pending outages, incomplete work orders, operational notes and history.
System Analysis and Design UC-11 (p. 28), §4.11 (p. 37) and §5.7 (p. 44)
describe the two steps.

| Transition | Responsibility |
| --- | --- |
| Draft → Submitted | An authorized outgoing shift member records pending work and submits it. |
| Submitted → Acknowledged | An authorized incoming shift member reviews the information and confirms receipt. |

`validators/shift-handover.validator.js` returns an empty error array for
valid inputs. Status names are case-sensitive. No step can be skipped,
repeated or reversed.

```js
validateShiftHandoverTransition('Draft', 'Submitted'); // []
validateShiftHandoverTransition('Draft', 'Acknowledged'); // transition error
validateShiftReferences(1, '2'); // []
validateShiftReferences(1, '1'); // same shift error
```

Database and ERD §§5.52–5.54 (pp. 33–34) propose distinct, non-null
`outgoing_shift_id` and `incoming_shift_id` references. The helper accepts
safe integer numbers or canonical signed BIGINT decimal strings without
spaces, leading zeros or a plus sign. Use strings for large IDs. This local
format check cannot establish that a shift exists or is eligible.

The design allows nullable notes and separate links to outages and work
orders. Confirm required submission details, minimum linked records and who
may acknowledge before enforcing additional rules. The validators do not
schedule shifts or verify identity, permissions, membership or linked records.
Integration must check those conditions and the stored status, derive actors
from authenticated context, prevent unauthorized edits after submission,
show pending acknowledgement and preserve handover history.

## In-app notification preparation

The Team Work Distribution Guide §2C and phase 6 assign operational notifications
to Hadia. Project Requirements and Scope §13 (p. 29) describes an in-app center.
System Analysis and Design §2.6 (p. 14) describes backend events. Database and
ERD §5.48 (p. 32) proposes inbox fields and gives one concrete example.

`services/notification.service.js` prepares that example for one supplied user.
It does not select recipients, save or send anything, or run from a controller.

```js
const result = prepareNotification('assignment_received', 102, 1001);
// result.data on success
// {
//   recipient_user_id: 102, notification_type: 'assignment_received',
//   title: 'New crew assignment', message: 'You have a new outage assignment.',
//   related_entity_type: 'outage', related_entity_id: 1001
// }
```

The proposed inbox requires recipient, type, title and message. Related fields
are nullable in the design. This helper specifically prepares the linked outage
example, so it requires the internal outage ID alongside the recipient user ID.
Use positive safe integers or canonical positive decimal strings within signed
BIGINT range. Invalid input returns `success: false`, `errors` and `data: null`.
Read state, notification ID and timestamps are left to future persistence.

| Event and SAD reference | Documented recipient | Preparation status |
| --- | --- | --- |
| Registration, UC-02 p. 21 | Dispatcher | Pending type, wording and link |
| New outage assignment, UC-03 p. 22 and §4.3 p. 32 | Assigned crew, technician or designated leader | Only `assignment_received` supported. Confirm who receives it |
| Acceptance or rejection, UC-04 p. 23 | Dispatcher | Pending types, wording and links |
| Restoration submission, UC-05 p. 23 | Supervisor | Pending type, wording and link |
| Restoration approval, UC-06 p. 24 | Relevant users | Confirm recipients, type, wording and link |
| Restoration returned for correction, UC-06 p. 24 | Technician | Pending type, wording and link |

Future integration must obtain IDs from trusted backend records, verify the
assignment and recipient relationship and enforce access when opening the
linked outage. Never pass a client-selected recipient. The fixed message omits
contact information, diagnosis and rejection reasons. Confirm event names,
recipient selection, transaction handling and duplicate prevention before
connecting the inbox to operational workflows.

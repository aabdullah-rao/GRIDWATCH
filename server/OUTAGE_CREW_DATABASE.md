# GRIDWATCH outage and crew database integration

## 1. Scope

Phases 1-5 provide PostgreSQL storage, TypeORM EntitySchema mappings, migrations, integrity tests and a proposed category seed. This guide describes how future services should use them. No API or production workflow service is supplied here.

**Storage boundary.** Repair details live in `outage_diagnoses`. Restoration submission and approval fields live in `outages`. `outage_status_history` records status changes. There are no separate repair, restoration or approval tables. Agree on a schema change before supporting multiple independently tracked repairs, submissions or approvals.

## 2. Table inventory

| Phase | Table | TypeORM repository name | Purpose |
|---|---|---|---|
| 1 | `outages` | `Outage` | Incident, customer contact, restoration and closure |
| 1 | `outage_affected_zones` | `OutageAffectedZone` | Zone impact |
| 1 | `outage_affected_assets` | `OutageAffectedAsset` | Asset impact |
| 1 | `outage_status_history` | `OutageStatusHistory` | Outage events |
| 2 | `technician_profiles` | `TechnicianProfile` | Technician extension of a user |
| 2 | `crews` | `Crew` | Dispatch unit |
| 2 | `crew_memberships` | `CrewMembership` | Dated staffing and leadership |
| 3 | `crew_assignments` | `CrewAssignment` | One dispatch attempt |
| 3 | `assignment_history` | `AssignmentHistory` | Decision events per attempt |
| 4 | `root_cause_categories` | `RootCauseCategory` | Managed classification list |
| 4 | `outage_diagnoses` | `OutageDiagnosis` | Findings and repair evidence |

## 3. Relationships

Each edge names the child FK. The parent end shows whether a child requires a parent. The four existing tables are shown as integration points. Relationships internal to other modules are omitted.

```mermaid
erDiagram
    users ||..o{ outages : "reported_by"
    users |o..o{ outages : "restoration_submitted_by"
    users |o..o{ outages : "restoration_approved_by"
    users |o..o{ outages : "closed_by"
    outages ||--o{ outage_affected_zones : "outage_id"
    zones ||--o{ outage_affected_zones : "zone_id"
    outages ||--o{ outage_affected_assets : "outage_id"
    assets ||--o{ outage_affected_assets : "asset_id"
    outages ||..o{ outage_status_history : "outage_id"
    users |o..o{ outage_status_history : "changed_by"
    users ||--o| technician_profiles : "technician_id"
    service_areas |o..o{ crews : "home_service_area_id"
    crews ||..o{ crew_memberships : "crew_id"
    technician_profiles ||..o{ crew_memberships : "technician_id"
    outages ||..o{ crew_assignments : "outage_id"
    crews ||..o{ crew_assignments : "crew_id"
    users ||..o{ crew_assignments : "assigned_by"
    users |o..o{ crew_assignments : "acting_user_id"
    crew_assignments ||..o{ assignment_history : "crew_assignment_id"
    users |o..o{ assignment_history : "acted_by"
    outages ||..o{ outage_diagnoses : "outage_id"
    crew_assignments |o..o{ crew_assignments : "previous_assignment_id, outage_id"
    crew_assignments |o..o{ outage_diagnoses : "crew_assignment_id, outage_id"
    users ||..o{ outage_diagnoses : "recorded_by"
    root_cause_categories |o..o{ outage_diagnoses : "root_cause_category_id"
```

## 4. Data dictionary

The [migrations](src/database/migrations) define the deployed SQL contract. All listed FKs use `ON DELETE NO ACTION ON UPDATE NO ACTION`. Multiple PK entries in one table form a single composite key. PK and unique constraints supply their own indexes. The indexes listed below are additional.

A dash means no explicit default or additional constraint. `IDENTITY ALWAYS` means `GENERATED ALWAYS AS IDENTITY`. Omit these keys on insert. Nullable columns accept SQL NULL, including in comparisons that evaluate to unknown. `now()` uses the transaction start time. Timestamp defaults do not automatically refresh on updates.

### `outages`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `outage_id` | BIGINT | No | `IDENTITY ALWAYS` | PK |
| `outage_reference` | VARCHAR(40) | No | — | unique |
| `outage_type` | VARCHAR(20) | No | — | — |
| `reported_by` | BIGINT | No | — | FK → users.user_id |
| `customer_name` | VARCHAR(120) | Yes | — | — |
| `customer_phone` | VARCHAR(30) | Yes | — | — |
| `customer_email` | VARCHAR(254) | Yes | — | — |
| `description` | TEXT | No | — | — |
| `priority` | VARCHAR(15) | No | — | — |
| `severity` | VARCHAR(15) | No | — | — |
| `current_status` | VARCHAR(40) | No | `'New'` | — |
| `reported_at` | TIMESTAMPTZ | No | `now()` | — |
| `planned_start_at` | TIMESTAMPTZ | Yes | — | — |
| `estimated_restoration_at` | TIMESTAMPTZ | Yes | — | — |
| `actual_restoration_at` | TIMESTAMPTZ | Yes | — | — |
| `restoration_type` | VARCHAR(20) | Yes | — | — |
| `restoration_submitted_by` | BIGINT | Yes | — | FK → users.user_id |
| `restoration_approved_by` | BIGINT | Yes | — | FK → users.user_id |
| `closed_by` | BIGINT | Yes | — | FK → users.user_id |
| `restoration_approved_at` | TIMESTAMPTZ | Yes | — | — |
| `closed_at` | TIMESTAMPTZ | Yes | — | — |
| `created_at` | TIMESTAMPTZ | No | `now()` | — |
| `updated_at` | TIMESTAMPTZ | No | `now()` | — |
| `archived_at` | TIMESTAMPTZ | Yes | — | — |
| `version` | INTEGER | No | `1` | CHECK (`version >= 1`) |

- Check `outage_type IN ('planned', 'unplanned')`
- Check `priority IN ('low', 'medium', 'high', 'critical')`
- Check `severity IN ('minor', 'moderate', 'major', 'critical')`
- Check `restoration_type IN ('temporary', 'permanent')`
- Check `current_status IN ('New', 'Reported', 'Under Review', 'Classified', 'Awaiting Crew', 'Crew Assigned', 'Response In Progress', 'Repair In Progress', 'Pending Restoration Approval', 'Restored', 'Closed', 'Cancelled')`
- Index `(current_status, priority)`
- Index `(reported_at)`
- Index `(estimated_restoration_at)`

### `outage_affected_zones`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `outage_id` | BIGINT | No | — | PK, FK → outages.outage_id |
| `zone_id` | BIGINT | No | — | PK, FK → zones.zone_id |
| `impact_notes` | TEXT | Yes | — | — |

- Index `(zone_id)`

### `outage_affected_assets`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `outage_id` | BIGINT | No | — | PK, FK → outages.outage_id |
| `asset_id` | BIGINT | No | — | PK, FK → assets.asset_id |
| `impact_notes` | TEXT | Yes | — | — |

- Index `(asset_id)`

### `outage_status_history`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `outage_status_history_id` | BIGINT | No | `IDENTITY ALWAYS` | PK |
| `outage_id` | BIGINT | No | — | FK → outages.outage_id |
| `from_status` | VARCHAR(40) | Yes | — | — |
| `to_status` | VARCHAR(40) | No | — | — |
| `changed_by` | BIGINT | Yes | — | FK → users.user_id |
| `change_reason` | TEXT | Yes | — | — |
| `changed_at` | TIMESTAMPTZ | No | `now()` | — |

- Check `from_status IN ('New', 'Reported', 'Under Review', 'Classified', 'Awaiting Crew', 'Crew Assigned', 'Response In Progress', 'Repair In Progress', 'Pending Restoration Approval', 'Restored', 'Closed', 'Cancelled')`
- Check `to_status IN ('New', 'Reported', 'Under Review', 'Classified', 'Awaiting Crew', 'Crew Assigned', 'Response In Progress', 'Repair In Progress', 'Pending Restoration Approval', 'Restored', 'Closed', 'Cancelled')`
- Index `(outage_id, changed_at)`

### `technician_profiles`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `technician_id` | BIGINT | No | — | PK, FK → users.user_id |
| `employee_code` | VARCHAR(30) | Yes | — | unique |
| `employment_status` | VARCHAR(20) | No | `'active'` | — |
| `notes` | TEXT | Yes | — | — |
| `created_at` | TIMESTAMPTZ | No | `now()` | — |

- Check `employment_status IN ('active', 'inactive', 'suspended')`

### `crews`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `crew_id` | BIGINT | No | `IDENTITY ALWAYS` | PK |
| `crew_code` | VARCHAR(40) | No | — | unique |
| `crew_name` | VARCHAR(100) | No | — | — |
| `home_service_area_id` | BIGINT | Yes | — | FK → service_areas.service_area_id |
| `is_active` | BOOLEAN | No | `true` | — |
| `created_at` | TIMESTAMPTZ | No | `now()` | — |

- Index `(home_service_area_id)`

### `crew_memberships`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `crew_membership_id` | BIGINT | No | `IDENTITY ALWAYS` | PK |
| `crew_id` | BIGINT | No | — | FK → crews.crew_id |
| `technician_id` | BIGINT | No | — | FK → technician_profiles.technician_id |
| `is_crew_leader` | BOOLEAN | No | `false` | — |
| `valid_from` | DATE | No | — | — |
| `valid_to` | DATE | Yes | — | — |
| `created_at` | TIMESTAMPTZ | No | `now()` | — |

- Check `valid_to >= valid_from`
- Index `(crew_id, valid_from, valid_to)`
- Index `(technician_id, valid_from, valid_to)`

### `crew_assignments`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `crew_assignment_id` | BIGINT | No | `IDENTITY ALWAYS` | PK |
| `previous_assignment_id` | BIGINT | Yes | `NULL` (implicit) | Composite self-reference with `outage_id` |
| `outage_id` | BIGINT | No | — | FK → outages.outage_id |
| `crew_id` | BIGINT | No | — | FK → crews.crew_id |
| `assigned_by` | BIGINT | No | — | FK → users.user_id |
| `acting_user_id` | BIGINT | Yes | — | FK → users.user_id |
| `assignment_status` | VARCHAR(20) | No | `'Pending'` | — |
| `assigned_at` | TIMESTAMPTZ | No | `now()` | — |
| `responded_at` | TIMESTAMPTZ | Yes | — | — |
| `rejection_reason` | TEXT | Yes | — | — |
| `withdrawn_at` | TIMESTAMPTZ | Yes | — | — |
| `completed_at` | TIMESTAMPTZ | Yes | — | — |
| `version` | INTEGER | No | `1` | CHECK (`version >= 1`) |
| `created_at` | TIMESTAMPTZ | No | `now()` | — |

- Check `assignment_status IN ('Pending', 'Accepted', 'Rejected', 'Withdrawn', 'Completed')`
- Check `assignment_status <> 'Rejected' OR (rejection_reason IS NOT NULL AND btrim(rejection_reason) <> '')`
- Unique `(crew_assignment_id, outage_id)` supplies the target key for both composite references.
- Check `previous_assignment_id <> crew_assignment_id` prevents direct self-reference.
- B-tree index `IDX_b4e432f0e344de07a4e9e229a3` on `(previous_assignment_id)` supports successor lookups.
- Index `(outage_id, assigned_at)`
- Index `(crew_id, assignment_status)`

### `assignment_history`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `assignment_history_id` | BIGINT | No | `IDENTITY ALWAYS` | PK |
| `crew_assignment_id` | BIGINT | No | — | FK → crew_assignments.crew_assignment_id |
| `from_status` | VARCHAR(20) | Yes | — | — |
| `to_status` | VARCHAR(20) | No | — | — |
| `acted_by` | BIGINT | Yes | — | FK → users.user_id |
| `reason` | TEXT | Yes | — | — |
| `acted_at` | TIMESTAMPTZ | No | `now()` | — |

- Check `from_status IN ('Pending', 'Accepted', 'Rejected', 'Withdrawn', 'Completed')`
- Check `to_status IN ('Pending', 'Accepted', 'Rejected', 'Withdrawn', 'Completed')`
- Index `(crew_assignment_id, acted_at)`

### `root_cause_categories`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `root_cause_category_id` | BIGINT | No | `IDENTITY ALWAYS` | PK |
| `category_name` | VARCHAR(100) | No | — | unique |
| `description` | TEXT | Yes | — | — |
| `is_active` | BOOLEAN | No | `true` | — |

### `outage_diagnoses`

| Column | Type | Nullable | Default / generation | Key or constraint |
|---|---|---|---|---|
| `diagnosis_id` | BIGINT | No | `IDENTITY ALWAYS` | PK |
| `outage_id` | BIGINT | No | — | FK → outages.outage_id |
| `crew_assignment_id` | BIGINT | Yes | `NULL` (implicit) | Composite FK with `outage_id` to `crew_assignments` |
| `recorded_by` | BIGINT | No | — | FK → users.user_id |
| `fault_category` | VARCHAR(100) | Yes | — | — |
| `root_cause_category_id` | BIGINT | Yes | — | FK → root_cause_categories.root_cause_category_id |
| `diagnosis_details` | TEXT | No | — | — |
| `repair_activity` | TEXT | Yes | — | — |
| `arrived_at` | TIMESTAMPTZ | Yes | — | — |
| `diagnosed_at` | TIMESTAMPTZ | No | `now()` | — |
| `repair_started_at` | TIMESTAMPTZ | Yes | — | — |
| `repair_completed_at` | TIMESTAMPTZ | Yes | — | — |
| `version` | INTEGER | No | `1` | CHECK (`version >= 1`) |

- Check `repair_completed_at >= repair_started_at`
- Index `(outage_id, diagnosed_at)`
- Index `(crew_assignment_id)`
- Index `(root_cause_category_id)`

### Migration 7 relationships

Migration 7 initializes `outages.version`, `crew_assignments.version` and `outage_diagnoses.version` to 1 on existing rows. Existing `crew_assignments.previous_assignment_id` values start as `NULL`. No predecessor is inferred from timestamps.

| Child columns in FK order | Referenced columns | TypeORM relation |
|---|---|---|
| `crew_assignments(previous_assignment_id, outage_id)` | `crew_assignments(crew_assignment_id, outage_id)` | `CrewAssignment.previous_assignment` |
| `outage_diagnoses(crew_assignment_id, outage_id)` | `crew_assignments(crew_assignment_id, outage_id)` | `OutageDiagnosis.crew_assignment` |

The second FK replaces the assignment-only diagnosis FK. Both use PostgreSQL's default `MATCH SIMPLE`. A null assignment ID skips that composite check. Otherwise the assignment must exist on the same outage. Each table retains its independent, required `outage_id` FK to `outages(outage_id)`. Both composite FKs use `ON DELETE NO ACTION ON UPDATE NO ACTION`. PostgreSQL rejects deletes or key changes that would leave dangling references. EntitySchema navigates by the assignment ID and declares the composite constraints separately so the outage relation owns the shared column.

## 5. TypeORM access

Use the registered names above or the default exports in [entities](src/database/entities). This example assumes a module under `server/src` and a DataSource initialized once by the application.

```js
import db from './config/data-source.js'
import Outage from './database/entities/outage.entity.js'

const outage = await db.getRepository(Outage).findOneBy({ outage_id })
const attempts = await db.getRepository('CrewAssignment').find({
  where: { outage_id },
  order: { assigned_at: 'DESC', crew_assignment_id: 'DESC' },
})
```

Handle missing rows explicitly. For transactional work use only repositories obtained from the callback manager.

## 6. Identifiers and references

Treat `crew_assignment_id` and `diagnosis_id` as decimal strings such as `"734"` and `"901"`. The same applies to all BIGINT keys and FKs. They are separate internal identities, without prefixes. Preserve strings in JSON, route parameters and query bindings. Never convert them through Number or parseInt. For generated positive IDs a service can validate strings as follows.

```js
const validId = value => typeof value === 'string' &&
  /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= 9223372036854775807n
```

One proposed public `outage_reference` format is Node's `randomUUID()` (36 characters). PostgreSQL enforces uniqueness and a 40-character limit, with no generator or format check. On a confirmed reference collision retry registration with a fresh reference in a new transaction. Never infer access rights from possession of a reference.

## 7. Exact status vocabularies

Use these case-sensitive values for current status and both history status columns. Only the initial previous status should be null by convention. PostgreSQL permits a null previous status on any event.

- Outage — `New`, `Reported`, `Under Review`, `Classified`, `Awaiting Crew`, `Crew Assigned`, `Response In Progress`, `Repair In Progress`, `Pending Restoration Approval`, `Restored`, `Closed`, `Cancelled`.
- Assignment — `Pending`, `Accepted`, `Rejected`, `Withdrawn`, `Completed`.

## 8. Allowed workflow transitions

**Database contract.** PostgreSQL checks vocabulary and the rejection reason. It permits any pair of valid statuses, including repeats, subject to the other row constraints. It does not compare history with current state or insert history automatically.

**Agreed service rules.** Use one transaction for each operation and its applicable `assignment_history` and `outage_status_history` events. Append outage history only on a status change.

| Operation | Service behavior |
|---|---|
| Register | Start at `New`. Record the initial event with a null `from_status`. |
| Accept | Change `Pending` to `Accepted`. Starting field response is a separate operation that moves `Crew Assigned` to `Response In Progress`. |
| Reject assignment | Change `Pending` to `Rejected`. Recheck valid crew coverage in the same transaction. Move to `Awaiting Crew` only if no valid coverage remains and the transition is permitted. Otherwise preserve the outage status. |
| Record diagnosis | Save findings without starting repair. A separate start-repair operation moves `Response In Progress` to `Repair In Progress`. |
| Reject restoration | Move `Pending Restoration Approval` back to `Repair In Progress` and record the status change. |

**Other proposed paths for review.** The complete transition matrix still needs approval. Storage tests can skip intermediate states.

| Operation | Proposed transition |
|---|---|
| Intake | New -> Reported -> Under Review -> Classified -> Awaiting Crew |
| Dispatch | Awaiting Crew -> Crew Assigned, create Pending attempt |
| Withdraw | Pending → Withdrawn, re-evaluate outstanding coverage |
| Submit restoration | Repair In Progress -> Pending Restoration Approval |
| Approve and close | Pending Restoration Approval → Restored → Closed |
| Finish assignment | Accepted → Completed at the agreed completion milestone |
| Cancel outage | Separate authorized decision. Eligible source states still require agreement |

**Assignment rejection must never automatically cancel an outage.** No automatic cancellation or reassignment is implemented. Agree on withdrawal after acceptance, reopening and direct restoration without repair before adding those paths.

## 9. Dispatch and response handling

- Create one Pending row per attempt. Derive `assigned_by` from the authenticated dispatcher and record the initial event with a null previous status.
- On acceptance or rejection set `acting_user_id` and `responded_at`. Require a trimmed, meaningful reason for rejection. PostgreSQL's default `btrim` removes spaces, so validate tabs and other whitespace in the service. Copy the reason to the event.
- On withdrawal set `withdrawn_at`, preserve any prior response and record who withdrew the attempt and why in history. Set `completed_at` on completion.
- Preserve prior attempts and events. For reassignment, resolve the old attempt under lock, check for conflicts and insert a fresh attempt even when selecting the same crew. Set the new `previous_assignment_id` to the old `crew_assignment_id`. Leave it null on initial dispatch. Never replace the old crew ID. Append outage history only when its status changes.

PostgreSQL enforces predecessor existence, same-outage linkage and the direct self-reference check. The service must validate predecessor status eligibility, prevent indirect cycles, coordinate concurrent reassignments, evaluate valid crew coverage and enforce any approved duplicate-active-assignment policy. The composite unique key places no limit on active attempts per outage or crew.

## 10. Diagnosis and restoration

Record the technician in `recorded_by`, findings in `diagnosis_details`, optional free-text classification in `fault_category` and the managed cause via `root_cause_category_id`. Keep old references when a category is deactivated. Multiple diagnoses per outage or assignment are supported.

Capture arrival, diagnosis and repair times with explicit offsets. Store the work performed in `repair_activity`. Only the relative order of two supplied repair timestamps is checked. Equal times and either missing endpoint are allowed. Validate other chronology and evidence in the service.

At submission record `restoration_submitted_by`, the temporary or permanent restoration type and supporting evidence according to policy. Record actual service recovery separately from the estimate and approval time. At approval set the approver and approval timestamp, update the current state and append history together. At closure record the closing user and time. History events do not preserve complete snapshots of previous approval fields.

## 11. Transaction recipes

### Atomic compare-and-swap updates

The caller supplies the expected version observed for **each existing row being updated**. Bind the row ID as `$1`, its expected version as `$2` and the new value as `$3` in each independent example. Use authorized, validated inputs. Return the new version to the caller after commit.

```sql
UPDATE outages
SET description = $3, updated_at = now(), version = version + 1
WHERE outage_id = $1 AND version = $2
RETURNING version;

UPDATE crew_assignments
SET assignment_status = 'Accepted', acting_user_id = $3,
    responded_at = now(), version = version + 1
WHERE crew_assignment_id = $1 AND version = $2
RETURNING version;

UPDATE outage_diagnoses
SET diagnosis_details = $3, version = version + 1
WHERE diagnosis_id = $1 AND version = $2
RETURNING version;
```

The acceptance example is the write step after checking eligibility and `Pending` status. Include the history insert in the same transaction. One affected row means the write and increment succeeded atomically. Zero affected rows means the conditional write failed. Abort the operation. Where the API distinguishes absence from conflict, use an authorized existence check or the locked row to identify a missing record. Map stale versions to **HTTP 409 Conflict**. Never silently retry with the latest version.

TypeORM `version: true` alone cannot prevent lost updates. Never use unconditional `save()` or ID-only updates for concurrency-sensitive changes. A fresh version read under lock cannot replace the caller's expected version.

### Transaction helpers

Illustrative ESM snippets share the helpers below. Each `write` call is a separate operation. Inputs such as `actor` (a user ID string) come from trusted context. `policy` stands for future authorization, eligibility, transition, evidence and conflict checks that throw on failure. Its methods must use the supplied manager and acquire any additional locks in section 12 order. The `expected` object holds caller-supplied versions for this operation. Its keys and the policy helpers are illustrative adapter inputs, not database columns. Use one transaction manager for all related writes.

```js
import { randomUUID } from 'node:crypto'

const write = work => db.transaction('READ COMMITTED', work)
const lock = (m, entity, where) => m.getRepository(entity).findOneOrFail({
  where, lock: { mode: 'pessimistic_write' },
})

async function change(m, entity, key, version, fields) {
  if (!Number.isInteger(version) || version < 1) throw new Error('Expected version required')
  const result = await m.createQueryBuilder().update(entity)
    .set({ ...fields, version: () => 'version + 1' })
    .where({ ...key, version }).returning('version').execute()
  if (result.affected !== 1) throw new Error('Conditional write failed')
  return result.raw[0].version
}

async function move(m, outage, next, actor, reason, fields = {}) {
  const previous = outage.current_status
  await policy.transition(m, outage, next, actor)
  await change(m, 'Outage', { outage_id: outage.outage_id }, expected.outage, {
    ...fields, current_status: next, updated_at: new Date(),
  })
  await m.getRepository('OutageStatusHistory').insert({
    outage_id: outage.outage_id, from_status: previous, to_status: next,
    changed_by: actor, change_reason: reason,
  })
}
```

### Register an outage

```js
const registered = await write(async m => {
  await policy.registration(m, actor, input)
  const row = await m.getRepository('Outage').save({
    outage_reference: randomUUID(), reported_by: actor, current_status: 'New',
    outage_type: input.type, description: input.description,
    severity: input.severity, priority: input.priority,
  })
  const outage_id = row.outage_id
  await m.getRepository('OutageStatusHistory').insert({
    outage_id, from_status: null, to_status: 'New', changed_by: actor,
  })
  for (const zone_id of input.zoneIds ?? [])
    await m.getRepository('OutageAffectedZone').insert({ outage_id, zone_id })
  for (const asset_id of input.assetIds ?? [])
    await m.getRepository('OutageAffectedAsset').insert({ outage_id, asset_id })
  return row
})
```

### Assign a crew

```js
await write(async m => {
  const o = await lock(m, 'Outage', { outage_id })
  const crew = await lock(m, 'Crew', { crew_id })
  await policy.dispatch(m, actor, o, crew)
  const row = await m.getRepository('CrewAssignment').save({
    outage_id, crew_id, assigned_by: actor, assignment_status: 'Pending',
  })
  await m.getRepository('AssignmentHistory').insert({
    crew_assignment_id: row.crew_assignment_id, from_status: null,
    to_status: 'Pending', acted_by: actor,
  })
  await move(m, o, 'Crew Assigned', actor, 'Crew dispatched')
})
```

### Accept or reject

```js
await write(async m => {
  const o = await lock(m, 'Outage', { outage_id })
  const crew = await lock(m, 'Crew', { crew_id })
  const a = await lock(m, 'CrewAssignment', { crew_assignment_id, outage_id, crew_id })
  if (a.assignment_status !== 'Pending' || !['Accepted', 'Rejected'].includes(decision))
    throw new Error('Invalid response')
  const rejected = decision === 'Rejected'
  const reason = rejected ? input.reason?.trim() : null
  if (rejected && !reason) throw new Error('Rejection reason required')
  await policy.response(m, actor, o, crew, a, decision)
  await change(m, 'CrewAssignment', { crew_assignment_id }, expected.assignment, {
    assignment_status: decision, acting_user_id: actor,
    responded_at: new Date(), rejection_reason: reason,
  })
  await m.getRepository('AssignmentHistory').insert({
    crew_assignment_id, from_status: 'Pending', to_status: decision, acted_by: actor, reason,
  })
  if (rejected && !(await policy.hasValidCoverage(m, o)) &&
      await policy.canTransition(m, o, 'Awaiting Crew', actor)) {
    await move(m, o, 'Awaiting Crew', actor, reason)
  }
})
```

### Record findings and start repair separately

```js
await write(async m => {
  const o = await lock(m, 'Outage', { outage_id })
  await policy.diagnosis(m, actor, o, input)
  await m.getRepository('OutageDiagnosis').insert({
    outage_id, recorded_by: actor, crew_assignment_id: input.assignmentId,
    root_cause_category_id: input.categoryId, diagnosis_details: input.details,
  })
})

await write(async m => {
  const o = await lock(m, 'Outage', { outage_id })
  await policy.startRepair(m, actor, o, input)
  await lock(m, 'OutageDiagnosis', { diagnosis_id, outage_id })
  await change(m, 'OutageDiagnosis', { diagnosis_id, outage_id }, expected.diagnosis, {
    repair_started_at: input.startedAt,
  })
  await move(m, o, 'Repair In Progress', actor, 'Repair started')
})
```

### Submit and approve restoration

Submission and approval are distinct user actions. Never hold a transaction open during human review.

```js
await write(async m => {
  const o = await lock(m, 'Outage', { outage_id })
  await policy.submission(m, actor, o, input)
  await move(m, o, 'Pending Restoration Approval', actor, input.reason, {
    restoration_submitted_by: actor, restoration_type: input.type,
    actual_restoration_at: input.recoveredAt,
  })
})

await write(async m => {
  const o = await lock(m, 'Outage', { outage_id })
  await policy.approval(m, approver, o)
  await move(m, o, 'Restored', approver, 'Restoration approved', {
    restoration_approved_by: approver, restoration_approved_at: new Date(),
  })
})
```

## 12. Isolation, locks and failure handling

PostgreSQL READ COMMITTED takes a fresh snapshot per statement. Two dispatchers can both see an empty assignment search. A pessimistic write lock (`SELECT ... FOR UPDATE`) on missing rows protects nothing.

1. Standardize lock order across writers. A proposed order is outages → crews → assignments → technician profiles → memberships → categories → diagnoses. Lock multiple rows of one kind in ascending numeric ID order, including both crews during reassignment. Skip unrelated kinds. Revalidate IDs discovered before locking.
2. Lock the outage and crew parents even for the first assignment. After waiting, recheck coverage and any approved conflict policy with fresh queries. All dispatch, withdrawal and reassignment writers must follow the same protocol.
3. Recheck eligibility and state while locked. Membership writers should lock the same crew and technician parents before testing date overlaps. Coordinate category deactivation and diagnosis creation on the category row.
4. Append events and return from the callback to commit. Throw on any failed operation, including a stale version or failed event insert, to roll back all related changes, status updates and history records together. Never swallow a failed statement and continue in an aborted transaction. Tests use savepoints for expected failures. On deadlock (40P01) or serialization failure (40001), retry the whole operation only with bounded retries and safe idempotency. Defer external effects until commit.

## 13. Service validation checklist

- Authenticate the actor, authorize the action and scope access to the specific record. Validate technician role, active account, active employment and active crew. Check effective membership on the business date using inclusive bounds and an open end for null `valid_to`.
- Resolve overlap and concurrent leader rules under lock. Preserve prior membership periods. Check conflicting active attempts for both outage and crew, including on retry.
- Scope assignment lookups by outage and check the technician belongs to that crew. Require an active category for new selections. Verify affected infrastructure and eligibility for planned work.
- Require an approved transition, reason where applicable, restoration evidence and approval authority. Agree on separation of submitter and approver. Protect archived or closed records from unauthorized edits.
- Derive previous status from locked data. Keep current rows and both applicable event streams consistent in one transaction. Set `updated_at` explicitly. Order events by timestamp and then history ID because transaction timestamps can tie.

## 14. Migrations and proposed seed

[Migration 7](src/database/migrations/1797776587441-CorrectOutageWorkflowSchema.js) adds version checks and predecessor tracking and enforces same-outage assignment references. Before upgrading an existing six-migration database, check for inconsistent diagnoses on the intended target.

```sql
SELECT d.diagnosis_id, d.outage_id, d.crew_assignment_id, a.outage_id AS assignment_outage
FROM outage_diagnoses d
LEFT JOIN crew_assignments a ON a.crew_assignment_id = d.crew_assignment_id
WHERE d.crew_assignment_id IS NOT NULL
  AND a.outage_id IS DISTINCT FROM d.outage_id;
```

If any rows appear, stop and obtain a reviewed data correction before upgrading. The new FK rejects these rows and the default transactional migration rolls back. Migration 7 does no automatic repair. On a fresh database apply all seven in order. Check the target and pending list before running `npm run migration:run`, then confirm seven applied entries with `npm run migration:show`.

**Rollback loses data.** Reverting migration 7 removes both composite FKs, the new unique constraint, checks and index, restores the original diagnosis assignment-only FK and drops all three version columns and the predecessor column. Reapplying resets versions to 1 and predecessors to NULL. It cannot reconstruct lost links or counters. Exercise rollback only in a disposable cluster, never on `gridwatch_dev`.

From the repository root in PowerShell, use an existing disposable database with the server's PostgreSQL connection settings. The guard checks the actual target before running pending migrations. The scripts use [the server DataSource](src/config/data-source.js). Automatic synchronization is disabled.

```powershell
Set-Location server
$env:DB_NAME = 'gridwatch_migration_test'
node --input-type=module -e "import db from './src/config/data-source.js'; await db.initialize(); try { const [r] = await db.query('SELECT current_database() AS name'); if (r.name !== 'gridwatch_migration_test') throw Error('Unexpected database'); console.log(r.name) } finally { await db.destroy() }"
if ($LASTEXITCODE -ne 0) { throw 'Database verification failed' }
npm.cmd run migration:show
if ($LASTEXITCODE -ne 0) { throw 'Migration inspection failed' }
npm.cmd run migration:run
if ($LASTEXITCODE -ne 0) { throw 'Migration failed' }
npm.cmd run migration:show
```

The identity/access and infrastructure migrations must precede these five files in [migration order](src/database/migrations).

1. `1797668630085-CreateOutageCoreTables.js`
2. `1797669487799-CreateTechnicianAndCrewTables.js`
3. `1797670200183-CreateCrewAssignmentTables.js`
4. `1797670969187-CreateOutageDiagnosisTables.js`
5. `1797776587441-CorrectOutageWorkflowSchema.js`

**Starter categories await team confirmation before development database seeding.** The proposed command is `npm.cmd run seed:root-causes`. It writes to the configured database and has no disposable-target guard. Keep it out of normal setup until confirmed. The diagnosis suite exercises the seeder inside a rolled-back transaction.

The [seeder](src/database/seeds/root-cause-categories.seed.js) proposes Equipment Failure, Overloading, Weather Conditions, Vegetation Interference, External Damage, Protection System Fault, Planned Maintenance, Unknown and Other. It skips conflicting category names, retaining existing IDs, customized descriptions and inactive flags.

## 15. Database verification

Run from `server` with Node.js 24.11+ and the server dependencies installed. Use a dedicated local PostgreSQL test environment. Never point destructive tests at a development or shared database.

```sh
# Standalone workflow suite creates its own cluster
node --test test/workflow.database.test.js

# Requires all seven migrations on gridwatch_migration_test for the existing suites
npm run test:database

# Full backend regression run, including workflow tests
node --test --test-concurrency=1 "test/*.test.js" "tests/*.test.js"
```

The six original integrity suites use the configured PostgreSQL host and a pre-migrated `gridwatch_migration_test`. They verify the database name and use transaction-scoped fixtures. Identity sequences can advance after rollback. Run suites sequentially, with no other writers. The full backend run also includes authentication, permissions, session and provisioning tests.

The [workflow suite](test/workflow.database.test.js) uses a [temporary cluster](test/helpers/isolated-postgres.js) even when invoked by `test:database`. Install matching PostgreSQL server utilities (`initdb` and `pg_ctl` on PATH, PostgreSQL 18 tested). Use a non-root account allowed to launch processes, write private temporary files and bind an available IPv4 loopback port. Client libraries alone are insufficient. The helper checks the actual data directory before creating its database. The suite verifies the database name and port before migration work. Keep rollback tests inside that cluster.

**Portability and cleanup.** The port probe releases its socket before startup, so a competing process can claim the port. Restricted Windows environments can block PostgreSQL startup. On Unix, check socket-directory permissions as well. The helper allows 60 seconds for `initdb`, requests a 30-second wait for each start and stop with a 40-second process timeout, and attempts fast shutdown before removing its generated directory. A failed stop or interrupted process can leave a server, logs and temporary password file behind. Verify the exact `gridwatch-test-*` directory and server state before manual cleanup. Never remove a live data directory.

The final combined regression run reported **652 passed, 0 failed, 0 skipped**. The original 212 tests comprised 175 existing backend tests and 37 Phase 5 workflow tests. The merge added 440 outage tests. The workflow count includes the parent test. The expected foreign-key failure exercises transactional rollback on inconsistent legacy data. Coverage includes populated upgrade, revert, reapplication, schema alignment and competing conditional writers on all three tables. Service authorization and concurrent dispatch policy still need separate testing.

## 16. Limitations and pending dependencies

**Awaiting team approval.** These decisions remain open. Migration 7 does not settle them.

- Whether an outage may have multiple active crews.
- Whether duplicate active assignments of the same crew are allowed.
- Whether repair activities need separate history storage.
- How to retain complete restoration submission and approval history.
- Approval of the proposed root-cause categories.
- The final outage reference generation format.
- Audit storage and ownership coordination with Abdullah.

### Other integration limits

- Confirm remaining transitions, permissions, business timezone and evidence requirements before implementing production writes.
- Current restoration fields store one set of values. Repeated approvals can overwrite earlier details. Status history alone is insufficient for independent evidence or approval versions. Agree on retention and new tables before extending this model.
- Review generated migrations for `GENERATED ALWAYS AS IDENTITY`. The existing migrations specify it explicitly even where TypeORM metadata loses the ALWAYS option.
- Material consumption, inventory, work-order integration, notifications, SLA tracking, safety permits, shifts and handover tables remain pending. No such dependencies are assumed by the examples.

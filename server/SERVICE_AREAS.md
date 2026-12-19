# Service area API

The router is mounted only in the integration test. Before enabling it in
src/app.js, agree on read, create, update and deactivation permissions with
Abdullah. Mount src/routes/service-area.routes.js at /api/service-areas after
authentication and method-specific authorization, before notFound. Ensure
PATCH checks permission for changes to is_active. Add authentication and
authorization tests for denied and permitted requests before rollout.

| Method | Path | Result |
| --- | --- | --- |
| GET | /api/service-areas | 200 with an array and pagination metadata |
| GET | /api/service-areas/:id | 200 with one area |
| POST | /api/service-areas | 201 with the created area |
| PATCH | /api/service-areas/:id | 200 with the updated area |

Success returns success true, message and data. Lists include meta with page,
limit, total and totalPages. Results are ordered by ascending service_area_id.
IDs are positive decimal strings without leading zeros up to 9223372036854775807.
List parameters are page (default 1), limit (default 20, range 1–100),
search (literal case-insensitive substring of code or name), and is_active
(true or false). Omit is_active to include both states.

POST requires area_code (1–30 characters, unique using database equality)
and area_name (1–120). Optional description accepts text or null and
is_active accepts a JSON boolean (default true). Strings are trimmed.
PATCH accepts at least one of these fields. Other body fields are rejected.
Records also include service_area_id, created_at and updated_at.

Errors return success false, message and null data. Invalid input returns 400,
missing areas 404, duplicate codes or active zones preventing deactivation 409,
and unexpected failures 500 with a generic message.

## Concurrent changes

PATCH locks the parent row for update before checking active zones.
Future zone creation, activation and reassignment must lock the destination
area in the same transaction and verify it is active after obtaining the lock.
Direct writes bypassing this protocol can add active zones to inactive areas.

## Integration tests

From server run `node --test --test-concurrency=1 test/*.test.js` with the
migrations applied to gridwatch_migration_test. The API test verifies the
connected database before writes and removes its temporary rows. Identity
sequences advance during tests.

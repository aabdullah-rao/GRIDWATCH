# Service area API

The application mounts this router at `/api/service-areas`. Sign in through
`POST /api/auth/login` and send the `gridwatch_access` cookie on every request.
For cross-origin browser requests use `credentials: 'include'` with fetch or
`withCredentials: true` with Axios. Authentication loads the active user and
current grants from PostgreSQL. Responses use `Cache-Control: no-store`.

| Method | Path | Required permission | Result |
| --- | --- | --- | --- |
| GET | /api/service-areas | `service_areas.read` | 200 with an array and pagination metadata |
| GET | /api/service-areas/:id | `service_areas.read` | 200 with one area |
| POST | /api/service-areas | `service_areas.create` | 201 with the created area |
| PATCH | /api/service-areas/:id | `service_areas.update` plus `service_areas.archive` whenever the body contains `is_active` | 200 with the updated area |

GET requires no mutation headers. POST and PATCH require all three headers below.
The browser supplies `Origin` automatically. It must exactly match `FRONTEND_URL`
(the example uses the local default).

```http
Origin: http://localhost:5173
X-GridWatch-Request: 1
Content-Type: application/json
```

Mutation requests pass the trusted-request check before authentication.
A missing or incorrect origin or request marker returns 403. A non-JSON
content type returns 400. Missing, invalid or expired authentication returns
401 and missing permissions return 403. After the base permission check,
the router parses up to 16 KiB of JSON (413 above the limit). PATCH then
checks archive permission for deactivation, reactivation and unchanged
`is_active` values. Omit that field for ordinary edits. A rejected PATCH
does not apply any of its other fields.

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

From `server` with dependencies installed, run the focused suite with
`node --test test/service-area.api.test.js`. Install matching PostgreSQL
`initdb` and `pg_ctl` utilities on PATH and use an account allowed to start
a temporary loopback server. The [isolation helper](test/helpers/isolated-postgres.js)
creates a disposable cluster. The suite checks the database name and port
before applying migrations and seeding permissions there. It uses the real
Express app, signed cookies and database grants, compares stored rows after
denied writes and removes the cluster on completion.

For the combined regression run, first configure a dedicated test host with
all migrations applied to `gridwatch_migration_test` for the other database
suites. Never run fixtures against the development database. Run sequentially
from `server` with no other writers.

```sh
node --test --test-concurrency=1 "test/*.test.js" "tests/*.test.js"
```

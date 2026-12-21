# Infrastructure lookups

Use these read-only selectors for outage registration, affected resources and asset registration.
For service areas use the [existing directory](SERVICE_AREAS.md).

## Access

Sign in through `POST /api/auth/login`. Send the `gridwatch_access` cookie on each GET.
For cross-origin fetch calls use `credentials: 'include'`. These reads do not require
`X-GridWatch-Request`, JSON bodies or mutation origin checks. Responses use `Cache-Control: no-store`.

**Module-level access policy.** As in PR #18, an authenticated user with the specified
read permission may retrieve all eligible records through these minimal projections.
Filters narrow results. They do not grant access. Lookup access grants no right to read
or change a particular outage. Outage handlers must independently enforce record-level
authorization and revalidate selected resources before saving.

| GET endpoint | Required permission | Optional ID filters | Returned row fields |
|---|---|---|---|
| `/api/zones/lookup` | `service_areas.read` | `service_area_id` | `zone_id`, `service_area_id`, `zone_code`, `zone_name` |
| `/api/feeders/lookup` | `service_areas.read` | `service_area_id`, `zone_id` | `feeder_id`, `zone_id`, `feeder_code`, `feeder_name` |
| `/api/assets/lookup` | `assets.read` | `service_area_id`, `zone_id`, `feeder_id`, `asset_type_id` | `asset_id`, `asset_tag`, `asset_name`, `asset_type_id`, `zone_id`, `feeder_id`, `asset_status` |
| `/api/asset-types/lookup` | `assets.read` | None | `asset_type_id`, `type_code`, `type_name` |

## Eligibility and queries

- Zones and their service areas must both be active. Feeders must also be active.
- Assets require an active zone and service area. Exclude assets with a non-null
  `archived_at` or `asset_status = 'archived'`. Preserve `active`, `inactive` and
  `under_maintenance`. An inactive feeder does not hide its assets. Without a
  `feeder_id` filter, assets with no feeder are included with `feeder_id: null`.
- All asset types are eligible. There is no active flag on this table.
- Keep IDs as decimal strings, including in frontend state. Valid filters range from
  `1` through `9223372036854775807` without signs, spaces or leading zeros.
- Every endpoint accepts `search`, `page` and `limit`. Search trims surrounding whitespace
  and matches literal, case-insensitive substrings of the code (asset tag for assets)
  or name. Encode query strings with `URLSearchParams` so a literal percent sign becomes
  `%25`. Percent signs, underscores and backslashes have no wildcard meaning.
- All supplied filters must match. Results use ascending numeric primary key order.
  Page numbers start at 1. The default limit is 20 and the maximum is 100.
  `total` counts all matches, and `totalPages` rounds up `total / limit`.
  A valid combination with no matches returns HTTP 200, `data: []` and zero totals.
  Pages past the end also return an empty array and retain the matching totals.

## Example

```http
GET /api/assets/lookup?service_area_id=8&zone_id=21&asset_type_id=3&search=cable&page=1&limit=20
```

```json
{
  "success": true,
  "message": "Lookup results retrieved.",
  "data": [
    {
      "asset_id": "9007199254740993",
      "asset_tag": "CB-12",
      "asset_name": "North cable",
      "asset_type_id": "3",
      "zone_id": "21",
      "feeder_id": null,
      "asset_status": "under_maintenance"
    }
  ],
  "meta": { "page": 1, "limit": 20, "total": 1, "totalPages": 1 }
}
```

Errors use `success: false`, a message and `data: null`. Missing, invalid or expired
authentication returns 401. Insufficient permissions return 403. Invalid IDs, invalid
pagination, unsupported parameters and duplicate parameters return 400.

## Cascading selections

1. Load `GET /api/service-areas?is_active=true`. Choosing area `8` loads
   `GET /api/zones/lookup?service_area_id=8`.
2. Choosing zone `21` loads `GET /api/feeders/lookup?zone_id=21` and
   `GET /api/assets/lookup?zone_id=21`. Keep the feeder optional.
3. Choosing feeder `32` narrows the asset list to
   `GET /api/assets/lookup?zone_id=21&feeder_id=32`. Omit the parameter when cleared.
4. Use `GET /api/asset-types/lookup` for asset registration or add `asset_type_id=3`
   to filter the asset list. Reset pagination and clear dependent selections whenever
   their parent changes.

## Tests

From `server`, run `node --test test/infrastructure-lookup.api.test.js`. The focused
suite uses the real app, signed cookies and database grants. The [cluster helper](test/helpers/isolated-postgres.js)
requires PostgreSQL `initdb` and `pg_ctl` on PATH, a writable temporary directory
and permission to run a local loopback server. It creates and removes a disposable
cluster. The suite checks the database name and port before migrations and fixtures.

For the full regression suite, first configure an isolated PostgreSQL test host with
all migrations applied to `gridwatch_migration_test` for the other suites. Never use
the development database for fixtures. Run sequentially from `server`.

```sh
node --test --test-concurrency=1 "test/*.test.js" "tests/*.test.js"
```

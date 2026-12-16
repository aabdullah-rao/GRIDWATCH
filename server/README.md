# GRIDWATCH database setup

Run all commands from the server directory. Use Node.js 24.11+ (tested on
24.21) and npm. Install the locked dependencies with `npm ci`.

1. Use an existing PostgreSQL development database and login. The local
   development database is `gridwatch_dev`. Use a role with permission to
   connect and, when migrations are approved, create objects in the target schema.
2. If .env is missing, copy .env.example to .env. Keep .env private.
   Set DB_HOST, DB_PORT, DB_NAME, DB_USER and DB_PASSWORD for your local
   database. Keep NODE_ENV, PORT and FRONTEND_URL configured for the API.
3. Run `npm start` or `npm run dev`. Express starts after PostgreSQL connects.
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

Run `npm run test:database` from server after both the identity and infrastructure
migrations have been applied to gridwatch_migration_test. The command runs the
two test files sequentially. Avoid simultaneous invocations against this database.
Each process overrides the database name and verifies current_database() on its
own QueryRunner connection before writes. No .env edits are needed.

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

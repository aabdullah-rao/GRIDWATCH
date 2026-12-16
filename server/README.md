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
- src/database/seeds/ is reserved for future seeders. Nothing runs automatically.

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

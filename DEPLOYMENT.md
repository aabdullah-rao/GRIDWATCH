# GRIDWATCH on Render and Neon

Use one [Render web service](https://render.com/docs/web-services) with the
repository root as the working directory. Express serves Vite's output and
the API on the same HTTPS origin. Keep automatic deployments disabled until
database setup and first Administrator provisioning have been approved.

## Render settings

Use the Node runtime. Leave Root Directory empty. Set the health check path
to `/api/health` (queries PostgreSQL). Render supplies `PORT`. Production
listens on all IPv4 interfaces. Use a supported Node 24 release, at least
24.11, and pin the tested version in [Render](https://render.com/docs/node-version).

Build command

```sh
npm --prefix server ci --omit=dev && npm --prefix client ci --include=dev && npm --prefix client run build
```

Start command

```sh
npm --prefix server start
```

The client build needs Vite from devDependencies even with production mode
enabled. Configure these values in Render before building. Replace angle
brackets. Never commit secrets or put them in any VITE_ variable.

```dotenv
NODE_VERSION=24.21.0
NODE_ENV=production
SERVE_CLIENT=true
VITE_API_BASE_URL=/api
FRONTEND_URL=https://<service>.onrender.com
TRUST_ONE_PROXY=false
DB_HOST=<direct Neon endpoint hostname>
DB_PORT=5432
DB_NAME=<database>
DB_USER=<runtime role>
DB_PASSWORD=<runtime role password>
DB_SSL=true
JWT_SECRET=<64 hex characters from 32 random bytes>
JWT_ISSUER=gridwatch-api
JWT_AUDIENCE=gridwatch-web
LOGIN_RATE_LIMIT=10
LOGIN_WINDOW_SECONDS=900
AUDIT_REQUIRED=true
OUTAGE_SCOPES=[]
WORK_ORDER_SCOPES=[]
SAFETY_PERMIT_CHECKLIST=[]
```

Generate a fresh JWT key with a password manager or `openssl rand -hex 32`.
Use one canonical HTTPS origin without a trailing slash or path. Redirect
other domains to it. Rebuild after changing Vite settings. The three new
switches accept only lowercase true or false and default to false.
Local development keeps the two existing servers and localhost API URL.

The audit setting above is a recommendation for a migrated database.
Review [application settings](server/README.md) with the project owner.
Replace empty scope lists with approved assignments using cloud IDs before
testing scoped workflows. Permit requests need an approved checklist.

## Database and first Administrator

1. Select a dedicated Neon project, branch and database. Copy the DNS
   hostname alone from the connection details and use the raw password.
   TypeORM passes verified TLS to pg with `DB_SSL=true`. Keep certificate
   validation enabled. Check the hostname and trust chain if it fails.
   See [Neon connection security](https://neon.com/docs/connect/connect-securely).
2. From a controlled operator environment with a separate migration role,
   set the same DB settings including TLS, verify the target and recovery
   plan, then run from server/ after installing dependencies

   ```sh
   npm run migration:show
   npm run migration:run
   npm run migration:show
   npm run seed:permissions
   npm run seed:root-causes
   ```

   Review these operations before execution. Permissions include baseline
   roles. Review infrastructure data separately. Keep migration and seed
   commands out of builds and starts. Grant the runtime role only required
   schema usage, table, sequence and function privileges.
3. Before opening the service to traffic, have an authorized operator
   perform the one-time procedure below. Keep `npm run bootstrap:admin`
   restricted to interactive local development on the loopback gridwatch
   database. Its checks are unchanged.

## One-time Neon Administrator provisioning

Run from a trusted workstation using Bash, Node 24 and psql 18 with trusted
system CAs. Start at the repository root after migrations and permission
seeding. Never add these steps to Render, CI, application startup or a
request handler. Keep temporary credentials out of files and shell history.
Use a dedicated shell without tracing, session recording or inherited PG
overrides. Keep the owner session available for immediate cleanup.

### Verify the approved target

Replace placeholders. Obtain the expected host and database independently
from the approved change record. Copy the actual direct endpoint and
database from the selected Neon branch. Use a lowercase database identifier
and a nonsecret operator ID. The CLI accepts direct ep- hosts under
aws.neon.tech or azure.neon.tech on port 5432. Pooler hosts are refused.

```bash
cd server
set +x
export PROVISION_OPERATOR='<operator-id>'
export PROVISION_EXPECTED_HOST='<approved-direct-host>'
export PROVISION_EXPECTED_DATABASE='<approved-database>'
export DB_HOST='<actual-direct-host>'
export DB_NAME='<actual-database>'
export DB_PORT=5432 DB_SSL=true DB_USER=gridwatch_provisioner
export PGSSLMODE=verify-full PGSSLROOTCERT=system
unset PGOPTIONS PGPASSWORD DB_PASSWORD
[[ "$DB_HOST" == "$PROVISION_EXPECTED_HOST" && "$DB_NAME" == "$PROVISION_EXPECTED_DATABASE" ]] || exit 1
psql -X -W -v ON_ERROR_STOP=1 -h "$DB_HOST" -p 5432 -d "$DB_NAME" -U '<authorized-owner>'
```

In psql, inspect the connection, TLS and database before continuing.
Use an owner with role administration and grant rights. Stop on any mismatch
or pre-existing provisioner role. Investigate existing access before retrying.

```sql
\conninfo
SELECT current_database(), current_user;
SELECT rolname FROM pg_roles WHERE rolname = 'gridwatch_provisioner';
```

### Grant temporary access

In the verified owner session run the following block. Use a fresh random
database password from a password manager at the two hidden `\password`
prompts. This credential is separate from the Administrator password.
The transaction creates a dedicated role with a 30-minute password expiry.
The narrow UPDATE grants allow PostgreSQL row locks used by the service.
These grants still confer write access, so restrict the credential to the
approved operator and revoke it immediately afterwards.

```sql
BEGIN;
CREATE ROLE gridwatch_provisioner NOLOGIN NOINHERIT CONNECTION LIMIT 1;
GRANT USAGE ON SCHEMA public TO gridwatch_provisioner;
GRANT SELECT ON public.roles, public.role_permissions, public.permissions TO gridwatch_provisioner;
GRANT UPDATE (created_at) ON public.roles, public.role_permissions TO gridwatch_provisioner;
GRANT UPDATE (description) ON public.permissions TO gridwatch_provisioner;
GRANT SELECT (role_id, user_id, account_status, is_active, created_at, updated_at),
  INSERT ON public.users TO gridwatch_provisioner;
SELECT format('GRANT CONNECT ON DATABASE %I TO gridwatch_provisioner', current_database()) \gexec
\password gridwatch_provisioner
SELECT format('ALTER ROLE gridwatch_provisioner LOGIN VALID UNTIL %L',
              clock_timestamp() + interval '30 minutes') \gexec
COMMIT;
\q
```

### Run the CLI once

In the same Bash shell, run the entire subshell. The temporary database
password is read silently and leaves the environment when the subshell exits.
The CLI checks explicit environment settings before application dotenv loading.

```bash
(
  IFS= read -r -s -p 'Temporary database password: ' DB_PASSWORD || exit 1
  printf '\n'
  export DB_PASSWORD
  npm run bootstrap:cloud-admin
)
```

Check the displayed hostname, database and role against the approved target.
Type the complete displayed `CREATE ADMIN ON <host>/<database> AS gridwatch_provisioner`
phrase. Enter the full name, email and a unique Administrator password twice
when prompted. All input is hidden. Use at least 15 characters and comply
with the existing account policy. Never supply account details as arguments.
The CLI verifies the authorized TLS socket, peer certificate, database,
login and effective role on the same connection before and after prompting.
It uses the existing first-Administrator transaction. Any existing
Administrator, including an archived or disabled account, blocks creation.
Retain the success event with the change record. It includes the self-reported
operator ID, target, user ID and timestamp. Keep independent operator records.

### Revoke access immediately, including after an interrupted attempt

Reconnect as the owner to the same verified branch and database. Confirm
the role belongs to this operation before revoking anything.

```bash
psql -X -W -v ON_ERROR_STOP=1 -h "$DB_HOST" -p 5432 -d "$DB_NAME" -U '<authorized-owner>'
```

```sql
\conninfo
ALTER ROLE gridwatch_provisioner NOLOGIN PASSWORD NULL;
SELECT pg_terminate_backend(pid) FROM pg_stat_activity
  WHERE usename = 'gridwatch_provisioner' AND pid <> pg_backend_pid();
REVOKE ALL PRIVILEGES ON public.users, public.roles, public.role_permissions,
  public.permissions FROM gridwatch_provisioner;
REVOKE USAGE ON SCHEMA public FROM gridwatch_provisioner;
SELECT format('REVOKE CONNECT ON DATABASE %I FROM gridwatch_provisioner', current_database()) \gexec
DROP ROLE gridwatch_provisioner;
SELECT rolname FROM pg_roles WHERE rolname = 'gridwatch_provisioner';
\q
```

Require zero rows from the final query. If termination or removal fails,
keep login disabled and have the database owner resolve remaining sessions
or grants. Password expiry alone does not close existing sessions. Delete
the temporary secret from the password manager and close the shell. Verify
Administrator sign-in over HTTPS when the service is available. On an
ambiguous failure, check account state before retrying. Never delete an
existing Administrator to repeat this process.

For reference see [Neon TLS](https://neon.com/docs/connect/connect-securely),
[psql password prompts](https://www.postgresql.org/docs/current/app-psql.html)
and [PostgreSQL connection verification](https://www.postgresql.org/docs/current/libpq-connect.html).

## Release checks

- Start with proxy trust off. Login and registration limits then use the
  socket peer, so clients behind a proxy can share a bucket. Before opening
  access, verify the actual ingress chain and that direct access is blocked.
  Enable TRUST_ONE_PROXY only if every path has a trusted immediate proxy
  that supplies the real client as the rightmost forwarded address and
  sanitizes forwarded host and protocol. Otherwise keep it off pending a
  reviewed network-specific configuration. See [Express proxy guidance](https://expressjs.com/en/guide/behind-proxies/).
- In staging, verify two independent client IPs have separate limits and
  changing a supplied X-Forwarded-For cannot avoid HTTP 429. The in-memory
  counters reset on restart and are per process. Check [free plan limits](https://render.com/docs/free)
  before relying on continuous in-process SLA monitoring. A stopped service
  cannot run the monitor.
- Check health, a deep-link refresh, theme loading and browser CSP errors.
  Confirm an unknown /api path gives JSON 404. Verify sign-in, session
  refresh and sign-out over HTTPS. Inspect the Secure, HttpOnly, SameSite=Lax
  cookie scoped to /api. Trusted mutations require the exact Origin,
  X-GridWatch-Request header set to 1 and JSON. Verify a foreign origin fails.
- For local deployment checks build the client with VITE_API_BASE_URL=/api,
  then run `node --test test/deployment.test.js` from server/. These tests
  do not connect to PostgreSQL. Never run regression suites against Neon.

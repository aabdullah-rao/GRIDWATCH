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
3. **Provisioning requires a separate approved change before launch.**
   The existing bootstrap accepts only interactive development use without
   arguments on the local gridwatch database. It verifies loopback DNS and
   both PostgreSQL connection addresses, requires explicit confirmation
   and hides password entry. Leave these checks intact. Do not tunnel,
   spoof development mode, insert credentials manually or expose a web route.
4. Have an authorized operator use a separately reviewed, one-time offline
   CLI with short-lived access. Require a specific allowlisted Neon endpoint,
   verified TLS, database and role checks, interactive target confirmation
   and hidden password entry. Reuse the existing createFirstAdmin service
   for validation, locking, first-account checks and hashing. Record operator,
   target and resulting account ID without credentials. Verify sign-in and
   revoke provisioning access. Keep the tool and its secrets off Render.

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

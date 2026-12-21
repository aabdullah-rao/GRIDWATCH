# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some Oxlint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the Oxlint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and Oxlint's TypeScript related rules in your project.

## GRIDWATCH authentication

The client uses the existing Express `/api/auth/login`, `/api/auth/me`, and
`/api/auth/logout` endpoints. Set `VITE_API_BASE_URL` to the API base URL (default:
`http://localhost:5000/api`) and configure the backend `FRONTEND_URL` to the exact
client origin. Use the same hostname (localhost or 127.0.0.1) for both in local
development. See `server/README.md` for JWT configuration and account bootstrap.

The session provider restores the profile on reload, keeps it only in memory,
and revalidates it when the window regains focus. The API sends credentials and
the required trusted-request header. Protected routes and navigation use the
existing permission keys; backend middleware remains the authorization boundary.
A failed session restore is retryable, and expired sessions redirect to login.
Logout clears the server-issued HttpOnly cookie; copied JWTs still expire at their
original expiry (no persistent token revocation). Business pages retain their
existing data integration status.

### Verification

From `client/` after `npm ci`:

```sh
node --test test/session.test.js
npm run lint
npm run build
```

Optional real-browser acceptance test: install dependencies in both projects,
ensure PostgreSQL `initdb` and `pg_ctl` are on PATH, and make Playwright and a
Chromium browser available to the test runner (Playwright is not a new application
dependency). For example, install Playwright in a separate tools directory, run
its browser installation, and set `PLAYWRIGHT_MODULE` to the absolute path of
its `index.mjs`; optionally set `CHROMIUM_EXECUTABLE` to a browser executable.
Then run from `server/`:

```sh
node --test test/e2e/auth.browser.mjs
```

The browser test starts its own disposable PostgreSQL cluster, runs existing
migrations and permissions seeding, provisions randomized fixtures for all six
roles, and starts Express and Vite on temporary loopback ports. It does not use the
local development database. It exercises validation, login, route restrictions,
reload, cookie handling, logout, and disabled account rejection.

# MovieMate API

## Local development

Use Node.js 24 or later and PostgreSQL. For the included local database, start Docker Desktop and run these commands in the backend directory:

1. Run `npm ci`. On a new installation, copy `.env.example` to `.env`, fill in `TMDB_READ_TOKEN` and replace all three occurrences of `CHANGE_ME` with the same random URL-safe local password. Docker sets this password when it first creates its database volume.
2. Run `docker compose up -d --wait postgres`. PostgreSQL listens on loopback port 55432 and keeps its data in a named volume. A pre-existing PostgreSQL server also works: set `DATABASE_URL` to an empty database owned by the app role.
3. Run `npm start`. Startup creates the schema and then opens the API on port 4000. Start React separately with `npm start`. Its development server proxies `/api` to the backend.

For local tests, create the test database once with `docker compose exec postgres createdb -U moviemate moviemate_test`. Set `TEST_DATABASE_URL` as shown in `.env.example`, then run `npm test`. Each test creates and removes a unique schema. Tests exercise the actual PostgreSQL driver, account/session persistence and concurrent writes; external providers are simulated.

## Migrating an existing SQLite installation

Stop the old API so new writes cannot arrive during the copy. Point `DATABASE_URL` at an empty MovieMate PostgreSQL database and run `npm run migrate:sqlite -- data/moviemate.sqlite` on the machine holding the original SQLite files. The import reads one SQLite snapshot (including committed WAL data), copies all four application tables in one PostgreSQL transaction and records its completion. Repeating a completed import skips the copy. Keep the original SQLite database and its sidecar files together as a backup. Start the new API after migration.

## Vercel

The API deploys to Vercel as one function, `api/index.js`, with the database on Neon. Import this repository as its own Vercel project with the framework preset "Other" and no build command; `vercel.json` routes every request to the function and serves only `public/`. Set `DATABASE_URL` to the Neon pooled connection URL and add `TMDB_READ_TOKEN`. Cookies are marked `Secure` on Vercel. The first request on each new instance applies the schema. Sign-in attempts are limited per client address in the `throttle` table, using the `X-Forwarded-For` value that Vercel sets.

The frontend project forwards `/api/*` to this project’s production domain with a rewrite, so the browser sees one origin and the session cookie stays first-party. Use the production domain, not a per-deployment URL, because Vercel’s deployment protection guards per-deployment URLs. Check `/api/health` after each deployment. To import SQLite data into Neon, run the migration from a developer machine with `DATABASE_URL` set to the Neon URL.

A long-running host also works: run `npm start` with the same variables and `NODE_ENV=production`.

## Application structure

`server.js` opens the database. `app.js` handles requests, session checks, JSON limits and errors. `routes.js` maps the API to controllers. `models/` owns the PostgreSQL schema and watchlist storage. `services/` contains the TMDB client and session helpers.

| Route under /api | Purpose |
| --- | --- |
| GET /health, GET /catalog/{path} | Health and allowlisted TMDB reads for discovery, releases, details, reviews and providers |
| POST /auth/signup, /auth/login, /auth/logout | Password accounts and cookie sessions |
| GET /auth/session | Restore the signed-in account |
| POST /auth/reset | Exchange email, recovery code and new password for a replacement recovery code |
| GET /auth/providers | List configured social providers |
| POST /auth/social/{provider}, GET /auth/social/{provider}/callback | Begin and complete social sign-in |
| GET or PATCH /profile | Read profile or update/remove profile image |
| POST /profile/import | Merge legacy browser watchlists, avatar and initial preferences transactionally |
| GET /watchlist, PUT or DELETE /watchlist/{movie,tv}/{id} | List, add, move and remove saved titles |
| GET or PATCH /preferences | Read or change the region and selected regional services |
| GET /recommendations | Rank unseen titles using Watched and Watching genre history, with optional limit, onMyServices, maxRuntime and today |

Writes accept JSON and require the `X-MovieMate: 1` header. The cookie’s opaque session token identifies the account (the database stores its digest). The frontend also sends `X-Account-Id` on account requests to detect tab/account changes. Remembered sessions last 30 days. Other sessions use a browser-session cookie and expire server-side after one day. Passwords use salted scrypt. Signup issues a recovery code. Reset replaces that code and revokes every existing session for the account.

On first sign-in from the original browser, a matching legacy local account can register with the password the user entered. Watchlist imports preserve existing server categories and original dates. Local account data is cleared after successful import. Guest preferences stay available locally. Social accounts are identified by provider and provider user ID.

## Optional social sign-in

Set `APP_ORIGIN` to the exact frontend origin, including the development port. Register its callback path `/api/auth/social/facebook/callback` or `/api/auth/social/twitter/callback` in the relevant provider console. Set the corresponding client ID and secret from `.env.example` and restart. Use an X OAuth 2.0 confidential web app with users.read and tweet.read access. Facebook uses public_profile and the configured Graph API version. Provider buttons appear when configured. Sign-in requests expire after ten minutes.

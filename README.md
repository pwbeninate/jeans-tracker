# Jeans Tracker

Track a denim collection: purchase info, age, tag size, measurements over time (one marked original), a dated photo timeline (one marked cover), and wash/wear logs with starting counts for used or existing pairs. Multi-user, with a REST API and web UI. The collection can be browsed as cards or as a sortable, filterable table (`/table`).

Stack: Next.js 15 (App Router) + TypeScript, Neon Postgres, Drizzle ORM, Vercel Blob (photos), Auth.js (email + password and passkeys via SimpleWebAuthn), Tailwind, SWR, Recharts.

## Local setup
```bash
npm install
cp .env.example .env.local   # set DATABASE_URL (Neon), AUTH_SECRET (openssl rand -base64 32), BLOB_READ_WRITE_TOKEN
npm run db:migrate           # apply drizzle/ migrations
npm run dev
```

## Scripts
`npm test` (unit tests), `npm run db:generate` (after schema changes), `npm run db:migrate`, `npm run build`.

## API
All routes need a session cookie and return JSON; errors are `{ error, details? }`. Other users' rows return 404.

| Resource | Routes |
|---|---|
| Signup | `POST /api/auth/signup` |
| Password | `POST /api/auth/password` (change it, or set one on a passkey-only account) |
| Passkeys | `POST /api/auth/passkeys/options` (starts a ceremony: `purpose` is `login`, `signup`, `register` or `step-up`), `GET/POST /api/auth/passkeys`, `PATCH/DELETE /api/auth/passkeys/:id` |
| Jeans | `GET/POST /api/jeans` (`?status=&sort=`), `GET/PATCH/DELETE /api/jeans/:id` |
| Measurements | `GET/POST /api/jeans/:id/measurements`, `GET/PATCH/DELETE /api/measurements/:id` |
| Washes | `GET/POST /api/jeans/:id/washes`, `GET/PATCH/DELETE /api/washes/:id` |
| Wears | `GET/POST /api/jeans/:id/wears`, `GET/PATCH/DELETE /api/wears/:id` |
| Photos | `GET/POST /api/jeans/:id/photos`, `POST /api/jeans/:id/photos/upload` (Blob client-upload token), `GET/PATCH/DELETE /api/photos/:id` |
| Export | `GET /api/export` (CSV) |

The passkey login and signup ceremonies end in Auth.js (`signIn("passkey")`), not at a route of their own. Signup with a passkey creates an account with no password. Adding a passkey or setting a password needs proof: the current password, or a fresh check with an existing passkey (`stepUp`).

An account with a passkey can remove its password on the Account page. This also ends in `signIn("passkey")` (`kind: "remove-password"`, with a `step-up` response), so one passkey check removes the password, signs out every other session and keeps this browser signed in. There is no account recovery: losing every passkey on an account without a password means losing access to it.

## Deploy to Vercel
1. Import the repo, then add Neon from the Marketplace (sets `DATABASE_URL`).
2. Set `AUTH_SECRET`. Signup is closed unless `ALLOW_SIGNUP=true`: set it to create your account, then remove it.
3. Storage → create a **public** Blob store and connect it to the project (sets `BLOB_READ_WRITE_TOKEN`). The Hobby plan includes 1 GB, and photos are resized to ~2000px JPEG in the browser before upload.
4. Run `npm run db:migrate` against the production database before the first deploy and after schema changes.
5. Set `WEBAUTHN_ORIGIN` to the production origin (e.g. `https://jeans.example.com`). Passkeys are bound to that domain. Without the variable it falls back to the Vercel production URL, so adding a custom domain later would strand existing passkeys. Preview deployments use the production origin too, so the browser refuses passkeys there: sign in with a password on previews. An account without a password can't sign in there. Node.js 22 or later is required (SimpleWebAuthn v14).

## Backups & restore
Production data is the Neon database plus the photo files in Vercel Blob. `/api/export` is a per-user CSV, not a backup.

- **Neon history**: Neon can restore or branch the database to any point inside its history window (the length depends on your plan). Create a branch before running prod migrations.
- **Off-platform copy**: `brew install libpq` (for `pg_dump`), copy `.env.backup.example` to `.env.backup` with the production values, then run `npm run backup`. Each run writes `backups/<timestamp>/db.dump` and `manifest.json` (row counts and a blob index), and mirrors photos into `backups/blobs/`. Only new photos are downloaded. The script only reads from the source. `--env <file>` points it at another env file, such as `.env.local` for dev.

Restore:
1. Database: `pg_restore --clean --if-exists --no-owner --no-acl -d "<direct target url>" backups/<timestamp>/db.dump`. Try it on a fresh Neon branch first.
2. Photos: re-upload each file under `backups/blobs/` with `put(pathname, file, { access: "public", addRandomSuffix: false })` so pathnames match. If the photos went into a new Blob store, its hostname differs, so update the rows: `update photos set url = replace(url, '<old host>', '<new host>');`.

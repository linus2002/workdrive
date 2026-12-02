# WorkDrive server

A small Node.js server (Node 24, built-ins only: `node:http`, `node:sqlite`, `node:crypto`) that turns the
browser-only demo into a shared, multi-user WorkDrive for a pilot.

## Running it

```bash
npm install
npm run build                      # builds the app into dist/
npm run server:create-admin -- --email you@company.com --name "Your Name"   # first admin (asks for a password)
npm run server                     # http://localhost:8787 (app + API on one port)
```

Instead of the command, you can open the app with no accounts yet: it shows a one-time **Set up WorkDrive**
screen that creates the first admin. Everyone else is added by an admin in **Admin Console → Users → Add user**
(name, email, role, temporary password). There is no email server: the admin passes the password on
(⋮ → *Copy sign-in details*), and resets forgotten passwords with ⋮ → *Reset password…*. People change their own
password in Settings → Security.

Development: `npm run dev:full` runs the server (restarting on changes) and Vite together; open
http://localhost:5173. Vite proxies `/api` to the server. Plain `npm run dev` without a server still gives the
browser-only demo (sample data, demo account) — the app checks `GET /api/health` at start-up
(`src/data/storage/mode.js`; force with `VITE_BACKEND=browser|server` at build time).

Settings (environment variables): `PORT` (8787), `HOST` (0.0.0.0), `DATA_DIR` (./data), `MAX_UPLOAD_MB`
(1024), `COOKIE_SECURE=1` when served over HTTPS (put a TLS reverse proxy in front for the pilot),
`TRUST_PROXY=1` to log client addresses from `X-Forwarded-For`.

## Data and backups

Everything lives in `DATA_DIR` (gitignored):

- `workdrive.db` (+ `-wal`, `-shm`) — SQLite: accounts, sessions, the workspace, settings.
- `files/` — uploaded bytes, one file per blob, named by a hash of its key.

Back up by copying the whole folder while the server is stopped (or use `sqlite3 workdrive.db ".backup x.db"`
for a live copy of the database, then copy `files/`). Restore = put the folder back and start the server.
All SQL is in `lib/db.js`, so moving to Postgres means re-implementing that one module.

## Shared state without lost updates

The app keeps its familiar state shape, but the server stores and syncs it as **entities**: each file/folder
(`items/<id>`), each entry of the lists (users, teams, notifications, audit, journal, tasks, approvals,
signature requests, file requests), the organization settings, and each user's private preferences.

1. The browser keeps `base` — the state the server last confirmed — and its own current state. A moment after
   any change it sends `diffState(base, current)` to `POST /api/ops`: one operation per changed entity, carrying
   **only the changed fields** and a hash of each field's previous value (`src/data/sync/core.js`, shared by the
   browser and the server).
2. The server applies each operation to its authoritative copy **only if** the user is allowed to (below) and
   the fields it touches still have the values the user saw. Otherwise that one operation is refused and the
   current value is sent back, so the browser shows what is really there. Two people editing different files —
   or different fields of the same file (one renames, the other edits the text) — both succeed; two people
   overwriting the same field from the same old value can't silently clobber each other: the second is refused.
3. Every accepted change is written to SQLite in one transaction, then pushed to every open browser over
   **server-sent events** (`GET /api/events`: a full snapshot first, then only what changed for that user).
   Incoming changes are merged field by field with any local changes still in flight.

This is never a whole-document save: nothing a user didn't change is sent, and nothing is overwritten from an
old copy.

## Permissions (checked on the server)

Each user gets a *view*: the items `accessOf()` grants them (the same function the app uses: owner, people
shared with — inherited from folders, with expiry — and team-folder roles), their own notifications, sessions
and preferences, and the audit/journal/task entries about items they can see (admins see all lists).
Operations are checked against that:

- viewers can only change their own favourite/recent marks; commenters add comments; editors edit, move and
  trash; owners/managers change sharing and links and delete permanently; legal holds block deletion; items
  checked out by someone else can't be edited;
- favourites and "last opened" are stored per user;
- only admins change users and organization settings (members can add labels/templates); nobody can demote
  or deactivate the last admin; who did something (owner, audit actor, notification recipient) is set by the
  server, not the browser.

File bytes (`/api/files/<key>`) follow the item's access: no access → 404, a user can't read, replace or delete
bytes of items they can't see/edit. Uploads stream to disk (limit `MAX_UPLOAD_MB`); bytes are served with
`nosniff`, a sandbox CSP, and as downloads for HTML/SVG/XML.

Share links use a random 24-character token (`/link/<token>`), never the item id. The server enforces
on/off, audience (anyone / signed-in members / restricted), expiry, the organization's public-link policy,
password (PBKDF2 digest checked on the server; it never reaches browsers; a correct password sets a cookie for
that link only, with retry limits) and the download limit. A visitor only gets the shared item (and, for a
folder, what's inside) without comments, sharing details or history.

When someone is shared with, mentioned, assigned a task or asked for an approval, the server adds an in-app
notification for them. Inviting an email address with no account says that an admin must create the account
first (no email is sent).

## Sign-in security

scrypt password hashes; a random session token in an `HttpOnly; SameSite=Lax` cookie (only its SHA-256 is
stored); 30-day sessions with "Keep me signed in", otherwise a browser session; sign-out, remote sign-out
(Settings / Admin → Sessions) and deactivation end sessions immediately (live connections are closed);
8 failed sign-ins per account and 50 per IP address per 15 minutes; authenticator-app 2FA when a user turned it
on. Every non-GET API call must carry an `x-workdrive: 1` header and a same-origin `Origin` (CSRF guard).

## Tests

`npm run test:server` (also part of `npm test`): sign-in, setup, rate limiting, CSRF, admin-only account
management, permissions (private items invisible, 403/404 on bytes, viewers can't edit, personal
notifications/favourites), concurrent edits, live updates over SSE, share links (token, anonymous access,
password, expiry, disable, download limit, org-only) and persistence across a restart.

## Known limits (pilot)

- One server process (state is held in memory and written through to SQLite); fine for hundreds of users.
- Files ≤ 25 MB are downloaded into the browser when shown (for previews and search); bigger ones stream from
  their URL. "View only" links still send the bytes to the browser to preview them; the download limit is
  enforced on the download action.
- Not yet on the server: public file-request uploads (`/request/…`), public signing pages (`/sign/…`) and embeds
  (`/embed/…`) — they work only in the browser-only demo; restoring a backup zip into the server (back up the
  data folder instead); server-side DLP checks for public links (the browser check still runs); offboarding
  only transfers items the admin can see.
- No email: notifications are in-app only.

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
screen that creates the first admin and names the organization. It asks for the **setup token** the server
prints in its log at start-up (`First-run setup token: …`; set your own with `SETUP_TOKEN`), so whoever happens to
open a new installation first can't make themselves its admin. Everyone else is added by an admin in
**Admin Console → Users → Add user** (name, email, role, temporary password). With email set up (SMTP_*) the
person also gets a link to choose a password, and "Forgot password?" on the sign-in page emails a one-hour reset
link (lib/opsRoutes.js). Without email the admin passes the password on (⋮ → *Copy sign-in details*), and resets
forgotten passwords with ⋮ → *Reset password…*.
A password set by an admin is temporary: at the next sign-in the person must choose their own before they can do
anything else. People change their own password in Settings → Security.

`create-admin` against a running server: the account is picked up at the next request (no restart). Resetting an
existing account ends its sessions.

Development: `npm run dev:full` runs the server (restarting on changes) and Vite together; open
http://localhost:5173. Vite proxies `/api` to the server. Plain `npm run dev` without a server still gives the
browser-only demo (sample data, demo account) — the app checks `GET /api/health` at start-up
(`src/data/storage/mode.js`; force with `VITE_BACKEND=browser|server` at build time).

Settings (environment variables): `PORT` (8787), `HOST` (0.0.0.0), `DATA_DIR` (./data), `MAX_UPLOAD_MB`
(1024), `PUBLIC_URL` (the address people open; used for links in emails), `COOKIE_SECURE=1|0` to force Secure
cookies and HSTS on or off (default: on whenever the request came over HTTPS, directly or via a trusted proxy's
`X-Forwarded-Proto`), `TRUST_PROXY=1` to take client addresses and the protocol from `X-Forwarded-For` /
`X-Forwarded-Proto` — believed only on requests that come from a
proxy: `TRUSTED_PROXIES` (comma-separated addresses / CIDR ranges; listed proxies at the end of the header are
skipped) or, when unset, any loopback or private-network address (then only the last entry is used). Use
`TRUST_PROXY=0` whenever the port is reachable without the proxy. `SETUP_TOKEN` (first-run setup token, default: a
random one in the log), `USER_QUOTA_MB` (bytes each person may upload in total, default 0 = no limit).
Email: `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `SMTP_SECURE` (tls | starttls | none),
`SMTP_TLS_VERIFY=0` (lib/smtp.js, lib/mail.js; overridable in Admin Console → Email). Monitoring: `METRICS_TOKEN`
(enables `/metrics`), `ALERT_DISK_FREE_MB` (2048), `APP_VERSION`. All of them are listed in `.env.example`.
The server prints warnings at start for risky combinations (https `PUBLIC_URL` without `TRUST_PROXY`, backups on
the data disk, email without `PUBLIC_URL`).

## Data and backups

Everything lives in `DATA_DIR` (gitignored):

- `workdrive.db` (+ `-wal`, `-shm`) — SQLite: accounts, sessions, the workspace, settings.
- `files/` — uploaded bytes, one file per blob, named by a hash of its key.

The server backs itself up every night (lib/backup.js: `BACKUP_DIR`, `BACKUP_HOUR`, `BACKUP_KEEP`,
`BACKUP_COPY_DIR`; Admin Console → Backups). The copying runs in a worker thread (lib/backupWorker.js): `VACUUM
INTO` a snapshot, then copy exactly the blobs that snapshot lists, verified against their etags. While a run is
going, lib/files.js hard-links any blob it is about to replace or delete into `DATA_DIR/backup-hold`, so the file
set always matches the database copy. List, check and restore backups with `npm run server:backups` (see
restore-backup.js).

Monitoring: `GET /healthz` (200 / 503), `GET /api/health` (details for admins: disk, backups, email queue,
warnings), optional `GET /metrics` with `Authorization: Bearer $METRICS_TOKEN`, and throttled alert emails to
admins (lib/opsRoutes.js).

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
  trash; owners/managers change sharing and links and delete permanently; items checked out by someone else
  can't be edited;
- moving: editors move things within the same place (the same team folder, or the same person's My Folders);
  moving something to another team folder or into someone else's My Folders hands it to new owners, so it needs
  owner/manager rights. Nothing can be moved out from under a legal hold that covers it;
- legal holds: held items can't be deleted for good, moved out of the hold, or have their contents (text,
  workbook, deck, version history, stored bytes) rewritten or removed — in a change, a live editing room or a
  byte upload;
- comments and markup: a new comment is always the sender's (the server sets its author); people edit and delete
  only their own; the item's owner and managers may delete anyone's; anyone who may comment can resolve/reopen;
- tasks, approvals, signature and file requests: who created them is the sender; approvers record only their
  own decision (the server works out the request's status; nobody approves their own request); signers fill in
  only their own fields; assignees only complete or reopen a task;
- the share-link visit log is written by the server only (the owner may clear it); the activity log is
  append-only for everyone — deleting an entry changes nothing (the entry comes back in the answer), and the
  server records the address itself;
- favourites and "last opened" are stored per user;
- only admins change users and organization settings; members may add labels and data templates and change or
  remove only the ones they added; nobody can demote or deactivate the last admin; who did something (owner,
  audit actor, notification recipient) is set by the server, not the browser.

`POST /api/ops` answers `{ changes, rejected }`: each refused operation is listed in `rejected` with its reason and
`changes` carries the server's current value, so the browser puts its copy back; the rest of the batch is applied.
A batch may hold up to 20,000 operations (32 MB). A malformed operation is refused on its own; it never restarts the
workspace. A browser may add up to 1,000 activity entries per request and 5,000 per hour.

File bytes (`/api/files/<key>`) follow the item's access: no access → 404, a user can't read or replace bytes of
items they can't see/edit, and deleting stored bytes takes the right to delete the file for good (owner or
manager; never under a hold). Copying bytes counts as downloading them. When an accepted change makes a new
version of a file, its current bytes are kept under the old version's key and the file's own copy goes (unless
newer bytes were uploaded first); versions taken off the history take their bytes along; editors can't remove
versions (except the oldest ones past the organization's version limit). Uploads stream to disk (limit
`MAX_UPLOAD_MB`; resumable pieces too), bytes for items that don't exist yet are limited per person (5,000 files,
4 GB or twice `MAX_UPLOAD_MB`) and removed after a day, and `USER_QUOTA_MB` caps what one person may store. Bytes
are served with `nosniff`, a sandbox CSP, and as downloads for HTML/SVG/XML.

Presentation media (`/api/media/<id>`): the id is the content's hash (as the browser computes it); bytes that don't
match their id are refused, and media no deck refers to is removed a day after upload.

Trash older than the organization's retention period (`trashRetentionDays`) is emptied by the server every few
hours (never what a legal hold covers).

Share links use a random 24-character token (`/link/<token>`), never the item id. The server enforces
on/off, audience (anyone / signed-in members / restricted), expiry, the organization's public-link policy,
password (PBKDF2 digest checked on the server; it never reaches browsers; a correct password sets a cookie for
that link only, with retry limits that also hold for guesses sent all at once) and downloads: asking for the
bytes as a download (`/api/links/<token>/files/<key>?download=1`) is refused with 403
`{ code: 'link_download_off' | 'link_download_limit' }` when the link doesn't allow it, and counted on the server
(a download already counted through `/log` isn't counted twice). A visitor only gets the shared item (and, for a
folder, what's inside) without comments, sharing details or history, and only the organization policies the link
page needs. A link that is off or expired answers 404 with nothing about the file; before a visitor may open a
link (password, sign-in), not even the file's name or owner is sent. Visits are written to the item at most every
few seconds (anonymous visitors can't make the server rewrite big items over and over).

**Honest limit:** viewing needs the bytes, so a "view only" link (or a viewer under the organization's
"restrict downloads" policy) still sends the file to the browser to preview it, and a determined visitor can
save what they are shown. The download setting and limit stop the download button and counted downloads, not
copying what is displayed.

When someone is shared with, mentioned, assigned a task, asked for an approval or added to a team folder, the
server adds an in-app notification for them, and (with email set up and the person's email notifications on)
an email for shares, mentions and approvals. Inviting an email address with no account says that an admin must create the account
first.

## Sign-in security

scrypt password hashes; a random session token in an `HttpOnly; SameSite=Lax` cookie (only its SHA-256 is
stored); 30-day sessions with "Keep me signed in", otherwise a browser session; sign-out, remote sign-out
(Settings / Admin → Sessions) and deactivation end sessions immediately (live connections are closed);
8 failed sign-ins per account and 50 per IP address per 15 minutes, counted before the password is checked (so
attempts sent all at once are limited too); at most two password checks run at once and 100 wait, beyond that
the server answers 503 (a flood can't starve uploads and downloads); authenticator-app 2FA when a user turned it
on — each code is good once, turning it on needs the account password and replacing it a code from the current
app. When the organization requires 2FA, someone who hasn't set it up gets only their own account and settings
(`needs2fa: true`) until they do. A password set by an admin must be changed first: until then every call except
`/api/me`, `/api/auth/password`, `/api/auth/logout` and `/api/health` answers 403
`{ code: 'password_change_required' }`. Open live streams are re-checked every 20 seconds: an ended, expired or
idle session (the organization's timeout), or a deactivated account, closes them. At most 10 live streams per
person and 30 per address. JSON bodies are limited (1 MB for most calls) and all requests together may hold at
most 256 MB of JSON in memory. Every non-GET API call must carry an `x-workdrive: 1` header and a same-origin `Origin` (CSRF guard).

## Tests

`npm run test:server` (also part of `npm test`): sign-in, setup, rate limiting, CSRF, admin-only account
management, permissions (private items invisible, 403/404 on bytes, viewers can't edit, personal
notifications/favourites), concurrent edits, live updates over SSE, share links (token, anonymous access,
password, expiry, disable, download limit, org-only) and persistence across a restart. `security.test.js` covers
the pre-launch fixes: moves and ownership, legal holds on moves/contents/bytes/rooms, comment and markup
authorship, approvals/tasks, labels, link downloads and limits, temporary passwords, setup token, parallel
rate limits, 2FA replay and setup-only state, stream limits and re-checks, version bytes, trash retention and the
proxy address rules.

## Live updates and load

Every accepted change is noted in a journal; `drain()` (server/lib/workspace.js) turns it into exactly the changes
each connected person must get — the new value for everyone who can see the entity, a removal for anyone who just
lost access — using indexes of items by parent, space, owner and share. Sign-ins build the workspace text from
per-item JSON cached until the item changes, and big answers and the live stream are gzip-compressed.
`server/test/live.test.js` checks, over thousands of random changes, that every person's live copy equals a fresh
snapshot.

`npm run test:load` seeds 500 people and 100,000 files, connects everyone and measures changes. On a laptop:

| Change (500 people connected) | Reached everyone (typical / slow) |
|---|---|
| Rename a file | 11 ms / 36 ms |
| Edit a file in a team folder | 12 ms / 21 ms |
| Share a folder with its contents | 32 ms / 757 ms |
| 100 people changing something at once | ~400 ms for all 100 |

Server memory stays around 250 MB. A typical sign-in downloads about 0.1 MB (compressed). Uploads are resumable
(`/api/uploads`, 8 MB pieces from the browser): a dropped connection resumes where it stopped.

## Known limits (pilot)

- One server process (state is held in memory and written through to SQLite); measured comfortable at 500 people
  and 100,000 files (see above). Running several servers side by side would need shared storage (Postgres + Redis).
- Files ≤ 25 MB are downloaded into the browser when shown (for previews and search); bigger ones stream from
  their URL. "View only" links still send the bytes to the browser to preview them (see share links above).
- The activity log keeps its newest 20,000 entries; a member adding entries as fast as allowed (5,000 an hour)
  could push older ones out in a few hours. Export it regularly if you need a longer history.
- An installation set up before this version keeps the sample organization's name, domain and branding until an
  admin changes them in Admin Console.
- Not yet on the server: public file-request uploads (`/request/…`), public signing pages (`/sign/…`) and embeds
  (`/embed/…`) — they work only in the browser-only demo; restoring a backup zip into the server (back up the
  data folder instead); server-side DLP checks for public links (the browser check still runs); offboarding
  only transfers items the admin can see.
- Email is optional (SMTP_*); without it, notifications are in-app only. Signature requests show "E-signatures
  aren't set up on this server".

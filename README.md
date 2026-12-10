# WorkDrive

A self-hosted file workspace for a company: folders and team folders, sharing inside the organization and by link,
built-in editors for documents, spreadsheets and presentations, previews, comments and version history, search
inside files, and an Admin Console. One Node.js server (SQLite + files on disk) serves the app and its API.

Status: **pilot**. It is used by one organization on one server; see [Current limits](#current-limits) before
relying on it.

## Run it

**On a server (production):** one Docker container, data in one folder (`/app/data`).
- Own hardware: [SELF-HOSTING.md](SELF-HOSTING.md) (hardware, install, remote access, nightly backups, updates).
- Coolify: [DEPLOY.md](DEPLOY.md).

**Locally, without Docker** (Node 24):

```bash
npm install
npm run build        # builds the app into dist/
npm run server       # http://localhost:8787 — app + API on one port, data in ./data
```

The first visit shows **Set up WorkDrive**: organization name, the first administrator's account, and the one-time
setup code the server prints in its log. Everyone else is added by an admin in **Admin Console → Users**
(with a temporary password they must change at first sign-in). Server settings, data layout and the security model
are described in [server/README.md](server/README.md).

**Development:** `npm run dev:full` runs the server and Vite together (open http://localhost:5173; Vite proxies
`/api`). Plain `npm run dev` with no server running opens the **browser-only demo**: sample people and files,
a demo account, everything stored in that browser. It is for trying the interface, not for real data. A browser
that has already used a WorkDrive server shows "Can't reach the WorkDrive server" instead; in development builds
that screen has a link to forget the server and open the demo.

## What it does

- **Files:** My Folders, Team Folders (Admin / Organizer / Editor / Viewer per team), My Files, Shared
  with/by Me, Recent, Favorites, Trash; upload files and folders (resumable), move/copy, bulk rename, shortcuts,
  labels, folder colours, custom fields, ZIP extract and download.
- **Sharing:** with people in the organization or guests (time-limited access), and by link (organization-only or
  public, with password, expiry, download limit, view-only and watermark options). Org policies (external sharing,
  public links, passwords, allowed domains) are enforced by the server.
- **Editing and viewing:** Word-, Excel- and PowerPoint-style editors that open and save .docx, .xlsx and .pptx;
  previews for PDFs, images, video, audio, text, Markdown and code; comments with @mentions, check-out locks,
  version history with compare and restore, PDF/image markup.
- **Search:** names, contents of documents and PDFs, OCR for images and scans, filters by type, owner, date, label
  and field.
- **Work:** tasks, approvals and an activity feed; in-app notifications (bell and optional desktop notifications).
- **Admin Console:** users and roles (Admin, Member, Guest), team folders, storage and quotas, sharing and security
  policies (two-factor sign-in, session timeout), data retention and legal holds, restore a folder to a date,
  data protection (sensitive-content checks before sharing), external collaborators, public page branding, audit log.
- **Languages:** English, Filipino and Spanish.

## Current limits

- **One server process** with SQLite. The load test (server/README.md) measured 500 people and 100,000 files, but
  with empty files: documents, sheets and decks edited in the app keep their contents and versions in the database
  and in memory, so real capacity is lower. Watch the server's memory as use grows.
- **Email is optional.** With an SMTP server set (SELF-HOSTING.md → Email) WorkDrive sends forgot-password and
  welcome links, share / mention / approval emails and admin alerts. Without it, notifications are in the app only
  and admins reset forgotten passwords (Admin Console → Users → ⋮ → Reset password).
- **Not available on a server yet** (hidden there; they work only in the browser-only demo): file requests (upload
  links for outsiders), signature requests (a server shows "E-signatures aren't set up on this server"), embed
  codes for websites, the recovery drill, and restoring a backup
  .zip into the workspace. The server makes its own nightly backups instead (Admin Console → Backups;
  DEPLOY.md → Backups).
- Data protection with "block" is enforced by the server for content made or edited in the app (documents,
  sheets, decks, text files). Text inside uploaded PDFs and pictures is read by the browser only, so for those the
  check happens in the browser.
- Storage quotas (per person and per team folder, Admin Console → Storage) are enforced by the server.

## Develop and test

```bash
npm run lint         # ESLint
npm test             # unit tests (Vitest) + server tests (node --test)
npm run test:e2e     # browser tests + accessibility scan against a running app (see tests/e2e/run.mjs)
npm run check        # lint + tests + build
```

Code layout: `server/` (HTTP API, auth, workspace and permissions, SQLite), `src/data/storage/` (talks to the server,
or to browser storage in the demo), `src/store/` (app state and actions), `src/views/` and `src/components/`
(screens), `src/editor`, `src/sheet`, `src/slides` (the three editors), `src/i18n/` (translations).

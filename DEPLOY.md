# Deploying WorkDrive with Coolify

WorkDrive ships as one Docker image that runs the **WorkDrive server** (Node 24). The server serves the app and its
API on port **8080** and keeps all company data (accounts, the workspace, uploaded files) in **`/app/data`**.
Coolify's proxy (Traefik or Caddy) sits in front and handles the domain and HTTPS.

> Hosting on your own hardware instead of Coolify? See [SELF-HOSTING.md](SELF-HOSTING.md).

> **The one setting you must not skip: a persistent volume on `/app/data`.** Without it, every redeploy or restart
> of the container starts with an empty WorkDrive, and every uploaded file is gone.

## Files

| File | What it does |
|---|---|
| `Dockerfile` | Two stages: `node:24-alpine` runs `npm ci` and builds the app for server mode, then a clean `node:24-alpine` runs `node server/index.js` as a non-root user |
| `.dockerignore` | Keeps `data/` (your local workspace), `node_modules`, `.git`, `.env*` and other local files out of the image |
| `server/lib/securityHeaders.js` | Content-Security-Policy and the other security headers for every app page |
| `server/README.md` | How the server works: data, permissions, sign-in security, limits |

## Before you start

- **A validated server in Coolify.** If *New resource* says "No available servers", open **Servers**, select the server
  (or add one), and click **Validate**. Only team owners and admins can see servers.
- **A domain** for WorkDrive, with its DNS **A record** pointing at that server's IP address.

## Set up in Coolify

1. **Projects → Workdrive → production → + New → Public Git Repository.** Repository
   `https://github.com/linus2002/workdrive`, branch `main`.
2. **Build Pack:** `Dockerfile`. Base directory `/`, Dockerfile location `/Dockerfile`.
3. **Network → Ports Exposes:** `8080`. Leave "Ports Mappings" empty; the proxy routes to the container.
4. **Domains:** your domain with `https://`, e.g. `https://drive.example.com`. Coolify gets the Let's Encrypt
   certificate.
5. **Persistent Storage → + Add → Volume Mount.** Name `workdrive-data`, destination path **`/app/data`**.
   Save it **before the first deploy**.
6. **Health check:** enable it, path `/healthz`, port `8080`. The image also has its own Docker `HEALTHCHECK`.
7. **Environment variables:** none are required. The image's defaults are set for Coolify:

   | Variable | Default | Meaning |
   |---|---|---|
   | `COOKIE_SECURE` | `1` | Sign-in cookies only travel over HTTPS. Keep it at `1` behind Coolify. |
   | `TRUST_PROXY` | `1` | Take the visitor's address from the proxy (for sign-in limits and the activity log). Only believed on requests from a proxy address (`TRUSTED_PROXIES`, default: loopback and private networks such as Coolify's Docker network). Set `0` if the container's port is reachable without the proxy. |
   | `TRUSTED_PROXIES` | *(unset)* | Optional: the proxy addresses / CIDR ranges, comma-separated, if you want to name them. |
   | `SETUP_TOKEN` | *(random)* | Optional: the token the first-run setup screen asks for. Without it, one is printed in the log. |
   | `USER_QUOTA_MB` | `0` | Optional: most each person may upload in total (0 = no limit). |
   | `MAX_UPLOAD_MB` | `1024` | Largest single upload. |
   | `PORT`, `DATA_DIR` | `8080`, `/app/data` | Don't change these unless you change the port and volume too. |

8. *(Optional)* **Build Variable** `RUN_CHECKS=true` stops a deploy when lint or the tests fail. It adds a few
   minutes to each build.
9. **Deploy.** For automatic deploys on every push, turn on the webhook / auto-deploy for the branch.

## First sign-in

Open your domain. With no accounts yet, WorkDrive shows a one-time **Set up WorkDrive** screen that creates the first
admin and names your organization. It asks for the **setup token** from the container's log (Coolify → your app →
**Logs**, the line `First-run setup token: …`; a new one is printed at each start until setup is done), or the value
you put in `SETUP_TOKEN`. Without the token nobody can take over a fresh installation, but still do the setup straight
after the first deploy. Everyone else is added by the admin in **Admin Console → Users → Add user**. There is no email:
the admin passes the temporary password on, and the person must choose their own at their first sign-in.

Alternatively, create the admin from Coolify's **Terminal** for the container before opening the site:

```bash
node server/create-admin.js --email you@company.com --name "Your Name"
```

Running it while the server is up is fine: the server picks the account up at the next request. For an existing
email it resets the password, makes the account an active admin and signs it out everywhere.

## Backups

Everything is in the `/app/data` volume: `workdrive.db` (plus `-wal` and `-shm`) and the `files/` folder.

**The server backs itself up every night** at 2:00 (server time), while it keeps running. Each backup is a complete,
dated folder: a consistent copy of the database plus every stored file. Files that didn't change since the night
before are hard-linked, so they take no extra space. The last 14 are kept. Admins see the status, and can run one
straight away, in **Admin Console → Backups**.

| Variable | Default | |
|---|---|---|
| `BACKUP_DIR` | `/app/data/backups` | Where backups go. **Mount a second Coolify volume (ideally another disk) at `/app/backups` and set `BACKUP_DIR=/app/backups`.** The default is inside the data volume: it protects against mistakes and bad updates, not against losing the disk. |
| `BACKUP_HOUR` | `2` | Hour of the nightly run (0-23), or `off`. |
| `BACKUP_KEEP` | `14` | How many backups to keep. |

Also copy the backup folder **off the server** regularly (for example `rclone sync` to a cloud bucket, see
SELF-HOSTING.md → Off-site copy). Take a backup with **Back up now** before each deploy.

**Restore** (Coolify → your app → Terminal, with the server stopped, or from a one-off container on the same volumes):

```bash
node server/restore-backup.js                      # list backups
node server/restore-backup.js --verify latest      # check one: database integrity + every file present
node server/restore-backup.js --restore latest     # put it back (the current data is moved aside, not deleted)
```

Practise a restore once before go-live, on a copy, so you know it works and how long it takes.

## Test the image before deploying

```bash
docker build -t workdrive .
docker run --rm -p 8080:8080 -v workdrive-data:/app/data -e COOKIE_SECURE=0 -e TRUST_PROXY=0 workdrive
# copy the setup token from the output, open http://localhost:8080 (set up the first admin),
# and check http://localhost:8080/healthz returns "ok"
```

`COOKIE_SECURE=0` is only for this plain-HTTP local test. `TRUST_PROXY=0` because nothing sits in front of the
port here: with `1`, anyone reaching the port directly could claim any address in `X-Forwarded-For`. Without Docker, `npm run build && npm run server` runs the
same server at http://localhost:8787.

## What the server does for the app's pages

- **Routing:** every app path (`/folders/123`, `/link/abc`) returns `index.html`, so links work when opened
  directly or reloaded. Missing files under `/assets/` return a real 404, never the app page. Hidden files (`.env`,
  `.git`) are never served.
- **Caching:** `/assets/*` files have content hashes in their names and are cached for a year. `index.html`,
  `sw.js` and `manifest.webmanifest` are always re-checked, so a new deploy reaches people on their next visit.
- **Security headers:** Content-Security-Policy, X-Frame-Options, X-Content-Type-Options, Referrer-Policy,
  Permissions-Policy and Cross-Origin-Opener-Policy on every page; HSTS when `COOKIE_SECURE=1`. `/embed/…` may be
  framed by any site; other pages only by WorkDrive itself. Uploaded files get a stricter, sandboxed policy.
- **No silent fallback:** this build always uses its server. If the server can't be reached when someone opens the
  app, they see "Can't reach WorkDrive" with a retry button. The app never switches to the browser-only demo, where
  files would only be saved in that browser.

### Outside services the app uses

The security policy allows only these. Anything new that loads from another site has to be added in
`server/lib/securityHeaders.js`.

| Host | Used for |
|---|---|
| `fonts.googleapis.com`, `fonts.gstatic.com` | Poppins and the handwriting fonts for signatures |
| `cdn.jsdelivr.net` | The text-recognition (OCR) engine and its English language data, downloaded the first time an image or scanned PDF is indexed |

Files never go to these services. Only the fonts and the OCR engine are downloaded from them.

## Updating

Push to the deployed branch (or click **Redeploy**). Coolify builds the new image and swaps it in once the health
check passes. The data volume stays. People get the new version on their next visit; an open, installed app shows
"Update available — Reload".

## Verified so far

- The exact files the image contains (`package.json`, `dist/` built for server mode, `server/`, `src/`) were run
  with Node 24 from an empty folder. In a real browser:
  - first-run setup and sign-in worked;
  - an upload reached the data folder on disk;
  - there were no blocked requests or console errors under the security policy;
  - with the server stopped, the app showed "Can't reach WorkDrive".
- The Docker image itself was **not** built here, because Docker isn't installed on the machine this was prepared
  on. What was checked instead: exactly the files the image copies (no `node_modules`), run with the image's
  settings, went through first-run setup, an upload and download, a backup, and listing and verifying backups.
  Coolify's first build is still the first real `docker build`. Watch its build log, and if anything fails there,
  send the log.

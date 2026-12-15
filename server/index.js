/**
 * Start the WorkDrive server: `npm run server` (serves the built app from dist/ and the API on one port).
 * Settings (environment variables; .env.example lists them all with notes):
 *   PORT=8787            port to listen on            HOST=0.0.0.0   address to listen on
 *   DATA_DIR=./data      database + uploaded files    MAX_UPLOAD_MB=1024  largest single upload
 *   PUBLIC_URL=...       the address people open (https://drive.example.com); used for links in emails
 *   TRUST_PROXY=1        behind a reverse proxy: take the client address from X-Forwarded-For and HTTPS from
 *                        X-Forwarded-Proto (without it every visitor shares the proxy's address for rate limits)
 *   TRUSTED_PROXIES=...  the proxies' addresses / CIDR ranges (default: loopback and private networks)
 *   COOKIE_SECURE=1|0    force Secure cookies on or off (default: Secure whenever the request came over HTTPS)
 *   SETUP_TOKEN=...      the first-run setup token (default: a random one, printed below while there's no account)
 *   USER_QUOTA_MB=0      storage each person may fill with uploads (0 = no limit)
 *   REQUEST_TIMEOUT_S=…  longest time one request may take to arrive (default: the largest upload at 128 KB/s, at
 *                        least 3600; 0 = no limit)
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_SECURE   email (or set it in Admin Console → Email)
 *   BACKUP_DIR, BACKUP_COPY_DIR, BACKUP_HOUR, BACKUP_KEEP                 backups (lib/backup.js)
 *   METRICS_TOKEN=...    turns on GET /metrics (Prometheus) for requests that send this token
 */
// The server needs Node 22.5 or later (node:sqlite): say so plainly rather than fail on a missing built-in module.
// (Checked before the app is loaded: a static import would load node:sqlite first.)
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 5)) {
  console.error(`WorkDrive needs Node.js 22.5 or later (24 recommended); this is Node.js ${process.versions.node}.`);
  process.exit(1);
}
const { createApp } = await import('./app.js');

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';
const app = createApp();

/** Settings that are probably a mistake, said once at start. */
function startupWarnings() {
  const out = [];
  const pub = String(process.env.PUBLIC_URL || '');
  if (/^https:/i.test(pub) && process.env.TRUST_PROXY !== '1') {
    out.push('PUBLIC_URL is https:// but TRUST_PROXY is not set. Behind a reverse proxy, set TRUST_PROXY=1: otherwise every visitor shares the proxy\'s address for sign-in limits, and cookies may not be marked Secure.');
  }
  if (process.env.COOKIE_SECURE === '0' && /^https:/i.test(pub)) out.push('COOKIE_SECURE=0 turns off Secure cookies although PUBLIC_URL is https://.');
  const b = app.backups.status();
  if (b.sameDisk) out.push(`Backups go to ${b.dir}, on the same disk as the data. Set BACKUP_DIR to another disk (a disk failure would lose both).`);
  if (!app.mail.enabled()) out.push('Email is off (no SMTP_HOST / SMTP_FROM, and none set in Admin Console → Email): "Forgot password" and email notifications are unavailable.');
  else if (!app.mail.linkBase()) out.push('Email is on but PUBLIC_URL is not set: emails can\'t include links, so "Forgot password" is unavailable. Set PUBLIC_URL (or the WorkDrive address in Admin Console → Email).');
  return out;
}

app.server.listen(port, host, () => {
  const users = app.db.userCount();
  console.log(`WorkDrive server listening on http://localhost:${port} (data: ${process.env.DATA_DIR || './data'})`);
  for (const w of startupWarnings()) console.warn(`Warning: ${w}`);
  if (!users) {
    console.log('No accounts yet: open the app to create the first admin, or run `npm run server:create-admin -- --email you@company.com --name "Your Name"`.');
    if (process.env.SETUP_TOKEN) console.log('First-run setup asks for the token you set in SETUP_TOKEN.');
    else if (app.setupToken) console.log(`First-run setup token (the setup page asks for it; a new one is made at each start until setup is done): ${app.setupToken}`);
  }
});
// Last line of defence. A failed promise is logged and the server carries on. Any other unexpected error leaves the
// server in an unknown state: write what live editing still holds, then exit, so Docker / Coolify (restart:
// unless-stopped) starts a clean one.
process.on('unhandledRejection', (e) => { console.error('Unhandled error (the server carries on):', e); });
process.on('uncaughtException', (e) => {
  console.error('Unexpected error, restarting:', e);
  try { app.rooms.flushAll(); } catch (e2) { console.error("Couldn't save live edits before restarting:", e2); }
  process.exit(1);
});
const stop = () => { console.log('Stopping…'); app.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

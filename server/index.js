/**
 * Start the WorkDrive server: `npm run server` (serves the built app from dist/ and the API on one port).
 * Settings (environment variables):
 *   PORT=8787            port to listen on            HOST=0.0.0.0   address to listen on
 *   DATA_DIR=./data      database + uploaded files    MAX_UPLOAD_MB=1024  largest single upload
 *   COOKIE_SECURE=1      mark cookies Secure (set this when serving over HTTPS)
 *   TRUST_PROXY=1        take the client address from X-Forwarded-For (behind a reverse proxy)
 *   TRUSTED_PROXIES=...  the proxies' addresses / CIDR ranges (default: loopback and private networks)
 *   SETUP_TOKEN=...      the first-run setup token (default: a random one, printed below while there's no account)
 *   USER_QUOTA_MB=0      storage each person may fill with uploads (0 = no limit)
 */
import { createApp } from './app.js';

const port = Number(process.env.PORT || 8787);
const host = process.env.HOST || '0.0.0.0';
const app = createApp();
app.server.listen(port, host, () => {
  const users = app.db.userCount();
  console.log(`WorkDrive server listening on http://localhost:${port} (data: ${process.env.DATA_DIR || './data'})`);
  if (!users) {
    console.log('No accounts yet: open the app to create the first admin, or run `npm run server:create-admin -- --email you@company.com --name "Your Name"`.');
    if (process.env.SETUP_TOKEN) console.log('First-run setup asks for the token you set in SETUP_TOKEN.');
    else if (app.setupToken) console.log(`First-run setup token (the setup page asks for it; a new one is made at each start until setup is done): ${app.setupToken}`);
  }
});
const stop = () => { console.log('Stopping…'); app.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

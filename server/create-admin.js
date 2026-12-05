/**
 * Create an admin account from the command line (first run, or when every admin is locked out):
 *   npm run server:create-admin -- --email you@company.com --name "Your Name" [--password "…"]
 * Without --password you are asked for one (input hidden is not supported by every terminal; it is not echoed back).
 * If the email already belongs to someone, their password is reset and they are made an active admin, and every
 * session they had is ended (a running server sees the change at their next request: they sign in again with the
 * new password, and the server picks up the new role then).
 */
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import { openDb } from './lib/db.js';
import { createUser } from './lib/users.js';
import { hashPassword, passwordProblem } from './lib/auth.js';

const { values } = parseArgs({ options: { email: { type: 'string' }, name: { type: 'string' }, password: { type: 'string' }, 'data-dir': { type: 'string' } } });
if (!values.email) { console.error('Usage: npm run server:create-admin -- --email you@company.com --name "Your Name" [--password "..."]'); process.exit(1); }
let password = values.password;
if (!password) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question('Password for the new admin (at least 8 characters): ');
  rl.close();
}
const problem = passwordProblem(password);
if (problem) { console.error(problem); process.exit(1); }
const dataDir = path.resolve(values['data-dir'] || process.env.DATA_DIR || 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = openDb(path.join(dataDir, 'workdrive.db'));
try {
  const existing = db.userByEmail(values.email);
  if (existing) {
    db.setPassword(existing.id, await hashPassword(password));
    db.updateUser({ ...existing, role: 'Admin', status: 'active', name: values.name || existing.name });
    const ended = db.endUserSessions(existing.id, null);
    console.log(`${existing.email} is now an active admin with the new password.${ended ? ` Signed out of ${ended} session(s): sign in again.` : ''}`);
  } else {
    await createUser(db, { email: values.email, name: values.name || values.email.split('@')[0], password, role: 'Admin' });
    console.log(`Admin ${values.email} created. Sign in at the app's address (a running server picks up the account; no restart needed).`);
  }
} catch (e) {
  console.error(e.message); process.exitCode = 1;
} finally { db.close(); }

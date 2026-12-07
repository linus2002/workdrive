/**
 * List, check and restore the server's automatic backups (made by lib/backup.js).
 *
 *   npm run server:backups                         list the snapshots, newest first
 *   npm run server:backups -- --verify latest      check one can be restored (database integrity + every file there)
 *   npm run server:backups -- --restore latest     put a snapshot back (STOP THE SERVER FIRST)
 *   npm run server:backups -- --restore 2026-12-07_020000 --yes   …without the confirmation question
 *
 * Options: --data-dir (default DATA_DIR or ./data), --backup-dir (default BACKUP_DIR or <data-dir>/backups).
 * A snapshot can also be given as a folder path (for example one copied back from an off-site drive).
 *
 * Restoring never deletes anything: the current database and files are first moved to
 * <data-dir>/before-restore-<time>/, so a restore can itself be undone by moving them back.
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { listSnapshots, verifySnapshot } from './lib/backup.js';

const { values } = parseArgs({
  options: {
    'data-dir': { type: 'string' }, 'backup-dir': { type: 'string' },
    verify: { type: 'string' }, restore: { type: 'string' }, yes: { type: 'boolean' },
  },
});
const dataDir = path.resolve(values['data-dir'] || process.env.DATA_DIR || 'data');
const backupDir = path.resolve(values['backup-dir'] || process.env.BACKUP_DIR || path.join(dataDir, 'backups'));
const mb = (n) => `${(n / 1048576).toFixed(1)} MB`;

function find(which) {
  if (which === 'latest') {
    const s = listSnapshots(backupDir)[0];
    if (!s) { console.error(`No backups in ${backupDir}`); process.exit(1); }
    return s.dir;
  }
  const asPath = path.resolve(which);
  if (fs.existsSync(path.join(asPath, 'workdrive.db'))) return asPath;
  const inDir = path.join(backupDir, which);
  if (fs.existsSync(path.join(inDir, 'workdrive.db'))) return inDir;
  console.error(`No backup "${which}" (looked in ${backupDir}). Run without options to list them.`);
  process.exit(1);
}

function report(dir) {
  const v = verifySnapshot(dir);
  console.log(`${path.basename(dir)}: ${v.ok ? 'OK' : 'PROBLEMS'}`);
  if (v.users != null) console.log(`  ${v.users} accounts, ${v.items} items, ${v.files} stored files (${mb(v.bytes || 0)})`);
  for (const p of v.problems) console.log(`  - ${p}`);
  return v;
}

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, e.name); const d = path.join(dest, e.name);
    if (e.isDirectory()) copyTree(s, d);
    else if (e.isFile()) fs.copyFileSync(s, d);
  }
}

if (values.verify) {
  const v = report(find(values.verify));
  process.exit(v.ok ? 0 : 2);
} else if (values.restore) {
  const snap = find(values.restore);
  const v = report(snap);
  if (!v.dbOk) { console.error('This backup\'s database is damaged: not restoring it. Try an older one.'); process.exit(2); }
  if (!v.ok) console.log('Some stored files are missing from this backup (see above); everything else will be restored.');
  console.log(`\nThis replaces the data in ${dataDir} with the backup above.`);
  console.log('The WorkDrive server must be STOPPED first (docker compose stop / stop the container in Coolify).');
  if (!values.yes) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const a = await rl.question('Type RESTORE to continue: ');
    rl.close();
    if (a.trim() !== 'RESTORE') { console.log('Nothing changed.'); process.exit(1); }
  }
  // A running server keeps the database open; on most systems that shows as a recent -wal file being written.
  const wal = path.join(dataDir, 'workdrive.db-wal');
  if (fs.existsSync(wal) && Date.now() - fs.statSync(wal).mtimeMs < 15000 && !values.yes) {
    console.error('The database was written to in the last few seconds: is the server still running? Stop it and try again.');
    process.exit(1);
  }
  const aside = path.join(dataDir, `before-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  fs.mkdirSync(aside, { recursive: true });
  for (const n of ['workdrive.db', 'workdrive.db-wal', 'workdrive.db-shm', 'files']) {
    const p = path.join(dataDir, n);
    if (fs.existsSync(p)) fs.renameSync(p, path.join(aside, n));
  }
  fs.copyFileSync(path.join(snap, 'workdrive.db'), path.join(dataDir, 'workdrive.db'));
  if (fs.existsSync(path.join(snap, 'files'))) copyTree(path.join(snap, 'files'), path.join(dataDir, 'files'));
  else fs.mkdirSync(path.join(dataDir, 'files'), { recursive: true });
  console.log(`\nRestored ${path.basename(snap)}. The data it replaced is in ${aside} (delete it once you are happy).`);
  console.log('Start the server again. Everyone has to sign in again only if their session is newer than the backup.');
} else {
  const list = listSnapshots(backupDir);
  if (!list.length) { console.log(`No backups yet in ${backupDir}.`); process.exit(0); }
  console.log(`Backups in ${backupDir} (newest first):`);
  for (const s of list) console.log(`  ${s.name}   ${String(s.info.items).padStart(7)} items  ${String(s.info.files).padStart(7)} files  ${mb(s.info.bytes).padStart(10)}${s.info.warnings?.length ? '   (warnings)' : ''}`);
}

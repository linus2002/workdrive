/**
 * Automatic backups, made by the server itself (no cron, no stopping the server).
 *
 * Each run makes one dated snapshot folder under BACKUP_DIR:
 *   <BACKUP_DIR>/<YYYY-MM-DD_HHMMSS>/workdrive.db   a consistent copy of the database (SQLite VACUUM INTO)
 *   <BACKUP_DIR>/<YYYY-MM-DD_HHMMSS>/files/...      every stored file, same layout as <DATA_DIR>/files
 *   <BACKUP_DIR>/<YYYY-MM-DD_HHMMSS>/backup.json    what was copied, written last (a snapshot without it is incomplete)
 * Stored files are never changed in place (lib/files.js only renames finished files into place), so a file with
 * the same path, size and modification time as in the previous snapshot is hard-linked to it: unchanged files take
 * no extra space, and every snapshot is still a full, browsable copy that can be restored on its own.
 *
 * Settings (environment variables):
 *   BACKUP_DIR=<DATA_DIR>/backups   where snapshots go. Put this on a different disk from DATA_DIR when you can.
 *   BACKUP_HOUR=2                   hour of the day (server local time, 0-23) for the nightly run; "off" turns it off
 *   BACKUP_KEEP=14                  how many snapshots to keep (oldest are deleted after a successful run)
 * Restore: see server/restore-backup.js.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const NAME_RE = /^\d{4}-\d{2}-\d{2}_\d{6}$/;
const pad = (n) => String(n).padStart(2, '0');
const stamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;

/** Completed snapshots in dir, newest first: [{ name, dir, info }] (info = its backup.json). */
export function listSnapshots(dir) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => NAME_RE.test(n)); } catch { return []; }
  return names.sort().reverse().map((name) => {
    let info = null;
    try { info = JSON.parse(fs.readFileSync(path.join(dir, name, 'backup.json'), 'utf8')); } catch { /* incomplete */ }
    return { name, dir: path.join(dir, name), info };
  }).filter((s) => s.info);
}

/** Every file under root, as relative paths. */
async function walk(root, rel = '') {
  const out = [];
  let ents = [];
  try { ents = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const r = rel ? path.join(rel, e.name) : e.name;
    if (e.isDirectory()) out.push(...await walk(root, r));
    else if (e.isFile()) out.push(r);
  }
  return out;
}

/**
 * Check a snapshot can be restored: the database opens and passes SQLite's integrity check, and every stored file
 * the database lists is there with the right size. Returns { ok, dbOk, missing, problems: [..], users, items, files, bytes }.
 */
export function verifySnapshot(snapDir) {
  const problems = [];
  const dbFile = path.join(snapDir, 'workdrive.db');
  if (!fs.existsSync(dbFile)) return { ok: false, dbOk: false, problems: ['workdrive.db is missing'] };
  let db;
  try { db = new DatabaseSync(dbFile, { readOnly: true }); } catch (e) { return { ok: false, dbOk: false, problems: [`the database can't be opened: ${e.message}`] }; }
  try {
    const check = db.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]);
    const dbOk = check.length === 1 && check[0] === 'ok';
    if (!dbOk) problems.push(`database integrity check: ${check.slice(0, 5).join('; ')}`);
    const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
    const items = db.prepare("SELECT COUNT(*) AS n FROM entities WHERE coll = 'items'").get().n;
    const blobs = db.prepare('SELECT key, size FROM blobs').all();
    let bytes = 0;
    let missing = 0;
    for (const b of blobs) {
      const f = path.join(snapDir, 'files', ...blobRel(b.key));
      let st = null;
      try { st = fs.statSync(f); } catch { /* missing */ }
      if (!st || st.size !== b.size) { missing++; if (missing <= 5) problems.push(`stored file for "${b.key}" is ${st ? `${st.size} bytes, expected ${b.size}` : 'missing'}`); }
      else bytes += st.size;
    }
    if (missing > 5) problems.push(`…and ${missing - 5} more stored files missing or the wrong size`);
    return { ok: problems.length === 0, dbOk, missing, problems, users, items, files: blobs.length, bytes };
  } finally { db.close(); }
}

// Same path rule as lib/files.js (pathOf): files/<2 hex>/<sha256 of the key>.
function blobRel(key) {
  const h = crypto.createHash('sha256').update(String(key)).digest('hex');
  return [h.slice(0, 2), h];
}

/**
 * createBackups({ db, dataDir, dir, keep, hour, beforeSnapshot, log }) -> { run(), status(), stop() }.
 * db is the open database module (lib/db.js; its .raw runs VACUUM INTO). beforeSnapshot() runs first, so edits
 * still waiting in memory (live co-editing) are written to the database before it is copied.
 */
export function createBackups({ db, dataDir, dir, keep = 14, hour = 2, beforeSnapshot = () => {}, log = console }) {
  const backupDir = path.resolve(dir || path.join(dataDir, 'backups'));
  const filesDir = path.join(dataDir, 'files');
  let running = null;
  let last = { at: null, ok: null, error: null, name: null, durationMs: null };
  // Results survive restarts: kept next to the snapshots.
  const statusFile = path.join(backupDir, 'status.json');
  try { last = { ...last, ...JSON.parse(fs.readFileSync(statusFile, 'utf8')) }; } catch { /* first run */ }

  async function runOnce() {
    const started = Date.now();
    await fsp.mkdir(backupDir, { recursive: true });
    const name = stamp(new Date(started));
    const target = path.join(backupDir, name);
    const work = `${target}.part`;
    await fsp.rm(work, { recursive: true, force: true });
    await fsp.mkdir(work, { recursive: true });
    try {
      beforeSnapshot();
      // 1. The database, consistent as of this moment, while the server keeps running.
      db.raw.exec(`VACUUM INTO '${path.join(work, 'workdrive.db').replace(/'/g, "''")}'`);
      // 2. Stored files: hard-link the ones the previous snapshot already has unchanged, copy the rest.
      const prev = listSnapshots(backupDir)[0];
      let copied = 0; let linked = 0; let bytes = 0;
      for (const rel of await walk(filesDir)) {
        const src = path.join(filesDir, rel);
        const dest = path.join(work, 'files', rel);
        let st;
        try { st = await fsp.stat(src); } catch { continue; } // deleted since the walk
        await fsp.mkdir(path.dirname(dest), { recursive: true });
        bytes += st.size;
        if (prev) {
          const old = path.join(prev.dir, 'files', rel);
          try {
            const ost = await fsp.stat(old);
            if (ost.size === st.size && Math.abs(ost.mtimeMs - st.mtimeMs) < 1) { await fsp.link(old, dest); linked++; continue; }
          } catch { /* not in the previous snapshot, or links not possible here: copy */ }
        }
        try { await fsp.copyFile(src, dest); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
        await fsp.utimes(dest, st.atime, st.mtime); // so tomorrow's run sees it as unchanged
        copied++;
      }
      // 3. Check it before calling it done.
      const v = verifySnapshot(work);
      // A damaged database copy is a failure. A file the server deleted between steps 1 and 2 (an emptied trash)
      // shows as missing: noted as a warning, the snapshot is still good for everything else.
      if (!v.dbOk) throw new Error(v.problems.join('; '));
      const info = { name, startedAt: started, finishedAt: Date.now(), users: v.users, items: v.items, files: v.files, bytes, copied, linked, warnings: v.ok ? [] : v.problems };
      await fsp.writeFile(path.join(work, 'backup.json'), JSON.stringify(info, null, 2));
      await fsp.rename(work, target);
      // 4. Keep the newest `keep` snapshots.
      for (const old of listSnapshots(backupDir).slice(Math.max(1, keep))) await fsp.rm(old.dir, { recursive: true, force: true });
      last = { at: Date.now(), ok: true, error: null, name, durationMs: Date.now() - started, info };
      log.log?.(`Backup ${name} done: ${v.items} items, ${v.files} files (${copied} copied, ${linked} unchanged) in ${Math.round((Date.now() - started) / 1000)} s`);
    } catch (e) {
      await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
      last = { at: Date.now(), ok: false, error: String(e?.message || e), name: null, durationMs: Date.now() - started };
      log.error?.(`Backup failed: ${last.error}`);
    }
    try { await fsp.writeFile(statusFile, JSON.stringify(last)); } catch { /* backup dir not writable: status stays in memory */ }
    return last;
  }

  /** Run a backup now (a second call while one runs waits for that one). */
  const run = () => (running ||= runOnce().finally(() => { running = null; }));

  // Nightly: check every 10 minutes whether today's run at `hour` is due (survives clock changes and sleeps).
  let timer = null;
  if (hour != null && hour !== 'off' && Number.isFinite(Number(hour))) {
    const h = Math.min(23, Math.max(0, Number(hour)));
    const tick = () => {
      const now = new Date();
      if (now.getHours() !== h) return;
      const today = stamp(now).slice(0, 10);
      if (last.at && stamp(new Date(last.at)).slice(0, 10) === today && last.ok) return;
      if (last.at && Date.now() - last.at < 30 * 60000) return; // a failed run: try again in half an hour
      run();
    };
    timer = setInterval(tick, 10 * 60000);
    timer.unref?.();
  }

  return {
    dir: backupDir,
    run,
    get running() { return !!running; },
    status: () => ({
      enabled: timer != null, dir: backupDir, hour: timer ? Number(hour) : null, keep, running: !!running, last,
      sameDisk: sameDevice(dataDir, backupDir),
      snapshots: listSnapshots(backupDir).map((s) => ({ name: s.name, finishedAt: s.info.finishedAt, items: s.info.items, files: s.info.files, bytes: s.info.bytes })),
    }),
    stop() { if (timer) clearInterval(timer); return running || Promise.resolve(); },
  };
}

/** True when both folders are on the same disk (then a disk failure loses the backups too). */
function sameDevice(a, b) {
  try { fs.mkdirSync(b, { recursive: true }); return fs.statSync(a).dev === fs.statSync(b).dev; } catch { return null; }
}

/**
 * Automatic backups, made by the server itself (no cron, no stopping the server).
 *
 * Each run makes one dated snapshot folder under BACKUP_DIR:
 *   <BACKUP_DIR>/<YYYY-MM-DD_HHMMSS>/workdrive.db   a consistent copy of the database (SQLite VACUUM INTO)
 *   <BACKUP_DIR>/<YYYY-MM-DD_HHMMSS>/files/...      every stored file, same layout as <DATA_DIR>/files
 *   <BACKUP_DIR>/<YYYY-MM-DD_HHMMSS>/backup.json    what was copied, written last (a snapshot without it is incomplete)
 * The work runs in a worker thread (lib/backupWorker.js), so the server keeps answering. The files copied are
 * exactly the ones the database copy lists, each checked against the checksum the database recorded; a file the
 * server replaces or deletes while the backup runs is kept aside (hard link) until the backup has its copy, so the
 * files always match the database. A file with the same checksum as in the previous snapshot is hard-linked to it:
 * unchanged files take no extra space, and every snapshot is still a full copy that can be restored on its own.
 *
 * Settings (environment variables):
 *   BACKUP_DIR=<DATA_DIR>/backups   where snapshots go. Put this on a different disk from DATA_DIR.
 *   BACKUP_COPY_DIR=                after each run, also copy the newest snapshot here (another disk, a network share)
 *   BACKUP_HOUR=2                   hour of the day (server local time, 0-23) for the nightly run; "off" turns it off
 *   BACKUP_KEEP=14                  how many snapshots to keep (oldest are deleted after a successful run)
 * Restore: see server/restore-backup.js.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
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
  } catch (e) {
    return { ok: false, dbOk: false, problems: [`the database can't be read: ${e.message}`] };
  } finally { db.close(); }
}

// Same path rule as lib/files.js (pathOf): files/<2 hex>/<sha256 of the key>.
export function blobRel(key) {
  const h = crypto.createHash('sha256').update(String(key)).digest('hex');
  return [h.slice(0, 2), h];
}

/**
 * createBackups({ dataDir, dir, copyDir, keep, hour, beforeSnapshot, onDone, log }) -> { run(), status(), stop(), guard }.
 * beforeSnapshot() runs first, so edits still waiting in memory (live co-editing) are written to the database
 * before it is copied. guard(path) must be called by the file store just before it replaces or deletes a stored
 * file (lib/files.js setGuard): while a backup runs, the old file is kept until the backup has its copy.
 * onDone(last) is called after each run (alerts).
 */
export function createBackups({ dataDir, dir, copyDir = null, keep = 14, hour = 2, beforeSnapshot = () => {}, onDone = () => {}, log = console }) {
  const backupDir = path.resolve(dir || path.join(dataDir, 'backups'));
  const secondDir = copyDir ? path.resolve(copyDir) : null;
  const filesDir = path.join(dataDir, 'files');
  // On the data disk (hard links need the same disk); emptied before and after each run.
  const holdDir = path.join(dataDir, 'backup-hold');
  try { fs.rmSync(holdDir, { recursive: true, force: true }); } catch { /* next run */ }
  let running = null;
  let holding = false;
  let holdSeq = 0;
  let progress = null;
  let last = { at: null, ok: null, error: null, name: null, durationMs: null };
  // Results survive restarts: kept next to the snapshots.
  const statusFile = path.join(backupDir, 'status.json');
  try { last = { ...last, ...JSON.parse(fs.readFileSync(statusFile, 'utf8')) }; } catch { /* first run */ }
  let lastSuccessAt = last.lastSuccessAt ?? (last.ok ? last.at : listSnapshots(backupDir)[0]?.info?.finishedAt ?? null);

  /** Keep the bytes at p (about to be replaced or deleted) for the running backup. Never throws. */
  function guard(p) {
    if (!holding) return;
    try {
      const to = path.join(holdDir, `${path.basename(p)}.${++holdSeq}`);
      try { fs.linkSync(p, to); } catch (e) { if (e.code === 'ENOENT') return; fs.copyFileSync(p, to); }
    } catch (e) { if (e.code !== 'ENOENT') log.error?.(`Backup: couldn't keep a file that is being replaced: ${e.message}`); }
  }

  async function runOnce() {
    const started = Date.now();
    progress = { phase: 'starting', done: 0, total: 0 };
    try {
      await fsp.mkdir(backupDir, { recursive: true });
      let name = stamp(new Date(started));
      // Snapshot names are per second: a second run in the same second waits for a new name.
      while (fs.existsSync(path.join(backupDir, name))) { await new Promise((r) => setTimeout(r, 250)); name = stamp(new Date()); } // eslint-disable-line no-await-in-loop
      await fsp.rm(holdDir, { recursive: true, force: true });
      await fsp.mkdir(holdDir, { recursive: true });
      holding = true; // from here on, no stored file the database copy may list can disappear
      beforeSnapshot();
      const r = await new Promise((resolve, reject) => {
        const w = new Worker(new URL('./backupWorker.js', import.meta.url), {
          workerData: { dbFile: path.join(dataDir, 'workdrive.db'), filesDir, holdDir, backupDir, name, keep, copyDir: secondDir },
        });
        let result = null;
        w.on('message', (m) => { if (m.type === 'progress') progress = m.progress; else result = m; });
        w.on('error', reject);
        w.on('exit', (code) => {
          if (result?.type === 'done') resolve(result);
          else reject(new Error(result?.error || `the backup stopped unexpectedly (code ${code})`));
        });
      });
      const { info } = r;
      lastSuccessAt = Date.now();
      last = { at: Date.now(), ok: true, error: null, name, durationMs: Date.now() - started, info, copy: r.copy || null, lastSuccessAt };
      log.log?.(`Backup ${name} done: ${info.items} items, ${info.files} files (${info.copied} copied, ${info.linked} unchanged) in ${Math.round((Date.now() - started) / 1000)} s`);
      if (info.warnings.length) log.warn?.(`Backup ${name}: ${info.warnings.join('; ')}`);
      if (r.copy && !r.copy.ok) log.error?.(`Backup ${name}: the second copy (BACKUP_COPY_DIR) failed: ${r.copy.error}`);
    } catch (e) {
      last = { at: Date.now(), ok: false, error: String(e?.message || e), name: null, durationMs: Date.now() - started, lastSuccessAt };
      log.error?.(`Backup failed: ${last.error}`);
    } finally {
      holding = false;
      progress = null;
      await fsp.rm(holdDir, { recursive: true, force: true }).catch(() => {});
    }
    try { await fsp.writeFile(statusFile, JSON.stringify(last)); } catch { /* backup dir not writable: status stays in memory */ }
    try { onDone(last); } catch (e) { log.error?.(`After the backup: ${e.message}`); }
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
    guard,
    get running() { return !!running; },
    status: () => ({
      enabled: timer != null, dir: backupDir, copyDir: secondDir, hour: timer ? Number(hour) : null, keep, running: !!running, progress, last, lastSuccessAt,
      sameDisk: sameDevice(dataDir, backupDir), copySameDisk: secondDir ? sameDevice(dataDir, secondDir) : null,
      snapshots: listSnapshots(backupDir).map((s) => ({ name: s.name, finishedAt: s.info.finishedAt, items: s.info.items, files: s.info.files, bytes: s.info.bytes, warnings: s.info.warnings || [] })),
    }),
    stop() { if (timer) clearInterval(timer); return running || Promise.resolve(); },
  };
}

/** True when both folders are on the same disk (then a disk failure loses the backups too). */
function sameDevice(a, b) {
  try { fs.mkdirSync(b, { recursive: true }); return fs.statSync(a).dev === fs.statSync(b).dev; } catch { return null; }
}

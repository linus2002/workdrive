/**
 * One backup run, in a worker thread (see lib/backup.js), so the server keeps answering while it works.
 *
 *  1. The database: VACUUM INTO from this thread's own connection (WAL: the server keeps writing meanwhile). The
 *     copy is consistent as of one moment.
 *  2. Stored files: exactly the ones that copy of the database lists (table blobs), each checked against the
 *     SHA-256 the database recorded for it. A file the server replaced or deleted after the moment of step 1 is
 *     taken from the "hold" folder, where the server keeps a hard link to every stored file it replaces or deletes
 *     while a backup runs. So the files always match the database.
 *     A file whose recorded checksum matches the previous snapshot's is hard-linked to it (no extra space).
 *  3. Check, write backup.json last, rename the folder into place, keep the newest N.
 *  4. Optionally copy the finished snapshot to a second folder (another disk / a network share).
 */
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import { DatabaseSync } from 'node:sqlite';
import { listSnapshots, verifySnapshot, blobRel } from './backup.js';

const { dbFile, filesDir, holdDir, backupDir, name, keep, copyDir } = workerData;
let lastPost = 0;
const progress = (phase, done = 0, total = 0, force = false) => {
  if (!force && Date.now() - lastPost < 250) return;
  lastPost = Date.now();
  parentPort.postMessage({ type: 'progress', progress: { phase, done, total } });
};

/** Copy src to dest, returning the first 32 hex characters of its SHA-256 (what the blobs table records). */
async function copyHashed(src, dest) {
  const hash = crypto.createHash('sha256');
  const input = fs.createReadStream(src);
  input.on('data', (c) => hash.update(c));
  await pipeline(input, fs.createWriteStream(dest));
  return hash.digest('hex').slice(0, 32);
}

/** The blobs table of a snapshot's database: key -> { size, etag } (empty when it can't be read). */
function blobsOf(file) {
  const out = new Map();
  if (!fs.existsSync(file)) return out;
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    for (const b of db.prepare('SELECT key, size, etag FROM blobs').all()) out.set(b.key, { size: b.size, etag: b.etag });
  } catch { /* unreadable: copy everything */ } finally { try { db?.close(); } catch { /* closed */ } }
  return out;
}

/** Older copies of a stored file the server kept while this backup ran (the most recent first). */
function heldVersions(base) {
  let names = [];
  try { names = fs.readdirSync(holdDir).filter((n) => n.startsWith(`${base}.`)); } catch { return []; }
  return names.sort((a, b) => Number(b.split('.').pop()) - Number(a.split('.').pop())).map((n) => path.join(holdDir, n));
}

async function run() {
  const started = Date.now();
  const target = path.join(backupDir, name);
  const work = `${target}.part`;
  await fsp.rm(work, { recursive: true, force: true });
  await fsp.mkdir(work, { recursive: true });
  try {
    // 1. The database.
    progress('database', 0, 0, true);
    const src = new DatabaseSync(dbFile);
    try {
      src.exec('PRAGMA busy_timeout = 10000');
      src.exec(`VACUUM INTO '${path.join(work, 'workdrive.db').replace(/'/g, "''")}'`);
    } finally { src.close(); }

    // 2. The files it lists.
    const blobs = blobsOf(path.join(work, 'workdrive.db'));
    const prev = listSnapshots(backupDir)[0];
    const prevBlobs = prev ? blobsOf(path.join(prev.dir, 'workdrive.db')) : new Map();
    let copied = 0; let linked = 0; let bytes = 0; let done = 0; let held = 0;
    const missing = [];
    const total = blobs.size;
    progress('files', 0, total, true);
    for (const [key, b] of blobs) {
      const rel = blobRel(key);
      const dest = path.join(work, 'files', ...rel);
      await fsp.mkdir(path.dirname(dest), { recursive: true }); // eslint-disable-line no-await-in-loop
      done++;
      progress('files', done, total);
      // Unchanged since the previous snapshot (same checksum): share its copy.
      const p = prevBlobs.get(key);
      if (p && p.etag === b.etag && p.size === b.size) {
        const old = path.join(prev.dir, 'files', ...rel);
        try {
          const ost = await fsp.stat(old); // eslint-disable-line no-await-in-loop
          if (ost.size === b.size) { await fsp.link(old, dest); linked++; bytes += b.size; continue; } // eslint-disable-line no-await-in-loop
        } catch { /* not there, or links not possible on this disk: copy */ }
      }
      // The current file, or one the server kept while replacing it: whichever has the bytes the database lists.
      let ok = false;
      for (const [i, candidate] of [path.join(filesDir, ...rel), ...heldVersions(rel[1])].entries()) {
        try {
          const etag = await copyHashed(candidate, dest); // eslint-disable-line no-await-in-loop
          if (etag === b.etag) { ok = true; if (i > 0) held++; break; }
        } catch (e) { if (e.code !== 'ENOENT') throw e; }
      }
      if (!ok) { await fsp.rm(dest, { force: true }); missing.push(key); continue; } // eslint-disable-line no-await-in-loop
      copied++; bytes += b.size;
    }

    // 3. Check it before calling it done.
    progress('checking', total, total, true);
    const v = verifySnapshot(work);
    if (!v.dbOk) throw new Error(v.problems.join('; '));
    const warnings = v.ok ? [] : v.problems;
    if (missing.length) warnings.unshift(`${missing.length} stored ${missing.length === 1 ? 'file was' : 'files were'} missing or changed on disk: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''}`);
    const info = { name, startedAt: started, finishedAt: Date.now(), users: v.users, items: v.items, files: v.files, bytes, copied, linked, held, warnings };
    await fsp.writeFile(path.join(work, 'backup.json'), JSON.stringify(info, null, 2));
    await fsp.rename(work, target);
    for (const old of listSnapshots(backupDir).slice(Math.max(1, keep))) await fsp.rm(old.dir, { recursive: true, force: true }); // eslint-disable-line no-await-in-loop

    // 4. The second copy.
    let copy = null;
    if (copyDir) {
      progress('second copy', 0, total, true);
      try { copy = await copyElsewhere(target, info); } catch (e) { copy = { ok: false, error: String(e?.message || e) }; }
    }
    parentPort.postMessage({ type: 'done', info, copy });
  } catch (e) {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => {});
    parentPort.postMessage({ type: 'error', error: String(e?.message || e) });
  }
}

/** Every file under root, as relative paths. */
async function walk(root, rel = '') {
  const out = [];
  let ents = [];
  try { ents = await fsp.readdir(path.join(root, rel), { withFileTypes: true }); } catch { return out; }
  for (const e of ents) {
    const r = rel ? path.join(rel, e.name) : e.name;
    if (e.isDirectory()) out.push(...await walk(root, r)); // eslint-disable-line no-await-in-loop
    else if (e.isFile()) out.push(r);
  }
  return out;
}

/** Copy a finished snapshot to copyDir/<name> (unchanged files linked to the previous copy there), keep N. */
async function copyElsewhere(snapDir, info) {
  await fsp.mkdir(copyDir, { recursive: true });
  const prev = listSnapshots(copyDir)[0];
  const dest = path.join(copyDir, info.name);
  const work = `${dest}.part`;
  await fsp.rm(work, { recursive: true, force: true });
  const rels = await walk(snapDir);
  // Stored files are named after their key, and a key's bytes can change: share a file with the previous copy only
  // when both databases record the same checksum for it.
  const sums = (dir) => new Map([...blobsOf(path.join(dir, 'workdrive.db'))].map(([k, b]) => [path.join('files', ...blobRel(k)), `${b.etag}:${b.size}`]));
  const now = sums(snapDir);
  const before = prev ? sums(prev.dir) : new Map();
  let done = 0;
  for (const rel of rels) {
    if (rel === 'backup.json') continue;
    const from = path.join(snapDir, rel);
    const to = path.join(work, rel);
    await fsp.mkdir(path.dirname(to), { recursive: true }); // eslint-disable-line no-await-in-loop
    progress('second copy', ++done, rels.length);
    if (prev && now.has(rel) && now.get(rel) === before.get(rel)) {
      try { await fsp.link(path.join(prev.dir, rel), to); continue; } catch { /* copy */ } // eslint-disable-line no-await-in-loop
    }
    await fsp.copyFile(from, to); // eslint-disable-line no-await-in-loop
  }
  const v = verifySnapshot(work);
  if (!v.ok) throw new Error(v.problems.join('; '));
  await fsp.copyFile(path.join(snapDir, 'backup.json'), path.join(work, 'backup.json'));
  await fsp.rm(dest, { recursive: true, force: true });
  await fsp.rename(work, dest);
  for (const old of listSnapshots(copyDir).slice(Math.max(1, keep))) await fsp.rm(old.dir, { recursive: true, force: true }); // eslint-disable-line no-await-in-loop
  return { ok: true, dir: dest };
}

run();

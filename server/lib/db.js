/**
 * Every SQL statement the server runs lives in this file, so moving from SQLite to Postgres later means
 * re-implementing this one module (same method names and return shapes).
 *
 * Tables
 *   meta      key/value settings of the installation (cookie signing key, schema version)
 *   users     accounts: email, name, role, status, scrypt password hash, other profile fields as JSON, and whether
 *             the password is a temporary one that must be changed at the next sign-in
 *   sessions  sign-in sessions (only a SHA-256 of the cookie token is stored)
 *   entities  the shared workspace, one row per entity: (coll, id) -> JSON, plus a sort key for lists
 *   prefs     each user's private settings + recent searches (JSON)
 *   blobs     file bytes kept on disk: which item they belong to, size, type, who uploaded them
 *   version_data  the contents of each version of a document / workbook / deck (kept out of the item itself, so
 *             items stay small in memory and on the wire; read only when someone opens that version)
 *   upload_sessions  resumable uploads in progress (their bytes so far wait in a file under tmp/), so an upload
 *             carries on after a server restart
 */
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL, role TEXT NOT NULL,
  status TEXT NOT NULL, password_hash TEXT, profile TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY, id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL, created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL, expires_at INTEGER NOT NULL, ended_at INTEGER, ended_by TEXT, device TEXT, ip TEXT, remember INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS entities (
  coll TEXT NOT NULL, id TEXT NOT NULL, ord REAL NOT NULL DEFAULT 0, data TEXT NOT NULL, updated_at INTEGER NOT NULL,
  PRIMARY KEY (coll, id)
);
CREATE TABLE IF NOT EXISTS prefs (user_id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS blobs (
  key TEXT PRIMARY KEY, item_id TEXT NOT NULL, size INTEGER NOT NULL, mime TEXT, etag TEXT NOT NULL,
  uploader TEXT, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS blobs_item ON blobs(item_id);
CREATE INDEX IF NOT EXISTS blobs_uploader ON blobs(uploader);
CREATE TABLE IF NOT EXISTS version_data (item_id TEXT NOT NULL, version_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (item_id, version_id));
CREATE TABLE IF NOT EXISTS upload_sessions (
  id TEXT PRIMARY KEY, key TEXT NOT NULL, user_id TEXT NOT NULL, total INTEGER NOT NULL, mime TEXT, file TEXT NOT NULL,
  size INTEGER NOT NULL, at INTEGER NOT NULL
);
`;

const json = (s, fallback = null) => { try { return s == null ? fallback : JSON.parse(s); } catch { return fallback; } };

/**
 * Checkpoints (copying the write-ahead log back into the database file) run in a worker thread
 * (lib/checkpointWorker.js) instead of inside whichever write crosses SQLite's threshold, which made that request,
 * and with it the whole server, wait for up to seconds. Should that thread stop, SQLite's own checkpoints take over
 * again. WAL_FALLBACK_PAGES: while the thread runs, SQLite still checkpoints by itself past this many pages (~40 MB):
 * only reached if the thread can't keep up.
 */
const CHECKPOINT_MS = 1000;
const CHECKPOINT_IDLE_MS = 30000; // written nothing for this long: the log file is truncated (its disk space given back)
const WAL_TRUNCATE_BYTES = 4 * 1024 * 1024;
const WAL_FALLBACK_PAGES = 10000;

/** Start the checkpoint thread for db (open on file). Returns stop() (waits until its connection is closed), or null. */
function startCheckpoints(db, file) {
  const state = new SharedArrayBuffer(4);
  let worker;
  try {
    worker = new Worker(new URL('./checkpointWorker.js', import.meta.url), {
      workerData: { file, everyMs: CHECKPOINT_MS, idleMs: CHECKPOINT_IDLE_MS, truncateBytes: WAL_TRUNCATE_BYTES, state },
    });
  } catch { return null; }
  let running = true;
  const fallBack = () => {
    if (!running) return;
    running = false;
    try { db.exec('PRAGMA wal_autocheckpoint = 1000'); } catch { /* closed */ }
  };
  worker.on('error', (e) => { console.error('Database checkpoints: the background thread stopped', e); fallBack(); });
  worker.on('exit', fallBack);
  worker.unref();
  db.exec(`PRAGMA wal_autocheckpoint = ${WAL_FALLBACK_PAGES}`);
  return () => {
    if (!running) return;
    running = false;
    worker.postMessage('stop');
    // Its connection must be closed before the server's own closes (the last one out checkpoints and removes the log).
    Atomics.wait(new Int32Array(state), 0, 0, 10000);
    worker.terminate().catch(() => {});
  };
}

/** opts.checkpoints: false keeps SQLite's own checkpoints (short-lived tools that open the database for a moment). */
export function openDb(file, { checkpoints = true } = {}) {
  const db = new DatabaseSync(file);
  // synchronous = FULL: a change the server has confirmed is on disk, even after a power cut (WAL keeps it fast).
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  const stopCheckpoints = checkpoints ? startCheckpoints(db, file) : null;
  // Columns added after the first release (older databases get them here).
  const userCols = new Set(db.prepare('PRAGMA table_info(users)').all().map((c) => c.name));
  if (!userCols.has('must_change_password')) db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0');
  const q = (sql) => db.prepare(sql);
  const st = {
    metaGet: q('SELECT value FROM meta WHERE key = ?'),
    metaSet: q('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),

    userAll: q('SELECT * FROM users ORDER BY created_at, id'),
    userById: q('SELECT * FROM users WHERE id = ?'),
    userByEmail: q('SELECT * FROM users WHERE email = ? COLLATE NOCASE'),
    userCount: q('SELECT COUNT(*) AS n FROM users'),
    userInsert: q('INSERT INTO users (id, email, name, role, status, password_hash, profile, created_at, updated_at, must_change_password) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    userUpdate: q('UPDATE users SET email = ?, name = ?, role = ?, status = ?, profile = ?, updated_at = ? WHERE id = ?'),
    userSetPassword: q('UPDATE users SET password_hash = ?, must_change_password = ?, updated_at = ? WHERE id = ?'),
    userDelete: q('DELETE FROM users WHERE id = ?'),

    sessionInsert: q('INSERT INTO sessions (token_hash, id, user_id, created_at, last_seen, expires_at, device, ip, remember) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'),
    sessionByToken: q('SELECT * FROM sessions WHERE token_hash = ?'),
    sessionById: q('SELECT * FROM sessions WHERE id = ?'),
    sessionTouch: q('UPDATE sessions SET last_seen = ?, expires_at = ? WHERE token_hash = ?'),
    sessionEnd: q('UPDATE sessions SET ended_at = ?, ended_by = ? WHERE id = ? AND ended_at IS NULL'),
    sessionEndUser: q('UPDATE sessions SET ended_at = ?, ended_by = ? WHERE user_id = ? AND ended_at IS NULL'),
    sessionEndUserExcept: q('UPDATE sessions SET ended_at = ?, ended_by = ? WHERE user_id = ? AND id != ? AND ended_at IS NULL'),
    sessionRecent: q('SELECT * FROM sessions WHERE ended_at IS NULL OR ended_at > ? ORDER BY last_seen DESC LIMIT 500'),
    sessionPrune: q('DELETE FROM sessions WHERE (ended_at IS NOT NULL AND ended_at < ?) OR expires_at < ?'),
    sessionDeleteUser: q('DELETE FROM sessions WHERE user_id = ?'),

    entityAll: q('SELECT coll, id, ord, data FROM entities ORDER BY coll, ord, id'),
    entityUpsert: q('INSERT INTO entities (coll, id, ord, data, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(coll, id) DO UPDATE SET ord = excluded.ord, data = excluded.data, updated_at = excluded.updated_at'),
    entityDelete: q('DELETE FROM entities WHERE coll = ? AND id = ?'),

    prefsGet: q('SELECT data FROM prefs WHERE user_id = ?'),
    prefsSet: q('INSERT INTO prefs (user_id, data) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data'),
    prefsDelete: q('DELETE FROM prefs WHERE user_id = ?'),

    blobGet: q('SELECT * FROM blobs WHERE key = ?'),
    blobPut: q('INSERT INTO blobs (key, item_id, size, mime, etag, uploader, created_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET item_id = excluded.item_id, size = excluded.size, mime = excluded.mime, etag = excluded.etag, uploader = excluded.uploader, created_at = excluded.created_at'),
    blobDelete: q('DELETE FROM blobs WHERE key = ?'),
    blobsOfItem: q('SELECT * FROM blobs WHERE item_id = ?'),
    blobAll: q('SELECT key, item_id, size, etag, uploader, created_at FROM blobs'),
    blobsOfUploader: q('SELECT key, item_id, size, created_at FROM blobs WHERE uploader = ?'),
    bytesOfUploader: q('SELECT COALESCE(SUM(size), 0) AS n FROM blobs WHERE uploader = ?'),
    // Kept previous bytes (item_id '~prior:<id>', see keepPrior in app.js): a range, so the item_id index is used.
    priorBlobs: q("SELECT key, item_id, size, uploader, created_at FROM blobs WHERE item_id >= '~prior:' AND item_id < '~prior;'"),
    mediaByUploader: q("SELECT uploader, SUM(size) AS n FROM blobs WHERE item_id = '~media' AND uploader IS NOT NULL GROUP BY uploader"),

    vdPut: q('INSERT INTO version_data (item_id, version_id, data) VALUES (?, ?, ?) ON CONFLICT(item_id, version_id) DO UPDATE SET data = excluded.data'),
    vdGet: q('SELECT data FROM version_data WHERE item_id = ? AND version_id = ?'),
    vdKeys: q('SELECT item_id, version_id FROM version_data'),
    vdSizes: q('SELECT item_id, version_id, octet_length(data) AS n FROM version_data'), // (sizes without reading the contents)
    vdDelete: q('DELETE FROM version_data WHERE item_id = ? AND version_id = ?'),
    vdMedia: q("SELECT data FROM version_data WHERE data LIKE '%wdmedia:%'"),
    vdMediaRows: q("SELECT item_id, data FROM version_data WHERE data LIKE '%wdmedia:%'"),

    upPut: q('INSERT INTO upload_sessions (id, key, user_id, total, mime, file, size, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
    upTouch: q('UPDATE upload_sessions SET size = ?, at = ? WHERE id = ?'),
    upDelete: q('DELETE FROM upload_sessions WHERE id = ?'),
    upAll: q('SELECT * FROM upload_sessions'),
  };

  const userRow = (r) => (r ? { ...r, profile: json(r.profile, {}) } : null);
  let txDepth = 0; // transactions in progress: an inner one is a savepoint of the outer one

  return {
    raw: db,
    close: () => { stopCheckpoints?.(); db.close(); },
    /**
     * Run fn inside one transaction (all or nothing). Called inside another transaction, it becomes a savepoint: a
     * failure undoes only what fn did, and everything is kept or undone with the outer transaction.
     */
    tx(fn) {
      if (txDepth > 0) {
        const sp = `sp${txDepth}`;
        db.exec(`SAVEPOINT ${sp}`);
        txDepth++;
        try { const r = fn(); db.exec(`RELEASE ${sp}`); return r; } catch (e) {
          try { db.exec(`ROLLBACK TO ${sp}`); db.exec(`RELEASE ${sp}`); } catch { /* the outer transaction is gone */ }
          throw e;
        } finally { txDepth--; }
      }
      db.exec('BEGIN IMMEDIATE');
      txDepth = 1;
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { try { db.exec('ROLLBACK'); } catch { /* already rolled back */ } throw e; } finally { txDepth = 0; }
    },

    metaGet: (key) => st.metaGet.get(key)?.value ?? null,
    metaSet: (key, value) => st.metaSet.run(key, String(value)),

    users: () => st.userAll.all().map(userRow),
    userById: (id) => userRow(st.userById.get(id)),
    userByEmail: (email) => userRow(st.userByEmail.get(String(email || '').trim())),
    userCount: () => st.userCount.get().n,
    insertUser: (u) => st.userInsert.run(u.id, u.email, u.name, u.role, u.status, u.passwordHash || null, JSON.stringify(u.profile || {}), u.createdAt, u.createdAt, u.mustChangePassword ? 1 : 0),
    updateUser: (u) => st.userUpdate.run(u.email, u.name, u.role, u.status, JSON.stringify(u.profile || {}), Date.now(), u.id),
    /** mustChange: the person has to pick a new password at their next sign-in (a temporary one set by an admin). */
    setPassword: (id, hash, mustChange = false) => st.userSetPassword.run(hash, mustChange ? 1 : 0, Date.now(), id),
    deleteUser: (id) => { st.sessionDeleteUser.run(id); st.prefsDelete.run(id); st.userDelete.run(id); },

    insertSession: (s) => st.sessionInsert.run(s.tokenHash, s.id, s.userId, s.createdAt, s.createdAt, s.expiresAt, s.device || '', s.ip || '', s.remember ? 1 : 0),
    sessionByToken: (h) => st.sessionByToken.get(h) || null,
    sessionById: (id) => st.sessionById.get(id) || null,
    touchSession: (h, at, expiresAt) => st.sessionTouch.run(at, expiresAt, h),
    endSession: (id, by) => st.sessionEnd.run(Date.now(), by || null, id).changes,
    endUserSessions: (userId, by) => st.sessionEndUser.run(Date.now(), by || null, userId).changes,
    /** End every session of userId except keepId (after a password change: other devices sign in again). */
    endOtherSessions: (userId, keepId, by) => st.sessionEndUserExcept.run(Date.now(), by || null, userId, String(keepId || '')).changes,
    recentSessions: (since) => st.sessionRecent.all(since),
    pruneSessions: (before) => st.sessionPrune.run(before, Date.now()),

    /**
     * Every entity, parsed. Rows are read one at a time where SQLite allows (Node.js 22.13+), so start-up never holds
     * all the stored text and everything parsed from it at once.
     */
    entities: () => {
      const out = [];
      for (const r of typeof st.entityAll.iterate === 'function' ? st.entityAll.iterate() : st.entityAll.all()) out.push({ coll: r.coll, id: r.id, ord: r.ord, data: json(r.data) });
      return out;
    },
    putEntity: (coll, id, ord, data) => st.entityUpsert.run(coll, id, ord, JSON.stringify(data), Date.now()),
    deleteEntity: (coll, id) => st.entityDelete.run(coll, id),

    prefs: (userId) => json(st.prefsGet.get(userId)?.data, null),
    setPrefs: (userId, data) => st.prefsSet.run(userId, JSON.stringify(data)),

    blob: (key) => st.blobGet.get(key) || null,
    putBlob: (b) => st.blobPut.run(b.key, b.itemId, b.size, b.mime || null, b.etag, b.uploader || null, b.createdAt || Date.now()),
    deleteBlob: (key) => st.blobDelete.run(key),
    blobsOfItem: (itemId) => st.blobsOfItem.all(itemId),
    allBlobs: () => st.blobAll.all(),
    blobsOfUploader: (userId) => st.blobsOfUploader.all(userId),
    bytesOfUploader: (userId) => st.bytesOfUploader.get(userId).n,
    priorBlobs: () => st.priorBlobs.all(),
    /** Presentation media stored, per uploader: [{ uploader, n }] (they count against the uploader's My Folders). */
    mediaBytesByUploader: () => st.mediaByUploader.all(),

    putVersionData: (itemId, versionId, data) => st.vdPut.run(itemId, versionId, JSON.stringify(data)),
    versionData: (itemId, versionId) => json(st.vdGet.get(itemId, versionId)?.data, null),
    versionDataKeys: () => st.vdKeys.all(),
    /** How large each version's stored contents are (bytes of its JSON): [{ item_id, version_id, n }]. */
    versionDataSizes: () => st.vdSizes.all(),
    deleteVersionData: (itemId, versionId) => st.vdDelete.run(itemId, versionId),
    /** Version contents that use presentation media (for the unused-media sweep). */
    versionDataWithMedia: () => st.vdMedia.all().map((r) => r.data),
    /** The same, with the file each belongs to: [{ item_id, data }] (lib/mediaIndex.js). */
    versionDataMediaRows: () => st.vdMediaRows.all(),

    /** Resumable uploads in progress (kept across restarts): { id, key, user_id, total, mime, file, size, at }. */
    putUploadSession: (u) => st.upPut.run(u.id, u.key, u.userId, u.total, u.mime || null, u.file, u.size || 0, u.at || Date.now()),
    touchUploadSession: (id, size, at = Date.now()) => st.upTouch.run(size, at, id),
    deleteUploadSession: (id) => st.upDelete.run(id),
    uploadSessions: () => st.upAll.all(),
  };
}

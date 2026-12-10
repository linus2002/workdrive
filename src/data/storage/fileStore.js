/**
 * fileStore: file bytes (Blobs) keyed by blob key — an item id, or `<id>@v<no>` for an older version.
 * Browser mode: IndexedDB database `workvault-drive-files`, object store `blobs` (localStorage is far too
 * small for real files). Server mode: the WorkDrive server (/api/files/<key>), see serverFiles below.
 * See ./index.js for the interface contract.
 *
 * Every method returns a Promise and rejects on failure (callers that don't care add .catch()).
 */
import { isServerMode } from './mode';
import { fileUrl } from './serverApi';
import { uploadBlob } from './uploads';

const DB_NAME = 'workvault-drive-files';
const STORE = 'blobs';

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const result = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(result?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

async function cursorAll() {
  const d = await db();
  return new Promise((resolve, reject) => {
    const out = [];
    const req = d.transaction(STORE, 'readonly').objectStore(STORE).openCursor();
    req.onsuccess = () => {
      const c = req.result;
      if (c) { out.push([c.key, c.value]); c.continue(); } else resolve(out);
    };
    req.onerror = () => reject(req.error);
  });
}

const browserFiles = {
  /** Save (or overwrite) the bytes for `id`. */
  put: (id, blob) => tx('readwrite', (s) => s.put(blob, id)),
  /** The Blob for `id`, or undefined. */
  get: (id) => tx('readonly', (s) => s.get(id)),
  delete: (id) => tx('readwrite', (s) => s.delete(id)),
  /** Every stored blob key. */
  list: () => tx('readonly', (s) => s.getAllKeys()).then((keys) => keys || []),
  /** [[id, Blob], ...] for every stored file. Resolves to [] when the store can't be opened. */
  loadAll: () => cursorAll().catch(() => []),
  clear: () => tx('readwrite', (s) => s.clear()),
  /** Replace everything with `entries` ([[id, Blob], ...]) in one transaction (all or nothing). */
  replaceAll: (entries) => tx('readwrite', (s) => { s.clear(); for (const [id, blob] of entries) s.put(blob, id); }),
  /** { count, bytes } of the stored files. */
  async usage() {
    const all = await cursorAll().catch(() => []);
    return { count: all.length, bytes: all.reduce((n, [, b]) => n + (b?.size || 0), 0) };
  },
};

// ---- Server mode ----
// Changes to one item's bytes run in order (e.g. "copy the current bytes to version 3, then upload the new
// ones"); different items upload in parallel.
const queues = new Map();
const itemOf = (key) => String(key).split('@')[0];
function queued(key, fn) {
  const k = itemOf(key);
  const run = (queues.get(k) || Promise.resolve()).catch(() => {}).then(fn);
  queues.set(k, run);
  run.finally(() => { if (queues.get(k) === run) queues.delete(k); }).catch(() => {});
  return run;
}
async function request(method, url, body, type) {
  const headers = { 'x-workdrive': '1' };
  if (type) headers['content-type'] = type;
  const r = await fetch(url, { method, body, headers, credentials: 'same-origin' });
  if (!r.ok) {
    const msg = await r.json().then((d) => d.error).catch(() => '');
    const e = new Error(msg || `Upload failed (${r.status})`); e.status = r.status; throw e;
  }
  return r;
}

const serverFiles = {
  // Resumable, in pieces, with progress (see ./uploads.js).
  put: (id, blob) => queued(id, () => uploadBlob(id, blob)),
  /** Resolves when every queued change to this item's bytes is done (rejects if the last one failed). */
  settled: (id) => queues.get(itemOf(id)) || Promise.resolve(),
  async get(id) {
    const r = await fetch(fileUrl(id), { credentials: 'same-origin' });
    if (r.status === 404) return undefined;
    if (!r.ok) throw new Error(`Download failed (${r.status})`);
    return r.blob();
  },
  delete: (id) => queued(id, () => request('DELETE', fileUrl(id))),
  /** Server-side copy (no download/upload round trip). */
  copy: (from, to) => {
    const send = () => request('POST', `${fileUrl(to)}/copy`, JSON.stringify({ from }), 'application/json');
    // Keys of one item (id, id@v3, id@v9…) share a queue: nesting the same queue would wait on itself forever.
    return itemOf(from) === itemOf(to) ? queued(to, send) : queued(to, () => queued(from, send));
  },
  list: () => request('GET', '/api/files').then((r) => r.json()).then((d) => d.files.map((f) => f.key)),
  // Never download every file at start-up: bytes are fetched when a file is opened (see DriveStore).
  loadAll: async () => [],
  clear: async () => { throw new Error('Not available on the server'); },
  replaceAll: async () => { throw new Error('Restoring a backup into the server isn’t available yet. Ask your administrator.'); },
  async usage() {
    const d = await request('GET', '/api/files').then((r) => r.json());
    return { count: d.files.length, bytes: d.bytes };
  },
};

/** The file store for the current mode (decided at start-up, see ./mode.js). */
const pick = () => (isServerMode() ? serverFiles : browserFiles);
export const fileStore = {
  put: (id, blob) => pick().put(id, blob),
  /** Server mode: wait for this item's bytes to reach the server. */
  settled: (id) => (isServerMode() ? serverFiles.settled(id) : Promise.resolve()),
  get: (id) => pick().get(id),
  delete: (id) => pick().delete(id),
  list: () => pick().list(),
  loadAll: () => pick().loadAll(),
  clear: () => pick().clear(),
  replaceAll: (entries) => pick().replaceAll(entries),
  usage: () => pick().usage(),
  /** Copy stored bytes to another key. */
  async copy(from, to) {
    if (isServerMode()) return serverFiles.copy(from, to);
    const b = await browserFiles.get(from);
    if (b) await browserFiles.put(to, b);
    return undefined;
  },
};

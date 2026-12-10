/**
 * Resumable uploads to the WorkDrive server (server mode). A file goes up in 8 MB pieces; when the connection
 * drops, the upload waits, asks the server how much arrived and carries on from there, so a big file over a
 * shaky connection doesn't start over. See the /api/uploads routes in server/app.js. Small files (WHOLE_MAX) go
 * in a single request instead.
 *
 *   uploadBlob(key, blob)     start (or resume) sending blob as the bytes of `key`; resolves { size, etag }
 *   watchUpload(key, cb)      progress: cb({ loaded, total, state: 'uploading' | 'retrying' | 'done' | 'error' })
 *   cancelUpload(key)         stop and discard what was sent
 */
import { fileUrl } from './serverApi';

const PIECE = 8 * 1024 * 1024;
/** Files up to this size are sent in one request (see transferWhole); larger ones resumably, in pieces. */
export const WHOLE_MAX = 1024 * 1024;
const MAX_FAILURES = 12; // ~5 minutes of retries with backoff before giving up
const HEADERS = { 'x-workdrive': '1' };

const listeners = new Map(); // key -> Set(cb)
const active = new Map(); // key -> { blob, promise, abort(), status }
const resumable = new Map(); // key -> { id, blob }: the server upload to continue if the same file is sent again

const emit = (key, status) => {
  const a = active.get(key);
  if (a) a.status = status;
  for (const cb of listeners.get(key) || []) { try { cb(status); } catch { /* a listener's problem */ } }
};

export function watchUpload(key, cb) {
  if (!listeners.has(key)) listeners.set(key, new Set());
  listeners.get(key).add(cb);
  const a = active.get(key);
  if (a?.status) cb(a.status);
  return () => { listeners.get(key)?.delete(cb); if (!listeners.get(key)?.size) listeners.delete(key); };
}

/** One request with upload progress (fetch can't report it). Resolves { status, data }; rejects on network failure. */
function send(method, url, body, onProgress, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(Object.assign(new Error('aborted'), { aborted: true })); return; }
    const x = new XMLHttpRequest();
    x.open(method, url);
    for (const [k, v] of Object.entries(HEADERS)) x.setRequestHeader(k, v);
    if (body && !(body instanceof Blob)) x.setRequestHeader('content-type', 'application/json');
    if (onProgress) x.upload.onprogress = (e) => onProgress(e.loaded);
    x.onload = () => { let data = null; try { data = JSON.parse(x.responseText || 'null'); } catch { /* not JSON */ } resolve({ status: x.status, data }); };
    x.onerror = () => reject(Object.assign(new Error('network'), { network: true }));
    x.onabort = () => reject(Object.assign(new Error('aborted'), { aborted: true }));
    signal.onabort = () => x.abort();
    x.send(body && !(body instanceof Blob) ? JSON.stringify(body) : body ?? null);
  });
}

const fatal = (r, fallback) => Object.assign(new Error(r.data?.error || fallback), { status: r.status, fatal: true });
const wait = (ms, signal) => new Promise((resolve) => {
  const t = setTimeout(resolve, ms);
  signal.onabort = () => { clearTimeout(t); resolve(); };
});
async function online(signal) {
  while (typeof navigator !== 'undefined' && navigator.onLine === false && !signal.aborted) await wait(2000, signal);
}

/**
 * A small file goes in one request (PUT /api/files/<key>): one round trip instead of three (start, piece,
 * finish), and nothing for the server to keep track of. Dropped connections send it again from the start.
 */
async function transferWhole(key, blob, ctl, progress) {
  let failures = 0;
  for (;;) {
    if (ctl.signal.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    try {
      const r = await send('PUT', fileUrl(key), blob, (n) => progress(n), ctl.signal);
      if (r.status === 200) { progress(blob.size, 'done'); return r.data; }
      if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) throw fatal(r, `Upload failed (${r.status})`);
      throw Object.assign(new Error(`server ${r.status}`), { network: true });
    } catch (e) {
      if (e.fatal || ctl.signal.aborted) throw e;
      if (++failures > MAX_FAILURES) throw new Error('The connection to the server was lost. Try the upload again.');
      progress(0, 'retrying');
      await online(ctl.signal);
      await wait(Math.min(30000, 1000 * 2 ** (failures - 1)), ctl.signal);
    }
  }
}

async function transfer(key, blob, ctl) {
  const total = blob.size;
  const progress = (loaded, state = 'uploading') => emit(key, { loaded: Math.min(loaded, total), total, state });
  if (total <= WHOLE_MAX && !resumable.has(key)) { progress(0); return transferWhole(key, blob, ctl, progress); }
  const begin = async () => {
    const r = await send('POST', '/api/uploads', { key, size: total, type: blob.type || 'application/octet-stream' }, null, ctl.signal);
    if (r.status !== 200) throw fatal(r, `Upload failed (${r.status})`);
    resumable.set(key, { id: r.data.id, blob });
    return r.data.id;
  };
  let prev = resumable.get(key);
  let id = prev?.blob === blob ? prev.id : await begin();
  let offset = 0;
  if (prev?.blob === blob) {
    const g = await send('GET', `/api/uploads/${id}`, null, null, ctl.signal).catch((e) => { if (e.aborted) throw e; return null; });
    if (g?.status === 200) offset = g.data.offset; else id = await begin();
  }
  progress(offset);
  let failures = 0;
  for (;;) {
    if (ctl.signal.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
    try {
      if (offset < total) {
        const end = Math.min(total, offset + PIECE);
        const r = await send('PUT', `/api/uploads/${id}?offset=${offset}`, blob.slice(offset, end), (n) => progress(offset + n), ctl.signal);
        if (r.status === 200) { offset = r.data.offset; failures = 0; progress(offset); continue; }
        if (r.status === 409 && typeof r.data?.offset === 'number') { offset = r.data.offset; continue; }
        if (r.status === 404) { id = await begin(); offset = 0; continue; } // expired on the server: start again
        if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) throw fatal(r, `Upload failed (${r.status})`);
        throw Object.assign(new Error(`server ${r.status}`), { network: true });
      }
      const f = await send('POST', `/api/uploads/${id}/finish`, {}, null, ctl.signal);
      if (f.status === 200) { resumable.delete(key); progress(total, 'done'); return f.data; }
      if (f.status === 409 && typeof f.data?.offset === 'number') { offset = f.data.offset; continue; }
      if (f.status === 404) { id = await begin(); offset = 0; continue; }
      if (f.status >= 400 && f.status < 500 && f.status !== 408 && f.status !== 429) throw fatal(f, `Upload failed (${f.status})`);
      throw Object.assign(new Error(`server ${f.status}`), { network: true });
    } catch (e) {
      if (e.fatal || ctl.signal.aborted) throw e;
      if (++failures > MAX_FAILURES) throw new Error('The connection to the server was lost. Try the upload again.');
      progress(offset, 'retrying');
      await online(ctl.signal);
      await wait(Math.min(30000, 1000 * 2 ** (failures - 1)), ctl.signal);
      if (ctl.signal.aborted) throw Object.assign(new Error('aborted'), { aborted: true });
      // Ask how much arrived; a piece that was cut off is sent again from there.
      const g = await send('GET', `/api/uploads/${id}`, null, null, ctl.signal).catch((err) => { if (err.aborted) throw err; return null; });
      if (g?.status === 200) offset = g.data.offset;
      else if (g?.status === 404) { id = await begin().catch(() => id); offset = 0; }
    }
  }
}

/** Send `blob` as the bytes stored under `key` (resuming an interrupted upload of the same file). */
export function uploadBlob(key, blob) {
  const cur = active.get(key);
  if (cur && cur.blob === blob) return cur.promise;
  if (cur) cur.abort();
  const ctl = new AbortController();
  const entry = { blob, abort: () => ctl.abort(), status: { loaded: 0, total: blob.size, state: 'uploading' } };
  entry.promise = transfer(key, blob, ctl).then(
    (r) => { if (active.get(key) === entry) active.delete(key); return r; },
    (e) => {
      if (active.get(key) === entry) active.delete(key);
      if (!e.aborted) emit(key, { loaded: 0, total: blob.size, state: 'error', error: e.message });
      throw e;
    },
  );
  active.set(key, entry);
  return entry.promise;
}

/** Stop an upload and throw away the part already on the server. */
export function cancelUpload(key) {
  active.get(key)?.abort();
  active.delete(key);
  const r = resumable.get(key);
  resumable.delete(key);
  if (r) fetch(`/api/uploads/${r.id}`, { method: 'DELETE', headers: HEADERS, credentials: 'same-origin' }).catch(() => {});
}

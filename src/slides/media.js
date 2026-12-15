// Presentation media (pictures, video, audio, narration, the original .pptx package) are kept as separate blobs,
// not inside the deck's JSON: the deck stores a reference "wdmedia:<id>" and the bytes live in IndexedDB
// (database `workdrive-slide-media`, store `media`). Ids are content hashes, so the same file is stored once.
//
//   putMedia(blob)        → Promise<ref>     stores the bytes (rejects when the browser can't store them)
//   holdMedia(blob, id?)  → Promise<ref>     keeps the bytes in memory only (import), persistMedia(ref) stores them later
//   mediaUrl(src)         → displayable URL now (data:/https as is; an object URL for a loaded ref) or ''
//   useMediaSrc(src)      → the same as a hook that re-renders once a ref has been loaded
//   mediaBytes(src)       → Promise<{ data: Uint8Array, mime }> for export (data: URLs and refs)
import { useEffect, useState } from 'react';
import { isServerMode } from '../data/storage/mode.js';
import { t } from '../i18n/core';

// Server mode: the bytes also go to the WorkDrive server (PUT /api/media/<id>) so everyone who can open the deck
// sees them; this browser's IndexedDB is then only a cache. Visitors on a share link read through the link.
const linkToken = () => (typeof location !== 'undefined' ? /^\/link\/([^/?#]+)/.exec(location.pathname)?.[1] : null);
const serverUrl = (id) => {
  const tok = linkToken();
  return tok ? `/api/links/${encodeURIComponent(tok)}/media/${encodeURIComponent(id)}` : `/api/media/${encodeURIComponent(id)}`;
};
async function upload(id, blob) {
  let r;
  try {
    r = await fetch(`/api/media/${encodeURIComponent(id)}`, { method: 'PUT', credentials: 'same-origin', headers: { 'x-workdrive': '1', 'content-type': blob.type || 'application/octet-stream' }, body: blob });
  } catch { throw new Error(t('Can’t reach the WorkDrive server to store this media file.')); }
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || t('The media file could not be stored ({status}).', { status: r.status }));
}
/** Waits (ms) between tries of a download: a file another person just added may still be uploading. */
export const retryDelays = [500, 1000, 2000, 4000, 8000];
/** After all tries failed, the file is asked for again only after this long (and then shown when it arrives). */
const RETRY_LATER = 30000;
const failedAt = new Map();
async function download(id) {
  for (let i = 0; ; i += 1) {
    const r = await fetch(serverUrl(id), { credentials: 'same-origin' }).catch(() => null);
    if (r && r.ok) return r.blob();
    // not there yet (404), a network error or a busy server: try again; anything else (no access) won't change
    const again = !r || r.status === 404 || r.status === 429 || r.status >= 500;
    if (!again || i >= retryDelays.length) return null;
    await new Promise((res) => { setTimeout(res, retryDelays[i]); });
  }
}
const cacheLocally = (id, blob) => tx('readwrite', (s) => s.put(blob, id)).catch(() => {}); // best effort

export const MEDIA_PREFIX = 'wdmedia:';
export const isMediaRef = (s) => typeof s === 'string' && s.startsWith(MEDIA_PREFIX) && /^wdmedia:[\w-]{4,80}$/.test(s);
const idOf = (ref) => String(ref).slice(MEDIA_PREFIX.length);

const DB_NAME = 'workdrive-slide-media';
const STORE = 'media';
const mem = new Map(); // id → { blob, url, stored }
const using = new Map(); // id → how many views show it now (useMediaSrc): never dropped while shown
const waiting = new Map(); // id → Promise<entry|null>
const listeners = new Set();

let dbp = null;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('This browser can’t store media files (IndexedDB is unavailable).')); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('The media store could not be opened.'));
    });
    dbp.catch(() => { dbp = null; });
  }
  return dbp;
}
const tx = async (mode, fn) => {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const r = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error || new Error('The media file could not be stored.'));
    t.onabort = () => reject(t.error || new Error('The media file could not be stored (the browser’s storage may be full).'));
  });
};

async function hashOf(blob) {
  const buf = await blob.arrayBuffer();
  if (globalThis.crypto?.subtle) {
    const h = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', buf));
    return [...h.slice(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // FNV-1a fallback (no SubtleCrypto, e.g. plain http)
  let a = 0x811c9dc5; let b = 0x01000193;
  const u = new Uint8Array(buf);
  for (let i = 0; i < u.length; i++) { a ^= u[i]; a = Math.imul(a, 16777619) >>> 0; b = Math.imul(b ^ u[i], 2246822519) >>> 0; }
  return `f${a.toString(16)}${b.toString(16)}${u.length.toString(16)}`;
}
const notify = () => listeners.forEach((f) => f());
/**
 * The in-memory cache is bounded: media already stored (IndexedDB / server) is dropped least-recently-used first once
 * the cache passes MEM_BUDGET, and its object URL revoked; it is simply loaded again when shown. Held media (an import
 * not yet stored) is never dropped — it is the only copy.
 */
export const MEM_BUDGET = 256 * 1024 * 1024;
let memBytes = 0;
const drop = (id) => {
  const e = mem.get(id);
  if (!e) return;
  if (e.url && typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(e.url);
  memBytes -= e.blob?.size || 0;
  mem.delete(id);
};
const touch = (id, e) => { mem.delete(id); mem.set(id, e); }; // most recently used last
const trim = (keep) => {
  if (memBytes <= MEM_BUDGET) return;
  for (const [id, e] of [...mem]) {
    if (memBytes <= MEM_BUDGET) break;
    if (e.stored && id !== keep && !using.get(id)) drop(id); // never the entry just asked for, nor one on screen
  }
};
const remember = (id, blob, stored) => {
  const e = mem.get(id);
  if (e) { if (stored) e.stored = true; touch(id, e); return e; }
  const n = { blob, url: '', stored };
  mem.set(id, n);
  memBytes += blob?.size || 0;
  trim(id);
  return n;
};
/**
 * Free the memory of media this browser has stored (an editor or viewer closing): object URLs are revoked and the
 * blobs dropped; anything still shown is loaded again. Held (unsaved) media stays.
 */
export function releaseMedia() {
  for (const [id, e] of [...mem]) if (e.stored && !using.get(id)) drop(id); // other open views keep theirs
}
/**
 * Forget media only held in memory (never stored) for these references: a read-only .pptx preview closing. Its
 * pictures and original package would otherwise stay in memory for the rest of the session.
 */
export function forgetHeld(refs) {
  for (const ref of refs || []) {
    if (!isMediaRef(ref)) continue;
    const id = idOf(ref);
    const e = mem.get(id);
    if (e && !e.stored && !using.get(id)) drop(id);
  }
}
/** Wait until these references are loaded (printing: pictures must be there before the print dialog opens). */
export async function loadAll(refs) {
  await Promise.all([...new Set(refs || [])].filter(isMediaRef).map((r) => load(idOf(r))));
}

/** Keep bytes in memory and return their reference (nothing is written until persistMedia). */
export async function holdMedia(blob, id) {
  const key = id || await hashOf(blob);
  remember(key, blob, false);
  return MEDIA_PREFIX + key;
}
/** Store bytes in IndexedDB; resolves to the reference, rejects when they can't be stored. */
export async function putMedia(blob) {
  const id = await hashOf(blob);
  const e = remember(id, blob, false);
  if (!e.stored) {
    if (isServerMode()) { await upload(id, blob); cacheLocally(id, blob); } else await tx('readwrite', (s) => s.put(blob, id));
    e.stored = true;
    trim(id);
  }
  return MEDIA_PREFIX + id;
}
/** Store a held reference (no-op when already stored or not in memory). */
export async function persistMedia(ref) {
  if (!isMediaRef(ref)) return;
  const e = mem.get(idOf(ref));
  if (!e || e.stored) return;
  if (isServerMode()) { await upload(idOf(ref), e.blob); cacheLocally(idOf(ref), e.blob); } else await tx('readwrite', (s) => s.put(e.blob, idOf(ref)));
  e.stored = true;
  trim(idOf(ref));
}
/** Is this reference only in memory (not yet stored)? */
export const isHeld = (ref) => !!(isMediaRef(ref) && mem.get(idOf(ref)) && !mem.get(idOf(ref)).stored);

async function load(id) {
  if (mem.has(id)) { const e = mem.get(id); touch(id, e); return e; }
  if (!waiting.has(id) && failedAt.has(id) && Date.now() - failedAt.get(id) < RETRY_LATER) return null;
  if (!waiting.has(id)) {
    const local = tx('readonly', (s) => s.get(id)).catch(() => null);
    const fetched = isServerMode() ? local.then((b) => b || download(id).then((d) => { if (d) cacheLocally(id, d); return d; })) : local;
    waiting.set(id, fetched.then((blob) => {
      waiting.delete(id);
      if (!blob) {
        // asked for again a little later: what shows it then re-renders and loads it
        failedAt.set(id, Date.now());
        if (isServerMode()) setTimeout(() => { failedAt.delete(id); notify(); }, RETRY_LATER + 50);
        return null;
      }
      failedAt.delete(id);
      const e = remember(id, blob, true);
      notify();
      return e;
    }).catch(() => { waiting.delete(id); return null; }));
  }
  return waiting.get(id);
}
/** The Blob for a reference (loads it from the store when needed). */
export async function mediaBlob(src) {
  if (!isMediaRef(src)) return null;
  return (await load(idOf(src)))?.blob || null;
}

/** A URL the browser can show now ('' while a reference is still loading). */
export function mediaUrl(src) {
  if (!src) return '';
  if (!isMediaRef(src)) return src;
  const e = mem.get(idOf(src));
  if (!e) { load(idOf(src)); return ''; }
  touch(idOf(src), e);
  if (!e.url && typeof URL !== 'undefined' && URL.createObjectURL) e.url = URL.createObjectURL(e.blob);
  return e.url;
}
/** mediaUrl as a hook: re-renders when the reference has been loaded. */
export function useMediaSrc(src) {
  const [, setN] = useState(0);
  const url = mediaUrl(src);
  // Counted while shown, so the memory budget never drops (and revokes) a picture that is on screen.
  useEffect(() => {
    if (!isMediaRef(src)) return undefined;
    const id = idOf(src);
    using.set(id, (using.get(id) || 0) + 1);
    return () => { const n = (using.get(id) || 1) - 1; if (n) using.set(id, n); else using.delete(id); };
  }, [src]);
  useEffect(() => {
    if (!isMediaRef(src) || url) return undefined;
    const f = () => setN((n) => n + 1);
    listeners.add(f);
    load(idOf(src)).then(() => f());
    return () => listeners.delete(f);
  }, [src, url]);
  return url;
}

const DATA_URL = /^data:([\w.+-]+\/[\w.+-]+)?(?:;[\w=.+-]+)*;base64,(.*)$/s;
/** Bytes and MIME type of a data: URL or a media reference (null when unavailable). */
export async function mediaBytes(src) {
  const m = DATA_URL.exec(String(src || ''));
  if (m) {
    const bin = atob(m[2]);
    const data = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) data[k] = bin.charCodeAt(k);
    return { data, mime: m[1] || 'application/octet-stream' };
  }
  const blob = await mediaBlob(src);
  if (!blob) return null;
  return { data: new Uint8Array(await blob.arrayBuffer()), mime: blob.type || 'application/octet-stream' };
}
/** MIME type of a source without loading it (data: URLs and loaded references). */
export function mediaType(src) {
  const m = /^data:([\w.+-]+\/[\w.+-]+)/.exec(String(src || ''));
  if (m) return m[1];
  return isMediaRef(src) ? mem.get(idOf(src))?.blob?.type || '' : '';
}

/** Every media reference a deck uses (shapes, master, backgrounds, narration, the original package). */
export function deckMediaRefs(deck) {
  const out = new Set();
  const add = (v) => { if (isMediaRef(v)) out.add(v); };
  const shapes = (list) => (list || []).forEach((s) => { add(s.src); add(s.poster); add(s.png); add(s.preview); add(s.pkg); });
  (deck?.slides || []).forEach((sl) => { shapes(sl.shapes); add(sl.bg?.src); add(sl.narration); add(sl.srcPkg); });
  shapes(deck?.master?.shapes); add(deck?.master?.bg?.src);
  Object.values(deck?.layers || {}).forEach((l) => { shapes(l?.master); shapes(l?.layout); });
  add(deck?.pkg?.ref);
  return [...out];
}
/** Store every held reference of a deck; resolves to the number that could not be stored. */
export async function persistDeckMedia(deck) {
  let failed = 0;
  for (const ref of deckMediaRefs(deck)) { if (isHeld(ref)) await persistMedia(ref).catch(() => { failed += 1; }); }
  return failed;
}

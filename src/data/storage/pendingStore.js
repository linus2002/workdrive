/**
 * Server mode: changes not yet confirmed by the server, kept in this browser (IndexedDB) so they survive the tab
 * closing, the browser crashing or the laptop running out of battery while offline. Each open tab keeps one record
 * (its operations, src/data/sync/core.js diffState) and holds a Web Lock named after it while it is open. A record
 * whose lock is free belongs to a tab that is gone: the next tab the same person opens sends it (claimPending).
 *
 * Records are the person's own work and are removed once sent, when they sign out, or after RECORD_TTL.
 */
const DB_NAME = 'workdrive-pending';
const STORE = 'tabs';
const RECORD_TTL = 14 * 86400000;
/** Without Web Locks: a record nobody has rewritten for this long counts as left behind (tabs rewrite theirs). */
const STALE_MS = 90000;
export const TOUCH_MS = 30000;

const lockName = (tabId) => `workdrive-tab-${tabId}`;
const hasLocks = () => typeof navigator !== 'undefined' && !!navigator.locks?.request;

/** This page's id: new on every page load, so a reloaded tab's earlier record is picked up like any other. */
export const tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
// Held until the page goes away (the browser lets go of it then, also after a crash).
if (hasLocks()) navigator.locks.request(lockName(tabId), () => new Promise(() => {})).catch(() => {});

let dbPromise = null;
function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB unavailable')); return; }
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'tabId' });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => { dbPromise = null; });
  }
  return dbPromise;
}
async function run(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

/** Keep this tab's unsent operations (an empty list removes the record). Resolves true when stored. */
export async function savePending(userId, ops) {
  try {
    if (!ops.length) await run('readwrite', (s) => s.delete(tabId));
    else await run('readwrite', (s) => s.put({ tabId, userId, savedAt: Date.now(), ops }));
    return true;
  } catch { return false; }
}

let handed = 0;
/**
 * This tab was signed out (its session ended or expired) with changes unsent: keep them in a record of their own
 * that no open tab holds, so the next tab of this person that signs in (this one too) sends them (claimPending).
 */
export async function keepPendingForLater(userId, ops) {
  try {
    await run('readwrite', (s) => s.put({ tabId: `${tabId}~${++handed}`, userId, savedAt: Date.now(), ops }));
    return true;
  } catch { return false; }
}

/** Forget every record of this person (signing out: their work must not stay on a shared computer). */
export async function dropPendingOf(userId) {
  try {
    const all = (await run('readonly', (s) => s.getAll())) || [];
    await run('readwrite', (s) => { for (const r of all) if (!userId || r.userId === userId) s.delete(r.tabId); });
  } catch { /* nothing stored */ }
}

/**
 * Records left by closed tabs of userId: for each, send(ops) runs while this tab holds the record (no other tab
 * sends it at the same time); when it resolves true the record is removed, otherwise it stays for later.
 * Records older than RECORD_TTL are dropped.
 */
export async function claimPending(userId, send) {
  let all;
  try { all = (await run('readonly', (s) => s.getAll())) || []; } catch { return; }
  for (const r of all) {
    if (r.tabId === tabId) continue;
    if (Date.now() - r.savedAt > RECORD_TTL) { await run('readwrite', (s) => s.delete(r.tabId)).catch(() => {}); continue; } // eslint-disable-line no-await-in-loop
    if (r.userId !== userId || !Array.isArray(r.ops) || !r.ops.length) continue;
    const go = async () => {
      // Read again inside the lock: another tab may have sent it a moment ago.
      const cur = await run('readonly', (s) => s.get(r.tabId)).catch(() => null);
      if (!cur || cur.userId !== userId) return;
      let done = false;
      try { done = await send(cur.ops); } catch { done = false; }
      if (done) await run('readwrite', (s) => s.delete(r.tabId)).catch(() => {});
    };
    if (hasLocks()) {
      // ifAvailable: a lock still held means that tab is open (it sends its own changes).
      await navigator.locks.request(lockName(r.tabId), { ifAvailable: true }, async (lock) => { if (lock) await go(); }).catch(() => {}); // eslint-disable-line no-await-in-loop
    } else if (Date.now() - r.savedAt > STALE_MS) await go(); // eslint-disable-line no-await-in-loop
  }
}

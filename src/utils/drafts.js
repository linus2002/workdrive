// Unsaved-edit drafts (autosave and recovery). While a file is being edited, its newest content is kept here every
// few seconds; if the tab closes or crashes, the next Edit offers to bring it back. Kept in this browser's
// IndexedDB (its own database, separate from the workspace), one entry per file.

const DB = 'workdrive-drafts';
const STORE = 'drafts';
let dbp = null;
const open = () => {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('no IndexedDB'));
  if (!dbp) {
    dbp = new Promise((res, rej) => {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
  }
  return dbp;
};
const tx = async (mode, fn) => {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => res(out?.result);
    t.onerror = () => rej(t.error);
  });
};

/** Keep a draft: { version (the saved version it was started from), cat, value, at }. */
export function saveDraft(itemId, draft) {
  return tx('readwrite', (s) => s.put({ ...draft, at: Date.now() }, String(itemId))).catch(() => {});
}
export function loadDraft(itemId) {
  return tx('readonly', (s) => s.get(String(itemId))).catch(() => undefined);
}
export function deleteDraft(itemId) {
  return tx('readwrite', (s) => s.delete(String(itemId))).catch(() => {});
}

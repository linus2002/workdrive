/**
 * Workspace backup format (one .zip):
 *   manifest.json   { app, appName, format, exportedAt, seedVersion, counts: { items, files, fileBytes }, files: { <blobKey>: { type, size } } }
 *   state.json      the full workspace state minus session-only fields (see portableState)
 *   files/<blobKey> bytes of every stored file, including older versions (`<id>@v<no>`); keys are URI-encoded
 */
import { makeZip } from '../utils/exporters';
import { readZip, ZipError } from '../utils/zip';
import { fileStore, isServerMode } from '../data/storage';
import { blobRegistry, blobsReady, portableState, SEED_VERSION, needsContent, withContent } from '../store/DriveStore';
import { formatSize } from '../utils/format';

export const BACKUP_APP = 'workvault-drive';
export const BACKUP_FORMAT = 1;
const FILES_DIR = 'files/';

export class BackupError extends Error {}

/**
 * The whole backup is put together in this browser's memory: above this many bytes of files it is refused
 * (with a message) rather than crashing the tab.
 */
export const BACKUP_MAX_BYTES = 1024 * 1024 * 1024;

/** Does an exported backup contain the files' contents (not just the list of files)? Yes, in both modes. */
export const backupIncludesFiles = () => true;

/**
 * Can a backup be imported here? { ok, reason }. Server mode: no. The shared workspace on the server is restored
 * by its administrator from the server's data folder. Check this before asking anyone to confirm an import.
 */
export function canImportBackup() {
  if (isServerMode()) return { ok: false, reason: 'Importing a backup into the shared workspace on the server isn’t available here. Ask your administrator to restore the server’s data folder instead.' };
  return { ok: true, reason: '' };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/** Server mode: the blob keys (file and older versions) the server stores for the items in `state`, with their sizes. */
function serverKeys(state) {
  const out = [];
  for (const it of Object.values(state.items || {})) {
    for (const key of Object.keys(it._bytes || {})) {
      const no = Number(String(key).split('@v')[1]);
      out.push({ key, size: (no ? it.versions?.find((v) => v.no === no)?.size : it.size) || 0 });
    }
  }
  return out;
}

/** How many bytes of files a backup of `state` would hold (server mode; browser mode counts as it goes). */
export function backupSizeEstimate(state) {
  return isServerMode() ? serverKeys(state).reduce((n, k) => n + k.size, 0) : null;
}

/**
 * Every stored blob that still belongs to an item: [[key, Blob], ...].
 * Server mode: downloaded one by one from the server (only what the signed-in person can see).
 */
async function collectBlobs(state, onProgress) {
  if (isServerMode()) {
    const keys = serverKeys(state);
    const total = keys.reduce((n, k) => n + k.size, 0);
    if (total > BACKUP_MAX_BYTES) throw new BackupError(`The files add up to ${formatSize(total)}, more than this browser can put in one backup (${formatSize(BACKUP_MAX_BYTES)}). Ask your administrator for a backup of the server’s data folder.`);
    const out = [];
    for (let i = 0; i < keys.length; i++) {
      onProgress({ phase: 'download', done: i, total: keys.length });
      const here = blobRegistry.peek(keys[i].key)?.blob;
      const blob = here || await fileStore.get(keys[i].key); // eslint-disable-line no-await-in-loop
      if (!blob) throw new BackupError('A file couldn’t be downloaded from the server, so the backup would be incomplete. Try again.');
      out.push([keys[i].key, blob]);
    }
    onProgress({ phase: 'download', done: keys.length, total: keys.length });
    return out;
  }
  // Wait (briefly) for saved bytes to load at start-up so nothing is missed.
  await Promise.race([blobsReady, new Promise((r) => setTimeout(r, 5000))]);
  const all = new Map(await fileStore.loadAll());
  for (const [k, v] of blobRegistry) if (!all.has(k) && v?.blob) all.set(k, v.blob);
  const list = [...all].filter(([k]) => state.items[String(k).split('@')[0]]);
  const total = list.reduce((n, [, b]) => n + (b?.size || 0), 0);
  if (total > BACKUP_MAX_BYTES) throw new BackupError(`The files add up to ${formatSize(total)}, more than this browser can put in one backup (${formatSize(BACKUP_MAX_BYTES)}).`);
  return list;
}

/**
 * Build the backup zip. onProgress({ phase: 'contents' | 'download' | 'files' | 'zip', done, total }) is called as it goes
 * ('download': server mode, files coming from the server). Returns { blob, filename, manifest }.
 * Throws BackupError (a message for people) when it can't be made.
 */
export async function buildBackup(state0, onProgress = () => {}) {
  // Large files come without their contents (they're fetched when opened): fetch them now, or the backup would miss them.
  let state = state0;
  const lazy = Object.values(state0.items || {}).filter(needsContent);
  if (lazy.length) {
    const items = { ...state0.items };
    for (let i = 0; i < lazy.length; i++) {
      onProgress({ phase: 'contents', done: i, total: lazy.length });
      items[lazy[i].id] = await withContent(lazy[i]); // eslint-disable-line no-await-in-loop
    }
    state = { ...state0, items };
  }
  const blobs = await collectBlobs(state, onProgress);
  const entries = [];
  const files = {};
  let fileBytes = 0;
  onProgress({ phase: 'files', done: 0, total: blobs.length });
  for (let i = 0; i < blobs.length; i++) {
    const [key, blob] = blobs[i];
    entries.push({ path: FILES_DIR + encodeURIComponent(key), data: new Uint8Array(await blob.arrayBuffer()) });
    files[key] = { type: blob.type || '', size: blob.size };
    fileBytes += blob.size;
    onProgress({ phase: 'files', done: i + 1, total: blobs.length });
    if (i % 10 === 9) await tick();
  }
  const portable = portableState(state);
  const manifest = {
    app: BACKUP_APP,
    appName: document.title || 'WorkDrive',
    format: BACKUP_FORMAT,
    exportedAt: Date.now(),
    seedVersion: state.seedVersion,
    counts: { items: Object.keys(state.items).length, files: blobs.length, fileBytes },
    files,
  };
  onProgress({ phase: 'zip', done: 0, total: 1 });
  await tick();
  const blob = makeZip([
    { path: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
    { path: 'state.json', data: JSON.stringify(portable) },
    ...entries,
  ]);
  onProgress({ phase: 'zip', done: 1, total: 1 });
  const d = new Date(manifest.exportedAt);
  const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { blob, filename: `workspace-backup-${stamp}.zip`, manifest };
}


const parseJson = (entry, what) => {
  try { return JSON.parse(new TextDecoder().decode(entry.data)); } catch { throw new BackupError(`The backup’s ${what} is damaged and can’t be read.`); }
};

/**
 * Read and validate a backup zip. Returns { manifest, state, files: [[key, Blob], ...] }.
 * Throws BackupError with a message fit for people.
 */
export async function readBackup(file) {
  if (!file) throw new BackupError('Choose a backup file.');
  let entries;
  try {
    entries = await readZip(file, { maxEntries: 60000, maxBytes: 2 * 1024 * 1024 * 1024 });
  } catch (e) {
    if (e instanceof ZipError) throw new BackupError(/not a valid ZIP/.test(e.message) ? 'This file isn’t a .zip backup.' : e.message);
    throw new BackupError('The file couldn’t be read. It may be too large for this browser.');
  }
  const byPath = new Map(entries.filter((e) => !e.dir).map((e) => [e.path, e]));
  const m = byPath.get('manifest.json');
  if (!m) throw new BackupError('This .zip isn’t a workspace backup (manifest.json is missing).');
  const manifest = parseJson(m, 'manifest');
  if (manifest?.app !== BACKUP_APP) throw new BackupError('This .zip was not exported from this app, so it can’t be imported.');
  if (typeof manifest.format !== 'number' || manifest.format > BACKUP_FORMAT) throw new BackupError('This backup was made by a newer version of the app. Update the app, then try again.');
  const s = byPath.get('state.json');
  if (!s) throw new BackupError('The backup is incomplete (state.json is missing).');
  const state = parseJson(s, 'workspace data');
  if (state?.version !== 1 || !state.items || typeof state.items !== 'object' || !Array.isArray(state.users)) throw new BackupError('The backup’s workspace data isn’t in a format this app understands.');
  if ((state.seedVersion || 1) > SEED_VERSION) throw new BackupError('This backup was made by a newer version of the app. Update the app, then try again.');
  const meta = manifest.files || {};
  const files = [];
  for (const [path, e] of byPath) {
    if (!path.startsWith(FILES_DIR)) continue;
    let key;
    try { key = decodeURIComponent(path.slice(FILES_DIR.length)); } catch { continue; }
    if (!key || key.includes('/')) continue;
    files.push([key, new Blob([e.data], { type: meta[key]?.type || '' })]);
  }
  const expected = manifest.counts?.files;
  if (typeof expected === 'number' && files.length < expected) throw new BackupError(`The backup is incomplete: ${expected - files.length} of ${expected} files are missing.`);
  return { manifest, state, files };
}

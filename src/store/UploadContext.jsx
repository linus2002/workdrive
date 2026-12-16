import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useDrive, registerBlob, registerUploadedBlob, discardUploadedBlob, INLINE_TEXT_MAX } from './DriveStore';
import { isServerMode, bootInfo, fileStore } from '../data/storage';
import { uploadBlob, watchUpload, cancelUpload } from '../data/storage/uploads';
import { useUI } from './UIContext';
import { uid, splitName, formatSize } from '../utils/format';
import { getFileType } from '../utils/fileTypes';
import { quotaError, spaceLabel, isTrashedDeep } from './selectors';
import { t as tr } from '../i18n/core.js';

export const MAX_FILE_SIZE = 250 * 1024 * 1024; // per-file upload limit in the browser-only demo (IndexedDB)
/** Largest file allowed: the server's limit in server mode, otherwise the demo's. */
export const maxFileSize = () => (isServerMode() ? (bootInfo().maxUploadMb || 1024) * 1024 * 1024 : MAX_FILE_SIZE);
// File bytes are kept in IndexedDB; only short text is also kept inline (see INLINE_TEXT_MAX).

/**
 * What "Cancel all" stops: every upload still waiting or on its way, including one whose bytes have arrived but
 * that hasn't been added to the folder yet (it still shows as uploading, so it must not appear afterwards). Uploads
 * that already finished are saved files and stay. statusOf: { entryId: status }; batchOf: { entryId: batchId }.
 * Returns { ids: entries to cancel, kept: finished files of the same uploads, which stay }.
 */
export function cancelAllPlan(statusOf, batchOf = {}) {
  const ids = Object.keys(statusOf).filter((id) => statusOf[id] === 'uploading' || statusOf[id] === 'queued');
  const batches = new Set(ids.map((id) => batchOf[id]).filter(Boolean));
  const kept = Object.keys(statusOf).filter((id) => (statusOf[id] === 'done' || statusOf[id] === 'saving') && batches.has(batchOf[id])).length;
  return { ids, kept };
}

/** The message after "Cancel all": what was stopped, and (truthfully) that files already uploaded were kept. */
export function cancelAllMessage(cancelled, kept) {
  const stopped = tr('{n, plural, one {Cancelled # upload.} other {Cancelled # uploads.}}', { n: cancelled });
  return kept ? `${stopped} ${tr('{n, plural, one {# file had already finished uploading and was kept.} other {# files had already finished uploading and were kept.}}', { n: kept })}` : stopped;
}

const UploadCtx = createContext(null);
// The actions alone (they never change) and whether anything is on its way: most of the app only needs these, so
// it doesn't render again on every progress tick of the queue.
const UploadActionsCtx = createContext(null);
const UploadBusyCtx = createContext(false);

/** Files sent at the same time; the rest wait their turn. */
export const MAX_PARALLEL_UPLOADS = 4;
/**
 * Files whose bytes have arrived are added to the workspace together: at most this long after the first of them
 * while more are on their way, at once when the last one is in (one change for many small files, instead of the
 * whole file list drawn and sent again per file).
 */
const CREATE_BATCH_MS = 1000;
const FINAL = new Set(['done', 'error', 'cancelled']);

/**
 * What the upload panel says when the server refused to add an uploaded file: its reason, in the person's language
 * when it is one the app knows (the server's reasons are English sentences used as translation keys).
 */
export function uploadRefusedMessage(reason) {
  const r = String(reason || '').trim();
  return r ? tr('Not saved: {reason}', { reason: tr(r) }) : tr('The server didn’t accept this file');
}

const readAs = (file, kind) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(r.result);
  r.onerror = () => reject(r.error);
  if (kind === 'text') r.readAsText(file); else r.readAsDataURL(file);
});

/** Read what an uploaded File needs to preview after reload: text content, small images/PDFs as data URLs. */
export async function readUploadExtras(file) {
  const [, ext] = splitName(file.name);
  const cat = getFileType(ext).category;
  const out = { ext };
  try {
    if (cat === 'text' && file.size <= INLINE_TEXT_MAX) out.content = await readAs(file, 'text');
  } catch { /* fall back to blob only */ }
  return out;
}

/**
 * An upload whose file was just added (created: { id, name }): "Saving…" until the server has the file (api.whenItemSaved),
 * then done and logged (log()). When the server refuses it, the entry fails with the server's reason, nothing is
 * logged and the uploaded bytes are deleted (discard(id)); it can be tried again (as a new upload) unless the folder
 * is gone (gone()). patch(entryId, fields) updates the entry. Resolves true when saved.
 */
export function confirmUpload(api, entry, created, { patch, log = () => {}, discard = () => {}, gone = () => false }) {
  patch(entry.id, { status: 'saving', progress: 100, itemId: created.id, finalName: created.name, note: null });
  let why = '';
  return api.whenItemSaved(created.id, (reason) => { why = reason; }).then((ok) => {
    if (ok) {
      log();
      patch(entry.id, { status: 'done' });
      return true;
    }
    discard(created.id);
    patch(entry.id, { status: 'error', progress: 0, itemId: null, fileId: null, error: uploadRefusedMessage(why), retryable: !gone() });
    return false;
  });
}

/** Is this destination folder gone (deleted, in Trash, or not a folder)? Uploads and new items must not go there. */
export function destinationGone(state, parentId) {
  if (!parentId) return false;
  const p = state.items[parentId];
  return !p || p.type !== 'folder' || isTrashedDeep(state.items, parentId);
}

/**
 * Existing, non-trashed children by folder (or space top level) and lower-case name, from one pass over the
 * workspace: picking many files looks each one up instead of scanning every item per file.
 */
function childIndex(state) {
  const m = new Map();
  for (const i of Object.values(state.items)) {
    if (i.trashed) continue;
    const k = `${i.parentId ? `p:${i.parentId}` : `s:${i.space}`}|${String(i.name).toLowerCase()}`;
    if (!m.has(k)) m.set(k, i);
  }
  return (name, parentId, space) => m.get(`${parentId ? `p:${parentId}` : `s:${space}`}|${name.toLowerCase()}`) || null;
}

/**
 * Files whose name already exists where they would land. Folder uploads merge into same-named folders,
 * so only files inside folders that already exist can clash.
 * Returns [{ index, name, path, existingId, canReplace, reason }].
 */
export function findUploadConflicts(state, files, parentId, space) {
  const out = [];
  let index0 = null;
  const childNamed = (s, name, pid, sp) => (index0 ||= childIndex(s))(name, pid, sp);
  [...files].forEach((file, index) => {
    const rel = file.webkitRelativePath || file.relativePath || '';
    const segs = rel.includes('/') ? rel.split('/').slice(0, -1) : [];
    let pid = parentId;
    for (const seg of segs) {
      const f = childNamed(state, seg, pid, space);
      if (!f || f.type !== 'folder') return; // folder will be created fresh: nothing to clash with
      pid = f.id;
    }
    const existing = childNamed(state, file.name, pid, space);
    if (!existing) return;
    const lockedOther = existing.lock && existing.lock.by !== state.meId;
    const canReplace = existing.type === 'file' && !lockedOther;
    out.push({
      index, name: file.name, path: rel || file.name, existingId: existing.id, canReplace,
      reason: existing.type !== 'file' ? tr('A folder with this name exists') : lockedOther ? tr('Locked by another user') : null,
    });
  });
  return out;
}

/**
 * Bytes an upload adds to its space's usage, for the quota check. A replacement only adds the difference in size,
 * as the server and uploadVersion count it: replacing a 300 MB file with 310 MB needs 10 MB free, not 310.
 */
export function uploadGrowth(state, file, replaceId) {
  return replaceId ? Math.max(0, file.size - (state.items[replaceId]?.size || 0)) : file.size;
}

export function UploadProvider({ children }) {
  const { api, state } = useDrive();
  const { toast, openDialog } = useUI();
  const [queue, setQueue] = useState([]);
  const [panelOpen, setPanelOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const timers = useRef({});
  const starts = useRef({}); // entries waiting for their turn: id -> true
  const waiting = useRef([]); // entries waiting for a free slot, in order
  const active = useRef(new Set()); // ids of entries being sent (at most MAX_PARALLEL_UPLOADS)
  const runRef = useRef(null);
  const statusOf = useRef({}); // entry id -> current status, readable from timers without stale closures
  const toCreate = useRef([]); // uploaded files waiting to be added to the workspace (see createSoon)
  const createTimer = useRef(null);
  // Several files uploaded together get one activity entry for the batch (not one per file).
  const batches = useRef({}); // batch id -> { pending: Set(entry ids), done, parentId, space }
  const batchOf = useRef({});
  // Folders a folder upload created, per upload: removed again if they're still empty once the uploads are
  // dismissed (cancelled or failed), so a cancelled folder upload leaves nothing behind.
  const folderSets = useRef([]); // [{ folders: [ids, outermost first], entries: [entry ids] }] // entry id -> batch id
  const stateRef = useRef(state);
  stateRef.current = state;
  const queueRef = useRef(queue);
  queueRef.current = queue;

  /** An entry of a batch finished (ok or not): when the batch is complete, log it once. */
  const settleBatch = (id, ok) => {
    const bid = batchOf.current[id];
    const b = bid && batches.current[bid];
    if (!b || !b.pending.has(id)) return;
    b.pending.delete(id);
    if (ok) b.done++;
    if (b.pending.size) return;
    delete batches.current[bid];
    if (!b.done) return;
    const s = stateRef.current;
    const where = b.parentId ? s.items[b.parentId]?.name || '' : spaceLabel(s, b.space);
    api.logEvent('Files uploaded', `${b.done} file${b.done === 1 ? '' : 's'}`, where ? `into "${where}"` : '', { teamId: b.space?.startsWith('t') ? b.space : undefined, ...(b.parentId ? { itemId: b.parentId } : {}) });
  };
  /** Created files of an open batch aren't logged one by one (settleBatch logs the batch). */
  const inBatch = (id) => !!batches.current[batchOf.current[id]]?.pending.has(id);

  const patch = (id, p) => {
    if (p.status) {
      statusOf.current[id] = p.status;
      if (FINAL.has(p.status)) settleBatch(id, p.status === 'done');
    }
    // Only the changed entry gets a new object (the others keep theirs, so their rows don't re-render), and a
    // progress tick that changes nothing (same percent) doesn't update the queue at all.
    setQueue((q) => {
      const i = q.findIndex((x) => x.id === id);
      if (i < 0) return q;
      const cur = q[i];
      if (Object.keys(p).every((k) => cur[k] === p[k])) return q;
      const next = q.slice();
      next[i] = { ...cur, ...p };
      return next;
    });
  };

  /** Start waiting entries while there are free slots. */
  const pump = () => {
    while (active.current.size < MAX_PARALLEL_UPLOADS && waiting.current.length) {
      const e = waiting.current.shift();
      delete starts.current[e.id];
      if (statusOf.current[e.id] === 'cancelled' && !e.retrying) continue;
      active.current.add(e.id);
      runRef.current(e);
    }
  };
  /** A slot is free again (the entry finished, failed or was cancelled). */
  const release = (id) => {
    if (!active.current.delete(id)) return;
    pump();
    // Nothing else on its way: the files waiting to be added needn't wait for more.
    if (!active.current.size && toCreate.current.length) { clearTimeout(createTimer.current); createTimer.current = setTimeout(flushCreates, 0); }
  };
  const enqueue = (list) => {
    for (const e of list) { starts.current[e.id] = true; waiting.current.push(e); }
    pump();
  };

  // Leaving the page cancels uploads still on their way: ask first.
  const busy = queue.some((x) => x.status === 'uploading' || x.status === 'queued');
  useEffect(() => {
    if (!busy) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [busy]);

  const finish = useCallback(async (entry) => {
    const { file, parentId, space } = entry;
    if (statusOf.current[entry.id] !== 'uploading') return; // cancelled meanwhile
    const extras = await readUploadExtras(file);
    if (statusOf.current[entry.id] !== 'uploading') return;
    if (entry.replaceId) {
      // "Replace" keeps the existing file (comments, shares, labels) and stores the upload as its new version.
      const target = stateRef.current.items[entry.replaceId];
      const ok = target && !target.trashed && api.uploadVersion(entry.replaceId, file, { content: extras.content ?? null, dataUrl: extras.dataUrl ?? null }, 'Replaced by upload');
      if (ok) patch(entry.id, { status: 'done', progress: 100, itemId: entry.replaceId, finalName: `${target.name} · new version` });
      else patch(entry.id, { status: 'error', progress: 0, error: tr('Could not replace (locked, removed, or not enough storage)'), retryable: true });
      return;
    }
    const opts = { name: file.name, size: file.size, parentId, space, mime: file.type, uploaded: true, silent: true, ...extras };
    const created = api.createFile(opts);
    registerBlob(created.id, file);
    confirmCreated(entry, created);
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps -- patch only uses refs and setters

  /**
   * A file just added for an upload: "Saving…" until the server has it, then done (and logged: one entry for the
   * batch, see settleBatch, or "File uploaded" for a single file). When the server refuses it (no space, the folder
   * went to Trash, access removed) the entry fails with the server's reason, nothing is logged, and the uploaded
   * bytes are deleted. In the browser-only demo it is done straight away.
   */
  const confirmCreated = (entry, created) => confirmUpload(api, entry, created, {
    patch,
    // A single file gets its own entry; a batch's files are logged together (settleBatch).
    log: () => {
      if (inBatch(entry.id)) return;
      const team = entry.space?.startsWith('t') ? entry.space : undefined;
      api.logEvent('File uploaded', created.name, team ? 'Team folder' : '', { teamId: team });
    },
    discard: (id) => { if (isServerMode()) discardUploadedBlob(id); },
    gone: () => destinationGone(stateRef.current, entry.parentId),
  });

  /**
   * Uploaded files waiting to be added to the workspace: added together in one change (api.createFiles) shortly
   * after the first arrives. An entry cancelled meanwhile isn't added (its bytes are cleared by the server later,
   * as for any upload whose file never arrived).
   */
  const flushCreates = () => {
    clearTimeout(createTimer.current);
    createTimer.current = null;
    const list = toCreate.current.filter(({ entry }) => statusOf.current[entry.id] === 'uploading');
    toCreate.current = [];
    if (!list.length) return;
    // Logged once the server has them (confirmCreated), never for a file it refused.
    const created = api.createFiles(list.map(({ opts }) => ({ ...opts, silent: true })));
    list.forEach(({ entry }, i) => {
      registerUploadedBlob(created[i].id, entry.file);
      confirmCreated(entry, created[i]);
    });
  };
  const createSoon = (entry, opts) => {
    toCreate.current.push({ entry, opts });
    if (!createTimer.current) createTimer.current = setTimeout(flushCreates, CREATE_BATCH_MS);
  };
  useEffect(() => () => clearTimeout(createTimer.current), []);

  /**
   * Server mode: send the bytes for real (resumable, in pieces) and show their actual progress. A new file is
   * created only once its bytes are on the server, so nobody opens a file whose contents are still on the way.
   */
  const runServer = useCallback(async (entry) => {
    // A replacement goes to a temporary slot of the file first (moved into place only once it has all arrived).
    const key = entry.replaceId ? (entry.stageKey || `${entry.replaceId}@v${900000 + Math.floor(Math.random() * 99999)}`) : (entry.fileId || uid('f'));
    patch(entry.id, { status: 'uploading', progress: 0, ...(entry.replaceId ? { stageKey: key } : { fileId: key }), note: null });
    timers.current[entry.id] = { server: key };
    const live = () => statusOf.current[entry.id] === 'uploading';
    const stop = watchUpload(key, (p) => {
      if (!live() || p.state === 'error') return;
      patch(entry.id, { progress: Math.min(99, Math.round((p.loaded / Math.max(1, p.total)) * 100)), note: p.state === 'retrying' ? tr('Connection lost. Retrying…') : null });
    });
    try {
      if (entry.replaceId) {
        await uploadBlob(key, entry.file);
        if (!live()) return;
        const extras = await readUploadExtras(entry.file);
        if (!live()) return;
        const target = stateRef.current.items[entry.replaceId];
        const ok = target && !target.trashed && api.uploadVersion(entry.replaceId, entry.file, { content: extras.content ?? null, dataUrl: extras.dataUrl ?? null, staged: key }, 'Replaced by upload');
        if (!ok) { patch(entry.id, { status: 'error', progress: 0, error: tr('Could not replace (locked, removed, or not enough storage)'), retryable: true }); return; }
        await fileStore.settled(entry.replaceId);
        if (live()) patch(entry.id, { status: 'done', progress: 100, itemId: entry.replaceId, finalName: `${target.name} · ${tr('new version')}`, note: null });
        return;
      }
      await uploadBlob(key, entry.file);
      if (!live()) return;
      const extras = await readUploadExtras(entry.file);
      if (!live()) return;
      // Added with the others that arrive about now (see createSoon); its slot is free for the next file already.
      createSoon(entry, { id: key, name: entry.file.name, size: entry.file.size, parentId: entry.parentId, space: entry.space, mime: entry.file.type, uploaded: true, ...extras });
    } catch (e) {
      if (live()) patch(entry.id, { status: 'error', progress: 0, error: e?.message || tr('Upload failed'), retryable: (e?.status || 0) !== 413 && (e?.status || 0) !== 403, note: null });
    } finally {
      stop();
      delete timers.current[entry.id];
    }
  }, [api]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = useCallback((entry) => {
    delete starts.current[entry.id];
    if ((statusOf.current[entry.id] && !['queued', 'cancelled', 'error'].includes(statusOf.current[entry.id]))
      || (statusOf.current[entry.id] === 'cancelled' && !entry.retrying)) { release(entry.id); return; }
    if (isServerMode()) { runServer(entry).finally(() => release(entry.id)); return; }
    // Simulated network transfer: speed scales with size so progress is visible.
    const total = Math.max(600, Math.min(6000, entry.file.size / 40000));
    const start = Date.now();
    patch(entry.id, { status: 'uploading', progress: 0 });
    timers.current[entry.id] = setInterval(() => {
      const p = Math.min(99, Math.round(((Date.now() - start) / total) * 100));
      patch(entry.id, { progress: p });
      if (p >= 99) {
        clearInterval(timers.current[entry.id]);
        delete timers.current[entry.id];
        finish(entry).finally(() => release(entry.id));
      }
    }, 120);
  }, [finish, runServer]); // eslint-disable-line react-hooks/exhaustive-deps
  runRef.current = run;

  /**
   * files: File[] (may carry webkitRelativePath / relativePath for folder uploads, and `emptyDirs`).
   * When some names already exist in the destination, the duplicate dialog opens first; it calls back with
   * opts.decisions: { [fileIndex]: 'replace' | 'keep' | 'skip' }.
   */
  const upload = useCallback((files, parentId, space = 'my', opts = {}) => {
    const emptyDirs = files?.emptyDirs || [];
    if (!files?.length && !emptyDirs.length) return;
    if (destinationGone(stateRef.current, parentId)) { toast(tr('That folder was deleted or moved to Trash. Choose another folder.'), { type: 'error' }); return; }
    if (!opts.decisions) {
      const conflicts = findUploadConflicts(stateRef.current, files, parentId || null, space);
      if (conflicts.length) { openDialog('uploadConflicts', { files, parentId: parentId || null, space, conflicts }); return; }
    }
    // A batch's folders and files get one activity entry together (see settleBatch).
    const many = files.length + emptyDirs.length > 1;
    if (emptyDirs.length) api.ensureFolderPaths(emptyDirs.map((dir) => dir.split('/').filter(Boolean)), parentId || null, space, { silent: many });
    // Bytes this batch has already claimed, checked against My Folders or the team folder's quota.
    let claimed = 0;
    const entries = [];
    const created = [];
    // Every folder the files go in, made in one go (one change to the workspace however many there are).
    const picked = [...files].map((file, index) => ({ file, index })).filter(({ index }) => opts.decisions?.[index] !== 'skip');
    const dirOf = ({ file }) => { const rel = file.webkitRelativePath || file.relativePath; return rel && rel.includes('/') ? rel.split('/').slice(0, -1) : null; };
    const withDir = picked.filter((p) => dirOf(p));
    const leaves = withDir.length ? api.ensureFolderPaths(withDir.map(dirOf), parentId || null, space, { silent: many, created }) : [];
    const leafOf = new Map(withDir.map((p, i) => [p.index, leaves[i]]));
    for (const { file, index } of picked) {
      const decision = opts.decisions?.[index];
      const pid = leafOf.get(index) ?? (parentId || null);
      const replaceId = decision === 'replace' ? opts.replaceIds?.[index] : null;
      const grows = uploadGrowth(stateRef.current, file, replaceId);
      let error = null;
      if (file.size > maxFileSize()) error = tr('Exceeds {size} file limit', { size: formatSize(maxFileSize()) });
      else if (quotaError(stateRef.current, space, claimed + grows)) error = tr('Not enough storage space');
      else if (file.size === 0 && !file.type && !splitName(file.name)[1]) error = tr('Empty or unsupported item');
      if (!error) claimed += grows;
      entries.push({ id: uid('up'), file, name: file.name, size: file.size, parentId: pid, space, replaceId, status: error ? 'error' : 'queued', progress: 0, error, retryable: !error });
    }
    if (created.length) folderSets.current.push({ folders: created, entries: entries.map((e) => e.id) });
    if (!entries.length) {
      if (emptyDirs.length) toast(tr('{n, plural, one {Created # folder} other {Created # folders}}', { n: emptyDirs.length }), { type: 'success' });
      return;
    }
    setQueue((q) => [...entries, ...q.filter((x) => x.status !== 'done' || Date.now() - (x.doneAt || 0) < 1e9)]);
    setPanelOpen(true);
    setMinimized(false);
    entries.forEach((e) => { statusOf.current[e.id] = e.status; });
    const startable = entries.filter((e) => !e.error);
    if (startable.length > 1) {
      const bid = uid('ub');
      batches.current[bid] = { pending: new Set(startable.map((e) => e.id)), done: 0, parentId: parentId || null, space };
      startable.forEach((e) => { batchOf.current[e.id] = bid; });
    }
    enqueue(startable); // at most MAX_PARALLEL_UPLOADS at a time
    const ok = startable.length;
    const bad = entries.length - ok;
    if (bad && !ok) toast(tr('{n, plural, one {# file could not be uploaded} other {# files could not be uploaded}}', { n: bad }), { type: 'error' });
  }, [api, toast, openDialog]); // eslint-disable-line react-hooks/exhaustive-deps

  const cancel = useCallback((id) => {
    const server = timers.current[id]?.server;
    if (server) cancelUpload(server);
    clearInterval(timers.current[id]);
    delete timers.current[id];
    delete starts.current[id];
    waiting.current = waiting.current.filter((e) => e.id !== id);
    patch(id, { status: 'cancelled' });
    release(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Try a cancelled or failed upload again (not ones that are too big or over quota). */
  const retry = useCallback((id) => {
    const e = queueRef.current.find((x) => x.id === id);
    if (!e || (e.status === 'error' && !e.retryable)) return;
    patch(id, { error: null, status: 'queued' });
    enqueue([{ ...e, retrying: true }]);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- reads the queue through its ref, so it stays the same function

  /**
   * Cancel everything that hasn't finished, including files still waiting their turn and files whose bytes have
   * arrived but that are still waiting to be added (see cancelAllPlan). Files that finished stay; `announce` says so.
   */
  const cancelAll = useCallback(({ announce = false } = {}) => {
    const { ids, kept } = cancelAllPlan({ ...statusOf.current }, batchOf.current);
    ids.forEach(cancel);
    if (announce && ids.length) toast(cancelAllMessage(ids.length, kept), { type: 'info' });
  }, [cancel, toast]);

  /** Remove the folders a finished folder upload created that ended up empty (every file cancelled or failed). */
  const tidyFolders = () => {
    const keep = [];
    for (const set of folderSets.current) {
      if (set.entries.some((id) => !FINAL.has(statusOf.current[id]))) { keep.push(set); continue; }
      const items = stateRef.current.items;
      const gone = new Set();
      // Innermost first, so a folder whose only content was an empty subfolder goes too.
      const mine = new Set(set.folders);
      const kids = new Map(); // folder of this upload -> its contents that aren't in Trash (one pass, not one per folder)
      for (const i of Object.values(items)) if (mine.has(i.parentId) && !i.trashed) { if (!kids.has(i.parentId)) kids.set(i.parentId, []); kids.get(i.parentId).push(i.id); }
      for (const id of [...set.folders].reverse()) {
        const f = items[id];
        if (!f || f.trashed) continue;
        const busy = (kids.get(id) || []).some((k) => !gone.has(k));
        if (!busy) gone.add(id);
      }
      if (gone.size) api.deleteForever([...gone], { reason: 'upload cancelled' });
    }
    folderSets.current = keep;
  };

  const clearFinished = useCallback(() => {
    tidyFolders();
    setQueue((q) => q.filter((x) => x.status === 'uploading' || x.status === 'queued' || x.status === 'saving'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Hide the panel. Uploads in progress keep going (the caller confirms before cancelling them). */
  const closePanel = useCallback(({ cancel: stop = false } = {}) => {
    if (stop) cancelAll();
    const busy = Object.keys(timers.current).length + Object.keys(starts.current).length;
    if (!busy || stop) { tidyFolders(); setQueue([]); }
    setPanelOpen(false);
  }, [cancelAll]); // eslint-disable-line react-hooks/exhaustive-deps -- tidyFolders reads refs only

  const value = useMemo(() => ({ queue, upload, cancel, retry, cancelAll, clearFinished, panelOpen, closePanel, minimized, setMinimized }),
    [queue, upload, cancel, retry, cancelAll, clearFinished, panelOpen, closePanel, minimized]);
  const actions = useMemo(() => ({ upload, cancel, retry, cancelAll, clearFinished, closePanel, setMinimized }),
    [upload, cancel, retry, cancelAll, clearFinished, closePanel]);
  return (
    <UploadActionsCtx.Provider value={actions}>
      <UploadBusyCtx.Provider value={busy}>
        <UploadCtx.Provider value={value}>{children}</UploadCtx.Provider>
      </UploadBusyCtx.Provider>
    </UploadActionsCtx.Provider>
  );
}

/** The queue and the panel's state as well as the actions: renders again whenever any upload moves. */
export const useUploads = () => useContext(UploadCtx);
/** Only the actions (upload, cancel…): for components that start uploads but don't show their progress. */
export const useUploadActions = () => useContext(UploadActionsCtx);
/** Whether any upload is still waiting or on its way. */
export const useUploadsBusy = () => useContext(UploadBusyCtx);

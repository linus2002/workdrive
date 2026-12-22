import { useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ExternalLink, Eye, Download, PenLine, FolderInput, Copy, Share2, Link2, Star, StarOff, Info, Trash2,
  FolderPlus, RotateCcw, XCircle, UserMinus, FolderOpen, MessageSquare, History, Lock, Unlock,
  Tag, Palette, ListPlus, Pin, PinOff, Inbox, CornerUpRight, FileArchive, CheckSquare, BadgeCheck, ShieldAlert, GitCompare, PenTool,
} from 'lucide-react';
import { signWaitingForMe } from '../signatures/signing';
import { useDrive, blobRegistry, registerBlob, blobsReady, loadBlob, downloadUrl, canShareItem, canDeleteTree, withContent, isHiddenShared } from './DriveStore';
import { isServerMode } from '../data/storage';
import { prepareServerZip } from './serverZip';
import { formatSize } from '../utils/format';
import { linkPath } from '../utils/sharing';
import { useUI } from './UIContext';
import { accessOf, ancestors, canEdit, folderRoute, parentRoute, isTrashedDeep, lockedByOther, lockedInside, canForceUnlock, openCommentCount, isPinned, shortcutTarget, uniqueName, canCommentAccess, blocksPermanentDelete, canManage, canDownload, quotaError, shareActive, zipPlan, isGuestMe, inMyOwnFolders } from './selectors';
import { canUnshareItem } from '../sharing/canShare';
import { getFileType, MIME, genThumb } from '../utils/fileTypes';
import { makeZip, makePdf, makeXlsx, svgToRaster, svgToRasterNatural, dataUrlToBlob, saveBlob } from '../utils/exporters';
import { sampleSheet, sampleText, sampleSlides, sampleArchive } from '../utils/sampleContent';
import { readZip, safeZipPath, ZipError } from '../utils/zip';
import { readUploadExtras } from './UploadContext';
import { useT } from '../i18n';
import { featureAvailable } from '../components/common/availability';

/** Browser-only mode: a folder (or selection) .zip is put together in memory, refused above this size. */
export const ZIP_MAX_BYTES = 500 * 1024 * 1024;

/** Start a browser download of a server address (streamed to disk by the browser, not held in memory). */
function downloadFromUrl(url) {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** Activity entry ids for a download of several items (the details panel matches on these, not on names). */
const zipIds = (list) => ({ itemIds: list.map((i) => i.id), ...(list.length === 1 ? { itemId: list[0].id } : {}) });

/** Items you may delete permanently: yours to delete, not on legal hold, nothing inside checked out by someone else. */
export function permanentlyDeletable(state, items) {
  return items.filter((i) => canDeleteTree(state, i.id) && !blocksPermanentDelete(state, i.id) && !lockedInside(state, i.id));
}

/** All of these were shared with you directly (others' items in Shared with Me): you remove them, not trash them. */
export function sharedWithMeAll(state, items) {
  return items.length > 0 && items.every((i) => i.ownerId !== state.meId && i.space === 'user' && (i.sharedWith || []).some((x) => x.userId === state.meId && shareActive(x)));
}

/** The confirmation before taking items out of Shared with Me: what happens differs on a server (they stay shared). */
export function removeSharedConfirm(t, items, server) {
  const one = items.length === 1;
  return {
    title: one ? t('Remove “{name}” from Shared with Me?', { name: items[0].name }) : t('Remove {n} items from Shared with Me?', { n: items.length }),
    message: server
      ? (one ? t('It stays shared with you: you can still open it, and you can add it back from “Hidden” on the Shared with Me page.') : t('They stay shared with you: you can still open them, and you can add them back from “Hidden” on the Shared with Me page.'))
      : (one ? t('You’ll lose access to it. Only its owner can share it with you again.') : t('You’ll lose access to them. Only their owners can share them with you again.')),
    confirmLabel: t('Remove'),
  };
}

/** The folder page open now (/folders/:id or /team-folders/:team/:id), if any. */
const currentFolderId = () => window.location.pathname.match(/^\/(?:folders|team-folders\/[^/]+)\/([^/]+)\/?$/)?.[1] || null;

// Time of the last folder open, shared by every list/grid so a double-click can't chain into a second folder.
const FOLDER_OPEN_GUARD_MS = 500;
let lastFolderOpen = 0;

/** Produce a Blob for a file item: original bytes when available, otherwise a generated sample. */
export async function fileBlob(item0) {
  // A large file's contents come on request: load them first (a download made without them would be empty).
  const item = await withContent(item0);
  let reg = blobRegistry.get(item.id);
  if (!reg && !item.dataUrl) {
    // Right after a page load the saved bytes may still be coming out of IndexedDB.
    await Promise.race([blobsReady, new Promise((r) => setTimeout(r, 5000))]);
    reg = blobRegistry.get(item.id);
  }
  if (reg?.blob) return reg.blob;
  if (reg) { const full = await loadBlob(item.id); if (full?.blob) return full.blob; } // server mode: download the bytes now
  // A real upload whose bytes are missing must not be replaced by an invented sample (e.g. for signing).
  if (item.mime && !item.dataUrl && !item.content && !item.html && !item.book && !item.deck && !item.sheet && !item.slides) {
    throw new Error('The contents of this file aren’t available in this browser.');
  }
  if (item.dataUrl) {
    // Sample "photos" are stored as SVG; hand out a real PNG/JPEG when the file is named that way.
    if (item.dataUrl.startsWith('data:image/svg') && item.ext !== 'svg') return svgToRasterNatural(item.dataUrl, item.ext === 'png' ? 'image/png' : 'image/jpeg');
    return dataUrlToBlob(item.dataUrl);
  }
  const cat = getFileType(item.ext).category;
  const mime = MIME[item.ext] || 'application/octet-stream';
  if (cat === 'text') return new Blob([item.content ?? ''], { type: mime });
  if (cat === 'pdf') return makePdf(item.name.replace(/\.pdf$/i, ''), sampleText(item));
  if (item.ext === 'pptx') {
    // With the editor's picture renderers, so SmartArt, charts and Slide Zoom download as they look (as File → Download).
    const [dm, rm] = await Promise.all([import('../slides/deck'), import('../slides/render.jsx')]);
    const deck = item.deck || dm.deckFromSlides(sampleSlides(item));
    return dm.deckToPptx(deck, rm.pptxOptions(deck));
  }
  if (item.ext === 'docx') {
    // Never-edited samples too get a real Word file (styles, headings, real bullet numbering), not plain lines.
    const rt = await import('../editor/richText');
    return rt.htmlToDocx(rt.docHtmlOf(item, sampleText(item)), { title: item.name.replace(/\.[^.]+$/, '') });
  }
  if (item.ext === 'xlsx') return item.book ? (await import('../sheet/workbook')).bookToXlsx(item.book) : makeXlsx(sampleSheet(item));
  if (item.ext === 'csv') {
    const wb = await import('../sheet/workbook');
    return new Blob([`\uFEFF${wb.toCsv(item.book ? wb.csvValuesOf(wb.normalizeBook(item.book), 0) : sampleSheet(item))}`], { type: mime });
  }
  if (cat === 'image') {
    const svg = genThumb(item.thumb?.replace('gen:', '') || 1);
    if (item.ext === 'svg') return dataUrlToBlob(svg);
    return svgToRaster(svg, item.ext === 'png' ? 'image/png' : 'image/jpeg');
  }
  if (cat === 'archive') {
    // A real ZIP whose contents match the listing the archive viewer shows for sample files.
    const entries = await Promise.all(sampleArchive(item).map(async (e) => ({ path: e.name, data: await sampleEntryData(e.name, item) })));
    return makeZip(entries);
  }
  return null; // no faithful sample possible (legacy office, video, slides)
}

async function sampleEntryData(path, item) {
  const ext = path.split('.').pop().toLowerCase();
  const n = [...path].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 14, 0) + 1;
  if (ext === 'svg') return decodeURIComponent(genThumb(n).split(',')[1]);
  if (ext === 'png') return new Uint8Array(await (await svgToRaster(genThumb(n), 'image/png', 512, 512)).arrayBuffer());
  if (ext === 'pdf') return new Uint8Array(await makePdf(path.split('/').pop().replace(/\.pdf$/i, ''), `Usage guide from ${item.name}.\n\nThis document was packaged in a sample archive.`).arrayBuffer());
  return `${item.name.replace(/\.[^.]+$/, '')}\n\nSample archive contents. Extract the archive to get these files as separate items.\n`;
}

/** Placeholder text for types we cannot synthesize, so download still yields a useful file. */
function placeholderBlob(item) {
  const extra = getFileType(item.ext).category === 'presentation'
    ? '\n\nSlides:\n' + sampleSlides(item).map((s, i) => `${i + 1}. ${s.title} — ${s.body.replace(/\n/g, ' ')}`).join('\n')
    : '';
  return new Blob([`${item.name}\n\nThis is a sample file in the prototype. Upload a real file to download its original contents.${extra}\n`], { type: 'text/plain' });
}

export function useItemActions() {
  const { state, api } = useDrive();
  const ui = useUI();
  const navigate = useNavigate();
  const { toast, updateToast, openDialog, openPreview, setDetailsId, requestDetailsTab } = ui;
  const t = useT();
  const lockHolder = useCallback((item) => state.users.find((u) => u.id === item.lock?.by)?.name || t('another user'), [state.users, t]);

  const open = useCallback((item, siblings) => {
    if (!item) return;
    if (item.type === 'shortcut') {
      const target = shortcutTarget(state, item);
      if (!target) { toast(t('The original of "{name}" was deleted or you no longer have access', { name: item.name }), { type: 'error' }); return; }
      item = target; // eslint-disable-line no-param-reassign
      siblings = [target]; // eslint-disable-line no-param-reassign
    }
    if (item.type === 'folder') {
      if (isTrashedDeep(state.items, item.id)) {
        toast(t('"{name}" is in Trash. Restore it to open it.', { name: item.name }), {
          type: 'info',
          action: { label: t('Restore'), onClick: () => { api.restoreItems([item.id]); navigate(folderRoute(item)); } },
        });
        return;
      }
      const to = folderRoute(item);
      // A double-click fires several opens (click on the name, dblclick on the row), and the second click can land on
      // whatever is under the pointer in the folder that just opened. Only the first open counts, so Back works in one press.
      const now = Date.now();
      if (window.location.pathname.replace(/\/$/, '') === to || now - lastFolderOpen < FOLDER_OPEN_GUARD_MS) return;
      lastFolderOpen = now;
      navigate(to);
      return;
    }
    api.markOpened(item.id);
    openPreview(item.id, (siblings || []).filter((s) => s.type === 'file').map((s) => s.id));
  }, [api, navigate, openPreview, state, toast, t]);

  /** Go to the folder containing the item and highlight it there. */
  const showInFolder = useCallback((item) => {
    navigate(`${parentRoute(state, item)}?highlight=${item.id}`);
  }, [navigate, state]);

  const download = useCallback(async (items) => {
    // Shortcuts download what they point to; broken ones are skipped.
    const all = items.filter(Boolean).map((i) => (i.type === 'shortcut' ? shortcutTarget(state, i) : i)).filter(Boolean);
    if (!all.length) { toast(t('Nothing to download: the original item is no longer available'), { type: 'error' }); return; }
    const list = all.filter((i) => canDownload(state, i));
    if (!list.length) { toast(t('Your administrator doesn’t allow viewers to download files'), { type: 'error' }); return; }
    if (list.length < all.length) toast(t('{n, plural, one {# item} other {# items}} skipped: viewers can’t download them', { n: all.length - list.length }), { type: 'warning' });
    try {
      if (list.length === 1 && list[0].type === 'file') {
        const it = list[0];
        // Server mode: a file stored on the server downloads straight from there (any size, with the browser's own progress).
        const direct = !blobRegistry.peek(it.id) && downloadUrl(it.id);
        if (direct) {
          downloadFromUrl(direct);
          api.logEvent('File downloaded', it.name, '', { itemId: it.id });
          toast(t('Downloading "{name}"', { name: it.name }), { type: 'success' });
          return;
        }
        const blob = await fileBlob(it);
        api.logEvent('File downloaded', it.name, '', { itemId: it.id });
        if (blob) {
          saveBlob(blob, it.name);
          // An edited workbook may hold things the .xlsx can't carry: say so rather than drop them silently.
          const gaps = it.ext === 'xlsx' && it.book ? (await import('../sheet/workbook')).xlsxExportGaps(it.book) : [];
          if (gaps.length) toast(t('Downloading "{name}". Not included in the .xlsx: {list}.', { name: it.name, list: gaps.map((g) => t(g)).join(', ') }), { type: 'warning', duration: 9000 });
          else toast(t('Downloading "{name}"', { name: it.name }), { type: 'success' });
        }
        else { saveBlob(placeholderBlob(it), `${it.name}.txt`); toast(t('"{name}" is a sample file, so a text placeholder was downloaded', { name: it.name }), { type: 'info' }); }
        return;
      }
      // Folders or multiple items -> ZIP
      const s = api.get();
      const { files, empty } = zipPlan(s.items, list);
      const name = list.length === 1 ? `${list[0].name}.zip` : `WorkDrive-${list.length}-items.zip`;
      if (isServerMode()) {
        // The server streams it (any size); only files it doesn't store current bytes for are made and sent from here.
        const tid = toast(t('Preparing ZIP archive…'), { duration: 60000 });
        try {
          const url = await prepareServerZip({
            name, files, empty,
            blobOf: async (it) => (await fileBlob(it)) || placeholderBlob(it),
            onProgress: (done, total) => updateToast?.(tid, t('Preparing ZIP archive… {done} of {total} files', { done, total })),
          });
          downloadFromUrl(url);
        } finally { ui.dismissToast(tid); }
        api.logEvent('File downloaded', name, `${files.length + empty.length} file(s)`, zipIds(list));
        toast(t('Downloading {name}', { name }), { type: 'success' });
        return;
      }
      // Browser-only mode: built in this tab's memory, so there's a size limit.
      const total = files.reduce((n, f) => n + (f.it.size || 0), 0);
      if (total > ZIP_MAX_BYTES) {
        toast(t('This selection is {size}, too much to put in one .zip here (the limit is {max}). Download fewer files, or download big files on their own.', { size: formatSize(total), max: formatSize(ZIP_MAX_BYTES) }), { type: 'error', duration: 9000 });
        return;
      }
      const tid = toast(t('Preparing ZIP archive…'), { duration: 20000 });
      const entries = [];
      let done = 0;
      for (const f of files) {
        const blob = (await fileBlob(f.it)) || placeholderBlob(f.it); // eslint-disable-line no-await-in-loop
        entries.push({ path: f.path, data: new Uint8Array(await blob.arrayBuffer()) }); // eslint-disable-line no-await-in-loop
        done++;
        if (files.length > 1) updateToast?.(tid, t('Preparing ZIP archive… {done} of {total} files', { done, total: files.length }));
      }
      for (const path of empty) entries.push({ path, data: new Uint8Array() });
      saveBlob(makeZip(entries), name);
      ui.dismissToast(tid);
      api.logEvent('File downloaded', name, `${entries.length} file(s)`, zipIds(list));
      toast(t('Downloaded {name}', { name }), { type: 'success' });
    } catch (e) {
      // The server's own reasons (a file no longer shared, too large, out of space) say more than a generic failure.
      toast(e?.code === 'zip_limit' ? t('Too many files for one .zip (at most 65,534). Download fewer at a time.') : e?.message?.includes('aren’t available') ? t(e.message) : e?.status ? e.message : t('Download failed. Please try again.'), { type: 'error' });
    }
  }, [api, toast, updateToast, ui, state, t]);

  /** Unpack a .zip next to it, into a new folder named after the archive. */
  const extractZip = useCallback(async (item) => {
    const s0 = api.get();
    if (!canEdit(accessOf(s0, item.parentId ? s0.items[item.parentId] : item))) { toast(t("You can't add files to this folder"), { type: 'error' }); return; }
    const tid = toast(t('Extracting "{name}"…', { name: item.name }), { duration: 20000 });
    try {
      const blob = await fileBlob(item);
      const entries = await readZip(blob);
      const files = entries.filter((e) => !e.dir && safeZipPath(e.path));
      const dirs = entries.filter((e) => e.dir && safeZipPath(e.path));
      if (!files.length && !dirs.length) { ui.dismissToast(tid); toast(t('The archive is empty'), { type: 'info' }); return; }
      const qErr = quotaError(api.get(), item.space, files.reduce((n, e) => n + (e.data?.length || 0), 0));
      if (qErr) { ui.dismissToast(tid); toast(t('{error}. Free up space and try again.', { error: qErr }), { type: 'error' }); return; }
      // The store snapshot only refreshes on render, so work out the folder's final name now.
      const folderName = uniqueName(api.get(), item.name.replace(/\.zip$/i, '') || 'Extracted', item.parentId, item.space);
      const folderId = api.createFolder(folderName, item.parentId, item.space);
      const folder = { id: folderId, space: item.space, name: folderName };
      // Every folder in one change and every file in one more (like an upload), not one change of the whole
      // workspace per entry: a big archive would freeze the tab. One activity entry for the whole archive.
      const fileDirs = files.map((e) => safeZipPath(e.path).slice(0, -1));
      const paths = [...dirs.map((d) => safeZipPath(d.path)), ...fileDirs.filter((p) => p.length)];
      const leaves = paths.length ? api.ensureFolderPaths(paths, folderId, item.space, { silent: true }) : [];
      let leaf = dirs.length;
      const parentIds = fileDirs.map((p) => (p.length ? leaves[leaf++] : folderId));
      const blobs = [];
      const list = [];
      for (const [i, e] of files.entries()) {
        const name = safeZipPath(e.path).pop();
        const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
        const file = new File([e.data], name, { type: MIME[ext] || 'application/octet-stream', lastModified: e.date || Date.now() });
        blobs.push(file);
        list.push({ name, size: file.size, parentId: parentIds[i], space: item.space, mime: file.type, silent: true, ...(await readUploadExtras(file)) }); // eslint-disable-line no-await-in-loop
      }
      api.createFiles(list).forEach((created, i) => registerBlob(created.id, blobs[i]));
      api.logEvent('Archive extracted', item.name, `${files.length} file(s) into "${folder.name}"`, { itemId: item.id });
      ui.dismissToast(tid);
      toast(t('{n, plural, one {Extracted # file into "{name}"} other {Extracted # files into "{name}"}}', { n: files.length, name: folder.name }), { type: 'success', action: { label: t('Open'), onClick: () => navigate(folderRoute(folder)) } });
    } catch (err) {
      ui.dismissToast(tid);
      toast(err instanceof ZipError ? t(err.template, err.vars) : t('Could not extract this archive'), { type: 'error' });
    }
  }, [api, navigate, toast, ui, t]);

  const copyLink = useCallback(async (item) => {
    const s = api.get();
    const live = item.link?.enabled && !(item.link.expires && item.link.expires < Date.now());
    // Same rule as the server: only owners and managers can turn on a link (editors can't change sharing).
    const manage = canShareItem(s, item);
    let url; let msg; let action = null;
    if (live) {
      url = `${window.location.origin}${linkPath(item)}`;
      msg = t('Link copied to clipboard');
    } else {
      // No link yet: copy the in-app address, which works for everyone who already has access. Copying never
      // changes who can open the item; owners get a shortcut to Share to make a link for more people.
      url = item.type === 'folder' ? `${window.location.origin}${folderRoute(item)}` : `${window.location.origin}${parentRoute(s, item)}?preview=${item.id}`;
      msg = t('Copied. Only people who already have access can open it.');
      if (manage) action = { label: t('Share…'), onClick: () => openDialog('share', { id: item.id }) };
    }
    try {
      await navigator.clipboard.writeText(url);
      toast(msg, { type: 'success', action });
    } catch {
      toast(t('Link: {url}', { url }), { type: 'info', duration: 8000 });
    }
  }, [api, toast, t, openDialog]);

  const trash = useCallback((all) => {
    // A folder holding a file someone else has checked out can't be deleted either (the file would go with it).
    const locked = all.filter((i) => lockedInside(state, i.id));
    const denied = all.filter((i) => !locked.includes(i) && !canEdit(accessOf(state, i))); // the server's rule
    const items = all.filter((i) => !locked.includes(i) && !denied.includes(i));
    if (locked.length) {
      const one = locked[0];
      const file = lockedInside(state, one.id);
      toast(locked.length > 1 ? t('{n} locked items were skipped', { n: locked.length })
        : file.id === one.id ? t('"{name}" is locked by {user} and can\'t be deleted', { name: one.name, user: lockHolder(one) })
          : t('"{name}" contains "{file}", which {user} has checked out, so it can\'t be deleted', { name: one.name, file: file.name, user: lockHolder(file) }), { type: 'error' });
    }
    if (denied.length) toast(denied.length === 1 ? t('You can only view "{name}", so it can\'t be deleted', { name: denied[0].name }) : t('{n} view-only items were skipped', { n: denied.length }), { type: 'warning' });
    if (!items.length) return;
    const ids = items.map((i) => i.id);
    const doIt = () => {
      // Trashing the folder you're in (or one above it): go to the parent first instead of "Folder not found".
      const here = currentFolderId();
      // The topmost one being trashed (its parent stays).
      const gone = here && [...ancestors(state.items, here), state.items[here]].find((a) => a && ids.includes(a.id));
      if (gone) navigate(parentRoute(state, gone));
      api.trashItems(ids);
      setDetailsId((d) => (ids.includes(d) ? null : d));
      toast(ids.length === 1 ? t('"{name}" moved to Trash', { name: items[0].name }) : t('{n} items moved to Trash', { n: ids.length }), {
        type: 'success',
        action: { label: t('Undo'), onClick: () => api.restoreItems(ids) },
      });
    };
    if (state.settings.confirmDelete) {
      openDialog('confirm', {
        title: t('Move to Trash?'),
        message: `${ids.length === 1 ? t('"{name}" will be moved to Trash.', { name: items[0].name }) : t('{n} items will be moved to Trash.', { n: ids.length })} ${state.org.policies.trashRetentionDays
          ? t('{n, plural, one {You can restore it within {days} days.} other {You can restore them within {days} days.}}', { n: ids.length, days: state.org.policies.trashRetentionDays })
          : t('{n, plural, one {You can restore it from Trash at any time.} other {You can restore them from Trash at any time.}}', { n: ids.length })}`,
        confirmLabel: t('Move to Trash'), cancelLabel: t('Cancel'), danger: true, onConfirm: doIt,
      });
    } else doIt();
  }, [api, openDialog, setDetailsId, state, toast, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const restore = useCallback((items) => {
    const relocated = api.restoreItems(items.map((i) => i.id));
    const n = api.restoreItems.restored ?? items.length;
    if (!n) { toast(t('Nothing was restored: you can’t restore these items'), { type: 'error' }); return; }
    toast(items.length === 1 ? t('"{name}" restored', { name: items[0].name }) : t('{n} items restored', { n }), { type: 'success' });
    if (n < items.length) toast(t('{n, plural, one {# item stays in Trash: you can’t restore it} other {# items stay in Trash: you can’t restore them}}', { n: items.length - n }), { type: 'warning' });
    if (relocated) toast(t('{n, plural, one {# item went back to the top level because the original folder no longer exists} other {# items went back to the top level because the original folder no longer exists}}', { n: relocated }), { type: 'info' });
  }, [api, toast, t]);

  const deleteForever = useCallback((all) => {
    // Count only what really goes (the toolbar and the Delete key pass the whole selection): yours to delete,
    // not on legal hold, nothing inside checked out by someone else.
    const items = permanentlyDeletable(state, all);
    const kept = all.length - items.length;
    if (!items.length) {
      toast(all.length === 1 ? t('You can’t delete "{name}" permanently: only its owner can, and not while it’s on legal hold or checked out.', { name: all[0].name })
        : t('You can’t delete these items permanently: only their owners can, and not while they’re on legal hold or checked out.'), { type: 'warning', duration: 7000 });
      return;
    }
    const keptNote = kept ? ` ${t('{n, plural, one {# other selected item stays in Trash: you can’t delete it permanently.} other {# other selected items stay in Trash: you can’t delete them permanently.}}', { n: kept })}` : '';
    openDialog('confirm', {
      title: t('Delete permanently?'),
      message: (items.length === 1 ? t('"{name}" will be deleted forever. This action cannot be undone.', { name: items[0].name }) : t('{n} items will be deleted forever. This action cannot be undone.', { n: items.length })) + keptNote,
      confirmLabel: t('Delete forever'), cancelLabel: t('Cancel'), danger: true,
      onConfirm: () => {
        const { deleted, held, locked, denied } = api.deleteForever(items.map((i) => i.id));
        if (denied) toast(t('{n, plural, one {# item can only be deleted permanently by its owner, so it stays in Trash} other {# items can only be deleted permanently by their owners, so they stay in Trash}}', { n: denied }), { type: 'warning', duration: 6000 });
        if (deleted) toast(deleted === 1 ? t('Permanently deleted') : t('{n} items permanently deleted', { n: deleted }), { type: 'success' });
        if (locked) toast(t('{n, plural, one {# item contains a file someone else has checked out, so it wasn\'t deleted} other {# items contain files someone else has checked out, so they weren\'t deleted}}', { n: locked }), { type: 'warning', duration: 6000 });
        if (held) toast(t('{n, plural, one {# item is on legal hold and can\'t be permanently deleted} other {# items are on legal hold and can\'t be permanently deleted}}', { n: held }), { type: 'warning', duration: 6000 });
      },
    });
  }, [api, openDialog, state, toast, t]);

  /** Shared with Me: take items out of your list (only the owner can delete them). */
  const removeFromShared = useCallback((all) => {
    const server = isServerMode();
    // Already hidden ones (the page's "Hidden" list) stay as they are.
    const items = server ? all.filter((i) => !isHiddenShared(state, i.id)) : all;
    if (!items.length) return;
    const ids = items.map((i) => i.id);
    const doIt = () => {
      if (server) {
        // Only the owner can change who an item is shared with: hide it from your own Shared with Me instead.
        api.hideShared(ids, true);
        toast(items.length === 1 ? t('Removed "{name}" from Shared with Me', { name: items[0].name }) : t('Removed {n} items from Shared with Me', { n: items.length }), {
          type: 'success', duration: 8000, action: { label: t('Undo'), onClick: () => api.hideShared(ids, false) },
        });
        return;
      }
      const before = items.map((i) => ({ id: i.id, shares: i.sharedWith }));
      items.forEach((i) => api.removeMyAccess(i.id));
      toast(items.length === 1 ? t('Removed "{name}" from Shared with Me. You no longer have access.', { name: items[0].name }) : t('Removed {n} items. You no longer have access.', { n: items.length }), {
        // Put back only your own entry (the owner may have changed other people's access meanwhile).
        type: 'success', duration: 8000, action: { label: t('Undo'), onClick: () => before.forEach((b) => { const mine = (b.shares || []).find((x) => x.userId === api.get().meId); const cur = api.get().items[b.id]?.sharedWith || []; if (mine && !cur.some((x) => x.userId === mine.userId)) api.setShares(b.id, [...cur, mine]); }) },
      });
    };
    // Settings → "Confirm before moving to Trash" covers this removal too.
    if (!state.settings.confirmDelete) { doIt(); return; }
    openDialog('confirm', { ...removeSharedConfirm(t, items, server), cancelLabel: t('Cancel'), danger: true, onConfirm: doIt });
  }, [api, openDialog, state, toast, t]);
  /** Shared with Me → Hidden: put items back in the list. */
  const unhideShared = useCallback((items) => {
    const ids = items.map((i) => i.id);
    api.hideShared(ids, false);
    toast(items.length === 1 ? t('“{name}” is back in Shared with Me', { name: items[0].name }) : t('{n} items are back in Shared with Me', { n: items.length }), {
      type: 'success', action: { label: t('Undo'), onClick: () => api.hideShared(ids, true) },
    });
  }, [api, toast, t]);

  /** Delete key and toolbar: what the menu's last entry does (Shared with Me: remove from your list; else Trash). */
  const remove = useCallback((items) => (sharedWithMeAll(state, items) ? removeFromShared(items) : trash(items)), [state, removeFromShared, trash]);

  /** F2: rename one item, or bulk-rename several, when you may change them all (as the menu's Rename). */
  const rename = useCallback((items) => {
    if (!items.length) return;
    const viewOnly = items.find((i) => !canEdit(accessOf(state, i)));
    const locked = items.find((i) => lockedByOther(state, i));
    if (viewOnly) { toast(items.length === 1 ? t('You have view-only access') : t('You have view-only access to "{name}", so these items can’t be renamed', { name: viewOnly.name }), { type: 'warning' }); return; }
    if (locked) { toast(t('"{name}" is locked and can\'t be renamed', { name: locked.name }), { type: 'error' }); return; }
    if (items.length === 1) openDialog('rename', { id: items[0].id });
    else openDialog('bulkRename', { ids: items.map((i) => i.id) });
  }, [state, openDialog, toast, t]);

  const setFavorite = useCallback((items, value) => {
    api.setFavorite(items.map((i) => i.id), value);
    toast(value ? (items.length === 1 ? t('Added "{name}" to Favorites', { name: items[0].name }) : t('{n} items added to Favorites', { n: items.length })) : t('Removed from Favorites'), { type: 'success' });
  }, [api, toast, t]);

  /**
   * Open the details panel for an item, optionally on a tab ('comments' | 'versions' | 'activity').
   * focus: the panel takes keyboard focus (from a menu, whose item is gone once it closes).
   */
  const showDetails = useCallback((item, tab, focus = false) => {
    setDetailsId(item.id);
    api.updateSettings({ showDetailsPanel: true });
    if (tab || focus) requestDetailsTab(tab || null, item.id, focus);
  }, [api, setDetailsId, requestDetailsTab]);

  const toggleLock = useCallback((item) => {
    if (!item.lock) {
      api.lockItem(item.id);
      toast(t('"{name}" is locked. Others can view it but can\'t make changes.', { name: item.name }), { type: 'success' });
    } else if (item.lock.by === state.meId) {
      api.unlockItem(item.id);
      toast(t('"{name}" unlocked', { name: item.name }), { type: 'success' });
    } else {
      openDialog('confirm', {
        title: t('Force unlock?'), message: t('{user} has this file checked out. Unlocking it may overwrite changes they haven\'t saved yet.', { user: lockHolder(item) }),
        confirmLabel: t('Unlock'), cancelLabel: t('Cancel'), danger: true, onConfirm: () => { api.unlockItem(item.id); toast(t('"{name}" unlocked', { name: item.name }), { type: 'success' }); },
      });
    }
  }, [api, openDialog, state, toast, t]); // eslint-disable-line react-hooks/exhaustive-deps

  const togglePin = useCallback((item) => {
    const on = !isPinned(api.get(), item.id);
    api.setPinned(item.id, on);
    toast(on ? t('Pinned "{name}" to the sidebar', { name: item.name }) : t('Unpinned "{name}"', { name: item.name }), { type: 'success' });
  }, [api, toast, t]);

  /** Build context menu entries for a selection. context: 'browse' | 'trash' | 'shared' */
  const menuFor = useCallback((items, context = 'browse', extra = {}) => {
    if (!items.length) return [];
    const single = items.length === 1 ? items[0] : null;
    if (context === 'trash') {
      // Only owners and managers may delete permanently (the server refuses anyone else).
      const deletable = items.filter((i) => canDeleteTree(state, i.id));
      return [
        // Restoring needs edit access (the server's rule): view-only items can't be restored.
        { id: 'restore', label: t('Restore'), icon: RotateCcw, onClick: () => restore(items), disabled: !items.some((i) => canEdit(accessOf(state, i))), hint: items.some((i) => canEdit(accessOf(state, i))) ? undefined : t('You have view-only access') },
        items.some((i) => blocksPermanentDelete(state, i.id))
          ? { id: 'deleteForever', label: items.length === 1 ? t('On legal hold — can’t delete') : t('Some items are on legal hold'), icon: ShieldAlert, disabled: items.every((i) => blocksPermanentDelete(state, i.id)) || !deletable.length, onClick: () => deleteForever(deletable) }
          : { id: 'deleteForever', label: t('Delete permanently'), icon: XCircle, danger: true, onClick: () => deleteForever(deletable), disabled: !deletable.length, hint: deletable.length ? undefined : t('Only the owner can delete this permanently') },
        single && { divider: true },
        single && { label: t('View details'), icon: Info, onClick: () => showDetails(single, null, true) },
      ].filter(Boolean);
    }
    const ids = items.map((i) => i.id);
    if (single?.type === 'shortcut') {
      // A shortcut has its own small menu: act on the original, or manage the shortcut itself.
      const target = shortcutTarget(state, single);
      const own = canEdit(accessOf(state, single));
      return [
        { label: target?.type === 'folder' ? t('Open folder') : t('Open'), icon: ExternalLink, onClick: () => open(single), disabled: !target, shortcut: 'Enter' },
        target && { label: t('Show original location'), icon: FolderOpen, onClick: () => showInFolder(target) },
        target && { id: 'share', label: t('Share original'), icon: Share2, onClick: () => openDialog('share', { id: target.id }), disabled: !canShareItem(state, target) },
        target?.type === 'file' && { id: 'download', label: t('Download'), icon: Download, onClick: () => download([single]) },
        { divider: true },
        { label: t('Rename shortcut'), icon: PenLine, onClick: () => openDialog('rename', { id: single.id }), disabled: !own, shortcut: 'F2' },
        { id: 'move', label: t('Move shortcut'), icon: FolderInput, onClick: () => openDialog('moveCopy', { ids, mode: 'move' }), disabled: !own },
        isPinned(state, single.id) ? { label: t('Unpin from sidebar'), icon: PinOff, onClick: () => togglePin(single) } : { label: t('Pin to sidebar'), icon: Pin, onClick: () => togglePin(single) },
        { label: t('View details'), icon: Info, onClick: () => showDetails(single, null, true), shortcut: 'I' },
        { divider: true },
        { id: 'trash', label: t('Remove shortcut'), icon: Trash2, danger: true, onClick: () => trash([single]), disabled: !own, shortcut: 'Del' },
      ].filter(Boolean);
    }
    const accesses = items.map((i) => accessOf(state, i));
    const editable = accesses.every(canEdit);
    const anyLocked = items.some((i) => lockedByOther(state, i));
    const modifiable = editable && !anyLocked;
    const lockedItem = items.find((i) => lockedByOther(state, i));
    const why = !editable ? t('You have view-only access') : lockedItem ? t('Locked by {user}', { user: lockHolder(lockedItem) }) : undefined;
    const allFav = items.every((i) => i.favorite);
    const isFolder = single?.type === 'folder';
    const guest = isGuestMe(state);
    const singleFile = single?.type === 'file' ? single : null;
    const parentEditable = single && canEdit(accessOf(state, single.parentId ? state.items[single.parentId] : single));
    const lockEntry = singleFile && (singleFile.lock
      ? canForceUnlock(state, singleFile) && { label: singleFile.lock.by === state.meId ? t('Unlock file') : t('Force unlock'), icon: Unlock, onClick: () => toggleLock(singleFile) }
      : editable && { label: t('Lock file'), icon: Lock, onClick: () => toggleLock(singleFile) });
    const comments = singleFile ? openCommentCount(singleFile) : 0;
    const pendingApproval = singleFile && (state.approvals || []).some((a) => a.itemId === singleFile.id && a.status === 'pending');
    const sharedWithMe = sharedWithMeAll(state, items);
    const isPdf = singleFile?.ext === 'pdf' && !singleFile.trashed;
    const mySign = isPdf ? signWaitingForMe(state).find((r) => r.itemId === singleFile.id) : null;
    return [
      single && { label: isFolder ? t('Open folder') : t('Open'), icon: ExternalLink, onClick: () => open(single, extra.siblings), shortcut: 'Enter' },
      single && !isFolder && { label: t('Preview'), icon: Eye, onClick: () => open(single, extra.siblings), shortcut: 'Space' },
      single && !extra.inFolder && { label: t('Show in folder'), icon: FolderOpen, onClick: () => showInFolder(single) },
      isFolder && editable && !(guest && inMyOwnFolders(state, single)) && { label: t('Create subfolder'), icon: FolderPlus, onClick: () => openDialog('createFolder', { parentId: single.id, space: single.space }) },
      isFolder && editable && !guest && state.org.policies.fileRequests && featureAvailable('fileRequests') && { label: t('Request files'), icon: Inbox, onClick: () => openDialog('fileRequest', { folderId: single.id }) },
      isFolder && (canManage(accesses[0]) || state.users.find((u) => u.id === state.meId)?.role === 'Admin') && { label: t('Restore to a date…'), icon: History, onClick: () => openDialog('restoreFolder', { folderId: single.id }) },
      { divider: true },
      // Outside guests don't share: the entry shows only to take away sharing they set up before (canUnshareItem).
      guest ? (single && canUnshareItem(state, single) && (single.sharedWith?.length || single.link?.enabled) && { id: 'share', label: t('Sharing'), icon: Share2, onClick: () => openDialog('share', { id: single.id }) })
        : { id: 'share', label: t('Share'), icon: Share2, onClick: () => openDialog('share', { id: items[0].id }), disabled: !single || !canShareItem(state, single), hint: !single ? t('Select one item to share') : !canShareItem(state, single) ? t('Only the owner or a manager can share this') : undefined },
      { label: t('Copy link'), icon: Link2, onClick: () => copyLink(items[0]), disabled: !single, hint: !single ? t('Select one item') : undefined },
      { id: 'download', label: t('Download'), icon: Download, onClick: () => download(items), disabled: !items.some((i) => canDownload(state, i)) },
      singleFile?.ext === 'zip' && { label: t('Extract here'), icon: FileArchive, onClick: () => extractZip(singleFile), disabled: !parentEditable },
      { divider: true },
      single
        ? { label: t('Rename'), icon: PenLine, onClick: () => openDialog('rename', { id: single.id }), disabled: !modifiable, hint: modifiable ? undefined : why, shortcut: 'F2' }
        : { label: t('Rename {n} items', { n: items.length }), icon: PenLine, onClick: () => openDialog('bulkRename', { ids }), disabled: !modifiable, hint: modifiable ? undefined : why, shortcut: 'F2' },
      { id: 'move', label: t('Move to'), icon: FolderInput, onClick: () => openDialog('moveCopy', { ids, mode: 'move' }), disabled: !modifiable, hint: modifiable ? undefined : why },
      { id: 'copy', label: t('Copy to'), icon: Copy, onClick: () => openDialog('moveCopy', { ids, mode: 'copy' }), disabled: !items.some((i) => canDownload(state, i)), hint: items.some((i) => canDownload(state, i)) ? undefined : t('Your administrator doesn’t allow viewers to download files') },
      { label: t('Add shortcut to…'), icon: CornerUpRight, onClick: () => openDialog('moveCopy', { ids, mode: 'shortcut' }) },
      { label: allFav ? t('Remove from Favorites') : t('Add to Favorites'), icon: allFav ? StarOff : Star, onClick: () => setFavorite(items, !allFav) },
      single && (isPinned(state, single.id)
        ? { label: t('Unpin from sidebar'), icon: PinOff, onClick: () => togglePin(single) }
        : { label: t('Pin to sidebar'), icon: Pin, onClick: () => togglePin(single) }),
      { divider: true },
      { label: t('Labels'), icon: Tag, onClick: () => openDialog('labels', { ids: items.map((i) => i.id) }), disabled: !editable, hint: editable ? undefined : why },
      items.every((i) => i.type === 'folder') && { label: t('Folder colour'), icon: Palette, onClick: () => openDialog('folderColor', { ids: items.map((i) => i.id) }), disabled: !editable },
      singleFile && { label: singleFile.meta ? t('Edit custom fields') : t('Add custom fields'), icon: ListPlus, onClick: () => openDialog('metadata', { id: singleFile.id }), disabled: !modifiable },
      singleFile && { label: comments ? t('Comments ({n})', { n: comments }) : t('Comments'), icon: MessageSquare, onClick: () => showDetails(singleFile, 'comments', true) },
      singleFile && { label: t('Version history'), icon: History, onClick: () => showDetails(singleFile, 'versions', true) },
      singleFile?.versions?.length > 0 && { label: t('Compare versions'), icon: GitCompare, onClick: () => openDialog('compareVersions', { itemId: singleFile.id }) },
      mySign && { label: t('Sign document'), icon: PenTool, onClick: () => openDialog('signDocument', { requestId: mySign.id, signerId: mySign.mySigner.id }) },
      isPdf && !mySign && featureAvailable('signatures') && { label: t('Request signature'), icon: PenTool, onClick: () => openDialog('signRequest', { itemId: singleFile.id }), disabled: !editable },
      lockEntry || null,
      single && canCommentAccess(accesses[0]) && { label: t('Add task'), icon: CheckSquare, onClick: () => openDialog('task', { itemId: single.id }) },
      singleFile && editable && (pendingApproval
        ? { label: t('View approval'), icon: BadgeCheck, onClick: () => showDetails(singleFile, null, true) }
        : { label: t('Request approval'), icon: BadgeCheck, onClick: () => openDialog('approval', { itemId: singleFile.id }) }),
      single && { label: t('View details'), icon: Info, onClick: () => showDetails(single, null, true), shortcut: 'I' },
      { divider: true },
      sharedWithMe && items.every((i) => isHiddenShared(state, i.id))
        ? { id: 'trash', label: t('Add back to Shared with Me'), icon: RotateCcw, onClick: () => unhideShared(items) }
        : sharedWithMe
        ? { id: 'trash', label: t('Remove from Shared with Me'), icon: UserMinus, danger: true, onClick: () => removeFromShared(items), shortcut: 'Del' }
        : { id: 'trash', label: t('Move to Trash'), icon: Trash2, danger: true, onClick: () => trash(items), disabled: !modifiable, hint: modifiable ? undefined : why, shortcut: 'Del' },
    ].filter(Boolean);
  }, [state, lockHolder, open, openDialog, copyLink, download, setFavorite, showDetails, showInFolder, trash, restore, deleteForever, removeFromShared, unhideShared, toggleLock, togglePin, extractZip, t]);

  return useMemo(() => ({ open, download, copyLink, trash, remove, rename, restore, deleteForever, setFavorite, showDetails, showInFolder, menuFor, toggleLock, togglePin, extractZip }),
    [open, download, copyLink, trash, remove, rename, restore, deleteForever, setFavorite, showDetails, showInFolder, menuFor, toggleLock, togglePin, extractZip]);

}

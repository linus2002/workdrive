import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Download, Share2, MoreVertical, ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Info, Star, PenLine, Save, Check, Maximize2, MessageSquare, Lock, Highlighter, Eye, EyeOff, FileDown, GalleryHorizontalEnd, PenTool, Keyboard, AlertTriangle, RotateCcw, Search, ChevronUp, ChevronDown } from 'lucide-react';
import { t as tr, useT } from '../../i18n';
import { useDrive, needsContent } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { useItemActions, fileBlob } from '../../store/useItemActions';
import { accessOf, canEdit, canCommentAccess, locationOf, isTrashedDeep, lockedByOther, openCommentCount, versionNo, unreachableFile, showsFileGate, isGuestMe } from '../../store/selectors';
import { PresenceStack } from '../files/Collaboration';
import { getFileType } from '../../utils/fileTypes';
import { formatSize, formatDate } from '../../utils/format';
import { sampleSheet, sampleSlides, sampleText } from '../../utils/sampleContent';
import { FileIcon } from '../common';
import { DetailsContent } from '../files/FileDetailsPanel';
import { PdfViewer, TextViewer, DocViewer, SheetViewer, SlidesViewer, VideoViewer, AudioViewer, ArchiveViewer, NoPreview, realUrl, newTabUrl, pdfNeedsCanvas, isUploadedCsv, TEXT_PREVIEW_MAX } from './Viewers';
import { MarkedImage, MarkedPdf, MarkupToolbar, useMarkup, supportsMarkup, downloadWithMarkup, useNameOf, usePageCount, TOOLS } from '../../viewing/Markup';
import { Filmstrip, Slideshow } from '../../viewing/Gallery';
import { signWaitingForMe } from '../../signatures/signing';
import { FindContext } from '../../viewing/PdfPages';
import { saveDraft, loadDraft, deleteDraft } from '../../utils/drafts';
import { isServerMode } from '../../data/storage';
import { serverApi } from '../../data/storage/serverApi';
import { useCoEdit } from './coedit';
import { featureAvailable } from '../common/availability';
import { canShareItem } from '../../sharing/canShare';

// Files in a folder in Explorer order (2 before 10), for previous / next.
const SIB_COLLATOR = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const loadRich = () => import('../../editor/richText');
const loadBook = () => import('../../sheet/workbook');
// prepare: what the server does to content it is given, done here too, so a browser's own copy matches it exactly.
const loadBookModel = () => import('../../sheet/collab').then((m) => ({ apply: m.applyOps, transform: m.transformOps, prepare: m.ensureSheetIds }));
const loadDocModel = () => import('../../editor/docCollab').then((m) => ({ apply: m.applyDocOps, transform: m.transformDocOps }));
const loadDeckModel = () => import('../../slides/collab').then((m) => ({ apply: m.applyDeckOps, transform: m.transformDeckOps }));
const loadDeck = () => import('../../slides/deck');

/** File types whose preview shows text that can be searched with the find bar. */
// Spreadsheets have their own find (Ctrl+F in the grid), since only the visible cells are drawn.
const SEARCHABLE = ['text', 'document', 'pdf', 'archive']; // presentations also have their own find
const FIND_SKIP = 'button, textarea, input, select, script, style, .code-ln, .paper-num, .pdf-page-no, [aria-hidden="true"], [data-find-skip]';
const FIND_BLOCK = 'p, li, td, th, h1, h2, h3, h4, h5, h6, pre, blockquote, dt, dd, .code-line, div, tr';
const hasHighlights = () => typeof CSS !== 'undefined' && !!CSS.highlights && typeof window.Highlight === 'function';

/** Ranges for every (case-insensitive) occurrence of `q` in the visible text under `root`. */
function textMatches(root, q) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const segs = [];
  const ok = new Map();
  let text = '';
  let lastBlock = null;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const p = n.parentElement;
    if (!p || !n.nodeValue) continue;
    let vis = ok.get(p);
    if (vis === undefined) { vis = !p.closest(FIND_SKIP) && p.getClientRects().length > 0; ok.set(p, vis); }
    if (!vis) continue;
    const block = p.closest(FIND_BLOCK);
    if (block !== lastBlock) { if (text) text += '\n'; lastBlock = block; } // no matches across lines/cells
    segs.push({ n, start: text.length });
    text += n.nodeValue;
  }
  const hay = text.toLowerCase();
  const needle = q.toLowerCase();
  if (!needle || hay.length !== text.length) return [];
  const at = (k, end) => { // text offset -> [node, offset]
    let lo = 0, hi = segs.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (segs[mid].start < k || (!end && segs[mid].start === k)) lo = mid; else hi = mid - 1; }
    return [segs[lo].n, k - segs[lo].start];
  };
  const out = [];
  for (let i = hay.indexOf(needle); i >= 0 && out.length < 2000; i = hay.indexOf(needle, i + needle.length)) {
    const r = document.createRange();
    const [a, ao] = at(i, false);
    const [b, bo] = at(i + needle.length, true);
    r.setStart(a, ao); r.setEnd(b, bo);
    out.push(r);
  }
  return out;
}

/** Highlights matches of `query` in the rendered text inside `rootRef` (CSS Custom Highlights; selection as fallback). */
function useTextFind(rootRef, enabled, query, index, report) {
  const [version, setVersion] = useState(0);
  const scrolled = useRef('');
  useEffect(() => {
    const root = rootRef.current;
    if (!enabled || !query || !root) return undefined;
    let t = 0;
    const mo = new MutationObserver((list) => {
      if (list.every((m) => m.target.parentElement?.closest?.('[data-find-skip]') || m.target.closest?.('[data-find-skip]'))) return;
      clearTimeout(t); t = setTimeout(() => setVersion((v) => v + 1), 200);
    });
    mo.observe(root, { childList: true, subtree: true, characterData: true });
    return () => { clearTimeout(t); mo.disconnect(); };
  }, [enabled, query, rootRef]);
  useEffect(() => {
    const root = rootRef.current;
    const clear = () => { if (hasHighlights()) { CSS.highlights.delete('pv-find'); CSS.highlights.delete('pv-find-current'); } };
    if (!enabled || !root) { clear(); scrolled.current = ''; return undefined; }
    if (!query) { clear(); scrolled.current = ''; report({ count: 0, pending: false }); return clear; }
    const ranges = textMatches(root, query);
    report({ count: ranges.length, pending: false });
    const cur = ranges.length ? ranges[((index % ranges.length) + ranges.length) % ranges.length] : null;
    if (hasHighlights()) {
      CSS.highlights.set('pv-find', new window.Highlight(...ranges));
      if (cur) CSS.highlights.set('pv-find-current', new window.Highlight(cur)); else CSS.highlights.delete('pv-find-current');
    } else if (cur) {
      const sel = window.getSelection();
      sel?.removeAllRanges(); sel?.addRange(cur);
    }
    const key = `${query}#${index}`;
    if (cur && scrolled.current !== key) { // scroll only when the query or the step changes, not on re-renders
      scrolled.current = key;
      cur.startContainer.parentElement?.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    return clear;
  }, [enabled, query, index, version, rootRef, report]);
}

function FindBar({ value, onChange, result, index, unavailable, onNext, onPrev, onClose, inputRef }) {
  const t = useT();
  const { count, pending } = result;
  const status = unavailable ? t('Search isn’t available in this view')
    : !value.trim() ? '' : pending && !count ? t('Searching…') : count ? t('{n} of {count}', { n: (((index % count) + count) % count) + 1, count: `${count}${pending ? '+' : ''}` }) : t('No results');
  return (
    <div className="find-bar" role="search" aria-label={t('Find in file')} data-find-skip>
      <Search size={15} aria-hidden="true" className="find-icon" />
      <input ref={inputRef} className="find-input" value={value} placeholder={t('Find in file')} aria-label={t('Find in file')} spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) onPrev(); else onNext(); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
          else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); e.currentTarget.select(); }
        }} />
      <span className={`find-count ${unavailable ? 'wide' : ''}`} role="status" aria-live="polite">{status}</span>
      <button className="icon-btn on-dark sm" onClick={onPrev} disabled={!count || unavailable} aria-label={t('Previous match')} data-tip={t('Previous (Shift+Enter)')}><ChevronUp size={16} /></button>
      <button className="icon-btn on-dark sm" onClick={onNext} disabled={!count || unavailable} aria-label={t('Next match')} data-tip={t('Next (Enter)')}><ChevronDown size={16} /></button>
      <button className="icon-btn on-dark sm" onClick={onClose} aria-label={t('Close find')} data-tip={t('Close (Esc)')}><X size={16} /></button>
    </div>
  );
}

const typingIn = (el) => !!el && (['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) || el.isContentEditable);
// The spreadsheet grid keeps focus in a hidden textarea (.sx-sink) to catch keys; for Escape that's the grid, not a text field.
const gridSink = (el) => !!el?.classList?.contains('sx-sink');
/** A document's page: Esc there is the editor's (Esc, Tab leaves the page). */
const docBody = (el) => !!el?.classList?.contains('wd-body') && !!el.isContentEditable;
/**
 * What an Escape does in the file viewer: close the shortcuts list, the find bar or markup first; otherwise a
 * preview closes ('close'), but a file open in an editor (document, spreadsheet, presentation) stays open (null).
 * There Escape cancels a cell edit, a copy marquee or a menu, and people press it often (twice, often) without
 * meaning to leave the file, as in Excel and Word. The editor's close button leaves it.
 */
export function escapeStep({ keysOpen = false, findOpen = false, markup = false, inEditor = false } = {}) {
  if (keysOpen) return 'keys';
  if (findOpen) return 'find';
  if (markup) return 'markup';
  return inEditor ? null : 'close';
}
const NARROW = '(max-width: 480px)';

function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(NARROW).matches || false);
  useEffect(() => {
    const mq = window.matchMedia?.(NARROW);
    if (!mq) return undefined;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return narrow;
}

function ShortcutsPopover({ cat, markup, onClose, find }) {
  const t = useT();
  const ref = useRef(null);
  useEffect(() => {
    const onDown = (e) => { if (!ref.current?.contains(e.target) && !e.target.closest?.('.kbd-help-btn')) onClose(); };
    const onKey = (e) => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); e.stopImmediatePropagation(); onClose(); } };
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('pointerdown', onDown, true); window.removeEventListener('keydown', onKey, true); };
  }, [onClose]);
  const rows = [
    ['← / →', t('Previous / next file')],
    ['+ / −', t('Zoom in / out')],
    ['Esc', markup ? t('Cancel markup') : t('Close preview')],
    ['Ctrl+S', t('Save')],
  ];
  if (find) rows.push(['Ctrl+F', t('Find in file')], ['Enter / Shift+Enter', t('Next / previous match')]);
  if (cat === 'presentation') rows.push(['PgUp / PgDn', t('Previous / next slide')]);
  if (cat === 'audio') rows.push(['Space / K', t('Play / pause')], ['J / L', t('Back / forward 10 seconds')]);
  if (cat === 'image') rows.push([t('Slideshow: {key}', { key: 'Space' }), t('Play / pause')], [t('Slideshow: {key}', { key: 'F' }), t('Full screen')]);
  if (markup) {
    rows.push(...TOOLS.map((tool) => [tool.key.toUpperCase(), t(tool.label)]));
    rows.push(['Ctrl+Z / Ctrl+Y', t('Undo / redo')], ['Del', t('Delete selected mark')]);
  }
  return (
    <div className="kbd-help" ref={ref} role="dialog" aria-label={t('Keyboard shortcuts')}>
      <div className="kbd-help-head"><strong>{t('Keyboard shortcuts')}</strong><button className="icon-btn" onClick={onClose} aria-label={t('Close keyboard shortcuts')}><X size={16} /></button></div>
      <dl>
        {rows.map(([k, l]) => <div key={k + l} className="kbd-row"><dt><kbd>{k}</kbd></dt><dd>{l}</dd></div>)}
      </dl>
    </div>
  );
}

/** Does the focused element use ← → itself (media, sliders, sideways-scrolling regions)? */
function ownsArrowKeys(el, overlay) {
  if (!el || el === overlay || el === document.body) return false;
  if (['VIDEO', 'AUDIO'].includes(el.tagName) || el.type === 'range' || el.getAttribute?.('role') === 'slider') return true;
  return el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'hidden';
}

/**
 * A large file comes without its contents (the server sends them when it's opened): load them first, so nothing in
 * the preview or the editors ever starts from an empty file (a live editing session would save that over it).
 */
export default function FilePreview() {
  const { state, api } = useDrive();
  const ui = useUI();
  const t = useT();
  const item = ui.preview ? state.items[ui.preview.id] : null;
  // Only the first opening waits. Once a file is showing it stays: while someone edits it live the contents change
  // every few seconds (the editors follow the live session; anything else loads the latest contents when it needs them).
  const shownRef = useRef(null);
  const waiting = needsContent(item) && shownRef.current !== item?.id;
  if (item && !waiting) shownRef.current = item.id;
  if (!item) shownRef.current = null; // closed: the next opening loads fresh contents
  const [failed, setFailed] = useState(null);
  useEffect(() => {
    if (!waiting) return;
    setFailed(null);
    api.ensureContent(item.id).catch((e) => setFailed(e?.message || 'error'));
  }, [waiting, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!waiting) return <FilePreviewInner />;
  return (
    <div className="preview-overlay fade-in" role="dialog" aria-modal="true" aria-label={t('Preview of {name}', { name: item.name })}>
      <div className="preview-loading" style={{ margin: 'auto', color: '#fff', textAlign: 'center' }} aria-live="polite">
        {failed ? <>{t('Couldn’t open {name}: {error}', { name: item.name, error: failed })}<br /><button className="btn btn-secondary" style={{ marginTop: 12 }} onClick={() => ui.closePreview()}>{t('Close')}</button></> : t('Opening {name}…', { name: item.name })}
      </div>
    </div>
  );
}

function FilePreviewInner() {
  const { state, api } = useDrive();
  const ui = useUI();
  const actions = useItemActions();
  const t = useT();
  const { preview, closePreview, setPreview } = ui;
  const item = preview ? state.items[preview.id] : null;
  const itemOuter = item; // (startEdit works on the file with its contents loaded)
  const [zoom, setZoom] = useState(1);
  const [info, setInfo] = useState(() => window.innerWidth > 1100);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [sheet, setSheet] = useState(null); // the workbook being edited
  const [slides, setSlides] = useState(null); // the deck being edited
  const draftState = draft; const sheetState = sheet; const slidesState = slides;
  const [dirty, setDirty] = useState(false);
  // The editors report changes through setDraft/setSheet/setSlides; these refs see them at once (state updates
  // land later), and flushRef asks the open editor to commit what is still being typed (a cell, a text box, notes).
  const dirtyRef = useRef(false);
  const latestRef = useRef(undefined);
  const flushRef = useRef(null);
  const flushEditor = () => { try { flushRef.current?.(); } catch { /* the editor closed */ } return dirtyRef.current; };
  const [infoTab, setInfoTab] = useState('details');
  const m = useMarkup(item);
  const [showMarkup, setShowMarkup] = useState(true);
  const [staleHidden, setStaleHidden] = useState(false);
  const [slideshow, setSlideshow] = useState(false);
  const [keysOpen, setKeysOpen] = useState(false);
  const nameOf = useNameOf();
  const narrow = useNarrow();
  // Find in file
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const [findQuery, setFindQuery] = useState(''); // debounced
  const [findIdx, setFindIdx] = useState(0);
  const [findResult, setFindResult] = useState({ count: 0, pending: false });
  const [findEngine, setFindEngine] = useState(null); // null: search the rendered text · 'pdf' · 'none'
  const findInput = useRef(null);
  const stageRef = useRef(null);
  useEffect(() => {
    const t = setTimeout(() => { setFindQuery(findText.trim() ? findText : ''); setFindIdx(0); }, 150);
    return () => clearTimeout(t);
  }, [findText]);
  const report = useCallback((r) => setFindResult((p) => (p.count === r.count && p.pending === r.pending ? p : r)), []);
  const findCtx = useMemo(() => ({ query: findOpen ? findQuery : '', index: findIdx, setEngine: setFindEngine, report }), [findOpen, findQuery, findIdx, report]);
  useTextFind(stageRef, findOpen && findEngine === null, findOpen ? findQuery : '', findIdx, report);
  const openFind = () => {
    setFindOpen(true);
    setTimeout(() => { findInput.current?.focus(); findInput.current?.select(); }, 0);
  };
  const closeFind = () => { setFindOpen(false); setFindResult({ count: 0, pending: false }); };
  const stepFind = (d) => { if (findResult.count) setFindIdx((i) => (((i + d) % findResult.count) + findResult.count) % findResult.count); };

  // Menus ("Comments", "Version history") ask for a details tab: show it in the info panel.
  const lastTabReq = useRef(ui.detailsTab.n);
  useEffect(() => {
    if (ui.detailsTab.n === lastTabReq.current) return;
    lastTabReq.current = ui.detailsTab.n;
    if (preview && ui.detailsTab.tab) { setInfoTab(ui.detailsTab.tab); setInfo(true); }
  }, [ui.detailsTab, preview]);
  const openInfoTab = (tab) => { setInfoTab(tab); setInfo(true); ui.requestDetailsTab(tab, preview?.id); };

  // Siblings only apply if they contain the previewed file (a preview opened from a link/notification has none).
  const siblings = useMemo(() => {
    if (!preview) return [];
    const list = (preview.siblings || []).filter((id) => state.items[id] && !state.items[id].trashed);
    if (list.includes(preview.id)) return list;
    // Opened from a link, a notification or after a refresh: the other files in its folder, by name.
    const it = state.items[preview.id];
    if (!it) return [preview.id];
    const near = Object.values(state.items).filter((x) => x.type === 'file' && !x.trashed && (x.parentId || null) === (it.parentId || null)
      && (it.parentId || x.space === it.space) && accessOf(state, x) !== 'none');
    near.sort((a, b) => SIB_COLLATOR.compare(a.name, b.name));
    const ids = near.map((x) => x.id);
    return ids.includes(preview.id) ? ids : [preview.id];
  }, [preview, state.items]); // eslint-disable-line react-hooks/exhaustive-deps
  const idx = siblings.indexOf(preview?.id);
  const imageSiblings = useMemo(() => siblings.filter((id) => getFileType(state.items[id]?.ext).category === 'image'), [siblings, state.items]);

  // Per-file view state never carries over to the next file.
  useEffect(() => { setZoom(1); setEditing(false); setDirty(false); setShowMarkup(true); setStaleHidden(false); setKeysOpen(false); setFindOpen(false); }, [preview?.id]);
  // No find bar while editing text or marking up (Ctrl+F then falls through to the browser's own find).
  useEffect(() => { if (editing || m.active) setFindOpen(false); }, [editing, m.active]);

  const cat = item ? getFileType(item.ext).category : null;
  const canFind = !!item && SEARCHABLE.includes(cat) && !editing && !m.active;
  const editable = item && canEdit(accessOf(state, item)) && !item.trashed;
  const lockedOther = item && lockedByOther(state, item);
  const lockHolder = lockedOther ? state.users.find((u) => u.id === item.lock.by)?.name : null;
  // Live editors report typing not yet sent (onPending): until it is, the status says "Saving…", not "All changes saved".
  const [livePending, setLivePending] = useState(false);
  // A workbook too large to edit here (only part of it could be read): opened read-only, never saved over the file.
  const [tooBig, setTooBig] = useState(null);
  // An uploaded file kept only as its bytes (never a file whose contents the server holds: see needsContent).
  const isLegacyBinary = item && !item._lazy && !!realUrl(item) && item.content == null && !item.sheet && !item.book && !item.slides && !item.deck;
  // Uploaded Word files open in the editor with their formatting; other uploaded Office files stay read-only.
  const supportsEdit = item && (cat === 'text' || (['document', 'spreadsheet', 'presentation'].includes(cat) && (!isLegacyBinary || (cat === 'document' && item.ext === 'docx') || (cat === 'spreadsheet' && ['xlsx', 'csv'].includes(item.ext)) || (cat === 'presentation' && item.ext === 'pptx'))));
  // Server mode, Google-style: spreadsheets are always live — no Edit or Save, everyone with the file open edits
  // the same workbook and sees each other's changes and selections (see ./coedit.js).
  const liveKind = isServerMode() && item && !item.trashed && supportsEdit ? ({ spreadsheet: 'book', presentation: 'deck', document: 'doc' }[cat] || null) : null;
  const itemIdRef = useRef(item?.id);
  itemIdRef.current = item?.id;
  const co = useCoEdit({
    itemId: item?.id, kind: liveKind || 'book', enabled: !!liveKind, loadModel: liveKind === 'deck' ? loadDeckModel : liveKind === 'doc' ? loadDocModel : loadBookModel,
    seed: async () => {
      // A new live session starts from the file's latest contents (never from contents dropped as out of date:
      // that would start, and save, an empty document).
      const item = await api.ensureContent(itemIdRef.current);
      if (!item || needsContent(item)) throw new Error(t('Couldn’t load this file’s contents. Close it and open it again.'));
      if (liveKind === 'doc') {
        // The document as the server stores it now, read straight from the server: this browser's copy of the file
        // may lack its text or be older, and the live document made from it would replace the stored one for everyone.
        const stored = await serverApi.itemContent(item.id).catch(() => null);
        if (!stored) throw new Error(t('Couldn’t load this file’s contents. Close it and open it again.'));
        const rich = await loadRich();
        let html = typeof stored.html === 'string' ? stored.html : '';
        if (!html && isLegacyBinary && item.ext === 'docx') html = await rich.docxToHtml(await fileBlob(item));
        // Never the sample text of the offline prototype: a shared file without a body starts from its plain text.
        if (!html) html = rich.docHtmlOf({ content: typeof stored.content === 'string' ? stored.content : '' });
        return (await import('../../editor/docLive')).htmlToDocContent(html);
      }
      if (liveKind === 'deck') {
        const dm = await loadDeck();
        if (item.deck) return item.deck;
        if (isLegacyBinary) {
          // Converted in memory: the file keeps its own bytes until someone changes the presentation (see rooms.seed).
          const deck = await dm.pptxToDeck(await fileBlob(item));
          await (await import('../../slides/media')).persistDeckMedia(deck).catch(() => 0);
          const out = dm.normalizeDeck(deck);
          if (deck.importNotes?.length) out.importNotes = deck.importNotes; // shown once to this person (useCoEdit)
          return out;
        }
        return dm.deckFromSlides(sampleSlides(item));
      }
      // A file without its own workbook yet (uploaded .xlsx / .csv, or a new one): start from what it shows.
      const wb = await loadBook();
      if (item.book) return item.book;
      if (isUploadedCsv(item) || (isLegacyBinary && item.ext === 'xlsx')) {
        const blob = await fileBlob(item);
        if (item.ext === 'xlsx') {
          const b = await wb.xlsxToBook(blob);
          // Only part of it could be read: editing it live would save that part over the whole file.
          if (b.truncated) throw new Error(t('This file is too large to edit here — download it to edit it in Excel.'));
          if (b.importNotes?.length) ui.toast(t('This Excel file has {list}, which can’t be kept here. Saving changes here removes them (the original stays in Version history). To keep them, download it and edit it in Excel.', { list: b.importNotes.map((x) => t(x)).join(', ') }), { type: 'warning', duration: 15000 });
          return b;
        }
        return wb.bookFromCsv(item, await blob.text());
      }
      return wb.bookOf(item, sampleSheet(item));
    },
  });
  // Someone else has the file locked (checked out): it opens read-only here too (the server refuses changes as well).
  const coView = useMemo(() => (liveKind ? (lockedOther && co.canEdit ? { ...co, canEdit: false } : co) : null), [liveKind, lockedOther, co]);
  // Documents and spreadsheets open in full editors with their own ribbon, status bar and keyboard handling.
  const liveEditing = !!liveKind && co.ready && co.canEdit && !lockedOther;
  const docEditing = (editing && ['document', 'spreadsheet', 'presentation'].includes(cat)) || liveEditing;
  const inEditor = editing || liveEditing;
  // Live editors (server mode) have their own Find, with Replace: no second find bar over theirs (they would also
  // clear each other's highlights).
  const findHere = canFind && !liveEditing;
  useEffect(() => { if (liveEditing) setFindOpen(false); }, [liveEditing]);

  const unsaved = dirty || m.dirty;
  const unsavedRef = useRef(unsaved);
  unsavedRef.current = unsaved || dirtyRef.current;

  const discard = () => { if (item) deleteDraft(item.id); setEditing(false); setDirty(false); dirtyRef.current = false; latestRef.current = undefined; m.stop(); };
  // Autosave a draft every few seconds while there are unsaved edits (recovered on the next Edit after a crash).
  useEffect(() => {
    if (!editing || !item) return undefined;
    const t = setInterval(() => {
      if (dirtyRef.current && latestRef.current !== undefined) saveDraft(item.id, { version: versionNo(item), cat, value: latestRef.current });
    }, 4000);
    return () => clearInterval(t);
  }, [editing, item?.id, item?.version]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Run `fn` now, or after confirming that unsaved edits / markup may be thrown away. */
  const guard = (fn, { title = t('Discard unsaved changes?'), message } = {}) => {
    if (liveEditing) flushEditor(); // live files: what's still being typed goes to the room before leaving
    if (editing && flushEditor()) unsavedRef.current = true;
    if (!unsavedRef.current) { fn(); return; }
    ui.openDialog('confirm', {
      title,
      message: message || (m.dirty ? t('Your markup hasn’t been saved. If you continue, it will be lost.') : t('Your edits haven’t been saved. If you continue, they will be lost.')),
      confirmLabel: t('Discard'), cancelLabel: t('Keep editing'), danger: true,
      onConfirm: () => { discard(); unsavedRef.current = false; fn(); },
    });
  };

  const go = (d) => {
    const next = siblings[idx + d];
    if (!next) return;
    guard(() => { setPreview({ ...preview, id: next }); api.markOpened(next); });
  };
  const close = () => guard(() => closePreview());
  const cancelMarkup = () => { if (!m.dirty) m.stop(); else guard(() => {}, { title: t('Discard your markup changes?') }); };
  const saveMarkup = () => {
    const mine = m.cleaned();
    if (!m.dirty && mine.length === (m.list || []).length) { m.stop(); return; }
    // Merged with the file's markup as it is now: a colleague who saved meanwhile keeps their marks.
    const list = m.merged(api.get().items[item.id]?.annotations || []);
    api.saveAnnotations(item.id, list);
    m.stop();
    setShowMarkup(true);
    setStaleHidden(false);
    ui.toast(list.length ? t('{n, plural, one {Markup saved · # mark} other {Markup saved · # marks}}', { n: list.length }) : t('Markup removed'), { type: 'success' });
  };
  const exportMarkup = async () => {
    ui.toast(t('Preparing a copy with markup…'), { type: 'info' });
    try {
      await downloadWithMarkup(item, item.annotations || [], nameOf);
      api.logEvent('Downloaded with markup', item.name, `${(item.annotations || []).length} marks`, { itemId: item.id });
    } catch (e) {
      ui.toast(e?.message || t('Could not create the marked-up copy'), { type: 'error', duration: 6000 });
    }
  };

  // Live files: closing the tab while changes are still on their way (or the connection is down) asks first.
  const liveUnsent = !!liveKind && (co.status.saving || co.status.unsent || co.status.offline || livePending);
  useEffect(() => {
    if (!liveUnsent) return undefined;
    const onUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', onUnload);
    return () => window.removeEventListener('beforeunload', onUnload);
  }, [liveUnsent]);
  // Changes refused, edit rights taken away, or the file reloaded because it changed elsewhere: say so.
  useEffect(() => {
    if (!liveKind) return;
    const err = co.status.error;
    if (err === 'access') ui.toast(t('You can no longer edit this file. Your last changes weren’t saved.'), { type: 'error', duration: 8000 });
    else if (err && err !== 'closed') ui.toast(t('Some changes couldn’t be saved: {error}', { error: err }), { type: 'error', duration: 8000 });
  }, [liveKind, co.status.error]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (co.notice === 'reloaded') { ui.toast(t('This file was changed elsewhere (for example, a version was restored). Showing the latest version.'), { type: 'info', duration: 8000 }); co.dismissNotice(); }
  }, [co.notice]); // eslint-disable-line react-hooks/exhaustive-deps

  // Closing the tab while a cell, text box or notes are still being typed in (not yet reported as a change): commit
  // it now and ask first. Runs before the room's own check (capture), so a live file's last change is counted too.
  useEffect(() => {
    if (!editing && !liveEditing) return undefined;
    const onUnload = (e) => {
      const dirtyNow = flushEditor();
      if (editing && dirtyNow && item && latestRef.current !== undefined) saveDraft(item.id, { version: versionNo(item), cat, value: latestRef.current });
      if ((editing && (dirtyNow || unsavedRef.current)) || (liveEditing && livePending)) { e.preventDefault(); e.returnValue = ''; }
    };
    window.addEventListener('beforeunload', onUnload, true);
    return () => window.removeEventListener('beforeunload', onUnload, true);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setLivePending(false); setTooBig(null); }, [preview?.id]);

  // Browser Back / Alt+← / mouse back would close the preview and lose unsaved work: undo the step and ask first.
  useEffect(() => {
    if (!preview || !unsaved) return undefined;
    let restoring = false;
    let leaving = false;
    const onPop = (e) => {
      if (leaving || (!unsavedRef.current && !restoring)) return; // e.g. closePreview() right after "Discard"
      e.stopImmediatePropagation(); // keep the router from closing the preview
      if (restoring) { restoring = false; return; }
      restoring = true;
      window.history.go(1);
      ui.openDialog('confirm', {
        title: tr('Discard unsaved changes?'),
        message: tr('You have unsaved changes in this preview. Leave and discard them?'),
        confirmLabel: tr('Discard and leave'), cancelLabel: tr('Keep editing'), danger: true,
        onConfirm: () => { leaving = true; discard(); unsavedRef.current = false; window.history.back(); },
      });
    };
    const onUnload = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('popstate', onPop, true);
    window.addEventListener('beforeunload', onUnload);
    return () => { window.removeEventListener('popstate', onPop, true); window.removeEventListener('beforeunload', onUnload); };
  }, [preview?.id, unsaved]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!preview) return undefined;
    const onKey = (e) => {
      if (ui.dialog || ui.menu) return;
      const typing = typingIn(document.activeElement);
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'f' && findHere && !e.defaultPrevented) { e.preventDefault(); openFind(); return; }
      if (e.key === 'Escape' && !e.isComposing && (!typing || gridSink(document.activeElement) || docBody(document.activeElement))) {
        e.preventDefault();
        const step = escapeStep({ keysOpen, findOpen, markup: m.active, inEditor });
        if (step === 'keys') setKeysOpen(false); else if (step === 'find') closeFind(); else if (step === 'markup') cancelMarkup();
        else if (step === 'close') close(); // (through the unsaved-changes check; live files are flushed first)
        return;
      }
      // Live files save by themselves: Ctrl+S only keeps the browser's own "save page" away.
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && liveEditing) { e.preventDefault(); return; }
      if (typing) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { if (editing) { e.preventDefault(); save(); } return; }
      if (e.altKey || e.metaKey || e.ctrlKey) return; // Alt+← is browser Back, Ctrl/Cmd+± is browser zoom
      if (e.key === '?') { e.preventDefault(); setKeysOpen((o) => !o); return; }
      if (inEditor) return; // while editing, arrows and +/− belong to the editor (its ribbon buttons included)
      // ← → go to the previous/next file, except where they already mean something: seeking a video or audio
      // track, a slider, or scrolling a wide spreadsheet / code view sideways.
      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && ownsArrowKeys(document.activeElement, overlayRef.current)) return;
      if (e.key === 'ArrowRight') go(1);
      if (e.key === 'ArrowLeft') go(-1);
      if (e.key === '+' || e.key === '=') setZoom((z) => Math.min(3, z + 0.25));
      if (e.key === '-') setZoom((z) => Math.max(0.5, z - 0.25));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const gone = preview && (!item || item.type !== 'file' || accessOf(state, item) === 'none' || (isTrashedDeep(state.items, item.id) && !item.trashed));
  // Say why it closed (a link to a deleted file, or one you can't open, would otherwise just do nothing).
  // Said once: only by the call that actually closes it (the effect can run again before the URL changes, e.g. a
  // remount, and a second toast with the same words used to appear).
  // A link to a file you can't reach at all, opened on a folder page, is left in the URL: the page shows "This file
  // doesn't exist or isn't shared with you" with a way to ask for access (FolderView), as a folder link does.
  const gated = gone && unreachableFile(state, preview?.id) && showsFileGate(window.location.pathname);
  useEffect(() => { if (gone && !gated && closePreview()) ui.toast(t("This file was deleted or you don't have access."), { type: 'error' }); }, [gone, gated, closePreview]); // eslint-disable-line react-hooks/exhaustive-deps

  // Markup saved on a different version may not line up with this one.
  const annots = item?.annotations || [];
  const staleVersion = !!(item && annots.length && item.annotatedVersion && item.annotatedVersion !== (item.version || 1));
  const pageCount = usePageCount(item, staleVersion);

  // Move focus into the preview when it opens (keyboard and screen-reader users would otherwise stay in the
  // file list behind it) and give it back to what had it when the preview closes.
  const overlayRef = useRef(null);
  const isOpen = !!(preview && item && !gone);
  useEffect(() => {
    if (!isOpen) return undefined;
    const before = document.activeElement;
    if (!overlayRef.current?.contains(document.activeElement)) overlayRef.current?.focus({ preventScroll: true });
    return () => { if (before?.isConnected && typeof before.focus === 'function') before.focus({ preventScroll: true }); };
  }, [isOpen]);

  // Opened with { edit: true } (e.g. a new file from the Documents/Spreadsheets/Presentations home): go straight to
  // the editor. startEdit is defined below the early return, so it's reached through a ref set on every render.
  const startEditRef = useRef(null);
  useEffect(() => {
    if (!item || gone || editing || !supportsEdit || !editable || lockedOther) return;
    if (ui.takePendingEdit(item.id)) startEditRef.current?.();
  }, [item?.id, gone, supportsEdit, editable]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!preview || !item || gone) return null;

  const startEdit = async () => {
    // Editing starts from the file's latest contents (a large file's are loaded first).
    let item = itemOuter;
    if (needsContent(item)) {
      try { item = await api.ensureContent(item.id); } catch { item = null; }
      if (!item || needsContent(item)) { ui.toast(t('Couldn’t load this file’s contents. Try again.'), { type: 'error' }); return; }
    }
    // Unsaved changes from a tab that closed or crashed: offer to bring them back.
    const d = await loadDraft(item.id);
    if (d && d.cat === cat && d.version === versionNo(item) && d.value != null) {
      const use = await new Promise((res) => ui.openDialog('confirm', {
        title: t('Recover unsaved changes?'),
        message: t('You have changes to this file from {date} that were never saved. Do you want them back?', { date: formatDate(d.at) }),
        confirmLabel: t('Recover changes'), cancelLabel: t('Discard them'), onConfirm: () => res(true), onCancel: () => res(false),
      }));
      if (use) {
        if (cat === 'spreadsheet') { await loadBook(); setSheet(d.value); } else if (cat === 'presentation') { await loadDeck(); setSlides(d.value); } else setDraft(d.value);
        if (cat !== 'text' && window.innerWidth < 1700) setInfo(false);
        setEditing(true);
        setDirty(true); dirtyRef.current = true; latestRef.current = d.value;
        return;
      }
      deleteDraft(item.id);
    }
    if (cat === 'spreadsheet') {
      const wb = await loadBook();
      if (item.book) setSheet(item.book);
      else if (isUploadedCsv(item) || (isLegacyBinary && item.ext === 'xlsx')) {
        // Edit the uploaded file's own cells, not sample data.
        const blob = await fileBlob(item).catch(() => null);
        if (!blob) { ui.toast(t("This file's contents aren't available in this browser"), { type: 'error' }); return; }
        if (item.ext === 'xlsx') {
          try {
            const b = await wb.xlsxToBook(blob);
            // Only part of it could be read: never edit (and save) that part over the whole file. It stays read-only.
            if (b.truncated) { setTooBig(item.id); ui.toast(t('This file is too large to edit here — download it to edit it in Excel.'), { type: 'warning', duration: 8000 }); return; }
            if (b.importNotes?.length) ui.toast(t('This Excel file has {list}, which can’t be kept here. Saving changes here removes them (the original stays in Version history). To keep them, download it and edit it in Excel.', { list: b.importNotes.map((x) => t(x)).join(', ') }), { type: 'warning', duration: 15000 });
            setSheet(b);
          } catch (e) { ui.toast(e?.message || t('This Excel file can’t be opened for editing'), { type: 'error' }); return; }
        } else setSheet(wb.bookFromCsv(item, await blob.text()));
      } else setSheet(wb.bookOf(item, sampleSheet(item)));
      if (window.innerWidth < 1700) setInfo(false);
    } else if (cat === 'presentation') {
      const dm = await loadDeck();
      if (item.deck) setSlides(item.deck);
      else if (isLegacyBinary) {
        const blob = await fileBlob(item).catch(() => null);
        if (!blob) { ui.toast(t("This file's contents aren't available in this browser"), { type: 'error' }); return; }
        try { setSlides(await dm.pptxToDeck(blob)); } catch (e) { ui.toast((e?.message && t(e.message)) || t('This PowerPoint file can’t be opened for editing'), { type: 'error' }); return; }
      } else setSlides(dm.deckFromSlides(sampleSlides(item)));
      if (window.innerWidth < 1700) setInfo(false);
    }
    else if (cat === 'text' && item.content == null && (realUrl(item) || item.mime)) {
      // Text kept only as bytes (large uploads): edit the real text, never an empty draft that would overwrite it.
      const blob = await fileBlob(item).catch(() => null);
      if (!blob) { ui.toast(t("This file's contents aren't available in this browser"), { type: 'error' }); return; }
      if (blob.size > TEXT_PREVIEW_MAX) { ui.toast(t('This file is too large to edit here. Download it to edit it.'), { type: 'warning' }); return; }
      setDraft(await blob.text());
    } else if (cat === 'document') {
      const rich = await loadRich();
      if (item.html) setDraft(item.html);
      else if (isLegacyBinary) {
        const blob = await fileBlob(item).catch(() => null);
        if (!blob) { ui.toast(t("This file's contents aren't available in this browser"), { type: 'error' }); return; }
        try { setDraft(await rich.docxToHtml(blob)); } catch (e) { ui.toast(e?.message || t('This Word file can’t be opened for editing'), { type: 'error' }); return; }
      } else setDraft(rich.docHtmlOf(item, sampleText(item)));
      if (window.innerWidth < 1700) setInfo(false); // the page and ribbon need the room
    } else setDraft(item.content ?? '');
    setEditing(true);
    setDirty(false);
    dirtyRef.current = false;
    latestRef.current = undefined;
  };
  startEditRef.current = startEdit;
  async function save() {
    if (!editing) return;
    flushEditor();
    if (!dirty && !dirtyRef.current) { ui.toast(t('No changes to save'), { type: 'info' }); return; }
    // The newest content: what the editor last reported (it may not have reached state yet).
    const latest = latestRef.current;
    const draft = cat === 'document' || cat === 'text' ? (latest ?? draftState) : draftState;
    const sheet = cat === 'spreadsheet' ? (latest ?? sheetState) : sheetState;
    const slides = cat === 'presentation' ? (latest ?? slidesState) : slidesState;
    const rich = cat === 'document' ? await loadRich() : null;
    const wb = cat === 'spreadsheet' ? await loadBook() : null;
    const dm = cat === 'presentation' ? await loadDeck() : null;
    // A workbook only partly read (too large) is never saved: it would replace the whole file with that part.
    if (cat === 'spreadsheet' && sheet?.truncated) { ui.toast(t('This file is too large to edit here — download it to edit it in Excel. Nothing was saved.'), { type: 'error', duration: 8000 }); return; }
    const patch = cat === 'spreadsheet' ? (() => { const book = wb.cloneBook(sheet); return { book, sheet: wb.previewValuesOf(book), size: JSON.stringify(book).length + 4096 }; })()
      : cat === 'presentation' ? (() => { const deck = dm.normalizeDeck(dm.cloneDeck(slides)); return { deck, slides: dm.deckToSlides(deck), size: JSON.stringify(deck).length + 8192 }; })()
      : cat === 'document' ? (() => { const html = rich.sanitizeDoc(draft); let size; try { size = rich.htmlToDocx(html, { title: item.name.replace(/\.[^.]+$/, '') }).size; } catch { size = new Blob([html]).size; } return { html, content: rich.htmlToText(html), size }; })() // the size of the Word file a download makes
      : { content: draft, size: new Blob([draft]).size };
    // H5: a deck's videos/pictures are stored separately first; if that fails, don't report a save that didn't happen.
    if (cat === 'presentation') {
      const failed = await (await import('../../slides/media')).persistDeckMedia(patch.deck).catch(() => 1);
      if (failed) {
        ui.toast(t('Not saved: {n, plural, one {a picture or video} other {# pictures or videos}} couldn’t be stored (the browser may be out of space). Your changes are still open.', { n: failed }), { type: 'error', duration: 8000 });
        return;
      }
    }
    if (!api.saveVersion(item.id, patch)) {
      ui.toast(t('{name} locked this file. Copy your changes before closing.', { name: lockHolder || t('Someone else') }), { type: 'error', duration: 6000 });
      return;
    }
    // Like Word and Excel, saving keeps you in the editor.
    deleteDraft(item.id);
    setDirty(false);
    dirtyRef.current = false;
    latestRef.current = undefined;
    ui.toast(t('Saved as version {n}', { n: versionNo(item) + 1 }), { type: 'success' });
  }
  const wrap = (setter) => (v) => { setter(v); setDirty(true); dirtyRef.current = true; latestRef.current = v; };
  /** Download: while editing with unsaved changes, save first so the file has what's on screen. */
  const downloadCurrent = () => {
    if (editing && flushEditor()) {
      ui.openDialog('confirm', {
        title: t('Save before downloading?'),
        message: t('The download is made from the saved file. Save your changes first so it includes them?'),
        confirmLabel: t('Save and download'), cancelLabel: t('Download last saved version'),
        onConfirm: async () => { await save(); setTimeout(() => actions.download([item]), 50); },
        onCancel: () => actions.download([item]),
      });
      return;
    }
    actions.download([item]);
  };
  const cancelEdit = () => { if (!flushEditor() && !dirty) { setEditing(false); return; } guard(() => {}); };

  // Marks on pages this version doesn't have aren't counted (or shown, or exported).
  const visibleAnnots = pageCount ? annots.filter((a) => (a.page || 1) <= pageCount) : annots;
  const annotCount = visibleAnnots.length;
  // PDFs render on canvases (instead of the browser's viewer) while marking up or when saved markup is shown.
  const pdfCanvas = cat === 'pdf' && (m.active || (annotCount > 0 && showMarkup));
  const pdfInline = cat === 'pdf' && realUrl(item) && !pdfCanvas && !pdfNeedsCanvas();
  const canMarkup = supportsMarkup(item) && canCommentAccess(accessOf(state, item)) && !item.trashed && !editing;
  const zoomable = ['image', 'pdf', 'document'].includes(cat) && !inEditor && !pdfInline;
  const showStrip = cat === 'image' && imageSiblings.length > 1 && !m.active;
  const mySign = cat === 'pdf' ? signWaitingForMe(state).find((r) => r.itemId === item.id) : null;
  const canRequestSign = cat === 'pdf' && featureAvailable('signatures') && !item.trashed && canEdit(accessOf(state, item));
  const showStale = staleVersion && !staleHidden && (m.active || (annotCount > 0 && showMarkup));
  const pickImage = (id) => { if (id !== item.id) guard(() => { setPreview({ ...preview, id }); api.markOpened(id); }); };

  const clearStale = () => ui.openDialog('confirm', {
    title: t('Clear markup?'), message: t('{n, plural, one {All # mark on this file will be removed for everyone.} other {All # marks on this file will be removed for everyone.}}', { n: annots.length }),
    confirmLabel: t('Clear markup'), danger: true,
    onConfirm: () => { api.saveAnnotations(item.id, []); ui.toast(t('Markup cleared'), { type: 'success' }); },
  });

  // On phones the secondary actions live in the More menu so the title and primary actions keep their room.
  const narrowItems = () => {
    if (!narrow) return [];
    const out = [];
    if (zoomable) {
      out.push({ label: t('Zoom in'), icon: ZoomIn, onClick: () => setZoom((z) => Math.min(3, z + 0.25)) });
      out.push({ label: t('Zoom out'), icon: ZoomOut, onClick: () => setZoom((z) => Math.max(0.5, z - 0.25)) });
      if (zoom !== 1) out.push({ label: t('Reset zoom ({pct}%)', { pct: Math.round(zoom * 100) }), icon: RotateCcw, onClick: () => setZoom(1) });
    }
    if (findHere) out.push({ label: t('Find in file'), icon: Search, onClick: openFind });
    if (canMarkup && !m.active) out.push({ label: t('Markup'), icon: Highlighter, onClick: () => { m.start(); setInfo(false); } });
    if (annotCount > 0 && !m.active) {
      out.push({ label: showMarkup ? t('Hide markup ({n})', { n: annotCount }) : t('Show markup ({n})', { n: annotCount }), icon: showMarkup ? EyeOff : Eye, onClick: () => setShowMarkup(!showMarkup) });
      out.push({ label: t('Download with markup'), icon: FileDown, onClick: exportMarkup });
    }
    // `key` (English) lets more() drop the same commands from the file menu.
    if (!item.trashed && !m.active) out.push({ key: 'File comments', label: t('File comments'), icon: MessageSquare, onClick: () => openInfoTab('comments') });
    if (!m.active) out.push({ key: 'File information', label: t('Details'), icon: Info, onClick: () => openInfoTab('details') });
    if (!item.trashed && !isGuestMe(state)) out.push({ key: 'Share', label: t('Share'), icon: Share2, onClick: () => ui.openDialog('share', { id: item.id }), disabled: !canShareItem(state, item), hint: canShareItem(state, item) ? undefined : t('Only the owner or a manager can share this') });
    out.push({ label: t('Keyboard shortcuts'), icon: Keyboard, onClick: () => setKeysOpen(true) });
    if (out.length) out.push({ divider: true });
    return out;
  };
  const more = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    // Item actions (Show in folder, Move, Trash, …) leave or change the file: confirm before losing unsaved work.
    const fileItems = actions.menuFor([item], item.trashed ? 'trash' : 'browse')
      .filter((x) => !['Open', 'Preview'].flatMap((l) => [l, tr(l)]).includes(x.label))
      .map((x) => (x.divider || !x.onClick ? x : { ...x, onClick: (...args) => guard(() => x.onClick(...args)) }));
    // On phones the quick items (Share, Comments, …) come first; drop the same commands from the file menu below.
    const same = { 'File information': ['View details', 'Details'], 'File comments': ['Comments'], Share: ['Share'] };
    const quick = new Set(narrowItems().flatMap((x) => (x.label ? [x.label, ...(same[x.key] || [])] : [])).flatMap((l) => [l, tr(l)]));
    const rest = fileItems.filter((x) => x.divider || !quick.has(x.label));
    ui.showMenu({ x: Math.max(8, r.right - 220), y: r.bottom + 4 }, [...narrowItems(), ...rest]);
  };

  const viewer = () => {
    switch (cat) {
      case 'image': return <MarkedImage item={item} zoom={zoom} m={m} show={showMarkup} />;
      case 'pdf': return pdfCanvas ? <MarkedPdf item={item} zoom={zoom} m={m} show={showMarkup} /> : <PdfViewer item={item} zoom={zoom} onDownload={() => actions.download([item])} />;
      case 'audio': return <AudioViewer item={item} />;
      case 'text': return <TextViewer item={item} editing={editing} draft={draft} setDraft={wrap(setDraft)} />;
      case 'document': return <DocViewer item={item} editing={editing} draft={draft} setDraft={wrap(setDraft)} zoom={zoom} onSave={save} toast={ui.toast} flushRef={flushRef} co={coView} onPending={setLivePending} />;
      case 'spreadsheet': return <SheetViewer item={item} editing={editing} sheet={sheet} setSheet={wrap(setSheet)} onSave={save} toast={ui.toast} flushRef={flushRef} co={coView} onPending={setLivePending} />;
      case 'presentation': return <SlidesViewer item={item} editing={editing} slides={slides} setSlides={wrap(setSlides)} onSave={save} toast={ui.toast} flushRef={flushRef} co={coView} onPending={setLivePending} />;
      case 'video': return <VideoViewer item={item} onDownload={() => actions.download([item])} />;
      case 'archive': return <ArchiveViewer item={item} onDownload={() => actions.download([item])} onExtract={!item.trashed && item.ext === 'zip' ? () => { closePreview(); actions.extractZip(item); } : undefined} />;
      default: return <NoPreview item={item} onDownload={() => actions.download([item])} />;
    }
  };

  return createPortal(
    <div className="preview-overlay fade-in" role="dialog" aria-modal="true" aria-label={t('Preview of {name}', { name: item.name })} ref={overlayRef} tabIndex={-1}>
      {/* While a document/spreadsheet/presentation is being edited the bar turns light and compact, like the ribbon below it. */}
      <div className={`preview-bar ${docEditing ? 'light' : ''}`} role="group" aria-label={t('File actions')}>
        <button className="icon-btn on-dark" onClick={close} aria-label={t('Close preview')} data-tip={t('Close (Esc)')}><X size={docEditing ? 18 : 20} /></button>
        <FileIcon item={item} size={docEditing ? 20 : 26} />
        <div className="preview-title min0">
          <div className="truncate strong">{item.name}{unsaved && <span className="unsaved"> · {t('Unsaved changes')}</span>}</div>
          <div className="preview-sub truncate">
            {t('{size} · Modified {date} ·', { size: formatSize(item.size), date: formatDate(item.modifiedAt) })}{' '}
            <button className="preview-loc" onClick={() => guard(() => actions.showInFolder(item))} aria-label={t('Show in folder: {location}', { location: locationOf(state, item) })} data-tip={t('Show in folder')}>
              {locationOf(state, item)}
            </button>
          </div>
        </div>
        {siblings.length > 1 && (
          <div className="preview-nav hide-sm">
            <button className="icon-btn on-dark" disabled={idx <= 0} onClick={() => go(-1)} aria-label={t('Previous file')} data-tip={t('Previous (←)')}><ChevronLeft size={18} /></button>
            <span title={t('Position of this file in the folder')}>{t('File {n} of {total}', { n: idx + 1, total: siblings.length })}</span>
            <button className="icon-btn on-dark" disabled={idx >= siblings.length - 1} onClick={() => go(1)} aria-label={t('Next file')} data-tip={t('Next (→)')}><ChevronRight size={18} /></button>
          </div>
        )}
        <div className="preview-actions">
          {zoomable && !narrow && (
            <div className={`zoom-group ${m.active ? '' : 'hide-sm'}`}>
              <button className="icon-btn on-dark" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} aria-label={t('Zoom out')} data-tip={t('Zoom out (−)')}><ZoomOut size={17} /></button>
              <button className="zoom-val" onClick={() => setZoom(1)} aria-label={t('Zoom {pct}%, reset', { pct: Math.round(zoom * 100) })} data-tip={t('Reset zoom')}>{Math.round(zoom * 100)}%</button>
              <button className="icon-btn on-dark" onClick={() => setZoom((z) => Math.min(3, z + 0.25))} aria-label={t('Zoom in')} data-tip={t('Zoom in (+)')}><ZoomIn size={17} /></button>
            </div>
          )}
          {!narrow && findHere && (
            <button className={`icon-btn on-dark ${findOpen ? 'active' : ''}`} onClick={() => (findOpen ? closeFind() : openFind())} aria-label={t('Find in file')} aria-pressed={findOpen} data-tip={t('Find in file (Ctrl+F)')}><Search size={18} /></button>
          )}
          {!narrow && canMarkup && !m.active && (
            <button className="btn btn-ghost-dark" onClick={() => { m.start(); setInfo(false); }} aria-label={t('Markup')} data-tip={t('Draw, highlight, add notes and stamps')}><Highlighter size={15} /> <span className="btn-text">{t('Markup')}</span></button>
          )}
          {!narrow && annotCount > 0 && !m.active && (
            <>
              <button className={`icon-btn on-dark with-count ${showMarkup ? 'active' : ''}`} onClick={() => setShowMarkup(!showMarkup)} aria-pressed={showMarkup} aria-label={showMarkup ? t('Hide markup ({n})', { n: annotCount }) : t('Show markup ({n})', { n: annotCount })} data-tip={showMarkup ? t('Hide markup') : t('Show markup')}>
                {showMarkup ? <Eye size={18} /> : <EyeOff size={18} />}<span className="btn-count">{annotCount}</span>
              </button>
              <button className="icon-btn on-dark hide-xs" onClick={exportMarkup} aria-label={t('Download with markup')} data-tip={t('Download with markup')}><FileDown size={18} /></button>
            </>
          )}
          {mySign && !m.active && <button className="btn btn-primary" onClick={() => guard(() => ui.openDialog('signDocument', { requestId: mySign.id, signerId: mySign.mySigner.id }))} aria-label={t('Sign this document')}><PenTool size={15} /> <span className="btn-text">{t('Sign')}</span></button>}
          {!mySign && canRequestSign && !m.active && (
            <button className="icon-btn on-dark hide-xs" onClick={() => ui.openDialog('signRequest', { itemId: item.id })} aria-label={t('Request signature')} data-tip={t('Request signature')}><PenTool size={18} /></button>
          )}
          {cat === 'image' && imageSiblings.length > 1 && !m.active && (
            <button className="icon-btn on-dark hide-xs" onClick={() => setSlideshow(true)} aria-label={t('Slideshow')} data-tip={t('Slideshow')}><GalleryHorizontalEnd size={18} /></button>
          )}
          {liveKind ? <PresenceStack item={item} dark people={co.peers.map((p) => ({ user: p.user || { id: p.conn, name: p.name, color: p.color }, mode: p.cursor?.editing || p.cursor?.b ? 'editing' : 'viewing', key: p.conn }))} /> : <PresenceStack item={item} dark />}
          {liveKind && co.ready && (
            <span className={`live-status ${co.status.offline || co.status.paused || co.status.tooLarge || co.status.saveError ? 'offline' : ''}`} role="status">
              {lockedOther ? t('View only · locked by {name}', { name: lockHolder?.split(' ')[0] || t('someone else') })
                : co.status.paused ? (co.status.paused === 'needs2fa' ? t('Set up two-factor authentication to save your changes') : co.status.paused === 'password' ? t('Choose a new password to save your changes') : t('Sign in again to save your changes'))
                : co.status.tooLarge || co.status.saveError === 'too_large' ? t('This file is too large to save. Remove some pictures.')
                : co.status.saveError === 'quota' ? t('Not enough storage space to save. Retrying…')
                : co.status.saveError ? t('Couldn’t save. Retrying…')
                : co.status.offline ? t('Offline · changes will be sent') : co.status.saving || livePending ? t('Saving…') : !co.canEdit ? t('View only') : co.status.error && co.status.error !== 'closed' ? t('Some changes weren’t saved') : t('All changes saved')}
            </span>
          )}
          {!liveKind && supportsEdit && editable && lockedOther && !editing && (
            <span className="lock-chip" data-tip={t('{name} has this file checked out', { name: lockHolder })} aria-label={t('Locked by {name}', { name: lockHolder })}><Lock size={13} /> <span className="btn-text">{t('Locked by {name}', { name: lockHolder?.split(' ')[0] })}</span></span>
          )}
          {!liveKind && supportsEdit && editable && (!lockedOther || editing) && (editing ? (
            <>
              <button className="btn btn-ghost-dark" onClick={cancelEdit} aria-label={t('Cancel editing')}>{t('Cancel')}</button>
              <button className="btn btn-primary" onClick={save} aria-label={t('Save changes')} data-tip={t('Save (Ctrl+S)')}><Save size={15} /> <span className="btn-text">{t('Save')}</span></button>
            </>
          ) : !m.active && (
            <button className="btn btn-ghost-dark" onClick={startEdit} aria-label={t('Edit')}><PenLine size={15} /> <span className="btn-text">{t('Edit')}</span></button>
          ))}
          {!narrow && !item.trashed && <button className="icon-btn on-dark" onClick={() => ui.openDialog('share', { id: item.id })} aria-label={t('Share')} data-tip={t('Share')}><Share2 size={18} /></button>}
          <button className="icon-btn on-dark" onClick={downloadCurrent} aria-label={t('Download')} data-tip={t('Download')}><Download size={18} /></button>
          {!item.trashed && (
            <button className={`icon-btn on-dark hide-xs ${item.favorite ? 'fav-on' : ''}`} onClick={() => actions.setFavorite([item], !item.favorite)} aria-label={item.favorite ? t('Remove from favorites') : t('Add to favorites')} aria-pressed={!!item.favorite} data-tip={item.favorite ? t('Remove from favorites') : t('Add to favorites')}>
              <Star size={18} fill={item.favorite ? 'currentColor' : 'none'} />
            </button>
          )}
          {newTabUrl(item) && ['pdf', 'image', 'video'].includes(cat) && (
            <a className="icon-btn on-dark hide-xs" href={newTabUrl(item)} target="_blank" rel="noreferrer" aria-label={t('Open in new tab')} data-tip={t('Open in new tab')}><Maximize2 size={17} /></a>
          )}
          {!narrow && !item.trashed && (
            <button className={`icon-btn on-dark with-count ${info && infoTab === 'comments' ? 'active' : ''}`} onClick={() => (info && infoTab === 'comments' ? setInfo(false) : openInfoTab('comments'))} aria-label={openCommentCount(item) ? t('File comments ({n} open)', { n: openCommentCount(item) }) : t('File comments')} data-tip={t('File comments (about the file, not inside it)')}>
              <MessageSquare size={18} />{openCommentCount(item) > 0 && <span className="btn-count">{openCommentCount(item)}</span>}
            </button>
          )}
          {!narrow && <button className={`icon-btn on-dark ${info && infoTab !== 'comments' ? 'active' : ''}`} onClick={() => (info ? setInfo(false) : openInfoTab('details'))} aria-label={t('Toggle details panel')} aria-pressed={info && infoTab !== 'comments'} data-tip={info && infoTab !== 'comments' ? t('Hide details') : t('Show details')}><Info size={18} /></button>}
          {!narrow && (
            <div className="kbd-help-wrap hide-sm">
              <button className={`icon-btn on-dark kbd-help-btn ${keysOpen ? 'active' : ''}`} onClick={() => setKeysOpen(!keysOpen)} aria-label={t('Keyboard shortcuts')} aria-expanded={keysOpen} data-tip={t('Keyboard shortcuts (?)')}><Keyboard size={18} /></button>
            </div>
          )}
          <button className="icon-btn on-dark" onClick={more} aria-label={t('More actions')} data-tip={t('More actions')}><MoreVertical size={18} /></button>
        </div>
        {keysOpen && <ShortcutsPopover cat={cat} markup={m.active} find={findHere} onClose={() => setKeysOpen(false)} />}
      </div>
      {item.trashed && (
        <div className="markup-stale" role="status">
          <AlertTriangle size={15} />
          <span className="grow min0">{t('This file is in Trash. Restore it to edit, share or comment.')}</span>
          {canEdit(accessOf(state, item)) && <button className="btn btn-ghost-dark btn-sm" onClick={() => actions.restore([item])}><RotateCcw size={14} /> {t('Restore')}</button>}
        </div>
      )}
      {/* Locked by someone else: said on every screen size (the chip in the bar is hidden on phones). */}
      {lockedOther && supportsEdit && editable && !editing && (
        <div className="markup-stale" role="status">
          <Lock size={15} />
          <span className="grow min0">{t('{name} has this file locked. You can view it, but not edit it until they unlock it.', { name: lockHolder || t('Someone else') })}</span>
        </div>
      )}
      {tooBig === item.id && !editing && (
        <div className="markup-stale" role="status">
          <AlertTriangle size={15} />
          <span className="grow min0">{t('This file is too large to edit here — download it to edit it in Excel. Only part of it is shown.')}</span>
          <button className="btn btn-ghost-dark btn-sm" onClick={() => actions.download([item])}><Download size={14} /> {t('Download')}</button>
        </div>
      )}
      {m.active && <MarkupToolbar m={m} onCancel={cancelMarkup} onSave={saveMarkup} />}
      {showStale && (
        <div className="markup-stale" role="status">
          <AlertTriangle size={15} />
          <span className="grow min0">{annots.length > annotCount
            ? t('{n, plural, one {Markup was added on version {version}. It may not line up with this version (# mark is on pages this version doesn’t have).} other {Markup was added on version {version}. It may not line up with this version (# marks are on pages this version doesn’t have).}}', { n: annots.length - annotCount, version: item.annotatedVersion })
            : t('Markup was added on version {version}. It may not line up with this version.', { version: item.annotatedVersion })}</span>
          {!m.active && <button className="btn btn-ghost-dark btn-sm" onClick={() => { setShowMarkup(false); setStaleHidden(true); }}>{t('Hide')}</button>}
          {!m.active && editable && <button className="btn btn-ghost-dark btn-sm" onClick={clearStale}>{t('Clear markup')}</button>}
          {m.active && <button className="icon-btn on-dark" onClick={() => setStaleHidden(true)} aria-label={t('Dismiss')}><X size={15} /></button>}
        </div>
      )}
      <div className="preview-body">
        <div className={`preview-stage ${showStrip ? 'with-strip' : ''} ${docEditing ? 'editing-doc' : ''}`} ref={stageRef}>
          <FindContext.Provider value={findCtx}>{viewer()}</FindContext.Provider>
          {findOpen && findHere && (
            <FindBar value={findText} onChange={setFindText} result={findResult} index={findIdx} unavailable={findEngine === 'none'} inputRef={findInput}
              onNext={() => stepFind(1)} onPrev={() => stepFind(-1)} onClose={() => { closeFind(); stageRef.current?.closest('.preview-overlay')?.focus?.(); }} />
          )}
          {showStrip && <Filmstrip ids={imageSiblings} current={item.id} onPick={pickImage} />}
          {siblings.length > 1 && idx > 0 && !m.active && !docEditing && <button className="stage-arrow left" onClick={() => go(-1)} aria-label={t('Previous file')}><ChevronLeft size={26} /></button>}
          {siblings.length > 1 && idx < siblings.length - 1 && !m.active && !docEditing && <button className="stage-arrow right" onClick={() => go(1)} aria-label={t('Next file')}><ChevronRight size={26} /></button>}
          {editing && !docEditing && <div className="edit-hint"><Check size={13} /> {t('Editing · Ctrl+S to save')}</div>}
        </div>
        {info && !m.active && (
          <aside className="preview-info slide-in">
            <div className="details-head"><strong>{t('Details')}</strong><button className="icon-btn" onClick={() => setInfo(false)} aria-label={t('Close details')}><X size={18} /></button></div>
            <div className="details-scroll"><DetailsContent key={item.id} item={item} initialTab={infoTab} onTabChange={setInfoTab} /></div>
          </aside>
        )}
      </div>
      {slideshow && <Slideshow ids={imageSiblings} startId={item.id} onClose={() => setSlideshow(false)} onChange={(id) => { if (id !== item.id) setPreview({ ...preview, id }); }} />}
    </div>,
    document.body,
  );
}

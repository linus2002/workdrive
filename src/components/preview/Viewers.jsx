import { Suspense, useContext, useEffect, useMemo, useState } from 'react';
import { Film, FileArchive, FileQuestion, Download } from 'lucide-react';
import { blobRegistry, useDrive } from '../../store/DriveStore';
import { PdfPages, usePdfDocument, FindContext } from '../../viewing/PdfPages';
import { genThumb, langOf, typeName } from '../../utils/fileTypes';
import Markdown from '../../viewing/Markdown';
import { CodeViewer } from '../../viewing/CodeView';
import AudioPlayer from '../../viewing/AudioPlayer';
import { formatSize } from '../../utils/format';
import { sampleSheet, sampleSlides, sampleText } from '../../utils/sampleContent';
import { FileGlyph } from '../common';
import { fileBlob } from '../../store/useItemActions';
import { safeZipPath, ZipError } from '../../utils/zip';
import { readZipListing, blobReader, urlReader, ZipTooLargeError, MAX_ZIP_SHOWN } from './zipListing';
import { parseCsv } from '../../utils/csv';
import { lazyNamed } from '../../utils/lazy';
import { useT } from '../../i18n';
import { docHtml } from '../../editor/docCollab';
import { accessOf, canManage } from '../../store/selectors';

// The document editor and formatted view load when a document is first opened.
const DocEditor = lazyNamed(() => import('../../editor/DocEditor'));
const RichDocView = lazyNamed(() => import('../../editor/DocEditor'), 'RichDocView');
const loadRich = () => import('../../editor/richText');
const SheetEditor = lazyNamed(() => import('../../sheet/SheetEditor'));
const loadBook = () => import('../../sheet/workbook');
const SlideEditor = lazyNamed(() => import('../../slides/SlideEditor'));
const loadDeck = () => import('../../slides/deck');
const Loading = () => { const t = useT(); return <div className="viewer-center"><div className="muted">{t('Loading…')}</div></div>; };

/**
 * Contents read from an uploaded Office file's bytes with `read(blob)` (docx text, xlsx cells, pptx slides):
 * undefined while loading, null if the bytes aren't available or can't be read.
 */
function useOfficeContent(item, active, read) {
  const { blobsVersion } = useDrive();
  const [state, setState] = useState({ key: null, value: undefined });
  const key = active ? `${item.id}@${item.version || 1}#${blobsVersion}` : null;
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    fileBlob(item).then((b) => (b ? read(b) : null)).catch(() => null).then((value) => { if (alive) setState({ key, value }); });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- key identifies the file version
  return state.key === key ? state.value : undefined;
}
const loadExtract = () => import('../../search/extract');
const SimplifiedNote = ({ text }) => <div className="sign-message" role="status">{text}</div>;

export const realUrl = (item) => blobRegistry.get(item.id)?.url || item.dataUrl || null;

/**
 * URL that is safe to open in a new tab, or null. A blob: or data: URL runs with this app's origin, so only
 * types the browser displays without running page scripts are allowed (no SVG, HTML or XML, whatever the extension).
 */
const NEW_TAB_TYPES = /^(application\/pdf|image\/(png|jpeg|gif|webp|bmp|avif)|video\/(mp4|webm|ogg|quicktime))$/i;
export function newTabUrl(item) {
  const entry = blobRegistry.get(item.id);
  if (entry) return NEW_TAB_TYPES.test(entry.blob?.type || '') ? entry.url : null;
  const m = /^data:([^;,]+)/i.exec(item.dataUrl || '');
  return m && NEW_TAB_TYPES.test(m[1]) ? item.dataUrl : null;
}

export function ImageViewer({ item, zoom }) {
  const url = realUrl(item) || (item.thumb?.startsWith('gen:') ? genThumb(item.thumb.slice(4)) : genThumb(1));
  return (
    <div className="viewer-center checker">
      <img src={url} alt={item.name} className="preview-img" style={{ transform: `scale(${zoom})` }} draggable={false} />
    </div>
  );
}

function PaperPages({ title, text, zoom, page, setPage }) {
  const pages = useMemo(() => {
    const lines = String(text).split('\n');
    const out = [];
    for (let i = 0; i < lines.length; i += 34) out.push(lines.slice(i, i + 34));
    return out.length ? out : [['']];
  }, [text]);
  useEffect(() => { setPage?.(1); }, [text]); // eslint-disable-line
  return (
    <div className="pages" style={{ '--zoom': zoom }}>
      {pages.map((ls, i) => (
        <div key={i} className="paper" id={`page-${i + 1}`}>
          {i === 0 && title && <h1>{title}</h1>}
          {ls.map((l, j) => (l.trim() ? <p key={j}>{l}</p> : <br key={j} />))}
          <div className="paper-num">{i + 1} / {pages.length}</div>
        </div>
      ))}
    </div>
  );
}

/**
 * Most phone browsers show a blank box (or a lone "Open" button) for a PDF inside an iframe, so on touch devices
 * and small screens real PDFs are drawn page by page on canvases instead. So is the dark theme: the browser's viewer
 * follows the browser's theme, not ours (an iframe's color-scheme doesn't reach it), and stayed light in dark mode.
 * Drawn here, the pages stay white (readable) on the preview's dark backdrop.
 */
export const pdfNeedsCanvas = () => {
  if (typeof window === 'undefined') return false;
  if (typeof document !== 'undefined' && document.documentElement?.dataset?.theme === 'dark') return true;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  return !!coarse || window.innerWidth < 760;
};

function PdfCanvasViewer({ item, zoom, onDownload }) {
  const t = useT();
  const { blobsVersion } = useDrive();
  const pdf = usePdfDocument(() => fileBlob(item), `${item.id}@${item.version || 1}#${blobRegistry.storedEtag(item.id) || ''}`, blobsVersion);
  if (pdf.error) {
    return (
      <NoPreview item={item} onDownload={onDownload}
        text={onDownload ? t('{error} Download it to open it in a PDF app.', { error: pdf.error }) : pdf.error} />
    );
  }
  return <PdfPages pdf={pdf} zoom={zoom} />;
}

/** The browser's own PDF viewer: its text can't be searched from here, so the find bar says so. */
function PdfFrame({ url, title }) {
  const find = useContext(FindContext);
  const setEngine = find?.setEngine;
  useEffect(() => {
    if (!setEngine) return undefined;
    setEngine('none');
    return () => setEngine(null);
  }, [setEngine]);
  return <iframe className="pdf-frame" src={url} title={title} />;
}

/**
 * contained: render pages ourselves even where the browser has a PDF viewer. Used on public link and embed
 * pages, where the browser viewer's own Download / Print buttons would skip the link's download rules.
 */
export function PdfViewer({ item, zoom, onDownload, contained = false }) {
  const t = useT();
  const url = realUrl(item);
  const [canvas] = useState(() => contained || pdfNeedsCanvas());
  if (url && canvas) return <PdfCanvasViewer item={item} zoom={zoom} onDownload={onDownload} />;
  if (url) return <PdfFrame url={url} title={item.name} />;
  // Uploaded files carry a mime type; if their bytes are missing, say so instead of showing sample text.
  if (item.mime) return <NoPreview item={item} text={t("This file's contents aren't available in this browser. Upload it again to preview it.")} />;
  return <div className="viewer-scroll"><PaperPages title={item.name.replace(/\.pdf$/i, '')} text={sampleText(item).split('\n').slice(item.content ? 0 : 2).join('\n')} zoom={zoom} /></div>;
}

export function TextViewer({ item, editing, draft, setDraft, mono = true }) {
  const t = useT();
  // Uploads keep their text inline only under 1 MB; bigger ones are read from the stored bytes.
  const fromBytes = item.content == null && (!!realUrl(item) || !!item.mime);
  const loaded = useFileText(item, fromBytes && !editing);
  const text = item.content ?? loaded?.text ?? '';
  const lang = langOf(item.ext);
  const [mode, setMode] = useState('rendered'); // Markdown only: rendered | source
  useEffect(() => { setMode('rendered'); }, [item.id]); // each file opens in Preview mode
  if (editing) {
    if (lang === 'markdown') {
      return (
        <div className="md-split">
          <textarea className="doc-editor mono" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus spellCheck aria-label={t('Markdown source')} />
          <div className="md-split-preview" aria-label={t('Live preview')}><div className="md-page"><Markdown source={draft} /></div></div>
        </div>
      );
    }
    return (
      <div className="viewer-scroll">
        <textarea className={`doc-editor ${mono ? 'mono' : ''}`} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus spellCheck={!mono} aria-label={t('File contents')} />
      </div>
    );
  }
  if (fromBytes && loaded === undefined) return <div className="viewer-center"><div className="muted">{t('Loading…')}</div></div>;
  if (fromBytes && loaded === null) return <NoPreview item={item} text={t("This file's contents aren't available in this browser. Upload it again to preview it.")} />;
  if (!text) {
    return <div className="viewer-scroll" tabIndex={0} role="region" aria-label={t('File contents')}><pre className="text-view"><span className="muted">{t('This file is empty.')}</span></pre></div>;
  }
  if (loaded?.truncated) {
    return (
      <div className="viewer-scroll" tabIndex={0} role="region" aria-label={t('File contents')}>
        <div className="sign-message" role="status">{t('Showing the first {max} of {size}. Download the file to see all of it.', { max: formatSize(TEXT_PREVIEW_MAX), size: formatSize(item.size) })}</div>
        <CodeViewer code={text} lang={lang === 'markdown' ? null : lang} embedded />
      </div>
    );
  }
  if (lang === 'markdown') {
    return (
      <div className="viewer-scroll md-viewer" tabIndex={0} role="region" aria-label={t('File contents')}>
        <div className="md-mode seg-dark" role="tablist" aria-label={t('Markdown view')}>
          <button role="tab" aria-selected={mode === 'rendered'} className={mode === 'rendered' ? 'active' : ''} onClick={() => setMode('rendered')}>{t('Preview')}</button>
          <button role="tab" aria-selected={mode === 'source'} className={mode === 'source' ? 'active' : ''} onClick={() => setMode('source')}>{t('Source')}</button>
        </div>
        {mode === 'rendered' ? <div className="md-page"><Markdown source={text} /></div> : <CodeViewer code={text} lang={null} langName="Markdown" embedded />}
      </div>
    );
  }
  if (lang) return <CodeViewer code={lang === 'json' ? prettyJson(text) : text} lang={lang} langName={typeName(item.ext)} />;
  return (
    <div className="viewer-scroll" tabIndex={0} role="region" aria-label={t('File contents')}>
      <pre className="text-view">{text}</pre>
    </div>
  );
}

/** Minified JSON is re-indented for reading; anything that doesn't parse is shown as-is. */
function prettyJson(text) {
  if (text.length > 2_000_000 || text.split('\n').length > 3) return text;
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text; }
}

export function AudioViewer({ item }) {
  return <AudioPlayer item={item} />;
}

/**
 * Documents: the Word-style editor while editing, otherwise the formatted page. Uploaded .docx files are read
 * with their formatting (headings, lists, tables, pictures); if that fails, their plain text is shown.
 */
export function DocViewer({ item, editing, draft, setDraft, zoom, onSave, toast, flushRef, co = null, onPending }) {
  const t = useT();
  const { state, api } = useDrive();
  // Mailings → Finish & Merge and Labels make a new document in the same folder.
  const onCreateDoc = (base, html, text) => api.createFile({ name: `${base}.docx`, ext: 'docx', parentId: item.parentId ?? null, space: item.space || 'my', html, content: text, size: new Blob([html]).size }).name;
  const author = state.users?.find((u) => u.id === state.meId)?.name || 'You'; // Insert → Comment, Quick Parts, Signature Line
  const uploadedBinary = !!realUrl(item) && item.content == null && !item.html;
  const liveDoc = co && (co.error || co.closed || !co.ready || co.canEdit) ? co : null; // viewers read the saved copy
  const docx = useOfficeContent(item, uploadedBinary && item.ext === 'docx' && !editing && !liveDoc, async (b) => {
    try { return { html: await (await loadRich()).docxToHtml(b) }; } catch { /* fall back to the plain text */ }
    return { text: (await (await loadExtract()).docxParagraphs(b, 5000)).map((p) => p.text).join('\n\n') };
  });
  // Server mode: the live, shared document (see ./coedit.js and ../../editor/docLive.js).
  if (liveDoc) {
    if (liveDoc.error) return <NoPreview item={item} text={t('This document couldn’t be opened: {error}', { error: t(liveDoc.error) })} />;
    if (liveDoc.closed) return <NoPreview item={item} text={t('You no longer have access to this file.')} />;
    if (!liveDoc.ready) return <Loading />;
    return <Suspense fallback={<Loading />}><DocEditor key={item.id} html={docHtml(liveDoc.content)} name={item.name} toast={toast} author={author} userId={state.meId} onCreateDoc={onCreateDoc} collab={liveDoc.collab} status={liveDoc.status} canManage={state.users?.find((u) => u.id === state.meId)?.role === 'Admin' || canManage(accessOf(state, item))} peers={othersOf(liveDoc.peers, state.meId)} flushRef={flushRef} onPending={onPending} /></Suspense>;
  }
  if (editing) return <Suspense fallback={<Loading />}><DocEditor key={item.id} html={draft} onChange={setDraft} name={item.name} onSave={onSave} toast={toast} author={author} userId={state.meId} onCreateDoc={onCreateDoc} flushRef={flushRef} /></Suspense>;
  if (uploadedBinary && item.ext === 'docx') {
    if (docx === undefined) return <Loading />;
    if (docx?.html) return <Suspense fallback={<Loading />}><RichDocView html={docx.html} zoom={zoom} /></Suspense>;
    if (docx?.text) return <div className="viewer-scroll"><SimplifiedNote text={t('Simplified preview: the document’s text, without formatting or pictures. Download the file to see it exactly as it looks.')} /><PaperPages text={docx.text} zoom={zoom} /></div>;
  }
  if (uploadedBinary) return <NoPreview item={item} text={t('This document can’t be shown here. Download it to open it in Word or another word processor.')} />;
  return <Suspense fallback={<Loading />}><RichDocView item={item} fallbackText={sampleText(item)} zoom={zoom} /></Suspense>;
}

/**
 * Carets and selections drawn in an editor: other people's, not this person's own other tabs or devices. The same
 * list comes back while the peers don't change (a new array on every render made the editor measure carets and
 * render again each time the room's saving status changed).
 */
const NO_OTHERS = [];
const othersCache = new WeakMap();
const othersOf = (peers, meId) => {
  if (!peers?.length) return NO_OTHERS;
  const hit = othersCache.get(peers);
  if (hit && hit.meId === meId) return hit.list;
  const list = peers.filter((p) => !meId || p.userId !== meId);
  const out = list.length ? list : NO_OTHERS;
  othersCache.set(peers, { meId, list: out });
  return out;
};

/** Most text shown in a preview; bigger files show the start with a note (reading all of it can freeze the tab). */
export const TEXT_PREVIEW_MAX = 2 * 1024 * 1024;

/**
 * Text of a file read from its stored bytes: undefined while loading, null if unavailable,
 * else { text, truncated }. Only the first TEXT_PREVIEW_MAX bytes are read.
 */
function useFileText(item, active) {
  const { blobsVersion } = useDrive();
  const [state, setState] = useState({ key: null, value: undefined });
  const key = active ? `${item.id}@${item.version || 1}#${blobsVersion}` : null;
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    fileBlob(item)
      .then((b) => (b ? b.slice(0, TEXT_PREVIEW_MAX).text().then((text) => ({ text, truncated: b.size > TEXT_PREVIEW_MAX })) : null))
      .then((value) => { if (alive) setState({ key, value }); })
      .catch(() => { if (alive) setState({ key, value: null }); });
    return () => { alive = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- key identifies the item version
  return state.key === key ? state.value : undefined;
}

function useCsvRows(item, active) {
  const value = useFileText(item, active);
  return useMemo(() => (value == null ? value : parseCsv(value.text)), [value]);
}

/** True for a CSV the user uploaded (its rows come from the file, not item.sheet or sample data). */
export const isUploadedCsv = (item) => item.ext === 'csv' && !item.sheet && (!!realUrl(item) || !!item.mime);

/**
 * Spreadsheets: the Excel-style editor while editing, otherwise the same grid read-only. Uploaded .xlsx files are
 * read with their sheets, formulas and formatting (falling back to the first sheet's values); uploaded CSVs show
 * their own rows.
 */
export function SheetViewer({ item, editing, sheet, setSheet, onSave, toast, flushRef, co = null, onPending }) {
  const t = useT();
  const { state } = useDrive();
  const author = state.users?.find((u) => u.id === state.meId)?.name || 'You'; // Review → comments and Show Changes
  const uploadedBinary = !!realUrl(item) && !item.sheet && !item.book;
  const csv = isUploadedCsv(item);
  const csvRows = useCsvRows(item, csv && !editing && !co);
  const xlsx = uploadedBinary && item.ext === 'xlsx' && !editing && !co;
  const xlsxBook = useOfficeContent(item, xlsx, async (b) => {
    try { return { book: await (await loadBook()).xlsxToBook(b) }; } catch { /* fall back to the plain values */ }
    return { book: { sheets: [{ name: 'Sheet1', data: await (await loadExtract()).xlsxGrid(b, 5000, 200) }] }, simplified: true };
  });
  // Server mode: the live, shared workbook (everyone with the file open edits it together; see ./coedit.js).
  if (co) {
    if (co.error) return <NoPreview item={item} text={t('This spreadsheet couldn’t be opened: {error}', { error: t(co.error) })} />;
    if (co.closed) return <NoPreview item={item} text={t('You no longer have access to this file.')} />;
    if (!co.ready) return <Loading />;
    return <Suspense fallback={<Loading />}><SheetEditor key={item.id} book={co.content} name={item.name} toast={toast} author={author} collab={co.collab} peers={othersOf(co.peers, state.meId)} readOnly={!co.canEdit} flushRef={co.canEdit ? flushRef : undefined} onPending={onPending} /></Suspense>;
  }
  const version = `${item.id}@${item.version || 1}`;
  if (editing) return <Suspense fallback={<Loading />}><SheetEditor key={item.id} book={sheet} onChange={setSheet} name={item.name} onSave={onSave} toast={toast} author={author} flushRef={flushRef} onPending={onPending} /></Suspense>;
  if (xlsx && xlsxBook === undefined) return <Loading />;
  if (uploadedBinary && !csv && !(xlsx && xlsxBook?.book?.sheets?.[0]?.data?.length)) return <NoPreview item={item} text={t('This spreadsheet can’t be shown here. Download it to open it in Excel or another spreadsheet app.')} />;
  if (csv && csvRows === undefined) return <Loading />;
  if (csv && csvRows === null) return <NoPreview item={item} text={t("This file's contents aren't available in this browser. Upload it again to preview it.")} />;
  const book = item.book || (xlsx ? xlsxBook.book : { sheets: [{ name: item.name.replace(/\.[^.]+$/, '').slice(0, 31) || 'Sheet1', data: csv ? csvRows : sampleSheet(item) }] });
  return (
    <Suspense fallback={<Loading />}>
      <div className="sheet-view-wrap">
        {xlsxBook?.simplified && <SimplifiedNote text={t('Simplified preview: the first sheet’s values, without formatting or pictures. Download the file to see it exactly as it looks.')} />}
        <SheetEditor key={version} book={book} name={item.name} readOnly toast={toast} author={author} />
      </div>
    </Suspense>
  );
}

/**
 * Presentations: the PowerPoint-style editor while editing, otherwise the same slides read-only (rail, slide,
 * notes, slide show). Uploaded .pptx files are read with their layout, text formatting, shapes and pictures
 * (falling back to their plain text).
 */
export function SlidesViewer({ item, editing, slides, setSlides, onSave, toast, flushRef, co = null, onPending }) {
  const t = useT();
  const { state } = useDrive();
  const author = state.users?.find((u) => u.id === state.meId)?.name || 'You'; // Review → comments
  const uploadedBinary = !!realUrl(item) && !item.slides && !item.deck;
  const pptx = uploadedBinary && item.ext === 'pptx' && !editing && !co;
  const pptxDeck = useOfficeContent(item, pptx, async (b) => {
    const m = await loadDeck();
    try { return { deck: await m.pptxToDeck(b) }; } catch (e) { if (/password-protected/.test(e?.message || '')) return { locked: e.message }; /* else fall back to the plain text */ }
    const list = await (await loadExtract()).pptxSlides(b);
    return list?.length ? { deck: m.deckFromSlides(list), simplified: true } : null;
  });
  const [fallback, setFallback] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!editing && !co && !item.deck && !uploadedBinary) loadDeck().then((m) => { if (alive) setFallback({ id: `${item.id}@${item.version || 1}`, deck: m.deckFromSlides(sampleSlides(item)) }); });
    return () => { alive = false; };
  }, [item.id, item.version, item.deck, editing, uploadedBinary]); // eslint-disable-line react-hooks/exhaustive-deps
  // A previewed .pptx's pictures and original package are only in memory (never stored): forgotten when the
  // preview closes or shows another file, instead of staying for the rest of the session.
  useEffect(() => {
    const d = pptxDeck?.deck;
    if (!d) return undefined;
    return () => { import('../../slides/media').then((m) => m.forgetHeld(m.deckMediaRefs(d))).catch(() => {}); };
  }, [pptxDeck]);
  // Server mode: the live, shared presentation (see ./coedit.js).
  if (co) {
    if (co.error) return <NoPreview item={item} text={t('This presentation couldn’t be opened: {error}', { error: t(co.error) })} />;
    if (co.closed) return <NoPreview item={item} text={t('You no longer have access to this file.')} />;
    if (!co.ready) return <Loading />;
    return <Suspense fallback={<Loading />}><SlideEditor key={item.id} deck={co.content} importNotes={co.importNotes} name={item.name} toast={toast} author={author} collab={co.collab} peers={othersOf(co.peers, state.meId)} readOnly={!co.canEdit} flushRef={co.canEdit ? flushRef : undefined} onPending={onPending} /></Suspense>;
  }
  if (editing) return <Suspense fallback={<Loading />}><SlideEditor key={item.id} deck={slides} onChange={setSlides} name={item.name} onSave={onSave} toast={toast} author={author} flushRef={flushRef} /></Suspense>;
  if (pptx && pptxDeck === undefined) return <Loading />;
  if (pptx && pptxDeck?.locked) return <NoPreview item={item} text={t(pptxDeck.locked)} />;
  if (uploadedBinary && !(pptx && pptxDeck?.deck)) return <NoPreview item={item} text={t('This presentation can’t be shown here. Download it to open it in PowerPoint or another presentation app.')} />;
  const deck = item.deck || pptxDeck?.deck || (fallback?.id === `${item.id}@${item.version || 1}` ? fallback.deck : null);
  if (!deck) return <Loading />;
  return (
    <Suspense fallback={<Loading />}>
      <div className="slides-view-wrap">
        {pptxDeck?.simplified && <SimplifiedNote text={t('Simplified preview: the slides’ text, without formatting or pictures. Download the file to see it exactly as it looks.')} />}
        <SlideEditor key={`${item.id}@${item.version || 1}`} deck={deck} name={item.name} readOnly toast={toast} />
      </div>
    </Suspense>
  );
}

/** contained: hide the browser's own download / picture-in-picture options (public link and embed pages). */
export function VideoViewer({ item, contained = false, onDownload }) {
  const t = useT();
  const url = realUrl(item);
  // A damaged file, or a format this browser can't decode (e.g. HEVC on some systems): say so instead of a black box.
  const [failed, setFailed] = useState(null);
  useEffect(() => { setFailed(null); }, [url]);
  if (url && failed === url) return <NoPreview item={item} onDownload={contained ? undefined : onDownload} text={t('This video can’t be played in this browser. The file may be damaged or use a format it doesn’t support. Download it to play it in a video app.')} />;
  if (url) {
    const lock = contained ? { controlsList: 'nodownload noremoteplayback', disablePictureInPicture: true, onContextMenu: (e) => e.preventDefault() } : {};
    return <div className="viewer-center dark"><video className="preview-video" src={url} controls autoPlay {...lock} onError={() => setFailed(url)} /></div>;
  }
  return (
    <div className="viewer-center dark">
      <div className="video-placeholder">
        <Film size={48} strokeWidth={1.2} />
        <div className="strong">{item.name}</div>
        <div className="muted small">{t('{size} · Sample video', { size: formatSize(item.size) })}</div>
        <p>{t('This is a sample file without media data. Upload an MP4 to play it here with full playback controls.')}</p>
      </div>
    </div>
  );
}

export function ArchiveViewer({ item, onExtract, onDownload }) {
  const t = useT();
  // Real .zip files (uploaded or generated samples) are listed from their actual central directory. Other archive
  // types (rar, 7z, tar…) can't be read here: say so rather than list files that aren't there.
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState(null);
  const readable = item.ext === 'zip';
  useEffect(() => {
    let alive = true;
    setEntries(null); setError(null);
    if (!readable) return undefined;
    // Only the archive's directory is read (its last bytes), from the bytes in this browser or by byte ranges
    // from the server, so a large archive isn't downloaded into memory just to list it.
    (async () => {
      const reg = blobRegistry.get(item.id);
      if (reg?.blob) return readZipListing(reg.blob.size, blobReader(reg.blob));
      if (reg?.url && Number(item.size) > 0) return readZipListing(Number(item.size), urlReader(reg.url, Number(item.size)));
      const b = await fileBlob(item); // a sample, or bytes kept with the item
      return readZipListing(b.size, blobReader(b));
    })()
      .then((list) => { if (alive) setEntries(list.filter((e) => !e.dir && safeZipPath(e.path)).map((e) => ({ name: e.path, size: e.size }))); })
      .catch((e) => {
        if (!alive) return;
        setError(e instanceof ZipTooLargeError ? t('This archive is too large to preview. Download it to open it.') : e instanceof ZipError ? t(e.template, e.vars) : t('Could not read this archive.'));
        setEntries([]);
      });
    return () => { alive = false; };
  }, [item.id, item.version]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!readable) return <NoPreview item={item} onDownload={onDownload} text={t('Preview isn’t available for this archive type. Download it to open it.')} />;
  if (!entries) return <div className="viewer-center"><span className="muted">{t('Reading archive…')}</span></div>;
  return (
    <div className="viewer-scroll">
      <div className="archive-box">
        <div className="archive-head"><FileArchive size={20} /> <strong>{item.name}</strong> <span className="muted">· {t('{n, plural, one {# file} other {# files}}', { n: entries.length })}</span>
          {onExtract && !error && entries.length > 0 && <button className="btn btn-secondary btn-sm ml-auto" onClick={onExtract}>{t('Extract here')}</button>}
        </div>
        {error && <div className="banner warning">{error}</div>}
        <ul>
          {entries.slice(0, MAX_ZIP_SHOWN).map((e, i) => (
            <li key={`${i}:${e.name}`}><FileGlyph ext={e.name.split('.').pop()} size={22} /><span className="grow truncate">{e.name}</span><span className="muted small">{formatSize(e.size)}</span></li>
          ))}
          {entries.length > MAX_ZIP_SHOWN && <li className="muted">{t('…and {n} more', { n: (entries.length - MAX_ZIP_SHOWN).toLocaleString() })}</li>}
        </ul>
      </div>
    </div>
  );
}

export function NoPreview({ item, text, onDownload }) {
  const t = useT();
  return (
    <div className="viewer-center">
      <div className="no-preview">
        <FileGlyph ext={item.ext} size={64} />
        <div className="strong">{item.name}</div>
        <p className="muted">{text || t('Preview is not available for this file type.')}</p>
        {onDownload && <button className="btn btn-primary" onClick={onDownload}><Download size={15} /> {t('Download')}</button>}
      </div>
    </div>
  );
}

export { FileQuestion };

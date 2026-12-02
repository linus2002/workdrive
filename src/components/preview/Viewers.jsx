import { Suspense, useContext, useEffect, useMemo, useState } from 'react';
import { Film, FileArchive, FileQuestion, Download } from 'lucide-react';
import { blobRegistry, useDrive } from '../../store/DriveStore';
import { PdfPages, usePdfDocument, FindContext } from '../../viewing/PdfPages';
import { genThumb, langOf, getFileType } from '../../utils/fileTypes';
import Markdown from '../../viewing/Markdown';
import { CodeViewer } from '../../viewing/CodeView';
import AudioPlayer from '../../viewing/AudioPlayer';
import { formatSize } from '../../utils/format';
import { sampleSheet, sampleSlides, sampleText, sampleArchive } from '../../utils/sampleContent';
import { FileGlyph } from '../common';
import { fileBlob } from '../../store/useItemActions';
import { readZipIndex, safeZipPath, ZipError } from '../../utils/zip';
import { parseCsv } from '../../utils/csv';
import { lazyNamed } from '../../utils/lazy';

// The document editor and formatted view load when a document is first opened.
const DocEditor = lazyNamed(() => import('../../editor/DocEditor'));
const RichDocView = lazyNamed(() => import('../../editor/DocEditor'), 'RichDocView');
const loadRich = () => import('../../editor/richText');
const SheetEditor = lazyNamed(() => import('../../sheet/SheetEditor'));
const loadBook = () => import('../../sheet/workbook');
const SlideEditor = lazyNamed(() => import('../../slides/SlideEditor'));
const loadDeck = () => import('../../slides/deck');
const Loading = () => <div className="viewer-center"><div className="muted">Loading…</div></div>;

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
const SimplifiedNote = ({ what }) => <div className="sign-message" role="status">Simplified preview: the {what}, without formatting or pictures. Download the file to see it exactly as it looks.</div>;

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
 * and small screens real PDFs are drawn page by page on canvases instead.
 */
export const pdfNeedsCanvas = () => {
  if (typeof window === 'undefined') return false;
  const coarse = window.matchMedia?.('(pointer: coarse)').matches;
  return !!coarse || window.innerWidth < 760;
};

function PdfCanvasViewer({ item, zoom, onDownload }) {
  const { blobsVersion } = useDrive();
  const pdf = usePdfDocument(() => fileBlob(item), `${item.id}@${item.version || 1}#${blobsVersion}`);
  if (pdf.error) {
    return (
      <NoPreview item={item} onDownload={onDownload}
        text={`${pdf.error}${onDownload ? ' Download it to open it in a PDF app.' : ''}`} />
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
  const url = realUrl(item);
  const [canvas] = useState(() => contained || pdfNeedsCanvas());
  if (url && canvas) return <PdfCanvasViewer item={item} zoom={zoom} onDownload={onDownload} />;
  if (url) return <PdfFrame url={url} title={item.name} />;
  // Uploaded files carry a mime type; if their bytes are missing, say so instead of showing sample text.
  if (item.mime) return <NoPreview item={item} text="This file's contents aren't available in this browser. Upload it again to preview it." />;
  return <div className="viewer-scroll"><PaperPages title={item.name.replace(/\.pdf$/i, '')} text={sampleText(item).split('\n').slice(item.content ? 0 : 2).join('\n')} zoom={zoom} /></div>;
}

export function TextViewer({ item, editing, draft, setDraft, mono = true }) {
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
          <textarea className="doc-editor mono" value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus spellCheck aria-label="Markdown source" />
          <div className="md-split-preview" aria-label="Live preview"><div className="md-page"><Markdown source={draft} /></div></div>
        </div>
      );
    }
    return (
      <div className="viewer-scroll">
        <textarea className={`doc-editor ${mono ? 'mono' : ''}`} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus spellCheck={!mono} aria-label="File contents" />
      </div>
    );
  }
  if (fromBytes && loaded === undefined) return <div className="viewer-center"><div className="muted">Loading…</div></div>;
  if (fromBytes && loaded === null) return <NoPreview item={item} text="This file's contents aren't available in this browser. Upload it again to preview it." />;
  if (!text) {
    return <div className="viewer-scroll"><pre className="text-view"><span className="muted">This file is empty.</span></pre></div>;
  }
  if (loaded?.truncated) {
    return (
      <div className="viewer-scroll">
        <div className="sign-message" role="status">Showing the first {formatSize(TEXT_PREVIEW_MAX)} of {formatSize(item.size)}. Download the file to see all of it.</div>
        <CodeViewer code={text} lang={lang === 'markdown' ? null : lang} embedded />
      </div>
    );
  }
  if (lang === 'markdown') {
    return (
      <div className="viewer-scroll md-viewer">
        <div className="md-mode seg-dark" role="tablist" aria-label="Markdown view">
          <button role="tab" aria-selected={mode === 'rendered'} className={mode === 'rendered' ? 'active' : ''} onClick={() => setMode('rendered')}>Preview</button>
          <button role="tab" aria-selected={mode === 'source'} className={mode === 'source' ? 'active' : ''} onClick={() => setMode('source')}>Source</button>
        </div>
        {mode === 'rendered' ? <div className="md-page"><Markdown source={text} /></div> : <CodeViewer code={text} lang={null} langName="Markdown" embedded />}
      </div>
    );
  }
  if (lang) return <CodeViewer code={lang === 'json' ? prettyJson(text) : text} lang={lang} langName={getFileType(item.ext).name} />;
  return (
    <div className="viewer-scroll">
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
export function DocViewer({ item, editing, draft, setDraft, zoom, onSave, toast }) {
  const { state, api } = useDrive();
  // Mailings → Finish & Merge and Labels make a new document in the same folder.
  const onCreateDoc = (base, html, text) => api.createFile({ name: `${base}.docx`, ext: 'docx', parentId: item.parentId ?? null, space: item.space || 'my', html, content: text, size: new Blob([html]).size }).name;
  const author = state.users?.find((u) => u.id === state.meId)?.name || 'You'; // Insert → Comment, Quick Parts, Signature Line
  const uploadedBinary = !!realUrl(item) && item.content == null && !item.html;
  const docx = useOfficeContent(item, uploadedBinary && item.ext === 'docx' && !editing, async (b) => {
    try { return { html: await (await loadRich()).docxToHtml(b) }; } catch { /* fall back to the plain text */ }
    return { text: (await (await loadExtract()).docxParagraphs(b, 5000)).map((p) => p.text).join('\n\n') };
  });
  if (editing) return <Suspense fallback={<Loading />}><DocEditor key={item.id} html={draft} onChange={setDraft} name={item.name} onSave={onSave} toast={toast} author={author} onCreateDoc={onCreateDoc} /></Suspense>;
  if (uploadedBinary && item.ext === 'docx') {
    if (docx === undefined) return <Loading />;
    if (docx?.html) return <Suspense fallback={<Loading />}><RichDocView html={docx.html} zoom={zoom} /></Suspense>;
    if (docx?.text) return <div className="viewer-scroll"><SimplifiedNote what="document’s text" /><PaperPages text={docx.text} zoom={zoom} /></div>;
  }
  if (uploadedBinary) return <NoPreview item={item} text="This document can’t be shown here. Download it to open it in Word or another word processor." />;
  return <Suspense fallback={<Loading />}><RichDocView item={item} fallbackText={sampleText(item)} zoom={zoom} /></Suspense>;
}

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
export function SheetViewer({ item, editing, sheet, setSheet, onSave, toast }) {
  const { state } = useDrive();
  const author = state.users?.find((u) => u.id === state.meId)?.name || 'You'; // Review → comments and Show Changes
  const uploadedBinary = !!realUrl(item) && !item.sheet && !item.book;
  const csv = isUploadedCsv(item);
  const csvRows = useCsvRows(item, csv && !editing);
  const xlsx = uploadedBinary && item.ext === 'xlsx' && !editing;
  const xlsxBook = useOfficeContent(item, xlsx, async (b) => {
    try { return { book: await (await loadBook()).xlsxToBook(b) }; } catch { /* fall back to the plain values */ }
    return { book: { sheets: [{ name: 'Sheet1', data: await (await loadExtract()).xlsxGrid(b, 5000, 200) }] }, simplified: true };
  });
  const version = `${item.id}@${item.version || 1}`;
  if (editing) return <Suspense fallback={<Loading />}><SheetEditor key={item.id} book={sheet} onChange={setSheet} name={item.name} onSave={onSave} toast={toast} author={author} /></Suspense>;
  if (xlsx && xlsxBook === undefined) return <Loading />;
  if (uploadedBinary && !csv && !(xlsx && xlsxBook?.book?.sheets?.[0]?.data?.length)) return <NoPreview item={item} text="This spreadsheet can’t be shown here. Download it to open it in Excel or another spreadsheet app." />;
  if (csv && csvRows === undefined) return <Loading />;
  if (csv && csvRows === null) return <NoPreview item={item} text="This file's contents aren't available in this browser. Upload it again to preview it." />;
  const book = item.book || (xlsx ? xlsxBook.book : { sheets: [{ name: item.name.replace(/\.[^.]+$/, '').slice(0, 31) || 'Sheet1', data: csv ? csvRows : sampleSheet(item) }] });
  return (
    <Suspense fallback={<Loading />}>
      <div className="sheet-view-wrap">
        {xlsxBook?.simplified && <SimplifiedNote what="first sheet’s values" />}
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
export function SlidesViewer({ item, editing, slides, setSlides, onSave, toast }) {
  const { state } = useDrive();
  const author = state.users?.find((u) => u.id === state.meId)?.name || 'You'; // Review → comments
  const uploadedBinary = !!realUrl(item) && !item.slides && !item.deck;
  const pptx = uploadedBinary && item.ext === 'pptx' && !editing;
  const pptxDeck = useOfficeContent(item, pptx, async (b) => {
    const m = await loadDeck();
    try { return { deck: await m.pptxToDeck(b) }; } catch { /* fall back to the plain text */ }
    const list = await (await loadExtract()).pptxSlides(b);
    return list?.length ? { deck: m.deckFromSlides(list), simplified: true } : null;
  });
  const [fallback, setFallback] = useState(null);
  useEffect(() => {
    let alive = true;
    if (!editing && !item.deck && !uploadedBinary) loadDeck().then((m) => { if (alive) setFallback({ id: `${item.id}@${item.version || 1}`, deck: m.deckFromSlides(sampleSlides(item)) }); });
    return () => { alive = false; };
  }, [item.id, item.version, item.deck, editing, uploadedBinary]); // eslint-disable-line react-hooks/exhaustive-deps
  if (editing) return <Suspense fallback={<Loading />}><SlideEditor key={item.id} deck={slides} onChange={setSlides} name={item.name} onSave={onSave} toast={toast} author={author} /></Suspense>;
  if (pptx && pptxDeck === undefined) return <Loading />;
  if (uploadedBinary && !(pptx && pptxDeck?.deck)) return <NoPreview item={item} text="This presentation can’t be shown here. Download it to open it in PowerPoint or another presentation app." />;
  const deck = item.deck || pptxDeck?.deck || (fallback?.id === `${item.id}@${item.version || 1}` ? fallback.deck : null);
  if (!deck) return <Loading />;
  return (
    <Suspense fallback={<Loading />}>
      <div className="slides-view-wrap">
        {pptxDeck?.simplified && <SimplifiedNote what="slides’ text" />}
        <SlideEditor key={`${item.id}@${item.version || 1}`} deck={deck} name={item.name} readOnly toast={toast} />
      </div>
    </Suspense>
  );
}

/** contained: hide the browser's own download / picture-in-picture options (public link and embed pages). */
export function VideoViewer({ item, contained = false, onDownload }) {
  const url = realUrl(item);
  // A damaged file, or a format this browser can't decode (e.g. HEVC on some systems): say so instead of a black box.
  const [failed, setFailed] = useState(null);
  useEffect(() => { setFailed(null); }, [url]);
  if (url && failed === url) return <NoPreview item={item} onDownload={contained ? undefined : onDownload} text="This video can’t be played in this browser. The file may be damaged or use a format it doesn’t support. Download it to play it in a video app." />;
  if (url) {
    const lock = contained ? { controlsList: 'nodownload noremoteplayback', disablePictureInPicture: true, onContextMenu: (e) => e.preventDefault() } : {};
    return <div className="viewer-center dark"><video className="preview-video" src={url} controls autoPlay {...lock} onError={() => setFailed(url)} /></div>;
  }
  return (
    <div className="viewer-center dark">
      <div className="video-placeholder">
        <Film size={48} strokeWidth={1.2} />
        <div className="strong">{item.name}</div>
        <div className="muted small">{formatSize(item.size)} · Sample video</div>
        <p>This is a sample file without media data. Upload an MP4 to play it here with full playback controls.</p>
      </div>
    </div>
  );
}

export function ArchiveViewer({ item, onExtract }) {
  // Real .zip files (uploaded or generated samples) are listed from their actual central directory.
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    let alive = true;
    setEntries(null); setError(null);
    if (item.ext !== 'zip') { setEntries(sampleArchive(item)); return undefined; }
    fileBlob(item)
      .then((b) => b.arrayBuffer())
      .then((buf) => { if (alive) setEntries(readZipIndex(buf).filter((e) => !e.dir && safeZipPath(e.path)).map((e) => ({ name: e.path, size: e.size }))); })
      .catch((e) => { if (alive) { setError(e instanceof ZipError ? e.message : 'Could not read this archive.'); setEntries([]); } });
    return () => { alive = false; };
  }, [item.id, item.version]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!entries) return <div className="viewer-center"><span className="muted">Reading archive…</span></div>;
  return (
    <div className="viewer-scroll">
      <div className="archive-box">
        <div className="archive-head"><FileArchive size={20} /> <strong>{item.name}</strong> <span className="muted">· {entries.length} file{entries.length === 1 ? '' : 's'}</span>
          {onExtract && !error && entries.length > 0 && <button className="btn btn-secondary btn-sm ml-auto" onClick={onExtract}>Extract here</button>}
        </div>
        {error && <div className="banner warning">{error}</div>}
        <ul>
          {entries.map((e) => (
            <li key={e.name}><FileGlyph ext={e.name.split('.').pop()} size={22} /><span className="grow truncate">{e.name}</span><span className="muted small">{formatSize(e.size)}</span></li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export function NoPreview({ item, text, onDownload }) {
  return (
    <div className="viewer-center">
      <div className="no-preview">
        <FileGlyph ext={item.ext} size={64} />
        <div className="strong">{item.name}</div>
        <p className="muted">{text || 'Preview is not available for this file type.'}</p>
        {onDownload && <button className="btn btn-primary" onClick={onDownload}><Download size={15} /> Download</button>}
      </div>
    </div>
  );
}

export { FileQuestion };

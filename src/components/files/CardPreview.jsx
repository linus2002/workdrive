// First-page previews for grid cards (like Google Drive): the real start of a document, the top-left cells of a
// spreadsheet, the first slide, the first lines of code. Everything is drawn with HTML in container-relative
// units, so it scales with the card.
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { blobRegistry } from '../../store/DriveStore';
import { getFileType } from '../../utils/fileTypes';
import { sampleSheet, sampleSlides, sampleText } from '../../utils/sampleContent';
import { parseCsv } from '../../utils/csv';
import { FileGlyph } from '../common';
import { thumbAllowed } from '../common/thumbs';
import { useVideoThumb } from './useVideoThumb';
import { formatDuration } from '../../utils/videoThumb';
import { useT } from '../../i18n';

// Rich documents are drawn as their real first page (formatting, tables, pictures), from the document code.
const DocThumb = lazy(() => import('../../editor/DocThumb'));
const RICH_MAX = 8 * 1024 * 1024; // larger documents (big pictures) show their text instead

const PROSE_TEXT = new Set(['txt', 'md', 'markdown', 'rtf', 'log']);
const MAX_ROWS = 24;
const MAX_COLS = 8;

// A big file on a server counts as "no bytes here": its card shows the file icon instead of downloading it.
const hasBytes = (item) => !!(item.dataUrl || (thumbAllowed(item) && blobRegistry.get(item.id)));
// On a server the bytes may still be downloading (get() hands back a placeholder without them): wait for them,
// or the card would remember "nothing to show" for this version.
const blobOf = async (item) => {
  const here = blobRegistry.get(item.id)?.blob;
  if (here) return here;
  if (item.dataUrl) return (await fetch(item.dataUrl)).blob();
  return (await blobRegistry.load(item.id).catch(() => null))?.blob || null;
};
/** An upload whose bytes aren't in this browser: nothing real to show, and no sample either. */
const missingUpload = (item) => !!item.mime && !hasBytes(item) && item.content == null && !item.sheet && !item.slides;

/** What to draw for a file: { kind: 'doc'|'code'|'sheet'|'slide', ... }, computed without reading bytes when possible. */
function syncContent(item) {
  const cat = getFileType(item.ext).category;
  if (cat === 'spreadsheet') {
    if (item.sheet) return { kind: 'sheet', rows: item.sheet };
    if (!hasBytes(item)) return missingUpload(item) ? null : { kind: 'sheet', rows: sampleSheet(item) };
    return undefined; // read from the file
  }
  if (cat === 'presentation') {
    if (item.slides?.length) return { kind: 'slide', ...item.slides[0] };
    if (!hasBytes(item)) return missingUpload(item) ? null : { kind: 'slide', ...sampleSlides(item)[0] };
    return undefined;
  }
  if (cat === 'document' || cat === 'pdf') {
    if (cat === 'document' && typeof item.html === 'string' && item.html.length <= RICH_MAX) return { kind: 'rich', html: item.html };
    if (item.content != null) return { kind: 'doc', paras: paragraphsOf(item.content) };
    if (!hasBytes(item)) return missingUpload(item) ? null : { kind: 'doc', paras: paragraphsOf(sampleText(item)) };
    return cat === 'pdf' ? null : undefined; // PDFs with bytes are rendered by pdf.js (usePdfThumb)
  }
  if (cat === 'text' || cat === 'code') {
    const kind = PROSE_TEXT.has(item.ext) ? 'doc' : 'code';
    const wrap = (text) => (kind === 'doc' ? { kind, paras: paragraphsOf(text) } : { kind, text: text.slice(0, 3000) });
    if (item.content != null) return wrap(item.content);
    if (!hasBytes(item)) return null;
    return undefined;
  }
  return null;
}

async function readContent(item) {
  const cat = getFileType(item.ext).category;
  const blob = await blobOf(item);
  if (!blob) return null;
  const { docxParagraphs, xlsxGrid, pptxFirstSlide } = await import('../../search/extract');
  if (cat === 'spreadsheet') {
    if (item.ext === 'csv') return { kind: 'sheet', rows: parseCsv(await blob.slice(0, 32 * 1024).text()).slice(0, MAX_ROWS) };
    if (item.ext === 'xlsx') return { kind: 'sheet', rows: await xlsxGrid(blob, MAX_ROWS, MAX_COLS) };
    return null;
  }
  if (cat === 'presentation') return item.ext === 'pptx' ? { kind: 'slide', ...(await pptxFirstSlide(blob)) } : null;
  if (cat === 'document') {
    if (item.ext !== 'docx') return null;
    try {
      const html = await (await import('../../editor/richText')).docxToHtml(blob);
      if (html && html.length <= RICH_MAX) return { kind: 'rich', html };
    } catch { /* fall back to the text */ }
    const paras = await docxParagraphs(blob);
    if (paras[0] && paras[0].text.length < 120) paras[0] = { ...paras[0], heading: true }; // a short opening line is the title
    return { kind: 'doc', paras };
  }
  const text = await blob.slice(0, 8 * 1024).text();
  return PROSE_TEXT.has(item.ext) ? { kind: 'doc', paras: paragraphsOf(text) } : { kind: 'code', text };
}

// Read uploaded files one at a time and remember the result per file version.
// Cards that scrolled away before their turn are skipped (fast scrolling through thousands of files would
// otherwise queue a read for every card it passed, and the ones you stop on would wait behind them).
const cache = new Map();
const wanted = new Map(); // key -> how many mounted cards are waiting for it
const SKIPPED = Symbol('skipped');
let queue = Promise.resolve();
function loadContent(key, item) {
  if (!cache.has(key)) {
    const job = queue.then(() => (wanted.get(key) ? readContent(item) : SKIPPED)).catch(() => null);
    queue = job;
    cache.set(key, job);
    job.then((v) => { if (v === SKIPPED) cache.delete(key); });
    if (cache.size > 300) cache.delete(cache.keys().next().value);
  }
  return cache.get(key);
}

function useCardContent(item) {
  const sync = syncContent(item);
  // Read once per file version (bytes loading for other files don't make this one stale).
  const key = sync === undefined ? `${item.id}@${item.version || 1}` : null;
  const [loaded, setLoaded] = useState({ key: null, value: null });
  useEffect(() => {
    if (!key) return undefined;
    let alive = true;
    wanted.set(key, (wanted.get(key) || 0) + 1);
    loadContent(key, item).then((value) => { if (alive && value !== SKIPPED) setLoaded({ key, value }); });
    return () => { alive = false; const n = (wanted.get(key) || 1) - 1; if (n) wanted.set(key, n); else wanted.delete(key); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps -- key identifies the file version
  if (sync !== undefined) return sync;
  return loaded.key === key ? loaded.value : 'loading';
}

/** Plain text -> [{ text, heading }]: the first line is the title; short lines on their own are headings. */
function paragraphsOf(text) {
  const blocks = String(text).slice(0, 2500).replace(/\r/g, '').split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  return blocks.slice(0, 30).map((b, i) => ({
    text: b.replace(/^#{1,6}\s+/, ''),
    heading: i === 0 || /^#{1,6}\s/.test(b) || (b.length < 60 && !b.includes('\n') && !/[.,:;!?]$/.test(b) && !/^[•\-*\d]/.test(b)),
  }));
}

const isNum = (v) => /^-?[\d,]*\.?\d+%?$/.test(String(v).trim());

function DocPage({ paras }) {
  return (
    <div className="tp-page" aria-hidden="true">
      {paras.map((p, i) => (p.heading
        ? <div key={i} className={i === 0 ? 'tp-title' : 'tp-h'}>{p.text}</div>
        : <p key={i} className="tp-p">{p.text}</p>))}
    </div>
  );
}

function SheetPage({ rows }) {
  const width = Math.min(MAX_COLS, Math.max(4, ...rows.slice(0, MAX_ROWS).map((r) => r.length)));
  const body = rows.slice(0, MAX_ROWS);
  return (
    <div className="tp-sheet" aria-hidden="true">
      <table>
        <tbody>
          {body.map((r, i) => (
            <tr key={i} className={i === 0 ? 'hdr' : ''}>
              {Array.from({ length: width }).map((_, c) => {
                const v = r[c] ?? '';
                return <td key={c} className={i > 0 && isNum(v) ? 'num' : ''}>{String(v)}</td>;
              })}
            </tr>
          ))}
          {Array.from({ length: Math.max(0, 14 - body.length) }).map((_, i) => (
            <tr key={`e${i}`}>{Array.from({ length: width }).map((__, c) => <td key={c} />)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SlidePage({ title, body, color }) {
  return (
    <div className="tp-slide-wrap" aria-hidden="true">
      <div className="tp-slide" style={{ '--tc': color }}>
        <div className="tp-slide-title">{title}</div>
        {body && <div className="tp-slide-body">{body}</div>}
      </div>
    </div>
  );
}

const finePointer = () => typeof window !== 'undefined' && window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;

/** A frame of the video; hovering plays it muted in the card (mouse only). */
function VideoPreview({ item }) {
  const t = useT();
  // Sample videos have no frames to show; big videos on a server aren't downloaded just for a frame.
  const thumb = useVideoThumb(item, hasBytes(item) && thumbAllowed(item));
  const src = blobRegistry.get(item.id)?.url || item.dataUrl || null;
  const [playing, setPlaying] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  // Only videos whose frame could be read play on hover (an unreadable one would just show black).
  const enter = () => { if (src && thumb && finePointer()) timer.current = setTimeout(() => setPlaying(true), 350); };
  const leave = () => { clearTimeout(timer.current); setPlaying(false); };
  const duration = formatDuration(thumb?.duration);
  return (
    <div className="tp-video" onMouseEnter={enter} onMouseLeave={leave}>
      {thumb && <img src={thumb.url} alt={t('Frame from {name}', { name: item.name })} draggable={false} />}
      {playing && <video src={src} muted autoPlay loop playsInline aria-hidden="true" />}
      {!playing && <span className="play-badge" aria-hidden="true"><Play size={18} fill="currentColor" /></span>}
      {duration && <span className="tp-duration">{duration}</span>}
    </div>
  );
}

/** The grid card's preview area for anything that isn't an image or a rendered PDF page. */
export default function CardPreview({ item }) {
  const t = getFileType(item.ext);
  if (t.category === 'video') return <VideoPreview item={item} />;
  return <DocumentPreview item={item} t={t} />;
}

function DocumentPreview({ item, t }) {
  const content = useCardContent(item);
  if (content === 'loading') return <div className="tp-page" aria-hidden="true" />;
  if (content?.kind === 'rich') return <Suspense fallback={<div className="tp-page" aria-hidden="true" />}><DocThumb html={content.html} /></Suspense>;
  if (content?.kind === 'doc' && content.paras.length) return <DocPage paras={content.paras} />;
  if (content?.kind === 'code' && content.text.trim()) return <pre className="tp-code" aria-hidden="true">{content.text}</pre>;
  if (content?.kind === 'sheet' && content.rows.length) return <SheetPage rows={content.rows} />;
  if (content?.kind === 'slide' && (content.title || content.body)) return <SlidePage title={content.title} body={content.body} color={t.color} />;
  return (
    <div className="card-icon-thumb">
      <FileGlyph ext={item.ext} size={56} />
    </div>
  );
}

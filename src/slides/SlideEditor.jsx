import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ClipboardPaste, Scissors, Copy, Paintbrush, Undo2, Redo2, Bold, Italic, Underline, Strikethrough, Baseline, Highlighter, RemoveFormatting,
  CaseSensitive, AArrowUp, AArrowDown, List, ListOrdered, IndentDecrease, IndentIncrease, ChevronsUpDown, AlignLeft, AlignCenter, AlignRight,
  AlignJustify, AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, Shapes, Layers, Sparkles, PaintBucket, PenLine,
  Search, Replace, MousePointer2, Plus, LayoutTemplate, RotateCcw, Image as ImageIcon, Type, Table, Omega, Palette as PaletteIcon, Ratio,
  Play, MonitorPlay, EyeOff, Eye, ZoomIn, ZoomOut, Maximize, Grid3x3, StickyNote, LayoutGrid, Square, FileDown, Printer, Save, X, ChevronDown,
  ChevronUp, ChevronLeft, ChevronRight, Trash2, CopyPlus, ArrowUpToLine, ArrowDownToLine, BringToFront, SendToBack, AlignStartVertical,
  AlignCenterVertical, AlignEndVertical, AlignStartHorizontal, AlignCenterHorizontal, AlignEndHorizontal, RotateCw, FlipHorizontal2, FlipVertical2,
  Minus, Wand2, Clock,
} from 'lucide-react';
import { keep, Btn, Group, Drop, MenuItem, Palette, Combo, useMenuDismiss, useMenuPlacement, useRibbonFit } from '../editor/ribbon';
import { imageToDataUrl } from '../editor/images';
import { sanitizeHtml } from '../editor/richText';
import { saveBlob } from '../utils/exporters';
import {
  SIZES, THEMES, LAYOUTS, PROMPT, GEOMS, TRANSITIONS, themeOf, themeDecor, textDefaults, geomPath, newSlide, applyLayout, layoutShapes, uid,
  normalizeDeck, cloneDeck, deckToPptx, shapeText,
} from './deck';

const FONTS = ['Aptos', 'Aptos Display', 'Arial', 'Arial Black', 'Calibri', 'Cambria', 'Century Gothic', 'Consolas', 'Courier New', 'Georgia', 'Impact', 'Segoe UI', 'Segoe UI Semibold', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
const SIZES_PT = [8, 9, 10, 10.5, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 40, 44, 48, 54, 60, 66, 72, 80, 88, 96];
const HIGHLIGHTS = ['#FFFF00', '#00FF00', '#00FFFF', '#FF00FF', '#FF0000', '#0000FF', '#C0C0C0'];
const QUICK_STYLES = [
  { name: 'Colored Fill - Blue', fill: '#156082', line: { color: '#0E4560', w: 1 }, color: '#FFFFFF' },
  { name: 'Colored Fill - Orange', fill: '#E97132', line: { color: '#B5531F', w: 1 }, color: '#FFFFFF' },
  { name: 'Colored Fill - Green', fill: '#196B24', line: { color: '#114A19', w: 1 }, color: '#FFFFFF' },
  { name: 'Colored Fill - Purple', fill: '#A02B93', line: { color: '#721E69', w: 1 }, color: '#FFFFFF' },
  { name: 'Subtle Fill - Blue', fill: '#C0E4F5', line: { color: '#156082', w: 1 }, color: '#0E2841' },
  { name: 'Subtle Fill - Orange', fill: '#FBE2D5', line: { color: '#E97132', w: 1 }, color: '#7C2D12' },
  { name: 'Outline - Blue', fill: 'none', line: { color: '#156082', w: 2 }, color: '#156082' },
  { name: 'Intense - Dark', fill: '#0E2841', line: 'none', color: '#FFFFFF', shadow: true },
];
const SYMBOLS = ['©', '®', '™', '€', '£', '¥', '°', '±', '×', '÷', '≠', '≤', '≥', '∞', '•', '…', '—', '→', '←', '↑', '↓', '✓', '✗', '★', '♥', '½', 'α', 'β', 'π', 'Σ', 'Ω', 'µ'];
const SHAPE_GALLERY = [['line', 'Line'], ['arrow', 'Line Arrow'], ['textbox', 'Text Box'], ...Object.entries(GEOMS)];

/* ---------------- Rendering ---------------- */

let cssAdded = false;
export const SLIDE_CSS = `
.pp-slide-view{position:relative;overflow:hidden;font-family:Aptos,Calibri,'Segoe UI',Arial,sans-serif;color:#000;}
.pp-shape{position:absolute;box-sizing:border-box;}
.pp-geom{position:absolute;inset:0;box-sizing:border-box;}
.pp-text{position:absolute;inset:0;display:flex;flex-direction:column;padding:4.8px 9.6px;box-sizing:border-box;line-height:1.12;overflow-wrap:break-word;outline:none;white-space:pre-wrap;}
.pp-text>*{flex:none;}
.pp-text p{margin:0;}
.pp-text ul,.pp-text ol{margin:0;padding-left:1.15em;}
.pp-text li{margin:0 0 0.25em;}
.pp-text ul ul,.pp-text ol ol{padding-left:1.1em;font-size:0.86em;}
.pp-text table{border-collapse:collapse;width:100%;table-layout:fixed;}
.pp-text td,.pp-text th{border:1px solid currentColor;padding:2px 6px;vertical-align:top;}
.pp-text th{font-weight:bold;}
.pp-prompt{color:#7f7f7f !important;}
.pp-text img{max-width:100%;}
`;
function useSlideCss() {
  useEffect(() => {
    if (cssAdded || document.getElementById('pp-slide-css')) { cssAdded = true; return; }
    const st = document.createElement('style');
    st.id = 'pp-slide-css';
    st.textContent = SLIDE_CSS;
    document.head.appendChild(st);
    cssAdded = true;
  }, []);
}

const darker = (hex, k = 0.72) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#0E4560';
  const n = parseInt(m[1], 16);
  const ch = (s) => Math.round(((n >> s) & 255) * k);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
};
const dashOf = (l) => (l?.dash === 'dash' ? '8 5' : l?.dash === 'dot' ? '2 4' : undefined);

function ShapeView({ shape: s, theme, prompts, editing, textRef }) {
  const d = textDefaults(s, theme);
  const flip = s.flipH || s.flipV ? `scale(${s.flipH ? -1 : 1},${s.flipV ? -1 : 1})` : undefined;
  const style = { left: s.x, top: s.y, width: Math.max(1, s.w), height: Math.max(1, s.h), transform: s.rot ? `rotate(${s.rot}deg)` : undefined, filter: s.shadow ? 'drop-shadow(3px 4px 5px rgba(0,0,0,0.38))' : undefined };
  if (s.kind === 'image') {
    const l = s.line && s.line !== 'none' ? s.line : null;
    return (
      <div className="pp-shape" style={style} data-id={s.id}>
        <img src={s.src} alt={s.alt || ''} draggable={false} style={{ width: '100%', height: '100%', display: 'block', transform: flip, border: l ? `${l.w}px ${l.dash === 'dot' ? 'dotted' : l.dash === 'dash' ? 'dashed' : 'solid'} ${l.color}` : undefined, boxSizing: 'border-box' }} />
      </div>
    );
  }
  if (s.kind === 'line') {
    const l = s.line && s.line !== 'none' ? s.line : { color: theme.accent, w: 2 };
    const [x1, y1, x2, y2] = [s.flipH ? s.w : 0, s.flipV ? s.h : 0, s.flipH ? 0 : s.w, s.flipV ? 0 : s.h];
    const mid = `ah-${s.id}`;
    return (
      <div className="pp-shape" style={{ ...style, width: Math.max(1, s.w), height: Math.max(1, s.h), overflow: 'visible' }} data-id={s.id}>
        <svg width={Math.max(1, s.w)} height={Math.max(1, s.h)} style={{ overflow: 'visible', position: 'absolute', left: 0, top: 0 }}>
          {s.geom === 'arrow' && <defs><marker id={mid} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill={l.color} /></marker></defs>}
          <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={l.color} strokeWidth={l.w || 2} strokeDasharray={dashOf(l)} markerEnd={s.geom === 'arrow' ? `url(#${mid})` : undefined} strokeLinecap="round" />
        </svg>
      </div>
    );
  }
  const isText = s.kind === 'text';
  const fill = isText ? (s.fill && s.fill !== 'none' ? s.fill : 'transparent') : s.fill === 'none' ? 'transparent' : s.fill || theme.accent;
  const line = isText ? (s.line && s.line !== 'none' ? s.line : null) : s.line === 'none' ? null : s.line || { color: darker(theme.accent), w: 1 };
  const path = !isText && geomPath(s.geom);
  const empty = !s.html || s.html === '<p><br></p>';
  const prompt = prompts && s.ph && empty && !editing;
  const textStyle = {
    fontFamily: `'${d.font}', Aptos, Calibri, sans-serif`, fontSize: `${d.size}pt`, color: d.color, textAlign: d.align,
    justifyContent: d.valign === 'middle' ? 'center' : d.valign === 'bottom' ? 'flex-end' : 'flex-start',
    fontWeight: d.b ? 700 : undefined, fontStyle: d.i ? 'italic' : undefined, textDecoration: d.u ? 'underline' : undefined,
    lineHeight: s.text?.lh || undefined, opacity: s.text?.muted ? 0.8 : undefined,
  };
  return (
    <div className="pp-shape" style={style} data-id={s.id}>
      {path ? (
        <svg className="pp-geom" viewBox="0 0 100 100" preserveAspectRatio="none" style={{ transform: flip, overflow: 'visible' }}>
          <path d={path} fill={fill} stroke={line ? line.color : 'none'} strokeWidth={line ? line.w : 0} strokeDasharray={dashOf(line)} vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <div className="pp-geom" style={{ background: fill, border: line ? `${line.w}px ${line.dash === 'dot' ? 'dotted' : line.dash === 'dash' ? 'dashed' : 'solid'} ${line.color}` : undefined, borderRadius: s.geom === 'ellipse' ? '50%' : s.geom === 'roundRect' ? Math.min(s.w, s.h) * 0.17 : undefined }} />
      )}
      {(isText || s.html || editing) && (editing ? (
        <div key="edit" ref={textRef} className="pp-text pp-editing" style={textStyle} contentEditable suppressContentEditableWarning spellCheck role="textbox" aria-multiline="true" aria-label="Shape text" />
      ) : prompt ? (
        <div key="prompt" className="pp-text pp-prompt" style={{ ...textStyle, color: undefined }}>{s.ph === 'body' ? <ul><li>{PROMPT.body}</li></ul> : <p>{PROMPT[s.ph] || PROMPT.body}</p>}</div>
      ) : (
        <div key="view" className="pp-text" style={textStyle} dangerouslySetInnerHTML={{ __html: s.html || '' }} />
      ))}
    </div>
  );
}

/** One slide drawn at its design size (callers scale it). */
export function SlideView({ deck, slide, prompts = false, editingId = null, textRef }) {
  const theme = themeOf(deck);
  const { w, h } = SIZES[deck.size] || SIZES['16:9'];
  return (
    <div className="pp-slide-view" style={{ width: w, height: h, background: slide.bg || theme.bg }}>
      {themeDecor(theme, deck).map((s, i) => <ShapeView key={`deco${i}`} shape={{ ...s, id: `deco${i}` }} theme={theme} />)}
      {slide.shapes.map((s) => <ShapeView key={s.id} shape={s} theme={theme} prompts={prompts} editing={editingId === s.id} textRef={editingId === s.id ? textRef : undefined} />)}
    </div>
  );
}

function Thumb({ deck, slide, width }) {
  const { w, h } = SIZES[deck.size] || SIZES['16:9'];
  const k = width / w;
  return (
    <div className="pp-thumb-box" style={{ width, height: h * k }} aria-hidden="true">
      <div style={{ transform: `scale(${k})`, transformOrigin: '0 0', width: w, height: h, pointerEvents: 'none' }}><SlideView deck={deck} slide={slide} /></div>
    </div>
  );
}

/* ---------------- HTML helpers for whole-shape formatting ---------------- */

function editHtml(html, fn) {
  const doc = new DOMParser().parseFromString(`<body>${html || ''}</body>`, 'text/html');
  fn(doc.body);
  return sanitizeHtml(doc.body.innerHTML);
}
const stripProp = (root, prop) => root.querySelectorAll('[style]').forEach((el) => { el.style.removeProperty(prop); if (!el.getAttribute('style')) el.removeAttribute('style'); });
const unwrap = (root, sel) => root.querySelectorAll(sel).forEach((el) => el.replaceWith(...el.childNodes));
const caseOf = (mode, text) => {
  let out = ''; let start = true; let word = true;
  for (const c of text) {
    const L = /\p{L}/u.test(c);
    let n = c;
    if (mode === 'upper') n = c.toUpperCase(); else if (mode === 'lower') n = c.toLowerCase(); else if (mode === 'toggle') n = c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase();
    else if (mode === 'title') n = word ? c.toUpperCase() : c.toLowerCase(); else if (mode === 'sentence') n = L && start ? c.toUpperCase() : c.toLowerCase();
    if (n.length !== 1) n = c;
    out += n;
    if (L) { start = false; word = false; } else word = /[\s\-–—/(]/.test(c);
    if (/[.!?]/.test(c)) start = true;
  }
  return out;
};

/* ---------------- Slide show ---------------- */

function SlideShow({ deck, start, onClose }) {
  useSlideCss();
  const order = useMemo(() => deck.slides.map((s, i) => i).filter((i) => !deck.slides[i].hidden || i === start), [deck, start]);
  const [pos, setPos] = useState(() => Math.max(0, order.indexOf(start)));
  const [prev, setPrev] = useState(null);
  const [view, setView] = useState({ w: window.innerWidth, h: window.innerHeight });
  const [idle, setIdle] = useState(false);
  const root = useRef(null);
  const { w, h } = SIZES[deck.size];
  const k = Math.min(view.w / w, view.h / h);
  const ended = pos >= order.length;
  const go = (d) => {
    setPos((p) => {
      const n = Math.max(0, Math.min(order.length, p + d));
      if (n !== p && n < order.length) setPrev({ i: order[p] ?? null, key: Date.now(), dir: d });
      return n;
    });
  };
  useEffect(() => {
    const el = root.current;
    el?.focus();
    el?.requestFullscreen?.().catch(() => {});
    const onResize = () => setView({ w: window.innerWidth, h: window.innerHeight });
    const onFs = () => { if (!document.fullscreenElement && el?.isConnected) onClose(); };
    window.addEventListener('resize', onResize);
    document.addEventListener('fullscreenchange', onFs);
    return () => { window.removeEventListener('resize', onResize); document.removeEventListener('fullscreenchange', onFs); if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!prev) return undefined; const t = setTimeout(() => setPrev(null), (deck.slides[order[pos]]?.transition?.dur || 0.6) * 1000 + 50); return () => clearTimeout(t); }, [prev]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setIdle(false); const t = setTimeout(() => setIdle(true), 2500); return () => clearTimeout(t); }, [pos]);
  const onKey = (e) => {
    e.stopPropagation();
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter', 'n', 'N'].includes(e.key)) { e.preventDefault(); if (ended) onClose(); else go(1); }
    else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', 'p', 'P'].includes(e.key)) { e.preventDefault(); go(-1); }
    else if (e.key === 'Home') { e.preventDefault(); setPos(0); } else if (e.key === 'End') { e.preventDefault(); setPos(order.length - 1); }
    else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
  };
  const cur = deck.slides[order[pos]];
  const tr = cur?.transition || { type: 'none' };
  const layer = (sl, cls, key) => (
    <div key={key} className={`pp-show-slide ${cls}`} style={{ width: w * k, height: h * k, animationDuration: `${tr.dur || 0.6}s` }}>
      <div style={{ transform: `scale(${k})`, transformOrigin: '0 0', width: w, height: h }}><SlideView deck={deck} slide={sl} /></div>
    </div>
  );
  return createPortal(
    <div className={`pp-show ${idle ? 'idle' : ''}`} ref={root} tabIndex={-1} onKeyDown={onKey} role="dialog" aria-label="Slide show"
      onMouseMove={() => setIdle(false)} onClick={(e) => { if (!e.target.closest('.pp-show-bar')) { if (ended) onClose(); else go(1); } }}
      onContextMenu={(e) => { e.preventDefault(); go(-1); }}>
      {ended ? <div className="pp-show-end">End of slide show, click to exit.</div> : (
        <div className="pp-show-stage" style={{ width: w * k, height: h * k }}>
          {prev && prev.i != null && tr.type !== 'none' && layer(deck.slides[prev.i], `out t-${tr.type}`, `p${prev.key}`)}
          {layer(cur, prev && tr.type !== 'none' ? `in t-${tr.type} ${prev.dir < 0 ? 'back' : ''}` : '', `c${order[pos]}`)}
        </div>
      )}
      <div className="pp-show-bar" role="toolbar" aria-label="Slide show controls">
        <button type="button" onClick={() => go(-1)} aria-label="Previous slide"><ChevronLeft size={18} /></button>
        <span>{Math.min(pos + 1, order.length)} / {order.length}</span>
        <button type="button" onClick={() => go(1)} aria-label="Next slide"><ChevronRight size={18} /></button>
        <button type="button" onClick={onClose} aria-label="End show"><X size={18} /></button>
      </div>
    </div>,
    document.body,
  );
}

/* ---------------- Printing ---------------- */

async function printDeck(deck, title) {
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { w, h } = SIZES[deck.size];
  const pages = deck.slides.filter((s) => !s.hidden).map((s) => `<div class="page">${renderToStaticMarkup(<SlideView deck={deck} slide={s} />)}</div>`).join('');
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>${String(title).replace(/</g, '&lt;')}</title><style>@page{size:${w / 96}in ${h / 96}in;margin:0}html,body{margin:0}.page{width:${w}px;height:${h}px;overflow:hidden;break-after:page;page-break-after:always}*{-webkit-print-color-adjust:exact;print-color-adjust:exact}${SLIDE_CSS}</style></head><body>${pages}</body></html>`);
  doc.close();
  const done = () => setTimeout(() => frame.remove(), 1000);
  frame.contentWindow.addEventListener('afterprint', done);
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(done, 60000); }, 300);
}

/* ---------------- Editor ---------------- */

/**
 * PowerPoint-style presentation editor. `deck` is read when it opens; changes go to onChange(deck).
 * readOnly shows the slides (rail, slide, notes, slide show) without editing.
 */
export default function SlideEditor({ deck: initial, onChange, name = 'Presentation', onSave, toast = () => {}, readOnly = false }) {
  useSlideCss();
  const deckRef = useRef(null);
  if (!deckRef.current) deckRef.current = normalizeDeck(cloneDeck(initial));
  const deck = deckRef.current;
  const [, setVer] = useState(0);
  const [cur, setCur] = useState(0);
  const [sel, setSel] = useState([]);
  const [editing, setEditing] = useState(null);
  const [tab, setTab] = useState('home');
  const [menu, setMenu] = useState(null);
  const [zoom, setZoom] = useState('fit');
  const [stage, setStage] = useState({ w: 900, h: 500 });
  const [notesOpen, setNotesOpen] = useState(() => !readOnly || deck.slides.some((s) => s.notes));
  const [sorter, setSorter] = useState(false);
  const [show, setShow] = useState(null);
  const [guides, setGuides] = useState([]);
  const [marquee, setMarquee] = useState(null);
  const [insertMode, setInsertMode] = useState(null);
  const [gridlines, setGridlines] = useState(false);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [find, setFind] = useState({ open: false, replace: false, text: '', repl: '', matchCase: false, idx: 0 });
  const [dragSlide, setDragSlide] = useState(null);
  const [fontColor, setFontColor] = useState('#C00000');
  const [hiColor, setHiColor] = useState('#FFFF00');
  const [fillColor, setFillColor] = useState('#156082');
  const [lineColor, setLineColor] = useState('#000000');
  const [ctx, setCtx] = useState(null);
  const rootRef = useRef(null);
  const ribbonRef = useRef(null);
  const stageRef = useRef(null);
  const canvasRef = useRef(null);
  const textRef = useRef(null);
  const draftRef = useRef(null);
  const rangeRef = useRef(null);
  const fileInput = useRef(null);
  const clip = useRef(null);
  const painter = useRef(null);
  const findInput = useRef(null);
  const history = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const live = useRef({});
  live.current = { cur, sel, editing };
  useMenuDismiss(menu, setMenu);
  useMenuPlacement(rootRef, menu, setMenu);
  useRibbonFit(ribbonRef, `${tab}:${readOnly}`);

  const slide = deck.slides[Math.min(cur, deck.slides.length - 1)];
  const theme = themeOf(deck);
  const { w: SW, h: SH } = SIZES[deck.size];
  const fit = Math.max(0.1, Math.min((stage.w - 48) / SW, (stage.h - 40) / SH));
  const scale = zoom === 'fit' ? fit : zoom;
  const selShapes = slide.shapes.filter((s) => sel.includes(s.id));
  const one = selShapes.length === 1 ? selShapes[0] : null;

  if (!history.current) history.current = { stack: [{ json: readOnly ? '' : JSON.stringify(deck), cur: 0, sel: [] }], i: 0 };

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setStage({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setStage({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, [sorter]);

  /* ----- Changes & history ----- */
  const syncHist = () => { const h = history.current; setHist({ undo: h.i > 0, redo: h.i < h.stack.length - 1 }); };
  const record = () => {
    const h = history.current;
    const json = JSON.stringify(deckRef.current);
    if (h.stack[h.i]?.json === json) return;
    h.stack = h.stack.slice(0, h.i + 1);
    h.stack.push({ json, cur: live.current.cur, sel: live.current.sel });
    if (h.stack.length > 80) h.stack.shift();
    h.i = h.stack.length - 1;
    syncHist();
  };
  const changed = () => { record(); setVer((v) => v + 1); onChangeRef.current?.(deckRef.current); };
  /** Change the deck (fn gets the deck and the current slide), then record it for undo and report it. */
  const mutate = (fn) => {
    if (readOnly) return;
    fn(deckRef.current, deckRef.current.slides[live.current.cur]);
    changed();
  };
  const restore = (e) => {
    deckRef.current = normalizeDeck(JSON.parse(e.json));
    setCur(Math.min(e.cur, deckRef.current.slides.length - 1));
    setSel(e.sel || []);
    setEditing(null);
    setVer((v) => v + 1);
    onChangeRef.current?.(deckRef.current);
    syncHist();
  };
  const undo = () => { commitText(); const h = history.current; if (h.i > 0) { h.i -= 1; restore(h.stack[h.i]); } };
  const redo = () => { const h = history.current; if (h.i < h.stack.length - 1) { h.i += 1; restore(h.stack[h.i]); } };
  const updShapes = (ids, fn) => mutate((_, sl) => { sl.shapes = sl.shapes.map((s) => (ids.includes(s.id) ? fn({ ...s, text: { ...(s.text || {}) } }) || s : s)); });
  const focusCanvas = () => setTimeout(() => canvasRef.current?.focus({ preventScroll: true }), 0);

  /* ----- Text editing ----- */
  const commitText = () => {
    const id = live.current.editing;
    if (!id) return;
    const el = textRef.current;
    const html = el ? sanitizeHtml(el.innerHTML.replace(/\u200B/g, '')) : draftRef.current;
    setEditing(null);
    draftRef.current = null;
    const sh = deckRef.current.slides[live.current.cur]?.shapes.find((s) => s.id === id);
    if (!sh) return;
    const clean = html === '<p><br></p>' || html === '<ul><li><br></li></ul>' || !el?.textContent.trim() && !/<img|<table/.test(html) ? '' : html;
    if (clean !== (sh.html || '')) updShapes([id], (s) => ({ ...s, html: clean }));
  };
  const startEditing = (id, at) => {
    if (readOnly) return;
    commitText();
    setSel([id]);
    setEditing(id);
    pendingCaret.current = at || null;
  };
  const pendingCaret = useRef(null);
  useLayoutEffect(() => {
    if (!editing) return;
    const el = textRef.current;
    const sh = slide.shapes.find((s) => s.id === editing);
    if (!el || !sh) return;
    el.innerHTML = sh.html || (sh.ph === 'body' ? '<ul><li><br></li></ul>' : '<p><br></p>');
    el.focus({ preventScroll: true });
    const sel2 = window.getSelection();
    let r = null;
    const at = pendingCaret.current;
    if (at && document.caretRangeFromPoint) { const p = document.caretRangeFromPoint(at.x, at.y); if (p && el.contains(p.startContainer)) r = p; }
    if (!r) { r = document.createRange(); r.selectNodeContents(el); r.collapse(false); }
    sel2.removeAllRanges(); sel2.addRange(r);
    rangeRef.current = r.cloneRange();
    pendingCaret.current = null;
  }, [editing]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const onSel = () => { const s = window.getSelection(); if (s.rangeCount && textRef.current?.contains(s.getRangeAt(0).commonAncestorContainer)) rangeRef.current = s.getRangeAt(0).cloneRange(); };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);
  const restoreRange = () => {
    const el = textRef.current;
    if (!el) return null;
    el.focus({ preventScroll: true });
    const s = window.getSelection();
    if (rangeRef.current && el.contains(rangeRef.current.commonAncestorContainer)) { s.removeAllRanges(); s.addRange(rangeRef.current); }
    return s.rangeCount ? s.getRangeAt(0) : null;
  };
  /** Apply inline CSS to the selected text (Word-style "font" trick so every browser wraps it the same way). */
  const inlineStyle = (styles) => {
    const r = restoreRange();
    if (!r) return;
    if (r.collapsed) {
      const span = document.createElement('span');
      Object.entries(styles).forEach(([k2, v]) => span.style.setProperty(k2, v));
      span.textContent = '\u200B';
      r.insertNode(span);
      const nr = document.createRange(); nr.setStart(span.firstChild, 1); nr.collapse(true);
      const s = window.getSelection(); s.removeAllRanges(); s.addRange(nr);
      return;
    }
    document.execCommand('styleWithCSS', false, false);
    document.execCommand('fontName', false, 'pp-mark');
    document.execCommand('styleWithCSS', false, true);
    const made = [];
    textRef.current.querySelectorAll('font[face="pp-mark"]').forEach((f) => {
      const span = document.createElement('span');
      span.append(...f.childNodes);
      span.querySelectorAll('[style]').forEach((x) => Object.keys(styles).forEach((k2) => x.style.removeProperty(k2)));
      Object.entries(styles).forEach(([k2, v]) => span.style.setProperty(k2, v));
      f.replaceWith(span);
      made.push(span);
    });
    if (made.length) { const nr = document.createRange(); nr.setStart(made[0], 0); const last = made[made.length - 1]; nr.setEnd(last, last.childNodes.length); const s = window.getSelection(); s.removeAllRanges(); s.addRange(nr); }
  };
  const selectedBlocks = () => {
    const r = restoreRange();
    const el = textRef.current;
    if (!r || !el) return [];
    const all = [...el.querySelectorAll('p,li,div')].filter((b) => r.intersectsNode(b) && b !== el);
    const leaves = all.filter((b) => !all.some((o) => o !== b && b.contains(o)));
    if (leaves.length) return leaves;
    const n = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement;
    const b = n?.closest('p,li,div');
    return b && el.contains(b) && b !== el ? [b] : [];
  };
  /** Bullets / numbering inside the text being edited (built here; the browser's list command nests lists inside paragraphs). */
  const listInEdit = (tag) => {
    const el = textRef.current;
    const blocks = selectedBlocks();
    if (!el || !blocks.length) return;
    const want = tag.toUpperCase();
    if (blocks.every((b) => b.tagName === 'LI' && b.parentElement.tagName === want)) {
      for (const li of blocks) {
        const list = li.parentElement;
        const after = [...list.children].slice([...list.children].indexOf(li) + 1);
        const p = document.createElement('p'); p.append(...li.childNodes); if (!p.firstChild) p.innerHTML = '<br>';
        list.after(p); li.remove();
        if (after.length) { const rest = document.createElement(list.tagName.toLowerCase()); rest.append(...after); p.after(rest); }
        if (!list.children.length) list.remove();
      }
    } else {
      let list = null;
      for (const b of blocks) {
        if (b.tagName === 'LI') { if (b.parentElement.tagName !== want) { const n = document.createElement(tag); n.append(...b.parentElement.childNodes); b.parentElement.replaceWith(n); } continue; }
        const li = document.createElement('li'); li.append(...b.childNodes); if (!li.firstChild) li.innerHTML = '<br>';
        if (!list || list.nextSibling !== b) { list = document.createElement(tag); b.before(list); }
        list.append(li); b.remove();
      }
    }
  };

  /* ----- Formatting: in the text being edited, or on whole selected shapes ----- */
  const textShapes = () => selShapes.filter((s) => s.kind === 'text' || s.kind === 'shape');
  const fmtText = (kind, value) => {
    if (editing) {
      const cmd = { b: 'bold', i: 'italic', u: 'underline', s: 'strikeThrough' }[kind];
      if (cmd) { restoreRange(); document.execCommand('styleWithCSS', false, false); document.execCommand(cmd); return; }
      if (kind === 'size') { inlineStyle({ 'font-size': `${value}pt` }); return; }
      if (kind === 'font') { inlineStyle({ 'font-family': `'${value}'` }); return; }
      if (kind === 'color') { restoreRange(); document.execCommand('styleWithCSS', false, true); document.execCommand('foreColor', false, value); return; }
      if (kind === 'hl') { restoreRange(); document.execCommand('styleWithCSS', false, true); document.execCommand('hiliteColor', false, value || 'transparent'); return; }
      if (kind === 'align') { selectedBlocks().forEach((b) => { b.style.textAlign = value; }); return; }
      if (kind === 'lh') { selectedBlocks().forEach((b) => { b.style.lineHeight = value; }); return; }
      if (kind === 'list') { listInEdit(value); return; }
      if (kind === 'clear') { restoreRange(); document.execCommand('removeFormat'); return; }
      if (kind === 'case') {
        const r = restoreRange();
        if (!r || r.collapsed) return;
        const walker = document.createTreeWalker(textRef.current, NodeFilter.SHOW_TEXT);
        const segs = [];
        for (let t = walker.nextNode(); t; t = walker.nextNode()) { if (!r.intersectsNode(t)) continue; const a = t === r.startContainer ? r.startOffset : 0; const b = t === r.endContainer ? r.endOffset : t.nodeValue.length; if (b > a) segs.push({ t, a, b }); }
        const out = caseOf(value, segs.map((g) => g.t.nodeValue.slice(g.a, g.b)).join(''));
        let i = 0;
        segs.forEach((g) => { const n = g.b - g.a; g.t.nodeValue = g.t.nodeValue.slice(0, g.a) + out.slice(i, i + n) + g.t.nodeValue.slice(g.b); i += n; });
        return;
      }
      if (kind === 'grow') {
        const cur2 = parseFloat(getComputedStyle(rangeRef.current?.startContainer.parentElement || textRef.current).fontSize) * 0.75;
        const next = value > 0 ? SIZES_PT.find((x) => x > cur2 + 0.1) || cur2 + 8 : [...SIZES_PT].reverse().find((x) => x < cur2 - 0.1) || Math.max(1, cur2 - 2);
        inlineStyle({ 'font-size': `${next}pt` });
        return;
      }
      if (kind === 'indent') { const lis = selectedBlocks().filter((b) => b.tagName === 'LI'); lis.forEach((li) => { if (value > 0) { const prev = li.previousElementSibling; if (prev) { let sub = [...prev.children].find((c) => c.tagName === 'UL' || c.tagName === 'OL'); if (!sub) { sub = document.createElement(li.parentElement.tagName.toLowerCase()); prev.append(sub); } sub.append(li); } } else { const parentLi = li.parentElement.parentElement; if (parentLi?.tagName === 'LI') parentLi.after(li); } }); return; }
      return;
    }
    const ids = textShapes().map((s) => s.id);
    if (!ids.length) return;
    updShapes(ids, (s) => {
      const d = textDefaults(s, theme);
      switch (kind) {
        case 'b': case 'i': case 'u': {
          const on = !d[kind];
          s.text[kind] = on;
          s.html = editHtml(s.html, (r) => { unwrap(r, { b: 'b,strong', i: 'i,em', u: 'u' }[kind]); stripProp(r, { b: 'font-weight', i: 'font-style', u: 'text-decoration' }[kind]); });
          break;
        }
        case 's': s.html = editHtml(s.html, (r) => { const had = r.querySelector('s'); if (had) unwrap(r, 's'); else r.querySelectorAll('p,li').forEach((p) => { const x = r.ownerDocument.createElement('s'); x.append(...p.childNodes); p.append(x); }); }); break;
        case 'size': s.text.size = Number(value); s.html = editHtml(s.html, (r) => stripProp(r, 'font-size')); break;
        case 'grow': {
          const curSize = d.size;
          const next = value > 0 ? SIZES_PT.find((x) => x > curSize) || curSize + 8 : [...SIZES_PT].reverse().find((x) => x < curSize) || Math.max(1, curSize - 2);
          const k = next / curSize;
          s.text.size = next;
          s.html = editHtml(s.html, (r) => r.querySelectorAll('[style]').forEach((el) => { const m = /([\d.]+)pt/.exec(el.style.fontSize || ''); if (m) el.style.fontSize = `${Math.round(Number(m[1]) * k * 2) / 2}pt`; }));
          break;
        }
        case 'font': s.text.font = value; s.html = editHtml(s.html, (r) => stripProp(r, 'font-family')); break;
        case 'color': s.text.color = value; s.html = editHtml(s.html, (r) => stripProp(r, 'color')); break;
        case 'hl': s.html = editHtml(s.html, (r) => { stripProp(r, 'background-color'); if (value) r.querySelectorAll('p,li').forEach((p) => { const x = r.ownerDocument.createElement('span'); x.style.backgroundColor = value; x.append(...p.childNodes); p.append(x); }); }); break;
        case 'align': s.text.align = value; s.html = editHtml(s.html, (r) => stripProp(r, 'text-align')); break;
        case 'valign': s.text.valign = value; break;
        case 'lh': s.text.lh = value; s.html = editHtml(s.html, (r) => stripProp(r, 'line-height')); break;
        case 'clear': s.text = { size: s.text.size, align: s.ph ? s.text.align : undefined, valign: s.text.valign }; s.html = editHtml(s.html, (r) => { unwrap(r, 'b,strong,i,em,u,s,span'); r.querySelectorAll('[style]').forEach((x) => x.removeAttribute('style')); }); break;
        case 'case': s.html = editHtml(s.html, (r) => { const tw = r.ownerDocument.createTreeWalker(r, NodeFilter.SHOW_TEXT); const nodes = []; for (let t = tw.nextNode(); t; t = tw.nextNode()) nodes.push(t); const out = caseOf(value, nodes.map((t) => t.nodeValue).join('')); let i = 0; nodes.forEach((t) => { const n = t.nodeValue.length; t.nodeValue = out.slice(i, i + n); i += n; }); }); break;
        case 'list': s.html = editHtml(s.html, (r) => {
          const tag = value.toUpperCase();
          const lists = [...r.querySelectorAll(':scope > ul, :scope > ol')];
          if (lists.length && lists.every((l) => l.tagName === tag) && !r.querySelector(':scope > p')) {
            lists.forEach((l) => { const frag = r.ownerDocument.createDocumentFragment(); [...l.children].forEach((li) => { const p = r.ownerDocument.createElement('p'); p.append(...li.childNodes); frag.append(p); }); l.replaceWith(frag); });
          } else {
            const items = [...r.childNodes].flatMap((n) => (n.nodeType === 1 && (n.tagName === 'UL' || n.tagName === 'OL') ? [...n.children].map((li) => [...li.childNodes]) : n.nodeType === 1 ? [[...n.childNodes]] : n.nodeValue?.trim() ? [[n]] : []));
            const list = r.ownerDocument.createElement(value);
            items.forEach((kids) => { const li = r.ownerDocument.createElement('li'); li.append(...kids); list.append(li); });
            r.replaceChildren(list);
          }
        }); break;
        case 'indent': s.text.size = Math.max(8, d.size + (value > 0 ? -2 : 2)); break;
        default: break;
      }
      return s;
    });
  };
  const fmtShape = (patch) => updShapes(sel, (s) => ({ ...s, ...patch }));

  /* ----- Slides ----- */
  const goSlide = (i) => { commitText(); setCur(Math.max(0, Math.min(i, deckRef.current.slides.length - 1))); setSel([]); };
  const addSlide = (layout) => {
    commitText();
    const at = cur + 1;
    const lay = layout || (slide.layout === 'title' ? 'content' : LAYOUTS[slide.layout] ? slide.layout : 'content');
    mutate((d) => { d.slides.splice(at, 0, newSlide(d, lay === 'title' && d.slides.length ? 'content' : lay)); });
    setCur(at); setSel([]);
  };
  const duplicateSlide = (i = cur) => { commitText(); mutate((d) => { const c = cloneDeck(d.slides[i]); c.id = uid('sl'); c.shapes.forEach((s) => { s.id = uid('sh'); }); d.slides.splice(i + 1, 0, c); }); setCur(i + 1); setSel([]); };
  const deleteSlide = (i = cur) => {
    commitText();
    if (deckRef.current.slides.length < 2) { mutate((d) => { d.slides = [newSlide(d, 'title')]; }); setCur(0); return; }
    mutate((d) => { d.slides.splice(i, 1); });
    setCur(Math.min(i, deckRef.current.slides.length - 1)); setSel([]);
  };
  const moveSlide = (from, to) => { if (from === to || to < 0) return; mutate((d) => { const [x] = d.slides.splice(from, 1); d.slides.splice(to > from ? to - 1 : to, 0, x); }); setCur(to > from ? to - 1 : to); };
  const setLayout = (layout) => { commitText(); mutate((d, sl) => { d.slides[cur] = applyLayout(sl, layout, d); }); setSel([]); };
  const resetSlide = () => mutate((d, sl) => {
    const fresh = layoutShapes(sl.layout, d);
    let i = 0;
    sl.shapes = sl.shapes.map((s) => { if (!s.ph) return s; const f = fresh[i++]; return f ? { ...s, x: f.x, y: f.y, w: f.w, h: f.h, rot: 0, text: { ...f.text } } : s; });
  });
  const setTheme = (k) => mutate((d) => { d.theme = k; });
  const setSize = (sz) => {
    if (sz === deck.size) return;
    const k = SIZES[sz].w / SIZES[deck.size].w;
    mutate((d) => { d.size = sz; d.slides.forEach((s) => s.shapes.forEach((sh) => { sh.x = Math.round(sh.x * k); sh.w = Math.round(sh.w * k); })); });
  };

  /* ----- Shapes ----- */
  const addShapes = (shapes, { edit } = {}) => {
    commitText();
    mutate((_, sl) => { sl.shapes.push(...shapes); });
    setSel(shapes.map((s) => s.id));
    if (edit) setTimeout(() => startEditing(shapes[0].id), 0); else focusCanvas();
  };
  const makeShape = (kind, x, y, w, h, extra = {}) => {
    if (kind === 'textbox') return { id: uid('sh'), kind: 'text', x, y, w: Math.max(w, 40), h: Math.max(h, 40), rot: 0, html: '', text: { size: 18 } };
    if (kind === 'line' || kind === 'arrow') return { id: uid('sh'), kind: 'line', geom: kind, x, y, w, h, rot: 0, line: { color: theme.accent, w: 2 }, ...extra };
    return { id: uid('sh'), kind: 'shape', geom: kind, x, y, w, h, rot: 0, html: '', text: {}, ...extra };
  };
  const pickShape = (kind) => { setMenu(null); setInsertMode(kind); toast(kind === 'textbox' ? 'Click or drag on the slide to add a text box' : 'Drag on the slide to draw the shape (or click for the default size)', { type: 'info' }); focusCanvas(); };
  const deleteShapes = () => { if (!sel.length) return; mutate((_, sl) => { sl.shapes = sl.shapes.filter((s) => !sel.includes(s.id)); }); setSel([]); };
  const duplicateShapes = () => {
    if (!sel.length) return;
    const copies = selShapes.map((s) => ({ ...cloneDeck(s), id: uid('sh'), x: s.x + 20, y: s.y + 20, ph: null }));
    addShapes(copies);
  };
  const arrange = (op) => mutate((_, sl) => {
    const ids = new Set(sel);
    const picked = sl.shapes.filter((s) => ids.has(s.id));
    const rest = sl.shapes.filter((s) => !ids.has(s.id));
    if (op === 'front') sl.shapes = [...rest, ...picked];
    else if (op === 'back') sl.shapes = [...picked, ...rest];
    else {
      const arr = [...sl.shapes];
      const order = op === 'forward' ? [...arr.keys()].reverse() : [...arr.keys()];
      for (const i of order) {
        if (!ids.has(arr[i].id)) continue;
        const j = op === 'forward' ? i + 1 : i - 1;
        if (j < 0 || j >= arr.length || ids.has(arr[j].id)) continue;
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      sl.shapes = arr;
    }
  });
  const align = (how) => {
    if (!sel.length) return;
    const box = selShapes.length > 1 ? bounds(selShapes) : { x: 0, y: 0, w: SW, h: SH };
    updShapes(sel, (s) => {
      if (how === 'left') s.x = box.x; if (how === 'center') s.x = box.x + (box.w - s.w) / 2; if (how === 'right') s.x = box.x + box.w - s.w;
      if (how === 'top') s.y = box.y; if (how === 'middle') s.y = box.y + (box.h - s.h) / 2; if (how === 'bottom') s.y = box.y + box.h - s.h;
      s.x = Math.round(s.x); s.y = Math.round(s.y);
      return s;
    });
  };
  const distribute = (axis) => {
    if (selShapes.length < 3) { toast('Select three or more shapes to distribute them', { type: 'info' }); return; }
    const [pos, size] = axis === 'h' ? ['x', 'w'] : ['y', 'h'];
    const sorted = [...selShapes].sort((a, b) => a[pos] - b[pos]);
    const first = sorted[0]; const last = sorted[sorted.length - 1];
    const gap = (last[pos] + last[size] - first[pos] - sorted.reduce((t, s) => t + s[size], 0)) / (sorted.length - 1);
    let at = first[pos];
    const target = {};
    sorted.forEach((s) => { target[s.id] = Math.round(at); at += s[size] + gap; });
    updShapes(sel, (s) => ({ ...s, [pos]: target[s.id] }));
  };

  /* ----- Clipboard ----- */
  const copyShapes = (e, cut) => {
    if (editing || !sel.length) return;
    clip.current = { shapes: cloneDeck(selShapes), n: 0 };
    const text = selShapes.map(shapeText).filter(Boolean).join('\n');
    if (e?.clipboardData) { e.clipboardData.setData('text/plain', text || ' '); e.clipboardData.setData('application/x-workdrive-shapes', 'shapes'); e.preventDefault(); }
    if (cut) deleteShapes();
  };
  const pasteShapes = () => {
    const c = clip.current;
    if (!c) return false;
    c.n += 1;
    addShapes(c.shapes.map((s) => ({ ...cloneDeck(s), id: uid('sh'), ph: null, x: s.x + 20 * c.n, y: s.y + 20 * c.n })));
    return true;
  };
  const insertPicture = async (file, at) => {
    if (!file || !/^image\//.test(file.type)) { toast('Choose a picture file (PNG, JPG or GIF)', { type: 'warning' }); return; }
    try {
      const { src, natW, natH } = await imageToDataUrl(file, 1600);
      const k = Math.min(1, (SW * 0.6) / natW, (SH * 0.6) / natH);
      const w = Math.round(natW * k); const h = Math.round(natH * k);
      addShapes([{ id: uid('sh'), kind: 'image', x: Math.round(at ? at.x - w / 2 : (SW - w) / 2), y: Math.round(at ? at.y - h / 2 : (SH - h) / 2), w, h, rot: 0, src, alt: file.name.replace(/\.[^.]+$/, '') }]);
    } catch (err) { toast(err?.message || 'Could not insert the picture', { type: 'error' }); }
  };
  const onPaste = (e) => {
    if (readOnly) return;
    if (editing) {
      // Paste into text: keep simple formatting only.
      const html = e.clipboardData.getData('text/html');
      e.preventDefault();
      if (html) document.execCommand('insertHTML', false, sanitizeHtml(html.replace(/^[\s\S]*<!--StartFragment-->|<!--EndFragment-->[\s\S]*$/g, '')));
      else document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
      return;
    }
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); insertPicture(file); return; }
    if (e.clipboardData.types.includes('application/x-workdrive-shapes') && pasteShapes()) { e.preventDefault(); return; }
    const text = e.clipboardData.getData('text/plain');
    if (text) { e.preventDefault(); addShapes([{ id: uid('sh'), kind: 'text', x: 120, y: 200, w: SW - 240, h: 80, rot: 0, html: sanitizeHtml(text.split('\n').map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;') || '<br>'}</p>`).join('')), text: { size: 18 } }]); }
  };

  /* ----- Pointer interaction on the slide ----- */
  const toSlide = (e) => { const r = canvasRef.current.querySelector('.pp-canvas-slide').getBoundingClientRect(); return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }; };
  const bounds = (list) => {
    const x1 = Math.min(...list.map((s) => s.x)); const y1 = Math.min(...list.map((s) => s.y));
    const x2 = Math.max(...list.map((s) => s.x + s.w)); const y2 = Math.max(...list.map((s) => s.y + s.h));
    return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  };
  const liveEdit = (fn) => { fn(deckRef.current.slides[live.current.cur]); setVer((v) => v + 1); };
  const endLive = () => { changed(); };

  const onSlideDown = (e) => {
    if (e.button !== 0) return;
    setCtx(null);
    if (editing && textRef.current?.contains(e.target)) return; // clicks inside the text being edited place the caret
    const p = toSlide(e);
    if (insertMode) {
      e.preventDefault();
      const kind = insertMode;
      const start = p;
      let rect = null;
      const onMove = (ev) => {
        const q = toSlide(ev);
        let x = Math.min(start.x, q.x); let y = Math.min(start.y, q.y); let w = Math.abs(q.x - start.x); let h = Math.abs(q.y - start.y);
        if (ev.shiftKey && kind !== 'line' && kind !== 'arrow') { const m = Math.max(w, h); w = m; h = m; x = q.x < start.x ? start.x - m : start.x; y = q.y < start.y ? start.y - m : start.y; }
        rect = { x, y, w, h, flipH: q.x < start.x, flipV: q.y < start.y };
        setMarquee({ ...rect, draw: kind });
      };
      const onUp = () => {
        window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp);
        setMarquee(null); setInsertMode(null);
        const tiny = !rect || (rect.w < 5 && rect.h < 5);
        const [dw, dh] = kind === 'textbox' ? [400, 60] : kind === 'line' || kind === 'arrow' ? [240, 0] : [200, 150];
        const r = tiny ? { x: start.x - (kind === 'textbox' ? 0 : dw / 2), y: start.y - dh / 2, w: dw, h: dh } : rect;
        const extra = kind === 'line' || kind === 'arrow' ? { flipH: !tiny && rect.flipH !== rect.flipV ? true : undefined } : {};
        addShapes([makeShape(kind, Math.round(r.x), Math.round(r.y), Math.round(r.w), Math.round(r.h), extra)], { edit: kind === 'textbox' });
      };
      window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
      return;
    }
    const handle = e.target.closest('[data-handle]')?.dataset.handle;
    const hitEl = e.target.closest('.pp-canvas-slide .pp-shape[data-id]');
    const hitId = hitEl?.dataset.id;
    const hitShape = hitId && slide.shapes.find((s) => s.id === hitId);
    if (!readOnly && handle && one) { e.preventDefault(); commitText(); startHandleDrag(e, handle, { ...one }); return; } // a snapshot: the live shape changes while dragging
    if (!hitShape) {
      commitText();
      if (!e.shiftKey) setSel([]);
      if (readOnly) return;
      const start = p;
      const base = e.shiftKey ? sel : [];
      const onMove = (ev) => {
        const q = toSlide(ev);
        const r = { x: Math.min(start.x, q.x), y: Math.min(start.y, q.y), w: Math.abs(q.x - start.x), h: Math.abs(q.y - start.y) };
        setMarquee(r);
        const inside = slide.shapes.filter((s) => s.x >= r.x && s.y >= r.y && s.x + s.w <= r.x + r.w && s.y + s.h <= r.y + r.h).map((s) => s.id);
        setSel([...new Set([...base, ...inside])]);
      };
      const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); setMarquee(null); focusCanvas(); };
      window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
      return;
    }
    e.preventDefault();
    if (editing && editing !== hitId) commitText();
    if (readOnly) { setSel([hitId]); return; }
    // Format painter: one click copies the formatting onto this shape.
    if (painter.current) {
      const f = painter.current;
      painter.current = null;
      updShapes([hitId], (s) => ({ ...s, fill: f.fill, line: f.line, shadow: f.shadow, text: { ...s.text, ...f.text } }));
      setSel([hitId]);
      return;
    }
    const wasOnly = sel.length === 1 && sel[0] === hitId;
    let ids = sel;
    if (e.shiftKey || e.ctrlKey) { ids = sel.includes(hitId) ? sel.filter((x) => x !== hitId) : [...sel, hitId]; setSel(ids); return; }
    if (!sel.includes(hitId)) { ids = [hitId]; setSel(ids); }
    // Empty placeholders go straight into typing, like PowerPoint.
    if (hitShape.ph && !hitShape.html && !editing) { startEditing(hitId); return; }
    const startPos = Object.fromEntries(slide.shapes.filter((s) => ids.includes(s.id)).map((s) => [s.id, { x: s.x, y: s.y }]));
    const others = slide.shapes.filter((s) => !ids.includes(s.id));
    let moved = false;
    const onMove = (ev) => {
      const q = toSlide(ev);
      let dx = q.x - p.x; let dy = q.y - p.y;
      if (!moved && Math.hypot(dx, dy) * scale < 4) return;
      moved = true;
      if (ev.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      // Smart guides: snap edges / centres to the slide and to other shapes.
      const cur0 = bounds(slide.shapes.filter((s) => ids.includes(s.id)).map((s) => ({ ...s, x: startPos[s.id].x, y: startPos[s.id].y })));
      const xs = [0, SW / 2, SW, ...others.flatMap((s) => [s.x, s.x + s.w / 2, s.x + s.w])];
      const ys = [0, SH / 2, SH, ...others.flatMap((s) => [s.y, s.y + s.h / 2, s.y + s.h])];
      const snap = (v0, size, cands, d) => {
        let best = null;
        for (const [off, kind] of [[0, 's'], [size / 2, 'c'], [size, 'e']]) for (const c of cands) { const diff = c - (v0 + d + off); if (Math.abs(diff) <= 6 / scale && (!best || Math.abs(diff) < Math.abs(best.diff))) best = { diff, at: c, kind }; }
        return best;
      };
      const sx2 = ev.altKey ? null : snap(cur0.x, cur0.w, xs, dx);
      const sy2 = ev.altKey ? null : snap(cur0.y, cur0.h, ys, dy);
      if (sx2) dx += sx2.diff;
      if (sy2) dy += sy2.diff;
      setGuides([...(sx2 ? [{ v: true, at: sx2.at }] : []), ...(sy2 ? [{ v: false, at: sy2.at }] : [])]);
      liveEdit((sl) => sl.shapes.forEach((s) => { if (startPos[s.id]) { s.x = Math.round(startPos[s.id].x + dx); s.y = Math.round(startPos[s.id].y + dy); } }));
    };
    const onUp = (ev) => {
      window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp);
      setGuides([]);
      if (moved) endLive();
      else if (wasOnly && (hitShape.kind === 'text' || hitShape.kind === 'shape')) startEditing(hitId, { x: ev.clientX, y: ev.clientY });
      else focusCanvas();
    };
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
  };

  const startHandleDrag = (e, handle, s0) => {
    const c = { x: s0.x + s0.w / 2, y: s0.y + s0.h / 2 };
    const th = ((s0.rot || 0) * Math.PI) / 180;
    const cos = Math.cos(th); const sin = Math.sin(th);
    const start = toSlide(e);
    const onMove = (ev) => {
      const q = toSlide(ev);
      if (handle === 'rot') {
        let ang = (Math.atan2(q.y - c.y, q.x - c.x) * 180) / Math.PI + 90;
        if (ev.shiftKey) ang = Math.round(ang / 15) * 15;
        ang = ((Math.round(ang) % 360) + 360) % 360;
        liveEdit((sl) => { const s = sl.shapes.find((x) => x.id === s0.id); if (s) s.rot = ang; });
        return;
      }
      const dx = q.x - start.x; const dy = q.y - start.y;
      const lx = dx * cos + dy * sin; const ly = -dx * sin + dy * cos;
      const sxs = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0;
      const sys = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
      let w1 = s0.w + sxs * lx; let h1 = s0.h + sys * ly;
      const minW = s0.kind === 'line' ? 0 : 8;
      w1 = Math.max(minW, w1); h1 = Math.max(s0.kind === 'line' ? 0 : 8, h1);
      if ((ev.shiftKey || s0.kind === 'image') && sxs && sys && s0.w && s0.h) { const k = Math.max(w1 / s0.w, h1 / s0.h); w1 = s0.w * k; h1 = s0.h * k; }
      const ax = c.x + (-sxs * s0.w / 2) * cos - (-sys * s0.h / 2) * sin;
      const ay = c.y + (-sxs * s0.w / 2) * sin + (-sys * s0.h / 2) * cos;
      const ncx = ax + (sxs * w1 / 2) * cos - (sys * h1 / 2) * sin;
      const ncy = ay + (sxs * w1 / 2) * sin + (sys * h1 / 2) * cos;
      // The opposite handle stays put (in the shape's own rotated frame).
      liveEdit((sl) => { const s = sl.shapes.find((x) => x.id === s0.id); if (s) { s.w = Math.round(w1); s.h = Math.round(h1); s.x = Math.round(ncx - w1 / 2); s.y = Math.round(ncy - h1 / 2); } });
    };
    const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); endLive(); focusCanvas(); };
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp);
  };

  /* ----- Keyboard ----- */
  const onCanvasKey = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (editing) {
      if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); commitText(); focusCanvas(); return; }
      if (mod && ['b', 'i', 'u'].includes(k.toLowerCase())) { e.preventDefault(); fmtText(k.toLowerCase()); return; }
      if (mod && k.toLowerCase() === 'z') { e.preventDefault(); document.execCommand(e.shiftKey ? 'redo' : 'undo'); return; }
      if (mod && k.toLowerCase() === 'y') { e.preventDefault(); document.execCommand('redo'); return; }
      if (k === 'Tab' && !mod) {
        const li = window.getSelection()?.anchorNode?.parentElement?.closest('li');
        e.preventDefault();
        if (li) fmtText('indent', e.shiftKey ? -1 : 1); else document.execCommand('insertText', false, '\t');
      }
      if (mod && (k === ']' || k === '[')) { e.preventDefault(); fmtText('grow', k === ']' ? 1 : -1); }
      if (mod && ['e', 'l', 'r', 'j'].includes(k.toLowerCase())) { e.preventDefault(); fmtText('align', { e: 'center', l: 'left', r: 'right', j: 'justify' }[k.toLowerCase()]); }
      return; // other keys type into the text (Ctrl+S reaches the preview)
    }
    const handled = () => { e.preventDefault(); e.stopPropagation(); };
    if (k === 'F5') { handled(); setShow({ start: e.shiftKey ? cur : 0 }); return; }
    if (mod) {
      const lk = k.toLowerCase();
      if (lk === 'z') { handled(); if (e.shiftKey) redo(); else undo(); return; }
      if (lk === 'y') { handled(); redo(); return; }
      if (lk === 'a' && !readOnly) { handled(); setSel(slide.shapes.map((s) => s.id)); return; }
      if (lk === 'd' && !readOnly) { handled(); duplicateShapes(); return; }
      if (lk === 'm' && !readOnly) { handled(); addSlide(); return; }
      if (lk === 'f') { handled(); openFind(false); return; }
      if (lk === 'h' && !readOnly) { handled(); openFind(true); return; }
      if (lk === 'p') { handled(); printDeck(deckRef.current, name); return; }
      if (['b', 'i', 'u'].includes(lk) && sel.length && !readOnly) { handled(); fmtText(lk); return; }
      if ((k === ']' || k === '[') && sel.length && !readOnly) { handled(); fmtText('grow', k === ']' ? 1 : -1); return; }
      if (['e', 'l', 'r', 'j'].includes(lk) && sel.length && !readOnly) { handled(); fmtText('align', { e: 'center', l: 'left', r: 'right', j: 'justify' }[lk]); return; }
      return;
    }
    if (k === 'Escape') { if (insertMode) { handled(); setInsertMode(null); return; } if (sel.length) { handled(); setSel([]); return; } return; }
    if ((k === 'PageDown' || k === 'PageUp') || (!sel.length && ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(k))) {
      handled();
      goSlide(cur + (['PageDown', 'ArrowDown', 'ArrowRight'].includes(k) ? 1 : -1));
      return;
    }
    if (readOnly) return;
    if ((k === 'Delete' || k === 'Backspace') && sel.length) { handled(); deleteShapes(); return; }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(k) && sel.length) {
      handled();
      const step = e.ctrlKey ? 1 : e.shiftKey ? 24 : 6;
      const [dx, dy] = { ArrowUp: [0, -step], ArrowDown: [0, step], ArrowLeft: [-step, 0], ArrowRight: [step, 0] }[k];
      updShapes(sel, (s) => ({ ...s, x: s.x + dx, y: s.y + dy }));
      return;
    }
    if ((k === 'Enter' || k === 'F2') && one && (one.kind === 'text' || one.kind === 'shape')) { handled(); startEditing(one.id); return; }
    if (k === 'Tab' && slide.shapes.length) {
      handled();
      const i = slide.shapes.findIndex((s) => s.id === sel[0]);
      const n = slide.shapes[(i + (e.shiftKey ? -1 : 1) + slide.shapes.length) % slide.shapes.length];
      setSel([n.id]);
      return;
    }
    // Typing on a selected shape replaces its text, as in PowerPoint.
    if (k.length === 1 && !e.altKey && one && (one.kind === 'text' || one.kind === 'shape')) {
      handled();
      updShapes([one.id], (s) => ({ ...s, html: `<p>${k.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>` }));
      startEditing(one.id); // at once, so the next keys land in the text
    }
  };
  const onRailKey = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp'].includes(e.key)) { e.preventDefault(); e.stopPropagation(); goSlide(cur + (e.key === 'ArrowDown' || e.key === 'PageDown' ? 1 : -1)); return; }
    if (e.key === 'Home') { e.preventDefault(); goSlide(0); return; }
    if (e.key === 'End') { e.preventDefault(); goSlide(deck.slides.length - 1); return; }
    if (readOnly) return;
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSlide(); return; }
    if (e.key === 'Enter' && !mod) { e.preventDefault(); addSlide(); return; }
    if (mod && e.key.toLowerCase() === 'd') { e.preventDefault(); duplicateSlide(); return; }
    if (mod && e.key.toLowerCase() === 'm') { e.preventDefault(); addSlide(); return; }
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
  };

  /* ----- Find & replace (across all slides) ----- */
  const matches = useMemo(() => {
    if (!find.open || !find.text) return [];
    const q = find.matchCase ? find.text : find.text.toLowerCase();
    const out = [];
    deck.slides.forEach((sl, si) => sl.shapes.forEach((s) => {
      let t = shapeText(s);
      if (!find.matchCase) t = t.toLowerCase();
      let from = 0;
      for (let i = t.indexOf(q, from); i >= 0 && q; i = t.indexOf(q, from)) { out.push({ si, id: s.id }); from = i + q.length; }
    }));
    return out;
  }, [find.open, find.text, find.matchCase, deck, deck.slides]); // eslint-disable-line react-hooks/exhaustive-deps
  const goMatch = (i) => {
    if (!matches.length) return;
    const k = ((i % matches.length) + matches.length) % matches.length;
    setFind((f) => ({ ...f, idx: k }));
    commitText();
    setCur(matches[k].si);
    setSel([matches[k].id]);
  };
  const replaceText = (s, all) => {
    const re = new RegExp(find.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), find.matchCase ? 'g' : 'gi');
    let done = false;
    return editHtml(s.html, (r) => {
      const tw = r.ownerDocument.createTreeWalker(r, NodeFilter.SHOW_TEXT);
      for (let t = tw.nextNode(); t; t = tw.nextNode()) {
        if (done) break;
        t.nodeValue = t.nodeValue.replace(re, (m) => { if (!all && done) return m; done = true; return find.repl; });
      }
    });
  };
  const replaceOne = () => {
    const m = matches[find.idx % matches.length];
    if (!m) return;
    commitText();
    mutate((d) => { const s = d.slides[m.si].shapes.find((x) => x.id === m.id); if (s) s.html = replaceText(s, false); });
  };
  const replaceAll = () => {
    commitText();
    const n = matches.length;
    mutate((d) => d.slides.forEach((sl) => sl.shapes.forEach((s) => { if (s.html && matches.some((m) => m.id === s.id)) s.html = replaceText(s, true); })));
    toast(n ? `Replaced ${n} occurrence${n === 1 ? '' : 's'}` : 'Nothing to replace', { type: n ? 'success' : 'info' });
  };
  const openFind = (replace) => { setFind((f) => ({ ...f, open: true, replace: replace && !readOnly, idx: 0 })); setTimeout(() => { findInput.current?.focus(); findInput.current?.select(); }, 0); };

  const download = () => {
    setMenu(null);
    commitText();
    try { saveBlob(deckToPptx(deckRef.current), `${name.replace(/\.[^.]+$/, '') || 'Presentation'}.pptx`); } catch (err) { toast(err?.message || 'Could not create the PowerPoint file', { type: 'error' }); }
  };

  /* ----- Ribbon ----- */
  const P = { menu, setMenu };
  const tShape = one && (one.kind === 'text' || one.kind === 'shape') ? one : textShapes()[0];
  const td = tShape ? textDefaults(tShape, theme) : null;
  const curSize = td?.size ?? 18;
  const curFont = td?.font ?? theme.body;
  const layoutPicker = (onPick, id, label, big, current) => (
    <Drop id={id} {...P} big={big} icon={LayoutTemplate} label={label} showLabel={!big}>
      <div className="pp-layouts">
        {Object.entries(LAYOUTS).map(([k, l]) => (
          <button key={k} type="button" className={`pp-layout ${current === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => { setMenu(null); onPick(k); }}>
            <span className="pp-layout-mini">{l.phs.map((p, i) => <i key={i} className={p.ph} style={{ left: `${(p.x / 1280) * 100}%`, top: `${(p.y / 720) * 100}%`, width: `${(p.w / 1280) * 100}%`, height: `${(p.h / 720) * 100}%` }} />)}</span>
            <span>{l.name}</span>
          </button>
        ))}
      </div>
    </Drop>
  );
  const shapesGallery = (id, big) => (
    <Drop id={id} {...P} big={big} icon={Shapes} label="Shapes">
      <div className="pp-shape-grid">
        {SHAPE_GALLERY.map(([k, l]) => (
          <button key={k} type="button" className="pp-shape-pick" onMouseDown={keep} onClick={() => pickShape(k)} aria-label={l} data-tip={l}>
            <svg viewBox="-4 -4 108 108" width="26" height="26">
              {k === 'line' ? <line x1="0" y1="100" x2="100" y2="0" stroke="currentColor" strokeWidth="8" /> : k === 'arrow' ? <><line x1="0" y1="100" x2="88" y2="12" stroke="currentColor" strokeWidth="8" /><path d="M100 0 L60 10 L90 40 Z" fill="currentColor" /></>
                : k === 'textbox' ? <><rect x="2" y="2" width="96" height="96" fill="none" stroke="currentColor" strokeWidth="6" /><text x="50" y="72" fontSize="60" textAnchor="middle" fill="currentColor">A</text></>
                  : k === 'rect' ? <rect x="2" y="12" width="96" height="76" fill="none" stroke="currentColor" strokeWidth="6" /> : k === 'roundRect' ? <rect x="2" y="12" width="96" height="76" rx="16" fill="none" stroke="currentColor" strokeWidth="6" />
                    : k === 'ellipse' ? <ellipse cx="50" cy="50" rx="48" ry="40" fill="none" stroke="currentColor" strokeWidth="6" /> : <path d={geomPath(k)} fill="none" stroke="currentColor" strokeWidth="6" />}
            </svg>
          </button>
        ))}
      </div>
    </Drop>
  );
  const outlineMenu = (
    <>
      <Palette none noneLabel="No Outline" onPick={(c) => { setMenu(null); if (c) setLineColor(c); fmtShape({ line: c ? { ...(one?.line && one.line !== 'none' ? one.line : { w: 1 }), color: c } : 'none' }); }} />
      <div className="sx-menu-head">Weight</div>
      {[0.75, 1, 1.5, 2.25, 3, 4.5, 6].map((w) => <MenuItem key={w} label={`${w} pt`} onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, line: { color: (s.line && s.line !== 'none' ? s.line.color : null) || lineColor, w, dash: s.line?.dash } })); }} />)}
      <div className="sx-menu-head">Dashes</div>
      {[['solid', 'Solid'], ['dash', 'Dash'], ['dot', 'Round Dot']].map(([k, l]) => <MenuItem key={k} label={l} onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, line: { color: lineColor, w: 1.5, ...(s.line && s.line !== 'none' ? s.line : {}), dash: k } })); }} />)}
    </>
  );

  const home = (
    <>
      <Group label="Clipboard">
        <div className="wd-drop split big-split" data-menu="paste">
          <button type="button" className="wd-btn big" onMouseDown={keep} onClick={async () => { if (!pasteShapes()) { try { const t = await navigator.clipboard.readText(); if (t) addShapes([{ id: uid('sh'), kind: 'text', x: 120, y: 200, w: SW - 240, h: 80, rot: 0, html: sanitizeHtml(t.split('\n').map((l) => `<p>${l.replace(/&/g, '&amp;').replace(/</g, '&lt;') || '<br>'}</p>`).join('')), text: { size: 18 } }]); } catch { toast('Press Ctrl+V to paste', { type: 'info' }); } } }} aria-label="Paste" data-tip="Paste (Ctrl+V)"><ClipboardPaste size={24} strokeWidth={1.6} /><span className="wd-btn-label">Paste</span></button>
          <button type="button" className="wd-btn wd-drop-btn arrow-only under" onMouseDown={keep} onClick={() => setMenu(menu === 'paste' ? null : 'paste')} aria-label="Paste options" aria-expanded={menu === 'paste'}><ChevronDown size={12} /></button>
          {menu === 'paste' && <div className="wd-pop" role="menu"><MenuItem icon={ClipboardPaste} label="Paste" detail="Ctrl+V" onClick={() => { setMenu(null); if (!pasteShapes()) toast('Press Ctrl+V to paste from other apps', { type: 'info' }); }} /><MenuItem icon={ImageIcon} label="Picture…" onClick={() => { setMenu(null); fileInput.current?.click(); }} /></div>}
        </div>
        <div className="wd-col">
          <Btn icon={Scissors} label="Cut" tip="Cut (Ctrl+X)" disabled={!sel.length && !editing} onClick={() => { if (editing) { restoreRange(); document.execCommand('cut'); } else { copyShapes(null, true); } }} />
          <Btn icon={Copy} label="Copy" tip="Copy (Ctrl+C)" disabled={!sel.length && !editing} onClick={() => { if (editing) { restoreRange(); document.execCommand('copy'); } else copyShapes(null); }} />
          <Btn icon={Paintbrush} label="Format Painter" tip="Format Painter: copy a shape's look, then click another shape" disabled={!one} onClick={() => { painter.current = { fill: one.fill, line: one.line, shadow: one.shadow, text: { ...one.text } }; toast('Click the shape to apply the formatting to', { type: 'info' }); }} />
        </div>
      </Group>
      <Group label="Slides">
        <div className="wd-drop split big-split" data-menu="newslide">
          <button type="button" className="wd-btn big" onMouseDown={keep} onClick={() => addSlide()} aria-label="New Slide" data-tip="New Slide (Ctrl+M)"><Plus size={24} strokeWidth={1.6} /><span className="wd-btn-label">New Slide</span></button>
          <button type="button" className="wd-btn wd-drop-btn arrow-only under" onMouseDown={keep} onClick={() => setMenu(menu === 'newslide' ? null : 'newslide')} aria-label="New Slide layouts" aria-expanded={menu === 'newslide'}><ChevronDown size={12} /></button>
          {menu === 'newslide' && (
            <div className="wd-pop" role="menu">
              <div className="pp-layouts">
                {Object.entries(LAYOUTS).map(([k, l]) => (
                  <button key={k} type="button" className="pp-layout" onMouseDown={keep} onClick={() => { setMenu(null); addSlide(k); }}>
                    <span className="pp-layout-mini">{l.phs.map((p, i) => <i key={i} className={p.ph} style={{ left: `${(p.x / 1280) * 100}%`, top: `${(p.y / 720) * 100}%`, width: `${(p.w / 1280) * 100}%`, height: `${(p.h / 720) * 100}%` }} />)}</span>
                    <span>{l.name}</span>
                  </button>
                ))}
              </div>
              <div className="wd-sep" />
              <MenuItem icon={CopyPlus} label="Duplicate Selected Slides" detail="Ctrl+D" onClick={() => { setMenu(null); duplicateSlide(); }} />
            </div>
          )}
        </div>
        <div className="wd-col wide">
          {layoutPicker(setLayout, 'layout', 'Layout', false, slide.layout)}
          <Btn icon={RotateCcw} label="Reset" showLabel tip="Reset the placeholders to the layout's positions" onClick={resetSlide} />
          <Btn icon={Trash2} label="Delete" showLabel tip="Delete slide" onClick={() => deleteSlide()} />
        </div>
      </Group>
      <Group label="Font">
        <div className="wd-rows">
          <div className="wd-row">
            <Combo id="font" {...P} label="Font" value={curFont} options={FONTS} width={140} onPick={(v) => fmtText('font', v)} render={(f) => <span style={{ fontFamily: `'${f}'` }}>{f}</span>} />
            <Combo id="size" {...P} label="Font size" value={curSize} options={SIZES_PT} width={58} onPick={(v) => { const n = Number(v); if (n >= 1 && n <= 400) fmtText('size', n); }} />
            <Btn icon={AArrowUp} label="Increase Font Size" tip="Increase Font Size (Ctrl+])" onClick={() => fmtText('grow', 1)} />
            <Btn icon={AArrowDown} label="Decrease Font Size" tip="Decrease Font Size (Ctrl+[)" onClick={() => fmtText('grow', -1)} />
            <Btn icon={RemoveFormatting} label="Clear All Formatting" onClick={() => fmtText('clear')} />
          </div>
          <div className="wd-row">
            <Btn icon={Bold} label="Bold" tip="Bold (Ctrl+B)" active={!editing && !!td?.b} onClick={() => fmtText('b')} />
            <Btn icon={Italic} label="Italic" tip="Italic (Ctrl+I)" active={!editing && !!td?.i} onClick={() => fmtText('i')} />
            <Btn icon={Underline} label="Underline" tip="Underline (Ctrl+U)" active={!editing && !!td?.u} onClick={() => fmtText('u')} />
            <Btn icon={Strikethrough} label="Strikethrough" onClick={() => fmtText('s')} />
            <Btn icon={Sparkles} label="Text Shadow" tip="Shape shadow" active={!!one?.shadow} onClick={() => fmtShape({ shadow: !one?.shadow })} disabled={!sel.length} />
            <Drop id="case" {...P} icon={CaseSensitive} label="Change Case">
              {[['sentence', 'Sentence case.'], ['lower', 'lowercase'], ['upper', 'UPPERCASE'], ['title', 'Capitalize Each Word'], ['toggle', 'tOGGLE cASE']].map(([k, l]) => <MenuItem key={k} label={l} onClick={() => { setMenu(null); fmtText('case', k); }} />)}
            </Drop>
            <Drop id="hl" {...P} icon={Highlighter} label="Text Highlight Color" swatch={hiColor} main={() => fmtText('hl', hiColor)}>
              <div className="wd-pal-grid hl">{HIGHLIGHTS.map((c) => <button key={c} type="button" className="wd-color big" style={{ background: c }} onMouseDown={keep} onClick={() => { setMenu(null); setHiColor(c); fmtText('hl', c); }} aria-label={c} />)}</div>
              <button type="button" className="wd-menu-item" onMouseDown={keep} onClick={() => { setMenu(null); fmtText('hl', null); }}><span className="wd-chip none" /> No Color</button>
            </Drop>
            <Drop id="fcolor" {...P} icon={Baseline} label="Font Color" swatch={fontColor} main={() => fmtText('color', fontColor)}>
              <Palette automatic={theme.text} onPick={(c) => { setMenu(null); setFontColor(c); fmtText('color', c); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label="Paragraph">
        <div className="wd-rows">
          <div className="wd-row">
            <Btn icon={List} label="Bullets" onClick={() => fmtText('list', 'ul')} />
            <Btn icon={ListOrdered} label="Numbering" onClick={() => fmtText('list', 'ol')} />
            <Btn icon={IndentDecrease} label="Decrease List Level" tip="Decrease List Level (Shift+Tab)" onClick={() => fmtText('indent', -1)} />
            <Btn icon={IndentIncrease} label="Increase List Level" tip="Increase List Level (Tab)" onClick={() => fmtText('indent', 1)} />
            <Drop id="lh" {...P} icon={ChevronsUpDown} label="Line Spacing">
              {['1.0', '1.15', '1.5', '2.0', '2.5', '3.0'].map((v) => <MenuItem key={v} label={v} onClick={() => { setMenu(null); fmtText('lh', String(Number(v))); }} />)}
            </Drop>
          </div>
          <div className="wd-row">
            <Btn icon={AlignLeft} label="Align Left" tip="Align Left (Ctrl+L)" active={!editing && td?.align === 'left'} onClick={() => fmtText('align', 'left')} />
            <Btn icon={AlignCenter} label="Center" tip="Center (Ctrl+E)" active={!editing && td?.align === 'center'} onClick={() => fmtText('align', 'center')} />
            <Btn icon={AlignRight} label="Align Right" tip="Align Right (Ctrl+R)" active={!editing && td?.align === 'right'} onClick={() => fmtText('align', 'right')} />
            <Btn icon={AlignJustify} label="Justify" tip="Justify (Ctrl+J)" active={!editing && td?.align === 'justify'} onClick={() => fmtText('align', 'justify')} />
            <Drop id="valign" {...P} icon={AlignVerticalJustifyCenter} label="Align Text">
              <MenuItem icon={AlignVerticalJustifyStart} label="Top" active={td?.valign === 'top'} onClick={() => { setMenu(null); fmtText('valign', 'top'); }} />
              <MenuItem icon={AlignVerticalJustifyCenter} label="Middle" active={td?.valign === 'middle'} onClick={() => { setMenu(null); fmtText('valign', 'middle'); }} />
              <MenuItem icon={AlignVerticalJustifyEnd} label="Bottom" active={td?.valign === 'bottom'} onClick={() => { setMenu(null); fmtText('valign', 'bottom'); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label="Drawing">
        {shapesGallery('shapes', true)}
        <Drop id="arrange" {...P} big icon={Layers} label="Arrange">
          <div className="sx-menu-head">Order Objects</div>
          <MenuItem icon={BringToFront} label="Bring to Front" onClick={() => { setMenu(null); arrange('front'); }} />
          <MenuItem icon={SendToBack} label="Send to Back" onClick={() => { setMenu(null); arrange('back'); }} />
          <MenuItem icon={ArrowUpToLine} label="Bring Forward" onClick={() => { setMenu(null); arrange('forward'); }} />
          <MenuItem icon={ArrowDownToLine} label="Send Backward" onClick={() => { setMenu(null); arrange('backward'); }} />
          <div className="sx-menu-head">Position Objects{selShapes.length > 1 ? ' (to selection)' : ' (to slide)'}</div>
          <MenuItem icon={AlignStartVertical} label="Align Left" onClick={() => { setMenu(null); align('left'); }} />
          <MenuItem icon={AlignCenterVertical} label="Align Center" onClick={() => { setMenu(null); align('center'); }} />
          <MenuItem icon={AlignEndVertical} label="Align Right" onClick={() => { setMenu(null); align('right'); }} />
          <MenuItem icon={AlignStartHorizontal} label="Align Top" onClick={() => { setMenu(null); align('top'); }} />
          <MenuItem icon={AlignCenterHorizontal} label="Align Middle" onClick={() => { setMenu(null); align('middle'); }} />
          <MenuItem icon={AlignEndHorizontal} label="Align Bottom" onClick={() => { setMenu(null); align('bottom'); }} />
          <MenuItem label="Distribute Horizontally" onClick={() => { setMenu(null); distribute('h'); }} />
          <MenuItem label="Distribute Vertically" onClick={() => { setMenu(null); distribute('v'); }} />
          <div className="sx-menu-head">Rotate</div>
          <MenuItem icon={RotateCw} label="Rotate Right 90°" onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, rot: ((s.rot || 0) + 90) % 360 })); }} />
          <MenuItem icon={RotateCcw} label="Rotate Left 90°" onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, rot: ((s.rot || 0) + 270) % 360 })); }} />
          <MenuItem icon={FlipVertical2} label="Flip Vertical" onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, flipV: !s.flipV })); }} />
          <MenuItem icon={FlipHorizontal2} label="Flip Horizontal" onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, flipH: !s.flipH })); }} />
        </Drop>
        <Drop id="quick" {...P} big icon={Wand2} label="Quick Styles">
          <div className="pp-quick">
            {QUICK_STYLES.map((q) => (
              <button key={q.name} type="button" className="pp-quick-style" onMouseDown={keep} data-tip={q.name} aria-label={q.name}
                style={{ background: q.fill === 'none' ? '#fff' : q.fill, color: q.color, border: q.line === 'none' ? '1px solid transparent' : `${Math.max(1, q.line.w)}px solid ${q.line.color}`, boxShadow: q.shadow ? '2px 3px 5px rgba(0,0,0,.35)' : undefined }}
                onClick={() => { setMenu(null); updShapes(sel, (s) => ({ ...s, fill: q.fill, line: q.line, shadow: !!q.shadow, text: { ...s.text, color: q.color } })); }}>Abc</button>
            ))}
          </div>
        </Drop>
        <div className="wd-col">
          <Drop id="sfill" {...P} icon={PaintBucket} label="Shape Fill" swatch={fillColor} main={() => fmtShape({ fill: fillColor })}>
            <Palette none noneLabel="No Fill" onPick={(c) => { setMenu(null); if (c) setFillColor(c); fmtShape({ fill: c || 'none' }); }} />
          </Drop>
          <Drop id="sline" {...P} icon={PenLine} label="Shape Outline" swatch={lineColor} main={() => updShapes(sel, (s) => ({ ...s, line: { w: 1, ...(s.line && s.line !== 'none' ? s.line : {}), color: lineColor } }))}>
            {outlineMenu}
          </Drop>
          <Drop id="seff" {...P} icon={Sparkles} label="Shape Effects">
            <MenuItem label="Shadow" active={!!one?.shadow} onClick={() => { setMenu(null); fmtShape({ shadow: true }); }} />
            <MenuItem label="No Shadow" onClick={() => { setMenu(null); fmtShape({ shadow: false }); }} />
          </Drop>
        </div>
      </Group>
      <Group label="Editing">
        <div className="wd-col wide">
          <Btn icon={Search} label="Find" showLabel tip="Find (Ctrl+F)" onClick={() => openFind(false)} />
          <Btn icon={Replace} label="Replace" showLabel tip="Replace (Ctrl+H)" onClick={() => openFind(true)} />
          <Drop id="select" {...P} icon={MousePointer2} label="Select" showLabel>
            <MenuItem label="Select All" detail="Ctrl+A" onClick={() => { setMenu(null); commitText(); setSel(slide.shapes.map((s) => s.id)); focusCanvas(); }} />
          </Drop>
        </div>
      </Group>
    </>
  );

  const insertTab = (
    <>
      <Group label="Slides">
        <Btn big icon={Plus} label="New Slide" tip="New Slide (Ctrl+M)" onClick={() => addSlide()} />
      </Group>
      <Group label="Tables">
        <Drop id="table" {...P} big icon={Table} label="Table">
          <div className="wd-table-pick"><div className="wd-pal-title">Insert Table</div>
            <div className="wd-tgrid">{Array.from({ length: 6 }, (_, r) => Array.from({ length: 8 }, (__, c) => (
              <button key={`${r}-${c}`} type="button" className="wd-tcell" onMouseDown={keep} aria-label={`${c + 1} by ${r + 1} table`}
                onClick={() => { setMenu(null); const rows = Array.from({ length: r + 1 }, (___, ri) => `<tr>${Array.from({ length: c + 1 }, () => (ri === 0 ? '<th><br></th>' : '<td><br></td>')).join('')}</tr>`).join(''); addShapes([{ id: uid('sh'), kind: 'text', x: 120, y: 180, w: SW - 240, h: 60 * (r + 1), rot: 0, html: `<table><tbody>${rows}</tbody></table>`, text: { size: 18 } }]); }} />
            )))}</div></div>
        </Drop>
      </Group>
      <Group label="Images">
        <Btn big icon={ImageIcon} label="Pictures" tip="Insert a picture from this device" onClick={() => fileInput.current?.click()} />
      </Group>
      <Group label="Illustrations">
        {shapesGallery('shapes2', true)}
      </Group>
      <Group label="Text">
        <Btn big icon={Type} label="Text Box" onClick={() => pickShape('textbox')} />
        <Btn big icon={Clock} label="Date & Time" onClick={() => addShapes([{ id: uid('sh'), kind: 'text', x: 80, y: SH - 70, w: 300, h: 40, rot: 0, html: `<p>${new Date().toLocaleDateString(undefined, { dateStyle: 'long' })}</p>`, text: { size: 14 } }])} />
      </Group>
      <Group label="Symbols">
        <Drop id="sym" {...P} big icon={Omega} label="Symbol">
          <div className="wd-sym-grid">{SYMBOLS.map((c) => <button key={c} type="button" className="wd-sym" onMouseDown={keep} onClick={() => { setMenu(null); if (editing) { restoreRange(); document.execCommand('insertText', false, c); } else addShapes([{ id: uid('sh'), kind: 'text', x: SW / 2 - 40, y: SH / 2 - 40, w: 80, h: 80, rot: 0, html: `<p>${c}</p>`, text: { size: 40, align: 'center', valign: 'middle' } }]); }} aria-label={`Insert ${c}`}>{c}</button>)}</div>
        </Drop>
      </Group>
    </>
  );

  const designTab = (
    <>
      <Group label="Themes">
        <div className="pp-themes">
          {Object.entries(THEMES).map(([k, t]) => (
            <button key={k} type="button" className={`pp-theme ${deck.theme === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setTheme(k)} data-tip={t.name} aria-label={t.name} aria-pressed={deck.theme === k}
              style={{ background: t.bg, color: t.title, fontFamily: `'${t.heading}'` }}>
              <span>Aa</span><i style={{ background: t.accent }} /><i style={{ background: t.accent2 }} />
            </button>
          ))}
        </div>
      </Group>
      <Group label="Customize">
        <Drop id="ssize" {...P} big icon={Ratio} label="Slide Size">
          {Object.entries(SIZES).map(([k, s]) => <MenuItem key={k} label={s.label} active={deck.size === k} onClick={() => { setMenu(null); setSize(k); }} />)}
        </Drop>
        <Drop id="bg" {...P} big icon={PaletteIcon} label="Format Background">
          <Palette none noneLabel="Theme Background" onPick={(c) => { setMenu(null); mutate((_, sl) => { sl.bg = c; }); }} />
          <div className="wd-sep" />
          <MenuItem label="Apply to All" onClick={() => { setMenu(null); const bg = slide.bg; mutate((d) => d.slides.forEach((s) => { s.bg = bg; })); }} />
        </Drop>
      </Group>
    </>
  );

  const [preview, setPreview] = useState(0);
  const transitionsTab = (
    <>
      <Group label="Preview">
        <Btn big icon={Play} label="Preview" onClick={() => setPreview((n) => n + 1)} />
      </Group>
      <Group label="Transition to This Slide">
        <div className="pp-transitions">
          {TRANSITIONS.map(([k, l]) => (
            <button key={k} type="button" className={`pp-transition ${slide.transition?.type === k ? 'on' : ''}`} onMouseDown={keep} aria-pressed={slide.transition?.type === k}
              onClick={() => { mutate((_, sl) => { sl.transition = { ...(sl.transition || {}), type: k }; }); setPreview((n) => n + 1); }}>
              <span className={`pp-tr-icon t-${k}`} /><span>{l}</span>
            </button>
          ))}
        </div>
      </Group>
      <Group label="Timing">
        <div className="wd-rows">
          <label className="wd-mini">Duration
            <select value={String(slide.transition?.dur ?? 0.6)} onChange={(e) => mutate((_, sl) => { sl.transition = { ...(sl.transition || { type: 'none' }), dur: Number(e.target.value) }; })} aria-label="Transition duration">
              {[0.3, 0.6, 1, 1.5, 2].map((v) => <option key={v} value={v}>{v.toFixed(2)} s</option>)}
            </select>
          </label>
          <Btn icon={Layers} label="Apply To All" showLabel onClick={() => { const t = slide.transition; mutate((d) => d.slides.forEach((s) => { s.transition = { ...t }; })); toast('Transition applied to all slides', { type: 'success' }); }} />
        </div>
      </Group>
    </>
  );

  const showTab = (
    <>
      <Group label="Start Slide Show">
        <Btn big icon={Play} label="From Beginning" tip="From Beginning (F5)" onClick={() => { commitText(); setShow({ start: 0 }); }} />
        <Btn big icon={MonitorPlay} label="From Current Slide" tip="From Current Slide (Shift+F5)" onClick={() => { commitText(); setShow({ start: cur }); }} />
      </Group>
      <Group label="Set Up">
        <Btn big icon={slide.hidden ? Eye : EyeOff} label={slide.hidden ? 'Unhide Slide' : 'Hide Slide'} active={slide.hidden} onClick={() => mutate((_, sl) => { sl.hidden = !sl.hidden; })} />
      </Group>
    </>
  );

  const viewTab = (
    <>
      <Group label="Presentation Views">
        <Btn big icon={Square} label="Normal" active={!sorter} onClick={() => setSorter(false)} />
        <Btn big icon={LayoutGrid} label="Slide Sorter" active={sorter} onClick={() => { commitText(); setSorter(true); }} />
      </Group>
      <Group label="Show">
        <Btn big icon={StickyNote} label="Notes" active={notesOpen} onClick={() => setNotesOpen(!notesOpen)} />
        <Btn big icon={Grid3x3} label="Gridlines" active={gridlines} onClick={() => setGridlines(!gridlines)} />
      </Group>
      <Group label="Zoom">
        <Btn big icon={ZoomOut} label="Zoom Out" onClick={() => setZoom(Math.max(0.1, Math.round(((zoom === 'fit' ? fit : zoom) - 0.1) * 10) / 10))} />
        <Btn big icon={ZoomIn} label="Zoom In" onClick={() => setZoom(Math.min(4, Math.round(((zoom === 'fit' ? fit : zoom) + 0.1) * 10) / 10))} />
        <Btn big icon={Maximize} label="Fit to Window" active={zoom === 'fit'} onClick={() => setZoom('fit')} />
      </Group>
    </>
  );

  /* ----- Selection handles ----- */
  const handles = () => {
    if (readOnly || !selShapes.length) return null;
    return selShapes.map((s) => {
      const showHandles = selShapes.length === 1 && !editing;
      const hs = 9 / scale;
      const pos = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
      return (
        <div key={s.id} className={`pp-sel ${editing === s.id ? 'editing' : ''}`} style={{ left: s.x, top: s.y, width: Math.max(1, s.w), height: Math.max(1, s.h), transform: s.rot ? `rotate(${s.rot}deg)` : undefined, borderWidth: 1.5 / scale }}>
          {showHandles && Object.entries(pos).map(([k, [fx, fy]]) => (
            <span key={k} data-handle={k} className={`pp-h h-${k}`} style={{ left: `calc(${fx * 100}% - ${hs / 2}px)`, top: `calc(${fy * 100}% - ${hs / 2}px)`, width: hs, height: hs, borderWidth: 1 / scale }} />
          ))}
          {showHandles && s.kind !== 'line' && <span data-handle="rot" className="pp-h-rot" style={{ left: `calc(50% - ${hs / 2}px)`, top: -28 / scale, width: hs * 1.2, height: hs * 1.2, borderWidth: 1 / scale }} aria-hidden="true"><RotateCw size={hs} /></span>}
        </div>
      );
    });
  };

  const tabs = readOnly ? [] : [['home', 'Home'], ['insert', 'Insert'], ['design', 'Design'], ['transitions', 'Transitions'], ['show', 'Slide Show'], ['view', 'View']];
  const thumbW = typeof window !== 'undefined' && window.innerWidth <= 760 ? 84 : 176;

  return (
    <div className={`pp-root wd-editor ${readOnly ? 'readonly' : ''}`} ref={rootRef} onPaste={onPaste} onCopy={(e) => copyShapes(e, false)} onCut={(e) => { if (!readOnly) copyShapes(e, true); }}>
      {!readOnly && (
        <>
          <div className="wd-tabs">
            <div className="wd-drop" data-menu="file">
              <button type="button" className={`wd-tab wd-file pp-file ${menu === 'file' ? 'on' : ''}`} onMouseDown={keep} onClick={() => setMenu(menu === 'file' ? null : 'file')} aria-haspopup="true" aria-expanded={menu === 'file'}>File</button>
              {menu === 'file' && (
                <div className="wd-pop" role="menu">
                  {onSave && <MenuItem icon={Save} label="Save" detail="Ctrl+S" onClick={() => { setMenu(null); commitText(); setTimeout(() => onSave(), 0); }} />}
                  <MenuItem icon={FileDown} label="Download as PowerPoint (.pptx)" onClick={download} />
                  <MenuItem icon={Printer} label="Print / Save as PDF" detail="Ctrl+P" onClick={() => { setMenu(null); commitText(); printDeck(deckRef.current, name); }} />
                  <MenuItem icon={Play} label="Slide Show" detail="F5" onClick={() => { setMenu(null); commitText(); setShow({ start: 0 }); }} />
                </div>
              )}
            </div>
            <div className="wd-tablist" role="tablist" aria-label="Ribbon">
              {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`wd-tab ${tab === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setTab(k)}>{l}</button>)}
            </div>
            <div className="wd-tabs-right">
              <Btn icon={Undo2} label="Undo" tip="Undo (Ctrl+Z)" onClick={undo} disabled={!hist.undo} />
              <Btn icon={Redo2} label="Redo" tip="Redo (Ctrl+Y)" onClick={redo} disabled={!hist.redo} />
              <Btn icon={Play} label="Start Slide Show" tip="Slide Show (F5)" onClick={() => { commitText(); setShow({ start: cur }); }} />
            </div>
          </div>
          <div className="wd-ribbon pp-ribbon" ref={ribbonRef} role="toolbar" aria-label={`${tab} tools`}>
            {tab === 'home' && home}
            {tab === 'insert' && insertTab}
            {tab === 'design' && designTab}
            {tab === 'transitions' && transitionsTab}
            {tab === 'show' && showTab}
            {tab === 'view' && viewTab}
          </div>
        </>
      )}
      <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) insertPicture(f); }} />

      {sorter ? (
        <div className="pp-sorter" role="listbox" aria-label="Slides" tabIndex={0} onKeyDown={onRailKey}>
          {deck.slides.map((sl, i) => (
            <div key={sl.id} className={`pp-sort-item ${i === cur ? 'on' : ''} ${sl.hidden ? 'hidden-slide' : ''}`} role="option" aria-selected={i === cur} draggable={!readOnly}
              onClick={() => goSlide(i)} onDoubleClick={() => { goSlide(i); setSorter(false); }}
              onDragStart={(e) => { setDragSlide(i); e.dataTransfer.effectAllowed = 'move'; }} onDragOver={(e) => { e.preventDefault(); }} onDrop={(e) => { e.preventDefault(); if (dragSlide != null) moveSlide(dragSlide, i); setDragSlide(null); }}>
              <Thumb deck={deck} slide={sl} width={240} />
              <span className="pp-sort-n"><span className="sr-only">Slide </span>{i + 1}{sl.hidden ? ' (hidden)' : ''}</span>
            </div>
          ))}
        </div>
      ) : (
        <div className="pp-main">
          <div className="pp-rail">
            <div className="pp-rail-list" role="listbox" aria-label="Slides" tabIndex={0} onKeyDown={onRailKey}>
            {deck.slides.map((sl, i) => (
              <div key={sl.id} className={`pp-rail-item ${i === cur ? 'on' : ''} ${sl.hidden ? 'hidden-slide' : ''} ${dragSlide != null && dragSlide !== i ? 'drop-ok' : ''}`} role="option" aria-selected={i === cur}
                draggable={!readOnly} onClick={() => goSlide(i)}
                onContextMenu={(e) => { e.preventDefault(); goSlide(i); if (!readOnly) setCtx({ x: e.clientX, y: e.clientY, kind: 'slide', i }); }}
                onDragStart={(e) => { setDragSlide(i); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => setDragSlide(null)}
                onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (dragSlide != null) { const r = e.currentTarget.getBoundingClientRect(); moveSlide(dragSlide, e.clientY > r.top + r.height / 2 ? i + 1 : i); } setDragSlide(null); }}>
                <span className="pp-rail-n"><span className="sr-only">Slide </span>{i + 1}{sl.hidden ? <span className="sr-only">, hidden</span> : null}{sl.transition?.type && sl.transition.type !== 'none' ? <i title="Has a transition" aria-hidden="true">★</i> : null}</span>
                <Thumb deck={deck} slide={sl} width={thumbW} />
              </div>
            ))}
            </div>
            {!readOnly && <button type="button" className="pp-rail-add" onClick={() => addSlide()}><Plus size={14} /> New slide</button>}
          </div>
          <div className="pp-center">
            {find.open && (
              <div className="wd-find pp-find" role="search" aria-label={find.replace ? 'Find and replace' : 'Find'} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFind((f) => ({ ...f, open: false })); focusCanvas(); } }}>
                <div className="wd-find-row">
                  <Search size={15} aria-hidden="true" />
                  <input ref={findInput} className="input" value={find.text} placeholder="Find in presentation" aria-label="Find in presentation" onChange={(e) => setFind((f) => ({ ...f, text: e.target.value, idx: 0 }))} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); goMatch(find.idx + (e.shiftKey ? -1 : 0) + (sel[0] === matches[find.idx % (matches.length || 1)]?.id && !e.shiftKey ? 1 : 0)); } }} />
                  <span className="wd-find-count" role="status" aria-live="polite">{find.text ? (matches.length ? `${(find.idx % matches.length) + 1} of ${matches.length}` : 'No results') : ''}</span>
                  <button type="button" className="icon-btn sm" onClick={() => goMatch(find.idx - 1)} disabled={!matches.length} aria-label="Previous match"><ChevronUp size={16} /></button>
                  <button type="button" className="icon-btn sm" onClick={() => goMatch(find.idx + 1)} disabled={!matches.length} aria-label="Next match"><ChevronDown size={16} /></button>
                  <button type="button" className="icon-btn sm" onClick={() => { setFind((f) => ({ ...f, open: false })); focusCanvas(); }} aria-label="Close find"><X size={16} /></button>
                </div>
                {find.replace && (
                  <div className="wd-find-row">
                    <Replace size={15} aria-hidden="true" />
                    <input className="input" value={find.repl} placeholder="Replace with" aria-label="Replace with" onChange={(e) => setFind((f) => ({ ...f, repl: e.target.value }))} />
                    <button type="button" className="btn btn-secondary btn-sm" onClick={replaceOne} disabled={!matches.length}>Replace</button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={replaceAll} disabled={!matches.length}>Replace All</button>
                  </div>
                )}
                <div className="wd-find-opts"><label><input type="checkbox" checked={find.matchCase} onChange={(e) => setFind((f) => ({ ...f, matchCase: e.target.checked, idx: 0 }))} /> Match case</label>{!find.replace && !readOnly && <button type="button" className="link-btn" onClick={() => setFind((f) => ({ ...f, replace: true }))}>Replace…</button>}</div>
              </div>
            )}
            <div className="pp-stage" ref={stageRef}>
              <div className={`pp-canvas ${insertMode ? 'drawing' : ''}`} ref={canvasRef} tabIndex={0} role="group" aria-label={`Slide ${cur + 1} of ${deck.slides.length}`}
                onKeyDown={onCanvasKey} onPointerDown={onSlideDown}
                onDoubleClick={(e) => { const id = e.target.closest('.pp-canvas-slide .pp-shape[data-id]')?.dataset.id; const s = id && slide.shapes.find((x) => x.id === id); if (s && !readOnly && (s.kind === 'text' || s.kind === 'shape') && editing !== id) startEditing(id, { x: e.clientX, y: e.clientY }); }}
                onContextMenu={(e) => { if (readOnly || editing) return; e.preventDefault(); const id = e.target.closest('.pp-canvas-slide .pp-shape[data-id]')?.dataset.id; if (id && !sel.includes(id)) setSel([id]); setCtx({ x: e.clientX, y: e.clientY, kind: id ? 'shape' : 'slide-bg' }); }}
                onDragOver={(e) => { if ([...e.dataTransfer.items].some((it) => it.type.startsWith('image/'))) e.preventDefault(); }}
                onDrop={(e) => { const f = [...e.dataTransfer.files].find((x) => x.type.startsWith('image/')); if (f && !readOnly) { e.preventDefault(); e.stopPropagation(); insertPicture(f, toSlide(e)); } }}>
                <div className="pp-canvas-slide" style={{ width: SW * scale, height: SH * scale }}>
                  <div key={`pv${preview}`} className={`pp-scale ${preview && slide.transition?.type !== 'none' ? `pp-preview t-${slide.transition?.type}` : ''}`} style={{ transform: `scale(${scale})`, width: SW, height: SH, animationDuration: `${slide.transition?.dur || 0.6}s` }}>
                    <SlideView deck={deck} slide={slide} prompts={!readOnly} editingId={editing} textRef={textRef} />
                    {gridlines && <div className="pp-gridlines" />}
                    {guides.map((g, i) => <div key={i} className={`pp-guide ${g.v ? 'v' : 'h'}`} style={g.v ? { left: g.at, borderLeftWidth: 1 / scale } : { top: g.at, borderTopWidth: 1 / scale }} />)}
                    {handles()}
                    {marquee && <div className={`pp-marquee ${marquee.draw ? 'draw' : ''}`} style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h, borderWidth: 1 / scale }} />}
                  </div>
                </div>
              </div>
            </div>
            {notesOpen && (
              <textarea className="pp-notes" placeholder={readOnly ? '' : 'Click to add notes'} aria-label="Speaker notes" readOnly={readOnly}
                key={slide.id} defaultValue={slide.notes} onFocus={commitText}
                onBlur={(e) => { if (e.target.value !== (slide.notes || '')) mutate((_, sl) => { sl.notes = e.target.value; }); }}
                onKeyDown={(e) => { if (e.key === 'Escape') { e.target.blur(); focusCanvas(); } }} />
            )}
          </div>
        </div>
      )}

      <div className="wd-status pp-status" role="status" aria-live="off">
        <span>Slide {cur + 1} of {deck.slides.length}</span>
        <span className="hide-narrow">{LAYOUTS[slide.layout]?.name || 'Custom'}</span>
        {readOnly && <span className="sx-ro">Read-only</span>}
        <span className="grow" />
        <button type="button" className={`wd-status-btn ${notesOpen ? 'on' : ''}`} onClick={() => setNotesOpen(!notesOpen)} aria-pressed={notesOpen} aria-label="Notes"><StickyNote size={14} /> <span className="hide-narrow">Notes</span></button>
        <button type="button" className={`wd-status-btn ${!sorter ? 'on' : ''}`} onClick={() => setSorter(false)} aria-label="Normal view" data-tip="Normal"><Square size={14} /></button>
        <button type="button" className={`wd-status-btn ${sorter ? 'on' : ''}`} onClick={() => { commitText(); setSorter(true); }} aria-label="Slide Sorter view" data-tip="Slide Sorter"><LayoutGrid size={14} /></button>
        <button type="button" className="wd-status-btn" onClick={() => { commitText(); setShow({ start: cur }); }} aria-label="Slide Show" data-tip="Slide Show"><Play size={14} /></button>
        <button type="button" className="wd-status-btn" onClick={() => setZoom(Math.max(0.1, Math.round(((zoom === 'fit' ? fit : zoom) - 0.1) * 10) / 10))} aria-label="Zoom out"><Minus size={14} /></button>
        <input type="range" className="wd-zoom" min="10" max="400" step="5" value={Math.round(scale * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} aria-label="Zoom" />
        <button type="button" className="wd-status-btn" onClick={() => setZoom(Math.min(4, Math.round(((zoom === 'fit' ? fit : zoom) + 0.1) * 10) / 10))} aria-label="Zoom in"><Plus size={14} /></button>
        <button type="button" className="wd-status-btn wd-zoom-val" onClick={() => setZoom('fit')} aria-label={`Zoom ${Math.round(scale * 100)}%, fit slide to window`} data-tip="Fit slide to window">{Math.round(scale * 100)}%</button>
      </div>

      {ctx && (
        <>
          <div className="sx-ctx-back" onMouseDown={() => setCtx(null)} onContextMenu={(e) => { e.preventDefault(); setCtx(null); }} />
          <div className="sx-ctx" style={{ left: Math.min(ctx.x, window.innerWidth - 230), top: Math.min(ctx.y, window.innerHeight - 330) }} role="menu">
            {ctx.kind === 'slide' ? (
              <>
                <MenuItem icon={Plus} label="New Slide" onClick={() => { setCtx(null); addSlide(); }} />
                <MenuItem icon={CopyPlus} label="Duplicate Slide" onClick={() => { setCtx(null); duplicateSlide(ctx.i); }} />
                <MenuItem icon={Trash2} label="Delete Slide" onClick={() => { setCtx(null); deleteSlide(ctx.i); }} />
                <MenuItem icon={deck.slides[ctx.i]?.hidden ? Eye : EyeOff} label={deck.slides[ctx.i]?.hidden ? 'Unhide Slide' : 'Hide Slide'} onClick={() => { setCtx(null); mutate((d) => { d.slides[ctx.i].hidden = !d.slides[ctx.i].hidden; }); }} />
              </>
            ) : ctx.kind === 'shape' ? (
              <>
                <MenuItem icon={Scissors} label="Cut" onClick={() => { setCtx(null); copyShapes(null, true); }} />
                <MenuItem icon={Copy} label="Copy" onClick={() => { setCtx(null); copyShapes(null); }} />
                <MenuItem icon={ClipboardPaste} label="Paste" onClick={() => { setCtx(null); pasteShapes(); }} />
                <MenuItem icon={CopyPlus} label="Duplicate" detail="Ctrl+D" onClick={() => { setCtx(null); duplicateShapes(); }} />
                <MenuItem icon={Trash2} label="Delete" detail="Del" onClick={() => { setCtx(null); deleteShapes(); }} />
                <div className="wd-sep" />
                <MenuItem icon={BringToFront} label="Bring to Front" onClick={() => { setCtx(null); arrange('front'); }} />
                <MenuItem icon={SendToBack} label="Send to Back" onClick={() => { setCtx(null); arrange('back'); }} />
                {one && (one.kind === 'text' || one.kind === 'shape') && <MenuItem icon={Type} label="Edit Text" onClick={() => { setCtx(null); startEditing(one.id); }} />}
              </>
            ) : (
              <>
                <MenuItem icon={ClipboardPaste} label="Paste" onClick={() => { setCtx(null); pasteShapes(); }} />
                {layoutPicker(setLayout, 'ctxlayout', 'Layout', false, slide.layout)}
                <MenuItem icon={PaletteIcon} label="Format Background…" onClick={() => { setCtx(null); setTab('design'); setMenu('bg'); }} />
              </>
            )}
          </div>
        </>
      )}
      {show && <SlideShow deck={deck} start={show.start} onClose={() => { setShow(null); focusCanvas(); }} />}
    </div>
  );
}

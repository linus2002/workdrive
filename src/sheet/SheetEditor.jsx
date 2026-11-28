import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Bold, Italic, Underline, Strikethrough, Baseline, PaintBucket, AArrowUp, AArrowDown, AlignLeft, AlignCenter, AlignRight,
  AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, WrapText, IndentDecrease, IndentIncrease, TableCellsMerge,
  DollarSign, Percent, ArrowLeftFromLine, ArrowRightFromLine, Grid3x3, Square, ClipboardPaste, Scissors, Copy, Paintbrush, Undo2, Redo2,
  Sigma, ArrowDownAZ, ArrowUpAZ, Filter, FilterX, Search, Replace, Eraser, ArrowDown, ArrowRight, ArrowUp, ArrowLeft, Plus, Trash2,
  Rows3, Columns3, Settings2, Table, FunctionSquare, CalendarDays, Clock, Snowflake, Eye, ZoomIn, ZoomOut, FileDown, Printer, Save,
  ChevronDown, ChevronUp, X, Check, Highlighter, Palette as PaletteIcon, ListX, Type, RotateCcw, Hash, MoveVertical, MoveHorizontal,
} from 'lucide-react';
import { keep, Btn, Group, Drop, MenuItem, Palette, Combo, useMenuDismiss, useMenuPlacement, useRibbonFit } from '../editor/ribbon';
import { Engine, colName, cellName, parseRangeName, rangeName, MAX_ROWS, MAX_COLS, FUNCTION_GROUPS, FUNCTION_NAMES, tokenize, isErr, shiftFormula, literal } from './formula';
import { display, parseInput, editText, NUMBER_FORMATS } from './format';
import {
  normalizeBook, cloneBook, newSheet, getRaw, setRaw, effFmt, patchFmt, clampRange, usedRange, shiftAxis, renameSheet, freshSheetName,
  copyBlock, pasteBlock, fillRange, sortRows, currentRegion, filteredRows, textOf, cfFor, CF_STYLES, SCALES, bookToXlsx, valuesOf, toCsv,
  printSheet, key, DEFAULT_COL_W, DEFAULT_ROW_H, DEFAULT_FONT, DEFAULT_SIZE,
} from './workbook';
import { saveBlob } from '../utils/exporters';

const HEAD_W = 46;
const HEAD_H = 22;
const FONTS = ['Aptos Narrow', 'Aptos', 'Arial', 'Calibri', 'Cambria', 'Candara', 'Consolas', 'Courier New', 'Georgia', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];
const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 22, 24, 26, 28, 36, 48, 72];
const FONT_STACK = (f) => `'${f || DEFAULT_FONT}', 'Aptos', Calibri, 'Segoe UI', Arial, sans-serif`;
const BORDER_CSS = { thin: '1px solid #000', medium: '2px solid #000', thick: '3px solid #000', double: '3px double #000', dashed: '1px dashed #000', dotted: '1px dotted #000' };

const CELL_STYLES = [
  { group: 'Good, Bad and Neutral', items: [
    ['Normal', null], ['Bad', { fill: '#FFC7CE', color: '#9C0006' }], ['Good', { fill: '#C6EFCE', color: '#006100' }], ['Neutral', { fill: '#FFEB9C', color: '#9C5700' }],
  ] },
  { group: 'Data and Model', items: [
    ['Calculation', { fill: '#F2F2F2', color: '#FA7D00', b: true, bd: { t: 'thin', r: 'thin', b: 'thin', l: 'thin' } }],
    ['Check Cell', { fill: '#A5A5A5', color: '#FFFFFF', b: true, bd: { t: 'double', r: 'double', b: 'double', l: 'double' } }],
    ['Input', { fill: '#FFCC99', color: '#3F3F76', bd: { t: 'thin', r: 'thin', b: 'thin', l: 'thin' } }],
    ['Output', { fill: '#F2F2F2', color: '#3F3F3F', b: true, bd: { t: 'thin', r: 'thin', b: 'thin', l: 'thin' } }],
    ['Note', { fill: '#FFFFCC', bd: { t: 'thin', r: 'thin', b: 'thin', l: 'thin' } }], ['Warning Text', { color: '#FF0000' }],
  ] },
  { group: 'Titles and Headings', items: [
    ['Title', { size: 18, color: '#0E2841' }], ['Heading 1', { size: 15, b: true, color: '#0E2841', bd: { b: 'thick' } }],
    ['Heading 2', { size: 13, b: true, color: '#0E2841', bd: { b: 'medium' } }], ['Heading 3', { b: true, color: '#0E2841', bd: { b: 'thin' } }],
    ['Heading 4', { b: true, color: '#0E2841' }], ['Total', { b: true, bd: { t: 'thin', b: 'double' } }],
  ] },
  { group: 'Themed Cell Styles', items: [
    ['Accent1', { fill: '#156082', color: '#FFFFFF' }], ['Accent2', { fill: '#E97132', color: '#FFFFFF' }], ['Accent3', { fill: '#196B24', color: '#FFFFFF' }],
    ['Accent4', { fill: '#0F9ED5', color: '#FFFFFF' }], ['Accent5', { fill: '#A02B93', color: '#FFFFFF' }], ['Accent6', { fill: '#4EA72E', color: '#FFFFFF' }],
  ] },
];
const TABLE_STYLES = [
  { name: 'Blue, Table Style Medium 2', head: '#156082', band: '#C0E4F5' }, { name: 'Orange, Table Style Medium 3', head: '#E97132', band: '#FBE2D5' },
  { name: 'Green, Table Style Medium 4', head: '#196B24', band: '#C1F0C8' }, { name: 'Light Blue, Table Style Medium 6', head: '#0F9ED5', band: '#CAEDFB' },
  { name: 'Purple, Table Style Medium 5', head: '#A02B93', band: '#F2CEEF' }, { name: 'Gray, Table Style Medium 1', head: '#404040', band: '#D9D9D9' },
];
const BORDERS = [
  ['bottom', 'Bottom Border'], ['top', 'Top Border'], ['left', 'Left Border'], ['right', 'Right Border'], ['none', 'No Border'], ['all', 'All Borders'],
  ['outside', 'Outside Borders'], ['thickOutside', 'Thick Outside Borders'], ['bottomDouble', 'Bottom Double Border'], ['thickBottom', 'Thick Bottom Border'], ['topBottom', 'Top and Bottom Border'],
];

/** Largest index i with arr[i] <= pos (arr is non-decreasing prefix sums). */
function idxAt(arr, pos, max) {
  let lo = 0; let hi = max;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (arr[mid] <= pos) lo = mid; else hi = mid - 1; }
  return lo;
}
const norm = (a, b) => ({ r1: Math.min(a.r, b.r), c1: Math.min(a.c, b.c), r2: Math.max(a.r, b.r), c2: Math.max(a.c, b.c) });
const isFullCol = (g) => g.r1 === 0 && g.r2 >= MAX_ROWS - 1;
const isFullRow = (g) => g.c1 === 0 && g.c2 >= MAX_COLS - 1;
const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;
function textWidth(text, f) {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return text.length * 7;
  ctx.font = `${f.i ? 'italic ' : ''}${f.b ? 'bold ' : ''}${f.size || DEFAULT_SIZE}pt ${FONT_STACK(f.font)}`;
  return ctx.measureText(text).width;
}
/** Tab-separated text (as Excel puts on the clipboard) → rows; quoted fields may hold tabs and newlines. */
function parseTsv(text) {
  const rows = [[]];
  let cur = ''; let q = false;
  const t = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"' && t[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; continue; }
    if (ch === '"' && cur === '') q = true;
    else if (ch === '\t') { rows[rows.length - 1].push(cur); cur = ''; } else if (ch === '\n') { rows[rows.length - 1].push(cur); rows.push([]); cur = ''; } else cur += ch;
  }
  rows[rows.length - 1].push(cur);
  return rows;
}
const tsvCell = (v) => (/[\t\n"]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Formula text as Excel shows it after Enter: function names and references in capitals, missing ")" added. */
function tidyFormula(text) {
  if (text[0] !== '=') return text;
  let out = `=${tokenize(text.slice(1)).map((t) => (['fn', 'range', 'colrange', 'rowrange', 'bool'].includes(t.type) && !t.text.includes('!') ? t.text.toUpperCase() : t.text)).join('')}`;
  let open = 0;
  for (const t of tokenize(out.slice(1))) { if (t.text === '(') open++; if (t.text === ')') open--; }
  if (open > 0) out += ')'.repeat(open);
  return out;
}

/* ---------------- Small dialog used for widths, heights, names and rule values ---------------- */
function MiniDialog({ title, fields, onOk, onCancel, okLabel = 'OK', children }) {
  const [vals, setVals] = useState(() => Object.fromEntries(fields.map((f) => [f.name, f.value ?? ''])));
  return (
    <div className="sx-dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <form className="sx-dialog" role="dialog" aria-label={title} onSubmit={(e) => { e.preventDefault(); onOk(vals); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
        <div className="sx-dialog-title">{title}</div>
        {fields.map((f, i) => (
          <label key={f.name} className="sx-field">{f.label}
            {f.options ? (
              <select className="select" value={vals[f.name]} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })}>{f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
            ) : <input className="input" autoFocus={i === 0} value={vals[f.name]} type={f.type || 'text'} onChange={(e) => setVals({ ...vals, [f.name]: e.target.value })} onFocus={(e) => e.target.select()} />}
          </label>
        ))}
        {children}
        <div className="sx-dialog-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button>
          <button type="submit" className="btn btn-primary btn-sm">{okLabel}</button>
        </div>
      </form>
    </div>
  );
}

/**
 * Excel-style workbook editor. `book` is read once when it opens; changes are reported through onChange(book).
 * readOnly shows the same grid (selection, copy, find, sheet tabs) without editing.
 */
export default function SheetEditor({ book: initial, onChange, name = 'Book', onSave, toast = () => {}, readOnly = false }) {
  const bookRef = useRef(null);
  if (!bookRef.current) bookRef.current = normalizeBook(cloneBook(initial));
  const book = bookRef.current;
  const [ver, setVer] = useState(0);
  const [si, setSiState] = useState(() => book.active || 0);
  const s = book.sheets[si] || book.sheets[0];
  const engine = useMemo(() => new Engine(book), [ver, book]); // eslint-disable-line react-hooks/exhaustive-deps
  const [act, setAct] = useState({ r: 0, c: 0 });
  const [foc, setFoc] = useState({ r: 0, c: 0 });
  const sel = useMemo(() => norm(act, foc), [act, foc]);
  const [edit, setEdit] = useState(null); // { r, c, text, mode: 'enter' | 'edit', bar }
  const [tab, setTab] = useState('home');
  const [menu, setMenu] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [scroll, setScroll] = useState({ x: 0, y: 0 });
  const [view, setView] = useState({ w: 800, h: 500 });
  const [showFormulas, setShowFormulas] = useState(false);
  const [headings, setHeadings] = useState(true);
  const [formulaBar, setFormulaBar] = useState(true);
  const [marquee, setMarquee] = useState(null);
  const [fillPreview, setFillPreview] = useState(null);
  const [painter, setPainter] = useState(null);
  const [ctxMenu, setCtxMenu] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [filterPop, setFilterPop] = useState(null);
  const [renaming, setRenaming] = useState(null);
  const [tabMenu, setTabMenu] = useState(null);
  const [acIdx, setAcIdx] = useState(0);
  const [find, setFind] = useState({ open: false, replace: false, text: '', repl: '', matchCase: false, whole: false, idx: 0 });
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [fontColor, setFontColor] = useState('#C00000');
  const [fillColor, setFillColor] = useState('#FFFF00');
  const rootRef = useRef(null);
  const scroller = useRef(null);
  const viewRef = useRef(null);
  const sink = useRef(null);
  const cellInput = useRef(null);
  const barInput = useRef(null);
  const nameBox = useRef(null);
  const findInput = useRef(null);
  const clip = useRef(null);
  const drag = useRef(null);
  const pointRef = useRef(null); // reference being inserted into a formula by clicking cells
  const history = useRef(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const live = useRef({});
  live.current = { act, foc, sel, edit, si, zoom, scroll };

  // Read-only views never change, so they skip the undo history (a big CSV would be serialized for nothing).
  if (!history.current) history.current = { stack: [{ json: readOnly ? '' : JSON.stringify(book), si, act, foc }], i: 0 };
  useMenuDismiss(menu, setMenu, () => focusGrid());
  useMenuPlacement(rootRef, menu, setMenu);
  const ribbonRef = useRef(null);
  useRibbonFit(ribbonRef, `${tab}:${readOnly}`);

  /* ----- Geometry ----- */
  const hidden = useMemo(() => new Set([...(s.hiddenRows || []), ...filteredRows(s, engine, si)]), [s, engine, si]);
  const hiddenC = useMemo(() => new Set(s.hiddenCols || []), [s, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const used = usedRange(s);
  const nRows = Math.min(MAX_ROWS, Math.max(1000, used.rows + 200, act.r + 60, foc.r < MAX_ROWS - 1 ? foc.r + 60 : 0));
  const nCols = Math.min(MAX_COLS, Math.max(40, used.cols + 15, act.c + 15, foc.c < MAX_COLS - 1 ? foc.c + 15 : 0));
  // Rows without a height of their own grow to fit bigger fonts and wrapped text, as in Excel.
  const autoH = useMemo(() => {
    const m = {};
    const bump = (r, h) => { if (h > DEFAULT_ROW_H && h > (m[r] || 0)) m[r] = Math.min(400, h); };
    const lineH = (f) => Math.ceil((f.size || DEFAULT_SIZE) * 1.333 * 1.25);
    for (const [r, f] of Object.entries(s.rowFmt || {})) if (f?.size) bump(Number(r), lineH(f) + 5);
    for (const [k, f] of Object.entries(s.fmt)) {
      if (!f.size && !f.wrap) continue;
      const [r, c] = k.split(',').map(Number);
      if (s.rowH[r] != null) continue;
      let lines = 1;
      if (f.wrap && getRaw(s, r, c) !== '') {
        const t = display(engine.value(si, r, c), f).text;
        const w = Math.max(10, (s.colW[c] ?? DEFAULT_COL_W) - 7);
        lines = t.split(/\n/).reduce((n, part) => n + Math.max(1, Math.ceil(textWidth(part, f) / w)), 0);
      }
      bump(r, lines * lineH(f) + 5);
    }
    return m;
  }, [s, engine, si]); // eslint-disable-line react-hooks/exhaustive-deps
  const rowTop = useMemo(() => {
    const a = new Float64Array(nRows + 1);
    for (let r = 0; r < nRows; r++) a[r + 1] = a[r] + (hidden.has(r) ? 0 : (s.rowH[r] ?? autoH[r] ?? DEFAULT_ROW_H));
    return a;
  }, [nRows, hidden, s, ver, autoH]); // eslint-disable-line react-hooks/exhaustive-deps
  const colLeft = useMemo(() => {
    const a = new Float64Array(nCols + 1);
    for (let c = 0; c < nCols; c++) a[c + 1] = a[c] + (hiddenC.has(c) ? 0 : (s.colW[c] ?? DEFAULT_COL_W));
    return a;
  }, [nCols, hiddenC, s, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const hw = headings ? HEAD_W : 0;
  const hh = headings ? HEAD_H : 0;
  const fr = { r: Math.min(s.freeze?.r || 0, nRows - 1), c: Math.min(s.freeze?.c || 0, nCols - 1) };
  const frW = colLeft[fr.c];
  const frH = rowTop[fr.r];
  const vw = view.w / zoom;
  const vh = view.h / zoom;
  const paneW = Math.max(0, vw - hw - frW);
  const paneH = Math.max(0, vh - hh - frH);
  const sx = scroll.x;
  const sy = scroll.y;
  const visCols = [idxAt(colLeft, frW + sx, nCols - 1), Math.min(nCols - 1, idxAt(colLeft, frW + sx + paneW, nCols - 1))];
  const visRows = [idxAt(rowTop, frH + sy, nRows - 1), Math.min(nRows - 1, idxAt(rowTop, frH + sy + paneH, nRows - 1))];

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setView({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  const onScroll = () => {
    const el = scroller.current;
    setScroll({ x: el.scrollLeft / live.current.zoom, y: el.scrollTop / live.current.zoom });
  };
  useEffect(() => { onScroll(); }, [zoom]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Scroll so that (r, c) is in view (frozen rows / columns never need scrolling). */
  const reveal = (r, c) => {
    const el = scroller.current;
    if (!el) return;
    const z = live.current.zoom;
    if (r >= fr.r && r < nRows) {
      const top = rowTop[r] - frH; const bottom = rowTop[r + 1] - frH;
      if (top < sy) el.scrollTop = top * z; else if (bottom > sy + paneH) el.scrollTop = (bottom - paneH) * z;
    }
    if (c >= fr.c && c < nCols) {
      const left = colLeft[c] - frW; const right = colLeft[c + 1] - frW;
      if (left < sx) el.scrollLeft = left * z; else if (right > sx + paneW) el.scrollLeft = (right - paneW) * z;
    }
  };

  /** Position under the pointer → { r, c, zone: 'cell' | 'col' | 'row' | 'corner', x, y } in content units. */
  const hit = (clientX, clientY) => {
    const rect = viewRef.current.getBoundingClientRect();
    const x = (clientX - rect.left) / zoom;
    const y = (clientY - rect.top) / zoom;
    const cx = x - hw < frW ? x - hw : x - hw + sx;
    const cy = y - hh < frH ? y - hh : y - hh + sy;
    const c = idxAt(colLeft, Math.max(0, cx), nCols - 1);
    const r = idxAt(rowTop, Math.max(0, cy), nRows - 1);
    const zone = x < hw && y < hh ? 'corner' : y < hh ? 'col' : x < hw ? 'row' : 'cell';
    return { r, c, zone, cx, cy, x, y };
  };

  /* ----- Merges ----- */
  const mergeAt = (r, c) => s.merges.find((g) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2) || null;
  /** A selection grown to cover every merged block it touches. */
  const growToMerges = (g) => {
    let out = { ...g };
    for (let again = true; again;) {
      again = false;
      for (const m of s.merges) {
        if (m.r2 < out.r1 || m.r1 > out.r2 || m.c2 < out.c1 || m.c1 > out.c2) continue;
        const n = { r1: Math.min(out.r1, m.r1), c1: Math.min(out.c1, m.c1), r2: Math.max(out.r2, m.r2), c2: Math.max(out.c2, m.c2) };
        if (n.r1 !== out.r1 || n.c1 !== out.c1 || n.r2 !== out.r2 || n.c2 !== out.c2) { out = n; again = true; }
      }
    }
    return out;
  };

  /* ----- Changes, undo / redo ----- */
  const syncHist = () => { const h = history.current; setHist({ undo: h.i > 0, redo: h.i < h.stack.length - 1 }); };
  const record = () => {
    const h = history.current;
    const json = JSON.stringify(bookRef.current);
    if (h.stack[h.i]?.json === json) return;
    h.stack = h.stack.slice(0, h.i + 1);
    h.stack.push({ json, si: live.current.si, act: live.current.act, foc: live.current.foc });
    if (h.stack.length > 100) h.stack.shift();
    h.i = h.stack.length - 1;
    syncHist();
  };
  /** Change the workbook (fn gets the active sheet and the book), then record it for undo and report it. */
  const mutate = (fn) => {
    if (readOnly) return;
    fn(bookRef.current.sheets[live.current.si], bookRef.current);
    bookRef.current.active = live.current.si;
    record();
    setVer((v) => v + 1);
    onChangeRef.current?.(bookRef.current);
  };
  const restore = (entry) => {
    bookRef.current = normalizeBook(JSON.parse(entry.json));
    setSiState(Math.min(entry.si, bookRef.current.sheets.length - 1));
    setAct(entry.act); setFoc(entry.foc);
    setVer((v) => v + 1);
    onChangeRef.current?.(bookRef.current);
    syncHist();
  };
  const undo = () => { if (edit) { cancelEdit(); return; } const h = history.current; if (h.i > 0) { h.i -= 1; restore(h.stack[h.i]); } };
  const redo = () => { const h = history.current; if (h.i < h.stack.length - 1) { h.i += 1; restore(h.stack[h.i]); } };

  const focusGrid = () => setTimeout(() => sink.current?.focus({ preventScroll: true }), 0);
  useEffect(() => { focusGrid(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- Selection ----- */
  const select = (a, f = a, { scrollTo = true } = {}) => {
    const r = Math.max(0, Math.min(MAX_ROWS - 1, a.r)); const c = Math.max(0, Math.min(MAX_COLS - 1, a.c));
    const m = mergeAt(r, c);
    const na = m ? { r: m.r1, c: m.c1 } : { r, c };
    setAct(na);
    setFoc(f === a ? (m ? { r: m.r2, c: m.c2 } : na) : f);
    if (scrollTo) setTimeout(() => reveal(f.r, f.c), 0);
  };
  const isHiddenR = (r) => hidden.has(r);
  const isHiddenC = (c) => hiddenC.has(c);
  const step = (pos, d, max, isHidden) => {
    let n = pos + d;
    while (n >= 0 && n < max && isHidden(n)) n += d;
    return Math.max(0, Math.min(max - 1, n));
  };
  /** Ctrl+arrow: to the edge of the current block of data, or the next filled cell. */
  const jump = (r, c, dr, dc) => {
    const filled = (rr, cc) => getRaw(s, rr, cc) !== '';
    const limR = Math.max(used.rows, r + 1); const limC = Math.max(used.cols, c + 1);
    let nr = r; let nc = c;
    const next = () => { nr += dr; nc += dc; return nr >= 0 && nc >= 0 && (dr <= 0 || nr < limR) && (dc <= 0 || nc < limC); };
    if (filled(r, c) && filled(r + dr, c + dc)) {
      while (next() && filled(nr, nc));
      return { r: nr - dr, c: nc - dc };
    }
    while (next()) if (filled(nr, nc)) return { r: nr, c: nc };
    return { r: dr > 0 ? Math.max(r, limR - 1 === r ? MAX_ROWS - 1 : limR - 1) : dr < 0 ? 0 : r, c: dc > 0 ? Math.max(c, limC - 1) : dc < 0 ? 0 : c };
  };
  const move = (dr, dc, { extend = false, ctrl = false } = {}) => {
    const from = extend ? foc : act;
    let r; let c;
    if (ctrl) ({ r, c } = jump(from.r, from.c, dr, dc));
    else {
      const m = !extend && mergeAt(from.r, from.c);
      r = dr ? step(dr > 0 && m ? m.r2 : from.r, dr, MAX_ROWS, isHiddenR) : from.r;
      c = dc ? step(dc > 0 && m ? m.c2 : from.c, dc, MAX_COLS, isHiddenC) : from.c;
    }
    if (extend) { setFoc({ r, c }); setTimeout(() => reveal(r, c), 0); } else select({ r, c });
  };

  /* ----- Editing ----- */
  const startEdit = (text, mode = 'enter', bar = false) => {
    if (readOnly) return;
    const raw = getRaw(s, act.r, act.c);
    setEdit({ r: act.r, c: act.c, text: text ?? editText(raw, effFmt(s, act.r, act.c)), mode, bar });
    pointRef.current = null;
    setAcIdx(0);
  };
  // The in-cell editor takes focus as soon as it appears, before the next key arrives (fast typing would
  // otherwise land in the grid and start the edit over).
  const editKey = edit && !edit.bar ? `${edit.r}:${edit.c}` : null;
  useLayoutEffect(() => {
    const el = cellInput.current;
    if (!editKey || !el || document.activeElement === el) return;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [editKey]);
  const cancelEdit = () => { setEdit(null); pointRef.current = null; focusGrid(); };
  const writeCell = (sh, r, c, text, { widen = false } = {}) => {
    const { raw, fmt } = parseInput(tidyFormula(text), effFmt(sh, r, c));
    setRaw(sh, r, c, raw);
    if (fmt) patchFmt(sh, { r1: r, c1: c, r2: r, c2: c }, fmt);
    // Like Excel, a column still at its default width grows to fit a formatted number or date typed into it.
    if (widen && fmt && sh.colW[c] == null && typeof literal(raw) === 'number') {
      const f = effFmt(sh, r, c);
      const d = display(Number(raw), f);
      const need = Math.ceil(textWidth(d.prefix ? `${d.prefix} ${d.text}` : d.text, f) + 12);
      if (need > DEFAULT_COL_W) sh.colW[c] = Math.min(400, need);
    }
  };
  /** Store the edit; `all` (Ctrl+Enter) puts it in every selected cell, adjusting formulas. */
  const commitEdit = (dr = 0, dc = 0, { all = false } = {}) => {
    const e = live.current.edit;
    if (!e) return;
    mutate((sh) => {
      if (all && (sel.r1 !== sel.r2 || sel.c1 !== sel.c2)) {
        const g = clampRange(sh, sel);
        const { raw } = parseInput(tidyFormula(e.text), effFmt(sh, e.r, e.c));
        for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) writeCell(sh, r, c, raw[0] === '=' ? shiftByCell(raw, r - e.r, c - e.c) : e.text);
      } else writeCell(sh, e.r, e.c, e.text, { widen: true });
    });
    setEdit(null);
    pointRef.current = null;
    if (dr || dc) move(dr, dc);
    focusGrid();
  };
  const shiftByCell = (raw, dr, dc) => shiftFormula(raw, dr, dc);

  // Formula autocomplete: function names matching the word being typed.
  const acList = useMemo(() => {
    if (!edit || edit.text[0] !== '=') return [];
    const m = /(?:^|[^A-Za-z0-9_.$!:])([A-Za-z][A-Za-z0-9.]*)$/.exec(edit.text.slice(1));
    if (!m || /^[A-Za-z]{1,3}\d+$/.test(m[1])) return [];
    const w = m[1].toUpperCase();
    return FUNCTION_NAMES.filter((n) => n.startsWith(w)).slice(0, 8);
  }, [edit]);
  const acceptAc = (name2) => {
    const t = edit.text.replace(/([A-Za-z][A-Za-z0-9.]*)$/, `${name2}(`);
    setEdit({ ...edit, text: t });
    setTimeout(() => { const el = edit.bar ? barInput.current : cellInput.current; el?.focus(); el?.setSelectionRange(t.length, t.length); }, 0);
  };

  /** While typing a formula, clicking a cell inserts its reference (if the caret is where a reference can go). */
  const canPoint = () => {
    const e = live.current.edit;
    if (!e || e.text[0] !== '=') return false;
    const el = e.bar ? barInput.current : cellInput.current;
    const pos = el?.selectionStart ?? e.text.length;
    if (pointRef.current && pointRef.current.end === pos) return true;
    return /[=(,+\-*/^&<>:;]\s*$/.test(e.text.slice(0, pos));
  };
  const pointTo = (g) => {
    const e = live.current.edit;
    const el = e.bar ? barInput.current : cellInput.current;
    const pos = el?.selectionStart ?? e.text.length;
    const start = pointRef.current && pointRef.current.end === pos ? pointRef.current.start : pos;
    const ref = rangeName(g);
    const text = e.text.slice(0, start) + ref + e.text.slice(pos);
    pointRef.current = { start, end: start + ref.length, origin: pointRef.current?.origin || { r: g.r1, c: g.c1 } };
    setEdit({ ...e, text });
    setTimeout(() => { el?.focus({ preventScroll: true }); el?.setSelectionRange(start + ref.length, start + ref.length); }, 0);
  };

  /* ----- Formatting ----- */
  const af = effFmt(s, act.r, act.c);
  const fmtSel = (patch) => mutate((sh) => patchFmt(sh, sel, patch));
  const toggle = (k) => fmtSel({ [k]: af[k] ? undefined : true });
  const growFont = (d) => {
    const cur = af.size || DEFAULT_SIZE;
    const next = d > 0 ? SIZES.find((x) => x > cur) || cur + 10 : [...SIZES].reverse().find((x) => x < cur) || Math.max(1, cur - 1);
    fmtSel({ size: next === DEFAULT_SIZE ? undefined : next });
  };
  const setBorders = (kind) => mutate((sh) => {
    const g = clampRange(sh, sel);
    for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
      const cur = { ...(sh.fmt[key(r, c)]?.bd || {}) };
      const top = r === g.r1; const bottom = r === g.r2; const left = c === g.c1; const right = c === g.c2;
      let bd = cur;
      switch (kind) {
        case 'none': bd = {}; break;
        case 'all': bd = { t: 'thin', r: 'thin', b: 'thin', l: 'thin' }; break;
        case 'bottom': if (bottom) bd = { ...cur, b: 'thin' }; break;
        case 'top': if (top) bd = { ...cur, t: 'thin' }; break;
        case 'left': if (left) bd = { ...cur, l: 'thin' }; break;
        case 'right': if (right) bd = { ...cur, r: 'thin' }; break;
        case 'outside': case 'thickOutside': { const w = kind === 'outside' ? 'thin' : 'thick'; bd = { ...cur, ...(top ? { t: w } : {}), ...(bottom ? { b: w } : {}), ...(left ? { l: w } : {}), ...(right ? { r: w } : {}) }; break; }
        case 'bottomDouble': if (bottom) bd = { ...cur, b: 'double' }; break;
        case 'thickBottom': if (bottom) bd = { ...cur, b: 'thick' }; break;
        case 'topBottom': bd = { ...cur, ...(top ? { t: 'thin' } : {}), ...(bottom ? { b: 'thin' } : {}) }; break;
        default: break;
      }
      patchFmt(sh, { r1: r, c1: c, r2: r, c2: c }, { bd: Object.keys(bd).length ? bd : undefined });
    }
  });
  /** Columns still at the default width grow to fit numbers in the selection (Excel does this when a format is applied). */
  const widenFor = (sh, g) => {
    const cg = clampRange(sh, g);
    const eng = new Engine(bookRef.current);
    for (let c = cg.c1; c <= cg.c2 && c - cg.c1 < 200; c++) {
      if (sh.colW[c] != null) continue;
      let need = 0;
      for (let r = cg.r1; r <= cg.r2 && r - cg.r1 < 5000; r++) {
        const v = eng.value(si, r, c);
        if (typeof v !== 'number' || mergeAt(r, c)) continue;
        const f = effFmt(sh, r, c);
        const d = display(v, f);
        need = Math.max(need, textWidth(d.prefix ? `${d.prefix} ${d.text}` : d.text, f) + 12);
      }
      if (need > DEFAULT_COL_W) sh.colW[c] = Math.min(400, Math.ceil(need));
    }
  };
  const setNumber = (nf, dp) => mutate((sh) => {
    patchFmt(sh, sel, { nf: nf === 'general' ? undefined : nf, dp: dp ?? undefined, sep: nf === 'number' ? af.sep : undefined });
    widenFor(sh, sel);
  });
  const changeDecimals = (d) => {
    const v = engine.value(si, act.r, act.c);
    let cur = af.dp;
    if (cur == null) cur = af.nf && af.nf !== 'general' ? NUMBER_FORMATS.find((x) => x.key === af.nf)?.dp ?? 0 : (typeof v === 'number' ? (String(v).split('.')[1] || '').length : 0);
    const next = Math.max(0, Math.min(15, cur + d));
    mutate((sh) => { patchFmt(sh, sel, { dp: next, ...(af.nf ? {} : { nf: 'number' }) }); widenFor(sh, sel); });
  };
  const applyCellStyle = (patch) => mutate((sh) => {
    const g = clampRange(sh, sel);
    for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
      const cur = sh.fmt[key(r, c)] || {};
      const keepNf = cur.nf ? { nf: cur.nf, ...(cur.dp != null ? { dp: cur.dp } : {}) } : {};
      const n = patch ? { ...keepNf, ...patch } : keepNf;
      if (Object.keys(n).length) sh.fmt[key(r, c)] = n; else delete sh.fmt[key(r, c)];
    }
  });
  const formatAsTable = (st) => {
    const g0 = sel.r1 === sel.r2 && sel.c1 === sel.c2 ? currentRegion(s, act.r, act.c) : clampRange(s, sel);
    mutate((sh) => {
      for (let r = g0.r1; r <= g0.r2; r++) for (let c = g0.c1; c <= g0.c2; c++) {
        const head = r === g0.r1;
        const band = !head && (r - g0.r1) % 2 === 1;
        patchFmt(sh, { r1: r, c1: c, r2: r, c2: c }, head ? { fill: st.head, color: '#FFFFFF', b: true } : { fill: band ? st.band : undefined, color: undefined, b: undefined, bd: { b: 'thin' } });
      }
      sh.filter = { ...g0, hide: {} };
    });
    select({ r: g0.r1, c: g0.c1 }, { r: g0.r2, c: g0.c2 });
  };
  const merge = (kind) => mutate((sh) => {
    const g = clampRange(sh, sel);
    sh.merges = sh.merges.filter((m) => m.r2 < g.r1 || m.r1 > g.r2 || m.c2 < g.c1 || m.c1 > g.c2);
    if (kind === 'unmerge') return;
    const blocks = kind === 'across' ? Array.from({ length: g.r2 - g.r1 + 1 }, (_, i) => ({ ...g, r1: g.r1 + i, r2: g.r1 + i })) : [g];
    for (const b of blocks) {
      if (b.r1 === b.r2 && b.c1 === b.c2) continue;
      // Like Excel, only the upper-left value is kept.
      for (let r = b.r1; r <= b.r2; r++) for (let c = b.c1; c <= b.c2; c++) if (r !== b.r1 || c !== b.c1) setRaw(sh, r, c, '');
      sh.merges.push(b);
      if (kind === 'center') patchFmt(sh, { r1: b.r1, c1: b.c1, r2: b.r1, c2: b.c1 }, { ha: 'center' });
    }
  });

  /* ----- Rows, columns, sheets ----- */
  const insertAxis = (axis) => {
    const n = axis === 'row' ? sel.r2 - sel.r1 + 1 : sel.c2 - sel.c1 + 1;
    if (n > 5000 && !isFullCol(sel) && !isFullRow(sel)) return;
    const count = axis === 'row' ? (isFullCol(sel) ? 1 : n) : (isFullRow(sel) ? 1 : n);
    mutate((_, b) => shiftAxis(b, si, axis, axis === 'row' ? sel.r1 : sel.c1, count));
  };
  const deleteAxis = (axis) => {
    const at = axis === 'row' ? sel.r1 : sel.c1;
    const count = axis === 'row' ? Math.min(sel.r2, Math.max(used.rows, sel.r1)) - sel.r1 + 1 : Math.min(sel.c2, Math.max(used.cols, sel.c1)) - sel.c1 + 1;
    mutate((_, b) => shiftAxis(b, si, axis, at, -count));
    select({ r: axis === 'row' ? sel.r1 : act.r, c: axis === 'col' ? sel.c1 : act.c });
  };
  const switchSheet = (i) => {
    if (edit) commitEdit();
    setSiState(i);
    bookRef.current.active = i;
    setAct({ r: 0, c: 0 }); setFoc({ r: 0, c: 0 });
    if (scroller.current) { scroller.current.scrollTop = 0; scroller.current.scrollLeft = 0; }
    setFilterPop(null);
    focusGrid();
  };
  const addSheet = () => {
    const at = si + 1;
    mutate((_, b) => { b.sheets.splice(at, 0, newSheet(freshSheetName(b))); });
    switchSheet(at);
  };
  const deleteSheet = (i) => {
    if (book.sheets.length < 2) { toast('A workbook must contain at least one visible worksheet', { type: 'warning' }); return; }
    const nameOf = book.sheets[i].name;
    mutate((_, b) => { b.sheets.splice(i, 1); });
    switchSheet(Math.max(0, Math.min(i, bookRef.current.sheets.length - 1)));
    toast(`Deleted “${nameOf}”. Press Ctrl+Z to bring it back.`, { type: 'info' });
  };
  const duplicateSheet = (i) => {
    mutate((_, b) => { const c = cloneBook(b.sheets[i]); c.name = uniqueCopyName(b, b.sheets[i].name); b.sheets.splice(i + 1, 0, c); });
    switchSheet(i + 1);
  };
  const moveSheet = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= book.sheets.length) return;
    mutate((_, b) => { const [x] = b.sheets.splice(i, 1); b.sheets.splice(j, 0, x); });
    switchSheet(j);
  };
  const doRename = (i, nm) => {
    const n = nm.trim();
    setRenaming(null);
    if (!n || n === book.sheets[i].name) { focusGrid(); return; }
    if (/[\\/?*[\]:]/.test(n) || n.length > 31) { toast('Sheet names can’t contain \\ / ? * [ ] : and must be 31 characters or fewer', { type: 'warning' }); return; }
    if (book.sheets.some((x, k) => k !== i && x.name.toUpperCase() === n.toUpperCase())) { toast('That name is already taken. Try a different one.', { type: 'warning' }); return; }
    mutate((_, b) => renameSheet(b, i, n));
    focusGrid();
  };

  /* ----- Clear, fill, sort, filter ----- */
  const clearSel = (what) => mutate((sh) => {
    const g = clampRange(sh, sel);
    if (what !== 'formats') for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= Math.min(g.c2, (sh.data[r]?.length || 0) - 1); c++) setRaw(sh, r, c, '');
    if (what !== 'contents') {
      for (const k of Object.keys(sh.fmt)) { const [r, c] = k.split(',').map(Number); if (r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2) delete sh.fmt[k]; }
      if (isFullCol(sel)) for (let c = sel.c1; c <= sel.c2 && c < nCols; c++) delete sh.colFmt[c];
      if (isFullRow(sel)) for (let r = sel.r1; r <= sel.r2 && r < nRows; r++) delete sh.rowFmt[r];
    }
  });
  const fillDir = (dir) => mutate((sh) => {
    const g = clampRange(sh, sel);
    if (dir === 'down' && g.r2 > g.r1) fillRange(sh, { ...g, r2: g.r1 }, g);
    if (dir === 'up' && g.r2 > g.r1) fillRange(sh, { ...g, r1: g.r2 }, g);
    if (dir === 'right' && g.c2 > g.c1) fillRange(sh, { ...g, c2: g.c1 }, g);
    if (dir === 'left' && g.c2 > g.c1) fillRange(sh, { ...g, c1: g.c2 }, g);
  });
  // Copy the row above / the column to the left (Ctrl+D / Ctrl+R) when only one row / column is selected.
  const fillShortcut = (dir) => {
    if (dir === 'down' && sel.r1 === sel.r2) { if (sel.r1 === 0) return; mutate((sh) => fillRange(sh, { ...clampRange(sh, sel), r1: sel.r1 - 1, r2: sel.r1 - 1 }, { ...clampRange(sh, sel), r1: sel.r1 - 1 })); return; }
    if (dir === 'right' && sel.c1 === sel.c2) { if (sel.c1 === 0) return; mutate((sh) => fillRange(sh, { ...clampRange(sh, sel), c1: sel.c1 - 1, c2: sel.c1 - 1 }, { ...clampRange(sh, sel), c1: sel.c1 - 1 })); return; }
    fillDir(dir);
  };
  /** The block a sort applies to and whether its first row is a header. */
  const sortTarget = () => {
    if (s.filter && act.c >= s.filter.c1 && act.c <= s.filter.c2) return { g: { ...s.filter, r1: s.filter.r1 + 1, r2: Math.max(s.filter.r2, used.rows - 1) }, header: false };
    if (sel.r1 !== sel.r2 || sel.c1 !== sel.c2) return { g: clampRange(s, sel), header: false };
    const g = currentRegion(s, act.r, act.c);
    const first = Array.from({ length: g.c2 - g.c1 + 1 }, (_, i) => engine.value(si, g.r1, g.c1 + i));
    const below = g.r2 > g.r1 ? Array.from({ length: g.c2 - g.c1 + 1 }, (_, i) => engine.value(si, g.r1 + 1, g.c1 + i)) : [];
    const header = g.r2 > g.r1 && first.every((v) => typeof v === 'string' && v) && (below.some((v) => typeof v !== 'string') || !!effFmt(s, g.r1, g.c1).b);
    return { g: header ? { ...g, r1: g.r1 + 1 } : g, header };
  };
  const sort = (desc, col = act.c) => {
    const { g } = sortTarget();
    if (g.r2 <= g.r1) return;
    mutate((sh) => sortRows(sh, engine, si, g, col, desc));
  };
  const toggleFilter = () => {
    if (s.filter) { mutate((sh) => { sh.filter = null; }); return; }
    const g = sel.r1 !== sel.r2 || sel.c1 !== sel.c2 ? clampRange(s, sel) : currentRegion(s, act.r, act.c);
    mutate((sh) => { sh.filter = { ...g, hide: {} }; });
  };
  const removeDuplicates = () => {
    const g = sel.r1 !== sel.r2 || sel.c1 !== sel.c2 ? clampRange(s, sel) : currentRegion(s, act.r, act.c);
    const { header } = sortTarget();
    const start = header ? g.r1 + 1 : g.r1;
    let removed = 0;
    mutate((sh) => {
      const seen = new Set();
      const keepRows = [];
      for (let r = start; r <= g.r2; r++) {
        const k2 = Array.from({ length: g.c2 - g.c1 + 1 }, (_, i) => textOf(engine, sh, si, r, g.c1 + i).toLowerCase()).join('\u0001');
        if (seen.has(k2)) { removed++; continue; }
        seen.add(k2);
        keepRows.push(copyBlock(sh, { r1: r, r2: r, c1: g.c1, c2: g.c2 })[0]);
      }
      for (let r = start; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) { setRaw(sh, r, c, ''); delete sh.fmt[key(r, c)]; }
      keepRows.forEach((row, i) => pasteBlock(sh, start + i, g.c1, [row], { move: true }));
    });
    toast(removed ? `${removed} duplicate value${removed === 1 ? '' : 's'} found and removed; ${g.r2 - start + 1 - removed} unique values remain.` : 'No duplicate values found.', { type: removed ? 'success' : 'info' });
  };

  /* ----- AutoSum & functions ----- */
  const autoSum = (fn = 'SUM') => {
    if (readOnly) return;
    if (sel.r1 !== sel.r2 || sel.c1 !== sel.c2) {
      const g = clampRange(s, sel);
      mutate((sh) => { for (let c = g.c1; c <= g.c2; c++) writeCell(sh, g.r2 + 1, c, `=${fn}(${cellName(g.r1, c)}:${cellName(g.r2, c)})`); });
      return;
    }
    const isNum = (r, c) => r >= 0 && c >= 0 && typeof engine.value(si, r, c) === 'number';
    let range = '';
    if (isNum(act.r - 1, act.c)) { let r = act.r - 1; while (isNum(r - 1, act.c)) r--; range = `${cellName(r, act.c)}:${cellName(act.r - 1, act.c)}`; } else if (isNum(act.r, act.c - 1)) { let c = act.c - 1; while (isNum(act.r, c - 1)) c--; range = `${cellName(act.r, c)}:${cellName(act.r, act.c - 1)}`; }
    startEdit(`=${fn}(${range})`, 'edit');
  };
  const insertFunction = (fn) => { setMenu(null); startEdit(`=${fn}(`, 'edit'); };

  /* ----- Find & replace ----- */
  const matches = useMemo(() => {
    if (!find.open || !find.text) return [];
    const out = [];
    const needle = find.matchCase ? find.text : find.text.toLowerCase();
    for (let r = 0; r < used.rows; r++) {
      const row = s.data[r];
      for (let c = 0; c < row.length; c++) {
        if (row[c] === '') continue;
        let t = textOf(engine, s, si, r, c);
        if (!find.matchCase) t = t.toLowerCase();
        if (find.whole ? t === needle : t.includes(needle)) out.push({ r, c });
        if (out.length >= 10000) return out;
      }
    }
    return out;
  }, [find.open, find.text, find.matchCase, find.whole, engine, s, si]); // eslint-disable-line react-hooks/exhaustive-deps
  const goMatch = (i) => {
    if (!matches.length) return;
    const k = ((i % matches.length) + matches.length) % matches.length;
    setFind((f) => ({ ...f, idx: k }));
    select(matches[k]);
  };
  const replaceIn = (raw) => {
    const flags = find.matchCase ? 'g' : 'gi';
    if (find.whole) return find.repl;
    return raw.replace(new RegExp(find.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags), () => find.repl);
  };
  const replaceOne = () => {
    const m = matches[((find.idx % matches.length) + matches.length) % matches.length];
    if (!m) return;
    const raw = getRaw(s, m.r, m.c);
    if (raw[0] === '=') { toast('Cells with formulas are skipped by Replace', { type: 'info' }); goMatch(find.idx + 1); return; }
    mutate((sh) => writeCell(sh, m.r, m.c, replaceIn(raw)));
  };
  const replaceAll = () => {
    let n = 0;
    mutate((sh) => { for (const m of matches) { const raw = getRaw(sh, m.r, m.c); if (raw[0] === '=') continue; writeCell(sh, m.r, m.c, replaceIn(raw)); n++; } });
    toast(n ? `All done. We made ${n} replacement${n === 1 ? '' : 's'}.` : 'We couldn’t find anything to replace.', { type: n ? 'success' : 'info' });
  };
  const openFind = (replace) => { setFind((f) => ({ ...f, open: true, replace: replace && !readOnly, idx: 0 })); setTimeout(() => { findInput.current?.focus(); findInput.current?.select(); }, 0); };

  /* ----- Clipboard ----- */
  const onCopy = (e, cut = false) => {
    if (edit) return;
    // Shared links that don't allow copying (.no-copy stage) get nothing on the clipboard.
    if (rootRef.current?.closest('.no-copy')) { e.preventDefault(); return; }
    const g = clampRange(s, sel);
    const rows = [];
    let html = '<table>';
    for (let r = g.r1; r <= g.r2; r++) {
      if (hidden.has(r)) continue;
      const row = [];
      html += '<tr>';
      for (let c = g.c1; c <= g.c2; c++) {
        const t = textOf(engine, s, si, r, c);
        row.push(t);
        const f = effFmt(s, r, c);
        html += `<td style="${[f.b && 'font-weight:bold', f.i && 'font-style:italic', f.color && `color:${f.color}`, f.fill && `background:${f.fill}`].filter(Boolean).join(';')}">${escHtml(t)}</td>`;
      }
      html += '</tr>';
      rows.push(row);
    }
    html += '</table>';
    const tsv = rows.map((r) => r.map(tsvCell).join('\t')).join('\n');
    e.clipboardData.setData('text/plain', tsv);
    e.clipboardData.setData('text/html', html);
    e.preventDefault();
    const vals = [];
    for (let r = g.r1; r <= g.r2; r++) { const row = []; for (let c = g.c1; c <= g.c2; c++) { const v = engine.value(si, r, c); row.push(v === null || isErr(v) ? (isErr(v) ? v.code : '') : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v)); } vals.push(row); }
    clip.current = { block: copyBlock(s, g), vals, from: { r: g.r1, c: g.c1 }, si, g, tsv, cut };
    setMarquee({ si, g });
  };
  const pasteInternal = (mode = 'all') => {
    const cp = clip.current;
    if (!cp) return false;
    const block = mode === 'values' ? cp.vals.map((row, i) => row.map((v, j) => ({ raw: v, fmt: cp.block[i][j].fmt }))) : cp.block;
    const h = block.length; const w = block[0]?.length || 0;
    const single = h === 1 && w === 1 && (sel.r1 !== sel.r2 || sel.c1 !== sel.c2);
    const g = single ? clampRange(s, sel) : { r1: act.r, c1: act.c, r2: act.r + h - 1, c2: act.c + w - 1 };
    mutate((sh, b) => {
      const src = b.sheets[cp.si];
      if (mode === 'transpose') {
        const t = block[0].map((_, j) => block.map((row) => row[j]));
        pasteBlock(sh, act.r, act.c, t, { formats: true });
      } else if (single) {
        for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) pasteBlock(sh, r, c, block, { from: mode === 'values' ? null : cp.from, formats: mode !== 'values', values: mode !== 'formats' });
      } else {
        if (cp.cut && src) for (let r = cp.g.r1; r <= cp.g.r2; r++) for (let c = cp.g.c1; c <= cp.g.c2; c++) { setRaw(src, r, c, ''); delete src.fmt[key(r, c)]; }
        pasteBlock(sh, act.r, act.c, block, { from: mode === 'values' ? null : cp.from, move: cp.cut, values: mode !== 'formats', formats: mode !== 'values' });
      }
    });
    if (!single) setFoc({ r: act.r + (mode === 'transpose' ? w : h) - 1, c: act.c + (mode === 'transpose' ? h : w) - 1 });
    if (cp.cut) { clip.current = null; setMarquee(null); }
    return true;
  };
  const onPaste = (e) => {
    if (edit || readOnly) return;
    e.preventDefault();
    const text = e.clipboardData.getData('text/plain');
    const cp = clip.current;
    if (cp && text.replace(/\r/g, '').replace(/\n$/, '') === cp.tsv) { pasteInternal(); return; }
    if (!text) return;
    const rows = parseTsv(text);
    mutate((sh) => rows.forEach((row, i) => row.forEach((v, j) => writeCell(sh, act.r + i, act.c + j, v))));
    setFoc({ r: act.r + rows.length - 1, c: act.c + Math.max(...rows.map((r) => r.length)) - 1 });
  };
  const pasteFromMenu = async (mode = 'all') => {
    setMenu(null); setCtxMenu(null);
    if (mode !== 'all' && pasteInternal(mode)) { focusGrid(); return; }
    try {
      const text = await navigator.clipboard.readText();
      if (clip.current && text.replace(/\r/g, '').replace(/\n$/, '') === clip.current.tsv) pasteInternal(mode);
      else if (text) {
        const rows = parseTsv(text);
        mutate((sh) => rows.forEach((row, i) => row.forEach((v, j) => writeCell(sh, act.r + i, act.c + j, v))));
      }
    } catch {
      if (!pasteInternal(mode)) toast('Your browser blocked access to the clipboard. Press Ctrl+V to paste.', { type: 'info' });
    }
    focusGrid();
  };
  const copyCut = (cut) => {
    setMenu(null); setCtxMenu(null);
    sink.current?.focus({ preventScroll: true });
    const ok = document.execCommand(cut ? 'cut' : 'copy');
    if (!ok) toast(`Press Ctrl+${cut ? 'X' : 'C'} to ${cut ? 'cut' : 'copy'}`, { type: 'info' });
  };

  /* ----- Keyboard on the grid ----- */
  const onGridKey = (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key;
    if (live.current.edit) { // a key that beat the editor's focus: it belongs to the edit
      if (k.length === 1 && !mod && !e.altKey) { e.preventDefault(); setEdit((x) => x && { ...x, text: x.text + k }); return; }
      onEditKey(e);
      return;
    }
    if (ctxMenu) setCtxMenu(null);
    const nav = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (nav[k]) { e.preventDefault(); move(...nav[k], { extend: e.shiftKey, ctrl: mod }); return; }
    if (k === 'Tab') { e.preventDefault(); move(0, e.shiftKey ? -1 : 1); return; }
    if (k === 'Enter' && !mod) { e.preventDefault(); move(e.shiftKey ? -1 : 1, 0); return; }
    if (k === 'PageDown' || k === 'PageUp') {
      e.preventDefault();
      if (mod) { const j = si + (k === 'PageDown' ? 1 : -1); if (j >= 0 && j < book.sheets.length) switchSheet(j); return; }
      const rowsPerPage = Math.max(1, Math.floor(paneH / DEFAULT_ROW_H));
      move(k === 'PageDown' ? rowsPerPage : -rowsPerPage, 0, { extend: e.shiftKey });
      return;
    }
    if (k === 'Home') { e.preventDefault(); if (mod) select({ r: 0, c: 0 }); else select({ r: act.r, c: 0 }); return; }
    if (k === 'End' && mod) { e.preventDefault(); select({ r: Math.max(0, used.rows - 1), c: Math.max(0, used.cols - 1) }); return; }
    if (k === 'Escape') { if (marquee) { setMarquee(null); clip.current = clip.current && { ...clip.current, cut: false }; } if (painter) setPainter(null); if (find.open) setFind((f) => ({ ...f, open: false })); e.stopPropagation(); return; }
    if (mod) {
      const lk = k.toLowerCase();
      const shortcuts = {
        a: () => select({ r: 0, c: 0 }, { r: MAX_ROWS - 1, c: MAX_COLS - 1 }, { scrollTo: false }),
        f: () => openFind(false), h: () => openFind(true), g: () => nameBox.current?.focus(),
        z: () => (e.shiftKey ? redo() : undo()), y: redo,
        b: () => toggle('b'), i: () => toggle('i'), u: () => toggle('u'), 5: () => toggle('s'),
        d: () => fillShortcut('down'), r: () => fillShortcut('right'),
        ';': () => { if (!readOnly) { const t = new Date(); mutate((sh) => writeCell(sh, act.r, act.c, `${t.getMonth() + 1}/${t.getDate()}/${t.getFullYear()}`)); } },
        p: () => printSheet(bookRef.current, si, name),
        ' ': () => select({ r: 0, c: act.c }, { r: MAX_ROWS - 1, c: foc.c }, { scrollTo: false }),
        l: () => e.shiftKey && toggleFilter(),
        $: () => setNumber('currency', 2), '%': () => setNumber('percent', 0), '!': () => setNumber('number', 2),
        1: () => e.shiftKey && setNumber('number', 2),
      };
      if (readOnly && !['a', 'f', 'g', 'p', ' ', 'c'].includes(lk)) return;
      const fn = shortcuts[lk] || (e.shiftKey && shortcuts[k]);
      if (fn) { e.preventDefault(); fn(); }
      return; // Ctrl+C / X / V reach the copy / cut / paste handlers; Ctrl+S reaches the preview
    }
    if (e.altKey && (k === '=' || k === '+')) { e.preventDefault(); autoSum(); return; }
    if (e.shiftKey && k === ' ') { e.preventDefault(); select({ r: act.r, c: 0 }, { r: foc.r, c: MAX_COLS - 1 }, { scrollTo: false }); return; }
    if (readOnly) return;
    if (k === 'F2') { e.preventDefault(); startEdit(undefined, 'edit'); return; }
    if (k === 'Delete') { e.preventDefault(); clearSel('contents'); return; }
    if (k === 'Backspace') { e.preventDefault(); mutate((sh) => setRaw(sh, act.r, act.c, '')); startEdit('', 'enter'); return; }
    if (k.length === 1 && !e.altKey) { e.preventDefault(); startEdit(k, 'enter'); }
  };

  const onEditKey = (e, bar = false) => {
    const mod = e.ctrlKey || e.metaKey;
    if (acList.length) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setAcIdx((i) => (i + 1) % acList.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setAcIdx((i) => (i - 1 + acList.length) % acList.length); return; }
      if (e.key === 'Tab') { e.preventDefault(); acceptAc(acList[acIdx] || acList[0]); return; }
    }
    if (e.key === 'Enter' && e.altKey) {
      e.preventDefault();
      const el = e.currentTarget; const p = el.selectionStart;
      const t = `${edit.text.slice(0, p)}\n${edit.text.slice(el.selectionEnd)}`;
      setEdit({ ...edit, text: t });
      setTimeout(() => el.setSelectionRange(p + 1, p + 1), 0);
      return;
    }
    if (e.key === 'Enter') { e.preventDefault(); commitEdit(mod ? 0 : e.shiftKey ? -1 : 1, 0, { all: mod }); return; }
    if (e.key === 'Tab') { e.preventDefault(); commitEdit(0, e.shiftKey ? -1 : 1); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEdit(); return; }
    if (e.key === 'F2') { e.preventDefault(); setEdit({ ...edit, mode: edit.mode === 'enter' ? 'edit' : 'enter' }); return; }
    if (!bar && edit?.mode === 'enter' && !mod && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && !(edit.text[0] === '=' && canPoint())) {
      e.preventDefault();
      const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
      commitEdit(...d);
    }
  };

  /* ----- Mouse ----- */
  const autoScroll = (clientX, clientY) => {
    const el = scroller.current;
    const rect = el.getBoundingClientRect();
    if (clientY > rect.bottom - 16) el.scrollTop += 24; else if (clientY < rect.top + hh * zoom + 4 && sy > 0) el.scrollTop -= 24;
    if (clientX > rect.right - 16) el.scrollLeft += 24; else if (clientX < rect.left + hw * zoom + 4 && sx > 0) el.scrollLeft -= 24;
  };
  const onMouseDown = (e) => {
    if (e.button !== 0 && e.button !== 2) return;
    if (e.target.closest('.sx-filter-btn, .sx-editor, .sx-ac')) return;
    const h = hit(e.clientX, e.clientY);
    setCtxMenu(null);
    if (e.button === 2) {
      e.preventDefault();
      const inside = h.r >= sel.r1 && h.r <= sel.r2 && h.c >= sel.c1 && h.c <= sel.c2;
      if (!inside && h.zone === 'cell') select({ r: h.r, c: h.c }, undefined, { scrollTo: false });
      if (!inside && h.zone === 'col') select({ r: 0, c: h.c }, { r: MAX_ROWS - 1, c: h.c }, { scrollTo: false });
      if (!inside && h.zone === 'row') select({ r: h.r, c: 0 }, { r: h.r, c: MAX_COLS - 1 }, { scrollTo: false });
      setCtxMenu({ x: e.clientX, y: e.clientY, zone: h.zone });
      return;
    }
    e.preventDefault();
    // Formula "point mode": clicking cells adds references to the formula being typed.
    if (edit && h.zone === 'cell' && canPoint()) {
      pointTo({ r1: h.r, c1: h.c, r2: h.r, c2: h.c });
      drag.current = { type: 'point', start: { r: h.r, c: h.c } };
    } else {
      if (edit) commitEdit();
      if (e.target.closest('.sx-fill')) {
        drag.current = { type: 'fill', src: clampRange(s, sel) };
      } else if (h.zone === 'corner') {
        select({ r: 0, c: 0 }, { r: MAX_ROWS - 1, c: MAX_COLS - 1 }, { scrollTo: false });
        focusGrid();
        return;
      } else if (h.zone === 'col') {
        const edge = Math.abs(h.cx - colLeft[h.c + 1]) * zoom < 5 ? h.c : Math.abs(h.cx - colLeft[h.c]) * zoom < 5 && h.c > 0 ? h.c - 1 : -1;
        if (edge >= 0 && !readOnly) { drag.current = { type: 'colw', c: edge, x0: e.clientX, w0: colLeft[edge + 1] - colLeft[edge] }; } else {
          if (e.shiftKey) setFoc({ r: MAX_ROWS - 1, c: h.c }); else select({ r: 0, c: h.c }, { r: MAX_ROWS - 1, c: h.c }, { scrollTo: false });
          drag.current = { type: 'cols', start: e.shiftKey ? act.c : h.c };
        }
      } else if (h.zone === 'row') {
        const edge = Math.abs(h.cy - rowTop[h.r + 1]) * zoom < 4 ? h.r : Math.abs(h.cy - rowTop[h.r]) * zoom < 4 && h.r > 0 ? h.r - 1 : -1;
        if (edge >= 0 && !readOnly) { drag.current = { type: 'rowh', r: edge, y0: e.clientY, h0: rowTop[edge + 1] - rowTop[edge] }; } else {
          if (e.shiftKey) setFoc({ r: h.r, c: MAX_COLS - 1 }); else select({ r: h.r, c: 0 }, { r: h.r, c: MAX_COLS - 1 }, { scrollTo: false });
          drag.current = { type: 'rows', start: e.shiftKey ? act.r : h.r };
        }
      } else {
        if (e.shiftKey) setFoc({ r: h.r, c: h.c }); else select({ r: h.r, c: h.c }, undefined, { scrollTo: false });
        drag.current = { type: 'cells' };
      }
    }
    const onMove = (ev) => {
      const d = drag.current;
      if (!d) return;
      const p = hit(ev.clientX, ev.clientY);
      if (d.type === 'colw') { const w = Math.max(0, Math.round(d.w0 + (ev.clientX - d.x0) / zoom)); d.w = w; setFillPreview({ colw: { c: d.c, w } }); return; }
      if (d.type === 'rowh') { const hgt = Math.max(0, Math.round(d.h0 + (ev.clientY - d.y0) / zoom)); d.h = hgt; setFillPreview({ rowh: { r: d.r, h: hgt } }); return; }
      autoScroll(ev.clientX, ev.clientY);
      if (d.type === 'cells') setFoc((f) => (f.r === p.r && f.c === p.c ? f : { r: p.r, c: p.c }));
      else if (d.type === 'cols') setFoc({ r: MAX_ROWS - 1, c: p.c });
      else if (d.type === 'rows') setFoc({ r: p.r, c: MAX_COLS - 1 });
      else if (d.type === 'point') pointTo(norm(d.start, { r: p.r, c: p.c }));
      else if (d.type === 'fill') {
        const g = d.src;
        const dy = p.r > g.r2 ? p.r - g.r2 : p.r < g.r1 ? p.r - g.r1 : 0;
        const dx = p.c > g.c2 ? p.c - g.c2 : p.c < g.c1 ? p.c - g.c1 : 0;
        let t = g;
        if (Math.abs(dy) >= Math.abs(dx) && dy) t = dy > 0 ? { ...g, r2: p.r } : { ...g, r1: p.r };
        else if (dx) t = dx > 0 ? { ...g, c2: p.c } : { ...g, c1: p.c };
        d.target = t;
        setFillPreview({ fill: t });
      }
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      const d = drag.current;
      drag.current = null;
      setFillPreview(null);
      if (!d) return;
      if (d.type === 'colw' && d.w != null) mutate((sh) => { const cols = isFullCol(sel) && d.c >= sel.c1 && d.c <= sel.c2 ? range(sel.c1, sel.c2) : [d.c]; for (const c of cols) { if (d.w === 0) { sh.hiddenCols = [...new Set([...sh.hiddenCols, c])]; } else sh.colW[c] = d.w; } });
      if (d.type === 'rowh' && d.h != null) mutate((sh) => { const rows = isFullRow(sel) && d.r >= sel.r1 && d.r <= sel.r2 ? range(sel.r1, sel.r2) : [d.r]; for (const r of rows) { if (d.h === 0) sh.hiddenRows = [...new Set([...sh.hiddenRows, r])]; else sh.rowH[r] = d.h; } });
      if (d.type === 'fill' && d.target && (d.target.r1 !== d.src.r1 || d.target.r2 !== d.src.r2 || d.target.c1 !== d.src.c1 || d.target.c2 !== d.src.c2)) {
        const t = d.target;
        if (t.r2 < d.src.r2 || t.c2 < d.src.c2) mutate((sh) => { for (let r = t.r1; r <= d.src.r2; r++) for (let c = t.c1; c <= d.src.c2; c++) if (r > t.r2 || c > t.c2) setRaw(sh, r, c, ''); });
        else mutate((sh) => fillRange(sh, d.src, t));
        select({ r: t.r1, c: t.c1 }, { r: t.r2, c: t.c2 }, { scrollTo: false });
      }
      if (d.type === 'cells' && painter) {
        const target = live.current.sel;
        mutate((sh) => {
          const src = painter;
          for (let r = target.r1; r <= Math.min(target.r2, target.r1 + 5000); r++) for (let c = target.c1; c <= Math.min(target.c2, target.c1 + 500); c++) {
            const f = src.block[(r - target.r1) % src.block.length][(c - target.c1) % src.block[0].length];
            if (f) sh.fmt[key(r, c)] = { ...f }; else delete sh.fmt[key(r, c)];
          }
        });
        setPainter(null);
      }
      if (d.type !== 'point') focusGrid();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };
  const onDoubleClick = (e) => {
    if (readOnly || e.target.closest('.sx-editor, .sx-filter-btn')) return;
    const h = hit(e.clientX, e.clientY);
    if (h.zone === 'col') {
      const edge = Math.abs(h.cx - colLeft[h.c + 1]) * zoom < 5 ? h.c : Math.abs(h.cx - colLeft[h.c]) * zoom < 5 && h.c > 0 ? h.c - 1 : -1;
      if (edge >= 0) autofitCols(isFullCol(sel) && edge >= sel.c1 && edge <= sel.c2 ? range(sel.c1, sel.c2) : [edge]);
      return;
    }
    if (h.zone === 'row') { mutate((sh) => { delete sh.rowH[h.r]; }); return; }
    if (h.zone === 'cell') startEdit(undefined, 'edit');
  };
  const autofitCols = (cols) => mutate((sh) => {
    for (const c of cols) {
      let w = 0;
      for (let r = 0; r < sh.data.length; r++) {
        if (!sh.data[r][c] || mergeAt(r, c)) continue;
        const f = effFmt(sh, r, c);
        if (f.wrap) continue;
        const d = display(engine.value(si, r, c), f);
        w = Math.max(w, textWidth(d.prefix ? `${d.prefix} ${d.text}` : d.text, f) + 10 + (f.indent || 0) * 9);
      }
      if (w) sh.colW[c] = Math.min(600, Math.ceil(w)); else delete sh.colW[c];
    }
  });
  const range = (a, b) => Array.from({ length: Math.max(0, Math.min(b, a + 2000) - a + 1) }, (_, i) => a + i);

  /* ----- Rendering cells ----- */
  const cfMemo = useMemo(() => new Map(), [engine, si]); // eslint-disable-line react-hooks/exhaustive-deps
  const fp = fillPreview;
  const colW = (c) => (fp?.colw?.c === c ? fp.colw.w : colLeft[c + 1] - colLeft[c]);
  const colX = (c) => colLeft[c] + (fp?.colw && c > fp.colw.c ? fp.colw.w - (colLeft[fp.colw.c + 1] - colLeft[fp.colw.c]) : 0);
  const rowY = (r) => rowTop[r] + (fp?.rowh && r > fp.rowh.r ? fp.rowh.h - (rowTop[fp.rowh.r + 1] - rowTop[fp.rowh.r]) : 0);
  const rowHt = (r) => (fp?.rowh?.r === r ? fp.rowh.h : rowTop[r + 1] - rowTop[r]);

  const cellNode = (r, c, bx, by) => {
    const m = mergeAt(r, c);
    const w = m ? colX(m.c2 + 1) - colX(m.c1) : colW(c);
    const h = m ? rowY(m.r2 + 1) - rowY(m.r1) : rowHt(r);
    if (w <= 0 || h <= 0) return null;
    const raw = getRaw(s, r, c);
    const f = effFmt(s, r, c);
    const v = raw === '' ? null : engine.value(si, r, c);
    const cf = s.cf.length ? cfFor(s, engine, si, r, c, cfMemo) : null;
    let d = showFormulas && raw[0] === '=' ? { text: raw, align: 'left' } : display(v, f);
    // A number that doesn't fit its cell shows #### (never a misleading cut-off number), as in Excel.
    if (typeof v === 'number' && !(showFormulas && raw[0] === '=') && !f.wrap && !m) {
      const full = d.prefix ? `${d.prefix} ${d.text}` : d.text;
      if (textWidth(full, f) > w - 5) d = { text: '#'.repeat(Math.max(1, Math.floor((w - 6) / Math.max(4, textWidth('#', f))))), align: 'left' };
    }
    const fill = cf?.fill || f.fill;
    const editingHere = edit && edit.r === r && edit.c === c && !edit.bar;
    let spill = 0;
    if (d.text && !f.wrap && !m && (!f.ha || f.ha === 'left') && d.align === 'left' && !editingHere) {
      const need = textWidth(d.text, f) + 6;
      let have = w;
      for (let cc = c + 1; have < need && cc < Math.min(nCols, c + 12); cc++) {
        if (getRaw(s, r, cc) !== '' || mergeAt(r, cc) || effFmt(s, r, cc).fill) break;
        have += colW(cc);
        spill = have - w;
      }
    }
    const filterBtn = s.filter && r === s.filter.r1 && c >= s.filter.c1 && c <= s.filter.c2;
    const style = {
      left: colX(c) - bx, top: rowY(r) - by, width: w + spill, height: h,
      fontWeight: f.b ? 700 : undefined, fontStyle: f.i ? 'italic' : undefined,
      textDecoration: f.u || f.s ? [f.u && 'underline', f.s && 'line-through'].filter(Boolean).join(' ') : undefined,
      color: cf?.color || f.color || (isErr(v) ? undefined : undefined), background: fill || (spill ? 'var(--sx-cell)' : undefined),
      fontFamily: f.font ? FONT_STACK(f.font) : undefined, fontSize: f.size ? `${f.size}pt` : undefined,
      alignItems: f.va === 'top' ? 'flex-start' : f.va === 'middle' ? 'center' : 'flex-end',
      zIndex: spill ? 1 : undefined,
    };
    const ha = f.ha || d.align;
    const bd = f.bd;
    return (
      <div key={`${r}:${c}`} className={`sx-cell ${f.wrap ? 'wrap' : ''} ${fill ? 'filled' : ''} ${m ? 'merged' : ''}`} style={style} data-r={r} data-c={c}>
        {cf?.bar && <span className="sx-bar" style={{ width: `calc(${cf.bar.pct * 100}% - 4px)`, '--bar': cf.bar.color }} />}
        {d.prefix && !editingHere ? <span className="sx-prefix">{d.prefix}</span> : null}
        {!editingHere && d.text !== '' && (
          <span className="sx-text" style={{ textAlign: ha, paddingLeft: f.indent ? f.indent * 9 + 3 : undefined, paddingRight: filterBtn ? 18 : undefined, transform: f.rot ? `rotate(${-f.rot}deg)` : undefined }}>{d.text}</span>
        )}
        {bd && <span className="sx-bd" style={{ borderTop: BORDER_CSS[bd.t], borderRight: BORDER_CSS[bd.r], borderBottom: BORDER_CSS[bd.b], borderLeft: BORDER_CSS[bd.l] }} />}
        {filterBtn && !readOnly && (
          <button type="button" className={`sx-filter-btn ${s.filter.hide?.[c]?.length ? 'on' : ''}`} aria-label={`Filter ${colName(c)}`}
            onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); const rect = e.currentTarget.getBoundingClientRect(); setFilterPop({ c, x: rect.left, y: rect.bottom + 2 }); }}>
            {s.filter.hide?.[c]?.length ? <Filter size={11} /> : <ChevronDown size={12} />}
          </button>
        )}
      </div>
    );
  };

  const renderPane = (pane) => {
    const { rows: [r0, r1], cols: [c0, c1], bx, by } = pane;
    const nodes = [];
    const anchors = new Set();
    for (let r = r0; r <= r1; r++) {
      if (hidden.has(r)) continue;
      for (let c = c0; c <= c1; c++) {
        if (hiddenC.has(c)) continue;
        const m = mergeAt(r, c);
        if (m) {
          const k = `${m.r1}:${m.c1}`;
          if (anchors.has(k)) continue;
          anchors.add(k);
          nodes.push(cellNode(m.r1, m.c1, bx, by));
          continue;
        }
        nodes.push(cellNode(r, c, bx, by));
      }
    }
    return nodes;
  };

  /** Selection rectangle (and active cell, fill handle, copy marquee) in a pane's coordinates. */
  const overlays = (pane) => {
    const { bx, by } = pane;
    const rect = (g) => {
      const r2 = Math.min(g.r2, nRows - 1); const c2 = Math.min(g.c2, nCols - 1);
      return { left: colX(g.c1) - bx, top: rowY(g.r1) - by, width: colX(c2 + 1) - colX(g.c1), height: rowY(r2 + 1) - rowY(g.r1) };
    };
    const out = [];
    const g = growToMerges({ ...sel, r2: Math.min(sel.r2, nRows - 1), c2: Math.min(sel.c2, nCols - 1) });
    const multi = g.r1 !== g.r2 || g.c1 !== g.c2;
    if (multi) out.push(<div key="sel" className="sx-sel" style={rect(g)} />);
    const am = mergeAt(act.r, act.c);
    out.push(<div key="act" className={`sx-act ${multi ? 'in-range' : ''}`} style={rect(am || { r1: act.r, c1: act.c, r2: act.r, c2: act.c })} />);
    if (!readOnly && !edit && !isFullCol(sel) && !isFullRow(sel)) {
      const rr = rect(g);
      out.push(<div key="fill" className="sx-fill" style={{ left: rr.left + rr.width - 4, top: rr.top + rr.height - 4 }} title="Drag to fill" />);
    }
    if (fp?.fill) out.push(<div key="fp" className="sx-fill-preview" style={rect(fp.fill)} />);
    if (marquee && marquee.si === si) out.push(<div key="mq" className="sx-marquee" style={rect(marquee.g)} />);
    if (pointRef.current && edit && !edit.bar) {
      const pr = parseRangeName(edit.text.slice(pointRef.current.start, pointRef.current.end));
      if (pr) out.push(<div key="pt" className="sx-point" style={rect(pr)} />);
    }
    return out;
  };

  // Each pane shows part of the sheet; a cell's position in it is colLeft[c] - bx, rowTop[r] - by.
  // The main pane scrolls both ways; frozen rows (top) scroll sideways only, frozen columns (left) up/down only.
  const panes = [
    { key: 'main', rows: visRows, cols: visCols, x: hw + frW, y: hh + frH, w: paneW, h: paneH, bx: frW + sx, by: frH + sy },
    fr.r > 0 && { key: 'top', rows: [0, fr.r - 1], cols: visCols, x: hw + frW, y: hh, w: paneW, h: frH, bx: frW + sx, by: 0 },
    fr.c > 0 && { key: 'left', rows: visRows, cols: [0, fr.c - 1], x: hw, y: hh + frH, w: frW, h: paneH, bx: 0, by: frH + sy },
    fr.r > 0 && fr.c > 0 && { key: 'corner', rows: [0, fr.r - 1], cols: [0, fr.c - 1], x: hw, y: hh, w: frW, h: frH, bx: 0, by: 0 },
  ].filter(Boolean);

  const paneOf = (r, c) => panes.find((p) => (r < fr.r ? p.key === 'top' || p.key === 'corner' : p.key === 'main' || p.key === 'left') && (c < fr.c ? p.key === 'left' || p.key === 'corner' : p.key === 'main' || p.key === 'top')) || panes[0];
  const selCols = (c) => c >= sel.c1 && c <= sel.c2;
  const selRows = (r) => r >= sel.r1 && r <= sel.r2;

  const colHeaders = (cols, bx, x, w) => (
    <div className="sx-colhead" style={{ left: x, width: w, height: hh }}>
      {range(cols[0], cols[1]).map((c) => (hiddenC.has(c) ? null : (
        <div key={c} className={`sx-hcell ${selCols(c) ? (isFullCol(sel) ? 'full' : 'on') : ''}`} style={{ left: colX(c) - bx, width: colW(c) }}>{colName(c)}</div>
      )))}
    </div>
  );
  const rowHeaders = (rows, by, y, h) => (
    <div className="sx-rowhead" style={{ top: y, height: h, width: hw }}>
      {range(rows[0], rows[1]).map((r) => (hidden.has(r) ? null : (
        <div key={r} className={`sx-hcell ${selRows(r) ? (isFullRow(sel) ? 'full' : 'on') : ''}`} style={{ top: rowY(r) - by, height: rowHt(r) }}>{r + 1}</div>
      )))}
    </div>
  );

  /* ----- Editor overlay ----- */
  const editorNode = () => {
    if (!edit || edit.bar) return null;
    const p = paneOf(edit.r, edit.c);
    const m = mergeAt(edit.r, edit.c);
    const f = effFmt(s, edit.r, edit.c);
    const left = p.x + colX(edit.c) - p.bx;
    const top = p.y + rowY(edit.r) - p.by;
    const w = m ? colX(m.c2 + 1) - colX(m.c1) : colW(edit.c);
    const h = m ? rowY(m.r2 + 1) - rowY(m.r1) : rowHt(edit.r);
    return (
      <>
        <textarea ref={cellInput} className="sx-editor" value={edit.text} spellCheck={false} aria-label={`Edit cell ${cellName(edit.r, edit.c)}`}
          style={{ left, top, minWidth: w + 1, minHeight: h + 1, maxWidth: Math.max(w + 1, vw - left - 4), fontWeight: f.b ? 700 : undefined, fontStyle: f.i ? 'italic' : undefined, fontFamily: f.font ? FONT_STACK(f.font) : undefined, fontSize: f.size ? `${f.size}pt` : undefined, color: f.color, background: f.fill, textAlign: f.ha }}
          onChange={(e) => { pointRef.current = null; setAcIdx(0); setEdit({ ...edit, text: e.target.value }); }}
          onKeyDown={(e) => onEditKey(e)} onMouseDown={(e) => e.stopPropagation()} />
        {acList.length > 0 && (
          <div className="sx-ac" style={{ left, top: top + h + 2 }} role="listbox" aria-label="Functions">
            {acList.map((n, i) => (
              <button key={n} type="button" role="option" aria-selected={i === acIdx} className={i === acIdx ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); acceptAc(n); }}>
                <FunctionSquare size={13} /> {n}
              </button>
            ))}
            <div className="sx-ac-hint">Tab to insert</div>
          </div>
        )}
      </>
    );
  };

  /* ----- Status bar numbers ----- */
  const stats = useMemo(() => {
    if (sel.r1 === sel.r2 && sel.c1 === sel.c2) return null;
    const g = clampRange(s, sel);
    let sum = 0; let count = 0; let nums = 0;
    for (let r = g.r1; r <= g.r2 && r - g.r1 < 100000; r++) {
      if (hidden.has(r)) continue;
      for (let c = g.c1; c <= g.c2; c++) {
        if (getRaw(s, r, c) === '') continue;
        const v = engine.value(si, r, c);
        count++;
        if (typeof v === 'number') { sum += v; nums++; }
      }
    }
    return { sum, count, nums, avg: nums ? sum / nums : 0 };
  }, [sel, engine, si, s, hidden]);
  const fmtStat = (n) => display(n, af.nf && !['text', 'general'].includes(af.nf) ? af : { nf: 'general' }).text || formatNum(n);
  const formatNum = (n) => String(Number(n.toPrecision(12)));

  /* ----- Values shown in the formula bar ----- */
  const barText = edit ? edit.text : editText(getRaw(s, act.r, act.c), af);
  // Like Excel, the Name Box shows the active cell (while dragging, the size of the selection).
  const nameBoxText = drag.current?.type === 'cells' && (sel.r1 !== sel.r2 || sel.c1 !== sel.c2) ? `${sel.r2 - sel.r1 + 1}R x ${sel.c2 - sel.c1 + 1}C` : cellName(act.r, act.c);
  const [nameDraft, setNameDraft] = useState(null);
  const goName = (text) => {
    const t = text.trim();
    const sheetRef = /^(.+)!(.+)$/.exec(t);
    let target = t; let sheetIdx = si;
    if (sheetRef) { sheetIdx = book.sheets.findIndex((x) => x.name.toUpperCase() === sheetRef[1].replace(/^'|'$/g, '').toUpperCase()); target = sheetRef[2]; }
    const g = parseRangeName(target);
    if (!g || sheetIdx < 0) { toast('Reference isn’t valid.', { type: 'warning' }); return; }
    if (sheetIdx !== si) switchSheet(sheetIdx);
    setTimeout(() => select({ r: g.r1, c: g.c1 }, { r: g.r2, c: g.c2 }), 0);
    focusGrid();
  };

  const nf = NUMBER_FORMATS.find((x) => x.key === (af.nf === 'comma' ? 'number' : af.nf || 'general')) || NUMBER_FORMATS[0];
  const actVal = engine.value(si, act.r, act.c);
  const P = { menu, setMenu };
  const ha = af.ha || (typeof actVal === 'number' ? 'right' : 'left');

  /* ----- Ribbon ----- */
  const cfRule = (type, title, fields) => () => {
    setMenu(null);
    setDialog({
      title, fields: [...fields, { name: 'style', label: 'with', value: 'red', options: Object.entries(CF_STYLES).map(([k, v]) => [k, v.label]) }],
      onOk: (v) => { mutate((sh) => { sh.cf.push({ id: `cf${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, range: { ...sel }, type, a: v.a, b: v.b, style: v.style }); }); setDialog(null); focusGrid(); },
    });
  };
  const addCf = (rule) => { setMenu(null); mutate((sh) => { sh.cf.push({ id: `cf${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, range: { ...sel }, ...rule }); }); };
  const sizeDialog = (axis) => {
    setMenu(null);
    const cur = axis === 'col' ? colW(act.c) : rowHt(act.r);
    setDialog({
      title: axis === 'col' ? 'Column Width' : 'Row Height',
      fields: [{ name: 'v', label: axis === 'col' ? 'Column width (pixels)' : 'Row height (pixels)', value: String(Math.round(cur)), type: 'number' }],
      onOk: ({ v }) => {
        const n = Math.round(Number(v));
        if (!(n >= 0 && n <= 2000)) { toast('Enter a number between 0 and 2000', { type: 'warning' }); return; }
        mutate((sh) => { if (axis === 'col') for (let c = sel.c1; c <= Math.min(sel.c2, nCols - 1); c++) sh.colW[c] = n; else for (let r = sel.r1; r <= Math.min(sel.r2, nRows - 1); r++) sh.rowH[r] = n; });
        setDialog(null); focusGrid();
      },
    });
  };
  const hideAxis = (axis, hide) => {
    setMenu(null);
    mutate((sh) => {
      if (axis === 'row') {
        const rs = range(sel.r1, Math.min(sel.r2, nRows - 1));
        sh.hiddenRows = hide ? [...new Set([...sh.hiddenRows, ...rs])] : sh.hiddenRows.filter((r) => r < sel.r1 - 1 || r > sel.r2 + 1);
      } else {
        const cs = range(sel.c1, Math.min(sel.c2, nCols - 1));
        sh.hiddenCols = hide ? [...new Set([...sh.hiddenCols, ...cs])] : sh.hiddenCols.filter((c) => c < sel.c1 - 1 || c > sel.c2 + 1);
      }
    });
  };
  const freeze = (kind) => {
    setMenu(null);
    if (scroller.current) { scroller.current.scrollTop = 0; scroller.current.scrollLeft = 0; }
    mutate((sh) => { sh.freeze = kind === 'none' ? { r: 0, c: 0 } : kind === 'row' ? { r: 1, c: 0 } : kind === 'col' ? { r: 0, c: 1 } : { r: act.r, c: act.c }; });
  };
  const frozen = (s.freeze?.r || 0) + (s.freeze?.c || 0) > 0;

  const download = (kind) => {
    setMenu(null);
    const base = name.replace(/\.[^.]+$/, '') || 'Book';
    try {
      if (kind === 'xlsx') saveBlob(bookToXlsx(bookRef.current), `${base}.xlsx`);
      else saveBlob(new Blob([`\uFEFF${toCsv(valuesOf(bookRef.current, si))}`], { type: 'text/csv' }), `${base}${book.sheets.length > 1 ? ` - ${s.name}` : ''}.csv`);
    } catch (e) { toast(e?.message || 'Could not create the file', { type: 'error' }); }
  };

  const fnMenu = (group, id) => (
    <Drop id={id} {...P} big icon={FunctionSquare} label={group}>
      <div className="sx-fn-list">{FUNCTION_GROUPS[group].map((fn) => <MenuItem key={fn} label={fn} onClick={() => insertFunction(fn)} />)}</div>
    </Drop>
  );

  const home = (
    <>
      <Group label="Clipboard">
        <div className="wd-drop split big-split" data-menu="paste">
          <button type="button" className="wd-btn big" onMouseDown={keep} onClick={() => pasteFromMenu('all')} aria-label="Paste" data-tip="Paste (Ctrl+V)"><ClipboardPaste size={24} strokeWidth={1.6} /><span className="wd-btn-label">Paste</span></button>
          <button type="button" className="wd-btn wd-drop-btn arrow-only under" onMouseDown={keep} onClick={() => setMenu(menu === 'paste' ? null : 'paste')} aria-label="Paste options" aria-expanded={menu === 'paste'}><ChevronDown size={12} /></button>
          {menu === 'paste' && (
            <div className="wd-pop" role="menu">
              <MenuItem icon={ClipboardPaste} label="Paste" detail="Ctrl+V" onClick={() => pasteFromMenu('all')} />
              <MenuItem icon={Hash} label="Paste Values" onClick={() => pasteFromMenu('values')} />
              <MenuItem icon={Paintbrush} label="Paste Formatting" onClick={() => pasteFromMenu('formats')} />
              <MenuItem icon={RotateCcw} label="Transpose" onClick={() => pasteFromMenu('transpose')} />
            </div>
          )}
        </div>
        <div className="wd-col">
          <Btn icon={Scissors} label="Cut" tip="Cut (Ctrl+X)" onClick={() => copyCut(true)} />
          <Btn icon={Copy} label="Copy" tip="Copy (Ctrl+C)" onClick={() => copyCut(false)} />
          <Btn icon={Paintbrush} label="Format Painter" tip="Format Painter: copy formatting, then select the cells to apply it to" active={!!painter}
            onClick={() => { if (painter) { setPainter(null); return; } const g = clampRange(s, sel); setPainter({ block: copyBlock(s, g).map((row) => row.map((x) => x.fmt)) }); toast('Select the cells to apply the formatting to (Esc to cancel)', { type: 'info' }); focusGrid(); }} />
        </div>
      </Group>
      <Group label="Font">
        <div className="wd-rows">
          <div className="wd-row">
            <Combo id="font" {...P} label="Font" value={af.font || DEFAULT_FONT} options={FONTS} width={128} onPick={(v) => fmtSel({ font: v === DEFAULT_FONT ? undefined : v })} render={(f) => <span style={{ fontFamily: FONT_STACK(f) }}>{f}</span>} />
            <Combo id="size" {...P} label="Font size" value={af.size || DEFAULT_SIZE} options={SIZES} width={58} onPick={(v) => { const n = Number(v); if (n >= 1 && n <= 409) fmtSel({ size: n === DEFAULT_SIZE ? undefined : n }); }} />
            <Btn icon={AArrowUp} label="Increase Font Size" onClick={() => growFont(1)} />
            <Btn icon={AArrowDown} label="Decrease Font Size" onClick={() => growFont(-1)} />
          </div>
          <div className="wd-row">
            <Btn icon={Bold} label="Bold" tip="Bold (Ctrl+B)" active={!!af.b} onClick={() => toggle('b')} />
            <Btn icon={Italic} label="Italic" tip="Italic (Ctrl+I)" active={!!af.i} onClick={() => toggle('i')} />
            <Btn icon={Underline} label="Underline" tip="Underline (Ctrl+U)" active={!!af.u} onClick={() => toggle('u')} />
            <Btn icon={Strikethrough} label="Strikethrough" tip="Strikethrough (Ctrl+5)" active={!!af.s} onClick={() => toggle('s')} />
            <Drop id="borders" {...P} icon={Grid3x3} label="Borders">
              {BORDERS.map(([k, l]) => <MenuItem key={k} icon={k === 'none' ? X : k === 'all' ? Grid3x3 : Square} label={l} onClick={() => { setMenu(null); setBorders(k); }} />)}
            </Drop>
            <Drop id="fill" {...P} icon={PaintBucket} label="Fill Color" swatch={fillColor} main={() => fmtSel({ fill: fillColor })}>
              <Palette none noneLabel="No Fill" onPick={(c) => { setMenu(null); if (c) setFillColor(c); fmtSel({ fill: c || undefined }); }} />
            </Drop>
            <Drop id="fcolor" {...P} icon={Baseline} label="Font Color" swatch={fontColor} main={() => fmtSel({ color: fontColor })}>
              <Palette automatic="#000000" onPick={(c) => { setMenu(null); if (c !== '#000000') setFontColor(c); fmtSel({ color: c === '#000000' ? undefined : c }); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label="Alignment">
        <div className="wd-rows">
          <div className="wd-row">
            <Btn icon={AlignVerticalJustifyStart} label="Top Align" active={af.va === 'top'} onClick={() => fmtSel({ va: 'top' })} />
            <Btn icon={AlignVerticalJustifyCenter} label="Middle Align" active={af.va === 'middle'} onClick={() => fmtSel({ va: 'middle' })} />
            <Btn icon={AlignVerticalJustifyEnd} label="Bottom Align" active={!af.va} onClick={() => fmtSel({ va: undefined })} />
            <Drop id="orient" {...P} icon={MoveVertical} label="Orientation">
              <MenuItem label="Angle Counterclockwise" onClick={() => { setMenu(null); fmtSel({ rot: 45 }); }} />
              <MenuItem label="Angle Clockwise" onClick={() => { setMenu(null); fmtSel({ rot: -45 }); }} />
              <MenuItem label="Rotate Text Up" onClick={() => { setMenu(null); fmtSel({ rot: 90 }); }} />
              <MenuItem label="Rotate Text Down" onClick={() => { setMenu(null); fmtSel({ rot: -90 }); }} />
              <MenuItem label="Reset Rotation" onClick={() => { setMenu(null); fmtSel({ rot: undefined }); }} />
            </Drop>
            <Btn icon={WrapText} label="Wrap Text" showLabel className="sx-opt-label" active={!!af.wrap} onClick={() => toggle('wrap')} />
          </div>
          <div className="wd-row">
            <Btn icon={AlignLeft} label="Align Left" active={ha === 'left' && !!af.ha} onClick={() => fmtSel({ ha: af.ha === 'left' ? undefined : 'left' })} />
            <Btn icon={AlignCenter} label="Center" active={af.ha === 'center'} onClick={() => fmtSel({ ha: af.ha === 'center' ? undefined : 'center' })} />
            <Btn icon={AlignRight} label="Align Right" active={af.ha === 'right'} onClick={() => fmtSel({ ha: af.ha === 'right' ? undefined : 'right' })} />
            <Btn icon={IndentDecrease} label="Decrease Indent" onClick={() => fmtSel({ indent: Math.max(0, (af.indent || 0) - 1) || undefined })} />
            <Btn icon={IndentIncrease} label="Increase Indent" onClick={() => fmtSel({ indent: Math.min(15, (af.indent || 0) + 1), ...(af.ha ? {} : { ha: 'left' }) })} />
            <Drop id="merge" {...P} icon={TableCellsMerge} label="Merge & Center" showLabel className="sx-opt-label" main={() => merge(mergeAt(act.r, act.c) ? 'unmerge' : 'center')}>
              <MenuItem icon={TableCellsMerge} label="Merge & Center" onClick={() => { setMenu(null); merge('center'); }} />
              <MenuItem icon={MoveHorizontal} label="Merge Across" onClick={() => { setMenu(null); merge('across'); }} />
              <MenuItem icon={Square} label="Merge Cells" onClick={() => { setMenu(null); merge('cells'); }} />
              <MenuItem icon={Grid3x3} label="Unmerge Cells" onClick={() => { setMenu(null); merge('unmerge'); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label="Number">
        <div className="wd-rows">
          <div className="wd-row">
            <div className="wd-drop" data-menu="nf">
              <button type="button" className="sx-nf-btn" onMouseDown={keep} onClick={() => setMenu(menu === 'nf' ? null : 'nf')} aria-label={`Number Format: ${nf.label}`} aria-expanded={menu === 'nf'} data-tip="Number Format">
                <span>{nf.label}</span><ChevronDown size={13} />
              </button>
              {menu === 'nf' && (
                <div className="wd-pop sx-nf-pop" role="menu">
                  {NUMBER_FORMATS.map((x) => (
                    <MenuItem key={x.key} label={x.label} active={nf.key === x.key} detail={typeof actVal === 'number' && x.key !== 'general' ? display(actVal, { nf: x.key }).text : x.sample} onClick={() => { setMenu(null); setNumber(x.key, x.dp); }} />
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="wd-row">
            <Btn icon={DollarSign} label="Accounting Number Format" onClick={() => setNumber('accounting', 2)} active={af.nf === 'accounting'} />
            <Btn icon={Percent} label="Percent Style" tip="Percent Style (Ctrl+Shift+%)" onClick={() => setNumber('percent', 0)} active={af.nf === 'percent'} />
            <Btn label="Comma Style" tip="Comma Style" className="sx-g-comma" onClick={() => setNumber('comma', 2)} active={af.nf === 'comma'} />
            <Btn icon={ArrowLeftFromLine} label="Increase Decimal" className="sx-g-inc" onClick={() => changeDecimals(1)} />
            <Btn icon={ArrowRightFromLine} label="Decrease Decimal" className="sx-g-dec" onClick={() => changeDecimals(-1)} />
          </div>
        </div>
      </Group>
      <Group label="Styles">
        <Drop id="cf" {...P} big icon={Highlighter} label="Conditional Formatting">
          <div className="sx-menu-head">Highlight Cells Rules</div>
          <MenuItem label="Greater Than…" onClick={cfRule('gt', 'Greater Than', [{ name: 'a', label: 'Format cells that are GREATER THAN:', value: '0' }])} />
          <MenuItem label="Less Than…" onClick={cfRule('lt', 'Less Than', [{ name: 'a', label: 'Format cells that are LESS THAN:', value: '0' }])} />
          <MenuItem label="Between…" onClick={cfRule('between', 'Between', [{ name: 'a', label: 'Format cells that are BETWEEN:', value: '0' }, { name: 'b', label: 'and', value: '100' }])} />
          <MenuItem label="Equal To…" onClick={cfRule('eq', 'Equal To', [{ name: 'a', label: 'Format cells that are EQUAL TO:', value: '' }])} />
          <MenuItem label="Text that Contains…" onClick={cfRule('text', 'Text That Contains', [{ name: 'a', label: 'Format cells that contain the text:', value: '' }])} />
          <MenuItem label="Duplicate Values" onClick={() => addCf({ type: 'dup', style: 'red' })} />
          <div className="sx-menu-head">Top/Bottom Rules</div>
          <MenuItem label="Top 10 Items" onClick={() => addCf({ type: 'top', a: 10, style: 'green' })} />
          <MenuItem label="Bottom 10 Items" onClick={() => addCf({ type: 'bottom', a: 10, style: 'red' })} />
          <MenuItem label="Above Average" onClick={() => addCf({ type: 'above', style: 'yellow' })} />
          <div className="sx-menu-head">Data Bars</div>
          <div className="sx-swatches">{['#638EC6', '#63C384', '#FF555A', '#FFB628', '#008AEF', '#D6007B'].map((c) => <button key={c} type="button" className="sx-bar-swatch" style={{ '--bar': c }} onMouseDown={keep} onClick={() => addCf({ type: 'bars', color: c })} aria-label={`Data bar ${c}`} />)}</div>
          <div className="sx-menu-head">Color Scales</div>
          <div className="sx-swatches">{Object.entries(SCALES).map(([k, v]) => <button key={k} type="button" className="sx-scale" style={{ background: `linear-gradient(90deg, ${v.stops.join(', ')})` }} onMouseDown={keep} onClick={() => addCf({ type: 'scale', scale: k })} aria-label={v.label} data-tip={v.label} />)}</div>
          <div className="wd-sep" />
          <MenuItem icon={Eraser} label="Clear Rules from Selected Cells" onClick={() => { setMenu(null); mutate((sh) => { sh.cf = sh.cf.filter((r) => r.range.r2 < sel.r1 || r.range.r1 > sel.r2 || r.range.c2 < sel.c1 || r.range.c1 > sel.c2); }); }} />
          <MenuItem icon={Eraser} label="Clear Rules from Entire Sheet" onClick={() => { setMenu(null); mutate((sh) => { sh.cf = []; }); }} />
        </Drop>
        <Drop id="table" {...P} big icon={Table} label="Format as Table">
          <div className="sx-table-styles">
            {TABLE_STYLES.map((t) => (
              <button key={t.name} type="button" className="sx-table-style" onMouseDown={keep} onClick={() => { setMenu(null); formatAsTable(t); }} aria-label={t.name} data-tip={t.name}>
                <span style={{ background: t.head }} /><span style={{ background: t.band }} /><span /><span style={{ background: t.band }} />
              </button>
            ))}
          </div>
        </Drop>
        <Drop id="cellstyles" {...P} big icon={PaletteIcon} label="Cell Styles">
          <div className="sx-cell-styles">
            {CELL_STYLES.map((g) => (
              <div key={g.group}>
                <div className="sx-menu-head">{g.group}</div>
                <div className="sx-cs-grid">
                  {g.items.map(([n, st]) => (
                    <button key={n} type="button" className="sx-cs" onMouseDown={keep} onClick={() => { setMenu(null); applyCellStyle(st); }}
                      style={{ background: st?.fill, color: st?.color, fontWeight: st?.b ? 700 : undefined, fontSize: st?.size ? Math.min(15, st.size) : undefined, borderBottom: st?.bd?.b ? BORDER_CSS[st.bd.b] : undefined }}>{n}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Drop>
      </Group>
      <Group label="Cells">
        <div className="wd-col wide">
          <Drop id="ins" {...P} icon={Plus} label="Insert" showLabel>
            <MenuItem icon={Rows3} label="Insert Sheet Rows" onClick={() => { setMenu(null); insertAxis('row'); }} />
            <MenuItem icon={Columns3} label="Insert Sheet Columns" onClick={() => { setMenu(null); insertAxis('col'); }} />
            <MenuItem icon={Plus} label="Insert Sheet" onClick={() => { setMenu(null); addSheet(); }} />
          </Drop>
          <Drop id="del" {...P} icon={Trash2} label="Delete" showLabel>
            <MenuItem icon={Rows3} label="Delete Sheet Rows" onClick={() => { setMenu(null); deleteAxis('row'); }} />
            <MenuItem icon={Columns3} label="Delete Sheet Columns" onClick={() => { setMenu(null); deleteAxis('col'); }} />
            <MenuItem icon={Trash2} label="Delete Sheet" onClick={() => { setMenu(null); deleteSheet(si); }} />
          </Drop>
          <Drop id="format" {...P} icon={Settings2} label="Format" showLabel>
            <div className="sx-menu-head">Cell Size</div>
            <MenuItem icon={MoveVertical} label="Row Height…" onClick={() => sizeDialog('row')} />
            <MenuItem label="AutoFit Row Height" onClick={() => { setMenu(null); mutate((sh) => { for (let r = sel.r1; r <= Math.min(sel.r2, nRows - 1); r++) delete sh.rowH[r]; }); }} />
            <MenuItem icon={MoveHorizontal} label="Column Width…" onClick={() => sizeDialog('col')} />
            <MenuItem label="AutoFit Column Width" onClick={() => { setMenu(null); autofitCols(range(sel.c1, Math.min(sel.c2, nCols - 1))); }} />
            <div className="sx-menu-head">Visibility</div>
            <MenuItem label="Hide Rows" onClick={() => hideAxis('row', true)} />
            <MenuItem label="Hide Columns" onClick={() => hideAxis('col', true)} />
            <MenuItem label="Unhide Rows" onClick={() => hideAxis('row', false)} />
            <MenuItem label="Unhide Columns" onClick={() => hideAxis('col', false)} />
            <div className="sx-menu-head">Organize Sheets</div>
            <MenuItem label="Rename Sheet" onClick={() => { setMenu(null); setRenaming(si); }} />
          </Drop>
        </div>
      </Group>
      <Group label="Editing">
        <div className="wd-rows">
          <div className="wd-row">
            <Drop id="sum" {...P} icon={Sigma} label="AutoSum" tip="AutoSum (Alt+=)" main={() => autoSum('SUM')}>
              {[['SUM', 'Sum'], ['AVERAGE', 'Average'], ['COUNT', 'Count Numbers'], ['MAX', 'Max'], ['MIN', 'Min']].map(([fn, l]) => <MenuItem key={fn} label={l} onClick={() => { setMenu(null); autoSum(fn); }} />)}
            </Drop>
            <Drop id="sortf" {...P} icon={ArrowDownAZ} label="Sort & Filter" showLabel>
              <MenuItem icon={ArrowDownAZ} label="Sort A to Z" onClick={() => { setMenu(null); sort(false); }} />
              <MenuItem icon={ArrowUpAZ} label="Sort Z to A" onClick={() => { setMenu(null); sort(true); }} />
              <div className="wd-sep" />
              <MenuItem icon={Filter} label="Filter" detail="Ctrl+Shift+L" active={!!s.filter} onClick={() => { setMenu(null); toggleFilter(); }} />
              <MenuItem icon={FilterX} label="Clear" onClick={() => { setMenu(null); if (s.filter) mutate((sh) => { sh.filter.hide = {}; }); }} />
            </Drop>
          </div>
          <div className="wd-row">
            <Drop id="fillm" {...P} icon={ArrowDown} label="Fill">
              <MenuItem icon={ArrowDown} label="Down" detail="Ctrl+D" onClick={() => { setMenu(null); fillDir('down'); }} />
              <MenuItem icon={ArrowRight} label="Right" detail="Ctrl+R" onClick={() => { setMenu(null); fillDir('right'); }} />
              <MenuItem icon={ArrowUp} label="Up" onClick={() => { setMenu(null); fillDir('up'); }} />
              <MenuItem icon={ArrowLeft} label="Left" onClick={() => { setMenu(null); fillDir('left'); }} />
            </Drop>
            <Drop id="clear" {...P} icon={Eraser} label="Clear">
              <MenuItem icon={Eraser} label="Clear All" onClick={() => { setMenu(null); clearSel('all'); }} />
              <MenuItem icon={Paintbrush} label="Clear Formats" onClick={() => { setMenu(null); clearSel('formats'); }} />
              <MenuItem icon={Type} label="Clear Contents" detail="Delete" onClick={() => { setMenu(null); clearSel('contents'); }} />
            </Drop>
            <Drop id="findsel" {...P} icon={Search} label="Find & Select" showLabel>
              <MenuItem icon={Search} label="Find…" detail="Ctrl+F" onClick={() => { setMenu(null); openFind(false); }} />
              <MenuItem icon={Replace} label="Replace…" detail="Ctrl+H" onClick={() => { setMenu(null); openFind(true); }} />
              <MenuItem label="Go To…" detail="Ctrl+G" onClick={() => { setMenu(null); nameBox.current?.focus(); }} />
            </Drop>
          </div>
        </div>
      </Group>
    </>
  );

  const insertTab = (
    <>
      <Group label="Tables">
        <Drop id="table2" {...P} big icon={Table} label="Table">
          <div className="sx-table-styles">
            {TABLE_STYLES.map((t) => (
              <button key={t.name} type="button" className="sx-table-style" onMouseDown={keep} onClick={() => { setMenu(null); formatAsTable(t); }} aria-label={t.name} data-tip={t.name}>
                <span style={{ background: t.head }} /><span style={{ background: t.band }} /><span /><span style={{ background: t.band }} />
              </button>
            ))}
          </div>
        </Drop>
      </Group>
      <Group label="Cells">
        <Btn big icon={Rows3} label="Rows" tip="Insert sheet rows above" onClick={() => insertAxis('row')} />
        <Btn big icon={Columns3} label="Columns" tip="Insert sheet columns to the left" onClick={() => insertAxis('col')} />
        <Btn big icon={Plus} label="Sheet" tip="Insert a new sheet" onClick={addSheet} />
      </Group>
      <Group label="Values">
        <Btn big icon={CalendarDays} label="Today" tip="Insert today's date (Ctrl+;)" onClick={() => { const t = new Date(); mutate((sh) => writeCell(sh, act.r, act.c, `${t.getMonth() + 1}/${t.getDate()}/${t.getFullYear()}`)); }} />
        <Btn big icon={Clock} label="Time" tip="Insert the current time" onClick={() => { const t = new Date(); mutate((sh) => writeCell(sh, act.r, act.c, `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`)); }} />
        <Drop id="fnall" {...P} big icon={FunctionSquare} label="Function">
          <div className="sx-fn-list">{FUNCTION_NAMES.filter((n) => Object.values(FUNCTION_GROUPS).flat().includes(n)).map((fn) => <MenuItem key={fn} label={fn} onClick={() => insertFunction(fn)} />)}</div>
        </Drop>
      </Group>
    </>
  );

  const formulasTab = (
    <>
      <Group label="Function Library">
        <Drop id="fsum" {...P} big icon={Sigma} label="AutoSum" main={() => autoSum('SUM')}>
          {[['SUM', 'Sum'], ['AVERAGE', 'Average'], ['COUNT', 'Count Numbers'], ['MAX', 'Max'], ['MIN', 'Min']].map(([fn, l]) => <MenuItem key={fn} label={l} onClick={() => { setMenu(null); autoSum(fn); }} />)}
        </Drop>
        {Object.keys(FUNCTION_GROUPS).map((g, i) => <div key={g}>{fnMenu(g, `fg${i}`)}</div>)}
      </Group>
      <Group label="Formula Auditing">
        <Btn big icon={Eye} label="Show Formulas" active={showFormulas} onClick={() => setShowFormulas(!showFormulas)} />
      </Group>
    </>
  );

  const dataTab = (
    <>
      <Group label="Sort & Filter">
        <Btn big icon={ArrowDownAZ} label="Sort A to Z" onClick={() => sort(false)} />
        <Btn big icon={ArrowUpAZ} label="Sort Z to A" onClick={() => sort(true)} />
        <Btn big icon={Filter} label="Filter" active={!!s.filter} onClick={toggleFilter} />
        <Btn big icon={FilterX} label="Clear" disabled={!s.filter} onClick={() => mutate((sh) => { if (sh.filter) sh.filter.hide = {}; })} />
      </Group>
      <Group label="Data Tools">
        <Btn big icon={ListX} label="Remove Duplicates" onClick={removeDuplicates} />
      </Group>
    </>
  );

  const viewTab = (
    <>
      <Group label="Window">
        <Drop id="freeze" {...P} big icon={Snowflake} label="Freeze Panes">
          <MenuItem label={frozen ? 'Unfreeze Panes' : 'Freeze Panes'} detail={frozen ? 'Unlock all rows and columns to scroll through the entire worksheet' : 'Keep rows above and columns left of the selection visible'} onClick={() => freeze(frozen ? 'none' : 'sel')} />
          <MenuItem label="Freeze Top Row" onClick={() => freeze('row')} />
          <MenuItem label="Freeze First Column" onClick={() => freeze('col')} />
        </Drop>
      </Group>
      <Group label="Show">
        <div className="wd-col wide sx-checks">
          <label><input type="checkbox" checked={s.grid !== false} onChange={() => mutate((sh) => { sh.grid = sh.grid === false; })} disabled={readOnly} /> Gridlines</label>
          <label><input type="checkbox" checked={formulaBar} onChange={() => setFormulaBar(!formulaBar)} /> Formula Bar</label>
          <label><input type="checkbox" checked={headings} onChange={() => setHeadings(!headings)} /> Headings</label>
        </div>
      </Group>
      <Group label="Zoom">
        <Btn big icon={ZoomOut} label="Zoom Out" onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.1) * 10) / 10))} />
        <Btn big icon={ZoomIn} label="Zoom In" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.1) * 10) / 10))} />
        <Btn big icon={Search} label="100%" onClick={() => setZoom(1)} />
      </Group>
    </>
  );

  /* ----- Filter popover ----- */
  const filterNode = () => {
    if (!filterPop || !s.filter) return null;
    return <FilterPopover key={`${filterPop.c}`} pop={filterPop} sheet={s} engine={engine} si={si} onClose={() => { setFilterPop(null); focusGrid(); }}
      onSort={(desc) => { setFilterPop(null); const g = { ...s.filter, r1: s.filter.r1 + 1, r2: Math.max(s.filter.r2, used.rows - 1) }; mutate((sh) => sortRows(sh, engine, si, g, filterPop.c, desc)); focusGrid(); }}
      onApply={(hiddenVals) => { setFilterPop(null); mutate((sh) => { const h = { ...(sh.filter.hide || {}) }; if (hiddenVals.length) h[filterPop.c] = hiddenVals; else delete h[filterPop.c]; sh.filter = { ...sh.filter, hide: h }; }); focusGrid(); }} />;
  };

  const tabs = readOnly ? [] : [['home', 'Home'], ['insert', 'Insert'], ['formulas', 'Formulas'], ['data', 'Data'], ['view', 'View']];
  const totalW = colLeft[nCols];
  const totalH = rowTop[nRows];

  return (
    <div className={`sx-editor-root wd-editor ${readOnly ? 'readonly' : ''}`} ref={rootRef} onContextMenu={(e) => { if (e.target.closest('.sx-view')) e.preventDefault(); }}>
      {!readOnly && (
        <>
          <div className="wd-tabs">
            <div className="wd-drop" data-menu="file">
              <button type="button" className={`wd-tab wd-file sx-file ${menu === 'file' ? 'on' : ''}`} onMouseDown={keep} onClick={() => setMenu(menu === 'file' ? null : 'file')} aria-haspopup="true" aria-expanded={menu === 'file'}>File</button>
              {menu === 'file' && (
                <div className="wd-pop" role="menu">
                  {onSave && <MenuItem icon={Save} label="Save" detail="Ctrl+S" onClick={() => { setMenu(null); if (edit) commitEdit(); setTimeout(() => onSave(), 0); }} />}
                  <MenuItem icon={FileDown} label="Download as Excel (.xlsx)" onClick={() => download('xlsx')} />
                  <MenuItem icon={FileDown} label="Download this sheet as CSV" onClick={() => download('csv')} />
                  <MenuItem icon={Printer} label="Print / Save as PDF" detail="Ctrl+P" onClick={() => { setMenu(null); printSheet(bookRef.current, si, name); }} />
                </div>
              )}
            </div>
            <div className="wd-tablist" role="tablist" aria-label="Ribbon">
              {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={`wd-tab ${tab === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setTab(k)}>{l}</button>)}
            </div>
            <div className="wd-tabs-right">
              <Btn icon={Undo2} label="Undo" tip="Undo (Ctrl+Z)" onClick={undo} disabled={!hist.undo} />
              <Btn icon={Redo2} label="Redo" tip="Redo (Ctrl+Y)" onClick={redo} disabled={!hist.redo} />
            </div>
          </div>
          <div className="wd-ribbon sx-ribbon" ref={ribbonRef} role="toolbar" aria-label={`${tab} tools`}>
            {tab === 'home' && home}
            {tab === 'insert' && insertTab}
            {tab === 'formulas' && formulasTab}
            {tab === 'data' && dataTab}
            {tab === 'view' && viewTab}
          </div>
        </>
      )}

      {formulaBar && (
        <div className="sx-fbar">
          <input ref={nameBox} className="sx-namebox" aria-label="Name Box" value={nameDraft ?? nameBoxText}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setNameDraft(e.target.value)} onBlur={() => setNameDraft(null)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); goName(e.target.value); setNameDraft(null); e.target.blur(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setNameDraft(null); focusGrid(); } }} />
          <div className="sx-fbar-btns">
            <button type="button" className="sx-fx-btn" disabled={!edit} onMouseDown={keep} onClick={cancelEdit} aria-label="Cancel" data-tip="Cancel"><X size={15} /></button>
            <button type="button" className="sx-fx-btn" disabled={!edit} onMouseDown={keep} onClick={() => commitEdit()} aria-label="Enter" data-tip="Enter"><Check size={15} /></button>
            <button type="button" className="sx-fx-btn fx" disabled={readOnly} onMouseDown={keep} onClick={() => { if (!edit) startEdit('=', 'edit'); }} aria-label="Insert Function" data-tip="Insert Function" />
          </div>
          <textarea ref={barInput} className="sx-formula" aria-label="Formula Bar" value={barText} readOnly={readOnly} spellCheck={false} rows={1}
            onFocus={() => { if (!readOnly && !edit) { const raw = getRaw(s, act.r, act.c); setEdit({ r: act.r, c: act.c, text: editText(raw, af), mode: 'edit', bar: true }); } else if (edit && !edit.bar) setEdit({ ...edit, bar: true, mode: 'edit' }); }}
            onChange={(e) => { pointRef.current = null; setEdit({ ...(edit || { r: act.r, c: act.c, mode: 'edit' }), text: e.target.value, bar: true }); }}
            onKeyDown={(e) => onEditKey(e, true)} />
        </div>
      )}

      <div className="sx-body">
        {find.open && (
          <div className="wd-find sx-find" role="search" aria-label={find.replace ? 'Find and replace' : 'Find'} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFind((f) => ({ ...f, open: false })); focusGrid(); } }}>
            <div className="wd-find-row">
              <Search size={15} aria-hidden="true" />
              <input ref={findInput} className="input" value={find.text} placeholder="Find what" aria-label="Find what"
                onChange={(e) => setFind((f) => ({ ...f, text: e.target.value, idx: 0 }))}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); goMatch(find.idx + (e.shiftKey ? -1 : matches.length && sel.r1 === matches[find.idx % matches.length]?.r && sel.c1 === matches[find.idx % matches.length]?.c ? 1 : 0)); } }} />
              <span className="wd-find-count" role="status" aria-live="polite">{find.text ? (matches.length ? `${(find.idx % matches.length) + 1} of ${matches.length}${matches.length >= 10000 ? '+' : ''}` : 'No results') : ''}</span>
              <button type="button" className="icon-btn sm" onClick={() => goMatch(find.idx - 1)} disabled={!matches.length} aria-label="Find previous"><ChevronUp size={16} /></button>
              <button type="button" className="icon-btn sm" onClick={() => goMatch(find.idx + 1)} disabled={!matches.length} aria-label="Find next"><ChevronDown size={16} /></button>
              <button type="button" className="icon-btn sm" onClick={() => { setFind((f) => ({ ...f, open: false })); focusGrid(); }} aria-label="Close find"><X size={16} /></button>
            </div>
            {find.replace && (
              <div className="wd-find-row">
                <Replace size={15} aria-hidden="true" />
                <input className="input" value={find.repl} placeholder="Replace with" aria-label="Replace with" onChange={(e) => setFind((f) => ({ ...f, repl: e.target.value }))} />
                <button type="button" className="btn btn-secondary btn-sm" onClick={replaceOne} disabled={!matches.length}>Replace</button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={replaceAll} disabled={!matches.length}>Replace All</button>
              </div>
            )}
            <div className="wd-find-opts">
              <label><input type="checkbox" checked={find.matchCase} onChange={(e) => setFind((f) => ({ ...f, matchCase: e.target.checked, idx: 0 }))} /> Match case</label>
              <label><input type="checkbox" checked={find.whole} onChange={(e) => setFind((f) => ({ ...f, whole: e.target.checked, idx: 0 }))} /> Match entire cell contents</label>
              {!find.replace && !readOnly && <button type="button" className="link-btn" onClick={() => setFind((f) => ({ ...f, replace: true }))}>Replace…</button>}
            </div>
          </div>
        )}
        <div className={`sx-scroll ${painter ? 'painting' : ''}`} ref={scroller} onScroll={onScroll}>
          <div className="sx-view" ref={viewRef} style={{ width: view.w, height: view.h }} onMouseDown={onMouseDown} onDoubleClick={onDoubleClick}>
            <div className={`sx-zoom ${s.grid === false ? 'nogrid' : ''}`} style={{ zoom, width: vw, height: vh }}>
              {panes.map((p) => (
                <div key={p.key} className={`sx-pane sx-pane-${p.key}`} style={{ left: p.x, top: p.y, width: p.w, height: p.h }}>
                  {renderPane(p)}
                  {overlays(p)}
                </div>
              ))}
              {fr.r > 0 && <div className="sx-freeze-h" style={{ left: hw, top: hh + frH - 1, width: vw - hw }} />}
              {fr.c > 0 && <div className="sx-freeze-v" style={{ left: hw + frW - 1, top: hh, height: vh - hh }} />}
              {headings && (
                <>
                  {fr.c > 0 && colHeaders([0, fr.c - 1], 0, hw, frW)}
                  {colHeaders(visCols, frW + sx, hw + frW, paneW)}
                  {fr.r > 0 && rowHeaders([0, fr.r - 1], 0, hh, frH)}
                  {rowHeaders(visRows, frH + sy, hh + frH, paneH)}
                  <div className="sx-corner" style={{ width: hw, height: hh }} aria-label="Select all" role="button" tabIndex={-1}><span /></div>
                </>
              )}
              {editorNode()}
            </div>
            <textarea ref={sink} className="sx-sink" aria-label={`Cell ${cellName(act.r, act.c)}${getRaw(s, act.r, act.c) ? `: ${textOf(engine, s, si, act.r, act.c)}` : ''}`} readOnly={readOnly}
              value="" onChange={() => {}} onKeyDown={onGridKey} onCopy={(e) => onCopy(e)} onCut={(e) => { if (!readOnly) onCopy(e, true); }} onPaste={onPaste} />
          </div>
          <div className="sx-spacer" style={{ width: (hw + totalW) * zoom, height: (hh + totalH) * zoom, marginTop: -view.h }} />
        </div>
      </div>

      <div className="sx-bottom">
        <div className="sx-tabs">
          <div className="sx-tablist" role="tablist" aria-label="Sheets">
          {book.sheets.map((sh, i) => (renaming === i ? (
            <input key={i} className="sx-tab-rename" defaultValue={sh.name} autoFocus aria-label="Sheet name" onFocus={(e) => e.target.select()}
              onBlur={(e) => doRename(i, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRenaming(null); focusGrid(); } }} />
          ) : (
            <button key={i} type="button" role="tab" aria-selected={i === si} className={`sx-tab ${i === si ? 'on' : ''}`} onClick={() => switchSheet(i)}
              onDoubleClick={() => { if (!readOnly) setRenaming(i); }} onContextMenu={(e) => { e.preventDefault(); if (!readOnly) setTabMenu({ i, x: e.clientX, y: e.clientY }); }}>{sh.name}</button>
          )))}
          </div>
          {!readOnly && <button type="button" className="sx-tab-add" onClick={addSheet} aria-label="New sheet" data-tip="New sheet"><Plus size={15} /></button>}
        </div>
        <div className="sx-status" role="status" aria-live="off">
          {stats && stats.nums > 0 && <span>Average: {fmtStat(stats.avg)}</span>}
          {stats && <span>Count: {stats.count}</span>}
          {stats && stats.nums > 0 && <span>Sum: {fmtStat(stats.sum)}</span>}
          {readOnly && <span className="sx-ro">Read-only</span>}
          <button type="button" className="wd-status-btn" onClick={() => setZoom((z) => Math.max(0.25, Math.round((z - 0.1) * 10) / 10))} aria-label="Zoom out">−</button>
          <input type="range" className="wd-zoom" min="25" max="400" step="5" value={Math.round(zoom * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} aria-label="Zoom" />
          <button type="button" className="wd-status-btn" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.1) * 10) / 10))} aria-label="Zoom in">+</button>
          <button type="button" className="wd-status-btn wd-zoom-val" onClick={() => setZoom(1)} aria-label={`Zoom ${Math.round(zoom * 100)}%, reset to 100%`}>{Math.round(zoom * 100)}%</button>
        </div>
      </div>

      {ctxMenu && (
        <div className="sx-ctx" style={{ left: Math.min(ctxMenu.x, window.innerWidth - 230), top: Math.min(ctxMenu.y, window.innerHeight - 380) }} role="menu" onMouseDown={(e) => e.stopPropagation()}>
          {!readOnly && <MenuItem icon={Scissors} label="Cut" detail="Ctrl+X" onClick={() => copyCut(true)} />}
          <MenuItem icon={Copy} label="Copy" detail="Ctrl+C" onClick={() => copyCut(false)} />
          {!readOnly && (
            <>
              <MenuItem icon={ClipboardPaste} label="Paste" detail="Ctrl+V" onClick={() => pasteFromMenu('all')} />
              <MenuItem icon={Hash} label="Paste Values" onClick={() => pasteFromMenu('values')} />
              <div className="wd-sep" />
              {ctxMenu.zone !== 'row' && <MenuItem icon={Columns3} label="Insert Columns" onClick={() => { setCtxMenu(null); insertAxis('col'); focusGrid(); }} />}
              {ctxMenu.zone !== 'col' && <MenuItem icon={Rows3} label="Insert Rows" onClick={() => { setCtxMenu(null); insertAxis('row'); focusGrid(); }} />}
              {ctxMenu.zone !== 'row' && <MenuItem icon={Trash2} label="Delete Columns" onClick={() => { setCtxMenu(null); deleteAxis('col'); focusGrid(); }} />}
              {ctxMenu.zone !== 'col' && <MenuItem icon={Trash2} label="Delete Rows" onClick={() => { setCtxMenu(null); deleteAxis('row'); focusGrid(); }} />}
              <MenuItem icon={Eraser} label="Clear Contents" onClick={() => { setCtxMenu(null); clearSel('contents'); focusGrid(); }} />
              <div className="wd-sep" />
              <MenuItem icon={ArrowDownAZ} label="Sort A to Z" onClick={() => { setCtxMenu(null); sort(false); focusGrid(); }} />
              <MenuItem icon={ArrowUpAZ} label="Sort Z to A" onClick={() => { setCtxMenu(null); sort(true); focusGrid(); }} />
              <MenuItem icon={Filter} label={s.filter ? 'Remove Filter' : 'Filter'} onClick={() => { setCtxMenu(null); toggleFilter(); focusGrid(); }} />
              {ctxMenu.zone === 'col' && <MenuItem icon={MoveHorizontal} label="Column Width…" onClick={() => { setCtxMenu(null); sizeDialog('col'); }} />}
              {ctxMenu.zone === 'row' && <MenuItem icon={MoveVertical} label="Row Height…" onClick={() => { setCtxMenu(null); sizeDialog('row'); }} />}
              {ctxMenu.zone === 'col' && <MenuItem label="Hide" onClick={() => { setCtxMenu(null); hideAxis('col', true); }} />}
              {ctxMenu.zone === 'row' && <MenuItem label="Hide" onClick={() => { setCtxMenu(null); hideAxis('row', true); }} />}
              {ctxMenu.zone === 'col' && <MenuItem label="Unhide" onClick={() => { setCtxMenu(null); hideAxis('col', false); }} />}
              {ctxMenu.zone === 'row' && <MenuItem label="Unhide" onClick={() => { setCtxMenu(null); hideAxis('row', false); }} />}
            </>
          )}
        </div>
      )}
      {ctxMenu && <div className="sx-ctx-back" onMouseDown={() => setCtxMenu(null)} onContextMenu={(e) => { e.preventDefault(); setCtxMenu(null); }} />}

      {tabMenu && (
        <>
          <div className="sx-ctx-back" onMouseDown={() => setTabMenu(null)} />
          <div className="sx-ctx" style={{ left: Math.min(tabMenu.x, window.innerWidth - 220), top: Math.max(8, tabMenu.y - 230) }} role="menu">
            <MenuItem icon={Plus} label="Insert Sheet" onClick={() => { setTabMenu(null); addSheet(); }} />
            <MenuItem icon={Trash2} label="Delete" onClick={() => { setTabMenu(null); deleteSheet(tabMenu.i); }} />
            <MenuItem icon={Type} label="Rename" onClick={() => { setTabMenu(null); setRenaming(tabMenu.i); }} />
            <MenuItem icon={Copy} label="Duplicate" onClick={() => { setTabMenu(null); duplicateSheet(tabMenu.i); }} />
            <MenuItem icon={ArrowLeft} label="Move Left" onClick={() => { setTabMenu(null); moveSheet(tabMenu.i, -1); }} />
            <MenuItem icon={ArrowRight} label="Move Right" onClick={() => { setTabMenu(null); moveSheet(tabMenu.i, 1); }} />
          </div>
        </>
      )}
      {filterNode()}
      {dialog && <MiniDialog {...dialog} onCancel={() => { setDialog(null); focusGrid(); }} />}
    </div>
  );
}

function uniqueCopyName(book, base) {
  const taken = new Set(book.sheets.map((x) => x.name.toUpperCase()));
  for (let i = 2; ; i++) { const n = `${base.slice(0, 26)} (${i})`; if (!taken.has(n.toUpperCase())) return n; }
}

/** Excel's filter dropdown: sort, and tick the values to show. */
function FilterPopover({ pop, sheet, engine, si, onClose, onApply, onSort }) {
  const f = sheet.filter;
  const values = useMemo(() => {
    const set = new Map();
    const last = Math.max(f.r2, usedRange(sheet).rows - 1);
    for (let r = f.r1 + 1; r <= last; r++) { const t = textOf(engine, sheet, si, r, pop.c); set.set(t, (set.get(t) || 0) + 1); }
    for (const v of f.hide?.[pop.c] || []) if (!set.has(v)) set.set(v, 0);
    return [...set.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b, undefined, { numeric: true })));
  }, [f, sheet, engine, si, pop.c]);
  const [hiddenSet, setHidden] = useState(() => new Set(f.hide?.[pop.c] || []));
  const [q, setQ] = useState('');
  const shown = values.filter((v) => v.toLowerCase().includes(q.toLowerCase()));
  const all = shown.every((v) => !hiddenSet.has(v));
  return (
    <>
      <div className="sx-ctx-back" onMouseDown={onClose} />
      <div className="sx-filter-pop" style={{ left: Math.min(pop.x, window.innerWidth - 270), top: Math.min(pop.y, window.innerHeight - 420) }} role="dialog" aria-label={`Filter column ${colName(pop.c)}`}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
        <MenuItem icon={ArrowDownAZ} label="Sort A to Z" onClick={() => onSort(false)} />
        <MenuItem icon={ArrowUpAZ} label="Sort Z to A" onClick={() => onSort(true)} />
        <div className="wd-sep" />
        <input className="input sx-filter-search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search values" autoFocus />
        <div className="sx-filter-list">
          <label><input type="checkbox" checked={all} onChange={() => { const n = new Set(hiddenSet); shown.forEach((v) => (all ? n.add(v) : n.delete(v))); setHidden(n); }} /> (Select All)</label>
          {shown.slice(0, 1000).map((v) => (
            <label key={v}><input type="checkbox" checked={!hiddenSet.has(v)} onChange={() => { const n = new Set(hiddenSet); if (n.has(v)) n.delete(v); else n.add(v); setHidden(n); }} /> {v === '' ? '(Blanks)' : v}</label>
          ))}
        </div>
        <div className="sx-dialog-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Cancel</button>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => onApply([...hiddenSet])}>OK</button>
        </div>
      </div>
    </>
  );
}

/** Read-only workbook view (previews, shared links). */
export function SheetView({ book, name }) {
  return <SheetEditor book={book} name={name} readOnly />;
}


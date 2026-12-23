import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useDialogFocus } from '../utils/useDialogFocus';
import {
  Bold, Italic, Underline, Strikethrough, Baseline, PaintBucket, AArrowUp, AArrowDown, AlignLeft, AlignCenter, AlignRight,
  AlignVerticalJustifyStart, AlignVerticalJustifyCenter, AlignVerticalJustifyEnd, WrapText, IndentDecrease, IndentIncrease, TableCellsMerge,
  DollarSign, Percent, ArrowLeftFromLine, ArrowRightFromLine, Grid3x3, Square, ClipboardPaste, Scissors, Copy, Paintbrush, Undo2, Redo2,
  Sigma, ArrowDownAZ, ArrowUpAZ, Filter, FilterX, Search, Replace, Eraser, ArrowDown, ArrowRight, ArrowUp, ArrowLeft, Plus, Trash2,
  Rows3, Columns3, Settings2, Table, FunctionSquare, CalendarDays, Clock, Snowflake, Eye, ZoomIn, FileDown, Printer, Save,
  ChevronDown, ChevronUp, X, Check, Highlighter, Palette as PaletteIcon, ListX, Type, RotateCcw, Hash, MoveVertical, MoveHorizontal,
  ChartColumn, ChartBar, ChartLine, ChartArea, ChartPie, ChartScatter, ChartNoAxesColumn, Image as ImageIcon, Shapes, Smile, Link2, Unlink,
  ExternalLink, MessageSquarePlus, MessageSquare, Omega, Table2, PanelBottom, WholeWord, TextCursorInput, BringToFront, SendToBack, Pencil,
  MousePointer2, Lasso, CirclePlay, CircleHelp, PenLine, Droplets, Sparkles, SquareDashed, RectangleVertical, RectangleHorizontal, FileText,
  SeparatorHorizontal, ImagePlus, ImageOff, TableProperties, Scaling, PanelRight, AlignStartVertical, Group as GroupIcon, RotateCw,
  FlipHorizontal2, FlipVertical2, Grid2x2, Magnet, EyeOff, AlignCenterVertical, AlignEndVertical, AlignStartHorizontal, AlignCenterHorizontal,
  AlignEndHorizontal, AlignHorizontalDistributeCenter, AlignVerticalDistributeCenter, Ungroup, Landmark, ToggleLeft, CalendarClock,
  SearchCode, Pi, Ellipsis, History, Tags, Tag, CornerDownRight, CornerUpRight, TriangleAlert, ListTree, Glasses, Calculator, RefreshCw,
  Sheet as SheetIcon, SquareFunction, Database, FileSpreadsheet, FileJson, Globe, Plug, ArrowUpDown, ListRestart, Columns2, Zap, ShieldCheck,
  Combine, Target, TrendingUp, SquarePlus, SquareMinus, CircleOff, Circle, Cable, ListFilter,
  SpellCheck, BookA, Gauge, Accessibility, Languages, MessagesSquare, MessageSquareX, StickyNote, Lock, LockOpen, BookLock, SquarePen, PenOff,
  ChevronLeft, ChevronRight, PanelsTopLeft, LayoutGrid, Compass, Scan, AppWindow, SquareSplitHorizontal,
} from 'lucide-react';
import { THEMES, COLOR_SETS, FONT_SETS, EFFECTS, PAPER, MARGINS, pageSetup, themeOf, autoBreaks } from './layout';
import { InkLayer, PenIcon, PEN_SIZES, PEN_COLORS, KIND_LABEL, loadPens, savePens, strokeHit, lassoPick, recognizeShape, bbox as inkBox } from './ink';
import { CHART_KINDS, SPARK_KINDS, Sparkline, chartData, objectChartData, recommendKind, sparkValues } from './charts';
import { mapObjectsRefs } from './chartRefs.js';
import { SheetObject, SHAPES, ICONS, OBJ_COLORS, readImageFile } from './objects';
import { FormatCellsDialog, PivotDialog, NoteDialog, PasteSpecialDialog, SymbolDialog } from './dialogs';
import { InsertFunctionDialog, NameManagerDialog, DefineNameDialog, CreateNamesDialog, ErrorCheckDialog, EvaluateDialog } from './formulaDialogs';
import { formulaRefs, dependentsOf, errorCells, evaluationSteps } from './audit';
import { parseDelimited, rowsFromJson, flashFill, validates, ruleAt, ruleAreas, listItems, describeRule, advancedMatches, consolidate, goalSeek, linearForecast } from './dataTools';
import { ImportDialog, SortDialog, AdvancedFilterDialog, TextToColumnsDialog, RemoveDuplicatesDialog, ValidationDialog, ValidationAlert, ValidationList, ConsolidateDialog, GoalSeekDialog, ForecastDialog, SubtotalDialog } from './dataDialogs';
import { keep, menuKeys, Btn, Group, Drop, MenuItem, Palette, Combo, useMenuDismiss, useMenuPlacement, useRibbonFit, useF6Regions } from '../editor/ribbon';
import { t, subscribeLanguage, activeLanguage } from '../i18n/core.js';
import { Engine, parsed, colName, cellName, parseRangeName, rangeName, MAX_ROWS, MAX_COLS, FUNCTION_GROUPS, FUNCTION_NAMES, tokenize, isErr, shiftFormula, literal, formulaProblem, moveRefsInFormula, qualifyRefs, maxOf, staleFormulas, scopedNameKey, cycleRefAt, renameSheetInFormula } from './formula';
import { display, parseInput, editText, NUMBER_FORMATS, fitGeneral, autoDateFormat, csvValue, defaultCurrency, safeColor } from './format';
import {
  normalizeBook, cloneBook, newSheet, getRaw, effFmt, patchFmt, clampRange, usedRange, shiftAxis as shiftAxis0, renameSheet as renameSheet0, freshSheetName,
  copyBlock, pasteBlock, fillRange, sortRows as sortRows0, mergesBlockSort, MERGE_SORT_MSG, currentRegion, filteredRows, filterEnd, shownRuns, textOf, cfFor, CF_STYLES, CF_PERIOD_LABELS, SCALES, bookToXlsx, valuesOf, previewValuesOf, csvValuesOf, toCsv,
  printSheet, key, DEFAULT_COL_W, DEFAULT_ROW_H, DEFAULT_FONT, DEFAULT_SIZE, pivotRows, xlsxToBook, looksLikeHeader, deleteSheetAt as deleteSheetAt0, xlsxExportGaps,
  isSheetHidden, visibleActive,
} from './workbook';
import { setCellRaw, findCells, replaceText, removeDuplicateRows, clipText, clipAttr, readClip, clampFreeze, excelClipHints, pasteValue, stampText, wrapsEntry } from './editorOps';
import { permuteRows } from './structure';
import { ensureSheetIds, diffBook, applyOps as applyBookOps, invertOps, transformOps as transformBookOps, MACROS as BOOK_MACROS, copyBook, trackBook, ownBook } from './collab';

// Live co-editing: structural changes (rows / columns inserted or deleted, sheets renamed or deleted) are sent as
// one operation each that every copy replays (see ./collab.js). These wrappers note them while a change runs.
const FILTER_TEXT = new Intl.Collator(undefined, { numeric: true }); // one collator for the filter's value list (big columns)
const macroLog = { list: null };
// (The sheet's name goes along, so a co-editor's formulas that point at the sheet can follow the change too.)
const shiftAxis = (book, si, axis, at, count) => { macroLog.list?.push({ t: 'shift', s: book.sheets[si]?.id, name: book.sheets[si]?.name, axis, at, count }); return shiftAxis0(book, si, axis, at, count); };
const renameSheet = (book, si, name) => { macroLog.list?.push({ t: 'rename', s: book.sheets[si]?.id, name, from: book.sheets[si]?.name }); return renameSheet0(book, si, name); };
// A sort goes as one reordering of rows (see 'perm' in ./collab.js): edits others make meanwhile follow their rows.
const sortRows = (sh, ...args) => { const order = sortRows0(sh, ...args); const g = args[2]; if (order) macroLog.list?.push({ t: 'perm', s: sh.id, r1: g.r1, c1: g.c1, c2: g.c2, order }); return order; };
// Remove Duplicates moves the rows it keeps up as one reordering too.
const permuteLogged = (sh, r1, c1, c2, order) => { macroLog.list?.push({ t: 'perm', s: sh.id, r1, c1, c2, order }); permuteRows(sh, r1, c1, c2, order); };
const deleteSheetAt = (book, si) => { macroLog.list?.push({ t: 'delSheet', s: book.sheets[si]?.id, name: book.sheets[si]?.name }); return deleteSheetAt0(book, si); };
// Clearing a cell tidies only its own row and the empty rows at the end (see ./editorOps.js).
const setRaw = setCellRaw;
/** Rough memory an undo step takes (to keep the history within a budget instead of a fixed count of copies). */
function opsSize(ops) {
  let n = 0;
  for (const op of ops || []) n += op.t === 'cell' ? 64 + 2 * String(op.v ?? '').length : 2 * JSON.stringify(op).length;
  return n;
}
const HISTORY_STEPS = 100;
const HISTORY_BYTES = 64 * 1024 * 1024;
import './sheet-extra.css';
import '../styles/mobile-sheets.css';
import { saveBlob } from '../utils/exporters';
import { hashSecret, verifySecret } from '../data/storage/secrets';
import { xlsxHash, verifyProtection } from './xlsxProtect';
import {
  protectionViolation, cellEditable, isLocked, inRange, editRangeAt, cellChanges, recordChanges, annotatedCells, stepAnnotated,
  notesToComments, commentId, workbookStats, accessibilityIssues, performanceIssues, cleanEmptyFormatted, contrast, wordsIn, isKnown, suggest,
  nextMisspelling, replaceWord, matchCase,
} from './review';
import {
  ProtectSheetDialog, ProtectWorkbookDialog, PasswordDialog, ProtectedAlert, ConfirmDialog, EditRangesDialog, SpellingDialog, StatsDialog,
  CommentThread, CommentsPane, AccessibilityPane, PerformancePane, ChangesPane, ThesaurusPane,
} from './reviewUI';
import { paginate, zoomToFit, captureView, applyViewToSheet, navItems } from './views';
import { PageLayoutView, ZoomDialog, CustomViewsDialog, NavigationPane } from './viewUI';

// Alt key tips for the ribbon tabs (the letters Excel uses).
const KEYTIPS = { file: 'F', home: 'H', insert: 'N', draw: 'J', layout: 'P', formulas: 'M', data: 'A', review: 'R', view: 'W' };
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

/** a..b inclusive. */
const span = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);

/** Rows (or columns) inside collapsed outline groups. */
function outlineHidden(list) {
  const out = [];
  for (const g of list || []) if (g.collapsed) for (let i = g.from; i <= g.to; i++) out.push(i);
  return out;
}

/** Every formula cell's source and value right now (Formulas → Calculate Now; kept while calculation is Manual). */
function formulaSnapshot(book) {
  const e = new Engine(book);
  const snap = new Map();
  book.sheets.forEach((sh, a) => sh.data.forEach((row, r) => row.forEach((raw, c) => {
    if (snap.size < 200000 && typeof raw === 'string' && raw.length > 1 && raw[0] === '=') snap.set(`${a}:${r}:${c}`, { raw, v: e.value(a, r, c) });
  })));
  return snap;
}

/* ---------------- Phones (the width src/styles/mobile-sheets.css styles) ---------------- */
const PHONE_QUERY = '(max-width: 720px)';
/** True on a phone-sized window: a compact toolbar and touch gestures instead of the ribbon (wider windows are unchanged). */
function usePhone() {
  const [phone, setPhone] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(PHONE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(PHONE_QUERY);
    if (!mq) return undefined;
    const on = () => setPhone(mq.matches);
    on();
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return phone;
}
/** Phones: the full ribbon opens from the compact toolbar's More button as a sheet from the bottom. Elsewhere it's the ribbon as is. */
function MoreSheet({ phone, onClose, children }) {
  if (!phone) return children;
  return (
    <div className="sx-msheet-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="sx-msheet" role="dialog" aria-label={t('More tools')} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}>
        <div className="sx-msheet-head">
          <strong>{t('More tools')}</strong>
          <button type="button" className="icon-btn sm" onClick={onClose} aria-label={t('Close')}><X size={18} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------------- Small dialog used for widths, heights, names and rule values ---------------- */
function MiniDialog({ title, fields, onOk, onCancel, okLabel, children }) {
  const [vals, setVals] = useState(() => Object.fromEntries(fields.map((f) => [f.name, f.value ?? ''])));
  const dlgRef = useRef(null);
  useDialogFocus(dlgRef, onCancel);
  return (
    <div className="sx-dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <form ref={dlgRef} className="sx-dialog" role="dialog" aria-label={title} onSubmit={(e) => { e.preventDefault(); onOk(vals); }} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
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
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>{t('Cancel')}</button>
          <button type="submit" className="btn btn-primary btn-sm">{okLabel || t('OK')}</button>
        </div>
      </form>
    </div>
  );
}

/** The Delete key's name as the keyboard shows it (Spanish keyboards say "Supr"). */
const deleteKeyLabel = () => { const k = t('Delete (key)'); return k === 'Delete (key)' ? 'Delete' : k; };

/**
 * Excel-style workbook editor. `book` is read once when it opens; changes are reported through onChange(book).
 * readOnly shows the same grid (selection, copy, find, sheet tabs) without editing; a workbook opened only in part
 * (book.truncated: a very large .xlsx) is always read-only, so it can't be saved over the full file.
 * flushRef.current() commits the cell being typed in (Save / close); flushRef.current.pending() says whether one
 * is being typed. onDirty() is called as soon as typing in a cell starts changing it (before it's committed);
 * onPending(true) while a cell editor holds changed, uncommitted text, onPending(false) once it's committed or cancelled.
 */
export default function SheetEditor({ book: initial, onChange, name = 'Book', onSave, toast = () => {}, readOnly: readOnlyProp = false, author = 'You', flushRef, collab = null, peers = [], onDirty, onPending }) {
  useSyncExternalStore(subscribeLanguage, activeLanguage, activeLanguage); // show the ribbon in a newly chosen language
  const bookRef = useRef(null);
  if (!bookRef.current) bookRef.current = normalizeBook(cloneBook(initial));
  const readOnly = readOnlyProp || !!bookRef.current.truncated;
  // Live co-editing (server mode): every change goes to the room, others' changes come back (see ./collab.js).
  const collabRef = useRef(collab);
  collabRef.current = collab;
  // Every sheet has a stable id: changes (and their undo) are kept as operations on them (see ./collab.js).
  ensureSheetIds(bookRef.current);
  const book = bookRef.current;
  const [ver, setVer] = useState(0);
  const [si, setSiState] = useState(() => book.active || 0);
  const s = book.sheets[si] || book.sheets[0];
  // Formulas → Calculation Options → Manual: formulas keep the values from the last Calculate Now (F9); constants
  // and formulas you edit still update. snapRef holds { raw, v } of every formula cell at the last calculation.
  const snapRef = useRef(null);
  if (book.calc === 'manual' && !snapRef.current) snapRef.current = formulaSnapshot(book); // opened in Manual mode
  const [calcTick, setCalcTick] = useState(0);
  const engine = useMemo(() => {
    const e = new Engine(book);
    if (book.calc === 'manual' && snapRef.current) {
      for (const [k, x] of snapRef.current) { const [a, b, c] = k.split(':').map(Number); if (e.raw(a, b, c) === x.raw) e.cache.set(k, x.v); }
    }
    return e;
  }, [ver, book, calcTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const engineRef = useRef(null);
  engineRef.current = engine;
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
  const phone = usePhone();
  const [mMore, setMMore] = useState(false); // phones: the full ribbon, opened from the compact toolbar
  const [acIdx, setAcIdx] = useState(0);
  const [find, setFind] = useState({ open: false, replace: false, text: '', repl: '', matchCase: false, whole: false, idx: 0 });
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [fontColor, setFontColor] = useState('#C00000');
  const [fillColor, setFillColor] = useState('#FFFF00');
  // Selected charts / pictures / shapes / text boxes (Shift/Ctrl+click adds); the last one is the "primary" one.
  const [selIds, setSelIds] = useState([]);
  const selObj = selIds.length ? selIds[selIds.length - 1] : null;
  const setSelObj = (id) => setSelIds(id ? [id] : []);
  const [editObj, setEditObj] = useState(null); // id of the object whose text is being typed
  const [objText, setObjText] = useState('');
  const [objPreview, setObjPreview] = useState(null); // { [id]: { x, y, w, h } } while objects are dragged or resized
  const [xd, setXd] = useState(null); // larger dialogs: { type: 'format' | 'pivot' | 'note' | 'paste' | 'symbol', ... }
  const [noteHover, setNoteHover] = useState(null); // { r, c } of the comment shown on hover
  const [ctxSearch, setCtxSearch] = useState('');
  // Draw tab: the active tool (null = Select; 'lasso' | 'eraser' | a pen id), the viewer's pens, the stroke being
  // drawn, lasso-selected strokes, their drag offset, strokes being erased, Ink to Shape, and Ink Replay progress.
  const [drawTool, setDrawTool] = useState(null);
  const [pens, setPensState] = useState(loadPens);
  const setPens = (p) => { setPensState(p); savePens(p); };
  const [liveInk, setLiveInk] = useState(null);
  const [inkSel, setInkSel] = useState([]);
  const [inkMove, setInkMove] = useState(null);
  const [inkErase, setInkErase] = useState(null);
  const [inkToShape, setInkToShape] = useState(false);
  const [replay, setReplay] = useState(null);
  // Review tab: the protected-sheet alert, Allow Edit Ranges unlocked this session, the open pane, the comment card
  // next to a cell (and the one shown on hover), notes shown by Show All / Previous / Next, Hide Ink, the speller.
  const [protAlert, setProtAlert] = useState(null);
  const [openRanges, setOpenRanges] = useState(() => new Set());
  const [rPane, setRPane] = useState(null);
  const [cCard, setCCard] = useState(null);
  const [cHover, setCHover] = useState(null);
  const [allNotes, setAllNotes] = useState(false);
  const [notePin, setNotePin] = useState(null);
  const [hideInk, setHideInk] = useState(false);
  const [spell, setSpell] = useState(null);
  const [a11yTick, setA11yTick] = useState(0);
  // View tab: Normal / Page Layout / Page Break Preview, the ruler, Split (rows / columns above and left of the
  // split, with their own scroll offsets), and the Navigation pane.
  const [viewMode, setViewMode] = useState('normal');
  const [ruler, setRuler] = useState(true);
  const [split, setSplit] = useState(null);
  const [splitOff, setSplitOff] = useState({ x: 0, y: 0 });
  const [navOpen, setNavOpen] = useState(false);
  const splitGeo = useRef({});
  const picInput = useRef(null);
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

  // Undo history: each step keeps only the change and its reverse (as operations), never a copy of the workbook.
  if (!history.current) history.current = { stack: [{ si, act, foc }], i: 0 };
  useMenuDismiss(menu, setMenu, () => focusGrid());
  useMenuPlacement(rootRef, menu, setMenu);
  const ribbonRef = useRef(null);
  useRibbonFit(ribbonRef, `${tab}:${readOnly}`);
  useF6Regions(rootRef, ['.wd-tablist [role="tab"][aria-selected="true"]', '.sx-sink', '.wd-status']);
  // Scroll hints: faded edges on the ribbon tabs and sheet tabs, arrow buttons on the ribbon, when they overflow.
  const [ribbonMore, setRibbonMore] = useState({ l: false, r: false });
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    const els = [root.querySelector('.wd-tablist'), root.querySelector('.sx-tablist'), ribbonRef.current].filter(Boolean);
    const update = () => {
      for (const el of els) {
        const l = el.scrollLeft > 2;
        const r = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
        if (el === ribbonRef.current) setRibbonMore((cur) => (cur.l === l && cur.r === r ? cur : { l, r }));
        else { el.toggleAttribute('data-more-l', l); el.toggleAttribute('data-more-r', r); }
      }
    };
    update();
    for (const el of els) el.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(update) : null;
    for (const el of els) ro?.observe(el);
    window.addEventListener('resize', update);
    return () => { for (const el of els) el.removeEventListener('scroll', update); ro?.disconnect(); window.removeEventListener('resize', update); };
  }, [tab, readOnly, book.sheets.length, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  // The active sheet's tab stays in view (on narrow screens the tab strip scrolls).
  // Opened with formulas that can't be calculated here (Excel's saved values are shown): say so once, plainly.
  useEffect(() => {
    try {
      const st = staleFormulas(bookRef.current, book.calc === 'manual' ? undefined : engine); // the grid's own engine: its results are reused, not worked out twice
      if (st.count) toast(st.names.length ? t('{n, plural, one {# formula cell uses functions WorkDrive can’t calculate ({names}). It shows Excel’s last result (marked with an orange corner) and won’t update when its inputs change.} other {# formula cells use functions WorkDrive can’t calculate ({names}). They show Excel’s last result (marked with an orange corner) and won’t update when their inputs change.}}', { n: st.count, names: st.names.join(', ') }) : t('{n, plural, one {# formula cell uses something WorkDrive can’t calculate. It shows Excel’s last result (marked with an orange corner) and won’t update when its inputs change.} other {# formula cells use something WorkDrive can’t calculate. They show Excel’s last result (marked with an orange corner) and won’t update when their inputs change.}}', { n: st.count }), { type: 'warning', duration: 15000 });
    } catch { /* only a notice */ }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { rootRef.current?.querySelector('.sx-tablist .sx-tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [si, book.sheets.length]);
  // Alt key tips: tapping Alt shows a letter on each ribbon tab; pressing it opens that tab (F opens File).
  const [keyTips, setKeyTips] = useState(false);
  const tipsRef = useRef(false);
  tipsRef.current = keyTips;
  useEffect(() => {
    const root = rootRef.current;
    if (!root || readOnly) return undefined;
    let altAlone = false;
    const down = (e) => {
      if (!root.contains(document.activeElement)) { altAlone = false; return; }
      if (e.key === 'Alt') { altAlone = !e.ctrlKey && !e.shiftKey && !e.metaKey; return; }
      altAlone = false;
      if (!tipsRef.current) return;
      const letter = e.key.length === 1 ? e.key.toUpperCase() : '';
      const k = Object.keys(KEYTIPS).find((x) => KEYTIPS[x] === letter);
      e.preventDefault(); e.stopPropagation();
      setKeyTips(false);
      if (!k) return;
      if (k === 'file') { setMenu('file'); return; }
      setTab(k);
      setTimeout(() => ribbonRef.current?.querySelector('button:not([disabled]), select, input')?.focus(), 0);
    };
    const up = (e) => {
      if (e.key !== 'Alt') return;
      if (altAlone && root.contains(document.activeElement)) { e.preventDefault(); setKeyTips((x) => !x); }
      altAlone = false;
    };
    const off = () => setKeyTips(false);
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('mousedown', off, true);
    window.addEventListener('blur', off);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('mousedown', off, true); window.removeEventListener('blur', off); };
  }, [readOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- Geometry ----- */
  // Data → Advanced Filter (in place): data rows that don't meet the criteria (or repeat, with Unique records only).
  const advHidden = useMemo(() => {
    const a = s.advFilter;
    if (!a) return [];
    let keep = a.crit ? advancedMatches(engine, si, a.list, a.crit) : span(a.list.r1 + 1, a.list.r2);
    if (a.unique) {
      const seen = new Set();
      keep = keep.filter((r) => { const k = span(a.list.c1, a.list.c2).map((c) => textOf(engine, s, si, r, c)).join('\u0001'); if (seen.has(k)) return false; seen.add(k); return true; });
    }
    const keepSet = new Set(keep);
    return span(a.list.r1 + 1, a.list.r2).filter((r) => !keepSet.has(r));
  }, [s, engine, si]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Just for me" filtering while others edit (like Excel's sheet views): the values this person hides, per sheet,
  // kept in this browser only, used instead of the shared filter's. fs: the sheet as this person filters it.
  const [myHide, setMyHide] = useState({});
  const mine = s.filter ? myHide[s.id] : null;
  const fs = useMemo(() => (mine ? { ...s, filter: { ...s.filter, hide: mine } } : s), [s, mine]);
  // Rows a filter (AutoFilter or Advanced Filter) hides — copy leaves them out — and every hidden row.
  const filteredOut = useMemo(() => new Set([...filteredRows(fs, engine, si), ...advHidden]), [fs, engine, si, advHidden]);
  const hidden = useMemo(() => new Set([...(s.hiddenRows || []), ...filteredOut, ...outlineHidden(s.outline?.rows)]), [s, filteredOut]);
  const hiddenC = useMemo(() => new Set([...(s.hiddenCols || []), ...outlineHidden(s.outline?.cols)]), [s, ver]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // Data → Group: an outline margin left of the row numbers / above the column letters, one step per level.
  const rowLevels = Math.max(0, ...(s.outline?.rows || []).map((g) => g.level || 1));
  const colLevels = Math.max(0, ...(s.outline?.cols || []).map((g) => g.level || 1));
  const olW = rowLevels ? 10 + (rowLevels + 1) * 14 : 0;
  const olH = colLevels ? 8 + (colLevels + 1) * 14 : 0;
  const hw = (headings ? HEAD_W : 0) + olW;
  const hh = (headings ? HEAD_H : 0) + olH;
  const fr = split ? { r: Math.min(split.r, nRows - 1), c: Math.min(split.c, nCols - 1) } : { r: Math.min(s.freeze?.r || 0, nRows - 1), c: Math.min(s.freeze?.c || 0, nCols - 1) };
  const offX = split ? splitOff.x : 0; // View → Split: how far the left / top panes are scrolled
  const offY = split ? splitOff.y : 0;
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
  const topRows = split ? [idxAt(rowTop, offY, nRows - 1), idxAt(rowTop, offY + frH, nRows - 1)] : [0, fr.r - 1];
  const leftCols = split ? [idxAt(colLeft, offX, nCols - 1), idxAt(colLeft, offX + frW, nCols - 1)] : [0, fr.c - 1];
  splitGeo.current = { hw, hh, frW, frH, maxX: Math.max(0, colLeft[nCols] - frW), maxY: Math.max(0, rowTop[nRows] - frH) };

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => setView({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setView({ w: el.clientWidth, h: el.clientHeight });
    // Back from Page Layout view: the grid is new, so put its scroll position back.
    el.scrollLeft = live.current.scroll.x * live.current.zoom; el.scrollTop = live.current.scroll.y * live.current.zoom;
    return () => ro.disconnect();
  }, [viewMode === 'pagelayout']); // eslint-disable-line react-hooks/exhaustive-deps
  // Split: the wheel scrolls the top panes up / down and (Shift+wheel) the left panes sideways.
  useEffect(() => {
    const el = viewRef.current;
    if (!el || !split) return undefined;
    const onWheel = (e) => {
      const rect = el.getBoundingClientRect(); const z = live.current.zoom; const L = splitGeo.current;
      const x = (e.clientX - rect.left) / z; const y = (e.clientY - rect.top) / z;
      const horiz = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY);
      const d = (horiz ? (e.deltaX || e.deltaY) : e.deltaY) / z;
      if (!horiz && L.frH > 0 && y >= L.hh && y < L.hh + L.frH && x >= L.hw) { e.preventDefault(); setSplitOff((o) => ({ ...o, y: Math.max(0, Math.min(L.maxY, o.y + d)) })); }
      else if (horiz && L.frW > 0 && x >= L.hw && x < L.hw + L.frW && y >= L.hh) { e.preventDefault(); setSplitOff((o) => ({ ...o, x: Math.max(0, Math.min(L.maxX, o.x + d)) })); }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [!!split, viewMode]); // eslint-disable-line react-hooks/exhaustive-deps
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
    // Split: rows / columns above and left of the split are in the panes with their own scroll offsets.
    if (split && r < fr.r && r >= 0) { const t0 = rowTop[r]; const t1 = rowTop[r + 1]; setSplitOff((o) => (t0 < o.y ? { ...o, y: t0 } : t1 > o.y + frH ? { ...o, y: t1 - frH } : o)); }
    if (split && c < fr.c && c >= 0) { const l0 = colLeft[c]; const l1 = colLeft[c + 1]; setSplitOff((o) => (l0 < o.x ? { ...o, x: l0 } : l1 > o.x + frW ? { ...o, x: l1 - frW } : o)); }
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
    const cx = x - hw < frW ? x - hw + offX : x - hw + sx;
    const cy = y - hh < frH ? y - hh + offY : y - hh + sy;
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
  // ops / inv: the change as operations and what reverses it; undo applies inv, redo ops (with co-editing, as a
  // new change of this person's, so what others did since stays). null inv: the step can't be undone.
  const record = (ops, inv) => {
    const h = history.current;
    h.stack = h.stack.slice(0, h.i + 1);
    h.stack.push({ si: live.current.si, act: live.current.act, foc: live.current.foc, ops, inv, size: opsSize(ops) + opsSize(inv) });
    // Oldest steps go first once there are too many, or they take too much memory (a big paste, a sort).
    let total = h.stack.reduce((n, e) => n + (e.size || 0), 0);
    while (h.stack.length > 2 && (h.stack.length > HISTORY_STEPS + 1 || total > HISTORY_BYTES)) { total -= h.stack[1].size || 0; h.stack.splice(1, 1); }
    h.i = h.stack.length - 1;
    syncHist();
  };
  const pastingCut = useRef(false);
  // Version of the workbook's content, and the one the previews / search values were last worked out for.
  const contentVer = useRef(0);
  /**
   * Change the workbook (fn gets the active sheet and the book), then record it for undo and report it.
   * With a protected sheet or workbook a change that touches locked cells or anything Protect Sheet doesn't allow
   * is undone and refused (returning false, with Excel's alert); `force` skips that check. If fn fails part way,
   * the workbook goes back to how it was (nothing half-changed, nothing unrecorded). Cell edits are logged for
   * Review → Show Changes.
   */
  const mutate = (fn, { force = false } = {}) => {
    if (readOnly) return false;
    const b = bookRef.current;
    const co = collabRef.current;
    // The workbook as it was, for undo and rollback: watched while fn runs, so only the rows and map entries it
    // touches are copied (the rest is shared with the live workbook) and comparing the two skips everything else.
    const track = trackBook(b);
    let before = null;
    const rollback = () => { bookRef.current = ownBook(before || track.finish()); setVer((v) => v + 1); };
    const guarded = !force && (b.protect || b.sheets.some((x) => x.protect));
    macroLog.list = [];
    let macros = [];
    try {
      fn(b.sheets[live.current.si], b);
      macros = macroLog.list || [];
    } catch (err) {
      macroLog.list = null;
      before = track.finish();
      rollback();
      console.error('Spreadsheet change failed', err); // eslint-disable-line no-console
      toast(t('That change couldn’t be made, so nothing was changed.'), { type: 'error' });
      return false;
    } finally { macroLog.list = null; before = track.finish(); }
    if (guarded) {
      const why = protectionViolation(before, b, (sh, r, c) => cellEditable(sh, r, c, openRanges));
      if (why) { rollback(); setProtAlert(why); return false; }
    }
    let ops = null; let inv = null;
    try {
      ensureSheetIds(b);
      // The change as operations: the structural ones as they happened, then everything else that differs. Its
      // undo is worked out now, from the workbook just before and after it, so undoing later reverses only this.
      // Without structural changes the cells changed (for Show Changes) and the undo are read from the operations,
      // so the whole workbook is compared once, not three times.
      const mid = macros.length ? applyBookOps(copyBook(before), macros) : before;
      ops = [...macros, ...diffBook(mid, b)];
      let changed;
      if (macros.length) changed = cellChanges(before.sheets, b);
      else {
        const groups = new Map();
        for (const op of ops) {
          if (op.t !== 'cell') continue;
          const sh = b.sheets.find((x) => x.id === op.s); const old = before.sheets.find((x) => x.id === op.s);
          if (!sh || !old) continue;
          if (!groups.has(sh.name)) groups.set(sh.name, []);
          groups.get(sh.name).push({ r: op.r, c: op.c, old: old.data[op.r]?.[op.c] ?? '', new: op.v });
        }
        changed = [...groups].map(([sheet, cells]) => ({ sheet, cells }));
      }
      // Review → Show Changes: only the entries added go to co-editors (a whole list would overwrite theirs).
      const had = b.changes;
      recordChanges(b, changed, author);
      if (b.changes !== had) {
        const old = new Set((had || []).map((x) => x.id));
        const add = b.changes.filter((x) => !old.has(x.id));
        if (add.length) ops.push({ t: 'log', f: 'changes', add: JSON.parse(JSON.stringify(add)) });
      }
      inv = invertOps(before, b, ops);
    } catch (err) {
      console.error('Couldn’t record the change for undo', err); // eslint-disable-line no-console
      ops = ops || [];
      inv = null;
    }
    bookRef.current.active = live.current.si;
    // Like Excel, a change made after Cut cancels it (pasting would otherwise move stale cells).
    if (clip.current?.cut && !pastingCut.current) { clip.current = null; setMarquee(null); }
    if (ops.length || inv === null) {
      record(ops, inv);
      contentVer.current += 1;
      onChangeRef.current?.(bookRef.current);
      if (co && ops.length) co.send(ops);
    }
    setVer((v) => v + 1);
    return true;
  };
  /** Undo / redo: apply operations as a change of this person's (with co-editing, others' edits since then stay). */
  const applyOwn = (ops, at) => {
    const co = collabRef.current;
    try { applyBookOps(bookRef.current, ops); } catch (err) {
      console.error('Undo failed', err); // eslint-disable-line no-console
      toast(t('That couldn’t be undone.'), { type: 'error' });
    }
    const nsi = visibleActive(bookRef.current.sheets, Math.min(at.si, bookRef.current.sheets.length - 1));
    setSiState(nsi);
    bookRef.current.active = nsi;
    setAct(at.act); setFoc(at.foc);
    setTimeout(() => reveal(at.foc.r, at.foc.c), 0);
    contentVer.current += 1;
    setVer((v) => v + 1);
    onChangeRef.current?.(bookRef.current);
    syncHist();
    if (co && ops.length) co.send(ops);
  };
  // Undo / redo show the cells the change affected (the selection when it was made), like Excel. Undo reverses
  // only this person's change (worked out from the workbook just before and after it), so with co-editing what
  // others did since stays — and the reversal is sent to them like any other change.
  const undo = () => {
    if (edit) { cancelEdit(); return; }
    const h = history.current;
    if (h.i <= 0) return;
    const done = h.stack[h.i];
    if (!done.inv) { toast(t('This change can’t be undone.'), { type: 'info' }); return; }
    h.i -= 1;
    applyOwn(done.inv, done);
  };
  const redo = () => {
    const h = history.current;
    if (h.i >= h.stack.length - 1) return;
    const next = h.stack[h.i + 1];
    if (!next.ops) return;
    h.i += 1;
    applyOwn(next.ops, next);
  };
  // The first sheet's values (formula results) for the file list, previews and search: worked out once edits
  // settle (the room asks for them then), and only when something changed since the last time.
  const derivedFor = useRef(-1);
  useEffect(() => {
    if (!collab) return;
    collab.setDerive?.(() => {
      if (derivedFor.current === contentVer.current) return null;
      derivedFor.current = contentVer.current;
      const b = bookRef.current;
      const e = engineRef.current?.book === b ? engineRef.current : new Engine(b);
      let size = 4096;
      for (const sh of b.sheets) for (const row of sh.data) for (const v of row) size += v.length + 3;
      // Only the rows and columns kept are worked out (a 50,000-row sheet used to be calculated in full here,
      // freezing the page for seconds after every pause in typing).
      return { sheet: previewValuesOf(b, e), size };
    });
  }, [collab]);
  // Tell the others where this person is (selection, and whether they're typing in a cell).
  const sheetId = book.sheets[si]?.id;
  useEffect(() => {
    if (!collab) return;
    collab.sendCursor({ s: sheetId, r1: Math.min(act.r, foc.r), c1: Math.min(act.c, foc.c), r2: Math.max(act.r, foc.r), c2: Math.max(act.c, foc.c), editing: !!edit });
  }, [collab, sheetId, act.r, act.c, foc.r, foc.c, !!edit]); // eslint-disable-line react-hooks/exhaustive-deps
  // Others' changes arrive as the room's view of the workbook: show it, and let undo history continue from it
  // (so undoing later only reverses this person's own changes).
  useEffect(() => {
    if (!collab) return undefined;
    return collab.onRemote((view, info = {}) => {
      // Rows / columns others inserted or deleted: the cell being typed in, the selection and this person's undo
      // history move with the content (an edit in B10 stays with what was B10).
      const macros = (info.ops || []).filter((o) => BOOK_MACROS.has(o.t));
      if (macros.length) {
        const L = live.current;
        const sid = bookRef.current.sheets[L.si]?.id;
        const moveCell = (p) => { const [m] = transformBookOps([{ t: 'cell', s: sid, r: p.r, c: p.c, v: '' }], macros); return m ? { r: m.r, c: m.c } : null; };
        if (L.edit) {
          const p = moveCell(L.edit);
          if (p) setEdit((e) => e && { ...e, r: p.r, c: p.c });
          else { setEdit(null); toast(t('Someone else deleted the cell you were typing in.'), { type: 'warning' }); }
        }
        const na = moveCell(L.act); const nf = moveCell(L.foc);
        if (na) setAct(na);
        if (nf) setFoc(nf);
        for (const e of history.current.stack) {
          if (e.ops) e.ops = transformBookOps(e.ops, macros);
          if (e.inv) e.inv = transformBookOps(e.inv, macros);
        }
      }
      const nb = normalizeBook(view);
      const cur = bookRef.current;
      const keepSheet = cur.sheets[live.current.si]?.id;
      bookRef.current = nb;
      const nsi = visibleActive(nb.sheets, Math.max(0, nb.sheets.findIndex((x) => x.id === keepSheet)));
      nb.active = nsi;
      if (nsi !== live.current.si) setSiState(nsi);
      // Others moved cells: a pending Cut would move the wrong ones.
      if (macros.length && clip.current?.cut) { clip.current = null; setMarquee(null); }
      setVer((v) => v + 1);
      onChangeRef.current?.(nb);
    });
  }, [collab]); // eslint-disable-line react-hooks/exhaustive-deps

  // Focus goes back to the grid at once (not a tick later): a key typed straight after Enter — fast typing, a barcode
  // scanner — would otherwise land nowhere and the next entry would lose its first character. Again after this
  // event, for the cases where the grid only appears with the next render.
  const focusGrid = () => {
    (sink.current || plRef.current)?.focus({ preventScroll: true });
    setTimeout(() => {
      if (phone && document.activeElement === barInput.current) return; // a phone's double tap went on to edit in the formula bar
      if (!cellInput.current || document.activeElement !== cellInput.current) (sink.current || plRef.current)?.focus({ preventScroll: true });
    }, 0);
  };
  /** Phones edit in the formula bar (16px text, above the keyboard): it starts the edit as it takes the focus. */
  const editInBar = () => {
    if (readOnly) return;
    setMenu(null);
    if (barInput.current) barInput.current.focus(); else startEdit(undefined, 'edit');
  };
  useEffect(() => { focusGrid(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- Selection ----- */
  const select = (a, f = a, { scrollTo = true } = {}) => {
    const r = Math.max(0, Math.min(MAX_ROWS - 1, a.r)); const c = Math.max(0, Math.min(MAX_COLS - 1, a.c));
    // Protect Sheet can stop people selecting locked (or unlocked) cells.
    if (s.protect && !readOnly) { const al = s.protect.allow || {}; const lk = isLocked(s, r, c); if ((lk && al.selectLocked === false) || (!lk && al.selectUnlocked === false)) return; }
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
    if (!cellEditable(s, act.r, act.c, openRanges)) { blockedEdit(act.r, act.c); return; }
    const raw = getRaw(s, act.r, act.c);
    const base = editText(raw, effFmt(s, act.r, act.c));
    setEdit({ r: act.r, c: act.c, text: text ?? base, base, mode, bar });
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
  const writeCell = (sh, r, c, text, { widen = false, as = null } = {}) => {
    const cur = effFmt(sh, r, c);
    const parsedIn = as || parseInput(tidyFormula(text), cur); // as: what a paste decided the cell holds (pasteValue)
    const { raw } = parsedIn;
    let { fmt } = parsedIn;
    // A formula that returns a date (TODAY, DATE, EDATE, NOW…) in a General cell gets a date format, as in Excel.
    if (!fmt && (!cur.nf || cur.nf === 'general') && cur.dp == null) fmt = autoDateFormat(raw, (n) => (n.sheet ? null : effFmt(sh, n.r, n.c).nf));
    setRaw(sh, r, c, raw);
    // Typing just under a formatted table adds the row to it (stripes, borders and its filter), as in Excel.
    if (raw !== '') {
      for (const t of sh.tables || []) {
        if (r !== t.r2 + 1 || c < t.c1 || c > t.c2) continue;
        t.r2 = r;
        if (sh.filter && sh.filter.r1 === t.r1 && sh.filter.c1 === t.c1 && sh.filter.c2 === t.c2 && sh.filter.r2 < r) sh.filter = { ...sh.filter, r2: r };
        for (let cc = t.c1; cc <= t.c2; cc++) if (!sh.fmt[key(r, cc)]?.bd) patchFmt(sh, { r1: r, c1: cc, r2: r, c2: cc }, { bd: { b: 'thin' } });
      }
    }
    if (fmt) patchFmt(sh, { r1: r, c1: c, r2: r, c2: c }, fmt);
    // Like Excel, a column still at its default width grows to fit a formatted number or date typed (or calculated) into it.
    const num = typeof literal(raw) === 'number' ? Number(raw) : raw[0] === '=' && fmt ? new Engine(bookRef.current).value(live.current.si, r, c) : null;
    // (sh.autoW marks widths set this way, which can grow again; a width someone set by hand stays.)
    if (widen && fmt && (sh.colW[c] == null || sh.autoW?.[c]) && typeof num === 'number') {
      const f = effFmt(sh, r, c);
      const d = display(num, f);
      const need = Math.ceil(textWidth(d.prefix ? `${d.prefix} ${d.text}` : d.text, f) + 12);
      if (need > (sh.colW[c] ?? DEFAULT_COL_W)) { sh.colW[c] = Math.min(400, need); sh.autoW = { ...(sh.autoW || {}), [c]: true }; }
    }
  };
  /** Store the edit; `all` (Ctrl+Enter) puts it in every selected cell, adjusting formulas. */
  // Save / Cancel / close commit the cell being typed in first (as Excel does). The function also says whether a
  // cell is being typed in (pending()), so a page that's closing can warn about it.
  if (flushRef) {
    const flush = () => { if (live.current.edit) commitEdit(0, 0, { force: true }); };
    flush.pending = () => !!live.current.edit && live.current.edit.text !== live.current.edit.base;
    flushRef.current = flush;
  }
  // As soon as typing changes a cell, the page holding the editor hears of it (so leaving warns), before Enter.
  const dirtyFor = useRef(null);
  useEffect(() => {
    if (!edit || !onDirty) return;
    const k = `${edit.r}:${edit.c}`;
    if (edit.text !== edit.base && dirtyFor.current !== k) { dirtyFor.current = k; onDirty(); }
  }, [edit?.text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!edit) dirtyFor.current = null; }, [!!edit]); // eslint-disable-line react-hooks/exhaustive-deps
  const pendingNow = !!edit && edit.text !== edit.base;
  const pendingSent = useRef(false);
  useEffect(() => {
    if (!onPending || pendingSent.current === pendingNow) return;
    pendingSent.current = pendingNow;
    onPending(pendingNow);
  }, [pendingNow]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (pendingSent.current) onPending?.(false); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Text typed with a line break (Alt+Enter) turns on Wrap Text for its cell, so the row grows to show every line, as in Excel.
  const wrapBreaks = (sh, r, c, text) => {
    if (wrapsEntry(text, effFmt(sh, r, c))) patchFmt(sh, { r1: r, c1: c, r2: r, c2: c }, { wrap: true });
  };
  const commitEdit = (dr = 0, dc = 0, { all = false, force = false } = {}) => {
    const e = live.current.edit;
    if (!e) return;
    // A formula that doesn't parse (=1+, =SUM(1,) isn't entered: Excel says so and keeps the cell being edited.
    const problem = String(e.text).trim()[0] === '=' ? formulaProblem(tidyFormula(String(e.text).trim())) : null;
    if (problem && !force) {
      toast(problem, { type: 'error' });
      if (edit?.bar) barInput.current?.focus(); else cellInput.current?.focus();
      return false;
    }
    // Data → Data Validation: check the entry first (formulas and multi-cell entry aren't checked, as in Excel).
    if (!force && !all) {
      const sh0 = bookRef.current.sheets[live.current.si];
      const rule = ruleAt(sh0, e.r, e.c);
      if (rule && rule.showError !== false && String(e.text).trim()[0] !== '=') {
        const { raw: typed } = parseInput(e.text, effFmt(sh0, e.r, e.c));
        if (!validates(rule, typed === '' ? '' : literal(typed), bookRef.current, live.current.si, { r: e.r, c: e.c })) { setValAlert({ rule, dr, dc }); return false; }
      }
    }
    mutate((sh) => {
      if (all && (sel.r1 !== sel.r2 || sel.c1 !== sel.c2)) {
        const g = clampRange(sh, sel);
        const { raw } = parseInput(tidyFormula(e.text), effFmt(sh, e.r, e.c));
        // Rows a filter hides are left alone, as in Excel.
        for (let r = g.r1; r <= g.r2; r++) if (!filteredOut.has(r)) for (let c = g.c1; c <= g.c2; c++) { writeCell(sh, r, c, raw[0] === '=' ? shiftByCell(raw, r - e.r, c - e.c) : e.text); wrapBreaks(sh, r, c, e.text); }
      } else { writeCell(sh, e.r, e.c, e.text, { widen: true }); wrapBreaks(sh, e.r, e.c, e.text); }
    });
    setEdit(null);
    pointRef.current = null;
    if (dr || dc) move(dr, dc);
    focusGrid();
    return true;
  };
  // Tab, Tab, Enter: Enter goes to the next row in the column where the Tab sequence started, as in Excel.
  const tabStart = useRef(null);
  const enterAfterTabs = (r) => { const c0 = tabStart.current; tabStart.current = null; select({ r: r + 1, c: c0 }); };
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
  // F4 (Repeat) in the grid applies the last formatting command again, to whatever is selected then.
  const repeatRef = useRef(null);
  const remember = (f, a) => { repeatRef.current = { f, a }; return true; };
  const fmtSel = (patch) => remember('fmtSel', [patch]) && mutate((sh) => patchFmt(sh, sel, patch));
  const toggle = (k) => fmtSel({ [k]: af[k] ? undefined : true });
  const growFont = (d) => {
    const cur = af.size || DEFAULT_SIZE;
    const next = d > 0 ? SIZES.find((x) => x > cur) || cur + 10 : [...SIZES].reverse().find((x) => x < cur) || Math.max(1, cur - 1);
    fmtSel({ size: next === DEFAULT_SIZE ? undefined : next });
  };
  /** Borders on the selection; `st` is the line style (Format Cells → Border picks it; the ribbon uses thin). */
  const bordersOn = (sh, kind, st = 'thin') => {
    const g = clampRange(sh, sel);
    for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
      const cur = { ...(sh.fmt[key(r, c)]?.bd || {}) };
      const top = r === g.r1; const bottom = r === g.r2; const left = c === g.c1; const right = c === g.c2;
      let bd = cur;
      switch (kind) {
        case 'none': bd = {}; break;
        case 'all': bd = { t: st, r: st, b: st, l: st }; break;
        case 'inside': bd = { ...cur, ...(!top ? { t: st } : {}), ...(!bottom ? { b: st } : {}), ...(!left ? { l: st } : {}), ...(!right ? { r: st } : {}) }; break;
        case 'bottom': if (bottom) bd = { ...cur, b: st }; break;
        case 'top': if (top) bd = { ...cur, t: st }; break;
        case 'left': if (left) bd = { ...cur, l: st }; break;
        case 'right': if (right) bd = { ...cur, r: st }; break;
        case 'outside': case 'thickOutside': { const w = kind === 'outside' ? st : 'thick'; bd = { ...cur, ...(top ? { t: w } : {}), ...(bottom ? { b: w } : {}), ...(left ? { l: w } : {}), ...(right ? { r: w } : {}) }; break; }
        case 'bottomDouble': if (bottom) bd = { ...cur, b: 'double' }; break;
        case 'thickBottom': if (bottom) bd = { ...cur, b: 'thick' }; break;
        case 'topBottom': bd = { ...cur, ...(top ? { t: st } : {}), ...(bottom ? { b: st } : {}) }; break;
        default: break;
      }
      patchFmt(sh, { r1: r, c1: c, r2: r, c2: c }, { bd: Object.keys(bd).length ? bd : undefined });
    }
  };
  const setBorders = (kind) => remember('setBorders', [kind]) && mutate((sh) => bordersOn(sh, kind));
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
  const setNumber = (nf, dp, sep) => remember('setNumber', [nf, dp, sep]) && mutate((sh) => {
    // Currency and Accounting use the default symbol (₱ on computers set to Philippine time; see defaultCurrency).
    const money = nf === 'currency' || nf === 'accounting';
    const sym = money ? defaultCurrency() : undefined;
    patchFmt(sh, sel, { nf: nf === 'general' ? undefined : nf, dp: dp ?? undefined, sep: nf === 'number' ? sep ?? af.sep : undefined, sym: sym === '$' ? undefined : sym });
    widenFor(sh, sel);
  });
  const changeDecimals = (d) => {
    const v = engine.value(si, act.r, act.c);
    let cur = af.dp;
    if (cur == null) cur = af.nf && af.nf !== 'general' ? NUMBER_FORMATS.find((x) => x.key === af.nf)?.dp ?? 0 : (typeof v === 'number' ? (String(v).split('.')[1] || '').length : 0);
    const next = Math.max(0, Math.min(15, cur + d));
    mutate((sh) => { patchFmt(sh, sel, { dp: next, ...(af.nf ? {} : { nf: 'number' }) }); widenFor(sh, sel); });
  };
  const applyCellStyle = (patch) => remember('applyCellStyle', [patch]) && mutate((sh) => {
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
      // The header is formatted; the stripes belong to the table (sh.tables), so they stay alternating when the
      // rows are sorted, inserted or added (see tableBand).
      for (let r = g0.r1; r <= g0.r2; r++) for (let c = g0.c1; c <= g0.c2; c++) {
        patchFmt(sh, { r1: r, c1: c, r2: r, c2: c }, r === g0.r1 ? { fill: st.head, color: '#FFFFFF', b: true } : { fill: undefined, color: undefined, b: undefined, bd: { b: 'thin' } });
      }
      const apart = (t) => t.r2 < g0.r1 || t.r1 > g0.r2 || t.c2 < g0.c1 || t.c1 > g0.c2;
      sh.tables = [...(sh.tables || []).filter(apart), { r1: g0.r1, c1: g0.c1, r2: g0.r2, c2: g0.c2, head: st.head, band: st.band }];
      sh.filter = { ...g0, hide: {} };
    });
    select({ r: g0.r1, c: g0.c1 }, { r: g0.r2, c: g0.c2 });
  };
  // Like Excel, warn before merging throws away values: only the upper-left one of each merged block is kept.
  const merge = (kind) => {
    const sh0 = book.sheets[si];
    const g = clampRange(sh0, sel);
    let lost = 0;
    if (kind !== 'unmerge') {
      for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
        const keeps = kind === 'across' ? c === g.c1 : r === g.r1 && c === g.c1;
        if (!keeps && getRaw(sh0, r, c) !== '') lost++;
      }
    }
    if (!lost) { doMerge(kind); return; }
    setDialog({
      title: t('Merge Cells'), fields: [], okLabel: t('Merge'),
      children: <p>{kind === 'across' ? t('{n, plural, one {Merging cells only keeps the upper-left value of each row and discards the other # value.} other {Merging cells only keeps the upper-left value of each row and discards the other # values.}}', { n: lost }) : t('{n, plural, one {Merging cells only keeps the upper-left value and discards the other # value.} other {Merging cells only keeps the upper-left value and discards the other # values.}}', { n: lost })}</p>,
      onOk: () => { setDialog(null); doMerge(kind); focusGrid(); },
    });
  };
  const doMerge = (kind) => mutate((sh) => {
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
    if (protectBlocks(axis === 'row' ? 'insertRows' : 'insertColumns')) return;
    mutate((_, b) => shiftAxis(b, si, axis, axis === 'row' ? sel.r1 : sel.c1, count), { force: !!s.protect });
  };
  const deleteAxis = (axis) => {
    const at = axis === 'row' ? sel.r1 : sel.c1;
    const count = axis === 'row' ? Math.min(sel.r2, Math.max(used.rows, sel.r1)) - sel.r1 + 1 : Math.min(sel.c2, Math.max(used.cols, sel.c1)) - sel.c1 + 1;
    if (protectBlocks(axis === 'row' ? 'deleteRows' : 'deleteColumns')) return;
    if (s.protect) {
      // Like Excel, rows / columns can be deleted only when all their cells are unlocked.
      const [r1, r2] = axis === 'row' ? [at, at + count - 1] : [0, Math.max(0, used.rows - 1)];
      const [c1, c2] = axis === 'col' ? [at, at + count - 1] : [0, Math.max(0, used.cols - 1)];
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (!cellEditable(s, r, c, openRanges)) { setProtAlert('sheet'); return; }
    }
    // Like Excel, deleting rows of a filtered range deletes only the rows the filter shows (bottom up, so the row
    // numbers above stay right).
    const runs = axis === 'row' ? shownRuns(at, count, filteredOut) : [{ at, n: count }];
    if (!runs.length) return;
    if (mutate((_, b) => { for (const run of runs) shiftAxis(b, si, axis, run.at, -run.n); }, { force: !!s.protect }) === false) return;
    select({ r: axis === 'row' ? sel.r1 : act.r, c: axis === 'col' ? sel.c1 : act.c });
  };
  const switchSheet = (i0, { keepFocus = false } = {}) => {
    if (edit) commitEdit();
    const i = visibleActive(bookRef.current.sheets, i0); // hidden sheets aren't shown
    setSiState(i);
    bookRef.current.active = i;
    setAct({ r: 0, c: 0 }); setFoc({ r: 0, c: 0 });
    if (scroller.current) { scroller.current.scrollTop = 0; scroller.current.scrollLeft = 0; }
    setFilterPop(null);
    setSelObj(null); setEditObj(null); setNoteHover(null); setInkSel([]);
    if (!keepFocus) focusGrid();
  };
  // A .csv file keeps one sheet: say so when a second one appears, and again on Save.
  const isCsv = /\.csv$/i.test(name);
  const csvWarned = useRef(false);
  const csvWarn = () => toast(t('CSV files keep only the first sheet. Save as .xlsx to keep all sheets.'), { type: 'warning', duration: 10000 });
  const sheetCount = book.sheets.length;
  useEffect(() => {
    if (!isCsv || readOnly || sheetCount < 2 || csvWarned.current) return;
    csvWarned.current = true;
    csvWarn();
  }, [sheetCount]); // eslint-disable-line react-hooks/exhaustive-deps
  const addSheet = () => {
    const at = si + 1;
    if (mutate((_, b) => { b.sheets.splice(at, 0, newSheet(freshSheetName(b))); }) === false) return;
    switchSheet(at);
  };
  /** Delete a sheet after asking (formulas that refer to it show #REF!, as in Excel). */
  const deleteSheet = (i) => {
    if (book.sheets.filter((x, j) => j !== i && !isSheetHidden(x)).length < 1) { toast(t('A workbook must contain at least one visible worksheet'), { type: 'warning' }); return; }
    const nameOf = book.sheets[i].name;
    const sh0 = book.sheets[i];
    const empty = !sh0.data.some((row) => row.some((v) => v !== '')) && !(sh0.objects || []).length;
    const run = () => {
      setXd(null);
      if (mutate((_, b) => deleteSheetAt(b, i)) === false) { focusGrid(); return; }
      switchSheet(Math.max(0, Math.min(i, bookRef.current.sheets.length - 1)));
      toast(t('Deleted “{name}”. Press Ctrl+Z to bring it back.', { name: nameOf }), { type: 'info' });
    };
    if (empty) { run(); return; } // Excel doesn't ask about an empty sheet
    setXd({ type: 'confirm', title: t('Delete Sheet'), okLabel: t('Delete'), onOk: run,
      message: t('Delete “{name}” and everything on it? Formulas on other sheets that refer to it will show #REF!. You can press Ctrl+Z to undo.', { name: nameOf }) });
  };
  /** Hide a sheet's tab (it keeps its data, and formulas still read it); at least one sheet stays visible. */
  const hideSheet = (i) => {
    if (book.protect?.structure) { setProtAlert('structure'); return; }
    if (book.sheets.filter((x, j) => j !== i && !isSheetHidden(x)).length < 1) { toast(t('A workbook must contain at least one visible worksheet'), { type: 'warning' }); return; }
    if (mutate((_, b) => { b.sheets[i].hidden = 'hidden'; }) === false) return;
    if (i === si) switchSheet(i);
  };
  const unhideSheet = () => {
    const list = book.sheets.map((x, i) => [String(i), x.name, x.hidden]).filter((x) => x[2] === 'hidden');
    if (!list.length) return;
    setDialog({
      title: t('Unhide'), fields: [{ name: 'sheet', label: t('Unhide sheet'), value: list[0][0], options: list.map(([v, l]) => [v, l]) }],
      onOk: ({ sheet }) => { setDialog(null); const i = Number(sheet); if (mutate((_, b) => { delete b.sheets[i].hidden; }) !== false) switchSheet(i); },
    });
  };
  const duplicateSheet = (i) => {
    // (Copied before the change: while it runs, the sheet's rows and maps are watched for undo and can't be cloned.)
    const c = cloneBook(bookRef.current.sheets[i]);
    if (mutate((_, b) => {
      const from = b.sheets[i].name;
      c.name = uniqueCopyName(b, from);
      // Its charts' series on its own cells use the copy's cells, as in Excel.
      c.objects = mapObjectsRefs(c.objects, (v) => renameSheetInFormula(v, from, c.name));
      b.sheets.splice(i + 1, 0, c);
    }) === false) return;
    switchSheet(i + 1);
  };
  const moveSheet = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= book.sheets.length) return;
    if (mutate((_, b) => { const [x] = b.sheets.splice(i, 1); b.sheets.splice(j, 0, x); }) === false) return;
    switchSheet(j);
  };
  /** Keys on a sheet tab: ← → Home End switch sheets (focus stays on the tabs), Ctrl+PgUp / PgDn too, F2 renames. */
  const onTabKey = (e, i) => {
    const vis = book.sheets.map((x, k) => (isSheetHidden(x) ? -1 : k)).filter((k) => k >= 0);
    const at = Math.max(0, vis.indexOf(i));
    const mod = e.ctrlKey || e.metaKey;
    let j = null;
    if (e.key === 'ArrowRight' || (mod && e.key === 'PageDown')) j = vis[Math.min(vis.length - 1, at + 1)];
    else if (e.key === 'ArrowLeft' || (mod && e.key === 'PageUp')) j = vis[Math.max(0, at - 1)];
    else if (e.key === 'Home') j = vis[0];
    else if (e.key === 'End') j = vis[vis.length - 1];
    else if ((e.key === 'F2' || e.key === 'Enter') && !readOnly) { e.preventDefault(); if (e.key === 'F2' && !book.protect) setRenaming(i); else focusGrid(); return; }
    else if (e.key === 'Delete' && !readOnly) { e.preventDefault(); deleteSheet(i); return; }
    if (j == null) return;
    e.preventDefault();
    if (j !== si) switchSheet(j, { keepFocus: true });
    setTimeout(() => rootRef.current?.querySelector(`.sx-tablist [role="tab"][data-si="${j}"]`)?.focus(), 0);
  };
  const doRename = (i, nm) => {
    const n = nm.trim();
    setRenaming(null);
    if (!n || n === book.sheets[i].name) { focusGrid(); return; }
    if (/[\\/?*[\]:]/.test(n) || n.length > 31) { toast(t('Sheet names can’t contain \\ / ? * [ ] : and must be 31 characters or fewer'), { type: 'warning' }); return; }
    if (book.sheets.some((x, k) => k !== i && x.name.toUpperCase() === n.toUpperCase())) { toast(t('That name is already taken. Try a different one.'), { type: 'warning' }); return; }
    mutate((_, b) => renameSheet(b, i, n));
    focusGrid();
  };

  /* ----- Clear, fill, sort, filter ----- */
  const clearSel = (what) => mutate((sh) => {
    const g = clampRange(sh, sel);
    // Rows a filter hides keep their cells, as in Excel.
    if (what !== 'formats') for (let r = g.r1; r <= g.r2; r++) if (!filteredOut.has(r)) for (let c = g.c1; c <= Math.min(g.c2, (sh.data[r]?.length || 0) - 1); c++) setRaw(sh, r, c, '');
    if (what !== 'contents') {
      for (const k of Object.keys(sh.fmt)) { const [r, c] = k.split(',').map(Number); if (r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2 && !filteredOut.has(r)) delete sh.fmt[k]; }
      if (isFullCol(sel) && !filteredOut.size) for (let c = sel.c1; c <= sel.c2 && c < nCols; c++) delete sh.colFmt[c];
      if (isFullRow(sel)) for (let r = sel.r1; r <= sel.r2 && r < nRows; r++) if (!filteredOut.has(r)) delete sh.rowFmt[r];
    }
  });
  const fillDir = (dir) => mutate((sh) => {
    const g = clampRange(sh, sel);
    // Rows a filter hides are skipped, as in Excel (the fill starts from the first / last visible row).
    const vis = span(g.r1, g.r2).filter((r) => !filteredOut.has(r));
    const top = vis[0] ?? g.r1; const bottom = vis[vis.length - 1] ?? g.r2;
    if (dir === 'down' && g.r2 > top) fillRange(sh, { ...g, r1: top, r2: top }, { ...g, r1: top }, filteredOut);
    if (dir === 'up' && bottom > g.r1) fillRange(sh, { ...g, r1: bottom, r2: bottom }, { ...g, r2: bottom }, filteredOut);
    if (dir === 'right' && g.c2 > g.c1) fillRange(sh, { ...g, c2: g.c1 }, g, filteredOut);
    if (dir === 'left' && g.c2 > g.c1) fillRange(sh, { ...g, c1: g.c2 }, g, filteredOut);
  });
  // Copy the row above / the column to the left (Ctrl+D / Ctrl+R) when only one row / column is selected.
  const fillShortcut = (dir) => {
    if (dir === 'down' && sel.r1 === sel.r2) { if (sel.r1 === 0) return; mutate((sh) => fillRange(sh, { ...clampRange(sh, sel), r1: sel.r1 - 1, r2: sel.r1 - 1 }, { ...clampRange(sh, sel), r1: sel.r1 - 1 }, filteredOut)); return; }
    if (dir === 'right' && sel.c1 === sel.c2) { if (sel.c1 === 0) return; mutate((sh) => fillRange(sh, { ...clampRange(sh, sel), c1: sel.c1 - 1, c2: sel.c1 - 1 }, { ...clampRange(sh, sel), c1: sel.c1 - 1 }, filteredOut)); return; }
    fillDir(dir);
  };
  /** Merged cells of different sizes in rows that would move: refused as in Excel (true), with its message. */
  const mergeBlocks = (g) => {
    if (!mergesBlockSort(s, g)) return false;
    toast(t(MERGE_SORT_MSG), { type: 'warning' });
    return true;
  };
  /** The AutoFilter's range taken down to row r2 (rows typed under it join it, as in Excel). */
  const growFilter = (sh, r2) => { if (sh.filter && r2 > sh.filter.r2) sh.filter = { ...sh.filter, r2 }; };
  /** The block a sort applies to and whether its first row is a header. */
  const sortTarget = () => {
    if (s.filter && act.c >= s.filter.c1 && act.c <= s.filter.c2) return { g: { r1: s.filter.r1 + 1, c1: s.filter.c1, r2: filterEnd(s), c2: s.filter.c2 }, header: false, filter: true };
    const g = sel.r1 !== sel.r2 || sel.c1 !== sel.c2 ? clampRange(s, sel) : currentRegion(s, act.r, act.c);
    const header = looksLikeHeader(engine, s, si, g);
    return { g: header ? { ...g, r1: g.r1 + 1 } : g, header };
  };
  const sort = (desc, col = act.c) => {
    const { g, filter } = sortTarget();
    if (g.r2 <= g.r1 || protectBlocks('sort') || mergeBlocks(g)) return;
    mutate((sh) => { if (filter) growFilter(sh, g.r2); return sortRows(sh, engine, si, g, col, desc); });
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
    if (mergeBlocks({ ...g, r1: start })) return;
    let removed = 0;
    // The duplicate rows are taken out (the rows kept move up with their formulas, notes, comments and links).
    mutate((sh) => {
      ({ removed } = removeDuplicateRows(sh, g, start, (r) => Array.from({ length: g.c2 - g.c1 + 1 }, (_, i) => textOf(engine, sh, si, r, g.c1 + i).toLowerCase()).join('\u0001'), permuteLogged));
    });
    toast(removed ? t('{n, plural, one {# duplicate value found and removed; {left} unique values remain.} other {# duplicate values found and removed; {left} unique values remain.}}', { n: removed, left: g.r2 - start + 1 - removed }) : t('No duplicate values found.'), { type: removed ? 'success' : 'info' });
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
  const insertFunction = (fn) => { setMenu(null); noteRecent(fn); startEdit(`=${fn}(`, 'edit'); };

  /* ----- Find & replace ----- */
  const matches = useMemo(() => {
    if (!find.open || !find.text) return [];
    return findCells(engine, s, si, find);
  }, [find.open, find.replace, find.text, find.matchCase, find.whole, engine, s, si]); // eslint-disable-line react-hooks/exhaustive-deps
  const goMatch = (i) => {
    if (!matches.length) return;
    const k = ((i % matches.length) + matches.length) % matches.length;
    setFind((f) => ({ ...f, idx: k }));
    select(matches[k]);
  };
  // Replace works on what the formula bar shows and enters the result as if typed: "1/5/2024" with 5 -> 6 becomes
  // the date 1/6/2024 (not its serial number edited); a formula's text is edited as a formula.
  const replaceAt = (sh, r, c) => {
    const raw = getRaw(sh, r, c); const f = sh.fmt[key(r, c)];
    const next = replaceText(editText(raw, effFmt(sh, r, c)), find);
    if (next == null) return false;
    writeCell(sh, r, c, next);
    return getRaw(sh, r, c) !== raw || sh.fmt[key(r, c)] !== f;
  };
  const replaceOne = () => {
    const m = matches[((find.idx % matches.length) + matches.length) % matches.length];
    if (!m) return;
    if (replaceText(editText(getRaw(s, m.r, m.c), effFmt(s, m.r, m.c)), find) == null) { goMatch(find.idx + 1); return; }
    mutate((sh) => { replaceAt(sh, m.r, m.c); });
  };
  const replaceAll = () => {
    let n = 0;
    // (The count is of the cells that really changed.)
    if (mutate((sh) => { for (const m of matches) if (replaceAt(sh, m.r, m.c)) n++; }) === false) return;
    toast(n ? t('{n, plural, one {All done. We made # replacement.} other {All done. We made # replacements.}}', { n }) : t('We couldn’t find anything to replace.'), { type: n ? 'success' : 'info' });
  };
  const openFind = (replace) => { setFind((f) => ({ ...f, open: true, replace: replace && !readOnly, idx: 0 })); setTimeout(() => { findInput.current?.focus(); findInput.current?.select(); }, 0); };

  /* ----- Clipboard ----- */
  const onCopy = (e, cut = false) => {
    if (edit) return;
    // Shared links that don't allow copying (.no-copy stage) get nothing on the clipboard.
    if (rootRef.current?.closest('.no-copy')) { e.preventDefault(); return; }
    const g = clampRange(s, sel);
    // Like Excel, rows a filter hides are left out of a copy (both the clipboard text and a paste here); rows
    // hidden by hand are copied. A cut moves the whole range.
    const filtered = cut ? new Set() : filteredOut;
    const rowsFrom = [];
    for (let r = g.r1; r <= g.r2; r++) if (!filtered.has(r)) rowsFrom.push(r);
    const rows = [];
    let html = '<table>';
    for (const r of rowsFrom) {
      const row = [];
      html += '<tr>';
      for (let c = g.c1; c <= g.c2; c++) {
        const f = effFmt(s, r, c);
        const t = clipText(engine.value(si, r, c), f, textOf(engine, s, si, r, c));
        row.push(t);
        html += `<td style="${[f.b && 'font-weight:bold', f.i && 'font-style:italic', safeColor(f.color) && `color:${safeColor(f.color)}`, safeColor(f.fill) && `background:${safeColor(f.fill)}`].filter(Boolean).join(';')}">${escHtml(t)}</td>`;
      }
      html += '</tr>';
      rows.push(row);
    }
    html += '</table>';
    const tsv = rows.map((r) => r.map(tsvCell).join('\t')).join('\n');
    const vals = [];
    for (const r of rowsFrom) { const row = []; for (let c = g.c1; c <= g.c2; c++) { const v = engine.value(si, r, c); row.push(v === null || isErr(v) ? (isErr(v) ? v.code : '') : typeof v === 'boolean' ? (v ? 'TRUE' : 'FALSE') : String(v)); } vals.push(row); }
    const block = rowsFrom.length === g.r2 - g.r1 + 1 ? copyBlock(s, g) : rowsFrom.map((r) => copyBlock(s, { ...g, r1: r, r2: r })[0]);
    // The HTML also carries the cells themselves (formulas, stored values, formatting), so pasting into another
    // workbook, tab or after a reload pastes those rather than the text shown; Excel and Sheets read the table.
    const partial = rowsFrom.length !== g.r2 - g.r1 + 1;
    // (Formulas hidden on a protected sheet go as their values.)
    const shown = s.protect ? block.map((row, i) => row.map((x, j) => (x.raw[0] === '=' && effFmt(s, rowsFrom[i], g.c1 + j).hideFx ? { ...x, raw: vals[i][j] } : x))) : block;
    html = html.replace('<table>', `<table${clipAttr(shown, { r: g.r1, c: g.c1 }, partial ? rowsFrom : null)}>`);
    e.clipboardData.setData('text/plain', tsv);
    e.clipboardData.setData('text/html', html);
    e.preventDefault();
    clip.current = { block, vals, from: { r: g.r1, c: g.c1 }, fromRows: rowsFrom, si, sid: s.id, g, tsv, cut };
    setMarquee({ si, g });
  };
  const pasteInternal = (mode = 'all') => {
    const cp = clip.current;
    if (!cp) return false;
    const block = mode === 'values' ? cp.vals.map((row, i) => row.map((v, j) => ({ raw: v, fmt: cp.block[i][j].fmt }))) : cp.block;
    const h = block.length; const w = block[0]?.length || 0;
    // (One copied cell fills a selected range; one cut cell is moved, never repeated — Cut is always a move.)
    const single = h === 1 && w === 1 && (sel.r1 !== sel.r2 || sel.c1 !== sel.c2) && !cp.cut;
    const g = single ? clampRange(s, sel) : { r1: act.r, c1: act.c, r2: act.r + h - 1, c2: act.c + w - 1 };
    const fromRows = cp.fromRows && cp.fromRows.length !== cp.g.r2 - cp.g.r1 + 1 ? cp.fromRows : null;
    pastingCut.current = !!cp.cut;
    let ok;
    try {
      ok = mutate((sh, b) => {
        // The cut cells' sheet is found by its id: sheets may have been added, moved or deleted since.
        const src = cp.sid ? b.sheets.find((x) => x.id === cp.sid) : b.sheets[cp.si];
        if (mode === 'transpose') {
          const t = block[0].map((_, j) => block.map((row) => row[j]));
          pasteBlock(sh, act.r, act.c, t, { formats: true });
        } else if (single) {
          for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) pasteBlock(sh, r, c, block, { from: mode === 'values' ? null : cp.from, fromRows, formats: mode !== 'values', values: mode !== 'formats' });
        } else if (cp.cut && src) {
          // Cut and paste moves the cells: formulas anywhere that pointed at them now point at the new place
          // (and the moved formulas keep pointing where they did), as in Excel.
          const moved = src !== sh ? block.map((row) => row.map((cell) => ({ ...cell, raw: qualifyRefs(cell.raw, src.name) }))) : block;
          for (let r = cp.g.r1; r <= cp.g.r2; r++) for (let c = cp.g.c1; c <= cp.g.c2; c++) { setRaw(src, r, c, ''); delete src.fmt[key(r, c)]; }
          pasteBlock(sh, act.r, act.c, moved, { move: true, values: mode !== 'formats', formats: mode !== 'values' });
          const shift = { fromSheet: src.name, g: cp.g, toSheet: sh.name, dr: act.r - cp.g.r1, dc: act.c - cp.g.c1 };
          for (const x of b.sheets) for (const row of x.data) for (let c = 0; c < row.length; c++) {
            if (row[c][0] === '=') row[c] = moveRefsInFormula(row[c], { ...shift, formulaSheet: x.name });
          }
          for (const [k, d] of Object.entries(b.names || {})) b.names[k] = { ...d, ref: moveRefsInFormula(`=${String(d.ref).replace(/^=/, '')}`, { ...shift, formulaSheet: '' }).slice(1) };
        } else {
          pasteBlock(sh, act.r, act.c, block, { from: mode === 'values' ? null : cp.from, fromRows, values: mode !== 'formats', formats: mode !== 'values' });
        }
      });
    } finally { pastingCut.current = false; }
    if (ok === false) return true;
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
    const html = e.clipboardData.getData('text/html');
    if (pasteCells(readClip(html))) return;
    if (!text) return;
    const rows = parseTsv(text);
    pasteText(rows, html);
    setFoc({ r: act.r + rows.length - 1, c: act.c + maxOf(rows.map((r) => r.length)) - 1 });
  };
  /** Paste text (rows of cells), with what the clipboard's HTML says about them (Excel: Text cells, full numbers). */
  const pasteText = (rows, html) => {
    const hints = excelClipHints(html);
    mutate((sh) => rows.forEach((row, i) => row.forEach((v, j) => writeCell(sh, act.r + i, act.c + j, v, { as: pasteValue(v, hints?.[i]?.[j]) }))));
  };
  /** Paste cells copied from a workbook here (another one, tab or session): formulas' relative references follow. */
  const pasteCells = (p) => {
    if (!p) return false;
    const h = p.cells.length; const w = maxOf(p.cells.map((row) => row.length));
    mutate((sh) => pasteBlock(sh, act.r, act.c, p.cells, { from: p.from, fromRows: p.fromRows }));
    setFoc({ r: act.r + h - 1, c: act.c + w - 1 });
    return true;
  };
  /** The clipboard's HTML, where the browser lets the page read it (the Paste button; Ctrl+V gets it anyway). */
  const clipHtml = async () => {
    try {
      for (const it of (await navigator.clipboard.read?.()) || []) if (it.types.includes('text/html')) return await (await it.getType('text/html')).text();
    } catch { /* not allowed: the text only */ }
    return '';
  };
  const pasteFromMenu = async (mode = 'all') => {
    setMenu(null); setCtxMenu(null);
    if (mode !== 'all' && pasteInternal(mode)) { focusGrid(); return; }
    try {
      const text = await navigator.clipboard.readText();
      if (clip.current && text.replace(/\r/g, '').replace(/\n$/, '') === clip.current.tsv) pasteInternal(mode);
      else {
        const html = mode === 'all' ? await clipHtml() : '';
        if (pasteCells(readClip(html))) { /* cells from another workbook */ } else if (text) pasteText(parseTsv(text), html);
        else if (!pasteInternal(mode)) toast(t('There’s nothing to paste. Copy some cells or text first.'), { type: 'info' });
      }
    } catch {
      if (!pasteInternal(mode)) toast(t('Your browser blocked access to the clipboard. Press Ctrl+V to paste.'), { type: 'info' });
    }
    focusGrid();
  };
  const copyCut = (cut) => {
    setMenu(null); setCtxMenu(null);
    sink.current?.focus({ preventScroll: true });
    const ok = document.execCommand(cut ? 'cut' : 'copy');
    if (!ok) toast(cut ? t('Press Ctrl+X to cut') : t('Press Ctrl+C to copy'), { type: 'info' });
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
    // Data → Group / Ungroup: Alt+Shift+→ / ← (before arrows move the selection).
    if (e.altKey && e.shiftKey && (k === 'ArrowRight' || k === 'ArrowLeft') && !readOnly) { e.preventDefault(); groupDialog(k === 'ArrowRight'); return; }
    // A selected chart / picture / shape takes the keys: Delete removes it, arrows nudge it, Enter edits its text.
    // Draw tab: Delete removes lasso-selected ink; Esc stops a replay, clears the lasso, then returns to Select.
    if (inkSel.length && !readOnly && (k === 'Delete' || k === 'Backspace')) { e.preventDefault(); deleteInk(inkSel); return; }
    if (k === 'Escape' && (replay != null || inkSel.length || drawTool !== null)) {
      e.preventDefault(); e.stopPropagation();
      if (replay != null) stopReplay(); else if (inkSel.length) setInkSel([]); else setDrawTool(null);
      return;
    }
    const so = selObj && (s.objects || []).find((x) => x.id === selObj);
    if (so) {
      if (k === 'Escape') { e.preventDefault(); e.stopPropagation(); setSelObj(null); return; }
      if (!readOnly) {
        if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); deleteObjects(selIds); return; }
        if (nav[k]) { e.preventDefault(); const st = e.shiftKey ? 10 : 1; mutate((sh) => { sh.objects = (sh.objects || []).map((q) => (selIds.includes(q.id) ? { ...q, x: Math.max(0, q.x + nav[k][1] * st), y: Math.max(0, q.y + nav[k][0] * st) } : q)); }); return; }
        if ((k === 'Enter' || k === 'F2') && textual(so)) { e.preventDefault(); startObjText(so); return; }
      }
      if (!mod) { e.preventDefault(); return; } // typing doesn't go into a cell while an object is selected
    }
    if (nav[k]) { e.preventDefault(); tabStart.current = null; move(...nav[k], { extend: e.shiftKey, ctrl: mod }); return; }
    if (k === 'Tab') { e.preventDefault(); if (tabStart.current == null) tabStart.current = act.c; move(0, e.shiftKey ? -1 : 1); return; }
    if (k === 'Enter' && !mod) { e.preventDefault(); if (!e.shiftKey && tabStart.current != null) { enterAfterTabs(act.r); return; } tabStart.current = null; move(e.shiftKey ? -1 : 1, 0); return; }
    if (k === 'PageDown' || k === 'PageUp') {
      e.preventDefault();
      if (mod) {
        const d = k === 'PageDown' ? 1 : -1;
        let j = si + d;
        while (j >= 0 && j < book.sheets.length && isSheetHidden(book.sheets[j])) j += d;
        if (j >= 0 && j < book.sheets.length) switchSheet(j);
        return;
      }
      const rowsPerPage = Math.max(1, Math.floor(paneH / DEFAULT_ROW_H));
      move(k === 'PageDown' ? rowsPerPage : -rowsPerPage, 0, { extend: e.shiftKey });
      return;
    }
    // Home / Ctrl+Home / Ctrl+End; with Shift they extend the selection from the active cell, as in Excel.
    if (k === 'Home') { e.preventDefault(); const to = mod ? { r: 0, c: 0 } : { r: foc.r, c: 0 }; if (e.shiftKey) select(act, to); else select(to); return; }
    if (k === 'End' && mod) { e.preventDefault(); const to = { r: Math.max(0, used.rows - 1), c: Math.max(0, used.cols - 1) }; if (e.shiftKey) select(act, to); else select(to); return; }
    if (k === 'Escape') {
      // Keep Escape only when it dismisses something here; otherwise let it reach the preview (which closes the viewer).
      if (dvOpen || ctxMenu || tabMenu) { e.preventDefault(); e.stopPropagation(); setDvOpen(false); setCtxMenu(null); setTabMenu(null); return; } // an open list or menu closes first
      if (!marquee && !painter && !find.open) return;
      if (marquee) { setMarquee(null); clip.current = clip.current && { ...clip.current, cut: false }; } if (painter) setPainter(null); if (find.open) setFind((f) => ({ ...f, open: false }));
      e.stopPropagation(); return;
    }
    if (e.altKey && k === 'ArrowDown' && !readOnly && ruleAt(s, act.r, act.c)?.type === 'list') { e.preventDefault(); setDvOpen(true); return; }
    // Formulas: F9 calculates (needed in Manual mode), Shift+F3 Insert Function, Ctrl+F3 Name Manager.
    if (k === 'F9') { e.preventDefault(); calcNow(); return; }
    if (k === 'F4' && !mod && !readOnly) { // Repeat: the last formatting command again
      e.preventDefault();
      const x = repeatRef.current;
      if (x) ({ fmtSel, setBorders, setNumber, applyCellStyle })[x.f](...x.a);
      return;
    }
    if (k === 'F3' && !readOnly) { e.preventDefault(); setXd({ type: mod ? 'names' : 'insertFn' }); return; }
    // Review: F7 Spelling, Shift+F7 Thesaurus, Shift+F2 New / Edit Note, Ctrl+Alt+M New Comment.
    if (k === 'F7' && !readOnly) { e.preventDefault(); if (e.shiftKey) togglePane('thesaurus'); else startSpelling(); return; }
    if (k === 'F2' && e.shiftKey && !readOnly) { e.preventDefault(); noteDialog(); return; }
    if (mod && e.altKey && k.toLowerCase() === 'm' && !readOnly) { e.preventDefault(); newComment(); return; }
    if (mod) {
      const lk = k.toLowerCase();
      const shortcuts = {
        a: () => select({ r: 0, c: 0 }, { r: MAX_ROWS - 1, c: MAX_COLS - 1 }, { scrollTo: false }),
        f: () => openFind(false), h: () => openFind(true), g: () => nameBox.current?.focus(),
        z: () => (e.shiftKey ? redo() : undo()), y: redo,
        b: () => toggle('b'), i: () => toggle('i'), u: () => toggle('u'), 5: () => toggle('s'),
        d: () => fillShortcut('down'), r: () => fillShortcut('right'), e: () => flashFillNow(), k: () => linkDialog(), '`': () => setShowFormulas((x) => !x),
        // Ctrl+; / Ctrl+Shift+; start an edit holding today's date / the time, as Excel does: Enter keeps it, Esc
        // leaves the cell as it was.
        ';': () => { if (!readOnly) startEdit(stampText(false), 'enter'); },
        p: () => printSheet(bookRef.current, si, name),
        ' ': () => select({ r: 0, c: act.c }, { r: MAX_ROWS - 1, c: foc.c }, { scrollTo: false }),
        l: () => e.shiftKey && toggleFilter(),
        // Ctrl+Shift+$ currency, % percent, ! number (#,##0.00), # date, @ time, ^ scientific, ~ General.
        $: () => setNumber('currency', 2), '%': () => setNumber('percent', 0), '!': () => setNumber('number', 2, true),
        '#': () => setNumber('shortDate'), '@': () => setNumber('time'), '^': () => setNumber('scientific', 2), '~': () => setNumber('general'),
        1: () => (e.shiftKey ? setNumber('number', 2, true) : openFormat()),
        // Ctrl+- deletes, Ctrl+Shift++ (Ctrl++ on a number pad) inserts: whole rows / columns when they're selected,
        // otherwise the Insert / Delete cells dialog. Ctrl+9 / Ctrl+0 hide rows / columns. Ctrl+Shift+; the time.
        '-': () => { if (readOnly) return; if (isFullRow(sel)) deleteAxis('row'); else if (isFullCol(sel)) deleteAxis('col'); else cellDialog('delete'); },
        '+': () => { if (readOnly) return; if (isFullRow(sel)) insertAxis('row'); else if (isFullCol(sel)) insertAxis('col'); else cellDialog('insert'); },
        9: () => { if (!readOnly && !e.shiftKey) hideAxis('row', true); },
        0: () => { if (!readOnly && !e.shiftKey) hideAxis('col', true); },
        ':': () => { if (!readOnly) startEdit(stampText(true), 'enter'); },

      };
      if (readOnly && !['a', 'f', 'g', 'p', ' ', 'c'].includes(lk)) return;
      // Keyboards that report the digit (not the symbol) with Shift: match the physical key.
      const byCode = e.shiftKey ? { Digit1: shortcuts['!'], Digit2: shortcuts['@'], Digit3: shortcuts['#'], Digit4: shortcuts.$, Digit5: shortcuts['%'], Digit6: shortcuts['^'], Backquote: shortcuts['~'], Equal: shortcuts['+'], Semicolon: shortcuts[':'] } : { Minus: shortcuts['-'], NumpadSubtract: shortcuts['-'], NumpadAdd: shortcuts['+'] };
      const fn = byCode[e.code] || shortcuts[lk] || (e.shiftKey && shortcuts[k]);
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
    // Ctrl+; / Ctrl+Shift+; while editing: today's date / the time typed at the caret.
    if (mod && !e.altKey && (e.key === ';' || e.key === ':' || (e.shiftKey && e.code === 'Semicolon'))) {
      e.preventDefault();
      // (A key that reached the grid first goes at the end of the entry.)
      const el = e.currentTarget; const own = el === cellInput.current || el === barInput.current;
      const p = own ? el.selectionStart ?? edit.text.length : edit.text.length; const q = own ? el.selectionEnd ?? p : p;
      const ins = stampText(e.shiftKey || e.key === ':');
      setEdit({ ...edit, text: `${edit.text.slice(0, p)}${ins}${edit.text.slice(q)}` });
      if (own) setTimeout(() => el.setSelectionRange(p + ins.length, p + ins.length), 0);
      return;
    }
    if (e.key === 'Enter' && e.altKey) {
      e.preventDefault();
      const el = e.currentTarget; const p = el.selectionStart;
      const t = `${edit.text.slice(0, p)}\n${edit.text.slice(el.selectionEnd)}`;
      setEdit({ ...edit, text: t });
      setTimeout(() => el.setSelectionRange(p + 1, p + 1), 0);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!mod && !e.shiftKey && tabStart.current != null) { const r = edit.r; if (commitEdit(0, 0)) enterAfterTabs(r); return; }
      tabStart.current = null;
      commitEdit(mod ? 0 : e.shiftKey ? -1 : 1, 0, { all: mod });
      return;
    }
    if (e.key === 'Tab') { e.preventDefault(); if (tabStart.current == null) tabStart.current = edit.c; commitEdit(0, e.shiftKey ? -1 : 1); return; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelEdit(); return; }
    if (e.key === 'F2') { e.preventDefault(); setEdit({ ...edit, mode: edit.mode === 'enter' ? 'edit' : 'enter' }); return; }
    // F4 (Mac: ⌘T) in a formula: the reference at the caret cycles A1 → $A$1 → A$1 → $A1 → A1.
    if ((e.key === 'F4' || (e.metaKey && !e.ctrlKey && e.key.toLowerCase() === 't')) && String(edit?.text)[0] === '=') {
      const el = e.currentTarget;
      const res = cycleRefAt(edit.text, el.selectionStart ?? edit.text.length, el.selectionEnd ?? el.selectionStart ?? edit.text.length);
      e.preventDefault();
      if (!res) return;
      setEdit({ ...edit, text: res.text, mode: 'edit' });
      setTimeout(() => el.setSelectionRange(res.start, res.end), 0);
      return;
    }
    if (!bar && edit?.mode === 'enter' && !mod && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key) && !(edit.text[0] === '=' && canPoint())) {
      e.preventDefault();
      const d = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
      tabStart.current = null;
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
  /**
   * Touch: a finger drag scrolls the sheet, so drags start differently: the fill handle and the header edges
   * (resize) take the drag at once; a long press on a cell starts selecting (then the sheet stops scrolling until
   * the finger lifts). Taps select as clicks do (the browser's mouse events).
   */
  const longPress = useRef(null);
  const lpMenuAt = useRef(0); // phones: when a long press opened the cell menu (the mouse events some browsers send after it are ignored)
  const onPointerDown = (e) => {
    if (e.pointerType !== 'touch' || drawTool !== null || e.isPrimary === false) return;
    if (e.target.closest('.sx-filter-btn, .sx-editor, .sx-ac')) return;
    if (e.target.closest('.sx-fill, .sx-mhandle, .sx-colhead, .sx-rowhead')) { e.preventDefault(); onMouseDown(e, true); return; }
    const x0 = e.clientX; const y0 = e.clientY; const target = e.target;
    const off = () => { clearTimeout(longPress.current); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', off); window.removeEventListener('pointercancel', off); };
    const move = (ev) => { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 10) off(); };
    clearTimeout(longPress.current);
    longPress.current = setTimeout(() => {
      off();
      navigator.vibrate?.(10);
      onMouseDown({ button: 0, clientX: x0, clientY: y0, target, shiftKey: false, ctrlKey: false, metaKey: false, preventDefault() {}, stopPropagation() {} }, true);
      // Phones: a long press that lifts on the same cell opens the cell menu (a drag still selects a range).
      if (phone) {
        const at = hit(x0, y0);
        const last = { x: x0, y: y0 };
        const track = (ev) => { last.x = ev.clientX; last.y = ev.clientY; };
        // The browser's own long-press gesture may end the touch with pointercancel: that counts as lifting too.
        const up = () => {
          window.removeEventListener('pointermove', track); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up);
          const p = hit(last.x, last.y);
          if (at.zone === 'cell' && p.r === at.r && p.c === at.c) { lpMenuAt.current = Date.now(); setCtxSearch(''); setCtxMenu({ x: x0, y: y0, zone: 'cell', at: Date.now() }); }
        };
        window.addEventListener('pointermove', track); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', up);
        // No tap (mousedown / click) is made of this touch afterwards: it would land on the menu that just opened.
        window.addEventListener('touchend', (ev) => { if (ev.cancelable) ev.preventDefault(); }, { once: true, passive: false });
      }
    }, 450);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', off);
    window.addEventListener('pointercancel', off);
  };
  const onMouseDown = (e, touch = false) => {
    if (e.button !== 0 && e.button !== 2) return;
    if (phone && Date.now() - lpMenuAt.current < 800) return;
    if (e.target.closest('.sx-filter-btn, .sx-editor, .sx-ac')) return;
    const h = hit(e.clientX, e.clientY);
    setCtxMenu(null);
    tabStart.current = null;
    if (editObj) finishObjText();
    if (selObj) setSelObj(null);
    setNoteHover(null);
    if (replay != null) { stopReplay(); return; }
    // A Draw tool is active: the mouse draws, erases or lassos instead of selecting cells.
    if (drawTool !== null && e.button === 0 && !readOnly && h.zone === 'cell') { inkDown(e, h); return; }
    if (e.button === 2) {
      e.preventDefault();
      const inside = h.r >= sel.r1 && h.r <= sel.r2 && h.c >= sel.c1 && h.c <= sel.c2;
      if (!inside && h.zone === 'cell') select({ r: h.r, c: h.c }, undefined, { scrollTo: false });
      if (!inside && h.zone === 'col') select({ r: 0, c: h.c }, { r: MAX_ROWS - 1, c: h.c }, { scrollTo: false });
      if (!inside && h.zone === 'row') select({ r: h.r, c: 0 }, { r: h.r, c: MAX_COLS - 1 }, { scrollTo: false });
      setCtxSearch('');
      setCtxMenu({ x: e.clientX, y: e.clientY, zone: h.zone, at: Date.now() });
      return;
    }
    e.preventDefault();
    // Formula "point mode": clicking cells adds references to the formula being typed.
    if (edit && h.zone === 'cell' && canPoint()) {
      pointTo({ r1: h.r, c1: h.c, r2: h.r, c2: h.c });
      drag.current = { type: 'point', start: { r: h.r, c: h.c } };
    } else {
      if (edit) commitEdit();
      if (phone && e.target.closest('.sx-mhandle')) {
        // Phones: a selection handle drags the corner it's on; the opposite corner stays put.
        const g = clampRange(s, sel); const tl = e.target.closest('.sx-mhandle').dataset.h === 'tl';
        setAct(tl ? { r: g.r2, c: g.c2 } : { r: g.r1, c: g.c1 });
        setFoc(tl ? { r: g.r1, c: g.c1 } : { r: g.r2, c: g.c2 });
        drag.current = { type: 'cells' };
      } else if (e.target.closest('.sx-fill')) {
        drag.current = { type: 'fill', src: clampRange(s, sel) };
      } else if (h.zone === 'corner') {
        select({ r: 0, c: 0 }, { r: MAX_ROWS - 1, c: MAX_COLS - 1 }, { scrollTo: false });
        focusGrid();
        return;
      } else if (h.zone === 'col') {
        const near = touch ? 14 : 5; // a finger needs a wider edge to grab
        const edge = Math.abs(h.cx - colLeft[h.c + 1]) * zoom < near ? h.c : Math.abs(h.cx - colLeft[h.c]) * zoom < near && h.c > 0 ? h.c - 1 : -1;
        if (edge >= 0 && !readOnly) { drag.current = { type: 'colw', c: edge, x0: e.clientX, w0: colLeft[edge + 1] - colLeft[edge] }; } else {
          if (e.shiftKey) setFoc({ r: MAX_ROWS - 1, c: h.c }); else select({ r: 0, c: h.c }, { r: MAX_ROWS - 1, c: h.c }, { scrollTo: false });
          drag.current = { type: 'cols', start: e.shiftKey ? act.c : h.c };
        }
      } else if (h.zone === 'row') {
        const near = touch ? 12 : 4;
        const edge = Math.abs(h.cy - rowTop[h.r + 1]) * zoom < near ? h.r : Math.abs(h.cy - rowTop[h.r]) * zoom < near && h.r > 0 ? h.r - 1 : -1;
        if (edge >= 0 && !readOnly) { drag.current = { type: 'rowh', r: edge, y0: e.clientY, h0: rowTop[edge + 1] - rowTop[edge] }; } else {
          if (e.shiftKey) setFoc({ r: h.r, c: MAX_COLS - 1 }); else select({ r: h.r, c: 0 }, { r: h.r, c: MAX_COLS - 1 }, { scrollTo: false });
          drag.current = { type: 'rows', start: e.shiftKey ? act.r : h.r };
        }
      } else {
        // Ctrl+click follows a cell's hyperlink (a plain click just selects the cell, so links are still editable).
        if ((e.ctrlKey || e.metaKey) && s.links?.[key(h.r, h.c)]) openLink(h.r, h.c);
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
    // While a touch drag runs, the page doesn't scroll under the finger.
    const noScroll = (ev) => { if (ev.cancelable) ev.preventDefault(); };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('touchmove', noScroll);
      const d = drag.current;
      drag.current = null;
      setFillPreview(null);
      if (!d) return;
      if (d.type === 'colw' && d.w != null) mutate((sh) => { const cols = isFullCol(sel) && d.c >= sel.c1 && d.c <= sel.c2 ? range(sel.c1, sel.c2) : [d.c]; for (const c of cols) { if (sh.autoW) delete sh.autoW[c]; if (d.w === 0) { sh.hiddenCols = [...new Set([...sh.hiddenCols, c])]; } else sh.colW[c] = d.w; } });
      if (d.type === 'rowh' && d.h != null) mutate((sh) => { const rows = isFullRow(sel) && d.r >= sel.r1 && d.r <= sel.r2 ? range(sel.r1, sel.r2) : [d.r]; for (const r of rows) { if (d.h === 0) sh.hiddenRows = [...new Set([...sh.hiddenRows, r])]; else sh.rowH[r] = d.h; } });
      if (d.type === 'fill' && d.target && (d.target.r1 !== d.src.r1 || d.target.r2 !== d.src.r2 || d.target.c1 !== d.src.c1 || d.target.c2 !== d.src.c2)) {
        const t = d.target;
        if (t.r2 < d.src.r2 || t.c2 < d.src.c2) mutate((sh) => { for (let r = t.r1; r <= d.src.r2; r++) if (!filteredOut.has(r)) for (let c = t.c1; c <= d.src.c2; c++) if (r > t.r2 || c > t.c2) setRaw(sh, r, c, ''); });
        else mutate((sh) => fillRange(sh, d.src, t, filteredOut));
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
    // Pointer events: the same drag for a mouse, a pen or a finger.
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    if (touch) window.addEventListener('touchmove', noScroll, { passive: false });
  };
  /** Double-clicking the fill handle fills down as far as the data in the column beside the selection goes. */
  const autoFillDown = () => {
    const src = clampRange(s, sel);
    const filled = (r, c) => c >= 0 && getRaw(s, r, c) !== '';
    const side = [src.c1 - 1, src.c2 + 1].find((c) => c >= 0 && filled(src.r2 + 1, c));
    if (side == null) return;
    let end = src.r2;
    while (end + 1 < MAX_ROWS && end - src.r2 < 100000 && filled(end + 1, side)) {
      if (range(src.c1, src.c2).some((c) => filled(end + 1, c))) break; // stop at data already in the way
      end++;
    }
    if (end <= src.r2) return;
    if (mutate((sh) => fillRange(sh, src, { ...src, r2: end }, filteredOut)) === false) return;
    select({ r: src.r1, c: src.c1 }, { r: end, c: src.c2 }, { scrollTo: false });
    focusGrid();
  };
  const onDoubleClick = (e) => {
    if (readOnly || e.target.closest('.sx-editor, .sx-filter-btn')) return;
    if (e.target.closest('.sx-fill')) { e.preventDefault(); autoFillDown(); return; }
    const h = hit(e.clientX, e.clientY);
    if (h.zone === 'col') {
      const edge = Math.abs(h.cx - colLeft[h.c + 1]) * zoom < 5 ? h.c : Math.abs(h.cx - colLeft[h.c]) * zoom < 5 && h.c > 0 ? h.c - 1 : -1;
      if (edge >= 0) autofitCols(isFullCol(sel) && edge >= sel.c1 && edge <= sel.c2 ? range(sel.c1, sel.c2) : [edge]);
      return;
    }
    if (h.zone === 'row') { mutate((sh) => { delete sh.rowH[h.r]; }); return; }
    if (h.zone === 'cell') { if (phone) editInBar(); else startEdit(undefined, 'edit'); }
  };
  /** Phones: a second tap on the same cell edits it (not every phone browser sends a double-click for a double tap). */
  const lastTap = useRef(null);
  const onPhoneTap = (e) => {
    if (readOnly || e.target.closest('.sx-editor, .sx-filter-btn, .sx-ac, .sx-mhandle, .sx-obj, .sx-ccard, .sx-dv-btn')) return;
    const h = hit(e.clientX, e.clientY);
    const prev = lastTap.current;
    lastTap.current = h.zone === 'cell' ? { r: h.r, c: h.c, at: Date.now() } : null;
    if (prev && lastTap.current && prev.r === h.r && prev.c === h.c && Date.now() - prev.at < 450) { lastTap.current = null; editInBar(); }
  };
  // Phones: two fingers pinch the grid's zoom (the browser leaves pinches on the grid to the page: see mobile-sheets.css).
  useEffect(() => {
    const el = scroller.current;
    if (!phone || !el) return undefined;
    let pinch = null;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const start = (e) => { if (e.touches.length === 2) { clearTimeout(longPress.current); pinch = { d: dist(e.touches) || 1, z: live.current.zoom }; } };
    const pmove = (e) => {
      if (!pinch || e.touches.length !== 2) return;
      if (e.cancelable) e.preventDefault();
      const z = Math.max(0.5, Math.min(2, Math.round((pinch.z * dist(e.touches)) / pinch.d * 20) / 20));
      if (z !== live.current.zoom) setZoom(z);
    };
    const end = (e) => { if (e.touches.length < 2) pinch = null; };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', pmove, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => { el.removeEventListener('touchstart', start); el.removeEventListener('touchmove', pmove); el.removeEventListener('touchend', end); el.removeEventListener('touchcancel', end); };
  }, [phone, viewMode]);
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
  const spills = engine.hasSpills(si); // UNIQUE / FILTER / SEQUENCE results show in empty cells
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
    const v = raw === '' && !spills ? null : engine.value(si, r, c);
    const cf = s.cf.length ? cfFor(s, engine, si, r, c, cfMemo) : null;
    let d = showFormulas && raw[0] === '=' ? { text: raw, align: 'left' } : display(v, f);
    // A number that doesn't fit its cell shows #### (never a misleading cut-off number), as in Excel.
    // General numbers are rounded (or shown in scientific notation) to fit first, as Excel does.
    if (typeof v === 'number' && !(showFormulas && raw[0] === '=') && !f.wrap && !m) {
      const full = d.prefix ? `${d.prefix} ${d.text}` : d.text;
      if (textWidth(full, f) > w - 5) {
        const general = (!f.nf || f.nf === 'general') && f.dp == null;
        const fit = general ? fitGeneral(v, (t) => textWidth(t, f) <= w - 5) : null;
        d = fit != null ? { ...d, text: fit } : { text: '#'.repeat(Math.max(1, Math.floor((w - 6) / Math.max(4, textWidth('#', f))))), align: 'left' };
      }
    }
    // Only checked colours reach CSS (a cell's formatting comes from files and pastes: never url(…) or "red;…").
    const fill = safeColor(cf?.fill || f.fill);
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
    const ck = key(r, c);
    const link = s.links?.[ck];
    const note = s.notes?.[ck];
    const comment = s.comments?.[ck];
    const spark = s.sparks?.[ck];
    const style = {
      left: colX(c) - bx, top: rowY(r) - by, width: w + spill, height: h,
      fontWeight: f.b || cf?.b ? 700 : undefined, fontStyle: f.i || cf?.i ? 'italic' : undefined,
      textDecoration: f.u || f.s || link ? [(f.u || link) && 'underline', f.s && 'line-through'].filter(Boolean).join(' ') : undefined,
      textDecorationStyle: typeof f.u === 'string' && f.u.startsWith('double') ? 'double' : undefined, // double underline from Excel
      color: safeColor(cf?.color || d.color || f.color) || (link ? '#0563C1' : undefined), // d.color: a format's [Red] etc.
      background: fill || (spill ? 'var(--sx-cell)' : undefined),
      fontFamily: f.font ? FONT_STACK(f.font) : undefined, fontSize: f.size ? `${f.size}pt` : undefined,
      alignItems: f.va === 'top' ? 'flex-start' : f.va === 'middle' ? 'center' : 'flex-end',
      zIndex: spill ? 1 : undefined,
    };
    const ha = f.ha || d.align;
    const bd = f.bd;
    return (
      <div key={`${r}:${c}`} className={`sx-cell ${f.wrap ? 'wrap' : ''} ${fill ? 'filled' : ''} ${m ? 'merged' : ''} ${link ? 'link' : ''}`} style={style} data-r={r} data-c={c}
        title={link ? `${link}\n${t('Ctrl+click to follow the link')}` : undefined}>
        {cf?.bar && <span className="sx-bar" style={{ width: `calc(${cf.bar.pct * 100}% - 4px)`, '--bar': safeColor(cf.bar.color) }} />}
        {d.prefix && !editingHere ? <span className="sx-prefix">{d.prefix}</span> : null}
        {!editingHere && d.text !== '' && (
          <span className="sx-text" style={{ textAlign: ha, paddingLeft: f.indent ? f.indent * 9 + 3 : undefined, paddingRight: filterBtn ? 18 : undefined, transform: f.rot ? `rotate(${-f.rot}deg)` : undefined }}>{d.text}</span>
        )}
        {bd && <span className="sx-bd" style={{ borderTop: BORDER_CSS[bd.t], borderRight: BORDER_CSS[bd.r], borderBottom: BORDER_CSS[bd.b], borderLeft: BORDER_CSS[bd.l] }} />}
        {spark && <span className="sx-spark-wrap"><Sparkline kind={spark.kind} values={sparkValues(engine, s, si, spark.range)} w={w} h={h} /></span>}
        {note && <span className="sx-note-mark" aria-hidden="true" />}
        {engine.fromExcel?.has(`${si}:${r}:${c}`) && <span className="sx-stale-mark" title={t('Calculated by Excel: this formula can’t be calculated here, so it shows the value Excel saved and won’t update when its inputs change.')} />}
        {comment && <span className={`sx-comment-mark ${comment.resolved ? 'resolved' : ''}`} aria-hidden="true" />}
        {filterBtn && !readOnly && (
          <button type="button" className={`sx-filter-btn ${s.filter.hide?.[c]?.length ? 'on' : ''}`} aria-label={t('Filter {col}', { col: colName(c) })}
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
      if (phone) {
        // Phones: round handles on two corners drag the selection out (Fill is in the toolbar's Insert menu).
        out.push(<div key="hs" className="sx-mhandle tl" data-h="tl" style={{ left: rr.left, top: rr.top }} aria-hidden="true" />);
        out.push(<div key="he" className="sx-mhandle br" data-h="br" style={{ left: rr.left + rr.width, top: rr.top + rr.height }} aria-hidden="true" />);
      } else out.push(<div key="fill" className="sx-fill" style={{ left: rr.left + rr.width - 4, top: rr.top + rr.height - 4 }} title={t('Drag to fill')} />);
    }
    if (fp?.fill) out.push(<div key="fp" className="sx-fill-preview" style={rect(fp.fill)} />);
    // Where the others who have this file open are (co-editing), in their colour with their name.
    for (const p of peers) {
      const cu = p.cursor;
      if (!cu || cu.s !== s.id || !(cu.r1 >= 0)) continue;
      const pg = { r1: Math.min(cu.r1, nRows - 1), c1: Math.min(cu.c1, nCols - 1), r2: Math.min(Math.max(cu.r1, cu.r2), nRows - 1), c2: Math.min(Math.max(cu.c1, cu.c2), nCols - 1) };
      out.push(<div key={`peer-${p.conn}`} className={`sx-peer${cu.editing ? ' editing' : ''}`} style={{ ...rect(pg), '--peer': p.color }}><span className="sx-peer-tag">{p.name}</span></div>);
    }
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
    fr.r > 0 && { key: 'top', rows: topRows, cols: visCols, x: hw + frW, y: hh, w: paneW, h: frH, bx: frW + sx, by: offY },
    fr.c > 0 && { key: 'left', rows: visRows, cols: leftCols, x: hw, y: hh + frH, w: frW, h: paneH, bx: offX, by: frH + sy },
    fr.r > 0 && fr.c > 0 && { key: 'corner', rows: topRows, cols: leftCols, x: hw, y: hh, w: frW, h: frH, bx: offX, by: offY },
  ].filter(Boolean);

  const paneOf = (r, c) => panes.find((p) => (r < fr.r ? p.key === 'top' || p.key === 'corner' : p.key === 'main' || p.key === 'left') && (c < fr.c ? p.key === 'left' || p.key === 'corner' : p.key === 'main' || p.key === 'top')) || panes[0];
  const selCols = (c) => c >= sel.c1 && c <= sel.c2;
  const selRows = (r) => r >= sel.r1 && r <= sel.r2;

  const colHeaders = (cols, bx, x, w) => (
    <div className="sx-colhead" style={{ left: x, width: w, top: olH, height: hh - olH }}>
      {range(cols[0], cols[1]).map((c) => (hiddenC.has(c) ? null : (
        <div key={c} className={`sx-hcell ${selCols(c) ? (isFullCol(sel) ? 'full' : 'on') : ''}`} style={{ left: colX(c) - bx, width: colW(c) }}>{colName(c)}</div>
      )))}
    </div>
  );
  const rowHeaders = (rows, by, y, h) => (
    <div className="sx-rowhead" style={{ top: y, height: h, left: olW, width: hw - olW }}>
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
        <textarea ref={cellInput} className="sx-editor" value={edit.text} spellCheck={false} aria-label={t('Edit cell {cell}', { cell: cellName(edit.r, edit.c) })}
          style={{ left, top, minWidth: w + 1, minHeight: h + 1, maxWidth: Math.max(w + 1, vw - left - 4), fontWeight: f.b ? 700 : undefined, fontStyle: f.i ? 'italic' : undefined, fontFamily: f.font ? FONT_STACK(f.font) : undefined, fontSize: f.size ? `${f.size}pt` : undefined, color: safeColor(f.color), background: safeColor(f.fill), textAlign: f.ha }}
          onChange={(e) => { pointRef.current = null; setAcIdx(0); setEdit({ ...edit, text: e.target.value }); }}
          onKeyDown={(e) => onEditKey(e)} onMouseDown={(e) => e.stopPropagation()} />
        {acList.length > 0 && (
          <div className="sx-ac" style={{ left, top: top + h + 2 }} role="listbox" aria-label={t('Functions')}>
            {acList.map((n, i) => (
              <button key={n} type="button" role="option" aria-selected={i === acIdx} className={i === acIdx ? 'on' : ''} onMouseDown={(e) => { e.preventDefault(); acceptAc(n); }}>
                <FunctionSquare size={13} /> {n}
              </button>
            ))}
            <div className="sx-ac-hint">{t('Tab to insert')}</div>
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
  // What screen readers announce after the selection settles (see the live region by the status bar).
  const announceId = `sx-live-${useId().replace(/:/g, '')}`;
  const [announce, setAnnounce] = useState('');
  useEffect(() => {
    if (edit) return undefined;
    const timer = setTimeout(() => {
      const one = sel.r1 === sel.r2 && sel.c1 === sel.c2;
      // (What the cell shows, so a cell a spill fills is read with its value, not as blank.)
      const shown = textOf(engine, s, si, act.r, act.c);
      const cell = `${cellName(act.r, act.c)}${shown !== '' ? `, ${shown}` : `, ${t('blank')}`}`;
      const sum = !one && stats ? (stats.nums ? t('{range} selected. Count {count}, Sum {sum}, Average {avg}', { range: rangeName(sel), count: stats.count, sum: fmtStat(stats.sum), avg: fmtStat(stats.avg) }) : t('{range} selected. Count {count}', { range: rangeName(sel), count: stats.count })) : '';
      setAnnounce(one ? cell : `${sum}. ${cell}`);
    }, 350);
    return () => clearTimeout(timer);
  }, [act.r, act.c, sel, stats, si, ver, !!edit]); // eslint-disable-line react-hooks/exhaustive-deps
  const fmtStat = (n) => display(n, af.nf && !['text', 'general'].includes(af.nf) ? af : { nf: 'general' }).text || formatNum(n);
  const formatNum = (n) => String(Number(n.toPrecision(12)));

  /* ----- Values shown in the formula bar ----- */
  // Format Cells → Protection → Hidden: the formula isn't shown while the sheet is protected.
  const barText = edit ? edit.text : s.protect && af.hideFx ? '' : editText(getRaw(s, act.r, act.c), af);
  // Like Excel, the Name Box shows the active cell (while dragging, the size of the selection).
  const nameBoxText = drag.current?.type === 'cells' && (sel.r1 !== sel.r2 || sel.c1 !== sel.c2) ? t('{rows}R x {cols}C', { rows: sel.r2 - sel.r1 + 1, cols: sel.c2 - sel.c1 + 1 }) : cellName(act.r, act.c);
  const [nameDraft, setNameDraft] = useState(null);
  const goName = (text) => {
    const txt = text.trim();
    const sheetRef = /^(.+)!(.+)$/.exec(txt);
    let target = txt; let sheetIdx = si;
    if (sheetRef) { sheetIdx = book.sheets.findIndex((x) => x.name.toUpperCase() === sheetRef[1].replace(/^'|'$/g, '').toUpperCase()); target = sheetRef[2]; }
    const g = parseRangeName(target);
    if (!g || sheetIdx < 0) { toast(t('Reference isn’t valid.'), { type: 'warning' }); return; }
    if (sheetIdx !== si) switchSheet(sheetIdx);
    setTimeout(() => select({ r: g.r1, c: g.c1 }, { r: g.r2, c: g.c2 }), 0);
    focusGrid();
  };

  const nf = NUMBER_FORMATS.find((x) => x.key === (af.nf === 'comma' ? 'number' : af.nf || 'general')) || NUMBER_FORMATS[0];
  const actVal = engine.value(si, act.r, act.c);
  const P = { menu, setMenu };
  const ha = af.ha || (typeof actVal === 'number' ? 'right' : 'left');

  /* ----- Floating objects: charts, pictures, shapes, icons, text boxes, WordArt ----- */
  const objects = s.objects || [];
  /** An object's group (Page Layout → Group): all its members, or just itself. */
  const groupOf = (id) => { const o = objects.find((x) => x.id === id); return o?.group ? objects.filter((x) => x.group === o.group).map((x) => x.id) : [id]; };
  const newId =() => `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const textual = (o) => o.type === 'text' || o.type === 'wordart' || (o.type === 'shape' && !SHAPES.find((x) => x.id === o.shape)?.line);
  /** Where a new object goes: by the active cell, or the top-left of the visible sheet if that's off screen. */
  const spot = () => {
    const x = colLeft[act.c]; const y = rowTop[act.r];
    const inView = x >= frW + sx && x < frW + sx + paneW - 40 && y >= frH + sy && y < frH + sy + paneH - 40;
    return inView ? { x: x + 8, y: y + 8 } : { x: frW + sx + 40, y: frH + sy + 30 };
  };
  /** Add an object and select it; `edit` opens its text for typing (focusing the grid would steal the caret). */
  const addObject = (o, { edit: typeNow = false } = {}) => {
    if (readOnly) return null;
    setMenu(null);
    const obj = { id: newId(), ...spot(), ...o };
    mutate((sh) => { sh.objects = [...(sh.objects || []), obj]; });
    setSelObj(obj.id);
    if (o.x != null) setTimeout(() => revealObject(obj), 0);
    if (typeNow) { setEditObj(obj.id); setObjText(obj.text || ''); } else focusGrid();
    return obj;
  };
  const updateObject = (id, patch) => mutate((sh) => { sh.objects = (sh.objects || []).map((o) => (o.id === id ? { ...o, ...patch } : o)); });
  const deleteObjects = (ids) => { mutate((sh) => { sh.objects = (sh.objects || []).filter((o) => !ids.includes(o.id)); }); setSelIds([]); setEditObj(null); focusGrid(); };
  const startObjText = (o) => { setSelObj(o.id); setEditObj(o.id); setObjText(o.text || ''); };
  const finishObjText = () => {
    const id = editObj;
    if (!id) return;
    setEditObj(null);
    const o = objects.find((x) => x.id === id);
    if (o && (o.text || '') !== objText) updateObject(id, { text: objText });
    focusGrid();
  };
  /** Move ('move') or resize (by handle) an object with the mouse; the change is saved on release. */
  const objDown = (e, o, mode) => {
    if (drawTool !== null && e.button === 0) return; // drawing goes over objects; the sheet handles it
    if (readOnly) return;
    e.stopPropagation();
    if (edit) commitEdit();
    setCtxMenu(null); setNoteHover(null);
    const group = groupOf(o.id); // clicking a grouped object takes its whole group
    if (e.button === 2) {
      e.preventDefault();
      if (!selIds.includes(o.id)) setSelIds([...group.filter((x) => x !== o.id), o.id]);
      setCtxSearch('');
      setCtxMenu({ x: e.clientX, y: e.clientY, zone: 'obj', id: o.id, at: Date.now() });
      return;
    }
    if (e.button !== 0) return;
    if (editObj === o.id && mode === 'move') return; // clicks inside the text being edited
    e.preventDefault();
    if (editObj && editObj !== o.id) finishObjText();
    // Shift / Ctrl+click adds the object (or its group) to the selection, or takes it out again.
    if ((e.shiftKey || e.ctrlKey || e.metaKey) && mode === 'move') {
      setSelIds((cur) => (group.every((x) => cur.includes(x)) ? cur.filter((x) => !group.includes(x)) : [...cur.filter((x) => !group.includes(x)), ...group.filter((x) => x !== o.id), o.id]));
      focusGrid();
      return;
    }
    // Dragging one of several selected objects moves them all; resizing works on the one grabbed.
    const moving = mode === 'move' && selIds.includes(o.id) ? selIds : mode === 'move' ? group : [o.id];
    setSelIds([...moving.filter((x) => x !== o.id), o.id]);
    const others = objects.filter((x) => moving.includes(x.id) && x.id !== o.id);
    const x0 = e.clientX; const y0 = e.clientY;
    const keepRatio = (o.type === 'image' || o.type === 'icon') && mode.length === 2;
    let next = null;
    let shift = null;
    const onMove = (ev) => {
      const dx = (ev.clientX - x0) / zoom; const dy = (ev.clientY - y0) / zoom;
      if (!next && Math.abs(dx) + Math.abs(dy) < 3) return;
      let { x, y, w, h } = o;
      if (mode === 'move') {
        // Keep the whole selection on the sheet.
        const minX = Math.min(o.x, ...others.map((q) => q.x)); const minY = Math.min(o.y, ...others.map((q) => q.y));
        x = o.x + Math.max(-minX, dx); y = o.y + Math.max(-minY, dy);
      } else {
        if (mode.includes('e')) w = o.w + dx;
        if (mode.includes('s')) h = o.h + dy;
        if (mode.includes('w')) { w = o.w - dx; x = o.x + dx; }
        if (mode.includes('n')) { h = o.h - dy; y = o.y + dy; }
        if (keepRatio || (ev.shiftKey && mode.length === 2)) {
          const k = Math.max(w / o.w, h / o.h);
          w = o.w * k; h = o.h * k;
          if (mode.includes('w')) x = o.x + o.w - w;
          if (mode.includes('n')) y = o.y + o.h - h;
        }
        w = Math.max(16, w); h = Math.max(16, h);
        x = Math.max(0, x); y = Math.max(0, y);
      }
      // Page Layout → Align → Snap to Grid: edges land on cell boundaries.
      if (snapGrid) {
        if (mode === 'move') { x = snapX(x); y = snapY(y); } else {
          if (mode.includes('e')) w = Math.max(16, snapX(x + w) - x);
          if (mode.includes('s')) h = Math.max(16, snapY(y + h) - y);
          if (mode.includes('w')) { const nx = snapX(x); w = Math.max(16, w + x - nx); x = nx; }
          if (mode.includes('n')) { const ny = snapY(y); h = Math.max(16, h + y - ny); y = ny; }
        }
      }
      next = { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
      shift = { dx: next.x - o.x, dy: next.y - o.y };
      const pv = { [o.id]: next };
      for (const q of others) pv[q.id] = { x: q.x + shift.dx, y: q.y + shift.dy, w: q.w, h: q.h };
      setObjPreview(pv);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      setObjPreview(null);
      if (next) {
        mutate((sh) => {
          sh.objects = (sh.objects || []).map((q) => (q.id === o.id ? { ...q, ...next }
            : others.some((x) => x.id === q.id) ? { ...q, x: q.x + shift.dx, y: q.y + shift.dy } : q));
        });
      }
      focusGrid();
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    focusGrid();
  };

  /** Range for charts and PivotTables: the selection, or the block of data around the active cell. */
  const dataRange = () => (sel.r1 === sel.r2 && sel.c1 === sel.c2 ? currentRegion(s, act.r, act.c) : clampRange(s, sel));
  const insertChart = (kind) => {
    setMenu(null);
    const g = dataRange();
    const data = chartData(engine, s, si, g);
    if (!data.series.some((x) => x.values.some((v) => v != null))) { toast(t('Select cells with numbers (and their labels), then insert a chart.'), { type: 'warning' }); return; }
    const k = kind === 'recommended' ? recommendKind(data) : kind;
    // Like Excel, the chart goes beside its data (to the right of it), not on top of it.
    addObject({ type: 'chart', kind: k, range: g, title: data.series.length === 1 ? data.series[0].name : t('Chart Title'), w: 480, h: 290, x: (colLeft[g.c2 + 1] ?? colLeft[colLeft.length - 1]) + 24, y: rowTop[g.r1] ?? 0 });
  };
  const onPicture = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const img = await readImageFile(file);
      const k = Math.min(1, 360 / img.w, 280 / img.h);
      addObject({ type: 'image', src: img.src, alt: file.name.replace(/\.[^.]+$/, ''), w: Math.round(img.w * k), h: Math.round(img.h * k) });
    } catch (err) { toast(err.message, { type: 'error' }); }
  };
  const insertShape = (id) => { const sh = SHAPES.find((x) => x.id === id); addObject({ type: 'shape', shape: id, fill: theme.colors[0], text: '', w: sh?.line ? 160 : 140, h: sh?.line ? 70 : 100 }); };
  const insertIcon = (name) => addObject({ type: 'icon', icon: name, fill: theme.colors[0], w: 72, h: 72 });
  const insertTextBox = () => addObject({ type: 'text', text: '', w: 220, h: 80 }, { edit: true });
  const insertWordArt = () => addObject({ type: 'wordart', text: t('Your text here'), size: 36, b: true, w: 420, h: 90 }, { edit: true });

  /* ----- Links, comments, sparklines, PivotTable, symbols, Format Cells ----- */
  const openLink = (r, c) => {
    const url = s.links?.[key(r, c)];
    if (!url || !/^(https?:|mailto:)/i.test(url)) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  };
  /** Only web and email links are stored, so a cell can't run script when followed. */
  const cleanUrl = (raw) => {
    const t = raw.trim();
    if (!t) return '';
    if (/^(https?:|mailto:)/i.test(t)) return t;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(t)) return `mailto:${t}`;
    if (/^[a-z][a-z0-9+.-]*:/i.test(t)) return null; // javascript:, data:, file: …
    return `https://${t}`;
  };
  const linkDialog = () => {
    setMenu(null); setCtxMenu(null);
    const ck = key(act.r, act.c);
    setDialog({
      title: s.links?.[ck] ? t('Edit Hyperlink') : t('Insert Hyperlink'),
      fields: [
        { name: 'url', label: t('Address (web page or email)'), value: s.links?.[ck] || '' },
        { name: 'text', label: t('Text to display'), value: textOf(engine, s, si, act.r, act.c) },
      ],
      okLabel: t('Insert'),
      onOk: ({ url, text }) => {
        const u = cleanUrl(url);
        if (u === null) { toast(t('Use a web address (https://…) or an email address.'), { type: 'warning' }); return; }
        mutate((sh) => {
          if (!sh.links) sh.links = {};
          if (u) sh.links[ck] = u; else delete sh.links[ck];
          const shown = text.trim() || (u ? u.replace(/^mailto:/i, '') : '');
          if (shown && shown !== textOf(engine, s, si, act.r, act.c)) writeCell(sh, act.r, act.c, shown);
        });
        setDialog(null); focusGrid();
      },
    });
  };
  const removeLink = () => { setCtxMenu(null); mutate((sh) => { for (const k of Object.keys(sh.links || {})) { const [r, c] = k.split(',').map(Number); if (r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2) delete sh.links[k]; } }); };
  const noteDialog = () => { setMenu(null); setCtxMenu(null); setXd({ type: 'note', r: act.r, c: act.c }); };
  const saveNote = (r, c, text) => {
    mutate((sh) => { if (!sh.notes) sh.notes = {}; if (text) sh.notes[key(r, c)] = text; else delete sh.notes[key(r, c)]; });
    setXd(null); focusGrid();
  };
  const sparkDialog = (kind) => {
    setMenu(null);
    const multi = sel.r1 !== sel.r2 || sel.c1 !== sel.c2;
    const g = multi ? clampRange(s, sel) : null;
    const loc = g ? (g.r1 === g.r2 ? cellName(g.r1, g.c2 + 1) : `${cellName(g.r1, g.c2 + 1)}:${cellName(g.r2, g.c2 + 1)}`) : cellName(act.r, act.c);
    setDialog({
      title: t('Create {kind} Sparklines', { kind: t(SPARK_KINDS[kind]) }),
      fields: [{ name: 'data', label: t('Data Range'), value: g ? rangeName(g) : '' }, { name: 'loc', label: t('Location Range'), value: loc }],
      okLabel: t('Create'),
      onOk: ({ data, loc: l }) => {
        const dg = parseRangeName(data.trim()); const lg = parseRangeName(l.trim());
        if (!dg || !lg) { toast(t('Enter ranges like B2:G2 and H2.'), { type: 'warning' }); return; }
        const vertical = lg.c1 === lg.c2; const horizontal = lg.r1 === lg.r2;
        if (!vertical && !horizontal) { toast(t('The location must be a single row or column of cells.'), { type: 'warning' }); return; }
        const n = vertical ? lg.r2 - lg.r1 + 1 : lg.c2 - lg.c1 + 1;
        const rows = dg.r2 - dg.r1 + 1; const cols = dg.c2 - dg.c1 + 1;
        const byRow = n === 1 ? null : vertical && rows === n ? 'row' : horizontal && cols === n ? 'col' : undefined;
        if (byRow === undefined) { toast(t('The location needs one cell for each row (or column) of data.'), { type: 'warning' }); return; }
        mutate((sh) => {
          if (!sh.sparks) sh.sparks = {};
          for (let i = 0; i < n; i++) {
            const r = vertical ? lg.r1 + i : lg.r1; const c = vertical ? lg.c1 : lg.c1 + i;
            const range = byRow === 'row' ? { r1: dg.r1 + i, r2: dg.r1 + i, c1: dg.c1, c2: dg.c2 } : byRow === 'col' ? { r1: dg.r1, r2: dg.r2, c1: dg.c1 + i, c2: dg.c1 + i } : dg;
            sh.sparks[key(r, c)] = { kind, range };
          }
        });
        setDialog(null); focusGrid();
      },
    });
  };
  const clearSparks = () => { setCtxMenu(null); mutate((sh) => { for (const k of Object.keys(sh.sparks || {})) { const [r, c] = k.split(',').map(Number); if (r >= sel.r1 && r <= sel.r2 && c >= sel.c1 && c <= sel.c2) delete sh.sparks[k]; } }); };
  const openPivot = () => {
    setMenu(null);
    const g = dataRange();
    if (g.r2 <= g.r1) { toast(t('Select a table or range with a header row and data, then try again.'), { type: 'warning' }); return; }
    const headers = [];
    for (let c = g.c1; c <= g.c2 && headers.length < 60; c++) headers.push({ c, name: textOf(engine, s, si, g.r1, c) || t('Column {letter}', { letter: colName(c) }), numeric: typeof engine.value(si, g.r1 + 1, c) === 'number' });
    setXd({ type: 'pivot', g, headers });
  };
  const makePivot = ({ rowCol, valCol, agg }) => {
    const rows = pivotRows(s, engine, si, xd.g, rowCol, valCol, agg, t);
    const at = si + 1;
    mutate((_, b) => {
      const sh = newSheet(freshSheetName(b, 'PivotTable'), [...rows]);
      const last = rows.length - 1;
      patchFmt(sh, { r1: 0, c1: 0, r2: 0, c2: 1 }, { b: true, fill: '#DDEBF7', bd: { b: 'thin' } });
      patchFmt(sh, { r1: last, c1: 0, r2: last, c2: 1 }, { b: true, fill: '#DDEBF7', bd: { t: 'thin' } });
      // The values keep the source column's number format (prices keep their cents), else General.
      if (rows.valueFmt) patchFmt(sh, { r1: 1, c1: 1, r2: last, c2: 1 }, rows.valueFmt);
      sh.colW = { 0: 170, 1: 150 };
      b.sheets.splice(at, 0, sh);
    });
    setXd(null);
    switchSheet(at);
    toast(t('PivotTable created on a new sheet'), { type: 'success' });
  };
  const insertSymbol = (ch) => {
    if (edit) { setEdit((x) => x && { ...x, text: x.text + ch }); return; }
    mutate((sh) => writeCell(sh, act.r, act.c, getRaw(sh, act.r, act.c) + ch));
  };
  const headerFooter = () => {
    setMenu(null);
    setDialog({
      title: t('Header & Footer'),
      fields: [{ name: 'header', label: t('Header (top of each printed page)'), value: s.print?.header || '' }, { name: 'footer', label: t('Footer (bottom of each printed page)'), value: s.print?.footer || '' }],
      onOk: ({ header, footer }) => { mutate((sh) => { sh.print = { ...(sh.print || {}), header: header.trim() || undefined, footer: footer.trim() || undefined }; }); setDialog(null); focusGrid(); toast(t('Shown when you print this sheet (Ctrl+P)'), { type: 'info' }); },
    });
  };
  const openFormat = (tab = 'number') => { setMenu(null); setCtxMenu(null); if (!readOnly) setXd({ type: 'format', tab }); };
  const applyFormatCells = ({ patch, border }) => {
    mutate((sh) => {
      if (Object.keys(patch).length) patchFmt(sh, sel, patch);
      if (border) bordersOn(sh, border.kind, border.style);
      if (patch.nf) widenFor(sh, sel);
    });
    setXd(null); focusGrid();
  };
  const cellDialog = (what) => {
    setCtxMenu(null);
    setDialog({
      title: what === 'insert' ? t('Insert') : t('Delete'),
      fields: [{ name: 'axis', label: what === 'insert' ? t('Insert') : t('Delete'), value: 'row', options: [['row', t('Entire row')], ['col', t('Entire column')]] }],
      onOk: ({ axis }) => { setDialog(null); if (what === 'insert') insertAxis(axis); else deleteAxis(axis); focusGrid(); },
    });
  };
  /** Comments show on hover, like Excel's red-triangle notes. */
  const onViewMove = (e) => {
    if (drag.current || e.buttons) return;
    const h = hit(e.clientX, e.clientY);
    const has = h.zone === 'cell' && s.notes?.[key(h.r, h.c)];
    if (has) { if (!noteHover || noteHover.r !== h.r || noteHover.c !== h.c) setNoteHover({ r: h.r, c: h.c }); } else if (noteHover) setNoteHover(null);
    const hc = h.zone === 'cell' && s.comments?.[key(h.r, h.c)];
    if (hc) { if (!cHover || cHover.r !== h.r || cHover.c !== h.c) setCHover({ r: h.r, c: h.c }); } else if (cHover) setCHover(null);
  };

  /* ----- Draw: ink ----- */
  const ink = s.ink || [];
  const activePen = pens.find((p) => p.id === drawTool) || null;
  const pickTool = (t) => { setMenu(null); setDrawTool(t); setInkSel([]); setSelObj(null); if (edit) commitEdit(); focusGrid(); };
  /** Mouse down on the sheet while a Draw tool is active: draw, erase, or lasso / move ink. */
  const inkDown = (e, h) => {
    e.preventDefault();
    if (edit) commitEdit();
    setSelObj(null);
    const at = (ev) => { const p = hit(ev.clientX, ev.clientY); return [Math.round(p.cx * 10) / 10, Math.round(p.cy * 10) / 10]; };
    const start = [h.cx, h.cy];
    const t0 = Date.now();
    const listen = (onMove, onUp) => {
      const up = () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', up); onUp(); focusGrid(); };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', up);
    };
    if (drawTool === 'eraser') {
      const gone = new Set();
      const r = 6 / zoom;
      const rub = (x, y) => { for (const st of ink) if (!gone.has(st.id) && strokeHit(st, x, y, r)) gone.add(st.id); setInkErase(new Set(gone)); };
      rub(...start);
      listen((ev) => rub(...at(ev)), () => {
        setInkErase(null);
        if (gone.size) mutate((sh) => { sh.ink = (sh.ink || []).filter((st) => !gone.has(st.id)); });
      });
      return;
    }
    if (drawTool === 'lasso') {
      const selBox = inkSel.length ? inkBox(ink.filter((st) => inkSel.includes(st.id)).flatMap((st) => st.points)) : null;
      if (selBox && start[0] >= selBox.x1 - 6 && start[0] <= selBox.x2 + 6 && start[1] >= selBox.y1 - 6 && start[1] <= selBox.y2 + 6) {
        // Drag the selected strokes.
        let off = null;
        listen((ev) => { const [x, y] = at(ev); off = { dx: x - start[0], dy: y - start[1] }; setInkMove(off); }, () => {
          setInkMove(null);
          if (off && (off.dx || off.dy)) mutate((sh) => { sh.ink = (sh.ink || []).map((st) => (inkSel.includes(st.id) ? { ...st, points: st.points.map(([x, y, t]) => [x + off.dx, y + off.dy, t]) } : st)); });
        });
        return;
      }
      const poly = [start];
      setInkSel([]);
      setLiveInk({ lasso: poly });
      listen((ev) => { poly.push(at(ev)); setLiveInk({ lasso: [...poly] }); }, () => { setLiveInk(null); setInkSel(lassoPick(ink, poly)); });
      return;
    }
    if (!activePen) return;
    const pts = [[...start, 0]];
    const stroke = { kind: activePen.kind, color: activePen.color, size: activePen.size, points: pts };
    setInkSel([]);
    setLiveInk(stroke);
    listen((ev) => {
      const [x, y] = at(ev);
      const last = pts[pts.length - 1];
      if (Math.hypot(x - last[0], y - last[1]) < 1.2 / zoom) return;
      pts.push([x, y, Date.now() - t0]);
      setLiveInk({ ...stroke, points: [...pts] });
    }, () => {
      setLiveInk(null);
      const shape = inkToShape && activePen.kind !== 'highlighter' ? recognizeShape(pts) : null;
      if (shape) {
        const { shape: id, x, y, w: sw, h: shh } = shape;
        mutate((sh) => { sh.objects = [...(sh.objects || []), { id: newId(), type: 'shape', shape: id, x: Math.round(x), y: Math.round(y), w: Math.round(sw), h: Math.round(shh), fill: 'none', stroke: activePen.color, strokeW: Math.max(1.5, activePen.size), text: '' }]; });
        return;
      }
      mutate((sh) => { sh.ink = [...(sh.ink || []), { id: newId(), ...stroke, points: pts }]; });
    });
  };
  const deleteInk = (ids) => { mutate((sh) => { sh.ink = (sh.ink || []).filter((st) => !ids.includes(st.id)); }); setInkSel([]); };
  /** Ink Replay: redraw the sheet's strokes in the order they were made (click anywhere to stop). */
  const replayRef = useRef(0);
  const startReplay = () => {
    setMenu(null);
    const n = ink.reduce((a, st) => a + st.points.length, 0);
    if (!n) return;
    const dur = Math.max(1500, Math.min(10000, n * 8));
    const t0 = performance.now();
    cancelAnimationFrame(replayRef.current);
    const tick = (now) => {
      const p = Math.min(1, (now - t0) / dur);
      setReplay(p);
      if (p < 1) replayRef.current = requestAnimationFrame(tick); else setTimeout(() => setReplay(null), 400);
    };
    replayRef.current = requestAnimationFrame(tick);
  };
  const stopReplay = () => { cancelAnimationFrame(replayRef.current); setReplay(null); };
  useEffect(() => () => cancelAnimationFrame(replayRef.current), []);
  const inkHelp = () => {
    setMenu(null);
    setDialog({
      title: t('Ink Help'), fields: [], okLabel: t('Got it'), onOk: () => { setDialog(null); focusGrid(); },
      children: (
        <ul className="sx-help-list">
          <li><strong>{t('Pens, pencil, highlighter:')}</strong> {t('pick one and draw on the sheet. Click the selected pen again to change its thickness and colour.')}</li>
          <li><strong>{t('Add:')}</strong> {t('make your own pen, pencil or highlighter. Your pens are remembered in this browser.')}</li>
          <li><strong>{t('Eraser:')}</strong> {t('drag over strokes to remove them.')}</li>
          <li><strong>{t('Lasso Select:')}</strong> {t('circle strokes, then drag them to move or press Delete.')}</li>
          <li><strong>{t('Ink to Shape:')}</strong> {t('while it’s on, a rough circle, rectangle, triangle or straight line becomes a clean shape.')}</li>
          <li><strong>{t('Ink Replay:')}</strong> {t('watch your drawing redraw stroke by stroke.')}</li>
          <li><strong>{t('Select')}</strong> {t('(or Esc) goes back to working with cells. Ctrl+Z undoes ink like anything else.')}</li>
        </ul>
      ),
    });
  };
  const addPen = (kind) => {
    const pen = { id: `p-${Date.now().toString(36)}`, kind, color: kind === 'highlighter' ? '#00FF7F' : kind === 'pencil' ? '#404040' : '#7030A0', size: kind === 'highlighter' ? 14 : 2, custom: true };
    setPens([...pens, pen]);
    pickTool(pen.id);
  };
  const updatePen = (id, patch) => setPens(pens.map((p) => (p.id === id ? { ...p, ...patch } : p)));

  /* ----- Formulas tab ----- */
  // Recently Used functions are a per-viewer convenience, kept in this browser.
  const [recentFns, setRecentFns] = useState(() => { try { const v = JSON.parse(localStorage.getItem('sx-recent-fns')); return Array.isArray(v) ? v.filter((n) => FUNCTION_NAMES.includes(n)).slice(0, 10) : []; } catch { return []; } });
  const noteRecent = (fn) => setRecentFns((cur) => {
    const next = [fn, ...cur.filter((x) => x !== fn)].slice(0, 10);
    try { localStorage.setItem('sx-recent-fns', JSON.stringify(next)); } catch { /* storage blocked */ }
    return next;
  });
  const sumWith = (fn) => { setMenu(null); noteRecent(fn); autoSum(fn); };

  // Defined names
  const names = book.names || {};
  const qSheet = (n) => (/^[A-Za-z_][\w.]*$/.test(n) ? n : `'${n.replace(/'/g, "''")}'`);
  const absRef = (g) => { const a = `$${colName(g.c1)}$${g.r1 + 1}`; return g.r1 === g.r2 && g.c1 === g.c2 ? a : `${a}:$${colName(g.c2)}$${g.r2 + 1}`; };
  const qualified = (g) => `${qSheet(s.name)}!${absRef(g)}`;
  const toName = (text) => {
    let n = String(text || '').trim().replace(/[^A-Za-z0-9_.]+/g, '_').replace(/^_+|_+$/g, '');
    if (!n) return '';
    if (/^[0-9.]/.test(n)) n = `_${n}`;
    if (/^[A-Za-z]{1,3}\d{1,7}$/.test(n) || /^(TRUE|FALSE|R|C)$/i.test(n)) n = `${n}_`;
    return n.slice(0, 255);
  };
  const saveName = (data, oldKey) => {
    mutate((_, b) => { const n = { ...(b.names || {}) }; if (oldKey) delete n[oldKey]; n[scopedNameKey(data.name, data.sheet)] = data; b.names = n; });
  };
  const deleteName = (k) => mutate((_, b) => { const n = { ...(b.names || {}) }; delete n[k]; b.names = n; });
  const nameValue = (k) => { const d = names[k]; try { return d ? engine.eval({ t: 'name', v: String(d.name).toUpperCase(), sheet: d.sheet }, si) : null; } catch { return null; } };
  const defineName = (back) => {
    setMenu(null);
    const g = sel.r1 === sel.r2 && sel.c1 === sel.c2 ? { r1: act.r, c1: act.c, r2: act.r, c2: act.c } : clampRange(s, sel);
    // Suggest the label to the left of, or above, the selection.
    const left = g.c1 > 0 ? textOf(engine, s, si, g.r1, g.c1 - 1) : '';
    const above = g.r1 > 0 ? textOf(engine, s, si, g.r1 - 1, g.c1) : '';
    const label = [left, above].find((t) => t && Number.isNaN(Number(t))) || '';
    setXd({ type: 'defineName', initial: { name: toName(label), ref: qualified(g) }, back });
  };
  const insertName = (n) => {
    setMenu(null);
    if (edit) { setEdit((x) => x && { ...x, text: `${x.text}${n}` }); setTimeout(() => (edit.bar ? barInput : cellInput).current?.focus(), 0); return; }
    startEdit(`=${n}`, 'edit');
  };
  const createNames = ({ top, left, bottom, right }) => {
    const g = clampRange(s, sel);
    const made = [];
    const r1 = g.r1 + (top ? 1 : 0); const r2 = g.r2 - (bottom ? 1 : 0); const c1 = g.c1 + (left ? 1 : 0); const c2 = g.c2 - (right ? 1 : 0);
    const add = (label, rg) => { const n = toName(label); if (n && rg.r2 >= rg.r1 && rg.c2 >= rg.c1) made.push({ name: n, ref: qualified(rg) }); };
    if (top) for (let c = c1; c <= c2; c++) add(textOf(engine, s, si, g.r1, c), { r1, r2, c1: c, c2: c });
    if (bottom) for (let c = c1; c <= c2; c++) add(textOf(engine, s, si, g.r2, c), { r1, r2, c1: c, c2: c });
    if (left) for (let r = r1; r <= r2; r++) add(textOf(engine, s, si, r, g.c1), { r1: r, r2: r, c1, c2 });
    if (right) for (let r = r1; r <= r2; r++) add(textOf(engine, s, si, r, g.c2), { r1: r, r2: r, c1, c2 });
    setXd(null);
    if (!made.length) { toast(t('No labels found to use as names. Select a range that includes its labels.'), { type: 'warning' }); focusGrid(); return; }
    mutate((_, b) => { const n = { ...(b.names || {}) }; for (const m of made) n[m.name.toUpperCase()] = m; b.names = n; });
    toast(t('{n, plural, one {# name created: {names}} other {# names created: {names}}}', { n: made.length, names: `${made.slice(0, 4).map((m) => m.name).join(', ')}${made.length > 4 ? ', …' : ''}` }), { type: 'success' });
    focusGrid();
  };
  const openCreateNames = () => {
    setMenu(null);
    const g = clampRange(s, sel);
    if (g.r1 === g.r2 && g.c1 === g.c2) { toast(t('Select a range that includes its row or column labels first.'), { type: 'info' }); return; }
    const isText = (r, c) => { const v = engine.value(si, r, c); return typeof v === 'string' && v !== ''; };
    let topText = 0; for (let c = g.c1 + 1; c <= g.c2; c++) if (isText(g.r1, c)) topText++;
    let leftText = 0; for (let r = g.r1 + 1; r <= g.r2; r++) if (isText(r, g.c1)) leftText++;
    setXd({ type: 'createNames', initial: { top: topText > 0 && topText >= (g.c2 - g.c1) / 2, left: leftText > 0 && leftText >= (g.r2 - g.r1) / 2 } });
  };

  // Formula auditing: tracer arrows { kind: 'prec' | 'dep' | 'err', from: { si, r1, c1, r2, c2 }, to: { si, r, c } }
  const [arrows, setArrows] = useState([]);
  useEffect(() => { setArrows([]); }, [ver]); // like Excel, editing the sheet removes tracer arrows
  const rawAt = (a, r, c) => book.sheets[a]?.data[r]?.[c] ?? '';
  const isFormula = (raw) => typeof raw === 'string' && raw.length > 1 && raw[0] === '=';
  const tracePrecedents = (cell = { si, r: act.r, c: act.c }, kind = 'prec') => {
    setMenu(null);
    const mine = arrows.filter((a) => a.kind === kind);
    const tracedKeys = new Set(mine.map((a) => `${a.to.si}:${a.to.r}:${a.to.c}`));
    let targets = [cell];
    if (tracedKeys.has(`${cell.si}:${cell.r}:${cell.c}`)) {
      // Clicking again traces the next level: the formulas inside the precedents already shown.
      targets = [];
      for (const a of mine) {
        if (a.from.si < 0) continue;
        for (let r = a.from.r1; r <= Math.min(a.from.r2, a.from.r1 + 200); r++) for (let c = a.from.c1; c <= Math.min(a.from.c2, a.from.c1 + 50); c++) {
          if (isFormula(rawAt(a.from.si, r, c)) && !tracedKeys.has(`${a.from.si}:${r}:${c}`)) targets.push({ si: a.from.si, r, c });
        }
      }
    }
    const add = [];
    for (const t of targets) for (const g of formulaRefs(book, t.si, rawAt(t.si, t.r, t.c))) add.push({ kind, from: g, to: t });
    if (!add.length) {
      toast(isFormula(rawAt(cell.si, cell.r, cell.c)) ? t('There are no more precedents to trace.') : t('The active cell doesn’t contain a formula that refers to other cells.'), { type: 'info' });
      return;
    }
    setArrows((cur) => [...cur, ...add]);
    focusGrid();
  };
  const traceDependents = () => {
    setMenu(null);
    const mine = arrows.filter((a) => a.kind === 'dep');
    const tracedFrom = new Set(mine.map((a) => `${a.from.si}:${a.from.r1}:${a.from.c1}`));
    const start = { si, r: act.r, c: act.c };
    const sources = tracedFrom.has(`${si}:${act.r}:${act.c}`) ? mine.map((a) => a.to).filter((t) => !tracedFrom.has(`${t.si}:${t.r}:${t.c}`)) : [start];
    const add = [];
    for (const src of sources) for (const d of dependentsOf(book, src.si, src.r, src.c)) add.push({ kind: 'dep', from: { si: src.si, r1: src.r, c1: src.c, r2: src.r, c2: src.c }, to: d });
    if (!add.length) { toast(mine.length ? t('There are no more dependents to trace.') : t('No formulas refer to the active cell.'), { type: 'info' }); return; }
    setArrows((cur) => [...cur, ...add]);
    focusGrid();
  };
  const removeArrows = (kind) => { setMenu(null); setArrows((cur) => (kind ? cur.filter((a) => a.kind !== kind && !(kind === 'prec' && a.kind === 'err')) : [])); focusGrid(); };
  const goCell = (t) => { if (t.si !== si) switchSheet(t.si); setTimeout(() => select({ r: t.r, c: t.c }), 0); };
  const openErrorCheck = () => {
    setMenu(null);
    const items = errorCells(engine, s, si).map((x) => ({ ...x, cell: cellName(x.r, x.c) }));
    let index = items.findIndex((x) => x.r > act.r || (x.r === act.r && x.c >= act.c));
    if (index < 0) index = 0;
    if (items[index]) select({ r: items[index].r, c: items[index].c });
    setXd({ type: 'errors', items, index });
  };
  const openEvaluate = (cell = { r: act.r, c: act.c }) => {
    setMenu(null);
    const raw = getRaw(s, cell.r, cell.c);
    if (!isFormula(raw)) { toast(t('Select a cell with a formula to evaluate it.'), { type: 'info' }); return; }
    setXd({ type: 'evaluate', cell: `${s.name}!${cellName(cell.r, cell.c)}`, steps: evaluationSteps(engine, si, cell.r, cell.c, raw) });
  };
  const circularCells = useMemo(() => (tab === 'formulas' ? errorCells(engine, s, si).filter((x) => x.code === '#CIRC!') : []), [tab, engine, s, si]);

  // Watch Window (this session): cells whose values you want to keep an eye on.
  const [watches, setWatches] = useState([]);
  const [watchOpen, setWatchOpen] = useState(false);
  const [watchSel, setWatchSel] = useState(null);
  const addWatch = () => {
    const g = clampRange(s, sel);
    const add = [];
    for (let r = g.r1; r <= g.r2 && add.length < 50; r++) for (let c = g.c1; c <= g.c2 && add.length < 50; c++) {
      if (!watches.some((w) => w.si === si && w.r === r && w.c === c)) add.push({ si, r, c, id: `${si}:${r}:${c}` });
    }
    setWatches((cur) => [...cur, ...add]);
    setWatchOpen(true);
  };

  // Calculation
  const calcMode = book.calc === 'manual' ? 'manual' : 'auto';
  const [calcVer, setCalcVer] = useState(ver);
  /** Calculate Now (F9): recalculate every formula and remember the results (used while calculation is Manual). */
  const calcNow = () => {
    setMenu(null);
    snapRef.current = formulaSnapshot(bookRef.current);
    setCalcVer(ver);
    setCalcTick((t) => t + 1);
  };
  const setCalcMode = (m) => {
    setMenu(null);
    mutate((_, b) => { if (m === 'manual') b.calc = 'manual'; else delete b.calc; });
    if (m === 'manual') { calcNow(); setCalcVer(ver + 1); } else { snapRef.current = null; setCalcTick((t) => t + 1); }
  };
  const needsCalc = calcMode === 'manual' && calcVer !== ver;

  /* ----- Data tab ----- */
  /** "A1:C9" or "Sheet2!$A$1:$C$9" → { si, r1, c1, r2, c2 } (si = this sheet when not given). */
  const parseRef = (text) => {
    const tx = String(text || '').trim().replace(/^=/, '');
    const m = /^(?:'((?:[^']|'')+)'|([^!]+))!(.+)$/.exec(tx);
    const sheetIdx = m ? book.sheets.findIndex((x) => x.name.toUpperCase() === (m[1] || m[2]).replace(/''/g, "'").toUpperCase()) : si;
    const g = parseRangeName((m ? m[3] : tx).replace(/\$/g, ''));
    return g && sheetIdx >= 0 ? { si: sheetIdx, ...g } : null;
  };
  const regionOrSel = () => (sel.r1 !== sel.r2 || sel.c1 !== sel.c2 ? clampRange(s, sel) : currentRegion(s, act.r, act.c));
  /** Does the range start with a header row? (Text over numbers / dates, blanks allowed, or a bold / filled first row.) */
  const guessHeader = (g) => looksLikeHeader(engine, s, si, g);
  const headerCols = (g) => span(g.c1, g.c2).map((c) => ({ c, letter: colName(c), head: textOf(engine, s, si, g.r1, c) || t('Column {letter}', { letter: colName(c) }), numeric: typeof engine.value(si, g.r1 + 1, c) === 'number' }));

  // Get & Transform: imports. Queries remember where data came from (web ones can be refreshed).
  const csvInput = useRef(null); const xlsxInput = useRef(null); const jsonInput = useRef(null);
  const queries = book.queries || [];
  const freshName = (b, base) => {
    const clean = String(base || 'Query').replace(/[\\/?*[\]:]/g, ' ').replace(/\.[^.]+$/, '').trim().slice(0, 28) || 'Query';
    const taken = new Set(b.sheets.map((x) => x.name.toUpperCase()));
    if (!taken.has(clean.toUpperCase())) return clean;
    for (let i = 2; ; i++) if (!taken.has(`${clean} ${i}`.toUpperCase())) return `${clean} ${i}`;
  };
  /** Write imported rows to a new sheet (as a table) or at the active cell, and remember the query. */
  const loadRows = ({ rows, dest, source, query }) => {
    setXd(null);
    const width = Math.max(1, maxOf(rows.map((r) => r.length)));
    let target;
    mutate((sh, b) => {
      let ts = sh; let r0 = act.r; let c0 = act.c;
      if (dest === 'new') {
        ts = newSheet(freshName(b, source));
        b.sheets.splice(si + 1, 0, ts); r0 = 0; c0 = 0;
      }
      // Values are read like typed ones (1,000 and $5 are numbers, 2024-01-15 a date), but never as formulas
      // (imported text that starts with = stays text), and leading zeros and long ids are kept (csvValue).
      rows.forEach((row, i) => row.forEach((v, j) => {
        const text = v == null ? '' : String(v);
        if (text[0] === '=' && text.length > 1) { setRaw(ts, r0 + i, c0 + j, text); patchFmt(ts, { r1: r0 + i, c1: c0 + j, r2: r0 + i, c2: c0 + j }, { nf: 'text', q: true }); return; }
        const { raw, fmt } = typeof v === 'number' ? { raw: String(v) } : typeof v === 'boolean' ? { raw: v ? 'TRUE' : 'FALSE' } : effFmt(ts, r0 + i, c0 + j).nf === 'text' ? { raw: text } : csvValue(text); // 0917…, long ids stay text
        setRaw(ts, r0 + i, c0 + j, raw);
        if (fmt) patchFmt(ts, { r1: r0 + i, c1: c0 + j, r2: r0 + i, c2: c0 + j }, fmt);
      }));
      if (dest === 'new' && rows.length > 1) {
        patchFmt(ts, { r1: 0, c1: 0, r2: 0, c2: width - 1 }, { b: true, fill: '#DDEBF7', bd: { b: 'thin' } });
        ts.filter = { r1: 0, c1: 0, r2: rows.length - 1, c2: width - 1, hide: {} };
        for (let j = 0; j < width; j++) ts.colW[j] = Math.min(260, Math.max(DEFAULT_COL_W, 12 + 7 * maxOf(rows.slice(0, 200).map((r) => String(r[j] ?? '').length))));
      }
      target = { sheet: ts.name, r: r0, c: c0, rows: rows.length, cols: width };
      if (query) b.queries = [{ id: `q${Date.now().toString(36)}`, ...query, target, at: Date.now() }, ...(b.queries || []).filter((q) => !(query.url && q.url === query.url))].slice(0, 20);
    });
    if (dest === 'new') switchSheet(si + 1);
    toast(t('{n, plural, one {Loaded # row from {source}} other {Loaded # rows from {source}}}', { n: rows.length, source }), { type: 'success' });
  };
  const readFile = (input, kind) => async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (kind === 'xlsx') {
        const wb = await xlsxToBook(file);
        const pickSheet = (i) => setXd({ type: 'import', source: `${file.name}${wb.sheets.length > 1 ? ` · ${wb.sheets[i].name}` : ''}`, rows: valuesOf(wb, i), query: { kind: 'file', name: file.name } });
        if (wb.sheets.length > 1) {
          setDialog({
            title: t('Navigator'), fields: [{ name: 'sheet', label: t('Choose the sheet to import'), value: '0', options: wb.sheets.map((x, i) => [String(i), x.name]) }],
            onOk: ({ sheet }) => { setDialog(null); pickSheet(Number(sheet)); },
          });
        } else pickSheet(0);
        return;
      }
      if (file.size > 25 * 1024 * 1024) { toast(t('That file is larger than 25 MB.'), { type: 'warning' }); return; }
      const text = await file.text();
      if (kind === 'json') setXd({ type: 'import', source: file.name, rows: rowsFromJson(JSON.parse(text)), query: { kind: 'file', name: file.name } });
      else setXd({ type: 'import', source: file.name, text, query: { kind: 'file', name: file.name } });
    } catch (err) { toast(err?.message ? t('Couldn’t read {name}: {error}', { name: file.name, error: err.message }) : t('Couldn’t read {name}', { name: file.name }), { type: 'error' }); }
  };
  /** Download a web address as JSON or delimited text. */
  const fetchWeb = async (url) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 20000);
    try {
      const res = await fetch(url, { signal: ctl.signal });
      if (!res.ok) throw new Error(t('the server answered {status}', { status: res.status }));
      const text = await res.text();
      const looksJson = /json/i.test(res.headers.get('content-type') || '') || /^\s*[[{]/.test(text);
      return looksJson ? { rows: rowsFromJson(JSON.parse(text)) } : { text };
    } finally { clearTimeout(timer); }
  };
  const fromWeb = () => {
    setMenu(null);
    setDialog({
      title: t('From Web'), fields: [{ name: 'url', label: t('URL (a CSV, text or JSON file)'), value: 'https://' }], okLabel: t('Load'),
      onOk: async ({ url }) => {
        const u = url.trim();
        if (!/^https?:\/\/\S+$/i.test(u)) { toast(t('Enter a web address starting with https://'), { type: 'warning' }); return; }
        setDialog(null);
        toast(t('Downloading…'), { type: 'info' });
        try {
          const got = await fetchWeb(u);
          setXd({ type: 'import', source: u.replace(/^https?:\/\//, '').slice(0, 60), ...got, query: { kind: 'web', name: u.replace(/^https?:\/\//, '').split(/[?#]/)[0].slice(0, 60), url: u } });
        } catch (err) {
          toast(t('Couldn’t load that address ({reason}). Some sites don’t allow other websites to read their data; download the file and use From Text/CSV instead.', { reason: err?.name === 'AbortError' ? t('it took too long') : err?.message || t('blocked') }), { type: 'error', duration: 9000 });
        }
      },
    });
  };
  /** Refresh All: download web queries again into the same place, then recalculate. */
  const refreshAll = async (only) => {
    setMenu(null);
    const list = queries.filter((q) => q.kind === 'web' && (!only || q.id === only));
    let ok = 0; let failed = 0;
    for (const q of list) {
      try {
        const got = await fetchWeb(q.url);
        const rows = got.rows || parseDelimited(got.text, q.delimiter || 'auto').rows;
        const width = Math.max(1, ...rows.map((r) => r.length));
        mutate((_, b) => {
          const ts = b.sheets.find((x) => x.name === q.target?.sheet);
          if (!ts) return;
          for (let r = 0; r < (q.target.rows || 0); r++) for (let c = 0; c < (q.target.cols || 0); c++) setRaw(ts, q.target.r + r, q.target.c + c, '');
          rows.forEach((row, i) => row.forEach((v, j) => setRaw(ts, q.target.r + i, q.target.c + j, v == null ? '' : String(v))));
          b.queries = (b.queries || []).map((x) => (x.id === q.id ? { ...x, at: Date.now(), target: { ...x.target, rows: rows.length, cols: width } } : x));
        });
        ok++;
      } catch { failed++; }
    }
    calcNow();
    toast(list.length ? (failed ? t('{total, plural, one {Refreshed {ok} of # web query ({failed} couldn’t be reached)} other {Refreshed {ok} of # web queries ({failed} couldn’t be reached)}}', { ok, total: list.length, failed }) : t('{total, plural, one {Refreshed {ok} of # web query} other {Refreshed {ok} of # web queries}}', { ok, total: list.length })) : t('Recalculated. There are no web queries to refresh; file imports need the file loaded again.'), { type: failed ? 'warning' : 'success' });
  };
  const [queriesOpen, setQueriesOpen] = useState(false);

  // Sort & Filter
  const openSort = () => {
    setMenu(null);
    const g0 = regionOrSel();
    if (g0.r2 <= g0.r1) { toast(t('Select the data to sort first.'), { type: 'info' }); return; }
    setXd({ type: 'sort', g: g0, header: guessHeader(g0), columns: headerCols(g0) });
  };
  const doSort = ({ levels, header }) => {
    const g = header ? { ...xd.g, r1: xd.g.r1 + 1 } : xd.g;
    setXd(null);
    if (protectBlocks('sort')) return;
    if (g.r2 <= g.r1 || mergeBlocks(g)) return;
    mutate((sh) => sortRows(sh, engine, si, g, levels.map((l) => ({ c: l.c, desc: l.desc }))));
    focusGrid();
  };
  const clearFilter = () => { setMenu(null); if (mine) { setMyHide((m) => ({ ...m, [s.id]: {} })); return; } mutate((sh) => { if (sh.filter) sh.filter.hide = {}; delete sh.advFilter; }); };
  const reapplyFilter = () => { setMenu(null); setCalcTick((x) => x + 1); toast(t('Filter reapplied to the current data'), { type: 'info' }); };
  const openAdvanced = () => { setMenu(null); setXd({ type: 'advanced', list: absRef(regionOrSel()) }); };
  const doAdvanced = (v) => {
    const list = parseRef(v.list); const crit = v.crit.trim() ? parseRef(v.crit) : null;
    if (!list || list.si !== si || (v.crit.trim() && !crit)) { toast(t('Enter ranges on this sheet, like $A$1:$D$20.'), { type: 'warning' }); return; }
    setXd(null);
    let rows = crit ? advancedMatches(engine, si, list, crit, crit.si) : span(list.r1 + 1, list.r2);
    if (v.unique) {
      const seen = new Set();
      rows = rows.filter((r) => { const k = span(list.c1, list.c2).map((c) => textOf(engine, s, si, r, c)).join('\u0001'); if (seen.has(k)) return false; seen.add(k); return true; });
    }
    if (v.copy) {
      const to = parseRef(v.to);
      if (!to) { toast(t('Enter where to copy, like $K$1.'), { type: 'warning' }); return; }
      mutate((_, b) => {
        const ts = b.sheets[to.si];
        [list.r1, ...rows].forEach((r, i) => span(list.c1, list.c2).forEach((c, j) => setRaw(ts, to.r1 + i, to.c1 + j, getRaw(s, r, c))));
      });
      toast(t('{n, plural, one {# matching row copied} other {# matching rows copied}}', { n: rows.length }), { type: 'success' });
    } else {
      mutate((sh) => { sh.advFilter = { list: { r1: list.r1, c1: list.c1, r2: list.r2, c2: list.c2 }, crit: crit && crit.si === si ? { r1: crit.r1, c1: crit.c1, r2: crit.r2, c2: crit.c2 } : null, unique: !!v.unique }; });
      toast(t('{total, plural, one {Showing {shown} of # row. Data → Clear shows them all again.} other {Showing {shown} of # rows. Data → Clear shows them all again.}}', { shown: rows.length, total: list.r2 - list.r1 }), { type: 'info' });
    }
    focusGrid();
  };

  // Data Tools
  const openTextToColumns = () => {
    setMenu(null);
    const g = clampRange(s, sel);
    if (g.c1 !== g.c2) { toast(t('Text to Columns works on one column at a time. Select cells in a single column.'), { type: 'info' }); return; }
    const g2 = g.r1 === g.r2 ? currentRegion(s, act.r, act.c) : g;
    const rows = span(g2.r1, g2.r2);
    const sample = rows.map((r) => textOf(engine, s, si, r, g.c1));
    if (!sample.some((x) => x.trim())) { toast(t('Select the cells with text to split (in one column), then use Text to Columns.'), { type: 'info' }); return; }
    setXd({ type: 'ttc', rows, c: g.c1, sample, dest: cellName(g2.r1, g.c1) });
  };
  const doTextToColumns = ({ split, dest }) => {
    const d = parseRef(dest);
    if (!d) { toast(t('Enter a destination cell like B2.'), { type: 'warning' }); return; }
    const { rows, sample } = xd;
    setXd(null);
    mutate((sh) => { rows.forEach((r, i) => split(sample[i]).forEach((part, j) => setRaw(sh, d.r1 + (r - rows[0]), d.c1 + j, part))); });
    focusGrid();
  };
  /** Flash Fill (Ctrl+E): learn from the examples typed in this column and fill the rest of the block. */
  const flashFillNow = () => {
    setMenu(null);
    if (readOnly) return;
    const g = currentRegion(s, act.r, act.c);
    const c = act.c;
    const sourcesOf = (r) => span(g.c1, g.c2).filter((cc) => cc !== c).map((cc) => textOf(engine, s, si, r, cc)).filter((x) => x !== '');
    const all = span(g.r1, g.r2).filter((r) => sourcesOf(r).length);
    const examples = all.filter((r) => getRaw(s, r, c) !== '').map((r) => ({ r, sources: sourcesOf(r), out: textOf(engine, s, si, r, c) }));
    const targets = all.filter((r) => getRaw(s, r, c) === '' && r > (examples[0]?.r ?? Infinity));
    if (!examples.length) { toast(t('Type an example of what you want in the first cell of this column, then use Flash Fill (Ctrl+E).'), { type: 'info' }); return; }
    if (!targets.length) { toast(t('There are no empty cells below your examples to fill.'), { type: 'info' }); return; }
    // A header row is not an example: drop the first one if the pattern only works without it.
    let filled = flashFill(examples, targets.map(sourcesOf));
    if (!filled && examples.length > 1) filled = flashFill(examples.slice(1), targets.map(sourcesOf));
    if (!filled || filled.every((x) => x == null)) { toast(t('Flash Fill couldn’t recognize a pattern. Type one or two more examples, then try again.'), { type: 'warning', duration: 6000 }); return; }
    mutate((sh) => { targets.forEach((r, i) => { if (filled[i] != null) setRaw(sh, r, c, filled[i]); }); });
    toast(t('{n, plural, one {Flash Fill changed # cell} other {Flash Fill changed # cells}}', { n: filled.filter((x) => x != null).length }), { type: 'success' });
  };
  const openRemoveDup = () => {
    setMenu(null);
    const g = regionOrSel();
    setXd({ type: 'dups', g, header: guessHeader(g), columns: headerCols(g) });
  };
  const doRemoveDup = ({ cols, header }) => {
    const g = xd.g;
    setXd(null);
    const start = header ? g.r1 + 1 : g.r1;
    if (mergeBlocks({ ...g, r1: start })) return;
    let removed = 0; let kept = 0;
    // The duplicate rows are taken out (the rows kept move up with their formulas, notes, comments and links).
    mutate((sh) => {
      ({ removed, kept } = removeDuplicateRows(sh, g, start, (r) => cols.map((c) => textOf(engine, s, si, r, c).toLowerCase()).join('\u0001'), permuteLogged));
    });
    toast(removed ? t('{removed, plural, one {# duplicate value found and removed; {kept} unique values remain.} other {# duplicate values found and removed; {kept} unique values remain.}}', { removed, kept }) : t('No duplicate values found.'), { type: removed ? 'success' : 'info' });
  };
  // Data Validation
  const actRule = ruleAt(s, act.r, act.c);
  const openValidation = () => { setMenu(null); setXd({ type: 'validation', rule: actRule || {} }); };
  const saveValidation = (rule) => {
    const g = sel.r1 === sel.r2 && sel.c1 === sel.c2 ? { r1: act.r, c1: act.c, r2: act.r, c2: act.c } : clampRange(s, sel, 0);
    const overlap = (v) => ruleAreas(v).some((x) => !(x.r2 < g.r1 || x.r1 > g.r2 || x.c2 < g.c1 || x.c1 > g.c2));
    mutate((sh) => {
      sh.validation = (sh.validation || []).filter((v) => !overlap(v));
      if (rule && rule.type !== 'any') { const one = { ...rule, range: g, id: `dv${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` }; delete one.more; sh.validation.push(one); }
    });
    setXd(null); focusGrid();
  };
  const [circles, setCircles] = useState(null); // cells circled by Circle Invalid Data
  const invalidCells = () => {
    const out = [];
    for (const v of s.validation || []) {
      for (const area of ruleAreas(v)) {
        const g = clampRange(s, area);
        for (let r = g.r1; r <= g.r2 && out.length < 500; r++) for (let c = g.c1; c <= g.c2; c++) {
          if (getRaw(s, r, c) === '') continue;
          if (!validates(v, engine.value(si, r, c), book, si, { r, c }, engine)) out.push({ r, c });
        }
      }
    }
    return out;
  };
  const [valAlert, setValAlert] = useState(null); // { rule, edit, dr, dc }
  const [dvOpen, setDvOpen] = useState(false); // in-cell dropdown list
  useEffect(() => { setDvOpen(false); }, [act.r, act.c, si]);

  // Consolidate, Goal Seek, Forecast Sheet
  const doConsolidate = ({ fn, refs, top, left }) => {
    const gs = refs.map(parseRef);
    if (gs.some((g) => !g)) { toast(t('One of the references isn’t valid. Use ranges like Sheet1!$A$1:$C$10.'), { type: 'warning' }); return; }
    setXd(null);
    const out = consolidate(engine, gs, fn, { top, left });
    mutate((sh) => { out.forEach((row, i) => row.forEach((v, j) => setRaw(sh, act.r + i, act.c + j, v))); });
    toast(t('{n, plural, one {Consolidated # range} other {Consolidated # ranges}}', { n: gs.length }), { type: 'success' });
  };
  const doGoalSeek = ({ set, to, change }) => {
    const a = parseRef(set); const b = parseRef(change);
    if (!a || !b || a.si !== si || b.si !== si) { toast(t('Use single cells on this sheet, like B4.'), { type: 'warning' }); return; }
    if (!isFormula(getRaw(s, a.r1, a.c1))) { toast(t('“Set cell” must contain a formula.'), { type: 'warning' }); return; }
    if (isFormula(getRaw(s, b.r1, b.c1))) { toast(t('“By changing cell” must contain a value, not a formula.'), { type: 'warning' }); return; }
    setXd(null);
    const res = goalSeek(cloneBook(bookRef.current), si, { r: a.r1, c: a.c1 }, { r: b.r1, c: b.c1 }, Number(to));
    if (!res.ok) { toast(t('Goal Seek couldn’t find a value of {changing} that makes {target} equal {value}.', { changing: cellName(b.r1, b.c1), target: cellName(a.r1, a.c1), value: to }), { type: 'warning', duration: 7000 }); return; }
    mutate((sh) => setRaw(sh, b.r1, b.c1, String(res.value)));
    select({ r: b.r1, c: b.c1 });
    toast(t('Goal Seek found a solution: {cell} = {value}. Ctrl+Z puts the old value back.', { cell: cellName(b.r1, b.c1), value: res.value }), { type: 'success', duration: 7000 });
  };
  const openForecast = () => {
    setMenu(null);
    const g = regionOrSel();
    const valueCol = g.c2; const timeCol = g.c2 > g.c1 ? g.c1 : null;
    const head = typeof engine.value(si, g.r1, valueCol) === 'string';
    const vals = span(g.r1 + (head ? 1 : 0), g.r2).map((r) => engine.value(si, r, valueCol));
    if (vals.filter((v) => typeof v === 'number').length < 3) { toast(t('Select a timeline and a column of at least 3 numbers (or just the numbers) to forecast.'), { type: 'info', duration: 6000 }); return; }
    setXd({ type: 'forecast', g, head, timeCol, valueCol, count: vals.length });
  };
  const doForecast = ({ ahead, conf, kind }) => {
    const { g, head, timeCol, valueCol } = xd;
    setXd(null);
    const rows = span(g.r1 + (head ? 1 : 0), g.r2);
    const values = rows.map((r) => engine.value(si, r, valueCol)).map((v) => (typeof v === 'number' ? v : 0));
    const times = rows.map((r, i) => (timeCol == null ? i + 1 : engine.value(si, r, timeCol)));
    const f = linearForecast(values, ahead, conf);
    const step = typeof times[0] === 'number' && typeof times[times.length - 1] === 'number' && times.length > 1 ? (times[times.length - 1] - times[0]) / (times.length - 1) : 1;
    const nextTime = (k) => (typeof times[times.length - 1] === 'number' ? times[times.length - 1] + step * k : `+${k}`);
    const num = (x) => String(Number(x.toPrecision(10)));
    const valHead = head ? textOf(engine, s, si, g.r1, valueCol) : 'Values';
    const timeHead = 'Timeline';
    const out = [[timeHead, valHead, `Forecast(${valHead})`, 'Lower Confidence Bound', 'Upper Confidence Bound']];
    rows.forEach((r, i) => {
      const last = i === rows.length - 1;
      out.push([String(timeCol == null ? i + 1 : getRaw(s, r, timeCol)), num(values[i]), last ? num(values[i]) : '', last ? num(values[i]) : '', last ? num(values[i]) : '']);
    });
    for (let k = 1; k <= ahead; k++) out.push([String(nextTime(k)), '', num(f.forecast[k - 1]), num(f.lower[k - 1]), num(f.upper[k - 1])]);
    const at = si + 1;
    const timeFmt = timeCol != null ? effFmt(s, rows[0], timeCol) : null;
    mutate((_, b) => {
      const ts = newSheet(freshName(b, 'Forecast Sheet'));
      out.forEach((row, i) => row.forEach((v, j) => setRaw(ts, i, j, v)));
      patchFmt(ts, { r1: 0, c1: 0, r2: 0, c2: 4 }, { b: true, fill: '#DDEBF7', bd: { b: 'thin' } });
      patchFmt(ts, { r1: 1, c1: 1, r2: out.length - 1, c2: 4 }, { nf: 'number', dp: 2, sep: true });
      if (timeFmt?.nf) patchFmt(ts, { r1: 1, c1: 0, r2: out.length - 1, c2: 0 }, { nf: timeFmt.nf });
      ts.colW = { 0: 110, 1: 110, 2: 140, 3: 170, 4: 170 };
      ts.objects = [{ id: `o${Date.now().toString(36)}`, type: 'chart', kind, range: { r1: 0, c1: 0, r2: out.length - 1, c2: 4 }, title: `Forecast of ${valHead}`, x: 5 * 140 + 220, y: 20, w: 520, h: 320 }];
      b.sheets.splice(at, 0, ts);
    });
    switchSheet(at);
    toast(t('{n, plural, one {Forecast sheet created: # period ahead with a {conf}% confidence band} other {Forecast sheet created: # periods ahead with a {conf}% confidence band}}', { n: ahead, conf: Math.round(conf * 100) }), { type: 'success' });
  };

  // Outline: Group / Ungroup / Subtotal / Show & Hide Detail
  const groupAxis = (axis, add) => {
    setMenu(null);
    const rows = axis === 'rows';
    const g = clampRange(s, sel, 0);
    const from = rows ? g.r1 : g.c1; const to = rows ? Math.min(g.r2, nRows - 1) : Math.min(g.c2, nCols - 1);
    mutate((sh) => {
      const ol = { rows: [], cols: [], ...(sh.outline || {}) };
      let list = [...(ol[axis] || [])];
      if (add) {
        const level = 1 + list.filter((x) => x.from <= from && x.to >= to).length;
        if (level > 7) { toast(t('Outlines can be up to 7 levels deep.'), { type: 'warning' }); return; }
        if (!list.some((x) => x.from === from && x.to === to)) list.push({ from, to, level });
      } else {
        // Remove the deepest group around the selection (or groups inside it).
        const inside = list.filter((x) => x.from >= from && x.to <= to);
        const around = list.filter((x) => x.from <= from && x.to >= to).sort((a, b) => b.level - a.level)[0];
        const drop = inside.length ? inside : around ? [around] : [];
        if (!drop.length) { toast(t('There’s no group here to ungroup.'), { type: 'info' }); return; }
        list = list.filter((x) => !drop.includes(x));
      }
      // Levels follow nesting.
      list = list.map((x) => ({ ...x, level: 1 + list.filter((y) => y !== x && y.from <= x.from && y.to >= x.to && !(y.from === x.from && y.to === x.to)).length }));
      ol[axis] = list;
      sh.outline = ol;
    });
  };
  const groupDialog = (add) => {
    if (isFullRow(sel)) { groupAxis('rows', add); return; }
    if (isFullCol(sel)) { groupAxis('cols', add); return; }
    setMenu(null);
    setDialog({ title: add ? t('Group') : t('Ungroup'), fields: [{ name: 'axis', label: add ? t('Group') : t('Ungroup'), value: 'rows', options: [['rows', t('Rows')], ['cols', t('Columns')]] }], onOk: ({ axis }) => { setDialog(null); groupAxis(axis, add); focusGrid(); } });
  };
  const setCollapsed = (axis, grp, collapsed) => mutate((sh) => {
    sh.outline = { ...sh.outline, [axis]: (sh.outline?.[axis] || []).map((x) => (x.from === grp.from && x.to === grp.to ? { ...x, collapsed } : x)) };
  });
  /** Show / Hide Detail: the innermost group around the active row (or column). */
  const detail = (show) => {
    setMenu(null);
    for (const axis of ['rows', 'cols']) {
      const at = axis === 'rows' ? act.r : act.c;
      const list = (s.outline?.[axis] || []).filter((x) => (show ? x.collapsed && (x.to + 1 === at || (at >= x.from && at <= x.to + 1)) : at >= x.from && at <= x.to)).sort((a, b) => b.level - a.level);
      if (list[0]) { setCollapsed(axis, list[0], !show); return; }
    }
    toast(show ? t('There’s no hidden detail here. Select the row below a collapsed group.') : t('The active cell isn’t inside a group.'), { type: 'info' });
  };
  const showLevel = (axis, n) => mutate((sh) => { sh.outline = { ...sh.outline, [axis]: (sh.outline?.[axis] || []).map((x) => ({ ...x, collapsed: x.level >= n || undefined })) }; });
  const clearOutline = () => { setMenu(null); mutate((sh) => { sh.outline = { rows: [], cols: [] }; }); };
  const openSubtotal = () => {
    setMenu(null);
    const g = currentRegion(s, act.r, act.c);
    if (g.r2 <= g.r1) { toast(t('Select a list with a header row and data.'), { type: 'info' }); return; }
    setXd({ type: 'subtotal', g, columns: headerCols(g) });
  };
  const isSubtotalRow = (sh, r, g) => span(g.c1, g.c2).some((c) => /^=\s*SUBTOTAL\s*\(/i.test(String(sh.data[r]?.[c] ?? '')));
  const removeSubtotals = (g0) => {
    let g = { ...g0 };
    mutate((sh, b) => {
      for (let r = g.r2; r > g.r1; r--) if (isSubtotalRow(sh, r, g)) { shiftAxis(b, si, 'row', r, -1); g = { ...g, r2: g.r2 - 1 }; }
      sh.outline = { ...(sh.outline || {}), rows: [] };
    });
    return g;
  };
  const doSubtotal = ({ by, fn, cols, replace }) => {
    let g = xd.g;
    setXd(null);
    if (replace) g = removeSubtotals(g);
    const label = { 9: 'Total', 2: 'Count', 1: 'Average', 4: 'Max', 5: 'Min', 6: 'Product' }[fn];
    mutate((sh, b) => {
      // Group boundaries (the list must be sorted by the "at each change in" column).
      const eng = new Engine(b); // rows may have just moved (Replace current subtotals)
      const starts = [];
      let prev = null;
      for (let r = g.r1 + 1; r <= g.r2; r++) { const v = textOf(eng, sh, si, r, by); if (r === g.r1 + 1 || v !== prev) starts.push({ r, v }); prev = v; }
      const groups = starts.map((st, i) => ({ from: st.r, to: (starts[i + 1]?.r ?? g.r2 + 1) - 1, v: st.v }));
      // Insert a subtotal row after each group, bottom-up so earlier rows don't move.
      const placed = [];
      for (let i = groups.length - 1; i >= 0; i--) {
        const gr = groups[i];
        const at = gr.to + 1;
        shiftAxis(b, si, 'row', at, 1);
        placed.unshift({ ...gr, at });
      }
      // After inserting, each group shifted down by the rows inserted above it.
      let shiftBy = 0;
      const ol = [];
      placed.forEach((gr) => {
        const from = gr.from + shiftBy; const to = gr.to + shiftBy; const at = gr.at + shiftBy;
        setRaw(sh, at, by, `${gr.v} ${label}`);
        patchFmt(sh, { r1: at, c1: g.c1, r2: at, c2: g.c2 }, { b: true });
        for (const c of cols) setRaw(sh, at, c, `=SUBTOTAL(${fn},${colName(c)}${from + 1}:${colName(c)}${to + 1})`);
        ol.push({ from, to, level: 2 });
        shiftBy += 1;
      });
      const last = g.r2 + placed.length;
      const grand = last + 1;
      shiftAxis(b, si, 'row', grand, 1);
      setRaw(sh, grand, by, `Grand ${label}`);
      patchFmt(sh, { r1: grand, c1: g.c1, r2: grand, c2: g.c2 }, { b: true, bd: { t: 'thin' } });
      for (const c of cols) setRaw(sh, grand, c, `=SUBTOTAL(${fn},${colName(c)}${g.r1 + 2}:${colName(c)}${last + 1})`);
      sh.outline = { ...(sh.outline || {}), rows: [{ from: g.r1 + 1, to: last, level: 1 }, ...ol] };
    });
    toast(t('Subtotals added. Use the 1 2 3 buttons at the top left to show totals only, or all detail.'), { type: 'success', duration: 6000 });
  };

  /* ----- Page Layout ----- */
  const theme = themeOf(book);
  const setTheme = (patch) => { setMenu(null); mutate((_, b) => { b.theme = { ...(b.theme || {}), ...patch }; }); };
  const ps = pageSetup(s);
  const setPrint = (patch) => { setMenu(null); mutate((sh) => { sh.print = { ...(sh.print || {}), ...patch }; }); };
  const setPrintArea = (on) => {
    const g = sel.r1 === sel.r2 && sel.c1 === sel.c2 ? currentRegion(s, act.r, act.c) : clampRange(s, sel);
    setPrint({ area: on ? g : undefined });
    if (on) toast(t('Print area set to {range}', { range: rangeName(g) }), { type: 'success' });
  };
  /** Breaks → Insert Page Break: a new page starts above the active row and left of the active column. */
  const pageBreak = (kind) => {
    const rb = new Set(ps.rowBreaks); const cb = new Set(ps.colBreaks);
    if (kind === 'insert') { if (act.r > 0) rb.add(act.r); if (act.c > 0) cb.add(act.c); if (!act.r && !act.c) { toast(t('Select a cell below or to the right of where the new page should start.'), { type: 'info' }); setMenu(null); return; } }
    if (kind === 'remove') { rb.delete(act.r); cb.delete(act.c); }
    if (kind === 'reset') { rb.clear(); cb.clear(); }
    setPrint({ rowBreaks: [...rb].sort((a, b) => a - b), colBreaks: [...cb].sort((a, b) => a - b) });
  };
  const bgInput = useRef(null);
  const onBackground = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try { const img = await readImageFile(file); mutate((sh) => { sh.bg = img.src; }); } catch (err) { toast(err.message, { type: 'error' }); }
  };
  const printTitles = () => {
    setMenu(null);
    const cur = ps.titles ? `$${ps.titles.r1 + 1}:$${ps.titles.r2 + 1}` : '';
    setDialog({
      title: t('Print Titles'),
      fields: [{ name: 'rows', label: t('Rows to repeat at top (e.g. $1:$1)'), value: cur || `$${act.r + 1}:$${act.r + 1}` }],
      onOk: ({ rows }) => {
        const txt = rows.trim();
        if (!txt) { setPrint({ titles: undefined }); setDialog(null); focusGrid(); return; }
        const m = /^\$?(\d+)(?::\$?(\d+))?$/.exec(txt);
        if (!m) { toast(t('Enter rows like $1:$1 or $1:$2'), { type: 'warning' }); return; }
        const a = Number(m[1]) - 1; const b = Number(m[2] || m[1]) - 1;
        setPrint({ titles: { r1: Math.min(a, b), r2: Math.max(a, b) } });
        setDialog(null); focusGrid();
        toast(t('These rows print at the top of every page'), { type: 'success' });
      },
    });
  };
  const customMargins = () => {
    setMenu(null);
    setDialog({
      title: t('Custom Margins (inches)'),
      fields: ['t', 'b', 'l', 'r'].map((k) => ({ name: k, label: { t: t('Top'), b: t('Bottom'), l: t('Left'), r: t('Right') }[k], value: String(ps.m[k]), type: 'number' })),
      onOk: (v) => {
        const m = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, Math.max(0, Math.min(5, Number(x) || 0))]));
        setPrint({ margins: m }); setDialog(null); focusGrid();
      },
    });
  };
  // Arrange: works on every selected object.
  const selList = objects.filter((o) => selIds.includes(o.id));
  /** Move the selected objects one step forward (+1) or back (-1) in the stacking order, keeping their own order. */
  const stepObjects = (ids, dir) => mutate((sh) => {
    const list = [...(sh.objects || [])];
    const order = dir > 0 ? [...list.keys()].reverse() : [...list.keys()];
    for (const i of order) {
      if (!ids.includes(list[i].id)) continue;
      const j = i + dir;
      if (j < 0 || j >= list.length || ids.includes(list[j].id)) continue;
      [list[i], list[j]] = [list[j], list[i]];
    }
    sh.objects = list;
  });
  const toEdge = (ids, front) => mutate((sh) => {
    const list = sh.objects || [];
    const moving = list.filter((x) => ids.includes(x.id)); const rest = list.filter((x) => !ids.includes(x.id));
    sh.objects = front ? [...rest, ...moving] : [...moving, ...rest];
  });
  const [selPane, setSelPane] = useState(false);
  const [snapGrid, setSnapGrid] = useState(false);
  const snapTo = (arr, n, v) => { const i = idxAt(arr, v, n - 1); return Math.abs(arr[i] - v) <= Math.abs(arr[i + 1] - v) ? arr[i] : arr[i + 1]; };
  const snapX = (x) => snapTo(colLeft, nCols, x); const snapY = (y) => snapTo(rowTop, nRows, y);
  const needObj = () => toast(t('Select a chart, picture or shape first.'), { type: 'info' });
  /** Arrange commands act on the selection (at least `min` objects); otherwise they say what's needed. */
  const arr = (fn, min = 1) => () => {
    setMenu(null);
    if (selList.length < min) { if (!selList.length) needObj(); else toast(t('Select at least {n} objects (Shift+click to add more).', { n: min }), { type: 'info' }); return; }
    fn(selList); focusGrid();
  };
  const patchEach = (list, fn) => mutate((sh) => { sh.objects = (sh.objects || []).map((q) => (list.some((x) => x.id === q.id) ? { ...q, ...fn(q) } : q)); });
  const rotateObject = (kind) => arr((list) => patchEach(list, (o) => (kind === 'right' ? { rot: ((o.rot || 0) + 90) % 360 || undefined } : kind === 'left' ? { rot: ((o.rot || 0) + 270) % 360 || undefined } : kind === 'flipH' ? { flipH: !o.flipH || undefined } : { flipV: !o.flipV || undefined })))();
  /** Align the selected objects with each other (as Excel does), or space them evenly. */
  const alignObjects = (kind) => arr((list) => {
    const L = Math.min(...list.map((o) => o.x)); const R = Math.max(...list.map((o) => o.x + o.w));
    const T = Math.min(...list.map((o) => o.y)); const B = Math.max(...list.map((o) => o.y + o.h));
    if (kind === 'distH' || kind === 'distV') {
      const h = kind === 'distH';
      const sorted = [...list].sort((a, b) => (h ? a.x - b.x : a.y - b.y));
      const total = sorted.reduce((n, o) => n + (h ? o.w : o.h), 0);
      const gap = ((h ? R - L : B - T) - total) / (sorted.length - 1);
      let at = h ? L : T;
      const pos = {};
      for (const o of sorted) { pos[o.id] = Math.round(at); at += (h ? o.w : o.h) + gap; }
      patchEach(list, (o) => (h ? { x: pos[o.id] } : { y: pos[o.id] }));
      return;
    }
    patchEach(list, (o) => ({
      left: { x: L }, center: { x: Math.round((L + R) / 2 - o.w / 2) }, right: { x: R - o.w },
      top: { y: T }, middle: { y: Math.round((T + B) / 2 - o.h / 2) }, bottom: { y: B - o.h },
    }[kind]));
  }, kind === 'distH' || kind === 'distV' ? 3 : 2)();
  const groupObjects = () => arr((list) => {
    const g = `g${Date.now().toString(36)}`;
    patchEach(list, () => ({ group: g }));
    toast(t('{n, plural, one {# object grouped} other {# objects grouped}}', { n: list.length }), { type: 'success' });
  }, 2)();
  const ungroupObjects = () => arr((list) => {
    if (!list.some((o) => o.group)) { toast(t('The selection isn’t grouped.'), { type: 'info' }); return; }
    patchEach(list, () => ({ group: undefined }));
  })();
  const canGroup = selList.length >= 2 && !(selList.every((o) => o.group && o.group === selList[0].group));
  const canUngroup = selList.some((o) => o.group);
  const objLabel = (o) => o.name || `${{ chart: t('Chart'), image: t('Picture'), shape: t('Shape'), icon: t('Graphic'), text: t('TextBox'), wordart: t('WordArt') }[o.type] || t('Object')} ${objects.filter((x) => x.type === o.type).indexOf(o) + 1}`;
  const revealObject = (o) => {
    const el = scroller.current;
    if (el) { el.scrollLeft = Math.max(0, o.x - frW - 40) * zoom; el.scrollTop = Math.max(0, o.y - frH - 40) * zoom; }
  };
  /** Dashed page-break lines: automatic ones from paper size, margins and scale, plus manual breaks. */
  const breakLines = useMemo(() => {
    const show = tab === 'layout' || ps.rowBreaks.length || ps.colBreaks.length;
    if (!show || readOnly) return null;
    const area = ps.area || { r1: 0, c1: 0, r2: Math.max(0, used.rows - 1), c2: Math.max(0, used.cols - 1) };
    if (!used.rows && !ps.area) return { cols: [], rows: [], manCols: ps.colBreaks, manRows: ps.rowBreaks };
    const k = ps.fitW || ps.fitH ? 0 : ps.scale / 100;
    const cols = k ? autoBreaks((c) => (hiddenC.has(c) ? 0 : colLeft[c + 1] - colLeft[c]), area.c1, Math.min(area.c2, nCols - 1), ps.areaW / k, ps.colBreaks) : [];
    const rows = k ? autoBreaks((r) => (hidden.has(r) ? 0 : rowTop[r + 1] - rowTop[r]), area.r1, Math.min(area.r2, nRows - 1), ps.areaH / k, ps.rowBreaks) : [];
    return { cols: [...cols, ...(area.c2 + 1 < nCols ? [area.c2 + 1] : [])], rows: [...rows, ...(area.r2 + 1 < nRows ? [area.r2 + 1] : [])], manCols: ps.colBreaks, manRows: ps.rowBreaks };
  }, [tab, ps.rowBreaks, ps.colBreaks, ps.area, ps.scale, ps.fitW, ps.fitH, ps.areaW, ps.areaH, used.rows, used.cols, colLeft, rowTop, nCols, nRows, hidden, hiddenC, readOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ----- Ribbon ----- */
  const cfRule = (type, title, fields) => () => {
    setMenu(null);
    setDialog({
      title, fields: [...fields, { name: 'style', label: t('with'), value: 'red', options: Object.entries(CF_STYLES).map(([k, v]) => [k, t(v.label)]) }],
      onOk: (v) => {
        // A formula rule is worked out for the top-left cell of the selection; relative parts follow each cell.
        const a = type === 'formula' && v.a && !String(v.a).startsWith('=') ? `=${v.a}` : v.a;
        if (type === 'formula' && !parsed(String(a || '').slice(1))) { toast(t('Enter a formula that gives TRUE or FALSE, like =$B2>100'), { type: 'warning' }); return; }
        mutate((sh) => { sh.cf.push({ id: `cf${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, range: { ...sel }, type, a, ...(v.b !== undefined ? { b: v.b } : {}), style: v.style }); });
        setDialog(null); focusGrid();
      },
    });
  };
  const addCf = (rule) => { setMenu(null); mutate((sh) => { sh.cf.push({ id: `cf${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, range: { ...sel }, ...rule }); }); };
  const sizeDialog = (axis) => {
    setMenu(null);
    const cur = axis === 'col' ? colW(act.c) : rowHt(act.r);
    setDialog({
      title: axis === 'col' ? t('Column Width') : t('Row Height'),
      fields: [{ name: 'v', label: axis === 'col' ? t('Column width (pixels)') : t('Row height (pixels)'), value: String(Math.round(cur)), type: 'number' }],
      onOk: ({ v }) => {
        const n = Math.round(Number(v));
        if (!(n >= 0 && n <= 2000)) { toast(t('Enter a number between 0 and 2000'), { type: 'warning' }); return; }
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
    setSplit(null);
    // The panes freeze from the top of the sheet (scrolled back there), but never so much that nothing is left to
    // scroll: with the selection far down or right they stop a couple of rows / a column short of the window's edge.
    const at = () => clampFreeze(act.r, act.c, rowTop, colLeft, vh - hh, vw - hw, 2 * DEFAULT_ROW_H, DEFAULT_COL_W);
    mutate((sh) => { sh.freeze = kind === 'none' ? { r: 0, c: 0 } : kind === 'row' ? { r: 1, c: 0 } : kind === 'col' ? { r: 0, c: 1 } : at(); });
  };
  const frozen = (s.freeze?.r || 0) + (s.freeze?.c || 0) > 0;

  const download = (kind) => {
    setMenu(null);
    const base = name.replace(/\.[^.]+$/, '') || 'Book';
    try {
      if (kind === 'xlsx') {
        saveBlob(bookToXlsx(bookRef.current), `${base}.xlsx`);
        const gaps = xlsxExportGaps(bookRef.current);
        if (gaps.length) toast(t('Downloaded. Not included in the .xlsx: {list}.', { list: gaps.map((g) => t(g)).join(', ') }), { type: 'warning', duration: 9000 });
      }
      else saveBlob(new Blob([`\uFEFF${toCsv(csvValuesOf(bookRef.current, si))}`], { type: 'text/csv' }), `${base}${book.sheets.length > 1 ? ` - ${s.name}` : ''}.csv`);
    } catch (e) { toast(e?.message || t('Could not create the file'), { type: 'error' }); }
  };

  const fnMenu = (group, id, icon = FunctionSquare, className = '') => (
    <Drop id={id} {...P} big icon={icon} label={t(group)} className={className}>
      <div className="sx-fn-list">{FUNCTION_GROUPS[group].map((fn) => <MenuItem key={fn} label={fn} onClick={() => insertFunction(fn)} />)}</div>
    </Drop>
  );

  const home = (
    <>
      <Group label={t('Clipboard')}>
        <div className="wd-drop split big-split" data-menu="paste">
          <button type="button" className="wd-btn big" onMouseDown={keep} onClick={() => pasteFromMenu('all')} aria-label={t('Paste')} data-tip={t('Paste (Ctrl+V)')}><ClipboardPaste size={24} strokeWidth={1.6} /><span className="wd-btn-label">{t('Paste')}</span></button>
          <button type="button" className="wd-btn wd-drop-btn arrow-only under" onMouseDown={keep} onClick={() => setMenu(menu === 'paste' ? null : 'paste')} aria-label={t('Paste options')} aria-expanded={menu === 'paste'}><ChevronDown size={12} /></button>
          {menu === 'paste' && (
            <div className="wd-pop" role="menu" onKeyDown={menuKeys}>
              <MenuItem icon={ClipboardPaste} label={t('Paste')} detail="Ctrl+V" onClick={() => pasteFromMenu('all')} />
              <MenuItem icon={Hash} label={t('Paste Values')} onClick={() => pasteFromMenu('values')} />
              <MenuItem icon={Paintbrush} label={t('Paste Formatting')} onClick={() => pasteFromMenu('formats')} />
              <MenuItem icon={RotateCcw} label={t('Transpose')} onClick={() => pasteFromMenu('transpose')} />
            </div>
          )}
        </div>
        <div className="wd-col">
          <Btn icon={Scissors} label={t('Cut')} tip={t('Cut (Ctrl+X)')} onClick={() => copyCut(true)} />
          <Btn icon={Copy} label={t('Copy')} tip={t('Copy (Ctrl+C)')} onClick={() => copyCut(false)} />
          <Btn icon={Paintbrush} label={t('Format Painter')} tip={t('Format Painter: copy formatting, then select the cells to apply it to')} active={!!painter}
            onClick={() => { if (painter) { setPainter(null); return; } const g = clampRange(s, sel); setPainter({ block: copyBlock(s, g).map((row) => row.map((x) => x.fmt)) }); toast(t('Select the cells to apply the formatting to (Esc to cancel)'), { type: 'info' }); focusGrid(); }} />
        </div>
      </Group>
      <Group label={t('Font')}>
        <div className="wd-rows">
          <div className="wd-row">
            <Combo id="font" {...P} label={t('Font')} value={af.font || DEFAULT_FONT} options={FONTS} width={128} onPick={(v) => fmtSel({ font: v === DEFAULT_FONT ? undefined : v })} render={(f) => <span style={{ fontFamily: FONT_STACK(f) }}>{f}</span>} />
            <Combo id="size" {...P} label={t('Font size')} value={af.size || DEFAULT_SIZE} options={SIZES} width={58} onPick={(v) => { const n = Number(v); if (n >= 1 && n <= 409) fmtSel({ size: n === DEFAULT_SIZE ? undefined : n }); }} />
            <Btn icon={AArrowUp} label={t('Increase Font Size')} onClick={() => growFont(1)} />
            <Btn icon={AArrowDown} label={t('Decrease Font Size')} onClick={() => growFont(-1)} />
          </div>
          <div className="wd-row">
            <Btn icon={Bold} label={t('Bold')} tip={t('Bold (Ctrl+B)')} active={!!af.b} onClick={() => toggle('b')} />
            <Btn icon={Italic} label={t('Italic')} tip={t('Italic (Ctrl+I)')} active={!!af.i} onClick={() => toggle('i')} />
            <Btn icon={Underline} label={t('Underline')} tip={t('Underline (Ctrl+U)')} active={!!af.u} onClick={() => toggle('u')} />
            <Btn icon={Strikethrough} label={t('Strikethrough')} tip={t('Strikethrough (Ctrl+5)')} active={!!af.s} onClick={() => toggle('s')} />
            <Drop id="borders" {...P} icon={Grid3x3} label={t('Borders')}>
              {BORDERS.map(([k, l]) => <MenuItem key={k} icon={k === 'none' ? X : k === 'all' ? Grid3x3 : Square} label={t(l)} onClick={() => { setMenu(null); setBorders(k); }} />)}
            </Drop>
            <Drop id="fill" {...P} icon={PaintBucket} label={t('Fill Color')} swatch={fillColor} main={() => fmtSel({ fill: fillColor })}>
              <Palette none noneLabel={t('No Fill')} onPick={(c) => { setMenu(null); if (c) setFillColor(c); fmtSel({ fill: c || undefined }); }} />
            </Drop>
            <Drop id="fcolor" {...P} icon={Baseline} label={t('Font Color')} swatch={fontColor} main={() => fmtSel({ color: fontColor })}>
              <Palette automatic="#000000" onPick={(c) => { setMenu(null); if (c !== '#000000') setFontColor(c); fmtSel({ color: c === '#000000' ? undefined : c }); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label={t('Alignment')}>
        <div className="wd-rows">
          <div className="wd-row">
            <Btn icon={AlignVerticalJustifyStart} label={t('Top Align')} active={af.va === 'top'} onClick={() => fmtSel({ va: 'top' })} />
            <Btn icon={AlignVerticalJustifyCenter} label={t('Middle Align')} active={af.va === 'middle'} onClick={() => fmtSel({ va: 'middle' })} />
            <Btn icon={AlignVerticalJustifyEnd} label={t('Bottom Align')} active={!af.va} onClick={() => fmtSel({ va: undefined })} />
            <Drop id="orient" {...P} icon={MoveVertical} label={t('Orientation')}>
              <MenuItem label={t('Angle Counterclockwise')} onClick={() => { setMenu(null); fmtSel({ rot: 45 }); }} />
              <MenuItem label={t('Angle Clockwise')} onClick={() => { setMenu(null); fmtSel({ rot: -45 }); }} />
              <MenuItem label={t('Rotate Text Up')} onClick={() => { setMenu(null); fmtSel({ rot: 90 }); }} />
              <MenuItem label={t('Rotate Text Down')} onClick={() => { setMenu(null); fmtSel({ rot: -90 }); }} />
              <MenuItem label={t('Reset Rotation')} onClick={() => { setMenu(null); fmtSel({ rot: undefined }); }} />
            </Drop>
            <Btn icon={WrapText} label={t('Wrap Text')} showLabel className="sx-opt-label" active={!!af.wrap} onClick={() => toggle('wrap')} />
          </div>
          <div className="wd-row">
            <Btn icon={AlignLeft} label={t('Align Left')} active={ha === 'left' && !!af.ha} onClick={() => fmtSel({ ha: af.ha === 'left' ? undefined : 'left' })} />
            <Btn icon={AlignCenter} label={t('Center')} active={af.ha === 'center'} onClick={() => fmtSel({ ha: af.ha === 'center' ? undefined : 'center' })} />
            <Btn icon={AlignRight} label={t('Align Right')} active={af.ha === 'right'} onClick={() => fmtSel({ ha: af.ha === 'right' ? undefined : 'right' })} />
            <Btn icon={IndentDecrease} label={t('Decrease Indent')} onClick={() => fmtSel({ indent: Math.max(0, (af.indent || 0) - 1) || undefined })} />
            <Btn icon={IndentIncrease} label={t('Increase Indent')} onClick={() => fmtSel({ indent: Math.min(15, (af.indent || 0) + 1), ...(af.ha ? {} : { ha: 'left' }) })} />
            <Drop id="merge" {...P} icon={TableCellsMerge} label={t('Merge & Center')} showLabel className="sx-opt-label" main={() => merge(mergeAt(act.r, act.c) ? 'unmerge' : 'center')}>
              <MenuItem icon={TableCellsMerge} label={t('Merge & Center')} onClick={() => { setMenu(null); merge('center'); }} />
              <MenuItem icon={MoveHorizontal} label={t('Merge Across')} onClick={() => { setMenu(null); merge('across'); }} />
              <MenuItem icon={Square} label={t('Merge Cells')} onClick={() => { setMenu(null); merge('cells'); }} />
              <MenuItem icon={Grid3x3} label={t('Unmerge Cells')} onClick={() => { setMenu(null); merge('unmerge'); }} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label={t('Number')}>
        <div className="wd-rows">
          <div className="wd-row">
            <div className="wd-drop" data-menu="nf">
              <button type="button" className="sx-nf-btn" onMouseDown={keep} onClick={() => setMenu(menu === 'nf' ? null : 'nf')} aria-label={t('Number Format: {format}', { format: t(nf.label) })} aria-expanded={menu === 'nf'} data-tip={t('Number Format')}>
                <span>{t(nf.label)}</span><ChevronDown size={13} />
              </button>
              {menu === 'nf' && (
                <div className="wd-pop sx-nf-pop" role="menu" onKeyDown={menuKeys}>
                  {NUMBER_FORMATS.map((x) => (
                    <MenuItem key={x.key} label={t(x.label)} active={nf.key === x.key} detail={typeof actVal === 'number' && x.key !== 'general' ? display(actVal, { nf: x.key }).text : t(x.sample)} onClick={() => { setMenu(null); setNumber(x.key, x.dp); }} />
                  ))}
                </div>
              )}
            </div>
          </div>
          <div className="wd-row">
            <Btn icon={DollarSign} label={t('Accounting Number Format ({currency})', { currency: defaultCurrency() })} onClick={() => setNumber('accounting', 2)} active={af.nf === 'accounting'} />
            <Btn icon={Percent} label={t('Percent Style')} tip={t('Percent Style (Ctrl+Shift+%)')} onClick={() => setNumber('percent', 0)} active={af.nf === 'percent'} />
            <Btn label={t('Comma Style')} tip={t('Comma Style')} className="sx-g-comma" onClick={() => setNumber('comma', 2)} active={af.nf === 'comma'} />
            <Btn icon={ArrowLeftFromLine} label={t('Increase Decimal')} className="sx-g-inc" onClick={() => changeDecimals(1)} />
            <Btn icon={ArrowRightFromLine} label={t('Decrease Decimal')} className="sx-g-dec" onClick={() => changeDecimals(-1)} />
          </div>
        </div>
      </Group>
      <Group label={t('Styles')}>
        <Drop id="cf" {...P} big icon={Highlighter} label={t('Conditional Formatting')}>
          <div className="sx-menu-head">{t('Highlight Cells Rules')}</div>
          <MenuItem label={t('Greater Than…')} onClick={cfRule('gt', t('Greater Than'), [{ name: 'a', label: t('Format cells that are GREATER THAN:'), value: '0' }])} />
          <MenuItem label={t('Less Than…')} onClick={cfRule('lt', t('Less Than'), [{ name: 'a', label: t('Format cells that are LESS THAN:'), value: '0' }])} />
          <MenuItem label={t('Between…')} onClick={cfRule('between', t('Between'), [{ name: 'a', label: t('Format cells that are BETWEEN:'), value: '0' }, { name: 'b', label: t('and'), value: '100' }])} />
          <MenuItem label={t('Equal To…')} onClick={cfRule('eq', t('Equal To'), [{ name: 'a', label: t('Format cells that are EQUAL TO:'), value: '' }])} />
          <MenuItem label={t('Greater Than or Equal To…')} onClick={cfRule('ge', t('Greater Than or Equal To'), [{ name: 'a', label: t('Format cells that are GREATER THAN OR EQUAL TO (a value or a formula like =$B$1):'), value: '0' }])} />
          <MenuItem label={t('Less Than or Equal To…')} onClick={cfRule('le', t('Less Than or Equal To'), [{ name: 'a', label: t('Format cells that are LESS THAN OR EQUAL TO (a value or a formula like =$B$1):'), value: '0' }])} />
          <MenuItem label={t('Not Equal To…')} onClick={cfRule('ne', t('Not Equal To'), [{ name: 'a', label: t('Format cells that are NOT EQUAL TO:'), value: '' }])} />
          <MenuItem label={t('Not Between…')} onClick={cfRule('notBetween', t('Not Between'), [{ name: 'a', label: t('Format cells that are NOT BETWEEN:'), value: '0' }, { name: 'b', label: t('and'), value: '100' }])} />
          <MenuItem label={t('Text that Contains…')} onClick={cfRule('text', t('Text That Contains'), [{ name: 'a', label: t('Format cells that contain the text:'), value: '' }])} />
          <MenuItem label={t('Text that Does Not Contain…')} onClick={cfRule('notText', t('Text That Does Not Contain'), [{ name: 'a', label: t('Format cells that do not contain the text:'), value: '' }])} />
          <MenuItem label={t('Text that Begins With…')} onClick={cfRule('begins', t('Text That Begins With'), [{ name: 'a', label: t('Format cells that begin with:'), value: '' }])} />
          <MenuItem label={t('Text that Ends With…')} onClick={cfRule('ends', t('Text That Ends With'), [{ name: 'a', label: t('Format cells that end with:'), value: '' }])} />
          <MenuItem label={t('A Date Occurring…')} onClick={cfRule('period', t('A Date Occurring'), [{ name: 'a', label: t('Format cells that contain a date occurring:'), value: 'today', options: CF_PERIOD_LABELS.map(([k, l]) => [k, t(l)]) }])} />
          <MenuItem label={t('Duplicate Values')} onClick={() => addCf({ type: 'dup', style: 'red' })} />
          <MenuItem label={t('Unique Values')} onClick={() => addCf({ type: 'unique', style: 'green' })} />
          <MenuItem label={t('Blank Cells')} onClick={() => addCf({ type: 'blank', style: 'yellow' })} />
          <MenuItem label={t('Cells with Errors')} onClick={() => addCf({ type: 'errors', style: 'red' })} />
          <div className="sx-menu-head">{t('Top/Bottom Rules')}</div>
          <MenuItem label={t('Top 10 Items')} onClick={() => addCf({ type: 'top', a: 10, style: 'green' })} />
          <MenuItem label={t('Bottom 10 Items')} onClick={() => addCf({ type: 'bottom', a: 10, style: 'red' })} />
          <MenuItem label={t('Above Average')} onClick={() => addCf({ type: 'above', style: 'yellow' })} />
          <MenuItem label={t('Below Average')} onClick={() => addCf({ type: 'below', style: 'red' })} />
          <div className="sx-menu-head">{t('Formula')}</div>
          <MenuItem label={t('Use a Formula to Format Cells…')} onClick={cfRule('formula', t('Use a Formula to Format Cells'), [{ name: 'a', label: t('Format cells where this formula is TRUE (written for the top-left cell, like =$C2>1000):'), value: '=' }])} />
          <div className="sx-menu-head">{t('Data Bars')}</div>
          <div className="sx-swatches">{['#638EC6', '#63C384', '#FF555A', '#FFB628', '#008AEF', '#D6007B'].map((c) => <button key={c} type="button" className="sx-bar-swatch" style={{ '--bar': c }} onMouseDown={keep} onClick={() => addCf({ type: 'bars', color: c })} aria-label={t('Data bar {color}', { color: c })} />)}</div>
          <div className="sx-menu-head">{t('Color Scales')}</div>
          <div className="sx-swatches">{Object.entries(SCALES).map(([k, v]) => <button key={k} type="button" className="sx-scale" style={{ background: `linear-gradient(90deg, ${(v.stops.length === 3 ? [...v.stops].reverse() : v.stops).join(', ')})` }} onMouseDown={keep} onClick={() => addCf({ type: 'scale', scale: k })} aria-label={t(v.label)} data-tip={t(v.label)} />)}</div>
          <div className="wd-sep" />
          <MenuItem icon={Eraser} label={t('Clear Rules from Selected Cells')} onClick={() => { setMenu(null); mutate((sh) => { sh.cf = sh.cf.filter((r) => [r.range, ...(r.more || [])].every((g) => !g || g.r2 < sel.r1 || g.r1 > sel.r2 || g.c2 < sel.c1 || g.c1 > sel.c2)); }); }} />
          <MenuItem icon={Eraser} label={t('Clear Rules from Entire Sheet')} onClick={() => { setMenu(null); mutate((sh) => { sh.cf = []; }); }} />
        </Drop>
        <Drop id="table" {...P} big icon={Table} label={t('Format as Table')}>
          <div className="sx-table-styles">
            {TABLE_STYLES.map((ts) => (
              <button key={ts.name} type="button" className="sx-table-style" onMouseDown={keep} onClick={() => { setMenu(null); formatAsTable(ts); }} aria-label={t(ts.name)} data-tip={t(ts.name)}>
                <span style={{ background: ts.head }} /><span style={{ background: ts.band }} /><span /><span style={{ background: ts.band }} />
              </button>
            ))}
          </div>
        </Drop>
        <Drop id="cellstyles" {...P} big icon={PaletteIcon} label={t('Cell Styles')}>
          <div className="sx-cell-styles">
            {CELL_STYLES.map((g) => (
              <div key={g.group}>
                <div className="sx-menu-head">{t(g.group)}</div>
                <div className="sx-cs-grid">
                  {g.items.map(([n, st]) => (
                    <button key={n} type="button" className="sx-cs" onMouseDown={keep} onClick={() => { setMenu(null); applyCellStyle(st); }}
                      style={{ background: st?.fill, color: st?.color, fontWeight: st?.b ? 700 : undefined, fontSize: st?.size ? Math.min(15, st.size) : undefined, borderBottom: st?.bd?.b ? BORDER_CSS[st.bd.b] : undefined }}>{t(n)}</button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Drop>
      </Group>
      <Group label={t('Cells')}>
        <div className="wd-col wide">
          <Drop id="ins" {...P} icon={Plus} label={t('Insert')} showLabel>
            <MenuItem icon={Rows3} label={t('Insert Sheet Rows')} onClick={() => { setMenu(null); insertAxis('row'); }} />
            <MenuItem icon={Columns3} label={t('Insert Sheet Columns')} onClick={() => { setMenu(null); insertAxis('col'); }} />
            <MenuItem icon={Plus} label={t('Insert Sheet')} onClick={() => { setMenu(null); addSheet(); }} />
          </Drop>
          <Drop id="del" {...P} icon={Trash2} label={t('Delete')} showLabel>
            <MenuItem icon={Rows3} label={t('Delete Sheet Rows')} onClick={() => { setMenu(null); deleteAxis('row'); }} />
            <MenuItem icon={Columns3} label={t('Delete Sheet Columns')} onClick={() => { setMenu(null); deleteAxis('col'); }} />
            <MenuItem icon={Trash2} label={t('Delete Sheet')} onClick={() => { setMenu(null); deleteSheet(si); }} />
          </Drop>
          <Drop id="format" {...P} icon={Settings2} label={t('Format')} showLabel>
            <div className="sx-menu-head">{t('Cell Size')}</div>
            <MenuItem icon={MoveVertical} label={t('Row Height…')} onClick={() => sizeDialog('row')} />
            <MenuItem label={t('AutoFit Row Height')} onClick={() => { setMenu(null); mutate((sh) => { for (let r = sel.r1; r <= Math.min(sel.r2, nRows - 1); r++) delete sh.rowH[r]; }); }} />
            <MenuItem icon={MoveHorizontal} label={t('Column Width…')} onClick={() => sizeDialog('col')} />
            <MenuItem label={t('AutoFit Column Width')} onClick={() => { setMenu(null); autofitCols(range(sel.c1, Math.min(sel.c2, nCols - 1))); }} />
            <div className="sx-menu-head">{t('Visibility')}</div>
            <MenuItem label={t('Hide Rows')} onClick={() => hideAxis('row', true)} />
            <MenuItem label={t('Hide Columns')} onClick={() => hideAxis('col', true)} />
            <MenuItem label={t('Unhide Rows')} onClick={() => hideAxis('row', false)} />
            <MenuItem label={t('Unhide Columns')} onClick={() => hideAxis('col', false)} />
            <div className="sx-menu-head">{t('Organize Sheets')}</div>
            <MenuItem label={t('Rename Sheet')} onClick={() => { setMenu(null); setRenaming(si); }} />
          </Drop>
        </div>
      </Group>
      <Group label={t('Editing')}>
        <div className="wd-rows">
          <div className="wd-row">
            <Drop id="sum" {...P} icon={Sigma} label={t('AutoSum')} tip={t('AutoSum (Alt+=)')} main={() => autoSum('SUM')}>
              {[['SUM', t('Sum')], ['AVERAGE', t('Average')], ['COUNT', t('Count Numbers')], ['MAX', t('Max')], ['MIN', t('Min')]].map(([fn, l]) => <MenuItem key={fn} label={l} onClick={() => { setMenu(null); autoSum(fn); }} />)}
            </Drop>
            <Drop id="sortf" {...P} icon={ArrowDownAZ} label={t('Sort & Filter')} showLabel>
              <MenuItem icon={ArrowDownAZ} label={t('Sort A to Z')} onClick={() => { setMenu(null); sort(false); }} />
              <MenuItem icon={ArrowUpAZ} label={t('Sort Z to A')} onClick={() => { setMenu(null); sort(true); }} />
              <div className="wd-sep" />
              <MenuItem icon={Filter} label={t('Filter')} detail="Ctrl+Shift+L" active={!!s.filter} onClick={() => { setMenu(null); toggleFilter(); }} />
              <MenuItem icon={FilterX} label={t('Clear')} onClick={() => { setMenu(null); if (s.filter) mutate((sh) => { sh.filter.hide = {}; }); }} />
            </Drop>
          </div>
          <div className="wd-row">
            <Drop id="fillm" {...P} icon={ArrowDown} label={t('Fill (editing)') === 'Fill (editing)' ? 'Fill' : t('Fill (editing)')}>
              <MenuItem icon={ArrowDown} label={t('Down')} detail="Ctrl+D" onClick={() => { setMenu(null); fillDir('down'); }} />
              <MenuItem icon={ArrowRight} label={t('Right')} detail="Ctrl+R" onClick={() => { setMenu(null); fillDir('right'); }} />
              <MenuItem icon={ArrowUp} label={t('Up')} onClick={() => { setMenu(null); fillDir('up'); }} />
              <MenuItem icon={ArrowLeft} label={t('Left')} onClick={() => { setMenu(null); fillDir('left'); }} />
            </Drop>
            <Drop id="clear" {...P} icon={Eraser} label={t('Clear')}>
              <MenuItem icon={Eraser} label={t('Clear All')} onClick={() => { setMenu(null); clearSel('all'); }} />
              <MenuItem icon={Paintbrush} label={t('Clear Formats')} onClick={() => { setMenu(null); clearSel('formats'); }} />
              <MenuItem icon={Type} label={t('Clear Contents')} detail={deleteKeyLabel()} onClick={() => { setMenu(null); clearSel('contents'); }} />
            </Drop>
            <Drop id="findsel" {...P} icon={Search} label={t('Find & Select')} showLabel>
              <MenuItem icon={Search} label={t('Find…')} detail="Ctrl+F" onClick={() => { setMenu(null); openFind(false); }} />
              <MenuItem icon={Replace} label={t('Replace…')} detail="Ctrl+H" onClick={() => { setMenu(null); openFind(true); }} />
              <MenuItem label={t('Go To…')} detail="Ctrl+G" onClick={() => { setMenu(null); nameBox.current?.focus(); }} />
            </Drop>
          </div>
        </div>
      </Group>
    </>
  );

  /** Phones: one row of the most-used tools instead of the ribbon; More opens the whole ribbon from the bottom. */
  const phoneBar = () => (
    <div className="sx-mtool" role="toolbar" aria-label={t('Quick tools')}>
      <Btn icon={Undo2} label={t('Undo')} onClick={undo} disabled={!hist.undo} />
      <Btn icon={Redo2} label={t('Redo')} onClick={redo} disabled={!hist.redo} />
      <span className="sx-mtool-sep" aria-hidden="true" />
      <Btn icon={SquarePen} label={t('Edit cell')} onClick={editInBar} />
      <Btn icon={Bold} label={t('Bold')} active={!!af.b} onClick={() => toggle('b')} />
      <Btn icon={Italic} label={t('Italic')} active={!!af.i} onClick={() => toggle('i')} />
      <Drop id="m-fill" {...P} icon={PaintBucket} label={t('Fill Color')} swatch={fillColor} main={() => fmtSel({ fill: fillColor })}>
        <Palette none noneLabel={t('No Fill')} onPick={(c) => { setMenu(null); if (c) setFillColor(c); fmtSel({ fill: c || undefined }); }} />
      </Drop>
      <Drop id="m-fcolor" {...P} icon={Baseline} label={t('Font Color')} swatch={fontColor} main={() => fmtSel({ color: fontColor })}>
        <Palette automatic="#000000" onPick={(c) => { setMenu(null); if (c !== '#000000') setFontColor(c); fmtSel({ color: c === '#000000' ? undefined : c }); }} />
      </Drop>
      <Drop id="m-nf" {...P} icon={Hash} label={t('Number Format')}>
        {NUMBER_FORMATS.map((x) => (
          <MenuItem key={x.key} label={t(x.label)} active={nf.key === x.key} detail={typeof actVal === 'number' && x.key !== 'general' ? display(actVal, { nf: x.key }).text : t(x.sample)} onClick={() => { setMenu(null); setNumber(x.key, x.dp); }} />
        ))}
      </Drop>
      <Drop id="m-align" {...P} icon={af.ha === 'center' ? AlignCenter : af.ha === 'right' ? AlignRight : AlignLeft} label={t('Alignment')}>
        <MenuItem icon={AlignLeft} label={t('Align Left')} active={af.ha === 'left'} onClick={() => { setMenu(null); fmtSel({ ha: af.ha === 'left' ? undefined : 'left' }); }} />
        <MenuItem icon={AlignCenter} label={t('Center (alignment)') === 'Center (alignment)' ? 'Center' : t('Center (alignment)')} active={af.ha === 'center'} onClick={() => { setMenu(null); fmtSel({ ha: af.ha === 'center' ? undefined : 'center' }); }} />
        <MenuItem icon={AlignRight} label={t('Align Right')} active={af.ha === 'right'} onClick={() => { setMenu(null); fmtSel({ ha: af.ha === 'right' ? undefined : 'right' }); }} />
        <div className="wd-sep" />
        <MenuItem icon={AlignVerticalJustifyStart} label={t('Top Align')} active={af.va === 'top'} onClick={() => { setMenu(null); fmtSel({ va: 'top' }); }} />
        <MenuItem icon={AlignVerticalJustifyCenter} label={t('Middle Align')} active={af.va === 'middle'} onClick={() => { setMenu(null); fmtSel({ va: 'middle' }); }} />
        <MenuItem icon={AlignVerticalJustifyEnd} label={t('Bottom Align')} active={!af.va} onClick={() => { setMenu(null); fmtSel({ va: undefined }); }} />
        <div className="wd-sep" />
        <MenuItem icon={WrapText} label={t('Wrap Text')} active={!!af.wrap} onClick={() => { setMenu(null); toggle('wrap'); }} />
        <MenuItem icon={TableCellsMerge} label={mergeAt(act.r, act.c) ? t('Unmerge Cells') : t('Merge & Center')} onClick={() => { setMenu(null); merge(mergeAt(act.r, act.c) ? 'unmerge' : 'center'); }} />
      </Drop>
      <Drop id="m-sort" {...P} icon={ArrowDownAZ} label={t('Sort & Filter')}>
        <MenuItem icon={ArrowDownAZ} label={t('Sort A to Z')} onClick={() => { setMenu(null); sort(false); }} />
        <MenuItem icon={ArrowUpAZ} label={t('Sort Z to A')} onClick={() => { setMenu(null); sort(true); }} />
        <div className="wd-sep" />
        <MenuItem icon={Filter} label={t('Filter')} active={!!s.filter} onClick={() => { setMenu(null); toggleFilter(); }} />
        <MenuItem icon={FilterX} label={t('Clear')} onClick={() => { setMenu(null); if (s.filter) mutate((sh) => { sh.filter.hide = {}; }); }} />
      </Drop>
      <Drop id="m-ins" {...P} icon={Plus} label={t('Insert')}>
        <MenuItem icon={Rows3} label={t('Insert Sheet Rows')} onClick={() => { setMenu(null); insertAxis('row'); }} />
        <MenuItem icon={Columns3} label={t('Insert Sheet Columns')} onClick={() => { setMenu(null); insertAxis('col'); }} />
        <MenuItem icon={Plus} label={t('Insert Sheet')} onClick={() => { setMenu(null); addSheet(); }} />
        <div className="wd-sep" />
        <MenuItem icon={ArrowDown} label={t('Fill Down')} onClick={() => { setMenu(null); fillDir('down'); }} />
        <MenuItem icon={ArrowRight} label={t('Fill Right')} onClick={() => { setMenu(null); fillDir('right'); }} />
      </Drop>
      <Drop id="m-del" {...P} icon={Trash2} label={t('Delete')}>
        <MenuItem icon={Rows3} label={t('Delete Sheet Rows')} onClick={() => { setMenu(null); deleteAxis('row'); }} />
        <MenuItem icon={Columns3} label={t('Delete Sheet Columns')} onClick={() => { setMenu(null); deleteAxis('col'); }} />
        <MenuItem icon={Eraser} label={t('Clear Contents')} onClick={() => { setMenu(null); clearSel('contents'); }} />
      </Drop>
      <Drop id="m-fx" {...P} icon={Sigma} label={t('Functions')}>
        {[['SUM', t('Sum')], ['AVERAGE', t('Average')], ['COUNT', t('Count Numbers')], ['MAX', t('Max')], ['MIN', t('Min')]].map(([fn, l]) => <MenuItem key={fn} icon={Sigma} label={l} onClick={() => { setMenu(null); autoSum(fn); }} />)}
        <div className="wd-sep" />
        <MenuItem icon={FunctionSquare} label={t('Insert Function…')} onClick={() => { setMenu(null); setXd({ type: 'insertFn' }); }} />
      </Drop>
      <Btn icon={Ellipsis} label={t('More tools')} active={mMore} onClick={() => { setMenu(null); setMMore(true); }} />
    </div>
  );

  const shapeGroups = [...new Set(SHAPES.map((x) => x.group))];
  const insertTab = (
    <>
      <Group label={t('Tables')}>
        <Drop id="pivot" {...P} big icon={Table2} label={t('PivotTable')} tip={t('Summarize data with a PivotTable')}>
          <MenuItem icon={Table} label={t('From Table/Range')} onClick={openPivot} />
        </Drop>
        <Drop id="table2" {...P} big icon={Table} label={t('Table')}>
          <div className="sx-table-styles">
            {TABLE_STYLES.map((ts) => (
              <button key={ts.name} type="button" className="sx-table-style" onMouseDown={keep} onClick={() => { setMenu(null); formatAsTable(ts); }} aria-label={t(ts.name)} data-tip={t(ts.name)}>
                <span style={{ background: ts.head }} /><span style={{ background: ts.band }} /><span /><span style={{ background: ts.band }} />
              </button>
            ))}
          </div>
        </Drop>
      </Group>
      <Group label={t('Illustrations')}>
        <Btn big icon={ImageIcon} label={t('Pictures')} tip={t('Insert a picture from this device')} onClick={() => picInput.current?.click()} />
        <Drop id="shapes" {...P} big icon={Shapes} label={t('Shapes')} wide>
          <div className="sx-gallery">
            {shapeGroups.map((g) => (
              <div key={g}>
                <div className="wd-pal-title">{t(g)}</div>
                <div className="sx-shape-grid">
                  {SHAPES.filter((x) => x.group === g && !x.hidden).map((x) => (
                    <button key={x.id} type="button" className="sx-shape-btn" onMouseDown={keep} onClick={() => insertShape(x.id)} aria-label={t(x.label)} data-tip={t(x.label)}>
                      <svg width="22" height="22" viewBox="-2 -2 24 24" aria-hidden="true"><path d={x.d(20, 20)} fill={x.line ? 'none' : 'currentColor'} fillOpacity="0.18" stroke="currentColor" strokeWidth="1.4" /></svg>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Drop>
        <Drop id="icons" {...P} big icon={Smile} label={t('Icons')} wide>
          <div className="sx-icon-grid">
            {Object.entries(ICONS).map(([n, I]) => (
              <button key={n} type="button" className="sx-shape-btn" onMouseDown={keep} onClick={() => insertIcon(n)} aria-label={t(n)} data-tip={t(n)}><I size={20} /></button>
            ))}
          </div>
        </Drop>
      </Group>
      <Group label={t('Charts')}>
        <Btn big icon={ChartColumn} label={t('Recommended Charts')} className="sx-wrap-label" tip={t('Insert the chart that best fits the selected data')} onClick={() => insertChart('recommended')} />
        <div className="wd-rows">
          <div className="wd-row">
            <Drop id="ch-col" {...P} icon={ChartColumn} label={t('Insert Column or Bar Chart')}>
              <MenuItem icon={ChartColumn} label={t('Clustered Column')} onClick={() => insertChart('column')} />
              <MenuItem icon={ChartBar} label={t('Clustered Bar')} onClick={() => insertChart('bar')} />
            </Drop>
            <Drop id="ch-line" {...P} icon={ChartLine} label={t('Insert Line or Area Chart')}>
              <MenuItem icon={ChartLine} label={t('Line')} onClick={() => insertChart('line')} />
              <MenuItem icon={ChartArea} label={t('Area')} onClick={() => insertChart('area')} />
            </Drop>
          </div>
          <div className="wd-row">
            <Drop id="ch-pie" {...P} icon={ChartPie} label={t('Insert Pie or Doughnut Chart')}>
              <MenuItem icon={ChartPie} label={t('Pie')} onClick={() => insertChart('pie')} />
              <MenuItem icon={ChartPie} label={t('Doughnut')} onClick={() => insertChart('doughnut')} />
            </Drop>
            <Drop id="ch-sc" {...P} icon={ChartScatter} label={t('Insert Scatter Chart')}>
              <MenuItem icon={ChartScatter} label={t('Scatter')} onClick={() => insertChart('scatter')} />
            </Drop>
          </div>
        </div>
      </Group>
      <Group label={t('Sparklines')}>
        <Btn big icon={ChartLine} label={t('Line')} tip={t('Insert a line sparkline in a cell')} onClick={() => sparkDialog('line')} />
        <Btn big icon={ChartColumn} label={t('Column')} tip={t('Insert a column sparkline in a cell')} onClick={() => sparkDialog('column')} />
        <Btn big icon={ChartNoAxesColumn} label={t('Win/Loss')} tip={t('Insert a win/loss sparkline in a cell')} onClick={() => sparkDialog('winloss')} />
      </Group>
      <Group label={t('Filters')}>
        <Btn big icon={Filter} label={t('Filter')} tip={t('Filter (Ctrl+Shift+L)')} active={!!s.filter} onClick={toggleFilter} />
      </Group>
      <Group label={t('Links')}>
        <Btn big icon={Link2} label={t('Link')} tip={t('Insert a link (web page or email)')} onClick={linkDialog} />
      </Group>
      <Group label={t('Comments')}>
        <Btn big icon={MessageSquarePlus} label={t('Comment (noun)') === 'Comment (noun)' ? 'Comment' : t('Comment (noun)')} tip={t('New Comment (Ctrl+Alt+M)')} onClick={() => newComment()} />
      </Group>
      <Group label={t('Text')}>
        <Drop id="text" {...P} big icon={Type} label={t('Text')}>
          <MenuItem icon={TextCursorInput} label={t('Text Box')} onClick={insertTextBox} />
          <MenuItem icon={PanelBottom} label={t('Header & Footer')} onClick={headerFooter} />
          <MenuItem icon={WholeWord} label={t('WordArt')} onClick={insertWordArt} />
        </Drop>
      </Group>
      <Group label={t('Symbols')}>
        <Btn big icon={Omega} label={t('Symbol')} tip={t('Insert a symbol')} onClick={() => { setMenu(null); setXd({ type: 'symbol' }); }} />
      </Group>
    </>
  );
  // Rows / columns / sheets are on Home → Cells, functions on the Formulas tab; dates and times live here for search.
  const insertToday = () => { const t = new Date(); mutate((sh) => writeCell(sh, act.r, act.c, `${t.getMonth() + 1}/${t.getDate()}/${t.getFullYear()}`)); };
  const insertNow = () => { const t = new Date(); mutate((sh) => writeCell(sh, act.r, act.c, `${t.getHours()}:${String(t.getMinutes()).padStart(2, '0')}`)); };

  const toolBtn = (id, Icon, label, tip) => (
    <button type="button" className={`wd-btn big sx-draw-tool ${drawTool === id ? 'on' : ''}`} onMouseDown={keep} onClick={() => pickTool(id)} aria-pressed={drawTool === id} aria-label={label} data-tip={tip || label}>
      <Icon size={26} strokeWidth={1.5} />
    </button>
  );
  const drawTab = (
    <>
      <Group label={t('Undo')}>
        <div className="wd-col">
          <Btn icon={Undo2} label={t('Undo')} tip={t('Undo (Ctrl+Z)')} onClick={undo} disabled={!hist.undo} />
          <Btn icon={Redo2} label={t('Redo')} tip={t('Redo (Ctrl+Y)')} onClick={redo} disabled={!hist.redo} />
        </div>
      </Group>
      <Group label={t('Drawing Tools')} className="sx-draw-group">
        {toolBtn(null, MousePointer2, t('Select'), t('Select (Esc): work with cells and objects'))}
        {toolBtn('lasso', Lasso, t('Lasso Select'), t('Lasso Select: circle ink to move or delete it'))}
        {toolBtn('eraser', Eraser, t('Eraser'), t('Eraser: drag over strokes to remove them'))}
        {pens.map((p) => {
          const id = `pen-${p.id}`;
          const on = drawTool === p.id;
          return (
            <div key={p.id} className="wd-drop" data-menu={id}>
              <button type="button" className={`sx-pen ${on ? 'on' : ''}`} onMouseDown={keep} aria-pressed={on} aria-haspopup={on ? 'true' : undefined} aria-expanded={on ? menu === id : undefined}
                aria-label={on ? t('{pen}, {color}, {size} pt (click for thickness and colour)', { pen: t(KIND_LABEL[p.kind]), color: p.color, size: p.size }) : t('{pen}, {color}, {size} pt', { pen: t(KIND_LABEL[p.kind]), color: p.color, size: p.size })} data-tip={on ? t('Thickness and colour') : t(KIND_LABEL[p.kind])}
                onClick={() => (on ? setMenu(menu === id ? null : id) : pickTool(p.id))}>
                <PenIcon kind={p.kind} color={p.color} />
                <span className="sx-pen-size" style={{ width: Math.min(18, Math.max(3, p.size)), height: Math.min(18, Math.max(3, p.size)), background: p.color }} />
              </button>
              {menu === id && (
                <div className="wd-pop sx-pen-pop" role="menu" onKeyDown={menuKeys}>
                  <div className="wd-pal-title">{t('Thickness')}</div>
                  <div className="sx-pen-sizes">
                    {PEN_SIZES[p.kind].map((n) => (
                      <button key={n} type="button" className={`sx-pen-sizebtn ${p.size === n ? 'on' : ''}`} onMouseDown={keep} onClick={() => updatePen(p.id, { size: n })} aria-label={`${n} pt`} aria-pressed={p.size === n}>
                        <span style={{ width: Math.min(22, n + 2), height: Math.min(22, n + 2), background: p.color, opacity: p.kind === 'highlighter' ? 0.6 : 1 }} />
                      </button>
                    ))}
                  </div>
                  <div className="wd-pal-title">{t('Colors')}</div>
                  <div className="sx-pen-colors">
                    {PEN_COLORS.map((c) => <button key={c} type="button" className={`wd-color ${p.color.toUpperCase() === c ? 'on' : ''}`} style={{ background: c }} onMouseDown={keep} onClick={() => updatePen(p.id, { color: c })} aria-label={c} />)}
                  </div>
                  <label className="wd-menu-item wd-custom-color"><span className="wd-chip rainbow" /> {t('More Colors…')}<input type="color" value={p.color} onChange={(e) => updatePen(p.id, { color: e.target.value })} aria-label={t('Pick a custom colour')} /></label>
                  {p.custom && <MenuItem icon={Trash2} label={t('Remove pen')} onClick={() => { setMenu(null); setPens(pens.filter((x) => x.id !== p.id)); setDrawTool(null); }} />}
                </div>
              )}
            </div>
          );
        })}
        <Drop id="addpen" {...P} big icon={Plus} label={t('Add')} tip={t('Add a pen, pencil or highlighter')}>
          <MenuItem icon={PenLine} label={t('Pen')} onClick={() => addPen('pen')} />
          <MenuItem icon={Pencil} label={t('Pencil')} onClick={() => addPen('pencil')} />
          <MenuItem icon={Highlighter} label={t('Highlighter')} onClick={() => addPen('highlighter')} />
        </Drop>
      </Group>
      <Group label={t('Convert')}>
        <Btn big icon={Shapes} label={t('Ink to Shape')} className="sx-wrap-label" tip={t('While on, drawn circles, rectangles, triangles and lines become shapes')} active={inkToShape}
          onClick={() => { setInkToShape(!inkToShape); if (!inkToShape && !activePen) pickTool(pens[0]?.id || null); }} />
      </Group>
      <Group label={t('Replay')}>
        <Btn big icon={CirclePlay} label={t('Ink Replay')} tip={ink.length ? t('Replay the drawing stroke by stroke') : t('Draw something first')} disabled={!ink.length} onClick={startReplay} />
      </Group>
      <Group label={t('Help')}>
        <Btn big icon={CircleHelp} label={t('Ink Help')} onClick={inkHelp} />
      </Group>
    </>
  );

  const fitOptions = [[0, t('Automatic')], ...[1, 2, 3, 4, 5].map((n) => [n, t('{n, plural, one {# page} other {# pages}}', { n })])];
  const layoutTab = (
    <>
      <Group label={t('Themes')} className="sx-pl">
        <Drop id="themes" {...P} big icon={PaletteIcon} label={t('Themes')}>
          {Object.entries(THEMES).map(([n, th]) => (
            <button key={n} type="button" role="menuitem" className={`wd-menu-item sx-theme-item ${theme.name === n ? 'on' : ''}`} onMouseDown={keep} onClick={() => setTheme({ name: n, ...th })}>
              <span className="sx-theme-swatch">{COLOR_SETS[th.colors].slice(0, 4).map((c) => <span key={c} style={{ background: c }} />)}</span>
              <span className="wd-mi-text"><span style={{ fontFamily: `'${FONT_SETS[th.font]}'` }}>{n}</span><small>{FONT_SETS[th.font]} · {t('Effects: {effects}', { effects: t(EFFECTS[th.effects]) })}</small></span>
            </button>
          ))}
        </Drop>
        <div className="wd-col sx-theme-col">
          <Drop id="tcolors" {...P} icon={Droplets} label={t('Colors')} showLabel>
            {Object.entries(COLOR_SETS).map(([n, cs]) => (
              <button key={n} type="button" role="menuitem" className={`wd-menu-item sx-theme-item ${theme.colorSet === n ? 'on' : ''}`} onMouseDown={keep} onClick={() => setTheme({ colors: n, name: 'Custom' })}>
                <span className="sx-theme-swatch">{cs.map((c) => <span key={c} style={{ background: c }} />)}</span><span className="wd-mi-text"><span>{t(n)}</span></span>
              </button>
            ))}
          </Drop>
          <Drop id="tfonts" {...P} icon={Type} label={t('Fonts')} showLabel>
            {Object.entries(FONT_SETS).map(([n, f]) => <MenuItem key={n} label={n} detail={f} active={theme.fontSet === n} style={{ fontFamily: `'${f}'` }} onClick={() => setTheme({ font: n, name: 'Custom' })} />)}
          </Drop>
          <Drop id="teffects" {...P} icon={Sparkles} label={t('Effects')} showLabel>
            {Object.entries(EFFECTS).map(([k, l]) => <MenuItem key={k} label={t(l)} detail={k === 'none' ? t('Flat objects') : t('Shadows on charts, pictures and shapes')} active={theme.effects === k} onClick={() => setTheme({ effects: k, name: 'Custom' })} />)}
          </Drop>
        </div>
      </Group>
      <Group label={t('Page Setup')} className="sx-pl">
        <Drop id="margins" {...P} big icon={SquareDashed} label={t('Margins')}>
          {Object.entries(MARGINS).map(([k, m]) => <MenuItem key={k} label={t(m.label)} detail={t('Top {top}" · Bottom {bottom}" · Left {left}" · Right {right}"', { top: m.t, bottom: m.b, left: m.l, right: m.r })} active={ps.marginKey === k} onClick={() => setPrint({ margins: k })} />)}
          <div className="wd-sep" />
          <MenuItem label={t('Custom Margins…')} active={ps.marginKey === 'custom'} onClick={customMargins} />
        </Drop>
        <Drop id="orient" {...P} big icon={ps.landscape ? RectangleHorizontal : RectangleVertical} label={t('Orientation')}>
          <MenuItem icon={RectangleVertical} label={t('Portrait')} active={!ps.landscape} onClick={() => setPrint({ orient: undefined })} />
          <MenuItem icon={RectangleHorizontal} label={t('Landscape')} active={ps.landscape} onClick={() => setPrint({ orient: 'landscape' })} />
        </Drop>
        <Drop id="psize" {...P} big icon={FileText} label={t('Size')}>
          {Object.entries(PAPER).map(([k, p]) => <MenuItem key={k} label={t(p.label)} detail={p.note} active={ps.size === k} onClick={() => setPrint({ size: k })} />)}
        </Drop>
        <Drop id="parea" {...P} big icon={Printer} label={t('Print Area')}>
          <MenuItem label={t('Set Print Area')} onClick={() => setPrintArea(true)} />
          <MenuItem label={t('Clear Print Area')} onClick={() => setPrintArea(false)} />
          {ps.area && <div className="sx-menu-note">{t('Current: {range}', { range: rangeName(ps.area) })}</div>}
        </Drop>
        <Drop id="breaks" {...P} big icon={SeparatorHorizontal} label={t('Breaks')}>
          <MenuItem label={t('Insert Page Break')} onClick={() => pageBreak('insert')} />
          <MenuItem label={t('Remove Page Break')} onClick={() => pageBreak('remove')} />
          <MenuItem label={t('Reset All Page Breaks')} onClick={() => pageBreak('reset')} />
        </Drop>
        {s.bg
          ? <Btn big icon={ImageOff} label={t('Delete Background')} className="sx-wrap-label" onClick={() => mutate((sh) => { delete sh.bg; })} />
          : <Btn big icon={ImagePlus} label={t('Background')} tip={t('Show a picture behind the cells (on screen only, as in Excel)')} onClick={() => bgInput.current?.click()} />}
        <Btn big icon={TableProperties} label={t('Print Titles')} tip={t('Rows to repeat at the top of every printed page')} active={!!ps.titles} onClick={printTitles} />
      </Group>
      <Group label={t('Scale to Fit')} className="sx-pl">
        <div className="wd-rows sx-fit">
          <label className="sx-fit-row"><MoveHorizontal size={15} aria-hidden="true" /> {t('Width:')}
            <select className="select" value={ps.fitW} onChange={(e) => setPrint({ fitW: Number(e.target.value) || undefined })}>{fitOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
          <label className="sx-fit-row"><MoveVertical size={15} aria-hidden="true" /> {t('Height:')}
            <select className="select" value={ps.fitH} onChange={(e) => setPrint({ fitH: Number(e.target.value) || undefined })}>{fitOptions.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </label>
          <label className="sx-fit-row"><Scaling size={15} aria-hidden="true" /> {t('Scale:')}
            <span className="sx-fit-pct"><input className="input" type="number" min="10" max="400" step="5" value={ps.scale} disabled={!!(ps.fitW || ps.fitH)} title={ps.fitW || ps.fitH ? t('Set Width and Height to Automatic to use a scale') : undefined}
              onChange={(e) => { const n = Math.round(Number(e.target.value)); if (n >= 10 && n <= 400) setPrint({ scale: n === 100 ? undefined : n }); }} />
            %</span>
          </label>
        </div>
      </Group>
      <Group label={t('Sheet Options')} className="sx-pl">
        <div className="sx-sheetopts">
          <div className="sx-so-col"><div className="sx-so-head">{t('Gridlines')}</div>
            <label className="sx-check"><input type="checkbox" checked={s.grid !== false} onChange={() => mutate((sh) => { sh.grid = sh.grid === false; })} /> {t('View (sheet option)') === 'View (sheet option)' ? 'View' : t('View (sheet option)')}</label>
            <label className="sx-check"><input type="checkbox" checked={!!ps.gridlines} onChange={(e) => setPrint({ gridlines: e.target.checked || undefined })} /> {t('Print')}</label>
          </div>
          <div className="sx-so-col"><div className="sx-so-head">{t('Headings (sheet option)') === 'Headings (sheet option)' ? 'Headings' : t('Headings (sheet option)')}</div>
            <label className="sx-check"><input type="checkbox" checked={headings} onChange={() => setHeadings(!headings)} /> {t('View (sheet option)') === 'View (sheet option)' ? 'View' : t('View (sheet option)')}</label>
            <label className="sx-check"><input type="checkbox" checked={!!ps.headings} onChange={(e) => setPrint({ headings: e.target.checked || undefined })} /> {t('Print')}</label>
          </div>
        </div>
      </Group>
      <Group label={t('Arrange')} className="sx-pl">
        <Drop id="fwd" {...P} big icon={BringToFront} label={t('Bring Forward')} className="sx-wrap-drop">
          <MenuItem icon={ArrowUp} label={t('Bring Forward')} onClick={arr((l) => stepObjects(l.map((o) => o.id), 1))} />
          <MenuItem icon={BringToFront} label={t('Bring to Front')} onClick={arr((l) => toEdge(l.map((o) => o.id), true))} />
        </Drop>
        <Drop id="bwd" {...P} big icon={SendToBack} label={t('Send Backward')} className="sx-wrap-drop">
          <MenuItem icon={ArrowDown} label={t('Send Backward')} onClick={arr((l) => stepObjects(l.map((o) => o.id), -1))} />
          <MenuItem icon={SendToBack} label={t('Send to Back')} onClick={arr((l) => toEdge(l.map((o) => o.id), false))} />
        </Drop>
        <Btn big icon={PanelRight} label={t('Selection Pane')} className="sx-wrap-drop" active={selPane} tip={t('List the charts, pictures and shapes on this sheet')} onClick={() => setSelPane(!selPane)} />
        <Drop id="align" {...P} big icon={AlignStartVertical} label={t('Align')} tip={t('Align objects (select two or more with Shift+click)')}>
          <MenuItem icon={AlignStartVertical} label={t('Align Left')} onClick={() => alignObjects('left')} />
          <MenuItem icon={AlignCenterVertical} label={t('Align Center')} onClick={() => alignObjects('center')} />
          <MenuItem icon={AlignEndVertical} label={t('Align Right')} onClick={() => alignObjects('right')} />
          <div className="wd-sep" />
          <MenuItem icon={AlignStartHorizontal} label={t('Align Top')} onClick={() => alignObjects('top')} />
          <MenuItem icon={AlignCenterHorizontal} label={t('Align Middle')} onClick={() => alignObjects('middle')} />
          <MenuItem icon={AlignEndHorizontal} label={t('Align Bottom')} onClick={() => alignObjects('bottom')} />
          <div className="wd-sep" />
          <MenuItem icon={AlignHorizontalDistributeCenter} label={t('Distribute Horizontally')} onClick={() => alignObjects('distH')} />
          <MenuItem icon={AlignVerticalDistributeCenter} label={t('Distribute Vertically')} onClick={() => alignObjects('distV')} />
          <div className="wd-sep" />
          <MenuItem icon={Magnet} label={t('Snap to Grid')} active={snapGrid} onClick={() => { setMenu(null); setSnapGrid(!snapGrid); toast(snapGrid ? t('Snap to Grid is off') : t('Snap to Grid is on: objects stick to cell borders while you drag'), { type: 'info' }); }} />
          <MenuItem icon={Grid2x2} label={t('Align to Nearest Cell')} onClick={arr((l) => patchEach(l, (o) => ({ x: snapX(o.x), y: snapY(o.y) })))} />
        </Drop>
        <Drop id="group" {...P} big icon={GroupIcon} label={t('Group')} tip={t('Group objects so they move together (select two or more with Shift+click)')}>
          <MenuItem icon={GroupIcon} label={t('Group')} onClick={groupObjects} />
          <MenuItem icon={Ungroup} label={t('Ungroup')} onClick={ungroupObjects} />
        </Drop>
        <Drop id="rotate" {...P} big icon={RotateCw} label={t('Rotate')}>
          <MenuItem icon={RotateCw} label={t('Rotate Right 90°')} onClick={() => rotateObject('right')} />
          <MenuItem icon={RotateCcw} label={t('Rotate Left 90°')} onClick={() => rotateObject('left')} />
          <MenuItem icon={FlipVertical2} label={t('Flip Vertical')} onClick={() => rotateObject('flipV')} />
          <MenuItem icon={FlipHorizontal2} label={t('Flip Horizontal')} onClick={() => rotateObject('flipH')} />
        </Drop>
      </Group>
    </>
  );

  const formulasTab = (
    <>
      <Group label={t('Function Library')} className="sx-pl sx-fx">
        <Btn big icon={SquareFunction} label={t('Insert Function')} tip={t('Insert Function (Shift+F3)')} onClick={() => { setMenu(null); setXd({ type: 'insertFn' }); }} />
        <Drop id="fsum" {...P} big icon={Sigma} label={t('AutoSum')}>
          {[['SUM', t('Sum')], ['AVERAGE', t('Average')], ['COUNT', t('Count Numbers')], ['MAX', t('Max')], ['MIN', t('Min')]].map(([fn, l]) => <MenuItem key={fn} label={l} onClick={() => sumWith(fn)} />)}
          <div className="wd-sep" />
          <MenuItem label={t('More Functions…')} onClick={() => { setMenu(null); setXd({ type: 'insertFn' }); }} />
        </Drop>
        <Drop id="frecent" {...P} big icon={History} label={t('Recently Used')}>
          {recentFns.length ? recentFns.map((fn) => <MenuItem key={fn} label={fn} onClick={() => insertFunction(fn)} />) : <div className="sx-menu-note">{t('Functions you use will appear here.')}</div>}
          <div className="wd-sep" />
          <MenuItem label={t('Insert Function…')} onClick={() => { setMenu(null); setXd({ type: 'insertFn' }); }} />
        </Drop>
        {fnMenu('Financial', 'fg-fin', Landmark)}
        {fnMenu('Logical', 'fg-log', ToggleLeft)}
        {fnMenu('Text', 'fg-txt', Type)}
        {fnMenu('Date & Time', 'fg-date', CalendarClock)}
        {fnMenu('Lookup & Reference', 'fg-look', SearchCode, 'sx-fx-wide')}
        {fnMenu('Math & Trig', 'fg-math', Pi)}
        <Drop id="fg-more" {...P} big icon={Ellipsis} label={t('More Functions')}>
          {['Statistical', 'Information'].map((g) => (
            <div key={g}>
              <div className="sx-menu-head">{t(g)}</div>
              <div className="sx-fn-list">{FUNCTION_GROUPS[g].map((fn) => <MenuItem key={fn} label={fn} onClick={() => insertFunction(fn)} />)}</div>
            </div>
          ))}
        </Drop>
      </Group>
      <Group label={t('Defined Names')} className="sx-pl">
        <Btn big icon={Tags} label={t('Name Manager')} tip={t('Name Manager (Ctrl+F3): create, edit and delete names')} onClick={() => { setMenu(null); setXd({ type: 'names' }); }} />
        <div className="wd-col sx-theme-col">
          <Btn icon={Tag} label={t('Define Name')} showLabel tip={t('Name the selected cells')} onClick={() => defineName()} />
          <Drop id="usename" {...P} icon={TextCursorInput} label={t('Use in Formula')} showLabel>
            {Object.keys(names).length ? Object.keys(names).sort().filter((k) => names[k].sheet == null || names[k].sheet === s.name).map((k) => <MenuItem key={k} label={names[k].name} detail={`=${names[k].ref}`} onClick={() => insertName(names[k].name)} />)
              : <div className="sx-menu-note">{t('No names yet. Use Define Name first.')}</div>}
          </Drop>
          <Btn icon={TableProperties} label={t('Create from Selection')} showLabel tip={t('Name ranges using their row or column labels')} onClick={openCreateNames} />
        </div>
      </Group>
      <Group label={t('Formula Auditing')} className="sx-pl">
        <div className="wd-col sx-theme-col">
          <Btn icon={CornerDownRight} label={t('Trace Precedents')} showLabel tip={t('Show arrows from the cells this formula uses (click again for the next level)')} onClick={() => tracePrecedents()} />
          <Btn icon={CornerUpRight} label={t('Trace Dependents')} showLabel tip={t('Show arrows to the formulas that use this cell (click again for the next level)')} onClick={traceDependents} />
          <Drop id="rmarrows" {...P} icon={Eraser} label={t('Remove Arrows')} showLabel>
            <MenuItem label={t('Remove Arrows')} onClick={() => removeArrows()} />
            <MenuItem label={t('Remove Precedent Arrows')} onClick={() => removeArrows('prec')} />
            <MenuItem label={t('Remove Dependent Arrows')} onClick={() => removeArrows('dep')} />
          </Drop>
        </div>
        <div className="wd-col sx-theme-col">
          <Btn icon={Eye} label={t('Show Formulas')} showLabel active={showFormulas} tip={t('Show Formulas (Ctrl+`)')} onClick={() => setShowFormulas(!showFormulas)} />
          <Drop id="errcheck" {...P} icon={TriangleAlert} label={t('Error Checking')} showLabel>
            <MenuItem icon={TriangleAlert} label={t('Error Checking…')} onClick={openErrorCheck} />
            <MenuItem icon={CornerDownRight} label={t('Trace Error')} onClick={() => { if (!isErr(engine.value(si, act.r, act.c))) { setMenu(null); toast(t('The active cell doesn’t contain an error.'), { type: 'info' }); return; } tracePrecedents({ si, r: act.r, c: act.c }, 'err'); }} />
            <div className="sx-menu-head">{t('Circular References')}</div>
            {circularCells.length ? circularCells.map((x) => <MenuItem key={`${x.r}:${x.c}`} label={`${s.name}!${cellName(x.r, x.c)}`} onClick={() => { setMenu(null); select({ r: x.r, c: x.c }); }} />)
              : <div className="sx-menu-note">{t('None on this sheet')}</div>}
          </Drop>
          <Btn icon={ListTree} label={t('Evaluate Formula')} showLabel tip={t('Work through the formula one step at a time')} onClick={() => openEvaluate()} />
        </div>
        <Btn big icon={Glasses} label={t('Watch Window')} active={watchOpen} tip={t('Keep an eye on cell values while you work elsewhere')} onClick={() => setWatchOpen(!watchOpen)} />
      </Group>
      <Group label={t('Calculation')} className="sx-pl">
        <Drop id="calcopt" {...P} big icon={Calculator} label={t('Calculation Options')}>
          <MenuItem label={t('Automatic')} active={calcMode === 'auto'} detail={t('Formulas update as you type')} onClick={() => setCalcMode('auto')} />
          <MenuItem label={t('Manual')} active={calcMode === 'manual'} detail={t('Formulas update when you press F9')} onClick={() => setCalcMode('manual')} />
        </Drop>
        <div className="wd-col">
          <Btn icon={RefreshCw} label={t('Calculate Now')} tip={t('Calculate Now (F9): the whole workbook')} onClick={calcNow} />
          <Btn icon={SheetIcon} label={t('Calculate Sheet')} tip={t('Calculate Sheet (Shift+F9)')} onClick={calcNow} />
        </div>
      </Group>
    </>
  );

  const dataTab = (
    <>
      <Group label={t('Get & Transform Data')} className="sx-pl">
        <Drop id="getdata" {...P} big icon={Database} label={t('Get Data')}>
          <div className="sx-menu-head">{t('From File')}</div>
          <MenuItem icon={FileText} label={t('From Text/CSV')} onClick={() => { setMenu(null); csvInput.current?.click(); }} />
          <MenuItem icon={FileSpreadsheet} label={t('From Excel Workbook')} onClick={() => { setMenu(null); xlsxInput.current?.click(); }} />
          <MenuItem icon={FileJson} label={t('From JSON')} onClick={() => { setMenu(null); jsonInput.current?.click(); }} />
          <div className="sx-menu-head">{t('From Other Sources')}</div>
          <MenuItem icon={Globe} label={t('From Web')} onClick={fromWeb} />
        </Drop>
        <div className="wd-col sx-theme-col">
          <Btn icon={FileText} label={t('From Text/CSV')} showLabel onClick={() => csvInput.current?.click()} />
          <Btn icon={Globe} label={t('From Web')} showLabel onClick={fromWeb} />
          <Btn icon={FileSpreadsheet} label={t('From Workbook')} showLabel onClick={() => xlsxInput.current?.click()} />
        </div>
        <div className="wd-col sx-theme-col">
          <Drop id="recentsrc" {...P} icon={History} label={t('Recent Sources')} showLabel>
            {queries.length ? queries.slice(0, 8).map((q) => (
              <MenuItem key={q.id} icon={q.kind === 'web' ? Globe : FileText} label={q.name} detail={q.kind === 'web' ? t('Load again') : t('Imported file (load it again to update)')}
                onClick={() => (q.kind === 'web' ? refreshAll(q.id) : (setMenu(null), toast(t('Choose the file again with From Text/CSV, From Workbook or From JSON.'), { type: 'info' })))} />
            )) : <div className="sx-menu-note">{t('Nothing imported yet')}</div>}
          </Drop>
          <Btn icon={Cable} label={t('Existing Connections')} showLabel onClick={() => setQueriesOpen(true)} />
        </div>
      </Group>
      <Group label={t('Queries & Connections')} className="sx-pl">
        <Btn big icon={RefreshCw} label={t('Refresh All')} tip={t('Download web queries again and recalculate (Ctrl+Alt+F5)')} onClick={() => refreshAll()} />
        <Btn big icon={Plug} label={t('Queries & Connections')} className="sx-wrap-drop" active={queriesOpen} onClick={() => setQueriesOpen(!queriesOpen)} />
      </Group>
      <Group label={t('Sort & Filter')} className="sx-pl">
        <div className="wd-col">
          <Btn icon={ArrowDownAZ} label={t('Sort A to Z')} onClick={() => sort(false)} />
          <Btn icon={ArrowUpAZ} label={t('Sort Z to A')} onClick={() => sort(true)} />
        </div>
        <Btn big icon={ArrowUpDown} label={t('Sort')} tip={t('Sort by several columns')} onClick={openSort} />
        <Btn big icon={Filter} label={t('Filter')} active={!!s.filter} tip={t('Filter (Ctrl+Shift+L)')} onClick={toggleFilter} />
        <div className="wd-col sx-theme-col">
          <Btn icon={FilterX} label={t('Clear')} showLabel disabled={!s.filter && !s.advFilter} onClick={clearFilter} />
          <Btn icon={ListRestart} label={t('Reapply')} showLabel disabled={!s.filter && !s.advFilter} onClick={reapplyFilter} />
          <Btn icon={ListFilter} label={t('Advanced')} showLabel onClick={openAdvanced} />
        </div>
      </Group>
      <Group label={t('Data Tools')} className="sx-pl">
        <Btn big icon={Columns2} label={t('Text to Columns')} className="sx-wrap-drop" onClick={openTextToColumns} />
        <div className="wd-col sx-theme-col">
          <Btn icon={Zap} label={t('Flash Fill')} showLabel tip={t('Flash Fill (Ctrl+E): fill a column from your examples')} onClick={flashFillNow} />
          <Btn icon={ListX} label={t('Remove Duplicates')} showLabel onClick={openRemoveDup} />
          <Drop id="dv" {...P} icon={ShieldCheck} label={t('Data Validation')} showLabel>
            <MenuItem icon={ShieldCheck} label={t('Data Validation…')} onClick={openValidation} />
            <MenuItem icon={Circle} label={t('Circle Invalid Data')} onClick={() => { setMenu(null); const c = invalidCells(); setCircles(c); toast(c.length ? t('{n, plural, one {# cell with invalid data circled} other {# cells with invalid data circled}}', { n: c.length }) : t('No invalid data found.'), { type: 'info' }); }} />
            <MenuItem icon={CircleOff} label={t('Clear Validation Circles')} onClick={() => { setMenu(null); setCircles(null); }} />
          </Drop>
        </div>
        <div className="wd-col sx-theme-col">
          <Btn icon={Combine} label={t('Consolidate')} showLabel tip={t('Combine ranges by position or label')} onClick={() => { setMenu(null); setXd({ type: 'consolidate', initialRef: `${qSheet(s.name)}!${absRef(regionOrSel())}` }); }} />
        </div>
      </Group>
      <Group label={t('Forecast')} className="sx-pl">
        <Drop id="whatif" {...P} big icon={Target} label={t('What-If Analysis')} className="sx-wrap-drop">
          <MenuItem icon={Target} label={t('Goal Seek…')} onClick={() => { setMenu(null); setXd({ type: 'goalseek', setCell: cellName(act.r, act.c) }); }} />
        </Drop>
        <Btn big icon={TrendingUp} label={t('Forecast Sheet')} className="sx-wrap-drop" tip={t('Project a trend from a timeline and values')} onClick={openForecast} />
      </Group>
      <Group label={t('Outline')} className="sx-pl">
        <Drop id="olgroup" {...P} big icon={GroupIcon} label={t('Group')}>
          <MenuItem label={t('Group…')} detail="Alt+Shift+→" onClick={() => groupDialog(true)} />
        </Drop>
        <Drop id="olungroup" {...P} big icon={Ungroup} label={t('Ungroup')}>
          <MenuItem label={t('Ungroup…')} detail="Alt+Shift+←" onClick={() => groupDialog(false)} />
          <MenuItem label={t('Clear Outline')} onClick={clearOutline} />
        </Drop>
        <Btn big icon={Sigma} label={t('Subtotal')} onClick={openSubtotal} />
        <div className="wd-col sx-theme-col">
          <Btn icon={SquarePlus} label={t('Show Detail')} showLabel onClick={() => detail(true)} />
          <Btn icon={SquareMinus} label={t('Hide Detail')} showLabel onClick={() => detail(false)} />
        </div>
      </Group>
    </>
  );

  /* ----- Review ----- */
  const comments = s.comments || {};
  const actKey = key(act.r, act.c);
  const selHas = (field) => Object.keys(s[field] || {}).some((k) => { const [r, c] = k.split(',').map(Number); return inRange(sel, r, c); });
  // Comments (threaded, with replies) — New Comment opens a card next to the cell.
  const newComment = () => { setMenu(null); setCtxMenu(null); setSelIds([]); setEditObj(null); if (edit) commitEdit(); setCCard({ r: act.r, c: act.c }); };
  const postComment = (r, c, text) => mutate((sh) => {
    if (!sh.comments) sh.comments = {};
    const k = key(r, c);
    const t = sh.comments[k] ? { ...sh.comments[k], thread: [...sh.comments[k].thread] } : { id: commentId(), thread: [] };
    t.thread.push({ id: commentId(), author, text, at: Date.now() });
    sh.comments[k] = t;
  });
  const resolveComment = (r, c) => mutate((sh) => { const k = key(r, c); const t = sh.comments?.[k]; if (t) sh.comments[k] = { ...t, resolved: t.resolved ? undefined : true }; });
  const deleteComment = (r, c) => { mutate((sh) => { if (sh.comments) delete sh.comments[key(r, c)]; }); setCCard((x) => (x && x.r === r && x.c === c ? null : x)); };
  const deletePost = (r, c, id) => mutate((sh) => { const k = key(r, c); const t = sh.comments?.[k]; if (t) sh.comments[k] = { ...t, thread: t.thread.filter((p) => p.id !== id) }; });
  const deleteSelComments = () => {
    setMenu(null);
    mutate((sh) => { for (const k of Object.keys(sh.comments || {})) { const [r, c] = k.split(',').map(Number); if (inRange(sel, r, c)) delete sh.comments[k]; } });
    setCCard(null); focusGrid();
  };
  const stepComment = (dir) => {
    setMenu(null);
    const n = stepAnnotated(annotatedCells(s, 'comments'), act.r, act.c, dir);
    if (!n) { toast(t('There are no comments on this sheet.'), { type: 'info' }); return; }
    select(n); setCCard({ r: n.r, c: n.c });
  };
  // Notes (the yellow sticky notes): Previous / Next, Show/Hide, Show All, Convert to Comments.
  const stepNote = (dir) => {
    setMenu(null);
    const n = stepAnnotated(annotatedCells(s, 'notes'), act.r, act.c, dir);
    if (!n) { toast(t('There are no notes on this sheet.'), { type: 'info' }); return; }
    select(n); setNotePin(n); focusGrid();
  };
  const toggleNoteShown = () => {
    setMenu(null); setCtxMenu(null);
    if (!s.notes?.[actKey]) { toast(t('The selected cell has no note.'), { type: 'info' }); return; }
    mutate((sh) => { sh.notesShown = { ...(sh.notesShown || {}) }; if (sh.notesShown[actKey]) delete sh.notesShown[actKey]; else sh.notesShown[actKey] = true; });
    focusGrid();
  };
  const convertNotes = () => {
    setMenu(null);
    if (!Object.keys(s.notes || {}).length) { toast(t('There are no notes on this sheet to convert.'), { type: 'info' }); return; }
    setXd({ type: 'confirm', title: t('Convert All Notes'), okLabel: t('Convert all notes'),
      message: t('Convert every note on this sheet to a comment? You can reply to comments and resolve them, but they can’t be turned back into notes.'),
      onOk: () => { let n = 0; mutate((sh) => { n = notesToComments(sh, author); }); setXd(null); setAllNotes(false); toast(t('{n, plural, one {# note converted to comments} other {# notes converted to comments}}', { n }), { type: 'success' }); focusGrid(); } });
  };
  // Shown notes: hovered, stepped to (Previous / Next Note), Show/Hide Note, or Show All Notes.
  const shownNotes = useMemo(() => {
    const set = new Map();
    const add = (r, c) => { if (s.notes?.[key(r, c)]) set.set(key(r, c), { r, c }); };
    if (allNotes) for (const x of annotatedCells(s, 'notes').slice(0, 300)) add(x.r, x.c);
    for (const k of Object.keys(s.notesShown || {})) { const [r, c] = k.split(',').map(Number); add(r, c); }
    if (notePin) add(notePin.r, notePin.c);
    if (noteHover) add(noteHover.r, noteHover.c);
    return [...set.values()];
  }, [s, ver, allNotes, notePin, noteHover]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (notePin && (notePin.r !== act.r || notePin.c !== act.c)) setNotePin(null);
    if (cCard && (cCard.r !== act.r || cCard.c !== act.c)) setCCard(null);
  }, [act]); // eslint-disable-line react-hooks/exhaustive-deps

  // Protection.
  const blockedEdit = (r, c) => {
    const er = editRangeAt(s, r, c);
    if (er && er.hash && isLocked(s, r, c)) { setXd({ type: 'password', mode: 'range', er, title: t('Unlock Range'), note: t('A cell you are trying to change ({cell}) is in “{range}” and needs a password.', { cell: cellName(r, c), range: er.title }) }); return; }
    setProtAlert('sheet');
  };
  /** Ribbon / menu commands that Protect Sheet lets you allow (insert / delete rows and columns, sort). */
  const protectBlocks = (op) => { if (!s.protect || s.protect.allow?.[op]) return false; setProtAlert('sheet'); return true; };
  const protectSheetToggle = () => {
    setMenu(null);
    if (!s.protect) { setXd({ type: 'protectSheet' }); return; }
    if (!s.protect.hash) { mutate((sh) => { delete sh.protect; }, { force: true }); toast(t('“{sheet}” is no longer protected', { sheet: s.name }), { type: 'info' }); return; }
    setXd({ type: 'password', mode: 'sheet', title: t('Unprotect Sheet') });
  };
  const doProtectSheet = async ({ password, allow }) => {
    const hash = password ? await hashSecret(password) : null;
    // Also hashed Excel's way, so the sheet keeps its password in a downloaded .xlsx.
    const xlsx = password ? xlsxHash(password) : null;
    mutate((sh) => { sh.protect = { hash, allow, ...(xlsx ? { xlsx } : {}) }; }, { force: true });
    setXd(null); setOpenRanges(new Set()); focusGrid();
    // Short, so it isn't still on screen repeating the protected-cell alert when someone then tries to type.
    toast(t('“{sheet}” is now protected', { sheet: s.name }), { type: 'success', duration: 2500 });
  };
  const protectBookToggle = () => {
    setMenu(null);
    if (!book.protect) { setXd({ type: 'protectBook' }); return; }
    if (!book.protect.hash) { mutate((_, b) => { delete b.protect; }, { force: true }); toast(t('The workbook structure is no longer protected'), { type: 'info' }); return; }
    setXd({ type: 'password', mode: 'book', title: t('Unprotect Workbook') });
  };
  const doProtectBook = async ({ password }) => {
    const hash = password ? await hashSecret(password) : null;
    const xlsx = password ? xlsxHash(password) : null;
    mutate((_, b) => { b.protect = { structure: true, hash, ...(xlsx ? { xlsx } : {}) }; }, { force: true });
    setXd(null); focusGrid();
    toast(t('Workbook structure protected: sheets can’t be added, deleted, renamed or moved'), { type: 'success' });
  };
  const checkPassword = async (pw) => {
    const x = xd;
    if (x.mode === 'sheet') {
      if (!(await verifyProtection(pw, s.protect?.hash))) return false; // (a file's own Excel password works too)
      mutate((sh) => { delete sh.protect; }, { force: true }); toast(t('“{sheet}” is no longer protected', { sheet: s.name }), { type: 'info' });
    } else if (x.mode === 'book') {
      if (!(await verifyProtection(pw, book.protect?.hash))) return false;
      mutate((_, b) => { delete b.protect; }, { force: true }); toast(t('The workbook structure is no longer protected'), { type: 'info' });
    } else {
      if (!(await verifySecret(pw, x.er.hash))) return false;
      setOpenRanges((cur) => new Set([...cur, x.er.id])); toast(t('“{range}” unlocked — you can edit it until you close the file', { range: x.er.title }), { type: 'success' });
    }
    setXd(null); focusGrid();
    return true;
  };
  const saveEditRanges = async (list, pwds, thenProtect) => {
    const out = [];
    for (const x of list) {
      let hash = x.hash || null;
      if (x.id in pwds) hash = pwds[x.id] ? await hashSecret(pwds[x.id]) : null;
      out.push({ id: x.id, title: x.title, range: x.range, hash });
    }
    mutate((sh) => { sh.editRanges = out; });
    if (thenProtect) setXd({ type: 'protectSheet' }); else { setXd(null); focusGrid(); }
  };

  // Proofing: Spelling (F7), Thesaurus (Shift+F7), Workbook Statistics; Language: Translate.
  const dictRef = useRef(null);
  const customRef = useRef(new Set());
  const ignoreAllRef = useRef(new Set());
  const loadDict = async () => {
    if (!dictRef.current) { const m = await import('./words'); dictRef.current = { ...m.loadDictionary(), synonyms: m.synonyms }; }
    return dictRef.current;
  };
  const known = (w) => { const lw = w.toLowerCase(); return ignoreAllRef.current.has(lw) || customRef.current.has(lw) || isKnown(w, dictRef.current.dict); };
  const spellFrom = (st) => {
    const sh = bookRef.current.sheets[live.current.si];
    let hit = nextMisspelling(sh, st.area, st.at, known);
    if (hit && st.wrapped && (hit.r > st.origin.r || (hit.r === st.origin.r && hit.c >= st.origin.c))) hit = null;
    if (!hit && !st.wrapped && (st.origin.r > st.area.r1 || st.origin.c > st.area.c1)) { spellFrom({ ...st, wrapped: true, at: { r: st.area.r1, c: st.area.c1 } }); return; }
    if (!hit) { setSpell(null); toast(t('Spell check complete. You’re good to go!'), { type: 'success' }); focusGrid(); return; }
    select({ r: hit.r, c: hit.c });
    setSpell({ ...st, hit, context: getRaw(sh, hit.r, hit.c), suggestions: suggest(hit.word, dictRef.current.dict, dictRef.current.rank) });
  };
  const startSpelling = async () => {
    setMenu(null); setCtxMenu(null);
    if (edit) commitEdit();
    await loadDict();
    try { customRef.current = new Set(JSON.parse(localStorage.getItem(`sx-dictionary:${author}`) || '[]')); } catch { customRef.current = new Set(); }
    const multi = sel.r1 !== sel.r2 || sel.c1 !== sel.c2;
    const area = multi ? clampRange(s, sel) : { r1: 0, c1: 0, r2: MAX_ROWS - 1, c2: MAX_COLS - 1 };
    const origin = multi ? { r: area.r1, c: area.c1 } : { r: act.r, c: act.c };
    spellFrom({ area, origin, at: origin, wrapped: false });
  };
  const spellNext = (extra = 0) => spellFrom({ ...spell, at: { r: spell.hit.r, c: spell.hit.c, from: spell.hit.start + Math.max(1, extra) } });
  const spellChange = (to, all) => {
    const { hit } = spell;
    const ok = mutate((sh) => {
      if (all) {
        const g = clampRange(sh, spell.area);
        for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) {
          const raw = getRaw(sh, r, c);
          if (raw && raw[0] !== '=') { const n = replaceWord(raw, hit.word, to); if (n !== raw) setRaw(sh, r, c, n); }
        }
      } else {
        const raw = getRaw(sh, hit.r, hit.c);
        setRaw(sh, hit.r, hit.c, raw.slice(0, hit.start) + to + raw.slice(hit.start + hit.word.length));
      }
    });
    if (ok === false) { setSpell(null); return; }
    spellNext(to.length);
  };
  const addToDictionary = () => {
    customRef.current.add(spell.hit.word.toLowerCase());
    try { localStorage.setItem(`sx-dictionary:${author}`, JSON.stringify([...customRef.current].slice(-2000))); } catch { /* storage blocked: kept for this session */ }
    spellNext();
  };
  const firstWord = () => (wordsIn(getRaw(s, act.r, act.c)[0] === '=' ? '' : textOf(engine, s, si, act.r, act.c))[0]?.word || '');
  const insertSynonym = (w, orig) => {
    const raw = getRaw(s, act.r, act.c);
    if (raw[0] === '=') { toast(t('The selected cell has a formula. Select a cell with text to replace a word.'), { type: 'info' }); return; }
    // Replace the looked-up word in the cell (first match, keeping its capitals), or fill an empty cell.
    const re = orig ? new RegExp(`(^|[^A-Za-z])(${orig.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})(?=$|[^A-Za-z])`, 'i') : null;
    const next = raw && re?.test(raw) ? raw.replace(re, (m, pre, found) => pre + matchCase(found, w)) : w;
    mutate((sh) => setRaw(sh, act.r, act.c, next));
  };
  const translate = () => {
    const g = clampRange(s, sel);
    const parts = [];
    for (let r = g.r1; r <= g.r2 && parts.length < 50; r++) for (let c = g.c1; c <= g.c2 && parts.length < 50; c++) { const t = textOf(engine, s, si, r, c); if (t && /[A-Za-zÀ-￿]/.test(t)) parts.push(t); }
    if (!parts.length) { toast(t('Select cells with text to translate.'), { type: 'info' }); return; }
    // H28: company content must never leave silently — ask before sending cell text to an outside website.
    setXd({ type: 'confirm', title: t('Send text to Bing Translator?'), okLabel: t('Send and translate'),
      message: t('{n, plural, one {The text of the selected cell will be sent to Bing Translator, a website outside your company, in a new tab. Don’t continue if the content is confidential.} other {The text of # selected cells will be sent to Bing Translator, a website outside your company, in a new tab. Don’t continue if the content is confidential.}}', { n: parts.length }),
      onOk: () => { setXd(null); window.open(`https://www.bing.com/translator?text=${encodeURIComponent(parts.join('\n').slice(0, 1000))}`, '_blank', 'noopener,noreferrer'); } });
  };

  // Accessibility, Performance and Changes panes.
  const a11yIssues = useMemo(() => (rPane === 'a11y' ? accessibilityIssues(book) : []), [rPane, ver, a11yTick]); // eslint-disable-line react-hooks/exhaustive-deps
  const perfIssues = useMemo(() => (rPane === 'perf' ? performanceIssues(book) : []), [rPane, ver]); // eslint-disable-line react-hooks/exhaustive-deps
  const goIssue = (x) => {
    if (x.si !== si) switchSheet(x.si);
    setTimeout(() => {
      if (x.objId) { const o = (bookRef.current.sheets[x.si].objects || []).find((y) => y.id === x.objId); if (o) { setSelIds([o.id]); revealObject(o); } }
      else if (x.r != null) select({ r: x.r, c: x.c });
    }, 0);
  };
  const fixIssue = (x, action, value) => {
    if (action === 'rename') { if (x.si !== si) switchSheet(x.si); setRenaming(x.si); return; }
    if (action === 'link') { goIssue(x); setTimeout(() => linkDialog(), 0); return; }
    mutate((_, b) => {
      const sh = b.sheets[x.si];
      if (action === 'alt' || action === 'decorative') { const o = (sh.objects || []).find((y) => y.id === x.objId); if (o) { if (action === 'alt') o.alt = value; else o.decorative = true; } }
      if (action === 'unmerge') sh.merges = sh.merges.filter((m) => !(m.r1 === x.range.r1 && m.c1 === x.range.c1));
      if (action === 'contrast') {
        const f = effFmt(sh, x.r, x.c);
        const fill = f.fill || '#FFFFFF';
        patchFmt(sh, { r1: x.r, c1: x.c, r2: x.r, c2: x.c }, { color: contrast('#000000', fill) >= contrast('#FFFFFF', fill) ? undefined : '#FFFFFF' });
      }
    });
  };
  const cleanSheets = (list) => {
    let n = 0;
    const ok = mutate((_, b) => { for (const i of list) n += cleanEmptyFormatted(b.sheets[i]); });
    if (ok !== false) toast(t('{n, plural, one {Removed formatting from # empty cell} other {Removed formatting from # empty cells}}', { n }), { type: 'success' });
  };
  const goChange = (x) => {
    const i = book.sheets.findIndex((y) => y.name === x.sheet);
    if (i < 0) { toast(t('That sheet no longer exists.'), { type: 'info' }); return; }
    if (i !== si) switchSheet(i);
    setTimeout(() => (x.range ? select({ r: x.range.r1, c: x.range.c1 }, { r: x.range.r2, c: x.range.c2 }) : select({ r: x.r, c: x.c })), 0);
  };
  const changeInSel = (x) => (x.range ? !(x.range.r2 < sel.r1 || x.range.r1 > sel.r2 || x.range.c2 < sel.c1 || x.range.c1 > sel.c2) : inRange(sel, x.r, x.c));
  const togglePane = (p) => { setMenu(null); setRPane((cur) => (cur === p ? null : p)); };

  const reviewTab = (
    <>
      <Group label={t('Proofing')} className="sx-pl">
        <Btn big icon={SpellCheck} label={t('Spelling')} tip={t('Spelling (F7)')} onClick={startSpelling} />
        <div className="wd-col sx-theme-col">
          <Btn icon={BookA} label={t('Thesaurus')} showLabel tip={t('Thesaurus (Shift+F7)')} active={rPane === 'thesaurus'} onClick={() => togglePane('thesaurus')} />
          <Btn icon={ChartNoAxesColumn} label={t('Workbook Statistics')} showLabel onClick={() => { setMenu(null); setXd({ type: 'stats', stats: workbookStats(book, si) }); }} />
        </div>
      </Group>
      <Group label={t('Performance')} className="sx-pl">
        <Btn big icon={Gauge} label={t('Check Performance')} className="sx-wrap-drop" active={rPane === 'perf'} onClick={() => togglePane('perf')} />
      </Group>
      <Group label={t('Accessibility')} className="sx-pl">
        <Btn big icon={Accessibility} label={t('Check Accessibility')} className="sx-wrap-drop" active={rPane === 'a11y'} onClick={() => { setA11yTick((t) => t + 1); togglePane('a11y'); }} />
      </Group>
      <Group label={t('Language')} className="sx-pl">
        <Btn big icon={Languages} label={t('Translate')} tip={t('Translate the selected text in a new tab (Bing Translator)')} onClick={translate} />
      </Group>
      <Group label={t('Changes')} className="sx-pl">
        <Btn big icon={History} label={t('Show Changes')} className="sx-wrap-drop" active={rPane === 'changes'} onClick={() => togglePane('changes')} />
      </Group>
      <Group label={t('Comments')} className="sx-pl">
        <Btn big icon={MessageSquarePlus} label={t('New Comment')} className="sx-wrap-drop" tip={t('New Comment (Ctrl+Alt+M)')} onClick={() => newComment()} />
        <div className="wd-col sx-theme-col">
          <Btn icon={MessageSquareX} label={t('Delete')} showLabel disabled={!selHas('comments')} onClick={deleteSelComments} />
          <Btn icon={ChevronLeft} label={t('Previous')} showLabel tip={t('Previous Comment')} disabled={!Object.keys(comments).length} onClick={() => stepComment(-1)} />
          <Btn icon={ChevronRight} label={t('Next')} showLabel tip={t('Next Comment')} disabled={!Object.keys(comments).length} onClick={() => stepComment(1)} />
        </div>
        <Btn big icon={MessagesSquare} label={t('Show Comments')} className="sx-wrap-drop" active={rPane === 'comments'} onClick={() => togglePane('comments')} />
      </Group>
      <Group label={t('Notes')} className="sx-pl">
        <Drop id="notes" {...P} big icon={StickyNote} label={t('Notes')}>
          <MenuItem icon={StickyNote} label={s.notes?.[actKey] ? t('Edit Note') : t('New Note')} detail="Shift+F2" onClick={noteDialog} />
          <MenuItem icon={ArrowLeft} label={t('Previous Note')} onClick={() => stepNote(-1)} />
          <MenuItem icon={ArrowRight} label={t('Next Note')} onClick={() => stepNote(1)} />
          <MenuItem icon={Eye} label={t('Show/Hide Note')} onClick={toggleNoteShown} />
          <MenuItem icon={allNotes ? Check : Eye} label={t('Show All Notes')} onClick={() => { setMenu(null); setAllNotes((x) => !x); }} />
          <div className="wd-sep" />
          <MenuItem icon={MessageSquare} label={t('Convert to Comments')} onClick={convertNotes} />
        </Drop>
      </Group>
      <Group label={t('Protect')} className="sx-pl">
        <Btn big icon={s.protect ? LockOpen : Lock} label={s.protect ? t('Unprotect Sheet') : t('Protect Sheet')} className="sx-wrap-drop" active={!!s.protect} onClick={protectSheetToggle} />
        <Btn big icon={BookLock} label={book.protect ? t('Unprotect Workbook') : t('Protect Workbook')} className="sx-wrap-drop" active={!!book.protect} onClick={protectBookToggle} />
        <Btn big icon={SquarePen} label={t('Allow Edit Ranges')} className="sx-wrap-drop" onClick={() => { setMenu(null); setXd({ type: 'editRanges' }); }} />
      </Group>
      <Group label={t('Ink')} className="sx-pl">
        <Btn big icon={PenOff} label={t('Hide Ink')} active={hideInk} tip={hideInk ? t('Show ink') : t('Hide ink')} disabled={!ink.length && !hideInk} onClick={() => setHideInk(!hideInk)} />
      </Group>
    </>
  );

  /* ----- View ----- */
  const changeView = (m) => { setMenu(null); if (edit) commitEdit(); setViewMode(m); if (m === 'pagelayout') setSplit(null); };
  // Pages for Page Layout / Page Break Preview: the print area (or the used range) split as it prints.
  const printKey = JSON.stringify(s.print || {});
  const pgArea = useMemo(() => {
    if (ps.area) return { r1: ps.area.r1, c1: ps.area.c1, r2: Math.min(ps.area.r2, nRows - 1), c2: Math.min(ps.area.c2, nCols - 1) };
    if (!used.rows) {
      const k = ps.scale / 100;
      return { r1: 0, c1: 0, r2: Math.max(0, idxAt(rowTop, ps.areaH / k, nRows - 1) - 1), c2: Math.max(0, idxAt(colLeft, ps.areaW / k, nCols - 1) - 1) };
    }
    return { r1: 0, c1: 0, r2: used.rows - 1, c2: Math.max(0, used.cols - 1) };
  }, [printKey, used.rows, used.cols, rowTop, colLeft, nRows, nCols]); // eslint-disable-line react-hooks/exhaustive-deps
  const pgLayout = useMemo(() => (viewMode === 'normal' ? null : paginate({
    area: pgArea, ps,
    colSize: (c) => (hiddenC.has(c) ? 0 : colLeft[c + 1] - colLeft[c]),
    rowSize: (r) => (hidden.has(r) ? 0 : rowTop[r + 1] - rowTop[r]),
  })), [viewMode, pgArea, printKey, colLeft, rowTop, hidden, hiddenC]); // eslint-disable-line react-hooks/exhaustive-deps
  const actPage = pgLayout?.pages.find((p) => act.r >= p.r1 && act.r <= p.r2 && act.c >= p.c1 && act.c <= p.c2)?.n || 1;

  // Page Break Preview: drag the blue lines to move page breaks or the edges of the print area.
  const [pbDrag, setPbDrag] = useState(null); // { kind: 'col' | 'row' | 'c1' | 'c2' | 'r1' | 'r2', from, to }
  const pbDown = (e, kind, from) => {
    if (readOnly || e.button !== 0) return;
    e.preventDefault(); e.stopPropagation();
    const axis = kind === 'col' || kind === 'c1' || kind === 'c2' ? 'col' : 'row';
    const boundary = (ev) => {
      const h = hit(ev.clientX, ev.clientY);
      if (axis === 'col') { const c = h.c; return h.cx - colLeft[c] > (colLeft[c + 1] - colLeft[c]) / 2 ? c + 1 : c; }
      const r = h.r; return h.cy - rowTop[r] > (rowTop[r + 1] - rowTop[r]) / 2 ? r + 1 : r;
    };
    let to = from;
    const move = (ev) => { to = boundary(ev); setPbDrag({ kind, from, to }); };
    const up = () => {
      window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up);
      setPbDrag(null);
      if (to === from) return;
      const A = pgArea;
      if (kind === 'col' || kind === 'row') {
        const lo = kind === 'col' ? A.c1 : A.r1; const hi = kind === 'col' ? A.c2 : A.r2;
        const list = (kind === 'col' ? ps.colBreaks : ps.rowBreaks).filter((x) => x !== from);
        if (to > lo && to <= hi) list.push(to);
        setPrint({ [kind === 'col' ? 'colBreaks' : 'rowBreaks']: [...new Set(list)].sort((a, b) => a - b) });
      } else {
        const g = { ...A };
        if (kind === 'c2') g.c2 = Math.max(g.c1, to - 1); else if (kind === 'r2') g.r2 = Math.max(g.r1, to - 1);
        else if (kind === 'c1') g.c1 = Math.min(g.c2, to); else g.r1 = Math.min(g.r2, to);
        setPrint({ area: g });
        toast(t('Print area set to {range}', { range: rangeName(g) }), { type: 'info' });
      }
    };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };
  const pbNode = (p) => {
    if (!pgLayout) return null;
    const A = pgArea;
    const x = (c) => colX(c) - p.bx; const y = (r) => rowY(r) - p.by;
    const ax = x(A.c1); const ay = y(A.r1); const aw = colX(A.c2 + 1) - colX(A.c1); const ah = rowY(A.r2 + 1) - rowY(A.r1);
    const ed = !readOnly;
    return (
      <>
        <div className="sx-pbp-area" style={{ left: ax, top: ay, width: aw, height: ah }} />
        {pgLayout.pages.map((pg) => {
          const h = rowY(pg.r2 + 1) - rowY(pg.r1); const w = colX(pg.c2 + 1) - colX(pg.c1);
          return <div key={`pg${pg.n}`} className="sx-pbp-label" style={{ left: x(pg.c1), top: y(pg.r1), width: w, height: h, fontSize: Math.max(14, Math.min(64, Math.min(w, h) / 5)) }}>{t('Page {n}', { n: pg.n })}</div>;
        })}
        {pgLayout.cols.slice(1).map(([c]) => <div key={`bc${c}`} className={`sx-pbp-line v ${ps.colBreaks.includes(c) ? 'man' : ''} ${ed ? 'drag' : ''}`} style={{ left: x(c) - 2, top: ay, height: ah }} onMouseDown={(e) => pbDown(e, 'col', c)} title={t('Drag to move this page break')} />)}
        {pgLayout.rows.slice(1).map(([r]) => <div key={`br${r}`} className={`sx-pbp-line h ${ps.rowBreaks.includes(r) ? 'man' : ''} ${ed ? 'drag' : ''}`} style={{ top: y(r) - 2, left: ax, width: aw }} onMouseDown={(e) => pbDown(e, 'row', r)} title={t('Drag to move this page break')} />)}
        {ed && (
          <>
            <div className="sx-pbp-edge v" style={{ left: ax + aw - 3, top: ay, height: ah }} onMouseDown={(e) => pbDown(e, 'c2', A.c2 + 1)} title={t('Drag to change the print area')} />
            <div className="sx-pbp-edge v" style={{ left: ax - 3, top: ay, height: ah }} onMouseDown={(e) => pbDown(e, 'c1', A.c1)} title={t('Drag to change the print area')} />
            <div className="sx-pbp-edge h" style={{ top: ay + ah - 3, left: ax, width: aw }} onMouseDown={(e) => pbDown(e, 'r2', A.r2 + 1)} title={t('Drag to change the print area')} />
            <div className="sx-pbp-edge h" style={{ top: ay - 3, left: ax, width: aw }} onMouseDown={(e) => pbDown(e, 'r1', A.r1)} title={t('Drag to change the print area')} />
          </>
        )}
        {pbDrag && (pbDrag.kind === 'col' || pbDrag.kind[0] === 'c'
          ? <div className="sx-pbp-ghost v" style={{ left: x(pbDrag.to) - 1, top: 0, height: p.h }} />
          : <div className="sx-pbp-ghost h" style={{ top: y(pbDrag.to) - 1, left: 0, width: p.w }} />)}
      </>
    );
  };

  // Page Layout: cell clicks, keys and the selection drawn on each page.
  const plRef = useRef(null);
  const plCell = (pg, x, y) => ({ r: idxAt(rowTop, rowTop[pg.r1] + y, nRows - 1), c: idxAt(colLeft, colLeft[pg.c1] + x, nCols - 1) });
  const plDown = (pg, x, y, e) => {
    const p = plCell(pg, x, y);
    if (edit) commitEdit();
    if (e.shiftKey) setFoc(p); else select(p);
    setTimeout(() => plRef.current?.focus({ preventScroll: true }), 0);
  };
  const plDouble = (pg, x, y) => { if (readOnly) return; select(plCell(pg, x, y)); if (!formulaBar) setFormulaBar(true); setTimeout(() => barInput.current?.focus(), 30); };
  const plKey = (e) => {
    if (e.target !== e.currentTarget) return;
    const k = e.key;
    if (!readOnly && !e.ctrlKey && !e.metaKey && !e.altKey && (k.length === 1 || k === 'F2')) {
      e.preventDefault();
      // Keys typed before the formula bar has focus add to the entry instead of starting it again.
      if (edit) { if (k.length === 1) setEdit((x) => x && { ...x, text: x.text + k }); return; }
      if (!formulaBar) setFormulaBar(true);
      barInput.current?.focus({ preventScroll: true }); // first: its focus handler would otherwise replace the entry
      startEdit(k === 'F2' ? undefined : k, k === 'F2' ? 'edit' : 'enter', true);
      setTimeout(() => { const el = barInput.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 0);
      return;
    }
    onGridKey(e);
  };
  const plRects = (pg) => {
    const out = [];
    const bx = colLeft[pg.c1]; const by = rowTop[pg.r1];
    const meets = (g) => !(g.r2 < pg.r1 || g.r1 > pg.r2 || g.c2 < pg.c1 || g.c1 > pg.c2);
    const rect = (g0) => {
      const g = { r1: Math.max(g0.r1, pg.r1), c1: Math.max(g0.c1, pg.c1), r2: Math.min(g0.r2, pg.r2), c2: Math.min(g0.c2, pg.c2) };
      return { left: colLeft[g.c1] - bx, top: rowTop[g.r1] - by, width: colLeft[g.c2 + 1] - colLeft[g.c1], height: rowTop[g.r2 + 1] - rowTop[g.r1] };
    };
    const multi = sel.r1 !== sel.r2 || sel.c1 !== sel.c2;
    if (multi && meets(sel)) out.push({ key: 'sel', cls: 'sx-sel', style: rect(sel) });
    const am = mergeAt(act.r, act.c) || { r1: act.r, c1: act.c, r2: act.r, c2: act.c };
    if (meets(am)) out.push({ key: 'act', cls: `sx-act ${multi ? 'in-range' : ''}`, style: rect(am) });
    return out;
  };
  const plNode = () => (
    <PageLayoutView layout={pgLayout} ps={ps} zoom={zoom} ruler={ruler} headings={headings} grid={s.grid !== false} colLeft={colLeft} rowTop={rowTop} colName={colName}
      header={s.print?.header || ''} footer={s.print?.footer || ''} readOnly={readOnly}
      onHeader={(t) => setPrint({ header: t || undefined })} onFooter={(t) => setPrint({ footer: t || undefined })}
      renderCells={(pg) => renderPane({ rows: [pg.r1, pg.r2], cols: [pg.c1, pg.c2], bx: colLeft[pg.c1], by: rowTop[pg.r1] })}
      renderObjects={(pg) => objectsNode({ bx: colLeft[pg.c1], by: rowTop[pg.r1] })}
      rects={plRects} onCellDown={plDown} onCellDouble={plDouble} onKeyDown={plKey} activePage={actPage} viewRef={plRef} />
  );

  // Zoom.
  const zoomToSelection = () => {
    setMenu(null);
    const g = clampRange(s, sel);
    const w = colLeft[Math.min(g.c2, nCols - 1) + 1] - colLeft[g.c1];
    const h = rowTop[Math.min(g.r2, nRows - 1) + 1] - rowTop[g.r1];
    const z = zoomToFit(w, h, view.w, view.h, hw + frW, hh + frH);
    setZoom(z);
    setTimeout(() => { const el = scroller.current; if (el) { el.scrollLeft = Math.max(0, colLeft[g.c1] - frW) * z; el.scrollTop = Math.max(0, rowTop[g.r1] - frH) * z; } }, 30);
  };
  const zoomOk = (v) => { setXd(null); if (v === 'fit') zoomToSelection(); else setZoom(v); focusGrid(); };

  // Window: New Window, Split.
  const newWindow = () => {
    setMenu(null);
    window.open(window.location.href, '_blank', 'noopener,noreferrer');
    toast(t('Opened in a new tab. It shows the last saved version, so save first to see your latest changes there.'), { type: 'info', duration: 6000 });
  };
  const toggleSplit = () => {
    setMenu(null);
    if (split) { setSplit(null); focusGrid(); return; }
    if (frozen) mutate((sh) => { sh.freeze = { r: 0, c: 0 }; });
    if (scroller.current) { scroller.current.scrollTop = 0; scroller.current.scrollLeft = 0; }
    // At the active cell, like Excel; from A1 (or off screen), through the middle of the window.
    const midR = idxAt(rowTop, (vh - hh) / 2, nRows - 1); const midC = idxAt(colLeft, (vw - hw) / 2, nCols - 1);
    const onScreen = rowTop[act.r] < (vh - hh) * 0.85 && colLeft[act.c] < (vw - hw) * 0.85;
    const r = act.r === 0 && act.c === 0 ? midR : onScreen ? act.r : midR;
    const c = act.r === 0 && act.c === 0 ? midC : onScreen ? act.c : midC;
    setSplit({ r, c }); setSplitOff({ x: 0, y: 0 });
    focusGrid();
  };
  const splitDrag = (axis) => (e) => {
    e.preventDefault(); e.stopPropagation();
    const rect = viewRef.current.getBoundingClientRect();
    const z = zoom;
    const move = (ev) => {
      if (axis === 'row') {
        const y = Math.max(0, Math.min((ev.clientY - rect.top) / z - hh, vh - hh - 24));
        let r = idxAt(rowTop, y, nRows - 1); if (y - rowTop[r] > (rowTop[r + 1] - rowTop[r]) / 2) r++;
        setSplit((sp) => sp && { ...sp, r: y < 6 ? 0 : r });
      } else {
        const x = Math.max(0, Math.min((ev.clientX - rect.left) / z - hw, vw - hw - 24));
        let c = idxAt(colLeft, x, nCols - 1); if (x - colLeft[c] > (colLeft[c + 1] - colLeft[c]) / 2) c++;
        setSplit((sp) => sp && { ...sp, c: x < 6 ? 0 : c });
      }
    };
    const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); setSplit((sp) => (sp && (sp.r || sp.c) ? sp : null)); focusGrid(); };
    window.addEventListener('mousemove', move); window.addEventListener('mouseup', up);
  };

  // Custom Views.
  const customViews = book.views || [];
  const addView = ({ name: vn, print, hidden: hid }) => {
    const v = captureView(s, { zoom, viewMode, act, foc, showFormulas, headings, formulaBar }, { name: vn, print, hidden: hid });
    mutate((_, b) => { b.views = [...(b.views || []), v]; });
    setXd(null); focusGrid();
    toast(t('View “{name}” added', { name: vn }), { type: 'success' });
  };
  const showView = (id) => {
    const v = customViews.find((x) => x.id === id);
    const i = v ? book.sheets.findIndex((x) => x.name === v.sheet) : -1;
    if (i < 0) { toast(t('The sheet in this view no longer exists.'), { type: 'warning' }); return; }
    setXd(null);
    mutate((_, b) => applyViewToSheet(b.sheets[i], v));
    if (i !== si) switchSheet(i);
    setZoom(v.zoom || 1); setViewMode(v.viewMode || 'normal'); setShowFormulas(!!v.showFormulas); setHeadings(v.headings !== false); setFormulaBar(v.formulaBar !== false);
    setSplit(null);
    if (v.act) { setAct(v.act); setFoc(v.foc || v.act); setTimeout(() => reveal(v.act.r, v.act.c), 50); }
    focusGrid();
  };
  const deleteView = (id) => mutate((_, b) => { b.views = (b.views || []).filter((x) => x.id !== id); });

  // Navigation pane.
  const nameSheetOf = (n) => { const m = /^(?:'((?:[^']|'')+)'|([^!]+))!/.exec(String(n.ref || '').replace(/^=/, '')); return m ? (m[1] ? m[1].replace(/''/g, "'") : m[2]) : null; };
  const navGo = (i, x) => {
    if (i !== si) switchSheet(i);
    setTimeout(() => {
      if (x.range) select({ r: x.range.r1, c: x.range.c1 }, { r: x.range.r2, c: x.range.c2 });
      else if (x.objId) { const o = (bookRef.current.sheets[i].objects || []).find((y) => y.id === x.objId); if (o) { setSelIds([o.id]); revealObject(o); } }
      else if (x.name) goName(x.name);
    }, 0);
  };

  const viewTab = (
    <>
      <Group label={t('Workbook Views')} className="sx-pl">
        <Btn big icon={Grid3x3} label={t('Normal')} active={viewMode === 'normal'} onClick={() => changeView('normal')} />
        <Btn big icon={SeparatorHorizontal} label={t('Page Break Preview')} className="sx-wrap-drop" active={viewMode === 'pbreak'} onClick={() => changeView('pbreak')} />
        <Btn big icon={PanelsTopLeft} label={t('Page Layout')} className="sx-wrap-drop" active={viewMode === 'pagelayout'} onClick={() => changeView('pagelayout')} />
        <Btn big icon={LayoutGrid} label={t('Custom Views')} className="sx-wrap-drop" onClick={() => { setMenu(null); setXd({ type: 'views' }); }} />
      </Group>
      <Group label={t('Show')}>
        <div className="wd-col sx-checks">
          <label className={viewMode === 'pagelayout' ? '' : 'off'}><input type="checkbox" checked={ruler} disabled={viewMode !== 'pagelayout'} onChange={() => setRuler(!ruler)} /> {t('Ruler')}</label>
          <label><input type="checkbox" checked={s.grid !== false} onChange={() => mutate((sh) => { sh.grid = sh.grid === false; })} disabled={readOnly} /> {t('Gridlines')}</label>
        </div>
        <div className="wd-col sx-checks">
          <label><input type="checkbox" checked={formulaBar} onChange={() => setFormulaBar(!formulaBar)} /> {t('Formula Bar')}</label>
          <label><input type="checkbox" checked={headings} onChange={() => setHeadings(!headings)} /> {t('Headings')}</label>
        </div>
        <Btn big icon={Compass} label={t('Navigation')} active={navOpen} tip={t('List the sheets and their tables, charts, pictures and named ranges')} onClick={() => setNavOpen(!navOpen)} />
      </Group>
      <Group label={t('Zoom')} className="sx-pl">
        <Btn big icon={ZoomIn} label={t('Zoom')} tip={t('Choose a magnification')} onClick={() => { setMenu(null); setXd({ type: 'zoom' }); }} />
        <Btn big icon={Search} label="100%" tip={t('Zoom to 100%')} onClick={() => setZoom(1)} />
        <Btn big icon={Scan} label={t('Zoom to Selection')} className="sx-wrap-drop" disabled={viewMode === 'pagelayout'} onClick={zoomToSelection} />
      </Group>
      <Group label={t('Window')} className="sx-pl">
        <Btn big icon={AppWindow} label={t('New Window')} className="sx-wrap-drop" tip={t('Open this workbook in another browser tab')} onClick={newWindow} />
        <Drop id="freeze" {...P} big icon={Snowflake} label={t('Freeze Panes')} className="sx-wrap-drop">
          <MenuItem label={frozen ? t('Unfreeze Panes') : t('Freeze Panes')} detail={frozen ? t('Unlock all rows and columns to scroll through the entire worksheet') : t('Keep rows above and columns left of the selection visible')} onClick={() => freeze(frozen ? 'none' : 'sel')} />
          <MenuItem label={t('Freeze Top Row')} detail={t('Keep the top row visible while scrolling through the rest of the worksheet')} onClick={() => freeze('row')} />
          <MenuItem label={t('Freeze First Column')} detail={t('Keep the first column visible while scrolling through the rest of the worksheet')} onClick={() => freeze('col')} />
        </Drop>
        <div className="wd-col sx-theme-col">
          <Btn icon={SquareSplitHorizontal} label={t('Split')} showLabel active={!!split} disabled={viewMode === 'pagelayout'} tip={t('Split the window into panes that scroll separately')} onClick={toggleSplit} />
        </div>
      </Group>
    </>
  );

  /* ----- Filter popover ----- */
  const filterNode = () => {
    if (!filterPop || !s.filter) return null;
    // With others in the file, filtering can be just for this person (their rows stay as they are for everyone else).
    const together = !!collab && peers.length > 0;
    const applyMine = (hiddenVals) => {
      setFilterPop(null);
      setMyHide((m) => { const h = { ...(m[s.id] || s.filter.hide || {}) }; if (hiddenVals.length) h[filterPop.c] = hiddenVals; else delete h[filterPop.c]; return { ...m, [s.id]: h }; });
      focusGrid();
    };
    return <FilterPopover key={`${filterPop.c}`} phone={phone} pop={filterPop} sheet={fs} engine={engine} si={si} onClose={() => { setFilterPop(null); focusGrid(); }}
      personal={!!mine} together={together} onApplyMine={applyMine}
      onSort={(desc) => { setFilterPop(null); if (protectBlocks('sort')) return; const g = { r1: s.filter.r1 + 1, c1: s.filter.c1, r2: filterEnd(s), c2: s.filter.c2 }; if (mergeBlocks(g)) return; mutate((sh) => { growFilter(sh, g.r2); return sortRows(sh, engine, si, g, filterPop.c, desc); }); focusGrid(); }}
      onApply={(hiddenVals) => { if (mine) { applyMine(hiddenVals); return; } setFilterPop(null); mutate((sh) => { const h = { ...(sh.filter.hide || {}) }; if (hiddenVals.length) h[filterPop.c] = hiddenVals; else delete h[filterPop.c]; sh.filter = { ...sh.filter, r2: Math.max(sh.filter.r2, filterEnd(sh)), hide: h }; }); focusGrid(); }} />;
  };

  /* ----- Right-click menus ----- */
  const painterOn = () => { if (painter) { setPainter(null); return; } const g = clampRange(s, sel); setPainter({ block: copyBlock(s, g).map((row) => row.map((x) => x.fmt)) }); setCtxMenu(null); toast(t('Select the cells to apply the formatting to (Esc to cancel)'), { type: 'info' }); focusGrid(); };
  /** The cell / row / column menu: Excel's order, plus everything else reachable by "Search the menus". */
  const cellCommands = () => {
    const z = ctxMenu?.zone;
    const ck0 = key(act.r, act.c);
    const note = s.notes?.[ck0]; const link = s.links?.[ck0]; const spark = s.sparks?.[ck0]; const comment = s.comments?.[ck0];
    if (readOnly) return [{ label: t('Copy'), icon: Copy, detail: 'Ctrl+C', run: () => copyCut(false) }, link && { label: t('Open Hyperlink'), icon: ExternalLink, run: () => openLink(act.r, act.c) }].filter(Boolean);
    return [
      { label: t('Cut'), icon: Scissors, detail: 'Ctrl+X', run: () => copyCut(true) },
      { label: t('Copy'), icon: Copy, detail: 'Ctrl+C', run: () => copyCut(false) },
      { paste: true },
      { label: t('Paste Special…'), icon: ClipboardPaste, run: () => setXd({ type: 'paste' }) },
      { sep: true },
      z === 'row' ? { label: t('Insert'), icon: Rows3, run: () => insertAxis('row') } : z === 'col' ? { label: t('Insert'), icon: Columns3, run: () => insertAxis('col') } : { label: t('Insert…'), icon: Plus, run: () => cellDialog('insert') },
      z === 'row' ? { label: t('Delete'), icon: Trash2, run: () => deleteAxis('row') } : z === 'col' ? { label: t('Delete'), icon: Trash2, run: () => deleteAxis('col') } : { label: t('Delete…'), icon: Trash2, run: () => cellDialog('delete') },
      { label: t('Clear Contents'), icon: Eraser, run: () => clearSel('contents') },
      { sep: true },
      { label: t('Sort A to Z'), icon: ArrowDownAZ, run: () => sort(false) },
      { label: t('Sort Z to A'), icon: ArrowUpAZ, run: () => sort(true) },
      { label: s.filter ? t('Remove Filter') : t('Filter'), icon: Filter, run: toggleFilter },
      { sep: true },
      { label: comment ? t('Reply to Comment') : t('New Comment'), icon: comment ? MessageSquare : MessageSquarePlus, detail: 'Ctrl+Alt+M', run: newComment },
      comment && { label: t('Delete Comment'), icon: MessageSquareX, run: () => deleteComment(act.r, act.c) },
      { label: note ? t('Edit Note') : t('New Note'), icon: StickyNote, detail: 'Shift+F2', run: noteDialog },
      note && { label: t('Delete Note'), icon: Trash2, run: () => saveNote(act.r, act.c, '') },
      note && { label: s.notesShown?.[ck0] ? t('Hide Note') : t('Show/Hide Note'), icon: Eye, run: toggleNoteShown },
      { label: link ? t('Edit Link…') : t('Link…'), icon: Link2, detail: 'Ctrl+K', run: linkDialog },
      link && { label: t('Open Hyperlink'), icon: ExternalLink, run: () => openLink(act.r, act.c) },
      link && { label: t('Remove Hyperlink'), icon: Unlink, run: removeLink },
      spark && { label: t('Clear Sparklines'), icon: Eraser, run: clearSparks },
      { sep: true },
      { label: t('Format Cells…'), icon: Settings2, detail: 'Ctrl+1', run: () => openFormat() },
      z === 'col' && { label: t('Column Width…'), icon: MoveHorizontal, run: () => sizeDialog('col') },
      z === 'row' && { label: t('Row Height…'), icon: MoveVertical, run: () => sizeDialog('row') },
      (z === 'col' || z === 'row') && { label: t('Hide'), icon: Eye, run: () => hideAxis(z, true) },
      (z === 'col' || z === 'row') && { label: t('Unhide'), icon: Eye, run: () => hideAxis(z, false) },
    ].filter(Boolean);
  };
  const searchCommands = () => [
    { label: t('Bold'), icon: Bold, detail: 'Ctrl+B', run: () => toggle('b') }, { label: t('Italic'), icon: Italic, detail: 'Ctrl+I', run: () => toggle('i') },
    { label: t('Underline'), icon: Underline, detail: 'Ctrl+U', run: () => toggle('u') }, { label: t('Wrap Text'), icon: WrapText, run: () => toggle('wrap') },
    { label: t('Merge & Center'), icon: TableCellsMerge, run: () => merge('center') }, { label: t('AutoSum'), icon: Sigma, detail: 'Alt+=', run: () => autoSum() },
    { label: t('Recommended Charts'), icon: ChartColumn, run: () => insertChart('recommended') },
    ...Object.entries(CHART_KINDS).map(([k, l]) => ({ label: t('Insert {kind} Chart', { kind: t(l) }), icon: k === 'pie' || k === 'doughnut' ? ChartPie : k === 'line' ? ChartLine : k === 'area' ? ChartArea : k === 'scatter' ? ChartScatter : k === 'bar' ? ChartBar : ChartColumn, run: () => insertChart(k) })),
    { label: t('Insert Picture'), icon: ImageIcon, run: () => picInput.current?.click() }, { label: t('Insert Text Box'), icon: TextCursorInput, run: insertTextBox },
    { label: t('Insert WordArt'), icon: WholeWord, run: insertWordArt }, { label: t('Insert Symbol'), icon: Omega, run: () => setXd({ type: 'symbol' }) },
    { label: t('PivotTable'), icon: Table2, run: openPivot }, ...Object.entries(SPARK_KINDS).map(([k, l]) => ({ label: t('{kind} Sparkline', { kind: t(l) }), icon: ChartLine, run: () => sparkDialog(k) })),
    { label: t('Header & Footer'), icon: PanelBottom, run: headerFooter },
    { label: t('Insert Today’s Date'), icon: CalendarDays, detail: 'Ctrl+;', run: insertToday }, { label: t('Insert Current Time'), icon: Clock, run: insertNow },
    { label: t('Insert Sheet'), icon: Plus, run: addSheet }, { label: t('Freeze Panes'), icon: Snowflake, run: () => freeze('cell') },
    { label: t('Unfreeze Panes'), icon: Snowflake, run: () => freeze('none') }, { label: t('Insert Sheet Rows'), icon: Rows3, run: () => insertAxis('row') },
    { label: t('Insert Sheet Columns'), icon: Columns3, run: () => insertAxis('col') }, { label: t('Delete Sheet Rows'), icon: Trash2, run: () => deleteAxis('row') },
    { label: t('Delete Sheet Columns'), icon: Trash2, run: () => deleteAxis('col') }, { label: t('Clear All'), icon: Eraser, run: () => clearSel('all') },
    { label: t('Clear Formats'), icon: Eraser, run: () => clearSel('formats') }, { label: t('Find'), icon: Search, detail: 'Ctrl+F', run: () => openFind(false) },
    { label: t('Replace'), icon: Replace, detail: 'Ctrl+H', run: () => openFind(true) }, { label: t('Remove Duplicates'), icon: ListX, run: removeDuplicates },
    { label: t('Format Painter'), icon: Paintbrush, run: painterOn }, { label: t('Paste Values'), icon: Hash, run: () => pasteFromMenu('values') },
    { label: t('Paste Formatting'), icon: Paintbrush, run: () => pasteFromMenu('formats') }, { label: t('Transpose'), icon: RotateCcw, run: () => pasteFromMenu('transpose') },
  ];
  const ctxRef = useRef(null);
  const miniRef = useRef(null);
  // Keep the menu (and the mini toolbar above it) inside the window.
  useLayoutEffect(() => {
    const el = ctxRef.current;
    if (!el) return;
    el.style.maxHeight = `${window.innerHeight - 16}px`;
    const r = el.getBoundingClientRect();
    let top = r.top;
    if (r.bottom > window.innerHeight - 8) { top = Math.max(8, window.innerHeight - 8 - r.height); el.style.top = `${top}px`; }
    if (r.right > window.innerWidth - 8) el.style.left = `${Math.max(8, window.innerWidth - 8 - r.width)}px`;
    const mini = miniRef.current;
    if (mini) {
      const mh = mini.offsetHeight;
      mini.style.left = el.style.left;
      mini.style.top = `${top - mh - 6 >= 8 ? top - mh - 6 : Math.min(window.innerHeight - mh - 8, top + el.offsetHeight + 6)}px`;
    }
  }, [ctxMenu, ctxSearch]);
  // Run a menu command, then give the keyboard back to the grid unless the command opened a dialog.
  const runCmd = (fn) => { setCtxMenu(null); setCtxSearch(''); fn(); setTimeout(() => { if (!document.querySelector('.sx-dialog')) focusGrid(); }, 0); };
  const renderCtx = () => {
    if (!ctxMenu) return null;
    const pos = { left: Math.max(8, Math.min(ctxMenu.x, window.innerWidth - 250)), top: ctxMenu.y };
    if (ctxMenu.zone === 'obj') {
      const o = objects.find((x) => x.id === ctxMenu.id);
      if (!o) return null;
      return (
        <div className="sx-ctx" ref={ctxRef} style={pos} role="menu" onMouseDown={(e) => e.stopPropagation()}>
          {textual(o) && <MenuItem icon={Pencil} label={t('Edit Text')} onClick={() => { setCtxMenu(null); startObjText(o); }} />}
          {o.type === 'chart' && (
            <>
              <MenuItem icon={Type} label={t('Edit Chart Title…')} onClick={() => {
                setCtxMenu(null);
                setDialog({ title: t('Chart Title'), fields: [{ name: 't', label: t('Title'), value: o.title || '' }], onOk: ({ t }) => { updateObject(o.id, { title: t }); setDialog(null); focusGrid(); } });
              }} />
              <MenuItem icon={Table} label={t('Select Data…')} onClick={() => {
                setCtxMenu(null);
                // A chart from Excel keeps a reference per series (maybe on other sheets): a range typed here replaces them.
                setDialog({ title: t('Select Data'), fields: [{ name: 'g', label: t('Chart data range'), value: o.range ? rangeName(o.range) : '' }], onOk: ({ g }) => { const r = parseRangeName(g.trim()); if (!r) { toast(t('Enter a range like A1:D8'), { type: 'warning' }); return; } updateObject(o.id, { range: r, series: undefined, raw: undefined, grouping: undefined }); setDialog(null); focusGrid(); } });
              }} />
              {!o.raw && <div className="sx-ctx-label">{t('Change Chart Type')}</div>}
              {!o.raw && Object.entries(CHART_KINDS).map(([k, l]) => <MenuItem key={k} label={t(l)} active={o.kind === k} onClick={() => { setCtxMenu(null); updateObject(o.id, { kind: k, ...(o.series ? { series: o.series.map(({ kind: _k, ...sr }) => sr) } : {}) }); focusGrid(); }} />)}
            </>
          )}
          {(o.type === 'shape' || o.type === 'icon' || o.type === 'text' || o.type === 'wordart') && (
            <>
              <div className="sx-ctx-label">{o.type === 'wordart' ? t('Text Color') : t('Fill')}</div>
              <div className="sx-obj-swatches">
                {OBJ_COLORS.map((c) => <button key={c} type="button" className="wd-color" style={{ background: c }} aria-label={c} onClick={() => { setCtxMenu(null); updateObject(o.id, o.type === 'wordart' ? { color: c } : { fill: c }); focusGrid(); }} />)}
              </div>
            </>
          )}
          <div className="wd-sep" />
          <MenuItem icon={BringToFront} label={t('Bring to Front')} onClick={() => { setCtxMenu(null); toEdge(selIds, true); focusGrid(); }} />
          <MenuItem icon={SendToBack} label={t('Send to Back')} onClick={() => { setCtxMenu(null); toEdge(selIds, false); focusGrid(); }} />
          {canGroup && <MenuItem icon={GroupIcon} label={t('Group')} onClick={() => { setCtxMenu(null); groupObjects(); }} />}
          {canUngroup && <MenuItem icon={Ungroup} label={t('Ungroup')} onClick={() => { setCtxMenu(null); ungroupObjects(); }} />}
          <div className="wd-sep" />
          <MenuItem icon={Trash2} label={selIds.length > 1 ? t('{n, plural, one {Delete # object} other {Delete # objects}}', { n: selIds.length }) : t('Delete')} detail={deleteKeyLabel()} onClick={() => { setCtxMenu(null); deleteObjects(selIds.length ? selIds : [o.id]); }} />
        </div>
      );
    }
    const items = cellCommands();
    const q = ctxSearch.trim().toLowerCase();
    const found = q ? (() => {
      const seen = new Set();
      return [...items, ...searchCommands()].filter((x) => x.label && x.label.toLowerCase().includes(q) && !seen.has(x.label) && seen.add(x.label)).slice(0, 12);
    })() : null;
    return (
      <>
        {!readOnly && (
          <div className="sx-mini" ref={miniRef} role="toolbar" aria-label={t('Formatting')} style={{ left: pos.left, top: Math.max(8, ctxMenu.y - 82) }} onMouseDown={(e) => e.stopPropagation()}>
            <div className="wd-row">
              <Combo id="m-font" {...P} label={t('Font')} value={af.font || DEFAULT_FONT} options={FONTS} width={108} onPick={(v) => fmtSel({ font: v === DEFAULT_FONT ? undefined : v })} render={(f) => <span style={{ fontFamily: FONT_STACK(f) }}>{f}</span>} />
              <Combo id="m-size" {...P} label={t('Font size')} value={af.size || DEFAULT_SIZE} options={SIZES} width={54} onPick={(v) => { const n = Number(v); if (n >= 1 && n <= 409) fmtSel({ size: n === DEFAULT_SIZE ? undefined : n }); }} />
              <Btn icon={AArrowUp} label={t('Increase Font Size')} onClick={() => growFont(1)} />
              <Btn icon={AArrowDown} label={t('Decrease Font Size')} onClick={() => growFont(-1)} />
              <Btn icon={Percent} label={t('Percent Style')} onClick={() => setNumber('percent', 0)} />
              <Btn label={t('Comma Style')} className="sx-comma-btn" onClick={() => { mutate((sh) => { patchFmt(sh, sel, { nf: 'number', dp: 2, sep: true }); widenFor(sh, sel); }); }}><span aria-hidden="true">,</span></Btn>
              <Btn icon={WrapText} label={t('Wrap Text')} active={!!af.wrap} onClick={() => toggle('wrap')} />
            </div>
            <div className="wd-row">
              <Btn icon={Bold} label={t('Bold')} tip={t('Bold (Ctrl+B)')} active={!!af.b} onClick={() => toggle('b')} />
              <Btn icon={Italic} label={t('Italic')} tip={t('Italic (Ctrl+I)')} active={!!af.i} onClick={() => toggle('i')} />
              <Btn icon={AlignCenter} label={t('Center')} active={af.ha === 'center'} onClick={() => fmtSel({ ha: af.ha === 'center' ? undefined : 'center' })} />
              <Drop id="m-fill" {...P} icon={PaintBucket} label={t('Fill Color')} swatch={fillColor} main={() => fmtSel({ fill: fillColor })}>
                <Palette none noneLabel={t('No Fill')} onPick={(c) => { setMenu(null); if (c) setFillColor(c); fmtSel({ fill: c || undefined }); }} />
              </Drop>
              <Drop id="m-color" {...P} icon={Baseline} label={t('Font Color')} swatch={fontColor} main={() => fmtSel({ color: fontColor })}>
                <Palette automatic="#000000" onPick={(c) => { setMenu(null); if (c !== '#000000') setFontColor(c); fmtSel({ color: c === '#000000' ? undefined : c }); }} />
              </Drop>
              <Drop id="m-bord" {...P} icon={Grid3x3} label={t('Borders')}>
                {BORDERS.map(([k, l]) => <MenuItem key={k} icon={k === 'none' ? X : k === 'all' ? Grid3x3 : Square} label={t(l)} onClick={() => { setMenu(null); setBorders(k); }} />)}
              </Drop>
              <Btn icon={ArrowLeftFromLine} label={t('Increase Decimal')} onClick={() => changeDecimals(1)} />
              <Btn icon={ArrowRightFromLine} label={t('Decrease Decimal')} onClick={() => changeDecimals(-1)} />
              <Btn icon={Paintbrush} label={t('Format Painter')} active={!!painter} onClick={painterOn} />
            </div>
          </div>
        )}
        <div className="sx-ctx" ref={ctxRef} style={pos} role="menu" aria-label={t('Cell menu')} onMouseDown={(e) => e.stopPropagation()}>
          <div className="sx-ctx-search">
            <Search size={14} aria-hidden="true" />
            <input value={ctxSearch} placeholder={t('Search the menus')} aria-label={t('Search the menus')} onChange={(e) => setCtxSearch(e.target.value)}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === 'Escape') { e.preventDefault(); setCtxMenu(null); setCtxSearch(''); focusGrid(); }
                if (e.key === 'Enter' && found?.[0]) { e.preventDefault(); runCmd(found[0].run); }
              }} />
          </div>
          {found ? (found.length ? found.map((x) => <MenuItem key={x.label} icon={x.icon} label={x.label} detail={x.detail} onClick={() => runCmd(x.run)} />) : <div className="sx-ctx-empty">{t('No commands match “{q}”', { q: ctxSearch })}</div>)
            : items.map((x, i) => {
              if (x.sep) return <div key={`s${i}`} className="wd-sep" />;
              if (x.paste) {
                return (
                  <div key="paste" className="sx-ctx-paste">
                    <div className="sx-ctx-label">{t('Paste Options:')}</div>
                    <div className="sx-ctx-paste-row">
                      <button type="button" className="sx-paste-btn" onClick={() => runCmd(() => pasteFromMenu('all'))} aria-label={t('Paste')} data-tip={t('Paste (Ctrl+V)')}><ClipboardPaste size={18} /></button>
                      <button type="button" className="sx-paste-btn" onClick={() => runCmd(() => pasteFromMenu('values'))} aria-label={t('Paste Values')} data-tip={t('Values')}><Hash size={18} /></button>
                      <button type="button" className="sx-paste-btn" onClick={() => runCmd(() => pasteFromMenu('formats'))} aria-label={t('Paste Formatting')} data-tip={t('Formatting')}><Paintbrush size={18} /></button>
                      <button type="button" className="sx-paste-btn" onClick={() => runCmd(() => pasteFromMenu('transpose'))} aria-label={t('Transpose')} data-tip={t('Transpose')}><RotateCcw size={18} /></button>
                    </div>
                  </div>
                );
              }
              return <MenuItem key={x.label} icon={x.icon} label={x.label} detail={x.detail} onClick={() => runCmd(x.run)} />;
            })}
        </div>
      </>
    );
  };

  /** Data → Group: the outline margins with level buttons and +/− buttons (rows on the left, columns on top). */
  const outlineNode = () => {
    const rowsOl = s.outline?.rows || []; const colsOl = s.outline?.cols || [];
    if (!rowsOl.length && !colsOl.length) return null;
    const out = [];
    const btn = (k, x, y, label, onClick, tip) => (
      <button key={k} type="button" className="sx-ol-btn" style={{ left: x, top: y }} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onClick={onClick} aria-label={tip} data-tip={tip}>{label}</button>
    );
    if (rowsOl.length) {
      for (let n = 1; n <= rowLevels + 1; n++) out.push(btn(`rl${n}`, 6 + (n - 1) * 14, Math.max(2, olH + 3), n, () => showLevel('rows', n), t('Show row level {n}', { n })));
      for (const g of rowsOl) {
        const x = 9 + (g.level - 1) * 14;
        const pa = paneOf(g.from, 0); const pb = paneOf(Math.min(g.to + 1, nRows - 1), 0);
        const y1 = pa.y + rowY(g.from) - pa.by; const yEnd = pb.y + rowY(Math.min(g.to + 1, nRows - 1)) - pb.by;
        if (yEnd < hh - 20 || y1 > vh) continue;
        if (!g.collapsed) out.push(<div key={`rg${g.from}-${g.to}`} className="sx-ol-line v" style={{ left: x + 3, top: Math.max(hh, y1 + 3), height: Math.max(0, yEnd - Math.max(hh, y1 + 3) + 2) }} />);
        if (yEnd >= hh - 2) out.push(btn(`rb${g.from}-${g.to}`, x - 3, yEnd + 3, g.collapsed ? '+' : '−', () => setCollapsed('rows', g, !g.collapsed), g.collapsed ? t('Show detail') : t('Hide detail')));
      }
    }
    if (colsOl.length) {
      for (let n = 1; n <= colLevels + 1; n++) out.push(btn(`cl${n}`, Math.max(2, olW + 3), 4 + (n - 1) * 14, n, () => showLevel('cols', n), t('Show column level {n}', { n })));
      for (const g of colsOl) {
        const y = 7 + (g.level - 1) * 14;
        const pa = paneOf(0, g.from); const pb = paneOf(0, Math.min(g.to + 1, nCols - 1));
        const x1 = pa.x + colX(g.from) - pa.bx; const xEnd = pb.x + colX(Math.min(g.to + 1, nCols - 1)) - pb.bx;
        if (xEnd < hw - 20 || x1 > vw) continue;
        if (!g.collapsed) out.push(<div key={`cg${g.from}-${g.to}`} className="sx-ol-line h" style={{ top: y + 3, left: Math.max(hw, x1 + 3), width: Math.max(0, xEnd - Math.max(hw, x1 + 3) + 2) }} />);
        if (xEnd >= hw - 2) out.push(btn(`cb${g.from}-${g.to}`, xEnd + 3, y - 3, g.collapsed ? '+' : '−', () => setCollapsed('cols', g, !g.collapsed), g.collapsed ? t('Show detail') : t('Hide detail')));
      }
    }
    return (
      <>
        {olW > 0 && <div className="sx-ol-gutter v" style={{ width: olW, height: vh }} />}
        {olH > 0 && <div className="sx-ol-gutter h" style={{ height: olH, width: vw }} />}
        {out}
      </>
    );
  };
  /** Data Validation on screen: the list arrow and list, the input message, and Circle Invalid Data. */
  const validationNode = () => {
    const out = [];
    const rect = (r, c) => { const p = paneOf(r, c); return { x: p.x + colX(c) - p.bx, y: p.y + rowY(r) - p.by, w: colW(c), h: rowHt(r) }; };
    if (actRule && !edit && !readOnly) {
      const b = rect(act.r, act.c);
      if (actRule.type === 'list' && actRule.dropdown !== false) {
        out.push(<button key="dvb" type="button" className="sx-dv-btn" style={{ left: b.x + b.w + 1, top: b.y + b.h - 18 }} aria-label={t('Show list')} aria-expanded={dvOpen}
          onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); }} onClick={() => setDvOpen(!dvOpen)}><ChevronDown size={12} /></button>);
        if (dvOpen) {
          const items = listItems(actRule, book, si, engine, { r: act.r, c: act.c });
          out.push(
            <ValidationList key="dvl" items={items} current={textOf(engine, s, si, act.r, act.c)} style={{ left: b.x, top: b.y + b.h + 1, minWidth: Math.max(b.w + 18, 120) }}
              onPick={(it) => { setDvOpen(false); mutate((sh) => writeCell(sh, act.r, act.c, it)); focusGrid(); }} />,
          );
        }
      }
      if (actRule.showInput !== false && (actRule.inputTitle || actRule.inputMsg) && !dvOpen) {
        out.push(<div key="dvm" className="sx-dv-msg" role="note" style={{ left: b.x + Math.min(b.w, 40), top: b.y + b.h + 6 }}>{actRule.inputTitle && <strong>{actRule.inputTitle}</strong>}{actRule.inputMsg && <span>{actRule.inputMsg}</span>}</div>);
      }
    }
    if (circles) {
      for (const cl of circles) {
        if (validates(ruleAt(s, cl.r, cl.c), engine.value(si, cl.r, cl.c), book, si, cl, engine) || getRaw(s, cl.r, cl.c) === '') continue; // fixed since
        const b = rect(cl.r, cl.c);
        out.push(<div key={`ci${cl.r}:${cl.c}`} className="sx-dv-circle" style={{ left: b.x - 4, top: b.y - 3, width: b.w + 8, height: b.h + 6 }} />);
      }
    }
    return out;
  };

  /** Tracer arrows (Formulas → Trace Precedents / Dependents / Error) in the main pane. */
  const arrowsNode = (p) => {
    if (!arrows.length) return null;
    const cx = (c) => colX(c) + colW(c) / 2; const cy = (r) => rowY(r) + rowHt(r) / 2;
    const parts = [];
    arrows.forEach((a, i) => {
      const color = a.kind === 'err' ? '#C00000' : '#2F5BD8';
      const marker = a.kind === 'err' ? 'url(#sx-arrow-err)' : 'url(#sx-arrow)';
      const fromHere = a.from.si === si; const toHere = a.to.si === si;
      if (fromHere && toHere) {
        const multi = a.from.r1 !== a.from.r2 || a.from.c1 !== a.from.c2;
        const r2 = Math.min(a.from.r2, nRows - 1); const c2 = Math.min(a.from.c2, nCols - 1);
        if (multi) parts.push(<rect key={`b${i}`} x={colX(a.from.c1)} y={rowY(a.from.r1)} width={colX(c2 + 1) - colX(a.from.c1)} height={rowY(r2 + 1) - rowY(a.from.r1)} fill="none" stroke={color} strokeWidth="1.5" />);
        const x1 = cx(a.from.c1); const y1 = cy(a.from.r1); const x2 = cx(a.to.c); const y2 = cy(a.to.r);
        parts.push(<g key={`a${i}`}><circle cx={x1} cy={y1} r="3" fill={color} /><line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth="1.5" markerEnd={marker} /></g>);
      } else if (toHere || fromHere) {
        // The other end is on another sheet: a small worksheet icon with a dashed line, as in Excel.
        const x2 = toHere ? cx(a.to.c) : cx(a.from.c1); const y2 = toHere ? cy(a.to.r) : cy(a.from.r1);
        const ix = toHere ? x2 - 70 : x2 + 50; const iy = toHere ? y2 - 34 : y2 + 24;
        parts.push(
          <g key={`x${i}`}>
            <line x1={toHere ? ix + 8 : x2} y1={toHere ? iy + 6 : y2} x2={toHere ? x2 : ix + 8} y2={toHere ? y2 : iy + 6} stroke="#222" strokeWidth="1.3" strokeDasharray="4 3" markerEnd="url(#sx-arrow-ext)" />
            <rect x={ix} y={iy} width="16" height="12" fill="#fff" stroke="#222" strokeWidth="1" />
            <path d={`M ${ix} ${iy + 4} H ${ix + 16} M ${ix} ${iy + 8} H ${ix + 16} M ${ix + 6} ${iy} V ${iy + 12}`} stroke="#222" strokeWidth="0.8" />
          </g>,
        );
      }
    });
    return (
      <svg className="sx-arrows" width={p.w} height={p.h} aria-hidden="true">
        <defs>
          <marker id="sx-arrow" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto"><path d="M0,1 L9,5 L0,9 Z" fill="#2F5BD8" /></marker>
          <marker id="sx-arrow-err" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto"><path d="M0,1 L9,5 L0,9 Z" fill="#C00000" /></marker>
          <marker id="sx-arrow-ext" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto"><path d="M0,1 L9,5 L0,9 Z" fill="#222" /></marker>
        </defs>
        <g transform={`translate(${-p.bx},${-p.by})`}>{parts}</g>
      </svg>
    );
  };

  /** Floating objects in the main pane, plus the selected one's toolbar. */
  const objectsNode = (p) => objects.filter((o) => !o.hidden).map((o) => {
    const g = objPreview?.[o.id] ? { ...o, ...objPreview[o.id] } : o;
    const shown = editObj === o.id ? { ...g, text: objText } : g;
    return (
      <SheetObject key={o.id} obj={shown} left={g.x - p.bx} top={g.y - p.by} data={o.type === 'chart' ? objectChartData(engine, book, si, o) : null} colors={theme.colors}
        selected={selIds.includes(o.id)} handles={selIds.length === 1} readOnly={readOnly} editing={editObj === o.id}
        onDown={(e, mode) => objDown(e, o, mode)}
        onDouble={(e) => { e.stopPropagation(); if (!readOnly && textual(o)) startObjText(o); }}
        onContext={(e) => { e.preventDefault(); e.stopPropagation(); }}
        onText={setObjText} onTextDone={finishObjText} />
    );
  });

  const tabs = readOnly ? [] : [['home', 'Home'], ['insert', 'Insert'], ['draw', 'Draw'], ['layout', 'Page Layout'], ['formulas', 'Formulas'], ['data', 'Data'], ['review', 'Review'], ['view', 'View']];

  const totalW = colLeft[nCols];
  const totalH = rowTop[nRows];

  return (
    <div className={`sx-editor-root wd-editor ${readOnly ? 'readonly' : ''}`} ref={rootRef} style={{ '--sx-font': `'${theme.font}'` }} onContextMenu={(e) => { if (e.target.closest('.sx-view')) e.preventDefault(); }}>
      {!readOnly && phone && phoneBar()}
      {!readOnly && (!phone || mMore) && (
        <MoreSheet phone={phone} onClose={() => { setMenu(null); setMMore(false); }}>
          <div className="wd-tabs">
            <div className="wd-drop" data-menu="file">
              <button type="button" className={`wd-tab wd-file sx-file ${menu === 'file' ? 'on' : ''}`} onMouseDown={keep} onClick={() => setMenu(menu === 'file' ? null : 'file')} aria-haspopup="true" aria-expanded={menu === 'file'} aria-keyshortcuts="Alt+F">{t('File')}{keyTips && <span className="sx-keytip" aria-hidden="true">F</span>}</button>
              {menu === 'file' && (
                <div className="wd-pop" role="menu" onKeyDown={menuKeys}>
                  {onSave && <MenuItem icon={Save} label={t('Save')} detail="Ctrl+S" onClick={() => { setMenu(null); if (edit) commitEdit(); if (isCsv && bookRef.current.sheets.length > 1) csvWarn(); setTimeout(() => onSave(), 0); }} />}
                  <MenuItem icon={FileDown} label={t('Download as Excel (.xlsx)')} onClick={() => download('xlsx')} />
                  <MenuItem icon={FileDown} label={t('Download this sheet as CSV')} onClick={() => download('csv')} />
                  <MenuItem icon={Printer} label={t('Print / Save as PDF')} detail="Ctrl+P" onClick={() => { setMenu(null); printSheet(bookRef.current, si, name); }} />
                </div>
              )}
            </div>
            <div className="wd-tablist" role="tablist" aria-label={t('Ribbon')}>
              {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} aria-keyshortcuts={`Alt+${KEYTIPS[k]}`} className={`wd-tab ${tab === k ? 'on' : ''}`} onMouseDown={keep} onClick={() => setTab(k)}>{k === 'layout' ? (t('Page Layout (ribbon tab)') === 'Page Layout (ribbon tab)' ? l : t('Page Layout (ribbon tab)')) : t(l)}{keyTips && <span className="sx-keytip" aria-hidden="true">{KEYTIPS[k]}</span>}</button>)}
            </div>
            <div className="wd-tabs-right">
              <Btn icon={Undo2} label={t('Undo')} tip={t('Undo (Ctrl+Z)')} onClick={undo} disabled={!hist.undo} />
              <Btn icon={Redo2} label={t('Redo')} tip={t('Redo (Ctrl+Y)')} onClick={redo} disabled={!hist.redo} />
            </div>
          </div>
          <div className="wd-ribbon sx-ribbon" ref={ribbonRef} role="toolbar" aria-label={t('{tab} tools', { tab: t((tabs.find(([k]) => k === tab) || [])[1] || tab) })}>
            {ribbonMore.l && <span className="sx-ribbon-edge l"><button type="button" className="sx-ribbon-more" tabIndex={-1} aria-label={t('Scroll the ribbon left')} onMouseDown={keep} onClick={() => ribbonRef.current?.scrollBy({ left: -200, behavior: 'smooth' })}><ChevronLeft size={16} /></button></span>}
            {tab === 'home' && home}
            {tab === 'insert' && insertTab}
            {tab === 'draw' && drawTab}
            {tab === 'layout' && layoutTab}
            {tab === 'formulas' && formulasTab}
            {tab === 'data' && dataTab}
            {tab === 'review' && reviewTab}
            {tab === 'view' && viewTab}
            {ribbonMore.r && <span className="sx-ribbon-edge r"><button type="button" className="sx-ribbon-more" tabIndex={-1} aria-label={t('Scroll the ribbon right')} onMouseDown={keep} onClick={() => ribbonRef.current?.scrollBy({ left: 200, behavior: 'smooth' })}><ChevronRight size={16} /></button></span>}
          </div>
        </MoreSheet>
      )}

      {formulaBar && (
        <div className="sx-fbar">
          <input ref={nameBox} className="sx-namebox" aria-label={t('Name Box')} value={nameDraft ?? nameBoxText}
            onFocus={(e) => e.target.select()}
            onChange={(e) => setNameDraft(e.target.value)} onBlur={() => setNameDraft(null)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); goName(e.target.value); setNameDraft(null); e.target.blur(); } if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setNameDraft(null); focusGrid(); } }} />
          <div className="sx-fbar-btns">
            <button type="button" className="sx-fx-btn" disabled={!edit} onMouseDown={keep} onClick={cancelEdit} aria-label={t('Cancel')} data-tip={t('Cancel')}><X size={15} /></button>
            <button type="button" className="sx-fx-btn" disabled={!edit} onMouseDown={keep} onClick={() => commitEdit()} aria-label={t('Enter')} data-tip={t('Enter')}><Check size={15} /></button>
            <button type="button" className="sx-fx-btn fx" disabled={readOnly} onMouseDown={keep} onClick={() => { if (!edit) startEdit('=', 'edit'); }} aria-label={t('Insert Function')} data-tip={t('Insert Function')} />
          </div>
          <textarea ref={barInput} className="sx-formula" aria-label={t('Formula Bar')} value={barText} readOnly={readOnly} spellCheck={false} rows={1}
            onFocus={(e) => { if (!readOnly && !edit && !cellEditable(s, act.r, act.c, openRanges)) { e.target.blur(); blockedEdit(act.r, act.c); return; } if (!readOnly && !edit) { const raw = getRaw(s, act.r, act.c); setEdit({ r: act.r, c: act.c, text: editText(raw, af), mode: 'edit', bar: true }); } else if (edit && !edit.bar) setEdit({ ...edit, bar: true, mode: 'edit' }); }}
            onChange={(e) => { pointRef.current = null; setEdit({ ...(edit || { r: act.r, c: act.c, mode: 'edit' }), text: e.target.value, bar: true }); }}
            onKeyDown={(e) => onEditKey(e, true)} />
        </div>
      )}

      <div className="sx-body">
        {find.open && (
          <div className="wd-find sx-find" role="search" aria-label={find.replace ? t('Find and replace') : t('Find')} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFind((f) => ({ ...f, open: false })); focusGrid(); } }}>
            <div className="wd-find-row">
              <Search size={15} aria-hidden="true" />
              <input ref={findInput} className="input" value={find.text} placeholder={t('Find what')} aria-label={t('Find what')}
                onChange={(e) => setFind((f) => ({ ...f, text: e.target.value, idx: 0 }))}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); goMatch(find.idx + (e.shiftKey ? -1 : matches.length && sel.r1 === matches[find.idx % matches.length]?.r && sel.c1 === matches[find.idx % matches.length]?.c ? 1 : 0)); } }} />
              <span className="wd-find-count" role="status" aria-live="polite">{find.text ? (matches.length ? t('{n} of {total}', { n: (find.idx % matches.length) + 1, total: `${matches.length}${matches.length >= 10000 ? '+' : ''}` }) : t('No results')) : ''}</span>
              <button type="button" className="icon-btn sm" onClick={() => goMatch(find.idx - 1)} disabled={!matches.length} aria-label={t('Find previous')}><ChevronUp size={16} /></button>
              <button type="button" className="icon-btn sm" onClick={() => goMatch(find.idx + 1)} disabled={!matches.length} aria-label={t('Find next')}><ChevronDown size={16} /></button>
              <button type="button" className="icon-btn sm" onClick={() => { setFind((f) => ({ ...f, open: false })); focusGrid(); }} aria-label={t('Close find')}><X size={16} /></button>
            </div>
            {find.replace && (
              <div className="wd-find-row">
                <Replace size={15} aria-hidden="true" />
                <input className="input" value={find.repl} placeholder={t('Replace with')} aria-label={t('Replace with')} onChange={(e) => setFind((f) => ({ ...f, repl: e.target.value }))} />
                <button type="button" className="btn btn-secondary btn-sm" onClick={replaceOne} disabled={!matches.length}>{t('Replace')}</button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={replaceAll} disabled={!matches.length}>{t('Replace All')}</button>
              </div>
            )}
            <div className="wd-find-opts">
              <label><input type="checkbox" checked={find.matchCase} onChange={(e) => setFind((f) => ({ ...f, matchCase: e.target.checked, idx: 0 }))} /> {t('Match case')}</label>
              <label><input type="checkbox" checked={find.whole} onChange={(e) => setFind((f) => ({ ...f, whole: e.target.checked, idx: 0 }))} /> {t('Match entire cell contents')}</label>
              {!find.replace && !readOnly && <button type="button" className="link-btn" onClick={() => setFind((f) => ({ ...f, replace: true }))}>{t('Replace…')}</button>}
            </div>
          </div>
        )}
        {viewMode === 'pagelayout' ? plNode() : (
        <div className={`sx-scroll ${viewMode === 'pbreak' ? 'pbreak' : ''} ${painter ? 'painting' : ''} ${drawTool === 'eraser' ? 'erasing' : drawTool === 'lasso' ? 'lassoing' : drawTool ? 'inking' : ''}`} ref={scroller} onScroll={onScroll}>
          <div className="sx-view" ref={viewRef} style={{ width: view.w, height: view.h }} onMouseDown={(e) => onMouseDown(e)} onPointerDown={onPointerDown} onDoubleClick={onDoubleClick} onClick={phone ? onPhoneTap : undefined}
            role="grid" aria-label={t('{name} sheet', { name: s.name })} aria-rowcount={MAX_ROWS} aria-colcount={MAX_COLS} aria-multiselectable="true" aria-readonly={readOnly || undefined}
            onMouseMove={onViewMove} onMouseLeave={() => { if (noteHover) setNoteHover(null); if (cHover) setCHover(null); }}>
            <div className={`sx-zoom ${s.grid === false ? 'nogrid' : ''} fx-${theme.effects}`} style={{ zoom, width: vw, height: vh }}>
              {panes.map((p) => (
                <div key={p.key} className={`sx-pane sx-pane-${p.key}`} style={{ left: p.x, top: p.y, width: p.w, height: p.h }}>
                  {p.key === 'main' && s.bg && <div className="sx-bg" style={{ left: -p.bx, top: -p.by, width: totalW, height: totalH, backgroundImage: `url(${s.bg})` }} />}
                  {renderPane(p)}
                  {overlays(p)}
                  {p.key === 'main' && viewMode === 'pbreak' && pbNode(p)}
                  {p.key === 'main' && breakLines && viewMode !== 'pbreak' && (
                    <>
                      {breakLines.cols.map((c) => <div key={`bc${c}`} className={`sx-pb v ${breakLines.manCols.includes(c) ? 'man' : ''}`} style={{ left: colX(c) - p.bx, height: p.h }} />)}
                      {breakLines.manCols.filter((c) => !breakLines.cols.includes(c)).map((c) => <div key={`mc${c}`} className="sx-pb v man" style={{ left: colX(c) - p.bx, height: p.h }} />)}
                      {breakLines.rows.map((r) => <div key={`br${r}`} className={`sx-pb h ${breakLines.manRows.includes(r) ? 'man' : ''}`} style={{ top: rowY(r) - p.by, width: p.w }} />)}
                      {breakLines.manRows.filter((r) => !breakLines.rows.includes(r)).map((r) => <div key={`mr${r}`} className="sx-pb h man" style={{ top: rowY(r) - p.by, width: p.w }} />)}
                    </>
                  )}
                  {p.key === 'main' && objectsNode(p)}
                  {p.key === 'main' && !hideInk && (ink.length > 0 || liveInk) && (
                    <InkLayer strokes={ink} live={liveInk?.points ? liveInk : null} lasso={liveInk?.lasso} selected={inkSel} move={inkMove} erasing={inkErase} replay={replay} bx={p.bx} by={p.by} w={p.w} h={p.h} />
                  )}
                  {p.key === 'main' && arrowsNode(p)}
                </div>
              ))}
              {fr.r > 0 && (split
                ? <div className="sx-split-bar h" role="separator" aria-orientation="horizontal" aria-label={t('Split bar: drag to move, drag to the edge to remove')} style={{ left: 0, top: hh + frH - 3, width: vw }} onMouseDown={splitDrag('row')} />
                : <div className="sx-freeze-h" style={{ left: hw, top: hh + frH - 1, width: vw - hw }} />)}
              {fr.c > 0 && (split
                ? <div className="sx-split-bar v" role="separator" aria-orientation="vertical" aria-label={t('Split bar: drag to move, drag to the edge to remove')} style={{ left: hw + frW - 3, top: 0, height: vh }} onMouseDown={splitDrag('col')} />
                : <div className="sx-freeze-v" style={{ left: hw + frW - 1, top: hh, height: vh - hh }} />)}
              {headings && (
                <>
                  {fr.c > 0 && colHeaders(leftCols, offX, hw, frW)}
                  {colHeaders(visCols, frW + sx, hw + frW, paneW)}
                  {fr.r > 0 && rowHeaders(topRows, offY, hh, frH)}
                  {rowHeaders(visRows, frH + sy, hh + frH, paneH)}
                  <div className="sx-corner" style={{ width: hw, height: hh }} aria-label={t('Select all')} role="button" tabIndex={-1}><span /></div>
                </>
              )}
              {editorNode()}
              {outlineNode()}
              {validationNode()}
              {shownNotes.map((nt) => {
                const p = paneOf(nt.r, nt.c);
                return (
                  <div key={`n${nt.r},${nt.c}`} className="sx-note-pop" role="tooltip" style={{ left: p.x + colX(nt.c + 1) - p.bx + 6, top: Math.max(0, p.y + rowY(nt.r) - p.by) }}>
                    {s.notes[key(nt.r, nt.c)]}
                  </div>
                );
              })}
              {(cCard || (cHover && comments[key(cHover.r, cHover.c)])) && (() => {
                const at = cCard || cHover;
                const p = paneOf(at.r, at.c);
                const k = key(at.r, at.c);
                return (
                  <div className={`sx-ccard ${cCard ? 'open' : ''}`} role={cCard ? 'dialog' : 'tooltip'} aria-label={t('Comment on {cell}', { cell: cellName(at.r, at.c) })}
                    style={{ left: p.x + colX(at.c + 1) - p.bx + 8, top: Math.max(0, p.y + rowY(at.r) - p.by) }}
                    onMouseDown={(e) => e.stopPropagation()} onMouseMove={(e) => e.stopPropagation()}
                    onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setCCard(null); focusGrid(); } }}>
                    <CommentThread cell={cellName(at.r, at.c)} thread={comments[k] || null} author={author} readOnly={readOnly || !cCard} autoFocus={!!cCard} compact={!cCard}
                      onPost={(text) => postComment(at.r, at.c, text)} onResolve={() => resolveComment(at.r, at.c)} onDelete={() => deleteComment(at.r, at.c)}
                      onDeletePost={(id) => deletePost(at.r, at.c, id)} onCancel={() => { setCCard(null); focusGrid(); }} />
                  </div>
                );
              })()}
            </div>
            <textarea ref={sink} className="sx-sink" readOnly={readOnly} inputMode={phone ? 'none' : undefined} aria-roledescription="cell" aria-describedby={announceId}
              aria-label={selObj ? t('{type} selected. Delete removes it, arrow keys move it.', { type: t({ chart: 'Chart', image: 'Picture', shape: 'Shape', icon: 'Graphic', text: 'TextBox', wordart: 'WordArt' }[objects.find((o) => o.id === selObj)?.type] || 'Object') }) : `${t('Cell {cell}', { cell: cellName(act.r, act.c) })}${textOf(engine, s, si, act.r, act.c) ? `: ${textOf(engine, s, si, act.r, act.c)}` : ''}${s.links?.[key(act.r, act.c)] ? t(', link') : ''}${s.notes?.[key(act.r, act.c)] ? t(', note: {note}', { note: s.notes[key(act.r, act.c)] }) : ''}${comments[actKey] ? t('{n, plural, one {, comment thread with # post} other {, comment thread with # posts}}', { n: comments[actKey].thread.length }) : ''}`}
              value="" onChange={() => {}} onKeyDown={onGridKey} onCopy={(e) => onCopy(e)} onCut={(e) => { if (!readOnly) onCopy(e, true); }} onPaste={onPaste} />
          </div>
          <div className="sx-spacer" style={{ width: (hw + totalW) * zoom, height: (hh + totalH) * zoom, marginTop: -view.h }} />
        </div>
        )}
        {selPane && (
          <aside className="sx-selpane" aria-label={t('Selection pane')}>
            <div className="sx-selpane-head">
              <strong>{t('Selection')}</strong>
              <button type="button" className="icon-btn sm" onClick={() => setSelPane(false)} aria-label={t('Close selection pane')}><X size={15} /></button>
            </div>
            <div className="sx-selpane-tools">
              <button type="button" className="link-btn" disabled={readOnly || !objects.length} onClick={() => mutate((sh) => { sh.objects = (sh.objects || []).map((o) => ({ ...o, hidden: undefined })); })}>{t('Show All')}</button>
              <button type="button" className="link-btn" disabled={readOnly || !objects.length} onClick={() => { setSelObj(null); mutate((sh) => { sh.objects = (sh.objects || []).map((o) => ({ ...o, hidden: true })); }); }}>{t('Hide All')}</button>
            </div>
            {objects.length === 0 ? <p className="sx-selpane-empty">{t('No charts, pictures or shapes on this sheet.')}</p> : (
              <ul className="sx-selpane-list">
                {[...objects].reverse().map((o) => (
                  <li key={o.id} className={selIds.includes(o.id) ? 'on' : ''}>
                    <button type="button" className="sx-selpane-name" title={t('Ctrl+click to select several')} disabled={o.hidden} aria-current={selIds.includes(o.id) ? 'true' : undefined}
                      onClick={(e) => { if (o.hidden) return; if (e.ctrlKey || e.metaKey || e.shiftKey) setSelIds((cur) => (cur.includes(o.id) ? cur.filter((x) => x !== o.id) : [...cur, o.id])); else { setSelIds(groupOf(o.id).filter((x) => x !== o.id).concat(o.id)); revealObject(o); } focusGrid(); }}>
                      {objLabel(o)}{o.group && <span className="sx-selpane-group">{t('Group (noun)') === 'Group (noun)' ? 'Group' : t('Group (noun)')}</span>}
                    </button>
                    <button type="button" className="icon-btn sm" disabled={readOnly} onClick={() => { if (!o.hidden && selObj === o.id) setSelObj(null); updateObject(o.id, { hidden: !o.hidden || undefined }); }}
                      aria-label={o.hidden ? t('Show {name}', { name: objLabel(o) }) : t('Hide {name}', { name: objLabel(o) })} data-tip={o.hidden ? t('Show') : t('Hide')}>{o.hidden ? <EyeOff size={15} /> : <Eye size={15} />}</button>
                  </li>
                ))}
              </ul>
            )}
            <p className="sx-selpane-hint">{t('Top of the list is in front. Use Bring Forward / Send Backward to reorder.')}</p>
          </aside>
        )}
        {queriesOpen && (
          <aside className="sx-selpane" aria-label={t('Queries & Connections')}>
            <div className="sx-selpane-head">
              <strong>{t('Queries & Connections')}</strong>
              <button type="button" className="icon-btn sm" onClick={() => setQueriesOpen(false)} aria-label={t('Close Queries & Connections')}><X size={15} /></button>
            </div>
            {queries.length === 0 ? <p className="sx-selpane-empty">{t('No queries yet. Use Get Data to import a CSV, workbook, JSON file or web address.')}</p> : (
              <ul className="sx-query-list">
                {queries.map((q) => (
                  <li key={q.id}>
                    <div className="sx-query-name">{q.kind === 'web' ? <Globe size={14} /> : <FileText size={14} />}<span className="truncate" title={q.url || q.name}>{q.name}</span></div>
                    <div className="sx-fc-hint">{t('{n, plural, one {# row loaded} other {# rows loaded}}', { n: q.target?.rows ?? 0 })} · {q.target?.sheet}{q.at ? ` · ${new Date(q.at).toLocaleString()}` : ''}</div>
                    <div className="sx-query-actions">
                      {q.kind === 'web' && <button type="button" className="link-btn" onClick={() => refreshAll(q.id)}>{t('Refresh')}</button>}
                      <button type="button" className="link-btn" onClick={() => { const i = book.sheets.findIndex((x) => x.name === q.target?.sheet); if (i >= 0) goCell({ si: i, r: q.target.r, c: q.target.c }); else toast(t('That sheet no longer exists.'), { type: 'info' }); }}>{t('Go to data')}</button>
                      <button type="button" className="link-btn danger-text" onClick={() => mutate((_, b) => { b.queries = (b.queries || []).filter((x) => x.id !== q.id); })}>{t('Delete')}</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        )}
        {watchOpen && (
          <aside className="sx-selpane sx-watch" aria-label={t('Watch Window')}>
            <div className="sx-selpane-head">
              <strong>{t('Watch Window')}</strong>
              <button type="button" className="icon-btn sm" onClick={() => setWatchOpen(false)} aria-label={t('Close Watch Window')}><X size={15} /></button>
            </div>
            <div className="sx-selpane-tools">
              <button type="button" className="link-btn" onClick={addWatch}>{t('Add Watch')}</button>
              <button type="button" className="link-btn" disabled={!watchSel} onClick={() => { setWatches((cur) => cur.filter((w) => w.id !== watchSel)); setWatchSel(null); }}>{t('Delete Watch')}</button>
            </div>
            {watches.length === 0 ? <p className="sx-selpane-empty">{t('Select cells and choose Add Watch to see their values here while you work elsewhere.')}</p> : (
              <div className="sx-watch-list" role="table" aria-label={t('Watched cells')}>
                <div className="sx-watch-row head" role="row"><span role="columnheader">{t('Cell')}</span><span role="columnheader">{t('Value')}</span></div>
                {watches.map((w) => {
                  const sh = book.sheets[w.si];
                  if (!sh) return null;
                  const raw = sh.data[w.r]?.[w.c] ?? '';
                  return (
                    <button key={w.id} type="button" role="row" className={`sx-watch-row ${watchSel === w.id ? 'on' : ''}`} onClick={() => setWatchSel(w.id)} onDoubleClick={() => goCell(w)}
                      title={raw ? `${raw}\n${t('Double-click to go to the cell')}` : t('Double-click to go to the cell')}>
                      <span role="cell" className="truncate">{sh.name}!{cellName(w.r, w.c)}</span>
                      <span role="cell" className="truncate">{raw === '' ? '' : textOf(engine, sh, w.si, w.r, w.c)}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </aside>
        )}
        {navOpen && (
          <NavigationPane book={book} si={si} itemsOf={(i) => navItems(book, i, nameSheetOf)} onSheet={(i) => switchSheet(i)} onItem={navGo} onClose={() => { setNavOpen(false); focusGrid(); }} />
        )}
        {rPane === 'comments' && (
          <CommentsPane sheet={s} author={author} activeKey={cCard ? key(cCard.r, cCard.c) : actKey} readOnly={readOnly} onClose={() => setRPane(null)}
            onGo={(r, c) => select({ r, c })} onNew={newComment} onPost={postComment} onResolve={resolveComment} onDelete={deleteComment} onDeletePost={deletePost} />
        )}
        {rPane === 'a11y' && (
          <AccessibilityPane issues={a11yIssues} onGo={goIssue} onFix={fixIssue} onRecheck={() => setA11yTick((x) => x + 1)} onClose={() => setRPane(null)}
            objName={(x) => { const o = (book.sheets[x.si]?.objects || []).find((y) => y.id === x.objId); return o?.name ? `${o.name} (${x.sheet})` : x.label; }} />
        )}
        {rPane === 'perf' && <PerformancePane issues={perfIssues} onClean={(i) => cleanSheets([i])} onCleanAll={() => cleanSheets(perfIssues.map((x) => x.si))} onClose={() => setRPane(null)} />}
        {rPane === 'changes' && <ChangesPane changes={book.changes} sheetName={s.name} selText={rangeName(clampRange(s, sel))} inSel={changeInSel} onGo={goChange} onClose={() => setRPane(null)} />}
        {rPane === 'thesaurus' && <ThesaurusPane initial={firstWord()} lookup={async (w) => (await loadDict()).synonyms(w)} onInsert={insertSynonym} onClose={() => setRPane(null)} />}
      </div>

      <div className="sx-bottom">
        <div className="sx-tabs">
          <div className="sx-tablist" role="tablist" aria-label={t('Sheets')}>
          {book.sheets.map((sh, i) => (isSheetHidden(sh) ? null : renaming === i ? (
            <input key={i} className="sx-tab-rename" defaultValue={sh.name} autoFocus aria-label={t('Sheet name')} onFocus={(e) => e.target.select()}
              onBlur={(e) => doRename(i, e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } if (e.key === 'Escape') { e.preventDefault(); setRenaming(null); focusGrid(); } }} />
          ) : (
            // Roving tabindex: the active sheet's tab is the one Tab stops on; arrow keys / Home / End move between
            // sheets, F2 or Enter renames; double-click renames too.
            <button key={i} type="button" role="tab" data-si={i} aria-selected={i === si} tabIndex={i === si ? 0 : -1} className={`sx-tab ${i === si ? 'on' : ''}`}
              style={/^#[0-9A-F]{6}$/i.test(sh.tabColor || '') ? { boxShadow: `inset 0 -3px 0 ${sh.tabColor}` } : undefined}
              onClick={(e) => { if (i !== si) switchSheet(i); else if (phone && !readOnly) { const r = e.currentTarget.getBoundingClientRect(); setTabMenu({ i, x: r.left, y: r.top }); } }}
              onDoubleClick={(e) => { e.preventDefault(); if (!readOnly && !book.protect) setRenaming(i); }}
              onKeyDown={(e) => onTabKey(e, i)}
              onContextMenu={(e) => { e.preventDefault(); if (!readOnly) setTabMenu({ i, x: e.clientX, y: e.clientY }); }}>{sh.name}</button>
          )))}
          </div>
          <button type="button" className="sx-tabs-scroll" tabIndex={-1} aria-label={t('Scroll sheet tabs left')} onClick={() => rootRef.current?.querySelector('.sx-tablist')?.scrollBy({ left: -140, behavior: 'smooth' })}><ChevronLeft size={15} /></button>
          <button type="button" className="sx-tabs-scroll" tabIndex={-1} aria-label={t('Scroll sheet tabs right')} onClick={() => rootRef.current?.querySelector('.sx-tablist')?.scrollBy({ left: 140, behavior: 'smooth' })}><ChevronRight size={15} /></button>
          {!readOnly && <button type="button" className="sx-tab-add" onClick={addSheet} aria-label={t('New sheet')} data-tip={t('New sheet')}><Plus size={15} /></button>}
        </div>
        {/* Screen readers hear the cell that's selected (and the selection's Sum / Count / Average) as it changes:
            a label change on the focused box isn't announced reliably by itself. */}
        <div className="sr-only" id={announceId} aria-live="polite" aria-atomic="true">{announce}</div>
        <div className="sx-status" role="status" aria-live="off">
          {needsCalc && <button type="button" className="sx-calc-btn" onClick={calcNow} data-tip={t('Calculation is Manual: press F9 to update formulas')}>{t('Calculate')}</button>}
          {stats && stats.nums > 0 && <span>{t('Average: {value}', { value: fmtStat(stats.avg) })}</span>}
          {stats && <span>{t('Count: {value}', { value: stats.count })}</span>}
          {stats && stats.nums > 0 && <span>{t('Sum: {value}', { value: fmtStat(stats.sum) })}</span>}
          {mine && (
            <span className="sx-ro sx-myview" role="status" title={t('SUBTOTAL formulas still use the shared filter, so their results are the same for everyone.')}>
              {t('Filtered just for you')}
              {!readOnly && <button type="button" className="link-btn" onClick={() => { const h = mine; setMyHide((m) => { const n = { ...m }; delete n[s.id]; return n; }); mutate((sh) => { if (sh.filter) sh.filter = { ...sh.filter, hide: h }; }); }}>{t('Apply to everyone')}</button>}
              <button type="button" className="link-btn" onClick={() => setMyHide((m) => { const n = { ...m }; delete n[s.id]; return n; })}>{t('Show the shared view')}</button>
            </span>
          )}
          {readOnly && <span className="sx-ro" title={book.truncated ? t('This workbook is larger than can be edited here (200,000 rows or 300 columns per sheet, 1.5 million filled cells in all), so only part of it was opened and this copy can’t be edited or saved. Download it to work on it in Excel.') : undefined}>{book.truncated ? t('Read-only (partly opened)') : t('Read-only')}</span>}
          {!readOnly && s.protect && <button type="button" className="sx-ro sx-prot-badge" onClick={protectSheetToggle} data-tip={t('This sheet is protected. Click to unprotect it.')}><Lock size={12} aria-hidden="true" /> {t('Protected')}</button>}
          <div className="sx-viewbtns" role="group" aria-label={t('Views')}>
            {[['normal', Grid3x3, 'Normal'], ['pagelayout', PanelsTopLeft, 'Page Layout'], ['pbreak', SeparatorHorizontal, 'Page Break Preview']].map(([m, Icon, l]) => (
              <button key={m} type="button" className={`wd-status-btn ${viewMode === m ? 'on' : ''}`} aria-pressed={viewMode === m} aria-label={t(l)} data-tip={t(l)} onClick={() => changeView(m)}><Icon size={14} /></button>
            ))}
          </div>
          <button type="button" className="wd-status-btn" onClick={() => setZoom((z) => Math.max(0.1, Math.round((z - 0.1) * 10) / 10))} aria-label={t('Zoom out')}>−</button>
          <input type="range" className="wd-zoom" min="10" max="400" step="5" value={Math.round(zoom * 100)} onChange={(e) => setZoom(Number(e.target.value) / 100)} aria-label={t('Zoom')} />
          <button type="button" className="wd-status-btn" onClick={() => setZoom((z) => Math.min(4, Math.round((z + 0.1) * 10) / 10))} aria-label={t('Zoom in')}>+</button>
          <button type="button" className="wd-status-btn wd-zoom-val" onClick={() => setZoom(1)} aria-label={t('Zoom {pct}%, reset to 100%', { pct: Math.round(zoom * 100) })}>{Math.round(zoom * 100)}%</button>
        </div>
      </div>

      {renderCtx()}
      {/* On Windows the right-click's own contextmenu event arrives after mouseup — on this backdrop — so ignore it. */}
      {ctxMenu && <div className="sx-ctx-back" onMouseDown={() => { if (!(phone && Date.now() - lpMenuAt.current < 800)) setCtxMenu(null); }} onContextMenu={(e) => { e.preventDefault(); if (Date.now() - (ctxMenu.at || 0) > 500) setCtxMenu(null); }} />}

      {tabMenu && (
        <>
          <div className="sx-ctx-back" onMouseDown={() => setTabMenu(null)} />
          <div className="sx-ctx" style={{ left: Math.min(tabMenu.x, window.innerWidth - 220), top: Math.max(8, tabMenu.y - 230) }} role="menu">
            <MenuItem icon={Plus} label={t('Insert Sheet')} onClick={() => { setTabMenu(null); addSheet(); }} />
            <MenuItem icon={Trash2} label={t('Delete')} onClick={() => { setTabMenu(null); deleteSheet(tabMenu.i); }} />
            <MenuItem icon={Type} label={t('Rename')} onClick={() => { setTabMenu(null); setRenaming(tabMenu.i); }} />
            <MenuItem icon={Copy} label={t('Duplicate')} onClick={() => { setTabMenu(null); duplicateSheet(tabMenu.i); }} />
            <MenuItem icon={ArrowLeft} label={t('Move Left')} onClick={() => { setTabMenu(null); moveSheet(tabMenu.i, -1); }} />
            <MenuItem icon={ArrowRight} label={t('Move Right')} onClick={() => { setTabMenu(null); moveSheet(tabMenu.i, 1); }} />
            <MenuItem icon={EyeOff} label={t('Hide')} onClick={() => { setTabMenu(null); hideSheet(tabMenu.i); }} />
            {book.sheets.some((x) => x.hidden === 'hidden') && <MenuItem icon={Eye} label={t('Unhide…')} onClick={() => { setTabMenu(null); unhideSheet(); }} />}
          </div>
        </>
      )}
      {filterNode()}
      {dialog && <MiniDialog {...dialog} onCancel={() => { setDialog(null); focusGrid(); }} />}
      {xd?.type === 'format' && <FormatCellsDialog fmt={af} value={actVal} initialTab={xd.tab} onOk={applyFormatCells} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'pivot' && <PivotDialog headers={xd.headers} rangeText={rangeName(xd.g)} onOk={makePivot} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'note' && (
        <NoteDialog cell={cellName(xd.r, xd.c)} value={s.notes?.[key(xd.r, xd.c)]} onOk={(t) => saveNote(xd.r, xd.c, t)}
          onDelete={s.notes?.[key(xd.r, xd.c)] ? () => saveNote(xd.r, xd.c, '') : null} onCancel={() => { setXd(null); focusGrid(); }} />
      )}
      {xd?.type === 'paste' && <PasteSpecialDialog onOk={(m) => { setXd(null); pasteFromMenu(m); focusGrid(); }} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'symbol' && <SymbolDialog onPick={insertSymbol} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'insertFn' && <InsertFunctionDialog recent={recentFns} onPick={(fn) => { setXd(null); insertFunction(fn); }} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'names' && (
        <NameManagerDialog names={names} valueOf={nameValue} onClose={() => { setXd(null); focusGrid(); }}
          onNew={() => defineName('names')}
          onEdit={(k) => setXd({ type: 'defineName', initial: names[k], editingKey: k, back: 'names' })}
          onDelete={(k) => deleteName(k)} />
      )}
      {xd?.type === 'defineName' && (
        <DefineNameDialog initial={xd.initial} existing={names} editingKey={xd.editingKey} sheets={book.sheets.map((x) => x.name)}
          onOk={(d) => { saveName(d, xd.editingKey); if (xd.back) setXd({ type: xd.back }); else { setXd(null); focusGrid(); toast(t('Name “{name}” defined', { name: d.name }), { type: 'success' }); } }}
          onCancel={() => { if (xd.back) setXd({ type: xd.back }); else { setXd(null); focusGrid(); } }} />
      )}
      {xd?.type === 'createNames' && <CreateNamesDialog initial={xd.initial} onOk={createNames} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'errors' && (
        <ErrorCheckDialog items={xd.items} index={xd.index} onClose={() => { setXd(null); focusGrid(); }}
          onGo={(i) => { const it = xd.items[i]; select({ r: it.r, c: it.c }); setXd({ ...xd, index: i }); }}
          onEvaluate={(it) => openEvaluate({ r: it.r, c: it.c })}
          onTrace={(it) => { setXd(null); select({ r: it.r, c: it.c }); tracePrecedents({ si, r: it.r, c: it.c }, 'err'); }} />
      )}
      {xd?.type === 'evaluate' && <EvaluateDialog cell={xd.cell} steps={xd.steps} onClose={() => { setXd(null); focusGrid(); }} />}
      <input ref={picInput} type="file" accept="image/*" hidden onChange={onPicture} aria-hidden="true" tabIndex={-1} />
      <input ref={bgInput} type="file" accept="image/*" hidden onChange={onBackground} aria-hidden="true" tabIndex={-1} />
      <input ref={csvInput} type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" hidden onChange={readFile(csvInput, 'text')} aria-hidden="true" tabIndex={-1} />
      <input ref={xlsxInput} type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={readFile(xlsxInput, 'xlsx')} aria-hidden="true" tabIndex={-1} />
      <input ref={jsonInput} type="file" accept=".json,application/json" hidden onChange={readFile(jsonInput, 'json')} aria-hidden="true" tabIndex={-1} />
      {xd?.type === 'import' && <ImportDialog source={xd.source} text={xd.text} rows={xd.rows} here={cellName(act.r, act.c)} onCancel={() => { setXd(null); focusGrid(); }}
        onLoad={({ rows, dest, delimiter }) => loadRows({ rows, dest, source: xd.source, query: xd.query && { ...xd.query, delimiter } })} />}
      {xd?.type === 'sort' && <SortDialog columns={xd.columns} header={xd.header} onOk={doSort} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'advanced' && <AdvancedFilterDialog list={xd.list} onOk={doAdvanced} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'ttc' && <TextToColumnsDialog sample={xd.sample} dest={xd.dest} onOk={doTextToColumns} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'dups' && <RemoveDuplicatesDialog columns={xd.columns} header={xd.header} onOk={doRemoveDup} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'validation' && <ValidationDialog rule={xd.rule} onOk={saveValidation} onClear={() => saveValidation(null)} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'consolidate' && <ConsolidateDialog initialRef={xd.initialRef} onOk={doConsolidate} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'goalseek' && <GoalSeekDialog setCell={xd.setCell} onOk={doGoalSeek} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'forecast' && <ForecastDialog count={xd.count} onOk={doForecast} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'subtotal' && <SubtotalDialog columns={xd.columns} onOk={doSubtotal} onRemove={() => { const g = xd.g; setXd(null); removeSubtotals(g); }} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'protectSheet' && <ProtectSheetDialog sheetName={s.name} onOk={doProtectSheet} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'protectBook' && <ProtectWorkbookDialog onOk={doProtectBook} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'password' && <PasswordDialog title={xd.title} note={xd.note} onOk={checkPassword} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'editRanges' && (
        <EditRangesDialog ranges={(s.editRanges || []).map((x) => ({ ...x, rangeText: rangeName(x.range) }))} sheetProtected={!!s.protect}
          initialRef={rangeName(clampRange(s, sel))} parseRange={(text) => parseRangeName(text.trim().replace(/\$/g, ''))}
          onSave={saveEditRanges} onCancel={() => { setXd(null); focusGrid(); }} />
      )}
      {xd?.type === 'stats' && <StatsDialog stats={xd.stats} sheetName={s.name} onClose={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'confirm' && <ConfirmDialog title={xd.title} message={xd.message} okLabel={xd.okLabel} onOk={xd.onOk} onCancel={() => { setXd(null); focusGrid(); }} />}
      {spell && (
        <SpellingDialog hit={spell.hit} context={spell.context} suggestions={spell.suggestions}
          onIgnore={() => spellNext()} onIgnoreAll={() => { ignoreAllRef.current.add(spell.hit.word.toLowerCase()); spellNext(); }} onAdd={addToDictionary}
          onChange={(to) => spellChange(to, false)} onChangeAll={(to) => spellChange(to, true)} onCancel={() => { setSpell(null); focusGrid(); }} />
      )}
      {xd?.type === 'zoom' && <ZoomDialog zoom={zoom} onOk={zoomOk} onCancel={() => { setXd(null); focusGrid(); }} />}
      {xd?.type === 'views' && <CustomViewsDialog views={customViews} onShow={showView} onAdd={addView} onDelete={deleteView} onCancel={() => { setXd(null); focusGrid(); }} />}
      {protAlert && <ProtectedAlert kind={protAlert} onClose={() => { setProtAlert(null); focusGrid(); }} />}
      {valAlert && (
        <ValidationAlert rule={valAlert.rule} message={t('The value doesn’t match the rule for this cell: {rule}.', { rule: describeRule(valAlert.rule) })}
          onRetry={() => { setValAlert(null); setTimeout(() => (edit?.bar ? barInput : cellInput).current?.focus(), 0); }}
          onCancel={() => { setValAlert(null); cancelEdit(); }}
          onAccept={() => { const { dr, dc } = valAlert; setValAlert(null); commitEdit(dr, dc, { force: true }); }} />
      )}
    </div>
  );
}

function uniqueCopyName(book, base) {
  const taken = new Set(book.sheets.map((x) => x.name.toUpperCase()));
  for (let i = 2; ; i++) { const n = `${base.slice(0, 26)} (${i})`; if (!taken.has(n.toUpperCase())) return n; }
}

/** Excel's filter dropdown: sort, and tick the values to show. */
function FilterPopover({ pop, sheet, engine, si, onClose, onApply, onSort, together, personal, onApplyMine, phone = false }) {
  const f = sheet.filter;
  const values = useMemo(() => {
    const set = new Map();
    const last = filterEnd(sheet);
    for (let r = f.r1 + 1; r <= last; r++) { const t = textOf(engine, sheet, si, r, pop.c); set.set(t, (set.get(t) || 0) + 1); }
    for (const v of f.hide?.[pop.c] || []) if (!set.has(v)) set.set(v, 0);
    return [...set.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : FILTER_TEXT.compare(a, b)));
  }, [f, sheet, engine, si, pop.c]);
  const [hiddenSet, setHidden] = useState(() => new Set(f.hide?.[pop.c] || []));
  const [q, setQ] = useState('');
  const shown = values.filter((v) => v.toLowerCase().includes(q.toLowerCase()));
  const all = shown.every((v) => !hiddenSet.has(v));
  return (
    <>
      <div className="sx-ctx-back" onMouseDown={onClose} />
      <div className="sx-filter-pop" style={{ left: Math.min(pop.x, window.innerWidth - 270), top: Math.min(pop.y, window.innerHeight - 420) }} role="dialog" aria-label={t('Filter column {col}', { col: colName(pop.c) })}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
        <MenuItem icon={ArrowDownAZ} label={t('Sort A to Z')} onClick={() => onSort(false)} />
        <MenuItem icon={ArrowUpAZ} label={t('Sort Z to A')} onClick={() => onSort(true)} />
        <div className="wd-sep" />
        <input className="input sx-filter-search" placeholder={t('Search')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search values')} autoFocus={!phone} />
        <div className="sx-filter-list">
          <label><input type="checkbox" checked={all} onChange={() => { const n = new Set(hiddenSet); shown.forEach((v) => (all ? n.add(v) : n.delete(v))); setHidden(n); }} /> {t('(Select All)')}</label>
          {shown.slice(0, 1000).map((v) => (
            <label key={v}><input type="checkbox" checked={!hiddenSet.has(v)} onChange={() => { const n = new Set(hiddenSet); if (n.has(v)) n.delete(v); else n.add(v); setHidden(n); }} /> {v === '' ? t('(Blanks)') : v}</label>
          ))}
        </div>
        <div className="sx-dialog-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>{t('Cancel')}</button>
          {together && !personal ? (
            <>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onApplyMine([...hiddenSet])} title={t('Others editing this file keep seeing every row')}>{t('Just for me')}</button>
              <button type="button" className="btn btn-primary btn-sm" onClick={() => onApply([...hiddenSet])} title={t('The filter changes for everyone in this file')}>{t('For everyone')}</button>
            </>
          ) : <button type="button" className="btn btn-primary btn-sm" onClick={() => onApply([...hiddenSet])}>{t('OK')}</button>}
        </div>
      </div>
    </>
  );
}


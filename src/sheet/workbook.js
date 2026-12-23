// Workbooks: the stored model, editing operations, conditional formatting, and .xlsx / .csv conversion.
//
// item.book = { sheets: [Sheet], active }   (item.sheet keeps the first sheet's displayed values for older code)
// Sheet = { name, data: string[][] (what was typed, formulas start with "="), fmt: { "r,c": Fmt }, colFmt, rowFmt,
//           colW: { c: px }, rowH: { r: px }, hiddenRows: [], hiddenCols: [], merges: [Range], freeze: { r, c },
//           cf: [Rule], filter: null | { r1, c1, r2, c2, hide: { c: [text] } }, grid: true,
//           objects: [Obj]  floating charts / pictures / shapes / icons / text boxes, x/y/w/h in sheet pixels,
//           notes: { "r,c": text }, links: { "r,c": url }, sparks: { "r,c": { kind, range } }, print: { header, footer } }
// Fmt = { b, i, u, s, font, size, color, fill, ha, va, wrap, indent, rot, nf, dp, sep, bd: { t, r, b, l } }

import { Engine, shiftFormula, colName, cellName, isErr, literal, dateToSerial, serialToDate, MAX_ROWS, MAX_COLS, setFilterHook, toFileFormula, fromFileFormula, parseDateText, maxOf, minOf, compare, compareOrder } from './formula';
import { readSheetProtection, sheetProtectionXml, readWorkbookProtection, workbookProtectionXml } from './xlsxProtect';
import { display, toExcelFormat, fromExcelFormat, csvValue, DATE_FORMATS, safeColor, hasDatePart } from './format';
import { parseDelimited } from './dataTools';
import { makeZip } from '../utils/exporters';
import { readZip } from '../utils/zip';
import { trim, shiftAxis, renameSheet, deleteSheetAt, permuteRows } from './structure.js';
import { pageSetup, themeOf } from './layout';
import {
  NS, hyperlinksXml, commentsParts, makePeople, conditionalXml, validationXml, printXml, sparklinesExt, drawingXml, definedNamesXml, exportGaps,
  readHyperlinks, readComments, readConditional, readValidation, readPrint, readSparklines, readDrawing, readDefinedNames,
} from './xlsxParts';

export const DEFAULT_COL_W = 72;
export const DEFAULT_ROW_H = 21;
export const DEFAULT_FONT = 'Aptos Narrow';
export const DEFAULT_SIZE = 11;

/* ---------------- Model ---------------- */

export function newSheet(name, data = []) {
  return {
    name, data, fmt: {}, colFmt: {}, rowFmt: {}, colW: {}, rowH: {}, hiddenRows: [], hiddenCols: [], merges: [], freeze: { r: 0, c: 0 }, cf: [], filter: null, grid: true,
    objects: [], notes: {}, links: {}, sparks: {}, print: {},
    validation: [], outline: { rows: [], cols: [] }, // Data → Data Validation; Data → Group / Subtotal
  };
}
/** Fill in missing fields (older or imported workbooks). */
export function normalizeBook(b) {
  const sheets = (b?.sheets?.length ? b.sheets : [newSheet('Sheet1')]).map((s, i) => ({ ...newSheet(s.name || `Sheet${i + 1}`), ...s, data: (s.data || []).map((r) => (r || []).map((v) => (v == null ? '' : String(v)))) }));
  // Keep the workbook theme (Page Layout → Themes); everything else book-level is rebuilt.
  return {
    ...(b?.theme ? { theme: { ...b.theme } } : {}),
    ...(b?.names && Object.keys(b.names).length ? { names: { ...b.names } } : {}), // Formulas → Name Manager
    ...(b?.calc === 'manual' ? { calc: 'manual' } : {}), // Formulas → Calculation Options
    ...(b?.queries?.length ? { queries: b.queries.map((q) => ({ ...q })) } : {}), // Data → Get Data imports
    ...(b?.protect ? { protect: { ...b.protect } } : {}), // Review → Protect Workbook
    ...(b?.views?.length ? { views: b.views.map((v) => ({ ...v })) } : {}), // View → Custom Views
    ...(b?.changes?.length ? { changes: b.changes.map((x) => ({ ...x })) } : {}), // Review → Show Changes
    ...(b?.truncated ? { truncated: true } : {}), // opened only in part (a very large .xlsx): never to be saved over the file
    sheets, active: visibleActive(sheets, b?.active || 0),
  };
}
/** Sheet hidden from the tab bar (Excel's Hide; "veryHidden" ones only a macro can show). */
export const isSheetHidden = (s) => s?.hidden === 'hidden' || s?.hidden === 'veryHidden';
/** The sheet to show: `i` if it's visible, else the nearest visible one. */
export function visibleActive(sheets, i) {
  const n = Math.min(Math.max(0, Number(i) || 0), sheets.length - 1);
  if (!isSheetHidden(sheets[n])) return n;
  for (let d = 1; d < sheets.length; d++) {
    if (n + d < sheets.length && !isSheetHidden(sheets[n + d])) return n + d;
    if (n - d >= 0 && !isSheetHidden(sheets[n - d])) return n - d;
  }
  return n;
}
/** Workbook for an item: its own, or one made from its grid of values. */
export function bookOf(item, fallbackRows = []) {
  if (item?.book) return normalizeBook(structuredCloneSafe(item.book));
  return normalizeBook({ sheets: [newSheet(sheetNameFor(item), (item?.sheet || fallbackRows).map((r) => [...r]))] });
}
/**
 * Workbook for the text of a .csv / .tsv file. Every line is kept (blank ones too), quoted values may hold commas
 * and line breaks, and each value is read without losing anything (see csvValue: 0917…, long ids stay text).
 */
export function bookFromCsv(item, text) {
  const sheet = newSheet(sheetNameFor(item), []);
  const { rows } = parseDelimited(text, /\.tsv$/i.test(item?.name || '') ? '\t' : 'auto');
  rows.forEach((row, r) => row.forEach((v, c) => {
    const { raw, fmt } = csvValue(v);
    if (raw === '') return;
    setRaw(sheet, r, c, raw);
    if (fmt) sheet.fmt[key(r, c)] = fmt;
  }));
  return normalizeBook({ sheets: [sheet] });
}
/** The sheet name for a file without its own workbook: its name without the extension (as the preview shows it). */
export function sheetNameFor(item) {
  const n = String(item?.name || '').replace(/\.[^.]+$/, '').replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 31);
  return n || 'Sheet1';
}
const structuredCloneSafe = (o) => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));
export const cloneBook = structuredCloneSafe;

export const key = (r, c) => `${r},${c}`;
export const getRaw = (s, r, c) => s.data[r]?.[c] ?? '';
export function setRaw(s, r, c, raw) {
  if (raw === '' && !s.data[r]?.[c]) return;
  while (s.data.length <= r) s.data.push([]);
  const row = s.data[r];
  while (row.length <= c) row.push('');
  if (row[c] !== raw && s.xv?.[`${r},${c}`] !== undefined) { const xv = { ...s.xv }; delete xv[`${r},${c}`]; s.xv = xv; } // Excel's saved result no longer applies
  if (row[c] !== raw) dropArray(s, r, c);
  row[c] = raw;
  if (raw === '') trim(s);
}
/**
 * A changed cell is no longer the array formula an .xlsx file had there (fmt.arr): the new formula is worked out
 * as any other one.
 */
export function dropArray(s, r, c) {
  const k = `${r},${c}`;
  const f = s.fmt?.[k];
  if (!f?.arr) return;
  const rest = { ...f };
  delete rest.arr;
  if (Object.keys(rest).length) s.fmt[k] = rest; else delete s.fmt[k];
}
export function usedRange(s) {
  let cols = 0;
  for (const row of s.data) if (row.length > cols) cols = row.length;
  return { rows: s.data.length, cols };
}

/** The formatting that applies to a cell: sheet column / row formatting under the cell's own. */
export function effFmt(s, r, c) {
  const cf = s.colFmt?.[c];
  const rf = s.rowFmt?.[r];
  const f = s.fmt[key(r, c)];
  const band = s.tables?.length ? tableBand(s, r, c) : null;
  if (!cf && !rf && !band) return f || EMPTY;
  return { ...(band ? { fill: band } : {}), ...cf, ...rf, ...f, ...(cf?.bd || rf?.bd || f?.bd ? { bd: { ...cf?.bd, ...rf?.bd, ...f?.bd } } : {}) };
}
/**
 * The banded-row fill of a formatted table (Format as Table) at r,c, or null. Worked out from the row's place in
 * the table, never stored in the cells: sorting, inserting rows or adding rows keeps the stripes alternating.
 */
export function tableBand(s, r, c) {
  for (const t of s.tables) {
    if (r > t.r1 && r <= t.r2 && c >= t.c1 && c <= t.c2) return t.band && (r - t.r1) % 2 === 1 ? t.band : null;
  }
  return null;
}
const EMPTY = Object.freeze({});

const isFullCols = (g) => g.r1 === 0 && g.r2 >= MAX_ROWS - 1;
const isFullRows = (g) => g.c1 === 0 && g.c2 >= MAX_COLS - 1;
const applyPatch = (f, patch) => {
  const n = { ...f };
  for (const [k, v] of Object.entries(patch)) { if (v === undefined || v === null || v === false) delete n[k]; else n[k] = v; }
  return n;
};

/** Apply a format patch (undefined / null / false removes a property) to a range; whole rows / columns are stored once. */
export function patchFmt(s, g, patch) {
  const set = (obj, k, f) => { const n = applyPatch(f || {}, patch); if (Object.keys(n).length) obj[k] = n; else delete obj[k]; };
  const u = usedRange(s);
  if (isFullCols(g) || isFullRows(g)) {
    if (isFullCols(g)) for (let c = g.c1; c <= Math.min(g.c2, Math.max(g.c1, u.cols + 200)); c++) set(s.colFmt, c, s.colFmt[c]);
    if (isFullRows(g) && !isFullCols(g)) for (let r = g.r1; r <= g.r2; r++) set(s.rowFmt, r, s.rowFmt[r]);
    // Cells that have their own formatting take the change too, so it shows everywhere in the selection.
    for (const k of Object.keys(s.fmt)) {
      const [r, c] = k.split(',').map(Number);
      if (r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2) set(s.fmt, k, s.fmt[k]);
    }
    return;
  }
  for (let r = g.r1; r <= g.r2; r++) for (let c = g.c1; c <= g.c2; c++) set(s.fmt, key(r, c), s.fmt[key(r, c)]);
}

/** Clamp a selection (which may be whole rows / columns) to the cells worth visiting. */
export function clampRange(s, g, extra = 0) {
  const u = usedRange(s);
  return { r1: g.r1, c1: g.c1, r2: Math.min(g.r2, Math.max(g.r1, u.rows - 1 + extra)), c2: Math.min(g.c2, Math.max(g.c1, u.cols - 1 + extra)) };
}

/* ---------------- Rows & columns ---------------- */
// Inserting and deleting rows / columns, renaming and deleting sheets live in ./structure.js (also used by the server).
export { trim, shiftAxis, renameSheet, deleteSheetAt };


/** A sheet name that isn't taken yet: "Sheet2", "Sheet3", … */
export function freshSheetName(book, base = 'Sheet') {
  const taken = new Set(book.sheets.map((s) => s.name.toUpperCase()));
  for (let i = 1; ; i++) if (!taken.has(`${base}${i}`.toUpperCase())) return `${base}${i}`;
}

/* ---------------- Copy, fill, sort ---------------- */

/** Cells of a range as { raw, fmt } rows (for the clipboard and fill). */
export function copyBlock(s, g) {
  const out = [];
  for (let r = g.r1; r <= g.r2; r++) {
    const row = [];
    for (let c = g.c1; c <= g.c2; c++) row.push({ raw: getRaw(s, r, c), fmt: s.fmt[key(r, c)] || null });
    out.push(row);
  }
  return out;
}
/** Paste a block at (r, c); formulas shift by the distance from where they were copied unless `move`. */
export function pasteBlock(s, r0, c0, block, { from, fromRows = null, formats = true, values = true, move = false } = {}) {
  block.forEach((row, i) => row.forEach((cell, j) => {
    const r = r0 + i; const c = c0 + j;
    // fromRows: the row each block row was copied from (rows a filter hid were left out of the copy).
    const sr = fromRows ? fromRows[i] : (from?.r ?? 0) + i;
    if (values) setRaw(s, r, c, from && !move ? shiftFormula(cell.raw, r - sr, c - (from.c + j)) : cell.raw);
    if (formats) { if (cell.fmt) s.fmt[key(r, c)] = { ...cell.fmt }; else delete s.fmt[key(r, c)]; }
  }));
}

const quarters = (f) => [1, 2, 3, 4].map(f);
const SERIES = [
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  // Quarters go round 1–4, as in Excel: Qtr3 → Qtr4, Qtr1, Qtr2.
  quarters((q) => `Q${q}`), quarters((q) => `Qtr${q}`), quarters((q) => `Qtr ${q}`),
  quarters((q) => `Quarter${q}`), quarters((q) => `Quarter ${q}`),
  quarters((q) => `${ordinal(q)} Qtr`), quarters((q) => `${ordinal(q)} Quarter`),
];
/** 1 → "1st", 2 → "2nd", 11 → "11th", 22 → "22nd". */
function ordinal(n) {
  const a = Math.abs(n) % 100;
  return `${n}${a >= 11 && a <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][a % 10] || 'th'}`;
}
/** Keep the case of how a list item was typed: "JAN" → "FEB", "jan" → "feb". */
function sameCase(typed, w) {
  if (typed.length > 1 && typed === typed.toUpperCase() && typed !== typed.toLowerCase()) return w.toUpperCase();
  if (typed === typed.toLowerCase() && typed !== typed.toUpperCase()) return w.toLowerCase();
  return w;
}
/** Text with a number in it, split up: "Item 007" → ["Item ", "007", ""]; "1st Period" → ["", "1", " Period"] (the ordinal suffix is dropped). */
function textNumber(raw) {
  if (!raw || raw[0] === '=' || typeof literal(raw) === 'number') return null;
  const m = /^(.*?)(\d+)(\D*)$/.exec(raw);
  if (!m) return null;
  const ord = /^(st|nd|rd|th)(?![a-z])/i.exec(m[3]);
  return { pre: m[1], digits: m[2], post: ord ? m[3].slice(2) : m[3], ord: ord ? ord[1] : null };
}
function joinTextNumber(t, x) {
  const num = x < 0 ? String(x) : String(x).padStart(t.digits.length, '0');
  let suf = '';
  if (t.ord) { suf = ordinal(Math.abs(x)).replace(/^\d+/, ''); if (t.ord === t.ord.toUpperCase()) suf = suf.toUpperCase(); }
  return `${t.pre}${num}${suf}${t.post}`;
}
/**
 * The k-th value continuing `src` (k counts from the first source value), like Excel's fill handle.
 * `sign` is -1 when filling up / left (src is then listed starting from the cell next to the fill).
 */
function continueSeries(src, k, sign = 1) {
  const n = src.length;
  const raws = src.map((x) => x.raw);
  // One time steps on by an hour, as in Excel (9:00 → 10:00, 11:00); two or more step by their difference (below).
  if (n === 1 && raws[0] !== '' && typeof literal(raws[0]) === 'number' && src[0].fmt?.nf === 'time') {
    return String(Number((Number(raws[0]) + (sign * k) / 24).toPrecision(15)));
  }
  // Dates, as Excel fills them: one date counts on by a day; dates on the same day of the month go on by months
  // (12/7, 1/7 → 2/7, 3/7, also past a 31st: 1/31, 2/28 → month ends); otherwise by the steady number of days.
  const dates = raws.every((v, i) => v !== '' && typeof literal(v) === 'number' && DATE_FORMATS.has(src[i].fmt?.nf) && src[i].fmt.nf !== 'time');
  if (dates) {
    const v = raws.map(Number);
    if (n === 1) return String(v[0] + sign * k);
    const ds = v.map((x) => serialToDate(Math.floor(x)));
    const mi = (d) => d.y * 12 + (d.m - 1);
    const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate();
    const isEnd = (d) => d.d === lastDay(d.y, d.m);
    const sameDay = ds.every((d) => d.d === ds[0].d) || ds.every(isEnd);
    const steps = ds.slice(1).map((d, i) => mi(d) - mi(ds[i]));
    if (sameDay && steps[0] !== 0 && steps.every((x) => x === steps[0])) {
      const total = mi(ds[0]) + steps[0] * k;
      const y = Math.floor(total / 12); const m = (total % 12) + 1;
      const d = ds.every(isEnd) ? lastDay(y, m) : Math.min(ds[0].d, lastDay(y, m));
      return String(dateToSerial(y, m, d) + (v[0] % 1));
    }
  }
  const numsOnly = raws.every((v) => v !== '' && typeof literal(v) === 'number');
  if (numsOnly && n >= 2) {
    const v = raws.map(Number);
    const step = (v[n - 1] - v[0]) / (n - 1);
    return String(Number((v[0] + step * k).toPrecision(15)));
  }
  const base = src[k % n];
  const cycle = Math.floor(k / n);
  if (!base.raw || base.raw[0] === '=') return null; // formulas are shifted by the caller
  const mod = (x, len) => ((x % len) + len) % len;
  // Built-in lists: the items step by their distance in the list (Jan, Apr → Jul, Oct; Mon, Wed → Fri, Sun).
  for (const list of SERIES) {
    const at = raws.map((x) => list.findIndex((w) => w.toLowerCase() === String(x).toLowerCase()));
    if (at.some((i) => i < 0)) continue;
    const step = n === 1 ? sign : mod(at[1] - at[0], list.length);
    if (!at.every((i, j) => i === mod(at[0] + j * step, list.length))) continue;
    return sameCase(raws[0], list[mod(at[0] + k * step, list.length)]);
  }
  const t = textNumber(base.raw);
  if (t) {
    // A selection made only of the same text with numbers follows their trend (Item 1, Item 3 → Item 5, Item 7);
    // otherwise each text+number cell counts on by 1 per repeat (text1, textA → text2, textA, text3), as in Excel.
    const all = raws.map(textNumber);
    const same = n >= 2 && all.every((x) => x && x.pre.toLowerCase() === t.pre.toLowerCase() && x.post.toLowerCase() === t.post.toLowerCase());
    if (same) {
      const v = all.map((x) => Number(x.digits));
      const step = (v[n - 1] - v[0]) / (n - 1);
      if (Number.isInteger(step)) return joinTextNumber(all[0], v[0] + step * k);
    }
    return joinTextNumber(t, Number(t.digits) + sign * cycle);
  }
  return base.raw;
}

/**
 * Fill handle: extend `src` over `dst` (which contains src and extends it in one direction). `skip`: rows a filter
 * hides (a Set), left as they are, as Excel fills only the visible cells of a filtered range.
 */
export function fillRange(s, src, dst, skip) {
  const down = dst.r2 > src.r2; const up = dst.r1 < src.r1; const right = dst.c2 > src.c2; const left = dst.c1 < src.c1;
  const vertical = down || up;
  const shown = (r) => !skip?.has(r);
  const lines = vertical ? [src.c1, src.c2] : [src.r1, src.r2];
  for (let line = lines[0]; line <= lines[1]; line++) {
    if (!vertical && !shown(line)) continue;
    let cells = vertical
      ? Array.from({ length: src.r2 - src.r1 + 1 }, (_, i) => ({ r: src.r1 + i, c: line }))
      : Array.from({ length: src.c2 - src.c1 + 1 }, (_, i) => ({ r: line, c: src.c1 + i }));
    if (vertical && cells.some((x) => shown(x.r))) cells = cells.filter((x) => shown(x.r));
    const vals = cells.map(({ r, c }) => ({ raw: getRaw(s, r, c), fmt: s.fmt[key(r, c)], r, c }));
    const n = vals.length;
    const targets = vertical
      ? (down ? range(src.r2 + 1, dst.r2) : range(dst.r1, src.r1 - 1).reverse()).filter(shown).map((r) => ({ r, c: line }))
      : (right ? range(src.c2 + 1, dst.c2) : range(dst.c1, src.c1 - 1).reverse()).map((c) => ({ r: line, c }));
    const seq = up || left ? [...vals].reverse() : vals;
    const sign = up || left ? -1 : 1;
    targets.forEach((t, i) => {
      const k = n + i;
      const from = seq[k % n];
      const raw = from.raw[0] === '=' ? shiftFormula(from.raw, t.r - from.r, t.c - from.c) : continueSeries(seq, k, sign) ?? from.raw;
      setRaw(s, t.r, t.c, raw);
      if (from.fmt) s.fmt[key(t.r, t.c)] = { ...from.fmt }; else delete s.fmt[key(t.r, t.c)];
    });
  }
}
const range = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);

// One collator for every comparison: localeCompare with options builds a new one per call (a 100,000-row sort
// went from ~26 s to well under a second).
export const SORT_TEXT = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** Excel's message when a sort (or Remove Duplicates) meets merged cells of different sizes. */
export const MERGE_SORT_MSG = 'To do this, all the merged cells need to be the same size.';
/**
 * Would reordering rows g.r1 … g.r2 (columns g.c1 … g.c2) break merged cells? As in Excel, it may go ahead only if
 * every cell there has the same size: no merge touches the block, or every row of it is merged the same way
 * (one-row merges over the same columns, which then stay as they are). Otherwise the rows would move but not
 * their merges, hiding values under a merge.
 */
export function mergesBlockSort(s, g) {
  const hit = (s.merges || []).filter((m) => m.r2 >= g.r1 && m.r1 <= g.r2 && m.c2 >= g.c1 && m.c1 <= g.c2);
  if (!hit.length) return false;
  if (hit.some((m) => m.r1 !== m.r2 || m.c1 < g.c1 || m.c2 > g.c2)) return true;
  const spans = (r) => hit.filter((m) => m.r1 === r).map((m) => `${m.c1}:${m.c2}`).sort().join();
  const first = spans(g.r1);
  for (let r = g.r1 + 1; r <= g.r2; r++) if (spans(r) !== first) return true;
  return false;
}
/**
 * Sort the rows of g by column `col` (values, then text, blanks last; or by several keys: col = [{ c, desc }],
 * first key first). Nothing changes, and null is returned, when merged cells of different sizes are in the way
 * (see mergesBlockSort).
 */
export function sortRows(s, engine, si, g, col, desc) {
  if (mergesBlockSort(s, g)) return null;
  const keys = Array.isArray(col) ? col : [{ c: col, desc }];
  const rows = [];
  for (let r = g.r1; r <= g.r2; r++) {
    rows.push({ r, vs: keys.map((k) => engine.value(si, r, k.c)) });
  }
  // Excel's order: numbers < text < TRUE/FALSE < errors, reversed by a descending sort; empty cells always last.
  // A formula's "" is text (the smallest), not an empty cell. Text is compared as =SORT() and < do (case ignored,
  // character by character: a10 before a9), errors keep their order among themselves.
  const rank = (v) => (v == null ? 4 : isErr(v) ? 3 : typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 3);
  const one = (av, bv, d) => {
    const ra = rank(av); const rb = rank(bv);
    if (ra === 4 || rb === 4) return ra - rb; // blanks always last
    if (ra !== rb) return (ra - rb) * (d ? -1 : 1);
    if (ra === 3) return 0;
    const cmp = compareOrder(av, bv);
    return d ? -cmp : cmp;
  };
  rows.sort((a, b) => { for (let i = 0; i < keys.length; i++) { const x = one(a.vs[i], b.vs[i], keys[i].desc); if (x) return x; } return a.r - b.r; });
  // The rows move as one reordering (live co-editing sends it as such, so others' edits follow their rows).
  const order = rows.map((row) => row.r);
  permuteRows(s, g.r1, g.c1, g.c2, order);
  return order;
}

/**
 * Does range g start with a header row? Like Excel: the first row holds text (blank cells are fine) and no
 * numbers, and some column has text on top of numbers / dates below it — or the first row is formatted
 * differently (bold or filled) from the row under it.
 */
export function looksLikeHeader(engine, s, si, g) {
  if (g.r2 <= g.r1) return false;
  const blank = (v) => v == null || v === '';
  const cols = range(g.c1, Math.min(g.c2, g.c1 + 300));
  const first = cols.map((c) => engine.value(si, g.r1, c));
  if (!first.some((v) => typeof v === 'string' && v.trim())) return false;
  if (first.some((v) => !blank(v) && typeof v !== 'string')) return false;
  const below = (c) => { for (let r = g.r1 + 1; r <= Math.min(g.r2, g.r1 + 5); r++) { const v = engine.value(si, r, c); if (!blank(v)) return v; } return null; };
  if (cols.some((c, i) => typeof first[i] === 'string' && first[i] && !blank(below(c)) && typeof below(c) !== 'string')) return true;
  const i0 = first.findIndex((v) => typeof v === 'string' && v);
  const f1 = effFmt(s, g.r1, cols[i0]); const f2 = effFmt(s, g.r1 + 1, cols[i0]);
  return (!!f1.b && !f2.b) || (!!f1.fill && f1.fill !== f2.fill);
}

/** The block of non-empty cells around (r, c) (Excel's "current region"). */
export const PIVOT_AGGS = { sum: 'Sum', count: 'Count', average: 'Average', max: 'Max', min: 'Min' };
/** The heading of a PivotTable's values column, by summary function (translated with the caller's t). */
const PIVOT_HEADS = { sum: 'Sum of {field}', count: 'Count of {field}', average: 'Average of {field}', max: 'Max of {field}', min: 'Min of {field}' };
/** English text with its {placeholders} filled: pivotRows' t when the caller doesn't pass one. */
const fillVars = (key, vars) => String(key).replace(/\{(\w+)\}/g, (m, k) => (vars && k in vars ? String(vars[k]) : m));
/** Number-format fields of a cell format (what a PivotTable's values column takes from its source column). */
const NUM_FMT_KEYS = ['nf', 'dp', 'sep', 'sym', 'code'];
/** A sum without the rounding drift of adding floats one by one (Neumaier), cut to Excel's 15 digits. */
function exactSum(list) {
  let sum = 0; let comp = 0;
  for (const x of list) {
    const t = sum + x;
    comp += Math.abs(sum) >= Math.abs(x) ? (sum - t) + x : (x - t) + sum;
    sum = t;
  }
  return digits15(sum + comp);
}
const digits15 = (x) => (Number.isFinite(x) && x !== 0 ? Number(x.toPrecision(15)) : x);
/**
 * PivotTable values for a range whose first row holds the headers: one row per distinct value of `rowCol`, the
 * `agg` of `valCol` beside it, then a Grand Total row. Like Excel, items are grouped by their value (numbers and
 * dates by number, text without regard to case — North, north and NORTH are one item, shown as first met) and
 * sorted by it (numbers and dates in order, then text, then TRUE / FALSE, errors, and (blank) last). Labels go
 * through `t` (Grand Total, Sum of …). Returns string rows ready for a sheet, with `.valueFmt`: the number format
 * for the values column (the source column's, so prices keep their cents; General when it has none).
 */
export function pivotRows(s, engine, si, g, rowCol, valCol, agg = 'sum', t = fillVars) {
  const groups = new Map();
  const all = [];
  let srcFmt = null;
  for (let r = g.r1 + 1; r <= g.r2; r++) {
    const rawKey = getRaw(s, r, rowCol);
    const rawVal = getRaw(s, r, valCol);
    if (rawKey === '' && rawVal === '') continue;
    const kv = rawKey === '' ? null : engine.value(si, r, rowCol);
    const blank = kv === null || kv === undefined || kv === '';
    const rank = blank ? 9 : typeof kv === 'number' ? 0 : typeof kv === 'string' ? 1 : typeof kv === 'boolean' ? 2 : 3;
    const id = blank ? 'blank' : rank === 0 ? `n:${digits15(kv)}` : rank === 1 ? `s:${kv.toLowerCase()}` : rank === 2 ? `b:${kv}` : `e:${textOf(engine, s, si, r, rowCol)}`;
    let grp = groups.get(id);
    if (!grp) {
      grp = { rank, sortV: kv, label: blank ? t('(blank)') : textOf(engine, s, si, r, rowCol), vals: [] };
      groups.set(id, grp);
    }
    const v = engine.value(si, r, valCol);
    if (agg === 'count') { if (rawVal !== '') { grp.vals.push(1); all.push(1); } continue; }
    if (typeof v === 'number') {
      grp.vals.push(v); all.push(v);
      if (!srcFmt) srcFmt = effFmt(s, r, valCol);
    }
  }
  const reduce = (list) => {
    if (agg === 'count') return list.length;
    if (!list.length) return agg === 'sum' ? 0 : '';
    if (agg === 'sum') return exactSum(list);
    if (agg === 'average') return digits15(exactSum(list) / list.length);
    return agg === 'max' ? maxOf(list) : minOf(list);
  };
  const num = (x) => (x === '' ? '' : String(x));
  const items = [...groups.values()].sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    if (a.rank === 0) return a.sortV - b.sortV;
    if (a.rank === 2) return Number(a.sortV) - Number(b.sortV);
    return SORT_TEXT.compare(String(a.label), String(b.label));
  });
  const field = textOf(engine, s, si, g.r1, valCol) || t('Values');
  const head = [textOf(engine, s, si, g.r1, rowCol) || t('Row Labels'), t(PIVOT_HEADS[agg] || PIVOT_HEADS.sum, { field })];
  const rows = [head, ...items.map((it) => [it.label, num(reduce(it.vals))]), [t('Grand Total'), num(reduce(all))]];
  // The values column shows numbers as the source column does (₱28.46 keeps its cents); a total of dates isn't a date.
  let valueFmt = null;
  if (agg === 'count') valueFmt = { nf: 'number', dp: 0, sep: true };
  else if (srcFmt && srcFmt.nf && srcFmt.nf !== 'general' && srcFmt.nf !== 'text' && !((agg === 'sum' || agg === 'average') && (hasDatePart(srcFmt) || DATE_FORMATS.has(srcFmt.nf)))) {
    valueFmt = {};
    for (const k of NUM_FMT_KEYS) if (srcFmt[k] !== undefined) valueFmt[k] = srcFmt[k];
  }
  return Object.assign(rows, { valueFmt });
}

/**
 * The block of filled cells around r,c (Ctrl+A, sort, filter…), as Excel finds it: grows while a neighbouring row
 * or column (diagonals included) has something in it. Each side grows in a tight loop that looks only at the new
 * row or column, so a 100,000-row table is found in a few milliseconds.
 */
export function currentRegion(s, r, c) {
  const filled = (rr, cc) => rr >= 0 && cc >= 0 && getRaw(s, rr, cc) !== '';
  const rowHas = (rr, c1, c2) => { const row = s.data[rr]; if (!row) return false; for (let cc = Math.max(0, c1); cc <= c2 && cc < row.length; cc++) if (row[cc] !== '' && row[cc] != null) return true; return false; };
  const colHas = (cc, r1, r2) => { if (cc < 0) return false; for (let rr = Math.max(0, r1); rr <= r2 && rr < s.data.length; rr++) if (filled(rr, cc)) return true; return false; };
  let r1 = r; let r2 = r; let c1 = c; let c2 = c;
  for (let changed = true; changed;) {
    changed = false;
    while (r1 > 0 && rowHas(r1 - 1, c1 - 1, c2 + 1)) { r1--; changed = true; }
    while (r2 + 1 < s.data.length && rowHas(r2 + 1, c1 - 1, c2 + 1)) { r2++; changed = true; }
    while (c1 > 0 && colHas(c1 - 1, r1 - 1, r2 + 1)) { c1--; changed = true; }
    while (colHas(c2 + 1, r1 - 1, r2 + 1)) { c2++; changed = true; }
  }
  return { r1, r2, c1, c2 };
}

/**
 * Rows at..at+count-1 less those in `skip` (rows a filter hides), as runs { at, n } from the bottom up: deleting
 * them in this order keeps the row numbers of the runs still to go right.
 */
export function shownRuns(at, count, skip) {
  const runs = [];
  for (let r = at + count - 1; r >= at; r--) {
    if (skip?.has(r)) continue;
    const last = runs[runs.length - 1];
    if (last && last.at === r + 1) { last.at = r; last.n++; } else runs.push({ at: r, n: 1 });
  }
  return runs;
}

/**
 * The last row of the sheet's AutoFilter: its range, grown through rows typed directly below it with no blank row
 * between, as Excel's AutoFilter does. Totals or notes under a blank row stay out of its sorts and filters.
 */
export function filterEnd(s) {
  const f = s?.filter;
  if (!f) return -1;
  const filled = (r) => { const row = s.data[r]; if (!row) return false; for (let c = f.c1; c <= f.c2; c++) if (row[c] != null && row[c] !== '') return true; return false; };
  let r = f.r2;
  while (r + 1 < s.data.length && filled(r + 1)) r++;
  return r;
}

/** Rows hidden by the sheet's filter. */
export function filteredRows(s, engine, si) {
  const out = new Set();
  const f = s.filter;
  if (!f || !Object.keys(f.hide || {}).length) return out;
  const last = filterEnd(s);
  for (let r = f.r1 + 1; r <= last; r++) {
    for (const [c, hidden] of Object.entries(f.hide)) {
      if (hidden.includes(textOf(engine, s, si, r, Number(c)))) { out.add(r); break; }
    }
  }
  return out;
}
export const textOf = (engine, s, si, r, c) => display(engine.value(si, r, c), effFmt(s, r, c)).text;
/**
 * The part of a sheet that shows something: its typed cells plus the results formulas spill past them
 * (=SEQUENCE(3,2), =ROUND(B2:B5,0)), which live in empty cells. Exports, printing, Find and previews go over this,
 * not usedRange (the typed cells only), so they see every value the grid shows.
 */
export function shownRange(engine, s, si) {
  const u = usedRange(s);
  if (!engine.hasSpills(si)) return u;
  const e = engine.used(si);
  return { rows: Math.max(u.rows, e.rows), cols: Math.max(u.cols, e.cols) };
}
/** Does cell (r, c) show a value: something typed in it, or a result spilled into it? */
export const isShownCell = (engine, s, si, r, c) => getRaw(s, r, c) !== '' || (engine.hasSpills(si) && engine.spillAt(si, r, c) !== undefined);

/** Excel 365's cell metadata that marks a formula (cm="1") as a dynamic array that spills. */
const DYNAMIC_ARRAY_METADATA = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>';

/* ---------------- Conditional formatting ---------------- */

export const CF_STYLES = {
  red: { label: 'Light Red Fill with Dark Red Text', fill: '#FFC7CE', color: '#9C0006' },
  yellow: { label: 'Yellow Fill with Dark Yellow Text', fill: '#FFEB9C', color: '#9C5700' },
  green: { label: 'Green Fill with Dark Green Text', fill: '#C6EFCE', color: '#006100' },
  redFill: { label: 'Light Red Fill', fill: '#FFC7CE' },
  redText: { label: 'Red Text', color: '#FF0000' },
};
/** "A Date Occurring" choices, as in Excel. */
export const CF_PERIOD_LABELS = [
  ['yesterday', 'Yesterday'], ['today', 'Today'], ['tomorrow', 'Tomorrow'], ['last7Days', 'In the last 7 days'],
  ['lastWeek', 'Last week'], ['thisWeek', 'This week'], ['nextWeek', 'Next week'],
  ['lastMonth', 'Last month'], ['thisMonth', 'This month'], ['nextMonth', 'Next month'],
];
export const SCALES = {
  // Stops run from the lowest value to the highest. Excel names a scale by its highest colour first, so
  // "Green - Yellow - Red" colours the highest values green and the lowest red (and its file stores red at min).
  gyr: { label: 'Green - Yellow - Red', stops: ['#F8696B', '#FFEB84', '#63BE7B'] },
  ryg: { label: 'Red - Yellow - Green', stops: ['#63BE7B', '#FFEB84', '#F8696B'] },
  wr: { label: 'White - Red', stops: ['#FFFFFF', '#F8696B'] },
  wg: { label: 'White - Green', stops: ['#FFFFFF', '#63BE7B'] },
};
/** PERCENTILE.INC of numbers sorted from largest to smallest. */
const percentileInc = (desc, p) => {
  if (!desc.length) return 0;
  const h = (desc.length - 1) * p; const lo = Math.floor(h); const hi = Math.ceil(h);
  const at = (i) => desc[desc.length - 1 - i];
  return at(lo) + (at(hi) - at(lo)) * (h - lo);
};
const mixHex = (a, b, t) => {
  const p = parseInt(a.slice(1), 16); const q = parseInt(b.slice(1), 16);
  const ch = (s) => Math.round(((p >> s) & 255) * (1 - t) + ((q >> s) & 255) * t);
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
};

/**
 * A font's <u>: true for a single underline, or Excel's kind ('double', 'singleAccounting', 'doubleAccounting') so
 * a round trip keeps it; false for none.
 */
function underlineOf(el) {
  if (!el) return false;
  const v = el.getAttribute('val');
  if (v === 'none') return false;
  return ['double', 'singleAccounting', 'doubleAccounting'].includes(v) ? v : true;
}
/** All the areas a conditional formatting / validation rule covers. */
const cfAreas = (rule) => (rule?.range ? [rule.range, ...(rule.more || [])] : []);
const inArea = (g, r, c) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;
const today = () => { const d = new Date(); return dateToSerial(d.getFullYear(), d.getMonth() + 1, d.getDate()); };
/** Is the date serial x in the time period ('today', 'last7Days', 'thisMonth' …)? Weeks start on Sunday, as in Excel. */
export function inPeriod(x, period, now = today()) {
  if (typeof x !== 'number' || !Number.isFinite(x)) return false;
  const d = Math.floor(x);
  const ws = now - ((((now - 1) % 7) + 7) % 7); // Sunday of this week (serial 1 = Sunday 1 Jan 1900)
  const month = (off) => { const t = serialToDate(now); const m = t.m - 1 + off; const y = t.y + Math.floor(m / 12); const v = serialToDate(d); return v.y === y && v.m === ((m % 12) + 12) % 12 + 1; };
  switch (period) {
    case 'today': return d === now;
    case 'yesterday': return d === now - 1;
    case 'tomorrow': return d === now + 1;
    case 'last7Days': return d <= now && d >= now - 6;
    case 'thisWeek': return d >= ws && d <= ws + 6;
    case 'lastWeek': return d >= ws - 7 && d <= ws - 1;
    case 'nextWeek': return d >= ws + 7 && d <= ws + 13;
    case 'thisMonth': return month(0);
    case 'lastMonth': return month(-1);
    case 'nextMonth': return month(1);
    default: return false;
  }
}
const first = (v) => {
  let x = v;
  for (let k = 0; k < 4 && x && typeof x === 'object' && !isErr(x); k++) x = x.rows ? x.rows[0]?.[0] : typeof x.at === 'function' ? x.at(0) : x;
  return x === undefined ? null : x;
};
/** A rule's value at (r, c): a formula ("=$B$1", relative parts follow the cell) is worked out, text that reads as a number is the number. */
function operand(raw, engine, si, r, c, g) {
  const t = raw == null ? '' : String(raw);
  if (t.startsWith('=') && t.length > 1) return first(engine.formulaAt(t, si, r, c, { r: g.r1, c: g.c1 }));
  const n = literal(t.trim());
  return typeof n === 'number' ? n : t;
}

/**
 * Formatting that conditional rules add to (r, c): { fill, color, b, i, bar: { pct, color } } or null.
 * Where rules overlap the later rule wins. `memo` caches per-rule statistics for one render.
 */
export function cfFor(s, engine, si, r, c, memo) {
  if (!s.cf?.length) return null;
  let out = null;
  for (const rule of s.cf) {
    const g = rule.range;
    if (!g) continue;
    const area = inArea(g, r, c) ? g : rule.more?.find((x) => inArea(x, r, c));
    if (!area) continue;
    const v = engine.value(si, r, c);
    const stats = () => {
      let st = memo.get(rule.id);
      if (!st) {
        const vals = [];
        const counts = new Map();
        for (const ar of cfAreas(rule)) {
          const cg = clampRange(s, ar);
          for (let rr = cg.r1; rr <= cg.r2; rr++) for (let cc = cg.c1; cc <= cg.c2; cc++) {
            const x = engine.value(si, rr, cc);
            if (typeof x === 'number') vals.push(x);
            if (x !== null && x !== '' && !isErr(x)) { const k = typeof x === 'string' ? x.toLowerCase() : String(x); counts.set(k, (counts.get(k) || 0) + 1); }
          }
        }
        const sorted = [...vals].sort((a, b) => b - a);
        st = { min: minOf(vals), max: maxOf(vals), counts, sorted, avg: vals.reduce((p, x) => p + x, 0) / (vals.length || 1) };
        memo.set(rule.id, st);
      }
      return st;
    };
    const num = typeof v === 'number';
    const empty = v === null || v === '';
    const val = (x) => operand(x, engine, si, r, c, g);
    const cmp = (op) => { if (empty || isErr(v)) return false; const a = val(rule.a); return !isErr(a) && compare(v, a, op); };
    const txt = () => String(val(rule.a) ?? '').toLowerCase();
    const sv = () => (empty || isErr(v) ? '' : String(v).toLowerCase());
    const nth = () => { const st = stats(); const n = Math.max(1, Number(rule.a) || 10); return Math.max(1, Math.min(st.sorted.length, rule.pct ? Math.floor((st.sorted.length * n) / 100) || 1 : n)); };
    let hit = false;
    switch (rule.type) {
      case 'gt': hit = cmp('>'); break;
      case 'lt': hit = cmp('<'); break;
      case 'ge': hit = cmp('>='); break;
      case 'le': hit = cmp('<='); break;
      case 'eq': hit = cmp('='); break;
      case 'ne': hit = cmp('<>'); break;
      case 'between': case 'notBetween': {
        if (empty || isErr(v)) break;
        let a = val(rule.a); let b = val(rule.b);
        if (isErr(a) || isErr(b)) break;
        if (compare(a, b, '>')) [a, b] = [b, a];
        const inside = compare(v, a, '>=') && compare(v, b, '<=');
        hit = rule.type === 'between' ? inside : !inside;
        break;
      }
      case 'text': { const q = txt(); hit = !isErr(v) && q !== '' && sv().includes(q); break; }
      case 'notText': { const q = txt(); hit = !isErr(v) && !sv().includes(q); break; }
      case 'begins': { const q = txt(); hit = !isErr(v) && q !== '' && sv().startsWith(q); break; }
      case 'ends': { const q = txt(); hit = !isErr(v) && q !== '' && sv().endsWith(q); break; }
      case 'blank': hit = v === null || (typeof v === 'string' && v.trim() === ''); break;
      case 'notBlank': hit = !(v === null || (typeof v === 'string' && v.trim() === '')); break;
      case 'errors': hit = isErr(v); break;
      case 'noErrors': hit = !isErr(v); break;
      case 'period': hit = inPeriod(v, rule.a); break;
      case 'formula': {
        const x = val(String(rule.a || '').startsWith('=') ? rule.a : `=${rule.a || 'FALSE'}`);
        hit = !isErr(x) && (typeof x === 'number' ? x !== 0 : typeof x === 'boolean' ? x : typeof x === 'string' && /^(true|false)$/i.test(x) ? /^true$/i.test(x) : false);
        break;
      }
      case 'dup': hit = !empty && !isErr(v) && (stats().counts.get(typeof v === 'string' ? v.toLowerCase() : String(v)) || 0) > 1; break;
      case 'unique': hit = !empty && !isErr(v) && (stats().counts.get(typeof v === 'string' ? v.toLowerCase() : String(v)) || 0) === 1; break;
      case 'top': hit = num && v >= (stats().sorted[nth() - 1] ?? Infinity); break;
      case 'bottom': { const st = stats(); hit = num && v <= (st.sorted[st.sorted.length - nth()] ?? -Infinity); break; }
      case 'above': hit = num && v > stats().avg; break;
      case 'below': hit = num && v < stats().avg; break;
      case 'bars': if (num) { const st = stats(); const lo = Math.min(0, st.min); const span = st.max - lo || 1; out = { ...out, bar: { pct: Math.max(0, Math.min(1, (v - lo) / span)), color: rule.color || '#638EC6' } }; } continue;
      case 'scale': if (num) {
        const st = stats(); const stops = rule.stops?.length >= 2 ? rule.stops : (SCALES[rule.scale] || SCALES.gyr).stops;
        let fill;
        if (stops.length === 2) fill = mixHex(stops[0], stops[1], st.max === st.min ? 0.5 : (v - st.min) / (st.max - st.min));
        else {
          // As in Excel (and the file we write), the middle colour sits at the 50th percentile, not halfway.
          if (st.median === undefined) st.median = percentileInc(st.sorted, 0.5);
          const mid = st.median;
          if (st.max === st.min) fill = stops[1];
          else if (v <= mid) fill = mid === st.min ? stops[1] : mixHex(stops[0], stops[1], Math.max(0, (v - st.min) / (mid - st.min)));
          else fill = mid === st.max ? stops[1] : mixHex(stops[1], stops[2], Math.min(1, (v - mid) / (st.max - mid)));
        }
        out = { ...out, fill };
      } continue;
      default: break;
    }
    if (hit) {
      const st = rule.style === 'custom' ? rule : CF_STYLES[rule.style] || CF_STYLES.red;
      out = { ...out, ...(st.fill ? { fill: st.fill } : {}), ...(st.color ? { color: st.color } : {}), ...(st.b ? { b: true } : {}), ...(st.i ? { i: true } : {}) };
    }
  }
  return out;
}

/* ---------------- Values for older code (search, compare, thumbnails, CSV) ---------------- */

/**
 * Displayed text of a sheet's used cells, as rows of strings. `limit` ({ rows, cols }) stops at that many rows and
 * columns: only the formulas there (and what they use) are worked out, not the whole sheet.
 */
export function valuesOf(book, si = 0, engine = new Engine(book), limit = null) {
  const s = book.sheets[si];
  const spills = engine.hasSpills(si);
  const u = shownRange(engine, s, si);
  const maxR = Math.min(u.rows, limit?.rows ?? Infinity); const maxC = limit?.cols ?? Infinity;
  const rows = [];
  for (let r = 0; r < maxR; r++) {
    const n = Math.min(s.data[r]?.length || 0, maxC);
    const row = [];
    for (let c = 0; c < (spills ? Math.min(u.cols, maxC) : n); c++) row.push(textOf(engine, s, si, r, c));
    while (row.length > n && row[row.length - 1] === '') row.pop(); // (no padding past what the row shows)
    rows.push(row);
  }
  return rows;
}

/** How much of the first sheet the file list, previews and search keep: rows × columns of displayed text. */
export const PREVIEW_LIMIT = Object.freeze({ rows: 2000, cols: 100 });
/** The first sheet's displayed values as kept for previews and search (see PREVIEW_LIMIT). */
export const previewValuesOf = (book, engine = new Engine(book)) => valuesOf(book, 0, engine, PREVIEW_LIMIT);

/**
 * A sheet's used cells as CSV text values: displayed text, except numbers in General format (no decimals set),
 * which are written in full (100000000001, not the 1E+11 a cell shows) so no digits are lost. Typed numbers keep
 * every digit; formula results are rounded to the 15 significant digits Excel keeps (0.1+0.2 -> 0.3).
 */
export function csvValuesOf(book, si = 0, engine = new Engine(book)) {
  const s = book.sheets[si];
  const rows = valuesOf(book, si, engine).map((row, r) => row.map((text, c) => {
    const v = engine.value(si, r, c);
    const f = effFmt(s, r, c);
    if (typeof v !== 'number' || !Number.isFinite(v) || (f.nf && f.nf !== 'general') || f.dp != null) return text;
    return String(getRaw(s, r, c))[0] === '=' ? String(Number(v.toPrecision(15))) : String(v);
  }));
  // Like Excel: only up to the last row and column holding a value (rows can be padded with empty cells, and
  // formatted-but-empty cells count as "used"), every row the same width.
  let lastRow = -1; let width = 0;
  rows.forEach((row, r) => {
    for (let c = row.length - 1; c >= 0; c--) if (row[c] !== '' && row[c] != null) { lastRow = r; width = Math.max(width, c + 1); break; }
  });
  return rows.slice(0, lastRow + 1).map((row) => Array.from({ length: width }, (_, c) => row[c] ?? ''));
}

/** A displayed number (-5, -$1,234.50, -12%, -1.2E+03, (500)): safe to leave as it is in a CSV file. */
const NUMBER_TEXT = /^[-+]?\(?(?:[$€£¥₱]|PHP)?\s?[-+]?(\d{1,3}(,\d{3})+|\d*)(\.\d+)?(E[-+]?\d+)?%?\)?$/i;
/**
 * Rows of displayed values → CSV text. Text that starts with = + - @ (or a tab / carriage return) would run as a
 * formula when the file is opened in Excel or Google Sheets, so it gets a leading apostrophe; numbers such as -5
 * are left as they are.
 */
export function toCsv(rows) {
  return rows.map((r) => r.map((v0) => {
    let v = String(v0 ?? '');
    if (/^[=+\-@\t\r]/.test(v) && !(NUMBER_TEXT.test(v.trim()) && /\d/.test(v))) v = `'${v}`;
    return /[",\n\r]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(',')).join('\r\n');
}

/* ---------------- .xlsx export ---------------- */

/** What an .xlsx download can't include (shown to the user when they download). */
export const xlsxExportGaps = (book) => exportGaps(normalizeBook(book));

/** Error values Excel knows (others, like #CIRC!, aren't written to .xlsx files). */
const EXCEL_ERRORS = new Set(['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#GETTING_DATA', '#SPILL!', '#CALC!']);
const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const argb = (hex) => `FF${String(hex).replace('#', '').toUpperCase().padStart(6, '0')}`;
const BORDER_XLSX = { thin: 'thin', medium: 'medium', thick: 'thick', double: 'double', dashed: 'dashed', dotted: 'dotted' };

/** Build a real Excel (.xlsx) workbook: values, formulas (with their current results), formatting, sizes, merges, freeze panes. */
export function bookToXlsx(bookIn) {
  const book = normalizeBook(bookIn);
  const engine = new Engine(book);
  const fonts = [`<font><sz val="${DEFAULT_SIZE}"/><color theme="1"/><name val="${DEFAULT_FONT}"/><family val="2"/><scheme val="minor"/></font>`];
  const fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'];
  const borders = ['<border><left/><right/><top/><bottom/><diagonal/></border>'];
  const numFmts = [];
  const xfs = ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>'];
  const idx = (list, xml) => { let i = list.indexOf(xml); if (i < 0) { list.push(xml); i = list.length - 1; } return i; };
  const xfCache = new Map();
  const dxfs = [];
  const dxf = (xml) => idx(dxfs, xml);
  const people = makePeople();
  const extra = []; // more package parts: { path, data }
  const overrides = []; // [partName, contentType]
  let chartN = 0; let imageN = 0;
  const colors = themeOf(book).colors;
  const styleId = (f0) => {
    let f = f0;
    if (f?.arr) { f = { ...f }; delete f.arr; } // (an array formula's mark, not a style)
    if (!f || !Object.keys(f).length) return 0;
    const k = JSON.stringify(f);
    if (xfCache.has(k)) return xfCache.get(k);
    const font = `<font>${f.b ? '<b/>' : ''}${f.i ? '<i/>' : ''}${f.s ? '<strike/>' : ''}${f.u ? (typeof f.u === 'string' ? `<u val="${xmlEsc(f.u)}"/>` : '<u/>') : ''}<sz val="${f.size || DEFAULT_SIZE}"/>${f.color ? `<color rgb="${argb(f.color)}"/>` : '<color theme="1"/>'}<name val="${xmlEsc(f.font || DEFAULT_FONT)}"/><family val="2"/></font>`;
    const fontId = idx(fonts, font);
    const fillId = f.fill ? idx(fills, `<fill><patternFill patternType="solid"><fgColor rgb="${argb(f.fill)}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const side = (k2, v) => (v ? `<${k2} style="${BORDER_XLSX[v] || 'thin'}"><color auto="1"/></${k2}>` : `<${k2}/>`);
    const borderId = f.bd && Object.values(f.bd).some(Boolean) ? idx(borders, `<border>${side('left', f.bd.l)}${side('right', f.bd.r)}${side('top', f.bd.t)}${side('bottom', f.bd.b)}<diagonal/></border>`) : 0;
    const ef = toExcelFormat(f);
    let numFmtId = ef.id ?? 0;
    if (ef.code) {
      let found = numFmts.find((n) => n.code === ef.code);
      if (!found) { found = { id: 164 + numFmts.length, code: ef.code }; numFmts.push(found); }
      numFmtId = found.id;
    }
    const align = f.ha || f.va || f.wrap || f.indent || f.rot
      ? `<alignment${f.ha ? ` horizontal="${f.ha}"` : ''}${f.va ? ` vertical="${f.va === 'middle' ? 'center' : f.va}"` : ''}${f.wrap ? ' wrapText="1"' : ''}${f.indent ? ` indent="${f.indent}"` : ''}${f.rot ? ` textRotation="${f.rot < 0 ? 90 - f.rot : f.rot}"` : ''}/>` : '';
    const prot = f.unlocked || f.hideFx ? `<protection${f.unlocked ? ' locked="0"' : ''}${f.hideFx ? ' hidden="1"' : ''}/>` : '';
    const xf = `<xf numFmtId="${numFmtId}" fontId="${fontId}" fillId="${fillId}" borderId="${borderId}" xfId="0"${f.q ? ' quotePrefix="1"' : ''}${numFmtId ? ' applyNumberFormat="1"' : ''}${fontId ? ' applyFont="1"' : ''}${fillId ? ' applyFill="1"' : ''}${borderId ? ' applyBorder="1"' : ''}${align ? ' applyAlignment="1"' : ''}${prot ? ' applyProtection="1"' : ''}>${align}${prot}</xf>`;
    const id = idx(xfs, xf);
    xfCache.set(k, id);
    return id;
  };

  let dynamic = false; // any spilling formula: Excel then needs xl/metadata.xml to treat it as a dynamic array
  const sheetXml = book.sheets.map((s, si) => {
    const u = usedRange(s);
    // The last formatted column of each row, worked out once (not by scanning every format for every row).
    const fmtWidth = new Map();
    for (const k of Object.keys(s.fmt)) { const [r, c] = k.split(',').map(Number); if ((fmtWidth.get(r) || 0) < c + 1) fmtWidth.set(r, c + 1); }
    // Spilling formulas (UNIQUE, FILTER, SEQUENCE…): the anchor is written as a dynamic array formula over the
    // spill range (t="array" ref="…" cm="1", as Excel 365 does) and the cells it fills get its results as values.
    const spillRef = new Map(); const spillVal = new Map();
    const fixedArr = new Set(); // classic Ctrl+Shift+Enter arrays: written back as such (no dynamic-array cm)
    for (const a of engine.hasSpills(si) ? engine.anchors(si) : []) {
      const sp = engine.spillOf(si, a.r, a.c);
      const area = engine.arrayArea(si, a.r, a.c);
      if (area && !area.dyn && (sp || area.h * area.w === 1)) fixedArr.add(key(a.r, a.c));
      const h = sp?.rows?.length || 0; const w = h ? Math.max(...sp.rows.map((row) => row.length)) : 0;
      if (h * w <= 1) { if (fixedArr.has(key(a.r, a.c))) spillRef.set(key(a.r, a.c), cellName(a.r, a.c)); continue; }
      spillRef.set(key(a.r, a.c), `${cellName(a.r, a.c)}:${cellName(a.r + h - 1, a.c + w - 1)}`);
      sp.rows.forEach((row, y) => row.forEach((v, x) => { if ((y || x) && getRaw(s, a.r + y, a.c + x) === '') spillVal.set(key(a.r + y, a.c + x), v); }));
      for (let y = 0; y < h; y++) if ((fmtWidth.get(a.r + y) || 0) < a.c + w) fmtWidth.set(a.r + y, a.c + w);
    }
    const lastRow = maxOf([u.rows - 1, ...fmtWidth.keys(), ...Object.keys(s.rowH).map(Number), ...s.hiddenRows, -1]); // fmtWidth includes spill ranges
    const rows = [];
    for (let r = 0; r <= lastRow; r++) {
      const cells = [];
      const width = Math.max(s.data[r]?.length || 0, fmtWidth.get(r) || 0);
      for (let c = 0; c < width; c++) {
        const raw = getRaw(s, r, c);
        const f = effFmt(s, r, c);
        const st = styleId(f);
        const ref = cellName(r, c);
        const sAttr = st ? ` s="${st}"` : '';
        if (raw === '') {
          const sv = spillVal.get(key(r, c));
          if (sv === undefined || sv === null || sv === '') { if (st) cells.push(`<c r="${ref}"${sAttr}/>`); continue; }
          if (typeof sv === 'number') cells.push(`<c r="${ref}"${sAttr}><v>${sv}</v></c>`);
          else if (typeof sv === 'boolean') cells.push(`<c r="${ref}"${sAttr} t="b"><v>${sv ? 1 : 0}</v></c>`);
          else if (isErr(sv)) { if (EXCEL_ERRORS.has(sv.code)) cells.push(`<c r="${ref}"${sAttr} t="e"><v>${xmlEsc(sv.code)}</v></c>`); } else cells.push(`<c r="${ref}"${sAttr} t="str"><v>${xmlEsc(sv)}</v></c>`);
          continue;
        }
        if (raw[0] === '=' && raw.length > 1 && !s.fmt[key(r, c)]?.q) {
          const v = engine.value(si, r, c);
          const spill = spillRef.get(key(r, c));
          const legacy = fixedArr.has(key(r, c));
          if (spill && !legacy) dynamic = true;
          const formula = spill ? `<f t="array" ref="${spill}">${xmlEsc(toFileFormula(raw.slice(1)))}</f>` : `<f>${xmlEsc(toFileFormula(raw.slice(1)))}</f>`;
          if (spill && !legacy) { // cm="1": the dynamic-array cell metadata in xl/metadata.xml
            const vv = isErr(v) ? (EXCEL_ERRORS.has(v.code) ? `<v>${xmlEsc(v.code)}</v>` : '') : typeof v === 'boolean' ? `<v>${v ? 1 : 0}</v>` : v == null ? '' : `<v>${xmlEsc(v)}</v>`;
            const tt = isErr(v) && EXCEL_ERRORS.has(v.code) ? ' t="e"' : typeof v === 'boolean' ? ' t="b"' : typeof v === 'string' ? ' t="str"' : '';
            cells.push(`<c r="${ref}"${sAttr}${tt} cm="1">${formula}${vv}</c>`);
            continue;
          }
          // #CIRC! is ours, not an Excel error value: leave the result out (Excel recalculates on opening).
          if (isErr(v) && !EXCEL_ERRORS.has(v.code)) cells.push(`<c r="${ref}"${sAttr}>${formula}</c>`);
          else if (isErr(v)) cells.push(`<c r="${ref}"${sAttr} t="e">${formula}<v>${xmlEsc(v.code)}</v></c>`);
          else if (typeof v === 'number') cells.push(`<c r="${ref}"${sAttr}>${formula}<v>${v}</v></c>`);
          else if (typeof v === 'boolean') cells.push(`<c r="${ref}"${sAttr} t="b">${formula}<v>${v ? 1 : 0}</v></c>`);
          else cells.push(`<c r="${ref}"${sAttr} t="str">${formula}<v>${xmlEsc(v ?? '')}</v></c>`);
          continue;
        }
        const v = engine.value(si, r, c);
        if (typeof v === 'number') cells.push(`<c r="${ref}"${sAttr}><v>${v}</v></c>`);
        else if (typeof v === 'boolean') cells.push(`<c r="${ref}"${sAttr} t="b"><v>${v ? 1 : 0}</v></c>`);
        else if (isErr(v) && EXCEL_ERRORS.has(v.code)) cells.push(`<c r="${ref}"${sAttr} t="e"><v>${xmlEsc(v.code)}</v></c>`);
        else cells.push(`<c r="${ref}"${sAttr} t="inlineStr"><is><t xml:space="preserve">${xmlEsc(raw)}</t></is></c>`);
      }
      const h = s.rowH[r];
      const hidden = s.hiddenRows.includes(r);
      if (cells.length || h || hidden) rows.push(`<row r="${r + 1}"${h ? ` ht="${Math.round(h * 0.75 * 100) / 100}" customHeight="1"` : ''}${hidden ? ' hidden="1"' : ''}>${cells.join('')}</row>`);
    }
    const colIdx = [...new Set([...Object.keys(s.colW).map(Number), ...s.hiddenCols])].sort((a, b) => a - b);
    const cols = colIdx.length ? `<cols>${colIdx.map((c) => `<col min="${c + 1}" max="${c + 1}" width="${Math.max(0, Math.round((((s.colW[c] ?? DEFAULT_COL_W) - 5) / 7) * 100) / 100)}" customWidth="1"${s.hiddenCols.includes(c) ? ' hidden="1"' : ''}/>`).join('')}</cols>` : '';
    const fr = s.freeze || {};
    const pane = fr.r || fr.c
      ? `<pane${fr.c ? ` xSplit="${fr.c}"` : ''}${fr.r ? ` ySplit="${fr.r}"` : ''} topLeftCell="${cellName(fr.r || 0, fr.c || 0)}" activePane="${fr.r && fr.c ? 'bottomRight' : fr.r ? 'bottomLeft' : 'topRight'}" state="frozen"/>` : '';
    const view = `<sheetViews><sheetView workbookViewId="0"${si === book.active ? ' tabSelected="1"' : ''}${s.grid === false ? ' showGridLines="0"' : ''}>${pane}</sheetView></sheetViews>`;
    const merges = s.merges.length ? `<mergeCells count="${s.merges.length}">${s.merges.map((g) => `<mergeCell ref="${cellName(g.r1, g.c1)}:${cellName(g.r2, g.c2)}"/>`).join('')}</mergeCells>` : '';
    const filter = s.filter ? `<autoFilter ref="${cellName(s.filter.r1, s.filter.c1)}:${cellName(s.filter.r2, s.filter.c2)}"/>` : '';
    // Relationships of this sheet (links, comments, drawings), and the parts they point at.
    const n = si + 1;
    const rels = [];
    const relSet = { add: (type, target, external = false) => { const id = `rId${rels.length + 1}`; rels.push(`<Relationship Id="${id}" Type="${type}" Target="${xmlEsc(target)}"${external ? ' TargetMode="External"' : ''}/>`); return id; } };
    const cf = conditionalXml(s, dxf);
    const dv = validationXml(s);
    const links = hyperlinksXml(s, relSet);
    const pr = printXml(s);
    let drawing = '';
    const drel = [];
    const dxml = drawingXml(book, si, engine, {
      colW: DEFAULT_COL_W, rowH: DEFAULT_ROW_H, colors,
      addChart: (xml) => { chartN += 1; extra.push({ path: `xl/charts/chart${chartN}.xml`, data: xml }); overrides.push([`/xl/charts/chart${chartN}.xml`, 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml']); drel.push(`<Relationship Id="rId${drel.length + 1}" Type="${NS.rel('chart')}" Target="../charts/chart${chartN}.xml"/>`); return `rId${drel.length}`; },
      addImage: (bytes, ext) => { imageN += 1; extra.push({ path: `xl/media/image${imageN}.${ext}`, data: bytes }); drel.push(`<Relationship Id="rId${drel.length + 1}" Type="${NS.rel('image')}" Target="../media/image${imageN}.${ext}"/>`); return `rId${drel.length}`; },
    });
    if (dxml) {
      extra.push({ path: `xl/drawings/drawing${n}.xml`, data: dxml });
      overrides.push([`/xl/drawings/drawing${n}.xml`, 'application/vnd.openxmlformats-officedocument.drawing+xml']);
      if (drel.length) extra.push({ path: `xl/drawings/_rels/drawing${n}.xml.rels`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${drel.join('')}</Relationships>` });
      drawing = `<drawing r:id="${relSet.add(NS.rel('drawing'), `../drawings/drawing${n}.xml`)}"/>`;
    }
    let legacy = '';
    const cm = commentsParts(s, n, people);
    if (cm) {
      extra.push({ path: `xl/comments${n}.xml`, data: cm.comments }, { path: `xl/drawings/vmlDrawing${n}.vml`, data: cm.vml });
      overrides.push([`/xl/comments${n}.xml`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml']);
      relSet.add(NS.rel('comments'), `../comments${n}.xml`);
      if (cm.threaded) {
        extra.push({ path: `xl/threadedComments/threadedComment${n}.xml`, data: cm.threaded });
        overrides.push([`/xl/threadedComments/threadedComment${n}.xml`, 'application/vnd.ms-excel.threadedcomments+xml']);
        relSet.add(NS.threaded, `../threadedComments/threadedComment${n}.xml`);
      }
      legacy = `<legacyDrawing r:id="${relSet.add(NS.rel('vmlDrawing'), `../drawings/vmlDrawing${n}.vml`)}"/>`;
    }
    const sparks = sparklinesExt(s);
    if (rels.length) extra.push({ path: `xl/worksheets/_rels/sheet${n}.xml.rels`, data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>` });
    // Child elements in the order the schema requires.
    // The tab colour goes first in <sheetPr>, before the fit-to-page setting.
    const tab = /^#[0-9A-F]{6}$/i.test(s.tabColor || '') ? `<tabColor rgb="${argb(s.tabColor)}"/>` : '';
    const sheetPr = tab ? (pr.sheetPr ? pr.sheetPr.replace('<sheetPr>', `<sheetPr>${tab}`) : `<sheetPr>${tab}</sheetPr>`) : pr.sheetPr;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${sheetPr}${view}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${rows.join('')}</sheetData>${sheetProtectionXml(s.protect)}${filter}${merges}${cf}${dv}${links}${pr.after}${drawing}${legacy}${sparks ? `<extLst>${sparks}</extLst>` : ''}</worksheet>`;
  });

  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${numFmts.length ? `<numFmts count="${numFmts.length}">${numFmts.map((n) => `<numFmt numFmtId="${n.id}" formatCode="${xmlEsc(n.code)}"/>`).join('')}</numFmts>` : ''}<fonts count="${fonts.length}">${fonts.join('')}</fonts><fills count="${fills.length}">${fills.join('')}</fills><borders count="${borders.length}">${borders.join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${xfs.length}">${xfs.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>${dxfs.length ? `<dxfs count="${dxfs.length}">${dxfs.join('')}</dxfs>` : ''}</styleSheet>`;
  const workbook = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${workbookProtectionXml(book.protect)}<bookViews><workbookView activeTab="${book.active}"/></bookViews><sheets>${book.sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}"${isSheetHidden(s) ? ` state="${s.hidden}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>${definedNamesXml(book)}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  const wbRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${book.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${book.sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${people.list.length ? `<Relationship Id="rId${book.sheets.length + 2}" Type="${NS.person}" Target="persons/person.xml"/>` : ''}${dynamic ? `<Relationship Id="rId${book.sheets.length + 3}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata" Target="metadata.xml"/>` : ''}</Relationships>`;
  if (people.list.length) { extra.push({ path: 'xl/persons/person.xml', data: people.xml() }); overrides.push(['/xl/persons/person.xml', 'application/vnd.ms-excel.person+xml']); }
  if (dynamic) { extra.push({ path: 'xl/metadata.xml', data: DYNAMIC_ARRAY_METADATA }); overrides.push(['/xl/metadata.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml']); }
  const types = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Default Extension="bmp" ContentType="image/bmp"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${book.sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${overrides.map(([pn, ct]) => `<Override PartName="${pn}" ContentType="${ct}"/>`).join('')}</Types>`;
  const zip = makeZip([
    { path: '[Content_Types].xml', data: types },
    { path: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
    { path: 'xl/workbook.xml', data: workbook },
    { path: 'xl/_rels/workbook.xml.rels', data: wbRels },
    { path: 'xl/styles.xml', data: styles },
    ...sheetXml.map((x, i) => ({ path: `xl/worksheets/sheet${i + 1}.xml`, data: x })),
    ...extra,
  ]);
  return new Blob([zip], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}

/* ---------------- .xlsx import ---------------- */

// How much of a very large .xlsx is opened: rows per sheet, columns, and cells in the whole workbook (what a
// browser edits smoothly and live co-editing can hold). Past these the copy opens read-only ("partly opened").
const MAX_IMPORT_ROWS = 200000;
const MAX_IMPORT_CELLS = 1500000;
const MAX_IMPORT_COLS = 300;
const S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const RNS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
// SUBTOTAL leaves out the rows a sheet's AutoFilter hides (worked out here, where cells' displayed text is known).
// Only the shared filter counts, never someone's "just for me" view: a formula's result is stored in the file and
// must be the same for everyone (and for Excel), so a personal view changes what's shown, not the totals.
setFilterHook((engine, si) => { const s = engine.book.sheets[si]; return s?.filter ? filteredRows(s, engine, si) : []; });
// Child elements by local name. Walked sibling by sibling: a big sheet has a million cells, and copying every
// childNodes list into an array first was a good part of the time a 50,000-row file took to open.
const kids = (el, local) => { const out = []; for (let n = el?.firstElementChild; n; n = n.nextElementSibling) if (n.localName === local) out.push(n); return out; };
const kid = (el, local) => { for (let n = el?.firstElementChild; n; n = n.nextElementSibling) if (n.localName === local) return n; return null; };
const INDEXED = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF', '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99', '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333'];

function tint(hex, t) {
  if (!t) return hex;
  const n = parseInt(hex, 16);
  const ch = (s) => { const v = (n >> s) & 255; return Math.round(t < 0 ? v * (1 + t) : v + (255 - v) * t); };
  return ((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0').toUpperCase();
}

/** Read an Excel (.xlsx) file into a workbook (values, formulas, formatting, sizes, merges, freeze panes, filters). */
const breathe = () => new Promise((done) => { setTimeout(done, 0); });
export async function xlsxToBook(blob) {
  // Notes, threaded comments and drawings may sit in sub-folders (openpyxl writes xl/comments/comment1.xml);
  // any other place a sheet's relationships point at is fetched below.
  const entries = await readZip(blob, {
    maxEntries: 5000,
    only: (p) => p === '[Content_Types].xml' || /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|theme\/theme1\.xml|worksheets\/[^/]+\.xml|worksheets\/_rels\/[^/]+\.rels|comments[^/]*\.xml|(?:comments|threadedComments|persons|drawings|charts)\/(?:[^/]+\/)*(?:[^/]+\.xml|_rels\/[^/]+\.rels)|media\/[^/]+)$/.test(p),
  });
  const byPath = new Map(entries.map((e) => [e.path, e]));
  const get = (p) => byPath.get(p);
  const xml = (e) => {
    if (!e) return null;
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(e.data), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new XlsxError(`This workbook is damaged and can’t be opened (${e.path} isn’t valid XML).`);
    return doc;
  };
  const wb = xml(get('xl/workbook.xml'));
  if (!wb) throw new Error('This file doesn’t look like an Excel workbook.');
  // Workbooks made on a Mac may count dates from 1904: dates there are 1,462 days less than in the 1900 system.
  const date1904 = /^(1|true)$/i.test(wb.getElementsByTagNameNS(S, 'workbookPr')[0]?.getAttribute('date1904') || '');
  // Such a workbook is brought into the 1900 system here: every number shown as a date (built-in or custom
  // format, with or without t="n") moves on 1,462 days, so it shows, calculates and saves as the date Excel shows.
  // Pure times (h:mm, [h]:mm:ss) are the same in both systems and stay as they are.
  const from1904 = (n, f) => (date1904 && hasDatePart(f) ? n + 1462 : n);
  const rels = {};
  const relDoc = xml(get('xl/_rels/workbook.xml.rels'));
  for (const r of relDoc ? [...relDoc.getElementsByTagName('Relationship')] : []) rels[r.getAttribute('Id')] = r.getAttribute('Target');

  // Theme colours: lt1, dk1, lt2, dk2, accent1–6 (the order "theme" indexes use).
  let theme = ['FFFFFF', '000000', 'E8E8E8', '0E2841', '156082', 'E97132', '196B24', '0F9ED5', 'A02B93', '4EA72E'];
  const th = xml(get('xl/theme/theme1.xml'));
  if (th) {
    const scheme = th.getElementsByTagNameNS('http://schemas.openxmlformats.org/drawingml/2006/main', 'clrScheme')[0];
    const val = (name) => { const el = scheme && [...scheme.children].find((x) => x.localName === name)?.firstElementChild; return el?.getAttribute('lastClr') || el?.getAttribute('val') || null; };
    const t = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6'].map(val);
    if (t.every(Boolean)) theme = t.map((x) => x.toUpperCase());
  }
  const colorOf = (el) => {
    if (!el) return null;
    const t = Number(el.getAttribute('tint') || 0);
    const rgb = el.getAttribute('rgb');
    if (rgb) return `#${tint(rgb.slice(-6).toUpperCase(), t)}`;
    if (el.getAttribute('theme') != null) { const c = theme[Number(el.getAttribute('theme'))]; return c ? `#${tint(c, t)}` : null; }
    if (el.getAttribute('indexed') != null) { const c = INDEXED[Number(el.getAttribute('indexed'))]; return c ? `#${c}` : null; }
    return null;
  };

  // Parts point at each other with paths relative to their own folder.
  const resolve = (base, target) => {
    if (target.startsWith('/')) return target.slice(1);
    const parts = base.split('/').slice(0, -1);
    for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.') parts.push(seg); }
    return parts.join('/');
  };
  const relsOf = (path) => {
    const i = path.lastIndexOf('/');
    const doc = xml(get(`${path.slice(0, i)}/_rels/${path.slice(i + 1)}.rels`));
    const out = {};
    for (const r of doc ? [...doc.getElementsByTagName('Relationship')] : []) {
      const external = r.getAttribute('TargetMode') === 'External';
      out[r.getAttribute('Id')] = { type: r.getAttribute('Type') || '', target: external ? r.getAttribute('Target') : resolve(path, r.getAttribute('Target') || '') };
    }
    return out;
  };
  const MIME = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' };
  const dataUrl = (path) => {
    const e = get(path);
    const mime = MIME[(path.split('.').pop() || '').toLowerCase()];
    if (!e || !mime || e.data.length > 8 * 1024 * 1024) return null;
    let bin = '';
    for (let i = 0; i < e.data.length; i += 0x8000) bin += String.fromCharCode.apply(null, e.data.subarray(i, i + 0x8000));
    return `data:${mime};base64,${btoa(bin)}`;
  };
  // People who wrote threaded comments.
  const people = {};
  for (const [, r] of Object.entries(relsOf('xl/workbook.xml'))) {
    if (!/\/person$/.test(r.type)) continue;
    const pd = xml(get(r.target));
    for (const p of pd ? [...pd.getElementsByTagName('*')].filter((x) => x.localName === 'person') : []) people[p.getAttribute('id')] = p.getAttribute('displayName') || 'Author';
  }

  const strings = [];
  const ss = xml(get('xl/sharedStrings.xml'));
  if (ss) for (const si of ss.getElementsByTagNameNS(S, 'si')) strings.push([...si.getElementsByTagNameNS(S, 't')].filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join(''));

  // Styles → our formats, by cellXfs index.
  const st = xml(get('xl/styles.xml'));
  const xfFmt = [];
  const dxfs = [];
  const cfNotes = new Set(); // conditional formatting rules the editor leaves out
  if (st) {
    const codes = {};
    for (const n of st.getElementsByTagNameNS(S, 'numFmt')) codes[n.getAttribute('numFmtId')] = n.getAttribute('formatCode');
    const fonts = [...(kid(st.documentElement, 'fonts')?.children || [])].map((f) => ({
      b: !!kid(f, 'b') && kid(f, 'b').getAttribute('val') !== '0', i: !!kid(f, 'i') && kid(f, 'i').getAttribute('val') !== '0',
      u: underlineOf(kid(f, 'u')), s: !!kid(f, 'strike') && kid(f, 'strike').getAttribute('val') !== '0',
      size: Number(kid(f, 'sz')?.getAttribute('val')) || null, font: kid(f, 'name')?.getAttribute('val') || null, color: colorOf(kid(f, 'color')),
    }));
    const fills = [...(kid(st.documentElement, 'fills')?.children || [])].map((f) => {
      const p = kid(f, 'patternFill');
      return p && p.getAttribute('patternType') === 'solid' ? colorOf(kid(p, 'fgColor')) : null;
    });
    const borders = [...(kid(st.documentElement, 'borders')?.children || [])].map((b) => {
      const side = (n) => { const st2 = kid(b, n)?.getAttribute('style'); return st2 ? (['medium', 'mediumDashed'].includes(st2) ? 'medium' : st2 === 'thick' ? 'thick' : st2 === 'double' ? 'double' : /dash/.test(st2) ? 'dashed' : st2 === 'dotted' ? 'dotted' : 'thin') : null; };
      const bd = { l: side('left'), r: side('right'), t: side('top'), b: side('bottom') };
      return Object.values(bd).some(Boolean) ? Object.fromEntries(Object.entries(bd).filter(([, v]) => v)) : null;
    });
    const firstFont = fonts[0] || {};
    for (const xf of kids(kid(st.documentElement, 'cellXfs'), 'xf')) {
      const f = {};
      const font = fonts[Number(xf.getAttribute('fontId') || 0)] || {};
      if (font.b) f.b = true; if (font.i) f.i = true; if (font.u) f.u = font.u; if (font.s) f.s = true;
      if (font.size && font.size !== firstFont.size) f.size = font.size;
      if (font.font && font.font !== firstFont.font) f.font = font.font;
      if (font.color && font.color !== '#000000' && font.color !== firstFont.color) f.color = font.color;
      const fill = fills[Number(xf.getAttribute('fillId') || 0)];
      if (fill) f.fill = fill;
      const bd = borders[Number(xf.getAttribute('borderId') || 0)];
      if (bd) f.bd = bd;
      const id = Number(xf.getAttribute('numFmtId') || 0);
      const nf = fromExcelFormat(id, codes[id]);
      if (nf) Object.assign(f, nf);
      const al = kid(xf, 'alignment');
      if (al) {
        const h = al.getAttribute('horizontal'); if (['left', 'center', 'right'].includes(h)) f.ha = h; else if (h === 'centerContinuous') f.ha = 'center';
        const v = al.getAttribute('vertical'); if (v === 'top') f.va = 'top'; else if (v === 'center') f.va = 'middle';
        if (al.getAttribute('wrapText') === '1') f.wrap = true;
        if (Number(al.getAttribute('indent'))) f.indent = Number(al.getAttribute('indent'));
        const rot = Number(al.getAttribute('textRotation') || 0); if (rot && rot !== 255) f.rot = rot > 90 ? 90 - rot : rot;
      }
      if (xf.getAttribute('quotePrefix') === '1') f.q = true; // typed with a leading apostrophe
      const pr = kid(xf, 'protection'); // Format Cells → Protection: what stays editable on a protected sheet
      if (pr?.getAttribute('locked') === '0' || pr?.getAttribute('locked') === 'false') f.unlocked = true;
      if (pr?.getAttribute('hidden') === '1' || pr?.getAttribute('hidden') === 'true') f.hideFx = true;
      xfFmt.push(Object.keys(f).length ? f : null);
    }
    // Conditional formatting styles.
    for (const d of kids(kid(st.documentElement, 'dxfs'), 'dxf')) {
      const font = kid(d, 'font'); const pf = kid(kid(d, 'fill'), 'patternFill');
      const fill = pf ? colorOf(kid(pf, 'bgColor')) || colorOf(kid(pf, 'fgColor')) : null;
      const color = colorOf(kid(font, 'color'));
      const on = (k) => { const e = kid(font, k); return !!e && e.getAttribute('val') !== '0' && e.getAttribute('val') !== 'false'; };
      dxfs.push({ ...(fill ? { fill: fill.toUpperCase() } : {}), ...(color ? { color: color.toUpperCase() } : {}), ...(on('b') ? { b: true } : {}), ...(on('i') ? { i: true } : {}) });
    }
  }

  // Comments and drawings the sheets' relationships point at that the first read left out (a part named in a way
  // the filter above doesn't know): read them now, so their notes aren't dropped and then lost on save.
  const sheetPaths = [...wb.getElementsByTagNameNS(S, 'sheet')].map((sh) => `xl/${(rels[sh.getAttributeNS(RNS, 'id') || sh.getAttribute('r:id')] || '').replace(/^\/?xl\//, '').replace(/^\//, '')}`);
  const missing = new Set();
  for (const sp of sheetPaths) {
    for (const r of Object.values(relsOf(sp))) {
      if (/\/(comments|threadedComment|drawing)$/.test(r.type) && /\.xml$/i.test(r.target) && !byPath.has(r.target)) {
        missing.add(r.target);
        const i = r.target.lastIndexOf('/');
        missing.add(`${r.target.slice(0, i)}/_rels/${r.target.slice(i + 1)}.rels`);
      }
    }
  }
  if (missing.size) for (const e of await readZip(blob, { maxEntries: 5000, only: (p) => missing.has(p) })) byPath.set(e.path, e);

  const sheets = [];
  const rangeNotes = new Set();
  // Charts may use data on any sheet: their references are checked against every sheet's name.
  const sheetNames = [...wb.getElementsByTagNameNS(S, 'sheet')].map((sh, i) => sh.getAttribute('name') || `Sheet${i + 1}`);
  const chartNotes = new Set();
  let truncated = false;
  let cells = 0;
  let slice = performance.now();
  for (const sh of wb.getElementsByTagNameNS(S, 'sheet')) {
    const name = sh.getAttribute('name') || `Sheet${sheets.length + 1}`;
    const target = rels[sh.getAttributeNS(RNS, 'id') || sh.getAttribute('r:id')] || '';
    const sheetPath = `xl/${target.replace(/^\/?xl\//, '').replace(/^\//, '')}`;
    const doc = xml(get(sheetPath));
    const s = newSheet(name);
    // Hidden sheets are kept (formulas may read them; they're saved back hidden), just not shown as tabs.
    const state = sh.getAttribute('state');
    if (state === 'hidden' || state === 'veryHidden') s.hidden = state;
    if (!doc) { sheets.push(s); continue; }
    const shared = {};
    // Cells an array formula fills (Excel 365's UNIQUE, FILTER, SORT… and older Ctrl+Shift+Enter arrays): Excel saves
    // their results as plain values; kept, they would block the formula from spilling (#SPILL!). They stay empty
    // (the formula fills them again: its cell is marked fmt.arr, see Engine.arrayArea), with Excel's values kept
    // as saved results (xv) for when the formula can't be worked out here.
    const spillArea = new Set();
    const arrays = []; // [r, c, arr] marks set once the cell's formula is in place
    const saved = {}; // Excel's results of formula cells (used when a formula can't be calculated here)
    let rIdx = -1;
    for (const row of doc.getElementsByTagNameNS(S, 'row')) {
      // A big sheet takes seconds to read: let the page draw and answer clicks every few dozen milliseconds.
      if (performance.now() - slice > 40) { await breathe(); slice = performance.now(); }
      // r is optional: a row without it follows the one before.
      const rAttr = Number(row.getAttribute('r'));
      const r = Number.isInteger(rAttr) && rAttr >= 1 ? rAttr - 1 : rIdx + 1;
      rIdx = r;
      if (r >= MAX_IMPORT_ROWS || cells >= MAX_IMPORT_CELLS) { truncated = true; break; }
      if (row.getAttribute('customHeight') === '1' && row.getAttribute('ht')) s.rowH[r] = Math.round(Number(row.getAttribute('ht')) / 0.75);
      if (row.getAttribute('hidden') === '1') s.hiddenRows.push(r);
      let cIdx = -1;
      for (const cell of kids(row, 'c')) {
        const ref = cell.getAttribute('r');
        const m = ref && /^([A-Z]+)(\d+)$/.exec(ref);
        const c = m ? [...m[1]].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : cIdx + 1;
        cIdx = c;
        if (c >= MAX_IMPORT_COLS) { truncated = true; continue; }
        const fmt = xfFmt[Number(cell.getAttribute('s') || 0)];
        if (fmt) s.fmt[key(r, c)] = { ...fmt };
        const t = cell.getAttribute('t');
        const fEl = kid(cell, 'f');
        const vEl = kid(cell, 'v');
        let raw = '';
        if (fEl) {
          const si = fEl.getAttribute('si');
          if (fEl.getAttribute('t') === 'shared' && si != null) {
            if (fEl.textContent) shared[si] = { r, c, text: fromFileFormula(fEl.textContent) };
            const base = shared[si];
            raw = base ? (base.r === r && base.c === c ? `=${base.text}` : shiftFormula(`=${base.text}`, r - base.r, c - base.c)) : '';
          } else if (fEl.textContent) raw = `=${fromFileFormula(fEl.textContent)}`;
          if (fEl.getAttribute('t') === 'array' && raw) {
            const am = /^\$?([A-Z]+)\$?(\d+)(?::\$?([A-Z]+)\$?(\d+))?$/.exec(fEl.getAttribute('ref') || '');
            // cm (cell metadata) marks an Excel 365 dynamic array, which spills whatever size it comes to; without
            // it, a classic Ctrl+Shift+Enter array over its fixed area.
            const dyn = cell.hasAttribute('cm');
            if (am) {
              const col = (x) => [...x].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
              const r1 = Number(am[2]) - 1; const c1 = col(am[1]);
              const r2 = am[3] ? Math.min(Number(am[4]) - 1, MAX_IMPORT_ROWS - 1) : r1; const c2 = am[3] ? Math.min(col(am[3]), MAX_IMPORT_COLS - 1) : c1;
              if (r1 === r && c1 === c && r2 >= r1 && c2 >= c1 && (r2 - r1 + 1) * (c2 - c1 + 1) <= 1_000_000) {
                for (let y = r1; y <= r2; y++) for (let x = c1; x <= c2; x++) if (y !== r || x !== c) spillArea.add(key(y, x));
                arrays.push([r, c, dyn ? 'dyn' : `${r2 - r1 + 1}x${c2 - c1 + 1}`]);
              }
            }
          }
          // Keep Excel's own result: shown if the formula uses something we can't calculate (a structured
          // reference like Table1[Col], a function we don't have) instead of #NAME?.
          if (raw && vEl) {
            const tx = vEl.textContent ?? '';
            const v = t === 'e' ? { e: tx } : t === 'b' ? tx === '1' : t === 'str' || t === 's' || t === 'inlineStr' ? (t === 's' ? strings[Number(tx)] ?? '' : tx) : tx === '' ? null : Number(tx);
            if (v !== null && !(typeof v === 'number' && Number.isNaN(v))) saved[key(r, c)] = typeof v === 'number' ? from1904(v, s.fmt[key(r, c)]) : v;
          }
        }
        if (!raw && spillArea.has(key(r, c))) { // filled by an array formula above / to the left
          const tx = vEl?.textContent;
          if (tx != null) {
            const v = t === 'e' ? { e: tx } : t === 'b' ? tx === '1' : t === 's' ? strings[Number(tx)] ?? '' : t === 'str' || t === 'inlineStr' ? tx : tx === '' ? null : Number(tx);
            if (v !== null && !(typeof v === 'number' && Number.isNaN(v))) saved[key(r, c)] = typeof v === 'number' ? from1904(v, s.fmt[key(r, c)]) : v;
          }
          continue;
        }
        if (!raw) {
          if (t === 's') raw = strings[Number(vEl?.textContent)] ?? '';
          else if (t === 'inlineStr') raw = [...cell.getElementsByTagNameNS(S, 't')].map((x) => x.textContent).join('');
          else if (t === 'b') raw = vEl?.textContent === '1' ? 'TRUE' : 'FALSE';
          else if (t === 'd') { // an ISO 8601 date cell
            const d = parseDateText(String(vEl?.textContent ?? '').replace(/Z$/, '').replace(/\.\d+$/, ''));
            raw = d != null && !Number.isNaN(d) ? String(d) : vEl?.textContent ?? '';
            if (d != null && !Number.isNaN(d) && !s.fmt[key(r, c)]?.nf) s.fmt[key(r, c)] = { ...(s.fmt[key(r, c)] || {}), nf: d % 1 ? 'dateTime' : 'shortDate' };
          } else raw = vEl?.textContent ?? '';
          if (t === 's' || t === 'inlineStr' || t === 'str') {
            if (typeof literal(raw) !== 'string' && raw !== '') s.fmt[key(r, c)] = { ...(s.fmt[key(r, c)] || {}), nf: 'text' }; // keep "00123" as text
            else if (raw[0] === '=' && raw.length > 1) s.fmt[key(r, c)] = { ...(s.fmt[key(r, c)] || {}), q: true }; // "=x" saved as text stays text
          } else if (date1904 && (!t || t === 'n') && raw !== '') {
            const n = Number(raw);
            if (Number.isFinite(n)) raw = String(from1904(n, s.fmt[key(r, c)]));
          }
        }
        if (raw !== '') { // setRaw's work, less what can't apply yet (no saved results or array marks so far)
          while (s.data.length <= r) s.data.push([]);
          const cellsRow = s.data[r];
          while (cellsRow.length <= c) cellsRow.push('');
          cellsRow[c] = raw;
          cells += 1;
        }
      }
    }
    for (const [r, c, arr] of arrays) if (getRaw(s, r, c)[0] === '=') s.fmt[key(r, c)] = { ...(s.fmt[key(r, c)] || {}), arr };
    if (Object.keys(saved).length) s.xv = saved;
    for (const col of doc.getElementsByTagNameNS(S, 'col')) {
      const min = Number(col.getAttribute('min')) - 1; const max = Math.min(Number(col.getAttribute('max')) - 1, MAX_IMPORT_COLS - 1);
      const w = Number(col.getAttribute('width'));
      for (let c = min; c <= max && c - min < 300; c++) {
        if (col.getAttribute('customWidth') === '1' && w) s.colW[c] = Math.round(w * 7 + 5);
        if (col.getAttribute('hidden') === '1') s.hiddenCols.push(c);
      }
    }
    for (const mc of doc.getElementsByTagNameNS(S, 'mergeCell')) {
      const [a, b] = (mc.getAttribute('ref') || '').split(':');
      const p = /^([A-Z]+)(\d+)$/.exec(a || ''); const q = /^([A-Z]+)(\d+)$/.exec(b || '');
      if (!p || !q) continue;
      const ci = (x) => [...x].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      s.merges.push({ r1: Number(p[2]) - 1, c1: ci(p[1]), r2: Number(q[2]) - 1, c2: ci(q[1]) });
    }
    const pane = doc.getElementsByTagNameNS(S, 'pane')[0];
    if (pane && /frozen/.test(pane.getAttribute('state') || '')) s.freeze = { r: Number(pane.getAttribute('ySplit') || 0), c: Number(pane.getAttribute('xSplit') || 0) };
    const view = doc.getElementsByTagNameNS(S, 'sheetView')[0];
    if (view?.getAttribute('showGridLines') === '0') s.grid = false;
    const tabColor = colorOf(kid(kid(doc?.documentElement, 'sheetPr'), 'tabColor'));
    if (tabColor) s.tabColor = tabColor;
    const af = doc.getElementsByTagNameNS(S, 'autoFilter')[0];
    if (af) {
      const [a, b] = (af.getAttribute('ref') || '').split(':');
      const ci = (x) => [...x].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const p = /^([A-Z]+)(\d+)$/.exec(a || ''); const q = /^([A-Z]+)(\d+)$/.exec(b || a || '');
      if (p && q) s.filter = { r1: Number(p[2]) - 1, c1: ci(p[1]), r2: Number(q[2]) - 1, c2: ci(q[1]), hide: {} };
    }
    // Protect Sheet: kept with its options and Excel's password hash, so the sheet stays protected here and when saved.
    const prot = readSheetProtection(kid(doc?.documentElement, 'sheetProtection'));
    if (prot) s.protect = prot;
    if (kid(doc?.documentElement, 'protectedRanges')) rangeNotes.add('ranges unlocked with a password (Allow Edit Ranges)');
    // Links, notes / comments, conditional formatting, validation, page setup, sparklines and drawings.
    try {
      const srels = relsOf(sheetPath);
      const byType = (t) => Object.values(srels).find((r) => r.type.endsWith(t));
      readHyperlinks(doc, s, (id) => srels[id]?.target || null);
      const cmRel = byType('/comments'); const tcRel = byType('/threadedComment');
      if (cmRel || tcRel) readComments(cmRel ? xml(get(cmRel.target)) : null, tcRel ? xml(get(tcRel.target)) : null, people, s);
      readConditional(doc, s, dxfs, cfNotes);
      readValidation(doc, s);
      readPrint(doc, s);
      readSparklines(doc, s);
      const drRel = byType('/drawing');
      const ddoc = drRel ? xml(get(drRel.target)) : null;
      if (ddoc) {
        const drels = relsOf(drRel.target);
        s.objects = readDrawing(ddoc, s, { rel: (id) => drels[id]?.target || '', part: (pp) => xml(get(pp)), media: dataUrl, colW: DEFAULT_COL_W, rowH: DEFAULT_ROW_H, sheetNames, notes: chartNotes });
      }
    } catch (e) { if (e instanceof XlsxError) throw e; /* a part we can't read: keep the cells */ }
    sheets.push(s);
  }
  const activeTab = Number(wb.getElementsByTagNameNS(S, 'workbookView')[0]?.getAttribute('activeTab') || 0);
  const names = {};
  try { readDefinedNames(wb, sheets, names); } catch { /* names are optional */ }
  // Every sheet is kept (hidden ones too, so formulas reading them work and they're saved back); the open tab is
  // the one Excel had open, counted among all of them.
  if (sheets.length && sheets.every(isSheetHidden)) delete sheets[0].hidden;
  const book = normalizeBook({ sheets, active: activeTab, names });
  const bookProt = readWorkbookProtection(wb.getElementsByTagNameNS(S, 'workbookProtection')[0]);
  if (bookProt) book.protect = bookProt;
  if (truncated) book.truncated = true;
  // What this file has that the editor doesn't keep (a save here replaces the file without it): listed from the
  // package's table of contents, so nothing big has to be read. Not stored with the workbook (not enumerable).
  const types = get('[Content_Types].xml') ? new TextDecoder().decode(get('[Content_Types].xml').data) : '';
  const notes = [...cfNotes, ...rangeNotes, ...chartNotes];
  const has = (re) => re.test(types);
  if (has(/PartName="\/xl\/tables\//i)) notes.push('Excel tables (their names, styles and structured references)');
  if (has(/PartName="\/xl\/pivotTables\//i)) notes.push('pivot tables');
  if (has(/PartName="\/xl\/slicers\//i) || has(/PartName="\/xl\/slicerCaches\//i)) notes.push('slicers');
  if (has(/PartName="\/xl\/timelines\//i)) notes.push('timelines');
  if (has(/vbaProject|macroEnabled/i)) notes.push('macros');
  if (has(/PartName="\/xl\/connections\.xml"/i) || has(/PartName="\/xl\/queryTables\//i)) notes.push('data connections and queries');
  if (has(/PartName="\/xl\/externalLinks\//i)) notes.push('links to other workbooks');
  if (has(/PartName="\/xl\/model\//i)) notes.push('the data model (Power Pivot)');
  if (notes.length) Object.defineProperty(book, 'importNotes', { value: notes, enumerable: false });
  return book;
}
/** A workbook part that isn't valid XML: the whole file is refused with this message. */
class XlsxError extends Error {}

/* ---------------- Printing ---------------- */

const escHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/**
 * Print / Save as PDF with the sheet's Page Layout settings: paper size, orientation, margins, print area, page
 * breaks, rows repeated at the top (Print Titles), scale or fit-to-pages, printed gridlines and headings,
 * header and footer.
 */
export function printSheet(bookIn, si, title = 'Sheet') {
  const book = normalizeBook(bookIn);
  const s = book.sheets[si];
  const engine = new Engine(book);
  const u = shownRange(engine, s, si); // (spilled results print too)
  const ps = pageSetup(s);
  const font = themeOf(book).font;
  const memo = new Map();
  const area = ps.area ? { r1: ps.area.r1, c1: ps.area.c1, r2: Math.min(ps.area.r2, Math.max(ps.area.r1, u.rows - 1)), c2: Math.min(ps.area.c2, Math.max(ps.area.c1, u.cols - 1)) } : { r1: 0, c1: 0, r2: u.rows - 1, c2: u.cols - 1 };
  const titles = ps.titles && ps.titles.r2 < area.r1 + 10000 ? ps.titles : null;
  const rowBreaks = new Set(ps.rowBreaks);
  // Column breaks split the sheet into column groups, each printed on its own pages.
  const colGroups = [];
  let gStart = area.c1;
  for (const c of [...ps.colBreaks].filter((c) => c > area.c1 && c <= area.c2).sort((a, b) => a - b)) { colGroups.push([gStart, c - 1]); gStart = c; }
  colGroups.push([gStart, area.c2]);

  const cellHtml = (r, c) => {
    const m = s.merges.find((g) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2);
    if (m && (m.r1 !== r || m.c1 !== c)) return '';
    const f = effFmt(s, r, c);
    const cf = cfFor(s, engine, si, r, c, memo);
    const d = display(engine.value(si, r, c), f);
    const css = [
      `width:${s.colW[c] ?? DEFAULT_COL_W}px`, `text-align:${/^[a-z]{1,20}$/i.test(f.ha || '') ? f.ha : d.align}`, (f.b || cf?.b) && 'font-weight:bold', (f.i || cf?.i) && 'font-style:italic',
      (f.u || f.s) && `text-decoration:${[f.u && 'underline', f.s && 'line-through'].filter(Boolean).join(' ')}`,
      typeof f.u === 'string' && f.u.startsWith('double') && 'text-decoration-style:double',
      // Only checked colours / fonts go into the style (a cell's formatting comes from files and pastes).
      safeColor(cf?.color || f.color) && `color:${safeColor(cf?.color || f.color)}`, safeColor(cf?.fill || f.fill) && `background:${safeColor(cf?.fill || f.fill)}`,
      Number.isFinite(f.size) && `font-size:${f.size}pt`, f.font && !/['"\\;<>{}()]/.test(f.font) && `font-family:'${f.font}'`, f.wrap ? 'white-space:pre-wrap' : 'white-space:nowrap',
      `vertical-align:${f.va === 'top' ? 'top' : f.va === 'middle' ? 'middle' : 'bottom'}`,
      ...['t', 'r', 'b', 'l'].map((k) => f.bd?.[k] && `border-${{ t: 'top', r: 'right', b: 'bottom', l: 'left' }[k]}:${f.bd[k] === 'thick' ? 2 : 1}px ${f.bd[k] === 'double' ? 'double' : f.bd[k] === 'dashed' ? 'dashed' : f.bd[k] === 'dotted' ? 'dotted' : 'solid'} #000`),
    ].filter(Boolean).join(';');
    return `<td${m ? ` rowspan="${m.r2 - m.r1 + 1}" colspan="${m.c2 - m.c1 + 1}"` : ''} style="${css}">${escHtml(d.prefix ? `${d.prefix} ${d.text}` : d.text)}</td>`;
  };
  const rowHtml = (r, c1, c2, brk) => {
    if (s.hiddenRows.includes(r)) return '';
    let tr = `<tr style="height:${s.rowH[r] || DEFAULT_ROW_H}px${brk ? ';break-before:page' : ''}">`;
    if (ps.headings) tr += `<th class="rh">${r + 1}</th>`;
    for (let c = c1; c <= c2; c++) if (!s.hiddenCols.includes(c)) tr += cellHtml(r, c);
    return `${tr}</tr>`;
  };
  let html = '';
  colGroups.forEach(([c1, c2], gi) => {
    // Print Titles go in <thead>, which browsers repeat at the top of every printed page.
    let head = '';
    if (ps.headings) head += `<tr><th class="ch"></th>${Array.from({ length: c2 - c1 + 1 }, (_, i) => c1 + i).filter((c) => !s.hiddenCols.includes(c)).map((c) => `<th class="ch">${colName(c)}</th>`).join('')}</tr>`;
    if (titles) for (let r = titles.r1; r <= titles.r2; r++) head += rowHtml(r, c1, c2, false);
    let body = '';
    for (let r = area.r1; r <= area.r2; r++) {
      if (titles && r >= titles.r1 && r <= titles.r2) continue;
      body += rowHtml(r, c1, c2, rowBreaks.has(r) && r > area.r1);
    }
    html += `<table${gi ? ' style="break-before:page"' : ''}>${head ? `<thead>${head}</thead>` : ''}<tbody>${body}</tbody></table>`;
  });
  // Insert → Header & Footer: printed above and below the sheet.
  if (s.print?.header) html = `<div class="hf">${escHtml(s.print.header)}</div>${html}`;
  if (s.print?.footer) html += `<div class="hf foot">${escHtml(s.print.footer)}</div>`;
  const frame = document.createElement('iframe');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;';
  document.body.appendChild(frame);
  const d = frame.contentDocument;
  const pageCss = `@page{size:${ps.pageW}in ${ps.pageH}in;margin:${ps.m.t}in ${ps.m.r}in ${ps.m.b}in ${ps.m.l}in}`;
  const grid = ps.gridlines ? 'outline:0.5px solid #c8c8c8;' : '';
  d.open();
  d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escHtml(title)}</title><style>${pageCss}body{margin:0;font:${DEFAULT_SIZE}pt '${font}',Calibri,Arial,sans-serif;color:#000}.hf{text-align:center;font-size:9pt;color:#444;margin:0 0 10px}.hf.foot{margin:10px 0 0}table{border-collapse:collapse;table-layout:fixed}td{padding:1px 4px;overflow:hidden;${grid}}th{font-weight:normal;font-size:9pt;color:#444;background:#f2f2f2;outline:0.5px solid #c8c8c8}th.rh{width:32px;text-align:center}th.ch{text-align:center;height:18px}thead{display:table-header-group}</style></head><body>${html}</body></html>`);
  d.close();
  // Scale to Fit: shrink to the given number of pages wide / tall, else use the scale percentage.
  let zoom = ps.scale / 100;
  if (ps.fitW || ps.fitH) {
    const tables = [...d.querySelectorAll('table')];
    const w = Math.max(...tables.map((t) => t.offsetWidth), 1);
    const h = tables.reduce((a, t) => a + t.offsetHeight, 0) || 1;
    zoom = Math.min(1, ps.fitW ? (ps.areaW * ps.fitW) / w : 1, ps.fitH ? (ps.areaH * ps.fitH) / h : 1);
  }
  if (zoom !== 1) d.body.style.zoom = String(zoom);
  const done = () => setTimeout(() => frame.remove(), 1000);
  frame.contentWindow.addEventListener('afterprint', done);
  setTimeout(() => { frame.contentWindow.focus(); frame.contentWindow.print(); setTimeout(done, 60000); }, 150);
}

/**
 * Pieces of the spreadsheet editor's commands that don't need the screen: Find & Replace on what the formula bar
 * shows, Remove Duplicates as rows taken out, the clipboard's copy of cells with their formulas, and where Freeze
 * Panes may go. No browser APIs, so they can be tested on their own.
 */
import { permuteRows } from './structure.js';
import { setRaw, key } from './workbook.js';

/**
 * setRaw, except that clearing a cell tidies only its own row and the empty rows at the end: setRaw goes through
 * every row of the sheet for each cell cleared, which on a big sheet makes clearing slow (and, while a change is
 * tracked for undo, copies every row).
 */
export function setCellRaw(s, r, c, raw) {
  if (raw !== '') { setRaw(s, r, c, raw); return; }
  const row = s.data[r];
  if (!row?.[c]) return;
  if (s.xv?.[key(r, c)] !== undefined) { const xv = { ...s.xv }; delete xv[key(r, c)]; s.xv = xv; } // Excel's saved result no longer applies
  row[c] = '';
  while (row.length && row[row.length - 1] === '') row.pop();
  const d = s.data;
  while (d.length && !d[d.length - 1]?.length) d.pop();
}

/* ---------------- Find & Replace ---------------- */

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Does `text` match the search (`find.text`, Match case, Match entire cell contents)? */
export function textMatches(text, find) {
  if (!find?.text) return false;
  const t = find.matchCase ? text : text.toLowerCase();
  const n = find.matchCase ? find.text : find.text.toLowerCase();
  return find.whole ? t === n : t.includes(n);
}
/**
 * The text after replacing (`find.repl`) what matches in `text` — what the formula bar shows (a date as 1/5/2024,
 * a formula as its formula), as Excel's Replace does. null when nothing would change.
 */
export function replaceText(text, find) {
  if (!textMatches(text, find)) return null;
  const out = find.whole ? find.repl : text.replace(new RegExp(escRe(find.text), find.matchCase ? 'g' : 'gi'), () => find.repl);
  return out === text ? null : out;
}

/* ---------------- Remove Duplicates ---------------- */

/** Maps that hold something per cell and go with it (as in a sort). */
const CELL_STUFF = ['fmt', 'notes', 'comments', 'links', 'sparks', 'notesShown', 'xv'];

/**
 * Remove the rows start … g.r2 of columns g.c1 … g.c2 whose key (`keyOf(r)`) an earlier row had, as Excel does:
 * the rows kept move up in order (their formulas, formatting, notes, comments and links with them, relative
 * references following their row, as a sort moves them) and the cells left at the bottom are emptied. Cells
 * outside the columns stay. `permute` reorders the rows (permuteRows; the editor's records the move for co-editing).
 * Returns { removed, kept }.
 */
export function removeDuplicateRows(sh, g, start, keyOf, permute = permuteRows) {
  const seen = new Set(); const keep = []; const drop = [];
  for (let r = start; r <= g.r2; r++) {
    const k = keyOf(r);
    if (seen.has(k)) drop.push(r); else { seen.add(k); keep.push(r); }
  }
  if (!drop.length) return { removed: 0, kept: keep.length };
  permute(sh, start, g.c1, g.c2, [...keep, ...drop]);
  for (let r = start + keep.length; r <= g.r2; r++) {
    for (let c = g.c1; c <= g.c2; c++) {
      setCellRaw(sh, r, c, '');
      for (const f of CELL_STUFF) if (sh[f]?.[key(r, c)] !== undefined) delete sh[f][key(r, c)];
    }
  }
  return { removed: drop.length, kept: keep.length };
}

/* ---------------- Clipboard ---------------- */

/** How many cells a copy carries with their formulas and formatting (beyond that, only the text). */
export const CLIP_MAX_CELLS = 100000;
const ATTR = 'data-wd-cells';
const unescHtml = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * A copied cell as clipboard text: what it shows, except that a number in the General format goes with all its
 * digits (to 15, as Excel keeps them) rather than as rounded to fit the column (1234.567 not 1234.57,
 * 100000000001 not 1E+11).
 */
export function clipText(value, f, shown) {
  if (typeof value !== 'number' || !Number.isFinite(value) || (f?.nf && f.nf !== 'general') || f?.dp != null) return shown;
  return String(Number(value.toPrecision(15)));
}
/**
 * The attribute for the clipboard's HTML table that carries the cells themselves (formulas, values as stored,
 * formatting) so pasting into this or another workbook, tab or session pastes them, not just their text.
 * `from`: where the block was copied from (formulas' relative references follow the paste); `fromRows`: the row
 * each block row came from when rows were left out. '' for blocks too big to carry.
 */
export function clipAttr(block, from, fromRows = null) {
  if (!block.length || block.length * (block[0]?.length || 0) > CLIP_MAX_CELLS) return '';
  const cells = block.map((row) => row.map((x) => (x.fmt ? { raw: x.raw, fmt: x.fmt } : { raw: x.raw })));
  return ` ${ATTR}="${escAttr(JSON.stringify({ v: 1, from, ...(fromRows ? { fromRows } : {}), cells }))}"`;
}
/** The cells a clipboard's HTML carries (see clipAttr), or null (text from elsewhere: Excel, Sheets, a page). */
export function readClip(html) {
  if (!html || !html.includes(ATTR)) return null;
  const m = new RegExp(`${ATTR}="([^"]*)"`).exec(html);
  if (!m) return null;
  try {
    const p = JSON.parse(unescHtml(m[1]));
    if (p?.v !== 1 || !Array.isArray(p.cells) || !p.cells.length) return null;
    const ok = p.cells.every((row) => Array.isArray(row) && row.every((x) => x && typeof x.raw === 'string' && (x.fmt == null || typeof x.fmt === 'object')));
    if (!ok) return null;
    const from = p.from && Number.isInteger(p.from.r) && Number.isInteger(p.from.c) ? { r: p.from.r, c: p.from.c } : null;
    const fromRows = Array.isArray(p.fromRows) && p.fromRows.length === p.cells.length && p.fromRows.every(Number.isInteger) ? p.fromRows : null;
    return { cells: p.cells.map((row) => row.map((x) => ({ raw: x.raw, fmt: x.fmt || null }))), from, fromRows };
  } catch {
    return null;
  }
}

/* ---------------- Freeze Panes ---------------- */

/**
 * Freeze Panes at row r / column c, kept so the frozen part leaves room to scroll: at most `paneH` - `minH` high
 * and `paneW` - `minW` wide (rowTop / colLeft: where each row / column starts). Returns { r, c }.
 */
export function clampFreeze(r, c, rowTop, colLeft, paneH, paneW, minH, minW) {
  let fr = Math.max(0, r); let fc = Math.max(0, c);
  while (fr > 0 && (rowTop[fr] ?? 0) > paneH - minH) fr--;
  while (fc > 0 && (colLeft[fc] ?? 0) > paneW - minW) fc--;
  return { r: fr, c: fc };
}

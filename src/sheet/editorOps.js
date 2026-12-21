/**
 * Pieces of the spreadsheet editor's commands that don't need the screen: Find & Replace on what the formula bar
 * shows, Remove Duplicates as rows taken out, the clipboard's copy of cells with their formulas, and where Freeze
 * Panes may go. No browser APIs, so they can be tested on their own.
 */
import { permuteRows } from './structure.js';
import { setRaw, dropArray, key, textOf, effFmt, usedRange, shownRange, isShownCell } from './workbook.js';
import { NUMBER_FORMATS, clampDp, safeColor, editText, parseInput } from './format.js';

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
  dropArray(s, r, c);
  row[c] = '';
  while (row.length && row[row.length - 1] === '') row.pop();
  const d = s.data;
  while (d.length && !d[d.length - 1]?.length) d.pop();
}

/* ---------------- Find & Replace ---------------- */

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * The search text as a regular expression, with Excel's wildcards: * any run of characters, ? any one character,
 * and ~ before *, ? or ~ for that character itself (~* finds an asterisk). `whole`: the entire text must match.
 */
export function findPattern(text, { matchCase = false, whole = false, global = false } = {}) {
  let src = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '~' && i + 1 < text.length && '*?~'.includes(text[i + 1])) { src += escRe(text[++i]); continue; }
    src += ch === '*' ? '[\\s\\S]*' : ch === '?' ? '[\\s\\S]' : escRe(ch);
  }
  return new RegExp(whole ? `^(?:${src})$` : src, `${matchCase ? '' : 'i'}${global ? 'g' : ''}`);
}
const lastPattern = { k: null, re: null };
/** Does `text` match the search (`find.text`, Match case, Match entire cell contents; * ? ~ as in Excel)? */
export function textMatches(text, find) {
  if (!find?.text) return false;
  // (Built once per search, not once per cell: Find goes through every cell of the sheet.)
  const k = `${find.matchCase ? 1 : 0}${find.whole ? 1 : 0}${find.text}`;
  if (lastPattern.k !== k) { lastPattern.k = k; lastPattern.re = findPattern(find.text, find); }
  return lastPattern.re.test(text);
}
/**
 * The cells of sheet si that match the search, in row order ([{ r, c }], at most `max`). Find looks at what cells
 * show — results spilled into empty cells (=SEQUENCE(3,2)) included; Replace (`find.replace`, as in Excel) at what
 * the formula bar shows — the formula, a date as typed (1/5/2024, not its serial number) — since that's what it
 * changes, so a spilled result (nothing typed there) isn't a match for it.
 */
export function findCells(engine, s, si, find, max = 10000) {
  const out = [];
  const spilled = !find.replace && engine.hasSpills(si);
  const shown = spilled ? shownRange(engine, s, si) : usedRange(s);
  for (let r = 0; r < shown.rows; r++) {
    const row = s.data[r] || [];
    for (let c = 0; c < (spilled ? shown.cols : row.length); c++) {
      let text;
      if ((row[c] ?? '') === '') {
        if (!spilled || !isShownCell(engine, s, si, r, c)) continue;
        text = textOf(engine, s, si, r, c);
      } else {
        const bar = find.replace && !(s.protect && effFmt(s, r, c).hideFx); // (a hidden formula stays hidden)
        text = bar ? editText(row[c], effFmt(s, r, c)) : textOf(engine, s, si, r, c);
      }
      if (textMatches(text, find)) out.push({ r, c });
      if (out.length >= max) return out;
    }
  }
  return out;
}
/**
 * The text after replacing (`find.repl`) what matches in `text` — what the formula bar shows (a date as 1/5/2024,
 * a formula as its formula), as Excel's Replace does. null when nothing would change.
 */
export function replaceText(text, find) {
  if (!textMatches(text, find)) return null;
  // (A pattern that can match nothing, like "*", replaces what it matched, not also the empty end of the text.)
  let end = -1;
  const out = find.whole ? find.repl : text.replace(findPattern(find.text, { matchCase: find.matchCase, global: true }), (m, at) => {
    if (m === '' && at === end) return '';
    end = at + m.length;
    return find.repl;
  });
  return out === text ? null : out;
}

/* ---------------- Typing ---------------- */

/** What Ctrl+; (today's date) and Ctrl+Shift+; (`time`: the time) type into a cell: 12/15/2026, 3:07 PM. */
export function stampText(time, now = new Date()) {
  if (!time) return `${now.getMonth() + 1}/${now.getDate()}/${now.getFullYear()}`;
  const h = now.getHours();
  return `${((h + 11) % 12) + 1}:${String(now.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}
/** Does entering `text` turn on Wrap Text (format `fmt`)? Yes for text with a line break (Alt+Enter), as in Excel. */
export const wrapsEntry = (text, fmt = {}) => { const t = String(text ?? ''); return t.includes('\n') && t.trim()[0] !== '=' && !fmt.wrap; };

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
/** Longest text a pasted cell may hold (Excel's limit). */
const MAX_RAW = 32767;
const NFS = new Set(NUMBER_FORMATS.map((x) => x.key));
const FMT_FLAGS = ['b', 'i', 'u', 's', 'q', 'wrap', 'sep', 'unlocked', 'hideFx'];
const word = (v) => typeof v === 'string' && /^[a-z]{1,20}$/i.test(v);
const within = (v, lo, hi) => typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
/**
 * A pasted cell's formatting with only what a cell's formatting can hold (see Fmt in workbook.js): known keys,
 * values of the right kind, decimals 0–15, colours that are #hex / rgb() / a name. The clipboard can come from
 * anywhere, and what is pasted is seen by everyone the workbook is shared with. null when nothing is left.
 */
export function cleanFmt(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
  const out = {};
  for (const k of FMT_FLAGS) if (typeof f[k] === 'boolean') out[k] = f[k];
  if (NFS.has(f.nf)) out.nf = f.nf;
  if (within(f.dp, -Infinity, Infinity)) out.dp = clampDp(f.dp);
  if (typeof f.code === 'string' && f.code.length <= 255) out.code = f.code;
  if (typeof f.sym === 'string' && f.sym.length <= 8) out.sym = f.sym;
  for (const k of ['color', 'fill']) { const c = safeColor(f[k]); if (c) out[k] = c; }
  if (typeof f.font === 'string' && f.font.length <= 64 && !/['"\\;:<>{}()]/.test(f.font)) out.font = f.font;
  if (within(f.size, 1, 409)) out.size = f.size;
  if (word(f.ha)) out.ha = f.ha;
  if (word(f.va)) out.va = f.va;
  if (within(f.indent, 0, 250)) out.indent = Math.trunc(f.indent);
  if (within(f.rot, -90, 90)) out.rot = f.rot;
  if (f.bd && typeof f.bd === 'object') {
    const bd = {};
    for (const k of ['t', 'r', 'b', 'l']) if (word(f.bd[k])) bd[k] = f.bd[k];
    if (Object.keys(bd).length) out.bd = bd;
  }
  return Object.keys(out).length ? out : null;
}
/** The cells a clipboard's HTML carries (see clipAttr), or null (text from elsewhere: Excel, Sheets, a page). */
export function readClip(html) {
  if (!html || !html.includes(ATTR)) return null;
  // Only from a <table>'s own attribute (clipAttr puts it there), not from text that happens to look like one.
  const m = new RegExp(`<table\\b[^>]*?\\s${ATTR}="([^"<>]*)"`, 'i').exec(html);
  if (!m) return null;
  try {
    const p = JSON.parse(unescHtml(m[1]));
    if (p?.v !== 1 || !Array.isArray(p.cells) || !p.cells.length) return null;
    const ok = p.cells.every((row) => Array.isArray(row) && row.every((x) => x && typeof x.raw === 'string' && x.raw.length <= MAX_RAW && (x.fmt == null || typeof x.fmt === 'object')));
    if (!ok) return null;
    const from = p.from && Number.isInteger(p.from.r) && Number.isInteger(p.from.c) ? { r: p.from.r, c: p.from.c } : null;
    const fromRows = Array.isArray(p.fromRows) && p.fromRows.length === p.cells.length && p.fromRows.every(Number.isInteger) ? p.fromRows : null;
    return { cells: p.cells.map((row) => row.map((x) => ({ raw: x.raw, fmt: cleanFmt(x.fmt) }))), from, fromRows };
  } catch {
    return null;
  }
}

/* ---------------- Pasting from Excel (and other spreadsheets) ---------------- */

const decodeEntities = (s) => s
  .replace(/&nbsp;/gi, ' ')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([\da-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
const squash = (s) => String(s).replace(/\s+/g, ' ').trim();
const attrOf = (attrs, name) => {
  const m = new RegExp(`(?:^|\\s)${name}(?:\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+)))?(?=\\s|$)`, 'i').exec(attrs);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};
// mso-number-format:"\@" (or \@, '\@', "@"): Excel's Text format.
const TEXT_FMT = /mso-number-format\s*:\s*["']?\\?@["']?\s*(?:;|$)/i;

/**
 * What Excel's clipboard HTML says about each copied cell, by row and column as in its text/plain copy:
 * { text: true } for a cell formatted as Text (mso-number-format "\@"), { num: "1234.5678" } for a number with its
 * full value (x:num; the plain text has only the digits shown), with `shown` the cell's text to check against.
 * null when the HTML isn't a table of cells (an empty or other clipboard).
 */
export function excelClipHints(html) {
  if (!html || !/<td\b/i.test(html)) return null;
  const classes = {};
  for (const st of html.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi) || []) {
    for (const m of st.matchAll(/(?:^|[\s,}])(?:td)?\.([\w-]+)\s*\{([^}]*)\}/g)) classes[m[1]] = (classes[m[1]] || '') + m[2];
  }
  const table = /<table\b[\s\S]*?<\/table>/i.exec(html)?.[0] || html;
  const rows = [];
  for (const tr of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const row = [];
    for (const td of tr[1].matchAll(/<t[dh]\b([^>]*)>([\s\S]*?)<\/t[dh]>/gi)) {
      const attrs = td[1].replace(/\r?\n/g, ' ');
      const css = `${(attrOf(attrs, 'class') || '').split(/\s+/).map((c) => classes[c] || '').join(';')};${attrOf(attrs, 'style') || ''}`;
      const shown = squash(decodeEntities(td[2].replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")).replace(/&amp;/g, '&'));
      const num = attrOf(attrs, 'x:num');
      const hint = { shown };
      if (TEXT_FMT.test(css.replace(/\s+/g, ' ')) || attrOf(attrs, 'x:str') != null) hint.text = true;
      else if (num && Number.isFinite(Number(num))) hint.num = num;
      row.push(hint);
      for (let i = 1; i < (Number(attrOf(attrs, 'colspan')) || 1); i++) row.push(null);
    }
    rows.push(row);
  }
  return rows.length ? rows : null;
}

/**
 * What a pasted cell stores ({ raw, fmt }), or null to read it as if typed. Excel's own clipboard (see
 * excelClipHints) keeps Text cells as text ("00123" stays 00123) and numbers at their full value (1,234.57 shown,
 * 1234.5678 kept). Without that, as Excel does when it reads text, digits a number would change stay text:
 * leading zeros (00123) and more than the 15 digits a number keeps (a 19-digit card number).
 */
export function pasteValue(text, hint) {
  const s = String(text ?? '');
  if (s === '') return null;
  const same = hint && squash(hint.shown) === squash(s);
  if (same && hint.text) return { raw: s, fmt: { nf: 'text' } };
  if (same && hint.num != null) {
    const typed = parseInput(s);
    if (typed.raw !== '' && Number.isFinite(Number(typed.raw)) && typed.raw[0] !== '=') return { raw: String(Number(hint.num)), ...(typed.fmt ? { fmt: typed.fmt } : {}) };
    return null;
  }
  const t = s.trim();
  if (/^[-+]?0\d+$/.test(t)) return { raw: s, fmt: { nf: 'text' } };
  if (/^[-+]?[\d,.]+$/.test(t) && t.replace(/\D/g, '').replace(/^0+/, '').length > 15) return { raw: s, fmt: { nf: 'text' } };
  return null;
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

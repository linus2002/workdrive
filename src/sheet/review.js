// Review tab logic: sheet / workbook protection, change tracking (Show Changes), Workbook Statistics,
// Check Accessibility, Check Performance, comment / note navigation and the spelling checker.
//
// Sheet additions:  comments: { "r,c": { id, resolved, thread: [{ id, author, text, at }] } }
//                   notesShown: { "r,c": true }            Review → Notes → Show/Hide Note
//                   protect: { hash, allow: { ... } }       Review → Protect Sheet (hash: hashed password or null)
//                   editRanges: [{ id, title, range, hash }] Review → Allow Edit Ranges
//                   Fmt.unlocked (Format Cells → Protection → Locked unticked), Fmt.hideFx (formula hidden while protected)
// Book additions:   protect: { structure: true, hash }     Review → Protect Workbook
//                   changes: [{ id, at, author, sheet, r, c, old, new } | { ..., range, count }]

import { key, effFmt } from './workbook';
import { cellName } from './formula';
import { t } from '../i18n/core';

/* ---------------- Protection ---------------- */

/** Protect Sheet options, in Excel's order. `def` is the box's starting state. */
export const PROTECT_OPTIONS = [
  ['selectLocked', 'Select locked cells', true], ['selectUnlocked', 'Select unlocked cells', true],
  ['formatCells', 'Format cells', false], ['formatColumns', 'Format columns', false], ['formatRows', 'Format rows', false],
  ['insertColumns', 'Insert columns', false], ['insertRows', 'Insert rows', false], ['insertHyperlinks', 'Insert hyperlinks', false],
  ['deleteColumns', 'Delete columns', false], ['deleteRows', 'Delete rows', false], ['sort', 'Sort', false],
  ['autoFilter', 'Use AutoFilter', false], ['pivot', 'Use PivotTable & PivotChart', false], ['editObjects', 'Edit objects', false],
];
export const defaultAllow = () => Object.fromEntries(PROTECT_OPTIONS.map(([k, , d]) => [k, d]));

export const isLocked = (s, r, c) => !effFmt(s, r, c).unlocked;
export const inRange = (g, r, c) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;
/** The Allow Edit Ranges range holding a cell, if any. */
export const editRangeAt = (s, r, c) => (s.editRanges || []).find((x) => inRange(x.range, r, c)) || null;
/** Can the cell be changed on a protected sheet? (`open` holds the ids of ranges unlocked this session) */
export function cellEditable(s, r, c, open = new Set()) {
  if (!s.protect) return true;
  if (!isLocked(s, r, c)) return true;
  const er = editRangeAt(s, r, c);
  return !!er && (!er.hash || open.has(er.id));
}
const same = (a, b) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
// Sheet settings anyone can change on a protected sheet (view and page settings).
const FREE = new Set(['name', 'freeze', 'grid', 'print']);
const OBJECT_KEYS = new Set(['objects', 'ink', 'sparks', 'notes', 'comments', 'notesShown']);

/**
 * Would going from `before` to `after` break workbook or sheet protection? Returns null when allowed, otherwise
 * 'structure' (Protect Workbook) or 'sheet'. `canEdit(sheet, r, c)` says whether a cell may change.
 */
export function protectionViolation(before, after, canEdit = (s, r, c) => cellEditable(s, r, c)) {
  if (before.protect?.structure && before.sheets.map((x) => x.name).join('\u0001') !== after.sheets.map((x) => x.name).join('\u0001')) return 'structure';
  if (!same(before.protect, after.protect)) return 'structure';
  for (let i = 0; i < before.sheets.length; i++) {
    const sb = before.sheets[i];
    if (!sb.protect) continue;
    const sa = after.sheets.find((x) => x.name === sb.name) || (after.sheets.length === before.sheets.length ? after.sheets[i] : null);
    if (!sa) continue; // deleted (allowed unless the workbook structure is protected)
    const allow = sb.protect.allow || {};
    if (!same(sb.protect, sa.protect)) return 'sheet';
    const changed = new Set();
    const rows = Math.max(sb.data.length, sa.data.length);
    for (let r = 0; r < rows; r++) {
      const ra = sa.data[r] || []; const rb = sb.data[r] || [];
      if (ra === rb) continue;
      const n = Math.max(ra.length, rb.length);
      for (let c = 0; c < n; c++) {
        if ((ra[c] ?? '') === (rb[c] ?? '')) continue;
        if (!canEdit(sb, r, c)) return 'sheet';
        changed.add(key(r, c));
      }
    }
    for (const k of new Set([...Object.keys(sb), ...Object.keys(sa)])) {
      if (k === 'data' || FREE.has(k) || same(sb[k], sa[k])) continue;
      if (k === 'fmt') {
        for (const ck of new Set([...Object.keys(sb.fmt || {}), ...Object.keys(sa.fmt || {})])) {
          const x = sb.fmt?.[ck]; const y = sa.fmt?.[ck];
          if (same(x, y)) continue;
          if (x?.unlocked !== y?.unlocked || x?.hideFx !== y?.hideFx) return 'sheet';
          // Typing "12%" into an unlocked cell formats it; other formatting needs "Format cells".
          if (!allow.formatCells && !changed.has(ck)) return 'sheet';
        }
        continue;
      }
      if (k === 'colW' || k === 'colFmt' || k === 'hiddenCols') { if (allow.formatColumns) continue; return 'sheet'; }
      if (k === 'rowH' || k === 'rowFmt' || k === 'hiddenRows') { if (allow.formatRows) continue; return 'sheet'; }
      if (k === 'links') {
        if (!allow.insertHyperlinks) return 'sheet';
        for (const ck of new Set([...Object.keys(sb.links || {}), ...Object.keys(sa.links || {})])) {
          if (sb.links?.[ck] === sa.links?.[ck]) continue;
          const [r, c] = ck.split(',').map(Number);
          if (!canEdit(sb, r, c)) return 'sheet';
        }
        continue;
      }
      if (k === 'filter') {
        const x = sb.filter; const y = sa.filter;
        if (allow.autoFilter && x && y && x.r1 === y.r1 && x.c1 === y.c1 && x.r2 === y.r2 && x.c2 === y.c2) continue;
        return 'sheet';
      }
      if (OBJECT_KEYS.has(k)) { if (allow.editObjects) continue; return 'sheet'; }
      return 'sheet';
    }
  }
  return null;
}

/* ---------------- Show Changes ---------------- */

/** Copy of each sheet's typed contents, taken before a change (rows are copied, not deep-cloned). */
export const dataSnapshot = (book) => book.sheets.map((s) => ({ name: s.name, data: s.data.map((r) => r.slice()) }));

/** Cells whose contents changed between a snapshot and the workbook now, grouped by sheet. */
export function cellChanges(snap, book) {
  const out = [];
  for (const sa of book.sheets) {
    const sb = snap.find((x) => x.name === sa.name);
    if (!sb) continue;
    const cells = [];
    const rows = Math.max(sb.data.length, sa.data.length);
    for (let r = 0; r < rows; r++) {
      const ra = sa.data[r] || []; const rb = sb.data[r] || [];
      const n = Math.max(ra.length, rb.length);
      for (let c = 0; c < n; c++) {
        const o = rb[c] ?? ''; const v = ra[c] ?? '';
        if (o !== v) cells.push({ r, c, old: o, new: v });
      }
    }
    if (cells.length) out.push({ sheet: sa.name, cells });
  }
  return out;
}

let seq = 0;
const cid = () => `ch${Date.now().toString(36)}${(seq++).toString(36)}`;
export const MAX_CHANGES = 300;

/** Add the changes to book.changes (one entry per cell, or one per sheet for big edits like paste or sort). */
export function recordChanges(book, groups, author, at = Date.now()) {
  if (!groups.length) return;
  const list = book.changes ? [...book.changes] : [];
  for (const g of groups) {
    if (g.cells.length <= 20) {
      for (const x of g.cells) list.push({ id: cid(), at, author, sheet: g.sheet, r: x.r, c: x.c, old: x.old, new: x.new });
    } else {
      // (a loop, not Math.min(...cells): spreading a big edit into arguments overflows the stack)
      let r1 = Infinity; let r2 = -Infinity; let c1 = Infinity; let c2 = -Infinity;
      for (const x of g.cells) { if (x.r < r1) r1 = x.r; if (x.r > r2) r2 = x.r; if (x.c < c1) c1 = x.c; if (x.c > c2) c2 = x.c; }
      list.push({ id: cid(), at, author, sheet: g.sheet, range: { r1, c1, r2, c2 }, count: g.cells.length });
    }
  }
  book.changes = list.slice(-MAX_CHANGES);
}

/** One line describing a change: "Changed B3 from 12 to 15". */
export function describeChange(x) {
  const short = (s) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
  if (x.range) return t('{n, plural, one {Edited # cell in {range}} other {Edited # cells in {range}}}', { n: x.count, range: `${cellName(x.range.r1, x.range.c1)}:${cellName(x.range.r2, x.range.c2)}` });
  const at = cellName(x.r, x.c);
  if (x.old === '') return t('Entered “{value}” in {cell}', { value: short(x.new), cell: at });
  if (x.new === '') return t('Cleared {cell} (was “{value}”)', { cell: at, value: short(x.old) });
  return t('Changed {cell} from “{old}” to “{new}”', { cell: at, old: short(x.old), new: short(x.new) });
}

/* ---------------- Comments and notes ---------------- */

export const commentCount = (s) => Object.keys(s.comments || {}).length;
/** Cells (sorted by row, then column) that have something stored under `field` ("comments" or "notes"). */
export function annotatedCells(s, field) {
  return Object.keys(s[field] || {}).map((k) => { const [r, c] = k.split(',').map(Number); return { r, c }; })
    .sort((a, b) => a.r - b.r || a.c - b.c);
}
/** The next (dir 1) or previous (dir -1) annotated cell after r,c, wrapping around. */
export function stepAnnotated(list, r, c, dir) {
  if (!list.length) return null;
  const after = (x) => x.r > r || (x.r === r && x.c > c);
  const before = (x) => x.r < r || (x.r === r && x.c < c);
  if (dir > 0) return list.find(after) || list[0];
  return [...list].reverse().find(before) || list[list.length - 1];
}
let cseq = 0;
export const commentId = () => `cm${Date.now().toString(36)}${(cseq++).toString(36)}`;
/** Notes → Convert to Comments: every note becomes the first post of a comment thread (cells with a comment keep it). */
export function notesToComments(s, author, at = Date.now()) {
  if (!s.comments) s.comments = {};
  let n = 0;
  const left = {};
  for (const [k, text] of Object.entries(s.notes || {})) {
    if (s.comments[k]) { left[k] = text; continue; }
    s.comments[k] = { id: commentId(), thread: [{ id: commentId(), author, text, at }] };
    n++;
  }
  s.notes = left;
  s.notesShown = Object.fromEntries(Object.keys(s.notesShown || {}).filter((k) => left[k]).map((k) => [k, true]));
  return n;
}

/* ---------------- Workbook Statistics ---------------- */

function sheetStats(s) {
  let cells = 0; let formulas = 0; let lastR = -1; let lastC = -1;
  s.data.forEach((row, r) => row.forEach((v, c) => {
    if (v === '' || v == null) return;
    cells++;
    if (v[0] === '=') formulas++;
    if (r > lastR) lastR = r;
    if (c > lastC) lastC = c;
  }));
  const objs = s.objects || [];
  return {
    end: lastR < 0 ? 'A1' : cellName(lastR, lastC),
    cells, formulas,
    tables: s.filter ? 1 : 0,
    charts: objs.filter((o) => o.type === 'chart').length,
    images: objs.filter((o) => o.type === 'image').length,
    objects: objs.filter((o) => o.type !== 'chart' && o.type !== 'image').length,
    comments: commentCount(s),
    notes: Object.keys(s.notes || {}).length,
  };
}
/** Review → Workbook Statistics: { sheet: {...}, book: {...} }. */
export function workbookStats(book, si) {
  const all = book.sheets.map(sheetStats);
  const sum = (k) => all.reduce((n, x) => n + x[k], 0);
  return {
    sheet: all[si],
    book: {
      sheets: book.sheets.length, cells: sum('cells'), formulas: sum('formulas'), tables: sum('tables'), charts: sum('charts'),
      images: sum('images'), objects: sum('objects'), comments: sum('comments'), notes: sum('notes'),
      names: Object.keys(book.names || {}).length, connections: (book.queries || []).length,
    },
  };
}

/* ---------------- Check Performance ---------------- */

/** Formatted cells past the last row / column holding data (they make files bigger and slower). */
export function emptyFormatted(s) {
  let rows = 0; let cols = 0;
  s.data.forEach((row, r) => { for (let c = row.length - 1; c >= 0; c--) if (row[c] !== '' && row[c] != null) { rows = Math.max(rows, r + 1); cols = Math.max(cols, c + 1); break; } });
  const keys = Object.keys(s.fmt || {}).filter((k) => { const [r, c] = k.split(',').map(Number); return r >= rows || c >= cols; });
  return { keys, rows, cols };
}
export function performanceIssues(book) {
  return book.sheets.map((s, si) => ({ si, name: s.name, count: emptyFormatted(s).keys.length })).filter((x) => x.count > 0);
}
/** Remove that formatting from one sheet; returns how many cells were cleaned. */
export function cleanEmptyFormatted(s) {
  const { keys } = emptyFormatted(s);
  for (const k of keys) delete s.fmt[k];
  return keys.length;
}

/* ---------------- Check Accessibility ---------------- */

const hexRgb = (h) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(h || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const lum = ([r, g, b]) => {
  const ch = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
};
/** WCAG contrast ratio of two #RRGGBB colors (1–21). */
export function contrast(a, b) {
  const x = hexRgb(a); const y = hexRgb(b);
  if (!x || !y) return 21;
  const [hi, lo] = [lum(x), lum(y)].sort((p, q) => q - p);
  return (hi + 0.05) / (lo + 0.05);
}
const OBJ_NAMES = { chart: 'Chart', image: 'Picture', shape: 'Shape', icon: 'Icon', text: 'Text Box', wordart: 'WordArt' };
/**
 * Review → Check Accessibility. Each issue: { id, level: 'error' | 'warning' | 'tip', kind, si, sheet, label, r?, c?, objId?, why, fix }.
 */
export function accessibilityIssues(book) {
  const out = [];
  book.sheets.forEach((s, si) => {
    const base = { si, sheet: s.name };
    for (const o of s.objects || []) {
      if (o.hidden || o.decorative || String(o.alt || '').trim()) continue;
      if ((o.type === 'text' || o.type === 'wordart') && String(o.text || '').trim()) continue; // the text is read out
      out.push({ ...base, id: `alt:${si}:${o.id}`, level: 'error', kind: 'alt', objId: o.id, label: `${t(OBJ_NAMES[o.type] || 'Object')} (${s.name})`,
        why: 'People who use screen readers rely on alternative text to understand what charts, pictures and shapes show.', fix: 'Add a description, or mark it as decorative.' });
    }
    for (const m of s.merges || []) {
      out.push({ ...base, id: `merge:${si}:${m.r1},${m.c1}`, level: 'warning', kind: 'merge', r: m.r1, c: m.c1, range: m, label: `${cellName(m.r1, m.c1)}:${cellName(m.r2, m.c2)} (${s.name})`,
        why: 'Screen readers lose their place in merged cells, so tables are hard to follow.', fix: 'Unmerge the cells.' });
    }
    if (/^Sheet\d+$/i.test(s.name) && s.data.some((row) => row.some((v) => v !== ''))) {
      out.push({ ...base, id: `name:${si}`, level: 'tip', kind: 'name', label: s.name,
        why: 'A descriptive sheet name helps people find their way around the workbook.', fix: 'Rename the sheet.' });
    }
    for (const [ck, url] of Object.entries(s.links || {})) {
      const [r, c] = ck.split(',').map(Number);
      const txt = String(s.data[r]?.[c] ?? '').trim();
      if (txt && (txt === url || txt === url.replace(/^mailto:/i, '') || /^https?:\/\//i.test(txt))) {
        out.push({ ...base, id: `link:${si}:${ck}`, level: 'warning', kind: 'link', r, c, label: `${cellName(r, c)} (${s.name})`,
          why: 'Link text that is a web address doesn’t say where the link goes.', fix: 'Use meaningful link text.' });
      }
    }
    let low = 0;
    for (let r = 0; r < s.data.length && low < 200; r++) {
      const row = s.data[r];
      for (let c = 0; c < row.length && low < 200; c++) {
        if (row[c] === '' || row[c] == null) continue;
        const f = effFmt(s, r, c);
        if (!f.color && !f.fill) continue;
        if (contrast(f.color || '#000000', f.fill || '#FFFFFF') < 4.5) {
          low++;
          out.push({ ...base, id: `contrast:${si}:${r},${c}`, level: 'warning', kind: 'contrast', r, c, label: `${cellName(r, c)} (${s.name})`,
            why: 'Text without enough contrast with its background is hard to read.', fix: 'Use Automatic font color, or a darker text / lighter fill.' });
        }
      }
    }
  });
  return out;
}

/* ---------------- Spelling ---------------- */

// Words are runs of letters with inner apostrophes or hyphens; numbers, ALL-CAPS words, web / email addresses are skipped.
const WORD_RE = /[A-Za-zÀ-ɏ]+(?:['’][A-Za-z]+)*/g;
const SKIP_TOKEN_RE = /(?:https?:\/\/|www\.|\S+@\S+\.\S+)\S*/gi;

/** The words to check in a cell's text, with their positions: [{ word, start }]. */
export function wordsIn(text) {
  const t = String(text || '');
  const masked = t.replace(SKIP_TOKEN_RE, (m) => ' '.repeat(m.length));
  const out = [];
  let m;
  WORD_RE.lastIndex = 0;
  while ((m = WORD_RE.exec(masked))) {
    const w = m[0];
    const prev = masked[m.index - 1]; const next = masked[m.index + w.length];
    if (/\d/.test(prev || '') || /\d/.test(next || '')) continue; // part of "3rd", "A1b2"
    if (w.length < 2 || (w === w.toUpperCase() && w.length > 1)) continue; // acronyms
    out.push({ word: w, start: m.index });
  }
  return out;
}

/** Is `w` a word, given a set of lower-case dictionary words? Common endings and prefixes are understood. */
export function isKnown(w, dict) {
  const x = w.toLowerCase().replace(/’/g, "'");
  if (dict.has(x)) return true;
  const base = x.replace(/'s$|s'$/, '');
  if (base !== x && isKnown(base, dict)) return true;
  const tries = [];
  const add = (stem, ...ends) => { for (const e of ends) tries.push(stem + e); };
  const strip = (suf, ...ends) => { if (x.length > suf.length + 2 && x.endsWith(suf)) add(x.slice(0, -suf.length), ...ends); };
  strip('ies', 'y'); strip('es', '', 'e'); strip('s', '');
  strip('ied', 'y'); strip('ed', '', 'e'); strip('d', '');
  strip('ing', '', 'e'); strip('ings', '', 'e');
  strip('ier', 'y'); strip('iest', 'y'); strip('er', '', 'e'); strip('est', '', 'e'); strip('ers', '', 'e');
  strip('ily', 'y'); strip('ly', '', 'le'); strip('ally', '', 'al');
  strip('ness', '', 'y'); strip('iness', 'y'); strip('ment', '', 'e'); strip('ments', '', 'e');
  strip('ation', 'e', '', 'ate'); strip('ations', 'e', '', 'ate'); strip('ion', 'e', ''); strip('ions', 'e', '');
  strip('able', '', 'e'); strip('ible', '', 'e'); strip('ful', '', 'y'); strip('less', '');
  strip('ity', '', 'e'); strip('ise', '', 'e'); strip('ize', '', 'e'); strip('ized', '', 'e'); strip('ised', '', 'e');
  strip('al', '', 'e'); strip('ally', ''); strip('ic', '', 'y'); strip('ive', '', 'e');
  for (const t of tries) if (dict.has(t)) return true;
  // Doubled consonant: stopped → stop, running → run, bigger → big.
  const dbl = /([b-df-hj-np-tv-z])\1(?:ed|ing|er|est)$/.exec(x);
  if (dbl && dict.has(x.slice(0, dbl.index + 1))) return true;
  for (const p of ['un', 're', 'pre', 'non', 'co', 'sub', 'over', 'under', 'out', 'mis', 'dis', 'multi', 'self-', 'non-', 'co-', 're-']) {
    if (x.length > p.length + 3 && x.startsWith(p) && isKnown(x.slice(p.length), dict)) return true;
  }
  if (x.includes('-')) return x.split('-').every((part) => part && isKnown(part, dict));
  return false;
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
function edits1(w) {
  const out = new Set();
  for (let i = 0; i <= w.length; i++) {
    const a = w.slice(0, i); const b = w.slice(i);
    if (b) out.add(a + b.slice(1));
    if (b.length > 1) out.add(a + b[1] + b[0] + b.slice(2));
    for (const ch of LETTERS) { if (b) out.add(a + ch + b.slice(1)); out.add(a + ch + b); }
  }
  return out;
}
/** Match the capitalization of the word being replaced. */
export function matchCase(src, w) {
  if (src === src.toUpperCase()) return w.toUpperCase();
  if (src[0] === src[0].toUpperCase()) return w[0].toUpperCase() + w.slice(1);
  return w;
}
/** Up to `max` suggestions for a misspelled word; `rank` orders dictionary words (lower = more common). */
export function suggest(word, dict, rank = new Map(), max = 6) {
  const w = word.toLowerCase();
  const score = (x) => rank.get(x) ?? 1e6;
  const one = [...edits1(w)].filter((x) => dict.has(x));
  let list = one.sort((a, b) => score(a) - score(b));
  if (list.length < max && w.length < 16) {
    const two = new Set();
    for (const e of edits1(w)) for (const x of edits1(e)) if (dict.has(x) && !one.includes(x)) two.add(x);
    list = [...list, ...[...two].sort((a, b) => score(a) - score(b))];
  }
  return [...new Set(list)].slice(0, max).map((x) => matchCase(word, x));
}

/**
 * The next misspelling at or after cell (r, c) / character `from`, scanning text constants row by row inside `area`.
 * Returns { r, c, start, word } or null.
 */
export function nextMisspelling(s, area, at, known) {
  const { r1, c1, r2, c2 } = area;
  for (let r = Math.max(at.r, r1); r <= Math.min(r2, s.data.length - 1); r++) {
    const row = s.data[r] || [];
    for (let c = r === at.r ? Math.max(at.c, c1) : c1; c <= Math.min(c2, row.length - 1); c++) {
      const raw = row[c];
      if (!raw || raw[0] === '=' || !/[A-Za-z]/.test(raw) || !Number.isNaN(Number(raw))) continue;
      for (const x of wordsIn(raw)) {
        if (r === at.r && c === at.c && x.start < (at.from || 0)) continue;
        if (!known(x.word)) return { r, c, start: x.start, word: x.word };
      }
    }
  }
  return null;
}
/** Replace whole-word `from` with `to` in a text (Change All). */
export function replaceWord(text, from, to) {
  const esc = from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return String(text).replace(new RegExp(`(^|[^A-Za-zÀ-ɏ'’])${esc}(?=$|[^A-Za-zÀ-ɏ'’])`, 'g'), (_, pre) => pre + to);
}

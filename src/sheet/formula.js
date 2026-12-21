// Spreadsheet formulas: tokenizer, parser, evaluator and reference rewriting (copy / fill / insert / delete).
// Values are numbers, strings, booleans, null (empty) or FErr. Ranges evaluate to { rows: value[][] }.

export const MAX_ROWS = 1048576;
export const MAX_COLS = 16384;

export class FErr {
  constructor(code) { this.code = code; }
  toString() { return this.code; }
}
export const ERR = {
  div0: new FErr('#DIV/0!'), name: new FErr('#NAME?'), ref: new FErr('#REF!'), value: new FErr('#VALUE!'),
  na: new FErr('#N/A'), num: new FErr('#NUM!'), circ: new FErr('#CIRC!'), null: new FErr('#NULL!'),
  spill: new FErr('#SPILL!'), calc: new FErr('#CALC!'),
};
const ERR_BY_CODE = Object.fromEntries(Object.values(ERR).map((e) => [e.code, e]));
export const isErr = (v) => v instanceof FErr;

/* ---------------- References ---------------- */

/** Column index (0-based) → letters. */
export function colName(c) {
  let n = c + 1;
  let s = '';
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
export function colIndex(letters) {
  let n = 0;
  for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}
export const cellName = (r, c) => `${colName(c)}${r + 1}`;
/** "B3" → { r: 2, c: 1 } (null if not a reference). */
export function parseCellName(s) {
  const m = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(String(s).trim());
  if (!m) return null;
  const r = Number(m[2]) - 1;
  const c = colIndex(m[1]);
  return r >= 0 && r < MAX_ROWS && c >= 0 && c < MAX_COLS ? { r, c } : null;
}
/** "A1:C3" / "B2" → range (null if neither). */
export function parseRangeName(s) {
  const [a, b] = String(s).trim().split(':');
  const p = parseCellName(a);
  const q = b ? parseCellName(b) : p;
  if (!p || !q) return null;
  return { r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
}
export const rangeName = (g) => (g.r1 === g.r2 && g.c1 === g.c2 ? cellName(g.r1, g.c1) : `${cellName(g.r1, g.c1)}:${cellName(g.r2, g.c2)}`);
/**
 * A sheet name as it must be written in a formula: quoted unless it's a plain name that can't be mistaken for
 * something else (a cell like A1 or ABC123, TRUE / FALSE, an R1C1 reference like R2C3), as Excel writes it.
 */
export const quoteSheet = (name) => {
  const n = String(name);
  const plain = /^[A-Za-z_][A-Za-z0-9_.]*$/.test(n) && !/^[A-Za-z]{1,3}\d{1,7}$/.test(n) && !/^(TRUE|FALSE)$/i.test(n) && !/^(R\d*(C\d*)?|C\d*)$/i.test(n);
  return plain ? n : `'${n.replace(/'/g, "''")}'`;
};
/** The sheet part of a reference: one sheet, or a 3-D span "Jan:Mar" (quoted as a whole when either name needs it). */
export const quoteSheetRef = (name) => {
  const parts = String(name).split(':');
  if (parts.length !== 2) return quoteSheet(name);
  return parts.every((p) => quoteSheet(p) === p) ? `${parts[0]}:${parts[1]}` : `'${String(name).replace(/'/g, "''")}'`;
};

/* ---------------- Tokenizer ---------------- */

// Each token keeps its source text so a formula can be rebuilt after its references are rewritten.
// Sheet names: quoted, or plain (letters in any script); Sheet1:Sheet3!A1 is a 3-D reference over several sheets.
const SHEET_NAME_RE = String.raw`[\p{L}_][\p{L}\p{N}_.]*`;
const SHEET_RE = String.raw`(?:'(?:[^']|'')+'|${SHEET_NAME_RE}(?::${SHEET_NAME_RE})?)!`;
const CELL_RE = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}`;
const TOKEN_RE = new RegExp([
  String.raw`(?<ws>\s+)`,
  String.raw`(?<str>"(?:[^"]|"")*")`,
  String.raw`(?<err>#(?:DIV\/0!|NAME\?|REF!|VALUE!|N\/A|NUM!|NULL!|CIRC!|SPILL!|CALC!))`,
  String.raw`(?<fn>[A-Za-z_][\w.]*)(?=\s*\()`,
  `(?<range>(?:${SHEET_RE})?${CELL_RE}(?::${CELL_RE})?(?![\\w(]))`,
  `(?<colrange>(?:${SHEET_RE})?\\$?[A-Za-z]{1,3}:\\$?[A-Za-z]{1,3}(?![\\w(]))`,
  `(?<rowrange>(?:${SHEET_RE})?\\$?\\d{1,7}:\\$?\\d{1,7}(?![\\w(]))`,
  `(?<qname>${SHEET_RE}[A-Za-z_][\\w.]*(?![\\w(]))`, // Sheet1!Total: a name defined for that sheet
  String.raw`(?<num>(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)`,
  String.raw`(?<bool>TRUE|FALSE)(?![\w(])`,
  String.raw`(?<name>[A-Za-z_][\w.]*)`,
  // (# after a cell is Excel's spill reference, A1#: the whole array the formula in A1 spilled.)
  // (@ is Excel's implicit intersection: =@A1:A9 is the cell of A1:A9 in the formula's row.)
  String.raw`(?<op><>|<=|>=|[-+*/^&=<>%(),:;{}#@])`,
].join('|'), 'iyu');

/**
 * F4 in a formula: the reference (or range) at the caret, or touched by the selection [caret, end], cycles
 * A1 → $A$1 → A$1 → $A1 → A1 (A:A ↔ $A:$A, 1:1 ↔ $1:$1). Returns { text, start, end } with the reference's new
 * place (to select it, as Excel does), or null when there's no reference there.
 */
export function cycleRefAt(text, caret, end = caret) {
  if (typeof text !== 'string' || text[0] !== '=') return null;
  const toks = tokenize(text.slice(1));
  let pos = 1;
  const hits = [];
  for (const t of toks) {
    const a = pos; const b = pos + t.text.length;
    pos = b;
    if (!['range', 'colrange', 'rowrange'].includes(t.type)) continue;
    if ((caret >= a && caret <= b) || (end > a && caret < b)) hits.push({ t, a, b });
  }
  if (!hits.length) return null;
  let out = text;
  let shift = 0;
  let first = null; let last = null;
  for (const { t, a, b } of hits) {
    const bang = t.text.lastIndexOf('!');
    const pre = bang >= 0 ? t.text.slice(0, bang + 1) : '';
    const parts = t.text.slice(pre.length).split(':');
    const lead = /^(\$?)([A-Za-z]*)(\$?)(\d*)$/.exec(parts[0]);
    if (!lead) continue;
    const kind = t.type === 'colrange' ? 'col' : t.type === 'rowrange' ? 'row' : 'cell';
    // The state of the first part: 0 A1, 1 $A$1, 2 A$1, 3 $A1 — the whole reference moves to the next state.
    const cur = kind === 'col' ? (lead[1] ? 1 : 0) : kind === 'row' ? (lead[3] ? 1 : 0) : lead[1] && lead[3] ? 1 : lead[3] ? 2 : lead[1] ? 3 : 0;
    const next = kind === 'cell' ? (cur + 1) % 4 : (cur + 1) % 2;
    const colAbs = kind === 'col' ? next === 1 : kind === 'cell' && (next === 1 || next === 3);
    const rowAbs = kind === 'row' ? next === 1 : kind === 'cell' && (next === 1 || next === 2);
    const body = parts.map((p) => {
      const m = /^\$?([A-Za-z]*)\$?(\d*)$/.exec(p);
      if (!m) return p;
      return `${m[1] ? `${colAbs ? '$' : ''}${m[1]}` : ''}${m[2] ? `${rowAbs ? '$' : ''}${m[2]}` : ''}`;
    }).join(':');
    const nt = pre + body;
    out = out.slice(0, a + shift) + nt + out.slice(b + shift);
    if (first == null) first = a + shift;
    shift += nt.length - t.text.length;
    last = b + shift;
  }
  return first == null ? null : { text: out, start: first, end: last };
}

export function tokenize(src) {
  const out = [];
  TOKEN_RE.lastIndex = 0;
  let pos = 0;
  while (pos < src.length) {
    TOKEN_RE.lastIndex = pos;
    const m = TOKEN_RE.exec(src);
    if (!m) { out.push({ type: 'bad', text: src.slice(pos) }); break; }
    const g = m.groups;
    const type = Object.keys(g).find((k) => g[k] !== undefined);
    out.push({ type, text: m[0] });
    pos += m[0].length;
  }
  return out;
}

const unquote = (s) => (s.startsWith("'") ? s.slice(1, -1).replace(/''/g, "'") : s);
function splitSheet(text) {
  const i = text.lastIndexOf('!');
  return i < 0 ? { sheet: null, ref: text } : { sheet: unquote(text.slice(0, i)), ref: text.slice(i + 1) };
}
function cellPart(s) {
  const m = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})$/.exec(s);
  return { c: colIndex(m[2]), r: Number(m[4]) - 1, ac: !!m[1], ar: !!m[3] };
}

/* ---------------- Parser (precedence climbing) ---------------- */

// ':' between two reference-returning expressions (INDEX(C:C,2):INDEX(C:C,9), XLOOKUP(…):C6) is Excel's range
// operator: it binds tighter than anything else.
const BIN = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5, ':': 8 };
/** LET / LAMBDA parameters are stored in files as _xlpm.name. */
const XLPM_RE = /^_xlpm\./i;

/** Tokens that start a reference: the right side of the intersection operator (a space: =SUM(A1:B4 B2:C9)). */
const REF_START = new Set(['range', 'colrange', 'rowrange', 'name', 'qname', 'fn']);
/** Can parse node n give a reference (so a space after it is the intersection operator)? */
const refNode = (n) => ['ref', 'range', 'name', 'spill', 'union', 'at'].includes(n.t) || (n.t === 'bin' && (n.op === ':' || n.op === ' '))
  || (n.t === 'fn' && ['INDEX', 'OFFSET', 'INDIRECT', 'CHOOSE', 'IF', 'XLOOKUP'].includes(stripXlfn(n.name)));

export function parse(src) {
  // Spaces are dropped, but a token remembers one before it (sp): between two references it is an operator.
  const toks = [];
  let gap = false;
  for (const t of tokenize(src)) { if (t.type === 'ws') { gap = true; continue; } toks.push(gap ? { ...t, sp: true } : t); gap = false; }
  let i = 0;
  const peek = () => toks[i];
  const next = () => toks[i++];
  const fail = () => { throw new Error('syntax'); };

  function primary() {
    const t = next();
    if (!t) fail();
    switch (t.type) {
      case 'num': return { t: 'num', v: Number(t.text) };
      case 'str': return { t: 'str', v: t.text.slice(1, -1).replace(/""/g, '"') };
      case 'bool': return { t: 'bool', v: t.text.toUpperCase() === 'TRUE' };
      case 'err': return { t: 'err', v: ERR_BY_CODE[t.text.toUpperCase()] || ERR.value };
      case 'range': {
        const { sheet, ref } = splitSheet(t.text);
        const [a, b] = ref.split(':');
        const p = cellPart(a);
        if (!b) return { t: 'ref', sheet, r: p.r, c: p.c };
        const q = cellPart(b);
        return { t: 'range', sheet, r1: Math.min(p.r, q.r), c1: Math.min(p.c, q.c), r2: Math.max(p.r, q.r), c2: Math.max(p.c, q.c) };
      }
      case 'colrange': {
        const { sheet, ref } = splitSheet(t.text);
        const [a, b] = ref.replace(/\$/g, '').split(':').map(colIndex);
        return { t: 'range', sheet, r1: 0, r2: MAX_ROWS - 1, c1: Math.min(a, b), c2: Math.max(a, b) };
      }
      case 'rowrange': {
        const { sheet, ref } = splitSheet(t.text);
        const [a, b] = ref.replace(/\$/g, '').split(':').map((x) => Number(x) - 1);
        return { t: 'range', sheet, r1: Math.min(a, b), r2: Math.max(a, b), c1: 0, c2: MAX_COLS - 1 };
      }
      case 'fn': {
        // (A LET / LAMBDA parameter called as a function is stored in files as _xlpm.name too.)
        const name = t.text.toUpperCase().replace(XLPM_RE, '');
        next(); // (
        return { t: 'fn', name, args: argList() };
      }
      case 'name': return { t: 'name', v: t.text.toUpperCase().replace(XLPM_RE, '') };
      case 'qname': { const { sheet, ref } = splitSheet(t.text); return { t: 'name', v: ref.toUpperCase().replace(XLPM_RE, ''), sheet }; }
      case 'op':
        if (t.text === '{') {
          // Array constant: {1,2,3} is a row, {1;2;3} a column, {1,2;3,4} two rows. Items are values, not formulas.
          const rows = [[]];
          for (;;) {
            let x = next();
            if (!x) fail();
            let sign = 1;
            if (x.type === 'op' && (x.text === '-' || x.text === '+')) { sign = x.text === '-' ? -1 : 1; x = next(); if (!x) fail(); }
            if (x.type === 'num') rows[rows.length - 1].push(sign * Number(x.text));
            else if (sign === 1 && x.type === 'str') rows[rows.length - 1].push(x.text.slice(1, -1).replace(/""/g, '"'));
            else if (sign === 1 && x.type === 'bool') rows[rows.length - 1].push(x.text.toUpperCase() === 'TRUE');
            else if (sign === 1 && x.type === 'err') rows[rows.length - 1].push(ERR_BY_CODE[x.text.toUpperCase()] || ERR.value);
            else fail();
            const sep = next();
            if (sep?.text === '}') break;
            if (sep?.text === ',') continue;
            if (sep?.text === ';') { rows.push([]); continue; }
            fail();
          }
          if (rows.some((r) => r.length !== rows[0].length)) fail();
          return { t: 'arr', rows };
        }
        if (t.text === '(') {
          const e = expr(0);
          // (A1:A2,B5): the union of several references, as one argument (=SUM((A1:A2,B5)), =AREAS((A1,B2))).
          if (peek()?.text === ',') {
            const items = [e];
            while (peek()?.text === ',') { next(); items.push(expr(0)); }
            if (next()?.text !== ')') fail();
            return { t: 'union', args: items };
          }
          if (next()?.text !== ')') fail();
          return e;
        }
        if (t.text === '-' || t.text === '+') return { t: 'un', op: t.text, a: expr(6) };
        // @x: implicit intersection (the one cell of a range in the formula's row or column; an array's first item).
        if (t.text === '@') return { t: 'at', a: expr(7) };
        fail();
        break;
      default: fail();
    }
    return null;
  }
  /** A call's arguments after its "(" up to and including the ")"; an empty one is { t: 'missing' }. */
  function argList() {
    const args = [];
    if (peek()?.text !== ')') {
      for (;;) {
        if (peek()?.text === ',' || peek()?.text === ';' || peek()?.text === ')') args.push({ t: 'missing' });
        else args.push(expr(0));
        if (peek()?.text === ',' || peek()?.text === ';') { next(); continue; }
        break;
      }
    }
    if (next()?.text !== ')') fail();
    return args;
  }
  function expr(minPrec) {
    let left = primary();
    for (;;) {
      const t = peek();
      // A space between two references: their intersection (binds tighter than everything but ':').
      if (t && t.sp && minPrec <= 7 && REF_START.has(t.type) && refNode(left)) { left = { t: 'bin', op: ' ', a: left, b: expr(8) }; continue; }
      if (!t || t.type !== 'op') break;
      if (t.text === '%') { next(); left = { t: 'pct', a: left }; continue; }
      // A1#: the spill range of the formula in A1 (only after a single cell, as in Excel).
      if (t.text === '#') { next(); if (left.t !== 'ref') fail(); left = { t: 'spill', sheet: left.sheet, r: left.r, c: left.c }; continue; }
      // LAMBDA(x, x + 1)(5): a value called with arguments (a LAMBDA, or something that gives one).
      if (t.text === '(') { next(); left = { t: 'call', f: left, args: argList() }; continue; }
      const p = BIN[t.text];
      if (!p || p < minPrec) break;
      next();
      const right = expr(p + 1); // all binary operators are left-associative in Excel (2^3^2 = 64)
      left = { t: 'bin', op: t.text, a: left, b: right };
    }
    return left;
  }
  const ast = expr(0);
  if (i < toks.length) fail();
  return ast;
}

const astCache = new Map();
/** The JavaScript stack ran out (a very long chain of formulas): not a fault of the formula itself. */
const isOverflow = (e) => e instanceof RangeError && /call stack/i.test(String(e.message));
/** Parse a formula (without the leading =), cached; throws when the stack ran out, null when it doesn't parse. */
function parseFormula(src) {
  let a = astCache.get(src);
  if (a === undefined) {
    try { a = parse(src); } catch (e) {
      if (isOverflow(e)) throw e; // never remember this: the same formula parses fine with a shallower stack
      a = null;
    }
    if (astCache.size > 5000) astCache.clear();
    astCache.set(src, a);
  }
  return a;
}
/** Parse a formula (without the leading =), cached; null when it doesn't parse. */
export function parsed(src) {
  try { return parseFormula(src); } catch { return null; }
}
/** Excel strips nothing, but files store newer functions as _xlfn.NAME / _xlfn._xlws.NAME: the plain name. */
export const stripXlfn = (name) => String(name).replace(/^(?:_xlfn\.|_xlws\.)+/i, '');
/**
 * Why a typed formula (with its "=") can't be entered, or null if it's fine — Excel's "There's a problem with
 * this formula": unbalanced brackets, an operator with nothing after it, a stray character.
 */
export function formulaProblem(raw) {
  const src = String(raw ?? '');
  if (src[0] !== '=' || src.length < 2) return null;
  try { parse(src.slice(1)); return null; } catch (e) {
    if (isOverflow(e)) return null;
    return 'There’s a problem with this formula. Check that every opening bracket has a closing one and that no operator is left without a value.';
  }
}

/* ---------------- Values & coercion ---------------- */

/** A typed literal: "12" → 12, "TRUE" → true, "#N/A" → error, else the text. */
export function literal(raw) {
  if (raw == null || raw === '') return null;
  const s = String(raw);
  if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(s.trim())) return Number(s);
  const up = s.toUpperCase();
  if (up === 'TRUE') return true;
  if (up === 'FALSE') return false;
  if (ERR_BY_CODE[up]) return ERR_BY_CODE[up];
  return s;
}

/**
 * Text that reads as a number the way it's typed in a cell: 1,234.50, 50%, (100), ₱1,234.50, PHP 1,500, -$5, 1 1/2
 * (VALUE and arithmetic on text use these, as Excel does). null when it isn't one.
 */
export function numberFromText(s0) {
  let t = String(s0).trim();
  if (!t) return null;
  let neg = false;
  const paren = /^\((.*)\)$/.exec(t);
  if (paren) { neg = true; t = paren[1].trim(); }
  const sign = () => { if (/^[-+]/.test(t)) { if (t[0] === '-') neg = !neg; t = t.slice(1).trim(); } };
  sign();
  const cur = /^(PHP|[$₱€£¥])\s?/i.exec(t);
  if (cur) { t = t.slice(cur[0].length); if (!paren) sign(); } else t = t.replace(/\s?(PHP|[₱€£¥])$/i, '');
  let pct = 0;
  while (t.endsWith('%')) { pct += 1; t = t.slice(0, -1).trim(); }
  let n = null;
  if (/\d/.test(t) && /^(\d{1,3}(,\d{3})+|\d*)(\.\d*)?([eE][-+]?\d+)?$/.test(t)) n = Number(t.replace(/,/g, ''));
  else {
    const m = /^(\d+) (\d+)\/(\d+)$/.exec(t); // a whole number and a fraction: 1 1/2
    if (m && Number(m[3]) > 0) n = Number(m[1]) + Number(m[2]) / Number(m[3]);
  }
  if (n == null || Number.isNaN(n)) return null;
  if (pct) n /= 100 ** pct;
  return neg ? -n : n;
}
function toNum(v0) {
  const v = firstOf(v0); // an array used as a single value: its first item
  if (isErr(v)) throw v;
  if (v == null) return 0; // an empty cell
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'object') throw ERR.calc; // a LAMBDA used as a value
  if (v === '') throw ERR.value; // "" (an IF's empty text) isn't 0 in arithmetic: =""+1 is #VALUE!, as in Excel
  const n = literal(v);
  if (typeof n === 'number') return n;
  const x = numberFromText(v);
  if (x != null) return x;
  const d = parseDateText(v);
  if (d != null && !Number.isNaN(d)) return d;
  throw ERR.value;
}
function toStr(v0) {
  const v = firstOf(v0); // an array used as a single value: its first item
  if (isErr(v)) throw v;
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return numText(v);
  if (typeof v === 'object') throw ERR.calc; // a LAMBDA used as a value
  return String(v);
}
/**
 * A number turned into text by a formula (="x"&A1, CONCAT, TEXTJOIN): up to 15 significant digits, as Excel does,
 * in scientific notation (1E-07, 1.5E+20) below 0.0001 and from 10^15 up — Excel's General conversion, which is
 * C's %.15G.
 */
export function numText(n) {
  if (!Number.isFinite(n)) return '#NUM!';
  if (n === 0) return '0';
  const p = Number(n.toPrecision(15));
  const a = Math.abs(p);
  if (a >= 1e15 || a < 1e-4) {
    const [m, e] = p.toExponential(14).split('e');
    const ex = Number(e);
    return `${m.replace(/\.?0+$/, '')}E${ex < 0 ? '-' : '+'}${String(Math.abs(ex)).padStart(2, '0')}`;
  }
  const s = String(p);
  if (!/e/i.test(s)) return s;
  return p.toFixed(Math.min(100, 15 - Math.floor(Math.log10(a)))).replace(/\.?0+$/, '');
}
/** n rounded to the 15 significant digits Excel keeps (so 0.1 + 0.2 equals 0.3). */
// (Whole numbers below 10^15 already have at most 15 digits: kept as they are, without the slow toPrecision.)
const r15 = (n) => (n === 0 || !Number.isFinite(n) || (Number.isInteger(n) && n < 1e15 && n > -1e15) ? n : Number(n.toPrecision(15)));
/** A value as TRUE / FALSE the way IF reads it (throws #VALUE! for text that isn't TRUE or FALSE). */
export const toBoolean = (v) => toBool(v);
function toBool(v0) {
  const v = firstOf(v0); // an array used as a single value: its first item
  if (isErr(v)) throw v;
  if (typeof v === 'boolean') return v;
  if (v == null || v === '') return false;
  if (typeof v === 'number') return v !== 0;
  if (typeof v === 'object') throw ERR.calc; // a LAMBDA used as a value
  const u = String(v).toUpperCase();
  if (u === 'TRUE') return true;
  if (u === 'FALSE') return false;
  throw ERR.value;
}
/** Number shown like Excel's General format (up to ~11 significant digits). */
export function formatGeneral(n) {
  if (!Number.isFinite(n)) return '#NUM!';
  if (Number.isInteger(n) && Math.abs(n) < 1e11) return String(n);
  const a = Math.abs(n);
  // Scientific from 10^11 up and below 0.0001, as Excel's General shows them: 1E-07, 6.66667E-06, 1.23457E+11.
  if (a !== 0 && (a >= 1e11 || a < 1e-4)) return n.toExponential(5).replace(/\.?0+e/, 'e').replace(/e([+-])(\d)$/, 'e$10$2').replace('e', 'E');
  const s = String(Number(n.toPrecision(11)));
  if (s.replace('-', '').length <= 11 || /e/i.test(s)) return s;
  // General shows at most 11 characters in a standard-width cell: 123456789.12 is shown as 123456789.1.
  const intDigits = String(Math.trunc(a)).length;
  return String(Number(n.toFixed(Math.max(0, 10 - intDigits))));
}

/* ---------------- Dates (1900 system serials) ---------------- */

// Excel's 1900 date system counts 29 Feb 1900, a day that never existed (kept for Lotus 1-2-3 compatibility):
// serial 1 is 1 Jan 1900, 59 is 28 Feb, 60 is the phantom 29 Feb and 61 is 1 Mar 1900. Serials from 61 on match
// the real calendar counted from 30 Dec 1899; the ones before it are a day later than that.
const EPOCH = Date.UTC(1899, 11, 30);
export const MAX_SERIAL = 2958465; // 31 Dec 9999
export const dateToSerial = (y, m, d) => {
  const dt = new Date(0); dt.setUTCFullYear(y, m - 1, d); // (Date.UTC would read years 0–99 as 1900–1999)
  if (y === 1900 && m === 2 && d === 29) return 60;
  const n = (dt.getTime() - EPOCH) / 86400000;
  return n < 61 ? n - 1 : n;
};
export function serialToDate(n) {
  const day = Math.floor(n);
  const secs = Math.round((n - day) * 86400) * 1000; // to the nearest second, as Excel shows times
  const t = new Date(secs);
  const time = { hh: t.getUTCHours(), mm: t.getUTCMinutes(), ss: t.getUTCSeconds() };
  const dow = (((day + 6) % 7) + 7) % 7; // serial 1 was a Sunday in Excel's calendar
  if (day === 60) return { y: 1900, m: 2, d: 29, ...time, dow };
  if (day === 0) return { y: 1900, m: 1, d: 0, ...time, dow };
  const d = new Date(EPOCH + (day < 60 && day > 0 ? day + 1 : day) * 86400000 + secs);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mm: d.getUTCMinutes(), ss: d.getUTCSeconds(), dow };
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH_WORDS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
/** 1–12 for a month name Excel reads ("Mar", "March", "Sept"), else 0. */
const monthOf = (w) => { const l = w.toLowerCase(); const i = MONTHS.indexOf(l.slice(0, 3)); return i >= 0 && MONTH_WORDS[i].startsWith(l.replace(/^sept$/, 'sep')) ? i + 1 : 0; };
/**
 * Recognise typed dates / times: 2026-11-28, 2026/11/28, 11/28/2026, 28-Nov-2026, Nov 28 2026, 5-Mar, Mar 5,
 * Mar-2024, March 2024, 12/2024, 14:30, 2:30 PM, 5 PM, 25:00. Returns a serial or null.
 * info (optional) gets .kind: 'dm' (day and month, this year), 'my' (month and year), 'ampm' (5 PM),
 * 'elapsed' (24 hours or more) or 'time' / 'date', so typing can pick the format Excel would.
 */
export function parseDateText(s, info) {
  const t = String(s).trim();
  const out = (v, kind) => { if (info) info.kind = kind; return v; };
  let m = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t);
  if (m) return out(valid(+m[1], +m[3], +m[4]) + timeOf(m[5], m[6], m[7]), 'date');
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/.exec(t);
  if (m) return out(valid(year(m[3]), +m[1], +m[2]) + timeOf(m[4], m[5], m[6], m[7]), 'date');
  m = /^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,]*(\d{2,4})$/.exec(t);
  if (m && MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) >= 0) return out(valid(year(m[3]), MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]), 'date');
  m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})$/.exec(t);
  if (m && MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) >= 0) return out(valid(year(m[3]), MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]), 'date');
  // 5-Mar, 5 March: that day this year. Mar 5, Mar-5: the same.
  m = /^(\d{1,2})[-\s]([A-Za-z]{3,9})$/.exec(t) || /^([A-Za-z]{3,9})[-\s](\d{1,2})$/.exec(t);
  if (m) {
    const dayFirst = /^\d/.test(m[1]);
    const mo = monthOf(dayFirst ? m[2] : m[1]); const n = +(dayFirst ? m[1] : m[2]);
    if (mo) {
      const y = new Date().getFullYear();
      const v = valid(y, mo, n);
      // Mar-32: no 32nd, so Excel reads it as March 1932 (two digits are a year).
      if (!Number.isNaN(v)) return out(v, 'dm');
      if (!dayFirst) return out(valid(year(m[2]), mo, 1), 'my');
      return null;
    }
  }
  // Mar-2024, March 2024, 12/2024: the 1st of that month.
  m = /^([A-Za-z]{3,9})[-\s,]+(\d{4})$/.exec(t);
  if (m && monthOf(m[1])) return out(valid(+m[2], monthOf(m[1]), 1), 'my');
  m = /^(\d{1,2})\/(\d{4})$/.exec(t);
  if (m) { const v = valid(+m[2], +m[1], 1); return Number.isNaN(v) ? null : out(v, 'my'); }
  // 5 PM, 11am.
  m = /^(\d{1,2})\s*([AaPp][Mm])$/.exec(t);
  if (m) { const v = timeOf(m[1], '0', null, m[2]); return Number.isNaN(v) ? null : out(v, 'ampm'); }
  // 14:30, 2:30 PM; without AM/PM the hours may be 24 or more (25:00 is 1 day and 1 hour, as Excel stores it).
  m = /^(\d{1,4}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(t);
  if (m) { const v = timeOf(m[1], m[2], m[3], m[4], true); return Number.isNaN(v) ? null : out(v, v >= 1 ? 'elapsed' : 'time'); }
  return null;
  function year(y) { const n = +y; return y.length <= 2 ? (n < 30 ? 2000 + n : 1900 + n) : n; }
  function valid(y, mo, d) {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return NaN;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCMonth() === mo - 1 ? dateToSerial(y, mo, d) : NaN;
  }
  function timeOf(h, mi, se, ap, elapsed = false) {
    if (h == null) return 0;
    let hh = +h;
    if (ap) { if (hh > 12) return NaN; hh = (hh % 12) + (/p/i.test(ap) ? 12 : 0); }
    if ((hh > 23 && !(elapsed && !ap && hh <= 9999)) || +mi > 59 || +(se || 0) > 59) return NaN;
    return (hh * 3600 + +mi * 60 + +(se || 0)) / 86400;
  }
}

/* ---------------- Evaluation ---------------- */

/**
 * Evaluates a workbook's cells on demand, caching results until the workbook changes.
 * book: { sheets: [{ name, data: string[][] , fmt }] }
 */
/** Per row of cells (the array itself): the columns of the formulas that spill there, and what they were found from. */
const ROW_ANCHORS = new WeakMap();
const sameCells = (a, b) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};
export class Engine {
  constructor(book) {
    this.book = book;
    this.cache = new Map();
    this.busy = new Set();
    this.depth = 0;
    this.sheetIdx = new Map(book.sheets.map((s, i) => [s.name.toUpperCase(), i]));
  }
  raw(si, r, c) { return this.book.sheets[si]?.data[r]?.[c] ?? ''; }
  /** Cells whose formula can spill (UNIQUE, FILTER, SEQUENCE, =LEN(A1:A3)…) on sheet si: [{ r, c }]. */
  anchors(si) {
    this.anchorCache ||= new Map();
    let list = this.anchorCache.get(si);
    if (!list) {
      list = [];
      const s = this.book.sheets[si];
      const names = this.book.names ? JSON.stringify(this.book.names) : '';
      // The editor makes a new Engine after every change; the rows that didn't change keep what was found in them
      // (a 50,000-row sheet was searched formula by formula after each keystroke).
      (s?.data || []).forEach((row, r) => {
        if (!row) return;
        let hit = ROW_ANCHORS.get(row);
        if (!hit || hit.r !== r || hit.si !== si || hit.fmt !== s.fmt || hit.names !== names || !sameCells(hit.raws, row)) {
          const cols = [];
          for (let c = 0; c < row.length; c++) {
            const raw = row[c];
            if (typeof raw === 'string' && raw[0] === '=' && (this.spillsRaw(raw, si) || this.arrayArea(si, r, c))) cols.push(c);
          }
          hit = { r, si, fmt: s.fmt, names, raws: row.slice(), cols };
          ROW_ANCHORS.set(row, hit);
        }
        for (const c of hit.cols) list.push({ r, c });
      });
      this.anchorCache.set(si, list);
    }
    return list;
  }
  hasSpills(si) { return this.anchors(si).length > 0; }
  /**
   * Can the formula `raw` on sheet si give an array (which then spills, as in Excel 365)? Any formula whose result
   * can be a range or array: =A1:A3*2, =IF(A1:A3>1,…), =OFFSET(A1,0,0,3), =UNIQUE(…), a defined name for a range…
   */
  spillsRaw(raw, si) {
    if (!this.book.names) return spillsRaw(raw, null);
    const seen = new Set();
    const named = (n, call) => {
      const def = this.nameDef(n.v, si, n.sheet);
      if (!def) return false;
      if (call) return true; // a LAMBDA kept in a name: its result can be anything
      if (seen.has(n.v)) return false;
      seen.add(n.v);
      return mayArray(parsed(String(def.ref).replace(/^=/, '')), named);
    };
    return spillsRaw(raw, named);
  }
  /**
   * The cell holds an array formula from an .xlsx file (fmt.arr): { h, w } for a classic Ctrl+Shift+Enter array
   * over a fixed area (its result is fitted to that area, as Excel does), { dyn: true } for an Excel 365 dynamic
   * array (whatever array it gives spills); null for an ordinary formula.
   */
  arrayArea(si, r, c) {
    const a = this.book.sheets[si]?.fmt?.[`${r},${c}`]?.arr;
    if (!a) return null;
    if (a === 'dyn') return { dyn: true };
    const m = /^(\d+)x(\d+)$/.exec(a);
    return m ? { h: Number(m[1]), w: Number(m[2]) } : null;
  }
  /** The array a spilling formula at (r, c) returned ({ rows }) — null if it doesn't spill (or is blocked). */
  spillOf(si, r, c) {
    this.value(si, r, c);
    return this.spills?.get(`${si}:${r}:${c}`) || null;
  }
  /** The spilled value shown in empty cell (r, c), or undefined if no spill covers it. */
  spillAt(si, r, c) {
    for (const a of this.anchors(si)) {
      if (a.r > r || a.c > c || (a.r === r && a.c === c)) continue;
      const sp = this.spillOf(si, a.r, a.c);
      const v = sp?.rows[r - a.r]?.[c - a.c];
      if (v !== undefined) return v;
    }
    return undefined;
  }
  used(si) {
    this.usedCache ||= new Map();
    let u = this.usedCache.get(si);
    if (u) return u;
    const d = this.book.sheets[si]?.data || [];
    let cols = 0;
    for (const row of d) if (row && row.length > cols) cols = row.length;
    u = { rows: d.length, cols };
    const anchors = this.anchors(si);
    if (anchors.length) {
      if (this.sizing) return u; // asked while sizing spills: the data's own extent, not cached
      // Spilled results count as used cells, so ranges that cover them see their values.
      this.sizing = true;
      try {
        for (const a of anchors) {
          const sp = this.spillOf(si, a.r, a.c);
          if (sp) { u.rows = Math.max(u.rows, a.r + sp.rows.length); u.cols = Math.max(u.cols, a.c + (sp.rows[0]?.length || 0)); }
        }
      } finally { this.sizing = false; }
    }
    this.usedCache.set(si, u);
    return u;
  }
  /**
   * Rows of sheet si that its AutoFilter hides (SUBTOTAL leaves them out). Worked out by the workbook code, which
   * knows how cells are displayed (see setFilterHook); none when no hook is set.
   */
  filteredOut(si) {
    this.filterCache ||= new Map();
    if (this.filterCache.has(si)) return this.filterCache.get(si);
    this.filterCache.set(si, []); // (asked again while working it out: a SUBTOTAL inside the filtered range)
    const rows = Engine.filterHook ? [...Engine.filterHook(this, si)] : [];
    this.filterCache.set(si, rows);
    return rows;
  }
  /** The cell's own formatting says its text is literal (typed with a leading apostrophe): never a formula. */
  quoted(si, r, c) { return !!this.book.sheets[si]?.fmt?.[`${r},${c}`]?.q; }
  /** The value Excel had saved for a formula cell (kept on import), used when we can't calculate the formula. */
  savedValue(si, r, c) {
    const x = this.book.sheets[si]?.xv?.[`${r},${c}`];
    if (x === undefined || x === null) return undefined;
    if (typeof x === 'object') return ERR_BY_CODE[x.e] || ERR.value;
    return x;
  }
  /** The value of a cell (number, string, boolean, null or FErr). */
  value(si, r, c) {
    const key = `${si}:${r}:${c}`;
    const hit = this.cache.get(key);
    if (hit !== undefined || this.cache.has(key)) return hit;
    const raw = this.raw(si, r, c);
    if (!(typeof raw === 'string' && raw.length > 1 && raw[0] === '=') || this.quoted(si, r, c)) {
      const f = this.book.sheets[si]?.fmt?.[`${r},${c}`];
      let v = f?.nf === 'text' || f?.q ? (raw === '' ? null : raw) : literal(raw);
      if (raw === '' && this.anchors(si).length) { const sv = this.spillAt(si, r, c); if (sv !== undefined) v = sv; }
      this.cache.set(key, v);
      return v;
    }
    if (this.busy.has(key)) return ERR.circ;
    if (this.depth > 0) {
      // A long chain of formulas (a running balance over thousands of rows): rather than run out of stack, stop
      // and let the outermost call work out the chain's cells first, from the start of the chain.
      if (this.depth > DEPTH_LIMIT) throw DEEP;
      return this.evalCell(si, r, c, key, raw);
    }
    for (let tries = 0; ; tries++) {
      try { return this.evalCell(si, r, c, key, raw); } catch (e) {
        if (e !== DEEP) throw e;
        if (tries > 8 || (this.priming || 0) > 16) { this.cache.set(key, ERR.num); return ERR.num; }
        this.prime(si, r, c);
      }
    }
  }
  evalCell(si, r, c, key, raw) {
    this.busy.add(key);
    const prev = this.cur;
    this.cur = { r, c };
    this.depth = (this.depth || 0) + 1;
    let v;
    try {
      const ast = parseFormula(raw.slice(1));
      v = ast ? this.eval(ast, si) : ERR.name;
      const area = this.arrayArea(si, r, c);
      const spills = !!area || this.spillsRaw(raw, si);
      if (v instanceof Lambda) v = ERR.calc; // a LAMBDA that isn't called, as in Excel
      if (area && !area.dyn) v = this.fitArea(v, area, si, r, c);
      if (v instanceof ColView && !spills) v = v.at(0); // a range used as a value: its first cell
      if (isArr(v)) {
        // A formula whose result is an array (=A1:A3*2, =UNIQUE(…), =LEN(A1:A3), =IF(A1:A3>1,…)) spills it into the
        // empty cells below / right, as in Excel 365 (#SPILL! if any is filled, or the array runs past the sheet's edge).
        if (spills && (v.rows.length > 1 || (v.rows[0]?.length || 0) > 1)) {
          const d = dims(v);
          let blocked = r + d.h > MAX_ROWS || c + d.w > MAX_COLS;
          for (let i = 0; i < v.rows.length && !blocked; i++) {
            for (let j = 0; j < v.rows[i].length; j++) if ((i || j) && this.raw(si, r + i, c + j) !== '') { blocked = true; break; }
          }
          if (blocked) v = ERR.spill;
          else {
            const rows = v.rows.map((row) => row.map((x) => (x == null ? 0 : x)));
            (this.spills ||= new Map()).set(key, { rows });
            v = rows[0][0];
          }
        } else v = v.rows[0]?.[0] ?? null; // a range used as a value: its first cell
      }
      if (typeof v === 'number' && !Number.isFinite(v)) v = ERR.num;
      if (v == null) v = 0; // =A1 where A1 is empty shows 0, like Excel
    } catch (e) {
      if (e === DEEP || isOverflow(e)) throw DEEP;
      v = isErr(e) ? e : ERR.value;
    } finally {
      this.busy.delete(key);
      this.cur = prev;
      this.depth -= 1;
    }
    // A function we don't have (or a structured reference like Table1[Col]): keep the value Excel saved.
    // Noted (fromExcel), so the sheet can mark these cells: their value doesn't update when the inputs change.
    if (v === ERR.name) { const x = this.savedValue(si, r, c); if (x !== undefined) { v = x; (this.fromExcel ||= new Set()).add(key); } }
    this.cache.set(key, v);
    return v;
  }
  /**
   * A classic array formula's result fitted to its area (h × w), as Excel fills one: a single value fills every
   * cell, a single row / column repeats, and cells past the result are #N/A. When the formula can't be worked out
   * here (#NAME?: a function we don't have), the values Excel saved for the area are used.
   */
  fitArea(v, { h, w }, si, r, c) {
    if (v === ERR.name && this.savedValue(si, r, c) !== undefined) {
      (this.fromExcel ||= new Set()).add(`${si}:${r}:${c}`);
      const rows = [];
      for (let i = 0; i < h; i++) { const row = []; for (let j = 0; j < w; j++) row.push(this.savedValue(si, r + i, c + j) ?? null); rows.push(row); }
      return h * w > 1 ? { rows } : rows[0][0];
    }
    if (h * w <= 1) return v;
    const d = dims(v);
    const rows = [];
    for (let i = 0; i < h; i++) {
      const row = [];
      for (let j = 0; j < w; j++) {
        if (!isArr(v)) { row.push(v); continue; }
        const y = d.h === 1 ? 0 : i; const x = d.w === 1 ? 0 : j;
        row.push(y < d.h && x < d.w ? itemAt(v, y, x) ?? null : ERR.na);
      }
      rows.push(row);
    }
    return { rows };
  }
  /**
   * Work out every formula cell that (si, r, c) depends on, those furthest down the chain first, with an explicit
   * stack instead of recursion — so a 100,000-row running balance calculates instead of running out of stack.
   */
  prime(si, r, c) {
    const seen = new Set();
    const order = [];
    const stack = [[si, r, c, false]];
    const push = (s, rr, cc) => { const k = `${s}:${rr}:${cc}`; if (!seen.has(k) && !this.cache.has(k)) stack.push([s, rr, cc, false]); };
    while (stack.length) {
      const top = stack.pop();
      const [s, rr, cc, done] = top;
      if (done) { order.push(top); continue; }
      const k = `${s}:${rr}:${cc}`;
      if (seen.has(k) || this.cache.has(k)) continue;
      seen.add(k);
      const raw = this.raw(s, rr, cc);
      if (!(typeof raw === 'string' && raw.length > 1 && raw[0] === '=')) continue;
      stack.push([s, rr, cc, true]);
      let ast = null;
      try { ast = parseFormula(raw.slice(1)); } catch { ast = null; }
      if (ast) this.depsOf(ast, s, push, new Set());
    }
    this.priming = (this.priming || 0) + 1;
    try { for (const [s, rr, cc] of order) this.value(s, rr, cc); } finally { this.priming -= 1; }
  }
  /** Cells a formula reads directly (references, the formula cells inside ranges, defined names). */
  depsOf(ast, si, push, names) {
    const nodes = [ast];
    while (nodes.length) {
      const n = nodes.pop();
      if (!n || typeof n !== 'object') continue;
      if (n.t === 'ref' || n.t === 'range') {
        let sheets;
        try { sheets = this.sheetSpan(n.sheet, si); } catch { continue; }
        for (const s of sheets) {
          if (n.t === 'ref') { push(s, n.r, n.c); continue; }
          const data = this.book.sheets[s]?.data || [];
          for (let r = n.r1; r <= Math.min(n.r2, data.length - 1); r++) {
            const row = data[r];
            if (!row) continue;
            for (let c = n.c1; c <= Math.min(n.c2, row.length - 1); c++) if (row[c] && row[c][0] === '=') push(s, r, c);
          }
        }
      } else if (n.t === 'spill') {
        try { push(this.sheetOf(n.sheet, si), n.r, n.c); } catch { /* a sheet that doesn't exist */ }
      } else if (n.t === 'name') {
        const def = this.nameDef(n.v, si, n.sheet);
        if (!def || names.has(n.v)) continue;
        names.add(n.v);
        const a = parsed(String(def.ref).replace(/^=/, ''));
        if (a) nodes.push(a);
      } else if (n.t === 'fn') nodes.push(...n.args);
      else if (n.t === 'call') nodes.push(n.f, ...n.args);
      else if (n.t === 'un' || n.t === 'pct' || n.t === 'at') nodes.push(n.a);
      else if (n.t === 'bin') nodes.push(n.a, n.b);
      else if (n.t === 'union') nodes.push(...n.args);
    }
  }
  sheetOf(name, si) {
    if (name == null) return si;
    const i = this.sheetIdx.get(name.toUpperCase());
    if (i === undefined) throw ERR.ref;
    return i;
  }
  /** The sheets a reference's sheet part names: one, or several for a 3-D reference (Jan:Mar!B2). */
  sheetSpan(name, si) {
    if (name == null) return [si];
    const i = this.sheetIdx.get(name.toUpperCase());
    if (i !== undefined) return [i];
    const parts = name.split(':');
    if (parts.length === 2) {
      const a = this.sheetIdx.get(parts[0].toUpperCase()); const b = this.sheetIdx.get(parts[1].toUpperCase());
      if (a !== undefined && b !== undefined) return Array.from({ length: Math.abs(b - a) + 1 }, (_, k) => Math.min(a, b) + k);
    }
    throw ERR.ref;
  }
  /**
   * A range's values. Small ranges are read in full; big ones (whole columns) only as far as the sheet's used
   * area, with their real size in h / w — the cells past it are blank (ROWS(A:A) is still 1,048,576).
   */
  rangeValues(n, si) {
    const span = this.sheetSpan(n.sheet, si);
    if (span.length > 1) { // a 3-D reference: the sheets' ranges one under another (SUM, COUNT, AVERAGE… over them)
      const rows = [];
      for (const s of span) for (const row of this.rangeValues({ ...n, sheet: this.book.sheets[s].name }, si).rows) rows.push(row);
      return { rows };
    }
    const s = span[0];
    const rk = `${s}|${n.r1}|${n.c1}|${n.r2}|${n.c2}`;
    // One column (B2:B9000, A:A, $B$2:B5 filled down): read in place from the column's values, which each cell
    // gives once per calculation — no copy of the range per formula (see ColView).
    if (n.c1 === n.c2 && n.r2 - n.r1 + 1 >= COLVIEW_MIN) {
      const view = this.views?.get(rk);
      if (view) return view;
      const H = n.r2 - n.r1 + 1;
      const u = this.used(s);
      const to = H <= PAD_LIMIT ? n.r2 : Math.min(n.r2, Math.max(u.rows - 1, n.r1));
      if (this.fillCol(s, n.c1, n.r1, to)) {
        const v = new ColView(this, s, n.c1, n.r1, to, H);
        if (!this.views || this.views.size > 20000) this.views = new Map();
        this.views.set(rk, v);
        return v;
      }
      return this.readRange(n, s); // a cell of it is still being worked out (a circular reference): not kept
    }
    // The same range is read by many formulas (5,000 VLOOKUPs into one table): read it once per calculation and
    // keep it while it's used (the least recently used go first past RANGE_CACHE_CELLS cells). A range read only
    // once (a growing =SUM($B$2:B9) filled down) isn't kept. Not while one of its cells is still being worked out
    // (a circular reference), whose value isn't final yet.
    const ranges = (this.ranges ||= new Map());
    const hit = ranges.get(rk);
    if (hit) { ranges.delete(rk); ranges.set(rk, hit); return hit; }
    const out = this.readRange(n, s);
    let settled = true;
    for (const k of this.busy) {
      const [bs, br, bc] = k.split(':').map(Number);
      if (bs === s && br >= n.r1 && br <= n.r2 && bc >= n.c1 && bc <= n.c2) { settled = false; break; }
    }
    if (!settled) return out;
    const seen = (this.rangeSeen ||= new Set());
    if (!seen.has(rk)) { if (seen.size > 50000) seen.clear(); seen.add(rk); return out; }
    for (const row of out.rows) Object.freeze(row); // shared from now on: nothing may change it
    const cells = out.rows.length * (out.rows[0]?.length || 0);
    ranges.set(rk, out);
    this.rangeCells = (this.rangeCells || 0) + cells;
    for (const [k, x] of ranges) {
      if (this.rangeCells <= RANGE_CACHE_CELLS || k === rk) break;
      ranges.delete(k);
      this.rangeCells -= x.rows.length * (x.rows[0]?.length || 0);
    }
    return out;
  }
  /** The values of column c of sheet s as worked out so far (index = row; undefined: not yet). */
  colArr(s, c) {
    const k = `${s}|${c}`;
    let a = (this.cols ||= new Map()).get(k);
    if (!a) { a = []; this.cols.set(k, a); }
    return a;
  }
  /** Work out rows from … to of column c of sheet s. false if one is still being worked out (circular). */
  fillCol(s, c, from, to) {
    const a = this.colArr(s, c);
    // a.lo … a.hi: a block of rows known to be worked out (so a range growing by a row only works out that row).
    if (a.hi !== undefined && from >= a.lo && to <= a.hi) return true;
    const start = a.hi !== undefined && from >= a.lo && from <= a.hi + 1 ? a.hi + 1 : from;
    // (The used area, which works out every spill of the sheet, only past the typed rows: see readRange.)
    const typed = this.book.sheets[s]?.data?.length || 0;
    let u = null;
    for (let r = start; r <= to; r++) {
      if (a[r] !== undefined) continue;
      if (r >= typed) { u ||= this.used(s); if (r >= u.rows || c >= u.cols) { a[r] = null; continue; } }
      if (this.busy.has(`${s}:${r}:${c}`)) return false;
      a[r] = this.value(s, r, c);
    }
    if (start !== from || a.hi === undefined) { if (a.hi === undefined) a.lo = from; a.hi = Math.max(a.hi ?? to, to); }
    return true;
  }
  /**
   * Running totals and a value index of a column from row `from` down (shared by every range that starts there:
   * =SUM($B$2:B9) and =COUNTIF($A$2:A9,A9) filled down use one each). Made the second time a start is asked
   * for (a one-off range is just read); null past AGG_LIMIT of them.
   */
  aggOf(view) {
    const k = `${view.s}|${view.c}|${view.from}`;
    const aggs = (this.aggs ||= new Map());
    let g = aggs.get(k);
    if (g) return g;
    const seen = (this.aggSeen ||= new Set());
    if (!seen.has(k) || aggs.size >= AGG_LIMIT) { if (seen.size > 50000) seen.clear(); seen.add(k); return null; }
    g = { from: view.from, upTo: view.from - 1, sums: [], cnts: [], errAt: -1, err: null, idx: null, idxUpTo: view.from - 1, arr: view.arr };
    aggs.set(k, g);
    return g;
  }
  /**
   * The result of a formula that isn't in a cell (a conditional format, a validation rule or list source) as if it
   * were in cell (r, c) of sheet si: `raw` is written for `origin` (the rule's top-left cell) and its relative
   * references move with (r, c), as Excel does. Arrays and ranges are returned as they are.
   */
  formulaAt(raw, si, r, c, origin = null) {
    let src = String(raw ?? '');
    if (src[0] !== '=') src = `=${src}`;
    if (origin && (r !== origin.r || c !== origin.c)) src = shiftFormula(src, r - origin.r, c - origin.c);
    const ast = parsed(src.slice(1));
    if (!ast) return ERR.name;
    const prev = this.cur;
    this.cur = { r, c };
    try { return this.eval(ast, si); } catch (e) { return isErr(e) ? e : ERR.value; } finally { this.cur = prev; }
  }
  /** Defined name `v` as seen from sheet si: the sheet's own name of that name wins over the workbook's. */
  nameDef(v, si, sheet) {
    const names = this.book.names;
    if (!names) return null;
    const own = sheet != null ? sheet : this.book.sheets[si]?.name;
    return (own != null && names[scopedNameKey(v, own)]) || names[String(v).toUpperCase()] || null;
  }
  /**
   * The reference an expression gives (a cell, a range, INDEX / OFFSET / INDIRECT / CHOOSE / IF / XLOOKUP
   * returning one, or a ':' between two of them) as a { t: 'ref' | 'range', sheet, … } node; an error if it
   * doesn't give a reference.
   */
  /** INDEX's reference: the area_num-th area (1 by default) of a union (A1:A2,B1:B2); #REF! past the last one. */
  indexArea(a, si) {
    const has = (x) => x && x.t !== 'missing';
    const k = has(a[3]) ? Math.trunc(toNum(scalar(this.eval(a[3], si)))) : 1;
    if (a[0]?.t === 'union') return k >= 1 && k <= a[0].args.length ? a[0].args[k - 1] : ERR.ref;
    return k === 1 ? a[0] : ERR.ref;
  }
  evalRef(n, si) {
    if (!n) return ERR.value;
    const ev = (x) => this.eval(x, si);
    const num = (x) => Math.trunc(toNum(scalar(ev(x))));
    const box = (g) => (g.t === 'ref' ? { r1: g.r, c1: g.c, r2: g.r, c2: g.c } : g);
    const node = (sheet, r1, c1, r2, c2) => (r1 === r2 && c1 === c2 ? { t: 'ref', sheet, r: r1, c: c1 } : { t: 'range', sheet, r1, c1, r2, c2 });
    switch (n.t) {
      case 'ref': case 'range': return n;
      case 'spill': return this.spillRef(n, si);
      case 'name': {
        const def = this.nameDef(n.v, si, n.sheet);
        if (!def) return ERR.name;
        const k = `name:${def.sheet ?? ''}!${n.v}`;
        if (this.busy.has(k)) return ERR.circ;
        const ast = parseFormula(String(def.ref).replace(/^=/, ''));
        if (!ast) return ERR.name;
        this.busy.add(k);
        try { return this.evalRef(ast, si); } finally { this.busy.delete(k); }
      }
      case 'bin': {
        if (n.op !== ':' && n.op !== ' ') return ERR.value;
        const a = this.evalRef(n.a, si); if (isErr(a)) return a;
        const b = this.evalRef(n.b, si); if (isErr(b)) return b;
        const sa = this.sheetSpan(a.sheet, si); const sb = this.sheetSpan(b.sheet, si);
        if (sa.join() !== sb.join()) return ERR.value;
        const x = box(a); const y = box(b);
        if (n.op === ' ') { // the intersection: the cells in both (#NULL! when there are none)
          const r1 = Math.max(x.r1, y.r1); const c1 = Math.max(x.c1, y.c1); const r2 = Math.min(x.r2, y.r2); const c2 = Math.min(x.c2, y.c2);
          return r1 > r2 || c1 > c2 ? ERR.null : node(a.sheet ?? b.sheet, r1, c1, r2, c2);
        }
        return node(a.sheet ?? b.sheet, Math.min(x.r1, y.r1), Math.min(x.c1, y.c1), Math.max(x.r2, y.r2), Math.max(x.c2, y.c2));
      }
      case 'at': { // @range: the one cell in the formula's row (a column) or column (a row)
        const g = this.evalRef(n.a, si);
        return isErr(g) ? g : this.implicitRef(g);
      }
      case 'fn': {
        const name = stripXlfn(n.name);
        const a = n.args;
        if (name === 'INDEX') {
          const area = this.indexArea(a, si);
          if (isErr(area)) return area;
          const base = this.evalRef(area, si);
          if (isErr(base)) return base;
          const g = box(base);
          const h = g.r2 - g.r1 + 1; const w = g.c2 - g.c1 + 1;
          const has = (x) => x && x.t !== 'missing';
          let ri = has(a[1]) ? num(a[1]) : (h === 1 ? 1 : 0); let ci = has(a[2]) ? num(a[2]) : (w === 1 || h === 1 ? 1 : 0);
          if (h === 1 && !has(a[2]) && has(a[1])) { ci = ri; ri = 1; }
          if (ri < 0 || ci < 0 || ri > h || ci > w) return ERR.ref;
          const r1 = ri ? g.r1 + ri - 1 : g.r1; const r2 = ri ? r1 : g.r2;
          const c1 = ci ? g.c1 + ci - 1 : g.c1; const c2 = ci ? c1 : g.c2;
          return node(base.sheet, r1, c1, r2, c2);
        }
        if (name === 'OFFSET') return offsetRef(a, ev, this, si);
        if (name === 'INDIRECT') { const r = indirectNode(a, ev, this); return isErr(r) ? r : r ? this.evalRef(r, si) : ERR.ref; }
        if (name === 'CHOOSE') { const k = num(a[0]); return k >= 1 && k < a.length ? this.evalRef(a[k], si) : ERR.value; }
        if (name === 'IF') { const c = scalar(ev(a[0])); if (isErr(c)) return c; return toBool(c) ? this.evalRef(a[1], si) : a[2] ? this.evalRef(a[2], si) : ERR.value; }
        if (name === 'XLOOKUP') {
          const ret = this.evalRef(a[2], si);
          if (isErr(ret)) return ret;
          const g = box(ret);
          const look = ev(a[1]);
          const lg = grid(look);
          const vertical = lg.length > 1 || (lg[0]?.length || 0) === 1;
          const list = lookupList(look, vertical);
          const mode = a[4] && a[4].t !== 'missing' ? num(a[4]) : 0; const search = a[5] && a[5].t !== 'missing' ? num(a[5]) : 1;
          const needle = scalar(ev(a[0]));
          if (isErr(needle)) return needle;
          const i = xIndex(needle, list, mode, search);
          if (i < 0) return a[3] && a[3].t !== 'missing' ? this.evalRef(a[3], si) : ERR.na;
          return vertical ? node(ret.sheet, g.r1 + i, g.c1, g.r1 + i, g.c2) : node(ret.sheet, g.r1, g.c1 + i, g.r2, g.c1 + i);
        }
        return ERR.value;
      }
      default: return ERR.value;
    }
  }
  /**
   * A1#: the range the formula in A1 spilled over (just A1 when its dynamic-array result is a single value);
   * #REF! when A1 holds no formula that spills (or its spill is blocked), as in Excel.
   */
  spillRef(n, si) {
    const s = this.sheetOf(n.sheet, si);
    const raw = this.raw(s, n.r, n.c);
    if (!(typeof raw === 'string' && raw.length > 1 && raw[0] === '=') || this.quoted(s, n.r, n.c) || !(this.spillsRaw(raw, s) || this.arrayArea(s, n.r, n.c)?.dyn)) return ERR.ref;
    const v = this.value(s, n.r, n.c);
    const sp = this.spills?.get(`${s}:${n.r}:${n.c}`);
    if (sp) {
      const r2 = n.r + sp.rows.length - 1; const c2 = n.c + (sp.rows[0]?.length || 1) - 1;
      return r2 === n.r && c2 === n.c ? { t: 'ref', sheet: n.sheet, r: n.r, c: n.c } : { t: 'range', sheet: n.sheet, r1: n.r, c1: n.c, r2, c2 };
    }
    if (v === ERR.spill || v === ERR.circ) return ERR.ref;
    return isErr(v) ? v : { t: 'ref', sheet: n.sheet, r: n.r, c: n.c };
  }
  readRange(n, s) {
    const H = n.r2 - n.r1 + 1; const W = n.c2 - n.c1 + 1;
    const whole = H * W <= PAD_LIMIT;
    // A small range is read cell by cell (each empty cell sees a spill over it): the used area isn't needed, and
    // working it out here would calculate every spilling formula of the sheet in the middle of this one — one that
    // reads this formula's own spill (=SUM(B1#)) would then wrongly see a circular reference.
    const u = whole ? { rows: Infinity, cols: Infinity } : this.used(s);
    const r2 = whole ? n.r2 : Math.min(n.r2, Math.max(u.rows - 1, n.r1));
    const c2 = whole ? n.c2 : Math.min(n.c2, Math.max(u.cols - 1, n.c1));
    if ((r2 - n.r1 + 1) * (c2 - n.c1 + 1) > 2_000_000) throw ERR.num;
    const rows = [];
    for (let r = n.r1; r <= r2; r++) {
      const row = [];
      if (r >= u.rows) for (let c = n.c1; c <= c2; c++) row.push(null);
      else for (let c = n.c1; c <= c2; c++) row.push(c >= u.cols ? null : this.value(s, r, c));
      rows.push(row);
    }
    return { rows, r1: n.r1, c1: n.c1, si: s, h: H, w: W };
  }
  eval(n, si) {
    switch (n.t) {
      case 'num': case 'str': case 'bool': return n.v;
      case 'err': return n.v;
      case 'missing': return null;
      case 'ref': {
        const span = this.sheetSpan(n.sheet, si);
        if (span.length > 1) return this.rangeValues({ t: 'range', sheet: n.sheet, r1: n.r, c1: n.c, r2: n.r, c2: n.c }, si);
        return this.value(span[0], n.r, n.c);
      }
      case 'range': return this.rangeValues(n, si);
      case 'spill': { const g = this.spillRef(n, si); return isErr(g) ? g : this.eval(g, si); }
      case 'at': return this.implicit(n.a, si);
      case 'union': { // (A1:A2,B5) used as a value: every cell of its areas in one row (SUM, COUNT… read them all)
        const row = [];
        for (const a of n.args) {
          const g = this.evalRef(a, si);
          if (isErr(g)) return g;
          if (g.t !== 'ref' && g.t !== 'range') return ERR.value;
          const v = this.eval(g, si);
          if (v instanceof ColView) for (let r = v.from; r <= v.to; r++) row.push(v.arr[r] ?? null);
          else if (isArr(v)) for (const rr of v.rows) row.push(...rr);
          else row.push(v);
        }
        return { rows: [row] };
      }
      case 'call': return callLambda(this, this.eval(n.f, si), this.lambdaArgs(n.args, si));
      case 'arr': return { rows: n.rows };
      case 'name': {
        if (n.v === 'TRUE' || n.v === 'FALSE') return n.v === 'TRUE';
        // LET's own names come first (innermost LET wins).
        for (let k = (this.scopes?.length || 0) - 1; k >= 0; k--) if (this.scopes[k].has(n.v)) return this.scopes[k].get(n.v);
        // Defined names (Formulas → Name Manager): book.names[UPPER] = { name, ref } — a reference or a formula;
        // a name kept for one sheet ({ sheet }) is found first on that sheet.
        const def = this.nameDef(n.v, si, n.sheet);
        if (!def) return ERR.name;
        const k = `name:${def.sheet ?? ''}!${n.v}`;
        if (this.busy.has(k)) return ERR.circ;
        const ast = parseFormula(String(def.ref).replace(/^=/, ''));
        if (!ast) return ERR.name;
        this.busy.add(k);
        try { return this.eval(ast, si); } finally { this.busy.delete(k); }
      }
      // Operators work element by element on ranges and arrays (=SUM(A1:A3*2), =SUMPRODUCT((A1:A3>1)*B1:B3)).
      // Unary + changes nothing (=+"a" is "a", as in Excel); unary - makes a number.
      case 'un': { const v0 = this.eval(n.a, si); return n.op === '+' ? v0 : lift1(v0, (v) => -toNum(v)); }
      case 'pct': return lift1(this.eval(n.a, si), (v) => toNum(v) / 100);
      case 'bin': {
        if (n.op === ':' || n.op === ' ') { const g = this.evalRef(n, si); return isErr(g) ? g : this.eval(g, si); }
        return lift2(this.eval(n.a, si), this.eval(n.b, si), (a, b) => binop(n.op, a, b));
      }
      case 'fn': {
        const f = FUNCS[n.name] || FUNCS[stripXlfn(n.name)];
        if (!f) {
          // A LAMBDA kept in a LET name or a defined name (Name Manager), called like a function: =MYFN(2).
          const fv = this.eval({ t: 'name', v: n.name }, si);
          return fv instanceof Lambda ? callLambda(this, fv, this.lambdaArgs(n.args, si)) : ERR.name;
        }
        if (f.lazy) return f.fn(n.args, (x) => this.eval(x, si), this, si);
        const name = stripXlfn(n.name);
        const lift = LIFT[name];
        // SUM-like functions skip text and logicals in a referenced cell (=SUM(A1,B1) with A1 "N/A"), as they do in
        // ranges; only values typed into the formula are converted. A single-cell reference is passed as a 1×1 range.
        const asRange = REF_AS_RANGE.has(name);
        // SUMIF / AVERAGEIF with a sum range of another size (=SUMIF(A1:A4,">2",B1)): Excel uses the range of the
        // criteria range's size that starts at the sum range's top-left cell.
        let argNodes = (name === 'SUMIF' || name === 'AVERAGEIF') && n.args.length >= 3 ? this.fitSumRange(n.args, si) : n.args;
        if (name === 'INDEX' && (n.args.length >= 4 || n.args[0]?.t === 'union')) { // INDEX((A1:A2,B1:B2), row, col, area_num): that area
          const area = this.indexArea(n.args, si);
          if (isErr(area)) return area;
          argNodes = [area, ...n.args.slice(1, 3)];
        }
        const args = argNodes.map((a, i) => (asRange && !lift?.includes(i) ? this.refArg(a, si) : this.eval(a, si)));
        // A range or array where the function takes one value: worked out item by item (=SUMPRODUCT(LEN(A1:A3))).
        if (lift) { const at = lift.filter((i) => isArr(args[i])); if (at.length) return liftCall(f.fn, args, at); }
        return f.fn(...args);
      }
      default: return ERR.value;
    }
  }
  /**
   * Implicit intersection (=@A1:A9, SINGLE): a range gives its cell in the formula's row (a column) or column (a
   * row) — #VALUE! when there's none —, an array its first item, a single value itself.
   */
  implicit(a, si) {
    let g = null;
    if (refNode(a)) { try { g = this.evalRef(a, si); } catch (e) { passDeep(e); g = null; } }
    if (g && !isErr(g) && (g.t === 'ref' || g.t === 'range')) return this.implicitCell(g, si);
    const v = this.eval(a, si);
    return isArr(v) ? firstOf(v) ?? null : v;
  }
  /** The cell of reference g that implicit intersection picks, as a value. */
  implicitCell(g, si) {
    const x = this.implicitRef(g);
    return isErr(x) ? x : this.eval(x, si);
  }
  /** The cell (a ref node) of reference g that implicit intersection picks, or #VALUE!. */
  implicitRef(g) {
    if (g.t === 'ref') return g;
    const cur = this.cur || { r: 0, c: 0 };
    const pick = (lo, hi, at) => (lo === hi ? lo : at >= lo && at <= hi ? at : -1);
    const r = pick(g.r1, g.r2, cur.r); const c = pick(g.c1, g.c2, cur.c);
    return r < 0 || c < 0 ? ERR.value : { t: 'ref', sheet: g.sheet, r, c };
  }
  /**
   * An argument of a SUM-like function: a reference (typed, or given by INDEX / OFFSET / INDIRECT / CHOOSE / IF)
   * to one cell comes as a 1×1 range, so text and logicals in it are skipped as in any range.
   */
  refArg(a, si) {
    const v = this.eval(a, si);
    if (isArr(v)) return v;
    if (a.t === 'ref') return { rows: [[v]] };
    if (a.t === 'fn' && REF_FNS.has(stripXlfn(a.name))) {
      let g = null;
      try { g = this.evalRef(a, si); } catch (e) { passDeep(e); }
      if (g && (g.t === 'ref' || g.t === 'range')) return { rows: [[v]] };
    }
    return v;
  }
  /**
   * SUMIF / AVERAGEIF's arguments with the sum range (args[2]) resized to the criteria range's size from its
   * top-left cell, as Excel does when they differ; the arguments unchanged when either isn't a reference.
   */
  fitSumRange(args, si) {
    const isRefNode = (x) => x && (x.t === 'ref' || x.t === 'range' || x.t === 'name' || (x.t === 'bin' && x.op === ':') || (x.t === 'fn' && REF_FNS.has(stripXlfn(x.name))));
    if (!isRefNode(args[0]) || !isRefNode(args[2])) return args;
    let a; let b;
    try { a = this.evalRef(args[0], si); b = this.evalRef(args[2], si); } catch (e) { passDeep(e); return args; }
    if (!a || !b || isErr(a) || isErr(b)) return args;
    const box = (g) => (g.t === 'ref' ? { r1: g.r, c1: g.c, r2: g.r, c2: g.c } : g);
    const ga = box(a); const gb = box(b);
    const h = ga.r2 - ga.r1 + 1; const w = ga.c2 - ga.c1 + 1;
    if (gb.r2 - gb.r1 + 1 === h && gb.c2 - gb.c1 + 1 === w) return args;
    const r2 = Math.min(MAX_ROWS - 1, gb.r1 + h - 1); const c2 = Math.min(MAX_COLS - 1, gb.c1 + w - 1);
    const fitted = r2 === gb.r1 && c2 === gb.c1 ? { t: 'ref', sheet: b.sheet, r: gb.r1, c: gb.c1 } : { t: 'range', sheet: b.sheet, r1: gb.r1, c1: gb.c1, r2, c2 };
    const out = args.slice(); out[2] = fitted;
    return out;
  }
  /** A LAMBDA call's argument values (an empty argument, =F(1,), is left out: ISOMITTED is TRUE for it). */
  lambdaArgs(args, si) { return args.map((a) => (a.t === 'missing' ? OMITTED : this.eval(a, si))); }
}

Engine.filterHook = null;
/** DOLLAR()'s currency symbol when the workbook doesn't set one (book.currency). */
Engine.currency = '₱';
/** Let SUBTOTAL know which rows a sheet's AutoFilter hides: fn(engine, si) → iterable of row indexes. */
export const setFilterHook = (fn) => { Engine.filterHook = fn; };

/** Key of a defined name kept for one sheet in book.names ("SHEET1!TOTAL"); workbook names are keyed "TOTAL". */
export const scopedNameKey = (name, sheet) => (sheet == null || sheet === '' ? String(name).toUpperCase() : `${String(sheet).toUpperCase()}!${String(name).toUpperCase()}`);

/** Ranges of one column at least this tall are read in place (ColView) rather than copied. */
const COLVIEW_MIN = 32;
/** Cells of copied ranges an Engine keeps at most (the least recently used go first). */
const RANGE_CACHE_CELLS = 1_500_000;
/** Running-total / index tables an Engine keeps at most (one per column and starting row). */
const AGG_LIMIT = 4000;

/**
 * A range of one column (B2:B9000, A:A) read in place from its column's values: { rows } is only built when a
 * function needs it; SUM, COUNT, COUNTIF(S), SUMIF(S), AVERAGEIF(S), MAXIFS / MINIFS and the lookups read it as
 * it is. h is its real height (A:A is 1,048,576 rows; only the used part is read, the rest is blank).
 */
class ColView {
  constructor(eng, s, c, from, to, h) {
    this.eng = eng; this.s = s; this.c = c; this.from = from; this.to = to; this.h = h; this.w = 1;
    this.r1 = from; this.c1 = c; this.si = s;
    this.arr = eng.colArr(s, c);
  }
  get n() { return this.to - this.from + 1; }
  /** Item i (0-based): its value, null for a blank (also past the part that was read). */
  at(i) { return i >= 0 && i <= this.to - this.from ? this.arr[this.from + i] ?? null : null; }
  /** The values read, as a list (kept for lookups unless the Engine already keeps too many). */
  list() {
    if (this._list) return this._list;
    const out = this.arr.slice(this.from, this.to + 1);
    for (let i = 0; i < out.length; i++) if (out[i] === undefined) out[i] = null;
    if (this.eng.keep(out.length)) this._list = out;
    return out;
  }
  get rows() {
    if (this._rows) return this._rows;
    const rows = new Array(this.n);
    for (let i = 0; i < rows.length; i++) rows[i] = Object.freeze([this.arr[this.from + i] ?? null]);
    if (this.eng.keep(rows.length)) this._rows = rows;
    return rows;
  }
}
/** May the Engine keep `n` more cells of copies made for column views? */
Engine.prototype.keep = function keep(n) {
  this.kept = (this.kept || 0) + n;
  return this.kept <= RANGE_CACHE_CELLS;
};
/** Totals of numbers (and the first error) of a column from agg.from down to row `to`. */
function aggExtend(g, to) {
  for (let r = g.upTo + 1; r <= to; r++) {
    const v = g.arr[r];
    const k = r - g.from;
    const prevS = k ? g.sums[k - 1] : 0; const prevC = k ? g.cnts[k - 1] : 0;
    if (typeof v === 'number') { g.sums.push(prevS + v); g.cnts.push(prevC + 1); } else { g.sums.push(prevS); g.cnts.push(prevC); }
    if (g.errAt < 0 && isErr(v)) { g.errAt = r; g.err = v; }
  }
  if (to > g.upTo) g.upTo = to;
}
/** The value index (see cellKeys) of a column from agg.from down to row `to`: key → rows, in order. */
function aggIndex(g, to) {
  g.idx ||= new Map();
  for (let r = g.idxUpTo + 1; r <= to; r++) {
    for (const k of cellKeys(g.arr[r])) { const list = g.idx.get(k); if (list) list.push(r); else g.idx.set(k, [r]); }
  }
  if (to > g.idxUpTo) g.idxUpTo = to;
}
/** How many of the sorted rows `list` are ≤ to. */
const countUpTo = (list, to) => { let lo = 0; let hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m] <= to) lo = m + 1; else hi = m; } return lo; };
/**
 * Keys a value is indexed under. Numbers n:, text s: (lower case) plus t: / tb: when the text reads as a number /
 * TRUE or FALSE, logicals b: and sb: (their text) — so an equality criterion or an exact lookup becomes a look-up of
 * a few keys (see critKeys, lookupKey).
 */
function cellKeys(v) {
  if (typeof v === 'number') return [`n:${r15(v)}`];
  if (typeof v === 'string') {
    const l = literal(v);
    if (typeof l === 'number') return [`s:${v.toLowerCase()}`, `t:${r15(l)}`];
    if (typeof l === 'boolean') return [`s:${v.toLowerCase()}`, `tb:${l ? 1 : 0}`];
    return [`s:${v.toLowerCase()}`];
  }
  if (typeof v === 'boolean') return [`b:${v ? 1 : 0}`, `sb:${v ? 'true' : 'false'}`];
  return [];
}
/** The keys a COUNTIF-style criterion matches when it's a plain "equals" (5, "abc", "=x", TRUE); null otherwise. */
function critKeys(crit) {
  if (isErr(crit)) throw crit;
  if (typeof crit === 'number') return [`n:${r15(crit)}`, `t:${r15(crit)}`];
  if (typeof crit === 'boolean') return [`b:${crit ? 1 : 0}`, `tb:${crit ? 1 : 0}`];
  if (crit == null) return null;
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/s.exec(String(crit));
  if (m[1] && m[1] !== '=') return null;
  const rhs = m[2];
  if (rhs === '') return null;
  if (critError(rhs)) return null; // "#N/A": the error cells, which aren't indexed
  const num = critNumber(rhs);
  if (typeof num === 'number') return [`n:${r15(num)}`, `t:${r15(num)}`];
  if (/[*?~]/.test(rhs)) return null;
  return [`s:${rhs.toLowerCase()}`, `sb:${rhs.toLowerCase()}`];
}
/** The key an exact lookup (VLOOKUP …, FALSE / MATCH …, 0 / XLOOKUP) of `needle` finds; null for wildcards. */
function lookupKey(needle) {
  if (typeof needle === 'number') return `n:${r15(needle)}`;
  if (typeof needle === 'boolean') return `b:${needle ? 1 : 0}`;
  if (typeof needle === 'string' && !/[*?]/.test(needle)) return `s:${needle.toLowerCase()}`;
  return null;
}
/** Offsets (0-based, in order) of a column view's items matching keys, or null when not indexed (yet). */
function viewMatches(view, keys) {
  const g = view.eng.aggOf(view);
  if (!g) return null;
  aggIndex(g, view.to);
  const lists = keys.map((k) => g.idx.get(k)).filter(Boolean);
  const out = [];
  for (const list of lists) { const n = countUpTo(list, view.to); for (let i = 0; i < n; i++) out.push(list[i] - view.from); }
  if (lists.length > 1) out.sort((x, y) => x - y);
  return out;
}
/** Value (i, j) of a range or array without copying it (null for a blank past what was read). */
const valAt = (a, i, j) => (a instanceof ColView ? (j === 0 ? a.at(i) : undefined) : isArr(a) ? itemAt(a, i, j) : i === 0 && j === 0 ? a : undefined);
/** The list a lookup searches: a column view's values, or column 0 / row 0 of a grid (kept per grid). */
const colMemo = new WeakMap();
function lookupList(a, vertical) {
  if (a instanceof ColView) return vertical ? a.list() : [a.at(0)];
  const g = grid(a);
  if (!vertical) return g[0] || [];
  let l = colMemo.get(g);
  if (!l) { l = g.map((r) => r[0]); colMemo.set(g, l); }
  return l;
}
/** Exact-match index of a lookup list (kept per list): key → [first, last] position. */
const listIdx = new WeakMap();
function exactPos(list, needle, last = false) {
  const k = lookupKey(needle);
  if (k == null || list.length < COLVIEW_MIN) return undefined;
  let idx = listIdx.get(list);
  if (!idx) {
    idx = new Map();
    list.forEach((v, i) => { const key = v === null || v === undefined ? undefined : cellKeys(v)[0]; if (key === undefined) return; const e = idx.get(key); if (e) e[1] = i; else idx.set(key, [i, i]); });
    listIdx.set(list, idx);
  }
  const e = idx.get(k);
  return e ? e[last ? 1 : 0] : -1;
}

/** An array used as a single value: its first item. */
const firstOf = (v) => (v instanceof ColView ? v.at(0) : v && typeof v === 'object' && v.rows ? v.rows[0]?.[0] ?? null : v);
const scalar = firstOf;
const isArr = (v) => !!(v && typeof v === 'object' && (v instanceof ColView || v.rows));
/** Formulas using these functions spill their array result over the cells below / right. */
const SPILL_FN_RE = /\b(UNIQUE|FILTER|SEQUENCE|SORT|SORTBY|TRANSPOSE|FREQUENCY|MMULT|TREND|VSTACK|HSTACK|TOCOL|TOROW|TAKE|DROP|CHOOSECOLS|CHOOSEROWS|TEXTSPLIT|EXPAND|WRAPROWS|WRAPCOLS|RANDARRAY|MODE\.MULT|MAP|REDUCE|SCAN|BYROW|BYCOL|MAKEARRAY|MINVERSE|MUNIT|LINEST)\s*\(/i;
/** A spill reference (A1#, Sheet2!$B$3#) in a formula's text: its result spills like the range it refers to. */
const SPILL_REF_RE = /[A-Za-z]\$?\d{1,7}#/;
/** An array's real size (a whole-column range is read only as far as the used area, but is 1,048,576 rows). */
const dims = (a) => (isArr(a) ? { h: a.h ?? a.rows.length, w: a.w ?? (a.rows[0]?.length || 0) } : { h: 1, w: 1 });
/** Blank cells of a range past the part that was read (they count for COUNTBLANK, COUNTIF(…, "")…). */
const virtualBlanks = (a) => {
  if (!isArr(a)) return 0;
  const { h, w } = dims(a);
  if (a instanceof ColView) return Math.max(0, h - a.n);
  let n = 0; for (const row of a.rows) n += row.length;
  return Math.max(0, h * w - n);
};
/** Item (i, j) of an array, null for a blank past the part that was read, undefined outside it. */
const itemAt = (a, i, j) => {
  if (!isArr(a)) return i === 0 && j === 0 ? a : undefined;
  if (a instanceof ColView) return j === 0 && i >= 0 && i < a.h ? a.at(i) : undefined;
  const v = a.rows[i]?.[j];
  if (v !== undefined) return v;
  const { h, w } = dims(a);
  return i < h && j < w ? null : undefined;
};
/** An array with f applied to each item (keeping its real size). */
const mapItems = (a, f) => { const { h, w } = dims(a); return { rows: a.rows.map((row, i) => row.map((x, j) => f(x, i, j))), h, w }; };
/** Item (i, j) of v broadcast like Excel (a single value / row / column repeats); #N/A outside it. */
const pickItem = (v, i, j) => { if (!isArr(v)) return v; const d = dims(v); const x = itemAt(v, d.h === 1 ? 0 : i, d.w === 1 ? 0 : j); return x === undefined ? ERR.na : x; };
// Signals that a chain of formulas got too long for the stack (see Engine.value), passed up through every
// try / catch that would otherwise turn it into an error value.
const DEEP = { deep: true };
const DEPTH_LIMIT = 200;
const PAD_LIMIT = 4096;
const passDeep = (e) => { if (e === DEEP || isOverflow(e)) throw DEEP; };

/* LAMBDA values: parameters, body, the sheet it was written on and the LET names it can see. */
class Lambda {
  constructor(params, body, si, scopes) { this.params = params; this.body = body; this.si = si; this.scopes = scopes; }
}
/** An argument left empty in a LAMBDA call (=F(1,)): ISOMITTED says TRUE for it. */
const OMITTED = Object.freeze({ omitted: true });
/** Calls deeper than this (a LAMBDA that calls itself without end) give #NUM!. */
const LAMBDA_DEPTH = 150;
/** Call LAMBDA value `fn` with argument values `vals` (#VALUE! for a wrong number of them, as in Excel). */
function callLambda(eng, fn, vals) {
  if (isErr(fn)) return fn;
  if (!(fn instanceof Lambda)) return ERR.value;
  if (vals.length !== fn.params.length) return ERR.value;
  const scope = new Map();
  scope.omitted = new Set();
  fn.params.forEach((p, i) => {
    if (vals[i] === OMITTED) { scope.set(p, null); scope.omitted.add(p); } else scope.set(p, vals[i]);
  });
  if ((eng.lambdaDepth || 0) >= LAMBDA_DEPTH) return ERR.num;
  const saved = eng.scopes;
  eng.scopes = [...fn.scopes, scope];
  eng.lambdaDepth = (eng.lambdaDepth || 0) + 1;
  try { return eng.eval(fn.body, fn.si); } finally { eng.scopes = saved; eng.lambdaDepth -= 1; }
}
/** One item of a LAMBDA helper's result (MAP, SCAN, BYROW…): an array there is #CALC!, as in Excel (1×1 is its value). */
const lambdaItem = (v) => {
  if (v instanceof Lambda) return ERR.calc;
  if (!isArr(v)) return v ?? 0;
  const d = dims(v);
  return d.h === 1 && d.w === 1 ? itemAt(v, 0, 0) ?? 0 : ERR.calc;
};
/** The part of an array that was read (a whole column stops at the used area): { h, w }. */
const readDims = (a) => (a instanceof ColView ? { h: a.n, w: 1 } : isArr(a) ? { h: a.rows.length, w: a.rows[0]?.length || 0 } : { h: 1, w: 1 });
/** The LAMBDA given as a helper's last argument, or the error to return. */
const lambdaArg = (v) => (v instanceof Lambda ? v : isErr(v) ? v : ERR.value);

/** x^y as Excel works it out: 0^0 is #NUM!, 0 to a negative power #DIV/0!, a negative to a fraction #NUM!. */
function power(x, y) {
  if (x === 0 && y === 0) return ERR.num;
  if (x === 0 && y < 0) return ERR.div0;
  const v = x ** y;
  return Number.isFinite(v) ? v : ERR.num;
}
function binop(op, a, b) {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  switch (op) {
    case '+': return toNum(a) + toNum(b);
    case '-': return toNum(a) - toNum(b);
    case '*': return toNum(a) * toNum(b);
    case '/': { const d = toNum(b); if (d === 0) return ERR.div0; return toNum(a) / d; }
    case '^': return power(toNum(a), toNum(b));
    case '&': return toStr(a) + toStr(b);
    default: return compare(a, b, op);
  }
}
const safe = (f) => { try { return f(); } catch (e) { passDeep(e); if (isErr(e)) return e; return ERR.value; } };
function lift1(a, f) {
  if (!isArr(a)) return f(a);
  const { h, w } = dims(a);
  return { rows: a.rows.map((row) => row.map((x) => safe(() => (isErr(x) ? x : f(x))))), h, w };
}
/** Element-wise a op b; a single row / column (or value) is repeated to match the other, as Excel broadcasts. */
function lift2(a, b, f) {
  if (!isArr(a) && !isArr(b)) return f(a, b);
  const da = dims(a); const db = dims(b);
  const H = Math.max(da.h, db.h); const W = Math.max(da.w, db.w);
  // Only the part that was read is worked out (a whole column stops at the used area); the size stays the real one.
  const ra = isArr(a) ? a.rows : [[a]]; const rb = isArr(b) ? b.rows : [[b]];
  const R = Math.min(H, Math.max(da.h === 1 ? 1 : ra.length, db.h === 1 ? 1 : rb.length));
  const C = Math.min(W, Math.max(da.w === 1 ? 1 : ra[0]?.length || 0, db.w === 1 ? 1 : rb[0]?.length || 0));
  const pa = itemGetter(a, da); const pb = itemGetter(b, db);
  const rows = new Array(R);
  for (let i = 0; i < R; i++) {
    const row = new Array(C);
    for (let j = 0; j < C; j++) {
      const x = pa(i, j); const y = pb(i, j);
      if (x === undefined || y === undefined) { row[j] = ERR.na; continue; }
      try { row[j] = f(x, y); } catch (e) { passDeep(e); row[j] = isErr(e) ? e : ERR.value; }
    }
    rows[i] = row;
  }
  return R === H && C === W ? { rows } : { rows, h: H, w: W };
}
/**
 * (i, j) → item of v broadcast as Excel does (a single row / column repeats): the value, null for a blank past the
 * part that was read, undefined outside v. The same as itemAt with the broadcasting, without its checks per item.
 */
function itemGetter(v, d) {
  if (!isArr(v)) return () => v;
  const oneRow = d.h === 1; const oneCol = d.w === 1;
  if (v instanceof ColView) {
    const { arr, from } = v; const n = v.n; const h = d.h;
    return (i, j) => {
      const y = oneRow ? 0 : i;
      if ((oneCol ? 0 : j) !== 0 || y < 0 || y >= h) return undefined;
      return y < n ? arr[from + y] ?? null : null;
    };
  }
  const { rows } = v; const { h, w } = d;
  return (i, j) => {
    const y = oneRow ? 0 : i; const x = oneCol ? 0 : j;
    const val = rows[y]?.[x];
    if (val !== undefined) return val;
    return y < h && x < w ? null : undefined;
  };
}
/**
 * Function f called item by item over the arrays at argument positions `at` (positions where it takes a single
 * value, see LIFT), broadcast as Excel does (a single row / column repeats); #N/A where they don't line up.
 */
function liftCall(f, args, at) {
  const ds = at.map((k) => dims(args[k]));
  const H = Math.max(...ds.map((d) => d.h)); const W = Math.max(...ds.map((d) => d.w));
  // Only the part that was read is worked out (a whole column stops at the used area); the size stays the real one.
  const read = (k) => { const a = args[k]; return a instanceof ColView ? [a.n, 1] : [a.rows.length, a.rows[0]?.length || 0]; };
  const R = Math.min(H, Math.max(...at.map((k, x) => (ds[x].h === 1 ? 1 : read(k)[0]))));
  const C = Math.min(W, Math.max(...at.map((k, x) => (ds[x].w === 1 ? 1 : read(k)[1]))));
  const rows = [];
  for (let i = 0; i < R; i++) {
    const row = [];
    for (let j = 0; j < C; j++) {
      const call = args.slice();
      let miss = false;
      at.forEach((k, x) => { const v = itemAt(args[k], ds[x].h === 1 ? 0 : i, ds[x].w === 1 ? 0 : j); if (v === undefined) miss = true; call[k] = v; });
      const v = miss ? ERR.na : f(...call);
      row.push(isArr(v) ? firstOf(v) : v);
    }
    rows.push(row);
  }
  return R === H && C === W ? { rows } : { rows, h: H, w: W };
}
/** Is the node a range or array constant of more than one cell? */
const multiCell = (n) => (n?.t === 'range' ? n.r2 > n.r1 || n.c2 > n.c1 : n?.t === 'arr' ? n.rows.length > 1 || (n.rows[0]?.length || 0) > 1 : false);
/** The size of a typed range or array constant ({ h, w }), null for anything else. */
const shapeOf = (n) => (n?.t === 'range' ? { h: n.r2 - n.r1 + 1, w: n.c2 - n.c1 + 1 } : n?.t === 'arr' ? { h: n.rows.length, w: n.rows[0]?.length || 0 } : null);
const given = (x) => !!x && x.t !== 'missing';
/** The text constants inside an expression (to see whether INDIRECT's text can name a range). */
const textsIn = (n, out = []) => {
  if (!n || typeof n !== 'object') return out;
  if (n.t === 'str') out.push(n.v);
  for (const k of ['a', 'b']) if (n[k]) textsIn(n[k], out);
  if (n.args) n.args.forEach((x) => textsIn(x, out));
  return out;
};
const ONE_CELL_TEXT = /^(?:[^!]*!)?\$?[A-Za-z]{1,3}\$?\d{1,7}$/;
/**
 * Can expression n give an array of more than one cell (so that, as a formula's result, it spills as in Excel 365)?
 * A range or array constant, an operator or a function worked out over one, IF / CHOOSE / IFERROR… passing one on,
 * OFFSET / INDIRECT / INDEX / XLOOKUP returning a range, ROW / COLUMN of several rows / columns. `named(n, call)`
 * says whether a defined name (or a LAMBDA kept in one, when call) can.
 */
function mayArray(n, named) {
  if (!n) return false;
  switch (n.t) {
    case 'range': case 'arr': return multiCell(n);
    case 'spill': case 'call': return true;
    case 'name': return !!named && named(n, false);
    case 'bin': return n.op === ':' || mayArray(n.a, named) || mayArray(n.b, named);
    case 'un': case 'pct': return mayArray(n.a, named);
    case 'fn': return fnMayArray(n, named);
    default: return false;
  }
}
function fnMayArray(n, named) {
  const name = stripXlfn(n.name);
  const a = n.args;
  const m = (x) => mayArray(x, named);
  if (!FUNCS[name]) return !!named && named({ t: 'name', v: name }, true);
  const lift = LIFT[name];
  if (lift && lift.some((k) => m(a[k]))) return true;
  switch (name) {
    case 'IF': case 'IFS': case 'IFERROR': case 'IFNA': case 'SWITCH': case 'CHOOSE': case 'LET': return a.some(m);
    case 'INDEX': {
      // INDEX(range, 0, n) / INDEX(range, n, 0) / INDEX(2-D range, n): a whole column or row.
      const zero = (x) => !given(x) || (x.t === 'num' && x.v === 0);
      const d = shapeOf(a[0]);
      if (!d) return m(a[0]) && (zero(a[1]) || zero(a[2]));
      let ri = given(a[1]) ? (zero(a[1]) ? 0 : 1) : (d.h === 1 ? 1 : 0);
      let ci = given(a[2]) ? (zero(a[2]) ? 0 : 1) : (d.w === 1 || d.h === 1 ? 1 : 0);
      if (d.h === 1 && !given(a[2]) && given(a[1])) { ci = ri; ri = 1; }
      return (ri === 0 && d.h > 1) || (ci === 0 && d.w > 1);
    }
    case 'OFFSET': return m(a[0]) || [a[3], a[4]].some((x) => given(x) && !(x.t === 'num' && x.v === 1));
    case 'INDIRECT': {
      const x = a[0];
      if (!given(x)) return false;
      if (x.t === 'str') return !ONE_CELL_TEXT.test(x.v.trim());
      const texts = textsIn(x);
      return !texts.length || texts.some((s) => s.includes(':'));
    }
    case 'ROW': case 'COLUMN': {
      const x = a[0];
      if (x?.t === 'range') return name === 'ROW' ? x.r2 > x.r1 : x.c2 > x.c1;
      return given(x) && x.t !== 'ref' && m(x);
    }
    case 'XLOOKUP': {
      // The return array is 2-D (a whole row / column comes back), or a column given for a lookup along a row.
      const look = shapeOf(a[1]); const ret = shapeOf(a[2]);
      if (!ret) return m(a[2]) || m(a[3]);
      if (ret.h > 1 && ret.w > 1) return true;
      if (look && look.h === 1 && look.w > 1 && ret.h > 1) return true;
      if (look && look.w === 1 && look.h > 1 && ret.w > 1) return true;
      return m(a[3]);
    }
    default: return false;
  }
}
/** Formulas that can't hold an array result at all (quick test before parsing): no range, array, A1#, OFFSET… */
const MAYBE_ARRAY_RE = /[:{#]|\b(?:OFFSET|INDIRECT|LAMBDA)\s*\(/i;
/**
 * Does the formula `raw` (with its "=") spill its array result over the cells below / right? `named` (see
 * mayArray) is given when the workbook has defined names.
 */
function spillsRaw(raw, named) {
  if (SPILL_FN_RE.test(raw) || SPILL_REF_RE.test(raw)) return true;
  if (!named && !MAYBE_ARRAY_RE.test(raw)) return false;
  if (singleScalarCall(raw)) return false;
  return mayArray(parsed(raw.slice(1)), named);
}
/** Functions whose result can be an array when an argument is one (see fnMayArray). */
const ARRAY_PASS_FNS = new Set(['IF', 'IFS', 'IFERROR', 'IFNA', 'SWITCH', 'CHOOSE', 'LET', 'INDEX', 'OFFSET', 'INDIRECT', 'ROW', 'COLUMN', 'XLOOKUP']);
/**
 * Is the formula one call of a function that always gives a single value (=COUNTIF($A$2:A2,A2), =SUM(A:A))? A
 * quick test on the text, so that the anchors of a big sheet aren't found by parsing every formula.
 */
function singleScalarCall(raw) {
  const m = /^=\s*([A-Za-z_][\w.]*)\(/.exec(raw);
  if (!m) return false;
  const name = stripXlfn(m[1]).toUpperCase();
  if (!FUNCS[name] || LIFT[name] || ARRAY_PASS_FNS.has(name)) return false;
  let depth = 0; let quoted = false;
  for (let i = m[0].length - 1; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '"') quoted = !quoted;
    else if (quoted) continue;
    else if (ch === '(') depth++;
    else if (ch === ')' && --depth === 0) return raw.slice(i + 1).trim() === '';
  }
  return false;
}

/**
 * The order of two values as Excel's = < > operators see them: -1, 0 or 1 (numbers < text < logicals; text ignores
 * case). Only a truly empty cell (null) takes the other side's type (0, "" or FALSE); a "" text is text, so it is
 * never equal to 0 and is greater than any number.
 */
export function compareOrder(a, b) {
  let x = a ?? null; let y = b ?? null;
  if (x === null) x = y === null ? '' : typeof y === 'number' ? 0 : typeof y === 'boolean' ? false : '';
  if (y === null) y = typeof x === 'number' ? 0 : typeof x === 'boolean' ? false : '';
  const tx = typeof x;
  if (tx === typeof y) {
    if (tx === 'number') {
      if (x === y) return 0;
      // Rounding to 15 digits can only make numbers this close equal: others compare as they are (no rounding).
      if (Math.abs(x - y) > 2e-14 * Math.max(Math.abs(x), Math.abs(y))) return x < y ? -1 : 1;
      const p = r15(x); const q = r15(y); return p < q ? -1 : p > q ? 1 : 0;
    }
    if (tx === 'string') { if (x === y) return 0; const p = x.toLowerCase(); const q = y.toLowerCase(); return p < q ? -1 : p > q ? 1 : 0; }
    return x < y ? -1 : x > y ? 1 : 0;
  }
  const rank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2); // numbers < text < booleans
  return rank(x) - rank(y);
}
/** Compare two values as Excel's = < > operators do (see compareOrder). */
export function compare(a, b, op) {
  const c = compareOrder(a, b);
  switch (op) {
    case '=': return c === 0;
    case '<>': return c !== 0;
    case '<': return c < 0;
    case '>': return c > 0;
    case '<=': return c <= 0;
    case '>=': return c >= 0;
    default: return undefined;
  }
}

/* ---------------- Functions ---------------- */

/** All values of the arguments, flattened (ranges row by row). */
function flat(args) {
  const out = [];
  for (const a of args) {
    if (a instanceof ColView) for (let r = a.from; r <= a.to; r++) out.push({ v: a.arr[r] ?? null, fromRange: true });
    else if (a && typeof a === 'object' && a.rows) for (const row of a.rows) for (const v of row) out.push({ v, fromRange: true });
    else out.push({ v: a, fromRange: false });
  }
  return out;
}
/** Numbers for SUM-like functions: text and booleans inside ranges are skipped; typed arguments are converted. */
function nums(args) {
  const out = [];
  for (const a of args) {
    if (a instanceof ColView) {
      for (let r = a.from; r <= a.to; r++) { const v = a.arr[r]; if (typeof v === 'number') out.push(v); else if (isErr(v)) throw v; }
    } else if (a && typeof a === 'object' && a.rows) {
      for (const row of a.rows) for (const v of row) { if (typeof v === 'number') out.push(v); else if (isErr(v)) throw v; }
    } else if (isErr(a)) throw a;
    else if (a !== null && a !== undefined) out.push(toNum(a));
  }
  return out;
}
/**
 * The numbers of a range or array (as nums([r]) gives them), sorted from smallest to largest. Remembered per range
 * read (ranges are shared and never change during a calculation), so =RANK(A2,$A$2:$A$10001) filled down sorts the
 * list once instead of once per cell. Don't change the list returned.
 */
const sortedCache = new WeakMap();
function sortedNums(r) {
  const keep = r && typeof r === 'object';
  const hit = keep ? sortedCache.get(r) : undefined;
  if (hit) { if (hit.err) throw hit.err; return hit.list; }
  let list;
  try { list = nums([r]).sort((x, y) => x - y); } catch (e) { if (keep && isErr(e)) sortedCache.set(r, { err: e }); throw e; }
  if (keep) sortedCache.set(r, { list });
  return list;
}
/** In sorted list a: the first index whose item is ≥ x (lower) or > x (upper). */
function bound(a, x, upper) {
  let lo = 0; let hi = a.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (upper ? a[mid] <= x : a[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}
/**
 * SUM of a column view, in order from its top (the same result as adding its numbers one by one): from the
 * running totals when its starting row is shared, else read in place. Throws the first error in it.
 */
function viewSum(v, start = 0) {
  const g = start === 0 ? v.eng.aggOf(v) : null;
  if (g) {
    aggExtend(g, v.to);
    if (g.errAt >= 0 && g.errAt <= v.to) throw g.err;
    return v.to >= v.from ? g.sums[v.to - v.from] : 0;
  }
  let t = start;
  for (let r = v.from; r <= v.to; r++) { const x = v.arr[r]; if (typeof x === 'number') t += x; else if (isErr(x)) throw x; }
  return t;
}
/** How many numbers a column view holds. */
function viewCount(v) {
  const g = v.eng.aggOf(v);
  if (g) { aggExtend(g, v.to); return v.to >= v.from ? g.cnts[v.to - v.from] : 0; }
  let n = 0;
  for (let r = v.from; r <= v.to; r++) if (typeof v.arr[r] === 'number') n++;
  return n;
}
/** A criterion test that never fails on an error value in the range (such cells just don't match, as in Excel). */
const safeTest = (t) => (v) => { try { return !!t(v); } catch (e) { passDeep(e); return false; } };
/**
 * A COUNTIF-style criterion read once: its test (never failing on an error cell), the index keys of a plain
 * "equals" (see critKeys), and for a numeric ">5" / ">=1/1/2024" / "<"&A2+7 its operator and number (such a
 * criterion matches numbers only, so it can be answered from a sorted list of the range's numbers).
 */
function critPlan(crit) {
  if (isErr(crit)) throw crit;
  let test = null;
  const plan = { crit, keys: critKeys(crit), op: null, num: null, get test() { return (test ||= safeTest(matcher(crit))); } };
  if (typeof crit === 'string') {
    const m = /^(<=|>=|<>|<|>)(.*)$/s.exec(crit);
    if (m && m[1] !== '<>' && m[2] !== '' && !critError(m[2])) {
      const num = critNumber(m[2]);
      if (typeof num === 'number') { plan.op = m[1]; plan.num = num; }
    }
  }
  return plan;
}
/**
 * A column view's numbers sorted by value: { offs, vals, pos } (offs[k] / vals[k]: the k-th smallest's offset and
 * value; pos[i]: where offset i is in that order, -1 for a cell that isn't a number). Made the second time a
 * view is asked (a range read once, like a growing $A$2:A9 filled down, isn't sorted); null before that.
 */
function sortedIdx(view) {
  if (view._sorted) return view._sorted;
  view._sortAsks = (view._sortAsks || 0) + 1;
  if (view._sortAsks < 2) return null;
  const n = view.n; const list = [];
  for (let i = 0; i < n; i++) { const v = view.arr[view.from + i]; if (typeof v === 'number') list.push(i); }
  list.sort((p, q) => view.arr[view.from + p] - view.arr[view.from + q] || p - q);
  const offs = Int32Array.from(list);
  const vals = Float64Array.from(list, (i) => view.arr[view.from + i]);
  const pos = new Int32Array(n).fill(-1);
  for (let k = 0; k < offs.length; k++) pos[offs[k]] = k;
  view._sorted = { offs, vals, pos };
  return view._sorted;
}
/**
 * The part [lo, hi) of a sorted list of numbers meeting a numeric criterion (compare is monotonic in the value, so
 * the numbers meeting "≥ x" / "> x" come last and those meeting "≤ x" / "< x" first).
 */
function critWindow(vals, op, num) {
  const len = vals.length;
  let lo = 0; let hi = len;
  const ok = (k) => compare(vals[k], num, op);
  if (op === '>' || op === '>=') { while (lo < hi) { const m = (lo + hi) >> 1; if (ok(m)) hi = m; else lo = m + 1; } return [lo, len]; }
  while (lo < hi) { const m = (lo + hi) >> 1; if (ok(m)) lo = m + 1; else hi = m; }
  return [0, lo];
}
/**
 * Which read cells of a column view meet a criterion with no index (text, "<>x", wildcards): a Uint8Array kept
 * on the view from the second time the same criterion is asked; null the first time (the caller tests the cells).
 */
function viewMask(view, plan) {
  const key = `${typeof plan.crit}:${String(plan.crit)}`;
  const masks = (view._masks ||= new Map());
  const hit = masks.get(key);
  if (hit) return hit;
  const seen = (view._maskSeen ||= new Set());
  if (!seen.has(key)) { if (seen.size > 5000) seen.clear(); seen.add(key); return null; }
  const m = new Uint8Array(view.n);
  for (let i = 0; i < m.length; i++) m[i] = plan.test(view.arr[view.from + i] ?? null) ? 1 : 0;
  if (masks.size >= 64) masks.delete(masks.keys().next().value);
  masks.set(key, m);
  return m;
}
/**
 * Offsets (0-based, in order) of the items meeting every criterion pair [range, crit], for single-column ranges;
 * null for other ranges. Each criterion is read once (critPlan): a plain "equals" on a column view is looked up in
 * its value index, a numeric < <= > >= on a column view becomes a window of its sorted numbers (two on one column,
 * a date window, are one window), and other criteria test the cells — no copy of the range and no per-criterion
 * mask for a criterion used once (a SUMIFS per row with its own dates stays fast). The order of the offsets is the
 * cells' order, so totals are added exactly as one by one. `.tail`: how many blank cells past the part that was
 * read also meet every criterion (COUNTIFS counts them).
 */
function ifsOffsets(pairs) {
  if (!pairs.length || !pairs.every(([g]) => g instanceof ColView || (isArr(g) && dims(g).w === 1))) return null;
  const plans = pairs.map(([, crit]) => critPlan(crit));
  const done = pairs.map(() => false);
  let cand = null;
  for (let k = 0; k < pairs.length && cand == null; k++) {
    const g = pairs[k][0];
    if (!(g instanceof ColView) || !plans[k].keys) continue;
    cand = viewMatches(g, plans[k].keys);
    if (cand) done[k] = true;
  }
  // Numeric windows, one per column view (">="&A2 and "<"&A2+7 on one column: their overlap).
  const wins = new Map();
  for (let k = 0; k < pairs.length; k++) {
    const g = pairs[k][0];
    if (done[k] || !(g instanceof ColView) || !plans[k].op) continue;
    const idx = sortedIdx(g);
    if (!idx) continue;
    const [lo, hi] = critWindow(idx.vals, plans[k].op, plans[k].num);
    const w = wins.get(g);
    wins.set(g, w ? { idx, lo: Math.max(w.lo, lo), hi: Math.min(w.hi, hi) } : { idx, lo, hi });
    done[k] = true;
  }
  const checks = [];
  let narrow = null;
  for (const w of wins.values()) {
    if (w.hi <= w.lo) return Object.assign([], { tail: 0 });
    const { pos } = w.idx; const { lo, hi } = w;
    checks.push((i) => { const p = i < pos.length ? pos[i] : -1; return p >= lo && p < hi; });
    if (!narrow || w.hi - w.lo < narrow.hi - narrow.lo) narrow = w;
  }
  const len = Math.max(...pairs.map(([g]) => (g instanceof ColView ? g.n : g.rows.length)));
  if (cand == null && narrow && (narrow.hi - narrow.lo) * 4 <= len) {
    cand = Array.from(narrow.idx.offs.subarray(narrow.lo, narrow.hi)).sort((p, q) => p - q);
  }
  for (let k = 0; k < pairs.length; k++) {
    if (done[k]) continue;
    const g = pairs[k][0]; const { test } = plans[k];
    const mask = g instanceof ColView ? viewMask(g, plans[k]) : null;
    checks.push(mask ? (i) => (i < mask.length ? mask[i] === 1 : test(null)) : (i) => test(valAt(g, i, 0) ?? null));
  }
  const out = [];
  if (cand != null) { for (const i of cand) if (checks.every((f) => f(i))) out.push(i); return Object.assign(out, { tail: 0 }); }
  for (let i = 0; i < len; i++) if (checks.every((f) => f(i))) out.push(i);
  // Cells past the part that was read are blank: windows and value-index keys never match a blank.
  const h = dims(pairs[0][0]).h;
  const tail = !wins.size && pairs.every((_, k) => plans[k].test(null)) ? Math.max(0, h - len) : 0;
  return Object.assign(out, { tail });
}
/** TRUE / FALSE values for AND, OR and XOR: in ranges numbers and logicals count (text and blanks don't). */
function logicals(args) {
  const out = [];
  for (const { v, fromRange } of flat(args)) {
    if (isErr(v)) throw v;
    if (v === null) continue;
    if (fromRange && typeof v === 'string') continue;
    out.push(toBool(v));
  }
  return out;
}
const grid = (a) => (a && typeof a === 'object' && a.rows ? a.rows : [[a]]);

/**
 * Which cells of a grid meet a COUNTIF-style criterion: { rows: boolean[][], count, blank } (blank: whether an
 * empty cell meets it). Remembered per grid and criterion, so 5,000 SUMIFs over the same table with the same
 * condition test it once. Grids are never changed after they're read (shared ranges are frozen).
 */
const maskCache = new WeakMap();
function maskOf(g, crit) {
  if (isErr(crit)) throw crit;
  const key = `${typeof crit}:${String(crit ?? '')}`;
  let byCrit = maskCache.get(g);
  if (!byCrit) { byCrit = new Map(); maskCache.set(g, byCrit); }
  let m = byCrit.get(key);
  if (!m) {
    const t = safeTest(matcher(crit));
    let count = 0;
    const rows = g.map((row) => row.map((v) => { const ok = t(v); if (ok) count++; return ok; }));
    m = { rows, count, blank: t(null) };
    // Many criteria over one range (a SUMIFS per row): keep the most recent ones, not just the first 200.
    if (byCrit.size >= 2000) byCrit.delete(byCrit.keys().next().value);
    byCrit.set(key, m);
  }
  return m;
}
/** Does cell (i, j) meet the mask's criterion? Cells past the part that was read are blank. */
const meets = (m, i, j) => { const v = m.rows[i]?.[j]; return v === undefined ? m.blank : v; };

/** Excel wildcard text (? one character, * any run, ~ before ? * ~ for the character itself) as a regex, ignoring case. */
function wildRegex(pat) {
  let src = '';
  for (let i = 0; i < pat.length; i++) {
    const ch = pat[i];
    if (ch === '~' && i + 1 < pat.length && '?*~'.includes(pat[i + 1])) { src += `\\${pat[++i]}`; continue; }
    src += ch === '?' ? '[\\s\\S]' : ch === '*' ? '[\\s\\S]*?' : ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(src, 'i');
}

/** The error a criterion's text names ("#N/A", "#DIV/0!"), or null. */
const critError = (rhs) => ERR_BY_CODE[rhs.trim().toUpperCase()] || null;
/**
 * The number a criterion's text stands for, read as a typed entry is: "5", "50%", "$1,000", "(100)", ">=1/1/2024";
 * null when it isn't one.
 */
function critNumber(rhs) {
  const num = literal(rhs);
  if (typeof num === 'number') return num;
  if (rhs.trim() === '') return null;
  const x = numberFromText(rhs);
  if (x != null) return x;
  const d = parseDateText(rhs);
  return d != null && !Number.isNaN(d) ? d : null;
}
/** A criteria test as COUNTIF uses it: 5, ">5", "<>x", "a*", "=" (also used by Advanced Filter and validation). */
export function matcher(crit) {
  if (isErr(crit)) throw crit;
  if (typeof crit === 'number' || typeof crit === 'boolean') return (v) => v === crit || (typeof v === 'string' && literal(v) === crit);
  const s = String(crit ?? '');
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/s.exec(s);
  const op = m[1] || '=';
  const rhs = m[2];
  // "#N/A", "<>#DIV/0!": cells holding that error (or not), as in Excel.
  const err = critError(rhs);
  if (err) return op === '=' ? (v) => v === err : op === '<>' ? (v) => v !== err : () => false;
  const num = critNumber(rhs);
  if (typeof num === 'number' && rhs !== '') {
    const eq = (v) => (typeof v === 'number' && compare(v, num, '=')) || (typeof v === 'string' && literal(v) === num);
    // "<>5" counts everything that isn't 5: blanks and text too, as in Excel.
    if (op === '=') return eq;
    if (op === '<>') return (v) => !eq(v);
    return (v) => typeof v === 'number' && compare(v, num, op);
  }
  if (op === '=' || op === '<>') {
    if (rhs === '') return op === '=' ? (v) => v == null || v === '' : (v) => !(v == null || v === '');
    const re = new RegExp(`^${rhs.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/~\*/g, '\u0001').replace(/~\?/g, '\u0002').replace(/\*/g, '.*').replace(/\?/g, '.').replace(/\u0001/g, '\\*').replace(/\u0002/g, '\\?')}$`, 'is');
    // Text criteria (with or without wildcards) match text cells only, as in Excel: a blank never matches "*" and the
    // number 10 never matches "1*". Logicals match "TRUE" / "FALSE" typed without wildcards.
    const wild = /[*?]/.test(rhs.replace(/~[*?]/g, ''));
    const hit = (v) => (typeof v === 'string' ? re.test(v) : typeof v === 'boolean' && !wild ? re.test(toStr(v)) : false);
    return op === '=' ? hit : (v) => !hit(v);
  }
  return (v) => typeof v === 'string' && compare(v, rhs, op);
}

/**
 * n rounded to d decimals (d < 0: to tens, hundreds…) by `how` (Math.round / ceil / trunc on the size, so halves go
 * away from zero), after cutting n to Excel's 15 significant digits — ROUND(1.005, 2) is 1.01, ROUNDUP(1.0000000001, 0) is 2.
 */
function roundBy(n, d, how) {
  const x = r15(n);
  const k = Math.trunc(d);
  const a = Math.abs(x);
  const scaled = k >= 0 ? r15(a * 10 ** k) : r15(a / 10 ** -k);
  const q = how(scaled);
  return Math.sign(x) * (k >= 0 ? q / 10 ** k : q * 10 ** -k);
}
const round = (n, d) => roundBy(n, d, Math.round);
/** The smallest / largest number in a list without spreading it into arguments (which fails past ~120,000). */
export const minOf = (list) => { let m = Infinity; for (const x of list) if (x < m) m = x; return m; };
export const maxOf = (list) => { let m = -Infinity; for (const x of list) if (x > m) m = x; return m; };
const variance = (n, sample) => { if (n.length < (sample ? 2 : 1)) return ERR.div0; const m = n.reduce((s, x) => s + x, 0) / n.length; return n.reduce((s, x) => s + (x - m) ** 2, 0) / (n.length - (sample ? 1 : 0)); };
/** PERCENTILE.INC / QUARTILE.INC: linear interpolation between the sorted values. */
function percentile(list, p, sorted) {
  const n = sorted ? list : [...list].sort((x, y) => x - y);
  if (!n.length || p < 0 || p > 1) return ERR.num;
  const pos = p * (n.length - 1); const lo = Math.floor(pos);
  return lo + 1 < n.length ? n[lo] + (pos - lo) * (n[lo + 1] - n[lo]) : n[lo];
}
function percentRank(r, x0, sig0, exc) {
  const list = nums([r]).sort((p, q) => p - q);
  const x = toNum(scalar(x0)); const sig = sig0 == null ? 3 : Math.trunc(toNum(scalar(sig0)));
  const n = list.length;
  if (!n || sig < 1) return ERR.num;
  if (x < list[0] || x > list[n - 1]) return ERR.na;
  let less = 0; while (less < n && list[less] < x) less++;
  let rank;
  if (list[less] === x) rank = exc ? (less + 1) / (n + 1) : n === 1 ? 1 : less / (n - 1);
  else { const lo = list[less - 1]; const hi = list[less]; const f = (x - lo) / (hi - lo); rank = exc ? (less + f) / (n + 1) : (less - 1 + f) / (n - 1); }
  const k = 10 ** sig;
  return Math.floor(r15(rank * k)) / k;
}
/** Day of the week of a serial, 0 = Sunday (Excel's calendar: serial 1 was a Sunday). */
const dowOf = (d) => (((Math.floor(d) + 6) % 7) + 7) % 7;
const checkSerial = (d) => { if (d < 0 || d > MAX_SERIAL) throw ERR.num; return d; };
/** Text that's a date or a time (DATEVALUE / TIMEVALUE), as a serial. */
const dateText = (v) => { const t = toStr(scalar(v)); const d = parseDateText(t); if (d == null || Number.isNaN(d)) throw ERR.value; return d; };
/** XLOOKUP / XMATCH: the index of `needle` in `list` (-1 if none) with Excel's match and search modes. */
function xIndex(needle, list, mode, search) {
  if (mode === 0 && (search === 1 || search === -1)) { const at = exactPos(list, needle, search < 0); if (at !== undefined) return at; }
  const order = search < 0 ? list.map((_, i) => list.length - 1 - i) : list.map((_, i) => i);
  const wild = mode === 2 && typeof needle === 'string' ? matcher(needle) : null;
  let best = -1;
  for (const i of order) {
    const v = list[i];
    if (v === null || v === undefined) continue;
    if (wild ? wild(v) : compare(v, needle, '=')) return i;
    if ((mode === -1 || mode === 1) && typeof v === typeof needle && !isErr(v)) {
      if (mode === -1 && compare(v, needle, '<') && (best < 0 || compare(v, list[best], '>'))) best = i;
      if (mode === 1 && compare(v, needle, '>') && (best < 0 || compare(v, list[best], '<'))) best = i;
    }
  }
  return best;
}

function lookupIndex(needle, list, mode) {
  // mode 0: exact (wildcards for text); 1: largest ≤ needle (sorted ascending); -1: smallest ≥ needle
  if (mode === 0) {
    const at = exactPos(list, needle);
    if (at !== undefined) return at;
    const test = typeof needle === 'string' && /[*?]/.test(needle) ? matcher(needle) : (v) => compare(v, needle, '=');
    return list.findIndex((v) => v !== null && test(v));
  }
  return approxPos(needle, list, mode === -1 ? -1 : 1);
}
/**
 * Approximate match (MATCH 1 / -1, VLOOKUP / HLOOKUP / LOOKUP with TRUE): a binary search, as Excel does, for the
 * last item ≤ needle in an ascending list (dir 1) or the last item ≥ needle in a descending one (dir -1). Items of
 * another type (blanks, errors, text for a number…) are skipped: when the middle item is one, the nearest item of
 * the needle's type before it (down to the low end) is used instead. Each skipped item drops out of the search, so
 * the cost stays O(log n) for typical lists and never above one pass. Like Excel, it returns the last of equal
 * items, and on unsorted lists the answer is the one the search lands on (=LOOKUP(2,1/(A1:A9="x"),B1:B9) finds the
 * last match).
 */
function approxPos(needle, list, dir) {
  if (needle === null || needle === undefined) return -1;
  const type = typeof needle;
  if (isErr(needle)) return -1;
  let lo = 0; let hi = list.length - 1; let best = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    let m = mid;
    while (m >= lo) { const v = list[m]; if (v !== null && v !== undefined && typeof v === type && !isErr(v)) break; m--; }
    if (m < lo) { lo = mid + 1; continue; } // nothing of the needle's type in lo..mid
    const c = compareOrder(list[m], needle) * dir;
    if (c <= 0) { best = m; lo = mid + 1; } else hi = m - 1;
  }
  return best;
}

/**
 * Pairs of numbers from two equal-sized ranges (CORREL, SLOPE, INTERCEPT, RSQ, FORECAST): a pair is skipped when
 * either item isn't a number; errors propagate; ranges of different sizes are #N/A. Returns [ys, xs].
 */
function xyPairs(ky, kx) {
  const dy = dims(ky); const dx = dims(kx);
  if (dy.h * dy.w !== dx.h * dx.w) throw ERR.na;
  const a = flat([ky]).map((o) => o.v); const b = flat([kx]).map((o) => o.v);
  const ys = []; const xs = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const y = a[i] ?? null; const x = b[i] ?? null;
    if (isErr(y)) throw y;
    if (isErr(x)) throw x;
    if (typeof y === 'number' && typeof x === 'number') { ys.push(y); xs.push(x); }
  }
  return [ys, xs];
}
/** Least-squares line through the pairs: { m, b, sxx, syy, sxy, n }. */
function linFit(ys, xs) {
  const n = ys.length;
  const mx = xs.reduce((s, x) => s + x, 0) / n; const my = ys.reduce((s, y) => s + y, 0) / n;
  let sxx = 0; let syy = 0; let sxy = 0;
  for (let i = 0; i < n; i++) { const dx = xs[i] - mx; const dy = ys[i] - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const m = sxy / sxx;
  return { m, b: my - m * mx, sxx, syy, sxy, n };
}
const fitOf = (ky, kx) => { const [ys, xs] = xyPairs(ky, kx); const f = linFit(ys, xs); if (!f.n || f.sxx === 0) throw ERR.div0; return f; };
const correl = (ky, kx) => { const [ys, xs] = xyPairs(ky, kx); const f = linFit(ys, xs); if (!f.n || f.sxx === 0 || f.syy === 0) throw ERR.div0; return f.sxy / Math.sqrt(f.sxx * f.syy); };
/** The standard normal distribution's cumulative probability (W. J. Cody / G. West, double precision). */
function normCdf(z) {
  const x = Math.abs(z);
  let c = 0;
  if (x <= 37) {
    const e = Math.exp(-x * x / 2);
    if (x < 7.07106781186547) {
      let b = 3.52624965998911e-2 * x + 0.700383064443688;
      b = b * x + 6.37396220353165; b = b * x + 33.912866078383; b = b * x + 112.079291497871; b = b * x + 221.213596169931; b = b * x + 220.206867912376;
      c = e * b;
      b = 8.83883476483184e-2 * x + 1.75566716318264;
      b = b * x + 16.064177579207; b = b * x + 86.7807322029461; b = b * x + 296.564248779674; b = b * x + 637.333633378831; b = b * x + 793.826512519948; b = b * x + 440.413735824752;
      c /= b;
    } else {
      let b = x + 0.65; b = x + 4 / b; b = x + 3 / b; b = x + 2 / b; b = x + 1 / b;
      c = e / b / 2.506628274631;
    }
  }
  return z > 0 ? 1 - c : c;
}
const normPdf = (z) => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
/** The inverse of normCdf (P. J. Acklam's approximation, refined by one Halley step). */
function normInv(p) {
  if (!(p > 0 && p < 1)) throw ERR.num;
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  let x;
  if (p < lo || p > 1 - lo) {
    const q = Math.sqrt(-2 * Math.log(p < lo ? p : 1 - p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    if (p > 1 - lo) x = -x;
  } else {
    const q = p - 0.5; const r = q * q;
    x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  const e = normCdf(x) - p; const u = e * Math.sqrt(2 * Math.PI) * Math.exp(x * x / 2);
  return x - u / (1 + x * u / 2);
}
const gcd2 = (a, b) => { let x = a; let y = b; while (y) [x, y] = [y, x % y]; return x; };
/** Whole, non-negative numbers for GCD / LCM (#NUM! for a negative one). */
const wholes = (a) => nums(a).map((x) => { if (x < 0) throw ERR.num; return Math.trunc(x); });
/** MAXA / MINA's values: in ranges text counts as 0 and TRUE as 1 (blanks are skipped); typed arguments are converted. */
function numsA(args) {
  const out = [];
  for (const { v, fromRange } of flat(args)) {
    if (isErr(v)) throw v;
    if (v === null || v === undefined) continue;
    out.push(fromRange ? (typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : 0) : toNum(v));
  }
  return out;
}
/**
 * DSUM, DCOUNT, DAVERAGE…: the values of column `field` (its header or 1-based number) of the database's records
 * meeting `criteria` (a header row, then rows of conditions: one row's conditions all apply, any row may match).
 * Text conditions match values that begin with them, as Excel's database functions and Advanced Filter do.
 */
function dbValues(database, field, criteria, ctx = null) {
  const db = grid(database); const cr = grid(criteria);
  const heads = (db[0] || []).map((h) => toStr(h ?? '').trim().toLowerCase());
  let col;
  if (field == null) col = null;
  else if (typeof scalar(field) === 'number') col = Math.trunc(scalar(field)) - 1;
  else col = heads.indexOf(toStr(scalar(field)).trim().toLowerCase());
  if (col !== null && (col < 0 || col >= heads.length)) throw ERR.value;
  const crText = (cr[0] || []).map((h) => toStr(h ?? '').trim().toLowerCase());
  const crHeads = crText.map((h) => (h === '' ? -1 : heads.indexOf(h)));
  const computed = computedCriterion(ctx);
  const conds = cr.slice(1).map((row, i) => row.map((v, j) => {
    if (v === null || v === undefined || v === '') return null;
    if (crHeads[j] < 0) {
      // Excel's computed criteria: under a blank header (or one that isn't a column of the database), a formula
      // like =C2>100 written for the first record, worked out again for each record.
      const test = computed && computed(i + 1, j);
      if (!test) throw ERR.value;
      return [-1, test];
    }
    const t = safeTest(matcher(typeof v === 'string' && !/^[<>=]/.test(v) ? `${v}*` : v));
    return [crHeads[j], (rec) => t(rec[crHeads[j]] ?? null)];
  }).filter(Boolean));
  const out = [];
  for (let i = 1; i < db.length; i++) {
    const rec = db[i];
    if (conds.length && !conds.some((row) => row.every(([, t]) => t(rec, i - 1)))) continue;
    out.push(col === null ? true : rec[col] ?? null);
  }
  return out;
}
/**
 * For DSUM & co.: the test of a computed criterion in cell (row i, column j) of the criteria range, or null when
 * that cell holds no formula. Its relative references move down with the record (k: 0 for the first record), as
 * if the formula were filled down beside the database; TRUE (or a number other than 0) means the record matches.
 */
function computedCriterion(ctx) {
  if (!ctx?.eng || !ctx.cr || isErr(ctx.cr)) return null;
  const { eng, si } = ctx;
  let s;
  try { s = eng.sheetOf(ctx.cr.sheet, si); } catch { return null; }
  const r0 = ctx.cr.r ?? ctx.cr.r1; const c0 = ctx.cr.c ?? ctx.cr.c1;
  return (i, j) => {
    const r = r0 + i; const c = c0 + j;
    const raw = eng.raw(s, r, c);
    if (!(typeof raw === 'string' && raw.length > 1 && raw[0] === '=') || eng.quoted(s, r, c)) return null;
    return (rec, k) => {
      const v = scalar(eng.formulaAt(raw, s, r + k, c, { r, c }));
      return v === true || (typeof v === 'number' && v !== 0);
    };
  };
}
const dbNums = (d, f, c, x) => dbValues(d, f, c, x).filter((v) => { if (isErr(v)) throw v; return typeof v === 'number'; });

/* Financial helpers (Excel's sign convention: money paid out is negative). */
function pmt(r, k, p, f, t) {
  if (r === 0) return -(p + f) / k;
  const x = (1 + r) ** k;
  return -(r * (p * x + f)) / ((1 + r * t) * (x - 1));
}
function fvOf(r, k, m, v, t) {
  if (r === 0) return -(v + m * k);
  const x = (1 + r) ** k;
  return -(v * x + (m * (1 + r * t) * (x - 1)) / r);
}
/** Interest part of payment number `per` (1-based), as Excel's IPMT. */
function ipmt(r, per, k, v, f, t) {
  if (per < 1 || per > k) throw ERR.num;
  const p = pmt(r, k, v, f, t);
  if (t === 1) return per === 1 ? 0 : (fvOf(r, per - 2, p, v, 1) - p) * r;
  return fvOf(r, per - 1, p, v, 0) * r;
}
/** Newton's method for RATE / IRR: the root of g near `x`, or #NUM! if it doesn't converge. */
function newton(g, x) {
  let r = x;
  for (let i = 0; i < 100; i++) {
    const y = g(r);
    const d = (g(r + 1e-7) - y) / 1e-7;
    if (!d || !Number.isFinite(d)) break;
    const nr = r - y / d;
    if (Math.abs(nr - r) < 1e-10) return nr;
    r = nr;
  }
  return Math.abs(g(r)) < 1e-6 ? r : ERR.num;
}

const daysIn = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m may run past 12 / below 1
const transpose = (g) => (g[0] || []).map((_, j) => g.map((row) => row[j]));
/** Holiday serials from a range / list argument (WORKDAY, NETWORKDAYS). */
/** Weekend days (0 = Sunday … 6 = Saturday) for the .INTL functions: a code 1–7 / 11–17 or "0000011" (Mon…Sun). */
function weekendDays(w) {
  if (w == null) return new Set([0, 6]);
  const x = scalar(w);
  if (typeof x === 'string') {
    if (!/^[01]{7}$/.test(x)) return null;
    return new Set([...x].map((ch, i) => (ch === '1' ? (i + 1) % 7 : -1)).filter((d) => d >= 0));
  }
  const k = Math.trunc(toNum(x));
  if (k >= 1 && k <= 7) { const a = (k + 5) % 7; return new Set([a, (a + 1) % 7]); } // 1: Sat+Sun, 2: Sun+Mon … 7: Fri+Sat
  if (k >= 11 && k <= 17) return new Set([(k - 11) % 7]); // 11: Sunday … 17: Saturday
  return null;
}
/** TEXTBEFORE / TEXTAFTER: text before (after) the nth delimiter (negative n counts from the end). */
function textAround(before, text, delim, inst, matchMode, matchEnd, ifNotFound) {
  const t = toStr(scalar(text));
  const ds = grid(delim).flat().map((x) => toStr(x));
  const ci = matchMode != null && toNum(scalar(matchMode)) === 1;
  let n = inst == null ? 1 : Math.trunc(toNum(scalar(inst)));
  if (n === 0 || Math.abs(n) > t.length + 1) return ERR.value;
  const hay = ci ? t.toLowerCase() : t;
  const hits = [];
  for (let i = 0; i <= hay.length; i++) {
    for (const d0 of ds) { const d = ci ? d0.toLowerCase() : d0; if (d === '' ? true : hay.startsWith(d, i)) { hits.push({ i, len: d.length }); break; } }
  }
  if (matchEnd != null && toBool(scalar(matchEnd))) { hits.push({ i: t.length, len: 0 }); if (n < 0) hits.unshift({ i: 0, len: 0 }); }
  const h = n > 0 ? hits[n - 1] : hits[hits.length + n];
  if (!h) return ifNotFound === undefined ? ERR.na : scalar(ifNotFound);
  return before ? t.slice(0, h.i) : t.slice(h.i + h.len);
}
/** Items of an array in reading order (or by column); ignore 1 skips blanks, 2 errors, 3 both. */
function toList(arr, ignore, byCol) {
  const g = byCol != null && toBool(byCol) ? transpose(grid(arr)) : grid(arr);
  const ig = ignore == null ? 0 : Math.trunc(toNum(scalar(ignore)));
  return g.flat().filter((v) => !((ig === 1 || ig === 3) && (v === null || v === '')) && !((ig === 2 || ig === 3) && isErr(v)));
}
const holidays = (h) => new Set(h == null ? [] : flat([h]).map(({ v }) => v).filter((v) => v !== null && v !== '').map((v) => Math.floor(toNum(v))));
const isWorkday = (d, off) => { const w = dowOf(d); return w !== 0 && w !== 6 && !off.has(d); };
/** Numbers of `target` whose criteria ranges all match (AVERAGEIFS / MAXIFS / MINIFS). */
/** Do the criteria ranges of SUMIFS / AVERAGEIFS / MAXIFS / MINIFS (a[0], a[2]…) all have target's size? */
function sameSizes(target, a) {
  const d0 = dims(target);
  for (let i = 0; i < a.length; i += 2) { const d = dims(a[i]); if (d.h !== d0.h || d.w !== d0.w) return false; }
  return true;
}
/** The numbers of target where every criterion of a (range, criterion, …) is met; #VALUE! for ranges of different sizes. */
function ifsNums(target, a) {
  if (!sameSizes(target, a)) throw ERR.value; // as in Excel (not a total of the part that overlaps)
  const pairs = []; for (let i = 0; i < a.length; i += 2) pairs.push([a[i], a[i + 1]]);
  if (target instanceof ColView || (isArr(target) && dims(target).w === 1)) {
    const hits = ifsOffsets(pairs);
    if (hits) { const out = []; for (const i of hits) { const x = valAt(target, i, 0); if (typeof x === 'number') out.push(x); } return out; }
  }
  const s = grid(target);
  const masks = []; for (let i = 0; i < a.length; i += 2) masks.push(maskOf(grid(a[i]), a[i + 1]));
  const out = [];
  s.forEach((row, i) => row.forEach((x, j) => { if (typeof x === 'number' && masks.every((m) => meets(m, i, j))) out.push(x); }));
  return out;
}

const fns = {
  // A column range first is added from its running totals (=SUM($B$2:B9000) filled down stays fast); the order of
  // the additions is unchanged, so the result is exactly the same as adding the numbers one by one.
  SUM: (...a) => {
    let t = 0;
    a.forEach((x, k) => { if (x instanceof ColView) t = viewSum(x, k === 0 ? 0 : t); else for (const n of nums([x])) t += n; });
    return t;
  },
  PRODUCT: (...a) => { const n = nums(a); return n.length ? n.reduce((s, x) => s * x, 1) : 0; }, // no numbers at all: 0, as in Excel
  AVERAGE: (...a) => {
    if (a.length === 1 && a[0] instanceof ColView) { const k = viewCount(a[0]); return k ? viewSum(a[0]) / k : ERR.div0; }
    const n = nums(a); if (!n.length) return ERR.div0; return n.reduce((s, x) => s + x, 0) / n.length;
  },
  MIN: (...a) => { const n = nums(a); return n.length ? minOf(n) : 0; },
  MAX: (...a) => { const n = nums(a); return n.length ? maxOf(n) : 0; },
  MEDIAN: (...a) => { const n = a.length === 1 ? sortedNums(a[0]) : nums(a).sort((x, y) => x - y); if (!n.length) return ERR.num; const h = n.length >> 1; return n.length % 2 ? n[h] : (n[h - 1] + n[h]) / 2; },
  // Typed into the formula, logicals and text that reads as a number count too (=COUNT(TRUE, "1") is 2).
  COUNT: (...a) => (a.length === 1 && a[0] instanceof ColView ? viewCount(a[0]) : flat(a).filter(({ v, fromRange }) => typeof v === 'number' || (!fromRange && (typeof v === 'boolean' || typeof literal(v) === 'number'))).length),
  // COUNTA counts a formula that returns "" (it isn't empty); COUNTBLANK counts it as blank — both as in Excel.
  COUNTA: (...a) => flat(a).filter(({ v }) => v !== null && v !== undefined).length,
  COUNTBLANK: (...a) => flat(a).filter(({ v }) => v === null || v === '').length + a.reduce((n, x) => n + virtualBlanks(x), 0),
  COUNTIF: (range, crit) => {
    if (range instanceof ColView) { const hits = ifsOffsets([[range, crit]]); return hits.length + hits.tail; }
    const m = maskOf(grid(range), crit);
    return m.count + (m.blank ? virtualBlanks(range) : 0);
  },
  SUMIF: (range, crit, sumRange) => {
    if (range instanceof ColView) {
      const src = sumRange ?? range;
      const hits = ifsOffsets([[range, crit]]);
      let total = 0;
      for (const i of hits) { const x = valAt(src, i, 0); if (typeof x === 'number') total += x; }
      return total;
    }
    const g = grid(range); const m = maskOf(g, crit); const s = sumRange ? grid(sumRange) : g;
    let total = 0;
    m.rows.forEach((row, i) => row.forEach((ok, j) => { if (ok) { const x = s[i]?.[j]; if (typeof x === 'number') total += x; } }));
    return total;
  },
  AVERAGEIF: (range, crit, avgRange) => {
    if (range instanceof ColView) {
      const v = ifsNums(avgRange ?? range, [range, crit]);
      return v.length ? v.reduce((p, x) => p + x, 0) / v.length : ERR.div0;
    }
    const t = safeTest(matcher(crit)); const g = grid(range); const s = avgRange ? grid(avgRange) : g;
    const vals = [];
    g.forEach((row, i) => row.forEach((v, j) => { if (t(v)) { const x = s[i]?.[j]; if (typeof x === 'number') vals.push(x); } }));
    return vals.length ? vals.reduce((p, x) => p + x, 0) / vals.length : ERR.div0;
  },
  COUNTIFS: (...a) => {
    if (!a.length || a.length % 2) return ERR.value;
    const ranges = []; for (let i = 0; i < a.length; i += 2) ranges.push(a[i]);
    const d0 = dims(ranges[0]);
    if (ranges.some((g) => { const d = dims(g); return d.h !== d0.h || d.w !== d0.w; })) return ERR.value; // ranges of different sizes
    const fast0 = ifsOffsets(ranges.map((g, k) => [g, a[k * 2 + 1]]));
    if (fast0) return fast0.length + fast0.tail;
    const pairs = ranges.map((g, k) => [g, maskOf(grid(g), a[k * 2 + 1])]);
    const R = Math.max(...pairs.map(([g]) => grid(g).length)); const C = d0.w;
    let n = 0;
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) if (pairs.every(([, m]) => meets(m, i, j))) n++;
    if (pairs.every(([, m]) => m.blank)) n += Math.max(0, (d0.h - R) * C);
    return n;
  },
  SUMIFS: (sumRange, ...a) => {
    if (!sameSizes(sumRange, a)) return ERR.value; // ranges of different sizes, as in Excel
    if (sumRange instanceof ColView || (isArr(sumRange) && dims(sumRange).w === 1)) {
      const pairs = []; for (let i = 0; i < a.length; i += 2) pairs.push([a[i], a[i + 1]]);
      const hits = ifsOffsets(pairs);
      if (hits) { let total = 0; for (const i of hits) { const x = valAt(sumRange, i, 0); if (typeof x === 'number') total += x; } return total; }
    }
    const s = grid(sumRange);
    const masks = []; for (let i = 0; i < a.length; i += 2) masks.push(maskOf(grid(a[i]), a[i + 1]));
    let total = 0;
    s.forEach((row, i) => row.forEach((x, j) => { if (typeof x === 'number' && masks.every((m) => meets(m, i, j))) total += x; }));
    return total;
  },
  SUMPRODUCT: (...a) => {
    const d0 = dims(a[0]);
    if (a.some((x) => { const d = dims(x); return d.h !== d0.h || d.w !== d0.w; })) return ERR.value; // arrays of different sizes
    const gs = a.map(grid);
    let total = 0;
    for (const g of gs) for (const row of g) for (const v of row) if (isErr(v)) return v;
    const k = gs.length;
    const at = new Array(k);
    for (let i = 0; i < gs[0].length; i++) {
      for (let x = 0; x < k; x++) at[x] = gs[x][i];
      const n = gs[0][i].length;
      for (let j = 0; j < n; j++) {
        let p = 1;
        for (let x = 0; x < k; x++) { const v = at[x]?.[j]; if (typeof v !== 'number') { p = 0; break; } p *= v; }
        total += p;
      }
    }
    return total;
  },
  ROUND: (n, d) => round(toNum(n), toNum(d ?? 0)),
  ROUNDUP: (n, d) => roundBy(toNum(n), toNum(d ?? 0), Math.ceil),
  ROUNDDOWN: (n, d) => roundBy(toNum(n), toNum(d ?? 0), Math.trunc),
  MROUND: (n, m) => { const x = toNum(n); const k = toNum(m); if (k === 0) return 0; if (x * k < 0) return ERR.num; return r15(roundBy(x / k, 0, Math.round) * k); },
  QUOTIENT: (a, b) => { const d = toNum(b); if (d === 0) return ERR.div0; return Math.trunc(toNum(a) / d); },
  FACT: (n) => { const x = Math.trunc(toNum(n)); if (x < 0 || x > 170) return ERR.num; let f = 1; for (let i = 2; i <= x; i++) f *= i; return f; },
  SUMSQ: (...a) => nums(a).reduce((s, x) => s + x * x, 0),
  ISEVEN: (v) => Math.trunc(toNum(scalar(v))) % 2 === 0,
  ISODD: (v) => Math.abs(Math.trunc(toNum(scalar(v))) % 2) === 1,
  INT: (n) => Math.floor(r15(toNum(n))),
  // Cut at Excel's 15 significant digits first, as ROUND does: TRUNC(4.35, 2) is 4.35, not 4.34.
  TRUNC: (n, d) => roundBy(toNum(n), toNum(d ?? 0), Math.trunc),
  ABS: (n) => Math.abs(toNum(n)),
  SQRT: (n) => { const x = toNum(n); return x < 0 ? ERR.num : Math.sqrt(x); },
  POWER: (a, b) => power(toNum(a), toNum(b)),
  EXP: (n) => Math.exp(toNum(n)),
  LN: (n) => { const x = toNum(n); return x <= 0 ? ERR.num : Math.log(x); },
  LOG10: (n) => { const x = toNum(n); return x <= 0 ? ERR.num : Math.log10(x); },
  LOG: (n, b) => { const x = toNum(n); const base = b == null ? 10 : toNum(b); return x <= 0 || base <= 0 ? ERR.num : base === 1 ? ERR.div0 : Math.log(x) / Math.log(base); },
  MOD: (a, b) => { const d = toNum(b); if (d === 0) return ERR.div0; const x = toNum(a); return x - d * Math.floor(x / d); },
  // The number of steps is cut to 15 significant digits first (0.3 / 0.1 is 2.9999999999999996): FLOOR(0.3, 0.1) is 0.3.
  // (A positive number with a negative significance is #NUM!, as in Excel: CEILING(2.5, -2).)
  CEILING: (n, s) => { const x = toNum(n); const st = toNum(s ?? 1); if (x > 0 && st < 0) return ERR.num; return st === 0 ? 0 : r15(Math.ceil(r15(x / st)) * st); },
  FLOOR: (n, s) => { const x = toNum(n); const st = toNum(s ?? 1); if (x > 0 && st < 0) return ERR.num; return st === 0 ? ERR.div0 : r15(Math.floor(r15(x / st)) * st); },
  SIGN: (n) => Math.sign(toNum(n)),
  PI: () => Math.PI,
  RAND: () => Math.random(),
  RANDBETWEEN: (a, b) => { const lo = Math.ceil(toNum(a)); const hi = Math.floor(toNum(b)); return lo + Math.floor(Math.random() * (hi - lo + 1)); },
  STDEV: (...a) => { const v = variance(nums(a), true); return isErr(v) ? v : Math.sqrt(v); },
  'STDEV.S': (...a) => { const v = variance(nums(a), true); return isErr(v) ? v : Math.sqrt(v); },
  STDEVP: (...a) => { const v = variance(nums(a), false); return isErr(v) ? v : Math.sqrt(v); },
  'STDEV.P': (...a) => { const v = variance(nums(a), false); return isErr(v) ? v : Math.sqrt(v); },
  VAR: (...a) => variance(nums(a), true),
  'VAR.S': (...a) => variance(nums(a), true),
  VARP: (...a) => variance(nums(a), false),
  'VAR.P': (...a) => variance(nums(a), false),
  PERCENTILE: (r, k) => percentile(sortedNums(r), toNum(k), true),
  'PERCENTILE.INC': (r, k) => percentile(sortedNums(r), toNum(k), true),
  QUARTILE: (r, q) => { const k = Math.trunc(toNum(q)); return k < 0 || k > 4 ? ERR.num : percentile(sortedNums(r), k / 4, true); },
  'QUARTILE.INC': (r, q) => { const k = Math.trunc(toNum(q)); return k < 0 || k > 4 ? ERR.num : percentile(sortedNums(r), k / 4, true); },
  MODE: (...a) => {
    const counts = new Map(); let best = null; let most = 1;
    for (const x of nums(a)) { const n = (counts.get(x) || 0) + 1; counts.set(x, n); if (n > most) { most = n; best = x; } }
    return best === null ? ERR.na : best;
  },
  'MODE.SNGL': (...a) => fns.MODE(...a),
  LARGE: (r, k) => { const n = sortedNums(r); const i = toNum(k) - 1; return Number.isInteger(i) && i >= 0 && i < n.length ? n[n.length - 1 - i] : ERR.num; },
  SMALL: (r, k) => { const n = sortedNums(r); const i = toNum(k) - 1; return n[i] ?? ERR.num; },
  // (The list is sorted once per range, see sortedNums; the rank is found by binary search.)
  RANK: (v, r, order) => {
    const x = toNum(v); const n = sortedNums(r); const desc = !order || toNum(order) === 0;
    const lo = bound(n, x, false);
    if (n[lo] !== x) return ERR.na;
    return desc ? n.length - bound(n, x, true) + 1 : lo + 1;
  },
  // Logical tests skip text and blanks inside ranges; TRUE / FALSE typed as text in an argument count.
  AND: (...a) => { const v = logicals(a); if (!v.length) return ERR.value; return v.every(Boolean); },
  OR: (...a) => { const v = logicals(a); if (!v.length) return ERR.value; return v.some(Boolean); },
  XOR: (...a) => { const v = logicals(a); if (!v.length) return ERR.value; return v.filter(Boolean).length % 2 === 1; },
  TRUE: () => true,
  FALSE: () => false,
  NOT: (v) => !toBool(scalar(v)),
  LEN: (s) => toStr(scalar(s)).length,
  LEFT: (s, n) => { const k = n == null ? 1 : Math.trunc(toNum(n)); if (k < 0) return ERR.value; return toStr(scalar(s)).slice(0, k); },
  RIGHT: (s, n) => { const t = toStr(scalar(s)); const k = n == null ? 1 : Math.trunc(toNum(n)); if (k < 0) return ERR.value; return k === 0 ? '' : t.slice(-k); },
  MID: (s, st, n) => { const a = Math.trunc(toNum(st)); const k = Math.trunc(toNum(n)); if (a < 1 || k < 0) return ERR.value; return toStr(scalar(s)).substr(a - 1, k); },
  REPLACE: (s, st, n, t) => { const a = Math.trunc(toNum(st)); const k = Math.trunc(toNum(n)); if (a < 1 || k < 0) return ERR.value; const x = toStr(scalar(s)); return x.slice(0, a - 1) + toStr(scalar(t)) + x.slice(a - 1 + k); },
  CHAR: (n) => { const k = Math.trunc(toNum(scalar(n))); if (k < 1 || k > 255) return ERR.value; return k < 128 ? String.fromCharCode(k) : new TextDecoder('windows-1252').decode(new Uint8Array([k])); },
  CODE: (s) => { const t = toStr(scalar(s)); if (!t) return ERR.value; const c = t.charCodeAt(0); return c; },
  CLEAN: (s) => toStr(scalar(s)).replace(/[\u0000-\u001F]/g, ''), // eslint-disable-line no-control-regex
  N: (v) => { const x = scalar(v); if (isErr(x)) return x; return typeof x === 'number' ? x : x === true ? 1 : 0; },
  ISERR: (v) => { const x = scalar(v); return isErr(x) && x !== ERR.na; },
  ISLOGICAL: (v) => typeof scalar(v) === 'boolean',
  ISNONTEXT: (v) => typeof scalar(v) !== 'string',
  HYPERLINK: (url, label) => (label == null ? toStr(scalar(url)) : scalar(label)),
  UPPER: (s) => toStr(scalar(s)).toUpperCase(),
  LOWER: (s) => toStr(scalar(s)).toLowerCase(),
  PROPER: (s) => toStr(scalar(s)).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, a, b) => a + b.toUpperCase()),
  // Only spaces (code 32) go: a non-breaking space (CHAR(160)), a tab or a line break stays, as in Excel.
  TRIM: (s) => toStr(scalar(s)).replace(/^ +| +$/g, '').replace(/ {2,}/g, ' '),
  CONCATENATE: (...a) => a.map((x) => toStr(scalar(x))).join(''),
  CONCAT: (...a) => flat(a).map(({ v }) => toStr(v)).join(''),
  TEXTJOIN: (d, ignore, ...a) => flat(a).map(({ v }) => v).filter((v) => !(toBool(ignore) && (v === null || v === ''))).map(toStr).join(toStr(d)),
  REPT: (s, n) => { const t = toStr(scalar(s)); const k = Math.trunc(toNum(n)); if (k < 0 || t.length * k > 32767) return ERR.value; return t.repeat(k); },
  SUBSTITUTE: (s, a, b, nth) => {
    const t = toStr(scalar(s)); const from = toStr(scalar(a)); const to = toStr(scalar(b));
    if (!from) return t;
    if (nth == null) return t.split(from).join(to);
    const k = Math.trunc(toNum(nth));
    if (k < 1) return ERR.value;
    let at = -1;
    for (let i = 0; i < k; i++) { at = t.indexOf(from, at + 1); if (at < 0) return t; }
    return t.slice(0, at) + to + t.slice(at + from.length);
  },
  FIND: (needle, hay, start) => {
    const t = toStr(hay); const st = start == null ? 1 : Math.trunc(toNum(start));
    if (st < 1 || (st > 1 && st > t.length)) return ERR.value; // a start past the text, even for "": #VALUE!
    const i = t.indexOf(toStr(needle), st - 1);
    return i < 0 ? ERR.value : i + 1;
  },
  // SEARCH ignores case and takes Excel's wildcards: ? any one character, * any run of them, ~ before ? * ~ for the
  // character itself ("~?" finds a real question mark). FIND takes neither.
  SEARCH: (needle, hay, start) => {
    const t = toStr(hay); const st = start == null ? 1 : Math.trunc(toNum(start));
    if (st < 1 || (st > 1 && st > t.length)) return ERR.value;
    const m = wildRegex(toStr(needle)).exec(t.slice(st - 1));
    return m ? m.index + st : ERR.value;
  },
  VALUE: (s) => toNum(scalar(s)),
  TEXT: (v, f) => formatWith(scalar(v), toStr(f)),
  EXACT: (a, b) => toStr(a) === toStr(b),
  ISBLANK: (v) => scalar(v) === null,
  ISNUMBER: (v) => typeof scalar(v) === 'number',
  ISTEXT: (v) => typeof scalar(v) === 'string',
  ISERROR: (v) => isErr(scalar(v)),
  ISNA: (v) => scalar(v) === ERR.na,
  NA: () => ERR.na,
  TODAY: () => { const d = new Date(); return dateToSerial(d.getFullYear(), d.getMonth() + 1, d.getDate()); },
  NOW: () => { const d = new Date(); return dateToSerial(d.getFullYear(), d.getMonth() + 1, d.getDate()) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400; },
  // DATE(100, 1, 1) is 1 Jan 2000: years below 1900 count from 1900, as in Excel.
  DATE: (y, m, d) => {
    let yr = Math.trunc(toNum(y));
    if (yr < 0 || yr >= 10000) return ERR.num;
    if (yr < 1900) yr += 1900;
    const n = dateToSerial(yr, Math.trunc(toNum(m)), Math.trunc(toNum(d)));
    return n < 0 || n > MAX_SERIAL ? ERR.num : n;
  },
  TIME: (h, m, s) => { const t = (Math.trunc(toNum(h)) * 3600 + Math.trunc(toNum(m)) * 60 + Math.trunc(toNum(s))) / 86400; return t < 0 ? ERR.num : t % 1; },
  YEAR: (v) => serialToDate(checkSerial(toNum(scalar(v)))).y,
  MONTH: (v) => serialToDate(checkSerial(toNum(scalar(v)))).m,
  DAY: (v) => serialToDate(checkSerial(toNum(scalar(v)))).d,
  HOUR: (v) => serialToDate(checkSerial(toNum(scalar(v)))).hh,
  MINUTE: (v) => serialToDate(checkSerial(toNum(scalar(v)))).mm,
  SECOND: (v) => serialToDate(checkSerial(toNum(scalar(v)))).ss,
  // WEEKDAY(date, [return_type]): 1 (Sun = 1), 2 (Mon = 1), 3 (Mon = 0), 11–17 (Mon … Sun = 1).
  WEEKDAY: (v, type) => {
    const dow = dowOf(checkSerial(toNum(scalar(v))));
    const t = type == null ? 1 : Math.trunc(toNum(scalar(type)));
    if (t === 1 || t === 17) return dow + 1;
    if (t === 2 || t === 11) return ((dow + 6) % 7) + 1;
    if (t === 3) return (dow + 6) % 7;
    if (t >= 12 && t <= 16) return ((dow - (t - 10) + 7) % 7) + 1;
    return ERR.num;
  },
  WEEKNUM: (v, type) => {
    const d = Math.floor(checkSerial(toNum(scalar(v))));
    const t = type == null ? 1 : Math.trunc(toNum(scalar(type)));
    if (t === 21) return fns.ISOWEEKNUM(d);
    const start = { 1: 0, 17: 0, 2: 1, 11: 1, 12: 2, 13: 3, 14: 4, 15: 5, 16: 6 }[t];
    if (start === undefined) return ERR.num;
    const jan1 = dateToSerial(serialToDate(d).y, 1, 1);
    const offset = (dowOf(jan1) - start + 7) % 7;
    return Math.floor((d - jan1 + offset) / 7) + 1;
  },
  ISOWEEKNUM: (v) => {
    const d = Math.floor(checkSerial(toNum(scalar(v))));
    const thursday = d - ((dowOf(d) + 6) % 7) + 3; // the Thursday of this ISO week
    const jan1 = dateToSerial(serialToDate(thursday).y, 1, 1);
    return Math.floor((thursday - jan1) / 7) + 1;
  },
  DATEVALUE: (v) => Math.floor(dateText(v)),
  TIMEVALUE: (v) => { const d = dateText(v); return d - Math.floor(d); },
  // YEARFRAC(start, end, [basis]): 0 US 30/360, 1 actual/actual, 2 actual/360, 3 actual/365, 4 European 30/360.
  YEARFRAC: (a, b, basis) => {
    let s = Math.floor(checkSerial(toNum(a))); let e = Math.floor(checkSerial(toNum(b)));
    if (s > e) [s, e] = [e, s];
    const k = basis == null ? 0 : Math.trunc(toNum(basis));
    const x = serialToDate(s); const y = serialToDate(e);
    const leap = (yr) => (yr % 4 === 0 && yr % 100 !== 0) || yr % 400 === 0;
    switch (k) {
      case 0: case 4: {
        let d1 = x.d; let d2 = y.d;
        if (k === 0) {
          const lastFeb = (dt) => dt.m === 2 && dt.d === daysIn(dt.y, 2);
          if (lastFeb(x) && lastFeb(y)) d2 = 30;
          if (lastFeb(x)) d1 = 30;
          if (d2 === 31 && d1 >= 30) d2 = 30;
          if (d1 === 31) d1 = 30;
        } else { if (d1 === 31) d1 = 30; if (d2 === 31) d2 = 30; }
        return ((y.y - x.y) * 360 + (y.m - x.m) * 30 + (d2 - d1)) / 360;
      }
      case 1: {
        if (x.y === y.y) return (e - s) / (leap(x.y) ? 366 : 365);
        const nextYear = dateToSerial(x.y + 1, x.m, x.d);
        if (e <= nextYear) return (e - s) / ((x.m <= 2 && leap(x.y)) || (y.m > 2 || (y.m === 2 && y.d === 29) ? leap(y.y) : false) ? 366 : 365);
        let days = 0; for (let yr = x.y; yr <= y.y; yr++) days += leap(yr) ? 366 : 365;
        return (e - s) / (days / (y.y - x.y + 1));
      }
      case 2: return (e - s) / 360;
      case 3: return (e - s) / 365;
      default: return ERR.num;
    }
  },
  // Months are added without running past month end: EDATE(Jan 31, 1) is Feb 28 (or 29), as in Excel.
  EDATE: (v, k) => { const d = serialToDate(Math.floor(toNum(v))); const m = d.m + Math.trunc(toNum(k)); return dateToSerial(d.y, m, Math.min(d.d, daysIn(d.y, m))); },
  EOMONTH: (v, k) => { const d = serialToDate(Math.floor(toNum(v))); return dateToSerial(d.y, d.m + Math.trunc(toNum(k)) + 1, 0); },
  DAYS: (a, b) => Math.floor(toNum(a)) - Math.floor(toNum(b)),
  NETWORKDAYS: (a, b, hol) => {
    const off = holidays(hol);
    let s = Math.floor(checkSerial(toNum(a))); const e = Math.floor(checkSerial(toNum(b)));
    let n = 0; const step = s <= e ? 1 : -1;
    for (; step > 0 ? s <= e : s >= e; s += step) { if (isWorkday(s, off)) n += step; }
    return n;
  },
  WORKDAY: (start, days, hol) => {
    const off = holidays(hol);
    let d = Math.floor(checkSerial(toNum(start))); let k = Math.trunc(toNum(days));
    const step = k < 0 ? -1 : 1;
    while (k !== 0) {
      d += step;
      if (d < 0 || d > MAX_SERIAL) return ERR.num; // ran past the dates Excel has
      if (isWorkday(d, off)) k -= step;
    }
    return d;
  },
  DATEDIF: (a, b, unit) => {
    const s0 = Math.floor(toNum(a)); const e0 = Math.floor(toNum(b));
    if (s0 > e0) return ERR.num;
    const s = serialToDate(s0); const e = serialToDate(e0);
    let months = (e.y - s.y) * 12 + (e.m - s.m);
    if (e.d < s.d) months -= 1;
    switch (toStr(unit).toUpperCase()) {
      case 'Y': return Math.floor(months / 12);
      case 'M': return months;
      case 'D': return e0 - s0;
      case 'YM': return months % 12;
      // Days past the last "same day of the month" (never negative: 31 Jan → 1 Mar counts from 29 Feb).
      case 'MD': return e.d >= s.d ? e.d - s.d : e0 - dateToSerial(e.y, e.m - 1, Math.min(s.d, daysIn(e.y, e.m - 1)));
      case 'YD': { let st = dateToSerial(e.y, s.m, Math.min(s.d, daysIn(e.y, s.m))); if (st > e0) st = dateToSerial(e.y - 1, s.m, Math.min(s.d, daysIn(e.y - 1, s.m))); return e0 - st; }
      default: return ERR.num;
    }
  },
  VLOOKUP: (needle, table, col, approx) => {
    const k = Math.trunc(toNum(col)) - 1;
    if (k < 0) return ERR.value;
    if (k >= dims(table).w) return ERR.ref;
    const i = lookupIndex(scalar(needle), lookupList(table, true), approx == null || toBool(approx) ? 1 : 0);
    return i < 0 ? ERR.na : valAt(table, i, k) ?? null;
  },
  HLOOKUP: (needle, table, row, approx) => {
    const k = Math.trunc(toNum(row)) - 1;
    if (k < 0 || k >= (table instanceof ColView ? table.n : grid(table).length)) return ERR.ref;
    const i = lookupIndex(scalar(needle), lookupList(table, false), approx == null || toBool(approx) ? 1 : 0);
    return i < 0 ? ERR.na : valAt(table, k, i) ?? null;
  },
  MATCH: (needle, range, mode) => {
    const list = lookupList(range, dims(range).h !== 1);
    const i = lookupIndex(scalar(needle), list, mode == null ? 1 : toNum(mode));
    return i < 0 ? ERR.na : i + 1;
  },
  // INDEX(array, row, [col]): row or column 0 gives the whole column / row (=SUM(INDEX(A1:C9, 0, 2))).
  INDEX: (range, r, c) => {
    const { h, w } = dims(range);
    let ri = r == null ? 1 : Math.trunc(toNum(scalar(r))); let ci = c == null ? (w > 1 && h > 1 ? 0 : 1) : Math.trunc(toNum(scalar(c)));
    if (h === 1 && c == null) { ci = ri; ri = 1; }
    if (ri < 0 || ci < 0 || ri > h || ci > w) return ERR.ref;
    if (ri === 0 && ci === 0) return range;
    if (ri === 0) {
      if (h === 1) return itemAt(range, 0, ci - 1);
      const rows = []; for (let i = 0; i < Math.min(h, grid(range).length); i++) rows.push([itemAt(range, i, ci - 1)]);
      return { rows, h, w: 1 };
    }
    if (ci === 0) {
      if (w === 1) return itemAt(range, ri - 1, 0);
      const row = []; for (let j = 0; j < w; j++) row.push(itemAt(range, ri - 1, j));
      return { rows: [row] };
    }
    const v = itemAt(range, ri - 1, ci - 1);
    return v === undefined ? ERR.ref : v;
  },
  // XLOOKUP(value, lookup, return, [if_not_found], [match_mode 0 / -1 / 1 / 2 wildcards], [search_mode 1 / -1 / 2 / -2]).
  XLOOKUP: (needle, look, ret, notFound, mm, sm) => {
    const dl = dims(look); const vertical = dl.h > 1 || dl.w === 1;
    const list = lookupList(look, vertical);
    const mode = mm == null ? 0 : Math.trunc(toNum(scalar(mm))); const search = sm == null ? 1 : Math.trunc(toNum(scalar(sm)));
    if (![0, -1, 1, 2].includes(mode) || ![1, -1, 2, -2].includes(search)) return ERR.value;
    const n = scalar(needle);
    if (isErr(n)) return n;
    const i = xIndex(n, list, mode, search);
    if (i < 0) return notFound == null ? ERR.na : notFound;
    if (vertical && ret instanceof ColView) return i < ret.h ? ret.at(i) : ERR.ref;
    const rg = grid(ret);
    if (vertical) { const row = rg[i]; if (!row) return ERR.ref; return row.length === 1 ? row[0] : { rows: [row] }; }
    const col = rg.map((row) => row[i]);
    if (col.some((x) => x === undefined)) return ERR.ref;
    return col.length === 1 ? col[0] : { rows: col.map((x) => [x]) };
  },
  XMATCH: (needle, look, mm, sm) => {
    const list = lookupList(look, dims(look).h !== 1);
    const mode = mm == null ? 0 : Math.trunc(toNum(scalar(mm))); const search = sm == null ? 1 : Math.trunc(toNum(scalar(sm)));
    if (![0, -1, 1, 2].includes(mode) || ![1, -1, 2, -2].includes(search)) return ERR.value;
    const i = xIndex(scalar(needle), list, mode, search);
    return i < 0 ? ERR.na : i + 1;
  },
  CHOOSE: (k, ...a) => {
    // An array of indexes picks item by item: CHOOSE({1,2}, 10, 20) is {10,20}.
    if (isArr(k)) return mapItems(k, (x, i, j) => { const n = isErr(x) ? x : Math.trunc(toNum(x)); return isErr(n) ? n : n >= 1 && n <= a.length ? pickItem(a[n - 1] ?? null, i, j) ?? null : ERR.value; });
    const i = Math.trunc(toNum(scalar(k))); return i >= 1 && i <= a.length ? a[i - 1] ?? null : ERR.value;
  },
  // LOOKUP(value, lookup_vector, [result_vector]): approximate match in sorted data (array form without result_vector).
  LOOKUP: (needle, look, ret) => {
    const g = grid(look);
    let list; let out;
    if (ret === undefined) {
      const wide = (g[0]?.length || 0) > g.length;
      list = wide ? g[0] : g.map((r) => r[0]);
      out = wide ? g[g.length - 1] : g.map((r) => r[r.length - 1]);
    } else {
      list = g.length === 1 ? g[0] : g.map((r) => r[0]);
      const rg = grid(ret);
      out = rg.length === 1 ? rg[0] : rg.map((r) => r[0]);
    }
    const i = lookupIndex(scalar(needle), list, 1);
    return i < 0 ? ERR.na : out[i] ?? ERR.na;
  },
  AVERAGEIFS: (target, ...a) => { const v = ifsNums(target, a); return v.length ? v.reduce((p, x) => p + x, 0) / v.length : ERR.div0; },
  MAXIFS: (target, ...a) => { const v = ifsNums(target, a); return v.length ? maxOf(v) : 0; },
  MINIFS: (target, ...a) => { const v = ifsNums(target, a); return v.length ? minOf(v) : 0; },
  // SORT(array, [sort_index], [order 1 / -1], [by_col]): spills the sorted copy (numbers, text, logicals, blanks last).
  SORT: (arr, idx, order, byCol) => {
    const cols = byCol != null && toBool(byCol);
    const g = cols ? transpose(grid(arr)) : grid(arr).map((r) => [...r]);
    const k = idx == null ? 0 : Math.trunc(toNum(scalar(idx))) - 1;
    const desc = order != null && toNum(scalar(order)) === -1;
    if (k < 0 || k >= (g[0]?.length || 0)) return ERR.value;
    const rank = (v) => (v == null || v === '' ? 4 : typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 3);
    const out = g.map((row, i) => ({ row, i })).sort((a, b) => {
      const x = a.row[k]; const y = b.row[k];
      const rx = rank(x); const ry = rank(y);
      if (rx === 4 || ry === 4) return rx - ry || a.i - b.i;
      let c = rx - ry;
      if (!c) c = compare(x, y, '<') ? -1 : compare(x, y, '>') ? 1 : 0;
      return (desc ? -c : c) || a.i - b.i;
    }).map((x) => x.row);
    return { rows: cols ? transpose(out) : out };
  },
  TRANSPOSE: (arr) => (isArr(arr) ? { rows: transpose(arr.rows) } : arr),
  ADDRESS: (row, col, abs, a1, sheet) => {
    const r = Math.trunc(toNum(row)); const c = Math.trunc(toNum(col)); const k = abs == null ? 1 : Math.trunc(toNum(abs));
    if (r < 1 || c < 1 || r > MAX_ROWS || c > MAX_COLS || k < 1 || k > 4) return ERR.value;
    const ref = a1 != null && !toBool(a1)
      ? `R${k === 1 || k === 2 ? r : `[${r}]`}C${k === 1 || k === 3 ? c : `[${c}]`}`
      : `${k === 1 || k === 3 ? '$' : ''}${colName(c - 1)}${k === 1 || k === 2 ? '$' : ''}${r}`;
    return sheet == null ? ref : `${quoteSheet(toStr(scalar(sheet)))}!${ref}`;
  },
  // Dynamic arrays: these return { rows } and spill into the cells below / right of the formula.
  UNIQUE: (arr, byCol, once) => {
    const cols = byCol != null && toBool(byCol);
    const g = cols ? transpose(grid(arr)) : grid(arr);
    const keyOf = (row) => row.map((v) => (typeof v === 'string' ? `s${v.toLowerCase()}` : `${typeof v}${v}`)).join('|');
    const counts = new Map();
    for (const row of g) { const k = keyOf(row); counts.set(k, (counts.get(k) || 0) + 1); }
    const seen = new Set();
    const only = once != null && toBool(once);
    const out = g.filter((row) => { const k = keyOf(row); if (seen.has(k)) return false; seen.add(k); return !only || counts.get(k) === 1; });
    if (!out.length) return ERR.calc;
    return { rows: cols ? transpose(out) : out };
  },
  FILTER: (arr, include, ifEmpty) => {
    const g = grid(arr); const inc = grid(include);
    const keep = (v) => { if (isErr(v)) throw v; return typeof v === 'number' ? v !== 0 : toBool(v); };
    let out;
    if (inc.length === g.length && inc[0]?.length === 1) out = g.filter((_, i) => keep(inc[i][0]));
    else if (inc.length === 1 && inc[0].length === (g[0]?.length || 0)) { const on = inc[0].map(keep); out = g.map((row) => row.filter((_, j) => on[j])); if (!out[0]?.length) out = []; } else return ERR.value;
    if (!out.length) return ifEmpty === undefined ? ERR.calc : ifEmpty;
    return { rows: out };
  },
  SEQUENCE: (rows, cols, start, stepBy) => {
    const R = Math.trunc(toNum(rows)); const C = cols == null ? 1 : Math.trunc(toNum(cols));
    const st = start == null ? 1 : toNum(start); const sp = stepBy == null ? 1 : toNum(stepBy);
    if (R < 1 || C < 1) return ERR.calc;
    if (R * C > 1_000_000) return ERR.num;
    return { rows: Array.from({ length: R }, (_, i) => Array.from({ length: C }, (__, j) => st + (i * C + j) * sp)) };
  },
  'RANK.EQ': (v, r, order) => FUNCS.RANK.fn(v, r, order),
  'RANK.AVG': (v, r, order) => {
    const x = toNum(v); const desc = !order || toNum(order) === 0;
    const n = sortedNums(r);
    const lo = bound(n, x, false); const hi = bound(n, x, true);
    if (lo === hi) return ERR.na;
    const first = desc ? n.length - hi : lo;
    return first + 1 + (hi - lo - 1) / 2;
  },
  // AVERAGEA: text counts as 0 and TRUE as 1 (blanks are skipped), as in Excel.
  AVERAGEA: (...a) => {
    const vals = [];
    for (const { v } of flat(a)) { if (isErr(v)) throw v; if (v === null || v === undefined) continue; vals.push(typeof v === 'number' ? v : typeof v === 'boolean' ? (v ? 1 : 0) : 0); }
    return vals.length ? vals.reduce((s, x) => s + x, 0) / vals.length : ERR.div0;
  },
  T: (v) => { const x = scalar(v); if (isErr(x)) return x; return typeof x === 'string' ? x : ''; },
  NUMBERVALUE: (text, dec, grp) => {
    const d = dec == null ? '.' : toStr(dec)[0] || '.'; const g = grp == null ? ',' : toStr(grp)[0] || ',';
    let t = toStr(scalar(text)).replace(/\s/g, '');
    if (!t) return 0;
    let pct = 0; while (t.endsWith('%')) { pct++; t = t.slice(0, -1); }
    t = t.split(g).join('');
    if (t.split(d).length > 2) return ERR.value;
    t = t.replace(d, '.');
    if (!/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return ERR.value;
    return Number(t) / 100 ** pct;
  },
  XIRR: (values, dates, guess) => {
    const cf = grid(values).flat(); const ds = grid(dates).flat();
    if (cf.length !== ds.length || cf.length < 2) return ERR.num;
    const c = cf.map(toNum); const d = ds.map((x) => Math.floor(toNum(x)));
    if (!c.some((x) => x > 0) || !c.some((x) => x < 0)) return ERR.num;
    const d0 = d[0];
    return newton((r) => c.reduce((s, x, i) => s + x / (1 + r) ** ((d[i] - d0) / 365), 0), toNum(guess ?? 0.1));
  },
  // AGGREGATE(function 1–19, options, ref, [k]): options 2, 3, 6 and 7 leave errors out (hidden rows are counted).
  AGGREGATE: (fn, opt, ref, k) => {
    const f = Math.trunc(toNum(fn)); const o = Math.trunc(toNum(opt ?? 0));
    const names = { 1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT', 7: 'STDEV.S', 8: 'STDEV.P', 9: 'SUM', 10: 'VAR.S', 11: 'VAR.P', 12: 'MEDIAN', 13: 'MODE', 14: 'LARGE', 15: 'SMALL', 16: 'PERCENTILE.INC', 17: 'QUARTILE.INC' };
    const name = names[f]; if (!name || !FUNCS[name]) return ERR.value;
    const skipErr = [2, 3, 6, 7].includes(o);
    const vals = grid(ref).flat().filter((v) => !(skipErr && isErr(v)));
    const arr = { rows: [vals] };
    return f >= 14 ? FUNCS[name].fn(arr, k) : FUNCS[name].fn(arr);
  },
  SORTBY: (arr, ...a) => {
    const g = grid(arr).map((r) => [...r]);
    const keys = [];
    for (let i = 0; i < a.length; i += 2) {
      const by = grid(a[i]).flat();
      if (by.length !== g.length) return ERR.value;
      keys.push({ by, desc: a[i + 1] != null && toNum(scalar(a[i + 1])) === -1 });
    }
    const rank = (v) => (v == null || v === '' ? 4 : typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : typeof v === 'boolean' ? 2 : 3);
    const order = g.map((row, i) => i).sort((x, y) => {
      for (const { by, desc } of keys) {
        const p = by[x]; const q = by[y]; const rp = rank(p); const rq = rank(q);
        if (rp === 4 || rq === 4) { if (rp !== rq) return rp - rq; continue; }
        let c = rp - rq;
        if (!c) c = compare(p, q, '<') ? -1 : compare(p, q, '>') ? 1 : 0;
        if (c) return desc ? -c : c;
      }
      return x - y;
    });
    return { rows: order.map((i) => g[i]) };
  },
  TEXTSPLIT: (text, colDelim, rowDelim, ignoreEmpty, matchMode, pad) => {
    const t = toStr(scalar(text));
    const ci = matchMode != null && toNum(scalar(matchMode)) === 1;
    const delims = (d) => (d == null ? [] : grid(d).flat().map((x) => toStr(x)).filter((x) => x !== ''));
    const split = (str, ds) => {
      if (!ds.length) return [str];
      const esc = ds.map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      return str.split(new RegExp(esc, ci ? 'i' : ''));
    };
    const skip = ignoreEmpty != null && toBool(scalar(ignoreEmpty));
    let rows = split(t, delims(rowDelim)).map((r) => split(r, delims(colDelim)));
    if (skip) rows = rows.map((r) => r.filter((x) => x !== '')).filter((r) => r.length);
    if (!rows.length) return ERR.calc;
    const w = Math.max(...rows.map((r) => r.length));
    const fill = pad === undefined ? ERR.na : scalar(pad);
    return { rows: rows.map((r) => [...r, ...Array(w - r.length).fill(fill)]) };
  },
  TEXTBEFORE: (text, delim, inst, matchMode, matchEnd, ifNotFound) => textAround(true, text, delim, inst, matchMode, matchEnd, ifNotFound),
  TEXTAFTER: (text, delim, inst, matchMode, matchEnd, ifNotFound) => textAround(false, text, delim, inst, matchMode, matchEnd, ifNotFound),
  VSTACK: (...a) => {
    const parts = a.map(grid); const w = Math.max(...parts.map((g) => g[0]?.length || 0));
    return { rows: parts.flatMap((g) => g.map((r) => [...r, ...Array(w - r.length).fill(ERR.na)])) };
  },
  HSTACK: (...a) => {
    const parts = a.map(grid); const h = Math.max(...parts.map((g) => g.length));
    return { rows: Array.from({ length: h }, (_, i) => parts.flatMap((g) => g[i] || Array(g[0]?.length || 1).fill(ERR.na))) };
  },
  CHOOSECOLS: (arr, ...idx) => {
    const g = grid(arr); const w = g[0]?.length || 0;
    const cols = idx.map((x) => { const k = Math.trunc(toNum(scalar(x))); return k < 0 ? w + k : k - 1; });
    if (!cols.length || cols.some((c) => c < 0 || c >= w)) return ERR.value;
    return { rows: g.map((r) => cols.map((c) => r[c])) };
  },
  CHOOSEROWS: (arr, ...idx) => {
    const g = grid(arr); const h = g.length;
    const rs = idx.map((x) => { const k = Math.trunc(toNum(scalar(x))); return k < 0 ? h + k : k - 1; });
    if (!rs.length || rs.some((r) => r < 0 || r >= h)) return ERR.value;
    return { rows: rs.map((r) => [...g[r]]) };
  },
  TAKE: (arr, rows, cols) => {
    const g = grid(arr);
    const pick = (list, n) => (n == null ? list : n >= 0 ? list.slice(0, n) : list.slice(n));
    const out = pick(g, rows == null ? null : Math.trunc(toNum(scalar(rows)))).map((r) => pick(r, cols == null ? null : Math.trunc(toNum(scalar(cols)))));
    return out.length && out[0].length ? { rows: out } : ERR.calc;
  },
  DROP: (arr, rows, cols) => {
    const g = grid(arr);
    const cut = (list, n) => (n == null || n === 0 ? list : n > 0 ? list.slice(n) : list.slice(0, n));
    const out = cut(g, rows == null ? null : Math.trunc(toNum(scalar(rows)))).map((r) => cut(r, cols == null ? null : Math.trunc(toNum(scalar(cols)))));
    return out.length && out[0].length ? { rows: out } : ERR.calc;
  },
  TOCOL: (arr, ignore, byCol) => { const v = toList(arr, ignore, byCol); return v.length ? { rows: v.map((x) => [x]) } : ERR.calc; },
  TOROW: (arr, ignore, byCol) => { const v = toList(arr, ignore, byCol); return v.length ? { rows: [v] } : ERR.calc; },
  FIXED: (n, dec, noCommas) => {
    const d = dec == null ? 2 : Math.trunc(toNum(dec)); const x = round(toNum(n), d);
    const s0 = Math.abs(x).toFixed(Math.max(0, d));
    const [i, f] = s0.split('.');
    const int = noCommas != null && toBool(noCommas) ? i : i.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return `${x < 0 ? '-' : ''}${int}${f ? `.${f}` : ''}`;
  },
  // PERCENTRANK(array, x, [significance 3]): x's rank in the array as a fraction (interpolated between values),
  // cut (not rounded) to `significance` digits. .EXC leaves out 0 and 1.
  PERCENTRANK: (r, x, sig) => percentRank(r, x, sig, false),
  'PERCENTRANK.INC': (r, x, sig) => percentRank(r, x, sig, false),
  'PERCENTRANK.EXC': (r, x, sig) => percentRank(r, x, sig, true),
  'CEILING.MATH': (n, sig, mode) => {
    const x = toNum(n); const s = Math.abs(sig == null ? 1 : toNum(sig)); if (s === 0) return 0;
    const away = mode != null && toNum(mode) !== 0;
    return r15(x < 0 && away ? -Math.ceil(r15(-x / s)) * s : Math.ceil(r15(x / s)) * s);
  },
  'FLOOR.MATH': (n, sig, mode) => {
    const x = toNum(n); const s = Math.abs(sig == null ? 1 : toNum(sig)); if (s === 0) return 0;
    const toward = mode != null && toNum(mode) !== 0;
    return r15(x < 0 && toward ? -Math.floor(r15(-x / s)) * s : Math.floor(r15(x / s)) * s);
  },
  'NETWORKDAYS.INTL': (a, b, weekend, hol) => {
    const off = holidays(hol); const we = weekendDays(weekend);
    if (!we) return ERR.value;
    let s = Math.floor(checkSerial(toNum(a))); const e = Math.floor(checkSerial(toNum(b)));
    let n = 0; const step = s <= e ? 1 : -1;
    for (; step > 0 ? s <= e : s >= e; s += step) if (!we.has(dowOf(s)) && !off.has(s)) n += step;
    return n;
  },
  'WORKDAY.INTL': (start, days, weekend, hol) => {
    const off = holidays(hol); const we = weekendDays(weekend);
    if (!we || we.size === 7) return ERR.value;
    let d = Math.floor(checkSerial(toNum(start))); let k = Math.trunc(toNum(days));
    const step = k < 0 ? -1 : 1;
    while (k !== 0) {
      d += step;
      if (d < 0 || d > MAX_SERIAL) return ERR.num;
      if (!we.has(dowOf(d)) && !off.has(d)) k -= step;
    }
    return d;
  },
  // DAYS360: the US (NASD) method, or the European one with method TRUE.
  DAYS360: (a, b, method) => {
    const x = serialToDate(Math.floor(toNum(a))); const y = serialToDate(Math.floor(toNum(b)));
    let d1 = x.d; let d2 = y.d;
    if (method != null && toBool(method)) { d1 = Math.min(d1, 30); d2 = Math.min(d2, 30); } else {
      const lastFeb = (d) => d.m === 2 && d.d === daysIn(d.y, 2);
      if (lastFeb(x) && lastFeb(y)) d2 = 30;
      if (lastFeb(x)) d1 = 30;
      if (d2 === 31 && d1 >= 30) d2 = 30;
      if (d1 === 31) d1 = 30;
    }
    return (y.y - x.y) * 360 + (y.m - x.m) * 30 + (d2 - d1);
  },
  EFFECT: (r, n) => { const x = toNum(r); const k = Math.trunc(toNum(n)); if (x <= 0 || k < 1) return ERR.num; return (1 + x / k) ** k - 1; },
  NOMINAL: (r, n) => { const x = toNum(r); const k = Math.trunc(toNum(n)); if (x <= 0 || k < 1) return ERR.num; return k * ((1 + x) ** (1 / k) - 1); },
  DB: (cost, salvage, life, period, month) => {
    const c = toNum(cost); const sv = toNum(salvage); const l = toNum(life); const p = Math.trunc(toNum(period)); const m = month == null ? 12 : Math.trunc(toNum(month));
    if (c < 0 || sv < 0 || l <= 0 || p < 1 || p > l + 1 || m < 1 || m > 12) return ERR.num;
    const rate = Math.round((1 - (sv / c) ** (1 / l)) * 1000) / 1000;
    let total = 0; let dep = 0;
    for (let i = 1; i <= p; i++) {
      dep = i === 1 ? (c * rate * m) / 12 : i === Math.floor(l) + 1 ? ((c - total) * rate * (12 - m)) / 12 : (c - total) * rate;
      total += dep;
    }
    return dep;
  },
  DDB: (cost, salvage, life, period, factor) => {
    const c = toNum(cost); const sv = toNum(salvage); const l = toNum(life); const p = toNum(period); const f = factor == null ? 2 : toNum(factor);
    if (c < 0 || sv < 0 || l <= 0 || p <= 0 || p > l || f <= 0) return ERR.num;
    let book = c; let dep = 0;
    for (let i = 1; i <= p; i++) { dep = Math.min(book * (f / l), Math.max(0, book - sv)); book -= dep; }
    return dep;
  },
  TYPE: (v) => (isArr(v) ? 64 : isErr(v) ? 16 : typeof v === 'number' || v == null ? 1 : typeof v === 'string' ? 2 : typeof v === 'boolean' ? 4 : 16),
  ROWS: (r) => dims(r).h,
  COLUMNS: (r) => dims(r).w,
  PMT: (rate, n, pv, fv, type) => pmt(toNum(rate), toNum(n), toNum(pv), toNum(fv ?? 0), toNum(type ?? 0)),
  FV: (rate, n, p, pv, type) => fvOf(toNum(rate), toNum(n), toNum(p ?? 0), toNum(pv ?? 0), toNum(type ?? 0)),
  PV: (rate, n, p, fv, type) => {
    const r = toNum(rate); const k = toNum(n); const m = toNum(p); const f = toNum(fv ?? 0); const t = toNum(type ?? 0);
    if (r === 0) return -(f + m * k);
    const x = (1 + r) ** k;
    return -(f + (m * (1 + r * t) * (x - 1)) / r) / x;
  },
  NPER: (rate, p, pv, fv, type) => {
    const r = toNum(rate); const m = toNum(p); const v = toNum(pv); const f = toNum(fv ?? 0); const t = toNum(type ?? 0);
    if (r === 0) return m === 0 ? ERR.num : -(v + f) / m;
    const a = m * (1 + r * t) - f * r; const b = v * r + m * (1 + r * t);
    if (b === 0 || a / b <= 0) return ERR.num;
    return Math.log(a / b) / Math.log(1 + r);
  },
  RATE: (n, p, pv, fv, type, guess) => {
    const k = toNum(n); const m = toNum(p); const v = toNum(pv); const f = toNum(fv ?? 0); const t = toNum(type ?? 0);
    if (k <= 0 || (m === 0 && v === 0 && f === 0)) return ERR.num; // no cash flows: no rate to find
    const g = (x) => (Math.abs(x) < 1e-12 ? v + m * k + f : v * (1 + x) ** k + m * (1 + x * t) * (((1 + x) ** k - 1) / x) + f);
    return newton(g, toNum(guess ?? 0.1));
  },
  NPV: (rate, ...a) => { const r = toNum(rate); return nums(a).reduce((s, x, i) => s + x / (1 + r) ** (i + 1), 0); },
  IRR: (vals, guess) => {
    const cf = nums([vals]);
    if (!cf.some((x) => x > 0) || !cf.some((x) => x < 0)) return ERR.num;
    return newton((x) => cf.reduce((s, c, i) => s + c / (1 + x) ** i, 0), toNum(guess ?? 0.1));
  },
  IPMT: (rate, per, n, pv, fv, type) => ipmt(toNum(rate), toNum(per), toNum(n), toNum(pv), toNum(fv ?? 0), toNum(type ?? 0)),
  PPMT: (rate, per, n, pv, fv, type) => {
    const r = toNum(rate); const k = toNum(n); const v = toNum(pv); const f = toNum(fv ?? 0); const t = toNum(type ?? 0);
    return pmt(r, k, v, f, t) - ipmt(r, toNum(per), k, v, f, t);
  },
  SLN: (cost, salvage, life) => { const l = toNum(life); if (l === 0) return ERR.div0; return (toNum(cost) - toNum(salvage)) / l; },
  // Interest / principal paid between two payments (both counted), as Excel's CUMIPMT / CUMPRINC.
  CUMIPMT: (rate, n, pv, from, to, type) => {
    const r = toNum(rate); const k = toNum(n); const v = toNum(pv); const a = Math.ceil(toNum(from)); const b = Math.floor(toNum(to)); const t = toNum(type);
    if (r <= 0 || k <= 0 || v <= 0 || a < 1 || b < a || b > k || (t !== 0 && t !== 1)) return ERR.num;
    let s = 0; for (let p = a; p <= b; p++) s += ipmt(r, p, k, v, 0, t);
    return s;
  },
  CUMPRINC: (rate, n, pv, from, to, type) => {
    const r = toNum(rate); const k = toNum(n); const v = toNum(pv); const a = Math.ceil(toNum(from)); const b = Math.floor(toNum(to)); const t = toNum(type);
    if (r <= 0 || k <= 0 || v <= 0 || a < 1 || b < a || b > k || (t !== 0 && t !== 1)) return ERR.num;
    const m = pmt(r, k, v, 0, t);
    let s = 0; for (let p = a; p <= b; p++) s += m - ipmt(r, p, k, v, 0, t);
    return s;
  },
  XNPV: (rate, values, dates) => {
    const r = toNum(scalar(rate)); const cf = grid(values).flat(); const ds = grid(dates).flat();
    if (cf.length !== ds.length || !cf.length || r <= -1) return ERR.num;
    const c = cf.map(toNum); const d = ds.map((x) => Math.floor(toNum(x)));
    if (d.some((x) => x < d[0])) return ERR.num;
    return c.reduce((s, x, i) => s + x / (1 + r) ** ((d[i] - d[0]) / 365), 0);
  },
  CORREL: (ky, kx) => correl(ky, kx),
  PEARSON: (ky, kx) => correl(ky, kx),
  RSQ: (ky, kx) => correl(ky, kx) ** 2,
  SLOPE: (ky, kx) => fitOf(ky, kx).m,
  INTERCEPT: (ky, kx) => fitOf(ky, kx).b,
  FORECAST: (x, ky, kx) => { const f = fitOf(ky, kx); return f.b + f.m * toNum(x); },
  'FORECAST.LINEAR': (x, ky, kx) => fns.FORECAST(x, ky, kx),
  // TREND for one set of x values: the least-squares line (through 0 when const is FALSE) at new_x.
  TREND: (ky, kx, nx, cst) => {
    const { h, w } = dims(ky); const n = h * w;
    const kxs = kx == null ? { rows: Array.from({ length: h }, (_, i) => Array.from({ length: w }, (__, j) => i * w + j + 1)) } : kx; // 1, 2, 3… shaped like known_y
    if (dims(kxs).h * dims(kxs).w !== n) return ERR.ref;
    const [ys, xs] = xyPairs(ky, kxs);
    if (!ys.length) return ERR.value;
    let m = 0; let b = 0;
    if (cst == null || toBool(scalar(cst))) {
      const f = linFit(ys, xs);
      if (f.sxx === 0) b = ys.reduce((s, y) => s + y, 0) / ys.length; else ({ m, b } = f);
    } else {
      const sxx = xs.reduce((s, x) => s + x * x, 0); m = sxx ? xs.reduce((s, x, i) => s + x * ys[i], 0) / sxx : 0;
    }
    const target = nx ?? kxs;
    return isArr(target) ? { rows: grid(target).map((row) => row.map((x) => b + m * toNum(x))) } : b + m * toNum(target);
  },
  FREQUENCY: (data, bins) => {
    const v = nums([data]); const bs = nums([bins]);
    const order = bs.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]);
    const counts = new Array(bs.length + 1).fill(0);
    for (const x of v) { const k = order.findIndex(([b]) => x <= b); counts[k < 0 ? bs.length : order[k][1]]++; }
    return { rows: counts.map((n) => [n]) };
  },
  MMULT: (a, b) => {
    const A = grid(a); const B = grid(b);
    const n = A[0]?.length || 0;
    if (!n || n !== B.length) return ERR.value;
    const num = (x) => { if (isErr(x)) throw x; if (typeof x !== 'number') throw ERR.value; return x; };
    return { rows: A.map((row) => B[0].map((_, j) => row.reduce((s, x, k) => s + num(x) * num(B[k][j]), 0))) };
  },
  GCD: (...a) => { const v = wholes(a); return v.length ? v.reduce(gcd2) : 0; },
  LCM: (...a) => { const v = wholes(a); if (!v.length || v.includes(0)) return 0; return v.reduce((p, x) => (p / gcd2(p, x)) * x); },
  COMBIN: (n0, k0) => {
    const n = Math.trunc(toNum(n0)); const k = Math.trunc(toNum(k0));
    if (n < 0 || k < 0 || n < k) return ERR.num;
    let r = 1; for (let i = 1; i <= Math.min(k, n - k); i++) r = (r * (n - i + 1)) / i;
    return Math.round(r);
  },
  RADIANS: (d) => (toNum(d) * Math.PI) / 180,
  DEGREES: (r) => (toNum(r) * 180) / Math.PI,
  EVEN: (n) => { const x = toNum(n); const s = x < 0 ? -1 : 1; return s * Math.ceil(r15(Math.abs(x)) / 2) * 2; },
  ODD: (n) => { const x = toNum(n); const s = x < 0 ? -1 : 1; let a = Math.ceil(r15(Math.abs(x))); if (a % 2 === 0) a += 1; return s * a; },
  MAXA: (...a) => { const n = numsA(a); return n.length ? maxOf(n) : 0; },
  MINA: (...a) => { const n = numsA(a); return n.length ? minOf(n) : 0; },
  'NORM.DIST': (x, mean, sd, cum) => {
    const m = toNum(mean); const s = toNum(sd); if (s <= 0) return ERR.num;
    const z = (toNum(x) - m) / s;
    return toBool(scalar(cum)) ? normCdf(z) : normPdf(z) / s;
  },
  NORMDIST: (x, mean, sd, cum) => fns['NORM.DIST'](x, mean, sd, cum),
  'NORM.INV': (p, mean, sd) => { const s = toNum(sd); if (s <= 0) return ERR.num; return toNum(mean) + s * normInv(toNum(p)); },
  NORMINV: (p, mean, sd) => fns['NORM.INV'](p, mean, sd),
  'NORM.S.DIST': (z, cum) => (toBool(scalar(cum)) ? normCdf(toNum(z)) : normPdf(toNum(z))),
  NORMSDIST: (z) => normCdf(toNum(z)),
  'NORM.S.INV': (p) => normInv(toNum(p)),
  NORMSINV: (p) => normInv(toNum(p)),
  // Database functions; x: where the database and criteria are (for computed criteria), see the DB loop below.
  DSUM: (d, f, c, x) => dbNums(d, f, c, x).reduce((s, n) => s + n, 0),
  DCOUNT: (d, f, c, x) => (f == null ? dbValues(d, null, c, x).length : dbNums(d, f, c, x).length),
  DCOUNTA: (d, f, c, x) => dbValues(d, f, c, x).filter((v) => v !== null && v !== undefined).length,
  DAVERAGE: (d, f, c, x) => { const v = dbNums(d, f, c, x); return v.length ? v.reduce((s, n) => s + n, 0) / v.length : ERR.div0; },
  DMAX: (d, f, c, x) => { const v = dbNums(d, f, c, x); return v.length ? maxOf(v) : 0; },
  DMIN: (d, f, c, x) => { const v = dbNums(d, f, c, x); return v.length ? minOf(v) : 0; },
  DPRODUCT: (d, f, c, x) => dbNums(d, f, c, x).reduce((s, n) => s * n, 1),
  DSTDEV: (d, f, c, x) => { const v = variance(dbNums(d, f, c, x), true); return isErr(v) ? v : Math.sqrt(v); },
  DSTDEVP: (d, f, c, x) => { const v = variance(dbNums(d, f, c, x), false); return isErr(v) ? v : Math.sqrt(v); },
  DVAR: (d, f, c, x) => variance(dbNums(d, f, c, x), true),
  DVARP: (d, f, c, x) => variance(dbNums(d, f, c, x), false),
  DGET: (d, f, c, x) => { const v = dbValues(d, f, c, x); return v.length === 1 ? v[0] ?? 0 : v.length ? ERR.num : ERR.value; },
  // More statistics (numbers only; text and blanks in ranges are skipped, as in Excel).
  GEOMEAN: (...a) => { const n = nums(a); if (!n.length || n.some((x) => x <= 0)) return ERR.num; return Math.exp(n.reduce((s, x) => s + Math.log(x), 0) / n.length); },
  HARMEAN: (...a) => { const n = nums(a); if (!n.length || n.some((x) => x <= 0)) return ERR.num; return n.length / n.reduce((s, x) => s + 1 / x, 0); },
  'PERCENTILE.EXC': (r, k) => percentileExc(nums([r]), toNum(k)),
  'QUARTILE.EXC': (r, q) => { const k = Math.trunc(toNum(q)); return k < 1 || k > 3 ? ERR.num : percentileExc(nums([r]), k / 4); },
  // MODE.MULT: every most frequent value (seen more than once), in the order they first appear, as a column.
  'MODE.MULT': (...a) => {
    const counts = new Map();
    for (const x of nums(a)) counts.set(x, (counts.get(x) || 0) + 1);
    const most = Math.max(0, ...counts.values());
    if (most < 2) return ERR.na;
    return { rows: [...counts].filter(([, n]) => n === most).map(([x]) => [x]) };
  },
  AVEDEV: (...a) => { const n = nums(a); if (!n.length) return ERR.num; const m = n.reduce((s, x) => s + x, 0) / n.length; return n.reduce((s, x) => s + Math.abs(x - m), 0) / n.length; },
  DEVSQ: (...a) => { const n = nums(a); if (!n.length) return ERR.num; const m = n.reduce((s, x) => s + x, 0) / n.length; return n.reduce((s, x) => s + (x - m) ** 2, 0); },
  SKEW: (...a) => {
    const n = nums(a); const k = n.length; const v = variance(n, true);
    if (k < 3 || isErr(v) || v === 0) return ERR.div0;
    const m = n.reduce((s, x) => s + x, 0) / k; const sd = Math.sqrt(v);
    return (k / ((k - 1) * (k - 2))) * n.reduce((s, x) => s + ((x - m) / sd) ** 3, 0);
  },
  KURT: (...a) => {
    const n = nums(a); const k = n.length; const v = variance(n, true);
    if (k < 4 || isErr(v) || v === 0) return ERR.div0;
    const m = n.reduce((s, x) => s + x, 0) / k; const sd = Math.sqrt(v);
    const sum4 = n.reduce((s, x) => s + ((x - m) / sd) ** 4, 0);
    return ((k * (k + 1)) / ((k - 1) * (k - 2) * (k - 3))) * sum4 - (3 * (k - 1) ** 2) / ((k - 2) * (k - 3));
  },
  STANDARDIZE: (x, mean, sd) => { const s = toNum(sd); if (s <= 0) return ERR.num; return (toNum(x) - toNum(mean)) / s; },
  'COVARIANCE.P': (a, b) => covariance(a, b, false),
  'COVARIANCE.S': (a, b) => covariance(a, b, true),
  COVAR: (a, b) => covariance(a, b, false),
  // TRIMMEAN(array, percent): the mean without the top and bottom `percent` of the values (half from each end).
  TRIMMEAN: (r, pct) => {
    const n = nums([r]).sort((x, y) => x - y); const p = toNum(pct);
    if (!n.length || p < 0 || p >= 1) return ERR.num;
    const cut = Math.floor((n.length * p) / 2);
    const kept = n.slice(cut, n.length - cut);
    return kept.reduce((s, x) => s + x, 0) / kept.length;
  },
  PERMUT: (n0, k0) => {
    const n = Math.trunc(toNum(n0)); const k = Math.trunc(toNum(k0));
    if (n < 0 || k < 0 || n < k) return ERR.num;
    let p = 1; for (let i = 0; i < k; i++) p *= n - i;
    return p;
  },
  // Trigonometry (angles in radians).
  SIN: (n) => Math.sin(toNum(n)),
  COS: (n) => Math.cos(toNum(n)),
  TAN: (n) => Math.tan(toNum(n)),
  ASIN: (n) => { const x = toNum(n); return x < -1 || x > 1 ? ERR.num : Math.asin(x); },
  ACOS: (n) => { const x = toNum(n); return x < -1 || x > 1 ? ERR.num : Math.acos(x); },
  ATAN: (n) => Math.atan(toNum(n)),
  ATAN2: (x0, y0) => { const x = toNum(x0); const y = toNum(y0); return x === 0 && y === 0 ? ERR.div0 : Math.atan2(y, x); },
  SINH: (n) => Math.sinh(toNum(n)),
  COSH: (n) => Math.cosh(toNum(n)),
  TANH: (n) => Math.tanh(toNum(n)),
  // RANDARRAY([rows], [columns], [min], [max], [whole_number]): random numbers that spill.
  RANDARRAY: (rows, cols, min, max, whole) => {
    const R = rows == null ? 1 : Math.trunc(toNum(rows)); const C = cols == null ? 1 : Math.trunc(toNum(cols));
    const lo = min == null ? 0 : toNum(min); const hi = max == null ? 1 : toNum(max);
    const int = whole != null && toBool(scalar(whole));
    if (R < 1 || C < 1 || hi < lo) return ERR.value;
    if (R * C > 1_000_000) return ERR.num;
    const one = () => (int ? Math.ceil(lo) + Math.floor(Math.random() * (Math.floor(hi) - Math.ceil(lo) + 1)) : lo + Math.random() * (hi - lo));
    return { rows: Array.from({ length: R }, () => Array.from({ length: C }, one)) };
  },
  // EXPAND(array, rows, [columns], [pad_with]): the array made bigger, new places filled with pad_with (#N/A).
  EXPAND: (arr, rows, cols, pad) => {
    const g = grid(arr); const h = g.length; const w = g[0]?.length || 0;
    const R = rows == null ? h : Math.trunc(toNum(scalar(rows))); const C = cols == null ? w : Math.trunc(toNum(scalar(cols)));
    if (R < h || C < w) return ERR.value;
    if (R * C > 1_000_000) return ERR.num;
    const fill = pad == null ? ERR.na : scalar(pad);
    return { rows: Array.from({ length: R }, (_, i) => Array.from({ length: C }, (__, j) => (i < h && j < w ? g[i][j] : fill))) };
  },
  // WRAPROWS / WRAPCOLS(vector, wrap_count, [pad_with]): a row or column cut into rows (columns) of wrap_count.
  WRAPROWS: (vec, count, pad) => wrapVector(vec, count, pad, false),
  WRAPCOLS: (vec, count, pad) => wrapVector(vec, count, pad, true),
  // ERROR.TYPE(error_val): 1 #NULL!, 2 #DIV/0!, 3 #VALUE!, 4 #REF!, 5 #NAME?, 6 #NUM!, 7 #N/A, 9 #SPILL!, 14 #CALC!.
  'ERROR.TYPE': (v) => {
    const x = scalar(v);
    const n = isErr(x) ? { '#NULL!': 1, '#DIV/0!': 2, '#VALUE!': 3, '#REF!': 4, '#NAME?': 5, '#NUM!': 6, '#N/A': 7, '#SPILL!': 9, '#CALC!': 14 }[x.code] : undefined;
    return n ?? ERR.na;
  },
};
/** PERCENTILE.EXC / QUARTILE.EXC: like PERCENTILE but p is placed among n + 1 slots, so 0 and 1 (and close to them) are #NUM!. */
function percentileExc(list, p) {
  const n = [...list].sort((x, y) => x - y);
  const pos = p * (n.length + 1);
  if (!n.length || p <= 0 || p >= 1 || pos < 1 || pos > n.length) return ERR.num;
  const lo = Math.floor(pos);
  return lo >= n.length ? n[n.length - 1] : n[lo - 1] + (pos - lo) * (n[lo] - n[lo - 1]);
}
/** COVARIANCE.P / .S over pairs of numbers in the same places (#N/A when the arrays differ in size). */
function covariance(a, b, sample) {
  const [ys, xs] = xyPairs(a, b);
  const k = ys.length;
  if (k < (sample ? 2 : 1)) return ERR.div0;
  const my = ys.reduce((s, x) => s + x, 0) / k; const mx = xs.reduce((s, x) => s + x, 0) / k;
  return ys.reduce((s, y, i) => s + (y - my) * (xs[i] - mx), 0) / (k - (sample ? 1 : 0));
}
/** WRAPROWS / WRAPCOLS: a one-row or one-column array cut into pieces of `count` (#VALUE! for a 2-D one). */
function wrapVector(vec, count, pad, byCol) {
  const g = grid(vec);
  if (g.length > 1 && (g[0]?.length || 0) > 1) return ERR.value;
  const items = g.flat(); const k = Math.trunc(toNum(scalar(count)));
  if (k < 1) return ERR.num;
  const fill = pad == null ? ERR.na : scalar(pad);
  const pieces = [];
  for (let i = 0; i < items.length; i += k) { const p = items.slice(i, i + k); while (p.length < k) p.push(fill); pieces.push(p); }
  if (!pieces.length) return ERR.calc;
  return { rows: byCol ? transpose(pieces) : pieces };
}

/** The reference a text names ("B3", "Sheet2!A1:B4", a defined name) as a parse node, or null. */
function refFromText(t) {
  const ast = String(t).trim() ? parsed(String(t).trim()) : null;
  return ast && ['ref', 'range', 'name'].includes(ast.t) ? ast : null;
}
/**
 * INDIRECT's arguments → the reference node its text names: A1 style, or R1C1 style when a1 is FALSE (R2C3,
 * R[-1]C[2], R1C1:R3C2, R2 / C3 for a whole row / column, with a sheet name before "!"). null when it names none.
 */
function indirectNode(args, ev, eng) {
  const text = toStr(scalar(ev(args[0])));
  const a1 = args[1] && args[1].t !== 'missing' ? scalar(ev(args[1])) : true;
  if (isErr(a1)) return a1;
  if (toBool(a1)) return refFromText(text);
  const t = text.trim();
  const bang = t.lastIndexOf('!');
  const sheet = bang >= 0 ? unquote(t.slice(0, bang)) : null;
  const cur = eng.cur || { r: 0, c: 0 };
  const part = (p) => {
    const m = /^(R(\[-?\d+\]|\d+)?)?(C(\[-?\d+\]|\d+)?)?$/i.exec(p);
    if (!p || !m || (!m[1] && !m[3])) return null;
    const at = (x, base) => (x == null ? base : x[0] === '[' ? base + Number(x.slice(1, -1)) : Number(x) - 1);
    return { r: m[1] ? at(m[2], cur.r) : null, c: m[3] ? at(m[4], cur.c) : null };
  };
  const ps = (bang >= 0 ? t.slice(bang + 1) : t).split(':').map(part);
  if (!ps.length || ps.length > 2 || ps.some((p) => !p)) { const n = refFromText(t); return n?.t === 'name' ? n : null; } // a defined name
  const [p, q = p] = ps;
  const ok = (x, max) => x == null || (x >= 0 && x < max);
  if (![p, q].every((x) => ok(x.r, MAX_ROWS) && ok(x.c, MAX_COLS))) return null;
  if ((p.r == null) !== (q.r == null) || (p.c == null) !== (q.c == null)) return null;
  const r1 = p.r ?? 0; const r2 = q.r ?? MAX_ROWS - 1; const c1 = p.c ?? 0; const c2 = q.c ?? MAX_COLS - 1;
  if (r1 === r2 && c1 === c2 && p.r != null && p.c != null) return { t: 'ref', sheet, r: r1, c: c1 };
  return { t: 'range', sheet, r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) };
}
/** CELL(info_type, [reference]) — see lazy.CELL. */
function cellInfo(args, ev, eng, si) {
  const info = toStr(scalar(ev(args[0]))).trim().toLowerCase();
  let g = null;
  if (args[1] && args[1].t !== 'missing') {
    g = eng.evalRef(args[1], si);
    if (isErr(g)) return g;
    if (g.t !== 'ref' && g.t !== 'range') return ERR.value;
  } else g = { t: 'ref', sheet: null, r: eng.cur?.r ?? 0, c: eng.cur?.c ?? 0 };
  const r = g.r ?? g.r1; const c = g.c ?? g.c1;
  const s = eng.sheetSpan(g.sheet, si)[0];
  const sheetName = eng.book.sheets[s]?.name ?? '';
  const raw = eng.raw(s, r, c);
  const f = eng.book.sheets[s]?.fmt?.[`${r},${c}`] || {};
  switch (info) {
    case 'address': return `${s !== si ? `${quoteSheet(sheetName)}!` : ''}$${colName(c)}$${r + 1}`;
    case 'col': return c + 1;
    case 'row': return r + 1;
    case 'contents': { const v = eng.value(s, r, c); return isArr(v) ? firstOf(v) : v ?? 0; }
    case 'type': { const v = eng.value(s, r, c); return v == null && (raw == null || raw === '') ? 'b' : typeof v === 'string' && !(typeof raw === 'string' && raw[0] === '=') ? 'l' : 'v'; }
    case 'filename': return `[${eng.book.name || eng.book.title || 'Book1'}]${sheetName}`;
    case 'prefix': { const v = eng.value(s, r, c); if (typeof v !== 'string' || (typeof raw === 'string' && raw[0] === '=')) return ''; return f.ha === 'right' ? '"' : f.ha === 'center' ? '^' : "'"; }
    case 'protect': return f.unlocked ? 0 : 1;
    case 'width': { const w = eng.book.sheets[s]?.colW?.[c]; return Math.max(1, Math.round((w ?? 64) / 7)); }
    case 'format': {
      const dp = f.dp ?? 2;
      switch (f.nf) {
        case 'number': return `${f.sep ? ',' : 'F'}${dp}`;
        case 'comma': return `,${dp}`;
        case 'currency': case 'accounting': return `C${dp}`;
        case 'percent': return `P${dp}`;
        case 'scientific': return `S${dp}`;
        case 'shortDate': case 'dateTime': return 'D4';
        case 'longDate': return 'D1';
        case 'time': return 'D7';
        default: return 'G';
      }
    }
    case 'color': return 0;
    case 'parentheses': return 0;
    default: return ERR.value;
  }
}
/** OFFSET's arguments → the reference node it points to (or an error). */
function offsetRef(args, ev, eng, si) {
  const base = eng.evalRef(args[0], si); // a cell, a range, a name, INDIRECT, INDEX, another OFFSET…
  if (isErr(base)) return base;
  if (!base || (base.t !== 'ref' && base.t !== 'range')) return ERR.value;
  const g = base.t === 'ref' ? { r1: base.r, c1: base.c, r2: base.r, c2: base.c } : base;
  const num = (a, d) => (a == null || a.t === 'missing' ? d : Math.trunc(toNum(scalar(ev(a)))));
  const dr = num(args[1], 0); const dc = num(args[2], 0);
  const h = num(args[3], g.r2 - g.r1 + 1); const w = num(args[4], g.c2 - g.c1 + 1);
  const r1 = g.r1 + dr; const c1 = g.c1 + dc;
  if (h < 1 || w < 1 || r1 < 0 || c1 < 0 || r1 + h > MAX_ROWS || c1 + w > MAX_COLS) return ERR.ref;
  if (h === 1 && w === 1) return { t: 'ref', sheet: base.sheet, r: r1, c: c1 };
  return { t: 'range', sheet: base.sheet, r1, c1, r2: r1 + h - 1, c2: c1 + w - 1 };
}

// Functions that need unevaluated arguments (short-circuit / error trapping / references).
const lazy = {
  // LET(name1, value1, [name2, value2, …], calculation): names usable in the later values and the calculation.
  LET: (args, ev, eng) => {
    if (args.length < 3 || args.length % 2 === 0) return ERR.value;
    const scope = new Map();
    (eng.scopes ||= []).push(scope);
    try {
      for (let i = 0; i + 1 < args.length; i += 2) {
        if (args[i]?.t !== 'name') return ERR.value;
        scope.set(args[i].v, ev(args[i + 1]));
      }
      return ev(args[args.length - 1]);
    } finally { eng.scopes.pop(); }
  },
  ISFORMULA: (args, ev, eng, si) => {
    const n = args[0];
    if (!n || (n.t !== 'ref' && n.t !== 'range')) return ERR.value;
    const s = eng.sheetSpan(n.sheet, si)[0];
    const raw = eng.raw(s, n.r ?? n.r1, n.c ?? n.c1);
    return typeof raw === 'string' && raw.length > 1 && raw[0] === '=';
  },
  IF: (args, ev) => {
    const c0 = ev(args[0]);
    if (isArr(c0)) { // IF over an array works item by item (=SUM(IF(A1:A5>2, B1:B5)))
      const yes = args[1] ? ev(args[1]) : true; const no = args[2] ? ev(args[2]) : false;
      const pick = (v, i, j) => (isArr(v) ? v.rows[v.rows.length === 1 ? 0 : i]?.[v.rows[0].length === 1 ? 0 : j] ?? ERR.na : v);
      return { rows: c0.rows.map((row, i) => row.map((x, j) => safe(() => (isErr(x) ? x : toBool(x) ? pick(yes, i, j) : pick(no, i, j))))) };
    }
    const c = c0;
    if (isErr(c)) return c;
    return toBool(c) ? (args[1] ? ev(args[1]) : true) : (args[2] ? ev(args[2]) : false);
  },
  // IFERROR / IFNA work item by item on arrays (=SUM(IFERROR(A1:A9/B1:B9, 0))).
  IFERROR: (args, ev) => {
    let v;
    try { v = ev(args[0]); } catch (e) { passDeep(e); return ev(args[1]); }
    if (isArr(v)) { const alt = ev(args[1]); return mapItems(v, (x, i, j) => (isErr(x) ? pickItem(alt, i, j) : x)); }
    return isErr(v) ? ev(args[1]) : v;
  },
  IFNA: (args, ev) => {
    const v = ev(args[0]);
    if (isArr(v)) { const alt = ev(args[1]); return mapItems(v, (x, i, j) => (x === ERR.na ? pickItem(alt, i, j) : x)); }
    return v === ERR.na ? ev(args[1]) : v;
  },
  IFS: (args, ev) => { for (let i = 0; i + 1 < args.length; i += 2) if (toBool(scalar(ev(args[i])))) return ev(args[i + 1]); return ERR.na; },
  // SUBTOTAL(function_num, ref1, …): 1 AVERAGE, 2 COUNT, 3 COUNTA, 4 MAX, 5 MIN, 6 PRODUCT, 7 STDEV, 8 STDEVP, 9 SUM,
  // 10 VAR, 11 VARP. Rows a filter hides are always left out; 101–111 also leave out rows hidden by hand. Other
  // SUBTOTAL cells in the ranges are left out too, so grand totals don't double count.
  SUBTOTAL: (args, ev, eng, si) => {
    const code = Math.trunc(toNum(scalar(ev(args[0]))));
    const skipHidden = code > 100;
    const name = { 1: 'AVERAGE', 2: 'COUNT', 3: 'COUNTA', 4: 'MAX', 5: 'MIN', 6: 'PRODUCT', 7: 'STDEV', 8: 'STDEVP', 9: 'SUM', 10: 'VAR', 11: 'VARP' }[skipHidden ? code - 100 : code];
    if (!name || !fns[name]) return ERR.value;
    const vals = [];
    for (const a of args.slice(1)) {
      if (a && (a.t === 'range' || a.t === 'ref')) {
        const s2 = eng.sheetOf(a.sheet, si);
        const g = a.t === 'ref' ? { r1: a.r, c1: a.c, r2: a.r, c2: a.c } : a;
        const u = eng.used(s2);
        const sheet = eng.book.sheets[s2] || {};
        const out = new Set(eng.filteredOut(s2));
        if (skipHidden) {
          for (const r of sheet.hiddenRows || []) out.add(r);
          for (const grp of sheet.outline?.rows || []) if (grp.collapsed) for (let r = grp.from; r <= grp.to; r++) out.add(r);
        }
        for (let r = g.r1; r <= Math.min(g.r2, Math.max(u.rows - 1, g.r1)); r++) {
          if (out.has(r)) continue;
          for (let c = g.c1; c <= Math.min(g.c2, Math.max(u.cols - 1, g.c1)); c++) {
            const rawCell = eng.raw(s2, r, c);
            if (typeof rawCell === 'string' && /^=\s*SUBTOTAL\s*\(/i.test(rawCell)) continue;
            vals.push(eng.value(s2, r, c));
          }
        }
      } else vals.push(scalar(ev(a)));
    }
    return fns[name]({ rows: [vals] });
  },
  SWITCH: (args, ev) => {
    const v = scalar(ev(args[0]));
    if (isErr(v)) return v;
    let i = 1;
    for (; i + 1 < args.length; i += 2) { const w = scalar(ev(args[i])); if (isErr(w)) return w; if (compare(v, w, '=')) return ev(args[i + 1]); }
    return i < args.length ? ev(args[i]) : ERR.na;
  },
  // INDIRECT("B3"), INDIRECT("Sheet2!A1:B4"), INDIRECT(name): the reference a text names (A1 style);
  // INDIRECT("R2C3", FALSE), INDIRECT("R[-1]C", FALSE): R1C1 style, R[n] / C[n] counted from the formula's cell.
  INDIRECT: (args, ev, eng, si) => {
    const ast = indirectNode(args, ev, eng);
    return isErr(ast) ? ast : ast ? eng.eval(ast, si) : ERR.ref;
  },
  // @x stored in files as _xlfn.SINGLE(x): implicit intersection.
  SINGLE: (args, ev, eng, si) => (args[0] && args[0].t !== 'missing' ? eng.implicit(args[0], si) : ERR.value),
  // AREAS(reference): how many areas — (A1:B2,D4) has 2.
  AREAS: (args, ev, eng, si) => {
    const a = args[0];
    if (!a || a.t === 'missing') return ERR.value;
    if (a.t === 'union') return a.args.length;
    const g = eng.evalRef(a, si);
    return isErr(g) ? g : g.t === 'ref' || g.t === 'range' ? 1 : ERR.value;
  },
  // CELL(info_type, [reference]): "address", "col", "row", "contents", "type" (b blank, l text, v other),
  // "filename", "format" (G, F2, C2, P0, D1…), "width", "prefix", "protect" about the reference's top-left cell.
  CELL: (args, ev, eng, si) => cellInfo(args, ev, eng, si),
  // OFFSET(reference, rows, cols, [height], [width]): a reference moved from a starting cell / range.
  OFFSET: (args, ev, eng, si) => {
    const g = offsetRef(args, ev, eng, si);
    return isErr(g) ? g : eng.eval(g, si);
  },
  // ROW / COLUMN of a range of several rows / columns: the array of their numbers ({1;2;3} down, {1,2,3} across),
  // as Excel gives it to SUMPRODUCT, SMALL(IF(…, ROW(…))), array formulas and spills; a plain cell shows its first.
  ROW: (args, ev, eng, si) => {
    if (!args[0]) return (eng.cur?.r ?? 0) + 1;
    const g = eng.evalRef(args[0], si);
    if (isErr(g)) return g;
    if (g.r != null || g.r2 == null || g.r2 <= g.r1) return (g.r ?? g.r1) + 1;
    const rows = new Array(g.r2 - g.r1 + 1);
    for (let i = 0; i < rows.length; i++) rows[i] = [g.r1 + i + 1];
    return { rows };
  },
  COLUMN: (args, ev, eng, si) => {
    if (!args[0]) return (eng.cur?.c ?? 0) + 1;
    const g = eng.evalRef(args[0], si);
    if (isErr(g)) return g;
    if (g.c != null || g.c2 == null || g.c2 <= g.c1) return (g.c ?? g.c1) + 1;
    const row = new Array(g.c2 - g.c1 + 1);
    for (let j = 0; j < row.length; j++) row[j] = g.c1 + j + 1;
    return { rows: [row] };
  },
  // DOLLAR(number, [decimals]): the number as money text in the workbook's currency (₱ unless the workbook says
  // otherwise), negatives in brackets.
  DOLLAR: (args, ev, eng) => {
    const n = ev(args[0]); const dec = args[1] && args[1].t !== 'missing' ? ev(args[1]) : null;
    const d = dec == null ? 2 : Math.trunc(toNum(dec)); const x = round(toNum(n), d);
    const [i, f] = Math.abs(x).toFixed(Math.max(0, d)).split('.');
    const sym = eng.book.currency || Engine.currency;
    const body = `${sym}${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? `.${f}` : ''}`;
    return x < 0 ? `(${body})` : body;
  },
  // FORMULATEXT(ref): the formula in a cell as text (#N/A when it holds none).
  FORMULATEXT: (args, ev, eng, si) => {
    const n = args[0];
    if (!n || (n.t !== 'ref' && n.t !== 'range')) return ERR.value;
    const s = eng.sheetSpan(n.sheet, si)[0]; const r = n.r ?? n.r1; const c = n.c ?? n.c1;
    const raw = eng.raw(s, r, c);
    return typeof raw === 'string' && raw.length > 1 && raw[0] === '=' && !eng.quoted(s, r, c) ? raw : ERR.na;
  },
  // SHEET([value]): the number of a sheet (this one, a reference's, or the one named); SHEETS([ref]): how many.
  SHEET: (args, ev, eng, si) => {
    const n = args[0];
    if (!n || n.t === 'missing') return si + 1;
    if (n.t === 'ref' || n.t === 'range') return eng.sheetSpan(n.sheet, si)[0] + 1;
    const v = scalar(ev(n));
    if (isErr(v)) return v;
    const i = eng.sheetIdx.get(toStr(v).toUpperCase());
    return i === undefined ? ERR.na : i + 1;
  },
  SHEETS: (args, ev, eng, si) => {
    const n = args[0];
    if (!n || n.t === 'missing') return eng.book.sheets.length;
    if (n.t === 'ref' || n.t === 'range') return eng.sheetSpan(n.sheet, si).length;
    return ERR.value;
  },
};

// A criterion that is an empty cell (=SUMIFS(Sales,Region,H1) with H1 empty) means 0, as in Excel ("If the criteria
// argument is a reference to an empty cell, the COUNTIFS function treats the empty cell as a 0 value"): it matches
// zeros, not blanks. A criterion that is text "" (typed "", or a formula giving "", or H1&"") still matches blanks.
for (const [name, first] of [['COUNTIF', 1], ['SUMIF', 1], ['AVERAGEIF', 1], ['COUNTIFS', 1], ['SUMIFS', 2], ['AVERAGEIFS', 2], ['MAXIFS', 2], ['MINIFS', 2]]) {
  const f = fns[name];
  const single = name === 'COUNTIF' || name === 'SUMIF' || name === 'AVERAGEIF';
  fns[name] = (...a) => {
    const b = a.slice();
    for (let i = first; i < b.length; i += single ? b.length : 2) if (b[i] === null || b[i] === undefined) b[i] = 0;
    return f(...b);
  };
}
// A criterion given as an array (=SUM(COUNTIF(A:A,{"x","y"}))) gives one result per item, as in Excel.
for (const [name, at] of [['COUNTIF', 1], ['SUMIF', 1], ['AVERAGEIF', 1]]) {
  const f = fns[name];
  fns[name] = (...a) => (isArr(a[at]) ? mapItems(a[at], (c) => f(...a.slice(0, at), c, ...a.slice(at + 1))) : f(...a));
}
for (const name of ['COUNTIFS', 'SUMIFS']) {
  const f = fns[name];
  const first = name === 'SUMIFS' ? 2 : 1; // positions of the criteria: every second argument
  fns[name] = (...a) => {
    const k = a.findIndex((x, i) => i >= first && (i - first) % 2 === 0 && isArr(x));
    return k < 0 ? f(...a) : mapItems(a[k], (c) => fns[name](...a.slice(0, k), c, ...a.slice(k + 1)));
  };
}
// Database functions see where their criteria range is, so a computed criterion (=C2>100 under a blank header)
// can be worked out for each record.
for (const name of ['DSUM', 'DCOUNT', 'DCOUNTA', 'DAVERAGE', 'DMAX', 'DMIN', 'DPRODUCT', 'DSTDEV', 'DSTDEVP', 'DVAR', 'DVARP', 'DGET']) {
  const f = fns[name];
  delete fns[name];
  lazy[name] = (args, ev, eng, si) => {
    const val = (k) => (args[k] ? ev(args[k]) : undefined);
    let cr = null;
    try { cr = args[2] ? eng.evalRef(args[2], si) : null; } catch (e) { passDeep(e); }
    return f(val(0), val(1), val(2), { eng, si, cr });
  };
}

// LAMBDA and the functions that call one for each item, row or column of an array.
Object.assign(lazy, {
  // LAMBDA(param1, …, calculation): a function of its own, called as =LAMBDA(x, x*2)(5), from a LET name or a
  // defined name (=MYFN(5)), or given to MAP / REDUCE / SCAN / BYROW / BYCOL / MAKEARRAY.
  LAMBDA: (args, ev, eng, si) => {
    if (!args.length) return ERR.value;
    const params = args.slice(0, -1);
    if (params.some((p) => p?.t !== 'name')) return ERR.value;
    const names = params.map((p) => p.v);
    if (new Set(names).size !== names.length) return ERR.value;
    return new Lambda(names, args[args.length - 1], si, [...(eng.scopes || [])]);
  },
  // ISOMITTED(param): was this LAMBDA argument left empty (=F(1,))?
  ISOMITTED: (args, ev, eng) => {
    const a = args[0];
    if (a?.t !== 'name') return false;
    for (let k = (eng.scopes?.length || 0) - 1; k >= 0; k--) if (eng.scopes[k].has(a.v)) return !!eng.scopes[k].omitted?.has(a.v);
    return false;
  },
  // MAP(array1, [array2, …], lambda): the LAMBDA of each item (of each set of items in the same place).
  MAP: (args, ev, eng) => {
    if (args.length < 2) return ERR.value;
    const vals = args.map((a) => ev(a));
    const fn = lambdaArg(vals.pop());
    if (isErr(fn)) return fn;
    const ds = vals.map(readDims);
    const H = Math.max(...ds.map((d) => d.h)); const W = Math.max(...ds.map((d) => d.w));
    if (H * W > 1_000_000) return ERR.num;
    const rows = [];
    for (let i = 0; i < H; i++) {
      const row = [];
      for (let j = 0; j < W; j++) row.push(lambdaItem(callLambda(eng, fn, vals.map((v) => { const x = pickItem(v, i, j); return x === undefined ? ERR.na : x; }))));
      rows.push(row);
    }
    return { rows };
  },
  // REDUCE([initial_value], array, lambda(accumulator, value)): the array folded into one value, item by item.
  REDUCE: (args, ev, eng) => {
    if (args.length !== 3) return ERR.value;
    const fn = lambdaArg(ev(args[2]));
    if (isErr(fn)) return fn;
    const arr = ev(args[1]);
    const { h, w } = readDims(arr);
    let acc = args[0].t === 'missing' ? OMITTED : ev(args[0]);
    for (let i = 0; i < h; i++) for (let j = 0; j < w; j++) acc = callLambda(eng, fn, [acc, itemAt(arr, i, j) ?? null]);
    return acc === OMITTED ? ERR.calc : acc;
  },
  // SCAN([initial_value], array, lambda(accumulator, value)): every step of REDUCE, in the array's shape.
  SCAN: (args, ev, eng) => {
    if (args.length !== 3) return ERR.value;
    const fn = lambdaArg(ev(args[2]));
    if (isErr(fn)) return fn;
    const arr = ev(args[1]);
    const { h, w } = readDims(arr);
    let acc = args[0].t === 'missing' ? OMITTED : ev(args[0]);
    const rows = [];
    for (let i = 0; i < h; i++) {
      const row = [];
      for (let j = 0; j < w; j++) { acc = callLambda(eng, fn, [acc, itemAt(arr, i, j) ?? null]); row.push(lambdaItem(acc)); }
      rows.push(row);
    }
    return { rows };
  },
  // BYROW(array, lambda(row)) / BYCOL(array, lambda(column)): one value per row (a column) or per column (a row).
  BYROW: (args, ev, eng) => {
    if (args.length !== 2) return ERR.value;
    const fn = lambdaArg(ev(args[1]));
    if (isErr(fn)) return fn;
    const g = grid(ev(args[0]));
    return { rows: g.map((row) => [lambdaItem(callLambda(eng, fn, [{ rows: [row] }]))]) };
  },
  BYCOL: (args, ev, eng) => {
    if (args.length !== 2) return ERR.value;
    const fn = lambdaArg(ev(args[1]));
    if (isErr(fn)) return fn;
    const g = grid(ev(args[0]));
    return { rows: [(g[0] || []).map((_, j) => lambdaItem(callLambda(eng, fn, [{ rows: g.map((row) => [row[j]]) }])))] };
  },
  // MAKEARRAY(rows, columns, lambda(row, column)): an array worked out from each item's row and column numbers.
  MAKEARRAY: (args, ev, eng) => {
    if (args.length !== 3) return ERR.value;
    const R = Math.trunc(toNum(scalar(ev(args[0])))); const C = Math.trunc(toNum(scalar(ev(args[1]))));
    const fn = lambdaArg(ev(args[2]));
    if (isErr(fn)) return fn;
    if (R < 1 || C < 1) return ERR.value;
    if (R * C > 1_000_000) return ERR.num;
    return { rows: Array.from({ length: R }, (_, i) => Array.from({ length: C }, (__, j) => lambdaItem(callLambda(eng, fn, [i + 1, j + 1])))) };
  },
  // ISREF(value): is it a reference (a cell, a range, A1#, a name or INDEX / OFFSET… giving one)?
  ISREF: (args, ev, eng, si) => {
    const a = args[0];
    if (!a || a.t === 'missing') return false;
    let g = null;
    try { g = eng.evalRef(a, si); } catch (e) { passDeep(e); return false; }
    return !!g && !isErr(g) && (g.t === 'ref' || g.t === 'range');
  },
});

/* ---------------- Special functions (gamma, beta) for the distributions ---------------- */

const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059,
  12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
/** ln Γ(x) for x > 0 (Lanczos, g = 7). */
function lnGamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.abs(Math.sin(Math.PI * x))) - lnGamma(1 - x);
  const z = x - 1;
  let a = LANCZOS[0];
  const t = z + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (z + i);
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(a);
}
/** Γ(x) (negative non-integers too, by the reflection formula). */
function gammaFn(x) {
  if (Number.isInteger(x) && x > 0 && x < 171) { let f = 1; for (let i = 2; i < x; i++) f *= i; return f; }
  if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * gammaFn(1 - x));
  return Math.exp(lnGamma(x));
}
/** The regularized lower incomplete gamma P(a, x). */
function gammaP(a, x) {
  if (x <= 0) return 0;
  const lead = Math.exp(-x + a * Math.log(x) - lnGamma(a));
  if (x < a + 1) { // the series
    let sum = 1 / a; let term = sum; let n = a;
    for (let i = 0; i < 1000; i++) { n += 1; term *= x / n; sum += term; if (Math.abs(term) < Math.abs(sum) * 1e-16) break; }
    return Math.min(1, sum * lead);
  }
  // The continued fraction for Q(a, x) (modified Lentz).
  let b = x + 1 - a; let c = 1 / 1e-300; let d = 1 / b; let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a); b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return Math.max(0, 1 - lead * h);
}
function betaCf(x, a, b) {
  const qab = a + b; const qap = a + 1; const qam = a - 1;
  let c = 1; let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < 1e-300) d = 1e-300;
  d = 1 / d; let h = d;
  for (let m = 1; m <= 1000; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = 1 + aa / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d; const del = d * c; h *= del;
    if (Math.abs(del - 1) < 1e-16) break;
  }
  return h;
}
/** The regularized incomplete beta I_x(a, b). */
function betaI(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  return x < (a + 1) / (a + b + 2) ? (bt * betaCf(x, a, b)) / a : 1 - (bt * betaCf(1 - x, b, a)) / b;
}
/** Student's t: P(T <= t) with df degrees of freedom. */
function tCdf(t, df) {
  const tail = 0.5 * betaI(df / (df + t * t), df / 2, 0.5);
  return t > 0 ? 1 - tail : tail;
}
const tPdf = (t, df) => Math.exp(lnGamma((df + 1) / 2) - lnGamma(df / 2) - 0.5 * Math.log(df * Math.PI) - ((df + 1) / 2) * Math.log(1 + (t * t) / df));
const chiCdf = (x, df) => gammaP(df / 2, x / 2);
/** x with f(x) = p for an increasing f, by bisection between lo and hi (widened until they hold p). */
function solveUp(f, p, lo0, hi0) {
  let lo = lo0; let hi = hi0;
  for (let i = 0; i < 200 && f(hi) < p; i++) hi *= 2;
  for (let i = 0; i < 200 && f(lo) > p; i++) lo = lo < 0 ? lo * 2 : lo / 2;
  for (let i = 0; i < 300; i++) {
    const mid = (lo + hi) / 2;
    if (mid === lo || mid === hi) break;
    if (f(mid) < p) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
const tInv = (p, df) => (p === 0.5 ? 0 : p < 0.5 ? -solveUp((t) => tCdf(t, df), 1 - p, 0, 1) : solveUp((t) => tCdf(t, df), p, 0, 1));
const erfOf = (x) => (x < 0 ? -gammaP(0.5, x * x) : gammaP(0.5, x * x));
const erfcOf = (x) => (x < 0 ? 1 + gammaP(0.5, x * x) : 1 - gammaP(0.5, x * x));
/** ln C(n, k). */
const lnChoose = (n, k) => lnGamma(n + 1) - lnGamma(k + 1) - lnGamma(n - k + 1);
function binomPmf(k, n, p) {
  if (p === 0) return k === 0 ? 1 : 0;
  if (p === 1) return k === n ? 1 : 0;
  if (n <= 1000) { // exactly, while C(n, k) stays a finite number: BINOM.DIST(3, 10, 0.5, FALSE) is 0.1171875
    let c = 1; for (let i = 1; i <= Math.min(k, n - k); i++) c = (c * (n - i + 1)) / i;
    const v = Math.round(c) * p ** k * (1 - p) ** (n - k);
    if (Number.isFinite(v) && v > 0) return v;
  }
  return Math.exp(lnChoose(n, k) + k * Math.log(p) + (n - k) * Math.log(1 - p));
}
const df1 = (v) => { const d = Math.trunc(toNum(v)); if (d < 1 || d > 1e10) throw ERR.num; return d; };
const prob = (v, open) => { const p = toNum(v); if (open ? !(p > 0 && p < 1) : !(p >= 0 && p <= 1)) throw ERR.num; return p; };

/* ---------------- Matrices ---------------- */

/** A grid of numbers only (#VALUE! for text or blanks), as MDETERM / MINVERSE read it. */
function numGrid(a) {
  return grid(a).map((row) => row.map((x) => { if (isErr(x)) throw x; if (typeof x !== 'number') throw ERR.value; return x; }));
}
/** Square grid's LU decomposition with partial pivoting: { lu, perm, sign } or null when singular. */
function luOf(m) {
  const n = m.length;
  const lu = m.map((r) => r.slice()); const perm = m.map((_, i) => i); let sign = 1;
  for (let k = 0; k < n; k++) {
    let p = k;
    for (let i = k + 1; i < n; i++) if (Math.abs(lu[i][k]) > Math.abs(lu[p][k])) p = i;
    if (lu[p][k] === 0) return { lu, perm, sign: 0 };
    if (p !== k) { [lu[p], lu[k]] = [lu[k], lu[p]]; [perm[p], perm[k]] = [perm[k], perm[p]]; sign = -sign; }
    for (let i = k + 1; i < n; i++) {
      lu[i][k] /= lu[k][k];
      for (let j = k + 1; j < n; j++) lu[i][j] -= lu[i][k] * lu[k][j];
    }
  }
  return { lu, perm, sign };
}
function square(a) {
  const m = numGrid(a);
  if (!m.length || m.some((r) => r.length !== m.length)) throw ERR.value;
  return m;
}
function invert(m) {
  const n = m.length;
  const { lu, perm, sign } = luOf(m);
  if (!sign) throw ERR.num;
  const inv = m.map(() => new Array(n).fill(0));
  for (let j = 0; j < n; j++) {
    const x = new Array(n);
    for (let i = 0; i < n; i++) { let s = perm[i] === j ? 1 : 0; for (let k = 0; k < i; k++) s -= lu[i][k] * x[k]; x[i] = s; }
    for (let i = n - 1; i >= 0; i--) { let s = x[i]; for (let k = i + 1; k < n; k++) s -= lu[i][k] * x[k]; x[i] = s / lu[i][i]; }
    for (let i = 0; i < n; i++) inv[i][j] = x[i];
  }
  return inv;
}

/* ---------------- Number bases and units ---------------- */

/** A whole number as text in base `radix`, negatives as `bits`-bit two's complement (DEC2BIN, DEC2HEX…). */
function toBase(n0, radix, bits, places) {
  const n = Math.trunc(toNum(n0));
  const half = 2 ** (bits - 1);
  if (n < -half || n >= half) throw ERR.num;
  if (n < 0) return (2 ** bits + n).toString(radix).toUpperCase();
  const t = n.toString(radix).toUpperCase();
  if (places == null) return t;
  const k = Math.trunc(toNum(places));
  if (k < 1 || k > 10 || k < t.length) throw ERR.num;
  return t.padStart(k, '0');
}
/** Text of up to 10 digits in base `radix` as a number, ten digits with the top bit set being negative. */
function fromBase(v, radix, bits) {
  const t = toStr(scalar(v)).trim();
  if (t === '') return 0;
  const ok = { 2: /^[01]+$/, 8: /^[0-7]+$/, 16: /^[0-9a-f]+$/i }[radix];
  if (t.length > 10 || !ok.test(t)) throw ERR.num;
  const n = parseInt(t, radix);
  return n >= 2 ** (bits - 1) ? n - 2 ** bits : n;
}
const BASES = { BIN: [2, 10], OCT: [8, 30], DEC: [10, 0], HEX: [16, 40] };
const baseFns = {};
for (const [from, [fr, fb]] of Object.entries(BASES)) {
  for (const [to, [tr, tb]] of Object.entries(BASES)) {
    if (from === to) continue;
    if (from === 'DEC') baseFns[`DEC2${to}`] = (n, places) => toBase(n, tr, tb, places);
    else if (to === 'DEC') baseFns[`${from}2DEC`] = (v) => fromBase(v, fr, fb);
    else baseFns[`${from}2${to}`] = (v, places) => toBase(fromBase(v, fr, fb), tr, tb, places);
  }
}
/** Roman numerals, form 0 (classic) to 4 (most concise), as Excel's ROMAN writes them. */
function roman(n, form) {
  const ch = 'MDCLXVI'; const val = [1000, 500, 100, 50, 10, 5, 1];
  let v = n; let out = '';
  for (let i = 0; i <= 3; i++) {
    let idx = 2 * i;
    const digit = Math.floor(v / val[idx]);
    if (digit % 5 === 4) {
      const idx2 = digit === 4 ? idx - 1 : idx - 2;
      let steps = 0;
      while (steps < form && idx < 6) {
        steps++;
        if (val[idx2] - val[idx + 1] <= v) idx++; else steps = form;
      }
      out += ch[idx] + ch[idx2];
      v = v + val[idx] - val[idx2];
    } else {
      if (digit > 4) out += ch[idx - 1];
      out += ch[idx].repeat(digit % 5);
      v %= val[idx];
    }
  }
  return out;
}
/**
 * CONVERT's units: [group, size in the group's base unit, takes metric prefixes]. Temperatures are worked out apart.
 */
const UNITS = {
  // mass (base: gram)
  g: ['mass', 1, 1], sg: ['mass', 14593.9029372064, 0], lbm: ['mass', 453.59237, 0], u: ['mass', 1.66053906660e-24, 1], ozm: ['mass', 28.349523125, 0],
  grain: ['mass', 0.06479891, 0], cwt: ['mass', 45359.237, 0], shweight: ['mass', 45359.237, 0], uk_cwt: ['mass', 50802.34544, 0], lcwt: ['mass', 50802.34544, 0],
  stone: ['mass', 6350.29318, 0], ton: ['mass', 907184.74, 0], uk_ton: ['mass', 1016046.9088, 0], LTON: ['mass', 1016046.9088, 0], brton: ['mass', 1016046.9088, 0],
  // distance (base: metre)
  m: ['len', 1, 1], mi: ['len', 1609.344, 0], Nmi: ['len', 1852, 0], in: ['len', 0.0254, 0], ft: ['len', 0.3048, 0], yd: ['len', 0.9144, 0],
  ang: ['len', 1e-10, 1], ell: ['len', 1.143, 0], ly: ['len', 9460730472580800, 1], parsec: ['len', 30856775812815500, 1], pc: ['len', 30856775812815500, 1],
  Pica: ['len', 0.0254 / 72, 0], Picapt: ['len', 0.0254 / 72, 0], pica: ['len', 0.0254 / 6, 0], survey_mi: ['len', 1609.3472186944373, 0],
  // time (base: second)
  yr: ['time', 31557600, 0], day: ['time', 86400, 0], d: ['time', 86400, 0], hr: ['time', 3600, 0], mn: ['time', 60, 0], min: ['time', 60, 0], sec: ['time', 1, 1], s: ['time', 1, 1],
  // pressure (base: pascal)
  Pa: ['press', 1, 1], p: ['press', 1, 1], atm: ['press', 101325, 1], at: ['press', 101325, 1], mmHg: ['press', 133.322387415, 1], psi: ['press', 6894.75729316836, 0], Torr: ['press', 101325 / 760, 0],
  // force (base: newton)
  N: ['force', 1, 1], dyn: ['force', 1e-5, 1], dy: ['force', 1e-5, 1], lbf: ['force', 4.4482216152605, 0], pond: ['force', 0.00980665, 1],
  // energy (base: joule)
  J: ['energy', 1, 1], e: ['energy', 1e-7, 1], c: ['energy', 4.184, 1], cal: ['energy', 4.1868, 1], eV: ['energy', 1.602176634e-19, 1], ev: ['energy', 1.602176634e-19, 1],
  HPh: ['energy', 2684519.53769617, 0], hh: ['energy', 2684519.53769617, 0], Wh: ['energy', 3600, 1], wh: ['energy', 3600, 1], flb: ['energy', 0.0421401100938048, 0],
  BTU: ['energy', 1055.05585262, 0], btu: ['energy', 1055.05585262, 0],
  // power (base: watt)
  W: ['power', 1, 1], w: ['power', 1, 1], HP: ['power', 745.69987158227, 0], h: ['power', 745.69987158227, 0], PS: ['power', 735.49875, 0],
  // magnetism (base: tesla)
  T: ['mag', 1, 1], ga: ['mag', 1e-4, 1],
  // volume (base: cubic metre)
  l: ['vol', 1e-3, 1], L: ['vol', 1e-3, 1], lt: ['vol', 1e-3, 1], m3: ['vol', 1, 1], tsp: ['vol', 4.92892159375e-6, 0], tspm: ['vol', 5e-6, 0], tbs: ['vol', 1.478676478125e-5, 0],
  oz: ['vol', 2.95735295625e-5, 0], cup: ['vol', 2.365882365e-4, 0], pt: ['vol', 4.73176473e-4, 0], us_pt: ['vol', 4.73176473e-4, 0], uk_pt: ['vol', 5.6826125e-4, 0],
  qt: ['vol', 9.46352946e-4, 0], uk_qt: ['vol', 1.1365225e-3, 0], gal: ['vol', 3.785411784e-3, 0], uk_gal: ['vol', 4.54609e-3, 0], ft3: ['vol', 0.028316846592, 0],
  in3: ['vol', 1.6387064e-5, 0], yd3: ['vol', 0.764554857984, 0], mi3: ['vol', 4168181825.44058, 0], barrel: ['vol', 0.158987294928, 0], bushel: ['vol', 0.03523907016688, 0],
  // area (base: square metre)
  m2: ['area', 1, 1], ha: ['area', 1e4, 0], ar: ['area', 100, 1], uk_acre: ['area', 4046.8564224, 0], us_acre: ['area', 4046.87260987425, 0],
  ft2: ['area', 0.09290304, 0], in2: ['area', 6.4516e-4, 0], yd2: ['area', 0.83612736, 0], mi2: ['area', 2589988.110336, 0], Nmi2: ['area', 3429904, 0],
  // information (base: bit)
  bit: ['info', 1, 2], byte: ['info', 8, 2],
  // speed (base: metre per second)
  'm/s': ['speed', 1, 1], 'm/sec': ['speed', 1, 1], 'm/h': ['speed', 1 / 3600, 1], 'm/hr': ['speed', 1 / 3600, 1], mph: ['speed', 0.44704, 0], kn: ['speed', 1852 / 3600, 0], admkn: ['speed', 0.514773333333333, 0],
};
const PREFIX = { Y: 1e24, Z: 1e21, E: 1e18, P: 1e15, T: 1e12, G: 1e9, M: 1e6, k: 1e3, h: 1e2, da: 1e1, e: 1e1, d: 1e-1, c: 1e-2, m: 1e-3, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15, a: 1e-18, z: 1e-21, y: 1e-24 };
const BIN_PREFIX = { Yi: 2 ** 80, Zi: 2 ** 70, Ei: 2 ** 60, Pi: 2 ** 50, Ti: 2 ** 40, Gi: 2 ** 30, Mi: 2 ** 20, ki: 2 ** 10 };
const TEMPS = { C: 'C', cel: 'C', F: 'F', fah: 'F', K: 'K', kel: 'K', Rank: 'R', Reau: 'Re' };
/** A unit as [group, size]; squared / cubed metric units (km2, cm3) scale by the prefix squared / cubed. */
function unitOf(u) {
  if (UNITS[u]) return UNITS[u];
  for (const [table, kind] of [[BIN_PREFIX, 2], [PREFIX, 1]]) {
    for (const [p, f] of Object.entries(table)) {
      if (!u.startsWith(p)) continue;
      const base = UNITS[u.slice(p.length)];
      if (!base || (kind === 1 ? base[2] < 1 : base[2] !== 2)) continue;
      const pow = /2$/.test(u) && base[0] === 'area' ? 2 : /3$/.test(u) && base[0] === 'vol' ? 3 : 1;
      return [base[0], base[1] * f ** pow];
    }
  }
  return null;
}
function toKelvin(x, t) { return t === 'K' ? x : t === 'C' ? x + 273.15 : t === 'F' ? ((x - 32) * 5) / 9 + 273.15 : t === 'R' ? (x * 5) / 9 : (x * 5) / 4 + 273.15; }
function fromKelvin(k, t) { return t === 'K' ? k : t === 'C' ? k - 273.15 : t === 'F' ? ((k - 273.15) * 9) / 5 + 32 : t === 'R' ? (k * 9) / 5 : ((k - 273.15) * 4) / 5; }

/** T.TEST: the probability for two samples (type 1 paired, 2 equal variances, 3 unequal variances). */
function tTest(a, b, tails0, type0) {
  const tails = Math.trunc(toNum(tails0)); const type = Math.trunc(toNum(type0));
  if (tails !== 1 && tails !== 2) throw ERR.num;
  if (type < 1 || type > 3) throw ERR.num;
  const mean = (v) => v.reduce((s, x) => s + x, 0) / v.length;
  const ss = (v, m) => v.reduce((s, x) => s + (x - m) ** 2, 0);
  let t; let df;
  if (type === 1) {
    const [ys, xs] = xyPairs(a, b);
    const d = ys.map((y, i) => y - xs[i]);
    if (d.length < 2) throw ERR.div0;
    const m = mean(d); const sd = Math.sqrt(ss(d, m) / (d.length - 1));
    if (sd === 0) throw ERR.div0;
    t = m / (sd / Math.sqrt(d.length)); df = d.length - 1;
  } else {
    const x = nums([a]); const y = nums([b]);
    if (x.length < 2 || y.length < 2) throw ERR.div0;
    const mx = mean(x); const my = mean(y);
    const vx = ss(x, mx) / (x.length - 1); const vy = ss(y, my) / (y.length - 1);
    if (type === 2) {
      df = x.length + y.length - 2;
      const sp = ((x.length - 1) * vx + (y.length - 1) * vy) / df;
      t = (mx - my) / Math.sqrt(sp * (1 / x.length + 1 / y.length));
    } else {
      const qx = vx / x.length; const qy = vy / y.length;
      t = (mx - my) / Math.sqrt(qx + qy);
      df = (qx + qy) ** 2 / (qx ** 2 / (x.length - 1) + qy ** 2 / (y.length - 1));
    }
    if (!Number.isFinite(t)) throw ERR.div0;
  }
  return tails * (1 - tCdf(Math.abs(t), df));
}
/** LINEST(known_ys, [known_xs], [const], [stats]): least-squares fit y = m1·x1 + … + b, as Excel lays it out. */
function linest(ky, kx, cst, stats) {
  const Y = numGrid(ky);
  const ys = Y.flat();
  const n = ys.length;
  let X; // n rows of k x values
  if (kx == null) X = ys.map((_, i) => [i + 1]);
  else {
    const G = numGrid(kx);
    if (G.length * (G[0]?.length || 0) === n && (G.length === 1 || G[0].length === 1)) X = G.flat().map((x) => [x]);
    else if (Y[0].length === 1 && G.length === n) X = G.map((r) => r.slice());
    else if (Y.length === 1 && (G[0]?.length || 0) === n) X = G[0].map((_, i) => G.map((r) => r[i]));
    else throw ERR.ref;
  }
  const useB = cst == null || toBool(scalar(cst));
  const k = X[0].length;
  const cols = useB ? k + 1 : k;
  const A = X.map((r) => (useB ? [...r, 1] : r));
  const AtA = Array.from({ length: cols }, (_, i) => Array.from({ length: cols }, (__, j) => A.reduce((s, r) => s + r[i] * r[j], 0)));
  const Aty = Array.from({ length: cols }, (_, i) => A.reduce((s, r, q) => s + r[i] * ys[q], 0));
  const inv = invert(AtA);
  const coef = inv.map((row) => row.reduce((s, x, j) => s + x * Aty[j], 0));
  const out = [...coef.slice(0, k).reverse(), useB ? coef[k] : 0].map(r15);
  if (!(stats != null && toBool(scalar(stats)))) return { rows: [out] };
  const fit = A.map((r) => r.reduce((s, x, j) => s + x * coef[j], 0));
  const sse = ys.reduce((s, y, i) => s + (y - fit[i]) ** 2, 0);
  const my = ys.reduce((s, y) => s + y, 0) / n;
  const sst = ys.reduce((s, y) => s + (useB ? (y - my) ** 2 : y * y), 0);
  const df = n - cols;
  const ssreg = sst - sse;
  const sey = df > 0 ? Math.sqrt(sse / df) : ERR.num;
  const se = inv.map((row, i) => (df > 0 ? Math.sqrt((row[i] * sse) / df) : ERR.num));
  const seRow = [...se.slice(0, k).reverse(), useB ? se[k] : ERR.na];
  const W = k + 1;
  const pad = (row) => [...row, ...new Array(W - row.length).fill(ERR.na)];
  const rows = [out, seRow, pad([sst ? ssreg / sst : ERR.num, sey]), pad([df > 0 && sse ? (ssreg / k) / (sse / df) : ERR.num, df]), pad([ssreg, sse])];
  return { rows: rows.map((row) => row.map((x) => (typeof x === 'number' ? r15(x) : x))) };
}

Object.assign(fns, {
  // Hyperbolic and reciprocal trigonometry.
  ACOSH: (n) => { const x = toNum(n); return x < 1 ? ERR.num : Math.acosh(x); },
  ASINH: (n) => Math.asinh(toNum(n)),
  ATANH: (n) => { const x = toNum(n); return x <= -1 || x >= 1 ? ERR.num : Math.atanh(x); },
  COT: (n) => { const x = toNum(n); if (Math.abs(x) >= 2 ** 27) return ERR.num; return x === 0 ? ERR.div0 : 1 / Math.tan(x); },
  COTH: (n) => { const x = toNum(n); return x === 0 ? ERR.div0 : 1 / Math.tanh(x); },
  CSC: (n) => { const x = toNum(n); if (Math.abs(x) >= 2 ** 27) return ERR.num; return x === 0 ? ERR.div0 : 1 / Math.sin(x); },
  CSCH: (n) => { const x = toNum(n); return x === 0 ? ERR.div0 : 1 / Math.sinh(x); },
  SEC: (n) => { const x = toNum(n); if (Math.abs(x) >= 2 ** 27) return ERR.num; return 1 / Math.cos(x); },
  SECH: (n) => 1 / Math.cosh(toNum(n)),
  ACOT: (n) => Math.PI / 2 - Math.atan(toNum(n)),
  ACOTH: (n) => { const x = toNum(n); return Math.abs(x) <= 1 ? ERR.num : 0.5 * Math.log((x + 1) / (x - 1)); },
  // Text and characters.
  UNICODE: (s) => { const t = toStr(scalar(s)); return t ? t.codePointAt(0) : ERR.value; },
  UNICHAR: (n) => {
    const k = Math.trunc(toNum(scalar(n)));
    if (k < 1 || k > 0x10FFFF) return ERR.value;
    if (k >= 0xD800 && k <= 0xDFFF) return ERR.na; // half of a surrogate pair isn't a character
    return String.fromCodePoint(k);
  },
  ROMAN: (n, form) => {
    const x = Math.trunc(toNum(n));
    const f = form == null ? 0 : typeof form === 'boolean' ? (form ? 0 : 4) : Math.trunc(toNum(form));
    if (x < 0 || x > 3999 || f < 0 || f > 4) return ERR.value;
    return roman(x, f);
  },
  ARABIC: (s) => {
    let t = toStr(scalar(s)).trim().toUpperCase();
    if (t.length > 255) return ERR.value;
    const neg = t.startsWith('-');
    if (neg) t = t.slice(1);
    const val = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    let total = 0;
    for (let i = 0; i < t.length; i++) {
      const v = val[t[i]]; const nx = val[t[i + 1]] || 0;
      if (!v) return ERR.value;
      total += v < nx ? -v : v;
    }
    return neg ? -total : total;
  },
  BASE: (n, radix, minLen) => {
    const x = Math.trunc(toNum(n)); const r = Math.trunc(toNum(radix));
    if (x < 0 || x >= 2 ** 53 || r < 2 || r > 36) return ERR.num;
    const k = minLen == null ? 0 : Math.trunc(toNum(minLen));
    if (k < 0 || k > 255) return ERR.num;
    return x.toString(r).toUpperCase().padStart(k, '0');
  },
  DECIMAL: (s, radix) => {
    const t = toStr(scalar(s)).trim(); const r = Math.trunc(toNum(radix));
    if (r < 2 || r > 36 || t.length > 255) return ERR.num;
    const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, r);
    let x = 0;
    for (const ch of t.toUpperCase()) { const d = digits.indexOf(ch); if (d < 0) return ERR.num; x = x * r + d; }
    return x;
  },
  ...baseFns,
  CONVERT: (n, from0, to0) => {
    const x = toNum(n); const from = toStr(scalar(from0)); const to = toStr(scalar(to0));
    if (TEMPS[from] || TEMPS[to]) return TEMPS[from] && TEMPS[to] ? fromKelvin(toKelvin(x, TEMPS[from]), TEMPS[to]) : ERR.na;
    const a = unitOf(from); const b = unitOf(to);
    if (!a || !b || a[0] !== b[0]) return ERR.na;
    return r15((x * a[1]) / b[1]);
  },
  // Error function and gamma.
  ERF: (lo, hi) => { const a = toNum(lo); return hi == null ? erfOf(a) : erfOf(toNum(hi)) - erfOf(a); },
  'ERF.PRECISE': (x) => erfOf(toNum(x)),
  ERFC: (x) => erfcOf(toNum(x)),
  'ERFC.PRECISE': (x) => erfcOf(toNum(x)),
  GAMMA: (n) => { const x = toNum(n); if (x === 0 || (x < 0 && Number.isInteger(x))) return ERR.num; const g = gammaFn(x); return Number.isFinite(g) ? g : ERR.num; },
  GAMMALN: (n) => { const x = toNum(n); return x <= 0 ? ERR.num : lnGamma(x); },
  'GAMMALN.PRECISE': (n) => { const x = toNum(n); return x <= 0 ? ERR.num : lnGamma(x); },
  // Distributions.
  'BINOM.DIST': (k0, n0, p0, cum) => {
    const k = Math.trunc(toNum(k0)); const n = Math.trunc(toNum(n0)); const p = prob(p0);
    if (k < 0 || n < 0 || k > n) return ERR.num;
    if (!toBool(scalar(cum))) return binomPmf(k, n, p);
    let s = 0; for (let i = 0; i <= k; i++) s += binomPmf(i, n, p);
    return Math.min(1, s);
  },
  BINOMDIST: (k, n, p, cum) => fns['BINOM.DIST'](k, n, p, cum),
  'POISSON.DIST': (k0, m0, cum) => {
    const k = Math.trunc(toNum(k0)); const m = toNum(m0);
    if (k < 0 || m < 0) return ERR.num;
    const pmf = (i) => (m === 0 ? (i === 0 ? 1 : 0) : Math.exp(i * Math.log(m) - m - lnGamma(i + 1)));
    if (!toBool(scalar(cum))) return pmf(k);
    let s = 0; for (let i = 0; i <= k; i++) s += pmf(i);
    return Math.min(1, s);
  },
  POISSON: (k, m, cum) => fns['POISSON.DIST'](k, m, cum),
  'EXPON.DIST': (x0, l0, cum) => { const x = toNum(x0); const l = toNum(l0); if (x < 0 || l <= 0) return ERR.num; return toBool(scalar(cum)) ? 1 - Math.exp(-l * x) : l * Math.exp(-l * x); },
  EXPONDIST: (x, l, cum) => fns['EXPON.DIST'](x, l, cum),
  'T.DIST': (x0, d0, cum) => { const x = toNum(x0); const df = df1(d0); return toBool(scalar(cum)) ? tCdf(x, df) : tPdf(x, df); },
  'T.DIST.2T': (x0, d0) => { const x = toNum(x0); const df = df1(d0); if (x < 0) return ERR.num; return 2 * (1 - tCdf(x, df)); },
  'T.DIST.RT': (x0, d0) => 1 - tCdf(toNum(x0), df1(d0)),
  TDIST: (x0, d0, t0) => { const x = toNum(x0); const df = df1(d0); const tails = Math.trunc(toNum(t0)); if (x < 0 || (tails !== 1 && tails !== 2)) return ERR.num; return tails * (1 - tCdf(x, df)); },
  'T.INV': (p, d0) => tInv(prob(p, true), df1(d0)),
  'T.INV.2T': (p0, d0) => { const p = toNum(p0); if (!(p > 0 && p <= 1)) return ERR.num; return tInv(1 - p / 2, df1(d0)); },
  TINV: (p, d) => fns['T.INV.2T'](p, d),
  'T.TEST': (a, b, tails, type) => tTest(a, b, tails, type),
  TTEST: (a, b, tails, type) => tTest(a, b, tails, type),
  'CHISQ.DIST': (x0, d0, cum) => {
    const x = toNum(x0); const df = df1(d0);
    if (x < 0) return ERR.num;
    if (toBool(scalar(cum))) return chiCdf(x, df);
    if (x === 0) return df === 2 ? 0.5 : df === 1 ? ERR.num : 0;
    return Math.exp((df / 2 - 1) * Math.log(x) - x / 2 - (df / 2) * Math.log(2) - lnGamma(df / 2));
  },
  'CHISQ.DIST.RT': (x0, d0) => { const x = toNum(x0); const df = df1(d0); return x < 0 ? ERR.num : 1 - chiCdf(x, df); },
  CHIDIST: (x, d) => fns['CHISQ.DIST.RT'](x, d),
  'CHISQ.INV': (p0, d0) => { const p = prob(p0); const df = df1(d0); if (p === 1) return ERR.num; return p === 0 ? 0 : solveUp((x) => chiCdf(x, df), p, 0, df + 10); },
  'CHISQ.INV.RT': (p0, d0) => { const p = prob(p0); const df = df1(d0); if (p === 0) return ERR.num; return p === 1 ? 0 : solveUp((x) => chiCdf(x, df), 1 - p, 0, df + 10); },
  CHIINV: (p, d) => fns['CHISQ.INV.RT'](p, d),
  'CHISQ.TEST': (act, exp) => {
    const A = numGrid(act); const E = numGrid(exp);
    if (A.length !== E.length || A[0].length !== E[0].length) return ERR.na;
    let chi = 0;
    for (let i = 0; i < A.length; i++) for (let j = 0; j < A[0].length; j++) { if (E[i][j] === 0) return ERR.div0; chi += (A[i][j] - E[i][j]) ** 2 / E[i][j]; }
    const r = A.length; const c = A[0].length;
    const df = r > 1 && c > 1 ? (r - 1) * (c - 1) : r * c - 1;
    if (df < 1) return ERR.na;
    return 1 - chiCdf(chi, df);
  },
  CHITEST: (a, e) => fns['CHISQ.TEST'](a, e),
  'CONFIDENCE.NORM': (a0, s0, n0) => { const a = prob(a0, true); const s = toNum(s0); const n = Math.trunc(toNum(n0)); if (s <= 0 || n < 1) return ERR.num; return (normInv(1 - a / 2) * s) / Math.sqrt(n); },
  CONFIDENCE: (a, s, n) => fns['CONFIDENCE.NORM'](a, s, n),
  'CONFIDENCE.T': (a0, s0, n0) => {
    const a = prob(a0, true); const s = toNum(s0); const n = Math.trunc(toNum(n0));
    if (s <= 0 || n < 1) return ERR.num;
    if (n === 1) return ERR.div0;
    return (tInv(1 - a / 2, n - 1) * s) / Math.sqrt(n);
  },
  // Matrices.
  MDETERM: (a) => { const m = square(a); const { lu, sign } = luOf(m); if (!sign) return 0; return r15(lu.reduce((p, row, i) => p * row[i], sign)); },
  MINVERSE: (a) => ({ rows: invert(square(a)).map((row) => row.map(r15)) }),
  MUNIT: (n0) => { const n = Math.trunc(toNum(scalar(n0))); if (n < 1) return ERR.value; if (n * n > 1_000_000) return ERR.num; return { rows: Array.from({ length: n }, (_, i) => Array.from({ length: n }, (__, j) => (i === j ? 1 : 0))) }; },
  LINEST: (ky, kx, cst, stats) => linest(ky, kx, cst, stats),
});

/* ---------------- More finance, statistics, text and bit functions (audit 5 E18) ---------------- */

/** DDB-style depreciation of one period, as Excel's VDB works it out (LibreOffice's ScGetGDA). */
function vdbPeriod(cost, salvage, life, period, factor) {
  let rate = factor / life; let before;
  if (rate >= 1) { rate = 1; before = period === 1 ? cost : 0; } else before = cost * (1 - rate) ** (period - 1);
  const after = cost * (1 - rate) ** period;
  return Math.max(0, after < salvage ? before - salvage : before - after);
}
/** Depreciation from period 0 to `period`, switching to straight line when that is larger (ScInterVDB). */
function vdbSpan(cost, salvage, life, life1, period, factor) {
  let total = 0; const end = Math.ceil(period); let left = cost - salvage; let sln = 0; let straight = false;
  for (let i = 1; i <= end; i++) {
    let term;
    if (!straight) {
      const ddb = vdbPeriod(cost, salvage, life, i, factor);
      sln = left / (life1 - (i - 1));
      if (sln > ddb) { term = sln; straight = true; } else { term = ddb; left -= ddb; }
    } else term = sln;
    if (i === end) term *= period + 1 - end;
    total += term;
  }
  return total;
}
const basisOf = (b) => { const k = b == null ? 0 : Math.trunc(toNum(scalar(b))); if (k < 0 || k > 4) throw ERR.num; return k; };
const freqOf = (f) => { const k = Math.trunc(toNum(scalar(f))); if (![1, 2, 4].includes(k)) throw ERR.num; return k; };
const dateArg = (v) => Math.floor(checkSerial(toNum(scalar(v))));
const yearFrac = (a, b, basis) => fns.YEARFRAC(a, b, basis);
/** Two dates: settlement before maturity, else #NUM!. */
const settleMature = (s0, m0) => { const s = dateArg(s0); const m = dateArg(m0); if (s >= m) throw ERR.num; return [s, m]; };
/** Days between two dates for a coupon day count (0 US 30/360, 4 European 30/360, otherwise actual days). */
function days360(a, b, basis) {
  const x = serialToDate(a); const y = serialToDate(b);
  let d1 = x.d; let d2 = y.d;
  if (basis === 4) { if (d1 === 31) d1 = 30; if (d2 === 31) d2 = 30; } else {
    const lastFeb = (dt) => dt.m === 2 && dt.d === daysIn(dt.y, 2);
    if (lastFeb(x)) { if (lastFeb(y)) d2 = 30; d1 = 30; }
    if (d2 === 31 && d1 >= 30) d2 = 30;
    if (d1 === 31) d1 = 30;
  }
  return (y.y - x.y) * 360 + (y.m - x.m) * 30 + (d2 - d1);
}
const dayCount = (a, b, basis) => (basis === 0 || basis === 4 ? days360(a, b, basis) : b - a);
/** `serial` moved by `months`, kept on the month's last day when the maturity is one (Excel's coupon dates). */
function couponMonths(serial, months, eom) {
  const d = serialToDate(serial);
  const last = daysIn(d.y, d.m + months);
  return dateToSerial(d.y, d.m + months, eom ? last : Math.min(d.d, last));
}
/** The coupon dates around settlement: { pcd, ncd, n } (n coupons left, the next one included). */
function coupons(s, m, freq) {
  const step = 12 / freq; const md = serialToDate(m); const eom = md.d === daysIn(md.y, md.m);
  let n = 0; let ncd = m; let pcd = m;
  while (pcd > s) { ncd = pcd; n++; pcd = couponMonths(m, -step * n, eom); }
  return { pcd, ncd, n };
}
function coupDays(s, m, freq, basis) {
  if (basis === 1) { const c = coupons(s, m, freq); return c.ncd - c.pcd; }
  return (basis === 3 ? 365 : 360) / freq;
}
const coupDaysBs = (s, m, freq, basis) => dayCount(coupons(s, m, freq).pcd, s, basis);
function coupDaysNc(s, m, freq, basis) {
  if (basis === 0) return coupDays(s, m, freq, basis) - coupDaysBs(s, m, freq, basis);
  return dayCount(s, coupons(s, m, freq).ncd, basis);
}
/** Bond arguments read once: [settlement, maturity, frequency, basis] (Excel's #NUM! checks). */
const bondArgs = (s0, m0, f0, b0) => { const [s, m] = settleMature(s0, m0); return [s, m, freqOf(f0), basisOf(b0)]; };
/** PRICE for a yield (per 100 face value). */
function bondPrice(s, m, rate, yld, red, freq, basis) {
  const E = coupDays(s, m, freq, basis); const DSC = coupDaysNc(s, m, freq, basis); const A = coupDaysBs(s, m, freq, basis);
  const N = coupons(s, m, freq).n; const c = (100 * rate) / freq; const y = yld / freq;
  if (N === 1) return (red + c) / (1 + (DSC / E) * y) - (c * A) / E;
  let p = red / (1 + y) ** (N - 1 + DSC / E);
  for (let k = 1; k <= N; k++) p += c / (1 + y) ** (k - 1 + DSC / E);
  return p - (c * A) / E;
}
/** Macaulay duration in years. */
function bondDuration(s, m, coupon, yld, freq, basis) {
  const E = coupDays(s, m, freq, basis); const DSC = coupDaysNc(s, m, freq, basis);
  const N = coupons(s, m, freq).n; const c = (100 * coupon) / freq; const y = 1 + yld / freq;
  let pv = 0; let tw = 0;
  for (let k = 1; k <= N; k++) {
    const t = k - 1 + DSC / E; const cf = c + (k === N ? 100 : 0); const v = cf / y ** t;
    pv += v; tw += t * v;
  }
  return tw / pv / freq;
}
/** Numbers of the arguments, as VARA / STDEVA read them (text in ranges 0, TRUE 1). */
/** An array or range as plain rows (a column view too). */
const toRows = (a) => { if (!isArr(a)) return [[a]]; const { h, w } = dims(a); return Array.from({ length: h }, (_, i) => Array.from({ length: w }, (__, j) => itemAt(a, i, j) ?? null)); };
const varA = (a, sample) => variance(numsA(a), sample);
const sqrtOr = (v) => (isErr(v) ? v : Math.sqrt(v));
const lnBeta = (a, b) => lnGamma(a) + lnGamma(b) - lnGamma(a + b);
const fCdf = (x, d1, d2) => (x <= 0 ? 0 : betaI((d1 * x) / (d1 * x + d2), d1 / 2, d2 / 2));
const fPdf = (x, d1, d2) => Math.exp((d1 / 2) * Math.log(d1 / d2) + (d1 / 2 - 1) * Math.log(x) - ((d1 + d2) / 2) * Math.log(1 + (d1 * x) / d2) - lnBeta(d1 / 2, d2 / 2));
const fInv = (p, d1, d2) => (p === 0 ? 0 : solveUp((x) => fCdf(x, d1, d2), p, 0, 1));
const posNum = (v) => { const x = toNum(v); if (!(x > 0)) throw ERR.num; return x; };
/** A pattern for the REGEX functions (case_sensitivity 1 ignores case); #VALUE! when it isn't valid. */
function regexOf(pattern, cs, flags = '') {
  const ci = cs != null && Math.trunc(toNum(scalar(cs))) === 1;
  try { return new RegExp(toStr(scalar(pattern)), `${flags}${ci ? 'i' : ''}u`); } catch { throw ERR.value; }
}
/** VALUETOTEXT / ARRAYTOTEXT's text for one value (strict format quotes text). */
const valueText = (v, strict) => (isErr(v) ? v.code : typeof v === 'string' ? (strict ? `"${v.replace(/"/g, '""')}"` : v) : toStr(v));
/** A whole number 0 ≤ n < 2^48 for the BIT functions. */
const bitArg = (v) => { const x = toNum(scalar(v)); if (x < 0 || x >= 2 ** 48 || !Number.isInteger(x)) throw ERR.num; return BigInt(x); };
const bitOut = (b) => { const n = Number(b); if (n >= 2 ** 48) throw ERR.num; return n; };
function bitShift(n0, k0, left) {
  const n = bitArg(n0); const k = Math.trunc(toNum(scalar(k0)));
  if (Math.abs(k) > 53) throw ERR.num;
  const by = left ? k : -k;
  return bitOut(by >= 0 ? n << BigInt(by) : n >> BigInt(-by));
}

Object.assign(fns, {
  // MIRR(values, finance_rate, reinvest_rate): payments at the finance rate, receipts reinvested at the other.
  MIRR: (values, fr0, rr0) => {
    const v = nums([values]); const fr = toNum(scalar(fr0)); const rr = toNum(scalar(rr0)); const n = v.length;
    let pos = 0; let neg = 0;
    v.forEach((x, i) => { if (x > 0) pos += x / (1 + rr) ** (i + 1); else neg += x / (1 + fr) ** (i + 1); });
    if (!pos || !neg || n < 2) return ERR.div0;
    return ((-pos * (1 + rr) ** n) / (neg * (1 + fr))) ** (1 / (n - 1)) - 1;
  },
  SYD: (cost, salvage, life, per) => {
    const c = toNum(cost); const sv = toNum(salvage); const l = toNum(life); const p = toNum(per);
    if (l <= 0 || p <= 0 || p > l) return ERR.num;
    return ((c - sv) * (l - p + 1) * 2) / (l * (l + 1));
  },
  // VDB(cost, salvage, life, start, end, [factor 2], [no_switch FALSE]): Excel's algorithm, partial periods included.
  VDB: (cost0, salvage0, life0, start0, end0, factor0, noSwitch0) => {
    let cost = toNum(cost0); const salvage = toNum(salvage0); const life = toNum(life0); const start = toNum(start0); const end = toNum(end0);
    const factor = factor0 == null ? 2 : toNum(factor0); const noSwitch = noSwitch0 != null && toBool(scalar(noSwitch0));
    if (start < 0 || end < start || end > life || cost < 0 || salvage > cost || factor <= 0 || life <= 0) return ERR.num;
    const iStart = Math.floor(start); const iEnd = Math.ceil(end);
    if (noSwitch) {
      let total = 0;
      for (let i = iStart + 1; i <= iEnd; i++) {
        let term = vdbPeriod(cost, salvage, life, i, factor);
        if (i === iStart + 1) term *= Math.min(end, iStart + 1) - start;
        else if (i === iEnd) term *= end + 1 - iEnd;
        total += term;
      }
      return total;
    }
    let part = 0;
    if (start > iStart) {
      const left = cost - vdbSpan(cost, salvage, life, life, iStart, factor);
      part += (start - iStart) * vdbSpan(left, salvage, life, life - iStart, 1, factor);
    }
    if (end < iEnd) {
      const left = cost - vdbSpan(cost, salvage, life, life, iEnd - 1, factor);
      part += (iEnd - end) * vdbSpan(left, salvage, life, life - (iEnd - 1), 1, factor);
    }
    cost -= vdbSpan(cost, salvage, life, life, iStart, factor);
    return vdbSpan(cost, salvage, life, life - iStart, iEnd - iStart, factor) - part;
  },
  FVSCHEDULE: (p, schedule) => flat([schedule]).reduce((s, { v }) => { if (isErr(v)) throw v; return s * (1 + (v == null ? 0 : toNum(v))); }, toNum(scalar(p))),
  PDURATION: (rate, pv, fv) => { const r = posNum(rate); return (Math.log(posNum(fv)) - Math.log(posNum(pv))) / Math.log(1 + r); },
  RRI: (n0, pv0, fv0) => { const n = toNum(n0); const pv = toNum(pv0); const fv = toNum(fv0); if (n <= 0 || pv === 0) return ERR.num; return (fv / pv) ** (1 / n) - 1; },
  ISPMT: (rate, per, n0, pv) => { const n = toNum(n0); if (n === 0) return ERR.div0; return toNum(pv) * toNum(rate) * (toNum(per) / n - 1); },
  // Discounted securities and T-bills.
  DISC: (s0, m0, pr0, red0, b) => { const [s, m] = settleMature(s0, m0); const pr = posNum(pr0); const red = posNum(red0); return (red - pr) / red / yearFrac(s, m, basisOf(b)); },
  INTRATE: (s0, m0, inv0, red0, b) => { const [s, m] = settleMature(s0, m0); const inv = posNum(inv0); const red = posNum(red0); return (red - inv) / inv / yearFrac(s, m, basisOf(b)); },
  RECEIVED: (s0, m0, inv0, d0, b) => {
    const [s, m] = settleMature(s0, m0); const inv = posNum(inv0); const d = posNum(d0);
    const x = 1 - d * yearFrac(s, m, basisOf(b)); return x <= 0 ? ERR.num : inv / x;
  },
  PRICEDISC: (s0, m0, d0, red0, b) => { const [s, m] = settleMature(s0, m0); const d = posNum(d0); const red = posNum(red0); return red - d * red * yearFrac(s, m, basisOf(b)); },
  YIELDDISC: (s0, m0, pr0, red0, b) => { const [s, m] = settleMature(s0, m0); const pr = posNum(pr0); const red = posNum(red0); return (red / pr - 1) / yearFrac(s, m, basisOf(b)); },
  TBILLPRICE: (s0, m0, d0) => {
    const [s, m] = settleMature(s0, m0); const d = posNum(d0); const dsm = m - s;
    if (dsm > 365) return ERR.num;
    const p = 100 * (1 - (d * dsm) / 360); return p <= 0 ? ERR.num : p;
  },
  TBILLYIELD: (s0, m0, pr0) => { const [s, m] = settleMature(s0, m0); const pr = posNum(pr0); const dsm = m - s; if (dsm > 365) return ERR.num; return ((100 - pr) / pr) * (360 / dsm); },
  TBILLEQ: (s0, m0, d0) => {
    const [s, m] = settleMature(s0, m0); const d = posNum(d0); const dsm = m - s;
    if (dsm > 365) return ERR.num;
    if (dsm <= 182) return (365 * d) / (360 - d * dsm);
    const price = 1 - (d * dsm) / 360; const t = dsm / 365;
    return (-2 * t + 2 * Math.sqrt(t * t - (2 * t - 1) * (1 - 1 / price))) / (2 * t - 1);
  },
  DOLLARDE: (x0, f0) => {
    const x = toNum(x0); const f = Math.trunc(toNum(f0)); if (f < 0) return ERR.num; if (f === 0) return ERR.div0;
    const i = Math.trunc(x); return i + ((x - i) * 10 ** Math.ceil(Math.log10(f))) / f;
  },
  DOLLARFR: (x0, f0) => {
    const x = toNum(x0); const f = Math.trunc(toNum(f0)); if (f < 0) return ERR.num; if (f === 0) return ERR.div0;
    const i = Math.trunc(x); return i + ((x - i) * f) / 10 ** Math.ceil(Math.log10(f));
  },
  // Coupon bonds.
  COUPPCD: (s, m, f, b) => { const a = bondArgs(s, m, f, b); return coupons(a[0], a[1], a[2]).pcd; },
  COUPNCD: (s, m, f, b) => { const a = bondArgs(s, m, f, b); return coupons(a[0], a[1], a[2]).ncd; },
  COUPNUM: (s, m, f, b) => { const a = bondArgs(s, m, f, b); return coupons(a[0], a[1], a[2]).n; },
  COUPDAYS: (s, m, f, b) => coupDays(...bondArgs(s, m, f, b)),
  COUPDAYBS: (s, m, f, b) => coupDaysBs(...bondArgs(s, m, f, b)),
  COUPDAYSNC: (s, m, f, b) => coupDaysNc(...bondArgs(s, m, f, b)),
  PRICE: (s0, m0, rate0, yld0, red0, f0, b0) => {
    const [s, m, f, b] = bondArgs(s0, m0, f0, b0); const rate = toNum(rate0); const yld = toNum(yld0); const red = posNum(red0);
    if (rate < 0 || yld < 0) return ERR.num;
    return bondPrice(s, m, rate, yld, red, f, b);
  },
  YIELD: (s0, m0, rate0, pr0, red0, f0, b0) => {
    const [s, m, f, b] = bondArgs(s0, m0, f0, b0); const rate = toNum(rate0); const pr = posNum(pr0); const red = posNum(red0);
    if (rate < 0) return ERR.num;
    // The price falls as the yield rises: bisection on a widening bracket.
    let lo = 0; let hi = 1;
    for (let i = 0; i < 60 && bondPrice(s, m, rate, hi, red, f, b) > pr; i++) hi *= 2;
    if (bondPrice(s, m, rate, lo, red, f, b) < pr) { lo = -0.99 * f; if (bondPrice(s, m, rate, lo, red, f, b) < pr) return ERR.num; }
    for (let i = 0; i < 200; i++) { const mid = (lo + hi) / 2; if (bondPrice(s, m, rate, mid, red, f, b) > pr) lo = mid; else hi = mid; }
    return (lo + hi) / 2;
  },
  DURATION: (s0, m0, c0, y0, f0, b0) => {
    const [s, m, f, b] = bondArgs(s0, m0, f0, b0); const c = toNum(c0); const y = toNum(y0);
    if (c < 0 || y < 0) return ERR.num;
    return bondDuration(s, m, c, y, f, b);
  },
  MDURATION: (s0, m0, c0, y0, f0, b0) => {
    const [s, m, f, b] = bondArgs(s0, m0, f0, b0); const c = toNum(c0); const y = toNum(y0);
    if (c < 0 || y < 0) return ERR.num;
    return bondDuration(s, m, c, y, f, b) / (1 + y / f);
  },
  // ACCRINT(issue, first_interest, settlement, rate, [par 1000], frequency, [basis], [calc_method TRUE]): interest
  // accrued from the issue (or, with calc_method FALSE, from the last coupon date) to settlement.
  ACCRINT: (iss0, first0, s0, rate0, par0, f0, b0, calc0) => {
    const iss = dateArg(iss0); const first = dateArg(first0); const s = dateArg(s0); const rate = toNum(rate0);
    const par = par0 == null ? 1000 : toNum(par0); const f = freqOf(f0); const b = basisOf(b0);
    if (rate <= 0 || par <= 0 || iss >= s) return ERR.num;
    let from = iss;
    if (calc0 != null && !toBool(scalar(calc0)) && s > first) {
      const step = 12 / f; let k = 0; let d = first;
      while (couponMonths(first, step * (k + 1), false) <= s) { k++; d = couponMonths(first, step * k, false); }
      from = d;
    }
    return par * rate * yearFrac(from, s, b);
  },
  ACCRINTM: (iss0, s0, rate0, par0, b0) => {
    const iss = dateArg(iss0); const s = dateArg(s0); const rate = toNum(rate0); const par = par0 == null ? 1000 : toNum(par0);
    if (rate <= 0 || par <= 0 || iss >= s) return ERR.num;
    return par * rate * yearFrac(iss, s, basisOf(b0));
  },
  PRICEMAT: (s0, m0, iss0, rate0, yld0, b0) => {
    const [s, m] = settleMature(s0, m0); const iss = dateArg(iss0); const rate = toNum(rate0); const yld = toNum(yld0); const b = basisOf(b0);
    if (rate < 0 || yld < 0) return ERR.num;
    return (100 + yearFrac(iss, m, b) * rate * 100) / (1 + yearFrac(s, m, b) * yld) - yearFrac(iss, s, b) * rate * 100;
  },
  YIELDMAT: (s0, m0, iss0, rate0, pr0, b0) => {
    const [s, m] = settleMature(s0, m0); const iss = dateArg(iss0); const rate = toNum(rate0); const pr = posNum(pr0); const b = basisOf(b0);
    if (rate < 0) return ERR.num;
    return ((1 + yearFrac(iss, m, b) * rate) / (pr / 100 + yearFrac(iss, s, b) * rate) - 1) / yearFrac(s, m, b);
  },
  // Statistics.
  STEYX: (ky, kx) => {
    const [ys, xs] = xyPairs(ky, kx); if (ys.length < 3) return ERR.div0;
    const f = linFit(ys, xs); if (f.sxx === 0) return ERR.div0;
    return Math.sqrt((f.syy - (f.sxy * f.sxy) / f.sxx) / (f.n - 2));
  },
  VARA: (...a) => varA(a, true),
  VARPA: (...a) => varA(a, false),
  STDEVA: (...a) => sqrtOr(varA(a, true)),
  STDEVPA: (...a) => sqrtOr(varA(a, false)),
  // GROWTH / LOGEST: TREND / LINEST on ln(y), turned back with exp (#NUM! for y ≤ 0).
  GROWTH: (ky, kx, nx, cst) => {
    const ln = mapItems({ rows: toRows(ky) }, (y) => { if (isErr(y)) throw y; if (typeof y !== 'number' || y <= 0) throw ERR.num; return Math.log(y); });
    const t = fns.TREND(ln, kx, nx, cst);
    return isErr(t) ? t : isArr(t) ? { rows: grid(t).map((row) => row.map((x) => (typeof x === 'number' ? Math.exp(x) : x))) } : Math.exp(t);
  },
  LOGEST: (ky, kx, cst, stats) => {
    const ln = { rows: numGrid({ rows: toRows(ky) }).map((row) => row.map((y) => { if (y <= 0) throw ERR.num; return Math.log(y); })) };
    const out = linest(ln, kx, cst, stats);
    return { rows: out.rows.map((row, i) => (i === 0 ? row.map((x) => (typeof x === 'number' ? r15(Math.exp(x)) : x)) : row)) };
  },
  'F.DIST': (x0, a0, b0, cum) => {
    const x = toNum(x0); const d1 = df1(a0); const d2 = df1(b0);
    if (x < 0) return ERR.num;
    if (toBool(scalar(cum))) return fCdf(x, d1, d2);
    return x === 0 ? (d1 === 2 ? 1 : d1 > 2 ? 0 : ERR.num) : fPdf(x, d1, d2);
  },
  'F.DIST.RT': (x0, a0, b0) => { const x = toNum(x0); if (x < 0) return ERR.num; return 1 - fCdf(x, df1(a0), df1(b0)); },
  FDIST: (x, a, b) => fns['F.DIST.RT'](x, a, b),
  'F.INV': (p, a, b) => fInv(prob(p), df1(a), df1(b)),
  'F.INV.RT': (p0, a, b) => { const p = prob(p0); if (p === 0) return ERR.num; return fInv(1 - p, df1(a), df1(b)); },
  FINV: (p, a, b) => fns['F.INV.RT'](p, a, b),
  'F.TEST': (a, b) => {
    const x = nums([a]); const y = nums([b]);
    const va = variance(x, true); const vb = variance(y, true);
    if (isErr(va) || isErr(vb) || vb === 0 || va === 0) return ERR.div0;
    const c = fCdf(va / vb, x.length - 1, y.length - 1);
    return 2 * Math.min(c, 1 - c);
  },
  FTEST: (a, b) => fns['F.TEST'](a, b),
  'GAMMA.DIST': (x0, a0, b0, cum) => {
    const x = toNum(x0); const a = toNum(a0); const b = toNum(b0);
    if (x < 0 || a <= 0 || b <= 0) return ERR.num;
    if (toBool(scalar(cum))) return gammaP(a, x / b);
    if (x === 0) return a === 1 ? 1 / b : a > 1 ? 0 : ERR.num;
    return Math.exp((a - 1) * Math.log(x) - x / b - a * Math.log(b) - lnGamma(a));
  },
  GAMMADIST: (x, a, b, cum) => fns['GAMMA.DIST'](x, a, b, cum),
  'GAMMA.INV': (p0, a0, b0) => {
    const p = prob(p0); const a = toNum(a0); const b = toNum(b0);
    if (a <= 0 || b <= 0 || p === 1) return ERR.num;
    return p === 0 ? 0 : solveUp((x) => gammaP(a, x / b), p, 0, a * b + 10);
  },
  GAMMAINV: (p, a, b) => fns['GAMMA.INV'](p, a, b),
  'LOGNORM.DIST': (x0, m0, s0, cum) => {
    const x = toNum(x0); const s = toNum(s0); if (x <= 0 || s <= 0) return ERR.num;
    const z = (Math.log(x) - toNum(m0)) / s;
    return toBool(scalar(cum)) ? normCdf(z) : normPdf(z) / (x * s);
  },
  LOGNORMDIST: (x, m, s) => fns['LOGNORM.DIST'](x, m, s, true),
  'LOGNORM.INV': (p0, m0, s0) => { const p = prob(p0, true); const s = toNum(s0); if (s <= 0) return ERR.num; return Math.exp(toNum(m0) + s * normInv(p)); },
  LOGINV: (p, m, s) => fns['LOGNORM.INV'](p, m, s),
  'WEIBULL.DIST': (x0, a0, b0, cum) => {
    const x = toNum(x0); const a = toNum(a0); const b = toNum(b0);
    if (x < 0 || a <= 0 || b <= 0) return ERR.num;
    const e = Math.exp(-((x / b) ** a));
    return toBool(scalar(cum)) ? 1 - e : (a / b ** a) * x ** (a - 1) * e;
  },
  WEIBULL: (x, a, b, cum) => fns['WEIBULL.DIST'](x, a, b, cum),
  'Z.TEST': (arr, x0, sig0) => {
    const v = nums([arr]); if (!v.length) return ERR.na;
    const mean = v.reduce((s, x) => s + x, 0) / v.length;
    let sd;
    if (sig0 == null) { const vr = variance(v, true); if (isErr(vr)) return ERR.div0; sd = Math.sqrt(vr); } else sd = toNum(sig0);
    if (sd === 0) return ERR.div0;
    return 1 - normCdf((mean - toNum(x0)) / (sd / Math.sqrt(v.length)));
  },
  ZTEST: (arr, x, sig) => fns['Z.TEST'](arr, x, sig),
  // Regular expressions (JavaScript's flavour, close to Excel's PCRE2 for everyday patterns).
  REGEXTEST: (text, pattern, cs) => regexOf(pattern, cs).test(toStr(scalar(text))),
  // REGEXEXTRACT(text, pattern, [return_mode 0 first / 1 all / 2 groups of the first], [case_sensitivity]).
  REGEXEXTRACT: (text, pattern, mode0, cs) => {
    const s = toStr(scalar(text)); const mode = mode0 == null ? 0 : Math.trunc(toNum(scalar(mode0)));
    if (![0, 1, 2].includes(mode)) return ERR.value;
    if (mode === 1) { const all = [...s.matchAll(regexOf(pattern, cs, 'g'))].map((x) => x[0]); return all.length ? { rows: all.map((x) => [x]) } : ERR.na; }
    const hit = regexOf(pattern, cs).exec(s);
    if (!hit) return ERR.na;
    if (mode === 0) return hit[0];
    return hit.length > 1 ? { rows: [hit.slice(1).map((x) => x ?? '')] } : ERR.na;
  },
  // REGEXREPLACE(text, pattern, replacement, [occurrence 0 all / n the nth / -n the nth from the end], [case_sensitivity]).
  REGEXREPLACE: (text, pattern, repl, occ0, cs) => {
    const s = toStr(scalar(text)); const r = toStr(scalar(repl)); const occ = occ0 == null ? 0 : Math.trunc(toNum(scalar(occ0)));
    const re = regexOf(pattern, cs, 'g');
    if (occ === 0) return s.replace(re, r);
    const hits = [...s.matchAll(re)];
    const h = hits[occ > 0 ? occ - 1 : hits.length + occ];
    if (!h) return s;
    return s.slice(0, h.index) + h[0].replace(regexOf(pattern, cs), r) + s.slice(h.index + h[0].length);
  },
  VALUETOTEXT: (v, f) => valueText(scalar(v), f != null && Math.trunc(toNum(scalar(f))) === 1),
  ARRAYTOTEXT: (arr, f) => {
    const strict = f != null && Math.trunc(toNum(scalar(f))) === 1;
    const g = grid(arr);
    if (!strict) return g.flat().map((v) => valueText(v ?? '', false)).join(', ');
    return `{${g.map((row) => row.map((v) => valueText(v ?? '', true)).join(',')).join(';')}}`;
  },
  PERCENTOF: (part, total) => { const t = nums([total]).reduce((s, x) => s + x, 0); if (t === 0) return ERR.div0; return nums([part]).reduce((s, x) => s + x, 0) / t; },
  BITAND: (a, b) => bitOut(bitArg(a) & bitArg(b)),
  BITOR: (a, b) => bitOut(bitArg(a) | bitArg(b)),
  BITXOR: (a, b) => bitOut(bitArg(a) ^ bitArg(b)),
  BITLSHIFT: (n, k) => bitShift(n, k, true),
  BITRSHIFT: (n, k) => bitShift(n, k, false),
});

/** Functions that read a single-cell reference as a range (text and logicals in it are skipped, not converted). */
const REF_AS_RANGE = new Set(['SUM', 'PRODUCT', 'AVERAGE', 'MIN', 'MAX', 'MEDIAN', 'COUNT', 'SUMSQ', 'STDEV', 'STDEV.S', 'STDEVP', 'STDEV.P',
  'VAR', 'VAR.S', 'VARP', 'VAR.P', 'MODE', 'MODE.SNGL', 'LARGE', 'SMALL', 'PERCENTILE', 'PERCENTILE.INC', 'QUARTILE', 'QUARTILE.INC',
  'AVERAGEA', 'MAXA', 'MINA', 'NPV', 'CORREL', 'SLOPE', 'INTERCEPT', 'RSQ', 'FORECAST', 'FORECAST.LINEAR', 'AND', 'OR', 'XOR',
  'GEOMEAN', 'HARMEAN', 'AVEDEV', 'DEVSQ', 'SKEW', 'KURT', 'TRIMMEAN', 'PERCENTILE.EXC', 'QUARTILE.EXC', 'MODE.MULT', 'COVARIANCE.P', 'COVARIANCE.S', 'COVAR']);
/** Functions whose result can be a reference (so =SUM(INDEX(A1:A4, 1)) reads it as a referenced cell). */
const REF_FNS = new Set(['INDEX', 'OFFSET', 'INDIRECT', 'CHOOSE', 'IF', 'XLOOKUP']);
/**
 * The arguments (0-based) where a function takes a single value: given a range or array there, it is worked out
 * item by item and gives an array (=SUMPRODUCT((MONTH(D1:D9)=2)*C1:C9), =SUM(LARGE(C1:C9, {1,2}))), as in
 * Excel. Arguments that take a range (SUM's, MATCH's lookup_array) aren't listed.
 */
const LIFT = {
  ...Object.fromEntries(['LEN', 'UPPER', 'LOWER', 'PROPER', 'TRIM', 'VALUE', 'N', 'ISNUMBER', 'ISTEXT', 'ISNONTEXT', 'ISBLANK', 'ISERROR', 'ISERR',
    'ISNA', 'ISLOGICAL', 'ISEVEN', 'ISODD', 'NOT', 'MONTH', 'YEAR', 'DAY', 'HOUR', 'MINUTE', 'SECOND', 'ABS', 'INT', 'SQRT', 'LN', 'LOG10', 'EXP',
    'SIGN', 'CHAR', 'CODE', 'CLEAN', 'DATEVALUE', 'TIMEVALUE', 'SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN', 'SINH', 'COSH', 'TANH',
    'ERROR.TYPE', 'ACOSH', 'ASINH', 'ATANH', 'COT', 'COTH', 'CSC', 'CSCH', 'SEC', 'SECH', 'ACOT', 'ACOTH', 'UNICODE', 'UNICHAR', 'ARABIC',
    'ERF.PRECISE', 'ERFC', 'ERFC.PRECISE', 'GAMMA', 'GAMMALN', 'GAMMALN.PRECISE', 'BIN2DEC', 'OCT2DEC', 'HEX2DEC'].map((k) => [k, [0]])),
  ...Object.fromEntries(['LEFT', 'RIGHT', 'TEXT', 'EXACT', 'REPT', 'WEEKDAY', 'EOMONTH', 'EDATE', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'TRUNC', 'MOD',
    'LOG', 'POWER', 'CEILING', 'FLOOR', 'MROUND', 'QUOTIENT', 'ATAN2', 'PERMUT', 'ROMAN', 'DECIMAL', 'ERF', 'DEC2BIN', 'DEC2OCT', 'DEC2HEX',
    'BIN2OCT', 'BIN2HEX', 'OCT2BIN', 'OCT2HEX', 'HEX2BIN', 'HEX2OCT'].map((k) => [k, [0, 1]])),
  ...Object.fromEntries(['BASE', 'CONVERT'].map((k) => [k, [0, 1, 2]])),
  STANDARDIZE: [0, 1, 2],
  ...Object.fromEntries(['MID', 'FIND', 'SEARCH', 'DATE', 'TIME'].map((k) => [k, [0, 1, 2]])),
  ...Object.fromEntries(['SUBSTITUTE', 'REPLACE'].map((k) => [k, [0, 1, 2, 3]])),
  ...Object.fromEntries(['LARGE', 'SMALL', 'PERCENTILE', 'PERCENTILE.INC', 'QUARTILE', 'QUARTILE.INC', 'PERCENTILE.EXC', 'QUARTILE.EXC'].map((k) => [k, [1]])),
  ...Object.fromEntries(['MATCH', 'VLOOKUP', 'HLOOKUP', 'XLOOKUP', 'XMATCH'].map((k) => [k, [0]])),
  INDEX: [1, 2],
};
export const FUNCS = {
  ...Object.fromEntries(Object.entries(fns).map(([k, fn]) => [k, { fn: (...a) => { try { return fn(...a); } catch (e) { passDeep(e); if (isErr(e)) return e; return ERR.value; } } }])),
  ...Object.fromEntries(Object.entries(lazy).map(([k, fn]) => [k, { lazy: true, fn: (...a) => { try { return fn(...a); } catch (e) { passDeep(e); if (isErr(e)) return e; return ERR.value; } } }])),
};
/**
 * Arrays these functions build from a range hold no blanks: a blank cell becomes 0, as Excel shows when they spill
 * (=UNIQUE(A1:A3) over x, (blank), x gives x and 0), so COUNT / COUNTA count it too (=COUNTA(UNIQUE(A1:A3)) is 2).
 */
const blanksToZero = (v) => (v && typeof v === 'object' && !(v instanceof ColView) && Array.isArray(v.rows) && v.rows.some((row) => row.some((x) => x == null))
  ? { ...v, rows: v.rows.map((row) => row.map((x) => x ?? 0)) } : v);
for (const k of ['SORT', 'SORTBY', 'UNIQUE', 'FILTER', 'TAKE', 'DROP', 'CHOOSEROWS', 'CHOOSECOLS', 'VSTACK', 'HSTACK', 'TOCOL', 'TOROW',
  'EXPAND', 'WRAPROWS', 'WRAPCOLS', 'TRANSPOSE']) {
  const f = FUNCS[k];
  if (f) FUNCS[k] = { ...f, fn: (...a) => blanksToZero(f.fn(...a)) };
}

/** Function names grouped like Excel's Formulas tab (also used for autocomplete hints). */
export const FUNCTION_GROUPS = {
  'Math & Trig': ['SUBTOTAL', 'SUM', 'SUMIF', 'SUMIFS', 'SUMPRODUCT', 'PRODUCT', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'INT', 'TRUNC', 'ABS', 'SQRT', 'POWER', 'MOD', 'CEILING', 'FLOOR', 'EXP', 'LN', 'LOG', 'LOG10', 'PI', 'RAND', 'RANDBETWEEN', 'SIGN', 'MROUND', 'QUOTIENT', 'FACT', 'SUMSQ', 'GCD', 'LCM', 'COMBIN', 'PERMUT', 'RADIANS', 'DEGREES', 'EVEN', 'ODD', 'MMULT', 'SIN', 'COS', 'TAN', 'ASIN', 'ACOS', 'ATAN', 'ATAN2', 'SINH', 'COSH', 'TANH', 'RANDARRAY',
    'ACOSH', 'ASINH', 'ATANH', 'COT', 'COTH', 'CSC', 'CSCH', 'SEC', 'SECH', 'ACOT', 'ACOTH', 'ROMAN', 'ARABIC', 'BASE', 'DECIMAL', 'GAMMA', 'GAMMALN',
    'MDETERM', 'MINVERSE', 'MUNIT', 'ERF', 'ERFC', 'CONVERT', 'DEC2BIN', 'DEC2OCT', 'DEC2HEX', 'BIN2DEC', 'OCT2DEC', 'HEX2DEC'],
  Statistical: ['AVERAGE', 'AVERAGEIF', 'AVERAGEIFS', 'MAXIFS', 'MINIFS', 'COUNT', 'COUNTA', 'COUNTBLANK', 'COUNTIF', 'COUNTIFS', 'MAX', 'MIN', 'MEDIAN', 'MODE', 'STDEV', 'STDEV.S', 'STDEV.P', 'STDEVP', 'VAR', 'VAR.S', 'VAR.P', 'VARP', 'PERCENTILE', 'PERCENTILE.INC', 'PERCENTILE.EXC', 'QUARTILE', 'QUARTILE.INC', 'QUARTILE.EXC', 'PERCENTRANK', 'PERCENTRANK.INC', 'PERCENTRANK.EXC', 'LARGE', 'SMALL', 'RANK', 'MAXA', 'MINA', 'CORREL', 'PEARSON', 'RSQ', 'SLOPE', 'INTERCEPT', 'FORECAST', 'FORECAST.LINEAR', 'TREND', 'FREQUENCY', 'NORM.DIST', 'NORM.INV', 'NORM.S.DIST', 'NORM.S.INV', 'GEOMEAN', 'HARMEAN', 'MODE.MULT', 'AVEDEV', 'DEVSQ', 'SKEW', 'KURT', 'STANDARDIZE', 'TRIMMEAN', 'COVARIANCE.P', 'COVARIANCE.S',
    'BINOM.DIST', 'POISSON.DIST', 'EXPON.DIST', 'T.DIST', 'T.DIST.2T', 'T.DIST.RT', 'T.INV', 'T.INV.2T', 'T.TEST', 'CHISQ.DIST', 'CHISQ.DIST.RT', 'CHISQ.INV',
    'CHISQ.INV.RT', 'CHISQ.TEST', 'CONFIDENCE.NORM', 'CONFIDENCE.T', 'LINEST'],
  Logical: ['IF', 'IFS', 'IFERROR', 'IFNA', 'SWITCH', 'AND', 'OR', 'XOR', 'NOT', 'TRUE', 'FALSE', 'LET', 'LAMBDA', 'MAP', 'REDUCE', 'SCAN', 'BYROW', 'BYCOL', 'MAKEARRAY'],
  Text: ['CONCAT', 'CONCATENATE', 'TEXTJOIN', 'LEFT', 'RIGHT', 'MID', 'LEN', 'UPPER', 'LOWER', 'PROPER', 'TRIM', 'SUBSTITUTE', 'REPLACE', 'FIND', 'SEARCH', 'REPT', 'TEXT', 'VALUE', 'EXACT', 'CHAR', 'CODE', 'CLEAN', 'UNICODE', 'UNICHAR'],
  'Date & Time': ['TODAY', 'NOW', 'DATE', 'TIME', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'SECOND', 'WEEKDAY', 'WEEKNUM', 'ISOWEEKNUM', 'EDATE', 'EOMONTH', 'DAYS', 'DATEDIF', 'DATEVALUE', 'TIMEVALUE', 'YEARFRAC', 'NETWORKDAYS', 'WORKDAY'],
  'Lookup & Reference': ['VLOOKUP', 'HLOOKUP', 'XLOOKUP', 'LOOKUP', 'INDEX', 'MATCH', 'CHOOSE', 'INDIRECT', 'OFFSET', 'XMATCH', 'ROWS', 'COLUMNS', 'ADDRESS', 'HYPERLINK', 'TRANSPOSE', 'SORT', 'UNIQUE', 'FILTER', 'SEQUENCE', 'FORMULATEXT', 'EXPAND', 'WRAPROWS', 'WRAPCOLS', 'AREAS'],
  Information: ['ISBLANK', 'ISNUMBER', 'ISTEXT', 'ISNONTEXT', 'ISLOGICAL', 'ISERROR', 'ISERR', 'ISNA', 'ISEVEN', 'ISODD', 'ISREF', 'ISOMITTED', 'ERROR.TYPE', 'N', 'NA', 'SHEET', 'SHEETS', 'CELL'],
  Financial: ['FV', 'IPMT', 'IRR', 'NPER', 'NPV', 'PMT', 'PPMT', 'PV', 'RATE', 'SLN', 'CUMIPMT', 'CUMPRINC', 'XNPV'],
  Database: ['DSUM', 'DCOUNT', 'DCOUNTA', 'DAVERAGE', 'DMAX', 'DMIN', 'DGET', 'DPRODUCT', 'DSTDEV', 'DSTDEVP', 'DVAR', 'DVARP'],
};
export const FUNCTION_NAMES = Object.keys(FUNCS).sort();

/* ---------------- TEXT() formats (subset) ---------------- */

const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** A format code's sections (positive;negative;zero;text), split at semicolons outside quotes. */
function sections(f) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < f.length; i++) {
    const ch = f[i];
    if (ch === '"') q = !q;
    if (ch === '\\' && !q) { cur += ch + (f[i + 1] ?? ''); i++; continue; }
    if (ch === ';' && !q) { out.push(cur); cur = ''; continue; }
    cur += ch;
  }
  out.push(cur);
  return out;
}
/** Date / time format codes: yyyy mmm dd hh:mm:ss AM/PM [h]; m is minutes right after h or before s. */
function formatDate(v, code) {
  const toks = [];
  // Codes are read in any case (DD/MM/YYYY, HH:MM, Mmm d): Excel doesn't mind.
  const re = /"([^"]*)"|\\(.)|(\[h+\]|\[m+\]|\[s+\])|(AM\/PM|A\/P)|(y+|m+|d+|h+|s+)|(\.0+)|(.)/giy;
  let m;
  while ((m = re.exec(code))) {
    if (m[1] !== undefined) toks.push({ lit: m[1] });
    else if (m[2] !== undefined) toks.push({ lit: m[2] });
    else if (m[3]) toks.push({ el: m[3].slice(1, -1).toLowerCase() });
    else if (m[4]) toks.push({ ampm: m[4] });
    else if (m[5]) toks.push({ t: m[5].toLowerCase() });
    else if (m[6]) toks.push({ frac: m[6].length - 1 });
    else toks.push({ lit: m[7] === '_' ? ' ' : m[7] === '*' ? '' : m[7] });
    if (m[7] === '_' || m[7] === '*') re.lastIndex += 1; // _x: a space (as TEXT gives); *x: fill, nothing in TEXT
  }
  const parts = toks.filter((x) => x.t || x.el);
  parts.forEach((x, i) => {
    if (x.t?.[0] !== 'm' || x.t.length > 2) return;
    const prev = parts[i - 1]; const next = parts[i + 1];
    if ((prev && (prev.t?.[0] === 'h' || prev.el?.[0] === 'h')) || (next && (next.t?.[0] === 's' || next.el?.[0] === 's'))) x.min = true;
  });
  const fracDigits = toks.find((x) => x.frac)?.frac || 0;
  const unit = 86400 * 10 ** fracDigits;
  const total = Math.round(v * unit); // to the nearest second (or the fraction shown)
  const day = Math.floor(total / unit);
  const ticks = total - day * unit;
  const secsAll = Math.floor(ticks / 10 ** fracDigits);
  const d = serialToDate(day);
  const H = Math.floor(secsAll / 3600); const M = Math.floor((secsAll % 3600) / 60); const S = secsAll % 60;
  const ampm = toks.some((x) => x.ampm);
  const pad = (n, k) => String(n).padStart(k, '0');
  return toks.map((x) => {
    if (x.lit !== undefined) return x.lit;
    if (x.ampm) { const pm = H >= 12; const t = x.ampm.length > 3 ? (pm ? 'PM' : 'AM') : (pm ? 'P' : 'A'); return x.ampm[0] === x.ampm[0].toLowerCase() ? t.toLowerCase() : t; }
    if (x.frac) return `.${pad(ticks % 10 ** fracDigits, fracDigits)}`;
    if (x.el) { const n = x.el[0] === 'h' ? Math.floor(total / unit * 24) : x.el[0] === 'm' ? Math.floor(total / unit * 1440) : Math.floor(total / unit * 86400); return pad(n, x.el.length); }
    const t = x.t;
    switch (t[0]) {
      case 'y': return t.length <= 2 ? pad(d.y % 100, 2) : String(d.y);
      case 'm':
        if (x.min) return t.length === 2 ? pad(M, 2) : String(M);
        return t.length === 1 ? String(d.m) : t.length === 2 ? pad(d.m, 2) : t.length === 3 ? MONTH_NAMES[d.m - 1].slice(0, 3) : t.length === 5 ? MONTH_NAMES[d.m - 1][0] : MONTH_NAMES[d.m - 1];
      case 'd': return t.length === 1 ? String(d.d) : t.length === 2 ? pad(d.d, 2) : t.length === 3 ? DAY_NAMES[d.dow].slice(0, 3) : DAY_NAMES[d.dow];
      case 'h': { const h = ampm ? H % 12 || 12 : H; return t.length >= 2 ? pad(h, 2) : String(h); }
      case 's': return t.length >= 2 ? pad(S, 2) : String(S);
      default: return t;
    }
  }).join('');
}
/** Number format codes: 0 / # / ? digits, decimals, thousands separators, %, E+00, and text around them. */
/**
 * Literal parts of a format code: quoted text and \x as themselves; _x (a space as wide as x) as one space and
 * *x (fill to the cell's width) as nothing, as Excel's TEXT gives them.
 */
const codeLits = (t) => t.replace(/"([^"]*)"|\\(.)|_(.)|\*(.)/g, (_, q, e, sp) => q ?? e ?? (sp !== undefined ? ' ' : ''));
/** The code split into digit placeholders and literal text: [{ ph: '0' | '#' | '?' } | { lit }]. */
function codeParts(code) {
  const out = [];
  const re = /"([^"]*)"|\\(.)|([_*].)|([0#?])|(.)/gsy;
  let m;
  while ((m = re.exec(code))) {
    if (m[4]) out.push({ ph: m[4] });
    else { const lit = m[1] ?? m[2] ?? (m[3] !== undefined ? (m[3][0] === '_' ? ' ' : '') : m[5]); if (out.length && out[out.length - 1].lit !== undefined) out[out.length - 1].lit += lit; else out.push({ lit }); }
  }
  return out;
}
/**
 * A whole-number template with digits in groups split by text: ###-####, (###) ###-####, 000-00-0000. Digits fill
 * the placeholders from the right; extra digits go in front. null when the code isn't one.
 */
function formatTemplate(v, code, signed) {
  const bare = code.replace(/"[^"]*"|\\.|[_*]./g, '');
  if (/[.%Ee/,]/.test(bare)) return null;
  const parts = codeParts(code);
  const groups = parts.reduce((n, p, i) => n + (p.ph && !parts[i - 1]?.ph ? 1 : 0), 0);
  if (groups < 2) return null;
  let digits = String(Math.round(Math.abs(v)));
  if (digits === '0') digits = '';
  const slots = parts.filter((p) => p.ph).length;
  const extra = digits.length > slots ? digits.slice(0, digits.length - slots) : '';
  let k = digits.length - 1;
  const outParts = [];
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i];
    if (!p.ph) { outParts.push(p.lit); continue; }
    if (k >= extra.length) { outParts.push(digits[k]); k--; } else outParts.push(p.ph === '0' ? '0' : p.ph === '?' ? ' ' : '');
  }
  const firstPh = parts.findIndex((p) => p.ph);
  const outs = outParts.reverse();
  if (extra) outs[firstPh] = extra + outs[firstPh];
  const out = outs.join('');
  return `${signed && v < 0 && digits ? '-' : ''}${out}`;
}
/** Fractions: # ?/?, # ??/??, ?/8 (a fixed denominator), with or without the whole number. null when the code isn't one. */
function formatFraction(v, code, signed) {
  const bare = code.replace(/"[^"]*"|\\.|[_*]./g, '');
  const m = /^([^#0?]*?)(?:([#0?,]+)(\s+))?([#0?]+)\/([#0?]+|\d+)(.*)$/s.exec(bare);
  if (!m || !/\//.test(bare)) return null;
  const [, pre, intPh, gap, numPh, denPh, post] = m;
  const a = Math.abs(v);
  let whole = intPh ? Math.trunc(a) : 0;
  const frac = intPh ? a - whole : a;
  let num; let den;
  if (/^\d+$/.test(denPh)) { den = Number(denPh); num = Math.round(frac * den); } else {
    const maxDen = 10 ** denPh.length - 1;
    let best = { err: Infinity, n: 0, d: 1 };
    for (let d = 1; d <= maxDen; d++) { const n = Math.round(frac * d); const err = Math.abs(frac - n / d); if (err < best.err - 1e-12) best = { err, n, d }; }
    num = best.n; den = best.d;
  }
  if (intPh && num === den) { whole += 1; num = 0; }
  const pad = (t, ph, left) => { const w = ph.length; const fill = ph.includes('0') ? '0' : ph.includes('?') ? ' ' : ''; return t.length >= w || !fill ? t : left ? t.padStart(w, fill) : t.padEnd(w, fill); };
  const sign = signed && v < 0 && (whole || num) ? '-' : '';
  const wholeText = intPh ? (whole || num === 0 ? String(whole) : intPh.includes('0') ? '0' : '') : '';
  if (num === 0 && intPh) return `${sign}${codeLits(pre)}${wholeText}${' '.repeat(gap.length + numPh.length + 1 + denPh.length)}${codeLits(post)}`;
  const fracText = `${pad(String(num), numPh, true)}/${pad(String(den), denPh, false)}`;
  return `${sign}${codeLits(pre)}${wholeText}${wholeText ? gap : ''}${fracText}${codeLits(post)}`;
}
function formatNumber(v, code, signed) {
  const tpl = formatTemplate(v, code, signed);
  if (tpl != null) return tpl;
  const fr = formatFraction(v, code, signed);
  if (fr != null) return fr;
  const lits = codeLits;
  // Thousands-scaling commas may also follow the decimals: 0.0,,"M" shows 2,500,000 as 2.5M.
  const m = /^((?:"[^"]*"|\\.|[^0#?.,%Ee])*)([0#?,]*)(\.[0#?]*)?(,*)([Ee][+-][0#]+)?(.*)$/s.exec(code);
  if (!m || !/[0#?]/.test(`${m[2]}${m[3] || ''}`)) return `${lits(code)}`;
  const pre = lits(m[1]); const intPart = m[2]; const decPart = (m[3] || '').slice(1); const exp = m[5]; const post = lits(m[6] || '');
  let n = Math.abs(v);
  const pct = (code.replace(/"[^"]*"/g, '').match(/%/g) || []).length;
  n *= 100 ** pct;
  const trailing = ((/,+$/.exec(intPart)?.[0].length) || 0) + m[4].length; // 0, → thousands, 0,, → millions
  n /= 1000 ** trailing;
  const minDec = (decPart.match(/0/g) || []).length; const maxDec = decPart.length;
  const minInt = (intPart.match(/0/g) || []).length;
  const group = /[0#?],[0#?]/.test(intPart);
  let e = 0;
  if (exp) { if (n !== 0) { e = Math.floor(Math.log10(n)); n /= 10 ** e; if (Number(n.toFixed(maxDec)) >= 10) { n /= 10; e += 1; } } }
  let [ip, dp = ''] = r15(n).toFixed(maxDec).split('.');
  dp = dp.replace(/0+$/, '');
  if (dp.length < minDec) dp = dp.padEnd(minDec, '0');
  if (ip === '0' && minInt === 0) ip = '';
  ip = ip.padStart(minInt, '0');
  if (group) ip = ip.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  let out = `${ip}${dp || decPart.includes('0') ? `.${dp}` : maxDec && /\./.test(m[3] || '') && !dp ? '.' : ''}`;
  if (exp) out += `E${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(exp.length - 2, '0')}`;
  const neg = signed && v < 0 && /[1-9]/.test(out);
  return `${neg ? '-' : ''}${pre}${out}${post}`;
}
/** TEXT(value, format): Excel's format codes for numbers, percentages, dates and times. */
export function formatWith(v0, f0) {
  // Excel's locale currency form [$₱-3409] shows just the symbol.
  const f = String(f0).replace(/\[\$([^\]-]*)(?:-[^\]]*)?\]/g, (_, sym) => (sym ? `"${sym}"` : ''));
  let v = v0;
  if (typeof v === 'string') {
    const n = literal(v);
    const d = typeof n === 'number' ? n : numberFromText(v) ?? parseDateText(v);
    if (d == null || Number.isNaN(d)) {
      // Text: the 4th section (or a lone section with @) shows it; its _x / *x spacing codes and quotes aren't shown.
      const secs0 = sections(f);
      const t = secs0[3] ?? (secs0.length === 1 && secs0[0].includes('@') ? secs0[0] : null);
      return t ? codeLits(t.replace(/\[[^\]]*\]/g, '').replace(/@/g, '\u0000')).replace(/\u0000/g, v) : v;
    }
    v = d;
  }
  if (typeof v === 'boolean' || v == null) return toStr(v ?? '');
  if (typeof v !== 'number') return toStr(v);
  const secs = sections(f).slice(0, 3);
  let code = secs[0]; let signed = true;
  // Sections with conditions ([<=9999999]###-####;(###) ###-####): the first whose condition holds; the last
  // section (without one) is for the other values.
  const condOf = (sec) => { const m = /\[(<=|>=|<>|<|>|=)\s*(-?[\d.]+(?:[eE][-+]?\d+)?)\]/.exec(sec || ''); return m ? { op: m[1], n: Number(m[2]) } : null; };
  if (condOf(secs[0]) || condOf(secs[1])) {
    const holds = (c) => compare(v, c.n, c.op);
    const c0 = condOf(secs[0]); const c1 = condOf(secs[1]);
    if (c0 && holds(c0)) code = secs[0];
    else if (secs.length > 1 && (!c1 || holds(c1))) code = secs[1];
    else if (secs.length > 2) code = secs[2];
    else if (!c0) code = secs[0];
    else return '#'.repeat(10); // no section for this value: Excel fills the cell with #
    const c = condOf(code);
    if (c && (c.op === '<' || c.op === '<=') && c.n <= 0) signed = false; // a section for negatives shows no minus
  } else if (secs.length > 1 && v < 0) { code = secs[1]; signed = false; } else if (secs.length > 2 && v === 0) code = secs[2];
  code = code.replace(/\[(?![hms]+\])[^\]]*\]/gi, ''); // colours and conditions: [Red], [>=100]
  // A text code (@) given a number shows the number as General: TEXT(12, "@") is "12".
  if (/@/.test(code.replace(/"[^"]*"|\\./g, '')) && !/[0#?]/.test(code.replace(/"[^"]*"|\\./g, ''))) return codeLits(code.replace(/@/g, '\u0000')).replace(/\u0000/g, numText(v));
  if (/^general$/i.test(code.trim()) || !code.trim()) return `${!signed && v < 0 ? '' : ''}${numText(signed ? v : Math.abs(v))}`;
  const bare = code.replace(/"[^"]*"|\\./g, '');
  if (/[ydhs]/i.test(bare) || /\[[hms]+\]/i.test(bare) || (/m/i.test(bare) && !/[0#?]/.test(bare))) {
    if (v < 0 || v > MAX_SERIAL + 1) throw ERR.value; // dates can't be negative
    return formatDate(v, code);
  }
  return formatNumber(v, code, signed);
}

/* ---------------- Reference rewriting ---------------- */

/**
 * Rewrite every reference in a formula (without its leading "="). `map(ref)` gets
 * { sheet, kind: 'cell'|'range'|'col'|'row', a: {r,c,ar,ac}, b } and returns a replacement object, or null for #REF!.
 */
function rewrite(src, map, onName = null) {
  let lost = false; // the reference just before became #REF! (a spill reference's # then goes too: A1# → #REF!)
  return tokenize(src).map((t) => {
    const after = lost; lost = false;
    if (t.type === 'op' && t.text === '#' && after) return '';
    if (t.type === 'qname' && onName) {
      const { sheet, ref } = splitSheet(t.text);
      const res = onName(sheet);
      return res === undefined ? t.text : res === null ? '#REF!' : `${quoteSheetRef(res)}!${ref}`;
    }
    if (t.type !== 'range' && t.type !== 'colrange' && t.type !== 'rowrange') return t.text;
    const { sheet, ref } = splitSheet(t.text);
    const prefix = t.text.slice(0, t.text.length - ref.length);
    const parts = ref.split(':');
    let a; let b; let kind;
    if (t.type === 'range') { kind = parts[1] ? 'range' : 'cell'; a = cellPart(parts[0]); b = parts[1] ? cellPart(parts[1]) : null; } else if (t.type === 'colrange') {
      kind = 'col';
      a = { c: colIndex(parts[0].replace('$', '')), ac: parts[0].startsWith('$'), r: 0, ar: true };
      b = { c: colIndex(parts[1].replace('$', '')), ac: parts[1].startsWith('$'), r: MAX_ROWS - 1, ar: true };
    } else {
      kind = 'row';
      a = { r: Number(parts[0].replace('$', '')) - 1, ar: parts[0].startsWith('$'), c: 0, ac: true };
      b = { r: Number(parts[1].replace('$', '')) - 1, ar: parts[1].startsWith('$'), c: MAX_COLS - 1, ac: true };
    }
    const res = map({ sheet, kind, a, b });
    if (!res) { lost = true; return '#REF!'; }
    const cell = (p) => `${p.ac ? '$' : ''}${colName(p.c)}${p.ar ? '$' : ''}${p.r + 1}`;
    const pre = res.sheet !== undefined ? (res.sheet ? `${quoteSheetRef(res.sheet)}!` : '') : prefix;
    if (kind === 'col') return `${pre}${res.a.ac ? '$' : ''}${colName(res.a.c)}:${res.b.ac ? '$' : ''}${colName(res.b.c)}`;
    if (kind === 'row') return `${pre}${res.a.ar ? '$' : ''}${res.a.r + 1}:${res.b.ar ? '$' : ''}${res.b.r + 1}`;
    return `${pre}${cell(res.a)}${res.b ? `:${cell(res.b)}` : ''}`;
  }).join('');
}

/** A formula copied dr rows down and dc columns right: relative references move with it. */
export function shiftFormula(raw, dr, dc) {
  if (typeof raw !== 'string' || raw[0] !== '=' || (!dr && !dc)) return raw;
  return `=${rewrite(raw.slice(1), ({ kind, a, b }) => {
    const mv = (p) => ({ ...p, r: p.ar ? p.r : p.r + dr, c: p.ac ? p.c : p.c + dc });
    const na = kind === 'row' ? { ...a, r: a.ar ? a.r : a.r + dr } : kind === 'col' ? { ...a, c: a.ac ? a.c : a.c + dc } : mv(a);
    const nb = b && (kind === 'row' ? { ...b, r: b.ar ? b.r : b.r + dr } : kind === 'col' ? { ...b, c: b.ac ? b.c : b.c + dc } : mv(b));
    const bad = (p) => p && (p.r < 0 || p.c < 0 || p.r >= MAX_ROWS || p.c >= MAX_COLS);
    return bad(na) || bad(nb) ? null : { a: na, b: nb };
  })}`;
}

/**
 * Rows / columns inserted (count > 0) or deleted (count < 0) at index `at` on sheet `sheetName`:
 * references to that sheet move; references to deleted cells become #REF!.
 */
export function adjustFormula(raw, { formulaSheet, sheetName, axis, at, count, sheets = null }) {
  if (typeof raw !== 'string' || raw[0] !== '=') return raw;
  const k = axis === 'row' ? 'r' : 'c';
  const limit = axis === 'row' ? MAX_ROWS : MAX_COLS;
  return `=${rewrite(raw.slice(1), ({ sheet, kind, a, b }) => {
    if (!inSheetSpan(sheet ?? formulaSheet, sheetName, sheets)) return { a, b };
    if ((kind === 'col' && k === 'r') || (kind === 'row' && k === 'c')) return { a, b };
    const move = (p) => {
      if (count > 0) {
        if (p[k] < at) return p;
        // Pushed past the last row / column: a cell reference is lost (#REF!), a range stops at the edge.
        return p[k] + count >= limit ? { ...p, [k]: limit - 1, off: true } : { ...p, [k]: p[k] + count };
      }
      const end = at - count; // first index after the deleted band
      if (p[k] >= end) return { ...p, [k]: p[k] + count };
      if (p[k] >= at) return { ...p, deleted: true };
      return p;
    };
    let na = move(a);
    let nb = b ? move(b) : null;
    if (!nb) return na.deleted || na.off ? null : { a: na, b: null };
    if ((na.deleted && nb.deleted) || na.off) return null;
    if (na.deleted) na = { ...a, [k]: at }; // range starts inside the deleted band: start after it
    if (nb.deleted) nb = { ...b, [k]: at - 1 };
    if (nb[k] < na[k]) return null;
    return { a: na, b: nb };
  })}`;
}

/**
 * Is a reference's sheet part (one sheet, or a 3-D span "Jan:Mar") about sheet `name`? A 3-D span covers the
 * sheets between its ends in tab order (`sheets`: the names in order; without it only its ends count).
 */
function inSheetSpan(refSheet, name, sheets) {
  const up = String(name).toUpperCase();
  const parts = String(refSheet ?? '').split(':').map((x) => x.toUpperCase());
  if (parts.length !== 2) return parts[0] === up;
  if (parts.includes(up)) return true;
  if (!sheets) return false;
  const idx = sheets.map((x) => String(x).toUpperCase());
  const i = idx.indexOf(up); const a = idx.indexOf(parts[0]); const b = idx.indexOf(parts[1]);
  return i >= 0 && a >= 0 && b >= 0 && i >= Math.min(a, b) && i <= Math.max(a, b);
}

/** References to a renamed sheet follow the new name (also either end of a 3-D span like Jan:Mar!B2, and Sheet!Name). */
export function renameSheetInFormula(raw, oldName, newName) {
  if (typeof raw !== 'string' || raw[0] !== '=') return raw;
  const up = String(oldName).toUpperCase();
  const ren = (sheet) => {
    if (!sheet) return undefined;
    const parts = sheet.split(':');
    if (!parts.some((x) => x.toUpperCase() === up)) return undefined;
    return parts.map((x) => (x.toUpperCase() === up ? newName : x)).join(':');
  };
  return `=${rewrite(raw.slice(1), ({ sheet, a, b }) => { const n = ren(sheet); return n === undefined ? { a, b } : { sheet: n, a, b }; }, ren)}`;
}

/**
 * References to a deleted sheet become #REF!, as in Excel. A 3-D span that ends on it shrinks to the next sheet
 * inside it (`sheets`: the names in tab order before the delete); one that only passes through it is unchanged.
 */
export function deleteSheetInFormula(raw, name, sheets = null) {
  if (typeof raw !== 'string' || raw[0] !== '=') return raw;
  const up = String(name).toUpperCase();
  const del = (sheet) => {
    if (!sheet) return undefined;
    const parts = sheet.split(':');
    if (parts.length !== 2) return parts[0].toUpperCase() === up ? null : undefined;
    const i0 = parts.findIndex((x) => x.toUpperCase() === up);
    if (i0 < 0) return undefined;
    const idx = (sheets || []).map((x) => String(x).toUpperCase());
    const a = idx.indexOf(parts[0].toUpperCase()); const b = idx.indexOf(parts[1].toUpperCase());
    if (a < 0 || b < 0 || a === b) return null;
    const step = (i0 === 0 ? a : b) < (i0 === 0 ? b : a) ? 1 : -1;
    const at = (i0 === 0 ? a : b) + step;
    const other = i0 === 0 ? parts[1] : parts[0];
    const moved = sheets[at];
    return moved.toUpperCase() === other.toUpperCase() ? other : i0 === 0 ? `${moved}:${other}` : `${other}:${moved}`;
  };
  return `=${rewrite(raw.slice(1), ({ sheet, a, b }) => { const n = del(sheet); return n === undefined ? { a, b } : n === null ? null : { sheet: n, a, b }; }, del)}`;
}

/** Functions newer than Excel 2007, which .xlsx files store with an _xlfn. prefix (FILTER / SORT also _xlws.). */
const XLFN = new Set(['AGGREGATE', 'NORM.DIST', 'NORM.INV', 'NORM.S.DIST', 'NORM.S.INV', 'ARABIC', 'BASE', 'BITAND', 'BITLSHIFT', 'BITOR', 'BITRSHIFT', 'BITXOR', 'CEILING.MATH', 'CEILING.PRECISE', 'CONCAT', 'COT', 'COTH', 'CSC', 'CSCH', 'DAYS', 'DECIMAL', 'FLOOR.MATH', 'FLOOR.PRECISE', 'FORECAST.LINEAR', 'FORMULATEXT', 'IFNA', 'IFS', 'IMAGE', 'ISFORMULA', 'ISOWEEKNUM', 'LAMBDA', 'LET', 'MAXIFS', 'MINIFS', 'MODE.MULT', 'MODE.SNGL', 'NUMBERVALUE', 'PERCENTILE.EXC', 'PERCENTILE.INC', 'PERCENTRANK.EXC', 'PERCENTRANK.INC', 'QUARTILE.EXC', 'QUARTILE.INC', 'RANDARRAY', 'RANK.AVG', 'RANK.EQ', 'SEQUENCE', 'SHEET', 'SHEETS', 'SORTBY', 'STDEV.P', 'STDEV.S', 'SWITCH', 'TEXTAFTER', 'TEXTBEFORE', 'TEXTJOIN', 'TEXTSPLIT', 'UNICHAR', 'UNICODE', 'UNIQUE', 'VAR.P', 'VAR.S', 'VSTACK', 'HSTACK', 'XLOOKUP', 'XMATCH', 'XOR', 'TOCOL', 'TOROW', 'TAKE', 'DROP', 'CHOOSECOLS', 'CHOOSEROWS', 'EXPAND', 'WRAPROWS', 'WRAPCOLS',
  'MAP', 'REDUCE', 'SCAN', 'BYROW', 'BYCOL', 'MAKEARRAY', 'ISOMITTED', 'COVARIANCE.P', 'COVARIANCE.S', 'SINGLE']);
// Excel 2010+ "future functions" (also the ones calculated here only from the value Excel saved): written with
// _xlfn. too, or Excel shows #NAME? for them.
for (const k of ['ACOT', 'ACOTH', 'BETA.DIST', 'BETA.INV', 'BINOM.DIST', 'BINOM.DIST.RANGE', 'BINOM.INV', 'CHISQ.DIST', 'CHISQ.DIST.RT',
  'CHISQ.INV', 'CHISQ.INV.RT', 'CHISQ.TEST', 'COMBINA', 'CONFIDENCE.NORM', 'CONFIDENCE.T', 'ECMA.CEILING', 'ERF.PRECISE', 'ERFC.PRECISE',
  'EXPON.DIST', 'F.DIST', 'F.DIST.RT', 'F.INV', 'F.INV.RT', 'F.TEST', 'FILTERXML', 'FORECAST.ETS', 'FORECAST.ETS.CONFINT',
  'FORECAST.ETS.SEASONALITY', 'FORECAST.ETS.STAT', 'GAMMA', 'GAMMA.DIST', 'GAMMA.INV', 'GAMMALN.PRECISE', 'GAUSS', 'HYPGEOM.DIST', 'IMCOSH',
  'IMCOT', 'IMCSC', 'IMCSCH', 'IMSEC', 'IMSECH', 'IMSINH', 'IMTAN', 'ISO.CEILING', 'LOGNORM.DIST', 'LOGNORM.INV', 'MUNIT', 'NEGBINOM.DIST',
  'NETWORKDAYS.INTL', 'PDURATION', 'PERMUTATIONA', 'PHI', 'POISSON.DIST', 'QUERYSTRING', 'RRI', 'SEC', 'SECH', 'SKEW.P', 'T.DIST', 'T.DIST.2T',
  'T.DIST.RT', 'T.INV', 'T.INV.2T', 'T.TEST', 'WEBSERVICE', 'WEIBULL.DIST', 'WORKDAY.INTL', 'Z.TEST', 'ANCHORARRAY', 'ARRAYTOTEXT',
  'VALUETOTEXT', 'REGEXTEST', 'REGEXEXTRACT', 'REGEXREPLACE', 'GROUPBY', 'PIVOTBY', 'PERCENTOF', 'TRIMRANGE', 'STOCKHISTORY', 'FIELDVALUE',
  'HYPERLINK.EX', 'TRANSLATE', 'DETECTLANGUAGE']) XLFN.add(k);
const XLWS = new Set(['FILTER', 'SORT']);
/** Names a formula's LET / LAMBDA calls declare as parameters (upper case). */
function letParams(toks) {
  const out = new Set();
  const stack = []; // { fn, arg, start } per open bracket
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const top = stack[stack.length - 1];
    if (t.type === 'fn') { stack.push({ fn: stripXlfn(t.text).toUpperCase(), arg: 0, open: false }); continue; }
    if (t.type === 'op' && t.text === '(') { if (top && top.fn && !top.open) top.open = true; else stack.push({ fn: null, arg: 0, open: true }); continue; }
    if (t.type === 'op' && t.text === ')') { stack.pop(); continue; }
    if (t.type === 'op' && (t.text === ',' || t.text === ';') && top) { top.arg += 1; continue; }
    if (t.type === 'name' && top && (top.fn === 'LET' || top.fn === 'LAMBDA')) {
      const prev = toks.slice(0, i).reverse().find((x) => x.type !== 'ws');
      const next = toks.slice(i + 1).find((x) => x.type !== 'ws');
      const whole = prev && (prev.text === '(' || prev.text === ',' || prev.text === ';') && next && (next.text === ',' || next.text === ';');
      if (whole && (top.fn === 'LAMBDA' || top.arg % 2 === 0)) out.add(t.text.toUpperCase().replace(XLPM_RE, ''));
    }
  }
  return out;
}
/**
 * A formula (without "=") as an .xlsx file stores it: newer functions get Excel's _xlfn. prefix, LET / LAMBDA
 * parameters _xlpm. (Excel shows =@… or #NAME? otherwise).
 */
export function toFileFormula(src) {
  const toks = tokenize(src);
  const params = /\b(LET|LAMBDA)\s*\(/i.test(src) ? letParams(toks) : new Set();
  const out = toks.map((t) => {
    const called = t.type === 'fn' && !FUNCS[stripXlfn(t.text).toUpperCase()]; // =LET(f, LAMBDA(…), f(2))
    if ((t.type === 'name' || called) && params.has(t.text.toUpperCase().replace(XLPM_RE, ''))) return `_xlpm.${t.text.replace(XLPM_RE, '')}`;
    if (t.type !== 'fn') return t.text;
    const name = stripXlfn(t.text).toUpperCase();
    if (XLWS.has(name)) return `_xlfn._xlws.${name}`;
    return XLFN.has(name) ? `_xlfn.${name}` : t.text;
  });
  // @x (implicit intersection) is stored as _xlfn.SINGLE(x).
  toks.forEach((t, i) => {
    if (t.type !== 'op' || t.text !== '@') return;
    const end = operandEnd(toks, i + 1);
    if (end < 0) return;
    out[i] = '_xlfn.SINGLE(';
    out[end] += ')';
  });
  return out.join('');
}
/** The index of the closing bracket matching the "(" at toks[i] (or a fn token's own "("), -1 if none. */
function closeOf(toks, i) {
  let depth = 0;
  for (let k = i; k < toks.length; k++) {
    if (toks[k].type === 'fn') continue;
    if (toks[k].text === '(') depth++;
    else if (toks[k].text === ')' && --depth === 0) return k;
  }
  return -1;
}
/** The last token index of the operand starting at toks[i] (spaces skipped): a reference, a name, a call or (…). */
function operandEnd(toks, i0) {
  let i = i0;
  while (toks[i]?.type === 'ws') i++;
  const t = toks[i];
  if (!t) return -1;
  let end = i;
  if (t.type === 'fn') { let k = i + 1; while (toks[k]?.type === 'ws') k++; end = closeOf(toks, k); } else if (t.text === '(') end = closeOf(toks, i);
  if (end < 0) return -1;
  if (toks[end + 1]?.text === '#') end += 1; // @A1#
  return end;
}
/**
 * A formula (without "=") read from an .xlsx file: the _xlfn. / _xlws. / _xlpm. prefixes dropped — except on a
 * function neither calculated here nor known to need the prefix, which keeps it (as Excel shows such a function),
 * so it is written back with it and the file still works in Excel.
 */
export function fromFileFormula(src) {
  if (!/_xl(fn|ws|pm)\./i.test(src)) return src;
  const toks = tokenize(src);
  // _xlfn.SINGLE(x) is shown as Excel shows it: @x (@(x) when x isn't a single reference, name or call).
  const keep = toks.map(() => true); const atAt = new Map();
  toks.forEach((t, i) => {
    if (t.type !== 'fn' || stripXlfn(t.text).toUpperCase() !== 'SINGLE' || !/^_xlfn\./i.test(t.text)) return;
    let open = i + 1; while (toks[open]?.type === 'ws') open++;
    const close = closeOf(toks, open);
    if (close < 0) return;
    let a = open + 1; while (toks[a]?.type === 'ws') a++;
    let b = close - 1; while (b > a && toks[b]?.type === 'ws') b--;
    const single = a <= b && operandEnd(toks, a) === b;
    atAt.set(i, '@');
    if (single) { keep[open] = false; keep[close] = false; }
  });
  return toks.map((t, i) => {
    if (!keep[i]) return '';
    if (atAt.has(i)) return atAt.get(i);
    if (t.type !== 'fn' && t.type !== 'name') return t.text;
    const name = stripXlfn(t.text).replace(XLPM_RE, '');
    const up = name.toUpperCase();
    if (t.type === 'fn' && /^_xl(?:fn|ws)\./i.test(t.text) && !FUNCS[up] && !XLFN.has(up) && !XLWS.has(up)) return t.text;
    return name;
  }).join('');
}

/**
 * Cut and paste moved range `g` of sheet `fromSheet` by (dr, dc) to sheet `toSheet`: references to cells inside it
 * follow them, as in Excel (=B2 becomes =D5 when B2 is cut and pasted on D5). `formulaSheet`: the formula's sheet.
 */
export function moveRefsInFormula(raw, { formulaSheet, fromSheet, g, toSheet, dr, dc }) {
  if (typeof raw !== 'string' || raw[0] !== '=') return raw;
  const same = (x, y) => String(x ?? '').toUpperCase() === String(y ?? '').toUpperCase();
  return `=${rewrite(raw.slice(1), ({ sheet, kind, a, b }) => {
    if (kind === 'col' || kind === 'row' || !same(sheet ?? formulaSheet, fromSheet)) return { a, b };
    const inside = (p) => p.r >= g.r1 && p.r <= g.r2 && p.c >= g.c1 && p.c <= g.c2;
    if (!inside(a) || (b && !inside(b))) return { a, b };
    const mv = (p) => ({ ...p, r: p.r + dr, c: p.c + dc });
    if (same(toSheet, formulaSheet)) return { ...(sheet != null ? { sheet: toSheet } : {}), a: mv(a), b: b && mv(b) };
    return { sheet: toSheet, a: mv(a), b: b && mv(b) };
  })}`;
}
/** References without a sheet name get `sheetName` (a formula moved to another sheet keeps pointing at its own). */
export function qualifyRefs(raw, sheetName) {
  if (typeof raw !== 'string' || raw[0] !== '=') return raw;
  return `=${rewrite(raw.slice(1), ({ sheet, a, b }) => (sheet == null ? { sheet: sheetName, a, b } : { a, b }))}`;
}

/**
 * Formula cells of a workbook that can't be calculated here and show the value Excel saved instead (they don't
 * update): { count, names: [function names we don't have] }.
 */
export function staleFormulas(book, engine = new Engine(book)) {
  let count = 0;
  const names = new Set();
  book.sheets.forEach((s, si) => {
    for (const k of Object.keys(s.xv || {})) {
      const [r, c] = k.split(',').map(Number);
      const raw = s.data[r]?.[c];
      if (typeof raw !== 'string' || raw[0] !== '=') continue;
      engine.value(si, r, c);
      if (!engine.fromExcel?.has(`${si}:${r}:${c}`)) continue;
      count++;
      for (const m of raw.toUpperCase().matchAll(/([A-Z][A-Z0-9._]*)\s*\(/g)) if (!FUNCS[m[1]] && !FUNCS[m[1].replace(/^_XLFN\.|^_XLWS\./, '')]) names.add(m[1].replace(/^_XLFN\.|^_XLWS\./, ''));
    }
  });
  return { count, names: [...names].slice(0, 8) };
}

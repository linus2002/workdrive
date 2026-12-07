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
  String.raw`(?<num>(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)`,
  String.raw`(?<bool>TRUE|FALSE)(?![\w(])`,
  String.raw`(?<name>[A-Za-z_][\w.]*)`,
  String.raw`(?<op><>|<=|>=|[-+*/^&=<>%(),:;{}])`,
].join('|'), 'iyu');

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

const BIN = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };

export function parse(src) {
  const toks = tokenize(src).filter((t) => t.type !== 'ws');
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
        const name = t.text.toUpperCase();
        next(); // (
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
        return { t: 'fn', name, args };
      }
      case 'name': return { t: 'name', v: t.text.toUpperCase() };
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
        if (t.text === '(') { const e = expr(0); if (next()?.text !== ')') fail(); return e; }
        if (t.text === '-' || t.text === '+') return { t: 'un', op: t.text, a: expr(6) };
        fail();
        break;
      default: fail();
    }
    return null;
  }
  function expr(minPrec) {
    let left = primary();
    for (;;) {
      const t = peek();
      if (!t || t.type !== 'op') break;
      if (t.text === '%') { next(); left = { t: 'pct', a: left }; continue; }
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

function toNum(v0) {
  const v = v0 && typeof v0 === 'object' && v0.rows ? v0.rows[0]?.[0] ?? null : v0; // an array used as a single value: its first item
  if (isErr(v)) throw v;
  if (v == null || v === '') return 0;
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const n = literal(v);
  if (typeof n === 'number') return n;
  const d = parseDateText(v);
  if (d != null && !Number.isNaN(d)) return d;
  throw ERR.value;
}
function toStr(v0) {
  const v = v0 && typeof v0 === 'object' && v0.rows ? v0.rows[0]?.[0] ?? null : v0; // an array used as a single value: its first item
  if (isErr(v)) throw v;
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'number') return numText(v);
  return String(v);
}
/** A number turned into text by a formula (="x"&A1, CONCAT, TEXTJOIN): up to 15 significant digits, as Excel does. */
export function numText(n) {
  if (!Number.isFinite(n)) return '#NUM!';
  if (n === 0) return '0';
  const p = Number(n.toPrecision(15));
  const a = Math.abs(p);
  if (a >= 1e15 || a < 1e-9) {
    const [m, e] = p.toExponential(14).split('e');
    const ex = Number(e);
    return `${m.replace(/\.?0+$/, '')}E${ex < 0 ? '-' : '+'}${String(Math.abs(ex)).padStart(2, '0')}`;
  }
  const s = String(p);
  if (!/e/i.test(s)) return s;
  return p.toFixed(Math.min(100, 15 - Math.floor(Math.log10(a)))).replace(/\.?0+$/, '');
}
/** n rounded to the 15 significant digits Excel keeps (so 0.1 + 0.2 equals 0.3). */
const r15 = (n) => (n === 0 || !Number.isFinite(n) ? n : Number(n.toPrecision(15)));
function toBool(v0) {
  const v = v0 && typeof v0 === 'object' && v0.rows ? v0.rows[0]?.[0] ?? null : v0; // an array used as a single value: its first item
  if (isErr(v)) throw v;
  if (typeof v === 'boolean') return v;
  if (v == null || v === '') return false;
  if (typeof v === 'number') return v !== 0;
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
  if (a !== 0 && (a >= 1e11 || a < 1e-9)) return n.toExponential(5).replace(/\.?0+e/, 'E').replace('e', 'E');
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
/** Recognise typed dates / times: 2026-11-28, 11/28/2026, 28-Nov-2026, Nov 28 2026, 14:30, 2:30 PM. Returns a serial or null. */
export function parseDateText(s) {
  const t = String(s).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(t);
  if (m) return valid(+m[1], +m[2], +m[3]) + timeOf(m[4], m[5], m[6]);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/.exec(t);
  if (m) return valid(year(m[3]), +m[1], +m[2]) + timeOf(m[4], m[5], m[6], m[7]);
  m = /^(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s,]*(\d{2,4})$/.exec(t);
  if (m && MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) >= 0) return valid(year(m[3]), MONTHS.indexOf(m[2].slice(0, 3).toLowerCase()) + 1, +m[1]);
  m = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})$/.exec(t);
  if (m && MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) >= 0) return valid(year(m[3]), MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, +m[2]);
  m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?$/.exec(t);
  if (m) { const v = timeOf(m[1], m[2], m[3], m[4]); return Number.isNaN(v) ? null : v; }
  return null;
  function year(y) { const n = +y; return y.length <= 2 ? (n < 30 ? 2000 + n : 1900 + n) : n; }
  function valid(y, mo, d) {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return NaN;
    const dt = new Date(Date.UTC(y, mo - 1, d));
    return dt.getUTCMonth() === mo - 1 ? dateToSerial(y, mo, d) : NaN;
  }
  function timeOf(h, mi, se, ap) {
    if (h == null) return 0;
    let hh = +h;
    if (ap) { if (hh > 12) return NaN; hh = (hh % 12) + (/p/i.test(ap) ? 12 : 0); }
    if (hh > 23 || +mi > 59 || +(se || 0) > 59) return NaN;
    return (hh * 3600 + +mi * 60 + +(se || 0)) / 86400;
  }
}

/* ---------------- Evaluation ---------------- */

/**
 * Evaluates a workbook's cells on demand, caching results until the workbook changes.
 * book: { sheets: [{ name, data: string[][] , fmt }] }
 */
export class Engine {
  constructor(book) {
    this.book = book;
    this.cache = new Map();
    this.busy = new Set();
    this.depth = 0;
    this.sheetIdx = new Map(book.sheets.map((s, i) => [s.name.toUpperCase(), i]));
  }
  raw(si, r, c) { return this.book.sheets[si]?.data[r]?.[c] ?? ''; }
  /** Cells whose formula can spill (UNIQUE, FILTER, SEQUENCE) on sheet si: [{ r, c }]. */
  anchors(si) {
    this.anchorCache ||= new Map();
    let list = this.anchorCache.get(si);
    if (!list) {
      list = [];
      (this.book.sheets[si]?.data || []).forEach((row, r) => (row || []).forEach((raw, c) => {
        if (typeof raw === 'string' && raw[0] === '=' && SPILL_FN_RE.test(raw)) list.push({ r, c });
      }));
      this.anchorCache.set(si, list);
    }
    return list;
  }
  hasSpills(si) { return this.anchors(si).length > 0; }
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
      if (v && typeof v === 'object' && v.rows) {
        // Dynamic-array functions spill their result into the empty cells below / right (#SPILL! if any is filled);
        // other formulas that produce an array show its first value.
        if (SPILL_FN_RE.test(raw) && (v.rows.length > 1 || (v.rows[0]?.length || 0) > 1)) {
          let blocked = false;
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
      } else if (n.t === 'name') {
        const def = this.book.names?.[n.v];
        if (!def || names.has(n.v)) continue;
        names.add(n.v);
        const a = parsed(String(def.ref).replace(/^=/, ''));
        if (a) nodes.push(a);
      } else if (n.t === 'fn') nodes.push(...n.args);
      else if (n.t === 'un' || n.t === 'pct') nodes.push(n.a);
      else if (n.t === 'bin') nodes.push(n.a, n.b);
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
    // The same range is read by many formulas (5,000 VLOOKUPs into one table): read it once per calculation. Not
    // while one of its cells is still being worked out (a circular reference), whose value isn't final yet.
    const rk = `${s}|${n.r1}|${n.c1}|${n.r2}|${n.c2}`;
    const hit = this.ranges?.get(rk);
    if (hit) return hit;
    const out = this.readRange(n, s);
    let settled = true;
    for (const k of this.busy) {
      const [bs, br, bc] = k.split(':').map(Number);
      if (bs === s && br >= n.r1 && br <= n.r2 && bc >= n.c1 && bc <= n.c2) { settled = false; break; }
    }
    if (settled) {
      for (const row of out.rows) Object.freeze(row); // shared from now on: nothing may change it
      (this.ranges ||= new Map()).set(rk, out);
    }
    return out;
  }
  readRange(n, s) {
    const H = n.r2 - n.r1 + 1; const W = n.c2 - n.c1 + 1;
    const u = this.used(s);
    const whole = H * W <= PAD_LIMIT;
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
      case 'arr': return { rows: n.rows };
      case 'name': {
        if (n.v === 'TRUE' || n.v === 'FALSE') return n.v === 'TRUE';
        // LET's own names come first (innermost LET wins).
        for (let k = (this.scopes?.length || 0) - 1; k >= 0; k--) if (this.scopes[k].has(n.v)) return this.scopes[k].get(n.v);
        // Defined names (Formulas → Name Manager): book.names[UPPER] = { name, ref } — a reference or a formula.
        const def = this.book.names?.[n.v];
        if (!def) return ERR.name;
        const k = `name:${n.v}`;
        if (this.busy.has(k)) return ERR.circ;
        const ast = parseFormula(String(def.ref).replace(/^=/, ''));
        if (!ast) return ERR.name;
        this.busy.add(k);
        try { return this.eval(ast, si); } finally { this.busy.delete(k); }
      }
      // Operators work element by element on ranges and arrays (=SUM(A1:A3*2), =SUMPRODUCT((A1:A3>1)*B1:B3)).
      case 'un': return lift1(this.eval(n.a, si), (v) => { const x = toNum(v); return n.op === '-' ? -x : x; });
      case 'pct': return lift1(this.eval(n.a, si), (v) => toNum(v) / 100);
      case 'bin': return lift2(this.eval(n.a, si), this.eval(n.b, si), (a, b) => binop(n.op, a, b));
      case 'fn': {
        const f = FUNCS[n.name] || FUNCS[stripXlfn(n.name)];
        if (!f) return ERR.name;
        if (f.lazy) return f.fn(n.args, (x) => this.eval(x, si), this, si);
        const args = n.args.map((a) => this.eval(a, si));
        return f.fn(...args);
      }
      default: return ERR.value;
    }
  }
}

Engine.filterHook = null;
/** Let SUBTOTAL know which rows a sheet's AutoFilter hides: fn(engine, si) → iterable of row indexes. */
export const setFilterHook = (fn) => { Engine.filterHook = fn; };

const scalar = (v) => (v && typeof v === 'object' && v.rows ? v.rows[0]?.[0] ?? null : v);
const isArr = (v) => !!(v && typeof v === 'object' && v.rows);
/** Formulas using these functions spill their array result over the cells below / right. */
const SPILL_FN_RE = /\b(UNIQUE|FILTER|SEQUENCE|SORT|TRANSPOSE)\s*\(/i;
/** An array's real size (a whole-column range is read only as far as the used area, but is 1,048,576 rows). */
const dims = (a) => (isArr(a) ? { h: a.h ?? a.rows.length, w: a.w ?? (a.rows[0]?.length || 0) } : { h: 1, w: 1 });
/** Blank cells of a range past the part that was read (they count for COUNTBLANK, COUNTIF(…, "")…). */
const virtualBlanks = (a) => { if (!isArr(a)) return 0; const { h, w } = dims(a); let n = 0; for (const row of a.rows) n += row.length; return Math.max(0, h * w - n); };
/** Item (i, j) of an array, null for a blank past the part that was read, undefined outside it. */
const itemAt = (a, i, j) => {
  if (!isArr(a)) return i === 0 && j === 0 ? a : undefined;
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

function binop(op, a, b) {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  switch (op) {
    case '+': return toNum(a) + toNum(b);
    case '-': return toNum(a) - toNum(b);
    case '*': return toNum(a) * toNum(b);
    case '/': { const d = toNum(b); if (d === 0) return ERR.div0; return toNum(a) / d; }
    case '^': return toNum(a) ** toNum(b);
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
  const pick = (v, d, i, j) => itemAt(v, d.h === 1 ? 0 : i, d.w === 1 ? 0 : j);
  const rows = [];
  for (let i = 0; i < R; i++) {
    const row = [];
    for (let j = 0; j < C; j++) {
      const x = pick(a, da, i, j); const y = pick(b, db, i, j);
      row.push(x === undefined || y === undefined ? ERR.na : safe(() => f(x, y)));
    }
    rows.push(row);
  }
  return R === H && C === W ? { rows } : { rows, h: H, w: W };
}

function compare(a, b, op) {
  const norm = (v) => (v == null ? '' : v);
  let x = norm(a);
  let y = norm(b);
  if (x === '' && typeof y === 'number') x = 0;
  if (y === '' && typeof x === 'number') y = 0;
  let c;
  if (typeof x === typeof y) {
    if (typeof x === 'string') { const p = x.toLowerCase(); const q = y.toLowerCase(); c = p < q ? -1 : p > q ? 1 : 0; } else if (typeof x === 'number') { const p = r15(x); const q = r15(y); c = p < q ? -1 : p > q ? 1 : 0; } else c = x < y ? -1 : x > y ? 1 : 0;
  } else {
    const rank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2); // numbers < text < booleans
    c = rank(x) - rank(y);
  }
  return { '=': c === 0, '<>': c !== 0, '<': c < 0, '>': c > 0, '<=': c <= 0, '>=': c >= 0 }[op];
}

/* ---------------- Functions ---------------- */

/** All values of the arguments, flattened (ranges row by row). */
function flat(args) {
  const out = [];
  for (const a of args) {
    if (a && typeof a === 'object' && a.rows) for (const row of a.rows) for (const v of row) out.push({ v, fromRange: true });
    else out.push({ v: a, fromRange: false });
  }
  return out;
}
/** Numbers for SUM-like functions: text and booleans inside ranges are skipped; typed arguments are converted. */
function nums(args) {
  const out = [];
  for (const { v, fromRange } of flat(args)) {
    if (isErr(v)) throw v;
    if (fromRange) { if (typeof v === 'number') out.push(v); } else if (v !== null) out.push(toNum(v));
  }
  return out;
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
    const t = matcher(crit);
    let count = 0;
    const rows = g.map((row) => row.map((v) => { const ok = !!t(v); if (ok) count++; return ok; }));
    m = { rows, count, blank: !!t(null) };
    if (byCrit.size > 200) byCrit.clear();
    byCrit.set(key, m);
  }
  return m;
}
/** Does cell (i, j) meet the mask's criterion? Cells past the part that was read are blank. */
const meets = (m, i, j) => { const v = m.rows[i]?.[j]; return v === undefined ? m.blank : v; };

/** COUNTIF-style criteria: 5, ">5", "<>x", "a*", "=". */
/** A criteria test as COUNTIF uses it: 5, ">5", "<>x", "a*", "=" (also used by Advanced Filter and validation). */
export function matcher(crit) {
  if (isErr(crit)) throw crit;
  if (typeof crit === 'number' || typeof crit === 'boolean') return (v) => v === crit || (typeof v === 'string' && literal(v) === crit);
  const s = String(crit ?? '');
  const m = /^(<=|>=|<>|<|>|=)?(.*)$/s.exec(s);
  const op = m[1] || '=';
  const rhs = m[2];
  let num = literal(rhs);
  if (typeof num !== 'number' && rhs.trim() !== '') { const d = parseDateText(rhs); if (d != null && !Number.isNaN(d)) num = d; } // ">=1/1/2024"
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
    return op === '=' ? (v) => re.test(toStr(v ?? '')) : (v) => !re.test(toStr(v ?? ''));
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
function percentile(list, p) {
  const n = [...list].sort((x, y) => x - y);
  if (!n.length || p < 0 || p > 1) return ERR.num;
  const pos = p * (n.length - 1); const lo = Math.floor(pos);
  return lo + 1 < n.length ? n[lo] + (pos - lo) * (n[lo + 1] - n[lo]) : n[lo];
}
/** Day of the week of a serial, 0 = Sunday (Excel's calendar: serial 1 was a Sunday). */
const dowOf = (d) => (((Math.floor(d) + 6) % 7) + 7) % 7;
const checkSerial = (d) => { if (d < 0 || d > MAX_SERIAL) throw ERR.num; return d; };
/** Text that's a date or a time (DATEVALUE / TIMEVALUE), as a serial. */
const dateText = (v) => { const t = toStr(scalar(v)); const d = parseDateText(t); if (d == null || Number.isNaN(d)) throw ERR.value; return d; };
/** XLOOKUP / XMATCH: the index of `needle` in `list` (-1 if none) with Excel's match and search modes. */
function xIndex(needle, list, mode, search) {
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
    const test = typeof needle === 'string' && /[*?]/.test(needle) ? matcher(needle) : (v) => compare(v, needle, '=');
    return list.findIndex((v) => v !== null && test(v));
  }
  let best = -1;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (v === null || typeof v !== typeof needle) continue;
    if (mode === 1 ? compare(v, needle, '<=') : compare(v, needle, '>=')) best = i; else if (mode === 1) break;
  }
  return best;
}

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
function ifsNums(target, a) {
  const s = grid(target);
  const masks = []; for (let i = 0; i < a.length; i += 2) masks.push(maskOf(grid(a[i]), a[i + 1]));
  const out = [];
  s.forEach((row, i) => row.forEach((x, j) => { if (typeof x === 'number' && masks.every((m) => meets(m, i, j))) out.push(x); }));
  return out;
}

const fns = {
  SUM: (...a) => nums(a).reduce((s, x) => s + x, 0),
  PRODUCT: (...a) => nums(a).reduce((s, x) => s * x, 1),
  AVERAGE: (...a) => { const n = nums(a); if (!n.length) return ERR.div0; return n.reduce((s, x) => s + x, 0) / n.length; },
  MIN: (...a) => { const n = nums(a); return n.length ? minOf(n) : 0; },
  MAX: (...a) => { const n = nums(a); return n.length ? maxOf(n) : 0; },
  MEDIAN: (...a) => { const n = nums(a).sort((x, y) => x - y); if (!n.length) return ERR.num; const h = n.length >> 1; return n.length % 2 ? n[h] : (n[h - 1] + n[h]) / 2; },
  COUNT: (...a) => flat(a).filter(({ v, fromRange }) => typeof v === 'number' || (!fromRange && typeof literal(v) === 'number')).length,
  // COUNTA counts a formula that returns "" (it isn't empty); COUNTBLANK counts it as blank — both as in Excel.
  COUNTA: (...a) => flat(a).filter(({ v }) => v !== null && v !== undefined).length,
  COUNTBLANK: (...a) => flat(a).filter(({ v }) => v === null || v === '').length + a.reduce((n, x) => n + virtualBlanks(x), 0),
  COUNTIF: (range, crit) => {
    const m = maskOf(grid(range), crit);
    return m.count + (m.blank ? virtualBlanks(range) : 0);
  },
  SUMIF: (range, crit, sumRange) => {
    const g = grid(range); const m = maskOf(g, crit); const s = sumRange ? grid(sumRange) : g;
    let total = 0;
    m.rows.forEach((row, i) => row.forEach((ok, j) => { if (ok) { const x = s[i]?.[j]; if (typeof x === 'number') total += x; } }));
    return total;
  },
  AVERAGEIF: (range, crit, avgRange) => {
    const t = matcher(crit); const g = grid(range); const s = avgRange ? grid(avgRange) : g;
    const vals = [];
    g.forEach((row, i) => row.forEach((v, j) => { if (t(v)) { const x = s[i]?.[j]; if (typeof x === 'number') vals.push(x); } }));
    return vals.length ? vals.reduce((p, x) => p + x, 0) / vals.length : ERR.div0;
  },
  COUNTIFS: (...a) => {
    if (!a.length || a.length % 2) return ERR.value;
    const pairs = []; for (let i = 0; i < a.length; i += 2) pairs.push([a[i], maskOf(grid(a[i]), a[i + 1])]);
    const d0 = dims(pairs[0][0]);
    if (pairs.some(([g]) => { const d = dims(g); return d.h !== d0.h || d.w !== d0.w; })) return ERR.value; // ranges of different sizes
    const R = Math.max(...pairs.map(([g]) => grid(g).length)); const C = d0.w;
    let n = 0;
    for (let i = 0; i < R; i++) for (let j = 0; j < C; j++) if (pairs.every(([, m]) => meets(m, i, j))) n++;
    if (pairs.every(([, m]) => m.blank)) n += Math.max(0, (d0.h - R) * C);
    return n;
  },
  SUMIFS: (sumRange, ...a) => {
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
    gs[0].forEach((row, i) => row.forEach((_, j) => { total += gs.reduce((p, g) => p * (typeof g[i]?.[j] === 'number' ? g[i][j] : 0), 1); }));
    return total;
  },
  ROUND: (n, d) => round(toNum(n), toNum(d ?? 0)),
  ROUNDUP: (n, d) => roundBy(toNum(n), toNum(d ?? 0), Math.ceil),
  ROUNDDOWN: (n, d) => roundBy(toNum(n), toNum(d ?? 0), Math.trunc),
  MROUND: (n, m) => { const x = toNum(n); const k = toNum(m); if (k === 0) return 0; if (x * k < 0) return ERR.num; return roundBy(x / k, 0, Math.round) * k; },
  QUOTIENT: (a, b) => { const d = toNum(b); if (d === 0) return ERR.div0; return Math.trunc(toNum(a) / d); },
  FACT: (n) => { const x = Math.trunc(toNum(n)); if (x < 0 || x > 170) return ERR.num; let f = 1; for (let i = 2; i <= x; i++) f *= i; return f; },
  SUMSQ: (...a) => nums(a).reduce((s, x) => s + x * x, 0),
  ISEVEN: (v) => Math.trunc(toNum(scalar(v))) % 2 === 0,
  ISODD: (v) => Math.abs(Math.trunc(toNum(scalar(v))) % 2) === 1,
  INT: (n) => Math.floor(toNum(n)),
  TRUNC: (n, d) => { const f = 10 ** toNum(d ?? 0); return Math.trunc(toNum(n) * f) / f; },
  ABS: (n) => Math.abs(toNum(n)),
  SQRT: (n) => { const x = toNum(n); return x < 0 ? ERR.num : Math.sqrt(x); },
  POWER: (a, b) => toNum(a) ** toNum(b),
  EXP: (n) => Math.exp(toNum(n)),
  LN: (n) => { const x = toNum(n); return x <= 0 ? ERR.num : Math.log(x); },
  LOG10: (n) => { const x = toNum(n); return x <= 0 ? ERR.num : Math.log10(x); },
  LOG: (n, b) => { const x = toNum(n); const base = b == null ? 10 : toNum(b); return x <= 0 || base <= 0 ? ERR.num : Math.log(x) / Math.log(base); },
  MOD: (a, b) => { const d = toNum(b); if (d === 0) return ERR.div0; const x = toNum(a); return x - d * Math.floor(x / d); },
  CEILING: (n, s) => { const st = toNum(s ?? 1); return st === 0 ? 0 : Math.ceil(toNum(n) / st) * st; },
  FLOOR: (n, s) => { const st = toNum(s ?? 1); return st === 0 ? ERR.div0 : Math.floor(toNum(n) / st) * st; },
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
  PERCENTILE: (r, k) => percentile(nums([r]), toNum(k)),
  'PERCENTILE.INC': (r, k) => percentile(nums([r]), toNum(k)),
  QUARTILE: (r, q) => { const k = Math.trunc(toNum(q)); return k < 0 || k > 4 ? ERR.num : percentile(nums([r]), k / 4); },
  'QUARTILE.INC': (r, q) => { const k = Math.trunc(toNum(q)); return k < 0 || k > 4 ? ERR.num : percentile(nums([r]), k / 4); },
  MODE: (...a) => {
    const counts = new Map(); let best = null; let most = 1;
    for (const x of nums(a)) { const n = (counts.get(x) || 0) + 1; counts.set(x, n); if (n > most) { most = n; best = x; } }
    return best === null ? ERR.na : best;
  },
  'MODE.SNGL': (...a) => fns.MODE(...a),
  LARGE: (r, k) => { const n = nums([r]).sort((x, y) => y - x); const i = toNum(k) - 1; return n[i] ?? ERR.num; },
  SMALL: (r, k) => { const n = nums([r]).sort((x, y) => x - y); const i = toNum(k) - 1; return n[i] ?? ERR.num; },
  RANK: (v, r, order) => { const x = toNum(v); const n = nums([r]); const desc = !order || toNum(order) === 0; const i = n.sort((p, q) => (desc ? q - p : p - q)).indexOf(x); return i < 0 ? ERR.na : i + 1; },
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
  TRIM: (s) => toStr(scalar(s)).trim().replace(/ {2,}/g, ' '),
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
  FIND: (needle, hay, start) => { const i = toStr(hay).indexOf(toStr(needle), (start == null ? 1 : toNum(start)) - 1); return i < 0 ? ERR.value : i + 1; },
  SEARCH: (needle, hay, start) => { const i = toStr(hay).toLowerCase().indexOf(toStr(needle).toLowerCase(), (start == null ? 1 : toNum(start)) - 1); return i < 0 ? ERR.value : i + 1; },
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
    const g = grid(table); const k = Math.trunc(toNum(col)) - 1;
    if (k < 0) return ERR.value;
    if (k >= (g[0]?.length || 0)) return ERR.ref;
    const i = lookupIndex(scalar(needle), g.map((r) => r[0]), approx == null || toBool(approx) ? 1 : 0);
    return i < 0 ? ERR.na : g[i][k];
  },
  HLOOKUP: (needle, table, row, approx) => {
    const g = grid(table); const k = Math.trunc(toNum(row)) - 1;
    if (k < 0 || k >= g.length) return ERR.ref;
    const i = lookupIndex(scalar(needle), g[0], approx == null || toBool(approx) ? 1 : 0);
    return i < 0 ? ERR.na : g[k][i];
  },
  MATCH: (needle, range, mode) => {
    const g = grid(range); const list = g.length === 1 ? g[0] : g.map((r) => r[0]);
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
    const g = grid(look); const vertical = g.length > 1 || (g[0]?.length || 0) === 1;
    const list = vertical ? g.map((r) => r[0]) : g[0];
    const mode = mm == null ? 0 : Math.trunc(toNum(scalar(mm))); const search = sm == null ? 1 : Math.trunc(toNum(scalar(sm)));
    if (![0, -1, 1, 2].includes(mode) || ![1, -1, 2, -2].includes(search)) return ERR.value;
    const n = scalar(needle);
    if (isErr(n)) return n;
    const i = xIndex(n, list, mode, search);
    if (i < 0) return notFound == null ? ERR.na : notFound;
    const rg = grid(ret);
    if (vertical) { const row = rg[i]; if (!row) return ERR.ref; return row.length === 1 ? row[0] : { rows: [row] }; }
    const col = rg.map((row) => row[i]);
    if (col.some((x) => x === undefined)) return ERR.ref;
    return col.length === 1 ? col[0] : { rows: col.map((x) => [x]) };
  },
  XMATCH: (needle, look, mm, sm) => {
    const g = grid(look); const list = g.length === 1 ? g[0] : g.map((r) => r[0]);
    const mode = mm == null ? 0 : Math.trunc(toNum(scalar(mm))); const search = sm == null ? 1 : Math.trunc(toNum(scalar(sm)));
    if (![0, -1, 1, 2].includes(mode) || ![1, -1, 2, -2].includes(search)) return ERR.value;
    const i = xIndex(scalar(needle), list, mode, search);
    return i < 0 ? ERR.na : i + 1;
  },
  CHOOSE: (k, ...a) => a[toNum(k) - 1] ?? ERR.value,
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
    const n = nums([r]).sort((p, q) => (desc ? q - p : p - q));
    const first = n.indexOf(x); if (first < 0) return ERR.na;
    const count = n.filter((y) => y === x).length;
    return first + 1 + (count - 1) / 2;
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
  DOLLAR: (n, dec) => {
    const d = dec == null ? 2 : Math.trunc(toNum(dec)); const x = round(toNum(n), d);
    const [i, f] = Math.abs(x).toFixed(Math.max(0, d)).split('.');
    const body = `$${i.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}${f ? `.${f}` : ''}`;
    return x < 0 ? `(${body})` : body;
  },
  'CEILING.MATH': (n, sig, mode) => {
    const x = toNum(n); const s = Math.abs(sig == null ? 1 : toNum(sig)); if (s === 0) return 0;
    const away = mode != null && toNum(mode) !== 0;
    return x < 0 && away ? -Math.ceil(-x / s) * s : Math.ceil(x / s) * s;
  },
  'FLOOR.MATH': (n, sig, mode) => {
    const x = toNum(n); const s = Math.abs(sig == null ? 1 : toNum(sig)); if (s === 0) return 0;
    const toward = mode != null && toNum(mode) !== 0;
    return x < 0 && toward ? -Math.floor(-x / s) * s : Math.floor(x / s) * s;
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
};

/** The reference a text names ("B3", "Sheet2!A1:B4", a defined name) as a parse node, or null. */
function refFromText(t) {
  const ast = String(t).trim() ? parsed(String(t).trim()) : null;
  return ast && ['ref', 'range', 'name'].includes(ast.t) ? ast : null;
}
/** OFFSET's arguments → the reference node it points to (or an error). */
function offsetRef(args, ev, eng, si) {
  let base = args[0];
  if (base?.t === 'fn' && base.name === 'INDIRECT') base = refFromText(toStr(scalar(ev(base.args[0]))));
  else if (base?.t === 'fn' && base.name === 'OFFSET') base = offsetRef(base.args, ev, eng, si);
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
  // INDIRECT("B3"), INDIRECT("Sheet2!A1:B4"), INDIRECT(name): the reference a text names (A1 style).
  INDIRECT: (args, ev, eng, si) => {
    const ast = refFromText(toStr(scalar(ev(args[0]))));
    return ast ? eng.eval(ast, si) : ERR.ref;
  },
  // OFFSET(reference, rows, cols, [height], [width]): a reference moved from a starting cell / range.
  OFFSET: (args, ev, eng, si) => {
    const g = offsetRef(args, ev, eng, si);
    return isErr(g) ? g : eng.eval(g, si);
  },
  ROW: (args, ev, eng) => (args[0] ? args[0].r ?? args[0].r1 : eng.cur?.r ?? 0) + 1,
  COLUMN: (args, ev, eng) => (args[0] ? args[0].c ?? args[0].c1 : eng.cur?.c ?? 0) + 1,
};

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
export const FUNCS = {
  ...Object.fromEntries(Object.entries(fns).map(([k, fn]) => [k, { fn: (...a) => { try { return fn(...a); } catch (e) { passDeep(e); if (isErr(e)) return e; return ERR.value; } } }])),
  ...Object.fromEntries(Object.entries(lazy).map(([k, fn]) => [k, { lazy: true, fn: (...a) => { try { return fn(...a); } catch (e) { passDeep(e); if (isErr(e)) return e; return ERR.value; } } }])),
};

/** Function names grouped like Excel's Formulas tab (also used for autocomplete hints). */
export const FUNCTION_GROUPS = {
  'Math & Trig': ['SUBTOTAL', 'SUM', 'SUMIF', 'SUMIFS', 'SUMPRODUCT', 'PRODUCT', 'ROUND', 'ROUNDUP', 'ROUNDDOWN', 'INT', 'TRUNC', 'ABS', 'SQRT', 'POWER', 'MOD', 'CEILING', 'FLOOR', 'EXP', 'LN', 'LOG', 'LOG10', 'PI', 'RAND', 'RANDBETWEEN', 'SIGN', 'MROUND', 'QUOTIENT', 'FACT', 'SUMSQ'],
  Statistical: ['AVERAGE', 'AVERAGEIF', 'AVERAGEIFS', 'MAXIFS', 'MINIFS', 'COUNT', 'COUNTA', 'COUNTBLANK', 'COUNTIF', 'COUNTIFS', 'MAX', 'MIN', 'MEDIAN', 'MODE', 'STDEV', 'STDEV.S', 'STDEV.P', 'STDEVP', 'VAR', 'VAR.S', 'VAR.P', 'VARP', 'PERCENTILE', 'PERCENTILE.INC', 'QUARTILE', 'QUARTILE.INC', 'LARGE', 'SMALL', 'RANK'],
  Logical: ['IF', 'IFS', 'IFERROR', 'IFNA', 'SWITCH', 'AND', 'OR', 'XOR', 'NOT', 'TRUE', 'FALSE'],
  Text: ['CONCAT', 'CONCATENATE', 'TEXTJOIN', 'LEFT', 'RIGHT', 'MID', 'LEN', 'UPPER', 'LOWER', 'PROPER', 'TRIM', 'SUBSTITUTE', 'REPLACE', 'FIND', 'SEARCH', 'REPT', 'TEXT', 'VALUE', 'EXACT', 'CHAR', 'CODE', 'CLEAN'],
  'Date & Time': ['TODAY', 'NOW', 'DATE', 'TIME', 'YEAR', 'MONTH', 'DAY', 'HOUR', 'MINUTE', 'SECOND', 'WEEKDAY', 'WEEKNUM', 'ISOWEEKNUM', 'EDATE', 'EOMONTH', 'DAYS', 'DATEDIF', 'DATEVALUE', 'TIMEVALUE', 'YEARFRAC', 'NETWORKDAYS', 'WORKDAY'],
  'Lookup & Reference': ['VLOOKUP', 'HLOOKUP', 'XLOOKUP', 'LOOKUP', 'INDEX', 'MATCH', 'CHOOSE', 'INDIRECT', 'OFFSET', 'XMATCH', 'ROWS', 'COLUMNS', 'ADDRESS', 'HYPERLINK', 'TRANSPOSE', 'SORT', 'UNIQUE', 'FILTER', 'SEQUENCE'],
  Information: ['ISBLANK', 'ISNUMBER', 'ISTEXT', 'ISNONTEXT', 'ISLOGICAL', 'ISERROR', 'ISERR', 'ISNA', 'ISEVEN', 'ISODD', 'N', 'NA'],
  Financial: ['FV', 'IPMT', 'IRR', 'NPER', 'NPV', 'PMT', 'PPMT', 'PV', 'RATE', 'SLN'],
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
  const re = /"([^"]*)"|\\(.)|(\[h+\]|\[m+\]|\[s+\])|(AM\/PM|am\/pm|A\/P|a\/p)|(y+|m+|d+|h+|s+)|(\.0+)|(.)/gy;
  let m;
  while ((m = re.exec(code))) {
    if (m[1] !== undefined) toks.push({ lit: m[1] });
    else if (m[2] !== undefined) toks.push({ lit: m[2] });
    else if (m[3]) toks.push({ el: m[3].slice(1, -1).toLowerCase() });
    else if (m[4]) toks.push({ ampm: m[4] });
    else if (m[5]) toks.push({ t: m[5].toLowerCase() });
    else if (m[6]) toks.push({ frac: m[6].length - 1 });
    else toks.push({ lit: m[7] === '_' || m[7] === '*' ? '' : m[7] });
    if (m[7] === '_' || m[7] === '*') re.lastIndex += 1; // _x / *x: spacing in Excel, nothing here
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
function formatNumber(v, code, signed) {
  const lits = (t) => t.replace(/"([^"]*)"|\\(.)|[_*](.)/g, (_, q, e) => q ?? e ?? '');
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
  if (typeof v === 'string') { const n = literal(v); const d = typeof n === 'number' ? n : parseDateText(v); if (d == null || Number.isNaN(d)) { const t = sections(f)[3]; return t ? t.replace(/@/g, v).replace(/"/g, '') : v; } v = d; }
  if (typeof v === 'boolean' || v == null) return toStr(v ?? '');
  if (typeof v !== 'number') return toStr(v);
  const secs = sections(f);
  let code = secs[0]; let signed = true;
  if (secs.length > 1 && v < 0) { code = secs[1]; signed = false; } else if (secs.length > 2 && v === 0) code = secs[2];
  code = code.replace(/\[(?![hms]+\])[^\]]*\]/gi, ''); // colours and conditions: [Red], [>=100]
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
function rewrite(src, map) {
  return tokenize(src).map((t) => {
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
    if (!res) return '#REF!';
    const cell = (p) => `${p.ac ? '$' : ''}${colName(p.c)}${p.ar ? '$' : ''}${p.r + 1}`;
    const pre = res.sheet !== undefined ? (res.sheet ? `${quoteSheet(res.sheet)}!` : '') : prefix;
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
export function adjustFormula(raw, { formulaSheet, sheetName, axis, at, count }) {
  if (typeof raw !== 'string' || raw[0] !== '=') return raw;
  const k = axis === 'row' ? 'r' : 'c';
  const limit = axis === 'row' ? MAX_ROWS : MAX_COLS;
  return `=${rewrite(raw.slice(1), ({ sheet, kind, a, b }) => {
    if ((sheet ?? formulaSheet).toUpperCase() !== sheetName.toUpperCase()) return { a, b };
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

/** References to a renamed sheet follow the new name. */
export function renameSheetInFormula(raw, oldName, newName) {
  if (typeof raw !== 'string' || raw[0] !== '=') return raw;
  return `=${rewrite(raw.slice(1), ({ sheet, a, b }) => (sheet && sheet.toUpperCase() === oldName.toUpperCase() ? { sheet: newName, a, b } : { a, b }))}`;
}

/** References to a deleted sheet become #REF!, as in Excel. */
export function deleteSheetInFormula(raw, name) {
  if (typeof raw !== 'string' || raw[0] !== '=') return raw;
  return `=${rewrite(raw.slice(1), ({ sheet, a, b }) => (sheet && sheet.toUpperCase() === name.toUpperCase() ? null : { a, b }))}`;
}

/** Functions newer than Excel 2007, which .xlsx files store with an _xlfn. prefix (FILTER / SORT also _xlws.). */
const XLFN = new Set(['AGGREGATE', 'ARABIC', 'BASE', 'BITAND', 'BITLSHIFT', 'BITOR', 'BITRSHIFT', 'BITXOR', 'CEILING.MATH', 'CEILING.PRECISE', 'CONCAT', 'COT', 'COTH', 'CSC', 'CSCH', 'DAYS', 'DECIMAL', 'FLOOR.MATH', 'FLOOR.PRECISE', 'FORECAST.LINEAR', 'FORMULATEXT', 'IFNA', 'IFS', 'IMAGE', 'ISFORMULA', 'ISOWEEKNUM', 'LAMBDA', 'LET', 'MAXIFS', 'MINIFS', 'MODE.MULT', 'MODE.SNGL', 'NUMBERVALUE', 'PERCENTILE.EXC', 'PERCENTILE.INC', 'QUARTILE.EXC', 'QUARTILE.INC', 'RANDARRAY', 'RANK.AVG', 'RANK.EQ', 'SEQUENCE', 'SHEET', 'SHEETS', 'SORTBY', 'STDEV.P', 'STDEV.S', 'SWITCH', 'TEXTAFTER', 'TEXTBEFORE', 'TEXTJOIN', 'TEXTSPLIT', 'UNICHAR', 'UNICODE', 'UNIQUE', 'VAR.P', 'VAR.S', 'VSTACK', 'HSTACK', 'XLOOKUP', 'XMATCH', 'XOR', 'TOCOL', 'TOROW', 'TAKE', 'DROP', 'CHOOSECOLS', 'CHOOSEROWS', 'EXPAND', 'WRAPROWS', 'WRAPCOLS']);
const XLWS = new Set(['FILTER', 'SORT']);
/** A formula (without "=") as an .xlsx file stores it: newer functions get Excel's _xlfn. prefix. */
export function toFileFormula(src) {
  return tokenize(src).map((t) => {
    if (t.type !== 'fn') return t.text;
    const name = stripXlfn(t.text).toUpperCase();
    if (XLWS.has(name)) return `_xlfn._xlws.${name}`;
    return XLFN.has(name) ? `_xlfn.${name}` : t.text;
  }).join('');
}
/** A formula (without "=") read from an .xlsx file: the _xlfn. / _xlws. prefixes dropped. */
export function fromFileFormula(src) {
  if (!/_xl(fn|ws)\./i.test(src)) return src;
  return tokenize(src).map((t) => (t.type === 'fn' || t.type === 'name' ? stripXlfn(t.text) : t.text)).join('');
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

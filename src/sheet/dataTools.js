// Data tab logic (no React): importing delimited text and JSON, Flash Fill, data validation, Advanced Filter,
// Consolidate, Goal Seek and Forecast Sheet.
import { Engine, matcher, isErr, literal, parseDateText, minOf, maxOf, toBoolean } from './formula';
import { t } from '../i18n/core.js';

/* ---------------- Get Data ---------------- */

/** Split delimited text (quotes may hold delimiters and newlines). `delim` is a character or 'auto'. */
export function parseDelimited(text, delim = 'auto') {
  const src = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'); // drop a byte-order mark
  const d = delim === 'auto' ? guessDelimiter(src) : delim;
  const rows = [[]];
  let cur = ''; let q = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (q) {
      if (ch === '"' && src[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch;
      continue;
    }
    if (ch === '"' && cur === '') q = true;
    else if (ch === d) { rows[rows.length - 1].push(cur); cur = ''; } else if (ch === '\n') { rows[rows.length - 1].push(cur); rows.push([]); cur = ''; } else cur += ch;
  }
  rows[rows.length - 1].push(cur);
  while (rows.length && rows[rows.length - 1].every((x) => x === '')) rows.pop();
  return { rows, delimiter: d };
}
export function guessDelimiter(text) {
  // Quoted values may hold delimiters and line breaks; leave them out of the count.
  const lines = text.replace(/"(?:[^"]|"")*"/g, '""').split('\n').slice(0, 20).filter(Boolean);
  let best = ','; let bestScore = -1;
  for (const d of [',', '\t', ';', '|']) {
    const counts = lines.map((l) => l.split(d).length - 1);
    const min = Math.min(...counts);
    const score = min > 0 ? min * 10 - (Math.max(...counts) - min) : 0;
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}
/** Rows from JSON: an array of objects (headers from the keys), an array of arrays, or an object holding one. */
export function rowsFromJson(value) {
  let v = value;
  if (v && !Array.isArray(v) && typeof v === 'object') v = Object.values(v).find(Array.isArray) || [v];
  if (!Array.isArray(v)) return [[String(v)]];
  if (v.every((x) => Array.isArray(x))) return v.map((r) => r.map(cellText));
  const keys = [];
  for (const o of v) if (o && typeof o === 'object') for (const k of Object.keys(o)) if (!keys.includes(k)) keys.push(k);
  if (!keys.length) return v.map((x) => [cellText(x)]);
  return [keys, ...v.map((o) => keys.map((k) => cellText(o?.[k])))];
}
const cellText = (x) => (x == null ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x));

/* ---------------- Flash Fill ---------------- */

const DELIMS = /([\s,;:\-_./@|()]+)/;
const tokensOf = (s) => String(s).split(DELIMS).filter((t, i) => i % 2 === 0 && t !== '');
const caseOf = (out, tok) => (out === tok ? 'same' : out === tok.toUpperCase() ? 'upper' : out === tok.toLowerCase() ? 'lower'
  : out === tok.charAt(0).toUpperCase() + tok.slice(1).toLowerCase() ? 'proper' : null);
const applyCase = (s, k) => (k === 'upper' ? s.toUpperCase() : k === 'lower' ? s.toLowerCase() : k === 'proper' ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : s);

/**
 * Learn a Flash Fill program from one example: output = a sequence of pieces, each a token of a source cell (by
 * position from the start or the end, with a case change), a token's first letter, or literal text. Returns all
 * programs that explain the example (best first).
 */
function programsFor(sources, out, limit = 60) {
  const toks = sources.map(tokensOf);
  const results = [];
  const walk = (pos, prog) => {
    if (results.length >= limit) return;
    if (pos === out.length) { results.push(prog); return; }
    const rest = out.slice(pos);
    let matched = false;
    toks.forEach((list, si) => list.forEach((tok, ti) => {
      for (const len of tok.length > 1 ? [tok.length, 1] : [1]) {
        const piece = rest.slice(0, len);
        const k = caseOf(piece, tok.slice(0, len));
        if (!k || !piece) continue;
        matched = true;
        const common = { src: si, initial: len === 1 && tok.length > 1, case: k };
        walk(pos + len, [...prog, { ...common, idx: ti }]);
        walk(pos + len, [...prog, { ...common, idx: ti - list.length }]); // counted from the end
      }
    }));
    // Literal: separators and anything that isn't from a source.
    const m = /^[^A-Za-z0-9]+/.exec(rest);
    if (m) walk(pos + m[0].length, [...prog, { lit: m[0] }]);
    else if (!matched) walk(pos + 1, [...prog, { lit: rest[0] }]);
  };
  walk(0, []);
  // Prefer fewer pieces and fewer literals.
  return results.sort((a, b) => a.length - b.length || a.filter((p) => p.lit).length - b.filter((p) => p.lit).length);
}
function runProgram(prog, sources) {
  let out = '';
  for (const p of prog) {
    if (p.lit != null) { out += p.lit; continue; }
    const list = tokensOf(sources[p.src] ?? '');
    const tok = list[p.idx < 0 ? list.length + p.idx : p.idx];
    if (tok == null) return null;
    out += applyCase(p.initial ? tok[0] : tok, p.case);
  }
  return out;
}
/**
 * Flash Fill: from examples [{ sources: [text…], out }] find a program consistent with all of them and apply it to
 * each `targets` sources list. Returns the filled values (null where it can't), or null if no pattern fits.
 */
export function flashFill(examples, targets) {
  if (!examples.length) return null;
  const candidates = programsFor(examples[0].sources, examples[0].out);
  const prog = candidates.find((p) => examples.every((ex) => runProgram(p, ex.sources) === ex.out));
  if (!prog) return null;
  return targets.map((src) => runProgram(prog, src));
}

/* ---------------- Data Validation ---------------- */

export const VALIDATION_TYPES = { any: 'Any value', whole: 'Whole number', decimal: 'Decimal', list: 'List', date: 'Date', time: 'Time', textLength: 'Text length', custom: 'Custom' };
export const VALIDATION_OPS = { between: 'between', notBetween: 'not between', '=': 'equal to', '<>': 'not equal to', '>': 'greater than', '<': 'less than', '>=': 'greater than or equal to', '<=': 'less than or equal to' };

/** How many items a list rule offers at most (the dropdown shows them in a scrolling list). */
export const LIST_MAX = 100000;
/** The areas a rule covers: its range and any more (an Excel rule can cover A1:A9 C1:C9). */
export const ruleAreas = (rule) => [rule.range, ...(rule.more || [])].filter(Boolean);
const inArea = (g, r, c) => r >= g.r1 && r <= g.r2 && c >= g.c1 && c <= g.c2;
/** The top-left cell of a rule: its formulas are written for it and move with each cell (relative references). */
const originOf = (rule) => ({ r: rule.range?.r1 ?? 0, c: rule.range?.c1 ?? 0 });

/**
 * The items of a List rule: typed "a, b, c", or a source worked out like a formula — a range on any sheet
 * (=$A$1:$A$500, =Lists!A:A), a defined name, INDIRECT / OFFSET… Blanks, errors and repeats are left out.
 * `at` ({ r, c }): the cell the list is for (relative references in the source move with it).
 */
export function listItems(rule, book, si, engine = new Engine(book), at = null) {
  const src = String(rule.list || '').trim();
  if (src.startsWith('=')) {
    const o = originOf(rule);
    const v = engine.formulaAt(src, si, at?.r ?? o.r, at?.c ?? o.c, o);
    const out = new Set();
    const add = (x) => { if (out.size < LIST_MAX && x != null && x !== '' && !isErr(x)) out.add(typeof x === 'number' ? numberText(x) : String(x)); };
    if (v && typeof v === 'object' && 'rows' in v) { for (const row of v.rows) for (const x of row) add(x); } else add(v);
    return [...out];
  }
  return [...new Set(src.split(',').map((x) => x.trim()).filter(Boolean))];
}
const numberText = (n) => String(Number(n.toPrecision(15)));
const toNumber = (v) => {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean' || v == null || isErr(v)) return null;
  const d = parseDateText(String(v));
  if (d != null && !Number.isNaN(d)) return d;
  const n = Number(String(v).replace(/,/g, ''));
  return String(v).trim() === '' || Number.isNaN(n) ? null : n;
};
/**
 * Does `value` (a cell's typed value) pass the rule? `at` ({ r, c }) is the cell, needed for limits and Custom rules
 * that are formulas (=$B$1, =AND(A2>0, A2<=B2)); `engine` works them out (a Custom rule sees `value` in the cell).
 */
export function validates(rule, value, book, si, at = null, engine = null) {
  if (!rule || rule.type === 'any') return true;
  const blank = value == null || value === '';
  if (blank) return rule.allowBlank !== false;
  const o = originOf(rule);
  const pos = at || o;
  const withValue = () => {
    // The book as if the value were already in the cell, so the formula checks the new entry. With an `engine`
    // the value is the cell's own (checking what's there), so that engine is used as it is.
    if (!at || engine) return engine || new Engine(book);
    const sh = book.sheets[si];
    const row = [...(sh.data[at.r] || [])];
    while (row.length <= at.c) row.push('');
    row[at.c] = typeof value === 'string' ? value : value === true ? 'TRUE' : value === false ? 'FALSE' : String(value);
    const data = sh.data.slice();
    while (data.length <= at.r) data.push([]);
    data[at.r] = row;
    return new Engine({ ...book, sheets: book.sheets.map((x, i) => (i === si ? { ...x, data } : x)) });
  };
  if (rule.type === 'list') {
    const items = listItems(rule, book, si, engine || new Engine(book), at);
    const t = typeof value === 'number' ? numberText(value) : String(value);
    return items.some((x) => x.toLowerCase() === t.toLowerCase());
  }
  if (rule.type === 'custom') {
    const v = withValue().formulaAt(rule.a || '', si, pos.r, pos.c, o);
    const x = v && typeof v === 'object' && 'rows' in v ? v.rows[0]?.[0] : v;
    if (isErr(x)) return false;
    try { return toBoolean(x); } catch { return false; }
  }
  let n;
  if (rule.type === 'textLength') n = String(value).length;
  else {
    n = toNumber(value);
    if (n == null) return false;
    if (rule.type === 'whole' && !Number.isInteger(n)) return false;
    if (rule.type === 'time') n -= Math.floor(n); // a time is the part of a day
  }
  const limit = (x) => {
    if (typeof x === 'string' && x.trim().startsWith('=')) {
      const eng = engine || new Engine(book);
      const v = eng.formulaAt(x.trim(), si, pos.r, pos.c, o);
      return toNumber(v && typeof v === 'object' && 'rows' in v ? v.rows[0]?.[0] : v);
    }
    return toNumber(x);
  };
  const a = limit(rule.a); const b = limit(rule.b);
  if (a == null) return true;
  switch (rule.op || 'between') {
    case 'between': return n >= a && n <= (b ?? a);
    case 'notBetween': return n < a || n > (b ?? a);
    case '=': return n === a;
    case '<>': return n !== a;
    case '>': return n > a;
    case '<': return n < a;
    case '>=': return n >= a;
    case '<=': return n <= a;
    default: return true;
  }
}
export const ruleAt = (s, r, c) => (s.validation || []).find((v) => ruleAreas(v).some((g) => inArea(g, r, c))) || null;
/** A plain-English description of a rule, for error messages. */
export function describeRule(rule) {
  if (rule.type === 'list') return t('a value from the list');
  if (rule.type === 'custom') return t('a value for which {formula} is TRUE', { formula: rule.a });
  const what = { whole: t('a whole number'), decimal: t('a number'), date: t('a date'), time: t('a time'), textLength: t('text whose length is') }[rule.type] || t('a value');
  const op = t(VALIDATION_OPS[rule.op || 'between']);
  return rule.op === 'between' || rule.op === 'notBetween' || !rule.op ? t('{what} {op} {a} and {b}', { what, op, a: rule.a, b: rule.b ?? rule.a }) : t('{what} {op} {a}', { what, op, a: rule.a });
}

/* ---------------- Advanced Filter ---------------- */

/**
 * Rows of `list` (first row = headers) that meet the criteria range (first row = headers; conditions in a row are
 * ANDed, rows are ORed), as Excel's Advanced Filter. Returns the matching data row indexes.
 */
export function advancedMatches(engine, si, list, crit, csi = si) {
  const head = (s2, r, c) => String(engine.value(s2, r, c) ?? '').trim().toLowerCase();
  const colOf = {};
  for (let c = list.c1; c <= list.c2; c++) colOf[head(si, list.r1, c)] = c;
  const rules = [];
  for (let r = crit.r1 + 1; r <= crit.r2; r++) {
    const tests = [];
    for (let c = crit.c1; c <= crit.c2; c++) {
      const v = engine.value(csi, r, c);
      if (v == null || v === '') continue;
      const col = colOf[head(csi, crit.r1, c)];
      if (col == null) continue;
      tests.push([col, matcher(typeof v === 'string' && !/^[<>=]/.test(v) ? `${v}*` : v)]);
    }
    if (tests.length) rules.push(tests);
  }
  const out = [];
  for (let r = list.r1 + 1; r <= list.r2; r++) {
    if (!rules.length || rules.some((tests) => tests.every(([c, t]) => t(engine.value(si, r, c))))) out.push(r);
  }
  return out;
}

/* ---------------- Consolidate ---------------- */

const AGG = {
  sum: (a) => a.reduce((x, y) => x + y, 0), count: (a) => a.length, average: (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0),
  max: (a) => (a.length ? maxOf(a) : 0), min: (a) => (a.length ? minOf(a) : 0), product: (a) => a.reduce((x, y) => x * y, 1),
};
export const CONSOLIDATE_FNS = { sum: 'Sum', count: 'Count', average: 'Average', max: 'Max', min: 'Min', product: 'Product' };
/**
 * Combine ranges [{ si, r1, c1, r2, c2 }] with `fn`. With labels, values are matched by row label (left column) and
 * column label (top row); without, by position. Returns rows of strings to write.
 */
export function consolidate(engine, refs, fn, { top, left }) {
  const rowKeys = []; const colKeys = [];
  const cells = new Map(); // "row|col" → numbers
  const add = (rk, ck, v) => {
    if (typeof v !== 'number') return;
    if (!rowKeys.includes(rk)) rowKeys.push(rk);
    if (!colKeys.includes(ck)) colKeys.push(ck);
    const k = `${rk}\u0000${ck}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(v);
  };
  for (const g of refs) {
    for (let r = g.r1 + (top ? 1 : 0); r <= g.r2; r++) for (let c = g.c1 + (left ? 1 : 0); c <= g.c2; c++) {
      const rk = left ? String(engine.value(g.si, r, g.c1) ?? '') : r - g.r1;
      const ck = top ? String(engine.value(g.si, g.r1, c) ?? '') : c - g.c1;
      add(rk, ck, engine.value(g.si, r, c));
    }
  }
  const num = (x) => String(Number(x.toPrecision(12)));
  const body = rowKeys.map((rk) => [...(left ? [String(rk)] : []), ...colKeys.map((ck) => { const v = cells.get(`${rk}\u0000${ck}`); return v ? num(AGG[fn](v)) : ''; })]);
  return top ? [[...(left ? [''] : []), ...colKeys.map(String)], ...body] : body;
}

/* ---------------- Goal Seek ---------------- */

/**
 * Find the value for (si, cr, cc) that makes (si, sr, sc) equal `target`, trying the secant method from the current
 * value (and a few other starts). Returns { ok, value, result }.
 */
export function goalSeek(book, si, set, change, target) {
  const s = book.sheets[si];
  const orig = s.data[change.r]?.[change.c] ?? '';
  const f = (x) => {
    while (s.data.length <= change.r) s.data.push([]);
    const row = s.data[change.r];
    while (row.length <= change.c) row.push('');
    row[change.c] = String(x);
    const v = new Engine(book).value(si, set.r, set.c);
    return typeof v === 'number' ? v - target : NaN;
  };
  const start = Number(literal(orig)) || 0;
  let best = null;
  for (const x0 of [start, start + 1, 1, -1, 100, 0.5]) {
    let a = x0; let b = x0 === 0 ? 1 : x0 * 1.1 + 0.1;
    let fa = f(a); let fb = f(b);
    for (let i = 0; i < 100 && Number.isFinite(fa) && Number.isFinite(fb); i++) {
      if (Math.abs(fb) < 1e-9 * Math.max(1, Math.abs(target))) { best = b; break; }
      if (fb === fa) break;
      const nx = b - (fb * (b - a)) / (fb - fa);
      a = b; fa = fb; b = nx; fb = f(b);
    }
    if (best != null) break;
  }
  // Put the original back; the caller writes the answer through its own undoable change.
  const row = s.data[change.r];
  if (row) row[change.c] = orig;
  if (best == null) return { ok: false };
  const value = Math.abs(best - Math.round(best)) < 1e-9 ? Math.round(best) : Number(best.toPrecision(12));
  return { ok: true, value, result: target };
}

/* ---------------- Forecast Sheet ---------------- */

/**
 * Linear forecast (least squares) for `values` over positions 0..n-1, `ahead` more periods, with a confidence band
 * (`conf` e.g. 0.95). Returns { forecast: [..], lower: [..], upper: [..] } for the future periods.
 */
export function linearForecast(values, ahead, conf = 0.95) {
  const n = values.length;
  const xs = values.map((_, i) => i);
  const mx = xs.reduce((a, b) => a + b, 0) / n; const my = values.reduce((a, b) => a + b, 0) / n;
  let sxy = 0; let sxx = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (values[i] - my); sxx += (xs[i] - mx) ** 2; }
  const slope = sxx ? sxy / sxx : 0; const icpt = my - slope * mx;
  const resid = values.map((v, i) => v - (icpt + slope * i));
  const se = n > 2 ? Math.sqrt(resid.reduce((a, r) => a + r * r, 0) / (n - 2)) : 0;
  const z = { 0.8: 1.2816, 0.9: 1.6449, 0.95: 1.96, 0.99: 2.5758 }[conf] || 1.96;
  const forecast = []; const lower = []; const upper = [];
  for (let k = 1; k <= ahead; k++) {
    const x = n - 1 + k;
    const y = icpt + slope * x;
    const band = z * se * Math.sqrt(1 + 1 / n + (sxx ? (x - mx) ** 2 / sxx : 0));
    forecast.push(y); lower.push(y - band); upper.push(y + band);
  }
  return { forecast, lower, upper, slope, intercept: icpt };
}

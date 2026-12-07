/**
 * Live co-editing of workbooks: a change is a list of small operations that every copy (each browser and the
 * server) applies in the same order, so everyone ends up with the same workbook.
 *
 *   { t: 'cell', s, r, c, v }              a cell's raw content ('' clears it)
 *   { t: 'map', s, f, k, v }               one entry of a per-cell or per-row/column map (formatting, notes, sizes…);
 *                                          v null removes it
 *   { t: 'sf', s, f, v, del }              any other sheet field, replaced whole (merges, filters, objects…)
 *   { t: 'bf', f, v, del }                 a workbook field (theme, names, calculation mode…)
 *   { t: 'addSheet', s, at, sheet }        a new sheet
 *   { t: 'order', ids }                    the order of the sheet tabs
 *   { t: 'shift', s, axis, at, count, name } insert (count > 0) or delete rows / columns; formulas follow (name:
 *                                          the sheet's name then, so others' formulas pointing at it can follow too)
 *   { t: 'rename', s, name, from }         rename a sheet; formulas that refer to it follow
 *   { t: 'delSheet', s, name }             delete a sheet; formulas that referred to it show #REF!
 *   { t: 'perm', s, r1, c1, c2, order }    a sort: row r1 + i of columns c1…c2 gets what row order[i] held, so
 *                                          an edit someone makes meanwhile in a sorted row follows that row
 *
 * Sheets are addressed by a stable id (`s`), never by position. Cell-level operations are last-writer-wins: the
 * server's order decides. Row / column inserts and deletes move other people's cell operations with them
 * (transform), so an edit made at row 10 while someone inserts a row above lands in the cell that moved to row 11.
 * Pure functions with no browser APIs: the server imports this file too.
 */
import { shiftAxis, renameSheet, deleteSheetAt, trim, shiftSheetFields, shiftOtherSheetRules, permuteRows, isRowOrder } from './structure.js';
import { adjustFormula, renameSheetInFormula, deleteSheetInFormula, shiftFormula } from './formula.js';

/** Per-cell maps keyed "r,c". */
export const CELL_MAPS = ['fmt', 'notes', 'links', 'sparks', 'comments', 'notesShown', 'xv'];
/** Per-row / per-column maps keyed by the index. */
export const INDEX_MAPS = { rowFmt: 'row', rowH: 'row', colFmt: 'col', colW: 'col' };
const OWN = new Set(['id', 'name', 'data', ...CELL_MAPS, ...Object.keys(INDEX_MAPS)]);
const BOOK_SKIP = new Set(['sheets', 'active']); // the open sheet is each person's own
export const MACROS = new Set(['shift', 'rename', 'delSheet', 'perm']);

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
/**
 * A copy of a workbook to change without touching the original, made cheaply: rows are copied (their text is
 * shared), per-cell maps are copied one level (their entries are replaced, never changed in place), and the
 * other fields are deep-copied. Used for undo, rollback and diffs instead of a full JSON copy per keystroke.
 */
export function copyBook(book) {
  const out = {};
  for (const [k, v] of Object.entries(book)) if (k !== 'sheets') out[k] = clone(v);
  out.sheets = book.sheets.map((s) => {
    const c = {};
    for (const [k, v] of Object.entries(s)) {
      if (k === 'data') c.data = v.map((r) => (Array.isArray(r) ? r.slice() : []));
      else if (CELL_MAPS.includes(k) || k in INDEX_MAPS) c[k] = v && typeof v === 'object' ? { ...v } : v;
      else c[k] = clone(v);
    }
    return c;
  });
  return out;
}
let counter = 0;
export const newSheetId = () => `sh${Date.now().toString(36)}${(++counter).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Every field a sheet must have for the structural changes to work (older or imported workbooks may lack some). */
const SHEET_DEFAULTS = () => ({
  data: [], fmt: {}, colFmt: {}, rowFmt: {}, colW: {}, rowH: {}, hiddenRows: [], hiddenCols: [], merges: [], freeze: { r: 0, c: 0 }, cf: [], filter: null,
  grid: true, objects: [], notes: {}, links: {}, sparks: {}, print: {}, validation: [], outline: { rows: [], cols: [] },
});
export function completeSheet(s) {
  const d = SHEET_DEFAULTS();
  for (const [k, v] of Object.entries(d)) {
    if (s[k] === undefined || (Array.isArray(v) && !Array.isArray(s[k])) || (v && typeof v === 'object' && !Array.isArray(v) && (typeof s[k] !== 'object' || Array.isArray(s[k])) && k !== 'filter')) s[k] = v;
  }
  if (!Array.isArray(s.data)) s.data = [];
  s.data = s.data.map((r) => (Array.isArray(r) ? r.map((x) => (x == null ? '' : String(x))) : []));
  return s;
}

/** Give every sheet a stable id (kept in the saved workbook) and every field it needs. Returns the book. */
export function ensureSheetIds(book) {
  if (book && !Array.isArray(book.sheets)) book.sheets = [];
  const seen = new Set();
  for (const s of book?.sheets || []) {
    completeSheet(s);
    if (!s.id || seen.has(s.id)) s.id = newSheetId();
    seen.add(s.id);
  }
  return book;
}
const sheetIndex = (book, id) => book.sheets.findIndex((x) => x.id === id);

// ---- Making operations ----

/** Operations that turn workbook `a` into `b` (both with sheet ids). Macros are not found here: see SheetEditor. */
export function diffBook(a, b) {
  const ops = [];
  const aIds = a.sheets.map((s) => s.id); const bIds = b.sheets.map((s) => s.id);
  for (const s of a.sheets) if (!bIds.includes(s.id)) ops.push({ t: 'delSheet', s: s.id });
  b.sheets.forEach((s, at) => { if (!aIds.includes(s.id)) ops.push({ t: 'addSheet', s: s.id, at, sheet: clone(s) }); });
  const kept = aIds.filter((id) => bIds.includes(id));
  const order = bIds;
  if (JSON.stringify(kept) !== JSON.stringify(order.filter((id) => kept.includes(id)))) ops.push({ t: 'order', ids: order });
  for (const sb of b.sheets) {
    const sa = a.sheets.find((x) => x.id === sb.id);
    if (sa) diffSheet(sa, sb, ops);
  }
  for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (BOOK_SKIP.has(f) || same(a[f], b[f])) continue;
    ops.push(f in b && b[f] !== undefined ? { t: 'bf', f, v: clone(b[f]) } : { t: 'bf', f, del: true });
  }
  return ops;
}

function diffSheet(a, b, ops) {
  const s = b.id;
  const rows = Math.max(a.data.length, b.data.length);
  for (let r = 0; r < rows; r++) {
    const ra = a.data[r] || []; const rb = b.data[r] || [];
    if (ra === rb) continue;
    const cols = Math.max(ra.length, rb.length);
    for (let c = 0; c < cols; c++) {
      const va = ra[c] ?? ''; const vb = rb[c] ?? '';
      if (va !== vb) ops.push({ t: 'cell', s, r, c, v: vb });
    }
  }
  for (const f of [...CELL_MAPS, ...Object.keys(INDEX_MAPS)]) {
    const ma = a[f] || {}; const mb = b[f] || {};
    if (ma === mb) continue;
    for (const k of new Set([...Object.keys(ma), ...Object.keys(mb)])) {
      if (same(ma[k], mb[k])) continue;
      ops.push({ t: 'map', s, f, k, v: mb[k] === undefined ? null : clone(mb[k]) });
    }
  }
  if (a.name !== b.name) ops.push({ t: 'sf', s, f: 'name', v: b.name });
  for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (OWN.has(f) || same(a[f], b[f])) continue;
    ops.push(f in b && b[f] !== undefined ? { t: 'sf', s, f, v: clone(b[f]) } : { t: 'sf', s, f, del: true });
  }
}

// ---- Applying operations ----

function setCell(s, r, c, v) {
  if (v === '' && !s.data[r]?.[c]) return;
  while (s.data.length <= r) s.data.push([]);
  const row = s.data[r];
  while (row.length <= c) row.push('');
  row[c] = v;
  if (v === '') trim(s);
}

/** Apply operations to a workbook in place (unknown sheets are skipped: someone deleted them meanwhile). */
export function applyOps(book, ops) {
  for (const op of ops || []) {
    if (!op) continue;
    switch (op.t) {
      case 'cell': { const s = book.sheets.find((x) => x.id === op.s); if (s && op.r >= 0 && op.c >= 0) setCell(s, op.r, op.c, String(op.v ?? '')); break; }
      case 'map': {
        const s = book.sheets.find((x) => x.id === op.s);
        if (!s) break;
        const m = { ...(s[op.f] || {}) };
        if (op.v == null) delete m[op.k]; else m[op.k] = clone(op.v);
        s[op.f] = m;
        break;
      }
      case 'sf': { const s = book.sheets.find((x) => x.id === op.s); if (!s) break; if (op.del) delete s[op.f]; else s[op.f] = clone(op.v); break; }
      case 'bf': if (op.del) delete book[op.f]; else book[op.f] = clone(op.v); break;
      case 'addSheet':
        if (sheetIndex(book, op.s) < 0) book.sheets.splice(Math.max(0, Math.min(op.at ?? book.sheets.length, book.sheets.length)), 0, completeSheet({ ...clone(op.sheet), id: op.s }));
        break;
      case 'order': {
        const rank = new Map((op.ids || []).map((id, i) => [id, i]));
        book.sheets = [...book.sheets].sort((x, y) => (rank.get(x.id) ?? 1e9) - (rank.get(y.id) ?? 1e9));
        break;
      }
      case 'shift': { const i = sheetIndex(book, op.s); if (i >= 0 && op.count) shiftAxis(book, i, op.axis, op.at, op.count); break; }
      case 'rename': { const i = sheetIndex(book, op.s); if (i >= 0) renameSheet(book, i, op.name); break; }
      case 'delSheet': { const i = sheetIndex(book, op.s); if (i >= 0 && book.sheets.length > 1) deleteSheetAt(book, i); break; }
      case 'perm': { const sh = book.sheets.find((x) => x.id === op.s); if (sh) permuteRows(sh, op.r1, op.c1, op.c2, op.order); break; }
      default: break;
    }
  }
  book.active = Math.max(0, Math.min(book.active || 0, book.sheets.length - 1));
  return book;
}

// ---- Transforming operations past concurrent row / column changes ----

/**
 * Where index n ends up after `m` (a shift). null when it was deleted. `before`: n is an insert position from a
 * change ordered before m, so an insert at the same place stays in front of m's rows.
 */
function mapIndex(n, m, before = false) {
  if (m.count > 0) return n > m.at || (n === m.at && !before) ? n + m.count : n;
  const end = m.at - m.count;
  if (n >= end) return n + m.count;
  if (n >= m.at) return null;
  return n;
}

/**
 * `op` moved past `m`, an operation applied before it. Returns the operations to apply instead (none when the
 * target was deleted). `opFirst`: op was ordered before m (the server already has op, this copy applied m first).
 */
export function transformOp(op, m, opFirst = false) {
  if (!op || !m) return op ? [op] : [];
  const isF = (v) => typeof v === 'string' && v[0] === '=';
  if (m.t === 'delSheet') {
    if (op.s === m.s && op.t !== 'addSheet') return [];
    // A formula someone typed meanwhile that points at the deleted sheet shows #REF!, like the others.
    if (op.t === 'cell' && m.name && isF(op.v)) return [{ ...op, v: deleteSheetInFormula(op.v, m.name) }];
    return [op];
  }
  if (m.t === 'rename') {
    if (op.t === 'cell' && m.from && isF(op.v)) return [{ ...op, v: renameSheetInFormula(op.v, m.from, m.name) }];
    return [op];
  }
  if (m.t === 'perm') return transformPastPerm(op, m);
  if (op.t === 'perm') return op.s === m.s && m.axis === 'row' ? permPastShift(op, m) : [op];
  if (m.t !== 'shift') return [op];
  // Formulas in the operation follow the rows / columns too (=A10 typed while a row was inserted above row 10
  // becomes =A11), on this sheet and on others that point at it.
  const shift = m.name ? { sheetName: m.name, axis: m.axis, at: m.at, count: m.count } : null;
  const fx = (v, formulaSheet) => (shift && isF(v) ? adjustFormula(v, { ...shift, formulaSheet }) : v);
  if (op.s !== m.s) {
    if (!shift) return [op];
    if (op.t === 'cell') return [{ ...op, v: fx(op.v, OTHER_SHEET) }];
    if (op.t === 'sf' && !op.del && (op.f === 'validation' || op.f === 'cf')) {
      const tmp = { name: OTHER_SHEET, [op.f]: clone(op.v) };
      shiftOtherSheetRules(tmp, m.name, m.axis, m.at, m.count);
      return [{ ...op, v: tmp[op.f] }];
    }
    if (op.t === 'bf' && op.f === 'names' && !op.del && op.v && typeof op.v === 'object') {
      const names = {};
      for (const [k, d] of Object.entries(op.v)) names[k] = { ...d, ref: fx(`=${String(d?.ref ?? '').replace(/^=/, '')}`, '').slice(1) };
      return [{ ...op, v: names }];
    }
    return [op];
  }
  const row = m.axis === 'row';
  switch (op.t) {
    case 'cell': {
      const r = row ? mapIndex(op.r, m) : op.r; const c = row ? op.c : mapIndex(op.c, m);
      return r == null || c == null ? [] : [{ ...op, r, c, v: fx(op.v, m.name) }];
    }
    case 'sf': {
      // A whole field replaced meanwhile (merges, conditional formats, hidden rows, the filter, validation,
      // objects, frozen panes, print settings…): its rows / columns move like the sheet's.
      if (op.del || !SHIFTED_FIELDS.has(op.f)) return [op];
      const tmp = { name: m.name || OTHER_SHEET, [op.f]: clone(op.v) };
      shiftSheetFields(tmp, m.axis, m.at, m.count, m.name || OTHER_SHEET);
      return [{ ...op, v: tmp[op.f] }];
    }
    case 'map': {
      if (CELL_MAPS.includes(op.f)) {
        const [r0, c0] = String(op.k).split(',').map(Number);
        const r = row ? mapIndex(r0, m) : r0; const c = row ? c0 : mapIndex(c0, m);
        return r == null || c == null ? [] : [{ ...op, k: `${r},${c}` }];
      }
      if (INDEX_MAPS[op.f] === m.axis) { const n = mapIndex(Number(op.k), m); return n == null ? [] : [{ ...op, k: String(n) }]; }
      return [op];
    }
    case 'shift': {
      if (op.axis !== m.axis) return [op];
      if (op.count > 0) {
        const at = m.count > 0 ? mapIndex(op.at, m, opFirst) : op.at >= m.at - m.count ? op.at + m.count : op.at > m.at ? m.at : op.at;
        return [{ ...op, at }];
      }
      // A delete past another change: keep only the rows / columns that still exist, at their new place.
      const lo = op.at; const hi = op.at - op.count; // [lo, hi)
      if (m.count > 0) {
        // An insert inside the deleted block splits it; the inserted rows survive. The later part goes first so
        // the earlier part's position still holds.
        if (m.at > lo && m.at < hi) return [{ ...op, at: m.at + m.count, count: -(hi - m.at) }, { ...op, at: lo, count: -(m.at - lo) }];
        return [{ ...op, at: m.at <= lo ? lo + m.count : lo }];
      }
      const dlo = m.at; const dhi = m.at - m.count;
      const keep = (hi - lo) - Math.max(0, Math.min(hi, dhi) - Math.max(lo, dlo));
      if (keep <= 0) return [];
      const at = lo >= dhi ? lo + m.count : lo > dlo ? dlo : lo;
      return [{ ...op, at, count: -keep }];
    }
    default: return [op];
  }
}

/** Where row r went in a sort m (null when the sort didn't move it). */
const permInv = new WeakMap(); // sort op -> Map(old row -> new row), worked out once per op
function permTarget(m, r) {
  if (r < m.r1 || r >= m.r1 + m.order.length) return null;
  let inv = permInv.get(m);
  if (!inv) { inv = new Map(); m.order.forEach((from, i) => inv.set(from, m.r1 + i)); permInv.set(m, inv); }
  return inv.get(r) ?? null;
}
/** `op` moved past a sort `m` applied before it: cell edits in the sorted block follow their row. */
function transformPastPerm(op, m) {
  if (!isRowOrder(m.r1, m.order) || op.s !== m.s) return [op];
  const inCols = (c) => c >= m.c1 && c <= m.c2;
  switch (op.t) {
    case 'cell': {
      const r = inCols(op.c) ? permTarget(m, op.r) : null;
      if (r == null || r === op.r) return [op];
      const v = typeof op.v === 'string' && op.v[0] === '=' ? shiftFormula(op.v, r - op.r, 0) : op.v;
      return [{ ...op, r, v }];
    }
    case 'map': {
      if (CELL_MAPS.includes(op.f)) {
        const [r0, c0] = String(op.k).split(',').map(Number);
        const r = inCols(c0) ? permTarget(m, r0) : null;
        return r == null ? [op] : [{ ...op, k: `${r},${c0}` }];
      }
      if (op.f === 'rowH') { const r = permTarget(m, Number(op.k)); return r == null ? [op] : [{ ...op, k: String(r) }]; }
      return [op];
    }
    case 'perm': {
      // Two sorts at once: the later one still means "this order of these records". Over the same block it's
      // rebuilt on where the earlier sort put each record; over a partly overlapping block it's dropped (the
      // earlier sort stands), elsewhere it's unchanged.
      const n = op.order.length; const k = m.order.length;
      const apart = op.r1 + n <= m.r1 || m.r1 + k <= op.r1 || op.c2 < m.c1 || m.c2 < op.c1;
      if (apart) return [op];
      if (op.r1 !== m.r1 || n !== k || op.c1 !== m.c1 || op.c2 !== m.c2) return [];
      return [{ ...op, order: op.order.map((from) => permTarget(m, from) ?? from) }];
    }
    default: return [op];
  }
}
/** A sort moved past rows inserted or deleted before it. */
function permPastShift(op, m) {
  const n = op.order.length;
  const lo = op.r1; const hi = op.r1 + n; // [lo, hi)
  if (m.count > 0) {
    if (m.at >= hi) return [op];
    if (m.at <= lo) return [{ ...op, r1: lo + m.count, order: op.order.map((r) => r + m.count) }];
    // Rows inserted inside the sorted block stay where they are; the sorted rows around them keep their order.
    const ins = m.at - lo;
    const order = [];
    for (let t = 0; t < n + m.count; t++) {
      if (t >= ins && t < ins + m.count) { order.push(lo + t); continue; }
      const from = op.order[t < ins ? t : t - m.count];
      order.push(from >= m.at ? from + m.count : from);
    }
    return [{ ...op, order }];
  }
  const dlo = m.at; const dhi = m.at - m.count;
  if (dlo >= hi) return [op];
  if (dhi <= lo) return [{ ...op, r1: lo + m.count, order: op.order.map((r) => r + m.count) }];
  return []; // rows of the sorted block were deleted meanwhile: the sort is dropped
}

/** A sheet name no sheet can have (sheet names are never empty): "some other sheet". */
const OTHER_SHEET = '\u0000';
/** Sheet fields (replaced whole by 'sf' operations) that hold row / column positions. */
const SHIFTED_FIELDS = new Set(['tables', 'merges', 'cf', 'hiddenRows', 'hiddenCols', 'filter', 'advFilter', 'validation', 'objects', 'freeze', 'print', 'outline', 'editRanges']);

/** Every op of `ops` moved past each of `past` in turn. */
export function transformOps(ops, past, opFirst = false) {
  let out = ops;
  for (const m of past) {
    if (!MACROS.has(m.t)) continue;
    out = out.flatMap((op) => transformOp(op, m, opFirst));
  }
  return out;
}

/**
 * The macros in `ops` moved past `ops2` (for the other direction of a transform: macros that are still waiting
 * to be confirmed, past changes that arrived from others first).
 */
export const macrosOf = (ops) => (ops || []).filter((o) => MACROS.has(o.t));

// ---- Undo ----

/**
 * Operations that undo a change: `before` and `after` are the workbook around it (no one else's edits in between),
 * `ops` the change. Structural changes are reversed first, then whatever still differs is put back.
 */
export function invertOps(before, after, ops) {
  const inv = [];
  for (const m of [...macrosOf(ops)].reverse()) {
    if (m.t === 'shift') inv.push({ ...m, at: m.at, count: -m.count });
    else if (m.t === 'rename') { const s = before.sheets.find((x) => x.id === m.s); if (s) inv.push({ t: 'rename', s: m.s, name: s.name, from: m.name }); }
    else if (m.t === 'delSheet') { const at = sheetIndex(before, m.s); if (at >= 0) inv.push({ t: 'addSheet', s: m.s, at, sheet: clone(before.sheets[at]) }); }
    else if (m.t === 'perm' && isRowOrder(m.r1, m.order)) {
      // Back again: the row now at r1 + i returns to order[i].
      const back = new Array(m.order.length);
      m.order.forEach((from, i) => { back[from - m.r1] = m.r1 + i; });
      inv.push({ t: 'perm', s: m.s, r1: m.r1, c1: m.c1, c2: m.c2, order: back });
    }
  }
  if (!inv.length) return diffBook(after, before); // nothing structural: just put back what differs
  const back = applyOps(copyBook(after), inv);
  return [...inv, ...diffBook(back, before)];
}

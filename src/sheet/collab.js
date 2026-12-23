/**
 * Live co-editing of workbooks: a change is a list of small operations that every copy (each browser and the
 * server) applies in the same order, so everyone ends up with the same workbook.
 *
 *   { t: 'cell', s, r, c, v }              a cell's raw content ('' clears it)
 *   { t: 'map', s, f, k, v }               one entry of a per-cell or per-row/column map (formatting, notes, sizes…);
 *                                          v null removes it
 *   { t: 'mapp', s, f, k, p }              some properties of one formatting entry (fmt, rowFmt, colFmt): p is
 *                                          { prop: value }, null removes the property — so two people setting bold
 *                                          and a fill colour on the same cell both keep theirs
 *   { t: 'item', s, f, id, v, after }      one item of a list field (conditional formats, validation, objects by
 *                                          id; merges by range): v null removes it, a new one goes after `after`
 *   { t: 'filt', s, k, v }                 the values the AutoFilter hides in column k (null: none)
 *   { t: 'sf', s, f, v, del }              any other sheet field, replaced whole (frozen panes, print settings…);
 *                                          also lists whose items have no ids or were reordered
 *   { t: 'bf', f, v, del }                 a workbook field (theme, calculation mode…)
 *   { t: 'bk', f, k, v }                   one entry of a workbook map (defined names): v null removes it
 *   { t: 'log', f, add, del }              entries added to (add) or taken out of (del: ids) a workbook log
 *                                          (Review → Show Changes), so co-editors' entries never overwrite others'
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
import { mapChartRefs, mapObjectsRefs } from './chartRefs.js';
import { adjustFormula, renameSheetInFormula, deleteSheetInFormula, shiftFormula } from './formula.js';

/** Per-cell maps keyed "r,c". */
export const CELL_MAPS = ['fmt', 'notes', 'links', 'sparks', 'comments', 'notesShown', 'xv'];
/** Per-row / per-column maps keyed by the index. */
export const INDEX_MAPS = { rowFmt: 'row', rowH: 'row', colFmt: 'col', colW: 'col' };
const OWN = new Set(['id', 'name', 'data', ...CELL_MAPS, ...Object.keys(INDEX_MAPS)]);
const BOOK_SKIP = new Set(['sheets', 'active', 'changes']); // the open sheet is each person's own; logs go as 'log'
/** Workbook lists that are logs: sent as entries added / removed ('log'), never whole, and kept to the latest LOG_MAX. */
const LOG_FIELDS = new Set(['changes']);
const LOG_MAX = 300; // (review.js MAX_CHANGES)
export const MACROS = new Set(['shift', 'rename', 'delSheet', 'perm']);

const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
/** Formatting maps whose entries are objects of properties (merged property by property). */
const PROP_MAPS = new Set(['fmt', 'rowFmt', 'colFmt']);
/** List fields sent item by item, and each item's key. */
const rangeKey = (g) => (g && typeof g === 'object' ? `${g.r1},${g.c1},${g.r2},${g.c2}` : undefined);
const ITEM_KEYS = { cf: (x) => x?.id, validation: (x) => x?.id, objects: (x) => x?.id, merges: rangeKey };
/** Workbook maps sent entry by entry. */
const BOOK_MAPS = new Set(['names']);
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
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

/*
 * The workbook as it was before a change, without copying all of it first (trackBook). While a change runs, each
 * sheet's rows and per-cell / per-row maps are watched: a row is copied the first time it is read or written, a
 * map entry keeps its old value the first time it is set or removed. Afterwards the "before" workbook shares every
 * row and map nobody touched with the live one, so diffBook skips them at once: a one-cell edit on a sheet of
 * 200,000 rows compares one row and one map entry, not all of them.
 */
const ABSENT = Symbol('absent');
const MAP_FIELDS = [...CELL_MAPS, ...Object.keys(INDEX_MAPS)];
const OVERLAYS = new WeakMap(); // "before" map -> { base, old }
/** For a map of a tracked "before" workbook: the live map it reads through and the entries that differ (key -> old value). */
const overlayOf = (m) => (m && typeof m === 'object' ? OVERLAYS.get(m) : undefined);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** A read-only view of map `base` with the entries in `old` (key -> value, or ABSENT) as they were. */
function overlay(base, old) {
  const p = new Proxy(base, {
    get: (t, k) => (old.has(k) ? (old.get(k) === ABSENT ? undefined : old.get(k)) : t[k]),
    has: (t, k) => (old.has(k) ? old.get(k) !== ABSENT : k in t),
    ownKeys: (t) => {
      const keys = new Set(Reflect.ownKeys(t));
      for (const [k, v] of old) { if (v === ABSENT) keys.delete(k); else keys.add(k); }
      return [...keys];
    },
    getOwnPropertyDescriptor: (t, k) => {
      if (!old.has(k)) return Reflect.getOwnPropertyDescriptor(t, k);
      const v = old.get(k);
      return v === ABSENT ? undefined : { value: v, writable: true, enumerable: true, configurable: true };
    },
    set: () => true, // only read
    deleteProperty: () => true,
    defineProperty: () => true,
  });
  OVERLAYS.set(p, { base, old });
  return p;
}
/**
 * Watch a sheet's rows: each is copied the first time it is read or written. Once every row has been (a change
 * that reads the whole sheet), `onAll` runs and the watching stops costing anything.
 */
function watchRows(target, state, onAll) {
  const n = target.length;
  const seen = new Uint8Array(n);
  const saved = new Array(n); // row index -> the row as it was
  const touched = []; // the indexes saved
  let left = n;
  // (+k: an index for index keys; NaN, which matches nothing, for 'length' and the like)
  const save = (i) => {
    if (seen[i] !== 0) return;
    seen[i] = 1;
    const row = target[i];
    saved[i] = Array.isArray(row) ? row.slice() : row;
    touched.push(i);
    if (--left === 0) onAll();
  };
  const proxy = new Proxy(target, {
    get(t, k) { if (left && state.on && typeof k === 'string') save(+k); return t[k]; },
    set(t, k, v) {
      if (left && state.on && typeof k === 'string') {
        if (k === 'length') { for (let i = Number(v); i < Math.min(t.length, n); i++) save(i); } else save(+k);
      }
      t[k] = v;
      return true;
    },
    deleteProperty(t, k) { if (left && state.on && typeof k === 'string') save(+k); delete t[k]; return true; },
  });
  const before = () => {
    const out = new Array(n);
    for (let i = 0; i < n; i++) {
      const row = seen[i] ? saved[i] : target[i];
      out[i] = Array.isArray(row) ? row : [];
    }
    OVERLAYS.set(out, { base: target, rows: touched, n });
    return out;
  };
  return { proxy, target, before };
}
function watchMap(target, state) {
  const old = new Map();
  const keep = (t, k) => { if (state.on && typeof k === 'string' && !old.has(k)) old.set(k, hasOwn(t, k) ? t[k] : ABSENT); };
  const proxy = new Proxy(target, {
    set(t, k, v) { keep(t, k); t[k] = v; return true; },
    deleteProperty(t, k) { keep(t, k); delete t[k]; return true; },
    defineProperty(t, k, d) { keep(t, k); return Reflect.defineProperty(t, k, d); },
  });
  return { proxy, target, before: () => (old.size ? overlay(target, old) : target) };
}

/**
 * Start watching `book` before changing it in place. `finish()` stops watching and returns the workbook as it
 * was: new book and sheet objects (other fields deep-copied, as copyBook does) whose untouched rows and maps are
 * the live ones. It is for reading (diffBook, invertOps, protection checks) right away; `ownBook` turns it into a
 * workbook of its own (to go back to it).
 */
export function trackBook(book) {
  const state = { on: true };
  const fields = {};
  for (const [k, v] of Object.entries(book)) if (k !== 'sheets') fields[k] = clone(v);
  const sheets = (book.sheets || []).map((s) => {
    const rest = {};
    for (const [k, v] of Object.entries(s)) if (k !== 'data' && !MAP_FIELDS.includes(k)) rest[k] = clone(v);
    // (Every row copied: the sheet gets its own list back, so the rest of the change reads it at full speed.)
    const rows = Array.isArray(s.data) ? watchRows(s.data, state, () => { if (s.data === rows?.proxy) s.data = rows.target; }) : null;
    if (rows) s.data = rows.proxy;
    const maps = {};
    for (const f of MAP_FIELDS) {
      if (!(f in s)) continue;
      const m = s[f];
      if (isObj(m)) { maps[f] = watchMap(m, state); s[f] = maps[f].proxy; } else maps[f] = { plain: m };
    }
    return { s, rest, rows, maps };
  });
  let done = null;
  return {
    finish() {
      if (done) return done;
      state.on = false;
      const out = { ...fields, sheets: [] };
      for (const { s, rest, rows, maps } of sheets) {
        if (rows && s.data === rows.proxy) s.data = rows.target;
        const b = { ...rest };
        if (rows) b.data = rows.before();
        for (const [f, m] of Object.entries(maps)) {
          if (!m.proxy) { b[f] = m.plain; continue; }
          if (s[f] === m.proxy) s[f] = m.target;
          b[f] = m.before();
        }
        out.sheets.push(b);
      }
      done = out;
      return out;
    },
  };
}
/** A tracked "before" workbook made a workbook of its own (its maps plain objects; rows are already its own lists). */
export function ownBook(before) {
  for (const s of before.sheets) for (const f of MAP_FIELDS) if (overlayOf(s[f])) s[f] = { ...s[f] };
  return before;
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
  // Cells as text. Rows that already are stay the same lists (a change's diff skips rows it didn't touch by that).
  const rowsOf = s.data;
  for (let r = 0; r < rowsOf.length; r++) {
    const row = rowsOf[r];
    if (!Array.isArray(row)) { rowsOf[r] = []; continue; }
    for (let c = 0; c < row.length; c++) if (typeof row[c] !== 'string') { rowsOf[r] = row.map((x) => (x == null ? '' : String(x))); break; }
  }
  // Validation rules get ids (made from their place, so every copy that loads the same sheet gives the same ones),
  // so co-editors' changes to different rules are sent one rule at a time.
  const used = new Set(s.validation.map((v) => v?.id).filter(Boolean));
  s.validation.forEach((v, i) => {
    if (!v || typeof v !== 'object' || v.id) return;
    let id = `dv${i}`; let n = 0;
    while (used.has(id)) id = `dv${i}_${++n}`;
    used.add(id); v.id = id;
  });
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
    if (BOOK_MAPS.has(f) && isObj(a[f]) && isObj(b[f])) { // one defined name at a time
      for (const k of new Set([...Object.keys(a[f]), ...Object.keys(b[f])])) if (!same(a[f][k], b[f][k])) ops.push({ t: 'bk', f, k, v: b[f][k] === undefined ? null : clone(b[f][k]) });
      continue;
    }
    ops.push(f in b && b[f] !== undefined ? { t: 'bf', f, v: clone(b[f]) } : { t: 'bf', f, del: true });
  }
  return ops;
}

function diffSheet(a, b, ops) {
  const s = b.id;
  // Tracked "before" rows of these very rows: only the rows the change read or wrote, and any added, can differ.
  const ov = overlayOf(a.data);
  const which = ov && ov.base === b.data ? [...ov.rows].sort((x, y) => x - y) : null;
  if (which) for (let r = ov.n; r < b.data.length; r++) which.push(r);
  const rows = which ? which.length : Math.max(a.data.length, b.data.length);
  for (let i = 0; i < rows; i++) {
    const r = which ? which[i] : i;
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
    // A tracked "before" map over this very map: only the entries the change touched can differ.
    const ov = overlayOf(ma);
    const keys = ov && ov.base === mb ? ov.old.keys() : new Set([...Object.keys(ma), ...Object.keys(mb)]);
    for (const k of keys) {
      if (same(ma[k], mb[k])) continue;
      if (PROP_MAPS.has(f) && isObj(ma[k]) && isObj(mb[k])) { // only the properties that changed
        const p = {};
        for (const q of new Set([...Object.keys(ma[k]), ...Object.keys(mb[k])])) if (!same(ma[k][q], mb[k][q])) p[q] = mb[k][q] === undefined ? null : clone(mb[k][q]);
        ops.push({ t: 'mapp', s, f, k, p });
      } else ops.push({ t: 'map', s, f, k, v: mb[k] === undefined ? null : clone(mb[k]) });
    }
  }
  if (a.name !== b.name) ops.push({ t: 'sf', s, f: 'name', v: b.name });
  for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (OWN.has(f) || same(a[f], b[f])) continue;
    if (ITEM_KEYS[f] && diffItems(s, f, a[f], b[f], ops)) continue;
    if (f === 'filter' && diffFilter(s, a.filter, b.filter, ops)) continue;
    ops.push(f in b && b[f] !== undefined ? { t: 'sf', s, f, v: clone(b[f]) } : { t: 'sf', s, f, del: true });
  }
}
/**
 * A list field (conditional formats, validation, objects, merges) as item operations; false when it can't be
 * (an item without a key, two with the same key, or the items kept were reordered): then it's sent whole.
 */
function diffItems(s, f, la, lb, ops) {
  if (!Array.isArray(la) || !Array.isArray(lb)) return false;
  const key = ITEM_KEYS[f];
  const ka = la.map(key); const kb = lb.map(key);
  const ok = (ks) => ks.every((k) => k != null && k !== '') && new Set(ks).size === ks.length;
  if (!ok(ka) || !ok(kb)) return false;
  const inB = new Set(kb); const inA = new Map(la.map((x, i) => [ka[i], x]));
  const keptA = ka.filter((k) => inB.has(k)); const keptB = kb.filter((k) => inA.has(k));
  if (keptA.join('\u0001') !== keptB.join('\u0001')) return false;
  const out = [];
  for (const k of ka) if (!inB.has(k)) out.push({ t: 'item', s, f, id: k, v: null });
  lb.forEach((x, i) => { if (!inA.has(kb[i]) || !same(inA.get(kb[i]), x)) out.push({ t: 'item', s, f, id: kb[i], v: clone(x), after: i ? kb[i - 1] : null }); });
  ops.push(...out);
  return true;
}
/** The AutoFilter's hidden values column by column, when only they changed (false otherwise). */
function diffFilter(s, fa, fb, ops) {
  if (!isObj(fa) || !isObj(fb)) return false;
  const rest = (x) => { const { hide, ...o } = x; void hide; return o; };
  if (!same(rest(fa), rest(fb))) return false;
  const ha = fa.hide || {}; const hb = fb.hide || {};
  for (const k of new Set([...Object.keys(ha), ...Object.keys(hb)])) if (!same(ha[k], hb[k])) ops.push({ t: 'filt', s, k, v: hb[k] === undefined ? null : clone(hb[k]) });
  return true;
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
      case 'mapp': {
        const s = book.sheets.find((x) => x.id === op.s);
        if (!s || !isObj(op.p)) break;
        const m = { ...(s[op.f] || {}) };
        const e = { ...(isObj(m[op.k]) ? m[op.k] : {}) };
        for (const [q, v] of Object.entries(op.p)) { if (v == null) delete e[q]; else e[q] = clone(v); }
        if (Object.keys(e).length) m[op.k] = e; else delete m[op.k];
        s[op.f] = m;
        break;
      }
      case 'item': {
        const s = book.sheets.find((x) => x.id === op.s);
        const key = ITEM_KEYS[op.f];
        if (!s || !key) break;
        const list = Array.isArray(s[op.f]) ? [...s[op.f]] : [];
        const i = list.findIndex((x) => key(x) === op.id);
        if (op.v == null) { if (i >= 0) list.splice(i, 1); } else if (i >= 0) list[i] = clone(op.v);
        else {
          const j = op.after == null ? -1 : list.findIndex((x) => key(x) === op.after);
          list.splice(op.after == null ? 0 : j >= 0 ? j + 1 : list.length, 0, clone(op.v));
        }
        s[op.f] = list;
        break;
      }
      case 'filt': {
        const s = book.sheets.find((x) => x.id === op.s);
        if (!s?.filter) break;
        const hide = { ...(s.filter.hide || {}) };
        if (op.v == null) delete hide[op.k]; else hide[op.k] = clone(op.v);
        s.filter = { ...s.filter, hide };
        break;
      }
      case 'sf': { const s = book.sheets.find((x) => x.id === op.s); if (!s) break; if (op.del) delete s[op.f]; else s[op.f] = clone(op.v); break; }
      case 'bf': if (op.del) delete book[op.f]; else book[op.f] = clone(op.v); break;
      case 'bk': {
        const m = { ...(isObj(book[op.f]) ? book[op.f] : {}) };
        if (op.v == null) delete m[op.k]; else m[op.k] = clone(op.v);
        book[op.f] = m;
        break;
      }
      case 'log': {
        if (!LOG_FIELDS.has(op.f)) break;
        const del = new Set(op.del || []);
        const list = (Array.isArray(book[op.f]) ? book[op.f] : []).filter((x) => !del.has(x?.id));
        const have = new Set(list.map((x) => x?.id));
        let added = false;
        for (const x of op.add || []) if (isObj(x) && !have.has(x.id)) { list.push(clone(x)); have.add(x.id); added = true; }
        if (added) list.sort((x, y) => (x?.at || 0) - (y?.at || 0)); // (stable: entries of the same moment keep their order)
        book[op.f] = list.slice(-LOG_MAX);
        break;
      }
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
    if (m.name) return [ruleFormulasPast(op, (v) => deleteSheetInFormula(v, m.name), (d) => d?.sheet != null && String(d.sheet).toUpperCase() === String(m.name).toUpperCase())];
    return [op];
  }
  if (m.t === 'rename') {
    if (op.t === 'cell' && m.from && isF(op.v)) return [{ ...op, v: renameSheetInFormula(op.v, m.from, m.name) }];
    if (m.from) return [ruleFormulasPast(op, (v) => renameSheetInFormula(v, m.from, m.name), null, m)];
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
    if (op.t === 'sf' && !op.del && (op.f === 'validation' || op.f === 'cf' || op.f === 'objects')) {
      const tmp = { name: OTHER_SHEET, [op.f]: clone(op.v) };
      shiftOtherSheetRules(tmp, m.name, m.axis, m.at, m.count);
      return [{ ...op, v: tmp[op.f] }];
    }
    if (op.t === 'item' && op.v && (op.f === 'validation' || op.f === 'cf' || op.f === 'objects')) {
      const tmp = { name: OTHER_SHEET, [op.f]: [clone(op.v)] };
      shiftOtherSheetRules(tmp, m.name, m.axis, m.at, m.count);
      return [{ ...op, v: tmp[op.f][0] }];
    }
    if (op.t === 'bf' && op.f === 'names' && !op.del && op.v && typeof op.v === 'object') {
      const names = {};
      for (const [k, d] of Object.entries(op.v)) names[k] = { ...d, ref: fx(`=${String(d?.ref ?? '').replace(/^=/, '')}`, d?.sheet || '').slice(1) };
      return [{ ...op, v: names }];
    }
    if (op.t === 'bk' && op.f === 'names' && isObj(op.v)) return [{ ...op, v: { ...op.v, ref: fx(`=${String(op.v.ref ?? '').replace(/^=/, '')}`, op.v.sheet || '').slice(1) } }];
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
    case 'map': case 'mapp': {
      if (CELL_MAPS.includes(op.f)) {
        const [r0, c0] = String(op.k).split(',').map(Number);
        const r = row ? mapIndex(r0, m) : r0; const c = row ? c0 : mapIndex(c0, m);
        return r == null || c == null ? [] : [{ ...op, k: `${r},${c}` }];
      }
      if (INDEX_MAPS[op.f] === m.axis) { const n = mapIndex(Number(op.k), m); return n == null ? [] : [{ ...op, k: String(n) }]; }
      return [op];
    }
    case 'item': {
      // One rule / object / merge added, changed or removed meanwhile: its rows / columns move like the sheet's.
      if (!SHIFTED_FIELDS.has(op.f)) return [op];
      const moved = (v) => { const tmp = { name: m.name || OTHER_SHEET, [op.f]: [clone(v)] }; shiftSheetFields(tmp, m.axis, m.at, m.count, m.name || OTHER_SHEET); return tmp[op.f][0] || null; };
      if (op.f === 'merges') {
        const g = op.v || (() => { const [r1, c1, r2, c2] = String(op.id).split(',').map(Number); return { r1, c1, r2, c2 }; })();
        const ng = moved(g);
        if (!ng) return [];
        const after = op.after == null ? op.after : (() => { const [r1, c1, r2, c2] = String(op.after).split(',').map(Number); return rangeKey(moved({ r1, c1, r2, c2 })) ?? null; })();
        return [{ ...op, id: rangeKey(ng), ...(op.v ? { v: ng, after } : {}) }];
      }
      if (op.v == null) return [op];
      const nv = moved(op.v);
      return nv ? [{ ...op, v: nv }] : [{ ...op, v: null }];
    }
    case 'filt': {
      if (m.axis !== 'col') return [op];
      const n = mapIndex(Number(op.k), m);
      return n == null ? [] : [{ ...op, k: String(n) }];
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
    case 'map': case 'mapp': {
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

/**
 * `op` past a rename / delete of a sheet: formulas in conditional formats, validation rules and defined names
 * follow. `drop(name)`: a defined name that goes away; `ren`: the rename (names kept to that sheet move with it).
 */
function ruleFormulasPast(op, fix, drop = null, ren = null) {
  const fixRule = (x) => {
    if (!isObj(x)) return x;
    let out = x;
    for (const k of ['list', 'a', 'b', 'formula']) if (typeof x[k] === 'string' && x[k][0] === '=') { const nv = fix(x[k]); if (nv !== x[k]) out = { ...out, [k]: nv }; }
    return out;
  };
  const fixName = (d) => {
    if (!isObj(d)) return d;
    const own = ren && d.sheet != null && String(d.sheet).toUpperCase() === String(ren.from).toUpperCase();
    return { ...d, ref: fix(`=${String(d.ref ?? '').replace(/^=/, '')}`).slice(1), ...(own ? { sheet: ren.name } : {}) };
  };
  if ((op.t === 'item' && (op.f === 'cf' || op.f === 'validation')) && op.v) return { ...op, v: fixRule(op.v) };
  if (op.t === 'sf' && !op.del && (op.f === 'cf' || op.f === 'validation') && Array.isArray(op.v)) return { ...op, v: op.v.map(fixRule) };
  // Charts' series references (charts read from Excel) name their sheets too.
  if (op.t === 'item' && op.f === 'objects' && isObj(op.v)) return { ...op, v: mapChartRefs(op.v, fix) };
  if (op.t === 'sf' && !op.del && op.f === 'objects' && Array.isArray(op.v)) return { ...op, v: mapObjectsRefs(op.v, fix) };
  if (op.t === 'bk' && op.f === 'names' && op.v) {
    if (drop?.(op.v)) return { ...op, v: null };
    const v = fixName(op.v);
    const k = ren && v.sheet === ren.name && op.v.sheet !== ren.name ? `${String(ren.name).toUpperCase()}!${String(v.name || String(op.k).split('!').pop()).toUpperCase()}` : op.k;
    return { ...op, k, v };
  }
  if (op.t === 'bf' && op.f === 'names' && !op.del && isObj(op.v)) {
    const names = {};
    for (const [k, d] of Object.entries(op.v)) {
      if (drop?.(d)) continue;
      const v = fixName(d);
      names[ren && v.sheet === ren.name && d.sheet !== ren.name ? `${String(ren.name).toUpperCase()}!${String(v.name || k.split('!').pop()).toUpperCase()}` : k] = v;
    }
    return { ...op, v: names };
  }
  return op;
}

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
 * The undo of `ops` (found by diffBook(before, after), no structural changes) read from `before` op by op, without
 * comparing the whole workbook again. null if an operation isn't one diffBook makes.
 */
export function invertDiff(before, after, ops) {
  const out = [];
  const sheetOf = (id) => before.sheets.find((x) => x.id === id);
  const lists = new Set(); // list fields changed item by item: put back as items, in order
  for (const op of ops || []) {
    const s = op.s != null ? sheetOf(op.s) : null;
    switch (op.t) {
      case 'cell': out.push({ t: 'cell', s: op.s, r: op.r, c: op.c, v: s?.data[op.r]?.[op.c] ?? '' }); break;
      case 'map': { const e = s?.[op.f]?.[op.k]; out.push({ t: 'map', s: op.s, f: op.f, k: op.k, v: e === undefined ? null : clone(e) }); break; }
      case 'mapp': {
        const e = s?.[op.f]?.[op.k];
        if (!isObj(e)) { out.push({ t: 'map', s: op.s, f: op.f, k: op.k, v: e === undefined ? null : clone(e) }); break; }
        const p = {};
        for (const q of Object.keys(op.p || {})) p[q] = e[q] === undefined ? null : clone(e[q]);
        out.push({ t: 'mapp', s: op.s, f: op.f, k: op.k, p });
        break;
      }
      case 'item': lists.add(`${op.s}\u0001${op.f}`); break;
      case 'filt': { const v = s?.filter?.hide?.[op.k]; out.push({ t: 'filt', s: op.s, k: op.k, v: v === undefined ? null : clone(v) }); break; }
      case 'sf': out.push(s && s[op.f] !== undefined ? { t: 'sf', s: op.s, f: op.f, v: clone(s[op.f]) } : { t: 'sf', s: op.s, f: op.f, del: true }); break;
      case 'bf': out.push(before[op.f] !== undefined ? { t: 'bf', f: op.f, v: clone(before[op.f]) } : { t: 'bf', f: op.f, del: true }); break;
      case 'bk': { const v = before[op.f]?.[op.k]; out.push({ t: 'bk', f: op.f, k: op.k, v: v === undefined ? null : clone(v) }); break; }
      case 'log': out.push(invertLog(before, op)); break;
      case 'addSheet': out.push({ t: 'delSheet', s: op.s }); break;
      case 'delSheet': { const at = sheetIndex(before, op.s); if (at >= 0) out.push({ t: 'addSheet', s: op.s, at, sheet: clone(before.sheets[at]) }); break; }
      case 'order': out.push({ t: 'order', ids: before.sheets.map((x) => x.id) }); break;
      default: return null;
    }
  }
  out.reverse();
  for (const k of lists) {
    const [id, f] = k.split('\u0001');
    const sa = after.sheets.find((x) => x.id === id); const sb = sheetOf(id);
    if (!sa || !sb) continue;
    const items = [];
    if (!diffItems(id, f, sa[f] || [], sb[f] || [], items)) out.push(sb[f] !== undefined ? { t: 'sf', s: id, f, v: clone(sb[f]) } : { t: 'sf', s: id, f, del: true });
    else out.push(...items);
  }
  return out;
}

/** The undo of a 'log' operation: its entries taken out again, and those it took out put back (from `before`). */
function invertLog(before, op) {
  const gone = new Set(op.del || []);
  return { t: 'log', f: op.f, del: (op.add || []).map((x) => x?.id), add: clone((Array.isArray(before[op.f]) ? before[op.f] : []).filter((x) => gone.has(x?.id))) };
}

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
  if (!inv.length) return invertDiff(before, after, ops) || diffBook(after, before); // nothing structural: put back what changed
  const back = applyOps(copyBook(after), inv);
  return [...inv, ...diffBook(back, before), ...ops.filter((o) => o.t === 'log').map((o) => invertLog(before, o))];
}

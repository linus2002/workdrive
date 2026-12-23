/**
 * Structural workbook changes: insert / delete rows and columns, rename and delete sheets, keeping formulas,
 * formatting, merges and ranges pointing at the same cells. No browser APIs and explicit import extensions, so the
 * server (live co-editing) can replay these exactly as the browser does.
 */
import { adjustFormula, renameSheetInFormula, deleteSheetInFormula, shiftFormula, scopedNameKey, MAX_ROWS, MAX_COLS } from './formula.js';
import { mapObjectsRefs } from './chartRefs.js';

/** Is `order` a reordering of the rows r1 … r1 + order.length - 1? */
export function isRowOrder(r1, order) {
  if (!Array.isArray(order) || !Number.isInteger(r1) || r1 < 0 || order.length > MAX_ROWS) return false;
  const seen = new Uint8Array(order.length);
  for (const r of order) {
    const i = r - r1;
    if (!Number.isInteger(r) || i < 0 || i >= order.length || seen[i]) return false;
    seen[i] = 1;
  }
  return true;
}

const PERM_MAPS = ['fmt', 'notes', 'comments', 'links', 'sparks', 'notesShown', 'xv'];
/**
 * Reorder rows inside a block (a sort): row r1 + i of columns c1 … c2 gets what row order[i] held. Formatting,
 * notes, comments, links, sparklines and Excel's saved results go with their cells, heights with their rows, and
 * relative references in formulas follow their row (as Excel's sort does).
 */
export function permuteRows(s, r1, c1, c2, order) {
  if (!isRowOrder(r1, order) || !(c2 >= c1) || c1 < 0) return;
  const n = order.length;
  const cols = c2 - c1 + 1;
  const raws = order.map((from) => { const row = s.data[from] || []; return Array.from({ length: cols }, (_, j) => row[c1 + j] ?? ''); });
  raws.forEach((vals, i) => {
    const target = r1 + i;
    const dr = target - order[i];
    vals.forEach((raw, j) => {
      const v = raw && raw[0] === '=' && dr ? shiftFormula(raw, dr, 0) : raw;
      if (v === '' && !s.data[target]?.[c1 + j]) return;
      while (s.data.length <= target) s.data.push([]);
      const row = s.data[target];
      while (row.length <= c1 + j) row.push('');
      row[c1 + j] = v;
    });
  });
  for (const f of PERM_MAPS) {
    const m = s[f];
    if (!m || typeof m !== 'object' || !Object.keys(m).length) continue;
    const out = { ...m };
    for (let i = 0; i < n; i++) for (let c = c1; c <= c2; c++) delete out[`${r1 + i},${c}`];
    for (let i = 0; i < n; i++) for (let c = c1; c <= c2; c++) { const v = m[`${order[i]},${c}`]; if (v !== undefined) out[`${r1 + i},${c}`] = v; }
    s[f] = out;
  }
  if (s.rowH && Object.keys(s.rowH).length) {
    const h = s.rowH; const out = { ...h };
    for (let i = 0; i < n; i++) { const v = h[order[i]]; if (v !== undefined) out[r1 + i] = v; else delete out[r1 + i]; }
    s.rowH = out;
  }
  trim(s);
}

/** Drop empty trailing cells and rows. */
export function trim(s) {
  for (const row of s.data) { while (row.length && row[row.length - 1] === '') row.pop(); }
  while (s.data.length && !s.data[s.data.length - 1].length) s.data.pop();
}

function remapKeys(obj, axis, at, count) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    const parts = k.split(',').map(Number);
    const i = axis === 'row' ? 0 : 1;
    const n = parts[i];
    if (count > 0) { if (n >= at) parts[i] = n + count; } else if (n >= at - count) parts[i] = n + count; else if (n >= at) continue;
    out[parts.join(',')] = v;
  }
  return out;
}
function remapIndex(obj, at, count) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {})) {
    const n = Number(k);
    if (count > 0) out[n >= at ? n + count : n] = v;
    else if (n >= at - count) out[n + count] = v;
    else if (n < at) out[n] = v;
  }
  return out;
}
const remapList = (list, at, count) => (list || []).flatMap((n) => (count > 0 ? [n >= at ? n + count : n] : n >= at - count ? [n + count] : n >= at ? [] : [n]));
function remapRange(g, axis, at, count) {
  const [a, b] = axis === 'row' ? ['r1', 'r2'] : ['c1', 'c2'];
  const n = { ...g };
  if (count > 0) { if (n[a] >= at) n[a] += count; if (n[b] >= at) n[b] += count; return n; }
  const end = at - count;
  const mv = (x) => (x >= end ? x + count : x >= at ? at : x);
  n[a] = mv(n[a]);
  n[b] = n[b] >= end ? n[b] + count : n[b] >= at ? at - 1 : n[b];
  return n[b] < n[a] ? null : n;
}

/** Formulas kept in a sheet's rules (data validation lists and limits, conditional formats) follow the cells too. */
const RULE_FORMULA_KEYS = ['list', 'a', 'b', 'formula'];
/** Each rule with `fix(formula)` applied to the formulas in it. */
function mapRuleFormulas(list, fix) {
  return (list || []).map((rule) => {
    let out = rule;
    for (const k of RULE_FORMULA_KEYS) {
      const v = rule?.[k];
      if (typeof v === 'string' && v[0] === '=') { const nv = fix(v); if (nv !== v) out = { ...out, [k]: nv }; }
    }
    return out;
  });
}
const adjustRules = (list, shift) => mapRuleFormulas(list, (v) => adjustFormula(v, shift));
/** A rule's areas (its range and any extra areas, `more`) after rows / columns move; null when all are gone. */
function remapRule(rule, axis, at, count) {
  const areas = [rule.range, ...(rule.more || [])].map((g) => (g ? remapRange(g, axis, at, count) : null)).filter(Boolean);
  if (!areas.length) return null;
  const out = { ...rule, range: areas[0] };
  if (areas.length > 1) out.more = areas.slice(1); else delete out.more;
  return out;
}
/** Frozen rows / columns (a count from the top / left) after rows / columns are inserted or deleted at `at`. */
function remapCount(n, at, count) {
  if (!n || at >= n) return n || 0;
  if (count > 0) return n + count;
  return n - Math.max(0, Math.min(n, at - count) - at);
}

/**
 * Everything of sheet `s` except its cells that is tied to rows / columns: formats, sizes, hidden rows, merges,
 * notes, links, conditional formats and validation (with the formulas in them), filters, objects, outline groups,
 * print area and titles, page breaks and frozen panes. `name` is the sheet's name (for formulas in its rules).
 * Also used to move a co-editor's whole-field change past someone else's insert / delete (see ./collab.js).
 */
export function shiftSheetFields(s, axis, at, count, name = s.name, sheets = null) {
  const shift = { formulaSheet: name, sheetName: name, axis, at, count, sheets };
  if (axis === 'row') {
    s.rowFmt = remapIndex(s.rowFmt, at, count);
    s.rowH = remapIndex(s.rowH, at, count);
    s.hiddenRows = remapList(s.hiddenRows, at, count);
  } else {
    s.colFmt = remapIndex(s.colFmt, at, count);
    s.colW = remapIndex(s.colW, at, count);
    s.hiddenCols = remapList(s.hiddenCols, at, count);
  }
  s.fmt = remapKeys(s.fmt, axis, at, count);
  s.notes = remapKeys(s.notes, axis, at, count);
  if (s.xv) s.xv = remapKeys(s.xv, axis, at, count);
  if (s.comments) s.comments = remapKeys(s.comments, axis, at, count);
  if (s.notesShown) s.notesShown = remapKeys(s.notesShown, axis, at, count);
  if (s.editRanges) s.editRanges = s.editRanges.map((x) => { const g = remapRange(x.range, axis, at, count); return g ? { ...x, range: g } : null; }).filter(Boolean);
  s.links = remapKeys(s.links, axis, at, count);
  s.sparks = Object.fromEntries(Object.entries(remapKeys(s.sparks, axis, at, count))
    .map(([k, sp]) => [k, { ...sp, range: remapRange(sp.range, axis, at, count) }]).filter(([, sp]) => sp.range));
  for (const o of s.objects || []) if (o.range) o.range = remapRange(o.range, axis, at, count) || o.range;
  // Charts read from Excel keep each series' own (sheet-qualified) references: those to this sheet move.
  if (s.objects) s.objects = mapObjectsRefs(s.objects, (v) => adjustFormula(v, shift));
  s.validation = adjustRules((s.validation || []).map((v) => (v.range ? remapRule(v, axis, at, count) : v)).filter(Boolean), shift);
  if (s.outline) {
    const k = axis === 'row' ? 'rows' : 'cols';
    const [a, b] = axis === 'row' ? ['r1', 'r2'] : ['c1', 'c2'];
    s.outline = { ...s.outline, [k]: (s.outline[k] || []).map((gr) => {
      const g = remapRange({ r1: 0, c1: 0, r2: 0, c2: 0, [a]: gr.from, [b]: gr.to }, axis, at, count);
      return g ? { ...gr, from: g[a], to: g[b] } : null;
    }).filter(Boolean) };
  }
  s.merges = (s.merges || []).map((g) => remapRange(g, axis, at, count)).filter((g) => g && (g.r1 !== g.r2 || g.c1 !== g.c2));
  if (s.tables) s.tables = s.tables.map((t) => { const g = remapRange(t, axis, at, count); return g ? { ...t, ...g } : null; }).filter(Boolean);
  s.cf = adjustRules((s.cf || []).map((rule) => (rule.range ? remapRule(rule, axis, at, count) : rule)).filter(Boolean), shift);
  if (s.filter) { const g = remapRange(s.filter, axis, at, count); s.filter = g ? { ...s.filter, ...g, hide: axis === 'col' ? {} : s.filter.hide } : null; }
  if (s.advFilter?.list) { const g = remapRange(s.advFilter.list, axis, at, count); s.advFilter = g ? { ...s.advFilter, list: g } : null; }
  // Frozen panes, print area, print titles and page breaks stay with their rows / columns, as in Excel.
  if (s.freeze) s.freeze = { ...s.freeze, [axis === 'row' ? 'r' : 'c']: remapCount(s.freeze[axis === 'row' ? 'r' : 'c'], at, count) };
  if (s.print && typeof s.print === 'object') {
    const p = { ...s.print };
    if (p.area) { const g = remapRange(p.area, axis, at, count); if (g) p.area = g; else delete p.area; }
    if (p.titles && axis === 'row') { const g = remapRange({ r1: p.titles.r1, r2: p.titles.r2, c1: 0, c2: 0 }, axis, at, count); if (g) p.titles = { ...p.titles, r1: g.r1, r2: g.r2 }; else delete p.titles; }
    if (axis === 'row' && p.rowBreaks) p.rowBreaks = remapList(p.rowBreaks, at, count);
    if (axis === 'col' && p.colBreaks) p.colBreaks = remapList(p.colBreaks, at, count);
    s.print = p;
  }
}

/** Formulas in sheet `sh`'s rules after rows / columns of sheet `sheetName` moved (sh is another sheet). */
export function shiftOtherSheetRules(sh, sheetName, axis, at, count, sheets = null) {
  const shift = { formulaSheet: sh.name, sheetName, axis, at, count, sheets };
  if (sh.validation?.length) sh.validation = adjustRules(sh.validation, shift);
  if (sh.cf?.length) sh.cf = adjustRules(sh.cf, shift);
  if (sh.objects?.length) sh.objects = mapObjectsRefs(sh.objects, (v) => adjustFormula(v, shift));
}

/** Insert (count > 0) or delete (count < 0) rows / columns at `at` in sheet `si`, keeping formulas pointing at the same cells. */
export function shiftAxis(book, si, axis, at, count) {
  const s = book.sheets[si];
  if (axis === 'row') {
    // (concat, not splice(...rows): spreading a big insert into arguments would overflow the stack)
    if (count > 0) { if (at < s.data.length) s.data = s.data.slice(0, at).concat(Array.from({ length: count }, () => []), s.data.slice(at)); } else s.data.splice(at, -count);
  } else {
    for (const row of s.data) {
      if (count > 0) { if (row.length > at) row.splice(at, 0, ...Array(count).fill('')); } else row.splice(at, -count);
    }
  }
  // Data pushed past the last row / column is lost, as Excel won't keep it.
  if (count > 0) {
    if (axis === 'row' && s.data.length > MAX_ROWS) s.data.length = MAX_ROWS;
    if (axis === 'col') for (const row of s.data) if (row.length > MAX_COLS) row.length = MAX_COLS;
  }
  // 3-D references (Sheet1:Sheet3!A1) that span this sheet move too: sheet order tells what they span.
  const sheets = book.sheets.map((x) => x.name);
  shiftSheetFields(s, axis, at, count, s.name, sheets);
  for (const sh of book.sheets) {
    for (const row of sh.data) for (let c = 0; c < row.length; c++) {
      if (row[c][0] === '=') row[c] = adjustFormula(row[c], { formulaSheet: sh.name, sheetName: s.name, axis, at, count, sheets });
    }
    if (sh !== s) shiftOtherSheetRules(sh, s.name, axis, at, count, sheets);
  }
  // Defined names hold sheet-qualified references; move them with the cells too.
  for (const [k, d] of Object.entries(book.names || {})) {
    const ref = adjustFormula(`=${String(d.ref).replace(/^=/, '')}`, { formulaSheet: d.sheet || '', sheetName: s.name, axis, at, count, sheets }).slice(1);
    book.names[k] = { ...d, ref };
  }
  trim(s);
}

/**
 * Rename sheet si: formulas in cells, validation lists and limits, conditional formats and defined names follow,
 * and names kept to that sheet move with it, as do charts' series references (print areas and filters name no sheet).
 */
export function renameSheet(book, si, name) {
  const old = book.sheets[si].name;
  book.sheets[si].name = name;
  const fix = (v) => renameSheetInFormula(v, old, name);
  for (const sh of book.sheets) {
    for (const row of sh.data) for (let c = 0; c < row.length; c++) if (row[c][0] === '=') row[c] = fix(row[c]);
    if (sh.validation?.length) sh.validation = mapRuleFormulas(sh.validation, fix);
    if (sh.cf?.length) sh.cf = mapRuleFormulas(sh.cf, fix);
    if (sh.objects?.length) sh.objects = mapObjectsRefs(sh.objects, fix);
  }
  if (!book.names) return;
  const up = String(old).toUpperCase();
  const names = {};
  for (const [k, d] of Object.entries(book.names)) {
    const own = d?.sheet != null && String(d.sheet).toUpperCase() === up;
    const nd = { ...d, ref: fix(`=${String(d.ref).replace(/^=/, '')}`).slice(1), ...(own ? { sheet: name } : {}) };
    names[own ? scopedNameKey(d.name || k.split('!').pop(), name) : k] = nd;
  }
  book.names = names;
}

/** Delete sheet i: formulas (and defined names) that referred to it show #REF!, as in Excel. */
export function deleteSheetAt(book, i) {
  const name = book.sheets[i].name;
  // A 3-D reference (Sheet1:Sheet3!A1) that ends on the deleted sheet shrinks to the sheets left, as in Excel.
  const sheets = book.sheets.map((x) => x.name);
  const fix = (v) => deleteSheetInFormula(v, name, sheets);
  book.sheets.splice(i, 1);
  for (const sh of book.sheets) {
    for (const row of sh.data) for (let c = 0; c < row.length; c++) if (row[c][0] === '=') row[c] = fix(row[c]);
    if (sh.validation?.length) sh.validation = mapRuleFormulas(sh.validation, fix);
    if (sh.cf?.length) sh.cf = mapRuleFormulas(sh.cf, fix);
    if (sh.objects?.length) sh.objects = mapObjectsRefs(sh.objects, fix);
  }
  const up = String(name).toUpperCase();
  for (const [k, d] of Object.entries(book.names || {})) {
    if (d?.sheet != null && String(d.sheet).toUpperCase() === up) { delete book.names[k]; continue; } // its sheet's own names go with it
    book.names[k] = { ...d, ref: fix(`=${String(d.ref).replace(/^=/, '')}`).slice(1) };
  }
  book.active = Math.max(0, Math.min(book.active || 0, book.sheets.length - 1));
}

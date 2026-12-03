/**
 * Structural workbook changes: insert / delete rows and columns, rename and delete sheets, keeping formulas,
 * formatting, merges and ranges pointing at the same cells. No browser APIs and explicit import extensions, so the
 * server (live co-editing) can replay these exactly as the browser does.
 */
import { adjustFormula, renameSheetInFormula, deleteSheetInFormula } from './formula.js';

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

/** Insert (count > 0) or delete (count < 0) rows / columns at `at` in sheet `si`, keeping formulas pointing at the same cells. */
export function shiftAxis(book, si, axis, at, count) {
  const s = book.sheets[si];
  if (axis === 'row') {
    if (count > 0) s.data.splice(at, 0, ...Array.from({ length: count }, () => []));
    else s.data.splice(at, -count);
    s.rowFmt = remapIndex(s.rowFmt, at, count);
    s.rowH = remapIndex(s.rowH, at, count);
    s.hiddenRows = remapList(s.hiddenRows, at, count);
  } else {
    for (const row of s.data) {
      if (count > 0) { if (row.length > at) row.splice(at, 0, ...Array(count).fill('')); } else row.splice(at, -count);
    }
    s.colFmt = remapIndex(s.colFmt, at, count);
    s.colW = remapIndex(s.colW, at, count);
    s.hiddenCols = remapList(s.hiddenCols, at, count);
  }
  s.fmt = remapKeys(s.fmt, axis, at, count);
  s.notes = remapKeys(s.notes, axis, at, count);
  if (s.comments) s.comments = remapKeys(s.comments, axis, at, count);
  if (s.notesShown) s.notesShown = remapKeys(s.notesShown, axis, at, count);
  if (s.editRanges) s.editRanges = s.editRanges.map((x) => { const g = remapRange(x.range, axis, at, count); return g ? { ...x, range: g } : null; }).filter(Boolean);
  s.links = remapKeys(s.links, axis, at, count);
  s.sparks = Object.fromEntries(Object.entries(remapKeys(s.sparks, axis, at, count))
    .map(([k, sp]) => [k, { ...sp, range: remapRange(sp.range, axis, at, count) }]).filter(([, sp]) => sp.range));
  for (const o of s.objects || []) if (o.range) o.range = remapRange(o.range, axis, at, count) || o.range;
  s.validation = (s.validation || []).map((v) => { const g = remapRange(v.range, axis, at, count); return g ? { ...v, range: g } : null; }).filter(Boolean);
  if (s.outline) {
    const k = axis === 'row' ? 'rows' : 'cols';
    const [a, b] = axis === 'row' ? ['r1', 'r2'] : ['c1', 'c2'];
    s.outline = { ...s.outline, [k]: (s.outline[k] || []).map((gr) => {
      const g = remapRange({ r1: 0, c1: 0, r2: 0, c2: 0, [a]: gr.from, [b]: gr.to }, axis, at, count);
      return g ? { ...gr, from: g[a], to: g[b] } : null;
    }).filter(Boolean) };
  }
  s.merges =s.merges.map((g) => remapRange(g, axis, at, count)).filter((g) => g && (g.r1 !== g.r2 || g.c1 !== g.c2));
  s.cf = s.cf.map((rule) => { const g = remapRange(rule.range, axis, at, count); return g ? { ...rule, range: g } : null; }).filter(Boolean);
  if (s.filter) { const g = remapRange(s.filter, axis, at, count); s.filter = g ? { ...s.filter, ...g, hide: axis === 'col' ? {} : s.filter.hide } : null; }
  for (const sh of book.sheets) {
    for (const row of sh.data) for (let c = 0; c < row.length; c++) {
      if (row[c][0] === '=') row[c] = adjustFormula(row[c], { formulaSheet: sh.name, sheetName: s.name, axis, at, count });
    }
  }
  // Defined names hold sheet-qualified references; move them with the cells too.
  for (const [k, d] of Object.entries(book.names || {})) {
    const ref = adjustFormula(`=${String(d.ref).replace(/^=/, '')}`, { formulaSheet: '', sheetName: s.name, axis, at, count }).slice(1);
    book.names[k] = { ...d, ref };
  }
  trim(s);
}

export function renameSheet(book, si, name) {
  const old = book.sheets[si].name;
  book.sheets[si].name = name;
  for (const sh of book.sheets) for (const row of sh.data) for (let c = 0; c < row.length; c++) if (row[c][0] === '=') row[c] = renameSheetInFormula(row[c], old, name);
  for (const [k, d] of Object.entries(book.names || {})) book.names[k] = { ...d, ref: renameSheetInFormula(`=${String(d.ref).replace(/^=/, '')}`, old, name).slice(1) };
}

/** Delete sheet i: formulas (and defined names) that referred to it show #REF!, as in Excel. */
export function deleteSheetAt(book, i) {
  const name = book.sheets[i].name;
  book.sheets.splice(i, 1);
  for (const sh of book.sheets) for (const row of sh.data) for (let c = 0; c < row.length; c++) if (row[c][0] === '=') row[c] = deleteSheetInFormula(row[c], name);
  for (const [k, d] of Object.entries(book.names || {})) book.names[k] = { ...d, ref: deleteSheetInFormula(`=${String(d.ref).replace(/^=/, '')}`, name).slice(1) };
  book.active = Math.max(0, Math.min(book.active || 0, book.sheets.length - 1));
}

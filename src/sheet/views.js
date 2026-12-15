// View tab logic: pages for Page Layout / Page Break Preview, Zoom to Selection, and Custom Views.
//
// Book addition:  views: [{ id, name, sheet, zoom, viewMode, act, foc, showFormulas, headings, formulaBar, grid, freeze,
//                           hidden?: { rows, cols, filterHide }, print? }]   View → Custom Views

import { autoBreaks } from './layout';
import { t } from '../i18n/core';

/** Page starts along one axis: `from`, automatic breaks (page full) and manual breaks inside (from, to]. */
function starts(size, from, to, room, manual) {
  const auto = autoBreaks(size, from, to, room, manual);
  return [...new Set([from, ...auto, ...manual.filter((i) => i > from && i <= to)])].sort((a, b) => a - b);
}

/**
 * Split the print area into pages, as Excel prints them (down, then over).
 * colSize(c) / rowSize(r) are sheet pixels (0 when hidden). Returns { k, cols, rows, pages } where k is the print
 * scale (Scale to Fit shrinks it), cols / rows are [start, end] groups and pages are { n, r1, r2, c1, c2 }.
 */
export function paginate({ area, colSize, rowSize, ps }) {
  let k = ps.scale / 100;
  if (ps.fitW || ps.fitH) {
    let w = 0; let h = 0;
    for (let c = area.c1; c <= area.c2; c++) w += colSize(c);
    for (let r = area.r1; r <= area.r2; r++) h += rowSize(r);
    k = Math.min(1, ps.fitW ? (ps.areaW * ps.fitW) / Math.max(1, w) : 1, ps.fitH ? (ps.areaH * ps.fitH) / Math.max(1, h) : 1);
  }
  const cs = starts(colSize, area.c1, area.c2, ps.areaW / k, ps.colBreaks || []);
  const rs = starts(rowSize, area.r1, area.r2, ps.areaH / k, ps.rowBreaks || []);
  const cols = cs.map((c, i) => [c, i + 1 < cs.length ? cs[i + 1] - 1 : area.c2]);
  const rows = rs.map((r, i) => [r, i + 1 < rs.length ? rs[i + 1] - 1 : area.r2]);
  const pages = [];
  let n = 0;
  cols.forEach(([c1, c2], ci) => rows.forEach(([r1, r2], ri) => { pages.push({ n: ++n, ri, ci, r1, r2, c1, c2 }); }));
  return { k, cols, rows, pages };
}

/** Zoom to Selection: the zoom (10%–400%) that fits a w × h block (sheet pixels) in the window, headings included. */
export function zoomToFit(w, h, viewW, viewH, headW = 0, headH = 0) {
  const z = Math.min((viewW - headW - 4) / Math.max(1, w + headW), (viewH - headH - 4) / Math.max(1, h + headH));
  return Math.max(0.1, Math.min(4, Math.floor(z * 100) / 100));
}

let vseq = 0;
/** Custom Views → Add: the current window settings, plus hidden rows / filters and print settings if asked for. */
export function captureView(sheet, state, { name, hidden = true, print = true }) {
  return {
    id: `cv${Date.now().toString(36)}${(vseq++).toString(36)}`, name, sheet: sheet.name,
    zoom: state.zoom, viewMode: state.viewMode, act: state.act, foc: state.foc,
    showFormulas: state.showFormulas, headings: state.headings, formulaBar: state.formulaBar,
    grid: sheet.grid !== false, freeze: { ...(sheet.freeze || { r: 0, c: 0 }) },
    ...(hidden ? { hidden: { rows: [...(sheet.hiddenRows || [])], cols: [...(sheet.hiddenCols || [])], filterHide: sheet.filter ? { ...(sheet.filter.hide || {}) } : null } } : {}),
    ...(print ? { print: JSON.parse(JSON.stringify(sheet.print || {})) } : {}),
  };
}
/** Put a custom view's sheet settings back (the editor restores zoom, view and selection itself). */
export function applyViewToSheet(sheet, v) {
  sheet.grid = v.grid !== false;
  sheet.freeze = { ...(v.freeze || { r: 0, c: 0 }) };
  if (v.hidden) {
    sheet.hiddenRows = [...v.hidden.rows];
    sheet.hiddenCols = [...v.hidden.cols];
    if (sheet.filter && v.hidden.filterHide) sheet.filter = { ...sheet.filter, hide: { ...v.hidden.filterHide } };
  }
  if (v.print) sheet.print = JSON.parse(JSON.stringify(v.print));
}

/** Things to list under a sheet in the Navigation pane. */
export function navItems(book, si, nameSheet) {
  const s = book.sheets[si];
  const items = [];
  if (s.filter) items.push({ kind: 'table', label: t('Table'), range: { r1: s.filter.r1, c1: s.filter.c1, r2: s.filter.r2, c2: s.filter.c2 } });
  const count = {};
  for (const o of s.objects || []) {
    const kind = o.type === 'chart' ? 'chart' : o.type === 'image' ? 'image' : 'shape';
    const base = { chart: 'Chart', image: 'Picture', shape: 'Shape', icon: 'Graphic', text: 'TextBox', wordart: 'WordArt' }[o.type] || 'Object';
    count[base] = (count[base] || 0) + 1;
    items.push({ kind, label: o.name || `${t(base)} ${count[base]}`, objId: o.id, hidden: !!o.hidden });
  }
  for (const n of Object.values(book.names || {})) if (nameSheet(n) === s.name) items.push({ kind: 'name', label: n.name, name: n.name });
  return items;
}

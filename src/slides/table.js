// Tables on slides (Table Design and Table Layout tabs). A table lives in a text shape's HTML as
// <table class="pp-tbl ts-… tb-hdr tb-band …">. The style and option classes are drawn by TABLE_CSS; the row,
// column and cell commands work on the table element being edited (browser DOM).

import { xmlEsc } from './pptxParts';

export const TABLE_STYLES = {
  plain: 'No Style, Table Grid',
  light1: 'Light Style 1 - Accent 1',
  light2: 'Light Style 2 - Accent 1',
  medium2: 'Medium Style 2 - Accent 1',
  medium2b: 'Medium Style 2 - Accent 2',
  medium4: 'Medium Style 4 - Accent 1',
  dark1: 'Dark Style 1',
  themed: 'Themed Style 1 - Accent 1',
};
/** PowerPoint's ids for the built-in table styles the editor draws (written as <a:tableStyleId>). */
export const TABLE_STYLE_IDS = {
  plain: '{5940675A-B579-460E-94D1-54222C63F5DA}', light1: '{3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5}', light2: '{69012ECD-51FC-41F1-AA8D-1B2483CD663E}',
  medium2: '{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}', medium2b: '{21E4AEA4-8DFA-4A89-87EB-49C32662AFE8}', medium4: '{69CF1AB2-1976-4502-BF36-3FF5EA218861}',
  dark1: '{E8034E78-7F5D-4C2E-B375-FC64B27BC917}', themed: '{3C2FFA5D-87B4-456A-9821-1D502468CF0F}',
};
// Other common built-in styles, shown as the nearest style here (the file's own id is written back unchanged).
const NEAREST_STYLE = {
  '{2D5ABB26-0587-4C30-8999-92F81FD0307C}': 'plain', // No Style, No Grid
  '{073A0DAA-6AF3-43AB-8588-CEC1D06C72B9}': 'medium2', // Medium Style 2
  '{F5AB1C69-6EDB-4FF4-983F-18BD219EF322}': 'medium2', '{00A15C55-8517-42AA-B614-E9B94910E393}': 'medium2', // Medium Style 2 - Accent 3, 4
  '{7DF18680-E054-41AD-8BC1-D1AEF772440D}': 'medium2', '{93296810-A885-4BE3-A3E7-6D5BEEA58F35}': 'medium2', // Medium Style 2 - Accent 5, 6
  '{9D7B26C5-4107-4FEC-AEDC-1716B250EE53}': 'light1', '{BC89EF96-8CEA-46FF-86C4-4CE0E7609802}': 'light1', // Light Style 1, Light Style 3 - Accent 1
  '{7E9639D4-E3E2-4D34-9284-5A2195B3D0D7}': 'light2', // Light Style 2
  '{B301B821-A1FF-4177-AEE7-76D212191A09}': 'medium4', '{6E25E649-3F16-4E02-A733-19D2CDBF48F0}': 'medium2', // Medium Style 1 / 3 - Accent 1
  '{125E5076-3810-47DD-B79F-674D7AD40C01}': 'dark1', '{0660B408-B3CF-4A94-85FC-2B1E0A45F4A2}': 'dark1', // Dark Style 1 - Accent 1, Dark Style 2
};
/** The editor's table style for a PowerPoint table style id ('plain' when unknown). */
export function tableStyleOf(id) {
  const key = String(id || '').toUpperCase();
  return Object.keys(TABLE_STYLE_IDS).find((k) => TABLE_STYLE_IDS[k] === key) || NEAREST_STYLE[key] || (key ? 'medium2' : 'plain');
}
/** Table Style Options from <a:tblPr> flags, as table classes. */
export const TABLE_FLAGS = { firstRow: 'tb-hdr', lastRow: 'tb-total', bandRow: 'tb-band', firstCol: 'tb-first', lastCol: 'tb-last', bandCol: 'tb-bandc' };
export const TABLE_OPTIONS ={ 'tb-hdr': 'Header Row', 'tb-total': 'Total Row', 'tb-band': 'Banded Rows', 'tb-first': 'First Column', 'tb-last': 'Last Column', 'tb-bandc': 'Banded Columns' };
export const NEW_TABLE_CLASS = 'pp-tbl ts-medium2 tb-hdr tb-band';
export const tableClasses = () => ['pp-tbl', ...Object.keys(TABLE_STYLES).map((k) => `ts-${k}`), ...Object.keys(TABLE_OPTIONS)];

const A = 'var(--pp-accent, #156082)';
const A2 = 'var(--pp-accent2, #E97132)';
const tint = (c, p) => `color-mix(in srgb, ${c} ${p}%, white)`;
/** CSS for the table styles and options (part of the slide CSS, so it prints and shows the same). */
export const TABLE_CSS = `
.pp-text table.pp-tbl{border-collapse:collapse;}
.pp-text table.pp-tbl td,.pp-text table.pp-tbl th{border:1px solid transparent;padding:4px 8px;}
.pp-text table.ts-plain td,.pp-text table.ts-plain th{border-color:#000;}
.pp-text table.ts-light1 td,.pp-text table.ts-light1 th{border-color:transparent;border-top:1px solid ${A};border-bottom:1px solid ${A};}
.pp-text table.ts-light1.tb-band tr:nth-child(even)>*{background:${tint(A, 18)};}
.pp-text table.ts-light2 td,.pp-text table.ts-light2 th{border-color:${A};}
.pp-text table.ts-light2.tb-hdr tr:first-child>*{background:${A};color:#fff;}
.pp-text table.ts-medium2 td,.pp-text table.ts-medium2 th{border-color:#fff;background:${tint(A, 22)};color:#000;}
.pp-text table.ts-medium2.tb-band tr:nth-child(even)>*{background:${tint(A, 42)};}
.pp-text table.ts-medium2.tb-hdr tr:first-child>*{background:${A};color:#fff;font-weight:bold;}
.pp-text table.ts-medium2b td,.pp-text table.ts-medium2b th{border-color:#fff;background:${tint(A2, 22)};color:#000;}
.pp-text table.ts-medium2b.tb-band tr:nth-child(even)>*{background:${tint(A2, 42)};}
.pp-text table.ts-medium2b.tb-hdr tr:first-child>*{background:${A2};color:#fff;font-weight:bold;}
.pp-text table.ts-medium4 td,.pp-text table.ts-medium4 th{border-color:${A};background:${tint(A, 12)};}
.pp-text table.ts-medium4.tb-band tr:nth-child(even)>*{background:${tint(A, 30)};}
.pp-text table.ts-medium4.tb-hdr tr:first-child>*{background:${tint(A, 30)};font-weight:bold;}
.pp-text table.ts-dark1 td,.pp-text table.ts-dark1 th{border-color:#fff;background:#404040;color:#fff;}
.pp-text table.ts-dark1.tb-band tr:nth-child(even)>*{background:#595959;}
.pp-text table.ts-dark1.tb-hdr tr:first-child>*{background:#000;font-weight:bold;}
.pp-text table.ts-themed td,.pp-text table.ts-themed th{border-color:#fff;background:${A};color:#fff;}
.pp-text table.ts-themed.tb-band tr:nth-child(even)>*{background:${tint(A, 75)};}
.pp-text table.ts-themed.tb-hdr tr:first-child>*{border-bottom:3px solid #fff;font-weight:bold;}
.pp-text table.pp-tbl.tb-bandc tr>*:nth-child(even){filter:brightness(0.93);}
.pp-text table.pp-tbl.tb-first tr>*:first-child{font-weight:bold;}
.pp-text table.pp-tbl.tb-last tr>*:last-child{font-weight:bold;}
.pp-text table.pp-tbl.tb-total tr:last-child>*{font-weight:bold;border-top:2px solid currentColor;}
`;

/**
 * Fill and text colour of cell (r, c) under a table style, for .pptx export (where the look has to be written out).
 * `n` = { rows, cols }; returns { fill: hex | null, color: hex | null, bold }.
 */
export function styleCell(cls, r, c, n, theme) {
  const has = (k) => cls.includes(k);
  const style = Object.keys(TABLE_STYLES).find((k) => has(`ts-${k}`));
  const mix = (hex, p) => {
    const v = parseInt(hex.slice(1), 16);
    const ch = (s) => Math.round(((v >> s) & 255) * (p / 100) + 255 * (1 - p / 100));
    return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`;
  };
  const acc = theme.accent; const acc2 = theme.accent2;
  const band = has('tb-band') && r % 2 === 1;
  const head = has('tb-hdr') && r === 0;
  let out = { fill: null, color: null, bold: false };
  if (style === 'medium2' || style === 'medium2b') {
    const a = style === 'medium2' ? acc : acc2;
    out = head ? { fill: a, color: '#FFFFFF', bold: true } : { fill: mix(a, band ? 42 : 22), color: '#000000', bold: false };
  } else if (style === 'medium4') out = { fill: mix(acc, head || band ? 30 : 12), color: null, bold: head };
  else if (style === 'dark1') out = { fill: head ? '#000000' : band ? '#595959' : '#404040', color: '#FFFFFF', bold: head };
  else if (style === 'themed') out = { fill: band && !head ? mix(acc, 75) : acc, color: '#FFFFFF', bold: head };
  else if (style === 'light2') out = head ? { fill: acc, color: '#FFFFFF', bold: true } : out;
  else if (style === 'light1') out = band ? { fill: mix(acc, 18), color: null, bold: false } : out;
  if ((has('tb-first') && c === 0) || (has('tb-last') && c === n.cols - 1) || (has('tb-total') && r === n.rows - 1)) out.bold = true;
  return out;
}

/* ---------------- Cell grid (browser DOM) ---------------- */

/** The table as a grid: grid[r][c] is the cell covering that position (spans repeat the same cell). */
export function gridOf(table) {
  const grid = [];
  [...table.rows].forEach((tr, r) => {
    grid[r] = grid[r] || [];
    let c = 0;
    for (const cell of tr.cells) {
      while (grid[r][c]) c += 1;
      for (let dr = 0; dr < (cell.rowSpan || 1); dr += 1) for (let dc = 0; dc < (cell.colSpan || 1); dc += 1) {
        grid[r + dr] = grid[r + dr] || [];
        grid[r + dr][c + dc] = cell;
      }
      c += cell.colSpan || 1;
    }
  });
  const cols = Math.max(0, ...grid.map((row) => row.length));
  return { grid, rows: grid.length, cols };
}
export function posOf(grid, cell) {
  for (let r = 0; r < grid.length; r += 1) { const c = grid[r].indexOf(cell); if (c >= 0) return { r, c }; }
  return null;
}
const newCell = (doc, like) => { const td = doc.createElement(like?.tagName === 'TH' ? 'th' : 'td'); td.innerHTML = '<br>'; if (like?.getAttribute('style')) td.setAttribute('style', like.getAttribute('style')); return td; };

/** Insert a row above or below the row of `cell`. */
export function insertRow(table, cell, below) {
  const { grid, cols } = gridOf(table);
  const p = posOf(grid, cell);
  const at = below ? p.r + (cell.rowSpan || 1) : p.r; // new row index
  const doc = table.ownerDocument;
  const tr = doc.createElement('tr');
  const seen = new Set();
  for (let c = 0; c < cols; c += 1) {
    const above = grid[at - 1]?.[c]; const under = grid[at]?.[c];
    if (above && above === under) { if (!seen.has(above)) { above.rowSpan = (above.rowSpan || 1) + 1; seen.add(above); } continue; } // a span crossing the new row grows
    const like = grid[below ? at - 1 : at]?.[c];
    const td = newCell(doc, like?.tagName === 'TH' && at > 0 ? null : like);
    tr.appendChild(td);
  }
  const ref = table.rows[at];
  if (ref) ref.parentNode.insertBefore(tr, ref); else table.rows[table.rows.length - 1].parentNode.appendChild(tr);
  return tr;
}
/** Insert a column left or right of the column of `cell`. */
export function insertCol(table, cell, right) {
  const { grid, rows } = gridOf(table);
  const p = posOf(grid, cell);
  const at = right ? p.c + (cell.colSpan || 1) : p.c;
  const doc = table.ownerDocument;
  const seen = new Set();
  for (let r = 0; r < rows; r += 1) {
    const left = grid[r][at - 1]; const here = grid[r][at];
    if (left && left === here) { if (!seen.has(left)) { left.colSpan = (left.colSpan || 1) + 1; seen.add(left); } continue; }
    if (here && posOf(grid, here).r !== r) continue; // covered by a row span from above
    const td = newCell(doc, here || left);
    const tr = table.rows[r];
    const before = [...tr.cells].find((x) => posOf(grid, x).c >= at) || null;
    tr.insertBefore(td, before);
  }
}
/** Delete the rows that the given cells are in. */
export function deleteRows(table, cells) {
  const { grid } = gridOf(table);
  const rows = new Set();
  cells.forEach((cell) => { const p = posOf(grid, cell); for (let k = 0; k < (cell.rowSpan || 1); k += 1) rows.add(p.r + k); });
  [...rows].sort((a, b) => b - a).forEach((r) => {
    for (const cell of new Set(grid[r])) {
      const p = posOf(grid, cell);
      if ((cell.rowSpan || 1) > 1) {
        if (p.r === r && table.rows[r + 1]) { // move the spanning cell down a row
          cell.rowSpan -= 1;
          const next = table.rows[r + 1];
          const after = [...next.cells].find((x) => posOf(grid, x).c > p.c);
          next.insertBefore(cell, after || null);
        } else if (p.r !== r) cell.rowSpan -= 1;
      }
    }
    table.rows[r]?.remove();
  });
  if (!table.rows.length) table.remove();
}
/** Delete the columns that the given cells are in. */
export function deleteCols(table, cells) {
  const { grid } = gridOf(table);
  const cols = new Set();
  cells.forEach((cell) => { const p = posOf(grid, cell); for (let k = 0; k < (cell.colSpan || 1); k += 1) cols.add(p.c + k); });
  const done = new Set();
  grid.forEach((row) => row.forEach((cell, c) => {
    if (!cols.has(c) || done.has(cell)) return;
    const p = posOf(grid, cell);
    const span = cell.colSpan || 1;
    let gone = 0;
    for (let k = 0; k < span; k += 1) if (cols.has(p.c + k)) gone += 1;
    done.add(cell);
    if (gone >= span) cell.remove(); else cell.colSpan = span - gone;
  }));
  [...table.rows].forEach((tr) => { if (!tr.cells.length) tr.remove(); });
  if (!table.rows.length) table.remove();
}
/** Merge the cells (their bounding rectangle) into the first one. */
export function mergeCells(table, cells) {
  if (cells.length < 2) return null;
  const { grid } = gridOf(table);
  let r1 = Infinity; let c1 = Infinity; let r2 = -1; let c2 = -1;
  cells.forEach((cell) => { const p = posOf(grid, cell); r1 = Math.min(r1, p.r); c1 = Math.min(c1, p.c); r2 = Math.max(r2, p.r + (cell.rowSpan || 1) - 1); c2 = Math.max(c2, p.c + (cell.colSpan || 1) - 1); });
  const first = grid[r1][c1];
  const parts = [];
  const seen = new Set();
  for (let r = r1; r <= r2; r += 1) for (let c = c1; c <= c2; c += 1) {
    const cell = grid[r][c];
    if (!cell || seen.has(cell)) continue;
    seen.add(cell);
    if (cell.textContent.trim()) parts.push(cell.innerHTML);
    if (cell !== first) cell.remove();
  }
  first.innerHTML = parts.join('<br>') || '<br>';
  first.colSpan = c2 - c1 + 1;
  first.rowSpan = r2 - r1 + 1;
  if (first.colSpan === 1) first.removeAttribute('colspan');
  if (first.rowSpan === 1) first.removeAttribute('rowspan');
  [...table.rows].forEach((tr) => { if (!tr.cells.length) tr.remove(); });
  return first;
}
/** Split a cell into `cols` × `rows` cells (a merged cell splits back into its own area first). */
export function splitCell(table, cell, cols, rows) {
  const doc = table.ownerDocument;
  let { grid } = gridOf(table);
  const p = posOf(grid, cell);
  const spanC = cell.colSpan || 1; const spanR = cell.rowSpan || 1;
  // widen or heighten the table where the cell is smaller than the split
  for (let k = spanC; k < cols; k += 1) {
    ({ grid } = gridOf(table));
    for (let r = 0; r < grid.length; r += 1) {
      const x = grid[r][p.c];
      if (x && x !== cell && posOf(grid, x).r === r && !(r > p.r && r < p.r + spanR)) x.colSpan = (x.colSpan || 1) + 1;
    }
    cell.colSpan = (cell.colSpan || 1) + 1;
  }
  for (let k = spanR; k < rows; k += 1) {
    ({ grid } = gridOf(table));
    const tr = doc.createElement('tr');
    table.rows[p.r + (cell.rowSpan || 1) - 1].after(tr);
    for (const x of new Set(grid[p.r + (cell.rowSpan || 1) - 1])) if (x !== cell) x.rowSpan = (x.rowSpan || 1) + 1;
    cell.rowSpan = (cell.rowSpan || 1) + 1;
  }
  // now the cell covers W × H; give each part its own cell
  const W = cell.colSpan || 1; const H = cell.rowSpan || 1;
  const bw = Math.floor(W / cols); const bh = Math.floor(H / rows);
  ({ grid } = gridOf(table));
  const html = cell.innerHTML;
  cell.removeAttribute('colspan'); cell.removeAttribute('rowspan');
  const made = [];
  for (let i = 0; i < rows; i += 1) {
    const r = p.r + i * bh;
    const tr = table.rows[r];
    for (let j = 0; j < cols; j += 1) {
      const c = p.c + j * bw;
      const part = i === 0 && j === 0 ? cell : newCell(doc, cell);
      if (part !== cell) {
        const after = [...tr.cells].filter((x) => x !== part).find((x) => { const q = posOf(grid, x); return q && q.r === r && q.c > c; });
        tr.insertBefore(part, after || null);
      }
      const cw = j === cols - 1 ? W - j * bw : bw; const ch = i === rows - 1 ? H - i * bh : bh;
      if (cw > 1) part.colSpan = cw; if (ch > 1) part.rowSpan = ch;
      made.push(part);
    }
  }
  cell.innerHTML = html;
  return made;
}
/** Equal column widths (Distribute Columns) or row heights (Distribute Rows). */
export function distribute(table, what, shapeH) {
  const { grid, rows, cols } = gridOf(table);
  if (what === 'cols') {
    const w = `${Math.round((100 / cols) * 100) / 100}%`;
    grid[0].forEach((cell, c) => { if (posOf(grid, cell).c === c && (cell.colSpan || 1) === 1) cell.style.width = w; });
  } else {
    const h = `${Math.max(24, Math.floor((shapeH - 10) / rows))}px`;
    [...table.rows].forEach((tr) => [...tr.cells].forEach((cell) => { if ((cell.rowSpan || 1) === 1) cell.style.height = h; }));
  }
}
/** Borders on the selected cells: all, outside, inside, none, or one side. */
export function setBorders(table, cells, kind, css) {
  const { grid } = gridOf(table);
  const ps = cells.map((c) => ({ cell: c, ...posOf(grid, c) }));
  const r1 = Math.min(...ps.map((x) => x.r)); const c1 = Math.min(...ps.map((x) => x.c));
  const r2 = Math.max(...ps.map((x) => x.r + (x.cell.rowSpan || 1) - 1)); const c2 = Math.max(...ps.map((x) => x.c + (x.cell.colSpan || 1) - 1));
  for (const { cell, r, c } of ps) {
    const er = r + (cell.rowSpan || 1) - 1; const ec = c + (cell.colSpan || 1) - 1;
    const sides = {
      all: ['top', 'right', 'bottom', 'left'], none: ['top', 'right', 'bottom', 'left'],
      outside: [r === r1 && 'top', ec === c2 && 'right', er === r2 && 'bottom', c === c1 && 'left'].filter(Boolean),
      inside: [r > r1 && 'top', ec < c2 && 'right', er < r2 && 'bottom', c > c1 && 'left'].filter(Boolean),
      top: r === r1 ? ['top'] : [], bottom: er === r2 ? ['bottom'] : [], left: c === c1 ? ['left'] : [], right: ec === c2 ? ['right'] : [],
    }[kind] || [];
    sides.forEach((sd) => { cell.style.setProperty(`border-${sd}`, kind === 'none' ? '1px solid transparent' : css); });
  }
}

/* ---------------- .pptx export ---------------- */

const xe = (t) => xmlEsc(t);
const hx = (c) => { const m = /#?([0-9a-f]{6})/i.exec(c || ''); return m ? m[1].toUpperCase() : null; };
const cssColor = (v) => {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(v || '');
  if (m) return `#${[m[1], m[2], m[3]].map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
  return /^#[0-9a-f]{6}$/i.test(v || '') ? v : null;
};
/**
 * A slide table as a PowerPoint table (<p:graphicFrame> with <a:tbl>), so it stays a real, editable table:
 * merged cells, cell fills (explicit or from the table style), text colour and bold, alignment.
 */
/**
 * A cell's text as paragraphs of formatted runs: [[{ t, b, i, u, s, color, pt, font }]]. Bold, italic, underline,
 * strike, colour, size and font come from the tags and inline styles around each piece of text.
 */
function cellParagraphs(cell) {
  const paras = [[]];
  const BLOCK = /^(P|DIV|LI|H[1-6])$/;
  const walk = (node, f) => {
    for (const n of node.childNodes) {
      if (n.nodeType === 3) { if (n.nodeValue) paras[paras.length - 1].push({ ...f, t: n.nodeValue }); continue; }
      if (n.nodeType !== 1) continue;
      if (n.tagName === 'BR') { paras.push([]); continue; }
      const g = { ...f };
      if (/^(B|STRONG|TH)$/.test(n.tagName) || /^(bold|[6-9]00)$/.test(n.style?.fontWeight || '')) g.b = true;
      if (/^(I|EM)$/.test(n.tagName) || n.style?.fontStyle === 'italic') g.i = true;
      if (n.tagName === 'U' || /underline/.test(n.style?.textDecoration || '')) g.u = true;
      if (/^(S|STRIKE|DEL)$/.test(n.tagName) || /line-through/.test(n.style?.textDecoration || '')) g.s = true;
      const c = cssColor(n.style?.color); if (c) g.color = c;
      const pt = /^([\d.]+)pt$/.exec(n.style?.fontSize || '')?.[1] || (/^([\d.]+)px$/.exec(n.style?.fontSize || '')?.[1] * 0.75);
      if (pt) g.pt = Number(pt);
      const font = (n.style?.fontFamily || '').split(',')[0].replace(/['"]/g, '').trim(); if (font) g.font = font;
      const block = BLOCK.test(n.tagName);
      if (block && paras[paras.length - 1].length) paras.push([]);
      walk(n, g);
      if (block) paras.push([]);
    }
  };
  walk(cell, {});
  while (paras.length > 1 && !paras[paras.length - 1].length) paras.pop();
  return paras;
}

export function tableFrameXml(table, s, theme, { sid, name, E, sizePt }) {
  const { grid, rows, cols } = gridOf(table);
  if (!rows || !cols) return '';
  const cls = table.getAttribute('class') || '';
  const rowH = Math.floor(E(s.h) / rows);
  // Column widths: from the first row's cell widths (in %), else equal.
  const pcts = Array.from({ length: cols }, (_, c) => {
    const cell = grid[0]?.[c];
    if (!cell || (cell.colSpan || 1) > 1) return null;
    const w = /^([\d.]+)%$/.exec(cell.style.width || '')?.[1];
    return w ? Number(w) : null;
  });
  const known = pcts.filter((x) => x != null);
  const rest = Math.max(0, 100 - known.reduce((a, b) => a + b, 0));
  const fill = known.length < cols ? rest / (cols - known.length) : 0;
  const shares = pcts.map((x) => (x != null ? x : fill));
  const sum = shares.reduce((a, b) => a + b, 0) || 1;
  const colWs = shares.map((x) => Math.floor((E(s.w) * x) / sum));
  const cellXml = (cell, r, c) => {
    const st = styleCell(cls, r, c, { rows, cols }, theme);
    const fill = cssColor(cell.style.backgroundColor) || st.fill;
    const color = cssColor(cell.style.color) || st.color;
    const algn = { center: 'ctr', right: 'r', justify: 'just' }[cell.style.textAlign] || null;
    const anchor = { middle: 'ctr', bottom: 'b' }[cell.style.verticalAlign] || null;
    const bold = st.bold || cell.tagName === 'TH';
    // Each run keeps its own formatting (bold, italic, underline, colour, size, font), over the cell's and style's.
    const runXml = (r) => {
      const c = r.color || color;
      const sz = Math.round((r.pt || sizePt) * 100);
      return `<a:r><a:rPr lang="en-US" sz="${sz}"${bold || r.b ? ' b="1"' : ''}${r.i ? ' i="1"' : ''}${r.u ? ' u="sng"' : ''}${r.s ? ' strike="sngStrike"' : ''} dirty="0">${c ? `<a:solidFill><a:srgbClr val="${hx(c)}"/></a:solidFill>` : ''}${r.font ? `<a:latin typeface="${xe(r.font)}"/>` : ''}</a:rPr><a:t>${xe(r.t)}</a:t></a:r>`;
    };
    const paras = cellParagraphs(cell).map((runs) => `<a:p>${algn ? `<a:pPr algn="${algn}"/>` : ''}${runs.length ? runs.map(runXml).join('') : `<a:endParaRPr lang="en-US" sz="${Math.round(sizePt * 100)}"/>`}</a:p>`).join('');
    const span = `${(cell.colSpan || 1) > 1 ? ` gridSpan="${cell.colSpan}"` : ''}${(cell.rowSpan || 1) > 1 ? ` rowSpan="${cell.rowSpan}"` : ''}`;
    const ln = (side) => { const v = cell.style.getPropertyValue(`border-${side}`); const col = cssColor(v.replace(/^.*?(rgb|#)/, '$1')); if (!v || !col || /transparent/.test(v)) return ''; const pt = /([\d.]+)pt/.exec(v)?.[1]; const w = pt ? Number(pt) / 0.75 : Number(/([\d.]+)px/.exec(v)?.[1] || 1); return `<a:ln${{ left: 'L', right: 'R', top: 'T', bottom: 'B' }[side]} w="${Math.round(w * 9525)}"><a:solidFill><a:srgbClr val="${hx(col)}"/></a:solidFill></a:ln${{ left: 'L', right: 'R', top: 'T', bottom: 'B' }[side]}>`; };
    return `<a:tc${span}><a:txBody><a:bodyPr/><a:lstStyle/>${paras}</a:txBody><a:tcPr${anchor ? ` anchor="${anchor}"` : ''}>${['left', 'right', 'top', 'bottom'].map(ln).join('')}${fill ? `<a:solidFill><a:srgbClr val="${hx(fill)}"/></a:solidFill>` : ''}</a:tcPr></a:tc>`;
  };
  const trs = [];
  for (let r = 0; r < rows; r += 1) {
    let tcs = '';
    for (let c = 0; c < cols; c += 1) {
      const cell = grid[r][c];
      if (!cell) { tcs += '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc>'; continue; }
      const p = posOf(grid, cell);
      if (p.r === r && p.c === c) tcs += cellXml(cell, r, c);
      else tcs += `<a:tc${p.r !== r ? ' vMerge="1"' : ''}${p.c !== c ? ' hMerge="1"' : ''}><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc>`;
    }
    trs.push(`<a:tr h="${rowH}">${tcs}</a:tr>`);
  }
  const has = (c) => cls.split(/\s+/).includes(c);
  const flags = Object.entries(TABLE_FLAGS).map(([attr, c]) => (has(c) ? ` ${attr}="1"` : '')).join('');
  // The table style: the file's own style id while the table keeps the style it came with, else the one chosen here.
  const style = Object.keys(TABLE_STYLES).find((k) => has(`ts-${k}`)) || 'plain';
  const styleId = s.tblStyle && tableStyleOf(s.tblStyle) === style && /^\{[0-9A-F-]{36}\}$/i.test(s.tblStyle) ? s.tblStyle : TABLE_STYLE_IDS[style];
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${sid}" name="${xe(name)}"${s.hidden ? ' hidden="1"' : ''}/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${E(s.x)}" y="${E(s.y)}"/><a:ext cx="${E(s.w)}" cy="${E(s.h)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr${flags}><a:tableStyleId>${styleId}</a:tableStyleId></a:tblPr><a:tblGrid>${colWs.map((w) => `<a:gridCol w="${w}"/>`).join('')}</a:tblGrid>${trs.join('')}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

// Structural edits of the document page (no React): tables as a grid of cells, changing a paragraph's tag without
// losing what identifies it, and keeping footnotes / endnotes in step with their references.
import { toRoman, newId } from './refs';

/* ----- Tables -----
   A table is handled as a grid of cells: { el, r, c, rs, cs } (row, column, row span, column span), with `rows`
   the row elements in order (null for a row still to be made) and `n` the number of rows. Changes are made on the
   grid and written back to the rows, so merged cells stay whole. New cells have no element yet (`el: null`, `tag`). */

/** The grid of `table`. */
export function tableModel(table) {
  const cells = [];
  const occ = [];
  const rows = [...table.rows];
  rows.forEach((tr, r) => {
    occ[r] ||= [];
    let c = 0;
    for (const td of tr.cells) {
      while (occ[r][c]) c++;
      const cell = { el: td, r, c, rs: Math.max(1, Math.min(td.rowSpan || 1, rows.length - r)), cs: Math.max(1, td.colSpan || 1) };
      cells.push(cell);
      for (let dr = 0; dr < cell.rs; dr++) for (let dc = 0; dc < cell.cs; dc++) (occ[r + dr] ||= [])[c + dc] = cell;
      c += cell.cs;
    }
  });
  return { cells, rows, n: rows.length, gone: [], table };
}

/** Write the grid back to the table's rows (making new rows and cells, removing deleted rows). */
export function writeTable(m, table = m.table) {
  const doc = table.ownerDocument;
  for (const tr of m.gone || []) tr.remove();
  const rows = [...m.rows];
  rows.forEach((tr, r) => {
    if (tr) return;
    const nt = doc.createElement('tr');
    const prev = rows.slice(0, r).reverse().find(Boolean);
    const next = rows.slice(r + 1).find(Boolean);
    if (prev) prev.after(nt); else if (next) next.before(nt); else (table.tBodies[0] || table).append(nt);
    rows[r] = nt;
  });
  for (let r = rows.length; r < m.n; r++) { const tr = doc.createElement('tr'); rows[r - 1].after(tr); rows.push(tr); }
  m.rows = rows;
  rows.forEach((tr, r) => {
    const mine = m.cells.filter((x) => x.r === r).sort((a, b) => a.c - b.c);
    tr.replaceChildren(...mine.map((x) => {
      if (!x.el) x.el = Object.assign(doc.createElement(x.tag || 'td'), { innerHTML: '<br>' });
      if (x.cs > 1) x.el.colSpan = x.cs; else x.el.removeAttribute('colspan');
      if (x.rs > 1) x.el.rowSpan = x.rs; else x.el.removeAttribute('rowspan');
      return x.el;
    }));
  });
}

const gridWidth = (m) => m.cells.reduce((w, x) => Math.max(w, x.c + x.cs), 0);
/** The cell covering grid position (r, c), if any. */
export const cellAt = (m, r, c) => m.cells.find((x) => x.r <= r && r < x.r + x.rs && x.c <= c && c < x.c + x.cs) || null;
const newCell = (like, r, c, rs, cs) => ({ el: null, tag: like?.el?.tagName === 'TH' || like?.tag === 'th' ? 'th' : 'td', r, c, rs, cs });

/**
 * A new row at grid row `at` (0…n), shaped like row `ref`: cells spanning across the new row's place grow by a
 * row; elsewhere new cells as wide as the reference row's.
 */
export function gridInsertRow(m, at, ref) {
  const across = (x) => x.r < at && x.r + x.rs > at;
  const refCells = m.cells.filter((x) => x.r <= ref && ref < x.r + x.rs);
  const add = [];
  for (const x of refCells) if (!across(x)) add.push(newCell(null, at, x.c, 1, x.cs)); // a new row is body cells
  for (const x of m.cells) { if (across(x)) x.rs += 1; else if (x.r >= at) x.r += 1; }
  const w = gridWidth(m);
  for (let c = 0; c < w; c++) if (!cellAt(m, at, c) && !add.some((y) => y.c <= c && c < y.c + y.cs)) add.push(newCell(null, at, c, 1, 1));
  m.cells.push(...add);
  m.rows.splice(at, 0, null);
  m.n += 1;
  return add;
}

/** Delete grid row `r`: cells only in it go; a taller cell starting there moves down a row, one row shorter. */
export function gridDeleteRow(m, r) {
  m.cells = m.cells.filter((x) => {
    if (x.r === r) { if (x.rs === 1) return false; x.rs -= 1; return true; }
    if (x.r < r && x.r + x.rs > r) x.rs -= 1;
    else if (x.r > r) x.r -= 1;
    return true;
  });
  const [tr] = m.rows.splice(r, 1);
  if (tr) m.gone.push(tr);
  m.n -= 1;
}

/**
 * A new column at grid column `at`, shaped like column `ref`: cells spanning across its place grow by a column;
 * elsewhere new cells as tall as the reference column's.
 */
export function gridInsertCol(m, at, ref) {
  const across = (x) => x.c < at && x.c + x.cs > at;
  const refCells = m.cells.filter((x) => x.c <= ref && ref < x.c + x.cs);
  const add = [];
  for (const x of refCells) if (!across(x)) add.push(newCell(x, x.r, at, x.rs, 1));
  for (const x of m.cells) { if (across(x)) x.cs += 1; else if (x.c >= at) x.c += 1; }
  for (let r = 0; r < m.n; r++) if (!cellAt(m, r, at) && !add.some((y) => y.r <= r && r < y.r + y.rs)) add.push(newCell(null, r, at, 1, 1));
  m.cells.push(...add);
  return add;
}

/** Delete grid column `c`: cells only in it go; wider cells lose a column. Rows left with no cell at all go too. */
export function gridDeleteCol(m, c) {
  m.cells = m.cells.filter((x) => {
    if (x.c <= c && c < x.c + x.cs) { if (x.cs === 1) return false; x.cs -= 1; return true; }
    if (x.c > c) x.c -= 1;
    return true;
  });
  for (let r = m.n - 1; r >= 0; r--) if (!m.cells.some((x) => x.r <= r && r < x.r + x.rs)) gridDeleteRow(m, r);
}

/**
 * Insert / delete rows and columns around the cells `rect` covers ({ r0, r1, c0, c1 }, whole merged cells), as
 * Table → Insert Above / Below / Left / Right and Delete Rows / Columns do. Returns the cell for the caret (or null).
 */
export function gridRowCol(m, op, rect) {
  const { r0, r1, c0, c1 } = rect;
  if (op === 'rowAbove') { const add = gridInsertRow(m, r0, r0); return cellAt(m, r0, c0) || add[0] || null; }
  if (op === 'rowBelow') { const add = gridInsertRow(m, r1 + 1, r1); return cellAt(m, r1 + 1, c0) || add[0] || null; }
  if (op === 'colLeft') { const add = gridInsertCol(m, c0, c0); return cellAt(m, r0, c0) || add[0] || null; }
  if (op === 'colRight') { const add = gridInsertCol(m, c1 + 1, c1); return cellAt(m, r0, c1 + 1) || add[0] || null; }
  if (op === 'delRow') {
    for (let r = r1; r >= r0; r--) gridDeleteRow(m, r);
    return m.n ? cellAt(m, Math.min(r0, m.n - 1), c0) || m.cells[0] || null : null;
  }
  if (op === 'delCol') {
    for (let c = c1; c >= c0; c--) gridDeleteCol(m, c);
    return m.cells.length ? cellAt(m, Math.min(r0, m.n - 1), Math.max(0, c0 - 1)) || m.cells[0] : null;
  }
  return null;
}

/* ----- Paragraph tags ----- */

/**
 * Give `el` another tag (a paragraph becoming a heading, a list item a paragraph, a list another kind of list),
 * keeping every attribute: its id (a cross-reference or contents target), its co-editing block id (data-bid: a
 * new one would make the room delete and re-insert the paragraph), data-* settings and classes. Attributes only
 * list items and numbered lists have are left behind. The caller fixes the style classes.
 */
export function retagEl(el, tag) {
  const n = el.ownerDocument.createElement(tag);
  for (const a of [...el.attributes]) {
    if (a.name === 'value' && n.tagName !== 'LI') continue;
    if ((a.name === 'start' || a.name === 'reversed') && n.tagName !== 'OL') continue;
    n.setAttribute(a.name, a.value);
  }
  n.append(...el.childNodes);
  el.replaceWith(n);
  return n;
}

/* ----- Footnotes and endnotes ----- */

/**
 * Footnotes (1, 2, 3) and endnotes (i, ii, iii) follow their references in `root`, their notes in order at the end.
 * A note whose reference is gone (cut, to be pasted elsewhere) is kept in `orphans` (id → note) for the session,
 * not in the page, and comes back with its text when the reference reappears; a copied reference gets a copy of
 * its note. Returns true when it changed anything.
 */
export function syncNotes(root, orphans = new Map()) {
  const doc = root.ownerDocument;
  let dirty = false;
  const setText = (node, t) => { if (node && node.textContent !== t) { node.textContent = t; dirty = true; } };
  const stash = (c) => { if (c.id) orphans.set(c.id, c); c.remove(); dirty = true; };
  const byId = (id) => [...root.querySelectorAll('.doc-notes > .fn-note')].find((x) => x.id === id) || null;
  for (const kind of ['fn', 'en']) {
    const refs = [...root.querySelectorAll(`sup.${kind}-ref`)].filter((r) => !r.closest('.doc-notes'));
    let box = root.querySelector(`:scope > div.doc-notes.${kind}-notes`);
    if (!refs.length) { if (box) { [...box.children].forEach(stash); box.remove(); dirty = true; } continue; }
    if (!box) {
      box = Object.assign(doc.createElement('div'), { className: `doc-notes ${kind}-notes` });
      const enBox = root.querySelector(':scope > div.doc-notes.en-notes');
      if (kind === 'fn' && enBox) enBox.before(box); else root.append(box);
      dirty = true;
    }
    const keep = new Set();
    refs.forEach((r, i) => {
      const label = kind === 'fn' ? String(i + 1) : toRoman(i + 1);
      const a = r.querySelector('a');
      setText(a, label);
      let id = (a?.getAttribute('href') || '').slice(1);
      if (!id) return;
      if (!r.id) { r.id = `${id}r`; dirty = true; } // pasting can drop it: the note's back link needs it
      let note = byId(id) || orphans.get(id) || null;
      if (note && keep.has(note)) {
        // A second reference to the same note (copied and pasted): it gets a note of its own, with the same text.
        id = newId(kind);
        a.setAttribute('href', `#${id}`);
        r.id = `${id}r`;
        note = note.cloneNode(true);
        note.id = id;
        note.querySelector('a.fn-back')?.setAttribute('href', `#${r.id}`);
        dirty = true;
      }
      if (note && orphans.get(id) === note) { orphans.delete(id); note.querySelector('a.fn-back')?.setAttribute('href', `#${r.id}`); dirty = true; }
      if (!note) {
        note = Object.assign(doc.createElement('p'), { className: 'fn-note', id });
        const back = Object.assign(doc.createElement('a'), { className: 'fn-back', textContent: label });
        back.setAttribute('href', `#${r.id}`);
        note.append(back, ' ');
        dirty = true;
      }
      setText(note.querySelector('a.fn-back'), label);
      keep.add(note);
      if (box.children[i] !== note) { box.insertBefore(note, box.children[i] || null); dirty = true; }
    });
    [...box.children].forEach((c) => { if (!keep.has(c)) stash(c); });
  }
  return dirty;
}

/* ----- Words ----- */

/** `word` written the way `like` is: "Big" → "Large", "BIG" → "LARGE", "big" → "large" (the thesaurus lists lower case). */
export function likeCase(like, word) {
  const src = String(like || '').trim();
  const w = String(word || '');
  if (!src || !w) return w;
  const letters = [...src].filter((c) => c.toUpperCase() !== c.toLowerCase());
  if (!letters.length) return w;
  if (letters.length > 1 && letters.every((c) => c === c.toUpperCase())) return w.toUpperCase();
  if (letters[0] === letters[0].toUpperCase()) return w.charAt(0).toUpperCase() + w.slice(1);
  return w;
}

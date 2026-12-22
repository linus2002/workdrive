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
  // Tab in the last cell: a row below, the caret in its first cell (as in Word).
  if (op === 'rowEnd') { const add = gridInsertRow(m, r1 + 1, r1); return cellAt(m, r1 + 1, 0) || add[0] || null; }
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

/* ----- Splitting a paragraph -----
   Enter, a paste or a drop splits a paragraph by copying it with all its attributes, so the new half claims what
   identifies the old one: its id (a cross-reference, contents or bookmark target), a caption's marker. Formatting (classes, inline styles, the inline elements around the text) is the paragraph's
   styling and carries over; what identifies it stays with one half only. */

/** Text, a picture or a fixed piece (a footnote reference, a field): the element isn't an empty paragraph. */
const hasContent = (el) => !!(el.textContent.replace(/[\u200B\s]/g, '') || el.querySelector('img,svg,[contenteditable="false"]'));

/**
 * Make ids in `root` unique again: of the elements sharing one, the one that had it before (`known`: id → element,
 * filled in by the previous call) keeps it, else the first with content (Enter at the start of a heading puts the
 * empty copy first), else the first. The others lose the id; a caption's copy without its number next to the caption
 * stops being a caption (it isn't counted or listed in the table of figures). Footnotes and endnotes (notes and
 * references) are left to syncNotes, which joins a split note again and gives a copied reference a note of its own.
 * `known` is refilled with every id in `root`. Returns the elements that lost their id.
 */
export function fixDupIds(root, known = new Map()) {
  const groups = new Map();
  for (const el of root.querySelectorAll('[id]')) {
    if (!el.id || el.matches('.doc-notes > .fn-note, sup.fn-ref, sup.en-ref')) continue;
    if (!groups.has(el.id)) groups.set(el.id, []);
    groups.get(el.id).push(el);
  }
  const lost = [];
  for (const [id, list] of groups) {
    if (list.length < 2) continue;
    const prev = known.get(id);
    const keep = (prev && list.includes(prev) && prev) || list.find((el) => el.querySelector('.cap-num')) || list.find(hasContent) || list[0];
    for (const el of list) {
      if (el === keep) continue;
      el.removeAttribute('id');
      lost.push(el);
      const nextTo = el.previousElementSibling === keep || el.nextElementSibling === keep;
      if (nextTo && el.matches('p.doc-caption') && !el.querySelector('.cap-num')) dropCaption(el);
    }
  }
  known.clear();
  for (const el of root.querySelectorAll('[id]')) if (el.id && !known.has(el.id)) known.set(el.id, el);
  return lost;
}

/** A caption's classes off a paragraph: it's an ordinary paragraph (in the caption's place and formatting otherwise). */
function dropCaption(el) {
  [...el.classList].filter((c) => c === 'doc-caption' || c.startsWith('cap-')).forEach((c) => el.classList.remove(c));
  if (!el.classList.length) el.removeAttribute('class');
}

/**
 * After Enter split a paragraph: `block` (where the caret is) and the paragraph before it are the two halves. A
 * caption's marker stays with the half holding its number, so the other half isn't counted as one more caption (also
 * for a caption without an id). Ids are fixDupIds' (it knows which half had it). Returns true when it changed anything.
 */
export function fixSplit(block) {
  const prev = block?.previousElementSibling;
  if (!prev || prev.tagName !== block.tagName) return false;
  let dirty = false;
  if (block.matches('p.doc-caption') && prev.matches('p.doc-caption') && block.className === prev.className) {
    const a = !!prev.querySelector('.cap-num');
    const b = !!block.querySelector('.cap-num');
    if (a !== b) { dropCaption(a ? block : prev); dirty = true; }
  }
  return dirty;
}

/* ----- Footnotes and endnotes ----- */

/** The id a link's # part names ("f%201" → "f 1"). */
const hashId = (h) => { try { return decodeURIComponent(h); } catch { return h; } };

/**
 * A note is one paragraph. Pieces of one in a notes area (Enter in a note in an older editor, a co-editor's, a paste)
 * are joined to it again, a line break between them: a copy with the same id to the first note with it, a piece with
 * no id (or anything that isn't a note) to the note before it, or to the first note when it comes before them all.
 * An empty piece is dropped. Nothing with text is removed for sharing a note's id. Returns true when it changed anything.
 */
export function joinSplitNotes(box) {
  const doc = box.ownerDocument;
  let dirty = false;
  const join = (into, piece, atStart = false) => {
    dirty = true;
    if (!hasContent(piece)) { piece.remove(); return; }
    if (!hasContent(into)) { into.replaceChildren(...piece.childNodes); piece.remove(); return; }
    if (atStart) into.prepend(...piece.childNodes, doc.createElement('br'));
    else {
      if (into.lastChild?.nodeName !== 'BR') into.append(doc.createElement('br')); // a last <br> holds the line already
      into.append(...piece.childNodes);
    }
    piece.remove();
  };
  const seen = new Map();
  let prev = null;
  const before = [];
  for (const c of [...box.children]) {
    const note = c.matches('.fn-note') && c.id ? c : null;
    if (note && !seen.has(note.id)) {
      seen.set(note.id, note);
      if (!prev) before.reverse().forEach((p) => join(note, p, true));
      prev = note;
      continue;
    }
    const into = (note && seen.get(note.id)) || prev;
    if (into) join(into, c); else before.push(c);
  }
  return dirty;
}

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
    if (box && joinSplitNotes(box)) dirty = true;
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
      // Browsers copy in-page links as whole addresses (https://host/files/x#f1): only the part after # names the note.
      const href = a?.getAttribute('href') || '';
      let id = href.includes('#') ? hashId(href.slice(href.lastIndexOf('#') + 1)) : '';
      if (!id) return;
      if (href !== `#${id}` || a.hasAttribute('target')) { a.setAttribute('href', `#${id}`); a.removeAttribute('target'); a.removeAttribute('rel'); dirty = true; }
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

/**
 * Footnotes and endnotes of a file being inserted (Insert → Text from File) made the inserted file's own. Word's note
 * ids ("fnw1", "fnw2"…) start again in every file, so they would collide with the notes of the document (another
 * inserted or uploaded Word file) and its references would show the wrong text. Each reference in `html` gets a new,
 * unique id, and its note (from the file's notes area) goes with it; the notes area is taken out of the HTML. Returns
 * { html, notes }: `notes` maps each new id to its note, for syncNotes to put in place (as a note waiting for its
 * reference) and number in document order with the notes already there.
 */
export function importNotes(html, doc = document) {
  const tpl = doc.createElement('template');
  tpl.innerHTML = html;
  const root = tpl.content;
  const notes = new Map();
  const boxes = [...root.querySelectorAll('div.doc-notes')];
  const noteById = new Map();
  boxes.forEach((b) => b.querySelectorAll('.fn-note').forEach((n) => { if (n.id && !noteById.has(n.id)) noteById.set(n.id, n); }));
  boxes.forEach((b) => b.remove());
  for (const kind of ['fn', 'en']) {
    root.querySelectorAll(`sup.${kind}-ref`).forEach((r) => {
      const a = r.querySelector('a');
      const href = a?.getAttribute('href') || '';
      const old = href.includes('#') ? hashId(href.slice(href.lastIndexOf('#') + 1)) : '';
      const id = newId(kind);
      if (!a) return;
      a.setAttribute('href', `#${id}`);
      r.id = `${id}r`;
      const src = old && noteById.get(old);
      if (!src) return; // no text: syncNotes gives it an empty note
      const note = src.cloneNode(true);
      note.id = id;
      note.querySelector('a.fn-back')?.setAttribute('href', `#${r.id}`);
      notes.set(id, note);
    });
  }
  const box = doc.createElement('div');
  box.append(root);
  return { html: box.innerHTML, notes };
}

/**
 * Pasted HTML with links into this document made local again. Browsers put in-page links on the clipboard as whole
 * addresses ("#f1" becomes "https://host/files/doc1#f1"), which would turn footnote references, the table of
 * contents, cross-references and bookmark links into links to a web page. A link on this site whose address is this
 * page, or whose # part names something in the document (`hasId`), becomes "#id" again.
 */
export function localLinks(html, here, hasId = () => false) {
  return String(html || '').replace(/(\shref\s*=\s*)("([^"]*)"|'([^']*)')/gi, (m, pre, _q, dq, sq) => {
    const v = (dq ?? sq ?? '').replace(/&amp;/g, '&').trim();
    if (!v.includes('#') || v.startsWith('#')) return m;
    let u;
    try { u = new URL(v, here.href); } catch { return m; }
    const id = hashId(u.hash.slice(1));
    if (!id || u.origin !== here.origin) return m;
    if (u.pathname !== here.pathname && !hasId(id)) return m;
    return `${pre}"#${id.replace(/["&<>]/g, '')}"`;
  });
}

/**
 * The part of clipboard HTML that was copied: without Word's conditional comments, the page around the
 * <!--StartFragment--> / <!--EndFragment--> markers, and the line breaks Chromium adds where a copy began or ended at a
 * paragraph boundary (<br class="Apple-interchange-newline">: its own paste reads them as "start a new paragraph").
 * Pasted as markup they would put a stray line break in, and push a footnote reference out of the paragraph.
 */
export function clipboardHtml(html) {
  return String(html || '')
    .replace(/<!--\[if[\s\S]*?endif\]-->/g, '')
    .replace(/^[\s\S]*<!--StartFragment-->|<!--EndFragment-->[\s\S]*$/g, '')
    .replace(/<br\b[^>]*\bclass\s*=\s*(["']?)Apple-interchange-newline\1[^>]*>/gi, '');
}

/* ----- Text positions ----- */

/**
 * Where `offset` characters into the text of `nodes` (siblings, in order) is: { node, offset } for a Range. At the
 * end of a text node rather than the start of the next (typing goes on in the same run), but never inside a fixed
 * piece (a footnote reference): after it instead.
 */
export function textPoint(nodes, offset) {
  let left = Math.max(0, offset);
  let after = null;
  for (const root of nodes) {
    const doc = root.ownerDocument;
    const w = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
    for (let t = root.nodeType === 3 ? root : w.nextNode(); t; t = root.nodeType === 3 ? null : w.nextNode()) {
      const lock = t.parentElement?.closest('[contenteditable="false"]');
      const fixed = lock && root.contains(lock) ? lock : null;
      if (left < t.length || (left === t.length && !fixed)) return { node: t, offset: left };
      left -= t.length;
      after = left === 0 && fixed ? fixed : null;
    }
  }
  if (after) return { node: after.parentNode, offset: [...after.parentNode.childNodes].indexOf(after) + 1 };
  const first = nodes[0];
  return first ? { node: first, offset: 0 } : null;
}

/** How many characters of the text of `nodes` (siblings, in order) come before the point (`node`, `offset`). */
export function textOffset(nodes, node, offset) {
  if (!nodes.length) return 0;
  const r = nodes[0].ownerDocument.createRange();
  r.setStartBefore(nodes[0]);
  try { r.setEnd(node, offset); } catch { return 0; }
  return r.toString().length;
}

/**
 * What changed between two texts, as the shortest middle part: { at, gone, added } (characters from `at` removed,
 * `added` put there). A space and a no-break space count as the same (browsers swap them while typing).
 */
export function textChange(before, after) {
  const same = (x, y) => x === y || (/[ \u00a0]/.test(x) && /[ \u00a0]/.test(y));
  const max = Math.min(before.length, after.length);
  let p = 0;
  while (p < max && same(before[p], after[p])) p++;
  let s = 0;
  while (s < max - p && same(before[before.length - 1 - s], after[after.length - 1 - s])) s++;
  return { at: p, gone: before.length - p - s, added: after.slice(p, after.length - s) };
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

/**
 * Find and Replace with "Match case" off writes a lower-case replacement the way each match is written, as Word
 * does: "Customer" → "Client", "CUSTOMER" → "CLIENT". With "Match case" on, or a replacement with capitals of its
 * own ("acme" → "ACME Ltd"), the replacement goes in as typed.
 */
export function replacementFor(found, repl, matchCase = false) {
  const w = String(repl || '');
  if (matchCase || !w || w !== w.toLowerCase()) return w;
  return likeCase(found, w);
}

/**
 * Spelling → Change All: the word picked for the misspelling found, written for each occurrence the way that
 * occurrence is ("Teh" → "The", "TEH" → "THE", "teh" → "the"), whichever of them was found first. Suggestions come
 * in the found word's capitals; a word with capitals of its own (a name) keeps them in lower-case occurrences.
 */
export function spellingFor(found, picked) {
  const word = String(picked || '');
  const lower = word.toLowerCase();
  const base = likeCase(found, lower) === word ? lower : word;
  return (occurrence) => likeCase(occurrence, base);
}

/* ----- Generated tables ----- */

/** What a heading or caption is called in a table of contents / figures: its own text, without the text in shape
 *  boxes and text boxes anchored in it, deleted tracked text, footnote / endnote marks and hidden field marks (Word
 *  leaves all of these out of TOC entries). */
export function entryText(el) {
  if (!el) return '';
  const c = el.cloneNode(true);
  c.querySelectorAll('.wd-shape-box, .wd-shape-text, del.rev-del, .rev-del, sup.fn-ref, sup.en-ref, .doc-xe, .doc-ta').forEach((x) => x.remove());
  return c.textContent.replace(/\u200B/g, '').replace(/\s+/g, ' ').trim();
}

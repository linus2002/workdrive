// Review tab for documents (no React): tracked changes in the page (<ins class="rev-ins"> / <del class="rev-del">),
// accepting and rejecting them, the accessibility and grammar checks, and Compare (a word-level redline).
import { contrast } from '../sheet/review';
import { t } from '../i18n/core';

export const MARKUP_VIEWS = { all: 'All Markup', simple: 'Simple Markup', none: 'No Markup', original: 'Original' };
export const PROTECT_MODES = {
  none: 'No restrictions',
  tracked: 'Tracked changes',
  comments: 'Comments',
  readonly: 'No changes (Read only)',
};
export const LANGUAGES = [
  ['en-US', 'English (United States)'], ['en-GB', 'English (United Kingdom)'], ['en-AU', 'English (Australia)'], ['es-ES', 'Spanish (Spain)'],
  ['es-MX', 'Spanish (Mexico)'], ['fr-FR', 'French (France)'], ['de-DE', 'German (Germany)'], ['it-IT', 'Italian (Italy)'], ['pt-BR', 'Portuguese (Brazil)'],
  ['nl-NL', 'Dutch (Netherlands)'], ['fil-PH', 'Filipino'], ['ja-JP', 'Japanese'], ['zh-CN', 'Chinese (Simplified)'], ['ko-KR', 'Korean'], ['hi-IN', 'Hindi'],
];

/**
 * What Restrict Editing lets people do, by kind of change:
 *  'text'    – typing, pasting and inserting content (Track Changes marks it);
 *  'comment' – adding, replying to, resolving and deleting comments;
 *  'review'  – accepting and rejecting tracked changes;
 *  'history' – Undo / Redo (they could roll back changes without a trace);
 *  'format'  – anything Track Changes can't mark: formatting, styles, lists, tables, pictures, notes, page layout,
 *              header and footer.
 * Read only: nothing. Comments: comments only. Tracked changes: comments, and text while Track Changes is on.
 */
export function allowEdit(review, kind) {
  const mode = review?.protect?.mode || 'none';
  if (mode === 'none' || !PROTECT_MODES[mode]) return true;
  if (kind === 'comment') return mode !== 'readonly';
  if (mode === 'tracked') return kind === 'text' && !!review.track;
  return false;
}

const REV = 'ins.rev-ins, del.rev-del';
export const revisionsIn = (root) => [...root.querySelectorAll(REV)];

/**
 * Page and column breaks are empty fixed blocks: Track Changes marks one with an empty <ins> / <del> inside it
 * (<div class="page-break"><ins class="rev-ins" …></ins></div>), so it can be accepted or rejected like text.
 */
export const BREAK_SEL = 'div.page-break, div.col-break';
export const isBreak = (n) => n?.nodeType === 1 && n.matches(BREAK_SEL);
/** The tracked change marking break `el`, if any. */
export const breakRev = (el) => [...el.children].find((k) => k.matches(REV)) || null;

/**
 * The page / column break Backspace (`backward`) or Delete would remove at the collapsed caret `range` in `root`:
 * the one just before (after) the caret's paragraph when the caret is at its start (end). Null if none.
 */
export function breakNextTo(range, root, backward) {
  if (!range?.collapsed || !root.contains(range.startContainer)) return null;
  const c = range.startContainer;
  if (c === root) return [root.childNodes[range.startOffset - (backward ? 1 : 0)]].find(isBreak) || null;
  let top = c.nodeType === 1 ? c : c.parentElement;
  while (top && top.parentElement !== root) top = top.parentElement;
  if (!top) return null;
  const r = range.cloneRange();
  if (backward) r.setStart(top, 0); else r.setEnd(top, top.childNodes.length);
  if (r.toString().replace(/\u200B/g, '')) return null;
  const between = r.cloneContents();
  if (between.querySelector('img, table, hr, [contenteditable="false"]')) return null;
  // A line break between the caret and the edge is content (a trailing one only keeps the paragraph open).
  const brs = [...between.querySelectorAll('br')];
  if (brs.length > (backward ? 0 : 1) || (brs.length && top.lastChild?.nodeName !== 'BR')) return null;
  const sib = backward ? top.previousElementSibling : top.nextElementSibling;
  return isBreak(sib) ? sib : null;
}

/** An inline piece kept whole (contenteditable="false": footnote marks, citations, merge fields), not a block or a break. */
const FIXED_BLOCKS = /^(DIV|TABLE|P|H[1-6]|UL|OL|LI|SECTION|FIGURE|HR)$/;
const isFixed = (n, root) => n?.nodeType === 1 && n !== root && n.getAttribute('contenteditable') === 'false' && !isBreak(n) && !FIXED_BLOCKS.test(n.tagName);
/** The outermost fixed inline piece `n` is in (or is), inside `root`; null if none. */
function fixedOf(n, root) {
  let out = null;
  for (let x = n; x && x !== root; x = x.parentNode) if (isFixed(x, root)) out = x;
  return out;
}

/** A tracked-change element for `author` at time `at`. */
export function revEl(doc, kind, author, at = Date.now()) {
  const el = doc.createElement(kind === 'ins' ? 'ins' : 'del');
  el.className = kind === 'ins' ? 'rev-ins' : 'rev-del';
  el.setAttribute('data-author', author);
  el.setAttribute('data-at', String(at));
  return el;
}

/**
 * Track a deletion of `range`: text the same author inserted (and hasn't been accepted) really goes; anything else is
 * wrapped in <del> and stays visible as struck through. Returns the node to put the caret beside (or null).
 */
export function trackDelete(range, author, root) {
  if (range.collapsed) return null;
  const doc = root.ownerDocument;
  // Split partly selected text so whole text nodes can be wrapped.
  let start = range.startContainer; let startOff = range.startOffset; let end = range.endContainer; let endOff = range.endOffset;
  // An end inside a fixed piece (a footnote mark, citation, merge field…) takes in the whole piece: it is one item.
  const fixedAt = (n) => { const f = fixedOf(n, root); return f && f.parentNode ? f : null; };
  const fs = fixedAt(start); const fe = fixedAt(end);
  if (fs) { start = fs.parentNode; startOff = [...start.childNodes].indexOf(fs); }
  if (fe) { end = fe.parentNode; endOff = [...end.childNodes].indexOf(fe) + 1; }
  // Split the start first; when both ends are in the same text node, the end moves into the new node.
  if (start.nodeType === 3 && startOff > 0 && startOff < start.nodeValue.length) {
    const tail = start.splitText(startOff);
    if (end === start) { end = tail; endOff -= startOff; }
    start = tail; startOff = 0;
  }
  if (end.nodeType === 3 && endOff > 0 && endOff < end.nodeValue.length) end.splitText(endOff);
  const r = doc.createRange();
  try { r.setStart(start, startOff); r.setEnd(end, end.nodeType === 3 ? Math.min(endOff, end.nodeValue.length) : endOff); } catch { return null; }
  const items = [];
  const w = doc.createTreeWalker(r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = w.currentNode; n; n = w.nextNode()) {
    if (!r.intersectsNode(n)) continue;
    if (n.nodeType === 3) {
      if (!n.nodeValue) continue;
      // Only fully covered text nodes (partial ones were split above).
      const nr = doc.createRange(); nr.selectNodeContents(n);
      if (r.compareBoundaryPoints(Range.START_TO_START, nr) > 0 || r.compareBoundaryPoints(Range.END_TO_END, nr) < 0) continue;
      items.push(n);
    } else if (n.tagName === 'IMG' || isBreak(n)) items.push(n);
    else if (isFixed(n, root) && !fixedOf(n.parentNode, root)) {
      // A footnote or endnote mark, citation, merge field, index entry… (contenteditable="false", inline): whole.
      const nr = doc.createRange(); nr.selectNode(n);
      if (r.compareBoundaryPoints(Range.START_TO_START, nr) <= 0 && r.compareBoundaryPoints(Range.END_TO_END, nr) >= 0) items.push(n);
    }
  }
  let last = null; let first = null;
  for (const n of items) {
    if (!root.contains(n)) continue;
    if (isBreak(n)) {
      const ins = [...n.children].find((k) => k.matches('ins.rev-ins'));
      if ([...n.children].some((k) => k.matches('del.rev-del'))) { last = n; first = first || n; continue; } // already deleted
      if (ins && ins.getAttribute('data-author') === author) { // my own insertion: it really goes
        const mark = doc.createTextNode(''); n.before(mark); n.remove();
        last = mark; first = first || mark;
        continue;
      }
      // Someone else's insertion that is waiting stays marked too: the deletion goes on top of it, as on text.
      n.append(revEl(doc, 'del', author));
      last = n; first = first || n;
      continue;
    }
    if (n.parentElement?.closest('del.rev-del')) { last = n.parentElement.closest('del.rev-del'); first = first || last; continue; }
    if (n.parentElement?.closest('[contenteditable="false"]') && n.parentElement.closest('[contenteditable="false"]') !== root) continue;
    const own = n.parentElement?.closest('ins.rev-ins');
    if (own && own.getAttribute('data-author') === author) {
      const mark = doc.createTextNode(''); n.before(mark);
      n.remove();
      if (!own.textContent && !own.querySelector('img, [contenteditable="false"]')) { own.before(mark); own.remove(); }
      last = mark; first = first || mark;
      continue;
    }
    const prev = n.previousSibling;
    const next = n.nextSibling;
    const mine = (x) => x?.nodeType === 1 && x.matches('del.rev-del') && x.getAttribute('data-author') === author;
    let del;
    // Join a neighbouring deletion by the same person (Backspace after Backspace makes one struck-through run).
    if (mine(prev)) { del = prev; del.append(n); } else if (mine(next)) { del = next; del.prepend(n); } else {
      del = revEl(doc, 'del', author); n.before(del); del.append(n);
    }
    last = del; first = first || del;
  }
  return { first, last };
}

/** Accept (keep the change) or reject (undo it) one tracked change. */
export function settle(el, accept) {
  const keep = el.matches('ins.rev-ins') ? accept : !accept;
  // A tracked page / column break: kept, it loses its mark; not kept, the break goes.
  const brk = isBreak(el.parentElement) ? el.parentElement : null;
  if (brk) {
    if (!keep) { brk.remove(); return; }
    el.remove();
    if (!breakRev(brk)) brk.classList.remove('rev-block');
    return;
  }
  // The outermost block (table, list, paragraph…) inserted as a whole while tracking, if any.
  let block = null;
  for (let b = el.parentElement?.closest('.rev-block'); b; b = b.parentElement?.closest('.rev-block')) block = b;
  // Blocks deleted as a whole while tracking (a table row, a table, a cover page), innermost first.
  const gone = [];
  for (let g = el.parentElement?.closest('.rev-gone'); g; g = g.parentElement?.closest('.rev-gone')) gone.push(g);
  if (keep) el.replaceWith(...el.childNodes); else el.remove();
  if (gone.length) settleGone(gone, el.matches('del.rev-del') && accept);
  if (!block?.isConnected) return;
  if (block.querySelector('ins.rev-ins')) return; // other insertions in it are still waiting
  const empty = !block.textContent.replace(/[\s\u200B\u00A0]/g, '') && !block.querySelector('img, svg, hr, iframe, video, [contenteditable="false"]');
  const after = block.nextSibling;
  // Rejected: the whole inserted table / list goes, not just its text (no empty table left behind).
  if (!accept && empty) { block.remove(); settleSplit(after, false); return; }
  block.classList.remove('rev-block');
  block.querySelectorAll('.rev-block').forEach((b) => b.classList.remove('rev-block'));
  if (!block.classList.length) block.removeAttribute('class');
  settleSplit(block.nextSibling, true);
}

/**
 * A deletion inside blocks deleted as a whole (class rev-gone: table rows, columns' cells, tables, a cover page) was
 * just settled. Once no deletion is waiting in such a block any more: if the deletions were accepted and nothing else
 * is left in it, the block goes (a row left without cells, a table without rows too); otherwise it stays and loses its
 * mark. Empty cells and rows deleted with them (nothing in them to mark) follow once the table has none waiting.
 */
function settleGone(gone, accepted) {
  const tables = new Set(gone.map((g) => g.closest('table')).filter(Boolean));
  const one = (g) => {
    if (!g.isConnected || g.querySelector('del.rev-del')) return;
    const empty = !g.textContent.replace(/[\s\u200B\u00A0]/g, '') && !g.querySelector('img, svg, hr, iframe, video, [contenteditable="false"]');
    if (accepted && empty) {
      const row = /^T[DH]$/.test(g.tagName) ? g.parentElement : null;
      const table = /^(TR|TD|TH)$/.test(g.tagName) ? g.closest('table') : null;
      g.remove();
      if (row?.isConnected && !row.cells.length) row.remove();
      if (table?.isConnected && !table.querySelector('tr')) table.remove();
    } else dropClass(g, 'rev-gone');
  };
  gone.forEach(one);
  for (const tb of tables) {
    if (tb.isConnected && !tb.querySelector('.rev-gone del.rev-del')) tb.querySelectorAll('tr.rev-gone, td.rev-gone, th.rev-gone').forEach(one);
  }
}

/** Marks the second half of a paragraph split by a tracked paste of several paragraphs (see trackedInsertBlocks). */
const SPLIT = 'rev-split';
const dropClass = (el, cls) => { el.classList.remove(cls); if (!el.classList.length) el.removeAttribute('class'); };

/**
 * A pasted block was just settled at the place before `after` in `parent`. Once none of the blocks pasted between the
 * two halves of a split paragraph is waiting any more: if one of them was kept, the split stays (its mark goes); if
 * all were rejected, the halves join again, as the paragraph was before the paste.
 */
function settleSplit(after, kept) {
  // Forward to the split half, over the other pasted blocks (rejected: one still waiting there, nothing to do yet).
  let tail = after;
  while (tail && !(tail.nodeType === 1 && tail.classList.contains(SPLIT))) {
    if (tail.nodeType === 1 && (!kept || !tail.classList.contains('rev-block'))) return;
    tail = tail.nextSibling;
  }
  if (!tail) return;
  // A pasted paragraph is kept: the paragraph stays split.
  if (kept) { dropClass(tail, SPLIT); return; }
  // Back to the first half: any block between them is a pasted one still waiting.
  let head = tail.previousSibling;
  while (head && head.nodeType !== 1) head = head.previousSibling;
  if (head?.classList.contains('rev-block')) return;
  if (!head || head.tagName !== tail.tagName) { dropClass(tail, SPLIT); return; }
  // All rejected: the halves join again (a placeholder line break at the end of the first half goes).
  if (head.lastChild?.nodeName === 'BR') head.lastChild.remove();
  head.append(...tail.childNodes);
  tail.remove();
}

/**
 * Mark freshly inserted nodes as a tracked insertion by `author`: inline content is wrapped in one <ins>; in blocks,
 * the contents of each paragraph, list item and table cell are wrapped (an <ins> may not hold a table row or list
 * item). Returns the nodes as they now stand in the document (an inline node may have become its <ins>).
 */
export function markInserted(nodes, author, doc = document) {
  const at = Date.now();
  const LEAF = /^(P|H[1-6]|LI|TD|TH|BLOCKQUOTE|PRE|FIGCAPTION|DT|DD)$/;
  const CONTAINER = /^(TABLE|THEAD|TBODY|TFOOT|TR|UL|OL|DL|DIV|FIGURE|SECTION)$/;
  const wrapChildren = (el) => {
    if (!el.childNodes.length || el.closest('ins.rev-ins')) return;
    const ins = revEl(doc, 'ins', author, at);
    ins.append(...el.childNodes);
    el.append(ins);
  };
  const visit = (n) => {
    if (n.nodeType !== 1) return;
    if (isBreak(n)) { if (!breakRev(n)) n.append(revEl(doc, 'ins', author, at)); return; } // nothing to wrap: marked inside
    if (LEAF.test(n.tagName) && ![...n.children].some((k) => LEAF.test(k.tagName) || CONTAINER.test(k.tagName))) { wrapChildren(n); return; }
    if (CONTAINER.test(n.tagName) || LEAF.test(n.tagName)) { [...n.children].forEach(visit); return; }
    wrapChildren(n);
  };
  const inline = nodes.filter((n) => n.nodeType === 3 || (n.nodeType === 1 && !LEAF.test(n.tagName) && !CONTAINER.test(n.tagName)));
  if (inline.length === nodes.length && nodes.length && nodes[0].parentNode) {
    const ins = revEl(doc, 'ins', author, at);
    nodes[0].parentNode.insertBefore(ins, nodes[0]);
    ins.append(...nodes);
    return [ins];
  }
  // Whole blocks inserted (a table, a list…): marked, so rejecting their contents removes the block too.
  nodes.forEach((n) => { if (n.nodeType === 1 && (CONTAINER.test(n.tagName) || LEAF.test(n.tagName))) n.classList.add('rev-block'); });
  nodes.forEach(visit);
  return nodes;
}

/**
 * Track Changes: paste `html` holding paragraphs (from Word, a web page…) at `range` in `root`, as Word does. Any
 * selection is first marked deleted. One paragraph goes in at the cursor as an inline insertion; several split the
 * paragraph at the cursor and go in between its two halves (in a list item or table cell, where paragraphs can't
 * go, their text goes in at the cursor with line breaks). Returns a collapsed range for the caret.
 */
export function trackedInsertBlocks(range, html, author, root) {
  const doc = root.ownerDocument;
  let at = range.cloneRange();
  if (!range.collapsed) {
    const res = trackDelete(range, author, root);
    at = doc.createRange();
    if (res?.last?.isConnected) at.setStartAfter(res.last); else at.setStart(range.startContainer, range.startOffset);
  }
  at.collapse(true);
  const elAt = (n) => (n.nodeType === 1 ? n : n.parentElement);
  const inDel = elAt(at.startContainer)?.closest('del.rev-del');
  if (inDel && root.contains(inDel)) { at.setStartAfter(inDel); at.collapse(true); }
  const tpl = doc.createElement('template');
  tpl.innerHTML = html;
  const PARA = /^(P|H[1-6])$/;
  const BLOCK = /^(P|H[1-6]|DIV|UL|OL|DL|TABLE|BLOCKQUOTE|PRE|HR|FIGURE|SECTION)$/;
  // Loose inline content between blocks becomes a paragraph of its own.
  const kids = [];
  let run = null;
  for (const n of [...tpl.content.childNodes]) {
    if (n.nodeType === 1 && BLOCK.test(n.tagName)) { kids.push(n); run = null; continue; }
    if (n.nodeType === 3 && !n.nodeValue.trim()) continue;
    if (n.nodeType !== 1 && n.nodeType !== 3) continue;
    if (!run) { run = doc.createElement('p'); kids.push(run); }
    run.append(n);
  }
  const caretAfter = (n) => { const r = doc.createRange(); r.setStartAfter(n); r.collapse(true); return r; };
  /** Inline nodes in at the cursor, as one insertion. */
  const putInline = (nodes) => {
    if (!nodes.length) return null;
    const frag = doc.createDocumentFragment();
    frag.append(...nodes);
    at.insertNode(frag);
    const [ins] = markInserted(nodes, author, doc);
    at = caretAfter(ins);
    return ins;
  };
  if (!kids.length) return at;
  if (kids.length === 1 && PARA.test(kids[0].tagName) && !kids[0].querySelector('p,h1,h2,h3,h4,h5,h6,ul,ol,table,div')) {
    putInline([...kids[0].childNodes]);
    return at;
  }
  let top = elAt(at.startContainer);
  while (top && top.parentElement !== root) top = top.parentElement;
  if (!top || !PARA.test(top.tagName)) {
    // Not in a plain paragraph: paragraphs' text goes in at the cursor, line by line; tables and lists as they are.
    let line = [];
    const flush = () => { putInline(line); line = []; };
    kids.forEach((k, i) => {
      if (PARA.test(k.tagName) || k.tagName === 'DIV') {
        if (i) line.push(doc.createElement('br'));
        line.push(...k.childNodes);
        return;
      }
      flush();
      at.insertNode(k);
      markInserted([k], author, doc);
      at = caretAfter(k);
    });
    flush();
    return at;
  }
  // Split the paragraph at the cursor: what follows goes into a copy of it (without its id) after the pasted ones.
  const tailR = doc.createRange();
  tailR.setStart(at.startContainer, at.startOffset);
  tailR.setEnd(top, top.childNodes.length);
  const rest = tailR.extractContents();
  const blank = (el) => !el.textContent.replace(/[\s\u200B]/g, '') && !el.querySelector('img,svg,hr,table,[contenteditable="false"]');
  const restEl = doc.createElement('div');
  restEl.append(rest);
  const headEmpty = blank(top);
  const tailEmpty = blank(restEl);
  if (headEmpty) {
    // At the start of the paragraph: the pasted paragraphs go before it, and it keeps its text (and its id).
    top.replaceChildren(...restEl.childNodes);
    if (!top.firstChild) top.innerHTML = '<br>';
    top.before(...kids);
    markInserted(kids, author, doc);
    const r = doc.createRange(); r.setStart(top, 0); r.collapse(true);
    return r;
  }
  top.after(...kids);
  markInserted(kids, author, doc);
  let last = kids[kids.length - 1];
  if (!tailEmpty) {
    const tail = top.cloneNode(false);
    tail.removeAttribute('id');
    tail.removeAttribute('data-bid');
    // The split is part of the insertion: rejecting every pasted paragraph joins the two halves again (see settle).
    tail.classList.add(SPLIT);
    tail.append(...restEl.childNodes);
    last.after(tail);
    const r = doc.createRange(); r.setStart(tail, 0); r.collapse(true);
    return r;
  }
  while (last.lastChild && last.lastChild.nodeType === 1 && !/^(BR|IMG)$/.test(last.lastChild.tagName)) last = last.lastChild;
  const r = doc.createRange(); r.selectNodeContents(last); r.collapse(false);
  return r;
}

/** Plain-text summary of a revision for the Reviewing Pane. */
export const revText = (el) => {
  if (isBreak(el.parentElement)) return t(el.parentElement.classList.contains('col-break') ? '[column break]' : '[page break]');
  return (el.textContent || (el.querySelector('img') ? t('[picture]') : '')).replace(/\s+/g, ' ').trim();
};

/* ---------------- Accessibility ---------------- */

const VAGUE = /^(click here|here|link|this link|more|read more|this|url|website)$/i;
/** Check Accessibility for a document body. Each issue: { level, title, why, el, fix? }. */
export function docAccessibility(root) {
  const out = [];
  root.querySelectorAll('img').forEach((img, i) => {
    const alt = (img.getAttribute('alt') || '').trim();
    if (!alt || /^(picture|image|img|screenshot|untitled)(\.\w+)?$/i.test(alt) || /\.(png|jpe?g|gif|webp|bmp)$/i.test(alt)) {
      out.push({ level: 'error', group: 'Missing alternative text', title: t('Picture {n}', { n: i + 1 }), why: t('Alternative text helps people who use screen readers understand what the picture shows.'), el: img, fix: 'alt' });
    }
    const obj = img.parentElement?.classList.contains('wd-shape-box') ? img.parentElement : img; // a shape with text: its box is placed
    if (obj.matches('.wrap-left,.wrap-right,.wrap-behind,.wrap-front')) out.push({ level: 'warning', group: 'Object not inline', title: alt || t('Picture {n}', { n: i + 1 }), why: t('Objects that text wraps around are hard for screen readers to follow. Put the picture in line with text.'), el: obj, fix: 'inline' });
  });
  root.querySelectorAll('table').forEach((tb, i) => {
    if (tb.classList.contains('label-sheet')) return;
    if (!tb.rows[0]?.querySelector('th')) out.push({ level: 'error', group: 'Missing table header', title: t('Table {n}', { n: i + 1 }), why: t('A header row tells screen readers what each column holds.'), el: tb, fix: 'header' });
    if (tb.querySelector('td[colspan],td[rowspan],th[colspan],th[rowspan]')) out.push({ level: 'warning', group: 'Merged or split cells', title: t('Table {n}', { n: i + 1 }), why: t('Merged cells make tables hard to navigate with a screen reader.'), el: tb });
  });
  root.querySelectorAll('a[href]').forEach((a) => {
    const tx = a.textContent.trim();
    if (!a.closest('.doc-toc,.doc-tof,.fn-ref,.en-ref,.fn-note') && (VAGUE.test(tx) || /^(https?:\/\/|www\.)\S+$/i.test(tx))) out.push({ level: 'warning', group: 'Unclear hyperlink text', title: tx.slice(0, 50), why: t('Link text should say where the link goes, not just “click here” or the address.'), el: a, fix: 'link' });
  });
  let prev = 0;
  root.querySelectorAll('h1,h2,h3,h4,h5,h6').forEach((h) => {
    const lv = Number(h.tagName[1]);
    if (prev && lv > prev + 1) out.push({ level: 'warning', group: 'Skipped heading levels', title: h.textContent.trim().slice(0, 50) || t('Heading {n}', { n: lv }), why: t('Heading {n} follows heading {prev}. Use heading levels in order so the outline makes sense.', { n: lv, prev }), el: h });
    if (!h.textContent.trim()) out.push({ level: 'warning', group: 'Empty heading', title: t('Heading {n}', { n: lv }), why: t('An empty heading is read out as a blank heading.'), el: h });
    prev = lv;
  });
  root.querySelectorAll('[style*="color"]').forEach((el) => {
    const c = /(?:^|;)\s*color:\s*(#[0-9a-f]{6}|rgb\([^)]*\))/i.exec(el.getAttribute('style') || '')?.[1];
    if (!c || !el.textContent.trim()) return;
    const hex = c.startsWith('#') ? c : `#${c.match(/\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
    const bgRaw = el.closest('[style*="background"]')?.style.backgroundColor;
    const bg = bgRaw ? `#${(bgRaw.match(/\d+/g) || [255, 255, 255]).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}` : '#ffffff';
    if (contrast(hex, bg) < 4.5) out.push({ level: 'warning', group: 'Hard-to-read text contrast', title: el.textContent.trim().slice(0, 50), why: t('The text colour is too close to its background for many readers.'), el });
  });
  let blanks = 0; let reported = false;
  [...root.children].forEach((b) => {
    if (b.tagName === 'P' && !b.textContent.trim() && !b.querySelector('img')) { blanks += 1; if (blanks >= 3 && !reported) { out.push({ level: 'warning', group: 'Repeated blank characters', title: t('Empty paragraphs'), why: t('Several empty paragraphs in a row are read out one by one. Use paragraph spacing instead.'), el: b }); reported = true; } } else blanks = 0;
  });
  const words = (root.textContent.match(/\S+/g) || []).length;
  if (words > 400 && !root.querySelector('h1,h2,h3')) out.push({ level: 'tip', group: 'No headings', title: t('Document'), why: t('Headings help everyone find their way around a long document.'), el: root.firstElementChild });
  return out;
}

/* ---------------- Grammar (a few dependable checks) ---------------- */

/** Simple grammar issues in a paragraph's text: [{ start, end, text, kind, message, suggestions }]. */
export function grammarIn(text) {
  const out = [];
  const push = (m, kind, message, suggestions) => out.push({ start: m.index, end: m.index + m[0].length, text: m[0], kind, message, suggestions });
  for (const m of text.matchAll(/\b(\w+)\s+\1\b/gi)) if (!/^\d+$/.test(m[1]) && !/^(that|had|is|ha|bye|no|yes|very|so)$/i.test(m[1])) push(m, 'Repeated word', t('“{word}” is repeated.', { word: m[1] }), [m[1]]);
  for (const m of text.matchAll(/\S( {2,})(?=\S)/g)) out.push({ start: m.index + 1, end: m.index + 1 + m[1].length, text: m[1], kind: 'Spacing', message: t('There are extra spaces between words.'), suggestions: [' '] });
  for (const m of text.matchAll(/(?:^|[.!?]\s+)([a-z])(\w*)/g)) {
    const at = m.index + m[0].length - m[1].length - m[2].length;
    out.push({ start: at, end: at + m[1].length + m[2].length, text: m[1] + m[2], kind: 'Capitalization', message: t('Sentences usually start with a capital letter.'), suggestions: [m[1].toUpperCase() + m[2]] });
  }
  for (const m of text.matchAll(/(?<=\s|^)i(?=\s|[’']|$)/g)) push(m, 'Capitalization', t('“I” is always a capital letter.'), ['I']);
  for (const m of text.matchAll(/\b(a)\s+([aeiou]\w+)/gi)) if (!/^(u[bcfhjkqrstn]|eu|one|once|uni|use|usu)/i.test(m[2])) push(m, 'Article', t('Use “an” before a word that starts with a vowel sound.'), [`${m[1] === 'A' ? 'An' : 'an'} ${m[2]}`]);
  for (const m of text.matchAll(/ ([,.;:!?])/g)) out.push({ start: m.index, end: m.index + 2, text: m[0], kind: 'Punctuation', message: t('There’s a space before the punctuation.'), suggestions
: [m[1]] });
  return out.sort((a, b) => a.start - b.start);
}

/* ---------------- Compare ---------------- */

const tokens = (s) => s.match(/\s+|[\p{L}\p{N}'’-]+|[^\s\p{L}\p{N}]/gu) || [];
function lcs(a, b) {
  const n = a.length; const m = b.length;
  if (n * m > 4e6) return null; // too big to compare word by word
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const ops = [];
  let i = 0; let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push(['=', a[i]]); i++; j++; } else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push(['-', a[i]]); i++; } else { ops.push(['+', b[j]]); j++; }
  }
  while (i < n) ops.push(['-', a[i++]]);
  while (j < m) ops.push(['+', b[j++]]);
  return ops;
}
const escT = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Compare two texts (one paragraph per line) word by word. Returns { html, ins, del }: paragraphs with
 * tracked insertions / deletions by `author`, ready to accept or reject.
 */
export function compareTexts(original, revised, author = 'Compare', at = Date.now()) {
  const pa = original.split('\n'); const pb = revised.split('\n');
  const paras = lcs(pa, pb) || [...pa.map((x) => ['-', x]), ...pb.map((x) => ['+', x])];
  const attr = `data-author="${escT(author)}" data-at="${at}"`;
  let ins = 0; let del = 0;
  const html = [];
  // Pair a deleted paragraph with the inserted one after it, so edits within a paragraph show word by word.
  for (let k = 0; k < paras.length; k++) {
    const [op, text] = paras[k];
    if (op === '=') { html.push(`<p>${escT(text) || '<br>'}</p>`); continue; }
    if (op === '-' && paras[k + 1]?.[0] === '+') {
      const words = lcs(tokens(text), tokens(paras[k + 1][1])) || [['-', text], ['+', paras[k + 1][1]]];
      let out = '';
      for (const [o, t] of words) {
        if (o === '=') out += escT(t);
        else if (o === '+') { out += `<ins class="rev-ins" ${attr}>${escT(t)}</ins>`; ins += 1; } else { out += `<del class="rev-del" ${attr}>${escT(t)}</del>`; del += 1; }
      }
      html.push(`<p>${out.replace(/<\/(ins|del)><\1 class="rev-\1" [^>]*>/g, '')}</p>`);
      k += 1;
      continue;
    }
    if (op === '+') { html.push(`<p><ins class="rev-ins" ${attr}>${escT(text) || '<br>'}</ins></p>`); ins += 1; } else { html.push(`<p><del class="rev-del" ${attr}>${escT(text) || ' '}</del></p>`); del += 1; }
  }
  return { html: html.join(''), ins, del };
}

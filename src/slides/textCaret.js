/** Where a click lands in a slide text box, and where the caret goes when a box opens for typing. */

/**
 * Is the point (client coordinates) on the words of a text box — on one of its lines of text, or in a table cell?
 * A click there starts typing at that point, as in PowerPoint; a click on the empty part of the box (or its edge)
 * only selects the box.
 */
export function pointOnText(el, x, y, target = null) {
  if (!el) return false;
  if (target && el.contains(target) && target.closest?.('td,th')) return true;
  const doc = el.ownerDocument;
  const walk = doc.createTreeWalker(el, 4 /* NodeFilter.SHOW_TEXT */);
  const r = doc.createRange();
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!n.data.trim()) continue;
    r.selectNodeContents(n);
    const rects = typeof r.getClientRects === 'function' ? r.getClientRects() : [];
    for (const b of rects) if (x >= b.left - 4 && x <= b.right + 4 && y >= b.top - 2 && y <= b.bottom + 2) return true;
  }
  return false;
}

/**
 * The caret for a box opened without a click point: in a table, at the end of the first cell's text; otherwise at the
 * end of the box's last words (inside its last paragraph or bullet, so what is typed keeps that formatting).
 */
export function defaultCaret(el) {
  const doc = el.ownerDocument;
  const box = el.querySelector('td,th') || el;
  const walk = doc.createTreeWalker(box, 4 /* NodeFilter.SHOW_TEXT */);
  let last = null;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (n.data.trim()) last = n;
  const r = doc.createRange();
  if (last) r.setStart(last, last.data.length);
  else {
    const blocks = box.querySelectorAll('p,li,div,h1,h2,h3');
    r.setStart(blocks.length ? blocks[blocks.length - 1] : box, 0);
  }
  r.collapse(true);
  return r;
}

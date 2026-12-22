// Editing around floating shapes and pictures (in front of / behind the text, square or top-and-bottom wrap), as in
// Word: they are anchored to a paragraph but aren't characters of it. Joining two paragraphs keeps them (the browser
// deletes a shape box as if it were the character next to the caret), paragraph alignment is set on the paragraph
// (the browser's justify commands split or nest paragraphs around a box), and a selected one is inserted after, copied,
// cut and pasted whole.

/** A floating object: a shape box, or a picture (or plain shape) that text wraps around or that floats over it. */
export const FLOAT_SEL = '.wd-shape-box, img.wrap-front, img.wrap-behind, img.wrap-left, img.wrap-right, img.wrap-tb';
const LEAF_SEL = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,div:not(.page-break)';
const NESTED_SEL = 'p,h1,h2,h3,h4,h5,h6,li,blockquote,pre,div,ul,ol,table';
// Inline pieces that are content: a caret after one isn't at the start of its paragraph.
const CONTENT_SEL = 'img,br,hr,table,input,video,audio,iframe,svg,object,[contenteditable="false"]';

export const isFloat = (n) => n?.nodeType === 1 && n.matches(FLOAT_SEL);
const floatOf = (n) => { const el = n?.nodeType === 1 ? n : n?.parentElement; return el?.closest?.(FLOAT_SEL) || null; };
const blank = (s) => !/[^ \t\n\r\f\u200B\uFEFF]/.test(s);

/**
 * Whether a fragment (or element) holds nothing but floating objects, collapsible white space and empty markup
 * (`lineBr`: and the one line break that holds an empty paragraph open).
 */
function onlyFloats(frag, lineBr = false) {
  const c = frag.cloneNode(true);
  c.querySelectorAll(FLOAT_SEL).forEach((f) => f.remove());
  const brs = c.querySelectorAll('br');
  if (lineBr && brs.length === 1) brs[0].remove();
  return blank(c.textContent) && !c.querySelector(CONTENT_SEL);
}

/** The paragraph (deepest block) a node is in, inside `root`. */
export function leafBlock(node, root) {
  const el = node?.nodeType === 1 ? node : node?.parentElement;
  const b = el?.closest?.(LEAF_SEL);
  return b && b !== root && root.contains(b) && !b.querySelector(NESTED_SEL) ? b : null;
}

/** The floating objects at the start (or end) of a block, before (after) its first (last) piece of content. */
export function edgeFloats(block, atEnd) {
  const out = [];
  const walk = (n) => {
    const kids = [...n.childNodes];
    if (atEnd) kids.reverse();
    for (const k of kids) {
      if (k.nodeType === 3) { if (!blank(k.nodeValue)) return true; continue; }
      if (k.nodeType !== 1) continue;
      if (isFloat(k)) { out.push(k); continue; }
      if (k.tagName === 'BR' && atEnd) continue; // a paragraph's last line break only holds its line open
      if (k.matches(CONTENT_SEL)) return true;
      if (walk(k)) return true;
    }
    return false;
  };
  walk(block);
  return out;
}

/**
 * The two paragraphs Backspace (back) or Delete would join from a collapsed caret, when floating objects are at the
 * boundary between them (else null: the browser joins them, nothing is lost). { first, second }.
 */
export function joinAtFloats(root, r, back) {
  if (!r?.collapsed || !root.contains(r.startContainer) || floatOf(r.startContainer)) return null;
  const here = leafBlock(r.startContainer, root);
  if (!here) return null;
  // The caret must be at the very start (Backspace) or end (Delete) of its paragraph, floating objects aside.
  const side = here.ownerDocument.createRange();
  side.selectNodeContents(here);
  if (back) side.setEnd(r.startContainer, r.startOffset); else side.setStart(r.startContainer, r.startOffset);
  if (!onlyFloats(side.cloneContents())) return null;
  const leaves = [...root.querySelectorAll(LEAF_SEL)].filter((b) => !b.querySelector(NESTED_SEL));
  const i = leaves.indexOf(here);
  const other = leaves[back ? i - 1 : i + 1];
  if (!other) return null;
  const first = back ? other : here;
  const second = back ? here : other;
  const lock = (b) => { const l = b.parentElement?.closest('[contenteditable="false"]'); return l && root.contains(l); };
  if (lock(first) || lock(second) || first.closest('td,th') !== second.closest('td,th')) return null;
  // Nothing between them but the ends of lists (no page break, table or other content).
  const gap = here.ownerDocument.createRange();
  gap.setStartAfter(first); gap.setEndBefore(second);
  const between = gap.cloneContents();
  if (!blank(between.textContent) || between.querySelector(`${CONTENT_SEL},.page-break,${LEAF_SEL}`)) return null;
  if (!edgeFloats(first, true).length && !edgeFloats(second, false).length) return null;
  return { first, second };
}

/**
 * Join `second` onto `first` keeping every floating object (as Word re-anchors them to the joined paragraph). The
 * paragraph that has text keeps its style (the first, unless it is empty). Returns the caret at the join.
 */
export function joinBlocks(first, second) {
  const doc = first.ownerDocument;
  const caret = doc.createRange();
  if (onlyFloats(first, true) && !onlyFloats(second, true)) {
    // An empty paragraph (or one holding only floating objects) before: its objects go into the next one.
    const lead = [...second.childNodes].find((n) => !isFloat(n) && !(n.nodeType === 3 && blank(n.nodeValue)));
    const objs = [...first.querySelectorAll(FLOAT_SEL)].filter((f) => !f.parentElement.closest(FLOAT_SEL));
    second.prepend(...objs);
    removeBlock(first);
    if (lead?.nodeType === 3) caret.setStart(lead, 0); else if (lead) caret.setStartBefore(lead); else caret.selectNodeContents(second);
    caret.collapse(true);
    return caret;
  }
  // The first paragraph's last line break was only holding its line open.
  const lastBr = [...first.querySelectorAll('br')].pop();
  if (lastBr && !lastBr.parentElement.closest(FLOAT_SEL)) {
    const after = doc.createRange(); after.setStartAfter(lastBr); after.setEnd(first, first.childNodes.length);
    if (onlyFloats(after.cloneContents())) lastBr.remove();
  }
  const moved = [...second.childNodes].filter((n) => !(n.nodeType === 1 && n.tagName === 'BR' && !n.nextSibling && onlyFloats(second, true)));
  // The caret goes where the second paragraph's text starts (after its leading floating objects).
  const lead = moved.find((n) => !isFloat(n) && !(n.nodeType === 3 && blank(n.nodeValue)));
  // The end of the first paragraph's text (before its trailing floating objects), where the second's text joins it.
  let at = first.childNodes.length;
  const skip = (n) => isFloat(n) || (n.nodeType === 3 && /^[\u200B\uFEFF]*$/.test(n.nodeValue));
  while (at > 0 && skip(first.childNodes[at - 1])) at -= 1;
  const ref = first.childNodes[at] || null;
  const cut = lead ? moved.indexOf(lead) : moved.length;
  const leadFloats = moved.slice(0, cut);
  const rest = moved.slice(cut);
  for (const n of rest) first.insertBefore(n, ref); // the second paragraph's text right after the first's
  first.append(...leadFloats); // and its objects with the first's own, after the text
  if (!first.firstChild) first.append(doc.createElement('br'));
  removeBlock(second);
  if (lead?.nodeType === 3) caret.setStart(lead, 0);
  else if (lead) caret.setStartBefore(lead);
  else caret.setStart(first, at);
  caret.collapse(true);
  return caret;
}

/** Remove a paragraph, and a list left empty by it. */
function removeBlock(b) {
  let p = b.parentElement;
  b.remove();
  while (p && /^(UL|OL)$/.test(p.tagName) && !p.children.length) { const up = p.parentElement; p.remove(); p = up; }
}

/**
 * Backspace (back) or Delete next to floating objects in a paragraph: they aren't characters (as in Word), so the
 * caret goes past them and the key deletes the character beyond (or nothing, at the start or end of the document).
 * Returns the caret to delete from, or null when no floating object is next to the caret.
 */
export function pastFloats(root, r, back) {
  if (!r?.collapsed || !root.contains(r.startContainer) || floatOf(r.startContainer)) return null;
  const block = leafBlock(r.startContainer, root);
  if (!block) return null;
  const c = r.startContainer;
  if (c.nodeType === 3 && (back ? r.startOffset > 0 : r.startOffset < c.length)) {
    const s = back ? c.nodeValue.slice(0, r.startOffset) : c.nodeValue.slice(r.startOffset);
    if (!/^[\u200B\uFEFF]*$/.test(s)) return null; // a character next to the caret
  }
  const step = (n) => {
    let m = n;
    while (m && m !== block && !(back ? m.previousSibling : m.nextSibling)) m = m.parentNode;
    return !m || m === block ? null : back ? m.previousSibling : m.nextSibling;
  };
  let n;
  if (c.nodeType === 3) n = step(c);
  else n = back ? (r.startOffset > 0 ? c.childNodes[r.startOffset - 1] : step(c)) : (c.childNodes[r.startOffset] || step(c));
  let edge = null;
  while (n) {
    if (isFloat(n)) edge = n;
    else if (!(n.nodeType === 3 && /^[\u200B\uFEFF]*$/.test(n.nodeValue)) && !(n.nodeType === 1 && !n.firstChild && n.tagName !== 'BR' && !n.matches(CONTENT_SEL))) break;
    n = step(n);
  }
  if (!edge) return null;
  const out = root.ownerDocument.createRange();
  if (back) out.setStartBefore(edge); else out.setStartAfter(edge);
  out.collapse(true);
  return out;
}

/** The picture or shape box a range selects exactly (a selected object), or null. */
export function objectAt(r) {
  if (!r || r.startContainer !== r.endContainer || r.endOffset - r.startOffset !== 1 || r.startContainer.nodeType !== 1) return null;
  const n = r.startContainer.childNodes[r.startOffset];
  return n?.nodeType === 1 && (n.tagName === 'IMG' || n.classList.contains('wd-shape-box')) ? n : null;
}

/** Paragraph alignment, set on the paragraph itself (left: the default, unless its style aligns it otherwise). */
export function alignBlock(b, al) {
  b.style.removeProperty('text-align');
  if (al !== 'left' || !/^(left|start)$/.test(getComputedStyle(b).textAlign)) b.style.setProperty('text-align', al);
  if (!b.getAttribute('style')) b.removeAttribute('style');
}

/** A selected object for the clipboard: its markup (not being typed in) and its text. */
export function objectClip(obj) {
  const c = obj.cloneNode(true);
  c.querySelectorAll('.wd-shape-text').forEach((t) => t.removeAttribute('contenteditable'));
  c.classList.remove('obj-hidden');
  if (c.tagName === 'IMG') c.style.removeProperty('white-space');
  if (!c.getAttribute('style')) c.removeAttribute('style');
  const ts = obj.querySelector?.('.wd-shape-text');
  return { html: c.outerHTML, text: ts ? ts.innerText ?? ts.textContent : '' };
}

/** Whether pasted HTML is just floating objects (a copied shape or picture), so it goes in whole, in a paragraph. */
export function floatsOnly(html, doc = document) {
  const tpl = doc.createElement('template');
  tpl.innerHTML = html;
  const kids = [...tpl.content.childNodes].filter((n) => !(n.nodeType === 3 && blank(n.nodeValue)));
  return kids.length > 0 && kids.every((n) => isFloat(n));
}

/**
 * Floating objects just pasted: each in a paragraph (never loose in the page body, where it would be drawn at the
 * page's corner), without the paste's white-space style, kept within its paragraph's width, and moved a little off
 * an identical one already there (a copy pasted next to the original).
 */
export function settlePasted(objs, root) {
  for (const o of objs) {
    if (!o.isConnected) continue;
    intoBlock(o, root);
    if (o.tagName === 'IMG') o.style.removeProperty('white-space');
    const block = leafBlock(o, root) || o.parentElement;
    const px = (v) => (/^-?\d+(\.\d+)?px$/.test(v || '') ? Number.parseFloat(v) : null);
    let left = px(o.style.left); let top = px(o.style.top);
    if (left != null && top != null) {
      const same = (x) => x !== o && x.isConnected && px(x.style.left) === left && px(x.style.top) === top;
      for (let k = 0; k < 20 && [...block.querySelectorAll(FLOAT_SEL)].some(same); k += 1) { left += 16; top += 16; }
      const room = (block.clientWidth || 0) - (o.offsetWidth || 0);
      if (room > 0) left = Math.min(left, room);
      o.style.left = `${Math.max(0, Math.round(left))}px`;
      o.style.top = `${Math.round(top)}px`;
    }
    if (!o.getAttribute('style')) o.removeAttribute('style');
  }
}

/** A floating object loose in the page body (between paragraphs) goes into the paragraph next to it. */
export function intoBlock(o, root) {
  let top = o; // with what holds it (a tracked insertion)
  while (top.parentElement && top.parentElement !== root && !top.parentElement.matches(`${LEAF_SEL},td,th`)) top = top.parentElement;
  if (top.parentElement !== root) return;
  const b = nearBlock(top, root);
  if (b) b.append(top);
}

/** The paragraph next to a node that is loose in the page body (the one before it, else after, else a new one). */
function nearBlock(n, root) {
  for (let s = n.previousSibling; s; s = s.previousSibling) {
    if (s.nodeType !== 1) continue;
    if (s.matches(LEAF_SEL) && !s.querySelector(NESTED_SEL)) return s;
    const inner = [...s.querySelectorAll(LEAF_SEL)].filter((b) => !b.querySelector(NESTED_SEL)).pop();
    if (inner && !inner.closest('[contenteditable="false"]')) return inner;
    break;
  }
  for (let s = n.nextSibling; s; s = s.nextSibling) {
    if (s.nodeType === 1 && s.matches(LEAF_SEL) && !s.querySelector(NESTED_SEL)) return s;
    if (s.nodeType === 1) break;
  }
  const p = n.ownerDocument.createElement('p');
  n.before(p);
  return p;
}

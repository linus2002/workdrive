// Live co-editing for the document editor (server mode): reads the page as blocks, sends what changed, patches
// in what others changed without disturbing the paragraph being typed in, undoes only this person's own changes,
// and works out where the others' carets are. See ./docCollab.js for the operations.
import { useCallback, useEffect, useRef, useState } from 'react';
import { joinDoc, splitDoc, sanitizeHtml, htmlToText, htmlToDocx } from './richText';

/** The size the file list shows: that of the Word file a download makes (not of the HTML kept for editing). */
const docSize = (html) => { try { return htmlToDocx(html).size; } catch { return new Blob([html]).size; } };
import { diffDoc, applyDocOps, docHtml } from './docCollab';

const newBid = () => `b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const clone = (v) => JSON.parse(JSON.stringify(v));

/** The top-level block (paragraph, heading, list, table…) a node is in. */
function blockOf(root, node) {
  let n = node && node.nodeType === 3 ? node.parentNode : node;
  while (n && n.parentNode !== root) n = n.parentNode;
  return n && n.parentNode === root ? n : null;
}
/** Characters before (node, offset) inside block. */
function textOffset(block, node, offset) {
  const r = document.createRange();
  r.selectNodeContents(block);
  try { r.setEnd(node, offset); } catch { return 0; }
  return r.toString().length;
}
/** The (text node, offset) at character `n` of block (end of block if past it). */
function pointAt(block, n) {
  const w = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
  let left = n; let last = null;
  for (let t = w.nextNode(); t; t = w.nextNode()) {
    if (left <= t.nodeValue.length) return [t, left];
    left -= t.nodeValue.length; last = t;
  }
  return last ? [last, last.nodeValue.length] : [block, block.childNodes.length];
}

/** A document's stored HTML as live content: page setup + blocks with ids (the first editor of a room seeds it). */
export function htmlToDocContent(html) {
  const { setup, body } = splitDoc(html || '');
  const head = joinDoc(setup, '').slice(0, -'</div>'.length);
  const tpl = document.createElement('template');
  tpl.innerHTML = sanitizeHtml(body) || '<p><br></p>';
  const root = tpl.content;
  for (const n of [...root.childNodes]) {
    if (n.nodeType === 3) { if (n.nodeValue.trim()) { const p = document.createElement('p'); root.insertBefore(p, n); p.appendChild(n); } else n.remove(); } else if (n.nodeType !== 1) n.remove();
  }
  if (!root.firstElementChild) root.appendChild(document.createElement('p')).appendChild(document.createElement('br'));
  fixBids([...root.children]);
  const blocks = [...root.children].map((el) => ({ id: el.getAttribute('data-bid'), html: el.outerHTML }));
  return { head, blocks };
}

/**
 * Give every block a unique id. When the browser copied an id onto a new paragraph (Enter copies the paragraph's
 * attributes, at its start the copy is even the one before), the id stays with the paragraph that still holds what
 * that id was known to hold (`known(id)`: its last HTML), and the other copies get new ids — so others' changes and
 * carets keep landing in the right paragraph. Exported for tests.
 */
export function fixBids(els, known = () => null, fresh = newBid) {
  const groups = new Map();
  for (const el of els) {
    const id = el.getAttribute('data-bid');
    if (!id || !/^[\w-]{1,40}$/.test(id)) { el.setAttribute('data-bid', fresh()); continue; }
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(el);
  }
  const used = new Set(groups.keys());
  for (const [id, list] of groups) {
    if (list.length < 2) continue;
    const prev = known(id);
    let keep = list[0];
    if (prev != null) {
      const exact = list.find((el) => el.outerHTML === prev);
      if (exact) keep = exact;
      else {
        const want = textOfHtml(prev);
        let best = -1;
        for (const el of list) { const sc = likeness(el.textContent || '', want); if (sc > best) { best = sc; keep = el; } }
      }
    }
    for (const el of list) {
      if (el === keep) continue;
      let n = fresh();
      while (used.has(n)) n = fresh();
      used.add(n);
      el.setAttribute('data-bid', n);
    }
  }
}
const textOfHtml = (h) => String(h).replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
/** How alike two texts are: their common start plus common end (an empty paragraph is like nothing). */
function likeness(a, b) {
  if (!a || !b) return a === b ? 0.5 : 0;
  const max = Math.min(a.length, b.length);
  let p = 0; while (p < max && a[p] === b[p]) p++;
  let q = 0; while (q < max - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  return p + q;
}

export function useDocLive({ ed, setupRef, setSetup, collab, readOnly, onApplied }) {
  const last = useRef(null); // content as last sent or received (from the page)
  const viewHtml = useRef(new Map()); // block id -> html in the room's view when last applied
  const own = useRef({ stack: [], i: 0 });
  const derivedAt = useRef(0);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [tick, setTick] = useState(0);

  /** The page as content: every top-level block gets an id (a duplicate, e.g. after Enter, gets a new one). */
  const read = useCallback(() => {
    const root = ed.current;
    if (!root) return null;
    for (const n of [...root.childNodes]) {
      if (n.nodeType === 3 && n.nodeValue.trim()) { const p = document.createElement('p'); root.insertBefore(p, n); p.appendChild(n); }
    }
    fixBids([...root.children], (id) => last.current?.blocks.find((b) => b.id === id)?.html ?? viewHtml.current.get(id));
    const head = joinDoc(setupRef.current, '').slice(0, -'</div>'.length);
    return { head, blocks: [...root.children].map((el) => ({ id: el.getAttribute('data-bid'), html: el.outerHTML })) };
  }, [ed, setupRef]);

  // Start: the page as loaded is the baseline. The search text goes along once edits settle.
  useEffect(() => {
    if (!collab) return;
    collab.setDerive?.(() => { const c = read(); if (!c) return null; const html = docHtml(c); return { content: htmlToText(html).slice(0, 500000), size: docSize(html) }; });
    last.current = read();
    viewHtml.current = new Map((last.current?.blocks || []).map((b) => [b.id, b.html]));
  }, [collab]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Send what changed on the page since the last send (called whenever the editor reports a change). */
  const sync = useCallback((undoable = true) => {
    if (!collab || readOnly || !last.current) return;
    const now = read();
    if (!now) return;
    const ops = diffDoc(last.current, now);
    if (!ops.length) return;
    if (undoable) {
      const o = own.current;
      o.stack = o.stack.slice(0, o.i);
      o.stack.push({ ops, inv: diffDoc(now, last.current) });
      if (o.stack.length > 300) o.stack.shift();
      o.i = o.stack.length;
      setHist({ undo: true, redo: false });
    }
    last.current = now;
    // These are now the room's view of those blocks too: a change from someone else won't redraw them.
    for (const op of ops) { if (op.t === 'put') viewHtml.current.set(op.id, op.html); else if (op.t === 'del') viewHtml.current.delete(op.id); }
    let derived = null;
    if (Date.now() - derivedAt.current > 4000) {
      derivedAt.current = Date.now();
      const html = docHtml(now);
      derived = { content: htmlToText(html).slice(0, 500000), size: docSize(html) };
    }
    collab.send(ops, derived);
    setTick((t) => t + 1);
  }, [collab, readOnly, read]);

  /**
   * Show `content` on the page. Only blocks that differ are replaced; `onlyChanged`: compare with the room's
   * previous view instead of the page (others' changes), so the paragraph being typed in isn't redrawn unless
   * someone else really changed it — and then the caret stays at the same character.
   */
  const show = useCallback((content, onlyChanged) => {
    const root = ed.current;
    if (!root || !content) return;
    const sel = document.getSelection();
    const caretBlock = sel?.rangeCount ? blockOf(root, sel.anchorNode) : null;
    const caretAt = caretBlock ? textOffset(caretBlock, sel.anchorNode, sel.anchorOffset) : null;
    const byId = new Map([...root.children].map((el) => [el.getAttribute('data-bid'), el]));
    let prev = null; let caretMoved = null;
    for (const b of content.blocks) {
      let node = byId.get(b.id);
      const changed = onlyChanged ? viewHtml.current.get(b.id) !== b.html : !node || node.outerHTML !== b.html;
      if (!node || changed) {
        const tpl = document.createElement('template');
        tpl.innerHTML = sanitizeHtml(b.html) || '<p><br></p>';
        const fresh = tpl.content.firstElementChild || document.createElement('p');
        fresh.setAttribute('data-bid', b.id);
        if (!fresh.firstChild && /^(P|H[1-6])$/.test(fresh.tagName)) fresh.appendChild(document.createElement('br'));
        if (node) { if (node === caretBlock) caretMoved = fresh; node.replaceWith(fresh); }
        node = fresh;
      }
      const want = prev ? prev.nextSibling : root.firstChild;
      if (want !== node) root.insertBefore(node, want);
      prev = node;
      byId.delete(b.id);
    }
    for (const el of byId.values()) el.remove();
    if (caretMoved && caretAt != null && document.activeElement === root) {
      const [n, o] = pointAt(caretMoved, caretAt);
      try { const r = document.createRange(); r.setStart(n, o); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); } catch { /* leave it */ }
    }
    if (content.head && content.head !== joinDoc(setupRef.current, '').slice(0, -'</div>'.length)) {
      const { setup } = splitDoc(`${content.head}</div>`);
      setupRef.current = setup;
      setSetup(setup);
    }
    viewHtml.current = new Map(content.blocks.map((b) => [b.id, b.html]));
    last.current = read();
    setTick((t) => t + 1);
    onApplied?.();
  }, [ed, read, setupRef, setSetup, onApplied]);

  // Others' changes: first send anything typed here but not sent yet, then show the room's view. While an input
  // method is composing (Chinese, Japanese, accents…), redrawing would break the composition: wait for it to end.
  const composing = useRef(false);
  const held = useRef(false);
  useEffect(() => {
    if (!collab) return undefined;
    const el = ed.current;
    const start = () => { composing.current = true; };
    const end = () => { composing.current = false; if (held.current) { held.current = false; setTimeout(() => { sync(); show(collab.view(), true); }, 0); } };
    el?.addEventListener('compositionstart', start);
    el?.addEventListener('compositionend', end);
    const off = collab.onRemote(() => {
      if (composing.current) { held.current = true; return; }
      sync();
      show(collab.view(), true);
    });
    return () => { off(); el?.removeEventListener('compositionstart', start); el?.removeEventListener('compositionend', end); };
  }, [collab, sync, show]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Undo / redo this person's own changes (as new changes; others' work since then stays). A paragraph someone
   * else changed after this person's change is left alone (returns { skipped }), so undo never wipes their typing.
   */
  const step = useCallback((dir) => {
    const o = own.current;
    const e = dir < 0 ? o.stack[o.i - 1] : o.stack[o.i];
    if (!e || !collab) return { done: false };
    sync(false);
    o.i += dir;
    const ops = dir < 0 ? e.inv : e.ops;
    const left = dir < 0 ? e.ops : e.inv; // what this change left each paragraph as
    const want = new Map();
    for (const op of left) if (op.t === 'put') want.set(op.id, op.html); else if (op.t === 'del') want.set(op.id, null);
    const now = new Map((read()?.blocks || []).map((b) => [b.id, b.html]));
    let skipped = 0;
    const safe = ops.filter((op) => {
      if ((op.t !== 'put' && op.t !== 'del') || !want.has(op.id)) return true;
      const has = now.has(op.id) ? now.get(op.id) : null;
      const exp = want.get(op.id);
      // Redrawing a paragraph cleans its HTML (attributes may come back reordered or normalised, as on a picture):
      // compare in that same cleaned form, so only a real change by someone else counts as one.
      const ok = has === exp || (has != null && exp != null && sanitizeHtml(has) === sanitizeHtml(exp));
      if (!ok) skipped += 1;
      return ok;
    });
    if (safe.length) {
      // Each paragraph was checked unchanged (above), so this replaces it outright: here, based on what the page has;
      // for the room, on its own last copy of the paragraph. Leaving the recorded base (which may differ only in how
      // the HTML is written) made it look like someone else's edit, and the paragraph was kept twice.
      const local = safe.map((op) => (op.t === 'put' && now.has(op.id) ? { ...op, base: now.get(op.id) } : op));
      const remote = safe.map((op) => (op.t === 'put' && viewHtml.current.has(op.id) ? { ...op, base: viewHtml.current.get(op.id) } : op));
      const target = applyDocOps(clone(read()), local);
      show(target, false);
      collab.send(remote);
    }
    setHist({ undo: o.i > 0, redo: o.i < o.stack.length });
    return { done: true, skipped };
  }, [collab, sync, read, show]);

  /** Where this person's caret is, for the others: { b: block id, at: character, len: selected characters }. */
  const caret = useCallback(() => {
    const root = ed.current; const sel = document.getSelection();
    if (!root || !sel?.rangeCount) return null;
    const r = sel.getRangeAt(0);
    const b = blockOf(root, r.startContainer);
    if (!b) return null;
    return { b: b.getAttribute('data-bid'), at: textOffset(b, r.startContainer, r.startOffset), len: Math.min(5000, r.toString().length) };
  }, [ed]);

  return { sync, undo: () => step(-1), redo: () => step(1), hist, caret, tick };
}

/**
 * Screen boxes for others' carets: [{ key, color, name, x, y, h }] relative to the page element (unscaled), for
 * people whose caret is in a block on this page.
 */
export function peerCarets(root, peers, zoom = 1, pageEl = null) {
  if (!root) return [];
  const page = pageEl || root.offsetParent || root.parentElement;
  if (!page) return [];
  const pr = page.getBoundingClientRect();
  const out = [];
  for (const p of peers) {
    const cu = p.cursor;
    if (!cu?.b) continue;
    const block = [...root.children].find((el) => el.getAttribute('data-bid') === cu.b);
    if (!block) continue;
    const [n, o] = pointAt(block, cu.at || 0);
    const r = document.createRange();
    try { r.setStart(n, o); r.collapse(true); } catch { continue; }
    // At a line wrap the caret's first box can be the end of the line before: take the last one (where typing goes).
    const rects = r.getClientRects();
    let rect = rects[rects.length - 1] || r.getBoundingClientRect();
    if (!rect || (!rect.height && !rect.width && !rect.top)) {
      // An empty paragraph (only <br>): its first line.
      const b = block.getBoundingClientRect();
      const lh = parseFloat(getComputedStyle(block).lineHeight) || 18;
      rect = { left: b.left + (parseFloat(getComputedStyle(block).paddingLeft) || 0), top: b.top, height: Math.min(b.height, lh * zoom) };
    }
    out.push({ key: p.conn, color: p.color, name: p.name, x: (rect.left - pr.left) / zoom, y: (rect.top - pr.top) / zoom, h: Math.max(14, rect.height / zoom) });
  }
  return out;
}

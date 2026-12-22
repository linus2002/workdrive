// Live co-editing for the document editor (server mode): reads the page as blocks, sends what changed, patches
// in what others changed without disturbing the paragraph being typed in, undoes only this person's own changes,
// and works out where the others' carets are. See ./docCollab.js for the operations.
import { useCallback, useEffect, useRef, useState } from 'react';
import { joinDoc, splitDoc, sanitizeHtml, htmlToText } from './richText';
import { diffDoc, applyDocOps, docHtml } from './docCollab';

/**
 * The size the file list shows: about that of the Word file a download makes. Estimated from the HTML (building
 * the whole .docx every few seconds while someone types made typing stutter in long or picture-heavy documents):
 * pictures count at their real size (base64 is 4/3 of it, and they don't compress), the rest as Word's zipped XML.
 */
export function docSize(html) {
  const s = String(html || '');
  let pics = 0;
  for (const m of s.matchAll(/data:image\/[a-z+]+;base64,([A-Za-z0-9+/=]+)/g)) pics += m[1].length;
  return Math.round(pics * 0.75 + (s.length - pics) * 0.3 + 6000);
}

/** The page setup without the import notes (shown once when a Word file is opened; dropping them is no edit). */
const headSansNotes = (h) => String(h ?? '').replace(/\sdata-import-notes="[^"]*"/, '');
/** A block's HTML in a form where only real differences remain (attribute order, an empty style=""…). */
const plainHtml = (h) => sanitizeHtml(String(h ?? '')).replace(/\sstyle=""/g, '');
/**
 * Whether a change is only how the page writes what it was given, not an edit: the import notes dropped from the
 * page setup, or a paragraph written differently with the same content. Opening a file never writes to it (the
 * room saves over the file with the first change it gets), so changes like these alone are never sent.
 * Exported for tests.
 */
export function noEdit(op) {
  if (op.t === 'head') return op.base != null && headSansNotes(op.v) === headSansNotes(op.base);
  if (op.t === 'put') return op.base != null && (op.html === op.base || plainHtml(op.html) === plainHtml(op.base));
  return false;
}

const newBid = () =>`b${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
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
/**
 * The editing host inside `block` that `node` is in (the text of a shape, contenteditable="true" inside a
 * contenteditable="false" box): { el, sel, i } — its class selector and its place among those in the block.
 */
function hostOf(block, node) {
  let n = node && node.nodeType === 3 ? node.parentNode : node;
  while (n && n !== block && !(n.nodeType === 1 && n.getAttribute('contenteditable') === 'true')) n = n.parentNode;
  if (!n || n === block || !n.classList?.length) return null;
  const sel = `.${[...n.classList].map((c) => CSS.escape(c)).join('.')}`;
  return { el: n, sel, i: [...block.querySelectorAll(sel)].indexOf(n) };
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

/**
 * ed: the editable page; setupRef / setSetup: the page setup; collab: the room (see coedit.js); onApplied({ others }):
 * called after changes are shown (others: someone else's); startHtml: the document the page was opened from; clean(html): a block's HTML
 * as it is stored (e.g. mail-merge fields back to their «Name» while results are previewed).
 */
export function useDocLive({ ed, setupRef, setSetup, collab, readOnly, onApplied, startHtml = null, clean = null }) {
  const last = useRef(null); // content as last sent or received (from the page)
  const viewHtml = useRef(new Map()); // block id -> html in the room's view when last applied
  const viewHead = useRef(null); // the page setup in the room's view
  const own = useRef({ stack: [], i: 0 });
  const derivedAt = useRef(0);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [tick, setTick] = useState(0);
  const cleanRef = useRef(clean);
  cleanRef.current = clean;

  // Each block's HTML is kept until something in it changes (a MutationObserver says what): sending a change then
  // serialises only the paragraphs touched, not the whole document (long documents with pictures stuttered).
  const cache = useRef(new WeakMap());
  const obs = useRef(null);
  const forget = useCallback((records) => {
    const root = ed.current;
    for (const r of records) {
      if (r.target === root) { for (const n of r.removedNodes) cache.current.delete(n); continue; }
      const b = blockOf(root, r.target);
      if (b) cache.current.delete(b);
    }
  }, [ed]);
  useEffect(() => {
    const root = ed.current;
    if (!collab || !root || typeof MutationObserver === 'undefined') return undefined;
    const o = new MutationObserver(forget);
    o.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
    obs.current = o;
    return () => { o.disconnect(); obs.current = null; cache.current = new WeakMap(); };
  }, [collab, ed, forget]);

  /** The page as content: every top-level block gets an id (a duplicate, e.g. after Enter, gets a new one). */
  const read = useCallback(() => {
    const root = ed.current;
    if (!root) return null;
    for (const n of [...root.childNodes]) {
      if (n.nodeType === 3 && n.nodeValue.trim()) { const p = document.createElement('p'); root.insertBefore(p, n); p.appendChild(n); }
    }
    const o = obs.current;
    if (o) forget(o.takeRecords());
    fixBids([...root.children], (id) => last.current?.blocks.find((b) => b.id === id)?.html ?? viewHtml.current.get(id));
    if (o) forget(o.takeRecords());
    const htmlOf = (el) => {
      let h = o ? cache.current.get(el) : undefined;
      if (h === undefined) {
        h = cleanRef.current ? cleanRef.current(el.outerHTML) : el.outerHTML;
        if (o) cache.current.set(el, h);
      }
      return h;
    };
    const head = joinDoc(setupRef.current, '').slice(0, -'</div>'.length);
    return { head, blocks: [...root.children].map((el) => ({ id: el.getAttribute('data-bid'), html: htmlOf(el) })) };
  }, [ed, setupRef, forget]);

  /** Send what changed on the page since the last send (called whenever the editor reports a change). */
  const sync = useCallback((undoable = true) => {
    if (!collab || readOnly || !last.current) return;
    const now = read();
    if (!now) return;
    const ops = diffDoc(last.current, now);
    // Nothing but the import notes going, or the page rewriting what it was given: not an edit, so nothing is sent
    // (it would make the room save its copy over the Word file). It goes along with the first real edit.
    if (!ops.length || ops.every(noEdit)) return;
    if (undoable) {
      const o = own.current;
      o.stack = o.stack.slice(0, o.i);
      o.stack.push({ ops, inv: diffDoc(now, last.current) });
      if (o.stack.length > 300) o.stack.shift();
      o.i = o.stack.length;
      setHist({ undo: true, redo: false });
    }
    last.current = now;
    // The base of each change is the block as the room has it: a block drawn from the room can be written a little
    // differently on this page (a picture's attributes in another order…), which is no change by anyone else, and
    // must not make the room merge (or keep two copies of) the paragraph.
    const sent = ops.map((op) => ((op.t === 'put' || op.t === 'del') && op.base != null && viewHtml.current.has(op.id) ? { ...op, base: viewHtml.current.get(op.id) }
      : op.t === 'head' && viewHead.current != null ? { ...op, base: viewHead.current } : op));
    // These are now the room's view of those blocks too: a change from someone else won't redraw them.
    for (const op of ops) { if (op.t === 'put') viewHtml.current.set(op.id, op.html); else if (op.t === 'del') viewHtml.current.delete(op.id); else if (op.t === 'head') viewHead.current = op.v; }
    let derived = null;
    if (Date.now() - derivedAt.current > 4000) {
      derivedAt.current = Date.now();
      const html = docHtml(now);
      derived = { content: htmlToText(html).slice(0, 500000), size: docSize(html) };
    }
    collab.send(sent, derived);
    setTick((t) => t + 1);
  }, [collab, readOnly, read]);

  const syncRef = useRef(sync);
  syncRef.current = sync;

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
    // Typing in an editing host inside the block (the text of a shape): which one, and where in it.
    const host = caretBlock ? hostOf(caretBlock, sel.anchorNode) : null;
    const hostAt = host ? { ...host, at: textOffset(host.el, sel.anchorNode, sel.anchorOffset), focused: host.el.contains(document.activeElement) } : null;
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
    } else if (caretMoved && hostAt?.focused) {
      // Someone else changed the paragraph holding the shape being typed in (its text is merged, this person's
      // typing included): typing goes on in the shape's new text, at the same character.
      const el = caretMoved.querySelectorAll(hostAt.sel)[hostAt.i];
      if (el) {
        el.setAttribute('contenteditable', 'true');
        el.focus({ preventScroll: true });
        const [n, o] = pointAt(el, hostAt.at);
        try { const r = document.createRange(); r.setStart(n, o); r.collapse(true); sel.removeAllRanges(); sel.addRange(r); } catch { /* leave it */ }
      } else root.focus({ preventScroll: true }); // the shape is gone: keys go to the page, not nowhere
    }
    if (content.head && content.head !== joinDoc(setupRef.current, '').slice(0, -'</div>'.length)) {
      const { setup } = splitDoc(`${content.head}</div>`);
      setupRef.current = setup;
      setSetup(setup);
    }
    viewHtml.current = new Map(content.blocks.map((b) => [b.id, b.html]));
    if (content.head) viewHead.current = content.head;
    last.current = read();
    setTick((t) => t + 1);
    onApplied?.({ others: !!onlyChanged }); // others: someone else's changes (not this person's undo / redo)
  }, [ed, read, setupRef, setSetup, onApplied]);

  // Start: the page is brought up to the room's current view — changes (even someone else giving the document
  // first, or resetting it) can arrive between the room opening and this editor loading and listening, and must
  // not leave the page stale. The page setup is only taken from the room when the room's differs from the one the
  // page was opened with (the page may have dropped the import notes it has just shown: that goes to the room with
  // the next change). The search text goes along once edits settle.
  useEffect(() => {
    if (!collab) return;
    collab.setFlush?.(() => syncRef.current?.());
    collab.setDerive?.(() => { const c = read(); if (!c) return null; const html = docHtml(c); return { content: htmlToText(html).slice(0, 500000), size: docSize(html) }; });
    const view = collab.view?.();
    const startHead = startHtml != null ? /^<div[^>]*>/.exec(String(startHtml))?.[0] ?? null : null;
    if (view && Array.isArray(view.blocks)) {
      const roomHead = view.head;
      show({ head: roomHead && roomHead !== startHead ? roomHead : null, blocks: view.blocks }, false);
      viewHead.current = roomHead ?? null;
      // The baseline is the room's setup: if the page's differs (import notes dropped), the next change sends it.
      if (roomHead && last.current) last.current = { ...last.current, head: roomHead };
    } else {
      last.current = read();
      viewHtml.current = new Map((last.current?.blocks || []).map((b) => [b.id, b.html]));
      viewHead.current = last.current?.head ?? null;
    }
  }, [collab]); // eslint-disable-line react-hooks/exhaustive-deps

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
    let safe = ops.filter((op) => {
      if ((op.t !== 'put' && op.t !== 'del') || !want.has(op.id)) return true;
      const has = now.has(op.id) ? now.get(op.id) : null;
      const exp = want.get(op.id);
      // Redrawing a paragraph cleans its HTML (attributes may come back reordered or normalised, as on a picture):
      // compare in that same cleaned form, so only a real change by someone else counts as one.
      const ok = has === exp || (has != null && exp != null && sanitizeHtml(has) === sanitizeHtml(exp));
      if (!ok) skipped += 1;
      return ok;
    });
    // A change that split, joined, added or removed paragraphs is undone whole or not at all: its parts depend on
    // each other (undoing an Enter removes the new paragraph and puts its text back in the old one), and doing only
    // some of them deletes or doubles text, others' included. Skipped, it stays in the history (Redo still works).
    if (skipped && ops.some((op) => op.t === 'del' || op.t === 'order' || (op.t === 'put' && op.base == null))) safe = [];
    if (safe.length) {
      // Each paragraph was checked unchanged (above), so this replaces it outright: here, based on what the page has;
      // for the room, on its own last copy of the paragraph. Leaving the recorded base (which may differ only in how
      // the HTML is written) made it look like someone else's edit, and the paragraph was kept twice.
      // (A delete carries its base too: the room keeps a block someone else changed instead of deleting it.)
      const based = (op) => op.t === 'put' || (op.t === 'del' && op.base != null);
      const local = safe.map((op) => (based(op) && now.has(op.id) ? { ...op, base: now.get(op.id) } : op));
      const remote = safe.map((op) => (based(op) && viewHtml.current.has(op.id) ? { ...op, base: viewHtml.current.get(op.id) } : op));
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

  /** Whether the page has changes not sent to the room yet. */
  const pending = useCallback(() => {
    if (!collab || readOnly || !last.current) return false;
    const now = read();
    return !!now && !diffDoc(last.current, now).every(noEdit);
  }, [collab, readOnly, read]);

  return { sync, undo: () => step(-1), redo: () => step(1), hist, caret, tick, pending };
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

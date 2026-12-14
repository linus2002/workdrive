/**
 * Live co-editing of presentations: a change is a list of small operations every copy applies in the same order.
 * Slides and shapes have stable ids, so nothing needs moving past anything else; each field is last-writer-wins
 * (two people can move different shapes, or one can move a shape while another edits its text).
 *
 *   { t: 'df', f, v, del }                 a deck field (size, theme, header/footer, sections, show settings…)
 *   { t: 'addSlide', id, at, slide }       a new slide (with its shapes)
 *   { t: 'delSlide', id }
 *   { t: 'order', ids }                    the order of the slides
 *   { t: 'sf', sl, f, v, del }             a slide field (layout, background, notes, transition…)
 *   { t: 'item', sl, f, op, id, at, v }    one comment or animation (f: 'comments' | 'anims'; op: 'add' | 'set' | 'del'),
 *                                          so two people adding comments or animations to one slide both keep theirs
 *   { t: 'iorder', sl, f, ids }            the order of a slide's comments or animations
 *   { t: 'addShape', sl, id, at, shape }   a new shape on a slide
 *   { t: 'delShape', sl, id }
 *   { t: 'zorder', sl, ids }               the stacking order of a slide's shapes
 *   { t: 'shf', sl, id, f, v, del }        one field of a shape (x, y, w, h, html, fill…)
 *
 * The Slide Master is addressed as slide MASTER. Pure functions: the server imports this file too.
 */
export const MASTER = '__master';
const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);
const DECK_SKIP = new Set(['slides', 'master']);
const SLIDE_SKIP = new Set(['id', 'shapes']);
// Pictures each browser renders for itself (charts, SmartArt): never sent.
const SHAPE_LOCAL = new Set(['png', 'pngSig']);
/** A shape (or a slide's shapes) without the pictures each browser renders for itself. */
const sendable = (shape) => { if (!shape || !Object.keys(shape).some((k) => SHAPE_LOCAL.has(k))) return clone(shape); const o = { ...shape }; SHAPE_LOCAL.forEach((k) => delete o[k]); return clone(o); };
const sendableSlide = (slide) => ({ ...clone({ ...slide, shapes: undefined }), shapes: (slide.shapes || []).map(sendable) });
// Slide fields that are lists of items with ids: changed item by item.
const ITEM_FIELDS = new Set(['comments', 'anims']);
const itemList = (v) => Array.isArray(v) && v.every((x) => x && typeof x === 'object' && typeof x.id === 'string' && x.id) && new Set(v.map((x) => x.id)).size === v.length;

const slidesOf = (deck) => [...(deck.master ? [{ ...deck.master, id: MASTER }] : []), ...(deck.slides || [])];
const findSlide = (deck, id) => (id === MASTER ? (deck.master || (deck.master = { shapes: [] })) : deck.slides.find((s) => s.id === id));

/** Operations that turn deck `a` into deck `b`. */
export function diffDeck(a, b) {
  const ops = [];
  for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (DECK_SKIP.has(f) || same(a[f], b[f])) continue;
    ops.push(b[f] !== undefined ? { t: 'df', f, v: clone(b[f]) } : { t: 'df', f, del: true });
  }
  const aIds = a.slides.map((s) => s.id); const bIds = b.slides.map((s) => s.id);
  // New slides first, then deletions: replacing the only slide must not ask anyone to delete the last one.
  // (each new slide goes after the slide before it in the new order, counted while the old slides are still there)
  const now = [...aIds];
  b.slides.forEach((s, i) => {
    if (aIds.includes(s.id)) return;
    const at = i ? now.indexOf(bIds[i - 1]) + 1 : 0;
    now.splice(at, 0, s.id);
    ops.push({ t: 'addSlide', id: s.id, at, slide: sendableSlide(s) });
  });
  for (const id of aIds) if (!bIds.includes(id)) { ops.push({ t: 'delSlide', id }); now.splice(now.indexOf(id), 1); }
  if (!same(now, bIds)) ops.push({ t: 'order', ids: bIds });
  for (const sb of slidesOf(b)) {
    const sa = slidesOf(a).find((x) => x.id === sb.id);
    if (sa) diffSlide(sa, sb, ops);
  }
  return ops;
}

function diffSlide(a, b, ops) {
  const sl = b.id;
  for (const f of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (SLIDE_SKIP.has(f) || same(a[f], b[f])) continue;
    if (ITEM_FIELDS.has(f) && itemList(a[f] || []) && itemList(b[f] || [])) { diffItems(sl, f, a[f] || [], b[f] || [], ops); continue; }
    ops.push(b[f] !== undefined ? { t: 'sf', sl, f, v: clone(b[f]) } : { t: 'sf', sl, f, del: true });
  }
  const as = a.shapes || []; const bs = b.shapes || [];
  const aIds = as.map((s) => s.id); const bIds = bs.map((s) => s.id);
  for (const id of aIds) if (!bIds.includes(id)) ops.push({ t: 'delShape', sl, id });
  bs.forEach((s, at) => { if (!aIds.includes(s.id)) ops.push({ t: 'addShape', sl, id: s.id, at, shape: sendable(s) }); });
  const kept = aIds.filter((id) => bIds.includes(id));
  if (!same(kept, bIds.filter((id) => kept.includes(id)))) ops.push({ t: 'zorder', sl, ids: bIds });
  for (const sb of bs) {
    const sa = as.find((x) => x.id === sb.id);
    if (!sa || sa === sb) continue;
    for (const f of new Set([...Object.keys(sa), ...Object.keys(sb)])) {
      if (f === 'id' || SHAPE_LOCAL.has(f) || same(sa[f], sb[f])) continue;
      ops.push(sb[f] !== undefined ? { t: 'shf', sl, id: sb.id, f, v: clone(sb[f]) } : { t: 'shf', sl, id: sb.id, f, del: true });
    }
  }
}

/** Comments / animations changed one by one (added, changed, deleted, reordered). */
function diffItems(sl, f, a, b, ops) {
  const aIds = a.map((x) => x.id); const bIds = b.map((x) => x.id);
  for (const id of aIds) if (!bIds.includes(id)) ops.push({ t: 'item', sl, f, op: 'del', id });
  b.forEach((x, at) => {
    const old = a.find((y) => y.id === x.id);
    if (!old) ops.push({ t: 'item', sl, f, op: 'add', id: x.id, at, v: clone(x) });
    else if (!same(old, x)) ops.push({ t: 'item', sl, f, op: 'set', id: x.id, v: clone(x) });
  });
  const kept = aIds.filter((id) => bIds.includes(id));
  if (!same(kept, bIds.filter((id) => kept.includes(id)))) ops.push({ t: 'iorder', sl, f, ids: bIds });
}

/** Order `list` (objects with ids) by `ids`; anything not named keeps its place after the item before it. */
function reorder(list, ids) {
  const named = ids.filter((id) => list.some((x) => x.id === id));
  const byId = new Map(list.map((x) => [x.id, x]));
  const out = named.map((id) => byId.get(id));
  list.forEach((x, i) => {
    if (named.includes(x.id)) return;
    const prev = list.slice(0, i).reverse().find((y) => named.includes(y.id));
    out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, x);
  });
  return out;
}

/** Apply operations to a deck in place (operations on slides or shapes someone deleted meanwhile are skipped). */
export function applyDeckOps(deck, ops) {
  for (const op of ops || []) {
    if (!op) continue;
    switch (op.t) {
      case 'df': if (op.del) delete deck[op.f]; else deck[op.f] = clone(op.v); break;
      case 'addSlide':
        if (!deck.slides.some((s) => s.id === op.id)) deck.slides.splice(Math.max(0, Math.min(op.at ?? deck.slides.length, deck.slides.length)), 0, { ...clone(op.slide), id: op.id });
        break;
      case 'delSlide': if (deck.slides.length > 1) deck.slides = deck.slides.filter((s) => s.id !== op.id); break;
      case 'order': deck.slides = reorder(deck.slides, op.ids || []); break;
      case 'sf': { const s = findSlide(deck, op.sl); if (!s) break; if (op.del) delete s[op.f]; else s[op.f] = clone(op.v); break; }
      case 'addShape': {
        const s = findSlide(deck, op.sl);
        if (!s) break;
        s.shapes = s.shapes || [];
        if (!s.shapes.some((x) => x.id === op.id)) s.shapes.splice(Math.max(0, Math.min(op.at ?? s.shapes.length, s.shapes.length)), 0, { ...clone(op.shape), id: op.id });
        break;
      }
      case 'delShape': { const s = findSlide(deck, op.sl); if (s) s.shapes = (s.shapes || []).filter((x) => x.id !== op.id); break; }
      case 'zorder': { const s = findSlide(deck, op.sl); if (s) s.shapes = reorder(s.shapes || [], op.ids || []); break; }
      case 'item': {
        const s = findSlide(deck, op.sl);
        if (!s || !ITEM_FIELDS.has(op.f) || typeof op.id !== 'string') break;
        const list = Array.isArray(s[op.f]) ? s[op.f].filter((x) => x && typeof x === 'object') : [];
        const i = list.findIndex((x) => x.id === op.id);
        if (op.op === 'del') { if (i >= 0) list.splice(i, 1); } else if (op.op === 'add' || op.op === 'set') {
          const v = { ...clone(op.v), id: op.id };
          if (i >= 0) list[i] = v; else if (op.op === 'add') list.splice(Math.max(0, Math.min(op.at ?? list.length, list.length)), 0, v);
        }
        s[op.f] = list;
        break;
      }
      case 'iorder': { const s = findSlide(deck, op.sl); if (s && ITEM_FIELDS.has(op.f) && Array.isArray(s[op.f])) s[op.f] = reorder(s[op.f], op.ids || []); break; }
      case 'shf': {
        const s = findSlide(deck, op.sl);
        const i = s?.shapes?.findIndex((x) => x.id === op.id) ?? -1;
        if (i < 0) break;
        const sh = { ...s.shapes[i] };
        if (op.del) delete sh[op.f]; else sh[op.f] = clone(op.v);
        s.shapes[i] = sh;
        break;
      }
      default: break;
    }
  }
  return deck;
}

/** Nothing moves past anything in a deck (ids, not positions): operations stay as they are. */
export const transformDeckOps = (ops) => ops;

/** Pictures embedded in a deck as data: URLs of at least `min` characters (except those in `skip`), as [shape, field]. */
export function bigDataUrls(deck, min, skip) {
  const out = [];
  for (const sl of [...(deck.slides || []), ...(deck.master ? [deck.master] : [])]) {
    for (const x of sl.shapes || []) {
      for (const k of ['src', 'poster', 'png']) { const v = x[k]; if (typeof v === 'string' && v.startsWith('data:') && v.length >= min && !skip?.has(v)) out.push([x, k]); }
    }
  }
  return out;
}

/**
 * Move a deck's big embedded pictures to the media store: store(dataUrl) resolves to its reference (or throws, or
 * gives the data URL back, when it can't be stored). Pictures that can't be stored are added to `skip`, so they
 * aren't tried again. Resolves to how many places now hold a reference.
 * `deck` may be a function giving the deck as it is now: the references are written into that deck once they are
 * ready, so a shape replaced meanwhile (moved, resized: a new object) gets its reference too. A picture used in
 * several places is stored once.
 */
export async function moveDataUrls(deck, store, min, skip) {
  const now = typeof deck === 'function' ? deck : () => deck;
  const refs = new Map();
  for (const [x, k] of bigDataUrls(now(), min, skip)) {
    const old = x[k];
    if (refs.has(old) || skip?.has(old)) continue;
    let ref = old;
    try { ref = await store(old); } catch { /* stays embedded */ } // eslint-disable-line no-await-in-loop
    if (ref && ref !== old) refs.set(old, ref); else skip?.add(old);
  }
  let moved = 0;
  for (const [x, k] of bigDataUrls(now(), min, skip)) { const ref = refs.get(x[k]); if (ref) { x[k] = ref; moved += 1; } }
  return moved;
}

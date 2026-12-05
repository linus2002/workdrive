/**
 * Live co-editing of documents, paragraph by paragraph. The document is its page setup (the wrapper's opening
 * tag, `head`) plus a list of top-level blocks (paragraphs, headings, lists, tables…), each with a stable id kept
 * in a data-bid attribute. A change is a list of operations every copy applies in the same order:
 *
 *   { t: 'head', v }                      the page setup (size, margins, header / footer, design…)
 *   { t: 'put', id, after, html, base }   a block's content; a new block goes after block `after` (null: first).
 *                                         `base`: the block as the sender last saw it (changes to an existing block)
 *   { t: 'del', id }                      a block removed
 *   { t: 'order', ids }                   the blocks reordered (rare: moving a paragraph)
 *
 * Two people typing in different paragraphs never touch each other's work. In the same paragraph at the same
 * moment, a change is merged with what the other person changed since `base` (both kept when they touched different
 * parts of it); when they changed the same words, the later change stays in the paragraph and the other version is
 * kept as a paragraph right after it, so nothing is lost silently. Every copy applies the operations in the server's
 * order, so every copy merges the same way. Pure functions: the server imports this file too.
 */
const clone = (v) => JSON.parse(JSON.stringify(v));

/** The stored document HTML from head and blocks. */
export const docHtml = (c) => `${c.head}${c.blocks.map((b) => b.html).join('')}</div>`;

/** Operations that turn document content `a` into `b`. */
export function diffDoc(a, b) {
  const ops = [];
  if (a.head !== b.head) ops.push({ t: 'head', v: b.head });
  const aMap = new Map(a.blocks.map((x) => [x.id, x]));
  const bIds = new Set(b.blocks.map((x) => x.id));
  for (const x of a.blocks) if (!bIds.has(x.id)) ops.push({ t: 'del', id: x.id });
  b.blocks.forEach((x, i) => {
    const old = aMap.get(x.id);
    if (!old) ops.push({ t: 'put', id: x.id, after: i ? b.blocks[i - 1].id : null, html: x.html });
    else if (old.html !== x.html) ops.push({ t: 'put', id: x.id, html: x.html, base: old.html });
  });
  // Blocks that were there before: has their order changed?
  const kept = a.blocks.map((x) => x.id).filter((id) => bIds.has(id));
  const now = b.blocks.map((x) => x.id).filter((id) => aMap.has(id));
  if (kept.join('|') !== now.join('|')) ops.push({ t: 'order', ids: b.blocks.map((x) => x.id) });
  return ops;
}

/**
 * Three-way merge of one block's HTML: `base` changed into `theirs` (already in the document) and into `mine`.
 * Each side's change is the span between their common start and end with `base`; when the spans don't overlap
 * (two people typing at different places in the paragraph) both are kept. Returns null when they overlap.
 */
export function merge3(base, theirs, mine) {
  if (theirs === base || mine === theirs) return mine;
  if (mine === base) return theirs;
  /** What `b` changed in `a`: the span [s, e) of `a` (widened to whole tags and entities) and its new text. */
  const span = (a, b) => {
    const max = Math.min(a.length, b.length);
    let p = 0;
    while (p < max && a.charCodeAt(p) === b.charCodeAt(p)) p++;
    let q = 0;
    while (q < max - p && a.charCodeAt(a.length - 1 - q) === b.charCodeAt(b.length - 1 - q)) q++;
    let s = p; let e = a.length - q;
    if (a.lastIndexOf('<', s - 1) > a.lastIndexOf('>', s - 1)) s = a.lastIndexOf('<', s - 1); // inside a tag
    else { const m = /&#?\w*$/.exec(a.slice(0, s)); if (m) s -= m[0].length; } // inside an entity
    const gt = a.indexOf('>', e); const lt = a.indexOf('<', e);
    if (gt >= 0 && (lt < 0 || gt < lt)) e = gt + 1;
    else { const m = /^#?\w*;/.exec(a.slice(e)); if (m && /&#?\w*$/.test(a.slice(0, e))) e += m[0].length; }
    // Text outside [s, e) is the same in a and b (it was inside the common start / end).
    return { s, e, text: b.slice(s, b.length - (a.length - e)) };
  };
  const t = span(base, theirs);
  const m = span(base, mine);
  if (t.s < m.e && m.s < t.e) return null; // both changed the same part
  if (t.s === m.s && t.e === m.e && t.s !== t.e) return null; // both replaced the very same words
  // In document order; at the same place an insertion goes before a replacement, and theirs (earlier) before mine.
  const [first, second] = t.s < m.s || (t.s === m.s && t.e <= m.e) ? [t, m] : [m, t];
  return base.slice(0, first.s) + first.text + base.slice(first.e, second.s) + second.text + base.slice(second.e);
}
/** Apply operations to document content in place. */
export function applyDocOps(c, ops) {
  for (const op of ops || []) {
    if (!op) continue;
    if (op.t === 'head') c.head = String(op.v);
    else if (op.t === 'put') {
      const i = c.blocks.findIndex((x) => x.id === op.id);
      if (i >= 0) {
        const cur = c.blocks[i].html;
        const mine = String(op.html);
        if (typeof op.base !== 'string' || op.base === cur) c.blocks[i] = { id: op.id, html: mine };
        else {
          // Someone else changed this paragraph since the sender saw it: merge, or keep both versions.
          const merged = merge3(op.base, cur, mine);
          if (merged != null) c.blocks[i] = { id: op.id, html: merged };
          else {
            c.blocks[i] = { id: op.id, html: mine };
            const cid = conflictId(op.id, cur, c.blocks);
            c.blocks.splice(i + 1, 0, { id: cid, html: withBid(cur, cid) });
          }
        }
      }
      else {
        // A new block goes after its neighbour; if someone deleted that meanwhile, at the end.
        const at = op.after == null ? 0 : c.blocks.findIndex((x) => x.id === op.after) + 1 || c.blocks.length;
        c.blocks.splice(at, 0, { id: op.id, html: String(op.html) });
      }
    } else if (op.t === 'del') c.blocks = c.blocks.filter((x) => x.id !== op.id);
    else if (op.t === 'order') {
      const rank = new Map((op.ids || []).map((id, i) => [id, i]));
      const named = c.blocks.filter((x) => rank.has(x.id)).sort((x, y) => rank.get(x.id) - rank.get(y.id));
      // Blocks added meanwhile by others keep their place after the block before them.
      const out = [...named];
      c.blocks.forEach((x, i) => {
        if (rank.has(x.id)) return;
        const prev = c.blocks.slice(0, i).reverse().find((y) => rank.has(y.id));
        out.splice(prev ? out.indexOf(prev) + 1 : 0, 0, x);
      });
      c.blocks = out;
    }
  }
  if (!c.blocks.length) c.blocks.push({ id: 'b0', html: '<p data-bid="b0"><br></p>' });
  return c;
}

/** A block's HTML with its data-bid set to `id` (on its outer element). */
const withBid = (html, id) => (/^<[a-z][\w-]*[^>]*\sdata-bid="[^"]*"/i.test(html) ? html.replace(/(^<[a-z][\w-]*[^>]*\sdata-bid=")[^"]*"/i, `$1${id}"`) : html.replace(/^<([a-z][\w-]*)/i, `<$1 data-bid="${id}"`));
/** The id of the kept copy in a conflict: the same on every copy (from the paragraph's id and its text), unique in the document. */
function conflictId(id, html, blocks) {
  let h = 0x811c9dc5;
  for (let k = 0; k < html.length; k++) { h ^= html.charCodeAt(k); h = Math.imul(h, 16777619) >>> 0; }
  let out = `${String(id).slice(0, 24)}-k${h.toString(36)}`;
  for (let n = 2; blocks.some((x) => x.id === out); n++) out = `${String(id).slice(0, 24)}-k${h.toString(36)}${n}`;
  return out;
}

/** Nothing to move past (blocks have ids). */
export const transformDocOps = (ops) => ops;
export const cloneDoc = clone;

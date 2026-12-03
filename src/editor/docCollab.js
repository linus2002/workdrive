/**
 * Live co-editing of documents, paragraph by paragraph. The document is its page setup (the wrapper's opening
 * tag, `head`) plus a list of top-level blocks (paragraphs, headings, lists, tables…), each with a stable id kept
 * in a data-bid attribute. A change is a list of operations every copy applies in the same order:
 *
 *   { t: 'head', v }                      the page setup (size, margins, header / footer, design…)
 *   { t: 'put', id, after, html }         a block's content; a new block goes after block `after` (null: first)
 *   { t: 'del', id }                      a block removed
 *   { t: 'order', ids }                   the blocks reordered (rare: moving a paragraph)
 *
 * Two people typing in different paragraphs never touch each other's work; in the same paragraph at the same
 * moment, the later one wins for that paragraph. Pure functions: the server imports this file too.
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
    else if (old.html !== x.html) ops.push({ t: 'put', id: x.id, html: x.html });
  });
  // Blocks that were there before: has their order changed?
  const kept = a.blocks.map((x) => x.id).filter((id) => bIds.has(id));
  const now = b.blocks.map((x) => x.id).filter((id) => aMap.has(id));
  if (kept.join('|') !== now.join('|')) ops.push({ t: 'order', ids: b.blocks.map((x) => x.id) });
  return ops;
}

/** Apply operations to document content in place. */
export function applyDocOps(c, ops) {
  for (const op of ops || []) {
    if (!op) continue;
    if (op.t === 'head') c.head = String(op.v);
    else if (op.t === 'put') {
      const i = c.blocks.findIndex((x) => x.id === op.id);
      if (i >= 0) c.blocks[i] = { id: op.id, html: String(op.html) };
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

/** Nothing to move past (blocks have ids). */
export const transformDocOps = (ops) => ops;
export const cloneDoc = clone;

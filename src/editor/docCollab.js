/**
 * Live co-editing of documents, paragraph by paragraph. The document is its page setup (the wrapper's opening
 * tag, `head`) plus a list of top-level blocks (paragraphs, headings, lists, tables…), each with a stable id kept
 * in a data-bid attribute. A change is a list of operations every copy applies in the same order:
 *
 *   { t: 'head', v, base }                     the page setup (size, margins, header / footer, design, comment
 *                                              threads…); `base`: the setup as the sender last saw it
 *   { t: 'put', id, after, next, html, base }  a block's content. A new block goes after block `after` (null:
 *                                              first), or before `next` when `after` is gone. `base`: the block as
 *                                              the sender last saw it (changes to an existing block). A changed
 *                                              block someone else deleted meanwhile comes back at the same place.
 *   { t: 'del', id, base }                     a block removed. `base`: the block as the sender last saw it (left
 *                                              out for very large blocks); a block someone changed meanwhile isn't
 *                                              lost (see foldInto)
 *   { t: 'order', ids }                        the blocks reordered (rare: moving a paragraph)
 *
 * Two people typing in different paragraphs never touch each other's work. In the same paragraph (or table) at
 * the same moment, a change is merged word by word with what the other person changed since `base`: both are kept
 * when they touched different words, tags or cells. Only when they changed the very same words does the later
 * change stay in the paragraph and the other version come right after it, marked (class "doc-conflict") so the
 * editor can point people at it — nothing is lost silently. The page setup merges setting by setting (and comment
 * threads reply by reply), so two people changing different settings keep both. Every copy applies the operations
 * in the server's order, so every copy merges the same way. Pure functions: the server imports this file too.
 */
/** The stored document HTML from head and blocks. */
export const docHtml = (c) => `${c.head}${c.blocks.map((b) => b.html).join('')}</div>`;

// A deleted block's old HTML goes with the delete up to this size (a big picture or table would bloat the room's log).
const DEL_BASE_MAX = 64 * 1024;

/** Operations that turn document content `a` into `b`. */
export function diffDoc(a, b) {
  const ops = [];
  if (a.head !== b.head) ops.push({ t: 'head', v: b.head, base: a.head });
  const aMap = new Map(a.blocks.map((x) => [x.id, x]));
  const bIds = new Set(b.blocks.map((x) => x.id));
  for (const x of a.blocks) if (!bIds.has(x.id)) ops.push(x.html.length <= DEL_BASE_MAX ? { t: 'del', id: x.id, base: x.html } : { t: 'del', id: x.id });
  b.blocks.forEach((x, i) => {
    const old = aMap.get(x.id);
    // Every put says where the block sits, so a changed block someone else deleted meanwhile comes back in place.
    const where = { after: i ? b.blocks[i - 1].id : null, next: b.blocks[i + 1]?.id ?? null };
    if (!old) ops.push({ t: 'put', id: x.id, ...where, html: x.html });
    else if (old.html !== x.html) ops.push({ t: 'put', id: x.id, ...where, html: x.html, base: old.html });
  });
  // Blocks that were there before: has their order changed?
  const kept = a.blocks.map((x) => x.id).filter((id) => bIds.has(id));
  const now = b.blocks.map((x) => x.id).filter((id) => aMap.has(id));
  if (kept.join('|') !== now.join('|')) ops.push({ t: 'order', ids: b.blocks.map((x) => x.id) });
  return ops;
}

/* ---------------- Word-level three-way merge ---------------- */

// Tokens of block HTML: whole tags, entities, words (Chinese / Japanese characters one by one), runs of spaces,
// any other character. Two changes merge when they touch different tokens.
const TOKEN = /<[^>]*>?|&#?[a-zA-Z0-9]+;|[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]|[\p{L}\p{N}\p{M}_]+|\s+|[^]/gu;
const tokensOf = (html) => html.match(TOKEN) || [];
const WORK = 2e7; // most diff steps spent on one block (the server merges too); beyond it, one coarse change

/** Edits that turn token ids `a` into `b`: [{ s, e, from, to }] — a[s..e) becomes b[from..to). */
function hunks(a, b) {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
  const N = a.length - p - q; const M = b.length - p - q;
  if (!N && !M) return [];
  const coarse = [{ s: p, e: p + N, from: p, to: p + M }];
  if (!N || !M) return coarse;
  // Myers' O(ND) diff of the middle, keeping each round's furthest points for the way back.
  const max = N + M; const maxD = Math.min(max, Math.floor(WORK / max));
  const V = new Int32Array(2 * max + 3); const off = max + 1;
  const trace = [];
  let found = -1;
  for (let d = 0; d <= maxD && found < 0; d++) {
    trace.push(V.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && V[off + k - 1] < V[off + k + 1]) ? V[off + k + 1] : V[off + k - 1] + 1;
      let y = x - k;
      while (x < N && y < M && a[p + x] === b[p + y]) { x++; y++; }
      V[off + k] = x;
      if (x >= N && y >= M) { found = d; break; }
    }
  }
  if (found < 0) return coarse;
  const steps = []; // single-token edits, last first: { del: i } or { ins: j, at: i }
  let x = N; let y = M;
  for (let d = found; d > 0; d--) {
    const v = trace[d]; const at = (k) => v[k + d + 1];
    const k = x - y;
    const pk = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
    const px = at(pk); const py = px - pk;
    while (x > px && y > py) { x--; y--; }
    if (pk === k + 1) steps.push({ ins: py, at: px }); else steps.push({ del: px });
    x = px; y = py;
  }
  const out = [];
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i];
    const s = (st.del ?? st.at) + p;
    let h = out[out.length - 1];
    if (!h || h.e !== s) { h = { s, e: s, from: -1, to: -1 }; out.push(h); }
    if (st.del != null) h.e += 1;
    else { if (h.from < 0) h.from = st.ins + p; h.to = st.ins + p + 1; }
  }
  for (const h of out) if (h.from < 0) { h.from = 0; h.to = 0; }
  return out;
}

/**
 * Three-way merge of one block's HTML: `base` changed into `theirs` (already in the document) and into `mine`.
 * Each side's changes are found word by word (tags and entities whole); when no change of one side touches a word
 * the other side changed, both are kept. Returns null when they changed the same words differently.
 */
export function merge3(base, theirs, mine) {
  if (theirs === base || mine === theirs) return mine;
  if (mine === base) return theirs;
  const dict = new Map();
  const id = (t) => { let v = dict.get(t); if (v === undefined) { v = dict.size; dict.set(t, v); } return v; };
  const tb = tokensOf(base); const tt = tokensOf(theirs); const tm = tokensOf(mine);
  const B = tb.map(id);
  const side = (toks, n) => hunks(B, toks.map(id)).map((h) => ({ ...h, n, text: toks.slice(h.from, h.to).join('') }));
  const ht = side(tt, 0); const hm = side(tm, 1);
  const keep = [...ht];
  for (const m of hm) {
    let dup = false;
    for (const t of ht) {
      if (t.s === m.s && t.e === m.e && t.text === m.text) { dup = true; break; } // both made the same change
      if (t.s < m.e && m.s < t.e) return null; // both changed the same part
      if (t.s === t.e && m.s === m.e && t.s === m.s) continue; // both typed at the same place: keep both
    }
    if (!dup) keep.push(m);
  }
  // In document order; at the same place an insertion goes before a replacement, and theirs (earlier) before mine.
  keep.sort((x, y) => x.s - y.s || (x.e > x.s) - (y.e > y.s) || x.n - y.n);
  let out = ''; let pos = 0;
  for (const h of keep) { out += tb.slice(pos, h.s).join('') + h.text; pos = Math.max(pos, h.e); }
  return out + tb.slice(pos).join('');
}

/* ---------------- Page setup: merged setting by setting ---------------- */

// The wrapper's attributes in the order the editor writes them (src/editor/richText.js joinDoc).
const HEAD_ORDER = ['class', 'data-size', 'data-orient', 'data-margins', 'data-header', 'data-header-align', 'data-footer', 'data-footer-align', 'data-design',
  'data-layout', 'data-text', 'data-refs', 'data-merge', 'data-review', 'data-comments', 'data-import-notes'];
const unesc = (v) => v.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function attrsOf(head) {
  const m = /^<div((?:\s+[\w-]+="[^"]*")*)\s*>$/.exec(String(head || ''));
  if (!m) return null;
  const out = {};
  for (const a of m[1].matchAll(/([\w-]+)="([^"]*)"/g)) out[a[1]] = a[2];
  return out;
}
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const canon = (v) => JSON.stringify(v, (k, x) => (isObj(x) ? Object.fromEntries(Object.keys(x).sort().map((key) => [key, x[key]])) : x));
const same = (x, y) => x === y || (x !== undefined && y !== undefined && canon(x) === canon(y));
/** Three-way merge of JSON values, key by key (objects); otherwise the later change (`m`) wins. */
function mergeJson(b, t, m) {
  if (same(m, b)) return t;
  if (same(t, b) || same(t, m)) return m;
  if ((isObj(t) || isObj(m)) && (t === undefined || isObj(t)) && (m === undefined || isObj(m)) && (b === undefined || isObj(b))) {
    const B = b || {}; const T = t || {}; const M = m || {};
    const out = {};
    for (const k of new Set([...Object.keys(B), ...Object.keys(T), ...Object.keys(M)])) {
      const v = mergeJson(B[k], T[k], M[k]);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  return m;
}
const BAD = Symbol('not JSON');
const jsonOf = (v) => { if (v === undefined) return undefined; try { const j = JSON.parse(unesc(v)); return isObj(j) ? j : BAD; } catch { return BAD; } };

/**
 * Three-way merge of the page setup (the wrapper's opening tag): each setting (attribute) keeps whichever side
 * changed it; settings held as JSON (design, review, mail merge, comment threads…) merge key by key, so two
 * replies to one comment, or Track Changes turned on while someone changes the margins, are both kept.
 */
export function mergeHead(base, theirs, mine) {
  if (theirs === base || mine === theirs) return mine;
  if (mine === base) return theirs;
  const b = attrsOf(base); const t = attrsOf(theirs); const m = attrsOf(mine);
  if (!b || !t || !m) return mine;
  const keys = [...new Set([...HEAD_ORDER, ...Object.keys(m), ...Object.keys(t)])].filter((k) => k in b || k in t || k in m);
  let out = '<div';
  for (const k of keys) {
    const bv = b[k]; const tv = t[k]; const mv = m[k];
    let v;
    if (mv === bv) v = tv;
    else if (tv === bv || tv === mv) v = mv;
    else {
      const jb = jsonOf(bv); const jt = jsonOf(tv); const jm = jsonOf(mv);
      if (jb === BAD || jt === BAD || jm === BAD) v = mv;
      else { const j = mergeJson(jb, jt, jm); v = j === undefined || (isObj(j) && !Object.keys(j).length) ? undefined : esc(JSON.stringify(j)); }
    }
    if (v !== undefined) out += ` ${k}="${v}"`;
  }
  return `${out}>`;
}

/** Apply operations to document content in place. */
export function applyDocOps(c, ops) {
  const later = []; // deletes of blocks changed meanwhile: settled once the batch's other changes (the join) are in
  for (const op of ops || []) {
    if (!op) continue;
    if (op.t === 'head') c.head = typeof op.base === 'string' && op.base !== c.head ? mergeHead(op.base, c.head, String(op.v)) : String(op.v);
    else if (op.t === 'put') {
      const i = c.blocks.findIndex((x) => x.id === op.id);
      if (i >= 0) {
        const cur = c.blocks[i].html;
        const mine = String(op.html);
        if (typeof op.base !== 'string' || op.base === cur) c.blocks[i] = { id: op.id, html: mine };
        else {
          // Someone else changed this paragraph since the sender saw it: merge, or keep both versions (marked).
          const merged = merge3(op.base, cur, mine);
          if (merged != null) c.blocks[i] = { id: op.id, html: merged };
          else {
            c.blocks[i] = { id: op.id, html: mine };
            const cid = conflictId(op.id, cur, c.blocks);
            c.blocks.splice(i + 1, 0, { id: cid, html: withClass(withBid(cur, cid), 'doc-conflict') });
          }
        }
      } else {
        // A block goes after its neighbour (null: first); if that one is gone, before the block that followed it;
        // else at the end. A change to a block someone deleted meanwhile brings it back there, never at the top.
        const at = (id) => (id == null ? -1 : c.blocks.findIndex((x) => x.id === id));
        let pos = op.after === null ? 0 : at(op.after) >= 0 ? at(op.after) + 1 : -1;
        if (pos < 0 && at(op.next) >= 0) pos = at(op.next);
        if (pos < 0) pos = c.blocks.length;
        const html = String(op.html);
        // A change to a paragraph someone joined to the one before it (Backspace at its start) meanwhile: the change
        // goes into the joined paragraph. Any other change to a deleted block brings it back, marked, so the
        // conflict banner points at it (its text may now be in the document twice).
        if (typeof op.base === 'string') {
          if (!foldInto(c, pos - 1, op.base, html)) c.blocks.splice(pos, 0, { id: op.id, html: withClass(html, 'doc-conflict') });
        } else c.blocks.splice(pos, 0, { id: op.id, html });
      }
    } else if (op.t === 'del') {
      const i = c.blocks.findIndex((x) => x.id === op.id);
      if (i < 0) continue;
      if (typeof op.base === 'string' && op.base !== c.blocks[i].html) later.push(op);
      else c.blocks.splice(i, 1);
    }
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
  // Someone changed a deleted block since the sender saw it (typed in the paragraph being joined to the one before):
  // their change goes into the joined paragraph, or the block stays, marked, rather than being lost.
  for (const op of later) {
    const i = c.blocks.findIndex((x) => x.id === op.id);
    if (i < 0) continue;
    const cur = c.blocks[i].html;
    if (foldInto(c, i - 1, op.base, cur)) c.blocks.splice(i, 1);
    else c.blocks[i] = { id: op.id, html: withClass(cur, 'doc-conflict') };
  }
  if (!c.blocks.length) c.blocks.push({ id: 'b0', html: '<p data-bid="b0"><br></p>' });
  return c;
}

/** What is inside a block's outer element. */
const innerOf = (html) => { const m = /^<([a-z][\w-]*)[^>]*>([\s\S]*)<\/\1>$/i.exec(html); return m ? m[2] : null; };
/**
 * A paragraph `base` was joined into block `i` (its content is there, once): put `now` (the paragraph's content as
 * changed by someone else meanwhile) in its place there. Returns whether it did. Joining paragraphs while someone
 * typed in the second one used to keep that paragraph twice, unmarked.
 */
function foldInto(c, i, base, now) {
  const into = c.blocks[i];
  const from = innerOf(base); const to = innerOf(now);
  if (!into || from == null || to == null) return false;
  if (!from.replace(/<[^>]*>|&nbsp;|\s/g, '')) return false; // an empty paragraph: nothing to find it by
  const at = into.html.indexOf(from);
  if (at < 0 || into.html.indexOf(from, at + 1) >= 0 || at < into.html.indexOf('>') + 1) return false;
  c.blocks[i] = { id: into.id, html: into.html.slice(0, at) + to + into.html.slice(at + from.length) };
  return true;
}
/** A block's HTML with its data-bid set to `id` (on its outer element). */
const withBid = (html, id) => (/^<[a-z][\w-]*[^>]*\sdata-bid="[^"]*"/i.test(html) ? html.replace(/(^<[a-z][\w-]*[^>]*\sdata-bid=")[^"]*"/i, `$1${id}"`) : html.replace(/^<([a-z][\w-]*)/i, `<$1 data-bid="${id}"`));
/** A block's HTML with a class added to its outer element. */
const withClass = (html, cls) => {
  const open = /^<[a-z][\w-]*[^>]*>/i.exec(html)?.[0];
  if (!open) return html;
  const tag = /\sclass="([^"]*)"/.test(open)
    ? open.replace(/\sclass="([^"]*)"/, (m, v) => (v.split(/\s+/).includes(cls) ? m : ` class="${v ? `${v} ` : ''}${cls}"`))
    : open.replace(/^<([a-z][\w-]*)/i, `<$1 class="${cls}"`);
  return tag + html.slice(open.length);
};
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

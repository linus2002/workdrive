// Undo history for the slide editor. Each step is a snapshot of the deck, stored compactly:
//  - large strings (pictures or media still kept as data: URLs, chart pictures…) are kept once, by reference;
//  - each slide is its own JSON string, and a slide that didn't change shares the previous step's string;
//  - the history is capped by size (and by count), dropping the oldest steps first.
// So a deck with a large video costs the same per step as one without, and a step only adds the slides that changed.
// A large string that only older steps still use (a replaced picture, an earlier SmartArt image) counts toward the
// size cap, and is let go as soon as no step uses it any more.

const BIG = 4096; // strings at least this long are interned
export const HISTORY_LIMITS = { steps: 100, bytes: 24 * 1024 * 1024 };

export function createHistory(limits = HISTORY_LIMITS) {
  const pool = new Map(); // big string → token
  const byToken = new Map(); // token → big string
  let n = 0;
  let seen = null; // the tokens used by the JSON being written
  const intern = (s) => { let t = pool.get(s); if (!t) { t = `\u0001wdbig${(n += 1)}`; pool.set(s, t); byToken.set(t, s); } return t; };
  const replacer = (k, v) => { if (typeof v !== 'string' || v.length < BIG) return v; const t = intern(v); seen.add(t); return t; };
  const stringify = (v) => { seen = new Set(); const json = JSON.stringify(v, replacer); const toks = [...seen]; seen = null; return { json, toks }; };
  const reviver = (k, v) => (typeof v === 'string' && v.charCodeAt(0) === 1 && byToken.has(v) ? byToken.get(v) : v);
  const stack = [];
  let at = -1;

  const snap = (deck, prev) => {
    const { slides, ...rest } = deck;
    const { json: head, toks: headToks } = stringify(rest);
    const prevById = new Map((prev?.slides || []).map((x) => [x.id, x]));
    let added = head === prev?.head ? 0 : head.length;
    const list = slides.map((sl) => {
      const { json, toks } = stringify(sl);
      const old = prevById.get(sl.id);
      if (old?.json === json) return old; // shared with the previous step
      added += json.length;
      return { id: sl.id, json, toks };
    });
    return { head: head === prev?.head ? prev.head : head, headToks, slides: list, bytes: added * 2 };
  };
  const tokensOf = (sn, into = new Set()) => { for (const t of sn.headToks) into.add(t); for (const x of sn.slides) for (const t of x.toks) into.add(t); return into; };
  /** Bytes of the large strings that only steps other than the current one use (the live deck holds the rest). */
  const poolExtra = () => {
    const all = new Set(); for (const e of stack) tokensOf(e.snap, all);
    const cur = stack[at] ? tokensOf(stack[at].snap) : new Set();
    let b = 0; for (const t of all) if (!cur.has(t)) b += (byToken.get(t)?.length || 0) * 2;
    return b;
  };
  /** Let go of large strings no step uses any more. */
  const prune = () => {
    const keep = new Set(); for (const e of stack) tokensOf(e.snap, keep);
    for (const [t, str] of byToken) if (!keep.has(t)) { byToken.delete(t); pool.delete(str); }
  };
  const same = (a, b) => a && b && a.head === b.head && a.slides.length === b.slides.length && a.slides.every((x, i) => x.json === b.slides[i].json);
  const trim = () => {
    let total = stack.reduce((t, e) => t + e.snap.bytes, 0) + poolExtra();
    while (stack.length > 1 && (stack.length > limits.steps || total > limits.bytes) && at > 0) {
      const first = stack.shift();
      total -= first.snap.bytes;
      at -= 1;
      // the new first step must stand on its own: count its shared strings too
      const s = stack[0].snap;
      s.bytes = (s.head.length + s.slides.reduce((t, x) => t + x.json.length, 0)) * 2;
      total = stack.reduce((t, e) => t + e.snap.bytes, 0) + poolExtra();
    }
    prune();
  };
  return {
    /** Record the deck (meta: { cur, sel }). Returns false when nothing changed. */
    record(deck, meta = {}) {
      const prev = stack[at]?.snap;
      const s = snap(deck, prev);
      if (same(s, prev)) return false;
      stack.splice(at + 1);
      stack.push({ snap: s, meta });
      at = stack.length - 1;
      trim();
      return true;
    },
    /** Replace the current step (e.g. after media were moved out of the deck). */
    reset(deck, meta = {}) { stack.length = 0; stack.push({ snap: snap(deck, null), meta }); at = 0; prune(); },
    canUndo: () => at > 0,
    canRedo: () => at < stack.length - 1,
    /** Step back / forward: { deck, meta } or null. */
    undo() { if (at <= 0) return null; at -= 1; return this.current(); },
    redo() { if (at >= stack.length - 1) return null; at += 1; return this.current(); },
    current() {
      const e = stack[at];
      if (!e) return null;
      const deck = JSON.parse(e.snap.head, reviver);
      deck.slides = e.snap.slides.map((x) => JSON.parse(x.json, reviver));
      return { deck, meta: e.meta };
    },
    /** Size information (tests and diagnostics). */
    stats: () => ({ steps: stack.length, at, bytes: stack.reduce((t, e) => t + e.snap.bytes, 0), pooled: pool.size, pooledBytes: [...byToken.values()].reduce((t, x) => t + x.length * 2, 0) }),
  };
}

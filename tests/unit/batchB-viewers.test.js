// F1: the audio player keeps playing when the waveform's download turns the file's URL into a local one.
// F2: moving to the next / previous PDF never shows the previous file's pages (or a late load of them).
// F3: Escape in a slide show closes an open menu first; only the next Escape ends the show.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { pinnedSrc } from '../../src/viewing/AudioPlayer.jsx';
import { showEscapeStep } from '../../src/slides/SlideEditor.jsx';

describe('audio player keeps its source while the same file is open (F1)', () => {
  it('keeps the server address when the bytes arrive as a local blob: URL', () => {
    const a = pinnedSrc(null, 'f1@1', '/api/files/f1/content', '/api/files/f1/content');
    const b = pinnedSrc(a, 'f1@1', 'blob:local-1', 'blob:local-1');
    expect(b).toBe(a); // same object: React keeps the state, the <audio> src doesn't change
    expect(b.url).toBe('/api/files/f1/content');
  });

  it('moves to the new address for another file or a new version', () => {
    const a = pinnedSrc(null, 'f1@1', '/api/files/f1/content', '/api/files/f1/content');
    expect(pinnedSrc(a, 'f2@1', '/api/files/f2/content', '/api/files/f2/content').url).toBe('/api/files/f2/content');
    expect(pinnedSrc(a, 'f1@2', 'blob:v2', 'blob:v2').url).toBe('blob:v2');
  });

  it('takes the first address once there is one, and real bytes over the sample tone', () => {
    const none = pinnedSrc(null, 'f1@1', null, null);
    const sample = pinnedSrc(none, 'f1@1', 'blob:sample', null);
    expect(sample.url).toBe('blob:sample');
    expect(pinnedSrc(sample, 'f1@1', 'blob:sample', null)).toBe(sample);
    expect(pinnedSrc(sample, 'f1@1', 'blob:real', 'blob:real').url).toBe('blob:real');
    // a re-made sample tone (the old address was revoked) is followed
    expect(pinnedSrc(sample, 'f1@1', 'blob:sample-2', null).url).toBe('blob:sample-2');
  });
});

describe('slide show Escape closes one thing at a time (F3)', () => {
  it('an open menu first, then the grid, then the pen, then the show', () => {
    expect(showEscapeStep({ menu: true, grid: false, tool: 'pen' })).toBe('menu');
    expect(showEscapeStep({ menu: false, grid: true, tool: 'arrow' })).toBe('grid');
    expect(showEscapeStep({ menu: false, grid: false, tool: 'laser' })).toBe('tool');
    expect(showEscapeStep({ menu: false, grid: false, tool: 'arrow' })).toBe('finish');
  });
});

/* ---------------- F2: usePdfDocument, run with a minimal hooks runtime ---------------- */

/** Just enough of React's hooks to run one hook outside a renderer: state, refs, effects (run after each render). */
function makeReact() {
  const H = { cur: null };
  const slot = (init) => { const h = H.cur; const i = h.i++; if (!(i in h.slots)) h.slots[i] = init(); return h.slots[i]; };
  return {
    H,
    useState(init) {
      const s = slot(() => ({ v: typeof init === 'function' ? init() : init }));
      const h = H.cur;
      return [s.v, (nv) => { const v = typeof nv === 'function' ? nv(s.v) : nv; if (!Object.is(v, s.v)) { s.v = v; h.dirty = true; } }];
    },
    useRef(init) { return slot(() => ({ current: init })); },
    useEffect(fn, deps) {
      const s = slot(() => ({ deps: undefined, cleanup: null, fresh: true }));
      if (s.fresh || !deps || deps.some((d, k) => !Object.is(d, s.deps[k]))) H.cur.pending.push({ s, fn, deps });
    },
    useMemo(fn, deps) {
      const s = slot(() => ({ deps: undefined, v: undefined, fresh: true }));
      if (s.fresh || deps.some((d, k) => !Object.is(d, s.deps[k]))) { s.v = fn(); s.deps = deps; s.fresh = false; }
      return s.v;
    },
    useLayoutEffect() {},
    useCallback(fn) { return fn; },
    useContext() { return null; },
    createContext() { return {}; },
  };
}
function renderHook(R, hook) {
  const h = { slots: {}, i: 0, pending: [], dirty: false, out: undefined };
  const render = (...args) => {
    h.args = args;
    for (let n = 0; n < 20; n++) {
      h.dirty = false; h.i = 0; h.pending = [];
      R.H.cur = h;
      h.out = hook(...args);
      for (const p of h.pending) { p.s.cleanup?.(); p.s.deps = p.deps; p.s.fresh = false; p.s.cleanup = p.fn() || null; }
      if (!h.dirty) break;
    }
    return h.out;
  };
  return { render, rerender: () => render(...h.args), result: () => h.out };
}
const tick = () => new Promise((r) => setTimeout(r, 0));
const settle = async (view) => { for (let i = 0; i < 10; i++) { await tick(); view.rerender(); } return view.result(); };

describe('PDF preview: another file never shows the previous one (F2)', () => {
  afterEach(() => { vi.doUnmock('react'); vi.doUnmock('../../src/utils/pdfThumb.js'); vi.doUnmock('../../src/i18n/index.js'); vi.resetModules(); });

  async function load() {
    vi.resetModules();
    const R = makeReact();
    vi.doMock('react', () => ({ ...R, default: R }));
    vi.doMock('../../src/i18n/index.js', () => ({ t: (s) => s, useActiveT: () => (s) => s }));
    // pdf.js stand-in: a "document" remembers which file's bytes it was made from.
    vi.doMock('../../src/utils/pdfThumb.js', () => ({
      loadPdfjs: async () => ({
        getDocument: ({ data }) => ({ promise: Promise.resolve({ file: new TextDecoder().decode(data), numPages: 1, getPage: async () => ({ getViewport: () => ({ width: 100, height: 140 }) }), destroy() {} }) }),
      }),
    }));
    const mod = await import('../../src/viewing/PdfPages.jsx');
    return { R, ...mod };
  }
  const bytes = (name) => ({ arrayBuffer: async () => new TextEncoder().encode(name).buffer });
  /** A source whose bytes arrive only when the test says so. */
  const deferred = (name) => { let go; const p = new Promise((r) => { go = () => r(bytes(name)); }); return { source: () => p, go }; };

  it('pdfFileOf names the file part of the key', async () => {
    const { pdfFileOf } = await load();
    expect(pdfFileOf('abc@3#etag')).toBe('abc');
    expect(pdfFileOf('abc@4#other')).toBe('abc');
  });

  it('shows nothing of file A from the moment file B is asked for, then B', async () => {
    const { R, usePdfDocument } = await load();
    const A = deferred('A'); const B = deferred('B');
    const view = renderHook(R, (src, key) => usePdfDocument(src, key, 0));
    view.render(A.source, 'A@1#x');
    A.go();
    expect((await settle(view)).doc.file).toBe('A');
    const first = view.render(B.source, 'B@1#y'); // the very render the preview moves to B
    expect(first.doc).toBe(null);
    expect(first.sizes).toBe(null);
    expect((await settle(view)).doc).toBe(null); // still loading B: blank, not A's pages
    B.go();
    expect((await settle(view)).doc.file).toBe('B');
  });

  it('a load of the previous file that finishes late is ignored', async () => {
    const { R, usePdfDocument } = await load();
    const A = deferred('A'); const B = deferred('B');
    const view = renderHook(R, (src, key) => usePdfDocument(src, key, 0));
    view.render(A.source, 'A@1#x');
    view.render(B.source, 'B@1#y');
    B.go();
    expect((await settle(view)).doc.file).toBe('B');
    A.go();
    expect((await settle(view)).doc.file).toBe('B');
  });

  it('a new version of the same file keeps its pages up until the new copy is ready', async () => {
    const { R, usePdfDocument } = await load();
    const v1 = deferred('A'); const v2 = deferred('A2');
    const view = renderHook(R, (src, key) => usePdfDocument(src, key, 0));
    view.render(v1.source, 'A@1#x');
    v1.go();
    expect((await settle(view)).doc.file).toBe('A');
    expect(view.render(v2.source, 'A@2#z').doc.file).toBe('A');
    v2.go();
    expect((await settle(view)).doc.file).toBe('A2');
  });
});

// Safety of the document and presentation editors: print header/footer escaping, online-video and link checks,
// shape ids in animation CSS, XML-illegal characters in exports, zip bombs, damaged parts, and co-editing merges.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { deflateRawSync } from 'node:zlib';
import { printDoc, joinDoc, splitDoc, DEFAULT_SETUP, cssString, xmlEsc } from '../../src/editor/richText.js';
import { embedUrl, safeMediaSrc, safeLink, onlineVideoSrc } from '../../src/slides/extras.js';
import { normalizeDeck } from '../../src/slides/deck.js';
import { sequenceCss, buildSequence } from '../../src/slides/anim.js';
import { xmlEsc as pptxXmlEsc } from '../../src/slides/pptxParts.js';
import { parseXml } from '../../src/slides/xml.js';
import { readZip, ZipError } from '../../src/utils/zip.js';
import { merge3, applyDocOps, diffDoc } from '../../src/editor/docCollab.js';
import { fixBids } from '../../src/editor/docLive.js';

describe('printing a document', () => {
  const realDocument = globalThis.document;
  afterEach(() => { globalThis.document = realDocument; vi.unstubAllGlobals(); });
  const printed = (setup, ua = 'Mozilla/5.0 Chrome/130.0 Safari/537.36') => {
    vi.stubGlobal('navigator', { userAgent: ua });
    let written = '';
    const frame = { setAttribute() {}, style: {}, contentDocument: { open() {}, write(s) { written += s; }, close() {} }, contentWindow: { addEventListener() {}, focus() {}, print() {} }, remove() {} };
    globalThis.document = { createElement: () => frame, body: { appendChild() {} } };
    printDoc(joinDoc({ ...DEFAULT_SETUP, ...setup }, '<p>hi</p>'), 'T');
    return written;
  };
  it('a header or footer can’t end the <style> element (no script injection)', () => {
    const evil = '</style><img src=x onerror=alert(document.domain)>';
    const out = printed({ header: evil, footer: `"};body{display:none}${evil}` });
    expect(out).not.toContain('<img src=x');
    expect(out.match(/<\/style>/g)).toHaveLength(1); // only the real end of the stylesheet
    const style = out.slice(out.indexOf('<style>') + '<style>'.length, out.indexOf('</style>'));
    expect(style).not.toContain('<');
  });
  it('keeps the page fields as print counters', () => {
    const out = printed({ header: 'Page {PAGE} of {NUMPAGES}' });
    expect(out).toContain('"Page " counter(page) " of " counter(pages)');
  });
  it('other browsers (no page margin boxes) print the header on every page, without page numbers', () => {
    const out = printed({ header: 'Acme · Page {PAGE} of {NUMPAGES}', footer: '{PAGE}' }, 'Mozilla/5.0 Firefox/133.0');
    expect(out).not.toContain('@top-');
    expect(out).toContain('position:fixed');
    expect(out).toContain('>Acme</div>');
    expect(out).not.toMatch(/PAGE|Page/);
  });
  it('CSS strings escape quotes, backslashes, markup and control characters', () => {
    expect(cssString('a"b\\c<d>&\n')).toBe('"a\\22 b\\5c c\\3c d\\3e \\26 \\a "');
  });
  it('stored headers lose control characters', () => {
    expect(splitDoc(joinDoc({ ...DEFAULT_SETUP, header: 'A\u0000B\u001bC' }, '<p>x</p>')).setup.header).toBe('ABC');
  });
});

describe('online video, links and media on slides', () => {
  it('embeds only well-known video players, over https', () => {
    expect(embedUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(embedUrl('youtu.be/dQw4w9WgXcQ')).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(embedUrl('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ')).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(embedUrl('https://vimeo.com/123456789')).toBe('https://player.vimeo.com/video/123456789');
    for (const bad of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'http://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'https://evil.example/?youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.example/embed/dQw4w9WgXcQ', 'https://evil.example/page', '/api/items']) {
      expect(embedUrl(bad)).toBeNull();
    }
  });
  it('a stored deck can’t smuggle a page into the video frame, a script link or a CSS-breaking id', () => {
    const deck = normalizeDeck({ slides: [{ id: 's1', shapes: [
      { id: 'v1', kind: 'media', media: 'online', src: 'javascript:alert(1)', x: 0, y: 0, w: 10, h: 10 },
      { id: 'v2', kind: 'media', media: 'online', src: 'https://youtu.be/dQw4w9WgXcQ', x: 0, y: 0, w: 10, h: 10 },
      { id: 'i1', kind: 'image', src: 'javascript:alert(1)', x: 0, y: 0, w: 10, h: 10 },
      { id: 'i2', kind: 'image', src: 'data:image/png;base64,AAAA', x: 0, y: 0, w: 10, h: 10 },
      { id: 't1', kind: 'text', html: '<p>x</p>', link: { url: 'javascript:alert(1)' }, x: 0, y: 0, w: 10, h: 10 },
      { id: 't2', kind: 'text', html: '<p>x</p>', link: { url: 'example.com' }, x: 0, y: 0, w: 10, h: 10 },
      { id: 'x"]{}</style><script>', kind: 'text', html: '<p>y</p>', x: 0, y: 0, w: 10, h: 10 },
    ] }] });
    const [v1, v2, i1, i2, t1, t2, odd] = deck.slides[0].shapes;
    expect(v1.src).toBeUndefined();
    expect(v2.src).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(i1.src).toBeUndefined();
    expect(i2.src).toBe('data:image/png;base64,AAAA');
    expect(t1.link).toBeUndefined();
    expect(t2.link).toEqual({ url: 'https://example.com' });
    expect(odd.id).toMatch(/^[\w-]+$/);
  });
  it('media sources: stored, embedded or (pictures only) https', () => {
    expect(safeMediaSrc('wdmedia:abcd1234')).toBe('wdmedia:abcd1234');
    expect(safeMediaSrc('data:video/mp4;base64,AAAA')).toBe('data:video/mp4;base64,AAAA');
    expect(safeMediaSrc('data:text/html;base64,AAAA')).toBeNull();
    expect(safeMediaSrc('https://example.com/a.png')).toBeNull();
    expect(safeMediaSrc('https://example.com/a.png', { web: true })).toBe('https://example.com/a.png');
    expect(safeLink({ action: 'next' })).toEqual({ action: 'next' });
    expect(safeLink({ url: 'vbscript:x' })).toBeNull();
  });
  it('animation CSS escapes shape ids', () => {
    const shape = { id: 'a"]{}</style>', kind: 'text', x: 0, y: 0, w: 10, h: 10 };
    const groups = buildSequence({ shapes: [shape], anims: [{ id: 'n1', shapeId: shape.id, cls: 'entr', effect: 'fade', start: 'click', dur: 0.5, delay: 0 }] });
    const css = sequenceCss(groups, { pos: 1, size: { w: 100, h: 100 } });
    expect(css).not.toContain('</style>');
    expect(css).not.toContain('"]{}');
  });
});

describe('exports', () => {
  it('strip characters XML 1.0 doesn’t allow (Word and PowerPoint refuse such files)', () => {
    const s = 'a\u0000b\u0008c\u000bd\u001fe￾f\uD800g\tok\n😀';
    expect(xmlEsc(s)).toBe('abcdefg\tok\n😀');
    expect(pptxXmlEsc(s)).toBe('abcdefg\tok\n😀');
    expect(xmlEsc('<a & "b">')).toBe('&lt;a &amp; &quot;b&quot;&gt;');
  });
});

/** A one-entry ZIP whose central directory declares `declared` bytes for a deflated entry. */
function zipWith(data, declared) {
  const comp = deflateRawSync(data);
  const name = Buffer.from('big.txt');
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(declared, 22); local.writeUInt16LE(name.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(8, 10);
  cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(declared, 24); cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(0, 42);
  const body = Buffer.concat([local, name, comp]);
  const dir = Buffer.concat([cen, name]);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(body.length, 16);
  return new Blob([Buffer.concat([body, dir, end])]);
}

describe('zip bombs', () => {
  it('an entry that unpacks to more than it declares is refused', async () => {
    const big = Buffer.alloc(5 * 1024 * 1024, 0x41); // 5 MB of "A" deflates to a few KB
    await expect(readZip(zipWith(big, 1000))).rejects.toBeInstanceOf(ZipError);
  });
  it('the total actually unpacked is capped', async () => {
    const big = Buffer.alloc(2 * 1024 * 1024, 0x42);
    await expect(readZip(zipWith(big, big.length), { maxBytes: 1024 * 1024 })).rejects.toBeInstanceOf(ZipError);
  });
  it('an honest entry still reads', async () => {
    const data = Buffer.from('hello hello hello');
    const [e] = await readZip(zipWith(data, data.length));
    expect(Buffer.from(e.data).toString()).toBe('hello hello hello');
  });
});

describe('online videos from other sites', () => {
  it('keep their https address (shown as a link), known players embed, unsafe ones are dropped', () => {
    expect(onlineVideoSrc('https://vimeo.com/123456789')).toBe('https://player.vimeo.com/video/123456789');
    expect(onlineVideoSrc('https://videos.example.org/watch/42')).toBe('https://videos.example.org/watch/42');
    expect(onlineVideoSrc('http://videos.example.org/watch/42')).toBeNull();
    expect(onlineVideoSrc('javascript:alert(1)')).toBeNull();
    expect(onlineVideoSrc('https://user:pw@example.org/v')).toBeNull();
  });
});

describe('damaged .pptx parts', () => {
  it('are detected', () => {
    expect(parseXml('<a><b/></a>').broken).toBeUndefined();
    expect(parseXml('<a><b>cut off').broken).toBeTruthy();
    expect(parseXml('').broken).toBeTruthy();
    expect(parseXml('<a></b></a>').broken).toBeTruthy();
  });
});

describe('co-editing one paragraph', () => {
  const P = (t) => `<p data-bid="a">${t}</p>`;
  it('two people typing at different places in it keep both', () => {
    expect(merge3(P('Hello world'), P('Hello big world'), P('Hello world!'))).toBe(P('Hello big world!'));
    expect(merge3(P('Hello world'), P('Hello world A'), P('Hello world B'))).toBe(P('Hello world A B'));
    expect(merge3(P('a &amp; b'), P('a &amp; bc'), P('za &amp; b'))).toBe(P('za &amp; bc'));
  });
  it('changes to the same words keep both versions (nothing is dropped silently), the same on every copy', () => {
    const start = { head: '<div>', blocks: [{ id: 'a', html: P('Hello world') }] };
    const ann = { head: '<div>', blocks: [{ id: 'a', html: P('Hi world') }] };
    const bo = { head: '<div>', blocks: [{ id: 'a', html: P('Yo world') }] };
    const opsA = diffDoc(start, ann); const opsB = diffDoc(start, bo);
    const server = applyDocOps(applyDocOps(JSON.parse(JSON.stringify(start)), opsA), opsB);
    const other = applyDocOps(applyDocOps(JSON.parse(JSON.stringify(start)), opsA), opsB);
    expect(server).toEqual(other);
    expect(server.blocks.map((b) => b.html).join('')).toContain('Hi world');
    expect(server.blocks.map((b) => b.html).join('')).toContain('Yo world');
    expect(new Set(server.blocks.map((b) => b.id)).size).toBe(server.blocks.length);
    expect(server.blocks[1].html).toContain(`data-bid="${server.blocks[1].id}"`);
  });
  it('a paragraph no one else changed is simply replaced', () => {
    const start = { head: '<div>', blocks: [{ id: 'a', html: P('x') }] };
    const next = { head: '<div>', blocks: [{ id: 'a', html: P('xy') }] };
    expect(applyDocOps(JSON.parse(JSON.stringify(start)), diffDoc(start, next))).toEqual(next);
  });
});

describe('paragraph ids after Enter', () => {
  const el = (id, text) => {
    const attrs = new Map([['data-bid', id]]);
    return { getAttribute: (k) => attrs.get(k) ?? null, setAttribute: (k, v) => attrs.set(k, v), get outerHTML() { return `<p data-bid="${attrs.get('data-bid')}">${text}</p>`; }, textContent: text };
  };
  let n = 0;
  const fresh = () => `new${++n}`;
  it('the copy the browser made gets a new id; the id stays with the paragraph that kept the text', () => {
    // Enter at the start of "Hello": the browser's copy (empty) comes first, with the same id.
    const a = el('b1', ''); const b = el('b1', 'Hello');
    fixBids([a, b], () => '<p data-bid="b1">Hello</p>', fresh);
    expect(b.getAttribute('data-bid')).toBe('b1');
    expect(a.getAttribute('data-bid')).not.toBe('b1');
    // Enter in the middle: the first part keeps more of the old text.
    const c = el('b2', 'Hello '); const d = el('b2', 'world');
    fixBids([c, d], () => '<p data-bid="b2">Hello world</p>', fresh);
    expect(c.getAttribute('data-bid')).toBe('b2');
    expect(d.getAttribute('data-bid')).not.toBe('b2');
  });
  it('ids are unique afterwards, and bad ids are replaced', () => {
    const list = [el('x', '1'), el('x', '2'), el('x', '3'), el('bad id"', '4')];
    fixBids(list, () => null, fresh);
    const ids = list.map((e) => e.getAttribute('data-bid'));
    expect(new Set(ids).size).toBe(4);
    expect(ids[0]).toBe('x');
    expect(ids[3]).toMatch(/^[\w-]+$/);
  });
});

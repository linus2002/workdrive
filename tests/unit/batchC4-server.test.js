// Audit 4, code health: .zip files are deflated and refuse what would need ZIP64 (C5); the stored-deck sanitizer
// (validShape / normalizeDeck) with hostile input, presentation media ids as the server checks them, and text being
// typed kept when the Slides editor switches views (C11); link activity labels and messages (S12, S11).
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { makeZip, deflateRaw, makeDocx, ZIP_MAX_ENTRIES } from '../../src/utils/exporters.js';
import { readZip, readZipIndex } from '../../src/utils/zip.js';
import { validShape, normalizeDeck } from '../../src/slides/deck.js';
import { hashOf } from '../../src/slides/media.js';
import { LINK_EVENTS } from '../../src/utils/sharing.js';
import { uploadErrorText } from '../../src/views/publicUpload.js';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { startServer, addUser, client } from '../../server/test/helpers.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

describe('C5: makeZip deflates and stays a valid archive', () => {
  it('raw deflate round-trips through zlib for text, binary-like and repetitive data', () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32;
    for (let t = 0; t < 60; t++) {
      const n = Math.floor(rnd() * 70000) + 20;
      const a = new Uint8Array(n);
      for (let i = 0; i < n; i++) a[i] = rnd() < 0.4 && i > 40 ? a[i - 1 - Math.floor(rnd() * 40000) % i] : 97 + Math.floor(rnd() * (1 + (t % 26)));
      const d = deflateRaw(a);
      if (d) expect(Buffer.compare(zlib.inflateRawSync(d), Buffer.from(a))).toBe(0);
    }
    const xml = '<row><c r="A1" t="s"><v>1</v></c></row>'.repeat(5000);
    const d = deflateRaw(new TextEncoder().encode(xml));
    expect(d.length).toBeLessThan(xml.length / 5);
    expect(zlib.inflateRawSync(d).toString()).toBe(xml);
    // Random bytes don't shrink: stored instead.
    expect(deflateRaw(Uint8Array.from({ length: 5000 }, () => Math.floor(Math.random() * 256)))).toBeNull();
  });

  it('XML is deflated (method 8), pictures and empty entries are stored, and everything reads back', async () => {
    const xml = `<?xml version="1.0"?><root>${'<p>Hello world</p>'.repeat(2000)}</root>`;
    const png = new Uint8Array(4000).map((_, i) => i % 251);
    const blob = makeZip([{ path: 'a.xml', data: xml }, { path: 'media/pic.png', data: png }, { path: 'empty/', data: new Uint8Array() }]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const idx = readZipIndex(bytes);
    expect(idx.map((e) => [e.path, e.method])).toEqual([['a.xml', 8], ['media/pic.png', 0], ['empty/', 0]]);
    expect(idx[0].csize).toBeLessThan(idx[0].size / 10);
    const back = await readZip(blob);
    expect(new TextDecoder().decode(back[0].data)).toBe(xml);
    expect([...back[1].data]).toEqual([...png]);
    expect(blob.size).toBeLessThan(xml.length / 4);
  });

  it('refuses an archive that would need ZIP64 instead of writing a wrong entry count', () => {
    const many = Array.from({ length: ZIP_MAX_ENTRIES + 1 }, (_, i) => ({ path: `f${i}`, data: new Uint8Array() }));
    expect(() => makeZip(many)).toThrow(/Too many files/);
    try { makeZip(many); } catch (e) { expect(e.code).toBe('zip_limit'); }
    expect(() => makeZip(many.slice(0, 3))).not.toThrow();
    const msg = 'Too many files for one .zip (at most 65,534). Download fewer at a time.';
    expect(es[msg]).toBeTruthy();
    expect(fil[msg]).toBeTruthy();
  });

  it('a sample .docx reads back (Office files made with the editors are checked in a browser below)', async () => {
    const docx = await readZip(makeDocx('First line\nSecond line'));
    expect(new TextDecoder().decode(docx.find((e) => e.path === 'word/document.xml').data)).toContain('Second line');
  });
});

describe('C11: the stored-deck sanitizer with hostile input', () => {
  const hostile = {
    id: 'x"]{}body{display:none}', kind: 'text', x: 0, y: 0, w: 10, h: 10,
    html: '<p onclick="alert(1)">Hi<script>alert(2)</script><img src=x onerror="alert(3)"></p>',
    link: { url: 'javascript:alert(4)' }, slideId: 'a b"c',
    poster: 'javascript:alert(5)', png: 'http://plain.example/p.png', preview: 'data:text/html;base64,PHNjcmlwdD4=',
  };
  it('validShape: plain-word ids, clean HTML, no unsafe addresses', () => {
    const o = validShape(hostile);
    expect(o.id).toMatch(/^[\w-]{1,80}$/);
    expect(o.html).toContain('Hi');
    expect(o.html).not.toMatch(/script|onclick|onerror|alert/i);
    expect(o).not.toHaveProperty('link');
    expect(o).not.toHaveProperty('slideId');
    expect(o).not.toHaveProperty('poster');
    expect(o).not.toHaveProperty('png');
    expect(o).not.toHaveProperty('preview');
    // A picture may be on the web (https) but never javascript: or plain http; media only stored or embedded data.
    expect(validShape({ id: 'p1', kind: 'image', src: 'javascript:alert(1)' })).not.toHaveProperty('src');
    expect(validShape({ id: 'p1', kind: 'image', src: 'https://cdn.example/a.png' }).src).toBe('https://cdn.example/a.png');
    expect(validShape({ id: 'v1', kind: 'media', src: 'https://cdn.example/a.mp4' })).not.toHaveProperty('src');
    expect(validShape({ id: 'v1', kind: 'media', media: 'online', src: 'javascript:alert(1)' })).not.toHaveProperty('src');
    expect(validShape({ id: 'v1', kind: 'media', media: 'online', src: 'https://user:pw@video.example/x' })).not.toHaveProperty('src');
    // Good values survive.
    expect(validShape({ id: 'ok-1', kind: 'text', link: { url: 'https://example.com/' } }).link).toEqual({ url: 'https://example.com/' });
    expect(validShape({ id: 'ok-1', kind: 'text', link: { slide: 'sl_2' } }).link).toEqual({ slide: 'sl_2' });
  });
  it('normalizeDeck: slide ids, narration, master shapes and package references are checked too', () => {
    const d = normalizeDeck({
      size: '<script>', theme: 'nope',
      slides: [{ id: '"><img>', shapes: [hostile], narration: 'javascript:alert(1)', src: '../../etc/passwd x', srcPkg: 'https://evil.example/' }],
      master: { shapes: [{ ...hostile, ph: 'title' }] },
      pkg: { ref: 'javascript:1' },
    });
    expect(d.size).toBe('16:9');
    expect(d.theme).toBe('office');
    expect(d.slides[0].id).toMatch(/^[\w-]{1,80}$/);
    expect(d.slides[0]).not.toHaveProperty('narration');
    expect(d.slides[0]).not.toHaveProperty('src');
    expect(d.slides[0]).not.toHaveProperty('srcPkg');
    expect(d.master.shapes[0].ph).toBeNull();
    expect(d).not.toHaveProperty('pkg');
    expect(JSON.stringify(d)).not.toMatch(/javascript:|onerror|<script/i);
  });
});

describe('C11: presentation media ids match the server’s check', () => {
  let s; let ann;
  beforeAll(async () => {
    s = await startServer(fs.mkdtempSync(path.join(os.tmpdir(), 'wd-c4-')), { quiet: true, backupHour: 'off' });
    await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    ann = client(s.base);
    await ann.login('ann@example.com');
  });
  afterAll(() => s?.close());
  const put = (id, bytes) => ann.req('PUT', `/api/media/${id}`, bytes, { 'content-type': 'image/png' });

  it('the SHA-256 id and the no-WebCrypto (FNV) id are both accepted for the same bytes; a wrong one is refused', async () => {
    const bytes = new Uint8Array(3000).map((_, i) => (i * 7) % 256);
    const sha = await hashOf(new Blob([bytes]));
    expect(sha).toMatch(/^[0-9a-f]{32}$/);
    expect((await put(sha, bytes)).status).toBe(200);
    vi.stubGlobal('crypto', undefined);
    let fnv;
    try { fnv = await hashOf(new Blob([bytes])); } finally { vi.unstubAllGlobals(); }
    expect(fnv).toMatch(/^f[0-9a-f]+$/);
    expect((await put(fnv, bytes)).status).toBe(200);
    const other = new Uint8Array(bytes); other[0] ^= 1;
    const r = await put(sha.replace(/^./, (c) => (c === '0' ? '1' : '0')), other);
    expect(r.status).toBe(400);
    expect(r.data.code).toBe('media_mismatch');
  });
});

describe('link activity and request uploads say what happened (S11, S12)', () => {
  it('a paused link password has its own label, in every language', () => {
    expect(LINK_EVENTS['password-limit'].label).toBe('Blocked · too many wrong passwords');
    expect(es['Blocked · too many wrong passwords']).toBeTruthy();
    expect(fil['Blocked · too many wrong passwords']).toBeTruthy();
  });
  it('an empty file refused by a file request says so', () => {
    const t = (k) => k;
    expect(uploadErrorText(t, { status: 400, code: 'empty_file' }, 1e6)).toBe('This file is empty, so it wasn’t sent.');
    expect(es['This file is empty, so it wasn’t sent.']).toBeTruthy();
    expect(fil['This file is empty, so it wasn’t sent.']).toBeTruthy();
  });
});

/* The real Slides editor (headless Edge / Chrome; skipped without one). */
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));
const run = BROWSER ? (name, fn) => it(name, fn, 60000) : it.skip;

describe('in a browser: Office files from the editors (C5); text being typed kept when Slides switches views (C11)', () => {
  let browser = null; let page = null;
  beforeAll(async () => {
    if (!BROWSER) return;
    const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import SlideEditor from './src/slides/SlideEditor.jsx';
      import { deckFromSlides, deckToPptx, pptxToDeck } from './src/slides/deck.js';
      import * as RT from './src/editor/richText.js'; import * as WB from './src/sheet/workbook.js'; import { readZipIndex } from './src/utils/zip.js';
      window.office = async () => {
        const methods = async (blob) => Object.fromEntries(readZipIndex(new Uint8Array(await blob.arrayBuffer())).map((e) => [e.path, e.method]));
        const docx = RT.htmlToDocx('<h1>Title</h1><p>Some <b>bold</b> text</p>');
        const xlsx = WB.bookToXlsx(WB.normalizeBook({ sheets: [{ name: 'Data', data: [['Name', 42], ['Ann', 7]] }] }));
        const pptx = await deckToPptx(deckFromSlides([{ title: 'Quarterly plan', body: 'Grow\\nHire' }]));
        const book = await WB.xlsxToBook(xlsx);
        return {
          docx: await RT.docxToHtml(docx), docxM: await methods(docx),
          xlsx: JSON.stringify(book.sheets[0].data), xlsxM: await methods(xlsx),
          pptx: JSON.stringify((await pptxToDeck(pptx)).slides[0].shapes), pptxM: await methods(pptx),
        };
      };
      window.mount = () => {
        window.__root?.unmount();
        window.decks = [];
        const deck = deckFromSlides([{ title: 'One' }, { title: 'Two', body: 'x' }]);
        window.titleId = deck.slides[0].shapes.find((x) => x.ph === 'title').id;
        window.__root = createRoot(document.getElementById('root'));
        window.__root.render(React.createElement(SlideEditor, { deck, name: 'T.pptx', onChange: (d) => window.decks.push(JSON.parse(JSON.stringify(d))) }));
      };`;
    const out = await build({
      stdin: { contents: entry, resolveDir: ROOT, loader: 'jsx' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', jsx: 'automatic',
      loader: { '.js': 'jsx', '.css': 'empty', '.woff2': 'empty', '.woff': 'empty', '.png': 'dataurl', '.svg': 'dataurl', '.json': 'json' },
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    });
    const js = out.outputFiles[0].text;
    browser = await chromium.launch({ executablePath: BROWSER, headless: true });
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    await ctx.route('https://wd.test/**', (r) => (r.request().url().endsWith('/bundle.js')
      ? r.fulfill({ body: js, contentType: 'text/javascript; charset=utf-8' })
      : r.fulfill({ body: '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>', contentType: 'text/html' })));
    page = await ctx.newPage();
    await page.goto('https://wd.test/files/deck1');
    await page.evaluate(async () => { window.mount(); await new Promise((r) => { setTimeout(r, 300); }); });
    await page.waitForSelector('[role="tab"]');
  }, 300000);

  run('.docx, .xlsx and .pptx made with the editors are deflated and open again', async () => {
    const r = await page.evaluate(() => window.office());
    expect(r.docx).toContain('bold');
    expect(r.docxM['word/document.xml']).toBe(8);
    expect(r.xlsx).toContain('Name');
    expect(r.xlsx).toContain('42');
    expect(r.xlsxM['xl/worksheets/sheet1.xml']).toBe(8);
    expect(r.pptx).toContain('Quarterly plan');
    expect(Object.values(r.pptxM)).toContain(8);
  });
  afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);

  const mount = () => page.evaluate(async () => { window.mount(); await new Promise((r) => { setTimeout(r, 300); }); });
  const clickTab = (name) => page.evaluate(async (n) => {
    [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim() === n).click();
    await new Promise((r) => { setTimeout(r, 150); });
  }, name);
  const titleHtml = () => page.evaluate(() => {
    const d = window.decks.at(-1);
    return d ? d.slides[0].shapes.find((x) => x.ph === 'title')?.html ?? null : null;
  });

  for (const view of ['Slide Sorter', 'Outline View', 'Notes Page']) {
    run(`typing in a title, then View → ${view} at once keeps the text`, async () => {
      await mount();
      await clickTab('View');
      await page.dblclick(`.pp-canvas-slide .pp-shape[data-id="${await page.evaluate(() => window.titleId)}"]`);
      await page.waitForSelector('.pp-editing');
      await page.keyboard.press('End');
      await page.keyboard.type(' plus');
      await page.click(`button[aria-label="${view}"]`); // within the typing delay
      await page.waitForTimeout(250);
      expect(await titleHtml()).toContain('One plus');
      await page.click('button[aria-label="Normal"]');
      await page.waitForTimeout(150);
      await page.evaluate(() => window.__root.unmount());
      expect(await titleHtml()).toContain('One plus');
      expect(await page.evaluate(() => window.decks.some((d) => d.slides[0].shapes.find((x) => x.ph === 'title')?.html === ''))).toBe(false);
    });
  }
});

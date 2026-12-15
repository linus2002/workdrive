// Slides, audit 4 (low): superscript and subscript survive .pptx (F8); Reuse Slides copies like Paste Slide (F9);
// Slide Sorter and the show's grid draw slides lazily (F10); the undo history lets go of pictures no step uses and
// counts the ones only older steps use (F11); hidden slides in the show behave as in PowerPoint (F13); a
// password-protected Office file says so (F14); the slide rail announces the current slide (F15); hidden master
// objects are exported hidden (F16).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { deckToPptx, pptxToDeck, deckFromSlides, copySlide } from '../../src/slides/deck.js';
import { readZip, readZipIndex, isEncryptedOffice } from '../../src/utils/zip.js';
import { makeZip } from '../../src/utils/exporters.js';
import { createHistory } from '../../src/slides/history.js';
import { showOrder } from '../../src/slides/extras.js';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const partsOf = async (blob) => { const out = await readZip(blob); return { out, txt: (p) => new TextDecoder().decode(out.find((x) => x.path === p).data) }; };

describe('F8: superscript and subscript in .pptx', () => {
  it('reads baseline runs as <sup> and <sub>', async () => {
    const deck = deckFromSlides([{ title: 'Area m' }]);
    const { out, txt } = await partsOf(await deckToPptx(deck));
    const xml = txt('ppt/slides/slide1.xml').replace('<a:t>Area m</a:t></a:r>',
      '<a:t>Area m</a:t></a:r><a:r><a:rPr lang="en-US" baseline="30000"/><a:t>2</a:t></a:r><a:r><a:rPr lang="en-US" baseline="-25000"/><a:t>i</a:t></a:r>');
    expect(xml).toContain('baseline="30000"');
    const blob = new Blob([makeZip(out.map((e) => ({ path: e.path, data: e.path === 'ppt/slides/slide1.xml' ? xml : e.data })))]);
    const back = await pptxToDeck(blob);
    const html = back.slides[0].shapes.map((s) => s.html || '').join('');
    expect(html).toContain('<sup>2</sup>');
    expect(html).toContain('<sub>i</sub>');
  });
});

describe('F9: Reuse Slides', () => {
  it('copies with copySlide: triggers follow their shapes, comments stay behind', () => {
    const src = read('src/slides/SlideEditor.jsx');
    const fn = src.slice(src.indexOf('const reuseSlides = '), src.indexOf('const applyIdea = '));
    expect(fn).toContain('copySlide(s, animId)');
    expect(fn).toContain('delete c.srcLayout; delete c.srcPkg;');
    const sl = { id: 'a', shapes: [{ id: 'btn', kind: 'shape' }, { id: 'pic', kind: 'image' }], anims: [{ id: 'x', shapeId: 'pic', trigger: 'btn' }], comments: [{ id: 'c', text: 'hi' }] };
    const c = copySlide(sl);
    const btn = c.shapes[0].id;
    expect(btn).not.toBe('btn');
    expect(c.anims[0].trigger).toBe(btn);
    expect(c.anims[0].shapeId).toBe(c.shapes[1].id);
    expect(c.comments).toEqual([]);
  });
});

describe('F11: undo history and large strings', () => {
  const pic = (i) => `data:image/png;base64,${String(i).padStart(6, '0')}${'A'.repeat(100_000)}`;
  it('lets go of pictures no step uses, and counts the ones only older steps use', () => {
    const h = createHistory({ steps: 100, bytes: 1_000_000 });
    const d = { size: '16:9', theme: 'office', slides: [{ id: 's', shapes: [{ id: 'p', kind: 'image', src: pic(0), x: 0 }], anims: [] }] };
    h.reset(d);
    for (let i = 1; i <= 60; i += 1) { d.slides[0].shapes[0].src = pic(i); h.record(d); }
    const st = h.stats();
    // each picture is 200 KB: only a handful of older ones fit in 1 MB beside the current one
    expect(st.pooled).toBeLessThanOrEqual(6);
    expect(st.pooledBytes).toBeLessThanOrEqual(1_000_000 + 200_100 * 2);
    expect(st.steps).toBeLessThan(10);
    expect(h.undo().deck.slides[0].shapes[0].src).toBe(pic(59));
    expect(h.redo().deck.slides[0].shapes[0].src).toBe(pic(60));
  });
  it('a big picture still in the deck costs nothing per step', () => {
    const h = createHistory({ steps: 100, bytes: 1_000_000 });
    const d = { size: '16:9', theme: 'office', slides: [{ id: 's', shapes: [{ id: 'p', kind: 'image', src: `data:image/png;base64,${'B'.repeat(3_000_000)}`, x: 0 }], anims: [] }] };
    h.reset(d);
    for (let i = 1; i <= 30; i += 1) { d.slides[0].shapes[0].x = i; h.record(d); }
    expect(h.stats().steps).toBe(31);
    expect(h.stats().pooled).toBe(1);
  });
  it('a redo branch dropped by a new change lets go of its pictures', () => {
    const h = createHistory();
    const d = { size: '16:9', theme: 'office', slides: [{ id: 's', shapes: [{ id: 'p', kind: 'image', src: pic(1), x: 0 }], anims: [] }] };
    h.reset(d);
    d.slides[0].shapes[0].src = pic(2); h.record(d);
    h.undo();
    d.slides[0].shapes[0].src = pic(1); d.slides[0].shapes[0].x = 5; h.record(d);
    expect(h.stats().pooled).toBe(1);
  });
});

describe('F13: hidden slides in the show', () => {
  const deck = { slides: [{ id: 'a', hidden: true }, { id: 'b' }, { id: 'c', hidden: true }, { id: 'd' }] };
  it('From Beginning skips a hidden first slide; From Current Slide on a hidden slide shows it', () => {
    expect(showOrder(deck)).toEqual([1, 3]);
    expect(showOrder(deck, { start: 0 })).toEqual([0, 1, 3]);
    expect(showOrder(deck, { extra: [2] })).toEqual([1, 2, 3]);
    expect(showOrder({ slides: [{ id: 'a', hidden: true }] })).toEqual([0]);
  });
  it('From Beginning and F5 no longer pass the start slide as "here"', () => {
    const src = read('src/slides/SlideEditor.jsx');
    expect(src).toContain('here: opts.start === undefined');
    expect(src).toContain("e.shiftKey ? {} : { start: 0 }");
    expect(src).toContain('start: here ? start : null, extra: jumped');
  });
});

describe('F14: password-protected Office files', () => {
  const cfb = (withEncryption) => {
    const b = new Uint8Array(4096);
    b.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    const name = withEncryption ? 'EncryptionInfo' : 'PowerPoint Document';
    for (let i = 0; i < name.length; i += 1) b[1024 + i * 2] = name.charCodeAt(i);
    return b;
  };
  it('says the file is password-protected instead of "not a valid ZIP archive"', async () => {
    expect(isEncryptedOffice(cfb(true))).toBe(true);
    expect(isEncryptedOffice(cfb(false))).toBe(false);
    expect(() => readZipIndex(cfb(true))).toThrow('This file is password-protected. Remove the password in Office, then upload it again.');
    expect(() => readZipIndex(cfb(false))).toThrow('This file is not a valid ZIP archive.');
    await expect(pptxToDeck(new Blob([cfb(true)]))).rejects.toThrow(/password-protected/);
  });
  it('the messages are translated', () => {
    for (const k of ['This file is password-protected. Remove the password in Office, then upload it again.',
      'This presentation is password-protected. Remove the password in PowerPoint, then upload it again.']) {
      expect(es[k]).toBeTruthy();
      expect(fil[k]).toBeTruthy();
    }
    expect(read('src/components/preview/Viewers.jsx')).toContain("{ error: t(co.error) }");
  });
});

describe('F16: hidden master objects in .pptx', () => {
  it('are written with hidden="1" instead of being left out', async () => {
    const deck = deckFromSlides([{ title: 'One' }]);
    deck.master = { shapes: [{ id: 'logo', name: 'Logo box', kind: 'shape', geom: 'rect', x: 10, y: 10, w: 100, h: 50, hidden: true }, { id: 'f', name: 'Footer box', kind: 'text', x: 10, y: 600, w: 300, h: 40, html: '<p>F</p>' }] };
    const { txt } = await partsOf(await deckToPptx(deck));
    const master = txt('ppt/slideMasters/slideMaster1.xml');
    expect(master).toMatch(/name="Logo box"[^>]*hidden="1"/);
    expect(master).toContain('name="Footer box"');
    expect(master).not.toMatch(/name="Footer box"[^>]*hidden="1"/);
  });
});

/* The real editor (headless Edge / Chrome; skipped without one). */
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

let browser = null;
let page = null;
const run = BROWSER ? (name, fn, ms = 60000) => it(name, fn, ms) : it.skip;
const mount = (opts = {}) => page.evaluate(async (o) => { window.mount(o); await new Promise((r) => { setTimeout(r, 400); }); }, opts);
const clickTab = (name) => page.evaluate(async (n) => {
  [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim() === n).click();
  await new Promise((r) => { setTimeout(r, 150); });
}, name);
const wait = (ms) => page.waitForTimeout(ms);
const showText = () => page.evaluate(() => { const l = [...document.querySelectorAll('.pp-show-slide')]; return l.at(-1)?.textContent || ''; });

describe('Slides in the browser (F8, F10, F13, F15)', () => {
  beforeAll(async () => {
    if (!BROWSER) return;
    const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import SlideEditor from './src/slides/SlideEditor.jsx';
      import { deckFromSlides, deckToPptx } from './src/slides/deck.js';
      import { readZip } from './src/utils/zip.js';
      window.api = { deckFromSlides, deckToPptx, readZip };
      window.mount = (o = {}) => {
        window.__root?.unmount();
        const n = o.n || 3;
        const deck = deckFromSlides(Array.from({ length: n }, (_, i) => ({ title: 'Slide' + (i + 1) })));
        (o.hidden || []).forEach((i) => { deck.slides[i].hidden = true; });
        window.__root = createRoot(document.getElementById('root'));
        window.__root.render(React.createElement(SlideEditor, { deck, name: 'T.pptx', onChange: () => {} }));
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
    await mount();
    await page.waitForSelector('[role="tab"]');
  }, 120000);
  afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);

  run('F8: <sup> and <sub> are written with baseline', async () => {
    const xml = await page.evaluate(async () => {
      const { deckFromSlides, deckToPptx, readZip } = window.api;
      const deck = deckFromSlides([{ title: 'x' }]);
      deck.slides[0].shapes[0].html = '<p>m<sup>2</sup> H<sub>2</sub>O and <span style="vertical-align: super">th</span></p>';
      const out = await readZip(await deckToPptx(deck));
      return new TextDecoder().decode(out.find((e) => e.path === 'ppt/slides/slide1.xml').data);
    });
    expect(xml).toMatch(/<a:rPr[^>]*baseline="30000"[^>]*>(?:(?!<\/a:r>).)*<a:t>2<\/a:t>/);
    expect(xml).toMatch(/<a:rPr[^>]*baseline="-25000"[^>]*>(?:(?!<\/a:r>).)*<a:t>2<\/a:t>/);
    expect(xml).toMatch(/<a:rPr[^>]*baseline="30000"[^>]*>(?:(?!<\/a:r>).)*<a:t>th<\/a:t>/);
    expect(xml).not.toMatch(/<a:rPr[^>]*baseline=[^>]*>(?:(?!<\/a:r>).)*<a:t>m<\/a:t>/);
  });

  run('F15: the rail and the sorter point at the current slide with aria-activedescendant', async () => {
    await mount({ n: 4 });
    const state = () => page.evaluate(() => {
      const lb = document.querySelector('.pp-rail-list[role="listbox"], .pp-sorter[role="listbox"]');
      const id = lb.getAttribute('aria-activedescendant');
      const el = id && document.getElementById(id);
      return { ok: !!el && lb.contains(el) && el.getAttribute('aria-selected') === 'true', text: el?.textContent || '' };
    });
    expect(await state()).toEqual({ ok: true, text: expect.stringContaining('Slide 1') });
    await page.focus('.pp-rail-list[role="listbox"]');
    await page.keyboard.press('ArrowDown');
    await wait(200);
    expect(await state()).toEqual({ ok: true, text: expect.stringContaining('Slide 2') });
    await page.evaluate(() => document.querySelector('button[aria-label="Slide Sorter view"]').click());
    await page.waitForSelector('.pp-sorter');
    await page.focus('.pp-sorter');
    await page.keyboard.press('ArrowRight');
    await wait(200);
    const s = await state();
    expect(s.ok).toBe(true);
  });

  run('F10: Slide Sorter draws only the slides near the view', async () => {
    await mount({ n: 80 });
    await page.evaluate(() => document.querySelector('button[aria-label="Slide Sorter view"]').click());
    await page.waitForSelector('.pp-sorter');
    await wait(500);
    const drawn = await page.evaluate(() => ({ all: document.querySelectorAll('.pp-sorter .pp-sort-item').length, drawn: document.querySelectorAll('.pp-sorter .pp-thumb-box > div').length }));
    expect(drawn.all).toBe(80);
    expect(drawn.drawn).toBeGreaterThan(0);
    expect(drawn.drawn).toBeLessThan(80);
    // scrolled to the end: the last slides get drawn
    await page.evaluate(() => document.querySelector('.pp-sorter .pp-sort-item:last-child').scrollIntoView());
    await wait(500);
    expect(await page.evaluate(() => !!document.querySelector('.pp-sorter .pp-sort-item:last-child .pp-thumb-box > div'))).toBe(true);
  }, 120000);

  run('F10: the show grid draws only the slides near the view', async () => {
    await mount({ n: 80 });
    await clickTab('Slide Show');
    await page.evaluate(() => document.querySelector('button[aria-label="From Beginning"]').click());
    await page.waitForSelector('.pp-show');
    await page.keyboard.press('g');
    await page.waitForSelector('.pp-show-grid');
    await wait(500);
    const g = await page.evaluate(() => ({ all: document.querySelectorAll('.pp-show-grid-list button').length, drawn: document.querySelectorAll('.pp-show-grid-list .pp-thumb-box > div').length }));
    expect(g.all).toBe(80);
    expect(g.drawn).toBeGreaterThan(0);
    expect(g.drawn).toBeLessThan(80);
    await mount(); // closes the show
  }, 120000);

  run('F13: From Beginning skips a hidden first slide; a typed number or From Current Slide shows a hidden one', async () => {
    await mount({ n: 4, hidden: [0, 2] });
    await clickTab('Slide Show');
    await page.click('button[aria-label="From Beginning"]');
    await page.waitForSelector('.pp-show');
    await wait(900);
    expect(await showText()).toContain('Slide2');
    // typed "3" + Enter: the hidden slide 3 is shown...
    await page.keyboard.press('3');
    await page.keyboard.press('Enter');
    await wait(900);
    expect(await showText()).toContain('Slide3');
    // ...and the show goes on from there
    await page.keyboard.press('ArrowRight');
    await wait(900);
    expect(await showText()).toContain('Slide4');
    await page.keyboard.press('ArrowLeft');
    await wait(900);
    expect(await showText()).toContain('Slide3');
    // typed "1": hidden slide 1, before the current one
    await page.keyboard.press('1');
    await page.keyboard.press('Enter');
    await wait(900);
    expect(await showText()).toContain('Slide1');
    await page.keyboard.press('ArrowRight');
    await wait(900);
    expect(await showText()).toContain('Slide2');
    await page.keyboard.press('Escape');
    await wait(300);
    // From Current Slide on the hidden first slide shows it
    await mount({ n: 4, hidden: [0, 2] });
    await clickTab('Slide Show');
    await page.click('button[aria-label="From Current Slide"]');
    await page.waitForSelector('.pp-show');
    await wait(900);
    expect(await showText()).toContain('Slide1');
    await page.keyboard.press('ArrowRight');
    await wait(900);
    expect(await showText()).toContain('Slide2');
    await page.keyboard.press('Escape');
  });
});

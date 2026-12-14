// Slides, audit 4: closing Slide Master view while typing keeps the master text (F1); a live (server mode) deck
// opened from a .pptx is never saved by just opening it (F2, see server/test/batchA4-rooms.test.js) and shows the
// import notices (F3); in the slide show, Enter or Space on a focused control presses it (F4).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

describe('live decks from a .pptx (F2, F3)', () => {
  it('the import notices travel next to the shared deck, never inside it', () => {
    const co = read('src/components/preview/coedit.js');
    expect(co).toContain("if (kind === 'deck' && start?.importNotes) { ({ importNotes, ...start } = start); }");
    expect(co.indexOf('({ importNotes, ...start } = start)')).toBeLessThan(co.indexOf('await client.seed(start)'));
    expect(read('src/components/preview/FilePreview.jsx')).toContain('if (deck.importNotes?.length) out.importNotes = deck.importNotes;');
    expect(read('src/components/preview/Viewers.jsx')).toContain('importNotes={co.importNotes}');
  });
  it('seeding a room doesn’t schedule a save; the first change does', () => {
    const rooms = read('server/lib/rooms.js');
    const seed = rooms.slice(rooms.indexOf('    seed(conn, cid'), rooms.indexOf('    ops(conn, cid'));
    expect(seed).not.toContain('schedule(room)');
    expect(seed).toContain('room.seedOnly = true;');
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
const run = BROWSER ? (name, fn) => it(name, fn, 60000) : it.skip;
const mount = (opts = {}) => page.evaluate(async (o) => { window.mount(o); await new Promise((r) => { setTimeout(r, 300); }); }, opts);
const clickTab = (name) => page.evaluate(async (n) => {
  [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim() === n).click();
  await new Promise((r) => { setTimeout(r, 150); });
}, name);

describe('Slides editor and show in the browser (F1, F3, F4)', () => {
  beforeAll(async () => {
    if (!BROWSER) return;
    const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import SlideEditor from './src/slides/SlideEditor.jsx';
      import { deckFromSlides } from './src/slides/deck.js';
      window.mount = (o = {}) => {
        window.__root?.unmount();
        window.decks = [];
        const deck = deckFromSlides([{ title: 'One' }, { title: 'Two', body: 'x' }]);
        deck.master = { shapes: [{ id: 'm1', kind: 'text', x: 40, y: 600, w: 400, h: 60, html: '<p>Footer</p>' }] };
        window.__root = createRoot(document.getElementById('root'));
        window.__root.render(React.createElement(SlideEditor, { deck, name: 'T.pptx', importNotes: o.importNotes || null, onChange: (d) => window.decks.push(JSON.parse(JSON.stringify(d))) }));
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

  const masterHtml = () => page.evaluate(() => window.decks.at(-1)?.master?.shapes?.find((x) => x.id === 'm1')?.html ?? null);

  run('F1: closing Slide Master view while typing keeps (and saves) what was typed in the master text box', async () => {
    await mount();
    await clickTab('View');
    await page.click('button[aria-label="Slide Master"]');
    await page.dblclick('.pp-canvas-slide .pp-shape[data-id="m1"]');
    await page.waitForSelector('.pp-editing');
    await page.keyboard.press('End');
    await page.keyboard.type(' 2026');
    // Straight to Close Master View, within the typing delay.
    await page.click('button[aria-label="Close Master View"]');
    await page.waitForTimeout(200);
    expect(await masterHtml()).toContain('Footer 2026');
    // Then a click on the slide, a slide change and closing the editor leave it alone.
    await page.click('.pp-canvas-slide', { position: { x: 5, y: 5 } });
    await page.keyboard.press('PageDown');
    await page.evaluate(() => window.__root.unmount());
    expect(await masterHtml()).toContain('Footer 2026');
    expect(await page.evaluate(() => window.decks.some((d) => d.master?.shapes?.find((x) => x.id === 'm1')?.html === ''))).toBe(false);
  });

  run('F3: import notices given beside the deck (a live deck) are shown once', async () => {
    await mount({ importNotes: ['1 object (charts) is shown here as a preview.'] });
    const text = await page.evaluate(() => document.body.textContent);
    expect(text).toContain('Opened from PowerPoint.');
    expect(text).toContain('1 object (charts) is shown here as a preview.');
    await mount();
    expect(await page.evaluate(() => document.body.textContent.includes('Opened from PowerPoint.'))).toBe(false);
  });

  const startShow = async () => {
    await clickTab('Slide Show');
    await page.click('button[aria-label="From Beginning"]');
    await page.waitForSelector('.pp-show');
  };
  run('F4: Enter or Space on End show ends the show instead of going to the next slide', async () => {
    await mount();
    for (const key of ['Enter', ' ']) {
      await startShow();
      await page.focus('.pp-show button[aria-label="End show"]');
      await page.keyboard.press(key === ' ' ? 'Space' : key);
      await page.waitForTimeout(200);
      expect(await page.$('.pp-show')).toBeNull();
    }
  });
  run('F4: Enter on Exit Reading View leaves Reading View; Enter elsewhere in the show still advances', async () => {
    await mount();
    await clickTab('View');
    await page.click('button[aria-label="Reading View"]');
    await page.waitForSelector('.pp-show.windowed');
    await page.focus('.pp-show');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    expect(await page.$('.pp-show')).not.toBeNull();
    await page.focus('.pp-reading-top button');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
    expect(await page.$('.pp-show')).toBeNull();
  });
});

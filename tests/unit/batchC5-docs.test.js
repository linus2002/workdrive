// Document editor, batch C (audit 5): exported Word tables keep their own width (W8), Replace All writes the
// replacement the way each match is written when "Match case" is off (W9), and the ribbon's Home → Paste goes through
// the same cleanup as Ctrl+V (W10). Node checks for the pure helpers; the real DocEditor is bundled with esbuild and
// mounted in headless Edge / Chrome for the rest (skipped without a browser), as tests/unit/batchB5-docs.test.js.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { replacementFor } from '../../src/editor/docEdit.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

describe('W9: the replacement takes the case of each match (Match case off)', () => {
  it('lower-case replacement follows Title and ALL CAPS matches', () => {
    expect(replacementFor('customer', 'client')).toBe('client');
    expect(replacementFor('Customer', 'client')).toBe('Client');
    expect(replacementFor('CUSTOMER', 'client')).toBe('CLIENT');
  });
  it('Match case on, or a replacement with capitals of its own, goes in as typed', () => {
    expect(replacementFor('Customer', 'client', true)).toBe('client');
    expect(replacementFor('CUSTOMER', 'client', true)).toBe('client');
    expect(replacementFor('customer', 'ACME Ltd')).toBe('ACME Ltd');
    expect(replacementFor('Customer', 'iPhone')).toBe('iPhone');
    expect(replacementFor('Customer', '')).toBe('');
  });
});

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import DocEditor from './src/editor/DocEditor.jsx';
    import * as RT from './src/editor/richText.js';
    window.RT = RT;
    window.mount = (html, props = {}) => { if (window.__root) window.__root.unmount(); window.changes = []; window.toasts = [];
      window.__root = createRoot(document.getElementById('root'));
      window.__root.render(React.createElement(DocEditor, { html, name: 'Test.docx', author: 'Ann', onChange: (h) => window.changes.push(h), toast: (m) => window.toasts.push(String(m)), ...props })); };`;
  const out = await build({
    stdin: { contents: entry, resolveDir: ROOT, loader: 'jsx' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', jsx: 'automatic',
    loader: { '.js': 'jsx', '.css': 'empty', '.woff2': 'empty', '.woff': 'empty', '.png': 'dataurl', '.svg': 'dataurl', '.json': 'json' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  const js = out.outputFiles[0].text;
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  await ctx.route('https://wd.test/**', (r) => (r.request().url().endsWith('/bundle.js')
    ? r.fulfill({ body: js, contentType: 'text/javascript; charset=utf-8' })
    : r.fulfill({ body: '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>', contentType: 'text/html' })));
  // A web picture the "website" refuses to share (no CORS header), as most do.
  await ctx.route('https://pics.test/**', (r) => r.fulfill({ status: 403, body: 'no' }));
  page = await ctx.newPage();
  await page.goto('https://wd.test/files/doc1');
}, 120000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? (name, fn) => it(name, fn, 60000) : it.skip;

const mount = async (html) => {
  await page.evaluate((html) => window.mount(window.RT.joinDoc(window.RT.DEFAULT_SETUP, html)), html);
  await page.waitForSelector('.wd-editable');
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.changes = []; window.toasts = []; });
};
const caretEnd = (sel) => page.evaluate((sel) => {
  const ed = document.querySelector('.wd-editable'); ed.focus();
  const r = document.createRange(); r.selectNodeContents(ed.querySelector(sel)); r.collapse(false);
  getSelection().removeAllRanges(); getSelection().addRange(r);
  document.dispatchEvent(new Event('selectionchange'));
}, sel);
const docXml = (html) => page.evaluate((html) => window.RT.docxParts(html).find((p) => p.path === 'word/document.xml').data, html);

describe('W8: exported Word tables keep their own width', () => {
  run('a table with no width whose columns all have one is as wide as its columns', async () => {
    const xml = await docXml('<table><tr><td style="width:2in">a</td><td style="width:2in">b</td><td style="width:2in">c</td></tr></table><p>x</p>');
    expect(xml).toContain('<w:tblW w:w="8640" w:type="dxa"/>'); // 3 × 2 in = 6 in
    expect(xml.match(/<w:gridCol w:w="2880"\/>/g)).toHaveLength(3);
  });
  run('a table with a width of its own, a percentage, or columns without widths keeps the earlier behaviour', async () => {
    expect(await docXml('<table style="width:7in"><tr><td style="width:2in">a</td><td style="width:2in">b</td></tr></table><p>x</p>')).toContain('<w:tblW w:w="10080" w:type="dxa"/>');
    expect(await docXml('<table style="width:50%"><tr><td style="width:2in">a</td></tr></table><p>x</p>')).toContain('<w:tblW w:w="2500" w:type="pct"/>');
    const free = await docXml('<table><tr><td>a</td><td>b</td></tr></table><p>x</p>');
    const [, w] = /<w:tblW w:w="(\d+)" w:type="dxa"\/>/.exec(free);
    const cols = [...free.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]));
    expect(Number(w)).toBeGreaterThanOrEqual(cols.reduce((a, b) => a + b, 0)); // still the text width
  });
  run('a round trip keeps the table at its columns\' width', async () => {
    const width = await page.evaluate(async () => {
      const blob = window.RT.htmlToDocx('<table><tr><td style="width:2in">a</td><td style="width:2in">b</td></tr></table><p>x</p>');
      const html = await window.RT.docxToHtml(blob);
      const box = document.createElement('div'); box.innerHTML = html;
      return box.querySelector('table')?.style.width || '';
    });
    expect(width === '' || width === '288pt' || width === '4in').toBe(true);
  });
});

describe('W9: Replace All in the editor', () => {
  run('"customer" → "client" keeps a sentence capital and an all-caps word', async () => {
    await mount('<p id="p1">The Customer pays. CUSTOMER! the customer.</p>');
    await caretEnd('#p1');
    await page.keyboard.press('Control+h');
    await page.waitForSelector('input[aria-label="Replace with"]');
    await page.fill('input[aria-label="Find in document"]', 'customer');
    await page.fill('input[aria-label="Replace with"]', 'client');
    await page.waitForTimeout(300);
    await page.click('button:has-text("Replace All")');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.querySelector('#p1').textContent)).toBe('The Client pays. CLIENT! the client.');
  });
  run('with Match case on the replacement goes in as typed', async () => {
    await mount('<p id="p1">Customer and customer.</p>');
    await caretEnd('#p1');
    await page.keyboard.press('Control+h');
    await page.waitForSelector('input[aria-label="Replace with"]');
    await page.check('.wd-find-opts label:has-text("Match case") input');
    await page.fill('input[aria-label="Find in document"]', 'customer');
    await page.fill('input[aria-label="Replace with"]', 'client');
    await page.waitForTimeout(300);
    await page.click('button:has-text("Replace All")');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.querySelector('#p1').textContent)).toBe('Customer and client.');
  });
});

describe('W10: Home → Paste cleans up as Ctrl+V does', () => {
  /** A fake async clipboard holding `html` (and the plain text), as navigator.clipboard.read() gives it. */
  const fakeClipboard = (html) => page.evaluate((html) => {
    const item = { types: ['text/html', 'text/plain'], getType: async (type) => new Blob([type === 'text/html' ? html : 'plain'], { type }) };
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { read: async () => [item], readText: async () => 'plain' } });
  }, html);
  const pasteButton = () => page.click('button.wd-btn.big[aria-label="Paste"]');

  run('a web picture that can\'t be fetched is reported, not silently dropped', async () => {
    await mount('<p id="p1">Start</p>');
    await fakeClipboard('<p>Hello <img src="https://pics.test/cat.png"> web</p>');
    await caretEnd('#p1');
    await pasteButton();
    await page.waitForFunction(() => window.toasts.some((m) => /couldn’t be pasted/.test(m)), null, { timeout: 15000 });
    expect(await page.evaluate(() => document.querySelector('.wd-editable').textContent)).toContain('Hello');
  });
  run('a link to a place in this document comes in as "#id", not a whole address', async () => {
    await mount('<p id="p1">Start</p><h2 id="sec2">Section</h2>');
    await fakeClipboard(`<p><a href="${'https://wd.test/files/doc1#sec2'}">see section</a></p>`);
    await caretEnd('#p1');
    await pasteButton();
    await page.waitForFunction(() => [...document.querySelectorAll('.wd-editable a')].some((a) => /see section/.test(a.textContent)), null, { timeout: 10000 });
    expect(await page.evaluate(() => [...document.querySelectorAll('.wd-editable a')].find((a) => /see section/.test(a.textContent)).getAttribute('href'))).toBe('#sec2');
  });
  run('a large pasted picture is shrunk as Ctrl+V shrinks it', async () => {
    await mount('<p id="p1">Start</p>');
    const big = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 3000; c.height = 2000;
      const g = c.getContext('2d'); for (let i = 0; i < 200; i++) { g.fillStyle = `hsl(${i * 7},70%,50%)`; g.fillRect((i * 37) % 3000, (i * 53) % 2000, 300, 200); }
      return c.toDataURL('image/png');
    });
    await fakeClipboard(`<p><img src="${big}"></p>`);
    await caretEnd('#p1');
    await pasteButton();
    await page.waitForFunction(() => !!document.querySelector('.wd-editable img'), null, { timeout: 15000 });
    const w = await page.evaluate(() => new Promise((res) => { const i = new Image(); i.onload = () => res(i.naturalWidth); i.src = document.querySelector('.wd-editable img').src; }));
    expect(w).toBeLessThanOrEqual(2000);
  });
});

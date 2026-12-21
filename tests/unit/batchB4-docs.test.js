// Document editor, audit 4 (W3, W4, W5).
// W3: with Track Changes on, Change Case, Delete Row / Column / Table and Remove Cover Page are marked as tracked
// changes (Reject brings the text back, Accept removes the row, column, table or cover); Sort, outline Move Up / Down
// and the label / envelope commands, which can't be marked, are refused with a message.
// W4: in a live document the preview's own find bar stays closed (the editor's Find has Replace), and the two use
// different highlight names.
// W5: content dropped in from another page goes through the paste clean-up.
// The page changes run in headless Edge / Chrome (the real DocEditor bundled with esbuild, as
// tests/unit/batchA4-docs.test.js; skipped without a browser).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

// A 1x1 PNG, served as a picture "from the web".
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import DocEditor from './src/editor/DocEditor.jsx';
    import * as RT from './src/editor/richText.js'; import * as R from './src/editor/docReview.js'; import { coverHtml } from './src/editor/insertTools.jsx';
    window.RT = RT; window.R = R; window.coverHtml = coverHtml;
    window.mount = (html) => { if (window.__root) window.__root.unmount(); window.changes = []; window.toasts = [];
      window.__root = createRoot(document.getElementById('root'));
      window.__root.render(React.createElement(DocEditor, { html, name: 'Test.docx', author: 'Ann', onChange: (h) => window.changes.push(h), toast: (m) => window.toasts.push(String(m)) })); };`;
  const out = await build({
    stdin: { contents: entry, resolveDir: ROOT, loader: 'jsx' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', jsx: 'automatic',
    loader: { '.js': 'jsx', '.css': 'empty', '.woff2': 'empty', '.woff': 'empty', '.png': 'dataurl', '.svg': 'dataurl', '.json': 'json' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  const js = out.outputFiles[0].text;
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.route('https://wd.test/**', (r) => {
    const url = r.request().url();
    if (url.endsWith('/bundle.js')) return r.fulfill({ body: js, contentType: 'text/javascript; charset=utf-8' });
    if (url.endsWith('/pic.png')) return r.fulfill({ body: PNG, contentType: 'image/png' });
    return r.fulfill({ body: '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>', contentType: 'text/html' });
  });
  page = await ctx.newPage();
  await page.goto('https://wd.test/files/doc1');
}, 120000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? (name, fn) => it(name, fn, 60000) : it.skip;

const mount = async (html, review = {}) => {
  await page.evaluate(({ html, review }) => {
    const { DEFAULT_SETUP } = window.RT;
    window.mount(window.RT.joinDoc({ ...DEFAULT_SETUP, review: { ...DEFAULT_SETUP.review, ...review } }, html));
  }, { html, review });
  await page.waitForSelector('.wd-editable');
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.changes = []; window.toasts = []; });
};
const TRACK = { track: true };
const body = () => page.evaluate(() => document.querySelector('.wd-editable').innerHTML
  .replace(/ data-(bid|at)="[^"]*"/g, '').replace(/ style="[^"]*"/g, ''));
/** Select from `a` to `b` in the first text node of the element matching `sel` (a caret when `b` is left out). */
const select = (sel, a, b = a) => page.evaluate(({ sel, a, b }) => {
  const ed = document.querySelector('.wd-editable'); ed.focus();
  const el = ed.querySelector(sel);
  const tx = document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode();
  const r = document.createRange(); r.setStart(tx, a); r.setEnd(tx, b);
  getSelection().removeAllRanges(); getSelection().addRange(r);
  document.dispatchEvent(new Event('selectionchange'));
}, { sel, a, b });
/** Click a ribbon tab, a button (by its label) and, if given, a menu item (by its text). False when something is missing. */
const ribbon = (tab, button, item) => page.evaluate(async ({ tab, button, item }) => {
  const wait = () => new Promise((r) => { setTimeout(r, 200); });
  const tb = [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim() === tab);
  if (!tb) return false;
  tb.click(); await wait();
  const btn = document.querySelector(`button[aria-label="${button}"]`);
  if (!btn) return false;
  btn.click(); await wait();
  if (!item) return true;
  const mi = [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent.includes(item));
  if (!mi) return false;
  mi.click(); await wait();
  return true;
}, { tab, button, item });
/** Accept or reject every tracked change; returns the page's HTML after. */
const settleAll = async (accept) => {
  await page.evaluate((accept) => { const ed = document.querySelector('.wd-editable'); window.R.revisionsIn(ed).forEach((x) => window.R.settle(x.el || x, accept)); }, accept);
  return body();
};

describe('Track Changes marks Change Case (W3)', () => {
  run('UPPERCASE: the old text is a deletion, the new one an insertion; Reject brings back the original', async () => {
    await mount('<p>Pay net 30 days now</p>', TRACK);
    await select('p', 4, 15);
    expect(await ribbon('Home', 'Change Case', 'UPPERCASE')).toBe(true);
    expect(await body()).toBe('<p>Pay <del class="rev-del" data-author="Ann">net 30 days</del><ins class="rev-ins" data-author="Ann">NET 30 DAYS</ins> now</p>');
    expect(await settleAll(false)).toBe('<p>Pay net 30 days now</p>');
  });
  run('Accept keeps the new case; only the letters that change are marked', async () => {
    await mount('<p>Pay net 30 days now</p>', TRACK);
    await select('p', 0, 3);
    expect(await ribbon('Home', 'Change Case', 'UPPERCASE')).toBe(true);
    expect(await body()).toBe('<p>P<del class="rev-del" data-author="Ann">ay</del><ins class="rev-ins" data-author="Ann">AY</ins> net 30 days now</p>');
    expect(await settleAll(true)).toBe('<p>PAY net 30 days now</p>');
  });
  run('without Track Changes the text just changes, as before', async () => {
    await mount('<p>Pay net 30 days now</p>');
    await select('p', 4, 15);
    expect(await ribbon('Home', 'Change Case', 'UPPERCASE')).toBe(true);
    expect(await body()).toBe('<p>Pay NET 30 DAYS now</p>');
  });
});

const TABLE = '<table><tbody><tr><td>a1</td><td>b1</td></tr><tr><td>a2</td><td>b2</td></tr></tbody></table><p>After</p>';
const cellTexts = () => page.evaluate(() => [...document.querySelectorAll('.wd-editable table tr')].map((tr) => [...tr.cells].map((c) => c.textContent)));

describe('Track Changes marks deleted rows, columns and tables (W3)', () => {
  run('Delete Row: the row stays, struck through; Accept removes it', async () => {
    await mount(TABLE, TRACK);
    await select('tr:nth-child(2) td', 1);
    expect(await ribbon('Table', 'Delete Row')).toBe(true);
    expect(await cellTexts()).toEqual([['a1', 'b1'], ['a2', 'b2']]);
    expect(await page.evaluate(() => document.querySelectorAll('.wd-editable tr.rev-gone del.rev-del').length)).toBe(2);
    await settleAll(true);
    expect(await cellTexts()).toEqual([['a1', 'b1']]);
  });
  run('Delete Row, rejected: the row and its text are back, unmarked', async () => {
    await mount(TABLE, TRACK);
    await select('tr:nth-child(2) td', 1);
    expect(await ribbon('Table', 'Delete Row')).toBe(true);
    const html = await settleAll(false);
    expect(await cellTexts()).toEqual([['a1', 'b1'], ['a2', 'b2']]);
    expect(html).not.toContain('rev-');
  });
  run('Delete Column: Accept removes the column from every row', async () => {
    await mount(TABLE, TRACK);
    await select('tr:nth-child(1) td:nth-child(2)', 1);
    expect(await ribbon('Table', 'Delete Column')).toBe(true);
    expect(await cellTexts()).toEqual([['a1', 'b1'], ['a2', 'b2']]);
    await settleAll(true);
    expect(await cellTexts()).toEqual([['a1'], ['a2']]);
  });
  run('Delete Table: the table stays until accepted, then goes', async () => {
    await mount(TABLE, TRACK);
    await select('td', 1);
    expect(await ribbon('Table', 'Delete Table')).toBe(true);
    expect(await page.evaluate(() => !!document.querySelector('.wd-editable table.rev-gone'))).toBe(true);
    await settleAll(true);
    expect(await page.evaluate(() => !!document.querySelector('.wd-editable table'))).toBe(false);
    expect(await body()).toContain('After');
  });
  run('an empty row really goes (there is no text to mark)', async () => {
    await mount('<table><tbody><tr><td>a1</td></tr><tr><td><br></td></tr></tbody></table><p>After</p>', TRACK);
    await page.evaluate(() => {
      const td = document.querySelectorAll('.wd-editable td')[1]; document.querySelector('.wd-editable').focus();
      const r = document.createRange(); r.setStart(td, 0); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r);
      document.dispatchEvent(new Event('selectionchange'));
    });
    expect(await ribbon('Table', 'Delete Row')).toBe(true);
    expect(await cellTexts()).toEqual([['a1']]);
  });
});

describe('Track Changes marks removing the cover page (W3)', () => {
  const cover = () => page.evaluate(() => window.coverHtml('banded', { title: 'Plan', author: 'Bo', date: 'May 1' }));
  run('Remove Current Cover Page: marked deleted, page break too; Accept removes them, Reject keeps them', async () => {
    const c = await cover();
    await mount(`${c}<p>Body</p>`, TRACK);
    await select('.wd-editable > p:last-child', 1);
    expect(await ribbon('Insert', 'Cover Page', 'Remove Current Cover Page')).toBe(true);
    expect(await page.evaluate(() => ({
      cover: !!document.querySelector('.wd-editable .doc-cover.rev-gone del.rev-del'),
      brk: !!document.querySelector('.wd-editable div.page-break del.rev-del'),
    }))).toEqual({ cover: true, brk: true });
    await settleAll(false);
    expect(await page.evaluate(() => [!!document.querySelector('.wd-editable .doc-cover:not(.rev-gone)'), !!document.querySelector('.wd-editable .page-break')])).toEqual([true, true]);
    await mount(`${c}<p>Body</p>`, TRACK);
    await select('.wd-editable > p:last-child', 1);
    expect(await ribbon('Insert', 'Cover Page', 'Remove Current Cover Page')).toBe(true);
    await settleAll(true);
    expect(await page.evaluate(() => [!!document.querySelector('.wd-editable .doc-cover'), !!document.querySelector('.wd-editable .page-break')])).toEqual([false, false]);
    expect(await body()).toContain('Body');
  });
});

describe('commands Track Changes can’t mark are refused while it is on (W3)', () => {
  run('Sort leaves the paragraphs in order and says why', async () => {
    await mount('<p>Banana</p><p>Apple</p>', TRACK);
    await page.evaluate(() => {
      const ps = document.querySelectorAll('.wd-editable p'); document.querySelector('.wd-editable').focus();
      const r = document.createRange(); r.setStart(ps[0].firstChild, 0); r.setEnd(ps[1].firstChild, 5);
      getSelection().removeAllRanges(); getSelection().addRange(r); document.dispatchEvent(new Event('selectionchange'));
    });
    expect(await ribbon('Home', 'Sort', 'Sort A to Z')).toBe(true);
    expect(await body()).toBe('<p>Banana</p><p>Apple</p>');
    expect(await page.evaluate(() => window.toasts.join('\n'))).toContain('Turn off Track Changes to sort');
  });
  run('without Track Changes Sort still sorts', async () => {
    await mount('<p>Banana</p><p>Apple</p>');
    await page.evaluate(() => {
      const ps = document.querySelectorAll('.wd-editable p'); document.querySelector('.wd-editable').focus();
      const r = document.createRange(); r.setStart(ps[0].firstChild, 0); r.setEnd(ps[1].firstChild, 5);
      getSelection().removeAllRanges(); getSelection().addRange(r); document.dispatchEvent(new Event('selectionchange'));
    });
    expect(await ribbon('Home', 'Sort', 'Sort A to Z')).toBe(true);
    expect(await body()).toBe('<p>Apple</p><p>Banana</p>');
  });
  run('outline Move Up leaves the paragraphs where they are and says why', async () => {
    await mount('<h1>One</h1><h1>Two</h1>', TRACK);
    expect(await ribbon('View', 'Outline')).toBe(true);
    await select('h1:nth-of-type(2)', 1);
    expect(await ribbon('Outlining', 'Move Up')).toBe(true);
    expect(await page.evaluate(() => [...document.querySelectorAll('.wd-editable h1')].map((h) => h.textContent))).toEqual(['One', 'Two']);
    expect(await page.evaluate(() => window.toasts.join('\n'))).toContain('Turn off Track Changes to move paragraphs');
  });
  it('the refusals are translated', async () => {
    const es = (await import('../../src/i18n/es.js')).default;
    const fil = (await import('../../src/i18n/fil.js')).default;
    const keys = [...read('src/editor/DocEditor.jsx').matchAll(/t\('(Turn off Track Changes[^']*)'\)/g)].map((m) => m[1]);
    expect(keys.length).toBe(6); // sort, move paragraphs, labels (2), move pictures in the text, type in shapes
    for (const k of keys) { expect(es[k]).toBeTruthy(); expect(fil[k]).toBeTruthy(); }
  });
});

describe('one find bar in a live document (W4)', () => {
  it('the preview’s find bar, button and menu entry are off while a live editor is open; its highlights have their own names', () => {
    const src = read('src/components/preview/FilePreview.jsx');
    expect(src).toContain('const findHere = canFind && !liveEditing;');
    expect(src).toContain("e.key.toLowerCase() === 'f' && findHere && !e.defaultPrevented");
    expect(src).not.toMatch(/\{(!narrow && |findOpen && )canFind/);
    expect(src).not.toContain("CSS.highlights.set('wd-find'");
    expect(src).toContain("CSS.highlights.set('pv-find'");
    expect(read('src/styles/viewer.css')).toContain('::highlight(pv-find)');
  });
  run('Ctrl+F in the editor opens its own Find and marks the key as taken (the preview then leaves it alone)', async () => {
    await mount('<p>Hello world</p>');
    await page.evaluate(() => { window.seen = null; window.addEventListener('keydown', (e) => { if (e.key.toLowerCase() === 'f') window.seen = e.defaultPrevented; }); });
    await select('p', 1);
    await page.keyboard.press('Control+f');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.seen)).toBe(true);
  });
});

describe('dropping content from another page (W5)', () => {
  const drop = (html, text) => page.evaluate(async ({ html, text }) => {
    const p = document.querySelector('.wd-editable p');
    const box = p.getBoundingClientRect();
    const dt = new DataTransfer();
    dt.setData('text/html', html);
    dt.setData('text/plain', text);
    const ev = new DragEvent('drop', { dataTransfer: dt, clientX: box.right - 2, clientY: box.top + box.height / 2, bubbles: true, cancelable: true });
    p.dispatchEvent(ev);
    await new Promise((r) => { setTimeout(r, 1200); });
    return ev.defaultPrevented;
  }, { html, text });
  run('goes in cleaned up, as a paste: Office markup dropped, a web picture brought into the document', async () => {
    await mount('<p>Start</p>');
    const taken = await drop('<p class="MsoNormal" style="mso-line-height-rule:exactly"><span lang="EN-US" style="mso-bidi-font-family:Calibri">Dropped</span><img src="https://wd.test/pic.png" width="20" height="20"></p>', 'Dropped');
    expect(taken).toBe(true);
    const html = await body();
    expect(html).toContain('Dropped');
    expect(html).not.toContain('MsoNormal');
    expect(html).not.toContain('mso-');
    expect(html).not.toContain('https://wd.test/pic.png');
    expect(await page.evaluate(() => document.querySelector('.wd-editable img')?.getAttribute('src').slice(0, 11))).toBe('data:image/');
  });
  run('with Track Changes on, the dropped content is marked as an insertion', async () => {
    await mount('<p>Start</p>', TRACK);
    await drop('<b>Bold drop</b>', 'Bold drop');
    expect(await page.evaluate(() => document.querySelector('.wd-editable ins.rev-ins')?.textContent)).toBe('Bold drop');
  });
});

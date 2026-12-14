// Document editor, batch C: inserting a table of contents or index under protection leaves the tables already in the
// document alone; rejecting a tracked paste of several paragraphs joins the split paragraph again; Tab in the last
// table cell puts the caret in the first cell of the new row; Spelling → Change All keeps each word's capitals.
// The rules are plain logic, checked in Node; the page changes run in headless Edge / Chrome (the real DocEditor and
// docReview bundled with esbuild, as tests/unit/batchB-docs.test.js; skipped without a browser).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { gridRowCol, cellAt, spellingFor } from '../../src/editor/docEdit.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

describe('Spelling → Change All keeps each occurrence’s capitals (W10)', () => {
  it('found in lower case: "Teh" at the start of a sentence becomes "The", "TEH" becomes "THE"', () => {
    const spell = spellingFor('teh', 'the');
    expect(['teh', 'Teh', 'TEH'].map(spell)).toEqual(['the', 'The', 'THE']);
  });
  it('found capitalised (the suggestion came capitalised): lower-case occurrences stay lower case', () => {
    const spell = spellingFor('Teh', 'The');
    expect(['teh', 'Teh', 'TEH'].map(spell)).toEqual(['the', 'The', 'THE']);
    expect(['recieve', 'Recieve'].map(spellingFor('RECIEVE', 'RECEIVE'))).toEqual(['receive', 'Receive']);
  });
  it('a replacement with capitals of its own (a name) keeps them', () => {
    expect(['londn', 'LONDN'].map(spellingFor('londn', 'London'))).toEqual(['London', 'LONDON']);
  });
});

/* A grid of fake cells: rows of names (1×1 cells) or [colspan, rowspan, name]; no DOM needed. */
const grid = (rows) => {
  const m = { cells: [], rows: rows.map((_, i) => `tr${i}`), n: rows.length, gone: [] };
  const occ = [];
  rows.forEach((row, r) => {
    occ[r] ||= [];
    let c = 0;
    for (const spec of row) {
      const [cs, rs, name] = Array.isArray(spec) ? spec : [1, 1, spec];
      while (occ[r][c]) c++;
      const x = { el: { name }, r, c, rs, cs };
      m.cells.push(x);
      for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) (occ[r + dr] ||= [])[c + dc] = x;
      c += cs;
    }
  });
  return m;
};

describe('Tab in the last table cell (W9)', () => {
  it('adds a row below and gives the caret its first cell', () => {
    const m = grid([['A', 'B', 'C'], ['D', 'E', 'F']]);
    const at = gridRowCol(m, 'rowEnd', { r0: 1, r1: 1, c0: 2, c1: 2 }); // the caret in F
    expect(m.n).toBe(3);
    expect(at).toBe(cellAt(m, 2, 0));
    expect(at.c).toBe(0);
  });
  it('also when the last cell is merged across columns', () => {
    const m = grid([['A', 'B', 'C'], ['D', [2, 1, 'EF']]]);
    const at = gridRowCol(m, 'rowEnd', { r0: 1, r1: 1, c0: 1, c1: 2 });
    expect(at).toBe(cellAt(m, 2, 0));
  });
  it('Insert Below (the ribbon) still keeps the column', () => {
    const m = grid([['A', 'B', 'C'], ['D', 'E', 'F']]);
    expect(gridRowCol(m, 'rowBelow', { r0: 1, r1: 1, c0: 2, c1: 2 })).toBe(cellAt(m, 2, 2));
  });
});

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import DocEditor from './src/editor/DocEditor.jsx';
    import * as RT from './src/editor/richText.js'; import * as R from './src/editor/docReview.js';
    window.RT = RT; window.R = R;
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
  await ctx.route('https://wd.test/**', (r) => (r.request().url().endsWith('/bundle.js')
    ? r.fulfill({ body: js, contentType: 'text/javascript; charset=utf-8' })
    : r.fulfill({ body: '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root"></div><script src="/bundle.js"></script></body></html>', contentType: 'text/html' })));
  page = await ctx.newPage();
  await page.goto('https://wd.test/files/doc1');
}, 120000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? (name, fn) => it(name, fn, 60000) : it.skip;

const mount = async (body, review = {}) => {
  await page.evaluate(({ body, review }) => {
    const { DEFAULT_SETUP } = window.RT;
    window.mount(window.RT.joinDoc({ ...DEFAULT_SETUP, review: { ...DEFAULT_SETUP.review, ...review } }, body));
  }, { body, review });
  await page.waitForSelector('.wd-editable');
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.changes = []; });
};
const body = () => page.evaluate(() => document.querySelector('.wd-editable').innerHTML
  .replace(/ data-(bid|at)="[^"]*"/g, '').replace(/ style="[^"]*"/g, ''));
/** A caret in the n-th top-level paragraph, `at` characters into its first text node. */
const caret = (n, at) => page.evaluate(({ n, at }) => {
  const ed = document.querySelector('.wd-editable'); ed.focus();
  const p = ed.querySelectorAll(':scope > p')[n];
  const r = document.createRange(); r.setStart(p.firstChild, at); r.collapse(true);
  getSelection().removeAllRanges(); getSelection().addRange(r);
}, { n, at });
/**
 * Click a ribbon tab, then a button (by its label), then a menu item (by its text): as clicks dispatched on them.
 * Resolves to false when the menu didn't open (the ribbon refuses it under protection).
 */
const ribbon = (tab, button, item) => page.evaluate(async ({ tab, button, item }) => {
  const wait = () => new Promise((r) => { setTimeout(r, 150); });
  [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim() === tab).click(); await wait();
  document.querySelector(`button[aria-label="${button}"]`).click(); await wait();
  const mi = [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent.includes(item));
  if (!mi) return false;
  mi.click(); await wait();
  return true;
}, { tab, button, item });

// A table of contents made when the headings were different: updating it would list "New heading".
const OLD_TOC = '<div class="doc-toc lv-3" contenteditable="false"><p class="toc-title">Contents</p><p class="toc-1"><a href="#h-old">Old heading</a><span class="toc-dots"></span><span class="toc-pg">1</span></p></div>';
const DOC = `${OLD_TOC}<h1 id="h-new">New heading</h1><p>Text</p>`;

describe('table of contents and index under protection (W7)', () => {
  // Read only and comments only: the ribbon refuses every click (nothing to insert); protection for tracked changes
  // lets a table go in as a tracked insertion, but updating the tables already there is a change of its own.
  run('protected for tracked changes: Insert Index leaves an existing index as it was', async () => {
    const idx = '<div class="doc-index" contenteditable="false"><p class="index-entry">stale entry</p></div>';
    await mount(`${idx}<p>Text</p>`, { track: true, protect: { mode: 'tracked', hash: null } });
    await caret(0, 2);
    await page.evaluate(async () => {
      [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim() === 'References').click();
      await new Promise((r) => { setTimeout(r, 150); });
      document.querySelector('button[aria-label="Insert Index"]').click();
      await new Promise((r) => { setTimeout(r, 150); });
    });
    const boxes = await page.evaluate(() => [...document.querySelectorAll('.wd-editable div.doc-index')].map((d) => ({ text: d.textContent, ins: !!d.querySelector('ins.rev-ins') })));
    expect(boxes).toHaveLength(2);
    expect(boxes[0]).toEqual({ text: 'stale entry', ins: false });
    expect(boxes[1].ins).toBe(true);
  });
  run('protected for tracked changes: the new table goes in marked as inserted; the old one isn’t rewritten', async () => {
    await mount(DOC, { track: true, protect: { mode: 'tracked', hash: null } });
    await caret(0, 2);
    expect(await ribbon('References', 'Table of Contents', 'Automatic Table 1')).toBe(true);
    const html = await body();
    const tocs = await page.evaluate(() => [...document.querySelectorAll('.wd-editable div.doc-toc')].map((d) => ({ text: d.textContent, ins: !!d.querySelector('ins.rev-ins'), block: d.classList.contains('rev-block') })));
    expect(tocs).toHaveLength(2);
    expect(tocs[0]).toEqual({ text: expect.stringContaining('Old heading'), ins: false, block: false });
    expect(tocs[1].text).toContain('New heading');
    expect(tocs[1].ins && tocs[1].block).toBe(true);
    expect(html.indexOf('Old heading')).toBeLessThan(html.indexOf('New heading'));
  });
  run('without protection the existing table is brought up to date too, as before', async () => {
    await mount(DOC);
    await caret(0, 2);
    expect(await ribbon('References', 'Table of Contents', 'Automatic Table 1')).toBe(true);
    const texts = await page.evaluate(() => [...document.querySelectorAll('.wd-editable div.doc-toc')].map((d) => d.textContent));
    expect(texts).toHaveLength(2);
    expect(texts.every((x) => x.includes('New heading') && !x.includes('Old heading'))).toBe(true);
  });
});

describe('Tab in the last table cell, in the editor (W9)', () => {
  run('the caret lands in the first cell of the new row', async () => {
    await mount('<table><tbody><tr><td>a</td><td>b</td></tr><tr><td>c</td><td>d</td></tr></tbody></table><p>After</p>');
    await page.evaluate(() => {
      const ed = document.querySelector('.wd-editable'); ed.focus();
      const td = ed.querySelectorAll('td')[3];
      const r = document.createRange(); r.setStart(td.firstChild, 1); r.collapse(true);
      getSelection().removeAllRanges(); getSelection().addRange(r);
    });
    await page.keyboard.press('Tab');
    await page.waitForTimeout(200);
    const at = await page.evaluate(() => {
      const td = getSelection().anchorNode?.parentElement?.closest('td') || (getSelection().anchorNode?.nodeType === 1 && getSelection().anchorNode.closest('td'));
      const tr = td?.closest('tr');
      return { rows: document.querySelectorAll('.wd-editable tr').length, row: tr?.rowIndex, col: td?.cellIndex };
    });
    expect(at).toEqual({ rows: 3, row: 2, col: 0 });
  });
});

describe('rejecting a tracked paste of several paragraphs (W8)', () => {
  /** Paste `html` at the | in `doc` with Track Changes, then settle each revision (accept[i] for the i-th). */
  const pasteThen = (doc, html, decide) => page.evaluate(({ doc, html, decide }) => {
    const ed = document.createElement('div'); document.body.append(ed); ed.innerHTML = doc;
    const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    let r = null;
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const i = n.nodeValue.indexOf('|'); if (i < 0) continue;
      n.nodeValue = n.nodeValue.slice(0, i) + n.nodeValue.slice(i + 1);
      r = document.createRange(); r.setStart(n, i); r.collapse(true); break;
    }
    window.R.trackedInsertBlocks(r, html, 'Ann', ed);
    const pasted = ed.innerHTML.replace(/ data-at="\d+"/g, '');
    const revs = window.R.revisionsIn(ed);
    (decide === 'reverse' ? [...revs].reverse() : revs).forEach((x, i) => window.R.settle(x, Array.isArray(decide) ? decide[i] : false));
    const out = ed.innerHTML;
    ed.remove();
    return { pasted, out };
  }, { doc, html, decide });

  run('rejecting every pasted paragraph joins the two halves again', async () => {
    const { pasted, out } = await pasteThen('<p id="p1" data-bid="a">One |two</p><p>Next</p>', '<p>X</p><p>Y</p>', [false, false]);
    expect(pasted).toContain('class="rev-split"');
    expect(out).toBe('<p id="p1" data-bid="a">One two</p><p>Next</p>');
  });
  run('in either order, a table among them included', async () => {
    const { out } = await pasteThen('<p>One |two</p>', '<p>X</p><table><tbody><tr><td>T</td></tr></tbody></table><p>Y</p>', 'reverse');
    expect(out).toBe('<p>One two</p>');
  });
  run('keeping one of them keeps the split (its mark goes), whichever is settled first', async () => {
    const a = await pasteThen('<p>One |two</p>', '<p>X</p><p>Y</p>', [true, false]);
    expect(a.out).toBe('<p>One </p><p>X</p><p>two</p>');
    const b = await pasteThen('<p>One |two</p>', '<p>X</p><p>Y</p>', [false, true]);
    expect(b.out).toBe('<p>One </p><p>Y</p><p>two</p>');
  });
  run('accepting all keeps the paste as it is, without marks', async () => {
    const { out } = await pasteThen('<p>One |two</p>', '<p>X</p><p>Y</p>', [true, true]);
    expect(out).toBe('<p>One </p><p>X</p><p>Y</p><p>two</p>');
  });
});

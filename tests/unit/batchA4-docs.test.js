// Document editor, audit 4 (W1, W2): splitting a paragraph must not copy what identifies it. Enter in a footnote or
// endnote starts a new line in the note (it used to make a second note with the same id, which the footnote sync
// then took out of the page, text and all); the sync joins such pieces again instead of removing them. Enter in a
// heading, a caption, a list item or a table cell, and a paste, leave the id (and a caption's marker) with one
// paragraph only; formatting carries over as before. Word export writes one bookmark per name.
// The page changes run in headless Edge / Chrome (the real DocEditor and docEdit bundled with esbuild, as
// tests/unit/batchC-docs.test.js; skipped without a browser).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import DocEditor from './src/editor/DocEditor.jsx';
    import * as RT from './src/editor/richText.js'; import * as E from './src/editor/docEdit.js';
    window.RT = RT; window.E = E;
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

const mount = async (html, review = {}) => {
  await page.evaluate(({ html, review }) => {
    const { DEFAULT_SETUP } = window.RT;
    window.mount(window.RT.joinDoc({ ...DEFAULT_SETUP, review: { ...DEFAULT_SETUP.review, ...review } }, html));
  }, { html, review });
  await page.waitForSelector('.wd-editable');
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.changes = []; });
};
const body = () => page.evaluate(() => document.querySelector('.wd-editable').innerHTML
  .replace(/ data-(bid|at)="[^"]*"/g, '').replace(/ style="[^"]*"/g, ''));
/** The caret in the element matching `sel`, `at` characters into its text node number `node` (counted among text nodes). */
const caret = (sel, at, node = 0) => page.evaluate(({ sel, at, node }) => {
  const ed = document.querySelector('.wd-editable'); ed.focus();
  const el = ed.querySelector(sel);
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const texts = []; for (let n = w.nextNode(); n; n = w.nextNode()) texts.push(n);
  const r = document.createRange(); r.setStart(texts[node], at); r.collapse(true);
  getSelection().removeAllRanges(); getSelection().addRange(r);
}, { sel, at, node });
/** Press a key and wait past the footnote / caption sync (400 ms after typing). */
const press = async (key) => { await page.keyboard.press(key); await page.waitForTimeout(700); };
const ids = (id) => page.evaluate((id) => [...document.querySelectorAll('.wd-editable [id]')].filter((n) => n.id === id).map((n) => n.textContent.trim()), id);

const NOTE_DOC = '<p>Body<sup class="fn-ref" id="fn1r" contenteditable="false"><a href="#fn1">1</a></sup> text.</p>'
  + '<div class="doc-notes fn-notes"><p class="fn-note" id="fn1"><a class="fn-back" href="#fn1r">1</a> Hello world again</p></div>';

describe('Enter in a footnote or endnote (W1)', () => {
  run('starts a new line in the note: no text is lost, there is still one note', async () => {
    await mount(NOTE_DOC);
    await caret('.fn-note', 7, 1); // " Hello |world again"
    await press('Enter');
    const notes = await page.evaluate(() => [...document.querySelectorAll('.wd-editable .fn-note')].map((n) => ({ id: n.id, text: n.textContent, br: !!n.querySelector('br') || n.textContent.includes('\n') })));
    expect(notes).toEqual([{ id: 'fn1', text: expect.stringMatching(/Hello\s+world again/), br: true }]);
    await page.keyboard.type('X');
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => document.querySelector('.wd-editable .fn-note').textContent)).toMatch(/Hello\s+Xworld again/);
  });
  run('the same with Track Changes on', async () => {
    await mount(NOTE_DOC, { track: true });
    await caret('.fn-note', 7, 1);
    await press('Enter');
    const notes = await page.evaluate(() => [...document.querySelectorAll('.wd-editable .fn-note')].map((n) => n.textContent));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/Hello\s+world again/);
  });
  run('endnotes too', async () => {
    await mount('<p>Body<sup class="en-ref" id="en1r" contenteditable="false"><a href="#en1">i</a></sup> text.</p>'
      + '<div class="doc-notes en-notes"><p class="fn-note" id="en1"><a class="fn-back" href="#en1r">i</a> Alpha beta</p></div>');
    await caret('.fn-note', 6, 1);
    await press('Enter');
    const notes = await page.evaluate(() => [...document.querySelectorAll('.wd-editable .fn-note')].map((n) => n.textContent));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/Alpha\s+beta/);
  });
});

describe('the footnote sync never removes a note’s text for a repeated id (W1)', () => {
  /** syncNotes on `html` in a scratch element: the notes' text, the orphans' ids. */
  const sync = (html) => page.evaluate((html) => {
    const root = document.createElement('div');
    root.innerHTML = html;
    const orphans = new Map();
    window.E.syncNotes(root, orphans);
    return { notes: [...root.querySelectorAll('.fn-note')].map((n) => ({ id: n.id, html: n.innerHTML })), orphans: [...orphans.keys()] };
  }, html);
  const REF = '<p>Body<sup class="fn-ref" id="fn1r" contenteditable="false"><a href="#fn1">1</a></sup></p>';
  run('two notes with one id (a split from an older editor or a co-editor): joined, a line break between', async () => {
    const r = await sync(`${REF}<div class="doc-notes fn-notes"><p class="fn-note" id="fn1"><a class="fn-back" href="#fn1r">1</a> Hello </p><p class="fn-note" id="fn1">world again</p></div>`);
    expect(r.orphans).toEqual([]);
    expect(r.notes).toEqual([{ id: 'fn1', html: '<a class="fn-back" href="#fn1r">1</a> Hello <br>world again' }]);
  });
  run('a piece without an id joins the note before it; an empty piece is dropped', async () => {
    const r = await sync(`${REF}<div class="doc-notes fn-notes"><p class="fn-note" id="fn1"><a class="fn-back" href="#fn1r">1</a> One</p><p class="fn-note">two</p><p class="fn-note" id="fn1"><br></p></div>`);
    expect(r.notes).toEqual([{ id: 'fn1', html: '<a class="fn-back" href="#fn1r">1</a> One<br>two' }]);
  });
  run('Enter at the very start of a note (an empty copy first): the note keeps its text', async () => {
    const r = await sync(`${REF}<div class="doc-notes fn-notes"><p class="fn-note" id="fn1"><br></p><p class="fn-note" id="fn1"><a class="fn-back" href="#fn1r">1</a> Text</p></div>`);
    expect(r.notes).toEqual([{ id: 'fn1', html: '<a class="fn-back" href="#fn1r">1</a> Text' }]);
  });
  run('a note whose reference is really gone is still kept aside whole (cut, to be pasted back)', async () => {
    const r = await sync('<p>No refs</p><div class="doc-notes fn-notes"><p class="fn-note" id="fn1"><a class="fn-back" href="#fn1r">1</a> A</p><p class="fn-note" id="fn1">B</p></div>');
    expect(r.orphans).toEqual(['fn1']);
    const kept = await page.evaluate(() => {
      const root = document.createElement('div');
      root.innerHTML = '<p>No refs</p><div class="doc-notes fn-notes"><p class="fn-note" id="fn1"><a class="fn-back" href="#fn1r">1</a> A</p><p class="fn-note" id="fn1">B</p></div>';
      const o = new Map(); window.E.syncNotes(root, o); return o.get('fn1').textContent;
    });
    expect(kept).toBe('1 AB');
  });
});

describe('Enter in a heading or caption keeps its id and caption with one half (W2)', () => {
  run('a heading split in the middle: the first half keeps the id, both stay headings', async () => {
    await mount('<h1 id="Ref1">Intro duction</h1><p>x</p>');
    await caret('h1', 5);
    await press('Enter');
    expect(await ids('Ref1')).toEqual(['Intro']);
    expect(await page.evaluate(() => [...document.querySelectorAll('.wd-editable h1')].map((h) => h.textContent.trim()))).toEqual(['Intro', 'duction']);
  });
  run('Enter at the start of a heading: the heading (with its text) keeps the id, not the empty line', async () => {
    await mount('<h1 id="Ref1">Intro</h1><p>x</p>');
    await caret('h1', 0);
    await press('Enter');
    expect(await ids('Ref1')).toEqual(['Intro']);
  });
  run('Word export: one bookmark per name', async () => {
    const marks = await page.evaluate(() => {
      const p = window.RT.docxParts(window.RT.joinDoc(window.RT.DEFAULT_SETUP, '<h1 id="Ref1">Intro</h1><h1 id="Ref1">duction</h1>'));
      return p.find((x) => x.path === 'word/document.xml').data.match(/<w:bookmarkStart[^>]*>/g) || [];
    });
    expect(marks).toHaveLength(1);
  });
  run('a caption split after "Sales": the second half is an ordinary paragraph; the next caption is still Figure 2', async () => {
    await mount('<p class="doc-caption cap-figure" id="Cap1">Figure <span class="cap-num">1</span>: Sales by region</p><p>text</p>'
      + '<p class="doc-caption cap-figure" id="Cap2">Figure <span class="cap-num">2</span>: Costs</p>');
    await caret('#Cap1', 7, 2); // ": Sales| by region"
    await press('Enter');
    const caps = await page.evaluate(() => [...document.querySelectorAll('.wd-editable p.doc-caption')].map((c) => `${c.id} ${c.textContent.trim()}`));
    expect(caps).toEqual(['Cap1 Figure 1: Sales', 'Cap2 Figure 2: Costs']);
    const tail = await page.evaluate(() => { const p = document.querySelector('#Cap1').nextElementSibling; return { tag: p.tagName, cls: p.className, id: p.id, text: p.textContent.trim() }; });
    expect(tail).toEqual({ tag: 'P', cls: '', id: '', text: 'by region' });
  });
  run('formatting carries over: bold text and a paragraph style stay on both halves', async () => {
    await mount('<p class="doc-quote" id="q1"><b>Hello world</b></p>');
    await caret('#q1', 6);
    await press('Enter');
    const ps = await page.evaluate(() => [...document.querySelectorAll('.wd-editable p.doc-quote')].map((p) => ({ id: p.id, bold: !!p.querySelector('b'), text: p.textContent.trim() })));
    expect(ps).toEqual([{ id: 'q1', bold: true, text: 'Hello' }, { id: '', bold: true, text: 'world' }]);
  });
  run('Shift+Enter in a heading is a line break: the heading and its id stay as they are', async () => {
    await mount('<h1 id="Ref1">Intro duction</h1><p>x</p>');
    await caret('h1', 5);
    await page.keyboard.press('Shift+Enter');
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => document.querySelectorAll('.wd-editable h1').length)).toBe(1);
    expect((await ids('Ref1')).length).toBe(1);
  });
});

describe('other splits and pastes (W2)', () => {
  run('a list item split: the id stays with the first item', async () => {
    await mount('<ol><li id="L1">Alpha beta</li></ol><p>x</p>');
    await caret('#L1', 5);
    await press('Enter');
    const lis = await page.evaluate(() => [...document.querySelectorAll('.wd-editable li')].map((li) => ({ id: li.id, text: li.textContent.trim() })));
    expect(lis).toEqual([{ id: 'L1', text: 'Alpha' }, { id: '', text: 'beta' }]);
  });
  run('a paragraph in a table cell split: one id', async () => {
    await mount('<table><tbody><tr><td><p id="c1">ab cd</p></td><td>x</td></tr></tbody></table><p>after</p>');
    await caret('#c1', 2);
    await press('Enter');
    expect(await ids('c1')).toEqual(['ab']);
    expect(await page.evaluate(() => document.querySelector('.wd-editable td').querySelectorAll('p').length)).toBe(2);
  });
  run('a heading pasted with the id of one already there: the original keeps it', async () => {
    await mount('<h1 id="Ref1">Original</h1><p>end</p>');
    await caret('p', 3);
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData('text/html', '<h1 id="Ref1">Pasted</h1>');
      dt.setData('text/plain', 'Pasted');
      document.querySelector('.wd-editable').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await page.waitForTimeout(900);
    expect(await body()).toContain('Pasted');
    expect(await ids('Ref1')).toEqual(['Original']);
  });
});

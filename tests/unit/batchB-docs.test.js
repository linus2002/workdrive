// Document editor, batch B: page and column breaks under Track Changes (and "tracked changes only" protection), and
// footnotes of an inserted Word file kept apart from the document's own. The real DocEditor is bundled with esbuild
// and mounted in headless Edge / Chrome, as tests/unit/auditA-docs.test.js (skipped without a browser).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

describe('translations of the Reviewing Pane break labels', () => {
  it('Spanish and Filipino', () => {
    for (const k of ['[page break]', '[column break]']) { expect(es[k]).toBeTruthy(); expect(fil[k]).toBeTruthy(); }
  });
});

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import DocEditor from './src/editor/DocEditor.jsx';
    import * as RT from './src/editor/richText.js'; import * as R from './src/editor/docReview.js'; import * as E from './src/editor/docEdit.js';
    window.RT = RT; window.R = R; window.E = E;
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
/** The page's HTML without block ids, times and styles. */
const body = () => page.evaluate(() => document.querySelector('.wd-editable').innerHTML
  .replace(/ data-(bid|at)="[^"]*"/g, '').replace(/ style="[^"]*"/g, ''));
/** A caret in the n-th top-level paragraph, `at` characters into its first text node. */
const caret = (n, at) => page.evaluate(({ n, at }) => {
  const ed = document.querySelector('.wd-editable'); ed.focus();
  const p = ed.querySelectorAll(':scope > p')[n];
  const r = document.createRange(); r.setStart(p.firstChild, at); r.collapse(true);
  getSelection().removeAllRanges(); getSelection().addRange(r);
}, { n, at });
const settleAll = (accept) => page.evaluate((accept) => {
  const ed = document.querySelector('.wd-editable');
  window.R.revisionsIn(ed).forEach((x) => window.R.settle(x, accept));
}, accept);

const tracked = { track: true, protect: { mode: 'tracked', hash: null } };
const PB = '<div class="page-break" contenteditable="false">';
const INS = '<ins class="rev-ins" data-author="Ann"></ins>';
const DEL = '<del class="rev-del" data-author="Ann"></del>';

describe('page and column breaks with Track Changes', () => {
  run('tracked-changes protection: Ctrl+Enter puts in a page break marked as an insertion; Reject takes it out', async () => {
    await mount('<p>One</p><p>Two</p>', tracked);
    await caret(0, 3);
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(300);
    expect(await body()).toBe(`<p>One</p>${PB.replace('page-break', 'page-break rev-block')}${INS}</div><p>Two</p>`);
    expect(await page.evaluate(() => window.R.revisionsIn(document.querySelector('.wd-editable')).map(window.R.revText))).toEqual(['[page break]']);
    await settleAll(false);
    expect(await body()).toBe('<p>One</p><p>Two</p>');
  });
  run('Accept keeps the break, without its mark', async () => {
    await mount('<p>One</p><p>Two</p>', tracked);
    await caret(0, 3);
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(300);
    await settleAll(true);
    expect(await body()).toBe(`<p>One</p>${PB}</div><p>Two</p>`);
  });
  run('Backspace after someone else\'s break marks it deleted (not removed); Accept removes it, Reject keeps it', async () => {
    await mount(`<p>One</p>${PB}</div><p>Two</p>`, tracked);
    await caret(1, 0);
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(300);
    expect(await body()).toBe(`<p>One</p>${PB}${DEL}</div><p>Two</p>`);
    expect(await page.evaluate(() => window.changes.length)).toBeGreaterThan(0);
    // Pressed again: the deleted break is stepped over, nothing else goes.
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(300);
    expect(await body()).toBe(`<p>One</p>${PB}${DEL}</div><p>Two</p>`);
    await settleAll(false);
    expect(await body()).toBe(`<p>One</p>${PB}</div><p>Two</p>`);
    await caret(0, 3);
    await page.keyboard.press('Delete');
    await page.waitForTimeout(300);
    expect(await body()).toBe(`<p>One</p>${PB}${DEL}</div><p>Two</p>`);
    await settleAll(true);
    expect(await body()).toBe('<p>One</p><p>Two</p>');
  });
  run('a break I put in and haven\'t had accepted really goes when I delete it', async () => {
    await mount('<p>One</p><p>Two</p>', tracked);
    await caret(0, 3);
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(300);
    await caret(1, 0);
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(300);
    expect(await body()).toBe('<p>One</p><p>Two</p>');
  });
  run('without Track Changes (no protection) breaks are put in and removed as before', async () => {
    await mount('<p>One</p><p>Two</p>');
    await caret(0, 3);
    await page.keyboard.press('Control+Enter');
    await page.waitForTimeout(300);
    expect(await body()).toBe(`<p>One</p>${PB}</div><p>Two</p>`);
  });
  run('column breaks: marked when inserted, deleted inside a tracked selection; the Reviewing Pane names them', async () => {
    const out = await page.evaluate(() => {
      const { markInserted, trackDelete, revisionsIn, revText, settle } = window.R;
      const root = document.createElement('div');
      root.innerHTML = '<p>A</p><div class="col-break" contenteditable="false"></div><p>B</p>';
      document.body.append(root);
      const brk = root.children[1];
      markInserted([brk], 'Bob');
      const ins = root.innerHTML.replace(/ data-at="\d+"/g, '');
      // Ann deletes "A" through "B": Bob's waiting break gets her deletion on top.
      const r = document.createRange(); r.setStart(root.firstChild.firstChild, 0); r.setEnd(root.lastChild.firstChild, 1);
      trackDelete(r, 'Ann', root);
      const del = root.innerHTML.replace(/ data-at="\d+"/g, '');
      const labels = revisionsIn(root).map(revText);
      revisionsIn(root).filter((x) => x.tagName === 'DEL').forEach((x) => settle(x, true));
      const after = root.innerHTML;
      root.remove();
      return { ins, del, labels, after };
    });
    expect(out.ins).toBe('<p>A</p><div class="col-break rev-block" contenteditable="false"><ins class="rev-ins" data-author="Bob"></ins></div><p>B</p>');
    expect(out.del).toBe('<p><del class="rev-del" data-author="Ann">A</del></p><div class="col-break rev-block" contenteditable="false"><ins class="rev-ins" data-author="Bob"></ins><del class="rev-del" data-author="Ann"></del></div><p><del class="rev-del" data-author="Ann">B</del></p>');
    expect(out.labels).toEqual(['A', '[column break]', '[column break]', 'B']);
    expect(out.after).toBe('<p></p><p></p>');
  });
  run('the marks survive saving (sanitizing) and go to Word as tracked insertions / deletions', async () => {
    const out = await page.evaluate(() => {
      const html = '<p>A</p><div class="page-break" contenteditable="false"><ins class="rev-ins" data-author="Ann" data-at="1700000000000"></ins></div>'
        + '<div class="col-break" contenteditable="false"><del class="rev-del" data-author="Bob" data-at="1700000000000"></del></div><p>B</p>';
      const clean = window.RT.sanitizeHtml(html);
      const xml = window.RT.docxParts(html).find((p) => p.path === 'word/document.xml').data;
      return { clean, xml };
    });
    expect(out.clean).toContain('<div class="page-break" contenteditable="false"><ins class="rev-ins" data-author="Ann" data-at="1700000000000"></ins></div>');
    expect(out.clean).toContain('<div class="col-break" contenteditable="false"><del class="rev-del" data-author="Bob" data-at="1700000000000"></del></div>');
    expect(out.xml).toMatch(/<w:p><w:ins w:id="\d+" w:author="Ann" w:date="2023-11-14T22:13:20Z"><w:r><w:br w:type="page"\/><\/w:r><\/w:ins><\/w:p>/);
    expect(out.xml).toMatch(/<w:p><w:del w:id="\d+" w:author="Bob" w:date="[^"]+"><w:r><w:br w:type="column"\/><\/w:r><\/w:del><\/w:p>/);
  });
});

describe('inserting a Word file with footnotes into a document with footnotes', () => {
  // The document came from a Word file too: its notes have Word's ids (fnw1, fnw2), as the inserted file's will.
  const DOC = '<p>Doc one<sup class="fn-ref" id="fnw1r" contenteditable="false"><a href="#fnw1">1</a></sup>.</p><p>Middle.</p>'
    + '<p>Doc two<sup class="fn-ref" id="fnw2r" contenteditable="false"><a href="#fnw2">2</a></sup>.</p>'
    + '<div class="doc-notes fn-notes"><p class="fn-note" id="fnw1"><a class="fn-back" href="#fnw1r">1</a> Doc note A.</p>'
    + '<p class="fn-note" id="fnw2"><a class="fn-back" href="#fnw2r">2</a> Doc note B.</p></div>';
  const FILE = '<p>Imp one<sup class="fn-ref" id="fnw1r" contenteditable="false"><a href="#fnw1">1</a></sup>.</p>'
    + '<p>Imp two<sup class="fn-ref" id="fnw2r" contenteditable="false"><a href="#fnw2">2</a></sup>.</p>'
    + '<div class="doc-notes fn-notes"><p class="fn-note" id="fnw1"><a class="fn-back" href="#fnw1r">1</a> File note X.</p>'
    + '<p class="fn-note" id="fnw2"><a class="fn-back" href="#fnw2r">2</a> File note Y.</p></div>';

  run('importNotes: new ids for every reference, notes taken out of the HTML and kept with their new ids', async () => {
    const out = await page.evaluate((html) => {
      const { html: h, notes } = window.E.importNotes(html);
      return { h, notes: [...notes].map(([id, n]) => [id, n.id, n.querySelector('a.fn-back').getAttribute('href'), n.textContent]) };
    }, FILE);
    expect(out.h).not.toContain('doc-notes');
    expect(out.h).not.toMatch(/fnw\d/);
    const ids = [...out.h.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
    expect(out.notes.map((n) => n[0])).toEqual(ids);
    expect(out.notes.map((n) => [n[1] === n[0], n[2], n[3]])).toEqual([[true, `#${ids[0]}r`, '1 File note X.'], [true, `#${ids[1]}r`, '2 File note Y.']]);
  });

  run('Insert → Text from File (.docx): each reference keeps its own note text; all notes numbered in document order', async () => {
    await mount(DOC);
    const b64 = await page.evaluate(async (file) => {
      const blob = window.RT.htmlToDocx(file, { title: 'Inserted' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = ''; bytes.forEach((b) => { s += String.fromCharCode(b); });
      return btoa(s);
    }, FILE);
    await caret(1, 7); // end of "Middle."
    await page.setInputFiles('input[type=file][accept=".docx,.html,.htm,.txt,.md,.csv,text/plain,text/html"]', { name: 'Inserted.docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buffer: Buffer.from(b64, 'base64') });
    await page.waitForTimeout(1200);
    const res = await page.evaluate(() => {
      const ed = document.querySelector('.wd-editable');
      const refs = [...ed.querySelectorAll('sup.fn-ref')].filter((r) => !r.closest('.doc-notes'));
      const noteOf = (r) => ed.querySelector(`.doc-notes > p.fn-note[id="${CSS.escape(r.querySelector('a').getAttribute('href').slice(1))}"]`);
      return {
        boxes: ed.querySelectorAll('.doc-notes').length,
        refs: refs.map((r) => [r.closest('p').textContent.replace(/\d/g, '').trim(), r.textContent, noteOf(r)?.textContent.trim()]),
        notes: [...ed.querySelectorAll('.doc-notes > p.fn-note')].map((n) => n.textContent.trim()),
        ids: [...ed.querySelectorAll('[id]')].map((n) => n.id),
      };
    });
    expect(await page.evaluate(() => window.toasts)).toEqual([]);
    expect(res.boxes).toBe(1);
    expect(res.refs).toEqual([
      ['Doc one.', '1', '1 Doc note A.'],
      ['Imp one.', '2', '2 File note X.'],
      ['Imp two.', '3', '3 File note Y.'],
      ['Doc two.', '4', '4 Doc note B.'],
    ]);
    expect(res.notes).toEqual(['1 Doc note A.', '2 File note X.', '3 File note Y.', '4 Doc note B.']);
    expect(new Set(res.ids).size).toBe(res.ids.length); // no id twice in the page
  });
});

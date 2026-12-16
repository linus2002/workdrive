// Document editor, audit 5 (W4–W7): a tracked plain-text paste of several lines makes tracked paragraphs (in the
// editor and in Word); pieces of a Word list continued after body text renumber when a clause is added or removed
// (on screen and in the export); joining two paragraphs while a co-editor types in the second keeps their text once
// (or flags it); mail merge reads a CSV saved by Excel on Windows (Windows-1252) with its accents.
// The page changes run in headless Edge / Chrome (the real DocEditor bundled with esbuild, as
// tests/unit/batchA5-docs.test.js; skipped without a browser).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { applyDocOps, diffDoc } from '../../src/editor/docCollab.js';
import { decodeText, parseCsv, listFromGrid } from '../../src/editor/mail.js';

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
/** The caret in the element matching `sel`, `at` characters into its text. */
const caret = (sel, at) => page.evaluate(({ sel, at }) => {
  const ed = document.querySelector('.wd-editable'); ed.focus();
  const w = document.createTreeWalker(ed.querySelector(sel), NodeFilter.SHOW_TEXT);
  let left = at;
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (left <= n.nodeValue.length) { const r = document.createRange(); r.setStart(n, left); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); return; }
    left -= n.nodeValue.length;
  }
}, { sel, at });
/** The Word XML of the editor's last reported document: [document.xml, numbering.xml]. */
const exported = () => page.evaluate(() => {
  const parts = window.RT.docxParts(window.changes[window.changes.length - 1]);
  return ['word/document.xml', 'word/numbering.xml'].map((p) => parts.find((x) => x.path === p)?.data || '');
});

describe('Track Changes: pasting plain text with several lines (W4)', () => {
  const paste = (text) => page.evaluate((text) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    document.querySelector('.wd-editable').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
  run('each line is a paragraph of its own, marked inserted, and Word gets them as paragraphs', async () => {
    await mount('<p>Start end</p>', { track: true });
    await caret('p', 6);
    await paste('Line one\r\nLine two\nLine three');
    await page.waitForTimeout(600);
    const paras = await page.evaluate(() => [...document.querySelector('.wd-editable').children].map((p) => ({ text: p.textContent, ins: !!p.querySelector('ins.rev-ins') })));
    expect(paras.map((p) => p.text)).toEqual(['Start ', 'Line one', 'Line two', 'Line three', 'end']);
    expect(paras.slice(1, 4).every((p) => p.ins)).toBe(true);
    expect(await page.evaluate(() => !!document.querySelector('.wd-editable ins.rev-ins')?.textContent.includes('\n'))).toBe(false);
    const [doc] = await exported();
    const runs = [...doc.matchAll(/<w:p>[\s\S]*?<\/w:p>/g)].map((m) => [...m[0].matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((t) => t[1]).join(''));
    expect(runs).toEqual(expect.arrayContaining(['Line one', 'Line two', 'Line three']));
    expect(doc).not.toContain('Line one Line two');
    expect(doc).toMatch(/<w:ins [^>]*>[\s\S]*Line two/);
  });
  run('one line still goes in at the cursor, inline', async () => {
    await mount('<p>Start end</p>', { track: true });
    await caret('p', 6);
    await paste('only');
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => [...document.querySelector('.wd-editable').children].map((p) => p.textContent))).toEqual(['Start onlyend']);
  });
});

describe('numbered lists continued after body text renumber (W5)', () => {
  const CLAUSES = '<ol data-num="5"><li>Definitions</li><li>Term</li></ol><p>Body text.</p>'
    + '<ol data-num="5" start="3"><li>Payment</li></ol><p>More text.</p><ol data-num="5" start="4"><li>Termination</li></ol>';
  const starts = () => page.evaluate(() => [...document.querySelectorAll('.wd-editable ol')].map((o) => o.getAttribute('start')));
  run('adding a clause renumbers the later pieces, on the page and in Word (one numbering, no restart)', async () => {
    await mount(CLAUSES);
    await caret('ol li:nth-child(2)', 4); // end of "Term"
    await page.keyboard.press('Enter');
    await page.keyboard.type('New clause');
    await page.waitForTimeout(800);
    expect(await starts()).toEqual([null, '4', '5']);
    const saved = await page.evaluate(() => window.changes[window.changes.length - 1]);
    expect(saved).toContain('start="4"');
    expect(saved).toContain('start="5"');
    const [doc, numbering] = await exported();
    const ids = [...doc.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1]);
    expect(ids.length).toBe(5);
    expect(new Set(ids).size).toBe(1);
    expect(numbering).not.toContain('startOverride');
  });
  run('removing a clause closes the gap', async () => {
    await mount(CLAUSES);
    await page.evaluate(() => { const li = document.querySelector('.wd-editable ol li'); const r = document.createRange(); r.selectNode(li); getSelection().removeAllRanges(); getSelection().addRange(r); });
    await page.evaluate(() => { document.querySelector('.wd-editable').focus(); document.execCommand('delete'); });
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => document.querySelector('.wd-editable ol').textContent)).not.toContain('Definitions');
    expect(await starts()).toEqual([null, '2', '3']);
  });
  run('renumberLists: continuations count on; a place-holding item and numbered headings are respected', async () => {
    const r = await page.evaluate(() => {
      const t = document.createElement('template');
      const go = (html) => { t.innerHTML = html; const changed = window.RT.renumberLists(t.content); return { changed, starts: [...t.content.querySelectorAll('ol')].map((o) => o.getAttribute('start')) }; };
      return {
        stale: go('<ol data-num="5"><li>a</li><li>b</li><li>c</li></ol><p>x</p><ol data-num="5" start="3"><li>d</li></ol><ol data-num="9" start="7"><li>other list</li></ol>'),
        // As the Word import writes "1. A / a. a1 / [text] / b. a2": the second piece's first item holds the place of "1".
        holder: go('<ol data-num="7"><li>A<ol data-num="7"><li>a1</li></ol></li></ol><p>x</p><ol data-num="7"><li style="list-style-type: none"><ol data-num="7" start="2"><li>a2</li></ol></li></ol>'),
        headings: go('<h1 data-num="3" data-lt="decimal|%1.">Scope</h1><h1 data-num="3" data-lt="decimal|%1.">Terms</h1><ol data-num="3" start="9" data-lt="decimal|%1."><li>c</li></ol>'),
      };
    });
    expect(r.stale).toEqual({ changed: true, starts: [null, '4', '7'] }); // another list keeps its own start
    expect(r.holder).toEqual({ changed: false, starts: [null, null, null, '2'] });
    expect(r.headings).toEqual({ changed: true, starts: ['3'] }); // two numbered headings of the list came before
  });
  run('the export continues a piece saved with a stale start instead of restarting it', async () => {
    const [doc, numbering] = await page.evaluate(() => {
      const parts = window.RT.docxParts(window.RT.joinDoc(window.RT.DEFAULT_SETUP, '<ol data-num="5"><li>a</li><li>b</li><li>c</li></ol><p>x</p><ol data-num="5" start="3"><li>d</li></ol>'));
      return ['word/document.xml', 'word/numbering.xml'].map((p) => parts.find((x) => x.path === p).data);
    });
    expect(new Set([...doc.matchAll(/<w:numId w:val="(\d+)"\/>/g)].map((m) => m[1])).size).toBe(1);
    expect(numbering).not.toContain('startOverride');
  });
});

describe('live: joining two paragraphs while someone types in the second (W6)', () => {
  const P1 = '<p data-bid="a">First paragraph.</p>';
  const P2 = '<p data-bid="b">Second paragraph text.</p>';
  const base = () => ({ head: '<div class="wd-doc">', blocks: [{ id: 'a', html: P1 }, { id: 'b', html: P2 }] });
  const ann = diffDoc(base(), { head: '<div class="wd-doc">', blocks: [{ id: 'a', html: '<p data-bid="a">First paragraph.Second paragraph text.</p>' }] });
  const ben = diffDoc(base(), { head: '<div class="wd-doc">', blocks: [{ id: 'a', html: P1 }, { id: 'b', html: '<p data-bid="b">Second paragraph text. Ben adds a whole sentence here slowly.</p>' }] });
  const JOINED = ['<p data-bid="a">First paragraph.Second paragraph text. Ben adds a whole sentence here slowly.</p>'];

  it('a delete says what the block was (so a block changed meanwhile is never lost)', () => {
    expect(ann).toContainEqual({ t: 'del', id: 'b', base: P2 });
    const big = `<p data-bid="b">${'x'.repeat(70000)}</p>`;
    expect(diffDoc({ head: '', blocks: [{ id: 'b', html: big }] }, { head: '', blocks: [] })).toEqual([{ t: 'del', id: 'b' }]);
  });
  it('the join reaches the room first: Ben’s typing goes into the joined paragraph, once', () => {
    const c = applyDocOps(applyDocOps(base(), ann), ben);
    expect(c.blocks.map((b) => b.html)).toEqual(JOINED);
  });
  it('Ben’s typing reaches the room first: the join keeps it, once', () => {
    const c = applyDocOps(applyDocOps(base(), ben), ann);
    expect(c.blocks.map((b) => b.html)).toEqual(JOINED);
  });
  it('a paragraph deleted outright while someone types in it comes back marked as a conflict (either order)', () => {
    const delOnly = diffDoc(base(), { head: '<div class="wd-doc">', blocks: [{ id: 'a', html: P1 }] });
    for (const c of [applyDocOps(applyDocOps(base(), delOnly), ben), applyDocOps(applyDocOps(base(), ben), delOnly)]) {
      expect(c.blocks.length).toBe(2);
      expect(c.blocks[1].html).toContain('Ben adds a whole sentence');
      expect(c.blocks[1].html).toMatch(/^<p class="doc-conflict" data-bid="b">/);
    }
  });
  it('without anyone else’s change, deletes and new paragraphs work as before', () => {
    expect(applyDocOps(base(), ann).blocks.map((b) => b.id)).toEqual(['a']);
    expect(applyDocOps(base(), [{ t: 'del', id: 'b' }]).blocks.map((b) => b.id)).toEqual(['a']); // older browsers: no base
    const c = applyDocOps(base(), [{ t: 'put', id: 'n', after: 'a', next: 'b', html: '<p data-bid="n">New</p>' }]);
    expect(c.blocks.map((b) => b.html)).toEqual([P1, '<p data-bid="n">New</p>', P2]);
  });
});

describe('mail merge: a CSV saved by Excel on Windows (W7)', () => {
  const rows = (bytes) => listFromGrid(parseCsv(decodeText(bytes))).rows;
  it('Windows-1252 (Excel’s "CSV (Comma delimited)", no BOM) keeps ñ, á and é', () => {
    const bytes = Buffer.from('Nombre,Apellido,Asunto\r\nJosé,Muñoz,Cotización\r\n', 'latin1');
    expect(rows(bytes)).toEqual([['José', 'Muñoz', 'Cotización']]);
    expect(decodeText(Buffer.from([0x93, 0x80, 0x94]))).toBe('“€”'); // Windows-1252, not Latin-1
  });
  it('UTF-8 with and without a BOM, and UTF-16 ("Unicode Text") with its BOM', () => {
    const text = 'Nombre\tApellido\nJosé\tMuñoz\n';
    expect(rows(Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from(text, 'utf8')]))).toEqual([['José', 'Muñoz']]);
    expect(rows(Buffer.from(text, 'utf8'))).toEqual([['José', 'Muñoz']]);
    expect(rows(Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(text, 'utf16le')]))).toEqual([['José', 'Muñoz']]);
    expect(decodeText(new ArrayBuffer(0))).toBe('');
  });
});

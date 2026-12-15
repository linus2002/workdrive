// Document editor, audit 5 (W1–W3): opening a Word file live never saves over it (dropping the import notes is no
// edit); headers and footers of a last section that is "Same as Previous" come from the section before, as in Word;
// undoing your own Enter after a co-editor typed in the paragraph never deletes or doubles text.
// The page changes run in headless Edge / Chrome (the real DocEditor bundled with esbuild, as
// tests/unit/batchC4-docs.test.js; skipped without a browser). The co-editing room is a stand-in in the page.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { noEdit } from '../../src/editor/docLive.js';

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
  // window.live(html): the editor on a live room holding `html` (as FilePreview seeds it). window.sent: every batch
  // of changes the editor sent; window.remote(fn): someone else changes the room (fn(content) edits it in place).
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import DocEditor from './src/editor/DocEditor.jsx';
    import * as RT from './src/editor/richText.js'; import * as L from './src/editor/docLive.js'; import * as C from './src/editor/docCollab.js';
    import { makeZip } from './src/utils/exporters.js';
    window.RT = RT; window.L = L; window.C = C; window.makeZip = makeZip;
    window.live = (html) => {
      if (window.__root) window.__root.unmount();
      window.sent = []; window.toasts = [];
      let room = L.htmlToDocContent(html);
      const listeners = new Set();
      const collab = {
        send: (ops) => { window.sent.push(ops); room = C.applyDocOps(JSON.parse(JSON.stringify(room)), ops); },
        view: () => JSON.parse(JSON.stringify(room)),
        setDerive() {}, setFlush() {}, sendCursor() {},
        onRemote: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
      };
      window.room = () => room;
      window.remote = (fn) => { const c = JSON.parse(JSON.stringify(room)); fn(c); room = c; listeners.forEach((f) => f()); };
      window.__root = createRoot(document.getElementById('root'));
      window.__root.render(React.createElement(DocEditor, { html: C.docHtml(room), name: 'Test.docx', author: 'Ann', collab, toast: (m) => window.toasts.push(String(m)) }));
    };`;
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

const live = async (html, setup = {}) => {
  await page.evaluate(({ html, setup }) => window.live(window.RT.joinDoc({ ...window.RT.DEFAULT_SETUP, ...setup }, html)), { html, setup });
  await page.waitForSelector('.wd-editable');
  await page.waitForTimeout(600);
};
/** The caret `at` characters into the text of the block with id `bid` (or the first block). */
const caretIn = (at, bid = null) => page.evaluate(({ at, bid }) => {
  const ed = document.querySelector('.wd-editable'); ed.focus();
  const el = bid ? ed.querySelector(`[data-bid="${bid}"]`) : ed.firstElementChild;
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = at;
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    if (left <= n.nodeValue.length) { const r = document.createRange(); r.setStart(n, left); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r); return; }
    left -= n.nodeValue.length;
  }
}, { at, bid });
const press = async (key) => { await page.keyboard.press(key); await page.waitForTimeout(500); };
const pageText = () => page.evaluate(() => [...document.querySelector('.wd-editable').children].map((p) => p.textContent));
const roomText = () => page.evaluate(() => window.room().blocks.map((b) => b.html.replace(/<[^>]*>/g, '')));

describe('opening a Word file live never saves over it (W1)', () => {
  const NOTES = ['Section breaks (the whole document uses the last section’s page setup)', 'Style names (text in the document’s own styles keeps their look as direct formatting)'];
  run('the import notes are shown, and dropping them (closing the notice) sends nothing', async () => {
    await live('<h1>Agreement</h1><p>The parties agree.</p><div class="page-break"></div><p>Annex</p>', { importNotes: NOTES });
    expect(await page.evaluate(() => !!document.querySelector('.wd-import-notes'))).toBe(true);
    await press('Escape');
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.sent)).toEqual([]);
    expect(await page.evaluate(() => window.room().head)).toContain('data-import-notes');
  });
  run('the first real edit sends it, with the notes dropped from the page setup', async () => {
    await caretIn(3, await page.evaluate(() => document.querySelector('.wd-editable p').getAttribute('data-bid')));
    await page.keyboard.type('Z');
    await page.waitForTimeout(1500);
    const sent = await page.evaluate(() => window.sent.flat());
    expect(sent.some((op) => op.t === 'put' && op.html.includes('TheZ'))).toBe(true);
    expect(await page.evaluate(() => window.room().head)).not.toContain('data-import-notes');
  });
  it('which changes are no edit', () => {
    const head = '<div class="wd-doc" data-size="letter">';
    expect(noEdit({ t: 'head', v: head, base: '<div class="wd-doc" data-size="letter" data-import-notes="[&quot;x&quot;]">' })).toBe(true);
    expect(noEdit({ t: 'head', v: '<div class="wd-doc" data-size="a4">', base: '<div class="wd-doc" data-size="letter" data-import-notes="[&quot;x&quot;]">' })).toBe(false);
    expect(noEdit({ t: 'put', id: 'a', html: '<p data-bid="a">x</p>', base: '<p data-bid="a">x</p>' })).toBe(true);
    expect(noEdit({ t: 'put', id: 'a', html: '<p data-bid="a">y</p>', base: '<p data-bid="a">x</p>' })).toBe(false);
    expect(noEdit({ t: 'put', id: 'a', html: '<p data-bid="a">x</p>' })).toBe(false); // a new paragraph
    expect(noEdit({ t: 'del', id: 'a' })).toBe(false);
  });
});

describe('Word import: headers and footers of a "Same as Previous" section (W2)', () => {
  /**
   * A Word file made by the editor (header and footer in its one section), rebuilt with that section ending at the
   * first paragraph, then the sections in `more` (sectPr XML; {H} / {F}: section 1's header / footer reference), the
   * last being the body's. `annex`: a second header part, as r:id rIdH9.
   */
  const importSections = (more, annex = null) => page.evaluate(async ({ more, annex }) => {
    const { RT } = window;
    const parts = RT.docxParts(RT.joinDoc({ ...RT.DEFAULT_SETUP, header: 'ACME Corp — Confidential', footer: 'Page {PAGE} of {NUMPAGES}' }, '<p>One</p><p>Two</p>'));
    const d = parts.find((x) => x.path === 'word/document.xml');
    const first = /<w:sectPr>[\s\S]*<\/w:sectPr>/.exec(d.data)[0];
    const H = /<w:headerReference[^>]*>/.exec(first)[0];
    const F = /<w:footerReference[^>]*>/.exec(first)[0];
    const fill = (x) => x.replace('{H}', H).replace('{F}', F);
    const mids = more.slice(0, -1).map((x) => `<w:p><w:pPr>${fill(x)}</w:pPr></w:p>`).join('');
    const i = d.data.indexOf('</w:p>') + 6;
    d.data = `${d.data.slice(0, i)}<w:p><w:pPr>${first}</w:pPr></w:p>${mids}${d.data.slice(i).replace(first, fill(more[more.length - 1]))}`;
    if (annex) {
      const hdr = parts.find((x) => x.path === 'word/header1.xml');
      parts.push({ path: 'word/header9.xml', data: hdr.data.replace('ACME Corp — Confidential', annex) });
      const rels = parts.find((x) => x.path === 'word/_rels/document.xml.rels');
      rels.data = rels.data.replace('</Relationships>', '<Relationship Id="rIdH9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header9.xml"/></Relationships>');
    }
    return RT.splitDoc(await RT.docxToHtml(new Blob([window.makeZip(parts)]))).setup;
  }, { more, annex });
  const LANDSCAPE = '<w:pgSz w:w="15840" w:h="12240" w:orient="landscape"/>';

  run('a last section with no header or footer of its own shows section 1’s', async () => {
    const s = await importSections([`<w:sectPr>${LANDSCAPE}</w:sectPr>`]);
    expect(s.header).toBe('ACME Corp — Confidential');
    expect(s.footer).toBe('Page {PAGE} of {NUMPAGES}');
    expect(s.orient).toBe('landscape');
    expect(s.importNotes.some((n) => /different sections/.test(n))).toBe(false);
  });
  run('inherited through several sections, header and footer each on their own', async () => {
    const s = await importSections([`<w:sectPr>{F}${LANDSCAPE}</w:sectPr>`, `<w:sectPr>${LANDSCAPE}</w:sectPr>`]);
    expect(s.header).toBe('ACME Corp — Confidential');
    expect(s.footer).toBe('Page {PAGE} of {NUMPAGES}');
  });
  run('sections showing different headers: the last one’s is used, and the import notes say so', async () => {
    const s = await importSections(['<w:sectPr><w:headerReference w:type="default" r:id="rIdH9"/></w:sectPr>', `<w:sectPr>${LANDSCAPE}</w:sectPr>`], 'Annex header');
    expect(s.header).toBe('Annex header');
    expect(s.footer).toBe('Page {PAGE} of {NUMPAGES}');
    expect(s.importNotes).toContain('Different headers in different sections (the last section’s is used)');
    expect(s.importNotes.some((n) => /^Different footers/.test(n))).toBe(false);
  });
});

describe('live: undoing your own Enter after someone typed in the paragraph (W3)', () => {
  const PARA = 'The very quick brown fox jumps over the lazy dog. Indeed.';
  const enterThenRemote = async (inFirstHalf) => {
    await live(`<p>${PARA}</p>`);
    await caretIn(10); // "The very q|uick…"
    await press('Enter');
    await page.waitForTimeout(800);
    const blocks = await page.evaluate(() => window.room().blocks.map((b) => ({ id: b.id, text: b.html.replace(/<[^>]*>/g, '') })));
    expect(blocks.map((b) => b.text)).toEqual(['The very q', 'uick brown fox jumps over the lazy dog. Indeed.']);
    // Ben types "XYZ" in one half (in the room, as his change arrives).
    await page.evaluate(({ id, at }) => window.remote((c) => {
      const b = c.blocks.find((x) => x.id === id);
      b.html = b.html.replace(at, `${at}XYZ`);
    }), inFirstHalf ? { id: blocks[0].id, at: 'very' } : { id: blocks[1].id, at: 'brown' });
    await page.waitForTimeout(500);
    await page.evaluate(() => { window.sent = []; window.toasts = []; });
    await page.evaluate(() => document.querySelector('.wd-editable').focus());
    await press('Control+z');
    await page.waitForTimeout(500);
  };
  run('Ben typed in the second half: nothing is undone, nothing deleted, and Ann is told', async () => {
    await enterThenRemote(false);
    const want = ['The very q', 'uick brownXYZ fox jumps over the lazy dog. Indeed.'];
    expect(await pageText()).toEqual(want);
    expect(await roomText()).toEqual(want);
    expect(await page.evaluate(() => window.sent.flat().filter((op) => op.t === 'del' || op.t === 'put'))).toEqual([]);
    expect(await page.evaluate(() => window.toasts)).toContain('Part of this couldn’t be undone: someone else has changed that paragraph since.');
  });
  run('Ben typed in the first half: the text is not doubled', async () => {
    await enterThenRemote(true);
    const want = ['The veryXYZ q', 'uick brown fox jumps over the lazy dog. Indeed.'];
    expect(await pageText()).toEqual(want);
    expect(await roomText()).toEqual(want);
  });
  run('with no one else’s change in between, the Enter is undone as before', async () => {
    await live(`<p>${PARA}</p>`);
    await caretIn(10);
    await press('Enter');
    await page.waitForTimeout(800);
    await press('Control+z');
    await page.waitForTimeout(500);
    expect(await pageText()).toEqual([PARA]);
    expect(await roomText()).toEqual([PARA]);
  });
});

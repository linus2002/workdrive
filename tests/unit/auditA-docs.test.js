// Document editor: links and footnote references through the real clipboard, and input methods (IME) under Restrict
// Editing and Track Changes. The real DocEditor is bundled with esbuild and mounted in headless Edge / Chrome at a
// https address (the clipboard needs one, and browsers copy in-page links as whole addresses there); Ctrl+X / C / V
// go through the browser's clipboard and compositions through the DevTools protocol (Input.imeSetComposition).
// Skipped without a browser, as tests/unit/doc-batch2.test.js.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { localLinks, textChange, clipboardHtml } from '../../src/editor/docEdit.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

describe('clipboard HTML', () => {
  it('loses the browser\'s paragraph-boundary line breaks, Word\'s conditional comments and the page around the fragment', () => {
    expect(clipboardHtml('<html><body><!--StartFragment--><sup class="fn-ref"><a href="#f1"><br class="Apple-interchange-newline">1</a></sup><br class=Apple-interchange-newline><!--EndFragment--></body></html>'))
      .toBe('<sup class="fn-ref"><a href="#f1">1</a></sup>');
    expect(clipboardHtml('a<!--[if gte mso 9]><xml></xml><![endif]-->b<br>c')).toBe('ab<br>c');
  });
});

describe('pasted links into this document become "#id" again', () => {
  const here = new URL('https://wd.test/files/doc1');
  it('a link to this page with a # part', () => {
    expect(localLinks('<a href="https://wd.test/files/doc1#f1">1</a>', here)).toBe('<a href="#f1">1</a>');
    expect(localLinks("<a style=\"x\" href='https://wd.test/files/doc1#_Toc12'>Intro</a>", here)).toBe('<a style="x" href="#_Toc12">Intro</a>');
  });
  it('another page of this site only when the # part names something in the document', () => {
    const has = (id) => id === 'sec2';
    expect(localLinks('<a href="https://wd.test/share/abc#sec2">x</a>', here, has)).toBe('<a href="#sec2">x</a>');
    expect(localLinks('<a href="https://wd.test/share/abc#other">x</a>', here, has)).toBe('<a href="https://wd.test/share/abc#other">x</a>');
  });
  it('other websites, plain links and local links stay as they are', () => {
    const has = () => true;
    for (const h of ['<a href="https://example.com/files/doc1#f1">x</a>', '<a href="https://wd.test/files/doc1">x</a>', '<a href="#f1">x</a>', '<a href="mailto:a@b.c">x</a>']) {
      expect(localLinks(h, here, has)).toBe(h);
    }
  });
});

describe('what an input method changed', () => {
  it('the shortest middle part', () => {
    expect(textChange('Say hel', 'Say hello')).toEqual({ at: 7, gone: 0, added: 'lo' });
    expect(textChange('A cat sat', 'A dog sat')).toEqual({ at: 2, gone: 3, added: 'dog' });
    expect(textChange('abc', 'abc')).toEqual({ at: 3, gone: 0, added: '' });
    expect(textChange('Say ', 'Say\u00a0hi')).toEqual({ at: 4, gone: 0, added: 'hi' }); // a space typed over as a no-break space
  });
});

let browser = null;
let ctx = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import DocEditor from './src/editor/DocEditor.jsx';
    import * as RT from './src/editor/richText.js'; import * as R from './src/editor/docReview.js'; window.RT = RT; window.R = R;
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
  ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://wd.test' });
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
/** Select in the n-th paragraph of the page: from character a to b of its first text node (b omitted: a caret). */
const select = (n, a, b = a, node = 0) => page.evaluate(({ n, a, b, node }) => {
  const ed = document.querySelector('.wd-editable'); ed.focus();
  const p = ed.querySelectorAll(':scope > p')[n];
  const r = document.createRange();
  const t = p.childNodes[node];
  r.setStart(t, a); r.setEnd(b === -1 ? p.childNodes[2] : t, b === -1 ? 2 : b);
  getSelection().removeAllRanges(); getSelection().addRange(r);
}, { n, a, b, node });
const compose = async (steps, replace) => {
  const cdp = await ctx.newCDPSession(page);
  for (const [i, s] of steps.entries()) {
    // eslint-disable-next-line no-await-in-loop
    await cdp.send('Input.imeSetComposition', { text: s, selectionStart: s.length, selectionEnd: s.length, ...(i === 0 && replace ? { replacementStart: replace[0], replacementEnd: replace[1] } : {}) });
  }
  await cdp.send('Input.insertText', { text: steps[steps.length - 1] });
  await cdp.detach();
  await page.waitForTimeout(500);
};

const NOTE = '<p>One<sup class="fn-ref" id="f1r" contenteditable="false"><a href="#f1">1</a></sup> two.</p><p>Second para.</p>'
  + '<div class="doc-notes fn-notes"><p class="fn-note" id="f1"><a class="fn-back" href="#f1r">1</a> First note text.</p></div>';

describe('footnote references and in-page links through the clipboard', () => {
  run('cut and pasted elsewhere, a reference keeps its note text and stays a footnote (not a web link)', async () => {
    await mount(NOTE);
    await select(0, 1, -1); // "ne¹ t"
    await page.keyboard.press('Control+x');
    await page.waitForTimeout(600);
    expect(await body()).not.toContain('First note text');
    await select(1, 6); // "Second| para."
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(1000);
    const html = await body();
    expect(html).toContain('<sup class="fn-ref" id="f1r" contenteditable="false"><a href="#f1">1</a></sup>');
    expect(html).toContain('<p class="fn-note" id="f1"><a class="fn-back" href="#f1r">1</a> First note text.</p>');
    expect(html).not.toMatch(/target="_blank"|https:\/\/wd\.test/);
    expect((await page.evaluate(() => window.changes.at(-1))) || '').toContain('First note text.');
  });
  run('the reference alone, cut and pasted at the end of another paragraph, goes in that paragraph (no line breaks)', async () => {
    // As in the app: the reference is put in with Ctrl+Alt+F at the end of a paragraph and selected on its own; the
    // browser then adds <br class="Apple-interchange-newline"> to the clipboard HTML, and its computed styles.
    await mount('<p>Alpha here</p><p>Beta here</p>');
    await select(0, 10);
    await page.keyboard.press('Control+Alt+KeyF');
    await page.waitForTimeout(500);
    await page.keyboard.type('First note text.');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      const ed = document.querySelector('.wd-editable');
      const r = document.createRange(); r.selectNode(ed.querySelector('sup.fn-ref'));
      getSelection().removeAllRanges(); getSelection().addRange(r);
    });
    const seen = page.evaluate(() => new Promise((res) => { document.addEventListener('paste', (e) => res(e.clipboardData.getData('text/html')), { once: true, capture: true }); }));
    await page.keyboard.press('Control+x');
    await page.waitForTimeout(600);
    expect(await body()).not.toContain('<sup');
    await select(1, 9); // end of "Beta here"
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(1000);
    expect(await seen).toContain('Apple-interchange-newline'); // the case being tested: the browser's own markers
    const html = await body();
    expect(html).toMatch(/^<p>Alpha here<\/p><p>Beta here<sup class="fn-ref" id="(fn\w+)r" contenteditable="false"><a href="#\1">1<\/a><\/sup><\/p><div class="doc-notes fn-notes"><p class="fn-note" id="\1"><a class="fn-back" href="#\1r">1<\/a> First note text\.<\/p><\/div>$/);
    expect(html).not.toContain('<br');
    // The copied computed styles (font, colours, background) aren't kept on it.
    expect(await page.evaluate(() => document.querySelector('.wd-editable sup.fn-ref').outerHTML)).not.toContain('style=');
  });
  run('copied and pasted (at the end of a paragraph), a reference gets a note of its own with the same text', async () => {
    await mount(NOTE);
    await select(0, 1, -1);
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(300);
    await select(1, 12); // end of "Second para."
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(1000);
    const html = await body();
    const second = html.split('</p>')[1];
    expect(second).toMatch(/^<p>Second para\..*<sup class="fn-ref" id="(fn\w+)r" contenteditable="false"><a href="#\1">2<\/a><\/sup>/);
    expect(html.match(/First note text\./g)).toHaveLength(2);
    expect(html).not.toMatch(/target="_blank"|https:\/\/wd\.test|id="ttps/);
  });
  run('a cross-reference / contents link copied within the document still points into it', async () => {
    await mount('<h1 id="sec1">Intro</h1><p>See <a href="#sec1">Intro</a> now.</p><p>Here: </p>');
    await select(0, 0, 4, 0); // "See "
    await page.evaluate(() => { const p = document.querySelectorAll('.wd-editable > p')[0]; const r = getSelection().getRangeAt(0); r.setEnd(p.lastChild, 4); });
    await page.keyboard.press('Control+c');
    await page.waitForTimeout(300);
    await select(1, 6);
    await page.keyboard.press('Control+v');
    await page.waitForTimeout(1000);
    const pasted = (await body()).split('</p>')[1];
    expect(pasted).toContain('href="#sec1"');
    expect(pasted).not.toMatch(/target=|wd\.test/);
  });
});

describe('input methods under Restrict Editing', () => {
  for (const mode of ['readonly', 'comments']) {
    run(`${mode}: composed text is taken back and nothing is reported`, async () => {
      await mount('<p>Hello world</p>', { protect: { mode, hash: null } });
      await select(0, 11);
      await compose(['x', 'xy', 'xyz']);
      expect(await body()).toBe('<p>Hello world</p>');
      expect(await page.evaluate(() => window.changes.length)).toBe(0);
      expect(await page.evaluate(() => { const s = getSelection(); return [s.anchorNode?.nodeValue, s.anchorOffset]; })).toEqual(['Hello world', 11]); // the caret where it was
      expect(await page.evaluate(() => window.toasts.join(' '))).toMatch(/protected/);
    });
  }
  run('not protected: composing types as usual', async () => {
    await mount('<p>Hello world</p>');
    await select(0, 11);
    await compose(['x', 'xyz']);
    expect(await body()).toBe('<p>Hello worldxyz</p>');
  });
});

describe('input methods with Track Changes', () => {
  const tracked = { track: true, protect: { mode: 'tracked', hash: null } };
  const accept = () => page.evaluate(() => { const ed = document.querySelector('.wd-editable'); window.R.revisionsIn(ed).forEach((x) => window.R.settle(x, true)); return ed.textContent; });
  run('a word composed again from a collapsed caret: only the new letters are an insertion', async () => {
    await mount('<p>Say hel</p>', tracked);
    await select(0, 7);
    await compose(['hello'], [4, 7]);
    expect(await body()).toBe('<p>Say hel<ins class="rev-ins" data-author="Ann">lo</ins></p>');
    expect(await accept()).toBe('Say hello');
  });
  run('a selection replaced by composing: deletion and insertion side by side; Accept All keeps the new word', async () => {
    await mount('<p>A cat sat</p>', tracked);
    await select(0, 2, 5);
    await compose(['d', 'do', 'dog']);
    expect(await body()).toBe('<p>A <del class="rev-del" data-author="Ann">cat</del><ins class="rev-ins" data-author="Ann">dog</ins> sat</p>');
    expect(await accept()).toBe('A dog sat');
  });
  run('a new word composed at the caret is one insertion, and reported', async () => {
    await mount('<p>Hi </p>', tracked);
    await select(0, 3);
    await compose(['n', 'ni', 'nihao']);
    expect(await body()).toMatch(/^<p>Hi(&nbsp;| )<ins class="rev-ins" data-author="Ann">nihao<\/ins><\/p>$/);
    expect((await page.evaluate(() => window.changes.at(-1))) || '').toContain('nihao');
  });
});

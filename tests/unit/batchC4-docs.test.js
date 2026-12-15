// Document editor, audit 4 (W7–W18, the low ones): tracked Backspace over footnote marks, citations and merge fields;
// no zoom buttons over a live editor; a warning before labels or envelopes replace the document; Word's own _Toc/_Ref
// bookmarks; the document's language in Word files, preview and print; Spelling & Grammar outside English; mail-merge
// .eml headers; editor data kept per user id and cleared at sign-out; the font boxes after a Design change; colour
// names for swatches; the link scheme check.
// The page changes run in headless Edge / Chrome (the real DocEditor bundled with esbuild, as
// tests/unit/batchA4-docs.test.js; skipped without a browser).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { headerLine, encodeHeader } from '../../src/editor/mail.js';
import { themeColorName, standardColorName } from '../../src/editor/ribbon.jsx';
import { userKey } from '../../src/editor/userData.js';
import { setLanguage } from '../../src/i18n/core.js';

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
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import DocEditor, { RichDocView } from './src/editor/DocEditor.jsx';
    import * as RT from './src/editor/richText.js'; import * as R from './src/editor/docReview.js'; import { makeZip } from './src/utils/exporters.js';
    import { clearEditorData } from './src/editor/userData.js';
    window.RT = RT; window.R = R; window.makeZip = makeZip; window.clearEditorData = clearEditorData;
    window.mount = (html, props = {}) => { if (window.__root) window.__root.unmount(); window.changes = []; window.toasts = [];
      window.__root = createRoot(document.getElementById('root'));
      window.__root.render(React.createElement(DocEditor, { html, name: 'Test.docx', author: 'Ann', onChange: (h) => window.changes.push(h), toast: (m) => window.toasts.push(String(m)), ...props })); };
    window.view = (html) => { if (window.__root) window.__root.unmount(); window.__root = createRoot(document.getElementById('root'));
      window.__root.render(React.createElement(RichDocView, { html })); };`;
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

const mount = async (html, review = {}, props = {}) => {
  await page.evaluate(({ html, review, props }) => {
    const { DEFAULT_SETUP } = window.RT;
    window.mount(window.RT.joinDoc({ ...DEFAULT_SETUP, review: { ...DEFAULT_SETUP.review, ...review } }, html), props);
  }, { html, review, props });
  await page.waitForSelector('.wd-editable');
  await page.waitForTimeout(400);
  await page.evaluate(() => { window.changes = []; window.toasts = []; });
};
/** The caret in the element matching `sel`, `at` characters into its text node number `node`. */
const caret = (sel, at, node = 0) => page.evaluate(({ sel, at, node }) => {
  const ed = document.querySelector('.wd-editable'); ed.focus();
  const el = ed.querySelector(sel);
  const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const texts = []; for (let n = w.nextNode(); n; n = w.nextNode()) texts.push(n);
  const r = document.createRange(); r.setStart(texts[node], at); r.collapse(true);
  getSelection().removeAllRanges(); getSelection().addRange(r);
}, { sel, at, node });
const press = async (key) => { await page.keyboard.press(key); await page.waitForTimeout(500); };
/** Click (in the page's DOM) the first element matching `sel` whose text starts with `text`. */
const clickText = async (sel, text) => {
  const ok = await page.evaluate(({ sel, text }) => {
    const el = [...document.querySelectorAll(sel)].find((e) => e.textContent.trim().startsWith(text));
    if (el) el.click();
    return !!el;
  }, { sel, text });
  if (!ok) throw new Error(`nothing to click: ${sel} "${text}"`);
  await page.waitForTimeout(250);
};
const tab = async (k) => { await page.click(`#wd-tab-${k}`); await page.waitForTimeout(150); };

describe('Track Changes: Backspace and Delete over a fixed piece (W7)', () => {
  const FN = '<p id="p1">Body<sup class="fn-ref" id="fn1r" contenteditable="false"><a href="#fn1">1</a></sup> text.</p>'
    + '<div class="doc-notes fn-notes"><p class="fn-note" id="fn1"><a class="fn-back" href="#fn1r">1</a> A note.</p></div>';
  run('Backspace after a footnote mark marks the mark deleted (it stays, struck through)', async () => {
    await mount(FN, { track: true });
    await caret('#p1', 0, 2); // "|text."
    await press('Backspace');
    const r = await page.evaluate(() => {
      const sup = document.querySelector('.wd-editable sup.fn-ref');
      return { sup: !!sup, inDel: !!sup?.parentElement.closest('del.rev-del'), author: sup?.parentElement.closest('del.rev-del')?.dataset.author, note: !!document.querySelector('.wd-editable #fn1') };
    });
    expect(r).toEqual({ sup: true, inDel: true, author: 'Ann', note: true });
  });
  run('Delete before a citation and before a merge field marks them deleted', async () => {
    await mount('<p id="p1">See <span class="doc-cite" data-src="s1" contenteditable="false">(Lee, 2020)</span> and <span class="doc-mf" data-mf="City" contenteditable="false">«City»</span> here.</p>', { track: true });
    await caret('#p1', 4, 0); // "See |"
    await press('Delete');
    await caret('#p1', 5, 2); // " and |" (the text after the citation)
    await press('Delete');
    const r = await page.evaluate(() => [...document.querySelectorAll('.wd-editable .doc-cite, .wd-editable .doc-mf')].map((n) => !!n.parentElement.closest('del.rev-del')));
    expect(r).toEqual([true, true]);
  });
  run('a range ending inside the piece takes it whole; in my own insertion it really goes', async () => {
    const r = await page.evaluate(() => {
      const root = document.createElement('div');
      root.innerHTML = '<p>A<ins class="rev-ins" data-author="Ann">x<span class="doc-cite" contenteditable="false">(Lee)</span></ins>B<span class="doc-mf" contenteditable="false">«City»</span>C</p>';
      document.body.append(root);
      const cite = root.querySelector('.doc-cite').firstChild;
      const r1 = document.createRange(); r1.setStart(cite, 1); r1.setEnd(cite, 3);
      window.R.trackDelete(r1, 'Ann', root);
      const mf = root.querySelector('.doc-mf').firstChild;
      const r2 = document.createRange(); r2.setStart(mf, 0); r2.setEnd(mf, 6);
      window.R.trackDelete(r2, 'Ann', root);
      const html = root.innerHTML.replace(/ data-at="\d+"/g, '');
      root.remove();
      return html;
    });
    expect(r).toBe('<p>A<ins class="rev-ins" data-author="Ann">x</ins>B<del class="rev-del" data-author="Ann"><span class="doc-mf" contenteditable="false">«City»</span></del>C</p>');
  });
});

describe('zoom buttons over an editor (W8)', () => {
  it('the preview bar’s zoom is not offered while any editor (live or not) is open', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/components/preview/FilePreview.jsx'), 'utf8');
    expect(src).toMatch(/const zoomable = \[[^\]]*\]\.includes\(cat\) && !inEditor && !pdfInline;/);
  });
});

describe('Start Mail Merge → Labels / Envelopes asks before replacing the document (W9)', () => {
  const startLabels = async () => {
    await tab('mailings');
    await page.click('[data-menu="mmstart"] .wd-drop-btn');
    await clickText('[data-menu="mmstart"] .wd-pop .wd-menu-item', 'Labels…');
    await clickText('.wd-dialog button', 'OK');
  };
  run('a document with text: a confirmation, and Cancel keeps it as it was', async () => {
    await mount('<p id="p1">Dear customer, a ten-page letter.</p>');
    await caret('#p1', 0);
    await startLabels();
    expect(await page.getAttribute('.wd-dialog', 'aria-label')).toBe('Replace this document’s contents?');
    await clickText('.wd-dialog button', 'Cancel');
    expect(await page.evaluate(() => ({ text: document.querySelector('.wd-editable').textContent, sheet: !!document.querySelector('.wd-editable table.label-sheet') })))
      .toEqual({ text: 'Dear customer, a ten-page letter.', sheet: false });
  });
  run('Replace makes the label sheet', async () => {
    await mount('<p id="p1">Dear customer.</p>');
    await caret('#p1', 0);
    await startLabels();
    await clickText('.wd-dialog button', 'Replace');
    expect(await page.evaluate(() => !!document.querySelector('.wd-editable table.label-sheet'))).toBe(true);
  });
  run('an empty document: no question', async () => {
    await mount('<p><br></p>');
    await caret('p', 0).catch(() => {});
    await page.evaluate(() => { const ed = document.querySelector('.wd-editable'); ed.focus(); const r = document.createRange(); r.setStart(ed.querySelector('p'), 0); getSelection().removeAllRanges(); getSelection().addRange(r); });
    await startLabels();
    expect(await page.evaluate(() => !!document.querySelector('.wd-editable table.label-sheet'))).toBe(true);
  });
});

describe('Word import: links to Word’s own bookmarks (W10)', () => {
  run('_Toc / _Ref bookmarks and the links to them are kept (as w_Toc… / w_Ref…); _GoBack is not a bookmark', async () => {
    const body = await page.evaluate(async () => {
      const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>'
        + '<w:p><w:hyperlink w:anchor="_Toc123"><w:r><w:t>Go to intro</w:t></w:r></w:hyperlink></w:p>'
        + '<w:p><w:bookmarkStart w:id="0" w:name="_Toc123"/><w:r><w:t>Intro</w:t></w:r><w:bookmarkEnd w:id="0"/></w:p>'
        + '<w:p><w:bookmarkStart w:id="1" w:name="_GoBack"/><w:r><w:t>See </w:t></w:r><w:hyperlink w:anchor="_Ref9"><w:r><w:t>clause 2</w:t></w:r></w:hyperlink><w:bookmarkStart w:id="2" w:name="_Ref9"/><w:bookmarkEnd w:id="2"/></w:p>'
        + '<w:sectPr/></w:body></w:document>';
      const parts = window.RT.docxParts('<p>x</p>').filter((x) => x.path !== 'word/document.xml');
      parts.push({ path: 'word/document.xml', data: doc });
      return window.RT.splitDoc(await window.RT.docxToHtml(new Blob([window.makeZip(parts)]))).body;
    });
    expect(body).toContain('<a href="#w_Toc123">Go to intro</a>');
    expect(body).toContain('id="w_Toc123"');
    expect(body).toContain('<a href="#w_Ref9">clause 2</a>');
    expect(body).toContain('id="w_Ref9"');
    expect(body).not.toContain('GoBack');
    const clean = await page.evaluate((b) => window.RT.sanitizeHtml(b), body);
    expect(clean).toContain('href="#w_Toc123"');
    expect(clean).toContain('id="w_Toc123"');
  });
});

describe('the document’s language (W11)', () => {
  const ES = () => window.RT.joinDoc({ ...window.RT.DEFAULT_SETUP, review: { ...window.RT.DEFAULT_SETUP.review, lang: 'es-ES' } }, '<p>Hola mundo</p>');
  run('Word export writes it, import reads it back', async () => {
    const r = await page.evaluate(async (src) => {
      const html = (0, eval)(`(${src})`)();
      const parts = window.RT.docxParts(html);
      const styles = parts.find((x) => x.path === 'word/styles.xml').data;
      const back = await window.RT.docxToHtml(new Blob([window.makeZip(parts)]));
      const en = await window.RT.docxToHtml(new Blob([window.makeZip(window.RT.docxParts('<p>x</p>'))]));
      return { lang: (styles.match(/<w:lang w:val="([^"]+)"/) || [])[1], back: window.RT.splitDoc(back).setup.review.lang, en: window.RT.splitDoc(en).setup.review.lang };
    }, ES.toString());
    expect(r).toEqual({ lang: 'es-ES', back: 'es-ES', en: 'en-US' });
  });
  run('the read-only preview has the document’s lang', async () => {
    await page.evaluate((src) => window.view((0, eval)(`(${src})`)()), ES.toString());
    await page.waitForSelector('.wd-canvas.readonly .wd-body');
    expect(await page.getAttribute('.wd-canvas.readonly .wd-body', 'lang')).toBe('es-ES');
  });
  it('print writes the document’s lang, not "en"', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/editor/richText.js'), 'utf8');
    expect(src).not.toMatch(/lang="en"/);
    expect(src).toContain('lang="${esc(setup.review.lang)}"');
  });
});

describe('Spelling & Grammar in another language (W12)', () => {
  run('a Spanish document: F7 says it checks English only and flags nothing', async () => {
    await mount('<p id="p1">El niño va a ir a la escuela mañana.</p>', { lang: 'es-ES' });
    await caret('#p1', 0);
    await press('F7');
    const r = await page.evaluate(() => ({ toasts: window.toasts, pane: !!document.querySelector('.wd-proof-kind') }));
    expect(r.pane).toBe(false);
    expect(r.toasts.join(' ')).toMatch(/English text only.*Spanish \(Spain\)/);
  });
  run('an English document is still checked', async () => {
    await mount('<p id="p1">This is teh text.</p>');
    await caret('#p1', 0);
    await press('F7');
    await page.waitForSelector('.wd-proof-kind', { timeout: 10000 });
    expect(await page.textContent('.wd-proof-ctx mark')).toBe('teh');
  });
});

describe('mail-merge .eml headers (W13)', () => {
  it('a line break in a recipient’s data can’t add a header', () => {
    expect(headerLine('ann@x.com\r\nBcc: someone@else.com')).toBe('ann@x.com Bcc: someone@else.com');
    expect(headerLine('a\nb\rc')).toBe('a b c');
    expect(encodeHeader('Hi\r\nBcc: x@y.z')).toBe('Hi Bcc: x@y.z');
  });
  it('a plain subject stays as it is; any other is RFC 2047 encoded, in short words, characters never split', () => {
    expect(encodeHeader('Quarterly report')).toBe('Quarterly report');
    const enc = encodeHeader('Cotización');
    expect(enc).toMatch(/^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/);
    const decode = (h) => h.split('\r\n ').map((w) => Buffer.from(w.slice(10, -2), 'base64').toString('utf8')).join('');
    expect(decode(enc)).toBe('Cotización');
    const long = 'Señora Muñoz, su cotización número 12345 está lista — ¡gracias por su confianza! ✓';
    const e2 = encodeHeader(long);
    expect(e2.split('\r\n ').every((w) => w.length <= 75 && /^=\?UTF-8\?B\?[A-Za-z0-9+/=]+\?=$/.test(w))).toBe(true);
    expect(decode(e2)).toBe(long);
  });
});

describe('Quick Parts, the dictionary and the default design: per user id, cleared at sign-out (W14)', () => {
  it('keys are by user id', () => {
    expect(userKey('quickparts', 'u7')).toBe('wd-quickparts:u7');
    expect(userKey('dict', 'u7')).toBe('wd-dict:u7');
  });
  run('the custom dictionary is read under the user id, not the display name', async () => {
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('wd-dict:Ann', JSON.stringify(['zorblax'])); });
    await mount('<p id="p1">The zorblax works.</p>', {}, { userId: 'u1' });
    await caret('#p1', 0);
    await press('F7');
    await page.waitForSelector('.wd-proof-kind', { timeout: 10000 });
    expect(await page.textContent('.wd-proof-ctx mark')).toBe('zorblax'); // another "Ann"'s word list isn't used
    await page.evaluate(() => localStorage.setItem('wd-dict:u1', JSON.stringify(['zorblax'])));
    await mount('<p id="p1">The zorblax works.</p>', {}, { userId: 'u1' });
    await caret('#p1', 0);
    await press('F7');
    await page.waitForSelector('.wd-proof-done', { timeout: 10000 });
  });
  run('the default design is per user id', async () => {
    await page.evaluate(() => { localStorage.clear(); localStorage.setItem('wd-design-default:u2', JSON.stringify({ fonts: 'georgia' })); });
    await mount('<p><br></p>', {}, { userId: 'u1' });
    expect(await page.evaluate(() => document.querySelector('.wd-editable').className)).not.toMatch(/georgia/);
    const style = async () => page.evaluate(() => getComputedStyle(document.querySelector('.wd-editable')).fontFamily);
    const other = await style();
    await mount('<p><br></p>', {}, { userId: 'u2' });
    expect(await style()).not.toBe(other);
    expect(await style()).toMatch(/Georgia/);
  });
  run('sign-out clears them all (and the older keys under display names)', async () => {
    const left = await page.evaluate(() => {
      localStorage.clear();
      ['wd-quickparts:u1', 'wd-quickparts:Ann', 'wd-dict:u1', 'wd-dict', 'wd-design-default', 'wd-design-default:u1', 'workdrive-other'].forEach((k) => localStorage.setItem(k, '[]'));
      window.clearEditorData();
      return Object.keys(localStorage);
    });
    expect(left).toEqual(['workdrive-other']);
  });
  it('the store clears them when someone is signed out here', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/store/DriveStore.jsx'), 'utf8');
    const endLocal = src.slice(src.indexOf('const endLocal = useCallback'), src.indexOf('setState(blankState());', src.indexOf('const endLocal = useCallback')));
    expect(endLocal).toContain('clearEditorData()');
  });
});

describe('the font boxes follow a Design → Fonts change (W16)', () => {
  run('Georgia: Home → Font shows Georgia without moving the cursor', async () => {
    await mount('<p id="p1">Some text</p>');
    await caret('#p1', 2);
    await page.waitForTimeout(300);
    const before = await page.inputValue('.wd-combo-input[aria-label="Font"]').catch(() => null);
    await tab('design');
    await page.click('[data-menu="fonts"] .wd-drop-btn');
    await clickText('[data-menu="fonts"] .wd-pop .wd-font-item', 'AaGeorgia');
    await page.waitForTimeout(400);
    await tab('home');
    const after = await page.inputValue('.wd-combo-input[aria-label="Font"]');
    expect(before).not.toMatch(/Georgia/);
    expect(after).toMatch(/^Georgia/);
  });
});

describe('colour swatches have names (W17)', () => {
  it('standard and theme colours, with shades, as Office names them', () => {
    expect(standardColorName(0)).toBe('Dark red');
    expect(standardColorName(9)).toBe('Purple');
    expect(themeColorName(0, 4)).toBe('Blue, Accent 1');
    expect(themeColorName(3, 4)).toBe('Blue, Accent 1, Lighter 40%');
    expect(themeColorName(5, 4)).toBe('Blue, Accent 1, Darker 50%');
    expect(themeColorName(1, 0)).toBe('White, Background 1, Darker 5%');
    expect(themeColorName(1, 1)).toBe('Black, Text 1, Lighter 50%');
  });
  it('translated', async () => {
    await setLanguage('es');
    try {
      expect(themeColorName(3, 4)).toBe('Azul, Énfasis 1, Más claro 40%');
      expect(standardColorName(0)).toBe('Rojo oscuro');
    } finally { await setLanguage('en'); }
  });
  run('the Font Color menu reads names, not hex codes', async () => {
    await mount('<p id="p1">Text</p>');
    await caret('#p1', 1);
    await tab('home');
    const drop = await page.$$('.wd-drop.split');
    let labels = [];
    for (const d of drop) {
      await (await d.$('.wd-drop-btn')).click();
      await page.waitForTimeout(100);
      labels = await page.$$eval('.wd-pop .wd-pal-grid .wd-color', (els) => els.map((e) => e.getAttribute('aria-label')));
      if (labels.length >= 70) break;
      await page.keyboard.press('Escape');
    }
    expect(labels.length).toBeGreaterThanOrEqual(70);
    expect(labels.some((l) => l.startsWith('#'))).toBe(false);
    expect(labels).toContain('Dark red');
  });
});

describe('dead code and the link check (W18)', () => {
  it('a script address is refused before "https://" is added', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/editor/DocEditor.jsx'), 'utf8');
    const apply = src.slice(src.indexOf('const applyLink = () => {'), src.indexOf('setMenu(null);', src.indexOf('const applyLink = () => {')));
    expect(apply.indexOf('javascript|data|vbscript')).toBeGreaterThan(-1);
    expect(apply.indexOf('javascript|data|vbscript')).toBeLessThan(apply.indexOf('`https://${url}`'));
    expect(src).not.toContain("b.tagName !== 'LI' ? b : b");
  });
});

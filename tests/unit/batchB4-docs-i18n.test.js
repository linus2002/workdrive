// The Docs editor in Spanish and Filipino (W6): the ribbon, menus, dialogs, panes, toasts and status bar go through t().
// Node checks: plural toasts and the catalog entries for labels that come from
// tables (styles, page sizes, themes…), which the literal-key test can't see. Browser checks (headless Edge / Chrome,
// skipped when none is installed): every ribbon tab in Spanish, a sample of toasts, and the status bar.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { setLanguage, t } from '../../src/i18n/core.js';
import { PROTECT_MODES, MARKUP_VIEWS } from '../../src/editor/docReview.js';
import { MERGE_TYPES, RULE_OPS } from '../../src/editor/mail.js';
import { CAPTION_LABELS, TA_CATEGORIES } from '../../src/editor/refs.js';
import { PAGE_SIZES, MARGINS, LINE_NUMBERS } from '../../src/editor/richText.js';
import { COLUMN_WIDTHS, PAGE_COLORS, LINE_FOCUS, LEVEL_LABELS } from '../../src/editor/docView.js';
import { COLOR_SETS, SPACING, EFFECTS, STYLE_SETS, THEMES, BORDERS } from '../../src/editor/design.js';
import { COVERS, SHAPE_LIST, MODELS, TEXT_BOXES, WORDART, ESIGN_FIELDS, EQUATIONS } from '../../src/editor/insertTools.jsx';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

/** English source strings that Spanish translates differently: seeing one of these in the Spanish UI is a miss. */
const english = new Set(Object.keys(es).filter((k) => es[k] !== k && /[A-Za-z]{2}/.test(k)));
/** Words that are the same in both languages or are names (fonts, brands, sample text). */
const SAME = new Set(['Zoom', 'Office', 'SmartArt', 'WordArt', 'Normal', 'OK', 'Original', 'Aa', 'Tab']);
const untranslated = (texts) => [...new Set(texts.map((s) => s.trim()).filter((s) => s && !SAME.has(s) && english.has(s)))];

describe('labels that come from tables are in both catalogs', () => {
  const labels = [
    ...Object.values(PROTECT_MODES), ...Object.values(MARKUP_VIEWS), ...Object.values(MERGE_TYPES), ...CAPTION_LABELS, ...TA_CATEGORIES,
    ...Object.values(PAGE_SIZES).flatMap((s) => [s.label, s.detail]), ...Object.values(MARGINS).flatMap((m) => [m.label, m.detail]),
    ...Object.values(LINE_NUMBERS), ...Object.values(COLUMN_WIDTHS).map(([l]) => l), ...Object.values(PAGE_COLORS).map(([l]) => l),
    ...Object.values(LINE_FOCUS), ...LEVEL_LABELS, ...Object.values(COLOR_SETS).map((c) => c.label),
    ...Object.values(SPACING).flatMap((v) => [v.label, v.detail]), ...Object.values(EFFECTS).map((v) => v.label),
    ...Object.values(STYLE_SETS).map((v) => v.label), ...THEMES.map((x) => x.label), ...Object.values(BORDERS).map((b) => b.label),
    ...COVERS.flatMap((c) => [c.label, c.detail]), ...SHAPE_LIST.flatMap((s) => [s.label, s.group]), ...MODELS.map((m) => m.label),
    ...TEXT_BOXES.map((x) => x.label), ...WORDART.map((w) => w.label), ...ESIGN_FIELDS, ...EQUATIONS.map((q) => q.label),
    ...(Array.isArray(RULE_OPS) ? RULE_OPS.map((o) => (Array.isArray(o) ? o[1] : o)) : Object.values(RULE_OPS)),
    // DocEditor's own tables: styles, highlight colours, ribbon tabs, picture wrapping
    'Normal', 'No Spacing', 'Heading 1', 'Heading 2', 'Heading 3', 'Title', 'Subtitle', 'Quote', 'Intense Quote',
    'Yellow', 'Bright green', 'Turquoise', 'Pink', 'Blue', 'Red', 'Dark blue', 'Teal', 'Green', 'Violet', 'Dark red', 'Dark yellow',
    'Gray 50%', 'Gray 25%', 'Black', 'Home', 'Insert', 'Design', 'Layout (ribbon tab)', 'References', 'Mailings', 'Review', 'View',
    'Outlining', 'Immersive Reader', 'Table', 'Picture', 'In line', 'Square, left', 'Square, right', 'Top and bottom', 'Behind text',
    'In front of text', 'One', 'Two', 'Three', 'Typed list',
  ].filter((x) => typeof x === 'string' && /[A-Za-z]{3}/.test(x));
  for (const [name, cat] of [['es', es], ['fil', fil]]) {
    it(`has every table label in ${name}.js`, () => {
      expect(labels.filter((k) => !Object.prototype.hasOwnProperty.call(cat, k))).toEqual([]);
    });
  }
  it('keeps placeholders and plural branches in the new entries', () => {
    const names = (s) => [...s.matchAll(/\{(\w+)[,}]/g)].map((m) => m[1]).sort().join();
    const keys = Object.keys(es).filter((k) => /Docs|ribbon|Track Changes|recipient|Page \{page\}/.test(k));
    for (const k of keys) { expect(names(es[k]), k).toBe(names(k)); expect(names(fil[k]), k).toBe(names(k)); }
  });
  it('tells Word’s Layout tab apart from the other “Layout”', () => {
    expect(es['Layout (ribbon tab)']).toBe('Disposición');
    expect(es.Design).toBe('Diseño');
  });
});

describe('toasts and counts in Spanish', () => {
  beforeAll(async () => { await setLanguage('es'); });
  afterAll(async () => { await setLanguage('en'); });
  it('uses the plural forms', () => {
    expect(t('{n, plural, one {# word} other {# words}}', { n: 1 })).toBe('1 palabra');
    expect(t('{n, plural, one {# word} other {# words}}', { n: 2 })).toBe('2 palabras');
    expect(t('Page {page} of {pages}', { page: 2, pages: 5 })).toBe('Página 2 de 5');
    const accepted = t('{n, plural, one {Accepted # change} other {Accepted # changes}}', { n: 3 });
    expect(accepted).toMatch(/3/);
    expect(accepted).not.toMatch(/change/i);
  });
  it('translates a sample of toasts', () => {
    for (const k of ['Track Changes is off', 'Track Changes is on: your edits are marked', 'This document has no cover page', 'Protection stopped',
      'Select the text to change its case', 'There are no comments', 'Comment deleted']) {
      expect(t(k), k).not.toBe(k);
    }
    expect(t('Protection is on: {mode}', { mode: t(PROTECT_MODES.comments) })).not.toMatch(/Protection|Comments/);
  });
});

/* ---------------- In a browser: every tab, toasts ---------------- */

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import DocEditor from './src/editor/DocEditor.jsx';
    import { setLanguage } from './src/i18n/core.js'; import * as RT from './src/editor/richText.js';
    window.setLang = setLanguage; window.RT = RT;
    window.mount = (html) => { if (window.__root) window.__root.unmount(); window.toasts = [];
      window.__root = createRoot(document.getElementById('root'));
      window.__root.render(React.createElement(DocEditor, { html, name: 'Carta.docx', author: 'Ana', toast: (m) => window.toasts.push(String(m)) })); };`;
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
  await page.evaluate(() => window.setLang('es'));
  await page.evaluate(() => window.mount(window.RT.joinDoc(window.RT.DEFAULT_SETUP, '<h1>Título</h1><p>Hola mundo</p><table><tr><td>a</td></tr></table>')));
  await page.waitForSelector('.wd-editable');
  await page.waitForTimeout(400);
}, 120000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? (name, fn) => it(name, fn, 60000) : it.skip;

describe('every ribbon tab in Spanish (browser)', () => {
  run('no visible ribbon label, tooltip or group name stays in English', async () => {
    const found = await page.evaluate(async () => {
      const wait = () => new Promise((r) => { setTimeout(r, 120); });
      const td = document.querySelector('.wd-editable td');
      const r = document.createRange(); r.setStart(td.firstChild, 0); r.collapse(true); getSelection().removeAllRanges(); getSelection().addRange(r);
      document.querySelector('.wd-editable').focus(); document.dispatchEvent(new Event('selectionchange')); await wait();
      const out = {};
      for (const tab of document.querySelectorAll('[role="tab"]')) {
        tab.click(); await wait();
        const rb = document.querySelector('.wd-ribbon');
        const texts = [...rb.querySelectorAll('.wd-btn-label, .wd-group-label, .wd-check, .wd-pal-title, label, option')].map((e) => e.textContent);
        for (const el of rb.querySelectorAll('[aria-label], [data-tip]')) texts.push(el.getAttribute('aria-label') || '', el.getAttribute('data-tip') || '');
        out[tab.textContent] = texts;
      }
      return out;
    });
    expect(Object.keys(found)).toEqual(expect.arrayContaining(['Inicio', 'Insertar', 'Diseño', 'Disposición', 'Referencias', 'Correspondencia', 'Revisar', 'Vista']));
    const left = Object.fromEntries(Object.entries(found).map(([k, v]) => [k, untranslated(v)]).filter(([, v]) => v.length));
    expect(left).toEqual({});
  });
  run('toasts and the status bar are in Spanish', async () => {
    const res = await page.evaluate(async () => {
      const wait = () => new Promise((r) => { setTimeout(r, 150); });
      const tab = (name) => [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent === name).click();
      window.toasts = [];
      tab('Revisar'); await wait();
      document.querySelector('button[aria-label="Control de cambios"]')?.click(); await wait();
      tab('Insertar'); await wait();
      document.querySelector('button[aria-label="Portada"]')?.click(); await wait();
      [...document.querySelectorAll('[role="menuitem"]')].find((b) => b.textContent.includes('Quitar portada actual'))?.click(); await wait();
      return { toasts: window.toasts, status: document.querySelector('.wd-status').textContent };
    });
    expect(res.toasts.length).toBeGreaterThan(0);
    for (const m of res.toasts) expect(english.has(m), m).toBe(false);
    expect(res.toasts.join(' ')).not.toMatch(/Track Changes|cover page/);
    expect(res.status).toMatch(/Página 1 de 1/);
    expect(res.status).toMatch(/palabras/);
  });
});

// The Sheets editor in Spanish and Filipino (E15): the ribbon, menus, dialogs, panes, toasts and status bar go through t().
// Node checks: plural toasts and the catalog entries for labels that come from tables (chart kinds, shapes, number
// formats, function groups…), which the literal-key test can't see. Browser checks (headless Edge / Chrome, skipped when
// none is installed): every ribbon tab in Spanish, a sample of toasts, the sheet tabs and the status bar.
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
import { CHART_KINDS, SPARK_KINDS } from '../../src/sheet/charts.jsx';
import { SHAPES, ICONS } from '../../src/sheet/objects.jsx';
import { KIND_LABEL } from '../../src/sheet/ink.jsx';
import { NUMBER_FORMATS } from '../../src/sheet/format.js';
import { FUNCTION_GROUPS } from '../../src/sheet/formula.js';
import { PIVOT_AGGS } from '../../src/sheet/workbook.js';
import { VALIDATION_TYPES, VALIDATION_OPS, CONSOLIDATE_FNS } from '../../src/sheet/dataTools.js';
import { PROTECT_OPTIONS } from '../../src/sheet/review.js';
import { EFFECTS, PAPER, MARGINS } from '../../src/sheet/layout.js';
import { ERROR_HELP } from '../../src/sheet/fninfo.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

/** English source strings that Spanish translates differently: seeing one of these in the Spanish UI is a miss. */
const english = new Set(Object.keys(es).filter((k) => es[k] !== k && /[A-Za-z]{2}/.test(k)));
/** Words that are the same in both languages or are names (fonts, function names, themes). */
const SAME = new Set(['Zoom', 'Office', 'Normal', 'OK', 'General', 'Total', 'Error', 'Final', 'Original', 'Legal', 'Tabloid']);
const untranslated = (texts) => [...new Set(texts.map((s) => s.trim()).filter((s) => s && !SAME.has(s) && english.has(s)))];
const vals = (x) => (Array.isArray(x) ? x : Object.values(x || {}));

describe('labels that come from tables are in both catalogs', () => {
  const labels = [
    ...vals(CHART_KINDS), ...vals(SPARK_KINDS), ...SHAPES.flatMap((s) => [s.label, s.group]), ...Object.keys(ICONS), ...vals(KIND_LABEL),
    ...vals(NUMBER_FORMATS).map((f) => f.label), ...Object.keys(FUNCTION_GROUPS), ...vals(PIVOT_AGGS),
    ...vals(VALIDATION_TYPES), ...vals(VALIDATION_OPS), ...vals(CONSOLIDATE_FNS), ...vals(PROTECT_OPTIONS).map((o) => (Array.isArray(o) ? o[1] : o)),
    ...vals(EFFECTS), ...vals(PAPER).map((p) => p.label), ...vals(MARGINS).map((m) => m.label), ...vals(ERROR_HELP),
    // SheetEditor's own ribbon tabs and the context keys
    'Home', 'Insert', 'Draw', 'Page Layout (ribbon tab)', 'Formulas', 'Data', 'Review', 'View', 'File',
  ].map((x) => (Array.isArray(x) ? x[x.length - 1] : x)).filter((x) => typeof x === 'string' && /[A-Za-z]{3}/.test(x));
  for (const [name, cat] of [['es', es], ['fil', fil]]) {
    it(`has every table label in ${name}.js`, () => {
      expect(labels.filter((k) => !SAME.has(k) && !Object.prototype.hasOwnProperty.call(cat, k))).toEqual([]);
    });
  }
  it('keeps placeholders and plural branches in every Sheets entry', () => {
    const names = (s) => [...new Set([...s.matchAll(/(?<!(?:one|other|few|many|zero|two|=\d+)\s*)\{(\w+)[,}]/g)].map((m) => m[1]))].sort().join();
    const sheetKeys = new Set(fs.readdirSync(path.join(ROOT, 'src/sheet')).filter((f) => /\.jsx?$/.test(f))
      .flatMap((f) => [...fs.readFileSync(path.join(ROOT, 'src/sheet', f), 'utf8').matchAll(/(?<![\w$.])t\(\s*'((?:\\.|[^'\\\n])*)'/g)].map((m) => m[1].replace(/\\(.)/g, '$1'))));
    expect(sheetKeys.size).toBeGreaterThan(800);
    for (const k of sheetKeys) { if (!(k in es)) continue; expect(names(es[k]), k).toBe(names(k)); expect(names(fil[k]), k).toBe(names(k)); }
  });
  it('uses Excel’s Spanish names for the ribbon tabs', () => {
    expect(['Home', 'Insert', 'Draw', 'Page Layout (ribbon tab)', 'Formulas', 'Data', 'Review', 'View'].map((k) => es[k]))
      .toEqual(['Inicio', 'Insertar', 'Dibujar', 'Disposición de página', 'Fórmulas', 'Datos', 'Revisar', 'Vista']);
    expect(es['Conditional Formatting']).toBe('Formato condicional');
    expect(es['Sort & Filter']).toBe('Ordenar y filtrar');
    expect(es['Data Validation']).toBe('Validación de datos');
  });
});

describe('toasts and counts in Spanish', () => {
  beforeAll(async () => { await setLanguage('es'); });
  afterAll(async () => { await setLanguage('en'); });
  it('translates a sample of toasts', () => {
    for (const k of ['A workbook must contain at least one visible worksheet', 'CSV files keep only the first sheet. Save as .xlsx to keep all sheets.',
      'Select a cell or range first', 'That sheet no longer exists.', 'Enter a formula that gives TRUE or FALSE, like =$B2>100']) {
      if (!(k in es)) continue;
      expect(t(k), k).not.toBe(k);
    }
    const toasts = Object.keys(es).filter((k) => /cells?|sheet|workbook|formula/i.test(k) && /[.!]$/.test(k));
    expect(toasts.length).toBeGreaterThan(50);
    expect(toasts.filter((k) => es[k] === k)).toEqual([]);
  });
});

/* ---------------- In a browser: every tab, toasts ---------------- */

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import SheetEditor from './src/sheet/SheetEditor.jsx';
    import { setLanguage } from './src/i18n/core.js';
    window.setLang = setLanguage;
    window.mount = (book) => { if (window.__root) window.__root.unmount(); window.toasts = [];
      window.__root = createRoot(document.getElementById('root'));
      window.__root.render(React.createElement(SheetEditor, { book, name: 'Libro.xlsx', author: 'Ana', onSave: () => {}, toast: (m) => window.toasts.push(String(m)) })); };`;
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
    : r.fulfill({ body: '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="root" style="height:850px"></div><script src="/bundle.js"></script></body></html>', contentType: 'text/html' })));
  page = await ctx.newPage();
  await page.goto('https://wd.test/files/sheet1');
  await page.evaluate(() => window.setLang('es'));
  await page.evaluate(() => window.mount({ sheets: [{ name: 'Hoja1', data: [['Nombre', 'Total'], ['Ana', '5'], ['Luis', '7']] }] }));
  await page.locator('textarea.sx-sink').waitFor();
  await page.waitForTimeout(400);
}, 120000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? (name, fn) => it(name, fn, 60000) : it.skip;

describe('every ribbon tab in Spanish (browser)', () => {
  run('no visible ribbon label, tooltip or group name stays in English', async () => {
    const found = await page.evaluate(async () => {
      const wait = () => new Promise((r) => { setTimeout(r, 120); });
      const out = {};
      for (const tab of document.querySelectorAll('.wd-tablist [role="tab"]')) {
        tab.click(); await wait();
        const rb = document.querySelector('.wd-ribbon');
        const texts = [...rb.querySelectorAll('.wd-btn-label, .wd-group-label, .wd-check, .wd-pal-title, label, option, button')].map((e) => e.textContent);
        for (const el of rb.querySelectorAll('[aria-label], [data-tip], [title]')) texts.push(el.getAttribute('aria-label') || '', el.getAttribute('data-tip') || '', el.getAttribute('title') || '');
        out[tab.textContent] = texts;
      }
      return out;
    });
    expect(Object.keys(found)).toEqual(['Inicio', 'Insertar', 'Dibujar', 'Disposición de página', 'Fórmulas', 'Datos', 'Revisar', 'Vista']);
    const left = Object.fromEntries(Object.entries(found).map(([k, v]) => [k, untranslated(v)]).filter(([, v]) => v.length));
    expect(left).toEqual({});
  });
  run('the menus of the Home tab, the File menu, the formula bar, sheet tabs and status bar are in Spanish', async () => {
    const texts = await page.evaluate(async () => {
      const wait = () => new Promise((r) => { setTimeout(r, 120); });
      const all = [];
      const grab = (root) => {
        for (const e of root.querySelectorAll('button, [role="menuitem"], .sx-menu-head, label, option, strong, span')) if (!e.children.length) all.push(e.textContent);
        for (const el of root.querySelectorAll('[aria-label], [data-tip], [title], [placeholder]')) all.push(el.getAttribute('aria-label') || '', el.getAttribute('data-tip') || '', el.getAttribute('title') || '', el.getAttribute('placeholder') || '');
      };
      [...document.querySelectorAll('.wd-tablist [role="tab"]')][0].click(); await wait();
      for (const id of ['paste', 'cf', 'insert', 'delete', 'format']) {
        const b = document.querySelector(`[data-menu="${id}"] > button`);
        if (!b) continue;
        b.click(); await wait();
        const pop = document.querySelector(`[data-menu="${id}"] .wd-pop`);
        if (pop) grab(pop);
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); b.click(); await wait();
      }
      document.querySelector('.sx-file').click(); await wait();
      grab(document.querySelector('[data-menu="file"]'));
      document.querySelector('.sx-file').click(); await wait();
      grab(document.querySelector('.sx-fbar'));
      grab(document.querySelector('.sx-status'));
      const st = document.querySelector('.sx-tablist'); if (st) grab(st);
      return all;
    });
    expect(texts.length).toBeGreaterThan(30);
    expect(untranslated(texts)).toEqual([]);
  });
  run('toasts are in Spanish', async () => {
    const res = await page.evaluate(async () => {
      const wait = () => new Promise((r) => { setTimeout(r, 150); });
      const tab = (name) => [...document.querySelectorAll('.wd-tablist [role="tab"]')].find((b) => b.textContent === name).click();
      const btn = (label) => [...document.querySelectorAll('.wd-ribbon button')].find((b) => b.getAttribute('aria-label') === label || b.textContent.trim() === label);
      window.toasts = [];
      tab('Datos'); await wait();
      btn('Quitar duplicados')?.click(); await wait();
      document.querySelector('.modal-backdrop .btn-primary, [role="dialog"] .btn-primary')?.click(); await wait();
      tab('Fórmulas'); await wait();
      btn('Rastrear precedentes')?.click(); await wait();
      tab('Revisar'); await wait();
      btn('Siguiente')?.click(); await wait();
      return window.toasts;
    });
    expect(res.length).toBeGreaterThan(0);
    for (const m of res) expect(english.has(m), m).toBe(false);
    expect(res.join(' ')).not.toMatch(/\b(the|cells?|sheet|select)\b/i);
  });
});

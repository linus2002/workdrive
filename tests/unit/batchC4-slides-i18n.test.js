// The Slides editor, slide show, Presenter View, Reading View and .pptx import notices in Spanish and Filipino (F12).
// Node checks: the labels that come from tables (layouts, themes, transitions, effects…) are in both catalogs, the
// context keys, plural toasts and the import notices. Browser checks (headless Edge / Chrome, skipped when none is
// installed): every ribbon tab in Spanish, the show controls, Presenter View, Reading View, a sample of toasts and the
// import notice from a real .pptx round trip.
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
import { SIZES, THEMES, LAYOUTS, PROMPT, GEOMS } from '../../src/slides/deck.js';
import { TRANSITION_LIST, DIR_LABEL, SOUNDS } from '../../src/slides/transitions.js';
import { EFFECTS, CLASSES, STARTS } from '../../src/slides/anim.js';
import { SHADOWS, RECOLORS, PICTURE_STYLES, MERGE_OPS } from '../../src/slides/format.js';
import { TABLE_STYLES, TABLE_OPTIONS } from '../../src/slides/table.js';
import { ACTIONS, TEXT_DIRS } from '../../src/slides/more.js';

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
const SAME = new Set(['Zoom', 'SmartArt', 'WordArt', 'Normal', 'OK', 'Aa', 'Abc', 'Cameo', 'Audio', 'Color', 'Horizontal', 'Vertical', 'Ion', 'Sepia']);
const untranslated = (texts) => [...new Set(texts.map((s) => s.trim()).filter((s) => s && !SAME.has(s) && english.has(s)))];

describe('labels that come from tables are in both catalogs', () => {
  const labels = [
    ...Object.values(SIZES).map((s) => s.label), ...Object.values(THEMES).map((x) => x.name), ...Object.values(LAYOUTS).map((x) => x.name),
    ...Object.values(PROMPT), ...Object.values(GEOMS), ...TRANSITION_LIST.map((x) => x[1]), ...Object.values(DIR_LABEL), ...Object.values(SOUNDS),
    ...Object.values(EFFECTS).flatMap((c) => Object.values(c).flatMap((e) => [e.name, ...(e.dirs || []).map((d) => d[1])])),
    ...Object.values(CLASSES), ...Object.values(STARTS), ...Object.values(SHADOWS), ...Object.values(RECOLORS), ...PICTURE_STYLES.map((p) => p.name),
    ...Object.values(MERGE_OPS).map((m) => m[0]), ...Object.values(TABLE_STYLES), ...Object.values(TABLE_OPTIONS), ...Object.values(ACTIONS).map((a) => a[0]),
    ...Object.values(TEXT_DIRS),
    // SlideEditor's ribbon tabs and the Accessibility checker's issue names
    'Home', 'Insert', 'Draw', 'Design', 'Transitions', 'Animations', 'Slide Show', 'Record', 'Review', 'View', 'Slide Master',
    'Table Design', 'Layout (ribbon tab)', 'Chart Design', 'SmartArt Design', 'Shape Format', 'Picture Format',
    'Missing alternative text', 'Missing slide title', 'Duplicate slide title', 'Hard-to-read text contrast', 'Slide without speaker notes',
  ].filter((x) => typeof x === 'string' && /[A-Za-z]{3}/.test(x));
  for (const [name, cat] of [['es', es], ['fil', fil]]) {
    it(`has every table label in ${name}.js`, () => {
      expect(labels.filter((k) => !Object.prototype.hasOwnProperty.call(cat, k))).toEqual([]);
    });
  }
  it('uses PowerPoint’s Spanish names', () => {
    expect(es.Home).toBe('Inicio');
    expect(es.Insert).toBe('Insertar');
    expect(es.Design).toBe('Diseño');
    expect(es.Transitions).toBe('Transiciones');
    expect(es.Animations).toBe('Animaciones');
    expect(es['Slide Show']).toBe('Presentación con diapositivas');
    expect(es.Review).toBe('Revisar');
    expect(es.View).toBe('Vista');
    expect(es['Slide Master']).toBe('Patrón de diapositivas');
    expect(es['Presenter View']).toBe('Vista del moderador');
    expect(es['Reading View']).toBe('Vista de lectura');
  });
  it('keeps ambiguous words apart with context keys', () => {
    expect(es['Layout (ribbon tab)']).toBe('Disposición');
    expect(es['Resume (continue)']).toBe('Reanudar'); // not "Currículum"
  });
  it('keeps placeholders and plural branches in the Slides entries', () => {
    const names = (s) => [...new Set([...s.matchAll(/\{(\w+)[,}]/g)].map((m) => m[1]))].sort().join();
    const keys = Object.keys(es).filter((k) => /slide|Slide|presentation|show/.test(k) && /\{/.test(k));
    expect(keys.length).toBeGreaterThan(20);
    for (const k of keys) { expect(names(es[k]), k).toBe(names(k)); expect(names(fil[k]), k).toBe(names(k)); }
  });
});

describe('toasts, counts and import notices in Spanish', () => {
  beforeAll(async () => { await setLanguage('es'); });
  afterAll(async () => { await setLanguage('en'); });
  it('uses the plural forms', () => {
    expect(t('{n, plural, one {# slide added} other {# slides added}}', { n: 1 })).toBe('Se agregó 1 diapositiva');
    expect(t('{n, plural, one {# slide added} other {# slides added}}', { n: 3 })).toBe('Se agregaron 3 diapositivas');
    expect(t('Slide {n} of {total}', { n: 2, total: 5 })).toBe('Diapositiva 2 de 5');
    const r = t('{n, plural, one {Replaced {from} with {to} in # place} other {Replaced {from} with {to} in # places}}', { n: 2, from: 'Arial', to: 'Aptos' });
    expect(r).toBe('Se reemplazó Arial por Aptos en 2 lugares');
  });
  it('translates a sample of toasts', () => {
    for (const k of ['Slide copied', 'There is no ink on this slide', 'There are no animations to preview', 'Select some text first',
      'Transition applied to all slides', 'Could not export the video']) {
      expect(t(k), k).not.toBe(k);
    }
  });
  it('writes the import notices in Spanish', () => {
    const n = t('{n, plural, one {# object (charts, SmartArt, embedded objects, ink or pictures in formats browsers can\'t show) is shown here as a preview or a placeholder. It is kept unchanged when you save or download, and can be moved, resized or deleted.} other {# objects (charts, SmartArt, embedded objects, ink or pictures in formats browsers can\'t show) are shown here as a preview or a placeholder. They are kept unchanged when you save or download, and can be moved, resized or deleted.}}', { n: 2 });
    expect(n).toMatch(/^2 objetos/);
    expect(n).not.toMatch(/shown|kept/);
  });
});

/* ---------------- In a browser: every tab, the show, Presenter View, Reading View, toasts ---------------- */

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import SlideEditor from './src/slides/SlideEditor.jsx';
    import { deckFromSlides } from './src/slides/deck.js'; import { deckToPptx, pptxToDeck } from './src/slides/pptx.js';
    import { setLanguage } from './src/i18n/core.js';
    window.setLang = setLanguage;
    window.roundTrip = async () => { const d = deckFromSlides([{ title: 'Uno' }]); const out = await deckToPptx(d); const blob = out instanceof Blob ? out : out.blob || new Blob([out]); return (await pptxToDeck(blob)).importNotes; };
    window.mount = (o = {}) => { window.__root?.unmount(); window.toasts = [];
      const deck = deckFromSlides([{ title: 'Uno', body: 'Hola' }, { title: 'Dos', body: 'Mundo' }]);
      window.__root = createRoot(document.getElementById('root'));
      window.__root.render(React.createElement(SlideEditor, { deck, name: 'Pres.pptx', importNotes: o.importNotes || null, toast: (m) => window.toasts.push(String(m)) })); };`;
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
  await page.goto('https://wd.test/files/deck1');
  await page.evaluate(() => window.setLang('es'));
  await page.evaluate(() => window.mount());
  await page.waitForSelector('[role="tab"]');
  await page.waitForTimeout(300);
}, 120000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? (name, fn) => it(name, fn, 60000) : it.skip;
const wait = (ms = 150) => page.waitForTimeout(ms);
const clickTab = async (name) => { await page.evaluate((n) => [...document.querySelectorAll('[role="tab"]')].find((b) => b.textContent.trim() === n).click(), name); await wait(); };
/** Visible labels, tooltips and aria-labels inside an element. */
const textsIn = (sel) => page.evaluate((s) => {
  const out = [];
  for (const root of document.querySelectorAll(s)) {
    for (const el of root.querySelectorAll('*')) {
      if (el.children.length === 0 && el.textContent) out.push(el.textContent);
      for (const a of ['aria-label', 'data-tip', 'title', 'placeholder']) if (el.getAttribute(a)) out.push(el.getAttribute(a));
    }
    for (const a of ['aria-label', 'data-tip']) if (root.getAttribute(a)) out.push(root.getAttribute(a));
  }
  return out;
}, sel);

describe('the Slides editor in Spanish (browser)', () => {
  run('every ribbon tab has no English label, tooltip or group name left', async () => {
    const tabs = await page.evaluate(() => [...document.querySelectorAll('[role="tab"]')].map((b) => b.textContent.trim()));
    expect(tabs).toEqual(expect.arrayContaining(['Inicio', 'Insertar', 'Dibujar', 'Diseño', 'Transiciones', 'Animaciones', 'Presentación con diapositivas', 'Grabar', 'Revisar', 'Vista']));
    const left = {};
    for (const tab of tabs) {
      await clickTab(tab);
      const l = untranslated([...await textsIn('.pp-ribbon'), ...await textsIn('.wd-status')]);
      if (l.length) left[tab] = l;
    }
    expect(left).toEqual({});
  });
  run('a selected shape’s contextual tab is in Spanish', async () => {
    await page.click('.pp-canvas-slide .pp-shape', { position: { x: 20, y: 20 } });
    await wait(250);
    const tabs = await page.evaluate(() => [...document.querySelectorAll('[role="tab"].ctx')].map((b) => b.textContent.trim()));
    expect(tabs).toContain('Formato de forma');
    await clickTab('Formato de forma');
    expect(untranslated(await textsIn('.pp-ribbon'))).toEqual([]);
    await page.keyboard.press('Escape');
  });
  run('a sample of toasts is in Spanish', async () => {
    await page.evaluate(() => { window.toasts = []; });
    await clickTab('Dibujar');
    await page.click('.pp-ribbon button[aria-label="Reproducción de entradas de lápiz"]');
    await clickTab('Animaciones');
    await page.click('.pp-ribbon button[aria-label="Vista previa"]');
    await clickTab('Revisar');
    await page.click('.pp-ribbon button[aria-label="Traducir"]');
    await wait();
    const toasts = await page.evaluate(() => window.toasts);
    expect(toasts.length).toBeGreaterThanOrEqual(3);
    for (const m of toasts) expect(english.has(m), m).toBe(false);
    expect(toasts).toEqual(expect.arrayContaining(['No hay entradas de lápiz en esta diapositiva', 'No hay animaciones para obtener una vista previa', 'Primero seleccione un texto']));
  });
});

describe('the show, Presenter View, Reading View and the import notice in Spanish (browser)', () => {
  run('the slide show controls have no English left', async () => {
    await clickTab('Presentación con diapositivas');
    await page.click('.pp-ribbon button[aria-label="Desde el principio"]');
    await page.waitForSelector('.pp-show');
    await page.click('.pp-show-bar button[aria-label="Herramientas de lápiz y puntero láser"]');
    await wait();
    const menu = await page.evaluate(() => [...document.querySelectorAll('.pp-show-menu button')].map((b) => b.textContent.trim()));
    expect(menu).toEqual(['Flecha', 'Puntero láser', 'Lápiz', 'Resaltador', 'Borrador', 'Borrar todas las entradas de lápiz de la diapositiva']);
    await page.click('.pp-show-bar button[aria-label="Herramientas de lápiz y puntero láser"]');
    await page.click('.pp-show-bar button[aria-label="Ver todas las diapositivas"]');
    await wait();
    const texts = [...menu, ...await textsIn('.pp-show')];
    expect(texts).toEqual(expect.arrayContaining(['Controles de la presentación', 'Todas las diapositivas', 'Diapositiva 1']));
    expect(untranslated(texts)).toEqual([]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await wait();
  });
  run('the end of the show is in Spanish', async () => {
    await page.evaluate(() => window.mount());
    await page.waitForSelector('[role="tab"]');
    await clickTab('Presentación con diapositivas');
    await page.click('.pp-ribbon button[aria-label="Desde el principio"]');
    await page.waitForSelector('.pp-show');
    for (let i = 0; i < 2; i += 1) { await page.click('.pp-show-bar button[aria-label="Diapositiva siguiente"]'); await wait(900); }
    expect(await page.evaluate(() => document.querySelector('.pp-show-end')?.textContent)).toBe('Fin de la presentación, haga clic para salir.');
    await page.keyboard.press('Escape');
    await wait();
  });
  run('Presenter View has no English left', async () => {
    await page.evaluate(() => window.mount());
    await page.waitForSelector('[role="tab"]');
    await clickTab('Presentación con diapositivas');
    await page.click('.pp-ribbon button[aria-label="Vista del moderador"]');
    await page.waitForSelector('.pp-presenter');
    await wait(300);
    const texts = await textsIn('.pp-presenter');
    expect(texts).toEqual(expect.arrayContaining(['Finalizar presentación', 'Notas', 'Diapositiva siguiente', 'Pausar']));
    expect(untranslated(texts)).toEqual([]);
    await page.evaluate(() => [...document.querySelectorAll('.pp-presenter button')].find((b) => b.textContent === 'Finalizar presentación').click());
    await wait();
  });
  run('Reading View has no English left', async () => {
    await page.evaluate(() => window.mount());
    await page.waitForSelector('[role="tab"]');
    await clickTab('Vista');
    await page.click('.pp-ribbon button[aria-label="Vista de lectura"]');
    await page.waitForSelector('.pp-show.windowed');
    const texts = await textsIn('.pp-show');
    expect(texts).toContain('Salir de la vista de lectura');
    expect(untranslated(texts)).toEqual([]);
    await page.evaluate(() => [...document.querySelectorAll('.pp-reading-top button')][0].click());
    await wait();
  });
  run('the import notice of a .pptx opened in Spanish is in Spanish', async () => {
    const notes = await page.evaluate(() => window.roundTrip());
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.join(' ')).toMatch(/El texto conserva sus palabras/);
    await page.evaluate((n) => window.mount({ importNotes: n }), notes);
    await page.waitForSelector('[role="tab"]');
    const text = await page.evaluate(() => document.body.textContent);
    expect(text).toContain('Abierto desde PowerPoint.');
    expect(text).toContain('Los patrones de diapositivas, los diseños y el tema se conservan como están en el archivo.');
    expect(text).not.toMatch(/Opened from PowerPoint|Text keeps its words/);
  });
});

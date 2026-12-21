// Documents: shapes and pictures that float like Word's (moved, resized, turned on the page). The sanitizer keeps only
// valid placement / shape attributes; a shape is drawn again from what it keeps; Word export writes floating ones as
// anchored drawings and import reads them back. DOM parts run in headless Edge / Chrome (as docx-roundtrip.test.js).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { SHAPES } from '../../src/sheet/objects.jsx';
import { SHAPE_IDS, isShapeId, shapeColor, offsetPx, rotationDeg, normDeg, shapeDocName, parseShapeDocName } from '../../src/editor/shapeAttrs.js';
import { shapeOfImg, shapeMarkupOf } from '../../src/editor/insertTools.jsx';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

// A 1×1 PNG.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const fakeImg = (attrs) => ({ getAttribute: (a) => (a in attrs ? attrs[a] : null) });

describe('shape attributes', () => {
  it('the shape ids match the shapes that can be drawn', () => {
    expect([...SHAPE_IDS].sort()).toEqual(SHAPES.map((s) => s.id).sort());
    expect(isShapeId('rect')).toBe(true);
    expect(isShapeId('toString')).toBe(false);
    expect(isShapeId('<svg>')).toBe(false);
  });
  it('validates colours, offsets and turns strictly', () => {
    expect(shapeColor('#AbCdEf')).toBe('#abcdef');
    expect(shapeColor('none')).toBe('none');
    for (const bad of ['red', '#abc', '#abcdefg', 'url(x)', 'rgb(1,2,3)', '', null]) expect(shapeColor(bad)).toBeNull();
    expect(offsetPx('12.5px')).toBe(12.5);
    expect(offsetPx('-40px')).toBe(-40);
    for (const bad of ['12', '12pt', '1e3px', 'calc(1px)', '99999px', 'expression(1)']) expect(offsetPx(bad)).toBeNull();
    expect(rotationDeg('rotate(30deg)')).toBe(30);
    expect(rotationDeg('rotate( -12.5deg )')).toBe(-12.5);
    for (const bad of ['rotate(30rad)', 'scale(2)', 'rotate(30deg) scale(2)', 'rotate(720deg)', 'matrix(1,0,0,1,0,0)']) expect(rotationDeg(bad)).toBeNull();
    expect(normDeg(-15)).toBe(345);
    expect(normDeg(360)).toBe(0);
  });
  it('a shape name in a Word file round-trips', () => {
    const n = shapeDocName('star5', '#FF0000', 'none');
    expect(n).toBe('Shape: star5 fill=#ff0000 line=none');
    expect(parseShapeDocName(n)).toEqual({ shape: 'star5', fill: '#ff0000', line: 'none', flip: null });
    expect(parseShapeDocName(shapeDocName('rarrow', null, null, 'h'))).toEqual({ shape: 'rarrow', fill: null, line: null, flip: 'h' });
    expect(parseShapeDocName('Shape: nope fill=#ff0000')).toBeNull();
    expect(parseShapeDocName('Picture 3')).toBeNull();
  });
});

describe('drawing a shape again', () => {
  it('uses the stored shape and colours', () => {
    const img = fakeImg({ 'data-shape': 'triangle', 'data-fill': '#ff0000', 'data-line': '#00ff00' });
    const s = shapeOfImg(img);
    expect(s.shape.id).toBe('triangle');
    const svg = shapeMarkupOf(img, 120, 60);
    expect(svg).toContain('width="120"');
    expect(svg).toContain('height="60"');
    // The triangle's own outline, drawn at the new size (3 px inset each side), not a stretched copy.
    expect(svg).toContain(`d="${SHAPES.find((x) => x.id === 'triangle').d(114, 54)}"`);
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('stroke="#00ff00"');
    // Mirrored (Flip Horizontal): drawn flipped about its own width.
    expect(shapeMarkupOf(fakeImg({ 'data-shape': 'rarrow', 'data-flip': 'h' }), 100, 50)).toContain('transform="translate(100 0) scale(-1 1)"');
    expect(shapeMarkupOf(fakeImg({ 'data-shape': 'rarrow', 'data-flip': 'x' }), 100, 50)).not.toContain('scale(');
    // A colour asked for (Shape Fill) wins over the stored one.
    expect(shapeMarkupOf(img, 120, 60, { fill: '#0000ff' })).toContain('fill="#0000ff"');
  });
  it('defaults to Word’s colours, and ignores pictures that aren’t shapes', () => {
    const svg = shapeMarkupOf(fakeImg({ 'data-shape': 'ellipse' }), 80, 80);
    expect(svg).toContain('fill="#156082"');
    expect(svg).toContain('stroke="#0e4560"');
    expect(shapeOfImg(fakeImg({}))).toBeNull();
    expect(shapeOfImg(fakeImg({ 'data-shape': 'bogus' }))).toBeNull();
    expect(shapeMarkupOf(fakeImg({ src: PNG }), 10, 10)).toBeNull();
    expect(shapeMarkupOf(fakeImg({ 'data-shape': 'line', 'data-fill': '#ff0000' }), 50, 50)).toContain('fill="none"');
  });
});

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import * as RT from './src/editor/richText.js'; import { readZip } from './src/utils/zip.js'; window.RT = RT; window.readZip = readZip;`;
  const out = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', loader: { '.js': 'jsx' } });
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0].text });
  await page.evaluate(() => {
    window.docXml = (html) => window.RT.docxParts(html, { title: 'Spec' }).find((p) => p.path === 'word/document.xml').data;
    window.reimport = (html) => window.RT.docxToHtml(window.RT.htmlToDocx(html, { title: 'Spec' }));
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? it : it.skip;

describe('sanitizer', () => {
  run('keeps a floating shape’s placement and what it is drawn from', async () => {
    const out = await page.evaluate((src) => window.RT.sanitizeHtml(`<p><img src="${src}" alt="Rectangle" width="200" height="130" class="wrap-front" data-shape="rect" data-fill="#FF0000" data-line="none" data-flip="v" style="left: 40px; top: -12.5px; transform: rotate(30deg)"></p>`), PNG);
    expect(out).toContain('data-shape="rect"');
    expect(out).toContain('data-flip="v"');
    expect(out).toContain('data-fill="#ff0000"');
    expect(out).toContain('data-line="none"');
    expect(out).toContain('class="wrap-front"');
    expect(out).toMatch(/style="left: 40px; top: -12.5px; transform: rotate\(30deg\)"/);
  });
  run('drops bad values, and placement on anything but a picture', async () => {
    const out = await page.evaluate((src) => window.RT.sanitizeHtml([
      `<p><img src="${src}" data-shape="evil" data-fill="#ff0000" style="left: calc(1px + 2px); top: 1e9px; transform: rotate(10deg) scale(9)"></p>`,
      `<p><img src="${src}" data-shape="rect" data-fill="red" data-line="url(x)" data-flip="sideways" style="left: 10em; transform: matrix(1,0,0,1,0,0)"></p>`,
      '<p style="left: 10px; top: 5px; transform: rotate(5deg); position: absolute">text</p>',
    ].join('')), PNG);
    expect(out).not.toContain('evil');
    expect(out).not.toMatch(/<img[^>]*data-shape="evil"/);
    expect(out).not.toContain('data-fill');
    expect(out).not.toContain('data-line');
    expect(out).not.toContain('data-flip');
    expect(out).not.toContain('calc');
    expect(out).not.toContain('1e9');
    expect(out).not.toContain('scale');
    expect(out).not.toContain('matrix');
    expect(out).not.toContain('10em');
    expect(out).toContain('data-shape="rect"');
    expect(out).toContain('<p>text</p>');
  });
});

describe('Word export / import of floating pictures', () => {
  const FLOAT = `<p>Anchor paragraph<img src="${PNG}" alt="Rectangle" width="200" height="100" class="wrap-front" data-shape="rect" data-fill="#ff0000" style="left: 50px; top: 20px; transform: rotate(30deg)"></p>`;
  run('a floating shape becomes an anchored drawing with its offsets, size and turn', async () => {
    const xml = await page.evaluate((h) => window.docXml(h), FLOAT);
    expect(xml).toContain('<wp:anchor ');
    expect(xml).not.toContain('<wp:inline');
    expect(xml).toContain('behindDoc="0"');
    expect(xml).toContain(`<wp:positionH relativeFrom="column"><wp:posOffset>${50 * 9525}</wp:posOffset></wp:positionH>`);
    expect(xml).toContain(`<wp:positionV relativeFrom="paragraph"><wp:posOffset>${20 * 9525}</wp:posOffset></wp:positionV>`);
    expect(xml).toContain(`<wp:extent cx="${200 * 9525}" cy="${100 * 9525}"/>`);
    expect(xml).toContain('<wp:wrapNone/>');
    expect(xml).toContain(`<a:xfrm rot="${30 * 60000}">`);
    expect(xml).toContain('name="Shape: rect fill=#ff0000"');
    // The anchor's children in the order the schema requires.
    const order = ['simplePos', 'positionH', 'positionV', 'extent', 'effectExtent', 'wrapNone', 'docPr', 'graphic'].map((n) => xml.indexOf(`<${n === 'graphic' ? 'a:graphic' : `wp:${n}`}`));
    expect(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1]))).toBe(true);
  });
  run('behind text, square and top-and-bottom wrapping; in-line pictures stay wp:inline', async () => {
    const xml = await page.evaluate((src) => window.docXml([
      `<p><img src="${src}" width="40" height="40" class="wrap-behind" style="left: -10px; top: 0px"></p>`,
      `<p><img src="${src}" width="40" height="40" class="wrap-right"></p>`,
      `<p><img src="${src}" width="40" height="40" class="wrap-tb"></p>`,
      `<p><img src="${src}" alt="Company logo" width="40"></p>`,
    ].join('')), PNG);
    expect(xml).toContain('behindDoc="1"');
    expect(xml).toContain(`<wp:posOffset>${-10 * 9525}</wp:posOffset>`);
    expect(xml).toContain('<wp:wrapSquare wrapText="left"/>');
    expect(xml).toContain('<wp:align>right</wp:align>');
    expect(xml).toContain('<wp:wrapTopAndBottom/>');
    expect(xml).toContain('<wp:align>center</wp:align>');
    // The in-line picture is written exactly as before.
    expect(xml).toContain(`<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${40 * 9525}" cy="${40 * 9525}"/><wp:docPr id="4" name="Picture 4" descr="Company logo"/>`);
    expect(xml).toContain('<a:xfrm><a:off x="0" y="0"/>');
  });
  run('import reads the position, size, turn, wrapping and shape back', async () => {
    const h = await page.evaluate((x) => window.reimport(x), FLOAT);
    const img = /<img[^>]*>/.exec(h)[0];
    expect(img).toContain('class="wrap-front"');
    expect(img).toContain('width="200"');
    expect(img).toContain('height="100"');
    expect(img).toMatch(/style="left: 50px; top: 20px; transform: rotate\(30deg\)"/);
    expect(img).toContain('data-shape="rect"');
    expect(img).toContain('data-fill="#ff0000"');
    expect(h).not.toContain('Floating picture positions');
    const h2 = await page.evaluate((src) => window.reimport([
      `<p><img src="${src}" width="40" height="40" class="wrap-behind" style="left: -10px; top: 6px"></p>`,
      `<p><img src="${src}" width="40" height="40" class="wrap-right"></p>`,
      `<p><img src="${src}" width="40" height="40" class="wrap-tb"></p>`,
      `<p><img src="${src}" width="40"></p>`,
    ].join('')), PNG);
    const imgs = h2.match(/<img[^>]*>/g);
    expect(imgs[0]).toContain('class="wrap-behind"');
    expect(imgs[0]).toMatch(/left: -10px; top: 6px/);
    expect(imgs[1]).toContain('class="wrap-right"');
    expect(imgs[2]).toContain('class="wrap-tb"');
    expect(imgs[3]).not.toContain('class=');
    expect(imgs[3]).not.toContain('style=');
  });
});

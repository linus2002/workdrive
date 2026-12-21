// Documents: text typed in shapes, as in Word. The shape's picture and its text sit in a box that carries the
// placement; the sanitizer keeps only valid boxes and inline text; plain text, word counts and Find include the text;
// Word export writes a Word shape (wps:wsp) with a text box and the picture as fallback, and import reads it back.
// DOM parts run in headless Edge / Chrome (as doc-float-shapes.test.js).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { SHAPE_IDS, SHAPE_PRST, shapeOfPrst, holdsText, shapeVAlign, textColorFor, SHAPE_TEXT_INSET } from '../../src/editor/shapeAttrs.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

// A 1×1 PNG.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const boxHtml = ({ cls = 'wrap-front', style = 'left: 40px; top: 10px; transform: rotate(30deg)', valign = 'top', shape = 'rect', fill = '#156082', text = 'Hello <b>bold</b><br>second line', tstyle = 'color: #ffffff; text-align: left' } = {}) => (
  `<p>Anchor<span class="wd-shape-box ${cls}" style="${style}"${valign ? ` data-valign="${valign}"` : ''} contenteditable="false"><img src="${PNG}" alt="Rectangle" width="200" height="130" data-shape="${shape}" data-fill="${fill}"><span class="wd-shape-text" style="${tstyle}" contenteditable="true">${text}</span></span> paragraph</p>`);

describe('shape text attributes', () => {
  it('maps every shape to a Word preset geometry and back', () => {
    for (const id of SHAPE_IDS) expect(SHAPE_PRST[id]).toBeTruthy();
    for (const id of SHAPE_IDS.filter((x) => !['arrowLine', 'lineUp'].includes(x))) expect(shapeOfPrst(SHAPE_PRST[id])).toBe(id);
    expect(shapeOfPrst('cloud')).toBeNull();
    expect(shapeOfPrst('toString')).toBeNull();
  });
  it('lines hold no text; vertical alignment and text colour', () => {
    expect(holdsText('rect')).toBe(true);
    expect(holdsText('line')).toBe(false);
    expect(holdsText('arrowLine')).toBe(false);
    expect(holdsText('bogus')).toBe(false);
    expect(shapeVAlign('top')).toBe('top');
    expect(shapeVAlign('middle')).toBeNull();
    expect(shapeVAlign('center; color: red')).toBeNull();
    expect(textColorFor('#156082')).toBe('#ffffff'); // Word's blue: white text
    expect(textColorFor('#ffc000')).toBe('#000000');
    expect(textColorFor('none')).toBe('#000000');
    expect(textColorFor(null)).toBe('#ffffff');
    for (const v of Object.values(SHAPE_TEXT_INSET)) expect(v).toHaveLength(4);
  });
});

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import * as RT from './src/editor/richText.js'; import { makeZip } from './src/utils/exporters.js'; window.RT = RT; window.makeZip = makeZip;`;
  const out = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', loader: { '.js': 'jsx' }, jsx: 'automatic' });
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0].text });
  await page.evaluate(() => {
    window.docXml = (html) => window.RT.docxParts(html, { title: 'Spec' }).find((p) => p.path === 'word/document.xml').data;
    window.reimport = (html) => window.RT.docxToHtml(window.RT.htmlToDocx(html, { title: 'Spec' }));
    window.wellFormed = (xml) => !new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror').length;
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? it : it.skip;

describe('sanitizer', () => {
  run('keeps a shape box, its placement, vertical alignment and inline text', async () => {
    const out = await page.evaluate((h) => window.RT.sanitizeHtml(h), boxHtml());
    expect(out).toContain('<span class="wd-shape-box wrap-front" style="left: 40px; top: 10px; transform: rotate(30deg)" data-valign="top" contenteditable="false">');
    // The picture inside keeps what it is drawn from but no placement of its own.
    expect(out).toMatch(/<img src="data:image\/png[^"]*" alt="Rectangle" width="200" height="130" data-shape="rect" data-fill="#156082">/);
    expect(out).toContain('<span class="wd-shape-text" style="color: #ffffff; text-align: left">Hello <b>bold</b><br>second line</span>');
    // Only editing marks it as typed in: never kept.
    expect(out).not.toContain('contenteditable="true"');
  });
  run('rejects anything else in or on the box', async () => {
    const out = await page.evaluate((src) => window.RT.sanitizeHtml([
      // bad placement and alignment values, styles that aren't placement on the box
      `<div><span class="wd-shape-box wrap-front evil" style="left: calc(1px); top: 5px; transform: scale(3); position: fixed; background: red" data-valign="center" onclick="x()"><img src="${src}" data-shape="ellipse" class="wrap-left" style="left: 9px"><span class="wd-shape-text" style="position: absolute; left: 5px; text-align: middle; color: #ff0000" onclick="y()"><p>One</p><div>Two</div><table><tr><td>cell</td></tr></table><img src="${src}"><script>alert(1)</script><a href="https://x.test">link</a> <span class="doc-cite" style="font-weight: bold; margin-left: 9pt">three</span><ul><li>four</li></ul></span></span></div>`,
      // not a shape (no picture to draw) / a line (no text): kept as ordinary content
      `<p><span class="wd-shape-box"><span class="wd-shape-text">orphan</span></span></p>`,
      `<p><span class="wd-shape-box wrap-front" style="left: 3px"><img src="${src}" data-shape="line"><span class="wd-shape-text">no</span></span></p>`,
      // the text class outside a box
      '<p><span class="wd-shape-text" style="color: #ff0000">loose</span></p>',
      // a box without text: the plain shape picture
      `<p><span class="wd-shape-box wrap-behind" style="left: 7px; top: 8px"><img src="${src}" data-shape="star5"></span></p>`,
    ].join('')), PNG);
    const first = /<span class="wd-shape-box[\s\S]*?<\/span><\/span>/.exec(out.split('</div>')[0])?.[0] || '';
    expect(first).toContain('<span class="wd-shape-box wrap-front" style="top: 5px" contenteditable="false">');
    expect(first).not.toMatch(/evil|calc|scale|fixed|background|onclick|data-valign|middle|<table|<td|<script|alert|<a |<ul|<li|<p>|<div|doc-cite|margin-left|position/);
    expect(first).toMatch(/<img [^>]*data-shape="ellipse">/);
    expect(first).not.toMatch(/<img [^>]*class=/);
    expect(first.match(/<img /g)).toHaveLength(1); // the picture in the text is dropped
    expect(first).toMatch(/<span class="wd-shape-text" style="color: #ff0000">One<br>Two<br>(cell<br>)?link <span style="font-weight: bold">three<\/span><br>four<\/span>/);
    expect(out).not.toMatch(/class="wd-shape-text"[^>]*>orphan/);
    expect(out).toContain('orphan');
    expect(out).not.toMatch(/data-shape="line"[^>]*>\s*<span class="wd-shape-text"/);
    expect(out).not.toContain('<span class="wd-shape-text" style="color: #ff0000">loose');
    expect(out).toMatch(/<img src="data:image\/png[^"]*" alt="" data-shape="star5" class="wrap-behind" style="left: 7px; top: 8px">|<img [^>]*data-shape="star5"[^>]*>/);
    expect(out).toMatch(/<img [^>]*class="wrap-behind"[^>]*style="left: 7px; top: 8px"/);
    expect(out.match(/wd-shape-box/g)).toHaveLength(1);
  });
});

describe('plain text, word counts and search', () => {
  run('the text in a shape is part of the document’s text, on its own lines', async () => {
    const txt = await page.evaluate((h) => window.RT.htmlToText(h), boxHtml());
    expect(txt).toMatch(/^Anchor\[Rectangle\]\nHello bold\nsecond line\n ?paragraph$/);
  });
});

describe('Word export of a shape with text', () => {
  run('writes a Word shape with a text box, the picture as fallback, and the namespaces it needs', async () => {
    const xml = await page.evaluate((h) => window.docXml(h), boxHtml({ fill: '#ff0000' }));
    expect(await page.evaluate((x) => window.wellFormed(x), xml)).toBe(true);
    expect(xml).toMatch(/<w:document [^>]*xmlns:wps="http:\/\/schemas.microsoft.com\/office\/word\/2010\/wordprocessingShape"/);
    expect(xml).toMatch(/<w:document [^>]*xmlns:mc="http:\/\/schemas.openxmlformats.org\/markup-compatibility\/2006"/);
    expect(xml).toMatch(/<w:document [^>]*xmlns:wpg=[^>]*xmlns:w14=[^>]*xmlns:wp14=[^>]*mc:Ignorable="w14 wp14"/);
    expect(xml).toContain('<mc:Choice xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" Requires="wps">');
    expect(xml).toContain('<a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr/><wps:spPr>');
    expect(xml).toContain(`<a:xfrm rot="${30 * 60000}"><a:off x="0" y="0"/><a:ext cx="${200 * 9525}" cy="${130 * 9525}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:ln w="19050"><a:solidFill><a:srgbClr val="0E4560"/></a:solidFill></a:ln></wps:spPr>`);
    expect(xml).toContain('<wps:txbx><w:txbxContent><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr>');
    expect(xml).toMatch(/<w:r><w:rPr><w:color w:val="FFFFFF"\/><\/w:rPr><w:t xml:space="preserve">Hello <\/w:t><\/w:r><w:r><w:rPr><w:b\/><w:bCs\/><w:color w:val="FFFFFF"\/><\/w:rPr><w:t xml:space="preserve">bold<\/w:t><\/w:r><w:r><w:br\/><\/w:r>/);
    expect(xml).toContain('second line</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr rot="0" vert="horz" wrap="square" lIns="91440" tIns="45720" rIns="91440" bIns="45720" anchor="t" anchorCtr="0"><a:noAutofit/></wps:bodyPr></wps:wsp></a:graphicData>');
    // Fallback: the same anchored drawing holding the picture.
    const fb = /<mc:Fallback>([\s\S]*?)<\/mc:Fallback>/.exec(xml)[1];
    expect(fb).toContain('<wp:anchor ');
    expect(fb).toContain('<pic:pic ');
    expect(fb).toContain(`<wp:positionH relativeFrom="column"><wp:posOffset>${40 * 9525}</wp:posOffset></wp:positionH>`);
    expect(fb).toContain('name="Shape: rect fill=#ff0000"');
    // Schema order: the anchor's children, then wsp's children, then the text box before bodyPr.
    const ch = /<mc:Choice[\s\S]*?<\/mc:Choice>/.exec(xml)[0];
    const order = ['<wp:simplePos', '<wp:positionH', '<wp:positionV', '<wp:extent', '<wp:effectExtent', '<wp:wrapNone', '<wp:docPr', '<a:graphic ', '<wps:cNvSpPr', '<wps:spPr', '<a:xfrm', '<a:prstGeom', '<a:solidFill', '<a:ln', '<wps:txbx', '<w:txbxContent', '<wps:bodyPr'].map((n) => ch.indexOf(n));
    expect(order.every((v, i) => v > 0 && (i === 0 || v > order[i - 1]))).toBe(true);
    expect(xml.indexOf('<mc:Choice')).toBeLessThan(xml.indexOf('<mc:Fallback'));
  });
  run('vertical alignment, flips, no fill, and in-line shapes', async () => {
    const xml = await page.evaluate((src) => window.docXml([
      `<p><span class="wd-shape-box" data-valign="bottom"><img src="${src}" width="80" height="60" data-shape="ellipse" data-fill="none" data-line="none" data-flip="hv"><span class="wd-shape-text">Inline</span></span></p>`,
      `<p><span class="wd-shape-box wrap-front" style="left: 0px; top: 0px"><img src="${src}" width="80" height="60" data-shape="callout"><span class="wd-shape-text">Mid</span></span></p>`,
    ].join('')), PNG);
    expect(await page.evaluate((x) => window.wellFormed(x), xml)).toBe(true);
    expect(xml).toContain('<wp:inline distT="0" distB="0" distL="0" distR="0">');
    expect(xml).toContain('<a:xfrm flipH="1" flipV="1">');
    expect(xml).toContain('<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom><a:noFill/><a:ln w="19050"><a:noFill/></a:ln>');
    expect(xml).toContain('anchor="b"');
    expect(xml).toContain('<a:prstGeom prst="wedgeRectCallout">');
    expect(xml).toContain('anchor="ctr"');
    expect(xml).toContain('<w:jc w:val="center"/>');
  });
  run('a shape without text is written exactly as before', async () => {
    const bare = `<p>Anchor<img src="${PNG}" alt="Rectangle" width="200" height="130" class="wrap-front" data-shape="rect" style="left: 40px; top: 10px; transform: rotate(30deg)"> paragraph</p>`;
    const emptyBox = boxHtml({ valign: '', fill: '#156082', text: ' <br>', tstyle: '' }).replace(' data-fill="#156082"', '');
    const [a, b] = await page.evaluate(([x, y]) => [window.docXml(x), window.docXml(y)], [bare, emptyBox]);
    expect(b).toBe(a);
    expect(a).not.toContain('wps');
    expect(a).not.toContain('mc:');
  });
});

describe('Word import of shapes with text', () => {
  run('round-trips the text, its formatting, the shape, fill, turn, placement and vertical alignment', async () => {
    const h = await page.evaluate((x) => window.reimport(x), boxHtml({ fill: '#ff0000' }));
    const box = /<span class="wd-shape-box[\s\S]*?<\/span><\/span>/.exec(h)?.[0] || '';
    expect(box).toContain('class="wd-shape-box wrap-front"');
    expect(box).toMatch(/style="left: 40px; top: 10px; transform: rotate\(30deg\)"/);
    expect(box).toContain('data-valign="top"');
    expect(box).toMatch(/<img [^>]*width="200" height="130" data-shape="rect" data-fill="#ff0000"/);
    expect(box).toContain('<span class="wd-shape-text" style="text-align: left">');
    expect(box).toMatch(/Hello <\/span><b><span style="color: #FFFFFF">bold<\/span><\/b><br>|Hello [\s\S]*<b>[\s\S]*bold[\s\S]*<\/b>[\s\S]*<br>/);
    expect(box).toContain('second line');
    expect(box).toMatch(/color: #FFFFFF/i);
    expect(h).not.toContain('doc-textbox');
    expect(h).not.toContain('Text boxes and shapes');
    // Middle (the default) and an in-line one.
    const h2 = await page.evaluate((src) => window.reimport(`<p><span class="wd-shape-box"><img src="${src}" width="80" height="60" data-shape="star5" data-flip="h"><span class="wd-shape-text">Star</span></span></p>`), PNG);
    expect(h2).toMatch(/<span class="wd-shape-box" contenteditable="false"><img [^>]*data-shape="star5"[^>]*data-flip="h"/);
    expect(h2).not.toContain('data-valign');
    expect(h2).toContain('>Star</span>');
  });
  run('a Word shape without a picture of it is drawn here, with its own colours and text', async () => {
    const h = await page.evaluate(async (x) => {
      const parts = window.RT.docxParts(x, { title: 'Spec' });
      const doc = parts.find((p) => p.path === 'word/document.xml');
      // As Word writes it: a VML fallback without a picture, its own name, the fill as a scheme or rgb colour.
      doc.data = doc.data.replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/, '<mc:Fallback><w:pict/></mc:Fallback>')
        .replace(/name="Shape: [^"]*"/g, 'name="Rectangle 1"').replace('prst="rect"', 'prst="roundRect"').replace('val="FF0000"', 'val="00B050"');
      return window.RT.docxToHtml(new Blob([window.makeZip(parts)]));
    }, boxHtml({ fill: '#ff0000' }));
    const box = /<span class="wd-shape-box[\s\S]*?<\/span><\/span>/.exec(h)?.[0] || h;
    expect(box).toMatch(/<img src="data:image\/png;base64,[^"]{100,}"[^>]*data-shape="round" data-fill="#00b050" data-line="#0e4560"/);
    expect(box).toContain('second line');
  });
  run('shapes it has nothing like stay as before (their text below the paragraph)', async () => {
    const h = await page.evaluate(async (x) => {
      const parts = window.RT.docxParts(x, { title: 'Spec' });
      const doc = parts.find((p) => p.path === 'word/document.xml');
      doc.data = doc.data.replace('prst="rect"', 'prst="cloud"');
      return window.RT.docxToHtml(new Blob([window.makeZip(parts)]));
    }, boxHtml());
    expect(h).not.toContain('wd-shape-box');
    expect(h).toContain('doc-textbox');
    expect(h).toContain('second line');
  });
});

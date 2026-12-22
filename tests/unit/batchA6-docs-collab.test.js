// Audit 6, Docs W3 / W7 / W9 (run in headless Edge / Chrome, as doc-shape-text.test.js):
// W3: live co-editing — another person's change redraws the paragraph holding the shape being typed in: typing
//     goes on in the shape's new text at the same character (nothing lost, focus not dropped).
// W7: Word shapes and text boxes in theme colours (schemeClr), preset colours (prstClr) and style references
//     (wps:style lnRef / fillRef / fontRef) open in their real fill, outline and text colours, and are saved so.
// W9: Table of contents (and cross-reference / navigation) entries leave out shape text, deleted tracked text and
//     footnote marks.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:wps="http://schemas.microsoft.com/office/word/2010/wordprocessingShape" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
/** A Word shape as Word writes it (no picture of it), with the given spPr colours, wps:style and run colour. */
const wordShape = ({ id = 1, prst = 'rect', fill = '', ln = '', style = '', text = 'Box text', color = '' }) => `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor distT="0" distB="0" distL="114300" distR="114300" simplePos="0" relativeHeight="${251659264 + id}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="1"><wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:posOffset>0</wp:posOffset></wp:positionH><wp:positionV relativeFrom="paragraph"><wp:posOffset>0</wp:posOffset></wp:positionV><wp:extent cx="1828800" cy="685800"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/><wp:docPr id="${id}" name="Shape ${id}"/><wp:cNvGraphicFramePr/><a:graphic><a:graphicData uri="http://schemas.microsoft.com/office/word/2010/wordprocessingShape"><wps:wsp><wps:cNvSpPr/><wps:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="1828800" cy="685800"/></a:xfrm><a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>${fill}${ln}</wps:spPr>${style}<wps:txbx><w:txbxContent><w:p><w:r>${color ? `<w:rPr><w:color w:val="${color}"/></w:rPr>` : ''}<w:t>${text}</w:t></w:r></w:p></w:txbxContent></wps:txbx><wps:bodyPr anchor="ctr"/></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict/></mc:Fallback></mc:AlternateContent></w:r>`;
const STYLE = '<wps:style><a:lnRef idx="2"><a:schemeClr val="accent1"><a:shade val="50000"/></a:schemeClr></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></wps:style>';
const THEME = (accent1) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"><a:themeElements><a:clrScheme name="T"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="${accent1}"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2></a:clrScheme><a:fmtScheme name="T"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `
    import * as RT from './src/editor/richText.js';
    import * as DC from './src/editor/drawingColor.js';
    import { entryText } from './src/editor/docEdit.js';
    import { useDocLive } from './src/editor/docLive.js';
    import { makeZip } from './src/utils/exporters.js';
    import { createElement, useRef, useEffect } from 'react';
    import { createRoot } from 'react-dom/client';
    import { flushSync } from 'react-dom';
    window.RT = RT; window.DC = DC; window.entryText = entryText; window.makeZip = makeZip;
    // A page editing live: useDocLive over a contenteditable root, with a stand-in room.
    window.mountLive = (html) => {
      const listeners = new Set();
      const room = { blocks: null, sent: [] };
      const collab = {
        send: (ops) => { room.sent.push(...ops); },
        view: () => room.view,
        onRemote: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
        setFlush: () => {}, setDerive: () => {},
      };
      const host = document.createElement('div');
      document.body.appendChild(host);
      const api = {};
      function Page() {
        const ed = useRef(null);
        const setupRef = useRef(RT.splitDoc(html).setup);
        const live = useDocLive({ ed, setupRef, setSetup: () => {}, collab, readOnly: false, onApplied: () => { api.applied = (api.applied || 0) + 1; } });
        api.live = live;
        useEffect(() => {}, []);
        return createElement('div', { ref: ed, className: 'wd-body', contentEditable: true, suppressContentEditableWarning: true, dangerouslySetInnerHTML: { __html: RT.splitDoc(html).body } });
      }
      room.view = null;
      flushSync(() => createRoot(host).render(createElement(Page)));
      api.root = host.querySelector('.wd-body');
      api.room = room;
      api.remote = (view) => { room.view = view; listeners.forEach((fn) => fn()); };
      return api;
    };`;
  const out = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', loader: { '.js': 'jsx' }, jsx: 'automatic', define: { 'process.env.NODE_ENV': '"production"' } });
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0].text });
  await page.evaluate(({ NS: ns }) => {
    window.openDocx = (paras, theme) => {
      const parts = window.RT.docxParts('<p>x</p>', { title: 'T' });
      const doc = parts.find((p) => p.path === 'word/document.xml');
      doc.data = doc.data.replace(/<w:body>[\s\S]*?(<w:sectPr)/, `<w:body>${paras.map((r) => `<w:p ${ns}><w:r><w:t xml:space="preserve">Anchor </w:t></w:r>${r}</w:p>`).join('')}$1`);
      if (theme) {
        const th = parts.find((p) => p.path === 'word/theme/theme1.xml');
        if (th) th.data = theme; else parts.push({ path: 'word/theme/theme1.xml', data: theme });
      }
      return window.RT.docxToHtml(new Blob([window.makeZip(parts)]));
    };
    window.boxes = (h) => [...new DOMParser().parseFromString(h, 'text/html').querySelectorAll('.wd-shape-box')].map((b) => {
      const img = b.querySelector('img'); const ts = b.querySelector('.wd-shape-text');
      return { fill: img.getAttribute('data-fill'), line: img.getAttribute('data-line'), color: ts.style.color, runColor: ts.querySelector('[style*="color"]')?.style.color || '', text: ts.textContent };
    });
  }, { NS });
}, 90000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? it : it.skip;

describe('W7: colours of Word shapes', () => {
  run('drawing colours: theme, preset, system colours and their changes', async () => {
    const r = await page.evaluate(() => {
      const el = (x) => new DOMParser().parseFromString(`<r xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${x}</r>`, 'application/xml').documentElement.firstElementChild;
      const c = (x) => window.DC.drawingColor(el(x));
      return {
        lt1: c('<a:schemeClr val="lt1"/>'), bg1: c('<a:schemeClr val="bg1"/>'), tx1: c('<a:schemeClr val="tx1"/>'), acc: c('<a:schemeClr val="accent1"/>'),
        black: c('<a:prstClr val="black"/>'), win: c('<a:sysClr val="window" lastClr="FFFFFF"/>'), srgb: c('<a:srgbClr val="FFC000"/>'),
        shade: c('<a:schemeClr val="accent1"><a:shade val="50000"/></a:schemeClr>'),
        lum: c('<a:schemeClr val="accent1"><a:lumMod val="20000"/><a:lumOff val="80000"/></a:schemeClr>'),
        bad: c('<a:schemeClr val="nope"/>'),
      };
    });
    expect(r).toMatchObject({ lt1: '#ffffff', bg1: '#ffffff', tx1: '#000000', acc: '#156082', black: '#000000', win: '#ffffff', srgb: '#ffc000', bad: null });
    // accent1 shaded by half (in linear light, as Office draws it) is Word's darker outline of its default shape.
    expect(r.shade).toMatch(/^#0[a-f0-9]4[0-9a-f]5[0-9a-f]$/);
    expect(r.lum).toMatch(/^#[c-f][0-9a-f][d-f][0-9a-f][e-f][0-9a-f]$/); // "Lighter 80%": a pale blue
  });
  run('a Word text box (white via lt1, black outline via prstClr) opens white with black text', async () => {
    const h = await page.evaluate((x) => window.openDocx([x]), wordShape({ fill: '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>', ln: '<a:ln w="6350"><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln>', text: 'Note text' }));
    const [b] = await page.evaluate((x) => window.boxes(x), h);
    expect(b).toMatchObject({ fill: '#ffffff', line: '#000000', text: 'Note text' });
    expect(b.color).toBe('rgb(0, 0, 0)');
  });
  run('a shape coloured by its style opens in the theme colours, with the style’s (white) text', async () => {
    const h = await page.evaluate((x) => window.openDocx([x]), wordShape({ style: STYLE, text: 'Styled' }));
    const [b] = await page.evaluate((x) => window.boxes(x), h);
    expect(b.fill).toBe('#156082');
    expect(b.line).toMatch(/^#0[a-f0-9]4[0-9a-f]5[0-9a-f]$/);
    expect(b.color).toBe('rgb(255, 255, 255)');
  });
  run('the file’s own theme is used (accent1 from theme1.xml), through its format scheme', async () => {
    const h = await page.evaluate(({ x, th }) => window.openDocx([x], th), { x: wordShape({ style: STYLE }), th: THEME('4472C4') });
    const [b] = await page.evaluate((x) => window.boxes(x), h);
    expect(b.fill).toBe('#4472c4');
    expect(b.color).toBe('rgb(255, 255, 255)');
  });
  run('without a text colour or style: Word’s text colour for the fill; a run’s own colour stays', async () => {
    const h = await page.evaluate((xs) => window.openDocx(xs), [
      wordShape({ id: 1, fill: '<a:solidFill><a:srgbClr val="FFC000"/></a:solidFill>', text: 'On yellow' }),
      wordShape({ id: 2, fill: '<a:solidFill><a:schemeClr val="accent1"><a:lumMod val="50000"/></a:schemeClr></a:solidFill>', text: 'On dark' }),
      wordShape({ id: 3, style: STYLE, text: 'Red run', color: 'FF0000' }),
    ]);
    const [y, d, red] = await page.evaluate((x) => window.boxes(x), h);
    expect(y.color).toBe('rgb(0, 0, 0)');
    expect(d.color).toBe('rgb(255, 255, 255)');
    expect(red.runColor).toBe('rgb(255, 0, 0)');
  });
  run('saving to Word keeps the colours (fill, outline, text)', async () => {
    const xml = await page.evaluate(async (x) => {
      const h = await window.openDocx([x]);
      return window.RT.docxParts(window.RT.sanitizeHtml(h), { title: 'T' }).find((p) => p.path === 'word/document.xml').data;
    }, wordShape({ style: STYLE, text: 'Styled' }));
    expect(xml).toContain('<a:solidFill><a:srgbClr val="156082"/></a:solidFill><a:ln w="19050">');
    expect(xml).toMatch(/<w:color w:val="FFFFFF"\/>[\s\S]*Styled/i);
    // …and reading that file again gives the same colours.
    const again = await page.evaluate(async (x) => {
      const h = await window.openDocx([x]);
      return window.boxes(await window.RT.docxToHtml(window.RT.htmlToDocx(window.RT.sanitizeHtml(h), { title: 'T' })));
    }, wordShape({ fill: '<a:solidFill><a:schemeClr val="lt1"/></a:solidFill>', ln: '<a:ln><a:solidFill><a:prstClr val="black"/></a:solidFill></a:ln>' }));
    expect(again[0]).toMatchObject({ fill: '#ffffff', line: '#000000' });
    expect(again[0].runColor || again[0].color).toBe('rgb(0, 0, 0)');
  });
});

describe('W9: table of contents entries', () => {
  run('leave out shape text, deleted tracked text, note marks and field marks', async () => {
    const r = await page.evaluate((png) => {
      const d = document.createElement('div');
      d.innerHTML = `<h1>Intro<del class="rev-del">old </del>duction<sup class="fn-ref">1</sup><span class="doc-xe" data-xe="x"></span><span class="wd-shape-box wrap-front" contenteditable="false"><img src="${png}" data-shape="rect"><span class="wd-shape-text">Draft – customer copy</span></span></h1>
        <h2><span class="wd-shape-box"><img src="${png}" data-shape="rect"><span class="wd-shape-text">Only shape</span></span></h2><p class="doc-caption">Figure 1: Plan<img src="${png}"></p>`;
      return [...d.children].map((x) => window.entryText(x));
    }, PNG);
    expect(r).toEqual(['Introduction', '', 'Figure 1: Plan']);
  });
});

describe('W3: live co-editing while typing in a shape', () => {
  run('someone else’s change to the paragraph: typing goes on in the shape, at the same place', async () => {
    const r = await page.evaluate((png) => {
      const html = `<div class="wd-doc"><p data-bid="b1">Anchor <span class="wd-shape-box" contenteditable="false"><img src="${png}" width="100" height="50" data-shape="rect"><span class="wd-shape-text">Start</span></span>paragraph.</p><p data-bid="b2">Other.</p></div>`;
      const api = window.mountLive(html);
      const root = api.root;
      // This person types in the shape (an editing host of its own).
      const ts = root.querySelector('.wd-shape-text');
      ts.setAttribute('contenteditable', 'true');
      ts.focus();
      ts.firstChild.appendData(' more');
      const sel = getSelection(); const range = document.createRange(); range.setStart(ts.firstChild, 7); range.collapse(true); sel.removeAllRanges(); sel.addRange(range);
      // Someone else adds to the end of that paragraph: the room's view has both changes merged.
      const merged = root.querySelector('p').outerHTML.replace(' contenteditable="true"', '').replace('paragraph.', 'paragraph. [Q edit]');
      api.remote({ head: null, blocks: [{ id: 'b1', html: merged }, { id: 'b2', html: '<p data-bid="b2">Other.</p>' }] });
      const a = document.activeElement;
      const s = getSelection();
      // Typing goes on.
      document.execCommand('insertText', false, 'X');
      return {
        sent: api.room.sent.some((op) => op.t === 'put' && op.id === 'b1' && op.html.includes('Start more')),
        active: a.className, editable: a.getAttribute('contenteditable'), fresh: a !== ts && a.isConnected,
        at: s.anchorOffset, text: root.querySelector('.wd-shape-text').textContent, para: root.querySelector('p').textContent,
      };
    }, PNG);
    expect(r.sent).toBe(true); // what was typed went to the room before the redraw
    expect(r).toMatchObject({ active: 'wd-shape-text', editable: 'true', fresh: true, at: 8 });
    expect(r.text).toBe('Start mXore');
    expect(r.para).toContain('[Q edit]');
  });
  run('a change to another paragraph leaves the shape being typed in alone', async () => {
    const r = await page.evaluate((png) => {
      const html = `<div class="wd-doc"><p data-bid="c1">A <span class="wd-shape-box" contenteditable="false"><img src="${png}" width="100" height="50" data-shape="rect"><span class="wd-shape-text">Box</span></span></p><p data-bid="c2">Other.</p></div>`;
      const api = window.mountLive(html);
      const ts = api.root.querySelector('.wd-shape-text');
      ts.setAttribute('contenteditable', 'true'); ts.focus();
      const p1 = api.root.querySelector('p').outerHTML.replace(' contenteditable="true"', '');
      api.remote({ head: null, blocks: [{ id: 'c1', html: p1 }, { id: 'c2', html: '<p data-bid="c2">Other changed.</p>' }] });
      return { same: document.activeElement === ts && ts.isConnected, other: api.root.children[1].textContent };
    }, PNG);
    expect(r).toEqual({ same: true, other: 'Other changed.' });
  });
});

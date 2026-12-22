// Audit 6 (Docs): editing around floating shapes and pictures (W1, W2, W4, W5, W6, W8).
// - W1/W8: Backspace at the start of a paragraph (Delete at the end of the one before) joins the two paragraphs and keeps
//   every floating shape or picture at the join, with its text (the browser deleted a shape box, or refused to join).
// - W2/W8: alignment is set on the selected paragraphs (not the browser's justify commands, which nested or reordered
//   a paragraph holding a shape box and put the alignment on a floating picture).
// - W4: inserting a shape while another is selected goes in after it (the selected one is kept), as one undo step.
// - W5: Delete / Backspace on a selected shape (with text or not) removes it, tracked when Track Changes is on.
// - W6: Ctrl+C / Ctrl+X on a selected shape put it on the clipboard (HTML and its text); a pasted floating object goes
//   into the caret's paragraph (never loose in the page body), off a copy already there, and is selected.
// DOM parts run in headless Edge / Chrome (as doc-shape-text.test.js).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SRC = fs.readFileSync(path.join(ROOT, 'src/editor/DocEditor.jsx'), 'utf8');
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

const BOX = '<span class="wd-shape-box wrap-front" contenteditable="false" style="left: 320px; top: 0px;"><img src="x.png" alt="Rectangle" width="200" height="130" data-shape="rect"><span class="wd-shape-text" style="color: #ffffff">In box</span></span>';
const PIC = '<img src="x.png" alt="Rectangle" width="200" height="130" class="wrap-front" data-shape="rect" style="left: 150px; top: 0px;">';

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = 'import * as FE from \'./src/editor/floatEdit.js\'; window.FE = FE;';
  const out = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'silent' });
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body><div id="ed" contenteditable="true" style="width:600px"></div></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0].text });
  await page.evaluate(() => {
    // Put `html` in the page; place a collapsed caret at text `find` + `at` (or at node path); try a join.
    window.join = (html, find, at, back, inBox = false) => {
      const ed = document.getElementById('ed');
      ed.innerHTML = html;
      const w = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
      let t = w.nextNode();
      while (t && !(t.nodeValue.includes(find) && !!t.parentElement.closest('.wd-shape-box') === inBox)) t = w.nextNode();
      const r = document.createRange();
      r.setStart(t, at === 'end' ? t.length : at); r.collapse(true);
      const j = window.FE.joinAtFloats(ed, r, back);
      if (!j) return { joined: false, html: ed.innerHTML };
      const caret = window.FE.joinBlocks(j.first, j.second);
      const probe = document.createTextNode('|');
      caret.insertNode(probe);
      const out = ed.innerHTML.replace(/ src="[^"]*"/g, '');
      probe.remove();
      return { joined: true, html: out };
    };
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? it : it.skip;

describe('W1/W8: joining paragraphs keeps floating shapes and pictures', () => {
  run('Backspace at the start of a paragraph holding a shape with text: joined, the shape and its text kept', async () => {
    const r = await page.evaluate((b) => window.join(`<p>First paragraph.</p><p>${b}Second paragraph.</p><p>Third.</p>`, 'Second', 0, true), BOX);
    expect(r.joined).toBe(true);
    expect(r.html).toMatch(/^<p>First paragraph\.\|Second paragraph\.<span class="wd-shape-box wrap-front"[^>]*><img [^>]*><span class="wd-shape-text"[^>]*>In box<\/span><\/span><\/p><p>Third\.<\/p>$/);
  });
  run('Delete at the end of the paragraph before: the same join', async () => {
    const r = await page.evaluate((b) => window.join(`<p>First paragraph.</p><p>${b}Second paragraph.</p>`, 'First', 'end', false), BOX);
    expect(r.joined).toBe(true);
    expect(r.html).toContain('<p>First paragraph.|Second paragraph.<span class="wd-shape-box');
    expect(r.html).toContain('In box');
  });
  run('a plain floating shape (a picture) at the start, or at the end of the paragraph before', async () => {
    const a = await page.evaluate((p) => window.join(`<p>One.</p><p>${p}Two.</p>`, 'Two', 0, true), PIC);
    expect(a.joined).toBe(true);
    expect(a.html).toMatch(/^<p>One\.\|Two\.<img [^>]*class="wrap-front"[^>]*><\/p>$/);
    const b = await page.evaluate((p) => window.join(`<p>Anchor text.${p}</p><p>Other.</p>`, 'Other', 0, true), PIC);
    expect(b.joined).toBe(true);
    expect(b.html).toMatch(/^<p>Anchor text\.\|Other\.<img [^>]*><\/p>$/);
    const c = await page.evaluate((p) => window.join(`<p>Anchor text.${p}</p><p>Other.</p>`, 'Anchor', 'end', false), PIC);
    expect(c.joined).toBe(true);
    expect(c.html).toMatch(/^<p>Anchor text\.\|Other\.<img [^>]*><\/p>$/);
  });
  run('a paragraph holding only a shape: its shape goes into the next paragraph, which keeps its style', async () => {
    const r = await page.evaluate((b) => window.join(`<p>${b}<br></p><h2>Heading</h2>`, 'Heading', 0, true), BOX);
    expect(r.joined).toBe(true);
    expect(r.html).toMatch(/^<h2><span class="wd-shape-box[^>]*>.*In box<\/span><\/span>\|Heading<\/h2>$/);
  });
  run('a list item: the emptied list is removed', async () => {
    const r = await page.evaluate((b) => window.join(`<p>Intro</p><ul><li>${b}Item</li></ul>`, 'Item', 0, true), BOX);
    expect(r.joined).toBe(true);
    expect(r.html).toMatch(/^<p>Intro\|Item<span class="wd-shape-box[^>]*>.*<\/span><\/p>$/);
  });
  run('left to the browser: no floating object at the join, caret not at the edge, across table cells or a page break', async () => {
    expect((await page.evaluate(() => window.join('<p>One.</p><p>Two.</p>', 'Two', 0, true))).joined).toBe(false);
    expect((await page.evaluate((b) => window.join(`<p>One.</p><p>${b}Two.</p>`, 'Two', 2, true), BOX)).joined).toBe(false);
    expect((await page.evaluate((b) => window.join(`<table><tbody><tr><td><p>A</p></td><td><p>${b}B</p></td></tr></tbody></table>`, 'B', 0, true), BOX)).joined).toBe(false);
    expect((await page.evaluate((b) => window.join(`<p>One.</p><div class="page-break" contenteditable="false"></div><p>${b}Two.</p>`, 'Two', 0, true), BOX)).joined).toBe(false);
    // The first paragraph's caret inside the shape's own text: not a paragraph join.
    expect((await page.evaluate((b) => window.join(`<p>One.</p><p>${b}Two.</p>`, 'In box', 0, true, true), BOX)).joined).toBe(false);
  });
});

describe('W1/W8: Backspace / Delete next to a floating object deletes the character beyond, not the object', () => {
  run('the caret goes past the objects (none at the start of the document); a character next to it: left alone', async () => {
    const out = await page.evaluate(([b, p]) => {
      const ed = document.getElementById('ed');
      const probe = (html, pick, back) => {
        ed.innerHTML = html;
        const r = document.createRange();
        pick(ed.firstElementChild, r); r.collapse(true);
        const past = window.FE.pastFloats(ed, r, back);
        if (!past) return null;
        past.insertNode(document.createTextNode('|'));
        return ed.innerHTML.replace(/<span class="wd-shape-box[\s\S]*?<\/span><\/span>/g, 'BOX').replace(/<img [^>]*>/g, 'IMG');
      };
      return [
        // after a shape at the start of the first paragraph: before it (nothing to delete there)
        probe(`<p>${b}${p}Alpha</p>`, (el, r) => r.setStart(el.lastChild, 0), true),
        // in the middle of a line: Backspace deletes the "t" before the shape, Delete the "m" after it
        probe(`<p>Text${b}more</p>`, (el, r) => r.setStart(el.lastChild, 0), true),
        probe(`<p>Text${b}more</p>`, (el, r) => r.setStart(el.firstChild, 4), false),
        // a character right next to the caret: the browser deletes it
        probe(`<p>Text${b}more</p>`, (el, r) => r.setStart(el.lastChild, 2), true),
        probe('<p>Plain text</p>', (el, r) => r.setStart(el.firstChild, 3), true),
      ];
    }, [BOX, PIC]);
    expect(out).toEqual(['<p>|BOXIMGAlpha</p>', '<p>Text|BOXmore</p>', '<p>TextBOX|more</p>', null, null]);
  });
});

describe('W2/W8: alignment on the paragraph itself', () => {
  run('Center / Right / Justify set text-align on the block; Left clears it unless the style aligns otherwise', async () => {
    const out = await page.evaluate((b) => {
      const ed = document.getElementById('ed');
      ed.innerHTML = `<p id="a">Anchor paragraph text.${b}</p><p id="o">Other</p><style>.ctr{text-align:center}</style><p id="c" class="ctr">Styled</p>`;
      const a = document.getElementById('a');
      const res = [];
      window.FE.alignBlock(a, 'center'); res.push(a.outerHTML.replace(/<span[\s\S]*<\/span>/, 'BOX'));
      window.FE.alignBlock(a, 'justify'); res.push(a.getAttribute('style'));
      window.FE.alignBlock(a, 'left'); res.push(a.getAttribute('style'));
      const c = document.getElementById('c');
      window.FE.alignBlock(c, 'left'); res.push(c.getAttribute('style'));
      res.push(ed.querySelectorAll('p p').length, a.querySelector('.wd-shape-box') ? 'box kept' : 'box lost', ed.children[1].id);
      return res;
    }, BOX);
    expect(out).toEqual(['<p id="a" style="text-align: center;">Anchor paragraph text.BOX</p>', 'text-align: justify;', null, 'text-align: left;', 0, 'box kept', 'o']);
  });
  it('the editor aligns paragraphs in code, not with document.execCommand justify*', () => {
    expect(SRC).toMatch(/if \(al\) \{ alignParagraphs\(al\); return; \}/);
    expect(SRC).toMatch(/const alignParagraphs = \(al\) => \{[\s\S]*?alignBlock\(b, al\)/);
  });
});

describe('W4/W5/W6: a selected shape', () => {
  run('objectAt finds the selected picture or shape box only', async () => {
    const out = await page.evaluate((b) => {
      const ed = document.getElementById('ed');
      ed.innerHTML = `<p>Text ${b}more</p>`;
      const p = ed.firstChild;
      const r = document.createRange();
      r.selectNode(p.querySelector('.wd-shape-box'));
      const a = window.FE.objectAt(r)?.className;
      r.selectNodeContents(p);
      const b2 = window.FE.objectAt(r);
      r.setStart(p.firstChild, 0); r.setEnd(p.firstChild, 2);
      return [a, b2, window.FE.objectAt(r)];
    }, BOX);
    expect(out).toEqual(['wd-shape-box wrap-front', null, null]);
  });
  run('the clipboard gets the whole shape (not marked as being typed in) and its text', async () => {
    const out = await page.evaluate((b) => {
      const ed = document.getElementById('ed');
      ed.innerHTML = `<p>${b.replace('class="wd-shape-text"', 'class="wd-shape-text" contenteditable="true"').replace('In box', 'Line one<br>Line two')}</p>`;
      return window.FE.objectClip(ed.querySelector('.wd-shape-box'));
    }, BOX);
    expect(out.html).toMatch(/^<span class="wd-shape-box wrap-front" contenteditable="false"[^>]*><img [^>]*><span class="wd-shape-text" style="color: #ffffff">Line one<br>Line two<\/span><\/span>$/);
    expect(out.text).toBe('Line one\nLine two');
    const pic = await page.evaluate((p) => { const ed = document.getElementById('ed'); ed.innerHTML = `<p>${p.replace('style="', 'style="white-space: pre-wrap; ')}</p>`; return window.FE.objectClip(ed.querySelector('img')); }, PIC);
    expect(pic.html).not.toContain('white-space');
    expect(pic.text).toBe('');
  });
  run('pasted HTML that is only floating objects is recognised', async () => {
    const out = await page.evaluate(([b, p]) => [window.FE.floatsOnly(b), window.FE.floatsOnly(` ${p} `), window.FE.floatsOnly(`${p}text`), window.FE.floatsOnly('<img src="x.png">'), window.FE.floatsOnly('<p>x</p>')], [BOX, PIC]);
    expect(out).toEqual([true, true, false, false, false]);
  });
  run('a pasted object loose in the page body goes into a paragraph, without white-space, off an identical copy', async () => {
    const out = await page.evaluate((p) => {
      const ed = document.getElementById('ed');
      ed.innerHTML = `<p>Alpha.${p}</p><p>Gamma.</p>${p.replace('style="', 'style="white-space: pre-wrap; ')}`;
      const loose = ed.lastElementChild;
      window.FE.settlePasted([loose], ed);
      const g = ed.children[1];
      const first = [loose.parentElement === g, loose.style.whiteSpace, loose.style.left, loose.style.top];
      // A copy pasted into the paragraph that holds the original: moved a little off it.
      const copy = ed.firstElementChild.querySelector('img').cloneNode(true);
      ed.firstElementChild.append(copy);
      window.FE.settlePasted([copy], ed);
      return [...first, copy.style.left, copy.style.top, ed.children.length];
    }, PIC);
    expect(out).toEqual([true, '', '150px', '0px', '166px', '16px', 2]);
  });
  run('a shape inserted with the caret between paragraphs (or in a tracked insertion there) goes into a paragraph', async () => {
    const out = await page.evaluate((p) => {
      const ed = document.getElementById('ed');
      ed.innerHTML = `<p>One.</p><ins class="rev-ins">${p}</ins><p>Two.</p><table><tbody><tr><td>${p}</td></tr></tbody></table>`;
      window.FE.intoBlock(ed.querySelector('ins img'), ed);
      window.FE.intoBlock(ed.querySelector('td img'), ed);
      return ed.innerHTML.replace(/<img [^>]*>/g, 'IMG');
    }, PIC);
    expect(out).toBe('<p>One.<ins class="rev-ins">IMG</ins></p><p>Two.</p><table><tbody><tr><td>IMG</td></tr></tbody></table>');
  });
  it('the editor deletes, inserts after, copies and cuts a selected shape', () => {
    // W5: Delete / Backspace on a selected object (tracked with Track Changes on), one undo step.
    expect(SRC).toMatch(/\(e\.key === 'Delete' \|\| e\.key === 'Backspace'\) && !e\.altKey && !e\.nativeEvent\?\.isComposing\) \{ e\.preventDefault\(\); deleteSelectedObj\(\); return; \}/);
    expect(SRC).toMatch(/const deleteSelectedObj = \(\) => \{[\s\S]*?pushHistory\(\);[\s\S]*?trackDelete\(sr, author, ed\.current\)[\s\S]*?changed\(\);/);
    // W4: the new shape after the selected one; its placement in the same report (one undo step, live too).
    expect(SRC).toMatch(/afterSelectedObj\(\); \/\/ a shape selected/);
    expect(SRC).not.toMatch(/hs\.stack\[hs\.i\] = snapOf\(\)/);
    // W6: copy / cut handlers on the page.
    expect(SRC).toMatch(/onCopy=\{\(e\) => copyObj\(e, false\)\} onCut=\{\(e\) => copyObj\(e, true\)\}/);
    expect(SRC).toMatch(/if \(floatsOnly\(clean\)\) pasteFloats\(clean\); else insertHtmlInline\(clean\);/);
  });
});

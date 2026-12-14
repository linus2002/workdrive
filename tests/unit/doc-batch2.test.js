// Document editor fixes: Restrict Editing rules for every kind of change, table rows / columns next to merged cells,
// footnotes that survive cut and paste, tracked paste of paragraphs at the cursor, paragraph tags changed without
// losing ids, and thesaurus words in the original's capitals.
// The rules and the table grid are plain logic, checked in Node; the page changes need a real DOM, so they are
// bundled with esbuild and run in headless Edge / Chrome (as tests/unit/docx-roundtrip.test.js; skipped without one).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { allowEdit } from '../../src/editor/docReview.js';
import { gridRowCol, cellAt, likeCase } from '../../src/editor/docEdit.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

describe('Restrict Editing: one rule for every kind of change', () => {
  const rv = (mode, track = false) => ({ protect: { mode, hash: null }, track });
  const KINDS = ['text', 'comment', 'review', 'history', 'format'];
  const allowed = (review) => KINDS.filter((k) => allowEdit(review, k));
  it('no protection: everything', () => {
    expect(allowed(rv('none'))).toEqual(KINDS);
    expect(allowed({ protect: { mode: 'none' } })).toEqual(KINDS);
  });
  it('read only: nothing — not undo, not accept / reject, not comments', () => {
    expect(allowed(rv('readonly', true))).toEqual([]);
  });
  it('comments only: comments, nothing else (undo can’t roll the document back)', () => {
    expect(allowed(rv('comments'))).toEqual(['comment']);
  });
  it('tracked changes: tracked text and comments; no formatting, tables, pictures, accept / reject or undo', () => {
    expect(allowed(rv('tracked', true))).toEqual(['text', 'comment']);
    // Track Changes somehow off: even text would go in untracked, so it can't.
    expect(allowed(rv('tracked', false))).toEqual(['comment']);
  });
});

/* A grid of fake cells: rows of [colspan, rowspan, name] (or a name for 1×1); no DOM needed. */
const grid = (rows) => {
  const m = { cells: [], rows: rows.map((_, i) => `tr${i}`), n: rows.length, gone: [] };
  const occ = [];
  rows.forEach((row, r) => {
    occ[r] ||= [];
    let c = 0;
    for (const spec of row) {
      const [cs, rs, name] = Array.isArray(spec) ? spec : [1, 1, spec];
      while (occ[r][c]) c++;
      const x = { el: { name }, r, c, rs, cs };
      m.cells.push(x);
      for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) (occ[r + dr] ||= [])[c + dc] = x;
      c += cs;
    }
  });
  return m;
};
/** The grid as text: each row, each column, the covering cell's name ('+' for a new cell). */
const draw = (m) => Array.from({ length: m.n }, (_, r) => {
  const w = m.cells.reduce((n, x) => Math.max(n, x.c + x.cs), 0);
  return Array.from({ length: w }, (__, c) => cellAt(m, r, c)?.el?.name ?? (cellAt(m, r, c) ? '+' : '.')).join(' ');
});
const rect = (m, name) => { const x = m.cells.find((y) => y.el?.name === name); return { r0: x.r, r1: x.r + x.rs - 1, c0: x.c, c1: x.c + x.cs - 1 }; };

describe('table rows and columns next to merged cells (on the grid)', () => {
  // A B B      B spans two columns
  // C D E      E spans two rows
  // F G E
  const sample = () => grid([['A', [2, 1, 'B']], ['C', 'D', [1, 2, 'E']], ['F', 'G']]);
  it('the sample grid', () => {
    expect(draw(sample())).toEqual(['A B B', 'C D E', 'F G E']);
  });
  it('deleting a column narrows a merged cell across it instead of deleting it', () => {
    const m = sample();
    gridRowCol(m, 'delCol', { r0: 1, r1: 1, c0: 1, c1: 1 }); // the column of D
    expect(draw(m)).toEqual(['A B', 'C E', 'F E']);
    expect(m.cells.find((x) => x.el.name === 'B').cs).toBe(1);
  });
  it('deleting the row a tall cell starts in moves it down, one row shorter, keeping its content', () => {
    const m = sample();
    gridRowCol(m, 'delRow', { r0: 1, r1: 1, c0: 0, c1: 0 }); // C's row
    expect(draw(m)).toEqual(['A B B', 'F G E']);
    const e = m.cells.find((x) => x.el.name === 'E');
    expect([e.r, e.rs]).toEqual([1, 1]);
    expect(m.gone).toEqual(['tr1']);
    expect(m.rows).toEqual(['tr0', 'tr2']);
  });
  it('deleting a row a tall cell runs through makes it shorter', () => {
    const m = sample();
    gridRowCol(m, 'delRow', { r0: 2, r1: 2, c0: 0, c1: 0 });
    expect(draw(m)).toEqual(['A B B', 'C D E']);
    expect(m.cells.find((x) => x.el.name === 'E').rs).toBe(1);
  });
  it('a row inserted inside a tall cell makes it taller; every row stays as wide', () => {
    const m = sample();
    const at = gridRowCol(m, 'rowBelow', { r0: 1, r1: 1, c0: 0, c1: 0 }); // below C, through E
    expect(draw(m)).toEqual(['A B B', 'C D E', '+ + E', 'F G E']);
    expect(m.cells.find((x) => x.el.name === 'E').rs).toBe(3);
    expect(at.el).toBe(null); // the caret goes to the new cell under C
    expect([at.r, at.c]).toEqual([2, 0]);
    expect(m.rows).toEqual(['tr0', 'tr1', null, 'tr2']);
  });
  it('a row inserted above a row with a merged cell gets a cell as wide', () => {
    const m = sample();
    gridRowCol(m, 'rowAbove', rect(m, 'A'));
    expect(draw(m)).toEqual(['+ + +', 'A B B', 'C D E', 'F G E']);
    expect(m.cells.filter((x) => !x.el).map((x) => x.cs)).toEqual([1, 2]);
  });
  it('a column inserted inside a wide cell makes it wider; elsewhere new cells as tall as their neighbours', () => {
    const m = sample();
    gridRowCol(m, 'colRight', { r0: 1, r1: 1, c0: 1, c1: 1 }); // right of D, through B
    expect(draw(m)).toEqual(['A B B B', 'C D + E', 'F G + E']);
    expect(m.cells.find((x) => x.el.name === 'B').cs).toBe(3);
    gridRowCol(m, 'colLeft', rect(m, 'E'));
    expect(draw(m)).toEqual(['A B B B B', 'C D + + E', 'F G + + E']);
    const added = m.cells.filter((x) => !x.el && x.c === 3);
    expect(added.map((x) => x.rs)).toEqual([2]); // one cell, as tall as E
  });
  it('a merged cell selected deletes all the columns it covers; a row left without cells goes', () => {
    const m = sample();
    gridRowCol(m, 'delCol', rect(m, 'B'));
    expect(draw(m)).toEqual(['A', 'C', 'F']);
    const m2 = grid([[[2, 1, 'X']], ['a', 'b']]);
    gridRowCol(m2, 'delCol', rect(m2, 'X'));
    expect(m2.cells).toEqual([]);
    expect(m2.n).toBe(0);
  });
});

describe('thesaurus words in the original’s capitals', () => {
  it('matches capitalised, all-capitals and lower-case words', () => {
    expect(likeCase('Big', 'large')).toBe('Large');
    expect(likeCase('BIG', 'large')).toBe('LARGE');
    expect(likeCase('big', 'large')).toBe('large');
    expect(likeCase('“Big', 'large')).toBe('Large');
    expect(likeCase('I', 'myself')).toBe('Myself'); // one capital letter is a capitalised word, not all capitals
    expect(likeCase('', 'large')).toBe('large');
    expect(likeCase('42', 'large')).toBe('large');
  });
});

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import * as R from './src/editor/docReview.js'; import * as E from './src/editor/docEdit.js'; window.R = R; window.E = E;`;
  const out = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', loader: { '.js': 'jsx' } });
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body><div id="ed"></div></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0].text });
  await page.evaluate(() => {
    window.setDoc = (html) => { const ed = document.getElementById('ed'); ed.innerHTML = html; return ed; };
    /** A collapsed range in the first text node containing `mark`, at the place of the mark (which is removed). */
    window.caretAt = (root, mark = '|') => {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const i = n.nodeValue.indexOf(mark);
        if (i < 0) continue;
        n.nodeValue = n.nodeValue.slice(0, i) + n.nodeValue.slice(i + mark.length);
        const r = document.createRange(); r.setStart(n, i); r.collapse(true); return r;
      }
      return null;
    };
    /** The text between [ and ] (in one text node), the brackets removed. */
    window.rangeBetween = (root) => {
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const a = n.nodeValue.indexOf('['); const b = n.nodeValue.indexOf(']');
        if (a < 0 || b < a) continue;
        n.nodeValue = n.nodeValue.slice(0, a) + n.nodeValue.slice(a + 1, b) + n.nodeValue.slice(b + 1);
        const r = document.createRange(); r.setStart(n, a); r.setEnd(n, b - 1); return r;
      }
      return null;
    };
    // Normalised HTML without the tracked changes' times.
    window.clean = (el) => el.innerHTML.replace(/ data-at="\d+"/g, '');
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? it : it.skip;

describe('Track Changes: pasting paragraphs goes at the cursor', () => {
  run('one pasted paragraph goes in at the cursor, inline, as an insertion', async () => {
    const html = await page.evaluate(() => {
      const ed = window.setDoc('<p data-bid="a">Hello |world</p><p data-bid="b">Next</p>');
      const r = window.caretAt(ed);
      window.R.trackedInsertBlocks(r, '<p class="MsoNormal"><b>big</b> </p>', 'Ann', ed);
      return window.clean(ed);
    });
    expect(html).toBe('<p data-bid="a">Hello <ins class="rev-ins" data-author="Ann"><b>big</b> </ins>world</p><p data-bid="b">Next</p>');
  });
  run('the selection is marked deleted first', async () => {
    const html = await page.evaluate(() => {
      const ed = window.setDoc('<p>Hello [old ]world</p>');
      const r = window.rangeBetween(ed);
      window.R.trackedInsertBlocks(r, '<p>new </p>', 'Ann', ed);
      return window.clean(ed);
    });
    expect(html).toBe('<p>Hello <del class="rev-del" data-author="Ann">old </del><ins class="rev-ins" data-author="Ann">new </ins>world</p>');
  });
  run('several paragraphs split the paragraph at the cursor; the second half keeps no id', async () => {
    const res = await page.evaluate(() => {
      const ed = window.setDoc('<p id="p1" data-bid="a" style="text-align: center">One |two</p>');
      const r = window.caretAt(ed);
      const caret = window.R.trackedInsertBlocks(r, '<p>X</p><table><tbody><tr><td>T</td></tr></tbody></table><p>Y</p>', 'Ann', ed);
      return { html: window.clean(ed), caretIn: caret.startContainer.textContent };
    });
    expect(res.html).toBe('<p id="p1" data-bid="a" style="text-align: center">One </p>'
      + '<p class="rev-block"><ins class="rev-ins" data-author="Ann">X</ins></p>'
      + '<table class="rev-block"><tbody><tr><td><ins class="rev-ins" data-author="Ann">T</ins></td></tr></tbody></table>'
      + '<p class="rev-block"><ins class="rev-ins" data-author="Ann">Y</ins></p>'
      + '<p style="text-align: center" class="rev-split">two</p>');
    expect(res.caretIn).toBe('two');
  });
  run('at the start of a paragraph they go before it, which keeps its text and id', async () => {
    const html = await page.evaluate(() => {
      const ed = window.setDoc('<p data-bid="a">|Text</p>');
      window.R.trackedInsertBlocks(window.caretAt(ed), '<p>X</p><p>Y</p>', 'Ann', ed);
      return window.clean(ed);
    });
    expect(html).toBe('<p class="rev-block"><ins class="rev-ins" data-author="Ann">X</ins></p><p class="rev-block"><ins class="rev-ins" data-author="Ann">Y</ins></p><p data-bid="a">Text</p>');
  });
  run('in a table cell (no paragraphs there) the text goes in at the cursor, line by line', async () => {
    const html = await page.evaluate(() => {
      const ed = window.setDoc('<table><tbody><tr><td>a|b</td></tr></tbody></table>');
      window.R.trackedInsertBlocks(window.caretAt(ed), '<p>X</p><p>Y</p>', 'Ann', ed);
      return window.clean(ed);
    });
    expect(html).toBe('<table><tbody><tr><td>a<ins class="rev-ins" data-author="Ann">X<br>Y</ins>b</td></tr></tbody></table>');
  });
});

describe('changing a paragraph’s tag keeps what identifies it', () => {
  run('id, co-editing block id, data-* and classes stay; attributes of the old kind only go', async () => {
    const res = await page.evaluate(() => {
      const ed = window.setDoc('<p id="intro" data-bid="b1" data-num="2" class="ln-skip doc-quote" style="color: red">Hi</p><ol start="3" reversed="" data-bid="l1"><li value="4" data-bid="x">A</li></ol>');
      const h = window.E.retagEl(ed.firstChild, 'h2');
      const ul = window.E.retagEl(ed.querySelector('ol'), 'ul');
      const p = window.E.retagEl(ul.querySelector('li'), 'p');
      return { h: h.outerHTML, ul: ul.outerHTML, p: p.outerHTML };
    });
    expect(res.h).toBe('<h2 id="intro" data-bid="b1" data-num="2" class="ln-skip doc-quote" style="color: red">Hi</h2>');
    expect(res.ul).toBe('<ul data-bid="l1"><p data-bid="x">A</p></ul>');
    expect(res.p).toBe('<p data-bid="x">A</p>');
  });
});

describe('footnotes survive cut and paste', () => {
  const DOC = '<p>One<sup class="fn-ref" id="f1r" contenteditable="false"><a href="#f1">1</a></sup> two<sup class="fn-ref" id="f2r" contenteditable="false"><a href="#f2">2</a></sup>.</p>'
    + '<div class="doc-notes fn-notes"><p class="fn-note" id="f1"><a class="fn-back" href="#f1r">1</a> First note.</p><p class="fn-note" id="f2"><a class="fn-back" href="#f2r">2</a> Second note.</p></div>';
  run('a cut reference’s note leaves the page but comes back, with its text, when the reference is pasted', async () => {
    const res = await page.evaluate((doc) => {
      const ed = window.setDoc(doc);
      const orphans = new Map();
      const ref = ed.querySelector('#f1r');
      ref.remove(); // cut
      window.E.syncNotes(ed, orphans);
      const afterCut = ed.innerHTML;
      // pasted at the end, without its id (the clipboard dropped it)
      const pasted = ref.cloneNode(true); pasted.removeAttribute('id');
      ed.querySelector('p').append(' three', pasted);
      window.E.syncNotes(ed, orphans);
      return { afterCut, notes: [...ed.querySelectorAll('.fn-note')].map((n) => n.outerHTML), refs: [...ed.querySelectorAll('sup.fn-ref')].map((s) => s.outerHTML), left: orphans.size };
    }, DOC);
    expect(res.afterCut).not.toContain('First note');
    expect(res.notes).toEqual([
      '<p class="fn-note" id="f2"><a class="fn-back" href="#f2r">1</a> Second note.</p>',
      '<p class="fn-note" id="f1"><a class="fn-back" href="#f1r">2</a> First note.</p>',
    ]);
    expect(res.refs[1]).toBe('<sup class="fn-ref" contenteditable="false" id="f1r"><a href="#f1">2</a></sup>');
    expect(res.left).toBe(0);
  });
  run('all references cut: the notes box goes, the notes wait; a copied reference gets a copy of its note', async () => {
    const res = await page.evaluate((doc) => {
      const ed = window.setDoc(doc);
      const orphans = new Map();
      const refs = [...ed.querySelectorAll('sup.fn-ref')];
      refs.forEach((r) => r.remove());
      window.E.syncNotes(ed, orphans);
      const boxGone = !ed.querySelector('.doc-notes');
      ed.querySelector('p').append(refs[1], refs[1].cloneNode(true)); // pasted twice
      window.E.syncNotes(ed, orphans);
      const notes = [...ed.querySelectorAll('.fn-note')];
      return { boxGone, waiting: orphans.size, texts: notes.map((n) => n.textContent), ids: new Set(notes.map((n) => n.id)).size, hrefs: [...ed.querySelectorAll('sup.fn-ref a')].map((a) => a.getAttribute('href').slice(1)), noteIds: notes.map((n) => n.id) };
    }, DOC);
    expect(res.boxGone).toBe(true);
    expect(res.waiting).toBe(1); // the first note still waits for its reference
    expect(res.texts).toEqual(['1 Second note.', '2 Second note.']);
    expect(res.ids).toBe(2);
    expect(res.hrefs).toEqual(res.noteIds);
  });
});

describe('table rows and columns in the page', () => {
  run('inserting and deleting around merged cells writes consistent rows', async () => {
    const res = await page.evaluate(() => {
      const ed = window.setDoc('<table><tbody><tr><td>A</td><td colspan="2">B</td></tr><tr><td>C</td><td>D</td><td rowspan="2">E</td></tr><tr><td>F</td><td>G</td></tr></tbody></table>');
      const table = ed.querySelector('table');
      let m = window.E.tableModel(table);
      window.E.gridRowCol(m, 'rowBelow', { r0: 1, r1: 1, c0: 0, c1: 0 });
      window.E.writeTable(m);
      const afterRow = table.outerHTML;
      m = window.E.tableModel(table);
      window.E.gridRowCol(m, 'delCol', { r0: 0, r1: 0, c0: 1, c1: 1 });
      window.E.writeTable(m);
      const afterCol = table.outerHTML;
      m = window.E.tableModel(table);
      window.E.gridRowCol(m, 'delRow', { r0: 1, r1: 1, c0: 0, c1: 0 });
      window.E.writeTable(m);
      return { afterRow, afterCol, final: table.outerHTML, rows: table.rows.length };
    });
    expect(res.afterRow).toBe('<table><tbody><tr><td>A</td><td colspan="2">B</td></tr><tr><td>C</td><td>D</td><td rowspan="3">E</td></tr><tr><td><br></td><td><br></td></tr><tr><td>F</td><td>G</td></tr></tbody></table>');
    expect(res.afterCol).toBe('<table><tbody><tr><td>A</td><td>B</td></tr><tr><td>C</td><td rowspan="3">E</td></tr><tr><td><br></td></tr><tr><td>F</td></tr></tbody></table>');
    // C's row deleted: E moves down a row, keeping its text.
    expect(res.final).toBe('<table><tbody><tr><td>A</td><td>B</td></tr><tr><td><br></td><td rowspan="2">E</td></tr><tr><td>F</td></tr></tbody></table>');
  });
});

import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { pointOnText, defaultCaret } from '../../src/slides/textCaret.js';

const read = (p) => fs.readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), 'utf8');
const src = read('src/slides/SlideEditor.jsx');

/* A very small DOM (the unit tests run in Node): elements, text nodes with on-screen boxes, a tree walker and ranges. */
function fakeDoc() {
  const doc = {
    createTreeWalker(root) {
      const out = [];
      const visit = (n) => { for (const c of n.children) { if (c.text) out.push(c); else visit(c); } };
      visit(root);
      let i = -1;
      return { nextNode: () => out[++i] || null };
    },
    createRange() {
      return {
        node: null, start: null, offset: 0, collapsed: false,
        selectNodeContents(n) { this.node = n; },
        getClientRects() { return this.node?.rects || []; },
        setStart(n, o) { this.start = n; this.offset = o; },
        collapse() { this.collapsed = true; },
      };
    },
  };
  const el = (tag, ...children) => {
    const e = { tag, children, ownerDocument: doc, parent: null };
    children.forEach((c) => { c.parent = e; });
    const all = () => { const r = []; const v = (n) => n.children.forEach((c) => { if (!c.text) { r.push(c); v(c); } }); v(e); return r; };
    e.querySelectorAll = (sel) => all().filter((x) => sel.split(',').includes(x.tag));
    e.querySelector = (sel) => e.querySelectorAll(sel)[0] || null;
    e.contains = (n) => { for (let x = n; x; x = x.parent) if (x === e) return true; return false; };
    e.closest = (sel) => { for (let x = e; x; x = x.parent) if (x.tag && sel.split(',').includes(x.tag)) return x; return null; };
    return e;
  };
  const text = (data, rects = []) => ({ text: true, data, rects, children: [] });
  return { el, text };
}

describe('audit 7 F1: a click on a box\'s words puts the caret there; typing never wipes the box', () => {
  const { el, text } = fakeDoc();
  const south = text('South region', [{ left: 100, right: 220, top: 50, bottom: 70 }]);
  const box = el('div', el('ul', el('li', text('Revenue', [{ left: 100, right: 180, top: 20, bottom: 40 }])), el('li', south)));

  it('a point on a line of words is "on the text"; the empty part of the box is not', () => {
    expect(pointOnText(box, 150, 60)).toBe(true);
    expect(pointOnText(box, 222, 60)).toBe(true); // a few pixels past the last letter still counts
    expect(pointOnText(box, 400, 60)).toBe(false); // right of the words
    expect(pointOnText(box, 150, 200)).toBe(false); // below the last line
    expect(pointOnText(null, 1, 1)).toBe(false);
  });

  it('opening a box without a click point puts the caret at the end of its last words', () => {
    const r = defaultCaret(box);
    expect(r.start).toBe(south);
    expect(r.offset).toBe('South region'.length);
  });

  it('an empty bullet box gets the caret inside its bullet (so the typed key keeps the bullet)', () => {
    const li = el('li');
    const r = defaultCaret(el('div', el('ul', li)));
    expect(r.start).toBe(li);
    expect(r.offset).toBe(0);
  });

  it('the editor starts typing on the first click on words, and typing on a selected box adds to it', () => {
    // the click: decided at pointer-down, acted on at pointer-up when the pointer didn't move
    expect(src).toMatch(/const onText = members\.length === 1 && \(hitShape\.kind === 'text' \|\| hitShape\.kind === 'shape'\) && editing !== hitId\s+&& pointOnText\(hitEl\.querySelector\('\.pp-text'\), e\.clientX, e\.clientY, e\.target\)/);
    expect(src).toMatch(/else if \(\(wasOnly \|\| onText\) && \(hitShape\.kind === 'text' \|\| hitShape\.kind === 'shape'\)\) startEditing\(hitId, \{ x: ev\.clientX, y: ev\.clientY \}\)/);
    // the key: no longer written over the box's html, but typed in at the caret once the box is open
    expect(src).not.toMatch(/html: s\.ph === 'body' \? `<ul><li>\$\{t\}<\/li><\/ul>` : `<p>\$\{t\}<\/p>`/);
    expect(src).toMatch(/startEditing\(one\.id, \{ text: k \}\);/);
    expect(src).toMatch(/if \(at\?\.text\) \{ document\.execCommand\('insertText', false, at\.text\); onTyping\(\); \}/);
  });
});

describe('audit 7 F2: typing on a table goes into a cell, never replaces the table', () => {
  const { el, text } = fakeDoc();

  it('a click anywhere in a table cell counts as a click on the text (empty cells too)', () => {
    const td = el('td');
    const box = el('div', el('table', el('tbody', el('tr', el('th', text('Region')), td))));
    expect(pointOnText(box, 999, 999, td)).toBe(true);
    expect(pointOnText(box, 999, 999, box)).toBe(false);
  });

  it('a table opened for typing gets the caret in its first cell', () => {
    const th = el('th');
    const r = defaultCaret(el('div', el('table', el('tbody', el('tr', th, el('th')), el('tr', el('td'), el('td'))))));
    expect(r.start).toBe(th);
    const region = text('Region');
    const r2 = defaultCaret(el('div', el('table', el('tbody', el('tr', el('th', region), el('th', text('Q1')))))));
    expect(r2.start).toBe(region); // a filled table: at the end of the first cell's words
    expect(r2.offset).toBe(6);
  });

  it('Insert → Table opens the new table for typing', () => {
    expect(src).toMatch(/html: `<table class="\$\{NEW_TABLE_CLASS\}"><tbody>\$\{rows\}<\/tbody><\/table>`, text: \{ size: 18 \} \}\], \{ edit: true \}\)/);
    expect(src).toMatch(/if \(!r\) r = defaultCaret\(el\);/);
  });
});

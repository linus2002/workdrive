// Document co-editing: edits to the same paragraph merged word by word, conflicts kept and marked, a changed
// paragraph someone deleted brought back in place, page setup and comment threads merged setting by setting.
import { describe, it, expect } from 'vitest';
import { diffDoc, applyDocOps, merge3, mergeHead, docHtml } from '../../src/editor/docCollab';
import { docSize } from '../../src/editor/docLive';
import { mergeFieldNames, mfLabel } from '../../src/editor/mail';
import { splitDoc, joinDoc, DEFAULT_SETUP, commentThread, legacyReplies, parseListSpec } from '../../src/editor/richText';

const clone = (v) => JSON.parse(JSON.stringify(v));
const p = (id, text) => ({ id, html: `<p data-bid="${id}">${text}</p>` });
const HEAD = '<div class="wd-doc" data-size="letter" data-orient="portrait" data-margins="normal">';
const base = () => ({ head: HEAD, blocks: [p('a', 'One'), p('b', 'Two'), p('c', 'Three')] });
const both = (start, x, y) => applyDocOps(applyDocOps(clone(start), diffDoc(start, x)), diffDoc(start, y));

describe('document co-editing: same paragraph, deleted paragraphs, page setup', () => {
  it('every put says where the block goes (after / next), so a changed paragraph someone deleted comes back in place', () => {
    const start = base();
    const ann = clone(start); ann.blocks[1] = p('b', 'Two — Ann');
    const ops = diffDoc(start, ann);
    expect(ops).toEqual([{ t: 'put', id: 'b', after: 'a', next: 'c', html: '<p data-bid="b">Two — Ann</p>', base: '<p data-bid="b">Two</p>' }]);
    const bo = clone(start); bo.blocks.splice(1, 1); // Bo deleted "Two" first
    const server = applyDocOps(applyDocOps(clone(start), diffDoc(start, bo)), ops);
    expect(server.blocks.map((x) => x.id)).toEqual(['a', 'b', 'c']);
    // The block before it gone too: it goes before the block that followed it, never at the top.
    const cy = clone(start); cy.blocks.splice(0, 2);
    const s2 = applyDocOps(applyDocOps(clone(start), diffDoc(start, cy)), ops);
    expect(s2.blocks.map((x) => x.id)).toEqual(['b', 'c']);
    const dz = clone(start); dz.blocks = [p('c', 'Three')];
    const s3 = applyDocOps(applyDocOps({ head: HEAD, blocks: [p('z', 'Z'), p('c', 'Three')] }, []), [{ ...ops[0], after: 'gone', next: 'c' }]);
    expect(s3.blocks.map((x) => x.id)).toEqual(['z', 'b', 'c']);
  });

  it('two people changing different words of one paragraph both keep their change', () => {
    const start = { head: HEAD, blocks: [p('a', 'The quick brown fox jumps over the lazy dog')] };
    const ann = clone(start); ann.blocks[0] = p('a', 'The quick red fox jumps over the lazy dog');
    const bo = clone(start); bo.blocks[0] = p('a', 'The quick brown fox jumps over the sleepy dog');
    const server = both(start, ann, bo);
    expect(server.blocks).toEqual([p('a', 'The quick red fox jumps over the sleepy dog')]);
  });

  it('formatting one word while someone types elsewhere in the paragraph keeps both', () => {
    const start = { head: HEAD, blocks: [p('a', 'Alpha beta gamma')] };
    const ann = clone(start); ann.blocks[0] = p('a', '<b>Alpha</b> beta gamma');
    const bo = clone(start); bo.blocks[0] = p('a', 'Alpha beta gamma delta');
    expect(both(start, ann, bo).blocks).toEqual([p('a', '<b>Alpha</b> beta gamma delta')]);
  });

  it('a table merges cell by cell', () => {
    const t = (x, y) => ({ id: 't', html: `<table data-bid="t"><tbody><tr><td>${x}</td><td>${y}</td></tr></tbody></table>` });
    const start = { head: HEAD, blocks: [t('A1', 'B1')] };
    const ann = clone(start); ann.blocks[0] = t('A1 Ann', 'B1');
    const bo = clone(start); bo.blocks[0] = t('A1', 'B1 Bo');
    const server = both(start, ann, bo);
    expect(server.blocks).toEqual([t('A1 Ann', 'B1 Bo')]);
    expect(server.blocks).toHaveLength(1); // no duplicated table
  });

  it('the same words changed by both: the later change stays, the other is kept right after it, marked', () => {
    const start = { head: HEAD, blocks: [p('a', 'Price: 10 dollars'), p('b', 'Next')] };
    const ann = clone(start); ann.blocks[0] = p('a', 'Price: 12 dollars');
    const bo = clone(start); bo.blocks[0] = p('a', 'Price: 15 dollars');
    const server = both(start, ann, bo);
    expect(server.blocks).toHaveLength(3);
    expect(server.blocks[0]).toEqual(p('a', 'Price: 15 dollars'));
    expect(server.blocks[1].id).toMatch(/^a-k\w+$/);
    expect(server.blocks[1].html).toBe(`<p class="doc-conflict" data-bid="${server.blocks[1].id}">Price: 12 dollars</p>`);
    expect(server.blocks[2].id).toBe('b');
    // Every copy applying the same operations in the same order ends up the same.
    expect(both(start, ann, bo)).toEqual(server);
  });

  it('merge3 keeps both insertions at one place, and identical changes once', () => {
    expect(merge3('a b', 'a X b', 'a Y b')).toBe('a X Y b');
    expect(merge3('a b c', 'a Z c', 'a Z c')).toBe('a Z c');
    expect(merge3('one two', 'one three', 'one four')).toBeNull();
  });

  it('page setup merges setting by setting; comment threads reply by reply', () => {
    const setup = { ...DEFAULT_SETUP };
    const h = (s) => /^<div[^>]*>/.exec(joinDoc(s, '<p>x</p>'))[0];
    const b = h(setup);
    const ann = h({ ...setup, margins: 'narrow', comments: { c1: { r: { r1: { a: 'Ann', t: 'Yes', at: 1 } }, done: false } } });
    const bo = h({ ...setup, header: 'Bo header', comments: { c1: { r: { r2: { a: 'Bo', t: 'No', at: 2 } }, done: false } } });
    const merged = splitDoc(`${mergeHead(b, ann, bo)}<p>x</p></div>`).setup;
    expect(merged.margins).toBe('narrow');
    expect(merged.header).toBe('Bo header');
    expect(Object.keys(merged.comments.c1.r).sort()).toEqual(['r1', 'r2']);
    // Through the operations: a head op carries its base.
    const start = { head: b, blocks: [p('a', 'x')] };
    const s = both(start, { ...start, head: ann }, { ...start, head: bo });
    expect(splitDoc(docHtml(s)).setup.margins).toBe('narrow');
    expect(splitDoc(docHtml(s)).setup.header).toBe('Bo header');
  });
});

describe('comments: threads kept with the page setup', () => {
  it('long reply lists from older documents are all read (no 8,000 character cut)', () => {
    const replies = JSON.stringify(Array.from({ length: 60 }, (_, i) => ({ a: 'Bo', t: `reply ${i} ${'y'.repeat(200)}`, at: i })));
    expect(replies.length).toBeGreaterThan(8000);
    const span = { getAttribute: (k) => (k === 'data-replies' ? replies : null) };
    expect(commentThread({}, 'c1', span).replies).toHaveLength(60);
  });

  it('older documents’ replies are read with stable ids; the setup’s threads win once there', () => {
    expect(Object.keys(legacyReplies('[{"a":"A","t":"one","at":1},{"a":"B","t":"two","at":2}]'))).toEqual(['l0', 'l1']);
    const span = { getAttribute: (k) => ({ 'data-replies': '[{"a":"A","t":"old","at":1}]', 'data-resolved': '1' })[k] ?? null };
    expect(commentThread({}, 'c1', span)).toEqual({ replies: [{ id: 'l0', a: 'A', t: 'old', at: 1 }], resolved: true });
    const setup = { comments: { c1: { r: { l0: { a: 'A', t: 'old', at: 1 }, x: { a: 'B', t: 'new', at: 5 } }, done: false } } };
    expect(commentThread(setup, 'c1', span).replies.map((r) => r.t)).toEqual(['old', 'new']);
    expect(commentThread(setup, 'c1', span).resolved).toBe(false);
  });

  it('threads and body text survive joinDoc / splitDoc', () => {
    const s = { ...DEFAULT_SETUP, text: { font: 'Georgia', size: 10.5, after: 6, lineExact: 14 }, comments: { c1: { r: { a1: { a: 'Ann', t: 'ok', at: 3 } }, done: true } } };
    const back = splitDoc(joinDoc(s, '<p>x</p>')).setup;
    expect(back.text).toEqual({ font: 'Georgia', size: 10.5, after: 6, lineExact: 14 });
    expect(back.comments).toEqual(s.comments);
  });
});

describe('list numbering specs and file size estimate', () => {
  it('parses a level text spec', () => {
    expect(parseListSpec('decimal,decimal|%1.%2.')).toEqual({ fmts: ['decimal', 'decimal'], lvl: 1, text: '%1.%2.' });
    expect(parseListSpec('upper-roman|Article %1')).toEqual({ fmts: ['upper-roman'], lvl: 0, text: 'Article %1' });
    expect(parseListSpec('bogus|%1')).toBeNull();
    expect(parseListSpec('decimal|<script>')).toBeNull();
  });

  it('estimates the .docx size without building it: pictures count at their decoded size', () => {
    const pic = `<img src="data:image/png;base64,${'A'.repeat(400000)}">`;
    const small = docSize('<div class="wd-doc"><p>Hello</p></div>');
    const big = docSize(`<div class="wd-doc"><p>${pic}</p></div>`);
    expect(small).toBeLessThan(10000);
    expect(big).toBeGreaterThan(290000);
    expect(big).toBeLessThan(320000);
  });
});

describe('mail merge preview', () => {
  it('what is saved shows the merge fields’ names, never the previewed recipient’s data', () => {
    const page = '<p>Dear <span class="doc-mf" contenteditable="false" data-mf="First_Name">Maria</span>, <span class="doc-mf" data-mf="@address">12 Rizal St &amp; Co</span></p>';
    const saved = mergeFieldNames(page);
    expect(saved).toBe(`<p>Dear <span class="doc-mf" contenteditable="false" data-mf="First_Name">${mfLabel('First_Name', '')}</span>, <span class="doc-mf" data-mf="@address">«AddressBlock»</span></p>`);
    expect(saved).not.toContain('Maria');
    expect(mergeFieldNames('<p>No fields</p>')).toBe('<p>No fields</p>');
  });
});

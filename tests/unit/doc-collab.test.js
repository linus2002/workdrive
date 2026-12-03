// Document co-editing operations (paragraph level).
import { describe, it, expect } from 'vitest';
import { diffDoc, applyDocOps, docHtml } from '../../src/editor/docCollab';

const clone = (v) => JSON.parse(JSON.stringify(v));
const p = (id, text) => ({ id, html: `<p data-bid="${id}">${text}</p>` });
const base = () => ({ head: '<div class="wd-doc" data-size="letter" data-orient="portrait" data-margins="normal">', blocks: [p('a', 'One'), p('b', 'Two'), p('c', 'Three')] });

let seed = 5;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const int = (n) => Math.floor(rnd() * n);

describe('document co-editing operations', () => {
  it('diff then apply turns one document into the other (and back)', () => {
    for (let n = 0; n < 300; n++) {
      const a = base();
      const b = clone(a);
      for (let k = 0; k < 1 + int(4); k++) {
        const r = int(5);
        if (r === 0) b.blocks[int(b.blocks.length)].html = `<p>edit ${n}</p>`;
        else if (r === 1) b.blocks.splice(int(b.blocks.length + 1), 0, p(`n${n}${k}`, 'new'));
        else if (r === 2 && b.blocks.length > 1) b.blocks.splice(int(b.blocks.length), 1);
        else if (r === 3) b.blocks.reverse();
        else b.head = b.head.replace('normal', 'narrow');
      }
      expect(applyDocOps(clone(a), diffDoc(a, b))).toEqual(b);
      expect(applyDocOps(clone(b), diffDoc(b, a))).toEqual(a);
    }
  });

  it('two people editing different paragraphs keep both edits; a new paragraph stays next to its neighbour', () => {
    const start = base();
    const ann = clone(start); ann.blocks[0] = p('a', 'One — Ann');
    const bo = clone(start); bo.blocks[2] = p('c', 'Three — Bo'); bo.blocks.splice(2, 0, p('bo1', 'Bo added this after Two'));
    const server = applyDocOps(applyDocOps(clone(start), diffDoc(start, ann)), diffDoc(start, bo));
    expect(server.blocks.map((x) => x.id)).toEqual(['a', 'b', 'bo1', 'c']);
    expect(docHtml(server)).toContain('One — Ann');
    expect(docHtml(server)).toContain('Three — Bo');
    // Someone reordering meanwhile doesn't lose the new paragraph.
    const re = clone(start); re.blocks.reverse();
    const s2 = applyDocOps(applyDocOps(clone(start), diffDoc(start, re)), diffDoc(start, bo));
    expect(s2.blocks.map((x) => x.id)).toEqual(['c', 'b', 'bo1', 'a']);
  });
});

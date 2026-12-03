// Presentation co-editing operations: diff/apply round trips, undo by diffing back, and two people's changes to
// different fields of the same shape both surviving.
import { describe, it, expect } from 'vitest';
import { diffDeck, applyDeckOps, MASTER } from '../../src/slides/collab';
import { normalizeDeck, deckFromSlides } from '../../src/slides/deck';

let seed = 11;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const int = (n) => Math.floor(rnd() * n);
const clone = (v) => JSON.parse(JSON.stringify(v));
const deck = () => normalizeDeck(deckFromSlides([{ title: 'Plan', body: 'one\ntwo' }, { title: 'Budget', body: 'three' }, { title: 'Next', body: 'four' }]));

function randomEdit(d, n) {
  const sl = d.slides[int(d.slides.length)];
  switch (int(9)) {
    case 0: sl.shapes[0] = { ...sl.shapes[0], x: (sl.shapes[0].x || 0) + 10 }; break;
    case 1: sl.shapes[0] = { ...sl.shapes[0], html: `<p>edit ${n}</p>` }; break;
    case 2: sl.shapes.push({ id: `new${n}`, kind: 'shape', geom: 'rect', x: 5, y: 5, w: 50, h: 50, rot: 0 }); break;
    case 3: if (sl.shapes.length > 1) sl.shapes.splice(1, 1); break;
    case 4: sl.notes = `notes ${n}`; break;
    case 5: d.slides.push({ ...clone(d.slides[0]), id: `slide${n}` }); break;
    case 6: if (d.slides.length > 1) d.slides.splice(int(d.slides.length), 1); break;
    case 7: d.slides.reverse(); break;
    default: d.theme = d.theme === 'office' ? 'facet' : 'office'; d.master.shapes.push({ id: `m${n}`, kind: 'text', x: 1, y: 1, w: 10, h: 10, html: '<p>logo</p>' });
  }
}

describe('presentation co-editing operations', () => {
  it('diff then apply turns one deck into the other, and diffing back undoes it', () => {
    for (let n = 0; n < 300; n++) {
      const a = deck();
      const b = clone(a);
      for (let k = 0; k < 1 + int(4); k++) randomEdit(b, `${n}_${k}`);
      const ops = diffDeck(a, b);
      expect(applyDeckOps(clone(a), ops)).toEqual(b);
      expect(applyDeckOps(clone(b), diffDeck(b, a))).toEqual(a);
    }
  });

  it('one person moves a shape while another edits its text: both changes stay', () => {
    const base = deck();
    const id = base.slides[1].shapes[0].id; const sl = base.slides[1].id;
    const ann = clone(base); ann.slides[1].shapes[0] = { ...ann.slides[1].shapes[0], x: 300 };
    const bo = clone(base); bo.slides[1].shapes[0] = { ...bo.slides[1].shapes[0], html: '<p>New title</p>' };
    const server = applyDeckOps(applyDeckOps(clone(base), diffDeck(base, ann)), diffDeck(base, bo));
    const shape = server.slides[1].shapes.find((s) => s.id === id);
    expect(shape.x).toBe(300);
    expect(shape.html).toBe('<p>New title</p>');
    expect(server.slides[1].id).toBe(sl);
  });

  it('a slide added by one person survives another reordering the deck', () => {
    const base = deck();
    const ann = clone(base); ann.slides.reverse();
    const bo = clone(base); bo.slides.splice(1, 0, { ...clone(base.slides[0]), id: 'bo-slide' });
    const server = applyDeckOps(applyDeckOps(clone(base), diffDeck(base, ann)), diffDeck(base, bo));
    expect(server.slides.map((s) => s.id)).toContain('bo-slide');
    expect(server.slides).toHaveLength(4);
    // master shapes work through the same operations
    const m = clone(base); m.master.shapes.push({ id: 'logo', kind: 'text', html: '<p>x</p>' });
    expect(diffDeck(base, m)).toEqual([{ t: 'addShape', sl: MASTER, id: 'logo', at: m.master.shapes.length - 1, shape: { id: 'logo', kind: 'text', html: '<p>x</p>' } }]);
  });
});

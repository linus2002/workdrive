import { describe, it, expect } from 'vitest';
import { createHistory } from '../../src/slides/history.js';
import { smartArtShapes, scaleForSize, resizeGroup, dragBox, cropRotated, moveLineEnd, lineEnds } from '../../src/slides/convert.js';
import { cropTo } from '../../src/slides/format.js';
import { presetOf } from '../../src/slides/anim.js';
import { transitionXml, readSlideTransition, soundKeyOf } from '../../src/slides/transitions.js';
import { parseXml } from '../../src/slides/xml.js';
import { hfShapes } from '../../src/slides/extras.js';
import { deckFromSlides } from '../../src/slides/deck.js';

const slide = (id, shapes) => ({ id, layout: 'blank', shapes, anims: [] });
const deckOf = (slides) => ({ size: '16:9', theme: 'office', slides });

describe('undo history (H16)', () => {
  it('keeps large media once and shares unchanged slides', () => {
    const video = `data:video/mp4;base64,${'A'.repeat(2_000_000)}`;
    const h = createHistory();
    const d = deckOf([slide('a', [{ id: 'v', kind: 'media', src: video, x: 0 }]), slide('b', [{ id: 't', kind: 'text', html: '<p>x</p>', x: 0 }])]);
    h.reset(d);
    for (let i = 1; i <= 30; i += 1) { d.slides[1].shapes[0].x = i; h.record(d); }
    const st = h.stats();
    expect(st.steps).toBe(31);
    expect(st.bytes).toBeLessThan(200_000); // 30 steps of a deck with a 2 MB video
    const back = h.undo();
    expect(back.deck.slides[1].shapes[0].x).toBe(29);
    expect(back.deck.slides[0].shapes[0].src).toBe(video);
    expect(h.redo().deck.slides[1].shapes[0].x).toBe(30);
  });
  it('is capped by size and by count, dropping the oldest steps', () => {
    const h = createHistory({ steps: 10, bytes: 50_000 });
    const d = deckOf([slide('a', [{ id: 't', kind: 'text', html: '', x: 0 }])]);
    h.reset(d);
    for (let i = 1; i <= 40; i += 1) { d.slides[0].shapes[0].html = `<p>${'y'.repeat(3000)}${i}</p>`; h.record(d); }
    expect(h.stats().steps).toBeLessThanOrEqual(10);
    expect(h.stats().bytes).toBeLessThanOrEqual(60_000);
    let n = 0; while (h.undo()) n += 1;
    expect(n).toBe(h.stats().steps - 1);
  });
  it('ignores steps that change nothing and drops redo after a new change', () => {
    const h = createHistory();
    const d = deckOf([slide('a', [])]);
    h.reset(d);
    expect(h.record(d)).toBe(false);
    d.slides[0].shapes.push({ id: 's' }); h.record(d);
    h.undo();
    d.slides[0].notes = 'n'; h.record(d);
    expect(h.canRedo()).toBe(false);
  });
});

describe('shape geometry', () => {
  it('converts SmartArt to a group of editable shapes (L29)', () => {
    let n = 0; const id = (p) => `${p}${n += 1}`;
    const out = smartArtShapes({ layout: 'process', items: ['Plan', 'Build', 'Ship'], x: 100, y: 100, w: 600, h: 200 }, id);
    const boxes = out.filter((s) => s.geom === 'roundRect');
    expect(boxes.map((s) => s.html)).toEqual(['<p>Plan</p>', '<p>Build</p>', '<p>Ship</p>']);
    expect(new Set(out.map((s) => s.group)).size).toBe(1);
    expect(out.every((s) => s.x >= 100 && s.x + s.w <= 701)).toBe(true);
    for (const l of ['cycle', 'hierarchy', 'list', 'pyramid', 'venn', 'chevron']) expect(smartArtShapes({ layout: l, items: ['a', 'b', 'c'], x: 0, y: 0, w: 400, h: 300 }, id).length).toBeGreaterThanOrEqual(3);
  });
  it('scales content and text for a new slide size (M29)', () => {
    const f = scaleForSize({ w: 1280, h: 720 }, { w: 960, h: 720 }, 'fit');
    const s = f({ kind: 'text', x: 1280 - 200, y: 0, w: 200, h: 100, text: { size: 40 }, html: '<p><span style="font-size: 20pt">a</span></p>' });
    expect(s.x + s.w).toBeLessThanOrEqual(960);
    expect(s.text.size).toBe(30);
    expect(s.html).toContain('font-size: 15pt');
    const m = scaleForSize({ w: 1280, h: 720 }, { w: 960, h: 720 }, 'max')({ kind: 'shape', x: 0, y: 0, w: 1280, h: 720, text: { size: 20 } });
    expect(m.h).toBe(720);
    expect(m.text.size).toBe(20);
  });
  it('resizes a group as one box (M27)', () => {
    const members = [{ id: 'a', x: 0, y: 0, w: 100, h: 50 }, { id: 'b', x: 100, y: 50, w: 100, h: 50 }];
    const nb = dragBox({ x: 0, y: 0, w: 200, h: 100 }, 'se', 200, 100);
    expect(nb).toEqual({ x: 0, y: 0, w: 400, h: 200 });
    expect(resizeGroup(members, { x: 0, y: 0, w: 200, h: 100 }, nb)).toEqual([{ id: 'a', x: 0, y: 0, w: 200, h: 100 }, { id: 'b', x: 200, y: 100, w: 200, h: 100 }]);
  });
  it('crops a rotated picture along its own edges (M28)', () => {
    const pic = { x: 100, y: 100, w: 200, h: 100, rot: 90 };
    // rotated 90°: the picture's right edge is at the bottom on screen; dragging the "e" handle up by 50 crops 50 px
    const c = cropRotated(pic, 'e', 200, 200); // the "e" edge is at (200, 250) on screen; dragged 50 px towards the centre
    expect(c.w).toBe(150);
    expect(c.h).toBe(100);
    expect(Math.round(c.crop.r * 100)).toBe(25);
    expect(cropRotated({ ...pic, rot: 0 }, 'e', 250, 150)).toEqual(cropTo({ ...pic, rot: 0 }, 'e', 250, 150));
  });
  it('moves either end of a line (L25)', () => {
    const l = { kind: 'line', x: 0, y: 0, w: 100, h: 50 };
    expect(lineEnds(l)).toEqual([{ x: 0, y: 0 }, { x: 100, y: 50 }]);
    const m = moveLineEnd(l, 1, -20, 80);
    expect(lineEnds(m)).toEqual([{ x: 0, y: 0 }, { x: -20, y: 80 }]);
    expect(m.flipH).toBe(true);
  });
});

describe('.pptx effect mapping', () => {
  it('maps Float and Split directions to presets both ways (M16)', () => {
    expect(presetOf({ cls: 'entr', effect: 'float', dir: 'up' })).toEqual({ id: 42, sub: 0 });
    expect(presetOf({ cls: 'entr', effect: 'float', dir: 'down' })).toEqual({ id: 47, sub: 0 });
    expect(presetOf({ cls: 'entr', effect: 'split', dir: 'vin' }).sub).toBe(21);
    expect(presetOf({ cls: 'exit', effect: 'split', dir: 'hout' }).sub).toBe(42);
    expect(presetOf({ cls: 'entr', effect: 'fly', dir: 'left' }).sub).toBe(8);
  });
  it('writes 2010+ transitions with a fallback and reads them back (M15)', () => {
    const x = transitionXml({ type: 'gallery', dir: 'left', dur: 1.6 }, { adv: ' advTm="3000"', sound: { rid: 'rId9', name: 'chime.wav' } });
    expect(x).toContain('<mc:Choice xmlns:p14=');
    expect(x).toContain('p14:dur="1600"');
    expect(x).toContain('<p14:gallery dir="l"/>');
    expect(x).toContain('<mc:Fallback><p:transition spd="slow" advTm="3000"><p:fade/>');
    const doc = parseXml(`<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${x}</p:sld>`);
    expect(readSlideTransition(doc.documentElement, soundKeyOf)).toEqual({ type: 'gallery', dir: 'left', dur: 1.6, sound: 'chime', after: 3 });
    expect(transitionXml({ type: 'none' })).toBe('');
  });
});

describe('header & footer per slide (L28)', () => {
  it('a slide’s own settings win over the presentation’s', () => {
    const deck = deckFromSlides([{ title: 'A' }, { title: 'B' }]);
    deck.hf = { footer: 'All', number: false, skipTitle: false };
    deck.slides[1].hf = { footer: 'Only here', number: true, skipTitle: false };
    const size = { w: 1280, h: 720 };
    expect(hfShapes(deck, deck.slides[0], 0, size).map((s) => s.id)).toEqual(['hf-foot']);
    expect(hfShapes(deck, deck.slides[1], 1, size).map((s) => s.html)).toEqual(['<p>Only here</p>', '<p><span class="pp-fld-sn">2</span></p>']);
  });
});

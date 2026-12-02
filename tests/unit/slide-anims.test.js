import { describe, it, expect } from 'vitest';
import {
  EFFECTS, makeAnim, validAnims, paraCount, markParas, buildSequence, sequenceLength, clickCount, keyframes, sequenceCss, timingXml, pathPoint,
} from '../../src/slides/anim';
import { normalizeDeck } from '../../src/slides/deck';

const size = { w: 1280, h: 720 };
const box = (id, extra = {}) => ({ id, kind: 'shape', geom: 'rect', x: 100, y: 100, w: 200, h: 100, rot: 0, html: '', ...extra });
const anim = (shapeId, cls, effect, extra = {}) => ({ ...makeAnim(shapeId, cls, effect), ...extra });

describe('animation catalog', () => {
  it('has entrance, emphasis, exit and motion path effects with defaults', () => {
    expect(Object.keys(EFFECTS)).toEqual(['entr', 'emph', 'exit', 'path']);
    const a = makeAnim('s1', 'entr', 'fly');
    expect(a).toMatchObject({ shapeId: 's1', cls: 'entr', effect: 'fly', dir: 'bottom', start: 'click', dur: 0.5, delay: 0 });
    expect(makeAnim('s1', 'entr', 'fade').dir).toBeUndefined();
  });
  it('drops animations of missing shapes and unknown effects, and clamps timing', () => {
    const shapes = [box('a')];
    const out = validAnims([anim('a', 'entr', 'fade', { dur: 99, delay: -3, start: 'x' }), anim('gone', 'entr', 'fade'), { shapeId: 'a', cls: 'entr', effect: 'nope' }], shapes);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ dur: 60, delay: 0, start: 'click' });
  });
  it('survives normalizeDeck with the slide', () => {
    const d = normalizeDeck({ slides: [{ shapes: [box('a')], anims: [anim('a', 'exit', 'wipe'), anim('b', 'entr', 'fade')] }] });
    expect(d.slides[0].anims.map((a) => a.effect)).toEqual(['wipe']);
  });
});

describe('paragraphs', () => {
  it('counts and tags paragraphs and list items', () => {
    const html = '<p>One</p><ul><li>Two</li><li>Three</li></ul><p class="x">Four</p>';
    expect(paraCount(html)).toBe(4);
    expect(markParas(html)).toBe('<p data-pp-para="0">One</p><ul><li data-pp-para="1">Two</li><li data-pp-para="2">Three</li></ul><p data-pp-para="3" class="x">Four</p>');
    expect(paraCount('<pre>x</pre>')).toBe(0);
  });
});

describe('sequence', () => {
  const slide = (anims, shapes = [box('a'), box('b'), box('c')]) => ({ shapes, anims });
  it('groups by click and times With/After Previous', () => {
    const g = buildSequence(slide([
      anim('a', 'entr', 'fade', { dur: 1 }), anim('b', 'entr', 'fade', { start: 'with', delay: 0.5, dur: 1 }),
      anim('c', 'entr', 'fade', { start: 'after', dur: 2 }), anim('a', 'emph', 'pulse', { dur: 0.5 }),
    ]));
    expect(g).toHaveLength(2);
    expect(g[0].auto).toBe(false);
    expect(g[0].items.map((it) => it.t0)).toEqual([0, 0.5, 1.5]); // After Previous waits for both earlier items
    expect(g[0].end).toBe(3.5);
    expect(g.map((x) => x.num)).toEqual([1, 2]);
    expect(clickCount(g)).toBe(2);
  });
  it('plays animations before the first click automatically', () => {
    const g = buildSequence(slide([anim('a', 'entr', 'fade', { start: 'after' }), anim('b', 'entr', 'fade')]));
    expect(g[0]).toMatchObject({ auto: true, num: 0 });
    expect(g[1].num).toBe(1);
    expect(clickCount(g)).toBe(1);
  });
  it('splits By Paragraph animations into a step per paragraph', () => {
    const s = slide([anim('a', 'entr', 'fly', { seq: 'para' })], [box('a', { kind: 'text', html: '<ul><li>1</li><li>2</li><li>3</li></ul>' })]);
    const g = buildSequence(s);
    expect(g).toHaveLength(3);
    expect(g.map((x) => x.items[0].para)).toEqual([0, 1, 2]);
  });
  it('previews everything back to back', () => {
    const g = buildSequence(slide([anim('a', 'entr', 'fade', { dur: 1 }), anim('b', 'entr', 'fade', { dur: 1 })]), { allAfter: true });
    expect(g).toHaveLength(1);
    expect(sequenceLength(g)).toBe(2);
  });
  it('ignores animations whose shape is gone', () => {
    expect(buildSequence(slide([anim('zzz', 'entr', 'fade')]))).toEqual([]);
  });
});

describe('keyframes and CSS', () => {
  it('flies in from off the slide and exits by reversing the entrance', () => {
    const s = box('a');
    const fly = keyframes(anim('a', 'entr', 'fly', { dir: 'left' }), s, size);
    expect(fly[0][1]).toContain('translate: -308px 0px');
    expect(fly[1][1]).toContain('opacity: 1');
    const out = keyframes(anim('a', 'exit', 'fade'), s, size);
    expect(out[0][1]).toContain('opacity: 1');
    expect(out[out.length - 1][1]).toContain('visibility: hidden');
  });
  it('motion paths end where they say', () => {
    const s = box('a');
    expect(pathPoint(anim('a', 'path', 'lines', { dir: 'down' }), s, size, 1)).toEqual([0, 216]);
    expect(pathPoint(anim('a', 'path', 'lines', { dir: 'left' }), s, size, 1)).toEqual([-320, 0]);
    const loop = pathPoint(anim('a', 'path', 'loop'), s, size, 1);
    expect(Math.abs(loop[0]) + Math.abs(loop[1])).toBeLessThan(1e-6);
  });
  it('hides pending entrances, plays the current click and freezes earlier ones', () => {
    const sl = { shapes: [box('a'), box('b')], anims: [anim('a', 'entr', 'fade'), anim('b', 'entr', 'fade')] };
    const g = buildSequence(sl);
    const at1 = sequenceCss(g, { pos: 1, size });
    expect(at1).toMatch(/\[data-id="a"\]\{animation:ppa-\S+ 0\.5s [^;]*both !important;\}/);
    expect(at1).toMatch(/\[data-id="b"\]\{animation:ppa-\S+ 1s linear 0s 1 normal both paused !important;\}/);
    const at2 = sequenceCss(g, { pos: 2, size });
    expect(at2).toMatch(/\[data-id="a"\]\{animation:ppa-\S+ 0\.001s/);
    const still = sequenceCss(g, { pos: 2, still: true, size });
    expect(still).toMatch(/\[data-id="b"\]\{animation:ppa-\S+ 0\.001s/);
    expect(sequenceCss(g, { pos: 1, offset: 0.6, size })).toMatch(/0\.6s 1 normal both !important/); // waits for the transition
  });
  it('targets paragraphs for By Paragraph', () => {
    const sl = { shapes: [box('a', { kind: 'text', html: '<p>x</p><p>y</p>' })], anims: [anim('a', 'entr', 'fade', { seq: 'para' })] };
    expect(sequenceCss(buildSequence(sl), { pos: 1, size })).toContain('[data-id="a"] [data-pp-para="1"]');
  });
});

describe('.pptx timing', () => {
  const ids = { a: 2, b: 3 };
  const xml = (anims, shapes = [box('a'), box('b')]) => timingXml({ shapes, anims }, { spidOf: (id) => ids[id] ?? null, size });
  it('writes PowerPoint\'s timing tree with presets, triggers and builds', () => {
    const x = xml([anim('a', 'entr', 'fly', { dir: 'left' }), anim('b', 'exit', 'fade', { start: 'after', delay: 0.25 })]);
    expect(x.startsWith('<p:timing><p:tnLst>')).toBe(true);
    expect(x).toContain('presetID="2" presetClass="entr" presetSubtype="8"');
    expect(x).toContain('nodeType="clickEffect"');
    expect(x).toContain('presetClass="exit" presetSubtype="0" fill="hold" grpId="1" nodeType="afterEffect"><p:stCondLst><p:cond delay="250"/>');
    expect(x).toContain('<p:bldP spid="2" grpId="0" animBg="1"/>');
    expect(x).toContain('<p:attrName>style.visibility</p:attrName>');
    // every element that opens is closed
    const opens = (x.match(/<p:[a-zA-Z]+(?=[\s>/])/g) || []).length;
    const selfClosed = (x.match(/<p:[a-zA-Z]+[^>]*\/>/g) || []).length;
    const closes = (x.match(/<\/p:[a-zA-Z]+>/g) || []).length;
    expect(opens - selfClosed).toBe(closes);
  });
  it('starts automatic animations on slide begin and skips shapes not in the file', () => {
    const x = xml([anim('a', 'entr', 'fade', { start: 'with' }), anim('zz', 'entr', 'fade')], [box('a'), box('zz')]);
    expect(x).toContain('<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>');
    expect(x.match(/presetClass=/g)).toHaveLength(1);
    expect(xml([])).toBe('');
  });
  it('writes motion paths in slide fractions', () => {
    const x = xml([anim('a', 'path', 'lines', { dir: 'right' })]);
    expect(x).toContain('presetClass="path"');
    expect(x).toMatch(/path="M 0 0 L [^"]* L 0\.25 0 E"/);
  });
});

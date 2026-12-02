import { describe, it, expect } from 'vitest';
import {
  inches, fromInches, validFill, effectFilter, effectCss, textEffectCss, pictureFilter, validCrop, fullBox, cropImgStyle, cropTo, cropToRatio,
  groupMembers, expandGroups, groupShapes, ungroupShapes, defaultName, scalePath, PICTURE_STYLES,
} from '../../src/slides/format';
import { GEOMS } from '../../src/slides/deck';

describe('units and fills', () => {
  it('converts inches', () => {
    expect(inches(144)).toBe(1.5);
    expect(fromInches(2)).toBe(192);
  });
  it('validates fills', () => {
    expect(validFill('#123456')).toBe('#123456');
    expect(validFill('none')).toBe('none');
    expect(validFill('red')).toBeUndefined();
    expect(validFill({ type: 'gradient', c1: '#000000', c2: '#FFFFFF', angle: -90 })).toEqual({ type: 'gradient', c1: '#000000', c2: '#FFFFFF', angle: 270 });
  });
});

describe('effects', () => {
  it('builds shadow and glow filters (the old shadow flag still works)', () => {
    expect(effectFilter({ shadow: true })).toContain('drop-shadow(3px 4px');
    expect(effectFilter({ fx: { glow: { color: '#FF0000', size: 8 } } })).toContain('rgba(255, 0, 0, 0.75)');
    expect(effectFilter({})).toBe('');
  });
  it('soft edges, reflection and transparency', () => {
    const css = effectCss({ fx: { soft: 10, reflect: true }, alpha: 0.4 });
    expect(css.maskImage).toContain('10px');
    expect(css.WebkitBoxReflect).toContain('below');
    expect(css.opacity).toBe(0.4);
    expect(effectCss({})).toEqual({});
  });
  it('text outline and glow', () => {
    expect(textEffectCss({ stroke: { color: '#00FF00', w: 2 } }).WebkitTextStroke).toBe('2px #00FF00');
    expect(textEffectCss({ tfx: 'shadow' }).textShadow).toContain('rgba(0,0,0,0.4)');
  });
});

describe('pictures', () => {
  it('corrections and recolor', () => {
    expect(pictureFilter({ bright: 20, contrast: -20 })).toBe('brightness(1.2) contrast(0.8)');
    expect(pictureFilter({ sat: 0, recolor: 'sepia' })).toBe('saturate(0) sepia(1)');
    expect(pictureFilter()).toBe('');
  });
  it('crop math keeps the picture in place', () => {
    const s = { x: 100, y: 100, w: 200, h: 100 };
    const c = cropTo(s, 'w', 150, 0);
    expect(c).toMatchObject({ x: 150, w: 150 });
    expect(c.crop.l).toBeCloseTo(0.25);
    const s2 = { ...s, ...c };
    expect(fullBox(s2)).toMatchObject({ x: 100, w: 200 });
    // can't drag past the edge of the picture
    expect(cropTo(s2, 'w', 0, 0)).toMatchObject({ x: 100, w: 200, crop: null });
    const img = cropImgStyle(c.crop);
    expect(img.width).toBe(`${100 / 0.75}%`);
    expect(validCrop({ l: 0.6, r: 0.6 })).toEqual({ l: 0.6, t: 0, r: 0.35, b: 0 });
    expect(validCrop({})).toBe(null);
  });
  it('crops to an aspect ratio, centred', () => {
    const r = cropToRatio({ x: 0, y: 0, w: 400, h: 200 }, 1, 1);
    expect(r).toMatchObject({ x: 100, y: 0, w: 200, h: 200 });
    expect(r.crop).toEqual({ l: 0.25, t: 0, r: 0.25, b: 0 });
  });
  it('has picture styles', () => {
    expect(PICTURE_STYLES.length).toBeGreaterThanOrEqual(6);
    expect(PICTURE_STYLES.find((p) => p.id === 'oval').mask).toBe('ellipse');
  });
});

describe('groups and names', () => {
  const shapes = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
  it('groups at the topmost member and ungroups', () => {
    const g = groupShapes(shapes, ['a', 'c'], 'g1');
    expect(g.map((s) => s.id)).toEqual(['b', 'a', 'c', 'd']);
    expect(groupMembers(g, 'a')).toEqual(['a', 'c']);
    expect(groupMembers(g, 'b')).toEqual(['b']);
    expect(expandGroups(g, ['c', 'd'])).toEqual(['a', 'c', 'd']);
    expect(ungroupShapes(g, ['a', 'c']).some((s) => s.group)).toBe(false);
    expect(groupShapes(shapes, ['a'], 'g')).toBe(shapes);
  });
  it('names objects like the Selection Pane', () => {
    expect(defaultName({ kind: 'shape', geom: 'ellipse' }, 2, GEOMS)).toBe('Oval 3');
    expect(defaultName({ kind: 'image', name: 'Logo' }, 0, GEOMS)).toBe('Logo');
  });
  it('scales shape paths', () => {
    expect(scalePath('M50 0 L100 100 L0 100 Z', 200, 50)).toBe('M100 0 L200 50 L0 50 Z');
  });
});

import { describe, it, expect } from 'vitest';
import { TRANSITIONS, dirsOf, transitionVars, morphPairs, morphCss, transitionChildXml } from '../../src/slides/transitions';
import { normalizeDeck, themeOf, validCustom, SIZES, THEMES } from '../../src/slides/deck';
import { TABLE_STYLES, styleCell } from '../../src/slides/table';
import { paletteColors, transposeCsv } from '../../src/slides/graphics';

describe('transitions', () => {
  it('has PowerPoint-like transitions with directions', () => {
    expect(TRANSITIONS.length).toBeGreaterThanOrEqual(14);
    expect(TRANSITIONS.map(([k]) => k)).toContain('morph');
    expect(dirsOf('push')).toEqual(['bottom', 'left', 'right', 'top']);
    expect(dirsOf('fade')).toBe(null);
    expect(transitionVars({ type: 'push', dir: 'left' })).toMatchObject({ '--tdx': '-100%', '--tdy': '0%' });
    expect(transitionVars({ type: 'wipe', dir: 'top' })['--tclip']).toBe('inset(0 0 100% 0)');
  });
  it('maps to .pptx transition elements', () => {
    expect(transitionChildXml({ type: 'push', dir: 'left' })).toBe('<p:push dir="r"/>');
    expect(transitionChildXml({ type: 'split', dir: 'hin' })).toBe('<p:split orient="horz" dir="in"/>');
    expect(transitionChildXml({ type: 'reveal' })).toBe('<p:fade thruBlk="1"/>');
    expect(transitionChildXml({ type: 'morph' })).toBe('<p:fade/>');
  });
  it('morph matches shapes by name, text, picture and kind', () => {
    const prev = { shapes: [
      { id: 'a', kind: 'text', html: '<p>Hello</p>', x: 0, y: 0, w: 100, h: 50 },
      { id: 'b', kind: 'shape', geom: 'ellipse', x: 0, y: 0, w: 50, h: 50 },
      { id: 'c', kind: 'image', src: 'x', x: 0, y: 0, w: 10, h: 10 },
      { id: 'gone', kind: 'text', html: '<p>Bye</p>', x: 0, y: 0, w: 10, h: 10 },
    ] };
    const cur = { shapes: [
      { id: 'a2', kind: 'text', html: '<p>hello</p>', x: 200, y: 100, w: 200, h: 100 },
      { id: 'b2', kind: 'shape', geom: 'ellipse', x: 300, y: 300, w: 100, h: 100 },
      { id: 'c2', kind: 'image', src: 'x', x: 5, y: 5, w: 10, h: 10 },
      { id: 'new', kind: 'text', html: '<p>New</p>', x: 0, y: 0, w: 10, h: 10 },
    ] };
    const m = morphPairs(prev, cur);
    expect(m.pairs.map((p) => `${p.from.id}>${p.to.id}`)).toEqual(['a>a2', 'c>c2', 'b>b2']);
    expect(m.added.map((s) => s.id)).toEqual(['new']);
    expect(m.removed.map((s) => s.id)).toEqual(['gone']);
    const css = morphCss(m, 1, '.x');
    expect(css).toContain('.x [data-id="a2"]{animation:ppm-0 1s');
    expect(css).toContain('translate:-250px -125px;scale:0.5 0.5');
    expect(css).toContain('.x [data-id="new"]{animation:pp-fade-in');
  });
});

describe('theme, master and sizes', () => {
  it('custom colours and fonts override the theme', () => {
    expect(validCustom({ accent: '#112233', heading: 'Georgia', bg: 'red', body: '<script>' })).toEqual({ accent: '#112233', heading: 'Georgia' });
    const t = themeOf({ theme: 'office', custom: { accent: '#112233', heading: 'Georgia' } });
    expect(t.accent).toBe('#112233');
    expect(t.heading).toBe('Georgia');
    expect(t.body).toBe(THEMES.office.body);
  });
  it('keeps the Slide Master and custom theme through normalizeDeck', () => {
    const d = normalizeDeck({ size: 'a4', custom: { accent: '#112233' }, master: { shapes: [{ id: 'logo', kind: 'text', html: '<p>Acme</p>', ph: 'title' }], bg: '#eeeeee' }, slides: [{ id: 's', shapes: [] }] });
    expect(d.size).toBe('a4');
    expect(SIZES.a4.w).toBe(1040);
    expect(d.master.shapes[0]).toMatchObject({ id: 'logo', ph: null });
    expect(d.master.bg).toBe('#eeeeee');
    expect(d.custom.accent).toBe('#112233');
    expect(normalizeDeck({ slides: [] }).master).toEqual({ shapes: [], bg: null });
  });
});

describe('tables, charts', () => {
  it('table styles give PowerPoint fills for export', () => {
    expect(Object.keys(TABLE_STYLES)).toContain('medium2');
    const theme = THEMES.office;
    expect(styleCell('pp-tbl ts-medium2 tb-hdr tb-band', 0, 0, { rows: 3, cols: 2 }, theme)).toEqual({ fill: theme.accent, color: '#FFFFFF', bold: true });
    expect(styleCell('pp-tbl ts-dark1 tb-band', 1, 0, { rows: 3, cols: 2 }, theme).fill).toBe('#595959');
    expect(styleCell('pp-tbl ts-plain tb-total', 2, 0, { rows: 3, cols: 2 }, theme)).toMatchObject({ fill: null, bold: true });
  });
  it('chart palettes and Switch Row/Column', () => {
    expect(paletteColors('gray', THEMES.office)[0]).toBe('#404040');
    expect(paletteColors('colorful', THEMES.office)[0]).toBe(THEMES.office.accent);
    expect(transposeCsv('a, b, c\nx, 1, 2')).toBe('a, x\nb, 1\nc, 2');
  });
});

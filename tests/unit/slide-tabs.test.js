import { describe, it, expect } from 'vitest';
import {
  variantsOf, applyVariant, validBg, bgCss, ooxmlAngle, validHf, hfShapes, sectionRanges, validSections, inkPath, thinPoints, inkShape, inkHit,
  validUrl, embedUrl, validShow, validCustomShows, showOrder, clock, validComments, contrastRatio, accessibilityIssues, outlineOf,
} from '../../src/slides/extras';
import { THEMES, normalizeDeck, themeOf, shapeText } from '../../src/slides/deck';

const size = { w: 1280, h: 720 };
const slide = (id, extra = {}) => ({ id, layout: 'content', shapes: [], ...extra });

describe('Design', () => {
  it('has four variants per theme, the last dark for light themes and light for dark ones', () => {
    expect(variantsOf('office', THEMES.office)).toHaveLength(4);
    expect(applyVariant('office', THEMES.office, 3).bg).toBe('#1F2328');
    expect(applyVariant('midnight', THEMES.midnight, 3).bg).toBe('#FFFFFF');
    expect(themeOf({ theme: 'office', variant: 1 }).accent).toBe(THEMES.office.accent2);
  });
  it('validates backgrounds and turns them into CSS and OOXML angles', () => {
    expect(validBg('#ff0000')).toBe('#ff0000');
    expect(validBg('red')).toBe(null);
    expect(validBg({ type: 'gradient', c1: '#000000', c2: '#ffffff', angle: 450 })).toEqual({ type: 'gradient', c1: '#000000', c2: '#ffffff', angle: 90 });
    expect(validBg({ type: 'image', src: 'javascript:alert(1)' })).toBe(null);
    expect(bgCss({ type: 'gradient', c1: '#000000', c2: '#ffffff', angle: 180 }, THEMES.office).background).toBe('linear-gradient(180deg, #000000, #ffffff)');
    expect(bgCss(null, THEMES.office).background).toBe('#FFFFFF');
    expect(ooxmlAngle(180)).toBe(90 * 60000); // top to bottom
    expect(ooxmlAngle(90)).toBe(0); // left to right
  });
});

describe('Header & Footer', () => {
  it('adds date, footer and number, skipping the title slide', () => {
    const deck = { hf: { date: true, footer: 'Acme', number: true }, slides: [] };
    const out = hfShapes(deck, slide('a'), 4, size, 'May 1');
    expect(out.map((s) => s.id)).toEqual(['hf-date', 'hf-foot', 'hf-num']);
    expect(out[2].html).toBe('<p><span class="pp-fld-sn">5</span></p>');
    expect(out[0].html).toBe('<p><span class="pp-fld-dt">May 1</span></p>');
    expect(hfShapes(deck, slide('t', { layout: 'title' }), 0, size)).toEqual([]);
    expect(hfShapes({ hf: { footer: '<b>' } }, slide('a'), 0, size)[0].html).toBe('<p>&lt;b&gt;</p>');
    expect(validHf(null)).toEqual({ date: false, dateText: '', number: false, footer: '', skipTitle: true });
  });
});

describe('Sections', () => {
  it('splits the slides into sections, with a default one for slides before the first', () => {
    const deck = { slides: [slide('a'), slide('b'), slide('c'), slide('d')], sections: [{ id: 's2', name: 'Two', first: 'c' }, { id: 's1', name: 'One', first: 'b' }] };
    expect(sectionRanges(deck).map((s) => [s.name, s.start, s.end])).toEqual([['Default Section', 0, 0], ['One', 1, 1], ['Two', 2, 3]]);
    expect(sectionRanges({ slides: deck.slides })).toEqual([]);
    expect(validSections([{ name: 'x', first: 'zz' }, { name: 'y', first: 'a' }, { name: 'dup', first: 'a' }], deck.slides).map((s) => s.name)).toEqual(['y']);
  });
});

describe('Ink', () => {
  it('turns strokes into shapes that can be hit by the eraser', () => {
    const pts = thinPoints([[100, 100], [100.5, 100], [110, 105], [130, 120]]);
    expect(pts).toEqual([[100, 100], [110, 105], [130, 120]]);
    const s = inkShape('i1', pts, { kind: 'pen', color: '#000000', w: 4 });
    expect(s).toMatchObject({ kind: 'ink', x: 97, y: 97 });
    expect(s.stroke.pts[0]).toEqual([3, 3]);
    expect(inkHit(s, 110, 105, 2)).toBe(true);
    expect(inkHit(s, 300, 300, 2)).toBe(false);
    expect(inkPath([[0, 0], [10, 10], [20, 0]])).toBe('M0 0 Q10 10 15 5 L20 0');
  });
});

describe('Links, media and the slide show', () => {
  it('accepts web and email links only', () => {
    expect(validUrl('example.com')).toBe('https://example.com');
    expect(validUrl('me@example.com')).toBe('mailto:me@example.com');
    expect(validUrl('javascript:alert(1)')).toBe(null);
    expect(embedUrl('https://youtu.be/dQw4w9WgXcQ')).toBe('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(embedUrl('https://vimeo.com/76979871')).toBe('https://player.vimeo.com/video/76979871');
    expect(embedUrl('http://example.com/v')).toBe(null);
  });
  it('plays custom shows and skips hidden slides', () => {
    const deck = { slides: [slide('a'), slide('b', { hidden: true }), slide('c')], customShows: [{ id: 'x', name: 'Short', slides: ['c', 'a'] }] };
    expect(showOrder(deck)).toEqual([0, 2]);
    expect(showOrder(deck, { start: 1 })).toEqual([0, 1, 2]);
    expect(showOrder(deck, { custom: 'x' })).toEqual([2, 0]);
    expect(validCustomShows([{ name: 'gone', slides: ['zz'] }], deck.slides)).toEqual([]);
    expect(validShow({ pen: 'red', anims: false, kiosk: 1 })).toEqual({ loop: false, anims: false, timings: true, pen: '#E00000', kiosk: true, narr: true, subs: false });
    expect(clock(65)).toBe('1:05');
    expect(clock(3725)).toBe('1:02:05');
  });
});

describe('Review', () => {
  it('keeps well-formed comments', () => {
    const c = validComments([{ text: ' ', author: 'x' }, { text: 'Hi', author: 'Ann', shapeId: 'gone', replies: [{ text: '' }, { text: 'ok', author: 'Bo' }] }], []);
    expect(c).toHaveLength(1);
    expect(c[0].shapeId).toBeUndefined();
    expect(c[0].replies).toEqual([{ author: 'Bo', at: 0, text: 'ok' }]);
  });
  it('finds accessibility problems', () => {
    const deck = { slides: [
      { id: 'a', shapes: [{ id: 't', ph: 'title', kind: 'text', html: '<p>Same</p>' }, { id: 'p', kind: 'image', alt: '' }, { id: 'x', kind: 'text', html: '<p>faint</p>' }], notes: 'n' },
      { id: 'b', shapes: [{ id: 't2', ph: 'title', kind: 'text', html: '<p>same</p>' }] },
      { id: 'c', shapes: [] },
    ] };
    const issues = accessibilityIssues(deck, { textOf: shapeText, colorOf: (s) => (s.id === 'x' ? '#EEEEEE' : '#000000'), bgOf: () => '#FFFFFF' });
    const kinds = issues.map((i) => `${i.level}:${i.kind}:${i.slide}`);
    expect(kinds).toContain('error:Missing alternative text:0');
    expect(kinds).toContain('error:Missing slide title:2');
    expect(kinds).toContain('warning:Duplicate slide title:1');
    expect(kinds).toContain('warning:Hard-to-read text contrast:0');
    expect(kinds).toContain('tip:Slide without speaker notes:1');
    expect(issues[0].level).toBe('error');
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 0);
  });
});

describe('Outline and saving', () => {
  it('lists titles and body text per slide', () => {
    const deck = { slides: [{ id: 'a', shapes: [{ id: 't', ph: 'title', kind: 'text', html: '<p>Plan</p>' }, { id: 'b', ph: 'body', kind: 'text', html: '<ul><li>One</li><li>Two</li></ul>' }] }] };
    expect(outlineOf(deck, shapeText)[0]).toMatchObject({ title: 'Plan', body: 'One\nTwo', titleId: 't' });
  });
  it('normalizeDeck keeps the new presentation settings', () => {
    const d = normalizeDeck({ theme: 'office', variant: 2, hf: { number: true }, show: { loop: true }, slides: [
      { id: 'a', bg: { type: 'gradient', c1: '#000000', c2: '#ffffff', angle: 90 }, hideGraphics: true, shapes: [{ id: 's', kind: 'ink', stroke: { pts: [[0, 0]], color: '#000000', w: 2 } }], comments: [{ text: 'Hi', author: 'Ann' }], transition: { type: 'fade', after: 5 } },
    ], sections: [{ name: 'Intro', first: 'a' }], customShows: [{ name: 'All', slides: ['a'] }] });
    expect(d.variant).toBe(2);
    expect(d.hf.number).toBe(true);
    expect(d.show.loop).toBe(true);
    expect(d.sections[0].name).toBe('Intro');
    expect(d.customShows[0].slides).toEqual(['a']);
    const s = d.slides[0];
    expect(s.bg.type).toBe('gradient');
    expect(s.hideGraphics).toBe(true);
    expect(s.comments[0].text).toBe('Hi');
    expect(s.transition.after).toBe(5);
    expect(s.shapes[0].kind).toBe('ink');
  });
});

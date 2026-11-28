import { describe, it, expect } from 'vitest';
import { deckFromSlides, deckToSlides, newSlide, applyLayout, layoutShapes, linesToHtml, geomPath, themeDecor, textDefaults, THEMES, LAYOUTS } from '../../src/slides/deck.js';

// .pptx import/export need the browser's DOMParser; they are checked in tests/e2e/run.mjs (and were opened in PowerPoint).
describe('presentation decks', () => {
  it('builds a deck from older title/body slides', () => {
    const deck = deckFromSlides([{ title: 'Kickoff', body: 'Team · 2026' }, { title: 'Agenda', body: '• One\n• Two' }]);
    expect(deck.size).toBe('16:9');
    expect(deck.slides.map((s) => s.layout)).toEqual(['title', 'content']);
    expect(deck.slides[1].shapes[1].html).toBe('<ul><li>One</li><li>Two</li></ul>');
  });
  it('leaves empty placeholders empty (they show prompts)', () => {
    const deck = deckFromSlides([{ title: '', body: '' }]);
    expect(deck.slides[0].shapes.every((s) => s.html === '')).toBe(true);
  });
  it('keeps plain title/body text in step for search and thumbnails', () => {
    const deck = deckFromSlides([{ title: 'Kickoff', body: 'Hello' }, { title: 'Agenda', body: '• One\n• Two' }]);
    const out = deckToSlides(deck); // (in Node the plain-text fallback has no "• "; the browser adds it)
    expect(out[0]).toEqual({ title: 'Kickoff', body: 'Hello' });
    expect(out[1].title).toBe('Agenda');
    expect(out[1].body).toMatch(/^(• )?One\n(• )?Two$/);
  });
  it('changing the layout keeps placeholder text', () => {
    const deck = deckFromSlides([{ title: 'A', body: '' }, { title: 'Agenda', body: '• One' }]);
    const two = applyLayout(deck.slides[1], 'two', deck);
    expect(two.shapes.filter((s) => s.ph)).toHaveLength(3);
    expect(deckToSlides({ slides: [two] })[0]).toMatchObject({ title: 'Agenda', body: expect.stringMatching(/^(• )?One$/) });
    const blank = applyLayout(deck.slides[1], 'blank', deck);
    expect(blank.shapes.map((s) => s.ph)).toEqual([null, null]); // the text survives as text boxes
  });
  it('scales layouts to 4:3', () => {
    expect(layoutShapes('content', { size: '4:3' })[0].w).toBe(828);
    expect(newSlide({ size: '16:9' }, 'blank').shapes).toEqual([]);
  });
  it('turns lines into paragraphs or bullets', () => {
    expect(linesToHtml('a\nb')).toBe('<p>a</p><p>b</p>');
    expect(linesToHtml('- a\n- b <x>')).toBe('<ul><li>a</li><li>b &lt;x&gt;</li></ul>');
    expect(linesToHtml('  ')).toBe('');
  });
  it('has an outline for every non-CSS shape and decorations per theme', () => {
    for (const g of ['triangle', 'star5', 'heart', 'rightArrow', 'chevron']) expect(geomPath(g)).toMatch(/^M/);
    expect(geomPath('rect')).toBeNull();
    expect(themeDecor(THEMES.facet, { size: '16:9' })).toHaveLength(1);
    expect(themeDecor(THEMES.office, { size: '16:9' })).toHaveLength(0);
    expect(Object.keys(LAYOUTS)).toHaveLength(7);
  });
  it('gives placeholders theme fonts and colours', () => {
    const t = THEMES.midnight;
    expect(textDefaults({ ph: 'title', text: {} }, t)).toMatchObject({ font: t.heading, color: '#FFFFFF', size: 24 });
    expect(textDefaults({ kind: 'shape', text: {} }, t)).toMatchObject({ color: '#FFFFFF', align: 'center', valign: 'middle' });
  });
});

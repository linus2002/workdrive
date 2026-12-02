import { describe, it, expect } from 'vitest';
import { textToHtml, joinDoc, splitDoc, toPt, toHex, docHtmlOf, pageInches, DEFAULT_SETUP, hfFill, marginsOf, columnStyle } from '../../src/editor/richText.js';
import { eqToHtml, parseChartData } from '../../src/editor/insertTools.jsx';
import { designVars, designClass } from '../../src/editor/design.js';
import { citeText, biblioEntry, validSources, toRoman } from '../../src/editor/refs.js';

// The DOM-based parts (sanitizing, .docx import/export) are checked in the browser suite (tests/e2e/run.mjs).
describe('rich documents', () => {
  it('turns plain text into paragraphs, a heading and bullet lists', () => {
    const html = textToHtml('Plan\n\nFirst para\nsecond line\n\n• one\n• two <b>');
    expect(html).toBe('<h1>Plan</h1><p>First para<br>second line</p><ul><li>one</li><li>two &lt;b&gt;</li></ul>');
  });
  it('an empty document is one empty paragraph', () => {
    expect(textToHtml('')).toBe('<p><br></p>');
  });
  it('keeps the page setup in the stored wrapper', () => {
    const stored = joinDoc({ size: 'a4', orient: 'landscape', margins: 'narrow' }, '<p>x</p>');
    expect(splitDoc(stored)).toEqual({ setup: { ...DEFAULT_SETUP, size: 'a4', orient: 'landscape', margins: 'narrow' }, body: '<p>x</p>' });
  });
  it('keeps the header and footer (with their fields) in the stored wrapper', () => {
    const setup = { ...DEFAULT_SETUP, header: 'Q3 "Plan" & {TITLE}', headerAlign: 'left', footer: 'Page {PAGE} of {NUMPAGES}', footerAlign: 'right' };
    expect(splitDoc(joinDoc(setup, '<p>x</p>')).setup).toEqual(setup);
    expect(hfFill(setup.footer, { page: 2, pages: 5 })).toBe('Page 2 of 5');
    expect(splitDoc(joinDoc({ ...setup, headerAlign: 'middle' }, '')).setup.headerAlign).toBe('center');
  });
  it('rejects unknown page settings', () => {
    expect(splitDoc(joinDoc({ size: 'huge', orient: 'sideways', margins: 'none' }, '')).setup).toEqual(DEFAULT_SETUP);
  });
  it('builds documents for items without a formatted body', () => {
    expect(docHtmlOf({ content: 'Hello' })).toBe(joinDoc(DEFAULT_SETUP, '<p>Hello</p>'));
  });
  it('swaps page width and height in landscape', () => {
    expect(pageInches({ size: 'letter', orient: 'landscape' })).toEqual({ w: 11, h: 8.5 });
  });
  it('converts CSS lengths to points', () => {
    expect(toPt('16px')).toBe(12);
    expect(toPt('1in')).toBe(72);
    expect(toPt('2em', 10)).toBe(20);
    expect(toPt('x-large')).toBe(18);
    expect(toPt('nonsense')).toBeNull();
  });
  it('converts CSS colours to Word hex', () => {
    expect(toHex('rgb(255, 0, 0)')).toBe('FF0000');
    expect(toHex('#0af')).toBe('00AAFF');
    expect(toHex('navy')).toBe('000080');
    expect(toHex('rgba(0, 0, 0, 0)')).toBeNull();
    expect(toHex('transparent')).toBeNull();
  });
});

describe('References tab', () => {
  const book = { id: 's1', type: 'book', author: 'Smith, Jane; Doe, John', title: 'Remote Work Today', year: '2021', publisher: 'Acme Press', city: 'Boston' };
  it('formats in-text citations per style', () => {
    expect(citeText(book, 'apa', 1)).toBe('(Smith & Doe, 2021)');
    expect(citeText(book, 'mla', 1)).toBe('(Smith and Doe)');
    expect(citeText(book, 'chicago', 1)).toBe('(Smith and Doe 2021)');
    expect(citeText(book, 'ieee', 3)).toBe('[3]');
    expect(citeText({ ...book, author: 'A, B; C, D; E, F' }, 'apa', 1)).toBe('(A et al., 2021)');
    expect(citeText({ id: 'p', placeholder: true, tag: 'Placeholder1' }, 'apa', 1)).toBe('(Placeholder1)');
  });
  it('formats bibliography entries per style', () => {
    expect(biblioEntry(book, 'apa', 1)).toBe('Smith, J., &amp; Doe, J. (2021). <i>Remote Work Today</i>. Acme Press.');
    expect(biblioEntry(book, 'mla', 1)).toBe('Smith, Jane, and John Doe. <i>Remote Work Today</i>. Acme Press, 2021.');
    expect(biblioEntry(book, 'chicago', 1)).toBe('Smith, Jane, and John Doe. 2021. <i>Remote Work Today</i>. Boston: Acme Press.');
    expect(biblioEntry(book, 'ieee', 2)).toBe('[2] J. Smith and J. Doe, <i>Remote Work Today</i>. Boston: Acme Press, 2021.');
    expect(biblioEntry({ ...book, title: '<script>' }, 'apa', 1)).toContain('&lt;script&gt;');
  });
  it('keeps sources and the citation style in the stored wrapper, dropping bad entries', () => {
    const back = splitDoc(joinDoc({ ...DEFAULT_SETUP, citeStyle: 'ieee', sources: [book, { id: 'bad id!', title: 'x' }, { ...book }] }, '')).setup;
    expect(back.citeStyle).toBe('ieee');
    expect(back.sources).toEqual([book]); // the bad id and the duplicate are dropped
    expect(validSources([{ id: 'a', type: 'nope', title: 'T', evil: '<x>' }])).toEqual([{ id: 'a', type: 'book', title: 'T' }]);
  });
  it('numbers endnotes in roman numerals', () => {
    expect([1, 4, 9, 14, 40].map(toRoman)).toEqual(['i', 'iv', 'ix', 'xiv', 'xl']);
  });
});

describe('Layout tab', () => {
  it('keeps custom margins, paper size, columns, line numbers and hyphenation', () => {
    const setup = { ...DEFAULT_SETUP, size: 'custom', sizeCustom: { w: 6, h: 9 }, margins: 'custom', marginsCustom: [1.5, 0.75, 1.25, 0.75], columns: { n: 2, gap: 0.3, line: true }, lineNumbers: 'page', hyphenate: true };
    const back = splitDoc(joinDoc(setup, '<p>x</p>')).setup;
    expect(back).toEqual(setup);
    expect(pageInches(back)).toEqual({ w: 6, h: 9 });
    expect(marginsOf(back)).toEqual([1.5, 0.75, 1.25, 0.75]);
    expect(columnStyle(back)).toEqual({ columnCount: 2, columnGap: '0.3in', columnRule: '1px solid #000' });
  });
  it('clamps layout values and keeps preset margins as presets', () => {
    const back = splitDoc(joinDoc({ ...DEFAULT_SETUP, size: 'custom', sizeCustom: { w: 99, h: -1 }, columns: { n: 9 }, lineNumbers: 'odd' }, '')).setup;
    expect(back.sizeCustom).toEqual({ w: 22, h: 1 });
    expect(back.columns.n).toBe(4);
    expect(back.lineNumbers).toBe('none');
    expect(marginsOf({ margins: 'narrow' })).toEqual([0.5, 0.5, 0.5, 0.5]);
    expect(joinDoc(DEFAULT_SETUP, '')).not.toContain('data-layout');
  });
});

describe('Design tab', () => {
  it('keeps the design in the stored wrapper and drops unknown values', () => {
    const design = { ...DEFAULT_SETUP.design, styleSet: 'shaded', colors: 'red', fonts: 'georgia', spacing: 'double', effects: 'framed', watermark: 'DRAFT "1"', wmLayout: 'horizontal', pageColor: '#fff2cc', border: 'double', borderColor: '#1F4E79' };
    const back = splitDoc(joinDoc({ ...DEFAULT_SETUP, design }, '<p>x</p>')).setup.design;
    expect(back).toEqual({ ...design, pageColor: '#FFF2CC' });
    const bad = splitDoc(joinDoc({ ...DEFAULT_SETUP, design: { styleSet: 'nope', colors: 'x', pageColor: 'red;}', border: 'zig', wmLayout: 'up' } }, '')).setup.design;
    expect(bad).toEqual(DEFAULT_SETUP.design);
  });
  it('leaves documents with the default design unchanged when stored', () => {
    expect(joinDoc(DEFAULT_SETUP, '<p>x</p>')).not.toContain('data-design');
  });
  it('turns a design into page variables and body classes', () => {
    const d = { ...DEFAULT_SETUP.design, colors: 'green', fonts: 'garamond', spacing: 'relaxed', styleSet: 'lines', effects: 'soft' };
    expect(designVars(d)).toMatchObject({ '--doc-h': '#2E5E1F', '--doc-after': '6pt', '--doc-line': '1.5' });
    expect(designVars(d)['--doc-font']).toContain('Garamond');
    expect(designClass(d)).toBe('ss-lines ie-soft');
  });
});

describe('Insert tab content', () => {
  it('turns linear equations into superscripts and subscripts', () => {
    expect(eqToHtml(String.raw`a^2 + b_{n+1} = \pi r^{2}`)).toBe('a<sup>2</sup> + b<sub>n+1</sub> = π r<sup>2</sup>');
  });
  it('reads chart data typed as lines', () => {
    const d = parseChartData('Month, Sales, Costs\nJan, 4, 2\nFeb, 5, x');
    expect(d.categories).toEqual(['Jan', 'Feb']);
    expect(d.series).toEqual([{ name: 'Sales', values: [4, 5] }, { name: 'Costs', values: [2, null] }]);
  });
});

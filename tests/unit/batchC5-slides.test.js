// Slides, batch C (audit 5): objects kept from an opened .pptx labelled in the app language (F1), Reuse Slides and
// other file errors translated (F2), the Presenter View clock in the app's locale (F3), WordArt and Summary Zoom text
// in the app language (F4), tables announced as tables (F5), and a .pptx's search text without "Slide N" headings or
// table-style GUIDs (F6).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { setLanguage } from '../../src/i18n/core.js';
import { shapeAria, extLabel, tableSize } from '../../src/slides/SlideEditor.jsx';
import { makeZip } from '../../src/utils/exporters.js';
import { pptxText, pptxSlides } from '../../src/search/extract.js';

const read = (p) => fs.readFileSync(fileURLToPath(new URL(`../../${p}`, import.meta.url)), 'utf8');
const NEW_KEYS = ['Linked audio', 'Linked video', 'SmartArt graphic', 'Embedded object', '3D model', 'Picture (over 50 MB)', 'Picture ({type})',
  '{r} rows, {c} columns', 'Summary', 'Your text here', 'Chart: {title}', 'Table', 'Object', 'Ink', 'Zoom', 'Picture',
  'The archive is damaged (an entry is cut off).', 'The archive is damaged or unsafe: an entry unpacks to more than it declares.'];

describe('catalog entries', () => {
  it('every new string is in Spanish and Filipino', () => {
    for (const k of NEW_KEYS) { expect(es[k], k).toBeTruthy(); expect(fil[k], k).toBeTruthy(); }
  });
  it('every ZipError message has a translation', () => {
    const msgs = [...read('src/utils/zip.js').matchAll(/ZipError\('([^']+)'/g)].map((m) => m[1]);
    expect(msgs.length).toBeGreaterThan(5);
    for (const m of msgs) { expect(es[m], m).toBeTruthy(); expect(fil[m], m).toBeTruthy(); }
  });
});

describe('in Spanish', () => {
  beforeAll(async () => { await setLanguage('es'); });
  afterAll(async () => { await setLanguage('en'); });

  it('F1: kept objects are labelled in Spanish, on the slide and for screen readers', () => {
    expect(extLabel('SmartArt graphic')).toBe(es['SmartArt graphic']);
    expect(extLabel('Embedded object')).toBe(es['Embedded object']);
    expect(extLabel('Linked video')).toBe(es['Linked video']);
    expect(extLabel('Picture (over 50 MB)')).toBe(es['Picture (over 50 MB)']);
    expect(extLabel('Picture (EMF)')).toBe(es['Picture ({type})'].replace('{type}', 'EMF'));
    expect(extLabel('Chart: Ventas')).toBe(es['Chart: {title}'].replace('{title}', 'Ventas'));
    expect(extLabel('3D model')).toBe(es['3D model']);
    expect(extLabel('')).toBe(es.Object);
    expect(shapeAria({ kind: 'ext', label: 'Embedded object' })).toBe(es['Embedded object']);
    expect(shapeAria({ kind: 'ext', label: 'SmartArt graphic', alt: 'Proceso' })).toBe(`${es['SmartArt graphic']}: Proceso`);
  });
  it('F1: the slide shows the label through extLabel, not the stored English', () => {
    const src = read('src/slides/SlideEditor.jsx');
    expect(src).toContain('<span>{extLabel(s.label)}</span>');
    expect(src).not.toMatch(/s\.label \|\| t\('Object'\)/);
  });

  it('F5: a table is announced as a table with its size', () => {
    const html = '<table><tbody><tr><td>R0C0</td><td>R0C1</td><td>R0C2</td></tr><tr><td colspan="2">a</td><td>b</td></tr></tbody></table>';
    expect(tableSize(html)).toEqual({ rows: 2, cols: 3 });
    const aria = shapeAria({ kind: 'text', html });
    expect(aria).toBe(`${es.Table}, ${es['{r} rows, {c} columns'].replace('{r}', 2).replace('{c}', 3)}`);
    expect(aria).not.toContain(es['Text box']);
    expect(aria).not.toContain('R0C0');
    expect(shapeAria({ kind: 'text', html, alt: 'Precios' })).toMatch(/: Precios$/);
    expect(tableSize('<p>no table</p>')).toBe(null);
    expect(shapeAria({ kind: 'text', html: '<p>Hola</p>' })).toBe(`${es['Text box']}: Hola`);
  });
});

describe('F2, F3, F4: the editor code', () => {
  const src = read('src/slides/SlideEditor.jsx');
  it('F2: file errors are translated (ZipError templates or catalog messages)', () => {
    expect(src).toMatch(/const errText = \(err, fallback\) => \(err\?\.template \? t\(err\.template, err\.vars\) : t\(err\?\.message \|\| fallback\)\)/);
    expect(src).toContain("toast(errText(err, 'Could not read that presentation')");
    expect(src).not.toMatch(/toast\(err\?\.message \|\|/);
    expect(read('src/slides/pptx.js')).toContain("throw new Error(t('This presentation is password-protected.");
  });
  it('F3: the Presenter View clock uses the app\'s locale', () => {
    expect(src).not.toContain('toLocaleTimeString(undefined');
    expect(src).toContain('toLocaleTimeString(currentLocale()');
  });
  it('F4: WordArt and Summary Zoom text come from t()', () => {
    expect(src).not.toContain("'<p>Your text here</p>'");
    expect(src).not.toContain("'<p>Summary</p>'");
    expect(src).toContain("escHtml(t('Your text here'))");
    expect(src).toContain("escHtml(t('Summary'))");
  });
});

describe('F6: a .pptx\'s search text', () => {
  const slide = (body) => `<?xml version="1.0"?><p:sld xmlns:p="p" xmlns:a="a"><p:cSld><p:spTree>${body}</p:spTree></p:cSld></p:sld>`;
  const para = (s) => `<a:p><a:r><a:t>${s}</a:t></a:r></a:p>`;
  const table = `<p:graphicFrame><a:graphic><a:graphicData><a:tbl><a:tblPr firstRow="1"><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr>
    <a:tr><a:tc><a:txBody>${para('R0C0')}</a:txBody></a:tc><a:tc><a:txBody>${para('R0C1')}</a:txBody></a:tc></a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
  const deck = () => makeZip([
    { path: 'ppt/slides/slide1.xml', data: slide(`<p:sp><p:txBody>${para('Welcome')}</p:txBody></p:sp>`) },
    { path: 'ppt/slides/slide2.xml', data: slide(`<p:sp><p:txBody>${para('Prices')}</p:txBody></p:sp>${table}`) },
  ]);
  it('has no "Slide N" headings and no table-style GUID', async () => {
    const text = await pptxText(deck());
    expect(text).not.toMatch(/Slide \d/);
    expect(text).not.toMatch(/5C22544A|\{[0-9A-F-]{36}\}/i);
    expect(text).toContain('Welcome');
    expect(text).toMatch(/Prices[^]*R0C0[^]*R0C1/);
    expect(text).not.toContain('R0C0R0C1'); // cells are kept apart
  });
  it('slide titles and bodies read for previews skip the GUID too', async () => {
    const slides = await pptxSlides(deck());
    expect(slides[1].title).toBe('Prices');
    expect(slides[1].body).not.toMatch(/5C22544A/);
    expect(slides[1].body).toContain('R0C0');
  });
});

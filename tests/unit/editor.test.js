import { describe, it, expect } from 'vitest';
import { textToHtml, joinDoc, splitDoc, toPt, toHex, docHtmlOf, pageInches, DEFAULT_SETUP } from '../../src/editor/richText.js';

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
    expect(splitDoc(stored)).toEqual({ setup: { size: 'a4', orient: 'landscape', margins: 'narrow' }, body: '<p>x</p>' });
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

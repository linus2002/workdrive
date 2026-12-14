// E3: results that spill over several cells (=SEQUENCE(3,2), =ROUND(B2:B5,0)) are seen by everything that reads what
// cells show, not only the grid: CSV export, previews / thumbnails (valuesOf), printing and Find.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { Engine } from '../../src/sheet/formula.js';
import { newSheet, normalizeBook, valuesOf, csvValuesOf, toCsv, printSheet, shownRange, isShownCell } from '../../src/sheet/workbook.js';
import { findCells } from '../../src/sheet/editorOps.js';

const bookOf = (data) => normalizeBook({ sheets: [newSheet('Sheet1', data)] });

describe('spilled results are part of what a sheet shows (E3)', () => {
  it('shownRange covers the spill past the typed cells', () => {
    const book = bookOf([['=SEQUENCE(3,2)']]);
    const e = new Engine(book);
    expect(shownRange(e, book.sheets[0], 0)).toEqual({ rows: 3, cols: 2 });
    expect(isShownCell(e, book.sheets[0], 0, 2, 1)).toBe(true);
    expect(isShownCell(e, book.sheets[0], 0, 3, 0)).toBe(false);
  });

  it('valuesOf (file previews, thumbnails, search text) includes a SEQUENCE spill', () => {
    expect(valuesOf(bookOf([['=SEQUENCE(3,2)']]), 0)).toEqual([['1', '2'], ['3', '4'], ['5', '6']]);
  });

  it('CSV export includes a SEQUENCE spill', () => {
    expect(toCsv(csvValuesOf(bookOf([['=SEQUENCE(3,2)']]), 0))).toBe('1,2\r\n3,4\r\n5,6');
  });

  it('CSV export includes a range formula that spills down (=ROUND(B2:B5,0))', () => {
    const book = bookOf([['Rounded', 'Raw'], ['=ROUND(B2:B5,0)', '1.4'], ['', '2.6'], ['', '3.5'], ['', '4.2']]);
    expect(csvValuesOf(book, 0).map((r) => r[0])).toEqual(['Rounded', '1', '3', '4', '4']);
  });

  it('a spill going right, past the widest typed row, is exported', () => {
    const book = bookOf([['a'], ['=SEQUENCE(1,4)']]);
    expect(valuesOf(book, 0)).toEqual([['a'], ['1', '2', '3', '4']]);
  });

  it('sheets without spills keep their rows as before (no padding)', () => {
    expect(valuesOf(bookOf([['a', 'b', 'c'], ['d']]), 0)).toEqual([['a', 'b', 'c'], ['d']]);
  });

  it('a blocked spill (#SPILL!) adds nothing', () => {
    const book = bookOf([['=SEQUENCE(3)'], [''], ['x']]);
    expect(valuesOf(book, 0)).toEqual([['#SPILL!'], [''], ['x']]);
  });

  it('Find matches spilled values; Replace does not (nothing typed there)', () => {
    const book = bookOf([['=SEQUENCE(3,2)']]);
    const s = book.sheets[0];
    const e = new Engine(book);
    expect(findCells(e, s, 0, { text: '5' })).toEqual([{ r: 2, c: 0 }]);
    expect(findCells(e, s, 0, { text: '5', replace: true })).toEqual([]);
    expect(findCells(e, s, 0, { text: 'SEQUENCE', replace: true })).toEqual([{ r: 0, c: 0 }]);
  });

  it('Find still works on ordinary sheets', () => {
    const book = bookOf([['apple', 'pear'], ['', 'apple pie']]);
    expect(findCells(new Engine(book), book.sheets[0], 0, { text: 'apple' })).toEqual([{ r: 0, c: 0 }, { r: 1, c: 1 }]);
  });
});

describe('printing includes spilled results (E3)', () => {
  const realDocument = globalThis.document;
  afterEach(() => { globalThis.document = realDocument; vi.useRealTimers(); });

  /** A stand-in document: printSheet writes its page into an iframe; this keeps what it wrote. */
  function fakeDocument() {
    const written = [];
    const frameDoc = { open() {}, write(h) { written.push(h); }, close() {}, querySelectorAll: () => [], body: { style: {} } };
    const frame = { setAttribute() {}, style: {}, contentDocument: frameDoc, contentWindow: { addEventListener() {}, focus() {}, print() {} }, remove() {} };
    globalThis.document = { createElement: () => frame, body: { appendChild() {} } };
    return written;
  }

  it('prints every cell of a SEQUENCE spill', () => {
    vi.useFakeTimers();
    const written = fakeDocument();
    printSheet(bookOf([['=SEQUENCE(3,2)']]), 0, 'Test');
    const html = written.join('');
    const cells = [...html.matchAll(/<td[^>]*>([^<]*)<\/td>/g)].map((m) => m[1]);
    expect(cells).toEqual(['1', '2', '3', '4', '5', '6']);
  });
});

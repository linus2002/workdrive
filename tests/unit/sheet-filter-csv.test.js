// Filtered ranges: fill skips the rows a filter hides, Delete Rows deletes only the visible ones (as in Excel).
// CSV export writes General-format numbers in full (100000000001, not 1E+11).
import { describe, it, expect } from 'vitest';
import { Engine } from '../../src/sheet/formula.js';
import { newSheet, normalizeBook, shiftAxis, fillRange, filteredRows, shownRuns, getRaw, setRaw, csvValuesOf, valuesOf, toCsv } from '../../src/sheet/workbook.js';

const bookOf = (data) => normalizeBook({ sheets: [newSheet('Sheet1', data)] });
const regions = () => bookOf([['Region', 'Amount'], ['East', '1'], ['West', '2'], ['East', '3'], ['West', '4'], ['East', '5']]);
const filterEast = (book) => {
  const s = book.sheets[0];
  s.filter = { r1: 0, c1: 0, r2: 5, c2: 1, hide: { 0: ['West'] } };
  return filteredRows(s, new Engine(book), 0);
};
const col = (s, c) => s.data.map((row) => row[c] ?? '');

describe('filtered ranges', () => {
  it('the filter hides the West rows', () => {
    expect([...filterEast(regions())].sort()).toEqual([2, 4]);
  });

  it('fill down over a filtered range leaves the hidden rows alone', () => {
    const book = regions(); const s = book.sheets[0];
    const skip = filterEast(book);
    fillRange(s, { r1: 1, c1: 1, r2: 1, c2: 1 }, { r1: 1, c1: 1, r2: 5, c2: 1 }, skip);
    expect(col(s, 1)).toEqual(['Amount', '1', '2', '1', '4', '1']);
  });

  it('fill down with formulas shifts them to the visible rows they land on', () => {
    const book = bookOf([['x', '=A1*2'], ['y', ''], ['z', ''], ['w', '']]);
    const s = book.sheets[0];
    fillRange(s, { r1: 0, c1: 1, r2: 0, c2: 1 }, { r1: 0, c1: 1, r2: 3, c2: 1 }, new Set([1, 2]));
    expect(col(s, 1)).toEqual(['=A1*2', '', '', '=A4*2']);
  });

  it('fill right skips filtered rows entirely', () => {
    const book = bookOf([['a', ''], ['b', ''], ['c', '']]);
    const s = book.sheets[0];
    fillRange(s, { r1: 0, c1: 0, r2: 2, c2: 0 }, { r1: 0, c1: 0, r2: 2, c2: 1 }, new Set([1]));
    expect(col(s, 1)).toEqual(['a', '', 'c']);
  });

  it('a series continues from the visible source cells only', () => {
    const book = bookOf([['1'], ['99'], ['2'], [''], ['']]);
    const s = book.sheets[0];
    fillRange(s, { r1: 0, c1: 0, r2: 2, c2: 0 }, { r1: 0, c1: 0, r2: 4, c2: 0 }, new Set([1]));
    expect(col(s, 0)).toEqual(['1', '99', '2', '3', '4']);
  });

  it('without a skip set, fill behaves as before', () => {
    const book = regions(); const s = book.sheets[0];
    fillRange(s, { r1: 1, c1: 1, r2: 1, c2: 1 }, { r1: 1, c1: 1, r2: 5, c2: 1 });
    expect(col(s, 1)).toEqual(['Amount', '1', '1', '1', '1', '1']);
  });

  it('clearing the visible cells keeps the West amounts (the audit repro)', () => {
    const book = regions(); const s = book.sheets[0];
    const skip = filterEast(book);
    for (let r = 1; r <= 5; r++) if (!skip.has(r)) setRaw(s, r, 1, '');
    s.filter = null;
    expect(col(s, 1)).toEqual(['Amount', '', '2', '', '4', '']);
  });

  it('shownRuns lists the visible rows as runs from the bottom up', () => {
    expect(shownRuns(1, 5, new Set([2, 4]))).toEqual([{ at: 5, n: 1 }, { at: 3, n: 1 }, { at: 1, n: 1 }]);
    expect(shownRuns(1, 5, new Set([3]))).toEqual([{ at: 4, n: 2 }, { at: 1, n: 2 }]);
    expect(shownRuns(0, 3, new Set())).toEqual([{ at: 0, n: 3 }]);
    expect(shownRuns(1, 2, new Set([1, 2]))).toEqual([]);
  });

  it('Delete Rows on a filtered selection deletes only the visible rows', () => {
    const book = regions();
    const skip = filterEast(book);
    for (const run of shownRuns(1, 5, skip)) shiftAxis(book, 0, 'row', run.at, -run.n);
    const s = book.sheets[0];
    expect(col(s, 0)).toEqual(['Region', 'West', 'West']);
    expect(col(s, 1)).toEqual(['Amount', '2', '4']);
    expect(getRaw(s, 2, 1)).toBe('4');
  });
});

describe('CSV export keeps every digit of General numbers', () => {
  it('writes 100000000001 in full, not 1E+11', () => {
    const book = bookOf([['100000000001', '123456789012345', '0.000000000123', '-98765432109.5']]);
    expect(valuesOf(book, 0)[0][0]).toBe('1E+11'); // what the cell shows
    expect(toCsv(csvValuesOf(book, 0))).toBe('100000000001,123456789012345,1.23e-10,-98765432109.5');
  });

  it('stops at the last row and column holding a value, with every row the same width', () => {
    const one = bookOf([['100000000001', '', '', ''], ['', '', '', ''], ['', '', '', '']]);
    expect(toCsv(csvValuesOf(one, 0))).toBe('100000000001');
    const ragged = bookOf([['a', '', ''], ['', '', 'c'], ['', '', '']]);
    expect(toCsv(csvValuesOf(ragged, 0))).toBe('a,,\r\n,,c');
    expect(csvValuesOf(bookOf([['', '']]), 0)).toEqual([]);
  });

  it('typed numbers keep all their digits; formula results are rounded to 15 digits as in Excel', () => {
    const book = bookOf([['12345678901234567', '=0.1+0.2', '=A1*1']]);
    const row = csvValuesOf(book, 0)[0];
    const big = Number('12345678901234567');
    expect(row[0]).toBe(String(big));
    expect(row[1]).toBe('0.3');
    expect(Number(row[2])).toBe(Number(big.toPrecision(15)));
  });

  it('formatted cells (dates, currency, fixed decimals, text) keep their displayed text', () => {
    const book = bookOf([['45000', '1234.5', '3.14159', 'hello', '=1/0']]);
    const s = book.sheets[0];
    s.fmt['0,0'] = { nf: 'shortDate' };
    s.fmt['0,1'] = { nf: 'currency', dp: 2 };
    s.fmt['0,2'] = { nf: 'general', dp: 2 };
    expect(csvValuesOf(book, 0)[0]).toEqual(valuesOf(book, 0)[0]);
    expect(csvValuesOf(book, 0)[0][0]).toMatch(/\d+\/\d+\/\d{4}/);
  });

  it('negative full-precision numbers are not escaped as formulas', () => {
    const book = bookOf([['-100000000001']]);
    expect(toCsv(csvValuesOf(book, 0))).toBe('-100000000001');
  });
});

import { describe, it, expect } from 'vitest';
import { Engine, shiftFormula, adjustFormula, renameSheetInFormula, parseDateText, colName, colIndex, parseRangeName } from '../../src/sheet/formula.js';
import { display, parseInput, fromExcelFormat, toExcelFormat } from '../../src/sheet/format.js';
import { newSheet, normalizeBook, shiftAxis, fillRange, sortRows, valuesOf, toCsv, patchFmt, effFmt, currentRegion, cfFor } from '../../src/sheet/workbook.js';
import { MAX_ROWS } from '../../src/sheet/formula.js';

const bookOf = (...sheets) => normalizeBook({ sheets: sheets.map(([name, data]) => newSheet(name, data)) });
const val = (book, ref, si = 0) => { const g = parseRangeName(ref); return new Engine(book).value(si, g.r1, g.c1); };

describe('formula engine', () => {
  const book = bookOf(['Sheet1', [
    ['Item', 'Qty', 'Price', 'Total'],
    ['Apple', '3', '1.5', '=B2*C2'],
    ['Pear', '2', '2', '=B3*C3'],
    ['', '', '', '=SUM(D2:D3)'],
  ]], ['Data', [['21']]]);
  it('does arithmetic and SUM over ranges', () => {
    expect(val(book, 'D2')).toBe(4.5);
    expect(val(book, 'D4')).toBe(8.5);
  });
  it('follows Excel precedence', () => {
    const b = bookOf(['S', [['=-2^2', '=2^3^2', '=1+2*3', '=(1+2)*3', '=10%', '="a"&1+1']]]);
    expect(['A1', 'B1', 'C1', 'D1', 'E1', 'F1'].map((r) => val(b, r))).toEqual([4, 64, 7, 9, 0.1, 'a2']);
  });
  it('supports logical, lookup, text and conditional functions', () => {
    const b = bookOf(['S', [
      ['Apple', '3'], ['Pear', '5'], ['Plum', '8'],
      ['=IF(B1>2,"big","small")', '=VLOOKUP("Pear",A1:B3,2,FALSE)', '=COUNTIF(B1:B3,">4")', '=SUMIF(A1:A3,"P*",B1:B3)', '=INDEX(A1:A3,MATCH(8,B1:B3,0))', '=UPPER(LEFT(A1,3))&LEN(A2)', '=IFERROR(1/0,"none")', '=XLOOKUP("Plum",A1:A3,B1:B3)'],
    ]]);
    expect(['A4', 'B4', 'C4', 'D4', 'E4', 'F4', 'G4', 'H4'].map((r) => val(b, r))).toEqual(['big', 5, 2, 13, 'Plum', 'APP4', 'none', 8]);
  });
  it('reports errors and circular references', () => {
    const b = bookOf(['S', [['=1/0', '=A2', '=NOSUCH(1)', '=B1'], ['=A2']]]);
    expect(val(b, 'A1').code).toBe('#DIV/0!');
    expect(val(b, 'A2').code).toBe('#CIRC!');
    expect(val(b, 'C1').code).toBe('#NAME?');
  });
  it('reads other sheets', () => {
    expect(val(bookOf(['A', [['=Data!A1*2']]], ['Data', [['21']]]), 'A1')).toBe(42);
  });
  it('handles dates as serial numbers', () => {
    expect(parseDateText('11/28/2026')).toBe(46354);
    expect(parseDateText('2026-11-28')).toBe(46354);
    expect(val(bookOf(['S', [['=DATE(2026,11,28)', '=YEAR(A1)', '=EOMONTH(A1,0)-A1']]]), 'C1')).toBe(2);
  });
});

describe('references', () => {
  it('names columns', () => {
    expect([colName(0), colName(25), colName(26), colName(701)]).toEqual(['A', 'Z', 'AA', 'ZZ']);
    expect(colIndex('AA')).toBe(26);
  });
  it('shifts relative references when copied, keeping $ ones', () => {
    expect(shiftFormula('=SUM($A1:B$2)+C3', 2, 1)).toBe('=SUM($A3:C$2)+D5');
    expect(shiftFormula('=A1', -1, 0)).toBe('=#REF!');
  });
  it('moves references when rows are inserted or deleted', () => {
    const o = { formulaSheet: 'S', sheetName: 'S', axis: 'row' };
    expect(adjustFormula('=SUM(A1:A10)+B5', { ...o, at: 2, count: 3 })).toBe('=SUM(A1:A13)+B8');
    expect(adjustFormula('=SUM(A1:A10)+B5', { ...o, at: 2, count: -3 })).toBe('=SUM(A1:A7)+#REF!');
    expect(adjustFormula('=Other!A5', { ...o, at: 0, count: 2 })).toBe('=Other!A5');
  });
  it('follows renamed sheets', () => {
    expect(renameSheetInFormula('=Old!A1+A1', 'Old', 'New Name')).toBe("='New Name'!A1+A1");
  });
});

describe('number formats and typed input', () => {
  it('formats numbers like Excel', () => {
    expect(display(1234.5, { nf: 'currency', dp: 2 }).text).toBe('$1,234.50');
    expect(display(-1234.5, { nf: 'accounting', dp: 2 })).toMatchObject({ text: '(1,234.50)', prefix: '$' });
    expect(display(0.256, { nf: 'percent', dp: 1 }).text).toBe('25.6%');
    expect(display(46354, { nf: 'shortDate' }).text).toBe('11/28/2026');
    expect(display(1.25, { nf: 'fraction' }).text).toBe('1 1/4');
    expect(display(1 / 3, {}).text).toBe('0.333333333'); // Excel's General: 11 characters in a standard-width cell
  });
  it('recognises typed percentages, currency, thousands and dates', () => {
    expect(parseInput('12%')).toEqual({ raw: '0.12', fmt: { nf: 'percent', dp: 0 } });
    expect(parseInput('$1,250.5')).toEqual({ raw: '1250.5', fmt: { nf: 'currency', dp: 2 } });
    expect(parseInput('1,200')).toMatchObject({ raw: '1200', fmt: { nf: 'number', sep: true } });
    expect(parseInput('11/28/2026')).toEqual({ raw: '46354', fmt: { nf: 'shortDate' } });
    expect(parseInput("'00123")).toEqual({ raw: '00123', fmt: { nf: 'text', q: true } });
    expect(parseInput('=a1')).toEqual({ raw: '=a1' });
  });
  it('maps to and from Excel format codes', () => {
    expect(fromExcelFormat(14)).toEqual({ nf: 'shortDate' });
    expect(fromExcelFormat(164, '"$"#,##0.00')).toEqual({ nf: 'currency', dp: 2 });
    expect(fromExcelFormat(10)).toEqual({ nf: 'percent', dp: 2 });
    expect(toExcelFormat({ nf: 'percent', dp: 0 })).toEqual({ id: 9 });
  });
});

describe('workbook operations', () => {
  it('inserts rows and keeps formulas, formats and other sheets pointing at the same cells', () => {
    const b = bookOf(['S', [['1'], ['2'], ['=SUM(A1:A2)']]], ['T', [['=S!A3']]]);
    patchFmt(b.sheets[0], { r1: 1, c1: 0, r2: 1, c2: 0 }, { b: true });
    shiftAxis(b, 0, 'row', 1, 2);
    expect(b.sheets[0].data.map((r) => r[0] ?? '')).toEqual(['1', '', '', '2', '=SUM(A1:A4)']);
    expect(b.sheets[1].data[0][0]).toBe('=S!A5');
    expect(effFmt(b.sheets[0], 3, 0).b).toBe(true);
  });
  it('formats whole columns once', () => {
    const s = newSheet('S');
    patchFmt(s, { r1: 0, c1: 2, r2: MAX_ROWS - 1, c2: 2 }, { fill: '#FF0000' });
    expect(Object.keys(s.fmt)).toHaveLength(0);
    expect(effFmt(s, 500, 2).fill).toBe('#FF0000');
  });
  it('fills series, lists and formulas', () => {
    const s = newSheet('S', [['1', 'Jan', 'Item 1', '=A1*2'], ['3']]);
    fillRange(s, { r1: 0, c1: 0, r2: 1, c2: 0 }, { r1: 0, c1: 0, r2: 3, c2: 0 });
    fillRange(s, { r1: 0, c1: 1, r2: 0, c2: 3 }, { r1: 0, c1: 1, r2: 2, c2: 3 });
    expect(s.data.map((r) => r.slice(0, 4))).toEqual([['1', 'Jan', 'Item 1', '=A1*2'], ['3', 'Feb', 'Item 2', '=A2*2'], ['5', 'Mar', 'Item 3', '=A3*2'], ['7']]);
  });
  it('sorts rows (blanks last) and finds the data region', () => {
    const b = bookOf(['S', [['Name', 'N'], ['b', '2'], ['', ''], ['a', '10']]]);
    const s = b.sheets[0];
    expect(currentRegion(s, 1, 0)).toEqual({ r1: 0, c1: 0, r2: 1, c2: 1 }); // a blank row ends the region, as in Excel
    sortRows(s, new Engine(b), 0, { r1: 1, c1: 0, r2: 3, c2: 1 }, 1, true);
    expect(s.data.slice(1).map((r) => r[0] ?? '')).toEqual(['a', 'b']); // the blank row sorted last and was trimmed
  });
  it('applies conditional formatting rules', () => {
    const b = bookOf(['S', [['5'], ['50'], ['5']]]);
    const s = b.sheets[0];
    s.cf.push({ id: 'g', range: { r1: 0, c1: 0, r2: 2, c2: 0 }, type: 'gt', a: '10', style: 'green' }, { id: 'd', range: { r1: 0, c1: 0, r2: 2, c2: 0 }, type: 'dup', style: 'red' });
    const e = new Engine(b);
    const memo = new Map();
    expect(cfFor(s, e, 0, 1, 0, memo)).toMatchObject({ fill: '#C6EFCE' });
    expect(cfFor(s, e, 0, 0, 0, memo)).toMatchObject({ fill: '#FFC7CE' });
  });
  it('produces displayed values and CSV', () => {
    const b = bookOf(['S', [['Name', 'Amount'], ['Ann, Jr.', '=2*3']]]);
    patchFmt(b.sheets[0], { r1: 1, c1: 1, r2: 1, c2: 1 }, { nf: 'currency', dp: 2 });
    expect(valuesOf(b)).toEqual([['Name', 'Amount'], ['Ann, Jr.', '$6.00']]);
    expect(toCsv(valuesOf(b))).toBe('Name,Amount\r\n"Ann, Jr.",$6.00');
  });
});

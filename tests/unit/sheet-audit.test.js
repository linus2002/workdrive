// Pre-pilot audit fixes for the spreadsheet editor: array arithmetic, new functions, spills, dates, General
// format fitting, typed input, header detection and sheet deletion.
import { describe, it, expect } from 'vitest';
import { Engine, parseRangeName, deleteSheetInFormula, dateToSerial, serialToDate } from '../../src/sheet/formula.js';
import { display, parseInput, fitGeneral, autoDateFormat, fromExcelFormat, toExcelFormat } from '../../src/sheet/format.js';
import { newSheet, normalizeBook, looksLikeHeader, deleteSheetAt, renameSheet, xlsxExportGaps } from '../../src/sheet/workbook.js';

const bookOf = (...sheets) => normalizeBook({ sheets: sheets.map(([name, data]) => newSheet(name, data)) });
const val = (book, ref, si = 0) => { const g = parseRangeName(ref); return new Engine(book).value(si, g.r1, g.c1); };
const one = (formula, rows = []) => val(bookOf(['S', [...rows, [formula]]]), `A${rows.length + 1}`);

describe('array arithmetic on ranges (H12)', () => {
  const rows = [['1', '10'], ['2', '20'], ['3', '30']];
  it('works element by element inside functions', () => {
    expect(one('=SUM(A1:A3*2)', rows)).toBe(12);
    expect(one('=SUMPRODUCT((A1:A3>1)*B1:B3)', rows)).toBe(50);
    expect(one('=SUMPRODUCT(--(A1:A3>1),B1:B3)', rows)).toBe(50);
    expect(one('=SUM(A1:A3*B1:B3)', rows)).toBe(140);
    expect(one('=SUM(IF(A1:A3>=2,B1:B3,0))', rows)).toBe(50);
    expect(one('=MAX(A1:A3+B1:B3)', rows)).toBe(33);
  });
  it('still treats single cells as before', () => {
    expect(one('=A1*2+B2', rows)).toBe(22);
  });
});

describe('new functions (H31)', () => {
  it('INDIRECT and OFFSET', () => {
    const b = bookOf(['S', [['1', '2'], ['3', '4'], ['=INDIRECT("B2")', '=SUM(INDIRECT("A1:B2"))', '=SUM(OFFSET(A1,0,0,2,2))', '=OFFSET(A1,1,1)', '=INDIRECT("Other!A1")']]], ['Other', [['99']]]);
    expect(['A3', 'B3', 'C3', 'D3', 'E3'].map((r) => val(b, r))).toEqual([4, 10, 10, 4, 99]);
    expect(one('=INDIRECT("nonsense!!")').code).toBe('#REF!');
  });
  it('LOOKUP, SWITCH', () => {
    const rows = [['1', 'a'], ['5', 'b'], ['9', 'c']];
    expect(one('=LOOKUP(6,A1:A3,B1:B3)', rows)).toBe('b');
    expect(one('=LOOKUP(9,A1:B3)', rows)).toBe('c');
    expect(one('=SWITCH(2,1,"one",2,"two","other")')).toBe('two');
    expect(one('=SWITCH(7,1,"one","other")')).toBe('other');
    expect(one('=SWITCH(7,1,"one")').code).toBe('#N/A');
  });
  it('DATEDIF, WORKDAY', () => {
    const d = (y, m, dd) => dateToSerial(y, m, dd);
    expect(one(`=DATEDIF(${d(2020, 1, 15)},${d(2026, 3, 10)},"Y")`)).toBe(6);
    expect(one(`=DATEDIF(${d(2020, 1, 15)},${d(2026, 3, 10)},"M")`)).toBe(73);
    expect(one(`=DATEDIF(${d(2020, 1, 15)},${d(2026, 3, 10)},"YM")`)).toBe(1);
    expect(one(`=DATEDIF(${d(2026, 1, 1)},${d(2026, 3, 1)},"D")`)).toBe(59);
    expect(one(`=DATEDIF(${d(2026, 3, 1)},${d(2026, 1, 1)},"D")`).code).toBe('#NUM!');
    // Fri 2026-11-27 + 1 workday = Mon 2026-11-30; + 5 = Fri 2026-12-04
    expect(one(`=WORKDAY(${d(2026, 11, 27)},1)`)).toBe(d(2026, 11, 30));
    expect(one(`=WORKDAY(${d(2026, 11, 27)},5)`)).toBe(d(2026, 12, 4));
    expect(one(`=WORKDAY(${d(2026, 11, 30)},-1)`)).toBe(d(2026, 11, 27));
  });
  it('AVERAGEIFS, MAXIFS, MINIFS', () => {
    const rows = [['East', '10'], ['West', '20'], ['East', '30'], ['East', '5']];
    expect(one('=AVERAGEIFS(B1:B4,A1:A4,"East")', rows)).toBe(15);
    expect(one('=MAXIFS(B1:B4,A1:A4,"East",B1:B4,"<30")', rows)).toBe(10);
    expect(one('=MINIFS(B1:B4,A1:A4,"East")', rows)).toBe(5);
  });
  it('UNIQUE, FILTER and SEQUENCE spill into the cells below', () => {
    const b = bookOf(['S', [
      ['East', '10', '=UNIQUE(A1:A4)', '=FILTER(B1:B4,B1:B4>10)', '=SEQUENCE(2,2,5)', '', '=SUM(D1:D5)'],
      ['West', '20'], ['East', '30'], ['North', '5'],
    ]]);
    const e = new Engine(b);
    expect([0, 1, 2, 3].map((r) => e.value(0, r, 2))).toEqual(['East', 'West', 'North', null]);
    expect([0, 1, 2].map((r) => e.value(0, r, 3))).toEqual([20, 30, null]);
    expect([[0, 4], [0, 5], [1, 4], [1, 5]].map(([r, c]) => e.value(0, r, c))).toEqual([5, 6, 7, 8]);
    expect(e.value(0, 0, 6)).toBe(50);
    // A filled cell in the way: #SPILL!
    const blocked = bookOf(['S', [['=SEQUENCE(3)'], ['', ''], ['x']]]);
    expect(val(blocked, 'A1').code).toBe('#SPILL!');
  });
});

describe('dates (M10, M11)', () => {
  it('EDATE stops at month end; EOMONTH agrees', () => {
    const jan31 = dateToSerial(2026, 1, 31);
    expect(serialToDate(one(`=EDATE(${jan31},1)`))).toMatchObject({ y: 2026, m: 2, d: 28 });
    expect(serialToDate(one(`=EDATE(${dateToSerial(2024, 1, 31)},1)`))).toMatchObject({ y: 2024, m: 2, d: 29 });
    expect(serialToDate(one(`=EDATE(${jan31},-2)`))).toMatchObject({ y: 2025, m: 11, d: 30 });
    expect(serialToDate(one(`=EOMONTH(${jan31},1)`))).toMatchObject({ y: 2026, m: 2, d: 28 });
  });
  it('picks a date format for formulas that return dates', () => {
    expect(autoDateFormat('=TODAY()')).toEqual({ nf: 'shortDate' });
    expect(autoDateFormat('=EDATE(A1,3)')).toEqual({ nf: 'shortDate' });
    expect(autoDateFormat('=NOW()')).toEqual({ nf: 'dateTime' });
    expect(autoDateFormat('=SUM(A1:A3)')).toBe(null);
    expect(autoDateFormat('=YEAR(TODAY())')).toBe(null);
    expect(display(dateToSerial(2026, 3, 5) + 0.5, { nf: 'dateTime' }).text).toBe('3/5/2026 12:00');
    expect(fromExcelFormat(22)).toEqual({ nf: 'dateTime' });
    expect(toExcelFormat({ nf: 'dateTime' })).toEqual({ id: 22 });
  });
});

describe('General format fits the column (H13)', () => {
  const chars = (n) => (t) => t.length <= n; // a pretend column that fits n characters
  it('rounds decimals instead of showing ####', () => {
    expect(fitGeneral(1 / 3, chars(9))).toBe('0.3333333');
    expect(fitGeneral(-536.8216230121, chars(9))).toBe('-536.8216');
    expect(fitGeneral(46358.6234, chars(8))).toBe('46358.62');
    expect(fitGeneral(12, chars(9))).toBe('12');
  });
  it('switches big numbers to scientific, and gives up only when nothing fits', () => {
    expect(fitGeneral(123456789012, chars(9))).toBe('1.235E+11');
    expect(fitGeneral(123456, chars(3))).toBe(null);
  });
});

describe('typed input (M47)', () => {
  it('understands accounting negatives, fractions, dates without a year, times, money and percents', () => {
    expect(parseInput('(500)')).toMatchObject({ raw: '-500' });
    expect(parseInput('(1,200.50)')).toMatchObject({ raw: '-1200.5' });
    const y = new Date().getFullYear();
    expect(parseInput('1/2')).toEqual({ raw: String(dateToSerial(y, 1, 2)), fmt: { nf: 'shortDate' } });
    expect(parseInput('0 1/2')).toEqual({ raw: '0.5', fmt: { nf: 'fraction' } });
    expect(parseInput('2 3/4')).toEqual({ raw: '2.75', fmt: { nf: 'fraction' } });
    expect(parseInput('9:30')).toEqual({ raw: String(9.5 / 24), fmt: { nf: 'time' } });
    expect(parseInput('$1,200')).toEqual({ raw: '1200', fmt: { nf: 'currency', dp: 0 } });
    expect(parseInput('15%')).toEqual({ raw: '0.15', fmt: { nf: 'percent', dp: 0 } });
    expect(parseInput('13/2').raw).toBe('13/2'); // not a date: stays text
  });
});

describe('header detection (H11)', () => {
  it('treats a text first row over numbers as headers even with blanks', () => {
    const b = bookOf(['S', [['Name', '', 'Amount'], ['b', '', '5'], ['a', '', '7']]]);
    expect(looksLikeHeader(new Engine(b), b.sheets[0], 0, { r1: 0, c1: 0, r2: 2, c2: 2 })).toBe(true);
  });
  it('does not treat a numeric first row as headers', () => {
    const b = bookOf(['S', [['3', 'x'], ['1', 'y']]]);
    expect(looksLikeHeader(new Engine(b), b.sheets[0], 0, { r1: 0, c1: 0, r2: 1, c2: 1 })).toBe(false);
  });
});

describe('deleting and renaming sheets (M46)', () => {
  it('turns references to a deleted sheet into #REF!', () => {
    expect(deleteSheetInFormula('=SUM(Data!A1:A3)+Other!B2+A1', 'Data')).toBe('=SUM(#REF!)+Other!B2+A1');
    const b = bookOf(['Main', [['=Data!A1*2', "='My Data'!A1"]]], ['Data', [['21']]], ['My Data', [['3']]]);
    deleteSheetAt(b, 1);
    expect(b.sheets.map((s) => s.name)).toEqual(['Main', 'My Data']);
    expect(b.sheets[0].data[0][0]).toBe('=#REF!*2');
    expect(val(b, 'A1').code).toBe('#REF!');
    renameSheet(b, 1, 'Numbers');
    expect(b.sheets[0].data[0][1]).toBe('=Numbers!A1');
    expect(val(b, 'B1')).toBe(3);
  });
});

describe('xlsx export notice (B9)', () => {
  it('lists what a download leaves out', () => {
    const b = bookOf(['S', [['1']]]);
    expect(xlsxExportGaps(b)).toEqual([]);
    b.sheets[0].ink = [{ id: 'i', pts: [] }];
    b.sheets[0].objects = [{ id: 'o', type: 'icon', icon: 'Star' }];
    expect(xlsxExportGaps(b)).toEqual(expect.arrayContaining(['ink drawings', 'icons']));
  });
});

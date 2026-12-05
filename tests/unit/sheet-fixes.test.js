// Spreadsheet fixes from the pre-launch audit: long formula chains, ranges past the used area, Excel-compatible
// functions and formats, CSV safety, co-editing transforms, structure changes and .xlsx import / export.
import { describe, it, expect } from 'vitest';
import { Engine, parsed, formulaProblem, quoteSheet, renameSheetInFormula, adjustFormula, toFileFormula, fromFileFormula, moveRefsInFormula, numText } from '../../src/sheet/formula.js';
import { display, parseInput, editText } from '../../src/sheet/format.js';
import { newSheet, normalizeBook, shiftAxis, sortRows, valuesOf, toCsv, setRaw, patchFmt, visibleActive } from '../../src/sheet/workbook.js';
import { transformOp, transformOps, applyOps, ensureSheetIds, diffBook, invertOps, copyBook } from '../../src/sheet/collab.js';
import { recordChanges, cellChanges } from '../../src/sheet/review.js';

const bookOf = (...sheets) => normalizeBook({ sheets: sheets.map(([name, data]) => newSheet(name, data)) });
const show = (v) => (v && v.code ? v.code : v);
/** Value of the formula in A1, with `data` from row 2 down. */
const ev = (formula, data = []) => show(new Engine(bookOf(['Sheet1', [[formula], ...data]])).value(0, 0, 0));

describe('long chains of formulas', () => {
  it('a 20,000-row running balance with its total at the top calculates (no stack overflow, no #VALUE!)', () => {
    const N = 20000;
    const d = [['Amount', 'Balance', `=B${N + 1}`], ['10', '=A2']];
    for (let r = 3; r <= N + 1; r++) d.push(['10', `=B${r - 1}+A${r}`]);
    const book = bookOf(['Ledger', d]);
    const e = new Engine(book);
    expect(e.value(0, 0, 2)).toBe(10 * N);
    let bad = 0;
    for (let r = 1; r <= N; r++) if (typeof e.value(0, r, 1) !== 'number') bad++;
    expect(bad).toBe(0);
    // A fresh engine reading top-down (as the grid does) sees numbers too: no parse result was poisoned.
    const e2 = new Engine(book);
    expect(e2.value(0, N, 1)).toBe(10 * N);
    expect(parsed(`B${N - 1}+A${N}`)).not.toBeNull();
  });
  it('a long chain through ranges (=SUM of the previous cell) calculates', () => {
    const N = 5000;
    const d = [['1']];
    for (let r = 2; r <= N; r++) d.push([`=SUM(A${r - 1}:A${r - 1})+1`]);
    expect(new Engine(bookOf(['S', d])).value(0, N - 1, 0)).toBe(N);
  });
  it('MAX / MIN of more than 125,000 numbers work', () => {
    const d = [];
    for (let i = 0; i < 200000; i++) d.push([String(i)]);
    d[0].push('=MAX(A1:A200000)', '=MIN(A1:A200000)');
    const e = new Engine(bookOf(['S', d]));
    expect(e.value(0, 0, 1)).toBe(199999);
    expect(e.value(0, 0, 2)).toBe(0);
  });
  it('recording a 200,000-cell edit for Show Changes works', () => {
    const d = [];
    for (let i = 0; i < 20000; i++) d.push(Array.from({ length: 10 }, (_, j) => String(i * j + 1)));
    const b = bookOf(['S', d]);
    const before = copyBook(b);
    for (const row of b.sheets[0].data) row.fill('');
    expect(() => recordChanges(b, cellChanges(before.sheets, b), 'me')).not.toThrow();
    expect(b.changes.at(-1).count).toBe(200000);
  });
});

describe('ranges keep their size past the used area', () => {
  it('ROWS, COLUMNS, COUNTBLANK, COUNTIF "" and INDEX see the whole range', () => {
    const e = new Engine(bookOf(['S', [['1', '=ROWS(A1:A100)', '=COUNTBLANK(A1:A100)', '=INDEX(A1:A100,50)', '=COUNTIF(A1:A10,"")', '=ROWS(A:A)', '=COLUMNS(1:1)']]]));
    expect([1, 2, 3, 4, 5, 6].map((c) => show(e.value(0, 0, c)))).toEqual([100, 99, 0, 9, 1048576, 16384]);
  });
  it('element-wise maths over sheets with different used sizes works', () => {
    const d1 = Array.from({ length: 10 }, () => ['1']); const d2 = Array.from({ length: 5 }, () => ['2']);
    d1[0].push('=SUM(A1:A10*Other!A1:A10)');
    expect(new Engine(bookOf(['S', d1], ['Other', d2])).value(0, 0, 1)).toBe(10);
  });
});

describe('Excel-compatible functions', () => {
  it('criteria: "<>5" counts blanks and text, dates in criteria are dates', () => {
    expect(ev('=COUNTIF(A2:A6,"<>5")', [['5'], ['6'], [''], ['x'], ['5']])).toBe(3);
    expect(ev('=COUNTIF(A2:A4,">=1/1/2024")', [['45292'], ['45000'], ['45300']])).toBe(2);
  });
  it('comparisons and number-to-text use 15 significant digits', () => {
    expect(ev('=0.1+0.2=0.3')).toBe(true);
    expect(ev('=1/3&""')).toBe('0.333333333333333');
    expect(ev('=123456789012&""')).toBe('123456789012');
    expect(numText(1e20)).toBe('1E+20');
  });
  it('TEXT: minutes after hours, AM/PM, sections', () => {
    expect(ev('=TEXT(0.5+TIME(13,45,0),"hh:mm")')).toBe('01:45');
    expect(ev('=TEXT(45000,"h:mm AM/PM")')).toBe('12:00 AM');
    expect(ev('=TEXT(45292.75,"yyyy-mm-dd hh:mm:ss")')).toBe('2024-01-01 18:00:00');
    expect(ev('=TEXT(1234.567,"#,##0.00")')).toBe('1,234.57');
    expect(ev('=TEXT(-5,"0;(0)")')).toBe('(5)');
    expect(ev('=TEXT(1.5,"[h]:mm")')).toBe('36:00');
  });
  it('WEEKDAY return types, XLOOKUP modes, INDEX row / column 0, IFERROR over arrays', () => {
    expect(ev('=WEEKDAY(45292,2)')).toBe(1);
    expect(ev('=WEEKDAY(45292,3)')).toBe(0);
    expect(ev('=WEEKDAY(45292,16)')).toBe(3);
    const t = [['1', 'x'], ['2', 'y'], ['3', 'z']];
    expect(ev('=XLOOKUP(2.5,A2:A4,B2:B4,"none",-1)', t)).toBe('y');
    expect(ev('=XLOOKUP(2.5,A2:A4,B2:B4,"none",1)', t)).toBe('z');
    expect(ev('=XLOOKUP(9,A2:A4,B2:B4)', t)).toBe('#N/A');
    expect(ev('=XLOOKUP("b*",A2:A4,B2:B4)', [['a', '1'], ['bb', '2']])).toBe('#N/A'); // wildcards only with match_mode 2
    expect(ev('=XLOOKUP("b*",A2:A4,B2:B4,,2)', [['a', '1'], ['bb', '2']])).toBe(2);
    expect(ev('=XLOOKUP(3,A2:A4,B2:B4,,,-1)', [['3', 'x'], ['2', 'y'], ['3', 'z']])).toBe('z');
    expect(ev('=SUM(INDEX(A2:B3,0,2))', [['1', '10'], ['2', '20']])).toBe(30);
    expect(ev('=SUM(IFERROR(A2:A3/B2:B3,0))', [['1', '1'], ['2', '0']])).toBe(1);
  });
  it('dates: the 1900 leap-year bug, DATE with short years, bounded workdays', () => {
    expect(ev('=YEAR(1)')).toBe(1900);
    expect(ev('=DAY(59)')).toBe(28);
    expect(ev('=DAY(60)')).toBe(29);
    expect(ev('=DATE(100,1,1)')).toBe(36526);
    expect(ev('=DATE(2024,1,1)')).toBe(45292);
    expect(ev('=DATEDIF(DATE(2024,1,31),DATE(2024,3,1),"MD")')).toBe(1);
    expect(ev('=WORKDAY(2958000,1000)')).toBe('#NUM!');
    expect(ev('=NETWORKDAYS(1,3000000)')).toBe('#NUM!');
  });
  it('text and maths edge cases behave like Excel', () => {
    expect(ev('=SUBSTITUTE("aaa","a","b",2)')).toBe('aba');
    expect(ev('=VLOOKUP(2,A2:B4,2.7,FALSE)', [['1', 'a'], ['2', 'b']])).toBe('b');
    expect(ev('=MID("abc",0,2)')).toBe('#VALUE!');
    expect(ev('=LEFT("abc",-1)')).toBe('#VALUE!');
    expect(ev('=SUMPRODUCT(A2:A3,B2:B4)', [['1', '1'], ['2', '2'], ['', '3']])).toBe('#VALUE!');
    expect(ev('=RATE(10,0,0)')).toBe('#NUM!');
    expect(ev('=LEN(REPT("a",40000))')).toBe('#VALUE!');
    expect(ev('=ROUNDUP(1.0000000001,0)')).toBe(2);
    expect(ev('=ROUND(1.005,2)')).toBe(1.01);
    expect(ev('=COUNTA(A2:A3)', [['=""'], ['']])).toBe(1);
  });
  it('has the common functions people expect', () => {
    expect(ev('=REPLACE("abcdef",2,3,"X")')).toBe('aXef');
    expect(ev('=SECOND(TIME(1,2,3))')).toBe(3);
    expect(ev('=VAR(1,2,3)')).toBe(1);
    expect(ev('=STDEV.P(2,4,4,4,5,5,7,9)')).toBe(2);
    expect(ev('=FACT(5)')).toBe(120);
    expect(ev('=MROUND(10,3)')).toBe(9);
    expect(ev('=QUOTIENT(7,2)')).toBe(3);
    expect(ev('=PERCENTILE(A2:A5,0.5)', [['1'], ['2'], ['3'], ['4']])).toBe(2.5);
    expect(ev('=QUARTILE(A2:A5,1)', [['1'], ['2'], ['3'], ['4']])).toBe(1.75);
    expect(ev('=MODE(1,2,2,3)')).toBe(2);
    expect(ev('=DATEVALUE("1/1/2024")')).toBe(45292);
    expect(ev('=WEEKNUM(DATE(2024,1,7))')).toBe(2);
    expect(ev('=ISOWEEKNUM(DATE(2021,1,1))')).toBe(53);
    expect(ev('=YEARFRAC(DATE(2024,1,1),DATE(2024,7,1))')).toBe(0.5);
    expect(ev('=SUMSQ(3,4)')).toBe(25);
    expect(ev('=ADDRESS(2,3)')).toBe('$C$2');
    expect(ev('=XOR(TRUE,FALSE)')).toBe(true);
    expect(ev('=ISODD(3)')).toBe(true);
    expect(ev('=CHAR(65)&CODE("a")')).toBe('A97');
    expect(ev('=N("x")+TRUE()')).toBe(1);
    expect(ev('=ISERR(NA())')).toBe(false);
    expect(ev('=INDEX(SORT(A2:A4,1,-1),1)', [['2'], ['9'], ['4']])).toBe(9);
  });
  it('SUBTOTAL leaves out rows the AutoFilter hides (9 and 109 alike)', () => {
    const b = bookOf(['S', [['Name', 'Qty'], ['a', '1'], ['b', '2'], ['a', '3'], ['', '=SUBTOTAL(9,B2:B4)'], ['', '=SUBTOTAL(109,B2:B4)']]]);
    b.sheets[0].filter = { r1: 0, c1: 0, r2: 3, c2: 1, hide: { 0: ['b'] } };
    const e = new Engine(b);
    expect(e.value(0, 4, 1)).toBe(4);
    expect(e.value(0, 5, 1)).toBe(4);
  });
  it('a formula that is typed with an apostrophe stays text', () => {
    const p = parseInput("'=1+1");
    expect(p).toEqual({ raw: '=1+1', fmt: { nf: 'text', q: true } });
    const b = bookOf(['S', [['x']]]);
    setRaw(b.sheets[0], 0, 0, p.raw); patchFmt(b.sheets[0], { r1: 0, c1: 0, r2: 0, c2: 0 }, p.fmt);
    expect(new Engine(b).value(0, 0, 0)).toBe('=1+1');
    expect(editText('=1+1', { nf: 'text', q: true })).toBe("'=1+1");
  });
  it('malformed formulas are reported', () => {
    expect(formulaProblem('=1+')).toBeTruthy();
    expect(formulaProblem('=SUM(1,2')).toBeTruthy();
    expect(formulaProblem('=SUM(1,2)')).toBeNull();
  });
});

describe('sheet names in formulas', () => {
  it('names that look like cells, booleans or R1C1 references (or use other scripts) are quoted', () => {
    expect(quoteSheet('A1')).toBe("'A1'");
    expect(quoteSheet('TRUE')).toBe("'TRUE'");
    expect(quoteSheet('ABC123')).toBe("'ABC123'");
    expect(quoteSheet('R1C1')).toBe("'R1C1'");
    expect(quoteSheet('Sheet1')).toBe('Sheet1');
    expect(renameSheetInFormula('=Main!A1', 'Main', 'A1')).toBe("='A1'!A1");
  });
  it('unquoted non-English sheet names and 3-D references work', () => {
    const b = bookOf(['Main', [['=Données!A1', '=SUM(Jan:Feb!A1)']]], ['Données', [['7']]], ['Jan', [['1']]], ['Feb', [['2']]]);
    const e = new Engine(b);
    expect(e.value(0, 0, 0)).toBe(7);
    expect(e.value(0, 0, 1)).toBe(3);
  });
});

describe('CSV export is safe to open in Excel', () => {
  it('text that would run as a formula gets an apostrophe; numbers stay numbers', () => {
    const csv = toCsv([['=HYPERLINK("http://x","y")', '-5', '@SUM(1)', '+1-2', '-cmd', '-$1,234.50', 'plain']]);
    expect(csv).toBe(`"'=HYPERLINK(""http://x"",""y"")",-5,'@SUM(1),'+1-2,'-cmd,"-$1,234.50",plain`);
  });
  it('a formula returning such text is escaped too', () => {
    const b = bookOf(['S', [['="=1+1"']]]);
    expect(toCsv(valuesOf(b, 0))).toBe("'=1+1");
  });
});

describe('display', () => {
  it('rounds away the minus sign, shows #### for impossible dates, General like Excel', () => {
    expect(display(-0.0001, { nf: 'number', dp: 2 }).text).toBe('0.00');
    expect(display(-5, { nf: 'shortDate' }).text).toBe('########');
    expect(display(123456789.123, {}).text).toBe('123456789.1');
  });
});

describe('inserting and deleting rows', () => {
  it('moves print area, frozen panes and the formulas inside validation rules', () => {
    const b = bookOf(['S', [['1'], ['2'], ['3']]]);
    const s = b.sheets[0];
    s.print = { area: { r1: 0, c1: 0, r2: 5, c2: 2 }, titles: { r1: 0, r2: 0 }, rowBreaks: [4] };
    s.freeze = { r: 2, c: 0 };
    s.validation = [{ range: { r1: 3, c1: 0, r2: 3, c2: 0 }, type: 'list', list: '=$A$1:$A$3' }];
    shiftAxis(b, 0, 'row', 0, 2);
    expect(s.print.area).toEqual({ r1: 2, c1: 0, r2: 7, c2: 2 });
    expect(s.print.rowBreaks).toEqual([6]);
    expect(s.freeze.r).toBe(4);
    expect(s.validation[0].list).toBe('=$A$3:$A$5');
  });
  it('a reference pushed past the last row becomes #REF!', () => {
    expect(adjustFormula('=A1048576', { formulaSheet: 'S', sheetName: 'S', axis: 'row', at: 5, count: 1 })).toBe('=#REF!');
  });
  it('sorting moves notes, links and row heights with their rows', () => {
    const b = bookOf(['S', [['3'], ['1'], ['2']]]);
    const s = b.sheets[0];
    s.notes = { '0,0': 'three' }; s.links = { '1,0': 'https://one' }; s.rowH = { 0: 40 };
    sortRows(s, new Engine(b), 0, { r1: 0, c1: 0, r2: 2, c2: 0 }, 0, false);
    expect(s.data.map((r) => r[0])).toEqual(['1', '2', '3']);
    expect(s.notes).toEqual({ '2,0': 'three' });
    expect(s.links).toEqual({ '0,0': 'https://one' });
    expect(s.rowH).toEqual({ 2: 40 });
  });
});

describe('co-editing transforms', () => {
  const shift = { t: 'shift', s: 'A', name: 'Sheet1', axis: 'row', at: 4, count: 1 };
  it('formulas typed meanwhile follow an insert, on the sheet and on others', () => {
    expect(transformOp({ t: 'cell', s: 'A', r: 20, c: 0, v: '=A10+B2' }, shift)).toEqual([{ t: 'cell', s: 'A', r: 21, c: 0, v: '=A11+B2' }]);
    expect(transformOp({ t: 'cell', s: 'B', r: 0, c: 0, v: '=Sheet1!A10+A10' }, shift)).toEqual([{ t: 'cell', s: 'B', r: 0, c: 0, v: '=Sheet1!A11+A10' }]);
  });
  it('whole-field changes (merges, hidden rows, filters) follow too', () => {
    expect(transformOp({ t: 'sf', s: 'A', f: 'merges', v: [{ r1: 9, c1: 0, r2: 10, c2: 1 }] }, shift)[0].v).toEqual([{ r1: 10, c1: 0, r2: 11, c2: 1 }]);
    expect(transformOp({ t: 'sf', s: 'A', f: 'hiddenRows', v: [2, 7] }, shift)[0].v).toEqual([2, 8]);
  });
  it('renames and deletes reach formulas typed meanwhile', () => {
    expect(transformOps([{ t: 'cell', s: 'B', r: 0, c: 0, v: '=Old!A1' }], [{ t: 'rename', s: 'A', name: 'New', from: 'Old' }])[0].v).toBe('=New!A1');
    expect(transformOps([{ t: 'cell', s: 'B', r: 0, c: 0, v: '=Gone!A1' }], [{ t: 'delSheet', s: 'A', name: 'Gone' }])[0].v).toBe('=#REF!');
  });
  it('undo operations put a change back exactly (the editor keeps these instead of copies of the workbook)', () => {
    const before = ensureSheetIds(bookOf(['S', [['1', '2'], ['3', '=A1+A2']]]));
    const after = copyBook(before);
    after.sheets[0].data[0][0] = '10';
    after.sheets[0].fmt = { ...after.sheets[0].fmt, '0,0': { b: true } };
    const ops = diffBook(before, after);
    const inv = invertOps(before, after, ops);
    const back = applyOps(copyBook(after), inv);
    expect(back.sheets[0].data).toEqual(before.sheets[0].data);
    expect(back.sheets[0].fmt).toEqual(before.sheets[0].fmt);
  });
});

describe('cut and paste references, hidden sheets', () => {
  it('references to cut cells follow them', () => {
    const g = { r1: 1, c1: 1, r2: 1, c2: 1 };
    expect(moveRefsInFormula('=B2*2+C3', { formulaSheet: 'S', fromSheet: 'S', g, toSheet: 'S', dr: 3, dc: 2 })).toBe('=D5*2+C3');
    expect(moveRefsInFormula('=S!B2', { formulaSheet: 'T', fromSheet: 'S', g, toSheet: 'T', dr: 0, dc: 0 })).toBe('=T!B2');
  });
  it('a hidden sheet is never the one shown', () => {
    const b = bookOf(['A', []], ['B', []]);
    b.sheets[0].hidden = 'hidden';
    expect(visibleActive(b.sheets, 0)).toBe(1);
    expect(normalizeBook({ ...b, active: 0 }).active).toBe(1);
  });
});

describe('.xlsx formula names', () => {
  it('newer functions get Excel’s _xlfn. prefix on export and lose it on import', () => {
    expect(toFileFormula('XLOOKUP(1,A:A,B:B)+IFNA(1,2)+SUM(1)')).toBe('_xlfn.XLOOKUP(1,A:A,B:B)+_xlfn.IFNA(1,2)+SUM(1)');
    expect(toFileFormula('FILTER(A1:A3,B1:B3)')).toBe('_xlfn._xlws.FILTER(A1:A3,B1:B3)');
    expect(fromFileFormula('_xlfn.XLOOKUP(1,A:A,B:B)&"_xlfn.x"')).toBe('XLOOKUP(1,A:A,B:B)&"_xlfn.x"');
    expect(ev('=_xlfn.CONCAT("a","b")')).toBe('ab');
  });
  it('a formula we can’t calculate shows the value Excel saved', () => {
    const b = bookOf(['S', [['=Table1[Col]', '=SUM(1)']]]);
    b.sheets[0].xv = { '0,0': 42 };
    const e = new Engine(b);
    expect(e.value(0, 0, 0)).toBe(42);
  });
});

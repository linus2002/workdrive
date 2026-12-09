import { describe, it, expect } from 'vitest';
import { Engine, dateToSerial, parse } from '../../src/sheet/formula';

/** Evaluate formulas on a small sheet: data rows A1:C5. */
function calc(formula, data = []) {
  const rows = data.map((r) => r.map(String));
  rows.push([formula]);
  const book = { sheets: [{ name: 'S', data: rows, fmt: {} }] };
  return new Engine(book).value(0, rows.length - 1, 0);
}
/** A formula's whole array result (a cell shows only its top-left item, the rest spills). */
const arr = (formula, data = []) => new Engine({ sheets: [{ name: 'S', data: data.map((r) => r.map(String)), fmt: {} }] }).eval(parse(formula.slice(1)), 0)?.rows;

describe('array constants and LET', () => {
  it('reads {…} as arrays', () => {
    expect(calc('=SUM({1,2,3})')).toBe(6);
    expect(calc('=SUM({1;2;3}*2)')).toBe(12);
    expect(arr('={1,2;3,4}')).toEqual([[1, 2], [3, 4]]);
    expect(calc('=SUM(COUNTIF(A1:A4,{"x","y"}))', [['x'], ['y'], ['z'], ['x']])).toBe(3);
    expect(calc('=INDEX({10,20,-30},3)')).toBe(-30);
  });
  it('LET names values', () => {
    expect(calc('=LET(x,2,y,x*3,x+y)')).toBe(8);
    expect(calc('=LET(total,SUM(A1:A3),total/3)', [[3], [6], [9]])).toBe(6);
  });
});

describe('more Excel functions', () => {
  it('ranking and averages', () => {
    const d = [[10], [20], [20], [30]];
    expect(calc('=RANK.EQ(20,A1:A4)', d)).toBe(2);
    expect(calc('=RANK.AVG(20,A1:A4)', d)).toBe(2.5);
    expect(calc('=AVERAGEA(A1:A3)', [[10], ['text'], ['TRUE']])).toBeCloseTo(10 / 3 + 1 / 3, 10);
  });
  it('text', () => {
    expect(calc('=T("hi")')).toBe('hi');
    expect(calc('=T(5)')).toBe('');
    expect(calc('=NUMBERVALUE("1.234,5",",",".")')).toBe(1234.5);
    expect(calc('=NUMBERVALUE("12%")')).toBe(0.12);
    expect(calc('=TEXTBEFORE("SKU-0042-PH","-")')).toBe('SKU');
    expect(calc('=TEXTAFTER("SKU-0042-PH","-",-1)')).toBe('PH');
    expect(calc('=TEXTBEFORE("abc","x",1,0,0,"none")')).toBe('none');
    expect(arr('=TEXTSPLIT("a,b;c,d",",",";")')).toEqual([['a', 'b'], ['c', 'd']]);
    expect(calc('=FIXED(1234.567,1)')).toBe('1,234.6');
    expect(calc('=FIXED(1234.567,1,TRUE)')).toBe('1234.6');
    expect(calc('=DOLLAR(-1234.5)')).toBe('(₱1,234.50)'); // the workbook's currency: the peso unless book.currency says otherwise
    expect(calc('=TYPE("a")')).toBe(2);
    expect(calc('=TYPE({1,2})')).toBe(64);
  });
  it('arrays: stack, choose, take, drop, sort by', () => {
    expect(arr('=VSTACK({1,2},{3})')).toEqual([[1, 2], [3, expect.anything()]]);
    expect(arr('=HSTACK({1;2},{3;4})')).toEqual([[1, 3], [2, 4]]);
    expect(arr('=CHOOSECOLS({1,2,3},3,1)')).toEqual([[3, 1]]);
    expect(arr('=CHOOSEROWS({1;2;3},-1)')).toEqual([[3]]);
    expect(arr('=TAKE({1;2;3;4},2)')).toEqual([[1], [2]]);
    expect(arr('=DROP({1;2;3;4},-1)')).toEqual([[1], [2], [3]]);
    expect(arr('=TOCOL({1,2;3,4})')).toEqual([[1], [2], [3], [4]]);
    expect(arr('=SORTBY({"a";"b";"c"},{3;1;2})')).toEqual([['b'], ['c'], ['a']]);
    expect(arr('=SORTBY({"a";"b";"c"},{3;1;2},-1)')).toEqual([['a'], ['c'], ['b']]);
  });
  it('rounding', () => {
    expect(calc('=CEILING.MATH(-5.5)')).toBe(-5);
    expect(calc('=CEILING.MATH(-5.5,1,1)')).toBe(-6);
    expect(calc('=FLOOR.MATH(-5.5)')).toBe(-6);
    expect(calc('=FLOOR.MATH(-5.5,1,1)')).toBe(-5);
    expect(calc('=CEILING.MATH(4.2,2)')).toBe(6);
  });
  it('dates with custom weekends, DAYS360', () => {
    const mon = dateToSerial(2026, 12, 7); // a Monday
    expect(calc(`=NETWORKDAYS.INTL(${mon},${mon + 6})`)).toBe(5);
    expect(calc(`=NETWORKDAYS.INTL(${mon},${mon + 6},11)`)).toBe(6); // only Sunday off
    expect(calc(`=NETWORKDAYS.INTL(${mon},${mon + 6},"0000011")`)).toBe(5);
    expect(calc(`=WORKDAY.INTL(${mon},5)`)).toBe(mon + 7); // next Monday
    expect(calc(`=WORKDAY.INTL(${mon},6,11)`)).toBe(mon + 7);
    expect(calc(`=DAYS360(${dateToSerial(2026, 1, 30)},${dateToSerial(2026, 2, 28)})`)).toBe(28);
    expect(calc(`=DAYS360(${dateToSerial(2026, 1, 1)},${dateToSerial(2026, 12, 31)})`)).toBe(360);
  });
  it('finance', () => {
    expect(calc('=EFFECT(0.0525,4)')).toBeCloseTo(0.053543, 6);
    expect(calc('=NOMINAL(0.053543,4)')).toBeCloseTo(0.0525, 5);
    expect(calc('=DDB(2400,300,10,1)')).toBeCloseTo(480, 6);
    expect(calc('=DB(1000000,100000,6,1,7)')).toBeCloseTo(186083.33, 2);
    const d0 = dateToSerial(2008, 1, 1);
    const flows = [[-10000, d0], [2750, dateToSerial(2008, 3, 1)], [4250, dateToSerial(2008, 10, 30)], [3250, dateToSerial(2009, 2, 15)], [2750, dateToSerial(2009, 4, 1)]];
    expect(calc('=XIRR(A1:A5,B1:B5)', flows)).toBeCloseTo(0.373362535, 6);
  });
  it('AGGREGATE leaves errors out when asked', () => {
    const d = [[1], ['#DIV/0!'], [3]];
    expect(calc('=AGGREGATE(9,6,A1:A3)', d)).toBe(4);
    expect(calc('=AGGREGATE(14,6,A1:A3,1)', d)).toBe(3);
  });
});

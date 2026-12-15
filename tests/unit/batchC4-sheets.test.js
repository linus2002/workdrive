// Audit 4 (Sheets) E10–E14, E16, E17: "" in arithmetic is #VALUE! (E10), General shows tiny numbers as 1E-07
// (E11), COUNTIF-style criteria read "50%", "$1,000" and "#N/A" (E12), the missing functions and the reference
// operators (E13), small differences from Excel (E14), a spilled cell read out with its value (E16) and the unused
// dataSnapshot gone (E17).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Engine, parseCellName, formatGeneral, toFileFormula, fromFileFormula, formulaProblem, FUNCTION_NAMES } from '../../src/sheet/formula.js';
import { fitGeneral } from '../../src/sheet/format.js';
import { textOf } from '../../src/sheet/workbook.js';
import { evaluationSteps } from '../../src/sheet/audit.js';
import * as review from '../../src/sheet/review.js';

const show = (v) => (v && v.code ? v.code : v);
function bookOf(cells) {
  const data = [];
  for (const [a, v] of Object.entries(cells)) { const p = parseCellName(a); (data[p.r] ||= [])[p.c] = v; }
  for (let i = 0; i < data.length; i++) { data[i] ||= []; for (let j = 0; j < data[i].length; j++) data[i][j] ??= ''; }
  return { sheets: [{ name: 'S', data, fmt: {} }, { name: 'Two', data: [['7', '8']], fmt: {} }] };
}
function ev(f, cells = {}, at = 'Z99') {
  const p = parseCellName(at);
  return show(new Engine(bookOf({ ...cells, [at]: f })).value(0, p.r, p.c));
}
function spill(f, cells = {}, at = 'H1') {
  const p = parseCellName(at);
  const e = new Engine(bookOf({ ...cells, [at]: f }));
  const sp = e.spillOf(0, p.r, p.c);
  return sp ? sp.rows.map((r) => r.map(show)) : `none:${show(e.value(0, p.r, p.c))}`;
}
const near = (v, want, digits = 9) => expect(v).toBeCloseTo(want, digits);

describe('E10: "" in arithmetic is #VALUE!', () => {
  it('a "" from IF or typed in the formula', () => {
    expect(ev('=A1+1', { A1: '=IF(FALSE,1,"")' })).toBe('#VALUE!');
    expect(ev('=A1-B1', { A1: '=IF(FALSE,1,"")', B1: '1' })).toBe('#VALUE!');
    expect(ev('=""+1')).toBe('#VALUE!');
    expect(ev('=-A1', { A1: '=""' })).toBe('#VALUE!');
  });
  it('empty cells are still 0 and SUM still skips the text', () => {
    expect(ev('=A1+1')).toBe(1);
    expect(ev('=SUM(A1,1)', { A1: '=IF(FALSE,1,"")' })).toBe(1);
    expect(ev('=SUM(A1:A2)', { A1: '=""', A2: '4' })).toBe(4);
    expect(ev('=ROUND(A1,0)')).toBe(0);
  });
  it('E1 still holds: "" is not equal to 0, an empty cell equals ""', () => {
    expect(ev('=A1=0', { A1: '=""' })).toBe(false);
    expect(ev('=B5=""')).toBe(true);
    expect(ev('=A1=0', { A1: '0' })).toBe(true);
  });
});

describe('E11: General shows very small numbers in scientific notation', () => {
  it('1E-07, 5E-08, 6.66667E-06', () => {
    expect(formatGeneral(1 / 10000000)).toBe('1E-07');
    expect(formatGeneral(0.00000005)).toBe('5E-08');
    expect(formatGeneral(1 / 150000)).toBe('6.66667E-06');
    expect(formatGeneral(-0.00002)).toBe('-2E-05');
    expect(formatGeneral(1.5e-10)).toBe('1.5E-10');
  });
  it('numbers from 0.0001 up and the large ones are unchanged', () => {
    expect(formatGeneral(0.0001234)).toBe('0.0001234');
    expect(formatGeneral(0.5)).toBe('0.5');
    expect(formatGeneral(123456789012)).toBe('1.23457E+11');
    expect(fitGeneral(1e-7, (t) => t.length <= 11)).toBe('1E-07');
  });
});

describe('E12: COUNTIF / SUMIF criteria with %, currency and errors', () => {
  const C = { A1: '0.4', A2: '0.6', A3: '1' };
  it('"50%" and "$1,000"', () => {
    expect(ev('=COUNTIF(A1:A3,">50%")', C)).toBe(2);
    expect(ev('=COUNTIF(A1:A3,"50%")', { A1: '0.5' })).toBe(1);
    expect(ev('=COUNTIF(A1:A3,"$1,000")', { A1: '1000', A2: '5' })).toBe(1);
    expect(ev('=SUMIF(A1:A3,">=$1,000",B1:B3)', { A1: '1000', A2: '5', A3: '2000', B1: '1', B2: '10', B3: '100' })).toBe(101);
    expect(ev('=COUNTIFS(A1:A3,"<=60%")', C)).toBe(2);
  });
  it('error criteria count the cells holding that error', () => {
    const E = { A1: '=NA()', A2: '1', A3: '=1/0' };
    expect(ev('=COUNTIF(A1:A3,"#N/A")', E)).toBe(1);
    expect(ev('=COUNTIF(A1:A3,"#DIV/0!")', E)).toBe(1);
    expect(ev('=COUNTIF(A1:A3,"<>#N/A")', E)).toBe(2);
    expect(ev('=COUNTIFS(A1:A3,"=#N/A")', E)).toBe(1);
  });
  it('plain number and text criteria still work', () => {
    expect(ev('=COUNTIF(A1:A3,1)', C)).toBe(1);
    expect(ev('=COUNTIF(A1:A3,"x*")', { A1: 'xy', A2: 'zz' })).toBe(1);
  });
});

describe('E13: functions and operators that were missing', () => {
  it('UNICODE / UNICHAR', () => {
    expect(ev('=UNICODE("A")')).toBe(65);
    expect(ev('=UNICHAR(65)')).toBe('A');
    expect(ev('=UNICODE(UNICHAR(128512))')).toBe(128512);
    expect(ev('=UNICHAR(0)')).toBe('#VALUE!');
  });
  it('CELL', () => {
    expect(ev('=CELL("address",A1)')).toBe('$A$1');
    expect(ev('=CELL("address",Two!B1)')).toBe('Two!$B$1');
    expect(ev('=CELL("row",C7)')).toBe(7);
    expect(ev('=CELL("col",C7)')).toBe(3);
    expect(ev('=CELL("contents",A1)', { A1: '5' })).toBe(5);
    expect(ev('=CELL("type",A1)', { A1: 'x' })).toBe('l');
    expect(ev('=CELL("type",A2)', { A1: 'x' })).toBe('b');
    expect(ev('=CELL("type",A1)', { A1: '3' })).toBe('v');
    expect(ev('=CELL("nonsense",A1)')).toBe('#VALUE!');
  });
  it('INDIRECT in R1C1 style', () => {
    const C = { A1: '1', B1: '2', A2: '3', B2: '4' };
    expect(ev('=INDIRECT("R1C1",FALSE)', C)).toBe(1);
    expect(ev('=INDIRECT("R2C2",FALSE)', C)).toBe(4);
    expect(ev('=INDIRECT("R[-1]C[-1]",FALSE)', C, 'B3')).toBe(3);
    expect(ev('=SUM(INDIRECT("R1C1:R2C2",FALSE))', C)).toBe(10);
    expect(ev('=INDIRECT("Two!R1C2",FALSE)', C)).toBe(8);
    expect(ev('=INDIRECT("A2",TRUE)', C)).toBe(3);
    expect(ev('=INDIRECT("nonsense!!",FALSE)', C)).toBe('#REF!');
  });
  it('the intersection (space) and union (comma) operators', () => {
    const C = { A1: '1', A2: '2', A3: '3', B1: '10', B2: '20', B3: '30' };
    expect(ev('=SUM(A1:A2 A2:A3)', C)).toBe(2);
    expect(ev('=SUM((A1:A2,A3))', C)).toBe(6);
    expect(ev('=A1:B3 B2:B9', C)).toBe(20);
    expect(ev('=SUM(A1:A3 B1:B3)', C)).toBe('#NULL!');
    expect(ev('=COUNT((A1:A3,B1:B2))', C)).toBe(5);
    expect(ev('=MAX((A1,B3))', C)).toBe(30);
    expect(ev('=AREAS((A1,B2:C3))')).toBe(2);
    expect(ev('=AREAS(A1:B2)')).toBe(1);
    expect(formulaProblem('=SUM(A1:B2 B2:C3)')).toBeNull();
    // Spaces elsewhere don't change anything.
    expect(ev('=A1 + A2', C)).toBe(3);
    expect(ev('= SUM( A1:A3 )', C)).toBe(6);
  });
  it('the @ implicit-intersection operator', () => {
    const C = { A1: '1', A2: '2', A3: '3' };
    expect(ev('=@INDEX(A1:A3,2)', C)).toBe(2);
    expect(ev('=@A1:A3', C, 'C2')).toBe(2);
    expect(ev('=@A1:A3', C, 'C9')).toBe('#VALUE!');
    expect(ev('=@{5,6}', C)).toBe(5);
    expect(spill('=@A1:A3', C, 'C3')).toBe('none:3');
    expect(toFileFormula('@INDEX(A1:A3,2)+@A1:A3')).toBe('_xlfn.SINGLE(INDEX(A1:A3,2))+_xlfn.SINGLE(A1:A3)');
    expect(fromFileFormula('_xlfn.SINGLE(INDEX(A1:A3,2))')).toBe('@INDEX(A1:A3,2)');
    expect(fromFileFormula('_xlfn.SINGLE(A1+B1)')).toBe('@(A1+B1)');
    expect(ev('=SINGLE(A1:A3)', C, 'C1')).toBe(1);
  });
  it('CHOOSE with an array of indexes', () => {
    expect(spill('=CHOOSE({1,2},10,20)')).toEqual([[10, 20]]);
    expect(spill('=CHOOSE({2;1},A1:A2,B1:B2)', { A1: '1', A2: '2', B1: '3', B2: '4' })).toEqual([[3], [2]]);
    expect(ev('=SUM(CHOOSE({1,2},10,20))')).toBe(30);
    expect(ev('=CHOOSE(2,10,20)')).toBe(20);
  });
  it('hyperbolic and reciprocal trigonometry', () => {
    near(ev('=ACOSH(2)'), 1.316957897);
    near(ev('=ASINH(1)'), 0.881373587);
    near(ev('=ATANH(0.5)'), 0.549306144);
    near(ev('=COT(1)'), 0.642092616);
    near(ev('=SEC(1)'), 1.850815718);
    near(ev('=CSC(1)'), 1.188395106);
    expect(ev('=COT(0)')).toBe('#DIV/0!');
    expect(ev('=ACOSH(0.5)')).toBe('#NUM!');
  });
  it('statistics', () => {
    expect(ev('=BINOM.DIST(3,10,0.5,FALSE)')).toBe(0.1171875);
    expect(ev('=BINOM.DIST(3,10,0.5,TRUE)')).toBe(0.171875);
    near(ev('=T.DIST(1.5,10,TRUE)'), 0.917746337);
    near(ev('=T.DIST.2T(2,5)'), 0.101939479);
    near(ev('=T.DIST.RT(2,5)'), 0.050969739);
    near(ev('=T.INV(0.05,10)'), -1.812461123);
    near(ev('=T.INV.2T(0.05,10)'), 2.228138852);
    near(ev('=CHISQ.DIST(3,4,TRUE)'), 0.442174600);
    near(ev('=CHISQ.DIST.RT(3,4)'), 0.557825400);
    near(ev('=CHISQ.INV.RT(0.05,3)'), 7.814727903);
    near(ev('=CHISQ.INV(0.95,3)'), 7.814727903);
    near(ev('=CHISQ.TEST({58,35;11,25;10,23},{45.35,47.65;17.56,18.44;16.09,16.91})'), 0.000308192);
    near(ev('=CONFIDENCE.NORM(0.05,2.5,50)'), 0.692951912);
    near(ev('=CONFIDENCE.T(0.05,1,50)'), 0.284196855);
    near(ev('=T.TEST({3,4,5,8,9,1,2,4,5},{6,19,3,2,14,4,5,17,1},2,1)'), 0.196016, 6);
    near(ev('=ERF(1)'), 0.842700793);
    near(ev('=ERFC(1)'), 0.157299207);
    expect(ev('=GAMMA(5)')).toBe(24);
    near(ev('=GAMMA(0.5)'), Math.sqrt(Math.PI));
    near(ev('=GAMMALN(10)'), Math.log(362880));
    expect(ev('=GAMMA(-1)')).toBe('#NUM!');
  });
  it('matrices and LINEST', () => {
    expect(ev('=MDETERM({1,2;3,4})')).toBe(-2);
    expect(spill('=MINVERSE({4,7;2,6})')).toEqual([[0.6, -0.7], [-0.2, 0.4]]);
    expect(spill('=MUNIT(2)')).toEqual([[1, 0], [0, 1]]);
    expect(ev('=MINVERSE({1,2;2,4})')).toBe('#NUM!');
    expect(spill('=LINEST({1,3,5,7},{1,2,3,4})')).toEqual([[2, -1]]);
    const st = spill('=LINEST({2,4,7,8},{1,2,3,4},TRUE,TRUE)');
    expect(st[0]).toEqual([2.1, 0]);
    near(st[2][0], 0.969230769);
    expect(st[3][1]).toBe(2);
    expect(st[2][2]).toBeUndefined();
  });
  it('engineering: bases, ROMAN, CONVERT', () => {
    expect(ev('=DEC2HEX(255)')).toBe('FF');
    expect(ev('=DEC2HEX(-1)')).toBe('FFFFFFFFFF');
    expect(ev('=HEX2DEC("FFFFFFFFFF")')).toBe(-1);
    expect(ev('=BIN2DEC("1111111111")')).toBe(-1);
    expect(ev('=DEC2BIN(9,8)')).toBe('00001001');
    expect(ev('=DEC2BIN(512)')).toBe('#NUM!');
    expect(ev('=HEX2BIN("F")')).toBe('1111');
    expect(ev('=BASE(255,16,4)')).toBe('00FF');
    expect(ev('=DECIMAL("FF",16)')).toBe(255);
    expect(ev('=ROMAN(499)')).toBe('CDXCIX');
    expect(ev('=ROMAN(499,4)')).toBe('ID');
    expect(ev('=ARABIC("MCMXCIX")')).toBe(1999);
    expect(ev('=CONVERT(1,"mi","km")')).toBe(1.609344);
    expect(ev('=CONVERT(100,"C","F")')).toBe(212);
    expect(ev('=CONVERT(1,"gal","l")')).toBe(3.785411784);
    expect(ev('=CONVERT(1,"m","kg")')).toBe('#N/A');
  });
  it('the new functions are known names (not #NAME?)', () => {
    for (const f of ['UNICODE', 'UNICHAR', 'CELL', 'AREAS', 'ACOSH', 'COT', 'BINOM.DIST', 'T.TEST', 'CHISQ.INV.RT', 'LINEST', 'MINVERSE', 'MDETERM', 'DEC2HEX', 'CONVERT', 'ROMAN', 'BASE', 'ERF', 'GAMMA']) expect(FUNCTION_NAMES).toContain(f);
  });
  it('Evaluate Formula shows the new operators', () => {
    const e = new Engine(bookOf({ A1: '1', A2: '2', A3: '3', C1: '=SUM((A1:A2,A3))' }));
    const steps = evaluationSteps(e, 0, 0, 2, '=SUM((A1:A2,A3))');
    expect(steps[0]).toBe('=SUM((A1:A2,A3))');
    expect(steps[steps.length - 1]).toBe('=6');
  });
});

describe('E14: small differences from Excel', () => {
  it('numbers', () => {
    expect(ev('=0^0')).toBe('#NUM!');
    expect(ev('=POWER(0,0)')).toBe('#NUM!');
    expect(ev('=0^-1')).toBe('#DIV/0!');
    expect(ev('=(-8)^(1/3)')).toBe('#NUM!');
    expect(ev('=2^10')).toBe(1024);
    expect(ev('=CEILING(2.5,-2)')).toBe('#NUM!');
    expect(ev('=CEILING(-2.5,-2)')).toBe(-4);
    expect(ev('=CEILING(-2.5,2)')).toBe(-2);
    expect(ev('=FLOOR(2.5,-2)')).toBe('#NUM!');
    expect(ev('=LOG(1,1)')).toBe('#DIV/0!');
    expect(ev('=LOG(8,2)')).toBe(3);
  });
  it('text', () => {
    expect(ev('=FIND("","abc",5)')).toBe('#VALUE!');
    expect(ev('=FIND("","abc",2)')).toBe(2);
    expect(ev('=FIND("c","abc",3)')).toBe(3);
    expect(ev('=FIND("a","abc",0)')).toBe('#VALUE!');
    expect(ev('=TEXT(12,"@")')).toBe('12');
    expect(ev('=TEXT("ab","@")')).toBe('ab');
    expect(ev('=LEN(TRIM(CHAR(160)&"a"))')).toBe(2);
    expect(ev('=TRIM("  a   b  ")')).toBe('a b');
    expect(ev('=+"a"')).toBe('a');
    expect(ev('=+A1', { A1: 'x' })).toBe('x');
    expect(ev('=-"2"')).toBe(-2);
  });
});

describe('E16: a cell a spill fills is read out with its value', () => {
  it('textOf (what the screen reader text uses) gives the spilled value', () => {
    const b = bookOf({ D1: '=SEQUENCE(3)' });
    const e = new Engine(b);
    expect(textOf(e, b.sheets[0], 0, 1, 3)).toBe('2');
  });
  it('the editor no longer decides "blank" from the typed contents', () => {
    const src = readFileSync(new URL('../../src/sheet/SheetEditor.jsx', import.meta.url), 'utf8');
    expect(src).not.toMatch(/getRaw\(s, act\.r, act\.c\) !== '' \? `, \$\{textOf/);
    expect(src).not.toMatch(/`Cell \$\{cellName\(act\.r, act\.c\)\}\$\{getRaw\(/);
  });
});

describe('E17: dead code', () => {
  it('review.js no longer exports dataSnapshot', () => {
    expect(review.dataSnapshot).toBeUndefined();
    expect(typeof review.cellChanges).toBe('function');
  });
});

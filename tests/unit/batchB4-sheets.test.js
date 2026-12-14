// Audit 4 (Sheets) E5–E9: any formula whose result is an array spills (E5), RANK / LARGE / SMALL / SUMPRODUCT
// stay fast on big lists (E6), SUMIF's short sum range and SUMIFS's size check (E7), the _xlfn. prefix kept on
// export (E8), and sorting refused over merged cells of different sizes (E9).
import { describe, it, expect } from 'vitest';
import { Engine, parseCellName, toFileFormula, fromFileFormula } from '../../src/sheet/formula.js';
import { sortRows, mergesBlockSort, MERGE_SORT_MSG } from '../../src/sheet/workbook.js';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const show = (v) => (v && v.code ? v.code : v);
function bookOf(cells, extra = {}) {
  const data = [];
  for (const [a, v] of Object.entries(cells)) { const p = parseCellName(a); (data[p.r] ||= [])[p.c] = v; }
  for (let i = 0; i < data.length; i++) { data[i] ||= []; for (let j = 0; j < data[i].length; j++) data[i][j] ??= ''; }
  return { sheets: [{ name: 'S', data, fmt: {} }], ...extra };
}
function ev(f, cells = {}, at = 'Z99') {
  const p = parseCellName(at);
  return show(new Engine(bookOf({ ...cells, [at]: f })).value(0, p.r, p.c));
}
/** The array formula f at `at` spilled ([[…]]), or 'none:' + its value. */
function spill(f, cells = {}, at = 'B1', extra) {
  const p = parseCellName(at);
  const e = new Engine(bookOf({ ...cells, [at]: f }, extra));
  const sp = e.spillOf(0, p.r, p.c);
  return sp ? sp.rows.map((r) => r.map(show)) : `none:${show(e.value(0, p.r, p.c))}`;
}
const X = { A5: '1', A6: '2', A7: '3' };

describe('E5: a formula whose result is an array spills, as in Excel 365', () => {
  it('operators on a range, a bare range and array constants', () => {
    expect(spill('=A5:A7*2', X)).toEqual([[2], [4], [6]]);
    expect(spill('=A5:A7', X)).toEqual([[1], [2], [3]]);
    expect(spill('={1;2;3}', X)).toEqual([[1], [2], [3]]);
    expect(spill('=A5:A7&"x"', X)).toEqual([['1x'], ['2x'], ['3x']]);
    expect(spill('=-A5:A7', X)).toEqual([[-1], [-2], [-3]]);
  });
  it('IF, IFERROR, CHOOSE, OFFSET, INDIRECT, INDEX(…,0,n) and XLOOKUP returning a row', () => {
    expect(spill('=IF(A5:A7>1,"y","n")', X)).toEqual([['n'], ['y'], ['y']]);
    expect(spill('=IFERROR(A5:A7/0,0)', X)).toEqual([[0], [0], [0]]);
    expect(spill('=CHOOSE(1,A5:A7)', X)).toEqual([[1], [2], [3]]);
    expect(spill('=OFFSET(A5,0,0,3,1)', X)).toEqual([[1], [2], [3]]);
    expect(spill('=INDIRECT("A5:A7")', X)).toEqual([[1], [2], [3]]);
    expect(spill('=INDEX({1,2;3,4},0,1)', X)).toEqual([[1], [3]]);
    expect(spill('=XLOOKUP(1,{1;2},{5,6;7,8})', X)).toEqual([[5, 6]]);
  });
  it('ROW / COLUMN of several rows / columns spill too', () => {
    expect(spill('=ROW(A2:A5)')).toEqual([[2], [3], [4], [5]]);
    expect(spill('=COLUMN(A1:C1)')).toEqual([[1, 2, 3]]);
    expect(ev('=ROW(A2:A5)', {}, 'B1')).toBe(2); // the anchor shows the first value
  });
  it('a defined name for a range spills', () => {
    const extra = { names: { MYR: { name: 'MyR', ref: 'S!$A$5:$A$7' } } };
    expect(spill('=MyR', X, 'B1', extra)).toEqual([[1], [2], [3]]);
  });
  it('one-cell results and ordinary lookups don\'t spill', () => {
    expect(spill('=A5*2', X)).toBe('none:2');
    expect(spill('=SUM(A5:A7*2)', X)).toBe('none:12');
    expect(spill('=INDEX(A5:A7,2)', X)).toBe('none:2');
    expect(spill('=XLOOKUP(2,A5:A7,A5:A7)', X)).toBe('none:2');
    expect(spill('=OFFSET(A5,1,0)', X)).toBe('none:2');
  });
  it('the spilled values show in the empty cells, and A1# refers to them', () => {
    const e = new Engine(bookOf({ ...X, B1: '=A5:A7*2', C1: '=SUM(B1#)', C2: '=B3' }));
    expect(show(e.value(0, 2, 1))).toBe(6);
    expect(show(e.value(0, 0, 2))).toBe(12);
    expect(show(e.value(0, 1, 2))).toBe(6);
    for (const f of ['=OFFSET(A5,0,0,3,1)', '=INDIRECT("A5:A7")', '=CHOOSE(1,A5:A7)', '=IF({1;1;1},A5:A7)']) {
      expect(ev('=SUM(B1#)', { ...X, B1: f })).toBe(6);
    }
    expect(ev('=SUM(B1#)', { B1: '=INDEX({1,2;3,4},0,1)' })).toBe(4);
    expect(ev('=SUM(B1#)', { B1: '=XLOOKUP(1,{1;2},{5,6;7,8})' })).toBe(11);
  });
  it('#SPILL! when a cell in the way is filled or the array runs past the sheet', () => {
    expect(spill('=A5:A7*2', { ...X, B2: 'x' })).toBe('none:#SPILL!');
    expect(ev('=SUM(B1#)', { ...X, B1: '=A5:A7*2', B2: 'x' })).toBe('#REF!');
    expect(spill('=A:A', { A1: '1' }, 'B2')).toBe('none:#SPILL!');
  });
  it('LAMBDA, MAP and VSTACK still spill; a function worked out over a range still spills', () => {
    expect(spill('=MAP(A5:A7,LAMBDA(x,x*10))', X)).toEqual([[10], [20], [30]]);
    expect(spill('=VSTACK({1;2},{3})')).toEqual([[1], [2], [3]]);
    expect(spill('=LEN(A5:A7)', X)).toEqual([[1], [1], [1]]);
  });
});

describe('E6: RANK, LARGE, SMALL and SUMPRODUCT on big lists', () => {
  const N = 10000;
  /**
   * Work out the last column of every row, counting the list sorts and the slow 15-digit roundings (toPrecision)
   * done meanwhile: deterministic measures of the work, where a timing would depend on the machine's load.
   */
  function runAll(mk, n = N) {
    const data = [];
    for (let r = 0; r < n; r++) data.push(mk(r));
    const e = new Engine({ sheets: [{ name: 'S', data, fmt: {} }] });
    const sort0 = Array.prototype.sort; const prec0 = Number.prototype.toPrecision;
    let sorts = 0; let roundings = 0;
    Array.prototype.sort = function sort(...a) { if (this.length > 100) sorts += 1; return sort0.apply(this, a); }; // eslint-disable-line no-extend-native
    Number.prototype.toPrecision = function toPrecision(...a) { roundings += 1; return prec0.apply(this, a); }; // eslint-disable-line no-extend-native
    const t0 = performance.now();
    let last;
    try { for (let r = 0; r < n; r++) last = e.value(0, r, data[r].length - 1); } finally {
      Array.prototype.sort = sort0; // eslint-disable-line no-extend-native
      Number.prototype.toPrecision = prec0; // eslint-disable-line no-extend-native
    }
    return { ms: performance.now() - t0, e, last, sorts, roundings };
  }
  it('give the same results as before', () => {
    const C = { A1: '5', A2: '3', A3: '5', A4: '1', A5: 'x', A6: '9' };
    expect(ev('=RANK(5,A1:A6)', C)).toBe(2);
    expect(ev('=RANK(5,A1:A6,1)', C)).toBe(3);
    expect(ev('=RANK(4,A1:A6)', C)).toBe('#N/A');
    expect(ev('=RANK.AVG(5,A1:A6)', C)).toBe(2.5);
    expect(ev('=RANK.AVG(5,A1:A6,1)', C)).toBe(3.5);
    expect(ev('=RANK.EQ(9,A1:A6)', C)).toBe(1);
    expect(ev('=LARGE(A1:A6,2)', C)).toBe(5);
    expect(ev('=LARGE(A1:A6,6)', C)).toBe('#NUM!');
    expect(ev('=SMALL(A1:A6,1)', C)).toBe(1);
    expect(ev('=SMALL(A1:A6,0)', C)).toBe('#NUM!');
    expect(ev('=SUM(LARGE(A1:A6,{1,2}))', C)).toBe(14);
    expect(ev('=MEDIAN(A1:A6)', C)).toBe(5);
    expect(ev('=QUARTILE(A1:A6,1)', C)).toBe(3);
    expect(ev('=PERCENTILE(A1:A6,0.5)', C)).toBe(5);
    expect(ev('=RANK(1,A1:A2)', { A1: '1', A2: '=1/0' })).toBe('#DIV/0!');
    expect(ev('=SUMPRODUCT((A1:A4>2)*A1:A4)', C)).toBe(13);
    expect(ev('=SUMPRODUCT(A1:A4,A1:A4)', C)).toBe(60);
    expect(ev('=0.1+0.2=0.3')).toBe(true);
    expect(ev('=1=1.0000000000000002')).toBe(true);
    expect(ev('=1<1.0001')).toBe(true);
  });
  it('a ranked 10,000-row list sorts the list once, not once per cell (it took 12-16 s)', () => {
    const { e, sorts, ms } = runAll((r) => [String(r % 977), `=RANK(A${r + 1},$A$1:$A$${N})`]);
    expect(show(e.value(0, 0, 1))).toBe(9990); // 0 (11 copies) is the smallest: 9,989 values are larger
    expect(show(e.value(0, 976, 1))).toBe(1); // 976 is the largest (10 or 11 copies), rank 1
    expect(sorts).toBeLessThanOrEqual(2);
    expect(ms).toBeLessThan(30000); // (about 0.3 s on an idle machine)
    const asc = runAll((r) => [String(r), `=RANK.AVG(A${r + 1},$A$1:$A$${N},1)`]);
    expect(show(asc.last)).toBe(N);
    expect(asc.sorts).toBeLessThanOrEqual(2);
  });
  it('LARGE / SMALL over 10,000 rows sort the list once (they took 4-8 s)', () => {
    const l = runAll((r) => [String(r), `=LARGE($A$1:$A$${N},1)`]);
    expect(show(l.last)).toBe(N - 1);
    expect(l.sorts).toBeLessThanOrEqual(2);
    const s = runAll((r) => [String(r), `=SMALL($A$1:$A$${N},${(r % 50) + 1})`]);
    expect(show(s.last)).toBe(49);
    expect(s.sorts).toBeLessThanOrEqual(2);
  });
  it('a conditional SUMPRODUCT compares whole numbers without rounding each one (it took 7-16 s for 2,000 rows)', () => {
    const { e, roundings, ms } = runAll((r) => [String(r), String(r), `=SUMPRODUCT(($A$1:$A$2000>A${r + 1})*$B$1:$B$2000)`], 2000);
    expect(show(e.value(0, 0, 2))).toBe((1999 * 2000) / 2);
    expect(show(e.value(0, 1998, 2))).toBe(1999);
    expect(roundings).toBe(0); // it was 8 million toPrecision calls
    expect(ms).toBeLessThan(60000); // (about 0.6 s on an idle machine)
  });
});

describe('E7: SUMIF / AVERAGEIF resize a short sum range; *IFS need ranges of one size', () => {
  const C = { A1: '1', A2: '2', A3: '3', A4: '4', B1: '10', B2: '20', B3: '30', B4: '40' };
  it('SUMIF / AVERAGEIF use the sum range\'s top-left cell with the criteria range\'s size', () => {
    expect(ev('=SUMIF(A1:A4,">2",B1)', C)).toBe(70);
    expect(ev('=SUMIF(A:A,">2",B1)', C)).toBe(70);
    expect(ev('=SUMIF(A1:A4,">2",B1:B2)', C)).toBe(70);
    expect(ev('=AVERAGEIF(A1:A4,">2",B1)', C)).toBe(35);
    expect(ev('=SUMIF(A1:A4,">2",B1:B4)', C)).toBe(70);
    expect(ev('=SUMIF(A1:A4,">2")', C)).toBe(7);
  });
  it('SUMIFS / AVERAGEIFS / MAXIFS / MINIFS with ranges of different sizes give #VALUE!', () => {
    expect(ev('=SUMIFS(B1:B3,A1:A4,">1")', C)).toBe('#VALUE!');
    expect(ev('=AVERAGEIFS(B1:B3,A1:A4,">1")', C)).toBe('#VALUE!');
    expect(ev('=MAXIFS(B1:B3,A1:A4,">1")', C)).toBe('#VALUE!');
    expect(ev('=MINIFS(B1:B3,A1:A4,">1")', C)).toBe('#VALUE!');
    expect(ev('=SUMIFS(B1:B4,A1:A4,">1")', C)).toBe(90);
    expect(ev('=SUMIFS(B:B,A:A,">1")', C)).toBe(90);
    expect(ev('=AVERAGEIFS(B1:B4,A1:A4,">1")', C)).toBe(30);
  });
});

describe('E8: .xlsx formulas keep the _xlfn. prefix Excel needs', () => {
  it('functions Excel stores with _xlfn. get it back on export', () => {
    for (const f of ['_xlfn.BINOM.DIST(1,2,0.5,FALSE)', '_xlfn.T.TEST(A1:A3,B1:B3,2,1)', '_xlfn.REGEXTEST(A1,"x")', '_xlfn.NETWORKDAYS.INTL(A1,B1,1)', '_xlfn._xlws.FILTER(A1:A3,A1:A3>1)']) {
      expect(toFileFormula(fromFileFormula(f))).toBe(f);
    }
    expect(fromFileFormula('_xlfn.NETWORKDAYS.INTL(A1,B1,1)')).toBe('NETWORKDAYS.INTL(A1,B1,1)');
    expect(toFileFormula('WORKDAY.INTL(A1,5)+NETWORKDAYS.INTL(A1,B1)')).toBe('_xlfn.WORKDAY.INTL(A1,5)+_xlfn.NETWORKDAYS.INTL(A1,B1)');
  });
  it('a function nobody knows keeps the prefix it came with', () => {
    expect(fromFileFormula('_xlfn.FUTUREFN(1)+_xlfn.XLOOKUP(1,A:A,B:B)')).toBe('_xlfn.FUTUREFN(1)+XLOOKUP(1,A:A,B:B)');
    expect(toFileFormula('_xlfn.FUTUREFN(1)+XLOOKUP(1,A:A,B:B)')).toBe('_xlfn.FUTUREFN(1)+_xlfn.XLOOKUP(1,A:A,B:B)');
    expect(toFileFormula('SUM(A1:A3)')).toBe('SUM(A1:A3)');
  });
  it('such a cell still shows the value Excel saved', () => {
    const b = bookOf({ A1: '=_xlfn.FUTUREFN(1)' });
    b.sheets[0].xv = { '0,0': 42 };
    expect(new Engine(b).value(0, 0, 0)).toBe(42);
  });
});

describe('E9: sorting over merged cells of different sizes is refused, as in Excel', () => {
  const sheet = (merges) => ({ name: 'S', data: [['Name', 'Note', ''], ['c', 'long note merged', ''], ['a', 'A-note', 'HIDDEN?'], ['b', 'B-note', '']], fmt: {}, merges });
  it('a merge in some rows only: nothing moves', () => {
    const s = sheet([{ r1: 1, c1: 1, r2: 1, c2: 2 }]);
    const before = JSON.stringify(s.data);
    const g = { r1: 1, c1: 0, r2: 3, c2: 2 };
    expect(mergesBlockSort(s, g)).toBe(true);
    expect(sortRows(s, new Engine({ sheets: [s] }), 0, g, 0, false)).toBe(null);
    expect(JSON.stringify(s.data)).toBe(before);
    expect(s.merges).toEqual([{ r1: 1, c1: 1, r2: 1, c2: 2 }]);
  });
  it('a merge over several rows, or one sticking out of the block, is refused too', () => {
    expect(mergesBlockSort(sheet([{ r1: 1, c1: 1, r2: 2, c2: 1 }]), { r1: 1, c1: 0, r2: 3, c2: 2 })).toBe(true);
    expect(mergesBlockSort(sheet([{ r1: 1, c1: 2, r2: 1, c2: 4 }]), { r1: 1, c1: 0, r2: 3, c2: 2 })).toBe(true);
  });
  it('every row merged the same way, or merges outside the rows sorted: the sort goes ahead', () => {
    const same = sheet([1, 2, 3].map((r) => ({ r1: r, c1: 1, r2: r, c2: 2 })));
    const g = { r1: 1, c1: 0, r2: 3, c2: 2 };
    expect(mergesBlockSort(same, g)).toBe(false);
    expect(sortRows(same, new Engine({ sheets: [same] }), 0, g, 0, false)).toEqual([2, 3, 1]);
    expect(same.data.map((r) => r[0])).toEqual(['Name', 'a', 'b', 'c']);
    const header = sheet([{ r1: 0, c1: 0, r2: 0, c2: 2 }]);
    expect(mergesBlockSort(header, g)).toBe(false);
  });
  it('the message is translated', () => {
    expect(es[MERGE_SORT_MSG]).toBeTruthy();
    expect(fil[MERGE_SORT_MSG]).toBeTruthy();
  });
});

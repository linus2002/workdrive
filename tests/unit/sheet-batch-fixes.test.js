// Spreadsheet fixes: growing ranges and per-row lookups on big sheets, validation lists, number-like text, rounding,
// format codes, references, sheet renames / deletes / inserts, F4, CSV, conditional formatting rules and
// co-editing operations. Results are checked against what Excel gives.
import { describe, it, expect } from 'vitest';
import { Engine, toFileFormula, fromFileFormula, renameSheetInFormula, deleteSheetInFormula, adjustFormula, cycleRefAt, scopedNameKey } from '../../src/sheet/formula';
import { listItems, validates } from '../../src/sheet/dataTools';
import { normalizeBook, newSheet, cfFor, toCsv, inPeriod } from '../../src/sheet/workbook';
import { renameSheet, deleteSheetAt, shiftAxis } from '../../src/sheet/structure';
import { diffBook, applyOps, invertOps, invertDiff, transformOps, ensureSheetIds, copyBook } from '../../src/sheet/collab';

const book = (sheets) => normalizeBook({ sheets: sheets.map(([name, data]) => newSheet(name, data)) });
const ev = (f, rows = []) => { const e = new Engine(book([['Sheet1', [[f], ...rows]]])); const v = e.value(0, 0, 0); return v && v.code ? v.code : v; };
const clone = (v) => JSON.parse(JSON.stringify(v));

describe('big sheets: growing ranges and per-row lookups (findings 1, 2)', () => {
  const N = 10000;
  const sheet = (f) => { const data = [['Name', 'Amt', 'T']]; for (let r = 1; r <= N; r++) data.push([`Cust${r % 2000}`, String(r % 97), f(r)]); return book([['S', data]]); };
  const cases = [
    ['running SUM($B$2:B2)', (r) => `=SUM($B$2:B${r + 1})`, (vals) => vals.reduce((a, b) => a + b, 0)],
    ['COUNTIF($A$2:A2,A2)', (r) => `=COUNTIF($A$2:A${r + 1},A${r + 1})`, () => 5],
    ['VLOOKUP exact', (r) => `=VLOOKUP(A${r + 1},A:B,2,FALSE)`, () => 0],
    ['INDEX/MATCH', (r) => `=INDEX(B:B,MATCH(A${r + 1},A:A,0))`, () => 0],
    ['XLOOKUP', (r) => `=XLOOKUP(A${r + 1},A:A,B:B)`, () => 0],
    ['SUMIFS', (r) => `=SUMIFS(B:B,A:A,A${r + 1})`, null],
  ];
  for (const [label, f, expectLast] of cases) {
    it(`${label} down ${N} rows stays fast`, { retry: 2 }, () => {
      const b = sheet(f);
      const e = new Engine(b);
      const t = performance.now();
      for (let r = 1; r <= N; r++) e.value(0, r, 2);
      const ms = performance.now() - t;
      expect(ms).toBeLessThan(8000); // well under a second alone; generous for busy test machines
      if (expectLast) {
        const want = expectLast(Array.from({ length: N }, (_, i) => (i + 1) % 97));
        if (label.startsWith('running')) expect(e.value(0, N, 2)).toBe(want);
        if (label.startsWith('COUNTIF')) expect(e.value(0, N, 2)).toBe(5); // Cust0 appears every 2000 rows
        if (label.startsWith('VLOOKUP') || label.startsWith('INDEX') || label.startsWith('XLOOKUP')) expect(e.value(0, N, 2)).toBe(2000 % 97); // first Cust0 row: r = 2000
      } else {
        let sum = 0; for (let r = 1; r <= N; r++) if (r % 2000 === 0) sum += r % 97;
        expect(e.value(0, N, 2)).toBe(sum);
      }
    }, 30000);
  }
  it('results match a plain re-calculation when a value changes (no stale running totals)', () => {
    const b = sheet((r) => `=SUM($B$2:B${r + 1})`);
    b.sheets[0].data[500][1] = '1000';
    const e = new Engine(b);
    let want = 0; for (let r = 1; r <= 600; r++) want += r === 500 ? 1000 : r % 97;
    expect(e.value(0, 600, 2)).toBe(want);
  });
});

describe('validation lists (finding 3)', () => {
  const b = book([['Data', [['Pick'], ['']]], ['Lists', [['Apple'], ['Banana'], [''], ['Apple'], ['Cherry'], ['#N/A']]]]);
  b.names = { FRUIT: { name: 'Fruit', ref: 'Lists!$A$1:$A$6' } };
  it('reads a defined name, a whole column, INDIRECT and OFFSET; blanks, errors and repeats left out', () => {
    for (const list of ['=Fruit', '=Lists!A:A', '=INDIRECT("Lists!A1:A6")', '=OFFSET(Lists!$A$1,0,0,6,1)']) {
      expect(listItems({ type: 'list', list, range: { r1: 1, c1: 0, r2: 1, c2: 0 } }, b, 0)).toEqual(['Apple', 'Banana', 'Cherry']);
    }
  });
  it('keeps long lists (more than 500 items) and checks entries against them', () => {
    const many = book([['S', Array.from({ length: 3000 }, (_, i) => [`Item ${i}`])]]);
    const rule = { type: 'list', list: '=$A$1:$A$3000', range: { r1: 0, c1: 1, r2: 9, c2: 1 } };
    expect(listItems(rule, many, 0)).toHaveLength(3000);
    expect(validates(rule, 'Item 2999', many, 0)).toBe(true);
    expect(validates(rule, 'Nope', many, 0)).toBe(false);
  });
  it('custom (formula) and time rules', () => {
    const s = book([['S', [['5', ''], ['', '']]]]);
    const custom = { type: 'custom', a: '=AND(A1>0,A1<10)', range: { r1: 0, c1: 0, r2: 9, c2: 0 } };
    expect(validates(custom, 5, s, 0, { r: 0, c: 0 })).toBe(true);
    expect(validates(custom, 50, s, 0, { r: 0, c: 0 })).toBe(false);
    expect(validates(custom, 3, s, 0, { r: 1, c: 0 })).toBe(true); // A2 is checked with its own value
    const time = { type: 'time', op: 'between', a: '8:00 AM', b: '5:00 PM', range: { r1: 0, c1: 1, r2: 0, c2: 1 } };
    expect(validates(time, 0.5, s, 0)).toBe(true);
    expect(validates(time, 0.9, s, 0)).toBe(false);
  });
});

describe('Excel functions and formats (findings 4, 9, 10, 12, 17-20)', () => {
  const cases = [
    ['=TEXT(45000,"DD/MM/YYYY")', '15/03/2023'], ['=TEXT(45000,"dd/mm/yyyy")', '15/03/2023'], ['=TEXT(0.75,"HH:MM AM/PM")', '06:00 PM'],
    ['=TEXT(45000,"Mmm D, YYYY")', 'Mar 15, 2023'],
    ['=VALUE("1,234.50")', 1234.5], ['="1,000"*2', 2000], ['=VALUE("50%")', 0.5], ['=VALUE("(100)")', -100],
    ['=VALUE("₱1,234.50")', 1234.5], ['=VALUE("PHP 1,500")', 1500], ['="₱1,234.50"+0', 1234.5],
    ['=TRUNC(4.35,2)', 4.35], ['=FLOOR(0.3,0.1)', 0.3], ['=CEILING(1.1,0.1)', 1.1], ['=MROUND(1.15,0.1)', 1.2],
    ['=INT(0.1*3*10)', 3], ['=ROUNDUP(0.1*3,1)', 0.3], ['=ROUNDDOWN(0.29*100,0)', 29],
    ['=TEXT(1234.5678,"# ?/?")', '1234 4/7'], ['=TEXT(0.5,"# ??/??")', ' 1/2 '],
    ['=TEXT(1234567,"[<=9999999]###-####;(###) ###-####")', '123-4567'], ['=TEXT(9175551234,"[<=9999999]###-####;(###) ###-####")', '(917) 555-1234'],
    ['=TEXT(1234,"#,##0_)")', '1,234 '], ['=TEXT("abc","_-@_-")', ' abc '], ['=TEXT("abc","*-@")', 'abc'],
    ['=CHOOSE(1.5,"a","b")', 'a'], ['=CHOOSE(2.9,"a","b")', 'b'],
    ['=PERCENTRANK({1,2,3,4,5,6,7,8,9,10},4)', 0.333], ['=PERCENTRANK.INC({1,2,3,4,5,6,7,8,9,10},4)', 0.333], ['=PERCENTRANK.EXC({1,2,3,4,5,6,7,8,9,10},4)', 0.363],
    ['=DOLLAR(-1234.5)', '(₱1,234.50)'],
    ['=SUM(INDEX(B2:B5,1):INDEX(B2:B5,3))', 6], ['=ROW(INDEX(B:B,7))', 7], ['=SUM(XLOOKUP(2,B2:B5,B2:B5):B5)', 9],
  ];
  for (const [f, want] of cases) it(`${f} = ${JSON.stringify(want)}`, () => expect(ev(f, [['', '1'], ['', '2'], ['', '3'], ['', '4']])).toBe(want));
});

describe('LET / LAMBDA parameters in files (finding 7)', () => {
  it('writes _xlpm. and reads it back', () => {
    expect(toFileFormula('LET(x,1,y,2,x+y)')).toBe('_xlfn.LET(_xlpm.x,1,_xlpm.y,2,_xlpm.x+_xlpm.y)');
    expect(fromFileFormula('_xlfn.LET(_xlpm.x,1,_xlpm.x+1)')).toBe('LET(x,1,x+1)');
    expect(ev(`=${fromFileFormula('_xlfn.LET(_xlpm.x,2,_xlpm.x*3)')}`)).toBe(6);
  });
});

describe('names kept to one sheet (finding 8)', () => {
  it('a sheet\'s own name wins there; others see the workbook\'s; rename and delete carry them', () => {
    const b = book([['Jan', [['10'], ['=Rate']]], ['Feb', [['20'], ['=Rate'], ['=Jan!Rate']]]]);
    b.names = { RATE: { name: 'Rate', ref: 'Jan!$A$1' }, [scopedNameKey('Rate', 'Feb')]: { name: 'Rate', ref: 'Feb!$A$1', sheet: 'Feb' } };
    let e = new Engine(b);
    expect(e.value(0, 1, 0)).toBe(10);
    expect(e.value(1, 1, 0)).toBe(20);
    renameSheet(b, 1, 'February');
    expect(b.names[scopedNameKey('Rate', 'February')]).toMatchObject({ sheet: 'February', ref: 'February!$A$1' });
    expect(b.names[scopedNameKey('Rate', 'Feb')]).toBeUndefined();
    e = new Engine(b);
    expect(e.value(1, 1, 0)).toBe(20);
    deleteSheetAt(b, 1);
    expect(Object.keys(b.names)).toEqual(['RATE']);
  });
});

describe('sheet renames, deletes and inserts (finding 13)', () => {
  it('3-D references follow renames and deletes', () => {
    expect(renameSheetInFormula('=SUM(Jan:Mar!B2)+Jan!A1', 'Jan', 'January 1')).toBe("=SUM('January 1:Mar'!B2)+'January 1'!A1");
    expect(deleteSheetInFormula('=SUM(Jan:Mar!B2)', 'Jan', ['Jan', 'Feb', 'Mar'])).toBe('=SUM(Feb:Mar!B2)');
    expect(deleteSheetInFormula('=SUM(Jan:Mar!B2)', 'Feb', ['Jan', 'Feb', 'Mar'])).toBe('=SUM(Jan:Mar!B2)');
    expect(adjustFormula('=SUM(Jan:Mar!B2:B9)', { formulaSheet: 'X', sheetName: 'Feb', axis: 'row', at: 0, count: 1, sheets: ['Jan', 'Feb', 'Mar'] })).toBe('=SUM(Jan:Mar!B3:B10)');
  });
  it('renaming updates validation lists, conditional formats and names; inserting rows moves 3-D references', () => {
    const b = book([['Jan', [['1']]], ['Feb', [['2']]], ['Sum', [['=SUM(Jan:Feb!A1)']]]]);
    b.sheets[2].validation = [{ id: 'v1', type: 'list', list: '=Jan!$A$1:$A$5', range: { r1: 1, c1: 0, r2: 1, c2: 0 } }];
    b.sheets[2].cf = [{ id: 'c1', type: 'gt', a: '=Jan!$A$1', style: 'red', range: { r1: 0, c1: 0, r2: 0, c2: 0 } }];
    renameSheet(b, 0, 'January');
    expect(b.sheets[2].validation[0].list).toBe('=January!$A$1:$A$5');
    expect(b.sheets[2].cf[0].a).toBe('=January!$A$1');
    expect(b.sheets[2].data[0][0]).toBe('=SUM(January:Feb!A1)');
    shiftAxis(b, 1, 'row', 0, 1); // a row above A1 on Feb, inside the 3-D span
    expect(b.sheets[2].data[0][0]).toBe('=SUM(January:Feb!A2)');
  });
});

describe('F4 in a formula (finding 14)', () => {
  it('cycles the reference at the caret', () => {
    let r = cycleRefAt('=A1+B2', 2);
    expect(r).toEqual({ text: '=$A$1+B2', start: 1, end: 5 });
    r = cycleRefAt(r.text, 3); expect(r.text).toBe('=A$1+B2');
    r = cycleRefAt(r.text, 3); expect(r.text).toBe('=$A1+B2');
    r = cycleRefAt(r.text, 3); expect(r.text).toBe('=A1+B2');
    expect(cycleRefAt('=SUM(A1:B5)', 6).text).toBe('=SUM($A$1:$B$5)');
    expect(cycleRefAt("='My Sheet'!C3*2", 14).text).toBe("='My Sheet'!$C$3*2");
    expect(cycleRefAt('=SUM(A:A)', 6).text).toBe('=SUM($A:$A)');
    expect(cycleRefAt('="text"', 3)).toBeNull();
  });
});

describe('CSV (finding 16)', () => {
  it('negative peso amounts and PHP amounts are not marked as text', () => {
    expect(toCsv([['-₱1,234.50', '(₱100.00)', '-PHP 5', '=cmd']])).toBe("\"-₱1,234.50\",(₱100.00),-PHP 5,'=cmd");
  });
});

describe('conditional formatting rules (finding 5)', () => {
  const s0 = () => book([['S', [['5', '10'], ['10', ''], ['15', ''], ['', ''], ['#N/A', '']]]]);
  const hit = (b, rule, r, c = 0) => !!cfFor(b.sheets[0], new Engine(b), 0, r, c, new Map())?.fill;
  const R = { r1: 0, c1: 0, r2: 4, c2: 0 };
  it('comparisons, operands that are formulas, blanks and errors', () => {
    const b = s0();
    const check = (rule, want) => { b.sheets[0].cf = [{ id: 'x', range: R, style: 'red', ...rule }]; expect([0, 1, 2, 3, 4].map((r) => hit(b, rule, r))).toEqual(want); };
    check({ type: 'ge', a: '10' }, [false, true, true, false, false]);
    check({ type: 'le', a: '=$B$1' }, [true, true, false, false, false]);
    check({ type: 'ne', a: '10' }, [true, false, true, false, false]);
    check({ type: 'notBetween', a: '6', b: '12' }, [true, false, true, false, false]);
    check({ type: 'blank' }, [false, false, false, true, false]);
    check({ type: 'errors' }, [false, false, false, false, true]);
    check({ type: 'formula', a: '=MOD(A1,2)=1' }, [true, false, true, false, false]); // relative: each row checks itself
  });
  it('several areas, custom colours and bold', () => {
    const b = s0();
    b.sheets[0].cf = [{ id: 'x', type: 'gt', a: '7', range: { r1: 0, c1: 0, r2: 0, c2: 0 }, more: [{ r1: 2, c1: 0, r2: 2, c2: 0 }], style: 'custom', fill: '#123456', b: true }];
    const e = new Engine(b);
    expect(cfFor(b.sheets[0], e, 0, 2, 0, new Map())).toEqual({ fill: '#123456', b: true });
    expect(cfFor(b.sheets[0], e, 0, 1, 0, new Map())).toBeNull(); // 10 > 7 but row 2 isn't in the rule
  });
  it('time periods, weeks starting on Sunday', () => {
    const today = 46000; // a Tuesday (WEEKDAY 3)
    expect(inPeriod(today + 0.5, 'today', today)).toBe(true);
    expect(inPeriod(today - 1, 'yesterday', today)).toBe(true);
    expect(inPeriod(today - 2, 'thisWeek', today)).toBe(true); // Sunday
    expect(inPeriod(today - 3, 'thisWeek', today)).toBe(false);
    expect(inPeriod(today - 3, 'lastWeek', today)).toBe(true);
    expect(inPeriod(today - 6, 'last7Days', today)).toBe(true);
    expect(inPeriod(today - 7, 'last7Days', today)).toBe(false);
  });
});

describe('co-editing operations (findings 11, 22)', () => {
  const base = () => {
    const b = book([['S', [['a', 'b'], ['c', 'd']]]]);
    ensureSheetIds(b);
    b.sheets[0].fmt['0,0'] = { b: true };
    b.sheets[0].cf = [{ id: 'c1', type: 'gt', a: '1', style: 'red', range: { r1: 0, c1: 0, r2: 5, c2: 0 } }];
    b.sheets[0].filter = { r1: 0, c1: 0, r2: 5, c2: 1, hide: {} };
    b.names = { ONE: { name: 'One', ref: 'S!$A$1' } };
    return b;
  };
  it('two people formatting the same cell both keep their change', () => {
    const b = base();
    const x = copyBook(b); x.sheets[0].fmt['0,0'] = { b: true, fill: '#FF0000' };
    const y = copyBook(b); y.sheets[0].fmt['0,0'] = { b: true, i: true };
    const opsX = diffBook(b, x); const opsY = diffBook(b, y);
    expect(opsX).toEqual([{ t: 'mapp', s: b.sheets[0].id, f: 'fmt', k: '0,0', p: { fill: '#FF0000' } }]);
    const end = applyOps(applyOps(copyBook(b), opsX), opsY);
    expect(end.sheets[0].fmt['0,0']).toEqual({ b: true, fill: '#FF0000', i: true });
  });
  it('rules, filter columns and names are sent one at a time', () => {
    const b = base();
    const x = copyBook(b);
    x.sheets[0].cf = [...x.sheets[0].cf, { id: 'c2', type: 'lt', a: '0', style: 'red', range: { r1: 0, c1: 1, r2: 5, c2: 1 } }];
    x.sheets[0].filter = { ...x.sheets[0].filter, hide: { 1: ['d'] } };
    x.names = { ...x.names, TWO: { name: 'Two', ref: 'S!$B$1' } };
    const ops = diffBook(b, x);
    expect(ops.map((o) => o.t).sort()).toEqual(['bk', 'filt', 'item']);
    const y = copyBook(b);
    y.sheets[0].cf = [{ ...y.sheets[0].cf[0], a: '5' }];
    const end = applyOps(applyOps(copyBook(b), diffBook(b, y)), ops);
    expect(end.sheets[0].cf.map((r) => [r.id, r.a])).toEqual([['c1', '5'], ['c2', '0']]);
    expect(end.sheets[0].filter.hide).toEqual({ 1: ['d'] });
    expect(Object.keys(end.names).sort()).toEqual(['ONE', 'TWO']);
  });
  it('a rule added while someone inserts rows moves with them', () => {
    const b = base();
    const x = copyBook(b);
    x.sheets[0].cf = [...x.sheets[0].cf, { id: 'c2', type: 'lt', a: '=$A$2', style: 'red', range: { r1: 1, c1: 1, r2: 3, c2: 1 } }];
    const ops = diffBook(b, x);
    const shift = { t: 'shift', s: b.sheets[0].id, axis: 'row', at: 0, count: 2, name: 'S' };
    const moved = transformOps(ops, [shift]);
    expect(moved[0].v.range).toEqual({ r1: 3, c1: 1, r2: 5, c2: 1 });
    expect(moved[0].v.a).toBe('=$A$4');
  });
  it('undo read from the operations matches undo from a full comparison', () => {
    const b = base();
    const x = copyBook(b);
    x.sheets[0].data[0][0] = 'changed';
    x.sheets[0].fmt['0,0'] = { i: true };
    x.sheets[0].cf = [];
    x.sheets[0].filter.hide = { 0: ['a'] };
    x.names = {};
    const ops = diffBook(b, x);
    const inv = invertDiff(b, x, ops);
    const back = applyOps(copyBook(x), inv);
    expect(clone(back)).toEqual(clone(applyOps(copyBook(x), diffBook(x, b))));
    expect(back.sheets[0].data[0][0]).toBe('a');
    expect(back.sheets[0].cf).toHaveLength(1);
    expect(invertOps(b, x, ops)).toEqual(inv);
  });
  it('old whole-field operations still apply', () => {
    const b = base();
    const end = applyOps(copyBook(b), [{ t: 'sf', s: b.sheets[0].id, f: 'cf', v: [] }, { t: 'bf', f: 'names', v: {} }]);
    expect(end.sheets[0].cf).toEqual([]);
    expect(end.names).toEqual({});
  });
});

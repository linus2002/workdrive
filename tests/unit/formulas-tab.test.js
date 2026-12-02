import { describe, it, expect } from 'vitest';
import { Engine } from '../../src/sheet/formula.js';
import { newSheet, normalizeBook, shiftAxis, renameSheet } from '../../src/sheet/workbook.js';
import { evaluationSteps, dependentsOf, formulaRefs, errorCells } from '../../src/sheet/audit.js';

const one = (f, names) => new Engine({ names, sheets: [{ name: 'Sheet1', fmt: {}, data: [[`=${f}`], ['10', '20', '30'], ['-1000', '300', '400', '500']] }] }).value(0, 0, 0);

describe('financial functions (Excel documentation examples)', () => {
  const cases = {
    'PMT(0.05/12,60,10000)': -188.71, 'FV(0.06/12,10,-200,-500,1)': 2581.40, 'PV(0.08/12,240,500)': -59777.15,
    'NPER(0.12/12,-100,-1000,10000,1)': 59.67, 'NPV(0.1,-10000,3000,4200,6800)': 1188.44, 'IPMT(0.1/12,1,36,8000)': -66.67,
    'IPMT(0.1,3,3,8000)': -292.45, 'PPMT(0.1/12,1,24,2000)': -75.62, 'SLN(30000,7500,10)': 2250,
  };
  for (const [f, want] of Object.entries(cases)) it(f, () => expect(one(f)).toBeCloseTo(want, 1));
  it('RATE and IRR converge', () => {
    expect(one('RATE(48,-200,8000)*12')).toBeCloseTo(0.0924, 3);
    expect(one('IRR(A3:D3)')).toBeCloseTo(0.0890, 3);
  });
});

describe('defined names', () => {
  it('resolve to ranges, constants and formulas; unknown names are #NAME?, loops are #CIRC!', () => {
    expect(one('SUM(Nums)', { NUMS: { name: 'Nums', ref: 'Sheet1!$A$2:$C$2' } })).toBe(60);
    expect(one('Tax*100', { TAX: { name: 'Tax', ref: '=0.12' } })).toBeCloseTo(12);
    expect(one('Foo').code).toBe('#NAME?');
    expect(one('Loop', { LOOP: { name: 'Loop', ref: 'Loop+1' } }).code).toBe('#CIRC!');
  });
  it('survive normalizeBook, move with inserted rows and follow sheet renames', () => {
    const book = normalizeBook({ calc: 'manual', names: { NUMS: { name: 'Nums', ref: 'Sheet1!$A$2:$C$2' } }, sheets: [newSheet('Sheet1', [['x'], ['1', '2', '3']])] });
    expect(book.calc).toBe('manual');
    shiftAxis(book, 0, 'row', 0, 2);
    expect(book.names.NUMS.ref).toBe('Sheet1!$A$4:$C$4');
    renameSheet(book, 0, 'Data');
    expect(book.names.NUMS.ref).toBe('Data!$A$4:$C$4');
    expect(new Engine({ ...book, sheets: [{ ...book.sheets[0], data: [...book.sheets[0].data, ['=SUM(Nums)']] }] }).value(0, 4, 0)).toBe(6);
  });
});

describe('formula auditing', () => {
  const book = {
    names: { RATE: { name: 'Rate', ref: 'Sheet1!$B$1' } },
    sheets: [{ name: 'Sheet1', fmt: {}, data: [
      ['10', '0.5', '=IF(A1>5,A1*Rate+SUM(A2:A3),"low")'],
      ['1', '=A1/0', '=(A1+A2)*2'],
      ['2', '', '=Sheet2!A1+C1'],
    ] }, { name: 'Sheet2', fmt: {}, data: [['=Sheet1!A1*3']] }],
  };
  it('lists precedents (names resolved) and dependents across sheets', () => {
    expect(formulaRefs(book, 0, book.sheets[0].data[0][2])).toEqual([
      { si: 0, r1: 0, c1: 0, r2: 0, c2: 0 }, { si: 0, r1: 0, c1: 0, r2: 0, c2: 0 }, { si: 0, r1: 0, c1: 1, r2: 0, c2: 1 }, { si: 0, r1: 1, c1: 0, r2: 2, c2: 0 },
    ]);
    expect(dependentsOf(book, 0, 0, 0)).toEqual([{ si: 0, r: 0, c: 2 }, { si: 0, r: 1, c: 1 }, { si: 0, r: 1, c: 2 }, { si: 1, r: 0, c: 0 }]);
  });
  it('finds error cells', () => {
    expect(errorCells(new Engine(book), book.sheets[0], 0).map((x) => x.code)).toEqual(['#DIV/0!']);
  });
  it('evaluates step by step, innermost first, ending with the result', () => {
    const eng = new Engine(book);
    const steps = evaluationSteps(eng, 0, 0, 2, book.sheets[0].data[0][2]);
    expect(steps[0]).toBe('=IF(A1>5,A1*Rate+SUM(A2:A3),"low")');
    expect(steps[1]).toBe('=IF(10>5,A1*Rate+SUM(A2:A3),"low")');
    expect(steps).toContain('=IF(TRUE,5+3,"low")');
    expect(steps[steps.length - 1]).toBe('=8');
    expect(evaluationSteps(eng, 0, 1, 2, '=(A1+A2)*2')).toEqual(['=(A1+A2)*2', '=(10+A2)*2', '=(10+1)*2', '=11*2', '=22']);
  });
});

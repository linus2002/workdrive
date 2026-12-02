import { describe, it, expect } from 'vitest';
import { Engine } from '../../src/sheet/formula.js';
import { parseDelimited, rowsFromJson, flashFill, validates, listItems, advancedMatches, consolidate, goalSeek, linearForecast } from '../../src/sheet/dataTools.js';

const book = (data, more = {}) => ({ sheets: [{ name: 'Sheet1', fmt: {}, data }], ...more });

describe('Get Data parsing', () => {
  it('splits delimited text, guessing the delimiter and keeping quoted commas and newlines', () => {
    expect(parseDelimited('a,b,c\n1,"x, y",3\n').rows).toEqual([['a', 'b', 'c'], ['1', 'x, y', '3']]);
    expect(parseDelimited('a;b\n1;2').delimiter).toBe(';');
    expect(parseDelimited('a\tb\n"line\nbreak"\t2').rows).toEqual([['a', 'b'], ['line\nbreak', '2']]);
  });
  it('turns JSON into rows', () => {
    expect(rowsFromJson([{ name: 'A', qty: 2 }, { name: 'B', price: 3 }])).toEqual([['name', 'qty', 'price'], ['A', '2', ''], ['B', '', '3']]);
    expect(rowsFromJson({ data: [[1, 2], [3, 4]] })).toEqual([['1', '2'], ['3', '4']]);
  });
});

describe('Flash Fill', () => {
  it('learns first names, last names, initials and recombinations', () => {
    const names = [['Nancy Davolio'], ['Andrew Fuller'], ['Janet Leverling']];
    expect(flashFill([{ sources: names[0], out: 'Nancy' }], names.slice(1))).toEqual(['Andrew', 'Janet']);
    expect(flashFill([{ sources: names[0], out: 'Davolio' }], names.slice(1))).toEqual(['Fuller', 'Leverling']);
    expect(flashFill([{ sources: names[0], out: 'N.D.' }], names.slice(1))).toEqual(['A.F.', 'J.L.']);
    expect(flashFill([{ sources: names[0], out: 'DAVOLIO, Nancy' }], names.slice(1))).toEqual(['FULLER, Andrew', 'LEVERLING, Janet']);
    expect(flashFill([{ sources: ['nancy@contoso.com'], out: 'nancy' }], [['andrew@fabrikam.com']])).toEqual(['andrew']);
  });
  it('uses several examples to pick between readings', () => {
    // "Mary Ann Smith" → last token, so the second example disambiguates "2nd token" from "last token".
    const ex = [{ sources: ['John Smith'], out: 'Smith' }, { sources: ['Mary Ann Jones'], out: 'Jones' }];
    expect(flashFill(ex, [['Bo Peep'], ['Ana Maria Lopez']])).toEqual(['Peep', 'Lopez']);
  });
});

describe('Data Validation', () => {
  const b = book([['Red'], ['Green'], ['Blue']]);
  it('checks numbers, dates, text length and lists', () => {
    expect(validates({ type: 'whole', op: 'between', a: '1', b: '10' }, 5, b, 0)).toBe(true);
    expect(validates({ type: 'whole', op: 'between', a: '1', b: '10' }, 5.5, b, 0)).toBe(false);
    expect(validates({ type: 'decimal', op: '>', a: '0' }, -1, b, 0)).toBe(false);
    expect(validates({ type: 'textLength', op: '<=', a: '3' }, 'abcd', b, 0)).toBe(false);
    expect(validates({ type: 'list', list: 'Yes, No' }, 'no', b, 0)).toBe(true);
    expect(validates({ type: 'list', list: '=$A$1:$A$3' }, 'Purple', b, 0)).toBe(false);
    expect(listItems({ list: '=Sheet1!$A$1:$A$3' }, b, 0)).toEqual(['Red', 'Green', 'Blue']);
    expect(validates({ type: 'whole', op: '>', a: '0', allowBlank: false }, '', b, 0)).toBe(false);
  });
});

describe('Advanced Filter, Consolidate, Goal Seek, Forecast', () => {
  it('filters with AND across a row and OR across rows; text means "begins with"', () => {
    const b = book([
      ['Region', 'Sales'], ['East', '100'], ['West', '300'], ['Eastern', '50'], ['North', '500'],
      [], ['Region', 'Sales'], ['East', '>60'], ['', '>400'],
    ]);
    const e = new Engine(b);
    expect(advancedMatches(e, 0, { r1: 0, c1: 0, r2: 4, c2: 1 }, { r1: 6, c1: 0, r2: 8, c2: 1 })).toEqual([1, 4]);
  });
  it('consolidates by labels', () => {
    const b = { sheets: [
      { name: 'Q1', fmt: {}, data: [['', 'Units'], ['Apples', '10'], ['Pears', '5']] },
      { name: 'Q2', fmt: {}, data: [['', 'Units'], ['Pears', '7'], ['Plums', '2']] },
    ] };
    const out = consolidate(new Engine(b), [{ si: 0, r1: 0, c1: 0, r2: 2, c2: 1 }, { si: 1, r1: 0, c1: 0, r2: 2, c2: 1 }], 'sum', { top: true, left: true });
    expect(out).toEqual([['', 'Units'], ['Apples', '10'], ['Pears', '12'], ['Plums', '2']]);
  });
  it('goal seeks a loan amount for a target payment', () => {
    const b = book([['0.05'], ['60'], ['10000'], ['=PMT(A1/12,A2,A3)']]);
    const res = goalSeek(b, 0, { r: 3, c: 0 }, { r: 2, c: 0 }, -250);
    expect(res.ok).toBe(true);
    expect(res.value).toBeCloseTo(13247.68, 1);
    expect(b.sheets[0].data[2][0]).toBe('10000'); // left untouched; the editor writes the answer
  });
  it('forecasts a straight line with a widening band', () => {
    const f = linearForecast([10, 12, 14, 16, 18], 3);
    expect(f.forecast.map((x) => Math.round(x))).toEqual([20, 22, 24]);
    expect(f.upper[2] - f.lower[2]).toBeGreaterThanOrEqual(f.upper[0] - f.lower[0]);
  });
  it('SUBTOTAL skips other subtotals', () => {
    const e = new Engine(book([['1'], ['2'], ['=SUBTOTAL(9,A1:A2)'], ['4'], ['=SUBTOTAL(9,A4)'], ['=SUBTOTAL(9,A1:A5)'], ['=SUBTOTAL(1,A1:A2)']]));
    expect(e.value(0, 2, 0)).toBe(3);
    expect(e.value(0, 5, 0)).toBe(7);
    expect(e.value(0, 6, 0)).toBe(1.5);
  });
});

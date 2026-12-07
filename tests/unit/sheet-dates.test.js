import { describe, it, expect } from 'vitest';
import { autoDateFormat } from '../../src/sheet/format';
import { fillRange, newSheet, getRaw } from '../../src/sheet/workbook';
import { dateToSerial } from '../../src/sheet/formula';

const dateFmt = { nf: 'shortDate' };
const sheetWith = (vals) => { const s = newSheet('S', vals.map((v) => [String(v)])); vals.forEach((_, r) => { s.fmt[`${r},0`] = dateFmt; }); return s; };

describe('dates in formulas and the fill handle', () => {
  it('=A2+30 on a date cell is a date; =A2-B2 of two dates is a number', () => {
    const fmtOf = (n) => (n.r === 1 && n.c === 0 ? 'shortDate' : n.r === 1 && n.c === 1 ? 'shortDate' : undefined);
    expect(autoDateFormat('=A2+30', fmtOf)).toEqual({ nf: 'shortDate' });
    expect(autoDateFormat('=A2-B2', fmtOf)).toBe(null);
    expect(autoDateFormat('=C5+1', fmtOf)).toBe(null);
  });
  it('one date fills by a day', () => {
    const d = dateToSerial(2026, 12, 7);
    const s = sheetWith([d]);
    fillRange(s, { r1: 0, c1: 0, r2: 0, c2: 0 }, { r1: 0, c1: 0, r2: 2, c2: 0 });
    expect([getRaw(s, 1, 0), getRaw(s, 2, 0)]).toEqual([String(d + 1), String(d + 2)]);
  });
  it('monthly dates fill by month, month ends stay month ends', () => {
    const s = sheetWith([dateToSerial(2026, 12, 7), dateToSerial(2027, 1, 7)]);
    fillRange(s, { r1: 0, c1: 0, r2: 1, c2: 0 }, { r1: 0, c1: 0, r2: 3, c2: 0 });
    expect([getRaw(s, 2, 0), getRaw(s, 3, 0)]).toEqual([String(dateToSerial(2027, 2, 7)), String(dateToSerial(2027, 3, 7))]);
    const e = sheetWith([dateToSerial(2027, 1, 31), dateToSerial(2027, 2, 28)]);
    fillRange(e, { r1: 0, c1: 0, r2: 1, c2: 0 }, { r1: 0, c1: 0, r2: 2, c2: 0 });
    expect(getRaw(e, 2, 0)).toBe(String(dateToSerial(2027, 3, 31)));
  });
});

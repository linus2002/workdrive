import { describe, it, expect } from 'vitest';
import { Engine, staleFormulas } from '../../src/sheet/formula';

describe("formulas that can't be calculated here", () => {
  it('show Excel’s saved value and are reported', () => {
    const book = { sheets: [{ name: 'S', fmt: {}, data: [['5', '=NOTAREALFN(A1)', '=A1*2']], xv: { '0,1': 42 } }] };
    const e = new Engine(book);
    expect(e.value(0, 0, 1)).toBe(42);
    expect(e.fromExcel.has('0:0:1')).toBe(true);
    expect(e.value(0, 0, 2)).toBe(10);
    expect(staleFormulas(book)).toEqual({ count: 1, names: ['NOTAREALFN'] });
  });
});

import { describe, it, expect } from 'vitest';
import { fromExcelFormat, toExcelFormat, display, editText } from '../../src/sheet/format';
import { dateToSerial } from '../../src/sheet/formula';

describe('Excel custom number formats are kept', () => {
  it('timesheets, day-first dates, red negatives, millions', () => {
    const hours = fromExcelFormat(null, '[h]:mm');
    expect(hours).toEqual({ nf: 'custom', code: '[h]:mm' });
    expect(display(1.5, hours).text).toBe('36:00');
    const dmy = fromExcelFormat(null, 'dd/mm/yyyy');
    expect(display(dateToSerial(2026, 12, 7), dmy).text).toBe('07/12/2026');
    const red = fromExcelFormat(null, '#,##0.00;[Red](#,##0.00)');
    expect(display(-1234.5, red)).toMatchObject({ text: '(1,234.50)', color: '#FF0000' });
    expect(display(1234.5, red).color).toBe(null);
    expect(display(2500000, fromExcelFormat(null, '0.0,,"M"')).text).toBe('2.5M');
  });
  it('plain formats still map to the built-in ones, and codes are saved back as they were', () => {
    expect(fromExcelFormat(null, '#,##0.00')).toEqual({ nf: 'number', dp: 2, sep: true });
    expect(fromExcelFormat(14, null)).toEqual({ nf: 'shortDate' });
    expect(toExcelFormat({ nf: 'custom', code: 'dd/mm/yyyy' })).toEqual({ code: 'dd/mm/yyyy' });
  });
  it('a date in a custom date format edits as a date', () => {
    expect(editText(String(dateToSerial(2026, 12, 7)), { nf: 'custom', code: 'dd/mm/yyyy' })).toBe('12/7/2026');
  });
});

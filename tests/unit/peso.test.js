import { describe, it, expect } from 'vitest';
import { parseInput, display, toExcelFormat, fromExcelFormat, csvValue } from '../../src/sheet/format';

describe('peso and other currencies', () => {
  it('typing ₱ or PHP amounts stores numbers in peso format', () => {
    expect(parseInput('₱1,500.50')).toEqual({ raw: '1500.5', fmt: { nf: 'currency', dp: 2, sym: '₱' } });
    expect(parseInput('PHP 1,500')).toEqual({ raw: '1500', fmt: { nf: 'currency', dp: 0, sym: '₱' } });
    expect(parseInput('php1500').raw).toBe('1500');
    expect(parseInput('-₱5').raw).toBe('-5');
    expect(parseInput('(₱5)').raw).toBe('-5');
    expect(parseInput('€20').fmt.sym).toBe('€');
    expect(parseInput('$1,200')).toEqual({ raw: '1200', fmt: { nf: 'currency', dp: 0, sym: undefined } });
  });
  it('shows the symbol', () => {
    expect(display(1500.5, { nf: 'currency', dp: 2, sym: '₱' }).text).toBe('₱1,500.50');
    expect(display(-3, { nf: 'currency', dp: 2 }).text).toBe('-$3.00');
    expect(display(10, { nf: 'accounting', dp: 2, sym: '₱' }).prefix).toBe('₱');
  });
  it('keeps the symbol through Excel files', () => {
    expect(toExcelFormat({ nf: 'currency', dp: 2, sym: '₱' }).code).toBe('"₱"#,##0.00');
    expect(fromExcelFormat(null, '"₱"#,##0.00')).toEqual({ nf: 'currency', dp: 2, sym: '₱' });
    expect(fromExcelFormat(null, '[$₱-3409]#,##0.00')).toEqual({ nf: 'currency', dp: 2, sym: '₱' });
    expect(fromExcelFormat(null, '_("₱"* #,##0.00_);_("₱"* (#,##0.00);_("₱"* "-"??_);_(@_)')).toEqual({ nf: 'accounting', dp: 2, sym: '₱' });
    // Shown exactly as Excel shows it ("PHP 1,234.50"): the format code is kept.
    expect(fromExcelFormat(null, '"PHP "#,##0.00')).toEqual({ nf: 'custom', code: '"PHP "#,##0.00' });
    expect(fromExcelFormat(null, '"$"#,##0.00')).toEqual({ nf: 'currency', dp: 2 });
    expect(fromExcelFormat(null, '#,##0.00')).toEqual({ nf: 'number', dp: 2, sep: true });
  });
  it('CSV peso amounts are numbers', () => {
    expect(csvValue('₱2,000.00').raw).toBe('2000');
  });
});

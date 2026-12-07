import { describe, it, expect } from 'vitest';
import { bookFromCsv, valuesOf, toCsv } from '../../src/sheet/workbook';
import { Engine } from '../../src/sheet/formula';

const csv = [
  'Name,Mobile,Account,Code,Amount,Date,Note',
  'Ana,09171234567,1234567890123456789,0012,"1,234.50",2026-01-15,"line one',
  'line two"',
  '',
  'Ben,+63 917 123 4567,42,7,500,1/31/2026,=HYPERLINK("x")',
].join('\r\n');

describe('opening a CSV file', () => {
  const book = bookFromCsv({ name: 'people.csv' }, csv);
  const shown = valuesOf(book, 0);
  it('keeps phone numbers, long ids and leading zeros exactly', () => {
    expect(shown[1][1]).toBe('09171234567');
    expect(shown[1][2]).toBe('1234567890123456789');
    expect(shown[1][3]).toBe('0012');
    expect(shown[3][1]).toBe('+63 917 123 4567');
  });
  it('keeps blank lines and line breaks inside quotes', () => {
    expect(shown[1][6]).toBe('line one\nline two');
    expect(shown[2].every((v) => v === '' || v == null)).toBe(true);
    expect(shown[3][0]).toBe('Ben');
  });
  it('reads amounts with commas and dates as numbers, so totals work', () => {
    const s = book.sheets[0];
    s.data[5] = ['', '', '', '', '=SUM(E2:E4)', '=F4-F2'];
    const e = new Engine(book);
    expect(e.value(0, 5, 4)).toBe(1734.5);
    expect(e.value(0, 5, 5)).toBe(16);
  });
  it('never runs formulas from the file, and saving back keeps the values', () => {
    expect(book.sheets[0].data[3][6]).toBe('=HYPERLINK("x")');
    expect(shown[3][6]).toBe('=HYPERLINK("x")');
    const out = toCsv(valuesOf(bookFromCsv({ name: 'p.csv' }, csv), 0));
    expect(out).toContain('09171234567');
    expect(out).toContain('1234567890123456789');
    expect(out).toContain(',0012,');
  });
});

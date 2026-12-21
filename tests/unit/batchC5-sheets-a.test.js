// Batch C, audit 5 — Sheets editor: E11 (date/time text), E14 (Sort A→Z order), E15 (Ctrl+; edits), E16 (Alt+Enter wraps),
// E20 (Find & Replace wildcards).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { Engine, parseDateText, dateToSerial } from '../../src/sheet/formula.js';
import { parseInput, editText } from '../../src/sheet/format.js';
import { sortRows } from '../../src/sheet/workbook.js';
import { textMatches, replaceText, findPattern, stampText, wrapsEntry } from '../../src/sheet/editorOps.js';

const book = (rows) => ({ sheets: [{ name: 'S', data: rows, fmt: {}, colW: {}, rowH: {}, merges: [] }] });
const calc = (f) => new Engine(book([[f]])).value(0, 0, 0);
const Y = new Date().getFullYear();

describe('E11: date and time text Excel recognises', () => {
  it('typing stores dates and times with the format Excel picks', () => {
    expect(parseInput('2024/03/04')).toEqual({ raw: '45355', fmt: { nf: 'shortDate' } });
    expect(parseInput('5-Mar')).toEqual({ raw: String(dateToSerial(Y, 3, 5)), fmt: { nf: 'custom', code: 'd-mmm' } });
    expect(parseInput('3-Apr').raw).toBe(String(dateToSerial(Y, 4, 3)));
    expect(parseInput('Mar 5').raw).toBe(String(dateToSerial(Y, 3, 5)));
    expect(parseInput('Mar-2024')).toEqual({ raw: '45352', fmt: { nf: 'custom', code: 'mmm-yy' } });
    expect(parseInput('March 2024').raw).toBe('45352');
    expect(parseInput('12/2024').raw).toBe(String(dateToSerial(2024, 12, 1)));
    expect(parseInput('5 PM')).toEqual({ raw: String(17 / 24), fmt: { nf: 'custom', code: 'h:mm AM/PM' } });
    expect(parseInput('25:00')).toEqual({ raw: String(25 / 24), fmt: { nf: 'custom', code: '[h]:mm:ss' } });
    expect(parseInput('14:30').fmt).toEqual({ nf: 'time' });
  });
  it('keeps text that only looks like one', () => {
    expect(parseInput('5 apples')).toEqual({ raw: '5 apples' });
    expect(parseInput('Item 5')).toEqual({ raw: 'Item 5' });
    expect(parseInput('Monkey-2024')).toEqual({ raw: 'Monkey-2024' });
    expect(parseInput('13/2024')).toEqual({ raw: '13/2024' });
    expect(parseInput('13 PM')).toEqual({ raw: '13 PM' });
    expect(parseDateText('2024-03-04 25:00')).toBeNaN(); // a date with a time keeps hours below 24
  });
  it('a cell already showing a date keeps its format', () => {
    expect(parseInput('5-Mar', { nf: 'custom', code: 'dd/mm/yyyy' }).fmt).toBeNull();
    expect(parseInput('5-Mar', { nf: 'longDate' }).fmt).toBeNull();
  });
  it('a time-of-day custom format edits as a time, not 1/0/1900', () => {
    expect(editText(String(17 / 24), { nf: 'custom', code: 'h:mm AM/PM' })).toBe('5:00:00 PM');
  });
  it('DATEVALUE, TIMEVALUE and HOUR read the same text', () => {
    expect(calc('=DATEVALUE("2024/03/04")')).toBe(45355);
    expect(calc('=DATEVALUE("5-Mar")')).toBe(dateToSerial(Y, 3, 5));
    expect(calc('=DATEVALUE("Mar-2024")')).toBe(45352);
    expect(calc('=TIMEVALUE("5 PM")')).toBeCloseTo(0.70833, 4);
    expect(calc('=TIMEVALUE("25:00")')).toBeCloseTo(0.041667, 5);
    expect(calc('=HOUR("25:30")')).toBe(1);
  });
});

describe('E14: Sort A→Z orders like Excel and SORT()', () => {
  const sorted = (vals, desc = false) => {
    const sh = book(vals.map((v) => [v])).sheets[0];
    const b = { sheets: [sh] };
    sortRows(sh, new Engine(b), 0, { r1: 0, c1: 0, r2: vals.length - 1, c2: 0 }, 0, desc);
    return vals.map((_, i) => sh.data[i]?.[0] ?? '');
  };
  it('text character by character, case ignored (a10 before a9)', () => {
    expect(sorted(['a9', 'a10', 'A-10', 'A-2'])).toEqual(['A-10', 'A-2', 'a10', 'a9']);
    const sortFn = new Engine(book([['a9'], ['a10'], ['=SORT(A1:A2)']])).value(0, 2, 0);
    expect(sortFn).toBe('a10');
  });
  it('descending puts errors first, then TRUE/FALSE, text, numbers; blanks last', () => {
    expect(sorted(['b', '=1/0', 'TRUE', '5', '', 'a'], true)).toEqual(['=1/0', 'TRUE', 'b', 'a', '5', '']);
    expect(sorted(['b', '=1/0', 'TRUE', '5', '', 'a'])).toEqual(['5', 'a', 'b', 'TRUE', '=1/0', '']);
  });
  it('a formula returning "" is text, not an empty cell', () => {
    const out = sorted(['b', '', '=""', 'a']);
    expect(out).toEqual(['=""', 'a', 'b', '']);
  });
});

describe('E15: Ctrl+; and Ctrl+Shift+; start an edit', () => {
  it('stamps the date and the time as Excel types them', () => {
    const d = new Date(2026, 11, 15, 15, 7);
    expect(stampText(false, d)).toBe('12/15/2026');
    expect(stampText(true, d)).toBe('3:07 PM');
    expect(stampText(true, new Date(2026, 0, 1, 0, 5))).toBe('12:05 AM');
  });
  it('the shortcuts open the editor instead of writing the cell', () => {
    const src = readFileSync(new URL('../../src/sheet/SheetEditor.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/';': \(\) => \{ if \(!readOnly\) startEdit\(stampText\(false\), 'enter'\); \}/);
    expect(src).toMatch(/':': \(\) => \{ if \(!readOnly\) startEdit\(stampText\(true\), 'enter'\); \}/);
    // While editing, they insert at the caret.
    expect(src).toMatch(/const ins = stampText\(e\.shiftKey \|\| e\.key === ':'\);/);
  });
});

describe('E16: Alt+Enter turns on Wrap Text', () => {
  it('text with a line break wraps; formulas, single lines and wrapped cells are left alone', () => {
    expect(wrapsEntry('line1\nline2', {})).toBe(true);
    expect(wrapsEntry('line1 line2', {})).toBe(false);
    expect(wrapsEntry('line1\nline2', { wrap: true })).toBe(false);
    expect(wrapsEntry('="a"&CHAR(10)&"b"\n', {})).toBe(false);
  });
  it('committing an edit applies it', () => {
    const src = readFileSync(new URL('../../src/sheet/SheetEditor.jsx', import.meta.url), 'utf8');
    expect(src).toMatch(/writeCell\(sh, e\.r, e\.c, e\.text, \{ widen: true \}\); wrapBreaks\(sh, e\.r, e\.c, e\.text\);/);
  });
});

describe('E20: Find & Replace wildcards', () => {
  const f = (text, o = {}) => ({ text, matchCase: false, whole: false, ...o });
  it('* and ? are wildcards, ~ escapes them', () => {
    expect(textMatches('abc', f('a*c'))).toBe(true);
    expect(textMatches('xabcx', f('a?c'))).toBe(true);
    expect(textMatches('ac', f('a?c'))).toBe(false);
    expect(textMatches('abc', f('a~*c'))).toBe(false);
    expect(textMatches('a*c', f('a~*c'))).toBe(true);
    expect(textMatches('a?c', f('a~?c'))).toBe(true);
    expect(textMatches('a~c', f('a~~c'))).toBe(true);
    expect(textMatches('a.c', f('a.c'))).toBe(true);
    expect(textMatches('abc', f('a.c'))).toBe(false);
  });
  it('Match case and Match entire cell contents still apply', () => {
    expect(textMatches('ABC', f('a*c'))).toBe(true);
    expect(textMatches('ABC', f('a*c', { matchCase: true }))).toBe(false);
    expect(textMatches('xabc', f('a*c', { whole: true }))).toBe(false);
    expect(textMatches('abbbc', f('a*c', { whole: true }))).toBe(true);
    expect(findPattern('a*', { whole: true }).test('a\nb')).toBe(true);
  });
  it('Replace uses the same matching', () => {
    expect(replaceText('abc-xyz', { ...f('a*c'), repl: 'Q' })).toBe('Q-xyz');
    expect(replaceText('a*c abc', { ...f('~*'), repl: '+' })).toBe('a+c abc');
    expect(replaceText('cat cut', { ...f('c?t'), repl: 'dog' })).toBe('dog dog');
    expect(replaceText('anything', { ...f('*'), repl: 'X' })).toBe('X');
    expect(replaceText('$1', { ...f('$1'), repl: '$&$&' })).toBe('$&$&');
    expect(replaceText('abc', { ...f('zz'), repl: 'Q' })).toBeNull();
  });
});

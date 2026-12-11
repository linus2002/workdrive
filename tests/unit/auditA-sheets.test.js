import { describe, it, expect } from 'vitest';
import { Engine, parseCellName } from '../../src/sheet/formula';
import { display, safeColor } from '../../src/sheet/format';
import { readClip, clipAttr } from '../../src/sheet/editorOps';

/** A one-sheet engine holding `cells` ({ A1: 'x', B2: '5' }). */
function engineOf(cells) {
  const data = [];
  for (const [a, v] of Object.entries(cells)) { const p = parseCellName(a); (data[p.r] ||= [])[p.c] = v; }
  for (let i = 0; i < data.length; i++) data[i] ||= [];
  return new Engine({ sheets: [{ name: 'S', data, fmt: {} }] });
}
/** Evaluate formula f on a sheet holding `cells`; the formula goes in Z99. */
function ev(cells, f) {
  const v = engineOf({ ...cells, Z99: f }).value(0, 98, 25);
  return v && v.code ? v.code : v;
}

const T = { A1: 'apple', A2: 'banana', A3: 'cherry', C1: '10', C2: '20', C3: '30', D1: '1/1/2024', D2: '2/1/2024', D3: '3/1/2024' };

describe('E1: functions taking one value work item by item over ranges and arrays', () => {
  it('lifts inside SUMPRODUCT / SUM', () => {
    expect(ev(T, '=SUMPRODUCT((MONTH(D1:D3)=2)*C1:C3)')).toBe(20);
    expect(ev(T, '=SUMPRODUCT(LEN(A1:A3))')).toBe(17);
    expect(ev(T, '=SUMPRODUCT(--(LEFT(A1:A3,1)="b"))')).toBe(1);
    expect(ev(T, '=SUMPRODUCT(ISNUMBER(SEARCH("an",A1:A3))*C1:C3)')).toBe(20);
    expect(ev(T, '=SUM(LARGE(C1:C3,{1,2}))')).toBe(50);
    expect(ev(T, '=SUMPRODUCT(ABS(C1:C3-20))')).toBe(20);
    expect(ev(T, '=SUM(VLOOKUP({"apple","cherry"},A1:C3,3,FALSE))')).toBe(40);
    expect(ev(T, '=SUMPRODUCT(--ISNUMBER(C1:C3))')).toBe(3);
  });
  it('more of the table: text, dates, maths, lookups', () => {
    expect(ev(T, '=SUMPRODUCT(--(UPPER(A1:A3)="BANANA"))')).toBe(1);
    expect(ev(T, '=SUM(YEAR(D1:D3))')).toBe(6072);
    expect(ev(T, '=SUM(ROUND(C1:C3/3,0))')).toBe(20);
    expect(ev(T, '=SUM(MOD(C1:C3,7))')).toBe(3 + 6 + 2);
    expect(ev(T, '=SUM(MATCH({"cherry","apple"},A1:A3,0))')).toBe(4);
    expect(ev(T, '=SUM(INDEX(C1:C3,{1,3}))')).toBe(40);
    expect(ev(T, '=SUM(SMALL(C1:C3,{1,2}))')).toBe(30);
    expect(ev(T, '=SUMPRODUCT(--NOT(ISBLANK(A1:A4)))')).toBe(3);
    expect(ev(T, '=SUM(DATE(2024,{1,2},1))')).toBe(45292 + 45323);
    expect(ev(T, '=SUM(POWER({1,2},{2;3}))')).toBe(1 + 4 + 1 + 8); // a row and a column broadcast to 2×2
  });
  it('arguments that take a range are not lifted; scalars unchanged', () => {
    expect(ev(T, '=SUM(C1:C3)')).toBe(60);
    expect(ev(T, '=MATCH("banana",A1:A3,0)')).toBe(2);
    expect(ev(T, '=LARGE(C1:C3,1)')).toBe(30);
    expect(ev(T, '=LEN(A2)')).toBe(6);
    expect(ev(T, '=VLOOKUP("cherry",A1:C3,3,FALSE)')).toBe(30);
  });
  it('=LEN(A1:A3) in a cell spills 5, 6, 6', () => {
    const e = engineOf({ ...T, F1: '=LEN(A1:A3)' });
    expect([e.value(0, 0, 5), e.value(0, 1, 5), e.value(0, 2, 5)]).toEqual([5, 6, 6]);
    // A blocked spill shows #SPILL!, as in Excel.
    const b = engineOf({ ...T, F1: '=LEN(A1:A3)', F2: 'x' });
    expect(b.value(0, 0, 5).code).toBe('#SPILL!');
  });
});

describe('E4: references given by INDEX / OFFSET / INDIRECT / IF are skipped like ranges by SUM-like functions', () => {
  const c = { A1: 'abc', A2: '5', A4: '="7"' };
  it('SUM over a returned reference to text is 0', () => {
    expect(ev(c, '=SUM(INDEX(A1:A4,1))')).toBe(0);
    expect(ev(c, '=SUM(OFFSET(A1,0,0))')).toBe(0);
    expect(ev(c, '=SUM(INDIRECT("A1"))')).toBe(0);
    expect(ev(c, '=SUM(IF(TRUE,A1))')).toBe(0);
    expect(ev(c, '=SUM(IF(TRUE,A4,0),A2)')).toBe(5);
    expect(ev(c, '=SUM(INDEX(A1:A4,2))')).toBe(5);
    expect(ev(c, '=SUM(IF(TRUE,"3"))')).toBe(3); // typed text is still converted
  });
  it('AND skips text in a referenced cell; COUNT counts typed logicals and numeric text', () => {
    expect(ev(c, '=AND(A1,TRUE)')).toBe(true);
    expect(ev({}, '=COUNT(TRUE,"1")')).toBe(2);
    expect(ev({ A1: 'TRUE' }, '=COUNT(A1)')).toBe(0);
  });
});

describe('E2: pasted rich clipboard payloads are sanitised', () => {
  const html = (cells) => `<table${clipAttr(cells, { r: 0, c: 0 })}><tr><td>x</td></tr></table>`;
  it('keeps good formatting', () => {
    const p = readClip(html([[{ raw: '5', fmt: { nf: 'number', dp: 2, b: true, color: '#FF0000', fill: 'rgb(1, 2, 3)', bd: { t: 'thin' }, font: 'Arial', size: 12 } }]]));
    expect(p.cells[0][0]).toEqual({ raw: '5', fmt: { nf: 'number', dp: 2, b: true, color: '#FF0000', fill: 'rgb(1, 2, 3)', bd: { t: 'thin' }, font: 'Arial', size: 12 } });
  });
  it('clamps decimals and drops unsafe colours and unknown keys', () => {
    const p = readClip(html([[
      { raw: '5', fmt: { nf: 'number', dp: 1000, fill: 'url(https://evil.example/x.png)', color: 'red;background:url(x)', evil: 1, size: 1e9 } },
      { raw: '7', fmt: { nf: 'scientific', dp: 200, code: 5, sym: { a: 1 } } },
    ]]));
    const [a, b] = p.cells[0];
    expect(a.fmt).toEqual({ nf: 'number', dp: 15 });
    expect(b.fmt).toEqual({ nf: 'scientific', dp: 15 });
    expect(() => display(5, a.fmt)).not.toThrow();
    expect(() => display(7, b.fmt)).not.toThrow();
  });
  it('display() itself survives absurd decimals', () => {
    expect(() => display(5, { nf: 'number', dp: 1000 })).not.toThrow();
    expect(() => display(5, { nf: 'scientific', dp: 200 })).not.toThrow();
    expect(() => display(5, { dp: -4 })).not.toThrow();
    expect(display(1.5, { nf: 'number', dp: 1000 }).text).toBe('1.500000000000000');
  });
  it('reads the attribute only from a table element', () => {
    const payload = '{&quot;v&quot;:1,&quot;cells&quot;:[[{&quot;raw&quot;:&quot;=1+1&quot;}]]}';
    expect(readClip(`<p>data-wd-cells="${payload}"</p>`)).toBeNull();
    expect(readClip(`<table data-wd-cells="${payload}"><tr><td>x</td></tr></table>`).cells[0][0].raw).toBe('=1+1');
  });
  it('safeColor', () => {
    expect(safeColor('#abc')).toBe('#abc');
    expect(safeColor('rgba(1,2,3,0.5)')).toBe('rgba(1,2,3,0.5)');
    expect(safeColor('red')).toBe('red');
    expect(safeColor('url(x)')).toBeUndefined();
    expect(safeColor('red;x:y')).toBeUndefined();
    expect(safeColor(5)).toBeUndefined();
  });
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { Engine, parseCellName, parse, dateToSerial } from '../../src/sheet/formula';
import { newSheet, fillRange, getRaw } from '../../src/sheet/workbook';
import { chartData } from '../../src/sheet/charts.jsx';
import { display } from '../../src/sheet/format';

/** Evaluate formula f on a sheet holding `cells` ({ A1: 'x', B2: '5' }); the formula goes in Z99. */
function ev(cells, f) {
  const data = [];
  for (const [a, v] of Object.entries({ ...cells, Z99: f })) { const p = parseCellName(a); (data[p.r] ||= [])[p.c] = v; }
  for (let i = 0; i < data.length; i++) data[i] ||= [];
  const v = new Engine({ sheets: [{ name: 'S', data, fmt: {} }] }).value(0, 98, 25);
  return v && v.code ? v.code : v;
}

describe('E2: COUNTIF-style text criteria match text cells only', () => {
  const names = { A1: 'Name', A2: 'Ann', A3: 'Bob', A5: 'Cy' };
  it('"*" skips blanks', () => {
    expect(ev(names, '=COUNTIF(A:A,"*")')).toBe(4);
    expect(ev(names, '=COUNTIF(A1:A10,"*")')).toBe(4);
  });
  it('"*" and "1*" never match numbers', () => {
    expect(ev({ A1: '1', A2: '2', A3: '3' }, '=COUNTIF(A1:A3,"*")')).toBe(0);
    expect(ev({ A1: '10', A2: '200' }, '=COUNTIF(A1:A2,"1*")')).toBe(0);
    expect(ev({ A1: '10', A2: '200', A3: '1abc' }, '=COUNTIF(A1:A3,"1*")')).toBe(1);
  });
  it('the other criteria keep their meaning', () => {
    expect(ev(names, '=COUNTIF(A1:A5,"<>")')).toBe(4);
    expect(ev(names, '=COUNTIF(A1:A5,"")')).toBe(1);
    expect(ev(names, '=COUNTIF(A1:A5,"=")')).toBe(1);
    expect(ev(names, '=COUNTIF(A1:A5,"<>*")')).toBe(1);
    expect(ev(names, '=COUNTIF(A1:A5,"bob")')).toBe(1);
    expect(ev({ A1: 'TRUE', A2: 'FALSE', A3: 'TRUE' }, '=COUNTIF(A1:A3,"TRUE")')).toBe(2);
  });
  it('shared by SUMIF(S), AVERAGEIF(S), COUNTIFS, MAXIFS, MINIFS', () => {
    const d = { A1: 'x', A2: '', A3: '5', A4: 'y', B1: '1', B2: '10', B3: '100', B4: '1000' };
    expect(ev(d, '=SUMIF(A1:A4,"*",B1:B4)')).toBe(1001);
    expect(ev(d, '=SUMIFS(B1:B4,A1:A4,"*")')).toBe(1001);
    expect(ev(d, '=AVERAGEIF(A1:A4,"*",B1:B4)')).toBe(500.5);
    expect(ev(d, '=AVERAGEIFS(B1:B4,A1:A4,"*")')).toBe(500.5);
    expect(ev(d, '=COUNTIFS(A1:A4,"*")')).toBe(2);
    expect(ev(d, '=MAXIFS(B1:B4,A1:A4,"*")')).toBe(1000);
    expect(ev(d, '=MINIFS(B1:B4,A1:A4,"*")')).toBe(1);
  });
});

describe('E3: SUM-like functions skip text and logicals in referenced cells', () => {
  const d = { A1: 'N/A', B1: '5', C1: 'TRUE', D1: '7' };
  it('single-cell references', () => {
    expect(ev(d, '=SUM(A1,B1,D1)')).toBe(12);
    expect(ev(d, '=MAX(A1,B1,D1)')).toBe(7);
    expect(ev(d, '=AVERAGE(A1,B1,D1)')).toBe(6);
    expect(ev(d, '=SUM(B1,C1)')).toBe(5);
    expect(ev(d, '=MIN(A1,B1,D1)')).toBe(5);
    expect(ev(d, '=COUNT(A1,B1,C1,D1)')).toBe(2);
    expect(ev(d, '=PRODUCT(A1,B1,D1)')).toBe(35);
  });
  it('typed arguments are still converted, errors still propagate', () => {
    expect(ev({}, '=SUM("3",TRUE)')).toBe(4);
    expect(ev({ A1: '=1/0', B1: '5' }, '=SUM(A1,B1)')).toBe('#DIV/0!');
  });
});

/** A formula's whole array result. */
const arr = (cells, f) => {
  const data = [];
  for (const [a, v] of Object.entries(cells)) { const p = parseCellName(a); (data[p.r] ||= [])[p.c] = v; }
  for (let i = 0; i < data.length; i++) data[i] ||= [];
  return new Engine({ sheets: [{ name: 'S', data, fmt: {} }] }).eval(parse(f.slice(1)), 0)?.rows;
};
const col = (letter, vals, from = 1) => Object.fromEntries(vals.map((v, i) => [`${letter}${from + i}`, String(v)]));

describe('E13: more Excel functions', () => {
  it('regression: CORREL, PEARSON, SLOPE, INTERCEPT, RSQ, FORECAST', () => {
    const d = { ...col('A', [3, 2, 4, 5, 6]), ...col('B', [9, 7, 12, 15, 17]) };
    expect(ev(d, '=CORREL(A1:A5,B1:B5)')).toBeCloseTo(0.997054486, 9);
    expect(ev(d, '=PEARSON(A1:A5,B1:B5)')).toBeCloseTo(0.997054486, 9);
    const s = { ...col('A', [2, 3, 9, 1, 8, 7, 5]), ...col('B', [6, 5, 11, 7, 5, 4, 4]) };
    expect(ev(s, '=SLOPE(A1:A7,B1:B7)')).toBeCloseTo(0.305555556, 9);
    expect(ev(s, '=RSQ(A1:A7,B1:B7)')).toBeCloseTo(0.057950192, 9);
    expect(ev(s, '=INTERCEPT(A1:A5,B1:B5)')).toBeCloseTo(0.048387097, 9);
    const f = { ...col('A', [6, 7, 9, 15, 21]), ...col('B', [20, 28, 31, 38, 40]) };
    expect(ev(f, '=FORECAST(30,A1:A5,B1:B5)')).toBeCloseTo(10.607253, 6);
    expect(ev(f, '=FORECAST.LINEAR(30,A1:A5,B1:B5)')).toBeCloseTo(10.607253, 6);
    expect(ev(f, '=SLOPE(A1:A5,B1:B4)')).toBe('#N/A');
    expect(ev({ A1: '1', A2: '2', B1: '3', B2: '3' }, '=SLOPE(A1:A2,B1:B2)')).toBe('#DIV/0!');
  });
  it('math: GCD, LCM, COMBIN, RADIANS, DEGREES, EVEN, ODD', () => {
    expect(ev({}, '=GCD(24,36)')).toBe(12);
    expect(ev({}, '=GCD(5,2)')).toBe(1);
    expect(ev({}, '=LCM(24,36)')).toBe(72);
    expect(ev({}, '=LCM(5,2)')).toBe(10);
    expect(ev({}, '=GCD(-1,2)')).toBe('#NUM!');
    expect(ev({}, '=COMBIN(8,2)')).toBe(28);
    expect(ev({}, '=COMBIN(2,8)')).toBe('#NUM!');
    expect(ev({}, '=RADIANS(270)')).toBeCloseTo(4.712388980, 9);
    expect(ev({}, '=DEGREES(PI())')).toBeCloseTo(180, 12);
    expect([1.5, 3, 2, -1, 0].map((x) => ev({}, `=EVEN(${x})`))).toEqual([2, 4, 2, -2, 0]);
    expect([1.5, 3, 2, -1, -2, 0].map((x) => ev({}, `=ODD(${x})`))).toEqual([3, 3, 3, -1, -3, 1]);
  });
  it('MAXA / MINA count text as 0 and TRUE as 1', () => {
    expect(ev(col('A', [0, 0.2, 0.5, 0.4, 'TRUE']), '=MAXA(A1:A5)')).toBe(1);
    expect(ev(col('A', ['FALSE', 0.2, 0.5, 0.4, 0.8]), '=MINA(A1:A5)')).toBe(0);
    expect(ev(col('A', ['x', 2, 3]), '=MINA(A1:A3)')).toBe(0);
    expect(ev(col('A', ['x', 2, 3]), '=MAX(A1:A3)')).toBe(3);
  });
  it('normal distribution', () => {
    expect(ev({}, '=NORM.DIST(42,40,1.5,TRUE)')).toBeCloseTo(0.908788780, 9);
    expect(ev({}, '=NORM.DIST(42,40,1.5,FALSE)')).toBeCloseTo(0.109340050, 9);
    expect(ev({}, '=NORM.INV(0.908789,40,1.5)')).toBeCloseTo(42.000002, 6);
    expect(ev({}, '=NORM.S.DIST(1.333333,TRUE)')).toBeCloseTo(0.908788726, 9);
    expect(ev({}, '=NORM.INV(0,40,1.5)')).toBe('#NUM!');
    expect(ev({}, '=NORM.DIST(1,0,0,TRUE)')).toBe('#NUM!');
  });
  it('financial: CUMIPMT, CUMPRINC, XNPV', () => {
    expect(ev({}, '=CUMIPMT(0.09/12,30*12,125000,13,24,0)')).toBeCloseTo(-11135.23213, 5);
    expect(ev({}, '=CUMIPMT(0.09/12,30*12,125000,1,1,0)')).toBeCloseTo(-937.5, 9);
    expect(ev({}, '=CUMPRINC(0.09/12,30*12,125000,13,24,0)')).toBeCloseTo(-934.1071234, 6);
    expect(ev({}, '=CUMPRINC(0.09/12,30*12,125000,1,1,0)')).toBeCloseTo(-68.27827118, 7);
    expect(ev({}, '=CUMIPMT(0.09/12,360,-125000,1,1,0)')).toBe('#NUM!');
    const d = { ...col('A', [-10000, 2750, 4250, 3250, 2750]), ...col('B', ['1/1/2008', '3/1/2008', '10/30/2008', '2/15/2009', '4/1/2009']) };
    expect(ev(d, '=XNPV(0.09,A1:A5,B1:B5)')).toBeCloseTo(2086.647602, 5);
  });
  it('database functions: DSUM, DCOUNT, DAVERAGE (Excel’s example)', () => {
    const rows = [['Tree', 'Height', 'Age', 'Yield', 'Profit'], ['Apple', 18, 20, 14, 105], ['Pear', 12, 12, 10, 96], ['Cherry', 13, 14, 9, 105],
      ['Apple', 14, 15, 10, 75], ['Pear', 9, 8, 8, 76.8], ['Apple', 8, 9, 6, 45]];
    const d = {};
    rows.forEach((r, i) => r.forEach((v, j) => { d[`${'ABCDE'[j]}${i + 5}`] = String(v); }));
    Object.assign(d, { A1: 'Tree', B1: 'Height', C1: 'Age', D1: 'Yield', E1: 'Profit', F1: 'Height', A2: 'Apple', B2: '>10', F2: '<16', A3: 'Pear' });
    expect(ev(d, '=DCOUNT(A5:E11,"Age",A1:F2)')).toBe(1);
    expect(ev(d, '=DSUM(A5:E11,"Profit",A1:A2)')).toBe(225);
    expect(ev(d, '=DSUM(A5:E11,"Profit",A1:A3)')).toBeCloseTo(397.8, 9);
    expect(ev(d, '=DAVERAGE(A5:E11,"Yield",A1:B2)')).toBe(12);
    expect(ev(d, '=DAVERAGE(A5:E11,3,A5:E11)')).toBe(13);
    expect(ev(d, '=DSUM(A5:E11,"Nope",A1:A2)')).toBe('#VALUE!');
  });
  it('array results: FREQUENCY, MMULT, TREND', () => {
    const d = { ...col('A', [79, 85, 78, 85, 50, 81, 95, 88, 97]), ...col('B', [70, 79, 89]) };
    expect(arr(d, '=FREQUENCY(A1:A9,B1:B3)')).toEqual([[1], [2], [4], [2]]);
    expect(arr({}, '=MMULT({1,3;7,2},{2,0;0,2})')).toEqual([[2, 6], [14, 4]]);
    expect(ev({}, '=MMULT({1,2},{1;2;3})')).toBe('#VALUE!');
    expect(arr({}, '=TREND({3,5,7})')).toEqual([[3, 5, 7]]);
    expect(arr({}, '=TREND({2,4,6},{1,2,3},{4,5},FALSE)')).toEqual([[8, 10]]);
    expect(ev({}, '=TREND({1,2,3},{1,2,3},4)')).toBeCloseTo(4, 12);
    // A formula with them spills over the cells below.
    const e = new Engine({ sheets: [{ name: 'S', data: [['79', '70', '=FREQUENCY(A1:A3,B1:B2)'], ['85', '90'], ['50']], fmt: {} }] });
    expect([e.value(0, 0, 2), e.value(0, 1, 2), e.value(0, 2, 2)]).toEqual([1, 2, 0]);
  });
  it('FORMULATEXT, SHEET, SHEETS', () => {
    expect(ev({ A1: '=1+2', B1: '5' }, '=FORMULATEXT(A1)')).toBe('=1+2');
    expect(ev({ A1: '=1+2', B1: '5' }, '=FORMULATEXT(B1)')).toBe('#N/A');
    const e = new Engine({ sheets: [{ name: 'One', data: [['=SHEET()', '=SHEETS()', '=SHEET(Two!A1)', '=SHEET("two")', '=SHEETS(One:Two!A1)']], fmt: {} }, { name: 'Two', data: [], fmt: {} }] });
    expect([0, 1, 2, 3, 4].map((c) => e.value(0, 0, c))).toEqual([1, 2, 2, 2, 2]);
  });
  it('the new functions skip text in referenced cells', () => {
    expect(ev({ A1: 'x', A2: '2', A3: '3', B1: '1', B2: '4', B3: '6' }, '=SLOPE(A1:A3,B1:B3)')).toBeCloseTo(0.5, 12);
  });
});

describe('E14: fill series keeps leading zeros', () => {
  it('Item001 → Item002, Item003', () => {
    const s = newSheet('S', [['Item001']]);
    fillRange(s, { r1: 0, c1: 0, r2: 0, c2: 0 }, { r1: 0, c1: 0, r2: 2, c2: 0 });
    expect([getRaw(s, 1, 0), getRaw(s, 2, 0)]).toEqual(['Item002', 'Item003']);
    const t = newSheet('S', [['A-0098'], ['A-0099']]);
    fillRange(t, { r1: 0, c1: 0, r2: 1, c2: 0 }, { r1: 0, c1: 0, r2: 3, c2: 0 });
    expect([getRaw(t, 2, 0), getRaw(t, 3, 0)]).toEqual(['A-0100', 'A-0101']);
    const u = newSheet('S', [['Item9']]);
    fillRange(u, { r1: 0, c1: 0, r2: 0, c2: 0 }, { r1: 0, c1: 0, r2: 1, c2: 0 });
    expect(getRaw(u, 1, 0)).toBe('Item10');
  });
});

describe('E9: chart labels use the cells’ number formats', () => {
  const sheetOf = (rows, fmt = {}) => { const s = newSheet('S', rows.map((r) => r.map(String))); Object.assign(s.fmt, fmt); return s; };
  const d1 = dateToSerial(2026, 1, 5); const d2 = dateToSerial(2026, 2, 5);
  it('a first column of dates is the categories, shown as dates', () => {
    const s = sheetOf([['Order Date', 'Sales'], [d1, 10], [d2, 20]], { '1,0': { nf: 'shortDate' }, '2,0': { nf: 'shortDate' } });
    const data = chartData(new Engine({ sheets: [s] }), s, 0, { r1: 0, c1: 0, r2: 2, c2: 1 });
    expect(data.series.map((x) => x.name)).toEqual(['Sales']);
    expect(data.categories).toEqual([display(d1, { nf: 'shortDate' }).text, display(d2, { nf: 'shortDate' }).text]);
    expect(data.categories[0]).toMatch(/2026/);
  });
  it('date-formatted cells without a header are categories too', () => {
    const s = sheetOf([[d1, 10], [d2, 20]], { '0,0': { nf: 'shortDate' }, '1,0': { nf: 'shortDate' } });
    const data = chartData(new Engine({ sheets: [s] }), s, 0, { r1: 0, c1: 0, r2: 1, c2: 1 });
    expect(data.series).toHaveLength(1);
    expect(data.categories[1]).toBe(display(d2, { nf: 'shortDate' }).text);
  });
  it('a header like "Order Date" marks the categories; plain numbers stay series', () => {
    const s = sheetOf([['Order Date', 'Sales'], [2024, 10], [2025, 20]]);
    const data = chartData(new Engine({ sheets: [s] }), s, 0, { r1: 0, c1: 0, r2: 2, c2: 1 });
    expect(data.categories).toEqual(['2024', '2025']);
    const n = sheetOf([['Units', 'Sales'], [1, 10], [2, 20]]);
    expect(chartData(new Engine({ sheets: [n] }), n, 0, { r1: 0, c1: 0, r2: 2, c2: 1 }).series).toHaveLength(2);
  });
});

// E11: .xlsx import runs in a headless Edge / Chrome (plain Node has no DOMParser), as in sheet-xlsx.test.js.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));
let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = 'import * as WB from \'./src/sheet/workbook.js\'; import { Engine } from \'./src/sheet/formula.js\'; import { makeZip } from \'./src/utils/exporters.js\'; window.WB = WB; window.Engine = Engine; window.makeZip = makeZip;';
  const out = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', loader: { '.js': 'jsx' } });
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0].text });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);

describe('E11: .xlsx text cells that start with "=" stay text', () => {
  (BROWSER ? it : it.skip)('shared and inline strings are not formulas', async () => {
    const r = await page.evaluate(async () => {
      const NSM = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
      const xml = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>=1+2</t></is></c><c r="C1"><f>1+2</f><v>3</v></c></row>';
      const parts = [
        { path: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>' },
        { path: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook ${NSM}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>` },
        { path: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
        { path: 'xl/sharedStrings.xml', data: `<?xml version="1.0"?><sst ${NSM} count="1" uniqueCount="1"><si><t>=SUM(5,5)</t></si></sst>` },
        { path: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0"?><worksheet ${NSM}><sheetData>${xml}</sheetData></worksheet>` },
      ];
      const b = await window.WB.xlsxToBook(new Blob([window.makeZip(parts)]));
      const e = new window.Engine(b);
      return [0, 1, 2].map((c) => e.value(0, 0, c));
    });
    expect(r).toEqual(['=SUM(5,5)', '=1+2', 3]);
  }, 30000);
});

// Batch C (Sheets): SEARCH wildcards (E5), spill references A1# (E6), newer functions incl. LAMBDA (E7), computed
// criteria in DSUM & co. (E8), cut and paste between tabs (E9), tiny / huge numbers joined to text (E10).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { Engine, parseCellName, adjustFormula, shiftFormula, moveRefsInFormula, toFileFormula, fromFileFormula, numText, formulaProblem, FUNCTION_NAMES, FUNCTION_GROUPS } from '../../src/sheet/formula.js';
import { formulaRefs, evaluationSteps } from '../../src/sheet/audit.js';

const show = (v) => (v && v.code ? v.code : v);
/** A book of sheets given as { name: { A1: 'x', … } }. */
function bookOf(sheets, names) {
  return {
    sheets: Object.entries(sheets).map(([name, cells]) => {
      const data = [];
      for (const [a, v] of Object.entries(cells)) { const p = parseCellName(a); (data[p.r] ||= [])[p.c] = v; }
      for (let i = 0; i < data.length; i++) { data[i] ||= []; for (let j = 0; j < data[i].length; j++) data[i][j] ??= ''; }
      return { name, data, fmt: {} };
    }),
    ...(names ? { names } : {}),
  };
}
/** The value of `at` (default Z99) on the first sheet, with formula f there. */
function ev(f, cells = {}, { names, more = {}, at = 'Z99' } = {}) {
  const book = bookOf({ S: { ...cells, [at]: f }, ...more }, names);
  const p = parseCellName(at);
  return show(new Engine(book).value(0, p.r, p.c));
}

describe('E5: SEARCH takes Excel wildcards', () => {
  it('? is one character, * any run of characters', () => {
    expect(ev('=SEARCH("b?d","abcd")')).toBe(2);
    expect(ev('=SEARCH("b*d","xxbqqqd")')).toBe(3);
    expect(ev('=SEARCH("a*","zzA")')).toBe(3); // case is ignored
    expect(ev('=SEARCH("?","abc",3)')).toBe(3);
    expect(ev('=SEARCH("b?d","abd")')).toBe('#VALUE!');
  });
  it('~ finds a real ? * or ~', () => {
    expect(ev('=SEARCH("~?","what? yes")')).toBe(5);
    expect(ev('=SEARCH("~*","a*b")')).toBe(2);
    expect(ev('=SEARCH("~~","a~b")')).toBe(2);
    expect(ev('=SEARCH(".","a.b")')).toBe(2); // other regex characters are plain text
  });
  it('start_num past the text is #VALUE!; FIND still takes ? literally', () => {
    expect(ev('=SEARCH("a","abc",5)')).toBe('#VALUE!');
    expect(ev('=SEARCH("a","abc",0)')).toBe('#VALUE!');
    expect(ev('=FIND("?","a?b")')).toBe(2);
    expect(ev('=SUM(SEARCH("x?",A1:A2))', { A1: 'axe', A2: 'xy' })).toBe(3); // still worked out item by item
  });
});

describe('E6: spill references (A1#)', () => {
  const cells = { A1: '=SEQUENCE(3)', B1: '=A1#*10', D1: '5' };
  it('A1# is the whole range the formula in A1 spilled', () => {
    expect(ev('=SUM(A1#)', cells)).toBe(6);
    expect(ev('=ROWS(A1#)', cells)).toBe(3);
    expect(ev('=INDEX(A1#,3)', cells)).toBe(3);
    expect(ev('=SUM(Other!B2#)', {}, { more: { Other: { B2: '=SEQUENCE(2,2)' } } })).toBe(10);
  });
  it('a formula using A1# spills too, and its own spill can be referred to', () => {
    const e = new Engine(bookOf({ S: cells }));
    expect([0, 1, 2].map((r) => e.value(0, r, 1))).toEqual([10, 20, 30]);
    expect(e.formulaAt('=SUM(B1#)', 0, 10, 10)).toBe(60);
  });
  it('#REF! when the cell does not spill (a plain value, or a blocked spill)', () => {
    expect(ev('=SUM(D1#)', cells)).toBe('#REF!');
    expect(ev('=SUM(E1#)', cells)).toBe('#REF!');
    expect(ev('=SUM(A1#)', { A1: '=SEQUENCE(3)', A2: 'in the way' })).toBe('#REF!');
  });
  it('only a single cell may be followed by #', () => {
    expect(formulaProblem('=SUM(A1:A2#)')).not.toBeNull();
    expect(formulaProblem('=SUM(A1#)')).toBeNull();
  });
  it('the reference follows inserted / deleted rows and columns, and copies', () => {
    expect(adjustFormula('=SUM(B3#)', { formulaSheet: 'S', sheetName: 'S', axis: 'row', at: 0, count: 2 })).toBe('=SUM(B5#)');
    expect(adjustFormula('=SUM(B3#)', { formulaSheet: 'S', sheetName: 'S', axis: 'col', at: 0, count: 1 })).toBe('=SUM(C3#)');
    expect(adjustFormula('=SUM(B3#)+1', { formulaSheet: 'S', sheetName: 'S', axis: 'row', at: 2, count: -1 })).toBe('=SUM(#REF!)+1');
    expect(shiftFormula('=A1#*2', 1, 1)).toBe('=B2#*2');
    expect(shiftFormula('=$A$1#*2', 1, 1)).toBe('=$A$1#*2');
    expect(moveRefsInFormula('=SUM(B2#)', { formulaSheet: 'S', fromSheet: 'S', g: { r1: 1, c1: 1, r2: 1, c2: 1 }, toSheet: 'S', dr: 2, dc: 0 })).toBe('=SUM(B4#)');
  });
  it('Trace Precedents points at the anchor; Evaluate Formula shows it', () => {
    const book = bookOf({ S: { ...cells, J10: '=SUM(A1#)' } });
    expect(formulaRefs(book, 0, '=SUM(A1#)')).toEqual([{ si: 0, r1: 0, c1: 0, r2: 0, c2: 0 }]);
    const steps = evaluationSteps(new Engine(book), 0, 9, 9, '=SUM(A1#)');
    expect(steps[0]).toBe('=SUM(A1#)');
    expect(steps[steps.length - 1]).toBe('=6');
  });
});

describe('E7: newer Excel functions', () => {
  it('statistics: GEOMEAN, HARMEAN, PERCENTILE.EXC, QUARTILE.EXC, MODE.MULT', () => {
    expect(ev('=GEOMEAN(2,8)')).toBe(4);
    expect(ev('=GEOMEAN(A1:A3)', { A1: '1', A2: 'x', A3: '9' })).toBeCloseTo(3);
    expect(ev('=GEOMEAN(2,-1)')).toBe('#NUM!');
    expect(ev('=HARMEAN(1,2,4)')).toBeCloseTo(1.714285714);
    expect(ev('=PERCENTILE.EXC({1,2,3,6,6,6,7,8,9},0.25)')).toBe(2.5);
    expect(ev('=PERCENTILE.EXC({1,2,3},0.1)')).toBe('#NUM!');
    expect(ev('=PERCENTILE.EXC({1,2,3},0)')).toBe('#NUM!');
    expect(ev('=QUARTILE.EXC({6,7,15,36,39,40,41,42,43,47,49},1)')).toBe(15);
    expect(ev('=QUARTILE.EXC({6,7,15,36,39,40,41,42,43,47,49},3)')).toBe(43);
    expect(ev('=QUARTILE.EXC({1,2,3},4)')).toBe('#NUM!');
    expect(ev('=SUM(MODE.MULT(1,2,3,4,3,2,1,2,3))')).toBe(5);
    expect(ev('=MODE.MULT(1,2,3)')).toBe('#N/A');
  });
  it('statistics: AVEDEV, DEVSQ, SKEW, KURT, STANDARDIZE, TRIMMEAN, COVARIANCE, PERMUT', () => {
    expect(ev('=AVEDEV(4,5,6,7,5,4,3)')).toBeCloseTo(1.020408163);
    expect(ev('=DEVSQ(4,5,8,7,11,4,3)')).toBe(48);
    expect(ev('=SKEW(3,4,5,2,3,4,5,6,4,7)')).toBeCloseTo(0.359543071);
    expect(ev('=KURT(3,4,5,2,3,4,5,6,4,7)')).toBeCloseTo(-0.151799637);
    expect(ev('=KURT(1,2,3)')).toBe('#DIV/0!');
    expect(ev('=STANDARDIZE(42,40,1.5)')).toBeCloseTo(1.333333333);
    expect(ev('=TRIMMEAN({4,5,6,7,2,3,4,5,1,2,3},0.2)')).toBeCloseTo(3.777777778);
    expect(ev('=COVARIANCE.P({3,2,4,5,6},{9,7,12,15,17})')).toBeCloseTo(5.2);
    expect(ev('=COVAR({3,2,4,5,6},{9,7,12,15,17})')).toBeCloseTo(5.2);
    expect(ev('=COVARIANCE.S({2,4,8},{5,11,12})')).toBeCloseTo(9.666666667);
    expect(ev('=COVARIANCE.S({1,2},{1,2,3})')).toBe('#N/A');
    expect(ev('=PERMUT(100,3)')).toBe(970200);
  });
  it('trigonometry and ERROR.TYPE, ISREF', () => {
    expect(ev('=SIN(PI()/2)')).toBe(1);
    expect(ev('=COS(0)+TAN(0)')).toBe(1);
    expect(ev('=DEGREES(ATAN2(1,1))')).toBeCloseTo(45);
    expect(ev('=ASIN(2)')).toBe('#NUM!');
    expect(ev('=ATAN2(0,0)')).toBe('#DIV/0!');
    expect(ev('=ERROR.TYPE(1/0)')).toBe(2);
    expect(ev('=ERROR.TYPE(NA())')).toBe(7);
    expect(ev('=ERROR.TYPE(5)')).toBe('#N/A');
    expect(ev('=ISREF(A1)')).toBe(true);
    expect(ev('=ISREF(OFFSET(A1,1,1))')).toBe(true);
    expect(ev('=ISREF(5)')).toBe(false);
  });
  it('array helpers spill: RANDARRAY, EXPAND, WRAPROWS, WRAPCOLS (and VSTACK & co., which spill now)', () => {
    const e = new Engine(bookOf({ S: { A1: '=EXPAND({1,2},2,3,0)', E1: '=WRAPROWS({1,2,3,4,5},2)', H1: '=WRAPCOLS({1,2,3},2,"-")', K1: '=VSTACK(1,2)', L1: '=RANDARRAY(2,2,5,9,TRUE)' } }));
    expect([[0, 0], [0, 1], [0, 2], [1, 0], [1, 2]].map(([r, c]) => e.value(0, r, c))).toEqual([1, 2, 0, 0, 0]);
    expect([e.value(0, 2, 4), show(e.value(0, 2, 5))]).toEqual([5, '#N/A']);
    expect([e.value(0, 0, 7), e.value(0, 1, 7), e.value(0, 0, 8), e.value(0, 1, 8)]).toEqual([1, 2, 3, '-']);
    expect(e.value(0, 1, 10)).toBe(2);
    for (const [r, c] of [[0, 11], [1, 12]]) { const v = e.value(0, r, c); expect(Number.isInteger(v) && v >= 5 && v <= 9).toBe(true); }
    expect(ev('=EXPAND({1,2},1,1)')).toBe('#VALUE!');
    expect(ev('=WRAPROWS({1,2;3,4},2)')).toBe('#VALUE!');
  });
  it('the new functions are listed for Insert Function', () => {
    for (const f of ['GEOMEAN', 'HARMEAN', 'PERCENTILE.EXC', 'QUARTILE.EXC', 'LAMBDA', 'MAP', 'REDUCE', 'SCAN', 'BYROW', 'BYCOL', 'MAKEARRAY', 'ISOMITTED', 'SIN', 'DSTDEV']) {
      expect(FUNCTION_NAMES).toContain(f);
      expect(Object.values(FUNCTION_GROUPS).some((g) => g.includes(f))).toBe(true);
    }
  });
});

describe('E7: LAMBDA and its helpers', () => {
  const names = {
    DOUBLE: { name: 'Double', ref: '=LAMBDA(x, x*2)' },
    FACT: { name: 'Fact', ref: '=LAMBDA(n, IF(n<=1, 1, n*FACT(n-1)))' },
    LOOP: { name: 'Loop', ref: '=LAMBDA(n, LOOP(n+1))' },
  };
  it('called in place, from LET, and from a defined name (recursion too)', () => {
    expect(ev('=LAMBDA(x, y, x+y)(2, 3)')).toBe(5);
    expect(ev('=LET(f, LAMBDA(x, x*3), f(4))')).toBe(12);
    expect(ev('=LET(k, 10, f, LAMBDA(x, x+k), f(1))')).toBe(11); // sees the LET names around it
    expect(ev('=DOUBLE(21)', {}, { names })).toBe(42);
    expect(ev('=FACT(5)', {}, { names })).toBe(120);
    expect(ev('=LOOP(1)', {}, { names })).toBe('#NUM!'); // endless recursion stops
  });
  it('errors as in Excel: uncalled #CALC!, wrong number of arguments #VALUE!, ISOMITTED for an empty one', () => {
    expect(ev('=LAMBDA(x, x)')).toBe('#CALC!');
    expect(ev('=LAMBDA(x, y, x+y)(1)')).toBe('#VALUE!');
    expect(ev('=LAMBDA(x, x)(1, 2)')).toBe('#VALUE!');
    expect(ev('=LAMBDA(1, 2)(3)')).toBe('#VALUE!');
    expect(ev('=LAMBDA(a, b, IF(ISOMITTED(b), "no b", a+b))(1,)')).toBe('no b');
    expect(ev('=LAMBDA(a, b, IF(ISOMITTED(b), "no b", a+b))(1,2)')).toBe(3);
    expect(ev('=1+LAMBDA(x, x)')).toBe('#CALC!');
  });
  it('MAP, REDUCE, SCAN, BYROW, BYCOL, MAKEARRAY', () => {
    const cells = { A1: '1', A2: '2', A3: '3', B1: '10', B2: '20', B3: '30' };
    expect(ev('=SUM(MAP(A1:A3, LAMBDA(x, x*x)))', cells)).toBe(14);
    expect(ev('=SUM(MAP(A1:A3, B1:B3, LAMBDA(a, b, a*b)))', cells)).toBe(140);
    expect(ev('=REDUCE(0, A1:B3, LAMBDA(acc, v, acc+v))', cells)).toBe(66);
    expect(ev('=REDUCE(, A1:A3, LAMBDA(acc, v, IF(ISOMITTED(acc), v, acc*v)))', cells)).toBe(6);
    expect(ev('=INDEX(SCAN(0, A1:A3, LAMBDA(a, v, a+v)), 3)', cells)).toBe(6);
    expect(ev('=INDEX(BYROW(A1:B3, LAMBDA(r, SUM(r))), 2)', cells)).toBe(22);
    expect(ev('=INDEX(BYCOL(A1:B3, LAMBDA(c, MAX(c))), 1, 2)', cells)).toBe(30);
    expect(ev('=SUM(MAKEARRAY(2, 3, LAMBDA(r, c, r*c)))')).toBe(18);
    expect(ev('=MAP(A1:A3, 5)', cells)).toBe('#VALUE!');
    const e = new Engine(bookOf({ S: { ...cells, D1: '=MAP(A1:A3, LAMBDA(x, x+1))', E1: '=MAKEARRAY(2,2,LAMBDA(r,c,r&c))' } }));
    expect([0, 1, 2].map((r) => e.value(0, r, 3))).toEqual([2, 3, 4]); // spills
    expect([e.value(0, 0, 4), e.value(0, 1, 5)]).toEqual(['11', '22']);
  });
  it('kept in .xlsx files with _xlfn. / _xlpm. prefixes (called parameters too)', () => {
    expect(toFileFormula('LET(f, LAMBDA(x, x*2), f(3))')).toBe('_xlfn.LET(_xlpm.f, _xlfn.LAMBDA(_xlpm.x, _xlpm.x*2), _xlpm.f(3))');
    expect(toFileFormula('MAP(A1:A3, LAMBDA(v, SUM(v)))')).toBe('_xlfn.MAP(A1:A3, _xlfn.LAMBDA(_xlpm.v, SUM(_xlpm.v)))');
    expect(fromFileFormula('_xlfn.LET(_xlpm.f, _xlfn.LAMBDA(_xlpm.x, _xlpm.x*2), _xlpm.f(3))')).toBe('LET(f, LAMBDA(x, x*2), f(3))');
    expect(ev('=_xlfn.LET(_xlpm.f, _xlfn.LAMBDA(_xlpm.x, _xlpm.x*2), _xlpm.f(3))')).toBe(6);
  });
  it('Evaluate Formula works out a LAMBDA call as one step', () => {
    const steps = evaluationSteps(new Engine(bookOf({ S: { A1: '=1+LAMBDA(x, x*2)(4)' } })), 0, 0, 0, '=1+LAMBDA(x, x*2)(4)');
    expect(steps[steps.length - 1]).toBe('=9');
    expect(steps).toContain('=1+8');
  });
});

describe('E8: computed criteria in DSUM, DCOUNT, DAVERAGE, DGET, DMAX, DMIN…', () => {
  // Database A1:C6 (Name, Region, Sales); criteria E1:E2 with a blank header and =C2>100 under it.
  const db = {
    A1: 'Name', B1: 'Region', C1: 'Sales',
    A2: 'Ann', B2: 'North', C2: '50',
    A3: 'Ben', B3: 'South', C3: '150',
    A4: 'Cy', B4: 'North', C4: '200',
    A5: 'Di', B5: 'South', C5: '80',
    A6: 'Ed', B6: 'North', C6: '120',
    E1: '', E2: '=C2>100',
  };
  it('a formula under a blank header is worked out for each record', () => {
    expect(ev('=DSUM(A1:C6,"Sales",E1:E2)', db)).toBe(470);
    expect(ev('=DCOUNT(A1:C6,"Sales",E1:E2)', db)).toBe(3);
    expect(ev('=DAVERAGE(A1:C6,3,E1:E2)', db)).toBeCloseTo(156.6666667);
    expect(ev('=DMAX(A1:C6,"Sales",E1:E2)', db)).toBe(200);
    expect(ev('=DMIN(A1:C6,"Sales",E1:E2)', db)).toBe(120);
    expect(ev('=DCOUNTA(A1:C6,"Name",E1:E2)', db)).toBe(3);
  });
  it('a header that is not a column name works too; it combines with normal criteria in the row', () => {
    const c = { ...db, E1: 'Big sale', F1: 'Region', E2: '=C2>100', F2: 'North' };
    expect(ev('=DSUM(A1:C6,"Sales",E1:F2)', c)).toBe(320);
    expect(ev('=DGET(A1:C6,"Name",{"Name";"Cy"})', c)).toBe('Cy');
  });
  it('absolute references stay put (compare with a threshold cell)', () => {
    const c = { ...db, H1: '100', E2: '=AND(C2>$H$1, B2="South")' };
    expect(ev('=DGET(A1:C6,"Name",E1:E2)', c)).toBe('Ben');
    expect(ev('=DSUM(A1:C6,"Sales",E1:E2)', { ...c, H1: '60' })).toBe(230);
  });
  it('a criteria range on another sheet; any of several rows may match', () => {
    const more = { Crit: { A1: '', A2: '=S!C2<60', A3: '=S!C2>=200' } };
    expect(ev('=DSUM(A1:C6,"Sales",Crit!A1:A3)', db, { more })).toBe(250);
  });
  it('the database functions Excel also has: DPRODUCT, DSTDEV, DSTDEVP, DVAR, DVARP', () => {
    const c = { ...db, E2: '=B2="North"' };
    expect(ev('=DPRODUCT(A1:C6,"Sales",E1:E2)', c)).toBe(1200000);
    // North: 50, 200, 120 (mean 123.33…; squared deviations add up to 11266.67)
    expect(ev('=DVAR(A1:C6,"Sales",E1:E2)', c)).toBeCloseTo(11266.6667 / 2);
    expect(ev('=DVARP(A1:C6,"Sales",E1:E2)', c)).toBeCloseTo(11266.6667 / 3);
    expect(ev('=DSTDEV(A1:C6,"Sales",E1:E2)', c)).toBeCloseTo(Math.sqrt(11266.6667 / 2));
    expect(ev('=DSTDEVP(A1:C6,"Sales",E1:E2)', c)).toBeCloseTo(Math.sqrt(11266.6667 / 3));
  });
  it('a typed value under an unknown header is still #VALUE!', () => {
    expect(ev('=DSUM(A1:C6,"Sales",E1:E2)', { ...db, E1: 'Nope', E2: '5' })).toBe('#VALUE!');
  });
});

describe('E10: numbers joined to text use Excel’s General conversion', () => {
  it('tiny numbers become 1E-07 style below 0.0001', () => {
    expect(ev('="x"&0.0000001')).toBe('x1E-07');
    expect(ev('="x"&0.00001')).toBe('x1E-05');
    expect(ev('="x"&-0.000012345')).toBe('x-1.2345E-05');
    expect(ev('=CONCAT(0.0000001)')).toBe('1E-07');
    expect(numText(1.5e-10)).toBe('1.5E-10');
  });
  it('numbers from 0.0001 up stay decimal with up to 15 significant digits', () => {
    expect(ev('="x"&0.0001')).toBe('x0.0001');
    expect(ev('="x"&1/7000')).toBe('x0.000142857142857143');
    expect(ev('=0.5&""')).toBe('0.5');
  });
  it('huge numbers switch at 10^15', () => {
    expect(ev('=123456789012345&""')).toBe('123456789012345');
    expect(ev('=1E15&""')).toBe('1E+15');
    expect(ev('=1234567890123456&""')).toBe('1.23456789012346E+15');
  });
});

// E9: cut on one tab, paste on another, through the real editor in a headless Edge / Chrome.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));
let browser = null;
let page = null;
let editorJs = '';
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import React from 'react'; import { createRoot } from 'react-dom/client'; import SheetEditor from './src/sheet/SheetEditor.jsx';
    window.mount = (book) => { window.last = null; createRoot(document.getElementById('root')).render(React.createElement(SheetEditor, { book, name: 'Book.xlsx',
      onChange: (b) => { window.last = JSON.parse(JSON.stringify(b.sheets.map((s) => ({ name: s.name, data: s.data })))); } })); };`;
  const out = await build({
    stdin: { contents: entry, resolveDir: ROOT, loader: 'jsx' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', jsx: 'automatic',
    loader: { '.js': 'jsx', '.css': 'empty', '.png': 'empty', '.svg': 'empty', '.woff': 'empty', '.woff2': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
  });
  editorJs = out.outputFiles[0].text;
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
}, 120000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);

async function editorWith(book) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  page = await ctx.newPage();
  await page.setContent('<!doctype html><html><body><div id="root" style="height:850px"></div></body></html>');
  await page.addScriptTag({ content: editorJs });
  await page.evaluate((b) => window.mount(b), book);
  await page.locator('textarea.sx-sink').waitFor();
  return page;
}

describe('E9: cut and paste between tabs moves the cells', () => {
  (BROWSER ? it : it.skip)('the source is cleared and references to the cut cells follow them', async () => {
    const p = await editorWith({ sheets: [{ name: 'Sheet1', data: [['5', '=A1*2']] }, { name: 'Sheet2', data: [['=Sheet1!A1']] }] });
    await p.locator('textarea.sx-sink').focus();
    await p.keyboard.press('Control+X');
    await p.getByText('Sheet2', { exact: true }).click();
    await p.locator('textarea.sx-sink').focus();
    await p.keyboard.press('ArrowDown');
    await p.keyboard.press('Control+V');
    await p.waitForFunction(() => window.last);
    const sheets = await p.evaluate(() => window.last);
    expect(sheets[0].data).toEqual([['', '=Sheet2!A2*2']]);
    expect(sheets[1].data).toEqual([['=Sheet2!A2'], ['5']]);
    await p.context().close();
  }, 60000);
  (BROWSER ? it : it.skip)('one cut cell pasted over a selected range is moved, not copied into every cell', async () => {
    const p = await editorWith({ sheets: [{ name: 'Sheet1', data: [['5']] }, { name: 'Sheet2', data: [] }] });
    await p.locator('textarea.sx-sink').focus();
    await p.keyboard.press('Control+X');
    await p.getByText('Sheet2', { exact: true }).click();
    await p.locator('textarea.sx-sink').focus();
    await p.keyboard.press('Shift+ArrowDown');
    await p.keyboard.press('Control+V');
    await p.waitForFunction(() => window.last);
    const sheets = await p.evaluate(() => window.last);
    expect(sheets[0].data).toEqual([]);
    expect(sheets[1].data).toEqual([['5']]);
    await p.context().close();
  }, 60000);
});

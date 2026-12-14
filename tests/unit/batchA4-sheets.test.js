// Audit 4 (Sheets) E1–E4: comparing 0 / "" / empty cells as Excel does (E1), .xlsx array formulas keep their whole
// area (E2), approximate VLOOKUP / HLOOKUP / MATCH by binary search (E3), ROW() / COLUMN() of a range as arrays (E4).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { Engine, parseCellName, compare } from '../../src/sheet/formula.js';
import { setRaw, valuesOf } from '../../src/sheet/workbook.js';
import { setCellRaw } from '../../src/sheet/editorOps.js';

const show = (v) => (v && v.code ? v.code : v);
/** A one-sheet book from { A1: 'x', … }, with optional formats { 'r,c': {…} } and saved Excel values. */
function bookOf(cells, fmt = {}, xv) {
  const data = [];
  for (const [a, v] of Object.entries(cells)) { const p = parseCellName(a); (data[p.r] ||= [])[p.c] = v; }
  for (let i = 0; i < data.length; i++) { data[i] ||= []; for (let j = 0; j < data[i].length; j++) data[i][j] ??= ''; }
  return { sheets: [{ name: 'S', data, fmt, ...(xv ? { xv } : {}) }] };
}
/** The value of `at` (default Z99) with formula f there. */
function ev(f, cells = {}, at = 'Z99') {
  const p = parseCellName(at);
  return show(new Engine(bookOf({ ...cells, [at]: f })).value(0, p.r, p.c));
}
/** What cell `a` shows (its value, or the spilled value in an empty cell). */
function shown(e, a) {
  const p = parseCellName(a);
  const v = e.value(0, p.r, p.c);
  return show(v);
}

describe('E1: 0, "" and empty cells compare as in Excel', () => {
  it('a real 0 is not equal to ""', () => {
    expect(ev('=A1=""', { A1: '0' })).toBe(false);
    expect(ev('=A1<>""', { A1: '0' })).toBe(true);
    expect(ev('=IF(A1="","blank","value")', { A1: '=0' })).toBe('value');
    expect(ev('=IF(B2="","",B2*C2)', { B2: '0', C2: '5' })).toBe(0);
  });
  it('an empty cell equals "", 0 and FALSE', () => {
    expect(ev('=A9=""')).toBe(true);
    expect(ev('=A9=0')).toBe(true);
    expect(ev('=A9=FALSE')).toBe(true);
    expect(ev('=A9<1')).toBe(true);
    expect(ev('=A9=A8')).toBe(true);
    expect(ev('=A9="x"')).toBe(false);
  });
  it('a "" text is text: greater than any number, not equal to 0', () => {
    expect(ev('=B1=0', { B1: '=""' })).toBe(false);
    expect(ev('=B1<1', { B1: '=""' })).toBe(false);
    expect(ev('=B1>99', { B1: '=""' })).toBe(true);
    expect(ev('=B1=""', { B1: '=""' })).toBe(true);
    expect(ev('=""=0')).toBe(false);
    expect(compare('', 0, '=')).toBe(false);
    expect(compare(null, 0, '=')).toBe(true);
    expect(compare(null, false, '=')).toBe(true);
    expect(compare(null, '', '=')).toBe(true);
  });
  it('over ranges: a 0 is kept by <>"" and not counted by =""', () => {
    const cells = { A1: '0', A3: 'x' };
    expect(ev('=ROWS(FILTER(A1:A3,A1:A3<>""))', cells)).toBe(2);
    expect(ev('=SUMPRODUCT(--(A1:A3=""))', cells)).toBe(1);
    expect(ev('=COUNTIF(A1:A3,"")', cells)).toBe(1);
  });
  it('MATCH / XLOOKUP for "" find the "" text, not the 0', () => {
    const cells = { A1: '0', A2: '=""', A3: 'x', B1: 'zero', B2: 'empty', B3: 'x' };
    expect(ev('=MATCH("",A1:A3,0)', cells)).toBe(2);
    expect(ev('=XLOOKUP("",A1:A3,B1:B3)', cells)).toBe('empty');
  });
  it('text still ignores case; numbers < text < logicals', () => {
    expect(ev('="abc"="ABC"')).toBe(true);
    expect(ev('=1<"a"')).toBe(true);
    expect(ev('="z"<TRUE')).toBe(true);
  });
});

describe('E4: ROW() and COLUMN() of a range give arrays', () => {
  it('sums every other row / column', () => {
    expect(ev('=SUMPRODUCT((MOD(ROW(B1:B4),2)=0)*B1:B4)', { B1: '1', B2: '2', B3: '3', B4: '4' })).toBe(6);
    expect(ev('=SUMPRODUCT((MOD(COLUMN(A1:D1),2)=0)*A1:D1)', { A1: '1', B1: '2', C1: '3', D1: '4' })).toBe(6);
  });
  it('the nth-match formula', () => {
    const cells = { A1: 'a', A2: 'b', A3: 'c', A4: 'd', A5: 'e', B1: 'x', B3: 'x' };
    expect(ev('=INDEX(A1:A5,SMALL(IF(B1:B5="x",ROW(B1:B5)),2))', cells)).toBe('c');
    expect(ev('=INDEX(A1:A5,SMALL(IF(B1:B5="x",ROW(B1:B5)-ROW(B1)+1),1))', cells)).toBe('a');
  });
  it('the array has one item per row (down) or column (across)', () => {
    expect(ev('=SUM(ROW(A1:A3))')).toBe(6);
    expect(ev('=ROWS(ROW(A1:A3))')).toBe(3);
    expect(ev('=COLUMNS(ROW(A1:C3))')).toBe(1);
    expect(ev('=SUM(ROW(INDIRECT("1:3")))')).toBe(6);
    expect(ev('=SUM(COLUMN(B1:D9))')).toBe(9);
    expect(ev('=ROWS(COLUMN(B1:D9))')).toBe(1);
  });
  it('a plain cell shows the first row / column; one cell or no argument is unchanged', () => {
    expect(ev('=ROW(A2:A5)')).toBe(2);
    expect(ev('=COLUMN(C2:E5)')).toBe(3);
    expect(ev('=ROW(B7)')).toBe(7);
    expect(ev('=COLUMN(B7)')).toBe(2);
    expect(ev('=ROW()')).toBe(99);
    expect(ev('=ROW(A2:D2)')).toBe(2);
  });
  it('inside spilling functions and LAMBDA helpers', () => {
    const cells = { A1: 'a', A2: 'b', A3: 'c', A4: 'd', A5: 'e' };
    const e = new Engine(bookOf({ ...cells, C1: '=FILTER(A1:A5,MOD(ROW(A1:A5),2)=1)', D1: '=MAP(A1:A3,LAMBDA(x,x&"!"))' }));
    expect(e.spillOf(0, 0, 2).rows).toEqual([['a'], ['c'], ['e']]);
    expect(e.spillOf(0, 0, 3).rows).toEqual([['a!'], ['b!'], ['c!']]);
  });
});

describe('E3: approximate lookups use a binary search with Excel results', () => {
  it('sorted data: the last item ≤ the value, the last of equal ones', () => {
    const cells = { A1: '1', A2: '3', A3: '3', A4: '5', A5: '7', B1: 'a', B2: 'b', B3: 'c', B4: 'd', B5: 'e' };
    expect(ev('=VLOOKUP(4,A1:B5,2)', cells)).toBe('c');
    expect(ev('=VLOOKUP(3,A1:B5,2,TRUE)', cells)).toBe('c');
    expect(ev('=VLOOKUP(100,A1:B5,2)', cells)).toBe('e');
    expect(ev('=VLOOKUP(0,A1:B5,2)', cells)).toBe('#N/A');
    expect(ev('=MATCH(6,A1:A5)', cells)).toBe(4);
    expect(ev('=MATCH(6,A1:A5,1)', cells)).toBe(4);
    expect(ev('=LOOKUP(5.5,A1:A5,B1:B5)', cells)).toBe('d');
  });
  it('HLOOKUP across a row, text keys ignoring case', () => {
    const cells = { A1: 'apple', B1: 'banana', C1: 'cherry', A2: '1', B2: '2', C2: '3' };
    expect(ev('=HLOOKUP("BLUEBERRY",A1:C2,2)', cells)).toBe(2);
    expect(ev('=HLOOKUP("zzz",A1:C2,2,TRUE)', cells)).toBe(3);
    expect(ev('=MATCH("b",A1:C1)', cells)).toBe(1);
  });
  it('MATCH -1 on a descending list: the smallest item ≥ the value', () => {
    const cells = { A1: '9', A2: '7', A3: '5', A4: '3' };
    expect(ev('=MATCH(6,A1:A4,-1)', cells)).toBe(2);
    expect(ev('=MATCH(5,A1:A4,-1)', cells)).toBe(3);
    expect(ev('=MATCH(10,A1:A4,-1)', cells)).toBe('#N/A');
    expect(ev('=MATCH(1,A1:A4,-1)', cells)).toBe(4);
  });
  it('blanks, errors and other types are skipped; LOOKUP(2,1/(…)) finds the last match', () => {
    const cells = { A1: '1', A2: 'x', A4: '#N/A', A5: '4', A6: '6', B1: 'a', B2: 'b', B3: 'c', B4: 'd', B5: 'e', B6: 'f' };
    expect(ev('=VLOOKUP(5,A1:B6,2)', cells)).toBe('e');
    expect(ev('=VLOOKUP(2,A1:B6,2)', cells)).toBe('a');
    const t = { A1: 'x', A2: 'y', A3: 'x', A4: 'z', A5: 'y', B1: '1', B2: '2', B3: '3', B4: '4', B5: '5' };
    expect(ev('=LOOKUP(2,1/(A1:A5="x"),B1:B5)', t)).toBe(3);
    expect(ev('=LOOKUP(2,1/(A1:A5="y"),B1:B5)', t)).toBe(5);
    expect(ev('=LOOKUP(2,1/(A1:A5="q"),B1:B5)', t)).toBe('#N/A');
  });
  it('unsorted data gives the item the binary search lands on (as in Excel), not a scan for the first larger', () => {
    // 1 5 2 3 4, looking for 3: the search looks at 2 (≤ 3, go right), then 3 → row 4. A row-by-row scan stopped
    // at the 5 and said row 1.
    const cells = { A1: '1', A2: '5', A3: '2', A4: '3', A5: '4' };
    expect(ev('=MATCH(3,A1:A5)', cells)).toBe(4);
  });
  it('3,000 approximate VLOOKUPs and MATCHes into a 3,000-row table no longer take tens of seconds', () => {
    const run = (mk) => {
      const data = []; for (let r = 0; r < 3000; r++) data.push(mk(r));
      const e = new Engine({ sheets: [{ name: 'S', data, fmt: {} }] });
      const t0 = performance.now(); let last;
      for (let r = 0; r < 3000; r++) last = e.value(0, r, data[r].length - 1);
      return { ms: performance.now() - t0, last };
    };
    const v = run((r) => [String(r), `K${r}`, `=VLOOKUP(A${r + 1}+0.5,$A$1:$B$3000,2)`]);
    expect(v.last).toBe('K2999');
    expect(v.ms).toBeLessThan(5000); // was 12–40 s (row by row); ~0.3 s now
    const m = run((r) => [String(r), `=MATCH(A${r + 1},$A$1:$A$3000)`]);
    expect(m.last).toBe(3000);
    expect(m.ms).toBeLessThan(5000); // was 11–30 s
  });
});

describe('E2: array formulas kept over their whole area (engine)', () => {
  const base = { A1: '1', A2: '2', A3: '3', B1: '10', B2: '20', B3: '30' };
  it('a classic array formula fills its area', () => {
    const e = new Engine(bookOf({ ...base, C1: '=A1:A3*B1:B3' }, { '0,2': { arr: '3x1' } }));
    expect(['C1', 'C2', 'C3'].map((a) => shown(e, a))).toEqual([10, 40, 90]);
    expect(e.spillOf(0, 0, 2).rows).toEqual([[10], [40], [90]]);
  });
  it('a single value fills every cell; a single column repeats; past the result is #N/A', () => {
    const e = new Engine(bookOf({ ...base, D1: '=SUM(A1:A3)', E1: '=A1:A2', H1: '={7,8}' }, { '0,3': { arr: '2x1' }, '0,4': { arr: '3x2' }, '0,7': { arr: '1x3' } }));
    expect([shown(e, 'D1'), shown(e, 'D2')]).toEqual([6, 6]);
    expect(e.spillOf(0, 0, 4).rows.map((r) => r.map(show))).toEqual([[1, 1], [2, 2], ['#N/A', '#N/A']]);
    expect(e.spillOf(0, 0, 7).rows.map((r) => r.map(show))).toEqual([[7, 8, '#N/A']]);
  });
  it('an Excel 365 dynamic array (dyn) spills whatever it gives, even an operator formula', () => {
    const e = new Engine(bookOf({ ...base, C1: '=A1:A3+B1:B3' }, { '0,2': { arr: 'dyn' } }));
    expect(e.spillOf(0, 0, 2).rows).toEqual([[11], [22], [33]]);
    // Without the mark the same formula shows its first value, as before.
    expect(show(new Engine(bookOf({ ...base, C1: '=A1:A3+B1:B3' })).value(0, 0, 2))).toBe(11);
  });
  it('a filled cell in the area blocks it (#SPILL!)', () => {
    const e = new Engine(bookOf({ ...base, C1: '=A1:A3*B1:B3', C2: 'x' }, { '0,2': { arr: '3x1' } }));
    expect(show(e.value(0, 0, 2))).toBe('#SPILL!');
  });
  it('a function we lack shows the values Excel saved for the whole area', () => {
    const e = new Engine(bookOf({ C1: '=NOSUCHFN(A1:A3)' }, { '0,2': { arr: '3x1' } }, { '0,2': 5, '1,2': 6, '2,2': 'x' }));
    expect(['C1', 'C2', 'C3'].map((a) => shown(e, a))).toEqual([5, 6, 'x']);
  });
  it('editing the formula makes it an ordinary formula again; other formats stay', () => {
    const b = bookOf({ ...base, C1: '=A1:A3*B1:B3' }, { '0,2': { arr: '3x1', b: true } });
    setRaw(b.sheets[0], 0, 2, '=A1*2');
    expect(b.sheets[0].fmt['0,2']).toEqual({ b: true });
    const b2 = bookOf({ ...base, C1: '=A1:A3*B1:B3' }, { '0,2': { arr: '3x1' } });
    setCellRaw(b2.sheets[0], 0, 2, '');
    expect(b2.sheets[0].fmt['0,2']).toBeUndefined();
  });
  it('the area shows in the sheet values (Save, search, thumbnails)', () => {
    const b = bookOf({ ...base, C1: '=A1:A3*B1:B3' }, { '0,2': { arr: '3x1' } });
    expect(valuesOf(b, 0).map((r) => r[2])).toEqual(['10', '40', '90']);
  });
});

/* ---------------- .xlsx import / export (bundled and run in a headless browser, as in sheet-xlsx.test.js) ---------------- */

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

let browser = null;
let page = null;
beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import * as WB from './src/sheet/workbook.js'; import { Engine } from './src/sheet/formula.js'; import { readZip } from './src/utils/zip.js'; import { makeZip } from './src/utils/exporters.js'; window.WB = WB; window.Engine = Engine; window.readZip = readZip; window.makeZip = makeZip;`;
  const out = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', loader: { '.js': 'jsx' } });
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0].text });
  await page.evaluate(() => {
    const NSM = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    window.excel = (data) => new Blob([window.makeZip([
      { path: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>' },
      { path: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook ${NSM}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      { path: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
      { path: 'xl/styles.xml', data: `<?xml version="1.0"?><styleSheet ${NSM}><fonts count="1"><font><sz val="11"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellXfs></styleSheet>` },
      { path: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0"?><worksheet ${NSM}><sheetData>${data}</sheetData></worksheet>` },
    ])]);
    window.partsOf = async (blob) => Object.fromEntries((await window.readZip(blob)).map((e) => [e.path, new TextDecoder().decode(e.data)]));
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? it : it.skip;

describe('E2: .xlsx array formulas (import and export)', () => {
  const XML = '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>10</v></c><c r="C1"><f t="array" ref="C1:C3">A1:A3*B1:B3</f><v>10</v></c><c r="E1"><f t="array" ref="E1">SUM(IF(A1:A3&gt;1,A1:A3))</f><v>5</v></c><c r="F1" cm="1"><f t="array" ref="F1:F3">A1:A3+B1:B3</f><v>11</v></c></row>'
    + '<row r="2"><c r="A2"><v>2</v></c><c r="B2"><v>20</v></c><c r="C2"><v>40</v></c><c r="F2"><v>22</v></c></row>'
    + '<row r="3"><c r="A3"><v>3</v></c><c r="B3"><v>30</v></c><c r="C3"><v>90</v></c><c r="F3"><v>33</v></c></row>'
    + '<row r="5"><c r="A5"><f t="array" ref="A5:B5">{7,8}</f><v>7</v></c><c r="B5"><v>8</v></c></row>'
    + '<row r="7"><c r="A7"><f t="array" ref="A7:A9">SUM(A1:A3)</f><v>6</v></c></row>';
  run('every cell of the area has its value after import, and they survive Save as .xlsx', async () => {
    const r = await page.evaluate(async (xml) => {
      const b = await window.WB.xlsxToBook(window.excel(xml));
      const vals = (book) => { const e = new window.Engine(book); return ['C1', 'C2', 'C3', 'E1', 'F1', 'F2', 'F3', 'A5', 'B5', 'A7', 'A8', 'A9'].map((a) => { const c = a.charCodeAt(0) - 65; const r0 = Number(a.slice(1)) - 1; return e.value(0, r0, c); }); };
      const before = vals(b);
      const marks = { C1: b.sheets[0].fmt['0,2']?.arr, E1: b.sheets[0].fmt['0,4']?.arr, F1: b.sheets[0].fmt['0,5']?.arr };
      const blob = window.WB.bookToXlsx(b);
      const parts = await window.partsOf(blob);
      const sheet = parts['xl/worksheets/sheet1.xml'];
      const back = await window.WB.xlsxToBook(blob);
      return { before, after: vals(back), marks, sheet, metadata: !!parts['xl/metadata.xml'] };
    }, XML);
    expect(r.before).toEqual([10, 40, 90, 5, 11, 22, 33, 7, 8, 6, 6, 6]);
    expect(r.after).toEqual(r.before);
    expect(r.marks).toEqual({ C1: '3x1', E1: '1x1', F1: 'dyn' });
    // Classic arrays go back as t="array" over the same area (no dynamic-array cm); the 365 one keeps cm="1".
    expect(r.sheet).toContain('<c r="C1"><f t="array" ref="C1:C3">A1:A3*B1:B3</f><v>10</v></c>');
    expect(r.sheet).toContain('<c r="C2"><v>40</v></c>');
    expect(r.sheet).toContain('<f t="array" ref="E1">');
    expect(r.sheet).toMatch(/<c r="F1"[^>]* cm="1"><f t="array" ref="F1:F3">/);
    expect(r.sheet).toContain('<f t="array" ref="A5:B5">{7,8}</f>');
    expect(r.metadata).toBe(true);
  }, 30000);
});

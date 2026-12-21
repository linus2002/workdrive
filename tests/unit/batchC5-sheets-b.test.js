// Audit 5 (Sheets) E12, E13, E17, E18, E19: colour scales put the middle colour at the median and "Green - Yellow -
// Red" colours the highest values green (E12); COUNT / COUNTA count the 0 that a blank becomes in SORT / UNIQUE /
// FILTER results (E13); tab colours and double underlines survive a round trip (E17); the missing finance,
// statistics, regex and bit functions (E18); and the Insert Function texts, import notes and the Delete key label
// are translated (E19). The .xlsx parts run in a headless Edge / Chrome and are skipped when none is installed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { Engine, parseCellName, FUNCS, toFileFormula } from '../../src/sheet/formula.js';
import { newSheet, cfFor, SCALES } from '../../src/sheet/workbook.js';
import { FUNCTION_INFO } from '../../src/sheet/fninfo.js';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const show = (v) => (v && v.code ? v.code : v);
function bookOf(cells) {
  const data = [];
  for (const [a, v] of Object.entries(cells)) { const p = parseCellName(a); (data[p.r] ||= [])[p.c] = v; }
  for (let i = 0; i < data.length; i++) { data[i] ||= []; for (let j = 0; j < data[i].length; j++) data[i][j] ??= ''; }
  return { sheets: [{ name: 'S', data, fmt: {} }] };
}
function ev(f, cells = {}, at = 'Z99') {
  const p = parseCellName(at);
  return show(new Engine(bookOf({ ...cells, [at]: f })).value(0, p.r, p.c));
}
const near = (f, want, digits = 5, cells = {}) => expect(ev(f, cells)).toBeCloseTo(want, digits);

describe('E12: colour scales', () => {
  const scaleOf = (values, scale) => {
    const s = newSheet('S', values.map((v) => [String(v)]));
    s.cf = [{ id: 'c1', type: 'scale', scale, range: { r1: 0, c1: 0, r2: values.length - 1, c2: 0 } }];
    const engine = new Engine({ sheets: [s] });
    const memo = new Map();
    return values.map((_, r) => cfFor(s, engine, 0, r, 0, memo)?.fill?.toLowerCase());
  };
  it('a 3-colour scale puts the middle colour at the median (50th percentile), as Excel and the saved file do', () => {
    const fills = scaleOf([1, 2, 3, 4, 100], 'gyr');
    expect(fills[2]).toBe('#ffeb84'); // 3 is the median: yellow, not near-green
    expect(fills[0]).toBe('#f8696b');
    expect(fills[4]).toBe('#63be7b');
    expect(fills[1]).not.toBe(fills[3]);
  });
  it('"Green - Yellow - Red" colours the highest values green; "Red - Yellow - Green" the highest red', () => {
    expect(SCALES.gyr.label).toBe('Green - Yellow - Red');
    expect(scaleOf([1, 5, 9], 'gyr')).toEqual(['#f8696b', '#ffeb84', '#63be7b']);
    expect(scaleOf([1, 5, 9], 'ryg')).toEqual(['#63be7b', '#ffeb84', '#f8696b']);
    // Excel's own preset stores red at min, so an imported file maps back to the preset of the same name.
    expect(SCALES.gyr.stops).toEqual(['#F8696B', '#FFEB84', '#63BE7B']);
  });
  it('equal values and 2-colour scales still work', () => {
    expect(scaleOf([4, 4, 4], 'gyr')).toEqual(['#ffeb84', '#ffeb84', '#ffeb84']);
    expect(scaleOf([0, 10], 'wr')).toEqual(['#ffffff', '#f8696b']);
  });
});

describe('E13: COUNT / COUNTA over SORT, UNIQUE, FILTER', () => {
  it('COUNTA(UNIQUE()) counts the blank as Excel does', () => {
    expect(ev('=COUNTA(UNIQUE(A1:A3))', { A1: 'x', A3: 'x' })).toBe(2);
    expect(ev('=COUNTA(UNIQUE(A1:A4))', { A1: 'x', A3: 'x', A4: 'y' })).toBe(3);
  });
  it('COUNT(SORT()) and FILTER / TAKE results count the 0', () => {
    expect(ev('=COUNT(SORT(A1:A3))', { A1: '1', A3: '2' })).toBe(3);
    expect(ev('=COUNT(FILTER(A1:A3,B1:B3))', { A1: '1', A3: '2', B1: 'TRUE', B2: 'TRUE', B3: 'TRUE' })).toBe(3);
    expect(ev('=COUNTA(TAKE(A1:A3,2))', { A1: 'a', A3: 'b' })).toBe(2);
    expect(ev('=INDEX(SORT(A1:A3),3)', { A1: '1', A3: '2' })).toBe(0);
  });
  it('COUNTA over the range itself still skips blanks', () => {
    expect(ev('=COUNTA(A1:A3)', { A1: 'x', A3: 'x' })).toBe(2);
  });
});

describe('E18: smaller differences', () => {
  it('INDEX uses area_num on a union of references', () => {
    const T = { A1: '1', A2: '2', B1: '3', B2: '4' };
    expect(ev('=INDEX((A1:A2,B1:B2),1,1,2)', T)).toBe(3);
    expect(ev('=INDEX((A1:A2,B1:B2),2,1,1)', T)).toBe(2);
    expect(ev('=INDEX((A1:A2,B1:B2),2,1)', T)).toBe(2);
    expect(ev('=INDEX((A1:A2,B1:B2),1,1,3)', T)).toBe('#REF!');
    expect(ev('=SUM(INDEX((A1:A2,B1:B2),0,1,2))', T)).toBe(7);
  });
  it('PRODUCT over empty cells is 0', () => {
    expect(ev('=PRODUCT(A1:A2)')).toBe(0);
    expect(ev('=PRODUCT(A1:A2)', { A1: '3', A2: '4' })).toBe(12);
  });
});

describe('E18: finance functions (values from Excel’s help)', () => {
  it('MIRR, SYD, VDB', () => {
    near('=MIRR({-120000,39000,30000,21000,37000,46000},0.1,0.12)', 0.126094, 6);
    near('=SYD(30000,7500,10,1)', 4090.909091, 5);
    near('=SYD(30000,7500,10,10)', 409.090909, 5);
    near('=VDB(2400,300,10*365,0,1)', 1.315068, 5);
    near('=VDB(2400,300,10*12,0,1)', 40, 6);
    near('=VDB(2400,300,10,0,1)', 480, 6);
    near('=VDB(2400,300,10*12,6,18)', 396.306, 2);
    near('=VDB(2400,300,10*12,6,18,1.5)', 311.809, 2);
    near('=VDB(2400,300,10,0,0.875,1.5)', 315, 6);
    expect(ev('=VDB(2400,300,10,5,2)')).toBe('#NUM!');
  });
  it('FVSCHEDULE, PDURATION, RRI, ISPMT, DOLLARDE, DOLLARFR', () => {
    near('=FVSCHEDULE(1,{0.09,0.11,0.1})', 1.33089, 5);
    near('=PDURATION(0.025,2000,2200)', 3.859866, 5);
    near('=RRI(96,10000,11000)', 0.0009933, 6);
    near('=ISPMT(0.1/12,1,36,8000000)', -64814.81, 1);
    expect(ev('=DOLLARDE(1.02,16)')).toBeCloseTo(1.125, 10);
    expect(ev('=DOLLARFR(1.125,16)')).toBeCloseTo(1.02, 10);
  });
  it('discounted securities and T-bills', () => {
    near('=INTRATE(DATE(2008,2,15),DATE(2008,5,15),1000000,1014420,2)', 0.05768, 5);
    near('=RECEIVED(DATE(2008,2,15),DATE(2008,5,15),1000000,0.0575,2)', 1014584.654, 2);
    near('=PRICEDISC(DATE(2008,2,16),DATE(2008,3,1),0.0525,100,2)', 99.79583, 5);
    near('=YIELDDISC(DATE(2008,2,16),DATE(2008,3,1),99.795,100,2)', 0.052823, 5);
    near('=DISC(DATE(2007,1,25),DATE(2007,6,15),97.975,100,1)', 0.052420, 5);
    near('=TBILLPRICE(DATE(2008,3,31),DATE(2008,6,1),0.09)', 98.45, 6);
    near('=TBILLYIELD(DATE(2008,3,31),DATE(2008,6,1),98.45)', 0.091417, 6);
    near('=TBILLEQ(DATE(2008,3,31),DATE(2008,6,1),0.0914)', 0.094151, 6);
    expect(ev('=DISC(DATE(2008,3,1),DATE(2008,2,1),97,100)')).toBe('#NUM!');
  });
  it('the COUP functions', () => {
    const a = 'DATE(2011,1,25),DATE(2011,11,15),2,1';
    expect(ev(`=COUPDAYBS(${a})`)).toBe(71);
    expect(ev(`=COUPDAYS(${a})`)).toBe(181);
    expect(ev(`=COUPDAYSNC(${a})`)).toBe(110);
    expect(ev(`=COUPNCD(${a})`)).toBe(ev('=DATE(2011,5,15)'));
    expect(ev(`=COUPPCD(${a})`)).toBe(ev('=DATE(2010,11,15)'));
    expect(ev(`=COUPNUM(${a})`)).toBe(2);
    expect(ev('=COUPNUM(DATE(2011,1,25),DATE(2011,11,15),3)')).toBe('#NUM!');
  });
  it('PRICE, YIELD, DURATION, MDURATION, ACCRINT, ACCRINTM, PRICEMAT, YIELDMAT', () => {
    near('=PRICE(DATE(2008,2,15),DATE(2017,11,15),0.0575,0.065,100,2,0)', 94.63436, 4);
    near('=YIELD(DATE(2008,2,15),DATE(2016,11,15),0.0575,95.04287,100,2,0)', 0.065, 6);
    near('=DURATION(DATE(2018,7,1),DATE(2048,1,1),0.08,0.09,2,1)', 10.9191453, 4);
    near('=MDURATION(DATE(2008,1,1),DATE(2016,1,1),0.08,0.09,2,1)', 5.73567, 4);
    near('=ACCRINT(DATE(2008,3,1),DATE(2008,8,31),DATE(2008,5,1),0.1,1000,2,0)', 16.666667, 5);
    near('=ACCRINTM(DATE(2008,4,1),DATE(2008,6,15),0.1,1000,3)', 20.54795, 4);
    near('=PRICEMAT(DATE(2008,2,15),DATE(2008,4,13),DATE(2007,11,11),0.061,0.061,0)', 99.98449888, 6);
    near('=YIELDMAT(DATE(2008,3,15),DATE(2008,11,3),DATE(2007,11,8),0.0625,100.0123,0)', 0.060954, 5);
  });
});

describe('E18: statistics', () => {
  const D = { A1: '1345', A2: '1301', A3: '1368', A4: '1322', A5: '1310', A6: '1370', A7: '1318', A8: '1350', A9: '1303', A10: '1299' };
  it('STEYX, VARA, STDEVA, VARPA, STDEVPA', () => {
    near('=STEYX({2,3,9,1,8,7,5},{6,5,11,7,5,4,4})', 3.305719, 5);
    near('=STDEVA(A1:A10)', 27.46392, 4, D);
    near('=VARA(A1:A10)', 754.2667, 3, D);
    near('=VARPA(A1:A10)', 678.84, 3, D);
    near('=STDEVPA(A1:A10)', 26.05455, 4, D);
    expect(ev('=VARA(A1:A2)', { A1: '2', A2: 'x' })).toBe(2); // text in a range counts as 0
  });
  it('LOGEST and GROWTH', () => {
    const Y = { A1: '33100', A2: '47300', A3: '69000', A4: '102000', A5: '150000', A6: '220000', B1: '11', B2: '12', B3: '13', B4: '14', B5: '15', B6: '16' };
    near('=INDEX(LOGEST(A1:A6,B1:B6),1)', 1.463275628, 6, Y);
    near('=INDEX(LOGEST(A1:A6,B1:B6),2)', 495.3047, 2, Y);
    near('=GROWTH(A1:A6,B1:B6,17)', 320196.7184, 1, Y);
  });
  it('F, gamma, lognormal, Weibull and z distributions', () => {
    near('=F.DIST(15.2069,6,4,TRUE)', 0.99, 5);
    near('=F.DIST(15.2069,6,4,FALSE)', 0.0012238, 6);
    near('=F.DIST.RT(15.2069,6,4)', 0.01, 5);
    near('=F.INV(0.01,6,4)', 0.10930991, 5);
    near('=F.INV.RT(0.01,6,4)', 15.20686, 3);
    near('=F.TEST({6,7,9,15,21},{20,28,31,38,40})', 0.64831785, 6);
    near('=GAMMA.DIST(10.00001131,9,2,FALSE)', 0.032639, 5);
    near('=GAMMA.DIST(10.00001131,9,2,TRUE)', 0.068094, 5);
    near('=GAMMA.INV(0.068094,9,2)', 10.0000112, 3);
    near('=LOGNORM.DIST(4,3.5,1.2,TRUE)', 0.0390836, 6);
    near('=LOGNORM.DIST(4,3.5,1.2,FALSE)', 0.0176176, 6);
    near('=LOGNORM.INV(0.039084,3.5,1.2)', 4.0000252, 4);
    near('=WEIBULL.DIST(105,20,100,TRUE)', 0.929581, 5);
    near('=WEIBULL.DIST(105,20,100,FALSE)', 0.035589, 5);
    near('=Z.TEST({3,6,7,8,6,5,4,2,1,9},4)', 0.090574, 5);
  });
});

describe('E18: text, regex and bit functions', () => {
  it('REGEXTEST, REGEXEXTRACT, REGEXREPLACE', () => {
    expect(ev('=REGEXTEST("Order 123","[0-9]+")')).toBe(true);
    expect(ev('=REGEXTEST("abc","B")')).toBe(false);
    expect(ev('=REGEXTEST("abc","B",1)')).toBe(true);
    expect(ev('=REGEXEXTRACT("a1b22c333","[0-9]+")')).toBe('1');
    expect(ev('=INDEX(REGEXEXTRACT("a1b22c333","[0-9]+",1),3)')).toBe('333');
    expect(ev('=INDEX(REGEXEXTRACT("john@example.com","(\\w+)@(\\w+)",2),1,2)')).toBe('example');
    expect(ev('=REGEXEXTRACT("abc","[0-9]")')).toBe('#N/A');
    expect(ev('=REGEXREPLACE("a1b22c333","[0-9]+","#")')).toBe('a#b#c#');
    expect(ev('=REGEXREPLACE("a1b22c333","[0-9]+","#",2)')).toBe('a1b#c333');
    expect(ev('=REGEXREPLACE("a1b22c333","[0-9]+","#",-1)')).toBe('a1b22c#');
    expect(ev('=REGEXREPLACE("John Smith","(\\w+) (\\w+)","$2, $1")')).toBe('Smith, John');
    expect(ev('=REGEXTEST("a","(")')).toBe('#VALUE!');
  });
  it('VALUETOTEXT, ARRAYTOTEXT, PERCENTOF', () => {
    expect(ev('=VALUETOTEXT("a")')).toBe('a');
    expect(ev('=VALUETOTEXT("a",1)')).toBe('"a"');
    expect(ev('=VALUETOTEXT(1.5)')).toBe('1.5');
    expect(ev('=ARRAYTOTEXT({1,"b";TRUE,2})')).toBe('1, b, TRUE, 2');
    expect(ev('=ARRAYTOTEXT({1,"b";TRUE,2},1)')).toBe('{1,"b";TRUE,2}');
    expect(ev('=PERCENTOF(A1:A2,A1:A4)', { A1: '1', A2: '1', A3: '1', A4: '1' })).toBe(0.5);
  });
  it('the BIT functions', () => {
    expect(ev('=BITAND(1,5)')).toBe(1);
    expect(ev('=BITOR(23,10)')).toBe(31);
    expect(ev('=BITXOR(5,3)')).toBe(6);
    expect(ev('=BITLSHIFT(4,2)')).toBe(16);
    expect(ev('=BITRSHIFT(13,2)')).toBe(3);
    expect(ev('=BITLSHIFT(4,-2)')).toBe(1);
    expect(ev('=BITAND(-1,5)')).toBe('#NUM!');
    expect(ev('=BITAND(2^48,1)')).toBe('#NUM!');
  });
  it('all the functions the audit listed exist (except GROUPBY / PIVOTBY), and newer ones get _xlfn. in files', () => {
    const listed = ['MIRR', 'SYD', 'VDB', 'FVSCHEDULE', 'PDURATION', 'RRI', 'ISPMT', 'YIELD', 'PRICE', 'ACCRINT', 'DURATION', 'COUPDAYBS',
      'COUPDAYS', 'COUPDAYSNC', 'COUPNCD', 'COUPNUM', 'COUPPCD', 'DISC', 'INTRATE', 'TBILLEQ', 'TBILLPRICE', 'TBILLYIELD', 'STEYX', 'GROWTH',
      'LOGEST', 'VARA', 'STDEVA', 'F.DIST', 'F.TEST', 'GAMMA.DIST', 'LOGNORM.DIST', 'WEIBULL.DIST', 'Z.TEST', 'REGEXTEST', 'REGEXEXTRACT',
      'REGEXREPLACE', 'VALUETOTEXT', 'ARRAYTOTEXT', 'PERCENTOF', 'BITAND', 'BITOR', 'BITXOR', 'BITLSHIFT', 'BITRSHIFT'];
    expect(listed.filter((k) => !FUNCS[k])).toEqual([]);
    expect(toFileFormula('REGEXTEST(A1,"x")')).toBe('_xlfn.REGEXTEST(A1,"x")');
    expect(toFileFormula('MIRR(A1:A5,0.1,0.1)')).toBe('MIRR(A1:A5,0.1,0.1)');
  });
});

describe('E19: Spanish and Filipino', () => {
  it('every Insert Function syntax and description is in both catalogs, with the function name kept', () => {
    for (const [name, [syntax, about]] of Object.entries(FUNCTION_INFO)) {
      for (const cat of [es, fil]) {
        expect(cat[syntax], syntax).toBeTruthy();
        expect(cat[about], about).toBeTruthy();
        expect(cat[syntax].startsWith(`${name}(`), syntax).toBe(true);
      }
    }
    expect(es['Returns the absolute value of a number.']).toMatch(/valor absoluto/);
  });
  it('the import warning’s list items are translated', () => {
    for (const k of ['Excel tables (their names, styles and structured references)', 'pivot tables', 'slicers', 'timelines', 'macros',
      'data connections and queries', 'links to other workbooks', 'the data model (Power Pivot)', 'conditional formatting for a time period',
      'conditional formatting above or below the average by standard deviations', 'conditional formatting icon sets',
      'other kinds of conditional formatting rules', 'ranges unlocked with a password (Allow Edit Ranges)']) {
      expect(es[k], k).toBeTruthy();
      expect(fil[k], k).toBeTruthy();
    }
    expect(es['Excel tables (their names, styles and structured references)']).toMatch(/tablas de Excel/);
  });
  it('the Delete key reads "Supr" in Spanish', () => {
    expect(es['Delete (key)']).toBe('Supr');
    expect(fil['Delete (key)']).toBeTruthy();
  });
});

/* ---------------- E17: .xlsx round trip (headless browser) ---------------- */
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
  const entry = `import * as WB from './src/sheet/workbook.js'; import { readZip } from './src/utils/zip.js'; import { makeZip } from './src/utils/exporters.js'; window.WB = WB; window.readZip = readZip; window.makeZip = makeZip;`;
  const out = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', loader: { '.js': 'jsx' } });
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0].text });
  await page.evaluate(() => {
    const NSM = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    window.xlsx = ({ sheet, sheetPr = '', fonts, xfs }) => new Blob([window.makeZip([
      { path: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>' },
      { path: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook ${NSM}><sheets><sheet name="Summary" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      { path: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>` },
      { path: 'xl/styles.xml', data: `<?xml version="1.0"?><styleSheet ${NSM}><fonts>${fonts}</fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs>${xfs}</cellXfs></styleSheet>` },
      { path: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0"?><worksheet ${NSM}>${sheetPr}<sheetData>${sheet}</sheetData></worksheet>` },
    ])]);
    window.partsOf = async (blob) => Object.fromEntries((await window.readZip(blob)).map((e) => [e.path, new TextDecoder().decode(e.data)]));
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? it : it.skip;

describe('E17: tab colours and double underlines survive a round trip', () => {
  run('a red tab and single / double / accounting underlines are read, written and read again', async () => {
    const r = await page.evaluate(async () => {
      const blob = window.xlsx({
        sheetPr: '<sheetPr><tabColor rgb="FFFF0000"/><pageSetUpPr fitToPage="1"/></sheetPr>',
        fonts: '<font><sz val="11"/><name val="Aptos"/></font><font><u/><sz val="11"/><name val="Aptos"/></font><font><u val="double"/><sz val="11"/><name val="Aptos"/></font><font><u val="singleAccounting"/><sz val="11"/><name val="Aptos"/></font><font><u val="none"/><sz val="11"/><name val="Aptos"/></font>',
        xfs: '<xf fontId="0"/><xf fontId="1"/><xf fontId="2"/><xf fontId="3"/><xf fontId="4"/>',
        sheet: '<row r="1"><c r="A1" s="1"><v>1</v></c><c r="B1" s="2"><v>2</v></c><c r="C1" s="3"><v>3</v></c><c r="D1" s="4"><v>4</v></c></row>',
      });
      const book = await window.WB.xlsxToBook(blob);
      const s = book.sheets[0];
      const out = await window.partsOf(window.WB.bookToXlsx(book));
      const again = (await window.WB.xlsxToBook(window.WB.bookToXlsx(book))).sheets[0];
      const f = (sh, k) => sh.fmt[k]?.u;
      return {
        tab: s.tabColor, u: [f(s, '0,0'), f(s, '0,1'), f(s, '0,2'), f(s, '0,3')],
        sheetXml: out['xl/worksheets/sheet1.xml'], styles: out['xl/styles.xml'],
        againTab: again.tabColor, againU: [f(again, '0,0'), f(again, '0,1'), f(again, '0,2'), f(again, '0,3')],
      };
    });
    expect(r.tab).toBe('#FF0000');
    expect(r.u).toEqual([true, 'double', 'singleAccounting', undefined]);
    expect(r.sheetXml).toMatch(/<sheetPr><tabColor rgb="FFFF0000"\/><pageSetUpPr fitToPage="1"\/><\/sheetPr>|<sheetPr><tabColor rgb="FFFF0000"\/><\/sheetPr>/);
    expect(r.styles).toContain('<u val="double"/>');
    expect(r.styles).toContain('<u val="singleAccounting"/>');
    expect(r.styles).toContain('<u/>');
    expect(r.againTab).toBe('#FF0000');
    expect(r.againU).toEqual([true, 'double', 'singleAccounting', undefined]);
  }, 30000);
});

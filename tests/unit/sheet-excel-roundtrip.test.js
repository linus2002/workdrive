// .xlsx round trips for conditional formatting, data validation, spilling formulas and names kept to one sheet
// (src/sheet/workbook.js, xlsxParts.js). Plain Node has no DOMParser, so the modules are bundled with esbuild and
// run in a headless Edge / Chrome (skipped when none is installed), as in sheet-xlsx.test.js.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';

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
    window.partsOf = async (blob) => Object.fromEntries((await window.readZip(blob)).map((e) => [e.path, new TextDecoder().decode(e.data)]));
    window.again = async (book) => window.WB.xlsxToBook(window.WB.bookToXlsx(book));
    window.mk = (sheets) => window.WB.normalizeBook({ sheets: sheets.map(([n, d]) => window.WB.newSheet(n, d)) });
    // A workbook as Excel writes it: one sheet with `sheetXml` after <sheetData>, styles with `dxfs`.
    const NSM = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    window.excel = (data, after, dxfs = '') => new Blob([window.makeZip([
      { path: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>' },
      { path: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook ${NSM}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>` },
      { path: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
      { path: 'xl/styles.xml', data: `<?xml version="1.0"?><styleSheet ${NSM}><fonts count="1"><font><sz val="11"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellXfs><dxfs>${dxfs}</dxfs></styleSheet>` },
      { path: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0"?><worksheet ${NSM}><sheetData>${data}</sheetData>${after}</worksheet>` },
    ])]);
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);

const run = BROWSER ? it : it.skip;

describe('conditional formatting round trip (finding 5)', () => {
  run('every rule kind, several areas, operand formulas, colours and order come back', async () => {
    const r = await page.evaluate(async () => {
      const b = window.mk([['S', [['1', '5'], ['2'], ['3']]]]);
      const A = { r1: 0, c1: 0, r2: 2, c2: 0 };
      b.sheets[0].cf = [
        { id: 'a', type: 'ge', a: '2', style: 'red', range: A, more: [{ r1: 0, c1: 3, r2: 2, c2: 3 }] },
        { id: 'b', type: 'le', a: '=$B$1', style: 'green', range: A },
        { id: 'c', type: 'ne', a: '3', style: 'yellow', range: A },
        { id: 'd', type: 'notBetween', a: '1', b: '2', style: 'redText', range: A },
        { id: 'e', type: 'formula', a: '=MOD($A1,2)=0', style: 'custom', fill: '#FFD966', color: '#1F4E78', b: true, range: A },
        { id: 'f', type: 'period', a: 'lastMonth', style: 'red', range: A },
        { id: 'g', type: 'blank', style: 'yellow', range: A },
        { id: 'h', type: 'notBlank', style: 'yellow', range: A },
        { id: 'i', type: 'errors', style: 'red', range: A },
        { id: 'j', type: 'begins', a: 'PO-', style: 'green', range: A },
        { id: 'k', type: 'notText', a: 'void', style: 'green', range: A },
        { id: 'l', type: 'unique', style: 'green', range: A },
        { id: 'm', type: 'below', style: 'red', range: A },
        { id: 'n', type: 'top', a: '10', pct: true, style: 'green', range: A },
      ];
      const back = await window.again(b);
      return back.sheets[0].cf.map(({ id, ...rest }) => rest);
    });
    expect(r.map((x) => x.type)).toEqual(['ge', 'le', 'ne', 'notBetween', 'formula', 'period', 'blank', 'notBlank', 'errors', 'begins', 'notText', 'unique', 'below', 'top']);
    expect(r[0]).toMatchObject({ a: '2', style: 'red', more: [{ r1: 0, c1: 3, r2: 2, c2: 3 }] });
    expect(r[1]).toMatchObject({ a: '=$B$1', style: 'green' });
    expect(r[3]).toMatchObject({ a: '1', b: '2', style: 'redText' });
    expect(r[4]).toMatchObject({ a: '=MOD($A1,2)=0', style: 'custom', fill: '#FFD966', color: '#1F4E78', b: true });
    expect(r[5]).toMatchObject({ a: 'lastMonth' });
    expect(r[9]).toMatchObject({ a: 'PO-' });
    expect(r[13]).toMatchObject({ a: '10', pct: true });
  });
  run('rules from Excel: real fill and font colours, priorities, and the kinds left out are listed', async () => {
    const r = await page.evaluate(async () => {
      const dxfs = '<dxf><font><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf><dxf><font><b/><color rgb="FF00B050"/></font><fill><patternFill><bgColor rgb="FFDDEBF7"/></patternFill></fill></dxf>';
      const cf = '<conditionalFormatting sqref="A1:A3 C1:C3"><cfRule type="expression" dxfId="1" priority="1"><formula>$A1&gt;$B$1</formula></cfRule><cfRule type="cellIs" dxfId="0" priority="2" operator="greaterThanOrEqual"><formula>$B$1</formula></cfRule></conditionalFormatting>'
        + '<conditionalFormatting sqref="A1:A3"><cfRule type="iconSet" priority="3"><iconSet iconSet="3Arrows"><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet></cfRule></conditionalFormatting>';
      const b = await window.WB.xlsxToBook(window.excel('<row r="1"><c r="A1"><v>5</v></c><c r="B1"><v>3</v></c></row>', cf, dxfs));
      const e = new window.Engine(b);
      return { cf: b.sheets[0].cf.map(({ id, ...x }) => x), notes: b.importNotes || [], look: window.WB.cfFor(b.sheets[0], e, 0, 0, 0, new Map()) };
    });
    // Lowest priority first: in this editor the last rule wins, as priority 1 does in Excel.
    expect(r.cf.map((x) => x.type)).toEqual(['ge', 'formula']);
    expect(r.cf[0]).toMatchObject({ a: '=$B$1', style: 'red', range: { r1: 0, c1: 0, r2: 2, c2: 0 }, more: [{ r1: 0, c1: 2, r2: 2, c2: 2 }] });
    expect(r.cf[1]).toMatchObject({ a: '=$A1>$B$1', style: 'custom', fill: '#DDEBF7', color: '#00B050', b: true });
    expect(r.look).toEqual({ fill: '#DDEBF7', color: '#00B050', b: true });
    expect(r.notes.join(' ')).toMatch(/icon sets/);
  });
});

describe('data validation round trip (finding 5)', () => {
  run('custom and time rules and rules over several areas', async () => {
    const r = await page.evaluate(async () => {
      const b = window.mk([['S', [['1']]]]);
      b.sheets[0].validation = [
        { id: 'v1', type: 'custom', a: '=AND(A1>0,A1<10)', range: { r1: 0, c1: 0, r2: 9, c2: 0 }, more: [{ r1: 0, c1: 2, r2: 9, c2: 2 }] },
        { id: 'v2', type: 'time', op: 'between', a: '8:00', b: '17:30', range: { r1: 0, c1: 1, r2: 9, c2: 1 } },
      ];
      const parts = await window.partsOf(window.WB.bookToXlsx(b));
      const back = await window.again(b);
      return { xml: parts['xl/worksheets/sheet1.xml'], dv: back.sheets[0].validation.map(({ id, ...x }) => x) };
    });
    expect(r.xml).toContain('sqref="A1:A10 C1:C10"');
    expect(r.dv[0]).toMatchObject({ type: 'custom', a: '=AND(A1>0,A1<10)', range: { r1: 0, c1: 0, r2: 9, c2: 0 }, more: [{ r1: 0, c1: 2, r2: 9, c2: 2 }] });
    expect(r.dv[1]).toMatchObject({ type: 'time', op: 'between', a: '8:00', b: '17:30' });
  });
});

describe('spilling formulas to Excel (finding 6)', () => {
  run('saved as a dynamic array over the spill range, with the metadata part, and read back', async () => {
    const r = await page.evaluate(async () => {
      const b = window.mk([['S', [['=SEQUENCE(3)', '=A1#']]]]);
      b.sheets[0].data = [['=SEQUENCE(3)']];
      const parts = await window.partsOf(window.WB.bookToXlsx(b));
      const back = await window.again(b);
      const e = new window.Engine(back);
      return {
        sheet: parts['xl/worksheets/sheet1.xml'], meta: !!parts['xl/metadata.xml'], types: parts['[Content_Types].xml'], rels: parts['xl/_rels/workbook.xml.rels'],
        data: back.sheets[0].data.map((row) => row[0] ?? ''), vals: [0, 1, 2].map((i) => e.value(0, i, 0)),
      };
    });
    expect(r.sheet).toContain('<c r="A1" cm="1"><f t="array" ref="A1:A3">_xlfn.SEQUENCE(3)</f><v>1</v></c>');
    expect(r.sheet).toContain('<c r="A2"><v>2</v></c>');
    expect(r.meta).toBe(true);
    expect(r.types).toContain('/xl/metadata.xml');
    expect(r.rels).toContain('relationships/sheetMetadata');
    expect(r.data[0]).toBe('=SEQUENCE(3)');
    expect(r.data.slice(1).every((x) => x === '')).toBe(true);
    expect(r.vals).toEqual([1, 2, 3]);
  });
});

describe('names kept to one sheet (finding 8)', () => {
  run('written with localSheetId and read back under that sheet', async () => {
    const r = await page.evaluate(async () => {
      const b = window.mk([['Jan', [['10']]], ['Feb', [['20'], ['=Rate']]]]);
      b.names = { RATE: { name: 'Rate', ref: 'Jan!$A$1' }, 'FEB!RATE': { name: 'Rate', ref: 'Feb!$A$1', sheet: 'Feb' } };
      const parts = await window.partsOf(window.WB.bookToXlsx(b));
      const back = await window.again(b);
      return { wb: parts['xl/workbook.xml'], names: back.names, v: new window.Engine(back).value(1, 1, 0) };
    });
    expect(r.wb).toContain('<definedName name="Rate" localSheetId="1">Feb!$A$1</definedName>');
    expect(r.names.RATE).toMatchObject({ ref: 'Jan!$A$1' });
    expect(r.names['FEB!RATE']).toMatchObject({ ref: 'Feb!$A$1', sheet: 'Feb' });
    expect(r.v).toBe(20);
  });
});

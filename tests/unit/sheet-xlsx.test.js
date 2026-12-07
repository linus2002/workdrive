// .xlsx import / export of the spreadsheet editor (src/sheet/workbook.js). Plain Node has no DOMParser, so the
// module is bundled with esbuild and run in a headless Edge / Chrome (skipped when none is installed).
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
    const NSM = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    // A minimal workbook: sheets = [{ name, state, xml }] (xml: the <sheetData> content), extra workbook XML.
    window.xlsx = (sheets, { workbookPr = '', activeTab = 0, broken = false, types = '' } = {}) => {
      const parts = [
        { path: '[Content_Types].xml', data: `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types}</Types>` },
        { path: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook ${NSM}>${workbookPr}<bookViews><workbookView activeTab="${activeTab}"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${s.name}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ''} r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
        { path: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>` },
        { path: 'xl/styles.xml', data: `<?xml version="1.0"?><styleSheet ${NSM}><fonts count="1"><font><sz val="11"/><name val="Aptos"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" quotePrefix="1"/></cellXfs></styleSheet>` },
        ...sheets.map((s, i) => ({ path: `xl/worksheets/sheet${i + 1}.xml`, data: broken && i === 0 ? `<worksheet ${NSM}><sheetData><row>` : `<?xml version="1.0"?><worksheet ${NSM}><sheetData>${s.xml}</sheetData></worksheet>` })),
      ];
      return new Blob([window.makeZip(parts)]);
    };
    window.partsOf = async (blob) => Object.fromEntries((await window.readZip(blob)).map((e) => [e.path, new TextDecoder().decode(e.data)]));
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);

const run = BROWSER ? it : it.skip;

describe('.xlsx import', () => {
  run('Excel 365 array formulas spill again instead of #SPILL! (their saved results are dropped)', async () => {
    const r = await page.evaluate(async () => {
      const xml = '<row r="1"><c r="A1"><f t="array" ref="A1:A3">_xlfn.SEQUENCE(3)</f><v>1</v></c></row><row r="2"><c r="A2"><v>2</v></c></row><row r="3"><c r="A3"><v>3</v></c></row><row r="4"><c r="A4"><v>9</v></c></row>';
      const b = await window.WB.xlsxToBook(window.xlsx([{ name: 'S', xml }]));
      const e = new window.Engine(b);
      return { data: b.sheets[0].data.map((row) => row[0]), vals: [0, 1, 2, 3].map((i) => e.value(0, i, 0)) };
    });
    expect(r.data[1] ?? '').toBe('');
    expect(r.vals).toEqual([1, 2, 3, 9]);
  });
  run('lists what the file has that cannot be kept (pivot tables, slicers…), without storing the list', async () => {
    const r = await page.evaluate(async () => {
      const types = '<Override PartName="/xl/pivotTables/pivotTable1.xml" ContentType="x"/><Override PartName="/xl/slicers/slicer1.xml" ContentType="x"/>';
      const b = await window.WB.xlsxToBook(window.xlsx([{ name: 'S', xml: '<row r="1"><c r="A1"><v>1</v></c></row>' }], { types }));
      const plain = await window.WB.xlsxToBook(window.xlsx([{ name: 'S', xml: '' }]));
      return { notes: b.importNotes, stored: Object.keys(b).includes('importNotes'), plain: plain.importNotes || null };
    });
    expect(r.notes).toEqual(['pivot tables', 'slicers']);
    expect(r.stored).toBe(false);
    expect(r.plain).toBe(null);
  });
  run('keeps hidden sheets (formulas read them) and opens the tab Excel had open', async () => {
    const res = await page.evaluate(async () => {
      const book = await window.WB.xlsxToBook(window.xlsx([
        { name: 'Rates', state: 'hidden', xml: '<row r="1"><c r="A1"><v>0.2</v></c></row>' },
        { name: 'Main', xml: '<row r="1"><c r="A1"><f>Rates!A1*100</f><v>20</v></c></row>' },
        { name: 'Notes', xml: '' },
      ], { activeTab: 2 }));
      return { names: book.sheets.map((s) => s.name), hidden: book.sheets[0].hidden, active: book.active, value: new window.Engine(book).value(1, 0, 0) };
    });
    expect(res.names).toEqual(['Rates', 'Main', 'Notes']);
    expect(res.hidden).toBe('hidden');
    expect(res.active).toBe(2);
    expect(res.value).toBe(20);
  });
  run('reads rows without numbers, ISO date cells, 1904 dates, Excel’s saved results and _xlfn. names', async () => {
    const res = await page.evaluate(async () => {
      const book = await window.WB.xlsxToBook(window.xlsx([{ name: 'S', xml: [
        '<row><c><v>1</v></c><c><v>2</v></c></row>',
        '<row><c t="d"><v>2024-01-15T00:00:00</v></c><c s="1"><v>0</v></c></row>',
        '<row r="5"><c r="A5"><f>Table1[Col]</f><v>42</v></c><c r="B5"><f>_xlfn.XLOOKUP(1,A1:A1,B1:B1)</f><v>2</v></c><c r="C5" s="2" t="s"><v>0</v></c></row>',
      ].join('') }], { workbookPr: '<workbookPr date1904="1"/>' }));
      const s = book.sheets[0]; const e = new window.Engine(book);
      return { data: s.data, a2: e.value(0, 1, 0), b2: e.value(0, 1, 1), a5: e.value(0, 4, 0), b5raw: s.data[4][1], b5: e.value(0, 4, 1), fmtA2: s.fmt['1,0']?.nf };
    });
    expect(res.data[0]).toEqual(['1', '2']);
    expect(res.a2).toBe(45306); // 15 Jan 2024
    expect(res.fmtA2).toBe('shortDate');
    expect(res.b2).toBe(1462); // 1 Jan 1904 in the 1900 system
    expect(res.a5).toBe(42); // Excel's saved value instead of #NAME?
    expect(res.b5raw).toBe('=XLOOKUP(1,A1:A1,B1:B1)');
    expect(res.b5).toBe(2);
  });
  run('a part that isn’t valid XML gives a clear error', async () => {
    const msg = await page.evaluate(async () => {
      try { await window.WB.xlsxToBook(window.xlsx([{ name: 'S', xml: '' }], { broken: true })); return 'no error'; } catch (e) { return e.message; }
    });
    expect(msg).toMatch(/damaged/);
  });
});

describe('.xlsx export', () => {
  run('writes hidden sheets, _xlfn. names, apostrophe text and no #CIRC! error values', async () => {
    const parts = await page.evaluate(async () => {
      const book = window.WB.normalizeBook({ sheets: [
        { ...window.WB.newSheet('Main', [['=XLOOKUP(1,B1:B2,C1:C2)', '1', 'a'], ['=A2', '=1+1']]) },
        { ...window.WB.newSheet('Hidden', [['5']]), hidden: 'veryHidden' },
      ] });
      book.sheets[0].fmt['1,1'] = { nf: 'text', q: true };
      return window.partsOf(window.WB.bookToXlsx(book));
    });
    expect(parts['xl/workbook.xml']).toContain('<sheet name="Hidden" sheetId="2" state="veryHidden"');
    const sheet = parts['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('<f>_xlfn.XLOOKUP(1,B1:B2,C1:C2)</f>');
    expect(sheet).not.toContain('#CIRC!');
    expect(sheet).toContain('<c r="A2"><f>A2</f></c>');
    expect(sheet).toMatch(/<c r="B2" s="\d+" t="inlineStr"><is><t xml:space="preserve">=1\+1<\/t>/);
    expect(parts['xl/styles.xml']).toContain('quotePrefix="1"');
  });
});

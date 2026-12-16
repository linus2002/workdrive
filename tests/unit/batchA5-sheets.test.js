// Audit 5, Sheets (High): E1 — workbooks in Excel's 1904 date system; E2 — a 50,000-row sheet froze the page after
// every pause in typing (preview values worked out for the whole sheet), on open and on Save.
// The .xlsx parts run in a headless Edge / Chrome (Node has no DOMParser) and are skipped when none is installed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { Engine } from '../../src/sheet/formula.js';
import { hasDatePart } from '../../src/sheet/format.js';
import { valuesOf, previewValuesOf, PREVIEW_LIMIT, normalizeBook, newSheet, setRaw } from '../../src/sheet/workbook.js';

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
    // Styles: 0 General, 1 built-in 14 (m/d/yyyy), 2 dd-mmm-yyyy, 3 yyyy-mm-dd, 4 h:mm, 5 [h]:mm:ss, 6 mmmm d, yyyy,
    // 7 built-in 22 (m/d/yyyy h:mm), 8 dd/mm/yyyy.
    const fmts = [[164, 'dd-mmm-yyyy'], [165, 'yyyy-mm-dd'], [166, 'h:mm'], [167, '[h]:mm:ss'], [168, 'mmmm d, yyyy'], [169, 'dd/mm/yyyy']];
    const xfIds = [0, 14, 164, 165, 166, 167, 168, 22, 169];
    window.xlsx = (sheetXml, { date1904 = true } = {}) => {
      const parts = [
        { path: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>' },
        { path: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook ${NSM}>${date1904 ? '<workbookPr date1904="1"/>' : ''}<sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>` },
        { path: 'xl/_rels/workbook.xml.rels', data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>' },
        { path: 'xl/styles.xml', data: `<?xml version="1.0"?><styleSheet ${NSM}><numFmts count="${fmts.length}">${fmts.map(([id, code]) => `<numFmt numFmtId="${id}" formatCode="${code}"/>`).join('')}</numFmts><fonts count="1"><font><sz val="11"/><name val="Aptos"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs count="${xfIds.length}">${xfIds.map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0"${id ? ' applyNumberFormat="1"' : ''}/>`).join('')}</cellXfs></styleSheet>` },
        { path: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0"?><worksheet ${NSM}><sheetData>${sheetXml}</sheetData></worksheet>` },
      ];
      return new Blob([window.makeZip(parts)]);
    };
    window.partsOf = async (blob) => Object.fromEntries((await window.readZip(blob)).map((e) => [e.path, new TextDecoder().decode(e.data)]));
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);

const run = BROWSER ? it : it.skip;

describe('E1: workbooks in the 1904 date system', () => {
  it('hasDatePart: dates and date-times count, pure times and durations don’t', () => {
    for (const f of [{ nf: 'shortDate' }, { nf: 'longDate' }, { nf: 'dateTime' }, { nf: 'custom', code: 'dd-mmm-yyyy' }, { nf: 'custom', code: 'dd/mm/yyyy' },
      { nf: 'custom', code: 'mmmm d, yyyy' }, { nf: 'custom', code: 'yyyy-mm-dd' }, { nf: 'custom', code: 'mmm-yy' }, { nf: 'custom', code: '[$-409]d-mmm;@' }, { nf: 'custom', code: 'mmmm' }]) {
      expect(hasDatePart(f), JSON.stringify(f)).toBe(true);
    }
    for (const f of [null, {}, { nf: 'time' }, { nf: 'number' }, { nf: 'custom', code: 'h:mm' }, { nf: 'custom', code: '[h]:mm:ss' }, { nf: 'custom', code: '[mm]:ss' },
      { nf: 'custom', code: 'mm:ss' }, { nf: 'custom', code: '0.00' }, { nf: 'custom', code: '"days" 0' }, { nf: 'custom', code: '[Red]0.0' }]) {
      expect(hasDatePart(f), JSON.stringify(f)).toBe(false);
    }
  });

  run('every date shows and calculates as in Excel: custom formats, t="n", built-in formats and date-times', async () => {
    const r = await page.evaluate(async () => {
      // 43904 in the 1904 system is 15 Mar 2024.
      const xml = [
        '<row r="1"><c r="A1" s="1"><v>43904</v></c><c r="B1" s="8" t="n"><v>43904</v></c><c r="C1" s="2"><v>43904</v></c><c r="D1" s="6" t="n"><v>43904</v></c><c r="E1" s="7"><v>43904.5</v></c></row>',
        '<row r="2"><c r="A2" s="3"><v>0</v></c><c r="B2" s="3"><v>43000</v></c><c r="C2" s="4"><v>0.75</v></c><c r="D2" s="5"><v>1.5</v></c><c r="E2"><v>43904</v></c></row>',
        '<row r="3"><c r="A3" s="8"><f>B1+30</f><v>43934</v></c><c r="B3"><f>YEAR(B1)</f><v>2024</v></c><c r="C3" s="3"><f>_xlfn.NOSUCHFN(1)</f><v>43904</v></c><c r="D3" s="3"><f>DATE(2024,3,15)</f><v>43904</v></c><c r="E3"><f>B1=D3</f><v>1</v></c></row>',
      ].join('');
      const book = await window.WB.xlsxToBook(window.xlsx(xml));
      const s = book.sheets[0]; const e = new window.Engine(book);
      const txt = (r, c) => window.WB.textOf(e, s, 0, r, c);
      return {
        row1: [0, 1, 2, 3, 4].map((c) => txt(0, c)),
        row2: [0, 1, 2, 3, 4].map((c) => txt(1, c)),
        a3: txt(2, 0), b3: e.value(0, 2, 1), c3: txt(2, 2), e3: e.value(0, 2, 4),
      };
    });
    expect(r.row1[0]).toBe('3/15/2024');
    expect(r.row1[1]).toBe('15/03/2024');
    expect(r.row1[2]).toBe('15-Mar-2024');
    expect(r.row1[3]).toBe('March 15, 2024');
    expect(r.row1[4]).toMatch(/^3\/15\/2024 12:00/);
    expect(r.row2[0]).toBe('1904-01-01'); // serial 0 in 1904 is 1 Jan 1904
    expect(r.row2[1]).toBe('2021-09-23');
    expect(r.row2[2]).toMatch(/^18:00|^6:00/); // a pure time is the same in both systems
    expect(r.row2[3]).toMatch(/^36:00:00/); // a duration too
    expect(r.row2[4]).toBe('43904'); // a plain number is not a date: left as it is
    expect(r.a3).toBe('14/04/2024'); // =B1+30
    expect(r.b3).toBe(2024); // =YEAR(B1)
    expect(r.c3).toBe('2024-03-15'); // Excel's saved result of a formula we can't work out, moved too
    expect(r.e3).toBe(true); // DATE(2024,3,15) equals the imported date
  });

  run('saving writes the dates Excel showed (1900 system), and opening that file again keeps them', async () => {
    const r = await page.evaluate(async () => {
      const book = await window.WB.xlsxToBook(window.xlsx('<row r="1"><c r="A1" s="2" t="n"><v>43904</v></c><c r="B1" s="4"><v>0.25</v></c></row>'));
      const blob = window.WB.bookToXlsx(book);
      const parts = await window.partsOf(blob);
      const again = await window.WB.xlsxToBook(blob);
      const e = new window.Engine(again);
      return { wb: parts['xl/workbook.xml'], sheet: parts['xl/worksheets/sheet1.xml'], a1: window.WB.textOf(e, again.sheets[0], 0, 0, 0), b1: e.value(0, 0, 1) };
    });
    expect(r.wb).not.toMatch(/date1904="(1|true)"/);
    expect(r.sheet).toContain('<v>45366</v>'); // 15 Mar 2024 in the 1900 system
    expect(r.a1).toBe('15-Mar-2024');
    expect(r.b1).toBe(0.25);
  });

  run('a 1900-system workbook is unchanged', async () => {
    const r = await page.evaluate(async () => {
      const book = await window.WB.xlsxToBook(window.xlsx('<row r="1"><c r="A1" s="2" t="n"><v>45366</v></c><c r="B1" s="1"><v>45366</v></c></row>', { date1904: false }));
      const e = new window.Engine(book);
      return [0, 1].map((c) => window.WB.textOf(e, book.sheets[0], 0, 0, c));
    });
    expect(r).toEqual(['15-Mar-2024', '3/15/2024']);
  });
});

/** A sheet like the audit's big50k.xlsx: rows × 10 columns, three simple formulas a row. */
function bigBook(rows) {
  const data = [['ID', 'Date', 'Cust', 'Region', 'Qty', 'Price', 'Total', 'Disc', 'Net', 'Flag']];
  for (let i = 1; i < rows; i++) {
    const r = i + 1;
    data.push([String(i), String(45000 + (i % 365)), `Customer ${i}`, 'NESW'[i % 4], String(i % 50), String(10 + (i % 90) + 0.25), `=E${r}*F${r}`, '0.05', `=G${r}*(1-H${r})`, `=IF(I${r}>1000,"big","")`]);
  }
  return normalizeBook({ sheets: [newSheet('Big', data)] });
}

describe('E2: previews of a big sheet work out only what they keep', () => {
  it('previewValuesOf gives exactly the first 2,000 × 100 of what valuesOf gives', () => {
    const book = bigBook(2600);
    book.sheets[0].data[0].push(...Array.from({ length: 110 }, (_, i) => `h${i}`)); // a header wider than 100 columns
    const full = valuesOf(book, 0, new Engine(book));
    const pv = previewValuesOf(book, new Engine(book));
    expect(PREVIEW_LIMIT).toEqual({ rows: 2000, cols: 100 });
    expect(pv).toEqual(full.slice(0, 2000).map((r) => r.slice(0, 100)));
    expect(pv[1][6]).toBe(full[1][6]);
  });

  it('only the formulas in the kept rows are calculated', () => {
    const book = bigBook(10000);
    const e = new Engine(book);
    previewValuesOf(book, e);
    expect(e.value(0, 1, 6)).toBe(1 * 11.25);
    // 3 formulas a row in 1,999 rows (plus the inputs they read): far fewer than the sheet's 30,000.
    const worked = [...e.cache.keys()].filter((k) => { const [, r] = k.split(':').map(Number); return r >= 2000; });
    expect(worked.length).toBe(0);
  });

  it('spilled results inside the window still show, and the same values as before come out', () => {
    const book = normalizeBook({ sheets: [newSheet('S', [['=SEQUENCE(3,2)'], [], [], ['x', '=A4&"!"']])] });
    const pv = valuesOf(book, 0, new Engine(book), { rows: 3, cols: 1 });
    expect(pv).toEqual([['1'], ['3'], ['5']]);
    expect(valuesOf(book, 0, new Engine(book))).toEqual([['1', '2'], ['3', '4'], ['5', '6'], ['x', 'x!']]);
  });

  it('a new Engine after an edit reuses what unchanged rows had, and still sees a new spilling formula', () => {
    const book = bigBook(3000);
    const s = book.sheets[0];
    expect(new Engine(book).hasSpills(0)).toBe(false);
    setRaw(s, 2500, 11, '=SEQUENCE(2)'); // an edit far down: a formula that spills
    const e2 = new Engine(book);
    expect(e2.anchors(0)).toEqual([{ r: 2500, c: 11 }]);
    expect(e2.value(0, 2501, 11)).toBe(2);
    setRaw(s, 2500, 11, '=1+1'); // changed back to a single value
    expect(new Engine(book).hasSpills(0)).toBe(false);
    // Rows inserted above: the spilling formula's row moves, and is found at its new place.
    setRaw(s, 10, 12, '=SEQUENCE(1,2)');
    expect(new Engine(book).anchors(0)).toEqual([{ r: 10, c: 12 }]);
    s.data.splice(5, 0, [], []);
    expect(new Engine(book).anchors(0)).toEqual([{ r: 12, c: 12 }]);
    // A defined name that makes a formula a range: the same row text, a different answer.
    setRaw(s, 20, 12, '=RNG');
    expect(new Engine(book).anchors(0).some((a) => a.r === 20)).toBe(false);
    book.names = { RNG: { name: 'RNG', ref: 'Big!$A$1:$A$3' } };
    expect(new Engine(book).anchors(0).some((a) => a.r === 20)).toBe(true);
  });

  // Timings: generous bounds (machines differ, and runs under load are slower); rerun alone if this flakes.
  it('a 50,000-row sheet: the preview takes a fraction of a second, a new Engine’s spill check is quick', () => {
    const book = bigBook(50000);
    new Engine(book).hasSpills(0); // first look at every row
    let t = performance.now();
    const pv = previewValuesOf(book, new Engine(book));
    const preview = performance.now() - t;
    expect(pv.length).toBe(2000);
    t = performance.now();
    new Engine(book).hasSpills(0); // what every edit's new Engine does
    const again = performance.now() - t;
    expect(preview).toBeLessThan(3000);
    expect(again).toBeLessThan(500);
  }, 120000);

  run('opening a big .xlsx lets the page breathe while it reads the rows', async () => {
    const r = await page.evaluate(async () => {
      const rows = []; for (let i = 1; i <= 30000; i++) rows.push(`<row r="${i}"><c r="A${i}"><v>${i}</v></c><c r="B${i}"><f>A${i}*2</f></c><c r="C${i}" t="inlineStr"><is><t>n${i}</t></is></c></row>`);
      const blob = window.xlsx(rows.join(''), { date1904: false });
      let ticks = 0; let last = performance.now(); let worst = 0;
      const id = setInterval(() => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; ticks += 1; }, 0);
      const t0 = performance.now();
      const book = await window.WB.xlsxToBook(blob);
      const total = performance.now() - t0;
      clearInterval(id); worst = Math.max(worst, performance.now() - last);
      const e = new window.Engine(book);
      return { ticks, worst, total, n: book.sheets[0].data.length, b: e.value(0, 29999, 1), c: book.sheets[0].data[29999][2] };
    });
    expect(r.n).toBe(30000);
    expect(r.b).toBe(60000);
    expect(r.c).toBe('n30000');
    expect(r.ticks).toBeGreaterThan(1); // timers ran during the import: it no longer blocks from start to end
    expect(r.worst).toBeLessThan(r.total * 0.75);
  }, 60000);
});

// Audit 7, Batch A (Sheets): E1 sort / filter of an AutoFilter table stop at its range (rows typed directly under
// it join it; totals under a blank row stay out), E2 Excel charts keep their own series references (other sheets,
// non-adjacent columns, combo charts), text columns are categories, and charts that can't be drawn are kept.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import { Engine } from '../../src/sheet/formula.js';
import { newSheet, normalizeBook, filteredRows, filterEnd, sortRows, mergesBlockSort, shiftAxis, renameSheet, deleteSheetAt } from '../../src/sheet/workbook.js';
import { chartData, seriesData, objectChartData, ChartSvg } from '../../src/sheet/charts.jsx';
import { splitRef, mapObjectsRefs } from '../../src/sheet/chartRefs.js';
import { transformOp } from '../../src/sheet/collab.js';
import { chartXml, drawable } from '../../src/sheet/xlsxParts.js';

/* ---------------- E1 ---------------- */

// biz4.xlsx from the audit, smaller: a table with an AutoFilter, a blank row, then totals that refer to it.
const salesBook = () => normalizeBook({ sheets: [newSheet('Sales', [
  ['Region', 'Amount'],
  ['North', '30'], ['South', '10'], ['North', '20'], ['East', '40'],
  [],
  ['Total', '=SUM(B2:B5)'],
  ['North total', '=SUMIFS(B2:B5,A2:A5,"North")'],
])] });

describe('E1: an AutoFilter table sorts and filters only its own rows', () => {
  it('the filter range ends at the table, not at the totals under the blank row', () => {
    const b = salesBook(); const s = b.sheets[0];
    s.filter = { r1: 0, c1: 0, r2: 4, c2: 1, hide: {} };
    expect(filterEnd(s)).toBe(4);
  });
  it('rows typed directly under the table join it (no blank row between), as in Excel', () => {
    const b = normalizeBook({ sheets: [newSheet('S', [['Region', 'Amount'], ['North', '1'], ['South', '2'], ['West', '3'], [], ['Total', '=SUM(B2:B4)']])] });
    const s = b.sheets[0];
    s.filter = { r1: 0, c1: 0, r2: 2, c2: 1, hide: {} }; // the file's range stops at row 3; row 4 was typed after
    expect(filterEnd(s)).toBe(3);
  });
  it('filtering Region = North leaves the totals under the table visible (they were hidden as "(Blanks)")', () => {
    const b = salesBook(); const s = b.sheets[0];
    s.filter = { r1: 0, c1: 0, r2: 4, c2: 1, hide: { 0: ['South', 'East', ''] } };
    const hidden = [...filteredRows(s, new Engine(b), 0)].sort();
    expect(hidden).toEqual([2, 4]);
  });
  it('sorting the filter range Z to A keeps the totals and their formulas where they are', () => {
    const b = salesBook(); const s = b.sheets[0];
    s.filter = { r1: 0, c1: 0, r2: 4, c2: 1, hide: {} };
    const g = { r1: 1, c1: 0, r2: filterEnd(s), c2: 1 };
    sortRows(s, new Engine(b), 0, g, 1, true);
    const e = new Engine(b);
    expect(s.data.slice(1, 5).map((r) => r[1])).toEqual(['40', '30', '20', '10']);
    expect(s.data[6]).toEqual(['Total', '=SUM(B2:B5)']);
    expect(s.data[7][1]).toBe('=SUMIFS(B2:B5,A2:A5,"North")');
    expect(e.value(0, 6, 1)).toBe(100);
    expect(e.value(0, 7, 1)).toBe(50);
  });
  it('a merged title further down doesn’t block sorting the table', () => {
    const b = salesBook(); const s = b.sheets[0];
    s.merges = [{ r1: 9, c1: 0, r2: 9, c2: 3 }];
    s.filter = { r1: 0, c1: 0, r2: 4, c2: 1, hide: {} };
    expect(mergesBlockSort(s, { r1: 1, c1: 0, r2: filterEnd(s), c2: 1 })).toBe(false);
    // (the old range, down to the last used row, ran into it)
    expect(mergesBlockSort(s, { r1: 1, c1: 0, r2: 9, c2: 1 })).toBe(true);
  });
});

/* ---------------- E2 (no browser) ---------------- */

const chartsBook = () => normalizeBook({ sheets: [
  newSheet('Data', [
    ['Month', 'Region', 'Sales', 'Cost', 'Profit'],
    ['Jan', 'N', '100', '60', '=C2-D2'], ['Feb', 'S', '120', '65', '=C3-D3'], ['Mar', 'N', '140', '70', '=C4-D4'],
  ]),
  newSheet('Dash', [['Dashboard']]),
] });

describe('E2: chart series', () => {
  it('a text column inside the range is a category level, not an empty series', () => {
    const b = chartsBook();
    const d = chartData(new Engine(b), b.sheets[0], 0, { r1: 0, c1: 0, r2: 3, c2: 2 });
    expect(d.series.map((x) => x.name)).toEqual(['Sales']);
    expect(d.categories).toEqual(['Jan · N', 'Feb · S', 'Mar · N']);
  });
  it('a text column between number columns is left out', () => {
    const b = normalizeBook({ sheets: [newSheet('S', [['Month', 'Sales', 'Note', 'Cost'], ['Jan', '1', 'ok', '2'], ['Feb', '3', 'late', '4']])] });
    const d = chartData(new Engine(b), b.sheets[0], 0, { r1: 0, c1: 0, r2: 2, c2: 3 });
    expect(d.series.map((x) => x.name)).toEqual(['Sales', 'Cost']);
  });
  it('series references are read from the sheets they name: non-adjacent columns, another sheet', () => {
    const b = chartsBook();
    const specs = [
      { val: 'Data!$C$2:$C$4', cat: 'Data!$A$2:$A$4', nameRef: 'Data!$C$1' },
      { val: 'Data!$E$2:$E$4', cat: 'Data!$A$2:$A$4', nameRef: 'Data!$E$1' },
    ];
    const d = seriesData(new Engine(b), b, specs);
    expect(d.categories).toEqual(['Jan', 'Feb', 'Mar']);
    expect(d.series.map((x) => [x.name, x.values])).toEqual([['Sales', [100, 120, 140]], ['Profit', [40, 55, 70]]]);
    // A chart on Dash that plots Data
    const o = { type: 'chart', kind: 'line', series: specs.slice(0, 1) };
    expect(objectChartData(new Engine(b), b, 1, o).series[0].values).toEqual([100, 120, 140]);
    expect(splitRef("'Q1 Data'!$A$2:$B$6")).toEqual({ sheet: 'Q1 Data', g: { r1: 1, c1: 0, r2: 5, c2: 1 } });
    expect(splitRef('#REF!')).toBe(null);
  });
  it('a combo chart draws its line series as a line over the columns', () => {
    const b = chartsBook();
    const o = { type: 'chart', kind: 'column', title: 'Combo', series: [{ val: 'Data!$C$2:$C$4', cat: 'Data!$A$2:$A$4', nameRef: 'Data!$C$1' }, { val: 'Data!$D$2:$D$4', cat: 'Data!$A$2:$A$4', nameRef: 'Data!$D$1', kind: 'line' }] };
    const html = renderToStaticMarkup(createElement(ChartSvg, { chart: o, data: objectChartData(new Engine(b), b, 0, o), w: 400, h: 300 }));
    expect((html.match(/<rect [^>]*><title>Sales/g) || []).length).toBe(3);
    expect(html).toContain('<polyline');
    expect(html).toContain('Cost');
  });
  it('series references follow inserted rows, renamed and deleted sheets (on any sheet’s charts)', () => {
    const b = chartsBook();
    b.sheets[1].objects = [{ id: 'c1', type: 'chart', kind: 'pie', series: [{ val: 'Data!$C$2:$C$4', cat: 'Data!$A$2:$A$4', nameRef: 'Data!$C$1' }] }];
    shiftAxis(b, 0, 'row', 1, 2); // two rows inserted above row 2 of Data
    expect(b.sheets[1].objects[0].series[0]).toEqual({ val: 'Data!$C$4:$C$6', cat: 'Data!$A$4:$A$6', nameRef: 'Data!$C$1' });
    renameSheet(b, 0, 'Q1 Data');
    expect(b.sheets[1].objects[0].series[0].val).toBe("'Q1 Data'!$C$4:$C$6");
    expect(objectChartData(new Engine(b), b, 1, b.sheets[1].objects[0]).series[0].values).toEqual([100, 120, 140]);
    deleteSheetAt(b, 0);
    expect(splitRef(b.sheets[0].objects[0].series[0].val)).toBe(null);
  });
  it('co-editing: a chart someone changes on another sheet follows a row inserted on the data sheet meanwhile', () => {
    const v = { id: 'c1', type: 'chart', kind: 'line', series: [{ val: 'Data!$C$2:$C$4' }] };
    const [op] = transformOp({ t: 'item', s: 'dash', f: 'objects', id: 'c1', v }, { t: 'shift', s: 'data', name: 'Data', axis: 'row', at: 0, count: 1 });
    expect(op.v.series[0].val).toBe('Data!$C$3:$C$5');
    const [op2] = transformOp({ t: 'item', s: 'dash', f: 'objects', id: 'c1', v }, { t: 'rename', s: 'data', from: 'Data', name: 'Sales' });
    expect(op2.v.series[0].val).toBe('Sales!$C$2:$C$4');
    expect(mapObjectsRefs([{ type: 'shape' }], (x) => x)).toEqual([{ type: 'shape' }]);
  });
  it('the file gets one reference per series, a second chart type for the combo, and charts on other sheets', () => {
    const b = chartsBook();
    const o = { type: 'chart', kind: 'column', title: 'Combo', series: [{ val: 'Data!$C$2:$C$4', cat: 'Data!$A$2:$A$4', nameRef: 'Data!$C$1' }, { val: 'Data!$D$2:$D$4', cat: 'Data!$A$2:$A$4', nameRef: 'Data!$D$1', kind: 'line' }] };
    expect(drawable(o)).toBe(true);
    const x = chartXml(o, b.sheets[1], 1, new Engine(b), ['#156082', '#E97132'], b);
    expect(x).toMatch(/<c:barChart>.*<c:f>Data!\$C\$2:\$C\$4<\/c:f>.*<\/c:barChart><c:lineChart>.*<c:f>Data!\$D\$2:\$D\$4<\/c:f>.*<\/c:lineChart>/);
    expect(x).toContain('<c:v>Cost</c:v>');
    // A range chart with a text column writes the two category columns as one multi-level reference.
    const r = chartXml({ type: 'chart', kind: 'column', range: { r1: 0, c1: 0, r2: 3, c2: 2 } }, b.sheets[0], 0, new Engine(b), ['#156082'], b);
    expect(r).toContain('<c:multiLvlStrRef><c:f>Data!$A$2:$B$4</c:f>');
    expect(r).toContain('<c:f>Data!$C$2:$C$4</c:f>');
    expect(r).not.toContain('$B$2:$B$4</c:f><c:numCache>');
    // A chart that can't be drawn here goes back as it was.
    const raw = '<?xml version="1.0"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="r"><c:chart><c:plotArea><c:radarChart/></c:plotArea></c:chart><c:externalData r:id="rId1"/></c:chartSpace>';
    const kept = chartXml({ type: 'chart', raw }, b.sheets[0], 0, new Engine(b), [], b);
    expect(kept).toContain('<c:radarChart/>');
    expect(kept).not.toContain('externalData');
    // (also when the part uses the chart namespace as its default one, as openpyxl writes it)
    const plain = chartXml({ type: 'chart', raw: '<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"><chart><plotArea><radarChart/></plotArea></chart><externalData r:id="rId1"><autoUpdate val="0"/></externalData></chartSpace>' }, b.sheets[0], 0, new Engine(b), [], b);
    expect(plain).toBe('<chartSpace xmlns="http://schemas.openxmlformats.org/drawingml/2006/chart"><chart><plotArea><radarChart/></plotArea></chart></chartSpace>');
  });
});

/* ---------------- E2 in a browser (DOMParser): import and round trip ---------------- */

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
    const C = 'xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
    const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const rels = (list) => `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${target}"/>`).join('')}</Relationships>`;
    const ser = (i, val, cat, tx) => `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${tx}</c:f></c:strRef></c:tx><c:cat><c:strRef><c:f>${cat}</c:f></c:strRef></c:cat><c:val><c:numRef><c:f>${val}</c:f></c:numRef></c:val></c:ser>`;
    const chart = (title, plot) => `<?xml version="1.0"?><c:chartSpace ${C}><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>${title}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea>${plot}<c:catAx><c:axId val="1"/></c:catAx><c:valAx><c:axId val="2"/></c:valAx></c:plotArea><c:legend/></c:chart></c:chartSpace>`;
    const anchor = (i, row) => `<xdr:oneCellAnchor><xdr:from><xdr:col>6</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:ext cx="4572000" cy="2743200"/><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Chart ${i + 1}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${REL}" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:oneCellAnchor>`;
    const drawing = (n) => `<?xml version="1.0"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${Array.from({ length: n }, (_, i) => anchor(i, i * 18)).join('')}</xdr:wsDr>`;
    const row = (r, cells) => `<row r="${r}">${cells.map(([ref, v]) => (typeof v === 'number' ? `<c r="${ref}"><v>${v}</v></c>` : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`)).join('')}</row>`;
    const months = ['Jan', 'Feb', 'Mar'];
    const dataXml = row(1, [['A1', 'Month'], ['B1', 'Region'], ['C1', 'Sales'], ['D1', 'Cost'], ['E1', 'Profit']])
      + months.map((m, i) => row(i + 2, [[`A${i + 2}`, m], [`B${i + 2}`, i % 2 ? 'S' : 'N'], [`C${i + 2}`, 100 + i * 20], [`D${i + 2}`, 60 + i * 5], [`E${i + 2}`, 40 + i * 15]])).join('');
    // Data (with two charts: non-adjacent series C and E, and a bar + line combo) and Dash (a pie of Data, a radar).
    window.chartsFile = () => {
      const parts = [
        { path: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>' },
        { path: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook ${NSM}><sheets><sheet name="Data" sheetId="1" r:id="rId1"/><sheet name="Dash Board" sheetId="2" r:id="rId2"/></sheets></workbook>` },
        { path: 'xl/_rels/workbook.xml.rels', data: rels([['rId1', 'worksheet', 'worksheets/sheet1.xml'], ['rId2', 'worksheet', 'worksheets/sheet2.xml']]) },
        { path: 'xl/styles.xml', data: `<?xml version="1.0"?><styleSheet ${NSM}><fonts count="1"><font><sz val="11"/></font></fonts><fills count="1"><fill/></fills><borders count="1"><border/></borders><cellXfs count="1"><xf/></cellXfs></styleSheet>` },
        { path: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0"?><worksheet ${NSM}><sheetData>${dataXml}</sheetData><drawing r:id="rId1"/></worksheet>` },
        { path: 'xl/worksheets/_rels/sheet1.xml.rels', data: rels([['rId1', 'drawing', '../drawings/drawing1.xml']]) },
        { path: 'xl/worksheets/sheet2.xml', data: `<?xml version="1.0"?><worksheet ${NSM}><sheetData>${row(1, [['A1', 'Dashboard']])}</sheetData><drawing r:id="rId1"/></worksheet>` },
        { path: 'xl/worksheets/_rels/sheet2.xml.rels', data: rels([['rId1', 'drawing', '../drawings/drawing2.xml']]) },
        { path: 'xl/drawings/drawing1.xml', data: drawing(2) },
        { path: 'xl/drawings/_rels/drawing1.xml.rels', data: rels([['rId1', 'chart', '../charts/chart1.xml'], ['rId2', 'chart', '../charts/chart2.xml']]) },
        { path: 'xl/drawings/drawing2.xml', data: drawing(2) },
        { path: 'xl/drawings/_rels/drawing2.xml.rels', data: rels([['rId1', 'chart', '../charts/chart3.xml'], ['rId2', 'chart', '../charts/chart4.xml']]) },
        { path: 'xl/charts/chart1.xml', data: chart('Sales and Profit', `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${ser(0, "'Data'!$C$2:$C$4", "'Data'!$A$2:$A$4", "'Data'!$C$1")}${ser(1, "'Data'!$E$2:$E$4", "'Data'!$A$2:$A$4", "'Data'!$E$1")}<c:axId val="1"/><c:axId val="2"/></c:barChart>`) },
        { path: 'xl/charts/chart2.xml', data: chart('Combo', `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>${ser(0, 'Data!$C$2:$C$4', 'Data!$A$2:$A$4', 'Data!$C$1')}<c:axId val="1"/><c:axId val="2"/></c:barChart><c:lineChart><c:grouping val="standard"/>${ser(1, 'Data!$D$2:$D$4', 'Data!$A$2:$A$4', 'Data!$D$1')}<c:axId val="1"/><c:axId val="2"/></c:lineChart>`) },
        { path: 'xl/charts/chart3.xml', data: chart('Sales by month', `<c:pieChart><c:varyColors val="1"/>${ser(0, 'Data!$C$2:$C$4', 'Data!$A$2:$A$4', 'Data!$C$1')}</c:pieChart>`) },
        { path: 'xl/charts/chart4.xml', data: chart('Radar', `<c:radarChart><c:radarStyle val="marker"/>${ser(0, 'Data!$C$2:$C$4', 'Data!$A$2:$A$4', 'Data!$C$1')}<c:axId val="1"/><c:axId val="2"/></c:radarChart>`) },
      ];
      return new Blob([window.makeZip(parts)]);
    };
    window.partsOf = async (blob) => Object.fromEntries((await window.readZip(blob)).map((e) => [e.path, new TextDecoder().decode(e.data)]));
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);
const run = BROWSER ? it : it.skip;

describe('E2: Excel charts on import and on save', () => {
  run('every chart is read: separate series, the combo’s line, the chart on another sheet; a radar is kept and noted', async () => {
    const r = await page.evaluate(async () => {
      const b = await window.WB.xlsxToBook(window.chartsFile());
      return { data: b.sheets[0].objects, dash: b.sheets[1].objects, notes: b.importNotes || [] };
    });
    expect(r.data.map((o) => o.title)).toEqual(['Sales and Profit', 'Combo']);
    expect(r.data[0].series).toEqual([
      { val: "'Data'!$C$2:$C$4", cat: "'Data'!$A$2:$A$4", nameRef: "'Data'!$C$1" },
      { val: "'Data'!$E$2:$E$4", cat: "'Data'!$A$2:$A$4", nameRef: "'Data'!$E$1" },
    ]);
    expect(r.data[1].kind).toBe('column');
    expect(r.data[1].series[1]).toMatchObject({ val: 'Data!$D$2:$D$4', kind: 'line' });
    expect(r.dash[0]).toMatchObject({ type: 'chart', kind: 'pie', title: 'Sales by month', series: [{ val: 'Data!$C$2:$C$4' }] });
    expect(r.dash[1].raw).toContain('radarChart');
    expect(r.notes.some((n) => /can’t draw/.test(n))).toBe(true);
  });
  run('a download keeps them all: the pie on Dash Board still plots Data, the combo keeps its line, the radar goes back as it was', async () => {
    const r = await page.evaluate(async () => {
      const b = await window.WB.xlsxToBook(window.chartsFile());
      const out = await window.WB.bookToXlsx(b);
      const parts = await window.partsOf(out);
      const back = await window.WB.xlsxToBook(out);
      const charts = Object.keys(parts).filter((p) => /^xl\/charts\/chart\d+\.xml$/.test(p)).sort().map((p) => parts[p]);
      return { charts, back: back.sheets.map((s) => (s.objects || []).map((o) => ({ kind: o.kind, title: o.title, n: o.series?.length, raw: !!o.raw, line: o.series?.some((x) => x.kind === 'line') }))) };
    });
    expect(r.charts.length).toBe(4);
    const all = r.charts.join('\n');
    expect(all).toContain('<c:pieChart>');
    expect(all).toMatch(/<c:pieChart>.*<c:f>Data!\$C\$2:\$C\$4<\/c:f>/);
    expect(all).toMatch(/<\/c:barChart><c:lineChart>.*<c:f>Data!\$D\$2:\$D\$4<\/c:f>/);
    expect(all).toContain('radarChart');
    expect(all).not.toMatch(/<c:f>'Data'!\$D\$2:\$D\$4<\/c:f>.*Sales and Profit/); // Cost isn't a series of the first chart
    expect(r.back).toEqual([
      [{ kind: 'column', title: 'Sales and Profit', n: 2, raw: false, line: false }, { kind: 'column', title: 'Combo', n: 2, raw: false, line: true }],
      [{ kind: 'pie', title: 'Sales by month', n: 1, raw: false, line: false }, { kind: 'column', title: 'Radar', n: undefined, raw: true, line: undefined }],
    ]);
  });
});

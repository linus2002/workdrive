// Audit 5, Sheets: E3 — sheet / workbook protection in an .xlsx survives import and is written back; E4 — Escape in
// an editor doesn't close the file (a preview still closes); E5 — pasting from Excel keeps Text cells and long
// numbers as text and numbers at full value; E9 — notes in comment parts with other names (openpyxl's
// xl/comments/comment1.xml) are found through the sheet's relationships; E10 — AutoFill series as in Excel's help.
// The .xlsx parts run in a headless Edge / Chrome (Node has no DOMParser) and are skipped when none is installed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { newSheet, fillRange, getRaw, xlsxExportGaps } from '../../src/sheet/workbook.js';
import { sha512, legacyHash, xlsxHash, verifyProtection, readSheetProtection, sheetProtectionXml } from '../../src/sheet/xlsxProtect.js';
import { excelClipHints, pasteValue } from '../../src/sheet/editorOps.js';
import { escapeStep } from '../../src/components/preview/FilePreview.jsx';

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
  const entry = `import * as WB from './src/sheet/workbook.js'; import * as XP from './src/sheet/xlsxProtect.js'; import { readZip } from './src/utils/zip.js'; import { makeZip } from './src/utils/exporters.js'; window.WB = WB; window.XP = XP; window.readZip = readZip; window.makeZip = makeZip;`;
  const out = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', loader: { '.js': 'jsx' } });
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0].text });
  await page.evaluate(() => {
    const NSM = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    // xfs: 0 General (locked), 1 unlocked, 2 unlocked + formula hidden.
    window.xlsx = ({ sheet, after = '', book = '', rels = '', more = [] }) => {
      const parts = [
        { path: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>' },
        { path: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook ${NSM}>${book}<sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>` },
        { path: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>` },
        { path: 'xl/styles.xml', data: `<?xml version="1.0"?><styleSheet ${NSM}><fonts count="1"><font><sz val="11"/><name val="Aptos"/></font></fonts><fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyProtection="1"><protection locked="0"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyProtection="1"><protection locked="0" hidden="1"/></xf></cellXfs></styleSheet>` },
        { path: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0"?><worksheet ${NSM}><sheetData>${sheet}</sheetData>${after}</worksheet>` },
        ...(rels ? [{ path: 'xl/worksheets/_rels/sheet1.xml.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>` }] : []),
        ...more,
      ];
      return new Blob([window.makeZip(parts)]);
    };
    window.comments = (text) => `<?xml version="1.0"?><comments ${NSM}><authors><author>openpyxl</author></authors><commentList><comment ref="C2" authorId="0"><text><t>${text}</t></text></comment></commentList></comments>`;
    window.REL = REL;
    window.partsOf = async (blob) => Object.fromEntries((await window.readZip(blob)).map((e) => [e.path, new TextDecoder().decode(e.data)]));
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);

const run = BROWSER ? it : it.skip;

describe('E3: Excel protection passwords', () => {
  it('SHA-512 matches Node’s', () => {
    for (const n of [0, 1, 55, 111, 112, 127, 128, 129, 250]) {
      const b = Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) & 255);
      expect(Buffer.from(sha512(b)).toString('hex')).toBe(createHash('sha512').update(b).digest('hex'));
    }
  });
  it('Excel’s spin hash: H(salt + UTF-16LE password), then H(hash + 4-byte iteration) per spin', async () => {
    const salt = Buffer.from('0123456789abcdef');
    let h = createHash('sha512').update(Buffer.concat([salt, Buffer.from('Secret1', 'utf16le')])).digest();
    for (let i = 0; i < 5; i++) { const it = Buffer.alloc(4); it.writeUInt32LE(i); h = createHash('sha512').update(Buffer.concat([h, it])).digest(); }
    const stored = { alg: 'xlsx', name: 'SHA-512', hash: h.toString('base64'), salt: salt.toString('base64'), spin: 5 };
    expect(await verifyProtection('Secret1', stored)).toBe(true);
    expect(await verifyProtection('secret1', stored)).toBe(false);
  });
  it('the old 16-bit hash ("password" → 83AF), and a new hash checks', async () => {
    expect(legacyHash('password')).toBe('83AF');
    expect(await verifyProtection('password', { alg: 'xlsx-legacy', password: '83af' })).toBe(true);
    expect(await verifyProtection('Password', { alg: 'xlsx-legacy', password: '83AF' })).toBe(false);
    const h = xlsxHash('pw', 10);
    expect(await verifyProtection('pw', h)).toBe(true);
    expect(await verifyProtection('px', h)).toBe(false);
  });
  it('<sheetProtection> options read and write as Excel means them', () => {
    const attrs = { sheet: '1', formatCells: '0', sort: '0', selectLockedCells: '1', objects: '1', password: 'CC1A' };
    const el = { getAttribute: (n) => attrs[n] ?? null };
    const p = readSheetProtection(el);
    expect(p.hash).toEqual({ alg: 'xlsx-legacy', password: 'CC1A' });
    expect(p.allow).toMatchObject({ formatCells: true, sort: true, selectLocked: false, selectUnlocked: true, insertRows: false, editObjects: false });
    const xml = sheetProtectionXml(p);
    expect(xml).toContain('password="CC1A"');
    expect(xml).toContain('sheet="1"');
    expect(xml).toContain('formatCells="0"');
    expect(xml).toContain('sort="0"');
    expect(xml).toContain('selectLockedCells="1"');
    expect(xml).toContain('objects="1"');
    expect(xml).not.toContain('insertRows'); // the default (not allowed) isn't written
    expect(readSheetProtection({ getAttribute: () => null })).toBe(null);
  });
  it('a download only mentions protection when a password can’t go with it', () => {
    const s = newSheet('S', [['a']]);
    s.protect = { hash: null, allow: {} };
    expect(xlsxExportGaps({ sheets: [s] }).join()).not.toMatch(/protect/);
    s.protect = { hash: { alg: 'pbkdf2-sha256', salt: 'x', hash: 'y' }, allow: {} };
    expect(xlsxExportGaps({ sheets: [s] }).join()).toMatch(/passwords on protected sheets/);
    s.protect.xlsx = { alg: 'xlsx', name: 'SHA-512', hash: 'h', salt: 's', spin: 1 };
    expect(xlsxExportGaps({ sheets: [s] }).join()).not.toMatch(/protect/);
  });

  run('a protected sheet and workbook stay protected through import and save, with their passwords and unlocked cells', async () => {
    const r = await page.evaluate(async () => {
      const h = window.XP.xlsxHash('open sesame', 50);
      const blob = window.xlsx({
        sheet: '<row r="1"><c r="A1" t="inlineStr"><is><t>Title</t></is></c><c r="B1" s="1"><v>5</v></c><c r="C1" s="2"><f>B1*2</f><v>10</v></c></row>',
        after: `<sheetProtection algorithmName="SHA-512" hashValue="${h.hash}" saltValue="${h.salt}" spinCount="50" sheet="1" objects="1" scenarios="1" formatColumns="0"/><protectedRanges><protectedRange name="R" sqref="D1:D5"/></protectedRanges>`,
        book: '<workbookProtection workbookPassword="83AF" lockStructure="1"/>',
      });
      const book = await window.WB.xlsxToBook(blob);
      const s = book.sheets[0];
      const okPw = await window.XP.verifyProtection('open sesame', s.protect.hash);
      const badPw = await window.XP.verifyProtection('nope', s.protect.hash);
      const bookPw = await window.XP.verifyProtection('password', book.protect.hash);
      const out = await window.partsOf(window.WB.bookToXlsx(book));
      const again = await window.WB.xlsxToBook(window.WB.bookToXlsx(book));
      return {
        protect: s.protect, bookProtect: book.protect, fmt: s.fmt, okPw, badPw, bookPw, notes: book.importNotes,
        sheetXml: out['xl/worksheets/sheet1.xml'], wbXml: out['xl/workbook.xml'], styles: out['xl/styles.xml'],
        againProtect: again.sheets[0].protect, againBook: again.protect, againFmt: again.sheets[0].fmt,
      };
    });
    expect(r.protect.allow).toMatchObject({ formatColumns: true, formatCells: false, editObjects: false, selectLocked: true });
    expect(r.protect.hash.alg).toBe('xlsx');
    expect([r.okPw, r.badPw, r.bookPw]).toEqual([true, false, true]);
    expect(r.bookProtect).toEqual({ structure: true, hash: { alg: 'xlsx-legacy', password: '83AF' } });
    expect(r.fmt['0,1']).toMatchObject({ unlocked: true });
    expect(r.fmt['0,2']).toMatchObject({ unlocked: true, hideFx: true });
    expect(r.notes.join()).toMatch(/Allow Edit Ranges/);
    expect(r.notes.join()).not.toMatch(/sheet protection/);
    // Written back: the same hash, the options, the workbook lock and the unlocked cells' styles.
    expect(r.sheetXml).toMatch(/<\/sheetData><sheetProtection algorithmName="SHA-512" hashValue="[^"]+" saltValue="[^"]+" spinCount="50" sheet="1"[^>]*formatColumns="0"/);
    expect(r.sheetXml).toContain(`hashValue="${r.protect.hash.hash}"`);
    expect(r.wbXml).toMatch(/<workbookProtection workbookPassword="83AF" lockStructure="1"\/><bookViews>/);
    expect(r.styles).toContain('<protection locked="0"/>');
    expect(r.styles).toContain('<protection locked="0" hidden="1"/>');
    expect(r.againProtect).toEqual(r.protect);
    expect(r.againBook).toEqual(r.bookProtect);
    expect(r.againFmt['0,2']).toMatchObject({ unlocked: true, hideFx: true });
  });
  run('a password set here goes into the download as Excel’s hash', async () => {
    const r = await page.evaluate(async () => {
      const s = window.WB.newSheet('S', [['x']]);
      s.protect = { hash: { alg: 'pbkdf2-sha256', iter: 1, salt: 'AA==', hash: 'AA==' }, allow: { sort: true }, xlsx: window.XP.xlsxHash('pw', 20) };
      const back = await window.WB.xlsxToBook(window.WB.bookToXlsx({ sheets: [s] }));
      return { allow: back.sheets[0].protect.allow, ok: await window.XP.verifyProtection('pw', back.sheets[0].protect.hash) };
    });
    expect(r.ok).toBe(true);
    expect(r.allow.sort).toBe(true);
  });
});

describe('E9: notes in comment parts with other names', () => {
  run('openpyxl’s xl/comments/comment1.xml, and any part the sheet’s relationships point at', async () => {
    const r = await page.evaluate(async () => {
      const sheet = '<row r="2"><c r="C2"><v>1</v></c></row>';
      const a = await window.WB.xlsxToBook(window.xlsx({ sheet, rels: `<Relationship Id="rId1" Type="${window.REL}/comments" Target="/xl/comments/comment1.xml"/>`, more: [{ path: 'xl/comments/comment1.xml', data: window.comments('Check this rep') }] }));
      const b = await window.WB.xlsxToBook(window.xlsx({ sheet, rels: `<Relationship Id="rId1" Type="${window.REL}/comments" Target="../notes/n1.xml"/>`, more: [{ path: 'xl/notes/n1.xml', data: window.comments('Elsewhere') }] }));
      const c = await window.WB.xlsxToBook(window.xlsx({ sheet, rels: `<Relationship Id="rId1" Type="${window.REL}/comments" Target="../comments1.xml"/>`, more: [{ path: 'xl/comments1.xml', data: window.comments('Usual') }] }));
      return [a.sheets[0].notes, b.sheets[0].notes, c.sheets[0].notes];
    });
    expect(r).toEqual([{ '1,2': 'Check this rep' }, { '1,2': 'Elsewhere' }, { '1,2': 'Usual' }]);
  });
});

describe('E5: pasting from Excel', () => {
  // What Excel puts on the clipboard (trimmed): Text cells by class, a formatted number with its full value.
  const EXCEL = `<html xmlns:x="urn:schemas-microsoft-com:office:excel"><head><style>
<!--table {mso-displayed-decimal-separator:"\\.";}
.xl65
	{mso-number-format:"\\@";}
.xl66
	{mso-number-format:"\\#\\,\\#\\#0\\.00";}
-->
</style></head><body><table border=0 cellpadding=0 cellspacing=0 width=192>
<!--StartFragment-->
 <tr height=20 style='height:15.0pt'>
  <td height=20 class=xl65 width=64 style='height:15.0pt;width:48pt'>00123</td>
  <td class=xl65 width=64>4111111111111111111</td>
  <td class=xl66 align=right x:num="1234.5678">1,234.57</td>
  <td align=right x:num>42</td>
 </tr>
 <tr>
  <td colspan=2 style='mso-number-format:"\\@"'>007</td>
  <td>Tom &amp; Jerry</td>
  <td x:str="'=1+1">=1+1</td>
 </tr>
<!--EndFragment-->
</table></body></html>`;

  it('reads which cells are Text and the full numbers', () => {
    const h = excelClipHints(EXCEL);
    expect(h[0].map((x) => x && { text: !!x.text, num: x.num ?? null })).toEqual([
      { text: true, num: null }, { text: true, num: null }, { text: false, num: '1234.5678' }, { text: false, num: null }]);
    expect(h[1][0]).toMatchObject({ text: true, shown: '007' });
    expect(h[1][1]).toBe(null); // (the colspan)
    expect(h[1][2]).toMatchObject({ shown: 'Tom & Jerry' });
    expect(h[1][3].text).toBe(true);
    expect(excelClipHints('')).toBe(null);
    expect(excelClipHints('<p>hello</p>')).toBe(null);
  });
  it('Text cells stay text, numbers keep their full value and format', () => {
    const h = excelClipHints(EXCEL);
    const rows = [['00123', '4111111111111111111', '1,234.57', '42'], ['007', '', 'Tom & Jerry', '=1+1']];
    const got = rows.map((row, i) => row.map((v, j) => pasteValue(v, h[i][j])));
    expect(got[0][0]).toEqual({ raw: '00123', fmt: { nf: 'text' } });
    expect(got[0][1]).toEqual({ raw: '4111111111111111111', fmt: { nf: 'text' } });
    expect(got[0][2].raw).toBe('1234.5678');
    expect(got[0][2].fmt).toBeTruthy(); // 1,234.57 → thousands separator, 2 decimals, as typed
    expect(got[0][3]).toBe(null); // an ordinary number: read as typed
    expect(got[1][0]).toEqual({ raw: '007', fmt: { nf: 'text' } });
    expect(got[1][2]).toBe(null);
    expect(got[1][3]).toEqual({ raw: '=1+1', fmt: { nf: 'text' } }); // text in Excel: not run as a formula
  });
  it('a hint for a different cell (the HTML and the text don’t line up) is ignored', () => {
    expect(pasteValue('5', { shown: '00123', text: true })).toBe(null);
  });
  it('plain text (no Excel HTML): leading zeros and more than 15 digits stay text', () => {
    expect(pasteValue('00123')).toEqual({ raw: '00123', fmt: { nf: 'text' } });
    expect(pasteValue('4111111111111111111')).toEqual({ raw: '4111111111111111111', fmt: { nf: 'text' } });
    expect(pasteValue('123456789012345')).toBe(null); // 15 digits: still a number
    expect(pasteValue('0.5')).toBe(null);
    expect(pasteValue('0')).toBe(null);
    expect(pasteValue('Item 7')).toBe(null);
    expect(pasteValue('')).toBe(null);
  });
});

describe('E4: Escape in an editor doesn’t close the file', () => {
  it('a preview closes; an editor stays open; open panels close first', () => {
    expect(escapeStep({ inEditor: false })).toBe('close');
    expect(escapeStep({ inEditor: true })).toBe(null);
    expect(escapeStep({ inEditor: true, findOpen: true })).toBe('find');
    expect(escapeStep({ inEditor: false, keysOpen: true })).toBe('keys');
    expect(escapeStep({ inEditor: true, markup: true })).toBe('markup');
  });
});

describe('E10: AutoFill as in Excel’s help', () => {
  const fill = (cells, n, fmt = {}) => {
    const s = newSheet('S', cells.map((v) => [v]));
    Object.entries(fmt).forEach(([k, f]) => { s.fmt[k] = f; });
    fillRange(s, { r1: 0, c1: 0, r2: cells.length - 1, c2: 0 }, { r1: 0, c1: 0, r2: cells.length - 1 + n, c2: 0 });
    return Array.from({ length: n }, (_, i) => getRaw(s, cells.length + i, 0));
  };
  it('one time steps by an hour', () => {
    const got = fill([String(9 / 24)], 3, { '0,0': { nf: 'time' } });
    expect(got.map((v) => Math.round(Number(v) * 24 * 1e6) / 1e6)).toEqual([10, 11, 12]);
  });
  it('two items of a list step by their distance', () => {
    expect(fill(['Jan', 'Apr'], 3)).toEqual(['Jul', 'Oct', 'Jan']);
    expect(fill(['Mon', 'Wed'], 2)).toEqual(['Fri', 'Sun']);
    expect(fill(['Jan'], 2)).toEqual(['Feb', 'Mar']);
    expect(fill(['MON'], 1)).toEqual(['TUE']);
    expect(fill(['mon'], 1)).toEqual(['tue']);
  });
  it('quarters go round', () => {
    expect(fill(['Qtr3'], 3)).toEqual(['Qtr4', 'Qtr1', 'Qtr2']);
    expect(fill(['Quarter 4'], 1)).toEqual(['Quarter 1']);
    expect(fill(['Q3'], 2)).toEqual(['Q4', 'Q1']);
    expect(fill(['1st Qtr'], 2)).toEqual(['2nd Qtr', '3rd Qtr']);
  });
  it('ordinals and text with numbers', () => {
    expect(fill(['1st Period'], 3)).toEqual(['2nd Period', '3rd Period', '4th Period']);
    expect(fill(['text1', 'textA'], 3)).toEqual(['text2', 'textA', 'text3']);
    expect(fill(['Product 1'], 2)).toEqual(['Product 2', 'Product 3']);
    expect(fill(['Item 1', 'Item 3'], 2)).toEqual(['Item 5', 'Item 7']);
    expect(fill(['10th'], 3)).toEqual(['11th', '12th', '13th']);
    expect(fill(['21st'], 2)).toEqual(['22nd', '23rd']);
  });
  it('filling up goes back through the list', () => {
    const s = newSheet('S', [[''], [''], ['Jan'], ['Apr']]);
    fillRange(s, { r1: 2, c1: 0, r2: 3, c2: 0 }, { r1: 0, c1: 0, r2: 3, c2: 0 });
    expect([getRaw(s, 0, 0), getRaw(s, 1, 0)]).toEqual(['Jul', 'Oct']);
  });
});

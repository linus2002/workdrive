// Word (.docx) export / import of the document editor (src/editor/richText.js).
// Unit tests run in plain Node, which has no DOMParser, so the module is bundled with esbuild and run in headless
// Edge / Chrome through playwright-core (the same browser the e2e checks use). Skipped when no browser is installed.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { splitDoc, joinDoc, DEFAULT_SETUP } from '../../src/editor/richText.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const BROWSER = [process.env.BROWSER_PATH,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', path.join(local, 'Google/Chrome/Application/chrome.exe'),
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/microsoft-edge', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'].find((p) => p && fs.existsSync(p));

// A 1×1 PNG.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const SAMPLE = joinDoc({ ...DEFAULT_SETUP, size: 'letter', margins: 'custom', marginsCustom: [0.8, 1.1, 0.9, 1.2], header: 'Acme — {TITLE}', headerAlign: 'left', footer: 'Page {PAGE} of {NUMPAGES}', design: { ...DEFAULT_SETUP.design, watermark: 'DRAFT' } }, [
  '<h1 id="intro">Introduction</h1>',
  '<p style="text-align: center">Centred <b>bold</b> <i>italic</i> <u>under</u> <span style="color: #C00000; font-size: 14pt">red</span> <span style="background-color: #FFFF00">marked</span>',
  '<sup class="fn-ref" id="fn1r" contenteditable="false"><a href="#fn1">1</a></sup> and <a href="https://example.com/x">a link</a>.</p>',
  '<p>Commented <span class="doc-comment" data-cid="c1" data-comment="Check this" data-author="Ann Lee" data-at="1700000000000" data-replies="[{&quot;a&quot;:&quot;Bob&quot;,&quot;t&quot;:&quot;Done&quot;,&quot;at&quot;:1700000100000}]">text here</span> then <ins class="rev-ins" data-author="Ann Lee" data-at="1700000000000">added</ins><del class="rev-del" data-author="Bob" data-at="1700000000000">removed</del> words<sup class="en-ref" id="en1r" contenteditable="false"><a href="#en1">i</a></sup>.</p>',
  '<ul><li>One</li><li>Two<ul><li>Two A</li></ul></li></ul>',
  '<ol start="3"><li>Third</li><li>Fourth</li></ol>',
  '<ol style="list-style-type: upper-roman"><li>Roman</li></ol>',
  '<table style="width: 300pt; margin-left: auto; margin-right: auto"><tbody>',
  '<tr><td colspan="2" style="background-color: #DDEEFF; padding-left: 6pt">Merged across</td><td rowspan="2" style="border-right: 2pt double #FF0000">Tall</td></tr>',
  '<tr><td style="width: 100pt">A</td><td style="width: 80pt">B<br>line two</td></tr></tbody></table>',
  '<div class="page-break" contenteditable="false"></div>',
  '<p>After the break <img src="' + PNG + '" alt="Company logo" width="40"></p>',
  '<table><tbody><tr><td>Last table</td></tr></tbody></table>',
  '<div class="doc-notes fn-notes"><p class="fn-note" id="fn1"><a class="fn-back" href="#fn1r">1</a> A footnote.</p></div>',
  '<div class="doc-notes en-notes"><p class="fn-note" id="en1"><a class="fn-back" href="#en1r">i</a> An endnote.</p></div>',
].join(''));

// Child order the Office Open XML schema requires (WordprocessingML transitional); Word refuses files that break it.
const ORDER = {
  pPr: ['pStyle', 'keepNext', 'keepLines', 'pageBreakBefore', 'framePr', 'widowControl', 'numPr', 'suppressLineNumbers', 'pBdr', 'shd', 'tabs', 'suppressAutoHyphens', 'kinsoku', 'wordWrap', 'overflowPunct', 'topLinePunct', 'autoSpaceDE', 'autoSpaceDN', 'bidi', 'adjustRightInd', 'snapToGrid', 'spacing', 'ind', 'contextualSpacing', 'mirrorIndents', 'suppressOverlap', 'jc', 'textDirection', 'textAlignment', 'textboxTightWrap', 'outlineLvl', 'divId', 'cnfStyle', 'rPr', 'sectPr', 'pPrChange'],
  rPr: ['rStyle', 'rFonts', 'b', 'bCs', 'i', 'iCs', 'caps', 'smallCaps', 'strike', 'dstrike', 'outline', 'shadow', 'emboss', 'imprint', 'noProof', 'snapToGrid', 'vanish', 'webHidden', 'color', 'spacing', 'w', 'kern', 'position', 'sz', 'szCs', 'highlight', 'u', 'effect', 'bdr', 'shd', 'fitText', 'vertAlign', 'rtl', 'cs', 'em', 'lang', 'eastAsianLayout', 'specVanish', 'oMath'],
  tblPr: ['tblStyle', 'tblpPr', 'tblOverlap', 'bidiVisual', 'tblStyleRowBandSize', 'tblStyleColBandSize', 'tblW', 'jc', 'tblCellSpacing', 'tblInd', 'tblBorders', 'shd', 'tblLayout', 'tblCellMar', 'tblLook', 'tblCaption', 'tblDescription'],
  tcPr: ['cnfStyle', 'tcW', 'gridSpan', 'hMerge', 'vMerge', 'tcBorders', 'shd', 'noWrap', 'tcMar', 'textDirection', 'tcFitText', 'vAlign', 'hideMark'],
  tcBorders: ['top', 'left', 'start', 'bottom', 'right', 'end', 'insideH', 'insideV', 'tl2br', 'tr2bl'],
  tblBorders: ['top', 'left', 'start', 'bottom', 'right', 'end', 'insideH', 'insideV'],
  pBdr: ['top', 'left', 'bottom', 'right', 'between', 'bar'],
  tcMar: ['top', 'left', 'start', 'bottom', 'right', 'end'],
  tblCellMar: ['top', 'left', 'start', 'bottom', 'right', 'end'],
  pgBorders: ['top', 'left', 'bottom', 'right'],
  sectPr: ['headerReference', 'footnotePr', 'endnotePr', 'type', 'pgSz', 'pgMar', 'paperSrc', 'pgBorders', 'lnNumType', 'pgNumType', 'cols', 'formProt', 'vAlign', 'noEndnote', 'titlePg', 'textDirection', 'bidi', 'rtlGutter', 'docGrid', 'printerSettings', 'sectPrChange'],
  style: ['name', 'aliases', 'basedOn', 'next', 'link', 'autoRedefine', 'hidden', 'uiPriority', 'semiHidden', 'unhideWhenUsed', 'qFormat', 'locked', 'personal', 'personalCompose', 'personalReply', 'rsid', 'pPr', 'rPr', 'tblPr', 'trPr', 'tcPr', 'tblStylePr'],
  styles: ['docDefaults', 'latentStyles', 'style'],
  docDefaults: ['rPrDefault', 'pPrDefault'],
  numbering: ['numPicBullet', 'abstractNum', 'num', 'numIdMacAtCleanup'],
  abstractNum: ['nsid', 'multiLevelType', 'tmpl', 'name', 'styleLink', 'numStyleLink', 'lvl'],
  lvl: ['start', 'numFmt', 'lvlRestart', 'pStyle', 'isLgl', 'suff', 'lvlText', 'lvlPicBulletId', 'legacy', 'lvlJc', 'pPr', 'rPr'],
  num: ['abstractNumId', 'lvlOverride'],
  lvlOverride: ['startOverride', 'lvl'],
  document: ['background', 'body'],
  tbl: ['bookmarkStart', 'tblPr', 'tblGrid', 'tr'],
  tr: ['tblPrEx', 'trPr', 'tc'],
  settings: ['writeProtection', 'view', 'zoom', 'removePersonalInformation', 'removeDateAndTime', 'doNotDisplayPageBoundaries', 'displayBackgroundShape', 'printPostScriptOverText', 'printFractionalCharacterWidth', 'printFormsData', 'embedTrueTypeFonts', 'embedSystemFonts', 'saveSubsetFonts', 'saveFormsData', 'mirrorMargins', 'alignBordersAndEdges', 'bordersDoNotSurroundHeader', 'bordersDoNotSurroundFooter', 'gutterAtTop', 'hideSpellingErrors', 'hideGrammaticalErrors', 'activeWritingStyle', 'proofState', 'formsDesign', 'attachedTemplate', 'linkStyles', 'stylePaneFormatFilter', 'stylePaneSortMethod', 'documentType', 'mailMerge', 'revisionView', 'trackRevisions', 'doNotTrackMoves', 'doNotTrackFormatting', 'documentProtection', 'autoFormatOverride', 'styleLockTheme', 'styleLockQFSet', 'defaultTabStop', 'autoHyphenation', 'consecutiveHyphenLimit', 'hyphenationZone', 'doNotHyphenateCaps', 'showEnvelope', 'summaryLength', 'clickAndTypeStyle', 'defaultTableStyle', 'evenAndOddHeaders', 'bookFoldRevPrinting', 'bookFoldPrinting', 'bookFoldPrintingSheets', 'drawingGridHorizontalSpacing', 'drawingGridVerticalSpacing', 'displayHorizontalDrawingGridEvery', 'displayVerticalDrawingGridEvery', 'doNotUseMarginsForDrawingGridOrigin', 'drawingGridHorizontalOrigin', 'drawingGridVerticalOrigin', 'doNotShadeFormData', 'noPunctuationKerning', 'characterSpacingControl', 'printTwoOnOne', 'strictFirstAndLastChars', 'noLineBreaksAfter', 'noLineBreaksBefore', 'savePreviewPicture', 'doNotValidateAgainstSchema', 'saveInvalidXml', 'ignoreMixedContent', 'alwaysShowPlaceholderText', 'doNotDemarcateInvalidXml', 'saveXmlDataOnly', 'useXSLTWhenSaving', 'saveThroughXslt', 'showXMLTags', 'alwaysMergeEmptyNamespace', 'updateFields', 'hdrShapeDefaults', 'footnotePr', 'endnotePr', 'compat', 'docVars', 'rsids', 'mathPr', 'attachedSchema', 'themeFontLang', 'clrSchemeMapping'],
};

let browser = null;
let page = null;

beforeAll(async () => {
  if (!BROWSER) return;
  const entry = `import * as RT from './src/editor/richText.js'; import { readZip } from './src/utils/zip.js'; import { makeZip } from './src/utils/exporters.js'; window.RT = RT; window.readZip = readZip; window.makeZip = makeZip;`;
  const out = await build({ stdin: { contents: entry, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', write: false, logLevel: 'silent', loader: { '.js': 'jsx' } });
  browser = await chromium.launch({ executablePath: BROWSER, headless: true });
  page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: out.outputFiles[0].text });
  await page.evaluate(() => {
    window.partsOf = (html) => Object.fromEntries(window.RT.docxParts(html, { title: 'Spec' }).map((p) => [p.path, typeof p.data === 'string' ? p.data : `<${p.data.length} bytes>`]));
    window.reimport = (html) => window.RT.docxToHtml(window.RT.htmlToDocx(html, { title: 'Spec' }));
    // Open a Word file made of the parts of an exported one, with some parts replaced.
    window.importParts = async (over) => {
      const parts = window.RT.docxParts('<p>x</p>').filter((x) => !(x.path in over));
      for (const [path, data] of Object.entries(over)) parts.push({ path, data });
      return window.RT.docxToHtml(new Blob([window.makeZip(parts)]));
    };
  });
}, 60000);
afterAll(async () => { await Promise.race([browser?.close(), new Promise((r) => { setTimeout(r, 5000); })]); }, 15000);

const run = BROWSER ? it : it.skip;
const stable = (parts) => Object.fromEntries(Object.entries(parts).filter(([p]) => !p.startsWith('docProps/'))); // core.xml holds the time

describe('docx export / import', () => {
  it('new documents default to A4; Letter stays Letter', () => {
    expect(DEFAULT_SETUP.size).toBe('a4');
    expect(splitDoc(joinDoc(DEFAULT_SETUP, '<p>x</p>')).setup.size).toBe('a4');
    expect(splitDoc(joinDoc({ ...DEFAULT_SETUP, size: 'letter' }, '<p>x</p>')).setup.size).toBe('letter');
  });

  run('export → import → export is idempotent (no extra empty paragraphs, nothing lost)', async () => {
    const res = await page.evaluate(async (html) => {
      const p1 = window.partsOf(html);
      const h2 = await window.reimport(html);
      const p2 = window.partsOf(h2);
      const h3 = await window.reimport(h2);
      return { p1, p2, p3: window.partsOf(h3), h2 };
    }, SAMPLE);
    expect(stable(res.p2)).toEqual(stable(res.p1));
    expect(stable(res.p3)).toEqual(stable(res.p1));
    const paras = (x) => (x['word/document.xml'].match(/<w:p[ >/]/g) || []).length;
    expect(paras(res.p3)).toBe(paras(res.p1));
    // What the import kept.
    const h = res.h2;
    expect(h).toContain('data-size="letter"');
    expect(h).toContain('rev-ins');
    expect(h).toContain('rev-del');
    expect(h).toMatch(/class="doc-comment"[^>]*data-comment="Check this"/);
    // Replies live in the page setup's comment threads now, not on the highlighted text.
    expect(h).not.toContain('data-replies=');
    expect(Object.values(splitDoc(h).setup.comments).flatMap((c) => Object.values(c.r)).map((r) => r.t)).toEqual(['Done']);
    expect(h).toContain('class="fn-ref"');
    expect(h).toContain('class="en-ref"');
    expect(h).toContain('A footnote.');
    expect(h).toContain('An endnote.');
    expect(h).toContain('start="3"');
    expect(h).toContain('upper-roman');
    expect(h).toContain('alt="Company logo"');
    expect(h).toContain('colspan="2"');
    expect(h).toContain('rowspan="2"');
    expect(h).toMatch(/background-color: #DDEEFF/i);
    expect(h).toContain('page-break');
    expect(h).toMatch(/data-footer="Page \{PAGE\} of \{NUMPAGES\}"/);
    expect(h).toMatch(/data-header="Acme — \{TITLE\}"/);
    expect(h).toContain('DRAFT');
    expect(h).not.toContain('data-import-notes');
  }, 30000);

  run('comments are written to comments.xml with ranges, references and replies', async () => {
    const p = await page.evaluate((html) => window.partsOf(html), SAMPLE);
    const doc = p['word/document.xml'];
    expect(p['word/comments.xml']).toContain('w:author="Ann Lee"');
    expect(p['word/comments.xml']).toContain('Check this');
    expect(p['word/comments.xml']).toContain('Done');
    expect(p['word/commentsExtended.xml']).toContain('w15:paraIdParent');
    for (const id of [0, 1]) {
      expect(doc).toContain(`<w:commentRangeStart w:id="${id}"/>`);
      expect(doc).toContain(`<w:commentRangeEnd w:id="${id}"/>`);
      expect(doc).toContain(`<w:commentReference w:id="${id}"/>`);
    }
    expect(p['word/_rels/document.xml.rels']).toContain('Target="comments.xml"');
    expect(p['[Content_Types].xml']).toContain('/word/comments.xml');
  });

  run('a never-edited sample document exports real styles and list numbering', async () => {
    const p = await page.evaluate(() => window.partsOf(window.RT.docHtmlOf({ content: 'Weekly notes\n\nAgenda for the week.\n\n• First point\n• Second point' })));
    expect(p['word/styles.xml']).toContain('w:styleId="Heading1"');
    expect(p['word/document.xml']).toContain('<w:pStyle w:val="Heading1"/>');
    expect(p['word/document.xml']).toContain('<w:numPr>');
    expect(p['word/document.xml']).not.toContain('•');
    expect(p['word/numbering.xml']).toContain('w:numFmt w:val="bullet"');
  });

  run('every part is well-formed, listed in [Content_Types].xml, related, and in schema order', async () => {
    const problems = await page.evaluate(({ html, ORDER }) => {
      const parts = window.RT.docxParts(html, { title: 'Spec' });
      const out = [];
      const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
      const byPath = new Map(parts.map((x) => [x.path, x.data]));
      const ct = new DOMParser().parseFromString(byPath.get('[Content_Types].xml'), 'application/xml');
      const defaults = [...ct.getElementsByTagName('Default')].map((d) => d.getAttribute('Extension'));
      const overrides = [...ct.getElementsByTagName('Override')].map((d) => d.getAttribute('PartName'));
      for (const { path: p, data } of parts) {
        if (typeof data === 'string') {
          const d = new DOMParser().parseFromString(data, 'application/xml');
          if (d.getElementsByTagName('parsererror').length) { out.push(`${p}: not well-formed`); continue; }
          for (const el of d.getElementsByTagName('*')) {
            const list = el.namespaceURI === W && ORDER[el.localName];
            if (!list) continue;
            let last = -1;
            for (const c of el.children) {
              if (c.namespaceURI !== W) continue;
              const name = c.localName === 'footerReference' ? 'headerReference' : c.localName;
              const i = list.indexOf(name);
              if (i < 0) { out.push(`${p}: <w:${c.localName}> is not allowed in <w:${el.localName}>`); continue; }
              if (i < last) out.push(`${p}: <w:${c.localName}> comes too late in <w:${el.localName}>`);
              last = Math.max(last, i);
            }
          }
        }
        if (p.endsWith('.rels') || p === '[Content_Types].xml') continue;
        if (!overrides.includes(`/${p}`) && !defaults.includes(p.split('.').pop())) out.push(`${p}: no content type`);
      }
      // Every relationship points at a part in the package (or is an external link).
      for (const [p, data] of byPath) {
        if (!p.endsWith('.rels')) continue;
        const base = p.replace(/_rels\/[^/]*\.rels$/, '');
        for (const r of new DOMParser().parseFromString(data, 'application/xml').getElementsByTagName('Relationship')) {
          if (r.getAttribute('TargetMode') === 'External') continue;
          if (!byPath.has(base + r.getAttribute('Target'))) out.push(`${p}: ${r.getAttribute('Target')} is missing`);
        }
      }
      return out;
    }, { html: SAMPLE, ORDER });
    expect(problems).toEqual([]);
  });

  run('table cell borders, padding and merges written by the browser as shorthands reach the .docx', async () => {
    const doc = await page.evaluate(() => window.partsOf(window.RT.joinDoc(window.RT.DEFAULT_SETUP,
      '<table style="width: 60%; margin-left: auto; margin-right: auto"><tbody><tr><td colspan="2" style="border-width: medium; border-style: none; border-color: currentcolor; padding: 2pt 5pt; vertical-align: middle">A</td></tr>'
      + '<tr><td style="border: 1.5pt solid rgb(255, 0, 0)">B</td><td>C</td></tr></tbody></table>'))['word/document.xml']);
    expect(doc).toContain('<w:tblW w:w="3000" w:type="pct"/><w:jc w:val="center"/>');
    expect(doc).toContain('<w:gridSpan w:val="2"/><w:tcBorders><w:top w:val="nil"/><w:left w:val="nil"/><w:bottom w:val="nil"/><w:right w:val="nil"/></w:tcBorders>');
    expect(doc).toContain('<w:tcMar><w:top w:w="40" w:type="dxa"/><w:left w:w="100" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tcMar><w:vAlign w:val="center"/>');
    expect(doc).toContain('<w:top w:val="single" w:sz="12" w:space="0" w:color="FF0000"/>');
  });

  run('features the editor can’t keep are listed for a one-time notice', async () => {
    const notes = await page.evaluate(async () => {
      const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
      const doc = `<?xml version="1.0"?><w:document ${W} xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart"><w:body><w:p><w:r><w:t>Hello</w:t></w:r><w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><a:graphic><a:graphicData><c:chart/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p><w:p><w:pPr><w:rPr><w:ins w:id="1" w:author="x"/></w:rPr></w:pPr><w:r><w:rPr><w:b/><w:rPrChange w:id="2" w:author="x"><w:rPr/></w:rPrChange></w:rPr><w:t>Bold</w:t></w:r></w:p><w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`;
      const parts = window.RT.docxParts('<p>x</p>').filter((x) => x.path !== 'word/document.xml');
      parts.push({ path: 'word/document.xml', data: doc });
      return window.RT.splitDoc(await window.RT.docxToHtml(new Blob([window.makeZip(parts)]))).setup.importNotes;
    });
    expect(notes.join('\n')).toMatch(/Charts/);
    expect(notes.join('\n')).toMatch(/Tracked formatting changes/);
    expect(notes.join('\n')).toMatch(/paragraph-mark/);
  });

  // A Word body: paragraphs as [style, numId, ilvl, text] (or raw XML strings).
  const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const body = (paras) => `<?xml version="1.0"?><w:document ${W_NS}><w:body>${paras.map((x) => (typeof x === 'string' ? x : `<w:p><w:pPr>${x[0] ? `<w:pStyle w:val="${x[0]}"/>` : ''}${x[1] ? `<w:numPr><w:ilvl w:val="${x[2]}"/><w:numId w:val="${x[1]}"/></w:numPr>` : ''}</w:pPr><w:r><w:t>${x[3]}</w:t></w:r></w:p>`)).join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/></w:sectPr></w:body></w:document>`;
  const lvl = (i, fmt, text, start = 1) => `<w:lvl w:ilvl="${i}"><w:start w:val="${start}"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/></w:lvl>`;
  const numbering = (lists) => `<?xml version="1.0"?><w:numbering ${W_NS}>${lists.map((l, i) => `<w:abstractNum w:abstractNumId="${i}">${l.join('')}</w:abstractNum>`).join('')}${lists.map((l, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i}"/></w:num>`).join('')}</w:numbering>`;

  run('a list a paragraph interrupts goes on numbering as in Word (no extra item), and comes back the same', async () => {
    const res = await page.evaluate(async ({ doc, num }) => {
      const h1 = await window.importParts({ 'word/document.xml': doc, 'word/numbering.xml': num });
      const p = window.partsOf(h1);
      const h2 = await window.RT.docxToHtml(window.RT.htmlToDocx(h1, { title: 'Spec' }));
      return { h1: window.RT.splitDoc(h1).body, h2: window.RT.splitDoc(h2).body, doc: p['word/document.xml'], num: p['word/numbering.xml'] };
    }, { doc: body([[null, 1, 0, 'One'], [null, 0, 0, 'Interrupt'], [null, 1, 1, 'One A'], [null, 1, 0, 'Two']]), num: numbering([[lvl(0, 'decimal', '%1.'), lvl(1, 'decimal', '%1.%2.')]]) });
    // The level above "One A" only holds its place: no number, the number "One" had, so "Two" is still 2.
    expect(res.h1).toMatch(/<li style="list-style-type: none"><ol [^>]*data-num="1" data-lt="decimal,decimal\|%1\.%2\.">/);
    expect(res.h1).toMatch(/<ol data-num="1" data-lt="decimal\|%1\.">(<li[^>]*>)?One/);
    expect(res.h1).not.toContain('start="2"');
    // One Word list: "Two" continues it (no restart), and the level texts are kept.
    expect((res.num.match(/<w:num /g) || []).length).toBe(1);
    expect(res.num).toContain('<w:lvlText w:val="%1.%2."/>');
    expect((res.doc.match(/<w:numId w:val="1"\/>/g) || []).length).toBe(3);
    expect(res.h2).toBe(res.h1);
  });

  run('numbered headings stay headings with their numbers ("1.", "1.1"); headings 4 to 6 are kept', async () => {
    const res = await page.evaluate(async ({ doc, num }) => {
      const parts = window.RT.docxParts('<p>x</p>');
      const styles = parts.find((x) => x.path === 'word/styles.xml').data
        .replace('<w:style w:type="paragraph" w:styleId="Heading1">', '<w:style w:type="paragraph" w:styleId="Heading1"><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>');
      const h1 = await window.importParts({ 'word/document.xml': doc, 'word/numbering.xml': num, 'word/styles.xml': styles });
      const t = document.createElement('template'); t.innerHTML = window.RT.splitDoc(h1).body;
      const p = window.partsOf(h1);
      const back = await window.RT.docxToHtml(window.RT.htmlToDocx(h1, { title: 'Spec' }));
      return { h1: window.RT.splitDoc(h1).body, css: window.RT.numberingCss(t.content), doc: p['word/document.xml'], styles: p['word/styles.xml'], back: window.RT.splitDoc(back).body };
    }, { doc: body([['Heading1', 0, 0, 'Scope'], ['Heading2', 1, 1, 'Parts'], ['Heading4', 0, 0, 'Four'], ['Heading5', 0, 0, 'Five'], ['Heading6', 0, 0, 'Six']]), num: numbering([[lvl(0, 'decimal', '%1.'), lvl(1, 'decimal', '%1.%2')]]) });
    expect(res.h1).toMatch(/<h1 data-num="1" data-lt="decimal\|%1\."[^>]*>Scope<\/h1>/);
    expect(res.h1).toMatch(/<h2 data-num="1" data-lt="decimal,decimal\|%1\.%2"[^>]*>Parts<\/h2>/);
    expect(res.h1).toMatch(/<h4[^>]*>Four<\/h4><h5[^>]*>Five<\/h5><h6[^>]*>Six<\/h6>/);
    expect(res.css).toContain('counter-increment:wdn1');
    expect(res.css).toContain('counter(wdn0, decimal) "." counter(wdn1, decimal)');
    expect(res.doc).toMatch(/<w:pStyle w:val="Heading1"\/><w:numPr><w:ilvl w:val="0"\/><w:numId w:val="\d+"\/><\/w:numPr>/);
    expect(res.doc).toContain('<w:pStyle w:val="Heading5"/>');
    expect(res.styles).toContain('w:styleId="Heading6"');
    expect(res.back).toMatch(/<h2 data-num="\d+" data-lt="decimal,decimal\|%1\.%2"/);
    expect(res.back).toContain('Six</h6>');
  });

  run('Word styles are kept: body text defaults, styles based on others, character and table styles, exact spacing', async () => {
    const styles = `<?xml version="1.0"?><w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="20"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
      + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:rPr><w:rFonts w:ascii="Book Antiqua" w:hAnsi="Book Antiqua"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="MyBase"><w:name w:val="My Base"/><w:basedOn w:val="Normal"/><w:rPr><w:color w:val="FF0000"/></w:rPr></w:style>'
      + '<w:style w:type="paragraph" w:styleId="MyNote"><w:name w:val="My Note"/><w:basedOn w:val="MyBase"/><w:pPr><w:jc w:val="center"/></w:pPr><w:rPr><w:i/></w:rPr></w:style>'
      + '<w:style w:type="character" w:styleId="Emph"><w:name w:val="Emph"/><w:rPr><w:b/></w:rPr></w:style>'
      + '<w:style w:type="table" w:styleId="Grid4"><w:name w:val="Grid 4"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4"/></w:tblBorders></w:tblPr><w:tblStylePr w:type="firstRow"><w:rPr><w:b/></w:rPr><w:tcPr><w:shd w:val="clear" w:fill="4472C4"/></w:tcPr></w:tblStylePr><w:tblStylePr w:type="band1Horz"><w:tcPr><w:shd w:val="clear" w:fill="D9E2F3"/></w:tcPr></w:tblStylePr></w:style></w:styles>';
    const row = (t) => `<w:tr><w:tc><w:p><w:r><w:t>${t}</w:t></w:r></w:p></w:tc></w:tr>`;
    const doc = body([['MyNote', 0, 0, 'Styled'],
      '<w:p><w:r><w:rPr><w:rStyle w:val="Emph"/></w:rPr><w:t>Strong</w:t></w:r></w:p>',
      '<w:p><w:pPr><w:spacing w:line="360" w:lineRule="exact"/></w:pPr><w:r><w:t>Exact</w:t></w:r></w:p>',
      `<w:tbl><w:tblPr><w:tblStyle w:val="Grid4"/><w:tblLook w:firstRow="1" w:noHBand="0"/></w:tblPr>${row('Head')}${row('Band')}${row('Plain')}</w:tbl>`]);
    const res = await page.evaluate(async ({ d, st }) => {
      const h = await window.importParts({ 'word/document.xml': d, 'word/styles.xml': st });
      const p = window.partsOf(h);
      return { h, setup: window.RT.splitDoc(h).setup, doc: p['word/document.xml'], styles: p['word/styles.xml'] };
    }, { d: doc, st: styles });
    expect(res.setup.text).toEqual({ font: 'Book Antiqua', size: 10, after: 0, line: 1.15 });
    expect(res.h).toMatch(/<p style="[^"]*color: #FF0000[^"]*">Styled/);
    expect(res.h).toMatch(/<p style="[^"]*text-align: center[^"]*">Styled/);
    expect(res.h).toMatch(/<p style="[^"]*font-style: italic[^"]*">Styled/);
    expect(res.h).toMatch(/<span style="font-weight: bold">Strong<\/span>/);
    expect(res.h).toMatch(/line-height: 18pt[^>]*>Exact/);
    expect(res.h).toMatch(/background-color: #4472C4[^>]*>Head/);
    expect(res.h).toMatch(/background-color: #D9E2F3[^>]*>Band/);
    expect(res.h).not.toMatch(/background-color[^>]*>Plain/);
    expect(res.setup.importNotes.join('\n')).toMatch(/Style names/);
    expect(res.setup.importNotes.join('\n')).not.toMatch(/default font/);
    // Written back: the body text defaults, exact spacing, the look of the styled text.
    expect(res.styles).toContain('<w:rFonts w:ascii="Book Antiqua" w:hAnsi="Book Antiqua" w:eastAsia="Book Antiqua" w:cs="Book Antiqua"/><w:sz w:val="20"/>');
    expect(res.styles).toContain('<w:spacing w:after="0" w:line="276" w:lineRule="auto"/>');
    expect(res.doc).toContain('<w:spacing w:line="360" w:lineRule="exact"/>');
    expect(res.doc).toMatch(/<w:color w:val="FF0000"\/>.*Styled/);
  });

  run('a cropped Word picture shows cropped (and pictures are downscaled)', async () => {
    const res = await page.evaluate(async () => {
      const c = document.createElement('canvas'); c.width = 40; c.height = 20;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#f00'; ctx.fillRect(0, 0, 20, 20); ctx.fillStyle = '#00f'; ctx.fillRect(20, 0, 20, 20);
      const parts = window.RT.docxParts(`<p><img src="${c.toDataURL('image/png')}" width="40"></p>`);
      const d = parts.find((x) => x.path === 'word/document.xml');
      d.data = d.data.replace(/(<a:blip [^>]*\/>)/, '$1<a:srcRect l="50000"/>');
      const h = await window.RT.docxToHtml(new Blob([window.makeZip(parts)]));
      const src = /<img src="([^"]+)"/.exec(h)[1];
      const img = new Image(); img.src = src; await img.decode();
      const k = document.createElement('canvas'); k.width = img.naturalWidth; k.height = img.naturalHeight;
      const kc = k.getContext('2d'); kc.drawImage(img, 0, 0);
      const px = kc.getImageData(1, 1, 1, 1).data;
      // A big photo comes back at most 2000 px wide, as JPEG.
      const big = document.createElement('canvas'); big.width = 3000; big.height = 1500;
      const bc = big.getContext('2d');
      const noise = bc.createImageData(3000, 1500);
      for (let i = 0; i < noise.data.length; i += 4) { noise.data[i] = (i * 7919) % 251; noise.data[i + 1] = (i * 104729) % 241; noise.data[i + 2] = (i * 15485863) % 239; noise.data[i + 3] = 255; }
      bc.putImageData(noise, 0, 0);
      const shrunk = await window.RT.docxToHtml(window.RT.htmlToDocx(`<p><img src="${big.toDataURL('image/png')}"></p>`));
      const bsrc = /<img src="([^"]+)"/.exec(shrunk)[1];
      const bi = new Image(); bi.src = bsrc; await bi.decode();
      return { w: img.naturalWidth, h: img.naturalHeight, red: px[0], blue: px[2], bigW: bi.naturalWidth, bigType: bsrc.slice(0, 15), notes: window.RT.splitDoc(h).setup.importNotes };
    });
    expect([res.w, res.h]).toEqual([20, 20]);
    expect(res.blue).toBeGreaterThan(200);
    expect(res.red).toBeLessThan(50);
    expect(res.bigW).toBe(2000);
    expect(res.bigType).toBe('data:image/jpeg');
    expect(res.notes.join('\n')).not.toMatch(/crop/i);
  }, 30000);

  run('the sanitizer keeps list ids, level texts and long comments; drops bad level texts', async () => {
    const h = await page.evaluate(() => window.RT.sanitizeHtml(`<ol data-num="3" data-lt="decimal,lower-alpha|(%2)"><li>a</li></ol><h2 data-num="5" data-lt="decimal,decimal|%1.%2">T</h2><ol data-lt="decimal|&lt;b&gt;"><li>x</li></ol><p><span class="doc-comment" data-cid="c1" data-comment="${'x'.repeat(9000)}">t</span></p>`));
    expect(h).toContain('<ol data-num="3" data-lt="decimal,lower-alpha|(%2)">');
    expect(h).toContain('<h2 data-num="5" data-lt="decimal,decimal|%1.%2">');
    expect(h).not.toContain('data-lt="decimal|');
    expect(h).toContain(`data-comment="${'x'.repeat(9000)}"`);
  });
});

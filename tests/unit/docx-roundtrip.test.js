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
    expect(h).toContain('data-replies=');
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
});

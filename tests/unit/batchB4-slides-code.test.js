// Batch B4 (audit 4, slides and code health): F5 per-paragraph line spacing in .pptx, F6 zoomed pictures can be
// scrolled to every edge, F7 PDF text layer, C1 eslint ignores, C2 lazy modules really load on demand.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { deckToPptx, pptxToDeck, deckFromSlides } from '../../src/slides/deck.js';
import { lnSpcXml } from '../../src/slides/pptx.js';
import { readZip } from '../../src/utils/zip.js';
import { makeZip } from '../../src/utils/exporters.js';
import { zoomedImageSize, scrollForZoom } from '../../src/viewing/Markup.jsx';
import { renderTextLayer } from '../../src/viewing/PdfPages.jsx';
import eslintConfig from '../../eslint.config.js';

const root = join(import.meta.dirname, '..', '..');
const source = (p) => readFileSync(join(root, p), 'utf8');


/* A small hand-made .pptx: one master (with text styles), one or more layouts, slides, notes. */
const NSS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const rels = (list) => `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, t, target]) => `<Relationship Id="${id}" Type="${R + t}" Target="${target}"/>`).join('')}</Relationships>`;
const tree = (inner) => `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:spTree>`;
const ov = (p, t) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}"/>`;
const xf = (x, y, cx, cy, extra = '') => `<a:xfrm${extra}><a:off x="${x}" y="${y}"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm>`;
const sp = (id, { ph = '', x = 914400, y = 914400, cx = 3657600, cy = 914400, body = '<a:p><a:r><a:rPr lang="en-US"/><a:t>Text</a:t></a:r></a:p>', bodyPr = '<a:bodyPr/>', lst = '', style = '', txBox = false, spPr } = {}) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="Shape ${id}"/><p:cNvSpPr${txBox ? ' txBox="1"' : ''}/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${spPr ?? xf(x, y, cx, cy)}</p:spPr>${style}<p:txBody>${bodyPr}<a:lstStyle>${lst}</a:lstStyle>${body}</p:txBody></p:sp>`;
const MASTER_STYLES = '<p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:defRPr sz="4400"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle><a:lvl1pPr marL="228600" indent="-228600"><a:buChar char="•"/><a:defRPr sz="2800"/></a:lvl1pPr><a:lvl2pPr marL="685800" indent="-228600"><a:buChar char="–"/><a:defRPr sz="2400"/></a:lvl2pPr><a:lvl3pPr><a:buChar char="•"/><a:defRPr sz="2000"/></a:lvl3pPr></p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:otherStyle></p:txStyles>';
const CLRMAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

/**
 * slides: [{ xml (spTree inner), layout (index), notes (txBody inner), timing }]; layouts: [{ type, name, xml }].
 */
function makePptx({ slides, layouts = [{ type: 'obj', name: 'Title and Content', xml: '' }], master = '', cx = 12192000, cy = 6858000 }) {
  const parts = {};
  const types = [];
  parts['_rels/.rels'] = rels([['rId1', 'officeDocument', 'ppt/presentation.xml']]);
  parts['ppt/presentation.xml'] = `${H}<p:presentation ${NSS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rIdS${i + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  types.push(ov('ppt/presentation.xml', 'presentationml.presentation.main+xml'));
  parts['ppt/_rels/presentation.xml.rels'] = rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rIdT', 'theme', 'theme/theme1.xml'], ...slides.map((_, i) => [`rIdS${i + 1}`, 'slide', `slides/slide${i + 1}.xml`])]);
  parts['ppt/theme/theme1.xml'] = `${H}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="T"><a:themeElements><a:clrScheme name="C"><a:dk1><a:srgbClr val="1F2A44"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="222222"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="AA0000"/></a:accent1><a:accent2><a:srgbClr val="00AA00"/></a:accent2><a:accent3><a:srgbClr val="0000AA"/></a:accent3><a:accent4><a:srgbClr val="AAAA00"/></a:accent4><a:accent5><a:srgbClr val="00AAAA"/></a:accent5><a:accent6><a:srgbClr val="AA00AA"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme><a:fontScheme name="F"><a:majorFont><a:latin typeface="Georgia"/></a:majorFont><a:minorFont><a:latin typeface="Verdana"/></a:minorFont></a:fontScheme><a:fmtScheme name="x"/></a:themeElements></a:theme>`;
  types.push(ov('ppt/theme/theme1.xml', 'theme+xml'));
  parts['ppt/slideMasters/slideMaster1.xml'] = `${H}<p:sldMaster ${NSS}><p:cSld>${tree(master)}</p:cSld>${CLRMAP}<p:sldLayoutIdLst>${layouts.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="rIdL${i + 1}"/>`).join('')}</p:sldLayoutIdLst>${MASTER_STYLES}</p:sldMaster>`;
  types.push(ov('ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster+xml'));
  parts['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = rels([...layouts.map((_, i) => [`rIdL${i + 1}`, 'slideLayout', `../slideLayouts/slideLayout${i + 1}.xml`]), ['rIdT', 'theme', '../theme/theme1.xml']]);
  layouts.forEach((l, i) => {
    parts[`ppt/slideLayouts/slideLayout${i + 1}.xml`] = `${H}<p:sldLayout ${NSS} type="${l.type}" preserve="1"><p:cSld name="${l.name}">${tree(l.xml)}</p:cSld></p:sldLayout>`;
    parts[`ppt/slideLayouts/_rels/slideLayout${i + 1}.xml.rels`] = rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]);
    types.push(ov(`ppt/slideLayouts/slideLayout${i + 1}.xml`, 'presentationml.slideLayout+xml'));
  });
  slides.forEach((s, i) => {
    const n = i + 1;
    parts[`ppt/slides/slide${n}.xml`] = `${H}<p:sld ${NSS}><p:cSld>${tree(s.xml)}</p:cSld>${s.timing || ''}</p:sld>`;
    types.push(ov(`ppt/slides/slide${n}.xml`, 'presentationml.slide+xml'));
    const r = [['rId1', 'slideLayout', `../slideLayouts/slideLayout${(s.layout || 0) + 1}.xml`]];
    if (s.notes) {
      r.push(['rId2', 'notesSlide', `../notesSlides/notesSlide${n}.xml`]);
      parts[`ppt/notesSlides/notesSlide${n}.xml`] = `${H}<p:notes ${NSS}><p:cSld>${tree(`<p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${s.notes}</p:txBody></p:sp>`)}</p:cSld></p:notes>`;
      types.push(ov(`ppt/notesSlides/notesSlide${n}.xml`, 'presentationml.notesSlide+xml'));
    }
    parts[`ppt/slides/_rels/slide${n}.xml.rels`] = rels(r);
  });
  parts['[Content_Types].xml'] = `${H}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.join('')}</Types>`;
  return new Blob([makeZip(Object.entries(parts).map(([path, data]) => ({ path, data })))]);
}
const filesOf = async (blob) => { const out = await readZip(blob); return { list: out, txt: (p) => { const e = out.find((x) => x.path === p); return e ? new TextDecoder().decode(e.data) : null; } }; };

const box = (html, text = {}) => ({ id: 'tb', kind: 'text', x: 100, y: 100, w: 600, h: 300, rot: 0, html, text });
const deckWith = (shape) => { const d = deckFromSlides([{ title: 'T', body: '' }]); d.slides[0].shapes = [shape]; return d; };
const paraSpacing = (xml) => [...xml.matchAll(/<a:p>(.*?)<\/a:p>/g)].map((m) => /<a:lnSpc>(.*?)<\/a:lnSpc>/.exec(m[1])?.[1] || null);

describe('line spacing per paragraph in .pptx (F5)', () => {
  it('turns CSS line heights into <a:lnSpc>', () => {
    expect(lnSpcXml('2')).toBe('<a:lnSpc><a:spcPct val="200000"/></a:lnSpc>');
    expect(lnSpcXml('1.15')).toBe('<a:lnSpc><a:spcPct val="115000"/></a:lnSpc>');
    expect(lnSpcXml('150%')).toBe('<a:lnSpc><a:spcPct val="150000"/></a:lnSpc>');
    expect(lnSpcXml('18pt')).toBe('<a:lnSpc><a:spcPts val="1800"/></a:lnSpc>');
    expect(lnSpcXml('24px')).toBe('<a:lnSpc><a:spcPts val="1800"/></a:lnSpc>');
    expect(lnSpcXml('normal')).toBe('');
    expect(lnSpcXml('')).toBe('');
    expect(lnSpcXml(undefined)).toBe('');
  });

  it('exports spacing set on some paragraphs while typing, and the box’s spacing on the rest', async () => {
    const html = '<p>One</p><p style="line-height: 2">Two</p><ul><li style="line-height: 1.5">Three</li><li>Four</li></ul>';
    const { txt } = await filesOf(await deckToPptx(deckWith(box(html, { lh: '1.15' }))));
    expect(paraSpacing(txt('ppt/slides/slide1.xml'))).toEqual([
      '<a:spcPct val="115000"/>', '<a:spcPct val="200000"/>', '<a:spcPct val="150000"/>', '<a:spcPct val="115000"/>',
    ]);
  });

  it('exports only the paragraphs that have spacing when the box has none', async () => {
    const { txt } = await filesOf(await deckToPptx(deckWith(box('<p>One</p><p style="line-height: 2">Two</p>'))));
    expect(paraSpacing(txt('ppt/slides/slide1.xml'))).toEqual([null, '<a:spcPct val="200000"/>']);
  });

  const para = (text, lnSpc = '') => `<a:p><a:pPr>${lnSpc ? `<a:lnSpc>${lnSpc}</a:lnSpc>` : ''}</a:pPr><a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p>`;
  const open = (body) => pptxToDeck(makePptx({ slides: [{ xml: sp(2, { txBox: true, body }) }] }));

  it('imports each paragraph’s own spacing instead of giving every paragraph the first one’s', async () => {
    const deck = await open(para('A', '<a:spcPct val="100000"/>') + para('B', '<a:spcPct val="200000"/>') + para('C', '<a:spcPts val="2400"/>') + para('D'));
    const s = deck.slides[0].shapes[0];
    expect(s.text.lh).toBe(1); // the first paragraph's is the box's
    expect(s.html).toMatch(/<p>A<\/p>/);
    expect(s.html).toMatch(/<p style="line-height: 2">B<\/p>/);
    expect(s.html).toMatch(/<p style="line-height: 24pt">C<\/p>/);
    expect(s.html).toMatch(/<p style="line-height: 1">D<\/p>/); // no spacing of its own: single, not the box's
  });

  it('keeps the box spacing when every paragraph shares it, and the first paragraph without spacing sets none', async () => {
    const same = await open(para('A', '<a:spcPct val="150000"/>') + para('B', '<a:spcPct val="150000"/>'));
    expect(same.slides[0].shapes[0].text.lh).toBe(1.5);
    expect(same.slides[0].shapes[0].html).not.toMatch(/line-height/);
    const later = await open(para('A') + para('B', '<a:spcPct val="200000"/>'));
    expect(later.slides[0].shapes[0].text.lh ?? null).toBe(null);
    expect(later.slides[0].shapes[0].html).toMatch(/<p>A<\/p><p style="line-height: 2">B<\/p>/);
  });

  it('survives a round trip: open, save, open', async () => {
    const deck = await open(para('A', '<a:spcPct val="100000"/>') + para('B', '<a:spcPct val="250000"/>'));
    const { txt } = await filesOf(await deckToPptx(deck));
    expect(paraSpacing(txt('ppt/slides/slide1.xml'))).toEqual(['<a:spcPct val="100000"/>', '<a:spcPct val="250000"/>']);
  });
});

describe('zoomed pictures can be scrolled to every edge (F6)', () => {
  it('sizes the picture itself (fit, then zoom) so the scroll area grows', () => {
    const nat = { w: 4000, h: 2000 };
    const stage = { w: 1000, h: 800 };
    expect(zoomedImageSize(nat, stage, 1)).toEqual({ width: 1000, height: 500 });
    expect(zoomedImageSize(nat, stage, 2)).toEqual({ width: 2000, height: 1000 });
    expect(zoomedImageSize({ w: 200, h: 100 }, stage, 1)).toEqual({ width: 200, height: 100 }); // never enlarged to fit
    expect(zoomedImageSize(nat, stage, 0)).toEqual({ width: 1000, height: 500 });
  });
  it('keeps the middle of the view in place when zooming', () => {
    expect(scrollForZoom({ scrollLeft: 0, scrollTop: 0, clientWidth: 1000, clientHeight: 800 }, 1, 2)).toEqual({ left: 500, top: 400 });
    expect(scrollForZoom({ scrollLeft: 500, scrollTop: 400, clientWidth: 1000, clientHeight: 800 }, 2, 1)).toEqual({ left: 0, top: 0 });
  });
  it('uses no transform and centres with auto margins (overflow only to the right and bottom)', () => {
    const jsx = source('src/viewing/Markup.jsx');
    expect(jsx).not.toMatch(/markup-wrap" style=\{\{ transform/);
    expect(source('src/styles/viewing.css')).toMatch(/\.image-stage \.markup-wrap \{[^}]*margin: auto[^}]*transform: none/);
  });
});

describe('PDF pages have a text layer (F7)', () => {
  const fakePage = () => {
    const calls = {};
    return {
      calls,
      streamTextContent: (o) => { calls.stream = o; return 'STREAM'; },
      getViewport: ({ scale }) => ({ scale, width: 600, height: 800 }),
    };
  };
  it('lays the page’s words out with pdf.js TextLayer at scale 1 (zoom is a CSS variable)', () => {
    const made = [];
    class TextLayer { constructor(o) { made.push(o); } render() { return Promise.resolve(); } }
    const page = fakePage();
    let cleared = false;
    const container = { replaceChildren: () => { cleared = true; } };
    const layer = renderTextLayer({ TextLayer }, page, container);
    expect(layer).toBeInstanceOf(TextLayer);
    expect(cleared).toBe(true);
    expect(made[0].container).toBe(container);
    expect(made[0].viewport.scale).toBe(1);
    expect(made[0].textContentSource).toBe('STREAM');
  });
  it('does nothing without pdf.js TextLayer', () => {
    expect(renderTextLayer({}, fakePage(), { replaceChildren() {} })).toBe(null);
  });
  it('is drawn only for pages near the screen, and sized by --scale-factor', () => {
    const jsx = source('src/viewing/PdfPages.jsx');
    expect(jsx).toMatch(/if \(!visible \|\| !doc \|\| !box\) return undefined;/);
    expect(jsx).toMatch(/'--scale-factor': cssW \/ pageW/);
    expect(jsx).toMatch(/className="textLayer pdf-text-layer"/);
    const css = source('src/styles/viewing.css');
    expect(css).toMatch(/\.pdf-page \.textLayer :is\(span, br\) \{ color: transparent/);
    expect(css).toMatch(/\.annot-layer:not\(\.editing\) \{ pointer-events: none; \}/);
  });
});

describe('eslint ignores worktrees and generated files (C1)', () => {
  it('leaves out .claude, public/ocr and data', () => {
    const ignores = eslintConfig.filter((c) => c.ignores && Object.keys(c).length === 1).flatMap((c) => c.ignores);
    for (const p of ['.claude/**', 'public/ocr/**', 'data/**', 'dist/**']) expect(ignores).toContain(p);
  });
  it('`npm run lint` lints the whole repository, like `npx eslint .`', () => {
    expect(JSON.parse(source('package.json')).scripts.lint).toBe('eslint .');
  });
});

describe('modules meant to load on demand are not imported up front (C2)', () => {
  const staticImport = (file, mod) => new RegExp(`^import [^;]*from '[^']*${mod}';`, 'm').test(source(file));
  it('TemplatesView, OrganizeDialogs, CompareDialog and extract.js have no static importers in the first screen', () => {
    expect(staticImport('src/components/dialogs/FileDialogs.jsx', 'TemplatesView')).toBe(false);
    for (const f of ['src/components/dialogs/TeamDialogs.jsx', 'src/components/files/FileDetailsPanel.jsx', 'src/search/TextPanel.jsx', 'src/views/AdminView.jsx', 'src/views/SettingsView.jsx']) {
      expect(staticImport(f, 'OrganizeDialogs'), f).toBe(false);
    }
    expect(staticImport('src/components/files/Collaboration.jsx', 'CompareDialog')).toBe(false);
    expect(staticImport('src/App.jsx', 'search/Indexer')).toBe(false);
    expect(staticImport('src/search/TextPanel.jsx', 'Indexer')).toBe(false);
    expect(staticImport('src/components/files/FileBrowser.jsx', 'FileDetailsPanel')).toBe(false);
    expect(staticImport('src/signatures/signing.js', 'pdfWriter')).toBe(false);
  });
  it('the shared pieces still behave the same', async () => {
    const { blankFor } = await import('../../src/views/TemplatesView.jsx');
    expect(blankFor('Spreadsheets').kind).toBe('xlsx');
    const { comparable } = await import('../../src/viewing/comparable.js');
    expect(comparable({ ext: 'pdf' })).toBe(true);
    expect(comparable({ ext: 'zip' })).toBe(false);
    const { sameKey } = await import('../../src/search/indexKeys.js');
    expect(sameKey('1|2|3|b', '1|2|9|b')).toBe(true);
    const org = await import('../../src/components/dialogs/OrganizeDialogs.jsx');
    const labels = await import('../../src/components/dialogs/labels.jsx');
    expect(org.LabelChip).toBe(labels.LabelChip);
    expect(labels.colourName('#dc2626')).toBe('Red');
  });
  it('the search indexer mounts after the first paint and can never take the app down', () => {
    const app = source('src/App.jsx');
    expect(app).toMatch(/lazyNamed\(\(\) => import\('\.\/search\/Indexer'\)\)/);
    expect(app).toMatch(/<ErrorBoundary variant="silent">/);
  });
});

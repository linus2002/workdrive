import { describe, it, expect } from 'vitest';
import { deckToPptx, pptxToDeck, normalizeDeck, newSlide, applyLayout, fileLayouts, copySlide, freshShapes, FILE_LAYOUT } from '../../src/slides/deck.js';
import { checkPackage } from '../../src/slides/pptxCheck.js';
import { readZip } from '../../src/utils/zip.js';
import { makeZip } from '../../src/utils/exporters.js';
import { cleanText, groupChild, listHtml, shiftListLevels, placePartXml } from '../../src/slides/pptx.js';
import { tableStyleOf, tableFrameXml, TABLE_STYLE_IDS } from '../../src/slides/table.js';
import { diffDeck, applyDeckOps } from '../../src/slides/collab.js';
import { hfShapes, liveFields } from '../../src/slides/extras.js';
import { timingXml, readTiming, autoplaySpids } from '../../src/slides/anim.js';
import { parseXml } from '../../src/slides/xml.js';
import { retryDelays } from '../../src/slides/media.js';
import { resizeDeck } from '../../src/slides/convert.js';
import { SIZES } from '../../src/slides/deck.js';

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
const run = (t, rpr = '') => `<a:r><a:rPr lang="en-US"${rpr}/><a:t>${t}</a:t></a:r>`;
const para = (t, ppr = '', rpr = '') => `<a:p>${ppr ? `<a:pPr${ppr}/>` : ''}${run(t, rpr)}</a:p>`;

describe('1: zero-width characters', () => {
  it('cleanText removes zero-width spaces and byte order marks, not ordinary text', () => {
    expect(cleanText('a​b﻿c')).toBe('abc');
    expect(cleanText('200B')).toBe('200B');
    expect(cleanText('a b')).toBe('a b'); // a no-break space is real text
  });
  it('is not written into the saved file', async () => {
    const deck = normalizeDeck({ slides: [{ id: 'a', shapes: [{ id: 't', kind: 'text', x: 0, y: 0, w: 100, h: 50, html: '<p>Hi​ 200B</p>', text: {} }] }] });
    const { txt } = await filesOf(await deckToPptx(deck));
    expect(txt('ppt/slides/slide1.xml')).toContain('<a:t>Hi 200B</a:t>');
  });
});

describe('2: grouped charts and objects are kept', () => {
  it('a chart inside a group is kept as an object of that group and written back', async () => {
    const chart = '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="Chart 4"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="1000000" cy="1000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId9"/></a:graphicData></a:graphic></p:graphicFrame>';
    const grp = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="3" name="Group 2"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr>${xf(914400, 914400, 2000000, 1000000).replace('</a:xfrm>', '<a:chOff x="0" y="0"/><a:chExt cx="2000000" cy="1000000"/></a:xfrm>')}</p:grpSpPr>${sp(4, { x: 1000000, y: 0, cx: 1000000, cy: 1000000, txBox: true })}${chart}</p:grpSp>`;
    const deck = await pptxToDeck(makePptx({ slides: [{ xml: grp }] }));
    const shapes = deck.slides[0].shapes;
    const ext = shapes.find((s) => s.kind === 'ext');
    expect(ext).toBeTruthy();
    expect(ext.group).toBeTruthy();
    expect(ext.group).toBe(shapes.find((s) => s.kind === 'text').group);
    expect(deck.importNotes[0]).toMatch(/1 object/);
  });
});

describe('3: decks of other sizes (10 × 5.625 in)', () => {
  const small = () => makePptx({ cx: 9144000, cy: 5143500, slides: [{ xml: sp(2, { x: 457200, y: 457200, cx: 4572000, cy: 914400, txBox: true, body: para('Hello', '', ' sz="1800"') }) }],
    master: `<p:pic><p:nvPicPr><p:cNvPr id="9" name="Logo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill/><p:spPr>${xf(9144000 - 914400, 0, 914400, 914400)}</p:spPr></p:pic>` });
  it('opens with text, lines and boxes at the same size relative to the slide', async () => {
    const deck = await pptxToDeck(small());
    expect(deck.size).toBe('16:9');
    const t = deck.slides[0].shapes[0];
    expect(t.x).toBeCloseTo(64, 0); // 0.5 in of 10 in → of 13.33 in
    expect(t.w).toBeCloseTo(640, 0);
    // 18 pt on a 10 in slide is 24 pt on a 13.33 in one (same share of the slide)
    expect(t.html).toMatch(/font-size: ?24pt|^<p>Hello<\/p>$/);
    expect(t.text.size === 24 || /24pt/.test(t.html)).toBe(true);
    expect(deck.pkg.place.k).toBeCloseTo(4 / 3, 5);
  });
  it('saves with the master scaled to the slide size (logo still at the right edge)', async () => {
    const deck = await pptxToDeck(small());
    const { list, txt } = await filesOf(await deckToPptx(deck));
    expect(checkPackage(list)).toEqual([]);
    const m = txt('ppt/slideMasters/slideMaster1.xml');
    const off = /name="Logo"[\s\S]*?<a:off x="(\d+)"[\s\S]*?<a:ext cx="(\d+)"/.exec(m);
    expect(Number(off[1]) + Number(off[2])).toBeCloseTo(12192000, -3);
    expect(m).toContain('sz="5850"'); // 44 pt title style × 4/3, rounded to half points
  });
  it('placePartXml moves and scales positions, group child spaces and text sizes', () => {
    const x = placePartXml('<a:off x="100" y="200"/><a:ext cx="300" cy="400"/><a:chOff x="0" y="0"/><a:defRPr sz="1800"/><a:ln w="12700">', { k: 2, ox: 10, oy: 0 });
    expect(x).toContain(`<a:off x="${200 + 10 * 9525}" y="400"/>`);
    expect(x).toContain('<a:ext cx="600" cy="800"/>');
    expect(x).toContain(`<a:chOff x="${10 * 9525}" y="0"/>`);
    expect(x).toContain('sz="3600"');
    expect(x).toContain('w="25400"');
  });
});

describe('4 and 10: co-editing sends comments and animations item by item; deleting the only slide sticks', () => {
  const base = () => normalizeDeck({ slides: [{ id: 'a', shapes: [{ id: 's1', kind: 'text', x: 0, y: 0, w: 10, h: 10, html: '<p>x</p>', text: {} }], comments: [{ id: 'c1', author: 'A', text: 'one', at: 1 }], anims: [] }] });
  it('two people adding comments at once both keep theirs', () => {
    const a = base(); const b = base(); const server = base();
    const a2 = JSON.parse(JSON.stringify(a)); a2.slides[0].comments.push({ id: 'c2', author: 'A', text: 'from A', at: 2 });
    const b2 = JSON.parse(JSON.stringify(b)); b2.slides[0].comments.push({ id: 'c3', author: 'B', text: 'from B', at: 3 });
    const opsA = diffDeck(a, a2); const opsB = diffDeck(b, b2);
    expect(opsA.every((o) => o.t !== 'sf' || o.f !== 'comments')).toBe(true);
    applyDeckOps(server, opsA); applyDeckOps(server, opsB);
    expect(server.slides[0].comments.map((c) => c.id).sort()).toEqual(['c1', 'c2', 'c3']);
  });
  it('an animation edit and another person’s new animation both stay', () => {
    const a = base(); a.slides[0].anims = [{ id: 'n1', shapeId: 's1', cls: 'entr', effect: 'fade', start: 'click', delay: 0, dur: 0.5 }];
    const server = JSON.parse(JSON.stringify(a));
    const a2 = JSON.parse(JSON.stringify(a)); a2.slides[0].anims[0].dur = 2;
    const b2 = JSON.parse(JSON.stringify(a)); b2.slides[0].anims.push({ id: 'n2', shapeId: 's1', cls: 'exit', effect: 'fade', start: 'click', delay: 0, dur: 0.5 });
    applyDeckOps(server, diffDeck(a, a2)); applyDeckOps(server, diffDeck(a, b2));
    expect(server.slides[0].anims.map((x) => [x.id, x.dur])).toEqual([['n1', 2], ['n2', 0.5]]);
  });
  it('replacing the only slide adds the new one before deleting the old', () => {
    const a = base();
    const b = JSON.parse(JSON.stringify(a)); b.slides = [{ ...newSlide(b, 'blank'), id: 'z' }];
    const ops = diffDeck(a, b);
    const iAdd = ops.findIndex((o) => o.t === 'addSlide'); const iDel = ops.findIndex((o) => o.t === 'delSlide');
    expect(iAdd).toBeGreaterThanOrEqual(0);
    expect(iAdd).toBeLessThan(iDel);
    const server = base(); applyDeckOps(server, ops);
    expect(server.slides.map((s) => s.id)).toEqual(['z']);
  });
});

describe('5, 18, 25, 26: text from the template', () => {
  const body = [para('Level one', ''), para('Level two', ' lvl="1"'), para('Level three', ' lvl="2"')].join('');
  const layoutPh = sp(3, { ph: '<p:ph type="body" idx="1"/>', x: 838200, y: 1825625, cx: 10515600, cy: 4351338, lst: '<a:lvl1pPr><a:defRPr><a:solidFill><a:srgbClr val="335577"/></a:solidFill></a:defRPr></a:lvl1pPr>', body: '<a:p><a:endParaRPr/></a:p>' });
  const open = () => pptxToDeck(makePptx({ layouts: [{ type: 'obj', name: 'Content', xml: layoutPh }], slides: [{ xml: sp(2, { ph: '<p:ph idx="1"/>', spPr: '', body }) }] }));
  it('keeps sub-bullets as nested lists, with each level’s size from the master', async () => {
    const deck = await open();
    const s = deck.slides[0].shapes[0];
    expect(s.html).toMatch(/<ul>[\s\S]*<li[^>]*>Level one[\s\S]*<ul>[\s\S]*<li[^>]*>[\s\S]*Level two[\s\S]*<ul>[\s\S]*Level three/);
    expect(s.text.size).toBe(28);
    expect(s.html).toMatch(/24pt[\s\S]*Level two/);
    expect(s.html).toMatch(/20pt[\s\S]*Level three/);
  });
  it('takes the layout placeholder’s text colour (26)', async () => {
    const deck = await open();
    expect(deck.slides[0].shapes[0].text.color).toBe('#335577');
  });
  it('reads the shape style’s text colour (25)', async () => {
    const style = '<p:style><a:lnRef idx="2"><a:schemeClr val="accent1"/></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>';
    const shape = sp(4, { style, spPr: `${xf(0, 0, 914400, 914400)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="000000"/></a:solidFill>` });
    const deck = await pptxToDeck(makePptx({ slides: [{ xml: shape }] }));
    expect(deck.slides[0].shapes[0].text.color).toBe('#FFFFFF');
  });
  it('keeps no-wrap, insets, line and paragraph spacing, dashes and highlights (18)', async () => {
    const bodyPr = '<a:bodyPr wrap="none" lIns="182880" tIns="0" rIns="182880" bIns="0"><a:normAutofit/></a:bodyPr>';
    const b = `<a:p><a:pPr><a:lnSpc><a:spcPct val="150000"/></a:lnSpc><a:spcBef><a:spcPts val="1200"/></a:spcBef></a:pPr><a:r><a:rPr lang="en-US"><a:highlight><a:srgbClr val="FFFF00"/></a:highlight></a:rPr><a:t>Marked</a:t></a:r></a:p>`;
    const spPr = `${xf(0, 0, 3657600, 914400)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:ln w="25400"><a:solidFill><a:srgbClr val="FF0000"/></a:solidFill><a:prstDash val="dash"/></a:ln>`;
    const deck = await pptxToDeck(makePptx({ slides: [{ xml: sp(2, { txBox: true, bodyPr, body: b, spPr }) }] }));
    const s = deck.slides[0].shapes[0];
    expect(s.text.wrap).toBe(false);
    expect(s.text.padX).toBeCloseTo(19.2, 1);
    expect(s.text.padY).toBe(0);
    expect(s.text.fit).toBe('shrink');
    expect(s.text.lh).toBeCloseTo(1.5, 2);
    expect(s.html).toMatch(/margin-top: ?12pt/);
    expect(s.html).toMatch(/background-color: ?#FFFF00/i);
    expect(s.line.dash).toBe('dash');
    // and they are written back
    const { txt } = await filesOf(await deckToPptx(deck));
    const x = txt('ppt/slides/slide1.xml');
    expect(x).toContain('wrap="none" lIns="182880" tIns="0"');
    expect(x).toContain('<a:normAutofit/>');
    expect(x).toContain('<a:spcPct val="150000"/>');
    expect(x).toContain('<a:spcBef><a:spcPts val="1200"/></a:spcBef>');
    expect(x).toContain('<a:prstDash val="dash"/>');
  });
  it('writes nested list levels back without a DOM', async () => {
    const deck = await open();
    const { txt } = await filesOf(await deckToPptx(deck));
    const x = txt('ppt/slides/slide1.xml');
    expect(x).toMatch(/lvl="1"[^>]*>[\s\S]*?Level two/);
    expect(x).toMatch(/lvl="2"[^>]*>[\s\S]*?Level three/);
  });
});

describe('6: the template’s layouts', () => {
  const two = [
    { type: 'title', name: 'Cover', xml: sp(2, { ph: '<p:ph type="ctrTitle"/>', x: 914400, y: 2000000, cx: 10363200, cy: 1470025, body: '<a:p><a:endParaRPr/></a:p>' }) },
    { type: 'obj', name: 'Company Content', xml: sp(2, { ph: '<p:ph type="title"/>', x: 500000, y: 300000, cx: 11000000, cy: 1000000, body: '<a:p><a:endParaRPr/></a:p>' }) + sp(3, { ph: '<p:ph idx="1"/>', x: 500000, y: 1500000, cx: 11000000, cy: 4500000, body: '<a:p><a:endParaRPr/></a:p>' }) + sp(4, { ph: '<p:ph type="sldNum" sz="quarter" idx="12"/>', x: 11000000, y: 6300000, cx: 900000, cy: 365125, body: '<a:p><a:endParaRPr/></a:p>' }) },
  ];
  it('lists every layout of the master and makes new slides from them', async () => {
    const deck = await pptxToDeck(makePptx({ layouts: two, slides: [{ xml: '', layout: 0 }] }));
    const list = fileLayouts(deck);
    expect(list.map((l) => l.name)).toEqual(['Cover', 'Company Content']);
    expect(list[1].type).toBe('content');
    const s = newSlide(deck, list[1].key);
    expect(s.srcLayout).toBe('ppt/slideLayouts/slideLayout2.xml');
    expect(s.shapes.map((x) => x.ph)).toEqual(['title', 'body']);
    expect(s.shapes[0].x).toBeCloseTo(500000 / 9525, 0);
    expect(deck.custom).toMatchObject({ heading: 'Georgia', body: 'Verdana', accent: '#AA0000' });
    // saved: the new slide uses the template's layout
    deck.slides.push(s);
    const { list: out, txt } = await filesOf(await deckToPptx(deck));
    expect(checkPackage(out)).toEqual([]);
    expect(txt('ppt/slides/_rels/slide2.xml.rels')).toContain('slideLayout2.xml');
  });
  it('changing layout keeps the placeholders’ ids, animations and comment anchors (11)', async () => {
    const deck = await pptxToDeck(makePptx({ layouts: two, slides: [{ xml: '', layout: 0 }] }));
    const s = newSlide(deck, 'content', ['<p>T</p>', '<p>B</p>']);
    const ids = s.shapes.map((x) => x.id);
    s.anims = [{ id: 'a1', shapeId: ids[1], cls: 'entr', effect: 'fade', start: 'click' }];
    s.comments = [{ id: 'c', shapeId: ids[0], text: 'x' }];
    const out = applyLayout(s, `${FILE_LAYOUT}ppt/slideLayouts/slideLayout2.xml`, deck);
    expect(out.shapes.slice(0, 2).map((x) => x.id)).toEqual(ids);
    expect(out.anims[0].shapeId).toBe(ids[1]);
    expect(out.srcLayout).toBe('ppt/slideLayouts/slideLayout2.xml');
    expect(applyLayout(out, 'blank', deck).srcLayout).toBeUndefined();
  });
});

describe('7: table styles', () => {
  it('maps style ids and keeps the original id', () => {
    expect(tableStyleOf(TABLE_STYLE_IDS.medium2)).toBe('medium2');
    expect(tableStyleOf('{00000000-0000-0000-0000-000000000000}')).toBe('medium2');
    expect(tableStyleOf('')).toBe('plain');
  });
  it('a table keeps its style and header / banding options through open and save', async () => {
    const id = TABLE_STYLE_IDS.light1;
    const cell = (t) => `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${para(t)}</a:txBody><a:tcPr/></a:tc>`;
    const tbl = `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Table 3"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="0" y="0"/><a:ext cx="3000000" cy="740000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1" lastCol="1"><a:tableStyleId>${id}</a:tableStyleId></a:tblPr><a:tblGrid><a:gridCol w="1500000"/><a:gridCol w="1500000"/></a:tblGrid><a:tr h="370000">${cell('A')}${cell('B')}</a:tr><a:tr h="370000">${cell('1')}${cell('2')}</a:tr></a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
    const deck = await pptxToDeck(makePptx({ slides: [{ xml: tbl }] }));
    const t = deck.slides[0].shapes[0];
    expect(t.html).toMatch(/class="pp-tbl ts-light1 tb-hdr tb-band tb-last"/);
    expect(t.tblStyle).toBe(id);
    // saved (the table is read from the page in a browser; here a minimal stand-in)
    const cellEl = (txt) => ({ tagName: 'TD', rowSpan: 1, colSpan: 1, style: { width: '', getPropertyValue: () => '' }, childNodes: [{ nodeType: 3, nodeValue: txt }] });
    const table = { getAttribute: () => 'pp-tbl ts-light1 tb-hdr tb-band tb-last', rows: [{ cells: [cellEl('A'), cellEl('B')] }, { cells: [cellEl('1'), cellEl('2')] }] };
    const x = tableFrameXml(table, t, { accent: '#156082', text: '#000000', bg: '#FFFFFF' }, { sid: 4, name: 'Table 3', E: (v) => Math.round(v * 9525), sizePt: 18 });
    expect(x).toContain(`<a:tableStyleId>${id}</a:tableStyleId>`);
    expect(x).toMatch(/<a:tblPr firstRow="1" bandRow="1" lastCol="1">/);
    // another style chosen here: that style's own id
    expect(tableFrameXml({ ...table, getAttribute: () => 'pp-tbl ts-medium2' }, t, { accent: '#156082', text: '#000000', bg: '#FFFFFF' }, { sid: 4, name: 'T', E: (v) => v, sizePt: 18 })).toContain(TABLE_STYLE_IDS.medium2);
  });
});

describe('9: footers, slide numbers and dates', () => {
  const ftr = sp(10, { ph: '<p:ph type="ftr" sz="quarter" idx="11"/>', body: para('Company confidential') }) + sp(11, { ph: '<p:ph type="sldNum" sz="quarter" idx="12"/>', body: '<a:p><a:fld id="{1}" type="slidenum"><a:rPr lang="en-US"/><a:t>1</a:t></a:fld></a:p>' });
  it('become the Header & Footer settings and stay fields when saved', async () => {
    const deck = await pptxToDeck(makePptx({ slides: [{ xml: ftr }, { xml: ftr }] }));
    expect(deck.hf).toMatchObject({ footer: 'Company confidential', number: true, date: false, skipTitle: false });
    expect(deck.slides[0].shapes).toEqual([]);
    const hf = hfShapes(deck, deck.slides[1], 1, { w: 1280, h: 720 });
    expect(hf.map((s) => s.html)).toEqual(['<p>Company confidential</p>', '<p><span class="pp-fld-sn">2</span></p>']);
    const { txt } = await filesOf(await deckToPptx(deck));
    const x = txt('ppt/slides/slide2.xml');
    expect(x).toContain('<p:ph type="sldNum" sz="quarter" idx="12"/>');
    expect(x).toMatch(/<a:fld id="\{[0-9A-F-]+\}" type="slidenum">[\s\S]*?<a:t>2<\/a:t><\/a:fld>/);
    expect(x).toContain('<p:ph type="ftr" sz="quarter" idx="11"/>');
  });
  it('a slide number typed into a text box stays a field', async () => {
    const box = sp(2, { txBox: true, body: `<a:p>${run('Page ')}<a:fld id="{2}" type="slidenum"><a:rPr lang="en-US"/><a:t>1</a:t></a:fld></a:p>` });
    const deck = await pptxToDeck(makePptx({ slides: [{ xml: box }] }));
    const s = deck.slides[0].shapes[0];
    expect(s.html).toContain('<span class="pp-fld-sn">1</span>');
    expect(liveFields(s.html, 7, '')).toContain('<span class="pp-fld-sn">7</span>');
    const { txt } = await filesOf(await deckToPptx(deck));
    expect(txt('ppt/slides/slide1.xml')).toMatch(/type="slidenum"/);
  });
});

describe('12 and 20: groups', () => {
  it('an animation on a group plays on its members', async () => {
    const grp = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="3" name="Group 2"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${sp(4, { txBox: true })}${sp(5, { txBox: true, x: 2000000 })}</p:grpSp>`;
    const timing = '<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="5" presetID="10" presetClass="entr" presetSubtype="0" fill="hold" nodeType="clickEffect"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:animEffect transition="in" filter="fade"><p:cBhvr><p:cTn id="6" dur="500"/><p:tgtEl><p:spTgt spid="3"/></p:tgtEl></p:cBhvr></p:animEffect></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>';
    const deck = await pptxToDeck(makePptx({ slides: [{ xml: grp, timing }] }));
    const sl = deck.slides[0];
    expect(sl.anims.length).toBe(2);
    expect(sl.anims.map((a) => a.shapeId)).toEqual(sl.shapes.map((s) => s.id));
    expect(sl.anims[0].start).toBe('click');
    expect(sl.anims[1].start).toBe('with');
  });
  it('a rotated or flipped group turns and mirrors its members (20)', () => {
    const g = { x: 0, y: 0, cx: 200, cy: 100, rot: 180, flipH: false, flipV: false };
    const child = { x: 0, y: 0, cx: 50, cy: 50, rot: 0 };
    const out = groupChild(child, g, 1, 1, 0, 0);
    expect(out.x).toBe(150); expect(out.y).toBe(50); expect(out.rot).toBe(180);
    const flipped = groupChild(child, { ...g, rot: 0, flipH: true }, 1, 1, 0, 0);
    expect(flipped.x).toBe(150); expect(flipped.flipH).toBe(true);
  });
});

describe('13 and 22: copies of groups and slides', () => {
  it('a copied group becomes its own group', () => {
    const shapes = [{ id: 'a', group: 'g1' }, { id: 'b', group: 'g1' }, { id: 'c' }];
    const { copies, ids } = freshShapes(shapes);
    expect(copies[0].group).toBe(copies[1].group);
    expect(copies[0].group).not.toBe('g1');
    expect(copies[2].group).toBeUndefined();
    expect(Object.keys(ids)).toEqual(['a', 'b', 'c']);
  });
  it('a copied slide gets new ids; animations and triggers follow; no comments', () => {
    const sl = { id: 's', shapes: [{ id: 'a', group: 'g' }, { id: 'b', group: 'g' }], anims: [{ id: 'x', shapeId: 'a', trigger: 'b' }], comments: [{ id: 'c' }] };
    const c = copySlide(sl);
    expect(c.id).not.toBe('s');
    expect(c.anims[0].shapeId).toBe(c.shapes[0].id);
    expect(c.anims[0].trigger).toBe(c.shapes[1].id);
    expect(c.shapes[0].group).not.toBe('g');
    expect(c.comments).toEqual([]);
  });
});

describe('14: videos that start automatically', () => {
  it('are written as a media call before the first click and read back', () => {
    const x = timingXml({ shapes: [], anims: [] }, { spidOf: () => null, size: { w: 1280, h: 720 }, media: [{ spid: 7, kind: 'video', autoplay: true }] });
    expect(x).toContain('presetClass="mediacall"');
    expect(x).toContain('cmd="playFrom(0.0)"');
    expect(x).toContain('<p:spTgt spid="7"/>');
    expect(readTiming(parseXml(x).documentElement, () => 'v', { w: 1280, h: 720 })).toEqual([]);
  });
});

describe('15: media downloads retry', () => {
  it('waits longer between tries', () => {
    expect(retryDelays.length).toBeGreaterThanOrEqual(4);
    expect(retryDelays.every((d, i) => i === 0 || d > retryDelays[i - 1])).toBe(true);
  });
});

describe('19: speaker notes keep formatting', () => {
  it('opens bold text and bullets and saves them back while unchanged', async () => {
    const notes = `<a:p>${run('Say this', ' b="1"')}</a:p><a:p><a:pPr marL="171450" indent="-171450"><a:buChar char="•"/></a:pPr>${run('point')}</a:p>`;
    const deck = await pptxToDeck(makePptx({ slides: [{ xml: '', notes }] }));
    const sl = deck.slides[0];
    expect(sl.notes).toBe('Say this\npoint');
    expect(sl.notesHtml).toMatch(/<b>Say this<\/b>|font-weight: ?bold[^>]*>Say this/);
    expect(sl.notesHtml).toMatch(/<ul>[\s\S]*point/);
    const { txt } = await filesOf(await deckToPptx(deck));
    expect(txt('ppt/notesSlides/notesSlide1.xml')).toMatch(/<a:buChar char="•"\/>[\s\S]*point/);
    // edited as plain text: the plain text is written
    sl.notes = 'Something else';
    const again = await filesOf(await deckToPptx(deck));
    expect(again.txt('ppt/notesSlides/notesSlide1.xml')).toContain('Something else');
    expect(again.txt('ppt/notesSlides/notesSlide1.xml')).not.toContain('point');
  });
});

describe('23: Increase / Decrease List Level on a whole box', () => {
  it('moves every list item a level and leaves paragraphs', () => {
    expect(shiftListLevels('<p>T</p><ul><li>a</li><li>b</li></ul>', 1)).toBe('<p>T</p><ul><li style="list-style-type: none"><ul><li>a</li><li>b</li></ul></li></ul>');
    expect(shiftListLevels('<p>T</p><ul><li style="list-style-type: none"><ul><li>a</li><li>b</li></ul></li></ul>', -1)).toBe('<p>T</p><ul><li>a</li><li>b</li></ul>');
    expect(shiftListLevels('<ul><li>a<ul><li>b</li></ul></li></ul>', -1)).toBe('<ul><li>a</li><li>b</li></ul>');
    expect(shiftListLevels('<p>plain</p>', 1)).toBeNull();
  });
  it('listHtml nests items by level', () => {
    expect(listHtml([{ tag: 'ul', lvl: 0, html: 'a' }, { tag: 'ul', lvl: 1, html: 'b' }, { tag: 'ul', lvl: 0, html: 'c' }])).toBe('<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
  });
});

describe('24: chart and SmartArt previews are not sent to others', () => {
  it('add ops leave out the local picture', () => {
    const a = normalizeDeck({ slides: [{ id: 'a', shapes: [] }] });
    const b = JSON.parse(JSON.stringify(a));
    b.slides[0].shapes.push({ id: 'ch', kind: 'chart', x: 0, y: 0, w: 10, h: 10, png: 'data:image/png;base64,AAAA', pngSig: 'x' });
    const ops = diffDeck(a, b);
    expect(JSON.stringify(ops)).not.toContain('data:image/png');
    expect(JSON.stringify(ops)).toContain('"ch"');
  });
});

describe('17: Slide Size moves the template too', () => {
  it('scales the opened file’s layout objects, placeholder and footer boxes, and records the move', async () => {
    const lay = [{ type: 'obj', name: 'Content', xml: sp(3, { ph: '<p:ph idx="1"/>', x: 0, y: 0, cx: 12192000, cy: 6858000, body: '<a:p><a:endParaRPr/></a:p>' }) + sp(4, { ph: '<p:ph type="ftr" sz="quarter" idx="11"/>', x: 0, y: 6400000, cx: 6096000, cy: 400000 }) }];
    const deck = await pptxToDeck(makePptx({ layouts: lay, slides: [{ xml: sp(2, { txBox: true, x: 0, y: 0, cx: 12192000, cy: 914400 }) }] }));
    const L = deck.layers['ppt/slideLayouts/slideLayout1.xml'];
    expect(L.phs[0].w).toBeCloseTo(1280, 0);
    resizeDeck(deck, SIZES['16:9'], SIZES['4:3'], 'fit');
    deck.size = '4:3';
    expect(L.phs[0].w).toBeCloseTo(SIZES['4:3'].w, 0);
    expect(L.hf.ftr.w).toBeCloseTo(SIZES['4:3'].w / 2, 0);
    const k = SIZES['4:3'].w / 1280;
    expect(deck.pkg.place.k).toBeCloseTo(k, 5);
    expect(deck.pkg.place.oy).toBeCloseTo((SIZES['4:3'].h - 720 * k) / 2, 3);
    const { list, txt } = await filesOf(await deckToPptx(deck));
    expect(checkPackage(list)).toEqual([]);
    const off = /<a:off x="(\d+)" y="(\d+)"\/><a:ext cx="(\d+)"/.exec(txt('ppt/slideLayouts/slideLayout1.xml'));
    expect(Number(off[3])).toBeCloseTo(SIZES['4:3'].w * 9525, -3);
    expect(Number(off[2])).toBeCloseTo(deck.pkg.place.oy * 9525, -3);
  });
});

describe('14: Start Automatically is read from the file', () => {
  it('a media call before the first click marks the video', () => {
    const x = timingXml({ shapes: [], anims: [] }, { spidOf: () => null, size: { w: 1280, h: 720 }, media: [{ spid: 2, kind: 'video', autoplay: true }] });
    expect(autoplaySpids(parseXml(x).documentElement)).toEqual(['2']);
    const click = x.replace('nodeType="afterEffect"', 'nodeType="clickEffect"');
    expect(autoplaySpids(parseXml(click).documentElement)).toEqual([]);
  });
});

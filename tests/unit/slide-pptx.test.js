import { describe, it, expect } from 'vitest';
import { deckToPptx, pptxToDeck, deckFromSlides, newSlide, normalizeDeck } from '../../src/slides/deck.js';
import { checkPackage, xmlError } from '../../src/slides/pptxCheck.js';
import { readZip } from '../../src/utils/zip.js';
import { makeZip } from '../../src/utils/exporters.js';
import { mediaBytes } from '../../src/slides/media.js';
import { chartXml } from '../../src/slides/pptx.js';
import { parseXml, outerXml } from '../../src/slides/xml.js';

// .pptx files are written and read here in plain Node (no DOM): text runs are checked in the browser (tests/e2e),
// everything else — package structure, notes, comments, sections, media, groups, links, charts, transitions,
// animations and carrying an original file's parts through — is checked here.

const b64 = (bytes) => Buffer.from(bytes).toString('base64');
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const VIDEO = `data:video/mp4;base64,${b64(Uint8Array.from({ length: 64 }, (_, i) => (i * 7) & 255))}`;
const AUDIO = `data:audio/mpeg;base64,${b64(Uint8Array.from({ length: 48 }, (_, i) => (i * 3) & 255))}`;
const files = async (blob) => new Map((await readZip(blob)).map((e) => [e.path, new TextDecoder().decode(e.data)]));
const box = (id, extra = {}) => ({ id, kind: 'shape', geom: 'rect', x: 100, y: 100, w: 200, h: 100, rot: 0, html: '<p>Box</p>', text: {}, ...extra });

function richDeck() {
  const deck = deckFromSlides([{ title: 'Kickoff', body: 'Hello' }, { title: 'Agenda', body: '• One\n• Two' }, { title: 'Media', body: '' }, { title: 'End', body: '' }]);
  const [s1, s2, s3, s4] = deck.slides;
  s1.notes = 'Speak slowly\nSecond line';
  s1.comments = [{ id: 'c1', author: 'Ann Lee', at: Date.UTC(2026, 0, 2), text: 'Check this', replies: [{ author: 'Bo', at: Date.UTC(2026, 0, 3), text: 'Done' }], resolved: true }];
  s2.comments = [{ id: 'c2', author: 'Bo', at: Date.UTC(2026, 0, 4), text: 'Typo?', replies: [] }];
  s1.shapes.push(box('g1', { group: 'G' }), box('g2', { group: 'G', x: 320 }), box('lnk', { x: 600, link: { url: 'https://example.com/a?b=1&c=2' } }), box('jmp', { y: 300, link: { slide: s4.id } }), box('nxt', { y: 420, link: { action: 'next' } }));
  s1.shapes.push(box('bad', { y: 500, link: { url: 'javascript:alert(1)' } }));
  s2.shapes.push({ id: 'zm', kind: 'zoom', slideId: s4.id, x: 700, y: 300, w: 320, h: 180, rot: 0 });
  s2.shapes.push({ id: 'ch', kind: 'chart', chart: { kind: 'column', title: 'Sales' }, data: 'Category, North, South\nQ1, 4, 2\nQ2, 5, 3', x: 100, y: 200, w: 500, h: 300, rot: 0 });
  s3.shapes.push({ id: 'vid', kind: 'media', media: 'video', src: VIDEO, title: 'clip.mp4', alt: 'A clip', x: 200, y: 150, w: 640, h: 360, rot: 0 });
  s3.shapes.push({ id: 'aud', kind: 'media', media: 'audio', src: AUDIO, title: 'song.mp3', x: 900, y: 150, w: 96, h: 96, rot: 0 });
  s3.shapes.push({ id: 'pic', kind: 'image', src: PNG, alt: 'Dot', x: 20, y: 20, w: 50, h: 50, rot: 0 });
  s3.narration = `data:audio/webm;base64,${b64(Uint8Array.from([1, 2, 3, 4]))}`;
  s1.transition = { type: 'morph', dur: 2 };
  s2.transition = { type: 'flip', dir: 'left', dur: 1.25, sound: 'chime' };
  s3.transition = { type: 'cube', dir: 'right', dur: 0.8, after: 4 };
  s4.transition = { type: 'push', dir: 'top', dur: 0.45 };
  s4.hidden = true;
  s4.hideGraphics = true;
  s1.anims = [
    { id: 'a1', shapeId: 'g1', cls: 'entr', effect: 'float', dir: 'down', start: 'click', dur: 1, delay: 0 },
    { id: 'a2', shapeId: 'g2', cls: 'entr', effect: 'split', dir: 'hout', start: 'after', dur: 0.5, delay: 0 },
    { id: 'a3', shapeId: 'lnk', cls: 'emph', effect: 'pulse', start: 'click', dur: 0.5, delay: 0, trigger: 'jmp' },
    { id: 'a4', shapeId: 'nxt', cls: 'exit', effect: 'float', dir: 'up', start: 'click', dur: 1, delay: 0 },
  ];
  deck.sections = [{ id: 'sa', name: 'Intro', first: s1.id }, { id: 'sb', name: 'Details', first: s3.id }];
  deck.customShows = [{ id: 'cs1', name: 'Short', slides: [s1.id, s3.id] }];
  deck.show = { loop: true, anims: true, timings: false, pen: '#00AA00', narr: true, kiosk: false };
  deck.theme = 'facet';
  deck.master = { shapes: [{ id: 'logo', kind: 'shape', geom: 'ellipse', x: 1200, y: 20, w: 40, h: 40, rot: 0, html: '', fill: '#FF0000', name: 'Logo' }] };
  return deck;
}

describe('.pptx package structure (H24)', () => {
  it('writes a valid package for a deck with notes, comments, sections, media and groups', async () => {
    const blob = await deckToPptx(richDeck());
    const entries = await readZip(blob);
    expect(checkPackage(entries)).toEqual([]);
    const f = new Map(entries.map((e) => [e.path, e]));
    for (const p of ['ppt/notesSlides/notesSlide1.xml', 'ppt/notesMasters/notesMaster1.xml', 'ppt/comments/comment1.xml', 'ppt/comments/comment2.xml', 'ppt/commentAuthors.xml', 'ppt/presProps.xml']) expect(f.has(p)).toBe(true);
    const types = new TextDecoder().decode(f.get('[Content_Types].xml').data);
    expect(types).toContain('Extension="mp4" ContentType="video/mp4"');
    expect(types).toContain('/ppt/charts/wdchart1.xml');
  });
  it('the checker finds broken packages', async () => {
    expect(xmlError('<a><b></a>')).toMatch(/closes/);
    expect(xmlError('<p:x/>')).toMatch(/undeclared prefix/);
    expect(xmlError('<a x="1" x="2"/>')).toMatch(/duplicate attribute/);
    const entries = await readZip(await deckToPptx(deckFromSlides([{ title: 'A', body: 'B' }])));
    const broken = entries.filter((e) => e.path !== 'ppt/theme/theme1.xml').map((e) => (e.path === 'ppt/slides/slide1.xml' ? { ...e, data: new TextDecoder().decode(e.data).replace('<p:cSld>', '<p:cSld><p:spTree/>').replace(/<p:cNvPr id="3"/, '<p:cNvPr id="2"') } : e));
    const problems = checkPackage(broken).join('\n');
    expect(problems).toMatch(/theme1\.xml/);
    expect(problems).toMatch(/shape id 2 is used twice/);
  });
  it('slide ids start at 256; master and layout ids are unique and large', async () => {
    const f = await files(await deckToPptx(richDeck()));
    expect(f.get('ppt/presentation.xml')).toContain('<p:sldId id="256"');
    expect(f.get('ppt/slideMasters/slideMaster1.xml')).toMatch(/<p:sldLayoutId id="2147483649"/);
  });
});

describe('.pptx round trip (H9, H10, M15, M16, M17, M18)', () => {
  it('keeps notes, comments with replies, sections, custom shows and show settings', async () => {
    const back = await pptxToDeck(await deckToPptx(richDeck()));
    expect(back.slides[0].notes).toBe('Speak slowly\nSecond line');
    expect(back.slides[0].comments).toHaveLength(1);
    expect(back.slides[0].comments[0]).toMatchObject({ author: 'Ann Lee', text: 'Check this', resolved: true, replies: [{ author: 'Bo', text: 'Done' }] });
    expect(back.slides[0].comments[0].at).toBe(Date.UTC(2026, 0, 2));
    expect(back.slides[1].comments[0]).toMatchObject({ author: 'Bo', text: 'Typo?' });
    expect(back.sections.map((s) => [s.name, back.slides.findIndex((x) => x.id === s.first)])).toEqual([['Intro', 0], ['Details', 2]]);
    expect(back.customShows[0].name).toBe('Short');
    expect(back.customShows[0].slides).toEqual([back.slides[0].id, back.slides[2].id]);
    expect(back.show).toMatchObject({ loop: true, timings: false, pen: '#00AA00' });
    expect(back.slides[3].hidden).toBe(true);
    expect(back.slides[3].hideGraphics).toBe(true);
  });
  it('keeps video, audio, pictures and narration as separate media', async () => {
    const back = await pptxToDeck(await deckToPptx(richDeck()));
    const s3 = back.slides[2];
    const vid = s3.shapes.find((s) => s.kind === 'media' && s.media === 'video');
    const aud = s3.shapes.find((s) => s.kind === 'media' && s.media === 'audio');
    expect(vid).toBeTruthy();
    expect(aud).toBeTruthy();
    expect(vid.src).toMatch(/^wdmedia:/);
    expect([...(await mediaBytes(vid.src)).data]).toEqual([...(await mediaBytes(VIDEO)).data]);
    expect([...(await mediaBytes(aud.src)).data]).toEqual([...(await mediaBytes(AUDIO)).data]);
    expect(s3.narration).toMatch(/^wdmedia:/);
    expect([...(await mediaBytes(s3.narration)).data]).toEqual([1, 2, 3, 4]);
    expect(s3.shapes.find((s) => s.kind === 'image')?.src).toMatch(/^wdmedia:/);
    const f = await files(await deckToPptx(richDeck()));
    expect(f.get('ppt/slides/slide3.xml')).toContain('<p14:media');
    expect(f.get('ppt/slides/slide3.xml')).toContain('<p:video><p:cMediaNode');
    expect(f.get('ppt/slides/slide3.xml')).toContain('<p:audio isNarration="1">');
  });
  it('keeps groups, links (web, slide, action) and blocks unsafe links', async () => {
    const out = await deckToPptx(richDeck());
    const f = await files(out);
    const s1 = f.get('ppt/slides/slide1.xml');
    expect(s1).toContain('<p:grpSp>');
    expect(s1).toContain('action="ppaction://hlinksldjump"');
    expect(s1).toContain('action="ppaction://hlinkshowjump?jump=nextslide"');
    expect(f.get('ppt/slides/_rels/slide1.xml.rels')).toContain('Target="https://example.com/a?b=1&amp;c=2" TargetMode="External"');
    expect(f.get('ppt/slides/_rels/slide1.xml.rels')).not.toContain('javascript');
    const back = await pptxToDeck(out);
    const sh = back.slides[0].shapes;
    const grouped = sh.filter((s) => s.group);
    expect(grouped).toHaveLength(2);
    expect(grouped[0].group).toBe(grouped[1].group);
    expect(sh.find((s) => s.link?.url)?.link.url).toBe('https://example.com/a?b=1&c=2');
    expect(sh.find((s) => s.link?.slide)?.link.slide).toBe(back.slides[3].id);
    expect(sh.find((s) => s.link?.action)?.link.action).toBe('next');
  });
  it('writes Slide Zoom as a link to its slide (never an empty box)', async () => {
    const out = await deckToPptx(richDeck());
    const s2 = (await files(out)).get('ppt/slides/slide2.xml');
    expect(s2).toMatch(/Slide 4: End/);
    const back = await pptxToDeck(out);
    expect(back.slides[1].shapes.find((s) => s.link?.slide)?.link.slide).toBe(back.slides[3].id);
  });
  it('writes charts as chart parts and reads them back editable', async () => {
    const out = await deckToPptx(richDeck());
    const chart = (await files(out)).get('ppt/charts/wdchart1.xml');
    expect(chart).toContain('<c:barChart><c:barDir val="col"/>');
    expect(chart).toContain('<c:v>North</c:v>');
    expect(xmlError(chartXml({ chart: { kind: 'pie' }, data: 'a, b\nx, 1\ny, 2' }, { accent: '#112233', accent2: '#445566' }))).toBe(null);
    const back = await pptxToDeck(out);
    const ch = back.slides[1].shapes.find((s) => s.kind === 'chart');
    expect(ch.chart).toMatchObject({ kind: 'column', title: 'Sales' });
    expect(ch.data.split('\n')[1]).toBe('Q1, 4, 2');
  });
  it('keeps transitions (2010+ effects, durations, sounds) with a classic fallback', async () => {
    const out = await deckToPptx(richDeck());
    const f = await files(out);
    expect(f.get('ppt/slides/slide1.xml')).toContain('<p159:morph option="byObject"/>');
    expect(f.get('ppt/slides/slide1.xml')).toContain('<mc:Fallback><p:transition spd="slow"><p:fade/>');
    expect(f.get('ppt/slides/slide2.xml')).toContain('<p:snd r:embed=');
    const back = await pptxToDeck(out);
    expect(back.slides.map((s) => s.transition.type)).toEqual(['morph', 'flip', 'cube', 'push']);
    expect(back.slides.map((s) => s.transition.dur)).toEqual([2, 1.25, 0.8, 0.45]);
    expect(back.slides[1].transition).toMatchObject({ dir: 'left', sound: 'chime' });
    expect(back.slides[3].transition.dir).toBe('top');
    expect(back.slides[2].transition.after).toBe(4);
  });
  it('keeps animation directions and triggers', async () => {
    const back = await pptxToDeck(await deckToPptx(richDeck()));
    const sl = back.slides[0];
    const by = (text) => sl.anims.filter((a) => sl.shapes.find((s) => s.id === a.shapeId)?.link?.[text] !== undefined);
    // (triggered effects come after the main sequence, as PowerPoint stores them)
    expect(sl.anims.map((a) => [a.cls, a.effect, a.dir])).toEqual([['entr', 'float', 'down'], ['entr', 'split', 'hout'], ['exit', 'float', 'up'], ['emph', 'pulse', undefined]]);
    const trig = sl.anims.find((a) => a.trigger);
    expect(sl.shapes.find((s) => s.id === trig.trigger)?.link?.slide).toBe(back.slides[3].id);
    expect(by('url')[0].trigger).toBe(trig.trigger);
  });
  it('puts Slide Master objects on the slide master, not on every slide', async () => {
    const f = await files(await deckToPptx(richDeck()));
    expect(f.get('ppt/slideMasters/slideMaster1.xml')).toContain('name="Logo"');
    expect(f.get('ppt/slides/slide1.xml')).not.toContain('name="Logo"');
    expect(f.get('ppt/slides/slide4.xml')).toContain('showMasterSp="0"');
  });
  it('has no slide limit', async () => {
    const deck = normalizeDeck({ slides: Array.from({ length: 305 }, (_, i) => ({ ...newSlide({ size: '16:9' }, 'blank'), shapes: [box(`b${i}`, { html: `<p>${i}</p>` })] })) });
    const back = await pptxToDeck(await deckToPptx(deck));
    expect(back.slides).toHaveLength(305);
  });
});

/* A hand-made "PowerPoint" file with parts the editor doesn't model: a custom layout and theme, a chart with its
   workbook, an EMF picture and a SmartArt diagram. */
function original() {
  const NSS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"';
  const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
  const rels = (list) => `${H}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, t, target]) => `<Relationship Id="${id}" Type="${t.startsWith('http') ? t : R + t}" Target="${target}"/>`).join('')}</Relationships>`;
  const tree = (inner) => `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${inner}</p:spTree>`;
  const ext = 'Extension="emf" ContentType="image/x-emf"/><Default Extension="xlsx" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"/><Default Extension="png" ContentType="image/png"';
  const ov = (p, t) => `<Override PartName="/${p}" ContentType="application/vnd.openxmlformats-officedocument.${t}"/>`;
  const parts = {
    '[Content_Types].xml': `${H}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default ${ext}/>${ov('ppt/presentation.xml', 'presentationml.presentation.main+xml')}${ov('ppt/slides/slide1.xml', 'presentationml.slide+xml')}${ov('ppt/slideLayouts/slideLayout1.xml', 'presentationml.slideLayout+xml')}${ov('ppt/slideMasters/slideMaster1.xml', 'presentationml.slideMaster+xml')}${ov('ppt/theme/theme1.xml', 'theme+xml')}${ov('ppt/charts/chart1.xml', 'drawingml.chart+xml')}${ov('ppt/diagrams/data1.xml', 'drawingml.diagramData+xml')}${ov('docProps/app.xml', 'extended-properties+xml')}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
    '_rels/.rels': rels([['rId1', 'officeDocument', 'ppt/presentation.xml'], ['rId2', 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties', 'docProps/core.xml'], ['rId3', 'extended-properties', 'docProps/app.xml']]),
    'docProps/core.xml': `${H}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:creator>Contoso</dc:creator></cp:coreProperties>`,
    'docProps/app.xml': `${H}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"/>`,
    'ppt/presentation.xml': `${H}<p:presentation ${NSS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst><p:sldId id="256" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1800"/></a:lvl1pPr></p:defaultTextStyle></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'slide', 'slides/slide1.xml'], ['rId3', 'theme', 'theme/theme1.xml']]),
    'ppt/theme/theme1.xml': `${H}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Contoso Theme"><a:themeElements><a:clrScheme name="C"><a:dk1><a:srgbClr val="111111"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="222222"/></a:dk2><a:lt2><a:srgbClr val="EEEEEE"/></a:lt2><a:accent1><a:srgbClr val="AA0000"/></a:accent1><a:accent2><a:srgbClr val="00AA00"/></a:accent2><a:accent3><a:srgbClr val="0000AA"/></a:accent3><a:accent4><a:srgbClr val="AAAA00"/></a:accent4><a:accent5><a:srgbClr val="00AAAA"/></a:accent5><a:accent6><a:srgbClr val="AA00AA"/></a:accent6><a:hlink><a:srgbClr val="0000FF"/></a:hlink><a:folHlink><a:srgbClr val="800080"/></a:folHlink></a:clrScheme><a:fontScheme name="F"><a:majorFont><a:latin typeface="Georgia"/></a:majorFont><a:minorFont><a:latin typeface="Verdana"/></a:minorFont></a:fontScheme><a:fmtScheme name="x"/></a:themeElements></a:theme>`,
    'ppt/slideMasters/slideMaster1.xml': `${H}<p:sldMaster ${NSS}><p:cSld>${tree('<p:pic><p:nvPicPr><p:cNvPr id="2" name="Master Logo"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId3"/></p:blipFill><p:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="914400" cy="914400"/></a:xfrm></p:spPr></p:pic>')}</p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
    'ppt/slideMasters/_rels/slideMaster1.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml'], ['rId3', 'image', '../media/logo.png']]),
    'ppt/media/logo.png': Buffer.from(PNG.split(',')[1], 'base64'),
    'ppt/slideLayouts/slideLayout1.xml': `${H}<p:sldLayout ${NSS} type="title" preserve="1"><p:cSld name="My Custom Layout">${tree('')}</p:cSld></p:sldLayout>`,
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels': rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']]),
    'ppt/slides/slide1.xml': `${H}<p:sld ${NSS}><p:cSld>${tree(`<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="838200" y="365125"/><a:ext cx="10515600" cy="1325563"/></a:xfrm></p:spPr><p:txBody><a:bodyPr/><a:p><a:r><a:t>Quarterly results</a:t></a:r></a:p></p:txBody></p:sp>`
      + '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="4" name="Chart 3"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="1000000" y="2000000"/><a:ext cx="5000000" cy="3000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId2"/></a:graphicData></a:graphic></p:graphicFrame>'
      + '<p:pic><p:nvPicPr><p:cNvPr id="5" name="Old Picture" descr="Logo EMF"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId3"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="7000000" y="2000000"/><a:ext cx="2000000" cy="1000000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>'
      + '<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="6" name="Diagram 5"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="7000000" y="4000000"/><a:ext cx="3000000" cy="2000000"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/diagram"><dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId4" r:lo="rId4" r:qs="rId4" r:cs="rId4"/></a:graphicData></a:graphic></p:graphicFrame>')}</p:cSld></p:sld>`,
    'ppt/slides/_rels/slide1.xml.rels': rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'chart', '../charts/chart1.xml'], ['rId3', 'image', '../media/image1.emf'], ['rId4', 'diagramData', '../diagrams/data1.xml']]),
    'ppt/charts/chart1.xml': `${H}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart><c:plotArea><c:pieChart><c:varyColors val="1"/><c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>Share</c:v></c:tx><c:cat><c:strLit><c:ptCount val="2"/><c:pt idx="0"><c:v>A</c:v></c:pt><c:pt idx="1"><c:v>B</c:v></c:pt></c:strLit></c:cat><c:val><c:numLit><c:ptCount val="2"/><c:pt idx="0"><c:v>3</c:v></c:pt><c:pt idx="1"><c:v>1</c:v></c:pt></c:numLit></c:val></c:ser></c:pieChart></c:plotArea></c:chart><c:externalData r:id="rId1"/></c:chartSpace>`,
    'ppt/charts/_rels/chart1.xml.rels': rels([['rId1', 'package', '../embeddings/Microsoft_Excel_Worksheet.xlsx']]),
    'ppt/embeddings/Microsoft_Excel_Worksheet.xlsx': Uint8Array.from([80, 75, 5, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    'ppt/media/image1.emf': Uint8Array.from([1, 0, 0, 0, 9, 9, 9]),
    'ppt/diagrams/data1.xml': `${H}<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram"/>`,
  };
  return new Blob([makeZip(Object.entries(parts).map(([path, data]) => ({ path, data })))]);
}

describe('opened .pptx files keep what the editor doesn’t change (B8)', () => {
  it('shows charts, SmartArt and EMF pictures as placeholders and writes them back with their parts', async () => {
    const deck = await pptxToDeck(original());
    const ext = deck.slides[0].shapes.filter((s) => s.kind === 'ext');
    expect(ext.map((s) => s.label)).toEqual(['Chart', 'Picture (EMF)', 'SmartArt graphic']);
    expect(ext[0].chart?.kind).toBe('pie'); // the chart's cached values are shown
    expect(deck.importNotes[0]).toMatch(/3 objects/);
    expect(deck.layers['ppt/slideLayouts/slideLayout1.xml'].master[0].kind).toBe('image'); // the master's logo is shown
    // move the chart and edit the title, then save
    const moved = { ...deck, slides: [{ ...deck.slides[0], shapes: deck.slides[0].shapes.map((s) => (s.label === 'Chart' ? { ...s, x: s.x + 10 } : s.ph === 'title' ? { ...s, html: '<p>Changed</p>' } : s)) }] };
    const out = await readZip(await deckToPptx(moved));
    expect(checkPackage(out)).toEqual([]);
    const f = new Map(out.map((e) => [e.path, e]));
    const txt = (p) => new TextDecoder().decode(f.get(p).data);
    // the original theme, master, layout, chart, workbook, picture and diagram are all there
    expect(txt('ppt/theme/theme1.xml')).toContain('Contoso Theme');
    expect(txt('ppt/slideLayouts/slideLayout1.xml')).toContain('My Custom Layout');
    expect(txt('ppt/slides/_rels/slide1.xml.rels')).toContain('../slideLayouts/slideLayout1.xml');
    for (const p of ['ppt/charts/chart1.xml', 'ppt/embeddings/Microsoft_Excel_Worksheet.xlsx', 'ppt/media/image1.emf', 'ppt/diagrams/data1.xml', 'ppt/media/logo.png']) expect(f.has(p)).toBe(true);
    const slide = txt('ppt/slides/slide1.xml');
    expect(slide).toContain('Changed');
    expect(slide).toContain('<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id=');
    expect(slide).toContain('r:dm="'); // the SmartArt keeps its four relationships
    expect(slide).toMatch(/<a:off x="(\d+)" y="2000000"\/>/);
    expect(Number(/<p:cNvPr id="\d+" name="Chart 3"\/>[\s\S]*?<a:off x="(\d+)"/.exec(slide)[1])).toBe(1000000 + 10 * 9525);
    expect(txt('ppt/presentation.xml')).toMatch(/<p:defaultTextStyle[^>]*><a:lvl1pPr><a:defRPr sz="1800"\/>/);
    expect(txt('docProps/core.xml')).toContain('Contoso');
    // and it opens again the same way
    const again = await pptxToDeck(new Blob([makeZip(out)]));
    expect(again.slides[0].shapes.filter((s) => s.kind === 'ext').map((s) => s.label)).toEqual(['Chart', 'Picture (EMF)', 'SmartArt graphic']);
  });
  it('a deleted placeholder object is not written; parts nothing uses are left out', async () => {
    const deck = await pptxToDeck(original());
    deck.slides[0].shapes = deck.slides[0].shapes.filter((s) => s.label !== 'SmartArt graphic');
    const out = await readZip(await deckToPptx(deck));
    expect(checkPackage(out)).toEqual([]);
    expect(out.some((e) => e.path === 'ppt/diagrams/data1.xml')).toBe(false);
  });
});

describe('Slide Master objects on an opened file (M18)', () => {
  it('go onto the file’s own slide master, with their pictures', async () => {
    const deck = await pptxToDeck(original());
    deck.master = { shapes: [{ id: 'm1', kind: 'image', src: PNG, x: 10, y: 10, w: 40, h: 40, rot: 0, name: 'Added Logo' }] };
    const out = await readZip(await deckToPptx(deck));
    expect(checkPackage(out)).toEqual([]);
    const txt = (p) => new TextDecoder().decode(out.find((e) => e.path === p).data);
    expect(txt('ppt/slideMasters/slideMaster1.xml')).toContain('name="Added Logo"');
    expect(txt('ppt/slideMasters/slideMaster1.xml')).toContain('name="Master Logo"');
    expect(txt('ppt/slides/slide1.xml')).not.toContain('Added Logo');
  });
});

describe('xml reader', () => {
  it('reads namespaces and keeps the original markup of an element', () => {
    const d = parseXml('<?xml version="1.0"?><p:a xmlns:p="urn:p" xmlns:r="urn:r"><p:b r:id="x1" v="1 &amp; 2">t&lt;</p:b><c/></p:a>');
    const b = d.getElementsByTagNameNS('urn:p', 'b')[0];
    expect(b.getAttributeNS('urn:r', 'id')).toBe('x1');
    expect(b.getAttribute('v')).toBe('1 & 2');
    expect(b.textContent).toBe('t<');
    expect(outerXml(b)).toBe('<p:b r:id="x1" v="1 &amp; 2">t&lt;</p:b>');
    expect(d.documentElement.children.map((x) => x.localName)).toEqual(['b', 'c']);
  });
});

describe('opening files with damaged or empty parts', () => {
  const rezip = async (blob, change) => {
    const entries = (await readZip(blob)).map((e) => ({ path: e.path, data: e.data }));
    change(entries);
    return new Blob([makeZip(entries)]);
  };
  const deckWithNotes = () => { const d = deckFromSlides([{ title: 'One', body: 'Hi' }, { title: 'Two', body: 'There' }]); d.slides[0].notes = 'Remember this'; return d; };
  it('a damaged notes page opens the rest, with a notice', async () => {
    const blob = await rezip(await deckToPptx(deckWithNotes()), (es) => { const n = es.find((e) => /notesSlide1\.xml$/.test(e.path)); n.data = new TextEncoder().encode('<p:notes><p:cSld>cut off'); });
    const deck = await pptxToDeck(blob);
    expect(deck.slides).toHaveLength(2);
    expect(deck.importNotes[0]).toMatch(/damaged.*speaker notes/);
  });
  it('a damaged slide still refuses the file (a save would overwrite it truncated)', async () => {
    const blob = await rezip(await deckToPptx(deckWithNotes()), (es) => { const s = es.find((e) => /slides\/slide2\.xml$/.test(e.path)); s.data = new TextEncoder().encode('<p:sld><p:cSld>'); });
    await expect(pptxToDeck(blob)).rejects.toThrow(/damaged/);
  });
  it('empty title and text placeholders survive a save and reopen', async () => {
    const d = deckFromSlides([{ title: '', body: '' }, { title: 'Two', body: 'x' }]);
    const phs = (deck) => deck.slides[0].shapes.filter((s) => s.ph).map((s) => s.ph).sort();
    const before = phs(d);
    expect(before.length).toBeGreaterThan(0);
    const back = await pptxToDeck(await deckToPptx(d));
    expect(phs(back)).toEqual(before);
  });
});

// PowerPoint (.pptx) files: writing a deck (deckToPptx) and reading one (pptxToDeck).
//
// Opening an uploaded .pptx keeps the original file (deck.pkg.ref, a media reference) so saving and downloading
// carry through what the editor can't edit: slide masters, layouts and the theme are copied unchanged, and objects
// it can't edit (charts and SmartArt from PowerPoint, embedded objects, ink, pictures in formats browsers can't show)
// become 'ext' shapes that keep their original XML and are written back with their related parts (re-linked by
// relationship). The editor shows them as labelled placeholders (or a preview when there is one).
//
// Written: slides (shapes, groups, tables, pictures, video and audio, ink, links on shapes and in text, Slide Zoom
// as a picture of its slide that jumps there), speaker notes, comments (with replies), sections, custom shows,
// slide show settings, transitions (2010+ effects and exact durations, with a classic fallback) and sounds,
// animations (with triggers), charts as real chart parts, and the Slide Master's objects on the slide master.

import { parseXml, outerXml } from './xml';
import {
  NS, NS_A, NS_R, NS_P, NS_C, NS_P14, NS_P15, XML_HEAD, RT, CT, MEDIA_TYPES, Package, relTarget, resolveTarget, relsPath, xmlEsc,
  extOfMime, posterPng, soundWav, guidOf,
} from './pptxParts';
import { SIZES, EMU, GEOMS, LAYOUTS, uid, normalizeDeck, themeOf, themeDecor, textDefaults, deckToSlides } from './deck';
import { validFill, validCrop } from './format';
import { tableFrameXml, tableStyleOf, TABLE_FLAGS } from './table';
import { transitionXml, readSlideTransition, soundKeyOf } from './transitions';
import { timingXml, readTiming, autoplaySpids } from './anim';
import { validBg, hfShapes, ooxmlAngle, sectionRanges, validUrl, validShow } from './extras';
import { sanitizeHtml, htmlToText } from '../editor/richText';
import { makeZip } from '../utils/exporters';
import { readZipIndex, readEntry } from '../utils/zip';
import { mediaBytes, holdMedia, mediaBlob, isMediaRef, deckMediaRefs } from './media';
import { t } from '../i18n/core';

/** Pictures bigger than this stay in the file unchanged (shown as a placeholder) instead of being opened. */
export const MAX_PICTURE = 50 * 1024 * 1024;
const PRST = { rect: 'rect', roundRect: 'roundRect', ellipse: 'ellipse', triangle: 'triangle', rtTriangle: 'rtTriangle', diamond: 'diamond', parallelogram: 'parallelogram', trapezoid: 'trapezoid', pentagon: 'pentagon', hexagon: 'hexagon', star5: 'star5', heart: 'heart', rightArrow: 'rightArrow', leftArrow: 'leftArrow', upArrow: 'upArrow', downArrow: 'downArrow', chevron: 'chevron' };
const SHOWABLE = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', jpe: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml', ico: 'image/x-icon', avif: 'image/avif' };
const JUMPS = { next: 'nextslide', prev: 'previousslide', first: 'firstslide', home: 'firstslide', last: 'lastslide', end: 'endshow' };

const hex = (c) => {
  const s = String(c || '').trim();
  let m = /^#?([0-9a-f]{6})$/i.exec(s);
  if (m) return m[1].toUpperCase();
  m = /^#([0-9a-f]{3})$/i.exec(s);
  if (m) return m[1].split('').map((x) => x + x).join('').toUpperCase();
  m = /^rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/i.exec(s);
  return m ? [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('').toUpperCase() : null;
};
const E = (px) => Math.round(px * EMU);
const ptOf = (v) => { const m = /^([\d.]+)(pt|px)?$/.exec(String(v || '').trim()); return m ? (m[2] === 'px' ? Number(m[1]) * 0.75 : Number(m[1])) : null; };

/**
 * <a:lnSpc> for a CSS line height: a plain multiple ("1.5") or a percentage is a percentage of single spacing, a
 * length ("18pt", "24px") is exact points. Anything else ("normal", empty) writes nothing.
 */
export function lnSpcXml(v) {
  const t = String(v ?? '').trim();
  let m = /^(\d+(?:\.\d+)?|\.\d+)(%)?$/.exec(t);
  if (m) { const n = Number(m[1]) / (m[2] ? 100 : 1); return n > 0 ? `<a:lnSpc><a:spcPct val="${Math.round(n * 100000)}"/></a:lnSpc>` : ''; }
  m = /^(\d+(?:\.\d+)?)(pt|px)$/.exec(t);
  if (m) { const n = Number(m[1]) * (m[2] === 'px' ? 0.75 : 1); return n > 0 ? `<a:lnSpc><a:spcPts val="${Math.round(n * 100)}"/></a:lnSpc>` : ''; }
  return '';
}

/* ================================================================ Reading a package */

/** What one opened package may unpack in total (all parts, media included) before it is refused as unsafe. */
const MAX_PACKAGE_BYTES = 1024 * 1024 * 1024;
/** A .pptx package opened for reading: parts are unpacked only when asked for. */
export async function openPackage(input) {
  // Accepts a Blob/File, raw bytes, or a promise of either (deckToPptx may be async).
  const blob = await input;
  const bytes = blob instanceof Uint8Array ? blob : blob instanceof ArrayBuffer ? new Uint8Array(blob) : new Uint8Array(await blob.arrayBuffer());
  const index = new Map(readZipIndex(bytes).filter((e) => !e.dir).map((e) => [e.path.replace(/^\//, ''), e]));
  const cache = new Map();
  let unpacked = 0;
  const counted = new Set(); // parts unpacked at least once (media isn't cached, so may be read again)
  const get = async (path) => {
    const e = index.get(path);
    if (!e) return null;
    if (cache.has(path)) return cache.get(path);
    if (e.encrypted) throw new Error(t('This presentation is password-protected. Remove the password in PowerPoint, then upload it again.'));
    const first = !counted.has(path);
    if (first && unpacked + e.size > MAX_PACKAGE_BYTES) throw new Error(t('This presentation is too large to open here. Download it to open it in PowerPoint.'));
    // Each part is held to its declared size, so a damaged or hostile file can't unpack into gigabytes.
    const data = await readEntry(bytes, e, first ? MAX_PACKAGE_BYTES - unpacked : e.size);
    if (first) { counted.add(path); unpacked += data.byteLength; }
    if (/\.(xml|rels)$/i.test(path)) cache.set(path, data);
    return data;
  };
  const text = async (path) => { const d = await get(path); return d ? new TextDecoder().decode(d) : null; };
  const xmlCache = new Map();
  const damaged = [];
  const xml = async (path) => {
    if (!xmlCache.has(path)) {
      const raw = await text(path);
      let d = raw == null ? null : parseXml(raw);
      if (d?.broken) {
        // A damaged slide (or the presentation itself) would open truncated, and a save would then overwrite the
        // original: refused. Any other damaged part (a notes page, comments, a chart, a layout…) is left out and
        // the rest opens, with a notice.
        if (CORE_PART.test(path)) throw new Error(t('This presentation is damaged ({part}) and can’t be opened safely. Download it and open it in PowerPoint, which may be able to repair it.', { part: `${path.split('/').pop()}: ${d.broken}` }));
        damaged.push(path);
        d = null;
      }
      xmlCache.set(path, d);
    }
    return xmlCache.get(path);
  };
  const types = { defaults: new Map(), overrides: new Map() };
  const ct = await xml('[Content_Types].xml');
  for (const el of ct ? ct.documentElement?.children || [] : []) {
    if (el.localName === 'Default') types.defaults.set(String(el.getAttribute('Extension')).toLowerCase(), el.getAttribute('ContentType'));
    if (el.localName === 'Override') types.overrides.set(String(el.getAttribute('PartName')).replace(/^\//, ''), el.getAttribute('ContentType'));
  }
  const relCache = new Map();
  const rels = async (path) => {
    if (relCache.has(path)) return relCache.get(path);
    const d = await xml(path === '' ? '_rels/.rels' : relsPath(path));
    const out = [];
    for (const r of d ? d.getElementsByTagName('*').filter((x) => x.localName === 'Relationship') : []) {
      const external = r.getAttribute('TargetMode') === 'External';
      const raw = r.getAttribute('Target') || '';
      out.push({ id: r.getAttribute('Id'), type: r.getAttribute('Type') || '', raw, external, target: external ? raw : path ? resolveTarget(path, raw) : raw.replace(/^\//, '') });
    }
    relCache.set(path, out);
    return out;
  };
  return {
    blob, damaged, has: (p) => index.has(p), paths: () => [...index.keys()], size: (p) => index.get(p)?.size || 0, get, text, xml, rels,
    typeOf: (p) => types.overrides.get(p) || types.defaults.get(p.split('.').pop().toLowerCase()) || null,
  };
}

/** Parts a presentation can't be opened safely without (a damaged one refuses the file; any other is left out). */
const CORE_PART = /^(\[Content_Types\]\.xml|_rels\/\.rels|ppt\/presentation\.xml|ppt\/_rels\/presentation\.xml\.rels|ppt\/slides\/[^/]+\.xml|ppt\/slides\/_rels\/[^/]+\.rels)$/;

/* ================================================================ Writing */

/** Copy a part of an original package (and everything it relates to) into the package being written. */
async function copyPart(out, src, path, ctx, seen = new Set()) {
  if (seen.has(path)) return true;
  seen.add(path);
  if (out.has(path)) return true;
  if (!src.has(path)) return false;
  out.add(path, await src.get(path), src.typeOf(path) || 'application/octet-stream');
  const rels = await src.rels(path);
  if (!rels.length) return true;
  const mine = out.relsOf(path);
  for (const r of rels) {
    if (r.external) { mine.put(r.id, r.type, r.raw, true); continue; }
    if (/\/(slide|notesSlide)$/.test(r.type)) {
      const to = ctx?.slidePathOfOrig?.(r.target);
      if (to) mine.put(r.id, r.type, relTarget(path, to));
      continue;
    }
    if (await copyPart(out, src, r.target, ctx, seen)) mine.put(r.id, r.type, r.raw);
  }
  return true;
}

/** Defaults for text, plus the text body XML (paragraphs, runs, bullets, links). `link(href)` gives <a:hlinkClick>. */
function txBodyXml(shape, theme, link = () => '') {
  const d = textDefaults(shape, theme);
  const anchor = { top: 't', middle: 'ctr', bottom: 'b' }[d.valign] || 't';
  const lnSpc = lnSpcXml(shape.text?.lh);
  const wrapAttr = shape.text?.wrap === false ? 'none' : 'square';
  // inner margins (px each side) and Shrink text on overflow / Resize shape to fit text
  const insX = Number(shape.text?.padX) >= 0 && shape.text?.padX != null ? Math.round(Number(shape.text.padX) * EMU) : 91440;
  const insY = Number(shape.text?.padY) >= 0 && shape.text?.padY != null ? Math.round(Number(shape.text.padY) * EMU) : 45720;
  const fit = shape.text?.fit === 'shrink' ? '<a:normAutofit/>' : shape.text?.fit === 'grow' ? '<a:spAutoFit/>' : '<a:noAutofit/>';
  const head = `<p:txBody><a:bodyPr wrap="${wrapAttr}" lIns="${insX}" tIns="${insY}" rIns="${insX}" bIns="${insY}" rtlCol="0" anchor="${anchor}">${fit}</a:bodyPr><a:lstStyle/>`;
  const runProps = (f) => {
    const size = Math.round((f.size || d.size) * 100);
    let x = `<a:rPr lang="en-US" sz="${size}"${f.b ? ' b="1"' : ''}${f.i ? ' i="1"' : ''}${f.u ? ' u="sng"' : ''}${f.s ? ' strike="sngStrike"' : ''}${f.va === 'sup' ? ' baseline="30000"' : f.va === 'sub' ? ' baseline="-25000"' : ''} dirty="0">`;
    x += `<a:solidFill><a:srgbClr val="${hex(f.color) || hex(d.color) || '000000'}"/></a:solidFill>`;
    if (f.hl && hex(f.hl)) x += `<a:highlight><a:srgbClr val="${hex(f.hl)}"/></a:highlight>`;
    x += `<a:latin typeface="${xmlEsc(f.font || d.font)}"/>${f.link ? link(f.link) : ''}</a:rPr>`;
    return x;
  };
  const endPara = `<a:endParaRPr lang="en-US" sz="${Math.round(d.size * 100)}" dirty="0"/>`;
  const base = { size: d.size, color: d.color, font: d.font, b: d.b, i: d.i, u: d.u };
  const spc = (tag, v) => { const n = ptOf(v || ''); return n > 0 ? `<a:${tag}><a:spcPts val="${Math.round(n * 100)}"/></a:${tag}>` : ''; };
  // A paragraph's own line spacing (set on part of the text) wins over the text box's.
  const paraXml = (inner, { bullet, lvl = 0, align, before, after, lh } = {}) => {
    const al = { left: 'l', center: 'ctr', right: 'r', justify: 'just' }[align || d.align] || 'l';
    const indent = bullet ? ` marL="${342900 + lvl * 457200}" indent="-342900"` : '';
    const bu = bullet === 'ul' ? `<a:buFont typeface="Arial"/><a:buChar char="${lvl % 2 ? '–' : '•'}"/>` : bullet === 'ol' ? '<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/>' : '<a:buNone/>';
    return `<a:p><a:pPr${indent}${lvl ? ` lvl="${Math.min(8, lvl)}"` : ''} algn="${al}">${(lh && lnSpcXml(lh)) || lnSpc}${spc('spcBef', before)}${spc('spcAft', after)}${bu}</a:pPr>${inner}${endPara}</a:p>`;
  };
  // slide number and date fields stay fields (PowerPoint keeps them up to date)
  const FLD = { sn: ['slidenum', '{B6F15528-21DE-4FAA-801E-634DDDAF4B2B}'], dt: ['datetime1', '{8AF2B7C4-1B1D-4C5B-9E36-3C1E4F6B2A10}'] };
  const fieldXml = (kind, f, text) => `<a:fld id="${FLD[kind][1]}" type="${FLD[kind][0]}">${runProps(f).replace(/<a:rPr\b/, '<a:rPr').replace(/ dirty="0"/, '')}<a:t>${xmlEsc(cleanText(text))}</a:t></a:fld>`;
  const paras = [];
  if (typeof DOMParser === 'undefined') {
    // No DOM (Node): paragraphs and list items (with their nesting level) as plain runs; fields stay fields.
    const lists = [];
    let block = {};
    const unesc = (x) => x.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
    const styleOf = (tag, name) => new RegExp(`${name}\\s*:\\s*([^;"]+)`, 'i').exec(tag)?.[1]?.trim();
    for (const tok of String(shape.html || '').split(/(<\/?(?:p|li|ul|ol|div|h\d|br)\b[^>]*>)/i)) {
      const t = /^<(\/?)(p|li|ul|ol|div|h\d|br)\b/i.exec(tok);
      if (t) {
        const tag = t[2].toLowerCase();
        if (tag === 'ul' || tag === 'ol') { if (t[1]) lists.pop(); else lists.push(tag); } else if (tag === 'br') paras.push({ parts: [], bullet: null });
        else if (!t[1]) block = { before: styleOf(tok, 'margin-top'), after: styleOf(tok, 'margin-bottom'), lh: styleOf(tok, 'line-height') };
        continue;
      }
      const parts = tok.split(/(<span class="pp-fld-(?:sn|dt)"[^>]*>[\s\S]*?<\/span>)/).map((x) => {
        const fm = /^<span class="pp-fld-(sn|dt)"/.exec(x);
        return fm ? { fld: fm[1], text: unesc(x) } : { text: cleanText(unesc(x)) };
      }).filter((x) => x.text);
      if (parts.some((x) => x.fld || x.text.trim())) paras.push({ parts, bullet: lists[lists.length - 1] || null, lvl: Math.max(0, lists.length - 1), ...block });
    }
    for (const p of paras.splice(0)) paras.push(paraXml(p.parts.map((x) => (x.fld ? fieldXml(x.fld, base, x.text) : `<a:r>${runProps(base)}<a:t>${xmlEsc(x.text)}</a:t></a:r>`)).join(''), { bullet: p.bullet, lvl: p.lvl, before: p.before, after: p.after, lh: p.lh }));
  } else {
    const doc = new DOMParser().parseFromString(`<body>${shape.html || ''}</body>`, 'text/html');
    const runs = (node, f) => {
      let out = '';
      for (const n of node.childNodes) {
        if (n.nodeType === 3) { const v = cleanText(n.nodeValue || ''); if (v) out += `<a:r>${runProps(f)}<a:t>${xmlEsc(v)}</a:t></a:r>`; continue; }
        if (n.nodeType !== 1) continue;
        if (n.tagName === 'SPAN' && /\bpp-fld-(sn|dt)\b/.test(n.className || '')) { out += fieldXml(/pp-fld-sn/.test(n.className) ? 'sn' : 'dt', f, n.textContent || ''); continue; }
        if (n.tagName === 'BR') { out += `<a:br>${runProps(f)}</a:br>`; continue; }
        if (['UL', 'OL', 'P', 'DIV', 'LI'].includes(n.tagName)) continue; // blocks are handled by the caller
        const g = { ...f };
        if (['B', 'STRONG'].includes(n.tagName)) g.b = true;
        if (['I', 'EM'].includes(n.tagName)) g.i = true;
        if (n.tagName === 'U') g.u = true;
        if (n.tagName === 'S') g.s = true;
        if (n.tagName === 'SUP') g.va = 'sup';
        if (n.tagName === 'SUB') g.va = 'sub';
        if (n.tagName === 'A' && n.getAttribute('href')) g.link = n.getAttribute('href');
        const st = n.style;
        if (st) {
          if (st.fontWeight) g.b = /bold|[6-9]00/.test(st.fontWeight);
          if (st.fontStyle) g.i = st.fontStyle === 'italic';
          if (/underline/.test(st.textDecoration || st.textDecorationLine || '')) g.u = true;
          if (/line-through/.test(st.textDecoration || st.textDecorationLine || '')) g.s = true;
          if (st.color) g.color = st.color;
          if (st.backgroundColor) g.hl = st.backgroundColor;
          if (/^(super|sub)$/.test(st.verticalAlign || '')) g.va = st.verticalAlign === 'super' ? 'sup' : 'sub';
          if (st.fontSize && ptOf(st.fontSize)) g.size = ptOf(st.fontSize);
          if (st.fontFamily) g.font = st.fontFamily.split(',')[0].replace(/['"]/g, '').trim();
        }
        out += runs(n, g);
      }
      return out;
    };
    const para = (el, opts = {}) => paras.push(paraXml(runs(el, base), { ...opts, align: el.style?.textAlign, before: el.style?.marginTop, after: el.style?.marginBottom, lh: el.style?.lineHeight }));
    const walk = (node, lvl = 0) => {
      let loose = null;
      const flush = () => { if (loose) { para(loose); loose = null; } };
      for (const n of [...node.childNodes]) {
        if (n.nodeType === 1 && (n.tagName === 'UL' || n.tagName === 'OL')) {
          flush();
          for (const li of n.children) {
            if (li.tagName !== 'LI') continue;
            const own = li.cloneNode(true);
            [...own.children].filter((c) => c.tagName === 'UL' || c.tagName === 'OL').forEach((c) => c.remove());
            para(own, { bullet: n.tagName.toLowerCase(), lvl });
            for (const sub of li.children) if (sub.tagName === 'UL' || sub.tagName === 'OL') walk({ childNodes: [sub] }, lvl + 1);
          }
        } else if (n.nodeType === 1 && ['P', 'DIV', 'H1', 'H2', 'H3', 'BLOCKQUOTE'].includes(n.tagName)) { flush(); para(n); } else {
          if (!loose) loose = doc.createElement('p');
          loose.appendChild(n.cloneNode(true));
        }
      }
      flush();
    };
    walk(doc.body);
  }
  if (!paras.length) paras.push(`<a:p>${endPara}</a:p>`);
  return `${head}${paras.join('')}</p:txBody>`;
}

const xfrmXml = (s, tag = 'a:xfrm') => `<${tag}${s.rot ? ` rot="${Math.round(s.rot * 60000)}"` : ''}${s.flipH ? ' flipH="1"' : ''}${s.flipV ? ' flipV="1"' : ''}><a:off x="${E(s.x)}" y="${E(s.y)}"/><a:ext cx="${Math.max(0, E(s.w))}" cy="${Math.max(0, E(s.h))}"/></${tag}>`;
const lineXml = (line, fallback) => {
  if (line === 'none' || (!line && !fallback)) return '<a:ln><a:noFill/></a:ln>';
  const l = line || fallback;
  const dash = l.dash && l.dash !== 'solid' ? `<a:prstDash val="${l.dash === 'dot' ? 'sysDot' : 'dash'}"/>` : '';
  return `<a:ln w="${Math.round((l.w || 1) * 12700)}"><a:solidFill><a:srgbClr val="${hex(l.color) || '000000'}"/></a:solidFill>${dash}</a:ln>`;
};
/** <a:effectLst> for a shape's Shape Effects (in the schema's order: glow, inner shadow, outer shadow, reflection, soft edge). */
const fxXml = (s) => {
  const fx = s.fx || {};
  const sh = fx.shadow || (s.shadow ? 'outer' : null);
  let x = '';
  if (fx.glow?.color) x += `<a:glow rad="${Math.round((fx.glow.size || 8) * 12700)}"><a:srgbClr val="${hex(fx.glow.color)}"><a:alpha val="60000"/></a:srgbClr></a:glow>`;
  if (sh === 'inner') x += '<a:innerShdw blurRad="63500" dist="50800" dir="2700000"><a:srgbClr val="000000"><a:alpha val="50000"/></a:srgbClr></a:innerShdw>';
  if (sh === 'outer') x += '<a:outerShdw blurRad="76200" dist="38100" dir="2700000" algn="tl" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="40000"/></a:srgbClr></a:outerShdw>';
  if (sh === 'persp') x += '<a:outerShdw blurRad="152400" dist="317500" dir="5400000" sx="90000" sy="-19000" rotWithShape="0"><a:srgbClr val="000000"><a:alpha val="15000"/></a:srgbClr></a:outerShdw>';
  if (fx.reflect) x += '<a:reflection blurRad="6350" stA="50000" endA="300" endPos="55000" dist="25400" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"/>';
  if (fx.soft > 0) x += `<a:softEdge rad="${Math.round(fx.soft * 12700)}"/>`;
  return x ? `<a:effectLst>${x}</a:effectLst>` : '';
};
const PH_TYPE = { title: 'title', subtitle: 'subTitle', body: 'body' };

/* ---------------- Charts as real chart parts (M17) ---------------- */

function chartData(csv) {
  const rows = String(csv || '').split(/\r?\n/).map((l) => l.split(/[,\t]/).map((c) => c.trim())).filter((r) => r.some(Boolean));
  if (!rows.length) return { categories: [], series: [] };
  const head = rows[0];
  const headed = head.slice(1).some((c) => c && !Number.isFinite(Number(c)));
  const body = headed ? rows.slice(1) : rows;
  const cols = Math.max(2, ...rows.map((r) => r.length));
  const series = [];
  for (let c = 1; c < cols && series.length < 8; c++) series.push({ name: headed ? head[c] || `Series ${c}` : `Series ${c}`, values: body.map((r) => { const v = Number(r[c]); return r[c] !== '' && r[c] != null && Number.isFinite(v) ? v : null; }) });
  return { categories: body.map((r, i) => r[0] || String(i + 1)), series };
}
const CHART_PALETTE = ['156082', 'E97132', '196B24', '0F9ED5', 'A02B93', '4EA72E', 'FFC000', '7F7F7F'];
/** A c:chartSpace part for a chart shape (values are written as literals, so no workbook is needed). */
export function chartXml(s, theme) {
  const kind = s.chart?.kind || 'column';
  const { categories, series } = chartData(s.data);
  const colors = [hex(theme.accent), hex(theme.accent2), ...CHART_PALETTE.slice(2)].map((c, i) => c || CHART_PALETTE[i]);
  const strLit = (list) => `<c:strLit><c:ptCount val="${list.length}"/>${list.map((v, i) => `<c:pt idx="${i}"><c:v>${xmlEsc(v)}</c:v></c:pt>`).join('')}</c:strLit>`;
  const numLit = (list) => `<c:numLit><c:formatCode>General</c:formatCode><c:ptCount val="${list.length}"/>${list.map((v, i) => (v == null ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join('')}</c:numLit>`;
  const fill = (c) => `<c:spPr><a:solidFill><a:srgbClr val="${c}"/></a:solidFill></c:spPr>`;
  const lineFill = (c) => `<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${c}"/></a:solidFill><a:round/></a:ln></c:spPr>`;
  const pie = kind === 'pie' || kind === 'doughnut';
  const list = pie ? series.slice(0, 1) : series;
  const ser = list.map((sr, i) => {
    const head = `<c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:v>${xmlEsc(sr.name)}</c:v></c:tx>`;
    if (pie) return `<c:ser>${head}${categories.map((_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/>${fill(colors[k % colors.length])}</c:dPt>`).join('')}<c:cat>${strLit(categories)}</c:cat><c:val>${numLit(sr.values)}</c:val></c:ser>`;
    if (kind === 'line') return `<c:ser>${head}${lineFill(colors[i % colors.length])}<c:marker><c:symbol val="none"/></c:marker><c:cat>${strLit(categories)}</c:cat><c:val>${numLit(sr.values)}</c:val><c:smooth val="0"/></c:ser>`;
    if (kind === 'scatter') return `<c:ser>${head}${lineFill(colors[i % colors.length])}<c:marker><c:symbol val="circle"/></c:marker><c:xVal>${numLit(categories.map((c, k) => (Number.isFinite(Number(c)) ? Number(c) : k + 1)))}</c:xVal><c:yVal>${numLit(sr.values)}</c:yVal><c:smooth val="0"/></c:ser>`;
    if (kind === 'area') return `<c:ser>${head}${fill(colors[i % colors.length])}<c:cat>${strLit(categories)}</c:cat><c:val>${numLit(sr.values)}</c:val></c:ser>`;
    return `<c:ser>${head}${fill(colors[i % colors.length])}<c:invertIfNegative val="0"/><c:cat>${strLit(categories)}</c:cat><c:val>${numLit(sr.values)}</c:val></c:ser>`;
  }).join('');
  const ax = (id, cross, pos, val, grid) => (val
    ? `<c:valAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/>${grid ? '<c:majorGridlines/>' : ''}<c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${cross}"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`
    : `<c:catAx><c:axId val="${id}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${pos}"/><c:numFmt formatCode="General" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="${cross}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`);
  const axIds = '<c:axId val="500000001"/><c:axId val="500000002"/>';
  let plot;
  if (kind === 'pie') plot = `<c:pieChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/></c:pieChart>`;
  else if (kind === 'doughnut') plot = `<c:doughnutChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/><c:holeSize val="55"/></c:doughnutChart>`;
  else if (kind === 'line') plot = `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}<c:marker val="1"/>${axIds}</c:lineChart>${ax(500000001, 500000002, 'b')}${ax(500000002, 500000001, 'l', true, true)}`;
  else if (kind === 'area') plot = `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${ser}${axIds}</c:areaChart>${ax(500000001, 500000002, 'b')}${ax(500000002, 500000001, 'l', true, true)}`;
  else if (kind === 'scatter') plot = `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser}${axIds}</c:scatterChart>${ax(500000001, 500000002, 'b', true)}${ax(500000002, 500000001, 'l', true, true)}`;
  else plot = `<c:barChart><c:barDir val="${kind === 'bar' ? 'bar' : 'col'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${ser}<c:gapWidth val="150"/>${axIds}</c:barChart>${ax(500000001, 500000002, kind === 'bar' ? 'l' : 'b')}${ax(500000002, 500000001, kind === 'bar' ? 'b' : 'l', true, true)}`;
  const title = s.chart?.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="1400" b="0"/><a:t>${xmlEsc(s.chart.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>` : '';
  const legend = s.chart?.legend !== false ? '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>' : '';
  return `${XML_HEAD}<c:chartSpace xmlns:c="${NS_C}" xmlns:a="${NS_A}" xmlns:r="${NS_R}"><c:date1904 val="0"/><c:lang val="en-US"/><c:roundedCorners val="0"/><c:chart>${title}<c:autoTitleDeleted val="${title ? 0 : 1}"/><c:plotArea><c:layout/>${plot}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1200"/></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr></c:chartSpace>`;
}

/* ---------------- Preserved objects ---------------- */

/** Rewrite a preserved object's relationship ids in one pass (old → new). */
function remapRelIds(xml, prefixes, map) {
  if (!prefixes.length || !Object.keys(map).length) return xml;
  const re = new RegExp(`(\\s(?:${prefixes.join('|')}):[A-Za-z]+=")([^"]*)(")`, 'g');
  return xml.replace(re, (m, a, v, b) => (map[v] ? `${a}${map[v]}${b}` : m));
}
/** Move / resize a preserved object: every off/ext pair is mapped from its old box to the new one. */
function placeXml(xml, s) {
  const o = s.orig;
  if (!o) return xml;
  const X = E(s.x); const Y = E(s.y); const W = Math.max(1, E(s.w)); const H = Math.max(1, E(s.h));
  if (X === o.x && Y === o.y && W === o.cx && H === o.cy) return xml;
  const kx = o.cx ? W / o.cx : 1; const ky = o.cy ? H / o.cy : 1;
  return xml.replace(/(<\w+:off\s+x=")(-?\d+)("\s+y=")(-?\d+)(")/g, (m, a, x, b, y, c) => `${a}${Math.round(X + (Number(x) - o.x) * kx)}${b}${Math.round(Y + (Number(y) - o.y) * ky)}${c}`)
    .replace(/(<\w+:ext\s+cx=")(\d+)("\s+cy=")(\d+)(")/g, (m, a, cx, b, cy, c) => `${a}${Math.round(Number(cx) * kx)}${b}${Math.round(Number(cy) * ky)}${c}`);
}
/** Declare the namespaces a preserved element uses on the element itself (it came from another part). */
function withNamespaces(xml, ns) {
  const m = /^<([\w:.-]+)/.exec(xml);
  if (!m) return xml;
  const end = xml.indexOf('>');
  const startTag = xml.slice(0, end);
  const decl = Object.entries(ns || {}).filter(([p, u]) => p && p !== 'xml' && u && !new RegExp(`\\sxmlns:${p}=`).test(startTag) && new RegExp(`[<\\s"]${p}:`).test(xml)).map(([p, u]) => ` xmlns:${p}="${xmlEsc(u)}"`).join('');
  const selfClose = startTag.endsWith('/');
  return `${selfClose ? startTag.slice(0, -1) : startTag}${decl}${selfClose ? '/' : ''}${xml.slice(end)}`;
}

/* ---------------- The writer ---------------- */

/** A placeholder rectangle (dashed outline, a label) used when an object can't be written as itself. */
function boxXml(s, sid, label, theme, hl = '') {
  const shape = { ...s, kind: 'shape', html: `<p>${xmlEsc(label)}</p>`, text: { size: 14, color: '#404040', align: 'center', valign: 'middle' } };
  return `<p:sp><p:nvSpPr><p:cNvPr id="${sid}" name="${xmlEsc(s.name || label)}" descr="${xmlEsc(s.alt || label)}">${hl}</p:cNvPr><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrmXml(s)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val="F2F2F2"/></a:solidFill><a:ln w="12700"><a:solidFill><a:srgbClr val="A6A6A6"/></a:solidFill><a:prstDash val="dash"/></a:ln></p:spPr>${txBodyXml(shape, theme)}</p:sp>`;
}

/**
 * Write a list of shapes (consecutive members of a group become one <p:grpSp>). `ctx` holds the part being
 * written, its relationships and helpers for media, links and ids.
 */
async function shapesXml(list, ctx) {
  let out = '';
  for (let i = 0; i < list.length; i += 1) {
    const s = list[i];
    if (s.group) {
      let j = i;
      while (j + 1 < list.length && list[j + 1].group === s.group) j += 1;
      const members = list.slice(i, j + 1);
      if (members.length > 1) {
        const gid = ctx.nextId();
        const inner = await shapesXml(members.map((m) => ({ ...m, group: undefined })), ctx);
        const x1 = Math.min(...members.map((m) => m.x)); const y1 = Math.min(...members.map((m) => m.y));
        const x2 = Math.max(...members.map((m) => m.x + m.w)); const y2 = Math.max(...members.map((m) => m.y + m.h));
        const box = `<a:off x="${E(x1)}" y="${E(y1)}"/><a:ext cx="${E(x2 - x1)}" cy="${E(y2 - y1)}"/>`;
        out += `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="${gid}" name="Group ${gid}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm>${box}<a:chOff x="${E(x1)}" y="${E(y1)}"/><a:chExt cx="${E(x2 - x1)}" cy="${E(y2 - y1)}"/></a:xfrm></p:grpSpPr>${inner}</p:grpSp>`;
        i = j;
        continue;
      }
    }
    out += await shapeXml(s, ctx);
  }
  return out;
}

async function shapeXml(s, ctx) {
  const { theme, rels } = ctx;
  if (s.kind === 'media' && s.media !== 'online' && !s.src) return '';
  const sid = ctx.nextId();
  ctx.spids.set(s.id, { sid, sp: s.kind === 'text' || s.kind === 'shape' });
  const name = xmlEsc(s.name ? s.name : s.ph === 'title' ? `Title ${sid}` : s.kind === 'image' ? `Picture ${sid}` : s.kind === 'line' ? `Connector ${sid}` : s.kind === 'text' ? `TextBox ${sid}` : `${GEOMS[s.geom] || 'Shape'} ${sid}`);
  const hl = ctx.shapeLink(s);
  const descr = xmlEsc(s.alt || '');

  if (s.kind === 'ext') {
    const src = s.pkg ? await ctx.pkgOf(s.pkg) : null;
    let xml = s.xml || '';
    const map = {};
    let ok = !!xml;
    for (const [old, r] of Object.entries(s.rels || {})) {
      if (!ok) break;
      if (r.external) { map[old] = rels.add(r.type, r.target, true); continue; }
      if (/\/(slide)$/.test(r.type)) { const to = ctx.slidePathOfOrig(r.target, s.pkg); map[old] = rels.add(RT.slide, relTarget(ctx.part, to || ctx.firstSlide)); continue; }
      if (!src || !(await copyPart(ctx.pkg, src, r.target, { slidePathOfOrig: (p) => ctx.slidePathOfOrig(p, s.pkg) }))) { ok = false; break; }
      map[old] = rels.add(r.type, relTarget(ctx.part, r.target));
    }
    if (!ok) return boxXml(s, sid, `${s.label || 'Object'} (not available)`, theme);
    xml = remapRelIds(xml, s.relPrefixes || ['r'], map);
    xml = placeXml(xml, s);
    xml = xml.replace(/(<\w+:cNvPr\b[^>]*?\sid=")(\d+)(")/g, `$1${sid}$3`);
    return withNamespaces(xml, s.ns);
  }
  if (s.kind === 'chart') {
    const path = ctx.pkg.unique('ppt/charts/wdchart', 'xml');
    ctx.pkg.add(path, chartXml(s, theme), CT.chart);
    const rid = rels.add(RT.chart, relTarget(ctx.part, path));
    return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${sid}" name="${xmlEsc(s.name || `Chart ${sid}`)}" descr="${descr}"${s.hidden ? ' hidden="1"' : ''}/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${E(s.x)}" y="${E(s.y)}"/><a:ext cx="${E(s.w)}" cy="${E(s.h)}"/></p:xfrm><a:graphic><a:graphicData uri="${NS_C}"><c:chart xmlns:c="${NS_C}" r:id="${rid}"/></a:graphicData></a:graphic></p:graphicFrame>`;
  }
  if (s.kind === 'smartart') {
    // SmartArt is written as a picture of itself (made now if it was never drawn), never dropped.
    let png = s.png;
    if (!png && ctx.opts.graphicImage) png = await ctx.opts.graphicImage(s).catch(() => null);
    if (png) return shapeXml({ ...s, id: `${s.id}`, kind: 'image', src: png, alt: s.alt || 'SmartArt' }, { ...ctx, nextId: () => sid });
    return txShape({ ...s, kind: 'text', html: `<ul>${(s.items || []).map((t) => `<li>${xmlEsc(t)}</li>`).join('')}</ul>`, text: { size: 18 } }, sid, name, descr, hl, ctx);
  }
  if (s.kind === 'zoom') {
    const target = ctx.deck.slides.find((x) => x.id === s.slideId);
    const jump = target ? `<a:hlinkClick r:id="${rels.add(RT.slide, relTarget(ctx.part, ctx.slidePathOf(target.id)))}" action="ppaction://hlinksldjump"/>` : '';
    const png = target && ctx.opts.slideImage ? await ctx.opts.slideImage(target).catch(() => null) : null;
    if (png) return shapeXml({ ...s, kind: 'image', src: png, link: null, alt: s.alt || `Slide Zoom: ${ctx.titleOf(target)}`, line: s.line }, { ...ctx, nextId: () => sid, shapeLink: () => jump });
    return boxXml(s, sid, target ? `Slide ${ctx.deck.slides.indexOf(target) + 1}: ${ctx.titleOf(target) || 'Slide Zoom'}` : 'Slide Zoom', theme, jump);
  }
  if (s.kind === 'image') {
    const m = await ctx.media(s.src, 'image');
    if (!m) return boxXml(s, sid, s.alt || 'Picture', theme, hl);
    const adj = s.adj || {};
    const blipFx = `${s.alpha != null && s.alpha < 1 ? `<a:alphaModFix amt="${Math.round(s.alpha * 100000)}"/>` : ''}${adj.recolor === 'gray' || adj.recolor === 'bw' ? '<a:grayscl/>' : ''}${adj.bright || adj.contrast ? `<a:lum bright="${Math.round((adj.bright || 0) * 1000)}" contrast="${Math.round((adj.contrast || 0) * 1000)}"/>` : ''}`;
    const c = validCrop(s.crop);
    const crop = c ? `<a:srcRect l="${Math.round(c.l * 100000)}" t="${Math.round(c.t * 100000)}" r="${Math.round(c.r * 100000)}" b="${Math.round(c.b * 100000)}"/>` : '';
    return `<p:pic><p:nvPicPr><p:cNvPr id="${sid}" name="${name}" descr="${descr}"${s.hidden ? ' hidden="1"' : ''}>${hl}</p:cNvPr><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${m.rid}">${blipFx}</a:blip>${crop}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrmXml(s)}<a:prstGeom prst="${PRST[s.mask] || 'rect'}"><a:avLst/></a:prstGeom>${s.line && s.line !== 'none' ? lineXml(s.line) : ''}${fxXml(s)}</p:spPr></p:pic>`;
  }
  if (s.kind === 'media') {
    if (s.media === 'online') {
      const url = validUrl(s.src);
      const link = url ? `<a:hlinkClick r:id="${rels.add(RT.hyperlink, url, true)}"/>` : '';
      return boxXml(s, sid, `Online video: ${s.title || s.alt || url || ''}`, theme, link);
    }
    const audio = s.media === 'audio';
    const file = await ctx.media(s.src, audio ? 'audio' : 'video');
    if (!file) return boxXml(s, sid, `${audio ? 'Audio' : 'Video'}: ${s.title || ''} (not available)`, theme);
    const linkRid = rels.add(audio ? RT.audio : RT.video, file.target);
    const embedRid = rels.add(RT.media, file.target);
    const poster = await ctx.media(s.poster || null, 'image', () => posterPng(audio ? 'audio' : 'video'), audio ? 'audio-poster' : 'video-poster');
    ctx.mediaNodes.push({ spid: sid, kind: audio ? 'audio' : 'video', narration: !!s.narration, autoplay: !!s.autoplay && !s.narration });
    return `<p:pic><p:nvPicPr><p:cNvPr id="${sid}" name="${xmlEsc(s.name || s.title || (audio ? 'Audio' : 'Video'))}" descr="${descr}"${s.hidden ? ' hidden="1"' : ''}><a:hlinkClick r:id="" action="ppaction://media"/></p:cNvPr><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr><a:${audio ? 'audioFile' : 'videoFile'} r:link="${linkRid}"/><p:extLst><p:ext uri="{DAA4B4D4-6D71-4841-9C94-3DE7FCFB9230}"><p14:media xmlns:p14="${NS_P14}" r:embed="${embedRid}"/></p:ext></p:extLst></p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="${poster.rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrmXml(s)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
  }
  if (s.kind === 'ink') {
    const st = s.stroke || { pts: [] };
    const kx = s.w / (s.vw || s.w || 1); const ky = s.h / (s.vh || s.h || 1);
    const pts = st.pts.map(([x, y]) => [E(x * kx), E(y * ky)]);
    if (pts.length < 2) return '';
    const path = `<a:moveTo><a:pt x="${pts[0][0]}" y="${pts[0][1]}"/></a:moveTo>${pts.slice(1).map(([x, y]) => `<a:lnTo><a:pt x="${x}" y="${y}"/></a:lnTo>`).join('')}`;
    const alpha = st.pen === 'highlighter' ? '<a:alpha val="50000"/>' : '';
    return `<p:sp><p:nvSpPr><p:cNvPr id="${sid}" name="Ink ${sid}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrmXml(s)}<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/><a:pathLst><a:path w="${Math.max(1, E(s.w))}" h="${Math.max(1, E(s.h))}" fill="none">${path}</a:path></a:pathLst></a:custGeom><a:noFill/><a:ln w="${Math.round((st.w || 2) * 12700)}" cap="rnd"><a:solidFill><a:srgbClr val="${hex(st.color) || '000000'}">${alpha}</a:srgbClr></a:solidFill><a:round/></a:ln></p:spPr></p:sp>`;
  }
  if (s.kind === 'line') {
    const l = s.line && s.line !== 'none' ? s.line : { color: theme.accent, w: 2 };
    const arrow = s.arrow || (s.geom === 'arrow' ? 'end' : null);
    const tail = `${arrow === 'start' || arrow === 'both' ? '<a:headEnd type="triangle"/>' : ''}${arrow === 'end' || arrow === 'both' ? '<a:tailEnd type="triangle"/>' : ''}`;
    return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${sid}" name="${name}" descr="${descr}"${s.hidden ? ' hidden="1"' : ''}>${hl}</p:cNvPr><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrmXml(s)}<a:prstGeom prst="line"><a:avLst/></a:prstGeom><a:ln w="${Math.round((l.w || 2) * 12700)}"><a:solidFill><a:srgbClr val="${hex(l.color) || '000000'}"/></a:solidFill>${l.dash && l.dash !== 'solid' ? `<a:prstDash val="${l.dash === 'dot' ? 'sysDot' : 'dash'}"/>` : ''}${tail}</a:ln></p:spPr></p:cxnSp>`;
  }
  // A text box holding just a table is written as a real PowerPoint table.
  if (s.kind === 'text' && typeof DOMParser !== 'undefined' && /^<table[\s>][\s\S]*<\/table>$/i.test((s.html || '').trim())) {
    const t = new DOMParser().parseFromString(`<body>${s.html}</body>`, 'text/html').querySelector('table');
    const x = t && tableFrameXml(t, s, theme, { sid, name, E, sizePt: textDefaults(s, theme).size });
    if (x) return x;
  }
  return txShape(s, sid, name, descr, hl, ctx);
}

function txShape(s, sid, name, descr, hl, ctx) {
  const { theme } = ctx;
  const isText = s.kind === 'text';
  const vf = validFill(s.fill);
  const alphaX = s.alpha != null && s.alpha < 1 ? `<a:alpha val="${Math.round(s.alpha * 100000)}"/>` : '';
  const clr = (c) => `<a:srgbClr val="${hex(c) || '156082'}">${alphaX}</a:srgbClr>`;
  const fill = vf?.type === 'gradient' ? `<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0">${clr(vf.c1)}</a:gs><a:gs pos="100000">${clr(vf.c2)}</a:gs></a:gsLst><a:lin ang="${ooxmlAngle(vf.angle)}" scaled="0"/></a:gradFill>`
    : vf && vf !== 'none' ? `<a:solidFill>${clr(vf)}</a:solidFill>` : isText || vf === 'none' ? '<a:noFill/>' : `<a:solidFill>${clr(theme.accent)}</a:solidFill>`;
  const ln = isText ? (s.line && s.line !== 'none' ? lineXml(s.line) : '<a:ln><a:noFill/></a:ln>') : lineXml(s.line, s.line === undefined ? { color: theme.accent, w: 1 } : null);
  const ph = s.ph && PH_TYPE[s.ph] && !ctx.noPh ? `<p:ph type="${PH_TYPE[s.ph]}"${s.ph === 'title' ? '' : ` idx="${/^\d+$/.test(String(s.phIdx || '')) ? s.phIdx : ctx.phIdx(s)}"`}/>` : '';
  const geom = s.custGeom ? s.custGeom : `<a:prstGeom prst="${PRST[s.geom] || (s.prst && /^[A-Za-z0-9]+$/.test(s.prst) ? s.prst : 'rect')}">${s.avLst || '<a:avLst/>'}</a:prstGeom>`;
  return `<p:sp><p:nvSpPr><p:cNvPr id="${sid}" name="${name}" descr="${descr}"${s.hidden ? ' hidden="1"' : ''}>${hl}</p:cNvPr><p:cNvSpPr${isText && !ph ? ' txBox="1"' : ''}/><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${xfrmXml(s)}${geom}${fill}${ln}${fxXml(s)}</p:spPr>${txBodyXml(s, theme, ctx.textLink)}</p:sp>`;
}

const spTreeOpen = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const bgFillXml = async (b, theme, mediaOf) => {
  if (!b) return null;
  if (typeof b === 'string') return `<a:solidFill><a:srgbClr val="${hex(b) || 'FFFFFF'}"/></a:solidFill>`;
  if (b.type === 'gradient') return `<a:gradFill rotWithShape="1"><a:gsLst><a:gs pos="0"><a:srgbClr val="${hex(b.c1)}"/></a:gs><a:gs pos="100000"><a:srgbClr val="${hex(b.c2)}"/></a:gs></a:gsLst><a:lin ang="${ooxmlAngle(b.angle)}" scaled="0"/></a:gradFill>`;
  if (b.type === 'image') { const m = await mediaOf(b.src, 'image'); if (m) return `<a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${m.rid}"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill>`; }
  return `<a:solidFill><a:srgbClr val="${hex(theme.bg) || 'FFFFFF'}"/></a:solidFill>`;
};

/** The generated theme part. */
function themePart(theme) {
  const clr = (name, v) => `<a:${name}><a:srgbClr val="${hex(v)}"/></a:${name}>`;
  const ln = (wd) => `<a:ln w="${wd}" cap="flat" cmpd="sng" algn="ctr"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/><a:miter lim="800000"/></a:ln>`;
  return `${XML_HEAD}<a:theme xmlns:a="${NS_A}" name="${xmlEsc(theme.name)}"><a:themeElements><a:clrScheme name="${xmlEsc(theme.name)}"><a:dk1><a:srgbClr val="${hex(theme.title === '#FFFFFF' ? '#000000' : theme.title)}"/></a:dk1><a:lt1><a:srgbClr val="FFFFFF"/></a:lt1>${clr('dk2', '#0E2841')}${clr('lt2', '#E8E8E8')}${clr('accent1', theme.accent)}${clr('accent2', theme.accent2)}${clr('accent3', '#196B24')}${clr('accent4', '#0F9ED5')}${clr('accent5', '#A02B93')}${clr('accent6', '#4EA72E')}${clr('hlink', '#467886')}${clr('folHlink', '#96607D')}</a:clrScheme><a:fontScheme name="${xmlEsc(theme.name)}"><a:majorFont><a:latin typeface="${xmlEsc(theme.heading)}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${xmlEsc(theme.body)}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst>${ln(6350)}${ln(12700)}${ln(19050)}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}
const CLRMAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"';
const LAYOUT_TYPE = { title: 'title', content: 'obj', section: 'secHead', two: 'twoObj', comparison: 'twoTxTwoObj', titleOnly: 'titleOnly', blank: 'blank' };
const phSp = (id, name, type, idx, box) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${xmlEsc(name)}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${idx != null ? ` idx="${idx}"` : ''}/></p:nvPr></p:nvSpPr><p:spPr>${box ? `<a:xfrm><a:off x="${E(box.x)}" y="${E(box.y)}"/><a:ext cx="${E(box.w)}" cy="${E(box.h)}"/></a:xfrm>` : ''}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;

/** Placeholder index of a body / subtitle placeholder on its layout (the n-th non-title placeholder). */
function phIndexer(slide) {
  const others = slide.shapes.filter((x) => x.ph && x.ph !== 'title');
  return (s) => Math.max(1, others.indexOf(s) + 1);
}

/**
 * Date, footer and slide number as PowerPoint's own placeholders (with live fields). On a layout of the opened file
 * that has the placeholder, it is used as it is (position and style from the layout); else it is placed here.
 */
function hfXml(s, ctx, onOwnLayout) {
  const sid = ctx.nextId();
  const name = { dt: 'Date Placeholder', ftr: 'Footer Placeholder', sldNum: 'Slide Number Placeholder' }[s.hfType];
  const idx = s.hfIdx || { dt: '10', ftr: '11', sldNum: '12' }[s.hfType];
  const xf = onOwnLayout && s.hfIdx ? '' : xfrmXml(s);
  return `<p:sp><p:nvSpPr><p:cNvPr id="${sid}" name="${name} ${sid}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${s.hfType}" sz="quarter" idx="${idx}"/></p:nvPr></p:nvSpPr><p:spPr>${xf}</p:spPr>${txBodyXml(s, ctx.theme)}</p:sp>`;
}

/**
 * Move and scale a part's drawing (file px → deck px: x · k + ox): positions, sizes, text sizes and line widths.
 * Group child coordinates move the same way, so groups keep their contents in place.
 */
export function placePartXml(xml, { k, ox = 0, oy = 0 }) {
  const X = (v) => Math.round(Number(v) * k + ox * EMU); const Y = (v) => Math.round(Number(v) * k + oy * EMU); const S = (v) => Math.round(Number(v) * k);
  return xml.replace(/(<a:(?:off|chOff)\s+x=")(-?\d+)("\s+y=")(-?\d+)(")/g, (m, a, x, b, y, c) => `${a}${X(x)}${b}${Y(y)}${c}`)
    .replace(/(<a:(?:ext|chExt)\s+cx=")(\d+)("\s+cy=")(\d+)(")/g, (m, a, cx, b, cy, c) => `${a}${S(cx)}${b}${S(cy)}${c}`)
    .replace(/(<a:(?:defRPr|rPr|endParaRPr)\b[^>]*?\ssz=")(\d+)(")/g, (m, a, v, c) => `${a}${Math.max(100, Math.round((Number(v) * k) / 50) * 50)}${c}`)
    .replace(/(<a:ln\b[^>]*?\sw=")(\d+)(")/g, (m, a, v, c) => `${a}${S(v)}${c}`);
}

/** Speaker notes slide: the formatted notes from the file while they are unchanged, else the plain text. */
const flat = (x) => String(x || '').replace(/\s+/g, ' ').trim();
function notesXml(text, html, theme) {
  if (html && theme && flat(htmlToText(html)) === flat(text)) {
    const body = txBodyXml({ kind: 'text', html, text: { size: 12, color: '#000000' } }, theme).replace(/<a:bodyPr\b[^>]*>[\s\S]*?<\/a:bodyPr>/, '<a:bodyPr/>');
    return notesXml('', null).replace(/<p:txBody><a:bodyPr\/><a:lstStyle\/>[\s\S]*?<\/p:txBody>/, () => body);
  }
  const paras = String(text).split(/\r?\n/).map((l) => (l ? `<a:p><a:r><a:rPr lang="en-US" dirty="0"/><a:t>${xmlEsc(l)}</a:t></a:r></a:p>` : '<a:p><a:endParaRPr lang="en-US" dirty="0"/></a:p>')).join('');
  return `${XML_HEAD}<p:notes ${NS}><p:cSld>${spTreeOpen}<p:sp><p:nvSpPr><p:cNvPr id="2" name="Slide Image Placeholder 1"/><p:cNvSpPr><a:spLocks noGrp="1" noRot="1" noChangeAspect="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldImg"/></p:nvPr></p:nvSpPr><p:spPr/></p:sp><p:sp><p:nvSpPr><p:cNvPr id="3" name="Notes Placeholder 2"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="body" idx="1"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/>${paras || '<a:p><a:endParaRPr lang="en-US"/></a:p>'}</p:txBody></p:sp></p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:notes>`;
}
function notesMasterXml() {
  const img = { x: 1143000, y: 685800, cx: 4572000, cy: 3429000 }; const body = { x: 685800, y: 4400550, cx: 5486400, cy: 3600450 };
  const ph = (id, n, type, idx, b) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${n}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${idx ? ` idx="${idx}"` : ''}/></p:nvPr></p:nvSpPr><p:spPr><a:xfrm><a:off x="${b.x}" y="${b.y}"/><a:ext cx="${b.cx}" cy="${b.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>${type === 'body' ? '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody>' : ''}</p:sp>`;
  return `${XML_HEAD}<p:notesMaster ${NS}><p:cSld><p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>${spTreeOpen}${ph(2, 'Slide Image Placeholder 1', 'sldImg', 2, img)}${ph(3, 'Notes Placeholder 2', 'body', 3, body)}</p:spTree></p:cSld><p:clrMap ${CLRMAP}/><p:notesStyle><a:lvl1pPr marL="0" algn="l" defTabSz="914400" rtl="0" eaLnBrk="1" latinLnBrk="0" hangingPunct="1"><a:defRPr sz="1200" kern="1200"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="+mn-lt"/><a:ea typeface="+mn-ea"/><a:cs typeface="+mn-cs"/></a:defRPr></a:lvl1pPr></p:notesStyle></p:notesMaster>`;
}

/** Comments of all slides in the legacy format (with replies as threaded comments). Returns { authorsXml, perSlide: Map(slideIndex → xml) }. */
function commentsParts(deck, posOf) {
  const authors = new Map(); // name → { id, last }
  const authorOf = (name) => { const k = String(name || 'Unknown'); if (!authors.has(k)) authors.set(k, { id: authors.size, last: 0 }); return authors.get(k); };
  const per = new Map();
  const dt = (at) => new Date(Number(at) || Date.now()).toISOString().replace(/Z$/, '');
  const WD = '{9C5F8C0E-2D6B-4F7A-9B1E-6A0D3C4B5A21}';
  deck.slides.forEach((sl, i) => {
    const list = sl.comments || [];
    if (!list.length) return;
    const items = [];
    for (const c of list) {
      const a = authorOf(c.author); a.last += 1; const idx = a.last;
      const pos = posOf(sl, c);
      const state = `<p:ext uri="${WD}"><wd:state xmlns:wd="urn:workdrive:comments"${c.resolved ? ' resolved="1"' : ''}${c.shapeId ? ` shape="${xmlEsc(c.shapeId)}"` : ''}/></p:ext>`;
      items.push(`<p:cm authorId="${a.id}" dt="${dt(c.at)}" idx="${idx}"><p:pos x="${pos.x}" y="${pos.y}"/><p:text>${xmlEsc(c.text)}</p:text><p:extLst>${state}</p:extLst></p:cm>`);
      for (const r of c.replies || []) {
        const ra = authorOf(r.author); ra.last += 1;
        items.push(`<p:cm authorId="${ra.id}" dt="${dt(r.at)}" idx="${ra.last}"><p:pos x="${pos.x}" y="${pos.y}"/><p:text>${xmlEsc(r.text)}</p:text><p:extLst><p:ext uri="{C676402C-5697-4E1C-873F-D02D1690AC5C}"><p15:threadingInfo xmlns:p15="${NS_P15}" timeZoneBias="0"><p15:parentCm authorId="${a.id}" idx="${idx}"/></p15:threadingInfo></p:ext></p:extLst></p:cm>`);
      }
    }
    per.set(i, `${XML_HEAD}<p:cmLst ${NS}>${items.join('')}</p:cmLst>`);
  });
  if (!authors.size) return null;
  const authorsXml = `${XML_HEAD}<p:cmAuthorLst ${NS}>${[...authors].map(([n, a]) => `<p:cmAuthor id="${a.id}" name="${xmlEsc(n)}" initials="${xmlEsc(n.split(/\s+/).map((x) => x[0] || '').join('').slice(0, 3).toUpperCase())}" lastIdx="${a.last}" clrIdx="${a.id % 8}"/>`).join('')}</p:cmAuthorLst>`;
  return { authorsXml, per };
}

/**
 * Build a real PowerPoint (.pptx) file. Resolves to a Blob. Options (browser): slideImage(slide) → data URL of a
 * picture of the slide (for Slide Zoom), graphicImage(shape) → data URL (SmartArt never drawn yet).
 */
/** The most a deck's media may add up to for saving as .pptx (the file is built in the browser's memory). */
export const MAX_EXPORT_BYTES = 1024 * 1024 * 1024;
/** Bytes of media a deck would write (stored media, the original file, and embedded data: pictures / sounds). */
export async function deckMediaSize(deck) {
  let total = 0;
  for (const ref of deckMediaRefs(deck)) total += (await mediaBlob(ref).catch(() => null))?.size || 0;
  const seen = new Set();
  const data = (v) => { if (typeof v === 'string' && v.startsWith('data:') && !seen.has(v)) { seen.add(v); total += Math.round(v.length * 0.75); } };
  const shapes = (list) => (list || []).forEach((x) => { data(x.src); data(x.poster); data(x.png); data(x.preview); });
  (deck.slides || []).forEach((sl) => { shapes(sl.shapes); data(sl.bg?.src); data(sl.narration); });
  shapes(deck.master?.shapes); data(deck.master?.bg?.src);
  return total;
}

export async function deckToPptx(deckIn, opts = {}) {
  const deck = normalizeDeck(deckIn);
  const mediaTotal = await deckMediaSize(deck);
  if (mediaTotal > MAX_EXPORT_BYTES) {
    throw new Error(t('This presentation’s pictures, videos and audio add up to {mb} MB — more than the {max} MB that can be saved as a PowerPoint file here. Remove or shorten some videos, then try again.', { mb: Math.round(mediaTotal / 1024 / 1024), max: MAX_EXPORT_BYTES / 1024 / 1024 }));
  }
  const theme = themeOf(deck);
  const { w, h } = SIZES[deck.size];
  const pkg = new Package();
  // The original file (opened .pptx) and any package an object was copied from (Reuse Slides).
  const pkgs = new Map();
  const pkgOf = async (ref) => {
    if (!ref) return null;
    if (!pkgs.has(ref)) pkgs.set(ref, (async () => { const b = await mediaBlob(ref); return b ? openPackage(b) : null; })().catch(() => null));
    return pkgs.get(ref);
  };
  const orig = deck.pkg?.ref ? await pkgOf(deck.pkg.ref) : null;
  const slidePath = new Map(deck.slides.map((s, i) => [s.id, `ppt/slides/slide${i + 1}.xml`]));
  const slidePathOf = (id) => slidePath.get(id) || slidePath.get(deck.slides[0].id);
  const slidePathOfOrig = (p, ref) => { const s = deck.slides.find((x) => x.src === p && (!ref || x.srcPkg === ref)); return s ? slidePath.get(s.id) : null; };
  const firstSlide = slidePath.get(deck.slides[0].id);
  const titleOf = (sl) => deckToSlides({ slides: [sl] })[0]?.title || '';

  // Media: each distinct source is written once.
  const written = new Map(); // src key → part path
  const mediaFor = (part, rels) => async (src, kind, make, genKey = kind) => {
    let key = src; let data = null; let ext = null;
    if (!src && make) { key = `gen:${genKey}`; }
    if (!written.has(key)) {
      if (src) { const m = await mediaBytes(src).catch(() => null); if (m) { data = m.data; ext = extOfMime(m.mime) || (kind === 'image' ? 'png' : kind === 'audio' ? 'm4a' : 'mp4'); } }
      if (!data && make) { data = make(); ext = 'png'; }
      if (!data) return null;
      const path = pkg.unique(`ppt/media/${kind === 'image' ? 'wdimage' : 'wdmedia'}`, ext);
      pkg.add(path, data, MEDIA_TYPES[ext] || 'application/octet-stream');
      written.set(key, path);
    }
    const target = relTarget(part, written.get(key));
    return { rid: rels.add(kind === 'image' ? RT.image : kind === 'audio' ? RT.audio : RT.video, target), target };
  };

  /* ----- Masters, layouts and themes ----- */
  const masters = []; // { path, id }
  const layoutFor = new Map(); // layout key → layout path (generated) / type → path (original)
  let presTheme = null;
  let origPres = null;
  if (orig) {
    origPres = await orig.xml('ppt/presentation.xml');
    const pr = await orig.rels('ppt/presentation.xml');
    const byId = new Map(pr.map((r) => [r.id, r]));
    const mList = origPres?.getElementsByTagNameNS(NS_P, 'sldMasterId') || [];
    for (const m of mList) {
      const r = byId.get(m.getAttributeNS(NS_R, 'id'));
      if (r && await copyPart(pkg, orig, r.target, { slidePathOfOrig: (p) => slidePathOfOrig(p, deck.pkg.ref) })) masters.push({ path: r.target, id: m.getAttribute('id') });
    }
    const themeRel = pr.find((r) => /\/theme$/.test(r.type));
    if (themeRel && await copyPart(pkg, orig, themeRel.target)) presTheme = themeRel.target;
    for (const kind of ['tableStyles', 'viewProps']) { const r = pr.find((x) => x.type.endsWith(`/${kind}`)); if (r) await copyPart(pkg, orig, r.target); }
    // layouts by type, from the first master on
    for (const m of masters) {
      for (const r of await orig.rels(m.path)) {
        if (!/\/slideLayout$/.test(r.type)) continue;
        const t = (await orig.xml(r.target))?.documentElement?.getAttribute('type') || 'cust';
        if (!layoutFor.has(t)) layoutFor.set(t, r.target);
      }
    }
  }
  // The opened file's masters and layouts are in the file's own coordinates; the slides are written at this deck's
  // size. Where the two differ (a 10 × 5.625 in deck, or after Slide Size), masters and layouts are moved and scaled
  // the same way the slides were, so their logos, placeholders and text sizes still line up.
  if (orig) {
    let place = deck.pkg.place;
    if (!place) { const sz = desc(origPres, NS_P, 'sldSz'); const cx = Number(sz?.getAttribute('cx')) || 0; place = cx ? { k: w / (cx / EMU), ox: 0, oy: 0 } : null; }
    if (place && (Math.abs(place.k - 1) > 1e-6 || place.ox || place.oy)) {
      for (const [path, part] of [...pkg.parts]) {
        if (!/^ppt\/(slideMasters|slideLayouts)\/[^/]+\.xml$/.test(path)) continue;
        pkg.add(path, placePartXml(new TextDecoder().decode(part.data), place), part.type);
      }
    }
  }
  const masterShapes = (deck.master?.shapes || []).filter((x) => !x.fromPkg); // hidden ones are written with hidden="1" (shapeXml), so PowerPoint can show them again
  if (!masters.length) {
    // Generated master: theme decoration, the Slide Master's own objects, placeholders and the text styles.
    const mp = 'ppt/slideMasters/slideMaster1.xml';
    const tp = 'ppt/theme/theme1.xml';
    pkg.add(tp, themePart(theme), CT.theme);
    presTheme = tp;
    const mrels = pkg.relsOf(mp);
    const keys = Object.keys(LAYOUTS);
    keys.forEach((k, i) => {
      const lp = `ppt/slideLayouts/slideLayout${i + 1}.xml`;
      mrels.add(RT.slideLayout, relTarget(mp, lp));
      layoutFor.set(k, lp);
      const kx = w / 1280;
      let pi = 0;
      const phs = LAYOUTS[k].phs.map((p, j) => phSp(j + 2, `${p.ph} ${j + 1}`, PH_TYPE[p.ph] === 'title' && k === 'title' ? 'ctrTitle' : PH_TYPE[p.ph], p.ph === 'title' ? null : (pi += 1), { x: p.x * kx, y: p.y, w: p.w * kx, h: p.h })).join('');
      pkg.add(lp, `${XML_HEAD}<p:sldLayout ${NS} type="${LAYOUT_TYPE[k]}" preserve="1"><p:cSld name="${xmlEsc(LAYOUTS[k].name)}">${spTreeOpen}${phs}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`, CT.slideLayout);
      pkg.relsOf(lp).add(RT.slideMaster, relTarget(lp, mp));
    });
    mrels.add(RT.theme, relTarget(mp, tp));
    let mid = 2;
    const ctx = makeCtx(mp, mrels, { noPh: true });
    const decor = await shapesXml(themeDecor(theme, deck).map((s, i) => ({ ...s, id: `deco${i}`, name: `Decoration ${i + 1}` })), ctx);
    const own = await shapesXml(masterShapes, ctx);
    mid = ctx.lastId() + 1;
    const mBg = await bgFillXml(validBg(deck.master?.bg) || theme.bg, theme, mediaFor(mp, mrels));
    const phs = `${phSp(mid, 'Title Placeholder 1', 'title', null, { x: 88 * (w / 1280), y: 38, w: 1104 * (w / 1280), h: 130 })}${phSp(mid + 1, 'Text Placeholder 2', 'body', 1, { x: 88 * (w / 1280), y: 190, w: 1104 * (w / 1280), h: 460 })}`;
    const lvl = (sz, font, bullet) => `<a:lvl1pPr marL="${bullet ? 228600 : 0}" indent="${bullet ? -228600 : 0}" algn="l">${bullet ? '<a:buFont typeface="Arial"/><a:buChar char="•"/>' : '<a:buNone/>'}<a:defRPr sz="${sz}"><a:solidFill><a:schemeClr val="tx1"/></a:solidFill><a:latin typeface="${font}"/></a:defRPr></a:lvl1pPr>`;
    pkg.add(mp, `${XML_HEAD}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr>${mBg}<a:effectLst/></p:bgPr></p:bg>${spTreeOpen}${decor}${own}${phs}</p:spTree></p:cSld><p:clrMap ${CLRMAP}/><p:sldLayoutIdLst>${keys.map((_, i) => `<p:sldLayoutId id="${2147483649 + i}" r:id="${mrels.list.find((r) => r.target === `../slideLayouts/slideLayout${i + 1}.xml`).id}"/>`).join('')}</p:sldLayoutIdLst><p:txStyles><p:titleStyle>${lvl(4400, '+mj-lt')}</p:titleStyle><p:bodyStyle>${lvl(2800, '+mn-lt', true)}</p:bodyStyle><p:otherStyle>${lvl(1800, '+mn-lt')}</p:otherStyle></p:txStyles></p:sldMaster>`, CT.slideMaster);
    masters.push({ path: mp, id: '2147483648' });
  } else if (masterShapes.length) {
    // The original masters stay; the Slide Master objects added here go onto each of them.
    for (const m of masters) {
      const mrels = pkg.relsOf(m.path);
      const xmlText = new TextDecoder().decode(pkg.parts.get(m.path).data);
      const maxId = Math.max(1, ...[...xmlText.matchAll(/cNvPr\b[^>]*?\sid="(\d+)"/g)].map((x) => Number(x[1])));
      const ctx = makeCtx(m.path, mrels, { noPh: true, startId: maxId + 1000 });
      const own = await shapesXml(masterShapes, ctx);
      const at = xmlText.lastIndexOf('</p:spTree>');
      if (at > 0) pkg.add(m.path, xmlText.slice(0, at) + own + xmlText.slice(at), pkg.parts.get(m.path).type);
    }
  }

  function makeCtx(part, rels, { noPh = false, startId = 2, slide = null } = {}) {
    let id = startId - 1;
    const ctx = {
      part, rels, theme, deck, pkg, opts, noPh, spids: new Map(), mediaNodes: [], slidePathOf, slidePathOfOrig, firstSlide, titleOf, pkgOf,
      nextId: () => { id += 1; return id; }, lastId: () => id,
      media: mediaFor(part, rels),
      phIdx: slide ? phIndexer(slide) : () => 1,
      shapeLink: (s) => {
        const l = s.link;
        if (!l) return '';
        if (l.url) { const u = validUrl(l.url); return u ? `<a:hlinkClick r:id="${rels.add(RT.hyperlink, u, true)}"/>` : ''; }
        if (l.slide && slidePath.has(l.slide)) return `<a:hlinkClick r:id="${rels.add(RT.slide, relTarget(part, slidePath.get(l.slide)))}" action="ppaction://hlinksldjump"/>`;
        if (l.action && JUMPS[l.action]) return `<a:hlinkClick r:id="" action="ppaction://hlinkshowjump?jump=${JUMPS[l.action]}"/>`;
        return '';
      },
      textLink: (href) => {
        const m = /^#slide-(.+)$/.exec(href || '');
        if (m) return slidePath.has(m[1]) ? `<a:hlinkClick r:id="${rels.add(RT.slide, relTarget(part, slidePath.get(m[1])))}" action="ppaction://hlinksldjump"/>` : '';
        const u = validUrl(href);
        return u ? `<a:hlinkClick r:id="${rels.add(RT.hyperlink, u, true)}"/>` : '';
      },
    };
    return ctx;
  }

  /* ----- Slides ----- */
  const notesSlides = [];
  let notesMasterPath = null;
  const ensureNotesMaster = async () => {
    if (notesMasterPath) return notesMasterPath;
    const r = orig && (await orig.rels('ppt/presentation.xml')).find((x) => /\/notesMaster$/.test(x.type));
    if (r && await copyPart(pkg, orig, r.target)) { notesMasterPath = r.target; return notesMasterPath; }
    notesMasterPath = 'ppt/notesMasters/notesMaster1.xml';
    const tp = pkg.unique('ppt/theme/wdtheme', 'xml');
    pkg.add(tp, themePart(theme), CT.theme);
    pkg.add(notesMasterPath, notesMasterXml(), CT.notesMaster);
    pkg.relsOf(notesMasterPath).add(RT.theme, relTarget(notesMasterPath, tp));
    return notesMasterPath;
  };
  const cm = commentsParts(deck, (sl, c) => {
    const s = c.shapeId && sl.shapes.find((x) => x.id === c.shapeId);
    return s ? { x: Math.round(((s.x + s.w) / 96) * 576), y: Math.round((s.y / 96) * 576) } : { x: 10, y: 10 };
  });
  const usedSounds = new Map(); // name → part path
  const soundPart = (name) => {
    if (!usedSounds.has(name)) { const data = soundWav(name); if (!data) return null; const p = pkg.unique(`ppt/media/wdsound_${name}`, 'wav'); pkg.add(p, data, 'audio/wav'); usedSounds.set(name, p); }
    return usedSounds.get(name);
  };
  const date = new Date().toLocaleDateString(undefined, { dateStyle: 'long' });

  for (let i = 0; i < deck.slides.length; i += 1) {
    const sl = deck.slides[i];
    const part = slidePath.get(sl.id);
    const rels = pkg.relsOf(part);
    // layout: the slide's own layout from the original file, else one of the same kind
    const own = orig && sl.srcLayout && (!sl.srcPkg || sl.srcPkg === deck.pkg.ref) && pkg.has(sl.srcLayout) ? sl.srcLayout : null;
    const lay = own || layoutFor.get(LAYOUT_TYPE[sl.layout] || '') || layoutFor.get(sl.layout) || layoutFor.get('blank') || layoutFor.get('obj') || [...layoutFor.values()][0];
    rels.add(RT.slideLayout, relTarget(part, lay));
    const ctx = makeCtx(part, rels, { slide: sl, noPh: !!orig && !own });
    // Empty placeholders are written as placeholders (PowerPoint shows their prompt) when the slide uses a layout
    // that has them; otherwise an empty box would be all that's left, so they're left out.
    const body = sl.shapes.filter((s) => !(s.ph && !htmlToText(s.html || '').trim() && s.kind !== 'ext' && (ctx.noPh || !PH_TYPE[s.ph])));
    let shapes = await shapesXml(body, ctx);
    shapes += hfShapes(deck, sl, i, { w, h }, date).map((s) => hfXml(s, ctx, !!own)).join('');
    // Narration: an audio object marked as narration (PowerPoint's recorded narration), at the bottom right.
    if (sl.narration) shapes += await shapeXml({ id: `narr-${sl.id}`, kind: 'media', media: 'audio', src: sl.narration, narration: true, name: 'Narration', title: 'Narration', x: w - 52, y: h - 52, w: 40, h: 40, rot: 0 }, ctx);
    // Background: the slide's own; else (for an opened file) the original's, else the Slide Master's / theme's.
    let bg = '';
    const sb = validBg(sl.bg) || (orig ? validBg(deck.master?.bg) || (deck.theme !== 'office' || deck.custom?.bg || deck.variant ? theme.bg : null) : null);
    if (sb) bg = `<p:bg><p:bgPr>${await bgFillXml(sb, theme, ctx.media)}<a:effectLst/></p:bgPr></p:bg>`;
    // Transition (2010+ effects in mc:AlternateContent, exact duration, sound)
    const t = sl.transition || {};
    const adv = `${t.click === false ? ' advClick="0"' : ''}${t.after != null ? ` advTm="${Math.round(t.after * 1000)}"` : ''}`;
    const snd = t.sound && soundPart(t.sound);
    const tr = transitionXml(t, { adv, sound: snd ? { rid: rels.add(RT.audio, relTarget(part, snd)), name: `${t.sound}.wav` } : null });
    const timing = timingXml({ ...sl, shapes: sl.shapes }, { spidOf: (sid) => ctx.spids.get(sid)?.sid ?? null, isSp: (sid) => !!ctx.spids.get(sid)?.sp, size: { w, h }, media: ctx.mediaNodes });
    const attrs = `${sl.hidden ? ' show="0"' : ''}${sl.hideGraphics ? ' showMasterSp="0"' : ''}`;
    pkg.add(part, `${XML_HEAD}<p:sld ${NS}${attrs}><p:cSld>${bg}${spTreeOpen}${shapes}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>${tr}${timing}</p:sld>`, CT.slide);
    // Speaker notes
    if (String(sl.notes || '').trim()) {
      const np = `ppt/notesSlides/notesSlide${i + 1}.xml`;
      const nm = await ensureNotesMaster();
      pkg.add(np, notesXml(sl.notes, sl.notesHtml, theme), CT.notesSlide);
      const nr = pkg.relsOf(np);
      nr.add(RT.notesMaster, relTarget(np, nm));
      nr.add(RT.slide, relTarget(np, part));
      rels.add(RT.notesSlide, relTarget(part, np));
      notesSlides.push(np);
    }
    // Comments
    if (cm?.per.has(i)) {
      const cp = `ppt/comments/comment${i + 1}.xml`;
      pkg.add(cp, cm.per.get(i), CT.comments);
      rels.add(RT.comments, relTarget(part, cp));
    }
  }

  /* ----- Presentation ----- */
  const pRels = pkg.relsOf('ppt/presentation.xml');
  const P = 'ppt/presentation.xml';
  const masterIds = masters.map((m) => `<p:sldMasterId id="${m.id}" r:id="${pRels.add(RT.slideMaster, relTarget(P, m.path))}"/>`).join('');
  const notesMasterIds = notesMasterPath ? `<p:notesMasterIdLst><p:notesMasterId r:id="${pRels.add(RT.notesMaster, relTarget(P, notesMasterPath))}"/></p:notesMasterIdLst>` : '';
  const sldIds = deck.slides.map((s, i) => `<p:sldId id="${256 + i}" r:id="${pRels.add(RT.slide, relTarget(P, slidePath.get(s.id)))}"/>`).join('');
  if (cm) { const ap = 'ppt/commentAuthors.xml'; pkg.add(ap, cm.authorsXml, CT.commentAuthors); pRels.add(RT.commentAuthors, relTarget(P, ap)); }
  const show = validShow(deck.show);
  const custShow = (deck.customShows || []).length ? `<p:custShowLst>${deck.customShows.map((c, n) => `<p:custShow name="${xmlEsc(c.name)}" id="${n}"><p:sldLst>${c.slides.filter((id) => slidePath.has(id)).map((id) => `<p:sld r:id="${pRels.add(RT.slide, relTarget(P, slidePath.get(id)))}"/>`).join('')}</p:sldLst></p:custShow>`).join('')}</p:custShowLst>` : '';
  pkg.add('ppt/presProps.xml', `${XML_HEAD}<p:presentationPr ${NS}><p:showPr loop="${show.loop || show.kiosk ? 1 : 0}" showNarration="${show.narr ? 1 : 0}" showAnimation="${show.anims ? 1 : 0}" useTimings="${show.timings ? 1 : 0}">${show.kiosk ? '<p:kiosk/>' : '<p:present/>'}<p:sldAll/><p:penClr><a:srgbClr val="${hex(show.pen) || 'FF0000'}"/></p:penClr></p:showPr></p:presentationPr>`, CT.presProps);
  pRels.add(RT.presProps, 'presProps.xml');
  if (!pkg.has('ppt/viewProps.xml')) pkg.add('ppt/viewProps.xml', `${XML_HEAD}<p:viewPr ${NS}><p:gridSpacing cx="76200" cy="76200"/></p:viewPr>`, CT.viewProps);
  pRels.add(RT.viewProps, 'viewProps.xml');
  if (presTheme) pRels.add(RT.theme, relTarget(P, presTheme));
  if (!pkg.has('ppt/tableStyles.xml')) pkg.add('ppt/tableStyles.xml', `${XML_HEAD}<a:tblStyleLst xmlns:a="${NS_A}" def="{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}"/>`, CT.tableStyles);
  pRels.add(RT.tableStyles, 'tableStyles.xml');
  // Sections (p14:sectionLst)
  const secs = sectionRanges(deck);
  const sectionsXml = secs.length ? `<p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}"><p14:sectionLst xmlns:p14="${NS_P14}">${secs.map((s) => `<p14:section name="${xmlEsc(s.name)}" id="${guidOf(`${s.id}:${s.name}`)}"><p14:sldIdLst>${deck.slides.slice(s.start, s.end + 1).map((_, k) => `<p14:sldId id="${256 + s.start + k}"/>`).join('')}</p14:sldIdLst></p14:section>`).join('')}</p14:sectionLst></p:ext>` : '';
  // Default text style of the original file (text the editor didn't touch keeps its look)
  const defText = origPres ? origPres.getElementsByTagNameNS(NS_P, 'defaultTextStyle')[0] : null;
  const presentation = `${XML_HEAD}<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst>${masterIds}</p:sldMasterIdLst>${notesMasterIds}<p:sldIdLst>${sldIds}</p:sldIdLst><p:sldSz cx="${E(w)}" cy="${E(h)}"${deck.size === '4:3' ? ' type="screen4x3"' : ''}/><p:notesSz cx="6858000" cy="9144000"/>${custShow}${defText ? withNamespaces(outerXml(defText), defText.ns) : ''}${sectionsXml ? `<p:extLst>${sectionsXml}</p:extLst>` : ''}</p:presentation>`;
  pkg.add(P, presentation, CT.presentation);
  // Package properties
  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  let core = orig && orig.has('docProps/core.xml') ? await orig.text('docProps/core.xml') : null;
  if (core) core = core.replace(/(<dcterms:modified[^>]*>)[^<]*(<\/dcterms:modified>)/, `$1${now}$2`);
  else core = `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEsc(titleOf(deck.slides[0]) || 'Presentation')}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified></cp:coreProperties>`;
  pkg.add('docProps/core.xml', core, CT.core);
  pkg.add('docProps/app.xml', `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"><Application>WorkDrive</Application><Slides>${deck.slides.length}</Slides><Notes>${notesSlides.length}</Notes><HiddenSlides>${deck.slides.filter((s) => s.hidden).length}</HiddenSlides></Properties>`, CT.app);
  const root = pkg.relsOf('');
  root.add(RT.officeDocument, 'ppt/presentation.xml');
  root.add(RT.core, 'docProps/core.xml');
  root.add(RT.app, 'docProps/app.xml');
  const zip = makeZip(pkg.entries());
  return new Blob([zip], { type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' });
}

/* ================================================================ Reading a deck */

const kids = (el, local) => [...(el?.childNodes || [])].filter((n) => n.nodeType === 1 && n.localName === local);
const kid = (el, local) => kids(el, local)[0] || null;
const desc = (el, ns, local) => (el ? el.getElementsByTagNameNS(ns, local)[0] || null : null);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const relAttrs = (node) => {
  const ids = new Set(); const prefixes = new Set();
  const walk = (el) => { for (const [k, v] of el.attrs) { const i = k.indexOf(':'); if (i > 0 && el.ns[k.slice(0, i)] === NS_R && v) { ids.add(v); prefixes.add(k.slice(0, i)); } } el.children.forEach(walk); };
  walk(node);
  return { ids: [...ids], prefixes: [...prefixes] };
};

/** One list level's text style (<a:lvlNpPr>): alignment, bullet, size (pt), colour, font, bold, italic. */
function lvlStyle(el, colorOf, fontOf) {
  if (!el) return {};
  const o = {};
  if (el.getAttribute('algn')) o.algn = el.getAttribute('algn');
  if (kid(el, 'buNone')) o.bullet = 'none'; else if (kid(el, 'buAutoNum')) o.bullet = 'ol'; else if (kid(el, 'buChar') || kid(el, 'buBlip')) o.bullet = 'ul';
  const d = kid(el, 'defRPr');
  if (d) {
    if (d.getAttribute('sz')) o.size = Number(d.getAttribute('sz')) / 100;
    const c = colorOf(kid(d, 'solidFill'));
    if (c) o.color = c;
    const f = kid(d, 'latin')?.getAttribute('typeface');
    if (f) o.font = fontOf(f);
    if (d.getAttribute('b')) o.b = d.getAttribute('b') === '1';
    if (d.getAttribute('i')) o.i = d.getAttribute('i') === '1';
  }
  return o;
}
/** Text box settings from <a:bodyPr> (the shape's own, else its layout placeholder's): no wrap, insets, autofit. */
function bodyText(own, inh, k) {
  const o = {};
  const get = (a) => own?.getAttribute(a) ?? inh?.getAttribute(a) ?? null;
  if (get('wrap') === 'none') o.wrap = false;
  const DEF = { lIns: 91440, rIns: 91440, tIns: 45720, bIns: 45720 };
  const ins = (a) => { const v = get(a); return v != null ? Number(v) || 0 : k !== 1 ? DEF[a] : null; };
  const L = ins('lIns'); const R = ins('rIns'); const T = ins('tIns'); const B = ins('bIns');
  if (L != null || R != null) o.padX = pt2((((L ?? DEF.lIns) + (R ?? DEF.rIns)) / 2 / EMU) * k);
  if (T != null || B != null) o.padY = pt2((((T ?? DEF.tIns) + (B ?? DEF.bIns)) / 2 / EMU) * k);
  const fitOf = (el) => (kid(el, 'normAutofit') ? 'shrink' : kid(el, 'spAutoFit') ? 'grow' : kid(el, 'noAutofit') ? 'none' : null);
  const fit = fitOf(own) || fitOf(inh);
  if (fit === 'shrink' || fit === 'grow') o.fit = fit;
  return o;
}
/**
 * A group member's box in the group's parent (group scaling, then the group's flips and rotation about its centre);
 * the member keeps the turn and flips as its own.
 */
export function groupChild(x, gx, sx, sy, ox, oy) {
  let n = { ...x, x: gx.x + (x.x - ox) * sx, y: gx.y + (x.y - oy) * sy, cx: x.cx * sx, cy: x.cy * sy };
  if (!gx.rot && !gx.flipH && !gx.flipV) return n;
  const c = { x: gx.x + gx.cx / 2, y: gx.y + gx.cy / 2 };
  let p = { x: n.x + n.cx / 2, y: n.y + n.cy / 2 };
  if (gx.flipH) p.x = 2 * c.x - p.x;
  if (gx.flipV) p.y = 2 * c.y - p.y;
  const a = ((gx.rot || 0) * Math.PI) / 180; const dx = p.x - c.x; const dy = p.y - c.y;
  p = { x: c.x + dx * Math.cos(a) - dy * Math.sin(a), y: c.y + dx * Math.sin(a) + dy * Math.cos(a) };
  const own = !!gx.flipH !== !!gx.flipV ? -(x.rot || 0) : x.rot || 0;
  n = { ...n, x: p.x - n.cx / 2, y: p.y - n.cy / 2, rot: Math.round((((own + (gx.rot || 0)) % 360) + 360) % 360 * 100) / 100, flipH: !!x.flipH !== !!gx.flipH, flipV: !!x.flipV !== !!gx.flipV };
  return n;
}
/** Text as written to and read from a file: zero-width spaces and byte order marks (editing leftovers) removed. */
export const cleanText = (s) => String(s).replace(/[\u200B\uFEFF]/g, '');
const mergeLevels = (...lists) => Array.from({ length: 9 }, (_, i) => Object.assign({}, ...lists.filter(Boolean).map((l) => l[i] || {})));
const pt2 = (v) => Math.round(v * 100) / 100;

/**
 * Paragraphs as HTML: list items at their levels become nested lists (<ul><li>a<ul><li>b</li></ul></li></ul>);
 * other paragraphs are <p>. items = [{ tag: 'ul' | 'ol' | null, lvl, html, style }].
 */
export function listHtml(items) {
  const out = [];
  const stack = []; // open lists: { tag, lvl, li }
  const closeTop = () => { const t = stack.pop(); if (t.li) out.push('</li>'); out.push(`</${t.tag}>`); };
  for (const it of items) {
    if (!it.tag) { while (stack.length) closeTop(); out.push(`<p${it.style || ''}>${it.html || '<br>'}</p>`); continue; }
    const lvl = Math.max(0, Math.min(8, it.lvl || 0));
    while (stack.length && stack[stack.length - 1].lvl > lvl) closeTop();
    let top = stack[stack.length - 1];
    if (top && top.lvl === lvl && top.tag !== it.tag) { closeTop(); top = stack[stack.length - 1]; }
    if (!top || top.lvl < lvl) {
      // a level with no item above it (a list that starts indented): an unmarked item holds it
      for (let l = top ? top.lvl + 1 : 0; l < lvl; l += 1) { out.push(`<${it.tag}><li style="list-style-type: none">`); stack.push({ tag: it.tag, lvl: l, li: true }); }
      out.push(`<${it.tag}>`); top = { tag: it.tag, lvl, li: false }; stack.push(top);
    } else if (top.li) out.push('</li>');
    out.push(`<li${it.style || ''}>${it.html}`);
    top.li = true;
  }
  while (stack.length) closeTop();
  return out.join('');
}

/**
 * Increase / Decrease List Level on a whole text box: every list item moves one level in (`delta` 1) or out (-1),
 * as PowerPoint does; paragraphs outside lists stay. Gives null when the text has no list.
 */
export function shiftListLevels(html, delta) {
  const h = String(html || '');
  if (!/<li\b/i.test(h)) return null;
  const items = [];
  const stack = [];
  let item = null;
  const close = () => { if (item && !(item.tag && !item.html.trim() && /list-style-type: ?none/.test(item.style))) items.push(item); item = null; };
  for (const tok of h.split(/(<\/?(?:ul|ol|li|p)\b[^>]*>)/i)) {
    const t = /^<(\/?)(ul|ol|li|p)\b([^>]*)>$/i.exec(tok);
    if (t) {
      const tag = t[2].toLowerCase();
      if (tag === 'ul' || tag === 'ol') { close(); if (t[1]) stack.pop(); else stack.push(tag); } else if (!t[1]) {
        close();
        item = tag === 'li' && stack.length ? { tag: stack[stack.length - 1], lvl: stack.length - 1, html: '', style: t[3] } : { tag: null, html: '', style: t[3] };
      } else close();
      continue;
    }
    if (!tok) continue;
    if (!item) { if (!tok.trim()) continue; item = stack.length ? { tag: stack[stack.length - 1], lvl: stack.length - 1, html: '', style: '' } : { tag: null, html: '', style: '' }; }
    item.html += tok;
  }
  close();
  return listHtml(items.map((it) => (it.tag ? { ...it, lvl: Math.max(0, Math.min(8, it.lvl + Math.sign(delta))) } : it)));
}

/** A chart part's type, title and cached values as the editor's chart model (for showing a preserved chart). */
async function readChartModel(src, path) {
  const doc = await src.xml(path);
  if (!doc) return null;
  const plot = desc(doc, NS_C, 'plotArea');
  const first = plot && [...plot.children].find((x) => /Chart$/.test(x.localName));
  if (!first) return null;
  const kind = { barChart: kid(first, 'barDir')?.getAttribute('val') === 'bar' ? 'bar' : 'column', bar3DChart: 'column', lineChart: 'line', line3DChart: 'line', areaChart: 'area', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'doughnut', scatterChart: 'scatter' }[first.localName];
  if (!kind) return null;
  const pts = (el) => { const out = []; for (const p of el ? el.getElementsByTagNameNS(NS_C, 'pt') : []) out[Number(p.getAttribute('idx'))] = kid(p, 'v')?.textContent ?? ''; return out; };
  const series = kids(first, 'ser').map((s, i) => ({ name: desc(kid(s, 'tx'), NS_C, 'v')?.textContent || kid(s, 'tx')?.textContent?.trim() || `Series ${i + 1}`, cats: pts(kid(s, 'cat') || kid(s, 'xVal')), vals: pts(kid(s, 'val') || kid(s, 'yVal')) }));
  if (!series.length) return null;
  const cats = series[0].cats.length ? series[0].cats : series[0].vals.map((_, i) => String(i + 1));
  const csv = [['Category', ...series.map((s) => s.name.replace(/[,\n]/g, ' '))].join(', '), ...cats.map((c, i) => [String(c ?? '').replace(/[,\n]/g, ' '), ...series.map((s) => s.vals[i] ?? '')].join(', '))].join('\n');
  const title = [...(desc(doc, NS_C, 'title')?.getElementsByTagNameNS(NS_A, 't') || [])].map((t) => t.textContent).join('');
  return { chart: { kind, title, ...(desc(doc, NS_C, 'legend') ? {} : { legend: false }) }, data: csv };
}

/**
 * Read a PowerPoint (.pptx) file into a deck: slides, text, shapes, groups, pictures, video and audio, tables, links,
 * notes, comments, sections, custom shows, transitions and animations. The original file is kept (deck.pkg) so the
 * parts the editor doesn't change go back into the file unchanged. Options: keepPackage (default true).
 * deck.importNotes lists what is shown differently, for a one-time notice when the file is opened for editing.
 */
export async function pptxToDeck(blob, { keepPackage = true } = {}) {
  const src = await openPackage(blob);
  const pres = await src.xml('ppt/presentation.xml');
  if (!pres?.documentElement || pres.documentElement.localName !== 'presentation') throw new Error(t('This file doesn’t look like a PowerPoint presentation.'));
  const pkgRef = keepPackage ? await holdMedia(blob instanceof Blob ? blob : new Blob([blob])) : null;
  const sz = desc(pres, NS_P, 'sldSz');
  const cx = Number(sz?.getAttribute('cx')) || 12192000;
  const cy = Number(sz?.getAttribute('cy')) || 6858000;
  const ratio = cx / cy;
  const size = Object.entries(SIZES).reduce((best, [k, v]) => (Math.abs(v.w / v.h - ratio) < Math.abs(SIZES[best].w / SIZES[best].h - ratio) ? k : best), '16:9');
  const target = SIZES[size];
  const k = target.w / (cx / EMU); // file pixels → our pixels
  const ky = target.h / (cy / EMU);
  const px = (emu) => (Number(emu) / EMU) * k;
  const py = (emu) => (Number(emu) / EMU) * ky;
  const presRels = await src.rels('ppt/presentation.xml');
  const relById = (list, id) => list.find((r) => r.id === id);
  const notes = { placeholders: 0, unsupported: 0, big: 0 };
  const defText = desc(pres, NS_P, 'defaultTextStyle');
  const hfs = []; // each slide's Header & Footer settings (from its placeholders)

  // Theme colours / fonts per theme part.
  const themes = new Map();
  const themeOfPath = async (path) => {
    if (themes.has(path)) return themes.get(path);
    const th = path ? await src.xml(path) : null;
    const scheme = {};
    const csEl = desc(th, NS_A, 'clrScheme');
    for (const c of csEl ? csEl.children : []) { const v = c.firstElementChild; scheme[c.localName] = (v?.getAttribute('lastClr') || v?.getAttribute('val') || '').toUpperCase(); }
    const fonts = { major: desc(desc(th, NS_A, 'majorFont'), NS_A, 'latin')?.getAttribute('typeface') || 'Aptos Display', minor: desc(desc(th, NS_A, 'minorFont'), NS_A, 'latin')?.getAttribute('typeface') || 'Aptos' };
    const out = { scheme, fonts };
    themes.set(path, out);
    return out;
  };

  const slides = [];
  const linkFixups = []; // shapes / html whose slide links are resolved after all slides are read
  const slideByPath = new Map();
  const layers = {};
  const seenMasters = new Set(); // masters whose layouts are listed (New Slide / Layout menus)
  let fileTheme = null; // the first master's theme colours and fonts (Design → Colors / Fonts start from them)
  const sldIds = [...(desc(pres, NS_P, 'sldIdLst')?.children || [])];
  const fileSlideId = new Map(); // presentation slide id → our slide id
  // our ids for every slide part up front, so links to later slides can name them
  const idOfPath = new Map(sldIds.map((x) => [relById(presRels, x.getAttributeNS(NS_R, 'id'))?.target, uid('sl')]).filter(([p]) => p));
  for (const sid of sldIds) {
    const slidePath = relById(presRels, sid.getAttributeNS(NS_R, 'id'))?.target;
    const doc = slidePath && await src.xml(slidePath);
    if (!doc?.documentElement) continue;
    const rels = await src.rels(slidePath);
    const layoutPath = rels.find((r) => /\/slideLayout$/.test(r.type))?.target;
    const layoutDoc = layoutPath && await src.xml(layoutPath);
    const masterPath = layoutPath && (await src.rels(layoutPath)).find((r) => /\/slideMaster$/.test(r.type))?.target;
    const masterDoc = masterPath && await src.xml(masterPath);
    const themePath = masterPath && (await src.rels(masterPath)).find((r) => /\/theme$/.test(r.type))?.target;
    const { scheme, fonts } = await themeOfPath(themePath || presRels.find((r) => /\/theme$/.test(r.type))?.target);
    const CLR = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
    const mod = (hexv, el) => {
      let [r, g, b] = [0, 2, 4].map((i) => parseInt(hexv.slice(i, i + 2), 16));
      for (const m of el.children) {
        const v = Number(m.getAttribute('val')) / 100000;
        if (m.localName === 'lumMod') [r, g, b] = [r, g, b].map((x) => x * v);
        if (m.localName === 'lumOff') [r, g, b] = [r, g, b].map((x) => x + 255 * v);
        if (m.localName === 'tint') [r, g, b] = [r, g, b].map((x) => 255 - (255 - x) * v);
        if (m.localName === 'shade') [r, g, b] = [r, g, b].map((x) => x * v);
      }
      return `#${[r, g, b].map((x) => Math.max(0, Math.min(255, Math.round(x || 0))).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    };
    const colorOf = (fillEl) => {
      const c = fillEl?.firstElementChild;
      if (!c) return null;
      if (c.localName === 'srgbClr') return mod(String(c.getAttribute('val')).toUpperCase(), c);
      if (c.localName === 'schemeClr') { const v = scheme[CLR[c.getAttribute('val')] || c.getAttribute('val')]; return v && /^[0-9A-F]{6}$/.test(v) ? mod(v, c) : null; }
      if (c.localName === 'sysClr') return `#${c.getAttribute('lastClr') || '000000'}`;
      if (c.localName === 'prstClr') return { black: '#000000', white: '#FFFFFF', red: '#FF0000', blue: '#0000FF', green: '#008000' }[c.getAttribute('val')] || null;
      return null;
    };
    const fillOf = (spPr) => {
      const g = kid(spPr, 'gradFill');
      if (g) { const stops = g.getElementsByTagNameNS(NS_A, 'gs'); if (stops.length >= 2) { const c1 = colorOf(stops[0]); const c2 = colorOf(stops[stops.length - 1]); const ang = Number(desc(g, NS_A, 'lin')?.getAttribute('ang') || 5400000) / 60000; if (c1 && c2) return { type: 'gradient', c1, c2, angle: Math.round((ang + 90) % 360) }; } }
      return colorOf(kid(spPr, 'solidFill'));
    };
    const fontOf = (t) => (t === '+mj-lt' ? fonts.major : t === '+mn-lt' ? fonts.minor : t);
    const lineOf = (lnEl) => {
      if (!lnEl) return undefined;
      if (kid(lnEl, 'noFill')) return 'none';
      const dash = kid(lnEl, 'prstDash')?.getAttribute('val');
      return { color: colorOf(kid(lnEl, 'solidFill')) || '#000000', w: Math.max(0.5, pt2((Number(lnEl.getAttribute('w') || 12700) / 12700) * k)), ...(dash && dash !== 'solid' ? { dash: /^(sysDot|dot)$/.test(dash) ? 'dot' : 'dash' } : {}) };
    };
    const phKey = (sp) => { const ph = desc(sp, NS_P, 'ph'); return ph ? { type: ph.getAttribute('type') || 'body', idx: ph.getAttribute('idx') } : null; };
    const phIndex = (d) => { const out = []; for (const sp of d ? d.getElementsByTagNameNS(NS_P, 'sp') : []) { const key = phKey(sp); if (key) out.push({ key, sp }); } return out; };
    const findPh = (list, key) => list.find((x) => key.idx != null && x.key.idx === key.idx) || list.find((x) => x.key.type === key.type)
      || (['body', 'obj'].includes(key.type) ? list.find((x) => ['body', 'obj'].includes(x.key.type)) : null)
      || (['title', 'ctrTitle'].includes(key.type) ? list.find((x) => ['title', 'ctrTitle'].includes(x.key.type)) : null)
      || (key.type === 'subTitle' ? list.find((x) => x.key.type === 'body') : null);
    const layoutPhs = phIndex(layoutDoc);
    const masterPhs = phIndex(masterDoc);
    const txStyles = desc(masterDoc, NS_P, 'txStyles');
    const bgOf = (d) => { const bg = desc(d, NS_P, 'bgPr'); return bg ? fillOf(bg) : null; };
    const tx1 = scheme[desc(masterDoc, NS_P, 'clrMap')?.getAttribute('tx1') || 'dk1'];
    const txColor = tx1 && /^[0-9A-F]{6}$/.test(tx1) ? `#${tx1}` : null;
    // Text styles by list level (lvl1pPr…lvl9pPr): the master's title / body / other styles, the master's and the
    // layout's placeholder, then the shape's own list style; later ones win, field by field.
    const levelsOf = (lst) => Array.from({ length: 9 }, (_, i) => lvlStyle(lst ? kid(lst, `lvl${i + 1}pPr`) : null, colorOf, fontOf));
    const lstOf = (sp) => desc(desc(sp, NS_P, 'txBody') || sp, NS_A, 'lstStyle');
    const styleKind = (type) => (['title', 'ctrTitle'].includes(type) ? 'titleStyle' : ['body', 'obj', 'subTitle', ''].includes(type ?? 'x') ? 'bodyStyle' : 'otherStyle');
    const levelsFor = (node, key) => {
      const own = levelsOf(lstOf(node));
      if (!key) return mergeLevels(levelsOf(defText), own);
      const fromMaster = findPh(masterPhs, key)?.sp; const fromLayout = findPh(layoutPhs, key)?.sp;
      return mergeLevels(levelsOf(kid(txStyles, styleKind(key.type))), fromMaster ? levelsOf(lstOf(fromMaster)) : null, fromLayout && fromLayout !== fromMaster ? levelsOf(lstOf(fromLayout)) : null, own);
    };

    const readXfrm = (el) => {
      const x = desc(el, NS_A, 'xfrm');
      const off = kid(x, 'off'); const ext = kid(x, 'ext');
      if (!off || !ext) return null;
      return { x: Number(off.getAttribute('x')), y: Number(off.getAttribute('y')), cx: Number(ext.getAttribute('cx')), cy: Number(ext.getAttribute('cy')), rot: Number(x.getAttribute('rot') || 0) / 60000, flipH: x.getAttribute('flipH') === '1', flipV: x.getAttribute('flipV') === '1' };
    };
    const graphicXfrm = (node) => { const x = desc(node, NS_P, 'xfrm') || desc(node, NS_A, 'xfrm'); const off = kid(x, 'off'); const ext = kid(x, 'ext'); return off && ext ? { x: Number(off.getAttribute('x')), y: Number(off.getAttribute('y')), cx: Number(ext.getAttribute('cx')), cy: Number(ext.getAttribute('cy')) } : null; };
    const linkOf = (cNvPr, relList) => {
      const hl = kid(cNvPr, 'hlinkClick');
      if (!hl) return null;
      const action = hl.getAttribute('action') || '';
      const r = relById(relList, hl.getAttributeNS(NS_R, 'id'));
      if (/hlinksldjump/.test(action) && r) return { slidePath: r.target };
      const jump = /jump=(\w+)/.exec(action)?.[1];
      if (jump) { const a = Object.entries(JUMPS).find(([, v]) => v === jump)?.[0]; return a ? { action: a } : null; }
      if (r?.external) { const u = validUrl(r.target); return u ? { url: u } : null; }
      return null;
    };
    /**
     * A text body as HTML: paragraphs at their list levels (nested lists), runs with their own formatting, slide
     * numbers and dates as live fields. `levels`: the inherited text style per level (sizes, bullets, colours, fonts);
     * level 1's style is the shape's own text setting, so only what differs from it is written on the runs. `k`
     * scales sizes (a file whose slides are smaller or larger than the editor's slide). Returns { html, size, lh }.
     */
    const textHtml = (txBody, phType, { levels = null, k: kk = 1 } = {}) => {
      if (!txBody) return { html: '', size: null, lh: null };
      let firstSize = null; let lh = null;
      const items = [];
      const base = levels?.[0] || {};
      const bodyBullets = ['body', 'obj'].includes(phType);
      for (const p of kids(txBody, 'p')) {
        const pPr = kid(p, 'pPr');
        const lvl = Math.max(0, Math.min(8, Number(pPr?.getAttribute('lvl')) || 0));
        const L = levels?.[lvl] || {};
        const algn = { ctr: 'center', r: 'right', just: 'justify' }[pPr?.getAttribute('algn') || (lvl ? L.algn : null)];
        let bullet = L.bullet === 'ul' || L.bullet === 'ol' ? L.bullet : L.bullet === 'none' ? null : bodyBullets ? 'ul' : null;
        if (pPr && kid(pPr, 'buNone')) bullet = null;
        if (pPr && (kid(pPr, 'buChar') || kid(pPr, 'buBlip'))) bullet = 'ul';
        if (pPr && kid(pPr, 'buAutoNum')) bullet = 'ol';
        // Line spacing: the first paragraph's percentage is the text box's; any paragraph whose own spacing differs
        // (another percentage, exact points, or none when the box has one) keeps it as its own line-height.
        const lnSpc = kid(pPr, 'lnSpc');
        const pct = kid(lnSpc, 'spcPct')?.getAttribute('val');
        const pts = kid(lnSpc, 'spcPts')?.getAttribute('val');
        const own = pct && Number(pct) > 0 ? Math.round(Number(pct) / 1000) / 100 : null;
        if (own != null && lh == null && !items.length) lh = own;
        let lineCss = null;
        if (pts && Number(pts) > 0) lineCss = `${pt2((Number(pts) / 100) * kk)}pt`;
        else if (own != null && own !== lh) lineCss = String(own);
        else if (own == null && lh != null) lineCss = '1';
        const spc = (tag) => { const v = kid(kid(pPr, tag), 'spcPts')?.getAttribute('val'); return v != null ? pt2((Number(v) / 100) * kk) : null; };
        const before = spc('spcBef'); const after = spc('spcAft');
        let inner = '';
        for (const r of p.childNodes) {
          if (r.nodeType !== 1) continue;
          if (r.localName === 'br') { inner += '<br>'; continue; }
          if (r.localName !== 'r' && r.localName !== 'fld') continue;
          const rPr = kid(r, 'rPr');
          const t = esc(cleanText(kid(r, 't')?.textContent || ''));
          if (!t) continue;
          const st = [];
          const s = rPr?.getAttribute('sz');
          if (s) { const pt = pt2((Number(s) / 100) * kk); st.push(`font-size: ${pt}pt`); if (firstSize == null) firstSize = pt; } else if (L.size && L.size !== base.size) st.push(`font-size: ${pt2(L.size * kk)}pt`);
          const color = colorOf(kid(rPr, 'solidFill')) || (L.color && L.color !== base.color ? L.color : null);
          if (color) st.push(`color: ${color}`);
          const hl = colorOf(kid(rPr, 'highlight'));
          if (hl) st.push(`background-color: ${hl}`);
          const latin = kid(rPr, 'latin')?.getAttribute('typeface') || (L.font && L.font !== base.font ? L.font : null);
          if (latin) st.push(`font-family: '${fontOf(latin).replace(/'/g, '')}'`);
          const bold = rPr?.getAttribute('b') ? rPr.getAttribute('b') === '1' : !!L.b;
          const italic = rPr?.getAttribute('i') ? rPr.getAttribute('i') === '1' : !!L.i;
          if (!bold && base.b) st.push('font-weight: normal');
          if (!italic && base.i) st.push('font-style: normal');
          let hh = t;
          // slide numbers and dates stay live (the number follows the slide's place; the date is today's)
          const fld = r.localName === 'fld' ? r.getAttribute('type') || '' : '';
          if (fld === 'slidenum') hh = `<span class="pp-fld-sn">${hh}</span>`;
          else if (/^datetime/.test(fld)) hh = `<span class="pp-fld-dt">${hh}</span>`;
          if (bold && !base.b) hh = `<b>${hh}</b>`;
          if (italic && !base.i) hh = `<i>${hh}</i>`;
          if (rPr?.getAttribute('u') && rPr.getAttribute('u') !== 'none') hh = `<u>${hh}</u>`;
          if (rPr?.getAttribute('strike') && rPr.getAttribute('strike') !== 'noStrike') hh = `<s>${hh}</s>`;
          // superscript and subscript (baseline is a percentage of the font size, in thousandths)
          const bl = Number(rPr?.getAttribute('baseline')) || 0;
          if (bl > 0) hh = `<sup>${hh}</sup>`; else if (bl < 0) hh = `<sub>${hh}</sub>`;
          const lk = rPr && linkOf(rPr, rels);
          if (lk?.url) hh = `<a href="${esc(lk.url)}">${hh}</a>`;
          else if (lk?.slidePath && idOfPath.has(lk.slidePath)) hh = `<a href="#slide-${idOfPath.get(lk.slidePath)}">${hh}</a>`;
          inner += st.length ? `<span style="${st.join('; ')}">${hh}</span>` : hh;
        }
        const css = [algn && `text-align: ${algn}`, lineCss && `line-height: ${lineCss}`, before != null && `margin-top: ${before}pt`, after != null && `margin-bottom: ${after}pt`].filter(Boolean).join('; ');
        items.push({ tag: bullet && inner ? bullet : null, lvl, html: inner, style: css ? ` style="${css}"` : '' });
      }
      const html = listHtml(items);
      return { html: htmlToText(html).trim() ? sanitizeHtml(html) : '', size: firstSize, lh };
    };
    const geomOf = (spPr) => desc(spPr, NS_A, 'prstGeom')?.getAttribute('prst') || null;
    const picOf = async (node, relList, xf) => {
      const blip = desc(node, NS_A, 'blip');
      const r = relById(relList, blip?.getAttributeNS(NS_R, 'embed'));
      if (!r || r.external || !src.has(r.target)) return null;
      const ext = r.target.split('.').pop().toLowerCase();
      const mime = SHOWABLE[ext];
      if (!mime) return { unsupported: ext.toUpperCase() };
      if (src.size(r.target) > MAX_PICTURE) return { big: true };
      const data = await src.get(r.target);
      return { src: await holdMedia(new Blob([data], { type: mime })), xf };
    };

    // ext: an object kept as it is in the file (the editor shows a placeholder or a preview).
    const extShape = async (node, xf, label, { preview, chart, at = xf, group: inGroup = null } = {}, relList = rels) => {
      const { ids, prefixes } = relAttrs(node);
      const used = {};
      for (const id of ids) { const r = relById(relList, id); if (r) used[id] = { type: r.type, target: r.target, external: r.external }; }
      notes.placeholders += 1;
      return {
        id: fileId(node), kind: 'ext', label, x: px(xf.x), y: py(xf.y), w: px(xf.cx), h: py(xf.cy), rot: 0, xml: outerXml(node), rels: used, relPrefixes: prefixes.length ? prefixes : ['r'],
        ns: Object.fromEntries(Object.entries(node.ns).filter(([p]) => p && p !== 'xml')), pkg: pkgRef, orig: { x: at.x, y: at.y, cx: at.cx, cy: at.cy }, ...(inGroup ? { group: inGroup } : {}),
        alt: desc(node, NS_P, 'cNvPr')?.getAttribute('descr') || '', name: desc(node, NS_P, 'cNvPr')?.getAttribute('name') || label,
        ...(preview ? { preview } : {}), ...(chart ? { chart: chart.chart, data: chart.data } : {}),
      };
    };
    const spids = new Map();
    const groupSpids = new Map(); // a group's id in the file → its members' ids
    const hfFound = {}; // the slide's date, footer and slide number placeholders
    const fileId =(node) => { const id = uid('sh'); const f = desc(node, NS_P, 'cNvPr')?.getAttribute('id'); if (f && !spids.has(f)) spids.set(f, id); return id; };
    let narration = null;

    /** Walk a shape tree; `tf` maps child coordinates (groups); `group` is the top-level group id. */
    const walk = async (tree, tf, group, out, relList, decor = false) => {
      for (const node of tree.childNodes) {
        if (node.nodeType !== 1) continue;
        const name = node.localName;
        const grp = group ? { group } : {};
        if (name === 'grpSp') {
          const gx = readXfrm(kid(node, 'grpSpPr'));
          const chOff = desc(kid(node, 'grpSpPr'), NS_A, 'chOff'); const chExt = desc(kid(node, 'grpSpPr'), NS_A, 'chExt');
          const g = group || uid('grp');
          const before = out.length;
          if (gx && chOff && chExt) {
            const sx = gx.cx / (Number(chExt.getAttribute('cx')) || gx.cx || 1); const sy = gx.cy / (Number(chExt.getAttribute('cy')) || gx.cy || 1);
            const ox = Number(chOff.getAttribute('x')); const oy = Number(chOff.getAttribute('y'));
            await walk(node, (x) => tf(groupChild(x, gx, sx, sy, ox, oy)), g, out, relList, decor);
          } else await walk(node, tf, g, out, relList, decor);
          // An animation on the group plays on its members.
          const gid = desc(node, NS_P, 'cNvPr')?.getAttribute('id');
          if (gid && !decor && out.length > before) groupSpids.set(gid, out.slice(before).map((s) => s.id));
          continue;
        }
        if (name === 'sp' || name === 'cxnSp') {
          const spPr = kid(node, 'spPr');
          const key = phKey(node);
          if (decor && key) continue;
          // Date, footer and slide number placeholders become the slide's Header & Footer settings.
          if (key && ['dt', 'ftr', 'sldNum'].includes(key.type) && !group) {
            const body = kid(node, 'txBody');
            const words = [...(body?.getElementsByTagNameNS(NS_A, 't') || [])].map((x) => x.textContent).join('').trim();
            if (key.type === 'ftr' && words) hfFound.footer = words;
            if (key.type === 'sldNum') hfFound.number = true;
            if (key.type === 'dt') { hfFound.date = true; const live = [...(body?.getElementsByTagNameNS(NS_A, 'fld') || [])].some((f) => /^datetime/.test(f.getAttribute('type') || '')); hfFound.dateText = live ? '' : words; }
            continue;
          }
          let xf = readXfrm(spPr);
          let inherited = null;
          if (key) inherited = findPh(layoutPhs, key)?.sp || findPh(masterPhs, key)?.sp;
          if (!xf && inherited) xf = readXfrm(kid(inherited, 'spPr')) || readXfrm(kid(findPh(masterPhs, key)?.sp, 'spPr'));
          if (!xf) continue;
          xf = tf(xf);
          const cNvPr = desc(node, NS_P, 'cNvPr');
          const lk = linkOf(cNvPr, relList);
          const key2 = key?.idx ? { phIdx: key.idx } : {};
          const base = { ...key2, id: fileId(node), x: px(xf.x), y: py(xf.y), w: px(xf.cx), h: py(xf.cy), rot: xf.rot || 0, ...(xf.flipH ? { flipH: true } : {}), ...(xf.flipV ? { flipV: true } : {}), ...grp,
            ...(cNvPr?.getAttribute('hidden') === '1' ? { hidden: true } : {}), ...(cNvPr?.getAttribute('descr') ? { alt: cNvPr.getAttribute('descr') } : {}), ...(lk ? { link: lk } : {}) };
          const lnEl = kid(spPr, 'ln');
          const line = lineOf(lnEl);
          if (name === 'cxnSp' || geomOf(spPr) === 'line' || geomOf(spPr) === 'straightConnector1') {
            const head = kid(lnEl, 'headEnd')?.getAttribute('type'); const tail = kid(lnEl, 'tailEnd')?.getAttribute('type');
            const arrow = tail && tail !== 'none' ? (head && head !== 'none' ? 'both' : 'end') : head && head !== 'none' ? 'start' : null;
            out.push({ ...base, kind: 'line', geom: 'line', ...(arrow ? { arrow } : {}), line: line && line !== 'none' ? line : { color: '#000000', w: 1 } });
            if (lk?.slidePath) linkFixups.push({ get: () => lk.slidePath, shape: out[out.length - 1] });
            continue;
          }
          const type = key?.type;
          const isTitle = ['title', 'ctrTitle'].includes(type);
          const levels = levelsFor(node, key);
          // the shape style's text colour (<p:style><a:fontRef>): dark text on a light shape stays dark
          const styleColor = colorOf(desc(desc(node, NS_P, 'style'), NS_A, 'fontRef'));
          if (styleColor && !levels[0].color) levels.forEach((l) => { if (!l.color) l.color = styleColor; });
          const { html, size: tsize, lh } = textHtml(kid(node, 'txBody'), type, { levels, k });
          const fill = fillOf(spPr);
          const noFill = !!kid(spPr, 'noFill');
          const prst = geomOf(spPr);
          const custom = kid(spPr, 'custGeom');
          const geom = PRST[prst] ? prst : 'rect';
          const isTextBox = !!desc(node, NS_P, 'cNvSpPr')?.getAttribute('txBox') || (key && !fill) || (!fill && !lnEl && !desc(node, NS_P, 'style') && !custom);
          const bodyPr = desc(kid(node, 'txBody'), NS_A, 'bodyPr');
          const inhBodyPr = desc(desc(inherited, NS_P, 'txBody'), NS_A, 'bodyPr');
          const anchor = bodyPr?.getAttribute('anchor') || inhBodyPr?.getAttribute('anchor');
          const valign = anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top';
          const defaultSize = levels[0].size || (isTitle ? 44 : key ? 28 : 18);
          const align = { ctr: 'center', r: 'right', just: 'justify' }[levels[0].algn];
          const color = levels[0].color || (key || !isTextBox ? txColor : null);
          const text = {
            size: levels[0].size ? pt2(levels[0].size * k) : tsize || pt2(defaultSize * k), valign, ...(align ? { align } : {}), font: levels[0].font || (isTitle ? fonts.major : fonts.minor),
            ...(color && (color !== '#000000' || !isTextBox) ? { color } : {}), ...(levels[0].b ? { b: true } : {}), ...(levels[0].i ? { i: true } : {}),
            ...bodyText(bodyPr, inhBodyPr, k), ...(lh ? { lh } : {}),
          };
          if (!html && !key && isTextBox) continue; // empty text box
          // An empty title / text placeholder of a slide is kept (it shows its "Click to add…" prompt here and in
          // PowerPoint); empty date, footer, number and picture placeholders, and those of masters, are not.
          if (!html && key && (decor || !['title', 'ctrTitle', 'subTitle', 'body', 'obj', ''].includes(type || ''))) continue;
          const ph = decor ? null : isTitle ? 'title' : type === 'subTitle' ? 'subtitle' : key ? 'body' : null;
          // shapes the editor has no outline for keep theirs (written back unchanged)
          const keepGeom = custom ? { geom: 'custom', custGeom: outerXml(custom), path: custPath(custom) } : prst && !PRST[prst] ? { prst, avLst: kid(desc(spPr, NS_A, 'prstGeom'), 'avLst') ? outerXml(kid(desc(spPr, NS_A, 'prstGeom'), 'avLst')) : undefined } : {};
          if (isTextBox && !custom) out.push({ ...base, kind: 'text', ph, html, text, ...(fill ? { fill } : {}), ...(line && line !== 'none' ? { line } : {}) });
          else out.push({ ...base, kind: 'shape', geom, ...keepGeom, ph: null, html, text: { ...text, valign: anchor ? valign : 'middle', align: align || 'center' }, fill: noFill ? 'none' : fill || `#${scheme.accent1 || '156082'}`, line: line ?? 'none', ...(desc(spPr, NS_A, 'outerShdw') ? { shadow: true } : {}) });
          if (lk?.slidePath) linkFixups.push({ get: () => lk.slidePath, shape: out[out.length - 1] });
          continue;
        }
        if (name === 'pic') {
          const xf0 = readXfrm(kid(node, 'spPr'));
          if (!xf0) continue;
          const xf = tf(xf0);
          // objects kept as they are: their markup is in the group's own coordinates (`at`)
          const keep = { at: xf0, group };
          const cNvPr = desc(node, NS_P, 'cNvPr');
          const nvPr = desc(node, NS_P, 'nvPr');
          const av = kid(nvPr, 'videoFile') || kid(nvPr, 'audioFile');
          if (av && !decor) {
            // video / audio: the embedded media (p14:media) or the internal linked file
            const embedId = desc(nvPr, NS_P14, 'media')?.getAttributeNS(NS_R, 'embed') || av.getAttributeNS(NS_R, 'link');
            const r = relById(relList, embedId);
            const audio = av.localName === 'audioFile';
            if (r && !r.external && src.has(r.target)) {
              const ext = r.target.split('.').pop().toLowerCase();
              const data = await src.get(r.target);
              const ref = await holdMedia(new Blob([data], { type: MEDIA_TYPES[ext] || (audio ? 'audio/mpeg' : 'video/mp4') }));
              const isNarr = audio && (/narration/i.test(cNvPr?.getAttribute('name') || '') || !!desc(desc(doc, NS_P, 'timing'), NS_P, 'audio')?.getAttribute('isNarration'));
              if (isNarr) { narration = ref; continue; }
              out.push({ id: fileId(node), kind: 'media', media: audio ? 'audio' : 'video', src: ref, title: cNvPr?.getAttribute('name') || (audio ? 'Audio' : 'Video'), alt: cNvPr?.getAttribute('descr') || '', x: px(xf.x), y: py(xf.y), w: px(xf.cx), h: py(xf.cy), rot: 0, ...grp });
              continue;
            }
            out.push(await extShape(node, xf, audio ? 'Linked audio' : 'Linked video', keep, relList));
            continue;
          }
          const p = await picOf(node, relList, xf);
          if (!p || p.unsupported || p.big) {
            if (p?.big) notes.big += 1;
            if (p?.unsupported) notes.unsupported += 1;
            if (!decor) out.push(await extShape(node, xf, p?.unsupported ? `Picture (${p.unsupported})` : p?.big ? 'Picture (over 50 MB)' : 'Picture', keep, relList));
            continue;
          }
          const sr = desc(node, NS_A, 'srcRect');
          const pct = (q) => Number(sr?.getAttribute(q) || 0) / 100000;
          const crop = sr ? validCrop({ l: pct('l'), t: pct('t'), r: pct('r'), b: pct('b') }) : null;
          const maskPrst = desc(kid(node, 'spPr'), NS_A, 'prstGeom')?.getAttribute('prst');
          const mask = Object.entries(PRST).find(([, v]) => v === maskPrst && maskPrst !== 'rect')?.[0];
          const lk = linkOf(cNvPr, relList);
          const shape = { ...(crop ? { crop } : {}), ...(mask ? { mask } : {}), ...(cNvPr?.getAttribute('hidden') === '1' ? { hidden: true } : {}), ...grp, ...(lk ? { link: lk } : {}), id: fileId(node), kind: 'image', x: px(xf.x), y: py(xf.y), w: px(xf.cx), h: py(xf.cy), rot: xf.rot || 0, ...(xf.flipH ? { flipH: true } : {}), ...(xf.flipV ? { flipV: true } : {}), src: p.src, alt: cNvPr?.getAttribute('descr') || '' };
          if (lk?.slidePath) linkFixups.push({ get: () => lk.slidePath, shape });
          out.push(shape);
          continue;
        }
        if (name === 'graphicFrame') {
          const xf0 = graphicXfrm(node);
          if (!xf0) continue;
          const xf = tf(xf0);
          const tbl = desc(node, NS_A, 'tbl');
          if (tbl && !decor) {
            const tblPr = kid(tbl, 'tblPr');
            const firstRow = tblPr?.getAttribute('firstRow') === '1';
            // Column widths (as shares of the table), so the columns keep their proportions.
            const gridW = kids(kid(tbl, 'tblGrid'), 'gridCol').map((g) => Number(g.getAttribute('w')) || 0);
            const totalW = gridW.reduce((a, b) => a + b, 0);
            const sizes = [];
            // A cell side: <a:lnL w="12700"><a:solidFill>…</a:solidFill></a:lnL> (or noFill: no line).
            const sideCss = (tcPr, tag, side) => {
              const ln = kid(tcPr, tag);
              if (!ln) return null;
              if (kid(ln, 'noFill')) return `border-${side}: none`;
              const c = colorOf(kid(ln, 'solidFill'));
              if (!c) return null;
              const pt = Math.max(0.25, Math.round(((Number(ln.getAttribute('w')) || 12700) / 12700) * 4) / 4);
              return `border-${side}: ${pt}pt solid ${c}`;
            };
            const rows = kids(tbl, 'tr').map((tr, ri) => {
              let col = 0;
              return `<tr>${kids(tr, 'tc').map((tc) => {
                const at = col; const spanN = Math.max(1, Number(tc.getAttribute('gridSpan')) || 1);
                col += tc.getAttribute('hMerge') === '1' ? 1 : spanN;
                if (tc.getAttribute('hMerge') === '1' || tc.getAttribute('vMerge') === '1') return '';
                // The cell's text with its own formatting (bold, italic, underline, colour, size, font), as text boxes keep it.
                const cell = textHtml(kid(tc, 'txBody'), null, { k });
                if (cell.size) sizes.push(cell.size);
                const tcPr = kid(tc, 'tcPr');
                const f = colorOf(kid(tcPr, 'solidFill'));
                const width = ri === 0 && totalW ? `width: ${Math.round((gridW.slice(at, at + spanN).reduce((a, b) => a + b, 0) / totalW) * 1000) / 10}%` : null;
                const st = [f && `background-color: ${f}`, { ctr: 'vertical-align: middle', b: 'vertical-align: bottom' }[tcPr?.getAttribute('anchor')], width,
                  sideCss(tcPr, 'lnL', 'left'), sideCss(tcPr, 'lnR', 'right'), sideCss(tcPr, 'lnT', 'top'), sideCss(tcPr, 'lnB', 'bottom')].filter(Boolean).join('; ');
                const span = `${spanN > 1 ? ` colspan="${spanN}"` : ''}${Number(tc.getAttribute('rowSpan')) > 1 ? ` rowspan="${tc.getAttribute('rowSpan')}"` : ''}`;
                const tag = ri === 0 && firstRow ? 'th' : 'td';
                return `<${tag}${span}${st ? ` style="${st}"` : ''}>${cell.html || '<br>'}</${tag}>`;
              }).join('')}</tr>`;
            }).join('');
            // The table's base size: the most common one in its cells (PowerPoint's default for tables is 18 pt).
            const common = sizes.length ? [...sizes.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map())].sort((a, b) => b[1] - a[1])[0][0] : pt2(18 * k);
            // The table style (PowerPoint's built-in styles as the nearest one here) and its options (banded rows…).
            const styleId = kid(tblPr, 'tableStyleId')?.textContent?.trim() || '';
            const cls = ['pp-tbl', `ts-${tableStyleOf(styleId)}`, ...Object.entries(TABLE_FLAGS).filter(([a]) => tblPr?.getAttribute(a) === '1').map(([, c]) => c)].join(' ');
            out.push({ id: fileId(node), kind: 'text', x: px(xf.x), y: py(xf.y), w: px(xf.cx), h: py(xf.cy), rot: 0, ...grp, html: sanitizeHtml(`<table class="${cls}"><tbody>${rows}</tbody></table>`), text: { size: common, valign: 'top' }, ...(/^\{[0-9A-F-]{36}\}$/i.test(styleId) ? { tblStyle: styleId.toUpperCase() } : {}) });
            continue;
          }
          if (decor) continue; // objects on layouts and masters stay in the file as they are
          const uri = desc(node, NS_A, 'graphicData')?.getAttribute('uri') || '';
          const chartRel = /chart/.test(uri) && relById(relList, desc(node, NS_C, 'chart')?.getAttributeNS(NS_R, 'id'));
          let chart = null;
          if (chartRel && !chartRel.external) chart = await readChartModel(src, chartRel.target).catch(() => null);
          // Our own charts come back editable.
          if (chart && /\/wdchart\d+\.xml$/.test(chartRel.target)) { out.push({ id: fileId(node), kind: 'chart', ...chart, ...grp, x: px(xf.x), y: py(xf.y), w: px(xf.cx), h: py(xf.cy), rot: 0, alt: desc(node, NS_P, 'cNvPr')?.getAttribute('descr') || chart.chart.title || 'Chart' }); continue; }
          const label = /chart/.test(uri) ? `Chart${chart?.chart.title ? `: ${chart.chart.title}` : ''}` : /diagram/.test(uri) ? 'SmartArt graphic' : /ole/i.test(uri) ? 'Embedded object' : 'Object';
          // (inside a group too: it stays a member of its group, written back with its parts)
          out.push(await extShape(node, xf, label, { chart, at: xf0, group }, relList));
          continue;
        }
        if ((name === 'AlternateContent' || name === 'contentPart') && !decor) {
          // 2010+ content (ink, Zoom, 3D models, newer objects): kept as is; the fallback picture is shown when there is one.
          const fb = kid(node, 'Fallback');
          const fpic = fb && desc(fb, NS_P, 'pic');
          const fx = fb ? (readXfrm(kid(fpic, 'spPr')) || graphicXfrm(desc(fb, NS_P, 'graphicFrame') || fb)) : null;
          const at = fx || (name === 'contentPart' ? readXfrm(node) || { x: 0, y: 0, cx: 0, cy: 0 } : null);
          if (!at) continue;
          const xf = tf(at);
          const p = fpic ? await picOf(fpic, relList, xf) : null;
          const inner = kid(kid(node, 'Choice'), '*') || kid(node, 'Choice')?.firstElementChild;
          const label = name === 'contentPart' ? 'Ink' : /zm|zoom/i.test(inner?.localName || outerXml(node).slice(0, 400)) ? 'Zoom' : /model3d/i.test(outerXml(node).slice(0, 600)) ? '3D model' : 'Object';
          out.push(await extShape(node, xf, label, { preview: p?.src, at, group }, relList));
        }
      }
    };

    const shapes = [];
    const tree = desc(doc, NS_P, 'spTree');
    if (tree) await walk(tree, (x) => x, null, shapes, rels);
    // Master and layout objects (logos, decoration) are shown behind the slide; they stay in the file as they are.
    if (layoutPath && !layers[layoutPath] && keepPackage) {
      const lay = { master: [], layout: [], hideMaster: layoutDoc?.documentElement?.getAttribute('showMasterSp') === '0' };
      const mTree = desc(masterDoc, NS_P, 'spTree'); const lTree = desc(layoutDoc, NS_P, 'spTree');
      if (mTree && masterPath) await walk(mTree, (x) => x, null, lay.master, await src.rels(masterPath), true);
      if (lTree) await walk(lTree, (x) => x, null, lay.layout, await src.rels(layoutPath), true);
      lay.master.forEach((s) => { s.id = `L${s.id}`; }); lay.layout.forEach((s) => { s.id = `L${s.id}`; });
      layers[layoutPath] = { ...lay, bg: bgOf(layoutDoc) || bgOf(masterDoc) || null };
    }
    // Every layout of the slide's master: its name, kind, placeholder boxes and text styles, and footer boxes, so new
    // slides and Layout changes can use the template's own layouts.
    const LTYPE = { title: 'title', obj: 'content', secHead: 'section', twoObj: 'two', twoTxTwoObj: 'comparison', titleOnly: 'titleOnly', blank: 'blank' };
    const layoutInfo = (lDoc) => {
      const phs = []; const hf = {};
      for (const { key, sp } of phIndex(lDoc)) {
        const mSp = findPh(masterPhs, key)?.sp;
        const x = readXfrm(kid(sp, 'spPr')) || readXfrm(kid(mSp, 'spPr'));
        if (!x) continue;
        const box = { x: px(x.x), y: py(x.y), w: px(x.cx), h: py(x.cy) };
        if (['dt', 'ftr', 'sldNum'].includes(key.type)) { hf[key.type] = { ...box, ...(key.idx ? { idx: key.idx } : {}) }; continue; }
        const ph = ['title', 'ctrTitle'].includes(key.type) ? 'title' : key.type === 'subTitle' ? 'subtitle' : ['body', 'obj'].includes(key.type) ? 'body' : null;
        if (!ph) continue;
        const lv = mergeLevels(levelsOf(kid(txStyles, styleKind(key.type))), mSp ? levelsOf(lstOf(mSp)) : null, levelsOf(lstOf(sp)))[0];
        const bp = desc(desc(sp, NS_P, 'txBody'), NS_A, 'bodyPr'); const mbp = desc(desc(mSp, NS_P, 'txBody'), NS_A, 'bodyPr');
        const anchor = bp?.getAttribute('anchor') || mbp?.getAttribute('anchor');
        const align = { ctr: 'center', r: 'right', just: 'justify' }[lv.algn];
        const color = lv.color || txColor;
        phs.push({ ph, ...(key.idx ? { phIdx: key.idx } : {}), ...box, text: {
          size: pt2((lv.size || (ph === 'title' ? 44 : 28)) * k), valign: anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top', ...(align ? { align } : {}),
          font: lv.font || (ph === 'title' ? fonts.major : fonts.minor), ...(color ? { color } : {}), ...(lv.b ? { b: true } : {}), ...bodyText(bp, mbp, k) } });
      }
      const t = lDoc.documentElement.getAttribute('type');
      return { name: desc(lDoc, NS_P, 'cSld')?.getAttribute('name') || 'Custom Layout', type: LTYPE[t] || (phs.length ? 'content' : 'blank'), phs, hf };
    };
    if (masterPath && keepPackage && !seenMasters.has(masterPath)) {
      seenMasters.add(masterPath);
      if (!fileTheme) fileTheme = { scheme, fonts };
      for (const r of await src.rels(masterPath)) {
        if (!/\/slideLayout$/.test(r.type)) continue;
        const lDoc = r.target === layoutPath ? layoutDoc : await src.xml(r.target);
        if (!lDoc?.documentElement) continue;
        if (!layers[r.target]) {
          const lay = { master: [], layout: [], hideMaster: lDoc.documentElement.getAttribute('showMasterSp') === '0' };
          const mTree = desc(masterDoc, NS_P, 'spTree'); const lTree = desc(lDoc, NS_P, 'spTree');
          if (mTree) await walk(mTree, (x) => x, null, lay.master, await src.rels(masterPath), true);
          if (lTree) await walk(lTree, (x) => x, null, lay.layout, await src.rels(r.target), true);
          lay.master.forEach((s) => { s.id = `L${s.id}`; }); lay.layout.forEach((s) => { s.id = `L${s.id}`; });
          layers[r.target] = { ...lay, bg: bgOf(lDoc) || bgOf(masterDoc) || null };
        }
        Object.assign(layers[r.target], layoutInfo(lDoc));
      }
    }

    let noteText = '';
    let notesHtml = '';
    const notesPath = rels.find((r) => /notesSlide$/.test(r.type))?.target;
    const nd = notesPath && await src.xml(notesPath);
    if (nd) {
      for (const sp of nd.getElementsByTagNameNS(NS_P, 'sp')) {
        const key = phKey(sp);
        if (key?.type !== 'body') continue;
        noteText = [...sp.getElementsByTagNameNS(NS_A, 'p')].map((pp) => [...pp.getElementsByTagNameNS(NS_A, 't')].map((x) => cleanText(x.textContent)).join('')).join('\n').trim();
        // the formatting (bold, colours, bullets) is kept too, for as long as the notes aren't edited here
        if (noteText) notesHtml = textHtml(kid(sp, 'txBody'), null, { levels: levelsOf(null), k: 1 }).html;
      }
    }
    const comments = await readComments(src, slidePath, rels, presRels, spids, (x, y) => {
      const ex = (x / 576) * 96 * k; const ey = (y / 576) * 96 * ky;
      return shapes.find((s) => Math.abs(s.x + s.w - ex) < 4 && Math.abs(s.y - ey) < 4)?.id || null;
    });
    const trn = readSlideTransition(doc.documentElement, soundKeyOf);
    const id = idOfPath.get(slidePath) || uid('sl');
    fileSlideId.set(sid.getAttribute('id'), id);
    slideByPath.set(slidePath, id);
    slides.push({
      id, layout: 'blank', bg: bgOf(doc) || null, hidden: doc.documentElement.getAttribute('show') === '0', notes: noteText, ...(notesHtml ? { notesHtml } : {}),
      ...(doc.documentElement.getAttribute('showMasterSp') === '0' ? { hideGraphics: true } : {}),
      transition: trn || { type: 'none', dur: 0.6 }, shapes, comments,
      ...(narration ? { narration } : {}),
      anims: readTiming(desc(doc, NS_P, 'timing'), (f) => spids.get(String(f)) || groupSpids.get(String(f)) || null, target),
      src: slidePath, ...(keepPackage ? { srcLayout: layoutPath, srcPkg: pkgRef } : {}),
    });
    for (const f of autoplaySpids(desc(doc, NS_P, 'timing'))) { const m = shapes.find((s) => s.id === spids.get(f) && s.kind === 'media'); if (m) m.autoplay = true; }
    hfs.push({ date: !!hfFound.date, dateText: hfFound.dateText || '', number: !!hfFound.number, footer: hfFound.footer || '', skipTitle: false });
  }
  // Header & Footer: the same on every slide → the deck's setting; otherwise each slide keeps its own.
  let hf;
  const hfKey = (x) => JSON.stringify(x);
  if (hfs.some((x) => x.date || x.number || x.footer)) {
    if (hfs.every((x) => hfKey(x) === hfKey(hfs[0]))) hf = hfs[0];
    else slides.forEach((sl, i) => { sl.hf = hfs[i]; });
  }
  // The file's theme colours and fonts, for new slides, tables and charts made here.
  const hexOf = (v) => (v && /^[0-9A-F]{6}$/.test(v) ? `#${v}` : undefined);
  const custom = fileTheme ? { title: hexOf(fileTheme.scheme.dk1), text: hexOf(fileTheme.scheme.dk1), accent: hexOf(fileTheme.scheme.accent1), accent2: hexOf(fileTheme.scheme.accent2), heading: fileTheme.fonts.major, body: fileTheme.fonts.minor } : null;
  // Links to other slides: file paths → slide ids
  const slideIdOfPath = (p) => slideByPath.get(p) || null;
  for (const f of linkFixups) { const sid2 = slideIdOfPath(f.get()); if (f.shape) { if (sid2) f.shape.link = { slide: sid2 }; else delete f.shape.link; } }

  // Sections (p14:sectionLst) and custom shows
  const sections = [];
  for (const sec of pres.getElementsByTagNameNS(NS_P14, 'section')) {
    const first = sec.getElementsByTagNameNS(NS_P14, 'sldId')[0]?.getAttribute('id');
    const sid2 = first && fileSlideId.get(first);
    if (sid2) sections.push({ id: uid('sec'), name: sec.getAttribute('name') || 'Untitled Section', first: sid2 });
  }
  const customShows = [];
  for (const cs of pres.getElementsByTagNameNS(NS_P, 'custShow')) {
    const ids = [...cs.getElementsByTagNameNS(NS_P, 'sld')].map((x) => slideIdOfPath(relById(presRels, x.getAttributeNS(NS_R, 'id'))?.target)).filter(Boolean);
    if (ids.length) customShows.push({ id: uid('cs'), name: cs.getAttribute('name') || 'Custom Show', slides: ids });
  }
  // Slide show settings
  let show;
  const propsPath = presRels.find((r) => /\/presProps$/.test(r.type))?.target;
  const sp = propsPath && desc(await src.xml(propsPath), NS_P, 'showPr');
  if (sp) {
    const pen = desc(desc(sp, NS_P, 'penClr'), NS_A, 'srgbClr')?.getAttribute('val');
    show = { loop: sp.getAttribute('loop') === '1', kiosk: !!kid(sp, 'kiosk'), narr: sp.getAttribute('showNarration') !== '0', anims: sp.getAttribute('showAnimation') !== '0', timings: sp.getAttribute('useTimings') !== '0', ...(pen ? { pen: `#${pen}` } : {}) };
  }
  // What the editor shows differently (a one-time notice when the file is opened for editing; never saved with the
  // deck, and shown to the person who opened the file, so it is written in their language).
  const importNotes = [];
  if (notes.placeholders) importNotes.push(t('{n, plural, one {# object (charts, SmartArt, embedded objects, ink or pictures in formats browsers can\'t show) is shown here as a preview or a placeholder. It is kept unchanged when you save or download, and can be moved, resized or deleted.} other {# objects (charts, SmartArt, embedded objects, ink or pictures in formats browsers can\'t show) are shown here as a preview or a placeholder. They are kept unchanged when you save or download, and can be moved, resized or deleted.}}', { n: notes.placeholders }));
  if (notes.big) importNotes.push(t('{n, plural, one {# picture is larger than 50 MB and is kept in the file without being opened here.} other {# pictures are larger than 50 MB and are kept in the file without being opened here.}}', { n: notes.big }));
  if (!keepPackage) importNotes.push(t('Slide masters, layouts and objects the editor can’t edit are not kept.'));
  if (src.damaged.length) {
    const kinds = [...new Set(src.damaged.map((p) => (/notesSlide/.test(p) ? t('speaker notes') : /comment/i.test(p) ? t('comments') : /chart/.test(p) ? t('charts') : /diagram/.test(p) ? 'SmartArt' : /slideLayout|slideMaster/.test(p) ? t('layouts') : /theme/.test(p) ? t('the theme') : t('other parts'))))];
    importNotes.unshift(t('Some parts of this file are damaged and were left out: {parts}. The slides themselves opened; check them before saving over the file.', { parts: kinds.join(', ') }));
  }
  importNotes.push(t('Text keeps its words, sizes, colours and bullets; some advanced effects (text gradients, 3-D, custom tab stops) are shown and saved in a simpler form.'));
  const deck = normalizeDeck({ size, theme: 'office', slides, sections, customShows, ...(show ? { show } : {}), ...(hf ? { hf } : {}), ...(custom ? { custom } : {}),
    ...(keepPackage ? { pkg: { ref: pkgRef, size: blob.size || 0, place: { k, ox: 0, oy: 0 } }, layers } : {}) });
  deck.importNotes = importNotes;
  return deck;
}

/** Comments of a slide (legacy p:cmLst or modern p188 comments) → [{ id, author, at, text, replies, resolved, shapeId }]. */
async function readComments(src, slidePath, rels, presRels, spids, shapeAt) {
  const out = [];
  const legacy = rels.find((r) => /\/comments$/.test(r.type) && !/2018/.test(r.type));
  if (legacy) {
    const authorsPath = presRels.find((r) => /commentAuthors$/.test(r.type))?.target;
    const ad = authorsPath && await src.xml(authorsPath);
    const names = new Map([...(ad ? ad.getElementsByTagNameNS(NS_P, 'cmAuthor') : [])].map((a) => [a.getAttribute('id'), a.getAttribute('name') || 'Unknown']));
    const d = await src.xml(legacy.target);
    const byKey = new Map();
    for (const c of d ? d.getElementsByTagNameNS(NS_P, 'cm') : []) {
      const author = names.get(c.getAttribute('authorId')) || 'Unknown';
      const at = Date.parse(`${c.getAttribute('dt') || ''}${/Z|[+-]\d\d:?\d\d$/.test(c.getAttribute('dt') || '') ? '' : 'Z'}`) || 0;
      const text = kid(c, 'text')?.textContent || '';
      const parent = c.getElementsByTagNameNS(NS_P15, 'parentCm')[0];
      if (parent) { const p = byKey.get(`${parent.getAttribute('authorId')}:${parent.getAttribute('idx')}`); if (p) { p.replies.push({ author, at, text }); continue; } }
      const st = c.getElementsByTagName('*').find((x) => x.localName === 'state' && x.namespaceURI === 'urn:workdrive:comments');
      const pos = kid(c, 'pos');
      const shapeId = shapeAt(Number(pos?.getAttribute('x') || 0), Number(pos?.getAttribute('y') || 0));
      const item = { id: uid('cm'), author, at, text, replies: [], ...(st?.getAttribute('resolved') === '1' ? { resolved: true } : {}), ...(shapeId ? { shapeId } : {}) };
      byKey.set(`${c.getAttribute('authorId')}:${c.getAttribute('idx')}`, item);
      out.push(item);
    }
    // anchored shapes: our export names the shape's id in the file; map it through the slide's shape ids
    return out;
  }
  const modern = rels.find((r) => /2018\/10\/relationships\/comments$/.test(r.type));
  if (modern) {
    const authorsPath = presRels.find((r) => /relationships\/authors$/.test(r.type))?.target;
    const ad = authorsPath && await src.xml(authorsPath);
    const names = new Map([...(ad ? ad.getElementsByTagName('*').filter((x) => x.localName === 'author') : [])].map((a) => [a.getAttribute('id'), a.getAttribute('name') || 'Unknown']));
    const d = await src.xml(modern.target);
    const textOf = (el) => [...(kid(el, 'txBody')?.getElementsByTagNameNS(NS_A, 'p') || [])].map((p) => [...p.getElementsByTagNameNS(NS_A, 't')].map((t) => t.textContent).join('')).join('\n');
    for (const c of d ? kids(d.documentElement, 'cm') : []) {
      const replies = kids(kid(c, 'replyLst'), 'reply').map((r) => ({ author: names.get(r.getAttribute('authorId')) || 'Unknown', at: Date.parse(r.getAttribute('created') || '') || 0, text: textOf(r) }));
      out.push({ id: uid('cm'), author: names.get(c.getAttribute('authorId')) || 'Unknown', at: Date.parse(c.getAttribute('created') || '') || 0, text: textOf(c), replies, ...(c.getAttribute('status') === 'resolved' ? { resolved: true } : {}) });
    }
  }
  void spids;
  return out;
}

/** A custom geometry's first path as an SVG path in a 0..100 box (for drawing it in the editor). */
function custPath(custGeom) {
  const path = custGeom.getElementsByTagNameNS(NS_A, 'path')[0];
  if (!path) return null;
  const w = Number(path.getAttribute('w')) || 0; const h = Number(path.getAttribute('h')) || 0;
  const pts = [...path.getElementsByTagNameNS(NS_A, 'pt')].map((p) => [Number(p.getAttribute('x')) || 0, Number(p.getAttribute('y')) || 0]);
  const W = w || Math.max(1, ...pts.map((p) => p[0])); const H = h || Math.max(1, ...pts.map((p) => p[1]));
  const f = ([x, y]) => `${Math.round((x / W) * 10000) / 100} ${Math.round((y / H) * 10000) / 100}`;
  let d = '';
  for (const c of path.children) {
    const ps = [...c.getElementsByTagNameNS(NS_A, 'pt')].map((p) => [Number(p.getAttribute('x')) || 0, Number(p.getAttribute('y')) || 0]);
    if (c.localName === 'moveTo' && ps[0]) d += `M${f(ps[0])} `;
    else if (c.localName === 'lnTo' && ps[0]) d += `L${f(ps[0])} `;
    else if (c.localName === 'cubicBezTo' && ps.length === 3) d += `C${ps.map(f).join(' ')} `;
    else if (c.localName === 'quadBezTo' && ps.length === 2) d += `Q${ps.map(f).join(' ')} `;
    else if (c.localName === 'close') d += 'Z ';
  }
  return d.trim() || null;
}

export { isMediaRef };

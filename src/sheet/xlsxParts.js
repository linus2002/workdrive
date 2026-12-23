// The parts of an .xlsx beyond cells and styles: hyperlinks, notes and threaded comments, conditional formatting,
// data validation, page setup / print settings, sparklines, and drawings (charts as real DrawingML charts,
// pictures, shapes and text boxes). Writers return XML strings; readers take parsed worksheet / part documents.
import { cellName, colName, parseDateText, serialToDate, parseRangeName, quoteSheet, toFileFormula, fromFileFormula, scopedNameKey } from './formula';
import { chartData, seriesData } from './charts';
import { hasSeries, splitRef } from './chartRefs.js';
import { passwordLost } from './xlsxProtect';
import { CF_STYLES, SCALES } from './workbook';

export const xmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
const hex6 = (c) => String(c || '').replace('#', '').toUpperCase().padStart(6, '0').slice(-6);
const argb = (c) => `FF${hex6(c)}`;
const rangeRef = (g) => (g.r1 === g.r2 && g.c1 === g.c2 ? cellName(g.r1, g.c1) : `${cellName(g.r1, g.c1)}:${cellName(g.r2, g.c2)}`);
const absRef = (g) => `$${colName(g.c1)}$${g.r1 + 1}${g.r1 === g.r2 && g.c1 === g.c2 ? '' : `:$${colName(g.c2)}$${g.r2 + 1}`}`;
export const sheetRef = (name, g) => `${quoteSheet(name)}!${absRef(g)}`;
const cellKey = (ref) => { const g = parseRangeName(ref); return g ? `${g.r1},${g.c1}` : null; };
const kids = (el, local) => [...(el?.childNodes || [])].filter((n) => n.nodeType === 1 && n.localName === local);
const kid = (el, local) => kids(el, local)[0] || null;
// Descendants by local name, any namespace (the browser's own lookup: copying every element of a big sheet into
// an array to filter it took most of a second per call on a 50,000-row file).
const desc = (el, local) => (el ? [...el.getElementsByTagNameNS('*', local)] : []);
const attr = (el, n) => el?.getAttribute(n) ?? null;
const guid = (n) => `{00000000-0000-4000-8000-${n.toString(16).toUpperCase().padStart(12, '0')}}`;
const EMU = 9525; // per pixel at 96 dpi

export const NS = {
  r: 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  rel: (t) => `http://schemas.openxmlformats.org/officeDocument/2006/relationships/${t}`,
  person: 'http://schemas.microsoft.com/office/2017/10/relationships/person',
  threaded: 'http://schemas.microsoft.com/office/2017/10/relationships/threadedComment',
};

/* ---------------- Writing ---------------- */

/** Hyperlinks: web / mail links point at external targets through the sheet's relationships. */
export function hyperlinksXml(s, rels) {
  const list = Object.entries(s.links || {}).filter(([, u]) => u);
  if (!list.length) return '';
  return `<hyperlinks>${list.map(([k, u]) => {
    const [r, c] = k.split(',').map(Number);
    if (String(u).startsWith('#')) return `<hyperlink ref="${cellName(r, c)}" location="${xmlEsc(String(u).slice(1))}" display="${xmlEsc(String(u).slice(1))}"/>`;
    const id = rels.add(NS.rel('hyperlink'), u, true);
    return `<hyperlink ref="${cellName(r, c)}" r:id="${id}"/>`;
  }).join('')}</hyperlinks>`;
}

/**
 * Notes become legacy comments; comment threads become threaded comments (Excel 365) plus the legacy copy Excel
 * writes for older versions. Returns the parts to add, or null when the sheet has neither.
 */
export function commentsParts(s, n, people) {
  const notes = Object.entries(s.notes || {}).filter(([, t]) => t);
  const threads = Object.entries(s.comments || {}).filter(([, t]) => t?.thread?.length);
  if (!notes.length && !threads.length) return null;
  const threadKeys = new Set(threads.map(([k]) => k));
  const authors = [];
  const authorId = (a) => { let i = authors.indexOf(a); if (i < 0) { authors.push(a); i = authors.length - 1; } return i; };
  const items = [];
  const tc = [];
  let gid = n * 10000;
  for (const [k, th] of threads) {
    const [r, c] = k.split(',').map(Number);
    const ids = th.thread.map(() => guid(++gid));
    const legacy = `[Threaded comment]\n\nComment:\n    ${th.thread[0].text}${th.thread.slice(1).map((p) => `\nReply:\n    ${p.text}`).join('')}`;
    items.push({ r, c, author: `tc=${ids[0]}`, text: legacy });
    th.thread.forEach((p, i) => {
      const at = new Date(Number(p.at) || Date.now()).toISOString().replace(/Z$/, '');
      tc.push(`<threadedComment ref="${cellName(r, c)}" dT="${at}" personId="${people.id(p.author || 'Author')}" id="${ids[i]}"${i ? ` parentId="${ids[0]}"` : ''}${!i && th.resolved ? ' done="1"' : ''}><text>${xmlEsc(p.text || '')}</text></threadedComment>`);
    });
  }
  for (const [k, text] of notes) {
    if (threadKeys.has(k)) continue; // a cell holds a note or a comment, not both (as in Excel)
    const [r, c] = k.split(',').map(Number);
    items.push({ r, c, author: 'Author', text });
  }
  items.sort((a, b) => a.r - b.r || a.c - b.c);
  const list = items.map((x) => `<comment ref="${cellName(x.r, x.c)}" authorId="${authorId(x.author)}"><text><t xml:space="preserve">${xmlEsc(x.text)}</t></text></comment>`).join('');
  const comments = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors>${authors.map((a) => `<author>${xmlEsc(a)}</author>`).join('')}</authors><commentList>${list}</commentList></comments>`;
  const shapes = items.map((x, i) => `<v:shape id="_x0000_s${n * 1024 + 1 + i}" type="#_x0000_t202" style="position:absolute;margin-left:59.25pt;margin-top:1.5pt;width:144pt;height:72pt;z-index:${i + 1};visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>${x.c + 1}, 15, ${x.r}, 2, ${x.c + 3}, 15, ${x.r + 4}, 16</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>${x.r}</x:Row><x:Column>${x.c}</x:Column></x:ClientData></v:shape>`).join('');
  const vml = `<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="${n}"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>${shapes}</xml>`;
  const threaded = tc.length ? `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><ThreadedComments xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments" xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${tc.join('')}</ThreadedComments>` : null;
  return { comments, vml, threaded };
}
/** The people who wrote threaded comments (xl/persons/person.xml). */
export function makePeople() {
  const list = [];
  return {
    list,
    id(name) { let p = list.find((x) => x.name === name); if (!p) { p = { name, id: guid(900000 + list.length + 1) }; list.push(p); } return p.id; },
    xml: () => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><personList xmlns="http://schemas.microsoft.com/office/spreadsheetml/2018/threadedcomments" xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${list.map((p) => `<person displayName="${xmlEsc(p.name)}" id="${p.id}" userId="${xmlEsc(p.name)}" providerId="None"/>`).join('')}</personList>`,
  };
}

const CF_OPS = { gt: 'greaterThan', lt: 'lessThan', ge: 'greaterThanOrEqual', le: 'lessThanOrEqual', eq: 'equal', ne: 'notEqual', between: 'between', notBetween: 'notBetween' };
/** All the areas a rule covers, as an sqref ("A1:A9 C1:C9"). */
const sqrefOf = (rule) => [rule.range, ...(rule.more || [])].filter(Boolean).map(rangeRef).join(' ');
/** A rule's value as a formula: a number, text in quotes, or a formula (=$B$1 → $B$1). */
export const cfOperand = (v) => {
  const t = String(v ?? '').trim();
  if (t.startsWith('=') && t.length > 1) return toFileFormula(t.slice(1));
  return t !== '' && !Number.isNaN(Number(t)) ? String(Number(t)) : `"${String(v ?? '').replace(/"/g, '""')}"`;
};
/** The formula Excel writes with each "time period" rule (`a` is the top-left cell). */
const PERIOD_FORMULA = {
  today: (a) => `FLOOR(${a},1)=TODAY()`,
  yesterday: (a) => `FLOOR(${a},1)=TODAY()-1`,
  tomorrow: (a) => `FLOOR(${a},1)=TODAY()+1`,
  last7Days: (a) => `AND(TODAY()-FLOOR(${a},1)<=6,FLOOR(${a},1)<=TODAY())`,
  thisWeek: (a) => `AND(TODAY()-ROUNDDOWN(${a},0)<=WEEKDAY(TODAY())-1,ROUNDDOWN(${a},0)-TODAY()<=7-WEEKDAY(TODAY()))`,
  lastWeek: (a) => `AND(TODAY()-ROUNDDOWN(${a},0)>=(WEEKDAY(TODAY())),TODAY()-ROUNDDOWN(${a},0)<(WEEKDAY(TODAY())+7))`,
  nextWeek: (a) => `AND(ROUNDDOWN(${a},0)-TODAY()>(7-WEEKDAY(TODAY())),ROUNDDOWN(${a},0)-TODAY()<(15-WEEKDAY(TODAY())))`,
  thisMonth: (a) => `AND(MONTH(${a})=MONTH(TODAY()),YEAR(${a})=YEAR(TODAY()))`,
  lastMonth: (a) => `AND(MONTH(${a})=MONTH(EDATE(TODAY(),0-1)),YEAR(${a})=YEAR(EDATE(TODAY(),0-1)))`,
  nextMonth: (a) => `AND(MONTH(${a})=MONTH(EDATE(TODAY(),0+1)),YEAR(${a})=YEAR(EDATE(TODAY(),0+1)))`,
};
export const CF_PERIODS = Object.keys(PERIOD_FORMULA);
/**
 * Conditional formatting rules; highlight styles go in the styles' dxfs list (`dxf(xml)` → its index). The last
 * rule in the list is the newest and wins where rules overlap, so it gets Excel's top priority (1).
 */
export function conditionalXml(s, dxf) {
  const list = s.cf || [];
  let priority = list.length + 1;
  return list.map((rule) => {
    const g = rule.range;
    priority -= 1;
    if (!g) return '';
    const sq = sqrefOf(rule);
    const tl = cellName(g.r1, g.c1);
    const st = rule.style === 'custom' ? rule : CF_STYLES[rule.style] || CF_STYLES.red;
    const d = () => dxf(`<dxf>${st.color || st.b || st.i ? `<font>${st.b ? '<b/>' : ''}${st.i ? '<i/>' : ''}${st.color ? `<color rgb="${argb(st.color)}"/>` : ''}</font>` : ''}${st.fill ? `<fill><patternFill><bgColor rgb="${argb(st.fill)}"/></patternFill></fill>` : ''}</dxf>`);
    const p = `priority="${priority}"`;
    const f = (x) => `<formula>${xmlEsc(x)}</formula>`;
    const text = String(rule.a ?? '');
    const lit = `"${text.replace(/"/g, '""')}"`;
    let body;
    switch (rule.type) {
      case 'gt': case 'lt': case 'ge': case 'le': case 'eq': case 'ne': body = `<cfRule type="cellIs" dxfId="${d()}" ${p} operator="${CF_OPS[rule.type]}">${f(cfOperand(rule.a))}</cfRule>`; break;
      case 'between': case 'notBetween': {
        const both = [rule.a, rule.b].every((x) => x !== '' && x != null && !Number.isNaN(Number(x)));
        const [lo, hi] = both ? [Math.min(Number(rule.a), Number(rule.b)), Math.max(Number(rule.a), Number(rule.b))] : [rule.a, rule.b];
        body = `<cfRule type="cellIs" dxfId="${d()}" ${p} operator="${rule.type}">${f(cfOperand(lo))}${f(cfOperand(hi))}</cfRule>`;
        break;
      }
      case 'formula': body = `<cfRule type="expression" dxfId="${d()}" ${p}>${f(toFileFormula(String(rule.a ?? '').replace(/^=/, '')))}</cfRule>`; break;
      case 'text': body = `<cfRule type="containsText" dxfId="${d()}" ${p} operator="containsText" text="${xmlEsc(text)}">${f(`NOT(ISERROR(SEARCH(${lit},${tl})))`)}</cfRule>`; break;
      case 'notText': body = `<cfRule type="notContainsText" dxfId="${d()}" ${p} operator="notContains" text="${xmlEsc(text)}">${f(`ISERROR(SEARCH(${lit},${tl}))`)}</cfRule>`; break;
      case 'begins': body = `<cfRule type="beginsWith" dxfId="${d()}" ${p} operator="beginsWith" text="${xmlEsc(text)}">${f(`LEFT(${tl},LEN(${lit}))=${lit}`)}</cfRule>`; break;
      case 'ends': body = `<cfRule type="endsWith" dxfId="${d()}" ${p} operator="endsWith" text="${xmlEsc(text)}">${f(`RIGHT(${tl},LEN(${lit}))=${lit}`)}</cfRule>`; break;
      case 'blank': body = `<cfRule type="containsBlanks" dxfId="${d()}" ${p}>${f(`LEN(TRIM(${tl}))=0`)}</cfRule>`; break;
      case 'notBlank': body = `<cfRule type="notContainsBlanks" dxfId="${d()}" ${p}>${f(`LEN(TRIM(${tl}))>0`)}</cfRule>`; break;
      case 'errors': body = `<cfRule type="containsErrors" dxfId="${d()}" ${p}>${f(`ISERROR(${tl})`)}</cfRule>`; break;
      case 'noErrors': body = `<cfRule type="notContainsErrors" dxfId="${d()}" ${p}>${f(`NOT(ISERROR(${tl}))`)}</cfRule>`; break;
      case 'period': { const pf = PERIOD_FORMULA[rule.a] || PERIOD_FORMULA.today; body = `<cfRule type="timePeriod" dxfId="${d()}" ${p} timePeriod="${PERIOD_FORMULA[rule.a] ? rule.a : 'today'}">${f(pf(tl))}</cfRule>`; break; }
      case 'dup': body = `<cfRule type="duplicateValues" dxfId="${d()}" ${p}/>`; break;
      case 'unique': body = `<cfRule type="uniqueValues" dxfId="${d()}" ${p}/>`; break;
      case 'top': case 'bottom': body = `<cfRule type="top10" dxfId="${d()}" ${p} rank="${Math.max(1, Number(rule.a) || 10)}"${rule.pct ? ' percent="1"' : ''}${rule.type === 'bottom' ? ' bottom="1"' : ''}/>`; break;
      case 'above': body = `<cfRule type="aboveAverage" dxfId="${d()}" ${p}/>`; break;
      case 'below': body = `<cfRule type="aboveAverage" dxfId="${d()}" ${p} aboveAverage="0"/>`; break;
      case 'bars': body = `<cfRule type="dataBar" ${p}><dataBar><cfvo type="min"/><cfvo type="max"/><color rgb="${argb(rule.color || '#638EC6')}"/></dataBar></cfRule>`; break;
      case 'scale': {
        const stops = rule.stops || (SCALES[rule.scale] || SCALES.gyr).stops;
        const cfvo = stops.length === 3 ? '<cfvo type="min"/><cfvo type="percentile" val="50"/><cfvo type="max"/>' : '<cfvo type="min"/><cfvo type="max"/>';
        body = `<cfRule type="colorScale" ${p}><colorScale>${cfvo}${stops.map((x) => `<color rgb="${argb(x)}"/>`).join('')}</colorScale></cfRule>`;
        break;
      }
      default: return '';
    }
    return `<conditionalFormatting sqref="${sq}">${body}</conditionalFormatting>`;
  }).join('');
}

const DV_OPS = { between: 'between', notBetween: 'notBetween', '=': 'equal', '<>': 'notEqual', '>': 'greaterThan', '<': 'lessThan', '>=': 'greaterThanOrEqual', '<=': 'lessThanOrEqual' };
/** Data validation rules (list, whole, decimal, date, time, text length, custom) with their input and error messages. */
export function validationXml(s) {
  const rules = (s.validation || []).filter((v) => v.range && v.type && v.type !== 'any');
  if (!rules.length) return '';
  const val = (v, type) => {
    const t = String(v ?? '').trim();
    if (t.startsWith('=')) return t.slice(1);
    if (type === 'date' || type === 'time') { const d = parseDateText(t); if (d != null && !Number.isNaN(d)) return String(d); }
    return t;
  };
  return `<dataValidations count="${rules.length}">${rules.map((v) => {
    const a = [`type="${v.type === 'textLength' ? 'textLength' : v.type}"`];
    if (v.type !== 'list' && v.type !== 'custom') a.push(`operator="${DV_OPS[v.op || 'between']}"`);
    if (v.errorStyle && v.errorStyle !== 'stop') a.push(`errorStyle="${v.errorStyle === 'info' ? 'information' : 'warning'}"`);
    if (v.allowBlank !== false) a.push('allowBlank="1"');
    if (v.type === 'list' && v.dropdown === false) a.push('showDropDown="1"'); // the attribute hides the arrow
    if (v.showInput !== false) a.push('showInputMessage="1"');
    if (v.showError !== false) a.push('showErrorMessage="1"');
    if (v.errorTitle) a.push(`errorTitle="${xmlEsc(v.errorTitle)}"`);
    if (v.errorMsg) a.push(`error="${xmlEsc(v.errorMsg)}"`);
    if (v.inputTitle) a.push(`promptTitle="${xmlEsc(v.inputTitle)}"`);
    if (v.inputMsg) a.push(`prompt="${xmlEsc(v.inputMsg)}"`);
    a.push(`sqref="${sqrefOf(v)}"`);
    let f;
    if (v.type === 'list') {
      const src = String(v.list || '').trim();
      f = `<formula1>${xmlEsc(src.startsWith('=') ? src.slice(1) : `"${src.split(',').map((x) => x.trim()).join(',').replace(/"/g, '""')}"`)}</formula1>`;
    } else if (v.type === 'custom') f = `<formula1>${xmlEsc(toFileFormula(String(v.a || '').replace(/^=/, '')))}</formula1>`;
    else {
      const two = !v.op || v.op === 'between' || v.op === 'notBetween';
      f = `<formula1>${xmlEsc(val(v.a, v.type))}</formula1>${two ? `<formula2>${xmlEsc(val(v.b ?? v.a, v.type))}</formula2>` : ''}`;
    }
    return `<dataValidation ${a.join(' ')}>${f}</dataValidation>`;
  }).join('')}</dataValidations>`;
}

const PAPER_CODE = { letter: 1, tabloid: 3, legal: 5, executive: 7, a3: 8, a4: 9, a5: 11 };
const MARGIN_PRESETS = { normal: { t: 0.75, b: 0.75, l: 0.7, r: 0.7 }, wide: { t: 1, b: 1, l: 1, r: 1 }, narrow: { t: 0.75, b: 0.75, l: 0.25, r: 0.25 } };
/** Page setup: { sheetPr, after } — sheetPr holds fit-to-page; `after` is printOptions … colBreaks in schema order. */
export function printXml(s) {
  const p = s.print || {};
  const m = typeof p.margins === 'object' && p.margins ? p.margins : MARGIN_PRESETS[p.margins] || MARGIN_PRESETS.normal;
  const fit = !!(Number(p.fitW) || Number(p.fitH));
  let out = '';
  if (p.gridlines || p.headings) out += `<printOptions${p.headings ? ' headings="1"' : ''}${p.gridlines ? ' gridLines="1"' : ''}/>`;
  out += `<pageMargins left="${m.l}" right="${m.r}" top="${m.t}" bottom="${m.b}" header="0.3" footer="0.3"/>`;
  const ps = [`paperSize="${PAPER_CODE[p.size] || 1}"`];
  if (p.scale && Number(p.scale) !== 100) ps.push(`scale="${Math.round(Number(p.scale))}"`);
  if (fit) ps.push(`fitToWidth="${Number(p.fitW) || 0}"`, `fitToHeight="${Number(p.fitH) || 0}"`);
  ps.push(`orientation="${p.orient === 'landscape' ? 'landscape' : 'portrait'}"`);
  out += `<pageSetup ${ps.join(' ')}/>`;
  if (p.header || p.footer) out += `<headerFooter>${p.header ? `<oddHeader>${xmlEsc(`&C${String(p.header).replace(/&/g, '&&')}`)}</oddHeader>` : ''}${p.footer ? `<oddFooter>${xmlEsc(`&C${String(p.footer).replace(/&/g, '&&')}`)}</oddFooter>` : ''}</headerFooter>`;
  const brk = (tag, list, max) => (list?.length ? `<${tag} count="${list.length}" manualBreakCount="${list.length}">${list.map((i) => `<brk id="${i}" max="${max}" man="1"/>`).join('')}</${tag}>` : '');
  out += brk('rowBreaks', p.rowBreaks, 16383) + brk('colBreaks', p.colBreaks, 1048575);
  return { sheetPr: fit ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : '', after: out };
}

const SPARK_TYPE = { line: null, column: 'column', winloss: 'stacked' };
/** Sparklines, as Excel 2010's x14 extension (one group per kind). */
export function sparklinesExt(s) {
  const byKind = {};
  for (const [k, sp] of Object.entries(s.sparks || {})) {
    if (!sp?.range) continue;
    const [r, c] = k.split(',').map(Number);
    (byKind[sp.kind || 'line'] ||= []).push(`<x14:sparkline><xm:f>${xmlEsc(sheetRef(s.name, sp.range))}</xm:f><xm:sqref>${cellName(r, c)}</xm:sqref></x14:sparkline>`);
  }
  const kinds = Object.keys(byKind);
  if (!kinds.length) return '';
  const groups = kinds.map((kd) => `<x14:sparklineGroup displayEmptyCellsAs="gap"${SPARK_TYPE[kd] ? ` type="${SPARK_TYPE[kd]}"` : ''}><x14:colorSeries rgb="FF376092"/><x14:colorNegative rgb="FFD00000"/><x14:colorAxis rgb="FF000000"/><x14:colorMarkers rgb="FFD00000"/><x14:colorFirst rgb="FFD00000"/><x14:colorLast rgb="FFD00000"/><x14:colorHigh rgb="FFD00000"/><x14:colorLow rgb="FFD00000"/><x14:sparklines>${byKind[kd].join('')}</x14:sparklines></x14:sparklineGroup>`).join('');
  return `<ext uri="{05C60535-1F16-4fd2-B633-F4F36F0B64E0}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:sparklineGroups xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main">${groups}</x14:sparklineGroups></ext>`;
}

/* ----- Drawings ----- */

const PRESET = {
  line: 'line', arrowLine: 'line', lineUp: 'line', rect: 'rect', round: 'roundRect', ellipse: 'ellipse', triangle: 'triangle', rtriangle: 'rtTriangle',
  diamond: 'diamond', pentagon: 'pentagon', hexagon: 'hexagon', plus: 'plus', rarrow: 'rightArrow', larrow: 'leftArrow', uarrow: 'upArrow',
  darrow: 'downArrow', chevron: 'chevron', star5: 'star5', star8: 'star8', callout: 'wedgeRectCallout',
};
const MIME_EXT = { 'image/png': 'png', 'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/gif': 'gif', 'image/bmp': 'bmp' };
/** Can this object be written into an .xlsx drawing? */
export function drawable(o) {
  if (o.type === 'chart') return !!o.range || hasSeries(o) || typeof o.raw === 'string';
  if (o.type === 'image') return /^data:image\/(png|jpe?g|gif|bmp);base64,/i.test(o.src || '');
  return o.type === 'shape' || o.type === 'text' || o.type === 'wordart';
}
function dataUrlBytes(src) {
  const b64 = src.slice(src.indexOf(',') + 1);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
/** Pixel position → the cell it falls in and the offset inside it (EMU). */
function cellAt(px, size) {
  let i = 0; let acc = 0;
  for (; i < 20000; i++) { const w = size(i); if (acc + w > px) break; acc += w; }
  return { i, off: Math.round((px - acc) * EMU) };
}
function textRuns(o, color) {
  const lines = String(o.text || '').split('\n');
  const sz = o.size ? Math.round(o.size * 100) : o.type === 'wordart' ? 3600 : 1100;
  const algn = { left: 'l', center: 'ctr', right: 'r' }[o.align || (o.type === 'text' ? 'left' : 'center')] || 'ctr';
  return lines.map((t) => `<a:p><a:pPr algn="${algn}"/>${t ? `<a:r><a:rPr lang="en-US" sz="${sz}"${o.b ? ' b="1"' : ''}${o.i ? ' i="1"' : ''}><a:solidFill><a:srgbClr val="${hex6(color)}"/></a:solidFill></a:rPr><a:t>${xmlEsc(t)}</a:t></a:r>` : `<a:endParaRPr lang="en-US" sz="${sz}"/>`}</a:p>`).join('');
}

/**
 * A sheet's drawing part: charts, pictures, shapes, text boxes and WordArt. Adds chart and image parts through
 * `ctx.addChart(xml)` / `ctx.addImage(bytes, ext)` (each returns the drawing relationship id).
 */
export function drawingXml(book, si, engine, ctx) {
  const s = book.sheets[si];
  const objs = (s.objects || []).filter(drawable);
  if (!objs.length) return null;
  const hidC = new Set(s.hiddenCols || []); const hidR = new Set(s.hiddenRows || []);
  const cw = (c) => (hidC.has(c) ? 0 : s.colW?.[c] ?? ctx.colW);
  const rh = (r) => (hidR.has(r) ? 0 : s.rowH?.[r] ?? ctx.rowH);
  let id = 1;
  const anchors = objs.map((o) => {
    const fc = cellAt(Math.max(0, o.x || 0), cw); const fr = cellAt(Math.max(0, o.y || 0), rh);
    const w = Math.max(1, Math.round((o.w || 100) * EMU)); const h = Math.max(1, Math.round((o.h || 60) * EMU));
    const from = `<xdr:from><xdr:col>${fc.i}</xdr:col><xdr:colOff>${fc.off}</xdr:colOff><xdr:row>${fr.i}</xdr:row><xdr:rowOff>${fr.off}</xdr:rowOff></xdr:from><xdr:ext cx="${w}" cy="${h}"/>`;
    const xfrm = (flip = '') => `<a:xfrm${flip}><a:off x="0" y="0"/><a:ext cx="${w}" cy="${h}"/></a:xfrm>`;
    id += 1;
    const name = xmlEsc(o.name || `${{ chart: 'Chart', image: 'Picture', shape: 'Shape', text: 'TextBox', wordart: 'WordArt' }[o.type]} ${id - 1}`);
    let body;
    if (o.type === 'chart') {
      const rid = ctx.addChart(chartXml(o, s, si, engine, ctx.colors, book));
      body = `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${id}" name="${name}"${o.alt ? ` descr="${xmlEsc(o.alt)}"` : ''}/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${rid}"/></a:graphicData></a:graphic></xdr:graphicFrame>`;
    } else if (o.type === 'image') {
      const mime = /^data:([^;]+);/.exec(o.src)[1].toLowerCase();
      const rid = ctx.addImage(dataUrlBytes(o.src), MIME_EXT[mime] || 'png');
      body = `<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${id}" name="${name}" descr="${xmlEsc(o.alt || '')}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr>${xfrm()}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>`;
    } else {
      const isLine = o.type === 'shape' && PRESET[o.shape] === 'line';
      const prst = o.type === 'shape' ? PRESET[o.shape] || 'rect' : 'rect';
      const fill = o.type === 'wordart' || isLine || o.fill === 'none' ? '<a:noFill/>' : `<a:solidFill><a:srgbClr val="${hex6(o.fill || (o.type === 'text' ? '#FFFFFF' : ctx.colors[0]))}"/></a:solidFill>`;
      const stroke = o.type === 'wordart' ? '<a:ln><a:noFill/></a:ln>'
        : `<a:ln w="${Math.round((o.strokeW || (isLine ? 1.5 : 1)) * 12700)}"><a:solidFill><a:srgbClr val="${hex6(o.stroke || (o.type === 'text' ? '#BFBFBF' : isLine ? o.fill || ctx.colors[0] : '#042433'))}"/></a:solidFill>${o.shape === 'arrowLine' ? '<a:tailEnd type="triangle"/>' : ''}</a:ln>`;
      const color = o.color || (o.type === 'shape' ? '#FFFFFF' : o.type === 'wordart' ? '#156082' : '#000000');
      const tx = isLine ? '' : `<xdr:txBody><a:bodyPr vertOverflow="clip" horzOverflow="clip" wrap="square" rtlCol="0" anchor="${o.type === 'text' ? 't' : 'ctr'}"/><a:lstStyle/>${textRuns(o, color)}</xdr:txBody>`;
      body = `<xdr:sp macro="" textlink=""><xdr:nvSpPr><xdr:cNvPr id="${id}" name="${name}"${o.alt ? ` descr="${xmlEsc(o.alt)}"` : ''}/><xdr:cNvSpPr${o.type === 'text' ? ' txBox="1"' : ''}/></xdr:nvSpPr><xdr:spPr>${xfrm(o.shape === 'lineUp' ? ' flipV="1"' : '')}<a:prstGeom prst="${prst}"><a:avLst/></a:prstGeom>${fill}${stroke}</xdr:spPr>${tx}</xdr:sp>`;
    }
    return `<xdr:oneCellAnchor>${from}${body}<xdr:clientData/></xdr:oneCellAnchor>`;
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS.r}">${anchors.join('')}</xdr:wsDr>`;
}

/** A chart part kept as Excel wrote it (a type this editor can't draw), without links to parts that aren't kept. */
function keptChartXml(raw) {
  return String(raw)
    .replace(/<(\w+:)?externalData\b[^>]*\/>|<(\w+:)?externalData\b[^>]*>[\s\S]*?<\/(\w+:)?externalData>/g, '')
    .replace(/<(\w+:)?userShapes\b[^>]*\/>/g, '')
    .replace(/<(\w+:)?blipFill\b[^>]*>[\s\S]*?<\/(\w+:)?blipFill>/g, (m, p) => `<${p || ''}noFill/>`);
}

/** A range chart's series as references (what Excel's Select Data shows for it). */
function rangeSpecs(engine, s, si, g) {
  const data = chartData(engine, s, si, g);
  const { r0 } = data;
  const cat = data.catCols.length && g.r2 >= r0 ? sheetRef(s.name, { r1: r0, r2: g.r2, c1: data.catCols[0], c2: data.catCols[data.catCols.length - 1] }) : null;
  return data.series.map((sr) => ({
    val: sheetRef(s.name, { r1: r0, r2: Math.max(r0, g.r2), c1: sr.col, c2: sr.col }),
    ...(cat ? { cat } : {}),
    ...(data.nameRow != null ? { nameRef: sheetRef(s.name, { r1: data.nameRow, r2: data.nameRow, c1: sr.col, c2: sr.col }) } : { name: sr.name }),
  }));
}

/**
 * A DrawingML chart for a chart object: each series refers to its own cells, on any sheet (with cached values for
 * other apps); a combo chart's series of another type go in a second chart type sharing the axes. A chart read
 * from Excel that can't be drawn here (o.raw) is written back as it was.
 */
export function chartXml(o, s, si, engine, colors, book = { sheets: [s] }) {
  if (typeof o.raw === 'string') return keptChartXml(o.raw);
  const kind = o.kind || 'column';
  const specs = hasSeries(o) ? o.series : o.range ? rangeSpecs(engine, s, si, o.range) : [];
  const data = seriesData(engine, book, specs);
  const strCache = (vals) => `<c:strCache><c:ptCount val="${vals.length}"/>${vals.map((v, i) => `<c:pt idx="${i}"><c:v>${xmlEsc(v)}</c:v></c:pt>`).join('')}</c:strCache>`;
  const numCache = (vals) => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => (v == null ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join('')}</c:numCache>`;
  const radial = kind === 'pie' || kind === 'doughnut';
  const scatter = kind === 'scatter';
  const barLike = (k) => k === 'bar' || k === 'column';
  const typeOf = (sp) => (radial || scatter || !sp.kind || (barLike(sp.kind) && barLike(kind)) ? kind : sp.kind);
  const catXml = (sp, cats) => {
    if (!sp.cat || !cats) return '';
    if (cats.levels.length > 1) {
      const lvls = [...cats.levels].reverse().map((l) => `<c:lvl>${l.map((v, i) => (v === '' ? '' : `<c:pt idx="${i}"><c:v>${xmlEsc(v)}</c:v></c:pt>`)).join('')}</c:lvl>`).join('');
      return `<c:cat><c:multiLvlStrRef><c:f>${xmlEsc(sp.cat)}</c:f><c:multiLvlStrCache><c:ptCount val="${cats.labels.length}"/>${lvls}</c:multiLvlStrCache></c:multiLvlStrRef></c:cat>`;
    }
    return `<c:cat><c:strRef><c:f>${xmlEsc(sp.cat)}</c:f>${strCache(cats.labels)}</c:strRef></c:cat>`;
  };
  const serXml = (sp, i) => {
    const sr = data.series[i];
    const k = typeOf(sp);
    const tx = sp.nameRef ? `<c:tx><c:strRef><c:f>${xmlEsc(sp.nameRef)}</c:f>${strCache([sr.name])}</c:strRef></c:tx>` : `<c:tx><c:v>${xmlEsc(sr.name)}</c:v></c:tx>`;
    const color = hex6(colors[i % colors.length]);
    const sp2 = k === 'line' || scatter ? `<c:spPr><a:ln w="28575" cap="rnd"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:round/></a:ln></c:spPr>` : radial ? '' : `<c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></c:spPr>`;
    const pts = radial ? data.categories.map((_, n) => `<c:dPt><c:idx val="${n}"/><c:bubble3D val="0"/><c:spPr><a:solidFill><a:srgbClr val="${hex6(colors[n % colors.length])}"/></a:solidFill><a:ln w="19050"><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill></a:ln></c:spPr></c:dPt>`).join('') : '';
    const marker = k === 'line' || scatter ? '<c:marker><c:symbol val="none"/></c:marker>' : '';
    const val = `<c:numRef><c:f>${xmlEsc(sp.val || '#REF!')}</c:f>${numCache(sr.values)}</c:numRef>`;
    if (scatter) {
      const x = sp.cat && sr.cats ? `<c:xVal><c:numRef><c:f>${xmlEsc(sp.cat)}</c:f>${numCache(sr.cats.nums)}</c:numRef></c:xVal>` : '';
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx}${sp2}${marker}${x}<c:yVal>${val}</c:yVal><c:smooth val="0"/></c:ser>`;
    }
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/>${tx}${sp2}${marker}${pts}${catXml(sp, sr.cats)}<c:val>${val}</c:val>${k === 'line' ? '<c:smooth val="0"/>' : ''}</c:ser>`;
  };
  // The chart's own type first, then each other type its series use (a combo chart), in the order they appear.
  const groups = new Map([[kind, []]]);
  specs.slice(0, radial ? 1 : 64).forEach((sp, i) => { const k = typeOf(sp); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(serXml(sp, i)); });
  const ax = '<c:axId val="500000001"/><c:axId val="500000002"/>';
  const grouping = (k, first) => {
    const g = first && o.grouping ? o.grouping : null;
    if (k === 'bar' || k === 'column') return `<c:grouping val="${g === 'stacked' || g === 'percentStacked' ? g : 'clustered'}"/>`;
    return `<c:grouping val="${g === 'stacked' || g === 'percentStacked' ? g : 'standard'}"/>`;
  };
  let first = true;
  const plot = [...groups].filter(([, list]) => list.length || groups.size === 1).map(([k, list]) => {
    const ser = list.join('');
    const gr = grouping(k, first);
    const stacked = first && (o.grouping === 'stacked' || o.grouping === 'percentStacked');
    first = false;
    if (k === 'bar' || k === 'column') return `<c:barChart><c:barDir val="${k === 'bar' ? 'bar' : 'col'}"/>${gr}<c:varyColors val="0"/>${ser}<c:gapWidth val="150"/>${stacked ? '<c:overlap val="100"/>' : ''}${ax}</c:barChart>`;
    if (k === 'line') return `<c:lineChart>${gr}<c:varyColors val="0"/>${ser}<c:marker val="1"/>${ax}</c:lineChart>`;
    if (k === 'area') return `<c:areaChart>${gr}<c:varyColors val="0"/>${ser}${ax}</c:areaChart>`;
    if (k === 'pie') return `<c:pieChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/></c:pieChart>`;
    if (k === 'doughnut') return `<c:doughnutChart><c:varyColors val="1"/>${ser}<c:firstSliceAng val="0"/><c:holeSize val="50"/></c:doughnutChart>`;
    return `<c:scatterChart><c:scatterStyle val="lineMarker"/><c:varyColors val="0"/>${ser}${ax}</c:scatterChart>`;
  }).join('');
  const common = '<c:delete val="0"/>';
  const lbl = '<c:numFmt formatCode="General" sourceLinked="1"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/>';
  const horiz = kind === 'bar';
  const axes = radial ? '' : scatter
    ? `<c:valAx><c:axId val="500000001"/><c:scaling><c:orientation val="minMax"/></c:scaling>${common}<c:axPos val="b"/>${lbl}<c:crossAx val="500000002"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx><c:valAx><c:axId val="500000002"/><c:scaling><c:orientation val="minMax"/></c:scaling>${common}<c:axPos val="l"/><c:majorGridlines/>${lbl}<c:crossAx val="500000001"/><c:crosses val="autoZero"/><c:crossBetween val="midCat"/></c:valAx>`
    : `<c:catAx><c:axId val="500000001"/><c:scaling><c:orientation val="minMax"/></c:scaling>${common}<c:axPos val="${horiz ? 'l' : 'b'}"/>${lbl}<c:crossAx val="500000002"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx><c:valAx><c:axId val="500000002"/><c:scaling><c:orientation val="minMax"/></c:scaling>${common}<c:axPos val="${horiz ? 'b' : 'l'}"/><c:majorGridlines/>${lbl}<c:crossAx val="500000001"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  const title = o.title ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1400" b="0"/></a:pPr><a:r><a:rPr lang="en-US" sz="1400" b="0"/><a:t>${xmlEsc(o.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>` : '<c:autoTitleDeleted val="1"/>';
  const legend = o.legend === false ? '' : '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>';
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${NS.r}"><c:roundedCorners val="0"/><c:chart>${title}<c:plotArea><c:layout/>${plot}${axes}</c:plotArea>${legend}<c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart></c:chartSpace>`;
}

/* ---------------- Reading ---------------- */

/** Hyperlinks of a worksheet (`relTarget(id)` resolves its relationships). */
export function readHyperlinks(doc, s, relTarget) {
  for (const h of desc(doc.documentElement, 'hyperlink')) {
    const k = cellKey(attr(h, 'ref') || '');
    if (!k) continue;
    const id = h.getAttributeNS(NS.r, 'id') || attr(h, 'r:id');
    const target = id ? relTarget(id) : null;
    const url = target || (attr(h, 'location') ? `#${attr(h, 'location')}` : null);
    if (url && (/^(https?:|mailto:)/i.test(url) || url.startsWith('#'))) s.links[k] = url;
  }
}

/** Notes (legacy comments) and threaded comments. */
export function readComments(commentsDoc, threadedDoc, people, s) {
  if (commentsDoc) {
    const authors = desc(commentsDoc.documentElement, 'author').map((a) => a.textContent || '');
    for (const cm of desc(commentsDoc.documentElement, 'comment')) {
      const k = cellKey(attr(cm, 'ref') || '');
      const author = authors[Number(attr(cm, 'authorId') || 0)] || '';
      if (!k || (author.startsWith('tc=') && threadedDoc)) continue; // the threaded comment has the real thread
      const text = desc(cm, 't').filter((t) => t.parentNode.localName !== 'rPh').map((t) => t.textContent).join('');
      if (text) s.notes[k] = text;
    }
  }
  if (threadedDoc) {
    const all = desc(threadedDoc.documentElement, 'threadedComment');
    const roots = all.filter((t) => !attr(t, 'parentId'));
    s.comments = s.comments || {};
    let seq = 0;
    for (const root of roots) {
      const k = cellKey(attr(root, 'ref') || '');
      if (!k) continue;
      const posts = [root, ...all.filter((t) => attr(t, 'parentId') === attr(root, 'id'))];
      s.comments[k] = {
        id: `cm${(seq++).toString(36)}x${k.replace(',', '_')}`,
        ...(attr(root, 'done') === '1' ? { resolved: true } : {}),
        thread: posts.map((p, i) => ({ id: `cmp${seq}_${i}`, author: people[attr(p, 'personId')] || 'Author', text: desc(p, 'text')[0]?.textContent || '', at: Date.parse(`${attr(p, 'dT') || ''}${/Z$|[+-]\d\d:?\d\d$/.test(attr(p, 'dT') || '') ? '' : 'Z'}`) || Date.now() })),
      };
    }
  }
}

const CF_BACK = { greaterThan: 'gt', lessThan: 'lt', greaterThanOrEqual: 'ge', lessThanOrEqual: 'le', between: 'between', notBetween: 'notBetween', equal: 'eq', notEqual: 'ne' };
const CF_TEXT = { containsText: 'text', notContainsText: 'notText', beginsWith: 'begins', endsWith: 'ends' };
const CF_FLAG = { containsBlanks: 'blank', notContainsBlanks: 'notBlank', containsErrors: 'errors', notContainsErrors: 'noErrors', duplicateValues: 'dup', uniqueValues: 'unique' };
/** An sqref ("A1:A9 C1:C9", maybe with $) → its areas. */
const areasOf = (sqref) => String(sqref || '').trim().split(/\s+/).map((x) => parseRangeName(x.replace(/\$/g, ''))).filter(Boolean);
/** A rule's value read back: text in quotes → the text, a number → itself, anything else is a formula (=$B$1). */
const fromOperand = (t0) => {
  const t = String(t0 ?? '').trim();
  if (/^".*"$/s.test(t)) return t.slice(1, -1).replace(/""/g, '"');
  if (t === '' || /^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) return t;
  return `=${fromFileFormula(t)}`;
};
/**
 * Conditional formatting rules; `dxfs` are the styles' differential formats ({ fill, color, b, i }). Rules come in
 * from the lowest priority to the highest (the last one wins, as in this editor). Rule kinds this editor can't
 * show are left out and named in `notes` (a Set).
 */
export function readConditional(doc, s, dxfs, notes = null) {
  let n = 0;
  const styleOf = (dxfId) => {
    const d = dxfs[Number(dxfId)] || {};
    const hit = !d.b && !d.i && Object.entries(CF_STYLES).find(([, st]) => (st.fill || null) === (d.fill || null) && (st.color || null) === (d.color || null));
    if (hit) return { style: hit[0] };
    return { style: 'custom', ...(d.fill ? { fill: d.fill } : {}), ...(d.color ? { color: d.color } : {}), ...(d.b ? { b: true } : {}), ...(d.i ? { i: true } : {}) };
  };
  const found = [];
  const skip = (what) => notes?.add(what);
  for (const cfEl of kids(doc.documentElement, 'conditionalFormatting')) {
    const areas = areasOf(attr(cfEl, 'sqref'));
    if (!areas.length) continue;
    for (const rule of kids(cfEl, 'cfRule')) {
      const type = attr(rule, 'type');
      const f = kids(rule, 'formula').map((x) => x.textContent ?? '');
      const base = { id: `cf${Date.now().toString(36)}${n++}`, range: areas[0], ...(areas.length > 1 ? { more: areas.slice(1) } : {}) };
      const st = () => styleOf(attr(rule, 'dxfId'));
      let r = null;
      if (type === 'cellIs' && CF_BACK[attr(rule, 'operator')]) r = { type: CF_BACK[attr(rule, 'operator')], a: fromOperand(f[0]), ...(f[1] != null ? { b: fromOperand(f[1]) } : {}), ...st() };
      else if (type === 'expression') r = { type: 'formula', a: `=${fromFileFormula(f[0] || 'FALSE')}`, ...st() };
      else if (CF_TEXT[type]) r = { type: CF_TEXT[type], a: attr(rule, 'text') || '', ...st() };
      else if (CF_FLAG[type]) r = { type: CF_FLAG[type], ...st() };
      else if (type === 'timePeriod') {
        if (CF_PERIODS.includes(attr(rule, 'timePeriod'))) r = { type: 'period', a: attr(rule, 'timePeriod'), ...st() };
        else skip('conditional formatting for a time period');
      } else if (type === 'top10') r = { type: attr(rule, 'bottom') === '1' ? 'bottom' : 'top', a: attr(rule, 'rank') || '10', ...(attr(rule, 'percent') === '1' ? { pct: true } : {}), ...st() };
      else if (type === 'aboveAverage') {
        if (attr(rule, 'stdDev') || attr(rule, 'equalAverage') === '1') skip('conditional formatting above or below the average by standard deviations');
        else r = { type: attr(rule, 'aboveAverage') === '0' ? 'below' : 'above', ...st() };
      } else if (type === 'dataBar') { const c = desc(rule, 'color')[0]; r = { type: 'bars', color: c?.getAttribute('rgb') ? `#${c.getAttribute('rgb').slice(-6)}` : '#638EC6' }; } else if (type === 'colorScale') {
        const stops = desc(rule, 'color').map((c) => `#${(c.getAttribute('rgb') || '').slice(-6)}`.toUpperCase());
        const hit = Object.entries(SCALES).find(([, sc]) => sc.stops.join() === stops.join());
        r = hit ? { type: 'scale', scale: hit[0] } : { type: 'scale', scale: stops.length === 2 ? 'wg' : 'gyr', ...(stops.every((x) => /^#[0-9A-F]{6}$/.test(x)) && stops.length >= 2 ? { stops } : {}) };
      } else if (type === 'iconSet') skip('conditional formatting icon sets');
      else skip('other kinds of conditional formatting rules');
      if (r) found.push({ pr: Number(attr(rule, 'priority')) || 0, rule: { ...base, ...r } });
    }
  }
  // Highest priority (1) last: in this editor the last rule wins where rules overlap.
  found.sort((x, y) => y.pr - x.pr);
  for (const x of found) s.cf.push(x.rule);
}

const DV_BACK = Object.fromEntries(Object.entries(DV_OPS).map(([k, v]) => [v, k]));
/** Data validation rules. */
export function readValidation(doc, s) {
  for (const dv of desc(doc.documentElement, 'dataValidation')) {
    const type = attr(dv, 'type') || 'any';
    if (!['list', 'whole', 'decimal', 'date', 'time', 'textLength', 'custom'].includes(type)) continue;
    const areas = areasOf(attr(dv, 'sqref'));
    if (!areas.length) continue;
    const g = areas[0];
    const f1 = kid(dv, 'formula1')?.textContent ?? desc(dv, 'f')[0]?.textContent ?? '';
    const f2 = kid(dv, 'formula2')?.textContent ?? desc(dv, 'f')[1]?.textContent ?? null;
    const asText = (t) => {
      if (t == null) return undefined;
      if (type === 'date' && /^\d+(\.\d+)?$/.test(t)) { const d = serialToDate(Number(t)); return `${d.m}/${d.d}/${d.y}`; }
      if (type === 'time' && /^\d*(\.\d+)?$/.test(t) && t !== '') { const d = serialToDate(Number(t)); return `${d.hh}:${String(d.mm).padStart(2, '0')}${d.ss ? `:${String(d.ss).padStart(2, '0')}` : ''}`; }
      return /^[-+]?\d/.test(t) ? t : `=${t}`;
    };
    const rule = { type, range: g, ...(areas.length > 1 ? { more: areas.slice(1) } : {}) };
    if (type === 'custom') rule.a = `=${fromFileFormula(f1)}`;
    else if (type === 'list') rule.list = /^".*"$/.test(f1.trim()) ? f1.trim().slice(1, -1).replace(/""/g, '"').split(',').map((x) => x.trim()).join(', ') : `=${f1}`;
    else { rule.op = DV_BACK[attr(dv, 'operator') || 'between'] || 'between'; rule.a = asText(f1); if (f2 != null && (rule.op === 'between' || rule.op === 'notBetween')) rule.b = asText(f2); }
    if (attr(dv, 'allowBlank') !== '1') rule.allowBlank = false;
    if (type === 'list' && attr(dv, 'showDropDown') === '1') rule.dropdown = false;
    if (attr(dv, 'showInputMessage') !== '1') rule.showInput = false;
    if (attr(dv, 'showErrorMessage') !== '1') rule.showError = false;
    const es = attr(dv, 'errorStyle'); if (es === 'warning') rule.errorStyle = 'warning'; else if (es === 'information') rule.errorStyle = 'info';
    if (attr(dv, 'errorTitle')) rule.errorTitle = attr(dv, 'errorTitle');
    if (attr(dv, 'error')) rule.errorMsg = attr(dv, 'error');
    if (attr(dv, 'promptTitle')) rule.inputTitle = attr(dv, 'promptTitle');
    if (attr(dv, 'prompt')) rule.inputMsg = attr(dv, 'prompt');
    s.validation.push(rule);
  }
}

const PAPER_BACK = Object.fromEntries(Object.entries(PAPER_CODE).map(([k, v]) => [v, k]));
/** Page setup and print settings. */
export function readPrint(doc, s) {
  const root = doc.documentElement;
  const p = { ...(s.print || {}) };
  const po = kid(root, 'printOptions');
  if (attr(po, 'gridLines') === '1' || attr(po, 'gridLines') === 'true') p.gridlines = true;
  if (attr(po, 'headings') === '1' || attr(po, 'headings') === 'true') p.headings = true;
  const pm = kid(root, 'pageMargins');
  if (pm) {
    const m = { t: Number(attr(pm, 'top')), b: Number(attr(pm, 'bottom')), l: Number(attr(pm, 'left')), r: Number(attr(pm, 'right')) };
    const preset = Object.entries(MARGIN_PRESETS).find(([, x]) => ['t', 'b', 'l', 'r'].every((k) => Math.abs(x[k] - m[k]) < 0.01));
    if (preset && preset[0] !== 'normal') p.margins = preset[0]; else if (!preset && Object.values(m).every(Number.isFinite)) p.margins = m;
  }
  const ps = kid(root, 'pageSetup');
  if (ps) {
    if (PAPER_BACK[attr(ps, 'paperSize')] && attr(ps, 'paperSize') !== '1') p.size = PAPER_BACK[attr(ps, 'paperSize')];
    if (attr(ps, 'orientation') === 'landscape') p.orient = 'landscape';
    const sc = Number(attr(ps, 'scale')); if (sc && sc !== 100) p.scale = sc;
    if (desc(root, 'pageSetUpPr').some((x) => attr(x, 'fitToPage') === '1')) {
      const fw = Number(attr(ps, 'fitToWidth') ?? 1); const fh = Number(attr(ps, 'fitToHeight') ?? 1);
      if (fw) p.fitW = fw; if (fh) p.fitH = fh;
    }
  }
  const hf = kid(root, 'headerFooter');
  const hfText = (el) => (el?.textContent || '').replace(/&[LCR]/g, '').replace(/&&/g, '\u0000').replace(/&("[^"]*"|\d+|[A-Za-z])/g, '').replace(/\u0000/g, '&').trim();
  if (hfText(kid(hf, 'oddHeader'))) p.header = hfText(kid(hf, 'oddHeader'));
  if (hfText(kid(hf, 'oddFooter'))) p.footer = hfText(kid(hf, 'oddFooter'));
  const brks = (tag) => kids(kid(root, tag), 'brk').map((b) => Number(attr(b, 'id'))).filter(Number.isFinite);
  if (brks('rowBreaks').length) p.rowBreaks = brks('rowBreaks');
  if (brks('colBreaks').length) p.colBreaks = brks('colBreaks');
  s.print = Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
}

/** Sparklines from the x14 extension (only ones whose data is on this sheet). */
export function readSparklines(doc, s) {
  for (const grp of desc(doc.documentElement, 'sparklineGroup')) {
    const t = attr(grp, 'type');
    const kind = t === 'column' ? 'column' : t === 'stacked' ? 'winloss' : 'line';
    for (const sp of desc(grp, 'sparkline')) {
      const f = desc(sp, 'f')[0]?.textContent || '';
      const at = parseRangeName(desc(sp, 'sqref')[0]?.textContent || '');
      const m = /^(?:'((?:[^']|'')+)'|([^!]+))!(.+)$/.exec(f);
      if (!at || !m || (m[1] || m[2]).replace(/''/g, "'").toUpperCase() !== s.name.toUpperCase()) continue;
      const range = parseRangeName(m[3].replace(/\$/g, ''));
      if (range) s.sparks[`${at.r1},${at.c1}`] = { kind, range };
    }
  }
}

const PRESET_BACK = Object.fromEntries(Object.entries(PRESET).filter(([k]) => !['arrowLine', 'lineUp'].includes(k)).map(([k, v]) => [v, k]));
const solid = (el) => { const c = desc(kid(el, 'solidFill'), 'srgbClr')[0]; return c ? `#${attr(c, 'val')}` : null; };
/**
 * Objects from a drawing part. `part(path)` → parsed XML of a package part, `media(path)` → data URL, `rel(id)` →
 * the target path of a drawing relationship; sizes give column / row widths in px.
 */
export function readDrawing(doc, s, { rel, part, media, colW, rowH, sheetNames = null, notes = null }) {
  const out = [];
  const hidC = new Set(s.hiddenCols || []); const hidR = new Set(s.hiddenRows || []);
  const cw = (c) => (hidC.has(c) ? 0 : s.colW?.[c] ?? colW);
  const rh = (r) => (hidR.has(r) ? 0 : s.rowH?.[r] ?? rowH);
  const posOf = (m, size) => { let px = 0; const i = Number(kid(m, size === cw ? 'col' : 'row')?.textContent || 0); for (let k = 0; k < Math.min(i, 20000); k++) px += size(k); return px + Number(kid(m, size === cw ? 'colOff' : 'rowOff')?.textContent || 0) / EMU; };
  let seq = 0;
  for (const a of [...doc.documentElement.childNodes].filter((n) => n.nodeType === 1)) {
    let x; let y; let w; let h;
    const ext = kid(a, 'ext');
    if (a.localName === 'absoluteAnchor') { const pos = kid(a, 'pos'); x = Number(attr(pos, 'x')) / EMU; y = Number(attr(pos, 'y')) / EMU; } else if (a.localName === 'oneCellAnchor' || a.localName === 'twoCellAnchor') {
      const from = kid(a, 'from');
      x = posOf(from, cw); y = posOf(from, rh);
      if (a.localName === 'twoCellAnchor') { const to = kid(a, 'to'); w = posOf(to, cw) - x; h = posOf(to, rh) - y; }
    } else continue;
    if (ext && w == null) { w = Number(attr(ext, 'cx')) / EMU; h = Number(attr(ext, 'cy')) / EMU; }
    const el = [...a.childNodes].find((n) => n.nodeType === 1 && ['graphicFrame', 'pic', 'sp', 'cxnSp'].includes(n.localName));
    if (!el) {
      // Excel 2016's chart types (waterfall, histogram, funnel, map…) come wrapped for older apps: not read here.
      if (desc(a, 'AlternateContent').length && desc(a, 'chart').length) notes?.add('newer Excel chart types (waterfall, histogram, funnel, map and others)');
      continue;
    }
    if (!(w > 0) || !(h > 0)) { const e2 = desc(el, 'ext')[0]; w = Number(attr(e2, 'cx')) / EMU || 100; h = Number(attr(e2, 'cy')) / EMU || 60; }
    const nv = desc(el, 'cNvPr')[0];
    const box = { id: `x${Date.now().toString(36)}${seq++}`, x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h), ...(attr(nv, 'name') && !/^(Chart|Picture|Shape|TextBox|WordArt) \d+$/.test(attr(nv, 'name')) ? { name: attr(nv, 'name') } : {}) };
    if (el.localName === 'graphicFrame') {
      const ch = desc(el, 'chart')[0];
      const id = ch && (ch.getAttributeNS(NS.r, 'id') || attr(ch, 'r:id'));
      const cdoc = id ? part(rel(id)) : null;
      const chart = cdoc && readChart(cdoc, s, sheetNames || [s.name], notes);
      if (chart) out.push({ ...box, type: 'chart', ...chart, ...(attr(nv, 'descr') ? { alt: attr(nv, 'descr') } : {}) });
    } else if (el.localName === 'pic') {
      const blip = desc(el, 'blip')[0];
      const id = blip && (blip.getAttributeNS(NS.r, 'embed') || attr(blip, 'r:embed'));
      const src = id ? media(rel(id)) : null;
      if (src) out.push({ ...box, type: 'image', src, alt: attr(nv, 'descr') || '' });
    } else {
      const spPr = kid(el, 'spPr');
      const prst = attr(desc(spPr, 'prstGeom')[0], 'prst') || 'rect';
      const flipV = attr(kid(spPr, 'xfrm'), 'flipV') === '1';
      const paras = desc(el, 'p').map((p) => desc(p, 't').map((t) => t.textContent).join(''));
      const text = paras.join('\n').replace(/\n+$/, '');
      const rPr = desc(el, 'rPr')[0];
      const color = rPr ? solid(rPr) : null;
      const size = Number(attr(rPr, 'sz')) / 100 || null;
      const fill = kid(spPr, 'noFill') ? 'none' : solid(spPr);
      const ln = kid(spPr, 'ln');
      const stroke = ln && !kid(ln, 'noFill') ? solid(ln) : null;
      const isTextBox = attr(desc(el, 'cNvSpPr')[0], 'txBox') === '1';
      const fmt = { ...(color ? { color } : {}), ...(attr(rPr, 'b') === '1' ? { b: true } : {}), ...(attr(rPr, 'i') === '1' ? { i: true } : {}) };
      if (/^WordArt/i.test(attr(nv, 'name') || '')) out.push({ ...box, type: 'wordart', text, size: size || 36, ...fmt });
      else if (isTextBox) out.push({ ...box, type: 'text', text, ...(fill && fill !== '#FFFFFF' ? { fill } : {}), ...(stroke && stroke !== '#BFBFBF' ? { stroke } : {}), ...(size && size !== 11 ? { size } : {}), ...fmt });
      else {
        let shape = PRESET_BACK[prst] || 'rect';
        if (shape === 'line') shape = desc(ln, 'tailEnd').some((t) => attr(t, 'type') && attr(t, 'type') !== 'none') ? 'arrowLine' : flipV ? 'lineUp' : 'line';
        const line = prst === 'line';
        out.push({ ...box, type: 'shape', shape, text: line ? '' : text, fill: line ? stroke || '#156082' : fill || '#156082', ...(!line && stroke && stroke !== '#042433' ? { stroke } : {}), ...(size && size !== 11 ? { size } : {}), ...fmt });
      }
    }
  }
  return out;
}

const KIND_OF = { barChart: null, bar3DChart: null, lineChart: 'line', line3DChart: 'line', areaChart: 'area', area3DChart: 'area', pieChart: 'pie', pie3DChart: 'pie', doughnutChart: 'doughnut', scatterChart: 'scatter' };
const kindOfType = (type) => KIND_OF[type.localName] ?? (attr(kid(type, 'barDir'), 'val') === 'bar' ? 'bar' : 'column');
/** The reference in a series part (<c:tx>, <c:cat>, <c:val>…): its <c:f>, or null when it holds only literals. */
const refIn = (el) => { const f = desc(el, 'f')[0]; return f ? (f.textContent || '').trim() : null; };

/**
 * A DrawingML chart → { kind, series, title, legend?, grouping? }: every chart type in the plot area (a combo
 * chart's second type marks its series with `kind`), each series with its own sheet-qualified references (see
 * ./chartRefs.js), on this sheet or another one (`sheetNames`: the workbook's sheets). A chart that can't be drawn
 * here (radar, bubble, stock…, or data that isn't plain cell references) → { raw } with the part's XML, written
 * back as it was. What a save here drops is added to `notes`.
 */
export function readChart(doc, s, sheetNames = [s.name], notes = null) {
  const root = doc.documentElement;
  const plotArea = desc(root, 'plotArea')[0];
  const types = [...(plotArea?.childNodes || [])].filter((n) => n.nodeType === 1 && /Chart$/.test(n.localName));
  const tEl = kid(desc(root, 'chart')[0], 'title');
  const title = tEl ? desc(tEl, 't').map((t) => t.textContent).join('') : '';
  const deleted = attr(desc(root, 'autoTitleDeleted')[0], 'val') === '1';
  const hasLegend = desc(root, 'legend').length > 0;
  if (!types.length) return null;
  const known = types.filter((x) => x.localName in KIND_OF);
  const base = { kind: known.length ? kindOfType(known[0]) : 'column', title: title || (deleted ? '' : 'Chart Title'), ...(hasLegend ? {} : { legend: false }) };
  const sheets = new Set((sheetNames || []).map((n) => String(n).toUpperCase()));
  const okRef = (ref) => { const p = splitRef(ref); return !!p && sheets.has(p.sheet.toUpperCase()); };
  const keep = () => {
    notes?.add('charts this editor can’t draw (they’re kept, but don’t follow changes made here)');
    return { ...base, raw: new XMLSerializer().serializeToString(doc) };
  };
  if (known.length !== types.length) return keep();
  const kind = base.kind;
  const series = [];
  for (const type of types) {
    const k = kindOfType(type);
    const radial = k === 'pie' || k === 'doughnut';
    if ((radial || k === 'scatter') !== (kind === 'pie' || kind === 'doughnut' || kind === 'scatter') || (radial && k !== kind)) return keep();
    const list = kids(type, 'ser').map((ser, i) => ({ ser, order: Number(attr(kid(ser, 'order'), 'val') ?? i) })).sort((a, b) => a.order - b.order);
    for (const { ser } of list) {
      const valEl = kid(ser, 'val') || kid(ser, 'yVal');
      const catEl = kid(ser, 'cat') || kid(ser, 'xVal');
      const txEl = kid(ser, 'tx');
      const val = refIn(valEl);
      const cat = catEl ? refIn(catEl) : null;
      if (!val || !okRef(val) || (catEl && (!cat || !okRef(cat)))) return keep();
      const sp = { val };
      if (cat) sp.cat = cat;
      const nameRef = txEl ? refIn(txEl) : null;
      if (nameRef && okRef(nameRef)) sp.nameRef = nameRef;
      else if (txEl) { const v = desc(txEl, 'v')[0]?.textContent ?? desc(txEl, 't').map((t) => t.textContent).join(''); if (v) sp.name = v; }
      if (k !== kind && !((k === 'bar' || k === 'column') && (kind === 'bar' || kind === 'column'))) sp.kind = k;
      series.push(sp);
    }
  }
  if (!series.length) return keep();
  // What the chart has that a save here doesn't write (its look is redrawn in the standard style).
  const valAxes = kids(plotArea, 'valAx').length;
  if (desc(root, 'trendline').length || desc(root, 'errBars').length || valAxes > (kind === 'scatter' ? 2 : 1)
    || desc(root, 'dLbls').some((d) => ['showVal', 'showPercent', 'showCatName'].some((n) => attr(kid(d, n), 'val') === '1'))) {
    notes?.add('chart details (data labels, trendlines, error bars, secondary axes)');
  }
  const grouping = attr(kid(types[0], 'grouping'), 'val');
  return { ...base, series, ...(grouping === 'stacked' || grouping === 'percentStacked' ? { grouping } : {}) };
}

/* ---------------- What a download leaves out ---------------- */

/** Things in the workbook that an .xlsx download can't carry, in words for the notice shown on download. */
export function exportGaps(book) {
  const gaps = new Set();
  for (const s of book.sheets || []) {
    if ((s.ink || []).length) gaps.add('ink drawings');
    for (const o of s.objects || []) {
      if (o.type === 'icon') gaps.add('icons');
      else if (o.type === 'image' && !drawable(o)) gaps.add('some pictures');
      else if (o.type === 'chart' && !drawable(o)) gaps.add('some charts');
    }
    if (s.bg) gaps.add('sheet background pictures');
    const both = Object.keys(s.notes || {}).filter((k) => s.comments?.[k]?.thread?.length);
    if (both.length) gaps.add('notes on cells that also have a comment');
    // Protection is written to the file; only a password set before Excel's hash was kept can't go with it.
    if (passwordLost(s.protect)) gaps.add('the passwords on protected sheets (they stay protected)');
    if ((s.editRanges || []).length) gaps.add('Allow Edit Ranges');
    if ((s.outline?.rows || []).length || (s.outline?.cols || []).length) gaps.add('row and column groups');
  }
  if (passwordLost(book.protect)) gaps.add('the workbook protection password (the structure stays protected)');
  if ((book.views || []).length) gaps.add('custom views');
  if ((book.queries || []).length) gaps.add('data query connections');
  return [...gaps];
}

/** Defined names (Name Manager) plus print areas / titles as Excel's built-in names. */
export function definedNamesXml(book) {
  const out = [];
  book.sheets.forEach((s, i) => {
    if (s.filter) out.push(`<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${xmlEsc(sheetRef(s.name, s.filter))}</definedName>`);
    const p = s.print || {};
    if (p.area) out.push(`<definedName name="_xlnm.Print_Area" localSheetId="${i}">${xmlEsc(sheetRef(s.name, p.area))}</definedName>`);
    if (p.titles) out.push(`<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xmlEsc(`${quoteSheet(s.name)}!$${p.titles.r1 + 1}:$${p.titles.r2 + 1}`)}</definedName>`);
  });
  const at = new Map(book.sheets.map((s, i) => [String(s.name).toUpperCase(), i]));
  for (const d of Object.values(book.names || {})) {
    if (!d?.name || !/^[A-Za-z_\\][\w.]*$/.test(d.name)) continue;
    const ref = String(d.ref || '').replace(/^=/, '');
    // A name kept to one sheet (d.sheet) is written with that sheet's position, as Excel does.
    const local = d.sheet != null ? at.get(String(d.sheet).toUpperCase()) : null;
    if (d.sheet != null && local == null) continue;
    if (ref) out.push(`<definedName name="${xmlEsc(d.name)}"${local != null ? ` localSheetId="${local}"` : ''}${d.comment ? ` comment="${xmlEsc(d.comment)}"` : ''}>${xmlEsc(toFileFormula(ref))}</definedName>`);
  }
  return out.length ? `<definedNames>${out.join('')}</definedNames>` : '';
}
/** Defined names back: book names, and print areas / titles onto their sheets. */
export function readDefinedNames(wb, sheets, bookNames) {
  const all = [...wb.getElementsByTagName('*')].filter((n) => n.localName === 'definedName');
  for (const d of all) {
    const name = attr(d, 'name') || '';
    const ref = (d.textContent || '').trim();
    const local = attr(d, 'localSheetId');
    const s = local != null ? sheets[Number(local)] : null;
    if (/^_xlnm\./i.test(name)) {
      if (!s) continue;
      const m = /^(?:'(?:[^']|'')+'|[^!]+)!(.+)$/.exec(ref.split(',')[0]);
      const body = (m ? m[1] : ref).replace(/\$/g, '');
      if (/Print_Area$/i.test(name)) { const g = parseRangeName(body); if (g) s.print = { ...(s.print || {}), area: g }; }
      if (/Print_Titles$/i.test(name)) { const rm = /^(\d+):(\d+)$/.exec(body); if (rm) s.print = { ...(s.print || {}), titles: { r1: Number(rm[1]) - 1, r2: Number(rm[2]) - 1 } }; }
      continue;
    }
    if (attr(d, 'hidden') === '1' || !ref || /^#REF!$/.test(ref)) continue;
    if (local != null && !s) continue;
    // A name kept to one sheet (localSheetId) is stored under "SHEET!NAME", so it can't overwrite the workbook's own.
    bookNames[scopedNameKey(name, s ? s.name : null)] = { name, ref: fromFileFormula(ref), ...(s ? { sheet: s.name } : {}), ...(attr(d, 'comment') ? { comment: attr(d, 'comment') } : {}) };
  }
}

// Colours of Word drawings (DrawingML): a:srgbClr, a:schemeClr (the document theme's colours, word/theme/theme1.xml),
// a:prstClr, a:sysClr, a:scrgbClr and a:hslClr, with their tint / shade / luminance changes, and a shape's style
// references (wps:style lnRef / fillRef / fontRef). Plain functions over XML elements, no React.

const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';

/** Office's own theme colours (Office 2023+), used when a file has no theme part or leaves one out. */
export const OFFICE_SCHEME = {
  dk1: '000000', lt1: 'FFFFFF', dk2: '0E2841', lt2: 'E8E8E8', accent1: '156082', accent2: 'E97132', accent3: '196B24',
  accent4: '0F9ED5', accent5: 'A02B93', accent6: '4EA72E', hlink: '467886', folHlink: '96607D',
};
/** Word's usual colour map (w:clrSchemeMapping): background 1 is Light 1, text 1 is Dark 1. */
const MAP = { bg1: 'lt1', tx1: 'dk1', bg2: 'lt2', tx2: 'dk2' };
/** DrawingML preset colours (a:prstClr) most used by Word and Office. */
const PRESET = {
  black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', blue: '0000FF', yellow: 'FFFF00', cyan: '00FFFF', magenta: 'FF00FF',
  gray: '808080', grey: '808080', dkGray: 'A9A9A9', dkGrey: 'A9A9A9', ltGray: 'D3D3D3', ltGrey: 'D3D3D3', silver: 'C0C0C0', orange: 'FFA500',
  purple: '800080', navy: '000080', maroon: '800000', olive: '808000', teal: '008080', lime: '00FF00', aqua: '00FFFF', fuchsia: 'FF00FF',
  dkBlue: '00008B', dkRed: '8B0000', dkGreen: '006400', ltBlue: 'ADD8E6', ltGreen: '90EE90', ltYellow: 'FFFFE0', brown: 'A52A2A', pink: 'FFC0CB', gold: 'FFD700',
};
const HEX6 = /^[0-9A-Fa-f]{6}$/;

/** The theme's colours (lt1, dk1, accent1 … as 6-digit hex) from word/theme/theme1.xml, Office's defaults for any missing. */
export function themeScheme(themeDoc) {
  const out = { ...OFFICE_SCHEME };
  const cs = themeDoc?.getElementsByTagNameNS?.(A_NS, 'clrScheme')[0];
  for (const c of cs ? [...cs.children] : []) {
    const v = c.firstElementChild;
    const hex = v?.localName === 'sysClr' ? v.getAttribute('lastClr') || (v.getAttribute('val') === 'window' ? 'FFFFFF' : '000000') : v?.getAttribute('val');
    if (hex && HEX6.test(hex)) out[c.localName] = hex.toUpperCase();
  }
  return out;
}

const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gam = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
function toHsl(r, g, b) {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function fromHsl(h, s, l) {
  if (!s) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t) => { t = ((t % 1) + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)];
}

/** `hex` changed by a colour element's children (a:lumMod, a:lumOff, a:tint, a:shade, a:satMod …), as #rrggbb. */
function modified(hex, el) {
  let rgb = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  for (const m of el ? [...el.children] : []) {
    const v = Number(m.getAttribute('val')) / 100000;
    if (!Number.isFinite(v)) continue;
    switch (m.localName) {
      // Tint and shade work on light itself (linear RGB), as Office draws them.
      case 'shade': rgb = rgb.map((c) => gam(lin(c) * v)); break;
      case 'tint': rgb = rgb.map((c) => gam(1 - (1 - lin(c)) * v)); break;
      case 'lumMod': case 'lumOff': case 'satMod': case 'satOff': case 'hueOff': case 'hueMod': {
        let [h, s, l] = toHsl(...rgb);
        if (m.localName === 'lumMod') l *= v;
        if (m.localName === 'lumOff') l += v;
        if (m.localName === 'satMod') s *= v;
        if (m.localName === 'satOff') s += v;
        if (m.localName === 'hueOff') h += Number(m.getAttribute('val')) / 21600000;
        if (m.localName === 'hueMod') h *= v;
        rgb = fromHsl(h, Math.max(0, Math.min(1, s)), Math.max(0, Math.min(1, l)));
        break;
      }
      case 'inv': rgb = rgb.map((c) => 1 - c); break;
      case 'gray': { const y = 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]; rgb = [y, y, y]; break; }
      default: break;
    }
  }
  return `#${rgb.map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * The colour a DrawingML colour element stands for, as #rrggbb (lower case); null when it isn't one.
 * `phClr` (a style's placeholder) takes `ph`, the colour of the style reference it is used from.
 */
export function drawingColor(el, scheme = OFFICE_SCHEME, ph = null) {
  if (!el) return null;
  const name = el.localName;
  const val = el.getAttribute('val') || '';
  let hex = null;
  if (name === 'srgbClr') hex = val;
  else if (name === 'schemeClr') hex = val === 'phClr' ? ph?.slice(1) : scheme[MAP[val] || val] || OFFICE_SCHEME[MAP[val] || val];
  else if (name === 'prstClr') hex = PRESET[val];
  else if (name === 'sysClr') hex = el.getAttribute('lastClr') || (val === 'window' ? 'FFFFFF' : '000000');
  else if (name === 'scrgbClr') {
    const p = (a) => Math.max(0, Math.min(1, gam(Number(el.getAttribute(a)) / 100000 || 0)));
    hex = [p('r'), p('g'), p('b')].map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('');
  } else if (name === 'hslClr') {
    const rgb = fromHsl(Number(el.getAttribute('hue')) / 21600000 || 0, Number(el.getAttribute('sat')) / 100000 || 0, Number(el.getAttribute('lum')) / 100000 || 0);
    hex = rgb.map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('');
  }
  return hex && HEX6.test(hex) ? modified(hex, el) : null;
}

const kid = (el, n) => (el ? [...el.children].find((c) => c.localName === n) || null : null);
const COLOR_TAGS = new Set(['srgbClr', 'schemeClr', 'prstClr', 'sysClr', 'scrgbClr', 'hslClr']);
const colorKid = (el) => (el ? [...el.children].find((c) => COLOR_TAGS.has(c.localName)) || null : null);

/**
 * A fill as this editor keeps it: '#rrggbb', 'none' (a:noFill), or undefined when `el` (spPr or a:ln) sets no fill.
 * A gradient or pattern takes its first colour; a picture fill isn't a colour (undefined).
 */
export function fillOf(el, scheme = OFFICE_SCHEME, ph = null) {
  if (!el) return undefined;
  if (kid(el, 'noFill')) return 'none';
  const solid = kid(el, 'solidFill');
  if (solid) return drawingColor(colorKid(solid), scheme, ph) ?? undefined;
  const grad = kid(el, 'gradFill');
  if (grad) { const gs = grad.getElementsByTagNameNS(A_NS, 'gs')[0]; return drawingColor(colorKid(gs), scheme, ph) ?? undefined; }
  const patt = kid(el, 'pattFill');
  if (patt) return drawingColor(colorKid(kid(patt, 'fgClr')), scheme, ph) ?? undefined;
  return undefined;
}

/**
 * A Word shape's colours: fill, outline and text, from its own properties (wps:spPr) first, then its style
 * (wps:style fillRef / lnRef / fontRef, read through the theme's format scheme), as #rrggbb or 'none'.
 * `text` is null when nothing sets it. A shape with neither its own fill nor a style has none (as Word draws it).
 */
export function shapeColors(wsp, themeDoc = null) {
  const scheme = themeScheme(themeDoc);
  const spPr = kid(wsp, 'spPr');
  const ln = kid(spPr, 'ln');
  const style = kid(wsp, 'style');
  const fmt = themeDoc?.getElementsByTagNameNS?.(A_NS, 'fmtScheme')[0] || null;
  /** A style reference (lnRef / fillRef): its colour, and its index into the theme's style list. */
  const ref = (n) => {
    const r = kid(style, n);
    if (!r) return null;
    return { idx: Number(r.getAttribute('idx')) || 0, color: drawingColor(colorKid(r), scheme) };
  };
  const fromList = (list, idx, color, read) => {
    // fillRef 1–999: fillStyleLst; 1001+: bgFillStyleLst. The entry's phClr takes the reference's colour.
    const lst = kid(fmt, idx >= 1001 ? 'bgFillStyleLst' : list);
    const entry = lst ? [...lst.children][(idx >= 1001 ? idx - 1000 : idx) - 1] : null;
    const v = entry ? read(entry) : undefined;
    return v === undefined ? color : v;
  };
  let fill = fillOf(spPr, scheme);
  if (fill === undefined) {
    const r = ref('fillRef');
    if (r) fill = r.idx === 0 ? 'none' : fromList('fillStyleLst', r.idx, r.color, (e) => fillOf({ children: [e] }, scheme, r.color));
  }
  let line = ln ? fillOf(ln, scheme) : undefined;
  if (line === undefined) {
    const r = ref('lnRef');
    if (r) line = r.idx === 0 ? 'none' : fromList('lnStyleLst', r.idx, r.color, (e) => fillOf(e, scheme, r.color));
  }
  const font = kid(style, 'fontRef');
  const text = font ? drawingColor(colorKid(font), scheme) : null;
  return { fill: fill ?? (style ? null : 'none'), line: line ?? (style ? null : 'none'), text };
}

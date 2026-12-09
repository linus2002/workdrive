// Design tab: document-wide look (style set, theme colours and fonts, paragraph spacing, picture effects) and the
// page background (watermark, page colour, page borders). Stored with the page setup in the document wrapper, so the
// editor, the read-only view, printing and Word downloads all draw the same thing. Plain data — no React.

export const COLOR_SETS = {
  office: { label: 'Office', h: '#0F4761', a: '#156082', swatch: ['#0E2841', '#156082', '#E97132', '#196B24', '#0F9ED5', '#A02B93'] },
  blue: { label: 'Blue', h: '#1F4E79', a: '#2E75B6', swatch: ['#17406D', '#2E75B6', '#5B9BD5', '#8FB8E0', '#3A6EA5', '#0F6FC6'] },
  blueGreen: { label: 'Blue Green', h: '#17565E', a: '#2A9D8F', swatch: ['#17565E', '#2A9D8F', '#3FB8AF', '#7FC6A4', '#1C7293', '#5DA9E9'] },
  green: { label: 'Green', h: '#2E5E1F', a: '#4EA72E', swatch: ['#2E5E1F', '#4EA72E', '#8BC34A', '#A5D6A7', '#196B24', '#6B8E23'] },
  orange: { label: 'Orange', h: '#9C3E0F', a: '#E97132', swatch: ['#9C3E0F', '#E97132', '#F4A259', '#FFC000', '#C55A11', '#8E5B3E'] },
  red: { label: 'Red', h: '#8B1E1E', a: '#C00000', swatch: ['#8B1E1E', '#C00000', '#E15759', '#F28E8E', '#A23B72', '#7F6000'] },
  violet: { label: 'Violet', h: '#4B2C83', a: '#A02B93', swatch: ['#4B2C83', '#A02B93', '#7E57C2', '#B39DDB', '#5C6BC0', '#D81B60'] },
  gray: { label: 'Grayscale', h: '#262626', a: '#595959', swatch: ['#000000', '#262626', '#595959', '#7F7F7F', '#A6A6A6', '#D9D9D9'] },
};

export const FONT_SETS = {
  office: { label: 'Office', h: 'Aptos Display', b: 'Aptos' },
  classic: { label: 'Office 2013 – 2022', h: 'Calibri Light', b: 'Calibri' },
  arial: { label: 'Arial', h: 'Arial', b: 'Arial' },
  cambria: { label: 'Cambria – Calibri', h: 'Cambria', b: 'Calibri' },
  georgia: { label: 'Georgia', h: 'Georgia', b: 'Georgia' },
  garamond: { label: 'Garamond', h: 'Garamond', b: 'Garamond' },
  trebuchet: { label: 'Trebuchet MS', h: 'Trebuchet MS', b: 'Trebuchet MS' },
  franklin: { label: 'Franklin Gothic', h: 'Franklin Gothic Medium', b: 'Franklin Gothic Book' },
  segoe: { label: 'Segoe UI', h: 'Segoe UI Semibold', b: 'Segoe UI' },
  tnr: { label: 'Times New Roman', h: 'Times New Roman', b: 'Times New Roman' },
  verdana: { label: 'Verdana', h: 'Verdana', b: 'Verdana' },
};

/** Paragraph Spacing presets: space after (pt) and line spacing. */
export const SPACING = {
  default: { label: 'Default', detail: 'After: 8 pt · Line spacing: 1.16', after: 8, line: 1.16 },
  none: { label: 'No Paragraph Space', detail: 'After: 0 pt · Line spacing: 1', after: 0, line: 1 },
  compact: { label: 'Compact', detail: 'After: 4 pt · Line spacing: 1', after: 4, line: 1 },
  tight: { label: 'Tight', detail: 'After: 6 pt · Line spacing: 1.15', after: 6, line: 1.15 },
  open: { label: 'Open', detail: 'After: 10 pt · Line spacing: 1.15', after: 10, line: 1.15 },
  relaxed: { label: 'Relaxed', detail: 'After: 6 pt · Line spacing: 1.5', after: 6, line: 1.5 },
  double: { label: 'Double', detail: 'After: 8 pt · Line spacing: 2', after: 8, line: 2 },
};

/** Effects: how pictures in the document are finished. */
export const EFFECTS = {
  none: { label: 'No Effects' },
  subtle: { label: 'Subtle Shadow' },
  soft: { label: 'Soft Edges' },
  framed: { label: 'Framed' },
  outline: { label: 'Outline' },
};

/** Style sets (the Document Formatting gallery): how the title and headings look. */
export const STYLE_SETS = {
  default: { label: 'Default' },
  bold: { label: 'Basic (Stylish)' },
  elegant: { label: 'Basic (Elegant)' },
  simple: { label: 'Basic (Simple)' },
  casual: { label: 'Casual' },
  centered: { label: 'Centered' },
  distinctive: { label: 'Lines (Distinctive)' },
  lines: { label: 'Lines (Simple)' },
  minimalist: { label: 'Minimalist' },
  shaded: { label: 'Shaded' },
};

/** Themes set colours, fonts and effects together. */
export const THEMES = [
  { id: 'office', label: 'Office', colors: 'office', fonts: 'office', effects: 'none' },
  { id: 'facet', label: 'Facet', colors: 'green', fonts: 'trebuchet', effects: 'subtle' },
  { id: 'ion', label: 'Ion', colors: 'blueGreen', fonts: 'segoe', effects: 'framed' },
  { id: 'retrospect', label: 'Retrospect', colors: 'orange', fonts: 'classic', effects: 'soft' },
  { id: 'slice', label: 'Slice', colors: 'violet', fonts: 'franklin', effects: 'outline' },
  { id: 'organic', label: 'Organic', colors: 'green', fonts: 'garamond', effects: 'soft' },
  { id: 'gallery', label: 'Gallery', colors: 'gray', fonts: 'georgia', effects: 'framed' },
  { id: 'integral', label: 'Integral', colors: 'blue', fonts: 'cambria', effects: 'subtle' },
  { id: 'berlin', label: 'Berlin', colors: 'red', fonts: 'trebuchet', effects: 'none' },
];

export const WATERMARKS = ['CONFIDENTIAL', 'DO NOT COPY', 'DRAFT', 'SAMPLE', 'ASAP', 'URGENT'];

export const BORDERS = {
  none: { label: 'None' },
  box: { label: 'Box', css: 'solid', w: 1.5 },
  thick: { label: 'Thick Box', css: 'solid', w: 4 },
  double: { label: 'Double', css: 'double', w: 4.5 },
  dashed: { label: 'Dashed', css: 'dashed', w: 1.5 },
  dotted: { label: 'Dotted', css: 'dotted', w: 2 },
  shadow: { label: 'Shadow', css: 'solid', w: 1.5, shadow: true },
};

export const DEFAULT_DESIGN = {
  styleSet: 'default', colors: 'office', fonts: 'office', spacing: 'default', effects: 'none',
  watermark: '', wmLayout: 'diagonal', pageColor: '', border: 'none', borderColor: '#000000',
};

const HEX = /^#[0-9a-f]{6}$/i;
const pick = (v, table, def) => (Object.prototype.hasOwnProperty.call(table, v) ? v : def);

/** Only known values survive (unknown keys fall back to the defaults). */
export function validDesign(d) {
  const o = d && typeof d === 'object' ? d : {};
  return {
    styleSet: pick(o.styleSet, STYLE_SETS, 'default'),
    colors: pick(o.colors, COLOR_SETS, 'office'),
    fonts: pick(o.fonts, FONT_SETS, 'office'),
    spacing: pick(o.spacing, SPACING, 'default'),
    effects: pick(o.effects, EFFECTS, 'none'),
    watermark: String(o.watermark ?? '').replace(/[\r\n]+/g, ' ').slice(0, 60),
    wmLayout: o.wmLayout === 'horizontal' ? 'horizontal' : 'diagonal',
    pageColor: HEX.test(o.pageColor || '') ? o.pageColor.toUpperCase() : '',
    border: pick(o.border, BORDERS, 'none'),
    borderColor: HEX.test(o.borderColor || '') ? o.borderColor.toUpperCase() : '#000000',
  };
}
export const isDefaultDesign = (d) => Object.keys(DEFAULT_DESIGN).every((k) => (d?.[k] ?? DEFAULT_DESIGN[k]) === DEFAULT_DESIGN[k]);

const fontStack = (f) => `'${f}', Calibri, 'Segoe UI', Arial, sans-serif`;

/** CSS custom properties for a design (put on the page; the page CSS reads them). */
export function designVars(design, text = null) {
  const d = validDesign(design);
  const c = COLOR_SETS[d.colors];
  const f = FONT_SETS[d.fonts];
  const s = SPACING[d.spacing];
  const vars = { '--doc-h': c.h, '--doc-a': c.a, '--doc-hfont': fontStack(f.h), '--doc-font': fontStack(f.b), '--doc-after': `${s.after}pt`, '--doc-line': String(s.line) };
  // Body text read from a Word file's own Normal style (setup.text) takes the place of the theme's.
  const t = text && typeof text === 'object' ? text : {};
  if (typeof t.font === 'string' && /^[\w\s-]{1,60}$/.test(t.font)) vars['--doc-font'] = fontStack(t.font);
  if (Number(t.size) >= 4 && Number(t.size) <= 96) vars['--doc-size'] = `${Number(t.size)}pt`;
  if (Number.isFinite(Number(t.before)) && t.before != null) vars['--doc-before'] = `${Number(t.before)}pt`;
  if (Number.isFinite(Number(t.after)) && t.after != null) vars['--doc-after'] = `${Number(t.after)}pt`;
  if (Number(t.line) > 0) vars['--doc-line'] = String(Number(t.line));
  else if (Number(t.lineExact) > 0) vars['--doc-line'] = `${Number(t.lineExact)}pt`;
  return vars;
}
/** Classes for the body element (style set and picture effects). */
export const designClass = (design) => { const d = validDesign(design); return `ss-${d.styleSet} ie-${d.effects}`; };
export const cssVarText = (vars) => Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';');

/** Watermark font size (px) so the text spans most of the page. */
export function watermarkSize(text, pageW, pageH, layout) {
  const span = layout === 'diagonal' ? Math.hypot(pageW, pageH) * 0.62 : pageW * 0.72;
  return Math.max(24, Math.min(150, span / (Math.max(1, text.length) * 0.66)));
}

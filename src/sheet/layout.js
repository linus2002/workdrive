// Page Layout tab: workbook themes (colours, fonts, effects) and page setup (paper, margins, orientation, scaling,
// page breaks). Used by the editor, chart drawing and printing.

/** Theme colour sets: six accents (charts, new shapes) — Office's default first. */
export const COLOR_SETS = {
  Office: ['#156082', '#E97132', '#196B24', '#0F9ED5', '#A02B93', '#4EA72E'],
  'Blue Warm': ['#4A66AC', '#629DD1', '#297FD5', '#7F8FA9', '#5AA2AE', '#9D90A0'],
  Green: ['#549E39', '#8AB833', '#C0CF3A', '#029676', '#4AB5C4', '#0989B1'],
  'Red Orange': ['#E84C22', '#FFBD47', '#B64926', '#FF8427', '#CC9900', '#B22600'],
  Violet: ['#AD84C6', '#8784C7', '#5D739A', '#6997AF', '#84ACB6', '#6F8183'],
  Marquee: ['#418AB3', '#A6B727', '#F69200', '#838383', '#FEC306', '#DF5327'],
  Grayscale: ['#595959', '#7F7F7F', '#A5A5A5', '#3F3F3F', '#262626', '#BFBFBF'],
};
/** Theme fonts: the workbook's default cell font. */
export const FONT_SETS = {
  Office: 'Aptos Narrow', 'Office 2013–2022': 'Calibri', Arial: 'Arial', Georgia: 'Georgia', 'Segoe UI': 'Segoe UI',
  'Trebuchet MS': 'Trebuchet MS', Verdana: 'Verdana', Cambria: 'Cambria', 'Times New Roman': 'Times New Roman',
};
export const EFFECTS = { none: 'None', subtle: 'Subtle', moderate: 'Moderate', intense: 'Intense' };
/** Whole themes: a colour set, a font and an effect. */
export const THEMES = {
  Office: { colors: 'Office', font: 'Office', effects: 'none' },
  Facet: { colors: 'Green', font: 'Trebuchet MS', effects: 'subtle' },
  Ion: { colors: 'Blue Warm', font: 'Segoe UI', effects: 'subtle' },
  Retrospect: { colors: 'Red Orange', font: 'Office 2013–2022', effects: 'moderate' },
  Slice: { colors: 'Violet', font: 'Georgia', effects: 'moderate' },
  Integral: { colors: 'Marquee', font: 'Verdana', effects: 'intense' },
};
export const themeOf = (book) => {
  const t = book?.theme || {};
  return {
    name: t.name || 'Office',
    colors: COLOR_SETS[t.colors] || COLOR_SETS.Office,
    colorSet: COLOR_SETS[t.colors] ? t.colors : 'Office',
    fontSet: FONT_SETS[t.font] ? t.font : 'Office',
    font: FONT_SETS[t.font] || FONT_SETS.Office,
    effects: EFFECTS[t.effects] ? t.effects : 'none',
  };
};

/** Paper sizes in inches (width × height, portrait). */
export const PAPER = {
  letter: { label: 'Letter', w: 8.5, h: 11, note: '8.5" × 11"' },
  legal: { label: 'Legal', w: 8.5, h: 14, note: '8.5" × 14"' },
  tabloid: { label: 'Tabloid', w: 11, h: 17, note: '11" × 17"' },
  executive: { label: 'Executive', w: 7.25, h: 10.5, note: '7.25" × 10.5"' },
  a3: { label: 'A3', w: 11.69, h: 16.54, note: '29.7 cm × 42 cm' },
  a4: { label: 'A4', w: 8.27, h: 11.69, note: '21 cm × 29.7 cm' },
  a5: { label: 'A5', w: 5.83, h: 8.27, note: '14.8 cm × 21 cm' },
};
/** Margins in inches, as Excel's presets. */
export const MARGINS = {
  normal: { label: 'Normal', t: 0.75, b: 0.75, l: 0.7, r: 0.7 },
  wide: { label: 'Wide', t: 1, b: 1, l: 1, r: 1 },
  narrow: { label: 'Narrow', t: 0.75, b: 0.75, l: 0.25, r: 0.25 },
};

/** A sheet's page setup with defaults filled in. */
export function pageSetup(s) {
  const p = s?.print || {};
  const paper = PAPER[p.size] || PAPER.letter;
  const m = typeof p.margins === 'object' && p.margins ? p.margins : MARGINS[p.margins] || MARGINS.normal;
  const landscape = p.orient === 'landscape';
  const pw = landscape ? paper.h : paper.w;
  const ph = landscape ? paper.w : paper.h;
  return {
    ...p, paper, m, landscape, size: PAPER[p.size] ? p.size : 'letter', marginKey: typeof p.margins === 'object' ? 'custom' : MARGINS[p.margins] ? p.margins : 'normal',
    pageW: pw, pageH: ph,
    // Printable area in CSS pixels (96 per inch), before scaling.
    areaW: (pw - m.l - m.r) * 96, areaH: (ph - m.t - m.b) * 96,
    scale: Math.max(10, Math.min(400, Number(p.scale) || 100)), fitW: Number(p.fitW) || 0, fitH: Number(p.fitH) || 0,
    rowBreaks: p.rowBreaks || [], colBreaks: p.colBreaks || [],
  };
}

/**
 * Where pages end: indexes before which a new page starts, for sizes `sizes[i]` (px) from `from` to `to`.
 * Manual breaks restart the count. `room` is the printable length in sheet pixels.
 */
export function autoBreaks(sizes, from, to, room, manual = []) {
  const out = [];
  if (!(room > 20)) return out;
  const man = new Set(manual);
  let used = 0;
  for (let i = from; i <= to; i++) {
    const sz = sizes(i);
    if (man.has(i) && i > from) { used = 0; }
    if (used > 0 && used + sz > room) { out.push(i); used = 0; }
    used += sz;
  }
  return out;
}

// View tab logic for the document editor (no DOM): views, outline levels, the Navigation pane, rulers and zoom.

export const VIEW_MODES = { print: 'Print Layout', web: 'Web Layout', outline: 'Outline', draft: 'Draft' };

/** Immersive Reader and Read Mode settings, as in Word. */
export const COLUMN_WIDTHS = { veryNarrow: ['Very Narrow', 420], narrow: ['Narrow', 560], moderate: ['Moderate', 720], wide: ['Wide', 900] };
export const PAGE_COLORS = {
  none: ['None', '#ffffff', '#000000'],
  sepia: ['Sepia', '#f4ecd8', '#5b4636'],
  inverse: ['Inverse', '#1e1e1e', '#f3f3f3'],
  mint: ['Mint', '#e6f4ea', '#1e3a28'],
  sky: ['Sky', '#e3f0fb', '#14324d'],
  rose: ['Rose', '#fbe7ec', '#4d1f2a'],
};
export const LINE_FOCUS = { 0: 'None', 1: 'One Line', 3: 'Three Lines', 5: 'Five Lines' };
export const READ_WIDTHS = { narrow: ['Narrow', 480], default: ['Default', 640], wide: ['Wide', 860] };

export const DEFAULT_VIEW = { mode: 'print', ruler: false, grid: false, nav: false, split: false };
/** The View settings kept between sessions (Word remembers the ruler and Navigation pane). */
export function validView(v) {
  const o = v && typeof v === 'object' ? v : {};
  return {
    mode: VIEW_MODES[o.mode] ? o.mode : 'print',
    ruler: !!o.ruler, grid: !!o.grid, nav: !!o.nav, split: false,
  };
}

export const defaultImmersive = () => ({ width: 'moderate', color: 'none', lineFocus: 0, spacing: true });
export function validImmersive(v) {
  const d = defaultImmersive();
  const o = v && typeof v === 'object' ? v : {};
  return {
    width: COLUMN_WIDTHS[o.width] ? o.width : d.width,
    color: PAGE_COLORS[o.color] ? o.color : d.color,
    lineFocus: LINE_FOCUS[o.lineFocus] !== undefined ? Number(o.lineFocus) : d.lineFocus,
    spacing: o.spacing === undefined ? d.spacing : !!o.spacing,
  };
}

/* ---------------- Outline ---------------- */

/** Outline level of a paragraph: Heading 1–6 are levels 1–6, everything else is body text (0). */
export const levelOfTag = (tag) => {
  const m = /^h([1-6])$/i.exec(tag || '');
  return m ? Number(m[1]) : 0;
};
export const tagOfLevel = (level) => (level >= 1 && level <= 6 ? `h${level}` : 'p');
export const LEVEL_LABELS = ['Body Text', 'Level 1', 'Level 2', 'Level 3', 'Level 4', 'Level 5', 'Level 6'];

/**
 * Outlining → Promote / Demote. Body text promoted takes the level of the heading above it (Heading 1 if none);
 * Heading 1 can't be promoted further; Heading 6 demoted becomes body text.
 */
export function shiftLevel(level, dir, prevHeading = 0) {
  if (dir === 'top') return 1;
  if (dir === 'body') return 0;
  if (dir < 0) return level === 0 ? Math.max(1, prevHeading || 1) : Math.max(1, level - 1);
  if (level === 0) return 0;
  return level >= 6 ? 0 : level + 1;
}

/**
 * Which outline items are shown. `items` are the levels of the document's paragraphs in order. Body text hides
 * unless Show Level is "All Levels"; headings deeper than Show Level hide; everything under a collapsed heading
 * (up to the next heading of the same or a higher level) hides.
 * Returns, per item, { hidden, depth, hasKids } where depth is the indent step (body text sits one step under
 * its heading).
 */
export function outlineRows(items, { showLevel = 'all', collapsed = new Set() } = {}) {
  const out = [];
  let curHeading = 0;
  let collapseAt = 0; // level of the collapsed heading being skipped (0 = none)
  items.forEach((lv, i) => {
    if (lv > 0 && collapseAt && lv <= collapseAt) collapseAt = 0;
    const underCollapsed = collapseAt > 0;
    if (lv > 0) curHeading = lv;
    const depth = lv > 0 ? lv - 1 : curHeading;
    let hasKids = false;
    if (lv > 0) {
      for (let j = i + 1; j < items.length; j += 1) {
        if (items[j] > 0 && items[j] <= lv) break;
        hasKids = true; break;
      }
    }
    const filtered = showLevel !== 'all' && (lv === 0 || lv > Number(showLevel));
    out.push({ hidden: underCollapsed || filtered, depth, hasKids, level: lv });
    if (lv > 0 && !underCollapsed && collapsed.has(i)) collapseAt = lv;
  });
  return out;
}

/* ---------------- Navigation pane ---------------- */

/**
 * Headings for the Navigation pane, as a flat list with depth and collapse state. `list` is [{ level, text }];
 * `collapsed` holds indexes of collapsed headings, whose sub-headings are hidden.
 */
export function headingTree(list, collapsed = new Set()) {
  const rows = [];
  let hideUnder = 0;
  const minLevel = list.reduce((m, h) => Math.min(m, h.level), 6);
  list.forEach((h, i) => {
    if (hideUnder && h.level <= hideUnder) hideUnder = 0;
    const next = list[i + 1];
    const hasKids = !!next && next.level > h.level;
    if (!hideUnder) rows.push({ ...h, index: i, depth: Math.max(0, h.level - minLevel), hasKids, open: hasKids && !collapsed.has(i) });
    if (!hideUnder && hasKids && collapsed.has(i)) hideUnder = h.level;
  });
  return rows;
}

/** The heading the caret is under: the last heading at or before paragraph `blockIndex` (index into headings). */
export function currentHeading(headingBlockIndexes, blockIndex) {
  let cur = -1;
  headingBlockIndexes.forEach((b, i) => { if (b <= blockIndex) cur = i; });
  return cur;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/**
 * Navigation pane → Results: every match in the paragraphs' text, with a little context either side.
 * `texts` are the paragraphs' plain text; returns [{ block, start, end, before, match, after }].
 */
export function searchResults(texts, query, { matchCase = false, wholeWord = false, context = 32, max = 500 } = {}) {
  const q = (query || '').trim();
  if (!q) return [];
  const re = new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])${escapeRe(q)}(?![\\p{L}\\p{N}_])` : escapeRe(q), `g${matchCase ? '' : 'i'}u`);
  const out = [];
  texts.forEach((t, block) => {
    re.lastIndex = 0;
    for (let m = re.exec(t); m && out.length < max; m = re.exec(t)) {
      const start = m.index; const end = start + m[0].length;
      const b0 = Math.max(0, start - context);
      const a1 = Math.min(t.length, end + context);
      out.push({
        block, start, end,
        before: (b0 > 0 ? '…' : '') + t.slice(b0, start).replace(/\s+/g, ' ').trimStart(),
        match: m[0],
        after: t.slice(end, a1).replace(/\s+/g, ' ').trimEnd() + (a1 < t.length ? '…' : ''),
      });
      if (m[0].length === 0) re.lastIndex += 1;
    }
  });
  return out;
}

/* ---------------- Rulers ---------------- */

/**
 * Tick marks for a ruler `lengthIn` inches long whose zero is at `zeroIn` (the margin), every 1/8 inch: whole
 * inches are numbered (counting away from the margin both ways, as Word does), half inches are long ticks.
 * At small zooms (`pxPerInch` < 50) only quarter inches are drawn.
 */
export function rulerTicks(lengthIn, zeroIn, pxPerInch = 96) {
  const step = pxPerInch < 50 ? 4 : 8;
  const out = [];
  const first = Math.ceil(-zeroIn * step);
  const last = Math.floor((lengthIn - zeroIn) * step);
  for (let k = first; k <= last; k += 1) {
    const at = zeroIn + k / step;
    if (at <= 0.001 || at >= lengthIn - 0.001) continue;
    if (k % step === 0) {
      if (k !== 0) out.push({ at, kind: 'num', label: String(Math.abs(k / step)) });
    } else out.push({ at, kind: k % (step / 2) === 0 ? 'half' : 'minor' });
  }
  return out;
}

/** Ruler drag → the new value in inches, snapped to 1/16 inch and kept within [min, max]. */
export const snapIn = (inches, min, max) => Math.min(max, Math.max(min, Math.round(inches * 16) / 16));

/* ---------------- Zoom ---------------- */

export const ZOOM_MIN = 0.1;
export const ZOOM_MAX = 5;
export const clampZoom = (z) => Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(z * 100) / 100));

/**
 * Zoom dialog presets. `box` is the room in the window ({ w, h } px, padding already taken off) and `page` the
 * page and its text width in px at 100%.
 */
export function zoomFor(kind, box, page) {
  switch (kind) {
    case 'pageWidth': return clampZoom(Math.floor((box.w / page.w) * 100) / 100);
    case 'textWidth': return clampZoom(Math.floor((box.w / page.textW) * 100) / 100);
    case 'wholePage': return clampZoom(Math.floor(Math.min(box.w / page.w, box.h / page.h) * 100) / 100);
    default: return clampZoom(Number(kind) / 100 || 1);
  }
}

/** Read Mode pages: how many screens a column layout `scrollW` wide takes, stepping by `step` px. */
export const readPages = (scrollW, step) => (step > 0 ? Math.max(1, Math.round(scrollW / step)) : 1);

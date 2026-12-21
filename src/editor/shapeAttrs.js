// Floating pictures and shapes in documents: what a picture keeps so it can be moved, resized, turned and (for a
// shape) drawn again. Plain data and checks only, so the sanitizer and the Word export can use them without the
// drawing code (src/editor/insertTools.jsx). The ids must match SHAPES in src/sheet/objects.jsx (a unit test checks).

/** Shapes a document picture can be drawn from again (data-shape). */
export const SHAPE_IDS = ['line', 'arrowLine', 'lineUp', 'rect', 'round', 'ellipse', 'triangle', 'rtriangle', 'diamond', 'pentagon', 'hexagon', 'plus',
  'rarrow', 'larrow', 'uarrow', 'darrow', 'chevron', 'star5', 'star8', 'callout'];
const IDS = new Set(SHAPE_IDS);
export const isShapeId = (v) => typeof v === 'string' && IDS.has(v);

/** A shape's fill or outline: #rrggbb, or "none". Returns it in lower case, or null when it isn't one. */
export const shapeColor = (v) => {
  const s = String(v ?? '').trim().toLowerCase();
  return s === 'none' || /^#[0-9a-f]{6}$/.test(s) ? s : null;
};

/** A shape drawn mirrored (Arrange → Rotate → Flip): "h", "v" or "hv"; null otherwise. */
export const shapeFlip = (v) => (v === 'h' || v === 'v' || v === 'hv' ? v : null);

/** Word's defaults for a new shape: blue fill, darker outline. */
export const SHAPE_FILL = '#156082';
export const SHAPE_LINE = '#0e4560';

// Where a floating picture sits (CSS left / top in px from its paragraph) and how far it is turned.
const MAX_OFFSET = 20000;
export const offsetPx = (v) => {
  const m = /^(-?\d{1,5}(?:\.\d{1,3})?)px$/.exec(String(v ?? '').trim());
  if (!m) return null;
  const n = Number(m[1]);
  return Math.abs(n) <= MAX_OFFSET ? n : null;
};
export const rotationDeg = (v) => {
  const m = /^rotate\((-?\d{1,3}(?:\.\d{1,3})?)deg\)$/.exec(String(v ?? '').replace(/\s+/g, ''));
  if (!m) return null;
  const n = Number(m[1]);
  return Math.abs(n) <= 360 ? n : null;
};
/** An angle as kept: 0 ≤ deg < 360, at most one decimal. */
export const normDeg = (d) => { const n = Math.round((((Number(d) || 0) % 360) + 360) % 360 * 10) / 10; return n >= 360 ? 0 : n; };

/** Pictures placed anywhere on the page (CSS absolute, left / top from their paragraph). */
export const isFree = (w) => w === 'front' || w === 'behind';

/** A shape's name in a Word file (docPr name), so a shape opened again can be drawn again: "Shape: rect fill=#… line=#…". */
export const shapeDocName = (id, fill, line, flip) => `Shape: ${id}${shapeColor(fill) ? ` fill=${shapeColor(fill)}` : ''}${shapeColor(line) ? ` line=${shapeColor(line)}` : ''}${shapeFlip(flip) ? ` flip=${flip}` : ''}`;
export const parseShapeDocName = (name) => {
  const m = /^Shape: (\w+)(?: fill=(#[0-9a-fA-F]{6}|none))?(?: line=(#[0-9a-fA-F]{6}|none))?(?: flip=(h|v|hv))?$/.exec(String(name || '').trim());
  if (!m || !isShapeId(m[1])) return null;
  return { shape: m[1], fill: m[2] ? shapeColor(m[2]) : null, line: m[3] ? shapeColor(m[3]) : null, flip: shapeFlip(m[4]) };
};

/* ----- Text in shapes (Shape Format → Add Text) ----- */

/** Lines can't hold text (as in Word). */
export const holdsText = (id) => isShapeId(id) && !['line', 'arrowLine', 'lineUp'].includes(id);

/** The text's vertical place in its shape (data-valign on the shape's box): "top" or "bottom"; null is the middle. */
export const shapeVAlign = (v) => (v === 'top' || v === 'bottom' ? v : null);

/** Word's text colour on a fill: white ("Light 1") on dark fills, black on light ones or none. */
export const textColorFor = (fill) => {
  const c = shapeColor(fill) || SHAPE_FILL;
  if (c === 'none') return '#000000';
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  return 0.299 * r + 0.587 * g + 0.114 * b < 150 ? '#ffffff' : '#000000';
};

/**
 * Where a shape's text goes inside its box, as percentages of its height / width (top, right, bottom, left), roughly
 * Word's text rectangle for each shape; Word's own insets (0.05" top and bottom, 0.1" left and right) come on top.
 */
export const SHAPE_TEXT_INSET = {
  round: [5, 5, 5, 5], ellipse: [14.6, 14.6, 14.6, 14.6], triangle: [50, 25, 0, 25], rtriangle: [58, 42, 8, 8], diamond: [25, 25, 25, 25],
  pentagon: [25, 19, 5, 19], hexagon: [8, 15, 8, 15], plus: [33, 0, 33, 0], rarrow: [25, 20, 25, 0], larrow: [25, 0, 25, 20],
  uarrow: [20, 25, 0, 25], darrow: [0, 25, 20, 25], chevron: [0, 30, 0, 30], star5: [38, 31, 19, 31], star8: [21, 21, 21, 21], callout: [0, 0, 22, 0],
};

/** Word's preset geometry (a:prstGeom prst) for each shape. */
export const SHAPE_PRST = {
  line: 'line', arrowLine: 'straightConnector1', lineUp: 'line', rect: 'rect', round: 'roundRect', ellipse: 'ellipse', triangle: 'triangle',
  rtriangle: 'rtTriangle', diamond: 'diamond', pentagon: 'pentagon', hexagon: 'hexagon', plus: 'plus', rarrow: 'rightArrow', larrow: 'leftArrow',
  uarrow: 'upArrow', darrow: 'downArrow', chevron: 'chevron', star5: 'star5', star8: 'star8', callout: 'wedgeRectCallout',
};
const PRST_OF = { line: 'line', straightConnector1: 'line', rect: 'rect', roundRect: 'round', ellipse: 'ellipse', triangle: 'triangle', rtTriangle: 'rtriangle',
  diamond: 'diamond', pentagon: 'pentagon', hexagon: 'hexagon', plus: 'plus', rightArrow: 'rarrow', leftArrow: 'larrow', upArrow: 'uarrow',
  downArrow: 'darrow', chevron: 'chevron', star5: 'star5', star8: 'star8', wedgeRectCallout: 'callout' };
/** The shape a Word preset geometry is drawn as here (null when there is none like it). */
export const shapeOfPrst = (prst) => (Object.prototype.hasOwnProperty.call(PRST_OF, prst) ? PRST_OF[prst] : null);

// Draw tab: freehand ink on a sheet (pens, pencil, highlighter), stroke eraser, lasso selection, Ink to Shape
// recognition and Ink Replay. Strokes live on the sheet as `ink: [{ id, kind, color, size, points: [[x, y, t]] }]`
// in sheet pixels (the same space as floating objects).

export const DEFAULT_PENS = [
  { id: 'p-black', kind: 'pen', color: '#000000', size: 2 },
  { id: 'p-red', kind: 'pen', color: '#E00000', size: 2 },
  { id: 'p-pencil', kind: 'pencil', color: '#6B6B6B', size: 2 },
  { id: 'p-hl', kind: 'highlighter', color: '#FFF100', size: 14 },
  { id: 'p-blue', kind: 'pen', color: '#1F4E99', size: 2.5 },
  { id: 'p-green', kind: 'pen', color: '#0F8A3C', size: 2.5 },
];
export const PEN_SIZES = { pen: [1, 2, 3.5, 5, 8], pencil: [1, 2, 3.5, 5], highlighter: [8, 12, 16, 22, 30] };
export const PEN_COLORS = ['#000000', '#7F7F7F', '#FFFFFF', '#E00000', '#FF8C00', '#FFF100', '#0F8A3C', '#00B0F0', '#1F4E99', '#7030A0', '#E83E8C', '#8B4513'];
export const KIND_LABEL = { pen: 'Pen', pencil: 'Pencil', highlighter: 'Highlighter' };

const PENS_KEY = 'sx-draw-pens';
/** The pen set is a per-viewer preference (like Office's), so it's kept in this browser only. */
export function loadPens() {
  try { const v = JSON.parse(localStorage.getItem(PENS_KEY)); if (Array.isArray(v) && v.length) return v; } catch { /* storage blocked */ }
  return DEFAULT_PENS;
}
export function savePens(pens) { try { localStorage.setItem(PENS_KEY, JSON.stringify(pens)); } catch { /* storage blocked */ } }

const r1 = (n) => Math.round(n * 10) / 10;
/** Smooth SVG path through the points (quadratic curves between midpoints). A single point becomes a dot. */
export function strokePath(points, dx = 0, dy = 0) {
  if (!points.length) return '';
  const p = points.map(([x, y]) => [x + dx, y + dy]);
  if (p.length === 1) return `M ${r1(p[0][0])} ${r1(p[0][1])} l 0.01 0`;
  let d = `M ${r1(p[0][0])} ${r1(p[0][1])}`;
  for (let i = 1; i < p.length - 1; i++) {
    const mx = (p[i][0] + p[i + 1][0]) / 2; const my = (p[i][1] + p[i + 1][1]) / 2;
    d += ` Q ${r1(p[i][0])} ${r1(p[i][1])} ${r1(mx)} ${r1(my)}`;
  }
  const last = p[p.length - 1];
  return `${d} L ${r1(last[0])} ${r1(last[1])}`;
}

export function bbox(points) {
  let x1 = Infinity; let y1 = Infinity; let x2 = -Infinity; let y2 = -Infinity;
  for (const [x, y] of points) { if (x < x1) x1 = x; if (y < y1) y1 = y; if (x > x2) x2 = x; if (y > y2) y2 = y; }
  return { x1, y1, x2, y2, w: x2 - x1, h: y2 - y1 };
}

/** Does the stroke pass within r of (x, y)? (Checks each segment, so fast strokes with few points still erase.) */
export function strokeHit(stroke, x, y, r) {
  const pts = stroke.points;
  const pad = r + (stroke.size || 2) / 2;
  if (pts.length === 1) return Math.hypot(pts[0][0] - x, pts[0][1] - y) <= pad;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1]; const [bx, by] = pts[i];
    const vx = bx - ax; const vy = by - ay;
    const len = vx * vx + vy * vy || 1;
    const t = Math.max(0, Math.min(1, ((x - ax) * vx + (y - ay) * vy) / len));
    if (Math.hypot(ax + t * vx - x, ay + t * vy - y) <= pad) return true;
  }
  return false;
}

export function pointInPoly([x, y], poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]; const [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi) inside = !inside;
  }
  return inside;
}
/** Strokes mostly (60%+ of their points) inside the lasso. */
export function lassoPick(strokes, poly) {
  if (poly.length < 3) return [];
  return strokes.filter((s) => s.points.filter((p) => pointInPoly(p, poly)).length >= s.points.length * 0.6).map((s) => s.id);
}

/** Ramer–Douglas–Peucker: the stroke's corners. */
function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const [ax, ay] = pts[0]; const [bx, by] = pts[pts.length - 1];
  const len = Math.hypot(bx - ax, by - ay) || 1;
  let far = 0; let idx = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = Math.abs((by - ay) * pts[i][0] - (bx - ax) * pts[i][1] + bx * ay - by * ax) / len;
    if (d > far) { far = d; idx = i; }
  }
  if (far <= eps) return [pts[0], pts[pts.length - 1]];
  return [...simplify(pts.slice(0, idx + 1), eps).slice(0, -1), ...simplify(pts.slice(idx), eps)];
}

/**
 * Ink to Shape: a straight stroke becomes a line; a closed one a triangle, rectangle or oval (by how many corners
 * it has). Returns { shape, x, y, w, h } in sheet pixels, or null to keep the ink as drawn.
 */
export function recognizeShape(points) {
  if (points.length < 4) return null;
  const b = bbox(points);
  const diag = Math.hypot(b.w, b.h);
  if (diag < 18) return null;
  const pts = points.map(([x, y]) => [x, y]);
  const [sx, sy] = pts[0]; const [ex, ey] = pts[pts.length - 1];
  const closed = Math.hypot(ex - sx, ey - sy) < diag * 0.22;
  if (!closed) {
    // Straight line: every point close to the start–end segment.
    const len = Math.hypot(ex - sx, ey - sy) || 1;
    const maxDev = Math.max(...pts.map(([x, y]) => Math.abs((ey - sy) * x - (ex - sx) * y + ex * sy - ey * sx) / len));
    if (maxDev > Math.max(6, len * 0.08)) return null;
    const down = (ex - sx) * (ey - sy) >= 0; // top-left → bottom-right (or reverse)
    return { shape: down ? 'line' : 'lineUp', x: Math.min(sx, ex), y: Math.min(sy, ey), w: Math.max(4, Math.abs(ex - sx)), h: Math.max(4, Math.abs(ey - sy)) };
  }
  const ring = [...pts, pts[0]];
  const corners = simplify(ring, diag * 0.09);
  const n = corners.length - 1; // first and last are the same point
  const box = { x: b.x1, y: b.y1, w: Math.max(8, b.w), h: Math.max(8, b.h) };
  if (n === 3) return { shape: 'triangle', ...box };
  if (n === 4 || n === 5) {
    // Rectangle if the corners sit near the bounding box's corners; otherwise a diamond.
    const near = corners.slice(0, -1).filter(([x, y]) => (Math.abs(x - b.x1) < b.w * 0.25 || Math.abs(x - b.x2) < b.w * 0.25) && (Math.abs(y - b.y1) < b.h * 0.25 || Math.abs(y - b.y2) < b.h * 0.25)).length;
    return { shape: near >= 3 ? 'rect' : 'diamond', ...box };
  }
  return { shape: 'ellipse', ...box };
}

/** The pen picture on the ribbon: barrel, coloured band, nib in the pen's colour. */
export function PenIcon({ kind, color }) {
  const light = ['#FFFFFF', '#FFF100'].includes((color || '').toUpperCase());
  if (kind === 'highlighter') {
    return (
      <svg width="26" height="46" viewBox="0 0 26 46" aria-hidden="true">
        <rect x="5" y="2" width="16" height="26" rx="2" fill={color} stroke="#6b6b6b" />
        <path d="M5 28 H21 L18 38 H8 Z" fill="#f2f2f2" stroke="#6b6b6b" />
        <path d="M8 38 H18 L16 44 H8 Z" fill={color} stroke="#6b6b6b" />
      </svg>
    );
  }
  return (
    <svg width="26" height="46" viewBox="0 0 26 46" aria-hidden="true">
      <rect x="6" y="2" width="14" height="26" rx="2" fill={kind === 'pencil' ? '#9aa0a6' : '#f2f2f2'} stroke="#6b6b6b" />
      <rect x="6" y="2" width="14" height="8" rx="2" fill={color} stroke={light ? '#6b6b6b' : 'none'} />
      {kind === 'pencil' && <path d="M10 2 V28 M16 2 V28" stroke="#80868b" strokeWidth="0.8" />}
      <path d="M6 28 H20 L15 39 H11 Z" fill={kind === 'pencil' ? '#e8c9a0' : '#ffffff'} stroke="#6b6b6b" />
      <path d="M11 39 H15 L13 44 Z" fill={color} stroke={light ? '#6b6b6b' : color} strokeWidth="0.8" />
    </svg>
  );
}

const strokeAttrs = (s) => (s.kind === 'highlighter'
  ? { stroke: s.color, strokeWidth: s.size, strokeOpacity: 0.45, strokeLinecap: 'square', strokeLinejoin: 'round', className: 'sx-ink-hl' }
  : s.kind === 'pencil'
    ? { stroke: s.color, strokeWidth: s.size, strokeOpacity: 0.85, strokeLinecap: 'round', strokeLinejoin: 'round', filter: 'url(#sx-pencil)' }
    : { stroke: s.color, strokeWidth: s.size, strokeLinecap: 'round', strokeLinejoin: 'round' });

/**
 * All the sheet's ink in pane coordinates (shifted by -bx, -by). `move` offsets the selected strokes while they're
 * dragged, `erasing` hides strokes about to be erased, `replay` (0–1) draws only that share of the points.
 */
export function InkLayer({ strokes, live, lasso, selected, move, erasing, replay, bx, by, w, h }) {
  let budget = replay == null ? Infinity : Math.floor(strokes.reduce((n, s) => n + s.points.length, 0) * replay);
  const sel = new Set(selected || []);
  const selBox = sel.size ? bbox(strokes.filter((s) => sel.has(s.id)).flatMap((s) => s.points)) : null;
  return (
    <svg className="sx-ink" width={w} height={h} aria-hidden="true">
      <defs>
        <filter id="sx-pencil"><feTurbulence type="fractalNoise" baseFrequency="1.6" numOctaves="1" result="n" /><feDisplacementMap in="SourceGraphic" in2="n" scale="1.4" /></filter>
      </defs>
      <g transform={`translate(${-bx},${-by})`}>
        {strokes.map((s) => {
          if (erasing?.has(s.id) || budget <= 0) return null;
          const pts = budget < s.points.length ? s.points.slice(0, budget) : s.points;
          budget -= s.points.length;
          const off = move && sel.has(s.id) ? move : null;
          return <path key={s.id} d={strokePath(pts, off?.dx || 0, off?.dy || 0)} fill="none" {...strokeAttrs(s)} />;
        })}
        {live?.points?.length > 0 && <path d={strokePath(live.points)} fill="none" {...strokeAttrs(live)} />}
        {lasso?.length > 1 && <path d={`M ${lasso.map((p) => p.join(' ')).join(' L ')}`} className="sx-lasso" />}
        {selBox && (
          <rect className="sx-ink-sel" x={selBox.x1 - 6 + (move?.dx || 0)} y={selBox.y1 - 6 + (move?.dy || 0)} width={selBox.w + 12} height={selBox.h + 12} />
        )}
      </g>
    </svg>
  );
}

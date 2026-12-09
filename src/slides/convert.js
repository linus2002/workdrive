// Shape geometry helpers for the slide editor (pure functions, unit tested):
//  - smartArtShapes: SmartArt → Convert to Shapes (a group of real, editable shapes)
//  - scaleForSize: Design → Slide Size with "Maximize" or "Ensure Fit" (positions, sizes and font sizes)
//  - resizeGroup: a group resized as one box (members scale with it)
//  - cropRotated: cropping a rotated picture in its own (rotated) frame
//  - moveLineEnd: dragging one end of a line
import { cropTo } from './format';

const COLORS = ['#156082', '#E97132', '#196B24', '#0F9ED5', '#A02B93', '#4EA72E', '#FFC000', '#7F7F7F'];
const escText = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** SmartArt items as editable shapes (grouped), laid out like the graphic, inside the SmartArt's box. */
export function smartArtShapes(sa, makeId, accent = '#156082') {
  const items = (sa.items || []).length ? sa.items : ['Text'];
  const n = items.length;
  const gid = makeId('grp');
  const { x, y, w, h } = sa;
  const out = [];
  const text = (t, size) => ({ html: `<p>${escText(t)}</p>`, text: { size, align: 'center', valign: 'middle', color: '#FFFFFF' } });
  const fs = Math.max(10, Math.min(24, Math.round(Math.min(w / Math.max(1, n) / 7, h / 5))));
  const add = (s) => out.push({ id: makeId('sh'), rot: 0, line: 'none', group: gid, ...s });
  const L = sa.layout || 'process';
  if (L === 'process' || L === 'chevron') {
    const gap = L === 'chevron' ? -Math.round(w * 0.012) : Math.round(w * 0.05);
    const bw = (w - gap * (n - 1)) / n; const bh = h * 0.6; const top = y + (h - bh) / 2;
    items.forEach((t, i) => {
      add({ kind: 'shape', geom: L === 'chevron' ? 'chevron' : 'roundRect', x: Math.round(x + i * (bw + gap)), y: Math.round(top), w: Math.round(bw), h: Math.round(bh), fill: accent, alpha: 1 - (i / Math.max(1, n)) * 0.35, ...text(t, fs) });
      if (L === 'process' && i < n - 1) add({ kind: 'shape', geom: 'rightArrow', x: Math.round(x + i * (bw + gap) + bw + gap * 0.2), y: Math.round(top + bh / 2 - gap * 0.35), w: Math.round(gap * 0.6), h: Math.round(gap * 0.7), fill: '#9FB7C7', html: '', text: {} });
    });
  } else if (L === 'cycle') {
    const S = Math.min(w, h); const cx = x + w / 2; const cy = y + h / 2; const R = S * 0.34; const r = S * (n > 6 ? 0.1 : 0.13);
    items.forEach((t, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; add({ kind: 'shape', geom: 'ellipse', x: Math.round(cx + R * Math.cos(a) - r), y: Math.round(cy + R * Math.sin(a) - r), w: Math.round(r * 2), h: Math.round(r * 2), fill: COLORS[i % COLORS.length], ...text(t, Math.max(10, fs - 4)) }); });
  } else if (L === 'hierarchy') {
    const bw = Math.min(w * 0.3, w / Math.max(1, n - 1) - 12); const bh = h * 0.28;
    add({ kind: 'shape', geom: 'roundRect', x: Math.round(x + (w - bw) / 2), y: Math.round(y + h * 0.08), w: Math.round(bw), h: Math.round(bh), fill: accent, ...text(items[0], fs) });
    const rest = items.slice(1); const gap = 12; const cw = (w - gap * (rest.length - 1)) / Math.max(1, rest.length);
    rest.forEach((t, i) => {
      add({ kind: 'line', geom: 'line', x: Math.round(x + w / 2), y: Math.round(y + h * 0.08 + bh), w: Math.round(Math.abs(x + i * (cw + gap) + cw / 2 - (x + w / 2))), h: Math.round(h * 0.2), ...(x + i * (cw + gap) + cw / 2 < x + w / 2 ? { flipH: true, x: Math.round(x + i * (cw + gap) + cw / 2) } : {}), line: { color: '#9FB7C7', w: 2 } });
      add({ kind: 'shape', geom: 'roundRect', x: Math.round(x + i * (cw + gap)), y: Math.round(y + h * 0.08 + bh + h * 0.2), w: Math.round(cw), h: Math.round(bh), fill: COLORS[(i + 1) % COLORS.length], ...text(t, Math.max(10, fs - 2)) });
    });
  } else if (L === 'pyramid') {
    const lh = h / n;
    items.forEach((t, i) => { const lw = w * ((i + 1) / n); add({ kind: 'shape', geom: i === 0 ? 'triangle' : 'trapezoid', x: Math.round(x + (w - lw) / 2), y: Math.round(y + i * lh), w: Math.round(lw), h: Math.round(lh - 2), fill: COLORS[i % COLORS.length], ...text(t, Math.max(10, fs - 2)) }); });
  } else if (L === 'venn') {
    const r = Math.min(h * 0.45, w / (n + 1)); const cy = y + h / 2;
    items.forEach((t, i) => { const cx = x + w / 2 + (i - (n - 1) / 2) * r * 1.1; add({ kind: 'shape', geom: 'ellipse', x: Math.round(cx - r), y: Math.round(cy - r), w: Math.round(r * 2), h: Math.round(r * 2), fill: COLORS[i % COLORS.length], alpha: 0.6, ...text(t, fs) }); });
  } else {
    const gap = 8; const bh = (h - gap * (n - 1)) / n;
    items.forEach((t, i) => add({ kind: 'shape', geom: 'rect', x: Math.round(x), y: Math.round(y + i * (bh + gap)), w: Math.round(w), h: Math.round(bh), fill: COLORS[i % COLORS.length], ...text(t, Math.max(10, Math.min(fs, Math.round(bh / 3)))) }));
  }
  return out;
}

/** Scale the font sizes in a shape's text (whole-shape size and inline sizes). */
export function scaleText(shape, k) {
  if (!shape.text && !shape.html) return shape;
  const n = { ...shape };
  if (n.text?.size) n.text = { ...n.text, size: Math.max(1, Math.round(n.text.size * k * 2) / 2) };
  else if (n.kind === 'text' || n.kind === 'shape') n.text = { ...(n.text || {}), size: Math.max(1, Math.round((n.ph ? 24 : 18) * k * 2) / 2) };
  if (n.html) n.html = n.html.replace(/font-size:\s*([\d.]+)pt/g, (m, v) => `font-size: ${Math.max(1, Math.round(Number(v) * k * 2) / 2)}pt`);
  return n;
}

/**
 * Design → Slide Size to a new size. mode 'fit' (Ensure Fit: content shrinks to fit), 'max' (Maximize: content keeps
 * its size, may go off the slide) or 'stretch' (same proportions: everything scales). Returns a function for shapes.
 */
export function scaleForSize(from, to, mode = 'fit') {
  const kx = to.w / from.w; const ky = to.h / from.h;
  const same = Math.abs(kx - ky) < 0.001;
  const k = same ? kx : mode === 'max' ? Math.max(kx, ky) : Math.min(kx, ky);
  const ox = (to.w - from.w * k) / 2; const oy = (to.h - from.h * k) / 2;
  return (s) => {
    const n = { ...s, x: Math.round(s.x * k + ox), y: Math.round(s.y * k + oy), w: Math.round(s.w * k), h: Math.round(s.h * k) };
    if (n.kind === 'ink') { n.vw = s.vw || s.w; n.vh = s.vh || s.h; }
    return Math.abs(k - 1) > 0.001 ? scaleText(n, k) : n;
  };
}

/** The move and scale scaleForSize applies: x · k + ox, y · k + oy. */
export function sizeScale(from, to, mode = 'fit') {
  const kx = to.w / from.w; const ky = to.h / from.h;
  const k = Math.abs(kx - ky) < 0.001 ? kx : mode === 'max' ? Math.max(kx, ky) : Math.min(kx, ky);
  return { k, ox: (to.w - from.w * k) / 2, oy: (to.h - from.h * k) / 2 };
}
/**
 * Design → Slide Size on a whole deck (`from` and `to` are { w, h }): the slides, the Slide Master, and an opened
 * file's master and layout objects, placeholder boxes and footer boxes. deck.pkg.place records the move, so the
 * file's own masters and layouts are moved the same way when it is saved.
 */
export function resizeDeck(d, from, to, mode = 'fit') {
  const f = scaleForSize(from, to, mode);
  const { k, ox, oy } = sizeScale(from, to, mode);
  d.slides.forEach((s) => { s.shapes = s.shapes.map(f); });
  if (d.master) d.master.shapes = (d.master.shapes || []).map(f);
  const box = (b) => { const n = f({ kind: 'text', ...b, text: b.text || {} }); return { ...b, x: n.x, y: n.y, w: n.w, h: n.h, ...(b.text ? { text: n.text } : {}) }; };
  Object.values(d.layers || {}).forEach((l) => {
    l.master = (l.master || []).map(f); l.layout = (l.layout || []).map(f);
    if (Array.isArray(l.phs)) l.phs = l.phs.map(box);
    if (l.hf) Object.keys(l.hf).forEach((t) => { l.hf[t] = box(l.hf[t]); });
  });
  if (d.pkg) { const p = d.pkg.place || { k: 1, ox: 0, oy: 0 }; d.pkg.place = { k: p.k * k, ox: p.ox * k + ox, oy: p.oy * k + oy }; }
  return d;
}

/** Resize a group as one box: `box` is the group's old bounds, `nb` the new one; members keep their places in it. */
export function resizeGroup(members, box, nb) {
  const kx = box.w ? nb.w / box.w : 1; const ky = box.h ? nb.h / box.h : 1;
  return members.map((s) => ({ ...s, x: Math.round(nb.x + (s.x - box.x) * kx), y: Math.round(nb.y + (s.y - box.y) * ky), w: Math.max(1, Math.round(s.w * kx)), h: Math.max(1, Math.round(s.h * ky)) }));
}
/** The new bounds when handle `h` (n, se, w…) of an unrotated box is dragged by (dx, dy). */
export function dragBox(b, h, dx, dy, keepRatio = false) {
  let x1 = b.x; let y1 = b.y; let x2 = b.x + b.w; let y2 = b.y + b.h;
  if (h.includes('w')) x1 = Math.min(x2 - 4, b.x + dx);
  if (h.includes('e')) x2 = Math.max(x1 + 4, b.x + b.w + dx);
  if (h.includes('n')) y1 = Math.min(y2 - 4, b.y + dy);
  if (h.includes('s')) y2 = Math.max(y1 + 4, b.y + b.h + dy);
  let nb = { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
  if (keepRatio && h.length === 2 && b.w && b.h) {
    const k = Math.max(nb.w / b.w, nb.h / b.h);
    const w = b.w * k; const hh = b.h * k;
    nb = { x: h.includes('w') ? x2 - w : x1, y: h.includes('n') ? y2 - hh : y1, w, h: hh };
  }
  return nb;
}

const rotateAround = (p, c, deg) => {
  const a = (deg * Math.PI) / 180; const cos = Math.cos(a); const sin = Math.sin(a);
  const dx = p.x - c.x; const dy = p.y - c.y;
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
};
/** Crop a (possibly rotated) picture: the pointer is taken into the picture's own frame, and the box stays rotated. */
export function cropRotated(s, h, px, py) {
  const rot = s.rot || 0;
  if (!rot) return cropTo(s, h, px, py);
  const c = { x: s.x + s.w / 2, y: s.y + s.h / 2 };
  const q = rotateAround({ x: px, y: py }, c, -rot);
  const p = cropTo(s, h, q.x, q.y);
  // the new box's centre (in the picture's frame) back into slide space
  const nc = rotateAround({ x: p.x + p.w / 2, y: p.y + p.h / 2 }, c, rot);
  return { ...p, x: Math.round(nc.x - p.w / 2), y: Math.round(nc.y - p.h / 2) };
}
/** Where the whole picture sits for a rotated crop (in the picture's frame, about the box centre). */
export { rotateAround };

/** A line's two ends in slide coordinates (its flips say which corners they are). */
export function lineEnds(s) {
  const a = { x: s.flipH ? s.x + s.w : s.x, y: s.flipV ? s.y + s.h : s.y };
  const b = { x: s.flipH ? s.x : s.x + s.w, y: s.flipV ? s.y : s.y + s.h };
  return [a, b];
}
/** Move end 0 or 1 of a line to (x, y). */
export function moveLineEnd(s, end, x, y) {
  const [a, b] = lineEnds(s);
  const p = end === 0 ? { x, y } : a; const q = end === 1 ? { x, y } : b;
  return { ...s, x: Math.round(Math.min(p.x, q.x)), y: Math.round(Math.min(p.y, q.y)), w: Math.round(Math.abs(q.x - p.x)), h: Math.round(Math.abs(q.y - p.y)), flipH: p.x > q.x || undefined, flipV: p.y > q.y || undefined };
}

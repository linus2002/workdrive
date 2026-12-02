// Shape Format and Picture Format: effects, gradient fills, picture adjustments, crop, picture styles and groups.
// Pure logic (no DOM) shared by the slide view, the editor and .pptx export.
//
// Shape fields: alpha (0–1 opacity), fill: '#hex' | 'none' | { type: 'gradient', c1, c2, angle }, fx: { shadow, glow, soft, reflect }
//   (shadow: 'outer' | 'inner' | 'persp'; glow: { color, size }; soft: px; reflect: true), arrow: 'end' | 'start' | 'both',
//   text: { …, stroke: { color, w }, tfx: 'shadow' | 'glow' | null }, hidden, name, group.
// Picture fields: crop: { l, t, r, b } (fractions cut off each side), mask: geometry key, adj: { bright, contrast, sat, recolor }.

export const PX_PER_IN = 96;
export const inches = (px) => Math.round((px / PX_PER_IN) * 100) / 100;
export const fromInches = (v) => Math.round(Number(v) * PX_PER_IN);

const HEX = /^#[0-9a-f]{6}$/i;
const rgba = (hex, a) => { const n = parseInt(String(hex).slice(1), 16); return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`; };

/** A valid fill: colour, 'none', a gradient, or undefined (theme default). */
export function validFill(f) {
  if (f === 'none' || (typeof f === 'string' && HEX.test(f))) return f;
  if (f?.type === 'gradient' && HEX.test(f.c1) && HEX.test(f.c2)) return { type: 'gradient', c1: f.c1, c2: f.c2, angle: ((Number(f.angle) || 0) % 360 + 360) % 360 };
  return undefined;
}

/* ---------------- Effects ---------------- */

export const SHADOWS = { outer: 'Outer: Offset Bottom Right', inner: 'Inner: Inside', persp: 'Perspective: Below' };
export const GLOW_SIZES = [5, 8, 11, 18];
export const SOFT_SIZES = [0, 2.5, 5, 10, 25, 50];

/** CSS filter for a shape's shadow and glow (drop-shadows follow the shape's outline). */
export function effectFilter(s) {
  const fx = s.fx || {};
  const parts = [];
  const shadow = fx.shadow || (s.shadow ? 'outer' : null);
  if (shadow === 'outer') parts.push('drop-shadow(3px 4px 5px rgba(0,0,0,0.38))');
  if (shadow === 'persp') parts.push('drop-shadow(0 18px 10px rgba(0,0,0,0.28))');
  if (fx.glow && HEX.test(fx.glow.color)) parts.push(`drop-shadow(0 0 ${fx.glow.size || 8}px ${rgba(fx.glow.color, 0.75)})`, `drop-shadow(0 0 ${Math.round((fx.glow.size || 8) / 2)}px ${rgba(fx.glow.color, 0.6)})`);
  return parts.join(' ');
}
/** Extra CSS for soft edges, reflection and transparency. */
export function effectCss(s) {
  const fx = s.fx || {};
  const css = {};
  if (fx.soft > 0) {
    const r = `${fx.soft}px`;
    const m = `linear-gradient(to right, transparent, #000 ${r}, #000 calc(100% - ${r}), transparent), linear-gradient(to bottom, transparent, #000 ${r}, #000 calc(100% - ${r}), transparent)`;
    Object.assign(css, { WebkitMaskImage: m, maskImage: m, WebkitMaskComposite: 'source-in', maskComposite: 'intersect' });
  }
  if (fx.reflect) css.WebkitBoxReflect = 'below 2px linear-gradient(transparent 55%, rgba(255,255,255,0.35))';
  if (s.alpha != null && s.alpha < 1) css.opacity = Math.max(0, s.alpha);
  return css;
}
export const innerShadow = (s) => (s.fx?.shadow === 'inner' ? 'inset 3px 4px 8px rgba(0,0,0,0.45)' : undefined);

/* ---------------- Text effects (WordArt Styles group) ---------------- */

export function textEffectCss(t = {}) {
  const css = {};
  if (t.stroke && HEX.test(t.stroke.color)) css.WebkitTextStroke = `${t.stroke.w || 1}px ${t.stroke.color}`;
  if (t.tfx === 'shadow') css.textShadow = '2px 3px 4px rgba(0,0,0,0.4)';
  if (t.tfx === 'glow') css.textShadow = `0 0 8px ${rgba(HEX.test(t.glowColor || '') ? t.glowColor : '#FFC000', 0.85)}`;
  return css;
}

/* ---------------- Pictures ---------------- */

export const RECOLORS = { gray: 'Grayscale', sepia: 'Sepia', wash: 'Washout', bw: 'Black and White' };
/** CSS filter for Corrections (brightness/contrast in −40…40 %), Color (saturation 0–2, recolor). */
export function pictureFilter(adj = {}) {
  const f = [];
  if (adj.bright) f.push(`brightness(${1 + adj.bright / 100})`);
  if (adj.contrast) f.push(`contrast(${1 + adj.contrast / 100})`);
  if (adj.sat != null && adj.sat !== 1) f.push(`saturate(${adj.sat})`);
  if (adj.recolor === 'gray') f.push('grayscale(1)');
  if (adj.recolor === 'sepia') f.push('sepia(1)');
  if (adj.recolor === 'wash') f.push('contrast(0.45) brightness(1.55)');
  if (adj.recolor === 'bw') f.push('grayscale(1) contrast(6)');
  return f.join(' ');
}
export const validCrop = (c) => {
  if (!c) return null;
  const v = (x) => Math.max(0, Math.min(0.95, Number(x) || 0));
  const out = { l: v(c.l), t: v(c.t), r: v(c.r), b: v(c.b) };
  if (out.l + out.r > 0.95) out.r = 0.95 - out.l;
  if (out.t + out.b > 0.95) out.b = 0.95 - out.t;
  return out.l || out.t || out.r || out.b ? out : null;
};
/** Where the whole (uncropped) picture sits for a shape box and its crop. */
export function fullBox(s) {
  const c = s.crop || { l: 0, t: 0, r: 0, b: 0 };
  const fw = s.w / (1 - c.l - c.r); const fh = s.h / (1 - c.t - c.b);
  return { x: s.x - c.l * fw, y: s.y - c.t * fh, w: fw, h: fh };
}
/** CSS placing the <img> inside its cropped box. */
export function cropImgStyle(c) {
  if (!c) return { width: '100%', height: '100%' };
  const kw = 1 - c.l - c.r; const kh = 1 - c.t - c.b;
  return { position: 'absolute', width: `${100 / kw}%`, height: `${100 / kh}%`, left: `${(-c.l / kw) * 100}%`, top: `${(-c.t / kh) * 100}%`, maxWidth: 'none' };
}
/**
 * Dragging crop handle `h` (n, s, e, w, ne…) to slide point (x, y): new box and crop, keeping the picture where it is.
 * The visible box stays inside the picture and at least 10 px.
 */
export function cropTo(s, h, x, y) {
  const F = fullBox(s);
  let x1 = s.x; let y1 = s.y; let x2 = s.x + s.w; let y2 = s.y + s.h;
  if (h.includes('w')) x1 = Math.max(F.x, Math.min(x, x2 - 10));
  if (h.includes('e')) x2 = Math.min(F.x + F.w, Math.max(x, x1 + 10));
  if (h.includes('n')) y1 = Math.max(F.y, Math.min(y, y2 - 10));
  if (h.includes('s')) y2 = Math.min(F.y + F.h, Math.max(y, y1 + 10));
  const crop = validCrop({ l: (x1 - F.x) / F.w, r: (F.x + F.w - x2) / F.w, t: (y1 - F.y) / F.h, b: (F.y + F.h - y2) / F.h });
  return { x: Math.round(x1), y: Math.round(y1), w: Math.round(x2 - x1), h: Math.round(y2 - y1), crop };
}
/** Crop to an aspect ratio (w:h), centred, from the whole picture. */
export function cropToRatio(s, rw, rh) {
  const F = fullBox(s);
  const want = rw / rh;
  let w = F.w; let h = F.h;
  if (F.w / F.h > want) w = F.h * want; else h = F.w / want;
  const l = (F.w - w) / 2 / F.w; const t = (F.h - h) / 2 / F.h;
  return { x: Math.round(F.x + (F.w - w) / 2), y: Math.round(F.y + (F.h - h) / 2), w: Math.round(w), h: Math.round(h), crop: validCrop({ l, r: l, t, b: t }) };
}

/** Picture Styles gallery: each sets a border, effects and/or a shape mask. */
export const PICTURE_STYLES = [
  { id: 'simpleWhite', name: 'Simple Frame, White', line: { color: '#FFFFFF', w: 8 }, fx: { shadow: 'outer' } },
  { id: 'beveledMatte', name: 'Thick Matte, Black', line: { color: '#222222', w: 14 }, fx: {} },
  { id: 'simpleBlack', name: 'Simple Frame, Black', line: { color: '#000000', w: 5 }, fx: {} },
  { id: 'dropShadow', name: 'Drop Shadow Rectangle', line: 'none', fx: { shadow: 'outer' } },
  { id: 'rounded', name: 'Rounded Diagonal Corner', line: 'none', mask: 'roundRect', fx: { shadow: 'outer' } },
  { id: 'softEdge', name: 'Soft Edge Rectangle', line: 'none', fx: { soft: 18 } },
  { id: 'oval', name: 'Metal Oval', line: { color: '#9AA0A6', w: 6 }, mask: 'ellipse', fx: {} },
  { id: 'reflected', name: 'Reflected Rounded Rectangle', line: 'none', mask: 'roundRect', fx: { reflect: true } },
  { id: 'perspective', name: 'Perspective Shadow, White', line: { color: '#FFFFFF', w: 6 }, fx: { shadow: 'persp' } },
];

/* ---------------- Groups ---------------- */

/** All shapes in the same group as `id` (or just `id`). */
export function groupMembers(shapes, id) {
  const s = shapes.find((x) => x.id === id);
  if (!s?.group) return [id];
  return shapes.filter((x) => x.group === s.group).map((x) => x.id);
}
/** Expand a selection to whole groups. */
export const expandGroups = (shapes, ids) => [...new Set(ids.flatMap((id) => groupMembers(shapes, id)))];
/** Group the selected shapes: one group id, and they move together in the stacking order (at the topmost one). */
export function groupShapes(shapes, ids, gid) {
  const picked = shapes.filter((s) => ids.includes(s.id));
  if (picked.length < 2) return shapes;
  const top = Math.max(...picked.map((s) => shapes.indexOf(s)));
  const rest = shapes.filter((s) => !ids.includes(s.id));
  const at = rest.filter((s) => shapes.indexOf(s) < top).length;
  return [...rest.slice(0, at), ...picked.map((s) => ({ ...s, group: gid })), ...rest.slice(at)];
}
export const ungroupShapes = (shapes, ids) => shapes.map((s) => (ids.includes(s.id) && s.group ? (({ group, ...r }) => r)(s) : s));

/* ---------------- Merge Shapes ---------------- */

export const MERGE_OPS = { union: ['Union', 'source-over'], combine: ['Combine', 'xor'], intersect: ['Intersect', 'source-in'], subtract: ['Subtract', 'destination-out'] };

/** Selection Pane label for a shape. */
export function defaultName(s, i, geoms) {
  if (s.name) return s.name;
  const kind = s.ph === 'title' ? 'Title' : s.ph ? 'Placeholder' : s.kind === 'image' ? 'Picture' : s.kind === 'line' ? 'Straight Connector' : s.kind === 'ink' ? 'Ink' : s.kind === 'media' ? 'Video' : s.kind === 'text' ? 'TextBox' : geoms[s.geom] || 'Shape';
  return `${kind} ${i + 1}`;
}

/** Scale a 0–100 shape path (M/L/C/Q commands, coordinate pairs only) to w × h px. */
export function scalePath(d, w, h) {
  let i = 0;
  return String(d).replace(/-?\d*\.?\d+/g, (m) => { const v = Number(m) * ((i++ % 2 === 0 ? w : h) / 100); return String(Math.round(v * 10) / 10); });
}

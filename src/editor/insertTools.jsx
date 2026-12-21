// Insert-tab helpers for the document editor: shapes, icons, 3D models, SmartArt and charts drawn as SVG and turned
// into pictures (documents only hold pictures, paragraphs and tables, so these stay intact in Word files and prints),
// cover pages, equations, and the small dialogs those features open.
import { useMemo, useState, useRef } from 'react';
import { useDialogFocus } from '../utils/useDialogFocus';
import { renderToStaticMarkup } from 'react-dom/server';
import { SHAPES, ICONS } from '../sheet/objects';
import { ChartSvg, CHART_KINDS, CHART_COLORS } from '../sheet/charts';
import { t } from '../i18n/core';
import { isShapeId, shapeColor, shapeFlip, SHAPE_FILL, SHAPE_LINE } from './shapeAttrs';

export { SHAPES, ICONS };

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = "Aptos, Calibri, 'Segoe UI', Arial, sans-serif";
const ACCENT = '#156082';
const ACCENT_DARK = '#0E4560';

/* ---------------- SVG → picture ---------------- */

// The chart component styles itself with classes; a picture has no page CSS, so the rules travel inside the SVG.
const SVG_CSS = `.sx-chart-svg{font-family:${FONT}}.sx-ch-bg{fill:#fff}.sx-ch-title{font-size:14px;font-weight:600;fill:#404040}
.sx-ch-axis{font-size:10.5px;fill:#595959}.sx-ch-grid{stroke:#e6e6e6;stroke-width:1}.sx-ch-zero{stroke:#bfbfbf;stroke-width:1}
.sx-ch-legend{font-size:11px;fill:#404040}.sx-ch-slice{font-size:10.5px;font-weight:600;fill:#fff}.sx-ch-muted{font-size:12px;fill:#808080}`;

/** Draw SVG (a React element or markup) at w × h and return it as a PNG data URL (2× for sharp printing). */
export function svgToPng(svg, w, h, scale = 2) {
  let s = typeof svg === 'string' ? svg : renderToStaticMarkup(svg);
  if (!/^<svg[^>]*xmlns=/.test(s)) s = s.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  s = s.replace(/<svg([^>]*)>/, `<svg$1><style>${SVG_CSS}</style>`);
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([s], { type: 'image/svg+xml' }));
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = Math.round(w * scale); cv.height = Math.round(h * scale);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/png'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('The picture couldn’t be drawn.'))); };
    img.src = url;
  });
}

/* ---------------- Shapes ---------------- */

export const SHAPE_LIST = SHAPES.filter((s) => !s.hidden);

/**
 * A shape as Word draws a new one: blue fill with a darker outline (lines are just the outline). `fill` / `line`
 * (#rrggbb or "none") change those colours (Shape Format → Shape Fill / Shape Outline).
 */
export function ShapeSvg({ shape, w, h, preview, fill, line, flip }) {
  const p = preview ? 2 : 3;
  const d = shape.d(Math.max(1, w - p * 2), Math.max(1, h - p * 2));
  const stroke = shapeColor(line) || ACCENT_DARK;
  const paint = shape.line ? 'none' : shapeColor(fill) || ACCENT;
  const f = shapeFlip(flip) || '';
  const path = (
    <path transform={`translate(${p} ${p})`} d={d} fill={paint} stroke={stroke} strokeWidth={preview ? 1.4 : 2} strokeLinejoin="round"
      markerEnd={shape.arrow && stroke !== 'none' ? 'url(#ah)' : undefined} />
  );
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {shape.arrow && stroke !== 'none' && <defs><marker id="ah" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill={stroke} /></marker></defs>}
      {f ? <g transform={`translate(${f.includes('h') ? w : 0} ${f.includes('v') ? h : 0}) scale(${f.includes('h') ? -1 : 1} ${f.includes('v') ? -1 : 1})`}>{path}</g> : path}
    </svg>
  );
}

/** What a shape picture in a document is drawn from (data-shape, data-fill, data-line), or null for other pictures. */
export function shapeOfImg(img) {
  const id = img?.getAttribute?.('data-shape');
  const shape = isShapeId(id) && SHAPES.find((s) => s.id === id);
  if (!shape) return null;
  return { shape, fill: shapeColor(img.getAttribute('data-fill')) || SHAPE_FILL, line: shapeColor(img.getAttribute('data-line')) || SHAPE_LINE, flip: shapeFlip(img.getAttribute('data-flip')) };
}
/** The SVG markup a shape picture is drawn from, at w × h (null for other pictures). */
export function shapeMarkupOf(img, w, h, colors = {}) {
  const s = shapeOfImg(img);
  if (!s) return null;
  return renderToStaticMarkup(<ShapeSvg shape={s.shape} w={Math.round(w)} h={Math.round(h)} fill={colors.fill || s.fill} line={colors.line || s.line} flip={'flip' in colors ? colors.flip : s.flip} />);
}
/** Draw a shape picture again at w × h (sharp, its outline not stretched): a PNG data URL, or null for other pictures. */
export function redrawShape(img, w, h, colors) {
  const svg = shapeMarkupOf(img, w, h, colors);
  return svg ? svgToPng(svg, Math.round(w), Math.round(h)) : null;
}
/** A shape read from a Word file without a picture of it, drawn as a PNG data URL ({ shape, w, h, fill, line, flip }). */
export function drawShapePng({ shape: id, w, h, fill, line, flip }) {
  const shape = isShapeId(id) && SHAPES.find((s) => s.id === id);
  if (!shape) return Promise.resolve(null);
  const svg = renderToStaticMarkup(<ShapeSvg shape={shape} w={Math.round(w)} h={Math.round(h)} fill={shapeColor(fill) || SHAPE_FILL} line={shapeColor(line) || SHAPE_LINE} flip={shapeFlip(flip)} />);
  return svgToPng(svg, Math.round(w), Math.round(h));
}
export const shapeSize = (shape) => (shape.line ? [200, 120] : /arrow|chevron/.test(shape.id) ? [200, 110] : ['rect', 'round', 'callout'].includes(shape.id) ? [200, 130] : [150, 150]);

/* ---------------- Icons ---------------- */

export const ICON_NAMES = Object.keys(ICONS);
export function IconSvg({ name, size = 128, color = ACCENT }) {
  const I = ICONS[name];
  return <I size={size} color={color} strokeWidth={1.6} />;
}

/* ---------------- 3D models ---------------- */

const grad = (id, stops, x2 = 1, y2 = 0) => (
  <linearGradient id={id} x1="0" y1="0" x2={x2} y2={y2}>{stops.map(([o, c]) => <stop key={o} offset={o} stopColor={c} />)}</linearGradient>
);
const shadow = <ellipse cx="100" cy="186" rx="62" ry="9" fill="#000" opacity="0.14" />;
export const MODELS = [
  { id: 'cube', label: 'Cube', svg: () => (
    <svg width="200" height="200" viewBox="0 0 200 200">
      {shadow}
      <polygon points="100,22 170,58 100,94 30,58" fill="#5aa8d6" />
      <polygon points="30,58 100,94 100,176 30,140" fill="#156082" />
      <polygon points="170,58 100,94 100,176 170,140" fill="#0E4560" />
    </svg>
  ) },
  { id: 'sphere', label: 'Sphere', svg: () => (
    <svg width="200" height="200" viewBox="0 0 200 200">
      <defs><radialGradient id="sg" cx="0.36" cy="0.32" r="0.75"><stop offset="0" stopColor="#bfe3f7" /><stop offset="0.45" stopColor="#2b86bf" /><stop offset="1" stopColor="#0b3a55" /></radialGradient></defs>
      {shadow}<circle cx="100" cy="96" r="78" fill="url(#sg)" />
    </svg>
  ) },
  { id: 'cylinder', label: 'Cylinder', svg: () => (
    <svg width="200" height="200" viewBox="0 0 200 200">
      <defs>{grad('cg', [[0, '#0b3a55'], [0.35, '#3f9fd6'], [0.6, '#2479ad'], [1, '#0b3a55']])}</defs>
      {shadow}
      <path d="M40 40 V160 A60 18 0 0 0 160 160 V40 Z" fill="url(#cg)" />
      <ellipse cx="100" cy="40" rx="60" ry="18" fill="#7cc2ea" />
    </svg>
  ) },
  { id: 'cone', label: 'Cone', svg: () => (
    <svg width="200" height="200" viewBox="0 0 200 200">
      <defs>{grad('kg', [[0, '#0b3a55'], [0.38, '#5ab3e3'], [0.62, '#2479ad'], [1, '#0b3a55']])}</defs>
      {shadow}<path d="M100 16 L164 160 A64 18 0 0 1 36 160 Z" fill="url(#kg)" />
    </svg>
  ) },
  { id: 'pyramid', label: 'Pyramid', svg: () => (
    <svg width="200" height="200" viewBox="0 0 200 200">
      {shadow}
      <polygon points="100,18 32,160 112,178" fill="#2b86bf" />
      <polygon points="100,18 112,178 170,150" fill="#0E4560" />
    </svg>
  ) },
  { id: 'torus', label: 'Torus', svg: () => (
    <svg width="200" height="200" viewBox="0 0 200 200">
      <defs>{grad('tg', [[0, '#7cc2ea'], [0.5, '#2479ad'], [1, '#0b3a55']], 0, 1)}</defs>
      {shadow}
      <ellipse cx="100" cy="104" rx="70" ry="42" fill="none" stroke="url(#tg)" strokeWidth="34" />
    </svg>
  ) },
  { id: 'gem', label: 'Gem', svg: () => (
    <svg width="200" height="200" viewBox="0 0 200 200">
      {shadow}
      <polygon points="56,40 144,40 176,76 100,176 24,76" fill="#2b86bf" />
      <polygon points="56,40 144,40 124,76 76,76" fill="#9ad3f2" />
      <polygon points="24,76 76,76 100,176" fill="#1d6fa0" /><polygon points="176,76 124,76 100,176" fill="#0E4560" />
      <polygon points="76,76 124,76 100,176" fill="#3f9fd6" />
    </svg>
  ) },
  { id: 'capsule', label: 'Capsule', svg: () => (
    <svg width="200" height="200" viewBox="0 0 200 200">
      <defs>{grad('pg', [[0, '#bfe3f7'], [0.45, '#2b86bf'], [1, '#0b3a55']], 0, 1)}</defs>
      {shadow}<rect x="18" y="66" width="164" height="64" rx="32" fill="url(#pg)" />
      <line x1="100" y1="66" x2="100" y2="130" stroke="#0b3a55" strokeWidth="3" />
    </svg>
  ) },
];

/* ---------------- SmartArt ---------------- */

/** Split text into at most `lines` lines of about `max` characters. */
function wrap(text, max, lines = 3) {
  const out = [];
  let cur = '';
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    if ((cur ? `${cur} ${word}` : word).length > max && cur) { out.push(cur); cur = word; } else cur = cur ? `${cur} ${word}` : word;
  }
  if (cur) out.push(cur);
  if (out.length > lines) { out.length = lines; out[lines - 1] = `${out[lines - 1].slice(0, Math.max(1, max - 1))}…`; }
  return out.map((l) => (l.length > max + 2 ? `${l.slice(0, max)}…` : l));
}
function Label({ x, y, text, size = 15, max = 14, color = '#fff', weight = 500 }) {
  const ls = wrap(text, max);
  const lh = size * 1.2;
  return (
    <text x={x} y={y - ((ls.length - 1) * lh) / 2} textAnchor="middle" dominantBaseline="central" fontSize={size} fill={color} fontWeight={weight} fontFamily={FONT}>
      {ls.map((l, i) => <tspan key={i} x={x} dy={i ? lh : 0}>{l}</tspan>)}
    </text>
  );
}

export const SMARTART = {
  process: { label: 'Basic Process', group: 'Process' },
  chevron: { label: 'Chevron Process', group: 'Process' },
  cycle: { label: 'Basic Cycle', group: 'Cycle' },
  hierarchy: { label: 'Hierarchy', group: 'Hierarchy' },
  list: { label: 'Vertical List', group: 'List' },
  pyramid: { label: 'Basic Pyramid', group: 'Pyramid' },
  venn: { label: 'Basic Venn', group: 'Relationship' },
};

/** A SmartArt graphic: `items` are its text lines. Returns { el, w, h }. */
export function smartArt(layout, itemsIn) {
  const items = itemsIn.length ? itemsIn : ['Text'];
  const n = items.length;
  const C = CHART_COLORS;
  if (layout === 'process' || layout === 'chevron') {
    const W = 640; const gap = layout === 'chevron' ? -10 : 34; const H = 150;
    const bw = (W - gap * (n - 1)) / n;
    const max = Math.max(6, Math.floor(bw / 9));
    return { w: W, h: H, el: (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        {items.map((t, i) => {
          const x = i * (bw + gap);
          const a = Math.min(26, bw * 0.22);
          const d = layout === 'chevron'
            ? `M${x} 30 H${x + bw - a} L${x + bw} 75 L${x + bw - a} 120 H${x} ${i ? `L${x + a} 75` : ''} Z`
            : `M${x + 8} 30 H${x + bw - 8} Q${x + bw} 30 ${x + bw} 38 V112 Q${x + bw} 120 ${x + bw - 8} 120 H${x + 8} Q${x} 120 ${x} 112 V38 Q${x} 30 ${x + 8} 30 Z`;
          return (
            <g key={i}>
              <path d={d} fill={ACCENT} opacity={1 - (i / Math.max(1, n)) * 0.35} />
              <Label x={x + bw / 2 + (layout === 'chevron' && i ? a / 2 : 0)} y={75} text={t} max={max} />
              {layout === 'process' && i < n - 1 && <path d={`M${x + bw + 8} 64 h10 v-8 l12 19 l-12 19 v-8 h-10 Z`} fill="#9fb7c7" />}
            </g>
          );
        })}
      </svg>
    ) };
  }
  if (layout === 'cycle') {
    const S = 440; const cx = S / 2; const cy = S / 2; const R = n > 6 ? 160 : 140; const r = n > 6 ? 44 : 56;
    return { w: S, h: S, el: (
      <svg width={S} height={S} viewBox={`0 0 ${S} ${S}`}>
        <circle cx={cx} cy={cy} r={R} fill="none" stroke="#9fb7c7" strokeWidth="6" />
        {items.map((t, i) => {
          const a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
          const am = a + Math.PI / n;
          const x = cx + R * Math.cos(a); const y = cy + R * Math.sin(a);
          const mx = cx + R * Math.cos(am); const my = cy + R * Math.sin(am);
          return (
            <g key={i}>
              {n > 1 && <path d="M-9 -9 L9 0 L-9 9 Z" fill="#9fb7c7" transform={`translate(${mx} ${my}) rotate(${(am * 180) / Math.PI + 90})`} />}
              <circle cx={x} cy={y} r={r} fill={C[i % C.length]} />
              <Label x={x} y={y} text={t} size={13} max={Math.floor(r / 4.4)} />
            </g>
          );
        })}
      </svg>
    ) };
  }
  if (layout === 'hierarchy') {
    const kids = items.slice(1); const k = Math.max(1, kids.length);
    const W = Math.max(420, k * 150); const H = 230; const bw = Math.min(140, (W - (k - 1) * 14) / k);
    const rowX = (W - (k * bw + (k - 1) * 14)) / 2;
    return { w: W, h: H, el: (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        {kids.length > 0 && <path d={`M${W / 2} 82 V112 M${rowX + bw / 2} 112 H${rowX + (k - 1) * (bw + 14) + bw / 2} ${kids.map((_, i) => `M${rowX + i * (bw + 14) + bw / 2} 112 V140`).join(' ')}`} stroke="#7f8c96" strokeWidth="2" fill="none" />}
        <rect x={W / 2 - 90} y={12} width={180} height={70} rx={8} fill={ACCENT} />
        <Label x={W / 2} y={47} text={items[0]} max={18} />
        {kids.map((t, i) => (
          <g key={i}>
            <rect x={rowX + i * (bw + 14)} y={140} width={bw} height={70} rx={8} fill="#2b86bf" />
            <Label x={rowX + i * (bw + 14) + bw / 2} y={175} text={t} size={13} max={Math.floor(bw / 8)} />
          </g>
        ))}
      </svg>
    ) };
  }
  if (layout === 'list') {
    const W = 560; const rh = 50; const H = n * (rh + 10);
    return { w: W, h: H, el: (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        {items.map((t, i) => (
          <g key={i}>
            <rect x={0} y={i * (rh + 10)} width={W} height={rh} rx={6} fill="#dceaf3" />
            <rect x={0} y={i * (rh + 10)} width={14} height={rh} rx={4} fill={C[i % C.length]} />
            <text x={30} y={i * (rh + 10) + rh / 2} dominantBaseline="central" fontSize={16} fill="#1f2d38" fontFamily={FONT}>{wrap(t, 56, 1)[0]}</text>
          </g>
        ))}
      </svg>
    ) };
  }
  if (layout === 'pyramid') {
    const W = 480; const lh = 64; const H = n * lh;
    return { w: W, h: H, el: (
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
        {items.map((t, i) => {
          const top = (W / 2) * (i / n); const bot = (W / 2) * ((i + 1) / n);
          return (
            <g key={i}>
              <path d={`M${W / 2 - top} ${i * lh} H${W / 2 + top} L${W / 2 + bot} ${(i + 1) * lh - 3} H${W / 2 - bot} Z`} fill={C[i % C.length]} />
              <Label x={W / 2} y={i * lh + lh / 2 + (i ? 0 : 10)} text={t} size={14} max={Math.max(5, Math.floor((top + bot) / 9))} />
            </g>
          );
        })}
      </svg>
    ) };
  }
  // venn
  const m = Math.min(n, 4);
  const r = 110; const step = r * 1.15; const W = r * 2 + step * (m - 1) + 20; const H = 260;
  return { w: W, h: H, el: (
    <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      {items.slice(0, m).map((t, i) => <circle key={i} cx={10 + r + i * step} cy={H / 2} r={r} fill={C[i % C.length]} opacity="0.55" />)}
      {items.slice(0, m).map((t, i) => <Label key={i} x={10 + r + i * step + (i === 0 ? -r * 0.25 : i === m - 1 && m > 1 ? r * 0.25 : 0)} y={H / 2} text={t} size={15} max={12} color="#10202c" weight={600} />)}
    </svg>
  ) };
}

/* ---------------- Charts ---------------- */

export const CHART_SAMPLE = 'Category, Series 1, Series 2, Series 3\nCategory 1, 4.3, 2.4, 2\nCategory 2, 2.5, 4.4, 2\nCategory 3, 3.5, 1.8, 3\nCategory 4, 4.5, 2.8, 5';

/** "Label, value, value…" lines (first line: series names) → chart data. */
export function parseChartData(text) {
  const rows = String(text || '').split(/\r?\n/).map((l) => l.split(/[,\t]/).map((c) => c.trim())).filter((r) => r.some(Boolean));
  if (!rows.length) return { categories: [], series: [] };
  const head = rows[0];
  const headed = head.slice(1).some((c) => c && !Number.isFinite(Number(c)));
  const body = headed ? rows.slice(1) : rows;
  const cols = Math.max(2, ...rows.map((r) => r.length));
  const series = [];
  for (let c = 1; c < cols && series.length < 8; c++) {
    series.push({ name: headed ? head[c] || `Series ${c}` : `Series ${c}`, values: body.map((r) => { const v = Number(r[c]); return r[c] !== '' && Number.isFinite(v) ? v : null; }) });
  }
  return { categories: body.map((r, i) => r[0] || String(i + 1)), series };
}

/* ---------------- Cover pages ---------------- */

export const COVERS = [
  { id: 'classic', label: 'Classic', detail: 'Title and subtitle with an accent rule' },
  { id: 'banded', label: 'Banded', detail: 'A colour band across the top' },
  { id: 'bold', label: 'Bold', detail: 'Dark page with light text' },
];
export function coverHtml(id, { title, author, date }) {
  const t = esc(title || 'Document title');
  const a = esc(author || 'Author name');
  const d = esc(date);
  return `<div class="doc-cover cover-${id}"><p class="cover-kicker">${id === 'banded' ? a : d}</p><p class="doc-title">${t}</p><p class="doc-subtitle">Document subtitle</p><p class="cover-meta">${id === 'banded' ? d : a}</p></div><div class="page-break" contenteditable="false"></div>`;
}

/* ---------------- Text boxes, WordArt, eSignature fields ---------------- */

export const TEXT_BOXES = [
  { id: 'simple', label: 'Simple Text Box', cls: 'doc-textbox', text: 'Type your text here. Use a text box to call out an important point.' },
  { id: 'sidebar', label: 'Sidebar', cls: 'doc-textbox tb-sidebar', text: 'Sidebar title — add a short note that sits beside the main text.' },
  { id: 'quote', label: 'Pull Quote', cls: 'doc-textbox tb-quote', text: '“Grab your reader’s attention with a great quote from the document.”' },
];
export const WORDART = [
  { cls: 'wa-1', label: 'Fill: Blue, Shadow' },
  { cls: 'wa-2', label: 'Fill: White, Outline: Orange' },
  { cls: 'wa-3', label: 'Gradient Fill: Blue' },
  { cls: 'wa-4', label: 'Fill: Orange, Glow' },
  { cls: 'wa-5', label: 'Fill: Black, Offset Shadow' },
  { cls: 'wa-6', label: 'Outline: Purple' },
];
export const ESIGN_FIELDS = ['Signature', 'Initials', 'Full Name', 'Date Signed', 'Email', 'Company', 'Title', 'Text'];

/* ---------------- Equations ---------------- */

const EQ_WORDS = {
  pi: 'π', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', theta: 'θ', lambda: 'λ', mu: 'µ', sigma: 'σ', Sigma: 'Σ', omega: 'ω', Omega: 'Ω', phi: 'φ',
  sum: '∑', prod: '∏', int: '∫', infty: '∞', pm: '±', mp: '∓', sqrt: '√', le: '≤', ge: '≥', ne: '≠', approx: '≈', times: '×', div: '÷', cdot: '·',
  to: '→', in: '∈', partial: '∂', nabla: '∇', deg: '°',
};
/** Linear equation text (x^2, a_n, \pi, \sqrt…) → HTML with superscripts and subscripts. */
export function eqToHtml(src) {
  let s = esc(src).replace(/\\([A-Za-z]+)/g, (m, w) => EQ_WORDS[w] || m);
  const script = (tag, ch) => {
    const re = new RegExp(`\\${ch}(\\{[^{}]*\\}|\\([^()]*\\)|[^\\s^_{}()+=,·×÷<>≤≥−-]+)`, 'g');
    s = s.replace(re, (m, g) => `<${tag}>${g.startsWith('{') ? g.slice(1, -1) : g}</${tag}>`);
  };
  script('sup', '^');
  script('sub', '_');
  return s;
}
export const EQUATIONS = [
  { label: 'Area of Circle', src: 'A = \\pi r^2' },
  { label: 'Pythagorean Theorem', src: 'a^2 + b^2 = c^2' },
  { label: 'Quadratic Formula', src: 'x = (−b \\pm \\sqrt(b^2 − 4ac)) / 2a' },
  { label: 'Binomial Theorem', src: '(x + a)^n = \\sum_{k=0}^n C(n,k) x^k a^{n−k}' },
  { label: 'Expansion of a Sum', src: '(1 + x)^n = 1 + nx/1! + n(n − 1)x^2/2! + …' },
  { label: 'Taylor Expansion', src: 'e^x = 1 + x/1! + x^2/2! + x^3/3! + …, −\\infty < x < \\infty' },
  { label: 'Trig Identity', src: 'sin^2\\alpha + cos^2\\alpha = 1' },
];
export const EQ_SYMBOLS = ['±', '∞', '=', '≠', '≈', '≤', '≥', '×', '÷', '√', '∑', '∏', '∫', '∂', '∇', 'π', 'α', 'β', 'γ', 'δ', 'Δ', 'θ', 'λ', 'µ', 'σ', 'φ', 'ω', 'Ω', '→', '∈', '°', '′'];
export const eqHtml = (src) => `<span class="doc-eq" style="font-family: 'Cambria Math', Cambria, 'Times New Roman', serif">${eqToHtml(src)}</span>`;

/* ---------------- Dialogs ---------------- */

/** Dimmed backdrop, title, body and buttons (the spreadsheet editor's dialog look). */
export function Shell({ title, width, children, onCancel, onOk, okLabel = t('OK'), okDisabled, extra }) {
  const dlgRef = useRef(null);
  useDialogFocus(dlgRef, onCancel);
  return (
    <div className="sx-dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <form ref={dlgRef} className="sx-dialog wd-dialog" style={width ? { width: `min(${width}px, 100%)` } : undefined} role="dialog" aria-modal="true" aria-label={title}
        onSubmit={(e) => { e.preventDefault(); if (!okDisabled) onOk?.(); }}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
        <div className="sx-dialog-title">{title}</div>
        {children}
        <div className="sx-dialog-actions">
          {extra}
          <span className="grow" />
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>{onOk ? t('Cancel') : t('Close')}</button>
          {onOk && <button type="submit" className="btn btn-primary btn-sm" disabled={okDisabled}>{okLabel}</button>}
        </div>
      </form>
    </div>
  );
}

/** Insert → SmartArt: pick a layout, type one item per line, see it drawn. */
export function SmartArtDialog({ onOk, onCancel }) {
  const [layout, setLayout] = useState('process');
  const [text, setText] = useState('Plan\nBuild\nTest\nLaunch');
  const items = text.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 10);
  const art = useMemo(() => smartArt(layout, items), [layout, text]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Shell title={t('Choose a SmartArt Graphic')} width={760} onCancel={onCancel} onOk={() => onOk(layout, items)} okDisabled={!items.length}>
      <div className="wd-sa">
        <div className="wd-sa-list" role="listbox" aria-label={t('Layouts')}>
          {Object.entries(SMARTART).map(([k, v]) => (
            <button key={k} type="button" role="option" aria-selected={layout === k} className={`wd-menu-item ${layout === k ? 'on' : ''}`} onClick={() => setLayout(k)}>
              <span className="wd-mi-text"><span>{t(v.label)}</span><small>{t(v.group)}</small></span>
            </button>
          ))}
        </div>
        <div className="wd-sa-main">
          <div className="wd-sa-preview" aria-hidden="true">{art.el}</div>
          <label className="wd-dlg-field">{layout === 'hierarchy' ? t('Text (one item per line; the first is the top box)') : t('Text (one item per line)')}
            <textarea className="input" rows={5} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
        </div>
      </div>
    </Shell>
  );
}

/** Insert → Chart: type and data (CSV-like lines), with a live preview. */
export function ChartDialog({ onOk, onCancel }) {
  const [kind, setKind] = useState('column');
  const [title, setTitle] = useState('Chart Title');
  const [text, setText] = useState(CHART_SAMPLE);
  const data = useMemo(() => parseChartData(text), [text]);
  return (
    <Shell title={t('Insert Chart')} width={760} onCancel={onCancel} onOk={() => onOk({ kind, title, data })} okDisabled={!data.series.length}>
      <div className="wd-sa">
        <div className="wd-sa-list" role="listbox" aria-label={t('Chart types')}>
          {Object.entries(CHART_KINDS).filter(([k]) => k !== 'scatter').map(([k, v]) => (
            <button key={k} type="button" role="option" aria-selected={kind === k} className={`wd-menu-item ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>{t(v)}</button>
          ))}
        </div>
        <div className="wd-sa-main">
          <div className="wd-sa-preview" aria-hidden="true"><ChartSvg chart={{ kind, title }} data={data} w={460} h={250} /></div>
          <label className="wd-dlg-field">{t('Chart title')}<input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="wd-dlg-field">{t('Data (first line: series names; then one category per line, values separated by commas)')}
            <textarea className="input mono" rows={5} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
          </label>
        </div>
      </div>
    </Shell>
  );
}

/** Insert → Equation → Insert New Equation. */
export function EquationDialog({ onOk, onCancel }) {
  const [src, setSrc] = useState('');
  const add = (s) => setSrc((v) => v + s);
  return (
    <Shell title={t('Insert New Equation')} width={520} onCancel={onCancel} onOk={() => onOk(src)} okDisabled={!src.trim()}>
      <label className="wd-dlg-field">{t('Equation (x^2 for superscripts, a_n for subscripts, \\pi, \\sqrt, \\sum…)')}
        <input className="input mono" value={src} autoFocus onChange={(e) => setSrc(e.target.value)} placeholder="E = mc^2" />
      </label>
      <div className="wd-eq-syms">
        {EQ_SYMBOLS.map((s) => <button key={s} type="button" className="wd-sym" onClick={() => add(s)} aria-label={t('Add {symbol}', { symbol: s })}>{s}</button>)}
        <button type="button" className="wd-sym wide" onClick={() => add('^{}')}>x<sup>y</sup></button>
        <button type="button" className="wd-sym wide" onClick={() => add('_{}')}>x<sub>y</sub></button>
      </div>
      <div className="wd-eq-preview" aria-label={t('Preview')}>{src ? <span style={{ fontFamily: "'Cambria Math', Cambria, serif" }} dangerouslySetInnerHTML={{ __html: eqToHtml(src) }} /> : <span className="muted">{t('Type an equation')}</span>}</div>
    </Shell>
  );
}

/** Insert → Bookmark: add one at the cursor, or go to / delete an existing one. */
export function BookmarkDialog({ names, onAdd, onGo, onDelete, onCancel }) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState(null);
  const valid = /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name);
  const cur = picked || (names.includes(name) ? name : null);
  return (
    <Shell title={t('Bookmark')} width={400} onCancel={onCancel} okLabel={names.includes(name) ? t('Move here') : t('Add')} onOk={() => onAdd(name)} okDisabled={!valid}
      extra={<>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!cur} onClick={() => onGo(cur)}>{t('Go To')}</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!cur} onClick={() => { onDelete(cur); setPicked(null); }}>{t('Delete')}</button>
      </>}>
      <label className="wd-dlg-field">{t('Bookmark name')}
        <input className="input" value={name} autoFocus onChange={(e) => { setName(e.target.value.replace(/\s/g, '_')); setPicked(null); }} placeholder={t('Introduction')} />
      </label>
      {name && !valid && <p className="wd-dlg-note warn">{t('Names start with a letter and use only letters, numbers and _ (up to 40).')}</p>}
      <div className="wd-dlg-list" role="listbox" aria-label={t('Bookmarks')}>
        {names.length ? names.map((n) => (
          <button key={n} type="button" role="option" aria-selected={cur === n} className={`wd-menu-item ${cur === n ? 'on' : ''}`}
            onClick={() => { setPicked(n); setName(n); }} onDoubleClick={() => onGo(n)}>{n}</button>
        )) : <p className="wd-dlg-note">{t('No bookmarks yet.')}</p>}
      </div>
    </Shell>
  );
}

/** Insert → Cross-reference: link to a heading or bookmark elsewhere in the document. */
export function CrossRefDialog({ headings, bookmarks, captions = {}, onInsert, onCancel }) {
  const [type, setType] = useState(headings.length || !bookmarks.length ? 'heading' : 'bookmark');
  const [idx, setIdx] = useState(0);
  const [link, setLink] = useState(true);
  const list = type === 'heading' ? headings : type === 'bookmark' ? bookmarks : captions[type] || [];
  return (
    <Shell title={t('Cross-reference')} width={440} okLabel={t('Insert')} onCancel={onCancel} onOk={() => onInsert(type, list[idx], link)} okDisabled={!list[idx]}>
      <label className="wd-dlg-field">{t('Reference type')}
        <select className="input" value={type} onChange={(e) => { setType(e.target.value); setIdx(0); }}>
          <option value="heading">{t('Heading')}</option><option value="bookmark">{t('Bookmark')}</option>{Object.keys(captions).map((k) => <option key={k} value={k}>{t(k)}</option>)}
        </select>
      </label>
      <div className="wd-dlg-list" role="listbox" aria-label={type === 'heading' ? t('Headings') : t('Bookmarks')}>
        {list.length ? list.map((x, i) => (
          <button key={`${x.label}${i}`} type="button" role="option" aria-selected={i === idx} className={`wd-menu-item ${i === idx ? 'on' : ''}`} onClick={() => setIdx(i)} onDoubleClick={() => onInsert(type, x, link)}
            style={{ paddingLeft: 10 + (x.level ? (x.level - 1) * 14 : 0) }}>{x.label}</button>
        )) : <p className="wd-dlg-note">{type === 'heading' ? t('There are no headings yet. Use the Heading styles on the Home tab.') : type === 'bookmark' ? t('There are no bookmarks yet.') : t('There are no {label} captions yet (References → Insert Caption).', { label: t(type).toLowerCase() })}</p>}
      </div>
      <label className="wd-dlg-check"><input type="checkbox" checked={link} onChange={(e) => setLink(e.target.checked)} /> {t('Insert as hyperlink')}</label>
    </Shell>
  );
}

/** Header / footer editing: text with fields, and its alignment. */
export function HeaderFooterDialog({ which, text, align, onOk, onRemove, onCancel }) {
  const [txt, setT] = useState(text || '');
  const [a, setA] = useState(align || 'center');
  const add = (f) => setT((v) => `${v}${v && !v.endsWith(' ') ? ' ' : ''}${f}`);
  return (
    <Shell title={which === 'header' ? t('Edit Header') : t('Edit Footer')} width={460} onCancel={onCancel} onOk={() => onOk(txt, a)}
      extra={text ? <button type="button" className="btn btn-secondary btn-sm" onClick={onRemove}>{which === 'header' ? t('Remove Header') : t('Remove Footer')}</button> : null}>
      <label className="wd-dlg-field">{which === 'header' ? t('Header text') : t('Footer text')}<input className="input" value={txt} autoFocus maxLength={300} onChange={(e) => setT(e.target.value)} placeholder={which === 'header' ? t('Type the header') : t('Type the footer')} /></label>
      <div className="wd-hf-fields">
        <span>{t('Insert:')}</span>
        <button type="button" className="link-btn" onClick={() => add('{PAGE}')}>{t('Page Number')}</button>
        <button type="button" className="link-btn" onClick={() => add('{NUMPAGES}')}>{t('Number of Pages')}</button>
        <button type="button" className="link-btn" onClick={() => add('{DATE}')}>{t('Date')}</button>
        <button type="button" className="link-btn" onClick={() => add('{TITLE}')}>{t('Document Title')}</button>
      </div>
      <label className="wd-dlg-field">{t('Alignment')}
        <select className="input" value={a} onChange={(e) => setA(e.target.value)}><option value="left">{t('Left')}</option><option value="center">{t('Center')}</option><option value="right">{t('Right')}</option></select>
      </label>
    </Shell>
  );
}

/** A dialog with a few labelled text fields: fields = [{ key, label, value, placeholder, type }]. */
export function FieldsDialog({ title, fields, okLabel, onOk, onCancel, note, valid = () => true }) {
  const [v, setV] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.value ?? ''])));
  return (
    <Shell title={title} width={420} okLabel={okLabel} onCancel={onCancel} onOk={() => onOk(v)} okDisabled={!valid(v)}>
      {note && <p className="wd-dlg-note">{note}</p>}
      {fields.map((f, i) => (
        <label key={f.key} className={f.type === 'checkbox' ? 'wd-dlg-check' : 'wd-dlg-field'}>
          {f.type === 'checkbox'
            ? <><input type="checkbox" checked={!!v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.checked })} /> {f.label}</>
            : f.type === 'select'
              ? <>{f.label}<select className="input" value={v[f.key]} onChange={(e) => setV({ ...v, [f.key]: e.target.value })}>{f.options.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></>
              : <>{f.label}<input className="input" type={f.type || 'text'} value={v[f.key]} autoFocus={i === 0} placeholder={f.placeholder} min={f.min} max={f.max} step={f.step}
                onChange={(e) => setV({ ...v, [f.key]: e.target.value })} /></>}
        </label>
      ))}
    </Shell>
  );
}

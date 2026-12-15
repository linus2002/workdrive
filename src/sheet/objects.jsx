// Floating objects on a sheet (Insert → Pictures, Shapes, Icons, Charts, Text Box, WordArt): shape and icon
// libraries, the symbol list, picture loading, and the component that draws one object with its handles.
import {
  Star, Heart, Check, X, TriangleAlert, Info, House, User, Users, Mail, Phone, Calendar, Clock, MapPin, Flag, Lightbulb, Target,
  TrendingUp, TrendingDown, DollarSign, ShoppingCart, Truck, Package, Pill, Stethoscope, Building2, Briefcase, Award, ThumbsUp,
  ThumbsDown, Smile, Lock, Shield, Settings, Globe, Cloud, Sun, Zap, Bell, BookOpen, Rocket, Gift, Camera, Music, Leaf, Coffee, Car, Plane,
} from 'lucide-react';
import { ChartSvg } from './charts';
import { t } from '../i18n/core';

/** Icons offered by Insert → Icons, stored on the object by name. */
export const ICONS = {
  Star, Heart, Check, X, Warning: TriangleAlert, Info, Home: House, User, Users, Mail, Phone, Calendar, Clock, 'Map pin': MapPin, Flag,
  Idea: Lightbulb, Target, 'Trending up': TrendingUp, 'Trending down': TrendingDown, Dollar: DollarSign, Cart: ShoppingCart, Truck,
  Package, Pill, Stethoscope, Building: Building2, Briefcase, Award, 'Thumbs up': ThumbsUp, 'Thumbs down': ThumbsDown, Smile, Lock,
  Shield, Settings, Globe, Cloud, Sun, Zap, Bell, Book: BookOpen, Rocket, Gift, Camera, Music, Leaf, Coffee, Car, Plane,
};

/** Shapes: SVG path for a w × h box (lines are drawn corner to corner). */
const star = (w, h, n = 5, inner = 0.45) => {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n;
    const r = i % 2 ? inner : 1;
    pts.push(`${w / 2 + (w / 2) * r * Math.cos(a)},${h / 2 + (h / 2) * r * Math.sin(a)}`);
  }
  return `M ${pts.join(' L ')} Z`;
};
const poly = (w, h, n) => `M ${Array.from({ length: n }, (_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return `${w / 2 + (w / 2) * Math.cos(a)},${h / 2 + (h / 2) * Math.sin(a)}`; }).join(' L ')} Z`;
export const SHAPES = [
  { id: 'line', label: 'Line', group: 'Lines', d: (w, h) => `M 0 0 L ${w} ${h}`, line: true },
  { id: 'arrowLine', label: 'Arrow', group: 'Lines', d: (w, h) => `M 0 0 L ${w} ${h}`, line: true, arrow: true },
  // Made by Draw → Ink to Shape for lines drawn bottom-left to top-right; not offered in the Shapes gallery.
  { id: 'lineUp', label: 'Line', group: 'Lines', d: (w, h) => `M 0 ${h} L ${w} 0`, line: true, hidden: true },
  { id: 'rect', label: 'Rectangle', group: 'Rectangles', d: (w, h) => `M 0 0 H ${w} V ${h} H 0 Z` },
  { id: 'round', label: 'Rounded Rectangle', group: 'Rectangles', d: (w, h) => { const r = Math.min(w, h) * 0.18; return `M ${r} 0 H ${w - r} Q ${w} 0 ${w} ${r} V ${h - r} Q ${w} ${h} ${w - r} ${h} H ${r} Q 0 ${h} 0 ${h - r} V ${r} Q 0 0 ${r} 0 Z`; } },
  { id: 'ellipse', label: 'Oval', group: 'Basic Shapes', d: (w, h) => `M 0 ${h / 2} A ${w / 2} ${h / 2} 0 1 0 ${w} ${h / 2} A ${w / 2} ${h / 2} 0 1 0 0 ${h / 2} Z` },
  { id: 'triangle', label: 'Triangle', group: 'Basic Shapes', d: (w, h) => `M ${w / 2} 0 L ${w} ${h} L 0 ${h} Z` },
  { id: 'rtriangle', label: 'Right Triangle', group: 'Basic Shapes', d: (w, h) => `M 0 0 L ${w} ${h} L 0 ${h} Z` },
  { id: 'diamond', label: 'Diamond', group: 'Basic Shapes', d: (w, h) => `M ${w / 2} 0 L ${w} ${h / 2} L ${w / 2} ${h} L 0 ${h / 2} Z` },
  { id: 'pentagon', label: 'Pentagon', group: 'Basic Shapes', d: (w, h) => poly(w, h, 5) },
  { id: 'hexagon', label: 'Hexagon', group: 'Basic Shapes', d: (w, h) => `M ${w * 0.25} 0 H ${w * 0.75} L ${w} ${h / 2} L ${w * 0.75} ${h} H ${w * 0.25} L 0 ${h / 2} Z` },
  { id: 'plus', label: 'Cross', group: 'Basic Shapes', d: (w, h) => { const a = w / 3; const b = h / 3; return `M ${a} 0 H ${2 * a} V ${b} H ${w} V ${2 * b} H ${2 * a} V ${h} H ${a} V ${2 * b} H 0 V ${b} H ${a} Z`; } },
  { id: 'rarrow', label: 'Right Arrow', group: 'Block Arrows', d: (w, h) => `M 0 ${h * 0.25} H ${w * 0.6} V 0 L ${w} ${h / 2} L ${w * 0.6} ${h} V ${h * 0.75} H 0 Z` },
  { id: 'larrow', label: 'Left Arrow', group: 'Block Arrows', d: (w, h) => `M ${w} ${h * 0.25} H ${w * 0.4} V 0 L 0 ${h / 2} L ${w * 0.4} ${h} V ${h * 0.75} H ${w} Z` },
  { id: 'uarrow', label: 'Up Arrow', group: 'Block Arrows', d: (w, h) => `M ${w * 0.25} ${h} V ${h * 0.4} H 0 L ${w / 2} 0 L ${w} ${h * 0.4} H ${w * 0.75} V ${h} Z` },
  { id: 'darrow', label: 'Down Arrow', group: 'Block Arrows', d: (w, h) => `M ${w * 0.25} 0 V ${h * 0.6} H 0 L ${w / 2} ${h} L ${w} ${h * 0.6} H ${w * 0.75} V 0 Z` },
  { id: 'chevron', label: 'Chevron', group: 'Block Arrows', d: (w, h) => `M 0 0 H ${w * 0.7} L ${w} ${h / 2} L ${w * 0.7} ${h} H 0 L ${w * 0.3} ${h / 2} Z` },
  { id: 'star5', label: '5-Point Star', group: 'Stars and Banners', d: (w, h) => star(w, h, 5) },
  { id: 'star8', label: '8-Point Star', group: 'Stars and Banners', d: (w, h) => star(w, h, 8, 0.7) },
  { id: 'callout', label: 'Speech Bubble', group: 'Callouts', d: (w, h) => { const b = h * 0.78; return `M 0 0 H ${w} V ${b} H ${w * 0.4} L ${w * 0.2} ${h} L ${w * 0.25} ${b} H 0 Z`; } },
];
export const shapeById = (id) => SHAPES.find((x) => x.id === id) || SHAPES[2];

/** Insert → Symbols. */
export const SYMBOLS = [
  '©', '®', '™', '°', '±', '×', '÷', '≠', '≈', '≤', '≥', '∞', '√', '∑', '∏', '∫', 'π', 'µ', 'Ω', 'α', 'β', 'γ', 'δ', 'Δ', 'θ', 'λ', 'σ', 'φ',
  '€', '£', '¥', '¢', '₱', '₹', '₩', '§', '¶', '†', '‡', '•', '…', '‰', '¼', '½', '¾', '¹', '²', '³',
  '←', '→', '↑', '↓', '↔', '⇒', '⇔', '▲', '▼', '◄', '►', '■', '□', '●', '○', '◆', '◇', '★', '☆', '✓', '✔', '✗', '✘', '☐', '☑', '☒',
  '♥', '♦', '♣', '♠', '☺', '☹', '☀', '☁', '☂', '☎', '✉', '✈', '⚑', '⌂', '♪', '♫', '«', '»', '“', '”', '‘', '’', '–', '—',
];

export const OBJ_COLORS = ['#156082', '#E97132', '#196B24', '#0F9ED5', '#A02B93', '#4EA72E', '#C00000', '#FFC000', '#404040', '#FFFFFF'];
const MAX_IMG = 1280;

/** Read an image file as a data URL, scaled down to at most 1280 px and re-encoded, so workbooks stay small. */
export function readImageFile(file) {
  return new Promise((resolve, reject) => {
    if (!file || !/^image\//.test(file.type)) { reject(new Error(t('That file isn’t a picture.'))); return; }
    if (file.size > 20 * 1024 * 1024) { reject(new Error(t('Pictures can be up to 20 MB.'))); return; }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, MAX_IMG / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const w = Math.max(1, Math.round((img.naturalWidth || 300) * k));
      const h = Math.max(1, Math.round((img.naturalHeight || 200) * k));
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      const keepAlpha = /png|gif|svg|webp/.test(file.type);
      resolve({ src: cv.toDataURL(keepAlpha ? 'image/png' : 'image/jpeg', 0.85), w, h });
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(t('This picture couldn’t be opened.'))); };
    img.src = url;
  });
}

/** Page Layout → Rotate: rotation and flips as a CSS transform. */
const transformOf = (o) => (o.rot || o.flipH || o.flipV ? [o.rot && `rotate(${o.rot}deg)`, o.flipH && 'scaleX(-1)', o.flipV && 'scaleY(-1)'].filter(Boolean).join(' ') : undefined);

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/**
 * One object, drawn at (left, top). Interaction is the editor's: onDown(e, 'move' | handle) starts a move or resize,
 * onDouble(e) starts editing a text-bearing object. While `editing`, its text is a textarea (onText / onTextDone).
 */
export function SheetObject({ obj, left, top, data, colors, selected, handles = true, readOnly, editing, onDown, onDouble, onContext, onText, onTextDone }) {
  const { w, h } = obj;
  const text = obj.text ?? '';
  const textStyle = {
    color: obj.color || (obj.type === 'shape' ? '#fff' : obj.type === 'wordart' ? '#156082' : '#000'), fontSize: obj.size ? `${obj.size}pt` : undefined,
    fontWeight: obj.b ? 700 : undefined, fontStyle: obj.i ? 'italic' : undefined,
    justifyContent: obj.type === 'text' ? 'flex-start' : 'center', textAlign: obj.align || (obj.type === 'text' ? 'left' : 'center'),
  };
  let body;
  if (obj.type === 'chart') body = <ChartSvg chart={obj} data={data} w={w} h={h} colors={colors} />;
  else if (obj.type === 'image') body = <img src={obj.src} alt={obj.alt || ''} draggable={false} className="sx-obj-img" />;
  else if (obj.type === 'icon') {
    const I = ICONS[obj.icon] || Star;
    body = <I size={Math.min(w, h)} color={obj.fill || '#156082'} strokeWidth={1.6} />;
  } else if (obj.type === 'shape') {
    const sh = shapeById(obj.shape);
    const sw = obj.strokeW ?? (sh.line ? 2.5 : 1.25);
    body = (
      <svg width={w} height={h} viewBox={`${-sw} ${-sw} ${w + sw * 2} ${h + sw * 2}`} overflow="visible" aria-hidden="true">
        {sh.arrow && <defs><marker id={`ah-${obj.id}`} markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 Z" fill={obj.stroke || obj.fill || '#156082'} /></marker></defs>}
        <path d={sh.d(w, h)} fill={sh.line ? 'none' : (obj.fill ?? '#156082')} stroke={obj.stroke || (sh.line ? obj.fill || '#156082' : '#0E4A66')} strokeWidth={sw}
          markerEnd={sh.arrow ? `url(#ah-${obj.id})` : undefined} />
      </svg>
    );
  } else {
    body = null; // text box / WordArt: just the text layer below
  }
  const hasText = obj.type === 'text' || obj.type === 'wordart' || (obj.type === 'shape' && !shapeById(obj.shape).line);
  const boxStyle = obj.type === 'text' ? { background: obj.fill || '#fff', border: `1px solid ${obj.stroke || '#bfbfbf'}` } : undefined;
  return (
    <div className={`sx-obj sx-obj-${obj.type} ${selected ? 'on' : ''} ${readOnly ? 'ro' : ''}`} style={{ left, top, width: w, height: h, ...boxStyle, transform: transformOf(obj) }} data-obj={obj.id}
      onMouseDown={(e) => onDown?.(e, 'move')} onDoubleClick={onDouble} onContextMenu={onContext}
      role="img" aria-label={obj.type === 'chart' ? t('Chart: {title}', { title: obj.title || t('untitled') }) : obj.type === 'image' ? obj.alt || t('Picture') : obj.type === 'icon' ? t('{name} icon', { name: t(obj.icon) }) : text || obj.type}>
      {body}
      {hasText && (editing ? (
        <textarea className="sx-obj-edit" style={textStyle} value={text} autoFocus aria-label={t('Text')}
          onChange={(e) => onText(e.target.value)} onBlur={onTextDone} onMouseDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); onTextDone(); } }} />
      ) : text ? <div className={`sx-obj-label ${obj.type === 'wordart' ? 'wordart' : ''}`} style={textStyle}>{text}</div> : null)}
      {selected && handles && !readOnly && !editing && HANDLES.map((hd) => (
        <span key={hd} className={`sx-handle ${hd}`} onMouseDown={(e) => { e.stopPropagation(); onDown?.(e, hd); }} />
      ))}
    </div>
  );
}

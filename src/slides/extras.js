// Presentation features beyond the slide itself: theme variants, backgrounds, header & footer, sections, ink,
// links, media, slide show settings, custom shows, comments and the Review tab's checks. Pure logic (no DOM).
//
// deck.variant (0–3), deck.hf = { date, dateText, number, footer, skipTitle }, deck.sections = [{ id, name, first }],
// deck.show = { loop, anims, timings, pen }, deck.customShows = [{ id, name, slides: [slideId] }]
// slide.bg = '#hex' | { type: 'gradient', c1, c2, angle } | { type: 'image', src } ; slide.hideGraphics
// slide.transition.after = seconds (advance automatically) ; slide.transition.click = false (no advance on click)
// slide.comments = [{ id, author, at, text, shapeId?, replies: [{ author, at, text }], resolved }]
// Shape kinds added: 'ink' { stroke: { pts: [[x, y]…] in the box at vw × vh, color, w, pen } }, 'media' { media, src, title }
// Any shape may carry link: { url } | { slide: slideId }.

import { isMediaRef, mediaUrl } from './media';

let seq = 0;
export const xid = (p) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

/* ---------------- Theme variants (Design → Variants) ---------------- */

const DARK = new Set(['ion', 'midnight']);
/** Four variants per theme: the theme itself, two other accent pairs, and a dark (or, for dark themes, light) one. */
export function variantsOf(themeKey, theme) {
  const flip = DARK.has(themeKey)
    ? { bg: '#FFFFFF', title: '#111827', text: '#374151' }
    : { bg: '#1F2328', title: '#FFFFFF', text: '#E6E6E6' };
  return [
    {},
    { accent: theme.accent2, accent2: theme.accent },
    { accent: '#196B24', accent2: '#0F9ED5' },
    { ...flip, accent: theme.accent, accent2: theme.accent2 },
  ];
}
export const applyVariant = (themeKey, theme, v) => ({ ...theme, ...(variantsOf(themeKey, theme)[v] || {}) });

/* ---------------- Backgrounds ---------------- */

const HEX = /^#[0-9a-f]{6}$/i;
export function validBg(bg) {
  if (typeof bg === 'string') return HEX.test(bg) ? bg : null;
  if (bg?.type === 'gradient' && HEX.test(bg.c1) && HEX.test(bg.c2)) return { type: 'gradient', c1: bg.c1, c2: bg.c2, angle: ((Number(bg.angle) || 0) % 360 + 360) % 360 };
  if (bg?.type === 'image' && (/^data:image\/(png|jpe?g|gif|webp);base64,/i.test(bg.src || '') || isMediaRef(bg.src))) return { type: 'image', src: bg.src };
  return null;
}
/** CSS for a slide background (theme background when none). */
export function bgCss(bg, theme) {
  const b = validBg(bg);
  if (!b) return { background: theme.bg };
  if (typeof b === 'string') return { background: b };
  if (b.type === 'gradient') return { background: `linear-gradient(${b.angle}deg, ${b.c1}, ${b.c2})` };
  const url = mediaUrl(b.src);
  return { background: url ? `${theme.bg} url("${url}") center / cover no-repeat` : theme.bg };
}
/** OOXML angle (0 = left to right, clockwise, 60000ths of a degree) for a CSS gradient angle (0 = to top). */
export const ooxmlAngle = (css) => (((css - 90) % 360) + 360) % 360 * 60000;

/* ---------------- Header & Footer ---------------- */

export const DEFAULT_HF = { date: false, dateText: '', number: false, footer: '', skipTitle: true };
export function validHf(hf) {
  const o = hf && typeof hf === 'object' ? hf : {};
  return { date: !!o.date, dateText: String(o.dateText || '').slice(0, 120), number: !!o.number, footer: String(o.footer || '').slice(0, 300), skipTitle: o.skipTitle !== false };
}
/**
 * Text shapes for the date, footer and slide number on slide `index` (0-based), at the bottom of the slide.
 * `today` is the date text to use when the date updates automatically.
 */
export function hfShapes(deck, slide, index, size, today = '') {
  const hf = validHf(slide.hf || deck.hf); // a slide's own settings (Header & Footer → Apply) win
  if (hf.skipTitle && slide.layout === 'title') return [];
  const y = size.h - 52; const h = 34;
  // an opened file's layout has its own date, footer and number boxes (and text styles); else the bottom of the slide
  const own = (deck.pkg && slide.srcLayout && deck.layers?.[slide.srcLayout]?.hf) || {};
  const base = (id, type, x, w, align, html) => {
    const b = own[type];
    return { id, kind: 'text', hfType: type, ...(b?.idx ? { hfIdx: b.idx } : {}), x: b ? b.x : x, y: b ? b.y : y, w: b ? b.w : w, h: b ? b.h : h, rot: 0, html,
      text: { size: 12, align, valign: 'middle', muted: true, ...(b?.text || {}) }, hf: true };
  };
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const out = [];
  // the date (when it updates) and the number are fields: they stay live in PowerPoint too
  if (hf.date) out.push(base('hf-date', 'dt', 60, 280, 'left', hf.dateText ? `<p>${esc(hf.dateText)}</p>` : `<p><span class="pp-fld-dt">${esc(today)}</span></p>`));
  if (hf.footer) out.push(base('hf-foot', 'ftr', size.w / 2 - 300, 600, 'center', `<p>${esc(hf.footer)}</p>`));
  if (hf.number) out.push(base('hf-num', 'sldNum', size.w - 340, 280, 'right', `<p><span class="pp-fld-sn">${index + 1}</span></p>`));
  return out;
}

/** Slide number and date fields in a shape's text, showing slide `n`'s number and `date`. */
export function liveFields(html, n, date) {
  const h = String(html || '');
  if (!h.includes('pp-fld-')) return h;
  const esc = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return h.replace(/(<span class="pp-fld-sn"[^>]*>)[\s\S]*?(<\/span>)/g, (m, a, b) => `${a}${esc(n)}${b}`)
    .replace(/(<span class="pp-fld-dt"[^>]*>)[\s\S]*?(<\/span>)/g, (m, a, b) => `${a}${esc(date)}${b}`);
}

/* ---------------- Sections ---------------- */

/** Sections in slide order, each with the indexes of its slides; slides before the first section are "Default Section". */
export function sectionRanges(deck) {
  const ids = deck.slides.map((s) => s.id);
  const list = (deck.sections || []).filter((s) => ids.includes(s.first)).sort((a, b) => ids.indexOf(a.first) - ids.indexOf(b.first));
  if (!list.length) return [];
  const out = [];
  if (ids.indexOf(list[0].first) > 0) out.push({ id: '_default', name: 'Default Section', start: 0 });
  list.forEach((s) => out.push({ ...s, start: ids.indexOf(s.first) }));
  return out.map((s, i) => ({ ...s, end: (out[i + 1]?.start ?? ids.length) - 1 }));
}
export function validSections(list, slides) {
  const ids = new Set(slides.map((s) => s.id));
  const seen = new Set();
  return (Array.isArray(list) ? list : []).filter((s) => s && ids.has(s.first) && !seen.has(s.first) && seen.add(s.first))
    .map((s) => ({ id: s.id || xid('sec'), name: String(s.name || 'Untitled Section').slice(0, 80), first: s.first, ...(s.collapsed ? { collapsed: true } : {}) }));
}

/* ---------------- Ink (Draw tab) ---------------- */

/** Points → a smooth SVG path (quadratic curves through the midpoints). */
export function inkPath(pts) {
  if (!pts.length) return '';
  if (pts.length < 3) return `M${pts[0][0]} ${pts[0][1]}${pts.slice(1).map(([x, y]) => ` L${x} ${y}`).join('')}${pts.length === 1 ? ` L${pts[0][0] + 0.1} ${pts[0][1]}` : ''}`;
  let d = `M${pts[0][0]} ${pts[0][1]}`;
  for (let i = 1; i < pts.length - 1; i += 1) {
    const [x, y] = pts[i]; const [nx, ny] = pts[i + 1];
    d += ` Q${x} ${y} ${Math.round(((x + nx) / 2) * 10) / 10} ${Math.round(((y + ny) / 2) * 10) / 10}`;
  }
  const [lx, ly] = pts[pts.length - 1];
  return `${d} L${lx} ${ly}`;
}
/** Drop points closer than `min` px to the previous one (keeps the stroke light). */
export function thinPoints(pts, min = 1.5) {
  const out = [];
  for (const p of pts) { const q = out[out.length - 1]; if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) >= min) out.push([Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]); }
  return out;
}
/** A slide-space stroke as an ink shape (its box padded by half the pen width). */
export function inkShape(id, ptsSlide, pen) {
  const pad = Math.max(2, pen.w / 2 + 1);
  const xs = ptsSlide.map((p) => p[0]); const ys = ptsSlide.map((p) => p[1]);
  const x = Math.min(...xs) - pad; const y = Math.min(...ys) - pad;
  const w = Math.max(...xs) - x + pad; const h = Math.max(...ys) - y + pad;
  const pts = ptsSlide.map(([px, py]) => [Math.round((px - x) * 10) / 10, Math.round((py - y) * 10) / 10]);
  return { id, kind: 'ink', x: Math.round(x), y: Math.round(y), w: Math.max(4, Math.round(w)), h: Math.max(4, Math.round(h)), rot: 0, vw: Math.max(4, Math.round(w)), vh: Math.max(4, Math.round(h)), stroke: { pts, color: pen.color, w: pen.w, pen: pen.kind } };
}
/** Is slide point (x, y) within r px of an ink shape's stroke? (eraser) */
export function inkHit(s, x, y, r) {
  if (s.kind !== 'ink') return false;
  const kx = s.w / (s.vw || s.w); const ky = s.h / (s.vh || s.h);
  const reach = r + (s.stroke.w || 2) / 2;
  return s.stroke.pts.some(([px, py]) => Math.hypot(s.x + px * kx - x, s.y + py * ky - y) <= reach);
}

/* ---------------- Links and media ---------------- */

export function validUrl(u) {
  const s = String(u || '').trim();
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : /^[\w.-]+@[\w.-]+\.\w+$/.test(s) ? `mailto:${s}` : `https://${s}`;
  return /^(https?:|mailto:)/i.test(withScheme) ? withScheme : null;
}
/**
 * A video page or player address → the embeddable player address, for known video sites only
 * (YouTube, Vimeo, Dailymotion, Loom, Microsoft Stream). Anything else — other sites, http, javascript:, data: — is null,
 * because the player runs scripts in a frame on the slide.
 */
export function embedUrl(u) {
  const url = validUrl(u);
  if (!url || !/^https:/i.test(url)) return null;
  let p;
  try { p = new URL(url); } catch { return null; }
  if (p.username || p.password || (p.port && p.port !== '443')) return null;
  const host = p.hostname.toLowerCase().replace(/^(www|m)\./, '');
  const path = p.pathname;
  const id = (re, s = path) => re.exec(s)?.[1] || null;
  if (host === 'youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be') {
    const v = host === 'youtu.be' ? id(/^\/([\w-]{6,20})\/?$/)
      : id(/^\/(?:embed|shorts|live|v)\/([\w-]{6,20})\/?$/) || (path === '/watch' ? id(/^([\w-]{6,20})$/, p.searchParams.get('v') || '') : null);
    return v ? `https://www.${host === 'youtube-nocookie.com' ? 'youtube-nocookie' : 'youtube'}.com/embed/${v}` : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const v = id(/^\/(?:video\/|channels\/[\w-]+\/|groups\/[\w-]+\/videos\/)?(\d{3,15})\/?$/);
    return v ? `https://player.vimeo.com/video/${v}` : null;
  }
  if (host === 'dailymotion.com' || host === 'dai.ly') {
    const v = host === 'dai.ly' ? id(/^\/([a-z0-9]{4,20})\/?$/i) : id(/^\/(?:embed\/)?video\/([a-z0-9]{4,20})/i);
    return v ? `https://www.dailymotion.com/embed/video/${v}` : null;
  }
  if (host === 'loom.com') {
    const v = id(/^\/(?:share|embed)\/([a-f0-9]{16,64})\/?$/i);
    return v ? `https://www.loom.com/embed/${v}` : null;
  }
  if (host === 'web.microsoftstream.com') {
    const v = id(/^\/(?:video|embed\/video)\/([a-f0-9-]{20,64})\/?$/i);
    return v ? `https://web.microsoftstream.com/embed/video/${v}` : null;
  }
  return null;
}
/** A picture / media source a stored deck may use: stored media, an embedded data: picture/sound/video, or an https address. */
export function safeMediaSrc(src, { web = false } = {}) {
  if (typeof src !== 'string' || !src) return null;
  if (isMediaRef(src)) return src;
  if (/^data:(image|audio|video)\/[\w.+-]+(;[\w=.+-]+)*;base64,/i.test(src)) return src;
  if (/^blob:/i.test(src)) return src;
  if (web && /^https:\/\/[^\s"'<>\\]+$/i.test(src)) return src;
  return null;
}
/** A shape link that is safe to keep: a web/mail address, another slide, or a show action. */
export function safeLink(l) {
  if (!l || typeof l !== 'object') return null;
  if (l.url != null) { const u = validUrl(l.url); return u ? { url: u } : null; }
  if (typeof l.slide === 'string' && /^[\w-]{1,80}$/.test(l.slide)) return { slide: l.slide };
  if (typeof l.action === 'string' && /^[\w-]{1,40}$/.test(l.action)) return { action: l.action };
  return null;
}
export const MAX_MEDIA = 8 * 1024 * 1024;
/**
 * The address an online video keeps: a known player's embed address (shown in the slide), or else any plain
 * https web address (shown as a link that opens it in a new tab: other sites can't be embedded safely).
 */
export function onlineVideoSrc(u) {
  const e = embedUrl(u);
  if (e) return e;
  const url = validUrl(u);
  if (!url || !/^https:\/\//i.test(url)) return null;
  try { const p = new URL(url); if (p.username || p.password) return null; } catch { return null; }
  return url;
}

/* ---------------- Slide show settings, timings, custom shows ---------------- */

export const DEFAULT_SHOW = { loop: false, anims: true, timings: true, pen: '#E00000', kiosk: false, narr: true, subs: false };
export function validShow(o) {
  const s = o && typeof o === 'object' ? o : {};
  return { loop: !!s.loop, anims: s.anims !== false, timings: s.timings !== false, pen: HEX.test(s.pen || '') ? s.pen : DEFAULT_SHOW.pen, kiosk: !!s.kiosk, narr: s.narr !== false, subs: !!s.subs };
}
export function validCustomShows(list, slides) {
  const ids = new Set(slides.map((s) => s.id));
  return (Array.isArray(list) ? list : []).map((c) => ({ id: c.id || xid('cs'), name: String(c.name || 'Custom Show').slice(0, 80), slides: (c.slides || []).filter((x) => ids.has(x)) }))
    .filter((c) => c.slides.length);
}
/**
 * The slide indexes a show plays: a custom show's slides, else every slide that isn't hidden. As in PowerPoint, a
 * hidden slide is played when the show starts on it (`start`, given only for "From Current Slide") or when the
 * presenter jumped to it (`extra`: slide indexes reached by a typed number, a link or a zoom).
 */
export function showOrder(deck, { custom, start = null, extra = [] } = {}) {
  if (custom) {
    const c = (deck.customShows || []).find((x) => x.id === custom);
    if (c) return c.slides.map((id) => deck.slides.findIndex((s) => s.id === id)).filter((i) => i >= 0);
  }
  const out = deck.slides.map((s, i) => i).filter((i) => !deck.slides[i].hidden || i === start || extra.includes(i));
  // every slide hidden: still show one rather than nothing
  return out.length || !deck.slides.length ? out : [Math.max(0, Math.min(deck.slides.length - 1, start ?? 0))];
}
/** "Rehearse Timings": mm:ss for a number of seconds. */
export const clock = (sec) => { const s = Math.max(0, Math.floor(sec)); const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const r = s % 60; return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(r).padStart(2, '0')}`; };

/* ---------------- Comments ---------------- */

export function validComments(list, shapes) {
  const ids = new Set((shapes || []).map((s) => s.id));
  return (Array.isArray(list) ? list : []).filter((c) => c && String(c.text || '').trim()).map((c) => ({
    id: c.id || xid('cm'), author: String(c.author || 'Unknown').slice(0, 80), at: Number(c.at) || 0, text: String(c.text).slice(0, 4000),
    ...(c.shapeId && ids.has(c.shapeId) ? { shapeId: c.shapeId } : {}),
    replies: (Array.isArray(c.replies) ? c.replies : []).filter((r) => r && String(r.text || '').trim()).map((r) => ({ author: String(r.author || 'Unknown').slice(0, 80), at: Number(r.at) || 0, text: String(r.text).slice(0, 4000) })),
    ...(c.resolved ? { resolved: true } : {}),
  }));
}

/* ---------------- Review checks ---------------- */

const lum = (hex) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const ch = (v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255);
};
export const contrastRatio = (a, b) => { const x = lum(a); const y = lum(b); if (x == null || y == null) return 21; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

/**
 * Review → Check Accessibility: errors (missing alt text, slides without a title), warnings (duplicate slide titles,
 * hard-to-read text colour) and tips (slides without notes when the rest have them). `textOf(shape)` gives plain text,
 * `colorOf(shape)` its text colour and `bgOf(slide)` its background colour.
 */
export function accessibilityIssues(deck, { textOf, colorOf, bgOf }) {
  const out = [];
  const titles = new Map();
  deck.slides.forEach((sl, i) => {
    const n = i + 1;
    for (const s of sl.shapes) {
      if ((s.kind === 'image' || s.kind === 'media') && !String(s.alt || '').trim()) out.push({ level: 'error', kind: 'Missing alternative text', slide: i, shapeId: s.id, text: `Slide ${n}: ${s.kind === 'media' ? 'Video or audio' : 'Picture'}`, fix: 'alt' });
      const t = textOf(s).trim();
      if (t && (s.kind === 'text' || s.kind === 'shape')) {
        const ratio = contrastRatio(colorOf(s), s.fill && s.fill !== 'none' && s.kind === 'shape' ? s.fill : bgOf(sl));
        if (ratio < 3) out.push({ level: 'warning', kind: 'Hard-to-read text contrast', slide: i, shapeId: s.id, text: `Slide ${n}: “${t.slice(0, 40)}”`, fix: 'color' });
      }
    }
    const title = sl.shapes.find((s) => s.ph === 'title');
    const tt = title ? textOf(title).trim() : '';
    if (!tt) out.push({ level: 'error', kind: 'Missing slide title', slide: i, shapeId: title?.id || null, text: `Slide ${n}`, fix: 'title' });
    else { const k = tt.toLowerCase(); titles.set(k, [...(titles.get(k) || []), i]); }
  });
  for (const [, list] of titles) if (list.length > 1) list.forEach((i) => out.push({ level: 'warning', kind: 'Duplicate slide title', slide: i, shapeId: deck.slides[i].shapes.find((s) => s.ph === 'title')?.id, text: `Slide ${i + 1}` }));
  const withNotes = deck.slides.filter((s) => String(s.notes || '').trim()).length;
  if (withNotes && withNotes < deck.slides.length) deck.slides.forEach((s, i) => { if (!String(s.notes || '').trim()) out.push({ level: 'tip', kind: 'Slide without speaker notes', slide: i, text: `Slide ${i + 1}` }); });
  const rank = { error: 0, warning: 1, tip: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || a.slide - b.slide);
}

/* ---------------- Outline view ---------------- */

/** One outline entry per slide: its title and its body lines (with their list level). */
export function outlineOf(deck, textOf) {
  return deck.slides.map((sl) => {
    const title = sl.shapes.find((s) => s.ph === 'title');
    const body = sl.shapes.filter((s) => s.ph === 'body' || s.ph === 'subtitle');
    return { id: sl.id, title: title ? textOf(title).replace(/\n+/g, ' ').trim() : '', titleId: title?.id || null, bodyIds: body.map((s) => s.id), body: body.map((s) => textOf(s)).join('\n').replace(/\n{2,}/g, '\n').trim() };
  });
}

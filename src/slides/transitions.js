// Slide transitions: the gallery, Effect Options (direction), sounds, Morph, and how they map to .pptx.

/** [key, name, directions?] — directions are where the new slide comes from (or the variant). */
export const TRANSITION_LIST = [
  ['none', 'None'],
  ['morph', 'Morph'],
  ['fade', 'Fade'],
  ['push', 'Push', ['bottom', 'left', 'right', 'top']],
  ['wipe', 'Wipe', ['left', 'right', 'top', 'bottom']],
  ['split', 'Split', ['vout', 'vin', 'hout', 'hin']],
  ['reveal', 'Reveal'],
  ['cover', 'Cover', ['right', 'left', 'bottom', 'top']],
  ['uncover', 'Uncover', ['left', 'right', 'top', 'bottom']],
  ['shape', 'Shape'],
  ['blinds', 'Blinds', ['horz', 'vert']],
  ['zoom', 'Zoom'],
  ['flip', 'Flip', ['right', 'left']],
  ['gallery', 'Gallery', ['right', 'left']],
  ['cube', 'Cube', ['right', 'left']],
];
export const TRANSITIONS = TRANSITION_LIST.map(([k, l]) => [k, l]);
export const DIR_LABEL = {
  bottom: 'From Bottom', top: 'From Top', left: 'From Left', right: 'From Right',
  vout: 'Vertical Out', vin: 'Vertical In', hout: 'Horizontal Out', hin: 'Horizontal In', horz: 'Horizontal', vert: 'Vertical',
};
export const dirsOf = (type) => TRANSITION_LIST.find(([k]) => k === type)?.[2] || null;
export const SOUNDS = { none: '[No Sound]', chime: 'Chime', click: 'Click', whoosh: 'Whoosh', drumroll: 'Drum Roll' };

/** CSS variables a transition layer needs (the offset the new slide comes from). */
export function transitionVars(t) {
  const d = t?.dir || dirsOf(t?.type)?.[0];
  const off = { bottom: ['0%', '100%'], top: ['0%', '-100%'], left: ['-100%', '0%'], right: ['100%', '0%'] }[d] || ['0%', '100%'];
  const clip = { left: 'inset(0 100% 0 0)', right: 'inset(0 0 0 100%)', top: 'inset(0 0 100% 0)', bottom: 'inset(100% 0 0 0)', vout: 'inset(0 50% 0 50%)', hout: 'inset(50% 0 50% 0)', vin: 'inset(0 0 0 0)', hin: 'inset(0 0 0 0)' }[d] || 'inset(0 100% 0 0)';
  return { '--tdx': off[0], '--tdy': off[1], '--tclip': clip, '--tsgn': d === 'left' || d === 'top' ? -1 : 1 };
}

/** Play a transition sound (Web Audio; no files needed). */
export function playSound(name) {
  if (!name || name === 'none' || typeof window === 'undefined') return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  try {
    const ac = new AC();
    const t0 = ac.currentTime;
    const tone = (f, at, len, type = 'sine', vol = 0.18) => {
      const o = ac.createOscillator(); const g = ac.createGain();
      o.type = type; o.frequency.setValueAtTime(f, t0 + at);
      g.gain.setValueAtTime(vol, t0 + at); g.gain.exponentialRampToValueAtTime(0.001, t0 + at + len);
      o.connect(g).connect(ac.destination); o.start(t0 + at); o.stop(t0 + at + len + 0.02);
    };
    if (name === 'chime') { tone(880, 0, 0.6); tone(1320, 0.12, 0.7); }
    else if (name === 'click') tone(1800, 0, 0.05, 'square', 0.12);
    else if (name === 'drumroll') for (let i = 0; i < 16; i += 1) tone(110 + (i % 2) * 20, i * 0.05, 0.05, 'triangle', 0.15);
    else if (name === 'whoosh') {
      const len = 0.5; const buf = ac.createBuffer(1, ac.sampleRate * len, ac.sampleRate); const ch = buf.getChannelData(0);
      for (let i = 0; i < ch.length; i += 1) ch[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / ch.length) * 0.4;
      const src = ac.createBufferSource(); const f = ac.createBiquadFilter(); f.type = 'bandpass'; f.frequency.setValueAtTime(400, t0); f.frequency.linearRampToValueAtTime(2400, t0 + len);
      src.buffer = buf; src.connect(f).connect(ac.destination); src.start();
    }
    setTimeout(() => ac.close?.(), 1500);
  } catch { /* audio not allowed */ }
}

/* ---------------- Morph ---------------- */

const textOf = (s) => String(s.html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
/**
 * Morph: which shape on the previous slide each shape on this slide continues from. Shapes match by name (as in
 * PowerPoint's "!!name"), then by the same text, the same picture, or the same kind of shape. Returns
 * [{ from, to }] plus the shapes that only exist on one side.
 */
export function morphPairs(prev, cur) {
  const left = [...(prev?.shapes || [])].filter((s) => !s.hidden);
  const pairs = [];
  const take = (pred) => cur.shapes.forEach((to) => {
    if (to.hidden || pairs.some((p) => p.to === to)) return;
    const i = left.findIndex((from) => pred(from, to));
    if (i >= 0) { pairs.push({ from: left[i], to }); left.splice(i, 1); }
  });
  take((a, b) => a.id === b.id);
  take((a, b) => !!a.name && a.name === b.name);
  take((a, b) => a.kind === b.kind && (a.kind === 'text' || a.kind === 'shape') && textOf(a) && textOf(a) === textOf(b));
  take((a, b) => a.kind === 'image' && b.kind === 'image' && a.src === b.src);
  take((a, b) => a.ph && a.ph === b.ph);
  take((a, b) => a.kind === 'shape' && b.kind === 'shape' && a.geom === b.geom && !textOf(a) && !textOf(b));
  return { pairs, added: cur.shapes.filter((s) => !s.hidden && !pairs.some((p) => p.to === s)), removed: left };
}
/** CSS that moves each matched shape from where it was to where it is now; new shapes fade in. */
export function morphCss(m, dur, scope) {
  const r = (v) => Math.round(v * 100) / 100;
  const rules = m.pairs.map(({ from: a, to: b }, i) => {
    const dx = (a.x + a.w / 2) - (b.x + b.w / 2); const dy = (a.y + a.h / 2) - (b.y + b.h / 2);
    const sx = b.w ? a.w / b.w : 1; const sy = b.h ? a.h / b.h : 1;
    const rot = (a.rot || 0) - (b.rot || 0);
    const name = `ppm-${i}`;
    return `@keyframes ${name}{from{translate:${r(dx)}px ${r(dy)}px;scale:${r(sx)} ${r(sy)};rotate:${r(rot)}deg;opacity:${a.alpha ?? 1}}to{translate:0 0;scale:1 1;rotate:0deg}}${scope} [data-id="${b.id}"]{animation:${name} ${dur}s cubic-bezier(0.4,0,0.2,1) both !important;}`;
  });
  const fades = m.added.map((s) => `${scope} [data-id="${s.id}"]{animation:pp-fade-in ${dur}s ease both !important;}`);
  return [...rules, ...fades].join('\n');
}

/* ---------------- .pptx ---------------- */

const PDIR = { bottom: 'u', top: 'd', left: 'r', right: 'l' };
const WDIR = { left: 'r', right: 'l', top: 'd', bottom: 'u' };
/** The <p:transition> child for a type (PowerPoint 2010+ ones fall back to the nearest classic effect). */
export function transitionChildXml(t) {
  const d = t.dir || dirsOf(t.type)?.[0];
  switch (t.type) {
    case 'fade': case 'morph': case 'flip': case 'gallery': case 'cube': return '<p:fade/>';
    case 'reveal': return '<p:fade thruBlk="1"/>';
    case 'push': return `<p:push dir="${PDIR[d] || 'u'}"/>`;
    case 'wipe': return `<p:wipe dir="${WDIR[d] || 'r'}"/>`;
    case 'cover': return `<p:cover dir="${PDIR[d] || 'l'}"/>`;
    case 'uncover': return `<p:pull dir="${WDIR[d] || 'l'}"/>`;
    case 'split': return `<p:split orient="${d?.startsWith('h') ? 'horz' : 'vert'}" dir="${d?.endsWith('in') ? 'in' : 'out'}"/>`;
    case 'shape': return '<p:circle/>';
    case 'blinds': return `<p:blinds dir="${d === 'vert' ? 'vert' : 'horz'}"/>`;
    case 'zoom': return '<p:zoom/>';
    default: return '<p:fade/>';
  }
}
/** A .pptx transition element (its first child) → { type, dir }. */
export function readTransition(el) {
  if (!el) return { type: 'none' };
  const n = el.localName; const a = (k) => el.getAttribute(k);
  const back = (map, v) => Object.entries(map).find(([, x]) => x === v)?.[0];
  if (n === 'fade') return { type: a('thruBlk') === '1' ? 'reveal' : 'fade' };
  if (n === 'push') return { type: 'push', dir: back(PDIR, a('dir') || 'u') };
  if (n === 'wipe') return { type: 'wipe', dir: back(WDIR, a('dir') || 'r') };
  if (n === 'cover') return { type: 'cover', dir: back(PDIR, a('dir') || 'l') };
  if (n === 'pull') return { type: 'uncover', dir: back(WDIR, a('dir') || 'l') };
  if (n === 'split') return { type: 'split', dir: `${a('orient') === 'horz' ? 'h' : 'v'}${a('dir') === 'in' ? 'in' : 'out'}` };
  if (n === 'circle') return { type: 'shape' };
  if (n === 'blinds') return { type: 'blinds', dir: a('dir') === 'vert' ? 'vert' : 'horz' };
  if (n === 'zoom') return { type: 'zoom' };
  return { type: 'fade' };
}

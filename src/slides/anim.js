// Slide animations (the Animations tab): the effect catalog, how effects are sequenced into clicks, the CSS that
// plays them (editor preview and slide show) and their .pptx timing XML (export and import).
//
// slide.anims = [Anim] in play order.
// Anim = { id, shapeId, cls: 'entr' | 'emph' | 'exit' | 'path', effect, dir?, seq?: 'one' | 'para', start: 'click' | 'with' | 'after',
//          dur (s), delay (s), pts? (custom motion path: [[dx, dy], …] in px) }

let n = 0;
export const animId = () => `an${Date.now().toString(36)}${(n++).toString(36)}`;

export const CLASSES = { entr: 'Entrance', emph: 'Emphasis', exit: 'Exit', path: 'Motion Paths' };
export const STARTS = { click: 'On Click', with: 'With Previous', after: 'After Previous' };

const DIR4 = [['bottom', 'From Bottom'], ['left', 'From Left'], ['right', 'From Right'], ['top', 'From Top']];
const SPLIT = [['vin', 'Vertical In'], ['vout', 'Vertical Out'], ['hin', 'Horizontal In'], ['hout', 'Horizontal Out']];
const UPDOWN = [['up', 'Float Up'], ['down', 'Float Down']];
const PATH4 = [['down', 'Down'], ['up', 'Up'], ['left', 'Left'], ['right', 'Right']];

/**
 * The effects. `dirs` are the Effect Options; `dur` the default duration (s); `id` PowerPoint's presetID (which
 * PowerPoint uses for the effect's name); `keep` emphasis effects whose end state stays (Grow/Shrink, Transparency…).
 */
export const EFFECTS = {
  entr: {
    appear: { name: 'Appear', dur: 0, id: 1 },
    fade: { name: 'Fade', dur: 0.5, id: 10 },
    fly: { name: 'Fly In', dur: 0.5, id: 2, dirs: DIR4 },
    float: { name: 'Float In', dur: 1, id: 42, dirs: UPDOWN },
    split: { name: 'Split', dur: 0.5, id: 16, dirs: SPLIT },
    wipe: { name: 'Wipe', dur: 0.5, id: 22, dirs: DIR4 },
    shape: { name: 'Shape', dur: 2, id: 6 },
    growTurn: { name: 'Grow & Turn', dur: 1, id: 31 },
    zoom: { name: 'Zoom', dur: 0.5, id: 53 },
    swivel: { name: 'Swivel', dur: 2, id: 45 },
    bounce: { name: 'Bounce', dur: 2, id: 26 },
  },
  emph: {
    pulse: { name: 'Pulse', dur: 0.5, id: 26 },
    teeter: { name: 'Teeter', dur: 1, id: 32 },
    spin: { name: 'Spin', dur: 2, id: 8 },
    growShrink: { name: 'Grow/Shrink', dur: 2, id: 6, keep: true },
    transparency: { name: 'Transparency', dur: 2, id: 9, keep: true },
    darken: { name: 'Darken', dur: 2, id: 25, keep: true },
    lighten: { name: 'Lighten', dur: 2, id: 30, keep: true },
    desaturate: { name: 'Desaturate', dur: 2, id: 27, keep: true },
  },
  exit: {
    appear: { name: 'Disappear', dur: 0, id: 1 },
    fade: { name: 'Fade', dur: 0.5, id: 10 },
    fly: { name: 'Fly Out', dur: 0.5, id: 2, dirs: DIR4 },
    float: { name: 'Float Out', dur: 1, id: 42, dirs: [['down', 'Float Down'], ['up', 'Float Up']] },
    split: { name: 'Split', dur: 0.5, id: 16, dirs: SPLIT },
    wipe: { name: 'Wipe', dur: 0.5, id: 22, dirs: DIR4 },
    shape: { name: 'Shape', dur: 2, id: 6 },
    growTurn: { name: 'Shrink & Turn', dur: 1, id: 31 },
    zoom: { name: 'Zoom', dur: 0.5, id: 53 },
    swivel: { name: 'Swivel', dur: 2, id: 45 },
    bounce: { name: 'Bounce', dur: 2, id: 26 },
  },
  path: {
    lines: { name: 'Lines', dur: 2, id: 0, dirs: PATH4 },
    arcs: { name: 'Arcs', dur: 2, id: 0, dirs: PATH4 },
    turns: { name: 'Turns', dur: 2, id: 0, dirs: PATH4 },
    loop: { name: 'Shapes', dur: 2, id: 0 },
    custom: { name: 'Custom Path', dur: 2, id: 0, hidden: true },
  },
};
export const effectOf = (a) => EFFECTS[a?.cls]?.[a?.effect] || null;
export const effectName = (a) => effectOf(a)?.name || 'Custom';

/** A new animation with the effect's defaults. */
export function makeAnim(shapeId, cls, effect, extra = {}) {
  const e = EFFECTS[cls][effect];
  return { id: animId(), shapeId, cls, effect, ...(e.dirs ? { dir: e.dirs[0][0] } : {}), start: 'click', dur: e.dur, delay: 0, ...extra };
}

/** Keep only well-formed animations of shapes still on the slide. */
export function validAnims(list, shapes) {
  const ids = new Set((shapes || []).map((s) => s.id));
  return (Array.isArray(list) ? list : []).filter((a) => a && ids.has(a.shapeId) && EFFECTS[a.cls]?.[a.effect]).map(({ seq, ...a }) => ({
    ...a, id: a.id || animId(), start: STARTS[a.start] ? a.start : 'click',
    dur: Math.max(0, Math.min(60, Number(a.dur) || 0)), delay: Math.max(0, Math.min(60, Number(a.delay) || 0)),
    ...(seq === 'para' ? { seq: 'para' } : {}),
  }));
}

/* ---------------- Paragraphs (By Paragraph) ---------------- */

/** Number of paragraphs (each <p> and <li>) in a shape's text. */
export const paraCount = (html) => (String(html || '').match(/<(p|li)(?=[\s>])/gi) || []).length;
/** Tag each paragraph so its own animation can find it: <p data-pp-para="0">… */
export function markParas(html) {
  let k = 0;
  return String(html || '').replace(/<(p|li)(?=[\s>])/gi, (m, tag) => `<${tag} data-pp-para="${k++}"`);
}

/* ---------------- Sequence ---------------- */

/**
 * The slide's animations as play steps. Each "By Paragraph" animation becomes one item per paragraph. Items are
 * grouped by click: a group starts at each On Click item; items before the first click form an automatic group that
 * plays when the slide appears. Each item gets t0 (seconds after its group starts) and its click number (0 = auto).
 */
export function buildSequence(slide, { allAfter = false, only = null } = {}) {
  const shapes = new Map((slide?.shapes || []).map((s) => [s.id, s]));
  const items = [];
  for (const a of only || slide?.anims || []) {
    if (!only && a.trigger && shapes.has(a.trigger)) continue; // triggered animations play when their trigger is clicked
    const s = shapes.get(a.shapeId);
    if (!s || !effectOf(a)) continue;
    const paras = a.seq === 'para' ? paraCount(s.html) : 0;
    if (paras > 0) {
      for (let k = 0; k < paras; k += 1) items.push({ anim: a, shape: s, para: k, key: `${a.id}-${k}`, start: k === 0 ? a.start : a.start === 'with' ? 'with' : a.start });
    } else items.push({ anim: a, shape: s, para: null, key: a.id, start: a.start });
  }
  if (allAfter) items.forEach((it, i) => { if (it.start === 'click') it.start = i === 0 ? 'with' : 'after'; });
  const groups = [];
  let g = null;
  let prevStart = 0; let end = 0;
  items.forEach((it) => {
    if (!g || it.start === 'click') {
      g = { auto: it.start !== 'click', items: [] };
      groups.push(g);
      prevStart = 0; end = 0;
      it.t0 = it.anim.delay;
    } else if (it.start === 'with') it.t0 = prevStart + it.anim.delay;
    else it.t0 = end + it.anim.delay;
    prevStart = it.t0;
    end = Math.max(end, it.t0 + it.anim.dur);
    g.items.push(it);
  });
  let click = 0;
  groups.forEach((grp, i) => {
    if (!(i === 0 && grp.auto)) click += 1;
    grp.num = grp.auto && i === 0 ? 0 : click;
    grp.end = grp.items.reduce((m, it) => Math.max(m, it.t0 + it.anim.dur), 0);
    grp.items.forEach((it) => { it.num = grp.num; });
  });
  return groups;
}
/** Triggered animations: trigger shape id → its animations (they play when that object is clicked in the show). */
export function triggerMap(slide) {
  const ids = new Set((slide?.shapes || []).map((s) => s.id));
  const m = new Map();
  for (const a of slide?.anims || []) if (a.trigger && ids.has(a.trigger) && ids.has(a.shapeId)) m.set(a.trigger, [...(m.get(a.trigger) || []), a]);
  return m;
}
/** Seconds the whole sequence takes when played back to back (Preview). */
export const sequenceLength = (groups) => groups.reduce((t, g) => t + g.end, 0);
/** Number of clicks the slide's animations need. */
export const clickCount = (groups) => groups.filter((g, i) => !(i === 0 && g.auto)).length;

/* ---------------- Keyframes ---------------- */

const r1 = (v) => Math.round(v * 10) / 10;
const ease = { entr: 'cubic-bezier(0.2, 0.7, 0.3, 1)', exit: 'cubic-bezier(0.5, 0, 0.8, 0.4)', emph: 'ease-in-out', path: 'ease-in-out' };

/** Motion path offsets (px) at t in [0, 1]. */
export function pathPoint(a, shape, size, t) {
  const L = a.dir === 'left' || a.dir === 'right' ? size.w * 0.25 : size.h * 0.3;
  const sgn = a.dir === 'up' || a.dir === 'left' ? -1 : 1;
  const vert = a.dir === 'up' || a.dir === 'down' || !a.dir;
  if (a.effect === 'lines') return vert ? [0, sgn * L * t] : [sgn * L * t, 0];
  if (a.effect === 'arcs') { const s = Math.sin(Math.PI * t) * L * 0.5; return vert ? [s, sgn * L * t] : [sgn * L * t, -s]; }
  if (a.effect === 'turns') {
    // straight for half, then a quarter turn
    if (t < 0.5) return vert ? [0, sgn * L * t] : [sgn * L * t, 0];
    const u = (t - 0.5) * 2; const R = L * 0.5;
    const along = L * 0.5 + Math.sin(u * Math.PI / 2) * R; const side = (1 - Math.cos(u * Math.PI / 2)) * R;
    return vert ? [side, sgn * along] : [sgn * along, side];
  }
  if (a.effect === 'loop') { const R = Math.min(size.w, size.h) * 0.12; return [Math.sin(2 * Math.PI * t) * R, (1 - Math.cos(2 * Math.PI * t)) * R]; }
  if (a.effect === 'custom' && Array.isArray(a.pts) && a.pts.length > 1) {
    const segs = a.pts.length - 1; const f = Math.min(segs - 1e-9, t * segs); const i = Math.floor(f); const u = f - i;
    const [x0, y0] = a.pts[i]; const [x1, y1] = a.pts[i + 1];
    return [x0 + (x1 - x0) * u, y0 + (y1 - y0) * u];
  }
  return [0, 0];
}
/** Where a shape's motion paths leave it, after the first `upto` of `anims`. */
const pathEnd = (a, shape, size) => pathPoint(a, shape, size, 1);

/**
 * Keyframe stops for one item: [[percent, css], …]. `base` is the shape's offset from earlier motion paths, so a
 * later effect starts where the path left it.
 */
export function keyframes(a, shape, size, base = [0, 0]) {
  const tr = (dx, dy) => `translate: ${r1(base[0] + dx)}px ${r1(base[1] + dy)}px;`;
  const shadow = shape.shadow ? 'drop-shadow(3px 4px 5px rgba(0,0,0,0.38)) ' : '';
  const off = {
    bottom: [0, size.h - shape.y + 8], top: [0, -(shape.y + shape.h) - 8], left: [-(shape.x + shape.w) - 8, 0], right: [size.w - shape.x + 8, 0],
  };
  const clipFrom = {
    // what is still hidden at the start of a wipe "from" each side
    bottom: 'inset(100% 0 0 0)', top: 'inset(0 0 100% 0)', left: 'inset(0 100% 0 0)', right: 'inset(0 0 0 100%)',
    vin: 'inset(0 50% 0 50%)', hin: 'inset(50% 0 50% 0)', vout: 'inset(0 50% 0 50%)', hout: 'inset(50% 0 50% 0)',
  };
  const shown = `opacity: 1; visibility: visible; ${tr(0, 0)}`;
  const entrance = () => {
    switch (a.effect) {
      case 'appear': return [[0, 'visibility: hidden;'], [100, 'visibility: visible;']];
      case 'fade': return [[0, `opacity: 0; ${tr(0, 0)}`], [100, shown]];
      case 'fly': { const [dx, dy] = off[a.dir] || off.bottom; return [[0, `visibility: visible; ${tr(dx, dy)}`], [100, shown]]; }
      case 'float': return [[0, `opacity: 0; ${tr(0, a.dir === 'down' ? -40 : 40)}`], [100, shown]];
      case 'split': case 'wipe': return [[0, `clip-path: ${clipFrom[a.dir] || clipFrom.bottom}; ${tr(0, 0)}`], [100, `clip-path: inset(0 0 0 0); ${shown}`]];
      case 'shape': return [[0, `clip-path: circle(0% at 50% 50%); ${tr(0, 0)}`], [100, `clip-path: circle(75% at 50% 50%); ${shown}`]];
      case 'growTurn': return [[0, `opacity: 0; scale: 0.2; rotate: -90deg; ${tr(0, 0)}`], [100, `scale: 1; rotate: 0deg; ${shown}`]];
      case 'zoom': return [[0, `opacity: 0; scale: 0.3; ${tr(0, 0)}`], [100, `scale: 1; ${shown}`]];
      case 'swivel': return [[0, `opacity: 0; scale: 0 1; ${tr(0, 0)}`], [25, 'opacity: 1; scale: 1 1;'], [50, 'scale: 0.2 1;'], [75, 'scale: 1 1;'], [87, 'scale: 0.6 1;'], [100, `scale: 1 1; ${shown}`]];
      case 'bounce': {
        const d = -(shape.y + shape.h) - 8;
        return [[0, `visibility: visible; ${tr(0, d)}`], [45, tr(0, 0)], [62, tr(0, -shape.h * 0.25)], [78, tr(0, 0)], [90, tr(0, -shape.h * 0.08)], [100, shown]];
      }
      default: return [[0, 'opacity: 0;'], [100, 'opacity: 1;']];
    }
  };
  if (a.cls === 'entr') return entrance();
  if (a.cls === 'exit') {
    // An exit plays its entrance backwards and ends hidden.
    const frames = entrance().map(([p, css]) => [100 - p, css]).reverse();
    frames[frames.length - 1] = [100, `${frames[frames.length - 1][1]} visibility: hidden;`];
    if (a.effect === 'fly') { const [dx, dy] = off[a.dir] || off.bottom; frames[frames.length - 1] = [100, `${tr(dx, dy)} visibility: hidden;`]; }
    return frames;
  }
  if (a.cls === 'emph') {
    switch (a.effect) {
      case 'pulse': return [[0, 'scale: 1;'], [50, 'scale: 1.08;'], [100, 'scale: 1;']];
      case 'teeter': return [[0, 'rotate: 0deg;'], [20, 'rotate: -5deg;'], [40, 'rotate: 5deg;'], [60, 'rotate: -5deg;'], [80, 'rotate: 5deg;'], [100, 'rotate: 0deg;']];
      case 'spin': return [[0, 'rotate: 0deg;'], [100, 'rotate: 360deg;']];
      case 'growShrink': return [[0, 'scale: 1;'], [100, 'scale: 1.5;']];
      case 'transparency': return [[0, 'opacity: 1;'], [100, 'opacity: 0.5;']];
      case 'darken': return [[0, `filter: ${shadow}brightness(1);`], [100, `filter: ${shadow}brightness(0.6);`]];
      case 'lighten': return [[0, `filter: ${shadow}brightness(1);`], [100, `filter: ${shadow}brightness(1.45);`]];
      case 'desaturate': return [[0, `filter: ${shadow}grayscale(0);`], [100, `filter: ${shadow}grayscale(1);`]];
      default: return [[0, ''], [100, '']];
    }
  }
  // motion path: sampled points
  const frames = [];
  for (let k = 0; k <= 20; k += 1) { const [x, y] = pathPoint(a, shape, size, k / 20); frames.push([k * 5, tr(x, y)]); }
  return frames;
}

const cssName = (key) => `ppa-${String(key).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
// Shape ids come from stored files: anything but letters, digits, _ and - is written as a CSS escape, so an id can't end the selector or the <style>.
const cssId = (v) => String(v).replace(/[^\w-]/g, (c) => `\\${c.codePointAt(0).toString(16)} `);
const selOf = (scope, it) => `${scope} [data-id="${cssId(it.shape.id)}"]${it.para != null ? ` [data-pp-para="${Number(it.para) || 0}"]` : ''}`;

/**
 * CSS that shows the slide with groups [0, pos) revealed. The last revealed group plays (with `offset` seconds
 * added, e.g. to wait for the slide transition) unless `still`; earlier ones are at their end state; later ones are
 * at their start (entrances hidden). Scope it to the element holding the slide.
 */
export function sequenceCss(groups, { pos, still = false, offset = 0, size, scope = '.pp-anim-on' }) {
  const per = new Map(); // selector → animation list (in play order)
  const frames = [];
  const bases = new Map(); // shape id → offset from motion paths so far
  groups.forEach((g, gi) => {
    for (const it of g.items) {
      const a = it.anim;
      const name = cssName(it.key);
      const bkey = `${it.shape.id}:${it.para}`;
      const base = bases.get(bkey) || [0, 0];
      const stops = keyframes(a, it.shape, size, base);
      frames.push(`@keyframes ${name}{${stops.map(([p, css]) => `${p}%{${css}}`).join('')}}`);
      if (a.cls === 'path') { const e = pathEnd(a, it.shape, size); bases.set(bkey, [base[0] + e[0], base[1] + e[1]]); }
      const sel = selOf(scope, it);
      const list = per.get(sel) || [];
      const timing = a.effect === 'appear' ? 'step-end' : ease[a.cls];
      // Rewind when done playing: the object goes back to how it was before (an entrance hides again).
      if (gi < pos - 1 || (gi === pos - 1 && still)) { if (!a.rewind) list.push(`${name} 0.001s linear 0s 1 normal both`); else if (a.cls === 'entr') list.push(`${name} 1s linear 0s 1 normal both paused`); }
      else if (gi === pos - 1) list.push(`${name} ${Math.max(0.001, a.dur)}s ${timing} ${r1((it.t0 + offset) * 1000) / 1000}s ${Math.max(1, Math.min(10, a.repeat || 1))} normal ${a.rewind ? 'backwards' : 'both'}`);
      else if (a.cls === 'entr') list.push(`${name} 1s linear 0s 1 normal both paused`);
      per.set(sel, list);
    }
  });
  // !important: animations here also set what is shown or hidden, so they must survive the app's reduced-motion rule.
  const rules = [...per].filter(([, l]) => l.length).map(([sel, l]) => `${sel}{animation:${l.join(',')} !important;}`);
  return frames.join('\n') + (rules.length ? `\n${rules.join('\n')}` : '');
}

/* ---------------- .pptx timing ---------------- */

// presetSubtype: directions are bit flags (1 top, 2 right, 4 bottom, 8 left); Split adds 16 for "in" / 32 for "out"
// to 5 (vertical) or 10 (horizontal). Float In/Out are two presets: Ascend (42, Float Up) and Descend (47, Float Down).
const SUB = { top: 1, right: 2, bottom: 4, left: 8, vin: 21, hin: 26, vout: 37, hout: 42 };
const SUB_DIR = { 1: 'top', 2: 'right', 4: 'bottom', 8: 'left', 21: 'vin', 26: 'hin', 37: 'vout', 42: 'hout' };
/** PowerPoint's presetID and presetSubtype for an animation. */
export function presetOf(a) {
  const e = effectOf(a);
  if (!e) return { id: 0, sub: 0 };
  if (a.effect === 'float') return { id: a.dir === 'down' ? 47 : 42, sub: 0 };
  return { id: e.id, sub: a.dir && SUB[a.dir] ? SUB[a.dir] : 0 };
}
const WIPE_FILTER = { bottom: 'wipe(up)', top: 'wipe(down)', left: 'wipe(right)', right: 'wipe(left)' };
const BARN = { vin: 'barn(inVertical)', vout: 'barn(outVertical)', hin: 'barn(inHorizontal)', hout: 'barn(outHorizontal)' };
const ms = (s) => Math.max(1, Math.round(s * 1000));
const r4 = (v) => Math.round(v * 10000) / 10000;

/** PowerPoint behaviour XML for one animation (targets spid; `cid` hands out cTn ids). */
function behaviours(a, spid, cid, size, shape, para) {
  const tgt = `<p:tgtEl><p:spTgt spid="${spid}">${para != null ? `<p:txEl><p:pRg st="${para}" end="${para}"/></p:txEl>` : ''}</p:spTgt></p:tgtEl>`;
  const d = ms(a.dur || 0.001);
  const ctn = (extra = '') => `<p:cTn id="${cid()}" dur="${d}"${extra}/>`;
  const set = (val, at = 0) => `<p:set><p:cBhvr><p:cTn id="${cid()}" dur="1" fill="hold"><p:stCondLst><p:cond delay="${at}"/></p:stCondLst></p:cTn>${tgt}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="${val}"/></p:to></p:set>`;
  const effect = (filter, inOut) => `<p:animEffect transition="${inOut}" filter="${filter}"><p:cBhvr>${ctn()}${tgt}</p:cBhvr></p:animEffect>`;
  const anim = (attr, from, to) => `<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base">${ctn(' fill="hold"')}${tgt}<p:attrNameLst><p:attrName>${attr}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="${from}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="${to}"/></p:val></p:tav></p:tavLst></p:anim>`;
  const inOut = a.cls === 'exit' ? 'out' : 'in';
  const flip = (from, to) => (a.cls === 'exit' ? [to, from] : [from, to]);
  const core = () => {
    switch (a.effect) {
      case 'appear': return '';
      case 'fade': return effect('fade', inOut);
      case 'wipe': return effect(WIPE_FILTER[a.dir] || WIPE_FILTER.bottom, inOut);
      case 'split': return effect(BARN[a.dir] || BARN.vin, inOut);
      case 'shape': return effect('circle(in)', inOut);
      case 'fly': {
        const v = { bottom: ['ppt_y', '1+#ppt_h/2', '#ppt_y'], top: ['ppt_y', '0-#ppt_h/2', '#ppt_y'], left: ['ppt_x', '0-#ppt_w/2', '#ppt_x'], right: ['ppt_x', '1+#ppt_w/2', '#ppt_x'] }[a.dir] || ['ppt_y', '1+#ppt_h/2', '#ppt_y'];
        const other = v[0] === 'ppt_y' ? 'ppt_x' : 'ppt_y';
        return anim(v[0], ...flip(v[1], v[2])) + anim(other, `#${other}`, `#${other}`);
      }
      case 'float': return effect('fade', inOut) + anim('ppt_y', ...flip(a.dir === 'down' ? '#ppt_y-.1' : '#ppt_y+.1', '#ppt_y'));
      case 'zoom': case 'swivel': return effect('fade', inOut) + anim('ppt_w', ...flip('0', '#ppt_w')) + (a.effect === 'zoom' ? anim('ppt_h', ...flip('0', '#ppt_h')) : '');
      case 'growTurn': return effect('fade', inOut) + anim('ppt_w', ...flip('0', '#ppt_w')) + anim('ppt_h', ...flip('0', '#ppt_h')) + anim('style.rotation', ...flip('-90', '0'));
      case 'bounce': return anim('ppt_y', ...flip('0-#ppt_h/2', '#ppt_y'));
      default: return effect('fade', inOut);
    }
  };
  if (a.cls === 'entr') return set('visible') + core();
  if (a.cls === 'exit') return core() + set('hidden', Math.max(0, d - 1));
  if (a.cls === 'emph') {
    switch (a.effect) {
      case 'spin': return `<p:animRot by="21600000"><p:cBhvr>${ctn(' fill="hold"')}${tgt}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>`;
      case 'growShrink': return `<p:animScale><p:cBhvr>${ctn(' fill="hold"')}${tgt}</p:cBhvr><p:by x="150000" y="150000"/></p:animScale>`;
      case 'transparency': return `<p:set><p:cBhvr>${ctn(' fill="hold"')}${tgt}<p:attrNameLst><p:attrName>style.opacity</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="0.5"/></p:to></p:set>`;
      case 'teeter': {
        const q = Math.max(1, Math.round(d / 4));
        return [240000, -480000, 480000, -240000].map((by, i) => `<p:animRot by="${by}"><p:cBhvr><p:cTn id="${cid()}" dur="${q}" fill="hold"><p:stCondLst><p:cond delay="${i * q}"/></p:stCondLst></p:cTn>${tgt}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>`).join('');
      }
      default: // Pulse; Darken, Lighten and Desaturate play as a pulse in PowerPoint
        return `<p:animScale><p:cBhvr><p:cTn id="${cid()}" dur="${Math.max(1, Math.round(d / 2))}" autoRev="1" fill="hold"/>${tgt}</p:cBhvr><p:by x="108000" y="108000"/></p:animScale>`;
    }
  }
  // Motion path, in fractions of the slide
  const pts = [];
  for (let k = 0; k <= 20; k += 1) { const [x, y] = pathPoint(a, shape, size, k / 20); pts.push(`${r4(x / size.w)} ${r4(y / size.h)}`); }
  return `<p:animMotion origin="layout" path="M ${pts.join(' L ')} E" pathEditMode="relative" ptsTypes=""><p:cBhvr>${ctn(' fill="hold"')}${tgt}<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion>`;
}

/**
 * <p:timing> for a slide, or '' when it has no animations. `spidOf(shapeId)` gives the shape's id in the file
 * (null if it wasn't written); `isSp(shapeId)` is true for shapes written as <p:sp> (they get a build entry).
 */
export function timingXml(slide, { spidOf, isSp = () => true, size, media = [] }) {
  const written = (slide.anims || []).filter((a) => spidOf(a.shapeId) != null && (!a.trigger || spidOf(a.trigger) != null));
  const groups = buildSequence({ ...slide, anims: written });
  // Triggered animations (Trigger → On Click of): an interactive sequence started by a click on the trigger.
  const trig = new Map();
  for (const a of written) if (a.trigger && a.trigger !== a.shapeId && slide.shapes?.some((s) => s.id === a.trigger)) trig.set(a.trigger, [...(trig.get(a.trigger) || []), a]);
  if (!groups.length && !trig.size && !media.length) return '';
  let id = 2;
  const cid = () => { id += 1; return id; };
  const builds = new Map();
  const groupXml = (g, auto, firstNode) => {
    // clusters: a new one at each click or After Previous item; With Previous items join the current one
    const clusters = [];
    g.items.forEach((it, i) => {
      if (i === 0 || it.start === 'after') clusters.push({ at: i === 0 ? 0 : it.t0 - it.anim.delay, items: [] });
      clusters[clusters.length - 1].items.push(it);
    });
    const outerId = cid();
    const clustersXml = clusters.map((c, ci) => {
      const cId = cid();
      const effects = c.items.map((it, ii) => {
        const a = it.anim;
        const spid = spidOf(a.shapeId);
        const grp = builds.get(a.shapeId)?.grpId ?? builds.size;
        if (!builds.has(a.shapeId)) builds.set(a.shapeId, { spid, grpId: grp, para: it.para != null, sp: isSp(a.shapeId) });
        const { id: pid, sub } = presetOf(a);
        const node = firstNode && ci === 0 && ii === 0 ? firstNode : it.start === 'click' ? 'clickEffect' : it.start === 'with' ? 'withEffect' : 'afterEffect';
        const eId = cid();
        return `<p:par><p:cTn id="${eId}" presetID="${pid}" presetClass="${a.cls}" presetSubtype="${sub}"${a.repeat > 1 ? ` repeatCount="${a.repeat * 1000}"` : ''} fill="hold"${a.cls === 'path' ? '' : ` grpId="${grp}"`} nodeType="${node}"><p:stCondLst><p:cond delay="${Math.round(Math.max(0, it.t0 - c.at) * 1000)}"/></p:stCondLst><p:childTnLst>${behaviours(a, spid, cid, size, it.shape, it.para)}</p:childTnLst></p:cTn></p:par>`;
      }).join('');
      return `<p:par><p:cTn id="${cId}" fill="hold"><p:stCondLst><p:cond delay="${Math.round(c.at * 1000)}"/></p:stCondLst><p:childTnLst>${effects}</p:childTnLst></p:cTn></p:par>`;
    }).join('');
    const cond = auto === 'trigger' ? '<p:cond delay="0"/>' : auto ? '<p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>' : '<p:cond delay="indefinite"/>';
    return `<p:par><p:cTn id="${outerId}" fill="hold"><p:stCondLst>${cond}</p:stCondLst><p:childTnLst>${clustersXml}</p:childTnLst></p:cTn></p:par>`;
  };
  // Videos and audio set to Start Automatically: played as the slide begins (a media call before the first click).
  const auto = media.filter((m) => m.autoplay);
  const autoXml = auto.length ? (() => {
    const outer = cid(); const inner = cid();
    const calls = auto.map((m, i) => `<p:par><p:cTn id="${cid()}" presetID="1" presetClass="mediacall" presetSubtype="0" fill="hold" nodeType="${i ? 'withEffect' : 'afterEffect'}"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:cmd type="call" cmd="playFrom(0.0)"><p:cBhvr><p:cTn id="${cid()}" dur="1" fill="hold"/><p:tgtEl><p:spTgt spid="${m.spid}"/></p:tgtEl></p:cBhvr></p:cmd></p:childTnLst></p:cTn></p:par>`).join('');
    return `<p:par><p:cTn id="${outer}" fill="hold"><p:stCondLst><p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond></p:stCondLst><p:childTnLst><p:par><p:cTn id="${inner}" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst>${calls}</p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>`;
  })() : '';
  const main = autoXml + groups.map((g, gi) => groupXml(g, gi === 0 && g.auto)).join('');
  const mainSeq = groups.length || auto.length ? `<p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>${main}</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>` : '';
  const click = (spid) => `<p:cond evt="onClick" delay="0"><p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl></p:cond>`;
  const interactive = [...trig].map(([tid, list]) => {
    const tg = buildSequence({ ...slide, anims: list }, { only: list, allAfter: true })[0];
    if (!tg) return '';
    const spid = spidOf(tid);
    const sId = cid();
    return `<p:seq concurrent="1" nextAc="seek"><p:cTn id="${sId}" restart="whenNotActive" fill="hold" evtFilter="cancelBubble" nodeType="interactiveSeq"><p:stCondLst>${click(spid)}</p:stCondLst><p:endSync evt="end" delay="0"><p:rtn val="all"/></p:endSync><p:childTnLst>${groupXml(tg, 'trigger', 'clickEffect')}</p:childTnLst></p:cTn><p:nextCondLst>${click(spid)}</p:nextCondLst></p:seq>`;
  }).join('');
  // Video and audio objects: a media node each (narration is marked as such).
  const mediaXml = media.map((m) => {
    const tag = m.kind === 'audio' ? 'audio' : 'video';
    return `<p:${tag}${m.narration ? ' isNarration="1"' : ''}><p:cMediaNode vol="80000"${m.kind === 'audio' ? ' showWhenStopped="0"' : ''}><p:cTn id="${cid()}" fill="hold" display="0"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="${m.spid}"/></p:tgtEl></p:cMediaNode></p:${tag}>`;
  }).join('');
  const bld = [...builds.values()].filter((b) => b.sp).map((b) => `<p:bldP spid="${b.spid}" grpId="${b.grpId}"${b.para ? ' build="p"' : ' animBg="1"'}/>`).join('');
  return `<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>${mainSeq}${interactive}${mediaXml}</p:childTnLst></p:cTn></p:par></p:tnLst>${bld ? `<p:bldLst>${bld}</p:bldLst>` : ''}</p:timing>`;
}

/* ---------------- .pptx import ---------------- */

const BY_ID = (cls, id) => (id === 47 && (cls === 'entr' || cls === 'exit') ? 'float' : Object.entries(EFFECTS[cls] || {}).find(([, e]) => e.id === id && !e.hidden)?.[0]);
const FILTER_DIR = { 'wipe(up)': 'bottom', 'wipe(down)': 'top', 'wipe(right)': 'left', 'wipe(left)': 'right', 'barn(inVertical)': 'vin', 'barn(outVertical)': 'vout', 'barn(inHorizontal)': 'hin', 'barn(outHorizontal)': 'hout' };
/** The trigger shape (file id) of an effect inside an interactive sequence, if any. */
function triggerSpid(el) {
  for (let p = el.parentNode; p && p.nodeType === 1; p = p.parentNode) {
    if (p.localName === 'cTn' && p.getAttribute('nodeType') === 'interactiveSeq') {
      const st = [...p.childNodes].find((x) => x.localName === 'stCondLst');
      const sp = st && [...st.getElementsByTagName('*')].find((x) => x.localName === 'spTgt');
      return sp?.getAttribute('spid') || null;
    }
  }
  return null;
}
const FALLBACK = { entr: 'fade', exit: 'fade', emph: 'pulse', path: 'lines' };

/**
 * Read a slide's <p:timing> (an XML element) into animations. `shapeOf(spid)` gives our shape id for a file shape
 * id; `size` is the slide size in px (motion paths are in fractions of it). Unknown effects become the closest one.
 */
export function readTiming(timing, shapeOf, size) {
  if (!timing) return [];
  const out = [];
  const all = [...timing.getElementsByTagName('*')].filter((el) => el.localName === 'cTn' && el.getAttribute('presetClass'));
  for (const c of all) {
    const cls = c.getAttribute('presetClass');
    if (!EFFECTS[cls]) continue;
    const spTgt = [...c.getElementsByTagName('*')].find((el) => el.localName === 'spTgt');
    // a group's animation (`shapeOf` gives its members): the first member plays it, the others with it
    const got = spTgt && shapeOf(spTgt.getAttribute('spid'));
    const members = Array.isArray(got) ? got.filter(Boolean) : got ? [got] : [];
    const shapeId = members[0];
    if (!shapeId) continue;
    const para = [...spTgt.getElementsByTagName('*')].some((el) => el.localName === 'pRg');
    const prev = out[out.length - 1];
    if (para && prev && prev.shapeId === shapeId && prev.seq === 'para' && prev.cls === cls) continue; // later paragraphs of the same build
    const presetId = Number(c.getAttribute('presetID') || 0);
    const sub = Number(c.getAttribute('presetSubtype') || 0);
    const node = c.getAttribute('nodeType');
    const start = node === 'withEffect' ? 'with' : node === 'afterEffect' ? 'after' : 'click';
    const cond = [...c.childNodes].find((x) => x.localName === 'stCondLst');
    const delay = Number([...(cond?.childNodes || [])].find((x) => x.localName === 'cond')?.getAttribute('delay')) || 0;
    // Duration: when the last behaviour ends (behaviours may start late, e.g. Teeter's swings or an exit's hide).
    const ends = [...c.getElementsByTagName('*')].filter((el) => el.localName === 'cTn' && el !== c && /^\d+$/.test(el.getAttribute('dur') || '')).map((el) => {
      const at = Number([...([...el.childNodes].find((x) => x.localName === 'stCondLst')?.childNodes || [])].find((x) => x.localName === 'cond')?.getAttribute('delay')) || 0;
      return at + Number(el.getAttribute('dur')) * (el.getAttribute('autoRev') === '1' ? 2 : 1);
    });
    const end = ends.length ? Math.max(...ends) : 0;
    let effect = BY_ID(cls, presetId);
    const a = { id: animId(), shapeId, cls, start, delay: delay / 1000, dur: end > 5 ? end / 1000 : 0 };
    if (cls === 'path') {
      const motion = [...c.getElementsByTagName('*')].find((el) => el.localName === 'animMotion');
      const nums = (motion?.getAttribute('path') || '').match(/-?\d*\.?\d+(?:e-?\d+)?/gi)?.map(Number) || [];
      const pts = [];
      for (let k = 0; k + 1 < nums.length; k += 2) pts.push([Math.round(nums[k] * size.w), Math.round(nums[k + 1] * size.h)]);
      if (pts.length > 1) { effect = 'custom'; a.pts = pts.slice(0, 200); }
    }
    a.effect = effect || FALLBACK[cls];
    const e = EFFECTS[cls][a.effect];
    // Direction: from the preset (Float Up / Down), the subtype, or the effect's filter (wipe(up), barn(inVertical)…)
    const filt = [...c.getElementsByTagName('*')].find((el) => el.localName === 'animEffect')?.getAttribute('filter');
    const fromFilter = filt && FILTER_DIR[filt];
    const subDir = SUB_DIR[sub];
    if (a.effect === 'float') a.dir = presetId === 47 ? 'down' : 'up';
    else if (e.dirs) a.dir = [subDir, fromFilter].find((d) => d && e.dirs.some(([x]) => x === d)) || e.dirs[0][0];
    const trigSpid = triggerSpid(c);
    if (trigSpid) { const tt = shapeOf(trigSpid); const t = Array.isArray(tt) ? tt[0] : tt; if (t && t !== shapeId) a.trigger = t; }
    if (!end) a.dur = e.dur;
    if (para) a.seq = 'para';
    out.push(a);
    members.slice(1).forEach((m) => out.push({ ...a, id: animId(), shapeId: m, start: 'with', delay: a.delay, ...(a.pts ? { pts: a.pts.map((p) => [...p]) } : {}) }));
  }
  return out;
}

/** File shape ids of videos and audio that start by themselves (a media call that isn't waiting for a click). */
export function autoplaySpids(timing) {
  if (!timing) return [];
  return [...timing.getElementsByTagName('*')].filter((el) => el.localName === 'cTn' && el.getAttribute('presetClass') === 'mediacall' && el.getAttribute('nodeType') !== 'clickEffect'
    && [...el.getElementsByTagName('*')].some((c) => c.localName === 'cmd' && /^play/.test(c.getAttribute('cmd') || '')))
    .map((el) => [...el.getElementsByTagName('*')].find((c) => c.localName === 'spTgt')?.getAttribute('spid')).filter(Boolean);
}

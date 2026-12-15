// Drawing slides to pictures with the editor's own slide renderer (SlideView), in the browser:
//  - slideImage(deck, slide, width) → PNG data URL (Slide Zoom objects in .pptx, SmartArt pictures)
//  - recordVideo(deck, opts) → { blob, mime, ext } (Record → Export to Video): every slide and each click's build is
//    drawn to a canvas and recorded from it, so no screen-capture prompt is needed. MP4 when the browser can record
//    it, else WebM.
import { renderToStaticMarkup } from 'react-dom/server';
import { SIZES } from './deck';
import { mediaBlob, isMediaRef, deckMediaRefs } from './media';
import { buildSequence } from './anim';
import { showOrder, validShow } from './extras';
import { t } from '../i18n/core';

let viewMod = null;
const view = async () => { if (!viewMod) viewMod = await import('./SlideEditor.jsx'); return viewMod; };
const toDataUrl = (blob) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });

/** Load every media file the slides use, so pictures render (and can be inlined). */
async function preload(deck) { await Promise.all(deckMediaRefs(deck).filter(isMediaRef).map((r) => mediaBlob(r).catch(() => null))); }

/** A slide drawn onto a canvas (scaled to `width`). `hide` lists shape ids not drawn (animation builds). */
export async function slideCanvas(deck, slide, width = 1280, { hide = null, canvas = null } = {}) {
  const { SlideView, SLIDE_CSS } = await view();
  const { w, h } = SIZES[deck.size] || SIZES['16:9'];
  const shown = hide?.size ? { ...slide, shapes: slide.shapes.filter((s) => !hide.has(s.id)) } : slide;
  let html = renderToStaticMarkup(<SlideView deck={deck} slide={shown} />);
  // blob: URLs can't be loaded from inside an SVG picture: inline them
  const urls = [...new Set(html.match(/blob:[^"')\s&]+/g) || [])];
  for (const u of urls) { try { const d = await toDataUrl(await (await fetch(u)).blob()); html = html.split(u).join(d); } catch { /* leave it */ } }
  const doc = new DOMParser().parseFromString(`<div xmlns="http://www.w3.org/1999/xhtml" style="width:${w}px;height:${h}px">${html}</div>`, 'text/html');
  const xhtml = new XMLSerializer().serializeToString(doc.body.firstChild);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><foreignObject x="0" y="0" width="${w}" height="${h}"><style xmlns="http://www.w3.org/1999/xhtml">${SLIDE_CSS.replace(/</g, '\\3c ')}</style>${xhtml}</foreignObject></svg>`;
  const img = new Image();
  img.decoding = 'sync';
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('The slide could not be drawn')); img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`; });
  const cv = canvas || document.createElement('canvas');
  const k = width / w;
  cv.width = Math.round(w * k); cv.height = Math.round(h * k);
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(img, 0, 0, cv.width, cv.height);
  return cv;
}
/** A slide as a PNG data URL. */
/**
 * What deckToPptx needs to keep SmartArt, charts and Slide Zoom as they look (pictures drawn here): the same for
 * File → Download in the editor and for downloading from the file list.
 */
export function pptxOptions(deck) {
  return {
    slideImage: (sl) => slideImage(deck, sl, 960),
    graphicImage: async (x) => {
      const [{ graphicElement }, { svgToPng }, { themeOf }] = await Promise.all([import('./graphics.jsx'), import('../editor/insertTools.jsx'), import('./deck.js')]);
      const g = graphicElement(x, themeOf(deck));
      return svgToPng(g.el, g.w, g.h);
    },
  };
}

export async function slideImage(deck, slide, width = 960) {
  await preload(deck);
  return (await slideCanvas(deck, slide, width)).toDataURL('image/png');
}

/** The shapes hidden after `k` clicks of a slide's animations (entrances not played yet, exits already played). */
export function hiddenAt(slide, k) {
  const groups = buildSequence(slide);
  const hide = new Set();
  const firstEntr = new Map();
  groups.forEach((g, gi) => g.items.forEach((it) => { if (it.anim.cls === 'entr' && !firstEntr.has(it.shape.id)) firstEntr.set(it.shape.id, gi); }));
  for (const [id, gi] of firstEntr) if (gi >= k) hide.add(id);
  groups.forEach((g, gi) => g.items.forEach((it) => { if (it.anim.cls === 'exit' && gi < k) hide.add(it.shape.id); }));
  return { hide, steps: groups.length, auto: groups[0]?.auto ? 1 : 0 };
}

/** The best format the browser can record: MP4 when it can, else WebM. */
export function videoFormat() {
  const MR = typeof MediaRecorder !== 'undefined' ? MediaRecorder : null;
  if (!MR) return null;
  for (const [mime, ext] of [['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'mp4'], ['video/mp4;codecs=avc1', 'mp4'], ['video/mp4', 'mp4'], ['video/webm;codecs=vp9,opus', 'webm'], ['video/webm;codecs=vp8,opus', 'webm'], ['video/webm', 'webm']]) {
    if (MR.isTypeSupported?.(mime)) return { mime, ext };
  }
  return null;
}

/**
 * Record the slide show as a video from a canvas. opts: { width, perStep (s per click), perSlide (s when a slide has
 * no timing), onProgress(done, total), signal (AbortSignal) }. Resolves to { blob, mime, ext }.
 */
export async function recordVideo(deck, { width = 1280, perStep = 1.2, perSlide = 4, onProgress = () => {}, signal } = {}) {
  const fmt = videoFormat();
  if (!fmt) throw new Error(t('This browser can’t record video.'));
  await preload(deck);
  const { w, h } = SIZES[deck.size] || SIZES['16:9'];
  const settings = validShow(deck.show);
  const order = showOrder(deck, {});
  // Frames: one per slide and click build.
  const frames = [];
  for (const si of order) {
    const sl = deck.slides[si];
    const { steps, auto } = settings.anims ? hiddenAt(sl, 0) : { steps: 0, auto: 0 };
    const tr = sl.transition?.type && sl.transition.type !== 'none' ? Math.min(2, sl.transition.dur || 0.6) : 0;
    for (let k = Math.min(auto, steps); k <= steps; k += 1) {
      const last = k === steps;
      frames.push({ si, k, hold: last ? (sl.transition?.after ?? perSlide) : perStep, fade: k === Math.min(auto, steps) ? tr : 0.25 * (k > 0 ? 1 : 0), narration: k === Math.min(auto, steps) && settings.narr ? sl.narration : null });
    }
  }
  const cv = document.createElement('canvas');
  cv.width = Math.round(width); cv.height = Math.round((width * h) / w);
  const g = cv.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, cv.width, cv.height);
  const stream = cv.captureStream(30);
  // Narration: played into the recording's audio track.
  let ac = null; let dest = null;
  if (frames.some((f) => f.narration) && typeof AudioContext !== 'undefined') {
    try { ac = new AudioContext(); dest = ac.createMediaStreamDestination(); dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t)); } catch { ac = null; }
  }
  const rec = new MediaRecorder(stream, { mimeType: fmt.mime, videoBitsPerSecond: 4_000_000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  const done = new Promise((res) => { rec.onstop = res; });
  const prev = document.createElement('canvas');
  prev.width = cv.width; prev.height = cv.height;
  const next = document.createElement('canvas');
  const wait = (ms) => new Promise((res) => setTimeout(res, ms));
  rec.start(500);
  try {
    for (let i = 0; i < frames.length; i += 1) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      const f = frames[i];
      const sl = deck.slides[f.si];
      await slideCanvas(deck, sl, cv.width, { hide: settings.anims ? hiddenAt(sl, f.k).hide : null, canvas: next });
      prev.getContext('2d').drawImage(cv, 0, 0);
      if (f.narration && ac) {
        try { const blob = isMediaRef(f.narration) ? await mediaBlob(f.narration) : await (await fetch(f.narration)).blob(); const buf = await ac.decodeAudioData(await blob.arrayBuffer()); const src = ac.createBufferSource(); src.buffer = buf; src.connect(dest); src.start(); } catch { /* no narration */ }
      }
      const t0 = performance.now();
      const fadeMs = f.fade * 1000;
      while (performance.now() - t0 < fadeMs) {
        const a = Math.min(1, (performance.now() - t0) / fadeMs);
        g.globalAlpha = 1; g.drawImage(prev, 0, 0);
        g.globalAlpha = a; g.drawImage(next, 0, 0);
        await wait(1000 / 30);
      }
      g.globalAlpha = 1; g.drawImage(next, 0, 0);
      // keep painting so the recorder keeps receiving frames
      const end = performance.now() + Math.max(0.2, f.hold) * 1000;
      while (performance.now() < end) { if (signal?.aborted) break; g.drawImage(next, 0, 0); await wait(200); }
      onProgress(i + 1, frames.length);
    }
  } finally {
    if (rec.state !== 'inactive') rec.stop();
    await done;
    stream.getTracks().forEach((t) => t.stop());
    ac?.close?.();
  }
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  return { blob: new Blob(chunks, { type: fmt.mime.split(';')[0] }), mime: fmt.mime, ext: fmt.ext };
}

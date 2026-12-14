// Pictures added to documents and slides are stored inside the file, so they are downscaled first.
import { t } from '../i18n/core';

export const MAX_IMAGE_BYTES = 800 * 1024; // pictures live inside the document, which is kept in the browser's storage

/** Shrink a picture so documents stay small enough to keep in the browser. Returns { src, width }. */
export async function imageToDataUrl(file, maxW = 1200) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error(t('This picture can’t be read.'))); i.src = url; });
    // An animated GIF drawn on a canvas keeps only its first frame: a GIF small enough is kept exactly as it is.
    if (file.type === 'image/gif' && file.size <= MAX_IMAGE_BYTES) {
      const src = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(new Error(t('This picture can’t be read.'))); fr.readAsDataURL(file); });
      const nw = img.naturalWidth || 400; const nh = img.naturalHeight || 300;
      return { src, width: Math.min(nw, maxW, 600), natW: nw, natH: nh };
    }
    const scale = Math.min(1, maxW / (img.naturalWidth || maxW));
    const w = Math.max(1, Math.round((img.naturalWidth || 400) * scale));
    const h = Math.max(1, Math.round((img.naturalHeight || 300) * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    const keepPng = /png|gif|webp|svg/.test(file.type);
    if (!keepPng) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
    ctx.drawImage(img, 0, 0, w, h);
    let src = c.toDataURL(keepPng ? 'image/png' : 'image/jpeg', 0.86);
    if (src.length > MAX_IMAGE_BYTES * 1.37) { // too big as PNG: flatten to JPEG
      ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      src = c.toDataURL('image/jpeg', 0.8);
    }
    if (src.length > MAX_IMAGE_BYTES * 1.37) throw new Error(t('This picture is too large. Try a smaller one.'));
    return { src, width: Math.min(w, 600), natW: w, natH: h };
  } finally { URL.revokeObjectURL(url); }
}

const SMALL_PICTURE = 300 * 1024;

const readAsDataUrl = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(new Error(t('This picture can’t be read.'))); fr.readAsDataURL(blob); });

/** Size of the picture data a data: URL holds, in bytes. */
export const dataUrlBytes = (src) => { const i = String(src).indexOf(','); return i < 0 ? 0 : Math.floor(((String(src).length - i - 1) * 3) / 4); };

/**
 * Whether a picture drawn on `ctx` (w × h) has see-through pixels, or looks like a graphic (few colours) rather
 * than a photo — both are kept as PNG; photos become JPEG. Looks at a sample of pixels only.
 */
function pictureKind(ctx, w, h) {
  const d = ctx.getImageData(0, 0, w, h).data;
  const step = Math.max(1, Math.floor((w * h) / 20000)) * 4;
  const colours = new Set();
  for (let i = 0; i < d.length; i += step) {
    if (d[i + 3] < 250) return 'alpha';
    if (colours.size <= 256) colours.add((d[i] >> 3) * 1024 + (d[i + 1] >> 3) * 32 + (d[i + 2] >> 3));
  }
  return colours.size > 256 ? 'photo' : 'graphic';
}

/**
 * Prepare a picture for a document (imported, pasted or inserted): apply a crop (fractions of each side cut off,
 * as Word's srcRect gives them), downscale it to at most `max` pixels on its longer side and recompress it — JPEG
 * for photos, PNG for graphics and pictures with see-through parts. A picture that is already small and needs no
 * crop is kept exactly as it is. `input` is a data: URL or a Blob/File. Returns { src, natW, natH }; without a
 * canvas (or when the picture can't be decoded) the original comes back unchanged with natW/natH 0.
 */
export async function shrinkPicture(input, { crop = null, max = 2000 } = {}) {
  const isBlob = typeof Blob !== 'undefined' && input instanceof Blob;
  const type = isBlob ? input.type : (/^data:([^;,]+)/.exec(String(input))?.[1] || '');
  const bytes = isBlob ? input.size : dataUrlBytes(input);
  const original = async () => ({ src: isBlob ? await readAsDataUrl(input) : input, natW: 0, natH: 0 });
  const cut = crop && ['l', 't', 'r', 'b'].some((k) => crop[k] > 0) ? crop : null;
  // Animated GIFs and SVG drawings lose what makes them what they are on a canvas.
  if (/gif|svg/.test(type) && !cut) return original();
  if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') return original();
  let bmp;
  try { bmp = await createImageBitmap(isBlob ? input : await (await fetch(input)).blob()); } catch { return original(); }
  try {
    const sx = Math.round(bmp.width * (cut?.l || 0)); const sy = Math.round(bmp.height * (cut?.t || 0));
    const sw = Math.max(1, Math.round(bmp.width * (1 - (cut?.l || 0) - (cut?.r || 0))));
    const sh = Math.max(1, Math.round(bmp.height * (1 - (cut?.t || 0) - (cut?.b || 0))));
    const scale = Math.min(1, max / Math.max(sw, sh));
    if (!cut && scale === 1 && bytes <= SMALL_PICTURE) return { ...(await original()), natW: sw, natH: sh };
    const w = Math.max(1, Math.round(sw * scale)); const h = Math.max(1, Math.round(sh * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return original();
    ctx.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
    const kind = /jpe?g/.test(type) ? 'photo' : pictureKind(ctx, w, h);
    let src;
    if (kind === 'photo') {
      ctx.globalCompositeOperation = 'destination-over'; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
      src = c.toDataURL('image/jpeg', 0.85);
    } else src = c.toDataURL('image/png');
    // Recompressing can make an already well-packed picture bigger: keep the original when nothing else changed.
    if (!cut && scale === 1 && dataUrlBytes(src) >= bytes) return { ...(await original()), natW: w, natH: h };
    return { src, natW: w, natH: h };
  } finally { bmp.close?.(); }
}

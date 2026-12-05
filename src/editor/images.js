// Pictures added to documents and slides are stored inside the file, so they are downscaled first.

export const MAX_IMAGE_BYTES = 800 * 1024; // pictures live inside the document, which is kept in the browser's storage

/** Shrink a picture so documents stay small enough to keep in the browser. Returns { src, width }. */
export async function imageToDataUrl(file, maxW = 1200) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('This picture can’t be read.')); i.src = url; });
    // An animated GIF drawn on a canvas keeps only its first frame: a GIF small enough is kept exactly as it is.
    if (file.type === 'image/gif' && file.size <= MAX_IMAGE_BYTES) {
      const src = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = () => rej(new Error('This picture can’t be read.')); fr.readAsDataURL(file); });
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
    if (src.length > MAX_IMAGE_BYTES * 1.37) throw new Error('This picture is too large. Try a smaller one.');
    return { src, width: Math.min(w, 600), natW: w, natH: h };
  } finally { URL.revokeObjectURL(url); }
}

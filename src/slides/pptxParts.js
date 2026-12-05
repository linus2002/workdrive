// Building blocks for writing .pptx packages: relationships, content types, part naming, a package check
// (used by unit tests and before every download), and small generated media (transition sounds, poster frames).

export const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
export const NS_C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
export const NS_MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
export const NS_P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
export const NS_P15 = 'http://schemas.microsoft.com/office/powerpoint/2012/main';
export const NS_P159 = 'http://schemas.microsoft.com/office/powerpoint/2015/09/main';
export const NS_PKG_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
export const NS_TYPES = 'http://schemas.openxmlformats.org/package/2006/content-types';
export const NS = `xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"`;
export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
/** Relationship types. */
export const RT = {
  officeDocument: `${R}officeDocument`, app: `${R}extended-properties`, core: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties',
  thumbnail: 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/thumbnail',
  slide: `${R}slide`, slideLayout: `${R}slideLayout`, slideMaster: `${R}slideMaster`, notesSlide: `${R}notesSlide`, notesMaster: `${R}notesMaster`,
  handoutMaster: `${R}handoutMaster`, theme: `${R}theme`, presProps: `${R}presProps`, viewProps: `${R}viewProps`, tableStyles: `${R}tableStyles`,
  image: `${R}image`, hyperlink: `${R}hyperlink`, video: `${R}video`, audio: `${R}audio`, chart: `${R}chart`, comments: `${R}comments`,
  commentAuthors: `${R}commentAuthors`, font: `${R}font`, media: 'http://schemas.microsoft.com/office/2007/relationships/media',
};

/** Content types of the parts this writer makes. */
export const CT = {
  presentation: 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
  slide: 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml',
  slideLayout: 'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml',
  slideMaster: 'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml',
  notesSlide: 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml',
  notesMaster: 'application/vnd.openxmlformats-officedocument.presentationml.notesMaster+xml',
  comments: 'application/vnd.openxmlformats-officedocument.presentationml.comments+xml',
  commentAuthors: 'application/vnd.openxmlformats-officedocument.presentationml.commentAuthors+xml',
  theme: 'application/vnd.openxmlformats-officedocument.theme+xml',
  presProps: 'application/vnd.openxmlformats-officedocument.presentationml.presProps+xml',
  viewProps: 'application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml',
  tableStyles: 'application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml',
  chart: 'application/vnd.openxmlformats-officedocument.drawingml.chart+xml',
  core: 'application/vnd.openxmlformats-package.core-properties+xml',
  app: 'application/vnd.openxmlformats-officedocument.extended-properties+xml',
  rels: 'application/vnd.openxmlformats-package.relationships+xml',
};
/** File extension → MIME type for media parts (written as <Default> entries). */
export const MEDIA_TYPES = {
  png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp', svg: 'image/svg+xml',
  tif: 'image/tiff', tiff: 'image/tiff', emf: 'image/x-emf', wmf: 'image/x-wmf', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', ogv: 'video/ogg',
  mov: 'video/quicktime', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};
/** MIME type → the extension a part gets. */
export function extOfMime(mime) {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  return ({ 'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/png': 'png', 'image/gif': 'gif', 'image/bmp': 'bmp', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/tiff': 'tiff',
    'video/mp4': 'mp4', 'video/webm': 'webm', 'video/ogg': 'ogv', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a',
    'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/ogg': 'ogg', 'audio/webm': 'webm' })[m] || null;
}

/** Characters XML 1.0 doesn't allow (controls, U+FFFE/U+FFFF, unpaired surrogates): Office refuses a file holding one. */
// eslint-disable-next-line no-control-regex
export const XML_ILLEGAL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
export const xmlEsc = (s) => String(s ?? '').replace(XML_ILLEGAL, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A part's relationships (rIds are handed out in order; the same target and type reuse one). */
export class Rels {
  constructor() { this.list = []; }
  add(type, target, external = false) {
    const f = this.list.find((r) => r.type === type && r.target === target && r.external === external);
    if (f) return f.id;
    let n = this.list.length + 1;
    while (this.list.some((r) => r.id === `rId${n}`)) n += 1;
    const id = `rId${n}`;
    this.list.push({ id, type, target, external });
    return id;
  }
  /** Keep an existing relationship with its own id (parts copied from the original file). */
  put(id, type, target, external = false) { this.list = this.list.filter((r) => r.id !== id); this.list.push({ id, type, target, external }); return id; }
  xml() {
    return `${XML_HEAD}<Relationships xmlns="${NS_PKG_RELS}">${this.list.map((r) => `<Relationship Id="${r.id}" Type="${xmlEsc(r.type)}" Target="${xmlEsc(r.target)}"${r.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
  }
}

/** Relative target from one part to another ("ppt/slides/slide1.xml" → "../media/x.png"). */
export function relTarget(from, to) {
  const a = from.split('/').slice(0, -1);
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i += 1;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}
/** Resolve a relationship target against the part that holds it. */
export function resolveTarget(base, target) {
  if (!target) return '';
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const seg of target.split('/')) { if (seg === '..') parts.pop(); else if (seg !== '.' && seg !== '') parts.push(seg); }
  return parts.join('/');
}
/** The relationships part of a part ("ppt/slides/slide1.xml" → "ppt/slides/_rels/slide1.xml.rels"). */
export const relsPath = (p) => p.replace(/([^/]+)$/, '_rels/$1.rels');

/** The package being written: parts (path → { data, type }) and their relationships. */
export class Package {
  constructor() { this.parts = new Map(); this.rels = new Map(); this.defaults = new Map([['rels', CT.rels], ['xml', 'application/xml']]); }
  has(path) { return this.parts.has(path); }
  add(path, data, type) { this.parts.set(path, { data, type }); return path; }
  relsOf(path) { if (!this.rels.has(path)) this.rels.set(path, new Rels()); return this.rels.get(path); }
  /** A path not used yet: base "ppt/media/image" + ".png" → ppt/media/image1.png, image2.png… */
  unique(base, ext) {
    for (let n = 1; ; n += 1) { const p = `${base}${n}.${ext}`; if (!this.parts.has(p)) return p; }
  }
  /** [{ path, data }] entries for the zip, with [Content_Types].xml and every relationships part. */
  entries() {
    const out = [];
    const overrides = [];
    const defaults = new Map(this.defaults);
    for (const [path, { type }] of this.parts) {
      const ext = path.split('.').pop().toLowerCase();
      if (!type) continue;
      if (MEDIA_TYPES[ext] && !/\+xml$/.test(type) && (!defaults.has(ext) || defaults.get(ext) === type)) { defaults.set(ext, type); continue; }
      if (defaults.get(ext) === type) continue;
      overrides.push(`<Override PartName="/${xmlEsc(path)}" ContentType="${xmlEsc(type)}"/>`);
    }
    const types = `${XML_HEAD}<Types xmlns="${NS_TYPES}">${[...defaults].map(([e, t]) => `<Default Extension="${xmlEsc(e)}" ContentType="${xmlEsc(t)}"/>`).join('')}${overrides.join('')}</Types>`;
    out.push({ path: '[Content_Types].xml', data: types });
    for (const [path, { data }] of this.parts) out.push({ path, data });
    for (const [path, rels] of this.rels) if (rels.list.length) out.push({ path: path === '' ? '_rels/.rels' : relsPath(path), data: rels.xml() });
    return out;
  }
}

/* ---------------- Generated media ---------------- */

const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (u) => { let c = 0xffffffff; for (let i = 0; i < u.length; i += 1) c = crcTable[(c ^ u[i]) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const be32 = (v) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];

/** A small PNG (RGB) drawn by `pixel(x, y) → [r, g, b]` — used for media poster frames. Stored (uncompressed) deflate. */
export function makePng(w, h, pixel) {
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x += 1) { const [r, g, b] = pixel(x, y); const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; } }
  const blocks = [];
  for (let i = 0; i < raw.length; i += 65535) {
    const part = raw.subarray(i, i + 65535);
    const last = i + 65535 >= raw.length ? 1 : 0;
    blocks.push(Uint8Array.of(last, part.length & 255, part.length >> 8, ~part.length & 255, (~part.length >> 8) & 255), part);
  }
  let a = 1; let b = 0;
  for (let i = 0; i < raw.length; i += 1) { a = (a + raw[i]) % 65521; b = (b + a) % 65521; }
  const z = concat([Uint8Array.of(0x78, 0x01), ...blocks, Uint8Array.from(be32(((b << 16) | a) >>> 0))]);
  const chunk = (type, data) => { const td = concat([new TextEncoder().encode(type), data]); return concat([Uint8Array.from(be32(data.length)), td, Uint8Array.from(be32(crc32(td)))]); };
  return concat([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', Uint8Array.from([...be32(w), ...be32(h), 8, 2, 0, 0, 0])), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))]);
}
function concat(list) { const n = list.reduce((s, x) => s + x.length, 0); const out = new Uint8Array(n); let o = 0; for (const x of list) { out.set(x, o); o += x.length; } return out; }

/** The poster frame written for a video or audio object (a dark frame with a play triangle; a speaker for audio). */
export function posterPng(kind = 'video') {
  const w = 160; const h = kind === 'audio' ? 160 : 90;
  return makePng(w, h, (x, y) => {
    const cx = w / 2; const cy = h / 2;
    if (kind === 'audio') { const d = Math.hypot(x - cx, y - cy); if (d > 70) return [255, 255, 255]; if (x > cx - 30 && x < cx - 6 && Math.abs(y - cy) < 14) return [80, 80, 80]; if (x >= cx - 6 && x < cx + 16 && Math.abs(y - cy) < 14 + (x - cx + 6) * 1.1) return [80, 80, 80]; return [235, 235, 235]; }
    const tx = x - (cx - 12); const inside = tx >= 0 && tx <= 28 && Math.abs(y - cy) <= 16 - (tx * 16) / 28;
    return inside ? [240, 240, 240] : [31, 31, 31];
  });
}

/** WAV bytes for the built-in transition / animation sounds (the same tones the slide show plays). */
export function soundWav(name) {
  const rate = 22050;
  const len = { chime: 0.85, click: 0.08, drumroll: 0.85, whoosh: 0.5 }[name];
  if (!len) return null;
  const n = Math.round(rate * len);
  const pcm = new Float32Array(n);
  const tone = (f, at, dur, type = 'sine', vol = 0.18) => {
    const s0 = Math.round(at * rate); const s1 = Math.min(n, Math.round((at + dur) * rate));
    for (let i = s0; i < s1; i += 1) {
      const t = (i - s0) / rate; const ph = 2 * Math.PI * f * t;
      const w = type === 'square' ? Math.sign(Math.sin(ph)) : type === 'triangle' ? (2 / Math.PI) * Math.asin(Math.sin(ph)) : Math.sin(ph);
      pcm[i] += w * vol * Math.exp((Math.log(0.001 / vol) * t) / dur);
    }
  };
  if (name === 'chime') { tone(880, 0, 0.6); tone(1320, 0.12, 0.7); }
  else if (name === 'click') tone(1800, 0, 0.05, 'square', 0.12);
  else if (name === 'drumroll') for (let i = 0; i < 16; i += 1) tone(110 + (i % 2) * 20, i * 0.05, 0.05, 'triangle', 0.15);
  else { let seed = 7; for (let i = 0; i < n; i += 1) { seed = (seed * 16807) % 2147483647; pcm[i] = ((seed / 2147483647) * 2 - 1) * Math.sin((Math.PI * i) / n) * 0.3; } }
  const data = new Uint8Array(44 + n * 2);
  const v = new DataView(data.buffer);
  const str = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); str(8, 'WAVE'); str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i += 1) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, pcm[i])) * 32767, true);
  return data;
}

/** A stable GUID-looking id from text (sections, comments). */
export function guidOf(text) {
  let h1 = 0x811c9dc5; let h2 = 0x01000193; let h3 = 0x9e3779b9; let h4 = 0x85ebca6b;
  for (const ch of String(text)) { const c = ch.codePointAt(0); h1 = Math.imul(h1 ^ c, 16777619) >>> 0; h2 = Math.imul(h2 ^ c, 2246822519) >>> 0; h3 = Math.imul(h3 ^ c, 3266489917) >>> 0; h4 = Math.imul(h4 ^ c, 668265263) >>> 0; }
  const x = [h1, h2, h3, h4].map((v) => v.toString(16).padStart(8, '0').toUpperCase()).join('');
  return `{${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-A${x.slice(17, 20)}-${x.slice(20, 32)}}`;
}

// Minimal ZIP reader: stored (0) and deflate (8) entries, using the browser's DecompressionStream.
// ZIP64 and encrypted archives are reported as unsupported rather than mis-read.

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

/** .template + .vars let the app show the message translated: t(e.template, e.vars). */
export class ZipError extends Error {
  constructor(template, vars = {}) {
    super(template.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? String(vars[k]) : m)));
    this.template = template;
    this.vars = vars;
  }
}

const utf8 = new TextDecoder('utf-8');
const cp437ish = new TextDecoder('latin1');

/** An OLE compound file (the container Office uses for password-protected .docx/.xlsx/.pptx) with an EncryptionInfo stream. */
export function isEncryptedOffice(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 512 || b[0] !== 0xd0 || b[1] !== 0xcf || b[2] !== 0x11 || b[3] !== 0xe0 || b[4] !== 0xa1 || b[5] !== 0xb1 || b[6] !== 0x1a || b[7] !== 0xe1) return false;
  // directory entry names are UTF-16LE: look for "EncryptionInfo"
  const name = 'EncryptionInfo';
  outer: for (let i = 512; i + name.length * 2 <= b.length; i++) {
    if (b[i] !== 0x45 || b[i + 1] !== 0) continue;
    for (let k = 1; k < name.length; k++) if (b[i + k * 2] !== name.charCodeAt(k) || b[i + k * 2 + 1] !== 0) continue outer;
    return true;
  }
  return false;
}

/** Parse the central directory. Returns [{ path, dir, size, csize, method, offset, encrypted, date }]. */
export function readZipIndex(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record sits in the last 22 + 65535 (comment) bytes.
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) {
    // Office's "Encrypt with Password" saves an OLE compound file (D0 CF 11 E0 …) holding an EncryptionInfo stream,
    // not a zip: say so instead of calling it a broken archive.
    if (isEncryptedOffice(bytes)) throw new ZipError('This file is password-protected. Remove the password in Office, then upload it again.');
    throw new ZipError('This file is not a valid ZIP archive.');
  }
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  if (count === 0xffff || p === 0xffffffff) throw new ZipError('ZIP64 archives are not supported yet.');
  const out = [];
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== CEN_SIG) throw new ZipError('The archive is damaged (bad central directory).');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const time = view.getUint16(p + 12, true);
    const day = view.getUint16(p + 14, true);
    const csize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    const rawName = bytes.subarray(p + 46, p + 46 + nameLen);
    const path = ((flags & 0x800) ? utf8 : cp437ish).decode(rawName).replace(/\\/g, '/');
    const date = new Date(1980 + (day >> 9), ((day >> 5) & 15) - 1, day & 31, time >> 11, (time >> 5) & 63, (time & 31) * 2).getTime();
    out.push({ path, dir: path.endsWith('/'), size, csize, method, offset, encrypted: !!(flags & 1), date });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** No single entry is unpacked past this, whatever the archive claims (a "zip bomb" inflates a few KB into GBs). */
export const MAX_ENTRY_BYTES = 512 * 1024 * 1024;

/**
 * Inflate a raw-deflate entry, stopping as soon as the output passes `limit` bytes. The declared size is the limit
 * for a well-formed entry, so a lying header can't make it grow beyond what was checked up front.
 */
export async function inflateRaw(data, limit = MAX_ENTRY_BYTES) {
  if (typeof DecompressionStream === 'undefined') throw new ZipError('This browser cannot decompress ZIP files.');
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      try { await reader.cancel(); } catch { /* already closed */ }
      throw new ZipError('The archive is damaged or unsafe: an entry unpacks to more than it declares.');
    }
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0];
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

/**
 * The bytes of one entry from readZipIndex. The output may not exceed the entry's declared size (nor `limit`):
 * the caller checks declared sizes against its budget before unpacking, so this keeps that check honest.
 */
export async function readEntry(bytes, e, limit = MAX_ENTRY_BYTES) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (e.encrypted) throw new ZipError('Password-protected archives are not supported.');
  if (e.offset + 30 > bytes.length || view.getUint32(e.offset, true) !== LOC_SIG) throw new ZipError('The archive is damaged (bad local header).');
  const start = e.offset + 30 + view.getUint16(e.offset + 26, true) + view.getUint16(e.offset + 28, true);
  if (start + e.csize > bytes.length) throw new ZipError('The archive is damaged (an entry is cut off).');
  const raw = bytes.subarray(start, start + e.csize);
  const max = Math.min(limit, e.size);
  if (e.method === 0) {
    if (raw.length > max) throw new ZipError('The archive is damaged or unsafe: an entry unpacks to more than it declares.');
    return raw.slice();
  }
  if (e.method === 8) return inflateRaw(raw, max);
  throw new ZipError('Compression method {method} is not supported.', { method: e.method });
}

/**
 * Read entries' bytes. Returns [{ path, dir, data: Uint8Array, date }].
 * `only(path)` limits it to the entries you need (e.g. word/document.xml): the others aren't decompressed,
 * so a 100 MB presentation full of media doesn't have all its pictures unpacked just to read one slide.
 * `maxBytes` caps what is actually unpacked in total (declared sizes are checked first, then each entry is held to its own).
 */
export async function readZip(blob, { maxEntries = 2000, maxBytes = 300 * 1024 * 1024, only = null } = {}) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const all = readZipIndex(bytes);
  if (all.length > maxEntries) throw new ZipError('The archive has {n} entries; the limit is {max}.', { n: all.length, max: maxEntries });
  const index = only ? all.filter((e) => !e.dir && only(e.path)) : all;
  const total = index.reduce((s, e) => s + e.size, 0);
  if (total > maxBytes) throw new ZipError('The archive is too large to extract in the browser.');
  const out = [];
  let used = 0;
  for (const e of index) {
    if (e.dir) { out.push({ path: e.path, dir: true, data: null, date: e.date }); continue; }
    const data = await readEntry(bytes, e, Math.min(MAX_ENTRY_BYTES, maxBytes - used));
    used += data.byteLength;
    out.push({ path: e.path, dir: false, data, date: e.date });
  }
  return out;
}

/** Drop unsafe / junk paths: absolute paths, "..", macOS resource forks. */
export function safeZipPath(path) {
  const parts = path.split('/').filter((s) => s && s !== '.');
  if (!parts.length || parts.includes('..') || parts[0] === '__MACOSX' || parts[parts.length - 1] === '.DS_Store') return null;
  return parts;
}

import { readZipIndex, ZipError } from '../../utils/zip';

/** The most central-directory bytes read to list an archive (about 300,000 entries with typical names). */
export const MAX_ZIP_DIRECTORY = 32 * 1024 * 1024;
/** An archive is read whole (no byte ranges available) only up to this size. */
export const MAX_ZIP_WHOLE = 64 * 1024 * 1024;
/** Entries drawn in the archive preview; the rest are counted ("and N more"). */
export const MAX_ZIP_SHOWN = 1000;

const EOCD_SIG = 0x06054b50;

/** Thrown when an archive's listing is too big to read in the browser. */
export class ZipTooLargeError extends Error {}

/**
 * List a ZIP archive by reading only its end: the end-of-central-directory record (in the last 64 KB) and then the
 * central directory it points to. `read(start, end)` resolves to the bytes [start, end) as a Uint8Array.
 * Returns readZipIndex's entries.
 */
export async function readZipListing(size, read) {
  if (!(size >= 22)) throw new ZipError('This file is not a valid ZIP archive.');
  const tailStart = Math.max(0, size - 22 - 0xffff);
  const tail = await read(tailStart, size);
  const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === EOCD_SIG) { eocd = i; break; }
  }
  if (eocd < 0) throw new ZipError('This file is not a valid ZIP archive.');
  const cdSize = tv.getUint32(eocd + 12, true);
  const cdOffset = tv.getUint32(eocd + 16, true);
  if (tv.getUint16(eocd + 10, true) === 0xffff || cdOffset === 0xffffffff) throw new ZipError('ZIP64 archives are not supported yet.');
  if (cdSize > MAX_ZIP_DIRECTORY) throw new ZipTooLargeError('directory too large');
  if (cdOffset + cdSize > tailStart + eocd) throw new ZipError('The archive is damaged (bad central directory).');
  // The directory may already be inside the tail that was read.
  const cd = cdOffset >= tailStart ? tail.subarray(cdOffset - tailStart, cdOffset - tailStart + cdSize) : await read(cdOffset, cdOffset + cdSize);
  // A small archive made of just the directory and its end record (pointing at offset 0) for readZipIndex.
  const buf = new Uint8Array(cd.length + 22);
  buf.set(cd, 0);
  buf.set(tail.subarray(eocd, eocd + 22), cd.length);
  const v = new DataView(buf.buffer);
  v.setUint32(cd.length + 16, 0, true);
  v.setUint16(cd.length + 20, 0, true); // no comment
  return readZipIndex(buf);
}

/** read(start, end) over a Blob (slices: nothing beyond the requested bytes is loaded). */
export const blobReader = (blob) => async (start, end) => new Uint8Array(await blob.slice(start, end).arrayBuffer());

/**
 * read(start, end) over a URL with HTTP byte ranges. A server that ignores Range (200 instead of 206) sends the
 * whole file: accepted only up to MAX_ZIP_WHOLE.
 */
export function urlReader(url, size, fetchFn = fetch) {
  let whole = null;
  return async (start, end) => {
    if (whole) return whole.subarray(start, end);
    const r = await fetchFn(url, { credentials: 'same-origin', headers: { Range: `bytes=${start}-${end - 1}` } });
    if (r.status === 206) return new Uint8Array(await r.arrayBuffer());
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    if (size > MAX_ZIP_WHOLE) throw new ZipTooLargeError('no byte ranges');
    whole = new Uint8Array(await r.arrayBuffer());
    return whole.subarray(start, end);
  };
}

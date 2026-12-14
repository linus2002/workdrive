// How the search index names a file's current form. Shared by the background indexer (loaded after the first
// paint, with the text extractors) and the screens that show what was indexed.
import { blobRegistry } from '../store/DriveStore';
import { getFileType } from '../utils/fileTypes';
import { isServerMode } from '../data/storage/mode';

export const OCR_TYPES = new Set(['image', 'pdf']);

/** Read text out of images and scanned PDFs for the search index? */
export const ocrIndexing = (state) => state.org.policies.ocr !== false && (!isServerMode() || state.settings?.indexOcr === true);

/** Bytes are available for the item (here, or on the server in server mode). */
const bytesThere = (item) => (isServerMode() ? blobRegistry.known(item.id) : blobRegistry.has(item.id));

/** Changes whenever the file's content (or whether OCR applies to it) changes, so it gets re-indexed. */
export function indexKey(item, ocrOn) {
  const cat = getFileType(item.ext).category;
  // The third part is a placeholder (it was the modified time, which renames change too); see sameKey.
  return `${item.version || 1}|${item.size}|0|${bytesThere(item) ? 'b' : ''}${OCR_TYPES.has(cat) && ocrOn ? '|o' : ''}`;
}

/** Same contents and flags, ignoring the third part (old keys had the modified time there). */
export const sameKey = (a, b) => { if (!a || !b) return false; const x = a.split('|'); const y = b.split('|'); x[2] = y[2] = ''; return x.join('|') === y.join('|'); };

import { blobRegistry } from '../../store/DriveStore';
import { isServerMode } from '../../data/storage/mode';

/** Biggest file whose bytes are downloaded from the server just to draw a thumbnail or a card preview. */
// Matches what the store downloads on its own (AUTO_FETCH_MAX in src/store/DriveStore.jsx).
export const THUMB_FETCH_MAX = 2 * 1024 * 1024;

/**
 * May a thumbnail be made for this file? Always when its bytes are already in this browser (or in the demo);
 * on a server only for files small enough that downloading them for a picture is reasonable. A grid of large
 * photos or videos would otherwise download every one of them in full.
 */
export function thumbAllowed(item) {
  if (!item || item.dataUrl || !isServerMode()) return true;
  if (blobRegistry.peek(item.id)?.blob) return true;
  return (Number(item.size) || 0) <= THUMB_FETCH_MAX;
}

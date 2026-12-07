// Copied slides and shapes, shared by every presentation open in this browser (other decks, other tabs), so
// Copy in one presentation and Paste in another works. Kept in memory and in localStorage (for other tabs), for
// two hours at most; cleared when the person signs out (see DriveStore's endLocal).
export const CLIP_KEY = 'workdrive-slide-clipboard';
const MAX_AGE = 2 * 3600 * 1000;
const MAX_BYTES = 4 * 1024 * 1024;
let mem = null;

/** Remember a copy: kind 'shapes' (data: shape list) or 'slide' (data: one slide). */
export function setClip(kind, data) {
  mem = { kind, data, at: Date.now() };
  try {
    const text = JSON.stringify(mem);
    if (text.length <= MAX_BYTES) localStorage.setItem(CLIP_KEY, text); else localStorage.removeItem(CLIP_KEY);
  } catch { /* storage unavailable or full: this tab still has it */ }
}
/** The latest copy of that kind (from this tab or another), or null. Returns { data, at }. */
export function getClip(kind) {
  let c = mem;
  try {
    const text = localStorage.getItem(CLIP_KEY);
    if (text) { const o = JSON.parse(text); if (o && (!c || o.at > c.at)) c = o; }
  } catch { /* unreadable: use this tab's */ }
  if (!c || c.kind !== kind || Date.now() - c.at > MAX_AGE) return null;
  return { data: c.data, at: c.at };
}
export function clearClip() {
  mem = null;
  try { localStorage.removeItem(CLIP_KEY); } catch { /* storage unavailable */ }
}

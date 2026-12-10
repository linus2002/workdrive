/**
 * Which files use each piece of presentation media ("wdmedia:<id>" in a deck, see app.js /api/media), so opening a
 * picture never searches every deck and every stored version. Built once at start from the decks and the version
 * contents, then kept up to date as items are saved (Workspace.setItem / removeItem) and versions kept
 * (db.putVersionData).
 *
 * Current decks are indexed exactly. Version references are only ever added while the file exists (a version leaving
 * the history leaves its entry behind; a file deleted for good takes its entries along): that can only let someone who sees the file open a picture an older version had, and keeps
 * unused-media cleanup on the safe side (it keeps a picture, never removes one still used).
 */
const MEDIA_RE = /wdmedia:([\w-]+)/g;
const refsIn = (text) => {
  const out = new Set();
  if (typeof text === 'string' && text.includes('wdmedia:')) for (const m of text.matchAll(MEDIA_RE)) out.add(m[1]);
  return out;
};
/** The media ids ("wdmedia:<id>") a text names. */
export const mediaRefs = refsIn;
const addTo = (map, key, v) => { let s = map.get(key); if (!s) map.set(key, (s = new Set())); s.add(v); };

export function createMediaIndex(ws, db) {
  const decks = new Map(); // media id -> Set(item id): files whose deck uses it now
  const versions = new Map(); // media id -> Set(item id): files with a stored version that uses it
  const versionRefs = new Map(); // item id -> Set(media id): the other way round (a file deleted for good leaves)
  const seen = new Map(); // item id -> { deck (the object indexed), refs: Set(media id) }

  const noteItem = (id, it) => {
    const deck = it?.deck || null;
    const prev = seen.get(id);
    if (prev && prev.deck === deck) return;
    const refs = deck ? refsIn(JSON.stringify(deck)) : new Set();
    if (prev) for (const m of prev.refs) if (!refs.has(m)) { const s = decks.get(m); s?.delete(id); if (s && !s.size) decks.delete(m); }
    for (const m of refs) addTo(decks, m, id);
    if (deck) seen.set(id, { deck, refs }); else seen.delete(id);
  };
  const noteVersion = (itemId, data) => {
    const text = typeof data === 'string' ? data : JSON.stringify(data ?? null);
    for (const m of refsIn(text)) { addTo(versions, m, itemId); addTo(versionRefs, itemId, m); }
  };
  /** A file deleted for good: its versions no longer count (a new file given the same id must not inherit them). */
  const forgetVersions = (itemId) => {
    for (const m of versionRefs.get(itemId) || []) { const s = versions.get(m); s?.delete(itemId); if (s && !s.size) versions.delete(m); }
    versionRefs.delete(itemId);
  };
  const rebuild = () => {
    decks.clear(); seen.clear();
    for (const [id, it] of Object.entries(ws.items)) if (it?.deck) noteItem(id, it);
  };
  // Version contents of files no longer there (left for the periodic clean-up) count for nothing.
  const readVersions = () => {
    versions.clear(); versionRefs.clear();
    for (const r of db.versionDataMediaRows()) if (ws.items[r.item_id]) noteVersion(r.item_id, r.data);
  };
  rebuild();
  readVersions();

  // Keep up to date: every item change goes through setItem / removeItem; a reload (after a failed save) replaces all.
  const setItem = ws.setItem.bind(ws);
  ws.setItem = (it) => { setItem(it); noteItem(it.id, it); };
  const removeItem = ws.removeItem.bind(ws);
  ws.removeItem = (id) => { removeItem(id); noteItem(id, null); forgetVersions(id); };
  const load = ws.load.bind(ws);
  ws.load = (...a) => { const r = load(...a); rebuild(); readVersions(); return r; };
  const putVersionData = db.putVersionData;
  db.putVersionData = (itemId, versionId, data) => { const r = putVersionData(itemId, versionId, data); noteVersion(itemId, data); return r; };

  return {
    /** The ids of the files that use media `id` (in their deck or a stored version). */
    refsOf(id) {
      const a = decks.get(id); const b = versions.get(id);
      if (!a) return b || new Set();
      if (!b) return a;
      return new Set([...a, ...b]);
    },
    /** Every media id some file uses (for the unused-media cleanup). */
    used() { return new Set([...decks.keys(), ...versions.keys()]); },
  };
}

/**
 * Shared-workspace sync: pure helpers used by both the browser (src/data/sync/client.js) and the server
 * (server/lib/workspace.js). No browser or Node APIs here, and imports carry explicit extensions so Node can
 * load this file directly.
 *
 * The workspace state is split into *entities* that change independently:
 *   items/<id>                       one file, folder or shortcut (state.items is a map)
 *   users|teams|notifications|...    one entry of an id-keyed list (state.users is an array)
 *   org/org                          the organization settings (one object)
 *   prefs/<userId>                   the signed-in user's own settings + recent searches (never shared)
 *
 * The browser never uploads the whole state. It compares the last state the server confirmed (`base`) with
 * its current state and sends one operation per changed entity:
 *   { c, id, op: 'put', v, pos }                       a new entity (pos: 'front'|'back' for lists)
 *   { c, id, op: 'patch', set, unset, base }           changed fields only; base = hash of each field's old value
 *   { c, id, op: 'del', base }                         removed (base = hash of the whole old entity)
 * The server applies a patch field by field and refuses it when a field it touches was changed by someone
 * else in the meantime (its hash no longer matches), so two people editing different files, or different
 * fields of the same file, never overwrite each other.
 *
 * The server answers with *changes*: { c, id, v, pos } where v is the entity as this user may see it, or
 * null when it is gone (deleted, or no longer shared with them).
 */

export const MAP_COLLECTIONS = ['items'];
export const LIST_COLLECTIONS = ['users', 'teams', 'notifications', 'audit', 'journal', 'tasks', 'approvals', 'signRequests', 'sessions', 'fileRequests'];
export const SINGLETONS = ['org'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** 53-bit string hash (cyrb53). Fast and good enough to notice that a value changed. */
function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed; let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/** Hash of a JSON value (undefined counts as null). Same result in the browser and on the server. */
export const hashValue = (v) => cyrb53(JSON.stringify(v === undefined ? null : v));

export const entityKey = (c, id) => `${c}|${id}`;

// ---- Reading entities out of a state object ----

const indexCache = new WeakMap();
/** id -> position, for an id-keyed list (cached per array; arrays are never mutated in place). */
function indexOf(list) {
  let m = indexCache.get(list);
  if (!m) {
    m = new Map();
    list.forEach((e, i) => { if (e && e.id != null) m.set(e.id, i); });
    indexCache.set(list, m);
  }
  return m;
}

/** The entity (or undefined) in `state`. */
export function getEntity(state, c, id) {
  if (!state) return undefined;
  if (c === 'items') return state.items?.[id];
  if (c === 'org') return state.org;
  if (c === 'prefs') return prefsOf(state);
  if (c === 'storage') return state.storage;
  const list = state[c];
  if (!Array.isArray(list)) return undefined;
  const i = indexOf(list).get(id);
  return i === undefined ? undefined : list[i];
}

/** The user's private part of the state, as one entity. Cached so it keeps its identity while unchanged. */
const prefsCache = new WeakMap();
function prefsOf(state) {
  const key = state.settings || state;
  let c = prefsCache.get(key);
  if (!c || c.recentSearches !== state.recentSearches) {
    c = { settings: state.settings, recentSearches: state.recentSearches };
    prefsCache.set(key, c);
  }
  return c;
}

// ---- Field-level diff and merge ----

/** Fields the server sets and browsers never send: a large file's content marker, and which contents were loaded. */
const LOCAL_ONLY = new Set(['_lazy', '_loaded']);
/** Fields of b that differ from a: { set, unset, base } (base: hash of a's value for each changed field). */
export function diffFields(a, b) {
  const set = {}; const unset = []; const base = {};
  let n = 0;
  for (const k of Object.keys(b)) {
    if (a[k] === b[k] || LOCAL_ONLY.has(k)) continue;
    if (b[k] === undefined) { if (a[k] !== undefined) { unset.push(k); base[k] = hashValue(a[k]); n++; } continue; }
    // Same contents rebuilt as a new object (e.g. `{ ...settings }`): not a change.
    if (isObj(b[k]) || Array.isArray(b[k])) { if (JSON.stringify(a[k]) === JSON.stringify(b[k])) continue; }
    set[k] = b[k]; base[k] = hashValue(a[k]); n++;
  }
  for (const k of Object.keys(a)) {
    if (k in b || a[k] === undefined || LOCAL_ONLY.has(k)) continue;
    unset.push(k); base[k] = hashValue(a[k]); n++;
  }
  return n ? { set, unset, base } : null;
}

/** Entity with `set` applied and `unset` fields removed. */
export function applyFields(entity, set = {}, unset = []) {
  const out = { ...entity, ...set };
  for (const k of unset) delete out[k];
  return out;
}

/**
 * Three-way merge of one entity. base: what both sides last agreed on; ours: local; theirs: the server's.
 * Fields we changed win; everything else comes from theirs. A deletion on the server wins (there is nothing
 * left to change); a local deletion stays pending (the server decides when it arrives).
 */
export function mergeEntity(base, ours, theirs) {
  if (ours === base) return theirs;
  if (theirs === base) return ours;
  if (theirs == null) return theirs;
  if (ours == null) return ours;
  if (base == null || !isObj(ours) || !isObj(theirs) || !isObj(base)) return ours;
  const out = { ...theirs };
  for (const k of new Set([...Object.keys(base), ...Object.keys(ours)])) {
    if (ours[k] === base[k]) continue;
    if (ours[k] === undefined) delete out[k];
    else out[k] = ours[k];
  }
  return out;
}

/**
 * Fields both sides changed, to different values, since `base` (what mergeEntity would settle for "ours" without
 * anyone noticing). quiet: fields not counted (bookkeeping like modifiedAt).
 */
export function fieldClashes(base, ours, theirs, quiet = null) {
  if (!isObj(base) || !isObj(ours) || !isObj(theirs) || ours === base || theirs === base) return [];
  const out = [];
  for (const k of new Set([...Object.keys(base), ...Object.keys(ours)])) {
    if (ours[k] === base[k] || LOCAL_ONLY.has(k) || quiet?.has(k)) continue;
    const hb = hashValue(base[k]); const ho = hashValue(ours[k]); const ht = hashValue(theirs[k]);
    if (ho !== hb && ht !== hb && ht !== ho) out.push(k);
  }
  return out;
}

/** A version's contents, which the server keeps apart from the item (the version then says `stored: true`). */
export const VERSION_HEAVY = ['content', 'html', 'book', 'deck', 'sheet', 'slides', 'dataUrl'];
/**
 * A field's value as the server keeps it after taking it from a browser: a version list's contents move out of
 * the item (see externalize, server/lib/workspace.js); other fields stay as sent.
 */
export function asStored(field, value) {
  if (field !== 'versions' || !Array.isArray(value)) return value;
  let changed = false;
  const out = value.map((v) => {
    if (!isObj(v) || typeof v.id !== 'string' || !VERSION_HEAVY.some((f) => v[f] !== undefined && v[f] !== null)) return v;
    changed = true;
    const light = { ...v, stored: true };
    for (const f of VERSION_HEAVY) delete light[f];
    return light;
  });
  return changed ? out : value;
}
/** Fields whose stored form can differ from what was sent (asStored). */
export const STORED_FORM_FIELDS = ['versions'];
/** Is `theirs` the value this side sent for `field` coming back (as sent, or as the server stores it)? */
export function isEcho(field, sent, theirs) {
  const ht = hashValue(theirs);
  return hashValue(sent) === ht || (STORED_FORM_FIELDS.includes(field) && hashValue(asStored(field, sent)) === ht);
}

// ---- Diffing two states into operations ----

function diffMap(c, a = {}, b = {}, ops) {
  if (a === b) return;
  for (const id of Object.keys(b)) {
    const x = a[id]; const y = b[id];
    if (x === y) continue;
    if (x === undefined) { ops.push({ c, id, op: 'put', v: y }); continue; }
    const d = diffFields(x, y);
    if (d) ops.push({ c, id, op: 'patch', ...d });
  }
  for (const id of Object.keys(a)) if (!(id in b)) ops.push({ c, id, op: 'del', base: hashValue(a[id]), ...(c === 'items' ? { meta: delMeta(a[id]) } : {}) });
}
/**
 * What a permanent delete was decided on: whether the item was in Trash (and since when), its version, name and
 * place. The server refuses the delete as a conflict when any of it changed since (e.g. someone restored it).
 */
export const delMeta = (it) => hashValue([!!it?.trashed, it?.trashedAt ?? null, it?.version || 1, it?.name ?? null, it?.parentId ?? null]);

function diffList(c, a = [], b = [], ops) {
  if (a === b || !Array.isArray(a) || !Array.isArray(b)) return;
  const ai = indexOf(a); const bi = indexOf(b);
  // New entries go where this side put them: lists kept newest-first get them at the front.
  const added = b.filter((e) => e && e.id != null && !ai.has(e.id));
  const front = added.length > 0 && b.indexOf(added[0]) === 0 && b.length > added.length;
  for (const e of b) {
    if (!e || e.id == null) continue;
    const i = ai.get(e.id);
    if (i === undefined) { ops.push({ c, id: e.id, op: 'put', v: e, pos: front ? 'front' : 'back' }); continue; }
    if (a[i] === e) continue;
    const d = diffFields(a[i], e);
    if (d) ops.push({ c, id: e.id, op: 'patch', ...d });
  }
  for (const e of a) if (e && e.id != null && !bi.has(e.id)) ops.push({ c, id: e.id, op: 'del', base: hashValue(e) });
}

/**
 * Operations that turn `base` into `ours` (see the top of this file). `meId` names the prefs entity.
 * Front-inserted list entries are listed newest-last so the server can prepend them one by one.
 */
export function diffState(base, ours, meId) {
  const ops = [];
  if (!base || !ours || base === ours) return ops;
  for (const c of MAP_COLLECTIONS) diffMap(c, base[c], ours[c], ops);
  for (const c of LIST_COLLECTIONS) {
    const start = ops.length;
    diffList(c, base[c], ours[c], ops);
    // Prepending entries one at a time reverses them: send front entries oldest-first.
    const mine = ops.slice(start);
    const fronts = mine.filter((o) => o.pos === 'front').reverse();
    if (fronts.length > 1) { let k = 0; for (let i = start; i < ops.length; i++) if (ops[i].pos === 'front') ops[i] = fronts[k++]; }
  }
  for (const c of SINGLETONS) {
    if (base[c] !== ours[c] && isObj(base[c]) && isObj(ours[c])) {
      const d = diffFields(base[c], ours[c]);
      if (d) ops.push({ c, id: c, op: 'patch', ...d });
    }
  }
  const pa = prefsOf(base); const pb = prefsOf(ours);
  if (pa !== pb && meId) {
    const d = diffFields(pa, pb);
    if (d) ops.push({ c: 'prefs', id: meId, op: 'patch', ...d });
  }
  return ops;
}

// ---- Applying server changes to a state ----

/**
 * New state with each change applied: { c, id, v, pos } (v null = remove). Unchanged collections keep their
 * identity. Unknown collections are ignored.
 */
export function applyChanges(state, changes) {
  if (!changes?.length) return state;
  const out = { ...state };
  const byColl = new Map();
  for (const ch of changes) {
    if (!byColl.has(ch.c)) byColl.set(ch.c, []);
    byColl.get(ch.c).push(ch);
  }
  for (const [c, list] of byColl) {
    if (c === 'items') {
      const items = { ...(out.items || {}) };
      for (const ch of list) {
        if (ch.patch) {
          // Only the fields that changed (e.g. a document's content while it's being edited), for an item this copy
          // already has: the item's big parts (version history…) aren't sent again.
          const cur = items[ch.id];
          if (!cur) continue;
          const next = { ...cur, ...(ch.patch.set || {}) };
          for (const f of ch.patch.unset || []) delete next[f];
          items[ch.id] = next;
        } else if (ch.v == null) delete items[ch.id];
        else items[ch.id] = ch.v;
      }
      out.items = items;
    } else if (c === 'org') {
      const last = list[list.length - 1];
      if (last.v) out.org = last.v;
    } else if (c === 'storage') {
      // The signed-in person's storage figures, worked out by the server (never sent from here).
      const last = list[list.length - 1];
      if (last.v) out.storage = last.v;
    } else if (c === 'prefs') {
      const last = list[list.length - 1];
      if (last.v) {
        if ('settings' in last.v) out.settings = last.v.settings;
        if ('recentSearches' in last.v) out.recentSearches = last.v.recentSearches;
      }
    } else if (LIST_COLLECTIONS.includes(c)) {
      let arr = [...(out[c] || [])];
      let idx = new Map(arr.map((e, i) => [e?.id, i]));
      const front = []; const back = [];
      let removed = false;
      for (const ch of list) {
        const i = idx.get(ch.id);
        if (ch.v == null) { if (i !== undefined) { arr[i] = undefined; removed = true; idx.delete(ch.id); } continue; }
        if (i !== undefined) arr[i] = ch.v;
        else {
          (ch.pos === 'front' ? front : back).push(ch.v);
          idx.set(ch.id, -1);
        }
      }
      if (removed) arr = arr.filter((e) => e !== undefined);
      // Front entries arrive oldest-first; each goes in front of the previous one.
      out[c] = [...front.reverse(), ...arr, ...back];
      idx = null;
    }
  }
  return out;
}

/** Every entity key whose value differs between two states (by reference). */
export function changedKeys(a, b, meId) {
  const keys = [];
  if (a === b) return keys;
  for (const c of MAP_COLLECTIONS) {
    const x = a?.[c] || {}; const y = b?.[c] || {};
    if (x === y) continue;
    for (const id of new Set([...Object.keys(x), ...Object.keys(y)])) if (x[id] !== y[id]) keys.push([c, id]);
  }
  for (const c of LIST_COLLECTIONS) {
    const x = a?.[c] || []; const y = b?.[c] || [];
    if (x === y) continue;
    const ids = new Set([...x.map((e) => e?.id), ...y.map((e) => e?.id)]);
    for (const id of ids) if (id != null && getEntity(a, c, id) !== getEntity(b, c, id)) keys.push([c, id]);
  }
  if (a?.org !== b?.org) keys.push(['org', 'org']);
  if (prefsOf(a || {}) !== prefsOf(b || {})) keys.push(['prefs', meId]);
  if (a?.storage !== b?.storage) keys.push(['storage', meId]);
  return keys;
}

/**
 * Move `ours` onto a new server state: base -> newBase changed on the server, ours -> base are local changes
 * not yet confirmed. Returns ours with the server's changes merged in (field by field).
 */
export function rebase(base, ours, newBase, meId) {
  if (ours === base) return newBase;
  const keys = changedKeys(base, newBase, meId);
  if (!keys.length) return ours;
  const changes = [];
  for (const [c, id] of keys) {
    const b = getEntity(base, c, id); const o = getEntity(ours, c, id); const t = getEntity(newBase, c, id);
    const m = mergeEntity(b, o, t);
    if (m === o) continue;
    // A list entry that's new to us goes where the server put it.
    let pos;
    if (LIST_COLLECTIONS.includes(c) && o === undefined && m != null) {
      const list = newBase[c] || [];
      pos = list.length && indexOf(list).get(id) < list.length / 2 ? 'front' : 'back';
    }
    changes.push({ c, id, v: m === undefined ? null : m, pos });
  }
  return applyChanges(ours, changes);
}

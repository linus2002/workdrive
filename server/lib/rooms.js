/**
 * Live co-editing rooms: one per file that someone has open in an editor.
 *
 * A room holds the file's content (for now: a workbook) in memory and numbers every accepted change (seq). Each
 * browser sends its changes with the seq it had seen (`base`); the room moves them past structural changes that
 * arrived in between (inserted / deleted rows and columns, deleted sheets — see src/sheet/collab.js), applies
 * them, and relays them to everyone else in the room over their live-update stream. Cursor positions
 * (presence) are relayed the same way and never stored.
 *
 * The content is written back to the file every few seconds (so the file list, previews and search follow), and
 * an automatic version is kept at most every 10 minutes of editing (Version history). Saving follows the same rules
 * as any other change to a file (storage quota, size limits, checkout, legal hold); when it fails, everyone in the
 * room is told (a 'status' event) and it is tried again.
 */
import { applyOps as applyBookOps, transformOps as transformBookOps, ensureSheetIds, copyBook, MACROS as BOOK_MACROS } from '../../src/sheet/collab.js';
import { applyDeckOps } from '../../src/slides/collab.js';
import { applyDocOps, docHtml } from '../../src/editor/docCollab.js';
import { accessOf, canEdit, blocksPermanentDelete } from '../../src/store/selectors.js';
import { trimVersions } from '../../src/data/versionTrim.js';
import { itemSizeProblem, MAX_FIELD_BYTES } from './validate.js';
import { hashValue } from '../../src/data/sync/core.js';
import { usageKey } from './workspace.js';

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW_TAGS = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'noscript']);
/** Just past the '>' of the tag that starts at `i` (quoted attribute values may hold '>'); -1 when it isn't closed. */
function tagEnd(html, i) {
  for (let j = i + 1; j < html.length; j++) {
    const ch = html[j];
    if (ch === '"' || ch === "'") { const q = html.indexOf(ch, j + 1); if (q < 0) return -1; j = q; } else if (ch === '>') return j + 1;
  }
  return -1;
}
/**
 * A document's stored HTML as live content ({ head, blocks }), when a live room wrote it (docHtml: the page setup
 * tag, then top-level blocks that each carry a unique data-bid). A room then opens from the file as saved, never
 * from an old copy kept by someone's browser. null when the HTML isn't in that form (never edited live): the first
 * editor's browser splits it into blocks then (src/editor/docLive.js htmlToDocContent).
 */
export function parseDocHtml(html) {
  if (typeof html !== 'string' || !html.startsWith('<div class="wd-doc"') || !html.endsWith('</div>')) return null;
  const headEnd = tagEnd(html, 0);
  if (headEnd < 0) return null;
  const head = html.slice(0, headEnd);
  const end = html.length - '</div>'.length;
  const blocks = []; const ids = new Set();
  let i = headEnd;
  while (i < end) {
    const ch = html[i];
    if (ch === ' ' || ch === '\n' || ch === '\r' || ch === '\t') { i++; continue; }
    if (ch !== '<') return null; // text outside any block
    if (html.startsWith('<!--', i)) { const c = html.indexOf('-->', i + 4); if (c < 0 || c >= end) return null; i = c + 3; continue; }
    const name = /^<([a-zA-Z][\w-]*)/.exec(html.slice(i, i + 40))?.[1]?.toLowerCase();
    if (!name) return null;
    const open = tagEnd(html, i);
    if (open < 0 || open > end) return null;
    const bid = /\sdata-bid="([^"]*)"/.exec(html.slice(i, open))?.[1];
    if (!bid || !/^[\w-]{1,40}$/.test(bid) || ids.has(bid)) return null;
    ids.add(bid);
    let j = open;
    if (!VOID_TAGS.has(name) && html[open - 2] !== '/') {
      // The matching end tag: nested elements counted, comments and raw-text elements skipped.
      let depth = 1;
      while (depth > 0) {
        const lt = html.indexOf('<', j);
        if (lt < 0 || lt >= end) return null;
        if (html.startsWith('<!--', lt)) { const c = html.indexOf('-->', lt + 4); if (c < 0) return null; j = c + 3; continue; }
        const n = /^<\/?([a-zA-Z][\w-]*)/.exec(html.slice(lt, lt + 40))?.[1]?.toLowerCase();
        if (!n) { j = lt + 1; continue; } // a '<' in text
        const e = tagEnd(html, lt);
        if (e < 0) return null;
        if (html[lt + 1] === '/') depth -= 1;
        else if (RAW_TAGS.has(n)) { const c = html.slice(e, end).toLowerCase().indexOf(`</${n}`); if (c < 0) return null; j = e + c; continue; } else if (!VOID_TAGS.has(n) && html[e - 2] !== '/') depth += 1;
        j = e;
      }
    }
    blocks.push({ id: bid, html: html.slice(i, j) });
    i = j;
  }
  return blocks.length ? { head, blocks } : null;
}

const ENTITIES = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** The distinct words of a document's text (tags, scripts and styles left out, entities read). */
function wordsOf(html) {
  const text = String(html)
    .replace(/<(script|style|title|textarea|xmp|noscript)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? ' ';
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      try { return String.fromCodePoint(n); } catch { return ' '; }
    });
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 1));
}
/**
 * Does a document's first live copy (made in a browser from the stored HTML) still say what the stored document
 * says? Made from it, it holds the same words (the browser only tidies the markup); a copy made from something else
 * (a browser's copy without the text, placeholder text, an older version) doesn't. A little slack for what tidying
 * may drop. A stored document without words (empty, or pictures only) takes any copy. Exported for tests.
 */
export function sameWords(storedHtml, seedHtml) {
  if (typeof storedHtml !== 'string' || !storedHtml) return true;
  const was = wordsOf(storedHtml);
  if (!was.size) return true;
  const now = wordsOf(seedHtml);
  let kept = 0;
  for (const w of was) if (now.has(w)) kept += 1;
  let added = 0;
  for (const w of now) if (!was.has(w)) added += 1;
  return kept >= was.size * 0.9 && added <= Math.max(2, now.size * 0.1);
}

// Each kind: how its content is read from the file (load: null = the first editor provides it), written back
// (save), and changed (apply, transform). snapshot: a cheap copy to go back to if changes fail half-way (never a
// copy of the whole content per change). size: the saved size, worked out cheaply (null: estimated, see ops()).
const clone = (v) => JSON.parse(JSON.stringify(v));
const KINDS = {
  book: {
    field: 'book',
    load: (it) => (it.book ? clone(it.book) : null),
    save: (c) => ({ book: c }),
    prepare: (c) => ensureSheetIds(c),
    apply: (c, ops) => applyBookOps(c, ops),
    transform: (ops, past) => transformBookOps(ops, past),
    hasMacros: (ops) => ops.some((o) => BOOK_MACROS.has(o.t)),
    // A copy to go back to if changes fail half-way: rows are copied, cell text shared (fast on big workbooks).
    snapshot: (c) => copyBook(c),
    size: null,
  },
  // Presentations: slides and shapes have ids, so changes never need moving past each other.
  deck: {
    field: 'deck',
    load: (it) => (it.deck ? clone(it.deck) : null),
    save: (c) => ({ deck: c }),
    prepare: (c) => c,
    apply: (c, ops) => applyDeckOps(c, ops),
    transform: (ops) => ops,
    hasMacros: () => false,
    // Changes replace shapes (never change one in place) and change deck fields, slides and their lists: copied.
    snapshot: (c) => ({ ...c, slides: (c.slides || []).map((s) => (Array.isArray(s?.shapes) ? { ...s, shapes: s.shapes.slice() } : { ...s })) }),
    size: null,
  },
  // Documents: stored as HTML (each paragraph carries its block id) and read back into blocks when a room opens
  // (parseDocHtml); HTML never edited live is split into blocks by the first editor's browser. Written back as HTML.
  doc: {
    field: 'html',
    load: (it) => parseDocHtml(it.html),
    save: (c) => ({ html: docHtml(c) }),
    prepare: (c) => (c && typeof c.head === 'string' && Array.isArray(c.blocks) ? { head: c.head, blocks: c.blocks.filter((b) => b && typeof b.id === 'string').map((b) => ({ id: b.id, html: String(b.html ?? '') })) } : null),
    apply: (c, ops) => applyDocOps(c, ops),
    transform: (ops) => ops,
    hasMacros: () => false,
    // Changes replace blocks (never change one in place): a copy of the list is enough.
    snapshot: (c) => ({ head: c.head, blocks: c.blocks.slice() }),
    // The saved HTML's length, without writing it out.
    size: (c) => { let n = c.head.length + 6; for (const b of c.blocks) n += b.html.length; return n; },
  },
};
const LOG_MAX = 1000; // changes kept for moving late ones past; older bases must rejoin
const LOG_MAX_BYTES = 8 * 1024 * 1024;
// A file's content may be as large as one field of an item (lib/validate.js), so what a room holds can be saved. A
// batch making the content larger than this is refused (413, code 'too_large'); one making it smaller always goes
// through (removing pictures from a file that is too large).
export const MAX_CONTENT_BYTES = MAX_FIELD_BYTES;
const PERSIST_MS = 3000;
const VERSION_EVERY_MS = 10 * 60 * 1000;
const MAX_VERSIONS = 25;
// Changes per batch. Browsers send bigger edits (a sort, a long fill) in several batches (src/data/sync/room.js).
const MAX_OPS = 20000;
const MEDIA_RE = /wdmedia:([\w-]+)/g;
// Bounds on who is in rooms (each member is memory, and every change and cursor is sent to each): open files per
// live connection (a browser tab: one editor, a few previews; generous for a tab whose "leave" got lost), people
// per room, and joins per connection per minute.
export const MEMBERS_PER_CONN = 20;
export const MEMBERS_PER_ROOM = 200;
export const JOINS_PER_MINUTE = 30;
// Failed saves after which a room nobody has open any more is let go (its unsaved edits are lost, and logged):
// content that doesn't fit the storage quota, the server's memory for contents or the size limit can't be saved
// by trying again, and must not stay in memory for ever. Other failures (disk full, database busy) usually pass:
// those are tried for about an hour.
export const IDLE_FAILED_SAVES = 5;
export const IDLE_FAILED_SAVES_DISK = 60;

export class RoomError extends Error {
  constructor(msg, status = 400, extra = {}) { super(msg); this.status = status; this.extra = extra; }
}
/** Saving the room's content was refused: code 'quota' | 'too_large' (anything else thrown counts as 'disk'). */
class SaveError extends Error {
  constructor(msg, code) { super(msg); this.code = code; }
}

/** The kind of live document a file is, from its extension (never chosen by whoever opens it first). */
const KIND_OF_EXT = { xlsx: 'book', xls: 'book', csv: 'book', pptx: 'deck', ppt: 'deck', docx: 'doc', doc: 'doc' };
export const kindOf = (it) => KIND_OF_EXT[String(it?.ext || '').toLowerCase()] || null;
const isTrashedUp = (items, it) => { for (let cur = it, n = 0; cur && n < 100; cur = items[cur.parentId], n++) if (cur.trashed) return true; return false; };
/**
 * What a browser's copy of a file was made from: it changes whenever the file is saved. A browser gives a room
 * content (seed) only together with the revision it was made from, so an old copy can't be saved over newer work.
 */
export const revOf = (it) => (it ? `${it.version || 1}.${it.modifiedAt || 0}` : null);
let epochN = 0;

/**
 * ws: the Workspace; send(connId, data): deliver a 'room' event to one live connection; changed(): items changed
 * (broadcast them); bytesSuperseded(itemId, oldNo, droppedKeys): the file's stored bytes became version oldNo
 * (null: unchanged) and these version keys left the history. Members are keyed by connection and the browser's own id for that open file (`cid`).
 * closeMs: how long a room nobody has open is kept (a reload rejoins), and how often its unsaved edits are retried then.
 */
export function createRooms({ ws, send, changed, bytesSuperseded = () => {}, log = console, closeMs = 30000 }) {
  const rooms = new Map(); // itemId -> room
  const joins = new Map(); // connection -> times of its recent joins (see JOINS_PER_MINUTE)

  const access = (userId, itemId) => {
    const it = ws.items[itemId];
    if (!it || isTrashedUp(ws.items, it)) return 'none';
    return accessOf(ws.stateFor(userId), it);
  };
  /** Checked out by someone else ('locked') or under a legal hold ('legal_hold'): nothing may be saved for this person. */
  const blockOf = (userId, itemId) => {
    const it = ws.items[itemId];
    if (it?.lock && it.lock.by !== userId) return 'locked';
    if (userId && blocksPermanentDelete(ws.stateFor(userId), itemId)) return 'legal_hold';
    return null;
  };
  /** Who has the file checked out and whether a legal hold covers it (to notice either changing). */
  const lockState = (it) => `${it.lock?.by || ''}|${blocksPermanentDelete(ws.stateFor(it.ownerId), it.id) ? 'held' : ''}`;
  /**
   * Why this person can't change the file live (a RoomError), or null when they can: edit access, and the file isn't
   * checked out by someone else or under a legal hold (held contents can't be rewritten, the same rule as for
   * changes sent any other way).
   */
  const whyNot = (userId, itemId, a = access(userId, itemId)) => {
    if (!canEdit(a)) return new RoomError('You can’t edit this file', 403, { code: 'access' });
    const b = blockOf(userId, itemId);
    if (b === 'locked') return new RoomError('Someone else has checked this file out. You can edit it once they check it in.', 403, { code: 'locked' });
    if (b === 'legal_hold') return new RoomError('This file is under a legal hold and can’t be changed', 403, { code: 'legal_hold' });
    return null;
  };
  /** Why this person may only look ('access' | 'locked' | 'legal_hold'), or null. */
  const readOnlyReason = (userId, itemId, a) => whyNot(userId, itemId, a)?.extra?.code || null;
  const mustEdit = (userId, itemId) => { const e = whyNot(userId, itemId); if (e) throw e; };
  const keyOf = (conn, cid) => `${conn}|${cid || ''}`;
  const mediaIn = (text, into) => { if (text.includes('wdmedia:')) for (const m of text.matchAll(MEDIA_RE)) into.add(m[1]); };

  function open(itemId, kind) {
    const it = ws.items[itemId];
    if (!it) throw new RoomError('This file no longer exists', 404);
    const want = kindOf(it);
    if (!want) throw new RoomError('This kind of file can’t be edited live', 400);
    if (kind !== want) throw new RoomError('This file is a different kind of document', 400);
    let room = rooms.get(itemId);
    if (room) return room;
    const k = KINDS[want];
    const loaded = k.load(it);
    const content = loaded ? k.prepare(loaded) : null;
    room = {
      itemId, kind: want, k, content, seq: 0, epoch: `e${Date.now().toString(36)}${(++epochN).toString(36)}`, bids: new Map(), log: [], members: new Map(),
      dirty: false, timer: null, lastBy: null, derived: null, closeTimer: null, savedRef: it[k.field],
      editors: new Set(), // whose changes are waiting to be saved
      growth: 0, // bytes of changes since the size was last measured (kinds without a size())
      saveError: null, // why the last save failed ('disk' | 'quota' | 'too_large'), told to everyone in the room
      media: new Set(), // presentation media the content refers to (see usesMedia)
      block: lockState(it),
      loads: ws.loads, // which load of the workspace savedRef is from (see recheck)
      stored: storedSize(want, it), // size of the content as stored in the file now (see unsaved)
      unsaved: 0, // how much larger the content is than what's stored: memory beyond the stored contents
    };
    if (content && want === 'deck') mediaIn(JSON.stringify(content), room.media);
    rooms.set(itemId, room);
    return room;
  }

  const relay = (room, fromKey, data) => {
    for (const [k, m] of room.members) if (k !== fromKey) send(m.conn, { itemId: room.itemId, ...data });
  };
  const membersOf = (room) => [...room.members.values()].map((m) => ({ conn: m.conn, cid: m.cid, userId: m.userId, cursor: m.cursor || null }));

  function member(room, conn, cid, userId) {
    const m = room.members.get(keyOf(conn, cid));
    if (!m || m.userId !== userId) throw new RoomError('Open the file again', 409, { rejoin: true });
    return m;
  }

  /** The content's size as saved: exact for kinds that can tell cheaply, otherwise as last measured plus what came since. */
  const sizeNow = (room) => {
    if (room.k.size) return room.k.size(room.content);
    if (room.bytes == null) { room.bytes = JSON.stringify(room.content).length; room.growth = 0; }
    return room.bytes + room.growth;
  };
  /** Edits held here beyond what is stored: counted with the server's contents (see Workspace.checkContent). */
  const setUnsaved = (room, size) => { room.unsaved = room.content ? Math.max(0, size - room.stored) : 0; };
  ws.liveContent = (exceptItemId = null) => {
    let n = 0;
    for (const r of rooms.values()) if (r.itemId !== exceptItemId) n += r.unsaved || 0;
    return n;
  };
  /** The same for the files of one place (a usageKey: someone's My Folders, a team folder). */
  ws.liveContentAt = (key, exceptItemId = null) => {
    if (!key) return 0;
    let n = 0;
    for (const r of rooms.values()) {
      if (r.itemId === exceptItemId || !r.unsaved) continue;
      const it = ws.items[r.itemId];
      if (it && usageKey(it) === key) n += r.unsaved;
    }
    return n;
  };
  /**
   * Refuse a change that makes the content `before` -> `after` (a RoomError) when saving it would take the file's
   * place over its storage quota (with the other unsaved live edits there), or the server's contents over what it
   * keeps in memory: as for changes sent any other way, refused when sent, not found out when saving. Changes that
   * don't make it larger always go through. quota false: only the memory (a first copy, never saved by itself).
   */
  const mustFit = (room, before, after, quota = true) => {
    if (!(after > before)) return;
    const it = ws.items[room.itemId];
    if (!it) return;
    const grows = after - room.stored;
    if (quota && grows > 0) {
      const key = usageKey(it);
      let others = 0;
      for (const r of rooms.values()) if (r !== room && r.unsaved && ws.items[r.itemId] && usageKey(ws.items[r.itemId]) === key) others += r.unsaved;
      try { ws.checkQuota(it, grows + others); } catch (e) { throw new RoomError(e.message, 413, { code: 'quota' }); }
    }
    const adding = Math.max(0, after - room.stored) - Math.max(0, before - room.stored);
    try { ws.checkContentRoom?.(adding, undefined, usageKey(it)); } catch (e) { throw new RoomError(e.message, e.status || 507, { code: 'content_full' }); }
  };
  const measure = (room) => { room.bytes = JSON.stringify(room.content).length; room.growth = 0; room.measuredAt = Date.now(); return room.bytes; };

  /** Tell everyone in the room whether saving works (saveError: null once it does again). */
  const setSaveError = (room, code) => {
    if (room.saveError === code) return;
    room.saveError = code;
    relay(room, null, { type: 'status', saveError: code });
  };

  /**
   * Write the content back to the file. If writing fails (disk full, database busy, storage quota) nothing is lost:
   * the room keeps the content, stays marked unsaved, tells its members, and tries again shortly, instead of the
   * error stopping the server. Content too large to save waits for the next change (that may make it smaller).
   */
  function persist(room, force = false) {
    try { persistNow(room, force); } catch (e) {
      room.dirty = true;
      room.failures = (room.failures || 0) + 1;
      const code = e instanceof SaveError ? e.code : 'disk';
      log.error?.(`Couldn't save live edits to ${room.itemId} (attempt ${room.failures}, ${code}): ${e?.message || e}`);
      setSaveError(room, code);
      clearTimeout(room.timer);
      room.timer = null;
      if (code !== 'too_large') {
        room.timer = setTimeout(() => { room.timer = null; persist(room); }, Math.min(60000, 5000 * room.failures));
        room.timer.unref?.();
      }
      return false;
    }
    room.failures = 0;
    if (rooms.get(room.itemId) === room) setSaveError(room, null);
    return true;
  }
  /**
   * Write the content back to the file (and keep a version now and then), checked like any other change to it: the
   * changes waiting are from people who still may change the file (not checked out by someone else meanwhile, no
   * legal hold; `force`: they were made before that happened), it isn't too large, and it fits the storage quota.
   */
  function persistNow(room, force = false) {
    clearTimeout(room.timer);
    room.timer = null;
    if (!room.dirty || !room.content || rooms.get(room.itemId) !== room) return;
    const cur = ws.items[room.itemId];
    if (!cur) return;
    if (!force) {
      const who = room.editors.size ? [...room.editors] : [room.lastBy || cur.ownerId];
      for (const u of who) {
        const b = blockOf(u, room.itemId);
        if (!b) continue;
        // Checked out by someone else or put under a legal hold after these changes were made (and not saved in
        // time): they can't be written now. Everyone opens the file again, read-only for those it's closed to.
        log.warn?.(`Live edits to ${room.itemId} weren't saved: the file is ${b === 'locked' ? 'checked out by someone else' : 'under a legal hold'}`);
        room.dirty = false;
        discard(room, 'reload', { reason: b });
        return;
      }
    }
    const field = room.k.field;
    // The copy saved: for documents the HTML itself; otherwise a copy (the room goes on changing its own).
    let saved; let bytes;
    if (field === 'html') { saved = room.k.save(room.content); bytes = saved.html.length; } else {
      const text = JSON.stringify(room.content);
      bytes = text.length;
      saved = room.k.save(JSON.parse(text));
    }
    room.bytes = bytes; room.growth = 0; room.measuredAt = Date.now();
    if (bytes > MAX_CONTENT_BYTES) throw new SaveError('This file is too large to save', 'too_large');
    const by = room.lastBy;
    const derived = room.derived || {};
    // The file's stored bytes (an uploaded .xlsx/.docx/.pptx) no longer match what was edited live: they become
    // the previous version (kept), and the file no longer has bytes of its own — so downloads are made from the
    // edited content (the item's `_bytes` stops listing the item's own key).
    const hasBytes = !!ws.bytesOf(room.itemId)[room.itemId];
    let supersededNo = null; let droppedKeys = [];
    room.dirty = false;
    let next;
    try {
      next = ws.patchItem(room.itemId, (it) => {
        const now = Date.now();
        const base = { ...it, ...saved, modifiedAt: now, modifiedBy: by || it.modifiedBy, ...derived };
        // The size counted against storage is worked out here, never taken from the browser alone (it may say
        // more: the size of the Word / Excel file a download makes).
        base.size = Math.max(Number(derived.size) || 0, bytes);
        // An automatic version: the content as it was when this round of editing started. `light`: without a copy
        // of the content (only the stored bytes, moved there: they take no more room), for when a full copy doesn't
        // fit the storage quota.
        const withVersion = (light) => {
          const v = {
            id: `v_${now.toString(36)}`, no: it.version || 1, at: it.modifiedAt, by: it.modifiedBy || it.ownerId, size: it.size, note: '',
            content: light ? null : it.content ?? null, html: light ? null : it.html || null, book: light ? null : it.book || null,
            deck: light ? null : it.deck || null, sheet: light ? null : it.sheet || null, slides: light ? null : it.slides || null,
            dataUrl: null, mime: it.mime || null, hasBlob: hasBytes, auto: true,
          };
          const keep = ws.org?.policies?.maxVersions || MAX_VERSIONS;
          const all = [v, ...(Array.isArray(it.versions) ? it.versions : [])];
          const { kept, dropped } = trimVersions(all, keep);
          return { n: { ...base, version: (it.version || 1) + 1, versions: kept, autoVersionAt: now }, dropped };
        };
        // The same limits as any other change to the file (Admin Console quotas, field and item sizes).
        const check = (n) => {
          const big = itemSizeProblem(n, [field, 'sheet', 'content', 'slides']);
          if (big) throw new SaveError(big, 'too_large');
          try { ws.checkContent?.(it, n); } catch (e) { throw new SaveError(e.message, e.extra?.code === 'too_large' ? 'too_large' : 'quota'); }
          try { ws.checkQuota(n, ws.sizeOf(n) - (ws.counted?.get(it.id) || 0)); } catch (e) { throw new SaveError(e.message, 'quota'); }
          return n;
        };
        const since = it.autoVersionAt || 0;
        if (!(hasBytes || (it[field] && now - since >= VERSION_EVERY_MS))) return check(base);
        const tries = hasBytes ? [false, true] : [false, null];
        for (let i = 0; i < tries.length; i++) {
          const light = tries[i];
          // Last try without a version at all: the edits themselves were accepted (they fit when sent, see
          // mustFit), so they are saved even when the automatic copy of the earlier content doesn't fit too.
          if (light === null) {
            log.warn?.(`Live edits to ${it.id} were saved without an automatic version: it doesn't fit the storage quota`);
            return check({ ...base, autoVersionAt: now }); // (tried again after VERSION_EVERY_MS, not at every save)
          }
          const { n, dropped } = withVersion(light);
          try { check(n); } catch (e) {
            if (!(e instanceof SaveError) || e.code !== 'quota' || i === tries.length - 1) throw e;
            continue;
          }
          if (light) log.warn?.(`Live edits to ${it.id} were saved with an automatic version of its stored bytes only: a copy of the content doesn't fit the storage quota`);
          droppedKeys = dropped.filter((x) => Number.isInteger(x?.no)).map((x) => `${it.id}@v${x.no}`);
          if (hasBytes) supersededNo = it.version || 1;
          return n;
        }
        return check(base);
      });
    } catch (e) { room.dirty = true; throw e; }
    room.editors.clear();
    if (next) { room.savedRef = next[field]; room.loads = ws.loads; room.stored = bytes; room.unsaved = 0; }
    if (supersededNo != null || droppedKeys.length) bytesSuperseded(room.itemId, supersededNo, droppedKeys);
    changed();
  }
  const schedule = (room) => {
    room.dirty = true;
    if (!room.timer) room.timer = setTimeout(() => { room.timer = null; persist(room); }, PERSIST_MS);
  };

  /** Drop a room for good (its file changed from outside, or was deleted): everyone in it opens the file again. */
  function discard(room, type, extra = {}) {
    clearTimeout(room.timer); clearTimeout(room.closeTimer);
    rooms.delete(room.itemId);
    for (const m of room.members.values()) send(m.conn, { itemId: room.itemId, type, ...extra });
    room.members.clear();
  }

  function leave(conn, cid, itemId) {
    const room = rooms.get(itemId);
    const key = keyOf(conn, cid);
    if (!room || !room.members.delete(key)) return;
    relay(room, key, { type: 'leave', conn, cid });
    if (!room.members.size) {
      persist(room);
      // Keep it a moment (a reload rejoins), then let it go. Edits that couldn't be saved yet are tried again, but
      // not for ever (see IDLE_FAILED_SAVES): nobody has the file open to keep them.
      const close = () => {
        if (room.members.size || rooms.get(itemId) !== room) return;
        if (persist(room) && !room.dirty) { rooms.delete(itemId); return; }
        const most = room.saveError === 'disk' ? IDLE_FAILED_SAVES_DISK : IDLE_FAILED_SAVES;
        if ((room.failures || 0) >= most) {
          log.error?.(`Gave up saving live edits to ${room.itemId} after ${room.failures} attempts (${room.saveError}): nobody has it open. ${room.unsaved || 0} bytes of unsaved changes were dropped; the file keeps what was saved last.`);
          discard(room, 'closed');
          return;
        }
        room.closeTimer = setTimeout(close, closeMs); room.closeTimer.unref?.();
      };
      room.closeTimer = setTimeout(close, closeMs);
      room.closeTimer.unref?.();
    }
  }

  return {
    /**
     * Join the room of a file. Returns its content (null: not created yet, the editor seeds it), its epoch, and
     * who's there. With `since` and the same `epoch` (a browser coming back after a dropped connection), returns
     * the changes after `since` instead (`catchup`), so its waiting edits can move past them. Also: `rev` (the
     * file's revision, given back with a seed), `saveError` (saving is failing: 'disk' | 'quota' | 'too_large') and
     * `readOnly` (why this person may only look: 'access' | 'locked' | 'legal_hold').
     */
    join(conn, cid, userId, itemId, kind, since = null, epoch = null) {
      const a = access(userId, itemId);
      if (a === 'none') throw new RoomError('You don’t have access to this file', 403);
      const key = keyOf(conn, cid);
      const already = rooms.get(itemId)?.members.get(key);
      if (!already) {
        // Joining again (same connection, same open file) is always fine; new members are bounded (see MEMBERS_PER_CONN).
        const now = Date.now();
        const recent = (joins.get(conn) || []).filter((t) => now - t < 60000);
        if (recent.length >= JOINS_PER_MINUTE) throw new RoomError('Too many files opened at once. Try again in a minute.', 429, { code: 'busy' });
        recent.push(now); joins.set(conn, recent);
        let mine = 0;
        for (const r of rooms.values()) for (const m of r.members.values()) if (m.conn === conn) mine += 1;
        if (mine >= MEMBERS_PER_CONN) throw new RoomError('Too many files are open for live editing in this window. Close one and try again.', 429, { code: 'busy' });
        if ((rooms.get(itemId)?.members.size || 0) >= MEMBERS_PER_ROOM) throw new RoomError('Too many people have this file open. Try again later.', 429, { code: 'busy' });
      }
      const room = open(itemId, kind);
      clearTimeout(room.closeTimer);
      const why = readOnlyReason(userId, itemId, a);
      room.members.set(key, { conn, cid, userId, cursor: null, at: Date.now(), canEdit: !why });
      relay(room, key, { type: 'join', conn, cid, userId });
      const base = { seq: room.seq, epoch: room.epoch, members: membersOf(room), canEdit: !why, readOnly: why, rev: revOf(ws.items[itemId]), saveError: room.saveError };
      const first = room.log[0]?.seq ?? room.seq + 1;
      if (epoch && epoch === room.epoch && Number.isInteger(since) && since <= room.seq && (since >= first - 1 || since === room.seq)) {
        return { ...base, catchup: room.log.filter((e) => e.seq > since).map((e) => (e.reset ? { seq: e.seq, reset: true, content: room.content } : { seq: e.seq, ops: e.ops, bid: e.bid || null })) };
      }
      return { ...base, content: room.content };
    },

    /**
     * The first editor of a file without stored content (e.g. an uploaded .xlsx) provides it, made from the file
     * at revision `rev` (from join). A copy made from an older revision is refused (409, code 'stale'): the file was
     * saved since, and that copy would put back what others did in between.
     */
    seed(conn, cid, userId, itemId, content, rev) {
      const room = rooms.get(itemId);
      if (!room) throw new RoomError('Open the file again', 409, { rejoin: true });
      member(room, conn, cid, userId);
      mustEdit(userId, itemId);
      if (room.content) return { seq: room.seq, content: room.content, epoch: room.epoch };
      if (rev !== revOf(ws.items[itemId])) throw new RoomError('This file was saved since you opened it: open it again', 409, { code: 'stale' });
      const prepared = room.k.prepare(content);
      if (!prepared) throw new RoomError('Invalid content', 400);
      // A document's first live copy is made in a browser from the stored HTML: it must still say what the file says.
      // One that doesn't (a browser's copy without the text, or placeholder text) would replace the document for
      // everyone. Refused as out of date: the browser opens the file again from what is stored.
      if (room.kind === 'doc' && !sameWords(ws.items[itemId]?.html, docHtml(prepared))) {
        log.warn?.(`A live copy of ${itemId} that doesn't match the stored document was refused`);
        throw new RoomError('This file was saved since you opened it: open it again', 409, { code: 'stale' });
      }
      const size = room.k.size ? room.k.size(prepared) : JSON.stringify(prepared).length;
      if (size > MAX_CONTENT_BYTES) throw new RoomError('This file is too large to save', 413, { code: 'too_large' });
      // Held in memory from now on (the storage quota is checked with the first change: see ops).
      mustFit(room, room.stored, size, false);
      // The data protection policy applies to the first live copy as to every change after it (see ops): while the
      // file is public or shared outside, a copy with sensitive data in it is refused.
      const dlp = ws.dlpLiveProblem?.(itemId, prepared);
      if (dlp) throw new RoomError(dlp, 400, { code: 'dlp' });
      room.content = prepared;
      room.bytes = room.k.size ? null : size; room.growth = 0;
      setUnsaved(room, size);
      if (room.kind === 'deck') mediaIn(JSON.stringify(prepared), room.media);
      room.seq += 1;
      room.log.push({ seq: room.seq, ops: [], reset: true });
      relay(room, keyOf(conn, cid), { type: 'reset', seq: room.seq, content: room.content });
      // Opening a file never writes to it: the seed is only the file as the editor reads it (an uploaded .pptx or
      // .xlsx converted in the browser). It is saved, over the file's own bytes, with the first real change.
      room.seedOnly = true;
      room.seedVersion = ws.items[itemId]?.version || 1;
      return { seq: room.seq, content: room.content, epoch: room.epoch };
    },

    /**
     * Apply a batch of changes made on top of `base`. Returns { seq, ops } (the ops as applied). `bid` names the
     * batch: sending it again (the answer was lost) returns the first answer instead of applying it twice.
     */
    ops(conn, cid, userId, itemId, base, ops, derived, bid) {
      const room = rooms.get(itemId);
      if (!room) throw new RoomError('Open the file again', 409, { rejoin: true });
      member(room, conn, cid, userId);
      if (bid && room.bids.has(bid)) return room.bids.get(bid); // sent again after a lost answer or a reconnect
      mustEdit(userId, itemId);
      if (!room.content) throw new RoomError('Open the file again', 409, { rejoin: true });
      if (!Array.isArray(ops) || ops.length > MAX_OPS) throw new RoomError('Invalid changes', 400);
      if (!ops.length) {
        // Only the preview / search values of the current state (sent after edits settle): no new change.
        // (Preview text holding sensitive data the policy keeps out of this file is not taken: see ops below.)
        const d = derived && typeof derived === 'object' ? pickDerived(derived) : null;
        if (d && !ws.dlpLiveProblem?.(itemId, d)) { room.derived = d; room.lastBy = room.lastBy || userId; room.editors.add(userId); if (!room.seedOnly) schedule(room); }
        return { seq: room.seq, ops: [] };
      }
      const first = room.log[0]?.seq ?? room.seq + 1;
      if (!(base >= 0) || base > room.seq || (base < room.seq && base < first - 1)) throw new RoomError('Out of step: open the file again', 409, { rejoin: true });
      // Move them past structural changes that came in since `base`; a reset (new content) can't be moved past.
      let moved = ops;
      for (const e of room.log) {
        if (e.seq <= base) continue;
        if (e.reset) throw new RoomError('The file was reloaded: open it again', 409, { rejoin: true });
        if (room.k.hasMacros(e.ops)) moved = room.k.transform(moved, e.ops);
      }
      const text = JSON.stringify(moved);
      // Size, without writing out the whole content per change: exact for documents; otherwise as last measured
      // (when saved) plus the size of the changes since, measured again when that says it's too large.
      const before = sizeNow(room);
      const back = room.k.snapshot(room.content);
      try { room.k.apply(room.content, moved); } catch {
        room.content = back;
        throw new RoomError('These changes couldn’t be applied', 400);
      }
      let after;
      if (room.k.size) after = room.k.size(room.content);
      else {
        room.growth += text.length;
        after = room.bytes + room.growth;
        if (after > MAX_CONTENT_BYTES && Date.now() - (room.measuredAt || 0) > 1000) after = measure(room);
      }
      if (after > MAX_CONTENT_BYTES && after > before) {
        room.content = back;
        if (!room.k.size) room.growth = Math.max(0, room.growth - text.length);
        throw new RoomError('This file is too large to save. Remove some pictures or other content.', 413, { code: 'too_large' });
      }
      // The storage quota and the server's memory for contents (taken back out when it doesn't fit, as above).
      try {
        try { mustFit(room, before, after); } catch (e) {
          // Estimated sizes run ahead of the real one (see sizeNow): measured once before refusing.
          if (room.k.size || Date.now() - (room.measuredAt || 0) <= 1000) throw e;
          after = measure(room);
          mustFit(room, before, after);
        }
      } catch (e) {
        room.content = back;
        if (!room.k.size) room.bytes = null; // measured again when next needed (it may have been measured with these)
        throw e;
      }
      // The data protection policy: while the file is public or shared outside, sensitive data can't be written into
      // it (as with any other change to it). Only this batch is refused (taken back out; others' changes stay); the
      // browser takes it back too and says why.
      const dlp = ws.dlpLiveProblem?.(itemId, derived && typeof derived === 'object' ? [moved, pickDerived(derived)] : moved);
      if (dlp) {
        room.content = back;
        if (!room.k.size) room.growth = Math.max(0, room.growth - text.length);
        throw new RoomError(dlp, 400, { code: 'dlp' });
      }
      room.seq += 1;
      room.log.push({ seq: room.seq, ops: moved, bid: bid || null });
      if (room.kind === 'deck') mediaIn(text, room.media);
      // The log keeps the latest changes, bounded by count and by size (it's for browsers catching up).
      let bytes = room.logBytes = (room.logBytes || 0) + text.length;
      while (room.log.length > LOG_MAX || (bytes > LOG_MAX_BYTES && room.log.length > 1)) { bytes -= JSON.stringify(room.log[0].ops).length; room.log.shift(); }
      room.logBytes = bytes;
      room.lastBy = userId;
      room.editors.add(userId);
      setUnsaved(room, after);
      if (derived && typeof derived === 'object') room.derived = pickDerived(derived);
      relay(room, keyOf(conn, cid), { type: 'ops', seq: room.seq, ops: moved, conn, cid, userId, bid: bid || null });
      room.seedOnly = false;
      schedule(room);
      const result = { seq: room.seq, ops: moved };
      if (bid) { room.bids.set(bid, result); if (room.bids.size > 500) room.bids.delete(room.bids.keys().next().value); }
      return result;
    },

    presence(conn, cid, userId, itemId, cursor) {
      const room = rooms.get(itemId);
      if (!room) return;
      const key = keyOf(conn, cid);
      const m = room.members.get(key);
      if (!m || m.userId !== userId) return;
      const c = cursor && typeof cursor === 'object' && JSON.stringify(cursor).length < 2000 ? cursor : null;
      m.cursor = c;
      relay(room, key, { type: 'presence', conn, cid, userId, cursor: c });
    },

    leave,
    /** A live connection closed: it leaves every room it was in. */
    leaveAll(conn) {
      joins.delete(conn);
      for (const room of [...rooms.values()]) for (const m of [...room.members.values()]) if (m.conn === conn) leave(conn, m.cid, room.itemId);
    },
    /** Write everything pending (shutdown). */
    flushAll() { for (const room of [...rooms.values()]) persist(room); },
    /**
     * Does a file this person has open live refer to presentation media `id`? (A picture a co-editor has just put
     * in a slide, before the deck is saved.)
     */
    usesMedia(userId, id) {
      for (const room of rooms.values()) {
        if (!room.media.has(id)) continue;
        for (const m of room.members.values()) if (m.userId === userId) return true;
      }
      return false;
    },
    /** All media the decks open live refer to (not all saved yet). */
    media() { const out = new Set(); for (const room of rooms.values()) for (const m of room.media) out.add(m); return out; },
    /**
     * After any change to the workspace: people who lost access leave (and are told); people whose edit rights
     * changed are told (and why: 'access', 'locked', 'legal_hold'); a file deleted, or whose content changed outside
     * its room (a version restored, an upload), closes the room so everyone opens the fresh content instead of the
     * room writing its old copy back. Changes made just before the file was checked out are saved at once (they
     * were accepted before it; nothing from others is after it); under a legal hold, nothing more is saved.
     */
    recheck() {
      for (const room of [...rooms.values()]) {
        const it = ws.items[room.itemId];
        if (!it) { discard(room, 'closed'); continue; }
        if (it[room.k.field] !== room.savedRef) {
          // The workspace was read again from the database (a request's transaction failed and was undone): the
          // stored content is a new copy of what this room last saved, not a change from outside. The room keeps its
          // (unsaved) edits and goes on saving them.
          if (room.loads !== ws.loads && hashValue(it[room.k.field] ?? null) === hashValue(room.savedRef ?? null)) {
            room.savedRef = it[room.k.field];
            room.loads = ws.loads;
          } else { discard(room, 'reload'); continue; }
        }
        // Not saved yet, and the file got new contents meanwhile (a new version uploaded): the copy made from the old
        // ones is out of date.
        if (room.seedOnly && (it.version || 1) !== room.seedVersion) { discard(room, 'reload'); continue; }
        const block = lockState(it);
        if (block !== room.block) {
          // Checked out just now: what was changed before that is saved (nothing from others is taken after it).
          // Under a legal hold nothing more is written (persistNow closes the room instead).
          if (it.lock && !block.endsWith('held') && room.dirty) persist(room, true);
          room.block = block;
          if (rooms.get(room.itemId) !== room) continue;
        }
        for (const m of [...room.members.values()]) {
          const a = access(m.userId, room.itemId);
          if (a === 'none') { send(m.conn, { itemId: room.itemId, type: 'closed' }); leave(m.conn, m.cid, room.itemId); continue; }
          const why = readOnlyReason(m.userId, room.itemId, a);
          if (!why !== m.canEdit) { m.canEdit = !why; send(m.conn, { itemId: room.itemId, type: 'access', canEdit: !why, reason: why }); }
        }
      }
    },
    /** For tests. */
    _rooms: rooms,
  };
}

/** The size of a file's live content as stored now (the field a room saves to; see sizeNow). */
function storedSize(kind, it) {
  const v = it?.[KINDS[kind].field];
  if (v == null) return 0;
  return typeof v === 'string' ? v.length : JSON.stringify(v).length;
}

/** Values computed by the browser that the server can't (formula results for previews and search). */
function pickDerived(d) {
  const out = {};
  if (Array.isArray(d.sheet) && d.sheet.length <= 20000) out.sheet = d.sheet.map((r) => (Array.isArray(r) ? r.slice(0, 300).map((v) => String(v ?? '')) : []));
  if (Number.isFinite(d.size) && d.size >= 0) out.size = Math.round(d.size);
  if (typeof d.content === 'string') out.content = d.content.slice(0, 500000);
  if (Array.isArray(d.slides) && d.slides.length <= 2000) out.slides = d.slides.map((x) => ({ title: String(x?.title ?? '').slice(0, 500), body: String(x?.body ?? '').slice(0, 20000) }));
  return out;
}

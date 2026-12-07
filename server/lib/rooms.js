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
 * an automatic version is kept at most every 10 minutes of editing (Version history).
 */
import { applyOps as applyBookOps, transformOps as transformBookOps, ensureSheetIds, copyBook, MACROS as BOOK_MACROS } from '../../src/sheet/collab.js';
import { applyDeckOps } from '../../src/slides/collab.js';
import { applyDocOps, docHtml } from '../../src/editor/docCollab.js';
import { accessOf, canEdit, blocksPermanentDelete } from '../../src/store/selectors.js';
import { trimVersions } from '../../src/data/versionTrim.js';

// Each kind: how its content is read from the file (load: null = the first editor provides it), written back
// (save), and changed (apply, transform).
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
  },
  // Documents: stored as HTML (each paragraph carries its block id), split into blocks by the first editor's
  // browser when the room opens; written back as HTML.
  doc: {
    field: 'html',
    load: () => null,
    save: (c) => ({ html: docHtml(c) }),
    prepare: (c) => (c && typeof c.head === 'string' && Array.isArray(c.blocks) ? { head: c.head, blocks: c.blocks.filter((b) => b && typeof b.id === 'string').map((b) => ({ id: b.id, html: String(b.html ?? '') })) } : null),
    apply: (c, ops) => applyDocOps(c, ops),
    transform: (ops) => ops,
    hasMacros: () => false,
  },
};
const LOG_MAX = 1000; // changes kept for moving late ones past; older bases must rejoin
const LOG_MAX_BYTES = 8 * 1024 * 1024;
const MAX_CONTENT_BYTES = 30 * 1024 * 1024;
const PERSIST_MS = 3000;
const VERSION_EVERY_MS = 10 * 60 * 1000;
const MAX_VERSIONS = 25;
// Changes per batch. Browsers send bigger edits (a sort, a long fill) in several batches (src/data/sync/room.js).
const MAX_OPS = 20000;

export class RoomError extends Error {
  constructor(msg, status = 400, extra = {}) { super(msg); this.status = status; this.extra = extra; }
}

/** The kind of live document a file is, from its extension (never chosen by whoever opens it first). */
const KIND_OF_EXT = { xlsx: 'book', xls: 'book', csv: 'book', pptx: 'deck', ppt: 'deck', docx: 'doc', doc: 'doc' };
export const kindOf = (it) => KIND_OF_EXT[String(it?.ext || '').toLowerCase()] || null;
const isTrashedUp = (items, it) => { for (let cur = it, n = 0; cur && n < 100; cur = items[cur.parentId], n++) if (cur.trashed) return true; return false; };
let epochN = 0;

/**
 * ws: the Workspace; send(connId, data): deliver a 'room' event to one live connection; changed(): items changed
 * (broadcast them); bytesSuperseded(itemId, oldNo, droppedKeys): the file's stored bytes became version oldNo
 * (null: unchanged) and these version keys left the history. Members are keyed by connection and the browser's own id for that open file (`cid`).
 */
export function createRooms({ ws, send, changed, bytesSuperseded = () => {} }) {
  const rooms = new Map(); // itemId -> room

  const access = (userId, itemId) => {
    const it = ws.items[itemId];
    if (!it || isTrashedUp(ws.items, it)) return 'none';
    return accessOf(ws.stateFor(userId), it);
  };
  /**
   * May this person change the file live? Edit access, and the file isn't checked out by someone else or under
   * a legal hold (held contents can't be rewritten, the same rule as for changes sent any other way).
   */
  const editable = (userId, itemId, a = access(userId, itemId)) => !whyNot(userId, itemId, a);
  /** Why this person can't change the file live (a RoomError), or null when they can. */
  const whyNot = (userId, itemId, a = access(userId, itemId)) => {
    if (!canEdit(a)) return new RoomError('You can’t edit this file', 403);
    const it = ws.items[itemId];
    if (it?.lock && it.lock.by !== userId) return new RoomError('Someone else has checked this file out. You can edit it once they check it in.', 403, { code: 'locked' });
    if (blocksPermanentDelete(ws.stateFor(userId), itemId)) return new RoomError('This file is under a legal hold and can’t be changed', 403, { code: 'legal_hold' });
    return null;
  };
  const mustEdit = (userId, itemId) => { const e = whyNot(userId, itemId); if (e) throw e; };
  const keyOf = (conn, cid) => `${conn}|${cid || ''}`;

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
    };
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

  /**
   * Write the content back to the file. If writing fails (disk full, database busy) nothing is lost: the room keeps
   * the content, stays marked unsaved, and tries again shortly, instead of the error stopping the server.
   */
  function persist(room) {
    try { persistNow(room); } catch (e) {
      room.dirty = true;
      room.failures = (room.failures || 0) + 1;
      console.error(`Couldn't save live edits to ${room.itemId} (attempt ${room.failures}): ${e?.message || e}`);
      clearTimeout(room.timer);
      room.timer = setTimeout(() => persist(room), Math.min(60000, 5000 * room.failures));
      room.timer.unref?.();
      return false;
    }
    room.failures = 0;
    return true;
  }
  /** Write the content back to the file (and keep a version now and then). */
  function persistNow(room) {
    clearTimeout(room.timer);
    room.timer = null;
    if (!room.dirty || !room.content || rooms.get(room.itemId) !== room) return;
    room.dirty = false;
    const field = room.k.field;
    const text = JSON.stringify(room.content);
    room.bytes = text.length;
    const saved = room.k.save(JSON.parse(text));
    const by = room.lastBy;
    const derived = room.derived || {};
    // The file's stored bytes (an uploaded .xlsx/.docx/.pptx) no longer match what was edited live: they become
    // the previous version (kept), and the file no longer has bytes of its own — so downloads are made from the
    // edited content (the item's `_bytes` stops listing the item's own key).
    const hasBytes = !!ws.bytesOf(room.itemId)[room.itemId];
    let supersededNo = null; let droppedKeys = [];
    const next = ws.patchItem(room.itemId, (it) => {
      const now = Date.now();
      let n = { ...it, ...saved, modifiedAt: now, modifiedBy: by || it.modifiedBy, ...derived };
      if (!n.size || derived.size == null) n.size = JSON.stringify(saved).length + 4096;
      // An automatic version: the content as it was when this round of editing started.
      const since = it.autoVersionAt || 0;
      if (hasBytes || (it[field] && now - since >= VERSION_EVERY_MS)) {
        const v = {
          id: `v_${now.toString(36)}`, no: it.version || 1, at: it.modifiedAt, by: it.modifiedBy || it.ownerId, size: it.size, note: '',
          content: it.content ?? null, html: it.html || null, book: it.book || null, deck: it.deck || null, sheet: it.sheet || null, slides: it.slides || null,
          dataUrl: null, mime: it.mime || null, hasBlob: hasBytes, auto: true,
        };
        const keep = ws.org?.policies?.maxVersions || MAX_VERSIONS;
        const all = [v, ...(Array.isArray(it.versions) ? it.versions : [])];
        const { kept, dropped } = trimVersions(all, keep);
        droppedKeys = dropped.filter((x) => Number.isInteger(x?.no)).map((x) => `${it.id}@v${x.no}`);
        if (hasBytes) supersededNo = it.version || 1;
        n = { ...n, version: (it.version || 1) + 1, versions: kept, autoVersionAt: now };
      }
      return n;
    });
    if (next) room.savedRef = next[field];
    if (supersededNo != null || droppedKeys.length) bytesSuperseded(room.itemId, supersededNo, droppedKeys);
    changed();
  }
  const schedule = (room) => {
    room.dirty = true;
    if (!room.timer) room.timer = setTimeout(() => persist(room), PERSIST_MS);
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
      // Keep it a moment (a reload rejoins), then let it go.
      // Never let go of edits that couldn't be saved yet: try again until they are.
      const close = () => {
        if (room.members.size || rooms.get(itemId) !== room) return;
        if (persist(room) && !room.dirty) rooms.delete(itemId);
        else { room.closeTimer = setTimeout(close, 30000); room.closeTimer.unref?.(); }
      };
      room.closeTimer = setTimeout(close, 30000);
      room.closeTimer.unref?.();
    }
  }

  return {
    /**
     * Join the room of a file. Returns its content (null: not created yet, the editor seeds it), its epoch, and
     * who's there. With `since` and the same `epoch` (a browser coming back after a dropped connection), returns
     * the changes after `since` instead (`catchup`), so its waiting edits can move past them.
     */
    join(conn, cid, userId, itemId, kind, since = null, epoch = null) {
      const a = access(userId, itemId);
      if (a === 'none') throw new RoomError('You don’t have access to this file', 403);
      const room = open(itemId, kind);
      clearTimeout(room.closeTimer);
      const key = keyOf(conn, cid);
      const can = editable(userId, itemId, a);
      room.members.set(key, { conn, cid, userId, cursor: null, at: Date.now(), canEdit: can });
      relay(room, key, { type: 'join', conn, cid, userId });
      const base = { seq: room.seq, epoch: room.epoch, members: membersOf(room), canEdit: can };
      const first = room.log[0]?.seq ?? room.seq + 1;
      if (epoch && epoch === room.epoch && Number.isInteger(since) && since <= room.seq && (since >= first - 1 || since === room.seq)) {
        return { ...base, catchup: room.log.filter((e) => e.seq > since).map((e) => (e.reset ? { seq: e.seq, reset: true, content: room.content } : { seq: e.seq, ops: e.ops, bid: e.bid || null })) };
      }
      return { ...base, content: room.content };
    },

    /** The first editor of a file without stored content (e.g. an uploaded .xlsx) provides it. */
    seed(conn, cid, userId, itemId, content) {
      const room = rooms.get(itemId);
      if (!room) throw new RoomError('Open the file again', 409, { rejoin: true });
      member(room, conn, cid, userId);
      mustEdit(userId, itemId);
      if (room.content) return { seq: room.seq, content: room.content, epoch: room.epoch };
      room.content = room.k.prepare(content);
      if (!room.content) throw new RoomError('Invalid content', 400);
      room.seq += 1;
      room.log.push({ seq: room.seq, ops: [], reset: true });
      room.lastBy = userId;
      relay(room, keyOf(conn, cid), { type: 'reset', seq: room.seq, content: room.content });
      schedule(room);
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
        if (derived && typeof derived === 'object') { room.derived = pickDerived(derived); room.lastBy = room.lastBy || userId; schedule(room); }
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
      // Size: measured when the content is saved (every few seconds), not by writing out the whole file per change.
      if (room.bytes == null) room.bytes = JSON.stringify(room.content).length;
      if (room.bytes > MAX_CONTENT_BYTES) throw new RoomError('This file is too large to edit live', 413);
      const before = room.k.snapshot ? room.k.snapshot(room.content) : JSON.stringify(room.content);
      try { room.k.apply(room.content, moved); } catch {
        room.content = typeof before === 'string' ? JSON.parse(before) : before;
        throw new RoomError('These changes couldn’t be applied', 400);
      }
      room.seq += 1;
      room.log.push({ seq: room.seq, ops: moved, bid: bid || null });
      // The log keeps the latest changes, bounded by count and by size (it's for browsers catching up).
      let bytes = room.logBytes = (room.logBytes || 0) + JSON.stringify(moved).length;
      while (room.log.length > LOG_MAX || (bytes > LOG_MAX_BYTES && room.log.length > 1)) { bytes -= JSON.stringify(room.log[0].ops).length; room.log.shift(); }
      room.logBytes = bytes;
      room.lastBy = userId;
      if (derived && typeof derived === 'object') room.derived = pickDerived(derived);
      relay(room, keyOf(conn, cid), { type: 'ops', seq: room.seq, ops: moved, conn, cid, userId, bid: bid || null });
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
      for (const room of [...rooms.values()]) for (const m of [...room.members.values()]) if (m.conn === conn) leave(conn, m.cid, room.itemId);
    },
    /** Write everything pending (shutdown). */
    flushAll() { for (const room of rooms.values()) persist(room); },
    /**
     * After any change to the workspace: people who lost access leave (and are told); people whose edit rights
     * changed are told; a file deleted, or whose content changed outside its room (a version restored, an upload),
     * closes the room so everyone opens the fresh content instead of the room writing its old copy back.
     */
    recheck() {
      for (const room of [...rooms.values()]) {
        const it = ws.items[room.itemId];
        if (!it) { discard(room, 'closed'); continue; }
        if (it[room.k.field] !== room.savedRef) { discard(room, 'reload'); continue; }
        for (const [key, m] of [...room.members]) {
          const a = access(m.userId, room.itemId);
          if (a === 'none') { send(m.conn, { itemId: room.itemId, type: 'closed' }); leave(m.conn, m.cid, room.itemId); continue; }
          const can = editable(m.userId, room.itemId, a);
          if (can !== m.canEdit) { m.canEdit = can; send(m.conn, { itemId: room.itemId, type: 'access', canEdit: can }); }
          void key;
        }
      }
    },
    /** For tests. */
    _rooms: rooms,
  };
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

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
import { applyOps as applyBookOps, transformOps as transformBookOps, ensureSheetIds, MACROS as BOOK_MACROS } from '../../src/sheet/collab.js';
import { accessOf, canEdit } from '../../src/store/selectors.js';

const KINDS = {
  book: {
    field: 'book',
    prepare: (c) => ensureSheetIds(c),
    apply: (c, ops) => applyBookOps(c, ops),
    transform: (ops, past) => transformBookOps(ops, past),
    hasMacros: (ops) => ops.some((o) => BOOK_MACROS.has(o.t)),
  },
};
const LOG_MAX = 1000; // changes kept for moving late ones past; older bases must rejoin
const PERSIST_MS = 3000;
const VERSION_EVERY_MS = 10 * 60 * 1000;
const MAX_VERSIONS = 25;
const MAX_OPS = 20000;

export class RoomError extends Error {
  constructor(msg, status = 400, extra = {}) { super(msg); this.status = status; this.extra = extra; }
}

/**
 * ws: the Workspace; send(connId, data): deliver a 'room' event to one live connection; changed(): items changed
 * (broadcast them).
 */
export function createRooms({ ws, send, changed }) {
  const rooms = new Map(); // itemId -> room
  const connRooms = new Map(); // connId -> Set(itemId)

  const access = (userId, itemId) => {
    const it = ws.items[itemId];
    if (!it || it.trashed) return 'none';
    return accessOf(ws.stateFor(userId), it);
  };

  function open(itemId, kind) {
    let room = rooms.get(itemId);
    if (room) {
      if (room.kind !== kind) throw new RoomError('This file is open as another kind of document', 409);
      return room;
    }
    const k = KINDS[kind];
    if (!k) throw new RoomError('Unknown kind of document', 400);
    const it = ws.items[itemId];
    if (!it) throw new RoomError('This file no longer exists', 404);
    const content = it[k.field] ? k.prepare(JSON.parse(JSON.stringify(it[k.field]))) : null;
    room = { itemId, kind, k, content, seq: 0, log: [], members: new Map(), dirty: false, timer: null, lastBy: null, derived: null, closeTimer: null };
    rooms.set(itemId, room);
    return room;
  }

  const others = (room, conn) => [...room.members.keys()].filter((c) => c !== conn);
  const relay = (room, conn, data) => { for (const c of others(room, conn)) send(c, { itemId: room.itemId, ...data }); };
  const membersOf = (room) => [...room.members.entries()].map(([conn, m]) => ({ conn, userId: m.userId, cursor: m.cursor || null }));

  function member(room, conn, userId) {
    const m = room.members.get(conn);
    if (!m || m.userId !== userId) throw new RoomError('Open the file again', 409, { rejoin: true });
    return m;
  }

  /** Write the content back to the file (and keep a version now and then). */
  function persist(room) {
    clearTimeout(room.timer);
    room.timer = null;
    if (!room.dirty || !room.content) return;
    room.dirty = false;
    const field = room.k.field;
    const content = JSON.parse(JSON.stringify(room.content));
    const by = room.lastBy;
    const derived = room.derived || {};
    ws.patchItem(room.itemId, (it) => {
      const now = Date.now();
      let next = { ...it, [field]: content, modifiedAt: now, modifiedBy: by || it.modifiedBy, ...derived };
      if (!next.size || derived.size == null) next.size = JSON.stringify(content).length + 4096;
      // An automatic version: the content as it was when this round of editing started.
      const since = it.autoVersionAt || 0;
      if (it[field] && now - since >= VERSION_EVERY_MS) {
        const v = {
          id: `v_${now.toString(36)}`, no: it.version || 1, at: it.modifiedAt, by: it.modifiedBy || it.ownerId, size: it.size, note: '',
          content: it.content ?? null, html: it.html || null, book: it.book || null, deck: it.deck || null, sheet: it.sheet || null, slides: it.slides || null,
          dataUrl: null, mime: it.mime || null, hasBlob: false, auto: true,
        };
        const keep = ws.org?.policies?.maxVersions || MAX_VERSIONS;
        next = { ...next, version: (it.version || 1) + 1, versions: [v, ...(it.versions || [])].slice(0, keep), autoVersionAt: now };
      }
      return next;
    });
    changed();
  }
  const schedule = (room) => {
    room.dirty = true;
    if (!room.timer) room.timer = setTimeout(() => persist(room), PERSIST_MS);
  };

  function leaveAll(conn) {
    for (const itemId of connRooms.get(conn) || []) leave(conn, itemId, true);
    connRooms.delete(conn);
  }
  function leave(conn, itemId, quiet = false) {
    const room = rooms.get(itemId);
    if (!room || !room.members.delete(conn)) return;
    if (!quiet) connRooms.get(conn)?.delete(itemId);
    relay(room, conn, { type: 'leave', conn });
    if (!room.members.size) {
      persist(room);
      // Keep it a moment (a reload rejoins), then let it go.
      room.closeTimer = setTimeout(() => { if (!room.members.size) { persist(room); rooms.delete(itemId); } }, 30000);
      room.closeTimer.unref?.();
    }
  }

  return {
    /** Join the room of a file. Returns its content (null: not created yet, the editor seeds it) and who's there. */
    join(conn, userId, itemId, kind) {
      const a = access(userId, itemId);
      if (a === 'none') throw new RoomError('You don’t have access to this file', 403);
      const room = open(itemId, kind);
      clearTimeout(room.closeTimer);
      room.members.set(conn, { userId, cursor: null, at: Date.now() });
      if (!connRooms.has(conn)) connRooms.set(conn, new Set());
      connRooms.get(conn).add(itemId);
      relay(room, conn, { type: 'join', conn, userId });
      return { seq: room.seq, content: room.content, members: membersOf(room), canEdit: canEdit(a) };
    },

    /** The first editor of a file without stored content (e.g. an uploaded .xlsx) provides it. */
    seed(conn, userId, itemId, content) {
      const room = rooms.get(itemId);
      if (!room) throw new RoomError('Open the file again', 409, { rejoin: true });
      member(room, conn, userId);
      if (!canEdit(access(userId, itemId))) throw new RoomError('You can’t edit this file', 403);
      if (room.content) return { seq: room.seq, content: room.content };
      room.content = room.k.prepare(content);
      room.seq += 1;
      room.log.push({ seq: room.seq, ops: [], conn, reset: true });
      room.lastBy = userId;
      relay(room, conn, { type: 'reset', seq: room.seq, content: room.content });
      schedule(room);
      return { seq: room.seq, content: room.content };
    },

    /**
     * Apply a batch of changes made on top of `base`. Returns { seq, ops } (the ops as applied). `bid` names the
     * batch: sending it again (the answer was lost) returns the first answer instead of applying it twice.
     */
    ops(conn, userId, itemId, base, ops, derived, bid) {
      const room = rooms.get(itemId);
      if (!room) throw new RoomError('Open the file again', 409, { rejoin: true });
      const m = member(room, conn, userId);
      if (bid && m.lastBid === bid) return m.lastResult;
      if (!canEdit(access(userId, itemId))) throw new RoomError('You can’t edit this file', 403);
      if (!room.content) throw new RoomError('Open the file again', 409, { rejoin: true });
      if (!Array.isArray(ops) || ops.length > MAX_OPS) throw new RoomError('Invalid changes', 400);
      const first = room.log[0]?.seq ?? room.seq + 1;
      if (!(base >= 0) || base > room.seq || (base < room.seq && base < first - 1)) throw new RoomError('Out of step: open the file again', 409, { rejoin: true });
      // Move them past structural changes that came in since `base`; a reset (new content) can't be moved past.
      let moved = ops;
      for (const e of room.log) {
        if (e.seq <= base) continue;
        if (e.reset) throw new RoomError('The file was reloaded: open it again', 409, { rejoin: true });
        if (room.k.hasMacros(e.ops)) moved = room.k.transform(moved, e.ops);
      }
      try { room.k.apply(room.content, moved); } catch { throw new RoomError('These changes couldn’t be applied', 400, { rejoin: true }); }
      room.seq += 1;
      room.log.push({ seq: room.seq, ops: moved, conn });
      if (room.log.length > LOG_MAX) room.log.splice(0, room.log.length - LOG_MAX);
      room.lastBy = userId;
      if (derived && typeof derived === 'object') room.derived = pickDerived(derived);
      relay(room, conn, { type: 'ops', seq: room.seq, ops: moved, conn, userId });
      schedule(room);
      const result = { seq: room.seq, ops: moved };
      if (bid) { m.lastBid = bid; m.lastResult = result; }
      return result;
    },

    presence(conn, userId, itemId, cursor) {
      const room = rooms.get(itemId);
      if (!room) return;
      const m = room.members.get(conn);
      if (!m || m.userId !== userId) return;
      m.cursor = cursor && typeof cursor === 'object' ? cursor : null;
      relay(room, conn, { type: 'presence', conn, userId, cursor: m.cursor });
    },

    leave,
    leaveAll,
    /** Write everything pending (shutdown). */
    flushAll() { for (const room of rooms.values()) persist(room); },
    /** Someone lost access (sharing changed, deactivated): drop them from rooms of files they can't see. */
    recheck() {
      for (const room of rooms.values()) {
        for (const [conn, m] of [...room.members]) {
          if (access(m.userId, room.itemId) === 'none') { send(conn, { itemId: room.itemId, type: 'closed' }); leave(conn, room.itemId); }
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
  return out;
}

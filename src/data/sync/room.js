/**
 * The browser side of a live co-editing room (see server/lib/rooms.js).
 *
 * The room keeps two copies of the document: `confirmed`, the server's content (every change applied in the
 * server's order), and what this person sees: confirmed plus their own changes still on the way. Changes are
 * sent one batch at a time; while a batch waits, new edits queue behind it. When someone else's change arrives,
 * it goes into `confirmed`, the waiting changes are moved past it (inserted / deleted rows etc.), and the view
 * is rebuilt — so every copy ends up identical, and your own typing never flickers back.
 *
 * Events come over the app's live-update stream ('room' events, dispatched by DriveStore via roomBus).
 */
const HEADERS = { 'x-workdrive': '1', 'content-type': 'application/json' };

/** Live connection id and room events, fed by DriveStore. */
export const roomBus = {
  connId: null,
  kick: null, // set by DriveStore: open a new live stream (the server doesn't know ours any more)
  handlers: new Map(), // itemId -> Set(fn)
  reconnect: new Set(),
  setConn(id) {
    const changed = this.connId && id !== this.connId;
    this.connId = id;
    if (changed || id) for (const fn of [...this.reconnect]) fn(id);
  },
  dispatch(data) { for (const fn of this.handlers.get(data?.itemId) || []) fn(data); },
  on(itemId, fn) {
    if (!this.handlers.has(itemId)) this.handlers.set(itemId, new Set());
    this.handlers.get(itemId).add(fn);
    return () => this.handlers.get(itemId)?.delete(fn);
  },
};

async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: HEADERS, credentials: 'same-origin', body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || `Request failed (${r.status})`); e.status = r.status; e.data = data; throw e; }
  return data;
}
const clone = (v) => (typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
let bidN = 0;

/**
 * kind: 'book' | ...; model: { apply(content, ops) -> content (in place ok), transform(ops, past) -> ops }.
 * listeners: onContent(content, { remote }) whenever what this person sees changes because of others (or a
 * reload), onMembers(members), onStatus({ saving, error, offline }).
 */
export class RoomClient {
  constructor(itemId, kind, model, listeners = {}) {
    Object.assign(this, { itemId, kind, model, l: listeners });
    this.confirmed = null;
    this.seq = 0;
    this.inflight = null; // { bid, ops }
    this.queued = [];
    this.members = new Map(); // conn -> { userId, cursor }
    this.early = new Map(); // seq -> event that arrived ahead of order
    this.canEdit = false;
    this.closed = false;
    this.cursor = null;
    this.derived = null;
    this.unsub = roomBus.on(itemId, (d) => this.onEvent(d));
    this.onRe = () => { if (!this.closed && this.confirmed !== null) this.rejoin(); };
    roomBus.reconnect.add(this.onRe);
  }

  status(extra) { this.l.onStatus?.({ saving: !!(this.inflight || this.resend || this.queued.length), ...extra }); }
  /** This person's changes not yet confirmed: an interrupted batch to send again, the one on its way, the rest. */
  pending() { return [...(this.resend?.ops || []), ...(this.inflight?.ops || []), ...this.queued]; }
  view() { return this.confirmed && this.model.apply(clone(this.confirmed), this.pending()); }

  /** Join; resolves { content (null if the file has no content yet), canEdit }. */
  async join() {
    if (!roomBus.connId) await new Promise((r) => { const f = () => { roomBus.reconnect.delete(f); r(); }; roomBus.reconnect.add(f); });
    const d = await post(`/api/rooms/${this.itemId}/join`, { conn: roomBus.connId, kind: this.kind });
    this.seq = d.seq; this.confirmed = d.content; this.canEdit = d.canEdit;
    this.members = new Map(d.members.filter((m) => m.conn !== roomBus.connId).map((m) => [m.conn, { userId: m.userId, cursor: m.cursor }]));
    this.l.onMembers?.(this.members);
    if (this.cursor) this.sendCursor(this.cursor, true);
    return { content: d.content, canEdit: d.canEdit };
  }

  /** The file had no content: provide it (the first editor converts the uploaded file). */
  async seed(content) {
    const d = await post(`/api/rooms/${this.itemId}/seed`, { conn: roomBus.connId, content });
    this.seq = d.seq; this.confirmed = d.content;
    return d.content;
  }

  /**
   * After a reconnect or an out-of-step answer: join again and put this person's waiting changes back on top.
   * Nothing waiting is dropped if joining fails (it's tried again); the batch that was on its way is sent again
   * with its own id, so if it had already arrived the server answers with the first result instead of applying
   * it twice. One rejoin at a time.
   */
  rejoin() {
    if (this.joining) return this.joining;
    this.joining = (async () => {
      const had = this.confirmed;
      if (this.inflight) { this.resend = this.inflight; this.inflight = null; }
      this.early.clear();
      try {
        await this.join();
        // The room started over empty (the server restarted and this kind is rebuilt by its editors): this copy
        // is the latest there is, so it seeds the room again.
        if (this.confirmed === null && had && this.canEdit) await this.seed(had);
        this.l.onContent?.(this.view(), { remote: true });
        this.status({ offline: false, error: null });
      } catch (e) {
        this.status({ offline: true, error: e.message });
        if (e.status === 409) roomBus.kick?.(); // our live connection is unknown to the server: get a new one
        if (!this.closed && e.status !== 403 && e.status !== 404) setTimeout(() => this.onRe(), 3000);
      } finally {
        this.joining = null;
      }
      this.flush();
    })();
    return this.joining;
  }

  /** This person changed the document (already shown in their editor). `derived`: values for previews. */
  send(ops, derived) {
    if (!ops?.length || this.closed) return;
    this.queued.push(...ops);
    if (derived) this.derived = derived;
    this.flush();
    // Once the edits settle, send the preview / search text of the final state (it isn't worked out per key).
    this.needDerive = true;
    clearTimeout(this.deriveTimer);
    this.deriveTimer = setTimeout(() => this.sendDerived(), 1500);
  }
  /** fn() -> values the server can't compute (formula results, plain text…), sent after edits settle. */
  setDerive(fn) { this.deriveFn = fn; }
  async sendDerived() {
    if (!this.needDerive || !this.deriveFn || this.closed || !this.canEdit) return;
    if (this.joining || this.inflight || this.resend || this.queued.length) { this.deriveTimer = setTimeout(() => this.sendDerived(), 1000); return; }
    let derived;
    try { derived = this.deriveFn(); } catch { return; }
    this.needDerive = false;
    if (!derived) return;
    try { await post(`/api/rooms/${this.itemId}/ops`, { conn: roomBus.connId, base: this.seq, ops: [], derived }); } catch { this.needDerive = true; }
  }

  async flush() {
    if (this.joining || this.inflight || this.closed || this.confirmed === null) return;
    if (!this.resend && !this.queued.length) return;
    let batch;
    if (this.resend) { batch = this.resend; this.resend = null; } else { batch = { bid: `${roomBus.connId}.${Date.now().toString(36)}.${++bidN}`, ops: this.queued }; this.queued = []; }
    this.inflight = batch;
    this.status();
    let tries = 0;
    for (;;) {
      try {
        const d = await post(`/api/rooms/${this.itemId}/ops`, { conn: roomBus.connId, base: this.seq, ops: batch.ops, bid: batch.bid, derived: this.derived });
        this.derived = null;
        if (d.seq <= this.seq) {
          // Already part of the content joined with (it had arrived before the connection dropped).
          this.inflight = null; this.status(); this.flush();
          return;
        }
        this.take(d.seq, { type: 'ack', ops: d.ops });
        return;
      } catch (e) {
        if (this.closed) return;
        if (e.status === 409 && e.data?.rejoin) { roomBus.kick?.(); this.rejoin(); return; }
        if (e.status === 403 || e.status === 400) {
          // Not allowed (or broken) changes: drop them and show the server's copy.
          this.inflight = null;
          this.status({ error: e.message });
          this.l.onContent?.(this.view(), { remote: true });
          this.flush();
          return;
        }
        this.status({ offline: true });
        await new Promise((r) => setTimeout(r, Math.min(15000, 500 * 2 ** tries++)));
      }
    }
  }

  onEvent(d) {
    if (this.closed) return;
    if (d.type === 'ops' || d.type === 'reset') this.take(d.seq, d);
    else if (d.type === 'join') { this.members.set(d.conn, { userId: d.userId, cursor: null }); this.l.onMembers?.(this.members); }
    else if (d.type === 'leave') { this.members.delete(d.conn); this.l.onMembers?.(this.members); }
    else if (d.type === 'presence') { const m = this.members.get(d.conn) || { userId: d.userId }; this.members.set(d.conn, { ...m, cursor: d.cursor }); this.l.onMembers?.(this.members); }
    else if (d.type === 'closed') { this.status({ error: 'closed' }); this.l.onClosed?.(); }
  }

  /** Changes numbered by the server are taken strictly in order (an answer can overtake a relayed change). */
  take(seq, ev) {
    if (seq <= this.seq) return;
    this.early.set(seq, ev);
    let remote = false;
    while (this.early.has(this.seq + 1)) {
      const e = this.early.get(this.seq + 1);
      this.early.delete(this.seq + 1);
      this.seq += 1;
      if (e.type === 'ack') {
        this.model.apply(this.confirmed, e.ops);
        this.inflight = null;
      } else if (e.type === 'reset') {
        this.confirmed = e.content; remote = true;
      } else {
        this.model.apply(this.confirmed, e.ops);
        if (this.resend) this.resend = { ...this.resend, ops: this.model.transform(this.resend.ops, e.ops) };
        if (this.inflight) this.inflight = { ...this.inflight, ops: this.model.transform(this.inflight.ops, e.ops) };
        this.queued = this.model.transform(this.queued, e.ops);
        remote = true;
      }
    }
    if (remote) this.l.onContent?.(this.view(), { remote: true });
    this.status();
    if (!this.inflight) this.flush();
  }

  /** Where this person is (selection, caret). Sent at most a few times a second. */
  sendCursor(cursor, now = false) {
    this.cursor = cursor;
    if (this.closed || !roomBus.connId) return;
    clearTimeout(this.cursorTimer);
    const go = () => post(`/api/rooms/${this.itemId}/presence`, { conn: roomBus.connId, cursor: this.cursor }).catch(() => {});
    if (now) go(); else this.cursorTimer = setTimeout(go, 120);
  }

  close() {
    if (this.closed) return;
    clearTimeout(this.deriveTimer);
    if (this.needDerive) this.sendDerived();
    this.closed = true;
    this.unsub();
    roomBus.reconnect.delete(this.onRe);
    clearTimeout(this.cursorTimer);
    const conn = roomBus.connId;
    // Let waiting changes go first, then leave.
    const leave = () => post(`/api/rooms/${this.itemId}/leave`, { conn }).catch(() => {});
    if (this.inflight || this.resend || this.queued.length) {
      this.closed = false;
      const wait = setInterval(() => { if (!this.inflight && !this.resend && !this.queued.length) { clearInterval(wait); this.closed = true; leave(); } }, 100);
      setTimeout(() => { clearInterval(wait); this.closed = true; leave(); }, 10000);
      this.flush();
    } else leave();
  }
}

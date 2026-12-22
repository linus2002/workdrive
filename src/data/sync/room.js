/**
 * The browser side of a live co-editing room (see server/lib/rooms.js).
 *
 * The room keeps two copies of the document: `confirmed`, the server's content (every change applied in the
 * server's order), and what this person sees: confirmed plus their own changes still on the way. Changes are
 * sent one batch at a time; while a batch waits, new edits queue behind it. When someone else's change arrives,
 * it goes into `confirmed`, the waiting changes are moved past it (inserted / deleted rows etc.), and the view
 * is rebuilt — so every copy ends up identical, and your own typing never flickers back.
 *
 * Safety rules:
 * - A batch keeps the seq it was made on (`base`) and its original operations; it is always (re)sent exactly so,
 *   and the server moves it past whatever came in between. Its id (`bid`) makes a second arrival harmless.
 * - After a dropped connection the room is joined again with `since`: the server answers with the changes missed
 *   meanwhile (applied like any others), so waiting edits move past them too. Only if the room started over
 *   (server restart) is the content replaced.
 * - Changes the server refuses are never dropped silently: the person is told, and losing edit rights makes the
 *   file read-only.
 * - Closing waits until everything is sent; each open file has its own id (`cid`), so a late "leave" can't drop
 *   a file opened again meanwhile.
 * - Changes not yet confirmed are also kept in this browser (IndexedDB, one record per file), so a reload, a crash or
 *   a closed tab while offline doesn't lose them: the next time the file is opened they are sent again (the batch id
 *   makes a batch the server already took harmless). Leaving the page while changes are unsent asks first.
 * - Opening a file only to look at it changes nothing: a file without live content yet is converted in this browser
 *   and only given to the server with the first real change (see seed()).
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
    this.connId = id;
    if (id) for (const fn of [...this.reconnect]) fn(id);
  },
  dispatch(data) { for (const fn of [...(this.handlers.get(data?.itemId) || [])]) fn(data); },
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * The copy of the server's content that this person's waiting changes are put on (view()): a document's changes
 * replace blocks, never change one in place, so a copy of its block list will do (not of every paragraph per
 * change someone else makes). Others: a full copy.
 */
const VIEW_COPY = { doc: (c) => ({ ...c, blocks: c.blocks.slice() }) };
/**
 * A request refused until this person does something first (their changes are kept and sent afterwards):
 * 'signin' (signed out), 'needs2fa' (the organization now requires two-factor sign-in), 'password' (a new password
 * must be chosen). null for anything else.
 */
export function authStep(e) {
  if (e?.status === 401) return 'signin';
  if (e?.status === 403 && e.data?.needs2fa) return 'needs2fa';
  if (e?.status === 403 && e.data?.code === 'password_change_required') return 'password';
  return null;
}
const PAUSE_RETRY_MS = 10000;
const TOO_LARGE_RETRY_MS = 30000;
/** Refused for want of storage space (the quota, or the server's memory for contents), not for being too large. */
const noSpace = (e) => e?.data?.code === 'quota' || e?.data?.code === 'content_full';
// What one batch may hold: below the server's limits (server/lib/rooms.js MAX_OPS, 16 MB a request), with room to spare.
export const CHUNK_OPS = 4000;
export const CHUNK_BYTES = 3 * 1024 * 1024;
/** How many of the waiting changes go in the next batch (always at least one). */
export function chunkSize(ops) {
  if (ops.length <= 1) return ops.length;
  let bytes = 0;
  const max = Math.min(ops.length, CHUNK_OPS);
  for (let i = 0; i < max; i++) {
    bytes += JSON.stringify(ops[i]).length;
    if (bytes > CHUNK_BYTES && i > 0) return i;
  }
  return max;
}
/**
 * Can changes kept from an earlier visit be put on content converted again from the file? Document changes name
 * the paragraphs they change; if one of those isn't in the new conversion, they'd land in the wrong places.
 */
function fitsContent(kind, content, ops) {
  if (kind !== 'doc') return true;
  const ids = new Set((content?.blocks || []).map((b) => b.id));
  for (const op of ops) {
    if (op?.t !== 'put') continue;
    if (typeof op.base !== 'string') ids.add(op.id); // a paragraph added then
    else if (!ids.has(op.id)) return false; // a change to a paragraph this content doesn't have
  }
  return true;
}
let counter = 0;
const newId =(p) => `${p}${Date.now().toString(36)}${(++counter).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/* ---- Unsent changes kept in IndexedDB (database `workdrive-room-queue`, one record per file) ---- */
const QDB = 'workdrive-room-queue';
const QSTORE = 'pending';
const QUEUE_TTL = 14 * 24 * 3600 * 1000;
let qdbp = null;
function qdb() {
  if (!qdbp) {
    qdbp = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') { reject(new Error('no IndexedDB')); return; }
      const req = indexedDB.open(QDB, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(QSTORE);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    qdbp.catch(() => { qdbp = null; });
  }
  return qdbp;
}
async function qtx(mode, fn) {
  const d = await qdb();
  return new Promise((resolve, reject) => {
    const t = d.transaction(QSTORE, mode);
    const r = fn(t.objectStore(QSTORE));
    t.oncomplete = () => resolve(r?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}
/** The unsent changes kept for a file ({ kind, epoch, seq, rev, inflight, queued, seed, at }), or null. */
export const loadPending = (itemId) => qtx('readonly', (s) => s.get(itemId)).then((r) => (r && Date.now() - (r.at || 0) < QUEUE_TTL ? r : null)).catch(() => null);
const savePending = (itemId, rec) => qtx('readwrite', (s) => (rec ? s.put(rec, itemId) : s.delete(itemId))).catch(() => {});

/**
 * kind: 'book' | 'deck' | 'doc'; model: { apply(content, ops) -> content (in place ok), transform(ops, past) -> ops }.
 * listeners: onContent(view, { remote, ops }) when what this person sees changes because of others or a reload
 * (ops: the others' operations, when known), onMembers(members), onStatus(status), onAccess({ canEdit, reason }),
 * onClosed(), onReload({ reason }?), beforeJoin(): a promise to wait for before the first join (a file this browser
 * has just created: until the server has it, it lets nobody into its room).
 *
 * status: {
 *   saving       changes on their way (false while they are held back: tooLarge, paused)
 *   unsent       changes not yet confirmed by the server, whatever the reason (leaving the page asks first)
 *   offline      the server can't be reached; changes are sent when it can
 *   error        a change was refused ('access', 'closed' or the server's message)
 *   readOnly     this person may only look; readOnlyReason: 'access' | 'locked' (checked out by someone else) |
 *                'legal_hold' | null
 *   tooLarge     the file is too large to save: further changes stay here (shown, kept in this browser) and are
 *                sent again with the next change or in a while — "This document is too large to save. Remove some
 *                pictures."
 *   saveError    the server took the changes but couldn't write the file ('disk' | 'quota' | 'too_large'); it
 *                keeps trying — "Couldn't save. Retrying…". Also 'quota' while the server refuses changes that
 *                don't fit the storage quota (or its memory for contents): they stay here and go again later.
 *   paused       'signin' | 'needs2fa' | 'password': sending waits until this person signs in again, sets up
 *                two-factor sign-in or chooses a new password; nothing is lost meanwhile
 * }
 */
export class RoomClient {
  constructor(itemId, kind, model, listeners = {}) {
    Object.assign(this, { itemId, kind, model, l: listeners });
    this.cid = newId('c');
    this.confirmed = null;
    this.seq = 0;
    this.epoch = null;
    this.inflight = null; // { bid, base, orig, ops } — orig: as made (sent), ops: moved past later changes (shown)
    this.queued = [];
    this.members = new Map(); // member key -> { conn, userId, cursor }
    this.early = new Map(); // seq -> event that arrived ahead of order
    this.canEdit = false;
    this.closed = false;
    this.closing = false;
    this.error = null;
    this.offline = false;
    this.cursor = null;
    this.derived = null;
    this.pendingSeed = null; // content converted here, given to the server with the first change
    this.rev = null; // the file's revision this browser's copy was made from (given back with a seed)
    this.blocked = null; // 'too_large' | 'no_space' | 'refused': changes are held back (see status)
    this.paused = null; // see authStep
    this.saveError = null;
    this.readOnlyReason = null;
    this.kept = null; // changes kept from an earlier visit, waiting for the content to be converted (seed)
    this.unsub = roomBus.on(itemId, (d) => this.onEvent(d));
    this.onRe = () => { if (!this.closed && this.confirmed !== null) this.rejoin(); };
    roomBus.reconnect.add(this.onRe);
    // Leaving the page with changes still on their way (or only in this browser): ask first.
    this.onUnload = (e) => {
      // Typing the editor hasn't turned into changes yet (it waits for a pause): taken now, so it's kept too.
      if (!this.closed && this.canEdit) { try { this.flushFn?.(); } catch { /* the page is going anyway */ } }
      if (!this.closed && this.busy() && this.canEdit) { this.persist(true); e.preventDefault(); e.returnValue = ''; }
    };
    if (typeof window !== 'undefined') window.addEventListener('beforeunload', this.onUnload);
  }

  /** Keep the unsent changes in IndexedDB (or forget them once everything is confirmed). Batched per tick. */
  persist(now = false) {
    const write = () => {
      this.persistTimer = 0;
      const any = this.inflight || this.queued.length || this.kept?.length;
      if (!any || !this.canEdit) { if (this.hadPending) { this.hadPending = false; savePending(this.itemId, null); } return; }
      this.hadPending = true;
      savePending(this.itemId, {
        kind: this.kind, epoch: this.epoch, seq: this.seq, rev: this.rev, at: Date.now(),
        inflight: this.inflight ? { bid: this.inflight.bid, base: this.inflight.base, orig: this.inflight.orig } : null,
        queued: this.kept?.length ? [...this.kept, ...this.queued] : this.queued, seed: this.pendingSeed,
      });
    };
    clearTimeout(this.persistTimer);
    if (now) write(); else this.persistTimer = setTimeout(write, 0);
  }

  busy() { return !!(this.inflight || this.queued.length); }
  status(extra = {}) {
    this.persist();
    if ('error' in extra) this.error = extra.error;
    if ('offline' in extra) this.offline = extra.offline;
    const held = !!(this.blocked || this.paused);
    this.l.onStatus?.({
      saving: this.busy() && !held, unsent: this.busy(), offline: this.offline, error: this.error, readOnly: !this.canEdit,
      readOnlyReason: this.canEdit ? null : this.readOnlyReason || 'access', tooLarge: this.blocked === 'too_large', saveError: this.blocked === 'no_space' ? 'quota' : this.saveError, paused: this.paused,
    });
  }
  pending() { return [...(this.inflight?.ops || []), ...this.queued]; }
  view() { return this.confirmed && this.model.apply((VIEW_COPY[this.kind] || clone)(this.confirmed), this.pending()); }
  /** Sending works again (after a pause for sign-in or two-factor setup). */
  resumed() { if (this.paused) { this.paused = null; this.status({ offline: false }); } }
  /** Wait for this person to complete a step (see authStep), keeping everything; then try again. */
  pause(step) {
    this.paused = step;
    this.status({ offline: false });
  }
  body(extra) { return { conn: roomBus.connId, cid: this.cid, ...extra }; }

  /** A live connection id the server knows: wait for one (and ask for a new stream when ours is stale). */
  async connected() {
    if (roomBus.connId) return;
    await new Promise((r) => { const f = () => { roomBus.reconnect.delete(f); r(); }; roomBus.reconnect.add(f); });
  }

  /**
   * Join; resolves { content (null if the file has no content yet), canEdit }. With `since`, the server may answer
   * with just the changes after it (catch-up) instead of the content. Retries while the live connection is being
   * re-established.
   */
  async join(since = null) {
    for (let tries = 0; ; tries++) {
      await this.connected();
      try {
        const d = await post(`/api/rooms/${this.itemId}/join`, this.body({ kind: this.kind, since, epoch: this.epoch }));
        this.canEdit = d.canEdit;
        this.readOnlyReason = d.readOnly || null;
        this.saveError = d.saveError || null;
        this.paused = null;
        this.members = new Map(d.members.filter((m) => !(m.conn === roomBus.connId && m.cid === this.cid)).map((m) => [`${m.conn}|${m.cid}`, { conn: m.conn, userId: m.userId, cursor: m.cursor }]));
        this.l.onMembers?.(this.members);
        this.l.onAccess?.({ canEdit: d.canEdit, reason: this.readOnlyReason });
        if (this.cursor) this.sendCursor(this.cursor, true);
        return d;
      } catch (e) {
        // Our live connection is unknown (the server restarted, or the stream is being replaced): get a new one.
        if (e.status === 409 && e.data?.rejoin && tries < 5) { roomBus.connId = null; roomBus.kick?.(); await wait(500 * (tries + 1)); continue; }
        throw e;
      }
    }
  }

  /**
   * First join: the content to edit. Changes this browser kept from an earlier visit (unsent when the page closed)
   * are put back on top and sent again.
   */
  async open() {
    if (this.l.beforeJoin) await this.l.beforeJoin();
    if (this.closing || this.closed) throw new Error('closed'); // shut while waiting
    const [d, kept] = await Promise.all([this.join(), loadPending(this.itemId)]);
    this.seq = d.seq; this.confirmed = d.content; this.epoch = d.epoch; this.rev = d.rev ?? null;
    let content = d.content;
    let rec = kept && kept.kind === this.kind && d.canEdit ? kept : null;
    // The page closed just after this browser's own conversion reached the server, before the changes made on it
    // did: the room holds exactly that conversion (nobody has changed it since), so the changes still fit on top.
    if (rec && rec.seed && content !== null && JSON.stringify(content) === JSON.stringify(rec.seed)) rec = { ...rec, seed: null, inflight: null, queued: [...(rec.inflight?.orig || []), ...(rec.queued || [])] };
    // They were made on this browser's own conversion of the file, but someone else has given the server theirs
    // since, or the file was saved since: they can't be placed in it. Say so rather than apply them in the wrong places.
    if (rec && rec.seed && (content !== null || (rec.rev && d.rev && rec.rev !== d.rev))) {
      rec = null;
      savePending(this.itemId, null);
      this.error = 'Changes you made earlier on this file couldn’t be sent: someone else started editing it meanwhile. Please make them again.';
    }
    if (rec) {
      this.hadPending = true;
      // The file had no live content and this browser had converted it: keep that conversion (the kept changes refer to it).
      if (content === null && rec.seed) { this.pendingSeed = rec.seed; this.confirmed = clone(rec.seed); content = rec.seed; }
      const waiting = [...(rec.inflight?.orig || []), ...(rec.queued || [])];
      if (this.confirmed !== null) {
        if (rec.inflight && rec.epoch === d.epoch && !this.pendingSeed) {
          // Same room: send the batch exactly as made (if the server already took it, its id says so).
          this.inflight = { bid: rec.inflight.bid, base: rec.inflight.base, orig: rec.inflight.orig, ops: rec.inflight.orig, restored: true };
          this.queued = rec.queued || [];
        } else this.queued = waiting;
        if (waiting.length) { content = this.view(); this.restored = waiting.length; }
      } else if (waiting.length) {
        // The room has no content yet (it is made from the file in this browser: see seed()). The kept changes go
        // on top of it then, instead of being forgotten.
        this.kept = waiting;
        this.restored = waiting.length;
      }
    } else if (kept) savePending(this.itemId, null);
    this.status({ offline: false, error: this.error || null });
    if (this.inflight) this.sendBatch(this.inflight); else this.flush();
    return { content, canEdit: d.canEdit, restored: this.restored || 0 };
  }

  /**
   * The file had no content: provide it (the first editor converts the uploaded file). By default nothing is sent
   * yet: opening a file to look at it must not change it, so the content goes to the server with the first change
   * (and if someone else gave it first, theirs is used — see seedNow). `now`: send it at once.
   */
  async seed(content, { now = false } = {}) {
    const prepared = this.model.prepare ? this.model.prepare(clone(content)) : clone(content);
    if (!now) {
      this.pendingSeed = prepared;
      this.confirmed = clone(prepared);
      const kept = this.kept;
      this.kept = null;
      if (kept?.length) {
        if (fitsContent(this.kind, prepared, kept)) {
          // Changes kept from an earlier visit go on top of the file's content, and are sent.
          this.queued = [...kept, ...this.queued];
          this.status();
          this.flush();
          return this.view();
        }
        this.status({ error: 'Changes you made earlier on this file couldn’t be sent: someone else started editing it meanwhile. Please make them again.' });
      }
      return clone(prepared);
    }
    // The revision of the file this copy was made from: the server refuses it when the file was saved since.
    const d = await post(`/api/rooms/${this.itemId}/seed`, this.body({ content: prepared, rev: this.rev }));
    this.seq = d.seq; this.confirmed = d.content; this.epoch = d.epoch || this.epoch;
    this.pendingSeed = null;
    return d.content;
  }
  /** Give the converted content to the server before the first change goes out. */
  async seedNow() {
    const mine = this.pendingSeed;
    const d = await post(`/api/rooms/${this.itemId}/seed`, this.body({ content: mine, rev: this.rev }));
    this.pendingSeed = null;
    this.epoch = d.epoch || this.epoch;
    if (JSON.stringify(d.content) === JSON.stringify(mine)) { this.seq = Math.max(this.seq, d.seq); return; }
    // Someone else opened and changed the file at the very same moment and gave theirs first: show theirs. The
    // changes made here refer to this browser's own conversion, so they can't be applied; say so.
    this.seq = d.seq; this.confirmed = d.content;
    const lost = this.queued.length;
    this.queued = [];
    this.l.onContent?.(this.view(), { remote: true });
    if (lost) this.status({ error: 'Someone else started editing this file at the same moment; your first change couldn’t be applied. Please make it again.' });
  }

  /**
   * After a reconnect or an out-of-step answer: join again. If the room is the same one, the server sends what was
   * missed and it's taken like any other changes; otherwise (it started over) its content replaces `confirmed`
   * and this person's waiting changes go on top. Nothing waiting is dropped if joining fails. One at a time.
   */
  rejoin() {
    if (this.joining) return this.joining;
    this.joining = (async () => {
      const had = this.confirmed;
      this.early.clear();
      try {
        const d = await this.join(this.seq);
        if (d.epoch === this.epoch && Array.isArray(d.catchup)) {
          for (const e of d.catchup) this.take(e.seq, e.reset ? { type: 'reset', content: e.content } : { type: 'ops', ops: e.ops, bid: e.bid }, true);
        } else {
          // A new room (the server restarted): start from its content; waiting changes are sent again on top.
          // The server reads the file as saved (documents, workbooks, presentations): this browser's copy, however
          // old, is never put back over it. Only a file without content yet takes this browser's copy, and only
          // when the file wasn't saved since that copy was made (else the server refuses it: see reloadStale).
          this.epoch = d.epoch;
          this.seq = d.seq;
          this.confirmed = d.content;
          if (d.content !== null) this.rev = d.rev ?? this.rev;
          if (this.confirmed === null && had && this.canEdit) await this.seed(had, { now: true });
          if (this.inflight) { this.queued = [...this.inflight.ops, ...this.queued]; this.inflight = null; }
          this.l.onContent?.(this.view(), { remote: true });
        }
        this.status({ offline: false, error: null });
      } catch (e) {
        // Giving the new room this browser's copy failed: keep showing it, and start over next time.
        if (this.confirmed === null && had && e.data?.code !== 'stale') { this.confirmed = had; this.epoch = null; }
        const step = authStep(e);
        if (step) {
          // Nothing is lost: everything waits here until this person has signed in again / completed the step.
          this.pause(step);
          if (!this.closed) setTimeout(() => this.onRe(), PAUSE_RETRY_MS);
        } else if (e.data?.code === 'stale') {
          this.joining = null;
          this.reloadStale();
          return;
        } else {
          this.status({ offline: true, error: e.status === 403 ? 'access' : null });
          if (!this.closed && e.status !== 403 && e.status !== 404) setTimeout(() => this.onRe(), 3000);
        }
      } finally {
        this.joining = null;
      }
      // The batch that was on its way: send it again exactly as made (the server moves it, or recognises it).
      if (this.inflight) this.sendBatch(this.inflight); else this.flush();
    })();
    return this.joining;
  }

  /**
   * This browser's copy of a file without content was made before the file was last saved (the server refused it):
   * open the file again from what is saved. This person's waiting changes are kept (in this browser) and go on top.
   */
  reloadStale() {
    if (this.inflight) { this.queued = [...this.inflight.ops, ...this.queued]; this.inflight = null; }
    this.pendingSeed = null;
    this.confirmed = null;
    this.persist(true);
    this.onEvent({ type: 'reload', reason: 'stale' });
  }

  /** This person changed the document (already shown in their editor). `derived`: values for previews. */
  send(ops, derived) {
    if (!ops?.length || this.closed || !this.canEdit) return;
    // A loop, not push(...ops): a big paste or clear can be 100,000+ changes, more than a call's argument limit.
    for (const op of ops) this.queued.push(op);
    if (derived) this.derived = derived;
    // Held back because the file was too large: a new change may make it smaller, so try again with it.
    if (this.blocked === 'too_large' || this.blocked === 'no_space') { this.blocked = null; clearTimeout(this.retryTimer); }
    this.flush();
    // Once the edits settle, send the preview / search text of the final state (it isn't worked out per key).
    this.needDerive = true;
    clearTimeout(this.deriveTimer);
    this.deriveTimer = setTimeout(() => this.sendDerived(), 1500);
  }
  /** fn() -> values the server can't compute (formula results, plain text…), sent after edits settle. */
  setDerive(fn) { this.deriveFn = fn; }
  /** fn(): turn what the editor has on screen but not reported yet into changes (called when the page closes). */
  setFlush(fn) { this.flushFn = fn; }
  async sendDerived() {
    if (!this.needDerive || !this.deriveFn || this.closed || !this.canEdit) return;
    if (this.joining || this.busy()) { this.deriveTimer = setTimeout(() => this.sendDerived(), 1000); return; }
    let derived;
    try { derived = this.deriveFn(); } catch { return; }
    this.needDerive = false;
    if (!derived) return;
    try { await post(`/api/rooms/${this.itemId}/ops`, this.body({ base: this.seq, ops: [], derived })); } catch { this.needDerive = true; }
  }

  /** Changes are held back (see status: tooLarge, paused): sent again after `ms`, or with the next change. */
  holdBack(blocked, ms) {
    this.blocked = blocked;
    this.status({ offline: false });
    clearTimeout(this.retryTimer);
    if (ms && !this.closed) this.retryTimer = setTimeout(() => { if (this.blocked === blocked) this.blocked = null; this.status(); this.flush(); }, ms);
  }

  async flush() {
    if (this.joining || this.inflight || this.closed || this.confirmed === null || !this.queued.length || this.blocked) return;
    if (this.pendingSeed) {
      if (this.seeding) return;
      this.seeding = this.seedNow()
        .catch((e) => {
          const step = authStep(e);
          if (step) { this.pause(step); if (!this.closed) setTimeout(() => this.flush(), PAUSE_RETRY_MS); return; }
          if (e.data?.code === 'stale') { this.reloadStale(); return; }
          // Too large to save (or not accepted at all): this person's work stays here and in this browser; say so
          // instead of "Saving…" for ever.
          if (e.status === 413 || e.status === 507) { this.holdBack(noSpace(e) ? 'no_space' : 'too_large', TOO_LARGE_RETRY_MS); return; }
          if (e.status === 400) { this.holdBack('refused', 0); this.status({ error: e.message || 'refused' }); return; }
          this.status({ offline: !e.status, error: e.status === 403 ? 'access' : null });
          if (!e.status && !this.closed) setTimeout(() => this.flush(), 3000);
        })
        .finally(() => { this.seeding = null; if (!this.pendingSeed) this.flush(); });
      return;
    }
    // A big edit (sorting thousands of rows, a long fill or paste) goes in several batches, one after another, each
    // within what the server takes in one request (number of changes and size).
    const n = chunkSize(this.queued);
    const ops = n >= this.queued.length ? this.queued : this.queued.slice(0, n);
    this.queued = n >= this.queued.length ? [] : this.queued.slice(n);
    const batch = { bid: newId(`${this.cid}.`), base: this.seq, orig: ops, ops };
    this.inflight = batch;
    this.status();
    this.sendBatch(batch);
  }

  /** Send a batch until it's confirmed, refused, or replaced (one loop per batch). */
  async sendBatch(batch) {
    if (this.sending === batch) return;
    this.sending = batch;
    // Still this batch? (Others' changes arriving meanwhile replace the `inflight` object — moved past them — but
    // not its id; a rejoin that took over clears it.)
    const ours = () => this.inflight?.bid === batch.bid;
    let tries = 0;
    for (;;) {
      try {
        const d = await post(`/api/rooms/${this.itemId}/ops`, this.body({ base: batch.base, ops: batch.orig, bid: batch.bid, derived: this.derived }));
        if (!ours()) { if (this.sending === batch) this.sending = null; return; } // a rejoin took over (and caught up with this batch)
        this.sending = null;
        this.derived = null;
        if (this.paused) this.resumed();
        if (d.seq <= this.seq) { this.inflight = null; this.status(); this.flush(); return; } // already taken in
        this.take(d.seq, { type: 'ack', ops: d.ops, bid: batch.bid });
        return;
      } catch (e) {
        if (this.closed || !ours()) { if (this.sending === batch) this.sending = null; return; }
        const step = authStep(e);
        if (step) {
          // Signed out, or a step to complete first (two-factor setup, a new password): everything is kept, here
          // and in this browser, and sent once that's done.
          this.pause(step);
          await wait(PAUSE_RETRY_MS);
          if (this.closed || !ours()) { if (this.sending === batch) this.sending = null; return; }
          continue;
        }
        if (e.status === 409 && e.data?.rejoin && batch.restored) {
          // A batch kept from an earlier visit, made on a version too old to move past: send its changes again on top.
          this.sending = null; this.inflight = null; this.queued = [...batch.orig, ...this.queued];
          this.status({ offline: true }); this.rejoin(); return;
        }
        if (e.status === 409 && e.data?.rejoin) { this.sending = null; this.status({ offline: true }); this.rejoin(); return; }
        if (e.status === 413 || e.status === 507 || e.data?.code === 'too_large') {
          // The file would be too large to save: these changes are kept (shown, and kept in this browser), not
          // undone, and go again with the next change (removing a picture makes room) or in a while.
          this.sending = null;
          this.queued = [...this.inflight.ops, ...this.queued];
          this.inflight = null;
          this.holdBack(noSpace(e) ? 'no_space' : 'too_large', TOO_LARGE_RETRY_MS);
          return;
        }
        if (e.status === 403 || e.status === 400) {
          // Refused: never silently. Losing edit rights makes the file read-only; other refusals are reported.
          this.sending = null;
          this.inflight = null;
          if (e.status === 403) {
            this.canEdit = false; this.queued = [];
            this.readOnlyReason = e.data?.code === 'locked' || e.data?.code === 'legal_hold' ? e.data.code : 'access';
            this.l.onAccess?.({ canEdit: false, reason: this.readOnlyReason });
          }
          this.status({ error: e.status === 403 ? 'access' : e.message || 'refused' });
          this.l.onContent?.(this.view(), { remote: true });
          this.flush();
          return;
        }
        this.status({ offline: true });
        await wait(Math.min(15000, 500 * 2 ** tries++));
        if (!ours()) { if (this.sending === batch) this.sending = null; return; }
      }
    }
  }

  onEvent(d) {
    if (this.closed) return;
    const key = `${d.conn}|${d.cid}`;
    if (d.type === 'ops' || d.type === 'reset') this.take(d.seq, d);
    else if (d.type === 'join') { this.members.set(key, { conn: d.conn, userId: d.userId, cursor: null }); this.l.onMembers?.(this.members); }
    else if (d.type === 'leave') { this.members.delete(key); this.l.onMembers?.(this.members); }
    else if (d.type === 'presence') { const m = this.members.get(key) || { conn: d.conn, userId: d.userId }; this.members.set(key, { ...m, cursor: d.cursor }); this.l.onMembers?.(this.members); }
    else if (d.type === 'access') {
      // Edit rights changed: why it's now read-only ('access', 'locked': checked out by someone else, 'legal_hold').
      this.canEdit = !!d.canEdit;
      this.readOnlyReason = this.canEdit ? null : d.reason || 'access';
      if (!this.canEdit) { this.queued = []; this.inflight = null; this.l.onContent?.(this.view(), { remote: true }); }
      this.l.onAccess?.({ canEdit: this.canEdit, reason: this.readOnlyReason });
      this.status({ error: this.canEdit ? null : 'access' });
    } else if (d.type === 'status') {
      // The server took the changes but couldn't write the file (disk full, storage quota, too large): it keeps trying.
      this.saveError = d.saveError || null;
      this.status();
    } else if (d.type === 'closed') { this.status({ error: 'closed' }); this.l.onClosed?.(); }
    else if (d.type === 'reload') {
      this.closed = true; this.unsub(); roomBus.reconnect.delete(this.onRe); clearTimeout(this.retryTimer);
      if (typeof window !== 'undefined') window.removeEventListener('beforeunload', this.onUnload);
      // reason: 'stale' (this copy was older than the file), 'locked' / 'legal_hold' (the last changes couldn't be saved).
      this.l.onReload?.(d.reason ? { reason: d.reason } : undefined);
    }
  }

  /**
   * Changes numbered by the server are taken strictly in order (an answer can overtake a relayed change). A
   * change carrying this person's own batch id (seen when catching up) confirms that batch.
   */
  take(seq, ev, quiet = false) {
    if (seq <= this.seq) return;
    this.early.set(seq, ev);
    const remoteOps = [];
    let remote = false;
    while (this.early.has(this.seq + 1)) {
      const e = this.early.get(this.seq + 1);
      this.early.delete(this.seq + 1);
      this.seq += 1;
      const mine = this.inflight && e.bid && e.bid === this.inflight.bid;
      if (e.type === 'ack' || mine) {
        this.model.apply(this.confirmed, e.ops);
        this.inflight = null;
      } else if (e.type === 'reset') {
        this.confirmed = e.content; remote = true;
        this.pendingSeed = null; // someone else gave the content first: this browser's conversion is dropped
      } else {
        this.model.apply(this.confirmed, e.ops);
        if (this.inflight) this.inflight = { ...this.inflight, ops: this.model.transform(this.inflight.ops, e.ops) };
        this.queued = this.model.transform(this.queued, e.ops);
        for (const op of e.ops) remoteOps.push(op);
        remote = true;
      }
    }
    if (remote) this.l.onContent?.(this.view(), { remote: true, ops: remoteOps });
    if (!quiet) this.status();
    if (!this.inflight) this.flush();
  }

  /** Where this person is (selection, caret). Sent at most a few times a second. */
  sendCursor(cursor, now = false) {
    this.cursor = cursor;
    if (this.closed || !roomBus.connId) return;
    clearTimeout(this.cursorTimer);
    const go = () => post(`/api/rooms/${this.itemId}/presence`, this.body({ cursor: this.cursor })).catch(() => {});
    if (now) go(); else this.cursorTimer = setTimeout(go, 120);
  }

  /** Leave the room once everything waiting has been sent (at most 30 s), still taking others' changes meanwhile. */
  async close() {
    if (this.closing || this.closed) return;
    this.closing = true;
    clearTimeout(this.cursorTimer);
    clearTimeout(this.deriveTimer);
    const until = Date.now() + 30000;
    // (Changes held back — too large to save, or waiting for a sign-in — can't go now: they stay in this browser.)
    while ((this.busy() || this.joining) && Date.now() < until && this.canEdit && !this.blocked && !this.paused) { this.flush(); await wait(150); }
    clearTimeout(this.retryTimer);
    if (this.needDerive) await this.sendDerived();
    this.closed = true;
    this.persist(true); // anything still unsent stays in this browser for next time
    this.unsub();
    roomBus.reconnect.delete(this.onRe);
    if (typeof window !== 'undefined') window.removeEventListener('beforeunload', this.onUnload);
    post(`/api/rooms/${this.itemId}/leave`, this.body({})).catch(() => {});
  }
}

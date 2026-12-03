/**
 * The authoritative shared workspace.
 *
 * All entities live in memory (loaded from SQLite at start) and every accepted change is written through to
 * the database in one transaction per request. Each user only ever sees a *view*: the items they have access
 * to (owner, share, team membership — the same accessOf() the browser uses), their own notifications and
 * settings, and so on. Changes arrive as field-level operations (see src/data/sync/core.js); each one is
 * checked against the user's permissions and against concurrent edits before it is applied.
 */
import { accessOf, canEdit, canManage, canCommentAccess, isTrashedDeep, ancestors, teamRoleOf, blocksPermanentDelete, canForceUnlock, descendantIds } from '../../src/store/selectors.js';
import { hashValue, entityKey, LIST_COLLECTIONS } from '../../src/data/sync/core.js';
import { ORG } from '../../src/data/mockData.js';
import { randomToken } from './auth.js';
import { employeeIdOwner } from './users.js';

export class Reject extends Error {
  constructor(reason, status = 409) { super(reason); this.status = status; }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const READER_FIELDS = new Set(['lastOpened', 'favorite', 'linkLog']);
const COMMENT_FIELDS = new Set(['comments', 'annotations']);
const MANAGE_FIELDS = new Set(['sharedWith', 'link', 'ownerId']);
const SERVER_FIELDS = new Set(['favoriteBy', 'openedBy']);
/** Set by the server on each item it sends: { blobKey: etag } for the bytes it stores (read-only for clients). */
export const BYTES_FIELD = '_bytes';
/** Fields that are personal although they sit on the item: stored per user, shown as the plain field. */
const PER_USER = { favorite: 'favoriteBy', lastOpened: 'openedBy' };
/** Stands in for a link password digest: the digest itself never leaves the server. */
export const HIDDEN_SECRET = Object.freeze({ alg: 'hidden' });
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
const NEWEST_FIRST = new Set(['notifications', 'audit', 'sessions', 'tasks', 'approvals', 'signRequests', 'fileRequests']);
const LIST_LIMITS = { audit: 5000, journal: 5000, notifications: 5000 };
const USER_FIELDS_SELF = new Set(['name', 'title', 'dept', 'color', 'avatar', 'phone', 'timeZone', 'language', 'location']);
const ROLES = ['Admin', 'Member', 'Guest'];
const STATUSES = ['active', 'disabled', 'invited'];

// Hash of an object, cached by identity (stored entities are never mutated in place).
const hashCache = new WeakMap();
function hashOf(o) {
  if (!isObj(o)) return hashValue(o);
  let h = hashCache.get(o);
  if (h === undefined) { h = hashValue(o); hashCache.set(o, h); }
  return h;
}

export const defaultOrg = () => JSON.parse(JSON.stringify({ ...ORG, legalHolds: [] }));

export class Workspace {
  /** db: see ./db.js. */
  constructor(db) {
    this.db = db;
    this.load();
  }

  load() {
    this.items = {};
    this.lists = new Map(LIST_COLLECTIONS.filter((c) => c !== 'users' && c !== 'sessions').map((c) => [c, { map: new Map(), min: 0, max: 0 }]));
    this.org = null;
    for (const r of this.db.entities()) {
      if (r.coll === 'items') this.items[r.id] = r.data;
      else if (r.coll === 'org') this.org = r.data;
      else if (this.lists.has(r.coll)) {
        const l = this.lists.get(r.coll);
        l.map.set(r.id, { ord: r.ord, v: r.data });
        l.min = Math.min(l.min, r.ord); l.max = Math.max(l.max, r.ord);
      }
    }
    if (!this.org) { this.org = defaultOrg(); this.db.putEntity('org', 'org', 0, this.org); }
    this.tokens = new Map();
    for (const it of Object.values(this.items)) if (it.link?.token) this.tokens.set(it.link.token, it.id);
    this.reloadUsers();
    this.arrays = new Map();
    this.bytes = new Map(); // itemId -> { blobKey: etag }
    for (const b of this.db.allBlobs()) this.bytes.set(b.item_id, { ...(this.bytes.get(b.item_id) || {}), [b.key]: b.etag });
  }

  /** Stored bytes of an item changed (upload, copy, delete): re-read them. */
  bytesChanged(itemId) {
    const m = {};
    for (const b of this.db.blobsOfItem(itemId)) m[b.key] = b.etag;
    if (Object.keys(m).length) this.bytes.set(itemId, m); else this.bytes.delete(itemId);
  }
  bytesOf(itemId) { return this.bytes.get(itemId) || {}; }

  reloadUsers() {
    this.userRows = new Map(this.db.users().map((u) => [u.id, u]));
    this.usersArr = null;
    this.adoptDomain();
  }

  /**
   * The organization's email domain decides who is a colleague and who is "outside" (guest rules, external
   * sharing policy). A new workspace starts with the sample org's domain: until an admin sets one, take it from
   * the first admin's email so colleagues at the company's own domain aren't treated as outsiders.
   */
  adoptDomain() {
    if (!this.org || this.org.domainSetByAdmin) return;
    const users = [...this.userRows.values()];
    const domainOf = (e) => String(e || '').split('@')[1]?.toLowerCase() || '';
    const cur = String(this.org.domain || '').toLowerCase();
    if (!users.length || users.some((u) => domainOf(u.email) === cur)) return;
    const admin = users.filter((u) => u.role === 'Admin').sort((a, b) => (a.created_at || a.createdAt || 0) - (b.created_at || b.createdAt || 0))[0] || users[0];
    const d = domainOf(admin.email);
    if (!d || d === cur) return;
    this.org = { ...this.org, domain: d };
    this.db.putEntity('org', 'org', 0, this.org);
  }

  // ---- Read side ----

  publicUser(u) {
    const p = isObj(u.profile) ? u.profile : {};
    return { ...p, id: u.id, email: u.email, name: u.name, role: u.role, status: u.status, joined: p.joined || u.created_at };
  }
  users() {
    this.usersArr ||= [...this.userRows.values()].map((u) => this.publicUser(u));
    return this.usersArr;
  }
  /** A list collection as an array in display order (cached until it changes). */
  array(c) {
    let a = this.arrays.get(c);
    if (!a) {
      a = [...this.lists.get(c).map.entries()].sort((x, y) => x[1].ord - y[1].ord || (x[0] < y[0] ? -1 : 1)).map(([, e]) => e.v);
      this.arrays.set(c, a);
    }
    return a;
  }
  /** State object in the shape the browser's selectors expect, as seen by userId. */
  stateFor(userId) {
    return { items: this.items, teams: this.array('teams'), users: this.users(), org: this.org, meId: userId };
  }
  isAdmin(userId) { return this.userRows.get(userId)?.role === 'Admin'; }

  /** The user who owns the "My Folders" tree an item sits in (owner of its top folder). */
  driveOwner(it) {
    const top = ancestors(this.items, it.id)[0] || it;
    return top.ownerId;
  }

  /** How userId sees a stored item (see the notes at the top of the file). */
  viewItem(it, S, userId, visible) {
    const v = { ...it };
    delete v.favoriteBy; delete v.openedBy;
    v.favorite = !!it.favoriteBy?.[userId];
    v.lastOpened = it.openedBy?.[userId] ?? null;
    if (it.space === 'my' && this.driveOwner(it) !== userId) v.space = 'user';
    if (it.parentId && !(visible ? visible.has(it.parentId) : this.items[it.parentId] && accessOf(S, this.items[it.parentId]) !== 'none')) v.parentId = null;
    if (it.link?.secretHash) v.link = { ...it.link, secretHash: HIDDEN_SECRET };
    v[BYTES_FIELD] = this.bytesOf(it.id);
    return v;
  }

  visibleItems(userId) {
    const S = this.stateFor(userId);
    const set = new Set();
    for (const it of Object.values(this.items)) if (accessOf(S, it) !== 'none') set.add(it.id);
    return set;
  }

  sessionsList() {
    return this.db.recentSessions(Date.now() - 30 * 86400000).map((s) => ({
      id: s.id, userId: s.user_id, device: s.device || 'Browser', location: '', ip: s.ip || '', startedAt: s.created_at, lastActive: s.last_seen, endedAt: s.ended_at || null, endedBy: s.ended_by || null,
    }));
  }

  prefsOf(userId) {
    const p = this.db.prefs(userId) || {};
    return { settings: isObj(p.settings) ? p.settings : {}, recentSearches: Array.isArray(p.recentSearches) ? p.recentSearches : [] };
  }

  /** Is a list entry visible to the user? */
  listVisible(c, e, userId, admin, vis, S) {
    const sees = (id) => !!id && vis.has(id);
    switch (c) {
      case 'users': case 'teams': return true;
      case 'notifications': return e.userId === userId;
      case 'sessions': return admin || e.userId === userId;
      case 'audit': return admin || e.actorId === userId || sees(e.itemId) || (!!e.teamId && !!teamRoleOf(S, e.teamId, userId));
      case 'journal': return admin || e.actorId === userId || sees(e.itemId);
      case 'tasks': return admin || e.assigneeId === userId || e.createdBy === userId || sees(e.itemId);
      case 'approvals': return admin || e.requestedBy === userId || (e.approvers || []).some((a) => a.userId === userId) || sees(e.itemId);
      case 'signRequests': return admin || e.createdBy === userId || (e.signers || []).some((s) => s.userId === userId || s.email === this.userRows.get(userId)?.email) || sees(e.itemId);
      case 'fileRequests': return admin || e.createdBy === userId || sees(e.folderId);
      default: return false;
    }
  }

  /**
   * Everything userId can see: Map(entityKey -> { c, id, h, get(), pos }). h identifies the visible value, so
   * comparing it with what a client last received tells exactly which entities to send.
   */
  viewMap(userId) {
    const S = this.stateFor(userId);
    const admin = this.isAdmin(userId);
    const vis = this.visibleItems(userId);
    const out = new Map();
    for (const id of vis) {
      const it = this.items[id];
      const spaceUser = it.space === 'my' && this.driveOwner(it) !== userId;
      const parentHidden = !!it.parentId && !vis.has(it.parentId);
      const bytes = this.bytes.get(id);
      const h = `${hashOf(it)}|${it.favoriteBy?.[userId] ? 1 : 0}|${it.openedBy?.[userId] || ''}|${spaceUser ? 1 : 0}|${parentHidden ? 1 : 0}|${bytes ? JSON.stringify(bytes) : ''}`;
      out.set(entityKey('items', id), { c: 'items', id, h, get: () => this.viewItem(it, S, userId, vis) });
    }
    for (const [c, l] of this.lists) {
      for (const [id, e] of l.map) {
        if (!this.listVisible(c, e.v, userId, admin, vis, S)) continue;
        const pos = NEWEST_FIRST.has(c) ? 'front' : 'back';
        out.set(entityKey(c, id), { c, id, h: hashOf(e.v), get: () => e.v, pos, ord: e.ord });
      }
    }
    for (const u of this.users()) out.set(entityKey('users', u.id), { c: 'users', id: u.id, h: hashOf(u), get: () => u, pos: 'back' });
    for (const s of this.sessionsList()) {
      if (!admin && s.userId !== userId) continue;
      out.set(entityKey('sessions', s.id), { c: 'sessions', id: s.id, h: hashValue(s), get: () => s, pos: 'front' });
    }
    out.set(entityKey('org', 'org'), { c: 'org', id: 'org', h: hashOf(this.org), get: () => this.org });
    const prefs = this.prefsOf(userId);
    out.set(entityKey('prefs', userId), { c: 'prefs', id: userId, h: hashValue(prefs), get: () => prefs });
    return out;
  }

  /** The whole state userId may see, in the browser's state shape. */
  snapshot(userId, view = this.viewMap(userId)) {
    const state = { items: {}, org: null, settings: {}, recentSearches: [] };
    for (const c of LIST_COLLECTIONS) state[c] = [];
    const ords = new Map();
    for (const e of view.values()) {
      if (e.c === 'items') state.items[e.id] = e.get();
      else if (e.c === 'org') state.org = e.get();
      else if (e.c === 'prefs') Object.assign(state, e.get());
      else { state[e.c].push(e.get()); if (e.ord !== undefined) ords.set(e.get(), e.ord); }
    }
    for (const c of ['notifications', 'audit', 'journal', 'tasks', 'approvals', 'signRequests', 'fileRequests', 'teams']) {
      state[c].sort((a, b) => (ords.get(a) ?? 0) - (ords.get(b) ?? 0));
    }
    state.sessions.sort((a, b) => b.lastActive - a.lastActive);
    return state;
  }

  /** Changes since `sent` (Map key -> hash), updating `sent`. */
  delta(view, sent) {
    const changes = [];
    for (const [k, e] of view) {
      if (sent.get(k) === e.h) continue;
      changes.push({ c: e.c, id: e.id, v: e.get(), ...(e.pos && !sent.has(k) ? { pos: e.pos } : {}) });
      sent.set(k, e.h);
    }
    for (const k of [...sent.keys()]) {
      if (view.has(k)) continue;
      const i = k.indexOf('|');
      changes.push({ c: k.slice(0, i), id: k.slice(i + 1), v: null });
      sent.delete(k);
    }
    return changes;
  }

  // ---- Write side ----

  setItem(it) {
    const prev = this.items[it.id];
    this.items = { ...this.items, [it.id]: it };
    if (prev?.link?.token && prev.link.token !== it.link?.token) this.tokens.delete(prev.link.token);
    if (it.link?.token) this.tokens.set(it.link.token, it.id);
  }
  removeItem(id) {
    const prev = this.items[id];
    if (!prev) return;
    const items = { ...this.items };
    delete items[id];
    this.items = items;
    if (prev.link?.token) this.tokens.delete(prev.link.token);
  }

  /** Link object to store: keep the real password digest and a valid, unique random token. */
  sanitizeLink(next, prev, itemId) {
    if (!isObj(next)) return next == null ? null : prev ?? null;
    const out = { ...next };
    if (isObj(out.secretHash) && out.secretHash.alg === 'hidden') out.secretHash = prev?.secretHash ?? null;
    let token = TOKEN_RE.test(out.token || '') ? out.token : (TOKEN_RE.test(prev?.token || '') ? prev.token : null);
    if (token && this.tokens.has(token) && this.tokens.get(token) !== itemId) token = null;
    out.token = token || randomToken(24);
    return out;
  }

  /**
   * Apply a batch of operations from userId. Returns { changes, rejected, removedBlobs }: `changes` are the
   * touched entities as userId now sees them (null when gone), `rejected` lists refused operations with a reason.
   */
  apply(userId, ops, { ip = '' } = {}) {
    const actor = this.userRows.get(userId);
    if (!actor || actor.status !== 'active') throw new Reject('Your account is not active', 403);
    const before = { items: this.items, lists: new Map([...this.lists].map(([c, l]) => [c, l.map])) };
    const ctx = { userId, admin: actor.role === 'Admin', ip, dirty: new Set(), moved: new Set(), removedBlobs: [], usersChanged: false, prefs: null, sessionsChanged: false, notes: [] };
    const touched = [];
    const rejected = [];
    for (const op of Array.isArray(ops) ? ops : []) {
      if (!op || typeof op.c !== 'string' || op.id == null) continue;
      const id = String(op.id);
      touched.push([op.c, id]);
      // Copy-on-write for list maps touched in this batch (so `before` keeps the old entries).
      try {
        this.applyOne(ctx, { ...op, id });
      } catch (e) {
        if (!(e instanceof Reject)) throw e;
        rejected.push({ c: op.c, id, reason: e.message });
      }
    }
    this.fixSpaces(ctx);
    this.sideEffects(ctx, before);
    this.trimLists(ctx);
    this.persist(ctx);
    // What the actor now sees of each touched entity.
    const view = this.viewMap(userId);
    const changes = [];
    const seen = new Set();
    for (const [c, id] of touched) {
      const k = entityKey(c, id);
      if (seen.has(k)) continue;
      seen.add(k);
      const e = view.get(k);
      changes.push(e ? { c, id, v: e.get(), ...(e.pos ? { pos: e.pos } : {}) } : { c, id, v: null });
    }
    return { changes, rejected, removedBlobs: ctx.removedBlobs, changed: ctx.dirty.size > 0 || ctx.usersChanged || !!ctx.prefs || ctx.sessionsChanged };
  }

  applyOne(ctx, op) {
    switch (op.c) {
      case 'items': return this.applyItem(ctx, op);
      case 'org': return this.applyOrg(ctx, op);
      case 'prefs': return this.applyPrefs(ctx, op);
      case 'users': return this.applyUser(ctx, op);
      case 'sessions': return this.applySession(ctx, op);
      default:
        if (this.lists.has(op.c)) return this.applyList(ctx, op);
        throw new Reject('Unknown collection');
    }
  }

  /** Refuse a patch when a field it changes was changed by someone else since the client saw it. */
  checkBase(op, view) {
    for (const f of [...Object.keys(op.set || {}), ...(op.unset || [])]) {
      const h = hashValue(view?.[f]);
      if (op.base && h === op.base[f]) continue;
      if (op.set && f in op.set && h === hashValue(op.set[f])) continue; // already applied (a retry)
      if ((op.unset || []).includes(f) && view?.[f] === undefined) continue;
      throw new Reject(`Someone else changed this at the same time (${f})`);
    }
  }

  canWriteTo(S, parentId, space, userId) {
    if (parentId) {
      const p = this.items[parentId];
      return !!p && p.type === 'folder' && !isTrashedDeep(this.items, parentId) && canEdit(accessOf(S, p));
    }
    if (space === 'my') return true;
    if (typeof space === 'string' && space.startsWith('t')) return ['admin', 'organizer', 'editor'].includes(teamRoleOf(S, space, userId));
    return false;
  }

  applyItem(ctx, op) {
    const { userId } = ctx;
    const S = this.stateFor(userId);
    const cur = this.items[op.id];
    if (op.op === 'put') {
      const v = op.v;
      if (!isObj(v) || v.id !== op.id || !['file', 'folder', 'shortcut'].includes(v.type)) throw new Reject('Invalid item', 400);
      if (cur) {
        if (accessOf(S, cur) !== 'none' && hashValue(this.viewItem(cur, S, userId)) === hashValue(v)) return; // a retry
        throw new Reject('An item with this id already exists');
      }
      const parentId = v.parentId || null;
      const space = parentId ? this.items[parentId]?.space : (v.space === 'user' || !v.space ? 'my' : v.space);
      if (!this.canWriteTo(S, parentId, space, userId)) throw new Reject('You can’t add items here', 403);
      const it = { ...v, parentId, space, ownerId: userId, favoriteBy: v.favorite ? { [userId]: true } : {}, openedBy: v.lastOpened ? { [userId]: v.lastOpened } : {} };
      delete it.favorite; delete it.lastOpened; delete it[BYTES_FIELD];
      for (const f of SERVER_FIELDS) if (!(f in it)) it[f] = {};
      if (it.link) it.link = this.sanitizeLink(it.link, null, it.id);
      this.setItem(it);
      ctx.dirty.add(entityKey('items', it.id));
      return;
    }
    if (!cur) {
      if (op.op === 'del') return;
      throw new Reject('This item no longer exists', 404);
    }
    const access = accessOf(S, cur);
    if (access === 'none') throw new Reject('You don’t have access to this item', 403);
    const role = cur.space?.startsWith('t') ? teamRoleOf(S, cur.space, userId) : null;
    if (op.op === 'del') {
      if (!(canManage(access) || cur.ownerId === userId || ['admin', 'organizer'].includes(role))) throw new Reject('Only the owner can delete this permanently', 403);
      if (blocksPermanentDelete(S, op.id)) throw new Reject('This item is under a legal hold', 403);
      this.removeItem(op.id);
      ctx.dirty.add(entityKey('items', op.id));
      ctx.removedBlobs.push(op.id);
      return;
    }
    if (op.op !== 'patch') throw new Reject('Unknown operation', 400);
    const set = isObj(op.set) ? { ...op.set } : {};
    delete set[BYTES_FIELD];
    const unset = Array.isArray(op.unset) ? op.unset.filter((f) => typeof f === 'string' && f !== BYTES_FIELD) : [];
    const view = this.viewItem(cur, S, userId);
    this.checkBase({ ...op, set, unset }, view);
    const locked = cur.lock && cur.lock.by !== userId;
    for (const f of [...Object.keys(set), ...unset]) {
      if (f === 'id' || SERVER_FIELDS.has(f)) throw new Reject(`Field ${f} can’t be changed`, 400);
      if (READER_FIELDS.has(f)) continue;
      if (COMMENT_FIELDS.has(f)) { if (!canCommentAccess(access) && !(f === 'comments' && canEdit(access))) throw new Reject('You can’t comment on this item', 403); continue; }
      if (MANAGE_FIELDS.has(f)) { if (!(canManage(access) || cur.ownerId === userId)) throw new Reject('Only the owner can change sharing', 403); continue; }
      if (f === 'lock') {
        if (!canEdit(access)) throw new Reject('You can’t edit this item', 403);
        if (locked && !canForceUnlock(S, cur)) throw new Reject('Someone else has checked this file out', 409);
        continue;
      }
      if (!canEdit(access)) throw new Reject('You can’t edit this item', 403);
      if (locked) throw new Reject('Someone else has checked this file out', 409);
    }
    let next = { ...cur };
    for (const [f, val] of Object.entries(set)) {
      if (PER_USER[f]) {
        const m = { ...(cur[PER_USER[f]] || {}) };
        if (val) m[userId] = val; else delete m[userId];
        next[PER_USER[f]] = m;
      } else if (f === 'space' || f === 'parentId') {
        continue; // moves are handled below
      } else if (f === 'link') {
        next.link = this.sanitizeLink(val, cur.link, cur.id);
      } else if (f === 'ownerId') {
        if (!this.userRows.has(val)) throw new Reject('Unknown new owner', 400);
        next.ownerId = val;
      } else next[f] = val;
    }
    for (const f of unset) {
      if (PER_USER[f]) { const m = { ...(cur[PER_USER[f]] || {}) }; delete m[userId]; next[PER_USER[f]] = m; } else if (f !== 'space' && f !== 'parentId') delete next[f];
    }
    // Moves: the client sends parentId (and the space it shows). Space is always derived from the new parent.
    const target = 'parentId' in set ? (set.parentId || null) : view.parentId;
    const viewSpace = 'space' in set ? set.space : view.space;
    const movesParent = target !== view.parentId;
    const movesRoot = !target && viewSpace !== view.space && viewSpace !== 'user';
    if (movesParent || movesRoot) {
      if (!canEdit(access)) throw new Reject('You can’t move this item', 403);
      if (target) {
        if (target === cur.id || descendantIds(this.items, cur.id).includes(target)) throw new Reject('Can’t move a folder into itself', 400);
        if (!this.canWriteTo(S, target, null, userId)) throw new Reject('You can’t move items into that folder', 403);
        next.parentId = target; next.space = this.items[target].space;
      } else {
        const space = viewSpace === 'user' ? 'my' : viewSpace;
        if (space === 'my' && cur.ownerId !== userId) throw new Reject('Only the owner can move this to their own folders', 403);
        if (!this.canWriteTo(S, null, space, userId)) throw new Reject('You can’t move items there', 403);
        next.parentId = null; next.space = space;
      }
      if (next.space !== cur.space || next.parentId !== cur.parentId) ctx.moved.add(cur.id);
    }
    if (hashValue(next) === hashOf(cur)) return;
    next = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
    this.setItem(next);
    ctx.dirty.add(entityKey('items', cur.id));
  }

  /** After moves: everything inside a moved folder takes the folder's space. */
  fixSpaces(ctx) {
    for (const id of ctx.moved) {
      const root = this.items[id];
      if (!root) continue;
      for (const d of descendantIds(this.items, id)) {
        const it = this.items[d];
        if (it && it.space !== root.space) { this.setItem({ ...it, space: root.space }); ctx.dirty.add(entityKey('items', d)); }
      }
    }
  }

  applyOrg(ctx, op) {
    if (op.op !== 'patch' || op.id !== 'org') throw new Reject('Invalid operation', 400);
    const set = isObj(op.set) ? op.set : {};
    const unset = Array.isArray(op.unset) ? op.unset : [];
    if (!ctx.admin && [...Object.keys(set), ...unset].some((f) => !['labels', 'dataTemplates'].includes(f))) throw new Reject('Only admins can change organization settings', 403);
    this.checkBase({ ...op, set, unset }, this.org);
    const next = { ...this.org, ...set };
    for (const f of unset) delete next[f];
    if ('domain' in set) next.domainSetByAdmin = true;
    this.org = next;
    ctx.dirty.add(entityKey('org', 'org'));
  }

  applyPrefs(ctx, op) {
    if (op.op !== 'patch' || op.id !== ctx.userId) throw new Reject('You can only change your own settings', 403);
    const cur = ctx.prefs || this.prefsOf(ctx.userId);
    const next = { ...cur };
    for (const [k, v] of Object.entries(op.set || {})) if (k === 'settings' || k === 'recentSearches') next[k] = v;
    if (isObj(next.settings?.security)) {
      // Passwords live in the users table, never in settings.
      const { passwordHash, ...security } = next.settings.security; // eslint-disable-line no-unused-vars
      next.settings = { ...next.settings, security };
    }
    if (!Array.isArray(next.recentSearches)) next.recentSearches = [];
    ctx.prefs = next;
  }

  applyUser(ctx, op) {
    const row = this.userRows.get(op.id);
    if (op.op === 'put') throw new Reject('Add people in Admin Console → Users', 403);
    if (!row) { if (op.op === 'del') return; throw new Reject('Unknown user', 404); }
    if (op.op === 'del') {
      if (!ctx.admin) throw new Reject('Only admins can remove users', 403);
      if (op.id === ctx.userId) throw new Reject('You can’t remove your own account', 400);
      if (row.role === 'Admin' && this.activeAdmins().length <= 1) throw new Reject('This is the last admin', 400);
      this.db.deleteUser(op.id);
      ctx.usersChanged = true; ctx.sessionsChanged = true;
      this.reloadUsers();
      return;
    }
    const set = isObj(op.set) ? op.set : {};
    const unset = Array.isArray(op.unset) ? op.unset : [];
    const self = op.id === ctx.userId;
    for (const f of [...Object.keys(set), ...unset]) {
      if (f === 'id' || f === 'passwordHash' || f === 'joined') throw new Reject(`Field ${f} can’t be changed`, 400);
      if (!ctx.admin && !(self && USER_FIELDS_SELF.has(f))) throw new Reject('Only admins can change this', 403);
      if (self && (f === 'role' || f === 'status')) throw new Reject('You can’t change your own role or status', 400);
    }
    this.checkBase({ ...op, set, unset }, this.publicUser(row));
    const next = { ...this.publicUser(row), ...set };
    for (const f of unset) delete next[f];
    const email = String(next.email || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Reject('Enter a valid email', 400);
    const other = this.db.userByEmail(email);
    if (other && other.id !== row.id) throw new Reject('A user with this email already exists', 409);
    if ('employeeId' in set) {
      next.employeeId = String(set.employeeId ?? '').trim();
      if (next.employeeId.length > 60) throw new Reject('Employee ID is too long', 400);
      if (employeeIdOwner(this.db, next.employeeId, row.id)) throw new Reject('Another user already has this employee ID', 409);
      if (!next.employeeId) delete next.employeeId;
    }
    if (!ROLES.includes(next.role)) throw new Reject('Unknown role', 400);
    if (!STATUSES.includes(next.status)) throw new Reject('Unknown status', 400);
    if (row.role === 'Admin' && row.status === 'active' && (next.role !== 'Admin' || next.status !== 'active') && this.activeAdmins().length <= 1) throw new Reject('This is the last active admin', 400);
    const { id, email: _e, name, role, status, ...profile } = next; // eslint-disable-line no-unused-vars
    this.db.updateUser({ id: row.id, email, name: String(name || '').trim() || row.name, role, status, profile });
    if (status !== 'active' && row.status === 'active') { this.db.endUserSessions(row.id, ctx.userId); ctx.sessionsChanged = true; ctx.endedUser = row.id; }
    ctx.usersChanged = true;
    this.reloadUsers();
  }

  activeAdmins() { return [...this.userRows.values()].filter((u) => u.role === 'Admin' && u.status === 'active'); }

  applySession(ctx, op) {
    // Sessions are created by signing in; the browser can only end one (its own, or anyone's as an admin).
    if (op.op !== 'patch' || !op.set || !('endedAt' in op.set) || !op.set.endedAt) return;
    const s = this.db.sessionById(op.id);
    if (!s) return;
    if (s.user_id !== ctx.userId && !ctx.admin) throw new Reject('You can’t end someone else’s session', 403);
    if (this.db.endSession(op.id, ctx.userId)) { ctx.sessionsChanged = true; (ctx.endedSessions ||= []).push(op.id); }
  }

  /** Who may add / change / remove an entry of a shared list. */
  listAllowed(ctx, c, e, S, kind) {
    const { userId, admin } = ctx;
    if (admin) return true;
    const sees = (id) => !!id && !!this.items[id] && accessOf(S, this.items[id]) !== 'none';
    switch (c) {
      case 'notifications': return e.userId === userId;
      case 'audit': case 'journal': return kind === 'put';
      case 'teams': {
        if (kind === 'put') return this.userRows.get(userId)?.role !== 'Guest';
        return ['admin', 'organizer'].includes(teamRoleOf(S, e.id, userId));
      }
      case 'tasks': return e.createdBy === userId || e.assigneeId === userId || (kind !== 'del' && sees(e.itemId)) || (kind === 'del' && canManage(accessOf(S, this.items[e.itemId])));
      case 'approvals': return e.requestedBy === userId || (e.approvers || []).some((a) => a.userId === userId) || (kind === 'put' && sees(e.itemId));
      case 'signRequests': return e.createdBy === userId || (e.signers || []).some((s) => s.userId === userId) || (kind === 'put' && sees(e.itemId));
      case 'fileRequests': return e.createdBy === userId || (kind === 'put' && sees(e.folderId) && canEdit(accessOf(S, this.items[e.folderId])));
      default: return false;
    }
  }

  applyList(ctx, op) {
    const { userId } = ctx;
    const c = op.c;
    const l = this.lists.get(c);
    const cur = l.map.get(op.id);
    const S = this.stateFor(userId);
    if (op.op === 'put') {
      if (!isObj(op.v) || String(op.v.id) !== op.id) throw new Reject('Invalid entry', 400);
      if (cur) { if (hashValue(cur.v) === hashValue(op.v)) return; throw new Reject('An entry with this id already exists'); }
      let v = { ...op.v };
      // Who did it is decided by the server, not the browser.
      if (c === 'notifications') v.userId = userId;
      if (c === 'audit') v = { ...v, actorId: userId, ip: ctx.ip || v.ip };
      if (c === 'journal') v.actorId = v.actorId && ctx.admin ? v.actorId : userId;
      if (c === 'tasks' && !v.createdBy) v.createdBy = userId;
      if (!this.listAllowed(ctx, c, v, S, 'put')) throw new Reject('You can’t add this', 403);
      const front = op.pos === 'front';
      const ord = front ? --l.min : ++l.max;
      l.map = new Map(l.map).set(op.id, { ord, v });
      this.arrays.delete(c);
      ctx.dirty.add(entityKey(c, op.id));
      return;
    }
    if (!cur) { if (op.op === 'del') return; throw new Reject('This entry no longer exists', 404); }
    if (!this.listVisible(c, cur.v, userId, ctx.admin, this.visibleItems(userId), S)) throw new Reject('Not found', 404);
    if (!this.listAllowed(ctx, c, cur.v, S, op.op === 'del' ? 'del' : 'patch')) throw new Reject('You can’t change this', 403);
    if (op.op === 'del') {
      l.map = new Map(l.map); l.map.delete(op.id);
      this.arrays.delete(c);
      ctx.dirty.add(entityKey(c, op.id));
      return;
    }
    const set = isObj(op.set) ? op.set : {};
    const unset = Array.isArray(op.unset) ? op.unset : [];
    if ('id' in set || unset.includes('id')) throw new Reject('Invalid change', 400);
    if (c === 'notifications' && ('userId' in set || unset.includes('userId'))) throw new Reject('Invalid change', 400);
    this.checkBase({ ...op, set, unset }, cur.v);
    const v = { ...cur.v, ...set };
    for (const f of unset) delete v[f];
    l.map = new Map(l.map).set(op.id, { ord: cur.ord, v });
    this.arrays.delete(c);
    ctx.dirty.add(entityKey(c, op.id));
  }

  /** Notify the people a change is for: new shares, task assignments, approval requests, comments and mentions. */
  sideEffects(ctx, before) {
    const { userId } = ctx;
    const actorName = this.userRows.get(userId)?.name || 'Someone';
    const notify = (to, n) => {
      if (!to || to === userId || !this.userRows.has(to)) return;
      const key = { share: 'shares', comment: 'comments', upload: 'uploads', team: 'teamChanges' }[n.type];
      if (key && this.prefsOf(to).settings?.notifications?.[key] === false) return;
      ctx.notes.push({ id: `n_${randomToken(9)}`, at: Date.now(), read: false, actorId: userId, userId: to, ...n });
    };
    for (const k of ctx.dirty) {
      const i = k.indexOf('|'); const c = k.slice(0, i); const id = k.slice(i + 1);
      if (c === 'items') {
        const was = before.items[id]; const now = this.items[id];
        if (!now) continue;
        const preview = now.type === 'folder' ? `/shared-with-me?highlight=${id}` : `/shared-with-me?highlight=${id}&preview=${id}`;
        const had = new Set((was?.sharedWith || []).map((s) => s.userId));
        for (const s of now.sharedWith || []) if (!had.has(s.userId)) notify(s.userId, { type: 'share', text: `shared "${now.name}" with you (${s.role})`, link: preview });
        const oldC = new Set((was?.comments || []).map((x) => x.id));
        for (const cm of now.comments || []) {
          if (oldC.has(cm.id) || cm.userId !== userId) continue;
          const S = this.stateFor(now.ownerId);
          const mentioned = new Set((cm.mentions || []).filter((u) => this.items[id] && accessOf({ ...S, meId: u }, now) !== 'none'));
          for (const u of mentioned) notify(u, { type: 'comment', text: `mentioned you on "${now.name}": "${String(cm.text || '').slice(0, 80)}"`, link: `/folders?preview=${id}` });
          if (!mentioned.has(now.ownerId)) notify(now.ownerId, { type: 'comment', text: `commented on "${now.name}": "${String(cm.text || '').slice(0, 80)}"`, link: `/folders?preview=${id}` });
        }
      } else if (c === 'tasks' && !before.lists.get('tasks').has(id)) {
        const t = this.lists.get('tasks').map.get(id)?.v;
        const it = t && this.items[t.itemId];
        if (t) notify(t.assigneeId, { type: 'task', text: `assigned you a task${it ? ` on "${it.name}"` : ''}: "${t.title}"`, link: '/tasks' });
      } else if (c === 'approvals' && !before.lists.get('approvals').has(id)) {
        const a = this.lists.get('approvals').map.get(id)?.v;
        const it = a && this.items[a.itemId];
        for (const ap of a?.approvers || []) notify(ap.userId, { type: 'approval', text: `asked you to approve "${it?.name || 'a file'}"`, link: '/approvals' });
      }
    }
    if (!ctx.notes.length) return;
    const l = this.lists.get('notifications');
    l.map = new Map(l.map);
    for (const n of ctx.notes) { l.map.set(n.id, { ord: --l.min, v: n }); ctx.dirty.add(entityKey('notifications', n.id)); }
    this.arrays.delete('notifications');
    void actorName;
  }

  trimLists(ctx) {
    for (const [c, max] of Object.entries(LIST_LIMITS)) {
      const l = this.lists.get(c);
      if (l.map.size <= max) continue;
      const sorted = [...l.map.entries()].sort((a, b) => a[1].ord - b[1].ord);
      const drop = NEWEST_FIRST.has(c) ? sorted.slice(max) : sorted.slice(0, sorted.length - max);
      l.map = new Map(l.map);
      for (const [id] of drop) { l.map.delete(id); ctx.dirty.add(entityKey(c, id)); }
      this.arrays.delete(c);
    }
  }

  persist(ctx) {
    if (!ctx.dirty.size && !ctx.prefs) return;
    try {
      this.db.tx(() => {
        for (const k of ctx.dirty) {
          const i = k.indexOf('|'); const c = k.slice(0, i); const id = k.slice(i + 1);
          if (c === 'items') { const it = this.items[id]; if (it) this.db.putEntity('items', id, 0, it); else this.db.deleteEntity('items', id); } else if (c === 'org') this.db.putEntity('org', 'org', 0, this.org);
          else {
            const e = this.lists.get(c)?.map.get(id);
            if (e) this.db.putEntity(c, id, e.ord, e.v); else this.db.deleteEntity(c, id);
          }
        }
        if (ctx.prefs) this.db.setPrefs(ctx.userId, ctx.prefs);
      });
    } catch (e) {
      this.load(); // keep memory and database in step
      throw e;
    }
  }

  /** Add an entry to a list on the server's own behalf (e.g. an audit record for a sign-in). */
  record(c, entry) {
    const l = this.lists.get(c);
    l.map = new Map(l.map).set(entry.id, { ord: --l.min, v: entry });
    this.arrays.delete(c);
    this.db.putEntity(c, entry.id, l.map.get(entry.id).ord, entry);
  }

  /** Change one stored item on the server's own behalf (share-link visits and download counts). */
  patchItem(id, fn) {
    const it = this.items[id];
    if (!it) return null;
    const next = fn(it);
    if (!next || next === it) return it;
    this.setItem(next);
    this.db.putEntity('items', id, 0, next);
    return next;
  }
}

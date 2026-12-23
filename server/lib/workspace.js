/**
 * The authoritative shared workspace.
 *
 * All entities live in memory (loaded from SQLite at start) and every accepted change is written through to
 * the database in one transaction per request. Each user only ever sees a *view*: the items they have access
 * to (owner, share, team membership — the same accessOf() the browser uses), their own notifications and
 * settings, and so on. Changes arrive as field-level operations (see src/data/sync/core.js); each one is
 * checked against the user's permissions and against concurrent edits before it is applied.
 */
import v8 from 'node:v8';
import { accessOf, audienceOf, adoptChildIndex, shareActive, canEdit, canManage, canCommentAccess, isTrashedDeep, ancestors, teamRoleOf, blocksPermanentDelete, canForceUnlock, descendantIds, activeHolds, ownsToManage } from '../../src/store/selectors.js';
import { hashValue, entityKey, LIST_COLLECTIONS, delMeta, VERSION_HEAVY } from '../../src/data/sync/core.js';
import { ORG, LABELS, DATA_TEMPLATES, BRANDING } from '../../src/data/defaults.js';
import { randomToken } from './auth.js';
import { employeeIdOwner } from './users.js';
import { mediaRefs } from './mediaIndex.js';
import { scanText, SEVERITY } from '../../src/dlp/detect.js';
import { computeStatus } from '../../src/signatures/status.js';
import { CLIENT_AUDIT_ACTIONS, CLIENT_AUDIT_DETAILS, SERVER_AUDIT_ACTIONS } from './auditActions.js';
import { itemFieldProblem, itemSizeProblem, teamProblem, linkSecretProblem, labelsProblem, templatesProblem, legalHoldsProblem, MAX_FIELD_BYTES, MAX_ITEM_BYTES, discussionProblem } from './validate.js';

export class Reject extends Error {
  /** extra.code / extra.fields go back to the browser with the refusal (e.g. code 'conflict'). */
  constructor(reason, status = 409, extra = null) { super(reason); this.status = status; this.extra = extra; }
}
/**
 * Bookkeeping fields every edit sets: the last edit's values win, so two people changing different things about a
 * file (one renames it, another edits its description) don't refuse each other.
 */
const STAMP_FIELDS = new Set(['modifiedAt', 'modifiedBy']);

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** The domains in an allowed-domains list ("partner.com, @Other.org; x.net"): lower case, without a leading @. */
const domainSet = (list) => new Set(String(list || '').toLowerCase().split(/[\s,;]+/).map((d) => d.replace(/^@+/, '')).filter(Boolean));
/** A stored list, or an empty one if the value isn't a list (old or malformed data must never break a request). */
const arr = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const READER_FIELDS = new Set(['lastOpened', 'favorite']);
const COMMENT_FIELDS = new Set(['comments', 'annotations']);
// linkLog: written by the server only (share-link visits); the owner may clear it.
const MANAGE_FIELDS = new Set(['sharedWith', 'link', 'ownerId', 'linkLog']);
/** Outside guests: no My Folders of their own, and no sharing (see canWriteTo, guestShareProblem). */
const GUEST_NO_MY = 'Guests don’t have My Folders. Add files to a folder that is shared with you.';
const GUEST_NO_SHARING = 'Guests can’t share items or create share links';
/** Team folder roles an outside guest may have: Organizers and Admins add people, which shares the whole team folder. */
const GUEST_TEAM_ROLES = new Set(['editor', 'viewer']);
const GUEST_TEAM_ROLE = 'Outside guests can only be team Editors or Viewers';
/** An item's contents: frozen while a legal hold covers it (held data can't be rewritten or emptied). */
const HELD_FIELDS = new Set(['content', 'html', 'book', 'deck', 'sheet', 'slides', 'dataUrl', 'versions']);
const SERVER_FIELDS = new Set(['favoriteBy', 'openedBy']);
/** Sensitive-data findings marked "not sensitive" on a file (see canDismissDlp). */
const DLP_FIELDS = new Set(['dlpIgnore', 'dlpIgnoreOf']);
/** Set by the server on each item it sends: { blobKey: etag } for the bytes it stores (read-only for clients). */
export const BYTES_FIELD = '_bytes';
/** Fields that are personal although they sit on the item: stored per user, shown as the plain field. */
const PER_USER = { favorite: 'favoriteBy', lastOpened: 'openedBy' };
/** Stands in for a link password digest: the digest itself never leaves the server. */
export const HIDDEN_SECRET = Object.freeze({ alg: 'hidden' });
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
/** A new file request's id: at least 20 random characters after its prefix (see the app's newRequestId). */
const REQUEST_ID_RE = /^(fr_)?[A-Za-z0-9_-]{20,77}$/;
/** Stored entities (coll) for share-link tokens no longer in use: see retireToken. */
const RETIRED_TOKENS = 'retiredTokens';
const NEWEST_FIRST = new Set(['notifications', 'audit', 'sessions', 'tasks', 'approvals', 'signRequests', 'fileRequests']);
export const LIST_LIMITS = { audit: 20000, journal: 5000, notifications: 50000 };
/** Activity the server records for things people without an account do: trimmed before other server entries. */
const ANONYMOUS_AUDIT = new Set(['Sign-in failed', 'Files received via request']);
/** Notifications kept per person (one person's flood can't push out anyone else's). */
const NOTES_PER_USER = 500;
/**
 * Audit entries a browser may add: per request, and per person per hour. Generous enough for uploading a folder
 * tree of thousands of files; bounded so one browser can't flood the log (which keeps its newest LIST_LIMITS.audit).
 */
const AUDIT_PER_REQUEST = 1000;
const AUDIT_PER_HOUR = 5000;
const AUDIT_ENTRY_BYTES = 8 * 1024;
/**
 * Changes to one entity in one request. A browser sends one per entity (a few more when retrying); thousands of
 * patches to one large item would make the server compare it over and over.
 */
const OPS_PER_ENTITY = 50;
/**
 * A new team folder's storage limit when someone who isn't an admin makes it (admins choose their own, 50 GB in the
 * app); an admin can raise it in Admin Console. Larger, a member could escape their My Folders limit by making team
 * folders.
 */
export const MEMBER_TEAM_QUOTA = 5 * 1024 ** 3;
/** The organization's total storage every installation had built in before admins could set it (see load). */
const OLD_ORG_QUOTA = 1024 ** 4;
const ORG_FULL = 'Not enough storage space in your organization';
/** Stored bytes under this item id wait for their item: it doesn't exist, and it isn't one of the server's own (~media, ~prior:…). */
const isPendingItem = (items, itemId) => !!itemId && !String(itemId).startsWith('~') && !items[itemId];
/**
 * Item ids: they are also the keys of the item's stored bytes, so the same characters as blob keys, and never a
 * key of the server's own (presentation media are stored as media_<hash>, versions as <id>@v<no>).
 */
export const ITEM_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
export const itemIdProblem = (id) => (!ITEM_ID_RE.test(String(id)) || /^media_/i.test(String(id)) ? 'Invalid item id' : null);
/**
 * Free email providers: an address there says nothing about which organization someone belongs to, so the
 * organization's domain is never taken from one (every Gmail user would count as a colleague).
 */
export const PUBLIC_EMAIL_DOMAINS = new Set(`gmail.com googlemail.com yahoo.com yahoo.co.uk yahoo.com.ph ymail.com rocketmail.com outlook.com
hotmail.com hotmail.co.uk live.com msn.com icloud.com me.com mac.com aol.com proton.me protonmail.com pm.me zoho.com zohomail.com
gmx.com gmx.net mail.com yandex.com yandex.ru tutanota.com tuta.io fastmail.com hey.com qq.com 163.com 126.com naver.com
mail.ru web.de inbox.com`.split(/\s+/).filter(Boolean));
/** Fields of a legal hold a guest's browser gets (enough to know what's held, nothing about the matter). */
const GUEST_HOLD_FIELDS = ['id', 'active'];
const USER_FIELDS_SELF = new Set(['name', 'title', 'dept', 'color', 'avatar', 'phone', 'timeZone', 'language', 'location']);
/**
 * The longest each of those may be: everyone's browser gets everyone's profile (and every change to it), so none
 * may be large. A picture is a data: image or an address on this server (never someone else's: it would load in
 * every colleague's browser).
 */
const PROFILE_MAX = { name: 120, title: 120, avatar: 200 * 1024 };
const PROFILE_OTHER_MAX = 200;
/** The largest entry of a shared list (tasks, approvals, teams…); sign requests carry signature pictures. */
const LIST_ENTRY_BYTES = { signRequests: 4 * 1024 * 1024, teams: 512 * 1024, approvals: 256 * 1024 };
const LIST_ENTRY_DEFAULT = 64 * 1024;
const ROLES = ['Admin', 'Member', 'Guest'];
const STATUSES = ['active', 'disabled', 'invited'];
/** An approval's approvers are reminded at most this often (same as the app's APPROVAL_REMIND_GAP). */
export const APPROVAL_REMIND_GAP = 10 * 60000;

// Hash of an object, cached by identity (stored entities are never mutated in place).
const hashCache = new WeakMap();
function hashOf(o) {
  if (!isObj(o)) return hashValue(o);
  let h = hashCache.get(o);
  if (h === undefined) { h = hashValue(o); hashCache.set(o, h); }
  return h;
}
/**
 * Hash and JSON length of a field's value, remembered for the value itself: a stored value is never changed in
 * place, and an unchanged field keeps the same value from one version of an item to the next, so a large
 * document's text is hashed and measured once, not on every change someone makes to the file. Objects are
 * remembered by identity; long strings in a small cache of the most recent ones.
 */
const sizeCache = new WeakMap();
const LONG_STRING = 64 * 1024;
const longStrings = new Map(); // string -> { h, n } (most recent last)
function longStringInfo(s) {
  let e = longStrings.get(s);
  if (e) { longStrings.delete(s); longStrings.set(s, e); return e; }
  e = {};
  longStrings.set(s, e);
  if (longStrings.size > 64) longStrings.delete(longStrings.keys().next().value);
  return e;
}
function valueHash(v) {
  if (v !== null && typeof v === 'object') return hashOf(v);
  if (typeof v === 'string' && v.length >= LONG_STRING) { const e = longStringInfo(v); return (e.h ??= hashValue(v)); }
  return hashValue(v);
}
function valueSize(v) {
  if (v === undefined) return 0;
  if (v !== null && typeof v === 'object') { let n = sizeCache.get(v); if (n === undefined) { n = JSON.stringify(v).length; sizeCache.set(v, n); } return n; }
  if (typeof v === 'string' && v.length >= LONG_STRING) { const e = longStringInfo(v); return (e.n ??= JSON.stringify(v).length); }
  return JSON.stringify(v).length;
}
const fieldHash = (o, f) => valueHash(o[f]);
/** Do two values of a field differ? (identical values are never hashed) */
const fieldDiffers = (a, b, f) => a[f] !== b[f] && valueHash(a[f]) !== valueHash(b[f]);
/** itemSizeProblem (lib/validate.js) without writing out the whole item for every change (see valueSize). */
function changedItemSizeProblem(next, changed) {
  let total = 2;
  for (const f of Object.keys(next)) {
    if (next[f] === undefined) continue;
    const n = valueSize(next[f]);
    if (changed.includes(f) && (typeof next[f] === 'string' ? next[f].length : n) > MAX_FIELD_BYTES) return `${f} is too large`;
    total += n + JSON.stringify(f).length + 2;
  }
  return total > MAX_ITEM_BYTES ? 'This file’s details are too large' : null;
}

/**
 * A new installation's organization: the demo's policies and generic labels and templates, but none of the sample
 * company's details. Its name comes from first-run setup, its domain from the first admin's email (see
 * adoptDomain); an empty allowed-domains list means sharing with outsiders isn't limited to particular domains.
 */
export const defaultOrg = (name = '') => JSON.parse(JSON.stringify({
  ...ORG,
  name: String(name || '').trim().slice(0, 120) || 'My organization',
  domain: '',
  userQuota: 100 * 1024 ** 3, // 100 GB each (the server enforces it; the demo's 1 GB is too small for real work)
  quota: 0, // the organization's total: no limit until an admin sets one (Admin Console → Storage → Quotas)
  policies: { ...ORG.policies, allowedDomains: '' },
  labels: LABELS,
  dataTemplates: DATA_TEMPLATES,
  branding: { ...BRANDING, footerText: '', supportEmail: '' },
  legalHolds: [],
}));

// JSON of each stored item without the fields that differ from person to person, cached until the item changes
// (stored items are replaced, never changed in place). A sign-in then mostly glues cached text together.
const jsonCache = new WeakMap();
const PER_VIEW = new Set(['favoriteBy', 'openedBy', 'favorite', 'lastOpened', 'space', 'parentId', '_bytes', 'linkLog']);

/**
 * Share-link visitors' addresses (linkLog[].ip, recorded by the server) are shown in full only to the item's
 * owner, the people who manage its sharing and org admins; anyone else who can open the item sees them with the
 * last part hidden ("203.0.113.*", "2001:db8:85a3:*").
 */
export function maskIp(ip) {
  const a = String(ip || '');
  if (!a) return '';
  if (/^\d+\.\d+\.\d+\.\d+$/.test(a)) return a.replace(/\.\d+$/, '.*');
  if (a.includes(':')) return `${a.split(':').filter(Boolean).slice(0, 3).join(':')}:*`;
  return '*';
}
// linkLog array -> { full, masked } JSON text and the masked list (stored lists are replaced, never changed).
const logCache = new WeakMap();
function linkLogView(log) {
  let c = logCache.get(log);
  if (!c) {
    const masked = arr(log).map((e) => (e.ip ? { ...e, ip: maskIp(e.ip) } : e));
    c = { masked, fullJson: JSON.stringify(log), maskedJson: JSON.stringify(masked) };
    logCache.set(log, c);
  }
  return c;
}
/**
 * A file's contents (document HTML, workbook, deck, text, preview values, embedded data). A file whose contents are
 * large is sent without them, with LAZY_FIELD = { sig, size } instead: browsers fetch them (GET
 * /api/items/:id/content) when the file is opened, so signing in and live updates don't carry every document.
 */
export const CONTENT_FIELDS = ['html', 'book', 'deck', 'dataUrl', 'content', 'sheet', 'slides'];
export const LAZY_FIELD = '_lazy';
const LAZY_FROM = 48 * 1024; // bytes of contents above which a file's contents are fetched on demand
const TEXT_INLINE = 100 * 1024; // a large file's plain text up to this size is still sent with it (for search)
const lazyCache = new WeakMap(); // stored item -> { sig, size } | null
/** { sig, size } when this item's contents are sent on demand (null: sent with the item). */
export function lazyOf(it) {
  if (!it || it.type !== 'file') return null;
  let v = lazyCache.get(it);
  if (v !== undefined) return v;
  let size = 0;
  for (const f of CONTENT_FIELDS) {
    const x = it[f];
    if (x == null) continue;
    size += typeof x === 'string' ? x.length : JSON.stringify(x).length;
  }
  // The signature changes whenever the contents may have: a browser keeps contents it loaded only while it matches.
  // The plain text (content) still comes along when it's modest: search and snippets use it.
  const keepText = typeof it.content === 'string' && it.content.length <= TEXT_INLINE;
  const fields = CONTENT_FIELDS.filter((f) => it[f] != null && !(f === 'content' && keepText));
  v = size > LAZY_FROM && fields.length ? { sig: `${it.version || 1}.${it.modifiedAt || 0}.${size}`, size, fields } : null;
  lazyCache.set(it, v);
  return v;
}
/**
 * What an item holds in the server's memory beyond its few small details: its contents (CONTENT_FIELDS) and its
 * meta. Counted against storage quotas like stored bytes (see sizeOf) and against the memory all contents may take
 * (see checkContent). Characters of the JSON, as for lazyOf.
 */
const HEAVY_FIELDS = [...CONTENT_FIELDS, 'meta'];
const heavyCache = new WeakMap(); // stored item -> its heavy size (stored items are replaced, never changed)
export function contentBytes(it) {
  if (!it || typeof it !== 'object') return 0;
  let n = heavyCache.get(it);
  if (n !== undefined) return n;
  n = 0;
  for (const f of HEAVY_FIELDS) {
    const x = it[f];
    if (x == null) continue;
    n += typeof x === 'string' ? x.length : valueSize(x);
  }
  heavyCache.set(it, n);
  return n;
}
/** Most contents one item may hold (all of CONTENT_FIELDS and meta together). */
export const MAX_CONTENT_TOTAL = 40 * 1024 * 1024;
/**
 * Most contents all items together may hold by default (the server keeps them all in memory, and reads them all
 * at start-up): a third of the memory Node.js may use. CONTENT_MEMORY_MB sets it (0: no limit).
 */
export const defaultContentBudget = () => Math.floor(v8.getHeapStatistics().heap_size_limit / 3);
/**
 * The part of that budget the contents of one place may take (a person's My Folders, or a team folder: see
 * usageKey), so one person can't fill the memory every other person's edits need: CONTENT_SHARE of it, but never
 * less than one item's most (MAX_CONTENT_TOTAL). Workspace.contentShare sets the fraction (tests).
 */
export const CONTENT_SHARE = 0.2;
export const contentShareOf = (budget, fraction = CONTENT_SHARE) => Math.max(Math.floor(budget * fraction), MAX_CONTENT_TOTAL);
/** The item as browsers get it: without its contents when they're large (see lazyOf). */
function lightItem(it) {
  const lz = lazyOf(it);
  if (!lz) return it;
  const o = { ...it };
  for (const f of lz.fields) delete o[f];
  o[LAZY_FIELD] = lz;
  return o;
}
const isTeamSpace = (space) => typeof space === 'string' && space.startsWith('t');
/** Item fields that decide who can see an item (and everything inside it). */
const ACCESS_FIELDS = ['space', 'ownerId', 'parentId', 'sharedWith'];
const EMPTY = new Set();
const ALL = Symbol('everyone');
const addTo = (map, key, id) => { let s = map.get(key); if (!s) map.set(key, s = new Set()); s.add(id); };
const takeFrom = (map, key, id) => { const s = map.get(key); if (s) { s.delete(id); if (!s.size) map.delete(key); } };

/**
 * What changed since live updates were last sent (see drain()). items: id -> the item before the first change
 * (undefined when it didn't exist); lists: key -> { c, id, prev }.
 */
/** Where a version's stored contents are counted (Workspace.vsize). */
const versionKey = (itemId, versionId) => `${itemId}\n${versionId}`;
/** Bytes a version's contents take stored (as JSON, see db.putVersionData). */
const storedVersionBytes = (heavy) => Buffer.byteLength(JSON.stringify(heavy));
/** A version's contents still carried inline (VERSION_HEAVY fields), or null when it has none. */
const heavyOfVersion = (v) => {
  let heavy = null;
  for (const f of VERSION_HEAVY) if (v[f] !== undefined && v[f] !== null) (heavy ||= {})[f] = v[f];
  return heavy;
};
/** Where an item's bytes count against a quota: its owner's My Folders, or its team folder. */
export const usageKey = (it) => (it.space === 'my' || !it.space ? `my:${it.ownerId}` : String(it.space));
/** The text the server has for a file, for the data protection check (it never parses uploaded bytes). */
const itemText = (it) => {
  const parts = [it.name];
  if (typeof it.content === 'string') parts.push(it.content);
  if (typeof it.html === 'string') parts.push(it.html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'));
  if (Array.isArray(it.sheet)) for (const row of it.sheet) if (Array.isArray(row)) parts.push(row.join(' '));
  if (Array.isArray(it.slides)) parts.push(JSON.stringify(it.slides));
  // Workbooks (book) and decks (deck): every piece of text in them (cell values, text boxes, notes), not pictures.
  let room = 5_000_000;
  const walk = (v, depth) => {
    if (room <= 0 || depth > 40) return;
    if (typeof v === 'string') { if (!v.startsWith('data:')) { parts.push(v); room -= v.length; } } else if (typeof v === 'number') parts.push(String(v));
    else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
  };
  if (it.book && typeof it.book === 'object') walk(it.book, 0);
  if (it.deck && typeof it.deck === 'object') walk(it.deck, 0);
  return parts.join('\n').slice(0, 5_000_000);
};
/**
 * A list entry as browsers get it: a file request's password digest never leaves the server (it stands in as
 * HIDDEN_SECRET, which a change sends back to keep the password; see checkRequestSecret), like share links'.
 */
const listOut = (c, v, viewer = null) => {
  // An activity entry's address (stamped by the server) is shown in full only to admins and the person who acted;
  // anyone else who can see the entry (a guest with access to the file, a team's members) gets it masked (maskIp).
  if (c === 'audit' && viewer && v?.ip && !viewer.admin && v.actorId !== viewer.userId) return { ...v, ip: maskIp(v.ip) };
  if (c !== 'fileRequests' || !v || !(v.secretHash || v.secret)) return v;
  const o = { ...v, secretHash: HIDDEN_SECRET };
  delete o.secret;
  return o;
};
/** Every piece of text in a value (live changes and the like): markup tags dropped, pictures (data: URLs) left out. */
const textOf = (value) => {
  const parts = [];
  let room = 5_000_000;
  const walk = (v, depth) => {
    if (room <= 0 || depth > 40) return;
    if (typeof v === 'string') {
      if (v.startsWith('data:')) return;
      // (Tags inside a number, "<b>4111 1111</b> 1111 1111", leave it one number.)
      const s = v.includes('<') ? v.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/ {2,}/g, ' ') : v;
      parts.push(s); room -= s.length;
    } else if (typeof v === 'number') parts.push(String(v));
    else if (Array.isArray(v)) for (const x of v) walk(x, depth + 1);
    else if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(value, 0);
  return parts.join('\n');
};
const newJournal = () => ({ items: new Map(), bytes: new Set(), lists: new Map(), teamsBefore: null, users: false, org: false, prefs: new Set(), sessions: false, resync: new Set(), resyncAll: false });
/** Item fields whose shown value depends on who is looking (or that are masked): a change to them sends the whole item. */
const VIEW_FIELDS = new Set([...PER_VIEW, 'link', 'ownerId']);
/**
 * A live-update patch as browsers get it: a large file's contents never travel in it (only the new marker), and
 * a file whose contents became large or small gets them dropped or added accordingly.
 */
function lazyPatch(prev, it, ch) {
  const was = lazyOf(prev); const now = lazyOf(it);
  if (!was && !now) return ch;
  const set = { ...ch.set }; let unset = [...ch.unset];
  if (now) {
    for (const f of now.fields) delete set[f];
    unset = unset.filter((f) => !now.fields.includes(f));
    // Fields no longer left out (e.g. the text got shorter) go along in full.
    for (const f of was?.fields || []) if (!now.fields.includes(f) && it[f] !== undefined) set[f] = it[f];
    if (!was || was.sig !== now.sig) set[LAZY_FIELD] = now;
  } else {
    // Small again: send the contents, drop the marker.
    for (const f of was.fields || CONTENT_FIELDS) if (it[f] !== undefined) set[f] = it[f];
    unset.push(LAZY_FIELD);
  }
  return { set, unset };
}
/** The fields that differ between two stored versions of an item, as { set, unset } (null: nothing comparable). */
function fieldChanges(prev, cur) {
  const set = {}; const unset = [];
  for (const k of new Set([...Object.keys(prev), ...Object.keys(cur)])) {
    if (prev[k] === cur[k]) continue;
    if (!(k in cur) || cur[k] === undefined) { unset.push(k); continue; }
    if (prev[k] !== undefined && hashOf(prev[k]) === hashOf(cur[k])) continue;
    set[k] = cur[k];
  }
  return { set, unset };
}

export class Workspace {
  /**
   * db: see ./db.js. opts.contentBudget: most bytes of file contents all items together may hold (see checkContent;
   * 0: no limit, default: defaultContentBudget()).
   */
  constructor(db, opts = {}) {
    this.db = db;
    if (opts.contentBudget != null && Number.isFinite(opts.contentBudget)) this.contentBudget = opts.contentBudget;
    this.load();
  }

  load() {
    // Counts reads from the database: everything in memory is a new copy after one (live rooms compare by it).
    this.loads = (this.loads || 0) + 1;
    this.items = {};
    this.lists = new Map(LIST_COLLECTIONS.filter((c) => c !== 'users' && c !== 'sessions').map((c) => [c, { map: new Map(), min: 0, max: 0 }]));
    this.org = null;
    this.retired = new Map(); // share-link token -> the item it was taken off (never handed to another link)
    for (const r of this.db.entities()) {
      if (r.coll === 'items') this.items[r.id] = r.data;
      else if (r.coll === RETIRED_TOKENS) this.retired.set(r.id, r.data?.itemId ?? null);
      else if (r.coll === 'org') this.org = r.data;
      else if (this.lists.has(r.coll)) {
        const l = this.lists.get(r.coll);
        l.map.set(r.id, { ord: r.ord, v: r.data });
        l.min = Math.min(l.min, r.ord); l.max = Math.max(l.max, r.ord);
      }
    }
    if (!this.org) { this.org = defaultOrg(); this.db.putEntity('org', 'org', 0, this.org); }
    // Organizations made before the total could be set in Admin Console have the old built-in 1 TB, which no admin
    // chose and none could change: it becomes no limit (until an admin sets one).
    if (Number(this.org.quota) === OLD_ORG_QUOTA && !this.org.quotaSetByAdmin) { this.org = { ...this.org, quota: 0 }; this.db.putEntity('org', 'org', 0, this.org); }
    this.tokens = new Map();
    for (const it of Object.values(this.items)) if (it.link?.token) this.tokens.set(it.link.token, it.id);
    // Indexes kept up to date on every change (see index()), so finding what someone can see never scans everything.
    this.kids = new Map(); // parentId (null for top level) -> [child ids]
    this.bySpace = new Map(); // space -> Set(ids)
    this.ownedBy = new Map(); // userId -> Set(ids)
    this.sharedTo = new Map(); // userId -> Set(ids shared with them directly)
    this.vsize = new Map(); // versionKey(item, version) -> bytes of that version's stored contents (see sizeOf)
    this.vpend = null; // the same for version contents a request is about to store (see apply)
    // Items saved before version contents were kept apart carry them inline: move them out once.
    this.db.tx(() => {
      for (const [id, it] of Object.entries(this.items)) {
        const x = this.externalize(it);
        if (x !== it) { this.items[id] = x; this.db.putEntity('items', id, 0, x); }
      }
    });
    for (const r of this.db.versionDataSizes?.() || []) this.vsize.set(versionKey(r.item_id, r.version_id), Number(r.n) || 0);
    this.bytes = new Map(); // itemId -> { blobKey: etag }
    for (const b of this.db.allBlobs()) this.bytes.set(b.item_id, { ...(this.bytes.get(b.item_id) || {}), [b.key]: b.etag });
    this.usage = new Map(); // usageKey -> bytes of files stored there (each person's My Folders, each team folder)
    this.counted = new Map(); // file id -> the bytes it counts for in `usage` (see sizeOf)
    this.contentTotal = 0; // contents of every item together (see contentBytes, checkContent)
    this.contentBy = new Map(); // usageKey -> contents of the items there (see checkContentRoom)
    this.refreshMediaUsage();
    for (const it of Object.values(this.items)) this.index(it);
    // Bytes stored for items that don't exist (yet): see pendingBytes.
    this.pendingBytes = new Map();
    this.pendingSum = 0;
    for (const b of this.db.allBlobs()) if (isPendingItem(this.items, b.item_id)) this.setPending(b.item_id, (this.pendingBytes.get(b.item_id) || 0) + (Number(b.size) || 0));
    const budget = this.contentBudget ?? defaultContentBudget();
    if (budget > 0 && this.contentTotal > budget) {
      console.warn(`[workspace] Stored file contents (${Math.round(this.contentTotal / 1048576)} MB) are more than the server keeps in memory (${Math.round(budget / 1048576)} MB): larger contents are refused until some are deleted. Set CONTENT_MEMORY_MB, or give Node.js more memory (NODE_OPTIONS=--max-old-space-size=…).`);
    }
    adoptChildIndex(this.items, this.kids);
    this.arrays = new Map();
    this.pend = newJournal();
    // Reloaded after a failed save: everyone connected starts over from a fresh snapshot.
    this.pend.resyncAll = !!this.loadedOnce;
    this.loadedOnce = true;
    this.batch = null;
    this.auditRate = new Map(); // userId -> [times] of activity entries added by their browser
    this.userRows = this.userRows || new Map();
    this.reloadUsers();
    this.usersSent = new Map(this.users().map((u) => [u.id, hashOf(u)]));
    this.sessionsSent = null;
  }

  /** Stored bytes of an item changed (upload, copy, delete): re-read them. */
  bytesChanged(itemId) {
    // The stored bytes changed size: count the file again (sizeOf).
    const cur = this.items[itemId];
    const m = {};
    for (const b of this.db.blobsOfItem(itemId)) m[b.key] = b.etag;
    if (Object.keys(m).length) this.bytes.set(itemId, m); else this.bytes.delete(itemId);
    this.setPending(itemId, isPendingItem(this.items, itemId) ? this.db.blobsOfItem(itemId).reduce((n, b) => n + (Number(b.size) || 0), 0) : 0);
    if (cur?.type === 'file') { this.unindexUsage(cur); this.indexUsage(cur); }
    if (this.items[itemId]) { this.noteItem(itemId, this.items[itemId]); this.pend.bytes.add(itemId); } // everyone who sees it gets the new etags
  }
  bytesOf(itemId) { return this.bytes.get(itemId) || {}; }
  /**
   * Bytes uploaded for an item that doesn't exist (yet): an upload sends a file's bytes first and the change that
   * adds the file right after (see src/store/UploadContext.jsx). Until it arrives (or the bytes are cleared, a day
   * later: server/app.js cleanOrphanBlobs) they are stored all the same, so they count toward the organization's
   * total (usedTotal). itemId -> bytes; pendingSum: all of them.
   */
  setPending(itemId, n) {
    if (!this.pendingBytes) return;
    this.pendingSum += (n > 0 ? n : 0) - (this.pendingBytes.get(itemId) || 0);
    if (n > 0) this.pendingBytes.set(itemId, n); else this.pendingBytes.delete(itemId);
  }
  /** Refuses `adding` more bytes for an item that doesn't exist yet when they would take the organization over its total. */
  checkPendingQuota(adding) {
    const total = Number(this.org?.quota) || 0;
    if (adding > 0 && total > 0 && this.usedTotal() + adding > total) throw new Reject(ORG_FULL, 413);
  }
  indexUsage(it) { const n = this.sizeOf(it); this.counted.set(it.id, n); const k = usageKey(it); this.usage.set(k, (this.usage.get(k) || 0) + n); }
  unindexUsage(it) { const n = this.counted.get(it.id) || 0; this.counted.delete(it.id); const k = usageKey(it); this.usage.set(k, Math.max(0, (this.usage.get(k) || 0) - n)); }
  /**
   * Storing `size` bytes under key (a file's own contents, or one of its versions: id@vN): refused when that would
   * take the file's place over quota.
   */
  checkBytesQuota(key, size) {
    const it = this.items[String(key).split('@')[0]];
    if (!it || it.type !== 'file') return; // bytes before their item: counted when the item arrives
    this.checkQuota(it, this.sizeOf(it, key, size) - (this.counted.get(it.id) || 0));
  }
  /**
   * Presentation media (PUT /api/media, stored once and shared by every deck that uses them) count against the My
   * Folders of whoever uploaded them: userId -> bytes. Re-read after media are stored or deleted.
   */
  refreshMediaUsage() { this.mediaUse = new Map(this.db.mediaBytesByUploader().map((r) => [r.uploader, Number(r.n) || 0])); }
  /** Refuses (Reject) when `adding` bytes of new media would take userId's My Folders over its quota. */
  checkMediaQuota(userId, adding) { this.checkQuota({ space: 'my', ownerId: userId }, adding); }
  /**
   * The storage figures userId's browser shows and checks uploads against, counted exactly as checkQuota counts them:
   * { used: their My Folders (every file they own outside team folders, wherever it sits, and their media),
   *   quota: the per-person limit (0 = none), teams: { teamId: bytes } for the team folders they belong to (all for
   *   admins) }. Sent in each snapshot and again in live updates whenever it changes (see drain).
   */
  storageOf(userId) {
    const used = this.personalUsed(userId);
    const admin = this.isAdmin(userId);
    const teams = {};
    for (const t of this.array('teams')) {
      if (admin || arr(t.members).some((m) => m.userId === userId && shareActive(m))) teams[t.id] = this.usage.get(t.id) || 0;
    }
    return { used, quota: Number(this.org?.userQuota) || 0, teams };
  }
  /**
   * Contents (contentBytes) an item gains when it goes from prev to next: refused when the item would hold more than
   * MAX_CONTENT_TOTAL, or all contents together more than the server keeps in memory (contentBudget). Shrinking, or
   * any change that doesn't add contents, is always allowed.
   */
  checkContent(prev, next) {
    const now = contentBytes(next);
    // What the item had where it is now (moved here: nothing, its contents now count here).
    const it = next || prev;
    const place = it && (it.ownerId || it.space) ? usageKey(it) : null;
    const had = prev && place && usageKey(prev) === place ? contentBytes(prev) : 0;
    const adding = now - contentBytes(prev);
    if (!(adding > 0)) return;
    if (now > MAX_CONTENT_TOTAL) throw new Reject('This file is too large to save. Its contents can be at most 40 MB.', 413, { code: 'too_large' });
    // Edits made live and not saved yet are held in memory too (lib/rooms.js); this item's own are what's being saved.
    const id = next?.id ?? prev?.id;
    this.checkContentRoom(adding, this.liveContent?.(id) || 0, place, now - had, this.liveContentAt?.(place, id) || 0);
  }
  /**
   * Refuses `adding` more bytes of contents when all contents together (stored, plus `live`: edits made live and not
   * saved yet, see lib/rooms.js) would be more than the server keeps in memory (contentBudget); and, with `place`
   * (a usageKey), when that place's contents (plus `placeLive`, its unsaved live edits) would take more than its share
   * of it (contentShareOf): one person filling the memory never stops everyone else's edits. `placeAdding`: what the
   * place gains (more than `adding` for an item moved there), default `adding`.
   */
  checkContentRoom(adding, live = this.liveContent?.() || 0, place = null, placeAdding = adding, placeLive = this.liveContentAt?.(place) || 0) {
    if (!(adding > 0)) return;
    const budget = this.contentBudget ?? defaultContentBudget();
    if (!(budget > 0)) return;
    if (place && placeAdding > 0) {
      const share = contentShareOf(budget, this.contentShare ?? CONTENT_SHARE);
      const mine = (this.contentBy?.get(place) || 0) + placeLive;
      if (share < budget && mine + placeAdding > share) {
        console.warn(`[workspace] Refused ${placeAdding} more bytes of file contents in ${place}: it holds ${mine} of its share of ${share} (of ${budget}, CONTENT_MEMORY_MB)`);
        throw new Reject('This file’s storage space has used its share of the server’s memory for file contents. Delete or shrink some files there, or ask your admin.', 507, { code: 'content_full', share: true });
      }
    }
    if (this.contentTotal + live + adding > budget) {
      console.warn(`[workspace] Refused ${adding} more bytes of file contents: the server holds ${this.contentTotal} (+${live} unsaved live edits) of ${budget} (CONTENT_MEMORY_MB)`);
      throw new Reject('The server has no room for more file contents. Ask your admin to free up space.', 507, { code: 'content_full' });
    }
  }

  reloadUsers() {
    const old = this.userRows || new Map();
    this.userRows = new Map(this.db.users().map((u) => [u.id, u]));
    this.usersArr = null;
    if (this.pend) {
      this.pend.users = true;
      // Becoming (or no longer being) an admin changes what someone sees across the board: start them over.
      for (const [id, u] of this.userRows) if (old.has(id) && old.get(id).role !== u.role) this.pend.resync.add(id);
    }
    this.adoptDomain();
  }

  /** Sign-ins and sign-outs: the sessions list changed (sent to admins and the session's owner). */
  touchSessions() { this.pend.sessions = true; }

  // ---- Indexes and the change journal ----

  index(it) {
    const kids = this.kids.get(it.parentId ?? null);
    if (kids) kids.push(it.id); else this.kids.set(it.parentId ?? null, [it.id]);
    addTo(this.bySpace, it.space, it.id);
    if (it.ownerId) addTo(this.ownedBy, it.ownerId, it.id);
    for (const s of arr(it.sharedWith)) if (s.userId) addTo(this.sharedTo, s.userId, it.id);
    { const cb = contentBytes(it); this.contentTotal += cb; if (cb > 0) { const k = usageKey(it); this.contentBy.set(k, (this.contentBy.get(k) || 0) + cb); } }
    if (this.pendingBytes?.has(it.id)) this.setPending(it.id, 0); // its bytes now count where the item is (below)
    // Every item counts (a folder only for contents it holds, normally none).
    { const n = this.sizeOf(it); this.counted.set(it.id, n); if (n > 0) { const k = usageKey(it); this.usage.set(k, (this.usage.get(k) || 0) + n); } }
  }
  /**
   * The bytes an item counts for against a quota: what is really stored for it — its contents (contentBytes), its
   * earlier versions' contents (stored apart, see externalize; only versions still on its list count, so deleting
   * or trimming versions gives the space back) and its stored bytes, versions' and staged uploads' (id@v9xxxxx)
   * included. Never the size it says: anyone who can edit a file can set that, so it can't use up (or reserve)
   * anyone's storage. With key and size: as if `size` bytes were stored under key.
   */
  sizeOf(it, key = null, size = 0) {
    const sz = (k) => (k === key ? Number(size) || 0 : Number(this.db.blob(k)?.size) || 0);
    let n = contentBytes(it) + this.versionBytes(it);
    const keys = new Set(Object.keys(this.bytes?.get(it?.id) || {}));
    if (key) keys.add(key);
    for (const k of keys) n += sz(k);
    return n;
  }
  /**
   * Bytes of an item's version contents: stored ones as stored (or about to be, by the request being applied),
   * ones still inline (a version a live room is adding, before it's stored apart) as they would be stored.
   */
  versionBytes(it) {
    if (!it || !Array.isArray(it.versions) || !it.versions.length) return 0;
    let n = 0;
    for (const v of it.versions) {
      if (!v || typeof v !== 'object' || typeof v.id !== 'string') continue;
      const heavy = heavyOfVersion(v);
      if (heavy) { n += storedVersionBytes(heavy); continue; }
      const k = versionKey(it.id, v.id);
      n += this.vpend?.get(k) ?? this.vsize?.get(k) ?? 0;
    }
    return n;
  }
  unindex(it) {
    const key = it.parentId ?? null;
    const kids = this.kids.get(key);
    if (kids) { const i = kids.indexOf(it.id); if (i >= 0) kids.splice(i, 1); if (!kids.length) this.kids.delete(key); }
    takeFrom(this.bySpace, it.space, it.id);
    if (it.ownerId) takeFrom(this.ownedBy, it.ownerId, it.id);
    for (const s of arr(it.sharedWith)) if (s.userId) takeFrom(this.sharedTo, s.userId, it.id);
    { const cb = contentBytes(it); this.contentTotal = Math.max(0, this.contentTotal - cb); if (cb > 0) { const k = usageKey(it); const left = (this.contentBy.get(k) || 0) - cb; if (left > 0) this.contentBy.set(k, left); else this.contentBy.delete(k); } }
    { const n = this.counted.get(it.id) || 0; this.counted.delete(it.id); if (n > 0) { const k = usageKey(it); this.usage.set(k, Math.max(0, (this.usage.get(k) || 0) - n)); } }
  }
  /**
   * Storage quotas set in Admin Console, checked here so they hold whatever the browser does: each person's My
   * Folders (org.userQuota) and each team folder (its quota). Throws when `adding` bytes would take the place over
   * its quota. Going down is always allowed, even when already over.
   * A team folder a member made (chargedTo, see applyList) also counts against its maker's own limit, with their My
   * Folders and media (personalUsed).
   * orgAdding: what the organization's total gains (Admin Console → Storage, org.quota; 0 = no limit). The same as
   * `adding`, except for a move to another My Folders or team folder (from: the item where it was): the bytes only
   * change place. A person's own limit gains no more than that either when they counted for that person before.
   */
  checkQuota(item, adding, orgAdding = adding, from = null) {
    if (adding > 0) {
      const k = usageKey(item);
      const person = this.personOf(k);
      const mine = person && from && this.personOf(usageKey(from)) === person ? orgAdding : adding; // what that person's own limit gains
      let quota = 0; let where = 'My Folders'; let used = 0; let more = adding;
      if (k.startsWith('my:')) { quota = Number(this.org?.userQuota) || 0; used = this.personalUsed(person); more = mine; } else {
        const team = this.lists.get('teams')?.map.get(item.space)?.v;
        quota = Number(team?.quota) || 0; where = team?.name || 'this team folder'; used = this.usage.get(k) || 0;
      }
      if (quota > 0 && more > 0 && used + more > quota) throw new Reject(`Not enough storage space in ${where}`, 413);
      const own = Number(this.org?.userQuota) || 0;
      if (person && !k.startsWith('my:') && own > 0 && mine > 0 && this.personalUsed(person) + mine > own) throw new Reject('Not enough storage space in My Folders', 413);
    }
    // The organization's total: everyone's My Folders, every team folder, all media and bytes waiting for their item.
    // An item arriving brings bytes already counted as waiting for it (pendingBytes).
    const total = Number(this.org?.quota) || 0;
    const waiting = item?.id && !this.items[item.id] ? this.pendingBytes?.get(item.id) || 0 : 0;
    if (total > 0 && orgAdding > 0 && this.usedTotal() - waiting + orgAdding > total) throw new Reject(ORG_FULL, 413);
  }
  /** Whose own limit bytes stored under usage key k count against: a My Folders' owner, a member-made team folder's maker (chargedTo). */
  personOf(k) {
    if (k.startsWith('my:')) return k.slice(3);
    const by = this.lists.get('teams')?.map.get(k)?.v?.chargedTo;
    return typeof by === 'string' && by ? by : null;
  }
  /**
   * What counts against userId's own limit (org.userQuota): their My Folders, their presentation media, and every
   * team folder they made as a member (chargedTo).
   */
  personalUsed(userId) {
    let n = (this.usage.get(`my:${userId}`) || 0) + (this.mediaUse?.get(userId) || 0);
    for (const { v } of this.lists.get('teams')?.map.values() || []) if (v?.chargedTo === userId) n += this.usage.get(v.id) || 0;
    return n;
  }
  /** Everything stored, as counted against quotas: every My Folders and team folder, all presentation media, and bytes waiting for their item. */
  usedTotal() {
    let n = this.pendingSum || 0;
    for (const v of this.usage.values()) n += v;
    for (const v of this.mediaUse?.values() || []) n += v;
    return n;
  }
  /** Remember an item's value before its first change (for live updates, and for the request being applied). */
  noteItem(id, prev) {
    if (!this.pend.items.has(id)) this.pend.items.set(id, prev);
    if (this.batch && !this.batch.has(id)) this.batch.set(id, prev);
    if (this.opPrev && !this.opPrev.has(id)) this.opPrev.set(id, prev);
  }
  /**
   * Journal entries for the items this request changed, from their real earlier values: create (before null),
   * change (name, place, trash or version), delete. Items carried along by a moved or deleted folder get none of
   * their own (the folder's entry covers them), as in the browser's journal.
   */
  journalItems(ctx) {
    const at = Date.now();
    const snap = (it) => ({ name: it.name, parentId: it.parentId, space: it.space, trashed: !!it.trashed, version: it.version || 1, type: it.type, ext: it.ext, size: it.size });
    const FIELDS = ['name', 'parentId', 'space', 'trashed', 'version'];
    // The journal is copied (on write, see apply) once for all of this request's entries, not once per entry: a
    // request creating many files would otherwise copy the whole journal for each of them.
    let copied = null;
    const add = (itemId, kind, before) => {
      const e = { id: `j_${randomToken(9)}`, at, itemId, kind, actorId: ctx.userId, before };
      const l = this.lists.get('journal');
      this.noteList('journal', e.id, undefined);
      if (!copied || l.map !== copied) copied = l.map = new Map(l.map);
      l.map.set(e.id, { ord: --l.min, v: e });
      this.arrays.delete('journal');
      ctx.dirty.add(entityKey('journal', e.id));
    };
    for (const [id, a] of ctx.prev) {
      const b = this.items[id];
      if (a === b) continue;
      if (!a && b) { add(id, 'create', null); continue; }
      if (a && !b) { if (a.parentId && ctx.prev.has(a.parentId) && !this.items[a.parentId]) continue; add(id, 'delete', snap(a)); continue; }
      const changed = FIELDS.filter((f) => (a[f] ?? null) !== (b[f] ?? null) && !(f === 'version' && (a.version || 1) === (b.version || 1)) && !(f === 'trashed' && !!a.trashed === !!b.trashed));
      if (!changed.length) continue;
      if (changed.length === 1 && changed[0] === 'space' && b.parentId) continue; // carried along by a moved folder
      add(id, 'change', snap(a));
    }
  }
  noteList(c, id, prev) {
    if (c === 'teams' && !this.pend.teamsBefore) this.pend.teamsBefore = this.array('teams');
    const k = entityKey(c, id);
    if (!this.pend.lists.has(k)) this.pend.lists.set(k, { c, id, prev });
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
    const publicDomain = PUBLIC_EMAIL_DOMAINS.has(cur);
    if (!users.length || (!publicDomain && users.some((u) => domainOf(u.email) === cur))) return;
    // The earliest admin whose address is at a company domain (never gmail.com and the like); else none at all.
    const byAge = (a, b) => (a.created_at || a.createdAt || 0) - (b.created_at || b.createdAt || 0);
    const admin = users.filter((u) => u.role === 'Admin' && !PUBLIC_EMAIL_DOMAINS.has(domainOf(u.email))).sort(byAge)[0]
      || users.filter((u) => !PUBLIC_EMAIL_DOMAINS.has(domainOf(u.email))).sort(byAge)[0];
    // A public domain taken before this rule existed is given up.
    const d = admin ? domainOf(admin.email) : (publicDomain ? '' : cur);
    if (d === cur || (!d && !cur)) return;
    this.org = { ...this.org, domain: d };
    this.db.putEntity('org', 'org', 0, this.org);
    if (this.pend) this.pend.org = true;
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
  /**
   * The people this person gets in their workspace: everyone, for members and admins; for a guest (someone outside
   * the organization) only the people they work with — themselves, the owners and sharers of what they can see,
   * and their team folders' members — so a guest never receives the whole staff list with emails.
   */
  usersFor(userId, vis = null) {
    const all = this.users();
    if (this.userRows.get(userId)?.role !== 'Guest') return all;
    const keep = this.guestContacts(userId, vis);
    return all.filter((u) => keep.has(u.id));
  }
  guestContacts(userId, vis = null) {
    const keep = new Set([userId]);
    for (const id of vis || this.visibleItems(userId)) {
      const it = this.items[id];
      if (!it) continue;
      keep.add(it.ownerId);
      for (const x of arr(it.sharedWith)) { keep.add(x.userId); if (x.sharedBy) keep.add(x.sharedBy); }
    }
    for (const t of this.array('teams')) if (arr(t.members).some((m) => m.userId === userId)) for (const m of arr(t.members)) keep.add(m.userId);
    return keep;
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
    const v = { ...lightItem(it) };
    delete v.favoriteBy; delete v.openedBy;
    v.favorite = !!it.favoriteBy?.[userId];
    v.lastOpened = it.openedBy?.[userId] ?? null;
    if (it.space === 'my' && this.driveOwner(it) !== userId) v.space = 'user';
    else if (isTeamSpace(it.space) && !teamRoleOf(S, it.space, userId)) v.space = 'user'; // shared with someone outside the team
    if (it.parentId && !(visible ? visible.has(it.parentId) : this.items[it.parentId] && accessOf(S, this.items[it.parentId]) !== 'none')) v.parentId = null;
    if (it.link?.secretHash) v.link = { ...it.link, secretHash: HIDDEN_SECRET };
    if (Array.isArray(it.linkLog) && it.linkLog.length && !this.seesVisitorIps(it, S, userId)) v.linkLog = linkLogView(it.linkLog).masked;
    v[BYTES_FIELD] = this.bytesOf(it.id);
    return v;
  }
  /** May userId see share-link visitors' full addresses on this item (see maskIp)? */
  seesVisitorIps(it, S, userId) {
    return ownsToManage(S, it, userId) || this.isAdmin(userId) || canManage(accessOf(S, it));
  }

  /** viewItem() as JSON text, built from the cached shared part plus this person's own fields. */
  itemJson(it, S, userId, visible) {
    let base = jsonCache.get(it);
    if (base === undefined) {
      const o = {};
      const light = lightItem(it);
      for (const k in light) if (!PER_VIEW.has(k)) o[k] = light[k];
      if (it.link?.secretHash) o.link = { ...it.link, secretHash: HIDDEN_SECRET };
      base = JSON.stringify(o).slice(1, -1);
      jsonCache.set(it, base);
    }
    const parts = base ? [base] : [];
    parts.push(`"favorite":${!!it.favoriteBy?.[userId]}`, `"lastOpened":${JSON.stringify(it.openedBy?.[userId] ?? null)}`);
    const space = (it.space === 'my' && this.driveOwner(it) !== userId) || (isTeamSpace(it.space) && !teamRoleOf(S, it.space, userId)) ? 'user' : it.space;
    if (space !== undefined) parts.push(`"space":${JSON.stringify(space)}`);
    if (it.linkLog !== undefined) {
      const lv = Array.isArray(it.linkLog) && it.linkLog.length ? linkLogView(it.linkLog) : null;
      parts.push(`"linkLog":${!lv ? JSON.stringify(it.linkLog) : this.seesVisitorIps(it, S, userId) ? lv.fullJson : lv.maskedJson}`);
    }
    let parentId = it.parentId;
    if (parentId && !(visible ? visible.has(parentId) : this.items[parentId] && accessOf(S, this.items[parentId]) !== 'none')) parentId = null;
    if (parentId !== undefined) parts.push(`"parentId":${JSON.stringify(parentId)}`);
    parts.push(`"${BYTES_FIELD}":${JSON.stringify(this.bytesOf(it.id))}`);
    return `{${parts.join(',')}}`;
  }

  /**
   * Ids of every item userId can see: the same answer as accessOf() !== 'none' for each item, found through the
   * indexes (team spaces they belong to, trees they own, things shared with them) instead of checking every item.
   */
  visibleItems(userId, now = Date.now()) {
    const out = new Set();
    const items = this.items;
    const walk = (rootId, take) => {
      const seen = new Set();
      const stack = [rootId];
      while (stack.length) {
        const id = stack.pop();
        if (seen.has(id)) continue;
        seen.add(id);
        const it = items[id];
        if (it && take(it)) out.add(id);
        const kids = this.kids.get(id);
        if (kids) for (const k of kids) stack.push(k);
      }
    };
    for (const t of this.array('teams')) {
      const m = arr(t.members).find((x) => x.userId === userId);
      if (m && shareActive(m, now)) for (const id of this.bySpace.get(t.id) || EMPTY) out.add(id);
    }
    for (const id of this.ownedBy.get(userId) || EMPTY) {
      const it = items[id];
      if (!it || isTeamSpace(it.space)) continue;
      out.add(id);
      // Everything in a "My Folders" tree whose top folder is theirs.
      if (it.space === 'my' && (!it.parentId || !items[it.parentId])) walk(id, (x) => x.space === 'my');
    }
    for (const id of this.sharedTo.get(userId) || EMPTY) {
      const it = items[id];
      if (!it || !arr(it.sharedWith).some((s) => s.userId === userId && shareActive(s, now) && s.role !== 'none')) continue;
      // A share in someone's folders reaches what's in those folders; one in a team folder, what's in that team folder.
      walk(id, (x) => (isTeamSpace(it.space) ? x.space === it.space : !isTeamSpace(x.space)));
    }
    return out;
  }

  sessionsList() {
    return this.db.recentSessions(Date.now() - 30 * 86400000).map((s) => ({
      id: s.id, userId: s.user_id, device: s.device || 'Browser', location: '', ip: s.ip || '', startedAt: s.created_at, lastActive: s.last_seen, endedAt: s.ended_at || null, endedBy: s.ended_by || null,
    }));
  }

  /** What the person's browser gets: their settings without the two-factor secret (only the server checks codes). */
  clientPrefsOf(userId) {
    const p = this.prefsOf(userId);
    const sec = p.settings?.security;
    if (!isObj(sec) || !('totpSecret' in sec)) return p;
    const { totpSecret, ...rest } = sec;
    return { ...p, settings: { ...p.settings, security: { ...rest, totpSet: !!totpSecret } } };
  }
  prefsOf(userId) {
    const p = this.db.prefs(userId) || {};
    return { settings: isObj(p.settings) ? p.settings : {}, recentSearches: Array.isArray(p.recentSearches) ? p.recentSearches : [] };
  }

  /** Is a list entry visible to the user? sees(itemId) says whether they can see an item. */
  listVisible(c, e, userId, admin, sees, S) {
    const has = (id) => !!id && sees(id);
    switch (c) {
      case 'users': return true;
      // A guest (someone outside the organization) sees only the team folders they belong to.
      case 'teams': return !this.isGuest(userId) || arr(e.members).some((m) => m.userId === userId && shareActive(m));
      case 'notifications': return e.userId === userId;
      case 'sessions': return admin || e.userId === userId;
      case 'audit': return admin || e.actorId === userId || has(e.itemId) || (!!e.teamId && !!teamRoleOf(S, e.teamId, userId));
      case 'journal': return admin || e.actorId === userId || has(e.itemId);
      case 'tasks': return admin || e.assigneeId === userId || e.createdBy === userId || has(e.itemId);
      case 'approvals': return admin || e.requestedBy === userId || arr(e.approvers).some((a) => a.userId === userId) || has(e.itemId);
      case 'signRequests': {
        // Emails compare without regard to capitals, as signerOf does.
        const mail = String(this.userRows.get(userId)?.email || '').toLowerCase();
        return admin || e.createdBy === userId || arr(e.signers).some((s) => s.userId === userId || (!!mail && String(s.email || '').toLowerCase() === mail)) || has(e.itemId);
      }
      case 'fileRequests': return admin || e.createdBy === userId || has(e.folderId);
      default: return false;
    }
  }

  /**
   * Who may see a list entry, given the item audiences in `aud` (itemId -> Set) and the teams of that moment.
   * Returns ALL or a Set of user ids. Mirrors listVisible().
   */
  listAudience(c, e, teams, aud) {
    if (!e) return EMPTY;
    if (c === 'users') return ALL;
    if (c === 'teams') {
      // Everyone but guests, and the guests who are members (see listVisible).
      const out = new Set();
      for (const [id, u] of this.userRows) if (u.role !== 'Guest') out.add(id);
      for (const m of arr(e.members)) if (shareActive(m) && this.userRows.has(m.userId)) out.add(m.userId);
      return out;
    }
    if (c === 'notifications') return new Set([e.userId]);
    const out = new Set(this.adminIds());
    const add = (u) => { if (u) out.add(u); };
    const addAud = (id) => { if (id) for (const u of aud(id)) out.add(u); };
    switch (c) {
      case 'audit':
        add(e.actorId); addAud(e.itemId);
        if (e.teamId) for (const m of arr(teams.find((t) => t.id === e.teamId)?.members)) if (shareActive(m)) out.add(m.userId);
        break;
      case 'journal': add(e.actorId); addAud(e.itemId); break;
      case 'tasks': add(e.assigneeId); add(e.createdBy); addAud(e.itemId); break;
      case 'approvals': add(e.requestedBy); for (const a of arr(e.approvers)) add(a.userId); addAud(e.itemId); break;
      case 'signRequests':
        add(e.createdBy); addAud(e.itemId);
        for (const s of arr(e.signers)) {
          add(s.userId);
          const mail = String(s.email || '').toLowerCase();
          if (mail) for (const [id, u] of this.userRows) if (String(u.email || '').toLowerCase() === mail) out.add(id);
        }
        break;
      case 'fileRequests': add(e.createdBy); addAud(e.folderId); break;
      default: return EMPTY;
    }
    return out;
  }
  adminIds() { return [...this.userRows.values()].filter((u) => u.role === 'Admin').map((u) => u.id); }
  isGuest(userId) { return this.userRows.get(userId)?.role === 'Guest'; }

  /**
   * The organization as userId's browser gets it. Members and admins: all of it. A guest: its name, look and the
   * policies the app follows, with legal holds reduced to what covers things they can see (no matter names or
   * notes) and nothing else an admin keeps there.
   */
  orgFor(userId, vis = null) {
    const org = this.org || {};
    if (!this.isGuest(userId)) return org;
    const seen = vis || this.visibleItems(userId);
    const myTeams = new Set(this.array('teams').filter((t) => arr(t.members).some((m) => m.userId === userId && shareActive(m))).map((t) => t.id));
    const holds = [];
    for (const h of arr(org.legalHolds)) {
      if (!isObj(h)) continue;
      const spaces = (Array.isArray(h.spaces) ? h.spaces : []).filter((x) => myTeams.has(x));
      const itemIds = (Array.isArray(h.itemIds) ? h.itemIds : []).filter((x) => seen.has(x));
      if (!spaces.length && !itemIds.length) continue;
      const o = { spaces, itemIds };
      for (const f of GUEST_HOLD_FIELDS) if (h[f] !== undefined) o[f] = h[f];
      holds.push(o);
    }
    const out = { legalHolds: holds };
    for (const f of ['name', 'domain', 'branding', 'policies', 'labels', 'dataTemplates', 'userQuota', 'quota', 'termsUrl', 'privacyUrl', 'supportEmail']) if (org[f] !== undefined) out[f] = org[f];
    return out;
  }

  /** The whole state userId may see, in the browser's state shape (see snapshotJson for the fast text form). */
  snapshot(userId) { return JSON.parse(this.snapshotJson(userId)); }

  /** snapshot() as JSON text: what a sign-in or a live connection sends. */
  snapshotJson(userId) {
    const S = this.stateFor(userId);
    const vis = this.visibleItems(userId);
    const items = [];
    for (const id of vis) items.push(`${JSON.stringify(id)}:${this.itemJson(this.items[id], S, userId, vis)}`);
    const rest = JSON.stringify(this.snapshotRest(userId, S, vis));
    return `{"items":{${items.join(',')}},${rest.slice(1)}`;
  }

  /** Everything in a snapshot except the items. */
  snapshotRest(userId, S, vis) {
    const admin = this.isAdmin(userId);
    const sees = (id) => vis.has(id);
    const state = { org: this.orgFor(userId, vis), settings: {}, recentSearches: [] };
    for (const c of LIST_COLLECTIONS) state[c] = [];
    for (const [c, l] of this.lists) {
      const rows = [];
      for (const e of l.map.values()) if (this.listVisible(c, e.v, userId, admin, sees, S)) rows.push(e);
      rows.sort((a, b) => a.ord - b.ord);
      state[c] = rows.map((e) => listOut(c, e.v, { userId, admin }));
    }
    state.users = this.usersFor(userId, vis);
    state.sessions = this.sessionsList().filter((s) => admin || s.userId === userId).sort((a, b) => b.lastActive - a.lastActive);
    Object.assign(state, this.clientPrefsOf(userId));
    state.storage = this.storageOf(userId);
    (this.storageSent ||= new Map()).set(userId, hashValue(state.storage));
    return state;
  }

  /**
   * Live updates: what changed since the last call, as the changes each connected user must receive.
   * connected: Set of user ids with an open stream. Returns { out: Map(userId -> changes), resync: Set(userId) }
   * (resync: send them a whole new snapshot instead).
   *
   * Each change goes only to the people who can see the entity now; people who could see it before but no
   * longer can get a removal. Who could see an item before is worked out from the items as they were (the
   * journal keeps each changed item's old value) — so sharing, moving or deleting a folder reaches exactly the
   * people affected, without comparing everyone's whole view.
   */
  drain(connected) {
    const p = this.pend;
    this.pend = newJournal();
    const out = new Map();
    const push = (u, ch) => { if (!connected.has(u)) return; let a = out.get(u); if (!a) out.set(u, a = []); a.push(ch); };
    const toAll = (ch) => { for (const u of connected) push(u, ch); };
    if (p.resyncAll) return { out, resync: new Set(connected) };
    const resync = new Set([...p.resync].filter((u) => connected.has(u)));
    const now = Date.now();
    const items = this.items;
    const teamsNow = this.array('teams');
    const teamsBefore = p.teamsBefore || teamsNow;
    const beforeItems = p.items.size ? new Proxy(items, { get: (t, k) => (typeof k === 'string' && p.items.has(k) ? p.items.get(k) : t[k]) }) : items;
    const after = { items, teams: teamsNow };
    const before = { items: beforeItems, teams: teamsBefore };

    // Items whose audience may have changed: sharing, owner, moves, creation and deletion change it for the item
    // and everything inside; a team's member list changes it for everything in that team's space.
    const accessRoots = new Set();
    for (const [id, prev] of p.items) {
      const cur = items[id];
      if (!prev || !cur || ACCESS_FIELDS.some((f) => hashValue(prev[f]) !== hashValue(cur[f]))) accessRoots.add(id);
    }
    if (p.teamsBefore) {
      const ids = new Set([...teamsBefore, ...teamsNow].map((t) => t.id));
      for (const tid of ids) {
        const a = teamsBefore.find((t) => t.id === tid); const b = teamsNow.find((t) => t.id === tid);
        if (hashValue(a?.members) !== hashValue(b?.members)) for (const id of this.bySpace.get(tid) || EMPTY) accessRoots.add(id);
      }
    }
    const accessSet = new Set();
    for (const root of accessRoots) {
      const stack = [root];
      while (stack.length) {
        const id = stack.pop();
        if (accessSet.has(id)) continue;
        accessSet.add(id);
        for (const k of this.kids.get(id) || []) stack.push(k);
      }
    }
    const audNow = new Map(); const audWas = new Map();
    const nowAud = (id) => { let a = audNow.get(id); if (!a) audNow.set(id, a = items[id] ? audienceOf(after, items[id], now) : EMPTY); return a; };
    const wasAud = (id) => {
      if (!accessSet.has(id)) return nowAud(id);
      let a = audWas.get(id);
      if (!a) audWas.set(id, a = beforeItems[id] ? audienceOf(before, beforeItems[id], now) : EMPTY);
      return a;
    };
    const states = new Map();
    const stateOf = (u) => { let s = states.get(u); if (!s) states.set(u, s = { ...after, users: this.users(), org: this.org, meId: u }); return s; };

    for (const id of new Set([...p.items.keys(), ...accessSet])) {
      const it = items[id];
      const na = nowAud(id); const wa = wasAud(id);
      // People who already have the item get just the fields that changed, when those look the same to everyone.
      let patch = null;
      if (it && p.items.has(id) && p.items.get(id) && !p.bytes.has(id) && !accessSet.has(id)) {
        const ch = fieldChanges(p.items.get(id), it);
        if (![...Object.keys(ch.set), ...ch.unset].some((f) => VIEW_FIELDS.has(f))) patch = lazyPatch(p.items.get(id), it, ch);
      }
      for (const u of na) {
        if (!connected.has(u)) continue;
        if (patch && wa.has(u)) { if (Object.keys(patch.set).length || patch.unset.length) push(u, { c: 'items', id, patch }); } else push(u, { c: 'items', id, v: this.viewItem(it, stateOf(u), u) });
      }
      for (const u of wa) if (!na.has(u)) push(u, { c: 'items', id, v: null });
    }

    // List entries: the ones that changed, and (when access changed) the ones about affected items or teams.
    const entries = new Map(p.lists);
    if (accessSet.size || p.teamsBefore) {
      const teamIds = p.teamsBefore ? new Set([...teamsBefore, ...teamsNow].map((t) => t.id)) : EMPTY;
      for (const [c, l] of this.lists) {
        if (c === 'teams' || c === 'notifications') continue;
        for (const [id, e] of l.map) {
          const v = e.v;
          if (accessSet.has(v.itemId) || accessSet.has(v.folderId) || (v.teamId && teamIds.has(v.teamId))) {
            const k = entityKey(c, id);
            if (!entries.has(k)) entries.set(k, { c, id, prev: v });
          }
        }
      }
    }
    for (const { c, id, prev } of entries.values()) {
      const cur = this.lists.get(c)?.map.get(id)?.v;
      const na = this.listAudience(c, cur, teamsNow, nowAud);
      const wa = this.listAudience(c, prev, teamsBefore, wasAud);
      const pos = NEWEST_FIRST.has(c) ? 'front' : 'back';
      const out = listOut(c, cur);
      if (na === ALL) { toAll({ c, id, v: out, pos }); continue; }
      for (const u of na) push(u, { c, id, v: c === 'audit' ? listOut(c, cur, { userId: u, admin: this.isAdmin(u) }) : out, pos });
      if (wa === ALL) { for (const u of connected) if (!na.has(u)) push(u, { c, id, v: null }); } else for (const u of wa) if (!na.has(u)) push(u, { c, id, v: null });
    }

    if (p.users) {
      const users = this.users();
      const seen = new Set();
      for (const u of users) {
        seen.add(u.id);
        const h = hashOf(u);
        if (this.usersSent.get(u.id) !== h) {
          this.usersSent.set(u.id, h);
          // Guests hear only about the people they work with (see usersFor).
          for (const to of connected) if (this.userRows.get(to)?.role !== 'Guest' || this.guestContacts(to).has(u.id)) push(to, { c: 'users', id: u.id, v: u, pos: 'back' });
        }
      }
      for (const id of [...this.usersSent.keys()]) if (!seen.has(id)) { this.usersSent.delete(id); toAll({ c: 'users', id, v: null }); }
    }
    if (p.sessions) {
      const list = this.sessionsList();
      const admins = this.adminIds();
      const prev = this.sessionsSent || new Map();
      const next = new Map();
      for (const s of list) {
        const h = hashValue(s);
        next.set(s.id, { h, userId: s.userId });
        if (prev.get(s.id)?.h === h) continue;
        for (const u of new Set([...admins, s.userId])) push(u, { c: 'sessions', id: s.id, v: s, pos: 'front' });
      }
      for (const [id, e] of prev) if (!next.has(id)) for (const u of new Set([...admins, e.userId])) push(u, { c: 'sessions', id, v: null });
      this.sessionsSent = next;
    }
    if (p.org) for (const u of connected) push(u, { c: 'org', id: 'org', v: this.orgFor(u) });
    for (const u of p.prefs) push(u, { c: 'prefs', id: u, v: this.clientPrefsOf(u) });
    // Storage figures that changed (an upload, a delete, a new quota, a team joined) go to the people they're for.
    const sentStorage = (this.storageSent ||= new Map());
    for (const u of connected) {
      if (resync.has(u)) continue;
      const v = this.storageOf(u);
      const h = hashValue(v);
      if (sentStorage.get(u) !== h) { sentStorage.set(u, h); push(u, { c: 'storage', id: u, v }); }
    }
    return { out, resync };
  }

  // ---- Write side ----

  // Items are changed in place (copying a map of 100,000 items on every keystroke was the slowest part of a
  // change); each change keeps the indexes current and notes the old value in the journal.
  setItem(it) {
    const prev = this.items[it.id];
    this.noteItem(it.id, prev);
    if (prev) this.unindex(prev);
    this.items[it.id] = it;
    this.index(it);
    if (prev?.link?.token && prev.link.token !== it.link?.token) this.retireToken(prev.link.token, it.id);
    if (it.link?.token) this.tokens.set(it.link.token, it.id);
  }
  /**
   * A share link taken off an item: its token is remembered (and stored) so it never opens anything else. People
   * who had the old link would otherwise see whatever item a browser later put that token on.
   */
  retireToken(token, itemId) {
    if (this.tokens.get(token) === itemId) this.tokens.delete(token);
    if (this.retired.has(token)) return;
    this.retired.set(token, itemId);
    this.db.putEntity(RETIRED_TOKENS, token, 0, { itemId, at: Date.now() });
  }
  removeItem(id) {
    const prev = this.items[id];
    if (!prev) return;
    this.noteItem(id, prev);
    this.unindex(prev);
    delete this.items[id];
    if (prev.link?.token) this.retireToken(prev.link.token, id);
  }

  /** Link object to store: keep the real password digest and a valid, unique random token. */
  sanitizeLink(next, prev, itemId) {
    if (!isObj(next)) return next == null ? null : prev ?? null;
    const out = { ...next };
    if (isObj(out.secretHash) && out.secretHash.alg === 'hidden') out.secretHash = prev?.secretHash ?? null;
    const bad = linkSecretProblem(out.secretHash);
    if (bad) throw new Reject(bad, 400);
    // A token may be one no other item uses and no link ever used before (the item's own current one aside).
    const free = (t) => TOKEN_RE.test(t || '') && (t === prev?.token || ((!this.tokens.has(t) || this.tokens.get(t) === itemId) && !this.retired.has(t)));
    const token = free(out.token) ? out.token : (free(prev?.token) ? prev.token : null);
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
    // Lists are copied on write, so the maps as they are now stay as "before"; items record their old values in batch.
    const before = { lists: new Map([...this.lists].map(([c, l]) => [c, l.map])), org: this.org, users: this.userRows };
    const ctx = { userId, admin: actor.role === 'Admin', ip, dirty: new Set(), moved: new Set(), removedBlobs: [], superseded: [], droppedBlobs: [], usersChanged: false, prefs: null, sessionsChanged: false, notes: [], prev: new Map(), versionData: [] };
    this.batch = ctx.prev;
    this.vpend = new Map(); // sizes of the version contents in ctx.versionData (counted before they're stored)
    // Team folders this request deletes (see teamDelRefusal).
    ctx.teamDels = new Set((Array.isArray(ops) ? ops : []).filter((o) => o && o.c === 'teams' && o.op === 'del' && o.id != null && typeof o.id !== 'object').map((o) => String(o.id).slice(0, 200)));
    const touched = [];
    const rejected = [];
    const perEntity = new Map(); // entity key -> operations on it in this request
    // Everything this request writes to the database (accounts, sessions, version contents, the entities) is one
    // transaction: a failure part-way leaves nothing half-applied. Each operation is a savepoint inside it.
    try {
      this.db.tx(() => {
        for (const op of Array.isArray(ops) ? ops : []) {
          if (!op || typeof op !== 'object' || typeof op.c !== 'string' || op.id == null || typeof op.id === 'object') continue;
          const id = String(op.id).slice(0, 200);
          touched.push([op.c, id]);
          const ek = entityKey(op.c, id);
          perEntity.set(ek, (perEntity.get(ek) || 0) + 1);
          if (perEntity.get(ek) > OPS_PER_ENTITY) { rejected.push({ c: op.c, id, reason: 'Too many changes to one item at once' }); continue; }
          // What this one operation may change, so a failure part-way through undoes just this operation.
          this.opPrev = new Map();
          const listsBefore = new Map([...this.lists].map(([c, l]) => [c, l.map]));
          const orgBefore = this.org;
          const vdBefore = ctx.versionData.length;
          try {
            this.db.tx(() => this.applyOne(ctx, { ...op, id }));
          } catch (e) {
            for (const [itemId, vid] of ctx.versionData.slice(vdBefore)) this.vpend.delete(versionKey(itemId, vid));
            ctx.versionData.length = vdBefore; // version contents of a refused change are never stored
            if (!(e instanceof Reject)) {
              // Malformed input that got past the checks (a bug): refuse this operation only, never take the whole
              // workspace (or everyone's live updates) down with it.
              console.error('Refused an operation that failed', op.c, id, e);
              this.undoOp(listsBefore, orgBefore);
              rejected.push({ c: op.c, id, reason: 'This change couldn’t be applied' });
            } else rejected.push({ c: op.c, id, reason: e.message, ...(e.extra || {}) });
          } finally { this.opPrev = null; }
        }
        this.fixSpaces(ctx);
        this.journalItems(ctx);
        this.auditChanges(ctx, before);
        this.sideEffects(ctx, before);
        this.trimLists(ctx);
        this.persist(ctx);
      });
    } catch (e) {
      this.batch = null;
      this.vpend = null;
      this.load(); // memory goes back to what the database has (the transaction was undone)
      throw e;
    } finally {
      this.batch = null;
      this.vpend = null;
    }
    if (ctx.prefs) this.pend.prefs.add(userId);
    if (ctx.sessionsChanged) this.pend.sessions = true;
    // What the actor now sees of each touched entity.
    const S = this.stateFor(userId);
    const sees = (id) => !!this.items[id] && accessOf(S, this.items[id]) !== 'none';
    const changes = [];
    const seen = new Set();
    // Entities the server changed along with an operation (an approved request's file getting its label).
    for (const [c, id] of [...touched, ...(ctx.alsoTouched || [])]) {
      const k = entityKey(c, id);
      if (seen.has(k)) continue;
      seen.add(k);
      changes.push(this.entityFor(userId, c, id, S, sees));
    }
    return { changes, rejected, transferred: ctx.transferred || null, revoked: ctx.revoked || null, removedBlobs: ctx.removedBlobs, superseded: ctx.superseded, droppedBlobs: ctx.droppedBlobs, changed: ctx.dirty.size > 0 || ctx.usersChanged || !!ctx.prefs || ctx.sessionsChanged, accountsChanged: ctx.usersChanged || ctx.sessionsChanged };
  }

  /** Put back what one failed operation changed (items it touched, lists, the organization settings). */
  undoOp(listsBefore, orgBefore) {
    const prev = this.opPrev;
    this.opPrev = null;
    for (const [id, it] of prev || []) { if (it === undefined) this.removeItem(id); else this.setItem(it); }
    for (const [c, m] of listsBefore) { const l = this.lists.get(c); if (l.map !== m) { l.map = m; this.arrays.delete(c); } }
    this.org = orgBefore;
  }

  /** One entity as userId sees it now: { c, id, v, pos } (v null when gone or not theirs to see). */
  entityFor(userId, c, id, S, sees) {
    const gone = { c, id, v: null };
    if (c === 'items') { const it = this.items[id]; return it && sees(id) ? { c, id, v: this.viewItem(it, S, userId) } : gone; }
    if (c === 'org') return { c, id, v: this.orgFor(userId) };
    if (c === 'prefs') return id === userId ? { c, id, v: this.clientPrefsOf(userId) } : gone;
    if (c === 'users') { const u = this.users().find((x) => x.id === id); return u ? { c, id, v: u, pos: 'back' } : gone; }
    if (c === 'sessions') {
      const s = this.sessionsList().find((x) => x.id === id);
      return s && (this.isAdmin(userId) || s.userId === userId) ? { c, id, v: s, pos: 'front' } : gone;
    }
    const e = this.lists.get(c)?.map.get(id);
    if (!e || !this.listVisible(c, e.v, userId, this.isAdmin(userId), sees, S)) return gone;
    return { c, id, v: listOut(c, e.v, { userId, admin: this.isAdmin(userId) }), pos: NEWEST_FIRST.has(c) ? 'front' : 'back' };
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

  /**
   * Refuse a patch when a field it changes was changed by someone else since the client saw it. The refusal names
   * every such field (code 'conflict'), so the browser can show both versions. skip: fields not checked.
   */
  checkBase(op, view, skip = null, stored = null) {
    const clash = [];
    for (const f of [...Object.keys(op.set || {}), ...(op.unset || [])]) {
      if (skip?.has(f)) continue;
      // stored: the stored entity view was made from; a field it shares with it is hashed once (see fieldHash).
      const h = stored && view?.[f] === stored[f] ? fieldHash(stored, f) : hashValue(view?.[f]);
      if (op.base && h === op.base[f]) continue;
      if (op.set && f in op.set && h === hashValue(op.set[f])) continue; // already applied (a retry)
      if ((op.unset || []).includes(f) && view?.[f] === undefined) continue;
      clash.push(f);
    }
    if (clash.length) throw new Reject(`Someone else changed this at the same time (${clash.join(', ')})`, 409, { code: 'conflict', fields: clash });
  }

  /**
   * Organization policy: with external sharing off, new shares only go to people at the allowed domains. With it
   * on, an allowed-domains list (when there is one) still limits new shares to those domains and the organization's.
   */
  checkSharePolicy(prev, next) {
    const p = this.org?.policies || {};
    if (p.externalSharing !== false) {
      const allowed = domainSet(p.allowedDomains);
      if (!allowed.size) return;
      for (const d of domainSet(this.org?.domain)) allowed.add(d);
      const had = new Set(arr(prev).map((x) => x.userId));
      for (const x of arr(next)) {
        if (had.has(x.userId)) continue;
        const domain = String(this.userRows.get(x.userId)?.email || '').toLowerCase().split('@')[1] || '';
        if (!allowed.has(domain)) throw new Reject(`Sharing with @${domain} is not allowed by policy`, 403);
      }
      return;
    }
    // Written as "partner.com" or "@partner.com", in any case, separated by commas, semicolons or spaces.
    const allowed = domainSet(p.allowedDomains);
    for (const d of domainSet(this.org?.domain)) allowed.add(d);
    const had = new Set(arr(prev).map((x) => x.userId));
    for (const x of arr(next)) {
      if (had.has(x.userId)) continue;
      const email = String(this.userRows.get(x.userId)?.email || '').toLowerCase();
      if (!allowed.has(email.split('@')[1] || '')) throw new Reject('Sharing outside the organization is turned off', 403);
    }
  }

  /**
   * Data protection policy (Admin Console → Data protection) with action "block": a public link, or a share with
   * someone outside the organization, is refused when the file (or anything in the folder) holds sensitive data.
   * The server scans the text it has: documents, spreadsheets, presentations and text files made or edited here.
   * (Text the browser extracts from uploaded PDFs and pictures stays in the browser, which checks those itself.)
   * arrived: the item is new, was moved, or its name or contents changed — it is then checked too if it is already
   * out in the open (its own public link or outside shares, or a folder above it that has them).
   */
  checkDlp(prev, next, arrived = false) {
    const p = this.dlpBlocking();
    if (!p) return;
    const linkOn = (l) => !!(l?.enabled && l.access === 'anyone' && !(l.expires && l.expires < Date.now()));
    const external = (x) => this.dlpOutsider(x.userId);
    const had = new Set(arr(prev?.sharedWith).map((x) => x.userId));
    const goingPublic = p.publicLinks !== false && linkOn(next.link) && !linkOn(prev?.link);
    const goingOut = p.external !== false && arr(next.sharedWith).some((x) => !had.has(x.userId) && external(x));
    if (!goingPublic && !goingOut && !(arrived && this.dlpExposed(next))) return;
    const files = next.type === 'folder' ? descendantIds(this.items, next.id).map((d) => this.items[d]) : [next];
    this.dlpScan(files, p);
  }
  /** The data protection policy when it blocks (action "block"), else null. */
  dlpBlocking() {
    const p = this.org?.policies?.dlp;
    return p?.enabled && p.action === 'block' ? p : null;
  }
  /** Is this person outside the organization (another email domain), for the data protection policy? */
  dlpOutsider(userId) {
    const domain = String(this.org?.domain || '').toLowerCase();
    const e = String(this.userRows.get(userId)?.email || '').toLowerCase();
    return !!domain && !!e && e.split('@')[1] !== domain;
  }
  /**
   * Is the item out in the open under a blocking policy: a public link or a share with someone outside, on it or on
   * a folder above it (or, in a team folder, an outside member of the team)?
   */
  dlpExposed(it) {
    const p = this.dlpBlocking();
    if (!p || !it) return false;
    const linkOn = (l) => !!(l?.enabled && l.access === 'anyone' && !(l.expires && l.expires < Date.now()));
    const exposed = (x) => (p.publicLinks !== false && linkOn(x.link)) || (p.external !== false && arr(x.sharedWith).some((s) => this.dlpOutsider(s.userId)));
    let open = exposed(it);
    for (let a = it.parentId ? this.items[it.parentId] : null, guard = 0; a && !open && guard++ < 100; a = a.parentId ? this.items[a.parentId] : null) open = exposed(a);
    if (!open && p.external !== false && isTeamSpace(it.space)) {
      const team = this.lists.get('teams')?.map.get(it.space)?.v;
      open = arr(team?.members).some((m) => shareActive(m) && this.dlpOutsider(m.userId));
    }
    return open;
  }
  /** Sensitive data found in `text` of file `f` (its dismissed findings and those below the policy's severity left out). */
  dlpFindings(f, text, p) {
    const min = SEVERITY[p.minSeverity || 'medium']?.rank ?? 2;
    // Dismissed findings: detector ids (strings), for the version they were dismissed on.
    const ignore = (f.dlpIgnoreOf ?? 1) === (f.version || 1) && Array.isArray(f.dlpIgnore) ? f.dlpIgnore : [];
    return scanText(text, p.detectors).filter((x) => !ignore.includes(x.id) && SEVERITY[x.severity].rank >= min);
  }
  dlpMessage(f, found) { return `Blocked by the data protection policy: "${f.name}" contains ${found.map((x) => x.name.toLowerCase()).join(', ')}`; }
  /** Refuse (403) when any of these files holds sensitive data. */
  dlpScan(files, p) {
    for (const f of files) {
      if (!f || f.type !== 'file' || f.trashed) continue;
      const found = this.dlpFindings(f, itemText(f), p);
      if (found.length) throw new Reject(this.dlpMessage(f, found), 403);
    }
  }
  /**
   * Live co-editing (rooms.js): why changes arriving in a file are refused by the data protection policy, or null.
   * The same rule as for changes sent any other way (checkDlp "arrived"): while the file is out in the open (see
   * dlpExposed), what is written into it must not hold sensitive data. value: the changes (and the preview text the
   * browser worked out); only the text in them is scanned.
   */
  dlpLiveProblem(itemId, value) {
    const p = this.dlpBlocking();
    const f = this.items[itemId];
    if (!p || !f || f.type !== 'file' || !this.dlpExposed(f)) return null;
    const found = this.dlpFindings(f, textOf(value), p);
    return found.length ? this.dlpMessage(f, found) : null;
  }
  /**
   * May userId mark sensitive-data findings on this item "not sensitive" (or undo that)? Org admins always; the
   * owner and those who manage it only when the policy doesn't block sharing (as src/dlp/dlp.js canDismissFindings).
   */
  canDismissDlp(userId, it, access) {
    if (this.isAdmin(userId)) return true;
    return this.org?.policies?.dlp?.action !== 'block' && (canManage(access) || ownsToManage({ teams: this.array('teams') }, it, userId));
  }
  /**
   * Adding people to a team folder shares everything in it with them: the organization's sharing policy applies to
   * each new member, and the data protection policy to the folder's files when one of them is from outside.
   */
  checkTeamMembers(teamId, prev, next) {
    this.checkSharePolicy(prev, next);
    const p = this.dlpBlocking();
    if (!p || p.external === false) return;
    const had = new Set(arr(prev).map((m) => m.userId));
    if (!arr(next).some((m) => !had.has(m.userId) && shareActive(m) && this.dlpOutsider(m.userId))) return;
    this.dlpScan([...(this.bySpace.get(teamId) || EMPTY)].map((id) => this.items[id]), p);
  }

  /**
   * Outside guests (role Guest) have no My Folders of their own: nothing new goes there, at the top or into a folder
   * they kept there from before (they can still open, download, rename and delete what they have). In folders and
   * team folders shared with them they work at the role they were given.
   */
  canWriteTo(S, parentId, space, userId) {
    if (parentId) {
      const p = this.items[parentId];
      if (!p || p.type !== 'folder' || isTrashedDeep(this.items, parentId) || !canEdit(accessOf(S, p))) return false;
      return !(this.isGuest(userId) && !isTeamSpace(p.space) && this.driveOwner(p) === userId);
    }
    if (space === 'my') return !this.isGuest(userId);
    if (typeof space === 'string' && space.startsWith('t')) return ['admin', 'organizer', 'editor'].includes(teamRoleOf(S, space, userId));
    return false;
  }
  /**
   * Why userId can't delete team folder teamId together with everything in it (a Reject), or null: the rules for
   * deleting each item for good (legal holds, permission, files someone else has checked out).
   */
  teamDeleteProblem(S, userId, teamId) {
    if (activeHolds({ org: this.org }).some((h) => Array.isArray(h.spaces) && h.spaces.includes(teamId))) return new Reject('This team folder is under a legal hold', 403);
    const role = teamRoleOf(S, teamId, userId);
    let locked = false;
    for (const id of this.bySpace.get(teamId) || []) {
      const it = this.items[id];
      if (!it) continue;
      if (blocksPermanentDelete(S, id)) return new Reject('This item is under a legal hold', 403);
      if (!(canManage(accessOf(S, it)) || ownsToManage(S, it, userId) || ['admin', 'organizer'].includes(role))) return new Reject('This team folder holds items you can’t delete', 403);
      if (it.lock && it.lock.by !== userId) locked = true;
    }
    return locked ? new Reject('Someone else has checked out a file in this team folder', 409, { code: 'locked' }) : null;
  }
  /**
   * A request that deletes a team folder and (first) the files in it, as browsers did before withItems: each of
   * those files is refused when the team folder's delete would be, so a refusal never leaves the files deleted and
   * the team folder still there. Null when the delete may go ahead. Worked out once per team and request.
   */
  teamDelRefusal(ctx, S, teamId) {
    if (!ctx.teamDels?.has(teamId)) return null;
    ctx.teamDelNo ||= new Map();
    if (!ctx.teamDelNo.has(teamId)) {
      const team = this.lists.get('teams')?.map.get(teamId)?.v;
      const no = !team ? null : !this.listAllowed(ctx, 'teams', team, S, 'del') ? new Reject('You can’t change this', 403) : this.teamDeleteProblem(S, ctx.userId, teamId);
      ctx.teamDelNo.set(teamId, no);
    }
    return ctx.teamDelNo.get(teamId);
  }
  /** The place is a guest's own My Folders (see canWriteTo): refusals say why. */
  guestOwnSpace(parentId, space, userId) {
    if (!this.isGuest(userId)) return false;
    const p = parentId ? this.items[parentId] : null;
    return parentId ? !!p && !isTeamSpace(p.space) && this.driveOwner(p) === userId : space === 'my';
  }
  /**
   * Guests can't share: no new people, no new or wider share links. They may still take sharing they set up before
   * away (remove people, turn a link off). Returns why a change of `f` (sharedWith or link) is refused, or null.
   */
  guestShareProblem(userId, f, prev, next) {
    if (!this.isGuest(userId)) return null;
    if (f === 'link') return next == null || (isObj(next) && !next.enabled) ? null : GUEST_NO_SHARING;
    if (f === 'sharedWith') {
      const had = new Set(arr(prev).map((x) => hashValue(x)));
      return arr(next).every((x) => had.has(hashValue(x))) ? null : GUEST_NO_SHARING;
    }
    return null;
  }

  applyItem(ctx, op) {
    const { userId } = ctx;
    const S = this.stateFor(userId);
    const cur = this.items[op.id];
    if (op.op === 'requestAccess') {
      // Someone without access asks for it: the owner (or a team folder's admins) get a notification with a link
      // to the item's sharing. Nothing about the item is revealed to the person asking. At most once a day each.
      if (!cur || isTrashedDeep(this.items, cur.id)) throw new Reject('This item no longer exists', 404);
      if (accessOf(S, cur) !== 'none') return;
      const key = `${userId}|${cur.id}`;
      this.accessAsked ||= new Map();
      if (Date.now() - (this.accessAsked.get(key) || 0) < 86400000) return;
      this.accessAsked.set(key, Date.now());
      const me = this.userRows.get(userId);
      const message = typeof op.message === 'string' ? op.message.trim().slice(0, 300) : '';
      const team = (cur.space || '').startsWith('t') ? this.lists.get('teams')?.map.get(cur.space)?.v : null;
      const to = team ? arr(team.members).filter((m) => ['admin', 'organizer'].includes(String(m.role).toLowerCase())).map((m) => m.userId) : [cur.ownerId];
      const parent = cur.parentId ? this.items[cur.parentId] : null;
      const place = (f) => (f ? ((f.space || '').startsWith('t') ? `/team-folders/${f.space}/${f.id}` : `/folders/${f.id}`) : (cur.space || '').startsWith('t') ? `/team-folders/${cur.space}` : '/folders');
      const link = cur.type === 'folder' ? `${place(cur)}?share=${cur.id}` : `${place(parent)}?preview=${cur.id}&share=${cur.id}`;
      for (const u of new Set(to)) {
        if (!u || u === userId || !this.userRows.has(u)) continue;
        ctx.notes.push({ id: `n_${randomToken(9)}`, at: Date.now(), read: false, actorId: userId, userId: u, type: 'access', text: `asked for access to "${cur.name}" (${me?.email || ''})${message ? `: “${message}”` : ''}`, link });
      }
      return;
    }
    if (op.op === 'put') {
      const v = op.v;
      if (!isObj(v) || v.id !== op.id || !['file', 'folder', 'shortcut'].includes(v.type)) throw new Reject('Invalid item', 400);
      for (const [f, x] of Object.entries(v)) { const why = itemFieldProblem(f, x); if (why) throw new Reject(why, 400); }
      if (cur) {
        if (accessOf(S, cur) !== 'none' && this.sameAsView(cur, this.viewItem(cur, S, userId), v)) return; // a retry
        throw new Reject('An item with this id already exists');
      }
      const badId = itemIdProblem(op.id);
      if (badId) throw new Reject(badId, 400);
      const parentId = v.parentId || null;
      const space = parentId ? this.items[parentId]?.space : (v.space === 'user' || !v.space ? 'my' : v.space);
      if (!this.canWriteTo(S, parentId, space, userId)) throw new Reject(this.guestOwnSpace(parentId, space, userId) ? GUEST_NO_MY : 'You can’t add items here', 403);
      // A guest's new item starts unshared (guestShareProblem).
      if (this.guestShareProblem(userId, 'sharedWith', [], v.sharedWith) || this.guestShareProblem(userId, 'link', null, v.link)) throw new Reject(GUEST_NO_SHARING, 403);
      // A new item starts with the creator's own comments and markup only, and no visit log (the server keeps that).
      if (arr(v.comments).some((c) => c.userId !== userId) || arr(v.annotations).some((a) => a.by != null && a.by !== userId)) throw new Reject('A new item can’t carry other people’s comments', 400);
      const it = { ...v, parentId, space, ownerId: userId, linkLog: [], favoriteBy: v.favorite ? { [userId]: true } : {}, openedBy: v.lastOpened ? { [userId]: v.lastOpened } : {} };
      delete it.favorite; delete it.lastOpened; delete it[BYTES_FIELD]; delete it[LAZY_FIELD]; delete it._loaded; // markers browsers keep, never stored
      // A new item can be checked out only by its creator (a copy of someone else's checked-out file starts free).
      if (it.lock != null && !(isObj(it.lock) && it.lock.by === userId)) it.lock = null;
      // Findings marked "not sensitive" come along only from someone who may mark them (see canDismissDlp). A copy
      // of a file carries its source's: they are left behind instead of refusing the copy, so it is checked afresh.
      if (!this.canDismissDlp(userId, it, 'owner')) { delete it.dlpIgnore; delete it.dlpIgnoreOf; }
      for (const f of SERVER_FIELDS) if (!(f in it)) it[f] = {};
      // Who changed it (and who wrote each version it starts with) is the creator: never taken from the browser.
      it.modifiedBy = userId;
      if (Array.isArray(it.versions)) it.versions = it.versions.map((x) => (isObj(x) ? { ...x, by: userId } : x));
      // When something went to Trash is the server's to say (Trash retention deletes by it).
      it.trashed = !!it.trashed; it.trashedAt = it.trashed ? Date.now() : null; it.trashedBy = it.trashed ? userId : null;
      if (it.link) it.link = this.sanitizeLink(it.link, null, it.id);
      this.checkSharePolicy([], it.sharedWith);
      this.checkDlp(null, it, true);
      this.checkMedia(userId, null, [v.deck, v.slides, v.versions]);
      // Version contents still stored under this id belong to an item deleted earlier: never handed to the new one.
      (ctx.fresh ||= new Set()).add(it.id);
      Object.assign(it, this.externalize(it, ctx.versionData, true)); // version contents are stored apart (externalize)
      const big = itemSizeProblem(it, Object.keys(it));
      if (big) throw new Reject(big, 413);
      const talk = discussionProblem(null, it); // comments and markup it starts with (a copy's), bounded per item
      if (talk) throw new Reject(talk, 413);
      this.checkContent(null, it);
      // Bytes that arrived first and its contents count, whatever it says. A size it says that doesn't fit is
      // refused up front too (but never counted: see sizeOf).
      this.checkQuota(it, Math.max(this.sizeOf(it), it.type === 'file' ? Number(it.size) || 0 : 0));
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
    if (op.op === 'del') {
      // Deleting for good what someone has changed since this browser saw it (restored it from Trash, edited it) is
      // refused like a clashing edit: the browser gets the item back.
      if (typeof op.meta === 'string' && op.meta !== delMeta(this.viewItem(cur, S, userId))) {
        throw new Reject('Someone else changed this at the same time', 409, { code: 'conflict', fields: ['trashed'] });
      }
      if (blocksPermanentDelete(S, op.id)) throw new Reject('This item is under a legal hold', 403);
      const teamNo = isTeamSpace(cur.space) ? this.teamDelRefusal(ctx, S, cur.space) : null;
      if (teamNo) throw teamNo;
      // A folder goes with everything inside it: each of those must be the deleter's to delete, and not checked out.
      const ids = [op.id, ...(cur.type === 'folder' ? descendantIds(this.items, op.id) : [])];
      for (const id of ids) {
        const it = this.items[id];
        if (!it) continue;
        const a = id === op.id ? access : accessOf(S, it);
        const r = isTeamSpace(it.space) ? teamRoleOf(S, it.space, userId) : null;
        if (!(canManage(a) || ownsToManage(S, it, userId) || ['admin', 'organizer'].includes(r))) {
          throw new Reject(id === op.id ? 'Only the owner can delete this permanently' : 'This folder holds items only their owner can delete', 403);
        }
        if (it.lock && it.lock.by !== userId) throw new Reject(id === op.id ? 'Someone else has checked this file out' : 'Someone else has checked out a file in this folder', 409, { code: 'locked' });
      }
      for (const id of ids.slice().reverse()) {
        if (!this.items[id]) continue;
        this.removeItem(id);
        ctx.dirty.add(entityKey('items', id));
        ctx.removedBlobs.push(id);
      }
      return;
    }
    if (op.op !== 'patch') throw new Reject('Unknown operation', 400);
    const set = isObj(op.set) ? { ...op.set } : {};
    delete set[BYTES_FIELD];
    for (const [f, x] of Object.entries(set)) { const why = itemFieldProblem(f, x); if (why) throw new Reject(why, 400); }
    delete set[LAZY_FIELD]; delete set._loaded;
    let unset = Array.isArray(op.unset) ? op.unset.filter((f) => typeof f === 'string' && f !== BYTES_FIELD && f !== LAZY_FIELD && f !== '_loaded') : [];
    // A file's contents only ever change together with contents: an edit or a restored version sets them (a restore
    // sets the old version's, null where it had none). Removing them while setting none is a browser that let go
    // of a large file's contents (they're sent on demand) mistaking that for a change: the contents stay.
    const dropped = unset.filter((f) => CONTENT_FIELDS.includes(f) && cur[f] != null);
    if (dropped.length && !CONTENT_FIELDS.some((f) => f in set)) {
      unset = unset.filter((f) => !dropped.includes(f));
      console.warn(`[workspace] kept the contents (${dropped.join(', ')}) of ${cur.id}: a change from ${userId} removed them without setting any`);
    }
    // Contents are compared in full: a browser that never loaded a file's contents can't write over them.
    const view = { ...this.viewItem(cur, S, userId) };
    delete view[LAZY_FIELD];
    for (const f of CONTENT_FIELDS) if (cur[f] !== undefined) view[f] = cur[f];
    this.checkBase({ ...op, set, unset }, view, STAMP_FIELDS, cur);
    const locked = cur.lock && cur.lock.by !== userId;
    const manager = canManage(access) || ownsToManage(S, cur, userId); // in a team folder, the team role decides
    const held = blocksPermanentDelete(S, cur.id);
    for (const f of [...Object.keys(set), ...unset]) {
      if (f === 'id' || SERVER_FIELDS.has(f)) throw new Reject(`Field ${f} can’t be changed`, 400);
      if (READER_FIELDS.has(f)) continue;
      if (DLP_FIELDS.has(f) && hashValue(cur[f]) !== hashValue(set[f])) {
        // Dismissing findings decides what the data protection policy lets out: admins, or the owner and managers
        // while the policy doesn't block (the same rule as the app's, src/dlp/dlp.js canDismissFindings).
        if (!this.canDismissDlp(userId, cur, access)) throw new Reject('Only an administrator can mark sensitive data as not sensitive', 403);
        continue;
      }
      if (COMMENT_FIELDS.has(f)) {
        if (!canCommentAccess(access) && !(f === 'comments' && canEdit(access))) throw new Reject('You can’t comment on this item', 403);
        if (f === 'comments') set.comments = this.checkComments(userId, manager, cur.comments, set.comments);
        else set.annotations = this.checkAnnotations(userId, manager, cur.annotations, set.annotations);
        continue;
      }
      if (MANAGE_FIELDS.has(f)) {
        if (!manager) throw new Reject('Only the owner can change sharing', 403);
        const guestNo = this.guestShareProblem(userId, f, cur[f], f in set ? set[f] : null);
        if (guestNo) throw new Reject(guestNo, 403);
        if (f === 'sharedWith') this.checkSharePolicy(cur.sharedWith, set.sharedWith);
        // The owner may clear the visit log (or drop entries), never add to it.
        if (f === 'linkLog') {
          const had = new Set(arr(cur.linkLog).map((x) => x.id));
          if ('linkLog' in set && !arr(set.linkLog).every((x) => had.has(x.id))) throw new Reject('The link log is kept by the server', 400);
          if ('linkLog' in set) set.linkLog = arr(cur.linkLog).filter((x) => new Set(arr(set.linkLog).map((y) => y.id)).has(x.id));
        }
        continue;
      }
      if (f === 'versions' && !manager) {
        const why = this.versionsProblem(cur.versions, set.versions);
        if (why) throw new Reject(why, 403);
      }
      if (held && HELD_FIELDS.has(f)) {
        // A version list may grow (a new version keeps the old contents), but nothing held may be removed or rewritten.
        const keepsVersions = f === 'versions' && 'versions' in set && arr(cur.versions).every((v) => arr(set.versions).some((x) => x.id === v.id && hashValue(x) === hashValue(v)));
        if (!keepsVersions) throw new Reject('This item is under a legal hold', 403);
      }
      // A new version number turns the held bytes into an old version's and lets new ones in (app.js settleBytes,
      // checkWrite): the version stays what it is while held.
      if (held && f === 'version' && (Number(set.version) || 1) !== (Number(cur.version) || 1)) throw new Reject('This item is under a legal hold', 403);
      if (f === 'lock') {
        if (!canEdit(access)) throw new Reject('You can’t edit this item', 403);
        if (locked && !canForceUnlock(S, cur)) throw new Reject('Someone else has checked this file out', 409);
        // A file is checked out only in the name of whoever does it (never someone else's), and someone else's
        // check-out can only be ended (force check-in), not taken over or rewritten.
        const nextLock = f in set ? set.lock : null;
        if (nextLock != null) {
          if (!isObj(nextLock) || nextLock.by !== userId) throw new Reject('You can only check out a file as yourself', 400);
          if (locked) throw new Reject('Someone else has checked this file out', 409);
          set.lock = { ...nextLock, by: userId, at: Number.isFinite(nextLock.at) ? nextLock.at : Date.now() };
        }
        continue;
      }
      if (!canEdit(access)) throw new Reject('You can’t edit this item', 403);
      if (locked) throw new Reject('Someone else has checked this file out', 409);
    }
    if (['deck', 'slides', 'versions'].some((f) => f in set)) this.checkMedia(userId, cur, [set.deck, set.slides, set.versions]);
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
        // The app moves ownership only through Admin Console → Offboard (op 'transfer'). Handing a file to someone
        // else directly would get around the sharing rules (external sharing off, data protection), so it's for
        // admins only, and only to an active member of the organization (never an outside guest).
        if (val === cur.ownerId) continue;
        if (!this.isAdmin(userId)) throw new Reject('Only admins can transfer files', 403);
        const to = this.userRows.get(val);
        if (!to) throw new Reject('Unknown new owner', 400);
        if (to.status === 'disabled' || to.role === 'Guest') throw new Reject('Choose an active person to receive the files', 400);
        next.ownerId = val;
      } else next[f] = val;
    }
    for (const f of unset) {
      if (PER_USER[f]) { const m = { ...(cur[PER_USER[f]] || {}) }; delete m[userId]; next[PER_USER[f]] = m; } else if (f !== 'space' && f !== 'parentId') delete next[f];
    }
    // Who made a change is the server's to say: the person sending it. A new version holds the contents as they were,
    // so it was written by whoever changed the item last (as stored here); earlier versions keep who wrote them.
    if ('modifiedBy' in set || unset.includes('modifiedBy')) next.modifiedBy = userId;
    if ('versions' in set && Array.isArray(next.versions)) {
      const had = new Map(arr(cur.versions).map((x) => [x.id, x]));
      const withBy = (x, by) => { if (x.by === by) return x; const y = { ...x, by }; if (by === undefined) delete y.by; return y; };
      next.versions = next.versions.map((x) => (!isObj(x) ? x : withBy(x, had.has(x.id) ? had.get(x.id).by : cur.modifiedBy || cur.ownerId)));
    }
    // When something went to Trash (and who put it there) is set here, never taken from the browser: Trash retention
    // deletes things for good by it.
    if (!!next.trashed && !cur.trashed) { next.trashed = true; next.trashedAt = Date.now(); next.trashedBy = userId; } else if (!next.trashed && cur.trashed) { next.trashed = false; next.trashedAt = null; next.trashedBy = null; } else { next.trashedAt = cur.trashedAt; next.trashedBy = cur.trashedBy; }
    // Moves: the client sends parentId (and the space it shows). Space is always derived from the new parent.
    const target = 'parentId' in set ? (set.parentId || null) : view.parentId;
    const viewSpace = 'space' in set ? set.space : view.space;
    const movesParent = target !== view.parentId;
    const movesRoot = !target && viewSpace !== view.space && viewSpace !== 'user';
    if (movesParent || movesRoot) {
      if (!canEdit(access)) throw new Reject('You can’t move this item', 403);
      let owner; // whose files it is among after the move: a team folder, or someone's My Folders
      if (target) {
        if (target === cur.id || descendantIds(this.items, cur.id).includes(target)) throw new Reject('Can’t move a folder into itself', 400);
        if (!this.canWriteTo(S, target, null, userId)) throw new Reject(this.guestOwnSpace(target, null, userId) ? GUEST_NO_MY : 'You can’t move items into that folder', 403);
        next.parentId = target; next.space = this.items[target].space;
        owner = isTeamSpace(next.space) ? next.space : `my:${this.driveOwner(this.items[target])}`;
      } else {
        const space = viewSpace === 'user' ? 'my' : viewSpace;
        if (space === 'my' && cur.ownerId !== userId) throw new Reject('Only the owner can move this to their own folders', 403);
        if (!this.canWriteTo(S, null, space, userId)) throw new Reject(this.guestOwnSpace(null, space, userId) ? GUEST_NO_MY : 'You can’t move items there', 403);
        next.parentId = null; next.space = space;
        owner = isTeamSpace(space) ? space : `my:${cur.ownerId}`;
      }
      // Moving something to another team folder or into someone else's My Folders hands it (and everything inside)
      // to new owners: only someone who manages it may do that. Editors move things around within the same place.
      const ownerNow = isTeamSpace(cur.space) ? cur.space : `my:${this.driveOwner(cur)}`;
      if (owner !== ownerNow && !canManage(access)) throw new Reject('Only the owner can move this somewhere else', 403);
      // ...and that goes for everything inside a moved folder: a folder of your own inside someone else's folders
      // can't carry their files out of them.
      if (owner !== ownerNow && cur.type === 'folder') {
        for (const d of descendantIds(this.items, cur.id)) {
          if (!canManage(accessOf(S, this.items[d]))) throw new Reject('This folder holds items only their owner can move somewhere else', 403);
        }
      }
      // Held data stays where the hold can see it: a move must not take it out from under any hold that covers it.
      const holdsBefore = this.holdsAt(cur.space, [cur.id, ...ancestors(this.items, cur.id).map((a) => a.id)]);
      if (holdsBefore.size) {
        const holdsAfter = this.holdsAt(next.space, [cur.id, ...(target ? [target, ...ancestors(this.items, target).map((a) => a.id)] : [])]);
        if ([...holdsBefore].some((h) => !holdsAfter.has(h))) throw new Reject('This item is under a legal hold', 403);
      }
      if (next.space !== cur.space || next.parentId !== cur.parentId) ctx.moved.add(cur.id);
    }
    // Nothing changed? Compared field by field (a field hash is kept per stored item, see fieldHash).
    let differs = false;
    for (const k of new Set([...Object.keys(cur), ...Object.keys(next)])) if (fieldDiffers(cur, next, k)) { differs = true; break; }
    if (!differs) return;
    next = Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined));
    next = this.externalize(next, ctx.versionData); // version contents are stored apart (externalize)
    const big = changedItemSizeProblem(next, Object.keys(set));
    if (big) throw new Reject(big, 413);
    // Comments and markup go inline to everyone who sees the item: bounded per item (see discussionProblem).
    if ([...Object.keys(set), ...unset].some((f) => COMMENT_FIELDS.has(f))) {
      const talk = discussionProblem(cur, next);
      if (talk) throw new Reject(talk, 413);
    }
    // A move, a rename or new contents while the item (or a folder above it) is public or shared outside is checked too.
    const arrived = next.parentId !== cur.parentId || next.space !== cur.space || ['name', ...CONTENT_FIELDS].some((f) => f in set || unset.includes(f));
    if ('link' in set || 'sharedWith' in set || arrived) this.checkDlp(cur, next, arrived);
    // Storage: a file growing, or anything moving to another person's My Folders or another team folder.
    this.checkContent(cur, next);
    if (usageKey(next) !== usageKey(cur)) {
      const bytes = this.sizeOf(next) + (cur.type === 'file' ? 0 : descendantIds(this.items, cur.id).reduce((n, d) => n + (this.counted.get(d) || 0), 0));
      // The organization's total only gains what the item itself gains: the rest just changes place.
      this.checkQuota(next, bytes, this.sizeOf(next) - (this.counted.get(cur.id) || 0), cur);
    } else {
      // A file that says it grew (its size isn't counted, see sizeOf) must still fit, as for a new one.
      const was = this.counted.get(cur.id) || 0;
      const says = 'size' in set && cur.type === 'file' && (Number(next.size) || 0) > (Number(cur.size) || 0) ? (Number(next.size) || 0) - was : 0;
      this.checkQuota(next, Math.max(this.sizeOf(next) - was, says));
    }
    this.setItem(next);
    ctx.dirty.add(entityKey('items', cur.id));
    // Stored bytes that this change makes outdated (handled by the server once the change is saved): a new version
    // means the current bytes are now the old version's; versions taken off the list take their bytes along.
    if ((Number(next.version) || 1) > (Number(cur.version) || 1)) ctx.superseded.push({ id: cur.id, oldNo: Number(cur.version) || 1 });
    if ('versions' in set) {
      const kept = new Set(arr(next.versions).map((v) => v.no));
      for (const v of arr(cur.versions)) if (Number.isInteger(v.no) && !kept.has(v.no) && v.no < (Number(next.version) || 1)) ctx.droppedBlobs.push(`${cur.id}@v${v.no}`);
    }
  }

  /**
   * Why a new version list from someone who doesn't manage the file is refused (null when fine). History is only
   * added to: the versions already there stay exactly as they are, new ones are new (their own id and number), and
   * older ones drop off only when the list is at the organization's limit, and then only the oldest (the original
   * upload, which the app keeps, may stay). Lists are newest first.
   */
  /**
   * Presentation media ("wdmedia:<id>") a change brings into a file that it didn't use before: whoever saves it must
   * have the media (uploaded the bytes, or sees a file that uses them; see mediaAllowed in app.js). Otherwise naming
   * an id in a deck of one's own would be enough to read someone else's picture.
   */
  checkMedia(userId, cur, values) {
    if (!this.mediaAllowed) return;
    const text = JSON.stringify(values);
    if (!text.includes('wdmedia:')) return;
    const had = cur ? mediaRefs(JSON.stringify([cur.deck ?? null, cur.slides ?? null])) : new Set();
    const added = [...mediaRefs(text)].filter((m) => !had.has(m));
    if (added.length && !this.mediaAllowed(userId, added, cur?.id ?? null)) throw new Reject('This presentation uses media you haven’t added', 403);
  }

  versionsProblem(oldList, newList) {
    const old = arr(oldList); const next = arr(newList);
    const strip = (v) => {
      if (!VERSION_HEAVY.some((f) => v[f] !== undefined && v[f] !== null)) return v;
      const o = { ...v, stored: true };
      for (const f of VERSION_HEAVY) delete o[f];
      return o;
    };
    const oldIdx = new Map(old.map((v, i) => [v.id, i]));
    const oldNos = new Set(old.map((v) => v.no).filter((n) => n != null));
    const seenIds = new Set(); const seenNos = new Set();
    for (const v of next) {
      if (typeof v.id !== 'string' || seenIds.has(v.id)) return 'Invalid version list';
      seenIds.add(v.id);
      if (v.no != null) { if (seenNos.has(v.no)) return 'Invalid version list'; seenNos.add(v.no); }
      if (oldIdx.has(v.id)) {
        if (hashValue(strip(v)) !== hashValue(strip(old[oldIdx.get(v.id)]))) return 'Only the owner can change earlier versions';
      } else if (v.no != null && oldNos.has(v.no)) return 'Only the owner can change earlier versions';
    }
    const removed = old.filter((v) => !seenIds.has(v.id));
    if (!removed.length) return null;
    const max = Number(this.org?.policies?.maxVersions) || 25;
    if (next.length < max) return 'Only the owner can delete versions';
    // Every version taken off must be older than every one kept (the kept original upload aside).
    const newestRemoved = Math.min(...removed.map((v) => oldIdx.get(v.id)));
    if (old.some((v, i) => seenIds.has(v.id) && !v.hasBlob && i > newestRemoved)) return 'Only the owner can delete versions';
    return null;
  }

  /** Is `v` (an item a browser sends again) the same as the stored item as this person sees it? (a retried create) */
  sameAsView(cur, view, v) {
    const skip = new Set([BYTES_FIELD, LAZY_FIELD, '_loaded', 'trashedAt', 'trashedBy']);
    for (const k of new Set([...Object.keys(view), ...Object.keys(v)])) {
      if (skip.has(k) || view[k] === v[k]) continue;
      const mine = CONTENT_FIELDS.includes(k) && cur[k] !== undefined ? cur[k] : view[k]; // contents sent on demand count too
      if ((mine ?? null) === null && (v[k] ?? null) === null) continue;
      const h = mine === cur[k] ? fieldHash(cur, k) : hashValue(mine);
      if (h !== hashValue(v[k])) return false;
    }
    return true;
  }

  /** The active legal holds that cover a place: a space, and a chain of item ids (an item and the folders above it). */
  holdsAt(space, chain) {
    const ids = new Set(chain);
    const out = new Set();
    activeHolds({ org: this.org }).forEach((h, i) => {
      if ((Array.isArray(h.spaces) && h.spaces.includes(space)) || (Array.isArray(h.itemIds) && h.itemIds.some((x) => ids.has(x)))) out.add(h.id ?? `#${i}`);
    });
    return out;
  }

  /**
   * A changed comment list from someone who may comment: new comments are always theirs (the server, not the
   * browser, says who wrote them); people edit and delete only their own (the item's owner and managers may
   * delete anyone's); anyone may resolve or reopen. Returns the list to store.
   */
  checkComments(userId, manager, oldList, list) {
    const old = arr(oldList);
    const byId = new Map(old.map((c) => [c.id, c]));
    const keep = new Set(list.map((c) => c.id));
    const gone = new Set(old.filter((c) => !keep.has(c.id)).map((c) => c.id));
    const mayDelete = (c) => manager || c.userId === userId;
    for (const id of gone) {
      const c = byId.get(id);
      if (mayDelete(c)) continue;
      // Replies go with their thread when its author deletes it.
      if (c.parentId && gone.has(c.parentId) && byId.get(c.parentId) && mayDelete(byId.get(c.parentId))) continue;
      throw new Reject('You can only delete your own comments', 403);
    }
    const RESOLVE = ['resolved', 'resolvedBy', 'resolvedAt'];
    return list.map((c) => {
      const was = byId.get(c.id);
      if (!was) return c.userId === userId && (c.resolvedBy == null || c.resolvedBy === userId) ? c : { ...c, userId, resolvedBy: c.resolvedBy == null ? c.resolvedBy : userId };
      if (hashValue(was) === hashValue(c)) return was;
      const own = was.userId === userId;
      for (const k of new Set([...Object.keys(was), ...Object.keys(c)])) {
        if (hashValue(was[k]) === hashValue(c[k])) continue;
        if (RESOLVE.includes(k)) { if (k === 'resolvedBy' && c.resolvedBy != null && c.resolvedBy !== userId) throw new Reject('Invalid comment change', 400); continue; }
        if (own && ['text', 'editedAt', 'mentions'].includes(k)) continue;
        throw new Reject('You can only edit your own comments', 403);
      }
      return c;
    });
  }

  /** Markup marks follow the same rules as comments (their author is `by`); marks can't be resolved. */
  checkAnnotations(userId, manager, oldList, list) {
    const old = arr(oldList);
    const byId = new Map(old.map((a) => [a.id, a]));
    const keep = new Set(list.map((a) => a.id));
    const mine = (a) => a.by == null || a.by === userId;
    for (const a of old) if (!keep.has(a.id) && !manager && !mine(a)) throw new Reject('You can only remove your own markup', 403);
    return list.map((a) => {
      const was = byId.get(a.id);
      if (!was) return a.by === userId ? a : { ...a, by: userId };
      if (hashValue(was) === hashValue(a)) return was;
      if (!mine(was) || (a.by ?? null) !== (was.by ?? null)) throw new Reject('You can only change your own markup', 403);
      return a;
    });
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
    if (!ctx.admin && unset.length) throw new Reject('Only admins can change organization settings', 403);
    this.checkBase({ ...op, set, unset }, this.org);
    const next = { ...this.org, ...set };
    for (const f of unset) delete next[f];
    for (const [f, check] of [['labels', labelsProblem], ['dataTemplates', templatesProblem]]) {
      if (!(f in set)) continue;
      const why = check(set[f]);
      if (why) throw new Reject(why, 400);
      if (JSON.stringify(set[f]).length > 2 * 1024 * 1024) throw new Reject(`${f} is too large`, 413);
      if (!ctx.admin) next[f] = this.memberListChange(ctx.userId, this.org[f], set[f]);
    }
    if ('legalHolds' in set) {
      const why = legalHoldsProblem(set.legalHolds);
      if (why) throw new Reject(why, 400);
      if (JSON.stringify(set.legalHolds).length > 4 * 1024 * 1024) throw new Reject('legalHolds is too large', 413);
    }
    if ('domain' in set) next.domainSetByAdmin = true;
    // Storage limits (Admin Console → Storage → Quotas): bytes, 0 = no limit.
    for (const f of ['quota', 'userQuota']) {
      if (f in set && !(Number.isSafeInteger(set[f]) && set[f] >= 0)) throw new Reject('Invalid storage limit', 400);
      if (unset.includes(f)) next[f] = 0;
    }
    if ('quota' in set || unset.includes('quota')) next.quotaSetByAdmin = true;
    const gone = (f) => { const keep = new Set(arr(next[f]).map((x) => x.id)); return new Set(arr(this.org[f]).map((x) => x.id).filter((id) => !keep.has(id))); };
    const goneLabels = gone('labels'); const goneTemplates = gone('dataTemplates');
    this.org = next;
    if (goneLabels.size || goneTemplates.size) this.dropDeadOrgRefs(ctx, goneLabels, goneTemplates);
    this.pend.org = true;
    ctx.dirty.add(entityKey('org', 'org'));
  }

  /**
   * A deleted label or data template is taken off every item that has it, here, whoever can open the item: the
   * browser that deleted it can change only the items it may edit (an admin may only view many of them).
   */
  dropDeadOrgRefs(ctx, labels, templates) {
    for (const it of Object.values(this.items)) {
      if (!it) continue;
      const dropLabels = labels.size && Array.isArray(it.labels) && it.labels.some((l) => labels.has(l));
      const dropMeta = templates.size && isObj(it.meta) && templates.has(it.meta.templateId);
      if (!dropLabels && !dropMeta) continue;
      const next = { ...it };
      if (dropLabels) next.labels = it.labels.filter((l) => !labels.has(l));
      if (dropMeta) next.meta = null;
      this.setItem(next);
      ctx.dirty.add(entityKey('items', it.id));
    }
  }

  /**
   * Labels or templates changed by someone who isn't an admin: they may add new ones (marked as theirs) and change
   * or remove only the ones they added; everyone else's stay exactly as they are.
   */
  memberListChange(userId, oldList, list) {
    const old = arr(oldList);
    const byId = new Map(old.map((x) => [x.id, x]));
    const keep = new Set(list.map((x) => x.id));
    for (const x of old) if (!keep.has(x.id) && x.createdBy !== userId) throw new Reject('Only admins can remove this', 403);
    return list.map((x) => {
      const was = byId.get(x.id);
      if (!was) return { ...x, createdBy: userId };
      if (hashValue(was) === hashValue(x)) return was;
      if (was.createdBy !== userId) throw new Reject('Only admins can change this', 403);
      return { ...x, createdBy: userId };
    });
  }

  /** First-run setup names the organization. */
  setOrgName(name) {
    const n = String(name || '').trim().slice(0, 120);
    if (!n) return;
    this.org = { ...this.org, name: n };
    this.db.putEntity('org', 'org', 0, this.org);
    this.pend.org = true;
  }

  /** Two-factor settings, changed by /api/auth/2fa only. */
  setSecurity(userId, security) {
    const p = this.prefsOf(userId);
    const next = { ...p, settings: { ...p.settings, security } };
    this.db.setPrefs(userId, next);
    this.pend.prefs.add(userId);
  }

  applyPrefs(ctx, op) {
    if (op.op !== 'patch' || op.id !== ctx.userId) throw new Reject('You can only change your own settings', 403);
    const cur = ctx.prefs || this.prefsOf(ctx.userId);
    const next = { ...cur };
    for (const [k, v] of Object.entries(op.set || {})) if (k === 'settings' || k === 'recentSearches') next[k] = v;
    if (isObj(next.settings?.security) || isObj(cur.settings?.security)) {
      // Passwords live in the users table, never in settings; two-factor sign-in changes only through
      // /api/auth/2fa (with a code), so those fields keep their stored values here.
      const { passwordHash, ...security } = next.settings?.security || {}; // eslint-disable-line no-unused-vars
      const was = cur.settings?.security || {};
      for (const f of ['twoFactor', 'totpSecret', 'twoFactorSince']) { if (f in was) security[f] = was[f]; else delete security[f]; }
      delete security.totpSet; // only ever shown to the browser, not stored
      next.settings = { ...next.settings, security };
    }
    if (!Array.isArray(next.recentSearches)) next.recentSearches = [];
    ctx.prefs = next;
  }

  /**
   * Give everything `from` owns to `toId`. Their own top-level items (My Folders) go into one new folder,
   * "Files from <name>", in the receiver's My Folders; items they added inside other people's or team folders stay
   * where they are, with the new owner. Returns { files, folders, folderId }.
   */
  transferOwned(ctx, from, toId) {
    const owned = [...(this.ownedBy.get(from.id) || [])].map((id) => this.items[id]).filter(Boolean);
    const out = { files: 0, folders: 0, folderId: null };
    if (!owned.length) return out;
    const now = Date.now();
    const tops = owned.filter((i) => (i.space === 'my' || !i.space) && !i.parentId);
    if (tops.length) {
      const taken = new Set((this.kids.get(null) || []).map((id) => this.items[id]).filter((i) => i && i.space === 'my' && i.ownerId === toId).map((i) => String(i.name ?? '').toLowerCase()));
      let name = `Files from ${from.name || from.email}`.slice(0, 200);
      for (let n = 2; taken.has(name.toLowerCase()); n++) name = `Files from ${from.name || from.email} (${n})`;
      const folder = {
        id: `d_x${now.toString(36)}${Math.random().toString(36).slice(2, 8)}`, name, type: 'folder', ext: '', size: 0, parentId: null, space: 'my',
        ownerId: toId, createdAt: now, modifiedAt: now, modifiedBy: ctx.userId, lastOpened: null, trashed: false, trashedAt: null, trashedBy: null,
        sharedWith: [], link: null, content: null, description: `Transferred from ${from.name || ''} <${from.email}>`, version: 1, versions: [], comments: [],
        lock: null, labels: [], color: null, meta: null, linkLog: [], favoriteBy: {}, openedBy: {},
      };
      this.setItem(folder);
      ctx.dirty.add(entityKey('items', folder.id));
      out.folderId = folder.id;
    }
    const topIds = new Set(tops.map((i) => i.id));
    for (const it of owned) {
      const next = { ...it, ownerId: toId, sharedWith: arr(it.sharedWith).filter((x) => x.userId !== toId) };
      if (topIds.has(it.id)) { next.parentId = out.folderId; next.space = 'my'; }
      (ctx.auditQuiet ||= new Set()).add(it.id); // the one 'Files transferred' entry below covers it
      this.setItem(next);
      ctx.dirty.add(entityKey('items', it.id));
      if (it.type === 'folder') out.folders++; else out.files++;
    }
    if (tops.length) ctx.moved.add(out.folderId); // their contents follow the folder's space
    this.record('audit', { id: `a_x${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, actorId: ctx.userId, action: 'Files transferred', target: from.email, details: `${out.files} files, ${out.folders} folders → ${this.userRows.get(toId)?.email || toId}`, at: now, ip: ctx.ip || '' });
    return out;
  }

  /**
   * Offboarding: remove `from` from every item's sharing (shares: true) and release the files they have checked out
   * (locks: true). Returns { shares, locks }: how many items each changed.
   */
  revokeAccess(ctx, from, { shares = true, locks = true } = {}) {
    const out = { shares: 0, locks: 0 };
    const ids = new Set(shares ? this.sharedTo.get(from.id) || [] : []);
    if (locks) for (const it of Object.values(this.items)) if (it?.lock?.by === from.id) ids.add(it.id);
    for (const id of ids) {
      const it = this.items[id];
      if (!it) continue;
      const next = { ...it };
      if (shares && arr(it.sharedWith).some((x) => x.userId === from.id)) { next.sharedWith = arr(it.sharedWith).filter((x) => x.userId !== from.id); out.shares++; }
      if (locks && it.lock?.by === from.id) { next.lock = null; out.locks++; }
      if (next.sharedWith === it.sharedWith && next.lock === it.lock) continue;
      (ctx.auditQuiet ||= new Set()).add(id); // the one 'Access removed' entry below covers it
      this.setItem(next);
      ctx.dirty.add(entityKey('items', id));
    }
    if (out.shares || out.locks) {
      const now = Date.now();
      this.record('audit', { id: `a_x${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`, actorId: ctx.userId, action: 'Access removed', target: from.email, details: `${out.shares} shared items, ${out.locks} locks released`, at: now, ip: ctx.ip || '' });
    }
    return out;
  }

  applyUser(ctx, op) {
    const row = this.userRows.get(op.id);
    if (op.op === 'put') throw new Reject('Add people in Admin Console → Users', 403);
    if (!row) { if (op.op === 'del') return; throw new Reject('Unknown user', 404); }
    if (op.op === 'transfer') {
      // Admin Console → Offboard: everything this person owns goes to someone else, including files only they could see.
      if (!ctx.admin) throw new Reject('Only admins can transfer files', 403);
      const to = this.userRows.get(op.to);
      // Never an outside guest (audit 7 D1): guests have no My Folders and never own the organization's files.
      if (!to || to.status === 'disabled' || to.role === 'Guest' || op.to === op.id) throw new Reject('Choose an active person to receive the files', 400);
      ctx.transferred = this.transferOwned(ctx, row, op.to);
      return;
    }
    if (op.op === 'revoke') {
      // Admin Console → Offboard: take the person off every item shared with them and release what they have checked
      // out, everywhere (items the admin can't open included: the admin's browser can't change those).
      if (!ctx.admin) throw new Reject('Only admins can remove someone’s access', 403);
      ctx.revoked = this.revokeAccess(ctx, row, { shares: op.shares !== false, locks: op.locks !== false });
      return;
    }
    if (op.op === 'del') {
      if (!ctx.admin) throw new Reject('Only admins can remove users', 403);
      if (op.id === ctx.userId) throw new Reject('You can’t remove your own account', 400);
      if (row.role === 'Admin' && this.activeAdmins().length <= 1) throw new Reject('This is the last admin', 400);
      // Nothing may be left owned by an account that no longer exists (nobody could open it): whatever they still own
      // goes to the person named in transferTo, else to the admin removing them.
      if (op.transferTo && this.userRows.get(op.transferTo)?.role === 'Guest') throw new Reject('Choose an active person to receive the files', 400);
      const heir = op.transferTo && this.userRows.get(op.transferTo)?.status !== 'disabled' && op.transferTo !== op.id ? op.transferTo : ctx.userId;
      this.transferOwned(ctx, row, heir);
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
      if (USER_FIELDS_SELF.has(f) && set[f] != null) {
        const v = set[f];
        if (typeof v !== 'string' || v.length > (PROFILE_MAX[f] ?? PROFILE_OTHER_MAX)) throw new Reject('This profile detail is too long', 413);
        if (f === 'avatar' && v && !/^data:image\/[\w.+-]+[;,]/.test(v) && !/^\/(?![/\\])/.test(v)) throw new Reject('Invalid picture', 400);
      }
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
    if (role === 'Guest' && row.role !== 'Guest') this.capGuestTeamRoles(ctx, row.id);
  }

  /**
   * Someone who has just become an outside guest keeps their team folders, but no longer as an Admin or Organizer
   * (who add people, which shares the team folder): those become Editor (audit 7 S5 / D2).
   */
  capGuestTeamRoles(ctx, userId) {
    const l = this.lists.get('teams');
    for (const [tid, e] of [...l.map]) {
      const members = arr(e.v?.members);
      if (!members.some((m) => isObj(m) && m.userId === userId && !GUEST_TEAM_ROLES.has(String(m.role).toLowerCase()))) continue;
      const v = { ...e.v, members: members.map((m) => (isObj(m) && m.userId === userId && !GUEST_TEAM_ROLES.has(String(m.role).toLowerCase()) ? { ...m, role: 'Editor' } : m)) };
      this.noteList('teams', tid, e.v);
      l.map = new Map(l.map).set(tid, { ord: e.ord, v });
      this.arrays.delete('teams');
      ctx.dirty.add(entityKey('teams', tid));
      (ctx.alsoTouched ||= []).push(['teams', tid]);
    }
  }

  /** Outside guests may be team Editors or Viewers only: refuses giving one (newly) a higher team role. */
  checkGuestTeamRoles(prev, next) {
    const was = new Map(arr(prev).filter(isObj).map((m) => [m.userId, String(m.role).toLowerCase()]));
    for (const m of arr(next)) {
      if (!isObj(m) || !this.isGuest(m.userId)) continue;
      const role = String(m.role).toLowerCase();
      if (!GUEST_TEAM_ROLES.has(role) && was.get(m.userId) !== role) throw new Reject(GUEST_TEAM_ROLE, 400);
    }
  }

  /** A guest's change to a team folder that only takes themselves off it (leaving is all a guest may do there). */
  guestLeavesTeam(team, op, userId) {
    const set = isObj(op.set) ? op.set : {};
    if (Object.keys(set).join() !== 'members' || (Array.isArray(op.unset) && op.unset.length) || !Array.isArray(set.members)) return false;
    const members = arr(team.members);
    if (!members.some((m) => isObj(m) && m.userId === userId)) return false;
    const rest = members.filter((m) => !(isObj(m) && m.userId === userId));
    return hashValue(rest) === hashValue(set.members);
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
        // Creating one: members (not guests), or only admins when the organization says so (Permission policies).
        if (kind === 'put') { const role = this.userRows.get(userId)?.role; return role === 'Admin' || (role !== 'Guest' && this.org?.policies?.teamCreation !== 'admins'); }
        // Outside guests never add people or change roles (that shares the team folder, audit 7 S5), nor rename or
        // delete one, whatever role they were given before that rule: they may only leave (applyList).
        if (this.isGuest(userId)) return false;
        return ['admin', 'organizer'].includes(teamRoleOf(S, e.id, userId));
      }
      // Tasks: anyone who can see the file may add one, for someone who can see it too (the task names the file); its
      // creator and assignee change it; its creator (or the file's manager) deletes it.
      case 'tasks':
        if (kind === 'put') return sees(e.itemId) && this.seesAs(S, e.assigneeId, e.itemId);
        if (kind === 'del') return e.createdBy === userId || (!!this.items[e.itemId] && canManage(accessOf(S, this.items[e.itemId])));
        return e.createdBy === userId || e.assigneeId === userId;
      // Approvals: every approver must be able to open the file, and only someone who can edit it may have the
      // "Approved" label put on it (labelApproved).
      case 'approvals':
        if (kind === 'put') {
          if (!sees(e.itemId) || !arr(e.approvers).every((a) => this.seesAs(S, a.userId, e.itemId))) return false;
          if (e.applyLabel && !canEdit(accessOf(S, this.items[e.itemId]))) throw new Reject('Only people who can edit this file can have the “Approved” label added', 403);
          return true;
        }
        if (kind === 'del') return e.requestedBy === userId;
        return e.requestedBy === userId || arr(e.approvers).some((a) => a.userId === userId);
      case 'signRequests':
        if (kind === 'put') return sees(e.itemId);
        if (kind === 'del') return e.createdBy === userId;
        return e.createdBy === userId || this.signerOf(e, userId) !== null;
      // File requests: only into a folder the person can add files to (uploads are stored there as theirs).
      // Or into the top level of My Folders or a team folder they can edit (folderId null, `space` saying which).
      case 'fileRequests':
        if (kind === 'put') return this.requestTargetOk(S, e, userId, sees);
        return e.createdBy === userId;
      default: return false;
    }
  }

  /** Can user u (an account) open item id? The same accessOf() as everyone else's, worked out for u. */
  seesAs(S, u, id) {
    const it = id && this.items[id];
    return typeof u === 'string' && !!it && this.userRows.has(u) && accessOf({ ...S, meId: u }, it) !== 'none';
  }

  /**
   * Can this person point a file request at e's destination: a folder they can add files to, or (folderId null) the
   * top level of their My Folders or of a team folder where they're an editor or above.
   */
  requestTargetOk(S, e, userId, sees = (id) => accessOf(S, this.items[id]) !== 'none') {
    if (e.folderId != null) {
      const f = this.items[e.folderId];
      return !!f && f.type === 'folder' && sees(e.folderId) && canEdit(accessOf(S, f));
    }
    return (e.space === 'my' || (typeof e.space === 'string' && e.space.startsWith('t'))) && this.canWriteTo(S, null, e.space, userId);
  }

  /** A file request's password digest: checked like a share link's (so checking a password can't be made to cost minutes). */
  checkRequestSecret(v, prev) {
    if (isObj(v.secretHash) && v.secretHash.alg === 'hidden') v.secretHash = prev?.secretHash ?? null;
    const bad = linkSecretProblem(v.secretHash);
    if (bad) throw new Reject(bad.replace('link', 'request'), 400);
  }

  /**
   * A reminder to an approval's approvers (remindedAt set by the requester): only while it's pending, with a sane
   * time, and not more often than every APPROVAL_REMIND_GAP (each one notifies, and may email, everyone pending).
   */
  checkReminder(cur, next) {
    const at = next.remindedAt; const now = Date.now();
    if (at == null) throw new Reject('Invalid change', 400);
    if (typeof at !== 'number' || !Number.isFinite(at) || at > now + 5 * 60000) throw new Reject('Invalid reminder', 400);
    if (cur.status !== 'pending' || next.status !== 'pending') throw new Reject('This request is already decided', 409);
    if (typeof cur.remindedAt === 'number' && now - cur.remindedAt < APPROVAL_REMIND_GAP) throw new Reject('A reminder was sent a few minutes ago. Try again later.', 429);
  }

  /** The signer entry of a signature request that is userId (by account, or by their email address), or null. */
  signerOf(r, userId) {
    const email = String(this.userRows.get(userId)?.email || '').toLowerCase();
    return arr(r.signers).find((s) => s.userId === userId || (!s.userId && email && String(s.email || '').toLowerCase() === email)) || null;
  }

  /**
   * A new task, approval request, signature or file request: who made it is the person sending it (only an admin
   * may record one for someone else), and it starts undecided — nobody can create one that's already approved
   * or signed.
   */
  newListEntry(ctx, c, v) {
    const { userId, admin } = ctx;
    const by = (f) => { if (!admin || !v[f]) v[f] = userId; };
    if (c === 'tasks') by('createdBy');
    if (c === 'fileRequests') { by('createdBy'); if (!admin) v.uploads = []; }
    if (c === 'approvals') {
      by('requestedBy');
      if (!Array.isArray(v.approvers) || v.approvers.length > 200 || !v.approvers.every((a) => isObj(a) && typeof a.userId === 'string')) throw new Reject('Invalid approval request', 400);
      if (!admin) {
        if (v.approvers.some((a) => a.userId === userId)) throw new Reject('You can’t approve your own request', 400);
        v.approvers = v.approvers.map((a) => ({ ...a, decision: 'pending', at: null }));
        v.status = 'pending'; v.decidedAt = null;
      }
    }
    if (c === 'signRequests') {
      by('createdBy');
      if (!Array.isArray(v.signers) || v.signers.length > 100 || !v.signers.every(isObj)) throw new Reject('Invalid signature request', 400);
      if (!admin) {
        // Nobody has opened it yet: no signer's address either (see signerAddresses).
        v.signers = v.signers.map((x) => { const y = { ...x, status: x.status === 'waiting' ? 'waiting' : 'sent', signedAt: null, declinedAt: null }; delete y.ip; return y; });
        v.fields = arr(v.fields).map((f) => ({ ...f, value: null }));
        v.status = 'sent'; v.completedAt = null; v.signedFileId = null;
      }
    }
    return v;
  }

  /**
   * Signature requests: a signer's network address (signers[].ip, shown in the signed copy's certificate) is the one
   * the server sees when that signer opens, signs or declines their step; it is never taken from a browser (others'
   * stay as they were, except that an admin may change anything).
   */
  signerAddresses(ctx, cur, next) {
    if (!Array.isArray(next.signers)) return next;
    const was = new Map(arr(cur.signers).filter(isObj).map((s) => [s.id, s]));
    const me = this.signerOf(cur, ctx.userId);
    let touched = false;
    const signers = next.signers.map((x) => {
      if (!isObj(x)) return x;
      const old = was.get(x.id);
      let ip = old?.ip;
      if (me && old && x.id === me.id && x.status !== old.status && ['viewed', 'signed', 'declined'].includes(x.status) && ctx.ip) ip = ctx.ip;
      else if (ctx.admin) return x;
      if ((x.ip || '') === (ip || '')) return x;
      touched = true;
      const y = { ...x };
      if (ip) y.ip = ip; else delete y.ip;
      return y;
    });
    return touched ? { ...next, signers } : next;
  }

  /**
   * What each participant may change in a task, approval or signature request (admins may change anything).
   * Returns the entry to store: decisions are recomputed here, never taken from the browser.
   */
  listPatch(ctx, c, cur, next, S) {
    const { userId, admin } = ctx;
    if (c === 'approvals' && hashValue(cur.remindedAt) !== hashValue(next.remindedAt)) this.checkReminder(cur, next);
    if (c === 'signRequests') next = this.signerAddresses(ctx, cur, next);
    if (admin) return next;
    const changed = [...new Set([...Object.keys(cur), ...Object.keys(next)])].filter((k) => hashValue(cur[k]) !== hashValue(next[k]));
    const only = (keys, why = 'You can’t change this') => { if (changed.some((k) => !keys.includes(k))) throw new Reject(why, 403); };
    if (c === 'fileRequests') {
      // Who asked stays who asked (anonymous uploads are stored as theirs), and a request can only be pointed at
      // another folder the person can add files to.
      if (changed.includes('createdBy')) throw new Reject('You can’t change who made this request', 403);
      if ((changed.includes('folderId') || changed.includes('space')) && !this.requestTargetOk(S, next, userId)) throw new Reject('You can’t add files to that folder', 403);
      return next;
    }
    if (c === 'tasks') {
      if (cur.createdBy === userId) {
        only(Object.keys(next).filter((k) => k !== 'createdBy'));
        // Moved to another file or handed to someone else: the same rule as a new task.
        if ((changed.includes('itemId') || changed.includes('assigneeId')) && !(this.seesAs(S, userId, next.itemId) && this.seesAs(S, next.assigneeId, next.itemId))) throw new Reject('The person you assign a task to must be able to open the file', 403);
        return next;
      }
      only(['status', 'completedAt', 'completedBy']);
      if (next.completedBy != null && next.completedBy !== userId) throw new Reject('Invalid change', 400);
      return next;
    }
    if (c === 'approvals') {
      const mine = arr(cur.approvers).find((a) => a.userId === userId);
      if (cur.requestedBy === userId && !(mine && changed.includes('approvers'))) {
        // The requester can cancel or reword their request, or remind the approvers; deciding is for the approvers.
        only(['status', 'decidedAt', 'message', 'due', 'remindedAt']);
        if (changed.includes('status') && !(next.status === 'cancelled' && cur.status === 'pending')) throw new Reject('Only approvers can decide', 403);
        return next;
      }
      if (!mine || cur.requestedBy === userId) throw new Reject('You can’t approve your own request', 403);
      only(['approvers', 'status', 'decidedAt']);
      if (cur.status !== 'pending') throw new Reject('This request is already decided', 409);
      const was = arr(cur.approvers); const now = arr(next.approvers);
      if (now.length !== was.length) throw new Reject('Invalid change', 400);
      let decision = null;
      for (let i = 0; i < was.length; i++) {
        if (was[i].userId !== userId) { if (hashValue(was[i]) !== hashValue(now[i])) throw new Reject('You can only record your own decision', 403); continue; }
        if (now[i].userId !== userId || was[i].decision !== 'pending' || !['approved', 'rejected'].includes(now[i].decision)) throw new Reject('Invalid decision', 400);
        const extra = Object.keys({ ...was[i], ...now[i] }).filter((k) => !['decision', 'at', 'comment'].includes(k) && hashValue(was[i][k]) !== hashValue(now[i][k]));
        if (extra.length || (now[i].comment != null && (typeof now[i].comment !== 'string' || now[i].comment.length > 5000))) throw new Reject('Invalid decision', 400);
        now[i] = { ...now[i], at: Date.now() };
        decision = now[i].decision;
      }
      if (!decision) throw new Reject('Invalid decision', 400);
      // "Any one approver": the first decision decides. "Everyone": one rejection rejects, all approvals approve.
      const status = cur.mode === 'any' ? decision
        : now.some((a) => a.decision === 'rejected') ? 'rejected' : now.every((a) => a.decision === 'approved') ? 'approved' : 'pending';
      return { ...next, approvers: now, status, decidedAt: status === 'pending' ? null : Date.now() };
    }
    if (c === 'signRequests') {
      const appendOnly = (k) => { const a = arr(cur[k]); const b = arr(next[k]); if (b.length < a.length || a.some((x, i) => hashValue(x) !== hashValue(b[i]))) throw new Reject('Invalid change', 400); };
      if (changed.includes('events')) appendOnly('events');
      if (cur.createdBy === userId && !this.signerOf(cur, userId)) {
        only(['status', 'events', 'title', 'message', 'due', 'signers']);
        if (changed.includes('status') && next.status !== 'cancelled') throw new Reject('Only signers can sign', 403);
        // Reminders may touch when a signer was last asked; never anyone's signature.
        const was = arr(cur.signers); const now = arr(next.signers);
        if (now.length !== was.length || now.some((x, i) => ['status', 'signedAt', 'declinedAt', 'userId', 'email', 'id'].some((k) => hashValue(x?.[k]) !== hashValue(was[i][k])))) throw new Reject('Only signers can sign', 403);
        return next;
      }
      const me = this.signerOf(cur, userId);
      if (!me) throw new Reject('You can’t change this', 403);
      only(['signers', 'fields', 'events', 'status', 'completedAt', 'signedFileId']);
      if (next.status === 'cancelled') throw new Reject('Only the sender can cancel', 403);
      // Once signed, declined or cancelled, only the signed copy may still be attached.
      if (!['sent', 'viewed'].includes(cur.status) && changed.some((k) => !['events', 'signedFileId'].includes(k))) throw new Reject('This request is already closed', 409);
      const was = arr(cur.signers); const now = arr(next.signers);
      if (now.length !== was.length) throw new Reject('Invalid change', 400);
      now.forEach((x, i) => {
        if (hashValue(x) === hashValue(was[i])) return;
        if (was[i].id === me.id) {
          if (x.id !== me.id || x.userId !== was[i].userId || x.email !== was[i].email) throw new Reject('Invalid change', 400);
          // Their own step only: open it, then sign or decline (once).
          const from = was[i].status; const to = x.status;
          if (to !== from && !((from === 'sent' && to === 'viewed') || (['sent', 'viewed'].includes(from) && ['signed', 'declined'].includes(to)))) throw new Reject('Invalid change', 400);
          return;
        }
        // Signing in order hands over to the next signer.
        const keys = Object.keys({ ...x, ...was[i] }).filter((k) => hashValue(x[k]) !== hashValue(was[i][k]));
        if (!(was[i].status === 'waiting' && x.status === 'sent' && keys.every((k) => ['status', 'sentAt'].includes(k)))) throw new Reject('You can only sign for yourself', 403);
      });
      const wf = arr(cur.fields); const nf = arr(next.fields);
      if (nf.length !== wf.length || nf.some((f, i) => hashValue(f) !== hashValue(wf[i]) && (wf[i].signerId !== me.id || Object.keys({ ...f, ...wf[i] }).some((k) => k !== 'value' && hashValue(f[k]) !== hashValue(wf[i][k]))))) throw new Reject('You can only fill in your own fields', 403);
      // The request's status follows from everyone's signatures (never taken from the browser), like approvals.
      const open = ['sent', 'viewed'].includes(cur.status);
      const status = open ? computeStatus(now, cur.status) : cur.status;
      const completedAt = !open ? cur.completedAt ?? null : status === 'signed' ? Date.now() : null;
      // The signed copy: attached once, after everyone has signed, as a file of the signer's own.
      if (changed.includes('signedFileId')) {
        const id = next.signedFileId; const f = this.items[id];
        if (status !== 'signed' || cur.signedFileId || typeof id !== 'string' || !id || (f && f.ownerId !== userId)) throw new Reject('Invalid change', 400);
      }
      return { ...next, status, completedAt };
    }
    return next;
  }

  applyList(ctx, op) {
    const { userId } = ctx;
    const c = op.c;
    const l = this.lists.get(c);
    const cur = l.map.get(op.id);
    const S = this.stateFor(userId);
    if (op.op === 'put') {
      if (!isObj(op.v) || String(op.v.id) !== op.id) throw new Reject('Invalid entry', 400);
      // An activity entry that is already in the log is the same entry sent again (a request that timed out, or one
      // kept in this browser and sent after the first got through): the log keeps the entry as recorded (the server
      // stamped who and where), and the answer carries it back to the browser. Never refused, never rewritten.
      if (cur && c === 'audit') return;
      if (cur) { if (hashValue(listOut(c, cur.v)) === hashValue(op.v) || hashValue(cur.v) === hashValue(op.v)) return; throw new Reject('An entry with this id already exists'); }
      let v = { ...op.v };
      // Who did it (and from where) is decided by the server, not the browser.
      if (c === 'notifications') v.userId = userId;
      if (c === 'audit') {
        // What it says is one of the app's own actions, when is now, and whose activity it shows up in is limited to
        // what the writer may see: an entry can't be slipped into another team's (or another file's) activity.
        if (typeof v.action !== 'string' || !CLIENT_AUDIT_ACTIONS.has(v.action)) throw new Reject('Invalid activity entry', 400);
        // Recorded by the server itself from what it applied (auditChanges): a browser's copy (an older app) isn't kept,
        // so the entry is there once, and only for what really happened.
        if (SERVER_AUDIT_ACTIONS.has(v.action)) return;
        if (!ctx.admin) {
          const seen = (id) => typeof id === 'string' && (!this.items[id] || accessOf(S, this.items[id]) !== 'none');
          if (v.itemId != null && !seen(v.itemId)) delete v.itemId;
          if (v.itemIds != null) { v.itemIds = (Array.isArray(v.itemIds) ? v.itemIds : []).filter(seen); if (!v.itemIds.length) delete v.itemIds; }
          if (v.teamId != null && (typeof v.teamId !== 'string' || !teamRoleOf(S, v.teamId, userId))) delete v.teamId;
        }
        if (v.details != null) v.details = String(v.details).slice(0, CLIENT_AUDIT_DETAILS);
        if (v.target != null) v.target = String(v.target).slice(0, CLIENT_AUDIT_DETAILS);
        v = { ...v, actorId: userId, ip: ctx.ip || '', client: true, at: Date.now() }; // written by a browser (see trimLists)
        if (JSON.stringify(v).length > AUDIT_ENTRY_BYTES) throw new Reject('This activity entry is too large', 413);
      }
      // The change journal ("restore a folder to a date") is written by the server from what it really changed
      // (journalItems); entries sent by browsers are not kept, so the history can't be made up.
      if (c === 'journal') return;
      if (JSON.stringify(v).length > (LIST_ENTRY_BYTES[c] ?? LIST_ENTRY_DEFAULT)) throw new Reject('This entry is too large', 413);
      v = this.newListEntry(ctx, c, v);
      if (!this.listAllowed(ctx, c, v, S, 'put')) throw new Reject('You can’t add this', 403);
      if (c === 'teams') {
        const why = teamProblem(v); if (why) throw new Reject(why, 400);
        // A team folder id that still has files (e.g. a deleted team's) can't be taken by a new team.
        if (this.bySpace.get(op.id)?.size) throw new Reject('This team folder id is already in use', 409);
        // Storage limits are the organization's admins' to set: a team folder a member makes starts small.
        // And it counts against its maker's own storage limit too (chargedTo, see checkQuota), so making team folders
        // doesn't give anyone more room than their own limit.
        if (!ctx.admin) { v.quota = MEMBER_TEAM_QUOTA; v.chargedTo = userId; } else if (v.chargedTo != null && (typeof v.chargedTo !== 'string' || !v.chargedTo)) delete v.chargedTo;
        this.checkGuestTeamRoles([], v.members);
        this.checkTeamMembers(op.id, [], v.members);
      }
      if (c === 'fileRequests' && this.org?.policies?.fileRequests === false && !ctx.admin) throw new Reject('File requests are turned off by your administrator', 403);
      // A file request is a public upload link: outside guests can't make share links, so they can't make these either.
      if (c === 'fileRequests' && this.isGuest(userId)) throw new Reject(GUEST_NO_SHARING, 403);
      if (c === 'fileRequests') {
        // Its id is the request's address (/request/<id>), and all an outsider needs to send files: a new one must be
        // as hard to guess as a share link's token. Requests made before keep their ids.
        if (!REQUEST_ID_RE.test(op.id)) throw new Reject('Invalid entry', 400);
        this.checkRequestSecret(v, null);
      }
      if (c === 'audit' && !ctx.admin) {
        ctx.auditPuts = (ctx.auditPuts || 0) + 1;
        const now = Date.now();
        const recent = (this.auditRate.get(userId) || []).filter((t) => now - t < 3600000);
        if (ctx.auditPuts > AUDIT_PER_REQUEST || recent.length >= AUDIT_PER_HOUR) throw new Reject('Too many activity entries', 429);
        recent.push(now); this.auditRate.set(userId, recent);
      }
      const front = op.pos === 'front';
      const ord = front ? --l.min : ++l.max;
      this.noteList(c, op.id, undefined);
      l.map = new Map(l.map).set(op.id, { ord, v });
      this.arrays.delete(c);
      ctx.dirty.add(entityKey(c, op.id));
      return;
    }
    if (!cur) { if (op.op === 'del') return; throw new Reject('This entry no longer exists', 404); }
    // The activity log is append-only, for everyone: a delete (e.g. a browser trimming its copy) or a change leaves
    // the entry as it is — the answer carries it back to that browser — and nothing is ever rewritten. A browser's
    // copy differs from the log's after a retry (its entry lacks what the server stamped on it: actorId, ip, client),
    // and the "change" it then sends is that difference: refusing it showed people a confusing error.
    if (c === 'audit') return;
    const sees = (id) => !!this.items[id] && accessOf(S, this.items[id]) !== 'none';
    if (!this.listVisible(c, cur.v, userId, ctx.admin, sees, S)) throw new Reject('Not found', 404);
    const leaving = c === 'teams' && op.op !== 'del' && !ctx.admin && this.isGuest(userId) && this.guestLeavesTeam(cur.v, op, userId);
    if (!leaving && !this.listAllowed(ctx, c, cur.v, S, op.op === 'del' ? 'del' : 'patch')) throw new Reject(c === 'teams' && this.isGuest(userId) && isObj(op.set) && 'members' in op.set ? GUEST_NO_SHARING : 'You can’t change this', 403);
    if (c === 'teams' && op.op === 'del') {
      // A team folder goes only once it is empty: otherwise its files would stay behind where nobody could see them,
      // and never be cleaned up. Asked to (withItems), it goes together with everything in it, all or nothing:
      // nothing is deleted when any of it can't be (a legal hold, a file someone else has checked out).
      const inside = [...(this.bySpace.get(op.id) || [])];
      if (!inside.length || op.withItems !== true) {
        if (activeHolds({ org: this.org }).some((h) => Array.isArray(h.spaces) && h.spaces.includes(op.id))) throw new Reject('This team folder is under a legal hold', 403);
        if (inside.length) throw new Reject('Delete the files in this team folder first', 409);
      } else {
        const no = this.teamDeleteProblem(S, userId, op.id);
        if (no) throw no;
        for (const id of inside) {
          if (!this.items[id]) continue;
          this.removeItem(id);
          ctx.dirty.add(entityKey('items', id));
          ctx.removedBlobs.push(id);
          (ctx.alsoTouched ||= []).push(['items', id]); // the answer tells the browser they are gone
        }
      }
    }
    if (c === 'teams' && op.op !== 'del' && !ctx.admin && ['quota', 'chargedTo'].some((f) => (isObj(op.set) && f in op.set) || (Array.isArray(op.unset) && op.unset.includes(f)))) {
      throw new Reject('Only admins can change a team folder’s storage limit', 403);
    }
    if (op.op === 'del') {
      this.noteList(c, op.id, cur.v);
      l.map = new Map(l.map); l.map.delete(op.id);
      this.arrays.delete(c);
      ctx.dirty.add(entityKey(c, op.id));
      return;
    }
    const set = isObj(op.set) ? op.set : {};
    const unset = Array.isArray(op.unset) ? op.unset : [];
    if ('id' in set || unset.includes('id')) throw new Reject('Invalid change', 400);
    if (c === 'notifications' && ('userId' in set || unset.includes('userId'))) throw new Reject('Invalid change', 400);
    // Compared with the entry as browsers have it (a file request's password masked), or as stored when that is what
    // the change was made on.
    const shown = listOut(c, cur.v);
    this.checkBase({ ...op, set, unset }, shown !== cur.v && isObj(op.base) && op.base.secretHash === hashValue(cur.v.secretHash) ? cur.v : shown);
    let v = { ...cur.v, ...set };
    for (const f of unset) delete v[f];
    if (JSON.stringify(v).length > Math.max(LIST_ENTRY_BYTES[c] ?? LIST_ENTRY_DEFAULT, JSON.stringify(cur.v).length)) throw new Reject('This entry is too large', 413);
    if (c === 'teams') {
      const why = teamProblem(v, cur.v); if (why) throw new Reject(why, 400);
      this.checkGuestTeamRoles(cur.v.members, v.members);
      this.checkTeamMembers(op.id, cur.v.members, v.members);
      // An admin who sets a member-made team folder's own storage limit takes it over: from then on it counts against
      // that limit only, no longer against its maker's own (see checkQuota).
      if (cur.v.chargedTo && 'quota' in set && Number(set.quota) !== Number(cur.v.quota) && !('chargedTo' in set)) delete v.chargedTo;
    }
    if (c === 'fileRequests') this.checkRequestSecret(v, cur.v);
    v = this.listPatch(ctx, c, cur.v, v, S);
    this.noteList(c, op.id, cur.v);
    l.map = new Map(l.map).set(op.id, { ord: cur.ord, v });
    this.arrays.delete(c);
    ctx.dirty.add(entityKey(c, op.id));
    if (c === 'approvals' && v.status === 'approved' && cur.v.status !== 'approved' && v.applyLabel) this.labelApproved(ctx, v);
  }

  /**
   * A request that has just been approved tags its file with the organization's "Approved" label when it asked to
   * (applyLabel). Done here, not by the approver's browser: an approver may only be able to view the file.
   */
  labelApproved(ctx, a) {
    const it = this.items[a.itemId];
    const label = arr(this.org?.labels).find((x) => isObj(x) && (x.id === 'lb-approved' || String(x.name || '').toLowerCase() === 'approved'));
    if (!it || !label || arr(it.labels).includes(label.id)) return;
    // Checked again now: the requester may have lost edit access since asking (the label is theirs to add).
    const by = a.requestedBy;
    if (!this.isAdmin(by) && !canEdit(accessOf(this.stateFor(by), it))) return;
    this.setItem({ ...it, labels: [...arr(it.labels), label.id] });
    ctx.dirty.add(entityKey('items', it.id));
    (ctx.alsoTouched ||= []).push(['items', it.id]);
  }

  /**
   * The security-relevant changes this request made, recorded by the server itself from what it applied (before →
   * now), whatever the browser logs or leaves out (audit 7 S1): who items were shared with (outside guests marked),
   * share links turned on, changed or off, permanent deletes, team membership and roles, other people's accounts (role,
   * status, email, removal), legal holds and organization settings. Browsers don't log these on a server (see
   * SERVER_AUDIT_ACTIONS). Changes the server already summed up in one entry (offboarding's transfer and access
   * removal: ctx.auditQuiet) get no entry per item.
   */
  auditChanges(ctx, before) {
    const out = [];
    const cut = (x) => String(x ?? '').slice(0, CLIENT_AUDIT_DETAILS);
    const add = (action, target, details = '', extra = {}) => out.push({ action, target: cut(target), details: cut(details), ...extra });
    const userOf = (id) => this.userRows.get(id) || before.users.get(id);
    const who = (id) => { const u = userOf(id); return u ? `${u.name || u.email} <${u.email}>` : String(id); };
    const isGuest = (id) => userOf(id)?.role === 'Guest';
    const low = (r) => String(r ?? '').toLowerCase();
    const plain = (v) => (v == null ? 'none' : typeof v === 'object' ? JSON.stringify(v).slice(0, 120) : String(v).slice(0, 120));
    try {
      // Items: shares with people, share links, permanent deletes.
      const deleted = [];
      for (const [id, a] of ctx.prev) {
        const b = this.items[id];
        if (a === b) continue;
        if (a && !b) { if (!(a.parentId && ctx.prev.has(a.parentId) && !this.items[a.parentId])) deleted.push(a); continue; }
        if (!b || ctx.auditQuiet?.has(id)) continue;
        const on = { itemId: id };
        const was = new Map(arr(a?.sharedWith).filter(isObj).map((x) => [x.userId, x]));
        const now = new Map(arr(b.sharedWith).filter(isObj).map((x) => [x.userId, x]));
        const added = [...now.values()].filter((x) => !was.has(x.userId));
        if (added.length) {
          const outside = added.some((x) => isGuest(x.userId));
          add('File shared', b.name, `${added.map((x) => `${who(x.userId)} (${low(x.role)})`).join(', ')}${outside ? ' · Includes outside guests' : ''}`, on);
        }
        for (const x of now.values()) {
          const p = was.get(x.userId);
          if (p && low(p.role) !== low(x.role)) add('Permission changed', b.name, `${who(x.userId)} → ${low(x.role)}`, on);
        }
        const gone = [...was.keys()].filter((u) => !now.has(u));
        if (gone.length) add('Share removed', b.name, gone.map(who).join(', '), on);
        const la = isObj(a?.link) && a.link.enabled ? a.link : null;
        const lb = isObj(b.link) && b.link.enabled ? b.link : null;
        const access = (l) => (l.access === 'anyone' ? 'Anyone with the link' : 'Organization');
        if (!la && lb) add('Link created', b.name, access(lb), on);
        else if (la && !lb) add('Link turned off', b.name, '', on);
        else if (la && lb) {
          const parts = [];
          if (la.access !== lb.access) parts.push(access(lb));
          if (low(la.role) !== low(lb.role)) parts.push('Role changed');
          if (!!la.secretHash !== !!lb.secretHash) parts.push(lb.secretHash ? 'Password set' : 'Password removed');
          if ((la.expires ?? null) !== (lb.expires ?? null)) parts.push('Expiry changed');
          if (la.token !== lb.token) parts.push('New link address');
          if ((la.allowDownload !== false) !== (lb.allowDownload !== false)) parts.push(lb.allowDownload !== false ? 'Downloads allowed' : 'Downloads blocked');
          if (parts.length) add('Link changed', b.name, parts.join(' · '), on);
        }
      }
      if (deleted.length) {
        const names = deleted.map((x) => String(x.name ?? ''));
        add('Permanently deleted', names.length === 1 ? names[0] : `${names.length} items`, names.length === 1 ? '' : names.join(', '),
          names.length === 1 ? { itemId: deleted[0].id } : { itemIds: deleted.slice(0, 500).map((x) => x.id) });
      }
      // Team folders: who was added or removed, and role changes (a deleted team folder's members aren't listed).
      const tb = before.lists.get('teams'); const ta = this.lists.get('teams').map;
      if (tb !== ta) {
        for (const [tid, e] of ta) {
          const t1 = e.v; const t0 = tb.get(tid)?.v;
          if (t0 === t1) continue;
          const was = new Map(arr(t0?.members).filter(isObj).map((m) => [m.userId, m]));
          const now = new Map(arr(t1.members).filter(isObj).map((m) => [m.userId, m]));
          const on = { teamId: tid };
          // A new team folder's creator is its first Admin: not "added".
          const added = [...now.values()].filter((m) => !was.has(m.userId) && !(!t0 && m.userId === ctx.userId));
          if (added.length) {
            const outside = added.some((m) => isGuest(m.userId));
            add('Member added', t1.name, `${added.map((m) => `${who(m.userId)} as ${m.role}`).join(', ')}${outside ? ' · Includes outside guests' : ''}`, on);
          }
          for (const m of now.values()) {
            const p = was.get(m.userId);
            if (p && low(p.role) !== low(m.role)) add('Permission changed', t1.name, `${who(m.userId)} → ${m.role}`, on);
          }
          const gone = [...was.keys()].filter((u) => !now.has(u));
          if (gone.length) add('Member removed', t1.name, gone.map(who).join(', '), on);
        }
      }
      // Other people's accounts: role, status, email, name and the rest of their profile; removal.
      if (before.users !== this.userRows) {
        for (const [uid, u0] of before.users) {
          if (uid === ctx.userId) continue; // their own profile (name, picture…): role and status can't be their own to change
          const u1 = this.userRows.get(uid);
          if (!u1) { add('User removed', u0.name || u0.email, u0.email); continue; }
          if (u1 === u0) continue;
          const parts = [];
          for (const f of ['role', 'status', 'email', 'name']) if ((u0[f] ?? '') !== (u1[f] ?? '')) parts.push(`${f}: ${plain(u0[f])} → ${plain(u1[f])}`);
          const p0 = isObj(u0.profile) ? u0.profile : {}; const p1 = isObj(u1.profile) ? u1.profile : {};
          for (const f of new Set([...Object.keys(p0), ...Object.keys(p1)])) {
            if (f === 'joined' || hashValue(p0[f]) === hashValue(p1[f])) continue; // joined: copied into the profile on any change
            parts.push(f === 'employeeId' ? `${f}: ${plain(p0[f])} → ${plain(p1[f])}` : f);
          }
          if (parts.length) add('User updated', u1.name || u1.email, `${u1.email} · ${parts.join(', ')}`);
        }
      }
      // Organization: legal holds and settings (labels and data templates have their own entries, from the browser).
      if (before.org !== this.org) {
        const o0 = before.org || {}; const o1 = this.org || {};
        const holds = (o) => new Map(arr(o.legalHolds).filter(isObj).map((h) => [h.id, h]));
        const h0 = holds(o0); const h1 = holds(o1);
        const ids = (v) => (Array.isArray(v) ? v : []); // lists of ids (arr() keeps only objects)
        const where = (h) => `${ids(h.itemIds).length + ids(h.spaces).length} location(s)`;
        for (const [hid, h] of h1) {
          const p = h0.get(hid);
          if (h.active !== false && (!p || p.active === false)) add('Legal hold placed', h.name || hid, where(h));
          else if (h.active === false && p && p.active !== false) add('Legal hold released', h.name || hid, where(p));
          else if (h.active !== false && p && hashValue([ids(p.itemIds), ids(p.spaces)]) !== hashValue([ids(h.itemIds), ids(h.spaces)])) add('Legal hold changed', h.name || hid, where(h));
        }
        for (const [hid, p] of h0) if (!h1.has(hid) && p.active !== false) add('Legal hold released', p.name || hid, where(p));
        const parts = [];
        const pol0 = isObj(o0.policies) ? o0.policies : {}; const pol1 = isObj(o1.policies) ? o1.policies : {};
        for (const k of new Set([...Object.keys(pol0), ...Object.keys(pol1)])) if (hashValue(pol0[k]) !== hashValue(pol1[k])) parts.push(`${k}: ${plain(pol0[k])} → ${plain(pol1[k])}`);
        const skip = new Set(['policies', 'legalHolds', 'labels', 'dataTemplates', 'domainSetByAdmin', 'quotaSetByAdmin']);
        // Storage limits read as sizes ("No limit" for 0), not raw byte counts.
        const sizeKeys = new Set(['quota', 'userQuota']);
        const limitText = (v) => { const n = Number(v) || 0; if (!(n > 0)) return 'No limit'; const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0; let x = n; while (x >= 1024 && i < u.length - 1) { x /= 1024; i += 1; } return `${Math.round(x * 10) / 10} ${u[i]}`; };
        for (const k of new Set([...Object.keys(o0), ...Object.keys(o1)])) {
          if (skip.has(k) || hashValue(o0[k]) === hashValue(o1[k])) continue;
          if (sizeKeys.has(k)) { parts.push(`${k === 'quota' ? 'Organization storage limit' : 'Per-user storage quota'}: ${limitText(o0[k])} → ${limitText(o1[k])}`); continue; }
          parts.push(typeof o1[k] === 'object' && o1[k] !== null ? k : `${k}: ${plain(o0[k])} → ${plain(o1[k])}`);
        }
        if (parts.length) add('Organization settings updated', o1.name || 'Organization', parts.join(', '));
      }
    } catch (e) { console.error('Could not record this change in the activity log', e); }
    if (!out.length) return;
    const l = this.lists.get('audit');
    l.map = new Map(l.map);
    const at = Date.now();
    for (const e of out) {
      const v = { id: `a_s${randomToken(9)}`, actorId: ctx.userId, at, ip: ctx.ip || '', ...e };
      this.noteList('audit', v.id, undefined);
      l.map.set(v.id, { ord: --l.min, v });
      ctx.dirty.add(entityKey('audit', v.id));
    }
    this.arrays.delete('audit');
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
    // A file's name, for someone who can open it (notifications and their emails never name a file to anyone else).
    const S0 = this.stateFor(userId);
    const nameFor = (to, it) => (it && this.seesAs(S0, to, it.id) ? it.name : null);
    for (const k of ctx.dirty) {
      const i = k.indexOf('|'); const c = k.slice(0, i); const id = k.slice(i + 1);
      // Notifications are a courtesy: one that can't be worked out never fails the change itself.
      try {
        if (c === 'items') {
          const was = ctx.prev.has(id) ? ctx.prev.get(id) : this.items[id]; const now = this.items[id];
          if (!now) continue;
          const preview = now.type === 'folder' ? `/shared-with-me?highlight=${id}` : `/shared-with-me?highlight=${id}&preview=${id}`;
          const had = new Set(arr(was?.sharedWith).map((s) => s.userId));
          for (const s of arr(now.sharedWith)) if (!had.has(s.userId)) notify(s.userId, { type: 'share', text: `shared "${now.name}" with you (${s.role})${s.note ? `: “${String(s.note).trim().slice(0, 300)}”` : ''}`, link: preview });
          const oldC = new Set(arr(was?.comments).map((x) => x.id));
          for (const cm of arr(now.comments)) {
            if (oldC.has(cm.id) || cm.userId !== userId) continue;
            const S = this.stateFor(now.ownerId);
            const mentioned = new Set((Array.isArray(cm.mentions) ? cm.mentions : []).filter((u) => typeof u === 'string' && this.items[id] && accessOf({ ...S, meId: u }, now) !== 'none'));
            for (const u of mentioned) notify(u, { type: 'comment', text: `mentioned you on "${now.name}": "${String(cm.text || '').slice(0, 80)}"`, link: `/folders?preview=${id}` });
            if (!mentioned.has(now.ownerId)) notify(now.ownerId, { type: 'comment', text: `commented on "${now.name}": "${String(cm.text || '').slice(0, 80)}"`, link: `/folders?preview=${id}` });
          }
        } else if (c === 'tasks' && !before.lists.get('tasks').has(id)) {
          const t = this.lists.get('tasks').map.get(id)?.v;
          const it = t && this.items[t.itemId];
          if (t) notify(t.assigneeId, { type: 'task', text: `assigned you a task${it && nameFor(t.assigneeId, it) ? ` on "${it.name}"` : ''}: "${t.title}"`, link: '/tasks' });
        } else if (c === 'tasks') {
          // Reassigned (an edit, or Offboarding → Reassign open tasks): the new assignee hears about it, as for a new task.
          const t = this.lists.get('tasks').map.get(id)?.v;
          const was = before.lists.get('tasks').get(id)?.v;
          if (!t || !t.assigneeId || t.assigneeId === was?.assigneeId || t.status === 'done') continue;
          const it = this.items[t.itemId];
          notify(t.assigneeId, { type: 'task', text: `assigned you a task${it && nameFor(t.assigneeId, it) ? ` on "${it.name}"` : ''}: "${t.title}"`, link: '/tasks' });
        } else if (c === 'approvals' && !before.lists.get('approvals').has(id)) {
          const a = this.lists.get('approvals').map.get(id)?.v;
          const it = a && this.items[a.itemId];
          for (const ap of arr(a?.approvers)) notify(ap.userId, { type: 'approval', text: `asked you to approve "${nameFor(ap.userId, it) || 'a file'}"`, link: '/approvals' });
        } else if (c === 'approvals') {
          // The requester's reminder (a new remindedAt): everyone who hasn't answered yet hears about it again.
          const a = this.lists.get('approvals').map.get(id)?.v;
          const was = before.lists.get('approvals').get(id)?.v;
          if (!a || a.status !== 'pending' || hashValue(a.remindedAt) === hashValue(was?.remindedAt) || a.remindedAt == null) continue;
          const it = this.items[a.itemId];
          for (const ap of arr(a.approvers)) if (ap.decision === 'pending') notify(ap.userId, { type: 'approval', text: `reminded you to approve "${nameFor(ap.userId, it) || 'a file'}"`, link: '/approvals' });
        } else if (c === 'teams') {
          // Someone added to a team folder hears about it (the browser's own notification goes to whoever added them).
          const t = this.lists.get('teams').map.get(id)?.v;
          if (!t) continue;
          const had = new Set(arr(before.lists.get('teams').get(id)?.v?.members).map((m) => m.userId));
          for (const m of arr(t.members)) if (!had.has(m.userId)) notify(m.userId, { type: 'team', text: `added you to the team folder "${String(t.name || '').slice(0, 200)}"`, link: `/team-folders/${id}` });
        }
      } catch (e) { console.error('Could not work out notifications for', k, e); }
    }
    if (!ctx.notes.length) return;
    const l = this.lists.get('notifications');
    l.map = new Map(l.map);
    for (const n of ctx.notes) { this.noteList('notifications', n.id, undefined); l.map.set(n.id, { ord: --l.min, v: n }); ctx.dirty.add(entityKey('notifications', n.id)); }
    this.arrays.delete('notifications');
    void actorName;
  }

  trimLists(ctx) {
    // Notifications: at most NOTES_PER_USER per person (oldest go first).
    const notes = this.lists.get('notifications');
    const touched = new Set([...ctx.dirty].filter((k) => k.startsWith('notifications|')).map((k) => notes.map.get(k.slice(14))?.v?.userId).filter(Boolean));
    for (const u of touched) {
      const mine = [...notes.map.entries()].filter(([, e]) => e.v.userId === u);
      if (mine.length <= NOTES_PER_USER) continue;
      mine.sort((a, b) => a[1].ord - b[1].ord); // newest first (notifications are added at the front)
      notes.map = new Map(notes.map);
      for (const [id, e] of mine.slice(NOTES_PER_USER)) { this.noteList('notifications', id, e.v); notes.map.delete(id); ctx.dirty.add(entityKey('notifications', id)); }
      this.arrays.delete('notifications');
    }
    for (const [c, max] of Object.entries(LIST_LIMITS)) {
      const l = this.lists.get(c);
      if (l.map.size <= max) continue;
      const sorted = [...l.map.entries()].sort((a, b) => a[1].ord - b[1].ord);
      let drop = NEWEST_FIRST.has(c) ? sorted.slice(max) : sorted.slice(0, sorted.length - max);
      if (c === 'audit') {
        // What the server itself recorded (sign-ins, permission changes, deletions, backups) outlives what browsers
        // wrote: the oldest browser-written entries go first, then what people without an account can cause (failed
        // sign-ins, files sent to a request), so nobody can push security events out of the log.
        const excess = l.map.size - max;
        const oldestFirst = sorted.slice().reverse(); // audit is newest first
        const rank = ([, e]) => (e.v?.client ? 0 : ANONYMOUS_AUDIT.has(e.v?.action) ? 1 : 2);
        drop = [0, 1, 2].flatMap((r) => oldestFirst.filter((x) => rank(x) === r)).slice(0, excess);
      }
      l.map = new Map(l.map);
      for (const [id, e] of drop) { this.noteList(c, id, e.v); l.map.delete(id); ctx.dirty.add(entityKey(c, id)); }
      this.arrays.delete(c);
    }
  }

  /** Write what a request changed (inside its transaction, see apply: a failure there undoes it all). */
  persist(ctx) {
    // Items deleted for good (and ids used again for a new item) take their stored version contents along.
    const gone = [...ctx.dirty].filter((k) => k.startsWith('items|')).map((k) => k.slice(6)).filter((id) => !this.items[id]);
    this.dropVersionData([...gone, ...(ctx.fresh || [])]);
    for (const [itemId, vid, heavy] of ctx.versionData || []) {
      if (!this.items[itemId] || this.db.versionData(itemId, vid)) continue;
      this.db.putVersionData(itemId, vid, heavy);
      const k = versionKey(itemId, vid);
      this.vsize.set(k, this.vpend?.get(k) ?? storedVersionBytes(heavy));
    }
    // A new item under an id used before: counted again now that the old item's version contents are gone.
    for (const id of ctx.fresh || []) { const it = this.items[id]; if (it) { this.unindexUsage(it); this.indexUsage(it); } }
    if (!ctx.dirty.size && !ctx.prefs) return;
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
  }

  /**
   * Trash retention: items in Trash longer than the organization's trashRetentionDays are deleted for good (with
   * everything inside them), except what a legal hold covers. Returns the ids removed (their bytes go too).
   */
  purgeTrash(now = Date.now()) {
    const days = Number(this.org?.policies?.trashRetentionDays) || 0;
    if (days <= 0) return [];
    const cutoff = now - days * 86400000;
    const S = this.stateFor(null);
    const out = [];
    for (const it of Object.values(this.items)) {
      if (!it.trashed || !(Number(it.trashedAt) < cutoff)) continue;
      if (it.parentId && isTrashedDeep(this.items, it.parentId)) continue; // goes with the folder it was trashed in
      if (blocksPermanentDelete(S, it.id)) continue;
      out.push(it.id, ...descendantIds(this.items, it.id));
    }
    if (!out.length) return out;
    this.db.tx(() => { for (const id of out) this.db.deleteEntity('items', id); this.dropVersionData(out); });
    for (const id of out) this.removeItem(id);
    return out;
  }

  /** Add an entry to a list on the server's own behalf (e.g. an audit record for a sign-in). */
  record(c, entry) {
    const l = this.lists.get(c);
    this.noteList(c, entry.id, l.map.get(entry.id)?.v);
    l.map = new Map(l.map).set(entry.id, { ord: --l.min, v: entry });
    this.arrays.delete(c);
    this.db.putEntity(c, entry.id, l.map.get(entry.id).ord, entry);
  }

  /**
   * Keep each version's contents (document HTML, workbook, deck, text…) out of the item: they go to version_data and
   * the version keeps `stored: true`. Items then stay small however long their history, in memory, in every
   * snapshot sent to browsers, and against the item size limit. Returns the item (a new object if anything moved).
   */
  /**
   * sink: a list to collect [itemId, versionId, contents] in instead of writing them now (a request writes them with
   * everything else it changed, in its one transaction: see persist).
   */
  externalize(it, sink = null, fresh = false) {
    if (!it || !Array.isArray(it.versions) || !it.versions.length) return it;
    let changed = false;
    const versions = it.versions.map((v) => {
      if (!v || typeof v !== 'object' || typeof v.id !== 'string') return v;
      const heavy = {};
      let any = false;
      for (const f of VERSION_HEAVY) if (v[f] !== undefined && v[f] !== null) { heavy[f] = v[f]; any = true; }
      if (!any) return v;
      // A version's contents are written once: what's stored for an existing version is never replaced.
      if (sink) {
        if ((fresh || !this.db.versionData(it.id, v.id)) && !sink.some((x) => x[0] === it.id && x[1] === v.id)) {
          sink.push([it.id, v.id, heavy]);
          this.vpend?.set(versionKey(it.id, v.id), storedVersionBytes(heavy)); // counted from now (see sizeOf)
        }
      } else if (!this.db.versionData(it.id, v.id)) {
        this.db.putVersionData(it.id, v.id, heavy);
        this.vsize?.set(versionKey(it.id, v.id), storedVersionBytes(heavy));
      }
      changed = true;
      const light = { ...v, stored: true };
      for (const f of VERSION_HEAVY) delete light[f];
      return light;
    });
    return changed ? { ...it, versions } : it;
  }
  /** A version's contents (null when it has none stored). */
  versionContent(itemId, versionId) { return this.db.versionData(itemId, versionId); }
  /** Delete every stored version content of these items (deleted for good, or an id taken by a new item). */
  dropVersionData(ids) {
    const set = new Set(ids);
    if (!set.size) return;
    for (const { item_id: id, version_id: vid } of this.db.versionDataKeys()) if (set.has(id)) { this.db.deleteVersionData(id, vid); this.vsize?.delete(versionKey(id, vid)); }
  }
  /** Drop stored version contents whose item or version is gone (run with the other periodic clean-ups). */
  cleanVersionData() {
    let n = 0;
    for (const { item_id: id, version_id: vid } of this.db.versionDataKeys()) {
      const it = this.items[id];
      if (it && arr(it.versions).some((v) => v?.id === vid)) continue;
      this.db.deleteVersionData(id, vid); this.vsize?.delete(versionKey(id, vid)); n++;
    }
    return n;
  }

  /** Change one stored item on the server's own behalf (share-link visits and download counts). */
  /**
   * Someone outside sent a file through a file request (the server stored it as the requester's): note it on the
   * request and tell the requester, once per batch of files (unless they turned upload notifications off).
   * sent: { batch, name, email, fileId, fileName }; note: { text, link }.
   */
  recordRequestUpload(reqId, sent, note) {
    const l = this.lists.get('fileRequests');
    const cur = l?.map.get(reqId);
    if (!cur) return;
    const ups = arr(cur.v.uploads);
    const first = ups[0];
    const same = !!(first && sent.batch && first.batch === sent.batch && Date.now() - (first.at || 0) < 3600000);
    const upload = same
      ? { ...first, fileIds: [...(Array.isArray(first.fileIds) ? first.fileIds : []), sent.fileId].slice(-1000), fileNames: [...(Array.isArray(first.fileNames) ? first.fileNames : []), sent.fileName].slice(-1000) }
      : { id: `ru_${randomToken(9)}`, batch: sent.batch || null, name: sent.name || 'Anonymous', email: sent.email || '', at: Date.now(), fileIds: [sent.fileId], fileNames: [sent.fileName] };
    const next = { ...cur.v, uploads: [upload, ...(same ? ups.slice(1) : ups)].slice(0, 500) };
    const to = cur.v.createdBy;
    const tell = !same && note && this.userRows.has(to) && this.prefsOf(to).settings?.notifications?.uploads !== false;
    this.db.tx(() => {
      this.db.putEntity('fileRequests', reqId, cur.ord, next);
      this.noteList('fileRequests', reqId, cur.v);
      l.map = new Map(l.map).set(reqId, { ord: cur.ord, v: next });
      this.arrays.delete('fileRequests');
      if (tell) this.record('notifications', { id: `n_${randomToken(9)}`, at: Date.now(), read: false, actorId: null, userId: to, type: 'upload', ...note });
    });
  }

  patchItem(id, fn) {
    const it = this.items[id];
    if (!it) return null;
    let next = fn(it);
    if (!next || next === it) return it;
    this.db.tx(() => {
      next = this.externalize(next);
      this.db.putEntity('items', id, 0, next);
    });
    this.setItem(next);
    return next;
  }
}

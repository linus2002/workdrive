/**
 * Shape checks for what browsers send. Everything the server later walks (shares, links, locks, team members,
 * lists of comments / versions) must have the shape the shared code expects, or one bad request could make
 * every later request — or the whole process — fail. Returns a reason (string) or null when the value is fine.
 */
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = 200) => typeof v === 'string' && v.length <= max;
const optNum = (v) => v === undefined || v === null || Number.isFinite(v);

export const SHARE_ROLES = new Set(['viewer', 'commenter', 'editor']);
export const TEAM_ROLES = new Set(['admin', 'organizer', 'editor', 'viewer']);
/** Largest JSON size of one field of an item (a document's content, a workbook, version history…). */
export const MAX_FIELD_BYTES = 25 * 1024 * 1024;
/** Largest JSON size of a whole item. */
export const MAX_ITEM_BYTES = 60 * 1024 * 1024;

const ARRAY_FIELDS = new Set(['comments', 'versions', 'labels', 'linkLog', 'annotations', 'tags']);
const STRING_FIELDS = { name: 255, ext: 20, description: 5000, mime: 200, color: 40 };

export function shareProblem(list) {
  if (!Array.isArray(list)) return 'Sharing must be a list';
  if (list.length > 1000) return 'Too many people in the sharing list';
  for (const s of list) {
    if (!isObj(s) || !str(s.userId, 80) || !s.userId) return 'Invalid sharing entry';
    if (!SHARE_ROLES.has(s.role)) return 'Unknown sharing role';
    if (!optNum(s.expires)) return 'Invalid sharing expiry';
    if (s.note !== undefined && (typeof s.note !== 'string' || s.note.length > 1000)) return 'The message is too long';
  }
  return null;
}

const optStr = (v, max = 200) => v === undefined || v === null || str(v, max);
const idStr = (v) => typeof v === 'string' && v.length > 0 && v.length <= 80;

/** One comment (or reply) on an item. Everything the server and other browsers read from it must be well formed. */
export function commentProblem(c) {
  if (!isObj(c) || !idStr(c.id)) return 'Invalid comment';
  if (!optStr(c.userId, 80) || !optStr(c.parentId, 80) || !optStr(c.resolvedBy, 80)) return 'Invalid comment';
  if (typeof c.text !== 'string' || c.text.length > 20000) return 'Invalid comment text';
  if (!optNum(c.at) || !optNum(c.resolvedAt) || !optNum(c.editedAt)) return 'Invalid comment';
  if (c.resolved !== undefined && typeof c.resolved !== 'boolean') return 'Invalid comment';
  if (c.mentions !== undefined && c.mentions !== null && (!Array.isArray(c.mentions) || c.mentions.length > 200 || !c.mentions.every((m) => idStr(m)))) return 'Invalid mentions';
  return null;
}

/** One mark of the markup layer (pen, box, sticky note…) on a PDF or picture. */
export function annotationProblem(a) {
  if (!isObj(a) || !idStr(a.id) || !optStr(a.by, 80) || !optNum(a.at)) return 'Invalid markup';
  return null;
}

/** One field of an item as a browser sets it. */
export function itemFieldProblem(f, v) {
  if (v === undefined) return null;
  if (f === 'sharedWith') return shareProblem(v);
  if (f === 'comments') {
    if (!Array.isArray(v) || v.length > 5000) return 'comments must be a list';
    const ids = new Set();
    for (const c of v) { const why = commentProblem(c); if (why) return why; if (ids.has(c.id)) return 'Duplicate comment'; ids.add(c.id); }
    return null;
  }
  if (f === 'annotations') {
    if (!Array.isArray(v) || v.length > 5000) return 'annotations must be a list';
    const ids = new Set();
    for (const a of v) { const why = annotationProblem(a); if (why) return why; if (ids.has(a.id)) return 'Duplicate markup'; ids.add(a.id); }
    return null;
  }
  if (f === 'lock') return v === null || (isObj(v) && str(v.by, 80)) ? null : 'Invalid lock';
  if (f === 'link' || f === 'meta') return v === null || isObj(v) ? null : `Invalid ${f}`;
  if (ARRAY_FIELDS.has(f)) return Array.isArray(v) && v.every((x) => x === null || typeof x !== 'function') ? null : `${f} must be a list`;
  if (STRING_FIELDS[f]) return v === null || str(v, STRING_FIELDS[f]) ? null : `Invalid ${f}`;
  if (f === 'parentId') return v === null || str(v, 120) ? null : 'Invalid folder';
  if (f === 'space') return str(v, 80) ? null : 'Invalid space';
  if (f === 'html' || f === 'content') return v === null || typeof v === 'string' ? null : `Invalid ${f}`;
  if (f === 'book' || f === 'deck') return v === null || isObj(v) ? null : `Invalid ${f}`;
  if (f === 'size' || f === 'version') return optNum(v) ? null : `Invalid ${f}`;
  // Sensitive-data findings marked "not sensitive" (detector ids) and the version they were marked on.
  if (f === 'dlpIgnore') return v === null || (Array.isArray(v) && v.length <= 50 && v.every((x) => str(x, 40))) ? null : 'Invalid dismissed findings';
  if (f === 'dlpIgnoreOf') return v === null || Number.isInteger(v) ? null : 'Invalid dismissed findings';
  return null;
}

/** Field sizes: no single field (and no item) may grow without bound. */
export function itemSizeProblem(item, changed) {
  for (const f of changed) {
    const v = item[f];
    if (v && typeof v === 'object' || typeof v === 'string') {
      const n = typeof v === 'string' ? v.length : JSON.stringify(v).length;
      if (n > MAX_FIELD_BYTES) return `${f} is too large`;
    }
  }
  return JSON.stringify(item).length > MAX_ITEM_BYTES ? 'This file’s details are too large' : null;
}

/**
 * Largest JSON size of an item's comments and markup together. They travel inline with the item in every
 * snapshot, to everyone who sees it, so commenters must not be able to make a shared item huge for all of them.
 */
export const MAX_DISCUSSION_BYTES = 2 * 1024 * 1024;
export const DISCUSSION_TOO_LARGE = 'This item has too many comments and markup. Delete some to add more.';
/** JSON size of an item's comments and markup. */
export function discussionBytes(it) {
  let n = 0;
  if (Array.isArray(it?.comments)) n += JSON.stringify(it.comments).length;
  if (Array.isArray(it?.annotations)) n += JSON.stringify(it.annotations).length;
  return n;
}
/**
 * Why comments and markup going from prev (null for a new item) to next are refused, or null. Over the limit, a
 * change that doesn't make them bigger (deleting or resolving comments) is still allowed.
 */
export function discussionProblem(prev, next) {
  const n = discussionBytes(next);
  if (n <= MAX_DISCUSSION_BYTES) return null;
  return prev && n <= discussionBytes(prev) ? null : DISCUSSION_TOO_LARGE;
}

/** A team entry (list collection 'teams'). */
/** prev: the team as stored, when this is a change; a description that was already long is kept until it is edited. */
export function teamProblem(t, prev) {
  if (!isObj(t)) return 'Invalid team';
  if (!str(t.name ?? '', 200)) return 'Invalid team name';
  if ((!prev || prev.description !== t.description) && !optStr(t.description, 2000)) return 'The team’s description is too long';
  if (!optStr(t.color, 40)) return 'Invalid team';
  if (!Array.isArray(t.members)) return 'Team members must be a list';
  if (t.members.length > 5000) return 'Too many team members';
  for (const m of t.members) {
    if (!isObj(m) || !str(m.userId, 80) || !m.userId) return 'Invalid team member';
    if (typeof m.role !== 'string' || !TEAM_ROLES.has(m.role.toLowerCase())) return 'Unknown team role';
    if (!optNum(m.expires)) return 'Invalid member expiry';
  }
  if (JSON.stringify(t).length > 512 * 1024) return 'This entry is too large';
  return null;
}

/** Organization labels: a short list of { id, name, color }. */
export function labelsProblem(list) {
  if (!Array.isArray(list)) return 'Labels must be a list';
  if (list.length > 300) return 'Too many labels';
  const ids = new Set();
  for (const l of list) {
    if (!isObj(l) || !idStr(l.id) || ids.has(l.id)) return 'Invalid label';
    ids.add(l.id);
    if (typeof l.name !== 'string' || !l.name.trim() || l.name.length > 80) return 'Invalid label name';
    if (!optStr(l.color, 40) || !optStr(l.createdBy, 80)) return 'Invalid label';
    if (JSON.stringify(l).length > 2000) return 'Invalid label';
  }
  return null;
}

/** Custom-field templates: { id, name, description, fields: [{ id, name, type, options? }] }. */
export function templatesProblem(list) {
  if (!Array.isArray(list)) return 'Templates must be a list';
  if (list.length > 200) return 'Too many templates';
  const ids = new Set();
  for (const t of list) {
    if (!isObj(t) || !idStr(t.id) || ids.has(t.id)) return 'Invalid template';
    ids.add(t.id);
    if (typeof t.name !== 'string' || !t.name.trim() || t.name.length > 120) return 'Invalid template name';
    if (!optStr(t.description, 1000) || !optStr(t.createdBy, 80)) return 'Invalid template';
    if (!Array.isArray(t.fields) || t.fields.length > 100) return 'Invalid template fields';
    for (const f of t.fields) {
      if (!isObj(f) || !idStr(f.id) || typeof f.name !== 'string' || f.name.length > 120 || !str(f.type, 20)) return 'Invalid template field';
      if (f.options !== undefined && f.options !== null && (!Array.isArray(f.options) || f.options.length > 200 || !f.options.every((o) => str(o, 200)))) return 'Invalid template field';
    }
    if (JSON.stringify(t).length > 100000) return 'Template is too large';
  }
  return null;
}

/**
 * Legal holds (Admin Console → Legal hold): { id, name, note, itemIds, spaces, active, createdBy, createdAt,
 * releasedAt }. Checked when saved, so a malformed hold can never reach the code that decides what may be deleted.
 */
export function legalHoldsProblem(list) {
  if (!Array.isArray(list)) return 'Legal holds must be a list';
  if (list.length > 500) return 'Too many legal holds';
  const ids = new Set();
  const strList = (v, maxLen) => v === undefined || v === null || (Array.isArray(v) && v.length <= maxLen && v.every((x) => str(x, 200) && x.length > 0));
  for (const h of list) {
    if (!isObj(h) || !idStr(h.id) || ids.has(h.id)) return 'Invalid legal hold';
    ids.add(h.id);
    if (typeof h.name !== 'string' || !h.name.trim() || h.name.length > 200) return 'Invalid legal hold name';
    if (!optStr(h.note, 5000) || !optStr(h.createdBy, 80)) return 'Invalid legal hold';
    if (typeof h.active !== 'boolean') return 'Invalid legal hold';
    if (!strList(h.itemIds, 20000) || !strList(h.spaces, 1000)) return 'Invalid legal hold';
    if (!optNum(h.createdAt) || !optNum(h.releasedAt)) return 'Invalid legal hold';
  }
  return null;
}

/** Share-link password digest: only the parameters the browser really uses (so it can't be made to cost minutes). */
export function linkSecretProblem(h) {
  if (h == null || (isObj(h) && h.alg === 'hidden')) return null;
  if (!isObj(h) || h.alg !== 'pbkdf2-sha256') return 'Invalid link password';
  if (!Number.isInteger(h.iter) || h.iter < 10000 || h.iter > 1000000) return 'Invalid link password';
  if (!str(h.salt, 200) || !str(h.hash, 200)) return 'Invalid link password';
  return null;
}

/**
 * A file's type (MIME) as it may be stored and sent back in a Content-Type header: "type/subtype" with optional
 * parameters, nothing else (no control characters or line breaks, which Node refuses in a header, failing every
 * download of the file). Anything else is stored and served as application/octet-stream.
 */
// type/subtype, then any "; name=value" parameters (value a token, or a quoted string of printable ASCII).
const MIME_RE = /^[\w!#$%&'*+.^`|~-]+\/[\w!#$%&'*+.^`|~-]+(\s*;\s*[\w!#$%&'*+.^`|~-]+=([\w!#$%&'*+.^`|~-]+|"[ !#-[\]-~]*"))*$/;
export function safeMime(v) {
  const s = typeof v === 'string' ? v.trim() : '';
  return s && s.length <= 200 && MIME_RE.test(s) ? s : 'application/octet-stream';
}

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
  }
  return null;
}

/** One field of an item as a browser sets it. */
export function itemFieldProblem(f, v) {
  if (v === undefined) return null;
  if (f === 'sharedWith') return shareProblem(v);
  if (f === 'lock') return v === null || (isObj(v) && str(v.by, 80)) ? null : 'Invalid lock';
  if (f === 'link' || f === 'meta') return v === null || isObj(v) ? null : `Invalid ${f}`;
  if (ARRAY_FIELDS.has(f)) return Array.isArray(v) && v.every((x) => x === null || typeof x !== 'function') ? null : `${f} must be a list`;
  if (STRING_FIELDS[f]) return v === null || str(v, STRING_FIELDS[f]) ? null : `Invalid ${f}`;
  if (f === 'parentId') return v === null || str(v, 120) ? null : 'Invalid folder';
  if (f === 'space') return str(v, 80) ? null : 'Invalid space';
  if (f === 'html' || f === 'content') return v === null || typeof v === 'string' ? null : `Invalid ${f}`;
  if (f === 'book' || f === 'deck') return v === null || isObj(v) ? null : `Invalid ${f}`;
  if (f === 'size' || f === 'version') return optNum(v) ? null : `Invalid ${f}`;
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

/** A team entry (list collection 'teams'). */
export function teamProblem(t) {
  if (!isObj(t)) return 'Invalid team';
  if (!str(t.name ?? '', 200)) return 'Invalid team name';
  if (!Array.isArray(t.members)) return 'Team members must be a list';
  if (t.members.length > 5000) return 'Too many team members';
  for (const m of t.members) {
    if (!isObj(m) || !str(m.userId, 80) || !m.userId) return 'Invalid team member';
    if (typeof m.role !== 'string' || !TEAM_ROLES.has(m.role.toLowerCase())) return 'Unknown team role';
    if (!optNum(m.expires)) return 'Invalid member expiry';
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

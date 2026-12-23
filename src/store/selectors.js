// Pure helpers that derive information from store state.
import { t, currentLocale } from '../i18n/core.js';
import { labelName, localizeDataTemplate, optionLabel } from '../data/builtinText.js';

export const itemList = (state) => Object.values(state.items);

/**
 * Cache a whole-workspace scan until the items change (each change makes a new items object). The sidebar and
 * top bar ask for these on every render; with thousands of files, scanning each time made every click slow.
 */
const perItems = (fn) => {
  const cache = new WeakMap(); // items -> Map(key -> value)
  return (state, ...args) => {
    let m = cache.get(state.items);
    if (!m) { m = new Map(); cache.set(state.items, m); }
    const key = `${state.meId}|${args.join('|')}`;
    if (!m.has(key)) m.set(key, fn(state, ...args));
    return m.get(key);
  };
};

/** Is the item (or any ancestor) in the trash? */
export function isTrashedDeep(items, id) {
  let cur = items[id];
  let guard = 0;
  while (cur && guard++ < 100) {
    if (cur.trashed) return true;
    cur = cur.parentId ? items[cur.parentId] : null;
  }
  return false;
}


/**
 * Items that aren't in Trash, neither themselves nor through a folder above them: the same as filtering with
 * isTrashedDeep, worked out once per items object (each ancestor chain is walked once, not once per item).
 */
const aliveCache = new WeakMap();
export function aliveItems(items) {
  let list = aliveCache.get(items);
  if (list) return list;
  const dead = new Map(); // id -> in Trash (itself or an ancestor)
  const deadOf = (id) => {
    const path = [];
    let cur = items[id];
    let res = false;
    while (cur) {
      if (dead.has(cur.id)) { res = dead.get(cur.id); break; }
      if (path.length >= 100) return isTrashedDeep(items, id); // very deep or a loop: the plain walk decides
      path.push(cur.id);
      if (cur.trashed) { res = true; break; }
      cur = cur.parentId ? items[cur.parentId] : null;
    }
    for (const p of path) dead.set(p, res);
    return res;
  };
  list = Object.values(items).filter((i) => !deadOf(i.id));
  aliveCache.set(items, list);
  return list;
}

/** Direct children of a folder (or of a space's top level) that aren't in Trash. Uses the parent -> children index. */
export function childrenOf(state, parentId, space) {
  const pid = parentId || null;
  const out = [];
  for (const id of childIndex(state.items).get(pid) || []) {
    const i = state.items[id];
    if (i && !i.trashed && i.parentId === pid && (parentId ? true : i.space === space)) out.push(i);
  }
  return out;
}

export function ancestors(items, id) {
  const out = [];
  let cur = items[id];
  let guard = 0;
  while (cur && cur.parentId && guard++ < 100) {
    cur = items[cur.parentId];
    if (cur) out.unshift(cur);
  }
  return out;
}

/**
 * parentId -> child ids, built once per items object (state updates replace the object, so the cache
 * can't go stale). Makes folder walks O(descendants) instead of O(all items x descendants).
 */
const childIndexCache = new WeakMap();
export function childIndex(items) {
  let idx = childIndexCache.get(items);
  if (!idx) {
    idx = new Map();
    for (const it of Object.values(items)) {
      const k = it.parentId ?? null;
      const list = idx.get(k);
      if (list) list.push(it.id); else idx.set(k, [it.id]);
    }
    childIndexCache.set(items, idx);
  }
  return idx;
}

/**
 * The server changes its items object in place and keeps its own parent -> children index up to date; it hands
 * that index over here so the folder walks above use it instead of a stale cached copy.
 */
export function adoptChildIndex(items, idx) { childIndexCache.set(items, idx); }

/** Ids of an item's direct children (trashed ones included). */
export const childIds = (items, id) => childIndex(items).get(id) || [];

export function descendantIds(items, id) {
  const idx = childIndex(items);
  const out = [];
  const stack = [id];
  while (stack.length) {
    const kids = idx.get(stack.pop());
    if (!kids) continue;
    for (const k of kids) { out.push(k); stack.push(k); }
  }
  return out;
}

/** Descendants that aren't in Trash, skipping everything inside a trashed subfolder too. */
export function liveDescendantIds(items, id) {
  const idx = childIndex(items);
  const out = [];
  const stack = [id];
  while (stack.length) {
    for (const k of idx.get(stack.pop()) || []) {
      if (items[k].trashed) continue;
      out.push(k);
      stack.push(k);
    }
  }
  return out;
}

export function folderSize(items, id) {
  return liveDescendantIds(items, id).reduce((s, cid) => s + (items[cid].type === 'file' ? items[cid].size : 0), 0);
}

export function itemCount(items, id) {
  let n = 0;
  for (const c of childIds(items, id)) if (!items[c].trashed) n++;
  return n;
}

/** Route path for opening a folder. */
export function folderRoute(item) {
  if (!item) return '/folders';
  if (item.space && item.space.startsWith('t')) return `/team-folders/${item.space}/${item.id}`;
  return `/folders/${item.id}`;
}

/** Route of the folder that contains an item (its parent folder, or its space root). */
export function parentRoute(state, item) {
  const parent = item?.parentId ? state.items[item.parentId] : null;
  if (parent && accessOf(state, parent) !== 'none') return folderRoute(parent);
  return spaceRoute(item?.space);
}

/**
 * Items in Trash that the current user should see (matches the Trash page): what they deleted, what was deleted
 * from their own My Folders, and what was deleted from a team folder they can edit (so a teammate's mistake can be
 * undone by any member, not only by the person who made it).
 */
export const trashedForMe = perItems((state) => {
  const teamEditor = new Map();
  const canEditTeam = (space) => {
    if (!teamEditor.has(space)) { const r = teamRoleOf(state, space); teamEditor.set(space, !!r && r !== 'viewer'); }
    return teamEditor.get(space);
  };
  return Object.values(state.items).filter((i) => i.trashed && (
    i.trashedBy === state.meId
    || (i.space === 'my' && (!i.ownerId || i.ownerId === state.meId))
    || ((i.space || '').startsWith('t') && canEditTeam(i.space))));
});

/** Can the current user see this item at all? */
export const canSee = (state, item) => accessOf(state, item) !== 'none';

export function spaceRoute(space) {
  if (space && space.startsWith('t')) return `/team-folders/${space}`;
  if (space === 'user') return '/shared-with-me';
  return '/folders';
}

/** Display name of a space, in the active language. */
export function spaceLabel(state, space) {
  if (space === 'my') return t('My Folders');
  if (space === 'user') return t('Shared with Me');
  return state.teams.find((tm) => tm.id === space)?.name || t('Team Folder');
}

/**
 * Where a file request's uploads land: a folder, or the top level of My Folders or a team folder (folderId null,
 * `space` set). { folderId, space, name, label, route }, or null when it's gone (folder deleted or in Trash, team removed).
 */
export function requestTarget(state, r) {
  if (!r) return null;
  if (r.folderId) {
    const f = state.items[r.folderId];
    if (!f || f.type !== 'folder' || isTrashedDeep(state.items, f.id)) return null;
    return { folderId: f.id, space: f.space, name: f.name, label: `${locationOf(state, f)} / ${f.name}`, route: folderRoute(f) };
  }
  const space = r.space;
  if (space !== 'my' && !(typeof space === 'string' && space.startsWith('t') && state.teams.some((tm) => tm.id === space))) return null;
  const name = spaceLabel(state, space);
  return { folderId: null, space, name, label: name, route: spaceRoute(space) };
}

/** Human readable location path, e.g. "My Folders / Projects / Client Portal" */
export function locationOf(state, item) {
  const chain = ancestors(state.items, item.id).map((a) => a.name);
  return [spaceLabel(state, item.space), ...chain].join(' / ');
}

/** A share or team membership whose access-expiration date (if any) hasn't passed. */
export const shareActive = (s, now = Date.now()) => !s?.expires || s.expires > now;

/**
 * Effective sharing entries on the item, including those inherited from ancestors.
 * Shares past their expiration date grant nothing and are left out unless includeExpired is set.
 */
export function effectiveShares(items, id, { includeExpired = false } = {}) {
  const chain = [...ancestors(items, id), items[id]].filter(Boolean);
  const map = new Map();
  for (const node of chain) {
    for (const s of Array.isArray(node.sharedWith) ? node.sharedWith : []) {
      if (!s || typeof s !== 'object') continue; // a malformed entry never grants (or breaks) anything
      if (!includeExpired && !shareActive(s)) continue;
      map.set(s.userId, { ...s, inheritedFrom: node.id !== id ? node.name : null });
    }
  }
  return [...map.values()];
}

/** A user's role in a team folder ('admin'|'organizer'|'editor'|'viewer'), or null when not a member or expired. */
export function teamRoleOf(state, teamId, userId = state.meId) {
  const members = state.teams.find((t) => t.id === teamId)?.members;
  const m = Array.isArray(members) ? members.find((x) => x && x.userId === userId) : null;
  return m && shareActive(m) && typeof m.role === 'string' ? m.role.toLowerCase() : null;
}

/** Can the current user download this item? (any access, unless viewers are restricted by policy) */
export function canDownload(state, item) {
  const a = accessOf(state, item);
  if (a === 'none') return false;
  return !(state.org.policies.downloadRestriction && a === 'viewer');
}

/** Access level of the current user on an item. owner|admin|organizer|editor|commenter|viewer|none */
export function accessOf(state, item) {
  if (!item) return 'none';
  const me = state.meId;
  if (item.space && item.space.startsWith('t')) {
    // Team members get their team role. Someone outside the team gets what a file or folder was shared with them as
    // (viewer, commenter or editor: never a team role, so they can't manage it or share it on).
    const role = teamRoleOf(state, item.space, me);
    if (role) return role;
    const share = effectiveShares(state.items, item.id).find((s) => s.userId === me);
    return share && share.role !== 'none' ? share.role : 'none';
  }
  if (item.ownerId === me && item.space === 'my') return 'owner';
  // Something a collaborator added inside one of your folders is still in your folders: you own it too.
  if (item.space === 'my' && item.parentId && ancestors(state.items, item.id)[0]?.ownerId === me) return 'owner';
  const share = effectiveShares(state.items, item.id).find((s) => s.userId === me);
  return share ? share.role : item.ownerId === me ? 'owner' : 'none';
}

/**
 * Everyone with any access to an item: the user ids u for which accessOf({ ...state, meId: u }, item) !== 'none'.
 * Keep the two in step (tests/unit/audience.test.js compares them on random workspaces).
 */
export function audienceOf(state, item, now = Date.now()) {
  const out = new Set();
  if (!item) return out;
  if (item.space && item.space.startsWith('t')) {
    const members = state.teams.find((t) => t.id === item.space)?.members;
    for (const m of Array.isArray(members) ? members : []) if (m && typeof m.role === 'string' && shareActive(m, now)) out.add(m.userId);
  } else {
    if (item.ownerId) out.add(item.ownerId);
  }
  const chain = ancestors(state.items, item.id);
  if (item.space === 'my' && item.parentId && chain[0]?.ownerId) out.add(chain[0].ownerId);
  // Same walk as effectiveShares: a share further down the chain replaces one above it.
  const roles = new Map();
  for (const node of [...chain, state.items[item.id]]) {
    for (const s of Array.isArray(node?.sharedWith) ? node.sharedWith : []) if (s && typeof s === 'object' && shareActive(s, now)) roles.set(s.userId, s.role);
  }
  for (const [u, role] of roles) if (u != null && role !== 'none') out.add(u);
  return out;
}

/**
 * The signed-in person is an outside guest (role Guest). Guests have no My Folders of their own and can't share
 * (people or links); in what is shared with them they work at their role. The server has the same rules
 * (lib/workspace.js canWriteTo, guestShareProblem).
 */
export const isGuestMe = (state) => state.users?.find((u) => u.id === state.meId)?.role === 'Guest';
/** In the current user's own My Folders (at the top or further down). */
export const inMyOwnFolders = (state, item) => !!item && item.space === 'my'
  && ((item.parentId ? ancestors(state.items, item.id)[0]?.ownerId : item.ownerId) ?? state.meId) === state.meId;
/** A guest who still has things in My Folders from before guests lost it (they can open and delete them, not add). */
export const guestKeepsMyFolders = (state) => isGuestMe(state) && Object.values(state.items).some((i) => i.space === 'my' && !i.parentId && !i.trashed && i.ownerId === state.meId);

export const canEdit = (access) => ['owner', 'admin', 'organizer', 'editor'].includes(access);
export const canManage = (access) => ['owner', 'admin', 'organizer'].includes(access);
export const canCommentAccess = (access) => canEdit(access) || access === 'commenter';
/**
 * Made this item and still looks after it (sharing, links, deleting for good), like a manager. In a team folder
 * the current team role decides: only while the maker may still edit there (a member made a viewer or commenter,
 * or taken off the team, no longer manages what they made). The server applies the same rule (lib/workspace.js).
 */
export const ownsToManage = (state, item, userId = state.meId) => !!item && item.ownerId != null && item.ownerId === userId
  && (!(typeof item.space === 'string' && item.space.startsWith('t')) || canEdit(teamRoleOf(state, item.space, userId) || 'none'));

// ---- Collaboration: locks, comments, versions ----

/** The file is checked out by someone other than the current user. */
export const lockedByOther = (state, item) => !!(item?.lock && item.lock.by !== state.meId);

/** First item at or inside this one that someone else has checked out (moving/deleting the folder would take it along). */
export const lockedInside = (state, id) => {
  const it = state.items[id];
  if (lockedByOther(state, it)) return it;
  if (it?.type !== 'folder') return null;
  for (const d of descendantIds(state.items, id)) if (lockedByOther(state, state.items[d])) return state.items[d];
  return null;
};

/**
 * What stops the current user from deleting a team folder with everything in it: { held, locked, lockedBy }. held:
 * items under a legal hold (one more when a hold covers the whole team folder); locked: files someone else has
 * checked out, lockedBy: their names. The server applies the same rules (lib/workspace.js teamDeleteProblem).
 */
export function teamDeleteBlock(state, teamId) {
  const inTeam = Object.values(state.items).filter((v) => v.space === teamId);
  const held = inTeam.filter((v) => holdOn(state, v.id)).length + (activeHolds(state).some((h) => h.spaces?.includes(teamId)) ? 1 : 0);
  const locked = inTeam.filter((v) => lockedByOther(state, v));
  const lockedBy = [...new Set(locked.map((v) => state.users.find((u) => u.id === v.lock.by)?.name || ''))].filter(Boolean);
  return { held, locked: locked.length, lockedBy };
}

/** Can the current user change this item (edit access and not locked by someone else)? */
export const canModify = (state, item) => canEdit(accessOf(state, item)) && !lockedByOther(state, item);

/** Can the current user remove someone else's lock (file manager or org admin)? */
export function canForceUnlock(state, item) {
  if (!item?.lock) return false;
  if (item.lock.by === state.meId) return true;
  const me = state.users.find((u) => u.id === state.meId);
  return me?.role === 'Admin' || canManage(accessOf(state, item));
}

export const openCommentCount = (item) => (item?.comments || []).filter((c) => !c.parentId && !c.resolved).length;

/** Current version number of a file (1 when it has never been revised). */
export const versionNo = (item) => item?.version || 1;

// ---- Legal hold ----

/**
 * The legal holds in force. Read defensively: a hold saved in a bad shape (not a list, a hold that isn't an object,
 * item ids or spaces that aren't lists) must never make the checks that use it throw (on the server that would stop
 * Trash retention, deletes and every save of the item). Malformed lists of a hold are read as lists of their strings.
 */
const holdList = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : typeof v === 'string' && v ? [v] : []);
export const activeHolds = (state) => {
  const list = state.org?.legalHolds;
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const h of list) {
    if (!h || typeof h !== 'object' || !h.active) continue;
    out.push(Array.isArray(h.itemIds) && Array.isArray(h.spaces) && h.itemIds.every((x) => typeof x === 'string') && h.spaces.every((x) => typeof x === 'string')
      ? h : { ...h, itemIds: holdList(h.itemIds), spaces: holdList(h.spaces) });
  }
  return out;
};

/** The active hold that covers an item directly, through a parent folder, or through its whole space. */
export function holdOn(state, id) {
  const it = state.items[id];
  if (!it) return null;
  const chain = new Set([id, ...ancestors(state.items, id).map((a) => a.id)]);
  return activeHolds(state).find((h) => h.spaces?.includes(it.space) || h.itemIds?.some((x) => chain.has(x))) || null;
}

/** Permanently deleting this item would destroy held data (the item, a parent, or anything inside it is held). */
export function blocksPermanentDelete(state, id) {
  if (holdOn(state, id)) return true;
  const held = new Set(activeHolds(state).flatMap((h) => h.itemIds || []));
  return held.size > 0 && descendantIds(state.items, id).some((d) => held.has(d));
}

// ---- Shortcuts ----

/** The item a shortcut points to, or null when it was deleted, trashed or you can't see it. */
export function shortcutTarget(state, item) {
  if (item?.type !== 'shortcut') return null;
  const t = state.items[item.target];
  if (!t || isTrashedDeep(state.items, t.id) || accessOf(state, t) === 'none') return null;
  return t;
}

/** For shortcuts, the target (or null if broken); otherwise the item itself. */
export const resolveItem = (state, item) => (item?.type === 'shortcut' ? shortcutTarget(state, item) : item);

// ---- Organization: labels, custom fields, pins ----

/** Label objects on an item, in org label order (unknown/deleted ids are skipped). */
export function labelsOf(state, item) {
  const ids = item?.labels || [];
  if (!ids.length) return [];
  return (state.org.labels || []).filter((l) => ids.includes(l.id));
}

export const templateOf = (state, item) => (item?.meta ? (state.org.dataTemplates || []).find((t) => t.id === item.meta.templateId) || null : null);

/** Display string for one custom-field value. */
export function formatFieldValue(field, value) {
  if (value === '' || value == null) return '';
  if (field.type === 'number') return Number(value).toLocaleString(currentLocale(), { maximumFractionDigits: 2 });
  if (field.type === 'date') {
    const d = new Date(`${value}T00:00:00`);
    return Number.isNaN(d.getTime()) ? String(value) : d.toLocaleDateString(currentLocale(), { year: 'numeric', month: 'short', day: 'numeric' });
  }
  if (field.type === 'select') return String(optionLabel(field, value)); // a built-in option in the app's language
  return String(value);
}

/** Searchable text from an item's labels and custom field values. */
export function organizeText(state, item) {
  // Starter labels and templates are found by their stored English names and by the names shown in the app's language.
  const parts = labelsOf(state, item).flatMap((l) => [l.name, labelName(l)]);
  const tpl = templateOf(state, item);
  if (tpl) {
    const shown = localizeDataTemplate(tpl);
    parts.push(tpl.name, shown.name);
    for (const f of shown.fields) {
      const v = item.meta.values?.[f.id];
      if (v !== '' && v != null) parts.push(String(v), String(optionLabel(f, v)));
    }
  }
  return parts.join(' ').toLowerCase();
}

export const isPinned = (state, id) => (state.settings.pinned || []).includes(id);

/**
 * People who can see the item (for @mentions, presence, task assignees and approvers): exactly those accessOf()
 * gives access (audienceOf) — team members, people it or a folder above it is shared with (in a team folder too),
 * and the owner of the My Folders it sits in. The server checks assignees and approvers the same way.
 */
export function peopleWithAccess(state, item) {
  if (!item) return [];
  const ids = audienceOf(state, item);
  return state.users.filter((u) => ids.has(u.id));
}

const isTeamSpace = (space) => String(space || '').startsWith('t');
/**
 * Does this file count toward my My Folders storage? As the server counts it: every file I own outside team folders,
 * also the ones I added to folders other people shared with me (space 'user' here), and not files others added to
 * my folders (those count for them).
 */
export const countsForMe = (state, i) => i.type === 'file' && i.ownerId === state.meId && !isTeamSpace(i.space);

/** Bytes per team folder, and of my own files (see countsForMe), from one pass over the items. */
const usageBySpace = perItems((state) => {
  const m = new Map();
  let mine = 0;
  for (const i of Object.values(state.items)) {
    if (i.type !== 'file') continue;
    if (isTeamSpace(i.space)) m.set(i.space, (m.get(i.space) || 0) + (i.size || 0));
    else if (i.ownerId === state.meId) mine += i.size || 0;
  }
  m.set('my', mine);
  return m;
});
/**
 * Server mode: the figures the server counts quotas with (state.storage, see Workspace.storageOf), so the meter and
 * the checks here agree with what the server accepts. They also count what I can't see here (my files in folders
 * no longer shared with me, my presentation media). Without them (browser-only demo, or before they arrive) the
 * files here are counted.
 */
const serverStorage = (state) => (state.storage && Number.isFinite(state.storage.used) ? state.storage : null);
export const teamUsage = (state, teamId) => {
  const n = serverStorage(state)?.teams?.[teamId];
  return Number.isFinite(n) ? n : usageBySpace(state).get(teamId) || 0;
};
export const myUsage = (state) => serverStorage(state)?.used ?? (usageBySpace(state).get('my') || 0);
/** My Folders' limit in bytes (0 or less: no limit). */
export const myQuota = (state) => {
  const q = serverStorage(state)?.quota;
  return Number.isFinite(q) ? q : Number(state.org?.userQuota) || 0;
};

/**
 * Would adding `bytes` to `space` go over its quota? Returns an error message, or null when it fits.
 * Outside team folders the bytes count for the file's owner (`ownerId`, me for a new file), as on the server: my own
 * files use my per-person quota wherever they are, also in folders others shared with me. Someone else's file (a
 * replacement of it) counts for them, whose usage isn't known here. Team folders use the team's quota.
 */
export function quotaError(state, space, bytes, ownerId = state.meId) {
  if (!bytes) return null;
  if (isTeamSpace(space)) {
    const team = state.teams.find((x) => x.id === space);
    if (team?.quota && teamUsage(state, space) + bytes > team.quota) return t('Not enough storage space in {name}', { name: team.name });
    // A team folder I made as a member counts against my own limit too (chargedTo, see Workspace.checkQuota).
    const quota = myQuota(state);
    if (team?.chargedTo && team.chargedTo === state.meId && quota > 0 && myUsage(state) + bytes > quota) return t('Not enough storage space in My Folders');
  } else if ((space === 'my' || space === 'user' || !space) && ownerId === state.meId) {
    const quota = myQuota(state);
    if (quota > 0 && myUsage(state) + bytes > quota) return t('Not enough storage space in My Folders');
  }
  return null;
}

export function usageByCategory(state, filterFn) {
  const out = {};
  for (const i of itemList(state)) {
    if (i.type !== 'file' || !filterFn(i)) continue;
    out[i.ext] = (out[i.ext] || 0) + i.size;
  }
  return out;
}

/**
 * Folders the current user can write into (for pickers): My Folders, each team folder they can edit, and folders
 * other people shared with them as an editor ("Shared with me"). Built from the parent → children index, so it
 * stays quick with many thousands of folders.
 */
export function writableFolders(state) {
  const items = state.items;
  const idx = childIndex(items);
  const res = [];
  const seen = new Set();
  const folderKids = (parentId) => (idx.get(parentId) || []).map((id) => items[id]).filter((i) => i && i.type === 'folder' && !i.trashed).sort((a, b) => a.name.localeCompare(b.name));
  const walk = (list, space, depth, prefix) => {
    for (const k of list) {
      if (seen.has(k.id)) continue;
      seen.add(k.id);
      res.push({ id: k.id, space, name: k.name, depth, path: `${prefix} / ${k.name}` });
      walk(folderKids(k.id), space, depth + 1, `${prefix} / ${k.name}`);
    }
  };
  // My Folders: the top-level folders that are this person's own (others' shared folders are listed further down).
  // Guests have none to add to (isGuestMe): what they kept there from before is skipped, not offered further down.
  const mine = folderKids(null).filter((i) => i.space === 'my' && (!i.ownerId || i.ownerId === state.meId));
  if (isGuestMe(state)) { for (const f of mine) { seen.add(f.id); for (const d of descendantIds(items, f.id)) seen.add(d); } } else {
    res.push({ id: null, space: 'my', name: 'My Folders', depth: 0, path: 'My Folders', root: true });
    walk(mine, 'my', 1, 'My Folders');
  }
  for (const t of state.teams) {
    const role = teamRoleOf(state, t.id);
    if (!role || role === 'viewer') continue;
    res.push({ id: null, space: t.id, name: t.name, depth: 0, path: t.name, root: true, team: true });
    walk(folderKids(null).filter((i) => i.space === t.id), t.id, 1, t.name);
  }
  // Shared with me as an editor: the top folder of each shared branch, then what's inside it.
  const shared = Object.values(items).filter((f) => f.type === 'folder' && !f.trashed && !seen.has(f.id) && f.ownerId !== state.meId
    && !(f.space || '').startsWith('t') && canEdit(accessOf(state, f))
    && !(f.parentId && items[f.parentId] && canEdit(accessOf(state, items[f.parentId]))))
    .sort((a, b) => a.name.localeCompare(b.name));
  for (const f of shared) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    res.push({ id: f.id, space: f.space || 'my', name: f.name, depth: 0, path: `Shared with me / ${f.name}`, shared: true });
    walk(folderKids(f.id), f.space || 'my', 1, `Shared with me / ${f.name}`);
  }
  return res;
}

/**
 * Lower-case names of the non-trashed items in one folder (or space top level) -> how many have it. Worked out
 * once per items object and folder, so naming many files (or re-checking a name as it's typed) doesn't rescan the
 * whole workspace each time. Like the other caches here, it relies on a changed workspace being a new items object.
 */
const EMPTY_NAMES = new Map();
const siblingNameCache = new WeakMap(); // items -> Map(folder key -> Map(name -> count))
function siblingNames(items, parentId, space) {
  let byFolder = siblingNameCache.get(items);
  if (!byFolder) {
    // Every folder at once, in one pass: naming files spread over many folders (a folder upload) then costs one
    // scan of the workspace, not one per folder.
    byFolder = new Map();
    for (const i of Object.values(items)) {
      if (i.trashed) continue;
      const k = i.parentId ? `p:${i.parentId}` : `s:${i.space}`;
      let m = byFolder.get(k);
      if (!m) byFolder.set(k, m = new Map());
      const n = String(i.name).toLowerCase();
      m.set(n, (m.get(n) || 0) + 1);
    }
    siblingNameCache.set(items, byFolder);
  }
  const pid = parentId || null;
  // "Shared with me" top level is not a folder: items there sit in other people's folders that this person can't
  // see (the server hands them over with no parent), so two of them sharing a name don't clash, and nothing here
  // tells us what their real neighbours are called.
  if (!pid && space === 'user') return EMPTY_NAMES;
  return byFolder.get(pid ? `p:${pid}` : `s:${space}`) || EMPTY_NAMES;
}

export function uniqueName(state, name, parentId, space, excludeId) {
  const names = siblingNames(state.items, parentId, space);
  // The item being renamed or moved doesn't clash with itself.
  const ex = excludeId != null ? state.items[excludeId] : null;
  const exName = ex && !ex.trashed && ex.parentId === (parentId || null) && (parentId ? true : ex.space === space) ? ex.name.toLowerCase() : null;
  const siblings = { has: (n) => (names.get(n) || 0) - (n === exName ? 1 : 0) > 0 };
  if (!siblings.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 1;
  while (siblings.has(`${base} (${n})${ext}`.toLowerCase())) n++;
  return `${base} (${n})${ext}`;
}

export function userById(state, id) {
  return state.users.find((u) => u.id === id);
}

/**
 * What a .zip of `list` (files and folders) contains: files [{ it, path }] and empty folders ['Name/', …].
 * A folder's files keep their place under it ("Folder/Sub/file.pdf"); trashed contents are left out. Two
 * entries can't share a path (one would overwrite the other when extracted), so repeats are numbered:
 * "a.pdf", "a (2).pdf".
 */
export function zipPlan(items, list) {
  const files = [];
  const empty = [];
  const pathOf = (id, root) => {
    const chain = ancestors(items, id);
    const from = chain.findIndex((a) => a.id === root.id);
    return [...chain.slice(from).map((a) => a.name), items[id].name].join('/');
  };
  for (const it of list) {
    if (it.type === 'file') { files.push({ it, path: it.name }); continue; }
    const ids = liveDescendantIds(items, it.id);
    if (!ids.length) { empty.push(`${it.name}/`); continue; }
    const hasChild = new Set(ids.map((id) => items[id].parentId));
    for (const id of ids) {
      const d = items[id];
      if (d.type === 'file') files.push({ it: d, path: pathOf(id, it) });
      else if (d.type === 'folder' && !hasChild.has(id)) empty.push(`${pathOf(id, it)}/`); // shortcuts are left out
    }
  }
  const used = new Set();
  for (const f of files) {
    let p = f.path;
    const dot = p.lastIndexOf('.');
    const [stem, ext] = dot > p.lastIndexOf('/') + 1 ? [p.slice(0, dot), p.slice(dot)] : [p, '']; // ".env" stays whole
    for (let n = 2; used.has(p.toLowerCase()); n++) p = `${stem} (${n})${ext}`;
    used.add(p.toLowerCase());
    f.path = p;
  }
  return { files, empty };
}

/**
 * A ?preview=<id> link to a file this person can't reach at all: not sent to them (on a server, a file you can't
 * open isn't in your state) or not shared with them. A file of yours that is in Trash doesn't count (that's "deleted").
 */
export const unreachableFile = (state, id) => !!id && (!state.items[id] || accessOf(state, state.items[id]) === 'none');

/** Pages that show the "doesn't exist or isn't shared with you" page for such a link instead of a toast. */
export const showsFileGate = (pathname) => /^\/(folders|team-folders)(\/|$)/.test(pathname || '');

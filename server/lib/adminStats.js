// Admin Console figures over the whole workspace. Each person's browser only gets the items they can open (admins
// too), so storage, data protection, label and offboarding counts made there would miss everything else. These are
// worked out here instead, from the server's own copy. Only metadata leaves: names, sizes, dates, places, counts,
// never file contents (data protection findings are counts per detector, without the matched values).
import { isTrashedDeep, ancestors, effectiveShares, blocksPermanentDelete } from '../../src/store/selectors.js';
import { getFileType } from '../../src/utils/fileTypes.js';
import { scanText, SEVERITY } from '../../src/dlp/detect.js';

const DAY = 86400000;
export const STALE_DAYS = [30, 90, 180, 365];
const STALE_ROWS = 300;
const DLP_ROWS = 1000;

const arr = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : []);
const isTeamSpace = (space) => typeof space === 'string' && space.startsWith('t');

/** The text the server has for a file (the same as the data protection check in workspace.js reads). */
export function itemText(it) {
  const parts = [it.name];
  if (typeof it.content === 'string') parts.push(it.content);
  if (typeof it.html === 'string') parts.push(it.html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&'));
  if (Array.isArray(it.sheet)) for (const row of it.sheet) if (Array.isArray(row)) parts.push(row.join(' '));
  if (Array.isArray(it.slides)) parts.push(JSON.stringify(it.slides));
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
}

// Findings per stored item (a change replaces the item object, so a stale entry is never read).
const scanCache = new WeakMap();
function findingsOf(it, detectors) {
  const key = JSON.stringify(detectors || {});
  let hit = scanCache.get(it);
  if (!hit || hit.key !== key) { hit = { key, found: scanText(itemText(it), detectors) }; scanCache.set(it, hit); }
  const ignore = (it.dlpIgnoreOf ?? 1) === (it.version || 1) && Array.isArray(it.dlpIgnore) ? it.dlpIgnore : [];
  return hit.found.filter((f) => !ignore.includes(f.id)).map((f) => ({ id: f.id, severity: f.severity, count: f.count }));
}

/** Last time anyone opened or changed a file. */
const lastActivity = (it) => Math.max(Number(it.modifiedAt) || 0, Number(it.lastOpened) || 0, ...Object.values(it.openedBy || {}).map((v) => Number(v) || 0));

/**
 * Everything Admin Console → Users / Storage / Labels / Data protection shows, over every item in the workspace.
 * Bytes are counted the way the storage quotas count them (see Workspace.checkQuota): a person's My Folders hold
 * what they own outside team folders, trash included until it's emptied; a team folder, what's in it.
 */
export function adminStats(ws, now = Date.now()) {
  const items = ws.items;
  const teams = ws.array('teams');
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const userName = (id) => ws.userRows.get(id)?.name || '';
  const bytesOf = (it) => ws.counted.get(it.id) ?? (Number(it.size) || 0);
  const row = (it, extra = {}) => ({
    id: it.id, name: it.name, ext: it.ext || '', type: it.type, ownerId: it.ownerId || null, ownerName: userName(it.ownerId),
    space: isTeamSpace(it.space) ? it.space : 'my', spaceName: isTeamSpace(it.space) ? teamName.get(it.space) || '' : '',
    path: ancestors(items, it.id).map((a) => a.name), size: bytesOf(it), modifiedAt: it.modifiedAt || null, ...extra,
  });

  const users = new Map(); // userId -> { my, myTrash, team, files }
  const person = (id) => { let u = users.get(id); if (!u) users.set(id, u = { id, my: 0, myTrash: 0, team: 0, files: 0 }); return u; };
  const teamUse = new Map(); // teamId -> { used (not in trash), stored (what its quota counts) }
  const labels = {}; const templates = {};
  const byType = {};
  let used = 0; let trash = 0; let versions = 0; let stored = 0; let count = 0;
  const live = [];
  for (const it of Object.values(items)) {
    if (!it || typeof it !== 'object') continue;
    for (const l of Array.isArray(it.labels) ? it.labels : []) labels[l] = (labels[l] || 0) + 1;
    if (it.meta?.templateId) templates[it.meta.templateId] = (templates[it.meta.templateId] || 0) + 1;
    if (it.type !== 'file') continue;
    const n = bytesOf(it);
    const trashed = isTrashedDeep(items, it.id);
    stored += n;
    for (const v of arr(it.versions)) versions += Number(v.size) || 0;
    const team = isTeamSpace(it.space);
    if (team) {
      const t = teamUse.get(it.space) || { used: 0, stored: 0 };
      t.stored += n; if (!trashed) t.used += n;
      teamUse.set(it.space, t);
    }
    if (it.ownerId) {
      const u = person(it.ownerId);
      u.files++;
      if (team) u.team += n; else { u.my += n; if (trashed) u.myTrash += n; }
    }
    if (trashed) { trash += n; continue; }
    used += n; count++;
    live.push(it);
    const c = getFileType(it.ext).category;
    byType[c] = (byType[c] || 0) + n;
  }

  // Presentation media count against their uploader's My Folders (see Workspace.refreshMediaUsage).
  for (const [id, n] of ws.mediaUse || []) if (n > 0 && id) { person(id).my += n; stored += n; }

  // Storage over time: today's files by the month they were added (12 months, cumulative).
  const d = new Date(now);
  const growth = Array.from({ length: 12 }, (_, k) => {
    const end = new Date(d.getFullYear(), d.getMonth() - (11 - k) + 1, 1).getTime() - 1;
    return { t: end, value: live.reduce((s, i) => s + (Number(i.createdAt) <= end ? bytesOf(i) : 0), 0) };
  });

  const largest = [...live].sort((a, b) => bytesOf(b) - bytesOf(a)).slice(0, 10).map((it) => row(it));

  const staleCut = Object.fromEntries(STALE_DAYS.map((n) => [n, { n: 0, size: 0 }]));
  const staleAll = [];
  for (const it of live) {
    const last = lastActivity(it);
    const age = now - last;
    if (age < STALE_DAYS[0] * DAY) continue;
    for (const n of STALE_DAYS) if (age >= n * DAY) { staleCut[n].n++; staleCut[n].size += bytesOf(it); }
    staleAll.push([it, last]);
  }
  // Biggest first, the most for each threshold (the console shows the top of whichever one is picked).
  staleAll.sort((a, b) => bytesOf(b[0]) - bytesOf(a[0]));
  const staleRows = new Set();
  for (const n of STALE_DAYS) {
    let k = 0;
    for (const x of staleAll) { if (k >= STALE_ROWS / STALE_DAYS.length) break; if (now - x[1] >= n * DAY) { staleRows.add(x); k++; } }
  }
  const stale = { byDays: staleCut, files: staleAll.filter((x) => staleRows.has(x)).map(([it, last]) => row(it, { lastActivity: last || null })) };

  // Possible duplicates: same size, same name once "(1)"-style copy suffixes are ignored.
  const groups = new Map();
  for (const it of live) {
    const n = bytesOf(it);
    if (!n) continue;
    const key = `${String(it.name).toLowerCase().replace(/ \(\d+\)(?=\.[^.]+$|$)/, '')}|${n}`;
    const g = groups.get(key); if (g) g.push(it); else groups.set(key, [it]);
  }
  const dupeGroups = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => bytesOf(b[0]) * (b.length - 1) - bytesOf(a[0]) * (a.length - 1));
  const dupes = {
    groups: dupeGroups.length,
    waste: dupeGroups.reduce((s, g) => s + bytesOf(g[0]) * (g.length - 1), 0),
    top: dupeGroups.slice(0, 10).map((g) => g.map((it) => row(it))),
  };

  return {
    at: now,
    totals: { used, count, trash, versions, stored, personal: [...users.values()].reduce((s, u) => s + u.my, 0) },
    users: [...users.values()],
    teams: teams.map((t) => ({ id: t.id, used: teamUse.get(t.id)?.used || 0, stored: ws.usage.get(t.id) ?? teamUse.get(t.id)?.stored ?? 0 })),
    types: Object.entries(byType).map(([id, size]) => ({ id, size })).sort((a, b) => b.size - a.size),
    growth, largest, stale, dupes, labels, templates,
    retention: retentionCounts(ws, now),
    dlp: dlpFindings(ws, live, row, now),
  };
}

/** The Trash retention choices Admin Console → Retention offers (in days), besides the current one. */
export const RETENTION_DAYS = [30, 60, 90, 180, 365];
/**
 * For each retention choice: how many Trash items the server's cleanup would delete ({ due }) and keep for a legal
 * hold ({ held }), over everyone's Trash, counted the way Workspace.purgeTrash picks them (an item trashed with its
 * folder goes with the folder and isn't counted again).
 */
export function retentionCounts(ws, now = Date.now()) {
  const current = Number(ws.org?.policies?.trashRetentionDays) || 0;
  const days = [...new Set([...RETENTION_DAYS, ...(current > 0 ? [current] : [])])];
  const S = ws.stateFor ? ws.stateFor(null) : { items: ws.items, teams: ws.array ? ws.array('teams') : [], users: [], org: ws.org || {}, meId: null };
  const trashed = Object.values(ws.items).filter((it) => it?.trashed && Number(it.trashedAt) > 0 && !(it.parentId && isTrashedDeep(ws.items, it.parentId)))
    .map((it) => [Number(it.trashedAt), blocksPermanentDelete(S, it.id)]);
  return Object.fromEntries(days.map((d) => {
    const cutoff = now - d * DAY;
    const old = trashed.filter(([at]) => at < cutoff);
    return [d, { due: old.filter(([, held]) => !held).length, held: old.filter(([, held]) => held).length }];
  }));
}

/** Files holding sensitive data (the server's text of them), with how each is exposed; null while the policy is off. */
function dlpFindings(ws, live, row, now) {
  const p = ws.org?.policies?.dlp;
  if (!p?.enabled) return null;
  const domain = String(ws.org?.domain || '').toLowerCase();
  const linkOn = (l) => !!(l?.enabled && l.access === 'anyone' && !(l.expires && l.expires < now));
  const external = (userId) => { const e = String(ws.userRows.get(userId)?.email || '').toLowerCase(); return !!domain && !!e && e.split('@')[1] !== domain; };
  const out = [];
  for (const it of live) {
    const findings = findingsOf(it, p.detectors);
    if (!findings.length) continue;
    const sev = findings.reduce((best, f) => (!best || SEVERITY[f.severity].rank > SEVERITY[best].rank ? f.severity : best), null);
    const sources = [it, ...ancestors(ws.items, it.id)].filter((a) => a && linkOn(a.link));
    const ext = effectiveShares(ws.items, it.id).map((s) => s.userId).filter(external);
    out.push(row(it, { severity: sev, findings, exposure: { publicLink: sources.length > 0, linkSources: sources.map((s) => ({ id: s.id, name: s.name })), external: ext } }));
  }
  out.sort((a, b) => SEVERITY[b.severity].rank - SEVERITY[a.severity].rank || Number(b.exposure.publicLink) - Number(a.exposure.publicLink));
  return { files: out.slice(0, DLP_ROWS), total: out.length };
}

/**
 * What an offboarding would hand over that only the server knows in full: everything the person owns (the server
 * moves all of it, including files no admin can open), and what's shared with them.
 */
export function offboardSummary(ws, userId) {
  const owned = [...(ws.ownedBy.get(userId) || [])].map((id) => ws.items[id]).filter(Boolean);
  const ids = new Set(owned.map((i) => i.id));
  const files = owned.filter((i) => i.type === 'file');
  return {
    owned: owned.length,
    files: files.length,
    folders: owned.length - files.length,
    size: files.reduce((s, i) => s + (ws.counted.get(i.id) ?? (Number(i.size) || 0)), 0),
    // The folders and spaces their top-level items are in (My Folders' top level is one place, however many files).
    places: new Set(owned.filter((i) => !i.parentId || !ids.has(i.parentId)).map((i) => (i.parentId ? `d:${i.parentId}` : `s:${i.space}`))).size,
    personal: owned.filter((i) => !isTeamSpace(i.space)).length,
    sharedWithThem: [...(ws.sharedTo.get(userId) || [])].filter((id) => ws.items[id]).length,
    locks: Object.values(ws.items).filter((i) => i?.lock?.by === userId).length,
  };
}

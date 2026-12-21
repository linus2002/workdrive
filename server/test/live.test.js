// Live updates: after any sequence of changes, what each connected person has (their first snapshot plus every
// delta sent since) must equal a fresh snapshot. Random changes from random people, checked after every batch.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../lib/db.js';
import { Workspace } from '../lib/workspace.js';
import { hashValue, applyChanges } from '../../src/data/sync/core.js';

const USERS = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'];

function setup(seed) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-live-'));
  const db = openDb(path.join(dir, 'workdrive.db'));
  USERS.forEach((id, i) => db.insertUser({ id, email: `${id}@example.com`, name: id.toUpperCase(), role: i === 0 ? 'Admin' : 'Member', status: 'active', passwordHash: 'x', createdAt: i, profile: {} }));
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  db.putEntity('teams', 't1', 0, { id: 't1', name: 'One', ownerId: 'u1', members: [{ userId: 'u1', role: 'Admin' }, { userId: 'u2', role: 'Editor' }, { userId: 'u3', role: 'Viewer' }] });
  db.putEntity('teams', 't2', 1, { id: 't2', name: 'Two', ownerId: 'u1', members: [{ userId: 'u1', role: 'Admin' }, { userId: 'u4', role: 'Editor' }] });
  const ids = [];
  for (let i = 0; i < 30; i++) {
    const parent = ids.length && rnd() < 0.6 ? pick(ids) : null;
    const pIt = parent ? JSON.parse(db.entities().find((r) => r.id === parent).data ? JSON.stringify(db.entities().find((r) => r.id === parent).data) : '{}') : null;
    const space = pIt?.space || pick(['my', 'my', 't1', 't2']);
    const it = { id: `i${i}`, type: rnd() < 0.4 ? 'folder' : 'file', name: `Item ${i}`, parentId: parent && pIt?.type === 'folder' ? parent : null, space, ownerId: pIt?.ownerId || pick(USERS), sharedWith: rnd() < 0.25 ? [{ userId: pick(USERS), role: pick(['viewer', 'editor']) }] : [], description: '', comments: [], favoriteBy: {}, openedBy: {} };
    if (!it.parentId) it.space = space;
    db.putEntity('items', it.id, 0, it);
    ids.push(it.id);
  }
  return { dir, db, ws: new Workspace(db), rnd, pick };
}

/** A random operation by `u`, built from what u currently sees (like the app would). */
function randomOps(ws, view, u, rnd, pick, n) {
  const mine = Object.values(view.items);
  const all = Object.values(ws.items);
  const r = rnd();
  const patch = (it, set) => ({ c: 'items', id: it.id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(it[k])])) });
  if (r < 0.2 && mine.length) return [patch(pick(mine), { name: `Renamed ${n}` })];
  if (r < 0.35 && mine.length) { const it = pick(mine); return [patch(it, { sharedWith: rnd() < 0.3 ? [] : [...(it.sharedWith || []).slice(0, 1), { userId: pick(USERS), role: pick(['viewer', 'editor']) }] })]; }
  if (r < 0.48 && mine.length) { const it = pick(mine); const target = pick([null, ...mine.filter((x) => x.type === 'folder' && x.id !== it.id).map((x) => x.id)]); return [patch(it, target ? { parentId: target } : { parentId: null, space: pick(['my', 't1', 't2']) })]; }
  if (r < 0.58) {
    const parent = rnd() < 0.6 ? pick([null, ...mine.filter((x) => x.type === 'folder').map((x) => x.id)]) : null;
    return [{ c: 'items', id: `n${n}`, op: 'put', v: { id: `n${n}`, type: pick(['file', 'folder']), name: `New ${n}`, parentId: parent, space: pick(['my', 't1', 't2']), ownerId: u, sharedWith: [], description: '', comments: [] } }];
  }
  if (r < 0.64 && mine.length) return [{ c: 'items', id: pick(mine).id, op: 'del', base: '' }];
  if (r < 0.7 && mine.length) { const it = pick(mine); return [patch(it, { comments: [...(it.comments || []), { id: `c${n}`, userId: u, text: `hi @U${pick(USERS).slice(1)}`, mentions: [pick(USERS)], at: n }] })]; }
  if (r < 0.78) {
    const t = view.teams[Math.floor(rnd() * view.teams.length)];
    if (!t) return [];
    const members = rnd() < 0.5 ? t.members.filter(() => rnd() < 0.7) : [...t.members.filter((m) => m.userId !== 'x'), { userId: pick(USERS), role: pick(['Editor', 'Viewer']) }];
    const dedup = [...new Map(members.map((m) => [m.userId, m])).values()];
    return [{ c: 'teams', id: t.id, op: 'patch', set: { members: dedup }, base: { members: hashValue(t.members) } }];
  }
  if (r < 0.84 && all.length) return [{ c: 'tasks', id: `k${n}`, op: 'put', v: { id: `k${n}`, title: `Task ${n}`, itemId: pick(all).id, assigneeId: pick(USERS) }, pos: 'front' }];
  if (r < 0.88 && all.length) return [{ c: 'audit', id: `a${n}`, op: 'put', v: { id: `a${n}`, action: 'File downloaded', itemId: pick(all).id, at: n }, pos: 'front' }];
  if (r < 0.92 && u === 'u1') { const target = pick(USERS.slice(1)); const cur = view.users.find((x) => x.id === target); return [{ c: 'users', id: target, op: 'patch', set: { role: cur.role === 'Admin' ? 'Member' : 'Admin' }, base: { role: hashValue(cur.role) } }]; }
  if (r < 0.96 && mine.length) { const it = pick(mine); return [patch(it, { favorite: !it.favorite })]; }
  return [{ c: 'prefs', id: u, op: 'patch', set: { recentSearches: [`q${n}`] } }];
}

// Stable JSON for comparing states: keys sorted (the server builds some JSON by hand), and list order ignored
// for entries that became visible later.
const sortKeys = (v) => (Array.isArray(v) ? v.map(sortKeys) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])])) : v);
const norm = (st) => {
  const out = { items: {}, org: st.org, settings: st.settings, recentSearches: st.recentSearches };
  for (const id of Object.keys(st.items).sort()) out.items[id] = st.items[id];
  for (const c of ['users', 'teams', 'notifications', 'audit', 'journal', 'tasks', 'approvals', 'signRequests', 'fileRequests']) {
    out[c] = [...(st[c] || [])].sort((a, b) => (a.id < b.id ? -1 : 1));
  }
  return JSON.stringify(sortKeys(out));
};

describe('live updates', () => {
  for (const seed of (process.env.LIVE_SEEDS || '1,2,3,4,5,6').split(',').map(Number)) {
    test(`random changes reach exactly the right people (run ${seed})`, () => {
      const { dir, db, ws, rnd, pick } = setup(seed);
      const connected = new Set(USERS);
      const client = new Map(USERS.map((u) => [u, ws.snapshot(u)]));
      ws.drain(connected); // the fresh workspace asks everyone to start over; they just did
      let applied = 0;
      for (let n = 0; n < 400; n++) {
        const batch = [];
        const k = 1 + Math.floor(rnd() * 3);
        for (let j = 0; j < k; j++) {
          const u = pick(USERS.filter((x) => ws.userRows.get(x)));
          const ops = randomOps(ws, client.get(u), u, rnd, pick, `${n}_${j}`);
          if (!ops.length) continue;
          const r = ws.apply(u, ops);
          applied += ops.length - r.rejected.length;
          // The person who made the change applies the server's reply to it, like the app does.
          client.set(u, applyChanges(client.get(u), r.changes));
          batch.push(u);
        }
        const { out, resync } = ws.drain(connected);
        for (const u of USERS) {
          if (resync.has(u)) client.set(u, ws.snapshot(u));
          else client.set(u, applyChanges(client.get(u), out.get(u) || []));
          const want = norm(ws.snapshot(u));
          const got = norm(client.get(u));
          if (want !== got) {
            const w = JSON.parse(want); const g = JSON.parse(got);
            const diff = Object.keys(w).filter((key) => JSON.stringify(w[key]) !== JSON.stringify(g[key]));
            const itemsDiff = diff.includes('items') ? [...new Set([...Object.keys(w.items), ...Object.keys(g.items)])].filter((id) => JSON.stringify(w.items[id]) !== JSON.stringify(g.items[id])).slice(0, 5) : [];
            assert.fail(`step ${n}: ${u}'s live copy differs in ${diff.join(', ')} ${itemsDiff.join(' ')}`);
          }
        }
      }
      assert.ok(applied > 300, `only ${applied} changes were accepted`);
      db.close();
      fs.rmSync(dir, { recursive: true, force: true });
    });
  }
});

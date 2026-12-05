// audienceOf (used by the server to send each change only to the people who may see it) must agree exactly with
// accessOf (what the app and the server enforce). Compared on many random workspaces.
import { describe, it, expect } from 'vitest';
import { accessOf, audienceOf } from '../../src/store/selectors';

function randomWorkspace(seed) {
  let s = seed;
  const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const users = ['u1', 'u2', 'u3', 'u4', 'u5', 'u6'];
  const now = Date.now();
  const expiry = () => (rnd() < 0.15 ? { expires: rnd() < 0.5 ? now - 1000 : now + 86400000 } : {});
  const teams = ['t1', 't2'].map((id) => ({ id, members: users.filter(() => rnd() < 0.5).map((userId) => ({ userId, role: pick(['Admin', 'Editor', 'Viewer']), ...expiry() })) }));
  const items = {};
  const ids = [];
  for (let i = 0; i < 40; i++) {
    const id = `i${i}`;
    const parent = ids.length && rnd() < 0.7 ? pick(ids) : null;
    const space = parent ? items[parent].space : pick(['my', 'my', 't1', 't2', undefined]);
    const shares = rnd() < 0.3 ? users.filter(() => rnd() < 0.3).map((userId) => ({ userId, role: pick(['viewer', 'editor', 'commenter']), ...expiry() })) : [];
    items[id] = { id, parentId: rnd() < 0.05 ? 'missing' : parent, space, ownerId: pick(users), sharedWith: shares };
    ids.push(id);
  }
  return { items, teams, users };
}

describe('audienceOf', () => {
  it('matches accessOf for every user and item on random workspaces', () => {
    // One assertion at the end (72,000 separate expect() calls made this test time out on a busy machine).
    let checked = 0;
    const mismatches = [];
    for (let seed = 1; seed <= 300; seed++) {
      const { items, teams, users } = randomWorkspace(seed);
      const state = { items, teams };
      for (const it of Object.values(items)) {
        const aud = audienceOf(state, it);
        for (const u of users) {
          const expected = accessOf({ ...state, meId: u }, it) !== 'none';
          if (aud.has(u) !== expected && mismatches.length < 10) mismatches.push(`seed ${seed}, ${it.id}, ${u}: audience ${aud.has(u)}, access ${expected}`);
          checked++;
        }
      }
    }
    expect(mismatches).toEqual([]);
    expect(checked).toBeGreaterThan(50000);
  }, 120000);
});

// Organization policies and account safety enforced by the server, not only by the browser.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, liveStream } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { newTotpSecret, totpCode } from '../../src/utils/totp.js';

describe('policies', () => {
  let s; let a; let annId; let boId; let outId;
  const setPolicies = (p) => { s.app.ws.org = { ...s.app.ws.org, domain: 'example.com', policies: { ...(s.app.ws.org?.policies || {}), ...p } }; };
  before(async () => {
    s = await startServer();
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    boId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    outId = await addUser(s.app, { name: 'Out', email: 'out@elsewhere.org' });
    a = client(s.base);
    await a.login('ann@example.com');
  });
  after(() => s.close());

  test('two-factor: required by the org, setting it up is the only thing allowed; it changes only with a valid code', async () => {
    setPolicies({ twoFactor: true });
    const blocked = await a.ops([{ c: 'items', id: 'f_p0', op: 'put', v: newItem({ id: 'f_p0' }) }]);
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.needs2fa, true);
    assert.equal((await a.get('/api/files')).status, 403);
    assert.equal((await a.get('/api/state')).status, 200); // the app still loads, to show the setup screen

    // Turning it on through ordinary settings is ignored.
    const secret = newTotpSecret();
    await a.ops([{ c: 'prefs', id: annId, op: 'patch', set: { settings: { security: { twoFactor: true, totpSecret: secret } } } }]);
    assert.equal(s.app.ws.prefsOf(annId).settings?.security?.twoFactor, undefined);

    const wrong = '000000' === (await totpCode(secret)) ? '111111' : '000000';
    assert.equal((await a.post('/api/auth/2fa', { action: 'enable', secret, code: wrong, password: 'password123' })).status, 400);
    // Turning it on needs the account password too (a borrowed session can't lock the owner out).
    const noPw = await a.post('/api/auth/2fa', { action: 'enable', secret, code: await totpCode(secret) });
    assert.equal(noPw.status, 400);
    assert.equal(noPw.data.code, 'password_required');
    assert.equal((await a.post('/api/auth/2fa', { action: 'enable', secret, code: await totpCode(secret), password: 'wrong-password' })).data.code, 'wrong_password');
    assert.equal((await a.post('/api/auth/2fa', { action: 'enable', secret, code: await totpCode(secret), password: 'password123' })).status, 200);
    assert.equal((await a.ops([{ c: 'items', id: 'f_p0', op: 'put', v: newItem({ id: 'f_p0', ownerId: annId }) }])).status, 200);

    // Replacing the secret needs a code from the current one as well.
    const other = newTotpSecret();
    const swap = await a.post('/api/auth/2fa', { action: 'enable', secret: other, code: await totpCode(other), password: 'password123' });
    assert.equal(swap.data.code, 'current_code_required');
    assert.equal(s.app.ws.prefsOf(annId).settings.security.totpSecret, secret);
    // The browser is told two-factor is set up, never the secret itself.
    const seen = (await a.get('/api/state')).data.state;
    assert.ok(!JSON.stringify(seen).includes(secret), 'the secret never reaches the browser');
    assert.equal(seen.settings.security.totpSet, true);

    // Can't be turned off while the org requires it, nor wiped through settings.
    const next = await totpCode(secret, Date.now() + 30000); // the code just used to turn it on can't be used again
    assert.equal((await a.post('/api/auth/2fa', { action: 'disable', code: next })).status, 403);
    await a.ops([{ c: 'prefs', id: annId, op: 'patch', set: { settings: { security: {} } } }]);
    assert.equal(s.app.ws.prefsOf(annId).settings.security.totpSecret, secret);
    setPolicies({ twoFactor: false });
    assert.equal((await a.post('/api/auth/2fa', { action: 'disable', code: await totpCode(secret) })).status, 400, 'a code is good for one use only');
    assert.equal((await a.post('/api/auth/2fa', { action: 'disable', code: next })).status, 200);
    assert.equal(s.app.ws.prefsOf(annId).settings.security.twoFactor, false);
  });

  test('two-factor required: until it is set up, the app gets the person’s own account and settings only', async () => {
    const it = newItem({ id: 'f_p2fa', ownerId: annId });
    assert.deepEqual((await a.ops([{ c: 'items', id: it.id, op: 'put', v: it }])).data.rejected, []);
    const team = { id: 't_p2fa', name: 'Secret team', members: [{ userId: annId, role: 'admin' }, { userId: boId, role: 'viewer' }] };
    assert.deepEqual((await a.ops([{ c: 'teams', id: team.id, op: 'put', v: team }])).data.rejected, []);
    const b = client(s.base); await b.login('bo@example.com');
    setPolicies({ twoFactor: true });
    try {
      const r = await b.get('/api/state');
      assert.equal(r.status, 200);
      assert.equal(r.data.needs2fa, true);
      assert.deepEqual(r.data.state.items, {});
      assert.deepEqual(r.data.state.teams, []);
      assert.deepEqual(r.data.state.users.map((u) => u.id), [boId]);
      assert.equal(r.data.state.org.policies.twoFactor, true);
      const live = await liveStream(s.base, b);
      live.close();
    } finally { setPolicies({ twoFactor: false }); }
  });

  test('external sharing off: new shares only go to people at the organization domain', async () => {
    setPolicies({ externalSharing: false });
    const it = newItem({ id: 'f_p1', ownerId: annId });
    assert.deepEqual((await a.ops([{ c: 'items', id: it.id, op: 'put', v: it }])).data.rejected, []);
    const share = (to) => a.ops([{ c: 'items', id: it.id, op: 'patch', set: { sharedWith: to }, base: { sharedWith: hashValue(s.app.ws.items[it.id].sharedWith) } }]);
    assert.equal((await share([{ userId: outId, role: 'viewer' }])).data.rejected.length, 1);
    assert.deepEqual((await share([{ userId: boId, role: 'viewer' }])).data.rejected, []);
    const out = newItem({ id: 'f_p2', ownerId: annId, sharedWith: [{ userId: outId, role: 'viewer' }] });
    assert.equal((await a.ops([{ c: 'items', id: out.id, op: 'put', v: out }])).data.rejected.length, 1);
    setPolicies({ externalSharing: true });
    assert.deepEqual((await share([{ userId: boId, role: 'viewer' }, { userId: outId, role: 'viewer' }])).data.rejected, []);
  });

  test('a session quiet for longer than the org timeout is ended', async () => {
    const c = client(s.base);
    await c.login('bo@example.com');
    setPolicies({ sessionTimeout: 5 }); // minutes
    assert.equal((await c.get('/api/state')).status, 200);
    // Pretend Bo's session was last seen 10 minutes ago.
    for (const row of s.app.db.recentSessions(0).filter((r) => r.user_id === boId && !r.ended_at)) s.app.db.touchSession(row.token_hash, Date.now() - 600000, Date.now() + 3600000);
    assert.equal((await c.get('/api/state')).status, 401);
    setPolicies({ sessionTimeout: 0 });
  });

  test('a browser can add only a limited number of activity entries at once; nobody can remove them', async () => {
    const ops = Array.from({ length: 1010 }, (_, i) => ({ c: 'audit', id: `a_p${i}`, op: 'put', v: { id: `a_p${i}`, action: 'File downloaded', at: Date.now(), ip: '10.0.1.24' } }));
    const r = await a.ops(ops);
    assert.equal(r.status, 200);
    assert.equal(r.data.rejected.length, 10);
    const entry = s.app.ws.lists.get('audit').map.get('a_p0').v;
    assert.notEqual(entry.ip, '10.0.1.24', 'the server records the address itself');
    // Deleting entries (a browser trimming its copy) changes nothing; the answer carries the entry back.
    const del = await a.ops([{ c: 'audit', id: 'a_p0', op: 'del' }, { c: 'audit', id: 'a_p1', op: 'patch', set: { action: 'rewritten' } }]);
    assert.equal(del.status, 200);
    assert.ok(s.app.ws.lists.get('audit').map.has('a_p0'));
    assert.equal(del.data.changes.find((ch) => ch.id === 'a_p0').v.id, 'a_p0');
    assert.equal(s.app.ws.lists.get('audit').map.get('a_p1').v.action, 'File downloaded');
    // Big batches (moving a folder of thousands of files) are fine; there is still a limit.
    assert.equal((await a.ops(Array.from({ length: 5000 }, () => ({ c: 'prefs' })))).status, 200);
    assert.equal((await a.ops(Array.from({ length: 20001 }, () => ({ c: 'prefs' })))).status, 413);
  });

  test('a deleted team’s folder id can’t be taken by a new team while it still has files', async () => {
    const team = { id: 't_pol', name: 'Pol', members: [{ userId: annId, role: 'admin' }] };
    assert.deepEqual((await a.ops([{ c: 'teams', id: team.id, op: 'put', v: team }])).data.rejected, []);
    const it = newItem({ id: 'f_pt', ownerId: annId, space: team.id });
    assert.deepEqual((await a.ops([{ c: 'items', id: it.id, op: 'put', v: it }])).data.rejected, []);
    // A team folder with files in it isn't deleted; one deleted before that rule (its files left behind) is simulated.
    assert.equal((await a.ops([{ c: 'teams', id: team.id, op: 'del' }])).data.rejected[0]?.reason, 'Delete the files in this team folder first');
    const teams = s.app.ws.lists.get('teams');
    teams.map = new Map(teams.map); teams.map.delete(team.id); s.app.ws.arrays.delete('teams');
    const again = await a.ops([{ c: 'teams', id: team.id, op: 'put', v: { ...team, name: 'Taken over' } }]);
    assert.equal(again.data.rejected.length, 1);
    // An unused id is fine.
    assert.deepEqual((await a.ops([{ c: 'teams', id: 't_pol2', op: 'put', v: { ...team, id: 't_pol2' } }])).data.rejected, []);
  });

  test('each person keeps at most 500 notifications; the newest stay, nobody else’s are touched', async () => {
    const ws = s.app.ws;
    const mine = () => ws.lists.get('notifications');
    const count = (u) => [...mine().map.values()].filter((e) => e.v.userId === u).length;
    const b = client(s.base); await b.login('bo@example.com');
    const boBefore = count(boId);
    const bo = Array.from({ length: 3 }, (_, i) => ({ c: 'notifications', id: `n_bo${i}`, op: 'put', pos: 'front', v: { id: `n_bo${i}`, userId: boId, text: 'b', at: Date.now() } }));
    assert.deepEqual((await b.ops(bo)).data.rejected, []);
    for (let k = 0; k < 6; k++) {
      const ops = Array.from({ length: 100 }, (_, i) => { const id = `n_a${k * 100 + i}`; return { c: 'notifications', id, op: 'put', pos: 'front', v: { id, userId: annId, text: 'a', at: Date.now() } }; });
      assert.deepEqual((await a.ops(ops)).data.rejected, []);
    }
    assert.equal(count(annId), 500);
    assert.equal(count(boId), boBefore + 3);
    assert.ok(mine().map.has('n_a599'), 'newest kept');
    assert.ok(!mine().map.has('n_a0'), 'oldest dropped');
  });
});

describe('first-run setup', () => {
  test('two setup requests at once create exactly one admin', async () => {
    const s = await startServer();
    try {
      const body = (n) => ({ name: `Admin ${n}`, email: `admin${n}@example.com`, password: 'blue river lantern' });
      const rs = await Promise.all([1, 2, 3].map((n) => client(s.base).post('/api/setup', body(n))));
      assert.equal(rs.filter((r) => r.status === 200).length, 1);
      assert.equal(rs.filter((r) => r.status === 409).length, 2);
      assert.equal(s.app.db.userCount(), 1);
    } finally { await s.close(); }
  });
});

describe('client address behind a proxy', () => {
  test('the rate limit follows the address the proxy saw, not a made-up first X-Forwarded-For entry', async () => {
    const s = await startServer(undefined, { trustProxy: true, loginIpMax: 3 });
    try {
      const c = client(s.base);
      const tryAs = (fwd, email) => c.req('POST', '/api/auth/login', { email, password: 'wrong-password' }, { 'x-forwarded-for': fwd });
      // The same real address, a different forged first entry each time: still limited after 3 failures.
      for (let i = 0; i < 3; i++) assert.equal((await tryAs(`9.9.9.${i}, 10.0.0.1`, `x${i}@example.com`)).status, 401);
      assert.equal((await tryAs('9.9.9.9, 10.0.0.1', 'y@example.com')).status, 429);
      // A different real address is not affected.
      assert.equal((await tryAs('9.9.9.0, 10.0.0.2', 'z@example.com')).status, 401);
    } finally { await s.close(); }
  });
});

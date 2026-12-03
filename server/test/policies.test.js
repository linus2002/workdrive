// Organization policies and account safety enforced by the server, not only by the browser.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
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

    assert.equal((await a.post('/api/auth/2fa', { action: 'enable', secret, code: '000000' === (await totpCode(secret)) ? '111111' : '000000' })).status, 400);
    assert.equal((await a.post('/api/auth/2fa', { action: 'enable', secret, code: await totpCode(secret) })).status, 200);
    assert.equal((await a.ops([{ c: 'items', id: 'f_p0', op: 'put', v: newItem({ id: 'f_p0', ownerId: annId }) }])).status, 200);

    // Can't be turned off while the org requires it, nor wiped through settings.
    assert.equal((await a.post('/api/auth/2fa', { action: 'disable', code: await totpCode(secret) })).status, 403);
    await a.ops([{ c: 'prefs', id: annId, op: 'patch', set: { settings: { security: {} } } }]);
    assert.equal(s.app.ws.prefsOf(annId).settings.security.totpSecret, secret);
    setPolicies({ twoFactor: false });
    assert.equal((await a.post('/api/auth/2fa', { action: 'disable', code: await totpCode(secret) })).status, 200);
    assert.equal(s.app.ws.prefsOf(annId).settings.security.twoFactor, false);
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

  test('a browser can add only a limited number of activity entries at once', async () => {
    const ops = Array.from({ length: 60 }, (_, i) => ({ c: 'audit', id: `a_p${i}`, op: 'put', v: { id: `a_p${i}`, action: 'x', at: Date.now() } }));
    const r = await a.ops(ops);
    assert.equal(r.status, 200);
    assert.ok(r.data.rejected.length >= 10);
    assert.equal((await a.ops(Array.from({ length: 2001 }, () => ({ c: 'prefs' })))).status, 413);
  });
});

// Link activity records the address the server sees (behind a trusted proxy, from X-Forwarded-For), with a visitor
// id that isn't an address, masked for people who can't manage the item; sessions and the idle timeout.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { maskIp } from '../lib/workspace.js';
import { hashValue } from '../../src/data/sync/core.js';

const patch = (c, id, before, set) => ({ c, id, op: 'patch', set, unset: [], base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(before[k])])) });

test('maskIp hides the last part of an address', () => {
  assert.equal(maskIp('203.0.113.77'), '203.0.113.*');
  assert.equal(maskIp('2001:db8:85a3::8a2e:370:7334'), '2001:db8:85a3:*');
  assert.equal(maskIp(''), '');
  assert.equal(maskIp('nonsense'), '*');
});

async function sharedLink(s, A, bId) {
  const it = newItem({ name: 'flyer.txt', mime: 'text/plain', ownerId: 'whoever' });
  await A.ops([{ c: 'items', id: it.id, op: 'put', v: { ...it, sharedWith: [{ userId: bId, role: 'viewer' }] } }]);
  let view = (await A.state()).items[it.id];
  await A.ops([patch('items', it.id, view, { link: { enabled: true, access: 'anyone', role: 'viewer', expires: null, password: false, allowDownload: true, maxDownloads: null, downloads: 0 } })]);
  view = (await A.state()).items[it.id];
  return { id: it.id, token: view.link.token };
}

describe('link activity behind a trusted proxy', () => {
  let s; let A; let B; let annId; let boId;
  before(async () => {
    s = await startServer(undefined, { trustProxy: true }); // requests come from 127.0.0.1: a trusted proxy by default
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    boId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    A = client(s.base); await A.login('ann@example.com');
    B = client(s.base); await B.login('bo@example.com');
  });
  after(() => s.close());

  test('the server records the visitor’s real address and a visitor id; an address in the request body is ignored', async () => {
    const { id, token } = await sharedLink(s, A, boId);
    const fwd = (ip) => ({ 'x-forwarded-for': ip });
    const v1 = client(s.base); const v2 = client(s.base);
    await v1.req('GET', `/api/links/${token}`, undefined, fwd('203.0.113.77'));
    await v2.req('GET', `/api/links/${token}`, undefined, fwd('198.18.0.5'));
    assert.equal((await v1.req('POST', `/api/links/${token}/log`, { event: 'viewed', ip: '6.6.6.6' }, fwd('203.0.113.77'))).status, 200);
    assert.equal((await v1.req('POST', `/api/links/${token}/log`, { event: 'viewed' }, fwd('203.0.113.77'))).status, 200);
    assert.equal((await v2.req('POST', `/api/links/${token}/log`, { event: 'viewed' }, fwd('198.18.0.5'))).status, 200);
    s.app.flushLinkLog();
    const log = (await A.state()).items[id].linkLog;
    assert.equal(log.length, 3);
    assert.deepEqual(log.map((e) => e.ip).sort(), ['198.18.0.5', '203.0.113.77', '203.0.113.77']);
    assert.ok(!JSON.stringify(log).includes('6.6.6.6'), 'the browser can’t choose the address');
    const ofV1 = log.filter((e) => e.ip === '203.0.113.77');
    assert.match(ofV1[0].vid, /^[A-Za-z0-9_-]{12}$/);
    assert.equal(ofV1[0].vid, ofV1[1].vid, 'one visitor, one id');
    assert.notEqual(log.find((e) => e.ip === '198.18.0.5').vid, ofV1[0].vid);
    for (const e of log) assert.ok(!e.vid.includes('203') && !e.vid.includes('198'));

    // Bo can open the item but not manage its sharing: he sees the addresses masked, everywhere he gets the item.
    const boLog = (await B.state()).items[id].linkLog;
    assert.deepEqual(boLog.map((e) => e.ip).sort(), ['198.18.0.*', '203.0.113.*', '203.0.113.*']);
    assert.deepEqual(boLog.map((e) => e.vid), log.map((e) => e.vid));
    const ws = s.app.ws; const it = ws.items[id];
    assert.deepEqual(ws.viewItem(it, ws.stateFor(boId), boId).linkLog, boLog);
    assert.deepEqual(ws.viewItem(it, ws.stateFor(annId), annId).linkLog, log);
    assert.deepEqual(JSON.parse(ws.itemJson(it, ws.stateFor(boId), boId)).linkLog, boLog);
  });

  test('a visit while a viewer is connected reaches them masked (live update)', async () => {
    const { id, token } = await sharedLink(s, A, boId);
    const ctl = new AbortController();
    const r = await fetch(`${s.base}/api/events`, { headers: { cookie: [...B.jar].map(([k, v]) => `${k}=${v}`).join('; ') }, signal: ctl.signal });
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    const until = async (pred) => {
      for (;;) {
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) { const ev = buf.slice(0, i); buf = buf.slice(i + 2); if (pred(ev)) return ev; }
        const { value, done } = await reader.read();
        if (done) throw new Error('stream ended');
        buf += dec.decode(value);
      }
    };
    await until((ev) => ev.startsWith('event: snapshot'));
    const v = client(s.base);
    await v.req('POST', `/api/links/${token}/log`, { event: 'viewed' }, { 'x-forwarded-for': '192.0.2.200' });
    s.app.flushLinkLog();
    const ev = await until((e) => e.startsWith('event: delta') && e.includes(id) && e.includes('linkLog'));
    assert.ok(ev.includes('192.0.2.*'));
    assert.ok(!ev.includes('192.0.2.200'));
    ctl.abort();
  });
});

test('without TRUST_PROXY, X-Forwarded-For is ignored and the connection’s address is recorded', async () => {
  const s = await startServer(undefined, { trustProxy: false });
  try {
    const bId = await addUser(s.app, { name: 'Cy', email: 'cy@example.com' });
    await addUser(s.app, { name: 'Di', email: 'di@example.com' });
    const A = client(s.base); await A.login('di@example.com');
    const { id, token } = await sharedLink(s, A, bId);
    const v = client(s.base);
    await v.req('POST', `/api/links/${token}/log`, { event: 'viewed' }, { 'x-forwarded-for': '203.0.113.5' });
    s.app.flushLinkLog();
    assert.equal((await A.state()).items[id].linkLog[0].ip, '127.0.0.1');
  } finally { await s.close(); }
});

describe('sessions', () => {
  let s; let annId;
  const setTimeoutMin = (m) => { s.app.ws.org = { ...s.app.ws.org, policies: { ...s.app.ws.org.policies, sessionTimeout: m } }; };
  const ageSession = (c, ms) => {
    const sid = c.sid;
    const row = s.app.db.recentSessions(0).find((r) => r.id === sid);
    s.app.db.touchSession(row.token_hash, Date.now() - ms, Date.now() + 3600000);
  };
  const signIn = async () => { const c = client(s.base); c.sid = (await c.login('ann@example.com')).data.sessionId; return c; };
  before(async () => {
    s = await startServer();
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
  });
  after(() => s.close());

  test('a new installation signs people out after 60 idle minutes, and says so to signed-out pages', async () => {
    assert.equal(s.app.ws.org.policies.sessionTimeout, 60);
    assert.equal((await client(s.base).get('/api/public-info')).data.sessionTimeout, 60);
  });

  test('signing in again (browser or API) never ends or limits the same person’s other sessions', async () => {
    const first = await signIn();
    for (let i = 0; i < 15; i++) await signIn(); // eslint-disable-line no-await-in-loop
    assert.equal((await first.get('/api/me')).status, 200);
    assert.ok(s.app.db.recentSessions(0).filter((r) => r.user_id === annId && !r.ended_at).length >= 16);
  });

  test('requests keep a session alive; one unused past the timeout is ended and the browser is told why', async () => {
    setTimeoutMin(5);
    try {
      const busy = await signIn(); const quiet = await signIn(); const edge = await signIn();
      ageSession(busy, 4 * 60000);
      assert.equal((await busy.get('/api/me')).status, 200);
      const row = s.app.db.recentSessions(0).find((r) => r.id === busy.sid);
      assert.ok(Date.now() - row.last_seen < 5000, 'a request moves the idle time on');
      // Just past the timeout (the app's own timer signs out on time) the server waits a little longer.
      ageSession(edge, 5 * 60000 + 30000);
      assert.equal((await edge.get('/api/me')).status, 200);

      ageSession(quiet, 10 * 60000);
      const me = await quiet.get('/api/me');
      assert.equal(me.status, 401);
      assert.equal(me.data.reason, 'idle');
      assert.equal((await quiet.get('/api/health')).data.reason, 'idle', 'the sign-in page can say why');
      const st = await quiet.get('/api/state');
      assert.equal(st.status, 401);
      assert.equal(st.data.reason, 'idle');
      assert.equal(s.app.db.recentSessions(0).find((r) => r.id === quiet.sid).ended_by, 'idle');
      assert.equal((await busy.get('/api/me')).status, 200, 'other sessions carry on');
    } finally { setTimeoutMin(60); }
  });

  test('a session ended by signing out is not reported as idle', async () => {
    const c = await signIn();
    const jar = new Map(c.jar);
    await c.post('/api/auth/logout');
    const again = client(s.base);
    for (const [k, v] of jar) again.jar.set(k, v);
    const me = await again.get('/api/me');
    assert.equal(me.status, 401);
    assert.equal(me.data.reason, undefined);
  });
});

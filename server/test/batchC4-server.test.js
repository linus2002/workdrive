// Audit 4, server (S8-S14) and code health (C4): link activity only takes real entries; access requests have their
// own email; activity addresses are masked for people who aren't admins or the actor; anonymous floods can't push
// security events out of the log; one link's password can't be guessed from many addresses; the first live copy is
// checked for sensitive data; signers' emails compare without regard to capitals; the server says which Node it needs.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hashValue } from '../../src/data/sync/core.js';
import { hashSecret } from '../../src/data/storage/secrets.js';
import { LIST_LIMITS } from '../lib/workspace.js';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { startFakeSmtp, decode } from './smtpFake.js';

const patch = (c, id, before, set) => ({ c, id, op: 'patch', set, unset: [], base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(before[k])])) });
const reason = (r) => r.data?.rejected?.[0]?.reason;
const LINK = { enabled: true, access: 'anyone', role: 'viewer', expires: null, password: false, allowDownload: true, maxDownloads: null, downloads: 0 };
const fwd = (ip) => ({ 'x-forwarded-for': ip });

describe('batch C4: share links (S8, S12) and activity addresses (S10)', () => {
  let s; let ann; let gus; let ada; let gusId;
  before(async () => {
    // Requests come from 127.0.0.1, a trusted proxy by default: X-Forwarded-For gives each "visitor" an address.
    s = await startServer(undefined, { trustProxy: true, linkPasswordMax: 5, quiet: true, backupHour: 'off' });
    await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    gusId = await addUser(s.app, { name: 'Gus', email: 'gus@partner.example', role: 'Guest' });
    await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    ann = client(s.base); await ann.login('ann@example.com');
    gus = client(s.base); await gus.login('gus@partner.example');
    ada = client(s.base); await ada.login('ada@example.com');
  });
  after(() => s.close());

  const shareLink = async (name, link = {}) => {
    const it = newItem({ name, mime: 'text/plain' });
    await ann.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    let view = (await ann.state()).items[it.id];
    assert.equal(reason(await ann.ops([patch('items', it.id, view, { link: { ...LINK, ...link } })])), undefined);
    view = (await ann.state()).items[it.id];
    return { id: it.id, token: view.link.token, view };
  };
  const logOf = (id) => { s.app.flushLinkLog(true); return s.app.ws.items[id].linkLog || []; };
  const send = (token, event, ip) => client(s.base).req('POST', `/api/links/${token}/log`, { event }, fwd(ip));

  test('S8: a turned-off link takes no entries; "blocked" events only when the visitor really is blocked, once each', async () => {
    const { id, token, view } = await shareLink('S8.txt');
    // Live link, nothing reached: made-up "blocked" events are refused.
    assert.equal((await send(token, 'blocked-limit', '198.18.0.1')).status, 403);
    assert.equal((await send(token, 'blocked-dlp', '198.18.0.1')).status, 403);
    assert.equal((await send(token, 'blocked-expired', '198.18.0.1')).status, 404);
    assert.equal((await send(token, 'viewed', '198.18.0.1')).status, 200);
    assert.equal(logOf(id).length, 1);
    // Turned off: nothing at all.
    assert.equal(reason(await ann.ops([patch('items', id, view, { link: { ...view.link, enabled: false } })])), undefined);
    for (let i = 0; i < 10; i++) {
      for (const ev of ['blocked-limit', 'blocked-expired', 'blocked-dlp', 'viewed']) assert.equal((await send(token, ev, `198.18.1.${i}`)).status, 404, ev); // eslint-disable-line no-await-in-loop
    }
    assert.equal(logOf(id).length, 1, 'the real entry is all there is');
    // Expired: "blocked-expired" is logged, once per address.
    const v2 = (await ann.state()).items[id];
    assert.equal(reason(await ann.ops([patch('items', id, v2, { link: { ...v2.link, enabled: true, expires: Date.now() - 1000 } })])), undefined);
    for (let i = 0; i < 5; i++) assert.equal((await send(token, 'blocked-expired', '198.18.2.1')).status, 200); // eslint-disable-line no-await-in-loop
    assert.equal((await send(token, 'blocked-expired', '198.18.2.2')).status, 200);
    assert.equal(logOf(id).filter((e) => e.event === 'blocked-expired').length, 2);
    assert.equal((await send(token, 'viewed', '198.18.2.3')).status, 404);
  });

  test('S8: "blocked-limit" is taken when the download limit really is used up', async () => {
    const { id, token } = await shareLink('S8b.txt', { maxDownloads: 1, downloads: 1 });
    assert.equal((await send(token, 'blocked-limit', '198.18.3.1')).status, 200);
    assert.equal((await send(token, 'blocked-limit', '198.18.3.1')).status, 200);
    assert.equal(logOf(id).filter((e) => e.event === 'blocked-limit').length, 1);
  });

  test('S12: wrong passwords for one link from many addresses pause it for everyone, and the link says so', async () => {
    const { id, token } = await shareLink('S12.txt', { password: true, secretHash: await hashSecret('right one') });
    const unlock = (ip, password) => client(s.base).req('POST', `/api/links/${token}/unlock`, { password }, fwd(ip));
    for (let i = 0; i < 5; i++) assert.equal((await unlock(`198.19.0.${i}`, 'wrong')).status, 401); // eslint-disable-line no-await-in-loop
    // A sixth address, even with the right password, waits now.
    assert.equal((await unlock('198.19.1.1', 'wrong')).status, 429);
    assert.equal((await unlock('198.19.1.2', 'right one')).status, 429);
    const log = logOf(id);
    assert.equal(log.filter((e) => e.event === 'password-failed').length, 5);
    assert.equal(log.filter((e) => e.event === 'password-limit').length, 1);
    // Another link isn't affected.
    const other = await shareLink('S12b.txt', { password: true, secretHash: await hashSecret('pw') });
    assert.equal((await client(s.base).req('POST', `/api/links/${other.token}/unlock`, { password: 'pw' }, fwd('198.19.2.1'))).status, 200);
  });

  test('S12: a file request’s password has the same per-request limit', async () => {
    await ann.ops([{ c: 'items', id: 'd_c4req', op: 'put', v: newItem({ id: 'd_c4req', type: 'folder', name: 'Inbox' }) }]);
    const rid = 'fr_c4pw_0123456789abcdefghij';
    assert.equal(reason(await ann.ops([{ c: 'fileRequests', id: rid, op: 'put', v: { id: rid, title: 't', folderId: 'd_c4req', enabled: true, uploads: [], secretHash: await hashSecret('open') } }])), undefined);
    const unlock = (ip, password) => client(s.base).req('POST', `/api/requests/${rid}/unlock`, { password }, fwd(ip));
    for (let i = 0; i < 5; i++) assert.equal((await unlock(`198.19.3.${i}`, 'nope')).status, 401); // eslint-disable-line no-await-in-loop
    assert.equal((await unlock('198.19.4.1', 'open')).status, 429);
  });

  test('S10: an activity entry’s address is shown in full only to admins and to the person who acted', async () => {
    const it = { ...newItem({ name: 'Shared.txt' }), sharedWith: [{ userId: gusId, role: 'viewer' }] };
    await ann.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    const gusLive = await liveStream(s.base, gus);
    try {
      const e = { id: 'a_c4ip0001', action: 'File renamed', target: 'Shared.txt', itemId: it.id, at: Date.now() };
      const r = await ann.req('POST', '/api/ops', { ops: [{ c: 'audit', id: e.id, op: 'put', pos: 'front', v: e }] }, fwd('203.0.113.77'));
      assert.deepEqual(r.data.rejected, []);
      assert.equal(s.app.ws.lists.get('audit').map.get(e.id).v.ip, '203.0.113.77');
      const entry = async (c) => (await c.state()).audit.find((x) => x.id === e.id);
      assert.equal((await entry(ann)).ip, '203.0.113.77', 'the actor');
      assert.equal((await entry(ada)).ip, '203.0.113.77', 'an admin');
      assert.equal((await entry(gus)).ip, '203.0.113.*', 'a guest who can see the file');
      // Live updates too.
      await until(() => JSON.stringify(gusLive.events).includes(e.id));
      const text = JSON.stringify(gusLive.events);
      assert.ok(!text.includes('203.0.113.77'));
      assert.ok(text.includes('203.0.113.*'));
    } finally { gusLive.close(); }
  });
});

describe('batch C4: the activity log can’t be flooded from outside (S11)', () => {
  let s; let ann; let annId;
  before(async () => {
    s = await startServer(undefined, { trustProxy: true, quiet: true, backupHour: 'off' });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    for (const e of ['b1', 'b2', 'b3']) await addUser(s.app, { name: e, email: `${e}@example.com` }); // eslint-disable-line no-await-in-loop
    ann = client(s.base); await ann.login('ann@example.com');
  });
  after(() => s.close());
  const audit = () => [...s.app.ws.lists.get('audit').map.values()].map((e) => e.v);

  test('failed sign-ins over many accounts from one address make one entry', async () => {
    const anon = client(s.base);
    for (const e of ['b1', 'b2', 'b3', 'b1', 'b2']) assert.equal((await anon.req('POST', '/api/auth/login', { email: `${e}@example.com`, password: 'nope' }, fwd('198.51.100.9'))).status, 401); // eslint-disable-line no-await-in-loop
    const mine = audit().filter((e) => e.action === 'Sign-in failed' && e.ip === '198.51.100.9');
    assert.equal(mine.length, 1);
    assert.equal(mine[0].count, 5);
    assert.match(mine[0].details, /Wrong password \(5 attempts on 3 accounts: b1@example.com, b2@example.com, b3@example.com\)/);
    // Another address: its own entry.
    await anon.req('POST', '/api/auth/login', { email: 'b1@example.com', password: 'nope' }, fwd('198.51.100.10'));
    assert.equal(audit().filter((e) => e.action === 'Sign-in failed').length, 2);
  });

  test('files sent to a request make one entry per address; empty files are refused', async () => {
    await ann.ops([{ c: 'items', id: 'd_c4in', op: 'put', v: newItem({ id: 'd_c4in', type: 'folder', name: 'Inbox' }) }]);
    const rid = 'fr_c4up_0123456789abcdefghij';
    assert.equal(reason(await ann.ops([{ c: 'fileRequests', id: rid, op: 'put', v: { id: rid, title: 'Receipts', folderId: 'd_c4in', enabled: true, uploads: [] } }])), undefined);
    const up = (name, bytes, ip) => client(s.base).req('POST', `/api/requests/${rid}/files?name=${name}&uploader=Zed`, bytes, { 'content-type': 'application/octet-stream', ...fwd(ip) });
    const empty = await up('empty.txt', new Uint8Array(), '198.51.100.20');
    assert.equal(empty.status, 400);
    assert.equal(empty.data.code, 'empty_file');
    for (let i = 0; i < 4; i++) assert.equal((await up(`r${i}.txt`, new Uint8Array([1, 2, 3]), '198.51.100.20')).status, 200); // eslint-disable-line no-await-in-loop
    assert.equal((await up('other.txt', new Uint8Array([4]), '198.51.100.21')).status, 200);
    const got = audit().filter((e) => e.action === 'Files received via request');
    assert.equal(got.length, 2);
    const first = got.find((e) => e.ip === '198.51.100.20');
    assert.equal(first.count, 4);
    assert.match(first.details, /^4 files from Zed, the last "r3.txt"$/);
    assert.equal(first.actorId, annId);
    assert.equal(Object.values(s.app.ws.items).filter((i) => i.parentId === 'd_c4in').length, 5, 'the empty one wasn’t stored');
  });

  test('when the log is full, what anonymous visitors caused goes before security events', async () => {
    const was = LIST_LIMITS.audit;
    const ws = s.app.ws;
    try {
      for (const e of [...ws.lists.get('audit').map.keys()]) ws.lists.get('audit').map.delete(e);
      const rec = (id, action, extra = {}) => ws.record('audit', { id, actorId: annId, action, target: 'x', details: '', at: Date.now(), ip: '', ...extra });
      rec('a_sec1', 'Permission changed');
      rec('a_noise1', 'Sign-in failed');
      rec('a_noise2', 'Files received via request');
      rec('a_sec2', 'User deleted');
      rec('a_noise3', 'Sign-in failed');
      LIST_LIMITS.audit = 3;
      // Any change runs the trimming; Ann's browser adds an entry of its own.
      const r = await ann.ops([{ c: 'audit', id: 'a_app1', op: 'put', pos: 'front', v: { id: 'a_app1', action: 'File downloaded', target: 'x', at: Date.now() } }]);
      assert.deepEqual(r.data.rejected, []);
      const left = [...ws.lists.get('audit').map.keys()].sort();
      assert.deepEqual(left, ['a_noise3', 'a_sec1', 'a_sec2'], 'the browser’s entry first, then the oldest anonymous ones');
    } finally { LIST_LIMITS.audit = was; }
  });
});

describe('batch C4: access requests by email (S9), the first live copy (S13), signers by email (S14)', () => {
  let smtp; let s; let ann; let bo; let annId; let boId; let annLive;
  const env = () => ({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.port), SMTP_FROM: 'WorkDrive <drive@example.com>', SMTP_SECURE: 'none', PUBLIC_URL: 'https://drive.example.com/' });
  before(async () => {
    smtp = await startFakeSmtp({ mode: 'none' });
    s = await startServer(undefined, { mailEnv: env(), quiet: true, backupHour: 'off' });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    boId = await addUser(s.app, { name: 'Bo', email: 'bo@acme.ph' });
    await addUser(s.app, { name: 'Out', email: 'out@gmail.com' });
    ann = client(s.base); await ann.login('ann@acme.ph');
    bo = client(s.base); await bo.login('bo@acme.ph');
    annLive = await liveStream(s.base, ann);
  });
  after(async () => { annLive.close(); await s.close(); await smtp.close?.(); });

  test('S9: asking for access is its own kind of notification and email', async () => {
    await ann.ops([{ c: 'items', id: 'f_payroll', op: 'put', v: newItem({ id: 'f_payroll', name: 'Payroll.xlsx' }) }]);
    assert.deepEqual((await bo.ops([{ c: 'items', id: 'f_payroll', op: 'requestAccess', message: 'for the audit' }])).data.rejected, []);
    const note = [...s.app.ws.lists.get('notifications').map.values()].map((e) => e.v).find((n) => n.userId === annId && /asked for access/.test(n.text));
    assert.equal(note.type, 'access');
    const m = await until(() => smtp.messages.filter((x) => x.to.includes('ann@acme.ph')).map(decode).find((x) => /access/.test(x.subject)), 5000);
    assert.equal(m.subject, 'Bo asked for access to "Payroll.xlsx"');
    assert.match(m.text, /for the audit/);
    assert.match(m.text, /Review sharing/);
  });

  test('S13: the first live copy of a file shared outside is checked for sensitive data', async () => {
    s.app.ws.org = { ...s.app.ws.org, domain: 'acme.ph', policies: { ...s.app.ws.org.policies, externalSharing: true, dlp: { enabled: true, action: 'block', minSeverity: 'medium', publicLinks: true, external: true, detectors: {} } } };
    const outId = (await ann.state()).users.find((u) => u.email === 'out@gmail.com').id;
    const id = 'f_c4seed';
    const v = { ...newItem({ id, name: 'Upload.xlsx', sharedWith: [{ userId: outId, role: 'viewer' }] }), ext: 'xlsx' };
    assert.equal(reason(await ann.ops([{ c: 'items', id, op: 'put', v }])), undefined);
    const room = (path, body) => ann.post(`/api/rooms/${id}/${path}`, { conn: annLive.connId, cid: 'x', ...body });
    const j = await room('join', { kind: 'book' });
    assert.equal(j.status, 200);
    const sheet = (data) => ({ id: 'S1', name: 'Sheet1', data, fmt: {}, colFmt: {}, rowFmt: {}, colW: {}, rowH: {}, hiddenRows: [], hiddenCols: [], merges: [], freeze: { r: 0, c: 0 }, cf: [], filter: null, grid: true, objects: [], notes: {}, links: {}, sparks: {}, print: {}, validation: [], outline: { rows: [], cols: [] } });
    const bad = await room('seed', { content: { sheets: [sheet([['card 4111 1111 1111 1111']])] }, rev: j.data.rev });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.code, 'dlp');
    // A harmless copy is taken.
    assert.equal((await room('seed', { content: { sheets: [sheet([['fine']])] }, rev: j.data.rev })).status, 200);
    s.app.rooms.leaveAll(annLive.connId);
  });

  test('S14: a signer typed with different capitals sees the request', async () => {
    await ann.ops([{ c: 'items', id: 'f_c4sign', op: 'put', v: newItem({ id: 'f_c4sign', name: 'Contract.pdf' }) }]);
    const sr = { id: 'sr_c4', itemId: 'f_c4sign', title: 'Sign', signers: [{ id: 's1', email: 'Bo@ACME.ph', status: 'sent' }], fields: [], events: [] };
    assert.equal(reason(await ann.ops([{ c: 'signRequests', id: sr.id, op: 'put', v: sr }])), undefined);
    assert.ok((await bo.state()).signRequests.some((x) => x.id === 'sr_c4'), 'in Bo’s snapshot');
    assert.ok(s.app.ws.listAudience('signRequests', s.app.ws.lists.get('signRequests').map.get('sr_c4').v, s.app.ws.array('teams'), () => new Set()).has(boId), 'and in his live updates');
  });
});

describe('batch C4: Node version (C4)', () => {
  test('package.json says which Node the server needs, and the server checks before loading node:sqlite', () => {
    const pkg = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    assert.equal(pkg.engines?.node, '>=22.5');
    const index = fs.readFileSync(new URL('../index.js', import.meta.url), 'utf8');
    assert.ok(index.indexOf('process.versions.node') < index.indexOf("await import('./app.js')"));
    assert.doesNotMatch(index, /^import .* from '\.\/app\.js'/m);
  });
});

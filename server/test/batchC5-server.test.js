// Audit 5, server lows (S9, S10, S11, S13), drive lows on the server (D4, D5) and code health (C1): browser-written
// activity can't be slipped into another team's log; earlier versions follow the download restriction; an admin's
// own password needs the current one; wrong link passwords can't push visits out of the link's log; a reassigned task
// tells the new assignee; a deleted label or template comes off every item; stored bytes are forgotten only once removed.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { hashValue } from '../../src/data/sync/core.js';
import { hashSecret } from '../../src/data/storage/secrets.js';
import { createFileStore } from '../lib/files.js';
import { startServer, addUser, client, newItem } from './helpers.js';

const patch = (c, id, cur, set) => ({ c, id, op: 'patch', set, unset: [], base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(cur[k])])) });
const reason = (r) => r.data?.rejected?.[0]?.reason;
const fwd = (ip) => ({ 'x-forwarded-for': ip });
/** Where the file store keeps a key's bytes (lib/files.js pathOf). */
const blobPath = (dataDir, key) => { const h = crypto.createHash('sha256').update(key).digest('hex'); return path.join(dataDir, 'files', h.slice(0, 2), h); };

describe('batch C5 (server)', () => {
  let s; let ann; let bob; let cat; let ada; let annId; let bobId; let catId; let adaId;
  const stored = (c, id) => s.app.ws.lists.get(c).map.get(id)?.v;
  const notesFor = (u) => [...s.app.ws.lists.get('notifications').map.values()].map((e) => e.v).filter((n) => n.userId === u);
  before(async () => {
    s = await startServer(undefined, { trustProxy: true, linkPasswordMax: 5, quiet: true, backupHour: 'off' });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    catId = await addUser(s.app, { name: 'Cat', email: 'cat@example.com' });
    adaId = await addUser(s.app, { name: 'Ada', email: 'ada@example.com', role: 'Admin' });
    ann = client(s.base); bob = client(s.base); cat = client(s.base); ada = client(s.base);
    await ann.login('ann@example.com'); await bob.login('bob@example.com'); await cat.login('cat@example.com'); await ada.login('ada@example.com');
  });
  after(() => s.close());

  test('S9: an entry can’t name a team (or file) its writer isn’t in; its time is the server’s; its action is the app’s', async () => {
    assert.equal(reason(await cat.ops([{ c: 'teams', id: 't_hr5', op: 'put', v: { id: 't_hr5', name: 'HR', members: [{ userId: catId, role: 'admin' }] } }])), undefined);
    const secret = newItem({ id: 'f_hr5', name: 'Salaries.xlsx', ownerId: catId });
    assert.equal(reason(await cat.ops([{ c: 'items', id: secret.id, op: 'put', v: secret }])), undefined);
    const forged = { id: 'a_c5forge', action: 'File downloaded', target: 'IT', details: 'IT: re-enter your password at http://evil.example', teamId: 't_hr5', itemId: 'f_hr5', itemIds: ['f_hr5'], at: Date.now() + 365 * 86400000 };
    assert.deepEqual((await bob.ops([{ c: 'audit', id: forged.id, op: 'put', pos: 'front', v: forged }])).data.rejected, []);
    const e = stored('audit', forged.id);
    assert.equal(e.teamId, undefined, 'not in HR: no team');
    assert.equal(e.itemId, undefined, 'can’t open the file: not on it');
    assert.equal(e.itemIds, undefined);
    assert.ok(Math.abs(e.at - Date.now()) < 60000, 'the server’s time');
    assert.equal(e.actorId, bobId);
    // Cat, in HR, doesn't get it in her activity.
    assert.ok(!(await cat.state()).audit.some((x) => x.id === forged.id));
    // A made-up action is refused.
    const made = await bob.ops([{ c: 'audit', id: 'a_c5made', op: 'put', pos: 'front', v: { id: 'a_c5made', action: 'Security notice', target: 'x', at: Date.now() } }]);
    assert.equal(made.data.rejected.length, 1);
    assert.equal(stored('audit', 'a_c5made'), undefined);
    // Long details are cut.
    assert.deepEqual((await bob.ops([{ c: 'audit', id: 'a_c5long', op: 'put', pos: 'front', v: { id: 'a_c5long', action: 'File downloaded', target: 'x', details: 'y'.repeat(3000), at: 1 } }])).data.rejected, []);
    assert.equal(stored('audit', 'a_c5long').details.length, 1000);
    // A team member's (and an openable file's) entries keep their team and file.
    const own = { id: 'a_c5own', action: 'File downloaded', target: 'Salaries.xlsx', teamId: 't_hr5', itemId: 'f_hr5', at: Date.now() };
    assert.deepEqual((await cat.ops([{ c: 'audit', id: own.id, op: 'put', pos: 'front', v: own }])).data.rejected, []);
    assert.equal(stored('audit', own.id).teamId, 't_hr5');
    assert.equal(stored('audit', own.id).itemId, 'f_hr5');
  });

  test('S10: a viewer under the download restriction can’t read an earlier version’s bytes by address', async () => {
    const it = newItem({ id: 'f_c5ver', name: 'Contract.txt', ownerId: annId, mime: 'text/plain', sharedWith: [{ userId: bobId, role: 'viewer' }, { userId: catId, role: 'editor' }] });
    assert.equal(reason(await ann.ops([{ c: 'items', id: it.id, op: 'put', v: it }])), undefined);
    assert.equal((await ann.put('/api/files/f_c5ver', new TextEncoder().encode('current terms'), 'text/plain')).status, 200);
    // The old version's bytes, as kept on the server.
    s.app.db.putBlob({ key: 'f_c5ver@v1', itemId: 'f_c5ver', size: 8, mime: 'text/plain', etag: 'x', uploader: annId });
    const org = (await ada.state()).org;
    assert.equal(reason(await ada.ops([{ c: 'org', id: 'org', op: 'patch', set: { policies: { ...org.policies, downloadRestriction: true } }, base: { policies: hashValue(org.policies) } }])), undefined);
    try {
      assert.equal((await bob.get('/api/files/f_c5ver@v1')).status, 403);
      assert.equal((await bob.get('/api/files/f_c5ver')).status, 200, 'the current file still previews');
      assert.notEqual((await cat.get('/api/files/f_c5ver@v1')).status, 403, 'an editor may');
    } finally {
      const o2 = (await ada.state()).org;
      await ada.ops([{ c: 'org', id: 'org', op: 'patch', set: { policies: { ...o2.policies, downloadRestriction: false } }, base: { policies: hashValue(o2.policies) } }]);
    }
  });

  test('S11: an admin’s own password through the admin route needs the current one', async () => {
    const url = `/api/admin/users/${adaId}/password`;
    assert.equal((await ada.post(url, { password: 'brand-new-pass-1' })).status, 400);
    assert.equal((await ada.post(url, { password: 'brand-new-pass-1', current: 'wrong' })).status, 400);
    assert.equal((await ada.post(url, { password: 'brand-new-pass-1', current: 'password123' })).status, 200);
    assert.equal((await client(s.base).login('ada@example.com', 'brand-new-pass-1')).status, 200);
    // Someone else's: no current password needed (it's a temporary one for them).
    const dan = await addUser(s.app, { name: 'Dan', email: 'dan@example.com' });
    assert.equal((await ada.post(`/api/admin/users/${dan}/password`, { password: 'temporary-pass-9' })).status, 200);
  });

  test('S13: wrong link passwords never push real visits out of the link’s log', async () => {
    const it = newItem({ id: 'f_c5link', name: 'Deck.txt', ownerId: annId });
    await ann.ops([{ c: 'items', id: it.id, op: 'put', v: it }]);
    const view = (await ann.state()).items[it.id];
    const link = { enabled: true, access: 'anyone', role: 'viewer', expires: null, password: true, secretHash: await hashSecret('right'), allowDownload: true, maxDownloads: null, downloads: 0 };
    assert.equal(reason(await ann.ops([patch('items', it.id, view, { link })])), undefined);
    const token = (await ann.state()).items[it.id].link.token;
    // 300 real visits and 60 old failures already logged.
    const visits = Array.from({ length: 300 }, (_, i) => ({ id: `la_v${i}`, at: 1000 + i, event: 'viewed' }));
    const fails = Array.from({ length: 60 }, (_, i) => ({ id: `la_f${i}`, at: 500 + i, event: 'password-failed' }));
    s.app.ws.patchItem(it.id, (x) => ({ ...x, linkLog: [...fails, ...visits] }));
    for (let i = 0; i < 4; i++) assert.equal((await client(s.base).req('POST', `/api/links/${token}/unlock`, { password: 'nope' }, fwd(`198.51.100.${i}`))).status, 401); // eslint-disable-line no-await-in-loop
    s.app.flushLinkLog(true);
    const log = s.app.ws.items[it.id].linkLog;
    assert.equal(log.filter((e) => e.event === 'viewed').length, 300, 'every visit kept');
    assert.equal(log.filter((e) => e.event === 'password-failed').length, 50, 'failures capped on their own');
    assert.ok(log.slice(0, 4).every((e) => e.event === 'password-failed'), 'the newest failures are kept');
  });

  test('D4: a reassigned task tells the new assignee', async () => {
    const f = newItem({ id: 'f_c5task', name: 'Budget.xlsx', ownerId: annId, sharedWith: [{ userId: bobId, role: 'editor' }, { userId: catId, role: 'editor' }] });
    await ann.ops([{ c: 'items', id: f.id, op: 'put', v: f }]);
    const t = { id: 'tk_c5', itemId: f.id, title: 'Check totals', note: '', assigneeId: bobId, due: null, priority: 'normal', status: 'open', completedAt: null, completedBy: null };
    assert.equal(reason(await ann.ops([{ c: 'tasks', id: t.id, op: 'put', v: t }])), undefined);
    assert.ok(notesFor(bobId).some((n) => n.type === 'task' && n.text.includes('Check totals')));
    assert.ok(!notesFor(catId).some((n) => n.type === 'task'));
    assert.equal(reason(await ann.ops([patch('tasks', t.id, stored('tasks', t.id), { assigneeId: catId })])), undefined);
    assert.ok(notesFor(catId).some((n) => n.type === 'task' && n.text.includes('Budget.xlsx') && n.text.includes('Check totals')));
    // Other edits (the title) tell nobody again.
    const before = notesFor(catId).length;
    await ann.ops([patch('tasks', t.id, stored('tasks', t.id), { title: 'Check totals twice' })]);
    assert.equal(notesFor(catId).length, before);
  });

  test('D5: deleting a label or data template takes it off items the admin can only view', async () => {
    const org = (await ada.state()).org;
    const labels = [...(org.labels || []), { id: 'lb_c5', name: 'Draft', color: '#888888' }];
    const dataTemplates = [...(org.dataTemplates || []), { id: 'dt_c5', name: 'Invoice', fields: [{ id: 'fd1', name: 'Number', type: 'text' }] }];
    assert.equal(reason(await ada.ops([{ c: 'org', id: 'org', op: 'patch', set: { labels, dataTemplates }, base: { labels: hashValue(org.labels), dataTemplates: hashValue(org.dataTemplates) } }])), undefined);
    const f = { ...newItem({ id: 'f_c5lbl', name: 'Bob’s.txt', ownerId: bobId, sharedWith: [{ userId: adaId, role: 'viewer' }] }), labels: ['lb_c5'], meta: { templateId: 'dt_c5', values: { fd1: '1' } } };
    assert.equal(reason(await bob.ops([{ c: 'items', id: f.id, op: 'put', v: f }])), undefined);
    assert.deepEqual(s.app.ws.items.f_c5lbl.labels, ['lb_c5']);
    // The admin's browser sends only the organization's change.
    const o2 = (await ada.state()).org;
    const r = await ada.ops([{ c: 'org', id: 'org', op: 'patch', set: { labels: o2.labels.filter((l) => l.id !== 'lb_c5'), dataTemplates: o2.dataTemplates.filter((x) => x.id !== 'dt_c5') }, base: { labels: hashValue(o2.labels), dataTemplates: hashValue(o2.dataTemplates) } }]);
    assert.deepEqual(r.data.rejected, []);
    assert.deepEqual(s.app.ws.items.f_c5lbl.labels, []);
    assert.equal(s.app.ws.items.f_c5lbl.meta, null);
    assert.deepEqual((await bob.state()).items.f_c5lbl.labels, [], 'the owner sees it gone too');
  });

  test('C1: bytes that can’t be removed stay recorded (and the failure is logged)', async () => {
    const key = 'f_c5gone';
    s.app.db.putBlob({ key, itemId: key, size: 5, mime: 'text/plain', etag: 'e', uploader: annId, createdAt: Date.now() - 30 * 86400000 });
    // A directory where the file should be: removing it fails, as a file the server isn't allowed to delete would.
    const where = blobPath(s.dataDir, key);
    fs.mkdirSync(path.join(where, 'inside'), { recursive: true });
    const warned = [];
    const warn = console.warn;
    console.warn = (...a) => warned.push(a.join(' '));
    try {
      s.app.cleanOrphanBlobs();
      await new Promise((r) => setTimeout(r, 300));
    } finally { console.warn = warn; }
    assert.ok(s.app.db.blob(key), 'still recorded: the next clean-up tries again');
    assert.ok(warned.some((w) => w.includes(key)), 'the failure is logged');
    // Once it can be removed, it goes, record and all.
    fs.rmSync(where, { recursive: true, force: true });
    s.app.cleanOrphanBlobs();
    await new Promise((r) => setTimeout(r, 200));
    assert.ok(!s.app.db.blob(key));
  });
});

describe('batch C5: files.remove forgets bytes only once they are gone (C1)', () => {
  test('a failed removal throws and leaves onRemoved uncalled', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-c5-'));
    const files = createFileStore(dir);
    fs.mkdirSync(path.join(blobPath(dir, 'k1'), 'x'), { recursive: true });
    let forgot = false;
    await assert.rejects(files.remove('k1', () => { forgot = true; }));
    assert.equal(forgot, false);
    let forgot2 = false;
    assert.equal(await files.remove('k2', () => { forgot2 = true; return 'ok'; }), 'ok');
    assert.equal(forgot2, true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

// Audit 5 (server storage): file contents count toward storage quotas and can't grow server memory without limit
// (S1); a size a browser sets reserves nobody's storage (S4); presentation media count toward Admin Console
// quotas (S5).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { MAX_CONTENT_TOTAL } from '../lib/workspace.js';

const KB = 1024;
const MB = 1024 * KB;
const reason = (r) => r.data.rejected?.[0]?.reason;
const put = (c, v) => c.ops([{ c: 'items', id: v.id, op: 'put', v }]);
const patchOf = (s, id, set) => ({ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) });
const mediaId = (buf) => crypto.createHash('sha256').update(buf).digest('hex').slice(0, 32);

describe('audit 5: storage quotas and memory', () => {
  let s; let ann; let bob; let gus; let annId; let bobId; let gusId;
  before(async () => {
    s = await startServer();
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com', role: 'Admin' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@example.com' });
    gusId = await addUser(s.app, { name: 'Gus', email: 'gus@partner.example', role: 'Guest' });
    ann = client(s.base); bob = client(s.base); gus = client(s.base);
    await ann.login('ann@example.com'); await bob.login('bob@example.com'); await gus.login('gus@partner.example');
  });
  after(() => s.close());
  const quota = (n) => { s.app.ws.org = { ...s.app.ws.org, userQuota: n }; };
  const used = (id) => s.app.ws.usage.get(`my:${id}`) || 0;

  test('S1: a file’s contents count toward My Folders, for members and guests alike', async () => {
    quota(1 * MB);
    // Guests have no My Folders of their own (audit 6 D4): what they add to a folder shared with them counts for them.
    assert.equal(reason(await put(ann, newItem({ id: 'd_s1g', type: 'folder', sharedWith: [{ userId: gusId, role: 'editor' }] }))), undefined);
    try {
      for (const [c, id, who] of [[bob, bobId, 'b'], [gus, gusId, 'g']]) {
        const at = who === 'g' ? { parentId: 'd_s1g' } : {};
        const before = used(id);
        assert.equal(reason(await put(c, newItem({ ...at, id: `f_s1${who}1`, content: 'a'.repeat(600 * KB) }))), undefined);
        assert.ok(used(id) - before >= 600 * KB, 'the contents are counted');
        assert.match(reason(await put(c, newItem({ ...at, id: `f_s1${who}2`, content: 'b'.repeat(600 * KB) }))), /Not enough storage space in My Folders/);
        assert.equal(s.app.ws.items[`f_s1${who}2`], undefined);
        // Other contents (a document's HTML, a workbook) count the same.
        assert.match(reason(await put(c, { ...newItem({ ...at, id: `f_s1${who}3` }), ext: 'docx', html: `<p>${'c'.repeat(600 * KB)}</p>` })), /Not enough storage space/);
        assert.match(reason(await put(c, { ...newItem({ ...at, id: `f_s1${who}4` }), ext: 'xlsx', book: { sheets: [{ cells: { A1: 'd'.repeat(600 * KB) } }] } })), /Not enough storage space/);
        // Growing a file's contents is checked too; shrinking always works, and frees the space.
        assert.match(reason(await c.ops([patchOf(s, `f_s1${who}1`, { content: 'e'.repeat(1100 * KB) })])), /Not enough storage space/);
        assert.equal(reason(await c.ops([patchOf(s, `f_s1${who}1`, { content: 'small' })])), undefined);
        assert.ok(used(id) - before < 1 * KB);
      }
    } finally { quota(0); }
  });

  test('S1: contents count toward a team folder’s quota, and moving them in is checked', async () => {
    const team = { id: 't_a5', name: 'Ops', members: [{ userId: annId, role: 'admin' }, { userId: bobId, role: 'editor' }], quota: 1 * MB };
    s.app.ws.lists.get('teams').map.set('t_a5', { ord: 0, v: team });
    s.app.ws.arrays?.delete('teams');
    assert.equal(reason(await put(bob, newItem({ id: 'f_t1', space: 't_a5', content: 'a'.repeat(700 * KB) }))), undefined);
    assert.ok((s.app.ws.usage.get('t_a5') || 0) >= 700 * KB);
    assert.match(reason(await put(bob, newItem({ id: 'f_t2', space: 't_a5', content: 'b'.repeat(400 * KB) }))), /Not enough storage space in Ops/);
    // A file with contents in My Folders moved into the full team folder.
    assert.equal(reason(await put(bob, newItem({ id: 'f_t3', content: 'c'.repeat(400 * KB) }))), undefined);
    assert.match(reason(await bob.ops([patchOf(s, 'f_t3', { space: 't_a5' })])), /Not enough storage space in Ops/);
    assert.equal(s.app.ws.items.f_t3.space, 'my');
  });

  test('S1: one item’s contents are capped, with a clear message', () => {
    const big = { id: 'x', type: 'file', html: 'a'.repeat(MAX_CONTENT_TOTAL - 10), content: 'b'.repeat(20) };
    assert.throws(() => s.app.ws.checkContent(null, big), (e) => e.status === 413 && /too large to save.*40 MB/.test(e.message));
    // A file already that large may still shrink (or be renamed).
    assert.doesNotThrow(() => s.app.ws.checkContent(big, { ...big, content: '' }));
    assert.doesNotThrow(() => s.app.ws.checkContent(big, { ...big, name: 'renamed' }));
  });

  test('S1: all contents together can’t grow past what the server keeps in memory', async () => {
    const ws = s.app.ws;
    const total = ws.contentTotal;
    assert.ok(total > 0, 'contents are tracked');
    const was = ws.contentBudget;
    ws.contentBudget = total + 100 * KB;
    try {
      const r = await put(bob, newItem({ id: 'f_mem1', content: 'z'.repeat(200 * KB) }));
      assert.match(reason(r), /no room for more file contents/);
      assert.equal(r.data.rejected[0].code, 'content_full');
      assert.equal(ws.contentTotal, total, 'nothing was added');
      // Small contents and other changes still go through, and deleting gives room back.
      assert.equal(reason(await put(bob, newItem({ id: 'f_mem2', content: 'z'.repeat(50 * KB) }))), undefined);
      assert.equal(ws.contentTotal, total + 50 * KB);
      assert.equal(reason(await bob.ops([{ c: 'items', id: 'f_mem2', op: 'del' }])), undefined);
      assert.equal(ws.contentTotal, total);
      assert.equal(reason(await put(bob, newItem({ id: 'f_mem3', content: 'z'.repeat(90 * KB) }))), undefined);
    } finally { ws.contentBudget = was; }
  });

  test('S4: an editor setting a file’s size uses up nobody’s storage', async () => {
    quota(2 * MB);
    try {
      // Ann's folder shared with Bob as editor, with a file in it.
      assert.equal(reason(await ann.ops([
        { c: 'items', id: 'd_s4', op: 'put', v: newItem({ id: 'd_s4', name: 'Shared', type: 'folder', sharedWith: [{ userId: bobId, role: 'editor' }] }) },
        { c: 'items', id: 'f_s4', op: 'put', v: newItem({ id: 'f_s4', name: 'x.txt', parentId: 'd_s4', content: 'hello' }) },
      ])), undefined);
      const before = used(annId);
      const room = 2 * MB - before;
      assert.equal(reason(await bob.ops([patchOf(s, 'f_s4', { size: room - 10 })])), undefined, 'a size that fits is accepted (it is only shown)');
      assert.equal(used(annId), before, '…but never counted');
      // Ann can still store real bytes.
      assert.equal((await ann.put('/api/files/f_s4new', Buffer.alloc(100 * KB, 1))).status, 200);
      assert.equal(reason(await put(ann, newItem({ id: 'f_s4new', name: 'new.bin', size: 100 * KB }))), undefined);
      assert.equal(used(annId), before + 100 * KB);
      // A size over what's left is refused up front.
      assert.match(reason(await bob.ops([patchOf(s, 'f_s4', { size: 3 * MB })])), /Not enough storage space/);
    } finally { quota(0); }
  });

  test('S4: the same holds for a team folder', async () => {
    const team = { id: 't_s4', name: 'Sales', members: [{ userId: annId, role: 'admin' }, { userId: bobId, role: 'editor' }], quota: 1 * MB };
    s.app.ws.lists.get('teams').map.set('t_s4', { ord: 0, v: team });
    s.app.ws.arrays?.delete('teams');
    assert.equal(reason(await put(ann, newItem({ id: 'f_s4t', space: 't_s4', content: 'notes' }))), undefined);
    const before = s.app.ws.usage.get('t_s4') || 0;
    assert.equal(reason(await bob.ops([patchOf(s, 'f_s4t', { size: 1 * MB - before - 10 })])), undefined);
    assert.equal(s.app.ws.usage.get('t_s4') || 0, before);
    assert.equal((await ann.put('/api/files/f_s4t2', Buffer.alloc(200 * KB, 2))).status, 200);
    assert.equal(reason(await put(ann, newItem({ id: 'f_s4t2', space: 't_s4', size: 200 * KB }))), undefined);
  });

  test('S4: stored bytes count, whatever size the file says', async () => {
    quota(0);
    assert.equal((await bob.put('/api/files/f_s4b', Buffer.alloc(300 * KB, 3))).status, 200);
    const before = used(bobId);
    assert.equal(reason(await put(bob, newItem({ id: 'f_s4b', name: 'b.bin', size: 1 }))), undefined);
    assert.equal(used(bobId) - before, 300 * KB);
    assert.equal(reason(await bob.ops([patchOf(s, 'f_s4b', { size: 5 })])), undefined);
    assert.equal(used(bobId) - before, 300 * KB, 'saying it is smaller frees nothing');
  });

  test('S5: presentation media count toward the uploader’s My Folders', async () => {
    quota(0);
    const base = used(bobId);
    quota(base + 1 * MB);
    try {
      const m1 = crypto.randomBytes(600 * KB);
      const r1 = await bob.put(`/api/media/${mediaId(m1)}`, m1, 'video/mp4');
      assert.equal(r1.status, 200);
      assert.equal(s.app.ws.mediaUse.get(bobId), 600 * KB);
      const m2 = crypto.randomBytes(600 * KB);
      const r2 = await bob.put(`/api/media/${mediaId(m2)}`, m2, 'video/mp4');
      assert.equal(r2.status, 413);
      assert.equal(r2.data.code, 'quota_exceeded');
      assert.match(r2.data.error, /Not enough storage space in My Folders/);
      assert.equal(s.app.db.blob(`media_${mediaId(m2)}`), null, 'nothing stored');
      // Sending media already stored costs nothing more.
      assert.equal((await bob.put(`/api/media/${mediaId(m1)}`, m1, 'video/mp4')).status, 200);
      // The media's bytes leave less room for files.
      assert.match(reason(await put(bob, newItem({ id: 'f_s5', content: 'x'.repeat(500 * KB) }))), /Not enough storage space/);
      // Admin Console shows them in Bob's My Folders.
      const st = (await ann.get('/api/admin/stats')).data;
      assert.ok(st.users.find((u) => u.id === bobId).my >= 600 * KB);
    } finally { quota(0); }
  });
});

describe('audit 5: start-up with stored contents', () => {
  test('contents are counted again after a restart, and a server over its content memory still starts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-a5-'));
    let s = await startServer(dir);
    const annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    const ann = client(s.base); await ann.login('ann@example.com');
    for (let i = 0; i < 3; i++) assert.equal(reason(await put(ann, newItem({ id: `f_r${i}`, content: String(i).repeat(300 * KB) }))), undefined);
    const usage = s.app.ws.usage.get(`my:${annId}`);
    const total = s.app.ws.contentTotal;
    assert.ok(usage >= 900 * KB);
    await s.close();
    // Restarted with less content memory than is stored: it starts (with a warning), counts the same, and refuses more.
    const warn = console.warn; const warned = [];
    console.warn = (...a) => warned.push(a.join(' '));
    try { s = await startServer(dir, { contentMemoryMb: 0.5 }); } finally { console.warn = warn; }
    try {
      assert.ok(warned.some((w) => /Stored file contents .* more than the server keeps in memory/.test(w)), 'the admin is told');
      assert.equal(s.app.ws.usage.get(`my:${annId}`), usage);
      assert.equal(s.app.ws.contentTotal, total);
      const ann2 = client(s.base); await ann2.login('ann@example.com');
      const r = await put(ann2, newItem({ id: 'f_r9', content: 'more' }));
      assert.match(reason(r), /no room for more file contents/);
      // Existing documents still open and can shrink.
      assert.equal((await ann2.get('/api/items/f_r0/content')).status, 200);
      assert.equal(reason(await ann2.ops([patchOf(s, 'f_r0', { content: 'short' })])), undefined);
    } finally { await s.close(); }
  });
});

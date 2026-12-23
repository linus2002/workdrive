// Live editing and the saved file: rooms open documents from the file as saved (an old copy in someone's browser
// never goes back over newer work), saving follows the usual rules (quota, size, checkout) and tells everyone when
// it fails, a file too large to save refuses only what makes it larger, presentation media is found without
// searching every deck, and resumable uploads, orphan bytes and live streams hold up in real use.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { parseDocHtml, MAX_CONTENT_BYTES } from '../lib/rooms.js';
import { docHtml } from '../../src/editor/docCollab.js';
import { hashValue } from '../../src/data/sync/core.js';

const HEAD = '<div class="wd-doc" data-size="letter" data-orient="portrait" data-margins="normal" data-header="a &gt; b">';

describe('reading a document saved by a live room', () => {
  test('blocks come back exactly as written, nested elements, pictures and odd attributes included', () => {
    const c = {
      head: HEAD,
      blocks: [
        { id: 'a', html: '<p data-bid="a">One <b>two</b> <img src="data:image/png;base64,AAAA" alt="x > y"><br></p>' },
        { id: 'b-2', html: '<table data-bid="b-2"><tbody><tr><td><p>cell</p></td></tr></tbody></table>' },
        { id: 'c', html: '<ul data-bid="c" title="a<b"><li>x &lt; y</li><li><ul><li>deep</li></ul></li></ul>' },
        { id: 'd', html: '<hr data-bid="d">' },
      ],
    };
    assert.deepEqual(parseDocHtml(docHtml(c)), c);
  });
  test('HTML not written by a room (no block ids, text outside blocks, repeated ids) is left to the browser', () => {
    assert.equal(parseDocHtml(`${HEAD}<p>no id</p></div>`), null);
    assert.equal(parseDocHtml(`${HEAD}loose text<p data-bid="a">x</p></div>`), null);
    assert.equal(parseDocHtml(`${HEAD}<p data-bid="a">x</p><p data-bid="a">y</p></div>`), null);
    assert.equal(parseDocHtml('<p data-bid="a">x</p>'), null);
    assert.equal(parseDocHtml(null), null);
  });
});

describe('live rooms and the saved file', () => {
  let s; let ann; let bo; let cy; let annLive; let boLive; let cyLive; let boId; let cyId;
  before(async () => {
    s = await startServer();
    for (const [n, e] of [['Ann', 'ann'], ['Bo', 'bo'], ['Cy', 'cy']]) await addUser(s.app, { name: n, email: `${e}@example.com` });
    ann = client(s.base); bo = client(s.base); cy = client(s.base);
    await ann.login('ann@example.com'); await bo.login('bo@example.com'); await cy.login('cy@example.com');
    const st = await ann.state();
    boId = st.users.find((u) => u.email === 'bo@example.com').id;
    cyId = st.users.find((u) => u.email === 'cy@example.com').id;
    [annLive, boLive, cyLive] = await Promise.all([liveStream(s.base, ann), liveStream(s.base, bo), liveStream(s.base, cy)]);
  });
  after(() => { annLive.close(); boLive.close(); cyLive.close(); return s.close(); });
  const r = (c, live, id, path, body, cid = 'x') => c.post(`/api/rooms/${id}/${path}`, { conn: live.connId, cid, ...body });
  const newDoc = async (id, extra = {}) => {
    const v = { ...newItem({ id, name: `${id}.docx`, sharedWith: [{ userId: boId, role: 'editor' }] }), ext: 'docx', ...extra };
    assert.equal((await ann.ops([{ c: 'items', id, op: 'put', v }])).status, 200);
  };
  /** Everyone left and the room let go (as after its idle time). */
  const closeRoom = (id) => { s.app.rooms.flushAll(); s.app.rooms._rooms.delete(id); };

  test('a tab that slept through others’ work opens the saved document, never its old copy', async () => {
    const id = 'f_sleep';
    await newDoc(id);
    const j = await r(ann, annLive, id, 'join', { kind: 'doc' });
    assert.equal(j.data.content, null, 'never edited live: the first browser splits it into blocks');
    const old = { head: HEAD, blocks: [{ id: 'a', html: '<p data-bid="a">Draft</p>' }] };
    assert.equal((await r(ann, annLive, id, 'seed', { content: old, rev: j.data.rev })).status, 200);
    // Bo's laptop goes to sleep holding `old` (and the revision it came from) ...
    const boJoin = await r(bo, boLive, id, 'join', { kind: 'doc' }, 'y');
    const boRev = j.data.rev;
    // ... while Ann works for an hour and leaves.
    await r(ann, annLive, id, 'ops', { base: 1, ops: [{ t: 'put', id: 'a', html: '<p data-bid="a">Final text</p>', base: '<p data-bid="a">Draft</p>' }, { t: 'put', id: 'b', after: 'a', html: '<p data-bid="b">More</p>' }] });
    await r(ann, annLive, id, 'leave', {});
    s.app.rooms.leaveAll(boLive.connId);
    closeRoom(id);
    // Bo wakes up: the new room is made from the file as saved, and Bo's old copy is not taken.
    const back = await r(bo, boLive, id, 'join', { kind: 'doc', since: boJoin.data.seq, epoch: boJoin.data.epoch }, 'y');
    assert.deepEqual(back.data.content.blocks.map((b) => b.html), ['<p data-bid="a">Final text</p>', '<p data-bid="b">More</p>']);
    const seeded = await r(bo, boLive, id, 'seed', { content: old, rev: boRev }, 'y');
    assert.deepEqual(seeded.data.content.blocks.map((b) => b.html), ['<p data-bid="a">Final text</p>', '<p data-bid="b">More</p>'], 'the room keeps the saved content');
    s.app.rooms.flushAll();
    assert.match(s.app.ws.items[id].html, /Final text/);
    assert.doesNotMatch(s.app.ws.items[id].html, /Draft/);
  });

  test('a copy made before the file was last saved is refused when the room has no content', async () => {
    const id = 'f_stale';
    await newDoc(id, { html: `${HEAD}<p>written elsewhere</p></div>` });
    const j = await r(ann, annLive, id, 'join', { kind: 'doc' });
    assert.equal(j.data.content, null);
    const it = (await ann.state()).items[id];
    await ann.ops([{ c: 'items', id, op: 'patch', set: { html: `${HEAD}<p>newer</p></div>`, modifiedAt: Date.now() + 5 }, base: { html: hashValue(it.html) } }]);
    s.app.rooms._rooms.delete(id); // (the change from outside closes the room)
    await r(ann, annLive, id, 'join', { kind: 'doc' });
    const stale = await r(ann, annLive, id, 'seed', { content: { head: HEAD, blocks: [{ id: 'a', html: '<p data-bid="a">written elsewhere</p>' }] }, rev: j.data.rev });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'stale');
    assert.equal((await r(ann, annLive, id, 'seed', { content: { head: HEAD, blocks: [{ id: 'a', html: '<p data-bid="a">x</p>' }] } })).status, 409, 'no revision: refused too');
    assert.match(s.app.ws.items[id].html, /newer/);
  });

  test('a first live copy that doesn’t say what the stored document says never replaces it', async () => {
    const id = 'f_wrongseed';
    const text = 'Quarterly plan for the pilot. Hiring, budget and the product roadmap are reviewed every month by finance.';
    await newDoc(id, { html: `<h1>Plan</h1><p>${text}</p><p>Risks &amp; owners: Ada, Bo &#8212; reviewed monthly.</p>` });
    const j = await r(ann, annLive, id, 'join', { kind: 'doc' });
    assert.equal(j.data.content, null);
    // Placeholder text, an empty page, or only part of the document: refused, and the browser opens the file again.
    for (const blocks of [
      [{ id: 'a', html: `<p data-bid="a">${id}</p>` }, { id: 'b', html: '<p data-bid="b">This is sample content generated for the prototype file.</p>' }],
      [{ id: 'a', html: '<p data-bid="a"><br></p>' }],
      [{ id: 'a', html: '<h1 data-bid="a">Plan</h1>' }],
    ]) {
      const bad = await r(ann, annLive, id, 'seed', { content: { head: HEAD, blocks }, rev: j.data.rev });
      assert.equal(bad.status, 409, JSON.stringify(blocks));
      assert.equal(bad.data.code, 'stale');
    }
    assert.equal(s.app.rooms._rooms.get(id).content, null);
    // The browser's own tidy conversion of it (markup rewritten, entities read) is taken.
    const good = await r(ann, annLive, id, 'seed', { content: { head: HEAD, blocks: [
      { id: 'a', html: '<h1 data-bid="a">Plan</h1>' },
      { id: 'b', html: `<p data-bid="b">${text}</p>` },
      { id: 'c', html: '<p data-bid="c">Risks &amp; owners: Ada, Bo — reviewed monthly.</p>' },
    ] }, rev: j.data.rev });
    assert.equal(good.status, 200);
    s.app.rooms.flushAll();
    assert.match(s.app.ws.items[id].html, /Quarterly plan/);
  });

  test('a change that drops a file’s contents without setting any (a browser that let go of them) keeps them', async () => {
    const id = 'f_keepdeck';
    const deck = { slides: [{ id: 's1', shapes: [{ id: 'a', type: 'text', text: 'Keep me' }] }] };
    await newDoc(id, { ext: 'pptx', name: `${id}.pptx`, deck, html: `${HEAD}<p>notes</p></div>` });
    const it = s.app.ws.items[id];
    // Opening the file (a field that isn't an edit) together with the contents removed, with the right bases.
    const res = await ann.ops([{ c: 'items', id, op: 'patch', set: { lastOpened: Date.now() }, unset: ['deck', 'html'], base: { deck: hashValue(it.deck), html: hashValue(it.html) } }]);
    assert.equal(res.status, 200);
    assert.deepEqual(s.app.ws.items[id].deck, deck, 'the deck stays');
    assert.match(s.app.ws.items[id].html, /notes/);
    // A real change of contents (a restore: the old version's, null where it had none) still clears them.
    const cur = s.app.ws.items[id];
    assert.equal((await ann.ops([{ c: 'items', id, op: 'patch', set: { html: null }, unset: ['deck'], base: { deck: hashValue(cur.deck), html: hashValue(cur.html) } }])).status, 200);
    assert.equal(s.app.ws.items[id].deck, undefined);
  });

  test('a document too large to save refuses only changes that make it larger; nothing is half-applied', async () => {
    const id = 'f_big';
    await newDoc(id, { html: `${HEAD}<p data-bid="a">start</p></div>` });
    const j = await r(ann, annLive, id, 'join', { kind: 'doc' });
    assert.ok(j.data.content, 'opened from the saved file');
    const pic = (n) => `<p data-bid="p${n}"><img src="data:image/png;base64,${'A'.repeat(13 * 1024 * 1024)}"></p>`;
    assert.equal((await r(ann, annLive, id, 'ops', { base: j.data.seq, ops: [{ t: 'put', id: 'p1', after: 'a', html: pic(1) }] })).status, 200);
    const tooBig = await r(ann, annLive, id, 'ops', { base: j.data.seq + 1, ops: [{ t: 'put', id: 'p2', after: 'p1', html: pic(2) }, { t: 'put', id: 'a', html: '<p data-bid="a">typed</p>', base: '<p data-bid="a">start</p>' }] });
    assert.equal(tooBig.status, 413);
    assert.equal(tooBig.data.code, 'too_large');
    const room = s.app.rooms._rooms.get(id);
    assert.deepEqual(room.content.blocks.map((b) => b.id), ['a', 'p1'], 'rolled back as a whole');
    assert.equal(room.content.blocks[0].html, '<p data-bid="a">start</p>');
    assert.ok(MAX_CONTENT_BYTES > 13 * 1024 * 1024);
    // Removing the picture (with the typing) goes through.
    const smaller = await r(ann, annLive, id, 'ops', { base: j.data.seq + 1, ops: [{ t: 'del', id: 'p1' }, { t: 'put', id: 'a', html: '<p data-bid="a">typed</p>', base: '<p data-bid="a">start</p>' }] });
    assert.equal(smaller.status, 200);
    s.app.rooms.flushAll();
    assert.equal(s.app.ws.items[id].html, `${HEAD}<p data-bid="a">typed</p></div>`);
  });

  test('a failed save is told to everyone in the room, and that it works again', async () => {
    const id = 'f_failsave';
    await newDoc(id, { html: `${HEAD}<p data-bid="a">x</p></div>` });
    const j = await r(ann, annLive, id, 'join', { kind: 'doc' });
    await r(bo, boLive, id, 'join', { kind: 'doc' }, 'y');
    await r(ann, annLive, id, 'ops', { base: j.data.seq, ops: [{ t: 'put', id: 'a', html: '<p data-bid="a">kept</p>', base: '<p data-bid="a">x</p>' }] });
    const real = s.app.ws.patchItem;
    s.app.ws.patchItem = () => { throw new Error('SQLITE_FULL: database or disk is full'); };
    const errors = console.error; console.error = () => {};
    try { s.app.rooms.flushAll(); } finally { s.app.ws.patchItem = real; console.error = errors; }
    await until(() => boLive.events.some((e) => e.ev === 'room' && e.d.itemId === id && e.d.type === 'status' && e.d.saveError === 'disk'));
    assert.equal((await r(cy, cyLive, id, 'join', { kind: 'doc' }, 'z')).status, 403, '(Cy has no access)');
    assert.equal((await r(bo, boLive, id, 'join', { kind: 'doc' }, 'y2')).data.saveError, 'disk', 'someone joining is told too');
    s.app.rooms.flushAll();
    await until(() => boLive.events.some((e) => e.ev === 'room' && e.d.itemId === id && e.d.type === 'status' && e.d.saveError === null));
    assert.match(s.app.ws.items[id].html, /kept/);
  });

  test('saving counts the real size against the storage quota, whatever the browser says', async () => {
    const id = 'f_quota';
    await newDoc(id, { html: `${HEAD}<p data-bid="a">x</p></div>` });
    const j = await r(ann, annLive, id, 'join', { kind: 'doc' });
    const before = s.app.ws.org;
    const errors = console.error; console.error = () => {};
    try {
      const big = `<p data-bid="a">${'y'.repeat(200000)}</p>`;
      assert.equal((await r(ann, annLive, id, 'ops', { base: j.data.seq, ops: [{ t: 'put', id: 'a', html: big, base: '<p data-bid="a">x</p>' }], derived: { size: 1 } })).status, 200);
      // The quota goes down before the change is saved (one sent over the quota is refused at once: batchA6-server).
      s.app.ws.org = { ...before, userQuota: (s.app.ws.usage.get(`my:${s.app.ws.items[id].ownerId}`) || 0) + 50000 };
      s.app.rooms.flushAll();
      await until(() => annLive.events.some((e) => e.ev === 'room' && e.d.itemId === id && e.d.type === 'status' && e.d.saveError === 'quota'));
      assert.doesNotMatch(s.app.ws.items[id].html, /yyyy/, 'not saved over the quota');
      s.app.ws.org = before;
      s.app.rooms.flushAll();
    } finally { console.error = errors; s.app.ws.org = before; }
    assert.match(s.app.ws.items[id].html, /yyyy/);
    assert.ok(s.app.ws.items[id].size >= 200000, 'the size is the server’s own count, not the browser’s');
  });

  test('checked out by someone else: what was changed before is saved, the others become read-only and are told why', async () => {
    const id = 'f_lock';
    await newDoc(id, { html: `${HEAD}<p data-bid="a">x</p></div>` });
    const j = await r(bo, boLive, id, 'join', { kind: 'doc' }, 'y');
    await r(ann, annLive, id, 'join', { kind: 'doc' });
    await r(bo, boLive, id, 'ops', { base: j.data.seq, ops: [{ t: 'put', id: 'a', html: '<p data-bid="a">by Bo before</p>', base: '<p data-bid="a">x</p>' }] }, 'y');
    const it = (await ann.state()).items[id];
    const annId = it.ownerId;
    await ann.ops([{ c: 'items', id, op: 'patch', set: { lock: { by: annId, at: Date.now() } }, base: { lock: hashValue(it.lock) } }]);
    await until(() => boLive.events.some((e) => e.ev === 'room' && e.d.itemId === id && e.d.type === 'access' && e.d.canEdit === false && e.d.reason === 'locked'));
    assert.match(s.app.ws.items[id].html, /by Bo before/, 'saved at once');
    const refused = await r(bo, boLive, id, 'ops', { base: j.data.seq + 1, ops: [{ t: 'put', id: 'a', html: '<p data-bid="a">after</p>' }] }, 'y');
    assert.equal(refused.status, 403);
    assert.equal(refused.data.code, 'locked');
  });

  test('media in decks: found through the index, also for pictures a co-editor has just put in', async () => {
    const bytes = new TextEncoder().encode('a picture for the live deck');
    const mid = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32);
    assert.equal((await ann.put(`/api/media/${mid}`, bytes, 'image/png')).status, 200);
    const id = 'f_deckmedia';
    const v = { ...newItem({ id, name: 'Live.pptx', sharedWith: [{ userId: boId, role: 'editor' }] }), ext: 'pptx', deck: { slides: [{ id: 's1', shapes: [] }] } };
    await ann.ops([{ c: 'items', id, op: 'put', v }]);
    assert.equal((await bo.get(`/api/media/${mid}`)).status, 404, 'no deck Bo sees uses it yet');
    const j = await r(ann, annLive, id, 'join', { kind: 'deck' });
    await r(bo, boLive, id, 'join', { kind: 'deck' }, 'y');
    await r(ann, annLive, id, 'ops', { base: j.data.seq, ops: [{ t: 'addShape', sl: 's1', id: 'pic', shape: { kind: 'image', src: `wdmedia:${mid}` } }] });
    assert.equal((await bo.get(`/api/media/${mid}`)).status, 200, 'Bo is in the room: the picture shows before the deck is saved');
    assert.equal((await cy.get(`/api/media/${mid}`)).status, 404);
    s.app.rooms.flushAll();
    s.app.rooms.leaveAll(boLive.connId);
    assert.equal((await bo.get(`/api/media/${mid}`)).status, 200, 'saved: the index knows the deck uses it');
    // Shared with Cy afterwards: the index follows the item.
    const it = (await ann.state()).items[id];
    await ann.ops([{ c: 'items', id, op: 'patch', set: { sharedWith: [...it.sharedWith, { userId: cyId, role: 'viewer' }] }, base: { sharedWith: hashValue(it.sharedWith) } }]);
    assert.equal((await cy.get(`/api/media/${mid}`)).status, 200);
  });
});

describe('server housekeeping', () => {
  // Audit 7 S3: a day, not 15 (they count against no one's own storage limit meanwhile).
  test('bytes waiting for their item are kept for a day after they were first sent', async () => {
    const s = await startServer();
    try {
      const put = (key, days) => s.app.db.putBlob({ key, itemId: key, size: 1, mime: 'x', etag: 'e', uploader: 'u', createdAt: Date.now() - days * 86400000 });
      put('f_hours', 0.5); put('f_old', 2);
      await s.app.cleanOrphanBlobs();
      assert.ok(s.app.db.blob('f_hours'), 'kept while the browser is about to send the item');
      assert.equal(s.app.db.blob('f_old'), null);
    } finally { await s.close(); }
  });

  test('uploads in one request get far more than 5 minutes; resumable uploads carry on after a restart', async () => {
    let s = await startServer();
    assert.ok(s.app.server.requestTimeout >= 3600000 || s.app.server.requestTimeout === 0);
    await addUser(s.app, { name: 'Up', email: 'up@example.com' });
    let a = client(s.base);
    await a.login('up@example.com');
    const id = 'f_resume';
    await a.ops([{ c: 'items', id, op: 'put', v: newItem({ id, name: 'Big.bin' }) }]);
    const bytes = crypto.randomBytes(300000);
    const start = await a.post('/api/uploads', { key: id, size: bytes.length, type: 'application/octet-stream' });
    const up = start.data.id;
    assert.equal((await a.put(`/api/uploads/${up}?offset=0`, bytes.subarray(0, 100000))).data.offset, 100000);
    const dir = s.dataDir; const jar = new Map(a.jar);
    await s.close();
    s = await startServer(dir);
    a = client(s.base);
    for (const [k, v] of jar) a.jar.set(k, v);
    try {
      assert.equal((await a.get(`/api/uploads/${up}`)).data.offset, 100000, 'the upload is still there');
      assert.equal((await a.put(`/api/uploads/${up}?offset=100000`, bytes.subarray(100000))).data.offset, bytes.length);
      const done = await a.post(`/api/uploads/${up}/finish`);
      assert.equal(done.status, 200);
      assert.equal(done.data.etag, crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 32), 'the bytes are whole');
      assert.deepEqual(Buffer.from((await a.get(`/api/files/${id}`)).data), bytes);
      assert.equal(s.app.db.uploadSessions().length, 0);
    } finally { await s.close(); }
  });

  test('live streams are limited per sign-in, not per address (a whole office behind one address)', async () => {
    const s = await startServer();
    const streams = [];
    try {
      for (const e of ['o1', 'o2']) {
        await addUser(s.app, { name: e, email: `${e}@example.com` });
        const c = client(s.base);
        await c.login(`${e}@example.com`);
        for (let i = 0; i < 16; i++) streams.push(await liveStream(s.base, c)); // 32 from one address
      }
      assert.equal(streams.length, 32);
    } finally { for (const x of streams) x.close(); await s.close(); }
  });
});

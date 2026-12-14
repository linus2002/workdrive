// Audit 2, server (A): dismissing sensitive-data findings is for admins (or owners while the policy doesn't block),
// live co-editing and team-folder members follow the sharing and data protection policies, file request password
// digests never leave the server, kept previous bytes count against someone's storage and replacing a file counts
// its new size only, a failed request never throws away live edits, and rooms are bounded.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';
import { MEMBERS_PER_CONN, MEMBERS_PER_ROOM, JOINS_PER_MINUTE } from '../lib/rooms.js';

const reason = (r) => r.data?.rejected?.[0]?.reason;
const CARD = 'card 4111 1111 1111 1111';
const BLOCK = { enabled: true, action: 'block', minSeverity: 'medium', publicLinks: true, external: true, detectors: {} };
const sheet = (data) => ({ id: 'S1', name: 'Sheet1', data, fmt: {}, colFmt: {}, rowFmt: {}, colW: {}, rowH: {}, hiddenRows: [], hiddenCols: [], merges: [], freeze: { r: 0, c: 0 }, cf: [], filter: null, grid: true, objects: [], notes: {}, links: {}, sparks: {}, print: {}, validation: [], outline: { rows: [], cols: [] } });
const book = (data = [['a1', 'b1'], ['a2', 'b2']]) => ({ sheets: [sheet(data)] });
const setPolicies = (s, p) => { s.app.ws.org = { ...s.app.ws.org, domain: 'acme.ph', policies: { ...s.app.ws.org.policies, ...p } }; };

describe('audit 2 (A): workspace policies', () => {
  let s; let ann; let bob; let adm; let annId; let bobId; let admId; let outId;
  before(async () => {
    s = await startServer();
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@acme.ph' });
    admId = await addUser(s.app, { name: 'Adm', email: 'adm@acme.ph', role: 'Admin' });
    outId = await addUser(s.app, { name: 'Out', email: 'out@gmail.com', role: 'Guest' });
    ann = client(s.base); bob = client(s.base); adm = client(s.base);
    await ann.login('ann@acme.ph'); await bob.login('bob@acme.ph'); await adm.login('adm@acme.ph');
  });
  after(() => s.close());
  const patch = (c, id, set) => c.ops([{ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) }]);
  const link = (t) => ({ enabled: true, access: 'anyone', role: 'viewer', token: `tok_auditA_${t}`.padEnd(24, 'x') });

  test('S1: under "block" only an admin can dismiss findings; then the public link goes through', async () => {
    setPolicies(s, { externalSharing: true, dlp: BLOCK });
    // (The admin sees it, as a viewer: an admin may dismiss findings on anything they can see.)
    await ann.ops([{ c: 'items', id: 'f_s1', op: 'put', v: newItem({ id: 'f_s1', name: 'd.txt', content: CARD, sharedWith: [{ userId: bobId, role: 'editor' }, { userId: admId, role: 'viewer' }] }) }]);
    assert.match(reason(await patch(ann, 'f_s1', { link: link('a') })), /data protection/);
    assert.match(reason(await patch(bob, 'f_s1', { dlpIgnore: ['card'], dlpIgnoreOf: 1 })), /administrator/, 'an editor can’t');
    assert.match(reason(await patch(ann, 'f_s1', { dlpIgnore: ['card'], dlpIgnoreOf: 1 })), /administrator/, 'nor the owner, while the policy blocks');
    assert.equal(s.app.ws.items.f_s1.dlpIgnore, undefined);
    assert.match(reason(await patch(ann, 'f_s1', { link: link('a') })), /data protection/, 'still blocked');
    assert.equal(reason(await patch(adm, 'f_s1', { dlpIgnore: ['card'], dlpIgnoreOf: 1 })), undefined, 'an admin can');
    assert.equal(reason(await patch(ann, 'f_s1', { link: link('a') })), undefined, 'dismissed by an admin: the link is allowed');
    // Taking a dismissal back is the same decision.
    assert.match(reason(await c2unset(bob, 'f_s1')), /administrator/);
    // Other edits by an editor still go through (the dismissal fields untouched).
    assert.equal(reason(await patch(bob, 'f_s1', { description: 'notes' })), undefined);
  });
  const c2unset = (c, id) => c.ops([{ c: 'items', id, op: 'patch', unset: ['dlpIgnore'], base: { dlpIgnore: hashValue(s.app.ws.items[id].dlpIgnore) } }]);

  test('S1: a new item carrying dismissals and a link: the dismissals are left behind and the link is refused', async () => {
    setPolicies(s, { externalSharing: true, dlp: BLOCK });
    const r = await ann.ops([{ c: 'items', id: 'f_s1b', op: 'put', v: { ...newItem({ id: 'f_s1b', name: 'e.txt', content: CARD }), dlpIgnore: ['card'], dlpIgnoreOf: 1, link: link('b') } }]);
    assert.match(reason(r), /data protection/);
    assert.equal(s.app.ws.items.f_s1b, undefined);
    // Without the link: created, without the dismissals.
    assert.equal(reason(await ann.ops([{ c: 'items', id: 'f_s1b', op: 'put', v: { ...newItem({ id: 'f_s1b', name: 'e.txt', content: CARD }), dlpIgnore: ['card'], dlpIgnoreOf: 1 } }])), undefined);
    assert.equal(s.app.ws.items.f_s1b.dlpIgnore, undefined);
  });

  test('S1: when the policy only warns, the owner may dismiss and an editor still can’t', async () => {
    setPolicies(s, { externalSharing: true, dlp: { ...BLOCK, action: 'warn' } });
    await ann.ops([{ c: 'items', id: 'f_s1c', op: 'put', v: newItem({ id: 'f_s1c', name: 'w.txt', content: CARD, sharedWith: [{ userId: bobId, role: 'editor' }] }) }]);
    assert.match(reason(await patch(bob, 'f_s1c', { dlpIgnore: ['card'], dlpIgnoreOf: 1 })), /administrator/);
    assert.equal(reason(await patch(ann, 'f_s1c', { dlpIgnore: ['card'], dlpIgnoreOf: 1 })), undefined);
    assert.deepEqual(s.app.ws.items.f_s1c.dlpIgnore, ['card']);
    assert.match(reason(await patch(ann, 'f_s1c', { dlpIgnore: 'card' })), /Invalid/, 'shape checked');
  });

  test('S3: adding someone to a team folder follows the sharing policy and the data protection policy', async () => {
    setPolicies(s, { externalSharing: false, dlp: BLOCK });
    assert.equal(reason(await ann.ops([{ c: 'teams', id: 't_s3', op: 'put', v: { id: 't_s3', name: 'Sec', members: [{ userId: annId, role: 'admin' }] } }])), undefined);
    assert.match(reason(await ann.ops([{ c: 'teams', id: 't_s3x', op: 'put', v: { id: 't_s3x', name: 'X', members: [{ userId: annId, role: 'admin' }, { userId: outId, role: 'viewer' }] } }])), /outside the organization/, 'a new team with an outsider');
    await ann.ops([{ c: 'items', id: 'f_s3', op: 'put', v: { ...newItem({ id: 'f_s3', name: 't.txt', content: CARD }), space: 't_s3' } }]);
    const members = () => s.app.ws.lists.get('teams').map.get('t_s3').v.members;
    const add = (who, role = 'viewer') => ann.ops([{ c: 'teams', id: 't_s3', op: 'patch', set: { members: [...members(), { userId: who, role }] }, base: { members: hashValue(members()) } }]);
    assert.match(reason(await add(outId)), /outside the organization is turned off/);
    // External sharing allowed, but the folder holds a card number and the policy blocks sharing it outside.
    setPolicies(s, { externalSharing: true, dlp: BLOCK });
    assert.match(reason(await add(outId)), /data protection/);
    // An allowed-domains list limits who can be added too.
    setPolicies(s, { externalSharing: true, allowedDomains: 'partner.com', dlp: { ...BLOCK, enabled: false } });
    assert.match(reason(await add(outId)), /not allowed by policy/);
    setPolicies(s, { externalSharing: true, allowedDomains: '', dlp: BLOCK });
    assert.equal(reason(await add(bobId)), undefined, 'someone from the organization: fine');
    const out = client(s.base); await out.login('out@gmail.com');
    assert.equal((await out.state()).items.f_s3, undefined, 'the outsider never got in');
    // Without sensitive data, an outsider may be added (sharing allowed), and from then on new sensitive content is
    // checked like any shared-outside file.
    assert.equal(reason(await ann.ops([{ c: 'items', id: 'f_s3', op: 'patch', set: { content: 'nothing here' }, base: { content: hashValue(CARD) } }])), undefined);
    assert.equal(reason(await add(outId)), undefined);
    assert.match(reason(await ann.ops([{ c: 'items', id: 'f_s3', op: 'patch', set: { content: CARD }, base: { content: hashValue('nothing here') } }])), /data protection/);
  });

  test('S4: a file request’s password digest never leaves the server; keeping the password still works', async () => {
    setPolicies(s, { externalSharing: true, dlp: { ...BLOCK, enabled: false } });
    await ann.ops([{ c: 'items', id: 'd_s4', op: 'put', v: newItem({ id: 'd_s4', type: 'folder', name: 'Req', sharedWith: [{ userId: bobId, role: 'viewer' }] }) }]);
    const { hashSecret } = await import('../../src/data/storage/secrets.js');
    const sh = await hashSecret('let me in');
    const bobLive = await liveStream(s.base, bob);
    try {
      const r = await ann.ops([{ c: 'fileRequests', id: 'fr_s4_0123456789abcdefghij', op: 'put', v: { id: 'fr_s4_0123456789abcdefghij', title: 't', folderId: 'd_s4', enabled: true, uploads: [], secretHash: sh } }]);
      assert.equal(reason(r), undefined);
      assert.deepEqual(r.data.changes.find((x) => x.id === 'fr_s4_0123456789abcdefghij').v.secretHash, { alg: 'hidden' }, 'not even to its maker');
      const fr = (await bob.state()).fileRequests.find((x) => x.id === 'fr_s4_0123456789abcdefghij');
      assert.deepEqual(fr.secretHash, { alg: 'hidden' });
      assert.deepEqual((await ann.state()).fileRequests.find((x) => x.id === 'fr_s4_0123456789abcdefghij').secretHash, { alg: 'hidden' });
      await until(() => bobLive.events.some((e) => e.ev === 'changes' || e.ev === 'change' || JSON.stringify(e.d).includes('fr_s4_0123456789abcdefghij')));
      assert.ok(!JSON.stringify(bobLive.events).includes(sh.hash), 'not in live updates either');
      // A change made on the masked copy (as the browser has it) keeps the password.
      const shown = (await ann.state()).fileRequests.find((x) => x.id === 'fr_s4_0123456789abcdefghij');
      const p = await ann.ops([{ c: 'fileRequests', id: 'fr_s4_0123456789abcdefghij', op: 'patch', set: { title: 'new', secretHash: shown.secretHash }, base: { title: hashValue(shown.title), secretHash: hashValue(shown.secretHash) } }]);
      assert.equal(reason(p), undefined);
      const stored = s.app.ws.lists.get('fileRequests').map.get('fr_s4_0123456789abcdefghij').v;
      assert.equal(stored.title, 'new');
      assert.deepEqual(stored.secretHash, sh);
      // Sending the same entry again (a retry, from the masked copy) is no clash.
      assert.equal(reason(await ann.ops([{ c: 'fileRequests', id: 'fr_s4_0123456789abcdefghij', op: 'put', v: shown.title === 'new' ? shown : { ...shown, title: 'new' } }])), undefined);
    } finally { bobLive.close(); }
  });
});

describe('audit 2 (A): live rooms', () => {
  let s; let ann; let bob; let live; let bobLive; let outId; let bobId;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    bobId = await addUser(s.app, { name: 'Bob', email: 'bob@acme.ph' });
    outId = await addUser(s.app, { name: 'Out', email: 'out@gmail.com' });
    ann = client(s.base); await ann.login('ann@acme.ph');
    bob = client(s.base); await bob.login('bob@acme.ph');
    setPolicies(s, { externalSharing: true, dlp: BLOCK });
    [live, bobLive] = await Promise.all([liveStream(s.base, ann), liveStream(s.base, bob)]);
  });
  after(() => { live.close(); bobLive.close(); return s.close(); });
  const room = (c, l, id, path, body, cid = 'x') => c.post(`/api/rooms/${id}/${path}`, { conn: l.connId, cid, ...body });
  const newBook = async (id, sharedWith, extra = {}) => {
    const it = { ...newItem({ id, name: `${id}.xlsx`, sharedWith }), ext: 'xlsx', book: book(), ...extra };
    assert.equal(reason(await ann.ops([{ c: 'items', id, op: 'put', v: it }])), undefined);
  };

  test('S2: sensitive data typed into a file shared outside is refused; others’ edits and harmless ones are kept', async () => {
    const id = 'f_s2';
    await newBook(id, [{ userId: outId, role: 'viewer' }, { userId: bobId, role: 'editor' }]);
    const j = await room(ann, live, id, 'join', { kind: 'book' });
    assert.equal(j.status, 200);
    await room(bob, bobLive, id, 'join', { kind: 'book' }, 'y');
    const ok = await room(bob, bobLive, id, 'ops', { base: j.data.seq, bid: 'b1', ops: [{ t: 'cell', s: 'S1', r: 1, c: 1, v: 'by Bob' }] }, 'y');
    assert.equal(ok.status, 200);
    const bad = await room(ann, live, id, 'ops', { base: ok.data.seq, bid: 'a1', ops: [{ t: 'cell', s: 'S1', r: 0, c: 0, v: CARD }] });
    assert.equal(bad.status, 400, 'refused like other refused changes (the browser takes it back and says why)');
    assert.equal(bad.data.code, 'dlp');
    assert.match(bad.data.error, /data protection/);
    // Preview text alone can't carry it in either.
    await room(ann, live, id, 'ops', { base: ok.data.seq, ops: [], derived: { content: CARD } });
    const fine = await room(ann, live, id, 'ops', { base: ok.data.seq, bid: 'a2', ops: [{ t: 'cell', s: 'S1', r: 0, c: 1, v: 'harmless' }] });
    assert.equal(fine.status, 200);
    s.app.rooms.flushAll();
    const saved = s.app.ws.items[id];
    assert.deepEqual(saved.book.sheets[0].data[0], ['a1', 'harmless']);
    assert.equal(saved.book.sheets[0].data[1][1], 'by Bob');
    assert.ok(!String(saved.content || '').includes('4111'), 'no sensitive preview text stored');
    // Not shared outside: no check.
    const id2 = 'f_s2b';
    await newBook(id2, []);
    const j2 = await room(ann, live, id2, 'join', { kind: 'book' });
    assert.equal((await room(ann, live, id2, 'ops', { base: j2.data.seq, bid: 'c1', ops: [{ t: 'cell', s: 'S1', r: 0, c: 0, v: CARD }] })).status, 200);
    s.app.rooms.flushAll();
    assert.equal(s.app.ws.items[id2].book.sheets[0].data[0][0], CARD);
    s.app.rooms.leaveAll(live.connId); s.app.rooms.leaveAll(bobLive.connId);
  });

  test('S2: a folder above with a public link counts too (documents)', async () => {
    await ann.ops([{ c: 'items', id: 'd_s2', op: 'put', v: newItem({ id: 'd_s2', type: 'folder', name: 'Pub' }) }]);
    const tok = { enabled: true, access: 'anyone', role: 'viewer', token: 'tok_auditA_pubfolder_xx' };
    assert.equal(reason(await ann.ops([{ c: 'items', id: 'd_s2', op: 'patch', set: { link: tok }, base: { link: hashValue(null) } }])), undefined);
    const id = 'f_s2doc';
    const HEAD = '<div class="wd-doc" data-size="letter">';
    const v = { ...newItem({ id, name: 'D.docx', parentId: 'd_s2' }), ext: 'docx', html: `${HEAD}<p data-bid="a">x</p></div>` };
    assert.equal(reason(await ann.ops([{ c: 'items', id, op: 'put', v }])), undefined);
    const j = await room(ann, live, id, 'join', { kind: 'doc' });
    const bad = await room(ann, live, id, 'ops', { base: j.data.seq, ops: [{ t: 'put', id: 'a', html: '<p data-bid="a">pay <b>4111 1111</b> 1111 1111</p>', base: '<p data-bid="a">x</p>' }] });
    assert.equal(bad.status, 400);
    assert.equal(bad.data.code, 'dlp');
    s.app.rooms.leaveAll(live.connId);
  });

  test('S7: a request whose transaction fails never throws away a room’s unsaved edits', async () => {
    const id = 'f_s7';
    await newBook(id, [{ userId: bobId, role: 'editor' }]);
    const j = await room(ann, live, id, 'join', { kind: 'book' });
    await room(bob, bobLive, id, 'join', { kind: 'book' }, 'y');
    assert.equal((await room(bob, bobLive, id, 'ops', { base: j.data.seq, bid: 'b7', ops: [{ t: 'cell', s: 'S1', r: 0, c: 0, v: 'unsaved by Bob' }] }, 'y')).status, 200);
    const r0 = s.app.rooms._rooms.get(id);
    assert.ok(r0.dirty, 'not saved yet');
    // The next request's transaction fails at the end (as a full disk or a database error would).
    const ws = s.app.ws;
    const persist = ws.persist;
    ws.persist = () => { ws.persist = persist; throw new Error('disk I/O error (test)'); };
    const failed = await ann.ops([{ c: 'items', id: 'f_s7other', op: 'put', v: newItem({ id: 'f_s7other', name: 'o.txt' }) }]);
    assert.ok(failed.status >= 400);
    assert.equal(ws.items.f_s7other, undefined, 'undone');
    s.app.rooms.recheck();
    assert.equal(s.app.rooms._rooms.get(id), r0, 'the room stays');
    assert.ok(!bobLive.events.some((e) => e.ev === 'room' && e.d.itemId === id && e.d.type === 'reload'), 'nobody is told to reload');
    s.app.rooms.flushAll();
    assert.equal(ws.items[id].book.sheets[0].data[0][0], 'unsaved by Bob', 'and the edits are saved');
    // A real change from outside still closes the room.
    const it = ws.items[id];
    await ann.ops([{ c: 'items', id, op: 'patch', set: { book: book([['restored']]) }, base: { book: hashValue(it.book) } }]);
    s.app.rooms.recheck();
    assert.equal(s.app.rooms._rooms.get(id), undefined);
    s.app.rooms.leaveAll(live.connId); s.app.rooms.leaveAll(bobLive.connId);
  });

  test('S8: open files per connection, people per room and joins per minute are bounded', async () => {
    const ids = [];
    for (let i = 0; i <= MEMBERS_PER_CONN; i++) { const id = `f_s8_${i}`; ids.push(id); await newBook(id, []); }
    for (let i = 0; i < MEMBERS_PER_CONN; i++) assert.equal((await room(ann, live, ids[i], 'join', { kind: 'book' })).status, 200);
    assert.equal((await room(ann, live, ids[0], 'join', { kind: 'book' })).status, 200, 'joining again is fine');
    const over = await room(ann, live, ids[MEMBERS_PER_CONN], 'join', { kind: 'book' });
    assert.equal(over.status, 429);
    s.app.rooms.leaveAll(live.connId);
    // People per room (connections made up: a room only keys members by them).
    const rooms = s.app.rooms;
    for (let i = 0; i < MEMBERS_PER_ROOM; i++) rooms.join(`fake${i}`, 'c', s.app.ws.items[ids[0]].ownerId, ids[0], 'book');
    assert.throws(() => rooms.join('fakeLast', 'c', s.app.ws.items[ids[0]].ownerId, ids[0], 'book'), (e) => e.status === 429);
    for (let i = 0; i < MEMBERS_PER_ROOM; i++) rooms.leaveAll(`fake${i}`);
    // Joins per minute on one connection.
    const userId = s.app.ws.items[ids[1]].ownerId;
    for (let i = 0; i < JOINS_PER_MINUTE; i++) { rooms.join('churn', `c${i}`, userId, ids[1], 'book'); rooms.leave('churn', `c${i}`, ids[1]); }
    assert.throws(() => rooms.join('churn', 'cLast', userId, ids[1], 'book'), (e) => e.status === 429);
    rooms.leaveAll('churn');
    assert.doesNotThrow(() => rooms.join('churn', 'cAfter', userId, ids[1], 'book'), 'a connection that closed starts afresh');
    rooms.leaveAll('churn');
  });
});

describe('audit 2 (A): storage of replaced and kept bytes', () => {
  let s; let ann; let annId;
  const MB = 1024 * 1024;
  before(async () => {
    s = await startServer(undefined, { userQuotaMb: 3 });
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    ann = client(s.base); await ann.login('ann@acme.ph');
  });
  after(() => s.close());
  const mb = (n, fill) => new Uint8Array(n * MB).fill(fill);
  const priors = (id) => s.app.db.blobsOfItem(`~prior:${id}`);

  test('S6: replacing a file counts its new size, not old + new', async () => {
    await ann.ops([{ c: 'items', id: 'f_q', op: 'put', v: newItem({ id: 'f_q', name: 'q.bin' }) }]);
    assert.equal((await ann.put('/api/files/f_q', mb(2, 1))).status, 200);
    const r = await ann.put('/api/files/f_q', mb(2, 2));
    assert.equal(r.status, 200, r.data?.error);
    // A resumable upload replacing it is counted the same way.
    const st = await ann.post('/api/uploads', { key: 'f_q', size: 2 * MB });
    assert.equal(st.status, 200, st.data?.error);
    assert.equal((await ann.req('DELETE', `/api/uploads/${st.data.id}`)).status, 200);
    // Something new that doesn't fit is still refused.
    await ann.ops([{ c: 'items', id: 'f_q2', op: 'put', v: newItem({ id: 'f_q2', name: 'q2.bin' }) }]);
    assert.equal((await ann.put('/api/files/f_q2', mb(2, 3))).status, 413);
  });

  test('S5: kept previous bytes count against their uploader, and go first when they’d take them over the limit', async () => {
    // From the test before: 2 MB stored, and the 2 MB replaced were kept aside, then dropped (4 MB > 3 MB).
    await until(() => priors('f_q').length === 0);
    assert.ok(s.app.db.bytesOfUploader(annId) <= 3 * MB);
    await ann.ops([{ c: 'items', id: 'f_p', op: 'put', v: newItem({ id: 'f_p', name: 'p.bin' }) }]);
    assert.equal((await ann.put('/api/files/f_p', new Uint8Array(1000).fill(7))).status, 200);
    assert.equal((await ann.put('/api/files/f_p', new Uint8Array(1000).fill(8))).status, 200);
    const p = priors('f_p');
    assert.equal(p.length, 1, 'kept when there is room');
    assert.equal(p[0].uploader, annId, 'counted against whoever uploaded them');
    // Repeated replacements: kept bytes never take anyone past the limit (≈4× before).
    for (let i = 0; i < 4; i++) assert.equal((await ann.put('/api/files/f_q', mb(2, 10 + i))).status, 200);
    await until(() => s.app.db.bytesOfUploader(annId) <= 3 * MB);
    assert.ok(priors('f_p').length <= 1);
  });
});

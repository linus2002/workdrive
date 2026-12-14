// Opening a file never writes to it: the live copy a browser makes from an uploaded .pptx (or .xlsx) is saved over
// the file only with the first real change.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { hashValue } from '../../src/data/sync/core.js';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';

const DECK = { size: '16:9', theme: 'office', slides: [{ id: 's1', shapes: [{ id: 't', kind: 'text', x: 10, y: 10, w: 100, h: 40, html: '<p>Title</p>' }] }] };

describe('a seeded live room saves only after a change', () => {
  let s; let ann; let bo; let annLive; let boLive; let boId;
  before(async () => {
    s = await startServer();
    for (const [n, e] of [['Ann', 'ann'], ['Bo', 'bo']]) await addUser(s.app, { name: n, email: `${e}@example.com` });
    ann = client(s.base); bo = client(s.base);
    await ann.login('ann@example.com'); await bo.login('bo@example.com');
    boId = (await ann.state()).users.find((u) => u.email === 'bo@example.com').id;
    [annLive, boLive] = await Promise.all([liveStream(s.base, ann), liveStream(s.base, bo)]);
  });
  after(() => { annLive.close(); boLive.close(); return s.close(); });
  const r = (c, live, id, path, body) => c.post(`/api/rooms/${id}/${path}`, { conn: live.connId, cid: 'x', ...body });

  test('opening (seed, preview values, leaving) leaves the file as it was; the first edit saves it', async () => {
    const id = 'f_a4deck';
    const v = { ...newItem({ id, name: 'Uploaded.pptx', sharedWith: [{ userId: boId, role: 'editor' }] }), ext: 'pptx' };
    assert.equal((await ann.ops([{ c: 'items', id, op: 'put', v }])).status, 200);
    const before0 = (await ann.state()).items[id];
    // Bo (an editor) only opens it.
    const j = await r(bo, boLive, id, 'join', { kind: 'deck' });
    assert.equal(j.data.content, null);
    assert.equal((await r(bo, boLive, id, 'seed', { content: DECK, rev: j.data.rev })).status, 200);
    assert.equal((await r(bo, boLive, id, 'ops', { base: 1, ops: [], derived: { slides: [{ title: 'Title', body: '' }] } })).status, 200);
    s.app.rooms.flushAll();
    await r(bo, boLive, id, 'leave', {});
    s.app.rooms.flushAll();
    let it = (await ann.state()).items[id];
    assert.equal(it.deck ?? null, null, 'no converted deck saved over the file');
    assert.equal(it.version || 1, before0.version || 1, 'no new version');
    assert.equal(it.modifiedBy, before0.modifiedBy, 'opening doesn’t make Bo the last to modify it');
    assert.equal(it.modifiedAt, before0.modifiedAt);

    // Bo opens it again and changes something: now it is saved.
    s.app.rooms._rooms.delete(id);
    const j2 = await r(bo, boLive, id, 'join', { kind: 'deck' });
    assert.equal(j2.data.content, null, 'still nothing stored: the next opener converts it again');
    await r(bo, boLive, id, 'seed', { content: DECK, rev: j2.data.rev });
    assert.equal((await r(bo, boLive, id, 'ops', { base: 1, ops: [{ t: 'shf', sl: 's1', id: 't', f: 'x', v: 300 }] })).status, 200);
    s.app.rooms.flushAll();
    it = (await ann.state()).items[id];
    assert.equal(it.deck.slides[0].shapes[0].x, 300);
    assert.equal(it.modifiedBy, boId);
  });

  test('a new version arriving before anyone edits the converted copy closes the room', async () => {
    const id = 'f_a4deck2';
    const v = { ...newItem({ id, name: 'Other.pptx' }), ext: 'pptx' };
    assert.equal((await ann.ops([{ c: 'items', id, op: 'put', v }])).status, 200);
    const j = await r(ann, annLive, id, 'join', { kind: 'deck' });
    await r(ann, annLive, id, 'seed', { content: DECK, rev: j.data.rev });
    assert.ok(s.app.rooms._rooms.has(id));
    // A new version uploaded (the file's bytes become version 1; it is now version 2).
    const set = { version: 2, versions: [{ id: 'v_a4', no: 1, at: 1, size: 5, stored: true }] };
    const res = await ann.ops([{ c: 'items', id, op: 'patch', set, base: { version: hashValue(s.app.ws.items[id].version), versions: hashValue(s.app.ws.items[id].versions) } }]);
    assert.deepEqual(res.data.rejected, []);
    await until(() => !s.app.rooms._rooms.has(id)); // the out-of-date copy is dropped
  });
});

// Large files are sent without their contents (fetched when opened): sign-in and live updates stay small, and a
// browser that never loaded a file's contents can't write over them.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem, liveStream, until } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

describe('large file contents on request', () => {
  let s; let ann; let bo; let annId; let boId; let live;
  const big = `<p>${'x'.repeat(200000)}</p>`;
  before(async () => {
    s = await startServer();
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    boId = await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    ann = client(s.base); bo = client(s.base);
    await ann.login('ann@example.com'); await bo.login('bo@example.com');
    const it = { ...newItem({ id: 'f_big', name: 'Big.docx', sharedWith: [{ userId: boId, role: 'editor' }] }), ext: 'docx', html: big, content: 'short text for search' };
    assert.deepEqual((await ann.ops([{ c: 'items', id: 'f_big', op: 'put', v: it }])).data.rejected, []);
    live = await liveStream(s.base, bo);
  });
  after(() => { live.close(); return s.close(); });

  test('sent without contents (text kept); contents on request, with access', async () => {
    const st = (await bo.get('/api/state')).data.state;
    const seen = st.items.f_big;
    assert.equal(seen.html, undefined);
    assert.equal(seen.content, 'short text for search', 'the plain text still comes (search)');
    assert.ok(seen._lazy?.sig);
    assert.deepEqual(seen._lazy.fields, ['html']);
    assert.ok(JSON.stringify(st).length < 50000, 'the workspace snapshot stays small');
    const c = await bo.get('/api/items/f_big/content');
    assert.equal(c.status, 200);
    assert.equal(c.data.html, big);
    assert.equal(c.data.sig, seen._lazy.sig);
    const cy = client(s.base); await addUser(s.app, { name: 'Cy', email: 'cy@example.com' }); await cy.login('cy@example.com');
    assert.equal((await cy.get('/api/items/f_big/content')).status, 404);
  });

  test('a change to the contents reaches others as a new marker, not the contents', async () => {
    const before = s.app.ws.items.f_big;
    const html2 = `<p>${'y'.repeat(200000)}</p>`;
    const r = await ann.ops([{ c: 'items', id: 'f_big', op: 'patch', set: { html: html2, modifiedAt: Date.now() + 1 }, base: { html: hashValue(before.html), modifiedAt: hashValue(before.modifiedAt) } }]);
    assert.deepEqual(r.data.rejected, []);
    await until(() => live.events.some((e) => e.ev === 'delta' && JSON.stringify(e.d).includes('f_big')));
    const d = JSON.stringify(live.events.filter((e) => e.ev === 'delta'));
    assert.ok(!d.includes('yyyyyyyyyy'), 'the contents are not pushed to Bo');
    assert.ok(d.includes('_lazy'), 'the new marker is');
  });

  test('a browser that never loaded the contents cannot write over them; one that did can', async () => {
    const cur = s.app.ws.items.f_big;
    const blind = await bo.ops([{ c: 'items', id: 'f_big', op: 'patch', set: { html: '<p>oops</p>' }, base: { html: hashValue(undefined) } }]);
    assert.equal(blind.data.rejected.length, 1);
    assert.equal(s.app.ws.items.f_big.html, cur.html);
    const ok = await bo.ops([{ c: 'items', id: 'f_big', op: 'patch', set: { html: '<p>edited</p>' }, base: { html: hashValue(cur.html) } }]);
    assert.deepEqual(ok.data.rejected, []);
    // Small again: the contents come with the file, no marker.
    const st = (await ann.get('/api/state')).data.state;
    assert.equal(st.items.f_big.html, '<p>edited</p>');
    assert.equal(st.items.f_big._lazy, undefined);
  });
});

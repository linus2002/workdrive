// "Request access" to a folder you can't open: its owner is notified (once a day per person), nothing is revealed.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';

describe('request access', () => {
  let s; let ann; let bo; let annId;
  before(async () => {
    s = await startServer();
    annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    ann = client(s.base); bo = client(s.base);
    await ann.login('ann@example.com'); await bo.login('bo@example.com');
    await ann.ops([{ c: 'items', id: 'd_priv', op: 'put', v: newItem({ id: 'd_priv', name: 'Contracts', type: 'folder' }) }]);
  });
  after(() => s.close());
  const notesFor = (u) => [...s.app.ws.lists.get('notifications').map.values()].map((e) => e.v).filter((n) => n.userId === u);

  test('the owner gets one notification with a link to share it', async () => {
    const r = await bo.ops([{ c: 'items', id: 'd_priv', op: 'requestAccess' }]);
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.rejected, []);
    const n = notesFor(annId).filter((x) => /asked for access/.test(x.text));
    assert.equal(n.length, 1);
    assert.match(n[0].text, /Contracts.*bo@example.com/);
    assert.match(n[0].link, /share=d_priv/);
    assert.equal(r.data.changes.find((c) => c.id === 'd_priv')?.v ?? null, null, 'Bo still sees nothing of it');
    await bo.ops([{ c: 'items', id: 'd_priv', op: 'requestAccess' }]);
    assert.equal(notesFor(annId).filter((x) => /asked for access/.test(x.text)).length, 1, 'asking again the same day adds nothing');
    // The owner asking for her own folder does nothing.
    await ann.ops([{ c: 'items', id: 'd_priv', op: 'requestAccess' }]);
    assert.equal(notesFor(annId).filter((x) => /asked for access/.test(x.text)).length, 1);
  });
});

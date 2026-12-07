// The change journal (restore a folder to a date) is written by the server; browsers can't add made-up history.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

describe('change journal', () => {
  let s; let ann;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    ann = client(s.base); await ann.login('ann@example.com');
  });
  after(() => s.close());
  const journal = () => [...s.app.ws.lists.get('journal').map.values()].map((e) => e.v);

  test('real changes are recorded with what was there before; browser entries are not kept', async () => {
    await ann.ops([{ c: 'items', id: 'f_j1', op: 'put', v: newItem({ id: 'f_j1', name: 'Plan.docx' }) }]);
    const cur = s.app.ws.items.f_j1;
    await ann.ops([{ c: 'items', id: 'f_j1', op: 'patch', set: { name: 'Plan v2.docx' }, base: { name: hashValue(cur.name) } }]);
    const j = journal().filter((e) => e.itemId === 'f_j1');
    assert.deepEqual(j.map((e) => e.kind).sort(), ['change', 'create']);
    assert.equal(j.find((e) => e.kind === 'change').before.name, 'Plan.docx');
    const forged = await ann.ops([{ c: 'journal', id: 'j_fake', op: 'put', v: { id: 'j_fake', at: 1, itemId: 'f_j1', kind: 'change', before: { name: 'Hacked' } } }]);
    assert.equal(forged.status, 200);
    assert.ok(!journal().some((e) => e.id === 'j_fake'), 'not kept');
  });
});

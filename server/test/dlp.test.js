// Data protection policy "block" is enforced by the server for the text it has (documents, sheets, text files).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue } from '../../src/data/sync/core.js';

describe('data protection (server)', () => {
  let s; let ann; let colleague; let outsider;
  before(async () => {
    s = await startServer();
    await addUser(s.app, { name: 'Ann', email: 'ann@acme.ph' });
    colleague = await addUser(s.app, { name: 'Col', email: 'col@acme.ph' });
    outsider = await addUser(s.app, { name: 'Out', email: 'out@gmail.com' });
    ann = client(s.base);
    await ann.login('ann@acme.ph');
    s.app.ws.org = { ...s.app.ws.org, domain: 'acme.ph', policies: { ...s.app.ws.org.policies, dlp: { enabled: true, action: 'block', minSeverity: 'medium', publicLinks: true, external: true, detectors: {} } } };
  });
  after(() => s.close());

  const patch = (id, set) => ann.ops([{ c: 'items', id, op: 'patch', set, base: Object.fromEntries(Object.keys(set).map((k) => [k, hashValue(s.app.ws.items[id][k])])) }]);
  const reason = (r) => r.data.rejected?.[0]?.reason;
  const anyone = { enabled: true, access: 'anyone', role: 'viewer', token: 'tok_dlp_test_000000000000' };

  test('a file with a card number can’t get a public link or go to an outsider; colleagues are fine', async () => {
    await ann.ops([{ c: 'items', id: 'f_card', op: 'put', v: { ...newItem({ id: 'f_card', name: 'Cards.txt' }), content: 'Customer card 4111 1111 1111 1111' } }]);
    assert.match(reason(await patch('f_card', { link: anyone })), /data protection policy/);
    assert.match(reason(await patch('f_card', { sharedWith: [{ userId: outsider, role: 'viewer' }] })), /data protection policy/);
    assert.equal(reason(await patch('f_card', { sharedWith: [{ userId: colleague, role: 'viewer' }] })), undefined);
    // A clean file can go public.
    await ann.ops([{ c: 'items', id: 'f_clean', op: 'put', v: { ...newItem({ id: 'f_clean', name: 'Menu.txt' }), content: 'Lunch: adobo' } }]);
    assert.equal(reason(await patch('f_clean', { link: { ...anyone, token: 'tok_dlp_test_111111111111' } })), undefined);
    // "warn" lets it through (the browser asks the person).
    s.app.ws.org = { ...s.app.ws.org, policies: { ...s.app.ws.org.policies, dlp: { ...s.app.ws.org.policies.dlp, action: 'warn' } } };
    assert.equal(reason(await patch('f_card', { link: anyone })), undefined);
  });
});

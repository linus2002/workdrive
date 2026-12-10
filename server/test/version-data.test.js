// Version contents are kept out of items (version_data): items stay small, contents come on request, old data moves.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer, addUser, client, newItem } from './helpers.js';
import { hashValue, isEcho } from '../../src/data/sync/core.js';

describe('version contents', () => {
  test('stored apart, fetched on request (with access), migrated on start, cleaned when dropped', async () => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-vd-'));
    let s = await startServer(dataDir);
    const annId = await addUser(s.app, { name: 'Ann', email: 'ann@example.com' });
    await addUser(s.app, { name: 'Bo', email: 'bo@example.com' });
    const ann = client(s.base); const bo = client(s.base);
    await ann.login('ann@example.com'); await bo.login('bo@example.com');
    const big = 'x'.repeat(200000);
    const it = { ...newItem({ id: 'f_doc', name: 'Report.docx' }), ext: 'docx', html: '<p>v2</p>' };
    assert.deepEqual((await ann.ops([{ c: 'items', id: 'f_doc', op: 'put', v: it }])).data.rejected, []);
    // A save that keeps the old contents as version 1 (as the editor does).
    const versions = [{ id: 'v_1', no: 1, at: 1, by: annId, size: 10, html: `<p>${big}</p>`, content: null }];
    const r = await ann.ops([{ c: 'items', id: 'f_doc', op: 'patch', set: { versions, version: 2 }, base: { versions: hashValue([]), version: hashValue(1) } }]);
    assert.deepEqual(r.data.rejected, []);
    // What comes back is the sent list as the server keeps it: the browser knows it for its own change (isEcho).
    const back = r.data.changes.find((ch) => ch.c === 'items' && ch.id === 'f_doc').v.versions;
    assert.notEqual(hashValue(back), hashValue(versions));
    assert.ok(isEcho('versions', versions, back));
    const stored = s.app.ws.items.f_doc.versions[0];
    assert.equal(stored.stored, true);
    assert.equal(stored.html, undefined, 'the item no longer carries the contents');
    assert.ok(JSON.stringify(s.app.ws.items.f_doc).length < 5000);
    // The owner gets the contents; someone without access doesn't.
    const got = await ann.get('/api/items/f_doc/versions/v_1');
    assert.equal(got.status, 200);
    assert.equal(got.data.html, `<p>${big}</p>`);
    assert.equal((await bo.get('/api/items/f_doc/versions/v_1')).status, 404);
    // An item saved the old way (contents inline) is moved on the next start.
    s.app.db.putEntity('items', 'f_old', 0, { ...newItem({ id: 'f_old', name: 'Old.docx', ownerId: annId }), ext: 'docx', versions: [{ id: 'v_o', no: 1, html: '<p>old</p>' }] });
    await s.close();
    s = await startServer(dataDir);
    assert.equal(s.app.ws.items.f_old.versions[0].stored, true);
    assert.deepEqual(s.app.ws.versionContent('f_old', 'v_o'), { html: '<p>old</p>' });
    // Dropping the version (or the item) lets the clean-up remove its contents.
    s.app.ws.patchItem('f_old', (x) => ({ ...x, versions: [] }));
    assert.equal(s.app.ws.cleanVersionData(), 1);
    assert.equal(s.app.ws.versionContent('f_old', 'v_o'), null);
    await s.close();
  });
});

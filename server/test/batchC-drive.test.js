// Batch C (D26): Monitoring warnings carry their sentence pattern and values, so the Admin Console can show them in
// the admin's language; the English text (alert emails, older consoles) is unchanged.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers.js';
import { WARNING_TEXT, warning } from '../lib/opsRoutes.js';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

describe('Monitoring warnings can be translated (D26)', () => {
  test('a warning has the English text, its pattern and its values', () => {
    assert.deepEqual(warning('disk-data', WARNING_TEXT.diskData, { mb: 300 }), {
      key: 'disk-data', text: 'Low disk space: 300 MB free for the data folder.', msg: WARNING_TEXT.diskData, vars: { mb: 300 },
    });
    assert.equal(warning('backup-stale', WARNING_TEXT.backupStale).text, 'No successful backup in the last 36 hours.');
  });

  test('every pattern is in the Spanish and Filipino catalogs', () => {
    for (const msg of Object.values(WARNING_TEXT)) {
      assert.ok(es[msg], `es: ${msg}`);
      assert.ok(fil[msg], `fil: ${msg}`);
    }
  });

  test('the health check sends them, with the same English text as before', async () => {
    const s = await startServer();
    try {
      const w = s.app.ops.warnings({ last: { ok: false, at: 7, error: 'disk full' }, sameDisk: true });
      const failed = w.find((x) => x.key === 'backup-failed:7');
      assert.equal(failed.text, 'The last backup failed: disk full');
      assert.equal(failed.msg, 'The last backup failed: {error}');
      assert.deepEqual(failed.vars, { error: 'disk full' });
      const same = w.find((x) => x.key === 'backup-same-disk');
      assert.equal(same.quiet, true);
      assert.equal(same.text, 'Backups are on the same disk as the data.');
    } finally { await s.close(); }
  });
});

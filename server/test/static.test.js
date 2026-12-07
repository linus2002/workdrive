// The app's own pages and files, as the production image serves them (no nginx in front).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startServer } from './helpers.js';

function fakeBuild(dataDir) {
  const dist = path.join(dataDir, 'no-dist');
  fs.mkdirSync(path.join(dist, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(dist, '.vite'), { recursive: true });
  fs.writeFileSync(path.join(dist, 'index.html'), '<!doctype html><div id="root"></div>');
  fs.writeFileSync(path.join(dist, 'assets', 'app-abc123.js'), 'console.log(1)');
  fs.writeFileSync(path.join(dist, '.vite', 'manifest.json'), '{}');
  fs.writeFileSync(path.join(dist, '.env'), 'SECRET=1');
}

describe('app pages (production image)', () => {
  let s; let https;
  before(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-test-'));
    fakeBuild(dir);
    s = await startServer(dir);
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'wd-test-'));
    fakeBuild(dir2);
    https = await startServer(dir2, { secureCookies: true });
  });
  after(async () => { await s.close(); await https.close(); });

  test('pages carry the security headers; only /embed/ may be framed by other sites', async () => {
    const r = await fetch(`${s.base}/folders/123`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /id="root"/);
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'self'/);
    assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('cache-control'), 'no-cache');
    const e = await fetch(`${s.base}/embed/xyz`);
    assert.match(e.headers.get('content-security-policy'), /frame-ancestors \*/);
    assert.equal(e.headers.get('x-frame-options'), null);
  });

  test('HSTS only when served over HTTPS', async () => {
    assert.equal((await fetch(`${s.base}/`)).headers.get('strict-transport-security'), null);
    assert.match((await fetch(`${https.base}/`)).headers.get('strict-transport-security'), /max-age=31536000/);
  });

  test('hashed assets are cached for a year; a missing asset is a real 404, not the app page', async () => {
    const a = await fetch(`${s.base}/assets/app-abc123.js`);
    assert.equal(a.status, 200);
    assert.match(a.headers.get('cache-control'), /immutable/);
    assert.equal((await fetch(`${s.base}/assets/gone-999.js`)).status, 404);
  });

  test('hidden files are never served; the build manifest is', async () => {
    assert.equal((await fetch(`${s.base}/.env`)).status, 404);
    assert.equal((await fetch(`${s.base}/.git/config`)).status, 404);
    assert.equal((await fetch(`${s.base}/%2eenv`)).status, 404);
    assert.equal((await fetch(`${s.base}/.vite/manifest.json`)).status, 200);
  });

  test('/healthz answers for the hosting platform', async () => {
    const r = await fetch(`${s.base}/healthz`);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), 'ok');
  });

  test('/healthz reports a full disk or a broken database as unhealthy (503)', async () => {
    const full = await startServer(undefined, { minFreeMb: 1e12 }); // asks for more free space than any disk has
    try {
      const r = await fetch(`${full.base}/healthz`);
      assert.equal(r.status, 503);
      assert.match(await r.text(), /disk almost full/);
      const real = full.app.db.metaGet;
      full.app.db.metaGet = () => { throw new Error('database is locked'); };
      const r2 = await fetch(`${full.base}/healthz`);
      assert.equal(r2.status, 503);
      full.app.db.metaGet = real;
    } finally { await full.close(); }
  });
});

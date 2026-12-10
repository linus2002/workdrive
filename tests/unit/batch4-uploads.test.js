// Many files picked at once: small ones go up in one request each, and finding name clashes looks each file up
// instead of scanning the whole workspace per file.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { uploadBlob, watchUpload, WHOLE_MAX } from '../../src/data/storage/uploads.js';
import { findUploadConflicts } from '../../src/store/UploadContext.jsx';

/** A stand-in XMLHttpRequest answering every request with `answer(method, url)` ({ status, body }). */
function fakeXhr(answer, log) {
  return class {
    constructor() { this.upload = {}; }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader() {}
    send(body) {
      log.push({ method: this.method, url: this.url, size: body?.size ?? null });
      const { status, body: out } = answer(this.method, this.url);
      queueMicrotask(() => {
        this.upload.onprogress?.({ loaded: body?.size || 0 });
        this.status = status; this.responseText = JSON.stringify(out);
        this.onload();
      });
    }
    abort() { this.onabort?.(); }
  };
}

describe('small files go up in one request', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends a small file with a single PUT to its key and reports it done', async () => {
    const log = [];
    vi.stubGlobal('XMLHttpRequest', fakeXhr(() => ({ status: 200, body: { ok: true, size: 5, etag: 'e1' } }), log));
    const states = [];
    const stop = watchUpload('f_small1', (s) => states.push(s.state));
    const r = await uploadBlob('f_small1', new Blob(['hello'], { type: 'text/plain' }));
    stop();
    expect(r).toEqual({ ok: true, size: 5, etag: 'e1' });
    expect(log).toEqual([{ method: 'PUT', url: '/api/files/f_small1', size: 5 }]);
    expect(states.at(-1)).toBe('done');
  });

  it('a refusal (no space, no access) ends it without trying again', async () => {
    const log = [];
    vi.stubGlobal('XMLHttpRequest', fakeXhr(() => ({ status: 413, body: { error: 'You’ve used your storage space', code: 'quota_exceeded' } }), log));
    const e = await uploadBlob('f_small2', new Blob(['x'])).catch((x) => x);
    expect(e.status).toBe(413);
    expect(e.message).toMatch(/storage space/);
    expect(log.length).toBe(1);
  });

  it('larger files still go resumably, in pieces (start, piece, finish)', async () => {
    const log = [];
    vi.stubGlobal('XMLHttpRequest', fakeXhr((method, url) => {
      if (method === 'POST' && url === '/api/uploads') return { status: 200, body: { id: 'u1', offset: 0 } };
      if (method === 'PUT') return { status: 200, body: { offset: WHOLE_MAX + 1 } };
      return { status: 200, body: { ok: true, size: WHOLE_MAX + 1, etag: 'e2' } };
    }, log));
    const r = await uploadBlob('f_big1', new Blob([new Uint8Array(WHOLE_MAX + 1)]));
    expect(r.etag).toBe('e2');
    expect(log.map((x) => `${x.method} ${x.url}`)).toEqual(['POST /api/uploads', `PUT /api/uploads/u1?offset=0`, 'POST /api/uploads/u1/finish']);
  });
});

describe('name clashes when many files are picked', () => {
  const item = (id, name, o = {}) => ({ id, name, type: 'file', parentId: null, space: 'my', trashed: false, ...o });
  const state = {
    meId: 'u1',
    items: {
      a: item('a', 'Report.pdf'),
      b: item('b', 'Old.txt', { trashed: true }),
      d: item('d', 'Docs', { type: 'folder' }),
      c: item('c', 'inside.txt', { parentId: 'd' }),
      t: item('t', 'Team.txt', { space: 't1' }),
      l: item('l', 'locked.txt', { parentId: 'd', lock: { by: 'u2' } }),
    },
  };
  const file = (name, rel = '') => ({ name, webkitRelativePath: rel });

  it('finds the same clashes as before: case-insensitive, per folder and space, trashed items ignored', () => {
    const out = findUploadConflicts(state, [file('report.PDF'), file('Old.txt'), file('Team.txt'), file('new.txt')], null, 'my');
    expect(out.map((c) => [c.index, c.existingId, c.canReplace])).toEqual([[0, 'a', true]]);
    expect(findUploadConflicts(state, [file('Team.txt')], null, 't1').map((c) => c.existingId)).toEqual(['t']);
    expect(findUploadConflicts(state, [file('inside.txt')], 'd', 'my').map((c) => c.existingId)).toEqual(['c']);
  });

  it('looks inside existing folders for folder uploads, and says why a file can’t be replaced', () => {
    const out = findUploadConflicts(state, [file('inside.txt', 'Docs/inside.txt'), file('locked.txt', 'Docs/locked.txt'), file('x.txt', 'Other/x.txt'), file('Docs')], null, 'my');
    expect(out.map((c) => [c.existingId, c.canReplace])).toEqual([['c', true], ['l', false], ['d', false]]);
    expect(out[1].reason).toMatch(/Locked/);
    expect(out[2].reason).toMatch(/folder/);
  });

  it('stays quick with a big workspace and many files', () => {
    const items = {};
    for (let i = 0; i < 20000; i++) items[`f${i}`] = item(`f${i}`, `file ${i}.txt`);
    const files = Array.from({ length: 500 }, (_, i) => file(`file ${i * 7}.txt`));
    const t0 = performance.now();
    const out = findUploadConflicts({ meId: 'u1', items }, files, null, 'my');
    expect(out.length).toBe(500);
    expect(performance.now() - t0).toBeLessThan(1000); // one pass over the workspace (was one per file)
  });
});

// U1: "New document → Create & open" sometimes showed the file's own owner "You don't have access to this file".
// The editor asked to join the file's live room before the server had the new file (the create was still on its
// way), and the server, rightly, lets nobody into the room of a file it doesn't have. The editor now waits until the
// server has a file this browser has just created before joining its room (documents, spreadsheets and
// presentations all open through the same room).
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

let serverMode = true;
vi.mock('../../src/data/storage/mode.js', async (orig) => ({ ...(await orig()), isServerMode: () => serverMode }));

const { RoomClient, roomBus } = await import('../../src/data/sync/room');
const { whenOnServer } = await import('../../src/store/DriveStore.jsx');

// A small in-memory IndexedDB: enough for the room's queue of unsent changes.
const idb = new Map([['pending', new Map()]]);
globalThis.indexedDB = {
  open() {
    const db = {
      createObjectStore(n) { if (!idb.has(n)) idb.set(n, new Map()); },
      transaction(n) {
        const m = idb.get(n);
        const t = {};
        const req = (fn) => ({ result: fn() });
        t.objectStore = () => ({
          get: (k) => req(() => m.get(k)),
          put: (v, k) => req(() => { m.set(k, structuredClone(v)); }),
          delete: (k) => req(() => { m.delete(k); }),
        });
        Promise.resolve().then(() => t.oncomplete?.());
        return t;
      },
    };
    const r = { result: db };
    Promise.resolve().then(() => { r.onupgradeneeded?.(); r.onsuccess?.(); });
    return r;
  },
};

const model = { apply(c, ops) { for (const o of ops) c.items.push(o.v); return c; }, transform: (ops) => ops };

// The server: the room of a file it doesn't have yet answers 403, as the real one does.
const known = new Set();
const calls = [];
globalThis.fetch = vi.fn(async (url, init) => {
  const parts = url.split('/');
  const name = parts.pop();
  const id = parts.pop();
  calls.push({ name, id });
  if (name === 'join' && !known.has(id)) return { ok: false, status: 403, json: async () => ({ error: 'You don’t have access to this file' }) };
  const data = name === 'join' ? { seq: 0, epoch: 'e1', members: [], canEdit: true, rev: '1.1', content: { items: [] } } : {};
  return { ok: true, status: 200, json: async () => data };
});

beforeEach(() => { vi.useFakeTimers(); roomBus.connId = 'conn1'; calls.length = 0; known.clear(); serverMode = true; });
afterEach(() => { vi.useRealTimers(); });

/** What "Create & open" does: the file exists here at once; the server gets it a moment later. */
function creating(id) {
  let accept; let refuse;
  const base = { items: {} };
  const cur = { items: { [id]: { id, name: 'Untitled document.docx' } } };
  const watch = (_id, ok, fail) => { accept = ok; refuse = fail; };
  return { base, cur, watch, accept: () => { known.add(id); accept(); }, refuse: () => refuse() };
}

describe('U1: a file created a moment ago opens for editing', () => {
  for (const kind of ['doc', 'book', 'deck']) {
    it(`${kind}: the room is joined only once the server has the new file, and it opens`, async () => {
      const id = `f_new_${kind}`;
      const c = creating(id);
      const room = new RoomClient(id, kind, model, { beforeJoin: () => whenOnServer(id, c.base, c.cur, { watch: c.watch }) });
      let result; let error;
      room.open().then((r) => { result = r; }, (e) => { error = e; });
      await vi.advanceTimersByTimeAsync(200);
      expect(calls.filter((x) => x.name === 'join')).toEqual([]); // not asked before the server has the file
      c.accept();
      await vi.advanceTimersByTimeAsync(20);
      expect(error).toBeUndefined();
      expect(result.canEdit).toBe(true);
      expect(calls.filter((x) => x.name === 'join')).toHaveLength(1);
      room.close();
    });
  }

  it('without waiting, the same race is refused (the cause)', async () => {
    const room = new RoomClient('f_race', 'doc', model, {});
    await expect(room.open()).rejects.toThrow(/access/);
  });

  it('a file the server already has (or one this browser is not creating) is joined at once', async () => {
    known.add('f_old');
    const watch = vi.fn();
    await expect(whenOnServer('f_old', { items: { f_old: {} } }, { items: { f_old: {} } }, { watch })).resolves.toBe(true);
    await expect(whenOnServer('f_link', { items: {} }, { items: {} }, { watch })).resolves.toBe(true);
    expect(watch).not.toHaveBeenCalled();
    serverMode = false; // the browser-only demo has no server to wait for
    await expect(whenOnServer('f_new', { items: {} }, { items: { f_new: {} } }, { watch })).resolves.toBe(true);
    expect(watch).not.toHaveBeenCalled();
  });

  it('a refused create, or a server that never answers, stops the wait (bounded): the room then says why', async () => {
    const c = creating('f_refused');
    const p = whenOnServer('f_refused', c.base, c.cur, { watch: c.watch });
    c.refuse();
    await expect(p).resolves.toBe(false);
    const c2 = creating('f_slow');
    let v;
    whenOnServer('f_slow', c2.base, c2.cur, { watch: c2.watch, maxMs: 5000 }).then((x) => { v = x; });
    await vi.advanceTimersByTimeAsync(4900);
    expect(v).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(v).toBe(false);
  });

  it('closing the editor while it waits joins nothing', async () => {
    const c = creating('f_closed');
    const room = new RoomClient('f_closed', 'doc', model, { beforeJoin: () => whenOnServer('f_closed', c.base, c.cur, { watch: c.watch }) });
    const opened = room.open();
    opened.catch(() => {});
    room.close();
    c.accept();
    await vi.advanceTimersByTimeAsync(50);
    await expect(opened).rejects.toThrow(/closed/);
    expect(calls.filter((x) => x.name === 'join')).toEqual([]);
  });

  it('every live editor (documents, spreadsheets, presentations) waits through the store', () => {
    const co = readFileSync(join(__dirname, '../../src/components/preview/coedit.js'), 'utf8');
    expect(co).toMatch(/beforeJoin: \(\) => api\.whenItemOnServer\?\.\(itemId\)/);
    const store = readFileSync(join(__dirname, '../../src/store/DriveStore.jsx'), 'utf8');
    expect(store).toMatch(/whenItemOnServer\(id, opts\) \{\s*return whenOnServer\(id, baseRef\.current, stateRef\.current, opts\);/);
  });
});

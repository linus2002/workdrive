import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { RoomClient, roomBus, authStep } from '../../src/data/sync/room';

// A small in-memory IndexedDB: enough for the room's queue of unsent changes (one store, get/put/delete).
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

// A list of items; changes add one. Others' changes don't move ours.
const model = { apply(c, ops) { for (const o of ops) c.items.push(o.v); return c; }, transform: (ops) => ops };

// The server: one handler per endpoint, each answer { status, data } (or a promise of one).
let routes;
const calls = [];
globalThis.fetch = vi.fn(async (url, init) => {
  const name = url.split('/').pop();
  const body = JSON.parse(init.body);
  calls.push({ name, body });
  const h = routes[name];
  const { status = 200, data = {} } = (await (typeof h === 'function' ? h(body) : h)) || {};
  return { ok: status < 400, status, json: async () => data };
});
const join = (extra = {}) => ({ data: { seq: 0, epoch: 'e1', members: [], canEdit: true, rev: '1.100', content: { items: [] }, ...extra } });
const settle = () => vi.advanceTimersByTimeAsync(20);
let n = 0;

function client(listeners = {}) {
  const statuses = [];
  const c = new RoomClient(`item${++n}`, 'book', model, { onStatus: (s) => statuses.push(s), ...listeners });
  c.last = () => statuses[statuses.length - 1];
  return c;
}

beforeEach(() => {
  vi.useFakeTimers();
  roomBus.connId = 'conn1';
  calls.length = 0;
  routes = { join: join(), presence: {}, leave: {} };
});
afterEach(() => { vi.useRealTimers(); });

describe('live editing: what the editor is told', () => {
  it('recognises the steps a sign-in can ask for', () => {
    expect(authStep({ status: 401 })).toBe('signin');
    expect(authStep({ status: 403, data: { needs2fa: true } })).toBe('needs2fa');
    expect(authStep({ status: 403, data: { code: 'password_change_required' } })).toBe('password');
    expect(authStep({ status: 403, data: { code: 'locked' } })).toBe(null);
  });

  it('a change is confirmed even when someone else’s change arrives while it is on its way', async () => {
    let answer;
    routes.ops = () => new Promise((r) => { answer = r; });
    const c = client();
    await c.open();
    c.send([{ v: 'mine' }]);
    await settle();
    expect(c.last().saving).toBe(true);
    roomBus.dispatch({ itemId: c.itemId, type: 'ops', seq: 1, ops: [{ v: 'theirs' }], conn: 'other', cid: 'x' });
    answer({ data: { seq: 2, ops: [{ v: 'mine' }] } });
    await settle();
    expect(c.busy()).toBe(false);
    expect(c.last()).toMatchObject({ saving: false, unsent: false });
    expect(c.view().items).toEqual(['theirs', 'mine']);
    expect(calls.filter((x) => x.name === 'ops')).toHaveLength(1);
  });

  it('two-factor setup required: sending pauses, nothing is lost, and it carries on afterwards', async () => {
    let refuse = true;
    routes.ops = () => (refuse ? { status: 403, data: { needs2fa: true } } : { data: { seq: 1, ops: [{ v: 'a' }] } });
    const c = client();
    await c.open();
    c.send([{ v: 'a' }]);
    await settle();
    expect(c.last()).toMatchObject({ paused: 'needs2fa', saving: false, unsent: true, readOnly: false });
    expect(c.canEdit).toBe(true);
    refuse = false;
    await vi.advanceTimersByTimeAsync(10000);
    await settle();
    expect(c.last()).toMatchObject({ paused: null, saving: false, unsent: false });
    expect(c.view().items).toEqual(['a']);
  });

  it('too large to save: the changes are kept, “Saving…” stops, and the next change tries again', async () => {
    let full = true;
    routes.ops = (b) => (full ? { status: 413, data: { code: 'too_large', error: 'too large' } } : { data: { seq: 1, ops: b.ops } });
    const c = client();
    await c.open();
    c.send([{ v: 'big' }]);
    await settle();
    expect(c.last()).toMatchObject({ tooLarge: true, saving: false, unsent: true });
    expect(c.view().items).toEqual(['big']);
    const sent = calls.filter((x) => x.name === 'ops').length;
    await settle();
    expect(calls.filter((x) => x.name === 'ops')).toHaveLength(sent); // not sent again and again
    full = false;
    c.send([{ v: 'small' }]);
    await settle();
    expect(c.last()).toMatchObject({ tooLarge: false, unsent: false });
    expect(calls.filter((x) => x.name === 'ops').pop().body.ops).toEqual([{ v: 'big' }, { v: 'small' }]);
  });

  it('a save the server couldn’t write is shown, and cleared when it works again', async () => {
    const c = client();
    await c.open();
    roomBus.dispatch({ itemId: c.itemId, type: 'status', saveError: 'quota' });
    expect(c.last().saveError).toBe('quota');
    roomBus.dispatch({ itemId: c.itemId, type: 'status', saveError: null });
    expect(c.last().saveError).toBe(null);
  });

  it('read-only because someone checked the file out: the reason is given', async () => {
    const access = [];
    const c = client({ onAccess: (a) => access.push(a) });
    await c.open();
    roomBus.dispatch({ itemId: c.itemId, type: 'access', canEdit: false, reason: 'locked' });
    expect(access.pop()).toEqual({ canEdit: false, reason: 'locked' });
    expect(c.last()).toMatchObject({ readOnly: true, readOnlyReason: 'locked' });
  });
});

describe('live editing: changes kept in this browser', () => {
  it('changes kept from an earlier visit go on top when the file is converted here again', async () => {
    const c = client();
    idb.get('pending').set(c.itemId, { kind: 'book', epoch: 'old', seq: 3, rev: '1.100', at: Date.now(), inflight: null, queued: [{ v: 'kept' }], seed: null });
    routes.join = join({ content: null });
    routes.seed = (b) => ({ data: { seq: 0, epoch: 'e1', content: b.content } });
    routes.ops = (b) => ({ data: { seq: 1, ops: b.ops } });
    const opened = await c.open();
    expect(opened).toMatchObject({ content: null, restored: 1 });
    const view = await c.seed({ items: ['from file'] });
    expect(view.items).toEqual(['from file', 'kept']);
    await settle();
    expect(calls.find((x) => x.name === 'seed').body.rev).toBe('1.100');
    expect(calls.find((x) => x.name === 'ops').body.ops).toEqual([{ v: 'kept' }]);
    expect(c.last()).toMatchObject({ unsent: false });
  });

  it('a copy older than the saved file is refused: the file opens again, keeping the changes made here', async () => {
    const reloads = [];
    routes.join = join({ content: null, rev: '1.100' });
    routes.seed = { status: 409, data: { code: 'stale', error: 'The file was saved since' } };
    const c = client({ onReload: (r) => reloads.push(r) });
    await c.open();
    await c.seed({ items: [] });
    c.send([{ v: 'typed' }]);
    await settle();
    expect(reloads).toEqual([{ reason: 'stale' }]);
    expect(calls.some((x) => x.name === 'ops')).toBe(false);
    await settle();
    const rec = idb.get('pending').get(c.itemId);
    expect(rec).toMatchObject({ seed: null, queued: [{ v: 'typed' }] });
  });
});

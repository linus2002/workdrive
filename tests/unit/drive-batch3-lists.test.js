import { describe, it, expect } from 'vitest';
import { childrenOf, uniqueName, aliveItems, isTrashedDeep } from '../../src/store/selectors.js';
import { sortItems, sortStorageKey } from '../../src/components/files/FileBrowser.jsx';
import { openOnDoubleClick, openOnNameClick } from '../../src/components/files/FileList.jsx';
import { visibleUploads, UPLOAD_LIST_STEP } from '../../src/components/dialogs/UploadDialog.jsx';

const f = (id, o = {}) => ({ id, type: 'folder', name: id, parentId: null, space: 'my', ownerId: 'me', trashed: false, sharedWith: [], modifiedAt: 1, ...o });
const file = (id, o = {}) => f(id, { type: 'file', ext: 'pdf', size: 10, ...o });
const state = (list, extra = {}) => ({
  meId: 'me', users: [{ id: 'me', name: 'Me' }], org: { policies: {} }, teams: [], settings: {},
  items: Object.fromEntries(list.map((i) => [i.id, i])), ...extra,
});

/** The old whole-workspace versions, to check the indexed ones give the same answers. */
const childrenScan = (s, parentId, space) => Object.values(s.items).filter((i) => !i.trashed && i.parentId === (parentId || null) && (parentId ? true : i.space === space));
function uniqueNameScan(s, name, parentId, space, excludeId) {
  const siblings = new Set(Object.values(s.items).filter((i) => !i.trashed && i.id !== excludeId && i.parentId === (parentId || null) && (parentId ? true : i.space === space)).map((i) => i.name.toLowerCase()));
  if (!siblings.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  let n = 1;
  while (siblings.has(`${base} (${n})${ext}`.toLowerCase())) n++;
  return `${base} (${n})${ext}`;
}

/** A big workspace: 500 folders (some in Trash, some nested), 50,000 files spread over them. */
function bigWorkspace(n = 50000) {
  const list = [];
  for (let d = 0; d < 500; d++) list.push(f(`d${d}`, { parentId: d >= 250 ? `d${d - 250}` : null, space: d % 2 ? 'my' : 't1', trashed: d % 97 === 0 }));
  for (let i = 0; i < n; i++) list.push(file(`f${i}`, { name: `Report ${i % 300}.pdf`, parentId: i % 10 === 0 ? null : `d${i % 500}`, space: i % 2 ? 'my' : 't1', trashed: i % 41 === 0 }));
  return state(list);
}

describe('D13: indexed folder listing and naming give the same answers, fast', () => {
  const s = bigWorkspace();

  it('childrenOf matches the full scan (folders, space roots, trash left out)', () => {
    for (const [pid, space] of [['d1', 'my'], ['d260', 'my'], ['d97', 'my'], [null, 'my'], [null, 't1'], ['nope', 'my']]) {
      expect(childrenOf(s, pid, space).map((i) => i.id).sort()).toEqual(childrenScan(s, pid, space).map((i) => i.id).sort());
    }
  });

  it('uniqueName matches the full scan, including excludeId and numbered names', () => {
    const cases = [
      ['Report 1.pdf', 'd1', 'my'], ['report 1.PDF', 'd1', 'my'], ['New.pdf', 'd1', 'my'], ['Report 10.pdf', null, 'my'],
      ['Report 10.pdf', null, 't1'], ['d3', null, 'my'], ['Report 1.pdf', 'd1', 'my', 'f1'], ['Report 1.pdf', 'd1', 'my', 'f501'],
    ];
    for (const [name, pid, space, ex] of cases) expect(uniqueName(s, name, pid, space, ex)).toBe(uniqueNameScan(s, name, pid, space, ex));
  });

  it('sees a new state (a renamed or added file) straight away', () => {
    const one = state([file('a', { name: 'x.pdf', parentId: 'P' }), f('P')]);
    expect(uniqueName(one, 'x.pdf', 'P', 'my')).toBe('x (1).pdf');
    const two = { ...one, items: { ...one.items, b: file('b', { name: 'x (1).pdf', parentId: 'P' }) } };
    expect(uniqueName(two, 'x.pdf', 'P', 'my')).toBe('x (2).pdf');
    const three = { ...two, items: { ...two.items, a: { ...two.items.a, trashed: true } } };
    expect(uniqueName(three, 'x.pdf', 'P', 'my')).toBe('x.pdf');
  });

  it('aliveItems is the same as filtering with isTrashedDeep', () => {
    const want = Object.values(s.items).filter((i) => !isTrashedDeep(s.items, i.id)).map((i) => i.id);
    expect(aliveItems(s.items).map((i) => i.id)).toEqual(want);
    // A parent loop doesn't hang (the plain walk decides those).
    const loop = state([f('L1', { parentId: 'L2' }), f('L2', { parentId: 'L1' }), file('in', { parentId: 'L1' })]);
    expect(aliveItems(loop.items).map((i) => i.id)).toEqual(['L1', 'L2', 'in']);
  });

  it('50,000 items: listing a folder and naming 1,000 files stay quick', { retry: 2 }, () => {
    const fresh = bigWorkspace(); // nothing cached yet
    let t0 = performance.now();
    const kids = childrenOf(fresh, 'd7', 'my');
    for (let i = 0; i < 200; i++) childrenOf(fresh, `d${i}`, 'my');
    const listMs = performance.now() - t0;
    t0 = performance.now();
    for (let i = 0; i < 1000; i++) uniqueName(fresh, `Report ${i % 300}.pdf`, 'd7', 'my');
    const nameMs = performance.now() - t0;
    console.log(`[perf] childrenOf x201 on 50k items: ${listMs.toFixed(1)} ms; uniqueName x1000: ${nameMs.toFixed(1)} ms`);
    expect(kids.length).toBe(childrenScan(fresh, 'd7', 'my').length);
    // The old scans took ~50-100 ms each on 50k items (x1000 = over a minute); these must not scan per call.
    expect(listMs).toBeLessThan(1500);
    expect(nameMs).toBeLessThan(1500);
  });
});

describe('D12: each kind of list remembers its own sort', () => {
  it('folders share one key; Trash, Recent, Shared with Me, Search… each get their own', () => {
    const folder = sortStorageKey({ inFolder: true, columns: ['owner', 'modified', 'size', 'shared'] });
    const team = sortStorageKey({ inFolder: true, columns: ['owner', 'modified', 'size', 'shared'] });
    const keys = [
      folder,
      sortStorageKey({ sortScope: 'recent-opened' }),
      sortStorageKey({ sortScope: 'recent-modified' }),
      sortStorageKey({ sortScope: 'shared-with-me' }),
      sortStorageKey({ sortScope: 'favorites' }),
      sortStorageKey({ sortScope: 'my-files' }),
      sortStorageKey({ context: 'trash' }),
      sortStorageKey({ columns: ['location', 'owner', 'modified', 'size'] }), // Search (names no kind)
    ];
    expect(team).toBe(folder);
    expect(folder).toBe('wd-sort:browse'); // what folders used before: a remembered folder sort carries over
    expect(sortStorageKey({ context: 'trash' })).toBe('wd-sort:trash');
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('D13/D22: sorting', () => {
  const s = state([]);
  const items = [
    file('b', { name: 'b.pdf', modifiedAt: 3 }), f('Z', { name: 'Z', modifiedAt: 1 }), { ...file('sc'), type: 'shortcut', name: 'a shortcut', modifiedAt: 5 },
    file('a', { name: 'a10.pdf', modifiedAt: 2 }), file('a2', { name: 'a2.pdf', modifiedAt: 2 }), f('A', { name: 'A', modifiedAt: 9 }),
  ];
  it('folders first, then files and shortcuts sorted together by the column (not files before shortcuts)', () => {
    expect(sortItems(items, { key: 'name', dir: 'asc' }, s, true).map((i) => i.name)).toEqual(['A', 'Z', 'a shortcut', 'a2.pdf', 'a10.pdf', 'b.pdf']);
    expect(sortItems(items, { key: 'modified', dir: 'desc' }, s, true).map((i) => i.name)).toEqual(['A', 'Z', 'a shortcut', 'b.pdf', 'a2.pdf', 'a10.pdf']);
  });
  it('without foldersFirst everything sorts together; ties fall back to the name', () => {
    expect(sortItems(items, { key: 'modified', dir: 'asc' }, s, false).map((i) => i.name)).toEqual(['Z', 'a2.pdf', 'a10.pdf', 'b.pdf', 'a shortcut', 'A']);
  });
  it('works out each item’s sort value once, not once per comparison', () => {
    const many = Array.from({ length: 2000 }, (_, i) => file(`x${i}`, { name: `n${(i * 7919) % 2000}` }));
    let calls = 0;
    const spyState = { ...s, users: new Proxy([], { get: (tgt, k) => { if (k === 'find') calls++; return Reflect.get(tgt, k); } }) };
    sortItems(many, { key: 'owner', dir: 'asc' }, spyState, false);
    expect(calls).toBe(2000);
  });
});

describe('U3: one gesture opens once', () => {
  const ev = (detail) => ({ detail, stopPropagation() { this.stopped = true; } });
  it('the name button opens on its first click only (the second click of a double-click is ignored)', () => {
    const opened = [];
    const onClick = openOnNameClick((it) => opened.push(it.id), { id: 'x' });
    const first = ev(1); onClick(first);
    onClick(ev(2));
    onClick(ev(0)); // keyboard activation
    expect(opened).toEqual(['x', 'x']);
    expect(first.stopped).toBe(true);
  });
  it('double-clicking a row opens it (mouse)', () => {
    const opened = [];
    openOnDoubleClick((it) => opened.push(it.id), { id: 'r' })();
    expect(opened).toEqual(['r']);
  });
});

describe('D14: the upload panel lists a capped window', () => {
  const q = (n, status) => Array.from({ length: n }, (_, i) => ({ id: `${status}${i}`, status }));
  it('a short queue shows as it is', () => {
    const queue = [...q(3, 'done'), ...q(2, 'uploading')];
    expect(visibleUploads(queue, UPLOAD_LIST_STEP)).toEqual({ shown: queue, hidden: 0 });
  });
  it('a long queue shows what needs attention first, then finished ones, up to the limit', () => {
    const queue = [...q(500, 'done'), ...q(3, 'uploading'), ...q(2, 'error'), ...q(1000, 'queued')];
    const { shown, hidden } = visibleUploads(queue, 100);
    expect(shown).toHaveLength(100);
    expect(shown.slice(0, 5).map((x) => x.status)).toEqual(['uploading', 'uploading', 'uploading', 'error', 'error']);
    expect(hidden).toBe(queue.length - 100);
    const few = [...q(500, 'done'), ...q(3, 'uploading')];
    const r = visibleUploads(few, 100);
    expect(r.shown.slice(0, 3).map((x) => x.status)).toEqual(['uploading', 'uploading', 'uploading']);
    expect(r.shown.slice(3).every((x) => x.status === 'done')).toBe(true);
    expect(r.hidden).toBe(403);
  });
});

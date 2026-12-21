// Batch C5 (audit 5, low): drive (D4, D5, D6) and the browser side of S9 and S11.
// D4 a reassigned task is recorded (the server tells the new assignee), D5 deleting a label / data template on a
// server sends only the organization's change, D6 Trash and Restore follow the server's rule (edit access),
// S9 every action the app logs from the browser is one the server accepts, S11 "Reset password…" isn't offered for
// your own account.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { createElement } from 'react';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { CLIENT_AUDIT_ACTIONS } from '../../server/lib/auditActions.js';

const ROOT = join(__dirname, '../..');
const SRC = join(ROOT, 'src');
const src = (f) => readFileSync(join(SRC, f), 'utf8');

// State changes the store asks for (server rendering never applies them): kept so tests can apply them.
const updates = vi.hoisted(() => []);
vi.mock('react', async (importOriginal) => {
  const R = await importOriginal();
  const useState = (init) => { const [v, set] = R.useState(init); return [v, (u) => { updates.push(u); set(u); }]; };
  return { ...R, default: { ...R, useState }, useState };
});
const after = (store, action) => {
  updates.length = 0;
  action();
  return updates.filter((u) => typeof u === 'function').reduce((s, u) => u(s), store.api.get());
};

vi.mock('../../src/data/mockData', async (importOriginal) => {
  const m = await importOriginal();
  const at = Date.now();
  const file = (o) => ({
    type: 'file', ext: 'txt', size: 10, parentId: null, space: 'my', ownerId: m.ME, createdAt: at, modifiedAt: at, modifiedBy: m.ME,
    lastOpened: null, favorite: false, trashed: false, sharedWith: [], link: null, content: 'x', version: 1, versions: [], comments: [],
    lock: null, labels: [], linkLog: [], ...o,
  });
  return {
    ...m,
    ITEMS: [
      ...m.ITEMS,
      // Mine, in a team folder where I'm a Viewer (Design Studio, t4).
      file({ id: 'c5-t4', name: 'Mine in t4.txt', space: 't4' }),
      // Someone else's, shared with me as Viewer, that I trashed while I could still edit it.
      file({ id: 'c5-gone', name: 'Trashed by me.txt', ownerId: 'u2', sharedWith: [{ userId: m.ME, role: 'viewer' }], trashed: true, trashedAt: at, trashedBy: m.ME }),
      // Editable (I'm an Editor in t2): trashed and restored as before.
      file({ id: 'c5-t2', name: 'Editable.txt', space: 't2' }),
      file({ id: 'c5-t2x', name: 'Editable trashed.txt', space: 't2', trashed: true, trashedAt: at, trashedBy: 'u3' }),
    ],
    TASKS: [...(m.TASKS || []), { id: 'c5-task', itemId: 'c5-t2', title: 'Review', note: '', assigneeId: 'u3', createdBy: m.ME, createdAt: at, due: null, priority: 'normal', status: 'open', completedAt: null, completedBy: null }],
  };
});

let store = null;
beforeAll(async () => {
  const { DriveStoreProvider, useDrive } = await import('../../src/store/DriveStore.jsx');
  const Grab = () => { store = useDrive(); return null; };
  renderToStaticMarkup(createElement(DriveStoreProvider, null, createElement(Grab)));
});

describe('D6: Trash and Restore follow the server’s rule (edit access)', () => {
  it('your own file in a team folder where you are a Viewer is skipped as view-only', () => {
    let res;
    const s = after(store, () => { res = store.api.trashItems(['c5-t4', 'c5-t2']); });
    expect(res).toMatchObject({ trashed: 1, denied: 1 });
    expect(s.items['c5-t4'].trashed).toBe(false);
    expect(s.items['c5-t2'].trashed).toBe(true);
  });
  it('an item you trashed but can now only view isn’t restored', () => {
    const s = after(store, () => store.api.restoreItems(['c5-gone', 'c5-t2x']));
    expect(store.api.restoreItems.restored).toBe(1);
    expect(s.items['c5-gone'].trashed).toBe(true);
    expect(s.items['c5-t2x'].trashed).toBe(false);
  });
  it('the menus use the same rule', () => {
    const a = src('store/useItemActions.jsx');
    expect(a).toMatch(/const denied = all\.filter\(\(i\) => !locked\.includes\(i\) && !canEdit\(accessOf\(state, i\)\)\);/);
    expect(a).toMatch(/id: 'restore', label: t\('Restore'\), icon: RotateCcw, onClick: \(\) => restore\(items\), disabled: !items\.some\(\(i\) => canEdit\(accessOf\(state, i\)\)\)/);
    expect(src('store/DriveStore.jsx')).not.toMatch(/ownerId === snap\.meId \|\| it\.trashedBy === snap\.meId/);
  });
});

describe('D4: a reassigned task', () => {
  it('is recorded as “Task reassigned” (the server notifies the new assignee)', () => {
    const s = after(store, () => store.api.updateTask('c5-task', { assigneeId: 'u7' }));
    expect(s.tasks.find((t) => t.id === 'c5-task').assigneeId).toBe('u7');
    expect(s.audit[0]).toMatchObject({ action: 'Task reassigned', itemId: 'c5-t2', teamId: 't2' });
    expect(s.audit[0].details).toMatch(/"Review" →/);
  });
  it('other edits record nothing', () => {
    const before = store.api.get().audit.length;
    const s = after(store, () => store.api.updateTask('c5-task', { title: 'Review again' }));
    expect(s.audit.length).toBe(before);
  });
  it('has Spanish and Filipino', () => {
    expect(es['Task reassigned']).toBeTruthy();
    expect(fil['Task reassigned']).toBeTruthy();
  });
});

describe('D5: deleting a label or data template', () => {
  it('on a server, only the organization’s list changes (the server cleans the items)', () => {
    const s = src('store/DriveStore.jsx');
    expect(s).toMatch(/const items = isServerMode\(\) \? s\.items : Object\.fromEntries\(Object\.entries\(s\.items\)\.map\(\(\[k, v\]\) => \[k, v\.labels\?\.includes\(id\)/);
    expect(s).toMatch(/const items = isServerMode\(\) \? s\.items : Object\.fromEntries\(Object\.entries\(s\.items\)\.map\(\(\[k, v\]\) => \[k, v\.meta\?\.templateId === id/);
  });
  it('in the browser-only app, items still lose it', () => {
    const st = store.api.get();
    const label = st.org.labels[0];
    const id = Object.values(st.items).find((i) => (i.labels || []).includes(label.id))?.id;
    const s = after(store, () => store.api.deleteLabel(label.id));
    expect(s.org.labels.some((l) => l.id === label.id)).toBe(false);
    if (id) expect(s.items[id].labels).not.toContain(label.id);
  });
});

// ---- S9: what the browser logs is what the server accepts ----
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory()
  ? (['node_modules', 'test', 'i18n'].includes(e.name) ? [] : walk(join(d, e.name)))
  : /\.(jsx?|mjs)$/.test(e.name) ? [join(d, e.name)] : []));
function callArgs(code, open) {
  const args = []; let depth = 0; let start = open + 1;
  for (let i = open; i < code.length; i++) {
    const c = code[i];
    if (c === "'" || c === '"' || c === '`') { for (i++; i < code.length && code[i] !== c; i++) if (code[i] === '\\') i++; continue; }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) { depth--; if (depth === 0) { args.push(code.slice(start, i)); return args; } }
    else if (c === ',' && depth === 1) { args.push(code.slice(start, i)); start = i + 1; }
  }
  return args;
}
const literals = (arg = '') => [...arg.matchAll(/'([A-Z][^'\\]*)'/g)].map((m) => m[1]);

describe('S9: browser activity actions', () => {
  it('every action logged from the browser is on the server’s list', () => {
    const found = new Map();
    for (const f of walk(SRC)) {
      const code = readFileSync(f, 'utf8');
      for (const m of code.matchAll(/(?<![\w.])(log|logEvent)\(/g)) add(literals(callArgs(code, m.index + m[1].length)[m[1] === 'logEvent' ? 0 : 1]), f);
      for (const m of code.matchAll(/\.logEvent\(/g)) add(literals(callArgs(code, m.index + 9)[0]), f);
      for (const m of code.matchAll(/(?<![\w.])commitVersion\(/g)) add(literals(callArgs(code, m.index + 13)[3]), f);
    }
    function add(list, f) { list.forEach((a) => found.set(a, relative(ROOT, f))); }
    expect(found.size).toBeGreaterThan(80);
    for (const a of ['Task reassigned', 'New version uploaded', 'File downloaded', 'Folder created']) expect(found.has(a), a).toBe(true);
    const missing = [...found].filter(([a]) => !CLIENT_AUDIT_ACTIONS.has(a)).map(([a, f]) => `${a} (${f})`);
    expect(missing).toEqual([]);
  });
});

describe('S11: your own password', () => {
  it('“Reset password…” is unavailable for your own account, pointing to Settings → Security', () => {
    expect(src('views/AdminView.jsx')).toMatch(/label: t\('Reset password…'\), icon: KeyRound, disabled: self, hint: self \? t\('Change your own password in Settings → Security'\)/);
    expect(es['Change your own password in Settings → Security']).toBeTruthy();
    expect(fil['Change your own password in Settings → Security']).toBeTruthy();
  });
});

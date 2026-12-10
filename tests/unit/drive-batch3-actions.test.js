// Drive batch 3: actions report what really happened.
// D6 copies / version restores that load contents first, D7 deleting a version of a checked-out file, D8 clearing
// link activity, D9 labels on a file someone else checked out, D10 approval reminders, D11 "Resend invitation",
// D24 the Move toast's folder name, D25 the details panel's link state, D28 keyboard share suggestions,
// D29 "Manage members" over the Share dialog.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { createElement } from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { notificationBody } from '../../src/notifications/text.js';

const SRC = join(__dirname, '../../src');
const src = (f) => readFileSync(join(SRC, f), 'utf8');

// State changes the store asks for (server rendering never applies them): kept so tests can apply them.
const updates = vi.hoisted(() => []);
vi.mock('react', async (importOriginal) => {
  const R = await importOriginal();
  const useState = (init) => { const [v, set] = R.useState(init); return [v, (u) => { updates.push(u); set(u); }]; };
  return { ...R, default: { ...R, useState }, useState };
});
// uniqueName as another change makes it: sibling names cached per items OBJECT. Reducers that change `items` in
// place between calls must still get distinct names.
vi.mock('../../src/store/selectors', async (importOriginal) => {
  const m = await importOriginal();
  const cache = new WeakMap();
  const uniqueName = (state, name, parentId, space, excludeId) => {
    let per = cache.get(state.items);
    if (!per) { per = new Map(); cache.set(state.items, per); }
    const key = `${parentId || ''}|${space}`;
    if (!per.has(key)) {
      per.set(key, Object.values(state.items)
        .filter((i) => !i.trashed && i.parentId === (parentId || null) && (parentId ? true : i.space === space))
        .map((i) => [i.id, i.name.toLowerCase()]));
    }
    const sib = new Set(per.get(key).filter(([id]) => id !== excludeId).map(([, n]) => n));
    if (!sib.has(name.toLowerCase())) return name;
    const dot = name.lastIndexOf('.');
    const base = dot > 0 ? name.slice(0, dot) : name; const ext = dot > 0 ? name.slice(dot) : '';
    let n = 1;
    while (sib.has(`${base} (${n})${ext}`.toLowerCase())) n++;
    return `${base} (${n})${ext}`;
  };
  return { ...m, uniqueName };
});
/** Run the store action and return the state its change makes. */
const after = (store, action) => {
  updates.length = 0;
  action();
  return updates.filter((u) => typeof u === 'function').reduce((s, u) => u(s), store.api.get());
};

// Sample data with a few extra files and an approval, so the real store can be exercised.
vi.mock('../../src/data/mockData', async (importOriginal) => {
  const m = await importOriginal();
  const at = Date.now();
  const file = (o) => ({
    type: 'file', ext: 'txt', size: 10, parentId: null, space: 'my', ownerId: m.ME, createdAt: at, modifiedAt: at, modifiedBy: m.ME,
    lastOpened: null, favorite: false, trashed: false, sharedWith: [], link: null, content: 'x', version: 2, versions: [], comments: [],
    lock: null, labels: [], linkLog: [], ...o,
  });
  const v1 = { id: 'v1', no: 1, size: 5, content: 'old', at: at - 1000, by: m.ME };
  return {
    ...m,
    ITEMS: [
      ...m.ITEMS,
      file({ id: 'b3-lazy', name: 'Big.txt', content: undefined, _lazy: { sig: 's1' } }),
      file({ id: 'b3-ver', name: 'Versions.txt', versions: [v1] }),
      file({ id: 'b3-locked', name: 'Locked.txt', versions: [v1], lock: { by: 'u2', at } }),
      // Two files named a.txt in different folders, and an empty destination folder.
      file({ id: 'b3-f1', name: 'Folder one', type: 'folder', ext: '' }),
      file({ id: 'b3-f2', name: 'Folder two', type: 'folder', ext: '' }),
      file({ id: 'b3-dest', name: 'Destination', type: 'folder', ext: '' }),
      file({ id: 'b3-a1', name: 'a.txt', parentId: 'b3-f1' }),
      file({ id: 'b3-a2', name: 'a.txt', parentId: 'b3-f2' }),
      // A leaver's two same-named top-level files in their own space.
      file({ id: 'b3-l1', name: 'notes.txt', space: 'user', ownerId: 'u5' }),
      file({ id: 'b3-l2', name: 'notes.txt', space: 'user', ownerId: 'u5' }),
    ],
    APPROVALS: [
      ...m.APPROVALS,
      { id: 'b3-ap', itemId: 'b3-ver', requestedBy: m.ME, requestedAt: at, due: null, message: '', mode: 'all', applyLabel: false, status: 'pending', decidedAt: null, version: 2,
        approvers: [{ userId: 'u2', decision: 'pending', at: null, comment: '' }, { userId: 'u3', decision: 'approved', at, comment: '' }] },
      { id: 'b3-ap-recent', itemId: 'b3-ver', requestedBy: m.ME, requestedAt: at, remindedAt: at - 60000, due: null, message: '', mode: 'all', applyLabel: false, status: 'pending', decidedAt: null, version: 2,
        approvers: [{ userId: 'u2', decision: 'pending', at: null, comment: '' }] },
    ],
  };
});

let store = null;
beforeAll(async () => {
  const { DriveStoreProvider, useDrive } = await import('../../src/store/DriveStore.jsx');
  const Grab = () => { store = useDrive(); return null; };
  renderToStaticMarkup(createElement(DriveStoreProvider, null, createElement(Grab)));
});

describe('copying files whose contents must be loaded first (D6)', () => {
  it('returns a promise and resolves to 0 with the real reason when loading fails', async () => {
    const { api } = store;
    expect(api.get().items['b3-lazy']).toBeTruthy();
    const res = api.copyItems(['b3-lazy'], null, 'my');
    expect(typeof res?.then).toBe('function'); // not a count claimed before anything happened
    await expect(res).resolves.toBe(0);
    expect(api.copyItems.lastError).toBeTruthy();
  });

  it('never loops: contents that still aren’t there after loading are reported, not retried forever', () => {
    const { api } = store;
    expect(api.copyItems(['b3-lazy'], null, 'my', true)).toBe(0);
    expect(api.copyItems.lastError).toMatch(/couldn’t be loaded/);
  });

  it('an ordinary copy still answers at once with the number copied', () => {
    expect(store.api.copyItems(['b3-ver'], null, 'my')).toBe(1);
  });

  it('the Copy dialog shows progress and reports success only from the result', () => {
    const s = src('components/dialogs/FileDialogs.jsx');
    expect(s).toMatch(/typeof res\?\.then === 'function' \? toast\(t\('Copying \{what\}…'/);
    expect(s).toMatch(/if \(progress\) res\.then\(report\); else report\(res\);/);
    expect(s).toMatch(/t\(api\.copyItems\.lastError \|\| 'Nothing was copied'\)/);
  });
});

describe('restoring a version (D6)', () => {
  it('gives a promise (never a premature true) while contents are still loading', async () => {
    const res = store.api.restoreVersion('b3-ver', 'v1');
    expect(res).not.toBe(true);
    expect(typeof res?.then).toBe('function');
  });

  it('the Versions tab waits for the result and shows the real reason on failure', () => {
    const s = src('components/files/Collaboration.jsx');
    expect(s).toMatch(/onConfirm: async \(\) => \{\s*const res = api\.restoreVersion\(item\.id, v\.id\);/);
    expect(s).toMatch(/const ok = await res;/);
    expect(s).toMatch(/t\(api\.restoreVersion\.lastError \|\| 'Could not restore this version'\)/);
  });

  it('a version that’s gone or a file checked out by someone else says why', () => {
    const d = src('store/DriveStore.jsx');
    expect(d).toMatch(/o\.restoreVersion\.lastError = 'That version no longer exists'; return false;/);
    expect(d).toMatch(/o\.restoreVersion\.lastError = 'Could not restore — the file is locked'; return false;/);
    // Failures while fetching resolve to false with the reason; nothing is swallowed with .catch(() => {}).
    expect(d).not.toMatch(/o\.restoreVersion\([^)]*\)\)\.catch\(\(\) => \{\}\)/);
    expect(d).not.toMatch(/o\.copyItems\([^)]*\)\)\.catch\(\(\) => \{\}\)/);
  });
});

describe('deleting a version (D7)', () => {
  it('true when deleted, null for a file someone else checked out or a version that isn’t there', () => {
    const { api } = store;
    expect(api.deleteVersion('b3-ver', 'v1')).toBe(true);
    expect(api.deleteVersion('b3-locked', 'v1')).toBeNull();
    expect(api.deleteVersion('b3-ver', 'nope')).toBeNull();
  });

  it('the Versions tab only says “deleted” when it was, and explains a checked-out file', () => {
    const s = src('components/files/Collaboration.jsx');
    expect(s).toMatch(/if \(res === true\) ui\.toast\(t\('Version \{n\} deleted'/);
    expect(s).toMatch(/else if \(res === false\) ui\.toast\(t\('This file is on legal hold/);
    expect(s).toMatch(/has this file checked out\. Versions can’t be deleted until it’s checked in\./);
    expect(s).not.toMatch(/deleteVersion\(item\.id, v\.id\) === false\) ui\.toast[^\n]*\n\s*else ui\.toast\(t\('Version \{n\} deleted'/);
  });
});

describe('clearing link activity (D8)', () => {
  it('asks first and offers no Undo (the server can’t take the old entries back)', () => {
    const s = src('components/dialogs/ShareDialog.jsx');
    const clear = s.match(/const clearLog = [^]*?\n {2}\}\);/)[0];
    expect(clear).toMatch(/ui\.openDialog\('confirm'/);
    expect(clear).toMatch(/danger: true/);
    expect(clear).not.toMatch(/Undo|updateItem/);
    expect(s).not.toMatch(/linkLog: \[\.\.\.cur, \.\.\.prev\]/);
  });
});

describe('labels on a file someone else checked out (D9)', () => {
  it('use the same check as the rest of the app (canModify) and say why they can’t change', () => {
    const s = src('components/files/FileDetailsPanel.jsx');
    const labels = s.slice(s.indexOf("{t('Labels')}"), s.indexOf("{t('Custom fields')}"));
    expect(labels).toMatch(/\{modifiable && !item\.trashed && <button/);
    expect(labels).toMatch(/onRemove=\{modifiable && !item\.trashed/);
    expect(labels).not.toMatch(/\beditable && !item\.trashed && <button/);
    expect(labels).toMatch(/Labels can be changed once it’s checked in\./);
  });
});

describe('approval reminders (D10)', () => {
  it('record when the approvers were reminded (the server notifies them) and name who', () => {
    const r = store.api.remindApproval('b3-ap');
    expect(r.sent).toEqual(['u2']); // only those who haven't answered
  });

  it('refuse to remind again within a few minutes', () => {
    const r = store.api.remindApproval('b3-ap-recent');
    expect(r.sent).toEqual([]);
    expect(r.wait).toBeGreaterThan(0);
  });

  it('nothing to remind for a request that isn’t yours or isn’t pending', () => {
    expect(store.api.remindApproval('missing').sent).toEqual([]);
  });

  it('the button uses it instead of only writing an activity entry', () => {
    const s = src('components/files/Workflow.jsx');
    expect(s).toMatch(/onClick=\{remind\}/);
    expect(s).toMatch(/api\.remindApproval\(a\.id\)/);
    expect(s).not.toMatch(/ui\.toast\(t\('Reminder sent'\)/);
  });

  it('reminder notifications are translated', () => {
    expect(es['reminded you to approve "{name}"']).toBeTruthy();
    expect(notificationBody('reminded you to approve "Plan.docx"')).toBe('reminded you to approve "Plan.docx"');
  });
});

describe('same-named items arriving in one folder get distinct names (even with uniqueName cached per items object)', () => {
  it('copying two “a.txt” into one folder gives “a.txt” and “a (1).txt”', () => {
    const s = after(store, () => expect(store.api.copyItems(['b3-a1', 'b3-a2'], 'b3-dest', 'my')).toBe(2));
    const names = Object.values(s.items).filter((i) => i.parentId === 'b3-dest').map((i) => i.name).sort();
    expect(names).toEqual(['a (1).txt', 'a.txt']);
  });

  it('offboarding moves two same-named files into “Transferred from …” as “notes.txt” and “notes (1).txt”', () => {
    const { api } = store;
    expect(api.get().users.some((u) => u.id === 'u5')).toBe(true);
    let r = null;
    const s = after(store, () => { r = api.offboardUser('u5', { newOwnerId: api.get().meId, transferFiles: true }); });
    expect(r).not.toBeNull();
    const folder = Object.values(s.items).find((i) => i.name.startsWith('Transferred from'));
    expect(folder).toBeTruthy();
    expect([s.items['b3-l1'].name, s.items['b3-l2'].name].sort()).toEqual(['notes (1).txt', 'notes.txt']);
    expect(s.items['b3-l1'].parentId).toBe(folder.id);
  });
});

describe('“Resend invitation” (D11)', () => {
  it('only says an invitation was sent once the server sent it; disabled with the reason when email is off', () => {
    // Batch 4 made it work (POST /api/admin/users/:id/welcome, see tests/unit/batch4-guests.test.js).
    const s = src('sharing/GuestsTab.jsx');
    expect(s).toMatch(/await serverApi\.resendWelcome\(u\.id\);\s*ui\.toast\(t\('Invitation sent to/);
    expect(s).toMatch(/disabled: true, hint: t\('Email isn’t set up, so invitations can’t be sent/);
  });
});

describe('small fixes (D24, D25, D28, D29)', () => {
  it('D24: the Move / Copy toasts name the folder as the picker shows it (My Folders translated)', () => {
    const s = src('components/dialogs/FileDialogs.jsx');
    expect(s).toMatch(/const destName = destOpt && optName\(destOpt\);/);
  });

  it('D25: the details panel shows restricted links and links that don’t work', () => {
    const s = src('components/files/FileDetailsPanel.jsx');
    expect(s).toMatch(/const link = linkStatus\(state, item\);/);
    expect(s).toMatch(/t\('Restricted — only people added'\)/);
    expect(s).toMatch(/expired: \(\) => t\('Not working: the link expired \{date\}'/);
    expect(s).toMatch(/'public-off': \(\) => t\(/);
    expect(s).toMatch(/'needs-password': \(\) => t\(/);
  });

  it('D28: share suggestions work from the keyboard (arrows + Enter) and are announced', () => {
    const s = src('components/dialogs/ShareDialog.jsx');
    expect(s).toMatch(/e\.key === 'ArrowDown' \|\| e\.key === 'ArrowUp'/);
    expect(s).toMatch(/if \(e\.key === 'Enter' && sugOpen && activeSug >= 0 && activeSug < sugRows\) \{\s*e\.preventDefault\(\);\s*pickSug\(activeSug\);/);
    expect(s).toMatch(/role="combobox"/);
    expect(s).toMatch(/role="listbox"/);
    expect(s).toMatch(/role="option" aria-selected=\{activeSug === i\}/);
  });

  it('D29: “Manage members” opens over the Share dialog (people added there are kept)', () => {
    const s = src('components/dialogs/ShareDialog.jsx');
    expect(s).toMatch(/ui\.pushDialog\('teamMembers', \{ teamId: team\.id \}\)/);
    expect(s).not.toMatch(/ui\.openDialog\('teamMembers'/);
  });

  it('new messages are translated', () => {
    for (const k of ['Copying {what}…', 'Restoring version {n}…', 'Clear link activity?', 'Password protected', 'That version no longer exists',
      'Some files’ contents couldn’t be loaded, so nothing was copied', 'Reminder sent to {names}. They’ll get a notification in WorkDrive.']) {
      expect(es[k], k).toBeTruthy();
      expect(fil[k], k).toBeTruthy();
    }
  });
});

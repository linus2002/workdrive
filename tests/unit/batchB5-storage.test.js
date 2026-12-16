// Audit 5, batch B (storage), app side: the storage meter, My Files and the quota checks use the server's figure,
// or count by owner as the server does (D1); an upload is done only once the server has the file, and a refusal
// shows the server's reason, logs nothing and deletes the uploaded bytes (D3); the server's refusal of too many
// comments is translated (S8).
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { myUsage, myQuota, teamUsage, quotaError, countsForMe } from '../../src/store/selectors.js';
import { applyChanges, rebase, diffState } from '../../src/data/sync/core.js';
import { confirmUpload, uploadRefusedMessage, cancelAllPlan } from '../../src/store/UploadContext.jsx';
import { setLanguage } from '../../src/i18n/core.js';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const src = (p) => readFileSync(join(__dirname, '../../src', p), 'utf8');
const file = (id, o) => ({ id, type: 'file', name: `${id}.txt`, parentId: null, space: 'my', ownerId: 'me', size: 0, trashed: false, sharedWith: [], ...o });
const baseState = (items, extra = {}) => ({
  meId: 'me', items: Object.fromEntries(items.map((i) => [i.id, i])), users: [], org: { userQuota: 1000 },
  teams: [{ id: 't1', name: 'Ops', quota: 500, members: [{ userId: 'me', role: 'editor' }] }], ...extra,
});

describe('D1: storage figures', () => {
  // My file in my tree, my upload into Ada's folder (space 'user' here), Ada's upload into my folder, a team file.
  const items = [
    file('mine', { size: 400 }),
    file('inAdas', { size: 700, space: 'user', parentId: 'adaFolder' }),
    file('adasInMine', { size: 300, ownerId: 'ada' }),
    file('team', { size: 100, space: 't1' }),
  ];

  it('without server figures, counts what the server charges me: my own files outside team folders', () => {
    const s = baseState(items);
    expect(myUsage(s)).toBe(1100);
    expect(teamUsage(s, 't1')).toBe(100);
    expect(myQuota(s)).toBe(1000);
    expect(items.filter((i) => countsForMe(s, i)).map((i) => i.id)).toEqual(['mine', 'inAdas']);
    // So the browser refuses what the server would, also for an upload into someone else's folder.
    expect(quotaError(s, 'my', 1)).toMatch(/My Folders/);
    expect(quotaError(s, 'user', 1)).toMatch(/My Folders/);
    // A new version of someone else's file counts for them (unknown here): not refused here.
    expect(quotaError(s, 'my', 1, 'ada')).toBeNull();
  });

  it('with the server’s figures (state.storage), shows and checks exactly those', () => {
    const s = baseState(items, { storage: { used: 900, quota: 1000, teams: { t1: 450 } } });
    expect(myUsage(s)).toBe(900);
    expect(myQuota(s)).toBe(1000);
    expect(teamUsage(s, 't1')).toBe(450);
    expect(quotaError(s, 'my', 100)).toBeNull();
    expect(quotaError(s, 'my', 101)).toMatch(/My Folders/);
    expect(quotaError(s, 't1', 50)).toBeNull();
    expect(quotaError(s, 't1', 51)).toMatch(/Ops/);
    // No per-person limit on the server (0): nothing refused here either.
    expect(quotaError(baseState(items, { storage: { used: 5e12, quota: 0, teams: {} } }), 'my', 1e9)).toBeNull();
  });

  it('server storage updates apply, survive a rebase over unsent changes, and are never sent back', () => {
    const base = baseState(items, { storage: { used: 1, quota: 10, teams: {} } });
    const next = applyChanges(base, [{ c: 'storage', id: 'me', v: { used: 5, quota: 10, teams: {} } }]);
    expect(next.storage.used).toBe(5);
    const ours = { ...base, items: { ...base.items, mine: { ...base.items.mine, name: 'renamed.txt' } } };
    const merged = rebase(base, ours, next, 'me');
    expect(merged.storage.used).toBe(5);
    expect(merged.items.mine.name).toBe('renamed.txt');
    expect(diffState(base, next, 'me')).toEqual([]);
  });

  it('the meter, Settings and My Files use the same figure', () => {
    expect(src('components/layout/Sidebar.jsx')).toMatch(/const quota = myQuota\(state\)/);
    expect(src('components/layout/Topbar.jsx')).toMatch(/const quota = myQuota\(state\)/);
    expect(src('views/SettingsView.jsx')).toMatch(/const quota = myQuota\(state\)/);
    expect(src('views/ListViews.jsx')).toMatch(/filter\(\(i\) => countsForMe\(state, i\)\)/);
  });
});

describe('D3: an upload is done only once the server has the file', () => {
  const run = (saved, reason = '') => {
    const patches = [];
    const api = { whenItemSaved: vi.fn((id, onRefused) => { if (!saved) onRefused(reason); return Promise.resolve(saved); }) };
    const log = vi.fn(); const discard = vi.fn();
    const p = confirmUpload(api, { id: 'up1' }, { id: 'f1', name: 'a.txt' }, { patch: (id, f) => patches.push(f), log, discard, gone: () => false });
    return { p, patches, log, discard, api };
  };

  it('says "Saving…" first, then done and logged', async () => {
    const { p, patches, log, discard } = run(true);
    expect(patches[0]).toMatchObject({ status: 'saving', itemId: 'f1' });
    expect(await p).toBe(true);
    expect(patches.at(-1)).toEqual({ status: 'done' });
    expect(log).toHaveBeenCalledTimes(1);
    expect(discard).not.toHaveBeenCalled();
  });

  it('a refusal fails with the server’s reason, logs nothing and deletes the uploaded bytes', async () => {
    const { p, patches, log, discard } = run(false, 'Not enough storage space in My Folders');
    expect(await p).toBe(false);
    expect(patches.at(-1)).toMatchObject({ status: 'error', itemId: null, fileId: null, retryable: true, error: 'Not saved: Not enough storage space in My Folders' });
    expect(log).not.toHaveBeenCalled();
    expect(discard).toHaveBeenCalledWith('f1');
  });

  it('the reason is translated when the app knows it', async () => {
    await setLanguage('es');
    try {
      expect(uploadRefusedMessage('Not enough storage space in My Folders')).toBe('No se guardó: No hay suficiente espacio de almacenamiento en Mis carpetas');
      expect(uploadRefusedMessage('')).toBe('El servidor no aceptó este archivo');
    } finally { await setLanguage('en'); }
  });

  it('files still saving are kept by "Cancel all"', () => {
    expect(cancelAllPlan({ a: 'uploading', b: 'saving' }, { a: 'x', b: 'x' })).toEqual({ ids: ['a'], kept: 1 });
  });

  it('uploads are created without their own log entry and confirmed before counting', () => {
    const code = src('store/UploadContext.jsx');
    expect(code).toMatch(/api\.createFiles\(list\.map\(\(\{ opts \}\) => \(\{ \.\.\.opts, silent: true \}\)\)\)/);
    expect(code).toMatch(/confirmCreated\(entry, created\[i\]\)/);
    expect(code).not.toMatch(/patch\(entry\.id, \{ status: 'done', progress: 100, itemId: created/);
    expect(src('store/DriveStore.jsx')).toMatch(/whenItemSaved\(id, onRefused = null\)/);
  });
});

describe('S8 and new strings: Spanish and Filipino', () => {
  it('has every new string', () => {
    for (const k of [
      'Not saved: {reason}', 'The server didn’t accept this file', '{n, plural, one {Saving # file…} other {Saving # files…}}',
      'This item has too many comments and markup. Delete some to add more.',
      'Every file you own outside team folders, also the ones you added to folders shared with you. These count toward your storage.',
    ]) { expect(es[k], k).toBeTruthy(); expect(fil[k], k).toBeTruthy(); }
  });
});

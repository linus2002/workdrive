// Audit 7, D3: "Restore to a date" read the change journal in array order, but the server sends it newest first and
// live entries are appended, so the order is mixed. The helpers now read it by time, the history lists the newest
// changes first, and the dialog starts with no time chosen (it used to default to before the very first change).
import { describe, it, expect, vi } from 'vitest';
import { createElement as h } from 'react';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const { mockState } = await import('./helpers.jsx');
const drive = { state: null, api: {} };
vi.mock('../../src/store/DriveStore', async (importOriginal) => ({ ...(await importOriginal()), useDrive: () => drive }));
vi.mock('../../src/components/common', async (importOriginal) => ({
  ...(await importOriginal()),
  // No portals in server rendering: show the dialog's parts inline.
  Modal: ({ title, children, footer }) => h('div', { 'data-modal': title }, children, h('footer', null, footer)),
}));

const { stateAt, planRestore, describeEntry, scopeHistory, journalOldestFirst } = await import('../../src/restore/restore.js');
const { default: RestoreDialog } = await import('../../src/restore/RestoreDialog.jsx');
const { render } = await import('./helpers.jsx');

// Ops Team: forecast.txt was added at 100, renamed to step1.txt at 200, then to step2.txt at 300.
const file = (over) => ({ id: 'f1', name: 'step2.txt', type: 'file', ext: 'txt', size: 3, parentId: null, space: 'tOps', version: 1, createdAt: 50, ...over });
const snapOf = (name) => ({ name, parentId: null, space: 'tOps', trashed: false, version: 1, type: 'file', ext: 'txt', size: 3 });
const E0 = { id: 'j0', at: 100, itemId: 'f1', kind: 'create', actorId: 'u1', before: null };
const E1 = { id: 'j1', at: 200, itemId: 'f1', kind: 'change', actorId: 'u1', before: snapOf('forecast.txt') };
const E2 = { id: 'j2', at: 300, itemId: 'f1', kind: 'change', actorId: 'u1', before: snapOf('step1.txt') };
const ws = (journal) => ({ meId: 'u1', users: [{ id: 'u1', name: 'Ada' }], teams: [{ id: 'tOps', name: 'Ops Team' }], items: { f1: file() }, journal });
const ORDERS = {
  'oldest first': [E0, E1, E2],
  'newest first (as the server sends it)': [E2, E1, E0],
  'mixed (server list + a live entry appended)': [E1, E0, E2],
};

describe('D3 journal order', () => {
  for (const [label, journal] of Object.entries(ORDERS)) {
    describe(label, () => {
      const s = ws(journal);
      it('is read oldest first', () => {
        expect(journalOldestFirst(s).map((e) => e.id)).toEqual(['j0', 'j1', 'j2']);
      });
      it('"Before" the first rename plans step2.txt → forecast.txt (two changes to the item after T)', () => {
        expect(stateAt(s, 199).get('f1').name).toBe('forecast.txt');
        const plan = planRestore(s, { space: 'tOps' }, 199);
        expect(plan.ops).toHaveLength(1);
        expect(plan.ops[0].kinds).toEqual(['rename']);
        expect(plan.ops[0].patch.name).toBe('forecast.txt');
        expect(plan.ops[0].detail).toContain('“step2.txt” → “forecast.txt”');
      });
      it('"Before" the second rename plans step2.txt → step1.txt; before the add takes it out of the way', () => {
        expect(planRestore(s, { space: 'tOps' }, 299).ops[0].patch.name).toBe('step1.txt');
        expect(planRestore(s, { space: 'tOps' }, 99).ops[0].kinds).toEqual(['trash']);
      });
      it('describes each change from the next later one', () => {
        expect(describeEntry(s, E0).text).toBe('added “forecast.txt”');
        expect(describeEntry(s, E1).text).toBe('renamed “forecast.txt” to “step1.txt”');
        expect(describeEntry(s, E2).text).toBe('renamed “step1.txt” to “step2.txt”');
      });
      it('lists the history newest first', () => {
        expect(scopeHistory(s, { space: 'tOps' }).map((e) => e.id)).toEqual(['j2', 'j1', 'j0']);
      });
    });
  }

  it('keeps the newest changes when the history is cut to its limit', () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ id: `k${i}`, at: 1000 + i, itemId: 'f1', kind: 'change', actorId: 'u1', before: snapOf(`n${i}.txt`) }));
    const s = ws([...many].reverse()); // newest first, as the server sends it
    const h40 = scopeHistory(s, { space: 'tOps' }, 40);
    expect(h40).toHaveLength(40);
    expect(h40[0].id).toBe('k59');
    expect(h40[39].id).toBe('k20');
  });

  it('caches the sorted copy per journal and leaves state untouched', () => {
    const journal = [E2, E1, E0];
    const s = ws(journal);
    expect(journalOldestFirst(s)).toBe(journalOldestFirst(s));
    expect(journal.map((e) => e.id)).toEqual(['j2', 'j1', 'j0']);
    const sorted = [E0, E1, E2];
    expect(journalOldestFirst(ws(sorted))).toBe(sorted); // already in order: no copy
  });
});

describe('D3 dialog default', () => {
  it('starts with no time chosen: nothing planned, Restore disabled, a hint to pick one', () => {
    drive.state = { ...mockState(), ...ws([E2, E1, E0]), settings: { language: 'en' } };
    const html = render(h(RestoreDialog, { space: 'tOps', onClose: () => {} }));
    expect(html).toContain('Choose a time: pick “Before this” on a change, or enter a date and time.');
    expect(html).not.toContain('Rename back');
    expect(html).toContain('Nothing to restore for this time');
    expect(html).toMatch(/<button[^>]*class="btn btn-primary"[^>]*disabled/);
    expect(html).toMatch(/type="datetime-local"[^>]*value=""/);
    // Recent changes, newest first.
    expect(html.indexOf('renamed “step1.txt” to “step2.txt”')).toBeLessThan(html.indexOf('renamed “forecast.txt” to “step1.txt”'));
    expect(html.indexOf('renamed “forecast.txt” to “step1.txt”')).toBeLessThan(html.indexOf('added “forecast.txt”'));
  });

  it('the new hint is translated', () => {
    const k = 'Choose a time: pick “Before this” on a change, or enter a date and time.';
    expect(es[k]).toBeTruthy();
    expect(fil[k]).toBeTruthy();
  });
});

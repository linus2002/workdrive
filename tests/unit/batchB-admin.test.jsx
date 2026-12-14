// Batch B (Admin Console and UI): a failed backup status check doesn't throw the Backups page away (D9); admin tabs
// derive their figures once per relevant change (D12); closing a preview gives focus back to what opened it (U2);
// Sessions and Audit logs fit a 1366 px screen (U3); File Requests show where uploads really go (U4); creating a
// folder says "created" only once the server has it, and a server error isn't called "can't reach the server" (U5).
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pollBackup } from '../../src/views/BackupsTab.jsx';
import { requestDestination } from '../../src/views/FileRequestsView.jsx';
import { localOrganizeUse } from '../../src/views/AdminView.jsx';
import { returnFocus, currentOpener } from '../../src/utils/focusReturn.js';
import { announceWhenSaved } from '../../src/utils/saveNotice.js';
import { syncRetryMessage } from '../../src/store/DriveStore.jsx';
import { locationOf } from '../../src/store/selectors.js';
import { renderToStaticMarkup } from 'react-dom/server';
import { useStorageStats } from '../../src/views/StorageAnalytics.jsx';
import { mockState } from './helpers.jsx';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const src = (p) => readFileSync(join(__dirname, '../../src', p), 'utf8');
const noSleep = () => Promise.resolve();

afterEach(() => { vi.useRealTimers(); });

describe('Backups: one failed status check (D9)', () => {
  it('keeps polling after a failed check and reports it, then finishes with the last status', async () => {
    const answers = [{ running: true, progress: { phase: 'files', done: 1, total: 4 } }, new Error('Failed to fetch'), { running: true }, { running: false, last: { ok: true } }];
    const seen = []; const failures = [];
    const r = await pollBackup({
      getStatus: async () => { const a = answers.shift(); if (a instanceof Error) throw a; return a; },
      onStatus: (x) => seen.push(x), onFailure: (e, n) => failures.push([e.message, n]), sleep: noSleep,
    });
    expect(r).toEqual({ running: false, last: { ok: true } });
    expect(seen).toHaveLength(3); // the failure didn't replace the status with anything
    expect(failures).toEqual([['Failed to fetch', 1]]);
  });
  it('waits longer after failures in a row (capped at 10 s) and back to 1 s once a check works', async () => {
    const waits = [];
    const answers = [new Error('a'), new Error('b'), new Error('c'), new Error('d'), new Error('e'), { running: true }, { running: false }];
    await pollBackup({
      getStatus: async () => { const a = answers.shift(); if (a instanceof Error) throw a; return a; },
      onStatus: () => {}, sleep: (ms) => { waits.push(ms); return Promise.resolve(); },
    });
    expect(waits).toEqual([1000, 2000, 4000, 8000, 10000, 10000, 1000]);
  });
  it('stops quietly when the page went away', async () => {
    let alive = true;
    const r = await pollBackup({ getStatus: async () => { alive = false; return { running: true }; }, alive: () => alive, onStatus: () => {}, sleep: noSleep });
    expect(r).toBeNull();
  });
  it('the page keeps its last good state and shows a small warning instead of the error screen', () => {
    const code = src('views/BackupsTab.jsx');
    expect(code).toMatch(/onFailure: \(e\) => setPollError/);
    expect(code).toMatch(/Couldn’t check the backup status \(\{error\}\)\. Trying again…/);
    // Only the first load (nothing to show yet) uses the full error screen.
    expect(code).not.toMatch(/catch \(e\) \{ if \(alive\.current\) setError/);
  });
});

describe('Admin tabs derive figures once per relevant change (D12)', () => {
  it('labels and templates are counted in one pass', () => {
    const items = {
      a: { id: 'a', labels: ['l1', 'l2'], meta: { templateId: 't1' } },
      b: { id: 'b', labels: ['l1', 'l1'] },
      c: { id: 'c', meta: { templateId: 't1' } },
      d: { id: 'd', labels: null },
    };
    const u = localOrganizeUse(items);
    expect(u.labels.get('l1')).toBe(2);
    expect(u.labels.get('l2')).toBe(1);
    expect(u.templates.get('t1')).toBe(2);
  });
  it('the tabs no longer recompute on every store update or render', () => {
    const admin = src('views/AdminView.jsx');
    expect(admin).not.toMatch(/const all = Object\.values\(state\.items\)/);
    expect(admin).toMatch(/useMemo\(\(\) => \(stats\.data \? null : localOrganizeUse\(state\.items\)\), \[state\.items, stats\.data\]\)/);
    expect(src('views/StorageAnalytics.jsx')).toMatch(/\[items, teamList, staleDays, server\]\);/);
    expect(src('dlp/DataProtectionTab.jsx')).toMatch(/\[state\.items, state\.users, state\.teams, state\.org, indexVersion, remote\]/);
    const sec = src('views/AdminSecurity.jsx');
    expect(sec).not.toMatch(/\), \[state\]\);/);
    expect(sec).toMatch(/\}, \[state\.items, indexVersion\]\);/);
  });
  it('the storage dashboard still works out its figures from the items and teams alone', () => {
    const state = mockState({ teams: [{ id: 't1', name: 'Ops', quota: 1e9, members: [] }] });
    let out = null;
    const Probe = () => { out = useStorageStats(state, 90, null); return null; };
    renderToStaticMarkup(<Probe />);
    expect(out.count).toBeGreaterThan(0);
    expect(out.teams.map((x) => x.id)).toEqual(['t1']);
    expect(out.largest[0].location).toMatch(/\S/);
  });
  it('while the server figures load, Storage doesn\'t count this browser\'s items for nothing', () => {
    expect(src('views/AdminView.jsx')).toMatch(/waiting \? 0 : usageByOwner\(state\)\.total/);
  });
});

/** A tiny stand-in for DOM elements and the document (the unit tests run in plain Node). */
function fakeDom() {
  const doc = { body: null, activeElement: null, querySelector: () => null };
  const el = (name, { inert = false, connected = true } = {}) => ({
    name, isConnected: connected, closest: (sel) => (sel === '[inert]' && inert ? {} : null),
    focus() { doc.activeElement = this; },
  });
  doc.body = el('body');
  doc.activeElement = doc.body;
  return { doc, el };
}

describe('closing a preview gives focus back to what opened it (U2)', () => {
  it('focuses the opener once focus fell to the page body', () => {
    const { doc, el } = fakeDom();
    const row = el('row');
    expect(returnFocus(row, doc)).toBe(true);
    expect(doc.activeElement).toBe(row);
  });
  it('never takes focus from something that has it (a dialog the action opened)', () => {
    const { doc, el } = fakeDom();
    const dialogBtn = el('dialog button');
    doc.activeElement = dialogBtn;
    expect(returnFocus(el('row'), doc)).toBe(false);
    expect(doc.activeElement).toBe(dialogBtn);
  });
  it('falls back to the file list when the opener left the page, and skips inert elements', () => {
    const { doc, el } = fakeDom();
    const list = el('list');
    doc.querySelector = (sel) => (sel === '#main .browser-body' ? list : null);
    expect(returnFocus(el('row', { connected: false }), doc)).toBe(true);
    expect(doc.activeElement).toBe(list);
    doc.activeElement = doc.body;
    doc.querySelector = () => null;
    expect(returnFocus(el('row', { inert: true }), doc)).toBe(false);
  });
  it('the opener is what had focus, never the body or something inside a preview', () => {
    const { doc, el } = fakeDom();
    expect(currentOpener(doc)).toBeNull();
    const inPreview = { ...el('btn'), closest: (sel) => (sel === '.preview-overlay' ? {} : null) };
    doc.activeElement = inPreview;
    expect(currentOpener(doc)).toBeNull();
    const row = el('row');
    doc.activeElement = row;
    expect(currentOpener(doc)).toBe(row);
  });
  it('focus is given back after the page stops being inert (Escape and the close button alike)', () => {
    const layout = src('components/layout/AppLayout.jsx');
    const i = layout.indexOf('behind.forEach((el) => { el.inert = false; });');
    expect(i).toBeGreaterThan(0);
    expect(layout.indexOf('returnFocus(takePreviewOpener())')).toBeGreaterThan(i);
    expect(src('store/UIContext.jsx')).toMatch(/previewOpener\.current = currentOpener\(\)/);
  });
});

describe('Sessions and Audit logs fit a 1366 px screen (U3)', () => {
  it('Sessions: one column fewer ("Signed in" under "Last active"), cells wrap, the Sign out button stays', () => {
    const code = src('views/AdminSecurity.jsx');
    expect(code).toMatch(/className="table sessions-table"/);
    expect(code).not.toMatch(/<th className="hide-sm">\{t\('Signed in'\)\}<\/th>/);
    expect(code).toMatch(/t\('Signed in \{date\}'/);
    expect(code).not.toMatch(/<td className="nowrap"><Icon/);
  });
  it('Audit logs: Details wraps (no fixed 220 px truncation) and the IP sits under the user', () => {
    const code = src('views/AdminView.jsx');
    expect(code).toMatch(/className="table audit-table"/);
    expect(code).not.toMatch(/hide-sm muted truncate-cell">\{a\.details\}/);
    expect(code).not.toMatch(/<th className="hide-sm">\{t\('IP address'\)\}<\/th>/);
    const css = src('styles/global.css');
    expect(css).toMatch(/\.audit-text \{[^}]*overflow-wrap: anywhere/);
    expect(css).toMatch(/\.audit-clamp \{[^}]*-webkit-line-clamp: 3/);
  });
});

describe('File Requests show where uploads go (U4)', () => {
  const state = {
    teams: [],
    items: {
      p: { id: 'p', name: 'Clients', type: 'folder', parentId: null, space: 'my' },
      f: { id: 'f', name: 'Intake', type: 'folder', parentId: 'p', space: 'my' },
    },
  };
  it('the request\'s own folder, with its path, not the folder above it', () => {
    expect(locationOf(state, state.items.f)).toBe('My Folders / Clients'); // what the list showed before
    expect(requestDestination(state, state.items.f)).toBe('My Folders / Clients / Intake');
    expect(requestDestination(state, state.items.p)).toBe('My Folders / Clients');
  });
});

describe('creating a folder: truthful messages (U5)', () => {
  const fakeUi = () => {
    const calls = [];
    return {
      calls,
      toast: (m, o) => { calls.push(['toast', m, o?.type]); return 'id1'; },
      updateToast: (id, m, o) => calls.push(['update', id, m, o?.type]),
      dismissToast: (id) => calls.push(['dismiss', id]),
    };
  };
  const msgs = { saving: 'Saving…', done: 'Folder created' };
  it('a quick server answer shows only "created"', async () => {
    vi.useFakeTimers();
    const ui = fakeUi();
    const p = announceWhenSaved(ui, Promise.resolve(true), msgs);
    await p;
    vi.runAllTimers();
    expect(ui.calls).toEqual([['toast', 'Folder created', 'success']]);
  });
  it('a slow or retried save says "Saving…" first and turns it into "created" when it lands', async () => {
    vi.useFakeTimers();
    const ui = fakeUi();
    let land;
    const p = announceWhenSaved(ui, new Promise((r) => { land = r; }), msgs);
    vi.advanceTimersByTime(1000);
    expect(ui.calls).toEqual([['toast', 'Saving…', 'info']]);
    land(true);
    await p;
    expect(ui.calls[1]).toEqual(['update', 'id1', 'Folder created', 'success']);
  });
  it('a refused create never says "created"', async () => {
    vi.useFakeTimers();
    const ui = fakeUi();
    let land;
    const p = announceWhenSaved(ui, new Promise((r) => { land = r; }), msgs);
    vi.advanceTimersByTime(1000);
    land(false);
    await p;
    expect(ui.calls.map((c) => c[0])).toEqual(['toast', 'dismiss']);
  });
  it('a server error is not "can\'t reach the server"', () => {
    expect(syncRetryMessage({ status: 0 })).toMatch(/Can’t reach the WorkDrive server/);
    expect(syncRetryMessage({})).toMatch(/Can’t reach the WorkDrive server/);
    for (const status of [500, 502, 503, 408]) {
      const m = syncRetryMessage({ status });
      expect(m).not.toMatch(/reach/);
      expect(m).toMatch(/server had a problem/);
    }
    expect(syncRetryMessage({ status: 429 })).toMatch(/busy/);
    expect(syncRetryMessage({ status: 507 })).toMatch(/out of storage/);
  });
  it('the New folder and New document dialogs wait for the server before saying "created"', () => {
    const code = src('components/dialogs/FileDialogs.jsx');
    expect(code).toMatch(/announceWhenSaved\(ui, api\.whenItemSaved\(id\)/);
    expect(code).toMatch(/announceWhenSaved\(ui, api\.whenItemSaved\(created\.id\)/);
    expect(code).not.toMatch(/toast\(finalName === name\.trim\(\)/);
  });
});

describe('new strings are translated', () => {
  const keys = [
    'Couldn’t check the backup status ({error}). Trying again…', 'Uploads go to {place}', 'Signed in {date}',
    'The server had a problem saving your changes. Saving again shortly; your work is kept in this browser.',
    'Saving folder "{name}"… It will be retried until the server confirms it.', 'Saving "{name}"… It will be retried until the server confirms it.',
  ];
  it.each(keys)('%s', (k) => {
    expect(es[k]).toBeTruthy();
    expect(fil[k]).toBeTruthy();
  });
});

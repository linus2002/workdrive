// Batch B (audit 5, live UI): focus comes back to the file after a dialog opened from its menu, and panels opened
// from the menu take focus (U2); file requests can go into My Folders and a team folder's top level (U3); the list's
// column tracks follow the columns still shown on narrow screens, and long column titles end in "…" (U4); Spanish
// and Filipino on sign-in activity, the audit log, sessions, backup import, template hovers and the Help panel (U5).
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { wantsPanelFocus } from '../../src/components/files/FileDetailsPanel.jsx';
import { columnTracks } from '../../src/components/files/FileBrowser.jsx';
import { KeyCombo } from '../../src/components/dialogs/ProductivityDialogs.jsx';
import { requestTarget, writableFolders } from '../../src/store/selectors.js';
import { auditDetails, auditTarget, deviceLabel } from '../../src/utils/productivity.js';
import { setLanguage, t } from '../../src/i18n/core.js';
import { mockState } from './helpers.jsx';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

const src = (p) => readFileSync(join(__dirname, '../../src', p), 'utf8');

describe('U2: focus after a dialog or panel opened from a file’s menu', () => {
  it('choosing a context-menu item gives focus back to the row / ⋮ button before the item runs', () => {
    const host = src('components/common/index.jsx');
    const body = host.slice(host.indexOf('export function ContextMenuHost'), host.indexOf('/* ---------------- Toasts'));
    expect(body).toMatch(/<MenuList items=\{menu\.items\} onClose=\{\(\) => \{ hideMenu\(\); refocusTrigger\(\); \}\} \/>/);
    // MenuList closes the menu (and so hands focus back) before calling the item's action.
    expect(host).toMatch(/onClose\?\.\(\); it\.onClick\?\.\(\);/);
  });
  it('View details, Comments and Version history from the menu ask the panel to take focus', () => {
    const acts = src('store/useItemActions.jsx');
    expect(acts).toMatch(/showDetails\(singleFile, 'comments', true\)/);
    expect(acts).toMatch(/showDetails\(singleFile, 'versions', true\)/);
    expect(acts.match(/label: t\('View details'\), icon: Info, onClick: \(\) => showDetails\(single, null, true\)/g)).toHaveLength(3);
    // The "I" key still opens the panel without moving focus out of the list.
    expect(src('components/files/FileBrowser.jsx')).toMatch(/actions\.showDetails\(selectedItems\[0\]\);/);
  });
  it('the panel takes focus only for a fresh request that asked for it, and never from under a dialog', () => {
    const now = 1_000_000;
    expect(wantsPanelFocus({ focus: true, at: now - 100 }, now, false)).toBe(true);
    expect(wantsPanelFocus({ focus: false, at: now - 100 }, now, false)).toBe(false);
    expect(wantsPanelFocus({ focus: true, at: now - 5000 }, now, false)).toBe(false);
    expect(wantsPanelFocus({ focus: true, at: now - 100 }, now, true)).toBe(false);
    expect(wantsPanelFocus(null, now, false)).toBe(false);
  });
  it('a preview opened from a search suggestion remembers the search box (opened before the box lets go)', () => {
    const bar = src('components/layout/SearchBar.jsx');
    const pick = bar.slice(bar.indexOf('const pick = (item) =>'), bar.indexOf('// Arrow keys walk the results'));
    expect(pick.indexOf('actions.open(item, [item])')).toBeGreaterThan(0);
    expect(pick.indexOf('actions.open(item, [item])')).toBeLessThan(pick.indexOf('inputRef.current?.blur()'));
  });
});

describe('U3: file requests into My Folders and team folder tops', () => {
  const state = mockState();
  it('the top of My Folders is a destination, named in the reader’s language', () => {
    const d = requestTarget(state, { folderId: null, space: 'my' });
    expect(d).toMatchObject({ folderId: null, space: 'my', name: 'My Folders', label: 'My Folders', route: '/folders' });
  });
  it('a team folder’s top level is a destination while the team exists', () => {
    const team = state.teams[0];
    expect(requestTarget(state, { folderId: null, space: team.id })).toMatchObject({ folderId: null, space: team.id, name: team.name, route: `/team-folders/${team.id}` });
    expect(requestTarget(state, { folderId: null, space: 't_gone' })).toBeNull();
    expect(requestTarget(state, { folderId: null })).toBeNull();
  });
  it('a folder destination shows its path; a deleted or trashed one is gone', () => {
    const folder = Object.values(state.items).find((i) => i.type === 'folder' && !i.trashed && i.space === 'my' && !i.parentId);
    const d = requestTarget(state, { folderId: folder.id, space: 'my' });
    expect(d.label).toBe(`My Folders / ${folder.name}`);
    expect(d.route).toBe(`/folders/${folder.id}`);
    expect(requestTarget(state, { folderId: 'nope' })).toBeNull();
    const trashed = { ...state, items: { ...state.items, [folder.id]: { ...folder, trashed: true } } };
    expect(requestTarget(trashed, { folderId: folder.id })).toBeNull();
  });
  it('the dialog offers every place the person can add files to, including the tops (never an empty list)', () => {
    const dlg = src('components/dialogs/FileRequestDialog.jsx');
    expect(dlg).not.toMatch(/filter\(\(f\) => f\.id\)/); // the old filter that dropped My Folders and team folders
    expect(dlg).toMatch(/<FolderSelect value=\{dest\} onChange=\{pickDest\}/);
    expect(dlg).toMatch(/folderId: destId \|\| null, space,/);
    // Someone with no folders at all still has the top of My Folders.
    const empty = mockState({ items: {}, teams: [] });
    expect(writableFolders(empty).map((o) => `${o.space}|${o.id || ''}`)).toEqual(['my|']);
    // A team folder the person edits is offered as a top-level destination too.
    const opts = writableFolders(state).filter((o) => o.root);
    expect(opts.some((o) => o.team)).toBe(true);
  });
});

describe('U4: list columns on narrow screens', () => {
  it('gives tracks for all columns and for the first 3 and 2, sharing the width (dates keep room for their text)', () => {
    const v = columnTracks(['sharedBy', 'sharedOn', 'permission', 'size']);
    expect(v['--cols-fr'].split(') ').length).toBe(4);
    expect(v['--cols-fr-3']).toBe('minmax(80px, 1.7fr) minmax(148px, 1.3fr) minmax(80px, 1.2fr)');
    expect(v['--cols-fr-2']).toBe('minmax(80px, 1.7fr) minmax(148px, 1.3fr)');
    expect(v['--cols']).toBe('minmax(90px, 170px) minmax(90px, 130px) minmax(90px, 120px) minmax(90px, 110px)');
  });
  it('the rules that hide columns switch to the matching tracks (no fixed widths leaving the row half empty)', () => {
    const css = src('styles/global.css');
    const at1100 = css.slice(css.indexOf('@media (max-width: 1100px)'), css.indexOf('@media (max-width: 960px)'));
    expect(at1100).toMatch(/\.file-list\.cols-4 \{ --cols-fr: var\(--cols-fr-3\) !important; \}/);
    expect(at1100).toMatch(/\.file-list\.cols-4 \.file-row > \.cell:nth-child\(6\) \{ display: none; \}/);
    expect(at1100).not.toMatch(/--cols: minmax/);
    const at960 = css.slice(css.indexOf('@media (max-width: 960px)'), css.indexOf('@media (max-width: 760px)'));
    expect(at960).not.toMatch(/nth-child\(5\)/); // three columns still fit at 768–960 (the sidebar is icons only)
    const at760 = css.slice(css.indexOf('@media (max-width: 760px)'), css.indexOf('@media (max-width: 720px)'));
    expect(at760).toMatch(/--cols-fr: var\(--cols-fr-2\) !important/);
    expect(at760).toMatch(/\.cell:nth-child\(5\) \{ display: none; \}/);
  });
  it('column titles end in "…" instead of running into the next column', () => {
    const css = src('styles/global.css');
    expect(css).toMatch(/\.th \{[^}]*min-width: 0; max-width: calc\(100% \+ 6px\); \}/);
    expect(css).toMatch(/\.th-label \{ min-width: 0; overflow: hidden; text-overflow: ellipsis; \}/);
    expect(src('components/files/FileList.jsx')).toMatch(/title=\{label\}>\s*<span className="th-label">\{label\}<\/span>/);
  });
});

describe('U5: Spanish and Filipino on everyday screens', () => {
  beforeAll(async () => { await setLanguage('es'); });
  afterAll(async () => { await setLanguage('en'); });

  it('sign-in activity: the action, the device and "Kept signed in" are translated', () => {
    expect(auditDetails(t, 'Edge on Windows · Kept signed in')).toBe(`Edge en Windows · ${es['Kept signed in']}`);
    expect(deviceLabel(t, 'Browser on Linux')).toBe('Navegador en Linux');
    expect(deviceLabel(t, 'Browser')).toBe('Navegador');
    expect(deviceLabel(t, 'Safari')).toBe('Safari');
    const view = src('views/SettingsView.jsx');
    expect(view).toMatch(/\{t\(a\.action\)\}\{a\.details \? ` · \$\{auditDetails\(t, a\.details\)\}` : ''\}/);
    expect(view).toMatch(/\{deviceLabel\(t, s\.device\)\}/);
    expect(src('views/AdminSecurity.jsx')).toMatch(/\{deviceLabel\(t, s\.device\)\}/);
  });
  it('audit log: "Wrong password" (also grouped) and the target "Account"', () => {
    expect(auditDetails(t, 'Wrong password')).toBe(es['Wrong password']);
    expect(auditDetails(t, 'Wrong password (3 attempts)')).toBe(`${es['Wrong password']} (3 intentos)`);
    expect(auditDetails(t, 'Wrong two-factor code (4 attempts on 2 accounts: a@x.ph, b@x.ph)')).toBe(`${es['Wrong two-factor code']} (4 intentos en 2 cuentas: a@x.ph, b@x.ph)`);
    expect(auditTarget(t, 'Account')).toBe('Cuenta');
    expect(auditTarget(t, 'Accounts.xlsx')).toBe('Accounts.xlsx'); // names stay as they are
  });
  it('Activity share entries: the roles in the reader’s language', () => {
    expect(auditDetails(t, 'Gina Guest (viewer), Bob Cruz (editor)')).toBe('Gina Guest (lector), Bob Cruz (editor)');
    expect(auditDetails(t, 'Notes (draft)')).toBe('Notes (draft)');
  });
  it('the Help panel shows its shortcut keys like the full sheet ("G luego M", "Espacio")', () => {
    const html = (k) => renderToStaticMarkup(createElement('span', null, createElement(KeyCombo, { k, t, mac: false })));
    expect(html('G then M')).toBe('<span><kbd>G</kbd><span class="muted small">luego</span><kbd>M</kbd></span>');
    expect(html('Space')).toBe('<span><kbd>Espacio</kbd></span>');
    expect(html('Ctrl + A')).toBe('<span><kbd>Ctrl</kbd><span class="muted small">+</span><kbd>A</kbd></span>');
    const help = src('components/dialogs/MiscDialogs.jsx');
    expect(help).toMatch(/<KeyCombo k=\{k\} t=\{t\} \/>/);
    expect(help).not.toMatch(/<kbd>\{keyLabel\(k\)\}<\/kbd>/);
  });
  it('template descriptions shown on hover are translated', () => {
    expect(src('views/EditorHomeView.jsx')).toMatch(/title=\{t\(tpl\.description\)\}/);
  });
  it('every new string has a Spanish and a Filipino entry', () => {
    const keys = ['{browser} on {os}', 'Browser', '{why} ({n} attempts)', '{why} ({n} attempts on {accounts} accounts: {emails})',
      'Importing a backup into the shared workspace on the server isn’t available here. Ask your administrator to restore the server’s data folder instead.',
      'Wrong password', 'Account', 'Space', 'then', 'Kept signed in'];
    for (const k of keys) {
      expect(es[k], `es: ${k}`).toBeTruthy();
      expect(fil[k], `fil: ${k}`).toBeTruthy();
    }
  });
});

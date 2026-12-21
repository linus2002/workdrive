// Batch C (audit 5, live UI): a file link you can't open shows a page with Request access (U6), deep links after
// signing out keep ?next= (U7), the approver picker answers ↓ and Enter (U8), a wrong file-request link isn't
// called "closed" (U9), clearer audit wording (U10), one item in Trash (U11), the phone Share row (U12), "Shared by
// link" in Shared by Me (U13), and no admin-only backup import for members and guests (U14).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { mockState } from './helpers.jsx';
import { unreachableFile, showsFileGate } from '../../src/store/selectors.js';
import { auditAction, auditDetails } from '../../src/utils/productivity.js';
import { setLanguage, t } from '../../src/i18n/core.js';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { COLUMNS } from '../../src/components/files/columns.jsx';
import { renderToStaticMarkup } from 'react-dom/server';

const src = (p) => readFileSync(join(__dirname, '../..', p), 'utf8');
const both = (k) => { expect(es[k], k).toBeTruthy(); expect(fil[k], k).toBeTruthy(); };
afterEach(async () => { await setLanguage('en'); });

describe('U6: a file link someone can’t open', () => {
  const state = mockState();
  const fileId = Object.values(state.items).find((i) => i.type === 'file').id;
  it('a file that isn’t in your state, or isn’t shared with you, counts as unreachable; your own file doesn’t', () => {
    expect(unreachableFile(state, 'nope')).toBe(true);
    expect(unreachableFile(state, fileId)).toBe(false);
    expect(unreachableFile(state, null)).toBe(false);
    const hidden = { ...state, items: { ...state.items, [fileId]: { ...state.items[fileId], ownerId: 'someone-else', sharedWith: [], space: 'my', parentId: null, link: null } } };
    expect(unreachableFile(hidden, fileId)).toBe(true);
  });
  it('only folder pages show the page (elsewhere the toast stays)', () => {
    expect(showsFileGate('/folders')).toBe(true);
    expect(showsFileGate('/folders/abc')).toBe(true);
    expect(showsFileGate('/team-folders/t1')).toBe(true);
    expect(showsFileGate('/shared-with-me')).toBe(false);
    expect(showsFileGate('/foldersx')).toBe(false);
  });
  it('the folder page shows "doesn’t exist or isn’t shared" with Request access; the preview doesn’t close it', () => {
    const view = src('src/views/FolderView.jsx');
    expect(view).toContain("if (unreachableFile(state, previewId))");
    expect(view).toContain("title={t('This file doesn’t exist or isn’t shared with you')}");
    expect(view).toContain('<RequestAccess key={previewId} id={previewId} kind="file" secondary />');
    const prev = src('src/components/preview/FilePreview.jsx');
    expect(prev).toContain('const gated = gone && unreachableFile(state, preview?.id) && showsFileGate(window.location.pathname);');
    expect(prev).toContain('if (gone && !gated && closePreview())');
    // The page behind isn't made inert for a preview that never opens.
    expect(src('src/components/layout/AppLayout.jsx')).toContain('const previewOpen = !!preview && !unreachableFile(state, preview.id);');
    ['This file doesn’t exist or isn’t shared with you', 'Go to {name}', 'This file doesn’t exist any more.'].forEach(both);
  });
});

describe('U7: a deep link opened after signing out keeps its destination', () => {
  let store;
  let navType;
  beforeEach(() => {
    store = new Map();
    navType = 'navigate';
    vi.resetModules();
    globalThis.sessionStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
    vi.stubGlobal('performance', { getEntriesByType: (k) => (k === 'navigation' ? [{ type: navType }] : []) });
  });
  afterEach(() => { delete globalThis.sessionStorage; vi.unstubAllGlobals(); delete globalThis.location; });

  it('a new address typed or opened in the same tab clears the flag', async () => {
    store.set('wd-user-signed-out', '1');
    globalThis.location = { pathname: '/admin/users' };
    const mod = await import('../../src/utils/safeNext.js');
    expect(mod.userJustSignedOut()).toBe(false);
    expect(store.has('wd-user-signed-out')).toBe(false);
    expect(mod.loginRedirect('/admin/users')).toBe('/login?next=%2Fadmin%2Fusers');
  });
  it('Back, Forward and reload keep it (the old page stays out of ?next=)', async () => {
    for (const type of ['reload', 'back_forward']) {
      store.set('wd-user-signed-out', '1');
      navType = type;
      globalThis.location = { pathname: '/folders/abc' };
      vi.resetModules();
      const mod = await import('../../src/utils/safeNext.js'); // eslint-disable-line no-await-in-loop
      expect(mod.loginRedirect('/folders/abc')).toBe('/login');
    }
  });
  it('loading the sign-in page itself keeps it', async () => {
    store.set('wd-user-signed-out', '1');
    globalThis.location = { pathname: '/login' };
    const mod = await import('../../src/utils/safeNext.js');
    expect(mod.userJustSignedOut()).toBe(true);
  });
});

describe('U8: the approver picker works from the keyboard', () => {
  const dlg = src('src/components/dialogs/ProductivityDialogs.jsx');
  const body = dlg.slice(dlg.indexOf('export function ApprovalDialog'), dlg.indexOf('/* Shortcuts') > 0 ? dlg.indexOf('/* Shortcuts') : undefined);
  it('is a combobox with a listbox of options', () => {
    expect(body).toContain('role="combobox" aria-autocomplete="list" aria-expanded={rows.length > 0} aria-controls={listId}');
    expect(body).toContain('role="listbox" id={listId}');
    expect(body).toContain('role="option" aria-selected={active === i}');
  });
  it('↓/↑ move, Enter picks the highlighted or first match, Backspace drops the last pick', () => {
    expect(body).toMatch(/e\.key === 'ArrowDown' \|\| e\.key === 'ArrowUp'/);
    expect(body).toContain("const row = active >= 0 && active < rows.length ? rows[active] : q.trim() ? rows[0] : null;");
    expect(body).toContain('if (row) { e.preventDefault(); pick(row.id); }');
    expect(body).toContain("if (e.key === 'Backspace' && !q && picked.length) setPicked(picked.slice(0, -1));");
  });
});

describe('U9: a wrong file-request link', () => {
  const views = src('src/views/PublicViews.jsx');
  it('says the link isn’t available and to check it, not that the request is closed', () => {
    const server = views.slice(views.indexOf('function ServerFileRequestView'));
    expect(server.slice(0, server.indexOf("info.status === 'expired') {"))).toContain("t('This request link isn’t available')");
    // The browser-only version can tell the two apart.
    expect(views).toMatch(/if \(st === 'missing'\) \{\s*return <PublicShell><Gate icon=\{Inbox\} title=\{t\('This request link isn’t available'\)\}/);
    expect(views).toMatch(/if \(st === 'closed'\) \{\s*return <PublicShell><Gate icon=\{Inbox\} title=\{t\('This request is closed'\)\}/);
    ['This request link isn’t available', 'Check that the link is complete and correct. If it is, the person who asked for files is no longer accepting uploads.'].forEach(both);
  });
});

describe('U10: audit wording', () => {
  it('a move to Trash is badged "Moved to Trash"', async () => {
    expect(auditAction(t, 'File deleted')).toBe('Moved to Trash');
    expect(auditAction(t, 'Signed in')).toBe('Signed in');
    await setLanguage('es');
    expect(auditAction(t, 'File deleted')).toBe('Movido a la papelera');
  });
  it('an approval request names who it was sent to (old "From" entries too)', async () => {
    expect(auditDetails(t, 'Sent to Maria Member (everyone must approve)')).toBe('Sent to Maria Member (everyone must approve)');
    expect(auditDetails(t, 'From Maria Member (any one approver)')).toBe('Sent to Maria Member (any one approver)');
    await setLanguage('es');
    expect(auditDetails(t, 'From Maria Member (everyone must approve)')).toBe(`Enviada a Maria Member (${es['everyone must approve']})`);
    expect(src('src/store/DriveStore.jsx')).toContain("`Sent to ${names} (${mode === 'all'");
  });
  it('"Copy sign-in details" is logged as such, and the copied text doesn’t say "invited"', () => {
    const admin = src('src/views/AdminView.jsx');
    expect(admin).toContain("api.logEvent(details ? 'Sign-in details copied' : 'Invitation copied', u.email);");
    expect(admin).toContain("t('Hi {name},\\n\\nHere are your sign-in details for {org} WorkDrive.");
    expect(admin).toContain('{auditAction(t, a.action)}');
    ['Moved to Trash', 'Sent to {names} ({rule})', 'Sign-in details copied', 'Sign-in details for {email} copied. Paste them into an email or chat to send them.',
      'Hi {name},\n\nHere are your sign-in details for {org} WorkDrive.\nSign in at {url} with {email}.\n\nIf you have any trouble, reply to this message.'].forEach(both);
  });
});

describe('U11: one item in Trash', () => {
  const EMPTY = '{n, plural, one {The item in Trash will be permanently deleted. This action cannot be undone.} other {All # items in Trash will be permanently deleted. This action cannot be undone.}}';
  const RESTORE = '{n, plural, one {The item in Trash will go back to its original folder. If that folder no longer exists, it goes to the top level.} other {All # items in Trash will go back to their original folders. Items whose folder no longer exists go to the top level.}}';
  it('says "The item", not "All 1 item"', async () => {
    expect(t(EMPTY, { n: 1 })).toBe('The item in Trash will be permanently deleted. This action cannot be undone.');
    expect(t(EMPTY, { n: 3 })).toMatch(/^All 3 items/);
    expect(t(RESTORE, { n: 1 })).toMatch(/^The item in Trash will go back to its original folder/);
    expect(src('src/views/ListViews.jsx')).toContain(`t('${EMPTY}'`);
    expect(src('src/views/ListViews.jsx')).toContain(`t('${RESTORE}'`);
    await setLanguage('es');
    expect(t(EMPTY, { n: 1 })).toMatch(/^El elemento/);
    [EMPTY, RESTORE].forEach(both);
  });
});

describe('U12: the phone Share sheet', () => {
  it('the role menu keeps its width and the share date wraps under the address', () => {
    const css = src('src/styles/sharing.css');
    expect(css).toContain('.access-row > .select { flex: none; }');
    expect(css).toMatch(/\.access-sub \{ display: flex; flex-wrap: wrap;/);
    expect(css).toContain('.access-sub-date { white-space: nowrap; }');
    expect(src('src/components/dialogs/ShareDialog.jsx')).toContain('<div className="muted small access-sub"><span className="truncate">{u.email}</span>{s.sharedAt && <span className="access-sub-date">');
  });
});

describe('U13: Shared by Me says "Shared by link"', () => {
  const base = mockState();
  const file = Object.values(base.items).find((i) => i.type === 'file');
  const cell = (item) => renderToStaticMarkup(createElement('div', null, COLUMNS.sharedWith.render(item, base)));
  it('link only → "Shared by link"; people and a link → "2 people + link"', () => {
    expect(cell({ ...file, sharedWith: [], link: { enabled: true } })).toContain('Shared by link');
    const two = base.users.slice(1, 3).map((u) => ({ userId: u.id, role: 'viewer' }));
    expect(cell({ ...file, sharedWith: two, link: { enabled: true } })).toContain('2 people + link');
    expect(cell({ ...file, sharedWith: two, link: null })).toContain('2 people');
    expect(cell({ ...file, sharedWith: two, link: null })).not.toContain('link');
    both('{n, plural, one {# person + link} other {# people + link}}');
  });
});

describe('U14: backup import is hidden from members and guests on a server', () => {
  it('only an admin (or the browser-only app) sees the Import row', () => {
    const panel = src('src/backup/BackupPanel.jsx');
    expect(panel).toContain("const showImport = importable.ok || state.users.find((u) => u.id === state.meId)?.role === 'Admin';");
    expect(panel).toContain("{showImport && <SettingRow title={t('Import workspace')}");
  });
});

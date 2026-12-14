// Batch C, app UI: upload-conflict default (U6), keyboard context menu (U7), guests' Team Folders (U8), PDFs in dark
// mode (U9), sign-out return path (U10), a bad preview link (U11), extension-blind name search (U12), list/grid per
// list (U16), the retried-save warning and audit-log wrapping.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { mockState, render } from './helpers.jsx';
import { UIProvider, useUI } from '../../src/store/UIContext.jsx';
import { searchItems } from '../../src/components/layout/SearchBar';
import { loginRedirect, markUserSignOut, clearUserSignOut, userJustSignedOut } from '../../src/utils/safeNext.js';
import { showProblem } from '../../src/utils/saveNotice.js';
import { softBreaks } from '../../src/utils/softBreaks.js';
import { rememberedView } from '../../src/utils/listView.js';
import { pdfNeedsCanvas } from '../../src/components/preview/Viewers.jsx';

let drive = null;
vi.mock('../../src/store/DriveStore', async (importOriginal) => ({ ...(await importOriginal()), useDrive: () => drive }));
vi.mock('../../src/components/common/index.jsx', async (importOriginal) => ({
  ...(await importOriginal()),
  Modal: ({ title, children, footer }) => <div className="modal"><h2>{title}</h2>{children}<footer>{footer}</footer></div>,
}));

const { defaultConflictChoices, UploadConflictDialog } = await import('../../src/components/dialogs/UploadDialog.jsx');
const { keyboardMenuTarget, viewStorageKey, sortStorageKey } = await import('../../src/components/files/FileBrowser.jsx');
const { default: TeamFoldersView } = await import('../../src/views/TeamFoldersView.jsx');

const realWindow = globalThis.window;
const realDocument = globalThis.document;
const realStorage = globalThis.localStorage;
afterEach(() => { globalThis.window = realWindow; globalThis.document = realDocument; globalThis.localStorage = realStorage; clearUserSignOut(); });

describe('U6: the upload-conflict dialog starts on Replace (the old file stays in version history)', () => {
  const conflicts = [
    { index: 0, name: 'a.txt', path: 'a.txt', existingId: 'x1', canReplace: true, reason: null },
    { index: 1, name: 'b.txt', path: 'b.txt', existingId: 'x2', canReplace: false, reason: 'Locked by another user' },
  ];
  it('Replace where replacing is allowed, Keep both where it is not (locked, a folder of that name)', () => {
    expect(defaultConflictChoices(conflicts)).toEqual({ 0: 'replace', 1: 'keep' });
  });
  it('the dialog shows Replace selected for a replaceable file', () => {
    drive = { state: mockState(), api: {} };
    const files = [{ name: 'a.txt', size: 1 }, { name: 'b.txt', size: 2 }];
    const html = render(<UploadConflictDialog files={files} parentId={null} space="my" conflicts={conflicts} onClose={() => {}} />);
    const rows = html.split('<ul class="conflict-list">')[1].split('</ul>')[0].split('<li');
    expect(rows[1]).toMatch(/aria-checked="true" class="active"[^>]*>Replace</);
    expect(rows[2]).toMatch(/aria-checked="true" class="active"[^>]*>Keep both</);
  });
});

describe('U7: Shift+F10 / the context-menu key act on the row that has keyboard focus', () => {
  const processed = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  const root = { contains: (el) => el.inRoot };
  const focusedIn = (id) => ({ closest: () => (id ? { getAttribute: () => id, inRoot: true } : null) });
  it('focus on a row’s ⋮ button: that row, not the one the arrows last moved to', () => {
    expect(keyboardMenuTarget(focusedIn('c'), root, processed, 'a', [processed[1]])).toBe(processed[2]);
  });
  it('focus on the list itself: the arrow-key row, then the selection', () => {
    expect(keyboardMenuTarget(focusedIn(null), root, processed, 'b', [])).toBe(processed[1]);
    expect(keyboardMenuTarget(focusedIn(null), root, processed, null, [processed[0]])).toBe(processed[0]);
    expect(keyboardMenuTarget(focusedIn(null), root, processed, null, [])).toBeNull();
  });
});

describe('U8: a guest’s Team Folders page says none are shared with them (not that none exist)', () => {
  it('guest with no team folders: accurate message and no "All in organization" switch', () => {
    const base = mockState();
    const users = base.users.map((u) => (u.id === base.meId ? { ...u, role: 'Guest' } : u));
    drive = { state: { ...base, users, teams: [], settings: { defaultView: 'list' } }, api: {} };
    const html = render(<TeamFoldersView />);
    expect(html).toContain('No team folders shared with you');
    expect(html).not.toContain('doesn’t have any team folders yet');
    expect(html).not.toContain('All in organization');
  });
  it('a member still sees the organization-wide wording', () => {
    const base = mockState();
    drive = { state: { ...base, teams: [], settings: { defaultView: 'list' } }, api: {} };
    const html = render(<TeamFoldersView />);
    expect(html).not.toContain('No team folders shared with you');
    expect(html).toContain('All in organization');
  });
});

describe('U9: in dark mode PDFs are drawn by the app (dark backdrop), not by the browser’s light viewer', () => {
  const env = (theme) => {
    globalThis.window = { innerWidth: 1366, matchMedia: () => ({ matches: false }) };
    globalThis.document = { documentElement: { dataset: { theme } } };
  };
  it('dark theme on a desktop: our own page renderer', () => { env('dark'); expect(pdfNeedsCanvas()).toBe(true); });
  it('light theme on a desktop: the browser viewer as before', () => { env('light'); expect(pdfNeedsCanvas()).toBe(false); });
});

describe('U10: signing out on purpose drops the return path; an ended session keeps it', () => {
  it('a deliberate sign-out sends to a plain sign-in page', () => {
    markUserSignOut();
    expect(userJustSignedOut()).toBe(true);
    expect(loginRedirect('/folders/xyz')).toBe('/login');
  });
  it('a session that ended by itself (or a link opened while signed out) keeps ?next=', () => {
    expect(loginRedirect('/folders/xyz?preview=f1')).toBe('/login?next=%2Ffolders%2Fxyz%3Fpreview%3Df1');
    expect(loginRedirect('/')).toBe('/login');
  });
  it('once the sign-in page has shown, the flag is gone', () => {
    markUserSignOut();
    clearUserSignOut();
    expect(loginRedirect('/folders/xyz')).toBe('/login?next=%2Ffolders%2Fxyz');
  });
});

describe('U11: a bad preview link is announced once', () => {
  it('closePreview reports true only for the call that closes it (a second run of the effect stays quiet)', () => {
    let ui = null;
    const Probe = () => { ui = useUI(); return null; };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {}); // navigate() outside an effect, in a server render
    renderToStaticMarkup(<MemoryRouter initialEntries={['/folders?preview=nope']}><UIProvider><Probe /></UIProvider></MemoryRouter>);
    expect(ui.closePreview()).toBe(true);
    expect(ui.closePreview()).toBe(false);
    warn.mockRestore();
  });
});

describe('U12: name search ignores file extensions unless the query has a dot', () => {
  const f = (id, name, o = {}) => ({ id, name, type: 'file', ext: name.split('.').pop(), space: 'my', ownerId: 'me', parentId: null, trashed: false, sharedWith: [], modifiedAt: 0, ...o });
  const state = (items) => ({ meId: 'me', users: [{ id: 'me', name: 'Ana Cruz' }], teams: [], org: { labels: [], dataTemplates: [], policies: {} }, settings: {}, items: Object.fromEntries(items.map((i) => [i.id, i])) });
  const s = state([f('d', 'Notes.docx'), f('x', 'Budget.xlsx'), f('t', 'Todo.txt'), f('b', 'Box plan.pdf'), f('r', 'report.pdf')]);
  const ids = (q) => searchItems(s, q).map((i) => i.id).sort();
  it('"x" finds names with an x, not every .docx, .xlsx and .txt', () => {
    expect(ids('x')).toEqual(['b']);
  });
  it('a dot in the query searches whole names; the bare extension still finds its files', () => {
    expect(ids('.xlsx')).toEqual(['x']);
    expect(ids('report.pdf')).toEqual(['r']);
    expect(ids('docx')).toEqual(['d']);
  });
});

describe('U16: list/grid is remembered per kind of list, like the sort', () => {
  it('each list has its own key, alongside its sort key', () => {
    expect(viewStorageKey({ sortScope: 'recent-all' })).toBe('wd-view:recent-all');
    expect(viewStorageKey({ inFolder: true })).toBe('wd-view:browse');
    expect(viewStorageKey({ sortScope: 'favorites' })).not.toBe(viewStorageKey({ sortScope: 'trash' }));
    expect(sortStorageKey({ sortScope: 'favorites' })).toBe('wd-sort:favorites');
  });
  it('a list never switched has no remembered view (Settings → Default view applies)', () => {
    const store = { 'wd-view:recent-all': 'grid', 'wd-view:bad': 'tiles' };
    globalThis.localStorage = { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
    expect(rememberedView('wd-view:recent-all')).toBe('grid');
    expect(rememberedView('wd-view:browse')).toBeNull();
    expect(rememberedView('wd-view:bad')).toBeNull();
  });
});

describe('A retried save that succeeds takes its warning down at once', () => {
  it('the problem toast is dismissed when the problem clears, and replaced when it changes', () => {
    const shown = []; const gone = [];
    const ui = { toast: (m) => { shown.push(m); return `t${shown.length}`; }, dismissToast: (id) => gone.push(id) };
    let id = showProblem(ui, null, 'The server had a problem saving your changes.');
    expect(id).toBe('t1');
    id = showProblem(ui, id, null); // the retry went through
    expect(gone).toEqual(['t1']);
    expect(id).toBeNull();
    id = showProblem(ui, showProblem(ui, null, 'A'), 'B');
    expect(gone).toEqual(['t1', 't2']);
    expect(shown).toEqual(['The server had a problem saving your changes.', 'A', 'B']);
  });
});

describe('Audit log: long email addresses wrap after the @', () => {
  const html = (s) => renderToStaticMarkup(<div>{softBreaks(s)}</div>);
  it('an email gets a break chance after "@" only', () => {
    expect(html('maria@example.com')).toBe('<div>maria@<wbr/>example.com</div>');
  });
  it('ordinary text and file names are left to wrap at their spaces', () => {
    expect(softBreaks('Company Overview.pptx')).toBe('Company Overview.pptx');
    expect(html('Role: Member')).toBe('<div>Role: Member</div>');
  });
  it('a very long path may break after its slashes', () => {
    expect(html('Shared/Projects/Quarterly/Reports/Final')).toContain('Shared/<wbr/>Projects/<wbr/>');
  });
});

// Batch C, Drive app / Admin Console / settings (D13–D27): low-severity fixes found by the audit.
import { describe, it, expect, vi, afterAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

let serverMode = false;
vi.mock('../../src/data/storage/mode.js', async (orig) => ({ ...(await orig()), isServerMode: () => serverMode }));
let drive = null;
vi.mock('../../src/store/DriveStore', async (importOriginal) => ({ ...(await importOriginal()), useDrive: () => drive }));

const { startingSort, highlightPlan } = await import('../../src/components/files/FileBrowser.jsx');
const { dateToCommit, nextTabId, Tabs, tabIds } = await import('../../src/components/common/index.jsx');
const { settleToast, announceWhenSaved } = await import('../../src/utils/saveNotice.js');
const { cancelAllPlan, cancelAllMessage } = await import('../../src/store/UploadContext.jsx');
const { roleChangeConfirm } = await import('../../src/views/AdminView.jsx');
const { effectiveRestoreTarget, idleTimeoutLabel } = await import('../../src/views/AdminSecurity.jsx');
const { FILE_TYPES, typeName } = await import('../../src/utils/fileTypes.js');
const { publicLinkAction, publicLinkExplanation } = await import('../../src/dlp/DataProtectionTab.jsx');
const { failureList } = await import('../../src/views/publicUpload.js');
const { compareTasks } = await import('../../src/utils/productivity.js');
const { warningText } = await import('../../src/views/MonitoringTab.jsx');
const { versionNoteText } = await import('../../src/components/files/Collaboration.jsx');
const { WARNING_TEXT, warning } = await import('../../server/lib/opsRoutes.js');
const { setLanguage } = await import('../../src/i18n/core.js');
const { render, mockState } = await import('./helpers.jsx');
const { default: BackupPanel } = await import('../../src/backup/BackupPanel.jsx');

const SRC = join(__dirname, '../../src');
const source = (p) => readFileSync(join(SRC, p), 'utf8');
// A stand-in translator: English with {vars} filled in (enough to check which sentence was chosen).
const tEn = (k, v = {}) => k.replace(/\{(\w+)\}/g, (m, n) => (v[n] ?? m));
const storage = (map) => ({ getItem: (k) => (k in map ? map[k] : null) });

describe('D13: a sort picked on one search doesn\'t carry over to the next', () => {
  const remembered = storage({ 'wd-sort:search': JSON.stringify({ key: 'name', dir: 'asc' }) });
  it('a search with a term always starts by Relevance', () => {
    expect(startingSort({ defaultSort: { key: 'relevance', dir: 'desc' }, sortKey: 'wd-sort:search', columns: ['modified'], storage: remembered })).toEqual({ key: 'relevance', dir: 'desc' });
  });
  it('search results (rememberSort off) ignore a sort saved earlier, even without a term', () => {
    expect(startingSort({ defaultSort: { key: 'modified', dir: 'desc' }, sortKey: 'wd-sort:search', columns: ['modified'], remember: false, storage: remembered })).toEqual({ key: 'modified', dir: 'desc' });
  });
  it('other lists still start from the sort chosen last', () => {
    expect(startingSort({ defaultSort: { key: 'modified', dir: 'desc' }, sortKey: 'wd-sort:search', columns: ['modified'], storage: remembered })).toEqual({ key: 'name', dir: 'asc' });
  });
  it('the Search page turns remembering off', () => {
    expect(source('views/SearchView.jsx')).toMatch(/rememberSort=\{false\}/);
  });
});

describe('D14: "Show in folder" when a filter hides the file', () => {
  const a = { id: 'a' }; const b = { id: 'b' };
  it('shows it when it is in the list as shown', () => {
    expect(highlightPlan('a', [a, b], [a, b], { type: 'pdf' })).toBe('show');
  });
  it('clears the filters when a filter hides it', () => {
    expect(highlightPlan('b', [a], [a, b], { type: 'pdf', modified: 'any', owner: 'any' })).toBe('clear-filters');
    expect(highlightPlan('b', [a], [a, b], { type: 'all', modified: '7d', owner: 'any' })).toBe('clear-filters');
  });
  it('reports it missing when it isn\'t in this list at all (or no filter is on)', () => {
    expect(highlightPlan('z', [a], [a, b], { type: 'pdf' })).toBe('missing');
    expect(highlightPlan('b', [a], [a, b], { type: 'all', modified: 'any', owner: 'any' })).toBe('missing');
  });
});

describe('D15: date fields only save a finished date', () => {
  const day = (y, m, d) => new Date(y, m - 1, d, 12).getTime();
  const now = day(2026, 12, 14);
  it('a year still being typed (0002, 0202) is never saved', () => {
    expect(dateToCommit('0002-12-20', null, now)).toBeNull();
    expect(dateToCommit('0202-12-20', null, now)).toBeNull();
  });
  it('a past date or the same date isn\'t saved', () => {
    expect(dateToCommit('2026-12-01', null, now)).toBeNull();
    const ts = dateToCommit('2027-01-15', null, now);
    expect(ts).toBeGreaterThan(now);
    expect(dateToCommit('2027-01-15', ts, now)).toBeNull();
  });
  it('the field commits on blur, Enter or after a pause, not on every keystroke', () => {
    const code = source('components/common/index.jsx');
    const field = code.slice(code.indexOf('export function CommitDateInput'), code.indexOf('/** Tabs pattern'));
    expect(field).toMatch(/onBlur=\{\(e\) => \{\s*commit\(\);/);
    expect(field).toMatch(/e\.key === 'Enter'/);
    expect(field).toMatch(/setTimeout\(commit, 1500\)/);
    expect(field).not.toMatch(/onChange=\{\(e\) => \{[^}]*onCommit\(/);
  });
});

describe('D16: the result still shows when the progress message was closed', () => {
  const fakeUi = (live) => {
    const calls = [];
    return { calls, toast: (m, o) => { calls.push(['toast', m, o?.type]); return 'new'; }, updateToast: (id, m, o) => { calls.push(['update', id, m, o?.type]); return live; } };
  };
  it('updates the progress toast while it is on screen', () => {
    const ui = fakeUi(true);
    expect(settleToast(ui, 'p1', 'Restored version 2', { type: 'success' })).toBe('p1');
    expect(ui.calls).toEqual([['update', 'p1', 'Restored version 2', 'success']]);
  });
  it('shows a new toast when "Restoring…" was dismissed', () => {
    const ui = fakeUi(false);
    expect(settleToast(ui, 'p1', 'Restored version 2', { type: 'success' })).toBe('new');
    expect(ui.calls.at(-1)).toEqual(['toast', 'Restored version 2', 'success']);
  });
  it('shows a toast when there was no progress toast', () => {
    const ui = fakeUi(true);
    settleToast(ui, null, 'Done', { type: 'success' });
    expect(ui.calls).toEqual([['toast', 'Done', 'success']]);
  });
  it('a slow save whose "Saving…" was closed still says it was created', async () => {
    vi.useFakeTimers();
    const ui = fakeUi(false);
    let resolve;
    const p = announceWhenSaved(ui, new Promise((r) => { resolve = r; }), { saving: 'Saving…', done: 'Folder created' });
    vi.advanceTimersByTime(1000);
    resolve(true);
    await p;
    vi.useRealTimers();
    expect(ui.calls.at(-1)).toEqual(['toast', 'Folder created', 'success']);
  });
  it('the version history uses it', () => {
    expect(source('components/files/Collaboration.jsx')).toMatch(/settleToast\(ui, progress, msg/);
  });
});

describe('D17: "Get a QR code" keeps the "File request created" screen', () => {
  it('opens the QR dialog on top instead of replacing it', () => {
    const code = source('components/dialogs/FileRequestDialog.jsx');
    expect(code).toMatch(/ui\.pushDialog\('linkTools', \{ requestId: created \}\)/);
    expect(code).not.toMatch(/ui\.openDialog\('linkTools'/);
  });
});

describe('D18: "Cancel all" uploads', () => {
  it('cancels files still waiting or sending, including ones whose bytes arrived but that aren\'t added yet', () => {
    const plan = cancelAllPlan({ q: 'queued', u: 'uploading', d: 'done', e: 'error', c: 'cancelled' }, {});
    expect(plan.ids.sort()).toEqual(['q', 'u']);
  });
  it('counts the finished files of the same upload as kept (they are saved), not files of other uploads', () => {
    const plan = cancelAllPlan({ u1: 'uploading', d1: 'done', d2: 'done', old: 'done' }, { u1: 'b1', d1: 'b1', d2: 'b1', old: 'b0' });
    expect(plan).toEqual({ ids: ['u1'], kept: 2 });
  });
  it('says truthfully what happened', () => {
    expect(cancelAllMessage(3, 0)).toBe('Cancelled 3 uploads.');
    expect(cancelAllMessage(1, 2)).toBe('Cancelled 1 upload. 2 files had already finished uploading and were kept.');
    expect(cancelAllMessage(2, 1)).toBe('Cancelled 2 uploads. 1 file had already finished uploading and was kept.');
  });
});

describe('D19: Settings → Backup on a server', () => {
  drive = { state: mockState(), api: { get: () => mockState() } };
  it('has no browser-storage section or warnings', () => {
    serverMode = true;
    const html = render(<BackupPanel />);
    expect(html).toContain('Backup &amp; restore');
    expect(html).not.toContain('Browser storage');
    expect(html).not.toMatch(/browser may clear/);
  });
  it('the browser-only version still shows it', () => {
    serverMode = false;
    expect(render(<BackupPanel />)).toContain('Browser storage');
  });
});

describe('D20: making someone Admin always asks first', () => {
  it('granting Admin (Edit user, the role menu or a new user) asks the same question', () => {
    expect(roleChangeConfirm(tEn, 'Ana', 'Member', 'Admin', 2)).toMatchObject({ title: 'Make Ana an admin?', confirmLabel: 'Make admin' });
    expect(roleChangeConfirm(tEn, 'Ana', null, 'Admin', 2)).toMatchObject({ title: 'Make Ana an admin?' });
  });
  it('removing Admin asks too, and names the last admin', () => {
    const c = roleChangeConfirm(tEn, 'Ana', 'Admin', 'Member', 1);
    expect(c.danger).toBe(true);
    expect(c.message).toMatch(/This is the last active admin\./);
  });
  it('other changes need no confirmation', () => {
    expect(roleChangeConfirm(tEn, 'Ana', 'Member', 'Guest', 2)).toBeNull();
    expect(roleChangeConfirm(tEn, 'Ana', 'Admin', 'Admin', 2)).toBeNull();
  });
  it('Edit user goes through it before saving', () => {
    const code = source('views/AdminView.jsx');
    const dialog = code.slice(code.indexOf('function UserDialog'), code.indexOf('function UsersTab'));
    expect(dialog).toMatch(/roleChangeConfirm\(t, /);
    expect(dialog).toMatch(/openDialog\('confirm', \{ \.\.\.ask, onConfirm: save \}/);
  });
});

describe('D21: "Restore a folder to a date" with folders added later', () => {
  it('becomes usable once a folder exists', () => {
    expect(effectiveRestoreTarget('', [], [])).toBe('');
    expect(effectiveRestoreTarget('', [], [{ id: 'f1' }])).toBe('folder:f1');
  });
  it('keeps the one picked while it exists, and drops a deleted one', () => {
    expect(effectiveRestoreTarget('folder:f2', [{ id: 't1' }], [{ id: 'f1' }, { id: 'f2' }])).toBe('folder:f2');
    expect(effectiveRestoreTarget('folder:gone', [{ id: 't1' }], [{ id: 'f1' }])).toBe('space:t1');
  });
});

describe('D22: file type names are translated', () => {
  const generic = [...new Set(Object.values(FILE_TYPES).map((x) => x.name))]
    .filter((n) => !/^(JavaScript|TypeScript|Python|Java|C|C\+\+|C#|Go|Rust|Kotlin|Swift|PHP|Ruby|SQL|YAML|Markdown)$/.test(n));
  for (const [name, cat] of [['es', es], ['fil', fil]]) {
    it(`every generic type name has a ${name} translation`, () => {
      expect(generic.filter((n) => !(n in cat))).toEqual([]);
    });
  }
  it('typeName follows the language', async () => {
    await setLanguage('es');
    expect(typeName('docx')).toBe('Documento de Word');
    expect(typeName('xlsx')).toBe('Hoja de cálculo');
    expect(typeName('py')).toBe('Python');
    await setLanguage('en');
    expect(typeName('docx')).toBe('Word Document');
  });
  it('lists and the details panel show the translated name', () => {
    expect(source('components/files/columns.jsx')).toMatch(/typeName\(i\.ext\)/);
    expect(source('components/files/FileDetailsPanel.jsx')).toMatch(/typeName\(item\.ext\)/);
  });
});

describe('D23: Data protection, a public link nobody here can change', () => {
  it('offers Limit when the admin can, Open folder when the link is on a folder they can open', () => {
    expect(publicLinkAction({ canLimit: true })).toBe('limit');
    expect(publicLinkAction({ canLimit: false, parentIds: ['p'], hasFolder: () => true })).toBe('open-folder');
  });
  it('otherwise explains why there is nothing to press', () => {
    expect(publicLinkAction({ canLimit: false, parentIds: [] })).toBe('explain');
    expect(publicLinkAction({ canLimit: false, parentIds: ['p'], hasFolder: () => false })).toBe('explain');
    expect(publicLinkExplanation(tEn, { ownerName: 'Ana' })).toMatch(/Ask Ana, the owner, to limit it\./);
    expect(publicLinkExplanation(tEn, {})).toMatch(/Ask its owner to limit it\./);
    expect(publicLinkExplanation(tEn, { folderName: 'Clients' })).toMatch(/on the folder “Clients”/);
  });
});

describe('D24: file request errors with two files of the same name', () => {
  it('each file keeps its own result and reason', () => {
    const one = { name: 'report.pdf', size: 10 };
    const two = { name: 'report.pdf', size: 20 };
    const other = { name: 'report.pdf', size: 30 };
    const r = failureList([[one, 'Too big'], [two, 'Storage full']]);
    expect(r.files).toEqual([one, two]);
    expect(r.reasonOf(one)).toBe('Too big');
    expect(r.reasonOf(two)).toBe('Storage full');
    expect(r.failed(other)).toBe(false); // sent fine, though it has the same name
    expect(r.distinctReasons).toEqual(['Too big', 'Storage full']);
  });
});

describe('D25: tasks sort the same way every time', () => {
  const tasks = [
    { id: '1', title: 'B', due: null, priority: 'normal', createdAt: 3 },
    { id: '2', title: 'A', due: null, priority: 'normal', createdAt: 3 },
    { id: '3', title: 'C', due: 500, priority: 'normal', createdAt: 1 },
    { id: '4', title: 'D', due: null, priority: 'high', createdAt: 9 },
    { id: '5', title: 'E', due: 500, priority: 'high', createdAt: 2 },
    { id: '6', title: 'F', due: null, priority: 'normal', createdAt: 1 },
  ];
  it('due first (soonest first), no due date last; then priority, age and title', () => {
    expect([...tasks].sort(compareTasks).map((x) => x.id)).toEqual(['5', '3', '4', '6', '2', '1']);
  });
  it('gives the same order whatever order they come in', () => {
    const want = [...tasks].sort(compareTasks).map((x) => x.id);
    expect([...tasks].reverse().sort(compareTasks).map((x) => x.id)).toEqual(want);
    expect([tasks[3], tasks[0], tasks[5], tasks[1], tasks[4], tasks[2]].sort(compareTasks).map((x) => x.id)).toEqual(want);
  });
});

describe('D26: strings that weren\'t translated', () => {
  it('the idle timeout reads in words', () => {
    expect(idleTimeoutLabel(tEn, 0)).toBe('Off');
    expect(idleTimeoutLabel(tEn, 30)).toBe('30 minutes');
    expect(idleTimeoutLabel((k, v) => (k.includes('plural') ? `${v.n} hours` : tEn(k, v)), 240)).toBe('4 hours');
    expect(source('views/AdminSecurity.jsx')).not.toMatch(/sessionTimeout \/ 60\} h`/);
  });
  it('the OCR switch has a full, translated label', () => {
    expect(source('views/AdminSecurity.jsx')).not.toMatch(/label="OCR"/);
  });
  it('Monitoring warnings are translated from the pattern the server sends', () => {
    const w = warning('disk-data', WARNING_TEXT.diskData, { mb: 512 });
    expect(w.text).toBe('Low disk space: 512 MB free for the data folder.');
    expect(warningText(tEn, w)).toBe('Low disk space: 512 MB free for the data folder.');
    expect(warningText(() => 'translated', w)).toBe('translated');
    expect(warningText(() => 'translated', { key: 'x', text: 'Old server text' })).toBe('Old server text');
    for (const msg of Object.values(WARNING_TEXT)) { expect(es[msg]).toBeTruthy(); expect(fil[msg]).toBeTruthy(); }
  });
  it('disk space is one translatable sentence, not glued pieces', () => {
    expect(source('views/MonitoringTab.jsx')).toMatch(/t\('\{free\} free of \{total\}'/);
  });
  it('notes WorkDrive writes into version history (restores, uploads, edits) are translated; typed notes are not', () => {
    const spy = (k, v) => `[${tEn(k, v)}]`;
    expect(versionNoteText('Restored from version 3', spy)).toBe('[Restored from version 3]');
    expect(versionNoteText('Uploaded report.pdf', spy)).toBe('[Uploaded report.pdf]');
    expect(versionNoteText('Replaced by upload', spy)).toBe('[Replaced by upload]');
    expect(versionNoteText('Edited', spy)).toBe('[Edited]');
    expect(versionNoteText('Fixed the totals', spy)).toBe('Fixed the totals');
    for (const k of ['Restored from version {n}', 'Uploaded {name}', 'Replaced by upload', 'Edited']) { expect(es[k]).toBeTruthy(); expect(fil[k]).toBeTruthy(); }
  });
});

describe('D27: tabs and tables for keyboard and screen-reader users', () => {
  it('arrow keys move between tabs and wrap; Home and End go to the ends', () => {
    const ids = ['a', 'b', 'c'];
    expect(nextTabId(ids, 'a', 'ArrowRight')).toBe('b');
    expect(nextTabId(ids, 'c', 'ArrowRight')).toBe('a');
    expect(nextTabId(ids, 'a', 'ArrowLeft')).toBe('c');
    expect(nextTabId(ids, 'b', 'Home')).toBe('a');
    expect(nextTabId(ids, 'b', 'End')).toBe('c');
    expect(nextTabId(ids, 'b', 'Enter')).toBeNull();
  });
  it('the shared tabs are a labelled tablist with one tab in the Tab order, linked to their panel', () => {
    const html = renderToStaticMarkup(<Tabs idPrefix="tasks" label="Task lists" value="b" onChange={() => {}} tabs={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B', count: 3 }]} />);
    expect(html).toContain('role="tablist" aria-label="Task lists"');
    expect(html).toMatch(/id="tasks-tab-a"[^>]*aria-selected="false"[^>]*aria-controls="tasks-panel"[^>]*tabindex="-1"/);
    expect(html).toMatch(/id="tasks-tab-b"[^>]*aria-selected="true"[^>]*aria-controls="tasks-panel"[^>]*tabindex="0"/);
    expect(tabIds('tasks', 'b')).toMatchObject({ tab: 'tasks-tab-b', panel: 'tasks-panel' });
  });
  it('when the selected tab isn\'t shown, the first tab is still reachable', () => {
    const html = renderToStaticMarkup(<Tabs label="x" value="gone" onChange={() => {}} hasPanel={false} tabs={[{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }]} />);
    expect(html).toMatch(/data-tab="a"[^>]*tabindex="0"/);
    expect(html).not.toContain('aria-controls');
  });
  it('page and dialog tabs use it', () => {
    for (const f of ['views/WorkViews.jsx', 'components/files/FileDetailsPanel.jsx', 'sharing/LinkToolsDialog.jsx', 'views/TemplatesView.jsx', 'signatures/SignaturesView.jsx', 'signatures/SignUI.jsx']) {
      expect(source(f), f).toMatch(/<Tabs /);
    }
  });
  it('no table area is labelled just "Table"', () => {
    expect(source('views/AdminView.jsx')).not.toMatch(/aria-label=\{t\('Table'\)\}/);
    expect(source('views/AdminView.jsx')).toMatch(/role="region" aria-label=\{t\('Audit logs'\)\}/);
  });
});

afterAll(() => { serverMode = false; });

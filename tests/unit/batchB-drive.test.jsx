// Batch B, Drive: renaming a shared file (D2), Ctrl/Shift-click on a name (D3), selecting on phones (D4), picking
// a huge folder to upload (D5) and the Approvals badge.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { uniqueName } from '../../src/store/selectors.js';
import { productivityCounts, approvalsWaitingOnMe } from '../../src/utils/productivity.js';
import { mockState, render } from './helpers.jsx';

let drive = null;
vi.mock('../../src/store/DriveStore', async (importOriginal) => ({ ...(await importOriginal()), useDrive: () => drive }));
vi.mock('../../src/components/common/index.jsx', async (importOriginal) => ({
  ...(await importOriginal()),
  Modal: ({ title, children, footer }) => <div className="modal"><h2>{title}</h2>{children}<footer>{footer}</footer></div>,
}));

const { renameCheck } = await import('../../src/components/dialogs/FileDialogs.jsx');
const { openOnNameClick } = await import('../../src/components/files/FileList.jsx');
const { useTapBehaviour } = await import('../../src/components/files/tap.js');
const { mergePicked, UploadDialog, UploadConflictDialog } = await import('../../src/components/dialogs/UploadDialog.jsx');

const realWindow = globalThis.window;
const pointer = (coarse) => { globalThis.window = { matchMedia: () => ({ matches: coarse }) }; };
afterEach(() => { globalThis.window = realWindow; });

const it_ = (id, o) => ({ id, type: 'file', ext: 'pdf', size: 1, trashed: false, ownerId: 'u2', sharedWith: [], ...o });

describe('D2: renaming a file shared with me only clashes with its real neighbours', () => {
  // As the server sends them: shared files whose folder I can't see arrive with no parent, in space "user".
  const state = {
    meId: 'u1', users: [], teams: [], org: {},
    items: {
      a: it_('a', { name: 'Draft.pdf', parentId: null, space: 'user', ownerId: 'u2', sharedWith: [{ userId: 'u1', role: 'editor' }] }),
      b: it_('b', { name: 'Budget.pdf', parentId: null, space: 'user', ownerId: 'u3', sharedWith: [{ userId: 'u1', role: 'editor' }] }),
      mine: it_('mine', { name: 'Notes.pdf', parentId: null, space: 'my', ownerId: 'u1' }),
      sf: { id: 'sf', type: 'folder', ext: '', name: 'Shared folder', parentId: null, space: 'user', ownerId: 'u2', sharedWith: [{ userId: 'u1', role: 'editor' }] },
      c: it_('c', { name: 'One.pdf', parentId: 'sf', space: 'user', ownerId: 'u2' }),
      d: it_('d', { name: 'Two.pdf', parentId: 'sf', space: 'user', ownerId: 'u2' }),
    },
  };
  it('another shared file of the same name (from someone else) does not block the rename', () => {
    expect(renameCheck(state, state.items.a, 'Budget.pdf').error).toBeNull();
    expect(uniqueName(state, 'Budget.pdf', null, 'user', 'a')).toBe('Budget.pdf');
  });
  it('nor does a file in my own folders', () => {
    expect(renameCheck(state, state.items.a, 'Notes.pdf').error).toBeNull();
  });
  it('inside a shared folder I can see, a sibling of the same name still clashes', () => {
    expect(renameCheck(state, state.items.c, 'two.pdf').error).toBe('A file named "Two.pdf" already exists here');
  });
  it('my own top level still clashes as before', () => {
    const s = { ...state, items: { ...state.items, mine2: it_('mine2', { name: 'Other.pdf', parentId: null, space: 'my', ownerId: 'u1' }) } };
    expect(renameCheck(s, s.items.mine2, 'notes.pdf').error).toBe('A file named "Notes.pdf" already exists here');
  });
});

const click = (o = {}) => ({ detail: 1, shiftKey: false, ctrlKey: false, metaKey: false, stopped: false, stopPropagation() { this.stopped = true; }, ...o });

describe('D3: Ctrl/Cmd/Shift-click on a file name selects instead of opening', () => {
  for (const key of ['ctrlKey', 'metaKey', 'shiftKey']) {
    it(`${key}: the name lets the click through to the row and opens nothing`, () => {
      pointer(false);
      const opened = [];
      const e = click({ [key]: true });
      openOnNameClick((x) => opened.push(x.id), { id: 'n' })(e);
      expect(opened).toEqual([]);
      expect(e.stopped).toBe(false); // the row's click handler (onRowClick) does the selecting
    });
  }
  it('a plain mouse click on the name still opens it', () => {
    pointer(false);
    const opened = [];
    const e = click();
    openOnNameClick((x) => opened.push(x.id), { id: 'n' })(e);
    expect(opened).toEqual(['n']);
    expect(e.stopped).toBe(true);
  });
});

/** The handlers useTapBehaviour gives a row, captured from a server render. */
function tapFor(item, opts) {
  let got = null;
  const Probe = () => { got = useTapBehaviour(item, opts); return null; };
  renderToStaticMarkup(<Probe />);
  return got;
}

describe('D4: on phones, while selecting, a tap on a name or a folder toggles it', () => {
  it('a tapped name leaves the decision to the row (no open)', () => {
    pointer(true);
    const opened = [];
    const e = click();
    openOnNameClick((x) => opened.push(x.id), { id: 'n' })(e);
    expect(opened).toEqual([]);
    expect(e.stopped).toBe(false);
  });
  it('the row toggles a folder while selecting, so the selection is kept (no navigation)', () => {
    pointer(true);
    const opened = []; const toggled = [];
    const folder = { id: 'fold', type: 'folder' };
    const tap = tapFor(folder, { selectionMode: true, onClick: () => {}, onOpen: (x) => opened.push(x.id), toggleSelect: (x) => toggled.push(x.id) });
    tap.onClick(click());
    expect(toggled).toEqual(['fold']);
    expect(opened).toEqual([]);
  });
  it('not selecting, a tap still opens', () => {
    pointer(true);
    const opened = [];
    const tap = tapFor({ id: 'f1', type: 'file' }, { selectionMode: false, onClick: () => {}, onOpen: (x) => opened.push(x.id), toggleSelect: () => {} });
    tap.onClick(click());
    expect(opened).toEqual(['f1']);
  });
});

const fakeFile = (i, dir = 'Big') => ({ name: `file ${i}.txt`, size: 100 + i, type: 'text/plain', webkitRelativePath: `${dir}/sub ${i % 50}/file ${i}.txt` });

describe('D5: picking a folder of thousands of files', () => {
  it('mergePicked drops repeats by name, size and path', () => {
    const a = fakeFile(1); const b = fakeFile(2);
    const twin = { ...fakeFile(1) };
    const other = { ...fakeFile(1), webkitRelativePath: 'Elsewhere/file 1.txt' };
    expect(mergePicked([a], [b, twin, other, { ...b }])).toEqual([a, b, other]);
    const cur = [a];
    expect(mergePicked(cur, [twin])).toBe(cur); // nothing new: same array (no re-render)
  });
  it('adding 20,000 files, then the same folder again, is one pass (no scan per file)', () => {
    const files = Array.from({ length: 20000 }, (_, i) => fakeFile(i));
    const t0 = performance.now();
    const once = mergePicked([], files);
    const twice = mergePicked(once, files.map((f) => ({ ...f })));
    const ms = performance.now() - t0;
    expect(once.length).toBe(20000);
    expect(twice).toBe(once);
    expect(ms).toBeLessThan(1500); // the old some()-per-file check took minutes for the second add
  });
  it('the upload dialog lists only the first rows of a huge pick, with "Show more"', () => {
    drive = { state: mockState(), api: {} };
    const files = Array.from({ length: 5000 }, (_, i) => fakeFile(i));
    const html = render(<UploadDialog onClose={() => {}} initialFiles={files} />);
    const rows = html.split('<ul class="pending-files">')[1].split('</ul>')[0].match(/<li/g).length;
    expect(rows).toBe(101); // 100 files + the "…and 4900 more" row
    expect(html).toContain('…and 4900 more');
    expect(html).toContain('Upload 5000');
  });
  it('the duplicates dialog lists only the first rows of thousands of clashes', () => {
    drive = { state: mockState(), api: {} };
    const files = Array.from({ length: 3000 }, (_, i) => fakeFile(i));
    const conflicts = files.map((f, index) => ({ index, name: f.name, path: f.webkitRelativePath, existingId: null, canReplace: true, reason: null }));
    const html = render(<UploadConflictDialog files={files} parentId={null} space="my" conflicts={conflicts} onClose={() => {}} />);
    const rows = html.split('<ul class="conflict-list">')[1].split('</ul>')[0].match(/<li/g).length;
    expect(rows).toBe(101);
    expect(html).toContain('…and 2900 more');
  });
});

describe('Approvals badge counts what the Approvals page lists', () => {
  it('includes requests for files I can’t open (shown with "Request access")', () => {
    const state = {
      meId: 'u1', users: [], teams: [], org: {}, tasks: [],
      items: { mine: it_('mine', { name: 'A.pdf', parentId: null, space: 'my', ownerId: 'u1' }) },
      approvals: [
        { id: 'ap1', itemId: 'mine', status: 'pending', requestedBy: 'u2', approvers: [{ userId: 'u1', decision: 'pending' }] },
        { id: 'ap2', itemId: 'hidden', status: 'pending', requestedBy: 'u2', approvers: [{ userId: 'u1', decision: 'pending' }] },
        { id: 'ap3', itemId: 'mine', status: 'pending', requestedBy: 'u2', approvers: [{ userId: 'u1', decision: 'approved' }] },
        { id: 'ap4', itemId: 'mine', status: 'approved', requestedBy: 'u2', approvers: [{ userId: 'u1', decision: 'pending' }] },
      ],
    };
    expect(approvalsWaitingOnMe(state).map((a) => a.id)).toEqual(['ap1', 'ap2']);
    expect(productivityCounts(state).approvals).toBe(2);
  });
});

// Admin Console figures over the whole workspace (server/lib/adminStats.js) and the screens that use them; offboarding
// counts; import results that hold the only copy of passwords; approval requests to people who can't open the file.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { adminStats, offboardSummary } from '../../server/lib/adminStats.js';
import { offboardSummary as clientSummary } from '../../src/offboard/offboard.js';

const src = (p) => readFileSync(join(__dirname, '../../src', p), 'utf8');
const DAY = 86400000;
const NOW = Date.UTC(2026, 5, 15);

/** The parts of a server Workspace adminStats reads. */
function fakeWs(list, { teams = [], users = [], dlp = null } = {}) {
  const items = Object.fromEntries(list.map((i) => [i.id, i]));
  const ownedBy = new Map(); const sharedTo = new Map(); const usage = new Map();
  for (const i of list) {
    if (i.ownerId) { if (!ownedBy.has(i.ownerId)) ownedBy.set(i.ownerId, new Set()); ownedBy.get(i.ownerId).add(i.id); }
    for (const s of i.sharedWith || []) { if (!sharedTo.has(s.userId)) sharedTo.set(s.userId, new Set()); sharedTo.get(s.userId).add(i.id); }
    if (i.type === 'file') { const k = String(i.space).startsWith('t') ? i.space : `my:${i.ownerId}`; usage.set(k, (usage.get(k) || 0) + i.size); }
  }
  return {
    items, ownedBy, sharedTo, usage, counted: new Map(), array: () => teams,
    userRows: new Map(users.map((u) => [u.id, u])), org: { domain: 'acme.ph', policies: { dlp } },
  };
}
const file = (o) => ({ type: 'file', ext: 'txt', space: 'my', parentId: null, size: 10, createdAt: NOW - 400 * DAY, modifiedAt: NOW, trashed: false, ...o });

describe('adminStats (server figures)', () => {
  const ws = fakeWs([
    { id: 'd1', type: 'folder', name: 'Old', space: 'my', ownerId: 'u1', parentId: null, trashed: true },
    file({ id: 'f1', name: 'in-trashed-folder.txt', parentId: 'd1', ownerId: 'u1', size: 40 }),
    file({ id: 'f2', name: 'team.txt', space: 't1', ownerId: 'u1', size: 100, labels: ['lb1'], meta: { templateId: 'tp1' } }),
    file({ id: 'f3', name: 'mine.txt', ownerId: 'u1', size: 7, modifiedAt: NOW - 200 * DAY, openedBy: { u2: NOW - 2 * DAY } }),
    file({ id: 'f4', name: 'old.txt', ownerId: 'u2', size: 5, modifiedAt: NOW - 200 * DAY, openedBy: {} }),
    file({ id: 'f5', name: 'keys.txt', ownerId: 'u2', size: 3, content: 'password: hunter2secret', link: { enabled: true, access: 'anyone' } }),
  ], { teams: [{ id: 't1', name: 'Sales', members: [] }], users: [{ id: 'u1', name: 'Ada', email: 'ada@acme.ph' }, { id: 'u2', name: 'Bo', email: 'bo@acme.ph' }], dlp: { enabled: true, detectors: {} } });
  const st = adminStats(ws, NOW);

  it('counts a file inside a trashed folder as trash, not as in use', () => {
    expect(st.totals.trash).toBe(40);
    expect(st.totals.used).toBe(115);
    expect(st.largest.map((f) => f.id)).not.toContain('f1');
  });
  it('per person: My Folders (what the quota counts, trash included) apart from team folders', () => {
    expect(st.users.find((u) => u.id === 'u1')).toMatchObject({ my: 47, myTrash: 40, team: 100 });
    expect(st.teams).toEqual([{ id: 't1', used: 100, stored: 100 }]);
  });
  it('stale goes by the latest open by anyone', () => {
    const ids = st.stale.files.map((f) => f.id);
    expect(ids).toContain('f4');
    expect(ids).not.toContain('f3');
    expect(st.stale.byDays[180]).toEqual({ n: 1, size: 5 });
  });
  it('label and template use, and data protection findings without contents', () => {
    expect(st.labels).toEqual({ lb1: 1 });
    expect(st.templates).toEqual({ tp1: 1 });
    expect(st.dlp.files).toHaveLength(1);
    expect(st.dlp.files[0]).toMatchObject({ id: 'f5', name: 'keys.txt', ownerName: 'Bo', severity: 'high', exposure: { publicLink: true } });
    expect(JSON.stringify(st)).not.toMatch(/hunter2/);
  });
  it('offboarding counts everything the person owns', () => {
    // Places: My Folders (Old and mine.txt) and the Sales team folder.
    expect(offboardSummary(ws, 'u1')).toMatchObject({ owned: 4, files: 3, folders: 1, size: 147, places: 2, personal: 3 });
  });
  it('places are the folders and spaces holding their things, each counted once', () => {
    const w = fakeWs([
      file({ id: 'a', ownerId: 'u1' }), file({ id: 'b', ownerId: 'u1' }), // both at the top of My Folders: one place
      { id: 'shared', type: 'folder', name: 'Shared', space: 'my', ownerId: 'u2', parentId: null },
      file({ id: 'c', ownerId: 'u1', parentId: 'shared' }), file({ id: 'd', ownerId: 'u1', parentId: 'shared' }), // in Bo's folder
      { id: 'mine', type: 'folder', name: 'Mine', space: 'my', ownerId: 'u1', parentId: 'shared' }, // there too
      file({ id: 'e', ownerId: 'u1', parentId: 'mine' }), // inside their own folder: moves with it
      file({ id: 'g', ownerId: 'u1', space: 't1' }), file({ id: 'h', ownerId: 'u1', space: 't2' }), // two team folders
    ]);
    expect(offboardSummary(w, 'u1').places).toBe(4);
    expect(offboardSummary(fakeWs([file({ id: 'a', ownerId: 'u1' }), file({ id: 'b', ownerId: 'u1' })]), 'u1')).toMatchObject({ files: 2, places: 1 });
    // The browser-only count (no server) says the same.
    const state = { items: w.items, teams: [], tasks: [], approvals: [], fileRequests: [], sessions: [] };
    expect(clientSummary(state, 'u1').ownedPlaces).toBe(4);
    expect(src('offboard/OffboardDialog.jsx')).toMatch(/places: sum\.ownedPlaces/);
  });
});

describe('Admin Console screens use the server figures', () => {
  it('storage, users, teams, labels and data protection read useAdminStats on a server', () => {
    const a = src('views/AdminView.jsx');
    expect(a).toMatch(/userUsage\(state, u\.id, stats\.data\)\.my/); // usage by user = My Folders
    expect(a).toMatch(/stats\.data\.labels\[id\]/);
    expect(a).toMatch(/stats\.data\.teams\.find/);
    const s = src('views/StorageAnalytics.jsx');
    expect(s).toMatch(/serverApi\.adminStats\(\)/);
    expect(s).toMatch(/isTrashedDeep\(state\.items, i\.id\)/);
    expect(s).toMatch(/Counting across the whole organization…/);
    expect(src('dlp/DataProtectionTab.jsx')).toMatch(/remote\.files/);
  });
  it('offboarding counts on the server and only transfers what the checkbox shows', () => {
    const o = src('offboard/OffboardDialog.jsx');
    expect(o).toMatch(/serverApi\.offboardSummary\(userId\)/);
    expect(o).toMatch(/const transfer = !!opt\.transferFiles && own\.n > 0;/);
    expect(o).toMatch(/server \? offboardServerOps\(userId, to, \{ transfer,/); // the server transfers only when `transfer` is set
  });
  it('import results ask before closing with unsaved passwords', () => {
    const s = src('users/ImportUsersDialog.jsx');
    expect(s).toMatch(/onClose=\{close\}/);
    expect(s).toMatch(/c\.generated && !c\.emailed/);
    expect(s).toMatch(/Close without saving/);
  });
  it('approval requests never go to someone who can’t open the file; the page shows them', () => {
    const p = src('components/dialogs/ProductivityDialogs.jsx');
    expect(p).toMatch(/\|\| shareProblem;/);
    expect(p).toMatch(/role: 'viewer'/);
    const w = src('views/WorkViews.jsx');
    expect(w).toMatch(/blocked\.map\(\(a\) => <NoAccessApproval/);
    expect(w).toMatch(/op: 'requestAccess'/);
  });
});

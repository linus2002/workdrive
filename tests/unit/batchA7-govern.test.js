// Audit 7, batch A (govern), the browser side. S1: on a server, the browser doesn't log what the server now records
// itself (no duplicates); the server's new entries read in every language. S5 / D2: outside guests are offered only
// the Editor and Viewer team roles. D1: offboarding never offers an outside guest as the one to receive the files.
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { CLIENT_AUDIT_ACTIONS } from '../../server/lib/auditActions.js';
import { SERVER_AUDIT_ACTIONS } from '../../src/data/serverAudit.js';
import { AUDIT_WORDS, auditDetails } from '../../src/utils/productivity.js';
import { transferCandidates } from '../../src/offboard/offboard.js';

let serverMode = true;
vi.mock('../../src/data/storage/mode.js', async (orig) => ({ ...(await orig()), isServerMode: () => serverMode }));

const updates = vi.hoisted(() => []);
vi.mock('react', async (importOriginal) => {
  const R = await importOriginal();
  const useState = (init) => { const [v, set] = R.useState(init); return [v, (u) => { updates.push(u); set(u); }]; };
  return { ...R, default: { ...R, useState }, useState };
});
const after = (store, action) => {
  updates.length = 0;
  action();
  return updates.filter((u) => typeof u === 'function').reduce((s, u) => u(s), store.api.get());
};

const grab = async () => {
  const { DriveStoreProvider, useDrive } = await import('../../src/store/DriveStore.jsx');
  let store = null;
  const Grab = () => { store = useDrive(); return null; };
  renderToStaticMarkup(createElement(DriveStoreProvider, null, createElement(Grab)));
  return store;
};

describe('S1: security events are recorded by the server, once', () => {
  let server; let local;
  beforeAll(async () => {
    serverMode = true; server = await grab();
    serverMode = false; local = await grab();
    serverMode = true;
  });
  it('on a server, the browser logs none of them; ordinary entries still are', () => {
    const st = server.api.get();
    const before = st.audit.length;
    const other = st.users.find((u) => u.id !== st.meId);
    const s = after(server, () => {
      server.api.updateOrg({ policies: { publicLinks: false } });
      server.api.createLegalHold({ name: 'Case', itemIds: ['f_any'] });
      server.api.releaseLegalHold('lh_none');
      if (other) server.api.updateUser(other.id, { title: 'Boss' });
    });
    expect(s.audit.length).toBe(before);
    const s2 = after(server, () => server.api.logEvent('File downloaded', 'Report.pdf'));
    expect(s2.audit[0].action).toBe('File downloaded');
  });
  it('the browser-only app still logs them itself', () => {
    const st = local.api.get();
    const before = st.audit.length;
    const s = after(local, () => local.api.updateOrg({ policies: { publicLinks: false } }));
    expect(s.audit.length).toBe(before + 1);
    expect(s.audit[0].action).toBe('Organization settings updated');
  });
  it('every one the browser used to log is still accepted from the demo (the server drops its copy)', () => {
    for (const a of ['File shared', 'Link created', 'Permanently deleted', 'Permission changed', 'Member added', 'Member removed', 'User updated', 'User removed', 'Legal hold placed', 'Legal hold released', 'Organization settings updated']) {
      expect(SERVER_AUDIT_ACTIONS.has(a)).toBe(true);
      expect(CLIENT_AUDIT_ACTIONS.has(a)).toBe(true);
    }
  });
  it('their names and details read in Spanish and Filipino', () => {
    for (const a of SERVER_AUDIT_ACTIONS) { expect(es[a], a).toBeTruthy(); expect(fil[a], a).toBeTruthy(); }
    for (const w of ['Includes outside guests', 'Password set', 'Password removed', 'Expiry changed', 'New link address', 'Role changed', 'Downloads allowed', 'Downloads blocked']) {
      expect(AUDIT_WORDS.has(w)).toBe(true);
      expect(es[w], w).toBeTruthy(); expect(fil[w], w).toBeTruthy();
    }
    const t = (k) => es[k] || k;
    expect(auditDetails(t, 'Gus <gus@out.test> (editor) · Includes outside guests')).toBe(`Gus <gus@out.test> (${es.Editor.toLowerCase()}) · ${es['Includes outside guests']}`);
    expect(es['Outside guests can only be team Editors or Viewers']).toBeTruthy();
    expect(fil['Outside guests can only be team Editors or Viewers']).toBeTruthy();
  });
});

describe('S5 / D2: team roles for outside guests', () => {
  it('a guest is offered Editor and Viewer only (a higher role they already have stays listed)', async () => {
    const { teamRolesFor, teamRoleToAdd } = await import('../../src/components/dialogs/TeamDialogs.jsx');
    const guest = { id: 'g', role: 'Guest' }; const member = { id: 'm', role: 'Member' };
    expect(teamRolesFor(member)).toEqual(['Admin', 'Organizer', 'Editor', 'Viewer']);
    expect(teamRolesFor(guest, 'Viewer')).toEqual(['Editor', 'Viewer']);
    expect(teamRolesFor(guest, 'Organizer')).toEqual(['Organizer', 'Editor', 'Viewer']);
    expect(teamRoleToAdd(guest, 'Admin')).toBe('Editor');
    expect(teamRoleToAdd(guest, 'Viewer')).toBe('Viewer');
    expect(teamRoleToAdd(member, 'Admin')).toBe('Admin');
  });
});

describe('D1: offboarding hands over to colleagues only', () => {
  const state = { users: [
    { id: 'a', role: 'Admin', status: 'active' }, { id: 'b', role: 'Member', status: 'active' }, { id: 'g', role: 'Guest', status: 'active' },
    { id: 'i', role: 'Member', status: 'invited' }, { id: 'd', role: 'Member', status: 'disabled' },
  ] };
  it('outside guests (and disabled accounts, and the leaver) are not offered', () => {
    expect(transferCandidates(state, 'b').map((u) => u.id)).toEqual(['a', 'i']);
  });
  it('the store refuses a guest as the new owner', async () => {
    serverMode = false;
    const store = await grab();
    const st = store.api.get();
    const leaver = st.users.find((u) => u.id !== st.meId && u.role !== 'Guest' && u.status !== 'disabled');
    const guest = st.users.find((u) => u.role === 'Guest'); // the sample workspace has outside guests
    expect(store.api.offboardUser(leaver.id, { newOwnerId: guest.id })).toBe(null);
    serverMode = true;
  });
});

// Integration follow-up: a storage limit change recorded by the server reads in the reader's language.
import { auditDetails as auditDetailsA7 } from '../../src/utils/productivity.js';
import esA7 from '../../src/i18n/es.js';
describe('batch A7 integration: storage limit entries', () => {
  it('shows the limit change translated, sizes kept', () => {
    const t = (k, p = {}) => String(esA7[k] ?? k).replace(/\{(\w+)\}/g, (x, n) => (n in p ? p[n] : x));
    expect(auditDetailsA7(t, 'Organization storage limit: No limit → 100 GB'))
      .toBe(`${esA7['Organization storage limit']}: ${esA7['No limit']} → 100 GB`);
    expect(auditDetailsA7(t, 'Per-user storage quota: 100 GB → No limit'))
      .toBe(`${esA7['Per-user storage quota']}: 100 GB → ${esA7['No limit']}`);
  });
});

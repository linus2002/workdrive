// Share links by token (U1, D1), guests on team-folder items (D2), Admin → Guests only changing what it may (D3),
// team-member picker buttons inside the Create form (D4), and admin roles from imported spreadsheets (D19).
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { linkUrl, linkPath, withLinkToken, newLinkToken } from '../../src/utils/sharing.js';
import { guestRows, guestsCsv, resourcesOf, canChangeGrant, changeableGrants } from '../../src/sharing/guests.js';
import { accessOf } from '../../src/store/selectors.js';
import { normalizeRole } from '../../src/users/userImport.js';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { mockState, render } from './helpers.jsx';

// Components read the store through useDrive: tests hand them a plain state instead.
let drive = null;
vi.mock('../../src/store/DriveStore', async (importOriginal) => ({ ...(await importOriginal()), useDrive: () => drive }));
// Dialogs render into a portal on document.body; on the server render them in place.
vi.mock('../../src/components/common/index.jsx', async (importOriginal) => ({
  ...(await importOriginal()),
  Modal: ({ title, children, footer }) => <div className="modal"><h2>{title}</h2>{children}<footer>{footer}</footer></div>,
}));

beforeAll(() => { globalThis.window = globalThis.window || { location: { origin: 'https://drive.example' } }; });

const SRC = join(__dirname, '../../src');

describe('share links use their token, never the item id (U1, D1)', () => {
  const item = { id: 'f_secret', name: 'Plan.docx', type: 'file', link: { enabled: true, access: 'org', role: 'viewer', token: 'l_TOKEN123' } };

  it('linkUrl / linkPath build the address from the token', () => {
    expect(linkPath(item)).toBe('/link/l_TOKEN123');
    expect(linkUrl(item)).toBe(`${window.location.origin}/link/l_TOKEN123`);
    expect(linkUrl(item)).not.toContain('f_secret');
  });

  it('withLinkToken keeps an existing token and makes one for a link that does not exist yet', () => {
    expect(withLinkToken(item.link).token).toBe('l_TOKEN123');
    const fresh = withLinkToken({ enabled: false, access: 'org' }, () => 'l_NEW');
    expect(fresh).toMatchObject({ token: 'l_NEW', access: 'org' });
    expect(withLinkToken(null).token).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(newLinkToken()).not.toBe(newLinkToken());
  });

  it('“Turn on & copy link” copies the new link’s token address (built before the link exists)', () => {
    const src = readFileSync(join(SRC, 'components/dialogs/ShareDialog.jsx'), 'utf8');
    expect(src).toMatch(/const \{ token \} = withLinkToken\(link\)/);
    expect(src).toMatch(/setLink\(\{ enabled: true, token,/);
    expect(src).toMatch(/after\?\.\(true, urlOf\(\{ \.\.\.link, token \}\)\)/);
    expect(src).toMatch(/enableLink\(\(turnedOn, url\) => writeLink\([^]*?, url\)\)/);
  });

  it('no caller builds a link address from an item id any more', () => {
    for (const f of ['sharing/LinkToolsDialog.jsx', 'components/dialogs/ShareDialog.jsx', 'store/useItemActions.jsx', 'sharing/BrandingTab.jsx']) {
      expect(readFileSync(join(SRC, f), 'utf8'), f).not.toMatch(/linkUrl\(\w+\.id\)|\/link\/\$\{\w+\.id\}/);
    }
  });

  it('the QR code dialog shows and encodes the token address', async () => {
    const { default: LinkToolsDialog } = await import('../../src/sharing/LinkToolsDialog.jsx');
    const state = mockState();
    drive = { state: { ...state, items: { ...state.items, [item.id]: { ...item, ownerId: state.meId, space: 'my', parentId: null, sharedWith: [] } } }, api: {} };
    const html = render(<LinkToolsDialog itemId={item.id} onClose={() => {}} />);
    expect(html).toContain('/link/l_TOKEN123?src=qr');
    expect(html).not.toContain('/link/f_secret');
  });
});

describe('guests with shares on team-folder items (D2)', () => {
  const base = mockState();
  const teamDoc = { id: 'tdoc', name: 'Tender.xlsx', type: 'file', space: 't-hospital', parentId: null, ownerId: 'u2', sharedWith: [{ userId: 'ug1', role: 'editor', sharedBy: 'u2', sharedAt: Date.now() - 1000 }] };
  const state = { ...base, items: { ...base.items, [teamDoc.id]: teamDoc } };

  it('the share really gives the guest access', () => {
    expect(accessOf({ ...state, meId: 'ug1' }, teamDoc)).toBe('editor');
  });

  it('is listed, exported and can be targeted for revoking', () => {
    const res = resourcesOf(state, 'ug1').find((r) => r.id === 'tdoc');
    expect(res).toMatchObject({ key: 'i:tdoc', kind: 'item', role: 'editor' });
    const row = guestRows(state).find((r) => r.user.id === 'ug1');
    expect(row.resources.some((r) => r.key === 'i:tdoc')).toBe(true);
    expect(guestsCsv(state, [row])).toContain('Tender.xlsx');
  });
});

describe('Admin → Guests only changes grants this person may change (D3)', () => {
  const base = mockState();
  const mine = { id: 'mine', name: 'Mine.pdf', type: 'file', space: 'my', parentId: null, ownerId: 'u2', sharedWith: [{ userId: 'ug1', role: 'viewer' }] };
  const theirs = { id: 'theirs', name: 'Theirs.pdf', type: 'file', space: 'my', parentId: null, ownerId: 'u5', sharedWith: [{ userId: 'ug1', role: 'viewer' }, { userId: 'u2', role: 'viewer' }] };
  const state = { ...base, meId: 'u2', items: { ...base.items, mine, theirs } };
  const res = (id) => resourcesOf(state, 'ug1').find((r) => r.id === id);

  it('server mode: owners and managers change item shares, others are skipped', () => {
    expect(canChangeGrant(state, res('mine'), true)).toBe(true);
    expect(canChangeGrant(state, res('theirs'), true)).toBe(false);
    const { keys, skipped } = changeableGrants(state, [res('mine'), res('theirs')], true);
    expect(keys).toEqual(['i:mine']);
    expect(skipped.map((r) => r.id)).toEqual(['theirs']);
  });

  it('server mode: team memberships need an org admin or the team’s admin / organizer', () => {
    const grant = { key: 't:t-hospital', kind: 'team', id: 't-hospital' };
    expect(canChangeGrant(state, grant, true)).toBe(false); // u2 is an Editor there and not an org admin
    expect(canChangeGrant({ ...state, meId: 'u1' }, grant, true)).toBe(true); // org admin
    expect(canChangeGrant({ ...state, meId: 'u2' }, { key: 't:t1', kind: 'team', id: 't1' }, true)).toBe(true); // team admin
  });

  it('without a server nothing refuses, so every grant can be changed', () => {
    expect(changeableGrants(state, [res('mine'), res('theirs')], false).skipped).toEqual([]);
  });

  it('the tab only sends changeable keys and reports what it skipped', () => {
    const src = readFileSync(join(SRC, 'sharing/GuestsTab.jsx'), 'utf8');
    expect(src).not.toMatch(/api\.revokeGuestAccess\(r\.user\.id\)/); // no "all keys" call
    expect(src).not.toMatch(/api\.setGuestExpiry\(r\.user\.id, \{ extendDays: 30 \}\)/);
    expect(src).toMatch(/api\.revokeGuestAccess\(r\.user\.id, all\.keys\)/);
    expect(src).toMatch(/api\.purgeExpiredAccess\(rows\.map\(\(r\) => r\.user\.id\), keys\)/);
    expect(src).toMatch(/skippedText\(t, /);
  });
});

describe('team member picker inside the Create form (D4)', () => {
  it('every button inside the form is type="button", so picking a person does not create the team', async () => {
    const { TeamCreateDialog } = await import('../../src/components/dialogs/TeamDialogs.jsx');
    drive = { state: mockState(), api: {} };
    const html = render(<TeamCreateDialog onClose={() => {}} />);
    const form = html.match(/<form[^]*?<\/form>/)[0];
    const buttons = form.match(/<button\b[^>]*>/g);
    expect(buttons.some((b) => b.includes('suggest-row'))).toBe(true);
    for (const b of buttons) expect(b, b).toMatch(/type="button"/);
  });

  it('Enter in the people search picks a person instead of submitting', () => {
    const src = readFileSync(join(SRC, 'components/dialogs/TeamDialogs.jsx'), 'utf8');
    expect(src).toMatch(/if \(e\.key !== 'Enter'\) return; e\.preventDefault\(\); if \(q\.trim\(\) && options\[0\]\) \{ onAdd\(options\[0\]\.id, teamRoleToAdd\(options\[0\], role\)\)/);
  });
});

describe('imported roles: only real admin role values make an Admin (D19)', () => {
  it('job titles that merely contain admin / owner words stay Members', () => {
    for (const v of ['Administrative Assistant', 'Product Owner', 'Business Owner', 'Database Administrator II', 'Admin Officer']) expect(normalizeRole(v), v).toBe('Member');
  });
  it('exact admin role values still map to Admin', () => {
    for (const v of ['admin', 'Admin', 'Administrator', 'Super Admin', 'super-admin', 'Superuser', 'System Administrator']) expect(normalizeRole(v), v).toBe('Admin');
  });
});

describe('new strings are translated', () => {
  it('es and fil have them', () => {
    for (const k of [
      'Only its owner or a manager can change this',
      'You can’t change any of these: only their owners or managers can.',
      '{n, plural, one {# resource was skipped: only its owner or a manager can change it.} other {# resources were skipped: only their owners or managers can change them.}}',
      '{n, plural, one {Access to # resource extended by 30 days} other {Access to # resources extended by 30 days}}',
      '{n, plural, one {Access to # resource ended} other {Access to # resources ended}}',
    ]) {
      expect(es[k], k).toBeTruthy();
      expect(fil[k], k).toBeTruthy();
    }
  });
});

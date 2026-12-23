// Audit 7 D4: the organization's total storage is an Admin Console setting (Admin → Storage → Quotas), "No limit"
// by default, and its messages are translated.
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import { UIProvider } from '../../src/store/UIContext.jsx';
import { mockState } from './helpers.jsx';
import { ORG } from '../../src/data/defaults.js';
import { quotaError } from '../../src/store/selectors.js';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';

let drive = null;
const me = { id: 'u1', role: 'Admin' };
vi.mock('../../src/store/DriveStore', async (importOriginal) => ({ ...(await importOriginal()), useDrive: () => drive, useMe: () => me }));
const { default: AdminView } = await import('../../src/views/AdminView.jsx');

const storagePage = (org) => {
  const state = mockState();
  drive = { state: { ...state, org: { ...state.org, ...org }, settings: {} }, api: { updateOrg: vi.fn() } };
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={['/admin/storage']}><UIProvider><Routes><Route path="/admin/:tab" element={<AdminView />} /></Routes></UIProvider></MemoryRouter>,
  );
};
const select = (html, label) => html.match(new RegExp(`<select[^>]*aria-label="${label}"[^>]*>(.*?)</select>`))?.[1] || '';

describe('D4: Organization storage limit', () => {
  it('defaults to no limit', () => {
    expect(ORG.quota).toBe(0);
  });
  it('Admin → Storage → Quotas has the setting, with "No limit" chosen when there is none', () => {
    const html = storagePage({ quota: 0 });
    const opts = select(html, 'Organization storage limit');
    expect(opts).toMatch(/<option value="0" selected="">No limit<\/option>/);
    expect(opts).toContain('1.0 TB');
    expect(html).toContain('No organization limit'); // the "Storage used" tile has no percentage of nothing
    expect(html).not.toMatch(/NaN|Infinity/);
    expect(html).toMatch(/used across the organization/);
  });
  it('shows a limit an admin set, also one not in the list', () => {
    const html = storagePage({ quota: 3 * 1024 ** 4 });
    expect(select(html, 'Organization storage limit')).toMatch(/<option value="3298534883328" selected="">3.0 TB<\/option>/);
    expect(html).toMatch(/of 3\.0 TB used across the organization/);
  });
  it('the new wording and the server’s "your organization" message are translated', () => {
    for (const k of ['Not enough storage space in your organization', 'Organization storage limit', 'Organization storage limit updated',
      'The most all files together may take: every My Folders and team folder. When it’s reached, nobody can add more.',
      '{used} used across the organization', 'No organization limit', 'Invalid storage limit', 'No limit']) {
      expect(es[k], `es: ${k}`).toBeTruthy();
      expect(fil[k], `fil: ${k}`).toBeTruthy();
    }
  });
});

describe('S6: a team folder I made as a member counts against my own limit here too', () => {
  it('quotaError refuses what the server would, and leaves other team folders alone', () => {
    const base = mockState();
    const state = { ...base, storage: { used: 900, quota: 1000, teams: { t_mine: 0, t_admin: 0 } },
      teams: [{ id: 't_mine', name: 'Mine', quota: 5 * 1024 ** 3, chargedTo: base.meId, members: [] }, { id: 't_admin', name: 'Admins', quota: 5 * 1024 ** 3, members: [] }] };
    expect(quotaError(state, 't_mine', 200)).toBe('Not enough storage space in My Folders');
    expect(quotaError(state, 't_mine', 50)).toBeNull();
    expect(quotaError(state, 't_admin', 200)).toBeNull();
  });
});

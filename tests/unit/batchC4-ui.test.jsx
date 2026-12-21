// Batch C4, app UI (low): one "not found" text (U6), a way out of "Admins only" (U7), one theme list (U8), the 2FA
// switch (U9), session lines (U10), long backup paths (U11), link-only sharing in the Shared column (U12), the upload
// card beside the details panel (U13), "Details" everywhere (U14), "Sign in" (U15), Back after signing out (U16),
// every time zone (U17), the phone Docs toolbar (U18), and local files kept out of git and Docker (C10).
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { mockState, render } from './helpers.jsx';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { THEMES } from '../../src/data/themes.js';
import { COLUMNS } from '../../src/components/files/columns.jsx';

let drive = null;
let me = null;
vi.mock('../../src/store/DriveStore', async (importOriginal) => ({ ...(await importOriginal()), useDrive: () => drive, useMe: () => me }));

const { default: AdminView } = await import('../../src/views/AdminView.jsx');
const { timeZoneList } = await import('../../src/views/SettingsView.jsx');
const { CopyPath } = await import('../../src/views/BackupsTab.jsx');

const ROOT = join(__dirname, '../..');
const src = (p) => readFileSync(join(ROOT, p), 'utf8');
const CSS = src('src/styles/global.css');
const PHONE_DOCS_CSS = src('src/styles/mobile-docs.css');

describe('U6: one "not found" message for My Folders and Team Folders', () => {
  const view = src('src/views/FolderView.jsx');
  it('always uses the clearer wording; only Request access depends on the case', () => {
    expect(view).not.toContain("t('Folder not found')");
    expect(view).not.toContain("t('It may have been moved or deleted.')");
    expect(view).toContain("title={t('This folder doesn’t exist or isn’t shared with you')} text={t('It may have been moved or deleted, the link may be wrong, or you may not have access.')}");
    expect(view).toContain('{askable && <RequestAccess id={folderId} secondary />}');
  });
});

describe('U7: the "Admins only" page has a way out', () => {
  it('offers Go to My Folders to a member', () => {
    drive = { state: mockState({ settings: {} }), api: {} };
    me = { id: 'u2', role: 'Member' };
    const html = render(<AdminView />);
    expect(html).toContain('Admins only');
    expect(html).toMatch(/<a class="btn btn-primary" href="\/folders"[^>]*>Go to My Folders<\/a>/);
  });
});

describe('U8: one theme list everywhere, with "Default" explained', () => {
  it('has Classic (stored as default), Light, Dark and System, each with a description', () => {
    expect(THEMES.map((th) => th.id)).toEqual(['default', 'light', 'dark', 'system']);
    expect(THEMES[0].label).toBe('Classic');
    expect(THEMES[0].desc).toMatch(/navy sidebar/);
    for (const th of THEMES) {
      for (const k of [th.label, th.desc]) {
        expect(es[k], `es: ${k}`).toBeTruthy();
        expect(fil[k], `fil: ${k}`).toBeTruthy();
      }
    }
  });
  it('Settings and the avatar menu / Account page both read that list', () => {
    expect(src('src/views/SettingsView.jsx')).toMatch(/const themes = THEMES\.map\(/);
    expect(src('src/components/layout/Topbar.jsx')).toMatch(/import \{ THEMES \} from '\.\.\/\.\.\/data\/themes'/);
    expect(src('src/views/SettingsView.jsx')).not.toContain("t('Default')");
    expect(CSS).toContain('.theme-mini-row { display: grid; grid-template-columns: repeat(4, 1fr);');
  });
});

describe('U9 and U10: Security settings', () => {
  const view = src('src/views/SettingsView.jsx');
  it('the 2FA switch shows only what is really on, and the row says setup is unfinished', () => {
    expect(view).toContain('<Switch checked={twoFactorOn(state)} disabled=');
    expect(view).not.toContain('twoFactorOn(state) || !!enrol');
    expect(view).toContain("desc={enrol ? t('Setting up: it isn’t on until you enter a code from the app below.')");
    // Clicking the (still off) switch during setup keeps the same secret instead of starting over.
    expect(view).toContain('if (v) { if (!enrol) startEnrol(); return; }');
  });
  it('session lines join only the parts that are known (no leading "·")', () => {
    expect(view).toMatch(/\[s\.location, s\.ip, t\('signed in \{date\}'[^\]]*\]\.filter\(Boolean\)\.join\(' · '\)/);
    const line = ['', '127.0.0.1', 'signed in today', 'active now'].filter(Boolean).join(' · ');
    expect(line).toBe('127.0.0.1 · signed in today · active now');
  });
});

describe('U11: a long backup path stays inside its card', () => {
  it('wraps anywhere and has a Copy button', () => {
    drive = { state: mockState(), api: {} };
    const path = 'C:\\Users\\someone\\AppData\\Local\\WorkDrive\\very\\long\\path\\to\\the\\backups\\folder';
    const html = render(<CopyPath path={path} className="field-error" />);
    expect(html).toContain('class="copy-path"');
    expect(html).toContain('class="mono small field-error"');
    expect(html).toContain('aria-label="Copy path"');
    expect(CSS).toMatch(/\.copy-path \.mono \{[^}]*overflow-wrap: anywhere/);
    expect(CSS).toContain('.setting-control:has(> .copy-path) { flex: 0 1 auto; min-width: 0; }');
  });
});

describe('U12: link-only sharing says so in the Shared column', () => {
  const base = mockState({ org: { name: 'Acme' } });
  let state = base;
  // effectiveShares reads the item from the store, so each test file is put into the items too.
  const file = (link, sharedWith = []) => {
    const f = { id: 'zz1', name: 'report.pdf', type: 'file', space: 'my', parentId: null, ownerId: base.meId, sharedWith, link };
    state = { ...base, items: { ...base.items, zz1: f } };
    return f;
  };
  it('shows "Shared by link", with who it reaches on hover', () => {
    const html = render(COLUMNS.shared.render(file({ enabled: true, access: 'anyone' }), state));
    expect(html).toContain('Shared by link');
    expect(html).toContain('title="Anyone with the link"');
    expect(render(COLUMNS.shared.render(file({ enabled: true, access: 'org' }), state))).toContain('title="Anyone at Acme"');
  });
  it('keeps "Only you" (no lock icon) and the people count, saying "and a link" in words', () => {
    const only = render(COLUMNS.shared.render(file(null), state));
    expect(only).toContain('Only you');
    expect(only).not.toContain('<svg');
    const html = render(COLUMNS.shared.render(file({ enabled: true, access: 'org' }, [{ userId: 'u2', role: 'viewer' }]), state));
    expect(html).toContain('1 person and a link');
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('Shared by link');
  });
});

describe('U13: the upload card moves left of an open details panel', () => {
  it('is offset by the panel width on desktop and full width on phones', () => {
    expect(CSS).toContain('body:has(.browser.with-details) .upload-panel { right: 340px; }');
    expect(CSS).toContain('  body:has(.browser.with-details) .upload-panel { right: 310px; }');
    expect(CSS).toContain('  .upload-panel, body:has(.browser.with-details) .upload-panel { right: 12px; left: 12px;');
  });
});

describe('U14: the info panel is called "Details" everywhere', () => {
  it('previews no longer say "File information"', () => {
    for (const f of ['src/components/preview/FilePreview.jsx', 'src/components/files/FileDetailsPanel.jsx']) {
      expect(src(f)).not.toMatch(/t\('File information'\)|t\('Toggle file information'\)|t\('Close information'\)/);
    }
    expect(src('src/components/preview/FilePreview.jsx')).toContain("<div className=\"details-head\"><strong>{t('Details')}</strong>");
  });
});

describe('U15: "Sign in" in sentence case', () => {
  it('the button uses the same key as the heading', () => {
    expect(src('src/views/LoginView.jsx')).not.toContain("t('Sign In')");
    expect(es['Sign in']).toBeTruthy();
    expect(fil['Sign in']).toBeTruthy();
  });
});

describe('U16: Back after signing out does not put the old page into ?next=', () => {
  let store;
  beforeEach(() => {
    store = new Map();
    globalThis.sessionStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  });
  afterEach(() => { delete globalThis.sessionStorage; });

  it('the flag lasts past the sign-in page (and a reload) until the next sign-in', async () => {
    const mod = await import('../../src/utils/safeNext.js');
    mod.markUserSignOut();
    expect(store.get('wd-user-signed-out')).toBe('1');
    // The sign-in page no longer clears it, so pressing Back lands on a plain /login.
    expect(src('src/views/LoginView.jsx')).not.toContain('clearUserSignOut');
    expect(mod.loginRedirect('/folders/f123')).toBe('/login');
    // A reload of the tab reads it back.
    vi.resetModules();
    const again = await import('../../src/utils/safeNext.js');
    expect(again.userJustSignedOut()).toBe(true);
    expect(again.loginRedirect('/folders/f123')).toBe('/login');
    // Signing in clears it.
    again.clearUserSignOut();
    expect(store.has('wd-user-signed-out')).toBe(false);
    expect(again.loginRedirect('/folders/f123')).toBe('/login?next=%2Ffolders%2Ff123');
  });
  it('both sign-in paths clear it', () => {
    expect(src('src/store/DriveStore.jsx').match(/clearUserSignOut\(\); \/\/ signed in/g)).toHaveLength(2);
  });
});

describe('U17: every time zone, searchable', () => {
  it('lists all zones the browser knows, the device zone first, then UTC', () => {
    const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const all = timeZoneList(undefined);
    expect(all[0]).toBe(device);
    expect(all).toContain('UTC');
    expect(all).toContain('America/Mexico_City');
    expect(all).toContain('Europe/Madrid');
    expect(all.length).toBeGreaterThan(300);
    expect(new Set(all).size).toBe(all.length);
  });
  it('filters by what you type (spaces match underscores) and keeps the saved zone listed', () => {
    const found = timeZoneList('Asia/Manila', 'mexico city');
    expect(found).toContain('America/Mexico_City');
    expect(found).toContain('Asia/Manila');
    expect(found.every((z) => z === 'Asia/Manila' || z.toLowerCase().includes('mexico_city'))).toBe(true);
    expect(timeZoneList(undefined, 'bogo')).toContain('America/Bogota');
  });
});

describe('U18: phone Docs toolbar', () => {
  it('Italic fits before "More", and a fade marks the row as scrollable', () => {
    expect(PHONE_DOCS_CSS).toMatch(/\.wd-mtb-style \{[^}]*max-width: 100px/);
    expect(PHONE_DOCS_CSS).toMatch(/\.wd-mtb-more::before \{[^}]*right: 100%[^}]*linear-gradient\(to right, transparent, var\(--wd-ribbon\)\)/);
    expect(PHONE_DOCS_CSS).toContain('.wd-mtb-scroll { padding-right: 20px; }');
    // No mask on the row: it would also hide the toolbar's menus (fixed panels inside it).
    expect(PHONE_DOCS_CSS).not.toMatch(/\.wd-mtb-scroll \{[^}]*mask-image/);
  });
});

describe('C10: local-only files stay out of git and Docker', () => {
  it('ignores glass-*.png and WorkDrive-System-Overview.html', () => {
    for (const f of ['.gitignore', '.dockerignore']) {
      const lines = src(f).split(/\r?\n/);
      expect(lines, f).toContain('/glass-*.png');
      expect(lines, f).toContain('/WorkDrive-System-Overview.html');
    }
  });
});

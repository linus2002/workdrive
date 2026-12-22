// Batch 4 (UI and navigation): leaving a page closes every dialog, watermarks don't show a made-up IP, renaming never
// quietly picks "name (1)", signed-in members get the right "not available" text, viewers see a read-only link
// summary, a missing folder is worded neutrally, toasts and the upload panel stay out of a dialog's way, the demo
// switch is hidden on the real server, and the sign-in page names the organization.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renameCheck } from '../../src/components/dialogs/FileDialogs.jsx';
import { notAvailableText } from '../../src/components/common/availability.jsx';
import { linkSummary } from '../../src/components/dialogs/ShareDialog.jsx';
import { watermarkText } from '../../src/views/PublicViews.jsx';
import { signInTitle } from '../../src/views/LoginView.jsx';

const plainT = (s, v = {}) => s.replace(/\{(\w+)\}/g, (_, k) => (v[k] !== undefined ? String(v[k]) : `{${k}}`));
const src = (p) => readFileSync(join(__dirname, '../../src', p), 'utf8');

describe('leaving a page closes every dialog (D23)', () => {
  it('the navigation effect closes all dialogs, not only the top one', () => {
    const code = src('components/layout/AppLayout.jsx');
    const effect = code.split('\n').find((l) => l.includes('[location.pathname]') && l.includes('hideMenu()'));
    expect(effect).toContain('closeAllDialogs()');
    expect(effect).not.toMatch(/closeDialog\(\)/);
  });
});

describe('watermarks on public links (D32)', () => {
  it('an anonymous visitor gets an honest line: no IP address', () => {
    const at = Date.UTC(2026, 11, 10, 9, 30);
    const text = watermarkText(plainT, null, at);
    expect(text.startsWith('Viewed via public link · ')).toBe(true);
    expect(text).not.toMatch(/\d+\.\d+\.\d+\.\d+/);
    expect(text).not.toMatch(/198\.51\.100/);
  });
  it('a signed-in viewer gets their email and the time', () => {
    const text = watermarkText(plainT, 'ana@example.com', Date.UTC(2026, 11, 10, 9, 30));
    expect(text.startsWith('ana@example.com · ')).toBe(true);
    expect(text).toMatch(/2026/);
  });
  it('the public pages no longer put the session IP in the watermark', () => {
    expect(src('views/PublicViews.jsx')).not.toMatch(/visitor\.ip/);
    expect(src('sharing/EmbedView.jsx')).not.toMatch(/visitor\.ip/);
  });
});

describe('renaming to a name that is taken (U8)', () => {
  const state = {
    items: {
      a: { id: 'a', type: 'file', name: 'notes.txt', parentId: 'f1', space: 'my' },
      b: { id: 'b', type: 'file', name: 'data.csv', parentId: 'f1', space: 'my' },
      c: { id: 'c', type: 'folder', name: 'Reports', parentId: 'f1', space: 'my' },
      d: { id: 'd', type: 'file', name: 'old.csv', parentId: 'f1', space: 'my', trashed: true },
      e: { id: 'e', type: 'file', name: 'plan.txt', parentId: 'f2', space: 'my' },
    },
  };
  it('a file name already used here is an error (nothing becomes "data (1).csv")', () => {
    expect(renameCheck(state, state.items.a, 'data.csv').error).toBe('A file named "data.csv" already exists here');
    expect(renameCheck(state, state.items.a, 'DATA.CSV').error).toBe('A file named "data.csv" already exists here');
  });
  it('says folder when the clash is a folder', () => {
    expect(renameCheck(state, state.items.a, 'reports').error).toBe('A folder named "Reports" already exists here');
  });
  it('a free name, a trashed item’s name, a name in another folder and a case-only change are fine', () => {
    expect(renameCheck(state, state.items.a, 'summary.txt').error).toBeNull();
    expect(renameCheck(state, state.items.a, 'old.csv').error).toBeNull();
    expect(renameCheck(state, state.items.a, 'plan.txt').error).toBeNull();
    expect(renameCheck(state, state.items.a, 'Notes.txt').error).toBeNull();
  });
  it('flags a changed extension (but not a change of letter case)', () => {
    expect(renameCheck(state, state.items.a, 'summary.csv').extChanged).toBe(true);
    expect(renameCheck(state, state.items.a, 'notes').extChanged).toBe(true);
    expect(renameCheck(state, state.items.a, 'notes.TXT').extChanged).toBe(false);
    expect(renameCheck(state, state.items.c, 'Reports.old').extChanged).toBe(false);
  });
  it('bad names still give the usual errors', () => {
    expect(renameCheck(state, state.items.a, '  ').error).toBeTruthy();
    expect(renameCheck(state, state.items.a, 'a/b.txt').error).toBeTruthy();
  });
});

describe('"not available" text (U9)', () => {
  it('a signed-in member is told to ask their admin, not the person who sent a link', () => {
    const text = notAvailableText(plainT, 'signatures', true);
    expect(text).toMatch(/administrator/);
    expect(text).not.toMatch(/sent you/);
    expect(notAvailableText(plainT, 'fileRequests', true)).not.toMatch(/sent you/);
  });
  it('a signed-out visitor still gets the link wording', () => {
    expect(notAvailableText(plainT, 'signatures', false)).toMatch(/person who sent you this link/);
    expect(notAvailableText(plainT, '', false)).toMatch(/sent you here/);
  });
});

describe('read-only link summary for people who can’t change sharing (U11)', () => {
  it('link off', () => {
    expect(linkSummary(plainT, { enabled: false }, 'Acme').state).toBe('Link sharing is off');
  });
  it('who can open it, with what role, and until when', () => {
    const s = linkSummary(plainT, { enabled: true, access: 'org', role: 'editor', expires: null }, 'Acme', { ok: true });
    expect(s.state).toBe('Link sharing is on');
    expect(s.who).toBe('Anyone at Acme · Editor');
    expect(s.until).toBe('Never expires');
    const p = linkSummary(plainT, { enabled: true, access: 'anyone', role: 'viewer', expires: Date.UTC(2027, 0, 5) }, 'Acme', { ok: true });
    expect(p.who).toBe('Anyone with the link · Viewer');
    expect(p.until).toMatch(/^Expires at the end of /);
  });
  it('a link that is on but not working says so', () => {
    expect(linkSummary(plainT, { enabled: true, access: 'anyone', role: 'viewer' }, 'Acme', { ok: false, reason: 'expired' }).state).toMatch(/doesn’t work/);
  });
  it('the dialog shows the summary instead of the controls when you can’t manage the link', () => {
    expect(src('components/dialogs/ShareDialog.jsx')).toMatch(/\{!manage \? \(/);
  });
});

describe('a folder that may not exist (U12)', () => {
  it('is worded neutrally, with My Folders first and a softer ask for access', () => {
    const code = src('views/FolderView.jsx');
    expect(code).toContain('This folder doesn’t exist or isn’t shared with you');
    // My Folders for members; outside guests have none (audit 6 D4) and go to Shared with Me.
    expect(code).toMatch(/<Link className="btn btn-primary" to=\{home\.to\}>\{home\.label\}<\/Link>\{askable && <RequestAccess id=\{folderId\} secondary \/>\}/);
    expect(code).toContain("{ to: '/folders', label: t('Go to My Folders') }");
    expect(code).toContain("t('Ask the owner for access')");
  });
});

describe('toasts and the upload panel vs. dialogs (U13)', () => {
  const css = src('styles/global.css');
  const z = (sel) => Number(css.match(new RegExp(`^\\${sel} \\{[^}]*z-index: (\\d+)`, 'm'))[1]);
  it('the upload panel sits below the dialog backdrop', () => {
    expect(z('.upload-panel')).toBeLessThan(z('.modal-backdrop'));
  });
  it('while a toast shows over a dialog, the dialog moves down out of the toast lane', () => {
    expect(css).toMatch(/body:has\(\.toasts \.toast\) \.modal-backdrop \{ padding-top: \d+px; \}/);
  });
});

describe('demo data switch (U14)', () => {
  it('is only offered inside the demo, not on the real server’s account menu', () => {
    const code = src('components/layout/Topbar.jsx');
    expect(code).toContain('{isDemoView() && <DemoSwitch />}');
    expect(code).not.toMatch(/me\?\.role === 'Admin'\) && <DemoSwitch/);
  });
});

describe('sign-in heading names the organization', () => {
  it('uses the org name, without doubling "WorkDrive", and falls back to the plain text', () => {
    expect(signInTitle(plainT, 'Acme Health')).toBe('Sign in to Acme Health WorkDrive');
    expect(signInTitle(plainT, 'Acme WorkDrive')).toBe('Sign in to Acme WorkDrive');
    expect(signInTitle(plainT, '')).toBe('Sign in to WorkDrive');
    expect(signInTitle(plainT, undefined)).toBe('Sign in to WorkDrive');
  });
});

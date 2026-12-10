// Batch 4 (admin & dialogs): D26 editing a task keeps "no due date", D27 task / approval dates in the Settings
// time zone, D30 org Admins manage team members, D31 support-email fallback skips disabled admins, D33 the
// backup export's 'contents' step, D34 "Restore a folder to a date" with no team folders, D35 the "Send email"
// switch saves only itself, D36 Monitoring says when figures are stale, D39 blank sheet / deck on the Templates
// tabs, D40 the cleanup text per mode, and Remind's "just now" / "N minutes ago".
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import es from '../../src/i18n/es.js';
import fil from '../../src/i18n/fil.js';
import { t } from '../../src/i18n';
import { setTimeZone, toDateInput } from '../../src/utils/format';
import { initialTaskDue, endOfDay } from '../../src/components/dialogs/ProductivityDialogs.jsx';
import { canManageTeamMembers } from '../../src/components/dialogs/TeamDialogs.jsx';
import { exportProgress } from '../../src/backup/BackupPanel.jsx';
import { defaultRestoreTarget, cleanupWhen } from '../../src/views/AdminSecurity.jsx';
import { staleNote } from '../../src/views/MonitoringTab.jsx';
import { blankFor } from '../../src/views/TemplatesView.jsx';
import { remindWaitText } from '../../src/components/files/Workflow.jsx';

const SRC = join(__dirname, '../../src');
const src = (f) => readFileSync(join(SRC, f), 'utf8');

describe('D26: editing a task without a due date keeps it without one', () => {
  it('an existing task with no due date starts empty; a new task defaults to two days out', () => {
    const now = Date.UTC(2026, 11, 10, 12);
    expect(initialTaskDue({ id: 'x', due: null }, now)).toBe('');
    expect(initialTaskDue({ id: 'x' }, now)).toBe('');
    expect(initialTaskDue(null, now)).toBe(toDateInput(now + 2 * 86400000));
  });
  it('an empty date saves as no due date', () => {
    expect(endOfDay('')).toBeNull();
  });
});

describe('D27: task and approval due dates use the Settings time zone', () => {
  afterEach(() => setTimeZone(null));
  for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Manila', 'UTC']) {
    it(`a picked day survives save and reopen (${zone})`, () => {
      setTimeZone(zone);
      expect(toDateInput(endOfDay('2027-01-15'))).toBe('2027-01-15');
      expect(toDateInput(endOfDay('2027-03-01'))).toBe('2027-03-01');
    });
  }
  it('no longer parses dates in the browser time zone', () => {
    expect(src('components/dialogs/ProductivityDialogs.jsx')).not.toMatch(/T23:59:00/);
  });
});

describe('D30: organization admins manage team members', () => {
  const state = (role) => ({ meId: 'u1', users: [{ id: 'u1', role }] });
  it('team admins and organizers can, other members and outsiders can’t', () => {
    expect(canManageTeamMembers(state('Member'), 'admin')).toBe(true);
    expect(canManageTeamMembers(state('Member'), 'organizer')).toBe(true);
    expect(canManageTeamMembers(state('Member'), 'editor')).toBe(false);
    expect(canManageTeamMembers(state('Member'), null)).toBe(false);
  });
  it('an org Admin who isn’t in the team can', () => {
    expect(canManageTeamMembers(state('Admin'), null)).toBe(true);
  });
});

describe('D31: support-email fallback', () => {
  it('skips admins whose status is disabled (the real value)', () => {
    const code = src('components/dialogs/MiscDialogs.jsx');
    expect(code).toContain("u.status !== 'disabled'");
    expect(code).not.toContain("'deactivated'");
  });
});

describe('D33: backup export progress', () => {
  it('fetching contents isn’t "Done"', () => {
    const p = exportProgress(t, { phase: 'contents', done: 0, total: 3 });
    expect(p.label).toBe('Getting file contents… 0 of 3');
    expect(p.pct).toBeLessThan(100);
    expect(exportProgress(t, { phase: 'contents', done: 2, total: 3 }).label).not.toBe('Done');
  });
  it('only the finished .zip says Done', () => {
    expect(exportProgress(t, { phase: 'zip', done: 0, total: 1 }).label).toBe('Creating the .zip…');
    expect(exportProgress(t, { phase: 'zip', done: 1, total: 1 })).toEqual({ label: 'Done', pct: 100 });
    expect(exportProgress(t, { phase: 'files', done: 1, total: 2 }).label).toBe('Adding files… 1 of 2');
  });
});

describe('D34: "Restore a folder to a date" default', () => {
  it('prefers the sample team, then the first team', () => {
    expect(defaultRestoreTarget([{ id: 't1' }, { id: 't2' }], [])).toBe('space:t2');
    expect(defaultRestoreTarget([{ id: 't9' }], [{ id: 'f1' }])).toBe('space:t9');
  });
  it('without team folders: the first folder, or nothing (never space:undefined)', () => {
    expect(defaultRestoreTarget([], [{ id: 'f1' }, { id: 'f2' }])).toBe('folder:f1');
    expect(defaultRestoreTarget([], [])).toBe('');
  });
});

describe('D35: the "Send email" switch saves only the on/off setting', () => {
  it('sends just { disabled } and doesn’t reload the form', () => {
    const code = src('views/MailTab.jsx');
    expect(code).toContain('saveMailSettings({ disabled: !on })');
    expect(code).toContain('onChange={setSending}');
    expect(code).not.toMatch(/save\(\{ disabled/);
    const fn = code.slice(code.indexOf('const setSending'), code.indexOf('const clearPass'));
    expect(fn).not.toContain('load(');
    expect(fn).not.toContain('form');
  });
});

describe('D36: Monitoring says when a refresh failed', () => {
  it('names the error and when the figures are from', () => {
    const at = Date.UTC(2026, 11, 10, 9, 30);
    const s = staleNote(t, 'Network error', at);
    expect(s).toMatch(/^Couldn’t refresh \(Network error\)\. Showing figures from /);
    expect(s).toContain('2026');
  });
  it('shows the note while keeping the old figures', () => {
    expect(src('views/MonitoringTab.jsx')).toContain('{error && <div');
  });
});

describe('D39: Templates "blank" tile per tab', () => {
  it('blank sheet / deck / document', () => {
    expect(blankFor('Spreadsheets')).toEqual({ kind: 'xlsx', label: 'Blank spreadsheet' });
    expect(blankFor('Presentations')).toEqual({ kind: 'pptx', label: 'Blank presentation' });
    expect(blankFor('Documents').kind).toBe('docx');
    expect(blankFor('All').kind).toBe('docx');
  });
});

describe('D40: cleanup text per mode', () => {
  const lastRun = { at: Date.UTC(2026, 11, 1), target: '3 items' };
  it('server mode: the server runs it', () => {
    expect(cleanupWhen(t, true, null)).toBe('The server runs it automatically every 6 hours.');
    expect(cleanupWhen(t, true, lastRun)).toMatch(/^The server runs it automatically every 6 hours; last run .* \(3 items\)\.$/);
  });
  it('browser only: while WorkDrive is open', () => {
    expect(cleanupWhen(t, false, null)).toBe('Runs automatically while WorkDrive is open.');
  });
});

describe('Remind: when the last reminder went, and the wait', () => {
  const GAP = 10 * 60000;
  const now = Date.UTC(2026, 11, 10, 12);
  it('seconds later says "just now"', () => {
    expect(remindWaitText(t, now - 5000, GAP - 5000, now)).toBe('A reminder was sent just now. You can send another in 10 minutes.');
  });
  it('minutes later says how many', () => {
    expect(remindWaitText(t, now - 60000, GAP - 60000, now)).toBe('A reminder was sent 1 minute ago. You can send another in 9 minutes.');
    expect(remindWaitText(t, now - 7 * 60000, GAP - 7 * 60000, now)).toBe('A reminder was sent 7 minutes ago. You can send another in 3 minutes.');
    expect(remindWaitText(t, now - 9.5 * 60000, 30000, now)).toBe('A reminder was sent 9 minutes ago. You can send another in 1 minute.');
  });
});

describe('Batch 4 strings are translated', () => {
  const keys = [
    'Getting file contents… {done} of {total}', 'There are no folders to restore yet',
    'The server runs it automatically every 6 hours; last run {date} ({target}).', 'The server runs it automatically every 6 hours.',
    'Email turned on', 'Email turned off', 'Couldn’t refresh ({error}). Showing figures from {date}.',
    'A reminder was sent recently.', 'A reminder was sent just now.',
    '{n, plural, one {A reminder was sent # minute ago.} other {A reminder was sent # minutes ago.}}',
    '{n, plural, one {You can send another in # minute.} other {You can send another in # minutes.}}',
    'Blank spreadsheet', 'Blank presentation',
  ];
  it.each(keys)('%s', (k) => {
    expect(es[k]).toBeTruthy();
    expect(fil[k]).toBeTruthy();
  });
});

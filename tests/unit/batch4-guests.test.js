// Batch 4 (browser): guest expiry dates use the Settings time zone, "Resend invitation" works when email does, and
// the Admin Console says what the server really did about email.
import { describe, it, expect, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { endOfDay, defaultGuestExpiry, DAY } from '../../src/sharing/guests.js';
import { setTimeZone, toDateInput, formatDateTime } from '../../src/utils/format.js';

const src = (p) => readFileSync(join(__dirname, '../../src', p), 'utf8');

describe('guest expiry dates in the Settings time zone (D27)', () => {
  afterEach(() => setTimeZone(null));

  it('the end of a day is that day’s 23:59:59 where Settings says, whatever the browser’s zone', () => {
    for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Manila', 'America/New_York']) {
      setTimeZone(zone);
      const ts = Date.UTC(2026, 5, 15, 12, 0, 0);
      const end = endOfDay(ts);
      expect(toDateInput(end)).toBe(toDateInput(ts));
      expect(formatDateTime(end)).toMatch(/11:59/);
      expect(toDateInput(end + 1000)).not.toBe(toDateInput(ts)); // one second later is the next day there
    }
  });

  it('the default expiry lands on the day shown for “in N days”', () => {
    setTimeZone('Pacific/Kiritimati'); // UTC+14: far from any test machine's own zone
    const now = Date.UTC(2026, 0, 10, 20, 0, 0);
    const state = { org: { policies: { guestAccessDays: 30 } } };
    const exp = defaultGuestExpiry(state, now);
    expect(toDateInput(exp)).toBe(toDateInput(now + 30 * DAY));
    expect(exp).toBe(endOfDay(now + 30 * DAY));
    expect(defaultGuestExpiry({ org: { policies: { guestAccessDays: 0 } } }, now)).toBeNull();
  });

  it('the Guests tab counts days with the same end of day', () => {
    const s = src('sharing/GuestsTab.jsx');
    expect(s).not.toMatch(/setHours\(23, 59, 59/);
    expect(s).toMatch(/import \{[^}]*endOfDay[^}]*\} from '\.\/guests'/);
  });
});

describe('Resend invitation (D11)', () => {
  it('calls the server and only says it was sent once the server sent it', () => {
    const s = src('sharing/GuestsTab.jsx');
    expect(s).toMatch(/await serverApi\.resendWelcome\(u\.id\);\s*ui\.toast\(t\('Invitation sent to \{email\}'/);
    expect(s).toMatch(/catch \(e\) \{ ui\.toast\(e\.message/);
    // Offered when the server can email; disabled with the reason otherwise.
    expect(s).toMatch(/server && mailOn\s*\? \{ label: t\('Resend invitation'\), icon: Mail, onClick: \(\) => resend\(r\.user\) \}/);
    expect(s).toMatch(/disabled: true, hint: t\('Email isn’t set up, so invitations can’t be sent/);
    expect(src('data/storage/serverApi.js')).toMatch(/resendWelcome: \(userId\) => call\('POST', `\/api\/admin\/users\/\$\{encodeURIComponent\(userId\)\}\/welcome`/);
  });
});

describe('the Admin Console uses the real email status (D37)', () => {
  it('asks the server whether email works', () => {
    const g = src('sharing/guests.js');
    expect(g).toMatch(/fetch\('\/api\/health'/);
    expect(g).toMatch(/setOn\(!!j\.mail\)/);
  });
  it('Add user and Reset password follow the server', () => {
    const a = src('views/AdminView.jsx');
    expect(a).toMatch(/const r = await serverApi\.createUser\(/);
    expect(a).toMatch(/r\?\.welcomeEmail\s*\? t\('\{name\} was emailed a link to choose a password/);
    expect(a).toMatch(/mailOn \? t\('WorkDrive doesn’t email passwords/);
  });
  it('Import users reports who was emailed, per the server’s answer', () => {
    const s = src('users/ImportUsersDialog.jsx');
    expect(s).toMatch(/emailed: !!res\.welcomeEmail/);
    expect(s).toMatch(/result\.created\.every\(\(c\) => c\.emailed\)/);
    expect(s).toMatch(/mailOn \? t\('The invitation emails couldn’t be sent/);
  });
});

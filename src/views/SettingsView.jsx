import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useParams, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { User, SlidersHorizontal, Bell, Palette, Languages, Shield, HardDrive, Monitor, Moon, Sun, PanelLeft, Smartphone, Laptop, RotateCcw, DatabaseBackup } from 'lucide-react';
import { useDrive, useMe, currentSessionId } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { myUsage, myQuota, countsForMe, usageByCategory } from '../store/selectors';
import { formatSize, formatDate, formatDateTime } from '../utils/format';
import { getFileType } from '../utils/fileTypes';
import PageHeader from '../components/layout/PageHeader';
import { Avatar, Switch, ProgressBar } from '../components/common';
import { colourName } from '../components/dialogs/labels';
import { lazyNamed } from '../utils/lazy';
import LanguagePicker from '../i18n/LanguagePicker';
import { useT } from '../i18n';
import { auditDetails, deviceLabel } from '../utils/productivity';
import { THEMES } from '../data/themes';
import { checkPassword, changeOwnPassword, twoFactorOn } from '../store/account';
import { isServerMode, serverApi, serverMail } from '../data/storage';
import { newTotpSecret, verifyTotp, totpUri, groupSecret } from '../utils/totp';
import { qrSvg } from '../sharing/qr';
import { useUnsavedGuard } from '../utils/useUnsavedGuard';
import { featureAvailable } from '../components/common/availability';

const BackupPanel = lazyNamed(() => import('../backup/BackupPanel'));

/** Segmented control announced as a radio group. options: [[value, label]] */
function Seg({ label, value, options, onChange }) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className={value === v ? 'active' : ''} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

const TABS = [
  { id: 'profile', label: 'Profile', icon: User },
  { id: 'preferences', label: 'Preferences', icon: SlidersHorizontal },
  { id: 'notifications', label: 'Notifications', icon: Bell },
  { id: 'appearance', label: 'Appearance', icon: Palette },
  { id: 'language', label: 'Language & region', icon: Languages },
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'storage', label: 'Storage', icon: HardDrive },
  { id: 'backup', label: 'Backup & restore', icon: DatabaseBackup },
];

export function SettingRow({ title, desc, children }) {
  return (
    <div className="setting-row">
      <div className="setting-text"><div className="setting-title">{title}</div>{desc && <div className="setting-desc">{desc}</div>}</div>
      <div className="setting-control">{children}</div>
    </div>
  );
}

export function Section({ title, desc, children, actions }) {
  return (
    <section className="settings-card">
      <div className="settings-card-head"><div><h2>{title}</h2>{desc && <p>{desc}</p>}</div>{actions}</div>
      {children}
    </section>
  );
}

function Profile() {
  const { api } = useDrive();
  const me = useMe();
  const { toast } = useUI();
  const t = useT();
  const [form, setForm] = useState({ name: me.name, title: me.title || '', dept: me.dept || '', phone: me.phone || '', email: me.email });
  const dirty = ['name', 'title', 'dept', 'phone'].some((k) => form[k] !== (me[k] || ''));
  useUnsavedGuard(dirty, t('You have unsaved profile changes. Leave without saving?'));
  const save = (e) => { e.preventDefault(); if (!form.name.trim()) return; api.updateUser(me.id, { name: form.name.trim(), title: form.title, dept: form.dept, phone: form.phone }); toast(t('Profile updated'), { type: 'success' }); };
  const colors = ['#1686D9', '#D946EF', '#0EA5A4', '#16A34A', '#EA7A1A', '#6366F1', '#E5484D'];
  return (
    <Section title={t('Profile information')} desc={t('This is how teammates see you across the workspace.')}>
      <form className="form" onSubmit={save}>
        <div className="profile-edit">
          <Avatar user={me} size={64} />
          <div>
            <div className="field-label" id="avatar-colour-label">{t('Avatar colour')}</div>
            <div className="color-row" role="group" aria-labelledby="avatar-colour-label">{colors.map((c) => <button type="button" key={c} className={`color-dot ${me.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => api.updateUser(me.id, { color: c })} aria-label={colourName(c)} aria-pressed={me.color === c} />)}</div>
          </div>
        </div>
        <div className="form-grid">
          <label className="field"><span className="field-label">{t('Full name')}</span><input className={`input ${!form.name.trim() ? 'invalid' : ''}`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="field"><span className="field-label">{t('Email')}</span><input className="input" value={form.email} disabled /><span className="field-hint">{t('Managed by your organization admin.')}</span></label>
          <label className="field"><span className="field-label">{t('Job title')}</span><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
          <label className="field"><span className="field-label">{t('Department')}</span><input className="input" value={form.dept} onChange={(e) => setForm({ ...form, dept: e.target.value })} /></label>
          <label className="field"><span className="field-label">{t('Phone')}</span><input className="input" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} placeholder="+1 555 0100" /></label>
          <label className="field"><span className="field-label">{t('Role')}</span><input className="input" value={t(me.role)} disabled /></label>
        </div>
        <div className="btn-row end">
          <button type="button" className="btn btn-secondary" disabled={!dirty} onClick={() => setForm({ name: me.name, title: me.title || '', dept: me.dept || '', phone: me.phone || '', email: me.email })}>{t('Discard')}</button>
          <button className="btn btn-primary" disabled={!dirty || !form.name.trim()}>{t('Save changes')}</button>
        </div>
      </form>
    </Section>
  );
}

function Preferences() {
  const { state, api } = useDrive();
  const t = useT();
  const holds = (state.org.legalHolds || []).filter((h) => h.active).length; // reset would wipe held files
  const { toast, openDialog } = useUI();
  const s = state.settings;
  return (
    <Section title={t('Account preferences')} desc={t('Control how files and folders behave for you.')}>
      <SettingRow title={t('Default view')} desc={t('Layout used when opening folders.')}>
        <Seg label={t('Default view')} value={s.defaultView} options={[['list', t('List')], ['grid', t('Grid')]]} onChange={(v) => api.updateSettings({ defaultView: v })} />
      </SettingRow>
      <SettingRow title={t('Show details panel')} desc={t('Keep the information panel open on the right side.')}>
        <Switch checked={s.showDetailsPanel} onChange={(v) => api.updateSettings({ showDetailsPanel: v })} label={t('Show details panel')} />
      </SettingRow>
      <SettingRow title={t('Confirm before moving to Trash')} desc={t('Ask for confirmation every time you delete items.')}>
        <Switch checked={s.confirmDelete} onChange={(v) => api.updateSettings({ confirmDelete: v })} label={t('Confirm before moving to Trash')} />
      </SettingRow>
      <SettingRow title={t('Collapse sidebar')} desc={t('Show only icons in the navigation sidebar.')}>
        <Switch checked={s.sidebarCollapsed} onChange={(v) => api.updateSettings({ sidebarCollapsed: v })} label={t('Collapse sidebar')} />
      </SettingRow>
      {/* On a server, reading text out of pictures means downloading them to this browser first: opt in (src/search/Indexer.jsx). */}
      {isServerMode() && state.org.policies.ocr !== false && (
        <SettingRow title={t('Search text inside images and scanned PDFs')} desc={t('Reads the text in pictures and scans (OCR) so search can find it. Uses more data, because those files are downloaded to this browser to be read.')}>
          <Switch checked={s.indexOcr === true} onChange={(v) => api.updateSettings({ indexOcr: v })} label={t('Search text inside images and scanned PDFs')} />
        </SettingRow>
      )}
      {featureAvailable('demoReset') && <SettingRow title={t('Reset demo data')} desc={holds ? t('{n, plural, one {Not available while # legal hold is active (Admin Console → Data retention).} other {Not available while # legal holds are active (Admin Console → Data retention).}}', { n: holds }) : t('Restore the original sample files, teams and settings.')}>
        <button className="btn btn-danger-outline" disabled={!!holds} onClick={() => openDialog('confirm', {
          title: t('Reset demo data?'), message: t('All files, teams and settings go back to the original samples. Your changes will be lost.'),
          confirmLabel: t('Reset demo data'), danger: true,
          onConfirm: () => { if (api.reset()) toast(t('Demo data restored'), { type: 'success' }); else toast(t('Release active legal holds before resetting'), { type: 'error' }); },
        })}><RotateCcw size={15} /> {t('Reset')}</button>
      </SettingRow>}
    </Section>
  );
}

function Notifications() {
  const { state, api } = useDrive();
  const { toast } = useUI();
  const t = useT();
  const n = state.settings.notifications;
  const set = (k) => (v) => api.updateSettings({ notifications: { ...n, [k]: v } });
  const email = featureAvailable('emailNotices');
  const server = isServerMode();
  return (
    <>
      <Section title={t('Delivery')} desc={email ? t('Choose where you receive notifications.') : t('Notifications appear in WorkDrive (the bell at the top). Choose how you’re alerted while it’s open.')}>
        {/* The server emails shares, mentions and approvals only when an admin has set up email (Admin Console → Email). */}
        {(email || serverMail()) && <SettingRow title={t('Email notifications')} desc={t('Get a message in your inbox.')}><Switch checked={n.email} onChange={set('email')} label={t('Email notifications')} /></SettingRow>}
        <SettingRow title={t('Desktop notifications')} desc={t('Show browser notifications while the app is open.')}>
          <Switch checked={n.desktop && typeof Notification !== 'undefined' && Notification.permission === 'granted'} onChange={async (v) => {
            if (v) {
              let perm = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
              if (perm === 'default') { try { perm = await Notification.requestPermission(); } catch { /* noop */ } }
              if (perm !== 'granted') {
                toast(perm === 'unsupported' ? t('This browser doesn’t support desktop notifications') : t('Desktop notifications are blocked. Allow them in your browser’s site settings, then try again.'), { type: 'warning' });
                return;
              }
            }
            set('desktop')(v);
          }} label={t('Desktop notifications')} />
        </SettingRow>
        <SettingRow title={t('Pop-up alerts')} desc={t('Show a short message in the corner when something new arrives.')}><Switch checked={n.popups !== false} onChange={set('popups')} label={t('Pop-up alerts')} /></SettingRow>
        {email && <SettingRow title={t('Weekly digest')} desc={t('A summary of activity in your team folders every Monday.')}><Switch checked={n.weeklyDigest} onChange={set('weeklyDigest')} label={t('Weekly digest')} /></SettingRow>}
      </Section>
      {!isServerMode() && <Section title={t('Live activity')} desc={t('Teammates comment, share, upload and assign tasks on your workspace every minute or two, and you\'re notified as it happens (demo).')}>
        <SettingRow title={t('Live teammate activity')}><Switch checked={n.live === true} onChange={set('live')} label={t('Live teammate activity')} /></SettingRow>
        <SettingRow title={t('Try it now')} desc={t('Have a teammate do something right away.')}>
          <button className="btn btn-secondary btn-sm" onClick={() => api.simulateActivity()}>{t('Simulate activity')}</button>
        </SettingRow>
      </Section>}
      <Section title={t('Activity')} desc={t('Pick which events notify you.')}>
        <SettingRow title={t('Someone shares a file with me')}><Switch checked={n.shares} onChange={set('shares')} label={t('Someone shares a file with me')} /></SettingRow>
        <SettingRow title={t('Comments and mentions')}><Switch checked={n.comments} onChange={set('comments')} label={t('Comments and mentions')} /></SettingRow>
        {/* The server doesn't send upload notifications yet. */}
        {!server && <SettingRow title={t('Uploads to my team folders')}><Switch checked={n.uploads} onChange={set('uploads')} label={t('Uploads to my team folders')} /></SettingRow>}
        <SettingRow title={t('Team membership changes')}><Switch checked={n.teamChanges} onChange={set('teamChanges')} label={t('Team membership changes')} /></SettingRow>
      </Section>
    </>
  );
}

function Appearance() {
  const { state, api } = useDrive();
  const t = useT();
  const s = state.settings;
  const icons = { default: PanelLeft, light: Sun, dark: Moon, system: Monitor };
  const themes = THEMES.map((th) => ({ ...th, label: t(th.label), desc: t(th.desc), icon: icons[th.id] }));
  return (
    <Section title={t('Appearance')} desc={t('Customize how the workspace looks on this device.')}>
      <div className="theme-cards">
        {themes.map((th) => (
          <button key={th.id} className={`theme-card ${s.theme === th.id ? 'active' : ''}`} onClick={() => api.updateSettings({ theme: th.id })} aria-pressed={s.theme === th.id}>
            <span className={`theme-swatch ${th.id}`}><span /><span /><span /></span>
            <span className="theme-label"><th.icon size={15} /> {th.label}</span>
            <span className="theme-desc muted">{th.desc}</span>
          </button>
        ))}
      </div>
      <SettingRow title={t('Density')} desc={t('Compact mode fits more rows on screen.')}>
        <Seg label={t('Density')} value={s.density} options={[['comfortable', t('Comfortable')], ['compact', t('Compact')]]} onChange={(v) => api.updateSettings({ density: v })} />
      </SettingRow>
    </Section>
  );
}

/** Every time zone the browser knows, the device's zone first, then UTC; the saved zone is always listed. */
export function timeZoneList(saved, query = '') {
  const device = Intl.DateTimeFormat().resolvedOptions().timeZone;
  let all = [];
  try { all = Intl.supportedValuesOf('timeZone'); } catch { /* older browsers: the short list below */ }
  if (!all.length) all = ['America/New_York', 'Europe/London', 'Asia/Manila', 'Asia/Kolkata', 'Asia/Tokyo'];
  const list = [device, 'UTC', ...all].filter((z, i, a) => z && a.indexOf(z) === i);
  const q = query.trim().toLowerCase().replace(/\s+/g, '_');
  const shown = q ? list.filter((z) => z.toLowerCase().includes(q)) : list;
  return saved && !shown.includes(saved) ? [saved, ...shown] : shown;
}

function TimeZonePicker({ value, onChange }) {
  const t = useT();
  const [query, setQuery] = useState('');
  const current = value || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const zones = timeZoneList(current, query);
  return (
    <div className="tz-picker">
      <input type="search" className="input" aria-label={t('Search time zones')} placeholder={t('Search time zones')} value={query} onChange={(e) => setQuery(e.target.value)} />
      <select className="select" aria-label={t('Time zone')} value={current} onChange={(e) => onChange(e.target.value)}>
        {zones.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
      </select>
    </div>
  );
}

function Language() {
  const { state, api } = useDrive();
  const { toast } = useUI();
  const t = useT();
  return (
    <Section title={t('Language & region')} desc={t('Display language and formatting preferences.')}>
      <SettingRow title={t('Display language')} desc={t('The app is shown in this language. Some tools in the document, spreadsheet and presentation editors are still in English.')}>
        <LanguagePicker />
      </SettingRow>
      <SettingRow title={t('Time zone')} desc={t('Used for dates and activity timestamps.')}>
        <TimeZonePicker value={state.settings.timeZone} onChange={(zone) => { api.updateSettings({ timeZone: zone }); toast(t('Time zone set to {zone}', { zone }), { type: 'success' }); }} />
      </SettingRow>
      <SettingRow title={t('Date format')} desc={t('How dates appear in file lists.')}>
        <Seg label={t('Date format')} value={state.settings.dateFormat} options={[['relative', t('Relative')], ['absolute', t('Absolute')]]} onChange={(v) => api.updateSettings({ dateFormat: v })} />
      </SettingRow>
    </Section>
  );
}

function Security() {
  const { state, api } = useDrive();
  const { toast } = useUI();
  const t = useT();
  const sec = state.settings.security;
  const [pw, setPw] = useState({ cur: '', next: '', confirm: '' });
  const sid = currentSessionId();
  const sessions = (state.sessions || []).filter((s) => s.userId === state.meId && !s.endedAt)
    .map((s) => ({ ...s, current: s.id === sid, icon: /iOS|Android/.test(s.device) ? Smartphone : Laptop }))
    .sort((a, b) => Number(b.current) - Number(a.current) || b.lastActive - a.lastActive);
  const recent = state.audit.filter((a) => a.actorId === state.meId && /^Signed (in|out)$|^Session ended$|^Signed out everywhere$/.test(a.action)).slice(0, 6);
  const strength = pw.next.length >= 12 && /[A-Z]/.test(pw.next) && /\d/.test(pw.next) ? 'strong' : pw.next.length >= 8 ? 'fair' : pw.next ? 'weak' : '';
  const err = pw.confirm && pw.next !== pw.confirm ? t('Passwords do not match') : null;
  const pwProblem = !pw.cur ? t('Enter your current password') : pw.next.length < 8 ? t('New password must be at least 8 characters') : pw.next !== pw.confirm ? t('Confirm the new password') : pw.next === pw.cur ? t('Choose a password different from the current one') : null;
  const [pwError, setPwError] = useState('');
  const [pwBusy, setPwBusy] = useState(false);
  const changePassword = async (e) => {
    e.preventDefault();
    if (pwProblem || pwBusy) return;
    setPwBusy(true);
    if (isServerMode()) {
      // The server checks the current password, saves the new one and signs out your other devices.
      try { await changeOwnPassword(state, pw.cur, pw.next); } catch (err) { setPwBusy(false); setPwError(err.message); return; }
      setPwBusy(false); setPwError('');
      toast(t('Password changed. Your other devices were signed out.'), { type: 'success' });
      setPw({ cur: '', next: '', confirm: '' });
      return;
    }
    const ok = await checkPassword(state, pw.cur);
    if (!ok) { setPwBusy(false); setPwError(t('Your current password is wrong')); api.logEvent('Password change failed', 'Account', 'Wrong current password'); return; }
    api.updateSettings(await changeOwnPassword(state, pw.cur, pw.next));
    setPwBusy(false); setPwError('');
    toast(t('Password changed. Use it the next time you sign in.'), { type: 'success' });
    setPw({ cur: '', next: '', confirm: '' });
    api.logEvent('Password changed', 'Account');
  };
  // Two-factor: a real authenticator-app secret (TOTP). It's only turned on after a correct code from the app.
  const [params, setParams] = useSearchParams();
  const required = !!state.org.policies.twoFactor;
  const [enrol, setEnrol] = useState(null); // null | { secret, code, error }
  const [disabling, setDisabling] = useState(null); // null | { code, error }
  const startEnrol = () => setEnrol({ secret: newTotpSecret(), code: '', password: '', error: '' });
  // Arriving from sign-in because the organization requires 2FA: start the setup straight away.
  useEffect(() => { if (params.get('setup') === '2fa' && !twoFactorOn(state) && !enrol) startEnrol(); }, [params]); // eslint-disable-line react-hooks/exhaustive-deps
  const digitsOk = /^\d{6}$/.test(enrol?.code || '');
  // On a server, turning 2FA on also needs the account password (so a borrowed session can't take over sign-in).
  const codeOk = digitsOk && (!isServerMode() || !!enrol?.password);
  const me = state.users.find((u) => u.id === state.meId);
  const finishEnrol = async (e) => {
    e.preventDefault();
    if (!codeOk) return;
    if (!(await verifyTotp(enrol.secret, enrol.code))) { setEnrol({ ...enrol, code: '', error: t('That code isn’t right. Make sure your phone’s clock is correct and try the newest code.') }); return; }
    // On the server, two-factor sign-in changes only with a code the server checks itself.
    if (isServerMode()) {
      try { await serverApi.twoFactor({ action: 'enable', secret: enrol.secret, code: enrol.code, password: enrol.password }); } catch (er) {
        const badPw = er.data?.code === 'wrong_password';
        setEnrol({ ...enrol, code: '', password: badPw ? '' : enrol.password, error: badPw ? t('That password isn’t right') : er.message });
        return;
      }
    } else api.updateSettings({ security: { ...sec, twoFactor: true, totpSecret: enrol.secret, twoFactorSince: Date.now() } });
    setEnrol(null);
    if (params.get('setup')) setParams({}, { replace: true });
    toast(t('Two-factor authentication is on. You’ll be asked for a code each time you sign in.'), { type: 'success' });
    if (!isServerMode()) api.logEvent('Two-factor authentication enabled', 'Account'); // the server records it itself
  };
  const finishDisable = async (e) => {
    e.preventDefault();
    // On a server the browser doesn't have the secret: the server checks the code.
    if (!isServerMode() && !(await verifyTotp(sec.totpSecret, disabling.code))) { setDisabling({ code: '', error: t('That code isn’t right') }); return; }
    if (isServerMode()) {
      try { await serverApi.twoFactor({ action: 'disable', code: disabling.code }); } catch (er) { setDisabling({ code: '', error: er.message }); return; }
    } else api.updateSettings({ security: { ...sec, twoFactor: false, totpSecret: null } });
    setDisabling(null);
    toast(t('Two-factor authentication turned off'), { type: 'warning' });
    if (!isServerMode()) api.logEvent('Two-factor authentication disabled', 'Account'); // the server records it itself
  };
  return (
    <>
      <Section title={t('Password')} desc={t('Use at least 8 characters with a mix of letters and numbers.')}>
        <form className="form narrow" onSubmit={changePassword}>
          <label className="field"><span className="field-label">{t('Current password')}</span><input type="password" className="input" value={pw.cur} onChange={(e) => { setPw({ ...pw, cur: e.target.value }); setPwError(''); }} autoComplete="current-password" /></label>
          <label className="field"><span className="field-label">{t('New password')}</span><input type="password" className="input" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" />
            {strength && <span className={`strength ${strength}`}><span /> {strength === 'strong' ? t('Strong') : strength === 'fair' ? t('Fair') : t('Too weak')}</span>}</label>
          <label className="field"><span className="field-label">{t('Confirm new password')}</span><input type="password" className={`input ${err ? 'invalid' : ''}`} value={pw.confirm} onChange={(e) => setPw({ ...pw, confirm: e.target.value })} autoComplete="new-password" />{err && <span className="field-error">{err}</span>}</label>
          <div className="btn-row">
            <button className="btn btn-primary" disabled={!!pwProblem || pwBusy} aria-describedby={pwProblem ? 'pw-hint' : undefined}>{t('Change password')}</button>
            {pwProblem && (pw.cur || pw.next || pw.confirm) && <span className="muted small" id="pw-hint">{pwProblem}</span>}
            {pwError && <span className="field-error" role="alert">{pwError}</span>}
          </div>
        </form>
      </Section>
      <Section title={t('Sign-in security')}>
        {/* The switch shows what's really on: while setting up it stays off and the text says what's left to do. */}
        <SettingRow title={t('Two-factor authentication')} desc={enrol ? t('Setting up: it isn’t on until you enter a code from the app below.') : t('Require a verification code from your authenticator app.')}>
          <Switch checked={twoFactorOn(state)} disabled={required && twoFactorOn(state)} onChange={(v) => {
            if (v) { if (!enrol) startEnrol(); return; }
            if (enrol) { setEnrol(null); return; }
            setDisabling({ code: '', error: '' });
          }} label={t('Two-factor authentication')} />
        </SettingRow>
        {required && !twoFactorOn(state) && !enrol && <div className="banner warning" role="alert">{t('Your organization requires two-factor authentication. Turn it on to keep using WorkDrive.')}</div>}
        {required && twoFactorOn(state) && <p className="muted small">{t('Required by your organization, so it can’t be turned off.')}</p>}
        {disabling && (
          <form className="twofa-enrol" onSubmit={finishDisable} aria-label={t('Turn off two-factor authentication')}>
            <label className="field"><span className="field-label">{t('To turn it off, enter a code from your authenticator app')}</span>
              <input className="input twofa-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={disabling.code}
                onChange={(e) => setDisabling({ code: e.target.value.replace(/\D/g, '').slice(0, 6), error: '' })} placeholder="123456" />
              {disabling.error && <span className="field-error">{disabling.error}</span>}
            </label>
            <div className="btn-row">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDisabling(null)}>{t('Cancel')}</button>
              <button className="btn btn-danger btn-sm" disabled={disabling.code.length !== 6}>{t('Turn off')}</button>
            </div>
          </form>
        )}
        {enrol && (
          <form className="twofa-enrol" onSubmit={finishEnrol} aria-label={t('Set up two-factor authentication')}>
            <ol className="twofa-steps">
              <li>{t('In your authenticator app (Google Authenticator, Microsoft Authenticator, …) add an account by scanning this code:')}
                <img className="twofa-qr" alt={t('QR code for your authenticator app')} src={`data:image/svg+xml;utf8,${encodeURIComponent(qrSvg(totpUri(enrol.secret, me?.email || 'account', 'WorkDrive')))}`} />
                <span className="muted small">{t('Can’t scan it? Enter this key instead:')}</span>
                <code className="twofa-key">{groupSecret(enrol.secret)}</code></li>
              <li>
                <label className="field"><span className="field-label">{t('Enter the 6-digit code from the app')}</span>
                  <input className="input twofa-code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus
                    value={enrol.code} onChange={(e) => setEnrol({ ...enrol, code: e.target.value.replace(/\D/g, '').slice(0, 6), error: '' })} placeholder="123456" />
                  {enrol.error && <span className="field-error">{enrol.error}</span>}
                </label>
              </li>
              {isServerMode() && (
                <li>
                  <label className="field"><span className="field-label">{t('Your password')}</span>
                    <input type="password" className="input" autoComplete="current-password" value={enrol.password} onChange={(e) => setEnrol({ ...enrol, password: e.target.value, error: '' })} />
                  </label>
                </li>
              )}
            </ol>
            <div className="btn-row">
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEnrol(null)}>{t('Cancel')}</button>
              <button className="btn btn-primary btn-sm" disabled={!codeOk}>{t('Verify and turn on')}</button>
              {!codeOk && <span className="muted small">{digitsOk ? t('Enter your password') : t('Enter all 6 digits')}</span>}
            </div>
          </form>
        )}
        {featureAvailable('emailNotices') && <SettingRow title={t('New sign-in alerts')} desc={t('Email me when my account is accessed from a new device.')}>
          <Switch checked={sec.loginAlerts} onChange={(v) => api.updateSettings({ security: { ...sec, loginAlerts: v } })} label={t('New sign-in alerts')} />
        </SettingRow>}
      </Section>
      <Section title={t('Active sessions')} desc={t("Devices currently signed in to your account. Sign out any you don't recognise, then change your password.")}
        actions={sessions.length > 1 && <button className="btn btn-secondary btn-sm" onClick={() => { const n = api.endUserSessions(state.meId, sid); toast(t('Signed out of {n, plural, one {# other session} other {# other sessions}}', { n }), { type: 'success' }); }}>{t('Sign out all others')}</button>}>
        <div className="session-list">
          {sessions.map((s) => (
            <div key={s.id} className="access-row big">
              <span className="notif-sys"><s.icon size={16} /></span>
              <div className="grow min0">
                <div className="strong">{deviceLabel(t, s.device)} {s.current && <span className="pill pill-green">{t('This device')}</span>}</div>
                <div className="muted small">{[s.location, s.ip, t('signed in {date}', { date: formatDate(s.startedAt) }), s.current ? t('active now') : t('last active {date}', { date: formatDate(s.lastActive) })].filter(Boolean).join(' · ')}</div>
              </div>
              {s.current
                ? <button className="btn btn-secondary btn-sm" onClick={() => api.signOut()}>{t('Sign out')}</button>
                : <button className="btn btn-secondary btn-sm" onClick={() => { api.endSession(s.id, 'Signed out by the account owner'); toast(t('Signed out {device}', { device: deviceLabel(t, s.device) }), { type: 'success' }); }}>{t('Sign out')}</button>}
            </div>
          ))}
        </div>
        {recent.length > 0 && (
          <div className="recent-signins">
            <div className="setting-title">{t('Recent sign-in activity')}</div>
            {recent.map((a) => <div key={a.id} className="muted small">{formatDateTime(a.at)} · {t(a.action)}{a.details ? ` · ${auditDetails(t, a.details)}` : ''}</div>)}
          </div>
        )}
      </Section>
    </>
  );
}

export function StorageBreakdown({ filter, total, quota }) {
  const { state } = useDrive();
  const t = useT();
  const byExt = usageByCategory(state, filter);
  const groups = {};
  for (const [ext, size] of Object.entries(byExt)) {
    const ft = getFileType(ext);
    const key = ft.category;
    groups[key] = groups[key] || { size: 0, color: ft.color, label: { document: t('Documents'), spreadsheet: t('Spreadsheets'), presentation: t('Presentations'), pdf: t('PDFs'), image: t('Images'), video: t('Videos'), archive: t('Archives'), text: t('Text'), other: t('Other') }[key] || key };
    groups[key].size += size;
  }
  const list = Object.values(groups).sort((a, b) => b.size - a.size);
  return (
    <div className="storage-breakdown">
      <div className="stack-bar">{list.map((g) => <span key={g.label} style={{ width: `${(g.size / quota) * 100}%`, background: g.color }} title={`${g.label}: ${formatSize(g.size)}`} />)}</div>
      <div className="legend">
        {list.map((g) => <div key={g.label} className="legend-item"><span className="legend-dot" style={{ background: g.color }} />{g.label}<span className="muted">{formatSize(g.size)}</span></div>)}
        <div className="legend-item"><span className="legend-dot" style={{ background: 'var(--border)' }} />{t('Free')}<span className="muted">{formatSize(Math.max(0, quota - total))}</span></div>
      </div>
    </div>
  );
}

function Backup() {
  const t = useT();
  return <Suspense fallback={<div className="muted small">{t('Loading…')}</div>}><BackupPanel /></Suspense>;
}

function Storage() {
  const { state } = useDrive();
  const t = useT();
  const navigate = useNavigate();
  const used = myUsage(state);
  // The figure the server counts the quota with (see myUsage): my own files outside team folders, wherever they are.
  const quota = myQuota(state);
  const hasQuota = quota > 0;
  const scale = hasQuota ? quota : Math.max(1, used);
  const mine = (i) => countsForMe(state, i);
  const trash = Object.values(state.items).filter((i) => i.trashed && mine(i)).reduce((s, i) => s + i.size, 0);
  const largest = useMemo(() => Object.values(state.items).filter((i) => mine(i) && !i.trashed).sort((a, b) => b.size - a.size).slice(0, 5), [state.items, state.meId]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Section title={t('Storage usage')} desc={hasQuota ? t('{used} of {quota} used', { used: formatSize(used), quota: formatSize(quota) }) : t('{used} used', { used: formatSize(used) })}>
        {hasQuota && <div className="big-meter"><ProgressBar value={Math.min(100, (used / quota) * 100)} tone={used / quota > 0.9 ? 'danger' : ''} /><span>{Math.round((used / quota) * 100)}%</span></div>}
        <StorageBreakdown filter={mine} total={used} quota={scale} />
      </Section>
      <Section title={t('Free up space')}>
        <SettingRow title={isServerMode() ? t('Backups') : t('Browser storage and backups')} desc={isServerMode() ? t('Export a copy of your workspace.') : t('See how much space this browser allows, keep your data from being cleared, and export a backup.')}>
          <button className="btn btn-secondary btn-sm" onClick={() => navigate('/settings/backup')}>{t('Backup & restore')}</button>
        </SettingRow>
        <SettingRow title={t('Trash')} desc={t('{size} in Trash still counts toward your storage.', { size: formatSize(trash) })}><button className="btn btn-secondary btn-sm" onClick={() => navigate('/trash')}>{t('Review Trash')}</button></SettingRow>
        <div className="largest">
          <div className="setting-title">{t('Largest files')}</div>
          {largest.length
            ? largest.map((f) => <div key={f.id} className="access-row"><span className="grow truncate">{f.name}</span><span className="muted small">{formatSize(f.size)}</span></div>)
            : <p className="muted small">{t('No files yet')}</p>}
        </div>
      </Section>
    </>
  );
}

/** Phones: the section tabs are one sideways strip; bring the open section's tab into view. */
export function scrollActiveTab(nav) {
  if (!nav || typeof window === 'undefined' || !window.matchMedia?.('(max-width: 720px)').matches) return;
  const a = nav.querySelector('.settings-link.active');
  if (!a) return;
  nav.scrollLeft += a.getBoundingClientRect().left - nav.getBoundingClientRect().left - (nav.clientWidth - a.offsetWidth) / 2;
}

export default function SettingsView() {
  const { tab = 'profile' } = useParams();
  const t = useT();
  const navRef = useRef(null);
  useEffect(() => { scrollActiveTab(navRef.current); }, [tab]);
  if (!TABS.find((x) => x.id === tab)) return <Navigate to="/settings/profile" replace />;
  const Panel = { profile: Profile, preferences: Preferences, notifications: Notifications, appearance: Appearance, language: Language, security: Security, storage: Storage, backup: Backup }[tab];
  return (
    <div className="page">
      <PageHeader title={t('Settings')} subtitle={t('Manage your personal account and preferences.')} />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('Settings sections')} ref={navRef}>
          {TABS.map((x) => <NavLink key={x.id} to={`/settings/${x.id}`} className={({ isActive }) => `settings-link ${isActive ? 'active' : ''}`}><x.icon size={16} /> {t(x.label)}</NavLink>)}
        </nav>
        <div className="settings-content"><Panel /></div>
      </div>
    </div>
  );
}

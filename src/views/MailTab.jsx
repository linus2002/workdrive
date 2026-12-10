import { useEffect, useState } from 'react';
import { Mail, Send, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { serverApi } from '../data/storage';
import { useUI } from '../store/UIContext';
import { useMe } from '../store/DriveStore';
import { formatDateTime } from '../utils/format';
import { EmptyState, Switch } from '../components/common';
import { Section, SettingRow } from './SettingsView';
import { useT } from '../i18n';

const FIELDS = ['host', 'port', 'secure', 'user', 'from', 'publicUrl'];

/**
 * Admin Console → Email (server only): the SMTP server WorkDrive sends through. Values set here override the
 * server's SMTP_* settings; an empty field uses the server's value. The password is never shown, only replaced.
 */
export default function MailTab() {
  const t = useT();
  const me = useMe();
  const { toast } = useUI();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const [testTo, setTestTo] = useState(me?.email || '');
  const [testing, setTesting] = useState(false);
  const [formError, setFormError] = useState('');

  const load = (d) => {
    setData(d);
    // The form shows only what an admin set here; the server's own values are placeholders.
    setForm(Object.fromEntries(FIELDS.map((f) => [f, d.settings.fields[f].source === 'admin' ? d.settings.fields[f].value : ''])));
    setPass('');
  };
  useEffect(() => { serverApi.mailSettings().then(load, (e) => setError(e.message)); }, []);

  if (error) return <Section title={t('Email')}><EmptyState compact icon={AlertTriangle} title={t('Couldn’t load the email settings')} text={error} /></Section>;
  if (!data || !form) return <Section title={t('Email')}><p className="muted">{t('Loading…')}</p></Section>;
  const s = data.settings;
  const st = data.stats;
  const env = (f) => (s.fields[f].source === 'env' ? s.fields[f].value : '');

  const save = async (extra = {}) => {
    setBusy(true); setFormError('');
    try {
      const body = { ...form, ...extra };
      if (pass) body.pass = pass;
      load(await serverApi.saveMailSettings(body));
      toast(t('Email settings saved'), { type: 'success' });
    } catch (e) { setFormError(e.message); }
    setBusy(false);
  };
  // The on/off switch saves only that setting: unsaved edits in the form below stay as typed (and unsaved).
  const setSending = async (on) => {
    setBusy(true); setFormError('');
    try {
      const d = await serverApi.saveMailSettings({ disabled: !on });
      setData(d);
      toast(on ? t('Email turned on') : t('Email turned off'), { type: 'success' });
    } catch (e) { setFormError(e.message); }
    setBusy(false);
  };
  const clearPass = async () => {
    setBusy(true);
    try { load(await serverApi.saveMailSettings({ pass: '' })); toast(t('Password removed'), { type: 'success' }); } catch (e) { setFormError(e.message); }
    setBusy(false);
  };
  const sendTest = async () => {
    setTesting(true);
    try { await serverApi.testMail(testTo.trim()); toast(t('Test email sent to {email}', { email: testTo.trim() }), { type: 'success' }); }
    catch (e) { toast(e.message, { type: 'error', duration: 12000 }); }
    setTesting(false);
  };
  const field = (f, label, props = {}) => (
    <label className="field">
      <span className="field-label">{label}</span>
      <input className="input" value={form[f]} placeholder={env(f) || props.placeholder || ''} onChange={(e) => { setForm({ ...form, [f]: e.target.value }); setFormError(''); }} {...props} />
    </label>
  );

  return (
    <>
      <Section title={t('Email')} desc={t('WorkDrive emails password resets, new accounts, shares, mentions, approvals and alerts through your mail provider (SMTP). Fields left empty use the server’s settings (SMTP_HOST, SMTP_PORT…).')}>
        <SettingRow title={t('Status')} desc={!s.enabled ? (s.disabled ? t('Turned off here.') : t('Set a server and a sender address to turn email on.')) : !s.linkBase ? t('Set the WorkDrive address so emails can link back (needed for password resets).') : null}>
          <span className={s.enabled && s.linkBase ? '' : 'field-error'} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {s.enabled && s.linkBase ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
            {s.enabled ? t('On') : t('Off')}
          </span>
        </SettingRow>
        <SettingRow title={t('Send email')} desc={t('Turn off to stop all email without losing the settings.')}>
          <Switch checked={!s.disabled} onChange={setSending} label={t('Send email')} disabled={busy} />
        </SettingRow>
        <form className="form" style={{ padding: '4px 0 8px' }} onSubmit={(e) => { e.preventDefault(); save(); }}>
          <div className="form-grid">
            {field('host', t('SMTP server'), { placeholder: 'smtp.example.com', autoComplete: 'off' })}
            {field('port', t('Port'), { placeholder: '587', inputMode: 'numeric' })}
          </div>
          <div className="form-grid">
            <label className="field">
              <span className="field-label">{t('Encryption')}</span>
              <select className="select full" value={form.secure} onChange={(e) => setForm({ ...form, secure: e.target.value })}>
                <option value="">{env('secure') ? t('Server setting ({value})', { value: env('secure') }) : t('Automatic (TLS on port 465, otherwise STARTTLS)')}</option>
                <option value="starttls">{t('STARTTLS (port 587)')}</option>
                <option value="tls">{t('TLS (port 465)')}</option>
                <option value="none">{t('None (trusted relay only)')}</option>
              </select>
            </label>
            {field('from', t('Sender'), { placeholder: 'WorkDrive <drive@example.com>' })}
          </div>
          <div className="form-grid">
            {field('user', t('User name'), { autoComplete: 'off' })}
            <label className="field">
              <span className="field-label">{t('Password')}</span>
              <input className="input" type="password" autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)}
                placeholder={s.pass.set ? t('Saved (type to replace)') : t('Not set')} />
            </label>
          </div>
          {field('publicUrl', t('WorkDrive address (for links in emails)'), { placeholder: env('publicUrl') || window.location.origin })}
          {formError && <span className="field-error" role="alert">{formError}</span>}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? t('Saving…') : t('Save')}</button>
            {!form.publicUrl && !env('publicUrl') && <button type="button" className="btn btn-secondary" onClick={() => setForm({ ...form, publicUrl: window.location.origin })}>{t('Use this address')}</button>}
            {s.pass.source === 'admin' && <button type="button" className="btn btn-secondary" onClick={clearPass} disabled={busy}>{t('Remove saved password')}</button>}
          </div>
        </form>
      </Section>
      <Section title={t('Send a test email')} desc={t('Uses the saved settings. Save your changes first.')}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input className="input" type="email" style={{ maxWidth: 320 }} value={testTo} onChange={(e) => setTestTo(e.target.value)} aria-label={t('Send the test to')} />
          <button className="btn btn-secondary" onClick={sendTest} disabled={testing || !s.enabled || !testTo.trim()}><Send size={15} /> {testing ? t('Sending…') : t('Send test email')}</button>
        </div>
      </Section>
      <Section title={t('Outgoing email')} desc={t('Messages wait in a queue and are tried again for up to a day when the mail server doesn’t answer.')}>
        <SettingRow title={t('Waiting to be sent')}><span>{st.pending}{st.retrying ? ` · ${t('{n} being retried', { n: st.retrying })}` : ''}</span></SettingRow>
        <SettingRow title={t('Sent in the last 24 hours')}><span>{st.sent24h}</span></SettingRow>
        <SettingRow title={t('Failed in the last 24 hours')}><span className={st.failed24h ? 'field-error' : ''}>{st.failed24h}</span></SettingRow>
        {st.lastError && <SettingRow title={t('Last error')} desc={formatDateTime(st.lastError.at)}><span className="small mono" style={{ wordBreak: 'break-word' }}>{st.lastError.message}</span></SettingRow>}
        {!s.enabled && !st.pending && <EmptyState compact icon={Mail} title={t('Email is off')} text={t('Without email, “Forgot password” tells people to ask an admin.')} />}
      </Section>
    </>
  );
}

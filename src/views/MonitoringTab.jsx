import { useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, RefreshCw } from 'lucide-react';
import { serverApi } from '../data/storage';
import { formatSize, formatDateTime } from '../utils/format';
import { EmptyState, ProgressBar } from '../components/common';
import { Section, SettingRow } from './SettingsView';
import { useT } from '../i18n';

const duration = (sec, t) => {
  const d = Math.floor(sec / 86400); const h = Math.floor((sec % 86400) / 3600); const m = Math.floor((sec % 3600) / 60);
  return d ? t('{d} d {h} h', { d, h }) : h ? t('{h} h {m} min', { h, m }) : t('{m} min', { m });
};

/**
 * A server warning in the person's language. The server sends the English sentence (`text`, also used for the
 * alert emails) and, for translation, its pattern and values (`msg`, `vars`); an older server sends only `text`.
 */
export const warningText = (t, w) => (w.msg ? t(w.msg, w.vars) : w.text);

/** Shown when a refresh fails but older figures are still on screen. */
export const staleNote = (t, error, loadedAt) => t('Couldn’t refresh ({error}). Showing figures from {date}.', { error, date: formatDateTime(loadedAt) });

/** Admin Console → Monitoring (server only): disk space, backups, email and the server itself, refreshed every 30 s. */
export default function MonitoringTab() {
  const t = useT();
  const [h, setH] = useState(null);
  const [error, setError] = useState('');
  const [loadedAt, setLoadedAt] = useState(null); // when the figures shown were fetched
  const load = () => serverApi.healthDetails().then((r) => { setH(r); setLoadedAt(Date.now()); setError(''); }, (e) => setError(e.message));
  useEffect(() => { load(); const id = setInterval(load, 30000); return () => clearInterval(id); }, []);
  if (error && !h) return <Section title={t('Monitoring')}><EmptyState compact icon={AlertTriangle} title={t('Couldn’t load the server status')} text={error} /></Section>;
  if (!h) return <Section title={t('Monitoring')}><p className="muted">{t('Loading…')}</p></Section>;
  const warn = h.warnings.filter((w) => !w.quiet);
  const disk = (d) => (d ? t('{free} free of {total}', { free: formatSize(d.free), total: formatSize(d.total) }) : t('Unknown'));
  const used = (d) => (d && d.total ? 100 - (d.free / d.total) * 100 : 0);
  return (
    <>
      <Section title={t('Monitoring')} desc={t('Admins get an email when a backup fails, disk space runs low or email keeps failing (at most every 6 hours for the same problem).')}
        actions={<button className="btn btn-secondary" onClick={load}><RefreshCw size={15} /> {t('Refresh')}</button>}>
        {error && <div className="field-error" role="alert" style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '4px 0' }}><AlertTriangle size={16} /> {staleNote(t, error, loadedAt)}</div>}
        {warn.length ? warn.map((w) => (
          <div key={w.key} className="field-error" role="alert" style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '4px 0' }}><AlertTriangle size={16} /> {warningText(t, w)}</div>
        )) : <p style={{ display: 'flex', gap: 6, alignItems: 'center' }}><CheckCircle2 size={16} /> {t('No problems found.')}</p>}
      </Section>
      <Section title={t('Disk space')}>
        <SettingRow title={t('Data')} desc={disk(h.disk.data)}><div style={{ width: 200 }}><ProgressBar value={used(h.disk.data)} tone={used(h.disk.data) > 90 ? 'danger' : ''} label={t('Disk used')} /></div></SettingRow>
        <SettingRow title={t('Backups')} desc={h.backup.sameDisk ? t('Same disk as the data') : disk(h.disk.backups)}>
          {!h.backup.sameDisk && <div style={{ width: 200 }}><ProgressBar value={used(h.disk.backups)} tone={used(h.disk.backups) > 90 ? 'danger' : ''} label={t('Disk used')} /></div>}
        </SettingRow>
      </Section>
      <Section title={t('Backups')}>
        <SettingRow title={t('Last backup')} desc={h.backup.lastOk === false ? t('Failed: {error}', { error: h.backup.lastError }) : null}>
          <span className={h.backup.lastOk === false ? 'field-error' : ''}>{h.backup.lastAt ? formatDateTime(h.backup.lastAt) : t('No backup yet')}</span>
        </SettingRow>
        <SettingRow title={t('Last successful backup')}><span>{h.backup.lastSuccessAt ? formatDateTime(h.backup.lastSuccessAt) : t('None yet')}</span></SettingRow>
      </Section>
      <Section title={t('Email')}>
        <SettingRow title={t('Status')}><span>{h.mail.enabled ? t('On') : t('Off')}</span></SettingRow>
        <SettingRow title={t('Waiting to be sent')}><span>{h.mail.pending}</span></SettingRow>
        <SettingRow title={t('Failed in the last 24 hours')}><span className={h.mail.failed24h ? 'field-error' : ''}>{h.mail.failed24h}</span></SettingRow>
      </Section>
      <Section title={t('Server')}>
        <SettingRow title={t('Version')}><span className="mono">{h.version}</span></SettingRow>
        <SettingRow title={t('Running for')} desc={t('Since {date}', { date: formatDateTime(h.startedAt) })}><span>{duration(h.uptimeSec, t)}</span></SettingRow>
        <SettingRow title={t('Open connections')}><span>{h.live ?? '—'}</span></SettingRow>
        <SettingRow title={t('Accounts')}><span>{h.users}</span></SettingRow>
      </Section>
      <Section title={t('For monitoring tools')} desc={t('GET /healthz answers 200 when the server is healthy. GET /metrics gives Prometheus metrics when METRICS_TOKEN is set on the server.')}>
        <EmptyState compact icon={Activity} title={t('See SELF-HOSTING.md → Monitoring')} />
      </Section>
    </>
  );
}

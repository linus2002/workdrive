import { useEffect, useState } from 'react';
import { DatabaseBackup, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { serverApi } from '../data/storage';
import { useUI } from '../store/UIContext';
import { formatSize, formatDateTime } from '../utils/format';
import { EmptyState } from '../components/common';
import { Section, SettingRow } from './SettingsView';
import { useT } from '../i18n';

/** Admin Console → Backups (server only): the nightly snapshots the server makes, and "Back up now". */
export default function BackupsTab() {
  const t = useT();
  const { toast } = useUI();
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { serverApi.backupStatus().then(setS, (e) => setError(e.message)); }, []);
  const now = async () => {
    setBusy(true);
    try { const r = await serverApi.backupNow(); setS(r); toast(t('Backup made'), { type: 'success' }); }
    catch (e) { if (e.data?.last) setS(e.data); toast(t('Backup failed: {error}', { error: e.data?.last?.error || e.message }), { type: 'error', duration: 9000 }); }
    setBusy(false);
  };
  if (error) return <Section title={t('Backups')}><EmptyState compact icon={AlertTriangle} title={t('Couldn’t load backup status')} text={error} /></Section>;
  if (!s) return <Section title={t('Backups')}><p className="muted">{t('Loading…')}</p></Section>;
  const last = s.last || {};
  const stale = !last.ok || !last.at || Date.now() - last.at > 36 * 3600000;
  return (
    <>
      <Section title={t('Backups')} desc={t('The server copies the database and every stored file each night. Unchanged files are shared between nights, so each backup is complete but only new files take space.')}
        actions={<button className="btn btn-primary" onClick={now} disabled={busy || s.running}><DatabaseBackup size={16} /> {busy || s.running ? t('Backing up…') : t('Back up now')}</button>}>
        <SettingRow title={t('Last backup')} desc={last.ok === false ? t('Failed: {error}', { error: last.error }) : null}>
          {last.at
            ? <span className={stale ? 'field-error' : ''} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{stale ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}{formatDateTime(last.at)}</span>
            : <span className="field-error">{t('No backup yet')}</span>}
        </SettingRow>
        <SettingRow title={t('Schedule')} desc={t('Set with BACKUP_HOUR and BACKUP_KEEP on the server.')}>
          <span>{s.enabled ? t('Every night at {hour}:00, keeping the last {n}', { hour: String(s.hour).padStart(2, '0'), n: s.keep }) : t('Off: only when you press Back up now')}</span>
        </SettingRow>
        <SettingRow title={t('Location')} desc={s.sameDisk ? t('This is on the same disk as the data, so a disk failure would lose both. Set BACKUP_DIR to a second disk, and copy backups off-site (see SELF-HOSTING.md).') : t('Copy this folder off-site regularly (see SELF-HOSTING.md).')}>
          <span className={`mono small ${s.sameDisk ? 'field-error' : ''}`}>{s.dir}</span>
        </SettingRow>
      </Section>
      <Section title={t('Snapshots')} desc={t('To restore one, stop the server and run: npm run server:backups -- --restore <name>')}>
        {s.snapshots.length ? (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>{t('Name')}</th><th>{t('Finished')}</th><th>{t('Items')}</th><th>{t('Files')}</th><th>{t('Size')}</th></tr></thead>
              <tbody>{s.snapshots.map((x) => <tr key={x.name}><td className="mono">{x.name}</td><td>{formatDateTime(x.finishedAt)}</td><td>{x.items}</td><td>{x.files}</td><td>{formatSize(x.bytes)}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <EmptyState compact icon={DatabaseBackup} title={t('No backups yet')} />}
      </Section>
    </>
  );
}

import { useEffect, useRef, useState } from 'react';
import { DatabaseBackup, AlertTriangle, CheckCircle2, Copy } from 'lucide-react';
import { serverApi } from '../data/storage';
import { useUI } from '../store/UIContext';
import { formatSize, formatDateTime } from '../utils/format';
import { EmptyState, ProgressBar } from '../components/common';
import { Section, SettingRow } from './SettingsView';
import { useT } from '../i18n';

const PHASES = { starting: 'Starting…', database: 'Copying the database…', files: 'Copying files…', checking: 'Checking the backup…', 'second copy': 'Making the second copy…' };

/**
 * Ask for the backup status every second until the backup is no longer running; resolves with the last status, or
 * null when the page went away first. One failed check (a dropped request, a server busy with the backup) must not
 * end it or throw the page away: onFailure is told, the last good status stays on screen, and it asks again, waiting
 * a little longer after each failure in a row (up to 10 s).
 */
export async function pollBackup({ getStatus, alive = () => true, onStatus, onFailure = () => {}, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  let failures = 0;
  for (;;) {
    await sleep(failures ? Math.min(1000 * 2 ** failures, 10000) : 1000); // eslint-disable-line no-await-in-loop
    if (!alive()) return null;
    let r;
    try { r = await getStatus(); } catch (e) { // eslint-disable-line no-await-in-loop
      if (!alive()) return null;
      failures += 1;
      onFailure(e, failures);
      continue; // eslint-disable-line no-continue
    }
    if (!alive()) return null;
    failures = 0;
    onStatus(r);
    if (!r.running) return r;
  }
}

/**
 * Admin Console → Backups (server only): the nightly snapshots the server makes, and "Back up now". The backup
 * runs in the background on the server (people keep working); this page follows its progress.
 */
/** A server folder path: wraps anywhere so a long path stays inside the card, with a button to copy it. */
export function CopyPath({ path, className = '' }) {
  const { toast } = useUI();
  const t = useT();
  const copy = async () => {
    try { await navigator.clipboard.writeText(path); toast(t('Path copied'), { type: 'success' }); } catch { toast(path, { type: 'info', duration: 8000 }); }
  };
  return (
    <span className="copy-path">
      <span className={`mono small ${className}`}>{path}</span>
      <button type="button" className="icon-btn sm" onClick={copy} aria-label={t('Copy path')} title={t('Copy path')}><Copy size={14} /></button>
    </span>
  );
}

export default function BackupsTab() {
  const t = useT();
  const { toast } = useUI();
  const [s, setS] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pollError, setPollError] = useState(''); // the last status check failed; the page keeps its last good state
  const watching = useRef(false);
  const alive = useRef(true);
  // Set back to true on (re)mount: React's StrictMode mounts twice in development, and a ref left false by the
  // first cleanup would stop every status check (and leave "Backing up…" on screen).
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  /** Follow a running backup; say how it ended when this page started it. */
  const follow = async (announce) => {
    if (watching.current) return;
    watching.current = true;
    try {
      const r = await pollBackup({
        getStatus: () => serverApi.backupStatus(),
        alive: () => alive.current,
        onStatus: (x) => { setPollError(''); setS(x); },
        onFailure: (e) => setPollError(e?.message || String(e)),
      });
      if (r && announce) {
        if (r.last?.ok) toast(t('Backup made'), { type: 'success' });
        else toast(t('Backup failed: {error}', { error: r.last?.error || '' }), { type: 'error', duration: 9000 });
      }
    } finally { watching.current = false; if (alive.current) setBusy(false); }
  };
  /** First load: a single failed request retries twice (1 s, 2 s) before the page shows the error with "Try again". */
  const load = async () => {
    setError('');
    for (let i = 0; ; i += 1) {
      try {
        const r = await serverApi.backupStatus(); // eslint-disable-line no-await-in-loop
        if (!alive.current) return;
        setS(r); if (r.running) follow(false);
        return;
      } catch (e) {
        if (!alive.current) return;
        if (i >= 2) { setError(e?.message || String(e)); return; }
        await new Promise((res) => setTimeout(res, 1000 * 2 ** i)); // eslint-disable-line no-await-in-loop
      }
    }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const now = async () => {
    setBusy(true);
    try { setS(await serverApi.backupStart()); follow(true); }
    catch (e) { setBusy(false); toast(t('Backup failed: {error}', { error: e.message }), { type: 'error', duration: 9000 }); }
  };
  if (error) return <Section title={t('Backups')}><EmptyState compact icon={AlertTriangle} title={t('Couldn’t load backup status')} text={error} action={<button className="btn" onClick={load}>{t('Try again')}</button>} /></Section>;
  if (!s) return <Section title={t('Backups')}><p className="muted">{t('Loading…')}</p></Section>;
  const last = s.last || {};
  const lastGood = s.lastSuccessAt || (last.ok ? last.at : null);
  const stale = !lastGood || Date.now() - lastGood > 36 * 3600000;
  const p = s.progress;
  const pct = p?.total ? (p.done / p.total) * 100 : 0;
  return (
    <>
      <Section title={t('Backups')} desc={t('The server copies the database and every stored file each night, in the background: people can keep working. Unchanged files are shared between nights, so each backup is complete but only new files take space.')}
        actions={<button className="btn btn-primary" onClick={now} disabled={busy || s.running}><DatabaseBackup size={16} /> {busy || s.running ? t('Backing up…') : t('Back up now')}</button>}>
        {s.sameDisk && (
          <div className="field-error" role="alert" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', margin: '4px 0 10px' }}>
            <AlertTriangle size={18} style={{ flex: 'none' }} />
            <span>{t('Backups are on the same disk as the data. If that disk fails, the backups are lost too. Set BACKUP_DIR on the server to a folder on another disk, and restart it.')}</span>
          </div>
        )}
        {pollError && (
          <div className="muted small" role="status" style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '4px 0 10px' }}>
            <AlertTriangle size={14} style={{ flex: 'none' }} />
            <span>{t('Couldn’t check the backup status ({error}). Trying again…', { error: pollError })}</span>
          </div>
        )}
        {s.running && (
          <SettingRow title={t(PHASES[p?.phase] || 'Backing up…')} desc={p?.total ? t('{done} of {total} files', { done: p.done, total: p.total }) : null}>
            <div style={{ width: 220 }}><ProgressBar value={p?.phase === 'files' ? pct : p?.phase === 'checking' ? 100 : 5} label={t('Backup progress')} /></div>
          </SettingRow>
        )}
        <SettingRow title={t('Last backup')} desc={last.ok === false ? t('Failed: {error}', { error: last.error }) : last.info?.warnings?.length ? last.info.warnings.join(' · ') : null}>
          {last.at
            ? <span className={last.ok === false || stale ? 'field-error' : ''} style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>{last.ok === false || stale ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}{formatDateTime(last.at)}</span>
            : <span className="field-error">{t('No backup yet')}</span>}
        </SettingRow>
        {last.ok === false && lastGood && <SettingRow title={t('Last successful backup')}><span>{formatDateTime(lastGood)}</span></SettingRow>}
        <SettingRow title={t('Schedule')} desc={t('Set with BACKUP_HOUR and BACKUP_KEEP on the server.')}>
          <span>{s.enabled ? t('Every night at {hour}:00, keeping the last {n}', { hour: String(s.hour).padStart(2, '0'), n: s.keep }) : t('Off: only when you press Back up now')}</span>
        </SettingRow>
        <SettingRow title={t('Location')} desc={s.sameDisk ? null : t('Copy this folder off-site regularly (see SELF-HOSTING.md).')}>
          <CopyPath path={s.dir} className={s.sameDisk ? 'field-error' : ''} />
        </SettingRow>
        <SettingRow title={t('Second copy')} desc={s.copyDir
          ? (last.copy && !last.copy.ok ? t('The last copy failed: {error}', { error: last.copy.error }) : s.copySameDisk ? t('This is on the same disk as the data.') : t('Each backup is also copied here.'))
          : t('Optional: set BACKUP_COPY_DIR to copy each backup to another disk or a network share.')}>
          {s.copyDir ? <CopyPath path={s.copyDir} className={(last.copy && !last.copy.ok) || s.copySameDisk ? 'field-error' : ''} /> : <span className="mono small">{t('Not set')}</span>}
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

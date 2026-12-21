import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Upload, HardDrive, ShieldCheck, AlertTriangle, ArchiveRestore, X } from 'lucide-react';
import { useDrive } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { storageInfo, requestPersistence, fileStore, isServerMode } from '../data/storage';
import { formatSize, formatDateTime } from '../utils/format';
import { saveBlob } from '../utils/exporters';
import { ProgressBar } from '../components/common';
import { Section, SettingRow } from '../views/SettingsView';
import { buildBackup, readBackup, canImportBackup } from './backup';
import { useT } from '../i18n';
import '../styles/data.css';

const WARN_AT = 0.8;

/** The export's progress line for one step of buildBackup: { label, pct }. Only the finished .zip says "Done". */
export function exportProgress(t, { phase, done, total }) {
  if (phase === 'contents') return { label: t('Getting file contents… {done} of {total}', { done, total }), pct: total ? (done / total) * 20 : 20 };
  if (phase === 'download') return { label: t('Downloading files from the server… {done} of {total}', { done, total }), pct: total ? (done / total) * 60 : 60 };
  if (phase === 'files') return { label: t('Adding files… {done} of {total}', { done, total }), pct: total ? (done / total) * 90 : 90 };
  if (phase === 'zip' && done) return { label: t('Done'), pct: 100 };
  return { label: t('Creating the .zip…'), pct: 95 };
}

/** Export the workspace as a .zip, or replace it with one. */
function BackupSection({ onChanged }) {
  const { api, state } = useDrive();
  const t = useT();
  const { toast, openDialog } = useUI();
  const [progress, setProgress] = useState(null); // { label, pct } while exporting
  const [pending, setPending] = useState(null); // { file, manifest, state, files } awaiting confirmation
  const [reading, setReading] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const inputRef = useRef(null);

  const exportNow = async () => {
    if (progress) return false;
    setProgress({ label: t('Collecting files…'), pct: 0 });
    try {
      const { blob, filename, manifest } = await buildBackup(api.get(), (p) => setProgress(exportProgress(t, p)));
      saveBlob(blob, filename);
      toast(t('Backup downloaded: {items, plural, one {# item} other {# items}}, {files, plural, one {# stored file} other {# stored files}} ({size})', { items: manifest.counts.items, files: manifest.counts.files, size: formatSize(blob.size) }), { type: 'success' });
      api.logEvent('Workspace exported', 'Backup', `${manifest.counts.items} items · ${formatSize(blob.size)}`);
      return true;
    } catch (e) {
      toast(t('The backup couldn’t be created: {error}', { error: e?.message || t('unknown error') }), { type: 'error' });
      return false;
    } finally {
      setProgress(null);
    }
  };

  // Server mode: importing isn't possible; say so up front instead of after someone confirms.
  const importable = canImportBackup();
  // On a server nobody can import here; only an admin can do anything about it (restore the server's data folder),
  // so members and guests don't see a control they can never use, or advice meant for whoever runs the server.
  const showImport = importable.ok || state.users.find((u) => u.id === state.meId)?.role === 'Admin';
  const pick = async (file) => {
    if (!file) return;
    if (!importable.ok) { setError(t(importable.reason)); return; }
    setError(''); setPending(null); setReading(true);
    try {
      const b = await readBackup(file);
      setPending({ file, ...b });
    } catch (e) {
      setError(e?.message || t('This file can’t be imported.'));
    } finally {
      setReading(false);
    }
  };

  const replace = () => {
    const p = pending;
    openDialog('confirm', {
      title: t('Replace this workspace?'),
      message: t('Everything in this browser — files, folders, teams, settings and history — will be replaced by the backup from {date}. This can’t be undone.', { date: formatDateTime(p.manifest.exportedAt) }),
      confirmLabel: t('Replace workspace'), danger: true,
      onConfirm: async () => {
        setImporting(true);
        try {
          await api.replaceWorkspace(p.state, p.files);
          api.logEvent('Workspace restored from backup', 'Backup', `Backup from ${formatDateTime(p.manifest.exportedAt)} · ${p.manifest.counts?.items ?? '?'} items`);
          setPending(null);
          toast(t('Workspace restored from the backup'), { type: 'success' });
          onChanged?.();
        } catch (e) {
          toast(t('The backup couldn’t be imported: {error}. Nothing was changed.', { error: e?.message || t('unknown error') }), { type: 'error', duration: 8000 });
        } finally {
          setImporting(false);
        }
      },
    });
  };

  const c = pending?.manifest.counts || {};
  return (
    <Section title={t('Backup & restore')} desc={isServerMode()
      ? t('Download a copy of the files and folders you can see in the workspace, to keep for yourself.')
      : t('Everything is stored in this browser only. Download a backup to keep a copy or move your workspace to another browser.')}>
      <SettingRow title={t('Export workspace')} desc={isServerMode()
        ? t('One .zip with the contents of every file you can see (including older versions), folders, teams, sharing and your settings.')
        : t('One .zip with all files (including older versions), folders, teams, sharing and settings.')}>
        <button className="btn btn-secondary btn-sm" onClick={exportNow} disabled={!!progress || importing}><Download size={15} /> {t('Export workspace')}</button>
      </SettingRow>
      {progress && (
        <div className="backup-progress" role="status" aria-live="polite">
          <ProgressBar value={progress.pct} /><span className="muted small">{progress.label}</span>
        </div>
      )}
      {showImport && <SettingRow title={t('Import workspace')} desc={importable.ok ? t('Replace everything in this browser with a backup made by this app.') : t(importable.reason)}>
        <input ref={inputRef} type="file" accept=".zip,application/zip" hidden onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} aria-label={t('Backup file')} />
        <button className="btn btn-secondary btn-sm" onClick={() => inputRef.current?.click()} disabled={reading || importing || !importable.ok}><Upload size={15} /> {reading ? t('Reading…') : t('Choose backup…')}</button>
      </SettingRow>}
      {error && <div className="notice warn small backup-msg" role="alert"><AlertTriangle size={14} /> <span className="grow">{error}</span><button type="button" className="icon-btn sm" onClick={() => setError('')} aria-label={t('Dismiss')}><X size={14} /></button></div>}
      {pending && (
        <div className="backup-summary" aria-label={t('Backup to import')}>
          <div className="backup-summary-head"><ArchiveRestore size={18} /><strong className="grow truncate">{pending.file.name}</strong></div>
          <dl className="backup-facts">
            <div><dt>{t('Exported')}</dt><dd>{formatDateTime(pending.manifest.exportedAt)}</dd></div>
            <div><dt>{t('Items')}</dt><dd>{c.items ?? Object.keys(pending.state.items).length}</dd></div>
            <div><dt>{t('Stored files')}</dt><dd>{pending.files.length} ({formatSize(c.fileBytes ?? pending.files.reduce((n, [, b]) => n + b.size, 0))})</dd></div>
            <div><dt>{t('Users / teams')}</dt><dd>{pending.state.users?.length || 0} / {pending.state.teams?.length || 0}</dd></div>
            <div><dt>{t('Data version')}</dt><dd>{pending.state.seedVersion || 1}</dd></div>
          </dl>
          <div className="notice warn small"><AlertTriangle size={14} /> {t('Importing replaces everything currently in this browser.')}</div>
          <div className="btn-row backup-actions">
            <button className="btn btn-secondary btn-sm" onClick={exportNow} disabled={!!progress || importing}><Download size={15} /> {t('Download a backup of the current workspace first')}</button>
            <span className="grow" />
            <button className="btn btn-secondary btn-sm" onClick={() => setPending(null)} disabled={importing}>{t('Cancel')}</button>
            <button className="btn btn-danger btn-sm" onClick={replace} disabled={importing || !!progress}>{importing ? t('Importing…') : t('Replace workspace')}</button>
          </div>
        </div>
      )}
    </Section>
  );
}

/** Browser storage used / available and persistence. */
function StorageSection({ refreshKey }) {
  const { toast } = useUI();
  const t = useT();
  const [info, setInfo] = useState(null);
  const [files, setFiles] = useState(null);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState(null); // result of the last "Keep my data" request

  const refresh = useCallback(() => {
    storageInfo().then(setInfo);
    fileStore.usage().then(setFiles).catch(() => setFiles(null));
  }, []);
  useEffect(() => { refresh(); }, [refresh, refreshKey]);

  const keep = async () => {
    setAsking(true);
    const r = await requestPersistence();
    setAsking(false);
    setAnswer(r);
    refresh();
    if (r.granted) toast(t('Your browser will keep this workspace’s data'), { type: 'success' });
  };

  const ratio = info?.usage != null && info?.quota ? info.usage / info.quota : null;
  const high = ratio != null && ratio > WARN_AT;
  return (
    <Section title={t('Browser storage')} desc={t('Space this browser gives the workspace on this device.')}>
      {!info ? <div className="muted small">{t('Checking…')}</div> : !info.supported ? (
        <div className="notice small">{t('This browser doesn’t report how much storage is available.')}</div>
      ) : (
        <>
          <div className="big-meter"><ProgressBar value={(ratio || 0) * 100} tone={high ? 'danger' : ''} /><span>{ratio != null ? `${Math.round(ratio * 100)}%` : '—'}</span></div>
          <div className="muted small storage-line">
            <HardDrive size={13} /> {t('{used} used of {quota} available', { used: info.usage != null ? formatSize(info.usage) : '?', quota: info.quota != null ? formatSize(info.quota) : '?' })}
            {files && <> · {t('{n, plural, one {# stored file} other {# stored files}} ({size})', { n: files.count, size: formatSize(files.bytes) })}</>}
          </div>
          {high && <div className="notice warn small" role="alert"><AlertTriangle size={14} /> {t('Storage is over {pct}% full. New uploads may fail and the browser may clear data. Export a backup, then empty Trash or remove large files.', { pct: Math.round(WARN_AT * 100) })}</div>}
        </>
      )}
      <SettingRow title={t('Keep my data')} desc={info?.persisted
        ? t('Storage is persistent: the browser won’t clear this workspace to free up space.')
        : t('Storage is not yet persistent: the browser may clear this workspace if the device runs low on space.')}>
        {info?.persisted
          ? <span className="pill pill-green"><ShieldCheck size={13} /> {t('Persistent')}</span>
          : <button className="btn btn-secondary btn-sm" onClick={keep} disabled={asking || info?.supported === false}><ShieldCheck size={15} /> {asking ? t('Asking…') : t('Keep my data')}</button>}
      </SettingRow>
      {answer && !answer.granted && (
        <div className="notice small backup-msg" role="status">
          {answer.supported
            ? t('The browser declined for now. Browsers usually allow this for sites you use often, bookmark or install as an app — it may be granted later. Your data is still saved; export a backup regularly to be safe.')
            : t('This browser can’t keep data persistently. Your data is still saved; export a backup regularly to be safe.')}
        </div>
      )}
    </Section>
  );
}

export default function BackupPanel() {
  const [n, setN] = useState(0);
  return (
    <>
      <BackupSection onChanged={() => setN((x) => x + 1)} />
      {/* On a server the workspace lives on the server, not in this browser: the browser-storage figures and
          "the browser may clear this workspace" warnings don't apply. */}
      {!isServerMode() && <StorageSection refreshKey={n} />}
    </>
  );
}

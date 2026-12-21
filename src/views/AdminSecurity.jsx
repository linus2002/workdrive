import { useMemo, useState } from 'react';
import { ShieldCheck, Plus, Search, Laptop, Smartphone, LogOut, FolderClosed, Users, X, Play, RefreshCw, History, AlertOctagon } from 'lucide-react';
import { useDrive, currentSessionId, canDeleteTree } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { locationOf, isTrashedDeep, aliveItems, spaceLabel } from '../store/selectors';
import { formatDate, formatDateTime } from '../utils/format';
import { Avatar, Modal, EmptyState, FileIcon, Switch } from '../components/common';
import { getEntry, indexStatus, clearIndex, useSearchIndex } from '../search/searchIndex';
import { Section, SettingRow } from './SettingsView';
import { useT } from '../i18n';
import { deviceLabel } from '../utils/productivity';
import { featureAvailable } from '../components/common/availability';
import { isServerMode } from '../data/storage';
import { useAdminStats } from './StorageAnalytics';

/* ------------------------------------------------------------------ */
/* Data retention + legal holds                                        */
/* ------------------------------------------------------------------ */
/** What "Restore a folder to a date" starts on: the sample team folder, else the first team folder, else the first folder; '' when there's nothing. */
export function defaultRestoreTarget(teams, folderOptions) {
  if (teams.some((tm) => tm.id === 't2')) return 'space:t2';
  if (teams[0]) return `space:${teams[0].id}`;
  return folderOptions[0] ? `folder:${folderOptions[0].id}` : '';
}

/**
 * The restore target to show: the one picked, while it still exists; otherwise the default for what exists now. So
 * a folder or team folder added after the tab opened makes the control usable, and a deleted one isn't kept.
 */
export function effectiveRestoreTarget(chosen, teams, folderOptions) {
  const [k, id] = String(chosen || '').split(':');
  const exists = k === 'space' ? teams.some((tm) => tm.id === id) : k === 'folder' ? folderOptions.some((f) => f.id === id) : false;
  return exists ? chosen : defaultRestoreTarget(teams, folderOptions);
}

/** The idle timeout as people read it, in their language: "Off", "30 minutes", "4 hours" (as Permission policies lists them). */
export function idleTimeoutLabel(t, minutes) {
  const m = Number(minutes) || 0;
  if (!m) return t('Off');
  return m >= 60 && m % 60 === 0 ? t('{n, plural, one {# hour} other {# hours}}', { n: m / 60 }) : t('{n} minutes', { n: m });
}

/** When Trash cleanup runs: on a server the server runs it on a schedule; in the browser-only version, while WorkDrive is open. */
export function cleanupWhen(t, server, lastRun) {
  if (server) {
    return lastRun ? t('The server runs it automatically every 6 hours; last run {date} ({target}).', { date: formatDateTime(lastRun.at), target: lastRun.target }) : t('The server runs it automatically every 6 hours.');
  }
  return lastRun ? t('Runs automatically while WorkDrive is open; last run {date} ({target}).', { date: formatDateTime(lastRun.at), target: lastRun.target }) : t('Runs automatically while WorkDrive is open.');
}

/**
 * { due, held } counts for a retention of `days`: the server's figures over everyone's Trash when it has them, else
 * the local candidates `c` ({ due: [], held: [] } as api.retentionCandidates gives them).
 */
export function retentionFigures(stats, days, c) {
  const r = stats?.data?.retention?.[days];
  return r ? { due: r.due, held: r.held } : { due: c.due.length, held: c.held.length };
}

export function RetentionTab() {
  const { state, api } = useDrive();
  const t = useT();
  const ui = useUI();
  const p = state.org.policies;
  const [creating, setCreating] = useState(false);
  const folderOptions = useMemo(() => Object.values(state.items).filter((i) => i.type === 'folder' && !isTrashedDeep(state.items, i.id))
    .map((i) => ({ id: i.id, path: locationOf(state, i) + ' / ' + i.name })).sort((a, b) => a.path.localeCompare(b.path)), [state.items, state.teams]); // eslint-disable-line react-hooks/exhaustive-deps
  const [chosenTarget, setRestoreTarget] = useState('');
  const restoreTarget = effectiveRestoreTarget(chosenTarget, state.teams, folderOptions);
  // Only what this admin's cleanup can really delete is counted (the same check the cleanup and the server use).
  const deletable = (c) => ({ ...c, due: c.due.filter((i) => canDeleteTree(state, i.id)) });
  // Worked out when the items, people or policies change, not on each keystroke in the forms below.
  const local = useMemo(() => deletable(api.retentionCandidates()), [state.items, state.users, state.teams, state.org, state.meId]); // eslint-disable-line react-hooks/exhaustive-deps
  // On a server its cleanup empties everyone's expired Trash: counted there (this browser only has what the admin can open).
  const stats = useAdminStats();
  const counts = (days, c) => retentionFigures(stats, days, c);
  const { due, held } = counts(p.trashRetentionDays, local);
  const lastRun = state.audit.find((a) => a.action === 'Retention cleanup');
  const holds = state.org.legalHolds || [];

  const changeTrash = (days) => {
    const preview = counts(days, deletable(api.retentionCandidates(days)));
    const apply = () => {
      api.updateOrg({ policies: { trashRetentionDays: days } });
      ui.toast(days ? t('Trash items are now deleted after {n, plural, one {# day} other {# days}}', { n: days }) : t('Trash items are kept until deleted by hand'), { type: 'success' });
    };
    if (days && preview.due) {
      ui.openDialog('confirm', {
        title: t('Delete {n, plural, one {# item} other {# items}} from Trash?', { n: preview.due }),
        message: t('{n, plural, one {# item has} other {# items have}} been in Trash longer than {days} days and will be permanently deleted at the next cleanup.', { n: preview.due, days })
          + (preview.held ? ' ' + t('{n} on legal hold will be kept.', { n: preview.held }) : ''),
        confirmLabel: t('Change policy'), danger: true, onConfirm: apply,
      });
    } else apply();
  };
  const runNow = () => {
    const c = deletable(api.retentionCandidates());
    const n = c.due.length;
    if (!n) { ui.toast(t('Nothing to clean up'), { type: 'info' }); return; }
    ui.openDialog('confirm', {
      title: t('Permanently delete {n, plural, one {# item} other {# items}}?', { n }),
      message: t("{n, plural, one {# item has} other {# items have}} been in Trash longer than the retention period and will be permanently deleted for everyone. This can't be undone.", { n })
        + (c.held.length ? ' ' + t('{n} on legal hold will be kept.', { n: c.held.length }) : ''),
      confirmLabel: t('Delete permanently'), danger: true,
      onConfirm: () => {
        const r = api.runRetention({ manual: true });
        ui.toast(r.deleted ? t('Cleanup deleted {n, plural, one {# item} other {# items}} from Trash', { n: r.deleted }) : t('Nothing to clean up'), { type: r.deleted ? 'success' : 'info' });
      },
    });
  };
  const release = (h) => ui.openDialog('confirm', {
    title: t('Release “{name}”?', { name: h.name }), message: t('Covered items can be permanently deleted again (by people, or by Trash retention).'),
    confirmLabel: t('Release hold'), danger: true, onConfirm: () => { api.releaseLegalHold(h.id); ui.toast(t('Legal hold released'), { type: 'success' }); },
  });
  const cleanupDesc = [
    due ? t('{n, plural, one {# item is} other {# items are}} past the retention period', { n: due }) : t('Nothing is past the retention period'),
    held ? ' · ' + t('{n} kept for legal hold', { n: held }) : '',
    '. ',
    cleanupWhen(t, isServerMode(), lastRun),
  ].join('');

  return (
    <>
      <Section title={t('Trash retention')} desc={t('How long deleted items stay in Trash before they are removed for good.')}>
        <SettingRow title={t('Permanently delete Trash items after')} desc={t("Applies to everyone's Trash. Items on legal hold are never removed.")}>
          <select className="select" value={p.trashRetentionDays || 0} onChange={(e) => changeTrash(Number(e.target.value))} aria-label={t('Trash retention')}>
            {[30, 60, 90, 180, 365].map((d) => <option key={d} value={d}>{d === 365 ? t('1 year') : t('{n, plural, one {# day} other {# days}}', { n: d })}</option>)}
            <option value={0}>{t('Never (keep until deleted)')}</option>
          </select>
        </SettingRow>
        <SettingRow title={t('Cleanup')} desc={cleanupDesc}>
          <button className="btn btn-secondary btn-sm" onClick={runNow} disabled={!local.due.length} title={!local.due.length ? t('Nothing is past the retention period') : undefined}><Play size={14} /> {t('Run cleanup now')}</button>
        </SettingRow>
      </Section>

      <Section title={t('Version history')} desc={t('Older versions use storage too.')}>
        <SettingRow title={t('Keep versions per file')} desc={t('When a file gets more, the oldest are removed on its next save. Files on legal hold keep every version.')}>
          <select className="select" value={p.maxVersions || 25} onChange={(e) => { api.updateOrg({ policies: { maxVersions: Number(e.target.value) } }); ui.toast(t('Version policy updated'), { type: 'success' }); }} aria-label={t('Versions per file')}>
            {[5, 10, 25, 50, 100].map((n) => <option key={n} value={n}>{t('{n} versions', { n })}</option>)}
          </select>
        </SettingRow>
      </Section>

      <Section title={t('Recovery')} desc={t('Roll a team folder or folder back to how it was at a point in time, for example after accidental bulk changes or ransomware. Every rename, move, deletion and edit is recorded for {days} days.', { days: 180 })}>
        <SettingRow title={t('Restore a folder to a date')} desc={t("Choose what to restore; you'll pick the time and review every change before anything happens.")}>
          <div className="inline-form">
            <select className="select" value={restoreTarget} disabled={!restoreTarget} onChange={(e) => setRestoreTarget(e.target.value)} aria-label={t('Folder to restore')}>
              <optgroup label={t('Team folders')}>{state.teams.map((tm) => <option key={tm.id} value={`space:${tm.id}`}>{tm.name}</option>)}</optgroup>
              <optgroup label={t('Folders')}>{folderOptions.map((f) => <option key={f.id} value={`folder:${f.id}`}>{f.path}</option>)}</optgroup>
            </select>
            <button className="btn btn-secondary btn-sm" disabled={!restoreTarget} title={!restoreTarget ? t('There are no folders to restore yet') : undefined} onClick={() => { const [k, id] = restoreTarget.split(':'); ui.openDialog('restoreFolder', k === 'space' ? { space: id } : { folderId: id }); }}><History size={14} /> {t('Restore…')}</button>
          </div>
        </SettingRow>
        {featureAvailable('recoveryDrill') && <SettingRow title={t('Recovery drill (demo)')} desc={t("Simulates a ransomware-style incident on the sample Product & Engineering files (two renamed to .locked with scrambled contents, one deleted, a ransom note added) so you can practise restoring. Your other files aren't touched.")}>
          <button className="btn btn-secondary btn-sm" onClick={() => {
            if (api.simulateIncident()) ui.toast(t('Drill started: check Product & Engineering, then restore it to before the incident'), { type: 'success', duration: 7000, action: { label: t('Restore now'), onClick: () => ui.openDialog('restoreFolder', { space: 't2' }) } });
            else ui.toast(t('The sample Product & Engineering files are missing or already affected. Restore the folder first, or reset the demo data.'), { type: 'error', duration: 7000 });
          }}><AlertOctagon size={14} /> {t('Run drill')}</button>
        </SettingRow>}
      </Section>

      <Section title={t('Legal holds')} desc={t('Preserve files for litigation, audits or investigations: held items can still be moved to Trash, but nothing (people, retention, version limits) can permanently delete them.')}
        actions={<button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}><Plus size={15} /> {t('New legal hold')}</button>}>
        {!holds.length ? <EmptyState compact icon={ShieldCheck} title={t('No legal holds')} text={t('Place a hold on folders, files or whole team spaces.')} /> : (
          <div className="hold-list">
            {holds.map((h) => {
              const by = state.users.find((u) => u.id === h.createdBy);
              return (
                <div key={h.id} className={`hold-card ${h.active ? '' : 'released'}`}>
                  <div className="hold-head">
                    <ShieldCheck size={18} className="hold-icon" />
                    <div className="grow min0"><strong className="truncate block">{h.name}</strong><span className="muted small">{t('Placed by {name} · {date}', { name: by?.name || t('an admin'), date: formatDate(h.createdAt) })}{h.releasedAt ? ` · ${t('released {date}', { date: formatDate(h.releasedAt) })}` : ''}</span></div>
                    <span className={`pill ${h.active ? 'pill-green' : 'pill-gray'}`}>{h.active ? t('Active') : t('Released')}</span>
                    {h.active && <button className="btn btn-secondary btn-sm" onClick={() => release(h)}>{t('Release')}</button>}
                  </div>
                  {h.note && <p className="muted small">{h.note}</p>}
                  <div className="chip-row">
                    {h.spaces.map((sid) => <span key={sid} className="chip"><Users size={13} /> {t('{name} (whole team)', { name: state.teams.find((tm) => tm.id === sid)?.name || t('Team') })}</span>)}
                    {h.itemIds.map((id) => {
                      const it = state.items[id];
                      return <span key={id} className="chip" title={it ? locationOf(state, it) : ''}>{it ? <FileIcon item={it} size={14} /> : null} {it ? it.name : t('Deleted item')}</span>;
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>
      {creating && <LegalHoldDialog onClose={() => setCreating(false)} />}
    </>
  );
}

function LegalHoldDialog({ onClose }) {
  const { state, api } = useDrive();
  const t = useT();
  const ui = useUI();
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState([]); // [{ kind: 'space'|'item', id }]
  // Built again only when the items or teams change (not on every keystroke or unrelated change), and each folder's
  // path is worked out once and shared by everything inside it (same text as locationOf).
  const { items: allItems, teams } = state;
  const options = useMemo(() => {
    const teamOpts = teams.map((tm) => ({ kind: 'space', id: tm.id, label: t('{name} (entire team folder)', { name: tm.name }), sub: t('Team folder'), team: tm }));
    const chains = new Map(); // folder id -> "A / B / C" (its own path from the top)
    const chainOf = (id, depth = 0) => {
      if (chains.has(id)) return chains.get(id);
      const f = allItems[id];
      if (!f || depth > 100) return null;
      const up = f.parentId ? chainOf(f.parentId, depth + 1) : '';
      const c = up === null ? null : up ? `${up} / ${f.name}` : f.name;
      if (c !== null) chains.set(id, c);
      return c;
    };
    const where = (i) => {
      const up = i.parentId ? chainOf(i.parentId) : '';
      return up === null ? locationOf({ items: allItems, teams }, i) : [spaceLabel({ teams }, i.space), ...(up ? [up] : [])].join(' / ');
    };
    const itemOpts = aliveItems(allItems).filter((i) => i.type !== 'shortcut')
      .map((i) => ({ kind: 'item', id: i.id, label: i.name, sub: where(i), item: i }))
      .sort((a, b) => (a.item.type === b.item.type ? a.label.localeCompare(b.label) : a.item.type === 'folder' ? -1 : 1));
    return [...teamOpts, ...itemOpts];
  }, [allItems, teams, t]);
  const has = (o) => picked.some((x) => x.kind === o.kind && x.id === o.id);
  const shown = options.filter((o) => !has(o) && (!q || `${o.label} ${o.sub}`.toLowerCase().includes(q.toLowerCase()))).slice(0, 40);
  const err = !name.trim() ? t('Name the hold (e.g. the matter or case)') : !picked.length ? t('Choose at least one folder, file or team') : null;
  const submit = () => {
    if (err) return;
    api.createLegalHold({ name, note, itemIds: picked.filter((x) => x.kind === 'item').map((x) => x.id), spaces: picked.filter((x) => x.kind === 'space').map((x) => x.id) });
    ui.toast(t('Legal hold “{name}” is active', { name: name.trim() }), { type: 'success' });
    onClose();
  };
  const labelOf = (x) => options.find((o) => o.kind === x.kind && o.id === x.id)?.label;
  return (
    <Modal title={t('New legal hold')} onClose={onClose} width={580} icon={<ShieldCheck size={20} />}
      footer={<><span className="muted small grow">{name || picked.length ? err || '' : ''}</span><button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button><button className="btn btn-primary" onClick={submit} disabled={!!err}>{t('Place hold')}</button></>}>
      <div className="form">
        <label className="field"><span className="field-label">{t('Name')}</span><input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('e.g. Vendor dispute 2026')} data-autofocus /></label>
        <label className="field"><span className="field-label">{t('Reason')} <span className="muted">{t('(optional)')}</span></span><textarea className="input textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="field">
          <span className="field-label">{t('What to preserve')}</span>
          {picked.length > 0 && (
            <div className="chip-row">{picked.map((x) => <span key={x.kind + x.id} className="token">{x.kind === 'space' ? <Users size={13} /> : <FolderClosed size={13} />}{labelOf(x)}<button type="button" onClick={() => setPicked(picked.filter((y) => !(y.kind === x.kind && y.id === x.id)))} aria-label={t('Remove {name}', { name: labelOf(x) })}><X size={12} /></button></span>)}</div>
          )}
          <div className="input-icon"><Search size={15} /><input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search folders, files or teams')} aria-label={t('Search what to preserve')} /></div>
          <div className="pick-people hold-pick">
            {shown.map((o) => (
              <button type="button" key={o.kind + o.id} className="suggest-row" onClick={() => { setPicked([...picked, { kind: o.kind, id: o.id }]); setQ(''); }}>
                {o.kind === 'space' ? <span className="notif-sys"><Users size={15} /></span> : <FileIcon item={o.item} size={22} />}
                <span className="min0 grow"><span className="truncate block">{o.label}</span><span className="muted small truncate block">{o.sub}</span></span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Search & OCR                                                        */
/* ------------------------------------------------------------------ */
export function SearchTab() {
  const { state, api } = useDrive();
  const t = useT();
  const ui = useUI();
  const indexVersion = useSearchIndex();
  const p = state.org.policies;
  // Counted again when the items or the index change, not on every store update or render.
  const { files, withText, ocrd, errors } = useMemo(() => {
    const list = Object.values(state.items).filter((i) => i.type === 'file' && !i.trashed);
    const entries = list.map((f) => getEntry(f.id)).filter(Boolean);
    return { files: list, withText: entries.filter((e) => e.text).length, ocrd: entries.filter((e) => e.source === 'ocr' && e.text).length, errors: entries.filter((e) => e.source === 'error') };
  }, [state.items, indexVersion]); // eslint-disable-line react-hooks/exhaustive-deps -- getEntry reads the index
  const st = indexStatus();
  const current = st.current ? state.items[st.current] : null;
  const set = (patch, msg) => { api.updateOrg({ policies: patch }); ui.toast(msg, { type: 'success' }); };

  return (
    <>
      <div className="stat-row">
        <div className="stat-tile"><div className="stat-label">{t('Files with searchable text')}</div><div className="stat-value">{withText}</div><div className="stat-sub">{t('of {n, plural, one {# file} other {# files}}', { n: files.length })}</div></div>
        <div className="stat-tile"><div className="stat-label">{t('Read with OCR')}</div><div className="stat-value">{ocrd}</div><div className="stat-sub">{t('images & scanned PDFs')}</div></div>
        <div className="stat-tile"><div className="stat-label">{t('Waiting to index')}</div><div className="stat-value">{st.pending}</div><div className="stat-sub">{current ? t('Now: {name}', { name: current.name }) : t('Up to date')}</div></div>
        <div className="stat-tile"><div className="stat-label">{t("Couldn't read")}</div><div className="stat-value">{errors.length}</div><div className="stat-sub">{errors.length ? t('Rebuild to retry') : t('No problems')}</div></div>
      </div>
      <Section title={t('Search inside files')} desc={t('WorkDrive reads the text inside documents, PDFs, spreadsheets, slides and ZIP listings so search can find words in them, not just in file names.')}>
        <SettingRow title={t('Read text in images and scanned PDFs (OCR)')} desc={t("Runs in each person's browser; files are not sent anywhere. The first time, the browser downloads the text-recognition engine (about 10 MB).")}>
          <Switch checked={p.ocr !== false} onChange={(v) => set({ ocr: v }, v ? t('OCR turned on: images will be read in the background') : t('OCR turned off'))} label={t('Read text in images and scanned PDFs (OCR)')} />
        </SettingRow>
        <SettingRow title={t('Rebuild the search index')} desc={t("Re-reads every file. Use it if results look out of date or some files couldn't be read.")}>
          <button className="btn btn-secondary btn-sm" onClick={() => { clearIndex(); ui.toast(t('Rebuilding the search index in the background'), { type: 'success' }); }}><RefreshCw size={14} /> {t('Rebuild')}</button>
        </SettingRow>
      </Section>
      <Section title={t('Label & field suggestions')} desc={t("Keyword and pattern rules on a file's text (for example “non-disclosure” → Confidential, or an invoice number and total → Invoice fields). This is rule-based, not AI.")}>
        <SettingRow title={t('Suggestions')} desc={p.smartLabels === 'auto' ? t('New uploads get suggested labels and fields applied automatically; every change is in the audit log.') : p.smartLabels === 'off' ? t('No suggestions are shown.') : t('People with edit access see suggestions in a file’s details and choose whether to apply them.')}>
          <select className="select" value={p.smartLabels || 'suggest'} onChange={(e) => set({ smartLabels: e.target.value }, t('Suggestion setting saved'))} aria-label={t('Suggestions mode')}>
            <option value="off">{t('Off')}</option>
            <option value="suggest">{t('Suggest only')}</option>
            <option value="auto">{t('Apply automatically to new uploads')}</option>
          </select>
        </SettingRow>
      </Section>
      {errors.length > 0 && (
        <Section title={t("Files that couldn't be read")}>
          {errors.slice(0, 10).map((e) => { const f = files.find((x) => getEntry(x.id) === e); return f ? <div key={f.id} className="muted small">{f.name}: {e.error}</div> : null; })}
        </Section>
      )}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Sessions & devices (organization-wide)                              */
/* ------------------------------------------------------------------ */
/**
 * The person the Sessions list is filtered to. Only people with live sessions are listed in the filter, so once the
 * picked person's sessions end ("Sign out everywhere") it's everyone again, not "Everyone" above their empty list.
 */
export const sessionsFilter = (picked, live) => (picked !== 'all' && live.some((s) => s.userId === picked) ? picked : 'all');

export function SessionsTab() {
  const { state, api } = useDrive();
  const t = useT();
  const ui = useUI();
  const [picked, setWho] = useState('all');
  const sid = currentSessionId();
  const live = (state.sessions || []).filter((s) => !s.endedAt);
  const who = sessionsFilter(picked, live);
  const rows = live.filter((s) => who === 'all' || s.userId === who).sort((a, b) => b.lastActive - a.lastActive);
  const usersOnline = new Set(live.map((s) => s.userId)).size;
  const recentHour = live.filter((s) => Date.now() - s.lastActive < 3600000).length;
  const person = state.users.find((u) => u.id === who);

  const end = (s) => {
    if (s.id === sid) { api.signOut(); return; }
    const u = state.users.find((x) => x.id === s.userId);
    api.endSession(s.id, 'Signed out by an administrator');
    ui.toast(t('Signed {name} out of {device}', { name: u?.name || t('user'), device: deviceLabel(t, s.device) }), { type: 'success' });
  };
  const endAll = () => ui.openDialog('confirm', {
    title: t('Sign {name} out everywhere?', { name: person.name }), message: who === state.meId
      ? t('Your other {n, plural, one {# session ends} other {# sessions end}} now; this one stays signed in.', { n: rows.length - 1 })
      : t("{n, plural, one {Their session ends now. They'll need to sign in again.} other {All # of their sessions end now. They'll need to sign in again.}}", { n: rows.length }),
    confirmLabel: t('Sign out everywhere'), danger: true,
    onConfirm: () => { const n = api.endUserSessions(who, who === state.meId ? sid : null); ui.toast(t('Ended {n, plural, one {# session} other {# sessions}}', { n }), { type: 'success' }); },
  });

  return (
    <>
      <div className="stat-row">
        <div className="stat-tile"><div className="stat-label">{t('Active sessions')}</div><div className="stat-value">{live.length}</div></div>
        <div className="stat-tile"><div className="stat-label">{t('People signed in')}</div><div className="stat-value">{usersOnline}</div><div className="stat-sub">{t('of {n, plural, one {# user} other {# users}}', { n: state.users.length })}</div></div>
        <div className="stat-tile"><div className="stat-label">{t('Active in the last hour')}</div><div className="stat-value">{recentHour}</div></div>
        <div className="stat-tile"><div className="stat-label">{t('Idle timeout')}</div><div className="stat-value">{idleTimeoutLabel(t, state.org.policies.sessionTimeout)}</div><div className="stat-sub">{t('Set in Permission policies')}</div></div>
      </div>
      <Section title={t('Active sessions')} desc={t('Every device currently signed in to your organization.')}
        actions={<div className="btn-row">
          <select className="select select-sm" value={who} onChange={(e) => setWho(e.target.value)} aria-label={t('Filter by person')}>
            <option value="all">{t('Everyone')}</option>
            {state.users.filter((u) => live.some((s) => s.userId === u.id)).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
          {person && rows.length > 0 && <button className="btn btn-danger-outline btn-sm" onClick={endAll}><LogOut size={14} /> {t('Sign out everywhere')}</button>}
        </div>}>
        {/* Fits a laptop screen (1366 px) without scrolling sideways: cells wrap, and "Signed in" sits under "Last active". */}
        <div className="table-wrap">
          <table className="table sessions-table">
            <thead><tr><th>{t('Person')}</th><th>{t('Device')}</th><th className="hide-sm">{t('Location / IP')}</th><th>{t('Last active')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
            <tbody>
              {rows.map((s) => {
                const u = state.users.find((x) => x.id === s.userId);
                const Icon = /iOS|Android/.test(s.device) ? Smartphone : Laptop;
                return (
                  <tr key={s.id}>
                    <td><span className="cell-owner"><Avatar user={u} size={26} /><span className="truncate">{u?.name || t('Removed user')}</span></span></td>
                    <td className="sessions-device"><Icon size={14} className="muted" /> {deviceLabel(t, s.device)} {s.id === sid && <span className="pill pill-green">{t('This device')}</span>}</td>
                    <td className="hide-sm muted sessions-where">{s.location}<span className="block small mono">{s.ip}</span></td>
                    <td className="muted"><span className="nowrap">{Date.now() - s.lastActive < 5 * 60000 ? t('Now') : formatDate(s.lastActive)}</span><span className="block small">{t('Signed in {date}', { date: formatDate(s.startedAt) })}</span></td>
                    <td className="row-actions"><button className="btn btn-secondary btn-sm" onClick={() => end(s)}><LogOut size={13} /> {t('Sign out')}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <EmptyState compact icon={Laptop} title={t('No active sessions')} />}
        </div>
      </Section>
    </>
  );
}

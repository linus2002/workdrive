import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ShieldAlert, Globe2, UserX, Building2, ShieldCheck } from 'lucide-react';
import { useDrive, canShareItem } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { useItemActions } from '../store/useItemActions';
import { locationOf, folderRoute, isTrashedDeep, spaceLabel } from '../store/selectors';
import { useAdminStats, StatsStatus } from '../views/StorageAnalytics';
import { limitExposure, parentLinkSources } from './limitLinks';
import { formatDateTime } from '../utils/format';
import { useSearchIndex, indexStatus } from '../search/searchIndex';
import { DETECTORS, SEVERITY, findingsFor, topSeverity, exposureOf, summarize } from './dlp';
import { Switch, EmptyState, FileIcon, RadioGroup } from '../components/common';
import { Section, SettingRow } from '../views/SettingsView';
import { useT } from '../i18n';
import { detectorName, severityLabel } from './dlp';

const ACTIONS = [
  ['monitor', 'Monitor only', 'Flag files and report them; never interrupt sharing.'],
  ['warn', 'Warn', 'Ask people to confirm before sharing sensitive files publicly or externally. Overrides are logged.'],
  ['block', 'Block', 'Refuse public links and external sharing for sensitive files. Existing public links stop working for outsiders.'],
];
/**
 * What the Data protection report offers for a public link: 'limit' it (the admin can share every item it's set
 * on), 'open-folder' (it's on a folder above that the admin can open), or 'explain' why there's nothing to press
 * (the link belongs to something only its owner can change). Never a row with no action and no reason.
 */
export function publicLinkAction({ canLimit, parentIds = [], hasFolder = () => false }) {
  if (canLimit) return 'limit';
  if (parentIds.length && hasFolder(parentIds[0])) return 'open-folder';
  return 'explain';
}

/** The reason shown when a public link can't be limited from the report. */
export function publicLinkExplanation(t, { folderName, ownerName }) {
  if (folderName) return t('This link is on the folder “{folder}”, which you can’t change. Ask its owner to limit the link.', { folder: folderName });
  return ownerName ? t('Only people who can share this file can change its link. Ask {name}, the owner, to limit it.', { name: ownerName })
    : t('Only people who can share this file can change its link. Ask its owner to limit it.');
}

const pillTone = (sev) => (SEVERITY[sev].tone === 'red' ? 'pill-red' : SEVERITY[sev].tone === 'amber' ? 'pill-amber' : 'pill-gray');

/** Admin Console → Data protection: policy, detectors, and a report of files holding sensitive data. */
export default function DataProtectionTab() {
  const { state, api } = useDrive();
  const ui = useUI();
  const t = useT();
  const actions = useItemActions();
  const navigate = useNavigate();
  const indexVersion = useSearchIndex();
  const p = state.org.policies.dlp || {};
  const [exposedOnly, setExposedOnly] = useState(false);
  const set = (patch, msg) => { api.updateOrg({ policies: { dlp: { ...p, ...patch } } }); if (msg) ui.toast(msg, { type: 'success' }); };

  const stats = useAdminStats();
  const remote = stats.data?.dlp;
  const rows = useMemo(() => {
    const local = Object.values(state.items)
      .filter((i) => i.type === 'file' && !isTrashedDeep(state.items, i.id))
      .map((i) => ({ item: i, findings: findingsFor(state, i) }))
      .filter((r) => r.findings.length)
      .map((r) => ({ ...r, sev: topSeverity(r.findings), exp: exposureOf(state, r.item) }));
    // On a server, add what the server found (from its own text of every file, including ones the admin can't
    // open). A file this browser has also scanned keeps the local findings (they include text read from PDFs/images).
    if (remote) {
      const seen = new Set(local.map((r) => r.item.id));
      for (const f of remote.files) {
        if (seen.has(f.id)) continue;
        const item = state.items[f.id];
        if (item) { local.push({ item, findings: f.findings, sev: f.severity, exp: exposureOf(state, item) }); continue; }
        const external = f.exposure.external.map((id) => state.users.find((u) => u.id === id)).filter(Boolean);
        local.push({ item: f, remote: true, location: [f.spaceName || spaceLabel(state, f.space), ...f.path].join(' / '), findings: f.findings, sev: f.severity, exp: { publicLink: f.exposure.publicLink, linkSources: f.exposure.linkSources, external } });
      }
    }
    return local.sort((a, b) => SEVERITY[b.sev].rank - SEVERITY[a.sev].rank || Number(b.exp.publicLink) - Number(a.exp.publicLink));
    // Only what these rows read: a store update elsewhere (an audit entry, a notification) doesn't rescan every file.
  }, [state.items, state.users, state.teams, state.org, indexVersion, remote]); // eslint-disable-line react-hooks/exhaustive-deps

  const minRank = SEVERITY[p.minSeverity || 'medium'].rank;
  const policyRows = rows.filter((r) => SEVERITY[r.sev].rank >= minRank);
  const isExposed = (r) => r.exp.publicLink || r.exp.external.length > 0;
  const shown = exposedOnly ? rows.filter(isExposed) : rows;
  const fileCount = (id) => rows.filter((r) => r.findings.some((f) => f.id === id)).length;
  const events = state.audit.filter((a) => /DLP|Sensitive data/.test(a.action)).slice(0, 8);

  return (
    <>
      {p.enabled && <StatsStatus stats={stats} />}
      <div className="stat-row">
        <div className="stat-tile"><div className="stat-label">{t('Files with sensitive data')}</div><div className="stat-value">{policyRows.length}</div><div className="stat-sub">{t('{severity} severity or higher', { severity: severityLabel(p.minSeverity || 'medium') })}</div></div>
        <div className="stat-tile"><div className="stat-label">{t('High severity')}</div><div className="stat-value">{rows.filter((r) => r.sev === 'high').length}</div><div className="stat-sub">{t('cards, IDs, bank details, secrets')}</div></div>
        <div className="stat-tile"><div className="stat-label">{t('Public links on them')}</div><div className="stat-value">{policyRows.filter((r) => r.exp.publicLink).length}</div><div className="stat-sub">{t('anyone with the link')}</div></div>
        <div className="stat-tile"><div className="stat-label">{t('Shared externally')}</div><div className="stat-value">{policyRows.filter((r) => r.exp.external.length).length}</div><div className="stat-sub">{t('people outside {domain}', { domain: state.org.domain })}</div></div>
      </div>

      <Section title={t('Data loss prevention')} desc={t('Scans the text of every file (including text read from images by OCR) for sensitive information and controls how those files can be shared.')}>
        <SettingRow title={t('Scan files for sensitive data')} desc={indexStatus().pending ? t('{n, plural, one {Scanning… # file waiting to be read.} other {Scanning… # files waiting to be read.}}', { n: indexStatus().pending }) : t('Uses the search index, so new and changed files are checked automatically.')}>
          <Switch checked={!!p.enabled} onChange={(v) => set({ enabled: v }, v ? t('Data loss prevention turned on') : t('Data loss prevention turned off'))} label={t('Data loss prevention')} />
        </SettingRow>
        {p.enabled && (
          <>
            <RadioGroup className="dlp-actions" label={t('When sensitive files are shared')}>
              {ACTIONS.map(([v, label, desc]) => (
                <button key={v} role="radio" aria-checked={p.action === v} className={`dlp-action ${p.action === v ? 'on' : ''}`} onClick={() => set({ action: v }, t('Policy set to “{name}”', { name: t(label) }))}>
                  <strong>{t(label)}</strong><span className="muted small">{t(desc)}</span>
                </button>
              ))}
            </RadioGroup>
            <SettingRow title={t('Applies to files with')} desc={t("Lower-severity findings (like a list of email addresses) are still reported but don't trigger the policy.")}>
              <select className="select" value={p.minSeverity || 'medium'} onChange={(e) => set({ minSeverity: e.target.value }, t('Severity threshold saved'))} aria-label={t('Minimum severity')}>
                <option value="high">{t('High severity only')}</option><option value="medium">{t('Medium or high')}</option><option value="low">{t('Any finding')}</option>
              </select>
            </SettingRow>
            <SettingRow title={t('Check public links')} desc={t('“Anyone with the link” shares.')}><Switch checked={!!p.publicLinks} onChange={(v) => set({ publicLinks: v })} label={t('Check public links')} /></SettingRow>
            <SettingRow title={t('Check external sharing')} desc={t("Sharing with people whose email isn't @{domain}.", { domain: state.org.domain })}><Switch checked={!!p.external} onChange={(v) => set({ external: v })} label={t('Check external sharing')} /></SettingRow>
          </>
        )}
      </Section>

      {p.enabled && (
        <Section title={t('What to look for')} desc={t('Pattern detectors. Card numbers and IBANs are checksum-validated to avoid false alarms; list detectors need at least 5 entries.')}>
          <div className="detector-list">
            {DETECTORS.map((d) => (
              <div key={d.id} className="detector-row">
                <span className={`pill ${pillTone(d.severity)}`}>{severityLabel(d.severity)}</span>
                <span className="grow">{detectorName(d.id)}</span>
                <span className="muted small">{fileCount(d.id) ? t('{n, plural, one {# file} other {# files}}', { n: fileCount(d.id) }) : ''}</span>
                <Switch checked={p.detectors?.[d.id] !== false} onChange={(v) => set({ detectors: { ...(p.detectors || {}), [d.id]: v } })} label={detectorName(d.id)} />
              </div>
            ))}
          </div>
        </Section>
      )}

      {p.enabled && (
        <Section title={t('Files with sensitive data')} desc={t('Highest risk first. Fix exposure here, or open a file to review its findings.')}
          actions={<label className="check-row"><input type="checkbox" className="cb" checked={exposedOnly} onChange={(e) => setExposedOnly(e.target.checked)} /> {t('Exposed outside {org} only', { org: state.org.name })}</label>}>
          {!shown.length ? <EmptyState compact icon={ShieldCheck} title={exposedOnly ? t('Nothing sensitive is exposed') : t('No sensitive data found')} text={indexStatus().pending ? t('Some files are still being scanned.') : ''} /> : (
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>{t('File')}</th><th>{t('Found')}</th><th className="hide-sm">{t('Exposure')}</th><th><span className="sr-only">{t('Actions')}</span></th></tr></thead>
                <tbody>
                  {shown.map(({ item, findings, sev, exp, remote: far, location }) => {
                    // A public link on a folder above the file exposes it too: name that folder and limit (or open) it.
                    const parents = parentLinkSources(item, exp);
                    // A file the admin can't open (found on the server): its links can only be limited from here when
                    // every folder exposing it is one the admin has too.
                    const sources = exp.linkSources.map((s) => state.items[s.id]);
                    const canLimit = sources.every((s) => s && canShareItem(state, s));
                    if (far && canLimit) exp = { ...exp, linkSources: sources };
                    const log = (s) => api.logEvent('Public link limited (DLP)', s.name, s.id === item.id ? 'Limited to organization from Data protection' : `Limited to organization from Data protection (exposed “${item.name}”)`, { itemId: s.id });
                    return (
                    <tr key={item.id}>
                      <td>{far
                        ? <span className="dlp-file" title={t('You don’t have access to open this file')}><FileIcon item={item} size={22} /><span className="min0"><span className="truncate block">{item.name}</span><span className="muted small truncate block">{location}{item.ownerName ? ` · ${item.ownerName}` : ''}</span></span></span>
                        : <button className="dlp-file" onClick={() => actions.open(item, [item])}><FileIcon item={item} size={22} /><span className="min0"><span className="truncate block">{item.name}</span><span className="muted small truncate block">{locationOf(state, item)}</span></span></button>}</td>
                      <td><span className={`pill ${pillTone(sev)}`}>{severityLabel(sev)}</span> <span className="small">{summarize(findings, 2)}</span></td>
                      <td className="hide-sm small">
                        {exp.publicLink && <span className="expo bad"><Globe2 size={13} /> {parents.length ? t('Public link on folder “{folder}”', { folder: parents[0].name }) : t('Public link')}</span>}
                        {exp.external.length > 0 && <span className="expo bad"><UserX size={13} /> {t('{n} external', { n: exp.external.length })}</span>}
                        {!isExposed({ exp }) && <span className="expo"><Building2 size={13} /> {t('Internal only')}</span>}
                      </td>
                      <td className="row-actions">
                        {exp.publicLink && (() => {
                          const how = publicLinkAction({ canLimit, parentIds: parents.map((x) => x.id), hasFolder: (id) => !!state.items[id] });
                          if (how === 'limit') return <button className="btn btn-secondary btn-sm" onClick={() => limitExposure({ state, api, ui, t, item, exp, log })}>{parents.length ? t('Limit “{folder}” link', { folder: parents[0].name }) : t('Limit link')}</button>;
                          if (how === 'open-folder') return <button className="btn btn-secondary btn-sm" onClick={() => navigate(folderRoute(state.items[parents[0].id]))}>{t('Open folder')}</button>;
                          const ownerName = item.ownerName || state.users.find((u) => u.id === item.ownerId)?.name;
                          return <span className="muted small">{publicLinkExplanation(t, { folderName: parents[0]?.name, ownerName })}</span>;
                        })()}
                        {exp.external.length > 0 && !far && <button className="btn btn-secondary btn-sm" onClick={() => ui.openDialog('share', { id: item.id })}>{t('Review sharing')}</button>}
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )}

      {events.length > 0 && (
        <Section title={t('Recent data protection events')}>
          <ul className="dlp-events">
            {events.map((a) => <li key={a.id}><ShieldAlert size={13} /> <span className="grow"><strong>{state.users.find((u) => u.id === a.actorId)?.name || t('Someone')}</strong> · {t(a.action)} · {a.target}{a.details ? <span className="muted"> · {a.details}</span> : null}</span><span className="muted small nowrap">{formatDateTime(a.at)}</span></li>)}
          </ul>
        </Section>
      )}
    </>
  );
}

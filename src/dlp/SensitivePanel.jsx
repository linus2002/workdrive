import { useNavigate } from 'react-router-dom';
import { ShieldAlert, Globe2, UserX, Undo2 } from 'lucide-react';
import { useDrive, useMe, canShareItem } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { accessOf, canEdit, folderRoute } from '../store/selectors';
import { limitExposure, parentLinkSources } from './limitLinks';
import { useSearchIndex } from '../search/searchIndex';
import { findingsFor, exposureOf, SEVERITY, topSeverity, detectorById, dismissedFor, canDismissFindings, findingLabel, detectorName, severityLabel } from './dlp';
import { useT } from '../i18n';

/** Details-panel section: sensitive data found in this file and how exposed it currently is. */
export default function SensitivePanel({ item }) {
  const { state, api } = useDrive();
  const ui = useUI();
  const t = useT();
  const me = useMe();
  const navigate = useNavigate();
  useSearchIndex();
  if (item.type !== 'file' || item.trashed || !state.org.policies.dlp?.enabled) return null;
  const findings = findingsFor(state, item);
  const ignored = dismissedFor(item);
  if (!findings.length && !ignored.length) return null;
  const access = accessOf(state, item);
  const canReview = canDismissFindings(state, item, me, access); // who may mark false positives
  const canShare = canEdit(access);
  const exp = exposureOf(state, item);
  // The public link may be a folder's above this file: limiting only the file's own would leave it public.
  const parents = parentLinkSources(item, exp);
  const canLimit = canShare && exp.linkSources.every((s) => canShareItem(state, s));
  const sev = topSeverity(findings);

  return (
    <div className={`details-section dlp-panel ${sev ? `sev-${sev}` : ''}`}>
      <div className="details-section-head"><span><ShieldAlert size={14} /> {t('Sensitive data')}</span></div>
      {findings.length > 0 && (
        <ul className="dlp-findings">
          {findings.map((f) => (
            <li key={f.id}>
              <span className={`pill pill-${SEVERITY[f.severity].tone === 'red' ? 'red' : SEVERITY[f.severity].tone === 'amber' ? 'amber' : 'gray'}`}>{severityLabel(f.severity)}</span>
              <span className="grow min0"><strong>{findingLabel(f.id, f.count)}</strong><span className="muted small block mono">{f.samples.join('  ')}</span></span>
              {canReview && <button className="link-btn" onClick={() => { api.setDlpIgnore(item.id, f.id, true, detectorById[f.id].name); ui.toast(t('Marked “{name}” as not sensitive for this file', { name: detectorName(f.id) }), { type: 'success' }); }}>{t('Not sensitive')}</button>}
            </li>
          ))}
        </ul>
      )}
      {findings.length > 0 && (exp.publicLink || exp.external.length > 0) ? (
        <div className="dlp-exposure">
          {exp.publicLink && (
            <div className="dlp-expo-row"><Globe2 size={14} /> <span className="grow">{parents.length
              ? t('Anyone with the link to the folder “{folder}” can open it.', { folder: parents[0].name })
              : t('Anyone with the link can open it.')}</span>
              {canLimit
                ? <button className="btn btn-secondary btn-sm" onClick={() => limitExposure({ state, api, ui, t, item, exp })}>{parents.length ? t('Limit “{folder}” link', { folder: parents[0].name }) : t('Limit to {org}', { org: state.org.name })}</button>
                : parents.length > 0 && <button className="btn btn-secondary btn-sm" onClick={() => navigate(folderRoute(parents[0]))}>{t('Open folder')}</button>}
            </div>
          )}
          {exp.external.length > 0 && (
            <div className="dlp-expo-row"><UserX size={14} /> <span className="grow">{t('Shared outside the organization with {names}.', { names: exp.external.map((u) => u.name).join(', ') })}</span>
              {canShare && <button className="btn btn-secondary btn-sm" onClick={() => ui.openDialog('share', { id: item.id })}>{t('Review sharing')}</button>}
            </div>
          )}
        </div>
      ) : findings.length > 0 && <div className="muted small">{t('Not shared outside {org}.', { org: state.org.name })}</div>}
      {ignored.length > 0 && (
        <div className="muted small dlp-ignored">
          {t('Marked not sensitive: {names}', { names: ignored.map((id) => detectorName(id)).join(', ') })}
          {canReview && <button className="link-btn" onClick={() => ignored.forEach((id) => api.setDlpIgnore(item.id, id, false, detectorById[id]?.name))}><Undo2 size={12} /> {t('Undo')}</button>}
        </div>
      )}
    </div>
  );
}

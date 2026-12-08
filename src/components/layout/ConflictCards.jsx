import { useEffect } from 'react';
import { GitCompareArrows } from 'lucide-react';
import { useDrive } from '../../store/DriveStore';
import { useT } from '../../i18n';

/** Names people know for the fields an edit can clash on; anything else shows as "other details". */
const FIELD_LABELS = { name: 'Name', description: 'Description', labels: 'Labels', color: 'Colour', meta: 'Custom fields', content: 'Contents', html: 'Contents', book: 'Contents', deck: 'Contents', sharedWith: 'Sharing', link: 'Link settings', lock: 'Check-out', comments: 'Comments', annotations: 'Markup', parentId: 'Location', space: 'Location', trashed: 'Trash' };

/** A short, readable value (text and numbers as they are; anything bigger is only "changed"). */
function shown(v, t) {
  if (v === undefined || v === null || v === '') return <em className="muted">{t('(empty)')}</em>;
  if (typeof v === 'string') return v.length > 80 ? `${v.slice(0, 80)}…` : v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return <em className="muted">{t('(changed)')}</em>;
}

/**
 * Edits the server refused because someone else changed the same thing at the same time (DriveStore conflicts).
 * One card at a time, bottom right: what each person changed, and Keep mine / Keep theirs.
 */
export default function ConflictCards() {
  const { state, api, conflicts } = useDrive();
  const t = useT();
  const live = (conflicts || []).filter((x) => state.items[x.id]);
  // Items deleted (or no longer shared) since: nothing left to choose.
  const gone = (conflicts || []).filter((x) => !state.items[x.id]).map((x) => x.id).join(',');
  useEffect(() => { if (gone) gone.split(',').forEach((id) => api.resolveConflict(id, 'theirs')); }, [gone, api]);
  const c = live[0];
  if (!c) return null;
  const it = state.items[c.id];
  const who = state.users.find((u) => u.id === it.modifiedBy && u.id !== state.meId)?.name || t('Someone else');
  // One row per thing people would recognise (a document's several content fields are one "Contents").
  const rows = [];
  for (const f of c.fields) {
    const label = t(FIELD_LABELS[f] || 'Other details');
    if (rows.some((r) => r.label === label)) continue;
    rows.push({ f, label, mine: c.mine.unset.includes(f) ? undefined : c.mine.set[f], theirs: it[f] });
  }
  return (
    <div className="conflict-card pop-in" role="alertdialog" aria-labelledby="conflict-title" aria-describedby="conflict-desc">
      <div className="conflict-head">
        <GitCompareArrows size={18} aria-hidden="true" />
        <strong id="conflict-title" className="grow">{t('Changed by two people at once')}</strong>
        {live.length > 1 && <span className="muted small">{t('1 of {n}', { n: live.length })}</span>}
      </div>
      <p id="conflict-desc" className="small">{t('{who} changed “{name}” while you were changing it. Their version is showing now. Which one should stay?', { who, name: it.name })}</p>
      <table className="conflict-table small">
        <thead><tr><th><span className="sr-only">{t('Field')}</span></th><th>{t('Yours')}</th><th>{t('Theirs')}</th></tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.f}><th scope="row">{r.label}</th><td>{shown(r.mine, t)}</td><td>{shown(r.theirs, t)}</td></tr>)}
        </tbody>
      </table>
      <div className="btn-row end">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => api.resolveConflict(c.id, 'theirs')}>{t('Keep theirs')}</button>
        <button type="button" className="btn btn-primary btn-sm" onClick={() => api.resolveConflict(c.id, 'mine')}>{t('Keep mine')}</button>
      </div>
    </div>
  );
}

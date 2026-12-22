import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Inbox, Plus, Copy, QrCode, ExternalLink, Trash2, ChevronDown, ChevronRight, KeyRound, CalendarClock, UserRound } from 'lucide-react';
import { useDrive } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { locationOf, requestTarget, isGuestMe } from '../store/selectors';
import { formatDate, formatDateTime, toDateInput, fromDateInput } from '../utils/format';
import { requestStatus, requestUrl } from '../utils/sharing';
import PageHeader from '../components/layout/PageHeader';
import { EmptyState, Switch, FileIcon } from '../components/common';
import { useT } from '../i18n';

/**
 * Where a request's uploads land: the request's folder itself, with the path to it ("My Folders / Clients / Intake"),
 * not the folder that contains it.
 */
export const requestDestination = (state, folder) => `${locationOf(state, folder)} / ${folder.name}`;

const STATUS = { active: ['Active', 'pill-green'], expired: ['Expired', 'pill-gray'], closed: ['Closed', 'pill-amber'] };

export default function FileRequestsView() {
  const t = useT();
  const { state, api } = useDrive();
  const ui = useUI();
  const [open, setOpen] = useState(null);
  // Changing when a request closes (also how an expired request is reopened).
  const [dateEdit, setDateEdit] = useState(null); // null | { id, value: 'YYYY-MM-DD', error }
  const saveDate = (e, r, clear = false) => {
    e?.preventDefault();
    const expires = clear ? null : fromDateInput(dateEdit.value);
    if (!clear && (!expires || expires < Date.now())) { setDateEdit({ ...dateEdit, error: t('Choose today or a later date') }); return; }
    const wasExpired = r.expires && r.expires < Date.now();
    api.updateFileRequest(r.id, { expires, ...(wasExpired ? { enabled: true } : {}) });
    api.logEvent('File request updated', r.title, expires ? `Closes ${formatDate(expires)}` : 'No closing date');
    ui.toast(expires
      ? (wasExpired ? t('“{name}” now closes {date} and is open again', { name: r.title, date: formatDate(expires) }) : t('“{name}” now closes {date}', { name: r.title, date: formatDate(expires) }))
      : t('“{name}” no longer closes automatically', { name: r.title }), { type: 'success' });
    setDateEdit(null);
  };
  const requests = (state.fileRequests || []).filter((r) => r.createdBy === state.meId).sort((a, b) => b.createdAt - a.createdAt);
  const guest = isGuestMe(state);
  const disabled = !state.org.policies.fileRequests || guest;

  const copy = async (r) => {
    try { await navigator.clipboard.writeText(requestUrl(r.id)); ui.toast(t('Upload link copied'), { type: 'success' }); } catch { ui.toast(requestUrl(r.id), { type: 'info', duration: 8000 }); }
  };
  const remove = (r) => ui.openDialog('confirm', {
    title: t('Delete “{name}”?', { name: r.title }), message: t('The upload link stops working. Files already received stay in the folder.'), confirmLabel: t('Delete request'), danger: true,
    onConfirm: () => { api.deleteFileRequest(r.id); ui.toast(t('File request deleted'), { type: 'success' }); },
  });

  return (
    <div className="page">
      <PageHeader title={t('File Requests')} subtitle={t('Upload-only links that let anyone send files into your folders.')}
        actions={<button className="btn btn-primary" onClick={() => ui.openDialog('fileRequest', {})} disabled={disabled}><Plus size={16} /> {t('New request')}</button>} />
      <div className="page-scroll">
        {guest ? <div className="banner info">{t('Guests can’t create file requests.')}</div>
          : disabled && <div className="banner warning">{t('Your administrator has turned off file requests. Existing links no longer accept uploads.')}</div>}
        {!requests.length ? (
          <EmptyState icon={Inbox} title={t('No file requests yet')} text={t('Create a request, share the link, and uploads land straight in the folder you choose.')}
            action={<button className="btn btn-primary" onClick={() => ui.openDialog('fileRequest', {})} disabled={disabled}><Plus size={16} /> {t('New request')}</button>} />
        ) : (
          <div className="request-list">
            {requests.map((r) => {
              const dest = requestTarget(state, r); // a folder, or the top of My Folders / a team folder
              const gone = !dest;
              const st = gone ? 'closed' : requestStatus(r, Date.now(), state); // closed while the admin has file requests turned off
              const files = r.uploads.reduce((n, u) => n + u.fileNames.length, 0);
              const expanded = open === r.id;
              return (
                <div key={r.id} className="request-item">
                  <div className="request-row">
                    <button className="icon-btn" onClick={() => setOpen(expanded ? null : r.id)} aria-expanded={expanded} aria-label={expanded ? t('Hide uploads') : t('Show uploads')}>
                      {expanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                    </button>
                    <span className="request-ic"><Inbox size={18} /></span>
                    <div className="grow min0">
                      <div className="strong truncate">{r.title}</div>
                      <div className="muted small truncate">
                        {gone ? t('Folder deleted') : <Link to={dest.route} className="cell-loc-link" title={t('Uploads go to {place}', { place: dest.label })}>{dest.label}</Link>}
                        {' · '}{t('{n, plural, one {# file received} other {# files received}}', { n: files })}
                        {r.expires && <> · <CalendarClock size={12} /> {st === 'expired' ? t('closed {date}', { date: formatDate(r.expires) }) : t('closes {date}', { date: formatDate(r.expires) })}</>}
                        {(r.secretHash || r.secret) && <> · <KeyRound size={12} /> {t('password')}</>}
                      </div>
                    </div>
                    <span className={`pill ${STATUS[st][1]}`}>{t(STATUS[st][0])}</span>
                    <Switch checked={r.enabled && st !== 'expired'} onChange={(v) => { api.updateFileRequest(r.id, { enabled: v }); ui.toast(v ? t('Request reopened') : t('Request closed'), { type: 'success' }); }}
                      label={st === 'expired' ? t('Expired: use Closing date to reopen') : r.enabled ? t('Accepting uploads') : t('Closed')} disabled={gone || st === 'expired'} />
                    <button className="icon-btn" onClick={() => setDateEdit(dateEdit?.id === r.id ? null : { id: r.id, value: toDateInput(r.expires), error: '' })} aria-label={t('Change closing date')} data-tip={t('Closing date')} aria-expanded={dateEdit?.id === r.id} disabled={gone}><CalendarClock size={16} /></button>
                    <button className="icon-btn" onClick={() => copy(r)} aria-label={t('Copy upload link')} data-tip={t('Copy link')} disabled={st !== 'active'}><Copy size={16} /></button>
                    <button className="icon-btn" onClick={() => ui.openDialog('linkTools', { requestId: r.id })} aria-label={t('QR code for upload link')} data-tip={t('QR code')} disabled={gone}><QrCode size={16} /></button>
                    <a className="icon-btn" href={requestUrl(r.id)} target="_blank" rel="noreferrer" aria-label={t('Open upload page')} data-tip={t('Open upload page')}><ExternalLink size={16} /></a>
                    <button className="icon-btn" onClick={() => remove(r)} aria-label={t('Delete request')} data-tip={t('Delete')}><Trash2 size={16} /></button>
                  </div>
                  {dateEdit?.id === r.id && (
                    <form className="request-date" onSubmit={(e) => saveDate(e, r)}>
                      <label className="field"><span className="field-label">{t('Closes on')}</span>
                        <input type="date" className="input" min={toDateInput(Date.now())} value={dateEdit.value} onChange={(e) => setDateEdit({ ...dateEdit, value: e.target.value, error: '' })} autoFocus />
                        {dateEdit.error && <span className="field-error">{dateEdit.error}</span>}
                      </label>
                      <div className="btn-row">
                        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDateEdit(null)}>{t('Cancel')}</button>
                        {r.expires && <button type="button" className="btn btn-secondary btn-sm" onClick={() => saveDate(null, r, true)}>{t('No closing date')}</button>}
                        <button className="btn btn-primary btn-sm" disabled={!dateEdit.value}>{t('Save')}</button>
                      </div>
                    </form>
                  )}
                  {expanded && (
                    <div className="request-uploads">
                      {r.message && <p className="muted small">“{r.message}”</p>}
                      {!r.uploads.length && <div className="muted small">{t('Nothing uploaded yet.')}</div>}
                      {r.uploads.map((u) => (
                        <div key={u.id} className="upload-entry">
                          <UserRound size={16} className="muted" />
                          <div className="grow min0">
                            <div className="small"><strong>{u.name}</strong>{u.email && <span className="muted"> · {u.email}</span>} <span className="muted">· {formatDateTime(u.at)}</span></div>
                            <div className="chip-row">
                              {u.fileIds.map((fid, i) => {
                                const it = state.items[fid];
                                return it && !it.trashed
                                  ? <Link key={fid} className="chip" to={`${dest?.route || '/folders'}?highlight=${fid}&preview=${fid}`}><FileIcon item={it} size={14} /> {it.name}</Link>
                                  : <span key={fid} className="chip muted">{t('{name} (removed)', { name: u.fileNames[i] })}</span>;
                              })}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

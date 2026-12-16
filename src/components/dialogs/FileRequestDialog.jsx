import { useState } from 'react';
import { Inbox, Copy, CheckCircle2, QrCode, Eye, EyeOff } from 'lucide-react';
import { useDrive } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { requestTarget } from '../../store/selectors';
import { toDateInput, fromDateInput, pastDateError } from '../../utils/format';
import { requestUrl } from '../../utils/sharing';
import { hashSecret } from '../../data/storage/secrets';
import { Modal, Switch } from '../common';
import { FolderSelect } from './FileDialogs';
import { useT } from '../../i18n';

// Renders a translated sentence whose {placeholder} is an element (e.g. a bold name).
const rich = (s, el) => { const [a, b = ''] = s.split('\u0000'); return <>{a}{el}{b}</>; };

/** Create an upload-only link into a folder. Without folderId, the user picks the folder. */
export default function FileRequestDialog({ folderId, onClose }) {
  const { state, api } = useDrive();
  const ui = useUI();
  const { toast } = ui;
  const t = useT();
  // The destination, as FolderSelect keys it ("space|folderId"; the top of My Folders or a team folder has no id).
  // Any folder the person can add files to, including the top of My Folders and team folders they can edit.
  const [dest, setDest] = useState(() => (folderId ? `${state.items[folderId]?.space || 'my'}|${folderId}` : 'my|'));
  const [space, destId = ''] = dest.split('|');
  const folder = requestTarget(state, { folderId: destId || null, space }); // { name, … } | null
  const [title, setTitle] = useState(folder ? t('Files for {name}', { name: folder.name }) : '');
  const pickDest = (v) => {
    const [sp, id = ''] = v.split('|');
    const next = requestTarget(state, { folderId: id || null, space: sp });
    if (!title.trim() || (folder && title === t('Files for {name}', { name: folder.name }))) setTitle(next ? t('Files for {name}', { name: next.name }) : '');
    setDest(v);
  };
  const [message, setMessage] = useState('');
  const [expires, setExpires] = useState(toDateInput(Date.now() + 14 * 86400000));
  const [usePwd, setUsePwd] = useState(false);
  const [pwd, setPwd] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [requireIdentity, setRequireIdentity] = useState(true);
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(false);

  const err = !state.org.policies.fileRequests ? t('File requests are turned off by your administrator')
    : !folder ? t('Choose a folder') : !title.trim() ? t('Give the request a title') : usePwd && pwd.length < 4 ? t('Password must be at least 4 characters') : pastDateError(expires) && t(pastDateError(expires));

  const copy = async (url) => {
    try { await navigator.clipboard.writeText(url); toast(t('Upload link copied'), { type: 'success' }); } catch { toast(url, { type: 'info', duration: 8000 }); }
  };

  const submit = async (e) => {
    e.preventDefault();
    if (err || busy) return;
    setBusy(true);
    try {
      // Only a PBKDF2 digest of the password is stored.
      const secretHash = usePwd ? await hashSecret(pwd) : null;
      const id = api.createFileRequest({
        folderId: destId || null, space, title, message, requireIdentity,
        expires: fromDateInput(expires),
        secretHash,
      });
      setCreated(id);
    } catch (ex) {
      toast(ex?.message || t('Could not create the request'), { type: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (created) {
    const url = requestUrl(created);
    return (
      <Modal title={t('File request created')} onClose={onClose} width={500} icon={<CheckCircle2 size={20} />}
        footer={<><a className="btn btn-secondary" href={url} target="_blank" rel="noreferrer">{t('Open upload page')}</a><button className="btn btn-primary" onClick={onClose}>{t('Done')}</button></>}>
        <p className="muted">{rich(usePwd ? t('Send this link to anyone. They can upload into {folder} without seeing its contents, after entering the password you set.', { folder: '\u0000' }) : t('Send this link to anyone. They can upload into {folder} without seeing its contents.', { folder: '\u0000' }), <strong>{folder?.name}</strong>)}</p>
        <div className="link-url">
          <input className="input" readOnly value={url} onFocus={(e) => e.target.select()} aria-label={t('Upload link')} />
          <button className="btn btn-secondary" onClick={() => copy(url)}><Copy size={14} /> {t('Copy')}</button>
        </div>
        <button className="btn btn-secondary btn-sm qr-inline" onClick={() => ui.pushDialog('linkTools', { requestId: created })}><QrCode size={14} /> {t('Get a QR code')}</button>
      </Modal>
    );
  }

  return (
    <Modal title={t('Request files')} subtitle={t('Collect files from anyone, even without a WorkDrive account')} onClose={onClose} width={520} icon={<Inbox size={20} />}
      footer={<><button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button><button className="btn btn-primary" type="submit" form="fr-form" disabled={!!err || busy}>{busy ? t('Creating…') : t('Create link')}</button></>}>
      <form id="fr-form" className="form" onSubmit={submit}>
        {!folderId ? (
          <div className="field"><span className="field-label">{t('Upload into')}</span>
            <FolderSelect value={dest} onChange={pickDest} label={t('Upload into')} />
          </div>
        ) : <div className="muted small">{rich(t('Uploads go to {folder}.', { folder: '\u0000' }), <strong>{folder?.name}</strong>)}</div>}
        <label className="field"><span className="field-label">{t('Title')}</span><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} /></label>
        <label className="field"><span className="field-label">{t('Instructions')} <span className="muted">{t('(optional)')}</span></span>
          <textarea className="input textarea" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t('e.g. Please upload signed contracts as PDF.')} />
        </label>
        <div className="form-grid">
          <label className="field"><span className="field-label">{t('Closes on')}</span>
            <input className="input" type="date" value={expires} min={toDateInput(Date.now())} onChange={(e) => setExpires(e.target.value)} aria-invalid={!!pastDateError(expires) || undefined} />
            {pastDateError(expires) && <span className="field-error">{t(pastDateError(expires))}</span>}
          </label>
          <div className="field"><span className="field-label">{t('Ask for name and email')}</span><Switch checked={requireIdentity} onChange={setRequireIdentity} label={t('Ask for name and email')} /></div>
        </div>
        <div className="field">
          <div className="row-between"><span className="field-label">{t('Password protect')}</span><Switch checked={usePwd} onChange={setUsePwd} label={t('Password protect')} /></div>
          {usePwd && (
            <span className="pwd-field">
              <input className="input" type={showPwd ? 'text' : 'password'} value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder={t('Password uploaders must enter')} autoComplete="new-password" aria-label={t('Upload page password')} />
              <button type="button" className="icon-btn sm" onClick={() => setShowPwd(!showPwd)} aria-label={showPwd ? t('Hide password') : t('Show password')} aria-pressed={showPwd}>{showPwd ? <EyeOff size={15} /> : <Eye size={15} />}</button>
            </span>
          )}
        </div>
        {err && (title || usePwd) && <span className="field-error">{err}</span>}
      </form>
    </Modal>
  );
}

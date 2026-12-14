import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { UserMinus, AlertTriangle, CheckCircle2, FolderOpen, Info } from 'lucide-react';
import { useDrive } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { formatSize } from '../utils/format';
import { Modal, Avatar } from '../components/common';
import { offboardSummary, transferCandidates, DEFAULT_OFFBOARD } from './offboard';
import { useT } from '../i18n';
import { isServerMode, serverApi } from '../data/storage';

/**
 * Offboard a departing user: review everything they own or are responsible for, pick who takes it over,
 * then transfer it and close the account. `account` presets the outcome ('deactivate' | 'delete').
 */
/**
 * What the server does for an offboarding (op 'transfer': their files; op 'revoke': their shares and locks), so it
 * reaches items the admin can't open or doesn't manage.
 */
export function offboardServerOps(userId, to, { transfer, shares, locks }) {
  const ops = [];
  if (transfer) ops.push({ c: 'users', id: userId, op: 'transfer', to });
  if (shares || locks) ops.push({ c: 'users', id: userId, op: 'revoke', shares: !!shares, locks: !!locks });
  return ops;
}

export default function OffboardDialog({ userId, account = 'deactivate', onClose }) {
  const { state, api } = useDrive();
  const t = useT();
  const ui = useUI();
  const navigate = useNavigate();
  const user = state.users.find((u) => u.id === userId);
  const sum = useMemo(() => (user ? offboardSummary(state, userId) : null), [state, userId, user]);
  const people = transferCandidates(state, userId);
  const [to, setTo] = useState(state.meId);
  const [opt, setOpt] = useState({ ...DEFAULT_OFFBOARD, account });
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  // On a server, what they own is counted there: the server transfers all of it, including files the admin can't
  // open (this browser only has what the admin can see). undefined: still counting; null: couldn't ask.
  const server = isServerMode();
  const [remote, setRemote] = useState(undefined);
  useEffect(() => {
    if (!server) return undefined;
    let live = true;
    serverApi.offboardSummary(userId).then((r) => { if (live) setRemote(r); }, () => { if (live) setRemote(null); });
    return () => { live = false; };
  }, [server, userId]);
  if (!user && !result) return null;
  const toUser = state.users.find((u) => u.id === to);
  const set = (k) => (e) => setOpt((o) => ({ ...o, [k]: e.target.checked }));

  if (result) {
    const r = result;
    const lines = [
      r.files && r.folders ? t('{files, plural, one {# file} other {# files}} and {folders, plural, one {# folder} other {# folders}} now owned by {name}', { files: r.files, folders: r.folders, name: r.toName })
        : r.files ? t('{n, plural, one {# file} other {# files}} now owned by {name}', { n: r.files, name: r.toName })
          : r.folders ? t('{n, plural, one {# folder} other {# folders}} now owned by {name}', { n: r.folders, name: r.toName }) : null,
      r.movedToMe > 0 && t('{n, plural, one {# item} other {# items}} from their own space moved to My Folders → “{folder}”', { n: r.movedToMe, folder: r.folderName }),
      r.tasks > 0 && t('{n, plural, one {# open task} other {# open tasks}} reassigned', { n: r.tasks }),
      r.approvals > 0 && t('{name} replaces them on {n, plural, one {# pending approval} other {# pending approvals}}', { name: r.toName, n: r.approvals }),
      r.requested > 0 && t('{n, plural, one {# approval request} other {# approval requests}} handed over', { n: r.requested }),
      r.fileRequests > 0 && t('{n, plural, one {# file request} other {# file requests}} transferred', { n: r.fileRequests }),
      r.locks > 0 && t('{n, plural, one {# lock} other {# locks}} released', { n: r.locks }),
      r.shares > 0 && t('Removed from {n, plural, one {# shared item} other {# shared items}}', { n: r.shares }),
      r.teams > 0 && t('Removed from {n, plural, one {# team folder} other {# team folders}}', { n: r.teams }),
      r.promoted.length > 0 && t('{name} is now Admin of {teams}', { name: r.toName, teams: r.promoted.join(', ') }),
      r.sessions > 0 && t('{n, plural, one {# session} other {# sessions}} signed out', { n: r.sessions }),
      r.account === 'delete' ? t('Account deleted') : r.account === 'deactivate' ? t('Account deactivated (history kept; can be reactivated)') : t('Account left active'),
    ].filter(Boolean);
    return (
      <Modal title={t('{name} has been offboarded', { name: r.name })} icon={<CheckCircle2 size={18} />} onClose={onClose} width={520}
        footer={<>
          {r.folderId && <button className="btn" onClick={() => { onClose(); navigate(`/folders/${r.folderId}`); }}><FolderOpen size={15} /> {t('Open transferred files')}</button>}
          <button className="btn btn-primary" onClick={onClose}>{t('Done')}</button>
        </>}>
        <ul className="offb-result">{lines.map((l) => <li key={l}><CheckCircle2 size={14} /> {l}</li>)}</ul>
        <p className="muted small">{t('Recorded in the audit log as “User offboarded”.')}</p>
      </Modal>
    );
  }

  const counting = server && remote === undefined;
  const own = server && remote
    ? { n: remote.owned, files: remote.files, size: remote.size, places: remote.places, personal: remote.personal }
    : { n: sum.owned.length, files: sum.ownedFiles.length, size: sum.ownedSize, places: sum.ownedPlaces, personal: sum.personal.length };
  const personalCount = own.personal;
  // Shared with them and checked out by them: on a server, counted (and changed) there, over every item.
  const shareCount = server && remote ? remote.sharedWithThem : sum.sharedWithThem.length;
  const lockCount = server && remote && remote.locks !== undefined ? remote.locks : sum.locks.length;
  const folderName = server ? `Files from ${user.name}` : `Transferred from ${user.name}`;
  const rows = [
    { k: 'transferFiles', n: counting ? 0 : own.n, label: t('Transfer ownership of their files and folders'), detail: counting ? t('Counting their files…') : own.n ? t('{files, plural, one {# file} other {# files}} ({size}) in {places, plural, one {# place} other {# places}}. Sharing on them stays as it is.', { files: own.files, size: formatSize(own.size), places: own.places }) + (personalCount && (server || to === state.meId) ? ' ' + t('Items in their own space go to My Folders → “{folder}”.', { folder: folderName }) : '') : t('They don’t own any files.') },
    { k: 'reassignTasks', n: sum.tasks.length, label: t('Reassign their open tasks'), detail: sum.tasks.map((k) => k.title).join(' · ') },
    { k: 'replaceApprover', n: sum.approving.length, label: t('Replace them as an approver'), detail: t('{n, plural, one {# pending approval} other {# pending approvals}} waiting on them', { n: sum.approving.length }) },
    { k: 'handoverApprovals', n: sum.requested.length, label: t('Hand over approvals they requested'), detail: t('{n, plural, one {# pending request} other {# pending requests}}', { n: sum.requested.length }) },
    { k: 'transferRequests', n: sum.fileRequests.length, label: t('Transfer their file requests'), detail: sum.fileRequests.map((f) => f.title || f.name || t('File request')).join(' · ') },
    { k: 'releaseLocks', n: counting ? 0 : lockCount, label: t('Release files they have checked out'), detail: [sum.locks.map((i) => i.name).join(' · '), lockCount > sum.locks.length ? t('{n, plural, one {# more you can’t open} other {# more you can’t open}}', { n: lockCount - sum.locks.length }) : ''].filter(Boolean).join(' · ') },
    { k: 'removeShares', n: counting ? 0 : shareCount, label: t('Remove their access to files shared with them'), detail: t('{n, plural, one {# item} other {# items}} shared with them', { n: shareCount }) },
    { k: 'leaveTeams', n: sum.teams.length, label: t('Remove them from team folders'), detail: sum.teams.map((m) => (m.soleAdmin ? t('{team} ({role}, only Admin: {name} becomes Admin)', { team: m.team.name, role: t(m.role), name: toUser?.name || t('the new owner') }) : `${m.team.name} (${t(m.role)})`)).join(' · ') },
  ];
  const needsTo = rows.some((x) => x.n > 0 && opt[x.k] && x.k !== 'releaseLocks' && x.k !== 'removeShares' && x.k !== 'leaveTeams') || sum.teams.some((t) => t.soleAdmin);
  const del = opt.account === 'delete';
  const blocked = del && own.n > 0 && !opt.transferFiles;
  // What the checkbox shows is what happens: nothing to transfer (or it's unticked) means no transfer.
  const transfer = !!opt.transferFiles && own.n > 0;

  const run = async () => {
    // On a server, the server moves their files, takes them off shared items and releases their locks itself: on
    // every item, including ones only they could see (an admin's browser only has what the admin can see, and the
    // server refuses sharing changes on items the admin doesn't manage). Everything else is handed over here.
    let moved = null;
    let revoked = null;
    const ops = server ? offboardServerOps(userId, to, { transfer, shares: (opt.removeShares || del) && shareCount > 0, locks: opt.releaseLocks && lockCount > 0 }) : [];
    if (ops.length) {
      setBusy(true);
      try {
        const res = await serverApi.ops(ops);
        if (res.rejected?.length) throw new Error(res.rejected[0].reason);
        if (transfer) moved = res.transferred || { files: 0, folders: 0 };
        revoked = res.revoked || null;
      } catch (e) { setBusy(false); ui.toast(transfer ? t('Could not transfer their files: {error}', { error: e.message }) : t('Could not offboard this user: {error}', { error: e.message }), { type: 'error', duration: 8000 }); return; }
      setBusy(false);
    }
    const r = api.offboardUser(userId, { ...opt, newOwnerId: to, transferFiles: transfer && !moved && !server, revokedOnServer: server });
    if (!r) { ui.toast(t('Could not offboard this user'), { type: 'error' }); return; }
    setResult({ ...r, ...(moved ? { files: moved.files, folders: moved.folders, folderId: moved.folderId, movedToMe: moved.folderId && to === state.meId ? 1 : 0 } : {}), ...(server ? { shares: revoked?.shares || 0, locks: revoked?.locks || 0 } : {}), name: user.name, toName: toUser?.name, account: opt.account, folderName: moved ? `Files from ${user.name}` : `Transferred from ${user.name}` });
  };

  return (
    <Modal title={t('Offboard {name}', { name: user.name })} subtitle={user.email} icon={<UserMinus size={18} />} onClose={onClose} width={620} className="offb-modal"
      footer={<>
        <button className="btn" onClick={onClose}>{t('Cancel')}</button>
        <button className={`btn ${del ? 'btn-danger' : 'btn-primary'}`} disabled={busy || counting || blocked || (needsTo && !to)} onClick={run}>{del ? t('Transfer and delete user') : opt.account === 'deactivate' ? t('Transfer and deactivate') : t('Transfer')}</button>
      </>}>
      <div className="offb-who">
        <Avatar user={user} size={36} />
        <div className="min0"><div className="strong">{user.name}</div><div className="muted small">{[user.title, user.dept, user.role && t(user.role)].filter(Boolean).join(' · ')}</div></div>
        <span className="offb-arrow" aria-hidden>→</span>
        <label className="field offb-to"><span className="field-label">{t('Transfer to')}</span>
          <select className="select" value={to} onChange={(e) => setTo(e.target.value)} aria-label={t('Transfer to')}>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.id === state.meId ? ` ${t('(you)')}` : ''}{p.status === 'invited' ? ` ${t('(invited)')}` : ''}</option>)}
          </select>
        </label>
      </div>

      <div className="offb-list" role="group" aria-label={t('What to hand over')}>
        {rows.map((x) => (
          <label key={x.k} className={`offb-row ${x.n ? '' : 'is-empty'}`}>
            <input type="checkbox" checked={!!opt[x.k] && x.n > 0} disabled={!x.n} onChange={set(x.k)} />
            <span className="offb-text">
              <span className="offb-label">{x.label} <span className="pill pill-gray">{x.n}</span></span>
              {x.n > 0 && x.detail && <span className="muted small offb-detail">{x.detail}</span>}
            </span>
          </label>
        ))}
      </div>
      {sum.sessions.length > 0 && opt.account !== 'keep' && <div className="offb-note"><Info size={14} /> {t('{n, plural, one {# active session} other {# active sessions}} will be signed out.', { n: sum.sessions.length })}</div>}

      <div className="field"><span className="field-label">{t('Their account')}</span>
        <div className="offb-accounts">
          {[['deactivate', t('Deactivate'), t('They can’t sign in; their name stays on history. Can be reactivated.')], ['delete', t('Delete'), t('Removes the account. History keeps the actions but not the person.')], ['keep', t('Keep active'), t('Only hand over the work (e.g. moving to another role).')]].map(([v, l, d]) => (
            <label key={v} className={`offb-acct ${opt.account === v ? 'is-on' : ''}`}>
              <input type="radio" name="offb-account" value={v} checked={opt.account === v} onChange={() => setOpt((o) => ({ ...o, account: v }))} />
              <span><span className="strong">{l}</span><span className="muted small">{d}</span></span>
            </label>
          ))}
        </div>
      </div>
      {server && remote === null && <div className="field-warn"><AlertTriangle size={13} /> {t('Couldn’t count their files on the server; the numbers above only include files you can open.')}</div>}
      {blocked && <div className="field-warn"><AlertTriangle size={13} /> {t('Transfer their files first: deleting the account would leave {n, plural, one {# item} other {# items}} without an owner.', { n: own.n })}</div>}
    </Modal>
  );
}

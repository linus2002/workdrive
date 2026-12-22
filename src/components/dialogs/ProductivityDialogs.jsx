import { useMemo, useState } from 'react';
import { CheckSquare, BadgeCheck, Keyboard, X, AlertTriangle } from 'lucide-react';
import { useDrive } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { peopleWithAccess, accessOf, canEdit } from '../../store/selectors';
import { toDateInput, fromDateInput, pastDateError } from '../../utils/format';
import { Modal, Avatar, FileIcon, RadioGroup } from '../common';
import { useT } from '../../i18n';
import { canShareItem } from '../../sharing/canShare';
import { isGuest, defaultGuestExpiry, sharingPolicyBlock } from '../../sharing/guests';
import { checkShare, isExternalUser } from '../../dlp/dlp';

// Date-only fields: read and written in the Settings time zone (same as the dates shown in lists), so saving doesn't shift the day.
const ACTIVE_ROW = { background: 'var(--bg-hover)' }; // the row picked with the arrow keys looks hovered (as in the Share dialog)

export const endOfDay = (dateStr) => fromDateInput(dateStr);

/** The due date a task dialog starts with: an existing task keeps its date, or no date; a new one defaults to two days out. */
export const initialTaskDue = (existing, now = Date.now()) => (existing ? toDateInput(existing.due) : toDateInput(now + 2 * 86400000));

/** People to pick from: those with access first, then everyone else (flagged). */
function usePeople(item, { includeMe = true } = {}) {
  const { state } = useDrive();
  return useMemo(() => {
    const withAccess = new Set(peopleWithAccess(state, item).map((u) => u.id));
    return state.users
      .filter((u) => u.status !== 'disabled' && (includeMe || u.id !== state.meId))
      .map((u) => ({ ...u, hasAccess: withAccess.has(u.id) || u.id === state.meId }))
      .sort((a, b) => (a.id === state.meId ? -1 : b.id === state.meId ? 1 : 0) || Number(b.hasAccess) - Number(a.hasAccess) || a.name.localeCompare(b.name));
  }, [state, item, includeMe]);
}

/**
 * People picked for a task or an approval who can't open the item: can it be shared with them as Viewer from here?
 * { canShare, policyBlock }: policyBlock is why the sharing policy or data protection refuses (null when it doesn't).
 * Sharing follows the same rules as the Share dialog.
 */
export function shareGate(state, item, noAccess, t) {
  const canShare = canShareItem(state, item);
  const external = noAccess.filter((p) => isExternalUser(state, p));
  const policyBlock = external.map((p) => sharingPolicyBlock(state, p.email)).find(Boolean)
    || (external.length && checkShare(state, item, 'external').decision !== 'allow' ? t('This file contains sensitive data, so it can’t be shared outside the organization from here.') : null);
  return { canShare, policyBlock };
}

/**
 * Share the item as Viewer with those of these people who can't open it yet (guests get the usual time limit).
 * Someone who already has access (directly, through a folder above, or as a team member) is left as they are: a
 * Viewer entry on the item would override a higher inherited role. An entry of theirs that grants nothing (expired,
 * or "no access") is replaced. False when the change was refused.
 */
export function shareAsViewer(state, api, itemId, people) {
  const item = state.items[itemId];
  const add = people.filter((p) => accessOf({ ...state, meId: p.id }, item) === 'none');
  if (!add.length) return true;
  const now = Date.now();
  const expires = defaultGuestExpiry(state);
  const ids = new Set(add.map((p) => p.id));
  const cur = (item?.sharedWith || []).filter((s) => !ids.has(s?.userId));
  const entries = add.map((p) => ({ userId: p.id, role: 'viewer', sharedAt: now, sharedBy: state.meId, ...((isExternalUser(state, p) || isGuest(state, p)) && expires ? { expires } : {}) }));
  return api.setShares(itemId, [...cur, ...entries]) !== false;
}

/* ------------------------------------------------------------------ */
/* Task: create or edit                                                */
/* ------------------------------------------------------------------ */
export function TaskDialog({ itemId, taskId, onClose }) {
  const { state, api } = useDrive();
  const ui = useUI();
  const t = useT();
  const existing = taskId ? state.tasks.find((x) => x.id === taskId) : null;
  const item = state.items[existing?.itemId || itemId];
  const people = usePeople(item);
  const [title, setTitle] = useState(existing?.title || '');
  const [note, setNote] = useState(existing?.note || '');
  const [assigneeId, setAssigneeId] = useState(existing?.assigneeId || state.meId);
  const [due, setDue] = useState(() => initialTaskDue(existing));
  const [priority, setPriority] = useState(existing?.priority || 'normal');
  const [shareToo, setShareToo] = useState(true);
  if (!item) return null;
  const assignee = people.find((p) => p.id === assigneeId);
  // An overdue task can keep its date; a newly picked date can't be in the past.
  const dueErr = due !== toDateInput(existing?.due) && pastDateError(due) ? t(pastDateError(due)) : null;
  // Someone who can't open the item would never see the task (their Tasks page only lists what they can open):
  // share it with them as Viewer when assigning, or don't assign it. The same rule as approvers (ApprovalDialog).
  const noAccess = assignee && !assignee.hasAccess ? assignee : null;
  const gate = noAccess ? shareGate(state, item, [noAccess], t) : null;
  const folder = item.type === 'folder';
  const shareProblem = !noAccess ? null
    : !gate.canShare ? (folder ? t('{names} can’t open this folder, and you can’t share it. Ask its owner to share it with them, or choose someone else.', { names: noAccess.name }) : t('{names} can’t open this file, and you can’t share it. Ask its owner to share it with them, or choose someone else.', { names: noAccess.name }))
      : gate.policyBlock ? `${gate.policyBlock} ${t('Choose someone who can open the file.')}`
        : !shareToo ? t('{name} must be able to open it to work on the task. Share it with them, or choose someone else.', { name: noAccess.name }) : null;
  const err = !title.trim() ? t('Describe the task') : dueErr || shareProblem;

  const submit = (e) => {
    e.preventDefault();
    if (err) return;
    if (noAccess && !shareAsViewer(state, api, item.id, [noAccess])) { ui.toast(t('Couldn’t share it with {name}. The task wasn’t assigned.', { name: noAccess.name }), { type: 'error' }); return; }
    if (existing) {
      api.updateTask(existing.id, { title: title.trim(), note: note.trim(), assigneeId, due: endOfDay(due), priority });
      ui.toast(t('Task updated'), { type: 'success' });
    } else {
      api.createTask({ itemId: item.id, title, note, assigneeId, due: endOfDay(due), priority });
      ui.toast(assigneeId === state.meId ? t('Task added to your list') : t('Task assigned to {name}', { name: assignee?.name }), { type: 'success' });
    }
    onClose();
  };

  return (
    <Modal title={existing ? t('Edit task') : t('Add task')} onClose={onClose} width={500} icon={<CheckSquare size={20} />}
      footer={<><button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button><button className="btn btn-primary" type="submit" form="task-form" disabled={!!err}>{existing ? t('Save') : t('Add task')}</button></>}>
      <form id="task-form" className="form" onSubmit={submit}>
        <div className="on-item"><FileIcon item={item} size={20} /><span className="truncate">{item.name}</span></div>
        <label className="field"><span className="field-label">{t('Task')}</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('e.g. Review the pricing section')} maxLength={140} data-autofocus />
        </label>
        <div className="form-grid">
          <label className="field"><span className="field-label">{t('Assign to')}</span>
            <select className="select full" value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              {people.map((p) => <option key={p.id} value={p.id}>{p.id === state.meId ? t('{name} (me)', { name: p.name }) : p.name}{p.hasAccess ? '' : ` · ${t('no access')}`}</option>)}
            </select>
          </label>
          <label className="field"><span className="field-label">{t('Due date')}</span>
            <input className="input" type="date" value={due} min={toDateInput(Date.now())} onChange={(e) => setDue(e.target.value)} aria-invalid={!!dueErr || undefined} />
            {dueErr && <span className="field-error">{dueErr}</span>}
          </label>
        </div>
        {noAccess && <div className="field-warn"><AlertTriangle size={13} /> {folder ? t("{name} can't open this folder yet. Share it with them so they can work on the task.", { name: noAccess.name }) : t("{name} can't open this file yet. Share it with them so they can work on the task.", { name: noAccess.name })}</div>}
        {noAccess && gate.canShare && !gate.policyBlock && (
          <label className="check-row"><input type="checkbox" className="cb" checked={shareToo} onChange={(e) => setShareToo(e.target.checked)} /> {folder ? t('Share the folder with {name} as Viewer when assigning', { name: noAccess.name }) : t('Share the file with {name} as Viewer when assigning', { name: noAccess.name })}</label>
        )}
        {shareProblem && <div className="field-error" role="alert">{shareProblem}</div>}
        <div className="field"><span className="field-label">{t('Priority')}</span>
          <RadioGroup className="seg" label={t('Priority')}>
            {[['low', 'Low'], ['normal', 'Normal'], ['high', 'High']].map(([v, l]) => <button type="button" key={v} role="radio" aria-checked={priority === v} className={priority === v ? 'active' : ''} onClick={() => setPriority(v)}>{t(l)}</button>)}
          </RadioGroup>
        </div>
        <label className="field"><span className="field-label">{t('Notes')} <span className="muted">{t('(optional)')}</span></span>
          <textarea className="input textarea" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Approval request                                                    */
/* ------------------------------------------------------------------ */
export function ApprovalDialog({ itemId, onClose }) {
  const { state, api } = useDrive();
  const ui = useUI();
  const t = useT();
  const item = state.items[itemId];
  const people = usePeople(item, { includeMe: false });
  const [picked, setPicked] = useState([]);
  const [mode, setMode] = useState('all');
  const [due, setDue] = useState(toDateInput(Date.now() + 3 * 86400000));
  const [message, setMessage] = useState('');
  const [applyLabel, setApplyLabel] = useState(true);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(-1); // the row picked with the arrow keys (-1: none)
  const [shareToo, setShareToo] = useState(true);
  if (!item) return null;
  const pending = (state.approvals || []).find((a) => a.itemId === itemId && a.status === 'pending');
  // The "Approved" label is the requester's change to the file: only offered to someone who can edit it (the server
  // refuses it otherwise).
  const canLabel = canEdit(accessOf(state, item)) || state.users.find((u) => u.id === state.meId)?.role === 'Admin';
  const shown = people.filter((p) => !picked.includes(p.id) && (!q || p.name.toLowerCase().includes(q.toLowerCase()) || p.email.toLowerCase().includes(q.toLowerCase())));
  const rows = shown.slice(0, 6);
  const listId = `approvers-${item.id}`;
  const pick = (id) => { setPicked([...picked, id]); setQ(''); setActive(-1); };
  const noAccess = picked.map((id) => people.find((p) => p.id === id)).filter((p) => p && !p.hasAccess);
  // An approver who can't open the file can't act on the request (it would wait forever): share it with them as
  // Viewer as part of sending, or don't send. Sharing follows the same rules as the Share dialog.
  const { canShare, policyBlock } = shareGate(state, item, noAccess, t);
  const shareProblem = !noAccess.length ? null
    : !canShare ? t('{names} can’t open this file, and you can’t share it. Ask its owner to share it with them, or choose someone else.', { names: noAccess.map((p) => p.name).join(', ') })
      : policyBlock ? `${policyBlock} ${t('Choose someone who can open the file.')}`
        : !shareToo ? t('Approvers must be able to open the file. Share it with {names}, or remove them.', { names: noAccess.map((p) => p.name).join(', ') }) : null;
  const err = pending ? t('This file already has a pending approval') : !picked.length ? t('Choose at least one approver') : (pastDateError(due) && t(pastDateError(due))) || shareProblem;

  const submit = () => {
    if (err) return;
    if (noAccess.length) {
      if (!shareAsViewer(state, api, itemId, noAccess)) { ui.toast(t('Couldn’t share the file with the approvers. The request wasn’t sent.'), { type: 'error' }); return; }
    }
    api.requestApproval({ itemId, approverIds: picked, mode, due: endOfDay(due), message, applyLabel: applyLabel && canLabel });
    ui.toast(t('{n, plural, one {Approval requested from # person} other {Approval requested from # people}}', { n: picked.length }), { type: 'success' });
    onClose();
  };

  return (
    <Modal title={t('Request approval')} onClose={onClose} width={540} icon={<BadgeCheck size={20} />}
      footer={<><span className="muted small grow">{err && picked.length && err !== shareProblem ? err : ''}</span><button className="btn btn-secondary" onClick={onClose}>{t('Cancel')}</button><button className="btn btn-primary" onClick={submit} disabled={!!err}>{t('Send request')}</button></>}>
      <div className="form">
        <div className="on-item"><FileIcon item={item} size={20} /><span className="truncate">{item.name}</span><span className="muted small">· {t('version {n}', { n: item.version || 1 })}</span></div>
        {pending && <div className="banner warning">{t('An approval is already pending on this file. Cancel it first to start a new one.')}</div>}
        <div className="field">
          <span className="field-label">{t('Approvers')}</span>
          {picked.length > 0 && (
            <div className="chip-row">
              {picked.map((id) => {
                const p = people.find((x) => x.id === id);
                return <span key={id} className="token"><Avatar user={p} size={18} />{p?.name}<button type="button" onClick={() => setPicked(picked.filter((x) => x !== id))} aria-label={t('Remove {name}', { name: p?.name })}><X size={12} /></button></span>;
              })}
            </div>
          )}
          <input className="input" value={q} onChange={(e) => { setQ(e.target.value); setActive(-1); }} placeholder={t('Search people')} aria-label={t('Search approvers')} data-autofocus
            role="combobox" aria-autocomplete="list" aria-expanded={rows.length > 0} aria-controls={listId}
            aria-activedescendant={active >= 0 && active < rows.length ? `${listId}-${active}` : undefined}
            onKeyDown={(e) => {
              // The same keys as the Share dialog's people field: arrows move through the matches, Enter picks the
              // highlighted one (or the first match once something is typed), Backspace in an empty field drops the last pick.
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (!rows.length) return;
                const cur = active < rows.length ? active : -1;
                setActive(e.key === 'ArrowDown' ? Math.min(rows.length - 1, cur + 1) : Math.max(0, cur - 1));
                return;
              }
              if (e.key === 'Enter') {
                const row = active >= 0 && active < rows.length ? rows[active] : q.trim() ? rows[0] : null;
                if (row) { e.preventDefault(); pick(row.id); }
                return;
              }
              if (e.key === 'Backspace' && !q && picked.length) setPicked(picked.slice(0, -1));
            }} />
          <div className="pick-people" role="listbox" id={listId} aria-label={t('Suggestions')}>
            {rows.map((p, i) => (
              <button type="button" key={p.id} id={`${listId}-${i}`} role="option" aria-selected={active === i} tabIndex={-1} style={active === i ? ACTIVE_ROW : undefined}
                className="suggest-row" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(p.id)}>
                <Avatar user={p} size={26} />
                <span className="min0 grow"><span className="strong truncate block">{p.name}</span><span className="muted small truncate block">{p.title || p.email}</span></span>
                {!p.hasAccess && <span className="pill pill-gray">{t('No access')}</span>}
              </button>
            ))}
          </div>
          {noAccess.length > 0 && <div className="field-warn"><AlertTriangle size={13} /> {t("{names} can't open this file yet. Share it with them before they can review.", { names: noAccess.map((p) => p.name).join(', ') })}</div>}
          {noAccess.length > 0 && canShare && !policyBlock && (
            <label className="check-row"><input type="checkbox" className="cb" checked={shareToo} onChange={(e) => setShareToo(e.target.checked)} /> {t('Share the file with {names} as Viewer when sending', { names: noAccess.map((p) => p.name).join(', ') })}</label>
          )}
          {shareProblem && <div className="field-error" role="alert">{shareProblem}</div>}
        </div>
        {picked.length > 1 && (
          <div className="field"><span className="field-label">{t('Approval rule')}</span>
            <RadioGroup className="seg full" label={t('Approval rule')}>
              <button type="button" role="radio" aria-checked={mode === 'all'} className={mode === 'all' ? 'active' : ''} onClick={() => setMode('all')}>{t('Everyone must approve')}</button>
              <button type="button" role="radio" aria-checked={mode === 'any'} className={mode === 'any' ? 'active' : ''} onClick={() => setMode('any')}>{t('Any one approver')}</button>
            </RadioGroup>
          </div>
        )}
        <div className="form-grid">
          <label className="field"><span className="field-label">{t('Respond by')}</span><input className="input" type="date" value={due} min={toDateInput(Date.now())} onChange={(e) => setDue(e.target.value)} aria-invalid={!!pastDateError(due) || undefined} />{pastDateError(due) && <span className="field-error">{t(pastDateError(due))}</span>}</label>
          {canLabel && <label className="check-row self-end"><input type="checkbox" className="cb" checked={applyLabel} onChange={(e) => setApplyLabel(e.target.checked)} /> {t('Add the “Approved” label when approved')}</label>}
        </div>
        <label className="field"><span className="field-label">{t('Message')} <span className="muted">{t('(optional)')}</span></span>
          <textarea className="input textarea" rows={2} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t('What should they look at?')} />
        </label>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Keyboard shortcuts sheet (press ?)                                  */
/* ------------------------------------------------------------------ */
export const SHORTCUT_GROUPS = [
  ['General', [['?', 'Show keyboard shortcuts'], ['/', 'Focus search'], ['N', 'New folder here'], ['U', 'Upload files here'], ['Esc', 'Close dialog / preview, clear selection']]],
  ['Go to', [['G then M', 'My Folders'], ['G then T', 'Team Folders'], ['G then S', 'Shared with Me'], ['G then R', 'Recent Files'], ['G then F', 'Favorites'], ['G then A', 'Activity'], ['G then K', 'Tasks'], ['G then P', 'Approvals'], ['G then X', 'Trash']]],
  ['Files & folders', [['Enter', 'Open selected item'], ['Space', 'Preview selected file'], ['F2', 'Rename (several selected: bulk rename)'], ['Delete', 'Move to Trash'], ['I', 'Show details']]],
  ['Selection', [['↑ ↓ ← →', 'Move focus'], ['Shift + ↑ / ↓', 'Extend selection'], ['Ctrl + ↑ ↓ ← →', 'Move focus without selecting'], ['Ctrl + Space', 'Select or deselect the focused item'], ['Ctrl + A', 'Select all'], ['Shift + Click', 'Select a range'], ['Ctrl + Click', 'Add to selection']]],
  ['Preview', [['← / →', 'Previous / next file'], ['+ / −', 'Zoom in / out'], ['Ctrl + S', 'Save while editing'], ['Esc', 'Close preview']]],
  ['Comments', [['@', 'Mention someone'], ['Enter', 'Send'], ['Shift + Enter', 'New line']]],
];

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
/** The keys as pressed on this computer: ⌘ for Ctrl on a Mac, and ⌘⌫ for Delete (Macs have no Delete key; plain ⌫ goes back). */
// Ctrl + Space stays Control (⌃) on a Mac: ⌘ + Space opens Spotlight and never reaches the page.
export const keyLabel = (k, mac = isMac) => (!mac ? k : k === 'Delete' ? '⌘ + ⌫' : k === 'Ctrl + Space' ? '⌃ + Space' : k.replace(/Ctrl/g, '⌘'));
// Key names that read differently in other languages (the rest: letters, symbols, Ctrl, Shift, Esc… stay as printed).
const KEY_NAMES = new Set(['Space', 'Delete']);
/**
 * A shortcut's keys, each in its own <kbd>, with "then" and the key names in the reader's language
 * ("G luego M", "Espacio"). Used by the shortcuts sheet and the Help panel alike.
 */
export function KeyCombo({ k, t, mac = isMac }) {
  return keyLabel(k, mac).split(/( then | \+ | \/ | )/).filter((x) => x && x.trim()).map((part, i) => (
    part !== part.trim() ? <span key={i} className="muted small">{part.trim() === 'then' ? t('then') : part.trim()}</span> : <kbd key={i}>{KEY_NAMES.has(part) ? t(part) : part}</kbd>
  ));
}

export function ShortcutsDialog({ onClose }) {
  const t = useT();
  return (
    <Modal title={t('Keyboard shortcuts')} subtitle={t('Press ? anytime to see this list')} onClose={onClose} width={760} icon={<Keyboard size={20} />}>
      <div className="shortcut-sheet">
        {SHORTCUT_GROUPS.map(([group, rows]) => (
          <section key={group} className="shortcut-group">
            <h3>{t(group)}</h3>
            {rows.map(([k, d]) => (
              <div key={k + d} className="shortcut-row">
                <span>{t(d)}</span>
                <span className="keys"><KeyCombo k={k} t={t} /></span>
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  );
}

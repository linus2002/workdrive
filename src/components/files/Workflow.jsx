import { useState } from 'react';
import { Check, Pencil, Trash2, CalendarClock, CheckCircle2, XCircle, Clock, BellRing, BadgeCheck, Plus, CheckSquare, AlertTriangle } from 'lucide-react';
import { useDrive } from '../../store/DriveStore';
import { useUI } from '../../store/UIContext';
import { useItemActions } from '../../store/useItemActions';
import { canEdit, canCommentAccess, accessOf } from '../../store/selectors';
import { formatDate } from '../../utils/format';
import { dueInfo, PRIORITY, APPROVAL_STATUS, waitingOnMe, itemVisible, approvalFor, tasksFor } from '../../utils/productivity';
import { Avatar, FileIcon } from '../common';
import { t, useT } from '../../i18n';

const nameOf = (state, id) => (id === state.meId ? t('You') : state.users.find((u) => u.id === id)?.name || t('Someone'));

/** Why Remind has to wait: when the last reminder went ("just now", "3 minutes ago") and how long until the next one. */
export function remindWaitText(t, remindedAt, wait, now = Date.now()) {
  const ago = remindedAt ? Math.floor((now - remindedAt) / 60000) : null;
  const sent = ago == null ? t('A reminder was sent recently.')
    : ago < 1 ? t('A reminder was sent just now.')
      : t('{n, plural, one {A reminder was sent # minute ago.} other {A reminder was sent # minutes ago.}}', { n: ago });
  return `${sent} ${t('{n, plural, one {You can send another in # minute.} other {You can send another in # minutes.}}', { n: Math.max(1, Math.ceil(wait / 60000)) })}`;
}

export function DueChip({ due, done }) {
  const t = useT();
  const info = dueInfo(due);
  if (!info) return null;
  return <span className={`due-chip ${done ? 'done' : info.tone}`}><CalendarClock size={12} /> {done ? t('Was due {date}', { date: formatDate(due) }) : info.label}</span>;
}

/** Clickable file name that opens the item (or says it's gone). */
export function ItemChip({ itemId }) {
  const t = useT();
  const { state } = useDrive();
  const actions = useItemActions();
  const it = state.items[itemId];
  if (!itemVisible(state, itemId)) return <span className="item-chip gone">{it ? it.name : t('Deleted item')}{it?.trashed ? ` ${t('(in Trash)')}` : ''}</span>;
  return <button className="item-chip" onClick={() => actions.open(it, [it])} title={t('Open {name}', { name: it.name })}><FileIcon item={it} size={16} /><span className="truncate">{it.name}</span></button>;
}

/* ------------------------------------------------------------------ */
export function TaskRow({ task, showItem = true }) {
  const t = useT();
  const { state, api } = useDrive();
  const ui = useUI();
  const done = task.status === 'done';
  const mine = task.assigneeId === state.meId;
  const created = task.createdBy === state.meId;
  const canToggle = (mine || created) && itemVisible(state, task.itemId);
  const pr = PRIORITY[task.priority] || PRIORITY.normal;
  const toggle = () => {
    api.setTaskDone(task.id, !done);
    ui.toast(done ? t('Task reopened') : t('Task completed'), { type: 'success', action: done ? null : { label: t('Undo'), onClick: () => api.setTaskDone(task.id, false) } });
  };
  const remove = () => ui.openDialog('confirm', { title: t('Delete task?'), message: t('“{title}” will be removed.', { title: task.title }), confirmLabel: t('Delete'), danger: true, onConfirm: () => api.deleteTask(task.id) });
  const assignee = state.users.find((u) => u.id === task.assigneeId);
  return (
    <div className={`task-row ${done ? 'done' : ''}`}>
      <button className={`task-check ${done ? 'on' : ''}`} onClick={toggle} disabled={!canToggle} aria-pressed={done} aria-label={done ? t('Reopen “{title}”', { title: task.title }) : t('Complete “{title}”', { title: task.title })}>
        {done && <Check size={13} strokeWidth={3} />}
      </button>
      <div className="min0 grow">
        <div className="task-title">{task.title}</div>
        {task.note && <div className="muted small task-note">{task.note}</div>}
        <div className="task-meta">
          {showItem && <ItemChip itemId={task.itemId} />}
          {task.priority !== 'normal' && <span className={`prio prio-${pr.tone}`}>{t(pr.label)}</span>}
          <DueChip due={task.due} done={done} />
          <span className="muted small">{mine && created ? t('Your task') : mine ? t('From {name}', { name: nameOf(state, task.createdBy) }) : t('Assigned to {name}', { name: assignee?.name || t('someone') })}{done && task.completedAt ? ` · ${t('done {date}', { date: formatDate(task.completedAt) })}` : ''}</span>
        </div>
      </div>
      {!mine && <Avatar user={assignee} size={26} />}
      {created && (
        <div className="row-actions">
          <button className="icon-btn sm" onClick={() => ui.openDialog('task', { taskId: task.id })} aria-label={t('Edit task')} data-tip={t('Edit')}><Pencil size={14} /></button>
          <button className="icon-btn sm" onClick={remove} aria-label={t('Delete task')} data-tip={t('Delete')}><Trash2 size={14} /></button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
const DECISION_ICON = { approved: CheckCircle2, rejected: XCircle, pending: Clock };

export function ApprovalCard({ approval: a, showItem = true }) {
  const t = useT();
  const { state, api } = useDrive();
  const ui = useUI();
  const [deciding, setDeciding] = useState(null); // 'approved' | 'rejected'
  const [comment, setComment] = useState('');
  const it = state.items[a.itemId];
  const st = APPROVAL_STATUS[a.status];
  const mineToDecide = waitingOnMe(state, a) && itemVisible(state, a.itemId);
  const myRequest = a.requestedBy === state.meId;
  const changed = it && a.status === 'pending' && (it.version || 1) > a.version;
  const done = a.approvers.filter((p) => p.decision !== 'pending').length;

  const decide = () => {
    if (deciding === 'rejected' && !comment.trim()) return;
    const status = api.decideApproval(a.id, deciding, comment);
    ui.toast(status === 'approved' ? t('“{name}” is approved', { name: it?.name }) : status === 'rejected' ? t('Changes requested') : t('Your approval was recorded. Waiting for the others.'), { type: 'success' });
    setDeciding(null);
    setComment('');
  };
  // The approvers who haven't answered get a notification (and an email when the server's email is set up).
  const remind = () => {
    const r = api.remindApproval(a.id);
    if (r.wait) { ui.toast(remindWaitText(t, a.remindedAt, r.wait), { type: 'info' }); return; }
    if (!r.sent.length) { ui.toast(t('Nobody is waiting to respond'), { type: 'info' }); return; }
    ui.toast(t('Reminder sent to {names}. They’ll get a notification in WorkDrive.', { names: r.sent.map((u) => nameOf(state, u)).join(', ') }), { type: 'success' });
  };

  return (
    <div className={`approval-card tone-${st.tone}`}>
      <div className="approval-head">
        <span className={`pill pill-${st.tone === 'red' ? 'red' : st.tone}`}>{t(st.short)}</span>
        {showItem && <ItemChip itemId={a.itemId} />}
        <span className="grow" />
        {a.status === 'pending' && <DueChip due={a.due} />}
      </div>
      <div className="small">
        <strong>{nameOf(state, a.requestedBy)}</strong> {t('requested approval {date}', { date: formatDate(a.requestedAt) })} · {a.mode === 'all' ? t('everyone must approve') : t('any one approver')}
        {a.status !== 'pending' && a.decidedAt ? <span className="muted"> · {t(st.label).toLowerCase()} {formatDate(a.decidedAt)}</span> : null}
      </div>
      {a.message && <blockquote className="request-msg">{a.message}</blockquote>}
      {changed && <div className="field-warn"><AlertTriangle size={13} /> {t('The file changed after the request (now version {now}, requested on version {requested}).', { now: it.version, requested: a.version })}</div>}
      <ul className="approver-list">
        {a.approvers.map((p) => {
          const Icon = DECISION_ICON[p.decision];
          return (
            <li key={p.userId} className={`dec-${p.decision}`}>
              <Avatar user={state.users.find((u) => u.id === p.userId)} size={24} />
              <span className="min0 grow">
                <span className="truncate block">{nameOf(state, p.userId)} <span className="muted">· {p.decision === 'pending' ? t('waiting') : p.decision === 'approved' ? t('approved {date}', { date: formatDate(p.at) }) : p.decision === 'rejected' ? t('rejected {date}', { date: formatDate(p.at) }) : `${p.decision} ${formatDate(p.at)}`}</span></span>
                {p.comment && <span className="muted small block">“{p.comment}”</span>}
              </span>
              <Icon size={16} className="dec-icon" />
            </li>
          );
        })}
      </ul>
      {a.status === 'pending' && a.approvers.length > 1 && <div className="muted small">{t('{done} of {total} responded', { done, total: a.approvers.length })}</div>}

      {mineToDecide && !deciding && (
        <div className="btn-row">
          <button className="btn btn-primary btn-sm" onClick={() => setDeciding('approved')}><CheckCircle2 size={14} /> {t('Approve')}</button>
          <button className="btn btn-secondary btn-sm" onClick={() => setDeciding('rejected')}><XCircle size={14} /> {t('Request changes')}</button>
        </div>
      )}
      {deciding && (
        <div className="decide-box">
          <textarea className="input textarea" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} autoFocus
            placeholder={deciding === 'approved' ? t('Add a comment (optional)') : t('What needs to change? (required)')} aria-label={t('Decision comment')} />
          <div className="btn-row end">
            <button className="btn btn-secondary btn-sm" onClick={() => { setDeciding(null); setComment(''); }}>{t('Cancel')}</button>
            <button className={`btn btn-sm ${deciding === 'approved' ? 'btn-primary' : 'btn-danger'}`} onClick={decide} disabled={deciding === 'rejected' && !comment.trim()}>
              {deciding === 'approved' ? t('Approve') : t('Request changes')}
            </button>
          </div>
        </div>
      )}
      {myRequest && a.status === 'pending' && (
        <div className="btn-row">
          <button className="btn btn-secondary btn-sm" onClick={remind}><BellRing size={14} /> {t('Remind')}</button>
          <button className="btn btn-ghost btn-sm" onClick={() => ui.openDialog('confirm', { title: t('Cancel approval request?'), message: t('Approvers will no longer be able to respond.'), confirmLabel: t('Cancel request'), danger: true, onConfirm: () => { api.cancelApproval(a.id); ui.toast(t('Approval request cancelled'), { type: 'success' }); } })}>{t('Cancel request')}</button>
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/** Details-panel section: the item's approval state and its open tasks. */
export function WorkflowSection({ item }) {
  const t = useT();
  const { state } = useDrive();
  const ui = useUI();
  const access = accessOf(state, item);
  const tasks = tasksFor(state, item.id).filter((x) => x.status === 'open');
  const approval = item.type === 'file' ? approvalFor(state, item.id) : null;
  const canTask = canCommentAccess(access) && !item.trashed;
  const canApprove = item.type === 'file' && canEdit(access) && !item.trashed && approval?.status !== 'pending';
  if (!tasks.length && !approval && !canTask) return null;
  return (
    <div className="details-section workflow-section">
      <div className="details-section-head">
        <span>{item.type === 'file' ? t('Tasks & approval') : t('Tasks')}</span>
        <span className="row-actions">
          {canTask && <button className="link-btn" onClick={() => ui.openDialog('task', { itemId: item.id })}><Plus size={13} /> {t('Task')}</button>}
          {canApprove && <button className="link-btn" onClick={() => ui.openDialog('approval', { itemId: item.id })}><BadgeCheck size={13} /> {t('Approval')}</button>}
        </span>
      </div>
      {approval && <ApprovalCard approval={approval} showItem={false} />}
      {tasks.map((task) => <TaskRow key={task.id} task={task} showItem={false} />)}
      {!tasks.length && !approval && <div className="muted small"><CheckSquare size={13} /> {t('No open tasks.')}</div>}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { CheckSquare, BadgeCheck, Activity, Search, Lock } from 'lucide-react';
import { useDrive } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { isServerMode, serverApi } from '../data/storage';
import { useItemActions } from '../store/useItemActions';
import { spaceLabel } from '../store/selectors';
import { formatDateTime, formatDay } from '../utils/format';
import { taskGroup, compareTasks, itemVisible, approvalsWaitingOnMe, tasksBlockedForMe, dueInfo, activityEntries, activityPhrase, auditTarget, auditDetails, ACTIVITY_CATEGORIES } from '../utils/productivity';
import PageHeader from '../components/layout/PageHeader';
import { EmptyState, Avatar, FileIcon, Tabs, tabIds } from '../components/common';
import { TaskRow, ApprovalCard } from '../components/files/Workflow';
import { useT } from '../i18n';

/* ------------------------------------------------------------------ */
/* Tasks                                                               */
/* ------------------------------------------------------------------ */
const GROUPS = [['overdue', 'Overdue'], ['today', 'Due today'], ['upcoming', 'Upcoming'], ['nodate', 'No due date']];

export function TasksView() {
  const t = useT();
  const { state } = useDrive();
  const [tab, setTab] = useState('mine');
  const [q, setQ] = useState('');
  const all = (state.tasks || []).filter((x) => state.items[x.itemId]);
  const mine = all.filter((x) => x.assigneeId === state.meId && x.status === 'open' && itemVisible(state, x.itemId));
  // Assigned to me on something I can't open (not shared with me, or no longer): shown with a way to ask for access.
  const blocked = tasksBlockedForMe(state);
  const created = all.filter((x) => x.createdBy === state.meId && x.assigneeId !== state.meId && x.status === 'open');
  const done = all.filter((x) => x.status === 'done' && (x.assigneeId === state.meId || x.createdBy === state.meId)).sort((a, b) => b.completedAt - a.completedAt);
  const list = (tab === 'mine' ? mine : tab === 'created' ? created : done)
    .filter((x) => !q || `${x.title} ${x.note} ${state.items[x.itemId]?.name}`.toLowerCase().includes(q.toLowerCase()));
  // Completed: most recently completed first (as `done` is ordered). Open: see compareTasks.
  const sorted = tab === 'done' ? list : [...list].sort(compareTasks);
  const overdue = mine.filter((x) => taskGroup(x) === 'overdue').length;

  return (
    <div className="page">
      <PageHeader title={t('Tasks')} subtitle={overdue ? t('{open} open · {overdue} overdue', { open: mine.length + blocked.length, overdue }) : t('{n, plural, one {# open task assigned to you} other {# open tasks assigned to you}}', { n: mine.length + blocked.length })}
        actions={<div className="input-icon search-sm"><Search size={15} /><input className="input" placeholder={t('Search tasks')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search tasks')} /></div>} />
      <div className="page-scroll">
        <Tabs className="tabs page-tabs" idPrefix="tasks" label={t('Task lists')} value={tab} onChange={setTab}
          tabs={[{ id: 'mine', label: t('Assigned to me'), count: mine.length + blocked.length }, { id: 'created', label: t('Assigned by me'), count: created.length }, { id: 'done', label: t('Completed') }]} />
        <div role="tabpanel" id={tabIds('tasks').panel} aria-labelledby={tabIds('tasks', tab).tab}>
        {tab === 'mine' && !q && blocked.length > 0 && <div className="approval-list">{blocked.map((x) => <NoAccessTask key={x.id} task={x} />)}</div>}
        {tab === 'mine' && !q && blocked.length > 0 && !sorted.length ? null : !sorted.length ? (
          <EmptyState icon={CheckSquare} title={q ? t('No matching tasks') : tab === 'done' ? t('Nothing completed yet') : tab === 'created' ? t("You haven't assigned any tasks") : t("You're all caught up")}
            text={tab === 'done' ? '' : t('Open the ⋮ menu on any file or folder (or right-click it) and choose “Add task” to create one.')} />
        ) : tab === 'done' ? (
          <div className="task-list">{sorted.map((x) => <TaskRow key={x.id} task={x} />)}</div>
        ) : (
          GROUPS.map(([g, label]) => {
            const rows = sorted.filter((x) => taskGroup(x) === g);
            if (!rows.length) return null;
            return (
              <section key={g} className={`task-group group-${g}`}>
                <h2>{t(label)} <span className="muted">{rows.length}</span></h2>
                <div className="task-list">{rows.map((x) => <TaskRow key={x.id} task={x} />)}</div>
              </section>
            );
          })
        )}
        </div>
      </div>
    </div>
  );
}

/** Ask the owner for access to an item I can't open (server only). Returns [state, ask]. */
function useRequestAccess(itemId, message) {
  const t = useT();
  const { toast } = useUI();
  const [sent, setSent] = useState('idle');
  const ask = async () => {
    setSent('busy');
    try {
      const r = await serverApi.ops([{ c: 'items', id: itemId, op: 'requestAccess', message }]);
      if (r.rejected?.length) throw new Error(r.rejected[0].reason);
      setSent('sent');
      toast(t('Request sent. You’ll get a notification when it’s shared with you.'), { type: 'success' });
    } catch (e) { setSent('idle'); toast(t('Couldn’t send the request: {error}', { error: e.message }), { type: 'error' }); }
  };
  return [sent, ask];
}

/** A task assigned to me on something I can't open: say so, and let me ask for access (it would wait forever). */
function NoAccessTask({ task: x }) {
  const t = useT();
  const { state } = useDrive();
  const by = state.users.find((u) => u.id === x.createdBy);
  const name = state.items[x.itemId]?.name;
  const [sent, ask] = useRequestAccess(x.itemId, t('To work on the task “{title}”', { title: x.title }));
  return (
    <div className="approval-card tone-amber">
      <div className="approval-head">
        <Lock size={18} className="muted" />
        <div className="min0 grow">
          <div className="strong">{x.title}</div>
          <div className="muted small">{name ? t('{name} assigned you a task on “{item}”, but it isn’t shared with you, so you can’t open it yet.', { name: by?.name || t('Someone'), item: name }) : t('{name} assigned you a task on something that isn’t shared with you, so you can’t open it yet.', { name: by?.name || t('Someone') })}{x.note ? ` “${x.note}”` : ''}</div>
          {x.due && <div className="muted small">{dueInfo(x.due)?.label}</div>}
        </div>
        {isServerMode()
          ? <button className="btn btn-primary btn-sm" onClick={ask} disabled={sent !== 'idle'}>{sent === 'sent' ? t('Request sent') : t('Request access')}</button>
          : <span className="muted small">{t('Ask {name} to share it with you.', { name: by?.name || t('the requester') })}</span>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Approvals                                                           */
/* ------------------------------------------------------------------ */
/**
 * A request waiting on me for a file I can't open (it wasn't shared with me, or no longer is): say so, and let me
 * ask for access instead of hiding the request (it would wait forever).
 */
function NoAccessApproval({ approval: a }) {
  const t = useT();
  const { state } = useDrive();
  const by = state.users.find((u) => u.id === a.requestedBy);
  const name = state.items[a.itemId]?.name;
  const [sent, ask] = useRequestAccess(a.itemId, t('To review it for approval'));
  return (
    <div className="approval-card tone-amber">
      <div className="approval-head">
        <Lock size={18} className="muted" />
        <div className="min0 grow">
          <div className="strong">{name ? t('Approval requested for “{name}”', { name }) : t('Approval requested for a file you can’t open')}</div>
          <div className="muted small">{t('{name} asked you to approve it, but it isn’t shared with you, so you can’t review it yet.', { name: by?.name || t('Someone') })}{a.message ? ` “${a.message}”` : ''}</div>
          {a.due && <div className="muted small">{t('Respond by {date}', { date: formatDateTime(a.due) })}</div>}
        </div>
        {isServerMode()
          ? <button className="btn btn-primary btn-sm" onClick={ask} disabled={sent !== 'idle'}>{sent === 'sent' ? t('Request sent') : t('Request access')}</button>
          : <span className="muted small">{t('Ask {name} to share it with you.', { name: by?.name || t('the requester') })}</span>}
      </div>
    </div>
  );
}

export function ApprovalsView() {
  const t = useT();
  const { state } = useDrive();
  const location = useLocation();
  const all = (state.approvals || []).filter((a) => state.items[a.itemId]);
  // Waiting on me includes requests for files I can't open: they're shown with a way to ask for access.
  const mine = approvalsWaitingOnMe(state);
  const waiting = mine.filter((a) => itemVisible(state, a.itemId));
  const blocked = mine.filter((a) => !itemVisible(state, a.itemId));
  const waitingCount = waiting.length + blocked.length;
  const requested = all.filter((a) => a.requestedBy === state.meId && a.status === 'pending');
  const history = all.filter((a) => a.status !== 'pending' && (a.requestedBy === state.meId || a.approvers.some((p) => p.userId === state.meId)))
    .sort((a, b) => (b.decidedAt || 0) - (a.decidedAt || 0));
  const [tab, setTab] = useState(waitingCount ? 'waiting' : 'requested');
  // Arriving here (e.g. from an "asked you to approve" notification) lands on what's waiting for me.
  useEffect(() => { if (waitingCount) setTab('waiting'); }, [location.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const list = tab === 'waiting' ? waiting : tab === 'requested' ? requested : history;
  return (
    <div className="page">
      <PageHeader title={t('Approvals')} subtitle={waitingCount ? t('{n} waiting for your decision', { n: waitingCount }) : t('Nothing is waiting for you')} />
      <div className="page-scroll">
        <Tabs className="tabs page-tabs" idPrefix="approvals" label={t('Approval lists')} value={tab} onChange={setTab}
          tabs={[{ id: 'waiting', label: t('Waiting for me'), count: waitingCount }, { id: 'requested', label: t('Requested by me'), count: requested.length }, { id: 'history', label: t('History') }]} />
        <div role="tabpanel" id={tabIds('approvals').panel} aria-labelledby={tabIds('approvals', tab).tab}>
        {tab === 'waiting' && blocked.length > 0 && <div className="approval-list">{blocked.map((a) => <NoAccessApproval key={a.id} approval={a} />)}</div>}
        {tab === 'waiting' && blocked.length > 0 && !list.length ? null : !list.length ? (
          <EmptyState icon={BadgeCheck} title={tab === 'waiting' ? t('No approvals waiting for you') : tab === 'requested' ? t('No open requests') : t('No past approvals')}
            text={tab === 'history' ? '' : t('Open the ⋮ menu on a file (or right-click it) and choose “Request approval” to ask colleagues to sign off.')} />
        ) : (
          <div className="approval-list">{list.map((a) => <ApprovalCard key={a.id} approval={a} />)}</div>
        )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Activity feed                                                       */
/* ------------------------------------------------------------------ */
const dayLabel = (ts) => formatDay(ts);

/**
 * The start of a feed entry: "Maria uploaded a new version of", or for your own "You uploaded…" (a sentence of its
 * own, so languages can conjugate: "Subiste…"). actor: their name, or null when it's you. Actions without a
 * sentence show their label: "Maria · Files uploaded".
 */
export function FeedSentence({ t, action, actor }) {
  const phrase = activityPhrase(action, actor === null);
  if (phrase === null) return <><strong>{actor ?? t('You')}</strong> · <span className="feed-action">{t(action)}</span></>;
  return actor === null ? <span className="feed-action">{phrase}</span> : <><strong>{actor}</strong> <span className="feed-action">{phrase}</span></>;
}

export function ActivityView() {
  const t = useT();
  const { state, api } = useDrive();
  const actions = useItemActions();
  const [seenAt] = useState(() => state.settings.activitySeenAt || 0); // "new" is relative to the previous visit
  useEffect(() => { api.markActivitySeen(); }, [api]);
  const [space, setSpace] = useState('all');
  const [person, setPerson] = useState('all');
  const [cat, setCat] = useState('all');
  const [limit, setLimit] = useState(60);

  const entries = useMemo(() => activityEntries(state), [state]);
  const myTeams = state.teams.filter((tm) => tm.members.some((m) => m.userId === state.meId));
  const people = useMemo(() => state.users.filter((u) => entries.some((e) => e.actorId === u.id)), [state.users, entries]);
  const filtered = entries.filter((e) => (space === 'all' || (space === 'my' ? e.space === 'my' : e.space === space))
    && (person === 'all' || (person === 'others' ? e.actorId !== state.meId : e.actorId === person))
    && (cat === 'all' || e.category === cat));
  const shown = filtered.slice(0, limit);
  const newCount = filtered.filter((e) => e.at > seenAt && e.actorId !== state.meId).length;

  let lastDay = null;
  let dividerShown = false;
  return (
    <div className="page">
      <PageHeader title={t('Activity')} subtitle={newCount ? t('{n} new since your last visit', { n: newCount }) : t('What’s been happening across your files and teams')} />
      <div className="page-scroll">
        <div className="activity-filters">
          <select className="select select-sm" value={space} onChange={(e) => setSpace(e.target.value)} aria-label={t('Where')}>
            <option value="all">{t('All my files & teams')}</option>
            <option value="my">{t('My Folders')}</option>
            {myTeams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
          </select>
          <select className="select select-sm" value={person} onChange={(e) => setPerson(e.target.value)} aria-label={t('Who')}>
            <option value="all">{t('Everyone')}</option>
            <option value="others">{t('Everyone but me')}</option>
            {people.map((u) => <option key={u.id} value={u.id}>{u.id === state.meId ? t('Me') : u.name}</option>)}
          </select>
          <div className="chip-row">
            <button className={`chip ${cat === 'all' ? 'on' : ''}`} onClick={() => setCat('all')}>{t('All')}</button>
            {ACTIVITY_CATEGORIES.map((c) => <button key={c.id} className={`chip ${cat === c.id ? 'on' : ''}`} onClick={() => setCat(c.id)}>{t(c.label)}</button>)}
          </div>
        </div>

        {!shown.length ? (
          <EmptyState icon={Activity} title={t('No activity matches')} text={t('Try another team, person or kind of activity.')} />
        ) : (
          <ol className="feed">
            {shown.map((e) => {
              const u = state.users.find((x) => x.id === e.actorId);
              const day = dayLabel(e.at);
              const showDay = day !== lastDay;
              lastDay = day;
              const isNew = e.at > seenAt && e.actorId !== state.meId;
              const showDivider = !isNew && !dividerShown && newCount > 0 && e.at <= seenAt;
              if (showDivider) dividerShown = true;
              return (
                <li key={e.id} className="feed-li">
                  {showDivider && <div className="feed-divider"><span>{t('Earlier')}</span></div>}
                  {showDay && <h2 className="feed-day">{day}</h2>}
                  <div className={`feed-item ${isNew ? 'new' : ''}`}>
                    <Avatar user={u} size={32} />
                    <div className="min0 grow">
                      <div className="feed-text">
                        <FeedSentence t={t} action={e.action} actor={u ? (u.id === state.meId ? null : u.name) : t('Someone')} />{' '}
                        {e.item ? (
                          <button className="item-chip" onClick={() => actions.open(e.item, [e.item])}><FileIcon item={e.item} size={16} /><span className="truncate">{e.item.name}</span></button>
                        ) : <strong className="feed-target">{auditTarget(t, e.target)}</strong>}
                      </div>
                      {e.details && <div className="muted small feed-details">{auditDetails(t, e.details)}</div>}
                      <div className="muted small">{formatDateTime(e.at)}{(() => { const where = e.space ? spaceLabel(state, e.space) : ''; return where && where !== e.target && where !== e.details ? ` · ${t(where)}` : ''; })()}</div>
                    </div>
                    {isNew && <span className="new-dot" role="img" aria-label={t('New')} />}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
        {filtered.length > limit && <div className="btn-row center"><button className="btn btn-secondary" onClick={() => setLimit(limit + 60)}>{t('Show more')}</button></div>}      </div>
    </div>
  );
}

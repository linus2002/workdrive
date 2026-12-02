import { useEffect, useMemo, useState } from 'react';
import { CheckSquare, BadgeCheck, Activity, Search } from 'lucide-react';
import { useDrive } from '../store/DriveStore';
import { useItemActions } from '../store/useItemActions';
import { spaceLabel } from '../store/selectors';
import { formatDateTime, formatDay } from '../utils/format';
import { taskGroup, itemVisible, waitingOnMe, activityEntries, activityPhrase, ACTIVITY_CATEGORIES } from '../utils/productivity';
import PageHeader from '../components/layout/PageHeader';
import { EmptyState, Avatar, FileIcon } from '../components/common';
import { TaskRow, ApprovalCard } from '../components/files/Workflow';
import { useT } from '../i18n';

function Tabs({ tabs, value, onChange, label }) {
  return (
    <div className="tabs page-tabs" role="tablist" aria-label={label}>
      {tabs.map(([id, text, count]) => (
        <button key={id} role="tab" aria-selected={value === id} className={value === id ? 'active' : ''} onClick={() => onChange(id)}>
          {text}{count ? <span className="tab-count">{count}</span> : null}
        </button>
      ))}
    </div>
  );
}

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
  const created = all.filter((x) => x.createdBy === state.meId && x.assigneeId !== state.meId && x.status === 'open');
  const done = all.filter((x) => x.status === 'done' && (x.assigneeId === state.meId || x.createdBy === state.meId)).sort((a, b) => b.completedAt - a.completedAt);
  const list = (tab === 'mine' ? mine : tab === 'created' ? created : done)
    .filter((x) => !q || `${x.title} ${x.note} ${state.items[x.itemId]?.name}`.toLowerCase().includes(q.toLowerCase()));
  const sorted = [...list].sort((a, b) => (a.due || Infinity) - (b.due || Infinity) || (a.priority === 'high' ? -1 : 0));
  const overdue = mine.filter((x) => taskGroup(x) === 'overdue').length;

  return (
    <div className="page">
      <PageHeader title={t('Tasks')} subtitle={overdue ? t('{open} open · {overdue} overdue', { open: mine.length, overdue }) : t('{n, plural, one {# open task assigned to you} other {# open tasks assigned to you}}', { n: mine.length })}
        actions={<div className="input-icon search-sm"><Search size={15} /><input className="input" placeholder={t('Search tasks')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Search tasks')} /></div>} />
      <div className="page-scroll">
        <Tabs label={t('Task lists')} value={tab} onChange={setTab} tabs={[['mine', t('Assigned to me'), mine.length], ['created', t('Assigned by me'), created.length], ['done', t('Completed')]]} />
        {!sorted.length ? (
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
  );
}

/* ------------------------------------------------------------------ */
/* Approvals                                                           */
/* ------------------------------------------------------------------ */
export function ApprovalsView() {
  const t = useT();
  const { state } = useDrive();
  const all = (state.approvals || []).filter((a) => state.items[a.itemId]);
  const waiting = all.filter((a) => waitingOnMe(state, a) && itemVisible(state, a.itemId));
  const requested = all.filter((a) => a.requestedBy === state.meId && a.status === 'pending');
  const history = all.filter((a) => a.status !== 'pending' && (a.requestedBy === state.meId || a.approvers.some((p) => p.userId === state.meId)))
    .sort((a, b) => (b.decidedAt || 0) - (a.decidedAt || 0));
  const [tab, setTab] = useState(waiting.length ? 'waiting' : 'requested');
  const list = tab === 'waiting' ? waiting : tab === 'requested' ? requested : history;
  return (
    <div className="page">
      <PageHeader title={t('Approvals')} subtitle={waiting.length ? t('{n} waiting for your decision', { n: waiting.length }) : t('Nothing is waiting for you')} />
      <div className="page-scroll">
        <Tabs label={t('Approval lists')} value={tab} onChange={setTab} tabs={[['waiting', t('Waiting for me'), waiting.length], ['requested', t('Requested by me'), requested.length], ['history', t('History')]]} />
        {!list.length ? (
          <EmptyState icon={BadgeCheck} title={tab === 'waiting' ? t('No approvals waiting for you') : tab === 'requested' ? t('No open requests') : t('No past approvals')}
            text={tab === 'history' ? '' : t('Open the ⋮ menu on a file (or right-click it) and choose “Request approval” to ask colleagues to sign off.')} />
        ) : (
          <div className="approval-list">{list.map((a) => <ApprovalCard key={a.id} approval={a} />)}</div>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Activity feed                                                       */
/* ------------------------------------------------------------------ */
const dayLabel = (ts) => formatDay(ts);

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
                        <strong>{u ? (u.id === state.meId ? t('You') : u.name) : t('Someone')}</strong> <span className="feed-action">{t(activityPhrase(e.action))}</span>{' '}
                        {e.item ? (
                          <button className="item-chip" onClick={() => actions.open(e.item, [e.item])}><FileIcon item={e.item} size={16} /><span className="truncate">{e.item.name}</span></button>
                        ) : <strong className="feed-target">{e.target}</strong>}
                      </div>
                      {e.details && <div className="muted small feed-details">{e.details}</div>}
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

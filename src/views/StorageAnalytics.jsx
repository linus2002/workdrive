import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Table2, LineChart, Copy, Clock3, HardDrive, RefreshCw } from 'lucide-react';
import { useDrive } from '../store/DriveStore';
import { useItemActions } from '../store/useItemActions';
import { locationOf, isTrashedDeep, spaceLabel } from '../store/selectors';
import { formatSize, formatDate, formatDateTime, formatMonth } from '../utils/format';
import { getFileType } from '../utils/fileTypes';
import { FileIcon, Avatar, EmptyState } from '../components/common';
import { isServerMode, serverApi } from '../data/storage';
import { Section } from './SettingsView';
import { useT, formatNumber } from '../i18n';

const DAY = 86400000;
const CATEGORY_LABEL = { document: 'Documents', spreadsheet: 'Spreadsheets', presentation: 'Presentations', pdf: 'PDFs', image: 'Images', video: 'Videos', archive: 'Archives', text: 'Text', other: 'Other' };

/*
 * Server mode: Admin Console figures come from the server (GET /api/admin/stats), worked out over every item in the
 * workspace. An admin's browser only has what they can open, so counting there would miss everyone's private files.
 * Fetched once and kept while the console is open; "Refresh" asks again. The browser-only demo counts locally.
 */
const remote = { data: null, loading: false, error: null, fetchedAt: 0, subs: new Set() };
const emitRemote = () => { for (const f of remote.subs) f(); };
export function loadAdminStats(force = false) {
  if (!isServerMode() || remote.loading) return;
  if (!force && remote.data && Date.now() - remote.fetchedAt < 60000) return;
  remote.loading = true; remote.error = null; emitRemote();
  serverApi.adminStats()
    .then((d) => { remote.data = d; remote.fetchedAt = Date.now(); }, (e) => { remote.error = e.message; })
    .finally(() => { remote.loading = false; emitRemote(); });
}
/** { server, data, loading, error, fetchedAt, refresh } — data is null in the browser-only demo (count locally). */
export function useAdminStats() {
  const [, tick] = useState(0);
  useEffect(() => {
    const f = () => tick((n) => n + 1);
    remote.subs.add(f);
    loadAdminStats();
    return () => { remote.subs.delete(f); };
  }, []);
  const server = isServerMode();
  return { server, data: server ? remote.data : null, loading: server && remote.loading, error: server ? remote.error : null, fetchedAt: remote.fetchedAt, refresh: () => loadAdminStats(true) };
}

/** "Figures for the whole organization · updated 10:42 [Refresh]" over server figures, with loading and errors. */
export function StatsStatus({ stats }) {
  const t = useT();
  if (!stats.server) return null;
  return (
    <div className="muted small" role="status" aria-live="polite" style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 12px' }}>
      <span className="grow">
        {stats.loading ? t('Counting across the whole organization…')
          : stats.error ? t('Couldn’t load the organization’s figures: {error}', { error: stats.error })
            : stats.data ? t('Figures for the whole organization, including files you can’t open · updated {time}', { time: formatDateTime(stats.fetchedAt) }) : null}
      </span>
      <button className="btn btn-secondary btn-sm" onClick={stats.refresh} disabled={stats.loading}><RefreshCw size={14} /> {t('Refresh')}</button>
    </div>
  );
}

/** A row from the server (see server/lib/adminStats.js) as the tables show it; `item` is set when the admin can open it. */
const serverRow = (state, r) => ({ ...r, location: [r.spaceName || spaceLabel(state, r.space), ...(r.path || [])].join(' / '), item: state.items[r.id] || null });

/** The dashboard's figures from the server's (all of the workspace). */
function statsFromServer(st, state, staleDays) {
  const months = st.growth;
  const quota = new Map(state.teams.map((tm) => [tm.id, tm]));
  const teams = st.teams.filter((x) => quota.has(x.id)).map((x) => ({ id: x.id, name: quota.get(x.id).name, quota: quota.get(x.id).quota, used: x.stored })).sort((a, b) => b.used / b.quota - a.used / a.quota);
  const stale = st.stale.files.filter((f) => Date.now() - (f.lastActivity || 0) >= staleDays * DAY).map((f) => serverRow(state, f));
  const cut = st.stale.byDays[staleDays] || { n: stale.length, size: stale.reduce((a, f) => a + f.size, 0) };
  return {
    used: st.totals.used, trash: st.totals.trash, versions: st.totals.versions, count: st.totals.count, months,
    types: st.types.map((x) => ({ ...x, label: CATEGORY_LABEL[x.id] || x.id })), teams, personalUsed: st.totals.personal,
    largest: st.largest.map((f) => serverRow(state, f)), stale, staleCount: cut.n, staleSize: cut.size,
    dupes: st.dupes.top.map((g) => g.map((f) => serverRow(state, f))), dupeCount: st.dupes.groups, dupeWaste: st.dupes.waste,
  };
}

/**
 * Everything the dashboard shows, derived from the current drive (or the server's figures, when given). Worked out
 * again only when the items, the teams, the stale cut-off or the server's figures change, not on every store update
 * (a notification, an audit entry, someone's presence): a pass over a big drive is slow.
 */
export function useStorageStats(fullState, staleDays, server) {
  const { items, teams: teamList } = fullState;
  return useMemo(() => {
    const state = { items, teams: teamList }; // all the selectors below read (locationOf, spaceLabel, isTrashedDeep)
    if (server) return statsFromServer(server, state, staleDays);
    const local = (i) => ({ ...i, location: locationOf(state, i), item: i });
    const all = Object.values(state.items).filter((i) => i.type === 'file');
    // A file inside a folder that went to Trash is in Trash too.
    const inTrash = new Set(all.filter((i) => isTrashedDeep(state.items, i.id)).map((i) => i.id));
    const live = all.filter((i) => !inTrash.has(i.id));
    const used = live.reduce((s, i) => s + i.size, 0);
    const trash = all.filter((i) => inTrash.has(i.id)).reduce((s, i) => s + i.size, 0);
    const versions = all.reduce((s, i) => s + (i.versions || []).reduce((a, v) => a + (v.size || 0), 0), 0);

    // Growth: total size of today's files by the month they were added (12 months, cumulative).
    const now = new Date();
    const months = Array.from({ length: 12 }, (_, k) => {
      const end = new Date(now.getFullYear(), now.getMonth() - (11 - k) + 1, 1).getTime() - 1;
      return { t: end, value: live.filter((i) => i.createdAt <= end).reduce((s, i) => s + i.size, 0) };
    });

    const byType = {};
    for (const i of live) { const c = getFileType(i.ext).category; byType[c] = (byType[c] || 0) + i.size; }
    const types = Object.entries(byType).map(([c, size]) => ({ id: c, label: CATEGORY_LABEL[c] || c, size })).sort((a, b) => b.size - a.size);

    const teams = state.teams.map((t) => ({ id: t.id, name: t.name, quota: t.quota, used: live.filter((i) => i.space === t.id).reduce((s, i) => s + i.size, 0) })).sort((a, b) => b.used / b.quota - a.used / a.quota);
    const personalUsed = live.filter((i) => i.space === 'my' || i.space === 'user').reduce((s, i) => s + i.size, 0);

    const largest = [...live].sort((a, b) => b.size - a.size).slice(0, 10).map(local);
    const cutoff = Date.now() - staleDays * DAY;
    const staleAll = live.filter((i) => Math.max(i.modifiedAt || 0, i.lastOpened || 0) < cutoff).sort((a, b) => b.size - a.size);
    const stale = staleAll.slice(0, 15).map((i) => ({ ...local(i), lastActivity: Math.max(i.modifiedAt || 0, i.lastOpened || 0) }));

    // Duplicates: same size and same name once "(1)"-style copy suffixes are ignored.
    const groups = new Map();
    for (const i of live) {
      if (!i.size) continue;
      const key = `${i.name.toLowerCase().replace(/ \(\d+\)(?=\.[^.]+$|$)/, '')}|${i.size}`;
      groups.set(key, [...(groups.get(key) || []), i]);
    }
    const dupeAll = [...groups.values()].filter((g) => g.length > 1).sort((a, b) => b[0].size * (b.length - 1) - a[0].size * (a.length - 1));
    const dupes = dupeAll.slice(0, 10).map((g) => g.map(local));

    return {
      used, trash, versions, count: live.length, months, types, teams, personalUsed, largest,
      stale, staleCount: staleAll.length, staleSize: staleAll.reduce((a, f) => a + f.size, 0),
      dupes, dupeCount: dupeAll.length, dupeWaste: dupeAll.reduce((a, g) => a + g[0].size * (g.length - 1), 0),
    };
  }, [items, teamList, staleDays, server]);
}

/* ------------------------------------------------------------------ */
/* Stat tiles                                                          */
/* ------------------------------------------------------------------ */
function StatTile({ label, value, sub }) {
  return (
    <div className="stat-tile">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Single-series area chart with crosshair tooltip + table view        */
/* ------------------------------------------------------------------ */
/**
 * Clean axis for byte values: pick a display unit (KB/MB/GB, 1024-based like formatSize) first, then a
 * round maximum in that unit that splits into five whole steps, e.g. 0 / 100 / 200 / … / 500 MB.
 */
const UNITS = [['B', 1], ['KB', 1024], ['MB', 1024 ** 2], ['GB', 1024 ** 3], ['TB', 1024 ** 4]];
function byteAxis(maxBytes) {
  const [name, size] = [...UNITS].reverse().find(([, u]) => maxBytes >= u) || UNITS[0];
  const v = Math.max(maxBytes / size, 0);
  // About five steps of a round size (1, 2, 2.5 or 5 × 10ⁿ); never fractions of a byte.
  const raw = Math.max(v / 5, name === 'B' ? 1 : 0.1);
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= raw - 1e-9);
  const n = Math.max(1, Math.ceil(v / step - 1e-9));
  return {
    max: n * step * size,
    ticks: Array.from({ length: n + 1 }, (_, k) => k * step * size),
    label: (b) => `${formatNumber(b / size, { maximumFractionDigits: 2 })} ${name}`,
  };
}

function GrowthChart({ points: given }) {
  const t = useT();
  // Month names in the app's language (worked out on each render, so they follow a language change).
  const points = given.map((p) => ({ ...p, label: formatMonth(p.t) }));
  const wrap = useRef(null);
  const [w, setW] = useState(640);
  const [hover, setHover] = useState(null);
  const [table, setTable] = useState(false);
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [table]);

  const H = 220; const pad = { l: 60, r: 24, t: 14, b: 28 };
  const iw = w - pad.l - pad.r; const ih = H - pad.t - pad.b;
  const axis = byteAxis(Math.max(...points.map((p) => p.value)));
  const { max } = axis;
  const x = (i) => pad.l + (points.length === 1 ? iw / 2 : (i / (points.length - 1)) * iw);
  const y = (v) => pad.t + ih - (v / max) * ih;
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join(' ');
  const area = `${line} L${x(points.length - 1)},${pad.t + ih} L${x(0)},${pad.t + ih} Z`;
  const { ticks } = axis;
  const last = points[points.length - 1];
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    const i = Math.round(((px - pad.l) / iw) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };

  return (
    <div className="chart-card">
      <div className="chart-head">
        <div><div className="chart-title">{t('Storage used over time')}</div><div className="muted small">{t('Total size of current files, by the month they were added')}</div></div>
        <button className="btn btn-secondary btn-sm" onClick={() => setTable(!table)} aria-pressed={table}>{table ? <><LineChart size={14} /> {t('Chart')}</> : <><Table2 size={14} /> {t('Table')}</>}</button>
      </div>
      {table ? (
        <table className="table compact"><thead><tr><th>{t('Month')}</th><th className="num">{t('Storage used')}</th></tr></thead>
          <tbody>{points.map((p) => <tr key={p.t}><td>{p.label}</td><td className="num">{formatSize(p.value)}</td></tr>)}</tbody></table>
      ) : (
        <div className="chart-wrap" ref={wrap}>
          <svg width={w} height={H} role="img" aria-label={t('Storage used grew to {size} by {month}', { size: formatSize(last.value), month: last.label })}>
            {ticks.map((tk) => (
              <g key={tk}>
                <line x1={pad.l} x2={w - pad.r} y1={y(tk)} y2={y(tk)} className="grid" />
                <text x={pad.l - 8} y={y(tk)} className="tick" textAnchor="end" dominantBaseline="middle">{axis.label(tk)}</text>
              </g>
            ))}
            {points.map((p, i) => (i % 2 === (points.length - 1) % 2
              ? <text key={p.t} x={x(i)} y={H - 8} className="tick" textAnchor={i === points.length - 1 ? 'end' : 'middle'}>{p.label}</text>
              : null))}
            <path d={area} className="area" />
            <path d={line} className="line" />
            <circle cx={x(points.length - 1)} cy={y(last.value)} r="4.5" className="dot" />
            <text x={x(points.length - 1) - 8} y={y(last.value) - 12} className="end-label" textAnchor="end">{formatSize(last.value)}</text>
            {hover != null && (
              <g>
                <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={pad.t + ih} className="crosshair" />
                <circle cx={x(hover)} cy={y(points[hover].value)} r="5" className="dot" />
              </g>
            )}
            <rect x={pad.l} y={pad.t} width={iw} height={ih} fill="transparent" onMouseMove={onMove} onMouseLeave={() => setHover(null)} />
          </svg>
          {hover != null && (
            <div className="chart-tip" style={{ left: Math.min(x(hover) + 12, w - 150), top: Math.max(4, y(points[hover].value) - 54) }}>
              <div className="muted small">{points[hover].label}</div>
              <div className="strong">{formatSize(points[hover].value)}</div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Meter list (team usage vs each team's quota) and ranked bars        */
/* ------------------------------------------------------------------ */
function MeterList({ rows }) {
  const t = useT();
  return (
    <div className="meter-list">
      {rows.map((r) => {
        const pct = r.quota ? (r.used / r.quota) * 100 : 0;
        const tone = pct >= 90 ? 'danger' : pct >= 75 ? 'warning' : '';
        return (
          <div key={r.id} className="meter-row">
            <span className="meter-name truncate">{r.name}</span>
            <span className={`meter ${tone}`} title={t('{name}: {used} of {quota} ({pct}%)', { name: r.name, used: formatSize(r.used), quota: formatSize(r.quota), pct: pct.toFixed(1) })} role="meter" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-label={t('{name} storage', { name: r.name })}>
              <span style={{ width: `${Math.min(100, Math.max(pct, r.used ? 1.5 : 0))}%` }} />
            </span>
            <span className="meter-fig">{formatSize(r.used)} <span className="muted">/ {formatSize(r.quota)}</span></span>
          </div>
        );
      })}
    </div>
  );
}

function RankedBars({ rows, total }) {
  const t = useT();
  const max = Math.max(...rows.map((r) => r.size), 1);
  return (
    <div className="ranked-bars">
      {rows.map((r) => (
        <div key={r.id} className="rbar-row" title={t('{name}: {size} ({pct}% of storage used)', { name: t(r.label), size: formatSize(r.size), pct: ((r.size / total) * 100).toFixed(1) })}>
          <span className="rbar-name">{t(r.label)}</span>
          <span className="rbar-track">
            <span className="rbar" style={{ width: `${(r.size / max) * 100}%` }} />
            <span className="rbar-val" style={{ left: `calc(${(r.size / max) * 100}% + 8px)` }}>{formatSize(r.size)}</span>
          </span>
        </div>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------------ */
function FileTable({ files, state, actions, extra }) {
  const t = useT();
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr><th>{t('File')}</th><th className="hide-sm">{t('Location')}</th><th className="hide-sm">{t('Owner')}</th>{extra && <th className="hide-sm">{extra.head}</th>}<th className="num">{t('Size')}</th></tr></thead>
        <tbody>
          {files.map((f) => {
            const owner = state.users.find((u) => u.id === f.ownerId);
            const it = f.item; // null: a file the admin can't open (counted on the server)
            return (
              <tr key={f.id} className={it ? 'clickable' : ''} onClick={it ? () => actions.open(it, [it]) : undefined}>
                <td><span className="cell-name-inline"><FileIcon item={f} size={22} />{it
                  ? <button type="button" className="link-btn cell-link truncate" onClick={(e) => { e.stopPropagation(); actions.open(it, [it]); }} aria-label={t('Open {name}', { name: f.name })}>{f.name}</button>
                  : <span className="truncate" title={t('You don’t have access to open this file')}>{f.name}</span>}</span></td>
                <td className="hide-sm muted truncate-cell">{f.location}</td>
                <td className="hide-sm"><span className="cell-owner"><Avatar user={owner} size={22} /><span className="truncate">{owner?.name || f.ownerName}</span></span></td>
                {extra && <td className="hide-sm muted nowrap">{extra.cell(f)}</td>}
                <td className="num nowrap">{formatSize(f.size)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Room in everyone's My Folders together: the per-person quota times the accounts that can still add files
 * (deactivated and offboarded ones can't). */
// Outside guests have no My Folders (isGuestMe): no personal space of theirs is counted.
export const personalQuota = (state) => state.org.userQuota * state.users.filter((u) => u.status !== 'disabled' && u.role !== 'Guest').length;

export default function StorageAnalytics({ stats: given = null }) {
  const { state } = useDrive();
  const t = useT();
  const actions = useItemActions();
  const [staleDays, setStaleDays] = useState(30);
  const own = useAdminStats();
  const stats = given || own;
  const s = useStorageStats(state, staleDays, stats.data);
  const staleSize = s.staleSize;
  const dupeWaste = s.dupeWaste;
  const orgQuota = Number(state.org.quota) || 0; // 0: no limit (Admin Console → Storage → Quotas)
  const pct = orgQuota > 0 ? (s.used / orgQuota) * 100 : 0;
  // On a server, nothing is shown until the whole organization's figures arrive (a partial count would mislead).
  if (stats.server && !stats.data) return given ? null : <StatsStatus stats={stats} />;

  return (
    <>
      {!given && <StatsStatus stats={stats} />}
      <div className="stat-row">
        <StatTile label={t('Storage used')} value={formatSize(s.used)} sub={orgQuota > 0 ? t('{pct}% of {quota}', { pct: pct < 0.1 ? '<0.1' : pct.toFixed(1), quota: formatSize(orgQuota) }) : t('No organization limit')} />
        <StatTile label={t('Files')} value={s.count.toLocaleString()} sub={t('{n, plural, one {# team folder} other {# team folders}}', { n: state.teams.length })} />
        <StatTile label={t('In Trash')} value={formatSize(s.trash)} sub={state.org.policies.trashRetentionDays ? t('Cleared after {n, plural, one {# day} other {# days}}', { n: state.org.policies.trashRetentionDays }) : t('Kept until emptied')} />
        <StatTile label={t('Older versions')} value={formatSize(s.versions)} sub={t('Up to {n} kept per file', { n: state.org.policies.maxVersions || 25 })} />
      </div>

      <GrowthChart points={s.months} />

      <div className="chart-grid">
        <div className="chart-card">
          <div className="chart-title">{t('Team folders')}</div>
          <div className="muted small chart-desc">{t('Usage against each team\'s quota, fullest first')}</div>
          <MeterList rows={[...s.teams, { id: 'personal', name: t('Personal spaces'), used: s.personalUsed, quota: personalQuota(state) }]} />
        </div>
        <div className="chart-card">
          <div className="chart-title">{t('By file type')}</div>
          <div className="muted small chart-desc">{t('Share of storage used, largest first')}</div>
          <RankedBars rows={s.types} total={s.used || 1} />
        </div>
      </div>

      <Section title={t('Largest files')} desc={t('The ten biggest files across the organization.')}>
        <FileTable files={s.largest} state={state} actions={actions} extra={{ head: t('Modified'), cell: (f) => formatDate(f.modifiedAt) }} />
      </Section>

      <Section title={t('Stale files')} desc={t('Not opened or changed in {days} days · {n, plural, one {# file} other {# files}}, {size}', { days: staleDays, n: s.staleCount, size: formatSize(staleSize) })}
        actions={<select className="select select-sm" value={staleDays} onChange={(e) => setStaleDays(Number(e.target.value))} aria-label={t('Stale after')}>
          {[30, 90, 180, 365].map((d) => <option key={d} value={d}>{d === 365 ? t('1 year') : t('{n, plural, one {# day} other {# days}}', { n: d })}</option>)}
        </select>}>
        {s.stale.length
          ? <FileTable files={s.stale.slice(0, 15)} state={state} actions={actions} extra={{ head: t('Last activity'), cell: (f) => formatDate(f.lastActivity) }} />
          : <EmptyState compact icon={Clock3} title={t('No stale files')} text={t('Every file was opened or changed in the last {days} days.', { days: staleDays })} />}
      </Section>

      <Section title={t('Possible duplicates')} desc={s.dupeCount ? t('{n, plural, one {# group} other {# groups}} with the same name and size · {size} could be freed', { n: s.dupeCount, size: formatSize(dupeWaste) }) : t('Files with the same name and size in different places.')}>
        {s.dupes.length ? (
          <div className="dupe-list">
            {s.dupes.map((g) => (
              <div key={g[0].id} className="dupe-group">
                <div className="dupe-head"><Copy size={14} className="muted" /> <strong className="truncate">{g[0].name.replace(/ \(\d+\)(?=\.[^.]+$|$)/, '')}</strong> <span className="muted small">· {t('{n} copies · {size} each', { n: g.length, size: formatSize(g[0].size) })}</span></div>
                {g.map((f) => (
                  <button key={f.id} className="dupe-row" disabled={!f.item} title={f.item ? undefined : t('You don’t have access to open this file')} onClick={() => f.item && actions.showInFolder(f.item)}>
                    <FileIcon item={f} size={18} /><span className="truncate grow">{f.location} / {f.name}</span><span className="muted small">{formatDate(f.modifiedAt)}</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        ) : <EmptyState compact icon={HardDrive} title={t('No duplicates found')} />}
      </Section>
      <p className="muted small">{t('Figures are calculated from the files currently in WorkDrive, across {teams} team folders and {users} personal spaces. Usage over time counts today\'s files by when they were added, so deleted files don\'t appear in earlier months.', { teams: state.teams.length, users: state.users.length })}</p>
    </>
  );
}

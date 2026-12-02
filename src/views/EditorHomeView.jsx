// Home page of each editor (Documents, Spreadsheets, Presentations), opened from the app launcher:
// a "Start a new …" band with Blank + templates, then your recent files of that kind.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus, LayoutGrid, List, ArrowDownAZ, Clock, MoreVertical, Users, LayoutTemplate, ChevronLeft, ChevronRight, Sparkles } from 'lucide-react';
import { TEMPLATES } from '../data/mockData';
import { useDrive } from '../store/DriveStore';
import { useUI } from '../store/UIContext';
import { useItemActions } from '../store/useItemActions';
import { canSee, isTrashedDeep } from '../store/selectors';
import { getFileType } from '../utils/fileTypes';
import { formatDate } from '../utils/format';
import { EmptyState, FileGlyph } from '../components/common';
import CardPreview from '../components/files/CardPreview';
import { useT } from '../i18n';

const KINDS = {
  docs: { ext: 'docx', cat: 'document', title: 'Documents', start: 'Start a new document', recent: 'Recent documents', blank: 'Blank document', base: 'Untitled document', tplCat: 'Documents', none: 'No documents yet' },
  sheets: { ext: 'xlsx', cat: 'spreadsheet', title: 'Spreadsheets', start: 'Start a new spreadsheet', recent: 'Recent spreadsheets', blank: 'Blank spreadsheet', base: 'Untitled spreadsheet', tplCat: 'Spreadsheets', none: 'No spreadsheets yet' },
  slides: { ext: 'pptx', cat: 'presentation', title: 'Presentations', start: 'Start a new presentation', recent: 'Recent presentations', blank: 'Blank presentation', base: 'Untitled presentation', tplCat: 'Presentations', none: 'No presentations yet' },
};
const DAY = 86400000;

/** Per-viewer view choices (grid/list, sort, owner filter); storage can be unavailable, so never rely on it. */
function useStoredState(key, initial) {
  const [v, setV] = useState(() => { try { return localStorage.getItem(key) || initial; } catch { return initial; } });
  const set = (x) => { setV(x); try { localStorage.setItem(key, x); } catch { /* private mode */ } };
  return [v, set];
}

const whenOf = (i) => i.lastOpened || i.modifiedAt || 0;
function groupLabel(at, now) {
  const startToday = new Date(now).setHours(0, 0, 0, 0);
  if (at >= startToday) return 'Today';
  if (now - at < 7 * DAY) return 'Previous 7 days';
  if (now - at < 30 * DAY) return 'Previous 30 days';
  return 'Earlier';
}

/** The banner's slides: the overview, then one per app (WorkDrive and the three editors). */
const BANNER_SLIDES = [
  { id: 'all', line1: 'Work smarter.', line2: 'Do more with', accent: 'Workspace' },
  { id: 'drive', line1: 'All your files, one drive.', line2: 'Store, share and find everything in', accent: 'WorkDrive', logo: true },
  { id: 'docs', line1: 'Write together.', line2: 'Draft, format and share in', accent: 'Documents', ext: 'docx' },
  { id: 'sheets', line1: 'Crunch the numbers.', line2: 'Formulas, formats and .xlsx in', accent: 'Spreadsheets', ext: 'xlsx' },
  { id: 'slides', line1: 'Tell your story.', line2: 'Build and present decks in', accent: 'Presentations', ext: 'pptx' },
];
const BANNER_INTERVAL = 6000;

function BannerArt({ slide }) {
  if (slide.id === 'all') {
    return (
      <div className="eh-banner-art" aria-hidden="true">
        <img className="eh-art eh-art-drive" src="/logo.png" alt="" draggable={false} />
        <span className="eh-art eh-art-doc"><FileGlyph ext="docx" size={54} /></span>
        <span className="eh-art eh-art-sheet"><FileGlyph ext="xlsx" size={44} /></span>
        <span className="eh-art eh-art-slide"><FileGlyph ext="pptx" size={40} /></span>
      </div>
    );
  }
  // One app: its icon large and tilted, with a smaller echo behind it.
  const icon = (size) => (slide.logo ? <img src="/logo.png" alt="" width={size} height={size} draggable={false} /> : <FileGlyph ext={slide.ext} size={size} />);
  return (
    <div className="eh-banner-art single" aria-hidden="true">
      <span className="eh-art eh-art-echo">{icon(46)}</span>
      <span className="eh-art eh-art-main">{icon(72)}</span>
    </div>
  );
}

/**
 * Banner above the templates: a carousel of five slides on the same black, colour-lit background.
 * Advances every 6 s; stops while hovered or focused, stops for good once you pick a slide (dots or arrow keys),
 * and never auto-plays with reduced motion.
 */
function WorkspaceBanner() {
  const t = useT();
  const n = BANNER_SLIDES.length;
  const [i, setI] = useState(0);
  const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [playing, setPlaying] = useState(!reduce);
  const [held, setHeld] = useState(false); // hovered or focused
  useEffect(() => {
    if (!playing || held) return undefined;
    const id = setInterval(() => setI((x) => (x + 1) % n), BANNER_INTERVAL);
    return () => clearInterval(id);
  }, [playing, held, n]);
  const go = (to) => { setPlaying(false); setI(((to % n) + n) % n); }; // choosing a slide keeps it there
  return (
    <section className="eh-banner" role="region" aria-roledescription={t('carousel')} aria-label={t('Workspace highlights')}
      onMouseEnter={() => setHeld(true)} onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHeld(false); }}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') go(i + 1); else if (e.key === 'ArrowLeft') go(i - 1); }}>
      <div className="eh-banner-track" style={{ transform: `translateX(-${i * 100}%)` }} aria-live={playing && !held ? 'off' : 'polite'}>
        {BANNER_SLIDES.map((s, idx) => (
          <div key={s.id} className="eh-banner-slide" role="group" aria-roledescription={t('slide')} aria-label={t('{i} of {n}', { i: idx + 1, n })}
            aria-hidden={idx !== i} inert={idx !== i ? '' : undefined}>
            <div className="eh-banner-text">
              <span className="eh-banner-badge" aria-hidden="true"><Sparkles size={16} /></span>
              <p className="eh-banner-title">
                {t(s.line1)}<br />
                {t(s.line2)} <span className="eh-banner-accent">{t(s.accent)}</span>.
              </p>
            </div>
            <BannerArt slide={s} />
          </div>
        ))}
      </div>
      <div className="eh-banner-controls">
        {BANNER_SLIDES.map((s, idx) => (
          <button key={s.id} type="button" className={`eh-banner-dot ${idx === i ? 'on' : ''}`} onClick={() => go(idx)}
            aria-label={t('Show slide {i}: {name}', { i: idx + 1, name: t(s.accent) })} aria-current={idx === i ? 'true' : undefined} />
        ))}
      </div>
    </section>
  );
}

/** One row of template cards that scrolls sideways (swipe, trackpad, or the arrow buttons) — never wraps. */
function TemplateSlider({ label, children }) {
  const t = useT();
  const row = useRef(null);
  const [edge, setEdge] = useState({ left: false, right: false });
  useEffect(() => {
    const el = row.current;
    if (!el) return undefined;
    const update = () => setEdge({ left: el.scrollLeft > 4, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
    update();
    el.addEventListener('scroll', update, { passive: true });
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(el);
    return () => { el.removeEventListener('scroll', update); ro?.disconnect(); };
  }, []);
  const slide = (dir) => {
    const el = row.current;
    if (!el) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dir * Math.max(200, el.clientWidth * 0.8), behavior: reduce ? 'auto' : 'smooth' });
  };
  return (
    <div className="eh-slider">
      {edge.left && <button type="button" className="eh-slide-btn prev" onClick={() => slide(-1)} aria-label={t('Previous templates')}><ChevronLeft size={20} /></button>}
      <div className="eh-tpl-row" ref={row} role="group" aria-label={label}>{children}</div>
      {edge.right && <button type="button" className="eh-slide-btn next" onClick={() => slide(1)} aria-label={t('More templates')}><ChevronRight size={20} /></button>}
    </div>
  );
}

/** A template drawn the way it will look, using the same first-page renderer as file cards. */
function TemplateThumb({ tpl, ext }) {
  const fake = useMemo(() => ({ id: `tpl-${tpl.id}`, ext, content: tpl.content, sheet: tpl.sheet, slides: tpl.slides }), [tpl, ext]);
  return <div className="eh-thumb"><CardPreview item={fake} /></div>;
}

export default function EditorHomeView({ kind }) {
  const k = KINDS[kind] || KINDS.docs;
  const t = useT();
  const { state, api } = useDrive();
  const ui = useUI();
  const actions = useItemActions();
  const [view, setView] = useStoredState('eh-view', 'grid');
  const [sort, setSort] = useStoredState('eh-sort', 'opened');
  const [owner, setOwner] = useStoredState('eh-owner', 'any');

  const templates = TEMPLATES.filter((x) => x.ext === k.ext);

  const files = useMemo(() => {
    const list = Object.values(state.items).filter((i) => i.type === 'file' && !i.trashed && getFileType(i.ext).category === k.cat
      && !isTrashedDeep(state.items, i.id) && canSee(state, i)
      && (owner === 'any' || (owner === 'me' ? i.ownerId === state.meId : i.ownerId !== state.meId)));
    return list.sort(sort === 'title' ? (a, b) => a.name.localeCompare(b.name) : (a, b) => whenOf(b) - whenOf(a)).slice(0, 120);
  }, [state, k.cat, owner, sort]);

  const create = (tpl) => {
    const content = tpl?.content ?? (k.ext === 'docx' ? '' : null);
    const sheet = tpl?.sheet || (k.ext === 'xlsx' ? [['', '', '', ''], ['', '', '', ''], ['', '', '', '']] : null);
    const slides = tpl?.slides || (k.ext === 'pptx' ? [{ title: '', body: '' }] : null); // empty placeholders show their prompts
    const size = (content?.length || 0) + JSON.stringify(sheet || slides || '').length + 4096;
    const created = api.createFile({ name: `${tpl ? tpl.name : k.base}.${k.ext}`, ext: k.ext, parentId: null, space: 'my', content, sheet, slides, size });
    api.logEvent(tpl ? 'Created from template' : 'File created', created.name, tpl ? tpl.name : '');
    api.markOpened(created.id);
    ui.toast(t('"{name}" created in My Folders', { name: created.name }), { type: 'success' });
    // Opens on top of this page in the editor; closing it comes back here.
    setTimeout(() => ui.openPreview(created.id, [created.id], { edit: true }), 0);
  };

  const ownerName = (i) => (i.ownerId === state.meId ? t('me') : state.users.find((u) => u.id === i.ownerId)?.name || '—');
  const shared = (i) => (i.sharedWith?.length || 0) > 0 || !!i.link?.enabled;
  const more = (e, item) => {
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    ui.showMenu({ x: r.right - 200, y: r.bottom + 4 }, actions.menuFor([item]));
  };
  const context = (e, item) => { e.preventDefault(); ui.showMenu({ x: e.clientX, y: e.clientY }, actions.menuFor([item])); };
  const open = (item) => actions.open(item, files);

  const now = Date.now();
  const groups = useMemo(() => {
    if (sort === 'title') return [[null, files]];
    const out = [];
    for (const f of files) {
      const g = groupLabel(whenOf(f), now);
      if (!out.length || out[out.length - 1][0] !== g) out.push([g, []]);
      out[out.length - 1][1].push(f);
    }
    return out;
  }, [files, sort, now]);

  return (
    <div className="page eh-page">
      <div className="eh-appbar">
        <FileGlyph ext={k.ext} size={30} />
        <h1 className="eh-title">{t(k.title)}</h1>
      </div>

      <section className="eh-start" aria-labelledby="eh-start-h">
        <div className="eh-inner">
          <WorkspaceBanner />
          <div className="eh-start-head">
            <h2 id="eh-start-h">{t(k.start)}</h2>
            <div className="eh-start-tools">
              <Link to="/templates" className="icon-btn" data-tip={t('All templates')} aria-label={t('All templates')}><LayoutTemplate size={18} /></Link>
            </div>
          </div>
          <TemplateSlider label={t(k.start)}>
            <button type="button" className="eh-tpl" onClick={() => create(null)}>
              <div className="eh-thumb eh-blank"><Plus size={44} strokeWidth={1.4} /></div>
              <span className="eh-tpl-cap">
                <span className="eh-tpl-name truncate">{t(k.blank)}</span>
                <span className="eh-tpl-desc truncate">{t('Start from scratch')}</span>
              </span>
            </button>
            {templates.map((tpl) => (
              <button type="button" key={tpl.id} className="eh-tpl" onClick={() => create(tpl)} title={tpl.description}>
                <TemplateThumb tpl={tpl} ext={k.ext} />
                <span className="eh-tpl-cap">
                  <span className="eh-tpl-name truncate">{t(tpl.name)}</span>
                  <span className="eh-tpl-desc truncate">{t(tpl.description)}</span>
                </span>
              </button>
            ))}
          </TemplateSlider>
        </div>
      </section>

      <section className="eh-recent" aria-labelledby="eh-recent-h">
        <div className="eh-inner">
          <div className="eh-recent-head">
            <h2 id="eh-recent-h">{t(k.recent)}</h2>
            <div className="eh-recent-tools">
              <label className="eh-owner">
                <span className="sr-only">{t('Owner')}</span>
                <select className="select" value={owner} onChange={(e) => setOwner(e.target.value)}>
                  <option value="any">{t('Owned by anyone')}</option>
                  <option value="me">{t('Owned by me')}</option>
                  <option value="others">{t('Not owned by me')}</option>
                </select>
              </label>
              <button type="button" className="icon-btn" onClick={() => setView(view === 'grid' ? 'list' : 'grid')}
                aria-label={view === 'grid' ? t('List view') : t('Grid view')} data-tip={view === 'grid' ? t('List view') : t('Grid view')}>
                {view === 'grid' ? <List size={18} /> : <LayoutGrid size={18} />}
              </button>
              <button type="button" className={`icon-btn ${sort === 'title' ? 'active' : ''}`} aria-pressed={sort === 'title'} onClick={() => setSort(sort === 'title' ? 'opened' : 'title')}
                aria-label={t('Sort by title')} data-tip={sort === 'title' ? t('Sorted A–Z · click for most recent') : t('Sort A–Z')}>
                {sort === 'title' ? <ArrowDownAZ size={18} /> : <Clock size={18} />}
              </button>
            </div>
          </div>

          {files.length === 0 ? (
            <EmptyState icon={() => <FileGlyph ext={k.ext} size={40} />} title={t(k.none)} text={t('Start one above, or upload files to your drive.')} />
          ) : view === 'grid' ? (
            groups.map(([label, list]) => (
              <div key={label || 'all'} className="eh-group">
                {label && <h3 className="eh-group-h">{t(label)}</h3>}
                <ul className="eh-grid">
                  {list.map((f) => (
                    <li key={f.id} className="eh-card" onContextMenu={(e) => context(e, f)}>
                      <button type="button" className="eh-card-open" onClick={() => open(f)} aria-label={t('Open {name}', { name: f.name })}>
                        <div className="eh-thumb"><CardPreview item={f} /></div>
                      </button>
                      <div className="eh-card-foot">
                        <button type="button" className="eh-card-name truncate" onClick={() => open(f)} title={f.name} tabIndex={-1}>{f.name}</button>
                        <div className="eh-card-meta">
                          <FileGlyph ext={f.ext} size={18} />
                          {shared(f) && <Users size={14} aria-label={t('Shared')} />}
                          <span className="truncate">{f.lastOpened ? t('Opened {date}', { date: formatDate(f.lastOpened) }) : formatDate(f.modifiedAt)}</span>
                          <button type="button" className="icon-btn sm" onClick={(e) => more(e, f)} aria-label={t('More actions for {name}', { name: f.name })}><MoreVertical size={16} /></button>
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          ) : (
            <div className="eh-list" role="table" aria-label={t(k.recent)}>
              <div className="eh-list-row eh-list-head" role="row">
                <span role="columnheader">{t('Name')}</span>
                <span role="columnheader" className="hide-sm">{t('Owner')}</span>
                <span role="columnheader">{sort === 'title' ? t('Modified') : t('Last opened by me')}</span>
                <span role="columnheader"><span className="sr-only">{t('Actions')}</span></span>
              </div>
              {groups.map(([label, list]) => (
                <div key={label || 'all'} role="rowgroup">
                  {label && <div className="eh-group-h" role="row"><span role="cell">{t(label)}</span></div>}
                  {list.map((f) => (
                    <div key={f.id} className="eh-list-row" role="row" onContextMenu={(e) => context(e, f)}>
                      <span role="cell" className="eh-list-name min0">
                        <FileGlyph ext={f.ext} size={22} />
                        <button type="button" className="truncate" onClick={() => open(f)} title={f.name}>{f.name}</button>
                        {shared(f) && <Users size={15} aria-label={t('Shared')} />}
                      </span>
                      <span role="cell" className="muted truncate hide-sm">{ownerName(f)}</span>
                      <span role="cell" className="muted">{formatDate(sort === 'title' ? f.modifiedAt : whenOf(f))}</span>
                      <span role="cell"><button type="button" className="icon-btn sm" onClick={(e) => more(e, f)} aria-label={t('More actions for {name}', { name: f.name })}><MoreVertical size={16} /></button></span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

// View tab panes and dialogs for the document editor: Navigation pane, rulers, Zoom dialog and Read Mode.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { X, Search, ChevronRight, ChevronDown, ChevronLeft, BookOpen } from 'lucide-react';
import { Shell } from './insertTools';
import { useDrags, onDrag, offDrag } from './ribbon';
import { headingTree, rulerTicks, snapIn, readPages, READ_WIDTHS, PAGE_COLORS } from './docView';
import { t } from '../i18n/core';

const PX = 96;

/* ---------------- Navigation pane ---------------- */

/**
 * View → Navigation Pane: Headings (click to go, collapse sub-headings), Pages (jump to a page) and Results
 * (search the document, click a match to select it).
 */
export function NavigationPane({ headings, current, onGoHeading, pages, curPage, onGoPage, search, onGoResult, version, onClose }) {
  const [tab, setTab] = useState('headings');
  const [q, setQ] = useState('');
  const [collapsed, setCollapsed] = useState(() => new Set());
  const rows = useMemo(() => headingTree(headings, collapsed), [headings, collapsed]);
  const results = useMemo(() => (q.trim() ? search(q) : []), [q, version]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (i) => setCollapsed((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  // Headings with a match are marked while searching, as in Word.
  const hit = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? new Set(headings.map((h, i) => (h.text.toLowerCase().includes(s) ? i : -1)).filter((i) => i >= 0)) : new Set();
  }, [q, headings]);
  return (
    <aside className="wd-nav" aria-label={t('Navigation')}>
      <div className="wd-comments-head">
        <strong>{t('Navigation')}</strong>
        <button type="button" className="icon-btn sm" onClick={onClose} aria-label={t('Close Navigation pane')}><X size={16} /></button>
      </div>
      <form className="wd-grid-search wd-nav-search" role="search" onSubmit={(e) => { e.preventDefault(); setTab('results'); }}>
        <Search size={14} aria-hidden="true" />
        <input value={q} placeholder={t('Search document')} aria-label={t('Search document')}
          onChange={(e) => { setQ(e.target.value); if (e.target.value.trim()) setTab('results'); }}
          onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); } }} />
        {q && <button type="button" className="icon-btn sm" onClick={() => setQ('')} aria-label={t('Clear search')}><X size={14} /></button>}
      </form>
      <div className="wd-nav-tabs" role="tablist" aria-label={t('Navigation views')}>
        {[['headings', t('Headings')], ['pages', t('Pages')], ['results', t('Results')]].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={tab === k} className={`wd-nav-tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      <div className="wd-nav-body" role="tabpanel" aria-label={tab === 'headings' ? t('Headings') : tab === 'pages' ? t('Pages') : t('Results')}>
        {tab === 'headings' && (rows.length ? (
          <ul className="wd-nav-tree" role="tree" aria-label={t('Headings')}>
            {rows.map((h) => (
              <li key={h.index} role="treeitem" aria-level={h.depth + 1} aria-expanded={h.hasKids ? h.open : undefined} aria-selected={current === h.index}
                className={`wd-nav-h ${current === h.index ? 'on' : ''} ${hit.has(h.index) ? 'hit' : ''}`} style={{ paddingLeft: 4 + h.depth * 14 }}>
                {h.hasKids
                  ? <button type="button" className="wd-nav-twist" onClick={() => toggle(h.index)} aria-label={h.open ? t('Collapse') : t('Expand')}>{h.open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}</button>
                  : <span className="wd-nav-twist" />}
                <button type="button" className="wd-nav-link" onClick={() => onGoHeading(h.index)} title={h.text}>{h.text}</button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="wd-nav-empty">{t('Create an interactive outline of your document.')}<br /><br />{t('It’s a great way to keep track of where you are or quickly move your content around.')}<br /><br />{t('To get started, go to the Home tab and apply Heading styles to the headings in your document.')}</p>
        ))}
        {tab === 'pages' && (
          <div className="wd-nav-pages">
            {pages.map((p) => (
              <button key={p.n} type="button" className={`wd-nav-page ${curPage === p.n ? 'on' : ''}`} onClick={() => onGoPage(p.n)} aria-label={t('Page {n}', { n: p.n })} aria-current={curPage === p.n ? 'page' : undefined}>
                <span className="wd-nav-thumb" aria-hidden="true">{p.lines.map((l, i) => <span key={i} className={l.h ? 'h' : ''}>{l.t}</span>)}</span>
                <span className="wd-nav-pnum">{p.n}</span>
              </button>
            ))}
          </div>
        )}
        {tab === 'results' && (!q.trim() ? <p className="wd-nav-empty">{t('Search for text in your document. The matches show here; click one to go to it.')}</p>
          : results.length === 0 ? <p className="wd-nav-empty">{t('No results. Check the spelling, or try another word.')}</p> : (
            <>
              <div className="wd-nav-count" role="status">{results.length >= 500 ? t('More than 500 results') : t('{n, plural, one {# result} other {# results}}', { n: results.length })}</div>
              <ul className="wd-nav-results">
                {results.map((r, i) => (
                  <li key={`${r.block}:${r.start}`}>
                    <button type="button" className="wd-nav-result" onClick={() => onGoResult(r, i)}>{r.before}<mark>{r.match}</mark>{r.after}</button>
                  </li>
                ))}
              </ul>
            </>
          ))}
      </div>
    </aside>
  );
}

/* ---------------- Rulers ---------------- */

/**
 * The horizontal ruler over the page. The grey ends are the margins; drag their edges to change the margins, and
 * drag the indent markers to indent the current paragraph (first line ▽, hanging/left △ with its box, right △).
 * Double-click opens Page Setup.
 */
export function HRuler({ pageW, mar, zoom, indents, onMargin, onIndent, onSetup }) {
  const drags = useDrags();
  const ppi = PX * zoom;
  const [drag, setDrag] = useState(null); // { kind, at } while dragging
  const ticks = useMemo(() => rulerTicks(pageW, mar[3], ppi), [pageW, mar[3], ppi]); // eslint-disable-line react-hooks/exhaustive-deps
  const textL = mar[3]; const textR = pageW - mar[1];
  // First line sits at the left indent plus a positive first-line indent; a hanging indent moves the other lines.
  const hang = Math.max(0, -indents.first);
  const pos = {
    marginL: textL, marginR: textR,
    first: textL + indents.left + Math.max(0, indents.first), left: textL + indents.left, right: textR - indents.right,
  };
  if (drag) pos[drag.kind] = drag.at;
  if (drag?.kind === 'left') pos.first = drag.at + Math.max(0, indents.first);
  const start = (kind) => (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const el = e.currentTarget.closest('.wd-hruler');
    const box = el.getBoundingClientRect();
    const range = {
      marginL: [0, textR - 1], marginR: [textL + 1, pageW],
      first: [textL + indents.left, textR - 0.5], left: [0, textR - 0.5], right: [textL + 0.5, pageW],
    }[kind];
    let at = pos[kind];
    const move = (ev) => { at = snapIn((ev.clientX - box.left) / ppi, range[0], range[1]); setDrag({ kind, at }); };
    const up = () => {
      offDrag(drags, move, up);
      setDrag(null);
      if (kind === 'marginL') onMargin(3, at);
      else if (kind === 'marginR') onMargin(1, pageW - at);
      else if (kind === 'right') onIndent('right', textR - at);
      else if (kind === 'first') onIndent('first', at - textL - indents.left);
      else onIndent('left', at - textL);
    };
    onDrag(drags, move, up);
    setDrag({ kind, at });
  };
  const x = (inches) => `${inches * ppi}px`;
  const tipVal = !drag ? 0 : { marginL: drag.at, marginR: pageW - drag.at, right: textR - drag.at, first: drag.at - textL - indents.left, left: drag.at - textL }[drag.kind];
  const tip = drag ? `${tipVal.toFixed(2)}"` : '';
  return (
    <div className="wd-hruler" style={{ width: x(pageW) }} onDoubleClick={onSetup} role="presentation" aria-hidden="true" title={t('Double-click for Page Setup')}>
      <div className="wd-ruler-margin" style={{ left: 0, width: x(pos.marginL) }} />
      <div className="wd-ruler-margin" style={{ left: x(pos.marginR), right: 0 }} />
      {ticks.map((t) => <span key={t.at} className={`wd-tick ${t.kind}`} style={{ left: x(t.at) }}>{t.label}</span>)}
      <span className="wd-ruler-edge" style={{ left: x(pos.marginL) }} onPointerDown={start('marginL')} />
      <span className="wd-ruler-edge" style={{ left: x(pos.marginR) }} onPointerDown={start('marginR')} />
      <span className="wd-ind first" style={{ left: x(pos.first) }} onPointerDown={start('first')} />
      <span className="wd-ind left" style={{ left: x(pos.left + hang) }} onPointerDown={start('left')} />
      <span className="wd-ind right" style={{ left: x(pos.right) }} onPointerDown={start('right')} />
      {drag && <span className="wd-ruler-tip" style={{ left: x(drag.at) }}>{tip}</span>}
    </div>
  );
}

/** The vertical ruler beside each page (inside the zoomed page, so it scrolls and scales with it). */
export function VRuler({ pageH, mar, pages }) {
  const ticks = useMemo(() => rulerTicks(pageH, mar[0], PX), [pageH, mar[0]]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="wd-vruler" aria-hidden="true">
      {Array.from({ length: pages }, (_, p) => (
        <div key={p} className="wd-vruler-page" style={{ top: `${p * pageH}in`, height: `${pageH}in` }}>
          <div className="wd-ruler-margin" style={{ top: 0, height: `${mar[0]}in` }} />
          <div className="wd-ruler-margin" style={{ bottom: 0, height: `${mar[2]}in` }} />
          {ticks.map((t) => <span key={t.at} className={`wd-tick ${t.kind}`} style={{ top: `${t.at}in` }}>{t.label}</span>)}
        </div>
      ))}
    </div>
  );
}

/* ---------------- Zoom dialog ---------------- */

/** View → Zoom: preset percentages, Page width, Text width, Whole page, or any percentage from 10% to 500%. */
export function ZoomDialog({ zoom, onOk, onCancel }) {
  const [kind, setKind] = useState(String(Math.round(zoom * 100)));
  const [pct, setPct] = useState(Math.round(zoom * 100));
  const presets = [['200', '200%'], ['100', '100%'], ['75', '75%'], ['pageWidth', t('Page width')], ['textWidth', t('Text width')], ['wholePage', t('Whole page')]];
  const valid = pct >= 10 && pct <= 500;
  const preview = /^\d+$/.test(kind) ? Number(kind) : null;
  return (
    <Shell title={t('Zoom')} width={420} onCancel={onCancel} okDisabled={!valid} onOk={() => onOk(/^\d+$/.test(kind) ? String(pct) : kind)}>
      <div className="wd-zoom-dlg">
        <fieldset className="wd-zoom-opts">
          <legend className="wd-pal-title">{t('Zoom to')}</legend>
          {presets.map(([k, l]) => (
            <label key={k} className="wd-dlg-check">
              <input type="radio" name="wd-zoom" checked={kind === k} onChange={() => { setKind(k); if (/^\d+$/.test(k)) setPct(Number(k)); }} /> {l}
            </label>
          ))}
        </fieldset>
        <div className="wd-zoom-side">
          <label className="wd-dlg-field">{t('Percent')}
            <input className="input" type="number" min="10" max="500" step="1" value={pct}
              onChange={(e) => { const v = Number(e.target.value); setPct(v); setKind(String(v)); }} aria-invalid={!valid} />
          </label>
          {!valid && <p className="wd-dlg-note warn">{t('Enter a value from 10 to 500.')}</p>}
          <div className="wd-pal-title">{t('Preview')}</div>
          <div className="wd-zoom-preview" aria-hidden="true">
            <span style={{ fontSize: `${Math.max(6, Math.min(40, 13 * ((preview ?? 100) / 100)))}px` }}>AaBbCcDdEeXxYyZz</span>
          </div>
        </div>
      </div>
    </Shell>
  );
}

/* ---------------- Read Mode ---------------- */

/**
 * View → Read Mode: the document laid out in screen-sized columns that turn like pages, with the editing tools
 * put away. Arrow keys, Page Up/Down, Space, the mouse wheel or the side arrows turn the page; Esc goes back.
 * The View menu sets the column width, page colour and text size.
 */
export function ReadMode({ html, name, bodyClass, bodyStyle, settings, onSettings, onExit }) {
  const box = useRef(null);
  const cols = useRef(null);
  const [lay, setLay] = useState({ n: 1, colW: 640, w: 640, h: 600, gap: 64 });
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);
  const [menu, setMenu] = useState(false);
  const step = lay.w + lay.gap;

  useLayoutEffect(() => {
    const measure = () => {
      const b = box.current;
      if (!b) return;
      const gap = 64;
      const availW = b.clientWidth - 2 * 72; // room for the page-turn arrows
      const availH = b.clientHeight - 56;
      const want = READ_WIDTHS[settings.width]?.[1] || 640;
      const n = Math.max(1, Math.floor((availW + gap) / (want + gap)));
      const colW = Math.max(240, Math.min(want, availW));
      setLay({ n, colW, w: n * colW + (n - 1) * gap, h: Math.max(200, availH), gap });
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(box.current);
    return () => ro?.disconnect();
  }, [settings.width]);
  useLayoutEffect(() => {
    const c = cols.current;
    if (!c) return;
    const n = readPages(c.scrollWidth + lay.gap, step);
    setPages(n);
    setPage((p) => Math.min(p, n - 1));
  }, [lay, html, settings.size, step]);
  useEffect(() => { if (cols.current) cols.current.scrollLeft = page * step; }, [page, step, lay]);
  useEffect(() => { box.current?.focus(); }, []);

  const go = (d) => setPage((p) => Math.max(0, Math.min(pages - 1, p + d)));
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (menu) setMenu(false); else onExit(); return; }
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); go(1); }
    if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); go(-1); }
    if (e.key === 'Home') { e.preventDefault(); setPage(0); }
    if (e.key === 'End') { e.preventDefault(); setPage(pages - 1); }
  };
  const wheel = useRef(0);
  const onWheel = (e) => {
    const now = Date.now();
    if (now - wheel.current < 350 || Math.abs(e.deltaY) + Math.abs(e.deltaX) < 8) return;
    wheel.current = now;
    go((Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY) > 0 ? 1 : -1);
  };
  const [bg, fg] = (PAGE_COLORS[settings.color] || PAGE_COLORS.none).slice(1);
  return (
    <div className={`wd-read ${settings.color === 'inverse' ? 'dark' : ''}`} style={{ '--rd-bg': bg, '--rd-fg': fg }} role="dialog" aria-modal="true" aria-label={t('Read Mode: {name}', { name })}>
      <div className="wd-read-bar">
        <div className="wd-read-menu" data-open={menu || undefined}>
          <button type="button" className="wd-read-btn" aria-haspopup="true" aria-expanded={menu} onClick={() => setMenu(!menu)}>{t('View')} <ChevronDown size={12} /></button>
          {menu && (
            <div className="wd-pop wd-read-pop" role="menu" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setMenu(false); box.current?.focus(); } }}>
              <div className="wd-pal-title">{t('Column Width')}</div>
              {Object.entries(READ_WIDTHS).map(([k, [l]]) => <button key={k} type="button" role="menuitemradio" aria-checked={settings.width === k} className={`wd-menu-item ${settings.width === k ? 'on' : ''}`} onClick={() => onSettings({ ...settings, width: k })}>{t(l)}</button>)}
              <div className="wd-pal-title">{t('Page Color')}</div>
              {['none', 'sepia', 'inverse'].map((k) => <button key={k} type="button" role="menuitemradio" aria-checked={settings.color === k} className={`wd-menu-item ${settings.color === k ? 'on' : ''}`} onClick={() => onSettings({ ...settings, color: k })}>{t(PAGE_COLORS[k][0])}</button>)}
              <div className="wd-pal-title">{t('Text Size')}</div>
              <div className="wd-read-sizes">
                {[90, 100, 115, 130].map((s) => <button key={s} type="button" role="menuitemradio" aria-checked={settings.size === s} className={`wd-menu-item ${settings.size === s ? 'on' : ''}`} onClick={() => onSettings({ ...settings, size: s })}>{s}%</button>)}
              </div>
            </div>
          )}
        </div>
        <span className="wd-read-title"><BookOpen size={15} aria-hidden="true" /> {name}</span>
        <button type="button" className="wd-read-btn" onClick={onExit} aria-label={t('Exit Read Mode (Esc)')} data-tip={t('Exit Read Mode (Esc)')}><X size={16} /></button>
      </div>
      <div className="wd-read-stage" ref={box} tabIndex={0} onKeyDown={onKey} onWheel={onWheel} aria-label={t('Document pages')}>
        <button type="button" className="wd-read-turn prev" onClick={() => go(-1)} disabled={page === 0} aria-label={t('Previous screen')}><ChevronLeft size={28} /></button>
        <div ref={cols} className={`wd-read-cols wd-body ${bodyClass}`}
          style={{ ...bodyStyle, width: lay.w, height: lay.h, columnCount: lay.n, columnGap: lay.gap, fontSize: `${(settings.size || 100) / 100}em` }}
          dangerouslySetInnerHTML={{ __html: html }} />
        <button type="button" className="wd-read-turn next" onClick={() => go(1)} disabled={page >= pages - 1} aria-label={t('Next screen')}><ChevronRight size={28} /></button>
      </div>
      <div className="wd-read-foot" role="status" aria-live="polite">{t('Screen {page} of {pages}', { page: page + 1, pages })}</div>
    </div>
  );
}

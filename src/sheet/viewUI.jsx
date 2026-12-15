// View tab UI: the Page Layout view (pages with rulers, headings, header and footer), Zoom, Custom Views and the
// Navigation pane.
import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Table2, ChartColumn, Image as ImageIcon, Shapes, Tag, Search, FileSpreadsheet } from 'lucide-react';
import { Pane } from './reviewUI';
import { useDialogFocus } from '../utils/useDialogFocus';
import { t } from '../i18n/core';

function Shell({ title, width, children, onCancel, onOk, okLabel, extra, closeLabel }) {
  const dlgRef = useRef(null);
  useDialogFocus(dlgRef, onCancel);
  return (
    <div className="sx-dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <form ref={dlgRef} className="sx-dialog" style={width ? { width: `min(${width}px, 100%)` } : undefined} role="dialog" aria-label={title}
        onSubmit={(e) => { e.preventDefault(); onOk?.(); }}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
        <div className="sx-dialog-title">{title}</div>
        {children}
        <div className="sx-dialog-actions">
          {extra}
          <span className="grow" />
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>{closeLabel || (onOk ? t('Cancel') : t('Close'))}</button>
          {onOk && <button type="submit" className="btn btn-primary btn-sm">{okLabel || t('OK')}</button>}
        </div>
      </form>
    </div>
  );
}

/* ---------------- Zoom ---------------- */

const PRESETS = [200, 100, 75, 50, 25];
/** View → Zoom: preset magnifications, Fit selection, or a custom percentage (10–400). onOk(zoom | 'fit'). */
export function ZoomDialog({ zoom, onOk, onCancel }) {
  const cur = Math.round(zoom * 100);
  const [pick, setPick] = useState(PRESETS.includes(cur) ? String(cur) : 'custom');
  const [custom, setCustom] = useState(String(cur));
  const [err, setErr] = useState('');
  const ok = () => {
    if (pick === 'fit') { onOk('fit'); return; }
    const v = pick === 'custom' ? Number(custom) : Number(pick);
    if (!(v >= 10 && v <= 400)) { setErr(t('Enter a whole number from 10 to 400.')); return; }
    onOk(Math.round(v) / 100);
  };
  return (
    <Shell title={t('Zoom')} width={260} onCancel={onCancel} onOk={ok}>
      <div className="sx-fc-label">{t('Magnification')}</div>
      <div className="sx-zoom-opts" role="radiogroup" aria-label={t('Magnification')}>
        {PRESETS.map((p) => <label key={p} className="sx-check"><input type="radio" name="zoom" checked={pick === String(p)} onChange={() => setPick(String(p))} /> {p}%</label>)}
        <label className="sx-check"><input type="radio" name="zoom" checked={pick === 'fit'} onChange={() => setPick('fit')} /> {t('Fit selection')}</label>
        <label className="sx-check sx-zoom-custom"><input type="radio" name="zoom" checked={pick === 'custom'} onChange={() => setPick('custom')} /> {t('Custom:')}
          <input className="input" type="number" min="10" max="400" value={custom} aria-label={t('Custom zoom percentage')} onFocus={() => setPick('custom')} onChange={(e) => { setCustom(e.target.value); setErr(''); }} /> %
        </label>
      </div>
      {err && <p className="sx-dialog-err" role="alert">{err}</p>}
    </Shell>
  );
}

/* ---------------- Custom Views ---------------- */

/** View → Custom Views: named window settings to come back to. */
export function CustomViewsDialog({ views, onShow, onAdd, onDelete, onCancel }) {
  const [sel, setSel] = useState(views[0]?.id || null);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [print, setPrint] = useState(true);
  const [hidden, setHidden] = useState(true);
  const [err, setErr] = useState('');
  if (adding) {
    const ok = () => {
      const n = name.trim();
      if (!n) { setErr(t('Type a name for the view.')); return; }
      if (views.some((v) => v.name.toLowerCase() === n.toLowerCase())) { setErr(t('A view with this name already exists. Choose another name.')); return; }
      onAdd({ name: n, print, hidden });
    };
    return (
      <Shell title={t('Add View')} width={360} onCancel={() => setAdding(false)} onOk={ok}>
        <label className="sx-field">{t('Name')}<input className="input" value={name} autoFocus onChange={(e) => { setName(e.target.value); setErr(''); }} /></label>
        <div className="sx-fc-label">{t('Include in view')}</div>
        <label className="sx-check"><input type="checkbox" checked={print} onChange={(e) => setPrint(e.target.checked)} /> {t('Print settings')}</label>
        <label className="sx-check"><input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} /> {t('Hidden rows, columns and filter settings')}</label>
        {err && <p className="sx-dialog-err" role="alert">{err}</p>}
      </Shell>
    );
  }
  return (
    <Shell title={t('Custom Views')} width={400} onCancel={onCancel} closeLabel={t('Close')}
      extra={(
        <>
          <button type="button" className="btn btn-primary btn-sm" disabled={!sel} onClick={() => onShow(sel)}>{t('Show')}</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setAdding(true); setName(''); setErr(''); }}>{t('Add…')}</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!sel} onClick={() => { onDelete(sel); setSel(null); }}>{t('Delete')}</button>
        </>
      )}>
      <div className="sx-fc-label">{t('Views:')}</div>
      <div className="sx-cv-list" role="listbox" aria-label={t('Views')}>
        {views.length === 0 && <div className="sx-fc-hint sx-er-empty">{t('No custom views yet. Choose Add to save the current zoom, view, selection and settings.')}</div>}
        {views.map((v) => (
          <button key={v.id} type="button" role="option" aria-selected={sel === v.id} className={sel === v.id ? 'on' : ''} onClick={() => setSel(v.id)} onDoubleClick={() => onShow(v.id)}>
            <span className="truncate">{v.name}</span><span className="sx-fc-hint">{v.sheet} · {Math.round(v.zoom * 100)}%</span>
          </button>
        ))}
      </div>
    </Shell>
  );
}

/* ---------------- Navigation ---------------- */

const NAV_ICONS = { table: Table2, chart: ChartColumn, image: ImageIcon, shape: Shapes, name: Tag };
/** View → Navigation: every sheet, with its tables, charts, pictures, shapes and named ranges. */
export function NavigationPane({ book, si, itemsOf, onSheet, onItem, onClose }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(() => new Set([si]));
  const ql = q.trim().toLowerCase();
  return (
    <Pane title={t('Navigation')} onClose={onClose}>
      <div className="sx-thes-search">
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search sheets and items')} aria-label={t('Search sheets and items')} />
        <Search size={15} aria-hidden="true" />
      </div>
      <ul className="sx-nav-list">
        {book.sheets.map((sh, i) => {
          const items = itemsOf(i).filter((x) => !ql || x.label.toLowerCase().includes(ql));
          if (ql && !items.length && !sh.name.toLowerCase().includes(ql)) return null;
          const expanded = open.has(i) || !!ql;
          return (
            <li key={sh.name}>
              <div className={`sx-nav-sheet ${i === si ? 'on' : ''}`}>
                <button type="button" className="sx-nav-caret" aria-label={expanded ? t('Collapse {name}', { name: sh.name }) : t('Expand {name}', { name: sh.name })} aria-expanded={expanded} disabled={!items.length}
                  onClick={() => setOpen((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; })}>
                  <ChevronRight size={13} style={{ transform: expanded ? 'rotate(90deg)' : undefined, opacity: items.length ? 1 : 0.25 }} />
                </button>
                <button type="button" className="sx-nav-name" onClick={() => onSheet(i)}><FileSpreadsheet size={14} aria-hidden="true" /><span className="truncate">{sh.name}</span></button>
              </div>
              {expanded && items.length > 0 && (
                <ul className="sx-nav-items">
                  {items.map((x, j) => {
                    const Icon = NAV_ICONS[x.kind] || Shapes;
                    return <li key={j}><button type="button" className="sx-nav-item" onClick={() => onItem(i, x)} disabled={x.hidden}><Icon size={13} aria-hidden="true" /><span className="truncate">{x.label}</span></button></li>;
                  })}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </Pane>
  );
}

/* ---------------- Page Layout view ---------------- */

/** A ruler in inches: margins shaded, ticks every quarter inch, numbers from the left / top margin. */
function Ruler({ vertical, length, inches, start, end, zoom }) {
  const IN = 96 * zoom;
  const ticks = [];
  for (let q = 0; q <= Math.floor(inches * 4); q++) {
    const at = q * IN / 4;
    const whole = q % 4 === 0;
    const fromStart = (q / 4) - start;
    ticks.push(<span key={q} className={`sx-rl-tick ${whole ? 'big' : q % 2 === 0 ? 'mid' : ''}`} style={vertical ? { top: at } : { left: at }}>
      {whole && fromStart > 0 && q / 4 < inches - 0.1 ? <em>{Math.round(fromStart)}</em> : null}</span>);
  }
  return (
    <div className={`sx-ruler ${vertical ? 'v' : 'h'}`} style={vertical ? { height: length } : { width: length }} aria-hidden="true">
      <span className="sx-rl-margin" style={vertical ? { top: 0, height: start * IN } : { left: 0, width: start * IN }} />
      <span className="sx-rl-margin" style={vertical ? { bottom: 0, height: end * IN } : { right: 0, width: end * IN }} />
      {ticks}
    </div>
  );
}

/** Header / footer zone of a page: shows the text; click to edit (Enter saves, Esc cancels). */
function HeaderZone({ kind, value, height, readOnly, onSave }) {
  const [draft, setDraft] = useState(null);
  const box = useRef(null);
  useEffect(() => { if (draft != null) box.current?.focus(); }, [draft != null]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`sx-pl-hf ${kind} ${value ? 'has' : ''} ${draft != null ? 'editing' : ''}`} style={{ height }}
      onMouseDown={(e) => e.stopPropagation()} onClick={() => { if (!readOnly && draft == null) setDraft(value || ''); }}>
      {draft != null ? (
        <input ref={box} className="sx-pl-hf-input" value={draft} aria-label={kind === 'header' ? t('Header') : t('Footer')}
          onChange={(e) => setDraft(e.target.value)} onBlur={() => { onSave(draft.trim()); setDraft(null); }}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.preventDefault(); setDraft(null); } }} />
      ) : value ? <span className="sx-pl-hf-text">{value}</span> : !readOnly ? <span className="sx-pl-hf-ph">{kind === 'header' ? t('Add header') : t('Add footer')}</span> : null}
    </div>
  );
}

/**
 * View → Page Layout: the sheet as printed pages. Cells come from the grid's own renderer (renderCells(page)) so
 * they look the same; click selects (typing edits through the formula bar), double-click edits in Normal view.
 */
export function PageLayoutView({ layout, ps, zoom, ruler, headings, grid, colLeft, rowTop, colName, header, footer, readOnly, onHeader, onFooter,
  renderCells, renderObjects, rects, onCellDown, onCellDouble, onKeyDown, activePage, viewRef }) {
  const IN = 96 * zoom;
  const pw = ps.pageW * IN; const ph = ps.pageH * IN;
  const { k, pages } = layout;
  const scale = k * zoom;
  const [visible, setVisible] = useState(() => new Set(pages.slice(0, 6).map((p) => p.n)));
  const pageEls = useRef({});
  const scrollRef = useRef(null);
  const pageKey = pages.map((p) => `${p.n}:${p.r1}-${p.r2}:${p.c1}-${p.c2}`).join('|');
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') { setVisible(new Set(pages.map((p) => p.n))); return undefined; }
    const io = new IntersectionObserver((entries) => {
      setVisible((cur) => {
        const n = new Set(cur);
        for (const e of entries) { const id = Number(e.target.dataset.page); if (e.isIntersecting) n.add(id); else n.delete(id); }
        return n;
      });
    }, { root: scrollRef.current, rootMargin: '600px' });
    for (const el of Object.values(pageEls.current)) if (el) io.observe(el);
    return () => io.disconnect();
  }, [pageKey, zoom]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = pageEls.current[activePage];
    if (el && scrollRef.current) {
      const a = el.getBoundingClientRect(); const b = scrollRef.current.getBoundingClientRect();
      if (a.bottom < b.top || a.top > b.bottom || a.right < b.left || a.left > b.right) el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [activePage]);
  const at = (p, e) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
  };
  const sorted = useMemo(() => [...pages].sort((a, b) => a.ri - b.ri || a.ci - b.ci), [pages]);
  const cols = layout.cols.length;
  return (
    <div className="sx-pl-view" ref={(el) => { scrollRef.current = el; if (viewRef) viewRef.current = el; }} tabIndex={0} onKeyDown={onKeyDown}
      role="grid" aria-label={t('{n, plural, one {Page Layout view, # page} other {Page Layout view, # pages}}', { n: pages.length })}>
      <div className="sx-pl-grid" style={{ gridTemplateColumns: `repeat(${cols}, max-content)` }}>
        {sorted.map((p) => {
          const cw = colLeft[p.c2 + 1] - colLeft[p.c1];
          const chh = rowTop[p.r2 + 1] - rowTop[p.r1];
          const show = visible.has(p.n);
          const rr = show ? rects(p) : [];
          return (
            <div key={p.n} className={`sx-pl-wrap ${ruler ? 'ruled' : ''}`} style={{ gridRow: p.ri + 1, gridColumn: p.ci + 1 }} data-page={p.n} ref={(el) => { pageEls.current[p.n] = el; }}>
              {ruler && <span className="sx-rl-corner" aria-hidden="true" />}
              {ruler && <Ruler length={pw} inches={ps.pageW} start={ps.m.l} end={ps.m.r} zoom={zoom} />}
              {ruler && <Ruler vertical length={ph} inches={ps.pageH} start={ps.m.t} end={ps.m.b} zoom={zoom} />}
              <div className="sx-pl-page" style={{ width: pw, height: ph }} aria-label={t('Page {n}', { n: p.n })}>
                <HeaderZone kind="header" value={header} height={ps.m.t * IN} readOnly={readOnly} onSave={onHeader} />
                {headings && (
                  <>
                    <div className="sx-pl-colhead" style={{ left: ps.m.l * IN, top: ps.m.t * IN - 15, width: (ps.pageW - ps.m.l - ps.m.r) * IN }} aria-hidden="true">
                      {Array.from({ length: p.c2 - p.c1 + 1 }, (_, i) => p.c1 + i).map((c) => { const w = (colLeft[c + 1] - colLeft[c]) * scale; return w > 0 ? <span key={c} style={{ left: (colLeft[c] - colLeft[p.c1]) * scale, width: w }}>{w > 12 ? colName(c) : ''}</span> : null; })}
                    </div>
                    <div className="sx-pl-rowhead" style={{ left: ps.m.l * IN - 26, top: ps.m.t * IN, height: (ps.pageH - ps.m.t - ps.m.b) * IN }} aria-hidden="true">
                      {Array.from({ length: Math.min(p.r2 - p.r1 + 1, 400) }, (_, i) => p.r1 + i).map((r) => { const h = (rowTop[r + 1] - rowTop[r]) * scale; return h > 0 ? <span key={r} style={{ top: (rowTop[r] - rowTop[p.r1]) * scale, height: h }}>{h > 8 ? r + 1 : ''}</span> : null; })}
                    </div>
                  </>
                )}
                <div className="sx-pl-content" style={{ left: ps.m.l * IN, top: ps.m.t * IN, width: (ps.pageW - ps.m.l - ps.m.r) * IN, height: (ps.pageH - ps.m.t - ps.m.b) * IN }}>
                  <div className={`sx-pl-inner ${grid ? '' : 'nogrid'}`} style={{ zoom: scale, width: cw, height: chh }}
                    onMouseDown={(e) => { if (e.button === 0) { const q = at(p, e); onCellDown(p, q.x, q.y, e); } }}
                    onDoubleClick={(e) => { const q = at(p, e); onCellDouble(p, q.x, q.y); }}>
                    {show && renderCells(p)}
                    {show && <div className="sx-pl-objs">{renderObjects(p)}</div>}
                    {rr.map((x) => <div key={x.key} className={x.cls} style={x.style} />)}
                  </div>
                </div>
                <HeaderZone kind="footer" value={footer} height={ps.m.b * IN} readOnly={readOnly} onSave={onFooter} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

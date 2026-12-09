// Data tab dialogs: import preview, Sort, Advanced Filter, Text to Columns, Remove Duplicates, Data Validation (and
// its alert), Consolidate, Goal Seek, Forecast Sheet and Subtotal.
import { useMemo, useState, useRef } from 'react';
import { useDialogFocus } from '../utils/useDialogFocus';
import { parseDelimited, VALIDATION_TYPES, VALIDATION_OPS, CONSOLIDATE_FNS } from './dataTools';
import { t } from '../i18n/core.js';

function Shell({ title, width, children, onCancel, onOk, okLabel = 'OK', extra, closeLabel }) {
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
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>{closeLabel || (onOk ? 'Cancel' : 'Close')}</button>
          {onOk && <button type="submit" className="btn btn-primary btn-sm">{okLabel}</button>}
        </div>
      </form>
    </div>
  );
}
const Err = ({ msg }) => (msg ? <p className="sx-dialog-err" role="alert">{msg}</p> : null);
const Preview = ({ rows, max = 8 }) => (
  <div className="sx-preview" role="table" aria-label="Preview">
    {rows.slice(0, max).map((r, i) => (
      <div key={i} className={`sx-preview-row ${i === 0 ? 'head' : ''}`} role="row">
        {r.slice(0, 8).map((c, j) => <span key={j} role="cell" className="truncate" title={c}>{c}</span>)}
      </div>
    ))}
    {rows.length > max && <div className="sx-fc-hint">…and {rows.length - max} more rows</div>}
  </div>
);

const DELIMS = [['auto', 'Detect automatically'], [',', 'Comma'], ['\t', 'Tab'], [';', 'Semicolon'], ['|', 'Pipe'], [' ', 'Space']];

/** Get Data preview: choose the delimiter (text) and where to load. */
export function ImportDialog({ source, text, rows: given, here, onLoad, onCancel }) {
  const [delim, setDelim] = useState('auto');
  const [dest, setDest] = useState('new');
  const parsed = useMemo(() => (given ? { rows: given } : parseDelimited(text, delim)), [given, text, delim]);
  const rows = parsed.rows;
  return (
    <Shell title={source} width={640} onCancel={onCancel} okLabel="Load" onOk={() => rows.length && onLoad({ rows, dest, delimiter: parsed.delimiter })}>
      {!given && (
        <label className="sx-field">Delimiter
          <select className="select" value={delim} onChange={(e) => setDelim(e.target.value)}>{DELIMS.map(([v, l]) => <option key={l} value={v}>{l}</option>)}</select>
        </label>
      )}
      {rows.length ? <Preview rows={rows} /> : <p className="sx-fc-hint">No data found.</p>}
      <p className="sx-fc-hint">{rows.length} rows × {Math.max(0, ...rows.map((r) => r.length))} columns</p>
      <div className="sx-radio-list" role="radiogroup" aria-label="Load to">
        <label className="sx-check"><input type="radio" checked={dest === 'new'} onChange={() => setDest('new')} /> Load to a new sheet (as a table)</label>
        <label className="sx-check"><input type="radio" checked={dest === 'here'} onChange={() => setDest('here')} /> Load here, starting at {here}</label>
      </div>
    </Shell>
  );
}

/** Sort: several levels, each a column and an order, with "My data has headers". */
export function SortDialog({ columns, header: header0, onOk, onCancel }) {
  const [header, setHeader] = useState(header0);
  const [levels, setLevels] = useState([{ c: columns[0]?.c ?? 0, desc: false }]);
  const label = (col) => (header ? col.head || col.letter : `Column ${col.letter}`);
  const set = (i, patch) => setLevels(levels.map((l, k) => (k === i ? { ...l, ...patch } : l)));
  return (
    <Shell title="Sort" width={520} onCancel={onCancel} onOk={() => onOk({ levels, header })}
      extra={(
        <>
          <button type="button" className="btn btn-secondary btn-sm" disabled={levels.length >= 6} onClick={() => setLevels([...levels, { c: columns[Math.min(levels.length, columns.length - 1)]?.c ?? 0, desc: false }])}>Add Level</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={levels.length <= 1} onClick={() => setLevels(levels.slice(0, -1))}>Delete Level</button>
        </>
      )}>
      <label className="sx-check"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> My data has headers</label>
      <div className="sx-sort-levels">
        {levels.map((l, i) => (
          <div key={i} className="sx-sort-level">
            <span className="sx-fc-hint">{i === 0 ? 'Sort by' : 'Then by'}</span>
            <select className="select" value={l.c} onChange={(e) => set(i, { c: Number(e.target.value) })} aria-label={`${i === 0 ? 'Sort by' : 'Then by'} column`}>
              {columns.map((col) => <option key={col.c} value={col.c}>{label(col)}</option>)}
            </select>
            <select className="select" value={l.desc ? 'd' : 'a'} onChange={(e) => set(i, { desc: e.target.value === 'd' })} aria-label="Order">
              <option value="a">Smallest to Largest / A to Z</option><option value="d">Largest to Smallest / Z to A</option>
            </select>
          </div>
        ))}
      </div>
    </Shell>
  );
}

/** Advanced Filter: list range, criteria range, in place or copy, unique records only. */
export function AdvancedFilterDialog({ list, onOk, onCancel }) {
  const [v, setV] = useState({ list, crit: '', copy: false, to: '', unique: false });
  const [err, setErr] = useState('');
  return (
    <Shell title="Advanced Filter" width={420} onCancel={onCancel} onOk={() => {
      if (!v.crit.trim() && !v.unique) { setErr('Enter a criteria range (headers plus conditions), or tick Unique records only.'); return; }
      if (v.copy && !v.to.trim()) { setErr('Enter where to copy the results.'); return; }
      onOk(v);
    }}>
      <div className="sx-radio-list" role="radiogroup" aria-label="Action">
        <label className="sx-check"><input type="radio" checked={!v.copy} onChange={() => setV({ ...v, copy: false })} /> Filter the list, in-place</label>
        <label className="sx-check"><input type="radio" checked={v.copy} onChange={() => setV({ ...v, copy: true })} /> Copy to another location</label>
      </div>
      <label className="sx-field">List range<input className="input mono" value={v.list} onChange={(e) => setV({ ...v, list: e.target.value })} /></label>
      <label className="sx-field">Criteria range<input className="input mono" value={v.crit} placeholder="e.g. $H$1:$I$2" onChange={(e) => { setV({ ...v, crit: e.target.value }); setErr(''); }} /></label>
      {v.copy && <label className="sx-field">Copy to<input className="input mono" value={v.to} placeholder="e.g. $K$1" onChange={(e) => setV({ ...v, to: e.target.value })} /></label>}
      <label className="sx-check"><input type="checkbox" checked={v.unique} onChange={(e) => setV({ ...v, unique: e.target.checked })} /> Unique records only</label>
      <p className="sx-fc-hint">Criteria: the first row repeats column headers; conditions in one row must all match, separate rows are alternatives (e.g. East / &gt;100).</p>
      <Err msg={err} />
    </Shell>
  );
}

/** Text to Columns: split one column by delimiters, with a live preview. */
export function TextToColumnsDialog({ sample, dest: dest0, onOk, onCancel }) {
  const [d, setD] = useState({ tab: true, semicolon: false, comma: true, space: false, other: '', merge: false });
  const [dest, setDest] = useState(dest0);
  const split = (s) => {
    const set = [d.tab && '\t', d.semicolon && ';', d.comma && ',', d.space && ' ', d.other && d.other[0]].filter(Boolean);
    if (!set.length) return [s];
    const re = new RegExp(`[${set.map((c) => c.replace(/[\\\]^-]/g, '\\$&')).join('')}]${d.merge ? '+' : ''}`);
    return s.split(re);
  };
  const preview = sample.slice(0, 8).map(split);
  const box = (k, l) => <label className="sx-check"><input type="checkbox" checked={!!d[k]} onChange={(e) => setD({ ...d, [k]: e.target.checked })} /> {l}</label>;
  return (
    <Shell title="Convert Text to Columns" width={560} onCancel={onCancel} okLabel="Finish" onOk={() => onOk({ split, dest })}>
      <div className="sx-fc-label">Delimiters</div>
      <div className="sx-fc-checks">
        {box('tab', 'Tab')}{box('semicolon', 'Semicolon')}{box('comma', 'Comma')}{box('space', 'Space')}
        <label className="sx-check">Other <input className="input sx-other" maxLength={1} value={d.other} onChange={(e) => setD({ ...d, other: e.target.value })} aria-label="Other delimiter" /></label>
      </div>
      {box('merge', 'Treat consecutive delimiters as one')}
      <Preview rows={preview} />
      <label className="sx-field">Destination<input className="input mono" value={dest} onChange={(e) => setDest(e.target.value)} /></label>
    </Shell>
  );
}

/** Remove Duplicates: choose which columns must match. */
export function RemoveDuplicatesDialog({ columns, header: header0, onOk, onCancel }) {
  const [header, setHeader] = useState(header0);
  const [on, setOn] = useState(() => new Set(columns.map((c) => c.c)));
  const toggle = (c) => { const n = new Set(on); if (n.has(c)) n.delete(c); else n.add(c); setOn(n); };
  return (
    <Shell title="Remove Duplicates" width={400} onCancel={onCancel} onOk={() => on.size && onOk({ cols: [...on], header })}
      extra={(
        <>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOn(new Set(columns.map((c) => c.c)))}>Select All</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setOn(new Set())}>Unselect All</button>
        </>
      )}>
      <p className="sx-fc-hint">To delete duplicate values, select one or more columns that contain duplicates.</p>
      <label className="sx-check"><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> My data has headers</label>
      <div className="sx-dup-cols">
        {columns.map((col) => <label key={col.c} className="sx-check"><input type="checkbox" checked={on.has(col.c)} onChange={() => toggle(col.c)} /> {header ? col.head || `Column ${col.letter}` : `Column ${col.letter}`}</label>)}
      </div>
    </Shell>
  );
}

/** Data Validation: Settings, Input Message, Error Alert. */
export function ValidationDialog({ rule: r0, onOk, onClear, onCancel }) {
  const [tab, setTab] = useState('settings');
  const [r, setR] = useState({ type: 'any', op: 'between', allowBlank: true, errorStyle: 'stop', showInput: true, showError: true, ...r0 });
  const [err, setErr] = useState('');
  const set = (patch) => { setR({ ...r, ...patch }); setErr(''); };
  const needsB = r.op === 'between' || r.op === 'notBetween';
  const ok = () => {
    if (r.type === 'list' && !String(r.list || '').trim()) { setErr('Enter the list items (comma-separated) or a range like =$A$1:$A$5.'); setTab('settings'); return; }
    if (r.type === 'custom' && !String(r.a || '').replace(/^=/, '').trim()) { setErr(t('Enter a formula that gives TRUE for allowed entries, like =AND(B2>0,B2<1000).')); setTab('settings'); return; }
    if (!['any', 'list', 'custom'].includes(r.type) && (r.a == null || r.a === '' || (needsB && (r.b == null || r.b === '')))) { setErr('Enter the limits for this rule.'); setTab('settings'); return; }
    onOk(r.type === 'custom' ? { ...r, a: `=${String(r.a).trim().replace(/^=/, '')}` } : r);
  };
  return (
    <Shell title="Data Validation" width={480} onCancel={onCancel} onOk={ok} extra={<button type="button" className="btn btn-ghost btn-sm" onClick={onClear}>Clear All</button>}>
      <div className="sx-fc-tabs" role="tablist">
        {[['settings', 'Settings'], ['input', 'Input Message'], ['error', 'Error Alert']].map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'settings' && (
        <div className="sx-fc-grid2">
          <label className="sx-field">Allow
            <select className="select" value={r.type} onChange={(e) => set({ type: e.target.value })}>{Object.entries(VALIDATION_TYPES).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
          </label>
          {!['any', 'list', 'custom'].includes(r.type) && (
            <label className="sx-field">Data
              <select className="select" value={r.op} onChange={(e) => set({ op: e.target.value })}>{Object.entries(VALIDATION_OPS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </label>
          )}
          {r.type === 'list' && <label className="sx-field sx-fc-full">Source<input className="input" value={r.list || ''} placeholder="Yes, No, Maybe   or   =$A$1:$A$5" onChange={(e) => set({ list: e.target.value })} /></label>}
          {r.type === 'custom' && <label className="sx-field sx-fc-full">{t('Formula')}<input className="input mono" value={r.a ?? ''} placeholder="=AND(B2>0,B2<1000)" onChange={(e) => set({ a: e.target.value })} /></label>}
          {!['any', 'list', 'custom'].includes(r.type) && (
            <>
              <label className="sx-field">{needsB ? 'Minimum' : 'Value'}<input className="input" value={r.a ?? ''} placeholder={r.type === 'date' ? '1/1/2026' : r.type === 'time' ? '8:00 AM' : ''} onChange={(e) => set({ a: e.target.value })} /></label>
              {needsB && <label className="sx-field">Maximum<input className="input" value={r.b ?? ''} placeholder={r.type === 'date' ? '12/31/2026' : r.type === 'time' ? '5:00 PM' : ''} onChange={(e) => set({ b: e.target.value })} /></label>}
            </>
          )}
          {r.type !== 'any' && <label className="sx-check sx-fc-full"><input type="checkbox" checked={r.allowBlank !== false} onChange={(e) => set({ allowBlank: e.target.checked })} /> Ignore blank</label>}
          {r.type === 'list' && <label className="sx-check sx-fc-full"><input type="checkbox" checked={r.dropdown !== false} onChange={(e) => set({ dropdown: e.target.checked })} /> In-cell dropdown</label>}
        </div>
      )}
      {tab === 'input' && (
        <div className="sx-fc-col">
          <label className="sx-check"><input type="checkbox" checked={r.showInput !== false} onChange={(e) => set({ showInput: e.target.checked })} /> Show input message when cell is selected</label>
          <label className="sx-field">Title<input className="input" value={r.inputTitle || ''} onChange={(e) => set({ inputTitle: e.target.value })} /></label>
          <label className="sx-field">Input message<textarea className="input" rows={3} value={r.inputMsg || ''} onChange={(e) => set({ inputMsg: e.target.value })} /></label>
        </div>
      )}
      {tab === 'error' && (
        <div className="sx-fc-col">
          <label className="sx-check"><input type="checkbox" checked={r.showError !== false} onChange={(e) => set({ showError: e.target.checked })} /> Show error alert after invalid data is entered</label>
          <label className="sx-field">Style
            <select className="select" value={r.errorStyle} onChange={(e) => set({ errorStyle: e.target.value })}><option value="stop">Stop</option><option value="warning">Warning</option><option value="info">Information</option></select>
          </label>
          <label className="sx-field">Title<input className="input" value={r.errorTitle || ''} onChange={(e) => set({ errorTitle: e.target.value })} /></label>
          <label className="sx-field">Error message<textarea className="input" rows={3} value={r.errorMsg || ''} onChange={(e) => set({ errorMsg: e.target.value })} /></label>
        </div>
      )}
      <Err msg={err} />
    </Shell>
  );
}

const DV_ROW = 24;
const DV_VIEW = 220;
/**
 * A List rule's dropdown. Only the rows in view are drawn, so a list of thousands of items (a whole column, a long
 * named range) opens at once and scrolls smoothly.
 */
export function ValidationList({ items, current, style, onPick }) {
  const boxRef = useRef(null);
  const [top, setTop] = useState(() => Math.max(0, items.indexOf(current) * DV_ROW - DV_VIEW / 2));
  const setBox = (el) => { if (el && !boxRef.current && top) el.scrollTop = top; boxRef.current = el; };
  const from = Math.max(0, Math.floor(top / DV_ROW) - 5);
  const to = Math.min(items.length, Math.ceil((top + DV_VIEW) / DV_ROW) + 5);
  const wide = useMemo(() => { let m = 0; for (let i = 0; i < Math.min(items.length, 5000); i++) m = Math.max(m, String(items[i]).length); return Math.min(420, m * 8 + 28); }, [items]);
  return (
    <div ref={setBox} className="sx-dv-list" role="listbox" aria-label={t('Choose a value')} style={{ ...style, display: 'block', width: Math.max(style?.minWidth || 0, wide) }}
      onMouseDown={(e) => e.stopPropagation()} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
      {items.length > 0 && (
        <div style={{ position: 'relative', height: items.length * DV_ROW }}>
          {items.slice(from, to).map((it, k) => (
            <button key={from + k} type="button" role="option" aria-selected={current === it} aria-setsize={items.length} aria-posinset={from + k + 1}
              style={{ position: 'absolute', left: 0, right: 0, top: (from + k) * DV_ROW, height: DV_ROW, boxSizing: 'border-box', overflow: 'hidden', textOverflow: 'ellipsis' }}
              onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(it)}>{it}</button>
          ))}
        </div>
      )}
      {!items.length && <div className="sx-fc-hint">The list is empty</div>}
    </div>
  );
}

/** The alert shown when an entry breaks a validation rule (Stop / Warning / Information). */
export function ValidationAlert({ rule, message, onRetry, onCancel, onAccept }) {
  const style = rule.errorStyle || 'stop';
  const title = rule.errorTitle || (style === 'stop' ? 'This value doesn’t match the data validation restrictions' : style === 'warning' ? 'Invalid entry' : 'Information');
  const dlgRef = useRef(null);
  useDialogFocus(dlgRef, onCancel);
  return (
    <div className="sx-dialog-back">
      <div ref={dlgRef} className="sx-dialog" role="alertdialog" aria-label={title} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
        <div className={`sx-dialog-title sx-alert-${style}`}>{title}</div>
        <p className="sx-alert-msg">{rule.errorMsg || message}</p>
        <div className="sx-dialog-actions">
          {style === 'stop' && (<><button type="button" className="btn btn-primary btn-sm" autoFocus onClick={onRetry}>Retry</button><button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button></>)}
          {style === 'warning' && (<><span className="sx-fc-hint grow">Continue?</span><button type="button" className="btn btn-primary btn-sm" autoFocus onClick={onAccept}>Yes</button><button type="button" className="btn btn-secondary btn-sm" onClick={onRetry}>No</button><button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button></>)}
          {style === 'info' && (<><button type="button" className="btn btn-primary btn-sm" autoFocus onClick={onAccept}>OK</button><button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button></>)}
        </div>
      </div>
    </div>
  );
}

/** Consolidate: function, references, labels. */
export function ConsolidateDialog({ initialRef, onOk, onCancel }) {
  const [fn, setFn] = useState('sum');
  const [ref, setRef] = useState(initialRef);
  const [refs, setRefs] = useState([]);
  const [top, setTop] = useState(true);
  const [left, setLeft] = useState(true);
  const [err, setErr] = useState('');
  return (
    <Shell title="Consolidate" width={460} onCancel={onCancel} onOk={() => { const all = refs.length ? refs : ref.trim() ? [ref.trim()] : []; if (!all.length) { setErr('Add at least one reference.'); return; } onOk({ fn, refs: all, top, left }); }}>
      <label className="sx-field">Function<select className="select" value={fn} onChange={(e) => setFn(e.target.value)}>{Object.entries(CONSOLIDATE_FNS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <label className="sx-field">Reference
        <span className="sx-row-input">
          <input className="input mono" value={ref} placeholder="Sheet1!$A$1:$C$10" onChange={(e) => { setRef(e.target.value); setErr(''); }} />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => { if (ref.trim() && !refs.includes(ref.trim())) setRefs([...refs, ref.trim()]); }}>Add</button>
        </span>
      </label>
      <div className="sx-fc-label">All references</div>
      <div className="sx-ref-list">
        {refs.length ? refs.map((x) => <div key={x} className="sx-ref-item"><code>{x}</code><button type="button" className="link-btn" onClick={() => setRefs(refs.filter((y) => y !== x))}>Delete</button></div>) : <span className="sx-fc-hint">Add the ranges to combine (they can be on different sheets).</span>}
      </div>
      <div className="sx-fc-label">Use labels in</div>
      <div className="sx-fc-checks">
        <label className="sx-check"><input type="checkbox" checked={top} onChange={(e) => setTop(e.target.checked)} /> Top row</label>
        <label className="sx-check"><input type="checkbox" checked={left} onChange={(e) => setLeft(e.target.checked)} /> Left column</label>
      </div>
      <p className="sx-fc-hint">Results go at the active cell.</p>
      <Err msg={err} />
    </Shell>
  );
}

/** Goal Seek: set a formula cell to a value by changing an input cell. */
export function GoalSeekDialog({ setCell, onOk, onCancel }) {
  const [v, setV] = useState({ set: setCell, to: '', change: '' });
  const [err, setErr] = useState('');
  return (
    <Shell title="Goal Seek" width={360} onCancel={onCancel} onOk={() => {
      if (!v.set.trim() || !v.change.trim() || v.to.trim() === '' || Number.isNaN(Number(v.to))) { setErr('Fill in all three boxes; "To value" must be a number.'); return; }
      onOk(v);
    }}>
      <label className="sx-field">Set cell<input className="input mono" value={v.set} onChange={(e) => setV({ ...v, set: e.target.value })} /></label>
      <label className="sx-field">To value<input className="input" value={v.to} autoFocus onChange={(e) => { setV({ ...v, to: e.target.value }); setErr(''); }} /></label>
      <label className="sx-field">By changing cell<input className="input mono" value={v.change} onChange={(e) => setV({ ...v, change: e.target.value })} /></label>
      <Err msg={err} />
    </Shell>
  );
}

/** Forecast Sheet: how far ahead, confidence, chart type. */
export function ForecastDialog({ count, onOk, onCancel }) {
  const [ahead, setAhead] = useState(Math.max(3, Math.round(count / 3)));
  const [conf, setConf] = useState('0.95');
  const [kind, setKind] = useState('line');
  return (
    <Shell title="Create Forecast Worksheet" width={380} onCancel={onCancel} okLabel="Create" onOk={() => onOk({ ahead: Math.max(1, Math.min(500, Number(ahead) || 1)), conf: Number(conf), kind })}>
      <p className="sx-fc-hint">Uses the selected timeline and values ({count} points) to project a trend on a new sheet.</p>
      <label className="sx-field">Forecast periods ahead<input className="input" type="number" min="1" max="500" value={ahead} onChange={(e) => setAhead(e.target.value)} /></label>
      <label className="sx-field">Confidence interval<select className="select" value={conf} onChange={(e) => setConf(e.target.value)}><option value="0.8">80%</option><option value="0.9">90%</option><option value="0.95">95%</option><option value="0.99">99%</option></select></label>
      <label className="sx-field">Chart<select className="select" value={kind} onChange={(e) => setKind(e.target.value)}><option value="line">Line</option><option value="column">Column</option></select></label>
    </Shell>
  );
}

const SUB_FNS = [['9', 'Sum'], ['2', 'Count'], ['1', 'Average'], ['4', 'Max'], ['5', 'Min'], ['6', 'Product']];
/** Subtotal: at each change in a column, add a function of chosen columns. */
export function SubtotalDialog({ columns, onOk, onRemove, onCancel }) {
  const [by, setBy] = useState(columns[0]?.c ?? 0);
  const [fn, setFn] = useState('9');
  const [cols, setCols] = useState(() => new Set(columns.filter((c) => c.numeric).map((c) => c.c).slice(-1)));
  const [replace, setReplace] = useState(true);
  const toggle = (c) => { const n = new Set(cols); if (n.has(c)) n.delete(c); else n.add(c); setCols(n); };
  return (
    <Shell title="Subtotal" width={420} onCancel={onCancel} onOk={() => cols.size && onOk({ by, fn: Number(fn), cols: [...cols], replace })}
      extra={<button type="button" className="btn btn-ghost btn-sm" onClick={onRemove}>Remove All</button>}>
      <label className="sx-field">At each change in<select className="select" value={by} onChange={(e) => setBy(Number(e.target.value))}>{columns.map((c) => <option key={c.c} value={c.c}>{c.head}</option>)}</select></label>
      <label className="sx-field">Use function<select className="select" value={fn} onChange={(e) => setFn(e.target.value)}>{SUB_FNS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
      <div className="sx-fc-label">Add subtotal to</div>
      <div className="sx-dup-cols">{columns.map((c) => <label key={c.c} className="sx-check"><input type="checkbox" checked={cols.has(c.c)} onChange={() => toggle(c.c)} /> {c.head}</label>)}</div>
      <label className="sx-check"><input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} /> Replace current subtotals</label>
      <p className="sx-fc-hint">Sort the data by the “At each change in” column first, so each group is together.</p>
    </Shell>
  );
}

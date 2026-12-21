// Formulas tab dialogs: Insert Function, Name Manager / Define Name, Create from Selection, Error Checking and
// Evaluate Formula.
import { useMemo, useState, useRef } from 'react';
import { useDialogFocus } from '../utils/useDialogFocus';
import { FUNCTION_GROUPS, FUNCTION_NAMES, parsed, isErr, formatGeneral, scopedNameKey } from './formula';
import { t } from '../i18n/core.js';
import { FUNCTION_INFO, ERROR_HELP } from './fninfo';

function Shell({ title, width, children, onCancel, onOk, okLabel = t('OK'), extra, closeLabel }) {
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
          {onOk && <button type="submit" className="btn btn-primary btn-sm">{okLabel}</button>}
        </div>
      </form>
    </div>
  );
}

/** Insert Function: search or browse by category, see syntax and description, then insert. */
export function InsertFunctionDialog({ recent, onPick, onCancel }) {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(recent.length ? 'Most Recently Used' : 'All');
  const list = useMemo(() => {
    const s = q.trim().toUpperCase();
    if (s) {
      // The description matches in English and in the user's language.
      const about = (n) => { const d = FUNCTION_INFO[n]?.[1] || ''; return `${d} ${d ? t(d) : ''}`.toUpperCase(); };
      return FUNCTION_NAMES.filter((n) => n.includes(s) || about(n).includes(s))
        .sort((a, b) => (b.startsWith(s) - a.startsWith(s)) || a.localeCompare(b));
    }
    if (cat === 'Most Recently Used') return recent;
    if (cat === 'All') return FUNCTION_NAMES;
    return FUNCTION_GROUPS[cat] || [];
  }, [q, cat, recent]);
  const [sel, setSel] = useState(null);
  const pick = list.includes(sel) ? sel : list[0];
  const info = FUNCTION_INFO[pick];
  return (
    <Shell title={t('Insert Function')} width={520} onCancel={onCancel} onOk={() => pick && onPick(pick)}>
      <label className="sx-field">{t('Search for a function')}
        <input className="input" value={q} autoFocus placeholder={t('Type a brief description of what you want to do')} onChange={(e) => setQ(e.target.value)} />
      </label>
      <label className="sx-field">{t('Or select a category')}
        <select className="select" value={q ? 'search' : cat} disabled={!!q} onChange={(e) => setCat(e.target.value)}>
          {q && <option value="search">{t('Recommended')}</option>}
          <option value="Most Recently Used">{t('Most Recently Used')}</option><option value="All">{t('All')}</option>
          {Object.keys(FUNCTION_GROUPS).map((g) => <option key={g} value={g}>{t(g)}</option>)}
        </select>
      </label>
      <div className="sx-fn-pick" role="listbox" aria-label={t('Select a function')}>
        {list.length ? list.map((n) => (
          <button key={n} type="button" role="option" aria-selected={n === pick} className={n === pick ? 'on' : ''} onClick={() => setSel(n)} onDoubleClick={() => onPick(n)}>{n}</button>
        )) : <div className="sx-fc-hint">{cat === 'Most Recently Used' && !q ? t('Functions you insert will show up here.') : t('No functions match.')}</div>}
      </div>
      {pick && (
        <div className="sx-fn-about">
          <code>{info?.[0] ? t(info[0]) : `${pick}(…)`}</code>
          <p>{info?.[1] ? t(info[1]) : ''}</p>
        </div>
      )}
    </Shell>
  );
}

/** “Comment” the noun (the catalog’s plain “Comment” is the verb). */
const commentNoun = () => (t('Comment (noun)') === 'Comment (noun)' ? 'Comment' : t('Comment (noun)'));

const CELLISH = /^[A-Za-z]{1,3}\d{1,7}$/;
/** Excel's naming rules: starts with a letter, _ or \, then letters, digits, . or _; not a cell reference. */
export function nameProblem(name, existing, editingKey, scope = null) {
  const n = name.trim();
  if (!n) return t('Enter a name.');
  if (n.length > 255) return t('Names can be at most 255 characters.');
  if (!/^[A-Za-z_\\][A-Za-z0-9_.]*$/.test(n)) return t('Names start with a letter or underscore and can’t contain spaces or symbols other than . and _.');
  if (CELLISH.test(n) || /^[RrCc]$/.test(n) || /^(TRUE|FALSE)$/i.test(n)) return t('A name can’t look like a cell reference (such as A1) or be TRUE, FALSE, R or C.');
  const key = scopedNameKey(n, scope || null);
  if (existing[key] && key !== editingKey) return scope ? t('That name is already used on this sheet. Pick a different one.') : t('That name already exists. Pick a different one.');
  return null;
}

/** New Name / Edit Name. */
export function DefineNameDialog({ initial, existing, editingKey, sheets = [], onOk, onCancel }) {
  const [name, setName] = useState(initial.name || '');
  const [scope, setScope] = useState(initial.sheet || ''); // '' = the whole workbook, else a sheet's name
  const [ref, setRef] = useState(initial.ref ? `=${String(initial.ref).replace(/^=/, '')}` : '');
  const [comment, setComment] = useState(initial.comment || '');
  const [err, setErr] = useState('');
  const ok = () => {
    const p = nameProblem(name, existing, editingKey, scope);
    if (p) { setErr(p); return; }
    const body = ref.trim().replace(/^=/, '');
    if (!body || !parsed(body)) { setErr(t('“Refers to” must be a reference or formula, like =Sheet1!$A$1:$A$10')); return; }
    onOk({ name: name.trim(), ref: body, comment: comment.trim() || undefined, ...(scope ? { sheet: scope } : {}) });
  };
  return (
    <Shell title={editingKey ? t('Edit Name') : t('New Name')} width={420} onCancel={onCancel} onOk={ok}>
      <label className="sx-field">{t('Name')}<input className="input" value={name} autoFocus onChange={(e) => { setName(e.target.value); setErr(''); }} /></label>
      <label className="sx-field">{t('Scope')}<select className="select" value={scope} onChange={(e) => { setScope(e.target.value); setErr(''); }}>
        <option value="">{t('Workbook')}</option>
        {sheets.map((n) => <option key={n} value={n}>{n}</option>)}
      </select></label>
      <label className="sx-field">{commentNoun()}<input className="input" value={comment} onChange={(e) => setComment(e.target.value)} /></label>
      <label className="sx-field">{t('Refers to')}<input className="input mono" value={ref} onChange={(e) => { setRef(e.target.value); setErr(''); }} /></label>
      {err && <p className="sx-dialog-err" role="alert">{err}</p>}
    </Shell>
  );
}

const shownValue = (v) => {
  if (v == null) return '';
  if (isErr(v)) return v.code;
  if (typeof v === 'number') return formatGeneral(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'object' && v.rows) { const all = v.rows.flat(); return `{${all.slice(0, 6).map(shownValue).join('; ')}${all.length > 6 ? '; …' : ''}}`; }
  return `"${v}"`;
};

const NAME_COLS = { gridTemplateColumns: '1.1fr 1.1fr 1.5fr 0.8fr 1fr' };
/** Name Manager: every defined name with its value, reference and scope (the workbook or one sheet); New / Edit / Delete. */
export function NameManagerDialog({ names, valueOf, onNew, onEdit, onDelete, onClose }) {
  const keys = Object.keys(names).sort((a, b) => String(names[a].name).localeCompare(String(names[b].name)) || String(names[a].sheet ?? '').localeCompare(String(names[b].sheet ?? '')));
  const [sel, setSel] = useState(keys[0] || null);
  const cur = keys.includes(sel) ? sel : keys[0];
  return (
    <Shell title={t('Name Manager')} width={640} onCancel={onClose} closeLabel={t('Close')}
      extra={(
        <>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onNew}>{t('New…')}</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!cur} onClick={() => onEdit(cur)}>{t('Edit…')}</button>
          <button type="button" className="btn btn-ghost btn-sm danger-text" disabled={!cur} onClick={() => onDelete(cur)}>{t('Delete')}</button>
        </>
      )}>
      <div className="sx-names" role="table" aria-label={t('Defined names')}>
        <div className="sx-names-row head" role="row" style={NAME_COLS}><span role="columnheader">{t('Name')}</span><span role="columnheader">{t('Value')}</span><span role="columnheader">{t('Refers To')}</span><span role="columnheader">{t('Scope')}</span><span role="columnheader">{commentNoun()}</span></div>
        {keys.length === 0 && <div className="sx-names-empty">{t('No names yet. Select cells and choose New… (or Define Name on the ribbon) to name them.')}</div>}
        {keys.map((k) => (
          <button key={k} type="button" role="row" style={NAME_COLS} className={`sx-names-row ${k === cur ? 'on' : ''}`} onClick={() => setSel(k)} onDoubleClick={() => onEdit(k)} aria-selected={k === cur}>
            <span role="cell" className="truncate">{names[k].name}</span>
            <span role="cell" className="truncate">{shownValue(valueOf(k))}</span>
            <span role="cell" className="truncate mono">={names[k].ref}</span>
            <span role="cell" className="truncate">{names[k].sheet ?? t('Workbook')}</span>
            <span role="cell" className="truncate">{names[k].comment || ''}</span>
          </button>
        ))}
      </div>
    </Shell>
  );
}

/** Create Names from Selection: use the labels in the top row / left column (etc.) as names. */
export function CreateNamesDialog({ initial, onOk, onCancel }) {
  const [v, setV] = useState(initial);
  const box = (k, label) => <label className="sx-check"><input type="checkbox" checked={!!v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} /> {t(label)}</label>;
  return (
    <Shell title={t('Create Names from Selection')} width={340} onCancel={onCancel} onOk={() => onOk(v)}>
      <p className="sx-fc-hint">{t('Create names from values in the:')}</p>
      <div className="sx-radio-list">{box('top', 'Top row')}{box('left', 'Left column')}{box('bottom', 'Bottom row')}{box('right', 'Right column')}</div>
    </Shell>
  );
}

/** Error Checking: step through the sheet's errors with an explanation of each. */
export function ErrorCheckDialog({ items, index, onGo, onEvaluate, onTrace, onClose }) {
  const it = items[index];
  if (!it) {
    return (
      <Shell title={t('Error Checking')} width={420} onCancel={onClose}>
        <p className="sx-fc-hint">{t('The error check is complete for this sheet. No errors were found.')}</p>
      </Shell>
    );
  }
  return (
    <Shell title={t('Error Checking')} width={460} onCancel={onClose}
      extra={(
        <>
          <button type="button" className="btn btn-secondary btn-sm" disabled={index <= 0} onClick={() => onGo(index - 1)}>{t('Previous')}</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={index >= items.length - 1} onClick={() => onGo(index + 1)}>{t('Next')}</button>
        </>
      )}>
      <div className="sx-err-card">
        <div className="sx-err-head">{t('Error in cell')} <strong>{it.cell}</strong> <span className="sx-err-count">{t('{n} of {total}', { n: index + 1, total: items.length })}</span></div>
        <code className="sx-err-formula">{it.raw}</code>
        <div className="sx-err-code">{it.code}</div>
        <p>{ERROR_HELP[it.code] ? t(ERROR_HELP[it.code]) : t('This cell contains an error.')}</p>
        <div className="sx-err-actions">
          {String(it.raw).startsWith('=') && <button type="button" className="link-btn" onClick={() => onEvaluate(it)}>{t('Show Calculation Steps…')}</button>}
          {String(it.raw).startsWith('=') && <button type="button" className="link-btn" onClick={() => onTrace(it)}>{t('Trace Error')}</button>}
        </div>
      </div>
    </Shell>
  );
}

/** Evaluate Formula: walk through the calculation one step at a time. */
export function EvaluateDialog({ cell, steps, onClose }) {
  const [i, setI] = useState(0);
  const done = i >= steps.length - 1;
  return (
    <Shell title={t('Evaluate Formula')} width={560} onCancel={onClose}
      extra={(
        <>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => setI(done ? 0 : i + 1)}>{done ? t('Restart') : t('Evaluate')}</button>
          <span className="sx-fc-hint">{t('Step {n} of {total}', { n: i + 1, total: steps.length })}</span>
        </>
      )}>
      <div className="sx-fc-hint">{t('Reference:')} <strong>{cell}</strong></div>
      <div className="sx-eval" aria-live="polite">
        {steps.slice(0, i + 1).map((s, k) => <code key={k} className={k === i ? 'on' : ''}>{s}</code>)}
      </div>
      {done && <p className="sx-fc-hint">{t('That’s the final value shown in the cell.')}</p>}
    </Shell>
  );
}

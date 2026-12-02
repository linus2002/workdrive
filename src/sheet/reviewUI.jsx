// Review tab dialogs and panes: Spelling, Workbook Statistics, Protect Sheet / Workbook, passwords, Allow Edit Ranges,
// the protected-cell alert, comment threads, and the Accessibility, Performance, Changes and Thesaurus panes.
import { useEffect, useRef, useState } from 'react';
import { X, CheckCircle2, AlertTriangle, AlertCircle, Lightbulb, MessageSquare, Trash2, RotateCcw, Check, ChevronRight, Search, Lock } from 'lucide-react';
import { PROTECT_OPTIONS, defaultAllow, describeChange } from './review';
import { cellName } from './formula';
import { useDialogFocus } from '../utils/useDialogFocus';

function Shell({ title, width, children, onCancel, onOk, okLabel = 'OK', okDisabled, extra, closeLabel, role = 'dialog' }) {
  const dlgRef = useRef(null);
  useDialogFocus(dlgRef, onCancel);
  return (
    <div className="sx-dialog-back" onMouseDown={(e) => { if (e.target === e.currentTarget) onCancel(); }}>
      <form ref={dlgRef} className="sx-dialog" style={width ? { width: `min(${width}px, 100%)` } : undefined} role={role} aria-label={title}
        onSubmit={(e) => { e.preventDefault(); if (!okDisabled) onOk?.(); }}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
        <div className="sx-dialog-title">{title}</div>
        {children}
        <div className="sx-dialog-actions">
          {extra}
          <span className="grow" />
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>{closeLabel || (onOk ? 'Cancel' : 'Close')}</button>
          {onOk && <button type="submit" className="btn btn-primary btn-sm" disabled={okDisabled}>{okLabel}</button>}
        </div>
      </form>
    </div>
  );
}
const Err = ({ msg }) => (msg ? <p className="sx-dialog-err" role="alert">{msg}</p> : null);
const when = (at) => {
  const d = new Date(at);
  const today = new Date();
  return d.toDateString() === today.toDateString() ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : d.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
};
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0].toUpperCase()).join('');

/* ---------------- Protection ---------------- */

/** Review → Protect Sheet: password (optional, typed twice) and what everyone may still do. */
export function ProtectSheetDialog({ sheetName, onOk, onCancel }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [allow, setAllow] = useState(defaultAllow);
  const [err, setErr] = useState('');
  const ok = () => {
    if (pw && pw !== pw2) { setErr('The passwords don’t match. Type the same password in both boxes.'); return; }
    onOk({ password: pw, allow });
  };
  return (
    <Shell title="Protect Sheet" width={400} onCancel={onCancel} onOk={ok}>
      <p className="sx-fc-hint">Protect “{sheetName}” and the contents of locked cells.</p>
      <label className="sx-field">Password to unprotect sheet (optional)
        <input className="input" type="password" value={pw} autoFocus autoComplete="new-password" onChange={(e) => { setPw(e.target.value); setErr(''); }} />
      </label>
      {pw && (
        <label className="sx-field">Reenter password to proceed
          <input className="input" type="password" value={pw2} autoComplete="new-password" onChange={(e) => { setPw2(e.target.value); setErr(''); }} />
        </label>
      )}
      <div className="sx-fc-label">Allow all users of this worksheet to:</div>
      <div className="sx-protect-list" role="group" aria-label="Allowed actions">
        {PROTECT_OPTIONS.map(([k, label]) => (
          <label key={k} className="sx-check"><input type="checkbox" checked={!!allow[k]} onChange={(e) => setAllow((a) => ({ ...a, [k]: e.target.checked }))} /> {label}</label>
        ))}
      </div>
      {pw && <p className="sx-fc-hint">If you lose or forget the password, it can’t be recovered.</p>}
      <Err msg={err} />
    </Shell>
  );
}

/** Review → Protect Workbook: protect the structure (adding, deleting, renaming, moving sheets). */
export function ProtectWorkbookDialog({ onOk, onCancel }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [structure, setStructure] = useState(true);
  const [err, setErr] = useState('');
  return (
    <Shell title="Protect Structure and Windows" width={380} onCancel={onCancel}
      onOk={() => { if (pw && pw !== pw2) { setErr('The passwords don’t match.'); return; } onOk({ password: pw, structure }); }} okDisabled={!structure}>
      <div className="sx-fc-label">Protect workbook for</div>
      <label className="sx-check"><input type="checkbox" checked={structure} onChange={(e) => setStructure(e.target.checked)} /> Structure</label>
      <p className="sx-fc-hint">Stops people adding, deleting, renaming, moving or copying sheets.</p>
      <label className="sx-field">Password (optional)
        <input className="input" type="password" value={pw} autoFocus autoComplete="new-password" onChange={(e) => { setPw(e.target.value); setErr(''); }} />
      </label>
      {pw && (
        <label className="sx-field">Reenter password to proceed
          <input className="input" type="password" value={pw2} autoComplete="new-password" onChange={(e) => { setPw2(e.target.value); setErr(''); }} />
        </label>
      )}
      <Err msg={err} />
    </Shell>
  );
}

/** Asks for a password (Unprotect Sheet / Workbook, Unlock Range). onOk(password) returns a promise of true when right. */
export function PasswordDialog({ title, label = 'Password', note, onOk, onCancel }) {
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const ok = async () => {
    setBusy(true);
    const good = await onOk(pw);
    setBusy(false);
    if (!good) setErr('The password you supplied is not correct. Verify that the CAPS LOCK key is off and be sure to use the correct capitalization.');
  };
  return (
    <Shell title={title} width={380} onCancel={onCancel} onOk={ok} okDisabled={busy}>
      {note && <p className="sx-fc-hint">{note}</p>}
      <label className="sx-field">{label}
        <input className="input" type="password" value={pw} autoFocus autoComplete="current-password" onChange={(e) => { setPw(e.target.value); setErr(''); }} />
      </label>
      <Err msg={err} />
    </Shell>
  );
}

/** Shown when a change would edit a protected sheet or the protected workbook structure. */
export function ProtectedAlert({ kind, onClose }) {
  const btn = useRef(null);
  const dlgRef = useRef(null);
  useDialogFocus(dlgRef, onClose);
  useEffect(() => { btn.current?.focus(); }, []);
  const msg = kind === 'structure'
    ? 'The workbook structure is protected, so sheets can’t be added, deleted, renamed or moved. To make this change, unprotect the workbook (Review → Protect Workbook).'
    : 'The cell or chart you’re trying to change is on a protected sheet. To make a change, unprotect the sheet (Review → Unprotect Sheet). You might be requested to enter a password.';
  return (
    <div className="sx-dialog-back">
      <div ref={dlgRef} className="sx-dialog" role="alertdialog" aria-label="Protected" onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
        <div className="sx-dialog-title sx-alert-warning">{kind === 'structure' ? 'Workbook is protected' : 'Sheet is protected'}</div>
        <p className="sx-alert-msg">{msg}</p>
        <div className="sx-dialog-actions"><span className="grow" /><button ref={btn} type="button" className="btn btn-primary btn-sm" onClick={onClose}>OK</button></div>
      </div>
    </div>
  );
}

/** A yes / no question (Convert to Comments, Delete all comments). */
export function ConfirmDialog({ title, message, okLabel = 'OK', onOk, onCancel }) {
  return (
    <Shell title={title} width={400} onCancel={onCancel} onOk={onOk} okLabel={okLabel} role="alertdialog">
      <p className="sx-alert-msg">{message}</p>
    </Shell>
  );
}

/**
 * Review → Allow Edit Ranges: ranges people can edit while the sheet is protected (optionally with a password).
 * onSave(list, passwords) — passwords: { [id]: plain } for new or changed range passwords ('' removes it).
 */
export function EditRangesDialog({ ranges: r0, sheetProtected, initialRef, parseRange, onSave, onCancel }) {
  const [ranges, setRanges] = useState(r0);
  const [pwds, setPwds] = useState({});
  const [form, setForm] = useState(null); // { id?, title, ref, pw }
  const [sel, setSel] = useState(r0[0]?.id || null);
  const [err, setErr] = useState('');
  const saveForm = () => {
    const g = parseRange(form.ref);
    if (!g) { setErr('Enter a range like B2:D10.'); return; }
    const title = form.title.trim() || `Range${ranges.length + 1}`;
    const id = form.id || `er${Date.now().toString(36)}`;
    const rangeText = form.ref;
    setRanges((list) => (form.id ? list.map((x) => (x.id === id ? { ...x, title, range: g, rangeText } : x)) : [...list, { id, title, range: g, rangeText, hash: null }]));
    if (form.pw !== undefined && (form.pw !== '' || form.id)) setPwds((p) => ({ ...p, [id]: form.pw }));
    setSel(id); setForm(null); setErr('');
  };
  if (form) {
    return (
      <Shell title={form.id ? 'Modify Range' : 'New Range'} width={380} onCancel={() => { setForm(null); setErr(''); }} onOk={saveForm}>
        <label className="sx-field">Title<input className="input" value={form.title} autoFocus onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
        <label className="sx-field">Refers to cells<input className="input" value={form.ref} onChange={(e) => { setForm({ ...form, ref: e.target.value }); setErr(''); }} /></label>
        <label className="sx-field">Range password (optional)
          <input className="input" type="password" autoComplete="new-password" value={form.pw ?? ''} placeholder={form.id && form.hasPw ? 'Leave blank to remove the password' : ''} onChange={(e) => setForm({ ...form, pw: e.target.value })} />
        </label>
        <Err msg={err} />
      </Shell>
    );
  }
  const cur = ranges.find((x) => x.id === sel);
  return (
    <Shell title="Allow Users to Edit Ranges" width={470} onCancel={onCancel} onOk={() => onSave(ranges, pwds)} okLabel="OK"
      extra={<button type="button" className="btn btn-secondary btn-sm" disabled={sheetProtected} onClick={() => onSave(ranges, pwds, true)}>Protect Sheet…</button>}>
      <p className="sx-fc-hint">Ranges unlocked by a password when the sheet is protected. {sheetProtected ? 'Unprotect the sheet to change them.' : ''}</p>
      <div className="sx-er-list" role="listbox" aria-label="Ranges">
        <div className="sx-er-row head"><span>Title</span><span>Refers to cells</span><span>Password</span></div>
        {ranges.length === 0 && <div className="sx-fc-hint sx-er-empty">No ranges yet.</div>}
        {ranges.map((x) => (
          <button key={x.id} type="button" role="option" aria-selected={sel === x.id} className={`sx-er-row ${sel === x.id ? 'on' : ''}`} onClick={() => setSel(x.id)}>
            <span className="truncate">{x.title}</span><span>{x.rangeText || `${cellName(x.range.r1, x.range.c1)}:${cellName(x.range.r2, x.range.c2)}`}</span>
            <span>{(pwds[x.id] !== undefined ? pwds[x.id] : x.hash) ? <Lock size={13} aria-label="Has a password" /> : ''}</span>
          </button>
        ))}
      </div>
      <div className="sx-er-btns">
        <button type="button" className="btn btn-secondary btn-sm" disabled={sheetProtected} onClick={() => setForm({ title: `Range${ranges.length + 1}`, ref: initialRef, pw: '' })}>New…</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={sheetProtected || !cur} onClick={() => setForm({ id: cur.id, title: cur.title, ref: cur.rangeText || `${cellName(cur.range.r1, cur.range.c1)}:${cellName(cur.range.r2, cur.range.c2)}`, hasPw: !!cur.hash })}>Modify…</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={sheetProtected || !cur} onClick={() => { setRanges((l) => l.filter((x) => x.id !== sel)); setSel(null); }}>Delete</button>
      </div>
    </Shell>
  );
}

/* ---------------- Proofing ---------------- */

/** Review → Spelling (F7). */
export function SpellingDialog({ hit, context, suggestions, onIgnore, onIgnoreAll, onAdd, onChange, onChangeAll, onCancel }) {
  const [to, setTo] = useState(suggestions[0] || hit.word);
  const [pick, setPick] = useState(suggestions[0] || '');
  useEffect(() => { setTo(suggestions[0] || hit.word); setPick(suggestions[0] || ''); }, [hit, suggestions]);
  const before = context.slice(0, hit.start); const after = context.slice(hit.start + hit.word.length);
  const dlgRef = useRef(null);
  useDialogFocus(dlgRef, onCancel);
  return (
    <div className="sx-dialog-back">
      <div ref={dlgRef} className="sx-dialog sx-spell" role="dialog" aria-label="Spelling" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancel(); } }}>
        <div className="sx-dialog-title">Spelling: English</div>
        <div className="sx-spell-grid">
          <div className="sx-spell-main">
            <div className="sx-fc-label">Not in Dictionary ({cellName(hit.r, hit.c)}):</div>
            <div className="sx-spell-context" aria-live="polite">{before}<mark>{hit.word}</mark>{after}</div>
            <label className="sx-field">Change to<input className="input" value={to} onChange={(e) => setTo(e.target.value)} aria-label="Change to" /></label>
            <div className="sx-fc-label">Suggestions:</div>
            <div className="sx-spell-list" role="listbox" aria-label="Suggestions">
              {suggestions.length ? suggestions.map((s) => (
                <button key={s} type="button" role="option" aria-selected={pick === s} className={pick === s ? 'on' : ''} onClick={() => { setPick(s); setTo(s); }} onDoubleClick={() => onChange(s)}>{s}</button>
              )) : <span className="sx-fc-hint">(No Suggestions)</span>}
            </div>
          </div>
          <div className="sx-spell-btns">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onIgnore}>Ignore Once</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onIgnoreAll}>Ignore All</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={onAdd}>Add to Dictionary</button>
            <span className="sx-spell-gap" />
            <button type="button" className="btn btn-primary btn-sm" autoFocus disabled={!to || to === hit.word} onClick={() => onChange(to)}>Change</button>
            <button type="button" className="btn btn-secondary btn-sm" disabled={!to || to === hit.word} onClick={() => onChangeAll(to)}>Change All</button>
            <span className="sx-spell-gap" />
            <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Review → Workbook Statistics. */
export function StatsDialog({ stats, sheetName, onClose }) {
  const { sheet: s, book: b } = stats;
  const rows = (list) => list.map(([label, v]) => <div key={label} className="sx-stats-row"><span>{label}</span><strong>{typeof v === 'number' ? v.toLocaleString() : v}</strong></div>);
  return (
    <Shell title="Workbook Statistics" width={380} onCancel={onClose} closeLabel="OK">
      <div className="sx-stats">
        <div className="sx-fc-label">Current sheet: {sheetName}</div>
        {rows([['End of sheet', s.end], ['Cells with data', s.cells], ['Tables', s.tables], ['Formulas', s.formulas], ['Charts', s.charts], ['Images', s.images], ['Other objects', s.objects], ['Comments', s.comments], ['Notes', s.notes]])}
        <div className="sx-fc-label">Workbook</div>
        {rows([['Sheets', b.sheets], ['Cells with data', b.cells], ['Tables', b.tables], ['Formulas', b.formulas], ['Charts', b.charts], ['Images', b.images], ['Other objects', b.objects], ['Comments', b.comments], ['Notes', b.notes], ['Defined names', b.names], ['External connections', b.connections]])}
      </div>
    </Shell>
  );
}

/* ---------------- Comments ---------------- */

/** One comment thread: posts, a reply box, Resolve / Reopen and Delete thread. `thread` null starts a new one. */
export function CommentThread({ cell, thread, author, autoFocus, compact, onPost, onResolve, onDelete, onDeletePost, onCancel, readOnly }) {
  const [text, setText] = useState('');
  const box = useRef(null);
  useEffect(() => { if (autoFocus) box.current?.focus(); }, [autoFocus]);
  const post = () => { const t = text.trim(); if (!t) return; onPost(t); setText(''); };
  const resolved = !!thread?.resolved;
  return (
    <div className={`sx-cthread ${resolved ? 'resolved' : ''} ${compact ? 'compact' : ''}`} onMouseDown={(e) => e.stopPropagation()}>
      {thread && (
        <div className="sx-cthread-head">
          <span className="sx-cthread-cell">{cell}</span>
          {resolved && <span className="sx-cthread-badge">Resolved</span>}
          <span className="grow" />
          {!readOnly && <button type="button" className="icon-btn sm" onClick={onResolve} aria-label={resolved ? 'Reopen thread' : 'Resolve thread'} data-tip={resolved ? 'Reopen thread' : 'Resolve thread'}>{resolved ? <RotateCcw size={14} /> : <Check size={14} />}</button>}
          {!readOnly && <button type="button" className="icon-btn sm" onClick={onDelete} aria-label="Delete thread" data-tip="Delete thread"><Trash2 size={14} /></button>}
        </div>
      )}
      {thread?.thread.map((p, i) => (
        <div key={p.id} className="sx-cpost">
          <span className="sx-cavatar" aria-hidden="true">{initials(p.author)}</span>
          <div className="sx-cpost-body">
            <div className="sx-cpost-meta"><strong>{p.author}</strong><span>{when(p.at)}</span>
              {i > 0 && !readOnly && p.author === author && <button type="button" className="link-btn" onClick={() => onDeletePost(p.id)}>Delete</button>}
            </div>
            <div className="sx-cpost-text">{p.text}</div>
          </div>
        </div>
      ))}
      {!readOnly && !resolved && (
        <div className="sx-creply">
          <textarea ref={box} className="input" rows={thread ? 1 : 3} value={text} placeholder={thread ? 'Reply…' : 'Start a conversation'} aria-label={thread ? `Reply to the comment in ${cell}` : `New comment in ${cell}`}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); post(); } if (e.key === 'Escape') { e.preventDefault(); onCancel?.(); } }} />
          {(text || !thread) && (
            <div className="sx-creply-btns">
              {onCancel && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setText(''); onCancel(); }}>Cancel</button>}
              <button type="button" className="btn btn-primary btn-sm" disabled={!text.trim()} onClick={post} aria-label="Post (Ctrl+Enter)" data-tip="Post (Ctrl+Enter)">Post</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Side pane frame shared by the Review panes. */
export function Pane({ title, label, onClose, children, className = '' }) {
  return (
    <aside className={`sx-selpane sx-rpane ${className}`} aria-label={label || title}>
      <div className="sx-selpane-head">
        <strong>{title}</strong>
        <button type="button" className="icon-btn sm" onClick={onClose} aria-label={`Close ${label || title}`}><X size={15} /></button>
      </div>
      {children}
    </aside>
  );
}

/** Review → Show Comments: every thread on the sheet. */
export function CommentsPane({ sheet, author, activeKey, readOnly, onGo, onPost, onResolve, onDelete, onDeletePost, onNew, onClose }) {
  const [show, setShow] = useState('all');
  const list = Object.entries(sheet.comments || {}).map(([k, t]) => { const [r, c] = k.split(',').map(Number); return { k, r, c, t }; })
    .sort((a, b) => a.r - b.r || a.c - b.c)
    .filter((x) => show === 'all' || (show === 'open' ? !x.t.resolved : x.t.resolved));
  return (
    <Pane title="Comments" onClose={onClose} className="sx-comments-pane">
      <div className="sx-selpane-tools">
        {!readOnly && <button type="button" className="btn btn-primary btn-sm" onClick={onNew}><MessageSquare size={14} /> New</button>}
        <span className="grow" />
        <select className="select sx-rpane-select" value={show} onChange={(e) => setShow(e.target.value)} aria-label="Show">
          <option value="all">All threads</option><option value="open">Active</option><option value="resolved">Resolved</option>
        </select>
      </div>
      {list.length === 0 ? <p className="sx-selpane-empty">{show === 'all' ? 'No comments on this sheet yet. Select a cell and choose New Comment.' : 'No threads to show.'}</p> : (
        <div className="sx-comments-list">
          {list.map((x) => (
            <div key={x.k} className={`sx-comments-item ${activeKey === x.k ? 'on' : ''}`} onClick={() => onGo(x.r, x.c)} role="presentation">
              <CommentThread cell={cellName(x.r, x.c)} thread={x.t} author={author} readOnly={readOnly} compact
                onPost={(t) => onPost(x.r, x.c, t)} onResolve={() => onResolve(x.r, x.c)} onDelete={() => onDelete(x.r, x.c)} onDeletePost={(id) => onDeletePost(x.r, x.c, id)} />
            </div>
          ))}
        </div>
      )}
    </Pane>
  );
}

/* ---------------- Accessibility / Performance / Changes / Thesaurus ---------------- */

const LEVELS = [['error', 'Errors', AlertCircle], ['warning', 'Warnings', AlertTriangle], ['tip', 'Tips', Lightbulb]];

/** Review → Check Accessibility. onFix(issue, action, value) for the recommended actions. */
export function AccessibilityPane({ issues, objName, onGo, onFix, onRecheck, onClose }) {
  const [open, setOpen] = useState(null);
  const [alt, setAlt] = useState('');
  const cur = issues.find((x) => x.id === open);
  return (
    <Pane title="Accessibility" onClose={onClose}>
      <div className="sx-selpane-tools"><span className="sx-fc-label">Inspection Results</span><span className="grow" /><button type="button" className="link-btn" onClick={onRecheck}>Check again</button></div>
      {issues.length === 0 ? (
        <div className="sx-a11y-ok"><CheckCircle2 size={28} aria-hidden="true" /><p>No accessibility issues found. People with disabilities should not have difficulty reading this workbook.</p></div>
      ) : (
        <div className="sx-a11y-groups">
          {LEVELS.map(([lv, label, Icon]) => {
            const list = issues.filter((x) => x.level === lv);
            if (!list.length) return null;
            return (
              <div key={lv} className={`sx-a11y-group ${lv}`}>
                <div className="sx-a11y-head"><Icon size={15} aria-hidden="true" /> {label} <span className="sx-a11y-count">{list.length}</span></div>
                <ul>
                  {list.map((x) => (
                    <li key={x.id}>
                      <button type="button" className={`sx-a11y-item ${open === x.id ? 'on' : ''}`} aria-expanded={open === x.id} onClick={() => { setOpen(open === x.id ? null : x.id); setAlt(''); onGo(x); }}>
                        <ChevronRight size={13} aria-hidden="true" /><span className="sx-a11y-kind">{KIND_NAMES[x.kind]}</span><span className="truncate">{x.kind === 'alt' ? objName(x) : x.label}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      )}
      {cur && (
        <div className="sx-a11y-detail">
          <div className="sx-fc-label">Why fix</div>
          <p>{cur.why}</p>
          <div className="sx-fc-label">How to fix</div>
          <p>{cur.fix}</p>
          {cur.kind === 'alt' && (
            <div className="sx-a11y-fix">
              <textarea className="input" rows={2} value={alt} placeholder="Describe the chart, picture or shape" aria-label="Alternative text" onChange={(e) => setAlt(e.target.value)} />
              <div className="sx-er-btns">
                <button type="button" className="btn btn-primary btn-sm" disabled={!alt.trim()} onClick={() => { onFix(cur, 'alt', alt.trim()); setOpen(null); }}>Add description</button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onFix(cur, 'decorative'); setOpen(null); }}>Mark as decorative</button>
              </div>
            </div>
          )}
          {cur.kind === 'merge' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onFix(cur, 'unmerge'); setOpen(null); }}>Unmerge cells</button>}
          {cur.kind === 'name' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onFix(cur, 'rename')}>Rename sheet</button>}
          {cur.kind === 'contrast' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => { onFix(cur, 'contrast'); setOpen(null); }}>Use Automatic color</button>}
          {cur.kind === 'link' && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onFix(cur, 'link')}>Edit link…</button>}
        </div>
      )}
      <p className="sx-selpane-hint">Results update as you edit.</p>
    </Pane>
  );
}
const KIND_NAMES = { alt: 'Missing alternative text', merge: 'Merged cells', name: 'Default sheet name', link: 'Unclear link text', contrast: 'Hard-to-read text contrast' };

/** Review → Check Performance: formatting on empty cells past the data. */
export function PerformancePane({ issues, onClean, onCleanAll, onClose }) {
  return (
    <Pane title="Workbook Performance" onClose={onClose}>
      {issues.length === 0 ? (
        <div className="sx-a11y-ok"><CheckCircle2 size={28} aria-hidden="true" /><p>No performance issues found. There’s no formatting on empty cells to clean up.</p></div>
      ) : (
        <>
          <p className="sx-fc-hint sx-rpane-pad">Formatting on empty cells past the last cell with data makes the file bigger and slower. Cleaning it up doesn’t change how your data looks.</p>
          <ul className="sx-perf-list">
            {issues.map((x) => (
              <li key={x.si}><span className="truncate"><strong>{x.name}</strong><br /><span className="sx-fc-hint">{x.count.toLocaleString()} empty formatted cell{x.count === 1 ? '' : 's'}</span></span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => onClean(x.si)}>Optimize sheet</button></li>
            ))}
          </ul>
          <div className="sx-rpane-pad"><button type="button" className="btn btn-primary btn-sm" onClick={onCleanAll}>Optimize all</button></div>
        </>
      )}
    </Pane>
  );
}

/** Review → Show Changes: recent edits, newest first. */
export function ChangesPane({ changes, sheetName, selText, inSel, onGo, onClose }) {
  const [scope, setScope] = useState('sheet');
  const list = [...(changes || [])].reverse().filter((x) => scope === 'book' || (x.sheet === sheetName && (scope === 'sheet' || inSel(x))));
  return (
    <Pane title="Changes" onClose={onClose}>
      <div className="sx-selpane-tools">
        <select className="select sx-rpane-select" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Show changes for">
          <option value="sheet">This sheet</option><option value="sel">Selected range ({selText})</option><option value="book">Whole workbook</option>
        </select>
      </div>
      {list.length === 0 ? <p className="sx-selpane-empty">No edits to show yet. Changes to cell contents appear here with who made them and when.</p> : (
        <ul className="sx-changes-list">
          {list.map((x) => (
            <li key={x.id}>
              <button type="button" className="sx-change" onClick={() => onGo(x)}>
                <span className="sx-cavatar" aria-hidden="true">{initials(x.author)}</span>
                <span className="sx-change-body"><span className="sx-cpost-meta"><strong>{x.author}</strong><span>{when(x.at)}</span>{scope === 'book' && <span>{x.sheet}</span>}</span>
                  <span className="sx-change-text">{describeChange(x)}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Pane>
  );
}

/** Review → Thesaurus (Shift+F7). `lookup(word)` returns synonyms. */
export function ThesaurusPane({ initial, lookup, onInsert, onClose }) {
  const [q, setQ] = useState(initial || '');
  const [word, setWord] = useState(initial || '');
  const [list, setList] = useState([]);
  useEffect(() => { let live = true; Promise.resolve(lookup(word)).then((l) => { if (live) setList(l); }); return () => { live = false; }; }, [word]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Pane title="Thesaurus" onClose={onClose}>
      <form className="sx-thes-search" onSubmit={(e) => { e.preventDefault(); setWord(q.trim()); }}>
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search for a word" aria-label="Search for a word" autoFocus />
        <button type="submit" className="icon-btn sm" aria-label="Look up"><Search size={15} /></button>
      </form>
      {!word ? <p className="sx-selpane-empty">Type a word, or select a cell with a word in it.</p> : list.length === 0 ? (
        <p className="sx-selpane-empty">No results for “{word}”. Try another word.</p>
      ) : (
        <>
          <div className="sx-fc-label sx-rpane-pad">Synonyms for “{word}”</div>
          <ul className="sx-thes-list">
            {list.map((w) => (
              <li key={w}>
                <button type="button" className="sx-thes-word" onClick={() => { setQ(w); setWord(w); }} data-tip="Look up">{w}</button>
                <button type="button" className="link-btn" onClick={() => onInsert(w, word)}>Insert</button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Pane>
  );
}

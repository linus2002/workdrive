// Review tab panes and dialogs for the document editor.
import { useState } from 'react';
import { X, Play, Pause, SkipBack, SkipForward, Square, Check, Search, ChevronRight, CircleAlert, TriangleAlert, Lightbulb } from 'lucide-react';
import { Shell } from './insertTools';
import { LANGUAGES, PROTECT_MODES } from './docReview';

function PaneHead({ title, onClose, children }) {
  return (
    <div className="wd-comments-head">
      <strong>{title}</strong>
      {children}
      <button type="button" className="icon-btn sm" onClick={onClose} aria-label={`Close ${title}`}><X size={16} /></button>
    </div>
  );
}

/** Editor → Spelling & Grammar: one issue at a time, with suggestions. */
export function SpellingPane({ issue, checked, onChange, onChangeAll, onIgnore, onIgnoreAll, onAdd, onClose }) {
  const [pick, setPick] = useState(0);
  if (!issue) {
    return (
      <aside className="wd-comments wd-review-pane" aria-label="Editor">
        <PaneHead title="Editor" onClose={onClose} />
        <div className="wd-proof-done"><Check size={28} /><strong>The spelling and grammar check is complete.</strong><span className="muted">{checked} paragraph{checked === 1 ? '' : 's'} checked.</span></div>
      </aside>
    );
  }
  const sug = issue.suggestions || [];
  return (
    <aside className="wd-comments wd-review-pane" aria-label="Editor">
      <PaneHead title="Editor" onClose={onClose} />
      <div className="wd-proof-kind">{issue.kind === 'Spelling' ? 'Spelling' : `Grammar · ${issue.kind}`}</div>
      <div className="wd-proof-ctx" aria-label="In context">{issue.before}<mark>{issue.text}</mark>{issue.after}</div>
      {issue.message && <p className="wd-dlg-note">{issue.message}</p>}
      <div className="wd-pal-title">Suggestions</div>
      <div className="wd-dlg-list" role="listbox" aria-label="Suggestions">
        {sug.length ? sug.map((s, i) => (
          <button key={s + i} type="button" role="option" aria-selected={pick === i} className={`wd-menu-item ${pick === i ? 'on' : ''}`} onClick={() => setPick(i)} onDoubleClick={() => onChange(s)}>{s === ' ' ? '(single space)' : s}</button>
        )) : <p className="wd-dlg-note">(No suggestions)</p>}
      </div>
      <div className="wd-proof-actions">
        <button type="button" className="btn btn-primary btn-sm" disabled={!sug.length} onClick={() => onChange(sug[pick] ?? sug[0])}>Change</button>
        {issue.kind === 'Spelling' && <button type="button" className="btn btn-secondary btn-sm" disabled={!sug.length} onClick={() => onChangeAll(sug[pick] ?? sug[0])}>Change All</button>}
        <button type="button" className="btn btn-secondary btn-sm" onClick={onIgnore}>Ignore Once</button>
        {issue.kind === 'Spelling' && <button type="button" className="btn btn-secondary btn-sm" onClick={onIgnoreAll}>Ignore All</button>}
        {issue.kind === 'Spelling' && <button type="button" className="btn btn-secondary btn-sm" onClick={onAdd}>Add to Dictionary</button>}
      </div>
    </aside>
  );
}

/** Thesaurus: synonyms of the selected word. */
export function ThesaurusPane({ word, list, onSearch, onInsert, onClose }) {
  const [q, setQ] = useState(word);
  return (
    <aside className="wd-comments wd-review-pane" aria-label="Thesaurus">
      <PaneHead title="Thesaurus" onClose={onClose} />
      <form className="wd-grid-search" onSubmit={(e) => { e.preventDefault(); onSearch(q); }}>
        <Search size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search for a word" placeholder="Type a word" />
      </form>
      {word && <div className="wd-pal-title">Synonyms for “{word}”</div>}
      {word && !list.length && <p className="wd-dlg-note">No synonyms found. Try a related word.</p>}
      <div className="wd-thes-list">
        {list.map((w) => (
          <div key={w} className="wd-thes-item">
            <button type="button" className="wd-sel-name" onClick={() => { setQ(w); onSearch(w); }} title="Look up this word">{w}</button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => onInsert(w)}>Insert</button>
          </div>
        ))}
      </div>
    </aside>
  );
}

const LEVEL_ICON = { error: CircleAlert, warning: TriangleAlert, tip: Lightbulb };
const LEVEL_LABEL = { error: 'Errors', warning: 'Warnings', tip: 'Tips' };
/** Accessibility: errors, warnings and tips, each with a way to go there or fix it. */
export function AccessibilityPane({ issues, running, onRunning, onGo, onFix, onClose }) {
  return (
    <aside className="wd-comments wd-review-pane" aria-label="Accessibility">
      <PaneHead title="Accessibility" onClose={onClose} />
      {!issues.length && <div className="wd-proof-done"><Check size={28} /><strong>No accessibility issues found.</strong><span className="muted">People with disabilities shouldn’t have difficulty reading this document.</span></div>}
      {['error', 'warning', 'tip'].map((lv) => {
        const list = issues.filter((x) => x.level === lv);
        if (!list.length) return null;
        const I = LEVEL_ICON[lv];
        return (
          <div key={lv} className="wd-a11y-group">
            <div className={`wd-a11y-level ${lv}`}><I size={14} /> {LEVEL_LABEL[lv]} ({list.length})</div>
            {list.map((x, i) => (
              <div key={i} className="wd-a11y-item">
                <button type="button" className="wd-a11y-main" onClick={() => onGo(x)}>
                  <span><strong>{x.group}</strong><small>{x.title}</small></span><ChevronRight size={14} />
                </button>
                <p className="wd-a11y-why">{x.why}</p>
                {x.fix && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onFix(x)}>{{ alt: 'Add a description', header: 'Use first row as header', inline: 'Place in line', link: 'Edit link text' }[x.fix]}</button>}
              </div>
            ))}
          </div>
        );
      })}
      <label className="wd-dlg-check wd-a11y-keep"><input type="checkbox" checked={running} onChange={(e) => onRunning(e.target.checked)} /> Keep accessibility checker running while I work</label>
    </aside>
  );
}

/** Reviewing Pane: every revision and comment, newest-first by place in the document. */
export function ReviewingPane({ items, counts, onGo, onAccept, onReject, onClose }) {
  return (
    <aside className="wd-comments wd-review-pane" aria-label="Revisions">
      <PaneHead title="Revisions" onClose={onClose} />
      <p className="wd-dlg-note">{counts.ins} insertion{counts.ins === 1 ? '' : 's'} · {counts.del} deletion{counts.del === 1 ? '' : 's'} · {counts.comments} comment{counts.comments === 1 ? '' : 's'}</p>
      {!items.length && <p className="wd-comments-empty">There are no tracked changes or comments.</p>}
      {items.map((x, i) => (
        <div key={i} className={`wd-rev-item ${x.kind}`} role="button" tabIndex={0} onClick={() => onGo(x)} onKeyDown={(e) => { if (e.key === 'Enter') onGo(x); }}>
          <div className="wd-comment-head">
            <span className="wd-comment-avatar" aria-hidden="true">{(x.author || '?').charAt(0).toUpperCase()}</span>
            <span className="wd-comment-who"><strong>{x.author || 'Unknown'}</strong><small>{x.label}{x.at ? ` · ${new Date(x.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}` : ''}</small></span>
            {x.kind !== 'comment' && <>
              <button type="button" className="icon-btn sm" onClick={(e) => { e.stopPropagation(); onAccept(x); }} aria-label="Accept change" data-tip="Accept"><Check size={14} /></button>
              <button type="button" className="icon-btn sm" onClick={(e) => { e.stopPropagation(); onReject(x); }} aria-label="Reject change" data-tip="Reject"><X size={14} /></button>
            </>}
          </div>
          <div className={`wd-rev-text ${x.kind}`}>{x.text || ' '}</div>
        </div>
      ))}
    </aside>
  );
}

/** Read Aloud controls, floating over the page like Word's. */
export function ReadAloudBar({ playing, rate, voices, voice, onPlay, onPause, onPrev, onNext, onStop, onRate, onVoice }) {
  return (
    <div className="wd-readaloud" role="toolbar" aria-label="Read Aloud">
      <button type="button" className="icon-btn sm" onClick={onPrev} aria-label="Previous paragraph" data-tip="Previous paragraph"><SkipBack size={16} /></button>
      {playing ? <button type="button" className="icon-btn sm on" onClick={onPause} aria-label="Pause" data-tip="Pause"><Pause size={16} /></button>
        : <button type="button" className="icon-btn sm" onClick={onPlay} aria-label="Play" data-tip="Play"><Play size={16} /></button>}
      <button type="button" className="icon-btn sm" onClick={onNext} aria-label="Next paragraph" data-tip="Next paragraph"><SkipForward size={16} /></button>
      <label className="wd-ra-rate">Speed<input type="range" min="0.5" max="2" step="0.1" value={rate} onChange={(e) => onRate(Number(e.target.value))} aria-label="Reading speed" /></label>
      {voices.length > 1 && <select value={voice} onChange={(e) => onVoice(e.target.value)} aria-label="Voice">{voices.map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}</select>}
      <button type="button" className="icon-btn sm" onClick={onStop} aria-label="Stop reading" data-tip="Stop"><Square size={14} /></button>
    </div>
  );
}

/** Word Count. */
export function WordCountDialog({ stats, onCancel }) {
  const [notes, setNotes] = useState(true);
  const s = notes ? stats.withNotes : stats.body;
  return (
    <Shell title="Word Count" width={360} onCancel={onCancel}>
      <div className="wd-stats">
        <div><span>Pages</span><strong>{stats.pages.toLocaleString()}</strong></div>
        <div><span>Words</span><strong>{s.words.toLocaleString()}</strong></div>
        <div><span>Characters (no spaces)</span><strong>{s.chars.toLocaleString()}</strong></div>
        <div><span>Characters (with spaces)</span><strong>{s.charsAll.toLocaleString()}</strong></div>
        <div><span>Paragraphs</span><strong>{s.paras.toLocaleString()}</strong></div>
        <div><span>Lines</span><strong>{stats.lines.toLocaleString()}</strong></div>
      </div>
      <label className="wd-dlg-check"><input type="checkbox" checked={notes} onChange={(e) => setNotes(e.target.checked)} /> Include textboxes, footnotes and endnotes</label>
    </Shell>
  );
}

/** Language → Set Proofing Language. */
export function LanguageDialog({ lang, noProof, onOk, onCancel }) {
  const [l, setL] = useState(lang);
  const [np, setNp] = useState(noProof);
  return (
    <Shell title="Language" width={420} onCancel={onCancel} onOk={() => onOk(l, np)}>
      <p className="wd-dlg-note">Mark the document as this language. The spelling checker and hyphenation follow it (the built-in dictionary is English).</p>
      <div className="wd-dlg-list" role="listbox" aria-label="Language">
        {LANGUAGES.map(([k, n]) => <button key={k} type="button" role="option" aria-selected={l === k} className={`wd-menu-item ${l === k ? 'on' : ''}`} onClick={() => setL(k)}>{n}</button>)}
      </div>
      <label className="wd-dlg-check"><input type="checkbox" checked={np} onChange={(e) => setNp(e.target.checked)} /> Do not check spelling or grammar</label>
    </Shell>
  );
}

/** Protect → Restrict Editing (and its Stop Protection password prompt). */
export function RestrictDialog({ current, onStart, onStop, onCancel }) {
  const [mode, setMode] = useState(current.mode === 'none' ? 'readonly' : current.mode);
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  if (current.mode !== 'none') {
    return (
      <Shell title="Restrict Editing" width={420} onCancel={onCancel} okLabel="Stop Protection" onOk={async () => { const ok = await onStop(pw); if (!ok) setErr('The password is incorrect.'); }}>
        <p className="wd-dlg-note">This document is protected: <strong>{PROTECT_MODES[current.mode]}</strong>.</p>
        {current.hasPassword && <label className="wd-dlg-field">Password<input className="input" type="password" value={pw} autoFocus onChange={(e) => { setPw(e.target.value); setErr(''); }} /></label>}
        {err && <p className="wd-dlg-note warn">{err}</p>}
      </Shell>
    );
  }
  const mismatch = pw !== pw2;
  return (
    <Shell title="Restrict Editing" width={460} onCancel={onCancel} okLabel="Yes, Start Enforcing Protection" okDisabled={mismatch} onOk={() => onStart(mode, pw)}>
      <div className="wd-dlg-section">Editing restrictions</div>
      <p className="wd-dlg-note">Allow only this type of editing in the document:</p>
      <div className="wd-radio-col" role="radiogroup">
        {['readonly', 'comments', 'tracked'].map((k) => <label key={k}><input type="radio" name="protmode" checked={mode === k} onChange={() => setMode(k)} /> {PROTECT_MODES[k]}</label>)}
      </div>
      <div className="wd-dlg-section">Password (optional)</div>
      <div className="wd-dlg-grid">
        <label className="wd-dlg-field">New password<input className="input" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></label>
        <label className="wd-dlg-field">Re-enter password<input className="input" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" /></label>
      </div>
      {mismatch && pw2 && <p className="wd-dlg-note warn">The passwords don’t match.</p>}
      <p className="wd-dlg-note warn">This asks people not to make other changes, and this editor follows it. It is not a security control: anyone with edit access can still change the file (for example by downloading it, or with another app), and the password only stops this editor’s Stop Protection. To really stop someone editing, change their access in Share.</p>
    </Shell>
  );
}

/** Tracking → Lock Tracking: a password that's needed to turn Track Changes off. */
export function LockTrackingDialog({ locked, onOk, onCancel }) {
  const [pw, setPw] = useState('');
  const [pw2, setPw2] = useState('');
  const [err, setErr] = useState('');
  return (
    <Shell title={locked ? 'Unlock Tracking' : 'Lock Tracking'} width={400} onCancel={onCancel} okDisabled={!locked && (pw !== pw2 || !pw)}
      onOk={async () => { const ok = await onOk(pw); if (ok === false) setErr('The password is incorrect.'); }}>
      <p className="wd-dlg-note">{locked ? 'Enter the password to let people turn off Track Changes.' : 'Ask other authors to keep Track Changes on: this editor won’t turn it off without the password.'}</p>
      {!locked && <p className="wd-dlg-note">This is not a security control: people with edit access can still change the file without tracking (for example in another app).</p>}
      <label className="wd-dlg-field">{locked ? 'Password' : 'Enter password (optional)'}<input className="input" type="password" value={pw} autoFocus onChange={(e) => { setPw(e.target.value); setErr(''); }} /></label>
      {!locked && <label className="wd-dlg-field">Re-enter to confirm<input className="input" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} /></label>}
      {err && <p className="wd-dlg-note warn">{err}</p>}
    </Shell>
  );
}

/** Compare result: the redline, with the option to make it a document of its own. */
export function CompareResultDialog({ title, result, onCreate, onCancel }) {
  return (
    <Shell title={title} width={780} onCancel={onCancel}
      extra={<button type="button" className="btn btn-primary btn-sm" onClick={onCreate}>Create Comparison Document</button>}>
      <p className="wd-dlg-note">{result.ins} insertion{result.ins === 1 ? '' : 's'} and {result.del} deletion{result.del === 1 ? '' : 's'}. The comparison document shows them as tracked changes you can accept or reject.</p>
      <div className="wd-compare wd-body mk-all" dangerouslySetInnerHTML={{ __html: result.html }} />
    </Shell>
  );
}


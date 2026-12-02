// Dialogs and panes for the slide editor's Insert, Design, Slide Show, Review and View tabs.
import { useEffect, useRef, useState } from 'react';
import { X, MessageSquarePlus, Trash2, Check, Image as ImageIcon } from 'lucide-react';
import { Shell } from '../editor/insertTools';
import { validHf, validUrl, clock } from './extras';

/* ---------------- Insert → Header & Footer ---------------- */

export function HeaderFooterDialog({ hf: initial, today, onApply, onCancel, canApplyOne = true }) {
  const [hf, setHf] = useState(() => validHf(initial));
  const set = (patch) => setHf((h) => ({ ...h, ...patch }));
  // Apply: this slide only; Apply to All: every slide (as in PowerPoint)
  return (
    <Shell title="Header and Footer" width={460} onCancel={onCancel} onOk={() => onApply(hf, true)} okLabel="Apply to All"
      extra={canApplyOne && <button type="button" className="btn btn-secondary btn-sm" onClick={() => onApply(hf, false)}>Apply</button>}>
      <div className="pp-dlg-col">
        <div className="sx-fc-label">Include on slide</div>
        <label className="wd-dlg-check"><input type="checkbox" checked={hf.date} onChange={(e) => set({ date: e.target.checked })} /> Date and time</label>
        {hf.date && (
          <div className="pp-dlg-indent">
            <label className="wd-dlg-check"><input type="radio" name="pp-hf-date" checked={!hf.dateText} onChange={() => set({ dateText: '' })} /> Update automatically ({today})</label>
            <label className="wd-dlg-check"><input type="radio" name="pp-hf-date" checked={!!hf.dateText} onChange={() => set({ dateText: today })} /> Fixed</label>
            {!!hf.dateText && <input className="input" value={hf.dateText} onChange={(e) => set({ dateText: e.target.value || ' ' })} aria-label="Fixed date" />}
          </div>
        )}
        <label className="wd-dlg-check"><input type="checkbox" checked={hf.number} onChange={(e) => set({ number: e.target.checked })} /> Slide number</label>
        <label className="wd-dlg-check"><input type="checkbox" checked={!!hf.footer} onChange={(e) => set({ footer: e.target.checked ? hf.footer || 'Footer' : '' })} /> Footer</label>
        {!!hf.footer && <input className="input pp-dlg-indent" value={hf.footer} onChange={(e) => set({ footer: e.target.value })} aria-label="Footer text" />}
        <label className="wd-dlg-check"><input type="checkbox" checked={hf.skipTitle} onChange={(e) => set({ skipTitle: e.target.checked })} /> Don’t show on title slide</label>
      </div>
    </Shell>
  );
}

/* ---------------- Insert → Link ---------------- */

export function LinkDialog({ link, slides, onOk, onRemove, onCancel }) {
  const [tab, setTab] = useState(link?.slide ? 'place' : 'web');
  const [url, setUrl] = useState(link?.url || '');
  const [slide, setSlide] = useState(link?.slide || slides[0]?.id);
  const good = tab === 'web' ? !!validUrl(url) : !!slide;
  return (
    <Shell title="Insert Hyperlink" width={480} onCancel={onCancel} okDisabled={!good}
      onOk={() => onOk(tab === 'web' ? { url: validUrl(url) } : { slide })}
      extra={link && <button type="button" className="btn btn-secondary btn-sm" onClick={onRemove}>Remove Link</button>}>
      <div className="pp-dlg-tabs" role="tablist" aria-label="Link to">
        <button type="button" role="tab" aria-selected={tab === 'web'} className={tab === 'web' ? 'on' : ''} onClick={() => setTab('web')}>Web Page or Email</button>
        <button type="button" role="tab" aria-selected={tab === 'place'} className={tab === 'place' ? 'on' : ''} onClick={() => setTab('place')}>Place in This Document</button>
      </div>
      {tab === 'web' ? (
        <label className="wd-dlg-field">Address
          <input className="input" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://example.com or name@example.com" />
        </label>
      ) : (
        <div className="wd-dlg-list" role="listbox" aria-label="Slides">
          {slides.map((s, i) => (
            <button key={s.id} type="button" role="option" aria-selected={slide === s.id} className={`wd-menu-item ${slide === s.id ? 'on' : ''}`} onClick={() => setSlide(s.id)}>
              {i + 1}. {s.title || '(no title)'}
            </button>
          ))}
        </div>
      )}
    </Shell>
  );
}

/* ---------------- Design → Format Background ---------------- */

export function BackgroundPane({ bg, theme, hideGraphics, onChange, onHideGraphics, onApplyAll, onReset, onPicture, onClose }) {
  const kind = !bg ? 'theme' : typeof bg === 'string' ? 'solid' : bg.type;
  const solid = typeof bg === 'string' ? bg : theme.bg;
  const g = bg?.type === 'gradient' ? bg : { type: 'gradient', c1: theme.bg, c2: theme.accent, angle: 180 };
  return (
    <aside className="wd-comments pp-side-pane" aria-label="Format Background">
      <div className="wd-comments-head"><strong>Format Background</strong><button type="button" className="icon-btn sm" onClick={onClose} aria-label="Close Format Background"><X size={16} /></button></div>
      <div className="sx-fc-label">Fill</div>
      <label className="wd-dlg-check"><input type="radio" name="pp-bg" checked={kind === 'theme'} onChange={onReset} /> Theme background</label>
      <label className="wd-dlg-check"><input type="radio" name="pp-bg" checked={kind === 'solid'} onChange={() => onChange(solid)} /> Solid fill</label>
      {kind === 'solid' && <label className="wd-dlg-field pp-dlg-indent">Color <input type="color" value={solid} onChange={(e) => onChange(e.target.value)} /></label>}
      <label className="wd-dlg-check"><input type="radio" name="pp-bg" checked={kind === 'gradient'} onChange={() => onChange(g)} /> Gradient fill</label>
      {kind === 'gradient' && (
        <div className="pp-dlg-indent pp-dlg-col">
          <label className="wd-dlg-field">From <input type="color" value={g.c1} onChange={(e) => onChange({ ...g, c1: e.target.value })} /></label>
          <label className="wd-dlg-field">To <input type="color" value={g.c2} onChange={(e) => onChange({ ...g, c2: e.target.value })} /></label>
          <label className="wd-dlg-field">Direction
            <select value={g.angle} onChange={(e) => onChange({ ...g, angle: Number(e.target.value) })}>
              {[[180, 'Top to bottom'], [0, 'Bottom to top'], [90, 'Left to right'], [270, 'Right to left'], [135, 'Diagonal down'], [45, 'Diagonal up']].map(([a, l]) => <option key={a} value={a}>{l}</option>)}
            </select>
          </label>
        </div>
      )}
      <label className="wd-dlg-check"><input type="radio" name="pp-bg" checked={kind === 'image'} onChange={onPicture} /> Picture fill</label>
      {kind === 'image' && <button type="button" className="btn btn-secondary btn-sm pp-dlg-indent" onClick={onPicture}><ImageIcon size={14} /> Change picture…</button>}
      <label className="wd-dlg-check pp-sep-top"><input type="checkbox" checked={!!hideGraphics} onChange={(e) => onHideGraphics(e.target.checked)} /> Hide background graphics</label>
      <div className="pp-pane-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={onApplyAll}>Apply to All</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={onReset}>Reset Background</button>
      </div>
    </aside>
  );
}

/* ---------------- Slide Show → Set Up Slide Show, Custom Slide Show ---------------- */

export function SetUpShowDialog({ show, onOk, onCancel }) {
  const [s, setS] = useState(show);
  return (
    <Shell title="Set Up Show" width={420} onCancel={onCancel} onOk={() => onOk(s)}>
      <div className="pp-dlg-col">
        <div className="sx-fc-label">Show options</div>
        <label className="wd-dlg-check"><input type="checkbox" checked={s.loop} onChange={(e) => setS({ ...s, loop: e.target.checked })} /> Loop continuously until ‘Esc’</label>
        <label className="wd-dlg-check"><input type="checkbox" checked={!s.anims} onChange={(e) => setS({ ...s, anims: !e.target.checked })} /> Show without animation</label>
        <label className="wd-dlg-check"><input type="checkbox" checked={!s.narr} onChange={(e) => setS({ ...s, narr: !e.target.checked })} /> Show without narration</label>
        <label className="wd-dlg-check"><input type="checkbox" checked={s.kiosk} onChange={(e) => setS({ ...s, kiosk: e.target.checked })} /> Browsed at a kiosk (full screen, loops, advances on its own)</label>
        <label className="wd-dlg-field">Pen color <input type="color" value={s.pen} onChange={(e) => setS({ ...s, pen: e.target.value })} /></label>
        <div className="sx-fc-label">Advance slides</div>
        <label className="wd-dlg-check"><input type="radio" name="pp-adv" checked={!s.timings} onChange={() => setS({ ...s, timings: false })} /> Manually</label>
        <label className="wd-dlg-check"><input type="radio" name="pp-adv" checked={s.timings} onChange={() => setS({ ...s, timings: true })} /> Using timings, if present</label>
      </div>
    </Shell>
  );
}

export function CustomShowsDialog({ shows: initial, slides, onSave, onShow, onCancel }) {
  const [shows, setShows] = useState(initial);
  const [edit, setEdit] = useState(null); // { id?, name, slides }
  const [pick, setPick] = useState(initial[0]?.id || null);
  if (edit) {
    return (
      <Shell key="define" title="Define Custom Show" width={460} onCancel={() => setEdit(null)} okDisabled={!edit.name.trim() || !edit.slides.length}
        onOk={() => { const c = { id: edit.id || `cs${Date.now().toString(36)}`, name: edit.name.trim(), slides: slides.map((s) => s.id).filter((id) => edit.slides.includes(id)) }; const next = edit.id ? shows.map((x) => (x.id === c.id ? c : x)) : [...shows, c]; setShows(next); setPick(c.id); setEdit(null); }}>
        <label className="wd-dlg-field">Slide show name <input className="input" autoFocus value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></label>
        <div className="sx-fc-label">Slides in this show</div>
        <div className="wd-dlg-list pp-cs-list">
          {slides.map((s, i) => (
            <label key={s.id} className="wd-dlg-check"><input type="checkbox" checked={edit.slides.includes(s.id)} onChange={(e) => setEdit({ ...edit, slides: e.target.checked ? [...edit.slides, s.id] : edit.slides.filter((x) => x !== s.id) })} /> {i + 1}. {s.title || '(no title)'}</label>
          ))}
        </div>
      </Shell>
    );
  }
  return (
    <Shell key="list" title="Custom Shows" width={440} onCancel={onCancel} onOk={() => onSave(shows)} okLabel="Close"
      extra={<button type="button" className="btn btn-secondary btn-sm" disabled={!pick} onClick={() => { onSave(shows); onShow(pick); }}>Show</button>}>
      <div className="pp-cs">
        <div className="wd-dlg-list" role="listbox" aria-label="Custom shows">
          {shows.length === 0 && <p className="wd-dlg-note">No custom shows yet. Choose New to pick the slides for one.</p>}
          {shows.map((c) => <button key={c.id} type="button" role="option" aria-selected={pick === c.id} className={`wd-menu-item ${pick === c.id ? 'on' : ''}`} onClick={() => setPick(c.id)}>{c.name} <small className="muted">({c.slides.length} slides)</small></button>)}
        </div>
        <div className="pp-dlg-col">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setEdit({ name: `Custom Show ${shows.length + 1}`, slides: [] })}>New…</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!pick} onClick={() => { const c = shows.find((x) => x.id === pick); if (c) setEdit({ ...c }); }}>Edit…</button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!pick} onClick={() => { setShows(shows.filter((x) => x.id !== pick)); setPick(null); }}>Remove</button>
        </div>
      </div>
    </Shell>
  );
}

/* ---------------- Review → Comments ---------------- */

const when = (at) => (at ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
export function CommentsPane({ comments, slideNo, draft, setDraft, onAdd, onReply, onResolve, onDelete, onGo, onClose, shapeName }) {
  const [reply, setReply] = useState({});
  const box = useRef(null);
  // the comment box takes focus when the pane opens (after the ribbon button that opened it lets go)
  useEffect(() => { const t = setTimeout(() => box.current?.focus({ preventScroll: true }), 30); return () => clearTimeout(t); }, []);
  return (
    <aside className="wd-comments pp-side-pane" aria-label="Comments">
      <div className="wd-comments-head">
        <strong>Comments</strong>
        <button type="button" className="icon-btn sm" onClick={onClose} aria-label="Close comments"><X size={16} /></button>
      </div>
      <form className="pp-comment-new" onSubmit={(e) => { e.preventDefault(); if (draft.trim()) onAdd(draft.trim()); }}>
        <textarea ref={box} className="input" rows={4} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={`Comment on slide ${slideNo}…`} aria-label="New comment"
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (draft.trim()) onAdd(draft.trim()); } }} />
        <button type="submit" className="btn btn-primary btn-sm" disabled={!draft.trim()}><MessageSquarePlus size={14} /> Post</button>
      </form>
      {comments.length === 0 && <p className="wd-comments-empty">No comments on this slide.</p>}
      {comments.map((c) => (
        <div key={c.id} className={`wd-comment ${c.resolved ? 'resolved' : ''}`} onClick={() => onGo(c)}>
          <div className="wd-comment-head">
            <span className="wd-comment-avatar" aria-hidden="true">{(c.author || '?').trim().charAt(0).toUpperCase()}</span>
            <span className="wd-comment-who"><strong>{c.author}</strong><small>{when(c.at)}</small></span>
            <button type="button" className="icon-btn sm" onClick={(e) => { e.stopPropagation(); onDelete(c.id); }} aria-label="Delete comment" data-tip="Delete comment"><Trash2 size={14} /></button>
          </div>
          {c.shapeId && <button type="button" className="wd-comment-quote pp-cm-go" onClick={(e) => { e.stopPropagation(); onGo(c); }} aria-label={`Select the object this comment is on: ${shapeName(c.shapeId)}`}>{shapeName(c.shapeId)}</button>}
          <div className="wd-comment-text">{c.text}</div>
          {c.replies.map((r, i) => <div key={i} className="wd-comment-reply"><strong>{r.author}</strong> <small className="muted">{when(r.at)}</small><div>{r.text}</div></div>)}
          {c.resolved ? <div className="wd-comment-resolved"><Check size={13} /> Resolved <button type="button" className="link-btn" onClick={(e) => { e.stopPropagation(); onResolve(c.id, false); }}>Reopen</button></div> : (
            <div className="wd-comment-actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <input className="input" placeholder="Reply…" value={reply[c.id] || ''} onChange={(e) => setReply({ ...reply, [c.id]: e.target.value })} aria-label={`Reply to ${c.author}`}
                onKeyDown={(e) => { if (e.key === 'Enter' && (reply[c.id] || '').trim()) { e.preventDefault(); onReply(c.id, reply[c.id].trim()); setReply({ ...reply, [c.id]: '' }); } }} />
              <button type="button" className="btn btn-secondary btn-sm" disabled={!(reply[c.id] || '').trim()} onClick={() => { onReply(c.id, reply[c.id].trim()); setReply({ ...reply, [c.id]: '' }); }}>Reply</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onResolve(c.id, true)}>Resolve</button>
            </div>
          )}
        </div>
      ))}
    </aside>
  );
}

/* ---------------- Slide Show → Rehearse Timings toolbar ---------------- */

export function RehearseBar({ slideSec, totalSec, paused, onNext, onPause, onRepeat, onEnd }) {
  return (
    <div className="pp-rehearse" role="toolbar" aria-label="Recording" onClick={(e) => e.stopPropagation()}>
      <strong>Recording</strong>
      <button type="button" onClick={onNext} aria-label="Next">→</button>
      <button type="button" onClick={onPause} aria-label={paused ? 'Resume' : 'Pause'}>{paused ? '▶' : '❚❚'}</button>
      <span className="pp-rh-time" aria-label="Time on this slide">{clock(slideSec)}</span>
      <button type="button" onClick={onRepeat} aria-label="Repeat">↺</button>
      <span className="pp-rh-total" aria-label="Total time">{clock(totalSec)}</span>
      <button type="button" onClick={onEnd} aria-label="End rehearsal"><X size={14} /></button>
    </div>
  );
}

/* ---------------- Design → Variants → Colors / Fonts ---------------- */

export const FONT_PAIRS = [
  ['Office', 'Aptos Display', 'Aptos'], ['Office 2013–2022', 'Calibri Light', 'Calibri'], ['Arial', 'Arial', 'Arial'], ['Georgia', 'Georgia', 'Georgia'],
  ['Segoe UI', 'Segoe UI Semibold', 'Segoe UI'], ['Trebuchet MS', 'Trebuchet MS', 'Trebuchet MS'], ['Century Gothic', 'Century Gothic', 'Century Gothic'],
  ['Cambria / Calibri', 'Cambria', 'Calibri'], ['Impact / Verdana', 'Impact', 'Verdana'], ['Times New Roman', 'Times New Roman', 'Times New Roman'],
];
const FONT_NAMES = [...new Set(FONT_PAIRS.flatMap(([, a, b]) => [a, b]).concat(['Tahoma', 'Consolas', 'Garamond']))].sort();

export function CustomColorsDialog({ theme, onOk, onReset, onCancel }) {
  const [c, setC] = useState({ bg: theme.bg, title: theme.title, text: theme.text, accent: theme.accent, accent2: theme.accent2 });
  const row = (k, l) => <label key={k} className="pp-fmt-row">{l}<input type="color" value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })} aria-label={l} /></label>;
  return (
    <Shell title="Customize Colors" width={420} onCancel={onCancel} onOk={() => onOk(c)} okLabel="Save"
      extra={<button type="button" className="btn btn-secondary btn-sm" onClick={onReset}>Reset</button>}>
      <div className="pp-dlg-col">
        {row('bg', 'Background')}{row('title', 'Title text')}{row('text', 'Body text')}{row('accent', 'Accent 1')}{row('accent2', 'Accent 2')}
        <div className="pp-cc-sample" style={{ background: c.bg }}>
          <strong style={{ color: c.title }}>Title</strong><span style={{ color: c.text }}>Body text</span>
          <span className="pp-cc-bars"><i style={{ background: c.accent }} /><i style={{ background: c.accent2 }} /></span>
        </div>
      </div>
    </Shell>
  );
}
export function CustomFontsDialog({ theme, onOk, onCancel }) {
  const [h, setH] = useState(theme.heading);
  const [b, setB] = useState(theme.body);
  return (
    <Shell title="Customize Fonts" width={420} onCancel={onCancel} onOk={() => onOk({ heading: h, body: b })} okLabel="Save">
      <div className="pp-dlg-col">
        <label className="wd-dlg-field">Heading font<select value={h} onChange={(e) => setH(e.target.value)}>{[...new Set([h, ...FONT_NAMES])].map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
        <label className="wd-dlg-field">Body font<select value={b} onChange={(e) => setB(e.target.value)}>{[...new Set([b, ...FONT_NAMES])].map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
        <div className="pp-cc-sample"><strong style={{ fontFamily: `'${h}'` }}>Heading</strong><span style={{ fontFamily: `'${b}'` }}>Body text body text body text.</span></div>
      </div>
    </Shell>
  );
}

// Animations tab pieces for the slide editor: effect tiles and gallery, the Animation Pane, number boxes.
import { useEffect, useState } from 'react';
import { Star, Route, Ban, X, Play, ArrowUp, ArrowDown, Trash2, Clock, MousePointerClick } from 'lucide-react';
import { keep } from '../editor/ribbon';
import { EFFECTS, CLASSES, STARTS, effectName, buildSequence, triggerMap } from './anim';
import { GEOMS, shapeText } from './deck';

const COLOR = { entr: '#2e9f4a', emph: '#d99a00', exit: '#d13438', path: '#2b79d0' };

/** The class icon: a green (entrance), gold (emphasis) or red (exit) star, or a blue path. */
export function AnimIcon({ cls, size = 20 }) {
  const I = cls === 'path' ? Route : Star;
  return <I size={size} color={COLOR[cls]} fill={cls === 'path' ? 'none' : COLOR[cls]} fillOpacity={0.25} strokeWidth={1.7} aria-hidden="true" />;
}

/** One effect tile, as in PowerPoint's gallery. */
export function EffectTile({ cls, effect, active, onPick }) {
  const e = EFFECTS[cls][effect];
  return (
    <button type="button" className={`pp-anim-tile ${active ? 'on' : ''}`} onMouseDown={keep} onClick={() => onPick(cls, effect)} aria-pressed={active} data-tip={`${CLASSES[cls]}: ${e.name}`}>
      <AnimIcon cls={cls} />
      <span>{e.name}</span>
    </button>
  );
}

/** The full gallery: None, then Entrance, Emphasis, Exit and Motion Paths. */
export function EffectGallery({ current, onPick, onNone }) {
  return (
    <div className="pp-anim-gallery">
      {onNone && (
        <>
          <div className="sx-menu-head">None</div>
          <div className="pp-anim-row">
            <button type="button" className={`pp-anim-tile ${!current ? 'on' : ''}`} onMouseDown={keep} onClick={onNone} data-tip="Remove the animation">
              <Ban size={20} color="#888" aria-hidden="true" /><span>None</span>
            </button>
          </div>
        </>
      )}
      {Object.entries(CLASSES).map(([cls, label]) => (
        <div key={cls}>
          <div className="sx-menu-head">{label}</div>
          <div className="pp-anim-row">
            {Object.entries(EFFECTS[cls]).filter(([, e]) => !e.hidden).map(([k]) => (
              <EffectTile key={k} cls={cls} effect={k} active={current?.cls === cls && current?.effect === k} onPick={onPick} />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** A number box (seconds) that commits on Enter or when it loses focus. */
export function SecondsBox({ label, value, onCommit, disabled, min = 0, max = 60 }) {
  const [text, setText] = useState(value == null ? '' : value.toFixed(2));
  useEffect(() => { setText(value == null ? '' : value.toFixed(2)); }, [value]);
  const commit = () => {
    const v = Number(String(text).replace(/[^\d.]/g, ''));
    if (!Number.isFinite(v) || text === '') { setText(value == null ? '' : value.toFixed(2)); return; }
    const c = Math.max(min, Math.min(max, Math.round(v * 100) / 100));
    setText(c.toFixed(2));
    if (c !== value) onCommit(c);
  };
  return (
    <label className="wd-mini pp-secs">{label}
      <input type="number" min={min} max={max} step="0.25" value={text} disabled={disabled} aria-label={`${label} in seconds`}
        onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
    </label>
  );
}

/** A shape's name in the Animation Pane, as PowerPoint names them ("Title 1: Quarterly results"). */
export function shapeLabel(shape, index) {
  const kind = shape.ph === 'title' ? 'Title' : shape.ph === 'subtitle' ? 'Subtitle' : shape.ph === 'body' ? 'Content Placeholder'
    : shape.kind === 'image' ? 'Picture' : shape.kind === 'line' ? 'Straight Connector' : shape.kind === 'text' ? 'TextBox' : GEOMS[shape.geom] || 'Shape';
  const t = shapeText(shape).replace(/\s+/g, ' ').trim();
  return `${kind} ${index + 1}${t ? `: ${t.slice(0, 40)}` : ''}`;
}

/**
 * View → Animation Pane: the slide's animations in play order with their click numbers and a timeline. Click one
 * to select it (and its object); the ribbon's Timing group changes it.
 */
export function AnimationPane({ slide, selected, onSelect, onPlay, onMove, onRemove, onClose }) {
  const groups = buildSequence(slide);
  const index = new Map(slide.shapes.map((s, i) => [s.id, i]));
  // one row per animation (a By Paragraph animation is one row), with its group's timeline
  const rows = [];
  const seen = new Set();
  groups.forEach((g) => g.items.forEach((it) => {
    if (seen.has(it.anim.id)) return;
    seen.add(it.anim.id);
    const last = g.items.filter((x) => x.anim.id === it.anim.id).reduce((m, x) => Math.max(m, x.t0 + x.anim.dur), 0);
    rows.push({ it, num: it.start === 'click' ? g.num : null, span: Math.max(g.end, 0.5), last });
  }));
  // Triggered animations come after the main sequence, under their trigger.
  const tmap = triggerMap(slide);
  [...tmap].forEach(([tid, list]) => {
    const tg = buildSequence(slide, { only: list, allAfter: true });
    const trig = slide.shapes.find((x) => x.id === tid);
    tg.forEach((g) => g.items.forEach((it, k) => { if (!seen.has(it.anim.id)) { seen.add(it.anim.id); rows.push({ it, num: null, span: Math.max(g.end, 0.5), last: it.t0 + it.anim.dur, head: k === 0 ? `Trigger: ${shapeLabel(trig, slide.shapes.indexOf(trig))}` : null }); } }));
  });
  const sel = rows.find((r) => r.it.anim.id === selected);
  return (
    <aside className="pp-anim-pane" aria-label="Animation Pane">
      <div className="wd-comments-head">
        <strong>Animation Pane</strong>
        <button type="button" className="icon-btn sm" onClick={onClose} aria-label="Close Animation Pane"><X size={16} /></button>
      </div>
      <div className="pp-anim-tools">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onPlay(sel ? sel.it.anim.id : null)} disabled={!rows.length}>
          <Play size={13} /> {sel ? 'Play From' : 'Play All'}
        </button>
        <span className="grow" />
        <button type="button" className="icon-btn sm" onClick={() => sel && onRemove(sel.it.anim.id)} disabled={!sel} aria-label="Remove animation" data-tip="Remove (Delete)"><Trash2 size={15} /></button>
        <button type="button" className="icon-btn sm" onClick={() => onMove(-1)} disabled={!sel || rows[0] === sel} aria-label="Move Earlier" data-tip="Move Earlier"><ArrowUp size={15} /></button>
        <button type="button" className="icon-btn sm" onClick={() => onMove(1)} disabled={!sel || rows[rows.length - 1] === sel} aria-label="Move Later" data-tip="Move Later"><ArrowDown size={15} /></button>
      </div>
      {rows.length === 0 ? <p className="wd-comments-empty">No animations on this slide. Select an object, then choose an effect on the Animations tab.</p> : (
        <ul className="pp-anim-list" role="listbox" aria-label="Animations" tabIndex={0}
          onKeyDown={(e) => {
            const i = rows.indexOf(sel);
            if (e.key === 'ArrowDown') { e.preventDefault(); const r = rows[Math.min(rows.length - 1, i + 1)]; if (r) onSelect(r.it.anim); }
            if (e.key === 'ArrowUp') { e.preventDefault(); const r = rows[Math.max(0, i - 1)]; if (r) onSelect(r.it.anim); }
            if ((e.key === 'Delete' || e.key === 'Backspace') && sel) { e.preventDefault(); onRemove(sel.it.anim.id); }
          }}>
          {rows.map(({ it, num, span, last, head }) => {
            const a = it.anim;
            const on = a.id === selected;
            const first = it.t0;
            return (
              <li key={a.id} role="option" aria-selected={on} className={`pp-anim-item ${on ? 'on' : ''}`} onClick={() => onSelect(a)} data-trigger={head || undefined}>
                <span className="pp-anim-num">{num ?? ''}</span>
                <span className="pp-anim-start" aria-label={STARTS[a.start]} data-tip={STARTS[a.start]}>
                  {a.start === 'click' ? <MousePointerClick size={12} /> : a.start === 'after' ? <Clock size={12} /> : null}
                </span>
                <AnimIcon cls={a.cls} size={15} />
                <span className="pp-anim-name">
                  <span>{shapeLabel(it.shape, index.get(it.shape.id) ?? 0)}</span>
                  <small>{CLASSES[a.cls]}: {effectName(a)}{a.seq === 'para' ? ' · by paragraph' : ''}</small>
                </span>
                <span className="pp-anim-bar" aria-hidden="true"><i style={{ left: `${(first / span) * 100}%`, width: `${Math.max(2, ((last - first) / span) * 100)}%`, background: COLOR[a.cls] }} /></span>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}

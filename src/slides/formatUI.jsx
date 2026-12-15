// Format Shape / Format Picture pane and the Selection Pane.
import { useEffect, useState } from 'react';
import { X, Eye, EyeOff, ArrowUp, ArrowDown, ChevronDown, ChevronRight } from 'lucide-react';
import { inches, fromInches, SHADOWS, GLOW_SIZES, SOFT_SIZES, RECOLORS, validFill, defaultName } from './format';
import { GEOMS } from './deck';
import { t } from '../i18n/core';

function Section({ title, open, onToggle, children }) {
  return (
    <section className="pp-fmt-sec">
      <button type="button" className="pp-fmt-head" aria-expanded={open} onClick={onToggle}>{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}{title}</button>
      {open && <div className="pp-fmt-body">{children}</div>}
    </section>
  );
}
/** A number box that commits on Enter or blur. */
function Num({ label, value, onCommit, step = 0.01, min, max, unit }) {
  const [t, setT] = useState(String(value ?? ''));
  useEffect(() => { setT(String(value ?? '')); }, [value]);
  const commit = () => { const v = Number(t); if (t === '' || !Number.isFinite(v)) { setT(String(value ?? '')); return; } const c = Math.max(min ?? -1e9, Math.min(max ?? 1e9, v)); if (c !== value) onCommit(c); setT(String(c)); };
  return (
    <label className="pp-fmt-row">{label}
      <span className="pp-fmt-num"><input type="number" value={t} step={step} min={min} max={max} onChange={(e) => setT(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} aria-label={label} />{unit && <small>{unit}</small>}</span>
    </label>
  );
}
const Color = ({ label, value, onChange }) => <label className="pp-fmt-row">{label}<input type="color" value={/^#[0-9a-f]{6}$/i.test(value || '') ? value : '#000000'} onChange={(e) => onChange(e.target.value)} aria-label={label} /></label>;
const Slider = ({ label, value, min, max, step = 1, onChange, suffix = '%' }) => (
  <label className="pp-fmt-row">{label}
    <span className="pp-fmt-slider"><input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} aria-label={label} /><small>{value}{suffix}</small></span>
  </label>
);

/**
 * Format Shape / Format Picture: Fill & Line, Effects, Size & Position, Text Box and Picture (for pictures).
 * `shape` is the first selected shape; `onPatch(patch | fn)` applies to all selected shapes.
 */
export function FormatPane({ shape: s, themeAccent, onPatch, onClose }) {
  const [open, setOpen] = useState({ fill: true, line: true, effects: false, size: false, text: false, picture: true });
  const tog = (k) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  if (!s) {
    return (
      <aside className="wd-comments pp-side-pane pp-fmt" aria-label={t('Format')}>
        <div className="wd-comments-head"><strong>{t('Format')}</strong><button type="button" className="icon-btn sm" onClick={onClose} aria-label={t('Close Format pane')}><X size={16} /></button></div>
        <p className="wd-comments-empty">{t('Select a shape or picture to format it.')}</p>
      </aside>
    );
  }
  const isPic = s.kind === 'image';
  const isLine = s.kind === 'line';
  const fill = validFill(s.fill);
  const fillKind = fill === 'none' ? 'none' : fill?.type === 'gradient' ? 'gradient' : fill ? 'solid' : s.kind === 'text' || isPic ? 'none' : 'solid';
  const solid = typeof fill === 'string' && fill !== 'none' ? fill : themeAccent;
  const line = s.line && s.line !== 'none' ? s.line : null;
  const fx = s.fx || {};
  const setFx = (patch) => onPatch((x) => ({ ...x, fx: { ...(x.fx || {}), ...patch }, ...(patch.shadow !== undefined ? { shadow: undefined } : {}) }));
  const adj = s.adj || {};
  const setAdj = (patch) => onPatch((x) => ({ ...x, adj: { ...(x.adj || {}), ...patch } }));
  return (
    <aside className="wd-comments pp-side-pane pp-fmt" aria-label={isPic ? t('Format Picture') : t('Format Shape')}>
      <div className="wd-comments-head"><strong>{isPic ? t('Format Picture') : t('Format Shape')}</strong><button type="button" className="icon-btn sm" onClick={onClose} aria-label={t('Close Format pane')}><X size={16} /></button></div>
      {!isLine && (
        <Section title={t('Fill')} open={open.fill} onToggle={() => tog('fill')}>
          {[['none', 'No fill'], ['solid', 'Solid fill'], ['gradient', 'Gradient fill']].map(([k, l]) => (
            <label key={k} className="wd-dlg-check"><input type="radio" name="pp-fill" checked={fillKind === k} onChange={() => onPatch({ fill: k === 'none' ? 'none' : k === 'solid' ? solid : { type: 'gradient', c1: solid, c2: '#FFFFFF', angle: 180 } })} /> {t(l)}</label>
          ))}
          {fillKind === 'solid' && <Color label={t('Color')} value={solid} onChange={(c) => onPatch({ fill: c })} />}
          {fillKind === 'gradient' && (
            <>
              <Color label={t('From')} value={fill.c1} onChange={(c) => onPatch({ fill: { ...fill, c1: c } })} />
              <Color label={t('To')} value={fill.c2} onChange={(c) => onPatch({ fill: { ...fill, c2: c } })} />
              <Slider label={t('Angle')} value={fill.angle} min={0} max={359} suffix="°" onChange={(v) => onPatch({ fill: { ...fill, angle: v } })} />
            </>
          )}
          <Slider label={t('Transparency')} value={Math.round((1 - (s.alpha ?? 1)) * 100)} min={0} max={100} onChange={(v) => onPatch({ alpha: v ? 1 - v / 100 : undefined })} />
        </Section>
      )}
      <Section title={t('Line')} open={open.line} onToggle={() => tog('line')}>
        {!isLine && [['none', 'No line'], ['solid', 'Solid line']].map(([k, l]) => (
          <label key={k} className="wd-dlg-check"><input type="radio" name="pp-line" checked={(k === 'none') === !line} onChange={() => onPatch({ line: k === 'none' ? 'none' : { color: '#000000', w: 1 } })} /> {t(l)}</label>
        ))}
        {(line || isLine) && (
          <>
            <Color label={t('Color')} value={line?.color} onChange={(c) => onPatch((x) => ({ ...x, line: { w: 1, ...(x.line && x.line !== 'none' ? x.line : {}), color: c } }))} />
            <Num label={t('Width')} value={line?.w ?? 1} min={0.25} max={50} step={0.25} unit="pt" onCommit={(v) => onPatch((x) => ({ ...x, line: { color: '#000000', ...(x.line && x.line !== 'none' ? x.line : {}), w: v } }))} />
            <label className="pp-fmt-row">{t('Dash type')}
              <select value={line?.dash || 'solid'} onChange={(e) => onPatch((x) => ({ ...x, line: { color: '#000000', w: 1, ...(x.line && x.line !== 'none' ? x.line : {}), dash: e.target.value } }))}>
                <option value="solid">{t('Solid')}</option><option value="dash">{t('Dash')}</option><option value="dot">{t('Round Dot')}</option>
              </select>
            </label>
          </>
        )}
        {isLine && (
          <label className="pp-fmt-row">{t('Arrows')}
            <select value={s.arrow || (s.geom === 'arrow' ? 'end' : 'none')} onChange={(e) => onPatch((x) => ({ ...x, geom: 'line', arrow: e.target.value === 'none' ? undefined : e.target.value }))}>
              <option value="none">{t('None')}</option><option value="end">{t('End arrow')}</option><option value="start">{t('Start arrow')}</option><option value="both">{t('Both ends')}</option>
            </select>
          </label>
        )}
      </Section>
      <Section title={t('Effects')} open={open.effects} onToggle={() => tog('effects')}>
        <label className="pp-fmt-row">{t('Shadow')}
          <select value={fx.shadow || (s.shadow ? 'outer' : '')} onChange={(e) => setFx({ shadow: e.target.value || null })}>
            <option value="">{t('No Shadow')}</option>{Object.entries(SHADOWS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
          </select>
        </label>
        <label className="pp-fmt-row">{t('Glow')}
          <select value={fx.glow?.size || ''} onChange={(e) => setFx({ glow: e.target.value ? { color: fx.glow?.color || '#FFC000', size: Number(e.target.value) } : null })}>
            <option value="">{t('No Glow')}</option>{GLOW_SIZES.map((g) => <option key={g} value={g}>{t('{w} pt', { w: g })}</option>)}
          </select>
        </label>
        {fx.glow && <Color label={t('Glow color')} value={fx.glow.color} onChange={(c) => setFx({ glow: { ...fx.glow, color: c } })} />}
        <label className="pp-fmt-row">{t('Soft edges')}
          <select value={fx.soft || 0} onChange={(e) => setFx({ soft: Number(e.target.value) || null })}>
            {SOFT_SIZES.map((v) => <option key={v} value={v}>{v ? t('{w} pt', { w: v }) : t('No Soft Edges')}</option>)}
          </select>
        </label>
        <label className="wd-dlg-check"><input type="checkbox" checked={!!fx.reflect} onChange={(e) => setFx({ reflect: e.target.checked || null })} /> {t('Reflection')}</label>
      </Section>
      <Section title={t('Size & Position')} open={open.size} onToggle={() => tog('size')}>
        <Num label={t('Height')} value={inches(s.h)} min={0.01} max={60} unit="in" onCommit={(v) => onPatch((x) => (x.lockRatio ? { ...x, h: fromInches(v), w: Math.round((fromInches(v) * x.w) / Math.max(1, x.h)) } : { ...x, h: fromInches(v) }))} />
        <Num label={t('Width')} value={inches(s.w)} min={0.01} max={60} unit="in" onCommit={(v) => onPatch((x) => (x.lockRatio ? { ...x, w: fromInches(v), h: Math.round((fromInches(v) * x.h) / Math.max(1, x.w)) } : { ...x, w: fromInches(v) }))} />
        <Num label={t('Rotation')} value={s.rot || 0} min={-360} max={360} step={1} unit="°" onCommit={(v) => onPatch({ rot: ((Math.round(v) % 360) + 360) % 360 })} />
        <label className="wd-dlg-check"><input type="checkbox" checked={!!s.lockRatio || isPic} disabled={isPic} onChange={(e) => onPatch({ lockRatio: e.target.checked || undefined })} /> {t('Lock aspect ratio')}</label>
        <Num label={t('Horizontal position')} value={inches(s.x)} min={-60} max={60} unit="in" onCommit={(v) => onPatch({ x: fromInches(v) })} />
        <Num label={t('Vertical position')} value={inches(s.y)} min={-60} max={60} unit="in" onCommit={(v) => onPatch({ y: fromInches(v) })} />
      </Section>
      {(s.kind === 'text' || s.kind === 'shape') && (
        <Section title={t('Text Box')} open={open.text} onToggle={() => tog('text')}>
          <label className="pp-fmt-row">{t('Vertical alignment')}
            <select value={s.text?.valign || (s.kind === 'shape' ? 'middle' : 'top')} onChange={(e) => onPatch((x) => ({ ...x, text: { ...(x.text || {}), valign: e.target.value } }))}>
              <option value="top">{t('Top')}</option><option value="middle">{t('Middle')}</option><option value="bottom">{t('Bottom')}</option>
            </select>
          </label>
          <Num label={t('Left/right margin')} value={inches(s.text?.padX ?? 9.6)} min={0} max={5} unit="in" onCommit={(v) => onPatch((x) => ({ ...x, text: { ...(x.text || {}), padX: fromInches(v) } }))} />
          <Num label={t('Top/bottom margin')} value={inches(s.text?.padY ?? 4.8)} min={0} max={5} unit="in" onCommit={(v) => onPatch((x) => ({ ...x, text: { ...(x.text || {}), padY: fromInches(v) } }))} />
          <label className="wd-dlg-check"><input type="checkbox" checked={s.text?.wrap !== false} onChange={(e) => onPatch((x) => ({ ...x, text: { ...(x.text || {}), wrap: e.target.checked ? undefined : false } }))} /> {t('Wrap text in shape')}</label>
        </Section>
      )}
      {isPic && (
        <Section title={t('Picture')} open={open.picture} onToggle={() => tog('picture')}>
          <Slider label={t('Brightness')} value={adj.bright || 0} min={-40} max={40} onChange={(v) => setAdj({ bright: v || undefined })} />
          <Slider label={t('Contrast')} value={adj.contrast || 0} min={-40} max={40} onChange={(v) => setAdj({ contrast: v || undefined })} />
          <Slider label={t('Saturation')} value={Math.round((adj.sat ?? 1) * 100)} min={0} max={200} onChange={(v) => setAdj({ sat: v === 100 ? undefined : v / 100 })} />
          <label className="pp-fmt-row">{t('Recolor')}
            <select value={adj.recolor || ''} onChange={(e) => setAdj({ recolor: e.target.value || undefined })}>
              <option value="">{t('No Recolor')}</option>{Object.entries(RECOLORS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}
            </select>
          </label>
          <Slider label={t('Transparency')} value={Math.round((1 - (s.alpha ?? 1)) * 100)} min={0} max={100} onChange={(v) => onPatch({ alpha: v ? 1 - v / 100 : undefined })} />
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => onPatch((x) => { const n = { ...x }; delete n.adj; delete n.alpha; return n; })}>{t('Reset')}</button>
        </Section>
      )}
    </aside>
  );
}

/** Selection Pane: every object on the slide (front first), show/hide, rename, reorder. */
export function SelectionPane({ shapes, selected, onSelect, onToggle, onRename, onMove, onShowAll, onClose }) {
  const [editing, setEditing] = useState(null);
  const list = shapes.map((s, i) => ({ s, i, name: defaultName(s, i, GEOMS) })).reverse();
  const sel = list.find((x) => selected.includes(x.s.id));
  return (
    <aside className="wd-comments pp-side-pane" aria-label={t('Selection')}>
      <div className="wd-comments-head"><strong>{t('Selection')}</strong><button type="button" className="icon-btn sm" onClick={onClose} aria-label={t('Close Selection pane')}><X size={16} /></button></div>
      <div className="pp-anim-tools">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onShowAll(true)}>{t('Show All')}</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onShowAll(false)}>{t('Hide All')}</button>
        <span className="grow" />
        <button type="button" className="icon-btn sm" disabled={!sel || sel === list[0]} onClick={() => onMove(sel.s.id, 1)} aria-label={t('Bring Forward')} data-tip={t('Bring Forward')}><ArrowUp size={15} /></button>
        <button type="button" className="icon-btn sm" disabled={!sel || sel === list[list.length - 1]} onClick={() => onMove(sel.s.id, -1)} aria-label={t('Send Backward')} data-tip={t('Send Backward')}><ArrowDown size={15} /></button>
      </div>
      {list.length === 0 && <p className="wd-comments-empty">{t('There are no objects on this slide.')}</p>}
      <ul className="pp-sel-list" aria-label={t('Objects on this slide')}>
        {list.map(({ s, name }) => (
          <li key={s.id} className={`pp-sel-item ${selected.includes(s.id) ? 'on' : ''} ${s.hidden ? 'hidden-obj' : ''}`}>
            {editing === s.id ? (
              <input className="input" autoFocus defaultValue={name} aria-label={t('Object name')}
                onBlur={(e) => { setEditing(null); if (e.target.value.trim() && e.target.value !== name) onRename(s.id, e.target.value.trim()); }}
                onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(null); } }} />
            ) : (
              <button type="button" className="pp-sel-name" onClick={(e) => onSelect(s.id, e.shiftKey || e.ctrlKey)} onDoubleClick={() => setEditing(s.id)} title={t('Double-click to rename')}>
                {name}{s.group ? <small> {t('· group')}</small> : null}
              </button>
            )}
            <button type="button" className="icon-btn sm" onClick={() => onToggle(s.id)} aria-label={s.hidden ? t('Show {name}', { name }) : t('Hide {name}', { name })} aria-pressed={!s.hidden}>{s.hidden ? <EyeOff size={14} /> : <Eye size={14} />}</button>
          </li>
        ))}
      </ul>
    </aside>
  );
}

/** Height / Width boxes for the ribbon Size group (inches). */
export const SizeBox = ({ label, value, onCommit }) => <Num label={label} value={value} min={0.01} max={60} unit="in" onCommit={onCommit} />;

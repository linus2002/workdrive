// Layout tab pieces for the document editor: the spin boxes for Indent / Spacing, and the Page Setup, Paragraph and
// Columns dialogs, plus the Selection Pane that lists the pictures on the page.
import { useEffect, useState } from 'react';
import { ChevronUp, ChevronDown, Eye, EyeOff, X } from 'lucide-react';
import { Shell } from './insertTools';
import { PAGE_SIZES, MARGINS, pageInches, marginsOf } from './richText';

export const CM = 2.54;
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

/** A number box with up / down arrows (Word's Indent and Spacing boxes). Commits on arrows, Enter and leaving the box. */
export function Spin({ label, icon: Icon, value, unit, step, min, max, onCommit, width = 66 }) {
  const show = (v) => `${round(v, unit === 'cm' ? 2 : 1)} ${unit}`;
  const [text, setText] = useState(show(value));
  const [editing, setEditing] = useState(false);
  useEffect(() => { if (!editing) setText(show(value)); }, [value, editing]); // eslint-disable-line react-hooks/exhaustive-deps
  const clamp = (v) => Math.min(max, Math.max(min, round(v, 2)));
  const commit = (v) => { const n = clamp(v); setText(show(n)); onCommit(n); };
  const parse = () => { const n = parseFloat(String(text).replace(',', '.')); return Number.isFinite(n) ? n : value; };
  const name = String(label).replace(/:\s*$/, ''); // the visible caption may end in a colon; the accessible name doesn't
  return (
    <label className="wd-spin">
      {Icon && <Icon size={15} aria-hidden="true" />}
      <span className="wd-spin-label">{label}</span>
      <span className="wd-spin-box" style={{ width }}>
        <input value={text} aria-label={`${name} (${unit})`} onFocus={(e) => { setEditing(true); e.target.select(); }}
          onBlur={() => { setEditing(false); if (parse() !== value) commit(parse()); }}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); commit(parse()); e.currentTarget.blur(); }
            if (e.key === 'ArrowUp') { e.preventDefault(); commit(parse() + step); }
            if (e.key === 'ArrowDown') { e.preventDefault(); commit(parse() - step); }
            if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setText(show(value)); e.currentTarget.blur(); }
          }} />
        <span className="wd-spin-arrows">
          <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => commit(value + step)} aria-label={`Increase ${name}`}><ChevronUp size={10} /></button>
          <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => commit(value - step)} aria-label={`Decrease ${name}`}><ChevronDown size={10} /></button>
        </span>
      </span>
    </label>
  );
}

const cmField = (label, value, set, max = 12.7) => (
  <label className="wd-dlg-field">{label}
    <input className="input" type="number" step="any" min="0" max={max} value={value} onChange={(e) => set(e.target.value)} />
  </label>
);

/** Page Setup (the Page Setup group's launcher, and Margins → Custom Margins…): margins, orientation and paper size. */
export function PageSetupDialog({ setup, onOk, onCancel }) {
  const m = marginsOf(setup);
  const [mar, setMar] = useState(m.map((x) => String(round(x * CM))));
  const [orient, setOrient] = useState(setup.orient);
  const [size, setSize] = useState(setup.size);
  const base = setup.size === 'custom' ? setup.sizeCustom : PAGE_SIZES[setup.size] || PAGE_SIZES.letter;
  const [w, setW] = useState(String(round(base.w * CM)));
  const [h, setH] = useState(String(round(base.h * CM)));
  const nums = [...mar, w, h].map(Number);
  const pw = (size === 'custom' ? Number(w) / CM : (PAGE_SIZES[size] || PAGE_SIZES.letter).w);
  const ph = (size === 'custom' ? Number(h) / CM : (PAGE_SIZES[size] || PAGE_SIZES.letter).h);
  const [pageW, pageH] = orient === 'landscape' ? [ph, pw] : [pw, ph];
  const ins = mar.map((x) => Number(x) / CM);
  const fits = pageW - ins[1] - ins[3] >= 1 && pageH - ins[0] - ins[2] >= 1;
  const ok = nums.every((n) => Number.isFinite(n) && n >= 0) && Number(w) >= 2.54 && Number(h) >= 2.54 && fits;
  const setM = (i) => (v) => setMar(mar.map((x, j) => (j === i ? v : x)));
  const save = () => {
    const custom = ins.map((x) => round(x, 3));
    const preset = Object.entries(MARGINS).find(([, p]) => p.m.every((x, i) => Math.abs(x - custom[i]) < 0.005))?.[0];
    onOk({
      orient, size,
      ...(size === 'custom' ? { sizeCustom: { w: round(Number(w) / CM, 3), h: round(Number(h) / CM, 3) } } : {}),
      ...(preset ? { margins: preset } : { margins: 'custom', marginsCustom: custom }),
    });
  };
  return (
    <Shell title="Page Setup" width={460} onCancel={onCancel} onOk={save} okDisabled={!ok}>
      <div className="wd-dlg-section">Margins (cm)</div>
      <div className="wd-dlg-grid">
        {cmField('Top', mar[0], setM(0))}{cmField('Bottom', mar[2], setM(2))}
        {cmField('Left', mar[3], setM(3))}{cmField('Right', mar[1], setM(1))}
      </div>
      <div className="wd-dlg-section">Orientation</div>
      <div className="wd-seg" role="radiogroup" aria-label="Orientation">
        {[['portrait', 'Portrait'], ['landscape', 'Landscape']].map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={orient === k} className={orient === k ? 'on' : ''} onClick={() => setOrient(k)}>{l}</button>
        ))}
      </div>
      <div className="wd-dlg-section">Paper</div>
      <label className="wd-dlg-field">Paper size
        <select className="input" value={size} onChange={(e) => setSize(e.target.value)}>
          {Object.entries(PAGE_SIZES).map(([k, p]) => <option key={k} value={k}>{p.label} ({p.detail})</option>)}
          <option value="custom">Custom size</option>
        </select>
      </label>
      {size === 'custom' && <div className="wd-dlg-grid">{cmField('Width (cm)', w, setW, 55.8)}{cmField('Height (cm)', h, setH, 55.8)}</div>}
      {!fits && <p className="wd-dlg-note warn">The margins leave too little room on the page.</p>}
      <div className="wd-page-preview" aria-hidden="true">
        <span style={{ aspectRatio: `${pageW} / ${pageH}`, padding: ins.map((x, i) => `${(x / (i % 2 ? pageW : pageH)) * 100}%`).join(' ') }}><i /></span>
      </div>
    </Shell>
  );
}

/** Paragraph (the Paragraph group's launcher): alignment, indents, spacing and line spacing for the selected paragraphs. */
export function ParagraphDialog({ values, onOk, onCancel }) {
  const [v, setV] = useState({
    align: values.align || 'left', left: String(round(values.indentL)), right: String(round(values.indentR)),
    special: values.firstLine > 0.001 ? 'first' : values.firstLine < -0.001 ? 'hanging' : 'none', by: String(round(Math.abs(values.firstLine) || 1.27)),
    before: String(values.before), after: String(values.after), line: values.lineHeight || '',
  });
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const save = () => onOk({
    align: v.align, indentL: Number(v.left) || 0, indentR: Number(v.right) || 0,
    firstLine: v.special === 'none' ? 0 : (v.special === 'first' ? 1 : -1) * (Number(v.by) || 0),
    before: Number(v.before) || 0, after: Number(v.after) || 0, lineHeight: v.line,
  });
  return (
    <Shell title="Paragraph" width={460} onCancel={onCancel} onOk={save}>
      <div className="wd-dlg-section">General</div>
      <label className="wd-dlg-field">Alignment
        <select className="input" value={v.align} onChange={set('align')}><option value="left">Left</option><option value="center">Centered</option><option value="right">Right</option><option value="justify">Justified</option></select>
      </label>
      <div className="wd-dlg-section">Indentation (cm)</div>
      <div className="wd-dlg-grid">
        <label className="wd-dlg-field">Left<input className="input" type="number" step="any" min="-5" max="20" value={v.left} onChange={set('left')} /></label>
        <label className="wd-dlg-field">Right<input className="input" type="number" step="any" min="-5" max="20" value={v.right} onChange={set('right')} /></label>
        <label className="wd-dlg-field">Special
          <select className="input" value={v.special} onChange={set('special')}><option value="none">(none)</option><option value="first">First line</option><option value="hanging">Hanging</option></select>
        </label>
        <label className="wd-dlg-field">By<input className="input" type="number" step="any" min="0" max="10" value={v.by} disabled={v.special === 'none'} onChange={set('by')} /></label>
      </div>
      <div className="wd-dlg-section">Spacing</div>
      <div className="wd-dlg-grid">
        <label className="wd-dlg-field">Before (pt)<input className="input" type="number" step="any" min="0" max="1584" value={v.before} onChange={set('before')} /></label>
        <label className="wd-dlg-field">After (pt)<input className="input" type="number" step="any" min="0" max="1584" value={v.after} onChange={set('after')} /></label>
        <label className="wd-dlg-field">Line spacing
          <select className="input" value={v.line} onChange={set('line')}>
            <option value="">(as in the style)</option><option value="1">Single</option><option value="1.15">1.15</option><option value="1.5">1.5 lines</option><option value="2">Double</option><option value="2.5">2.5</option><option value="3">Triple</option>
          </select>
        </label>
      </div>
    </Shell>
  );
}

/** Columns → More Columns… */
export function ColumnsDialog({ columns, onOk, onCancel }) {
  const [n, setN] = useState(columns.n);
  const [gap, setGap] = useState(String(round(columns.gap * CM)));
  const [line, setLine] = useState(columns.line);
  return (
    <Shell title="Columns" width={420} onCancel={onCancel} onOk={() => onOk({ n, gap: Math.max(0, Number(gap) || 0) / CM, line: n > 1 && line })}>
      <div className="wd-dlg-section">Presets</div>
      <div className="wd-col-presets">
        {[1, 2, 3].map((k) => (
          <button key={k} type="button" className={`wd-col-preset ${n === k ? 'on' : ''}`} onClick={() => setN(k)} aria-pressed={n === k}>
            <span className="wd-col-icon">{Array.from({ length: k }, (_, i) => <i key={i} />)}</span>{['One', 'Two', 'Three'][k - 1]}
          </button>
        ))}
      </div>
      <div className="wd-dlg-grid">
        <label className="wd-dlg-field">Number of columns<input className="input" type="number" min="1" max="4" value={n} onChange={(e) => setN(Math.min(4, Math.max(1, Math.round(Number(e.target.value) || 1))))} /></label>
        <label className="wd-dlg-field">Spacing (cm)<input className="input" type="number" step="any" min="0" max="7.6" value={gap} disabled={n < 2} onChange={(e) => setGap(e.target.value)} /></label>
      </div>
      <label className="wd-dlg-check"><input type="checkbox" checked={line} disabled={n < 2} onChange={(e) => setLine(e.target.checked)} /> Line between</label>
      <p className="wd-dlg-note">Applies to the whole document.</p>
    </Shell>
  );
}

/** Selection Pane: the pictures on the page, to select (even ones behind text) or hide while editing. */
export function SelectionPane({ items, selected, onSelect, onToggle, onClose }) {
  return (
    <aside className="wd-comments wd-selpane" aria-label="Selection">
      <div className="wd-comments-head">
        <strong>Selection</strong>
        <button type="button" className="icon-btn sm" onClick={onClose} aria-label="Close selection pane"><X size={16} /></button>
      </div>
      {items.length === 0 && <p className="wd-comments-empty">There are no pictures, shapes or charts on this page.</p>}
      {items.map((it) => (
        <div key={it.i} className={`wd-sel-item ${selected === it.el ? 'on' : ''} ${it.hidden ? 'off' : ''}`}>
          <button type="button" className="wd-sel-name" onClick={() => onSelect(it.el)}>{it.name}</button>
          <span className="wd-sel-wrap">{it.wrap}</span>
          <button type="button" className="icon-btn sm" onClick={() => onToggle(it.el)} aria-label={it.hidden ? `Show ${it.name}` : `Hide ${it.name}`} data-tip={it.hidden ? 'Show' : 'Hide'}>
            {it.hidden ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
      ))}
    </aside>
  );
}

export { pageInches };

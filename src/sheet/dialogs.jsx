// Dialogs for the spreadsheet editor: Format Cells, PivotTable, comments, Paste Special and Symbol.
import { useState, useRef } from 'react';
import { useDialogFocus } from '../utils/useDialogFocus';
import { NUMBER_FORMATS, display, CURRENCY_SYMBOLS, rememberCurrency } from './format';
import { PIVOT_AGGS, DEFAULT_FONT, DEFAULT_SIZE } from './workbook';
import { SYMBOLS } from './objects';
import { THEME_ROWS, STANDARD } from '../editor/ribbon';
import { t } from '../i18n/core';

/** Excel’s “Outline” border preset (the catalog’s plain “Outline” is the document outline). */
const presetLabel = (l) => (l !== 'Outline' ? t(l) : t('Outline (border preset)') === 'Outline (border preset)' ? l : t('Outline (border preset)'));
/** “Comment” the noun (the catalog’s plain “Comment” is the verb). */
const commentNoun = () => (t('Comment (noun)') === 'Comment (noun)' ? 'Comment' : t('Comment (noun)'));

const FONTS = ['Aptos Narrow', 'Aptos', 'Arial', 'Calibri', 'Cambria', 'Candara', 'Consolas', 'Courier New', 'Georgia', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana'];

/** Shared frame: dimmed backdrop, title, body, Cancel / OK. Escape cancels. */
function Shell({ title, width, children, onCancel, onOk, okLabel = t('OK'), extra }) {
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
          <button type="button" className="btn btn-secondary btn-sm" onClick={onCancel}>{onOk ? t('Cancel') : t('Close')}</button>
          {onOk && <button type="submit" className="btn btn-primary btn-sm">{okLabel}</button>}
        </div>
      </form>
    </div>
  );
}

function Swatches({ value, onPick, none }) {
  return (
    <div className="sx-fc-swatches">
      {none && <button type="button" className={`wd-color none ${!value ? 'on' : ''}`} onClick={() => onPick(undefined)} aria-label={none} data-tip={none} />}
      {[...THEME_ROWS.flat(), ...STANDARD].map((c, i) => (
        <button key={`${c}${i}`} type="button" className={`wd-color ${value?.toUpperCase() === `#${c}` ? 'on' : ''}`} style={{ background: `#${c}` }} onClick={() => onPick(`#${c}`)} aria-label={`#${c}`} />
      ))}
    </div>
  );
}

const BORDER_KINDS = [['none', 'None'], ['outside', 'Outline'], ['all', 'All'], ['inside', 'Inside'], ['bottom', 'Bottom'], ['top', 'Top'], ['left', 'Left'], ['right', 'Right']];
const BORDER_STYLES = [['thin', 'Thin'], ['medium', 'Medium'], ['thick', 'Thick'], ['double', 'Double'], ['dashed', 'Dashed'], ['dotted', 'Dotted']];

/**
 * Format Cells (Ctrl+1): Number, Alignment, Font, Border and Fill, starting from the active cell's format.
 * onOk({ patch, border }) — `patch` for patchFmt, `border` ({ kind, style }) to apply across the selection, if chosen.
 */
export function FormatCellsDialog({ fmt, value, onOk, onCancel, initialTab = 'number' }) {
  const [tab, setTab] = useState(initialTab);
  const [f, setF] = useState({ ...fmt });
  const [border, setBorder] = useState({ kind: null, style: 'thin' });
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const nfKey = f.nf === 'comma' ? 'number' : f.nf || 'general';
  const nfDef = NUMBER_FORMATS.find((x) => x.key === nfKey) || NUMBER_FORMATS[0];
  const sample = typeof value === 'number' ? display(value, { ...f, nf: nfKey === 'general' ? undefined : nfKey }).text : t(nfDef.sample);
  const ok = () => {
    const keys = ['nf', 'dp', 'sep', 'sym', 'code', 'ha', 'va', 'wrap', 'indent', 'rot', 'font', 'size', 'b', 'i', 'u', 's', 'color', 'fill', 'unlocked', 'hideFx'];
    const patch = {};
    for (const k of keys) if (f[k] !== fmt[k]) patch[k] = f[k] === '' ? undefined : f[k];
    if ('nf' in patch && patch.nf === 'general') patch.nf = undefined;
    if ('sym' in patch) { if (patch.sym) rememberCurrency(patch.sym); if (patch.sym === '$') patch.sym = undefined; }
    if ('nf' in patch && !['currency', 'accounting'].includes(patch.nf || '')) patch.sym = undefined;
    if ((patch.nf ?? f.nf) !== 'custom') patch.code = undefined;
    else if (!String(f.code || '').trim()) { patch.nf = undefined; patch.code = undefined; } // no code: General
    if ('font' in patch && patch.font === DEFAULT_FONT) patch.font = undefined;
    if ('size' in patch && Number(patch.size) === DEFAULT_SIZE) patch.size = undefined;
    onOk({ patch, border: border.kind ? border : null });
  };
  const tabs = [['number', t('Number')], ['align', t('Alignment')], ['font', t('Font')], ['border', t('Border')], ['fill', t('Fill')], ['protect', t('Protection')]];
  return (
    <Shell title={t('Format Cells')} width={500} onCancel={onCancel} onOk={ok}>
      <div className="sx-fc-tabs" role="tablist">
        {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      <div className="sx-fc-body">
        {tab === 'number' && (
          <div className="sx-fc-number">
            <div className="sx-fc-list" role="listbox" aria-label={t('Category')}>
              {NUMBER_FORMATS.map((x) => (
                <button key={x.key} type="button" role="option" aria-selected={nfKey === x.key} className={nfKey === x.key ? 'on' : ''}
                  onClick={() => setF((y) => ({ ...y, nf: x.key, dp: x.dp ?? undefined }))}>{t(x.label)}</button>
              ))}
            </div>
            <div className="sx-fc-col">
              <div className="sx-fc-sample"><span>{t('Sample')}</span><strong>{sample || ' '}</strong></div>
              {nfDef.dp != null && (
                <label className="sx-field">{t('Decimal places')}
                  <input className="input" type="number" min="0" max="15" value={f.dp ?? nfDef.dp} onChange={(e) => set('dp', Math.max(0, Math.min(15, Number(e.target.value) || 0)))} />
                </label>
              )}
              {(nfKey === 'currency' || nfKey === 'accounting') && (
                <label className="sx-field">{t('Symbol')}
                  <select className="select" value={f.sym || '$'} onChange={(e) => set('sym', e.target.value)}>
                    {CURRENCY_SYMBOLS.map((c) => <option key={c} value={c}>{c === '₱' ? t('₱ Philippine peso') : c === '$' ? t('$ US dollar') : c === '€' ? t('€ Euro') : c === '£' ? t('£ Pound') : t('¥ Yen')}</option>)}
                  </select>
                </label>
              )}
              {nfKey === 'custom' && (
                <label className="sx-field">{t('Type')}
                  <input className="input" value={f.code || ''} placeholder="dd/mm/yyyy" onChange={(e) => set('code', e.target.value)} list="sx-custom-codes" />
                  <datalist id="sx-custom-codes">{['dd/mm/yyyy', 'yyyy-mm-dd', 'd-mmm-yy', 'mmm-yy', 'dddd, d mmmm yyyy', '[h]:mm', '[h]:mm:ss', 'h:mm AM/PM', '#,##0;[Red](#,##0)', '#,##0.00;[Red](#,##0.00)', '0,,"M"', '#,##0,"K"', '0.0%', '"₱"#,##0.00;[Red]-"₱"#,##0.00', '@'].map((c) => <option key={c} value={c} />)}</datalist>
                </label>
              )}
              {nfKey === 'number' && <label className="sx-check"><input type="checkbox" checked={!!f.sep} onChange={(e) => set('sep', e.target.checked || undefined)} /> {t('Use 1000 Separator (,)')}</label>}
              <p className="sx-fc-hint">{nfDef.label === 'General' ? t('General format cells have no specific number format.') : t('Example: {sample}', { sample: t(nfDef.sample) })}</p>
            </div>
          </div>
        )}
        {tab === 'align' && (
          <div className="sx-fc-grid2">
            <label className="sx-field">{t('Horizontal')}
              <select className="select" value={f.ha || ''} onChange={(e) => set('ha', e.target.value || undefined)}>
                <option value="">{t('General')}</option><option value="left">{t('Left')}</option><option value="center">{t('Center')}</option><option value="right">{t('Right')}</option>
              </select>
            </label>
            <label className="sx-field">{t('Vertical')}
              <select className="select" value={f.va || ''} onChange={(e) => set('va', e.target.value || undefined)}>
                <option value="top">{t('Top')}</option><option value="middle">{t('Center')}</option><option value="">{t('Bottom')}</option>
              </select>
            </label>
            <label className="sx-field">{t('Indent')}
              <input className="input" type="number" min="0" max="15" value={f.indent || 0} onChange={(e) => set('indent', Math.max(0, Math.min(15, Number(e.target.value) || 0)) || undefined)} />
            </label>
            <label className="sx-field">{t('Orientation (degrees)')}
              <input className="input" type="number" min="-90" max="90" value={f.rot || 0} onChange={(e) => set('rot', Math.max(-90, Math.min(90, Number(e.target.value) || 0)) || undefined)} />
            </label>
            <label className="sx-check"><input type="checkbox" checked={!!f.wrap} onChange={(e) => set('wrap', e.target.checked || undefined)} /> {t('Wrap text')}</label>
          </div>
        )}
        {tab === 'font' && (
          <div className="sx-fc-grid2">
            <label className="sx-field">{t('Font')}
              <select className="select" value={f.font || DEFAULT_FONT} onChange={(e) => set('font', e.target.value)}>{FONTS.map((x) => <option key={x}>{x}</option>)}</select>
            </label>
            <label className="sx-field">{t('Size')}
              <input className="input" type="number" min="1" max="409" value={f.size || DEFAULT_SIZE} onChange={(e) => set('size', Math.max(1, Math.min(409, Number(e.target.value) || DEFAULT_SIZE)))} />
            </label>
            <div className="sx-fc-checks">
              <label className="sx-check"><input type="checkbox" checked={!!f.b} onChange={(e) => set('b', e.target.checked || undefined)} /> {t('Bold')}</label>
              <label className="sx-check"><input type="checkbox" checked={!!f.i} onChange={(e) => set('i', e.target.checked || undefined)} /> {t('Italic')}</label>
              <label className="sx-check"><input type="checkbox" checked={!!f.u} onChange={(e) => set('u', e.target.checked || undefined)} /> {t('Underline')}</label>
              <label className="sx-check"><input type="checkbox" checked={!!f.s} onChange={(e) => set('s', e.target.checked || undefined)} /> {t('Strikethrough')}</label>
            </div>
            <div className="sx-fc-full"><div className="sx-fc-label">{t('Color')}</div><Swatches value={f.color} onPick={(c) => set('color', c === '#000000' ? undefined : c)} none={t('Automatic')} /></div>
            <div className="sx-fc-full sx-fc-preview" style={{ fontFamily: `'${f.font || DEFAULT_FONT}', Calibri, sans-serif`, fontSize: `${Math.min(28, f.size || DEFAULT_SIZE)}pt`, fontWeight: f.b ? 700 : 400, fontStyle: f.i ? 'italic' : 'normal', textDecoration: [f.u && 'underline', f.s && 'line-through'].filter(Boolean).join(' ') || 'none', color: f.color || '#000', background: f.fill || '#fff' }}>AaBbCcYyZz</div>
          </div>
        )}
        {tab === 'border' && (
          <div className="sx-fc-col">
            <div className="sx-fc-label">{t('Presets')}</div>
            <div className="sx-fc-chips">
              {BORDER_KINDS.map(([k, l]) => <button key={k} type="button" className={`sx-chip-btn ${border.kind === k ? 'on' : ''}`} aria-pressed={border.kind === k} onClick={() => setBorder((b) => ({ ...b, kind: b.kind === k ? null : k }))}>{presetLabel(l)}</button>)}
            </div>
            <div className="sx-fc-label">{t('Line style')}</div>
            <div className="sx-fc-chips">
              {BORDER_STYLES.map(([k, l]) => <button key={k} type="button" className={`sx-chip-btn ${border.style === k ? 'on' : ''}`} aria-pressed={border.style === k} onClick={() => setBorder((b) => ({ ...b, style: k }))}>{t(l)}</button>)}
            </div>
            <p className="sx-fc-hint">{border.kind ? t('Applies “{preset}” in {style} lines to the selected cells.', { preset: presetLabel(BORDER_KINDS.find((x) => x[0] === border.kind)[1]), style: t(BORDER_STYLES.find((x) => x[0] === border.style)[1]).toLowerCase() }) : t('Pick a preset to change the borders; leave it unselected to keep them.')}</p>
          </div>
        )}
        {tab === 'fill' && (
          <div className="sx-fc-col">
            <div className="sx-fc-label">{t('Background Color')}</div>
            <Swatches value={f.fill} onPick={(c) => set('fill', c)} none={t('No Color')} />
            <div className="sx-fc-preview" style={{ background: f.fill || '#fff', color: f.color || '#000' }}>{t('Sample')}</div>
          </div>
        )}
        {tab === 'protect' && (
          <div className="sx-fc-col">
            <label className="sx-check"><input type="checkbox" checked={!f.unlocked} onChange={(e) => set('unlocked', e.target.checked ? undefined : true)} /> {t('Locked')}</label>
            <label className="sx-check"><input type="checkbox" checked={!!f.hideFx} onChange={(e) => set('hideFx', e.target.checked || undefined)} /> {t('Hidden')}</label>
            <p className="sx-fc-hint">{t('Locking cells or hiding formulas has no effect until you protect the worksheet (Review tab, Protect Sheet button).')}</p>
          </div>
        )}
      </div>
    </Shell>
  );
}

/** Insert → PivotTable → From Table/Range: group by one column, summarise another, onto a new sheet. */
export function PivotDialog({ headers, rangeText, onOk, onCancel }) {
  const nums = headers.filter((x) => x.numeric);
  const [rowCol, setRowCol] = useState(headers[0]?.c ?? 0);
  const [valCol, setValCol] = useState((nums.find((x) => x.c !== headers[0]?.c) || headers[1] || headers[0])?.c ?? 0);
  const [agg, setAgg] = useState('sum');
  return (
    <Shell title={t('Create PivotTable')} width={400} onCancel={onCancel} onOk={() => onOk({ rowCol: Number(rowCol), valCol: Number(valCol), agg })}>
      <p className="sx-fc-hint">{t('Table/Range:')} <strong>{rangeText}</strong>. {t('The PivotTable goes on a new worksheet.')}</p>
      <label className="sx-field">{t('Rows (group by)')}
        <select className="select" value={rowCol} onChange={(e) => setRowCol(e.target.value)}>{headers.map((x) => <option key={x.c} value={x.c}>{x.name}</option>)}</select>
      </label>
      <label className="sx-field">{t('Values')}
        <select className="select" value={valCol} onChange={(e) => setValCol(e.target.value)}>{headers.map((x) => <option key={x.c} value={x.c}>{x.name}</option>)}</select>
      </label>
      <label className="sx-field">{t('Summarize values by')}
        <select className="select" value={agg} onChange={(e) => setAgg(e.target.value)}>{Object.entries(PIVOT_AGGS).map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>
      </label>
    </Shell>
  );
}

/** New / Edit Comment. */
export function NoteDialog({ cell, value, onOk, onDelete, onCancel }) {
  const [text, setText] = useState(value || '');
  return (
    <Shell title={value ? t('Edit Comment · {cell}', { cell }) : t('New Comment · {cell}', { cell })} width={380} onCancel={onCancel} onOk={() => onOk(text.trim())} okLabel={t('Save')}
      extra={onDelete && <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={onDelete}>{t('Delete')}</button>}>
      <textarea className="input sx-note-input" rows={5} value={text} autoFocus placeholder={t('Type a comment')} aria-label={commentNoun()}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onOk(text.trim()); } }} />
    </Shell>
  );
}

/** Paste Special: what to paste from the copied cells. */
export function PasteSpecialDialog({ onOk, onCancel }) {
  const [mode, setMode] = useState('all');
  const opts = [['all', t('All')], ['values', t('Values')], ['formats', t('Formats')], ['transpose', t('All, transposed (rows ↔ columns)')]];
  return (
    <Shell title={t('Paste Special')} width={340} onCancel={onCancel} onOk={() => onOk(mode)}>
      <div className="sx-radio-list" role="radiogroup" aria-label={t('Paste')}>
        {opts.map(([k, l]) => <label key={k} className="sx-check"><input type="radio" name="ps" checked={mode === k} onChange={() => setMode(k)} /> {l}</label>)}
      </div>
    </Shell>
  );
}

/** Insert → Symbol: click to insert into the active cell; stays open for more. */
export function SymbolDialog({ onPick, onCancel }) {
  const [last, setLast] = useState('');
  return (
    <Shell title={t('Symbol')} width={460} onCancel={onCancel}>
      <div className="sx-symbols" role="listbox" aria-label={t('Symbols')}>
        {SYMBOLS.map((ch) => (
          <button key={ch} type="button" role="option" aria-selected={last === ch} className={`sx-symbol ${last === ch ? 'on' : ''}`} onClick={() => { setLast(ch); onPick(ch); }} aria-label={t('Insert {symbol}', { symbol: ch })}>{ch}</button>
        ))}
      </div>
      <p className="sx-fc-hint">{t('Click a symbol to add it to the active cell.')}</p>
    </Shell>
  );
}

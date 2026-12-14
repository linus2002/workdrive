// Mailings tab dialogs for the document editor.
import { useMemo, useState } from 'react';
import { Plus, Trash2, ArrowUp, ArrowDown, Search } from 'lucide-react';
import { Shell } from './insertTools';
import { t } from '../i18n/core';
import { STD_FIELDS, NEW_LIST_COLUMNS, RULE_OPS, ENVELOPES, LABEL_PRODUCTS, guessMap, recordObj, mfValue, makeOpt, parseOpt } from './mail';

/** New Address List / Edit list: a small grid of records with editable columns. */
export function AddressListDialog({ fields: f0, rows: r0, onOk, onCancel }) {
  const [fields, setFields] = useState(f0?.length ? f0 : NEW_LIST_COLUMNS);
  const [rows, setRows] = useState(r0?.length ? r0 : [NEW_LIST_COLUMNS.map(() => '')]);
  const [sel, setSel] = useState(0);
  const set = (r, c, v) => setRows(rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)));
  const rename = (c, v) => setFields(fields.map((x, j) => (j === c ? v : x)));
  const addCol = () => { let n = 'New Field'; while (fields.includes(n)) n += ' 2'; setFields([...fields, n]); setRows(rows.map((r) => [...r, ''])); };
  const delCol = (c) => { if (fields.length < 2) return; setFields(fields.filter((_, j) => j !== c)); setRows(rows.map((r) => r.filter((_, j) => j !== c))); };
  const moveCol = (c, d) => {
    const to = c + d;
    if (to < 0 || to >= fields.length) return;
    const sw = (a) => { const b = [...a]; [b[c], b[to]] = [b[to], b[c]]; return b; };
    setFields(sw(fields)); setRows(rows.map(sw));
  };
  const names = fields.map((x) => x.trim());
  const dupe = names.some((n, i) => !n || names.indexOf(n) !== i);
  const kept = rows.filter((r) => r.some((x) => String(x).trim()));
  return (
    <Shell title={t('New Address List')} width={980} okLabel={t('OK')} onCancel={onCancel} okDisabled={dupe || !kept.length}
      onOk={() => onOk({ fields: names, rows: kept })}
      extra={<>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => { setRows([...rows, fields.map(() => '')]); setSel(rows.length); }}><Plus size={14} /> {t('New Entry')}</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={rows.length < 2} onClick={() => { setRows(rows.filter((_, i) => i !== sel)); setSel(Math.max(0, sel - 1)); }}><Trash2 size={14} /> {t('Delete Entry')}</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={addCol}><Plus size={14} /> {t('Add Column')}</button>
      </>}>
      <p className="wd-dlg-note">{t('Type recipient information in the table. Click a column name to rename it.')}</p>
      <div className="wd-grid-wrap">
        <table className="wd-grid">
          <thead>
            <tr>
              <th className="rn" />
              {fields.map((f, c) => (
                <th key={c}>
                  <span className="wd-grid-head">
                    {/* As wide as its name, so long column names ("Country or Region") aren't cut off. */}
                    <input value={f} onChange={(e) => rename(c, e.target.value)} aria-label={t('Column {n} name', { n: c + 1 })} title={f} className={!names[c] || names.indexOf(names[c]) !== c ? 'bad' : ''}
                      style={{ width: `${Math.max(110, Math.min(280, f.length * 8 + 18))}px`, minWidth: `${Math.max(110, Math.min(280, f.length * 8 + 18))}px` }} />
                    <button type="button" onClick={() => moveCol(c, -1)} aria-label={t('Move {name} left', { name: f })} disabled={!c}><ArrowUp size={11} style={{ transform: 'rotate(-90deg)' }} /></button>
                    <button type="button" onClick={() => moveCol(c, 1)} aria-label={t('Move {name} right', { name: f })} disabled={c === fields.length - 1}><ArrowDown size={11} style={{ transform: 'rotate(-90deg)' }} /></button>
                    <button type="button" onClick={() => delCol(c)} aria-label={t('Delete column {name}', { name: f })} disabled={fields.length < 2}><Trash2 size={11} /></button>
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className={sel === i ? 'on' : ''} onFocus={() => setSel(i)}>
                <td className="rn">{i + 1}</td>
                {fields.map((_, c) => <td key={c}><input value={r[c] ?? ''} onChange={(e) => set(i, c, e.target.value)} aria-label={t('{field}, entry {n}', { field: fields[c], n: i + 1 })} /></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dupe && <p className="wd-dlg-note warn">{t('Every column needs a different, non-blank name.')}</p>}
    </Shell>
  );
}

/** Edit Recipient List: tick the records to merge; sort by a column, filter, or edit the list. */
export function RecipientsDialog({ merge, onOk, onEdit, onCancel }) {
  const [off, setOff] = useState(() => new Set(merge.off));
  const [sort, setSort] = useState(null); // [col, dir]
  const [q, setQ] = useState('');
  const order = useMemo(() => {
    let idx = merge.rows.map((_, i) => i);
    const needle = q.trim().toLowerCase();
    if (needle) idx = idx.filter((i) => merge.rows[i].some((v) => v.toLowerCase().includes(needle)));
    if (sort) idx.sort((a, b) => merge.rows[a][sort[0]].localeCompare(merge.rows[b][sort[0]], undefined, { numeric: true, sensitivity: 'base' }) * sort[1]);
    return idx;
  }, [merge, sort, q]);
  const toggle = (i) => { const n = new Set(off); if (n.has(i)) n.delete(i); else n.add(i); setOff(n); };
  const allOn = order.every((i) => !off.has(i));
  return (
    <Shell title={t('Mail Merge Recipients')} width={980} onCancel={onCancel} onOk={() => onOk([...off].sort((a, b) => a - b))}
      extra={<button type="button" className="btn btn-secondary btn-sm" onClick={onEdit}>{t('Edit list…')}</button>}>
      <p className="wd-dlg-note">{t('This is the list of recipients that will be used in your merge. Clear a box to leave a recipient out. Click a column heading to sort.')}</p>
      <div className="wd-grid-tools">
        <label className="wd-grid-search"><Search size={14} /><input placeholder={t('Filter recipients')} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t('Filter recipients')} /></label>
        <span className="muted">{t('{n} of {total} selected', { n: merge.rows.length - off.size, total: merge.rows.length })} · {merge.source || t('Typed list')}</span>
      </div>
      <div className="wd-grid-wrap">
        <table className="wd-grid ro">
          <thead>
            <tr>
              <th className="rn"><input type="checkbox" checked={allOn} aria-label={t('Select all shown')} onChange={() => { const n = new Set(off); order.forEach((i) => (allOn ? n.add(i) : n.delete(i))); setOff(n); }} /></th>
              {merge.fields.map((f, c) => (
                <th key={c}><button type="button" className="wd-grid-sort" onClick={() => setSort(sort?.[0] === c ? [c, -sort[1]] : [c, 1])}>{f}{sort?.[0] === c ? (sort[1] > 0 ? ' ▲' : ' ▼') : ''}</button></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {order.map((i) => (
              <tr key={i} className={off.has(i) ? 'off' : ''}>
                <td className="rn"><input type="checkbox" checked={!off.has(i)} onChange={() => toggle(i)} aria-label={t('Include record {n}', { n: i + 1 })} /></td>
                {merge.rows[i].map((v, c) => <td key={c}>{v}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Shell>
  );
}

/** Match Fields: which list column holds each standard address field. */
export function MatchFieldsDialog({ merge, onOk, onCancel }) {
  const guess = guessMap(merge.fields);
  const [map, setMap] = useState(() => Object.fromEntries(STD_FIELDS.map((k) => [k, merge.map[k] || guess[k] || ''])));
  return (
    <Shell title={t('Match Fields')} width={460} onCancel={onCancel} onOk={() => onOk(Object.fromEntries(Object.entries(map).filter(([, v]) => v)))}>
      <p className="wd-dlg-note">{t('Address Block and Greeting Line use these fields. Choose the column in your list that matches each one.')}</p>
      <div className="wd-match">
        {STD_FIELDS.map((k) => (
          <label key={k} className="wd-match-row"><span>{t(k)}</span>
            <select className="input" value={map[k]} onChange={(e) => setMap({ ...map, [k]: e.target.value })}>
              <option value="">{t('(not matched)')}</option>
              {merge.fields.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </label>
        ))}
      </div>
    </Shell>
  );
}

const NAME_FORMATS = [['title-full', 'Mr. Joshua Randall Jr.'], ['full', 'Joshua Randall Jr.'], ['first', 'Joshua'], ['title-last', 'Mr. Randall']];
function Preview({ merge, rec, mf, opt }) {
  const [i, setI] = useState(rec);
  const n = merge.rows.length;
  const text = n ? mfValue(mf, opt, recordObj(merge, i), merge, { recNo: i + 1, seq: 1 }) : '';
  return (
    <div className="wd-mm-preview">
      <div className="wd-mm-preview-head">
        <span>{t('Preview')}</span>
        <button type="button" className="icon-btn sm" disabled={i <= 0} onClick={() => setI(i - 1)} aria-label={t('Previous recipient')}>‹</button>
        <span className="muted">{n ? t('{n} of {total}', { n: i + 1, total: n }) : t('No recipients')}</span>
        <button type="button" className="icon-btn sm" disabled={i >= n - 1} onClick={() => setI(i + 1)} aria-label={t('Next recipient')}>›</button>
      </div>
      <pre>{text || ' '}</pre>
    </div>
  );
}

/** Insert Address Block. */
export function AddressBlockDialog({ merge, rec, onOk, onCancel }) {
  const [o, setO] = useState({ name: 'title-full', company: '1', country: 'auto', home: '' });
  const opt = makeOpt(o);
  return (
    <Shell title={t('Insert Address Block')} width={560} onCancel={onCancel} onOk={() => onOk(opt)}>
      <label className="wd-dlg-field">{t('Insert recipient’s name in this format')}
        <select className="input" value={o.name} onChange={(e) => setO({ ...o, name: e.target.value })}>{NAME_FORMATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
      </label>
      <label className="wd-dlg-check"><input type="checkbox" checked={o.company === '1'} onChange={(e) => setO({ ...o, company: e.target.checked ? '1' : '0' })} /> {t('Insert company name')}</label>
      <label className="wd-dlg-field">{t('Country or region in the address')}
        <select className="input" value={o.country} onChange={(e) => setO({ ...o, country: e.target.value })}>
          <option value="never">{t('Never include the country/region')}</option><option value="always">{t('Always include the country/region')}</option><option value="auto">{t('Only include if different from:')}</option>
        </select>
      </label>
      {o.country === 'auto' && <input className="input" value={o.home} onChange={(e) => setO({ ...o, home: e.target.value })} placeholder={t('United States')} aria-label={t('Home country')} />}
      <Preview merge={merge} rec={rec} mf="@address" opt={opt} />
    </Shell>
  );
}

/** Insert Greeting Line. */
export function GreetingDialog({ merge, rec, onOk, onCancel }) {
  const [o, setO] = useState({ salutation: 'Dear', name: 'title-last', punct: ',', fallback: 'Dear Sir or Madam,' });
  const opt = makeOpt(o);
  return (
    <Shell title={t('Insert Greeting Line')} width={560} onCancel={onCancel} onOk={() => onOk(opt)}>
      <div className="wd-dlg-section">{t('Greeting line format')}</div>
      <div className="wd-dlg-grid three">
        <select className="input" value={o.salutation} onChange={(e) => setO({ ...o, salutation: e.target.value })} aria-label={t('Salutation')}>{['Dear', 'To', 'Hello', ''].map((x) => <option key={x} value={x}>{x || t('(none)')}</option>)}</select>
        <select className="input" value={o.name} onChange={(e) => setO({ ...o, name: e.target.value })} aria-label={t('Name format')}>{NAME_FORMATS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="input" value={o.punct} onChange={(e) => setO({ ...o, punct: e.target.value })} aria-label={t('Punctuation')}>{[',', ':', '!', ''].map((x) => <option key={x} value={x}>{x || t('(none)')}</option>)}</select>
      </div>
      <label className="wd-dlg-field">{t('Greeting line for invalid recipient names')}
        <input className="input" value={o.fallback} onChange={(e) => setO({ ...o, fallback: e.target.value })} />
      </label>
      <Preview merge={merge} rec={rec} mf="@greeting" opt={opt} />
    </Shell>
  );
}

/** Rules → If…Then…Else… and Skip Record If… */
export function RuleDialog({ kind, merge, initial, onOk, onCancel }) {
  const [o, setO] = useState(() => ({ field: merge.fields[0] || '', op: '=', value: '', then: '', else: '', ...initial }));
  const set = (k) => (e) => setO({ ...o, [k]: e.target.value });
  const noValue = o.op === 'empty' || o.op === 'notempty';
  return (
    <Shell title={kind === 'skip' ? t('Skip Record If') : t('Insert Word Field: IF')} width={520} onCancel={onCancel} onOk={() => onOk(kind === 'skip' ? { field: o.field, op: o.op, value: o.value } : makeOpt(o))} okDisabled={!o.field}>
      <div className="wd-dlg-grid three">
        <label className="wd-dlg-field">{kind === 'skip' ? t('Skip the record if field') : t('If field')}<select className="input" value={o.field} onChange={set('field')}>{merge.fields.map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
        <label className="wd-dlg-field">{t('Comparison')}<select className="input" value={o.op} onChange={set('op')}>{RULE_OPS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></label>
        <label className="wd-dlg-field">{t('Compare to')}<input className="input" value={o.value} onChange={set('value')} disabled={noValue} /></label>
      </div>
      {kind !== 'skip' && <>
        <label className="wd-dlg-field">{t('Insert this text')}<textarea className="input" rows={2} value={o.then} onChange={set('then')} /></label>
        <label className="wd-dlg-field">{t('Otherwise insert this text')}<textarea className="input" rows={2} value={o.else} onChange={set('else')} /></label>
      </>}
      {kind === 'skip' && <p className="wd-dlg-note">{t('Records that match are left out of the preview and the merge.')}</p>}
    </Shell>
  );
}

/** Finish & Merge: which records, and for e-mail the To line and subject. */
export function FinishDialog({ mode, merge, current, total, onOk, onCancel }) {
  const email = merge.fields.find((f) => /e-?mail/i.test(f)) || merge.fields[0] || '';
  const [o, setO] = useState({ which: 'all', from: '1', to: String(total), field: email, subject: '' });
  const set = (k) => (e) => setO({ ...o, [k]: e.target.value });
  const title = t({ edit: 'Merge to New Document', print: 'Merge to Printer', email: 'Merge to E-mail' }[mode]);
  const range = () => (o.which === 'all' ? [0, total - 1] : o.which === 'current' ? [current, current] : [Math.max(0, Number(o.from) - 1), Math.min(total - 1, Number(o.to) - 1)]);
  const [a, b] = range();
  return (
    <Shell title={title} width={460} onCancel={onCancel} onOk={() => onOk({ from: a, to: b, field: o.field, subject: o.subject })} okDisabled={!total || b < a}>
      {mode === 'email' && <>
        <div className="wd-dlg-section">{t('Message options')}</div>
        <label className="wd-dlg-field">{t('To')}<select className="input" value={o.field} onChange={set('field')}>{merge.fields.map((f) => <option key={f} value={f}>{f}</option>)}</select></label>
        <label className="wd-dlg-field">{t('Subject line')}<input className="input" value={o.subject} onChange={set('subject')} /></label>
      </>}
      <div className="wd-dlg-section">{t('Merge records')}</div>
      <div className="wd-radio-col" role="radiogroup">
        <label><input type="radio" name="mmwhich" checked={o.which === 'all'} onChange={() => setO({ ...o, which: 'all' })} /> {t('All ({n})', { n: total })}</label>
        <label><input type="radio" name="mmwhich" checked={o.which === 'current'} onChange={() => setO({ ...o, which: 'current' })} /> {t('Current record ({n})', { n: current + 1 })}</label>
        <label className="wd-radio-range"><input type="radio" name="mmwhich" checked={o.which === 'range'} onChange={() => setO({ ...o, which: 'range' })} /> {t('From')}
          <input className="input" type="number" min="1" max={total} value={o.from} onChange={(e) => setO({ ...o, which: 'range', from: e.target.value })} aria-label={t('From record')} /> {t('To')}
          <input className="input" type="number" min="1" max={total} value={o.to} onChange={(e) => setO({ ...o, which: 'range', to: e.target.value })} aria-label={t('To record')} />
        </label>
      </div>
    </Shell>
  );
}

/** E-mail messages ready to send: open each in the mail app, or download them all. */
export function EmailsDialog({ messages, onDownload, onCancel }) {
  return (
    <Shell title={t('E-mail Messages')} width={620} onCancel={onCancel}
      extra={<button type="button" className="btn btn-primary btn-sm" onClick={onDownload}>{t('Download all (.eml)')}</button>}>
      <p className="wd-dlg-note">{t('{n, plural, one {# message} other {# messages}} ready. Open one in your mail app, or download them all as e-mail files to send from Outlook or another mail program.', { n: messages.length })}</p>
      <div className="wd-dlg-list wd-mails">
        {messages.map((m, i) => (
          <div key={i} className="wd-mail">
            <span className="wd-mi-text"><span>{m.to || <em className="muted">{t('No address')}</em>}</span><small>{m.subject || t('(no subject)')}</small></span>
            <a className="btn btn-secondary btn-sm" href={m.mailto} target="_blank" rel="noopener noreferrer" aria-disabled={!m.to}>{t('Open')}</a>
          </div>
        ))}
      </div>
    </Shell>
  );
}

/** Create → Envelopes: delivery and return address, size; print or download. */
export function EnvelopesDialog({ initial, onPrint, onDownload, onCancel }) {
  const [o, setO] = useState({ delivery: initial?.delivery || '', ret: initial?.ret || '', omit: false, size: 'com10' });
  const set = (k) => (e) => setO({ ...o, [k]: e.target.value });
  const env = ENVELOPES[o.size];
  return (
    <Shell title={t('Envelopes')} width={560} onCancel={onCancel}
      extra={<>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!o.delivery.trim()} onClick={() => onDownload(o)}>{t('Download (.docx)')}</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={!o.delivery.trim()} onClick={() => onPrint(o)}>{t('Print')}</button>
      </>}>
      <label className="wd-dlg-field">{t('Delivery address')}<textarea className="input" rows={4} value={o.delivery} onChange={set('delivery')} autoFocus /></label>
      <label className="wd-dlg-field">{t('Return address')}<textarea className="input" rows={3} value={o.ret} onChange={set('ret')} disabled={o.omit} /></label>
      <label className="wd-dlg-check"><input type="checkbox" checked={o.omit} onChange={(e) => setO({ ...o, omit: e.target.checked })} /> {t('Omit return address')}</label>
      <label className="wd-dlg-field">{t('Envelope size')}<select className="input" value={o.size} onChange={set('size')}>{Object.entries(ENVELOPES).map(([k, e]) => <option key={k} value={k}>{t(e.label)} ({e.detail})</option>)}</select></label>
      <div className="wd-env-preview" style={{ aspectRatio: `${env.w} / ${env.h}` }} aria-hidden="true">
        {!o.omit && <pre className="ret">{o.ret}</pre>}
        <pre className="del">{o.delivery}</pre>
      </div>
    </Shell>
  );
}

/** Create → Labels: address, product, full page or one label; print, download or insert. */
export function LabelsDialog({ initial, onPrint, onDownload, onInsert, onCancel }) {
  const [o, setO] = useState({ text: initial || '', product: 'avery5160', full: true, row: '1', col: '1' });
  const set = (k) => (e) => setO({ ...o, [k]: e.target.value });
  const p = LABEL_PRODUCTS[o.product];
  return (
    <Shell title={t('Labels')} width={560} onCancel={onCancel}
      extra={<>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!o.text.trim()} onClick={() => onInsert(o)}>{t('New Document')}</button>
        <button type="button" className="btn btn-secondary btn-sm" disabled={!o.text.trim()} onClick={() => onDownload(o)}>{t('Download (.docx)')}</button>
        <button type="button" className="btn btn-primary btn-sm" disabled={!o.text.trim()} onClick={() => onPrint(o)}>{t('Print')}</button>
      </>}>
      <label className="wd-dlg-field">{t('Address')}<textarea className="input" rows={4} value={o.text} onChange={set('text')} autoFocus /></label>
      <label className="wd-dlg-field">{t('Label')}<select className="input" value={o.product} onChange={set('product')}>{Object.entries(LABEL_PRODUCTS).map(([k, l]) => <option key={k} value={k}>{t(l.label)} — {t(l.detail)}</option>)}</select></label>
      <div className="wd-radio-col" role="radiogroup" aria-label={t('Print')}>
        <label><input type="radio" name="lblfull" checked={o.full} onChange={() => setO({ ...o, full: true })} /> {t('Full page of the same label')}</label>
        <label className="wd-radio-range"><input type="radio" name="lblfull" checked={!o.full} onChange={() => setO({ ...o, full: false })} /> {t('Single label: Row')}
          <input className="input" type="number" min="1" max={p.rows} value={o.row} onChange={(e) => setO({ ...o, full: false, row: e.target.value })} aria-label={t('Row')} /> {t('Column')}
          <input className="input" type="number" min="1" max={p.cols} value={o.col} onChange={(e) => setO({ ...o, full: false, col: e.target.value })} aria-label={t('Column')} />
        </label>
      </div>
    </Shell>
  );
}

/** Check for Errors: what would go wrong in the merge. */
export function CheckErrorsDialog({ problems, onCancel }) {
  return (
    <Shell title={t('Checking and Reporting Errors')} width={520} onCancel={onCancel}>
      {problems.length ? (
        <ul className="wd-errors">{problems.map((p, i) => <li key={i}>{p}</li>)}</ul>
      ) : <p className="wd-dlg-note">{t('No mail merge errors have been found in this document.')}</p>
}
    </Shell>
  );
}

export { parseOpt };
